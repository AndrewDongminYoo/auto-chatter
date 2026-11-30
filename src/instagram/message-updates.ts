import type { Pool, PoolClient } from "pg";
import { isRecord } from "../app/auth.ts";
import { readAttachments, storableText, validMid, type InstagramAttachment } from "./message-events.ts";
import { lockMessageIds } from "./follow-flow.ts";

// A message the account sent from the Instagram app, or its unsend (#20, docs/specs/2026-11-30-instagram-inbox-echoes-edits.md).
// An echo is never an inbound DM: it opens no window, writes no active contact ledger row and reaches no automation.
export interface InstagramMessageEcho {
  accountId: string;
  // The person's messaging sender ID. Empty only for an unsend whose envelope names no recipient.
  recipientId: string;
  messageId: string;
  // Empty for an attachment-only, unsupported or deleted echo.
  text: string;
  timestamp: Date;
  content: "text" | "attachment" | "unsupported" | "deleted";
  attachments?: InstagramAttachment[];
}

// The sender edited an inbound typed DM (#20). Only the latest text is kept.
export interface InstagramMessageEdit {
  accountId: string;
  senderId: string;
  messageId: string;
  text: string;
  // Meta's num_edit. Duplicate and out-of-order edits converge on the highest one.
  editCount: number;
}

export interface InstagramMessageUpdates {
  echoes: InstagramMessageEcho[];
  edits: InstagramMessageEdit[];
}

const recipientIdOk = (value: unknown): value is string => typeof value === "string" && /^[0-9]{1,40}$/.test(value);
// The inbound DM text rules: a string of at most 10,000 UTF-16 units that PostgreSQL can store.
const textOk = (value: unknown): value is string => typeof value === "string" && value.length <= 10000 && storableText(value);
const EDIT_COUNT_MAX = 2147483647;

// Reads the echoes and edits of a signed webhook body by payload shape, whichever subscription field delivered them. A
// malformed event is skipped, like a malformed DM, so one bad event never makes Meta redeliver the whole body.
export function parseMessageUpdates(body: Uint8Array): InstagramMessageUpdates {
  const payload: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  if (!isRecord(payload) || payload.object !== "instagram" || !Array.isArray(payload.entry)) throw new Error("Invalid Instagram webhook payload");
  const updates: InstagramMessageUpdates = { echoes: [], edits: [] };
  for (const entry of payload.entry) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !Array.isArray(entry.messaging)) continue;
    for (const event of entry.messaging) {
      if (!isRecord(event) || event.is_self === true || typeof event.timestamp !== "number" || !Number.isSafeInteger(event.timestamp) || event.timestamp <= 0) continue;
      const timestamp = new Date(event.timestamp);
      if (!Number.isFinite(timestamp.getTime())) continue;
      const sender = isRecord(event.sender) ? event.sender.id : undefined;
      const recipient = isRecord(event.recipient) ? event.recipient.id : undefined;
      if (isRecord(event.message_edit)) {
        // The person edits a message they sent, so the envelope is an inbound one.
        const edit = event.message_edit;
        if (!recipientIdOk(sender) || sender === entry.id || recipient !== entry.id || !validMid(edit.mid) || !textOk(edit.text)) continue;
        if (typeof edit.num_edit !== "number" || !Number.isSafeInteger(edit.num_edit) || edit.num_edit < 0 || edit.num_edit > EDIT_COUNT_MAX) continue;
        updates.edits.push({ accountId: entry.id, senderId: sender, messageId: edit.mid, text: edit.text, editCount: edit.num_edit });
        continue;
      }
      const message = event.message;
      if (!isRecord(message) || message.is_echo !== true || !validMid(message.mid)) continue;
      const base = { accountId: entry.id, messageId: message.mid, timestamp };
      if (message.is_deleted === true) {
        // An unsend may name only the message. When the envelope names the people, the sender must be this account and
        // the recipient a person, so a forged envelope cannot name another account.
        if (sender !== undefined && sender !== entry.id) continue;
        if (recipient !== undefined && (!recipientIdOk(recipient) || recipient === entry.id)) continue;
        updates.echoes.push({ ...base, recipientId: recipient ?? "", text: "", content: "deleted" });
        continue;
      }
      if (sender !== entry.id || !recipientIdOk(recipient) || recipient === entry.id) continue;
      const echo = { ...base, recipientId: recipient };
      if (message.text !== undefined) {
        if (!textOk(message.text)) continue;
        const attachments = readAttachments(message.attachments);
        updates.echoes.push({ ...echo, text: message.text, content: "text", ...(attachments.length ? { attachments } : {}) });
        continue;
      }
      const attachments = readAttachments(message.attachments);
      if (attachments.length) updates.echoes.push({ ...echo, text: "", content: "attachment", attachments });
      else if (message.is_unsupported === true) updates.echoes.push({ ...echo, text: "", content: "unsupported" });
    }
  }
  return updates;
}

// Takes, before any echo of the batch is stored, an exclusive lock for every echo conversation (connection and
// recipient) the batch can insert a row into, in (connection, recipient) order. The echoes route pages by an ID cursor
// (`id < before`), so the echoes of one conversation must commit in the order of their IDs, as the inbound DMs do
// (lockInboxConversations, #127): holding the lock from before the INSERT that allocates the ID until COMMIT makes a
// second echo of the conversation take its ID only after the first one committed. The key is apart from the inbound
// conversation lock, so an echo never waits for a DM or a state change. An echo dated more than a minute ahead and an
// unsend without a recipient insert into no conversation and lock none. The caller holds the connections FOR SHARE.
async function lockEchoConversations(client: PoolClient, echoes: readonly InstagramMessageEcho[], now: Date): Promise<void> {
  const batch = echoes.filter((echo) => echo.recipientId && echo.timestamp.getTime() <= now.getTime() + 60000);
  if (!batch.length) return;
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('inbox-echo-conversation:' || l.connection_id::text || ':' || l.recipient_id, 0))
     FROM (SELECT DISTINCT c.id AS connection_id,m.recipient_id
       FROM unnest($1::text[],$2::text[],$3::timestamptz[]) AS m(account_id,recipient_id,message_at)
       JOIN instagram_connections c ON c.account_id=m.account_id AND c.active AND c.inbox_enabled AND c.inbox_enabled_at<=m.message_at
       ORDER BY c.id,m.recipient_id) l`,
    [batch.map((echo) => echo.accountId), batch.map((echo) => echo.recipientId), batch.map((echo) => echo.timestamp)],
  );
}

// Stores echoes and applies edits in one transaction, after ingestMessages committed the batch's inbound DMs. It writes
// only instagram_inbox_echoes and the text and edit_count of instagram_inbox_messages, so no window, ledger, label rule,
// reply wait, follow confirmation, kept DM, DM trigger, handoff or reopen sees an echo or an edit.
// Lock order, as ingestMessages: the message-ID locks (so an edit waits for a concurrent delivery of its original, and an
// unsend for its echo), then every connection of the accounts FOR SHARE in ID order, before any row write, so the
// transaction queues behind the deletion functions instead of deadlocking with them, then the echo conversations.
export async function ingestMessageUpdates(pool: Pool, updates: InstagramMessageUpdates, now = new Date()): Promise<void> {
  const keyed = [...updates.edits, ...updates.echoes];
  if (!keyed.length) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await lockMessageIds(client, keyed);
    await client.query("SELECT 1 FROM instagram_connections WHERE account_id=ANY($1::text[]) ORDER BY id FOR SHARE", [[...new Set(keyed.map((update) => update.accountId))]]);
    await lockEchoConversations(client, updates.echoes, now);
    // An edit replaces the text of every stored copy of the sender's typed DM on the account's connections, as a
    // withdrawal clears them, and only when its num_edit is higher than the stored one. A postback, an attachment, an
    // unsupported message, a withdrawn message and a withdrawal-first row never change. An edit whose original is not
    // stored is dropped: an original that arrives later keeps its first text and no edit mark.
    for (const edit of updates.edits)
      await client.query(
        `UPDATE instagram_inbox_messages m SET text=$4,edit_count=$5
         FROM instagram_connections c
         WHERE c.account_id=$1 AND m.connection_id=c.id AND m.workspace_id=c.workspace_id AND m.message_id=$2
           AND m.recipient_id=$3 AND m.kind='text' AND m.deleted_at IS NULL AND coalesce(m.edit_count,-1)<$5`,
        [edit.accountId, edit.messageId, edit.senderId, edit.text, edit.editCount],
      );
    for (const echo of updates.echoes) {
      if (echo.content === "deleted") {
        // An unsend clears every stored copy, active connection or not, and keeps the row, kind and time. One that
        // arrives first stores a 'deleted' row on a connection that stores echoes, so the late echo stores no content;
        // without a recipient the row has a NULL recipient_id, and the late echo fills it in and takes a new ID under its
        // conversation lock, so the row enters the conversation in ID order and the `id < before` cursor never skips it.
        await client.query(
          `UPDATE instagram_inbox_echoes e SET text='',attachments=NULL,deleted_at=coalesce(e.deleted_at,clock_timestamp())
           FROM instagram_connections c WHERE c.account_id=$1 AND e.connection_id=c.id AND e.workspace_id=c.workspace_id AND e.message_id=$2`,
          [echo.accountId, echo.messageId],
        );
      }
      if (echo.timestamp.getTime() > now.getTime() + 60000) continue;
      await client.query(
        `INSERT INTO instagram_inbox_echoes(workspace_id,connection_id,recipient_id,message_id,text,kind,message_at,attachments,deleted_at)
         SELECT workspace_id,id,$2,$3,$4,$5,$6,$7::jsonb,CASE WHEN $5='deleted' THEN clock_timestamp() END FROM instagram_connections
         WHERE account_id=$1 AND active AND inbox_enabled AND inbox_enabled_at<=$6
         ORDER BY id
         ON CONFLICT(connection_id,message_id) DO UPDATE SET recipient_id=EXCLUDED.recipient_id,id=DEFAULT
         WHERE instagram_inbox_echoes.recipient_id IS NULL AND EXCLUDED.recipient_id IS NOT NULL`,
        [echo.accountId, echo.recipientId || null, echo.messageId, echo.text, echo.content, echo.timestamp, echo.attachments?.length ? JSON.stringify(echo.attachments) : null],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
