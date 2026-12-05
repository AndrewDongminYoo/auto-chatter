CREATE TABLE IF NOT EXISTS workspaces (
  id uuid PRIMARY KEY
);
-- The workspace's IANA time zone, read when a flow run reaches a wait_until node. The API accepts only
-- names in pg_timezone_names; there is no CHECK constraint because that list is not immutable.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS time_zone text NOT NULL DEFAULT 'Asia/Seoul';
-- The workspace's plan (#52). Its seat and connection limits live in PLANS in src/app/plans.ts, which lists the
-- same keys as this CHECK. New workspaces start on free; only an administrator statement changes a plan, because
-- server roles have no INSERT or UPDATE privilege on this column (deploy/supabase-access.sql).
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'free';
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='workspaces'::regclass AND conname='workspaces_plan') THEN
    ALTER TABLE workspaces ADD CONSTRAINT workspaces_plan
      CHECK(plan IN ('free','essential','pro','business','advanced'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS workspace_members (
  user_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id)
);
-- A workspace can have several members, each with one role; a user still belongs to one workspace.
-- Existing single members become owners.
ALTER TABLE workspace_members ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'owner';
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='workspace_members'::regclass AND conname='workspace_members_role') THEN
    ALTER TABLE workspace_members ADD CONSTRAINT workspace_members_role CHECK(role IN ('owner','admin','agent'));
  END IF;
END $$;
ALTER TABLE workspace_members DROP CONSTRAINT IF EXISTS workspace_members_workspace_id_key;
CREATE INDEX IF NOT EXISTS workspace_members_workspace_idx ON workspace_members(workspace_id);
-- Removed members keep their row (server roles have no DELETE) so the next request refuses them;
-- accepting another invite or creating a new workspace reuses the row. The email is shown to owners.
ALTER TABLE workspace_members ADD COLUMN IF NOT EXISTS email text CHECK(email IS NULL OR length(email) BETWEEN 3 AND 320);
ALTER TABLE workspace_members ADD COLUMN IF NOT EXISTS removed_at timestamptz;
ALTER TABLE workspace_members ADD COLUMN IF NOT EXISTS removed_by uuid;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='workspace_members'::regclass AND conname='workspace_members_removed') THEN
    ALTER TABLE workspace_members ADD CONSTRAINT workspace_members_removed
      CHECK((removed_at IS NULL) = (removed_by IS NULL) AND (removed_at IS NULL OR role<>'owner'));
  END IF;
END $$;
-- One owner among the members who were not removed.
DROP INDEX IF EXISTS workspace_members_one_owner_idx;
CREATE UNIQUE INDEX IF NOT EXISTS workspace_members_one_active_owner_idx
  ON workspace_members(workspace_id) WHERE role='owner' AND removed_at IS NULL;

-- An invite is bound to one email and role, stores only the SHA-256 of its link token, and can be used once.
CREATE TABLE IF NOT EXISTS workspace_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  email text NOT NULL CHECK(email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 320),
  role text NOT NULL CHECK(role IN ('admin','agent')),
  token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by uuid,
  revoked_at timestamptz,
  CHECK(expires_at > created_at),
  CHECK((accepted_at IS NULL) = (accepted_by IS NULL)),
  CHECK(accepted_at IS NULL OR revoked_at IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_invites_open_email_idx
  ON workspace_invites(workspace_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS workspace_invites_workspace_idx ON workspace_invites(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS instagram_oauth_states (
  state_hash text PRIMARY KEY,
  user_id uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE TABLE IF NOT EXISTS instagram_connections (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  account_id text NOT NULL UNIQUE CHECK (length(btrim(account_id)) > 0),
  active boolean NOT NULL DEFAULT false,
  send_enabled boolean NOT NULL DEFAULT false,
  inbox_enabled boolean NOT NULL DEFAULT false,
  inbox_enabled_at timestamptz,
  username text,
  access_token_encrypted text,
  token_expires_at timestamptz,
  token_obtained_at timestamptz NOT NULL DEFAULT now(),
  token_refresh_attempted_at timestamptz,
  send_paused_until timestamptz,
  UNIQUE (id, workspace_id)
);
-- The reconnect marker (#16): Meta rejected the token whose token_obtained_at is reauth_token_obtained_at.
-- Display only; no claim, wake query or final guard reads it.
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS reauth_required_at timestamptz;
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS reauth_reason text;
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS reauth_token_obtained_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_connections'::regclass AND conname='instagram_connections_reauth_reason') THEN
    ALTER TABLE instagram_connections ADD CONSTRAINT instagram_connections_reauth_reason
      CHECK(reauth_reason IN ('refresh_rejected','token_rejected'));
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_connections'::regclass AND conname='instagram_connections_reauth_marker') THEN
    ALTER TABLE instagram_connections ADD CONSTRAINT instagram_connections_reauth_marker
      CHECK((reauth_required_at IS NULL) = (reauth_reason IS NULL) AND (reauth_reason IS NULL) = (reauth_token_obtained_at IS NULL));
  END IF;
END $$;
-- The deauthorize callback (#16): instagram_user_id is the OAuth token exchange's user_id, and deauthorized_at
-- records when a verified callback disconnected the connection.
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS instagram_user_id text;
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS deauthorized_at timestamptz;
-- The webhook subscription check (#179): the last attempt (scheduling only), the last definite result, the first
-- recorded loss, and the token_obtained_at of the token the result belongs to. Display only.
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS subscription_check_attempted_at timestamptz;
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS subscription_checked_at timestamptz;
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS subscription_missing_at timestamptz;
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS subscription_token_obtained_at timestamptz;
-- When the cron last queued the connection (#60); used only for the wake order.
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS send_woken_at timestamptz;
-- The private reply budget carry (#189): recent provider calls of deleted outbox rows, counted by the budget while
-- private_reply_carried_until is in the future. Only the trigger after private_reply_outbox writes them.
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS private_reply_carried_calls integer NOT NULL DEFAULT 0;
ALTER TABLE instagram_connections ADD COLUMN IF NOT EXISTS private_reply_carried_until timestamptz;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_connections'::regclass AND conname='instagram_connections_private_reply_carried_calls') THEN
    ALTER TABLE instagram_connections ADD CONSTRAINT instagram_connections_private_reply_carried_calls
      CHECK(private_reply_carried_calls>=0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS channel_consent_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_key uuid NOT NULL,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  channel text NOT NULL CHECK(channel='instagram'),
  identity_kind text NOT NULL CHECK(identity_kind IN ('comment_sender','dm_recipient')),
  identity_value text NOT NULL CHECK(length(btrim(identity_value)) BETWEEN 1 AND 255),
  purpose text NOT NULL CHECK(purpose IN ('service_reply','marketing','all')),
  decision text NOT NULL CHECK(decision IN ('grant','revoke')),
  evidence_kind text NOT NULL CHECK(evidence_kind IN ('comment','inbound_dm','explicit','import')),
  evidence_reference text NOT NULL CHECK(length(btrim(evidence_reference)) BETWEEN 1 AND 500),
  occurred_at timestamptz NOT NULL,
  actor_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(workspace_id,request_key),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  CHECK(purpose<>'all' OR decision='revoke'),
  CHECK(purpose<>'service_reply' OR decision<>'grant' OR evidence_kind='explicit')
);
CREATE INDEX IF NOT EXISTS channel_consent_events_scope_idx
  ON channel_consent_events(workspace_id,connection_id,channel,identity_kind,identity_value,id);

CREATE TABLE IF NOT EXISTS channel_consent_state (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  channel text NOT NULL CHECK(channel='instagram'),
  identity_kind text NOT NULL CHECK(identity_kind IN ('comment_sender','dm_recipient')),
  identity_value text NOT NULL CHECK(length(btrim(identity_value)) BETWEEN 1 AND 255),
  purpose text NOT NULL CHECK(purpose IN ('service_reply','marketing')),
  decision text NOT NULL CHECK(decision IN ('grant','revoke')),
  evidence_kind text NOT NULL CHECK(evidence_kind IN ('comment','inbound_dm','explicit','import')),
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL,
  last_event_id bigint NOT NULL REFERENCES channel_consent_events(id),
  PRIMARY KEY(workspace_id,connection_id,channel,identity_kind,identity_value,purpose),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);

CREATE OR REPLACE FUNCTION public.enforce_channel_consent_state_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  source_event public.channel_consent_events%ROWTYPE;
BEGIN
  SELECT * INTO source_event FROM public.channel_consent_events WHERE id=NEW.last_event_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'channel consent state event does not exist' USING ERRCODE='23503';
  END IF;
  IF TG_OP='UPDATE' AND NEW.last_event_id<OLD.last_event_id THEN
    RAISE EXCEPTION 'channel consent state event cannot move backwards' USING ERRCODE='23514';
  END IF;
  IF source_event.workspace_id IS DISTINCT FROM NEW.workspace_id
    OR source_event.connection_id IS DISTINCT FROM NEW.connection_id
    OR source_event.channel IS DISTINCT FROM NEW.channel
    OR source_event.identity_kind IS DISTINCT FROM NEW.identity_kind
    OR source_event.identity_value IS DISTINCT FROM NEW.identity_value
    OR source_event.decision IS DISTINCT FROM NEW.decision
    OR source_event.evidence_kind IS DISTINCT FROM NEW.evidence_kind
    OR source_event.occurred_at IS DISTINCT FROM NEW.occurred_at
    OR source_event.recorded_at IS DISTINCT FROM NEW.recorded_at
    OR NOT(source_event.purpose=NEW.purpose OR (source_event.purpose='all' AND source_event.decision='revoke'))
  THEN
    RAISE EXCEPTION 'channel consent state must match its event' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS enforce_channel_consent_state_event ON public.channel_consent_state;
CREATE TRIGGER enforce_channel_consent_state_event
BEFORE INSERT OR UPDATE ON public.channel_consent_state
FOR EACH ROW EXECUTE FUNCTION public.enforce_channel_consent_state_event();

CREATE TABLE IF NOT EXISTS instagram_comment_rules (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  media_id text NOT NULL CHECK (length(btrim(media_id)) > 0),
  keyword text NOT NULL CHECK (length(btrim(keyword)) > 0),
  keywords text[] NOT NULL DEFAULT '{}' CHECK (cardinality(keywords) <= 20 AND array_position(keywords, NULL) IS NULL),
  match_mode text NOT NULL DEFAULT 'contains' CHECK (match_mode IN ('contains', 'exact', 'all')),
  excluded_keywords text[] NOT NULL DEFAULT '{}' CHECK (cardinality(excluded_keywords) <= 20 AND array_position(excluded_keywords, NULL) IS NULL),
  private_reply_text text NOT NULL CHECK (length(btrim(private_reply_text)) > 0),
  follow_gate_enabled boolean NOT NULL DEFAULT false,
  follower_reply_text text NOT NULL DEFAULT '',
  non_follower_reply_text text NOT NULL DEFAULT '',
  confirmation_button_title text NOT NULL DEFAULT '' CHECK(length(confirmation_button_title)<=20),
  confirmation_keyword text NOT NULL DEFAULT '확인' CHECK (length(btrim(confirmation_keyword)) > 0),
  enabled boolean NOT NULL DEFAULT false,
  FOREIGN KEY (connection_id, workspace_id) REFERENCES instagram_connections (id, workspace_id),
  UNIQUE (id, connection_id, workspace_id)
);
-- The rule archive (#371): an archived rule is hidden from the rule list and final, never enabled again. A new rule on
-- the same media is a new row, so one rule per media holds only for rows that are not archived.
ALTER TABLE instagram_comment_rules ADD COLUMN IF NOT EXISTS archived_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_comment_rules'::regclass AND conname='instagram_comment_rules_archived_disabled') THEN
    ALTER TABLE instagram_comment_rules ADD CONSTRAINT instagram_comment_rules_archived_disabled
      CHECK(archived_at IS NULL OR NOT enabled);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS instagram_comment_rules_active_media
  ON instagram_comment_rules(connection_id, media_id) WHERE archived_at IS NULL;
ALTER TABLE instagram_comment_rules DROP CONSTRAINT IF EXISTS instagram_comment_rules_connection_id_media_id_key;

CREATE TABLE IF NOT EXISTS instagram_comment_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  comment_id text NOT NULL CHECK (length(btrim(comment_id)) > 0),
  media_id text NOT NULL CHECK (length(btrim(media_id)) > 0),
  sender_id text NOT NULL CHECK (length(btrim(sender_id)) > 0),
  comment_text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (connection_id, workspace_id) REFERENCES instagram_connections (id, workspace_id),
  UNIQUE (connection_id, comment_id),
  UNIQUE (id, connection_id, workspace_id)
);
-- The commenter's Instagram username from the webhook's from.username, or NULL when it was absent or not valid (#388).
ALTER TABLE instagram_comment_events ADD COLUMN IF NOT EXISTS sender_username text;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_comment_events'::regclass AND conname='instagram_comment_events_sender_username_format') THEN
    ALTER TABLE instagram_comment_events ADD CONSTRAINT instagram_comment_events_sender_username_format
      CHECK(sender_username IS NULL OR sender_username ~ '^[A-Za-z0-9._]{1,30}$');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS instagram_comment_events_contact_lookup_idx
  ON instagram_comment_events (workspace_id, connection_id, sender_id) INCLUDE (created_at);

CREATE TABLE IF NOT EXISTS private_reply_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  event_id bigint NOT NULL UNIQUE,
  rule_id uuid NOT NULL,
  comment_id text NOT NULL,
  media_id text NOT NULL,
  sender_id text NOT NULL,
  private_reply_text text NOT NULL,
  follow_config jsonb,
  recipient_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'blocked', 'unknown')),
  created_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempt_id uuid,
  attempt_started_at timestamptz,
  provider_message_id text,
  failure_code text,
  sent_at timestamptz,
  rate_limit_retries integer NOT NULL DEFAULT 0 CHECK (rate_limit_retries >= 0),
  CONSTRAINT private_reply_outbox_sending_attempt_check CHECK (status <> 'sending' OR (attempt_id IS NOT NULL AND attempt_started_at IS NOT NULL)),
  FOREIGN KEY (connection_id, workspace_id) REFERENCES instagram_connections (id, workspace_id),
  FOREIGN KEY (event_id, connection_id, workspace_id) REFERENCES instagram_comment_events (id, connection_id, workspace_id),
  FOREIGN KEY (rule_id, connection_id, workspace_id) REFERENCES instagram_comment_rules (id, connection_id, workspace_id),
  UNIQUE (connection_id, media_id, sender_id)
);

CREATE TABLE IF NOT EXISTS instagram_follow_conversations (
  reply_id bigint PRIMARY KEY REFERENCES private_reply_outbox(id),
  connection_id uuid NOT NULL REFERENCES instagram_connections(id),
  recipient_id text NOT NULL,
  confirmation_button_title text NOT NULL DEFAULT '' CHECK(length(confirmation_button_title)<=20),
  confirmation_keyword text NOT NULL,
  follower_reply_text text NOT NULL,
  non_follower_reply_text text NOT NULL,
  status text NOT NULL DEFAULT 'waiting' CHECK(status IN ('waiting','pending','sending','sent','blocked','failed','unknown')),
  follow_status text NOT NULL DEFAULT 'unknown' CHECK(follow_status IN ('unknown','following','not_following')),
  confirmed_at timestamptz,
  last_message_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempt_id uuid,
  attempt_started_at timestamptz,
  failure_code text,
  provider_message_id text,
  rate_limit_retries integer NOT NULL DEFAULT 0
);
-- Every follow reply's message ID (#321). instagram_follow_conversations keeps only the latest provider_message_id,
-- and a non-follower reply goes back to waiting, so the next send overwrites it. The follow worker inserts one row
-- here in the same statement as the successful-send update, and the read lookup matches read.mid against it.
-- sent_at is NULL only for rows that migration 071 copied: no column records when those messages were sent.
-- Server roles insert and read rows and never update or delete them; the deletion functions do.
CREATE TABLE IF NOT EXISTS instagram_follow_messages (
  connection_id uuid NOT NULL REFERENCES instagram_connections(id),
  reply_id bigint NOT NULL REFERENCES instagram_follow_conversations(reply_id),
  provider_message_id text NOT NULL CHECK(length(btrim(provider_message_id))>0 AND length(provider_message_id)<=512),
  follow_status text NOT NULL CHECK(follow_status IN ('unknown','following','not_following')),
  sent_at timestamptz,
  PRIMARY KEY(connection_id,provider_message_id)
);
CREATE INDEX IF NOT EXISTS instagram_follow_messages_reply_idx ON instagram_follow_messages(reply_id);
CREATE TABLE IF NOT EXISTS instagram_message_receipts (
  connection_id uuid NOT NULL REFERENCES instagram_connections(id),
  message_id text NOT NULL,
  received_at timestamptz NOT NULL,
  PRIMARY KEY(connection_id,message_id)
);

CREATE TABLE IF NOT EXISTS instagram_inbox_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]+$'),
  message_id text NOT NULL,
  text text NOT NULL CHECK(length(text)<=10000),
  kind text NOT NULL CHECK(kind IN ('text','postback','attachment','unsupported','deleted')),
  message_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  -- The kind and optional title of each received attachment (#20), never a media URL or media ID.
  attachments jsonb,
  -- When the sender withdrew the message; the stored text and attachments are cleared at the same time.
  deleted_at timestamptz,
  -- The num_edit of the latest edit the sender made to a typed DM (#20, migration 083); text then holds the edited
  -- text, and no earlier text is kept. NULL when the message was never edited.
  edit_count integer,
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  UNIQUE(connection_id,message_id),
  CONSTRAINT instagram_inbox_messages_edit CHECK(edit_count IS NULL OR (edit_count>=0 AND kind='text')),
  CONSTRAINT instagram_inbox_messages_content CHECK(
    (attachments IS NULL OR (jsonb_typeof(attachments)='array' AND jsonb_array_length(attachments) BETWEEN 1 AND 10))
    AND (kind<>'attachment' OR attachments IS NOT NULL OR deleted_at IS NOT NULL)
    AND (kind NOT IN ('attachment','unsupported','deleted') OR text='')
    AND (kind<>'deleted' OR deleted_at IS NOT NULL)
    AND (kind<>'postback' OR attachments IS NULL)
    AND (deleted_at IS NULL OR (text='' AND attachments IS NULL))
  )
);
CREATE INDEX IF NOT EXISTS instagram_inbox_messages_conversation_idx
  ON instagram_inbox_messages(workspace_id,connection_id,recipient_id,id DESC);
-- Messages sent from the Instagram account itself (#20, migration 083), from `is_echo` webhook events. They are kept
-- apart from instagram_inbox_messages, which holds inbound messages only, so no window, ledger, label rule, reply wait,
-- follow confirmation, kept DM, DM trigger, handoff, report or inbox list ever reads them; only the conversation view
-- shows them. A row is stored under the inbound storage gate (active, inbox_enabled, inbox_enabled_at<=message_at).
-- An echo of a message the service sent (its message_id is a provider_message_id of a send table) is stored too, and
-- the conversation view leaves it out at read time, so the order in which the echo and the send's ID arrive does not
-- matter. recipient_id is the person's messaging sender ID, the conversation key of the inbox. An attachment keeps only
-- its type and optional title, never a media URL or media ID. An unsend of the echo clears text and attachments
-- and sets deleted_at; an unsend that arrives first stores a 'deleted' row so the late echo stores no content. An
-- unsend that names no recipient stores that row with a NULL recipient_id, which no conversation reads, and the late
-- echo fills in its recipient and gives the row a new ID, so it enters the conversation in ID order. Server roles
-- never delete rows; the deletion functions do (person deletion by the dm_recipient identity).
CREATE TABLE IF NOT EXISTS instagram_inbox_echoes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  message_id text NOT NULL CHECK(length(message_id) BETWEEN 1 AND 512),
  text text NOT NULL CHECK(length(text)<=10000),
  kind text NOT NULL CHECK(kind IN ('text','attachment','unsupported','deleted')),
  attachments jsonb,
  message_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  UNIQUE(connection_id,message_id),
  CONSTRAINT instagram_inbox_echoes_content CHECK(
    (attachments IS NULL OR (jsonb_typeof(attachments)='array' AND jsonb_array_length(attachments) BETWEEN 1 AND 10))
    AND (kind<>'attachment' OR attachments IS NOT NULL OR deleted_at IS NOT NULL)
    AND (kind NOT IN ('attachment','unsupported','deleted') OR text='')
    AND (kind<>'deleted' OR deleted_at IS NOT NULL)
    AND (deleted_at IS NULL OR (text='' AND attachments IS NULL))
    AND (recipient_id IS NOT NULL OR kind='deleted')
  )
);
CREATE INDEX IF NOT EXISTS instagram_inbox_echoes_conversation_idx
  ON instagram_inbox_echoes(workspace_id,connection_id,recipient_id,id DESC);

-- A text DM or confirmation postback that matched nothing while a private reply of the same connection
-- was being sent (#108). That reply's recipient is recorded only after the send returns, so the DM is
-- kept to be offered again once the reply is sent. sender_id is the DM sender, a future recipient_id.
-- The text is removed 15 minutes after receipt (service policy); server roles never delete rows.
CREATE TABLE IF NOT EXISTS instagram_unmatched_replies (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  sender_id text NOT NULL CHECK(sender_id ~ '^[0-9]+$'),
  message_id text NOT NULL CHECK(length(message_id) BETWEEN 1 AND 512),
  message_text text CHECK(length(message_text)<=10000),
  confirmation_reply_id text CHECK(confirmation_reply_id ~ '^[1-9][0-9]{0,18}$'),
  message_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  matched_at timestamptz,
  text_cleared_at timestamptz,
  PRIMARY KEY(connection_id,message_id),
  CHECK((message_text IS NULL) = (text_cleared_at IS NOT NULL)),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS instagram_unmatched_replies_open_idx
  ON instagram_unmatched_replies(connection_id,sender_id,message_at) WHERE matched_at IS NULL AND message_text IS NOT NULL;
CREATE INDEX IF NOT EXISTS instagram_unmatched_replies_text_idx
  ON instagram_unmatched_replies(received_at) WHERE message_text IS NOT NULL;

CREATE TABLE IF NOT EXISTS instagram_contact_automation (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  sender_id text NOT NULL CHECK(length(btrim(sender_id)) > 0),
  paused boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,connection_id,sender_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);

-- User confirmation is advisory; it never replaces provider identity or consent evidence.
CREATE TABLE IF NOT EXISTS instagram_contact_identity_link_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  sender_id text NOT NULL CHECK(sender_id ~ '^[0-9]{1,40}$'),
  previous_sender_id text CHECK(previous_sender_id ~ '^[0-9]{1,40}$'),
  previous_state text CHECK(previous_state IN ('confirmed','detached')),
  action text NOT NULL CHECK(action IN ('confirm','detach')),
  version integer NOT NULL CHECK(version>0),
  evidence_reply_id bigint CHECK(evidence_reply_id>0),
  request_key uuid NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,request_key),
  UNIQUE(id,workspace_id,connection_id,recipient_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  CHECK((action='confirm')=(evidence_reply_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS instagram_contact_identity_link_events_contact_idx
  ON instagram_contact_identity_link_events(workspace_id,connection_id,sender_id);
CREATE TABLE IF NOT EXISTS instagram_contact_identity_links (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  sender_id text NOT NULL CHECK(sender_id ~ '^[0-9]{1,40}$'),
  state text NOT NULL CHECK(state IN ('confirmed','detached')),
  version integer NOT NULL CHECK(version>0),
  evidence_reply_id bigint CHECK(evidence_reply_id>0),
  last_event_id bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,connection_id,recipient_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  FOREIGN KEY(last_event_id,workspace_id,connection_id,recipient_id)
    REFERENCES instagram_contact_identity_link_events(id,workspace_id,connection_id,recipient_id),
  CHECK((state='confirmed')=(evidence_reply_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS instagram_contact_identity_links_contact_idx
  ON instagram_contact_identity_links(workspace_id,connection_id,sender_id,recipient_id);

CREATE TABLE IF NOT EXISTS instagram_contact_tags (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  sender_id text NOT NULL CHECK(length(btrim(sender_id)) > 0),
  tags text[] NOT NULL DEFAULT '{}' CHECK(cardinality(tags)<=20 AND array_position(tags,NULL) IS NULL),
  PRIMARY KEY(workspace_id,connection_id,sender_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);

CREATE TABLE IF NOT EXISTS instagram_contact_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
  connection_id uuid,
  tag text CHECK(tag IS NULL OR length(tag) BETWEEN 1 AND 40),
  archived boolean NOT NULL DEFAULT false,
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS instagram_contact_segments_active_name_idx
  ON instagram_contact_segments(workspace_id,name) WHERE NOT archived;

CREATE TABLE IF NOT EXISTS instagram_contact_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
  type text NOT NULL CHECK(type IN ('text','number','boolean','date')),
  archived boolean NOT NULL DEFAULT false,
  UNIQUE(id,workspace_id),
  UNIQUE(workspace_id,name)
);
CREATE TABLE IF NOT EXISTS instagram_contact_field_values (
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  connection_id uuid NOT NULL,
  sender_id text NOT NULL CHECK(length(btrim(sender_id))>0),
  field_id uuid NOT NULL,
  value jsonb CHECK(value IS NULL OR jsonb_typeof(value) IN ('string','number','boolean')),
  PRIMARY KEY(workspace_id,connection_id,sender_id,field_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  FOREIGN KEY(field_id,workspace_id) REFERENCES instagram_contact_fields(id,workspace_id)
);
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS field_id uuid;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS field_operator text;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS field_value jsonb;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_field_owner') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_field_owner FOREIGN KEY(field_id,workspace_id) REFERENCES instagram_contact_fields(id,workspace_id);
  END IF;
  ALTER TABLE instagram_contact_segments DROP CONSTRAINT IF EXISTS contact_segment_field_condition;
  ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_field_condition CHECK(
    (field_id IS NULL AND field_operator IS NULL AND field_value IS NULL) OR
    (field_id IS NOT NULL AND field_operator IS NOT NULL AND (
      (field_operator IN ('is_set','is_unset') AND field_value IS NULL) OR
      (field_operator='eq' AND field_value IS NOT NULL AND jsonb_typeof(field_value) IN ('string','number','boolean')) OR
      (field_operator IN ('gt','gte','lt','lte') AND field_value IS NOT NULL AND jsonb_typeof(field_value) IN ('string','number'))
    ))
  );
END $$;

ALTER TABLE instagram_contact_automation ADD COLUMN IF NOT EXISTS handoff_paused boolean NOT NULL DEFAULT false;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS condition_operator text NOT NULL DEFAULT 'and';
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_condition_operator') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_condition_operator CHECK(
      condition_operator IN ('and','or') AND (condition_operator='and' OR (tag IS NOT NULL AND field_id IS NOT NULL))
    );
  END IF;
END $$;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS last_comment_from timestamptz;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS last_comment_before timestamptz;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_activity_window') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_activity_window CHECK(
      (last_comment_from IS NULL AND last_comment_before IS NULL) OR
      (last_comment_from IS NOT NULL AND last_comment_before IS NOT NULL
       AND isfinite(last_comment_from) AND isfinite(last_comment_before) AND last_comment_from < last_comment_before)
    );
  END IF;
END $$;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS consent_purpose text;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS last_comment_days integer;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_relative_activity') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_relative_activity CHECK(
      last_comment_days IS NULL OR (last_comment_days BETWEEN 1 AND 366 AND last_comment_from IS NULL AND last_comment_before IS NULL)
    );
  END IF;
END $$;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS consent_state text;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_consent_condition') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_consent_condition CHECK(
      (consent_purpose IS NULL AND consent_state IS NULL) OR
      (consent_purpose IS NOT NULL AND consent_state IS NOT NULL
       AND consent_purpose IN ('service_reply','marketing') AND consent_state IN ('granted','revoked','no_record'))
    );
  END IF;
END $$;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_version') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_version CHECK(version >= 1);
  END IF;
END $$;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS last_comment_period text;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_calendar_period') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_calendar_period CHECK(
      last_comment_period IS NULL OR (last_comment_period IN ('today','yesterday','this_month','last_month')
        AND last_comment_from IS NULL AND last_comment_before IS NULL AND last_comment_days IS NULL)
    );
  END IF;
END $$;
-- A tag condition of 2 to 5 tags with a mode; one tag stays in the legacy tag column, so existing rows are unchanged.
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS tags text[];
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS tag_mode text;
DO $$ BEGIN
  -- A CHECK cannot read unnest(tags), so the at most five positions are checked one by one.
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_multi_tag') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_multi_tag CHECK(
      (tags IS NULL AND tag_mode IS NULL) OR
      (tags IS NOT NULL AND tag IS NULL AND tag_mode IS NOT NULL AND tag_mode IN ('all','any')
       AND array_ndims(tags)=1 AND array_lower(tags,1)=1 AND cardinality(tags) BETWEEN 2 AND 5
       AND array_position(tags,NULL) IS NULL
       AND coalesce(length(tags[1]) BETWEEN 1 AND 40,false) AND coalesce(length(tags[2]) BETWEEN 1 AND 40,false)
       AND coalesce(length(tags[3]) BETWEEN 1 AND 40,true) AND coalesce(length(tags[4]) BETWEEN 1 AND 40,true)
       AND coalesce(length(tags[5]) BETWEEN 1 AND 40,true))
    );
  END IF;
  -- OR needs a tag condition and a field condition; the tag condition may now be the tag set.
  -- Once 057 has replaced this rule with one that reads field_conditions, a re-run leaves it alone: this older rule
  -- would reject a stored OR segment whose field condition is a field set.
  IF NOT EXISTS(SELECT 1 FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
    WHERE c.conrelid='instagram_contact_segments'::regclass AND c.conname='contact_segment_condition_operator' AND a.attname='field_conditions') THEN
    ALTER TABLE instagram_contact_segments DROP CONSTRAINT IF EXISTS contact_segment_condition_operator;
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_condition_operator CHECK(
      condition_operator IN ('and','or') AND (condition_operator='and' OR ((tag IS NOT NULL OR tags IS NOT NULL) AND field_id IS NOT NULL))
    );
  END IF;
END $$;
-- A field condition set of 2 or 3 conditions with a mode; one condition stays in the legacy field columns, so existing rows are unchanged.
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS field_conditions jsonb;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS field_mode text;
DO $$ BEGIN
  -- A CHECK cannot read jsonb_array_elements, so the at most three positions are checked one by one. Each is an
  -- object with only field_id (a lowercase UUID string), field_operator and a field_value exactly when the operator
  -- needs one; the IDs are strictly ascending, so they are distinct. The CASE guards keep a non-array or non-object
  -- a CHECK violation rather than a function error. Field ownership, active state, the value type of each field and
  -- ordered operators only on number or date fields stay with the application parser and validateFieldCondition.
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_multi_field') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_multi_field CHECK(
      (field_conditions IS NULL AND field_mode IS NULL) OR
      (field_conditions IS NOT NULL AND field_mode IS NOT NULL AND field_mode IN ('all','any')
       AND field_id IS NULL AND field_operator IS NULL AND field_value IS NULL
       AND CASE WHEN jsonb_typeof(field_conditions)='array' THEN
         jsonb_array_length(field_conditions) BETWEEN 2 AND 3
         AND CASE WHEN jsonb_typeof(field_conditions->0)='object' THEN
           (field_conditions->0) - 'field_id' - 'field_operator' - 'field_value' = '{}'::jsonb
           AND coalesce(jsonb_typeof(field_conditions->0->'field_id')='string'
             AND (field_conditions->0->>'field_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',false)
           AND CASE WHEN field_conditions->0->>'field_operator' IN ('is_set','is_unset') THEN NOT (field_conditions->0 ? 'field_value')
             WHEN field_conditions->0->>'field_operator'='eq' THEN coalesce(jsonb_typeof(field_conditions->0->'field_value') IN ('string','number','boolean'),false)
             WHEN field_conditions->0->>'field_operator' IN ('gt','gte','lt','lte') THEN coalesce(jsonb_typeof(field_conditions->0->'field_value') IN ('string','number'),false)
             ELSE false END
         ELSE false END
         AND CASE WHEN jsonb_typeof(field_conditions->1)='object' THEN
           (field_conditions->1) - 'field_id' - 'field_operator' - 'field_value' = '{}'::jsonb
           AND coalesce(jsonb_typeof(field_conditions->1->'field_id')='string'
             AND (field_conditions->1->>'field_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             AND (field_conditions->0->>'field_id') COLLATE "C" < (field_conditions->1->>'field_id') COLLATE "C",false)
           AND CASE WHEN field_conditions->1->>'field_operator' IN ('is_set','is_unset') THEN NOT (field_conditions->1 ? 'field_value')
             WHEN field_conditions->1->>'field_operator'='eq' THEN coalesce(jsonb_typeof(field_conditions->1->'field_value') IN ('string','number','boolean'),false)
             WHEN field_conditions->1->>'field_operator' IN ('gt','gte','lt','lte') THEN coalesce(jsonb_typeof(field_conditions->1->'field_value') IN ('string','number'),false)
             ELSE false END
         ELSE false END
         AND CASE WHEN jsonb_array_length(field_conditions)<3 THEN true WHEN jsonb_typeof(field_conditions->2)='object' THEN
           (field_conditions->2) - 'field_id' - 'field_operator' - 'field_value' = '{}'::jsonb
           AND coalesce(jsonb_typeof(field_conditions->2->'field_id')='string'
             AND (field_conditions->2->>'field_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             AND (field_conditions->1->>'field_id') COLLATE "C" < (field_conditions->2->>'field_id') COLLATE "C",false)
           AND CASE WHEN field_conditions->2->>'field_operator' IN ('is_set','is_unset') THEN NOT (field_conditions->2 ? 'field_value')
             WHEN field_conditions->2->>'field_operator'='eq' THEN coalesce(jsonb_typeof(field_conditions->2->'field_value') IN ('string','number','boolean'),false)
             WHEN field_conditions->2->>'field_operator' IN ('gt','gte','lt','lte') THEN coalesce(jsonb_typeof(field_conditions->2->'field_value') IN ('string','number'),false)
             ELSE false END
         ELSE false END
       ELSE false END)
    );
  END IF;
  -- OR needs a tag condition and a field condition; the field condition may now be the field set.
  -- contact_segment_field_condition needs no change: a field set leaves all three legacy field columns NULL.
  ALTER TABLE instagram_contact_segments DROP CONSTRAINT IF EXISTS contact_segment_condition_operator;
  ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_condition_operator CHECK(
    condition_operator IN ('and','or') AND (condition_operator='and' OR ((tag IS NOT NULL OR tags IS NOT NULL) AND (field_id IS NOT NULL OR field_conditions IS NOT NULL)))
  );
END $$;
-- Recorded state of the contact's verified DM conversations only; a segment never grants delivery permission.
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS dm_consent_purpose text;
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS dm_consent_state text;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_dm_consent') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_dm_consent CHECK(
      (dm_consent_purpose IS NULL AND dm_consent_state IS NULL) OR
      (dm_consent_purpose IS NOT NULL AND dm_consent_state IS NOT NULL
       AND dm_consent_purpose IN ('service_reply','marketing') AND dm_consent_state IN ('granted','revoked','no_record'))
    );
  END IF;
END $$;
-- Recent received DMs of the contact's verified DM conversations only; a segment never grants delivery permission.
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS last_dm_days integer;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_dm_activity') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_dm_activity CHECK(
      last_dm_days IS NULL OR last_dm_days BETWEEN 1 AND 366
    );
  END IF;
END $$;
-- The latest received DM of one conversation for the DM activity filter, read once per conversation.
CREATE INDEX IF NOT EXISTS instagram_inbox_messages_latest_idx
  ON instagram_inbox_messages(workspace_id,connection_id,recipient_id,message_at DESC);
-- A two-level condition tree, the third condition form; existing rows keep NULL and their tag and field conditions.
ALTER TABLE instagram_contact_segments ADD COLUMN IF NOT EXISTS condition_tree jsonb;
DO $$ BEGIN
  -- The root shape and the absence of the other condition forms; groups and leaves stay with the application parser.
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_contact_segments'::regclass AND conname='contact_segment_condition_tree') THEN
    ALTER TABLE instagram_contact_segments ADD CONSTRAINT contact_segment_condition_tree CHECK(
      condition_tree IS NULL OR (
        CASE WHEN jsonb_typeof(condition_tree)='object' THEN
          condition_tree - 'mode' - 'groups' = '{}'::jsonb
          AND coalesce(condition_tree->>'mode' IN ('all','any'),false)
          AND CASE WHEN jsonb_typeof(condition_tree->'groups')='array' THEN
            jsonb_array_length(condition_tree->'groups') BETWEEN 1 AND 5 ELSE false END
        ELSE false END
        AND tag IS NULL AND tags IS NULL AND tag_mode IS NULL
        AND field_id IS NULL AND field_operator IS NULL AND field_value IS NULL
        AND field_conditions IS NULL AND field_mode IS NULL
        AND condition_operator='and')
    );
  END IF;
END $$;
-- Frozen target snapshots of saved segments (#35, docs/specs/2026-10-18-segment-target-snapshots.md). A snapshot
-- stores the segment's definition copy, its name, as_of, the preview counts and the selected comment senders'
-- identifiers, nothing else. Server roles may only SELECT and INSERT both tables (deploy/supabase-access.sql); only
-- the three deletion functions remove rows. The stored counts stay as evidence after a deletion removes members.
-- The snapshot's segment foreign key references this unique index. A plain index takes SHARE and the foreign key
-- SHARE ROW EXCLUSIVE on the segment table: segment writes wait for the runner's COMMIT, segment reads do not.
-- ADD CONSTRAINT ... UNIQUE would take ACCESS EXCLUSIVE and block the reads too.
CREATE UNIQUE INDEX IF NOT EXISTS instagram_contact_segments_id_workspace ON instagram_contact_segments(id,workspace_id);
CREATE TABLE IF NOT EXISTS instagram_segment_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  segment_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  as_of timestamptz NOT NULL,
  definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'),
  segment_name text NOT NULL CHECK(length(btrim(segment_name)) BETWEEN 1 AND 60),
  counts jsonb NOT NULL CHECK(jsonb_typeof(counts)='object'),
  member_count integer NOT NULL CHECK(member_count BETWEEN 0 AND 5000),
  UNIQUE(id,workspace_id),
  FOREIGN KEY(segment_id,workspace_id) REFERENCES instagram_contact_segments(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS instagram_segment_snapshots_segment_idx
  ON instagram_segment_snapshots(workspace_id,segment_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS campaign_drafts (
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  id uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
  body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 1000),
  create_request_hash text NOT NULL CHECK(create_request_hash ~ '^[a-f0-9]{64}$'),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  archived boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(snapshot_id,workspace_id) REFERENCES instagram_segment_snapshots(id,workspace_id)
);
-- An administrator's final execution approval of one draft version: copies of what was approved, the preview at
-- that moment and when it should run. Nothing reads these rows to send; delivery (#36) is separate.
CREATE TABLE IF NOT EXISTS campaign_approvals (
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  id uuid NOT NULL,
  draft_id uuid NOT NULL,
  draft_version integer NOT NULL CHECK(draft_version>0),
  snapshot_id uuid NOT NULL,
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
  body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 1000),
  schedule_kind text NOT NULL CHECK(schedule_kind IN ('immediate','scheduled')),
  scheduled_at timestamptz,
  schedule_time_zone text,
  preview_as_of timestamptz NOT NULL,
  -- The nine preview counts as decimal strings, exactly as the preview API returns them.
  preview_counts jsonb NOT NULL CHECK(jsonb_typeof(preview_counts)='object' AND preview_counts ?& ARRAY[
    'original_member_count','remaining_member_count','connection_unavailable','contact_paused','no_dm_identity',
    'opted_out','marketing_consent_required','reply_window_closed','candidate']),
  -- executed: the campaign_start cron step started its one run (#36); the run row is the execution record.
  status text NOT NULL DEFAULT 'approved' CHECK(status IN ('approved','cancelled','executed')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  create_request_hash text NOT NULL CHECK(create_request_hash ~ '^[a-f0-9]{64}$'),
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cancelled_by uuid,
  cancelled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,draft_id) REFERENCES campaign_drafts(workspace_id,id),
  FOREIGN KEY(snapshot_id,workspace_id) REFERENCES instagram_segment_snapshots(id,workspace_id),
  CONSTRAINT campaign_approval_schedule CHECK(
    (schedule_kind='immediate' AND scheduled_at IS NULL AND schedule_time_zone IS NULL)
    OR (schedule_kind='scheduled' AND scheduled_at IS NOT NULL AND schedule_time_zone IS NOT NULL)),
  CONSTRAINT campaign_approval_cancelled CHECK(
    (status IN ('approved','executed') AND cancelled_by IS NULL AND cancelled_at IS NULL)
    OR (status='cancelled' AND cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL))
);
-- At most one approval in force per draft.
CREATE UNIQUE INDEX IF NOT EXISTS campaign_approvals_active_draft
  ON campaign_approvals(workspace_id,draft_id) WHERE status='approved';
CREATE INDEX IF NOT EXISTS campaign_approvals_list_idx ON campaign_approvals(workspace_id,approved_at DESC,id);
-- When the campaign_start step last failed to start this approval; the step orders such approvals after the ones
-- that never failed, so failing approvals cannot hold back the others.
ALTER TABLE campaign_approvals ADD COLUMN IF NOT EXISTS start_failed_at timestamptz;
-- The campaign_start step reads approvals in force with no failed start first, then by due time: the scheduled
-- time, or the last schedule write (updated_at) of an immediate one.
CREATE INDEX IF NOT EXISTS campaign_approvals_due_idx
  ON campaign_approvals(start_failed_at NULLS FIRST,(coalesce(scheduled_at,updated_at)),id) WHERE status='approved';
-- Append-only audit: one row per version, with the schedule in force after the change.
CREATE TABLE IF NOT EXISTS campaign_approval_events (
  workspace_id uuid NOT NULL,
  approval_id uuid NOT NULL,
  version integer NOT NULL CHECK(version>0),
  kind text NOT NULL CHECK(kind IN ('created','schedule_changed','cancelled')),
  actor_id uuid NOT NULL,
  schedule_kind text NOT NULL CHECK(schedule_kind IN ('immediate','scheduled')),
  scheduled_at timestamptz,
  schedule_time_zone text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,approval_id,version),
  FOREIGN KEY(workspace_id,approval_id) REFERENCES campaign_approvals(workspace_id,id),
  CONSTRAINT campaign_approval_event_schedule CHECK(
    (schedule_kind='immediate' AND scheduled_at IS NULL AND schedule_time_zone IS NULL)
    OR (schedule_kind='scheduled' AND scheduled_at IS NOT NULL AND schedule_time_zone IS NOT NULL))
);
-- One run per executed approval (#36): what was evaluated when the campaign_start step started it. The counts are
-- the preview's nine decimal strings at started_at, which is that evaluation's as_of; they are never recomputed.
CREATE TABLE IF NOT EXISTS campaign_runs (
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  approval_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  draft_version integer NOT NULL CHECK(draft_version>0),
  snapshot_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  start_counts jsonb NOT NULL CHECK(jsonb_typeof(start_counts)='object' AND start_counts ?& ARRAY[
    'original_member_count','remaining_member_count','connection_unavailable','contact_paused','no_dm_identity',
    'opted_out','marketing_consent_required','reply_window_closed','candidate']),
  status text NOT NULL DEFAULT 'running' CHECK(status IN ('running','cancelled','completed')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  cancelled_by uuid,
  cancelled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,id),
  -- Approval IDs are client-supplied and unique only within a workspace.
  CONSTRAINT campaign_runs_approval UNIQUE(workspace_id,approval_id),
  FOREIGN KEY(workspace_id,approval_id) REFERENCES campaign_approvals(workspace_id,id),
  CONSTRAINT campaign_run_cancelled CHECK(
    (status IN ('running','completed') AND cancelled_by IS NULL AND cancelled_at IS NULL)
    OR (status='cancelled' AND cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL))
);
-- One row per candidate member at the start: the comment sender and the DM recipient chosen for it. The start
-- writes only pending rows and a cancel only cancelled ones; the delivery worker (#36, PR 2) owns the others.
CREATE TABLE IF NOT EXISTS campaign_deliveries (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  sender_id text NOT NULL CHECK(length(btrim(sender_id))>0),
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  status text NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','sending','sent','failed','blocked','unknown','cancelled')),
  attempt_id uuid,
  attempt_started_at timestamptz,
  failure_code text CHECK(failure_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  provider_message_id text CHECK(length(btrim(provider_message_id))>0),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,id),
  -- The duplicate key: one row per member of a run.
  CONSTRAINT campaign_deliveries_member UNIQUE(run_id,connection_id,sender_id),
  FOREIGN KEY(workspace_id,run_id) REFERENCES campaign_runs(workspace_id,id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  -- A pending row holds no attempt; a row that reached the provider keeps the attempt that sent it.
  CONSTRAINT campaign_delivery_attempt CHECK(
    (status IN ('pending','cancelled') OR (attempt_id IS NOT NULL AND attempt_started_at IS NOT NULL))
    AND (status<>'pending' OR (attempt_id IS NULL AND attempt_started_at IS NULL))
    AND ((attempt_id IS NULL)=(attempt_started_at IS NULL))),
  CONSTRAINT campaign_delivery_sent CHECK(
    (status='sent')=(provider_message_id IS NOT NULL AND sent_at IS NOT NULL)
    AND (status='sent' OR (provider_message_id IS NULL AND sent_at IS NULL))),
  CONSTRAINT campaign_delivery_failure CHECK(status NOT IN ('failed','blocked') OR failure_code IS NOT NULL)
);
-- Connection and person deletion find a comment sender's or a DM recipient's rows in every run.
CREATE INDEX IF NOT EXISTS campaign_deliveries_sender_idx ON campaign_deliveries(workspace_id,connection_id,sender_id);
CREATE INDEX IF NOT EXISTS campaign_deliveries_recipient_idx
  ON campaign_deliveries(workspace_id,connection_id,recipient_id);
-- The campaign delivery worker (#36, PR 2) claims pending campaign_deliveries rows and sends each as one DM.
-- next_attempt_at: when a pending row may next be claimed; a deferred row stays pending with a later time.
ALTER TABLE campaign_deliveries ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
-- provider_called_at: set immediately before the provider send request, so the hourly campaign budget counts calls.
ALTER TABLE campaign_deliveries ADD COLUMN IF NOT EXISTS provider_called_at timestamptz;
-- The claim and the wake read a connection's due pending rows, oldest first.
CREATE INDEX IF NOT EXISTS campaign_deliveries_due_idx
  ON campaign_deliveries(connection_id,next_attempt_at,created_at,id) WHERE status='pending';
-- The hourly campaign budget counts a connection's provider calls of the last hour.
CREATE INDEX IF NOT EXISTS campaign_deliveries_called_idx
  ON campaign_deliveries(connection_id,provider_called_at) WHERE provider_called_at IS NOT NULL;
-- Carry recent campaign calls across delivery deletion (#60) without retaining recipient data.
ALTER TABLE public.instagram_connections ADD COLUMN IF NOT EXISTS campaign_carried_calls integer NOT NULL DEFAULT 0;
ALTER TABLE public.instagram_connections ADD COLUMN IF NOT EXISTS campaign_carried_until timestamptz;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.instagram_connections'::regclass AND conname='instagram_connections_campaign_carried_calls') THEN
    ALTER TABLE public.instagram_connections ADD CONSTRAINT instagram_connections_campaign_carried_calls
      CHECK(campaign_carried_calls>=0);
  END IF;
END $$;
-- As with private reply carry, the deletion functions already lock the connection and the server roles cannot
-- delete delivery rows directly. This updates only non-key columns and the carry leaves with the connection
-- on whole-workspace deletion. Until the latest carried call expires, all calls in the aggregate count.
CREATE OR REPLACE FUNCTION public.carry_deleted_campaign_calls()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.instagram_connections connection
  SET campaign_carried_calls=CASE WHEN connection.campaign_carried_until>now()
      THEN connection.campaign_carried_calls ELSE 0 END+recent.calls,
    campaign_carried_until=greatest(
      CASE WHEN connection.campaign_carried_until>now() THEN connection.campaign_carried_until END,
      recent.until)
  FROM (
    SELECT deleted_row.connection_id,count(*)::integer AS calls,
      max(deleted_row.provider_called_at)+interval '1 hour' AS until
    FROM deleted_campaign_deliveries deleted_row
    WHERE deleted_row.provider_called_at>now()-interval '1 hour'
    GROUP BY deleted_row.connection_id
  ) recent
  WHERE connection.id=recent.connection_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.carry_deleted_campaign_calls() FROM PUBLIC;
DROP TRIGGER IF EXISTS carry_deleted_campaign_calls ON public.campaign_deliveries;
CREATE TRIGGER carry_deleted_campaign_calls
AFTER DELETE ON public.campaign_deliveries
REFERENCING OLD TABLE AS deleted_campaign_deliveries
FOR EACH STATEMENT EXECUTE FUNCTION public.carry_deleted_campaign_calls();
-- Stale recovery reads the rows still in sending.
CREATE INDEX IF NOT EXISTS campaign_deliveries_sending_idx
  ON campaign_deliveries(attempt_started_at) WHERE status='sending';
-- recovered_at (#274, migration 067): when stale recovery turned a sending row into unknown / worker_interrupted;
-- operations health dates that outcome from it. campaign_deliveries uses updated_at, manual replies the unknown event.
ALTER TABLE private_reply_outbox ADD COLUMN IF NOT EXISTS recovered_at timestamptz;
ALTER TABLE instagram_follow_conversations ADD COLUMN IF NOT EXISTS recovered_at timestamptz;
-- The campaign sweep (#273, migration 067) ends an unreachable pending row as blocked without claiming it, so a
-- blocked row may have no attempt. This covers every blocked row; the worker's blocked rows keep their claim's attempt
-- by code (asserted in its DB tests), not by this CHECK.
ALTER TABLE campaign_deliveries DROP CONSTRAINT IF EXISTS campaign_delivery_attempt;
ALTER TABLE campaign_deliveries ADD CONSTRAINT campaign_delivery_attempt CHECK(
  (status IN ('pending','cancelled','blocked') OR (attempt_id IS NOT NULL AND attempt_started_at IS NOT NULL))
  AND (status<>'pending' OR (attempt_id IS NULL AND attempt_started_at IS NULL))
  AND ((attempt_id IS NULL)=(attempt_started_at IS NULL)));
CREATE TABLE IF NOT EXISTS instagram_segment_snapshot_members (
  snapshot_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  sender_id text NOT NULL CHECK(length(btrim(sender_id))>0),
  PRIMARY KEY(snapshot_id,connection_id,sender_id),
  FOREIGN KEY(snapshot_id,workspace_id) REFERENCES instagram_segment_snapshots(id,workspace_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
-- Connection and person deletion find a comment sender's member rows in every snapshot.
CREATE INDEX IF NOT EXISTS instagram_segment_snapshot_members_contact_idx
  ON instagram_segment_snapshot_members(workspace_id,connection_id,sender_id);
CREATE UNIQUE INDEX IF NOT EXISTS private_reply_outbox_identity_idx
  ON private_reply_outbox(id,connection_id,workspace_id);
CREATE TABLE IF NOT EXISTS instagram_inbox_handoffs (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  sender_id text NOT NULL CHECK(length(btrim(sender_id))>0),
  evidence_reply_id bigint NOT NULL,
  active boolean NOT NULL,
  version integer NOT NULL CHECK(version>0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,connection_id,recipient_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  FOREIGN KEY(workspace_id,connection_id,sender_id) REFERENCES instagram_contact_automation(workspace_id,connection_id,sender_id),
  FOREIGN KEY(evidence_reply_id,connection_id,workspace_id) REFERENCES private_reply_outbox(id,connection_id,workspace_id)
);
CREATE INDEX IF NOT EXISTS instagram_inbox_handoffs_sender_idx
  ON instagram_inbox_handoffs(workspace_id,connection_id,sender_id) WHERE active;
CREATE TABLE IF NOT EXISTS instagram_inbox_handoff_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL,
  sender_id text NOT NULL,
  evidence_reply_id bigint NOT NULL,
  active boolean NOT NULL,
  version integer NOT NULL CHECK(version>0),
  actor_id uuid NOT NULL,
  reason text NOT NULL CHECK(reason IN ('handoff_started','handoff_resumed')),
  manual_paused_before boolean NOT NULL,
  handoff_paused_before boolean NOT NULL,
  handoff_paused_after boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,connection_id,recipient_id,version),
  FOREIGN KEY(workspace_id,connection_id,recipient_id) REFERENCES instagram_inbox_handoffs(workspace_id,connection_id,recipient_id),
  FOREIGN KEY(evidence_reply_id,connection_id,workspace_id) REFERENCES private_reply_outbox(id,connection_id,workspace_id),
  CHECK((active AND reason='handoff_started') OR (NOT active AND reason='handoff_resumed'))
);
CREATE INDEX IF NOT EXISTS inbox_handoff_events_report_period_idx
  ON instagram_inbox_handoff_events(workspace_id,created_at,connection_id);
CREATE TABLE IF NOT EXISTS instagram_manual_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  request_key uuid NOT NULL,
  created_by uuid NOT NULL,
  text text NOT NULL CHECK(length(btrim(text))>0 AND length(text)<=1000),
  handoff_version integer NOT NULL CHECK(handoff_version>0),
  retry_of uuid,
  retry_reason text,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','unknown','cancelled')),
  failure_code text,
  safe_to_retry boolean NOT NULL DEFAULT false,
  attempt_id uuid,
  attempt_started_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  scheduled_at timestamptz,
  schedule_time_zone text,
  schedule_version integer NOT NULL DEFAULT 1 CHECK(schedule_version>0),
  provider_message_id text,
  sent_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(workspace_id,connection_id,recipient_id,request_key),
  UNIQUE(workspace_id,connection_id,recipient_id,id),
  UNIQUE(retry_of),
  FOREIGN KEY(workspace_id,connection_id,recipient_id) REFERENCES instagram_inbox_handoffs(workspace_id,connection_id,recipient_id),
  FOREIGN KEY(workspace_id,connection_id,recipient_id,retry_of) REFERENCES instagram_manual_replies(workspace_id,connection_id,recipient_id,id),
  CHECK((retry_of IS NULL AND retry_reason IS NULL) OR (retry_of IS NOT NULL AND length(btrim(retry_reason)) BETWEEN 1 AND 500)),
  CHECK(NOT safe_to_retry OR status='failed'),
  CHECK(resolved_at IS NULL OR status='unknown'),
  CONSTRAINT instagram_manual_replies_schedule_pair CHECK((scheduled_at IS NULL)=(schedule_time_zone IS NULL)),
  CONSTRAINT instagram_manual_replies_cancelled_schedule CHECK(status<>'cancelled' OR scheduled_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS instagram_manual_replies_sending_idx ON instagram_manual_replies(workspace_id,connection_id,recipient_id) WHERE status='sending';
CREATE INDEX IF NOT EXISTS instagram_manual_replies_order_idx ON instagram_manual_replies(connection_id,recipient_id,created_at,id);
CREATE INDEX IF NOT EXISTS instagram_manual_replies_due_idx ON instagram_manual_replies(connection_id,next_attempt_at) WHERE status='pending';
CREATE INDEX IF NOT EXISTS instagram_manual_replies_report_period_idx ON instagram_manual_replies(workspace_id,created_at,connection_id);
CREATE TABLE IF NOT EXISTS instagram_manual_reply_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL,
  reply_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('queued','retry_requested','sending','sent','failed','deferred','unknown','no_retry','rescheduled','cancelled')),
  attempt_id uuid,
  actor_id uuid,
  request_key uuid,
  request_fingerprint text CHECK(request_fingerprint ~ '^[a-f0-9]{64}$'),
  scheduled_at timestamptz,
  schedule_version integer CHECK(schedule_version>0),
  reason text CHECK(reason IS NULL OR length(reason)<=500),
  failure_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(workspace_id,connection_id,recipient_id,request_key),
  FOREIGN KEY(workspace_id,connection_id,recipient_id,reply_id) REFERENCES instagram_manual_replies(workspace_id,connection_id,recipient_id,id),
  CHECK((kind IN ('queued','retry_requested','no_retry','rescheduled','cancelled') AND actor_id IS NOT NULL) OR (kind NOT IN ('queued','retry_requested','no_retry','rescheduled','cancelled') AND actor_id IS NULL))
);
CREATE INDEX IF NOT EXISTS instagram_manual_reply_events_reply_idx ON instagram_manual_reply_events(reply_id,created_at,id);
-- Triage state of one DM conversation (#22), keyed like the inbox and handoffs. A conversation without
-- a row is open and unassigned at version 0. Status and assignee never change the handoff or the
-- automation pause. assignee_user_id has no foreign key: membership is checked in code, and removing a
-- member unassigns their conversations in the same transaction. updated_by is NULL after an automatic change.
CREATE TABLE IF NOT EXISTS instagram_inbox_conversations (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
  assignee_user_id uuid,
  version integer NOT NULL DEFAULT 0 CHECK(version>=0),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,connection_id,recipient_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS instagram_inbox_conversations_assignee_idx
  ON instagram_inbox_conversations(workspace_id,assignee_user_id) WHERE assignee_user_id IS NOT NULL;
-- Append-only audit of every state change: one row per version. reason is manual (actor is the member),
-- auto_reopen (a new DM reopened a closed conversation; no actor) or member_removed (the owner who
-- removed the assignee is the actor).
CREATE TABLE IF NOT EXISTS instagram_inbox_conversation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL,
  version integer NOT NULL CHECK(version>0),
  reason text NOT NULL CHECK(reason IN ('manual','auto_reopen','member_removed')),
  from_status text NOT NULL CHECK(from_status IN ('open','closed')),
  to_status text NOT NULL CHECK(to_status IN ('open','closed')),
  from_assignee uuid,
  to_assignee uuid,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(workspace_id,connection_id,recipient_id,version),
  FOREIGN KEY(workspace_id,connection_id,recipient_id) REFERENCES instagram_inbox_conversations(workspace_id,connection_id,recipient_id),
  CHECK(from_status<>to_status OR from_assignee IS DISTINCT FROM to_assignee),
  CHECK((reason='auto_reopen') = (actor_id IS NULL)),
  CHECK(reason<>'auto_reopen' OR (from_status='closed' AND to_status='open' AND from_assignee IS NOT DISTINCT FROM to_assignee)),
  CHECK(reason<>'member_removed' OR (from_status=to_status AND from_assignee IS NOT NULL AND to_assignee IS NULL))
);
-- Per-member read position of one DM conversation (#23): the highest inbox message ID the member marked
-- read. It only moves forward. last_read_message_id has no foreign key (the API checks it belongs to the
-- conversation when it is written), and user_id has none either: every read and write goes through the
-- membership check, and a removed member's rows stay until a deletion function removes them.
CREATE TABLE IF NOT EXISTS instagram_inbox_read_state (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  user_id uuid NOT NULL,
  last_read_message_id bigint NOT NULL CHECK(last_read_message_id>0),
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,connection_id,recipient_id,user_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
-- Inbox conversation labels and internal notes (#23-B). Labels are workspace-defined and only archived, never
-- deleted by the API; an active name is unique per workspace ignoring case. A conversation (connection and DM
-- recipient) holds its label set as one array row with a version, because server roles have no DELETE, and every
-- change of the set writes one append-only event. Notes are append-only text for members: they are never sent,
-- never read by a flow, a webhook or the DM search. Only the deletion functions remove any of these rows.
CREATE TABLE IF NOT EXISTS instagram_inbox_labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 30),
  archived boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,workspace_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS instagram_inbox_labels_active_name_idx
  ON instagram_inbox_labels(workspace_id,lower(name)) WHERE NOT archived;
-- True when a label set has no NULL and no repeated label.
CREATE OR REPLACE FUNCTION public.inbox_label_ids_valid(ids uuid[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT array_position(ids,NULL) IS NULL AND (SELECT count(*)=count(DISTINCT id) FROM unnest(ids) AS id) $$;
CREATE TABLE IF NOT EXISTS instagram_inbox_conversation_labels (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  label_ids uuid[] NOT NULL DEFAULT '{}' CHECK(cardinality(label_ids)<=10 AND public.inbox_label_ids_valid(label_ids)),
  version integer NOT NULL DEFAULT 0 CHECK(version>=0),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,connection_id,recipient_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
-- Workspace reply snippets for the manual inbox composer. Archive instead of deleting.
CREATE TABLE IF NOT EXISTS workspace_reply_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
  body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 1000),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  archived boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_reply_templates_active_name_idx
  ON workspace_reply_templates(workspace_id,lower(name)) WHERE NOT archived;

-- Keyword auto-labeling rules (#132). A rule belongs to the workspace (no connection scope) and adds one of the
-- workspace's labels to an inbox conversation when a newly stored text DM matches its keywords. Rules are only
-- archived, never deleted by the API; only delete_workspace_data removes them.
-- True when a keyword list has no NULL and every keyword is 1 to 100 characters after trimming.
CREATE OR REPLACE FUNCTION public.inbox_label_rule_keywords_valid(keywords text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT array_position(keywords,NULL) IS NULL
  AND NOT EXISTS(SELECT 1 FROM unnest(keywords) AS keyword WHERE char_length(btrim(keyword)) NOT BETWEEN 1 AND 100) $$;
CREATE TABLE IF NOT EXISTS instagram_inbox_label_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  label_id uuid NOT NULL,
  match_mode text NOT NULL CHECK(match_mode IN ('contains','exact')),
  keywords text[] NOT NULL CHECK(cardinality(keywords) BETWEEN 1 AND 20 AND public.inbox_label_rule_keywords_valid(keywords)),
  excluded_keywords text[] NOT NULL DEFAULT '{}'
    CHECK(cardinality(excluded_keywords)<=20 AND public.inbox_label_rule_keywords_valid(excluded_keywords)),
  archived boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,workspace_id),
  FOREIGN KEY(label_id,workspace_id) REFERENCES instagram_inbox_labels(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS instagram_inbox_label_rules_active_idx
  ON instagram_inbox_label_rules(workspace_id,created_at,id) WHERE NOT archived;
-- Append-only audit of the label set: one row per version with the labels added and removed, and either the member
-- (actor_id) or, for a change made by a keyword rule, the rule (rule_id).
CREATE TABLE IF NOT EXISTS instagram_inbox_label_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL,
  version integer NOT NULL CHECK(version>0),
  added uuid[] NOT NULL CHECK(public.inbox_label_ids_valid(added)),
  removed uuid[] NOT NULL CHECK(public.inbox_label_ids_valid(removed)),
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  rule_id uuid,
  UNIQUE(workspace_id,connection_id,recipient_id,version),
  FOREIGN KEY(workspace_id,connection_id,recipient_id)
    REFERENCES instagram_inbox_conversation_labels(workspace_id,connection_id,recipient_id),
  CHECK(cardinality(added)+cardinality(removed)>0 AND NOT added && removed)
);
-- A database created before #132 gets the rule column here; both constraints are added by name, so a replay
-- finds them.
ALTER TABLE instagram_inbox_label_events ADD COLUMN IF NOT EXISTS rule_id uuid;
ALTER TABLE instagram_inbox_label_events ALTER COLUMN actor_id DROP NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_inbox_label_events'::regclass AND conname='instagram_inbox_label_events_rule') THEN
    ALTER TABLE instagram_inbox_label_events ADD CONSTRAINT instagram_inbox_label_events_rule
      FOREIGN KEY(rule_id,workspace_id) REFERENCES instagram_inbox_label_rules(id,workspace_id);
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_inbox_label_events'::regclass AND conname='instagram_inbox_label_events_source') THEN
    ALTER TABLE instagram_inbox_label_events ADD CONSTRAINT instagram_inbox_label_events_source
      CHECK((actor_id IS NULL)<>(rule_id IS NULL));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS instagram_inbox_label_events_rule_idx
  ON instagram_inbox_label_events(rule_id) WHERE rule_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS instagram_inbox_notes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  author_id uuid NOT NULL,
  body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS instagram_inbox_notes_conversation_idx
  ON instagram_inbox_notes(workspace_id,connection_id,recipient_id,id);
-- Inbox reminders (#23-C): a member's private reminder on an inbox conversation, shown only in the app (nothing is
-- sent). A reminder is due while pending and due_at has passed, computed when read. Status changes are UPDATEs,
-- because server roles have no DELETE; each change writes one append-only event. Closing the conversation and
-- removing the member cancel pending reminders without an actor. Only the deletion functions remove these rows.
CREATE TABLE IF NOT EXISTS instagram_inbox_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  creator_id uuid NOT NULL,
  due_at timestamptz NOT NULL,
  note text CHECK(note IS NULL OR length(btrim(note)) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','done','cancelled')),
  cancel_reason text CHECK(cancel_reason IN ('manual','conversation_closed','member_removed')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  CHECK((status='cancelled')=(cancel_reason IS NOT NULL))
);
-- At most one pending reminder per member and conversation; the inbox list joins on it for one row per conversation.
CREATE UNIQUE INDEX IF NOT EXISTS instagram_inbox_reminders_pending_idx
  ON instagram_inbox_reminders(workspace_id,connection_id,recipient_id,creator_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS instagram_inbox_reminders_creator_due_idx
  ON instagram_inbox_reminders(workspace_id,creator_id,due_at) WHERE status='pending';
-- Append-only audit: one row per version with the resulting due time and note. A cancellation by closing the
-- conversation or removing the member has no actor; every other change names the member.
CREATE TABLE IF NOT EXISTS instagram_inbox_reminder_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reminder_id uuid NOT NULL REFERENCES instagram_inbox_reminders(id),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL,
  version integer NOT NULL CHECK(version>0),
  kind text NOT NULL CHECK(kind IN ('created','changed','completed','cancelled')),
  reason text CHECK(reason IN ('manual','conversation_closed','member_removed')),
  due_at timestamptz NOT NULL,
  note text,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(reminder_id,version),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  CHECK((kind='cancelled')=(reason IS NOT NULL)),
  CHECK((actor_id IS NULL)=(reason IS NOT NULL AND reason<>'manual'))
);
CREATE TABLE IF NOT EXISTS flows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 80),
  draft jsonb NOT NULL CHECK(jsonb_typeof(draft)='object'),
  draft_revision integer NOT NULL DEFAULT 0 CHECK(draft_revision>=0),
  published_version_id uuid,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,workspace_id),
  CHECK(NOT archived OR published_version_id IS NULL)
);
CREATE TABLE IF NOT EXISTS flow_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  flow_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  version_no integer NOT NULL CHECK(version_no>0),
  draft_revision integer NOT NULL CHECK(draft_revision>=0),
  definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'),
  trigger_connection_id uuid NOT NULL,
  trigger_media_id text NOT NULL CHECK(trigger_media_id ~ '^[0-9]{1,40}$'),
  field_ids uuid[] NOT NULL DEFAULT '{}' CHECK(array_position(field_ids,NULL) IS NULL),
  published_by uuid NOT NULL,
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(flow_id,version_no),
  UNIQUE(flow_id,draft_revision),
  UNIQUE(id,flow_id),
  FOREIGN KEY(flow_id,workspace_id) REFERENCES flows(id,workspace_id),
  FOREIGN KEY(trigger_connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS flow_versions_trigger_idx ON flow_versions(trigger_connection_id,trigger_media_id);
CREATE INDEX IF NOT EXISTS flow_versions_field_ids_idx ON flow_versions USING gin(field_ids);
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flows'::regclass AND conname='flows_published_version') THEN
    ALTER TABLE flows ADD CONSTRAINT flows_published_version FOREIGN KEY(published_version_id,id) REFERENCES flow_versions(id,flow_id);
  END IF;
END $$;
-- A flow runs only while its switch is on; publishing alone never sends.
ALTER TABLE flows ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT false;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flows'::regclass AND conname='flows_enabled_published') THEN
    ALTER TABLE flows ADD CONSTRAINT flows_enabled_published CHECK(NOT enabled OR (published_version_id IS NOT NULL AND NOT archived));
  END IF;
END $$;
-- One run per flow and comment event, pinned to the version that was published when it started.
CREATE TABLE IF NOT EXISTS flow_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  flow_id uuid NOT NULL,
  flow_version_id uuid NOT NULL,
  event_id bigint NOT NULL,
  status text NOT NULL CHECK(status IN ('delivering','ended','skipped','failed')),
  failure_code text CHECK(failure_code IS NULL OR failure_code ~ '^[a-z_]{1,40}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK((status IN ('skipped','failed')) = (failure_code IS NOT NULL)),
  UNIQUE(flow_id,event_id),
  UNIQUE(id,connection_id,workspace_id),
  FOREIGN KEY(flow_id,workspace_id) REFERENCES flows(id,workspace_id),
  FOREIGN KEY(flow_version_id,flow_id) REFERENCES flow_versions(id,flow_id),
  FOREIGN KEY(event_id,connection_id,workspace_id) REFERENCES instagram_comment_events(id,connection_id,workspace_id)
);
CREATE INDEX IF NOT EXISTS flow_runs_history_idx ON flow_runs(flow_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS flow_runs_connection_idx ON flow_runs(workspace_id,connection_id);
CREATE INDEX IF NOT EXISTS flow_runs_report_period_idx ON flow_runs(workspace_id,created_at,connection_id,flow_id);
-- A run can stop at a delay node (#32) and resume later. resume_at is stored as timestamptz (UTC)
-- and resume_node_id names the delay it stopped at; both are set exactly while the run is waiting.
-- A run whose flow or connection is off when it comes due ends as cancelled with a failure code.
ALTER TABLE flow_runs ADD COLUMN IF NOT EXISTS resume_at timestamptz;
ALTER TABLE flow_runs ADD COLUMN IF NOT EXISTS resume_node_id text
  CHECK(resume_node_id IS NULL OR resume_node_id ~ '^[A-Za-z0-9_-]{1,40}$');
DO $$
DECLARE
  old_check text;
BEGIN
  -- The status checks from migration 021 are unnamed, so they are found by what they check.
  FOR old_check IN
    SELECT conname FROM pg_constraint
    WHERE conrelid='flow_runs'::regclass AND contype='c' AND conname<>'flow_runs_state'
      AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE flow_runs DROP CONSTRAINT %I', old_check);
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_runs'::regclass AND conname='flow_runs_state') THEN
    ALTER TABLE flow_runs ADD CONSTRAINT flow_runs_state CHECK(
      status IN ('delivering','ended','skipped','failed','waiting','cancelled')
      AND (status IN ('skipped','failed','cancelled')) = (failure_code IS NOT NULL)
      AND (status='waiting') = (resume_at IS NOT NULL)
      AND (status='waiting') = (resume_node_id IS NOT NULL)
    );
  END IF;
END $$;
-- The scheduled resume reads due runs oldest first.
CREATE INDEX IF NOT EXISTS flow_runs_due_idx ON flow_runs(resume_at, id) WHERE status='waiting';
-- A run whose private reply is followed by a wait_for_reply node (#32) waits for the recipient's
-- answer as awaiting_reply. resume_node_id names the wait and resume_at stays NULL, because the wait
-- counts from when the reply is sent (private_reply_outbox.sent_at) plus the pinned version's timeout.
-- The constraint keeps the name flow_runs_state, so migration 025 replayed later leaves it alone.
DO $$ BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM pg_constraint WHERE conrelid='flow_runs'::regclass AND conname='flow_runs_state'
      AND pg_get_constraintdef(oid) LIKE '%awaiting_reply%'
  ) THEN
    ALTER TABLE flow_runs DROP CONSTRAINT IF EXISTS flow_runs_state;
    ALTER TABLE flow_runs ADD CONSTRAINT flow_runs_state CHECK(
      status IN ('delivering','ended','skipped','failed','waiting','cancelled','awaiting_reply')
      AND (status IN ('skipped','failed','cancelled')) = (failure_code IS NOT NULL)
      AND (status='waiting') = (resume_at IS NOT NULL)
      AND (status IN ('waiting','awaiting_reply')) = (resume_node_id IS NOT NULL)
    );
  END IF;
END $$;
-- The scheduled timeout scan and the reply lookup read only runs awaiting a reply.
CREATE INDEX IF NOT EXISTS flow_runs_awaiting_reply_idx ON flow_runs(connection_id, id) WHERE status='awaiting_reply';
-- The provider ID of the DM that ended a reply wait, so a redelivered message is found here and
-- advances no other run waiting on the same person.
ALTER TABLE flow_runs ADD COLUMN IF NOT EXISTS reply_message_id text;
CREATE INDEX IF NOT EXISTS flow_runs_reply_message_idx ON flow_runs(connection_id, reply_message_id)
  WHERE reply_message_id IS NOT NULL;
-- Append-only record of the path a run took: node, type and the port or result it produced.
CREATE TABLE IF NOT EXISTS flow_step_runs (
  run_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  seq smallint NOT NULL CHECK(seq BETWEEN 0 AND 100),
  node_id text NOT NULL CHECK(node_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  node_type text NOT NULL CHECK(node_type ~ '^[A-Za-z0-9_-]{1,40}$'),
  outcome text NOT NULL CHECK(outcome ~ '^[a-z_]{1,40}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(run_id,seq),
  FOREIGN KEY(run_id,connection_id,workspace_id) REFERENCES flow_runs(id,connection_id,workspace_id)
);
-- A queued reply comes from exactly one source: a legacy comment rule or a flow run.
ALTER TABLE private_reply_outbox ALTER COLUMN rule_id DROP NOT NULL;
ALTER TABLE private_reply_outbox ADD COLUMN IF NOT EXISTS flow_run_id uuid;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='private_reply_outbox'::regclass AND conname='private_reply_outbox_flow_run') THEN
    ALTER TABLE private_reply_outbox ADD CONSTRAINT private_reply_outbox_flow_run
      FOREIGN KEY(flow_run_id,connection_id,workspace_id) REFERENCES flow_runs(id,connection_id,workspace_id);
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='private_reply_outbox'::regclass AND conname='private_reply_outbox_source') THEN
    ALTER TABLE private_reply_outbox ADD CONSTRAINT private_reply_outbox_source
      CHECK((rule_id IS NULL) <> (flow_run_id IS NULL) AND (flow_run_id IS NULL OR follow_config IS NULL));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS private_reply_outbox_flow_run_idx ON private_reply_outbox(flow_run_id) WHERE flow_run_id IS NOT NULL;
-- The per-account private reply budget (#60): set immediately before the provider send request, overwritten by a
-- later attempt and never cleared. The claim and the wake count a connection's rows from the last hour.
ALTER TABLE private_reply_outbox ADD COLUMN IF NOT EXISTS provider_called_at timestamptz;
CREATE INDEX IF NOT EXISTS private_reply_outbox_provider_called_idx
  ON private_reply_outbox(connection_id, provider_called_at) WHERE provider_called_at IS NOT NULL;
-- Deleting rows with a call in the last hour carries their number on the connection (#189), so a data deletion
-- and an OAuth reconnect of the same row do not reset the budget. Server roles have no DELETE on this table, so
-- this runs only inside the administrator deletion functions. It is SECURITY INVOKER: in delete_connection_data
-- (SECURITY DEFINER) it runs as that function's administrator owner, and in delete_person_data and
-- delete_workspace_data as the calling administrator. Each of them already holds the connection rows it deletes
-- from (delete_connection_data and delete_workspace_data FOR UPDATE, delete_person_data FOR NO KEY UPDATE), and
-- this UPDATE changes only non-key columns, so it takes no lock those functions do not hold. delete_workspace_data
-- deletes the outbox before the connections, so a carry it writes is deleted with its connection. A carry still in
-- force keeps its calls and is extended to the latest deleted call's hour; an expired one is replaced. Every
-- carried call counts until that time, so an older call can be held back slightly too long but never counts too
-- little. TRUNCATE does not fire this.
CREATE OR REPLACE FUNCTION public.carry_deleted_private_reply_calls()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.instagram_connections connection
  SET private_reply_carried_calls=CASE WHEN connection.private_reply_carried_until>now()
      THEN connection.private_reply_carried_calls ELSE 0 END+recent.calls,
    private_reply_carried_until=greatest(
      CASE WHEN connection.private_reply_carried_until>now() THEN connection.private_reply_carried_until END,
      recent.until)
  FROM (
    SELECT deleted_row.connection_id,count(*)::integer AS calls,
      max(deleted_row.provider_called_at)+interval '1 hour' AS until
    FROM deleted_replies deleted_row
    WHERE deleted_row.provider_called_at>now()-interval '1 hour'
    GROUP BY deleted_row.connection_id
  ) recent
  WHERE connection.id=recent.connection_id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS carry_deleted_private_reply_calls ON public.private_reply_outbox;
CREATE TRIGGER carry_deleted_private_reply_calls
AFTER DELETE ON public.private_reply_outbox
REFERENCING OLD TABLE AS deleted_replies
FOR EACH STATEMENT EXECUTE FUNCTION public.carry_deleted_private_reply_calls();
-- DM start triggers (#33). A published version is keyed by its trigger type: a comment flow keeps its
-- (connection, media) key, and a DM keyword or default-reply flow has a connection and no media.
ALTER TABLE flow_versions ADD COLUMN IF NOT EXISTS trigger_type text NOT NULL DEFAULT 'instagram_comment';
ALTER TABLE flow_versions ALTER COLUMN trigger_media_id DROP NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_versions'::regclass AND conname='flow_versions_trigger_key') THEN
    ALTER TABLE flow_versions ADD CONSTRAINT flow_versions_trigger_key CHECK(
      trigger_type IN ('instagram_comment','instagram_dm_keyword','instagram_dm_default')
      AND (trigger_type='instagram_comment') = (trigger_media_id IS NOT NULL));
  END IF;
END $$;
-- One row per inbound text DM that started a published DM trigger flow. It holds identifiers, the DM time and
-- the matched flow and version, never the DM text. sender_id is the messaging sender ID (a DM recipient); it is
-- not linked to a comment sender. A DM that a precedence rule blocks writes no row. A DM over a start limit (#400)
-- writes its row with skip_code and starts no run; the limits count only rows with a NULL skip_code.
CREATE TABLE IF NOT EXISTS instagram_dm_start_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  message_id text NOT NULL CHECK(length(message_id) BETWEEN 1 AND 512),
  sender_id text NOT NULL CHECK(sender_id ~ '^[0-9]{1,40}$'),
  flow_id uuid NOT NULL,
  flow_version_id uuid NOT NULL,
  trigger_type text NOT NULL CHECK(trigger_type IN ('instagram_dm_keyword','instagram_dm_default')),
  message_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(connection_id,message_id),
  UNIQUE(id,connection_id,workspace_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  FOREIGN KEY(flow_id,workspace_id) REFERENCES flows(id,workspace_id),
  FOREIGN KEY(flow_version_id,flow_id) REFERENCES flow_versions(id,flow_id)
);
CREATE INDEX IF NOT EXISTS instagram_dm_start_events_sender_idx
  ON instagram_dm_start_events(workspace_id,connection_id,sender_id);
-- Start limits (#400, migration 075): the sender cooldown and the connection hourly limit count started rows
-- (dmStartSkipCodeSql in src/instagram/send-quota.ts), and operations health counts skipped rows by code.
ALTER TABLE instagram_dm_start_events ADD COLUMN IF NOT EXISTS skip_code text;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='instagram_dm_start_events'::regclass AND conname='instagram_dm_start_events_skip_code_check') THEN
    ALTER TABLE instagram_dm_start_events ADD CONSTRAINT instagram_dm_start_events_skip_code_check
      CHECK(skip_code IN ('sender_cooldown','connection_hourly_limit'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS instagram_dm_start_events_started_sender_idx
  ON instagram_dm_start_events(connection_id,sender_id,created_at) WHERE skip_code IS NULL;
CREATE INDEX IF NOT EXISTS instagram_dm_start_events_started_idx
  ON instagram_dm_start_events(connection_id,created_at) WHERE skip_code IS NULL;
CREATE INDEX IF NOT EXISTS instagram_dm_start_events_skipped_idx
  ON instagram_dm_start_events(connection_id,created_at) WHERE skip_code IS NOT NULL;
-- A run starts from exactly one source: a comment event or a DM start event, with one run per flow and source.
ALTER TABLE flow_runs ALTER COLUMN event_id DROP NOT NULL;
ALTER TABLE flow_runs ADD COLUMN IF NOT EXISTS dm_start_event_id uuid;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_runs'::regclass AND conname='flow_runs_dm_start_event') THEN
    ALTER TABLE flow_runs ADD CONSTRAINT flow_runs_dm_start_event
      FOREIGN KEY(dm_start_event_id,connection_id,workspace_id) REFERENCES instagram_dm_start_events(id,connection_id,workspace_id);
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_runs'::regclass AND conname='flow_runs_source') THEN
    ALTER TABLE flow_runs ADD CONSTRAINT flow_runs_source CHECK((event_id IS NULL) <> (dm_start_event_id IS NULL));
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_runs'::regclass AND conname='flow_runs_dm_start_unique') THEN
    ALTER TABLE flow_runs ADD CONSTRAINT flow_runs_dm_start_unique UNIQUE(flow_id,dm_start_event_id);
  END IF;
END $$;
-- The first message of a run that a DM started, addressed to the messaging sender ID. It is never written to
-- private_reply_outbox. Migration 068 created it with the status pending only; migration 069 (#291, below) adds
-- the delivery columns and the other statuses.
CREATE TABLE IF NOT EXISTS flow_dm_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  flow_run_id uuid NOT NULL UNIQUE,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  message_text text NOT NULL CHECK(length(message_text) BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  FOREIGN KEY(flow_run_id,connection_id,workspace_id) REFERENCES flow_runs(id,connection_id,workspace_id)
);
CREATE INDEX IF NOT EXISTS flow_dm_deliveries_recipient_idx
  ON flow_dm_deliveries(workspace_id,connection_id,recipient_id);
-- DM flow delivery (#291): the Cloudflare queue consumer claims a pending row and sends it as one DM to the
-- messaging sender ID within 24 hours of that sender's latest inbound DM. The Node worker never reads these rows.
-- next_attempt_at: when a pending row may next be claimed; a deferred row stays pending with a later time.
-- rate_limit_retries: the rate-limited retries already spent, as in private_reply_outbox.
-- provider_called_at: set immediately before the provider send request. No hourly budget reads it.
-- updated_at: the last state change; operations health dates a row that stale recovery made unknown by it.
ALTER TABLE flow_dm_deliveries ADD COLUMN IF NOT EXISTS attempt_id uuid;
ALTER TABLE flow_dm_deliveries ADD COLUMN IF NOT EXISTS attempt_started_at timestamptz;
ALTER TABLE flow_dm_deliveries ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE flow_dm_deliveries ADD COLUMN IF NOT EXISTS rate_limit_retries integer NOT NULL DEFAULT 0
  CHECK(rate_limit_retries>=0);
ALTER TABLE flow_dm_deliveries ADD COLUMN IF NOT EXISTS failure_code text
  CHECK(failure_code ~ '^[a-z][a-z0-9_]{0,63}$');
ALTER TABLE flow_dm_deliveries ADD COLUMN IF NOT EXISTS provider_called_at timestamptz;
ALTER TABLE flow_dm_deliveries ADD COLUMN IF NOT EXISTS provider_message_id text
  CHECK(length(btrim(provider_message_id))>0);
ALTER TABLE flow_dm_deliveries ADD COLUMN IF NOT EXISTS sent_at timestamptz;
ALTER TABLE flow_dm_deliveries ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
-- Migration 068's unnamed status CHECK allowed pending only; every stored row is pending and stays valid.
ALTER TABLE flow_dm_deliveries DROP CONSTRAINT IF EXISTS flow_dm_deliveries_status_check;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_dm_deliveries'::regclass AND conname='flow_dm_delivery_status') THEN
    ALTER TABLE flow_dm_deliveries ADD CONSTRAINT flow_dm_delivery_status
      CHECK(status IN ('pending','sending','sent','failed','blocked','unknown'));
  END IF;
  -- A pending row holds no attempt; every other row was claimed and keeps the attempt that last held it.
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_dm_deliveries'::regclass AND conname='flow_dm_delivery_attempt') THEN
    ALTER TABLE flow_dm_deliveries ADD CONSTRAINT flow_dm_delivery_attempt CHECK(
      (status='pending' OR (attempt_id IS NOT NULL AND attempt_started_at IS NOT NULL))
      AND (status<>'pending' OR (attempt_id IS NULL AND attempt_started_at IS NULL)));
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_dm_deliveries'::regclass AND conname='flow_dm_delivery_sent') THEN
    ALTER TABLE flow_dm_deliveries ADD CONSTRAINT flow_dm_delivery_sent CHECK(
      (status='sent')=(provider_message_id IS NOT NULL AND sent_at IS NOT NULL)
      AND (status='sent' OR (provider_message_id IS NULL AND sent_at IS NULL)));
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_dm_deliveries'::regclass AND conname='flow_dm_delivery_failure') THEN
    ALTER TABLE flow_dm_deliveries ADD CONSTRAINT flow_dm_delivery_failure
      CHECK(status NOT IN ('failed','blocked') OR failure_code IS NOT NULL);
  END IF;
END $$;
-- The claim and the wake read a connection's due pending rows, oldest first.
CREATE INDEX IF NOT EXISTS flow_dm_deliveries_due_idx
  ON flow_dm_deliveries(connection_id,next_attempt_at,created_at,id) WHERE status='pending';
-- Stale recovery reads the rows still in sending.
CREATE INDEX IF NOT EXISTS flow_dm_deliveries_sending_idx
  ON flow_dm_deliveries(attempt_started_at) WHERE status='sending';
-- The automation pause of one messaging sender ID (#291). A DM sender is an identity of its own, never linked to a
-- comment sender, so instagram_contact_automation (keyed by the comment sender) does not apply to it. The DM flow
-- delivery claim skips a paused recipient's rows and its final guard rechecks the pause. No API route or screen
-- sets it yet; the inbox work adds them. Deletion removes it by the dm_recipient identity.
CREATE TABLE IF NOT EXISTS instagram_dm_automation (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  paused boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,connection_id,recipient_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
-- Reads of messages the service sent (#312), from the messaging_seen webhook field (Instagram Login only). A row is
-- stored only for an active connection whose account received the event and only when read.mid is a
-- provider_message_id that one of the send tables stored for that connection. recipient_id is the reader's messaging
-- sender ID, the DM recipient of the send tables; read_at is Meta's event time, and the first stored one stays.
-- Server roles never delete rows; the deletion functions do (person deletion by the dm_recipient identity).
CREATE TABLE IF NOT EXISTS instagram_message_reads (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  message_id text NOT NULL CHECK(length(btrim(message_id))>0 AND length(message_id)<=512),
  read_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(connection_id,message_id,recipient_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
-- One row per (connection, messaging sender ID): the latest inbound text DM time (#300). Ingestion upserts it for every
-- active connection of the receiving account, whether or not inbox storage is on, and keeps the later time. The time
-- is capped at the moment it was stored, because ingestion accepts a DM dated up to 60 s ahead. It holds no DM text,
-- attachment or postback; the DM flow 24-hour window reads it. Server roles never delete rows; the deletion
-- functions do (person deletion by the dm_recipient identity).
CREATE TABLE IF NOT EXISTS instagram_dm_last_inbound (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  last_message_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(connection_id,recipient_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
-- One row per (connection, messaging sender ID): the username that the Instagram User Profile API returned for the
-- sender (#395 stage 2). The inbox list claims a due row by moving next_fetch_at a few minutes ahead and writing a new
-- claim_id, calls the API, and then stores the answer only on the row that still carries that claim_id, so a late
-- answer cannot overwrite a row that a deletion removed and a later claim created again. A success stores the username, fetched_at and next_fetch_at 7 days ahead, and clears
-- failure_code. A failure stores a fixed failure_code and next_fetch_at 1 day ahead; it keeps the username and
-- fetched_at of an earlier success, so a failed refresh does not hide a known username. The username is a display hint
-- only: it does not merge comment and DM IDs and is not evidence of messaging consent or delivery eligibility. The
-- name and the profile picture are not stored. Server roles never delete rows; the deletion functions do (person
-- deletion by the dm_recipient identity).
CREATE TABLE IF NOT EXISTS instagram_dm_profiles (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  username text CHECK(username IS NULL OR username ~ '^[A-Za-z0-9._]{1,30}$'),
  fetched_at timestamptz,
  failure_code text CHECK(failure_code IN ('graph_error','invalid_profile','profile_unavailable','token_rejected')),
  next_fetch_at timestamptz NOT NULL,
  claim_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(connection_id,recipient_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
-- Every read event looks its read.mid up among one connection's sent messages in each send table.
CREATE INDEX IF NOT EXISTS private_reply_outbox_provider_message_idx
  ON private_reply_outbox(connection_id,provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS instagram_follow_conversations_provider_message_idx
  ON instagram_follow_conversations(connection_id,provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS instagram_manual_replies_provider_message_idx
  ON instagram_manual_replies(connection_id,provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS flow_dm_deliveries_provider_message_idx
  ON flow_dm_deliveries(connection_id,provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS campaign_deliveries_provider_message_idx
  ON campaign_deliveries(connection_id,provider_message_id) WHERE provider_message_id IS NOT NULL;
-- Outbound webhooks (#47). An endpoint is an HTTPS address that an administrator registered; a flow's
-- webhook node queues one signed delivery to it. Server roles never delete these rows; the deletion
-- functions do. The limit of active endpoints per workspace is enforced in code under the workspace lock.
CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
  url text NOT NULL CHECK(url ~ '^https://' AND length(url)<=2048),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS webhook_endpoints_workspace_idx ON webhook_endpoints(workspace_id);
-- Signing keys of an endpoint. The key ID goes into the signature header. The secret is sealed with
-- TOKEN_ENCRYPTION_KEY, bound to its workspace, endpoint and key, and removed when the key is retired.
-- The slot index allows at most two keys that are not retired per endpoint: the rotation window.
CREATE TABLE IF NOT EXISTS webhook_signing_keys (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  endpoint_id uuid NOT NULL,
  slot smallint NOT NULL CHECK(slot IN (1,2)),
  secret_encrypted text CHECK(length(secret_encrypted) BETWEEN 1 AND 1024),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  retired_at timestamptz,
  CHECK((retired_at IS NULL) = (secret_encrypted IS NOT NULL)),
  FOREIGN KEY(endpoint_id,workspace_id) REFERENCES webhook_endpoints(id,workspace_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS webhook_signing_keys_valid_idx
  ON webhook_signing_keys(endpoint_id,slot) WHERE retired_at IS NULL;
CREATE INDEX IF NOT EXISTS webhook_signing_keys_endpoint_idx ON webhook_signing_keys(endpoint_id,created_at);
-- One delivery per flow run and webhook node. event_id is the identifier the receiver deduplicates by and
-- stays the same across retries and a manual redelivery. sender_id is the comment sender, stored only so
-- person deletion finds the row; it is never sent. payload is the request body and is removed once the
-- delivery is sent. attempt_count counts finished attempts, including one interrupted while sending.
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  event_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  endpoint_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  flow_id uuid NOT NULL,
  flow_run_id uuid NOT NULL,
  node_id text NOT NULL CHECK(node_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  sender_id text NOT NULL CHECK(length(btrim(sender_id))>0),
  payload jsonb CHECK(jsonb_typeof(payload)='object'),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','retry','dead')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  attempt_id uuid,
  attempt_started_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_status_code integer CHECK(last_status_code BETWEEN 100 AND 599),
  failure_code text CHECK(failure_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz,
  UNIQUE(flow_run_id,node_id),
  UNIQUE(event_id,connection_id,workspace_id),
  CHECK(status<>'sending' OR (attempt_id IS NOT NULL AND attempt_started_at IS NOT NULL)),
  CHECK((status='sent') = (payload IS NULL)),
  CHECK((status='sent') = (sent_at IS NOT NULL)),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  FOREIGN KEY(endpoint_id,workspace_id) REFERENCES webhook_endpoints(id,workspace_id),
  FOREIGN KEY(flow_id,workspace_id) REFERENCES flows(id,workspace_id),
  FOREIGN KEY(flow_run_id,connection_id,workspace_id) REFERENCES flow_runs(id,connection_id,workspace_id)
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_due_idx
  ON webhook_deliveries(next_attempt_at,event_id) WHERE status IN ('pending','retry');
CREATE INDEX IF NOT EXISTS webhook_deliveries_sending_idx ON webhook_deliveries(attempt_started_at) WHERE status='sending';
CREATE INDEX IF NOT EXISTS webhook_deliveries_recent_idx ON webhook_deliveries(workspace_id,created_at DESC,event_id);
CREATE INDEX IF NOT EXISTS webhook_deliveries_person_idx ON webhook_deliveries(connection_id,sender_id);
CREATE INDEX IF NOT EXISTS webhook_deliveries_endpoint_idx ON webhook_deliveries(endpoint_id);
-- The latest attempt of a workspace's deliveries, read by every claim to rotate across workspaces (migration 043).
CREATE INDEX IF NOT EXISTS webhook_deliveries_workspace_attempt_idx
  ON webhook_deliveries(workspace_id, attempt_started_at);
-- Append-only audit of a manual redelivery of a dead delivery: who asked for it and when.
CREATE TABLE IF NOT EXISTS webhook_redelivery_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  delivery_event_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(delivery_event_id,connection_id,workspace_id) REFERENCES webhook_deliveries(event_id,connection_id,workspace_id)
);
CREATE INDEX IF NOT EXISTS webhook_redelivery_events_delivery_idx
  ON webhook_redelivery_events(delivery_event_id,created_at);
-- Workspace API keys (#48, docs/specs/2026-11-27-workspace-api-keys-design.md). An external system sends the key
-- in an Authorization header; only the SHA-256 hex of the whole key is stored, and key_prefix (its first 12
-- characters) lets the dashboard tell keys apart. Every key expires. created_by is a plain user ID, not a foreign
-- key: a member row can move to another workspace. created_by_email is the creator's email when the key was made.
-- A key is revoked by an administrator (revoked, revoked_by set) or, in the transaction that removes or demotes
-- its creator, automatically (member_removed or member_demoted, no revoked_by). last_used_at and last_used_ip are
-- the latest authenticated request, written at most once per minute. Server roles never delete these rows;
-- delete_workspace_data does. The limit of active keys per workspace is enforced in code under the workspace lock.
CREATE TABLE IF NOT EXISTS api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 80),
  key_prefix text NOT NULL CHECK(key_prefix ~ '^ac_live_[A-Za-z0-9_-]{4}$'),
  key_hash text NOT NULL UNIQUE CHECK(key_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] NOT NULL,
  created_by uuid NOT NULL,
  created_by_email text CHECK(length(created_by_email) BETWEEN 3 AND 320),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  last_used_ip text CHECK(last_used_ip ~ '^[0-9A-Fa-f.:]{2,45}$'),
  revoked_at timestamptz,
  revoked_by uuid,
  revoked_reason text CHECK(revoked_reason IN ('revoked','member_removed','member_demoted')),
  CHECK(expires_at > created_at),
  CHECK((revoked_at IS NULL) = (revoked_reason IS NULL)),
  CHECK((revoked_by IS NOT NULL) = (revoked_reason IS NOT DISTINCT FROM 'revoked')),
  CHECK(last_used_ip IS NULL OR last_used_at IS NOT NULL),
  UNIQUE(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS api_keys_workspace_idx ON api_keys(workspace_id,created_at);
CREATE INDEX IF NOT EXISTS api_keys_creator_idx ON api_keys(workspace_id,created_by) WHERE revoked_at IS NULL;
-- A key always reads contacts, and may also write contacts and start flows (migrations 081 and 082):
-- {contacts:read}, {contacts:read,contacts:write}, {contacts:read,flows:start} or
-- {contacts:read,contacts:write,flows:start}, stored in this order. A write key always reads too, because a write
-- answers with the written contact.
ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS api_keys_scopes_check;
ALTER TABLE api_keys ADD CONSTRAINT api_keys_scopes_check
  CHECK(scopes = ARRAY['contacts:read']::text[] OR scopes = ARRAY['contacts:read','contacts:write']::text[]
    OR scopes = ARRAY['contacts:read','flows:start']::text[]
    OR scopes = ARRAY['contacts:read','contacts:write','flows:start']::text[]);
-- Append-only audit of API key issue and revocation. An automatic revocation has no actor. Expiry is not
-- recorded: expires_at already shows it.
CREATE TABLE IF NOT EXISTS api_key_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  api_key_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('created','revoked','member_removed','member_demoted')),
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK((actor_id IS NULL) = (kind IN ('member_removed','member_demoted'))),
  FOREIGN KEY(api_key_id,workspace_id) REFERENCES api_keys(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS api_key_events_key_idx ON api_key_events(api_key_id,created_at);
CREATE INDEX IF NOT EXISTS api_key_events_workspace_idx ON api_key_events(workspace_id,created_at);
-- External flow starts (#48, docs/specs/2026-11-28-public-flow-start-design.md, migration 082). An API key with the
-- flows:start scope starts one published DM flow for one comment contact. flow_api_start_keys keeps every accepted
-- request key and the SHA-256 hex of its request, with no personal data and no connection, so a deletion of the
-- person or the connection never lets the same key start again; only delete_workspace_data deletes it. Those two
-- deletions set the hash of their starts' keys to 64 zeros, the unlinked marker that no request produces.
-- flow_api_starts is one accepted start: the comment contact (connection_id, sender_id), the verified DM recipient
-- chosen for it, the flow, the pinned version and the key. A refused request writes neither row. Server roles may only
-- SELECT and INSERT both tables.
CREATE TABLE IF NOT EXISTS flow_api_start_keys (
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  request_key uuid NOT NULL,
  request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,request_key)
);
CREATE TABLE IF NOT EXISTS flow_api_starts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  sender_id text NOT NULL CHECK(length(btrim(sender_id))>0),
  recipient_id text NOT NULL CHECK(recipient_id ~ '^[0-9]{1,40}$'),
  flow_id uuid NOT NULL,
  flow_version_id uuid NOT NULL,
  api_key_id uuid NOT NULL,
  request_key uuid NOT NULL,
  request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(workspace_id,request_key),
  UNIQUE(id,connection_id,workspace_id),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id),
  FOREIGN KEY(flow_id,workspace_id) REFERENCES flows(id,workspace_id),
  FOREIGN KEY(flow_version_id,flow_id) REFERENCES flow_versions(id,flow_id),
  FOREIGN KEY(api_key_id,workspace_id) REFERENCES api_keys(id,workspace_id),
  FOREIGN KEY(workspace_id,request_key) REFERENCES flow_api_start_keys(workspace_id,request_key)
);
-- The DM start limits (dmStartSkipCodeSql) count these rows by recipient and by connection, and the person data
-- deletion finds them by comment sender.
CREATE INDEX IF NOT EXISTS flow_api_starts_recipient_idx ON flow_api_starts(connection_id,recipient_id,created_at);
CREATE INDEX IF NOT EXISTS flow_api_starts_connection_idx ON flow_api_starts(connection_id,created_at);
CREATE INDEX IF NOT EXISTS flow_api_starts_sender_idx ON flow_api_starts(workspace_id,connection_id,sender_id);
-- A run starts from exactly one source: a comment event, a DM start event or an external start, with one run per
-- flow and source.
ALTER TABLE flow_runs ADD COLUMN IF NOT EXISTS api_start_id uuid;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_runs'::regclass AND conname='flow_runs_api_start') THEN
    ALTER TABLE flow_runs ADD CONSTRAINT flow_runs_api_start
      FOREIGN KEY(api_start_id,connection_id,workspace_id) REFERENCES flow_api_starts(id,connection_id,workspace_id);
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='flow_runs'::regclass AND conname='flow_runs_api_start_unique') THEN
    ALTER TABLE flow_runs ADD CONSTRAINT flow_runs_api_start_unique UNIQUE(flow_id,api_start_id);
  END IF;
END $$;
ALTER TABLE flow_runs DROP CONSTRAINT IF EXISTS flow_runs_source;
ALTER TABLE flow_runs ADD CONSTRAINT flow_runs_source CHECK(num_nonnulls(event_id,dm_start_event_id,api_start_id)=1);
-- The billing-month active contact ledger (#51, docs/specs/2026-11-24-active-contact-ledger-design.md). One row per
-- workspace, billing month, connection and person key: the first recorded message exchanged with that person in that
-- month. billing_month is the first day of the calendar month of the activity time in the workspace time zone that was
-- in force when the row was written (time_zone); a later time zone change moves no row. The person key is the comment
-- sender ID, or the DM recipient ID, or for a DM recipient with a currently valid confirmed identity link at write time
-- the linked comment sender ID; it is fixed at write time. first_activity_at and activity_kind belong to the activity
-- that created the row (ON CONFLICT DO NOTHING), not always the earliest one. There are no foreign keys: the deletion
-- functions set person_key to NULL and keep the row, so the month count stays and no Instagram ID remains, and the
-- default NULLS DISTINCT keeps a NULL key from colliding with a later row. Server roles may only SELECT and INSERT.
CREATE TABLE IF NOT EXISTS active_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  billing_month date NOT NULL CHECK(billing_month=date_trunc('month',billing_month)::date),
  connection_id uuid NOT NULL,
  person_key_kind text NOT NULL CHECK(person_key_kind IN ('comment_sender','dm_recipient')),
  person_key text CHECK(person_key IS NULL OR length(btrim(person_key))>0),
  first_activity_at timestamptz NOT NULL,
  activity_kind text NOT NULL CHECK(activity_kind IN
    ('comment','dm_received','private_reply','follow_message','manual_reply','campaign','flow_dm')),
  time_zone text NOT NULL CHECK(length(time_zone) BETWEEN 1 AND 255),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT active_contacts_person UNIQUE(workspace_id,billing_month,connection_id,person_key_kind,person_key)
);
-- The deletion functions find one person's or one connection's rows in every month.
CREATE INDEX IF NOT EXISTS active_contacts_person_idx
  ON active_contacts(workspace_id,connection_id,person_key_kind,person_key) WHERE person_key IS NOT NULL;

-- The comment sender that a currently valid confirmed identity link names for a DM recipient, or NULL. "Currently
-- valid" is the inbox rule (verifiedDmRecipientsSql in src/app/inbox-identity.ts; keep the two in step): the link is
-- confirmed, its recipient has a stored inbox message, every provider-acknowledged reply to the recipient names one
-- comment sender (the linked one), at least one of them was sent after the inbox was enabled, and the newest such fresh
-- reply is the link's evidence. The link primary key is probed first, so a recipient without a link reads nothing else.
CREATE OR REPLACE FUNCTION public.active_contact_linked_sender(p_workspace uuid, p_connection uuid, p_recipient text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT link.sender_id
  FROM public.instagram_contact_identity_links link
  JOIN public.instagram_connections owned ON owned.id=link.connection_id AND owned.workspace_id=link.workspace_id
  WHERE link.workspace_id=p_workspace AND link.connection_id=p_connection AND link.recipient_id=p_recipient
    AND link.state='confirmed'
    AND EXISTS(SELECT 1 FROM public.instagram_inbox_messages message WHERE message.workspace_id=link.workspace_id
      AND message.connection_id=link.connection_id AND message.recipient_id=link.recipient_id)
    AND coalesce((
      SELECT count(DISTINCT reply.sender_id)=1 AND min(reply.sender_id)=link.sender_id
        AND bool_or(reply.sent_at>=owned.inbox_enabled_at)
        AND (array_agg(reply.id::text ORDER BY reply.sent_at DESC,reply.id DESC)
          FILTER (WHERE reply.sent_at>=owned.inbox_enabled_at))[1]=link.evidence_reply_id::text
      FROM public.private_reply_outbox reply
      JOIN public.instagram_comment_events event ON event.id=reply.event_id AND event.connection_id=reply.connection_id
        AND event.workspace_id=reply.workspace_id AND event.sender_id=reply.sender_id
      WHERE reply.workspace_id=link.workspace_id AND reply.connection_id=link.connection_id
        AND reply.recipient_id=link.recipient_id AND reply.status='sent'
        AND length(btrim(reply.provider_message_id))>0 AND reply.sent_at<=now()
    ),false)
$$;

-- Whether AT TIME ZONE accepts the zone. The API stores only pg_timezone_names names, but that list can change, and
-- reading pg_timezone_names costs tens of milliseconds, too much for every send; an unknown zone raises 22023, which
-- this catches. The exception block writes nothing, so it is assigned no transaction ID.
CREATE OR REPLACE FUNCTION public.active_contact_time_zone_valid(p_time_zone text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM now() AT TIME ZONE p_time_zone;
  RETURN true;
EXCEPTION WHEN invalid_parameter_value THEN
  RETURN false;
END $$;

-- Records activities in the ledger: the arrays hold one activity each (workspace, connection, identity kind, identity,
-- activity time, activity kind). It resolves the person key, takes the billing month from the workspace's current
-- time zone, skips the activities of a workspace whose zone AT TIME ZONE rejects (so one such workspace does not drop
-- the other workspaces' rows of the same call), keeps the earliest activity of each key in this call and writes the rows in key order with
-- ON CONFLICT DO NOTHING, so a repeated, redelivered or older activity changes no stored row. The send triggers below,
-- the comment ingestion in src/instagram/store.ts and the inbound DM path in src/instagram/follow-flow.ts call it; each
-- catches its errors, so the ledger never fails the source write.
CREATE OR REPLACE FUNCTION public.record_active_contacts(
  p_workspaces uuid[],
  p_connections uuid[],
  p_identity_kinds text[],
  p_identities text[],
  p_activity_times timestamptz[],
  p_activity_kinds text[]
)
RETURNS void
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  INSERT INTO public.active_contacts(workspace_id,billing_month,connection_id,person_key_kind,person_key,
    first_activity_at,activity_kind,time_zone)
  SELECT DISTINCT ON (keyed.workspace_id,keyed.billing_month,keyed.connection_id,keyed.person_key_kind,keyed.person_key)
    keyed.workspace_id,keyed.billing_month,keyed.connection_id,keyed.person_key_kind,keyed.person_key,
    keyed.activity_at,keyed.activity_kind,keyed.time_zone
  FROM (
    SELECT activity.workspace_id,activity.connection_id,activity.activity_at,activity.activity_kind,workspace.time_zone,
      CASE WHEN public.active_contact_time_zone_valid(workspace.time_zone)
        THEN date_trunc('month',activity.activity_at AT TIME ZONE workspace.time_zone)::date END AS billing_month,
      CASE WHEN linked.sender_id IS NULL THEN activity.identity_kind ELSE 'comment_sender' END AS person_key_kind,
      coalesce(linked.sender_id,activity.identity) AS person_key
    FROM unnest(p_workspaces,p_connections,p_identity_kinds,p_identities,p_activity_times,p_activity_kinds)
      AS activity(workspace_id,connection_id,identity_kind,identity,activity_at,activity_kind)
    JOIN public.workspaces workspace ON workspace.id=activity.workspace_id
    LEFT JOIN LATERAL (
      SELECT public.active_contact_linked_sender(activity.workspace_id,activity.connection_id,activity.identity) AS sender_id
      WHERE activity.identity_kind='dm_recipient'
    ) linked ON true
  ) keyed
  WHERE keyed.billing_month IS NOT NULL
  ORDER BY keyed.workspace_id,keyed.billing_month,keyed.connection_id,keyed.person_key_kind,keyed.person_key,
    keyed.activity_at
  ON CONFLICT ON CONSTRAINT active_contacts_person DO NOTHING
$$;

-- Only the server roles execute the three ledger functions (deploy/supabase-access.sql); the API roles never do.
REVOKE ALL ON FUNCTION public.active_contact_linked_sender(uuid,uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.active_contact_time_zone_valid(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_active_contacts(uuid[],uuid[],text[],text[],timestamptz[],text[]) FROM PUBLIC;
-- One trigger function for every send trigger below. The ledger write runs in its own exception block: any error
-- (an invalid time zone, a lock or privilege error) is rolled back to that block and leaves a WARNING with the SQLSTATE
-- only, never the message or detail, which can hold Instagram IDs; the source write continues. A follow message's person
-- is the comment sender of the private reply that started the follow conversation. Each send finalizer runs its
-- trigger in its last lock-taking statement (see the design spec), so an uncommitted ledger key is never held while the
-- finalizer waits on another lock. Comments are not recorded here but as the last statement of their ingestion: a
-- comment trigger would hold the sender's ledger key while the same transaction's private reply insert waits on a send
-- finalize of that sender's earlier reply, whose ledger write waits on that key. lock_timeout bounds the wait for
-- another transaction's uncommitted key of the same person and month on the server (a client query timeout does not
-- cancel the statement); the 55P03 lands in the exception block and the send still commits without the row.
CREATE OR REPLACE FUNCTION public.record_active_contact_activity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
  reply record;
BEGIN
  BEGIN
    IF TG_TABLE_NAME='private_reply_outbox' THEN
      PERFORM public.record_active_contacts(ARRAY[NEW.workspace_id],ARRAY[NEW.connection_id],ARRAY['comment_sender'],
        ARRAY[NEW.sender_id],ARRAY[NEW.sent_at],ARRAY['private_reply']);
    ELSIF TG_TABLE_NAME='instagram_follow_messages' THEN
      SELECT outbox.workspace_id,outbox.connection_id,outbox.sender_id INTO reply
      FROM public.instagram_follow_conversations flow
      JOIN public.private_reply_outbox outbox ON outbox.id=flow.reply_id
      WHERE flow.reply_id=NEW.reply_id;
      IF FOUND THEN
        PERFORM public.record_active_contacts(ARRAY[reply.workspace_id],ARRAY[reply.connection_id],ARRAY['comment_sender'],
          ARRAY[reply.sender_id],ARRAY[NEW.sent_at],ARRAY['follow_message']);
      END IF;
    ELSIF TG_TABLE_NAME='instagram_manual_replies' THEN
      PERFORM public.record_active_contacts(ARRAY[NEW.workspace_id],ARRAY[NEW.connection_id],ARRAY['dm_recipient'],
        ARRAY[NEW.recipient_id],ARRAY[NEW.sent_at],ARRAY['manual_reply']);
    ELSIF TG_TABLE_NAME='campaign_deliveries' THEN
      PERFORM public.record_active_contacts(ARRAY[NEW.workspace_id],ARRAY[NEW.connection_id],ARRAY['dm_recipient'],
        ARRAY[NEW.recipient_id],ARRAY[NEW.sent_at],ARRAY['campaign']);
    ELSIF TG_TABLE_NAME='flow_dm_deliveries' THEN
      PERFORM public.record_active_contacts(ARRAY[NEW.workspace_id],ARRAY[NEW.connection_id],ARRAY['dm_recipient'],
        ARRAY[NEW.recipient_id],ARRAY[NEW.sent_at],ARRAY['flow_dm']);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'active contact ledger write skipped (SQLSTATE %)', SQLSTATE;
  END;
  RETURN NULL;
END $$;
-- A send counts only when its row becomes sent; failed, blocked, unknown and cancelled rows never fire.
DROP TRIGGER IF EXISTS record_active_contact ON public.private_reply_outbox;
CREATE TRIGGER record_active_contact
AFTER UPDATE ON public.private_reply_outbox
FOR EACH ROW WHEN (NEW.status='sent' AND OLD.status IS DISTINCT FROM 'sent')
EXECUTE FUNCTION public.record_active_contact_activity();
DROP TRIGGER IF EXISTS record_active_contact ON public.instagram_manual_replies;
CREATE TRIGGER record_active_contact
AFTER UPDATE ON public.instagram_manual_replies
FOR EACH ROW WHEN (NEW.status='sent' AND OLD.status IS DISTINCT FROM 'sent')
EXECUTE FUNCTION public.record_active_contact_activity();
DROP TRIGGER IF EXISTS record_active_contact ON public.campaign_deliveries;
CREATE TRIGGER record_active_contact
AFTER UPDATE ON public.campaign_deliveries
FOR EACH ROW WHEN (NEW.status='sent' AND OLD.status IS DISTINCT FROM 'sent')
EXECUTE FUNCTION public.record_active_contact_activity();
DROP TRIGGER IF EXISTS record_active_contact ON public.flow_dm_deliveries;
CREATE TRIGGER record_active_contact
AFTER UPDATE ON public.flow_dm_deliveries
FOR EACH ROW WHEN (NEW.status='sent' AND OLD.status IS DISTINCT FROM 'sent')
EXECUTE FUNCTION public.record_active_contact_activity();
-- The follow worker inserts a row only for a follow reply that was sent.
DROP TRIGGER IF EXISTS record_active_contact ON public.instagram_follow_messages;
CREATE TRIGGER record_active_contact
AFTER INSERT ON public.instagram_follow_messages
FOR EACH ROW WHEN (NEW.sent_at IS NOT NULL)
EXECUTE FUNCTION public.record_active_contact_activity();
CREATE TABLE IF NOT EXISTS data_deletion_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_counts jsonb NOT NULL CHECK(jsonb_typeof(deleted_counts)='object'),
  retained_counts jsonb NOT NULL CHECK(jsonb_typeof(retained_counts)='object'),
  FOREIGN KEY(connection_id,workspace_id) REFERENCES instagram_connections(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS data_deletion_records_connection_idx
  ON data_deletion_records(workspace_id,connection_id,completed_at DESC);

-- The only path that deletes product rows, apart from the expired OAuth state cleanup at the end of this file.
-- It runs as its administrator owner, so the runtime roles need EXECUTE on this function and no table DELETE grant.
CREATE OR REPLACE FUNCTION public.delete_connection_data(
  p_workspace uuid,
  p_connection uuid,
  p_actor uuid,
  p_confirm_account_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target public.instagram_connections%ROWTYPE;
  deleted jsonb := '{}'::jsonb;
  retained jsonb;
  affected bigint;
  saved public.data_deletion_records%ROWTYPE;
  bridge record;
  carried_event bigint;
  carried bigint := 0;
BEGIN
  SELECT * INTO target FROM public.instagram_connections
  -- FOR UPDATE (not NO KEY UPDATE) also conflicts with the key-share locks that inserts referencing this
  -- connection take, so no delivery row can appear after the scan below.
  WHERE id=p_connection AND workspace_id=p_workspace FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connection_not_found' USING ERRCODE='AC001';
  END IF;
  IF target.account_id IS DISTINCT FROM p_confirm_account_id THEN
    RAISE EXCEPTION 'confirmation_mismatch' USING ERRCODE='AC004';
  END IF;
  IF target.active OR target.send_enabled OR target.access_token_encrypted IS NOT NULL THEN
    RAISE EXCEPTION 'connection_active' USING ERRCODE='AC002';
  END IF;
  -- Lock the delivery rows before the check: an uncommitted claim would otherwise still read as pending,
  -- and the deletes below would remove the row after the claim commits it as sending. NOWAIT refuses
  -- instead of waiting, because a send being finalized holds its row and then waits for this connection lock.
  BEGIN
    PERFORM 1 FROM public.private_reply_outbox WHERE connection_id=p_connection ORDER BY id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.instagram_follow_conversations WHERE connection_id=p_connection ORDER BY reply_id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.instagram_manual_replies WHERE connection_id=p_connection ORDER BY id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.webhook_deliveries WHERE connection_id=p_connection ORDER BY event_id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.campaign_deliveries WHERE workspace_id=p_workspace AND connection_id=p_connection ORDER BY id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.flow_dm_deliveries WHERE workspace_id=p_workspace AND connection_id=p_connection ORDER BY id FOR UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'sending_in_progress' USING ERRCODE='AC003';
  END;
  IF EXISTS(SELECT 1 FROM public.private_reply_outbox WHERE connection_id=p_connection AND status='sending')
    OR EXISTS(SELECT 1 FROM public.instagram_follow_conversations WHERE connection_id=p_connection AND status='sending')
    OR EXISTS(SELECT 1 FROM public.instagram_manual_replies WHERE connection_id=p_connection AND status='sending')
    OR EXISTS(SELECT 1 FROM public.webhook_deliveries WHERE connection_id=p_connection AND status='sending')
    OR EXISTS(SELECT 1 FROM public.campaign_deliveries WHERE workspace_id=p_workspace AND connection_id=p_connection AND status='sending')
    OR EXISTS(SELECT 1 FROM public.flow_dm_deliveries WHERE workspace_id=p_workspace AND connection_id=p_connection AND status='sending')
  THEN
    RAISE EXCEPTION 'sending_in_progress' USING ERRCODE='AC003';
  END IF;

  -- A DM-recipient opt-out reaches the comment sender only through a provider-acknowledged reply
  -- (see deliveryRecipientOptedOut). Record it on the comment sender before that bridge is deleted.
  FOR bridge IN
    SELECT DISTINCT state.purpose, state.evidence_kind, state.occurred_at, state.last_event_id, reply.sender_id
    FROM public.channel_consent_state state
    JOIN public.private_reply_outbox reply ON reply.workspace_id=state.workspace_id
      AND reply.connection_id=state.connection_id AND reply.recipient_id=state.identity_value
    JOIN public.instagram_comment_events event ON event.id=reply.event_id
      AND event.workspace_id=reply.workspace_id AND event.connection_id=reply.connection_id
      AND event.sender_id=reply.sender_id
    WHERE state.workspace_id=p_workspace AND state.connection_id=p_connection
      AND state.identity_kind='dm_recipient' AND state.decision='revoke'
      AND reply.status='sent' AND reply.provider_message_id IS NOT NULL AND length(btrim(reply.provider_message_id))>0
      AND NOT EXISTS(
        SELECT 1 FROM public.channel_consent_state existing
        WHERE existing.workspace_id=p_workspace AND existing.connection_id=p_connection
          AND existing.channel='instagram' AND existing.identity_kind='comment_sender'
          AND existing.identity_value=reply.sender_id AND existing.purpose=state.purpose AND existing.decision='revoke'
      )
  LOOP
    INSERT INTO public.channel_consent_events(request_key,workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,evidence_reference,occurred_at,actor_id)
    VALUES(gen_random_uuid(),p_workspace,p_connection,'instagram','comment_sender',bridge.sender_id,bridge.purpose,'revoke',bridge.evidence_kind,'data_deletion_bridge:'||bridge.last_event_id,bridge.occurred_at,p_actor)
    RETURNING id INTO carried_event;
    INSERT INTO public.channel_consent_state(workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,occurred_at,recorded_at,last_event_id)
    SELECT workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,occurred_at,recorded_at,id
    FROM public.channel_consent_events WHERE id=carried_event
    ON CONFLICT(workspace_id,connection_id,channel,identity_kind,identity_value,purpose) DO UPDATE SET
      decision=EXCLUDED.decision,evidence_kind=EXCLUDED.evidence_kind,occurred_at=EXCLUDED.occurred_at,
      recorded_at=EXCLUDED.recorded_at,last_event_id=EXCLUDED.last_event_id;
    carried := carried + 1;
  END LOOP;

  DELETE FROM public.instagram_manual_reply_events WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_manual_reply_events', affected);
  DELETE FROM public.instagram_manual_replies WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_manual_replies', affected);
  DELETE FROM public.instagram_inbox_conversation_events WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_conversation_events', affected);
  DELETE FROM public.instagram_inbox_conversations WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_conversations', affected);
  DELETE FROM public.instagram_inbox_read_state WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_read_state', affected);
  -- Label sets, their audit and internal notes; the workspace's label definitions stay.
  DELETE FROM public.instagram_inbox_label_events WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_label_events', affected);
  DELETE FROM public.instagram_inbox_conversation_labels WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_conversation_labels', affected);
  DELETE FROM public.instagram_inbox_notes WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_notes', affected);
  -- Every member's reminders on the connection's conversations and their audit.
  DELETE FROM public.instagram_inbox_reminder_events WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_reminder_events', affected);
  DELETE FROM public.instagram_inbox_reminders WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_reminders', affected);
  DELETE FROM public.instagram_inbox_handoff_events WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_handoff_events', affected);
  DELETE FROM public.instagram_inbox_handoffs WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_handoffs', affected);
  DELETE FROM public.instagram_inbox_messages WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_messages', affected);
  DELETE FROM public.instagram_inbox_echoes WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_echoes', affected);
  DELETE FROM public.instagram_unmatched_replies WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_unmatched_replies', affected);
  DELETE FROM public.instagram_contact_identity_links WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_identity_links', affected);
  DELETE FROM public.instagram_contact_identity_link_events WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_identity_link_events', affected);

  DELETE FROM public.instagram_contact_automation WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_automation', affected);
  DELETE FROM public.instagram_dm_automation WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_automation', affected);
  DELETE FROM public.instagram_message_reads WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_message_reads', affected);
  DELETE FROM public.instagram_dm_last_inbound WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_last_inbound', affected);
  DELETE FROM public.instagram_dm_profiles WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_profiles', affected);
  DELETE FROM public.instagram_contact_tags WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_tags', affected);
  DELETE FROM public.instagram_contact_field_values WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_field_values', affected);
  -- The connection's members of every target snapshot; the snapshots and their stored counts stay.
  DELETE FROM public.instagram_segment_snapshot_members WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_segment_snapshot_members', affected);
  -- The connection's campaign delivery rows; the runs and their stored start counts stay.
  DELETE FROM public.campaign_deliveries WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('campaign_deliveries', affected);
  -- Follow reply message IDs reference the follow rows, so they go first.
  DELETE FROM public.instagram_follow_messages WHERE connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_follow_messages', affected);
  -- Follow rows first: confirmation ingestion locks them before writing a receipt.
  DELETE FROM public.instagram_follow_conversations WHERE connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_follow_conversations', affected);
  DELETE FROM public.instagram_message_receipts WHERE connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_message_receipts', affected);
  DELETE FROM public.private_reply_outbox WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('private_reply_outbox', affected);
  -- Webhook deliveries point at the flow runs deleted next; their redelivery audit goes first.
  DELETE FROM public.webhook_redelivery_events WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('webhook_redelivery_events', affected);
  DELETE FROM public.webhook_deliveries WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('webhook_deliveries', affected);
  -- The first-message rows of DM-started runs point at the runs; the DM start events go after the runs.
  DELETE FROM public.flow_dm_deliveries WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_dm_deliveries', affected);
  DELETE FROM public.flow_step_runs WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_step_runs', affected);
  DELETE FROM public.flow_runs WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_runs', affected);
  DELETE FROM public.instagram_dm_start_events WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_start_events', affected);
  -- External starts go after their runs; their request keys stay, so the same key never starts again. Each kept
  -- key's request hash becomes 64 zeros, which no SHA-256 of a request produces, so no deleted sender ID can be
  -- tested against it, and a replay of the key still answers idempotency_conflict.
  UPDATE public.flow_api_start_keys k SET request_hash=repeat('0',64)
  FROM public.flow_api_starts start
  WHERE start.workspace_id=p_workspace AND start.connection_id=p_connection
    AND k.workspace_id=start.workspace_id AND k.request_key=start.request_key;
  DELETE FROM public.flow_api_starts WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_api_starts', affected);
  DELETE FROM public.instagram_comment_events WHERE workspace_id=p_workspace AND connection_id=p_connection;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_comment_events', affected);
  -- Opt-outs stay so a later reconnection cannot message people who revoked consent.
  DELETE FROM public.channel_consent_state
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND decision='grant';
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('channel_consent_state', affected);
  DELETE FROM public.channel_consent_events event
  WHERE event.workspace_id=p_workspace AND event.connection_id=p_connection AND event.decision='grant'
    AND NOT EXISTS(SELECT 1 FROM public.channel_consent_state state WHERE state.last_event_id=event.id);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('channel_consent_events', affected);

  -- The connection's active contact rows stay for their months; only the person key is removed. The record counts the
  -- rows this run cleared.
  UPDATE public.active_contacts SET person_key=NULL
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND person_key IS NOT NULL;
  GET DIAGNOSTICS affected = ROW_COUNT;

  retained := jsonb_build_object(
    'active_contacts', affected,
    'carried_comment_sender_revokes', carried,
    'channel_consent_events',
    (SELECT count(*) FROM public.channel_consent_events WHERE workspace_id=p_workspace AND connection_id=p_connection),
    'channel_consent_state',
    (SELECT count(*) FROM public.channel_consent_state WHERE workspace_id=p_workspace AND connection_id=p_connection)
  );
  INSERT INTO public.data_deletion_records(workspace_id,connection_id,requested_by,deleted_counts,retained_counts)
  VALUES(p_workspace,p_connection,p_actor,deleted,retained)
  RETURNING * INTO saved;
  RETURN jsonb_build_object(
    'id', saved.id,
    'completed_at', saved.completed_at,
    'deleted_counts', saved.deleted_counts,
    'retained_counts', saved.retained_counts
  );
END $$;
REVOKE ALL ON FUNCTION public.delete_connection_data(uuid,uuid,uuid,text) FROM PUBLIC;
ALTER TABLE data_deletion_records ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'connection';
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='data_deletion_records'::regclass AND conname='data_deletion_records_scope') THEN
    ALTER TABLE data_deletion_records ADD CONSTRAINT data_deletion_records_scope CHECK(scope IN ('connection','person'));
  END IF;
END $$;

-- Administrator-only: deletes one external requester's records inside one connection.
-- It is a SECURITY INVOKER function with EXECUTE revoked from every runtime and API role,
-- so only an administrator session can run it (see the person data deletion spec).
CREATE OR REPLACE FUNCTION public.delete_person_data(
  p_workspace uuid,
  p_connection uuid,
  p_actor uuid,
  p_identity_kind text,
  p_identity_value text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  senders text[];
  recipients text[];
  replies bigint[];
  deliveries uuid[];
  campaign_rows uuid[];
  dm_rows uuid[];
  deleted jsonb := '{}'::jsonb;
  retained jsonb;
  affected bigint;
  saved public.data_deletion_records%ROWTYPE;
  bridge record;
  carried_event bigint;
  carried bigint := 0;
  found_senders text[];
  found_recipients text[];
  size_before int;
  size_locked int := -1;
BEGIN
  IF p_identity_kind IS NULL OR p_identity_kind NOT IN ('comment_sender','dm_recipient')
    OR p_identity_value IS NULL OR length(btrim(p_identity_value))=0 THEN
    RAISE EXCEPTION 'invalid_identity' USING ERRCODE='AC005';
  END IF;
  PERFORM 1 FROM public.instagram_connections
  WHERE id=p_connection AND workspace_id=p_workspace FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connection_not_found' USING ERRCODE='AC001';
  END IF;

  IF p_identity_kind='comment_sender' THEN
    senders := ARRAY[p_identity_value];
    recipients := '{}';
  ELSE
    senders := '{}';
    recipients := ARRAY[p_identity_value];
  END IF;
  -- Resolve, lock, and resolve again: a send confirmed while this waited for a row lock can add
  -- a new bridge, whose rows must be locked and checked as well.
  LOOP
    -- Follow the provider-acknowledged reply bridge (the one consent checks use) and handoff pairs,
    -- which start only on a verified bridge, until the person's identity set stops growing.
    LOOP
      size_before := cardinality(senders) + cardinality(recipients);
      SELECT coalesce(array_agg(DISTINCT pair.sender_id), '{}'), coalesce(array_agg(DISTINCT pair.recipient_id), '{}')
      INTO found_senders, found_recipients
      FROM (
        SELECT reply.sender_id, reply.recipient_id
        FROM public.private_reply_outbox reply
        JOIN public.instagram_comment_events event ON event.id=reply.event_id
          AND event.workspace_id=reply.workspace_id AND event.connection_id=reply.connection_id
          AND event.sender_id=reply.sender_id
        WHERE reply.workspace_id=p_workspace AND reply.connection_id=p_connection
          AND reply.status='sent' AND reply.recipient_id IS NOT NULL
          AND reply.provider_message_id IS NOT NULL AND length(btrim(reply.provider_message_id))>0
          AND (reply.sender_id=ANY(senders) OR reply.recipient_id=ANY(recipients))
        UNION
        SELECT handoff.sender_id, handoff.recipient_id
        FROM public.instagram_inbox_handoffs handoff
        WHERE handoff.workspace_id=p_workspace AND handoff.connection_id=p_connection
          AND (handoff.sender_id=ANY(senders) OR handoff.recipient_id=ANY(recipients))
      ) pair;
      senders := ARRAY(SELECT DISTINCT unnest(senders || found_senders));
      recipients := ARRAY(SELECT DISTINCT unnest(recipients || found_recipients));
      EXIT WHEN cardinality(senders) + cardinality(recipients) = size_before;
    END LOOP;
    EXIT WHEN cardinality(senders) + cardinality(recipients) = size_locked;
    size_locked := cardinality(senders) + cardinality(recipients);
    SELECT coalesce(array_agg(id), '{}') INTO replies FROM public.private_reply_outbox
    WHERE workspace_id=p_workspace AND connection_id=p_connection AND sender_id=ANY(senders);
    -- Webhook deliveries are keyed by the comment sender of the flow run that queued them.
    SELECT coalesce(array_agg(event_id), '{}') INTO deliveries FROM public.webhook_deliveries
    WHERE workspace_id=p_workspace AND connection_id=p_connection AND sender_id=ANY(senders);
    -- Campaign delivery rows name both the comment sender and the DM recipient chosen for it.
    SELECT coalesce(array_agg(id), '{}') INTO campaign_rows FROM public.campaign_deliveries
    WHERE workspace_id=p_workspace AND connection_id=p_connection
      AND (sender_id=ANY(senders) OR recipient_id=ANY(recipients));
    -- DM flow delivery rows are keyed by the messaging sender ID; the first message of an external start also
    -- belongs to the comment sender that start names.
    SELECT coalesce(array_agg(dm.id), '{}') INTO dm_rows FROM public.flow_dm_deliveries dm
    WHERE dm.workspace_id=p_workspace AND dm.connection_id=p_connection
      AND (dm.recipient_id=ANY(recipients)
        OR EXISTS(SELECT 1 FROM public.flow_runs run JOIN public.flow_api_starts start ON start.id=run.api_start_id
          WHERE run.id=dm.flow_run_id AND start.sender_id=ANY(senders)));

    -- Lock the person's delivery rows before checking them. Workers claim with FOR UPDATE SKIP LOCKED,
    -- so a claim either committed first (and is seen as sending here) or skips these rows.
    PERFORM 1 FROM public.private_reply_outbox WHERE id=ANY(replies) FOR UPDATE;
    PERFORM 1 FROM public.instagram_follow_conversations
    WHERE connection_id=p_connection AND (reply_id=ANY(replies) OR recipient_id=ANY(recipients)) FOR UPDATE;
    PERFORM 1 FROM public.instagram_manual_replies
    WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients) FOR UPDATE;
    PERFORM 1 FROM public.webhook_deliveries WHERE event_id=ANY(deliveries) FOR UPDATE;
    -- Campaign and DM flow rows refuse instead of waiting, like the connection and workspace deletions: a delivery
    -- being finalized may hold its row while it waits for a connection lock that conflicts with the one held here.
    BEGIN
      PERFORM 1 FROM public.campaign_deliveries WHERE workspace_id=p_workspace AND id=ANY(campaign_rows) ORDER BY id FOR UPDATE NOWAIT;
      PERFORM 1 FROM public.flow_dm_deliveries WHERE id=ANY(dm_rows) ORDER BY id FOR UPDATE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'sending_in_progress' USING ERRCODE='AC003';
    END;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.private_reply_outbox WHERE id=ANY(replies) AND status='sending')
    OR EXISTS(SELECT 1 FROM public.instagram_follow_conversations
      WHERE connection_id=p_connection AND status='sending' AND (reply_id=ANY(replies) OR recipient_id=ANY(recipients)))
    OR EXISTS(SELECT 1 FROM public.instagram_manual_replies
      WHERE workspace_id=p_workspace AND connection_id=p_connection AND status='sending' AND recipient_id=ANY(recipients))
    OR EXISTS(SELECT 1 FROM public.webhook_deliveries WHERE event_id=ANY(deliveries) AND status='sending')
    OR EXISTS(SELECT 1 FROM public.campaign_deliveries
      WHERE workspace_id=p_workspace AND id=ANY(campaign_rows) AND status='sending')
    OR EXISTS(SELECT 1 FROM public.flow_dm_deliveries WHERE id=ANY(dm_rows) AND status='sending')
  THEN
    RAISE EXCEPTION 'sending_in_progress' USING ERRCODE='AC003';
  END IF;

  -- Keep a bridged DM-recipient opt-out effective on the comment sender after the bridge is gone.
  FOR bridge IN
    SELECT DISTINCT state.purpose, state.evidence_kind, state.occurred_at, state.last_event_id, reply.sender_id
    FROM public.channel_consent_state state
    JOIN public.private_reply_outbox reply ON reply.workspace_id=state.workspace_id
      AND reply.connection_id=state.connection_id AND reply.recipient_id=state.identity_value
    JOIN public.instagram_comment_events event ON event.id=reply.event_id
      AND event.workspace_id=reply.workspace_id AND event.connection_id=reply.connection_id
      AND event.sender_id=reply.sender_id
    WHERE state.workspace_id=p_workspace AND state.connection_id=p_connection
      AND state.identity_kind='dm_recipient' AND state.decision='revoke'
      AND state.identity_value=ANY(recipients) AND reply.sender_id=ANY(senders)
      AND reply.status='sent' AND reply.provider_message_id IS NOT NULL AND length(btrim(reply.provider_message_id))>0
      AND NOT EXISTS(
        SELECT 1 FROM public.channel_consent_state existing
        WHERE existing.workspace_id=p_workspace AND existing.connection_id=p_connection
          AND existing.channel='instagram' AND existing.identity_kind='comment_sender'
          AND existing.identity_value=reply.sender_id AND existing.purpose=state.purpose AND existing.decision='revoke'
      )
  LOOP
    INSERT INTO public.channel_consent_events(request_key,workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,evidence_reference,occurred_at,actor_id)
    VALUES(gen_random_uuid(),p_workspace,p_connection,'instagram','comment_sender',bridge.sender_id,bridge.purpose,'revoke',bridge.evidence_kind,'data_deletion_bridge:'||bridge.last_event_id,bridge.occurred_at,p_actor)
    RETURNING id INTO carried_event;
    INSERT INTO public.channel_consent_state(workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,occurred_at,recorded_at,last_event_id)
    SELECT workspace_id,connection_id,channel,identity_kind,identity_value,purpose,decision,evidence_kind,occurred_at,recorded_at,id
    FROM public.channel_consent_events WHERE id=carried_event
    ON CONFLICT(workspace_id,connection_id,channel,identity_kind,identity_value,purpose) DO UPDATE SET
      decision=EXCLUDED.decision,evidence_kind=EXCLUDED.evidence_kind,occurred_at=EXCLUDED.occurred_at,
      recorded_at=EXCLUDED.recorded_at,last_event_id=EXCLUDED.last_event_id;
    carried := carried + 1;
  END LOOP;

  DELETE FROM public.instagram_manual_reply_events
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_manual_reply_events', affected);
  DELETE FROM public.instagram_manual_replies
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_manual_replies', affected);
  -- Conversation status and assignment are keyed by the DM recipient, like the inbox.
  DELETE FROM public.instagram_inbox_conversation_events
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_conversation_events', affected);
  DELETE FROM public.instagram_inbox_conversations
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_conversations', affected);
  -- Every member's read position of the person's conversations, keyed by the DM recipient like the inbox.
  DELETE FROM public.instagram_inbox_read_state
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_read_state', affected);
  -- The person's label sets, their audit and internal notes, keyed by the DM recipient like the inbox.
  DELETE FROM public.instagram_inbox_label_events
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_label_events', affected);
  DELETE FROM public.instagram_inbox_conversation_labels
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_conversation_labels', affected);
  DELETE FROM public.instagram_inbox_notes
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_notes', affected);
  -- Every member's reminders on the person's conversations and their audit, keyed by the DM recipient.
  DELETE FROM public.instagram_inbox_reminder_events
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_reminder_events', affected);
  DELETE FROM public.instagram_inbox_reminders
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_reminders', affected);
  DELETE FROM public.instagram_inbox_handoff_events
  WHERE workspace_id=p_workspace AND connection_id=p_connection
    AND (recipient_id=ANY(recipients) OR sender_id=ANY(senders));
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_handoff_events', affected);
  DELETE FROM public.instagram_inbox_handoffs
  WHERE workspace_id=p_workspace AND connection_id=p_connection
    AND (recipient_id=ANY(recipients) OR sender_id=ANY(senders));
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_handoffs', affected);
  DELETE FROM public.instagram_inbox_messages
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_messages', affected);
  -- The messages the account sent the person from the Instagram app, keyed by the messaging sender ID like the inbox.
  DELETE FROM public.instagram_inbox_echoes
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_echoes', affected);
  -- A kept DM's sender is the DM recipient a reply reaches, so it is keyed like the inbox.
  DELETE FROM public.instagram_unmatched_replies
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND sender_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_unmatched_replies', affected);
  DELETE FROM public.instagram_contact_identity_links WHERE workspace_id=p_workspace AND connection_id=p_connection AND (sender_id=ANY(senders) OR recipient_id=ANY(recipients) OR last_event_id IN (SELECT id FROM public.instagram_contact_identity_link_events WHERE workspace_id=p_workspace AND connection_id=p_connection AND (sender_id=ANY(senders) OR previous_sender_id=ANY(senders) OR recipient_id=ANY(recipients))));
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_identity_links', affected);
  DELETE FROM public.instagram_contact_identity_link_events WHERE workspace_id=p_workspace AND connection_id=p_connection AND (sender_id=ANY(senders) OR previous_sender_id=ANY(senders) OR recipient_id=ANY(recipients));
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_identity_link_events', affected);

  DELETE FROM public.instagram_contact_automation
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND sender_id=ANY(senders);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_automation', affected);
  -- The automation pause of a messaging sender ID, keyed like the inbox.
  DELETE FROM public.instagram_dm_automation
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_automation', affected);
  -- The person's reads of messages the service sent, keyed by the reader's messaging sender ID like the inbox.
  DELETE FROM public.instagram_message_reads
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_message_reads', affected);
  -- The time of the person's latest inbound text DM, keyed by the messaging sender ID like the inbox.
  DELETE FROM public.instagram_dm_last_inbound
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_last_inbound', affected);
  -- The person's Instagram profile username, keyed by the messaging sender ID like the inbox.
  DELETE FROM public.instagram_dm_profiles
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND recipient_id=ANY(recipients);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_profiles', affected);
  DELETE FROM public.instagram_contact_tags
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND sender_id=ANY(senders);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_tags', affected);
  DELETE FROM public.instagram_contact_field_values
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND sender_id=ANY(senders);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_field_values', affected);
  -- The person's member rows of every target snapshot, keyed by the comment sender; the stored counts stay.
  DELETE FROM public.instagram_segment_snapshot_members
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND sender_id=ANY(senders);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_segment_snapshot_members', affected);
  -- The person's campaign delivery rows that were locked above; the runs and their start counts stay.
  DELETE FROM public.campaign_deliveries WHERE workspace_id=p_workspace AND id=ANY(campaign_rows);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('campaign_deliveries', affected);
  -- The message IDs of the person's follow replies, which reference the follow rows locked above.
  DELETE FROM public.instagram_follow_messages
  WHERE reply_id IN(SELECT reply_id FROM public.instagram_follow_conversations
    WHERE connection_id=p_connection AND (reply_id=ANY(replies) OR recipient_id=ANY(recipients)));
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_follow_messages', affected);
  DELETE FROM public.instagram_follow_conversations
  WHERE connection_id=p_connection AND (reply_id=ANY(replies) OR recipient_id=ANY(recipients));
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_follow_conversations', affected);
  DELETE FROM public.private_reply_outbox WHERE id=ANY(replies);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('private_reply_outbox', affected);
  -- The person's webhook deliveries that were locked above, and their redelivery audit.
  DELETE FROM public.webhook_redelivery_events WHERE delivery_event_id=ANY(deliveries);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('webhook_redelivery_events', affected);
  DELETE FROM public.webhook_deliveries WHERE event_id=ANY(deliveries);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('webhook_deliveries', affected);
  -- The first-message rows of runs a DM started, keyed by the messaging sender ID like the inbox, and those of the
  -- person's external starts that were locked above.
  DELETE FROM public.flow_dm_deliveries
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND (recipient_id=ANY(recipients) OR id=ANY(dm_rows));
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_dm_deliveries', affected);
  -- A flow run belongs to the person through its comment sender, for a run a DM started its messaging sender ID,
  -- and for an external start either the comment sender or the DM recipient it names. A run whose reply or webhook delivery was queued after the rows were locked stays with it.
  DELETE FROM public.flow_step_runs step USING public.flow_runs run
  WHERE step.run_id=run.id AND run.workspace_id=p_workspace AND run.connection_id=p_connection
    AND (EXISTS(SELECT 1 FROM public.instagram_comment_events event
        WHERE event.id=run.event_id AND event.sender_id=ANY(senders))
      OR EXISTS(SELECT 1 FROM public.instagram_dm_start_events start
        WHERE start.id=run.dm_start_event_id AND start.sender_id=ANY(recipients))
      OR EXISTS(SELECT 1 FROM public.flow_api_starts start
        WHERE start.id=run.api_start_id AND (start.sender_id=ANY(senders) OR start.recipient_id=ANY(recipients))))
    AND NOT EXISTS(SELECT 1 FROM public.private_reply_outbox reply WHERE reply.flow_run_id=run.id)
    AND NOT EXISTS(SELECT 1 FROM public.webhook_deliveries delivery WHERE delivery.flow_run_id=run.id)
    AND NOT EXISTS(SELECT 1 FROM public.flow_dm_deliveries dm WHERE dm.flow_run_id=run.id);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_step_runs', affected);
  DELETE FROM public.flow_runs run
  WHERE run.workspace_id=p_workspace AND run.connection_id=p_connection
    AND (EXISTS(SELECT 1 FROM public.instagram_comment_events event
        WHERE event.id=run.event_id AND event.sender_id=ANY(senders))
      OR EXISTS(SELECT 1 FROM public.instagram_dm_start_events start
        WHERE start.id=run.dm_start_event_id AND start.sender_id=ANY(recipients))
      OR EXISTS(SELECT 1 FROM public.flow_api_starts start
        WHERE start.id=run.api_start_id AND (start.sender_id=ANY(senders) OR start.recipient_id=ANY(recipients))))
    AND NOT EXISTS(SELECT 1 FROM public.private_reply_outbox reply WHERE reply.flow_run_id=run.id)
    AND NOT EXISTS(SELECT 1 FROM public.webhook_deliveries delivery WHERE delivery.flow_run_id=run.id)
    AND NOT EXISTS(SELECT 1 FROM public.flow_dm_deliveries dm WHERE dm.flow_run_id=run.id)
    AND NOT EXISTS(SELECT 1 FROM public.flow_step_runs step WHERE step.run_id=run.id);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_runs', affected);
  DELETE FROM public.instagram_dm_start_events start
  WHERE start.workspace_id=p_workspace AND start.connection_id=p_connection AND start.sender_id=ANY(recipients)
    AND NOT EXISTS(SELECT 1 FROM public.flow_runs run WHERE run.dm_start_event_id=start.id);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_start_events', affected);
  -- The person's external starts go after their runs; the request keys stay, so the same key never starts again.
  -- Each kept key's request hash becomes 64 zeros first, as in connection deletion, so the hash no longer ties the
  -- key to the person.
  UPDATE public.flow_api_start_keys k SET request_hash=repeat('0',64)
  FROM public.flow_api_starts start
  WHERE start.workspace_id=p_workspace AND start.connection_id=p_connection
    AND (start.sender_id=ANY(senders) OR start.recipient_id=ANY(recipients))
    AND NOT EXISTS(SELECT 1 FROM public.flow_runs run WHERE run.api_start_id=start.id)
    AND k.workspace_id=start.workspace_id AND k.request_key=start.request_key;
  DELETE FROM public.flow_api_starts start
  WHERE start.workspace_id=p_workspace AND start.connection_id=p_connection
    AND (start.sender_id=ANY(senders) OR start.recipient_id=ANY(recipients))
    AND NOT EXISTS(SELECT 1 FROM public.flow_runs run WHERE run.api_start_id=start.id);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_api_starts', affected);
  -- A comment that arrived after the rows were locked keeps its new reply or flow run and stays for a later run.
  DELETE FROM public.instagram_comment_events event
  WHERE event.workspace_id=p_workspace AND event.connection_id=p_connection AND event.sender_id=ANY(senders)
    AND NOT EXISTS(SELECT 1 FROM public.private_reply_outbox reply WHERE reply.event_id=event.id)
    AND NOT EXISTS(SELECT 1 FROM public.flow_runs run WHERE run.event_id=event.id);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_comment_events', affected);
  DELETE FROM public.channel_consent_state
  WHERE workspace_id=p_workspace AND connection_id=p_connection AND decision='grant'
    AND ((identity_kind='comment_sender' AND identity_value=ANY(senders))
      OR (identity_kind='dm_recipient' AND identity_value=ANY(recipients)));
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('channel_consent_state', affected);
  DELETE FROM public.channel_consent_events event
  WHERE event.workspace_id=p_workspace AND event.connection_id=p_connection AND event.decision='grant'
    AND ((event.identity_kind='comment_sender' AND event.identity_value=ANY(senders))
      OR (event.identity_kind='dm_recipient' AND event.identity_value=ANY(recipients)))
    AND NOT EXISTS(SELECT 1 FROM public.channel_consent_state state WHERE state.last_event_id=event.id);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('channel_consent_events', affected);

  -- The person's active contact rows stay for their months; only the person key is removed. A row keyed by a linked
  -- comment sender is the comment sender's row and is cleared when that sender is in the person's identity set. The
  -- record counts the rows this run cleared.
  UPDATE public.active_contacts SET person_key=NULL
  WHERE workspace_id=p_workspace AND connection_id=p_connection
    AND ((person_key_kind='comment_sender' AND person_key=ANY(senders))
      OR (person_key_kind='dm_recipient' AND person_key=ANY(recipients)));
  GET DIAGNOSTICS affected = ROW_COUNT;

  retained := jsonb_build_object(
    'active_contacts', affected,
    'carried_comment_sender_revokes', carried,
    'channel_consent_events',
    (SELECT count(*) FROM public.channel_consent_events
     WHERE workspace_id=p_workspace AND connection_id=p_connection
       AND ((identity_kind='comment_sender' AND identity_value=ANY(senders))
         OR (identity_kind='dm_recipient' AND identity_value=ANY(recipients)))),
    'channel_consent_state',
    (SELECT count(*) FROM public.channel_consent_state
     WHERE workspace_id=p_workspace AND connection_id=p_connection
       AND ((identity_kind='comment_sender' AND identity_value=ANY(senders))
         OR (identity_kind='dm_recipient' AND identity_value=ANY(recipients))))
  );
  INSERT INTO public.data_deletion_records(workspace_id,connection_id,requested_by,scope,deleted_counts,retained_counts)
  VALUES(p_workspace,p_connection,p_actor,'person',deleted,retained)
  RETURNING * INTO saved;
  RETURN jsonb_build_object(
    'id', saved.id,
    'completed_at', saved.completed_at,
    'deleted_counts', saved.deleted_counts,
    'retained_counts', saved.retained_counts
  );
END $$;
REVOKE ALL ON FUNCTION public.delete_person_data(uuid,uuid,uuid,text,text) FROM PUBLIC;
-- Evidence of a deleted workspace. It has no foreign keys because the workspace and its connections are gone,
-- and it holds only counts, time and the administrator who ran the deletion (see the workspace deletion spec).
CREATE TABLE IF NOT EXISTS workspace_deletion_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_counts jsonb NOT NULL CHECK(jsonb_typeof(deleted_counts)='object')
);

-- Administrator-only: deletes every record of one workspace, including opt-outs and deletion evidence,
-- then the membership and the workspace. The Supabase Auth user is deleted separately by the administrator.
-- It is a SECURITY INVOKER function with EXECUTE revoked from every runtime and API role.
CREATE OR REPLACE FUNCTION public.delete_workspace_data(p_workspace uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  connections uuid[];
  members uuid[];
  owner uuid;
  deleted jsonb := '{}'::jsonb;
  affected bigint;
  saved public.workspace_deletion_records%ROWTYPE;
BEGIN
  IF p_actor IS NULL THEN
    RAISE EXCEPTION 'invalid_actor' USING ERRCODE='AC006';
  END IF;
  PERFORM 1 FROM public.workspaces WHERE id=p_workspace FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'workspace_not_found' USING ERRCODE='AC001';
  END IF;
  -- FOR UPDATE also blocks new rows that reference these connections until this transaction ends.
  SELECT coalesce(array_agg(id ORDER BY id), '{}') INTO connections
  FROM (SELECT id FROM public.instagram_connections WHERE workspace_id=p_workspace ORDER BY id FOR UPDATE) locked;
  IF EXISTS(SELECT 1 FROM public.instagram_connections WHERE id=ANY(connections)
    AND (active OR send_enabled OR access_token_encrypted IS NOT NULL)) THEN
    RAISE EXCEPTION 'connection_active' USING ERRCODE='AC002';
  END IF;
  -- Lock the delivery rows before the check: an uncommitted claim would otherwise still read as pending,
  -- and the DELETE below would remove the row after the claim commits it as sending. NOWAIT refuses
  -- instead of waiting, because a send being finalized holds its row and then waits for a connection lock.
  BEGIN
    PERFORM 1 FROM public.private_reply_outbox WHERE workspace_id=p_workspace ORDER BY id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.instagram_follow_conversations WHERE connection_id=ANY(connections) ORDER BY reply_id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.instagram_manual_replies WHERE workspace_id=p_workspace ORDER BY id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.webhook_deliveries WHERE workspace_id=p_workspace ORDER BY event_id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.campaign_deliveries WHERE workspace_id=p_workspace ORDER BY id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.flow_dm_deliveries WHERE workspace_id=p_workspace ORDER BY id FOR UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'sending_in_progress' USING ERRCODE='AC003';
  END;
  IF EXISTS(SELECT 1 FROM public.private_reply_outbox WHERE workspace_id=p_workspace AND status='sending')
    OR EXISTS(SELECT 1 FROM public.instagram_follow_conversations WHERE connection_id=ANY(connections) AND status='sending')
    OR EXISTS(SELECT 1 FROM public.instagram_manual_replies WHERE workspace_id=p_workspace AND status='sending')
    OR EXISTS(SELECT 1 FROM public.webhook_deliveries WHERE workspace_id=p_workspace AND status='sending')
    OR EXISTS(SELECT 1 FROM public.campaign_deliveries WHERE workspace_id=p_workspace AND status='sending')
    OR EXISTS(SELECT 1 FROM public.flow_dm_deliveries WHERE workspace_id=p_workspace AND status='sending') THEN
    RAISE EXCEPTION 'sending_in_progress' USING ERRCODE='AC003';
  END IF;
  SELECT coalesce(array_agg(user_id ORDER BY user_id), '{}') INTO members
  FROM public.workspace_members WHERE workspace_id=p_workspace;
  -- Only the requesting owner's login is deleted afterwards; other members just lose the workspace.
  SELECT user_id INTO owner FROM public.workspace_members
  WHERE workspace_id=p_workspace AND role='owner' AND removed_at IS NULL;

  -- Children before parents, following the foreign keys; this function body owns the order the multi-user cutover note refers to.
  DELETE FROM public.instagram_manual_reply_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_manual_reply_events', affected);
  DELETE FROM public.instagram_manual_replies WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_manual_replies', affected);
  DELETE FROM public.instagram_inbox_conversation_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_conversation_events', affected);
  DELETE FROM public.instagram_inbox_conversations WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_conversations', affected);
  DELETE FROM public.instagram_inbox_read_state WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_read_state', affected);
  DELETE FROM public.instagram_inbox_label_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_label_events', affected);
  DELETE FROM public.instagram_inbox_conversation_labels WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_conversation_labels', affected);
  DELETE FROM public.instagram_inbox_notes WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_notes', affected);
  DELETE FROM public.instagram_inbox_reminder_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_reminder_events', affected);
  DELETE FROM public.instagram_inbox_reminders WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_reminders', affected);
  DELETE FROM public.workspace_reply_templates WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('workspace_reply_templates', affected);
  -- Keyword rules follow the label events that name them and precede the labels they add.
  DELETE FROM public.instagram_inbox_label_rules WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_label_rules', affected);
  DELETE FROM public.instagram_inbox_labels WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_labels', affected);
  DELETE FROM public.instagram_inbox_handoff_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_handoff_events', affected);
  DELETE FROM public.instagram_inbox_handoffs WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_handoffs', affected);
  DELETE FROM public.instagram_inbox_messages WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_messages', affected);
  DELETE FROM public.instagram_inbox_echoes WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_inbox_echoes', affected);
  DELETE FROM public.instagram_unmatched_replies WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_unmatched_replies', affected);
  DELETE FROM public.instagram_contact_identity_links WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_identity_links', affected);
  DELETE FROM public.instagram_contact_identity_link_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_identity_link_events', affected);

  DELETE FROM public.instagram_contact_automation WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_automation', affected);
  DELETE FROM public.instagram_dm_automation WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_automation', affected);
  DELETE FROM public.instagram_message_reads WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_message_reads', affected);
  DELETE FROM public.instagram_dm_last_inbound WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_last_inbound', affected);
  DELETE FROM public.instagram_dm_profiles WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_profiles', affected);
  DELETE FROM public.instagram_contact_tags WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_tags', affected);
  DELETE FROM public.instagram_contact_field_values WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_field_values', affected);
  -- Target snapshot members, then the snapshots, before the segments they point at.
  DELETE FROM public.instagram_segment_snapshot_members WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_segment_snapshot_members', affected);
  -- Campaign delivery rows point at their runs, and the runs at the approvals, so both go before the approvals.
  DELETE FROM public.campaign_deliveries WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('campaign_deliveries', affected);
  DELETE FROM public.campaign_runs WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('campaign_runs', affected);
  -- Campaign approvals and their audit point at the drafts and snapshots, so they go first.
  DELETE FROM public.campaign_approval_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('campaign_approval_events', affected);
  DELETE FROM public.campaign_approvals WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('campaign_approvals', affected);
  DELETE FROM public.campaign_drafts WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('campaign_drafts', affected);
  DELETE FROM public.instagram_segment_snapshots WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_segment_snapshots', affected);
  DELETE FROM public.instagram_contact_segments WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_segments', affected);
  DELETE FROM public.instagram_contact_fields WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_contact_fields', affected);
  DELETE FROM public.instagram_follow_messages WHERE connection_id=ANY(connections);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_follow_messages', affected);
  DELETE FROM public.instagram_follow_conversations WHERE connection_id=ANY(connections);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_follow_conversations', affected);
  DELETE FROM public.instagram_message_receipts WHERE connection_id=ANY(connections);
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_message_receipts', affected);
  DELETE FROM public.private_reply_outbox WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('private_reply_outbox', affected);
  -- Webhook deliveries point at flow runs, flows and endpoints, so they and their audit go first.
  DELETE FROM public.webhook_redelivery_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('webhook_redelivery_events', affected);
  DELETE FROM public.webhook_deliveries WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('webhook_deliveries', affected);
  DELETE FROM public.webhook_signing_keys WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('webhook_signing_keys', affected);
  DELETE FROM public.webhook_endpoints WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('webhook_endpoints', affected);
  -- Flow runs follow the replies that point at them and precede the versions they are pinned to.
  DELETE FROM public.flow_dm_deliveries WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_dm_deliveries', affected);
  DELETE FROM public.flow_step_runs WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_step_runs', affected);
  DELETE FROM public.flow_runs WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_runs', affected);
  -- DM start events point at the flow versions deleted next.
  DELETE FROM public.instagram_dm_start_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_dm_start_events', affected);
  -- External starts point at the flow versions and the API keys deleted later, and at their request keys.
  DELETE FROM public.flow_api_starts WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_api_starts', affected);
  DELETE FROM public.flow_api_start_keys WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_api_start_keys', affected);
  UPDATE public.flows SET enabled=false,published_version_id=NULL WHERE workspace_id=p_workspace;
  DELETE FROM public.flow_versions WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flow_versions', affected);
  DELETE FROM public.flows WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('flows', affected);
  DELETE FROM public.channel_consent_state WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('channel_consent_state', affected);
  DELETE FROM public.channel_consent_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('channel_consent_events', affected);
  DELETE FROM public.instagram_comment_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_comment_events', affected);
  DELETE FROM public.instagram_comment_rules WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_comment_rules', affected);
  DELETE FROM public.data_deletion_records WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('data_deletion_records', affected);
  DELETE FROM public.instagram_connections WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_connections', affected);
  DELETE FROM public.instagram_oauth_states WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('instagram_oauth_states', affected);
  -- API key audit points at the keys.
  DELETE FROM public.api_key_events WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('api_key_events', affected);
  DELETE FROM public.api_keys WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('api_keys', affected);
  DELETE FROM public.workspace_invites WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('workspace_invites', affected);
  DELETE FROM public.workspace_members WHERE workspace_id=p_workspace;
  GET DIAGNOSTICS affected = ROW_COUNT;
  deleted := deleted || jsonb_build_object('workspace_members', affected);
  DELETE FROM public.workspaces WHERE id=p_workspace;
  -- The workspace's active contact rows have no foreign key and stay for their months without a person key.
  UPDATE public.active_contacts SET person_key=NULL WHERE workspace_id=p_workspace AND person_key IS NOT NULL;

  INSERT INTO public.workspace_deletion_records(workspace_id,requested_by,deleted_counts)
  VALUES(p_workspace,p_actor,deleted)
  RETURNING * INTO saved;
  -- The owner ID is the one Auth user the administrator deletes; member IDs are informational. Neither is stored.
  RETURN jsonb_build_object(
    'id', saved.id,
    'completed_at', saved.completed_at,
    'deleted_counts', saved.deleted_counts,
    'member_user_ids', to_jsonb(members),
    'owner_user_id', owner
  );
END $$;
REVOKE ALL ON FUNCTION public.delete_workspace_data(uuid,uuid) FROM PUBLIC;

-- Service-wide operations state (#59): one row per scheduled step and one per alert; no workspace data.
CREATE TABLE IF NOT EXISTS scheduled_steps (
  name text PRIMARY KEY CHECK(name ~ '^[a-z][a-z0-9_]{0,63}$'),
  last_success_at timestamptz,
  last_failure_at timestamptz,
  failure_code text CHECK(failure_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  alert_active boolean NOT NULL DEFAULT false,
  alert_changed_at timestamptz,
  alert_seen_count bigint CHECK(alert_seen_count>=0)
);

-- Expired Instagram OAuth states (#173). OAuth completion and the invite move check already ignore a state
-- whose expires_at has passed, so removing it changes no behavior. Server roles have no table DELETE, so the
-- Cloudflare cron removes them through this administrator-owned function, at most 1,000 rows per call; the
-- next run removes the rest. SKIP LOCKED leaves a row that another transaction holds for a later run.
CREATE OR REPLACE FUNCTION public.delete_expired_oauth_states()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH gone AS (
    DELETE FROM public.instagram_oauth_states
    WHERE state_hash IN (
      SELECT state_hash FROM public.instagram_oauth_states
      WHERE expires_at<=now()
      LIMIT 1000
      FOR UPDATE SKIP LOCKED
    )
    RETURNING 1
  )
  SELECT count(*)::integer FROM gone
$$;
REVOKE ALL ON FUNCTION public.delete_expired_oauth_states() FROM PUBLIC;
