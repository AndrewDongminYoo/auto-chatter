import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { ATTACHMENT_TYPES } from "../instagram/message-events.ts";

type Message = { kind: string; text: string; attachments?: { type: string; title?: string }[] | null; deleted_at?: string | null };
interface MessageLabels {
  messageContent(message: Message): { body: string; note: string; notice: "attachment" | "unsupported" | "deleted" | null };
  messagePreview(kind: string | null | undefined, preview: string | null | undefined): string;
  echoContent(message: Message): { body: string; note: string; notice: "attachment" | "unsupported" | "deleted" | null };
  editedLabel(editCount: number | null | undefined): string;
  visibleEchoes(echoes: Iterable<{ id: string; message_id: string }>, replies: Iterable<{ provider_message_id?: string | null }>): { id: string; message_id: string }[];
}

// public/app/message-labels.js is a classic browser script; its top-level functions become context globals.
const context = vm.createContext({});
vm.runInContext(readFileSync(new URL("../../public/app/message-labels.js", import.meta.url), "utf8"), context);
const labels = context as unknown as MessageLabels;
// Values built inside the vm context carry its prototypes, so they are compared through JSON.
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test("a typed DM keeps its text and names its attachments under it (#20)", () => {
  assert.deepEqual(plain(labels.messageContent({ kind: "text", text: "안녕하세요", attachments: null })), { body: "안녕하세요", note: "", notice: null });
  assert.deepEqual(plain(labels.messageContent({ kind: "text", text: "사진 보내요", attachments: [{ type: "image" }] })), { body: "사진 보내요", note: "첨부: 사진 · Instagram 앱에서 확인하세요.", notice: null });
  assert.deepEqual(plain(labels.messageContent({ kind: "postback", text: "자료 받기" })), { body: "자료 받기", note: "", notice: null });
});

test("an attachment-only DM shows its kinds and titles and points to Instagram", () => {
  assert.deepEqual(plain(labels.messageContent({ kind: "attachment", text: "", attachments: [{ type: "ig_reel", title: "<b>릴스</b>" }, { type: "video" }, { type: "other" }] })), {
    body: "릴스 공유(<b>릴스</b>) · 동영상 · 첨부",
    note: "Instagram 앱에서 확인하세요.",
    notice: "attachment",
  });
  // Every stored type has a name; an unknown or prototype key falls back to the generic name.
  for (const type of ATTACHMENT_TYPES) assert.notEqual(labels.messageContent({ kind: "attachment", text: "", attachments: [{ type }] }).body, "", type);
  for (const type of ["toString", "__proto__", "sticker"]) assert.equal(labels.messageContent({ kind: "attachment", text: "", attachments: [{ type }] }).body, "첨부");
});

test("a long shared-post caption shows its first non-blank line, cut at 40 code points", () => {
  // A shared post arrives with its whole caption as the title (live check, 2026-11-26).
  const caption = "\n  🚨 (공유) 금턴 시대,   실제 인턴 합격 자소서 공개!\n\n알바, 대외활동 등 평범한 경험도 합격 자소서의 소재가 될 수 있어요!";
  assert.equal(labels.messageContent({ kind: "attachment", text: "", attachments: [{ type: "share", title: caption }] }).body, "게시물 공유(🚨 (공유) 금턴 시대, 실제 인턴 합격 자소서 공개!)");
  const long = `${"가".repeat(39)}😀😀 끝`;
  assert.equal(labels.messageContent({ kind: "attachment", text: "", attachments: [{ type: "share", title: long }] }).body, `게시물 공유(${"가".repeat(39)}😀…)`);
  assert.equal(labels.messageContent({ kind: "attachment", text: "", attachments: [{ type: "share", title: "가".repeat(40) }] }).body, `게시물 공유(${"가".repeat(40)})`);
  assert.equal(labels.messageContent({ kind: "attachment", text: "", attachments: [{ type: "share", title: " \n \n " }] }).body, "게시물 공유");
  assert.equal(labels.messageContent({ kind: "text", text: "봐 주세요", attachments: [{ type: "share", title: caption }] }).note, "첨부: 게시물 공유(🚨 (공유) 금턴 시대, 실제 인턴 합격 자소서 공개!) · Instagram 앱에서 확인하세요.");
});

test("an unsupported or withdrawn message shows a notice instead of any stored text", () => {
  assert.deepEqual(plain(labels.messageContent({ kind: "unsupported", text: "" })), { body: "Instagram에서만 볼 수 있는 메시지입니다.", note: "", notice: "unsupported" });
  for (const message of [
    { kind: "deleted", text: "", deleted_at: "2026-11-26T00:00:00Z" },
    { kind: "text", text: "", deleted_at: "2026-11-26T00:00:00Z" },
    { kind: "attachment", text: "", attachments: null, deleted_at: "2026-11-26T00:00:00Z" },
  ])
    assert.deepEqual(plain(labels.messageContent(message)), { body: "보낸 사람이 취소한 메시지입니다.", note: "", notice: "deleted" });
});

test("the list preview keeps stored text and names a message that has none", () => {
  assert.equal(labels.messagePreview("text", "안녕하세요"), "안녕하세요");
  assert.equal(labels.messagePreview("attachment", ""), "첨부를 보냈습니다");
  assert.equal(labels.messagePreview("unsupported", ""), "Instagram에서만 볼 수 있는 메시지");
  assert.equal(labels.messagePreview("deleted", ""), "취소된 메시지");
  assert.equal(labels.messagePreview(undefined, null), "");
});

test("an edited DM is marked with its edit count, and a never-edited one is not (#20)", () => {
  assert.equal(labels.editedLabel(null), "");
  assert.equal(labels.editedLabel(undefined), "");
  assert.equal(labels.editedLabel(0), "수정됨");
  assert.equal(labels.editedLabel(2), "수정됨 2회");
});

test("an echo reads like a received message, names the Instagram app and has its own unsend notice (#20)", () => {
  // A top-level const of a classic script is a lexical binding, not a property of the context object.
  assert.equal(vm.runInContext("echoLabel", context), "Instagram 앱에서 보냄");
  assert.deepEqual(plain(labels.echoContent({ kind: "text", text: "앱에서 답장", attachments: null })), { body: "앱에서 답장", note: "", notice: null });
  assert.deepEqual(plain(labels.echoContent({ kind: "attachment", text: "", attachments: [{ type: "image" }] })), { body: "사진", note: "Instagram 앱에서 확인하세요.", notice: "attachment" });
  assert.deepEqual(plain(labels.echoContent({ kind: "text", text: "", deleted_at: "2026-11-30T00:00:00Z" })), { body: "Instagram 앱에서 보낸 뒤 취소한 메시지입니다.", note: "", notice: "deleted" });
  assert.deepEqual(plain(labels.echoContent({ kind: "deleted", text: "" })).notice, "deleted");
  assert.notEqual(labels.messageContent({ kind: "deleted", text: "" }).body, labels.echoContent({ kind: "deleted", text: "" }).body);
});

test("an echo of a loaded manual reply's own send is not drawn beside the reply (#20)", () => {
  const echoes = [
    { id: "1", message_id: "mid.app" },
    { id: "2", message_id: "mid.service" },
  ];
  // The echo list was read before the reply stored its provider ID, and the reply list after.
  const replies = [{ provider_message_id: "mid.service" }, { provider_message_id: null }, {}];
  assert.deepEqual(plain(labels.visibleEchoes(echoes, replies)), [{ id: "1", message_id: "mid.app" }]);
  // A reply with no provider ID yet hides nothing.
  assert.deepEqual(plain(labels.visibleEchoes(new Map(echoes.map((echo) => [echo.id, echo])).values(), [{ provider_message_id: null }])), echoes);
});
