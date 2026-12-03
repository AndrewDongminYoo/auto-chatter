#!/bin/sh
set -eu

# Runs after schema creation, only when PostgreSQL initializes an empty volume.
: "${POSTGRES_USER:?}" "${POSTGRES_DB:?}" "${APP_DB_PASSWORD:?}"
psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER}" --dbname "${POSTGRES_DB}" \
	--set=app_password="${APP_DB_PASSWORD}" <<'SQL'
CREATE ROLE automations_app LOGIN PASSWORD :'app_password';
GRANT CONNECT ON DATABASE automations TO automations_app;
GRANT USAGE ON SCHEMA public TO automations_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO automations_app;
REVOKE INSERT, UPDATE ON workspaces FROM automations_app;
GRANT INSERT (id, time_zone), UPDATE (time_zone) ON workspaces TO automations_app;
REVOKE UPDATE ON instagram_manual_reply_events FROM automations_app;
REVOKE UPDATE ON instagram_inbox_handoff_events FROM automations_app;
REVOKE UPDATE ON instagram_inbox_conversation_events FROM automations_app;
REVOKE UPDATE ON instagram_inbox_label_events FROM automations_app;
REVOKE UPDATE ON instagram_inbox_notes FROM automations_app;
REVOKE UPDATE ON instagram_inbox_reminder_events FROM automations_app;
REVOKE UPDATE ON channel_consent_events FROM automations_app;
REVOKE UPDATE ON instagram_contact_identity_link_events FROM automations_app;
REVOKE UPDATE ON flow_versions FROM automations_app;
REVOKE UPDATE ON flow_step_runs FROM automations_app;
REVOKE UPDATE ON instagram_follow_messages FROM automations_app;
REVOKE UPDATE ON active_contacts FROM automations_app;
REVOKE UPDATE ON instagram_segment_snapshots FROM automations_app;
REVOKE UPDATE ON instagram_segment_snapshot_members FROM automations_app;
REVOKE UPDATE ON campaign_approval_events FROM automations_app;
REVOKE UPDATE ON webhook_redelivery_events FROM automations_app;
REVOKE UPDATE ON api_key_events FROM automations_app;
REVOKE UPDATE ON flow_api_start_keys FROM automations_app;
REVOKE UPDATE ON flow_api_starts FROM automations_app;
REVOKE INSERT, UPDATE ON data_deletion_records FROM automations_app;
REVOKE ALL ON workspace_deletion_records FROM automations_app;
GRANT EXECUTE ON FUNCTION public.delete_connection_data(uuid,uuid,uuid,text) TO automations_app;
GRANT EXECUTE ON FUNCTION public.active_contact_linked_sender(uuid,uuid,text), public.active_contact_time_zone_valid(text), public.record_active_contacts(uuid[],uuid[],text[],text[],timestamptz[],text[]) TO automations_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO automations_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE ON TABLES TO automations_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO automations_app;
SQL
