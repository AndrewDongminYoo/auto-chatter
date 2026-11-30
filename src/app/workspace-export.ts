import type { Pool } from "pg";
import { ApiError, type User } from "./auth.ts";
import { roleAllows, type WorkspaceRole } from "./settings.ts";

// Every public table is either exported here or listed in EXCLUDED_TABLES; workspace-export.db.test.ts enforces it.
// "connection" tables carry no workspace_id and are scoped through the workspace's connections; "self"
// is the workspace row itself, which holds its settings.
export const EXPORTED_TABLES: Record<string, { scope: "self" | "workspace" | "connection"; omit?: string[] }> = {
  workspaces: { scope: "self" },
  campaign_drafts: { scope: "workspace", omit: ["create_request_hash"] },
  campaign_approvals: { scope: "workspace", omit: ["create_request_hash"] },
  campaign_approval_events: { scope: "workspace" },
  campaign_runs: { scope: "workspace" },
  campaign_deliveries: { scope: "workspace" },
  workspace_members: { scope: "workspace" },
  workspace_invites: { scope: "workspace", omit: ["token_hash"] },
  instagram_connections: { scope: "workspace", omit: ["access_token_encrypted"] },
  instagram_comment_rules: { scope: "workspace" },
  instagram_comment_events: { scope: "workspace" },
  private_reply_outbox: { scope: "workspace" },
  instagram_follow_conversations: { scope: "connection" },
  // The message ID of every follow reply (#321); the follow row above keeps only the latest one.
  instagram_follow_messages: { scope: "connection" },
  instagram_message_receipts: { scope: "connection" },
  instagram_inbox_messages: { scope: "workspace" },
  // Messages the account sent from the Instagram app (#20), kept apart from the inbound messages above.
  instagram_inbox_echoes: { scope: "workspace" },
  // Kept DM text is removed after 15 minutes and is not exported in the meantime either.
  instagram_unmatched_replies: { scope: "workspace", omit: ["message_text"] },
  instagram_contact_automation: { scope: "workspace" },
  // The automation pause of a messaging sender ID (#291), apart from the comment sender's pause above.
  instagram_dm_automation: { scope: "workspace" },
  // Reads of messages the service sent (#312): identifiers and Meta's read time only.
  instagram_message_reads: { scope: "workspace" },
  // The latest inbound text DM time of a messaging sender ID (#300): identifiers and a time, no DM text.
  instagram_dm_last_inbound: { scope: "workspace" },
  // The Instagram profile username of a messaging sender ID (#395): identifiers, a display username and fetch times.
  instagram_dm_profiles: { scope: "workspace" },
  instagram_contact_identity_links: { scope: "workspace" },
  instagram_contact_identity_link_events: { scope: "workspace" },
  instagram_contact_tags: { scope: "workspace" },
  instagram_contact_segments: { scope: "workspace" },
  // A target snapshot holds identifiers and counts only; its members are exported as their own table.
  instagram_segment_snapshots: { scope: "workspace" },
  instagram_segment_snapshot_members: { scope: "workspace" },
  instagram_contact_fields: { scope: "workspace" },
  instagram_contact_field_values: { scope: "workspace" },
  instagram_inbox_handoffs: { scope: "workspace" },
  instagram_inbox_handoff_events: { scope: "workspace" },
  instagram_inbox_conversations: { scope: "workspace" },
  instagram_inbox_conversation_events: { scope: "workspace" },
  instagram_inbox_read_state: { scope: "workspace" },
  instagram_inbox_labels: { scope: "workspace" },
  instagram_inbox_label_rules: { scope: "workspace" },
  workspace_reply_templates: { scope: "workspace" },
  instagram_inbox_conversation_labels: { scope: "workspace" },
  instagram_inbox_label_events: { scope: "workspace" },
  // Internal notes are exported as their own table, never mixed into the DM messages.
  instagram_inbox_notes: { scope: "workspace" },
  instagram_manual_replies: { scope: "workspace" },
  instagram_manual_reply_events: { scope: "workspace" },
  channel_consent_events: { scope: "workspace" },
  channel_consent_state: { scope: "workspace" },
  flows: { scope: "workspace" },
  flow_versions: { scope: "workspace" },
  flow_runs: { scope: "workspace" },
  flow_step_runs: { scope: "workspace" },
  // A DM start event holds identifiers and the matched flow only, never the DM text.
  instagram_dm_start_events: { scope: "workspace" },
  flow_dm_deliveries: { scope: "workspace" },
  // External flow starts (#48): identifiers only; the request hash is omitted like the other request hashes.
  flow_api_starts: { scope: "workspace", omit: ["request_hash"] },
  flow_api_start_keys: { scope: "workspace", omit: ["request_hash"] },
  webhook_endpoints: { scope: "workspace" },
  // The sealed signing secret never leaves the database; the key ID and its dates are exported.
  webhook_signing_keys: { scope: "workspace", omit: ["secret_encrypted"] },
  webhook_deliveries: { scope: "workspace" },
  webhook_redelivery_events: { scope: "workspace" },
  // Only the key hash stays in the database; the prefix, scopes, dates and last use are exported.
  api_keys: { scope: "workspace", omit: ["key_hash"] },
  api_key_events: { scope: "workspace" },
  data_deletion_records: { scope: "workspace" },
};

// OAuth states hold short-lived login secrets; workspace deletion evidence belongs to workspaces that no longer exist;
// scheduled_steps is service-wide operations state with no workspace data; reminders and their audit are private to
// the member who created them, so an admin's export does not carry other members' reminders. The active contact
// ledger's rows are not exported; EXPORTED_AGGREGATES carries its per-month counts instead.
export const EXCLUDED_TABLES = ["instagram_oauth_states", "workspace_deletion_records", "scheduled_steps", "instagram_inbox_reminders", "instagram_inbox_reminder_events", "active_contacts"];

// Sections built from an excluded table instead of its rows, exported beside the tables. Each query takes the
// workspace ID as $1 and returns rows with no Instagram ID and no per-row time; they count toward the export limits.
export const EXPORTED_AGGREGATES: Record<string, { source: string; sql: string }> = {
  // The active contact ledger (#51) per billing month and connection: its number of rows, with or without a person key.
  active_contact_months: {
    source: "active_contacts",
    sql: `SELECT t.billing_month,t.connection_id,count(*)::int AS active_contacts FROM active_contacts t
      WHERE t.workspace_id=$1 GROUP BY t.billing_month,t.connection_id`,
  },
};
// What the export leaves out, derived from the table settings so the file cannot understate it.
export const EXCLUDED_ITEMS = [...Object.entries(EXPORTED_TABLES).flatMap(([table, { omit = [] }]) => omit.map((column) => `${table}.${column}`)), ...EXCLUDED_TABLES];

// The export is built in Worker memory, so an oversized workspace is refused whole instead of truncated (#166).
type WorkspaceExportLimits = { maxRows: number; maxBytes: number };
export const WORKSPACE_EXPORT_LIMITS: Readonly<WorkspaceExportLimits> = Object.freeze({
  maxRows: 50_000,
  maxBytes: 20 * 1024 * 1024,
});

function scopeFilter(scope: "self" | "workspace" | "connection"): string {
  return scope === "self" ? "t.id=$1" : scope === "workspace" ? "t.workspace_id=$1" : "t.connection_id IN (SELECT id FROM instagram_connections WHERE workspace_id=$1)";
}

// Trusted internal limits support smaller budgets in tests; HTTP never accepts an override.
export async function exportWorkspace(pool: Pool, user: User, options: Partial<WorkspaceExportLimits> = {}) {
  const limits = { ...WORKSPACE_EXPORT_LIMITS, ...options };
  const client = await pool.connect();
  try {
    // One snapshot for the membership check and every exported row, so a member removed concurrently
    // cannot export, and rows that reference each other are exported consistently.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const membership = await client.query<{ workspace_id: string; role: WorkspaceRole }>("SELECT workspace_id,role FROM workspace_members WHERE user_id=$1 AND removed_at IS NULL", [user.id]);
    if (!membership.rows[0]) throw new ApiError(403, "workspace_required");
    // The export holds every comment, DM and contact record, so agents cannot take it.
    if (!roleAllows(membership.rows[0].role, "admin")) throw new ApiError(403, "role_forbidden");
    const workspace = membership.rows[0].workspace_id;
    // One query in the same snapshot counts the rows and the bytes of the row text the export emits, before any
    // jsonb_agg builds it.
    const sizes = Object.entries(EXPORTED_TABLES).map(
      ([table, { scope }], index) =>
        `SELECT count(*) AS row_count, coalesce(sum(octet_length((to_jsonb(t) - $${index + 2}::text[])::text)),0) AS byte_count
         FROM ${table} t WHERE ${scopeFilter(scope)}`,
    );
    const tableCount = sizes.length;
    for (const { sql } of Object.values(EXPORTED_AGGREGATES)) {
      sizes.push(`SELECT count(*) AS row_count, coalesce(sum(octet_length(to_jsonb(a)::text)),0) AS byte_count FROM (${sql}) a`);
    }
    const size = await client.query<{ too_large: boolean }>(
      `SELECT sum(row_count)>$${tableCount + 2} OR sum(byte_count)>$${tableCount + 3} AS too_large
       FROM (${sizes.join(" UNION ALL ")}) sizes`,
      [workspace, ...Object.values(EXPORTED_TABLES).map(({ omit = [] }) => omit), limits.maxRows, limits.maxBytes],
    );
    if (size.rows[0]!.too_large) throw new ApiError(422, "workspace_export_too_large");
    // Rows stay as PostgreSQL JSON text: parsing them in JavaScript would round bigint IDs above 2^53.
    const tables: string[] = [];
    for (const [table, { scope, omit = [] }] of Object.entries(EXPORTED_TABLES)) {
      const filter = scopeFilter(scope);
      const result = await client.query<{ rows: string }>(
        `SELECT coalesce(jsonb_agg(to_jsonb(t) - $2::text[] ORDER BY to_jsonb(t)::text), '[]'::jsonb)::text AS rows
         FROM ${table} t WHERE ${filter}`,
        [workspace, omit],
      );
      tables.push(`${JSON.stringify(table)}:${result.rows[0]!.rows}`);
    }
    for (const [section, { sql }] of Object.entries(EXPORTED_AGGREGATES)) {
      const result = await client.query<{ rows: string }>(`SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY to_jsonb(a)::text), '[]'::jsonb)::text AS rows FROM (${sql}) a`, [workspace]);
      tables.push(`${JSON.stringify(section)}:${result.rows[0]!.rows}`);
    }
    const exportedAt = (await client.query<{ now: Date }>("SELECT now()")).rows[0]!.now;
    await client.query("COMMIT");
    const header = JSON.stringify({
      format: "auto-chatter-workspace-export",
      version: 1,
      exported_at: exportedAt.toISOString(),
      workspace_id: workspace,
      excluded: EXCLUDED_ITEMS,
    });
    return {
      exportedAt: exportedAt.toISOString(),
      body: `${header.slice(0, -1)},"tables":{${tables.join(",")}}}`,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
