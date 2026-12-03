import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { recordSteps } from "../app/operations-health.ts";
import { resetTestSchema } from "../test-schema.ts";

test("Supabase roles cannot read product data; the server role has DML without DELETE or DDL", async () => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required");
  const url = new URL(databaseUrl);
  if (url.pathname !== "/automations_test" || !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Database tests require a local automations_test database");
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  try {
    await resetTestSchema(client);
    await client.query(
      "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF; IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF; IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='auto_chatter_server') THEN CREATE ROLE auto_chatter_server; END IF; END $$",
    );
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF; END $$");
    await client.query("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='automations_app') THEN CREATE ROLE automations_app; END IF; END $$");
    // The schema reset preserves functions. Clear prior server grants to verify the access script restores them.
    await client.query("REVOKE ALL ON FUNCTION public.active_contact_linked_sender(uuid,uuid,text), public.active_contact_time_zone_valid(text), public.record_active_contacts(uuid[],uuid[],text[],text[],timestamptz[],text[]) FROM auto_chatter_server, automations_app");
    await client.query("REVOKE EXECUTE ON FUNCTION public.inbox_label_ids_valid(uuid[]), public.inbox_label_rule_keywords_valid(text[]) FROM auto_chatter_server, automations_app");
    const bootstrap = await readFile(new URL("../../deploy/init-app-user.sh", import.meta.url), "utf8");
    const grants = bootstrap.match(/GRANT SELECT, INSERT, UPDATE ON ALL TABLES[\s\S]*?GRANT USAGE, SELECT ON ALL SEQUENCES[^;]*;/);
    assert.ok(grants, "Compose initializer must declare application table grants");
    await client.query(grants[0]);
    await client.query("SET ROLE automations_app");
    await assert.rejects(client.query("UPDATE workspaces SET plan='advanced'"), { code: "42501" });
    // A fresh Compose volume gets only these grants: the ledger writer runs, and the ledger cannot be changed.
    await client.query("SELECT public.record_active_contacts('{}','{}','{}','{}','{}','{}')");
    await assert.rejects(client.query("UPDATE active_contacts SET person_key=person_key"), { code: "42501" });
    await client.query("UPDATE workspaces SET time_zone=time_zone");
    await assert.rejects(client.query("UPDATE data_deletion_records SET id=id"), { code: "42501" });
    await assert.rejects(client.query("INSERT INTO data_deletion_records(workspace_id,connection_id,requested_by,deleted_counts,retained_counts) VALUES(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'{}','{}')"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_manual_reply_events SET kind=kind"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_manual_reply_events"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_handoff_events SET active=active"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_conversation_events SET reason=reason"), {
      code: "42501",
    });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_conversations"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_read_state"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_labels"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_conversation_labels"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_label_events SET version=version"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_label_events"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_label_rules"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM workspace_reply_templates"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_drafts"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_approvals"), { code: "42501" });
    await assert.rejects(client.query("UPDATE campaign_approval_events SET kind=kind"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_approval_events"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_runs"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_deliveries"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_notes SET body=body"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_notes"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_reminders"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_reminder_events SET version=version"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_reminder_events"), { code: "42501" });
    await assert.rejects(client.query("UPDATE channel_consent_events SET decision=decision"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_contact_identity_link_events SET version=version"), {
      code: "42501",
    });
    await assert.rejects(client.query("UPDATE flow_versions SET version_no=version_no"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM flow_versions"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM flows"), { code: "42501" });
    await assert.rejects(client.query("UPDATE flow_step_runs SET outcome=outcome"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_follow_messages SET sent_at=sent_at"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_follow_messages"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM flow_runs"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_unmatched_replies"), { code: "42501" });
    await assert.rejects(client.query("UPDATE webhook_redelivery_events SET actor_id=actor_id"), { code: "42501" });
    await assert.rejects(client.query("UPDATE api_key_events SET kind=kind"), { code: "42501" });
    await assert.rejects(client.query("UPDATE flow_api_starts SET sender_id=sender_id"), { code: "42501" });
    await assert.rejects(client.query("UPDATE flow_api_start_keys SET request_hash=request_hash"), { code: "42501" });
    // Target snapshots never change after creation, and only the deletion functions remove them.
    for (const table of ["instagram_segment_snapshots", "instagram_segment_snapshot_members"]) {
      await assert.rejects(client.query(`UPDATE ${table} SET workspace_id=workspace_id`), { code: "42501" });
      await assert.rejects(client.query(`DELETE FROM ${table}`), { code: "42501" });
    }
    for (const table of ["webhook_endpoints", "webhook_signing_keys", "webhook_deliveries", "webhook_redelivery_events", "api_keys", "api_key_events", "flow_api_start_keys", "flow_api_starts"]) await assert.rejects(client.query(`DELETE FROM ${table}`), { code: "42501" });
    for (let run = 0; run < 2; run++) await client.query("INSERT INTO scheduled_steps(name,last_success_at) VALUES('cron',now()) ON CONFLICT(name) DO UPDATE SET last_success_at=now()");
    await assert.rejects(client.query("DELETE FROM scheduled_steps"), { code: "42501" });
    await client.query("RESET ROLE");
    await client.query("GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role");
    await client.query("GRANT CREATE ON SCHEMA public TO PUBLIC");
    // The fixture also covers databases with API grants in the global defaults.
    await client.query("ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO PUBLIC, anon, authenticated, service_role");
    await client.query("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC, anon, authenticated, service_role");
    await client.query("GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO PUBLIC, anon, authenticated, service_role");
    await client.query(await readFile(new URL("../../deploy/supabase-access.sql", import.meta.url), "utf8"));
    await client.query("BEGIN");
    try {
      await client.query("CREATE FUNCTION public.function_access_probe() RETURNS integer LANGUAGE sql AS 'SELECT 1'");
      const { rows } = await client.query(
        `SELECT p.oid::regprocedure::text AS function
         FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace
           AND (has_function_privilege('public', p.oid, 'EXECUTE')
             OR has_function_privilege('anon', p.oid, 'EXECUTE')
             OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
             OR has_function_privilege('service_role', p.oid, 'EXECUTE'))
         ORDER BY 1`,
      );
      assert.deepEqual(rows, [], "PUBLIC and API roles must lack EXECUTE on existing and newly created public functions");
    } finally {
      await client.query("ROLLBACK");
    }
    for (const role of ["anon", "authenticated", "service_role"]) {
      await client.query(`SET ROLE ${role}`);
      for (const table of [
        "active_contacts",
        "webhook_endpoints",
        "webhook_signing_keys",
        "webhook_deliveries",
        "webhook_redelivery_events",
        "scheduled_steps",
        "data_deletion_records",
        "workspace_invites",
        "flows",
        "flow_versions",
        "flow_runs",
        "flow_step_runs",
        "instagram_dm_start_events",
        "flow_dm_deliveries",
        "flow_api_start_keys",
        "flow_api_starts",
        "instagram_dm_automation",
        "instagram_message_reads",
        "instagram_dm_last_inbound",
        "instagram_dm_profiles",
        "channel_consent_state",
        "channel_consent_events",
        "instagram_contact_identity_links",
        "instagram_contact_identity_link_events",
        "workspaces",
        "instagram_manual_replies",
        "instagram_manual_reply_events",
        "instagram_inbox_handoffs",
        "instagram_inbox_handoff_events",
        "instagram_inbox_conversations",
        "instagram_inbox_conversation_events",
        "instagram_inbox_read_state",
        "instagram_inbox_labels",
        "instagram_inbox_label_rules",
        "workspace_reply_templates",
        "instagram_inbox_conversation_labels",
        "instagram_inbox_label_events",
        "instagram_inbox_notes",
        "instagram_inbox_reminders",
        "instagram_inbox_reminder_events",
        "instagram_inbox_messages",
        "instagram_unmatched_replies",
        "instagram_contact_automation",
        "instagram_contact_fields",
        "instagram_contact_field_values",
        "instagram_segment_snapshots",
        "instagram_segment_snapshot_members",
        "campaign_drafts",
        "campaign_approvals",
        "campaign_approval_events",
        "campaign_runs",
        "campaign_deliveries",
        "workspace_members",
        "instagram_oauth_states",
        "instagram_connections",
        "instagram_comment_rules",
        "instagram_comment_events",
        "private_reply_outbox",
        "instagram_follow_conversations",
        "instagram_follow_messages",
        "instagram_message_receipts",
      ])
        await assert.rejects(client.query(`SELECT * FROM ${table}`), { code: "42501" });
      await assert.rejects(client.query("SELECT public.delete_connection_data(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'x')"), { code: "42501" });
      await assert.rejects(client.query("SELECT public.delete_person_data(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'comment_sender','1')"), { code: "42501" });
      await assert.rejects(client.query("SELECT public.delete_workspace_data(gen_random_uuid(),gen_random_uuid())"), {
        code: "42501",
      });
      await assert.rejects(client.query("SELECT * FROM workspace_deletion_records"), { code: "42501" });
      await assert.rejects(client.query("SELECT public.delete_expired_oauth_states()"), { code: "42501" });
      await assert.rejects(client.query("SELECT public.inbox_label_ids_valid('{}')"), { code: "42501" });
      await assert.rejects(client.query("SELECT public.inbox_label_rule_keywords_valid(ARRAY['refund'])"), { code: "42501" });
      await assert.rejects(client.query("SELECT public.active_contact_linked_sender(gen_random_uuid(),gen_random_uuid(),'1')"), { code: "42501" });
      await assert.rejects(client.query("SELECT public.record_active_contacts('{}','{}','{}','{}','{}','{}')"), { code: "42501" });
      await client.query("RESET ROLE");
    }
    await client.query("SET ROLE auto_chatter_server");
    await client.query("INSERT INTO workspaces VALUES ('11111111-1111-4111-8111-111111111111')");
    // The server role writes a workspace's ID and time zone and locks its row, but never sets or changes its plan.
    await client.query("UPDATE workspaces SET time_zone=time_zone");
    for (const lock of ["UPDATE", "NO KEY UPDATE", "SHARE"]) assert.equal((await client.query(`SELECT id FROM workspaces FOR ${lock}`)).rowCount, 1, lock);
    await assert.rejects(client.query("UPDATE workspaces SET plan='advanced'"), { code: "42501" });
    await assert.rejects(client.query("UPDATE workspaces SET id=id"), { code: "42501" });
    await assert.rejects(client.query("INSERT INTO workspaces(id,plan) VALUES ('22222222-2222-4222-8222-222222222229','advanced')"), { code: "42501" });
    await client.query("INSERT INTO workspace_members VALUES ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111')");
    await client.query("INSERT INTO instagram_connections(id,workspace_id,account_id) VALUES('44444444-4444-4444-8444-444444444444','11111111-1111-4111-8111-111111111111','access-account')");
    await client.query("INSERT INTO flows(id,workspace_id,name,draft) VALUES('77777777-7777-4777-8777-777777777777','11111111-1111-4111-8111-111111111111','access','{}')");
    await client.query(
      `INSERT INTO flow_versions(id,flow_id,workspace_id,version_no,draft_revision,definition,trigger_connection_id,trigger_media_id,published_by)
       VALUES('88888888-8888-4888-8888-888888888888','77777777-7777-4777-8777-777777777777','11111111-1111-4111-8111-111111111111',1,0,'{}','44444444-4444-4444-8444-444444444444','1789','33333333-3333-4333-8333-333333333333')`,
    );
    await client.query("UPDATE flows SET published_version_id='88888888-8888-4888-8888-888888888888' WHERE id='77777777-7777-4777-8777-777777777777'");
    // The server role stores and changes webhook endpoints and their keys.
    await client.query("INSERT INTO webhook_endpoints(id,workspace_id,name,url) VALUES('99999999-9999-4999-8999-999999999999','11111111-1111-4111-8111-111111111111','access','https://hooks.example.test/in')");
    await client.query("INSERT INTO webhook_signing_keys(id,workspace_id,endpoint_id,slot,secret_encrypted) VALUES(gen_random_uuid(),'11111111-1111-4111-8111-111111111111','99999999-9999-4999-8999-999999999999',1,'sealed')");
    assert.equal((await client.query("UPDATE webhook_endpoints SET active=false")).rowCount, 1);
    assert.equal((await client.query("UPDATE webhook_signing_keys SET retired_at=now(),secret_encrypted=NULL")).rowCount, 1);
    const consentEventId = (
      await client.query(
        `INSERT INTO channel_consent_events(request_key,workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,evidence_reference,occurred_at,actor_id)
         VALUES('55555555-5555-4555-8555-555555555555','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','instagram','comment_sender','access-recipient','marketing','grant','explicit','access:test',now(),'33333333-3333-4333-8333-333333333333') RETURNING id`,
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO channel_consent_state(workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,occurred_at,recorded_at,last_event_id)
       SELECT workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,occurred_at,recorded_at,id
       FROM channel_consent_events WHERE id=$1`,
      [consentEventId],
    );
    await assert.rejects(client.query("UPDATE channel_consent_state SET decision='revoke'"), { code: "23514" });
    const revokeEventId = (
      await client.query(
        `INSERT INTO channel_consent_events(request_key,workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,evidence_reference,occurred_at,actor_id)
         VALUES('55555555-5555-4555-8555-555555555556','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','instagram','comment_sender','access-recipient','marketing','revoke','explicit','access:revoke',now(),'33333333-3333-4333-8333-333333333333') RETURNING id`,
      )
    ).rows[0].id;
    assert.equal(
      (
        await client.query(
          `UPDATE channel_consent_state state SET
             decision=event.decision,evidence_kind=event.evidence_kind,occurred_at=event.occurred_at,
             recorded_at=event.recorded_at,last_event_id=event.id
           FROM channel_consent_events event
           WHERE event.id=$1 AND state.identity_value='access-recipient'`,
          [revokeEventId],
        )
      ).rowCount,
      1,
    );
    assert.equal((await client.query("SELECT count(*) FROM channel_consent_state")).rows[0].count, "1");
    await client.query("INSERT INTO workspace_reply_templates(workspace_id,name,body,created_by,updated_by) VALUES('11111111-1111-4111-8111-111111111111','Greeting','Hi {{name}}','33333333-3333-4333-8333-333333333333','33333333-3333-4333-8333-333333333333')");
    assert.equal((await client.query("UPDATE workspace_reply_templates SET archived=true,version=version+1")).rowCount, 1);
    assert.equal((await client.query("SELECT body FROM workspace_reply_templates")).rows[0].body, "Hi {{name}}");
    // The server role writes labels, a label set (whose CHECK calls inbox_label_ids_valid), its audit and a note,
    // and updates the label and the set; the audit and the note stay append-only (checked below).
    await client.query("INSERT INTO instagram_inbox_labels(id,workspace_id,name,created_by) VALUES('66666666-6666-4666-8666-666666666661','11111111-1111-4111-8111-111111111111','vip','33333333-3333-4333-8333-333333333333')");
    await client.query("INSERT INTO instagram_inbox_conversation_labels(workspace_id,connection_id,recipient_id,label_ids,version) VALUES('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','900','{66666666-6666-4666-8666-666666666661}',1)");
    await client.query(
      "INSERT INTO instagram_inbox_label_events(workspace_id,connection_id,recipient_id,version,added,removed,actor_id) VALUES('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','900',1,'{66666666-6666-4666-8666-666666666661}','{}','33333333-3333-4333-8333-333333333333')",
    );
    await client.query("INSERT INTO instagram_inbox_notes(workspace_id,connection_id,recipient_id,author_id,body) VALUES('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','900','33333333-3333-4333-8333-333333333333','memo')");
    // A keyword rule (whose CHECKs call inbox_label_rule_keywords_valid) and an audit row that names the rule and no
    // member; the server role updates the rule but cannot delete it (checked below).
    await client.query(
      "INSERT INTO instagram_inbox_label_rules(id,workspace_id,label_id,match_mode,keywords,created_by,updated_by) VALUES('66666666-6666-4666-8666-666666666662','11111111-1111-4111-8111-111111111111','66666666-6666-4666-8666-666666666661','contains','{refund}','33333333-3333-4333-8333-333333333333','33333333-3333-4333-8333-333333333333')",
    );
    await client.query(
      "INSERT INTO instagram_inbox_label_events(workspace_id,connection_id,recipient_id,version,added,removed,actor_id,rule_id) VALUES('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','900',2,'{66666666-6666-4666-8666-666666666661}','{}',NULL,'66666666-6666-4666-8666-666666666662')",
    );
    assert.equal((await client.query("UPDATE instagram_inbox_label_rules SET archived=true,version=version+1")).rowCount, 1);
    assert.equal((await client.query("UPDATE instagram_inbox_labels SET archived=true")).rowCount, 1);
    assert.equal((await client.query("UPDATE instagram_inbox_conversation_labels SET label_ids='{}',version=2")).rowCount, 1);
    // The server role writes a reminder and its audit and updates the reminder; the audit stays append-only.
    await client.query(
      "INSERT INTO instagram_inbox_reminders(id,workspace_id,connection_id,recipient_id,creator_id,due_at) VALUES('77777777-7777-4777-8777-777777777771','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','900','33333333-3333-4333-8333-333333333333',now()+interval '1 day')",
    );
    await client.query(
      "INSERT INTO instagram_inbox_reminder_events(reminder_id,workspace_id,connection_id,recipient_id,version,kind,due_at,actor_id) VALUES('77777777-7777-4777-8777-777777777771','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','900',1,'created',now()+interval '1 day','33333333-3333-4333-8333-333333333333')",
    );
    assert.equal((await client.query("UPDATE instagram_inbox_reminders SET status='done',version=2")).rowCount, 1);
    assert.equal((await client.query("SELECT count(*) FROM workspaces")).rows[0].count, "1");
    await assert.rejects(client.query("DELETE FROM workspaces"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_manual_reply_events SET kind=kind"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_manual_reply_events"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_handoff_events SET active=active"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_handoff_events"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_conversation_events SET reason=reason"), {
      code: "42501",
    });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_conversation_events"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_conversations"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_read_state"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_labels"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_conversation_labels"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_label_events SET version=version"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_label_events"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_label_rules"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM workspace_reply_templates"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_drafts"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_approvals"), { code: "42501" });
    await assert.rejects(client.query("UPDATE campaign_approval_events SET kind=kind"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_approval_events"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_runs"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_deliveries"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_notes SET body=body"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_notes"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_reminders"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_reminder_events SET version=version"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_reminder_events"), { code: "42501" });
    await assert.rejects(client.query("UPDATE channel_consent_events SET decision=decision"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_contact_identity_link_events SET version=version"), {
      code: "42501",
    });
    await assert.rejects(client.query("UPDATE flow_versions SET version_no=version_no"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM flow_versions"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM flows"), { code: "42501" });
    await assert.rejects(client.query("UPDATE flow_step_runs SET outcome=outcome"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_follow_messages SET sent_at=sent_at"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_follow_messages"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM flow_runs"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_unmatched_replies"), { code: "42501" });
    await assert.rejects(client.query("UPDATE webhook_redelivery_events SET actor_id=actor_id"), { code: "42501" });
    await assert.rejects(client.query("UPDATE api_key_events SET kind=kind"), { code: "42501" });
    await assert.rejects(client.query("UPDATE flow_api_starts SET sender_id=sender_id"), { code: "42501" });
    await assert.rejects(client.query("UPDATE flow_api_start_keys SET request_hash=request_hash"), { code: "42501" });
    // Target snapshots never change after creation, and only the deletion functions remove them.
    for (const table of ["instagram_segment_snapshots", "instagram_segment_snapshot_members"]) {
      await assert.rejects(client.query(`UPDATE ${table} SET workspace_id=workspace_id`), { code: "42501" });
      await assert.rejects(client.query(`DELETE FROM ${table}`), { code: "42501" });
    }
    for (const table of ["webhook_endpoints", "webhook_signing_keys", "webhook_deliveries", "webhook_redelivery_events", "api_keys", "api_key_events", "flow_api_start_keys", "flow_api_starts"]) await assert.rejects(client.query(`DELETE FROM ${table}`), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM channel_consent_events"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM channel_consent_state"), { code: "42501" });
    for (let run = 0; run < 2; run++) await client.query("INSERT INTO scheduled_steps(name,last_failure_at,failure_code) VALUES('wake',now(),'database_error') ON CONFLICT(name) DO UPDATE SET last_failure_at=now(),failure_code='database_error'");
    // The cron's batched record write runs as this role; the second run takes the conflict path.
    for (let run = 0; run < 2; run++)
      await recordSteps(client as unknown as Pool, [
        { name: "wake", failure: null, at: new Date() },
        { name: "token_refresh", failure: "token_refresh_failed", at: new Date() },
      ]);
    assert.deepEqual((await client.query("SELECT name,failure_code,last_success_at IS NOT NULL AS succeeded,last_failure_at IS NOT NULL AS failed FROM scheduled_steps WHERE name IN ('token_refresh','wake') ORDER BY name")).rows, [
      { name: "token_refresh", failure_code: "token_refresh_failed", succeeded: false, failed: true },
      { name: "wake", failure_code: "database_error", succeeded: true, failed: true },
    ]);
    await assert.rejects(client.query("DELETE FROM scheduled_steps"), { code: "42501" });
    await assert.rejects(client.query("CREATE TABLE public.forbidden(id int)"), { code: "42501" });
    // The send triggers and the ingestion paths write the active contact ledger as this role (#51): a privilege gap
    // would only leave a WARNING or a log line, so the rows themselves are checked. A private reply that becomes sent
    // fires the trigger; the ingestion paths call the ledger function directly. The role cannot change or delete rows.
    const accessEvent = (
      await client.query(
        "INSERT INTO instagram_comment_events(workspace_id,connection_id,comment_id,media_id,sender_id,comment_text) VALUES('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','access-comment','1789','access-sender','hello') RETURNING id",
      )
    ).rows[0].id;
    await client.query("INSERT INTO instagram_comment_rules(id,workspace_id,connection_id,media_id,keyword,private_reply_text) VALUES('66666666-6666-4666-8666-666666666663','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','1789','link','reply')");
    await client.query(
      "INSERT INTO private_reply_outbox(workspace_id,connection_id,event_id,rule_id,comment_id,media_id,sender_id,private_reply_text) VALUES('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444',$1,'66666666-6666-4666-8666-666666666663','access-comment','1789','access-sender','reply')",
      [accessEvent],
    );
    await client.query("UPDATE private_reply_outbox SET status='sent',provider_message_id='access-mid',recipient_id='902',sent_at=now() WHERE event_id=$1", [accessEvent]);
    await client.query("SELECT public.record_active_contacts(ARRAY['11111111-1111-4111-8111-111111111111']::uuid[],ARRAY['44444444-4444-4444-8444-444444444444']::uuid[],ARRAY['dm_recipient'],ARRAY['901'],ARRAY[now()],ARRAY['dm_received'])");
    assert.deepEqual((await client.query("SELECT person_key_kind,person_key,activity_kind FROM active_contacts ORDER BY person_key_kind")).rows, [
      { person_key_kind: "comment_sender", person_key: "access-sender", activity_kind: "private_reply" },
      { person_key_kind: "dm_recipient", person_key: "901", activity_kind: "dm_received" },
    ]);
    await assert.rejects(client.query("UPDATE active_contacts SET person_key=NULL"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM active_contacts"), { code: "42501" });
    const deletion = await client.query("SELECT public.delete_connection_data('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','access-account') AS result");
    assert.equal(deletion.rows[0].result.deleted_counts.channel_consent_events, 1);
    assert.deepEqual(deletion.rows[0].result.retained_counts, {
      active_contacts: 2,
      carried_comment_sender_revokes: 0,
      channel_consent_events: 1,
      channel_consent_state: 1,
    });
    assert.equal((await client.query("SELECT count(*) FROM data_deletion_records")).rows[0].count, "1");
    // The connection deletion keeps the ledger rows and clears their person keys.
    assert.deepEqual((await client.query("SELECT count(*)::int AS rows,count(person_key)::int AS keys FROM active_contacts")).rows, [{ rows: 2, keys: 0 }]);
    await assert.rejects(client.query("UPDATE data_deletion_records SET id=id"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM data_deletion_records"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_comment_events"), { code: "42501" });
    await assert.rejects(client.query("SELECT public.delete_person_data('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','comment_sender','1')"), { code: "42501" });
    await assert.rejects(client.query("SELECT public.delete_workspace_data(gen_random_uuid(),gen_random_uuid())"), {
      code: "42501",
    });
    await assert.rejects(client.query("SELECT * FROM workspace_deletion_records"), { code: "42501" });
    // Expired OAuth states are removed only through the definer function; the table DELETE stays denied.
    await client.query("INSERT INTO instagram_oauth_states(state_hash,user_id,workspace_id,expires_at) VALUES ('server-expired','33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',now()-interval '1 second')");
    await assert.rejects(client.query("DELETE FROM instagram_oauth_states"), { code: "42501" });
    assert.equal((await client.query("SELECT public.delete_expired_oauth_states() AS deleted")).rows[0].deleted, 1);
    await client.query("RESET ROLE");
    await client.query("SET ROLE automations_app");
    assert.equal((await client.query("SELECT count(*) FROM workspace_members")).rows[0].count, "1");
    await client.query("INSERT INTO instagram_comment_events(workspace_id,connection_id,comment_id,media_id,sender_id,comment_text) VALUES('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','compose-comment','1789','compose-sender','hello')");
    // The comment ingestion's ledger statement (recordActiveContactComments in src/instagram/store.ts) as this role.
    await client.query(
      `SELECT public.record_active_contacts(array_agg(e.workspace_id),array_agg(e.connection_id),array_agg('comment_sender'::text),
         array_agg(e.sender_id),array_agg(e.created_at),array_agg('comment'::text))
       FROM instagram_comment_events e WHERE e.comment_id='compose-comment'`,
    );
    assert.equal((await client.query("SELECT count(*)::int AS n FROM active_contacts WHERE person_key='compose-sender'")).rows[0].n, 1);
    await assert.rejects(client.query("UPDATE active_contacts SET person_key=NULL"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM active_contacts"), { code: "42501" });
    await client.query("INSERT INTO instagram_oauth_states(state_hash,user_id,workspace_id,expires_at) VALUES ('compose-test','33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',now()+interval '1 hour')");
    await assert.rejects(client.query("DELETE FROM instagram_oauth_states"), { code: "42501" });
    assert.equal((await client.query("SELECT public.delete_expired_oauth_states() AS deleted")).rows[0].deleted, 0);
    assert.equal((await client.query("UPDATE instagram_oauth_states SET consumed_at=now() WHERE state_hash='compose-test'")).rowCount, 1);
    assert.equal((await client.query("SELECT count(*) FROM workspaces")).rows[0].count, "1");
    await client.query("INSERT INTO workspaces VALUES ('22222222-2222-4222-8222-222222222222')");
    await client.query("UPDATE workspaces SET time_zone=time_zone");
    assert.equal((await client.query("SELECT id FROM workspaces FOR NO KEY UPDATE")).rowCount, 2);
    await assert.rejects(client.query("UPDATE workspaces SET plan='advanced'"), { code: "42501" });
    const composeConsentEventId = (
      await client.query(
        `INSERT INTO channel_consent_events(request_key,workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,evidence_reference,occurred_at,actor_id)
         VALUES('66666666-6666-4666-8666-666666666666','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','instagram','dm_recipient','compose-recipient','service_reply','revoke','explicit','compose:test',now(),'33333333-3333-4333-8333-333333333333') RETURNING id`,
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO channel_consent_state(workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,occurred_at,recorded_at,last_event_id)
       SELECT workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,occurred_at,recorded_at,id
       FROM channel_consent_events WHERE id=$1`,
      [composeConsentEventId],
    );
    await assert.rejects(client.query("UPDATE channel_consent_state SET decision='grant' WHERE identity_value='compose-recipient'"), { code: "23514" });
    const composeGrantEventId = (
      await client.query(
        `INSERT INTO channel_consent_events(request_key,workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,evidence_reference,occurred_at,actor_id)
         VALUES('66666666-6666-4666-8666-666666666667','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','instagram','dm_recipient','compose-recipient','service_reply','grant','explicit','compose:grant',now(),'33333333-3333-4333-8333-333333333333') RETURNING id`,
      )
    ).rows[0].id;
    assert.equal(
      (
        await client.query(
          `UPDATE channel_consent_state state SET
             decision=event.decision,evidence_kind=event.evidence_kind,occurred_at=event.occurred_at,
             recorded_at=event.recorded_at,last_event_id=event.id
           FROM channel_consent_events event
           WHERE event.id=$1 AND state.identity_value='compose-recipient'`,
          [composeGrantEventId],
        )
      ).rowCount,
      1,
    );
    await assert.rejects(client.query("DELETE FROM workspaces"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_manual_reply_events SET kind=kind"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_manual_reply_events"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_handoff_events SET active=active"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_handoff_events"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_conversation_events SET reason=reason"), {
      code: "42501",
    });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_conversation_events"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_conversations"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_read_state"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_labels"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_conversation_labels"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_label_events SET version=version"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_label_events"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_label_rules"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM workspace_reply_templates"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_drafts"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_approvals"), { code: "42501" });
    await assert.rejects(client.query("UPDATE campaign_approval_events SET kind=kind"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_approval_events"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_runs"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM campaign_deliveries"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_notes SET body=body"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_notes"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_reminders"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_inbox_reminder_events SET version=version"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_inbox_reminder_events"), { code: "42501" });
    await assert.rejects(client.query("UPDATE channel_consent_events SET decision=decision"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_contact_identity_link_events SET version=version"), {
      code: "42501",
    });
    await assert.rejects(client.query("UPDATE flow_versions SET version_no=version_no"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM flow_versions"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM flows"), { code: "42501" });
    await assert.rejects(client.query("UPDATE flow_step_runs SET outcome=outcome"), { code: "42501" });
    await assert.rejects(client.query("UPDATE instagram_follow_messages SET sent_at=sent_at"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_follow_messages"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM flow_runs"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM instagram_unmatched_replies"), { code: "42501" });
    await assert.rejects(client.query("UPDATE webhook_redelivery_events SET actor_id=actor_id"), { code: "42501" });
    await assert.rejects(client.query("UPDATE api_key_events SET kind=kind"), { code: "42501" });
    await assert.rejects(client.query("UPDATE flow_api_starts SET sender_id=sender_id"), { code: "42501" });
    await assert.rejects(client.query("UPDATE flow_api_start_keys SET request_hash=request_hash"), { code: "42501" });
    // Target snapshots never change after creation, and only the deletion functions remove them.
    for (const table of ["instagram_segment_snapshots", "instagram_segment_snapshot_members"]) {
      await assert.rejects(client.query(`UPDATE ${table} SET workspace_id=workspace_id`), { code: "42501" });
      await assert.rejects(client.query(`DELETE FROM ${table}`), { code: "42501" });
    }
    for (const table of ["webhook_endpoints", "webhook_signing_keys", "webhook_deliveries", "webhook_redelivery_events", "api_keys", "api_key_events", "flow_api_start_keys", "flow_api_starts"]) await assert.rejects(client.query(`DELETE FROM ${table}`), { code: "42501" });
    for (let run = 0; run < 2; run++) await client.query("INSERT INTO scheduled_steps(name,last_success_at) VALUES('cron',now()) ON CONFLICT(name) DO UPDATE SET last_success_at=now()");
    await assert.rejects(client.query("DELETE FROM scheduled_steps"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM channel_consent_events"), { code: "42501" });
    await assert.rejects(client.query("DELETE FROM channel_consent_state"), { code: "42501" });
    await assert.rejects(client.query("SELECT public.delete_person_data('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','comment_sender','1')"), { code: "42501" });
    await assert.rejects(client.query("SELECT public.delete_workspace_data(gen_random_uuid(),gen_random_uuid())"), {
      code: "42501",
    });
    await assert.rejects(client.query("SELECT * FROM workspace_deletion_records"), { code: "42501" });
    await assert.rejects(client.query("CREATE TABLE public.forbidden_compose(id int)"), { code: "42501" });
    for (const table of [
      "webhook_endpoints",
      "webhook_signing_keys",
      "webhook_deliveries",
      "webhook_redelivery_events",
      "data_deletion_records",
      "workspace_invites",
      "flows",
      "flow_versions",
      "flow_runs",
      "flow_step_runs",
      "instagram_dm_start_events",
      "flow_dm_deliveries",
      "flow_api_start_keys",
      "flow_api_starts",
      "instagram_dm_automation",
      "instagram_message_reads",
      "instagram_dm_last_inbound",
      "instagram_dm_profiles",
      "channel_consent_state",
      "channel_consent_events",
      "instagram_manual_replies",
      "instagram_manual_reply_events",
      "instagram_inbox_handoffs",
      "instagram_inbox_handoff_events",
      "instagram_inbox_conversations",
      "instagram_inbox_conversation_events",
      "instagram_inbox_read_state",
      "instagram_inbox_labels",
      "instagram_inbox_label_rules",
      "workspace_reply_templates",
      "instagram_inbox_conversation_labels",
      "instagram_inbox_label_events",
      "instagram_inbox_notes",
      "instagram_inbox_reminders",
      "instagram_inbox_reminder_events",
      "instagram_inbox_messages",
      "instagram_unmatched_replies",
      "instagram_contact_automation",
      "instagram_contact_fields",
      "instagram_contact_field_values",
      "instagram_segment_snapshots",
      "instagram_segment_snapshot_members",
      "workspace_members",
      "instagram_oauth_states",
      "instagram_follow_conversations",
      "instagram_follow_messages",
      "instagram_message_receipts",
    ])
      await client.query(`SELECT * FROM ${table}`);
    await client.query("RESET ROLE");
    const protectedTables = await client.query(
      "SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relrowsecurity AND relname IN ('webhook_endpoints','webhook_signing_keys','webhook_deliveries','webhook_redelivery_events','scheduled_steps','workspace_invites','data_deletion_records','flows','flow_versions','flow_runs','flow_step_runs','channel_consent_state','channel_consent_events','instagram_manual_replies','instagram_manual_reply_events','instagram_inbox_handoffs','instagram_inbox_handoff_events','instagram_inbox_conversations','instagram_inbox_conversation_events','instagram_inbox_read_state','instagram_inbox_labels','instagram_inbox_label_rules','workspace_reply_templates','instagram_inbox_conversation_labels','instagram_inbox_label_events','instagram_inbox_notes','instagram_inbox_reminders','instagram_inbox_reminder_events','instagram_inbox_messages','instagram_unmatched_replies','instagram_contact_automation','instagram_contact_fields','instagram_contact_field_values','workspaces','workspace_members','instagram_oauth_states','instagram_follow_conversations','instagram_message_receipts','instagram_connections','instagram_comment_rules','instagram_comment_events','private_reply_outbox')",
    );
    assert.equal(protectedTables.rowCount, 42);
    // The lists above are written by hand; this reads every public table from the catalog, so a table added to
    // the schema but left out of deploy/supabase-access.sql fails here even if no list above names it.
    const catalog = await client.query<{
      table: string;
      rls: boolean;
      api_access: string[];
      server_delete: string[];
    }>(
      `SELECT c.relname AS table, c.relrowsecurity AS rls,
         ARRAY(SELECT r FROM unnest(ARRAY['anon','authenticated','service_role']) r
               WHERE has_table_privilege(r, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS api_access,
         ARRAY(SELECT r FROM unnest(ARRAY['auto_chatter_server','automations_app']) r
               WHERE has_table_privilege(r, c.oid, 'DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS server_delete
       FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p') ORDER BY 1`,
    );
    assert.ok(catalog.rowCount! >= 43, `expected every product table, found ${catalog.rowCount}`);
    for (const row of catalog.rows) {
      assert.ok(row.rls, `${row.table} must enable row level security`);
      assert.deepEqual(row.api_access, [], `${row.table} must grant nothing to the API roles`);
      assert.deepEqual(row.server_delete, [], `${row.table} must not let a server role delete or truncate`);
    }
    // Security audit #62, third pass: a SECURITY DEFINER function runs with its owner's rights, so each one in public
    // pins search_path (an object planted earlier in the path cannot take over a name), is owned by neither the
    // server roles nor the API roles, and grants EXECUTE to neither PUBLIC nor an API role.
    const definers = await client.query<{
      name: string;
      config: string[] | null;
      owner: string;
      executors: string[];
    }>(
      `SELECT p.proname AS name, p.proconfig AS config, pg_get_userbyid(p.proowner) AS owner,
         ARRAY(SELECT r FROM unnest(ARRAY['public','anon','authenticated','service_role']) r
               WHERE has_function_privilege(r, p.oid, 'EXECUTE')) AS executors
       FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prosecdef ORDER BY 1`,
    );
    assert.deepEqual(
      definers.rows.map((row) => row.name),
      ["delete_connection_data", "delete_expired_oauth_states"],
    );
    for (const row of definers.rows) {
      assert.equal(
        row.config?.find((setting) => setting.startsWith("search_path=")),
        "search_path=public, pg_temp",
        `${row.name} must pin search_path to public, pg_temp`,
      );
      assert.ok(!["auto_chatter_server", "automations_app", "anon", "authenticated", "service_role"].includes(row.owner), `${row.name} must not be owned by a server or API role`);
      assert.deepEqual(row.executors, [], `${row.name} must not be executable by PUBLIC or an API role`);
    }
    // Exercise RLS independently of table grants: an accidental future grant must not expose rows.
    await client.query("GRANT SELECT ON workspaces TO anon");
    await client.query("SET ROLE anon");
    assert.equal((await client.query("SELECT count(*) FROM workspaces")).rows[0].count, "0");
    await client.query("RESET ROLE");
    await client.query("ALTER TABLE workspaces OWNER TO auto_chatter_server");
    await assert.rejects(client.query(await readFile(new URL("../../deploy/supabase-access.sql", import.meta.url), "utf8")), /must not own database objects/);
  } finally {
    await client.query("RESET ROLE");
    client.release();
    await pool.end();
  }
});
