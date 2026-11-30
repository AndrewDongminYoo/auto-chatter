import assert from "node:assert/strict";
import { test } from "node:test";
import { instagramAdapter, partitionInstagramEvents } from "./channel-adapter.ts";
import { parseMessageEvents } from "./message-events.ts";
import { parseMessageReadEvents } from "./message-reads.ts";
import { parseMessageUpdates } from "./message-updates.ts";

// Echoes and edits of the Instagram webhook (#20). The shapes follow Meta's webhook examples, with numeric IDs.
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const body = (...events: unknown[]) => bytes({ object: "instagram", entry: [{ id: "123", time: 1569262486134, messaging: events }] });
const at = 1569262485349;
const edit = (fields: Record<string, unknown> = {}, envelope: Record<string, unknown> = {}) => ({
  sender: { id: "900" },
  recipient: { id: "123" },
  timestamp: at,
  message_edit: { mid: "m-1", text: "edited", num_edit: 1, ...fields },
  ...envelope,
});
const echo = (message: Record<string, unknown>, envelope: Record<string, unknown> = {}) => ({
  sender: { id: "123" },
  recipient: { id: "900" },
  timestamp: at,
  message: { mid: "e-1", is_echo: true, ...message },
  ...envelope,
});

test("an edit of the person's message becomes one edit with its num_edit", () => {
  assert.deepEqual(parseMessageUpdates(body(edit())), {
    echoes: [],
    edits: [{ accountId: "123", senderId: "900", messageId: "m-1", text: "edited", editCount: 1 }],
  });
  assert.equal(parseMessageUpdates(body(edit({ num_edit: 0 }))).edits[0]?.editCount, 0);
});

test("malformed edits are skipped without failing the body", () => {
  const malformed = [
    edit({}, { sender: { id: "123" } }),
    edit({}, { sender: { id: "abc" } }),
    edit({}, { recipient: { id: "999" } }),
    edit({}, { timestamp: -1 }),
    edit({ mid: "" }),
    edit({ mid: "x".repeat(513) }),
    edit({ text: 7 }),
    edit({ text: "x".repeat(10001) }),
    edit({ text: "nul\u0000" }),
    edit({ text: "lone \ud800" }),
    edit({ num_edit: -1 }),
    edit({ num_edit: 1.5 }),
    edit({ num_edit: "2" }),
    edit({ num_edit: 2147483648 }),
    edit({ num_edit: undefined }),
    edit({}, { is_self: true }),
  ];
  assert.deepEqual(
    parseMessageUpdates(body(...malformed, edit({ mid: "m-ok" }))).edits.map((item) => item.messageId),
    ["m-ok"],
  );
  assert.equal(parseMessageUpdates(body(edit({ text: "x".repeat(10000) }))).edits.length, 1);
  // A leading U+FEFF is storable text, so the edit and the echo are kept with it.
  assert.equal(parseMessageUpdates(body(edit({ text: "\uFEFFedited" }))).edits[0]?.text, "\uFEFFedited");
  assert.equal(parseMessageUpdates(body(echo({ text: "\uFEFFsent" }))).echoes[0]?.text, "\uFEFFsent");
});

test("echoes keep their text, attachment kinds and titles without media, and unsupported echoes", () => {
  const updates = parseMessageUpdates(
    body(
      echo({ text: "보낸 답장", attachments: [{ type: "image", payload: { url: "https://cdn.example/a.jpg" } }] }),
      echo({ mid: "e-2", attachments: [{ type: "ig_reel", payload: { url: "https://cdn.example/r", title: "릴스", reel_video_id: "77" } }, { type: "new_kind" }] }),
      echo({ mid: "e-3", is_unsupported: true }),
      echo({ mid: "e-4" }),
    ),
  );
  assert.deepEqual(updates.echoes, [
    { accountId: "123", recipientId: "900", messageId: "e-1", timestamp: new Date(at), text: "보낸 답장", content: "text", attachments: [{ type: "image" }] },
    { accountId: "123", recipientId: "900", messageId: "e-2", timestamp: new Date(at), text: "", content: "attachment", attachments: [{ type: "ig_reel", title: "릴스" }, { type: "other" }] },
    { accountId: "123", recipientId: "900", messageId: "e-3", timestamp: new Date(at), text: "", content: "unsupported" },
  ]);
  assert.doesNotMatch(JSON.stringify(updates), /cdn\.example|reel_video_id|"77"/);
});

test("an echo needs the account as sender and a person as recipient, and is_self stays dropped", () => {
  const malformed = [
    echo({ text: "x" }, { sender: { id: "900" } }),
    echo({ text: "x" }, { sender: undefined }),
    echo({ text: "x" }, { recipient: { id: "123" } }),
    echo({ text: "x" }, { recipient: { id: "page" } }),
    echo({ text: "x" }, { recipient: { id: "9".repeat(41) } }),
    echo({ text: "x" }, { recipient: undefined }),
    echo({ text: "x" }, { is_self: true }),
    echo({ text: "x", is_echo: false }),
    echo({ text: "x", mid: 5 }),
    echo({ text: 5 }),
    echo({ text: "nul\u0000" }),
    echo({ text: "lone \udc00" }),
    echo({ text: "x".repeat(10001) }),
  ];
  assert.deepEqual(parseMessageUpdates(body(...malformed)).echoes, []);
});

test("an echo unsend may name only the message; a named envelope must be the account and a person", () => {
  const updates = parseMessageUpdates(
    body(
      echo({ is_deleted: true }),
      { timestamp: at, message: { mid: "e-2", is_echo: true, is_deleted: true } },
      echo({ mid: "e-3", is_deleted: true }, { sender: { id: "901" } }),
      echo({ mid: "e-4", is_deleted: true }, { recipient: { id: "123" } }),
      echo({ mid: "e-5", is_deleted: true }, { recipient: { id: "x" } }),
    ),
  );
  assert.deepEqual(
    updates.echoes.map((item) => [item.messageId, item.recipientId, item.content]),
    [
      ["e-1", "900", "deleted"],
      ["e-2", "", "deleted"],
    ],
  );
});

test("echoes and edits never become inbound DMs, channel events or reads", () => {
  const events = [echo({ text: "보낸 답장" }), echo({ mid: "e-2", is_deleted: true }), edit()];
  assert.deepEqual(parseMessageEvents(body(...events)), []);
  assert.deepEqual(partitionInstagramEvents(instagramAdapter.decodeWebhook(body(...events))), { comments: [], messages: [] });
  assert.deepEqual(parseMessageReadEvents(body(...events)), []);
  // An inbound DM and its withdrawal are not updates.
  const inbound = [
    { sender: { id: "900" }, recipient: { id: "123" }, timestamp: at, message: { mid: "m-1", text: "hi" } },
    { sender: { id: "900" }, recipient: { id: "123" }, timestamp: at, message: { mid: "m-1", is_deleted: true } },
  ];
  assert.deepEqual(parseMessageUpdates(body(...inbound)), { echoes: [], edits: [] });
});

test("an invalid body throws like the other parsers", () => {
  assert.throws(() => parseMessageUpdates(bytes({ object: "page", entry: [] })), /Invalid Instagram webhook payload/);
  assert.throws(() => parseMessageUpdates(new Uint8Array([0xff])));
});
