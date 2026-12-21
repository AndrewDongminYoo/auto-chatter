import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { reachesAutomation, opensWindow, type InstagramMessage } from "./message-events.ts";
import type { FollowTransport } from "./follow-transport.ts";
import { lockInboxConversations, storeInboxMessage } from "./inbox.ts";
import { deliveryRecipientOptedOut } from "./channel-consent.ts";
import { PreSendVerificationError, ProviderRateLimitedError, ProviderRejectedError } from "./reply-worker.ts";
import { resumeRepliedFlowRun } from "./store.ts";
import { lockDmStartSenders, startDmTriggerFlow } from "./dm-start-trigger.ts";
import { inboundLedgerStatement, recordActiveContacts } from "./active-contacts.ts";
import { ACTIVE_CONTACT_LIMIT, ACTIVE_CONTACT_LIMIT_UNAVAILABLE, activeContactLimitBlocks } from "../app/plans.ts";

const normalized = (text: string) => text.normalize("NFC").trim().toLowerCase();
export async function ingestMessages(pool: Pool, messages: readonly InstagramMessage[], now = new Date()): Promise<void> {
  if (!messages.length) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await lockMessageIds(client, messages);
    await lockDmStartSenders(client, messages);
    await lockInboxConversations(client, messages, now);
    for (const message of messages) {
      const withdrawn = await storeInboxMessage(client, message, now);
      // An attachment, an unsupported message and a withdrawal are only stored, and a DM whose sender withdrew it
      // before it arrived reaches nothing (#20). Without inbox storage there is no withdrawal row to see.
      if (withdrawn || !reachesAutomation(message)) continue;
      if (message.timestamp.getTime() > now.getTime() + 60000 || message.timestamp.getTime() <= now.getTime() - 24 * 3600000) continue;
      // Read (and lock the connection) before the lookups: a reply recorded as sent between them would
      // otherwise leave this DM neither matched nor kept.
      const keeper = await sendingConnection(client, message);
      if (await offerMessage(client, message, false)) continue;
      if (keeper) await keepUnmatched(client, keeper, message);
      // Only a DM that neither the reply wait nor the follow confirmation took may start a DM trigger flow (#33).
      await startDmTriggerFlow(client, message);
    }
    await recordLastInboundDms(client, messages, now);
    await recordActiveContactDms(client, messages, now);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// Serializes two deliveries of one message ID (#291): a redelivery waits until the first delivery committed, so the
// reply wait, the follow confirmation and the kept-DM store see the DM trigger start event the first one wrote,
// whether or not inbox storage (and with it the conversation lock) is on. The key is the account and the message
// ID, because the connection is not read yet. The locks are taken before every other lock of the transaction and in
// key order, so a transaction waiting for one holds only message locks that sort before it and cannot close a cycle.
// The ordered subquery is not flattened, so the locks are taken in that order.
// message-updates.ts takes the same locks for edits and echoes, so an edit waits for a delivery of its original.
export async function lockMessageIds(client: PoolClient, messages: readonly { accountId: string; messageId: string }[]): Promise<void> {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('instagram-message:' || m.account_id || ':' || m.message_id, 0))
     FROM (SELECT DISTINCT account_id,message_id FROM unnest($1::text[],$2::text[]) AS input(account_id,message_id)
           ORDER BY account_id,message_id) m`,
    [messages.map((message) => message.accountId), messages.map((message) => message.messageId)],
  );
}

// Keeps the latest inbound DM time per connection and messaging sender ID (#300), whether or not inbox storage is on,
// so the DM flow 24-hour window sees a DM that started nothing and was not stored. A typed DM, an attachment and an
// unsupported message count (#20). Only the time is kept: no text, and no postback or withdrawal, which do not open
// the window. A DM dated more than a minute ahead is skipped, as the inbox
// skips it, and each time is capped at the database clock. A sender ID the table cannot store (more than 40 digits)
// is skipped instead of failing the batch. The connections are locked FOR SHARE in ID order first, as
// lockInboxConversations does, so a person or connection deletion waits for this transaction instead of missing a
// row it inserts. It runs last, just before COMMIT: a row lock taken here is held only for that final statement, so
// two batches of one sender do not queue on it while the reply wait and the DM triggers run, and a batch waits on
// this table only for another batch that is in this same last statement. One statement writes every row in
// (connection, sender) order, so two such batches queue instead of deadlocking, and an older redelivery never moves
// a time back.
async function recordLastInboundDms(client: PoolClient, messages: readonly InstagramMessage[], now: Date): Promise<void> {
  const batch = messages.filter((message) => opensWindow(message) && message.timestamp.getTime() <= now.getTime() + 60000);
  if (!batch.length) return;
  await client.query("SELECT 1 FROM instagram_connections WHERE account_id=ANY($1::text[]) AND active ORDER BY id FOR SHARE", [[...new Set(batch.map((message) => message.accountId))]]);
  await client.query(
    `INSERT INTO instagram_dm_last_inbound AS stored(workspace_id,connection_id,recipient_id,last_message_at)
     SELECT c.workspace_id,c.id,m.sender_id,least(max(m.message_at),now())
     FROM unnest($1::text[],$2::text[],$3::timestamptz[]) AS m(account_id,sender_id,message_at)
     JOIN instagram_connections c ON c.account_id=m.account_id AND c.active
     WHERE m.sender_id ~ '^[0-9]{1,40}$'
     GROUP BY c.workspace_id,c.id,m.sender_id
     ORDER BY c.id,m.sender_id
     ON CONFLICT(connection_id,recipient_id) DO UPDATE SET last_message_at=excluded.last_message_at,updated_at=now()
     WHERE excluded.last_message_at>stored.last_message_at`,
    [batch.map((message) => message.accountId), batch.map((message) => message.senderId), batch.map((message) => message.timestamp)],
  );
}

// Records every inbound DM of the batch in the billing-month active contact ledger (#51), whether or not inbox storage
// is on and including confirmation postbacks, which recordLastInboundDms leaves out, and attachment and unsupported
// messages (#20). A withdrawal is not a new DM and is left out. The filters follow that function:
// a DM dated more than a minute ahead is skipped, each time is capped at the database clock, and a sender ID that is
// not 1 to 40 digits is skipped. The active connections are locked FOR SHARE in ID order before the savepoint, so a
// person or connection deletion waits for this transaction instead of missing a row it writes, and the lock stays when
// the savepoint is rolled back. It is the last statement before COMMIT (recordActiveContacts), and one statement writes
// the whole batch through record_active_contacts in key order with ON CONFLICT DO NOTHING.
async function recordActiveContactDms(client: PoolClient, messages: readonly InstagramMessage[], now: Date): Promise<void> {
  const batch = messages.filter((message) => message.content !== "deleted" && message.timestamp.getTime() <= now.getTime() + 60000 && /^[0-9]{1,40}$/.test(message.senderId));
  if (!batch.length) return;
  // Only the connections locked here are written: a connection activated after this lock is not held by this
  // transaction, so a deletion of its person data could commit first and leave a sender ID in the ledger.
  const locked = await client.query<{ id: string }>("SELECT id::text FROM instagram_connections WHERE account_id=ANY($1::text[]) AND active ORDER BY id FOR SHARE", [[...new Set(batch.map((message) => message.accountId))]]);
  if (!locked.rows.length) return;
  const statement = inboundLedgerStatement(
    `SELECT c.workspace_id,c.id AS connection_id,'dm_recipient'::text AS identity_kind,m.sender_id AS identity,
       least(m.message_at,now()) AS activity_at,'dm_received'::text AS activity_kind,m.arrival
     FROM unnest($1::text[],$2::text[],$3::timestamptz[]) WITH ORDINALITY AS m(account_id,sender_id,message_at,arrival)
     JOIN instagram_connections c ON c.account_id=m.account_id AND c.id=ANY($4::uuid[])
     WHERE m.sender_id ~ '^[0-9]{1,40}$'`,
    [batch.map((message) => message.accountId), batch.map((message) => message.senderId), batch.map((message) => message.timestamp), locked.rows.map((row) => row.id)],
  );
  await recordActiveContacts(client, "inbound_dm_record_failed", statement.sql, statement.values);
}

// Offers one DM to the flow run waiting for this person's reply and to the follow confirmation, in the
// caller's transaction, and returns whether either one took it. Normally the private reply must have
// been sent no later than the DM; `early` (#108) instead accepts a DM dated from when the reply's last
// send attempt started, for a DM kept while that reply was being sent. A message ID that already started a
// DM trigger flow on the conversation's connection (a redelivery, #291) is taken by neither.
async function offerMessage(client: PoolClient, message: InstagramMessage, early: boolean): Promise<boolean> {
  // A typed DM (not a button postback) answers the flow run waiting for this person's reply.
  const replied = !message.confirmationReplyId && (await resumeRepliedFlowRun(client, message, early));
  // Most recent eligible first DM wins when more than one automation is awaiting the same person.
  const result = await client.query(
    `SELECT flow.reply_id,flow.confirmation_keyword,flow.last_message_at,flow.connection_id,
      NOT coalesce((automation.paused OR automation.handoff_paused),false) AS automation_active
    FROM instagram_follow_conversations flow
    JOIN private_reply_outbox reply ON reply.id=flow.reply_id
    JOIN instagram_connections c ON c.id=flow.connection_id
    JOIN instagram_comment_rules rule ON rule.id=reply.rule_id
    LEFT JOIN instagram_contact_automation automation ON automation.workspace_id=reply.workspace_id
      AND automation.connection_id=reply.connection_id AND automation.sender_id=reply.sender_id
    WHERE c.account_id=$1 AND c.active AND c.send_enabled AND rule.enabled
      AND flow.recipient_id=$2 AND ($4::text IS NULL OR (flow.reply_id::text=$4 AND flow.confirmation_button_title<>'')) AND (flow.status='waiting' OR (automation.paused OR automation.handoff_paused)) AND reply.status='sent' AND ${early ? "reply.attempt_started_at" : "reply.sent_at"}<=$3
      AND NOT EXISTS(SELECT 1 FROM instagram_dm_start_events started
        WHERE started.connection_id=flow.connection_id AND started.message_id=$5)
    ORDER BY reply.sent_at DESC,reply.id DESC LIMIT 1 FOR UPDATE OF flow`,
    [message.accountId, message.senderId, message.timestamp, message.confirmationReplyId ?? null, message.messageId],
  );
  const row = result.rows[0];
  if (!row || (!message.confirmationReplyId && normalized(row.confirmation_keyword) !== normalized(message.text)) || (row.last_message_at && message.timestamp <= row.last_message_at)) return replied;
  const receipt = await client.query(`INSERT INTO instagram_message_receipts(connection_id,message_id,received_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING message_id`, [row.connection_id, message.messageId, message.timestamp]);
  if (!receipt.rowCount || !row.automation_active) return true;
  await client.query(
    `UPDATE instagram_follow_conversations SET status='pending',confirmed_at=$2,last_message_at=$2,next_attempt_at=now(),failure_code=NULL,rate_limit_retries=0
         WHERE reply_id=$1 AND NOT EXISTS(SELECT 1 FROM instagram_contact_automation automation
           JOIN private_reply_outbox reply ON reply.workspace_id=automation.workspace_id AND reply.connection_id=automation.connection_id AND reply.sender_id=automation.sender_id
           WHERE reply.id=$1 AND (automation.paused OR automation.handoff_paused))`,
    [row.reply_id, message.timestamp],
  );
  return true;
}

type Keeper = { id: string; workspace_id: string };

// The connection that may keep this DM (#108): one with a private reply in `sending` whose attempt
// started within the last 10 minutes and no later than the DM. A reply's recipient is recorded only
// after the send returns, so a DM answering it cannot be matched yet. Text with NUL cannot be stored.
// The connection is locked FOR SHARE until the DM is kept, like the other connection-scoped writes, so a
// disconnect and connection data deletion cannot commit between this read and the insert.
async function sendingConnection(client: PoolClient, message: InstagramMessage): Promise<Keeper | undefined> {
  if (message.text.includes("\u0000")) return undefined;
  const result = await client.query<Keeper>(
    `SELECT c.id::text,c.workspace_id::text FROM instagram_connections c
     WHERE c.account_id=$1 AND c.active AND EXISTS(SELECT 1 FROM private_reply_outbox reply
       WHERE reply.connection_id=c.id AND reply.status='sending'
         AND reply.attempt_started_at>now()-interval '10 minutes' AND reply.attempt_started_at<=$2)
     ORDER BY c.id LIMIT 1 FOR SHARE OF c`,
    [message.accountId, message.timestamp],
  );
  return result.rows[0];
}

// Keeps a DM that matched nothing while a reply was being sent, unless a follow confirmation or a reply
// wait already used this message ID or it already started a DM trigger flow (a redelivery, #291).
async function keepUnmatched(client: PoolClient, keeper: Keeper, message: InstagramMessage): Promise<void> {
  await client.query(
    `INSERT INTO instagram_unmatched_replies(workspace_id,connection_id,sender_id,message_id,message_text,confirmation_reply_id,message_at)
     SELECT $1,$2,$3,$4,$5,$6,$7
     WHERE NOT EXISTS(SELECT 1 FROM instagram_message_receipts WHERE connection_id=$2 AND message_id=$4)
       AND NOT EXISTS(SELECT 1 FROM flow_runs WHERE connection_id=$2 AND reply_message_id=$4)
       AND NOT EXISTS(SELECT 1 FROM instagram_dm_start_events WHERE connection_id=$2 AND message_id=$4)
     ON CONFLICT(connection_id,message_id) DO NOTHING`,
    [keeper.workspace_id, keeper.id, message.senderId, message.messageId, message.text, message.confirmationReplyId ?? null, message.timestamp],
  );
}

// Offers each kept DM whose sender is now the recipient of a sent private reply, dated at or after that
// reply's last attempt start, to the reply wait and the follow confirmation (#108), oldest first. It runs
// right after a reply is recorded as sent (scope.replyId) and from the scheduled recovery. Both skip a DM
// while its connection still has a reply in `sending` that may be the one the DM answers (the condition
// that kept it), so an earlier sent reply to the same person cannot use it up. A confirmation button names
// its reply, so the post-send pass takes only one bound to its own reply, without that guard, and leaves
// one bound to another reply to that reply's own pass or the scheduled one. One transaction per DM: the
// connection is locked FOR SHARE before the kept row, the order the deletion functions use, and the row is
// claimed with SKIP LOCKED while unmatched, still holding its text and under 15 minutes old, so
// overlapping reconciles take it once and none links it past the retention boundary (read at the claim,
// not at BEGIN, since the connection lock can wait). It is marked matched whether or not it advanced
// anything; the follow receipts and flow_runs.reply_message_id keep a message from being used twice.
// Returns how many DMs were checked.
export async function reconcileUnmatchedReplies(pool: Pool, scope: { replyId?: string; connectionId?: string } = {}, limit = 100): Promise<number> {
  const due = await pool.query<{ connection_id: string; message_id: string }>(
    `SELECT kept.connection_id::text,kept.message_id FROM instagram_unmatched_replies kept
     WHERE kept.matched_at IS NULL AND kept.message_text IS NOT NULL AND kept.received_at>now()-interval '15 minutes'
       AND ($2::uuid IS NULL OR kept.connection_id=$2)
       AND EXISTS(SELECT 1 FROM private_reply_outbox reply WHERE reply.connection_id=kept.connection_id
         AND reply.recipient_id=kept.sender_id AND reply.status='sent' AND reply.attempt_started_at<=kept.message_at
         AND ($1::bigint IS NULL OR reply.id=$1))
       AND ($1::bigint IS NULL OR kept.confirmation_reply_id IS NULL OR kept.confirmation_reply_id=$1::text)
       AND (($1::bigint IS NOT NULL AND kept.confirmation_reply_id IS NOT NULL)
         OR NOT EXISTS(SELECT 1 FROM private_reply_outbox pending
           WHERE pending.connection_id=kept.connection_id AND pending.status='sending'
           AND pending.attempt_started_at>now()-interval '10 minutes' AND pending.attempt_started_at<=kept.message_at))
     ORDER BY kept.message_at,kept.message_id LIMIT $3`,
    [scope.replyId ?? null, scope.connectionId ?? null, limit],
  );
  let checked = 0;
  let failed = 0;
  for (const candidate of due.rows) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const connection = (await client.query<{ account_id: string }>("SELECT account_id FROM instagram_connections WHERE id=$1 FOR SHARE", [candidate.connection_id])).rows[0];
      const kept = connection
        ? (
            await client.query<{
              sender_id: string;
              message_text: string;
              confirmation_reply_id: string | null;
              message_at: Date;
            }>(
              `SELECT sender_id,message_text,confirmation_reply_id,message_at FROM instagram_unmatched_replies
               WHERE connection_id=$1 AND message_id=$2 AND matched_at IS NULL AND message_text IS NOT NULL
                 AND received_at>statement_timestamp()-interval '15 minutes'
               FOR UPDATE SKIP LOCKED`,
              [candidate.connection_id, candidate.message_id],
            )
          ).rows[0]
        : undefined;
      if (connection && kept) {
        await offerMessage(
          client,
          {
            accountId: connection.account_id,
            senderId: kept.sender_id,
            messageId: candidate.message_id,
            text: kept.message_text,
            timestamp: kept.message_at,
            ...(kept.confirmation_reply_id === null ? {} : { confirmationReplyId: kept.confirmation_reply_id }),
          },
          true,
        );
        await client.query("UPDATE instagram_unmatched_replies SET matched_at=now() WHERE connection_id=$1 AND message_id=$2", [candidate.connection_id, candidate.message_id]);
        checked++;
      }
      await client.query("COMMIT");
    } catch {
      await client.query("ROLLBACK").catch(() => undefined);
      failed++;
    } finally {
      client.release();
    }
  }
  if (failed) throw new Error(`Unmatched reply reconcile failed for ${failed} message(s)`);
  return checked;
}

// Removes the text of kept DMs once they are 15 minutes old (service policy, #108), at the first scheduled
// run after that; the reconcile stops using them at the same boundary. The rows stay, as server roles
// cannot delete; only the deletion functions remove them.
export async function clearExpiredUnmatchedReplies(pool: Pool, connectionId?: string): Promise<number> {
  const result = await pool.query(
    `UPDATE instagram_unmatched_replies SET message_text=NULL,text_cleared_at=now()
     WHERE message_text IS NOT NULL AND received_at<=now()-interval '15 minutes' AND ($1::uuid IS NULL OR connection_id=$1)`,
    [connectionId ?? null],
  );
  return result.rowCount ?? 0;
}

export async function processNextFollowReply(pool: Pool, connectionId: string, transport: FollowTransport, now: () => Date = () => new Date(), environmentAccountId?: string): Promise<boolean> {
  if (environmentAccountId !== undefined && !/^\d+$/.test(environmentAccountId)) throw new Error("Invalid Instagram account ID");
  const attempt = randomUUID();
  const claimed = await pool.query(
    `WITH candidate AS (
  SELECT flow.reply_id FROM instagram_follow_conversations flow JOIN instagram_connections c ON c.id=flow.connection_id
  JOIN private_reply_outbox reply ON reply.id=flow.reply_id
  WHERE flow.connection_id=$1 AND flow.status='pending' AND flow.next_attempt_at<=now()
    AND (c.send_paused_until IS NULL OR c.send_paused_until<=now())
    AND NOT EXISTS(SELECT 1 FROM instagram_contact_automation automation WHERE automation.workspace_id=reply.workspace_id
      AND automation.connection_id=reply.connection_id AND automation.sender_id=reply.sender_id AND (automation.paused OR automation.handoff_paused))
  ORDER BY flow.next_attempt_at,flow.reply_id LIMIT 1 FOR UPDATE OF flow SKIP LOCKED
 ) UPDATE instagram_follow_conversations flow SET status='sending',attempt_id=$2,attempt_started_at=now()
 FROM candidate WHERE flow.reply_id=candidate.reply_id RETURNING flow.*`,
    [connectionId, attempt],
  );
  const row = claimed.rows[0];
  if (!row) return false;
  const replyScope = (await pool.query("SELECT workspace_id::text,sender_id FROM private_reply_outbox WHERE id=$1 AND connection_id=$2", [row.reply_id, connectionId])).rows[0];
  if (!replyScope) throw new Error("Claimed follow reply has no private reply");
  const optedOut = () =>
    deliveryRecipientOptedOut(pool, {
      workspaceId: replyScope.workspace_id,
      connectionId,
      senderId: replyScope.sender_id,
    });
  // Like the private outbox, a row keeps its last claim time unless it goes back to pending, so an outcome
  // is dated by its attempt in the 24-hour operations counts (#59).
  const update = async (status: string, code: string | null, delay = 0, followStatus = "unknown", messageId: string | null = null) => {
    // A sent reply's message ID is also appended to instagram_follow_messages in the same statement (#321): the
    // column keeps only the latest ID, and a read of an earlier reply must still match its own ID. The result has
    // one row only when the claim held; a history conflict must not undo the update of a sent reply. An ID that the
    // history CHECK would reject (blank or over 512 characters) skips the insert instead of failing the statement.
    const result = await pool.query(
      `WITH updated AS (
    UPDATE instagram_follow_conversations SET status=$3,failure_code=$4,next_attempt_at=now()+make_interval(secs=>$5),
    follow_status=$6,provider_message_id=COALESCE($7::text,provider_message_id),attempt_id=NULL,
    attempt_started_at=CASE WHEN $3='pending' THEN NULL ELSE attempt_started_at END
    WHERE reply_id=$1 AND status='sending' AND attempt_id=$2 RETURNING reply_id,connection_id,follow_status
   ), history AS (
    INSERT INTO instagram_follow_messages(connection_id,reply_id,provider_message_id,follow_status,sent_at)
    SELECT connection_id,reply_id,$7::text,follow_status,now() FROM updated
    WHERE $7::text IS NOT NULL AND length(btrim($7::text))>0 AND length($7::text)<=512
    ON CONFLICT(connection_id,provider_message_id) DO NOTHING
   ) SELECT 1 FROM updated`,
      [row.reply_id, attempt, status, code, delay, followStatus, messageId],
    );
    if (result.rowCount !== 1) throw new Error("Follow reply claim was lost");
  };
  const permitted = async () => {
    if (!(row.confirmed_at instanceof Date) || now().getTime() - row.confirmed_at.getTime() >= 24 * 3600000) return "denied";
    try {
      if (await optedOut()) return "opted_out";
    } catch {
      return "consent_unavailable";
    }
    // After the opt-out check, so an opted-out reply keeps its own code. The follow message's ledger person is the
    // comment sender of its private reply (record_active_contact_activity).
    try {
      if (await activeContactLimitBlocks(pool, replyScope.workspace_id, connectionId, { kind: "comment_sender", id: replyScope.sender_id })) return "limited";
    } catch {
      return "limit_unavailable";
    }
    const result = await pool.query(
      `SELECT NOT EXISTS(SELECT 1 FROM instagram_contact_automation automation WHERE automation.workspace_id=reply.workspace_id
     AND automation.connection_id=reply.connection_id AND automation.sender_id=reply.sender_id AND (automation.paused OR automation.handoff_paused)) AS automation_active
    FROM instagram_follow_conversations flow
   JOIN private_reply_outbox reply ON reply.id=flow.reply_id
   JOIN instagram_connections c ON c.id=flow.connection_id
   JOIN instagram_comment_rules rule ON rule.id=reply.rule_id
   WHERE flow.reply_id=$1 AND flow.status='sending' AND flow.attempt_id=$2 AND reply.status='sent'
     AND c.active AND c.send_enabled
     AND (($3::text IS NULL AND c.access_token_encrypted IS NOT NULL AND c.token_expires_at>now())
       OR ($3::text IS NOT NULL AND c.account_id=$3 AND c.access_token_encrypted IS NULL))
     AND rule.enabled`,
      [row.reply_id, attempt, environmentAccountId ?? null],
    );
    return !result.rows[0] ? "denied" : result.rows[0].automation_active ? "allowed" : "paused";
  };
  const checkPermission = async () => {
    const permission = await permitted();
    if (permission === "allowed") return true;
    const deferred = permission === "paused" || permission === "consent_unavailable" || permission === "limit_unavailable";
    const codes = {
      consent_unavailable: "consent_unavailable",
      denied: "delivery_not_permitted",
      limit_unavailable: ACTIVE_CONTACT_LIMIT_UNAVAILABLE,
      limited: ACTIVE_CONTACT_LIMIT,
      opted_out: "recipient_opted_out",
      paused: "contact_paused",
    } as const;
    await update(deferred ? "pending" : "blocked", codes[permission], deferred ? 60 : 0);
    return false;
  };
  if (now().getTime() - row.confirmed_at?.getTime() >= 24 * 3600000) {
    await update("waiting", "response_window_expired");
    return true;
  }
  if (!(await checkPermission())) return true;
  let follows: boolean | null;
  try {
    follows = await transport.followStatus(row.recipient_id);
  } catch {
    follows = null;
  }
  if (follows === null) {
    await update("pending", "follow_status_unavailable", 60);
    return true;
  }
  if (now().getTime() - row.confirmed_at?.getTime() >= 24 * 3600000) {
    await update("waiting", "response_window_expired");
    return true;
  }
  if (!(await checkPermission())) return true;
  const pause = await pool.query("SELECT send_paused_until FROM instagram_connections WHERE id=$1 AND send_paused_until>now()", [connectionId]);
  if (pause.rows[0]) {
    await update("pending", "connection_paused", Math.max(1, Math.ceil((pause.rows[0].send_paused_until.getTime() - now().getTime()) / 1000)));
    return true;
  }
  const followStatus = follows ? "following" : "not_following";
  let messageId: string;
  try {
    const sent = await transport.send(row.recipient_id, follows ? row.follower_reply_text : row.non_follower_reply_text, {
      replyId: row.reply_id,
      attemptId: attempt,
      ...(!follows && row.confirmation_button_title ? { confirmationButtonTitle: row.confirmation_button_title } : {}),
    });
    if (typeof sent.messageId !== "string" || !sent.messageId.trim()) throw new Error("Missing message ID");
    messageId = sent.messageId;
  } catch (error) {
    if (error instanceof ProviderRateLimitedError) {
      const delays = [900, 3600, 14400];
      const delay = Math.max(delays[Math.min(row.rate_limit_retries, 2)]!, error.retryAfterSeconds ?? 0);
      // The connection is locked before the follow row, the order of DM ingestion (which holds the connection
      // FOR SHARE and then locks the follow row) and of the deletion functions, so the two cannot deadlock (#130).
      const writer = await pool.connect();
      try {
        await writer.query("BEGIN");
        await writer.query("SELECT 1 FROM instagram_connections WHERE id=$1 FOR NO KEY UPDATE", [connectionId]);
        const result = await writer.query(
          `WITH retried AS (
    UPDATE instagram_follow_conversations SET status=$3,failure_code=$4,rate_limit_retries=rate_limit_retries+1,
    next_attempt_at=now()+make_interval(secs=>$5),attempt_id=NULL,
    attempt_started_at=CASE WHEN $3='pending' THEN NULL ELSE attempt_started_at END
    WHERE reply_id=$1 AND status='sending' AND attempt_id=$2 RETURNING connection_id
   ) UPDATE instagram_connections SET send_paused_until=GREATEST(send_paused_until,now()+make_interval(secs=>$5)) WHERE id IN(SELECT connection_id FROM retried)`,
          [row.reply_id, attempt, row.rate_limit_retries < 3 ? "pending" : "failed", error.failureCode, delay],
        );
        // eslint-disable-next-line preserve-caught-error -- a lost claim is its own failure, not caused by the rate-limit error
        if (result.rowCount !== 1) throw new Error("Follow reply claim was lost");
        await writer.query("COMMIT");
      } catch (failure) {
        await writer.query("ROLLBACK").catch(() => undefined);
        throw failure;
      } finally {
        writer.release();
      }
    } else if (error instanceof PreSendVerificationError) {
      if (now().getTime() - row.confirmed_at.getTime() >= 24 * 3600000) await update("waiting", "response_window_expired");
      else await update(error.disposition === "retry" ? "pending" : "blocked", error.failureCode, 60, followStatus);
    } else if (error instanceof ProviderRejectedError) await update("failed", error.failureCode, 0, followStatus);
    else await update("unknown", "send_outcome_unknown", 0, followStatus);
    return true;
  }
  await update(follows ? "sent" : "waiting", null, 0, followStatus, messageId);
  return true;
}

export async function recoverStaleFollowReplies(pool: Pool, olderThan: Date, connectionId?: string): Promise<void> {
  await pool.query("UPDATE instagram_follow_conversations SET status='unknown',failure_code='worker_interrupted',recovered_at=clock_timestamp() WHERE status='sending' AND attempt_started_at<$1 AND ($2::uuid IS NULL OR connection_id=$2)", [olderThan, connectionId ?? null]);
}
