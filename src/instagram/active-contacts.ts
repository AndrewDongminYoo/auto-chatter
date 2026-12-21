import type { PoolClient } from "pg";
import { logOperation } from "../app/operations-log.ts";
import { PLANS } from "../app/plans.ts";

const PLAN_KEYS = Object.keys(PLANS);
const PLAN_ACTIVE_CONTACTS = Object.values(PLANS).map((plan) => plan.active_contacts_per_month);

/**
 * The ledger statement of an inbound path (received comments and DMs). A received message counts a new person only
 * while the workspace's billing month is below its plan's active contact limit: an outsider who comments or sends a DM
 * cannot push the workspace over the limit and stop every send (docs/specs/2026-11-25-active-contact-limit-design.md).
 * A person already in the month's ledger is left to `record_active_contacts`, whose ON CONFLICT DO NOTHING keeps the
 * row. Sends are not capped here: their triggers record the person after the send's own limit check.
 *
 * The new people of one workspace and month take the free places in activity order, then arrival order: the comments of
 * one batch share their `created_at`. The person key and the month
 * follow `record_active_contacts` (a DM recipient with a currently valid confirmed identity link is its comment sender),
 * as the send check does (ACTIVE_CONTACT_LIMIT_SQL in src/app/plans.ts). The count is read without a lock, so inbound
 * batches committed at the same moment can each take the last free places, as concurrent sends can. A plan outside the
 * catalog is not capped.
 *
 * @param activitySql - One SELECT with the columns workspace_id, connection_id, identity_kind, identity, activity_at,
 *   activity_kind and arrival (a bigint that orders activities received at the same time), using only the parameters in
 *   `values`.
 * @param values - The parameters of `activitySql`.
 * @returns The statement and its parameters, for `recordActiveContacts`.
 */
export function inboundLedgerStatement(activitySql: string, values: readonly unknown[]): { sql: string; values: unknown[] } {
  const plans = values.length + 1;
  return {
    sql: `WITH activity AS MATERIALIZED (${activitySql}),
       keyed AS (
         SELECT a.*,w.plan,
           CASE WHEN public.active_contact_time_zone_valid(w.time_zone)
             THEN date_trunc('month',a.activity_at AT TIME ZONE w.time_zone)::date END AS billing_month,
           CASE WHEN linked.sender_id IS NULL THEN a.identity_kind ELSE 'comment_sender' END AS person_key_kind,
           coalesce(linked.sender_id,a.identity) AS person_key
         FROM activity a JOIN public.workspaces w ON w.id=a.workspace_id
         LEFT JOIN LATERAL (
           SELECT public.active_contact_linked_sender(a.workspace_id,a.connection_id,a.identity) AS sender_id
           WHERE a.identity_kind='dm_recipient'
         ) linked ON true),
       fresh AS (
         SELECT DISTINCT ON (k.workspace_id,k.billing_month,k.connection_id,k.person_key_kind,k.person_key) k.*
         FROM keyed k
         WHERE k.billing_month IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM public.active_contacts c
           WHERE c.workspace_id=k.workspace_id AND c.billing_month=k.billing_month AND c.connection_id=k.connection_id
             AND c.person_key_kind=k.person_key_kind AND c.person_key=k.person_key)
         ORDER BY k.workspace_id,k.billing_month,k.connection_id,k.person_key_kind,k.person_key,k.activity_at,k.arrival),
       months AS MATERIALIZED (
         SELECT m.workspace_id,m.billing_month,
           (SELECT count(*) FROM public.active_contacts c WHERE c.workspace_id=m.workspace_id AND c.billing_month=m.billing_month) AS used
         FROM (SELECT DISTINCT workspace_id,billing_month FROM fresh) m),
       admitted AS (
         SELECT f.*,limits.included,months.used,
           row_number() OVER (PARTITION BY f.workspace_id,f.billing_month
             ORDER BY f.activity_at,f.arrival,f.connection_id,f.person_key_kind,f.person_key) AS place
         FROM fresh f JOIN months ON months.workspace_id=f.workspace_id AND months.billing_month=f.billing_month
         LEFT JOIN unnest($${plans}::text[],$${plans + 1}::int[]) AS limits(plan,included) ON limits.plan=f.plan)
     SELECT public.record_active_contacts(array_agg(workspace_id),array_agg(connection_id),array_agg(identity_kind),
       array_agg(identity),array_agg(activity_at),array_agg(activity_kind))
     FROM admitted WHERE included IS NULL OR used+place<=included`,
    values: [...values, PLAN_KEYS, PLAN_ACTIVE_CONTACTS],
  };
}

/**
 * Runs one write of the billing-month active contact ledger (#51) inside a savepoint of the caller's transaction.
 * The caller runs it as the last statement before COMMIT, so the transaction holds an uncommitted ledger key only
 * while it waits on nothing else; a wait for another ledger key therefore cannot close a lock cycle. A failure rolls
 * back to the savepoint and is logged with the fixed code, and the caller still commits its source write.
 *
 * The write waits at most `lock_timeout` (2 s) for another transaction's uncommitted key of the same person and month.
 * The bound is set on the server, because a client query timeout does not cancel the server statement, and a client
 * timeout here would also cut the ROLLBACK TO and with it the source write. `SET LOCAL` inside the savepoint is undone
 * by ROLLBACK TO; after RELEASE it lasts until the end of the transaction, where only COMMIT follows this write
 * (both callers, ingestComments and ingestMessages, call this last).
 *
 * @param client - The caller's client, inside its open transaction.
 * @param code - The fixed log code for a failure.
 * @param sql - One statement that calls `public.record_active_contacts`.
 * @param values - The statement's parameters.
 */
export async function recordActiveContacts(client: PoolClient, code: string, sql: string, values: readonly unknown[]): Promise<void> {
  await client.query("SAVEPOINT active_contacts");
  try {
    await client.query("SET LOCAL lock_timeout = '2s'");
    await client.query(sql, [...values]);
    await client.query("RELEASE SAVEPOINT active_contacts");
  } catch {
    await client.query("ROLLBACK TO SAVEPOINT active_contacts");
    logOperation({ event: "active_contact_ledger_failed", code }, "warn");
  }
}
