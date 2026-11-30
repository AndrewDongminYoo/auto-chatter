import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Pool } from "pg";
import { ingestMessages } from "./follow-flow.ts";
import { parseMessageEvents } from "./message-events.ts";
import { ingestMessageUpdates, parseMessageUpdates } from "./message-updates.ts";
import { manualReplyStatus } from "./manual-reply-worker.ts";
import { inboxEchoes, inboxMessages, listInbox } from "../app/inbox.ts";
import { seedWorkspace } from "../app/workspace-fixture.ts";
import { resetTestSchema } from "../test-schema.ts";

// Message edits and outbound echoes in the inbox (#20, docs/specs/2026-11-30-instagram-inbox-echoes-edits.md).
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for database tests");
const testUrl = new URL(databaseUrl);
if (testUrl.pathname !== "/automations_test" || !["127.0.0.1", "localhost"].includes(testUrl.hostname)) throw new Error("Database tests require a local automations_test database");

const pool = new Pool({ connectionString: databaseUrl });
const W = "11111111-1111-4111-8111-111111111111";
const C = "22222222-2222-4222-8222-222222222222";
const OFF = "33333333-3333-4333-8333-333333333333";
const user = { id: "44444444-4444-4444-8444-444444444444", email: "owner@example.test" };
const account = "100";

before(async () => {
  await resetTestSchema(pool);
});
after(async () => {
  await pool.end();
});
beforeEach(async () => {
  await pool.query("TRUNCATE workspaces, workspace_deletion_records, active_contacts CASCADE");
  await pool.query("INSERT INTO workspaces(id) VALUES($1)", [W]);
  await pool.query("INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$2)", [W, user.id]);
  await pool.query(
    `INSERT INTO instagram_connections(id,workspace_id,account_id,active,send_enabled,inbox_enabled,inbox_enabled_at)
     VALUES($1,$2,$3,true,true,true,now()-interval '1 day'),($4,$2,'200',true,true,false,NULL)`,
    [C, W, account, OFF],
  );
});

const body = (messaging: unknown[], entry = account) => Buffer.from(JSON.stringify({ object: "instagram", entry: [{ id: entry, messaging }] }));
const inbound = (sender: string, message: Record<string, unknown>, entry = account) => ({ sender: { id: sender }, recipient: { id: entry }, timestamp: Date.now() - 1000, message });
const edit = (sender: string, mid: string, text: string, num: number, entry = account) => ({ sender: { id: sender }, recipient: { id: entry }, timestamp: Date.now() - 500, message_edit: { mid, text, num_edit: num } });
const echo = (recipient: string, message: Record<string, unknown>, entry = account, timestamp = Date.now() - 1000) => ({ sender: { id: entry }, recipient: { id: recipient }, timestamp, message: { is_echo: true, ...message } });

// The webhook order of src/instagram/http.ts and src/cloudflare/index.ts: the inbound DMs commit first, then the updates.
async function deliver(messaging: unknown[], entry = account) {
  const payload = body(messaging, entry);
  await ingestMessages(pool, parseMessageEvents(payload));
  await ingestMessageUpdates(pool, parseMessageUpdates(payload));
}

async function messages(recipient = "901") {
  return (await pool.query("SELECT message_id,text,kind,edit_count,deleted_at IS NOT NULL AS deleted FROM instagram_inbox_messages WHERE recipient_id=$1 ORDER BY id", [recipient])).rows;
}
async function echoes() {
  return (await pool.query("SELECT connection_id::text,recipient_id,message_id,text,kind,attachments,deleted_at IS NOT NULL AS deleted FROM instagram_inbox_echoes ORDER BY id")).rows;
}
// Everything an inbound DM writes outside the inbox messages: the window, the ledger, label rules, triggers, reopen.
async function sideEffects() {
  return (
    await pool.query(
      `SELECT (SELECT coalesce(jsonb_agg(jsonb_build_array(recipient_id,last_message_at) ORDER BY recipient_id),'[]') FROM instagram_dm_last_inbound) AS window,
         (SELECT count(*)::int FROM active_contacts) AS ledger,
         (SELECT count(*)::int FROM instagram_inbox_label_events) AS label_events,
         (SELECT count(*)::int FROM instagram_dm_start_events) AS starts,
         (SELECT count(*)::int FROM instagram_unmatched_replies) AS kept,
         (SELECT count(*)::int FROM instagram_inbox_conversation_events) AS reopens`,
    )
  ).rows[0];
}

test("an edit keeps only the latest text, and duplicate or out-of-order edits converge on the highest num_edit", async () => {
  await deliver([inbound("901", { mid: "t1", text: "first" })]);
  await deliver([edit("901", "t1", "second", 2)]);
  await deliver([edit("901", "t1", "older edit", 1), edit("901", "t1", "second again", 2)]);
  assert.deepEqual(await messages(), [{ message_id: "t1", text: "second", kind: "text", edit_count: 2, deleted: false }]);
  await deliver([edit("901", "t1", "third", 3)]);
  assert.deepEqual(await messages(), [{ message_id: "t1", text: "third", kind: "text", edit_count: 3, deleted: false }]);
  // Search finds the edited text and the list previews it.
  assert.equal((await listInbox(pool, user, new URLSearchParams({ q: "first" }))).conversations.length, 0);
  assert.equal((await listInbox(pool, user, new URLSearchParams({ q: "third" }))).conversations[0]?.last_message_preview, "third");
  const page = await inboxMessages(pool, user, C, "901", new URLSearchParams());
  assert.deepEqual(
    page.messages.map((row) => [row.text, row.edit_count]),
    [["third", 3]],
  );
});

test("an original and its edit in one body store the edited text", async () => {
  await deliver([inbound("901", { mid: "t1", text: "typo" }), edit("901", "t1", "fixed", 1)]);
  assert.deepEqual(await messages(), [{ message_id: "t1", text: "fixed", kind: "text", edit_count: 1, deleted: false }]);
});

test("an edit applies only to the same sender's stored typed DM on the account", async () => {
  await deliver([inbound("901", { mid: "t1", text: "mine" })]);
  // Another sender, another account, and an account without that message change nothing.
  await deliver([edit("902", "t1", "forged", 5)]);
  await deliver([edit("901", "t1", "other account", 5, "200")], "200");
  assert.deepEqual(await messages(), [{ message_id: "t1", text: "mine", kind: "text", edit_count: null, deleted: false }]);
});

test("an edit of an unknown original is dropped, and the late original keeps its first text", async () => {
  await deliver([edit("901", "t1", "edited before", 1)]);
  assert.deepEqual(await messages(), []);
  await deliver([inbound("901", { mid: "t1", text: "original" })]);
  assert.deepEqual(await messages(), [{ message_id: "t1", text: "original", kind: "text", edit_count: null, deleted: false }]);
});

test("an edit never revives a withdrawn message and never changes a non-text message", async () => {
  await deliver([
    inbound("901", { mid: "t1", text: "withdrawn" }),
    inbound("901", { mid: "a1", attachments: [{ type: "image" }] }),
    inbound("901", { mid: "u1", is_unsupported: true }),
    { sender: { id: "901" }, recipient: { id: account }, timestamp: Date.now() - 1000, message: { mid: "d1", is_deleted: true } },
  ]);
  await deliver([inbound("901", { mid: "t1", is_deleted: true })]);
  await pool.query(
    `INSERT INTO instagram_inbox_messages(workspace_id,connection_id,recipient_id,message_id,text,kind,message_at)
     VALUES($1,$2,'901','p1','버튼','postback',now())`,
    [W, C],
  );
  await deliver(["t1", "a1", "u1", "d1", "p1"].map((mid) => edit("901", mid, "edited", 1)));
  assert.deepEqual(await messages(), [
    { message_id: "t1", text: "", kind: "text", edit_count: null, deleted: true },
    { message_id: "a1", text: "", kind: "attachment", edit_count: null, deleted: false },
    { message_id: "u1", text: "", kind: "unsupported", edit_count: null, deleted: false },
    { message_id: "d1", text: "", kind: "deleted", edit_count: null, deleted: true },
    { message_id: "p1", text: "버튼", kind: "postback", edit_count: null, deleted: false },
  ]);
  // The edit CHECK keeps a count off every kind but text.
  await assert.rejects(pool.query("UPDATE instagram_inbox_messages SET edit_count=1 WHERE message_id='a1'"), /instagram_inbox_messages_edit/);
  await assert.rejects(pool.query("UPDATE instagram_inbox_messages SET edit_count=-1 WHERE message_id='t1'"), /instagram_inbox_messages_edit/);
});

test("an edit opens no window, writes no ledger row and reaches no automation", async () => {
  await deliver([inbound("901", { mid: "t1", text: "hello" })]);
  await pool.query("INSERT INTO instagram_inbox_conversations(workspace_id,connection_id,recipient_id,status,version) VALUES($1,$2,'901','closed',1)", [W, C]);
  const labelId = (await pool.query("INSERT INTO instagram_inbox_labels(workspace_id,name,created_by) VALUES($1,'vip',$2) RETURNING id", [W, user.id])).rows[0].id;
  await pool.query("INSERT INTO instagram_inbox_label_rules(workspace_id,label_id,match_mode,keywords,created_by,updated_by) VALUES($1,$2,'contains','{vip}',$3,$3)", [W, labelId, user.id]);
  // The same rule labels a new typed DM, so the edit below would match it if it reached the label rules.
  await deliver([inbound("902", { mid: "t2", text: "vip" })]);
  const effects = await sideEffects();
  assert.equal(effects.label_events, 1);
  const window = await manualReplyStatus(pool, { workspace_id: W, connection_id: C, recipient_id: "901" });
  await deliver([edit("901", "t1", "vip please", 1)]);
  assert.deepEqual(await sideEffects(), effects);
  assert.equal((await pool.query("SELECT status FROM instagram_inbox_conversations WHERE recipient_id='901'")).rows[0].status, "closed");
  assert.deepEqual((await manualReplyStatus(pool, { workspace_id: W, connection_id: C, recipient_id: "901" })).window_expires_at, window.window_expires_at);
});

test("echoes are stored apart from inbound DMs and open no window, ledger row, conversation or automation", async () => {
  await deliver([inbound("901", { mid: "t1", text: "question" })]);
  const effects = await sideEffects();
  const listed = await listInbox(pool, user, new URLSearchParams());
  await deliver([
    echo("901", { mid: "e1", text: "answer from the app", attachments: [{ type: "image", payload: { url: "https://cdn.example/a.jpg" } }] }),
    echo("901", { mid: "e2", attachments: [{ type: "share", payload: { url: "https://cdn.example/p", title: "게시물" } }] }),
    echo("901", { mid: "e3", is_unsupported: true }),
    // An echo-only conversation.
    echo("909", { mid: "e4", text: "cold outreach" }),
  ]);
  assert.deepEqual(await echoes(), [
    { connection_id: C, recipient_id: "901", message_id: "e1", text: "answer from the app", kind: "text", attachments: [{ type: "image" }], deleted: false },
    { connection_id: C, recipient_id: "901", message_id: "e2", text: "", kind: "attachment", attachments: [{ type: "share", title: "게시물" }], deleted: false },
    { connection_id: C, recipient_id: "901", message_id: "e3", text: "", kind: "unsupported", attachments: null, deleted: false },
    { connection_id: C, recipient_id: "909", message_id: "e4", text: "cold outreach", kind: "text", attachments: null, deleted: false },
  ]);
  const dump = await pool.query("SELECT row_to_json(e)::text AS row FROM instagram_inbox_echoes e");
  for (const row of dump.rows) assert.doesNotMatch(row.row, /cdn\.example/);
  assert.deepEqual(await messages(), [{ message_id: "t1", text: "question", kind: "text", edit_count: null, deleted: false }]);
  assert.deepEqual(await sideEffects(), effects);
  // The list, its counts, its order and its preview read inbound DMs only, and an echo-only person is not listed.
  const after = await listInbox(pool, user, new URLSearchParams());
  assert.deepEqual(
    after.conversations.map((row) => [row.recipient_id, row.message_count, row.unread_count, row.last_message_preview, row.last_message_at]),
    listed.conversations.map((row) => [row.recipient_id, row.message_count, row.unread_count, row.last_message_preview, row.last_message_at]),
  );
  assert.equal((await manualReplyStatus(pool, { workspace_id: W, connection_id: C, recipient_id: "909" })).window_expires_at, null);
  // The conversation view carries them in their own array, newest first.
  const page = await inboxEchoes(pool, user, C, "901", new URLSearchParams());
  assert.deepEqual(
    page.echoes.map((row) => [row.message_id, row.kind]),
    [
      ["e3", "unsupported"],
      ["e2", "attachment"],
      ["e1", "text"],
    ],
  );
  assert.equal(page.before, null);
  assert.deepEqual(
    (await inboxMessages(pool, user, C, "901", new URLSearchParams())).messages.map((row) => row.message_id),
    ["t1"],
  );
  // A redelivered echo stores nothing new.
  await deliver([echo("901", { mid: "e1", text: "changed" })]);
  assert.equal((await echoes())[0].text, "answer from the app");
});

test("an echo is stored only under the inbox storage gate, and never one dated more than a minute ahead", async () => {
  await deliver([echo("901", { mid: "off", text: "x" }, "200")], "200");
  await deliver([echo("901", { mid: "ahead", text: "x" }, account, Date.now() + 120000)]);
  await deliver([echo("901", { mid: "before-enable", text: "x" }, account, Date.now() - 3 * 86400000)]);
  assert.deepEqual(await echoes(), []);
});

test("an echo unsend clears the echo, and one that arrives first keeps the late echo out", async () => {
  await deliver([echo("901", { mid: "e1", text: "oops", attachments: [{ type: "image" }] })]);
  await deliver([echo("901", { mid: "e1", is_deleted: true })]);
  await deliver([echo("901", { mid: "e2", is_deleted: true })]);
  await deliver([echo("901", { mid: "e2", text: "late echo" })]);
  // An unsend that names nothing but the message clears stored copies. One that arrives first stores a 'deleted' row
  // without a recipient, which no conversation shows; the late echo fills in the recipient and stores no content.
  await deliver([echo("901", { mid: "e3", text: "kept until unsent" })]);
  await deliver([
    { timestamp: Date.now() - 1000, message: { mid: "e3", is_echo: true, is_deleted: true } },
    { timestamp: Date.now() - 1000, message: { mid: "e4", is_echo: true, is_deleted: true } },
    { timestamp: Date.now() - 1000, message: { mid: "e5", is_echo: true, is_deleted: true } },
  ]);
  const rows = async () => (await echoes()).map((row) => [row.message_id, row.recipient_id, row.text, row.kind, row.attachments, row.deleted]);
  const settled = [
    ["e1", "901", "", "text", null, true],
    ["e2", "901", "", "deleted", null, true],
    ["e3", "901", "", "text", null, true],
  ];
  assert.deepEqual(await rows(), [...settled, ["e4", null, "", "deleted", null, true], ["e5", null, "", "deleted", null, true]]);
  await deliver([echo("901", { mid: "e4", text: "late echo", attachments: [{ type: "image" }] })]);
  await deliver([echo("901", { mid: "e4", text: "redelivered" }), echo("902", { mid: "e5", is_deleted: true })]);
  assert.deepEqual(await rows(), [...settled, ["e4", "901", "", "deleted", null, true], ["e5", "902", "", "deleted", null, true]]);
  // An inbound withdrawal of the same ID never clears an echo, and an echo unsend never clears an inbound DM.
  await deliver([inbound("901", { mid: "t1", text: "inbound" })]);
  await deliver([echo("901", { mid: "t1", is_deleted: true })]);
  assert.deepEqual(await messages(), [{ message_id: "t1", text: "inbound", kind: "text", edit_count: null, deleted: false }]);
});

// A recipient-less unsend takes its ID before later echoes of the conversation. When the late echo names the recipient,
// the row must take a new ID, or a client that already paged past the old ID would never see the unsend notice.
test("a late echo gives a recipient-less unsend a new ID, so the cursor never skips it", async () => {
  await deliver([{ timestamp: Date.now() - 1000, message: { mid: "u1", is_echo: true, is_deleted: true } }]);
  for (let index = 0; index < 51; index++) await deliver([echo("901", { mid: `e${index}`, text: `echo ${index}` })]);
  const page = await inboxEchoes(pool, user, C, "901", new URLSearchParams());
  assert.equal(page.echoes.length, 50);
  assert.ok(page.before);
  await deliver([echo("901", { mid: "u1", text: "late echo" })]);
  const latest = await inboxEchoes(pool, user, C, "901", new URLSearchParams());
  assert.equal(latest.echoes[0]?.message_id, "u1");
  assert.ok(latest.echoes[0]?.deleted_at);
  // Its new ID is above every ID the client already read, so the older page holds only the echo it held before.
  const older = await inboxEchoes(pool, user, C, "901", new URLSearchParams({ before: page.before! }));
  assert.deepEqual(
    older.echoes.map((row) => row.message_id),
    ["e0"],
  );
  assert.ok(BigInt(latest.echoes[0]!.id) > BigInt(page.echoes[0]!.id));
});

test("the echo content CHECK refuses text on content-only kinds and a deleted row with content", async () => {
  const insert = (kind: string, text: string, attachments: string | null, deleted = false) =>
    pool.query(
      `INSERT INTO instagram_inbox_echoes(workspace_id,connection_id,recipient_id,message_id,text,kind,message_at,attachments,deleted_at)
       VALUES($1,$2,'901',gen_random_uuid()::text,$3,$4,now(),$5::jsonb,$6)`,
      [W, C, text, kind, attachments, deleted ? new Date() : null],
    );
  for (const [kind, text, attachments, deleted] of [
    ["attachment", "text", '[{"type":"image"}]', false],
    ["attachment", "", null, false],
    ["unsupported", "text", null, false],
    ["deleted", "", null, false],
    ["text", "still here", null, true],
    ["text", "hi", "[]", false],
  ] as const)
    await assert.rejects(insert(kind, text, attachments, deleted), /instagram_inbox_echoes_content/, `${kind} ${text} ${attachments} ${deleted}`);
  await assert.rejects(insert("postback", "", null), /instagram_inbox_echoes_kind_check/);
  await insert("text", "hi", '[{"type":"image"}]');
  // Only a 'deleted' row may lack a recipient.
  const withoutRecipient = (kind: string, deleted: boolean) =>
    pool.query(
      `INSERT INTO instagram_inbox_echoes(workspace_id,connection_id,recipient_id,message_id,text,kind,message_at,deleted_at)
       VALUES($1,$2,NULL,gen_random_uuid()::text,'',$3,now(),$4)`,
      [W, C, kind, deleted ? new Date() : null],
    );
  await assert.rejects(withoutRecipient("unsupported", false), /instagram_inbox_echoes_content/);
  await withoutRecipient("deleted", true);
});

test("the echoes route pages by its own cursor and checks its input", async () => {
  for (let index = 0; index < 52; index++) await deliver([echo("901", { mid: `e${index}`, text: `echo ${index}` })]);
  const first = await inboxEchoes(pool, user, C, "901", new URLSearchParams());
  assert.equal(first.echoes.length, 50);
  assert.equal(first.echoes[0]?.message_id, "e51");
  assert.ok(first.before);
  const second = await inboxEchoes(pool, user, C, "901", new URLSearchParams({ before: first.before! }));
  assert.deepEqual(
    second.echoes.map((row) => row.message_id),
    ["e1", "e0"],
  );
  assert.equal(second.before, null);
  for (const query of [new URLSearchParams({ before: "0" }), new URLSearchParams({ after: "1" })]) await assert.rejects(inboxEchoes(pool, user, C, "901", query), /invalid_inbox_query/);
  await assert.rejects(inboxEchoes(pool, user, "not-a-uuid", "901", new URLSearchParams()), /invalid_inbox_query/);
  await assert.rejects(inboxEchoes(pool, user, "55555555-5555-4555-8555-555555555555", "901", new URLSearchParams()), /connection_not_found/);
});

// Every send table's provider message ID hides its echo, whichever of the two the database stored first.
test("an echo of a message the service sent never shows twice, in either order", async () => {
  await pool.query("TRUNCATE workspaces, workspace_deletion_records CASCADE");
  const workspace = "a1111111-1111-4111-8111-111111111111";
  const connection = "a5555555-5555-4555-8555-555555555555";
  const owner = "17841400000000001";
  const member = { id: "a3333333-3333-4333-8333-333333333333", email: "seed@example.test" };
  await seedWorkspace(pool, workspace, member.id, connection, owner);
  await pool.query("UPDATE instagram_connections SET active=true,inbox_enabled=true,inbox_enabled_at=now()-interval '1 day' WHERE id=$1", [connection]);
  await pool.query("TRUNCATE instagram_inbox_echoes");
  const sends: [string, string][] = [
    ["private_reply_outbox", "UPDATE private_reply_outbox SET provider_message_id=$2 WHERE connection_id=$1 AND status='sent'"],
    ["instagram_follow_conversations", "UPDATE instagram_follow_conversations SET provider_message_id=$2 WHERE connection_id=$1"],
    ["instagram_follow_messages", "UPDATE instagram_follow_messages SET provider_message_id=$2 WHERE connection_id=$1"],
    ["instagram_manual_replies", "UPDATE instagram_manual_replies SET status='sent',provider_message_id=$2,sent_at=now() WHERE connection_id=$1"],
    ["flow_dm_deliveries", "UPDATE flow_dm_deliveries SET status='sent',attempt_id=gen_random_uuid(),attempt_started_at=now(),provider_message_id=$2,sent_at=now() WHERE connection_id=$1"],
    ["campaign_deliveries", "UPDATE campaign_deliveries SET status='sent',attempt_id=gen_random_uuid(),attempt_started_at=now(),provider_message_id=$2,sent_at=now() WHERE connection_id=$1"],
  ];
  const shown = async () => (await inboxEchoes(pool, member, connection, "900", new URLSearchParams())).echoes.map((row) => row.message_id).sort();
  // The send recorded its ID first, then the echo arrived.
  for (const [table, sql] of sends) {
    await pool.query(sql, [connection, `${table}-first`]);
    await deliver([echo("900", { mid: `${table}-first`, text: "service send" }, owner)], owner);
  }
  await deliver([echo("900", { mid: "app-only", text: "typed in the Instagram app" }, owner)], owner);
  assert.deepEqual(await shown(), ["app-only"]);
  // The echo arrived first, while the send had not recorded its ID yet. Each send row then records the later ID in place
  // of the first one, so only the later echoes are under test from here.
  const later = async () => (await shown()).filter((id) => id.endsWith("-later"));
  for (const [table] of sends) await deliver([echo("900", { mid: `${table}-later`, text: "service send" }, owner)], owner);
  assert.equal((await later()).length, sends.length);
  for (const [table, sql] of sends) await pool.query(sql, [connection, `${table}-later`]);
  assert.deepEqual(await later(), []);
});

// Runs ingestMessageUpdates and holds its transaction just before COMMIT, after its INSERT allocated the echo ID.
function updatesHeldBeforeCommit(messaging: unknown[]) {
  let reached!: () => void;
  let release!: () => void;
  const atCommit = new Promise<void>((resolve) => (reached = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const connect = async () => {
    const client = await pool.connect();
    return new Proxy(client, {
      get(target, key) {
        if (key === "query")
          return async (text: string, values?: unknown[]) => {
            if (text === "COMMIT") {
              reached();
              await released;
            }
            return target.query(text, values);
          };
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  const done = ingestMessageUpdates({ connect } as unknown as Pool, parseMessageUpdates(body(messaging)));
  return { done, atCommit, release };
}

// Returns true once `operation` finished without any backend waiting for a lock, false once one waits.
async function finishedWithoutWaiting(operation: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void operation.finally(() => (settled = true)).catch(() => undefined);
  for (let attempt = 0; attempt < 200 && !settled; attempt += 1) {
    const waiting = await pool.query("SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE wait_event_type='Lock' AND datname=current_database()");
    if (waiting.rows[0].waiting >= 1) return false;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return settled;
}

// The echoes route pages by `id < before`, so the echoes of one conversation must commit in ID order: a higher ID that
// committed before a lower one would let a page end on it and the next page skip the lower one.
test("an echo of one conversation waits for an uncommitted earlier echo, so the cursor never skips it", async () => {
  const held = updatesHeldBeforeCommit([echo("901", { mid: "earlier", text: "earlier" })]);
  let later: Promise<void> | undefined;
  let waited: boolean;
  try {
    await Promise.race([held.atCommit, held.done.then(() => assert.fail("the earlier echo committed without reaching COMMIT"))]);
    later = deliver([echo("901", { mid: "later", text: "later" })]);
    waited = !(await finishedWithoutWaiting(later));
    // While the earlier echo is uncommitted, no committed echo of the conversation has a higher ID than it.
    assert.deepEqual(
      (await echoes()).map((row) => row.message_id),
      [],
    );
  } finally {
    held.release();
  }
  await held.done;
  await later;
  assert.ok(waited, "the later echo did not wait for the earlier one");
  assert.deepEqual(
    (await inboxEchoes(pool, user, C, "901", new URLSearchParams())).echoes.map((row) => row.message_id),
    ["later", "earlier"],
  );
});

test("echoes of different conversations do not wait on each other", async () => {
  const held = updatesHeldBeforeCommit([echo("901", { mid: "held", text: "held" })]);
  try {
    await Promise.race([held.atCommit, held.done.then(() => assert.fail("the held echo committed without reaching COMMIT"))]);
    assert.equal(await finishedWithoutWaiting(deliver([echo("902", { mid: "elsewhere", text: "elsewhere" })])), true);
  } finally {
    held.release();
  }
  await held.done;
  assert.equal((await echoes()).length, 2);
});
