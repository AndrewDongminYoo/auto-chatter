import { processNextManualReply, assertManualReplyAllowed, recoverStaleManualReplies } from "../instagram/manual-reply-worker.ts";
import { instagramAdapter, partitionInstagramEvents } from "../instagram/channel-adapter.ts";
import { ingestMessageReads, parseMessageReadEvents } from "../instagram/message-reads.ts";
import { ingestMessageUpdates, parseMessageUpdates } from "../instagram/message-updates.ts";
import { clearExpiredUnmatchedReplies, ingestMessages, processNextFollowReply, reconcileUnmatchedReplies, recoverStaleFollowReplies } from "../instagram/follow-flow.ts";
import { readMetaGraphError, type IdentityCheck } from "../instagram/meta-graph-error.ts";
import { clearReauthRequired, markReauthRequired } from "../app/instagram-reauth.ts";
import { refreshDueInstagramTokensWithFailures } from "../app/instagram-token-refresh.ts";
import { checkDueInstagramSubscriptions } from "../app/instagram-subscription-check.ts";
import { deliveryRecipientOptedOut } from "../instagram/channel-consent.ts";
import { assertActiveContactLimit } from "../instagram/active-contact-limit.ts";
import { durableLimits, type LimiterNamespace } from "./auth-limiter.ts";
// The Durable Object class behind AUTH_LIMITER must be exported from the Worker's main module.
export { AuthLimiter } from "./auth-limiter.ts";
export interface Env extends AuthEnv, InstagramOAuthEnv {
  AUTH_LIMITER: LimiterNamespace;
  HYPERDRIVE: { connectionString: string };
  REPLY_QUEUE: { send(body: { connectionId: string }): Promise<void> };
  INSTAGRAM_APP_SECRET: string;
  INSTAGRAM_VERIFY_TOKEN: string;
  META_INSTAGRAM_CONNECTION_ID: string;
  META_INSTAGRAM_ACCOUNT_ID: string;
  META_GRAPH_VERSION: string;
  META_INSTAGRAM_ACCESS_TOKEN: string;
  SEND_ENABLED: string;
}

export interface ReplyBatch {
  messages: readonly { body: unknown; ack(): void; retry(options: { delaySeconds: number }): void }[];
}

async function tokenRotated(pool: Pool, connectionId: string, encryptedToken: string): Promise<boolean> {
  const current = await pool.query<{ rotated: boolean }>(
    `SELECT access_token_encrypted IS DISTINCT FROM $2 AS rotated FROM instagram_connections
     WHERE id=$1 AND active AND send_enabled AND token_expires_at>now()
       AND (send_paused_until IS NULL OR send_paused_until<=now())`,
    [connectionId, encryptedToken],
  );
  return current.rows[0]?.rotated === true;
}

async function wakeDueReplies(pool: Pool, env: Env, scope?: { connectionId: string } | { accountIds: string[] }): Promise<void> {
  if (env.SEND_ENABLED !== "true") return;
  // A connection at its private reply budget (#60) is due only for manual replies and follow confirmations, so
  // the wake after a queue message does not queue it again for replies it cannot claim. Campaign rows (#36) are due
  // while their run is running and the connection has campaign budget left; they share the send switch, the token
  // and the connection pause with the other automated sends. DM flow deliveries (#291) are Send API DMs: no budget
  // holds them, only the send switch, the token, the connection pause and their own due predicate. The unscoped cron wake
  // queues the connections it woke least recently first and then stamps the ones it queued, so beyond the bound
  // every due connection is reached in rotation; scoped wakes keep the ID order and do not stamp.
  const due = await pool.query<{ id: string }>(
    `SELECT c.id FROM instagram_connections c
     WHERE ($1::uuid IS NULL OR c.id=$1) AND ($2::text[] IS NULL OR c.account_id=ANY($2))
       AND (c.send_paused_until IS NULL OR c.send_paused_until<=now())
       AND (EXISTS(SELECT 1 FROM instagram_manual_replies manual WHERE manual.connection_id=c.id AND manual.status='pending' AND manual.next_attempt_at<=now()
         AND (manual.scheduled_at IS NULL OR manual.scheduled_at<=now())
         AND NOT EXISTS(SELECT 1 FROM instagram_manual_replies earlier WHERE earlier.workspace_id=manual.workspace_id AND earlier.connection_id=manual.connection_id AND earlier.recipient_id=manual.recipient_id
           AND (earlier.status='sending'
             OR (earlier.status='pending' AND (earlier.created_at,earlier.id)<(manual.created_at,manual.id)
               AND (earlier.scheduled_at IS NULL OR earlier.scheduled_at<=now()))
             OR (earlier.status='unknown' AND earlier.resolved_at IS NULL))))
       OR (c.send_enabled AND c.access_token_encrypted IS NOT NULL AND c.token_expires_at>now()
       AND ((EXISTS(SELECT 1 FROM private_reply_outbox reply WHERE reply.connection_id=c.id AND reply.status='pending' AND reply.next_attempt_at<=now()
         AND NOT EXISTS(SELECT 1 FROM instagram_contact_automation automation WHERE automation.workspace_id=reply.workspace_id
           AND automation.connection_id=reply.connection_id AND automation.sender_id=reply.sender_id AND (automation.paused OR automation.handoff_paused)))
         AND ${privateReplyBudgetOpenSql("c.id")})
       OR EXISTS(SELECT 1 FROM instagram_follow_conversations flow JOIN private_reply_outbox reply ON reply.id=flow.reply_id
         WHERE flow.connection_id=c.id AND flow.status='pending' AND flow.next_attempt_at<=now()
         AND NOT EXISTS(SELECT 1 FROM instagram_contact_automation automation WHERE automation.workspace_id=reply.workspace_id
           AND automation.connection_id=reply.connection_id AND automation.sender_id=reply.sender_id AND (automation.paused OR automation.handoff_paused)))
       OR EXISTS(SELECT 1 FROM flow_dm_deliveries dm WHERE dm.connection_id=c.id AND ${dmFlowDeliveryDueSql("dm")})
       OR (EXISTS(SELECT 1 FROM campaign_deliveries delivery WHERE delivery.connection_id=c.id AND ${campaignDeliveryDueSql("delivery")})
         AND ${campaignBudgetOpenSql("c.id")}))))
     ORDER BY CASE WHEN $3 THEN c.send_woken_at END NULLS FIRST, c.id LIMIT 100`,
    [scope && "connectionId" in scope ? scope.connectionId : null, scope && "accountIds" in scope ? scope.accountIds : null, !scope],
  );
  const queued: string[] = [];
  try {
    for (const row of due.rows) {
      await env.REPLY_QUEUE.send({ connectionId: row.id });
      queued.push(row.id);
    }
  } finally {
    // Only connections whose message was published move to the back, so a publish failure leaves the rest first
    // in line. The stamp locks in ID order and skips a row another transaction holds, so it never waits on or
    // deadlocks with a connection lock; a skipped connection stays early in the rotation.
    if (!scope && queued.length > 0)
      await pool.query(
        `UPDATE instagram_connections SET send_woken_at=now()
         WHERE id IN (SELECT id FROM instagram_connections WHERE id=ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE SKIP LOCKED)`,
        [queued],
      );
  }
}

async function readBody(request: Request, limit = 1024 * 1024): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

// Meta's deauthorize callback (#16). Nothing reaches the database until the signed request verifies.
async function deauthorize(request: Request, env: Env, correlationId: string): Promise<Response> {
  if (!env.INSTAGRAM_OAUTH_APP_SECRET || !env.HYPERDRIVE?.connectionString) throw new ConfigurationError("Deauthorize callback not configured");
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const body = await readBody(request, DEAUTHORIZE_BODY_LIMIT);
  if (body === null) return new Response(null, { status: 413 });
  const verified = parseDeauthorizeBody(body, env.INSTAGRAM_OAUTH_APP_SECRET);
  if (verified === null) return new Response(null, { status: 400 });
  const pool = openPool(env, correlationId);
  try {
    const { disconnected, skipped } = await deauthorizeInstagramUser(pool, verified);
    // Only the internal connection IDs are logged, never the Instagram user ID or the signed request.
    for (const [code, ids] of [
      ["connection_disconnected", disconnected],
      ["connection_skipped", skipped],
    ] as const)
      for (const connectionId of ids) logOperation({ event: "instagram_deauthorized", code, correlation_id: correlationId, connection_id: connectionId }, "info");
    if (!disconnected.length && !skipped.length) logOperation({ event: "instagram_deauthorized", code: "no_connection_matched", correlation_id: correlationId }, "info");
    return new Response(null, { status: 200 });
  } finally {
    await pool.end();
  }
}

async function receive(request: Request, env: Env, correlationId: string): Promise<Response> {
  const page = publicPage(request);
  if (page) return page;
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/"))
    return appApi(
      request,
      { ...env, ...durableLimits(env.AUTH_LIMITER) },
      (poolCorrelationId) => openPool(env, poolCorrelationId),
      fetch,
      async (connectionId) => {
        if (env.SEND_ENABLED === "true") await env.REPLY_QUEUE.send({ connectionId });
      },
      correlationId,
    );
  if (url.pathname.startsWith("/v1/"))
    // A flow start (#48) wakes its connection like a dashboard manual reply; the cron repairs a missed wake.
    return publicApi(request, durableLimits(env.AUTH_LIMITER), (poolCorrelationId) => openPool(env, poolCorrelationId), correlationId, {
      enabled: env.SEND_ENABLED === "true",
      wake: async (connectionId) => {
        if (env.SEND_ENABLED === "true") await env.REPLY_QUEUE.send({ connectionId });
      },
    });
  if (url.pathname === "/instagram/deauthorize") return deauthorize(request, env, correlationId);
  if (url.pathname !== "/webhooks/instagram") return new Response(null, { status: 404 });
  if (!env.INSTAGRAM_APP_SECRET || !env.INSTAGRAM_VERIFY_TOKEN) throw new ConfigurationError("Webhook secrets missing");
  if (request.method === "GET") {
    const challenge = verifySubscription(url.searchParams, env.INSTAGRAM_VERIFY_TOKEN);
    return new Response(challenge, { status: challenge === null ? 403 : 200 });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  const body = await readBody(request);
  if (body === null) return new Response(null, { status: 413 });
  if (!verifySignature(body, request.headers.get("x-hub-signature-256"), env.INSTAGRAM_APP_SECRET)) return new Response(null, { status: 403 });
  let comments;
  let messages;
  let reads;
  let updates;
  try {
    ({ comments, messages } = partitionInstagramEvents(instagramAdapter.decodeWebhook(body)));
    reads = parseMessageReadEvents(body);
    updates = parseMessageUpdates(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  const pool = openPool(env, correlationId);
  try {
    await ingestComments(pool, comments);
    await ingestMessages(pool, messages);
    try {
      await wakeDueReplies(pool, env, {
        accountIds: [...new Set([...comments, ...messages].map((event) => event.accountId))],
      });
    } catch {
      // The commit is durable. Cron repairs the DB-to-Queue publication gap.
      logOperation({ event: "queue_publish_failed", code: "reply_notification_failed", correlation_id: correlationId });
    }
    // Edits and echoes (#20) come after the inbound DMs are committed and woken, so an edit finds an original of the
    // same body and a failed write cannot delay a send; like a read, they create no due work, so nothing is woken.
    await ingestMessageUpdates(pool, updates);
    // Reads are stored last, after the comments and DMs are committed and woken, so a failed read write cannot delay
    // them. It returns 503 and Meta redelivers the body, whose comments and DMs are then deduplicated. A read creates
    // no due work, so its account is not woken.
    await ingestMessageReads(pool, reads);
    return new Response(null, { status: 200 });
  } finally {
    await pool.end();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Cloudflare's request ID, so a log line can be matched to the invocation in Workers Logs.
    const correlationId = request.headers.get("cf-ray") ?? crypto.randomUUID();
    try {
      return await receive(request, env, correlationId);
    } catch (error) {
      logOperation({ event: "request_failed", code: failureCode(error), correlation_id: correlationId });
      return new Response(null, { status: 503 });
    }
  },
  async queue(batch: ReplyBatch, env: Env): Promise<void> {
    const correlationId = crypto.randomUUID();
    for (const message of batch.messages) {
      if (env.SEND_ENABLED !== "true" || !isRecord(message.body) || !isUuid(message.body.connectionId)) {
        message.ack();
        continue;
      }
      try {
        const connectionId = (message.body as { connectionId: string }).connectionId;
        const pool = openPool(env, correlationId);
        try {
          const result = await pool.query("SELECT id,workspace_id,account_id,access_token_encrypted,send_enabled,token_expires_at>now() AS token_valid FROM instagram_connections WHERE id=$1", [connectionId]);
          const connection = result.rows[0];
          if (connection && (!connection.send_enabled || !connection.token_valid || !connection.access_token_encrypted)) {
            await processNextManualReply(pool, connectionId, null, connection.access_token_encrypted);
          } else if (connection) {
            if (!env.TOKEN_ENCRYPTION_KEY) throw new ConfigurationError("Token encryption not configured");
            const accessToken = openSecret(connection.access_token_encrypted, tokenKeys(env)!, `${connection.workspace_id}:${connection.account_id}`);
            const rawGraphFetch: typeof fetch = async (input, init) => {
              const response = await fetch(input, { ...init, redirect: "manual" });
              if (response.status >= 300 && response.status < 400) {
                await response.body?.cancel();
                throw new Error("Meta Graph redirect refused");
              }
              return response;
            };
            const graphFetch: typeof fetch = async (input, init) => {
              if (init?.method === "POST") {
                const current = await pool.query("SELECT 1 FROM instagram_connections WHERE id=$1 AND active AND send_enabled AND token_expires_at>now() AND access_token_encrypted=$2 AND (send_paused_until IS NULL OR send_paused_until<=now())", [
                  connectionId,
                  connection.access_token_encrypted,
                ]);
                if (!current.rowCount) throw (await tokenRotated(pool, connectionId, connection.access_token_encrypted)) ? new PreSendVerificationError("retry", "token_rotated") : new PreSendVerificationError("block", "connection_changed");
                const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
                if (body?.recipient?.comment_id) {
                  // The reply's rule or flow must still be on; a flow run keeps its pinned version.
                  const rule = await pool.query(
                    `SELECT reply.workspace_id::text,reply.sender_id,reply.recipient_id,
                      coalesce(rule.enabled,flow.enabled) AS source_enabled,reply.flow_run_id IS NOT NULL AS from_flow,
                      NOT EXISTS(SELECT 1 FROM instagram_contact_automation automation WHERE automation.workspace_id=reply.workspace_id
                      AND automation.connection_id=reply.connection_id AND automation.sender_id=reply.sender_id AND (automation.paused OR automation.handoff_paused)) AS automation_active
                     FROM private_reply_outbox reply LEFT JOIN instagram_comment_rules rule ON rule.id=reply.rule_id
                     LEFT JOIN flow_runs run ON run.id=reply.flow_run_id LEFT JOIN flows flow ON flow.id=run.flow_id
                    WHERE reply.connection_id=$1 AND reply.comment_id=$2 AND reply.status='sending'`,
                    [connectionId, body.recipient.comment_id],
                  );
                  if (!rule.rowCount) throw new PreSendVerificationError("block", "inactive_rule");
                  if (rule.rows[0].source_enabled !== true) throw new PreSendVerificationError("block", rule.rows[0].from_flow ? "inactive_flow" : "inactive_rule");
                  if (rule.rows[0].automation_active === false) throw new PreSendVerificationError("retry", "contact_paused");
                  const reply = rule.rows[0];
                  try {
                    if (
                      await deliveryRecipientOptedOut(pool, {
                        workspaceId: reply.workspace_id,
                        connectionId,
                        senderId: reply.sender_id,
                      })
                    )
                      throw new PreSendVerificationError("block", "recipient_opted_out");
                  } catch (error) {
                    if (error instanceof PreSendVerificationError) throw error;
                    throw new PreSendVerificationError("retry", "consent_unavailable");
                  }
                  await assertActiveContactLimit(pool, reply.workspace_id, connectionId, { kind: "comment_sender", id: reply.sender_id });
                }
              }
              const response = await rawGraphFetch(input, init);
              const postError = init?.method === "POST" && response.status >= 400 && response.status < 500 ? await readMetaGraphError(response.clone()) : null;
              const definitePostRejection = postError?.code != null && !postError.transient;
              if (!response.ok && (init?.method !== "POST" || definitePostRejection) && (await tokenRotated(pool, connectionId, connection.access_token_encrypted))) {
                await response.body?.cancel();
                throw new PreSendVerificationError("retry", "token_rotated");
              }
              return response;
            };
            // Records or clears the reconnect marker for this token after an identity read. It never changes
            // the reply outcome: a failed write is logged with a fixed code. Each outcome is written once per
            // message, because one send can read the identity twice. An accepted read clears only token_rejected:
            // it proves the token works, not that Meta will refresh it (refresh_rejected).
            const reported = new Set<IdentityCheck>();
            const onIdentity = async (check: IdentityCheck): Promise<void> => {
              if (reported.has(check)) return;
              reported.add(check);
              try {
                if (check === "rejected") await markReauthRequired(pool, connectionId, connection.access_token_encrypted, "token_rejected");
                else await clearReauthRequired(pool, connectionId, connection.access_token_encrypted, "token_rejected");
              } catch (error) {
                logOperation({
                  event: "reauth_record_failed",
                  code: failureCode(error),
                  correlation_id: correlationId,
                  connection_id: connectionId,
                });
              }
            };
            const config = {
              graphVersion: env.META_GRAPH_VERSION,
              accessToken,
              accountId: connection.account_id,
              connectionId,
              fetchImpl: graphFetch,
              onIdentity,
            };
            // Manual replies own active handoff conversations and share the normal DM window.
            const manualProcessed = await processNextManualReply(
              pool,
              connectionId,
              new InstagramFollowTransport({
                ...config,
                fetchImpl: graphFetch,
                beforeSend: async (context) => {
                  if (env.SEND_ENABLED !== "true") throw new PreSendVerificationError("block", "global_send_disabled");
                  await assertManualReplyAllowed(pool, context.replyId, context.attemptId, connectionId, connection.access_token_encrypted);
                },
              }),
              connection.access_token_encrypted,
            );
            // Follow confirmations have a shorter delivery window than comment private replies.
            const followProcessed =
              !manualProcessed &&
              (await processNextFollowReply(
                pool,
                connectionId,
                new InstagramFollowTransport({
                  ...config,
                  fetchImpl: graphFetch,
                  beforeSend: async (context) => {
                    const permitted = await pool.query(
                      `SELECT reply.workspace_id::text,reply.sender_id,flow.recipient_id,
                        NOT EXISTS(SELECT 1 FROM instagram_contact_automation automation WHERE automation.workspace_id=reply.workspace_id
                  AND automation.connection_id=reply.connection_id AND automation.sender_id=reply.sender_id AND (automation.paused OR automation.handoff_paused)) AS automation_active
                FROM instagram_follow_conversations flow
                JOIN private_reply_outbox reply ON reply.id=flow.reply_id JOIN instagram_comment_rules rule ON rule.id=reply.rule_id
                JOIN instagram_connections c ON c.id=flow.connection_id
                WHERE flow.reply_id=$1 AND flow.attempt_id=$2 AND flow.status='sending' AND flow.confirmed_at>now()-interval '24 hours'
                  AND rule.enabled AND c.id=$3 AND c.active AND c.send_enabled AND c.token_expires_at>now() AND c.access_token_encrypted=$4
                  AND (c.send_paused_until IS NULL OR c.send_paused_until<=now())`,
                      [context.replyId, context.attemptId, connectionId, connection.access_token_encrypted],
                    );
                    if (permitted.rows[0]?.automation_active === false) throw new PreSendVerificationError("retry", "contact_paused");
                    if (!permitted.rowCount) throw (await tokenRotated(pool, connectionId, connection.access_token_encrypted)) ? new PreSendVerificationError("retry", "token_rotated") : new PreSendVerificationError("block", "delivery_not_permitted");
                    const reply = permitted.rows[0];
                    try {
                      if (
                        await deliveryRecipientOptedOut(pool, {
                          workspaceId: reply.workspace_id,
                          connectionId,
                          senderId: reply.sender_id,
                        })
                      )
                        throw new PreSendVerificationError("block", "recipient_opted_out");
                    } catch (error) {
                      if (error instanceof PreSendVerificationError) throw error;
                      throw new PreSendVerificationError("retry", "consent_unavailable");
                    }
                    await assertActiveContactLimit(pool, reply.workspace_id, connectionId, { kind: "comment_sender", id: reply.sender_id });
                  },
                }),
              ));
            const globalSendEnabled = env.SEND_ENABLED === "true";
            // graphFetch refuses a POST on a paused connection as a block (connection_changed). For a DM flow row or a
            // campaign row a pause is a deferral, as in their guards, so a pause recorded after the guard defers the
            // row too, without spending a retry.
            const deferringGraphFetch: typeof fetch = async (input, init) => {
              try {
                return await graphFetch(input, init);
              } catch (error) {
                if (error instanceof PreSendVerificationError && error.failureCode === "connection_changed") {
                  const paused = await pool.query("SELECT 1 FROM instagram_connections WHERE id=$1 AND active AND send_enabled AND token_expires_at>now() AND send_paused_until>now()", [connectionId]);
                  if (paused.rowCount) throw new PreSendVerificationError("retry", "connection_paused");
                }
                throw error;
              }
            };
            // The first message of a run that a DM started (#291) is an automation response: it goes after manual
            // replies and follow confirmations and before private replies and campaign rows. Its final guard runs
            // again in beforeSend, and graphFetch checks the connection once more just before the POST.
            const dmProcessed =
              !manualProcessed &&
              !followProcessed &&
              (await processNextDmFlowDelivery(
                pool,
                connectionId,
                new InstagramFollowTransport({
                  ...config,
                  fetchImpl: deferringGraphFetch,
                  beforeSend: (context) =>
                    assertDmFlowDeliveryAllowed(pool, {
                      workspaceId: connection.workspace_id,
                      id: context.replyId,
                      attempt: context.attemptId,
                      connectionId,
                      encryptedToken: connection.access_token_encrypted,
                      globalSendEnabled,
                    }),
                }),
                connection.access_token_encrypted,
                { globalSendEnabled },
              ));
            const replyProcessed = !manualProcessed && !followProcessed && !dmProcessed && (await processNextPrivateReply(pool, new InstagramLoginPrivateReplyTransport(config), () => new Date(), connectionId, correlationId));
            // A campaign row (#36) is sent only when no automation of this connection had a row, so automations
            // keep priority. Its final guard runs again in beforeSend, and graphFetch checks the connection once more
            // just before the POST.
            if (!manualProcessed && !followProcessed && !dmProcessed && !replyProcessed) {
              await processNextCampaignDelivery(
                pool,
                connectionId,
                new InstagramFollowTransport({
                  ...config,
                  fetchImpl: deferringGraphFetch,
                  beforeSend: (context) =>
                    assertCampaignDeliveryAllowed(pool, {
                      workspaceId: connection.workspace_id,
                      id: context.replyId,
                      attempt: context.attemptId,
                      connectionId,
                      encryptedToken: connection.access_token_encrypted,
                      globalSendEnabled,
                    }),
                }),
                connection.access_token_encrypted,
                { globalSendEnabled },
              );
            }
          }
          await wakeDueReplies(pool, env, { connectionId });
        } finally {
          await pool.end();
        }
        message.ack();
      } catch (error) {
        logOperation({
          event: "queue_message_failed",
          code: failureCode(error),
          correlation_id: correlationId,
          connection_id: (message.body as { connectionId: string }).connectionId,
        });
        message.retry({ delaySeconds: 60 });
      }
    }
  },
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const correlationId = crypto.randomUUID();
    let failed: boolean;
    try {
      failed = await runScheduledSteps(env, correlationId);
    } catch (error) {
      // Only opening or closing the pool reaches here; its raw message stays out of the logs and the error.
      failed = true;
      logOperation({ event: "cron_run_failed", code: failureCode(error), correlation_id: correlationId });
    }
    if (failed) throw new Error("Cloudflare scheduled recovery failed");
  },
};

// Each step records its outcome in scheduled_steps and a failure never stops the later steps; the run still
// fails at the end so Cloudflare reports it. A failed record write is logged and fails the run too, because the
// stored outcome is then stale. The outcomes are written in two statements: those of the steps before alerts,
// so the alerts step sees a failed write, and then the alerts and cron rows. Returns whether any step or record
// write failed.
async function runScheduledSteps(env: Env, correlationId: string): Promise<boolean> {
  const pool = openPool(env, correlationId);
  let failed = false;
  // Every fetch of this invocation goes through one counter, so webhook delivery claims only what the
  // subrequests left after token refresh can carry. A call is counted before it starts, also when it fails.
  let subrequests = 0;
  const countedFetch: typeof fetch = (input, init) => {
    subrequests++;
    return fetch(input, init);
  };
  let outcomes: StepOutcome[] = [];
  const step = async (name: OperationStep, run: () => Promise<unknown>): Promise<void> => {
    let failure: string | null = null;
    try {
      await run();
    } catch (error) {
      failed = true;
      failure = failureCode(error);
      logOperation({ event: "cron_step_failed", code: failure, correlation_id: correlationId, step: name });
    }
    // The time after the step's last query, which is when it finished.
    outcomes.push({ name, failure, at: new Date() });
  };
  const logRecordFailure = (name: OperationStep | "cron", code: string): void => {
    if (name === "cron") logOperation({ event: "cron_record_failed", code, correlation_id: correlationId });
    else logOperation({ event: "cron_step_record_failed", code, correlation_id: correlationId, step: name });
  };
  // Returns whether the row was stored.
  const recordOne = async ({ name, failure, at }: StepOutcome): Promise<boolean> => {
    try {
      await recordStep(pool, name, failure, at);
      return true;
    } catch (error) {
      failed = true;
      logRecordFailure(name, failureCode(error));
      return false;
    }
  };
  // Writes the outcomes collected so far, then the 'cron' row when withCron is set: a run in which every step
  // and every record write succeeded. A failed statement fails the run, and its rows are then written one at a
  // time so the stored outcomes stay current; the 'cron' row, written after the failure, records step_failed.
  // Each row whose own write fails again is logged as when each step wrote its own row. If every row is
  // stored on that retry, every row of the failed statement is logged with the statement's failure code, so a
  // failed run always has a record failure line.
  const flush = async (withCron: boolean): Promise<void> => {
    const pending = outcomes;
    outcomes = [];
    const rows = (): StepOutcome[] => (withCron ? [...pending, { name: "cron", failure: failed ? "step_failed" : null, at: new Date() }] : pending);
    let statementFailure: string;
    try {
      await recordSteps(pool, rows());
      return;
    } catch (error) {
      failed = true;
      statementFailure = failureCode(error);
    }
    const retried = rows();
    let stored = true;
    for (const outcome of retried) if (!(await recordOne(outcome))) stored = false;
    if (stored) for (const { name } of retried) logRecordFailure(name, statementFailure);
  };
  try {
    // The text of a DM kept while its reply was being sent (#108) is removed after 15 minutes. This
    // runs first and needs no other configuration.
    await step("kept_reply_cleanup", () => clearExpiredUnmatchedReplies(pool));
    // Expired OAuth states (#173) are removed in batches; like the kept text, this needs no other configuration.
    await step("oauth_state_cleanup", () => deleteExpiredOAuthStates(pool));
    await step("token_refresh", async () => {
      if (!env.TOKEN_ENCRYPTION_KEY) throw new ConfigurationError("Token encryption not configured");
      // A connection is attempted at most once a day, so a failure fails only the run that attempted it.
      const { failed: refreshFailures } = await refreshDueInstagramTokensWithFailures(pool, tokenKeys(env)!, countedFetch, new Date(), env.META_GRAPH_VERSION, correlationId);
      if (refreshFailures > 0) throw new TokenRefreshFailedError();
    });
    // The webhook subscription check (#179) runs while sending is off too, because receiving still depends on
    // it. A connection is attempted at most once per interval, so a failure fails only the run that attempted it.
    await step("subscription_check", async () => {
      const { failed: checkFailures } = await checkDueInstagramSubscriptions(pool, tokenKeys(env), countedFetch, new Date(), env.META_GRAPH_VERSION, correlationId);
      if (checkFailures > 0) throw new SubscriptionCheckFailedError();
    });
    // During a key rotation (#61) the stored secrets are sealed again with the current key, while sending is off
    // too. Without a previous key, or while it still equals the current key (the first step of the runbook), the
    // step does not run, so it records no row, runs no query and changes no ciphertext.
    if (env.TOKEN_ENCRYPTION_KEY_PREVIOUS && env.TOKEN_ENCRYPTION_KEY_PREVIOUS !== env.TOKEN_ENCRYPTION_KEY)
      await step("token_key_rewrap", async () => {
        const keys = tokenKeys(env);
        try {
          if (!keys) throw new Error("missing");
          sealSecret("key-check", keys, "config-check");
        } catch {
          throw new ConfigurationError("Token encryption not configured");
        }
        const { failed: rewrapFailures } = await rewrapSealedSecrets(pool, keys);
        if (rewrapFailures > 0) throw new TokenKeyRewrapFailedError();
      });
    // Linking a kept DM to its now-sent reply and resuming a delayed flow run only change state or
    // queue a reply, so they run while sending is off too. The link runs first: a DM that answered a reply
    // wait in time must reach the run before the resume times that wait out, and the resume holds a wait
    // for up to 15 minutes while a kept DM that may answer it is still unlinked.
    await step("early_reply_reconcile", () => reconcileUnmatchedReplies(pool));
    await step("flow_resume", () => resumeDueFlowRuns(pool));
    // With sending off, stale recovery, wake, webhook delivery and campaign start do not run and keep their last
    // recorded times.
    if (env.SEND_ENABLED === "true") {
      await step("stale_recovery", async () => {
        await pool.query("UPDATE private_reply_outbox SET status='unknown',failure_code='worker_interrupted',recovered_at=clock_timestamp() WHERE status='sending' AND attempt_started_at<now()-interval '10 minutes'");
        await recoverStaleManualReplies(pool);
        await recoverStaleFollowReplies(pool, new Date(Date.now() - 10 * 60_000));
        await recoverStaleCampaignDeliveries(pool);
        await recoverStaleDmFlowDeliveries(pool);
      });
      await step("wake", () => wakeDueReplies(pool, env));
      // Outbound flow webhooks (#47) are delivered after every message step, so a slow or failing endpoint
      // cannot stop or delay a reply. They share the global send switch: with sending off nothing leaves.
      await step("webhook_delivery", async () => {
        if (!env.TOKEN_ENCRYPTION_KEY) throw new ConfigurationError("Token encryption not configured");
        await deliverDueWebhooks(pool, tokenKeys(env)!, {
          fetchImpl: countedFetch,
          correlationId,
          subrequestsLeft: () => CRON_SUBREQUEST_BUDGET - subrequests,
        });
      });
      // Due campaign approvals start their run (#36): pending delivery rows only, with no provider call or queue
      // message. It shares the global send switch, so with sending off no approval is executed. Then the sweep ends
      // the pending rows that the worker cannot reach and that a block reason applies to (#273), and every running
      // run without a pending or sending row completes, a run with no candidate included. The sweep and the
      // completion also run when an earlier part failed; the step then fails with the first failure, which the step's
      // cron_step_failed line and scheduled_steps record. Each later part failure of the same run gets its own
      // cron_step_part_failed line (#280), written when it happens, so before the step's cron_step_failed line.
      await step("campaign_start", async () => {
        let failure: { error: unknown } | null = null;
        const parts: [OperationPart, () => Promise<unknown>][] = [
          ["start", () => startDueCampaignRuns(pool, { correlationId })],
          ["sweep", () => endUnreachableCampaignDeliveries(pool)],
          ["complete", () => completeCampaignRuns(pool)],
        ];
        for (const [part, run] of parts)
          try {
            await run();
          } catch (error) {
            if (failure)
              logOperation({
                event: "cron_step_part_failed",
                code: failureCode(error),
                correlation_id: correlationId,
                step: "campaign_start",
                part,
              });
            else failure = { error };
          }
        if (failure) throw failure.error;
      });
    }
    await flush(false);
    // The alerts step runs before the 'cron' row is written, so that row counts its failure too; a run whose
    // earlier steps and their record writes all succeeded clears cron_stale in the same run.
    const succeeded = !failed;
    await step("alerts", () => evaluateAlerts(pool, env.SEND_ENABLED === "true", correlationId, succeeded));
    await flush(true);
  } finally {
    await pool.end();
  }
  return failed;
}
import { Pool } from "pg";
import { ingestComments, resumeDueFlowRuns } from "../instagram/store.ts";
import { verifySignature, verifySubscription } from "../instagram/webhook.ts";
import { processNextPrivateReply, PreSendVerificationError } from "../instagram/reply-worker.ts";
import { campaignBudgetOpenSql, privateReplyBudgetOpenSql } from "../instagram/send-quota.ts";
import { assertCampaignDeliveryAllowed, campaignDeliveryDueSql, completeCampaignRuns, endUnreachableCampaignDeliveries, processNextCampaignDelivery, recoverStaleCampaignDeliveries } from "../instagram/campaign-delivery-worker.ts";
import { assertDmFlowDeliveryAllowed, dmFlowDeliveryDueSql, processNextDmFlowDelivery, recoverStaleDmFlowDeliveries } from "../instagram/dm-flow-delivery-worker.ts";
import { InstagramLoginPrivateReplyTransport } from "../instagram/instagram-login-private-reply.ts";
import { publicPage } from "./public-pages.ts";
import { openPool } from "./pool.ts";
import { appApi } from "../app/api.ts";
import { publicApi } from "../app/public-api.ts";
import type { AuthEnv } from "../app/auth.ts";
import { deleteExpiredOAuthStates, type InstagramOAuthEnv } from "../app/instagram-oauth.ts";
import { DEAUTHORIZE_BODY_LIMIT, deauthorizeInstagramUser, parseDeauthorizeBody } from "../app/instagram-deauthorization.ts";

import { openSecret, sealSecret, tokenKeys } from "../app/secrets.ts";
import { rewrapSealedSecrets } from "../app/token-key-rewrap.ts";
import { isRecord, isUuid } from "../app/auth.ts";
import { InstagramFollowTransport } from "../instagram/follow-transport.ts";
import { ConfigurationError, failureCode, logOperation, SubscriptionCheckFailedError, TokenKeyRewrapFailedError, TokenRefreshFailedError, type OperationPart, type OperationStep } from "../app/operations-log.ts";
import { evaluateAlerts, recordStep, recordSteps, type StepOutcome } from "../app/operations-health.ts";
import { CRON_SUBREQUEST_BUDGET, deliverDueWebhooks } from "../app/webhook-delivery.ts";
import { startDueCampaignRuns } from "../app/campaign-runs.ts";
