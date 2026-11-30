import type { Pool } from "pg";
import { planLimits } from "./plans.ts";

// Seeds one row in every exported table for one workspace; the export and workspace deletion DB tests share it.
// Returns the IDs of the DM-trigger version, the DM start event and its run, which the export test looks up by ID.
export async function seedWorkspace(pool: Pool, workspace: string, user: string, connection: string, account: string) {
  await pool.query("INSERT INTO workspaces(id) VALUES($1)", [workspace]);
  await pool.query("INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$2)", [workspace, user]);
  await pool.query("INSERT INTO workspace_reply_templates(workspace_id,name,body,created_by,updated_by) VALUES($1,'Greeting','Hello {{name}}',$2,$2)", [workspace, user]);
  await pool.query(
    `INSERT INTO workspace_invites(workspace_id,email,role,token_hash,created_by,expires_at)
     VALUES($1,$2,'agent',encode(sha256(convert_to($2,'UTF8')),'hex'),$3,now()+interval '7 days')`,
    [workspace, `agent-${account}@example.test`, user],
  );
  await pool.query("INSERT INTO instagram_oauth_states(state_hash,user_id,workspace_id,expires_at) VALUES($1,$2,$3,now()+interval '5 minutes')", [`state-hash-${account}`, user, workspace]);
  await pool.query(
    `INSERT INTO instagram_connections(id,workspace_id,account_id,username,access_token_encrypted,token_expires_at)
     VALUES($1,$2,$3,$3,$4,now()+interval '30 days')`,
    [connection, workspace, account, `SECRET-CIPHERTEXT-${account}`],
  );
  const rule = (
    await pool.query(
      `INSERT INTO instagram_comment_rules(id,workspace_id,connection_id,media_id,keyword,keywords,private_reply_text,enabled)
       VALUES(gen_random_uuid(),$1,$2,'1789','link','{link}','reply text',false) RETURNING id`,
      [workspace, connection],
    )
  ).rows[0].id;
  const event = (
    await pool.query(
      `INSERT INTO instagram_comment_events(workspace_id,connection_id,comment_id,media_id,sender_id,comment_text)
       VALUES($1,$2,$3,'1789','123',$4) RETURNING id`,
      [workspace, connection, `comment-${account}`, `comment text ${account}`],
    )
  ).rows[0].id;
  const reply = (
    await pool.query(
      `INSERT INTO private_reply_outbox(workspace_id,connection_id,event_id,rule_id,comment_id,media_id,sender_id,private_reply_text,recipient_id,status,provider_message_id,sent_at)
       VALUES($1,$2,$3,$4,$5,'1789','123','reply text','900','sent','mid-1',now()) RETURNING id`,
      [workspace, connection, event, rule, `comment-${account}`],
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO instagram_follow_conversations(reply_id,connection_id,recipient_id,confirmation_keyword,follower_reply_text,non_follower_reply_text,status)
     VALUES($1,$2,'900','ok','yes','no','sent')`,
    [reply, connection],
  );
  await pool.query(
    `INSERT INTO instagram_follow_messages(connection_id,reply_id,provider_message_id,follow_status,sent_at)
     VALUES($1,$2,$3,'following',now())`,
    [connection, reply, `follow-mid-${account}`],
  );
  await pool.query("INSERT INTO instagram_message_receipts(connection_id,message_id,received_at) VALUES($1,$2,now())", [connection, `m-${account}`]);
  await pool.query(
    `INSERT INTO instagram_inbox_messages(workspace_id,connection_id,recipient_id,message_id,text,kind,message_at)
     VALUES($1,$2,'900',$3,'dm text','text',now())`,
    [workspace, connection, `dm-${account}`],
  );
  await pool.query(
    `INSERT INTO instagram_inbox_echoes(workspace_id,connection_id,recipient_id,message_id,text,kind,message_at)
     VALUES($1,$2,'900',$3,'echo text','text',now())`,
    [workspace, connection, `echo-${account}`],
  );
  await pool.query(
    `INSERT INTO instagram_unmatched_replies(workspace_id,connection_id,sender_id,message_id,message_text,message_at)
     VALUES($1,$2,'900',$3,'kept dm text','2026-10-01T00:00:00Z')`,
    [workspace, connection, `kept-${account}`],
  );
  await pool.query("INSERT INTO instagram_contact_automation(workspace_id,connection_id,sender_id,paused) VALUES($1,$2,'123',true)", [workspace, connection]);
  await pool.query("INSERT INTO instagram_contact_tags(workspace_id,connection_id,sender_id,tags) VALUES($1,$2,'123','{vip}')", [workspace, connection]);
  const segment = (await pool.query("INSERT INTO instagram_contact_segments(workspace_id,name,connection_id,tag) VALUES($1,'vips',$2,'vip') RETURNING id", [workspace, connection])).rows[0].id;
  const snapshot = (
    await pool.query(
      `INSERT INTO instagram_segment_snapshots(workspace_id,segment_id,created_by,as_of,definition,segment_name,counts,member_count)
       VALUES($1,$2,$3,now(),'{"tag":"vip"}','vips','{"total":"1","evaluated":"1","excluded":{}}',1) RETURNING id`,
      [workspace, segment, user],
    )
  ).rows[0].id;
  await pool.query("INSERT INTO instagram_segment_snapshot_members(snapshot_id,workspace_id,connection_id,sender_id) VALUES($1,$2,$3,'123')", [snapshot, workspace, connection]);
  const draft = (
    await pool.query(
      `INSERT INTO campaign_drafts(id,workspace_id,snapshot_id,name,body,create_request_hash,created_by,updated_by)
       VALUES(gen_random_uuid(),$1,$2,'Campaign','Draft message',repeat('0',64),$3,$3) RETURNING id`,
      [workspace, snapshot, user],
    )
  ).rows[0].id;
  const approval = (
    await pool.query(
      `INSERT INTO campaign_approvals(workspace_id,id,draft_id,draft_version,snapshot_id,name,body,schedule_kind,scheduled_at,
         schedule_time_zone,preview_as_of,preview_counts,create_request_hash,approved_by)
       VALUES($1,gen_random_uuid(),$2,1,$3,'Campaign','Draft message','scheduled',now()+interval '1 hour','Asia/Seoul',now(),
         '{"original_member_count":"1","remaining_member_count":"1","connection_unavailable":"1","contact_paused":"0",
           "no_dm_identity":"0","opted_out":"0","marketing_consent_required":"0","reply_window_closed":"0","candidate":"0"}',
         repeat('0',64),$4) RETURNING id,scheduled_at`,
      [workspace, draft, snapshot, user],
    )
  ).rows[0];
  await pool.query(
    `INSERT INTO campaign_approval_events(workspace_id,approval_id,version,kind,actor_id,schedule_kind,scheduled_at,schedule_time_zone)
     VALUES($1,$2,1,'created',$3,'scheduled',$4,'Asia/Seoul')`,
    [workspace, approval.id, user, approval.scheduled_at],
  );
  const counts = JSON.stringify({
    original_member_count: "1",
    remaining_member_count: "1",
    connection_unavailable: "0",
    contact_paused: "0",
    no_dm_identity: "0",
    opted_out: "0",
    marketing_consent_required: "0",
    reply_window_closed: "0",
    candidate: "1",
  });
  const executed = (
    await pool.query(
      `INSERT INTO campaign_approvals(workspace_id,id,draft_id,draft_version,snapshot_id,name,body,schedule_kind,
         preview_as_of,preview_counts,create_request_hash,approved_by,status)
       VALUES($1,gen_random_uuid(),$2,1,$3,'Campaign','Draft message','immediate',now(),$5,repeat('0',64),$4,'executed')
       RETURNING id`,
      [workspace, draft, snapshot, user, counts],
    )
  ).rows[0].id;
  const campaignRun = (
    await pool.query(
      `INSERT INTO campaign_runs(workspace_id,approval_id,draft_id,draft_version,snapshot_id,started_at,start_counts)
       VALUES($1,$2,$3,1,$4,now(),$5) RETURNING id`,
      [workspace, executed, draft, snapshot, counts],
    )
  ).rows[0].id;
  await pool.query("INSERT INTO campaign_deliveries(workspace_id,run_id,connection_id,sender_id,recipient_id) VALUES($1,$2,$3,'123','900')", [workspace, campaignRun, connection]);
  const field = (await pool.query("INSERT INTO instagram_contact_fields(workspace_id,name,type) VALUES($1,'city','text') RETURNING id", [workspace])).rows[0].id;
  await pool.query(`INSERT INTO instagram_contact_field_values(workspace_id,connection_id,sender_id,field_id,value) VALUES($1,$2,'123',$3,'"Seoul"')`, [workspace, connection, field]);
  await pool.query(
    `INSERT INTO instagram_inbox_handoffs(workspace_id,connection_id,recipient_id,sender_id,evidence_reply_id,active,version,updated_by)
     VALUES($1,$2,'900','123',$3,true,1,$4)`,
    [workspace, connection, reply, user],
  );
  await pool.query(
    `INSERT INTO instagram_inbox_handoff_events(workspace_id,connection_id,recipient_id,sender_id,evidence_reply_id,active,version,actor_id,reason,manual_paused_before,handoff_paused_before,handoff_paused_after)
     VALUES($1,$2,'900','123',$3,true,1,$4,'handoff_started',false,false,true)`,
    [workspace, connection, reply, user],
  );
  await pool.query(
    `INSERT INTO instagram_inbox_conversations(workspace_id,connection_id,recipient_id,status,assignee_user_id,version,updated_by)
     VALUES($1,$2,'900','closed',$3,1,$3)`,
    [workspace, connection, user],
  );
  await pool.query(
    `INSERT INTO instagram_inbox_conversation_events(workspace_id,connection_id,recipient_id,version,reason,from_status,to_status,from_assignee,to_assignee,actor_id)
     VALUES($1,$2,'900',1,'manual','open','closed',NULL,$3,$3)`,
    [workspace, connection, user],
  );
  await pool.query(
    `INSERT INTO instagram_inbox_read_state(workspace_id,connection_id,recipient_id,user_id,last_read_message_id)
     VALUES($1,$2,'900',$3,1)`,
    [workspace, connection, user],
  );
  const label = (await pool.query("INSERT INTO instagram_inbox_labels(workspace_id,name,created_by) VALUES($1,$2,$3) RETURNING id", [workspace, `vip ${account}`, user])).rows[0].id;
  // A keyword rule added a second label at version 2; its audit row names the rule and no member.
  const ruleLabel = (await pool.query("INSERT INTO instagram_inbox_labels(workspace_id,name,created_by) VALUES($1,$2,$3) RETURNING id", [workspace, `refund ${account}`, user])).rows[0].id;
  const labelRule = (
    await pool.query(
      `INSERT INTO instagram_inbox_label_rules(workspace_id,label_id,match_mode,keywords,created_by,updated_by)
       VALUES($1,$2,'contains',ARRAY['refund'],$3,$3) RETURNING id`,
      [workspace, ruleLabel, user],
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO instagram_inbox_conversation_labels(workspace_id,connection_id,recipient_id,label_ids,version,updated_by)
     VALUES($1,$2,'900',ARRAY[$3::uuid,$4::uuid],2,NULL)`,
    [workspace, connection, label, ruleLabel],
  );
  await pool.query(
    `INSERT INTO instagram_inbox_label_events(workspace_id,connection_id,recipient_id,version,added,removed,actor_id,rule_id)
     VALUES($1,$2,'900',1,ARRAY[$3::uuid],'{}',$4,NULL),($1,$2,'900',2,ARRAY[$5::uuid],'{}',NULL,$6)`,
    [workspace, connection, label, user, ruleLabel, labelRule],
  );
  await pool.query("INSERT INTO instagram_inbox_notes(workspace_id,connection_id,recipient_id,author_id,body) VALUES($1,$2,'900',$3,'note text')", [workspace, connection, user]);
  // The seeded conversation is closed, so its reminder was cancelled by the close.
  const reminder = (
    await pool.query(
      `INSERT INTO instagram_inbox_reminders(workspace_id,connection_id,recipient_id,creator_id,due_at,note,status,cancel_reason,version)
       VALUES($1,$2,'900',$3,now()+interval '1 day','call back','cancelled','conversation_closed',2) RETURNING id`,
      [workspace, connection, user],
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO instagram_inbox_reminder_events(reminder_id,workspace_id,connection_id,recipient_id,version,kind,reason,due_at,note,actor_id)
     VALUES($1,$2,$3,'900',2,'cancelled','conversation_closed',now()+interval '1 day','call back',NULL)`,
    [reminder, workspace, connection],
  );
  const manual = (
    await pool.query(
      `INSERT INTO instagram_manual_replies(workspace_id,connection_id,recipient_id,request_key,created_by,text,handoff_version,status)
       VALUES($1,$2,'900',gen_random_uuid(),$3,'manual text',1,'failed') RETURNING id`,
      [workspace, connection, user],
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO instagram_manual_reply_events(workspace_id,connection_id,recipient_id,reply_id,kind,actor_id,request_key)
     VALUES($1,$2,'900',$3,'queued',$4,gen_random_uuid())`,
    [workspace, connection, manual, user],
  );
  const identityEvent = (
    await pool.query(
      `INSERT INTO instagram_contact_identity_link_events(workspace_id,connection_id,recipient_id,sender_id,action,version,evidence_reply_id,request_key,actor_id)
     VALUES($1,$2,'900','123','confirm',1,1,gen_random_uuid(),$3) RETURNING id`,
      [workspace, connection, user],
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO instagram_contact_identity_links(workspace_id,connection_id,recipient_id,sender_id,state,version,evidence_reply_id,last_event_id)
     VALUES($1,$2,'900','123','confirmed',1,1,$3)`,
    [workspace, connection, identityEvent],
  );
  const consent = (
    await pool.query(
      `INSERT INTO channel_consent_events(request_key,workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,evidence_reference,occurred_at,actor_id)
       VALUES(gen_random_uuid(),$1,$2,'instagram','comment_sender','123','marketing','revoke','explicit','ref',now(),$3) RETURNING id`,
      [workspace, connection, user],
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO channel_consent_state(workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,occurred_at,recorded_at,last_event_id)
     SELECT workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,occurred_at,recorded_at,id
     FROM channel_consent_events WHERE id=$1`,
    [consent],
  );
  const flow = (await pool.query(`INSERT INTO flows(workspace_id,name,draft,draft_revision) VALUES($1,'welcome','{"nodes":[]}',1) RETURNING id`, [workspace])).rows[0].id;
  const version = (
    await pool.query(
      `INSERT INTO flow_versions(flow_id,workspace_id,version_no,draft_revision,definition,trigger_connection_id,trigger_media_id,published_by)
       VALUES($1,$2,1,1,'{"nodes":[]}',$3,'1789',$4) RETURNING id`,
      [flow, workspace, connection, user],
    )
  ).rows[0].id;
  const flowEvent = (
    await pool.query(
      `INSERT INTO instagram_comment_events(workspace_id,connection_id,comment_id,media_id,sender_id,comment_text)
       VALUES($1,$2,$3,'2001','124','flow comment') RETURNING id`,
      [workspace, connection, `comment-flow-${account}`],
    )
  ).rows[0].id;
  const run = (
    await pool.query(
      `INSERT INTO flow_runs(workspace_id,connection_id,flow_id,flow_version_id,event_id,status)
       VALUES($1,$2,$3,$4,$5,'delivering') RETURNING id`,
      [workspace, connection, flow, version, flowEvent],
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO flow_step_runs(run_id,workspace_id,connection_id,seq,node_id,node_type,outcome)
     VALUES($1,$2,$3,0,'start','instagram_comment','next'),($1,$2,$3,1,'reply','instagram_message','queued')`,
    [run, workspace, connection],
  );
  await pool.query(
    `INSERT INTO private_reply_outbox(workspace_id,connection_id,event_id,flow_run_id,comment_id,media_id,sender_id,private_reply_text,status)
     VALUES($1,$2,$3,$4,$5,'2001','124','flow reply','failed')`,
    [workspace, connection, flowEvent, run, `comment-flow-${account}`],
  );
  // A run that a DM started (#33): its own DM-trigger flow version (no media), start event, run and first-message row.
  const dmFlow = (await pool.query(`INSERT INTO flows(workspace_id,name,draft,draft_revision) VALUES($1,'dm welcome','{"nodes":[]}',1) RETURNING id`, [workspace])).rows[0].id;
  const dmVersion = (
    await pool.query(
      `INSERT INTO flow_versions(flow_id,workspace_id,version_no,draft_revision,definition,trigger_connection_id,trigger_type,published_by)
       VALUES($1,$2,1,1,'{"nodes":[]}',$3,'instagram_dm_keyword',$4) RETURNING id`,
      [dmFlow, workspace, connection, user],
    )
  ).rows[0].id;
  const dmStart = (
    await pool.query(
      `INSERT INTO instagram_dm_start_events(workspace_id,connection_id,message_id,sender_id,flow_id,flow_version_id,trigger_type,message_at)
       VALUES($1,$2,$3,'901',$4,$5,'instagram_dm_keyword',now()) RETURNING id`,
      [workspace, connection, `dm-start-${account}`, dmFlow, dmVersion],
    )
  ).rows[0].id;
  const dmRun = (
    await pool.query(
      `INSERT INTO flow_runs(workspace_id,connection_id,flow_id,flow_version_id,dm_start_event_id,status)
       VALUES($1,$2,$3,$4,$5,'delivering') RETURNING id`,
      [workspace, connection, dmFlow, dmVersion, dmStart],
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO flow_dm_deliveries(workspace_id,connection_id,flow_run_id,recipient_id,message_text)
     VALUES($1,$2,$3,'901','dm flow reply')`,
    [workspace, connection, dmRun],
  );
  await pool.query("INSERT INTO instagram_dm_automation(workspace_id,connection_id,recipient_id,paused) VALUES($1,$2,'901',true)", [workspace, connection]);
  await pool.query("INSERT INTO instagram_message_reads(workspace_id,connection_id,recipient_id,message_id,read_at) VALUES($1,$2,'901',$3,now())", [workspace, connection, `read-mid-${account}`]);
  await pool.query("INSERT INTO instagram_dm_last_inbound(workspace_id,connection_id,recipient_id,last_message_at) VALUES($1,$2,'901',now())", [workspace, connection]);
  await pool.query("INSERT INTO instagram_dm_profiles(workspace_id,connection_id,recipient_id,username,fetched_at,next_fetch_at) VALUES($1,$2,'901','dm.sender',now(),now()+interval '7 days')", [workspace, connection]);
  const endpoint = (await pool.query("INSERT INTO webhook_endpoints(workspace_id,name,url) VALUES($1,'crm',$2) RETURNING id", [workspace, `https://hooks.example.test/${account}`])).rows[0].id;
  await pool.query(
    `INSERT INTO webhook_signing_keys(id,workspace_id,endpoint_id,slot,secret_encrypted)
     VALUES(gen_random_uuid(),$1,$2,1,$3)`,
    [workspace, endpoint, `SECRET-CIPHERTEXT-webhook-${account}`],
  );
  const delivery = (
    await pool.query(
      `INSERT INTO webhook_deliveries(event_id,workspace_id,endpoint_id,connection_id,flow_id,flow_run_id,node_id,sender_id,payload,status,attempt_count,failure_code)
       VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,'notify','124','{"fields":{}}','dead',6,'http_error') RETURNING event_id`,
      [workspace, endpoint, connection, flow, run],
    )
  ).rows[0].event_id;
  await pool.query("INSERT INTO webhook_redelivery_events(workspace_id,connection_id,delivery_event_id,actor_id) VALUES($1,$2,$3,$4)", [workspace, connection, delivery, user]);
  const apiKey = (
    await pool.query(
      `INSERT INTO api_keys(workspace_id,name,key_prefix,key_hash,scopes,created_by,expires_at,last_used_at,last_used_ip)
       VALUES($1,'crm','ac_live_abcd',encode(sha256(convert_to($2,'UTF8')),'hex'),ARRAY['contacts:read'],$3,now()+interval '90 days',now(),'203.0.113.5') RETURNING id`,
      [workspace, `API-KEY-SECRET-${account}`, user],
    )
  ).rows[0].id;
  await pool.query("INSERT INTO api_key_events(workspace_id,api_key_id,kind,actor_id) VALUES($1,$2,'created',$3)", [workspace, apiKey, user]);
  // An external flow start (#48): its request key, the start and its own run on the DM-trigger version.
  const requestKey = (await pool.query("INSERT INTO flow_api_start_keys(workspace_id,request_key,request_hash) VALUES($1,gen_random_uuid(),repeat('a',64)) RETURNING request_key", [workspace])).rows[0].request_key;
  const apiStart = (
    await pool.query(
      `INSERT INTO flow_api_starts(workspace_id,connection_id,sender_id,recipient_id,flow_id,flow_version_id,api_key_id,request_key,request_hash)
       VALUES($1,$2,'124','901',$3,$4,$5,$6,repeat('a',64)) RETURNING id`,
      [workspace, connection, dmFlow, dmVersion, apiKey, requestKey],
    )
  ).rows[0].id;
  await pool.query("INSERT INTO flow_runs(workspace_id,connection_id,flow_id,flow_version_id,api_start_id,status) VALUES($1,$2,$3,$4,$5,'ended')", [workspace, connection, dmFlow, dmVersion, apiStart]);
  await pool.query(
    `INSERT INTO data_deletion_records(workspace_id,connection_id,requested_by,deleted_counts,retained_counts)
     VALUES($1,$2,$3,'{"instagram_comment_events":0}','{}')`,
    [workspace, connection, user],
  );
  return { dmVersion: dmVersion as string, dmRun: dmRun as string, dmStart: dmStart as string };
}

const ZERO_COUNTS = JSON.stringify(Object.fromEntries(["original_member_count", "remaining_member_count", "connection_unavailable", "contact_paused", "no_dm_identity", "opted_out", "marketing_consent_required", "reply_window_closed", "candidate"].map((key) => [key, "0"])));

// One executed campaign approval whose completed run started at `startedAt` (a timestamptz SQL expression) with
// `count` delivery rows on `connection`, for the monthly campaign send count (#52). Every row gets `status`; a
// cancelled row records a provider call only when `providerCalled` is set. Returns the run ID.
export async function seedCampaignSends(pool: Pool, workspace: string, connection: string, user: string, count: number, startedAt: string, rows: { status?: "pending" | "cancelled"; providerCalled?: boolean } = {}): Promise<string> {
  const segment = (await pool.query("INSERT INTO instagram_contact_segments(workspace_id,name) VALUES($1,'Sent '||gen_random_uuid()) RETURNING id", [workspace])).rows[0].id;
  const snapshot = (
    await pool.query(
      `INSERT INTO instagram_segment_snapshots(workspace_id,segment_id,created_by,as_of,definition,segment_name,counts,member_count)
       VALUES($1,$2,$3,now(),'{}','Sent','{}',0) RETURNING id`,
      [workspace, segment, user],
    )
  ).rows[0].id;
  const draft = (
    await pool.query(
      `INSERT INTO campaign_drafts(id,workspace_id,snapshot_id,name,body,create_request_hash,created_by,updated_by)
       VALUES(gen_random_uuid(),$1,$2,'Sent','Sent',repeat('0',64),$3,$3) RETURNING id`,
      [workspace, snapshot, user],
    )
  ).rows[0].id;
  const approval = (
    await pool.query(
      `INSERT INTO campaign_approvals(workspace_id,id,draft_id,draft_version,snapshot_id,name,body,schedule_kind,
         preview_as_of,preview_counts,create_request_hash,approved_by,status)
       VALUES($1,gen_random_uuid(),$2,1,$3,'Sent','Sent','immediate',now(),$4::jsonb,repeat('0',64),$5,'executed')
       RETURNING id`,
      [workspace, draft, snapshot, ZERO_COUNTS, user],
    )
  ).rows[0].id;
  const run = (
    await pool.query(
      `INSERT INTO campaign_runs(workspace_id,approval_id,draft_id,draft_version,snapshot_id,started_at,start_counts,status)
       VALUES($1,$2,$3,1,$4,${startedAt},$5::jsonb,'completed') RETURNING id`,
      [workspace, approval, draft, snapshot, ZERO_COUNTS],
    )
  ).rows[0].id as string;
  await pool.query(
    `INSERT INTO campaign_deliveries(workspace_id,run_id,connection_id,sender_id,recipient_id,status,provider_called_at)
     SELECT $1,$2,$3,'sent-'||g,'9'||g,$5,CASE WHEN $6 THEN now() END FROM generate_series(1,$4::int) g`,
    [workspace, run, connection, count, rows.status ?? "pending", rows.providerCalled ?? false],
  );
  return run;
}

// Puts a workspace over its active contact limit (#52): `extra` more ledger rows than its plan includes, in the current
// billing month of its time zone, under comment sender keys no test uses ("over-1", ...). With the default 1 the send
// guards stop every send of the workspace; with 0 the workspace is at its limit and only a send to a person not yet
// counted this month stops. Either way the guards answer active_contact_limit.
export async function exceedActiveContactLimit(pool: Pick<Pool, "query">, workspace: string, connection: string, extra = 1): Promise<void> {
  const plan = (await pool.query<{ plan: string }>("SELECT plan FROM workspaces WHERE id=$1", [workspace])).rows[0]!.plan;
  await pool.query(
    `INSERT INTO active_contacts(workspace_id,billing_month,connection_id,person_key_kind,person_key,first_activity_at,activity_kind,time_zone)
     SELECT w.id,date_trunc('month',statement_timestamp() AT TIME ZONE w.time_zone)::date,$2,'comment_sender','over-'||n,statement_timestamp(),'comment',w.time_zone
     FROM workspaces w CROSS JOIN generate_series(1,$3::int) n WHERE w.id=$1`,
    [workspace, connection, planLimits(plan).active_contacts_per_month + extra],
  );
}
