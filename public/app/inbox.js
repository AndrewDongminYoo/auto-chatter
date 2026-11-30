function createInbox({ api, node, getConnections, getRole, getUserId, getTimeZone, getSendSettings, onUserRecordsChanged = () => {} }) {
  const byId = (id) => document.getElementById(id);
  function renderSendSettings() {
    const account = getConnections().find((entry) => entry.id === selected?.row.connection_id);
    const element = byId("inbox-send-settings");
    const text = getSendSettings?.(account) ?? "";
    if (element.textContent !== text) element.textContent = text;
  }
  const states = new Map();
  // Listed conversation buttons by key, so a read mark can update its unread badge without reloading the list.
  const listed = new Map();
  // One start sequence for list and conversation requests, so a listed preview keeps the newer source (#20).
  let previewSeq = 0;
  let epoch = 0,
    searchText = "",
    listRequest = 0,
    selected = null,
    after = null,
    listBusy = false,
    assignees = [],
    // The workspace's inbox labels, archived ones included, as GET /api/inbox/labels lists them.
    labels = [],
    labelsRequest = 0,
    labelsBusy = false,
    // The workspace's keyword label rules (admins only), archived ones included, as GET /api/inbox/label-rules lists
    // them, and the rule the form is editing ({ id, version }), or null while it adds a new rule.
    rules = [],
    rulesRequest = 0,
    rulesBusy = false,
    ruleEditing = null,
    // Counts applied read marks, so a list response can tell which marks landed after its request started.
    readSeq = 0,
    expiryTimer,
    // The reminder filter (reminder=due), the caller's due reminder count from the last list load, the server time
    // that count was taken at, and the server clock minus the local one at that load, so due states can be
    // re-rendered without asking the server.
    reminderFilter = false,
    dueCount = 0,
    dueCheckedAt = 0,
    clockOffset = 0,
    reminderTimer,
    // Counts workspace time zone changes saved in this tab. A reminder returned by a write that started before a
    // change holds due_local in the old zone, so the write's response is replaced by a conversation read.
    zoneChanges = 0;
  const textOnly = "텍스트 답장만 지원합니다. 첨부 파일과 승인 템플릿은 아직 지원하지 않습니다.";
  // Implementation support is advisory; status.allowed and all server send guards remain authoritative.
  function textSupport(status) {
    const capabilities = status?.capabilities,
      operation = capabilities?.operations?.manual_reply;
    if (
      status?.channel !== "instagram" ||
      capabilities?.schema_version !== 1 ||
      capabilities.channel !== status.channel ||
      typeof operation?.supported !== "boolean" ||
      !Array.isArray(operation.content_types) ||
      !operation.content_types.every((type) => ["text", "attachment", "provider_template"].includes(type))
    )
      return null;
    return operation.supported && operation.content_types.includes("text");
  }
  const reasons = {
    channel_capability_unsupported: textOnly,
    global_send_disabled: "전체 발송이 중지되어 있습니다.",
    connection_disabled: "이 계정의 수신·DM 보관·발송 설정을 확인해 주세요.",
    token_unavailable: "Instagram 계정을 다시 연결해 주세요.",
    connection_paused: "Instagram 요청 제한으로 잠시 발송을 기다립니다.",
    handoff_changed: "상담을 시작하면 자동화를 잠시 멈추고 직접 답장할 수 있습니다.",
    handoff_identity_unverified: "이 대화와 댓글 사용자의 연결을 확인할 수 없습니다.",
    handoff_conflict: "다른 요청으로 상담 상태가 바뀌었습니다. 새로고침해 주세요.",
    reply_window_closed: "최근 텍스트 DM으로 열린 답장 가능 시간이 끝났거나 확인되지 않습니다.",
    recipient_opted_out: "수신 거부가 기록되어 메시지를 보내지 않았습니다.",
    consent_unavailable: "수신 동의를 확인하지 못해 발송을 보류했습니다. 잠시 후 다시 검사합니다.",
    active_contact_limit: "이번 달 활성 연락처가 요금제 포함량을 넘었거나, 포함량에 도달해 이번 달에 처음 연락하는 사람에게는 보낼 수 없습니다. 설정의 요금제 안내를 확인해 주세요.",
    active_contact_limit_unavailable: "활성 연락처 사용량을 확인하지 못해 발송을 보류했습니다. 잠시 후 다시 검사합니다.",
    scheduled_actor_unavailable: "예약한 멤버에게 현재 작업 공간의 답장 권한이 없어 발송을 차단했습니다.",
    scheduled_not_due: "예약한 시각을 기다리고 있습니다.",
    invalid_reply_schedule: "예약 날짜와 시각을 확인해 주세요.",
    reply_schedule_out_of_range: "현재보다 1분 이상 뒤이며 답장 가능 시간이 끝나기 전인 시각을 선택해 주세요.",
    reply_schedule_timezone_changed: "작업 공간 시간대가 바뀌었습니다. 표시된 시간대로 예약 시각을 다시 선택해 주세요.",
    reply_schedule_conflict: "다른 요청으로 예약이 바뀌었습니다. 입력은 보존했으니 최신 예약을 확인해 주세요.",
    reply_schedule_not_pending: "이미 처리 중이거나 끝난 예약입니다. 발신 이력을 확인해 주세요.",
    reply_schedule_forbidden: "직접 만든 예약 또는 관리자 권한이 있는 예약만 수정·취소할 수 있습니다.",
    invalid_recipient: "이 사용자에게 답장을 보낼 수 없습니다.",
    reply_not_retryable: "안전하게 다시 예약할 수 없거나 이미 재예약한 메시지입니다.",
    reply_not_unresolved: "이미 검토를 마쳤거나 검토 대상이 아닌 메시지입니다.",
    idempotency_conflict: "접수 확인 요청이 일치하지 않습니다. 대화 이력을 확인해 주세요.",
    verification_unavailable: "발송 전 확인에 실패했습니다. 잠시 후 다시 검사합니다.",
    delivery_changed: "발송 전에 연결 상태가 바뀌어 메시지를 보내지 않았습니다.",
    conversation_conflict: "다른 요청으로 대화 상태나 담당자가 먼저 바뀌어 최신 상태를 다시 불러왔습니다.",
    assignee_unavailable: "작업 공간에서 제거되었거나 다른 작업 공간의 멤버에게는 배정할 수 없습니다.",
    role_forbidden: "상담원은 미배정 대화를 맡거나 자신의 담당만 해제할 수 있습니다.",
    rate_limited: "요청이 많습니다. 잠시 후 다시 시도해 주세요.",
  };
  const failure = (code) => reasons[code] || "전송 조건을 확인하지 못했습니다. 상태를 새로고침해 주세요.";
  const date = (value) => formatDateTime(value);
  const base = (state) => `/api/connections/${state.row.connection_id}/inbox/${state.row.recipient_id}`;
  const current = (state, session) => epoch === session && selected === state;
  const expired = (state) => !state.deadline || performance.now() >= state.deadline;
  const isAdmin = () => ["owner", "admin"].includes(getRole());
  const person = (member) => (member.user_id === getUserId() ? "나" : member.email || "이메일 미기록 멤버");
  const summary = (convo) => `${convo.status === "closed" ? "완료" : "진행 중"} · ${convo.assignee ? `담당 ${person(convo.assignee)}` : "미배정"}`;
  const filtered = () => Boolean(searchText || byId("inbox-status-filter").value || byId("inbox-assignee-filter").value || byId("inbox-label-filter").value || byId("inbox-unread").checked || reminderFilter);
  const conversationPath = (state) => `/api/inbox/conversations/${state.row.connection_id}/${state.row.recipient_id}`;
  const labelText = (label) => (label.archived ? `${formatText(label.name)} (보관됨)` : label.name);
  const serverNow = () => Date.now() + clockOffset;
  const isDue = (reminder) => serverNow() >= Date.parse(reminder.due_at);
  // A stored "YYYY-MM-DDTHH:MM" wall-clock value as Korean text, with the year only when it is not this year.
  const reminderLabel = (local) => {
    const [day, time] = local.split("T");
    const [year, month, date] = day.split("-");
    const prefix = year === String(new Date(serverNow()).getFullYear()) ? "" : `${year}년 `;
    return `${prefix}${Number(month)}월 ${Number(date)}일 ${time}`;
  };
  const reminderZone = () => selected?.reminder?.time_zone || getTimeZone() || "Asia/Seoul";
  // An instant as the "YYYY-MM-DDTHH:MM" a datetime-local input takes, in the workspace time zone.
  function wallClock(ms, zone) {
    let format;
    try {
      format = new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
    } catch {
      return "";
    }
    const part = Object.fromEntries(format.formatToParts(new Date(ms)).map((item) => [item.type, item.value]));
    return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
  }
  // The earliest due time the picker offers: one minute ahead, lowered by a backward clock shift (a daylight-saving
  // end) within the next three hours, because PostgreSQL reads a repeated wall-clock time as the later instant, which
  // can still be ahead. The server checks the real instant against the 1-minute bound.
  function earliestDue(zone) {
    const start = serverNow() + 60000;
    const offset = (ms) => Date.parse(`${wallClock(ms, zone)}Z`) - Math.floor(ms / 60000) * 60000;
    return wallClock(start - Math.max(0, offset(start) - offset(start + 3 * 3600000)), zone);
  }
  // A new reminder starts an hour ahead, rounded up to ten minutes.
  const defaultDue = (zone) => wallClock(Math.ceil((serverNow() + 3600000) / 600000) * 600000, zone);
  const sameIds = (ids, set) => ids.size === set.size && [...ids].every((id) => set.has(id));

  function rowContent(button, row) {
    const head = node("span", "", "conversation-head");
    head.append(node("span", `@${row.username || "연결 계정"}`));
    if (row.unread_count > 0) head.append(node("span", `안 읽음 ${formatCount(row.unread_count, { useGrouping: false })}`, "unread-badge"));
    // The newest DM leads so the list says what to answer first; the numeric DM user ID stays as a secondary line.
    // sender_username comes only from a confirmed identity link; it is a display hint, not consent evidence.
    button.replaceChildren(
      head,
      ...(row.sender_username ? [node("span", `@${row.sender_username}`, "conversation-line conversation-sender")] : []),
      node("span", messagePreview(row.last_message_kind, row.last_message_preview), "conversation-line conversation-snippet"),
      node("span", `DM 사용자 ${formatText(row.recipient_id)}`, "conversation-line conversation-id"),
      node("span", `${formatCount(row.message_count, { useGrouping: false })}개 · ${date(row.last_message_at)}`, "conversation-line"),
      node("span", summary(row.state), "conversation-line"),
    );
    const chips = node("span", "", "label-chips");
    if (row.reminder) {
      const due = isDue(row.reminder);
      button.dataset.reminderDue = String(due);
      chips.append(node("span", `${due ? "리마인더 기한" : "리마인더"} · ${reminderLabel(row.reminder.due_local)}`, `reminder-chip${due ? " due" : ""}`));
    } else delete button.dataset.reminderDue;
    for (const label of row.label_set?.labels ?? []) chips.append(node("span", labelText(label), `label-chip${label.archived ? " archived" : ""}`));
    if (chips.children.length) button.append(chips);
  }

  function labelFilterOptions() {
    const select = byId("inbox-label-filter"),
      previous = select.value;
    const options = [new Option("전체", "")];
    for (const label of labels) options.push(new Option(labelText(label), label.id));
    select.replaceChildren(...options);
    select.value = options.some((option) => option.value === previous) ? previous : "";
  }

  // Several loads can overlap in one session (the first load, a refresh, a label change), so only the latest applies.
  async function loadLabels() {
    const session = epoch,
      request = ++labelsRequest;
    try {
      const result = await api("/api/inbox/labels");
      if (epoch !== session || request !== labelsRequest) return;
      labels = result.labels;
      labelFilterOptions();
      labelControls();
      labelAdmin();
      ruleAdmin();
    } catch (error) {
      if (epoch === session && request === labelsRequest) byId("inbox-labels-status").textContent = errorMessage(error);
    }
  }

  // The labels a conversation shows in its editor: the ones it has (archived ones too, so they can stay or be
  // removed) and every active label it could add. The workspace list is newer than a loaded set for a rename.
  function labelChoices(state) {
    const options = new Map(state.labelSet.labels.map((label) => [label.id, label]));
    for (const label of labels) if (!label.archived || options.has(label.id)) options.set(label.id, label);
    return [...options.values()].sort((a, b) => a.name.localeCompare(b.name, "ko") || a.id.localeCompare(b.id));
  }
  const labelChosen = (state) => state.labelDraft ?? new Set(state.labelSet.labels.map((label) => label.id));

  function labelControls() {
    const state = selected,
      form = byId("inbox-label-editor");
    form.hidden = !state;
    if (!state) return;
    const choices = labelChoices(state),
      chosen = labelChosen(state),
      attached = new Set(state.labelSet.labels.map((label) => label.id));
    const container = byId("inbox-label-options");
    const key = `${conversationKey(state)}|${choices.map((label) => `${label.id}:${label.name}:${label.archived}`).join("|")}`;
    // Rebuilt only when the choices change, so a checkbox keeps keyboard focus while the rest re-renders.
    if (container.dataset.key !== key) {
      const focused = document.activeElement?.dataset?.labelId;
      container.dataset.key = key;
      container.replaceChildren(
        ...choices.map((label) => {
          const item = node("label", "", "toggle label-option");
          const input = node("input");
          input.type = "checkbox";
          input.value = label.id;
          input.dataset.labelId = label.id;
          input.addEventListener("change", () => toggleLabel(label.id, input.checked));
          item.append(input, node("span", labelText(label)));
          return item;
        }),
      );
      if (!choices.length) container.append(node("p", isAdmin() ? "아직 라벨이 없습니다. 인박스 라벨 설정에서 추가해 주세요." : "아직 라벨이 없습니다. 관리자에게 라벨 추가를 요청해 주세요.", "hint"));
      if (focused) container.querySelector(`[data-label-id="${focused}"]`)?.focus();
    }
    for (const input of container.querySelectorAll("input")) {
      input.checked = chosen.has(input.value);
      // Ten is the most a conversation holds.
      input.disabled = state.labelBusy || (!input.checked && chosen.size >= 10);
    }
    const dirty = !sameIds(chosen, attached);
    const save = byId("inbox-label-save");
    save.disabled = state.labelBusy || !dirty;
    save.textContent = state.labelBusy ? "저장 중…" : "라벨 저장";
    byId("inbox-label-status").textContent = state.labelNotice || (dirty ? `저장하지 않은 변경 · ${formatCount(chosen.size, { useGrouping: false })} / 10` : `${chosen.size} / 10`);
  }

  function toggleLabel(id, checked) {
    const state = selected;
    if (!state || state.labelBusy) return;
    const next = new Set(labelChosen(state));
    if (checked) next.add(id);
    else next.delete(id);
    // A draft keeps the version it was built on: a later conversation read can replace labelSet, and saving the
    // draft against that newer version would silently undo another member's change instead of answering 409.
    if (!state.labelDraft) state.labelBase = state.labelSet.version;
    state.labelDraft = sameIds(next, new Set(state.labelSet.labels.map((label) => label.id))) ? null : next;
    state.labelNotice = "";
    labelControls();
  }

  function showLabelSet(state, labelSet) {
    state.labelSet = labelSet;
    if (state.labelDraft && sameIds(state.labelDraft, new Set(labelSet.labels.map((label) => label.id)))) state.labelDraft = null;
    const entry = listed.get(conversationKey(state));
    if (entry) {
      entry.row.label_set = labelSet;
      rowContent(entry.button, entry.row);
    }
  }

  async function saveLabels() {
    const state = selected;
    if (!state || state.labelBusy || !state.labelDraft) return;
    const session = epoch,
      restoreFocus = holdFocus();
    state.labelBusy = true;
    state.labelNotice = "라벨을 저장하고 있습니다…";
    labelControls();
    try {
      const saved = await api(`${conversationPath(state)}/labels`, "PUT", {
        expected_version: state.labelBase,
        label_ids: [...state.labelDraft],
      }).finally(() => {
        // A conversation read that overlapped this write may hold the older set; loadConversation drops it.
        state.labelWrites++;
      });
      if (epoch !== session) return;
      state.labelDraft = null;
      showLabelSet(state, saved);
      state.labelNotice = "라벨을 저장했습니다.";
      if (byId("inbox-label-filter").value) void loadList();
    } catch (error) {
      if (epoch !== session) return;
      if (error.status >= 400 && error.status < 500) {
        state.labelDraft = null;
        state.labelNotice = error.code === "label_conflict" ? "다른 멤버가 먼저 라벨을 바꿔 최신 라벨을 다시 불러왔습니다. 확인한 뒤 다시 저장해 주세요." : errorMessage(error);
        if (["label_archived", "label_not_found"].includes(error.code)) void loadLabels();
        if (selected === state) void loadConversation();
      } else state.labelNotice = "저장 여부를 확인하지 못했습니다. 대화를 새로고침해 현재 라벨을 확인해 주세요.";
    } finally {
      if (epoch === session) {
        state.labelBusy = false;
        if (selected === state) {
          labelControls();
          restoreFocus();
        }
      }
    }
  }

  // The badge counts the caller's reminders the last list load found due, plus listed ones that became due since.
  // "Since" is the count's own server time, not a row's due flag: rows from an earlier page or a conversation read
  // carry flags taken at other times, so a flag would count a reminder the count already holds or miss one it does not.
  function reminderBadge() {
    const later = [...listed.values()].filter(({ row }) => row.reminder && Date.parse(row.reminder.due_at) > dueCheckedAt && isDue(row.reminder)).length;
    const count = dueCount + later,
      button = byId("inbox-reminder-filter");
    byId("inbox-reminder-count").textContent = count.toLocaleString("ko-KR");
    button.classList.toggle("has-due", count > 0);
    button.setAttribute("aria-pressed", String(reminderFilter));
    button.setAttribute("aria-label", `리마인더: 기한이 된 내 리마인더 ${count}개, 누르면 그 대화만 봅니다`);
  }

  // Keeps the open conversation's pending reminder and its list row in step; anything not pending clears both.
  function showReminder(state, reminder) {
    state.reminder = reminder?.status === undefined || reminder.status === "pending" ? reminder : null;
    // Every caller passes a reminder from a request that started after the last time zone change in this tab (null,
    // or a conversation read newer than the change), so its due_local is in the current time zone.
    state.reminderZoneStale = false;
    // A draft equal to the newer reminder is no draft, so the next edit starts from that reminder's version.
    if (state.reminderDraft && !reminderDirty(state)) state.reminderDraft = null;
    const entry = listed.get(conversationKey(state));
    if (entry) {
      const shown = state.reminder;
      entry.row.reminder = shown
        ? {
            id: shown.id,
            due_at: shown.due_at,
            due_local: shown.due_local,
            due: isDue(shown),
            version: shown.version,
            note: shown.note,
          }
        : null;
      rowContent(entry.button, entry.row);
    }
  }

  const reminderNoteLength = (value) => [...value.trim()].length;

  // Whether the editor holds a change the member would lose: a draft that differs from the stored reminder or, with
  // none stored, a note or a due time other than the default shown. A closed conversation without a reminder disables
  // the editor, so a draft left there cannot be cleared and does not count.
  function reminderDirty(state) {
    const draft = state.reminderDraft,
      reminder = state.reminder;
    if (!draft) return false;
    if (reminder) return draft.due !== reminder.due_local || draft.note.trim() !== (reminder.note ?? "");
    if (state.convo?.status === "closed") return false;
    return Boolean(draft.note.trim()) || draft.due !== state.reminderDefault;
  }

  function reminderControls() {
    const state = selected,
      form = byId("inbox-reminder-editor");
    form.hidden = !state;
    if (!state) return;
    const reminder = state.reminder,
      zone = reminderZone(),
      saving = state.reminderBusy,
      // A state change in flight may close the conversation and cancel the reminder, so the editor waits for it.
      busy = saving || state.stateBusy,
      closed = !reminder && state.convo?.status === "closed",
      stale = Boolean(reminder && state.reminderZoneStale);
    const dueInput = byId("inbox-reminder-due"),
      noteInput = byId("inbox-reminder-note");
    const draft = state.reminderDraft ?? {
      due: reminder ? reminder.due_local : defaultDue(zone),
      note: reminder?.note ?? "",
    };
    if (!state.reminderDraft && !reminder) state.reminderDefault = draft.due;
    if (dueInput.value !== draft.due) dueInput.value = draft.due;
    if (noteInput.value !== draft.note) noteInput.value = draft.note;
    // The picker offers 1 minute to 90 days ahead; an unchanged due time (a note-only change of a due reminder) is
    // not checked, since the server keeps it as it is.
    if (reminder && draft.due === reminder.due_local) {
      dueInput.removeAttribute("min");
      dueInput.removeAttribute("max");
    } else {
      dueInput.min = earliestDue(zone);
      dueInput.max = wallClock(serverNow() + 90 * 86400000, zone);
    }
    dueInput.disabled = noteInput.disabled = busy || closed || stale;
    // The server counts code points like PostgreSQL length(); maxlength would count UTF-16 units.
    const length = reminderNoteLength(draft.note);
    noteInput.setCustomValidity(length > 200 ? "리마인더 메모는 200자까지 입력할 수 있습니다." : "");
    byId("inbox-reminder-note-count").textContent = `${length.toLocaleString("ko-KR")} / 200`;
    byId("inbox-reminder-zone").textContent = `작업 공간 시간대(${zone})`;
    const due = Boolean(reminder && isDue(reminder));
    form.classList.toggle("due", due);
    byId("inbox-reminder-state").textContent = stale
      ? "작업 공간 시간대가 바뀌어 리마인더를 새 시간대로 다시 불러오고 있습니다."
      : reminder
        ? `${due ? "기한이 지났습니다" : "기한 전"} · ${reminderLabel(reminder.due_local)}${reminder.note ? ` · ${reminder.note}` : ""}`
        : closed
          ? "완료한 대화에는 리마인더를 둘 수 없습니다. 대화를 다시 열면 정할 수 있습니다."
          : "아직 내 리마인더가 없습니다.";
    const dirty = reminder ? reminderDirty(state) : Boolean(draft.due);
    const save = byId("inbox-reminder-save");
    save.textContent = saving ? "저장 중…" : reminder ? "리마인더 변경" : "리마인더 저장";
    save.disabled = busy || closed || stale || !draft.due || !dirty;
    for (const id of ["inbox-reminder-done", "inbox-reminder-cancel"]) {
      byId(id).hidden = !reminder;
      byId(id).disabled = busy;
    }
    byId("inbox-reminder-status").textContent = state.reminderNotice || (reminder && dirty ? "저장하지 않은 변경이 있습니다." : "");
  }

  function reminderInput() {
    const state = selected;
    if (!state || state.reminderBusy) return;
    // A draft keeps the reminder it was started on, like labelBase: a later conversation read can replace the stored
    // reminder, and saving the draft against that newer version would overwrite another screen's change, not get 409.
    if (!state.reminderDraft) state.reminderBase = state.reminder;
    state.reminderDraft = { due: byId("inbox-reminder-due").value, note: byId("inbox-reminder-note").value };
    // A draft equal to the stored reminder, or to the empty editor when none is stored, is no draft.
    if (!reminderDirty(state)) state.reminderDraft = null;
    state.reminderNotice = "";
    reminderControls();
  }

  // Creates the reminder or changes the existing one with the values in the editor.
  async function saveReminder() {
    const state = selected;
    if (!state || state.reminderBusy || state.stateBusy) return;
    const due = byId("inbox-reminder-due").value,
      note = byId("inbox-reminder-note").value;
    const session = epoch,
      zone = zoneChanges,
      reminder = state.reminderDraft ? state.reminderBase : state.reminder;
    const restoreFocus = holdFocus();
    state.reminderBusy = true;
    state.reminderNotice = "리마인더를 저장하고 있습니다…";
    reminderControls();
    conversationControls();
    try {
      const body = { note: note.trim() ? note : null };
      const saved = await (
        reminder
          ? api(`/api/inbox/reminders/${reminder.id}`, "PATCH", {
              expected_version: reminder.version,
              ...(due === reminder.due_local ? {} : { due_local: due }),
              ...body,
            })
          : api(`${conversationPath(state)}/reminders`, "POST", { due_local: due, ...body })
      ).finally(() => {
        // A conversation read that overlapped this write may hold the older reminder; loadConversation drops it.
        state.reminderWrites++;
      });
      if (epoch !== session) return;
      state.reminderDraft = null;
      if (zone === zoneChanges) showReminder(state, saved);
      else if (selected === state) void loadConversation();
      state.reminderNotice = reminder ? "리마인더를 변경했습니다." : "리마인더를 저장했습니다.";
      void loadList();
    } catch (error) {
      if (epoch !== session) return;
      if (error.status >= 400 && error.status < 500) {
        state.reminderNotice = errorMessage(error);
        // An existing or newer reminder comes back with the refusal; the editor keeps the values to save onto it,
        // unless the time zone changed since, which makes both the values and the returned reminder old-zone times.
        if (error.reminder && zone === zoneChanges) {
          state.reminderDraft = { due, note };
          showReminder(state, error.reminder);
          state.reminderBase = state.reminder;
        } else if (error.reminder || ["reminder_not_found", "reminder_not_pending", "conversation_closed"].includes(error.code)) {
          state.reminderDraft = null;
          if (selected === state) void loadConversation();
        }
      } else state.reminderNotice = "저장 여부를 확인하지 못했습니다. 대화를 새로고침해 리마인더를 확인해 주세요.";
    } finally {
      if (epoch === session) {
        state.reminderBusy = false;
        if (selected === state) {
          reminderControls();
          conversationControls();
          restoreFocus();
        }
      }
    }
  }

  async function finishReminder(action) {
    const state = selected,
      reminder = state?.reminder;
    if (!reminder || state.reminderBusy || state.stateBusy) return;
    const session = epoch,
      zone = zoneChanges,
      restoreFocus = holdFocus();
    state.reminderBusy = true;
    state.reminderNotice = action === "complete" ? "완료로 표시하고 있습니다…" : "리마인더를 취소하고 있습니다…";
    reminderControls();
    conversationControls();
    try {
      await api(`/api/inbox/reminders/${reminder.id}/${action}`, "POST", {
        expected_version: reminder.version,
      }).finally(() => {
        state.reminderWrites++;
      });
      if (epoch !== session) return;
      state.reminderDraft = null;
      showReminder(state, null);
      state.reminderNotice = action === "complete" ? "리마인더를 완료로 표시했습니다." : "리마인더를 취소했습니다.";
      void loadList();
    } catch (error) {
      if (epoch !== session) return;
      if (error.status >= 400 && error.status < 500) {
        state.reminderNotice = errorMessage(error);
        if (error.reminder && zone === zoneChanges) showReminder(state, error.reminder);
        else if (selected === state) void loadConversation();
      } else state.reminderNotice = "처리 여부를 확인하지 못했습니다. 대화를 새로고침해 리마인더를 확인해 주세요.";
    } finally {
      if (epoch === session) {
        state.reminderBusy = false;
        if (selected === state) {
          reminderControls();
          conversationControls();
          restoreFocus();
        }
      }
    }
  }

  // Once a minute: re-renders the due state from the loaded due_at values, without a request.
  function tickReminders() {
    for (const { row, button } of listed.values()) if (row.reminder && button.dataset.reminderDue !== String(isDue(row.reminder))) rowContent(button, row);
    reminderBadge();
    reminderControls();
  }

  function memoControls() {
    const state = selected;
    byId("inbox-notes").hidden = !state;
    if (!state) return;
    const textarea = byId("inbox-note-text");
    if (textarea.value !== state.memoDraft) textarea.value = state.memoDraft;
    textarea.disabled = state.memoBusy;
    const length = [...state.memoDraft.trim()].length;
    byId("inbox-note-count").textContent = `${length.toLocaleString("ko-KR")} / 2,000`;
    const add = byId("inbox-note-add");
    add.disabled = state.memoBusy || !length || length > 2000;
    add.textContent = state.memoBusy ? "남기는 중…" : "메모 남기기";
    byId("inbox-notes-status").textContent = state.memoNotice;
    byId("inbox-notes-older").hidden = !state.memoBefore;
    byId("inbox-notes-older").disabled = state.memoLoading;
  }

  function renderMemos(state) {
    const list = byId("inbox-note-list");
    if (!state.memoLoaded) return list.replaceChildren();
    if (!state.memos.length) return list.replaceChildren(node("p", "아직 남긴 메모가 없습니다.", "hint"));
    list.replaceChildren(
      ...state.memos.map((memo) => {
        const item = node("article", "", "note-item");
        item.append(node("p", `${person(memo.author)} · ${date(memo.created_at)}`, "hint note-meta"), node("p", memo.body, "note-body"));
        return item;
      }),
    );
  }

  // Newest first; `older` appends the next page below.
  async function loadMemos(older = false) {
    const state = selected;
    if (!state || (older && (state.memoLoading || !state.memoBefore))) return;
    const session = epoch,
      request = ++state.memoRequest;
    state.memoLoading = true;
    memoControls();
    try {
      const page = await api(`${conversationPath(state)}/notes${older ? `?before=${encodeURIComponent(state.memoBefore)}` : ""}`);
      if (!current(state, session) || request !== state.memoRequest) return;
      state.memos = older ? [...state.memos, ...page.notes] : page.notes;
      state.memoBefore = page.before;
      state.memoLoaded = true;
      renderMemos(state);
    } catch (error) {
      if (current(state, session) && request === state.memoRequest) state.memoNotice = errorMessage(error);
    } finally {
      if (current(state, session) && request === state.memoRequest) {
        state.memoLoading = false;
        memoControls();
      }
    }
  }

  async function addMemo() {
    const state = selected;
    if (!state || state.memoBusy || !state.memoDraft.trim()) return;
    const session = epoch,
      restoreFocus = holdFocus();
    state.memoBusy = true;
    state.memoNotice = "메모를 남기고 있습니다…";
    memoControls();
    try {
      const memo = await api(`${conversationPath(state)}/notes`, "POST", { body: state.memoDraft });
      if (epoch !== session) return;
      // The settings plan card counts the stored notes (#52).
      onUserRecordsChanged();
      state.memoDraft = "";
      state.memoNotice = "메모를 남겼습니다.";
      // A list request still in flight may have been read before this note committed; drop it and reload.
      const stale = state.memoLoading;
      if (stale) {
        state.memoRequest++;
        state.memoLoading = false;
      }
      if (!state.memos.some((item) => item.id === memo.id)) state.memos = [memo, ...state.memos];
      state.memoLoaded = true;
      if (selected === state) {
        renderMemos(state);
        if (stale) void loadMemos();
      }
    } catch (error) {
      if (epoch !== session) return;
      const refused = error.status >= 400 && error.status < 500;
      // The refusal points to the settings plan card, so its count is read again.
      if (error.code === "user_record_limit_reached") onUserRecordsChanged();
      // The draft stays, so a refused or unconfirmed note can be sent again after checking the list.
      state.memoNotice = refused ? errorMessage(error) : "메모가 저장됐는지 확인하지 못했습니다. 메모 목록을 확인한 뒤 필요하면 다시 남겨 주세요.";
      if (!refused && selected === state) void loadMemos();
    } finally {
      if (epoch === session) {
        state.memoBusy = false;
        if (selected === state) {
          memoControls();
          restoreFocus();
        }
      }
    }
  }

  // The server counts code points like PostgreSQL length(); HTML maxlength counts UTF-16 units.
  function checkLabelName(input) {
    input.setCustomValidity([...input.value.trim()].length > 30 ? "라벨 이름은 30자까지 입력할 수 있습니다." : "");
  }

  function labelAdmin() {
    byId("inbox-labels-section").hidden = !isAdmin();
    if (!isAdmin()) return;
    byId("inbox-label-count").textContent = `${labels.filter((label) => !label.archived).length} / 50`;
    const list = byId("inbox-label-list");
    if (!labels.length) return list.replaceChildren(node("p", "아직 라벨이 없습니다.", "hint"));
    list.replaceChildren(
      ...labels.map((label) => {
        const item = node("div", "", "item");
        if (label.archived) {
          const badges = node("div", "", "badges");
          badges.append(node("span", "보관됨", "badge"));
          item.append(node("strong", label.name), badges);
          return item;
        }
        const form = node("form", "", "label-rename");
        const input = node("input");
        input.name = "name";
        input.required = true;
        input.autocomplete = "off";
        input.addEventListener("input", () => checkLabelName(input));
        input.value = label.name;
        input.setAttribute("aria-label", `${formatText(label.name)} 라벨 이름`);
        const save = node("button", "이름 저장", "secondary");
        save.type = "submit";
        form.append(input, save);
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          if (input.value.trim() === label.name) return;
          void manageLabels(async () => {
            await api(`/api/inbox/labels/${label.id}`, "PATCH", { name: input.value });
            return "라벨 이름을 바꿨습니다. 이 라벨이 붙은 대화에 새 이름이 보입니다.";
          });
        });
        const archive = node("button", "보관", "secondary danger");
        archive.type = "button";
        archive.addEventListener("click", () => {
          if (!confirm(`"${formatText(label.name)}" 라벨을 보관할까요? 보관한 라벨은 대화에 새로 붙일 수 없고, 이미 붙은 대화에는 보관됨으로 남습니다. 보관은 되돌릴 수 없습니다.`)) return;
          void manageLabels(async () => {
            await api(`/api/inbox/labels/${label.id}`, "DELETE");
            return "라벨을 보관했습니다.";
          });
        });
        item.append(form, archive);
        return item;
      }),
    );
  }

  async function manageLabels(task) {
    if (labelsBusy) return;
    const session = epoch,
      section = byId("inbox-labels-section"),
      restoreFocus = holdFocus();
    labelsBusy = true;
    for (const button of section.querySelectorAll("button")) button.disabled = true;
    byId("inbox-labels-status").textContent = "처리하고 있습니다…";
    try {
      const message = await task();
      if (epoch !== session) return;
      byId("inbox-labels-status").textContent = message;
      await loadLabels();
      // List rows and rules carry label names, so a rename or an archive shows on the next load.
      void loadList();
      void loadRules();
    } catch (error) {
      if (epoch === session) byId("inbox-labels-status").textContent = errorMessage(error);
    } finally {
      if (epoch === session) {
        labelsBusy = false;
        for (const button of section.querySelectorAll("button")) button.disabled = false;
        restoreFocus();
      }
    }
  }

  const ruleModes = { contains: "키워드 포함", exact: "DM 전체가 키워드와 같음" };
  const ruleWords = (value) =>
    value
      .split(/[,\n]/)
      .map((word) => word.trim())
      .filter(Boolean);

  // The server counts code points like PostgreSQL char_length(), after trimming each keyword.
  function checkRuleWords(input) {
    const words = ruleWords(input.value);
    input.setCustomValidity(input.required && !words.length ? "키워드를 하나 이상 입력해 주세요." : words.length > 20 ? "키워드는 최대 20개까지 입력할 수 있습니다." : words.some((word) => [...word].length > 100) ? "키워드는 각각 100자까지 입력할 수 있습니다." : "");
  }

  // Only admins read the rules; an agent's request would be refused, so it is never sent.
  async function loadRules() {
    if (!isAdmin()) return ruleAdmin();
    const session = epoch,
      request = ++rulesRequest;
    try {
      const result = await api("/api/inbox/label-rules");
      if (epoch !== session || request !== rulesRequest) return;
      rules = result.rules;
      ruleAdmin();
    } catch (error) {
      if (epoch === session && request === rulesRequest) byId("inbox-label-rules-status").textContent = errorMessage(error);
    }
  }

  // A rule can only be written with an active label, so the form offers active labels only.
  function ruleLabelOptions() {
    const select = byId("inbox-label-rule-form").elements.label_id,
      previous = select.value;
    const active = labels.filter((label) => !label.archived);
    select.replaceChildren(...(active.length ? [] : [new Option("먼저 인박스 라벨을 추가해 주세요", "")]), ...active.map((label) => new Option(label.name, label.id)));
    if (active.some((label) => label.id === previous)) select.value = previous;
  }

  function ruleForm() {
    const form = byId("inbox-label-rule-form");
    form.classList.toggle("editing", Boolean(ruleEditing));
    byId("inbox-label-rule-save").textContent = ruleEditing ? "규칙 저장" : "규칙 추가";
    byId("inbox-label-rule-cancel").hidden = !ruleEditing;
    const noLabels = !labels.some((label) => !label.archived);
    for (const control of form.elements) control.disabled = rulesBusy || (noLabels && control.type !== "button");
  }

  // Values set from code fire no input event, so the keyword checks are run again by hand.
  function checkRuleForm() {
    const form = byId("inbox-label-rule-form");
    for (const name of ["keywords", "excluded_keywords"]) checkRuleWords(form.elements[name]);
  }

  function stopRuleEdit() {
    ruleEditing = null;
    byId("inbox-label-rule-form").reset();
    for (const name of ["keywords", "excluded_keywords"]) byId("inbox-label-rule-form").elements[name].setCustomValidity("");
    ruleLabelOptions();
    ruleForm();
  }

  function editRule(rule) {
    const form = byId("inbox-label-rule-form");
    ruleEditing = { id: rule.id, version: rule.version };
    ruleLabelOptions();
    form.elements.label_id.value = rule.label.archived ? "" : rule.label.id;
    form.elements.match_mode.value = rule.match_mode;
    form.elements.keywords.value = rule.keywords.join(", ");
    form.elements.excluded_keywords.value = rule.excluded_keywords.join(", ");
    checkRuleForm();
    ruleForm();
    byId("inbox-label-rules-status").textContent = rule.label.archived ? "이 규칙의 라벨은 보관되어 있습니다. 붙일 라벨을 다시 선택한 뒤 저장해 주세요." : "규칙을 수정하고 있습니다.";
    form.elements.label_id.focus();
  }

  function ruleAdmin() {
    byId("inbox-label-rules-section").hidden = !isAdmin();
    if (!isAdmin()) return;
    const active = rules.filter((rule) => !rule.archived);
    byId("inbox-label-rule-count").textContent = `${active.length} / 50`;
    if (ruleEditing && !active.some((rule) => rule.id === ruleEditing.id)) stopRuleEdit();
    ruleLabelOptions();
    ruleForm();
    const list = byId("inbox-label-rule-list");
    if (!active.length) return list.replaceChildren(node("p", "아직 자동 라벨 규칙이 없습니다.", "hint"));
    list.replaceChildren(
      ...active.map((rule) => {
        const item = node("div", "", "item");
        const badges = node("div", "", "badges");
        badges.append(node("span", rule.label.name, `label-chip${rule.label.archived ? " archived" : ""}`), ...(rule.label.archived ? [node("span", "보관된 라벨", "badge warning")] : []), node("span", ruleModes[rule.match_mode] ?? rule.match_mode, "badge"));
        const edit = node("button", "수정", "secondary");
        edit.type = "button";
        edit.setAttribute("aria-label", `${formatText(rule.label.name)} 라벨 규칙 수정`);
        edit.addEventListener("click", () => editRule(rule));
        const archive = node("button", "보관", "secondary danger");
        archive.type = "button";
        archive.setAttribute("aria-label", `${formatText(rule.label.name)} 라벨 규칙 보관`);
        archive.addEventListener("click", () => {
          if (!confirm(`"${formatText(rule.label.name)}" 라벨 규칙을 보관할까요? 다음 DM부터 이 규칙으로 라벨을 붙이지 않고, 이미 붙은 라벨은 그대로 둡니다. 보관은 되돌릴 수 없습니다.`)) return;
          void manageRules(
            async () => {
              await api(`/api/inbox/label-rules/${rule.id}`, "DELETE");
              return "라벨 규칙을 보관했습니다.";
            },
            () => {
              if (ruleEditing?.id === rule.id) stopRuleEdit();
            },
          );
        });
        item.append(badges, edit, archive, node("p", `키워드: ${rule.keywords.join(", ")}`, "label-rule-terms"));
        if (rule.excluded_keywords.length) item.append(node("p", `제외: ${rule.excluded_keywords.join(", ")}`, "hint label-rule-terms"));
        if (rule.label.archived) item.append(node("p", "라벨이 보관되어 이 규칙은 라벨을 붙이지 않습니다. 다른 라벨로 바꾸거나 보관해 주세요.", "hint"));
        return item;
      }),
    );
  }

  // `done` touches the form, so it runs only after the epoch check: a request from an earlier session must not
  // clear what the current session is typing.
  async function manageRules(task, done) {
    if (rulesBusy) return;
    const session = epoch,
      section = byId("inbox-label-rules-section"),
      restoreFocus = holdFocus();
    rulesBusy = true;
    for (const button of section.querySelectorAll("button")) button.disabled = true;
    ruleForm();
    byId("inbox-label-rules-status").textContent = "처리하고 있습니다…";
    try {
      const message = await task();
      if (epoch !== session) return;
      done?.();
      byId("inbox-label-rules-status").textContent = message;
      await loadRules();
    } catch (error) {
      if (epoch !== session) return;
      // A refusal can come from a label archived or a rule changed elsewhere, so both lists are read again.
      if (error.status === 404 || error.status === 409) {
        await loadLabels();
        await loadRules();
        if (epoch !== session) return;
        // A rule changed elsewhere first opens again with its current content, so a save never overwrites it.
        const current = rules.find((rule) => rule.id === ruleEditing?.id && !rule.archived);
        if (error.code === "label_rule_conflict") current ? editRule(current) : stopRuleEdit();
      }
      byId("inbox-label-rules-status").textContent = errorMessage(error);
    } finally {
      if (epoch === session) {
        rulesBusy = false;
        for (const button of section.querySelectorAll("button")) button.disabled = false;
        ruleForm();
        restoreFocus();
      }
    }
  }

  function saveRule(form) {
    checkRuleForm();
    if (rulesBusy || !form.reportValidity()) return;
    const input = {
      label_id: form.elements.label_id.value,
      match_mode: form.elements.match_mode.value,
      keywords: ruleWords(form.elements.keywords.value),
      excluded_keywords: ruleWords(form.elements.excluded_keywords.value),
    };
    const editing = ruleEditing;
    void manageRules(async () => {
      if (!editing) {
        await api("/api/inbox/label-rules", "POST", input);
        return "라벨 규칙을 추가했습니다. 다음에 받는 DM부터 적용합니다.";
      }
      await api(`/api/inbox/label-rules/${editing.id}`, "PATCH", { ...input, expected_version: editing.version });
      return "라벨 규칙을 저장했습니다. 다음에 받는 DM부터 적용합니다.";
    }, stopRuleEdit);
  }

  // A list row and a read response each count the messages above the read position they were taken against, and
  // the server never moves that position backward. The count against the higher position is the current one; two
  // counts against the same position differ only by DMs that arrived between them, so the larger is the later.
  function reconcile(row, position) {
    const listed = row.last_read_message_id == null ? -1n : BigInt(row.last_read_message_id),
      read = BigInt(position.last_read_message_id);
    if (listed < read) {
      row.last_read_message_id = position.last_read_message_id;
      row.unread_count = position.unread_count;
    } else if (listed === read) row.unread_count = Math.max(row.unread_count, position.unread_count);
  }

  // Marks the open conversation read up to its newest loaded message. The server keeps the higher position, so
  // a repeated or late request cannot move it backward there; two requests can still be in flight, so a response
  // below the position already shown is dropped instead of bringing back an older unread count.
  async function markRead(state, session, newest) {
    if (state.readMark && BigInt(state.readMark) >= BigInt(newest)) return;
    try {
      const position = await api(`/api/inbox/conversations/${state.row.connection_id}/${state.row.recipient_id}/read`, "POST", { message_id: newest });
      // No position means a deletion removed the conversation after the mark committed; the next list drops it.
      if (epoch !== session || position.last_read_message_id == null) return;
      if (state.readMark && BigInt(position.last_read_message_id) < BigInt(state.readMark)) return;
      state.readMark = position.last_read_message_id;
      state.readUnread = position.unread_count;
      state.readSeq = ++readSeq;
      const entry = listed.get(`${state.row.connection_id}:${state.row.recipient_id}`);
      if (entry) {
        reconcile(entry.row, position);
        rowContent(entry.button, entry.row);
      }
    } catch {
      // The badge stays as it was; the next open or refresh tries again.
    }
  }

  function conversationControls() {
    const state = selected;
    byId("inbox-conversation-controls").hidden = !state?.convo;
    if (!state?.convo) return;
    const convo = state.convo,
      mine = convo.assignee?.user_id === getUserId(),
      // A close cancels the pending reminders it finds, so a reminder write and a state change never overlap: a save
      // response arriving after the close would otherwise show a cancelled reminder as pending.
      locked = state.loading || state.stateBusy || state.reminderBusy;
    const changed = !convo.version ? "" : convo.updated_by ? ` · 마지막 변경 ${person(convo.updated_by)}, ${date(convo.updated_at)}` : ` · 새 DM으로 다시 열림, ${date(convo.updated_at)}`;
    byId("inbox-conversation-state").textContent = `${summary(convo)}${changed}`;
    const claim = byId("inbox-claim");
    claim.textContent = mine ? "담당 해제" : "내가 담당";
    claim.hidden = !mine && Boolean(convo.assignee) && !isAdmin();
    claim.disabled = locked;
    const close = byId("inbox-close");
    close.textContent = convo.status === "closed" ? "다시 열기" : "완료 처리";
    close.disabled = locked;
    byId("inbox-assign-label").hidden = !isAdmin();
    const select = byId("inbox-assign");
    if (isAdmin()) {
      const options = [new Option("미배정", "")];
      for (const member of assignees) options.push(new Option(person(member), member.user_id));
      if (convo.assignee && !assignees.some((member) => member.user_id === convo.assignee.user_id)) options.push(new Option(person(convo.assignee), convo.assignee.user_id));
      select.replaceChildren(...options);
      select.value = convo.assignee?.user_id ?? "";
      select.disabled = locked;
    }
    byId("inbox-state-status").textContent = state.stateNotice || "";
  }

  async function changeConversation(change) {
    const state = selected;
    if (!state?.convo || state.stateBusy || state.loading || state.reminderBusy) return;
    const session = epoch,
      restoreFocus = holdFocus();
    state.stateBusy = true;
    state.stateNotice = "대화 상태를 바꾸고 있습니다…";
    conversationControls();
    reminderControls();
    try {
      state.convo = await api(`/api/inbox/conversations/${state.row.connection_id}/${state.row.recipient_id}/state`, "PUT", { expected_version: state.convo.version, ...change }).finally(() => {
        // A conversation read that overlapped this write may hold the older state, or a pending reminder a close
        // cancelled; loadConversation drops both.
        state.convoWrites++;
        state.reminderWrites++;
      });
      if (epoch !== session) return;
      state.stateNotice = "대화 상태를 변경했습니다.";
      // Closing cancelled every pending reminder on the conversation, the caller's included.
      if (state.convo.status === "closed") {
        state.reminderDraft = null;
        showReminder(state, null);
      }
      void loadList();
    } catch (error) {
      if (epoch !== session) return;
      state.stateNotice = error.status >= 400 && error.status < 500 ? failure(error.code) : "변경 여부를 확인하지 못했습니다. 대화를 새로고침해 현재 상태를 확인해 주세요.";
      // A conflict or refusal shows the state another member left, including who changed it.
      if (error.status === 409 || error.status === 403) void loadConversation();
    } finally {
      if (epoch === session) {
        state.stateBusy = false;
        if (selected === state) {
          conversationControls();
          // The reminder editor depends on the status: a closed conversation holds no reminder.
          reminderControls();
          restoreFocus();
        }
      }
    }
  }

  const replyTemplates = createReplyTemplates({
    api,
    node,
    getRole,
    getComposer: () => selected,
    appendToDraft(text) {
      if (!selected || selected.busy || selected.loading || selected.operation) return false;
      const draft = selected.draft ? `${selected.draft}\n${text}` : text;
      if (draft.length > 1000) return false;
      selected.draft = draft;
      selected.notice = "";
      controls();
      return true;
    },
  });

  function controls() {
    const state = selected;
    replyTemplates.controls();
    conversationControls();
    labelControls();
    reminderControls();
    memoControls();
    byId("inbox-composer").hidden = !state;
    byId("inbox-handoff-controls").hidden = !state;
    if (!state) return;
    const status = state.status,
      support = textSupport(status),
      blocked = support !== true || !status?.allowed || expired(state) || status.blocked_by_unknown;
    const textarea = byId("inbox-reply-text");
    if (textarea.value !== state.draft) textarea.value = state.draft;
    textarea.disabled = state.busy || Boolean(state.operation);
    const timing = byId("inbox-send-timing"),
      schedule = byId("inbox-schedule-local");
    timing.value = state.scheduleEnabled ? "later" : "now";
    timing.disabled = state.busy || Boolean(state.operation);
    byId("inbox-schedule-fields").hidden = !state.scheduleEnabled;
    if (schedule.value !== state.scheduleLocal) schedule.value = state.scheduleLocal;
    schedule.required = state.scheduleEnabled;
    schedule.disabled = !state.scheduleEnabled || state.busy || Boolean(state.operation);
    byId("inbox-schedule-help").textContent = `${state.scheduleZone || getTimeZone()} 기준 · 1분 이후부터 답장 가능 시간이 끝나기 전까지 선택하세요. 예약 시각에도 발송 조건을 다시 확인합니다.`;
    byId("inbox-reply-count").textContent = `${state.draft.length} / 1,000`;
    byId("inbox-send").disabled = state.busy || state.loading || Boolean(state.operation) || blocked || !state.draft.trim() || (state.scheduleEnabled && !state.scheduleLocal);
    byId("inbox-send").textContent = state.busy && state.operation?.kind === "create" ? (state.operation.body.schedule_local ? "예약 접수 중…" : "보내기 요청 중…") : state.scheduleEnabled ? "시각 지정 예약" : "지금 보내기";
    byId("inbox-composer").setAttribute("aria-busy", String(state.busy));
    byId("inbox-reply-help").textContent = `Enter로 줄바꿈 · Ctrl/⌘ + Enter로 ${state.scheduleEnabled ? "예약" : "보내기"}`;
    byId("inbox-reply-status").textContent = state.notice || (state.draft ? "작성 중 · 초안은 이 대화에 보관됩니다." : state.scheduleEnabled ? "문구를 작성하고 보낼 시각을 정한 뒤 예약하세요." : "문구를 작성한 뒤 지금 보내기를 누르세요.");
    const check = byId("inbox-request-check");
    check.hidden = !state.operation || state.busy;
    check.textContent = "같은 요청의 접수 확인";
    check.disabled = state.busy;
    renderSendSettings();
    byId("inbox-eligibility").textContent = !status
      ? "답장 가능 상태를 확인해 주세요."
      : status.blocked_by_unknown
        ? "‘결과 확인 필요’ 메시지가 있습니다. Instagram에서 결과를 확인하고 해결 기록을 남겨 주세요."
        : support === null
          ? "지원하는 답장 형식을 확인할 수 없습니다. 대화를 새로고침해 주세요."
          : !support
            ? textOnly
            : !status.allowed
              ? failure(status.failure_code)
              : expired(state)
                ? "답장 가능 시간이 끝났습니다. 새 DM을 받았다면 새로고침해 주세요."
                : `답장 가능 · ${date(status.window_expires_at)}까지 (서버 확인 기준)`;
    const handoff = byId("inbox-handoff");
    handoff.textContent = status?.handoff_active ? "자동화 재개" : "상담 시작";
    handoff.disabled = state.busy || state.loading || Boolean(state.operation) || !status || (!status.handoff_active && state.context?.mapping_status !== "verified");
    byId("inbox-handoff-state").textContent = status?.handoff_active
      ? "상담 중 · 이 사용자의 자동 답장은 중지됩니다. 상담 시작 전에 이미 발송 중이던 자동 답장은 취소되지 않습니다."
      : "자동화 상태 · 직접 답장하려면 상담을 시작하세요. 이미 발송 중인 자동 답장은 상담을 시작해도 취소되지 않습니다.";
    byId("inbox-thread-refresh").disabled = state.loading;
    byId("inbox-older").disabled = state.loading;
    byId("inbox-older").hidden = !state.beforeMessages && !state.beforeReplies && !state.beforeEchoes;
    for (const button of byId("inbox-messages").querySelectorAll("button[data-mutation]")) button.disabled = button.dataset.unavailable === "true" || state.busy || Boolean(state.operation) || (["retry", "reschedule"].includes(button.dataset.mutation) && blocked);
    for (const item of byId("inbox-messages").querySelectorAll("[data-reply-id]")) for (const input of item.querySelectorAll("textarea, input")) input.disabled = state.operation?.replyId === item.dataset.replyId;
  }

  function replyCard(state, reply) {
    const item = node("article", "", "inbox-message outgoing-message");
    item.dataset.replyId = reply.id;
    const label = reply.status === "unknown" && reply.resolved_at ? "검토 완료 · 재전송 안 함" : reply.status === "pending" && reply.scheduled_at ? "예약 대기" : sendStatusLabel(reply.status);
    item.append(node("p", reply.text, "bubble outgoing"), node("p", `${label} · ${date(reply.sent_at || reply.created_at)}`, `hint ${["failed", "unknown"].includes(reply.status) ? "reply-warning" : ""}`));
    if (reply.scheduled_at) {
      item.append(node("p", `예정 · ${reminderLabel(wallClock(Date.parse(reply.scheduled_at), reply.schedule_time_zone))} (${formatText(reply.schedule_time_zone)})`, "hint"));
      scheduledReplyActions(state, reply, item);
    }
    if (reply.failure_code) item.append(node("p", failure(reply.failure_code), "hint"));
    if (reply.status === "unknown" && !reply.resolved_at) item.append(node("p", "이미 도착했을 수 있어 다시 보내지 않습니다. Instagram 대화에서 결과를 확인해 주세요.", "hint"));
    const retryable = reply.status === "failed" && reply.safe_to_retry && ![...state.replies.values()].some((r) => r.retry_of === reply.id);
    if (retryable || (reply.status === "unknown" && !reply.resolved_at)) {
      const kind = retryable ? "retry" : "resolution",
        action = node("form", "", "reply-decision");
      const inputId = `reason-${reply.id}`,
        input = node("textarea");
      input.id = inputId;
      input.required = true;
      input.maxLength = 500;
      input.rows = 2;
      input.value = state.notes.get(reply.id) || "";
      input.addEventListener("input", () => state.notes.set(reply.id, input.value));
      const title = node("label", retryable ? "다시 예약하는 사유" : "확인한 결과와 처리 사유");
      title.htmlFor = inputId;
      action.append(title, input);
      if (!retryable) {
        const label = node("label", "", "toggle");
        const check = node("input");
        check.type = "checkbox";
        check.required = true;
        label.append(check, node("span", "Instagram에서 결과를 확인했습니다. 재전송하지 않습니다."));
        action.append(label);
      }
      const button = node("button", retryable ? "안전하게 다시 예약" : "재전송하지 않고 검토 완료", "secondary");
      button.type = "submit";
      button.dataset.mutation = kind;
      action.append(button);
      action.addEventListener("submit", (event) => {
        event.preventDefault();
        if (selected !== state || state.busy || state.operation || !action.reportValidity() || !input.value.trim()) return;
        if (retryable && (textSupport(state.status) !== true || !state.status?.allowed || expired(state) || state.status.blocked_by_unknown)) return;
        const body = {
          request_key: crypto.randomUUID(),
          reason: input.value.trim(),
          ...(retryable ? { expected_handoff_version: state.status.handoff_version } : { decision: "no_retry" }),
        };
        void submitOperation(state, {
          kind,
          path: `${base(state)}/replies/${reply.id}/${kind}`,
          body,
          method: "POST",
          replyId: reply.id,
        });
      });
      item.append(action);
    }
    if (reply.events?.length) {
      const details = node("details", "", "reply-audit");
      details.append(node("summary", "처리 기록"));
      const titles = {
        queued: "예약 접수",
        retry_requested: "재예약 접수",
        sending: "발송 시작",
        sent: sendStatusLabel("sent"),
        failed: "미발송 실패",
        deferred: "검사 지연",
        unknown: sendStatusLabel("unknown"),
        no_retry: "재전송 없이 검토 완료",
        rescheduled: "예약 수정",
        cancelled: "예약 취소",
      };
      for (const event of reply.events) details.append(node("p", `${date(event.created_at)} · ${titles[event.kind] || "처리 기록"}${event.scheduled_at ? ` · 예정 ${date(event.scheduled_at)}` : ""}${event.reason ? ` · ${event.reason}` : ""}`, "hint"));
      item.append(details);
    }
    return item;
  }

  function scheduledReplyActions(state, reply, item) {
    const session = epoch;
    const allowed = isAdmin() || reply.created_by === getUserId();
    const saved = state.scheduleEdits.get(reply.id);
    if ((!allowed || reply.status !== "pending") && !saved) return;
    const zone = getTimeZone() || "Asia/Seoul";
    const draft = saved || {
      text: reply.text,
      local: wallClock(Date.parse(reply.scheduled_at), zone),
      zone,
      version: reply.schedule_version,
    };
    const unavailable = !allowed || reply.status !== "pending" || draft.version !== reply.schedule_version || draft.zone !== zone;
    const details = node("details", "", "reply-decision");
    details.open = Boolean(saved);
    details.append(node("summary", "예약 수정·취소"));
    details.addEventListener("toggle", () => {
      if (details.isConnected && current(state, session) && details.open && !state.scheduleEdits.has(reply.id)) state.scheduleEdits.set(reply.id, draft);
    });
    const form = node("form");
    const text = node("textarea"),
      local = node("input");
    text.id = `schedule-text-${reply.id}`;
    text.rows = 3;
    text.maxLength = 1000;
    text.required = true;
    text.value = draft.text;
    local.id = `schedule-time-${reply.id}`;
    local.type = "datetime-local";
    local.required = true;
    local.value = draft.local;
    const textLabel = node("label", "예약 메시지"),
      timeLabel = node("label", `예약 시각 · ${formatText(draft.zone)}`);
    textLabel.htmlFor = text.id;
    timeLabel.htmlFor = local.id;
    const remember = () => {
      draft.text = text.value;
      draft.local = local.value;
      state.scheduleEdits.set(reply.id, draft);
    };
    text.addEventListener("input", remember);
    local.addEventListener("input", remember);
    local.addEventListener("keydown", (event) => {
      if (event.key === "Enter") event.preventDefault();
    });
    form.append(textLabel, text, timeLabel, local);
    if (unavailable) form.append(node("p", "예약 상태나 시간대가 바뀌었습니다. 입력은 보존했습니다. 최신 예약을 다시 확인한 뒤 편집해 주세요.", "hint reply-warning"));
    const actions = node("div", "", "composer-actions");
    const save = node("button", "예약 수정", "secondary"),
      cancel = node("button", "예약 취소", "secondary"),
      reset = node("button", "최신 예약으로 다시 편집", "secondary");
    save.type = "submit";
    save.dataset.mutation = "reschedule";
    save.dataset.unavailable = String(unavailable);
    cancel.type = "button";
    cancel.dataset.mutation = "cancel";
    cancel.dataset.unavailable = String(unavailable);
    reset.type = "button";
    reset.dataset.mutation = "schedule-reset";
    reset.addEventListener("click", () => {
      if (selected !== state || state.busy || state.operation) return;
      state.scheduleEdits.delete(reply.id);
      timeline(state);
      controls();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (selected !== state || state.busy || state.operation || save.disabled || !form.reportValidity() || !text.value.trim()) return;
      remember();
      void submitOperation(state, {
        kind: "reschedule",
        path: `${base(state)}/replies/${reply.id}/schedule`,
        method: "PATCH",
        replyId: reply.id,
        body: {
          request_key: crypto.randomUUID(),
          expected_version: draft.version,
          text: draft.text,
          schedule_local: draft.local,
          expected_time_zone: draft.zone,
        },
      });
    });
    cancel.addEventListener("click", () => {
      if (selected !== state || state.busy || state.operation || cancel.disabled) return;
      remember();
      void submitOperation(state, {
        kind: "cancel",
        path: `${base(state)}/replies/${reply.id}/cancel`,
        method: "POST",
        replyId: reply.id,
        body: { request_key: crypto.randomUUID(), expected_version: draft.version },
      });
    });
    actions.append(save, cancel, reset);
    form.append(actions);
    details.append(form);
    item.append(details);
  }

  // Line icons for the message notices, drawn like the navigation icons in index.html.
  const noticePaths = {
    attachment: "M20 11.5l-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8",
    deleted: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M5.6 5.6l12.8 12.8",
    unsupported: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 7.5v5.5 M12 16.5v.01",
  };
  function noticeIcon(kind) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", noticePaths[kind]);
    svg.append(path);
    return svg;
  }

  // One stored message's bubble and the note under it, for a received message and for an echo alike.
  function messageBody(item, content, side) {
    // Attachments, unsupported and withdrawn messages show a text notice with an icon, drawn apart from the sender's
    // own words; the service never stores their media (#20).
    if (content.notice) {
      const bubble = node("p", "", `bubble ${side} notice notice-${content.notice}`);
      bubble.append(noticeIcon(content.notice), node("span", content.body));
      item.append(bubble);
    } else item.append(node("p", content.body, `bubble ${side}`));
    // A typed DM's attachments are named under its bubble with the clip icon; a notice bubble already shows it.
    if (content.note && content.notice) item.append(node("p", content.note, "hint"));
    else if (content.note) {
      const note = node("p", "", "hint message-note");
      note.append(noticeIcon("attachment"), node("span", content.note));
      item.append(note);
    }
  }

  function timeline(state) {
    // Echoes (messages the account sent from the Instagram app, #20) have their own IDs, so each source keeps its prefix.
    const rows = [
      ...[...state.messages.values()].map((message) => ({ time: message.message_at, id: `m:${message.id}`, message })),
      ...[...state.replies.values()].map((reply) => ({ time: reply.created_at, id: `r:${reply.id}`, reply })),
      ...visibleEchoes(state.echoes.values(), state.replies.values()).map((echo) => ({ time: echo.message_at, id: `e:${echo.id}`, echo })),
    ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || a.id.localeCompare(b.id));
    const fragment = document.createDocumentFragment();
    for (const row of rows) {
      if (row.reply) {
        fragment.append(replyCard(state, row.reply));
        continue;
      }
      if (row.echo) {
        const item = node("article", "", "inbox-message outgoing-message echo-message");
        messageBody(item, echoContent(row.echo), "outgoing");
        item.append(node("p", `${echoLabel} · ${date(row.time)}`, "hint"));
        fragment.append(item);
        continue;
      }
      const item = node("article", "", "inbox-message incoming-message");
      messageBody(item, messageContent(row.message), "incoming");
      // The sender's edit replaced the stored text; only the latest text and the edit count are kept.
      const edited = row.message.deleted_at ? "" : editedLabel(row.message.edit_count);
      item.append(node("p", `${row.message.kind === "postback" ? "버튼 응답 · " : "수신 · "}${edited ? `${edited} · ` : ""}${date(row.time)}`, "hint"));
      fragment.append(item);
    }
    if (!rows.length) fragment.append(node("p", "보관한 메시지가 없습니다.", "hint"));
    byId("inbox-messages").replaceChildren(fragment);
  }

  // A withdrawal keeps the message ID and time, so a list loaded before it still shows the withdrawn text (#20). The
  // conversation response carries the newest message's kind and preview as the list picks them (`latest`), so the row
  // takes them whatever page loaded. List and conversation requests share one start sequence (`seq`): a row that a
  // list request started after this conversation read already set is newer, so the response leaves it alone. The count
  // and time stay until the list reloads, as before.
  function refreshListedPreview(state, latest, seq) {
    const entry = listed.get(conversationKey(state));
    if (!entry || !latest || (entry.row.preview_seq ?? 0) > seq) return;
    entry.row.last_message_kind = latest.last_message_kind;
    entry.row.last_message_preview = latest.last_message_preview;
    entry.row.preview_seq = seq;
    rowContent(entry.button, entry.row);
  }

  async function loadConversation(older = false) {
    const state = selected;
    if (!state || (older && (state.loading || (!state.beforeMessages && !state.beforeReplies && !state.beforeEchoes)))) return;
    const session = epoch,
      request = ++state.readRequest,
      previewAt = ++previewSeq,
      writes = state.convoWrites,
      labelWrites = state.labelWrites,
      reminderWrites = state.reminderWrites;
    state.loading = true;
    byId("inbox-message-status").textContent = "대화와 발송 상태를 불러오고 있습니다…";
    controls();
    try {
      const [messages, replies, echoes, status, context] = await Promise.all([
        older && !state.beforeMessages ? { messages: [], before: null } : api(`${base(state)}${older ? `?before=${encodeURIComponent(state.beforeMessages)}` : ""}`),
        older && !state.beforeReplies ? { replies: [], before: null } : api(`${base(state)}/replies${older ? `?before=${encodeURIComponent(state.beforeReplies)}` : ""}`),
        older && !state.beforeEchoes ? { echoes: [], before: null } : api(`${base(state)}/echoes${older ? `?before=${encodeURIComponent(state.beforeEchoes)}` : ""}`),
        api(`${base(state)}/reply-status`),
        api(`${base(state)}/context`),
      ]);
      if (!current(state, session) || request !== state.readRequest) return;
      if (!older) {
        state.messages.clear();
        state.replies.clear();
        state.echoes.clear();
      }
      for (const row of messages.messages) state.messages.set(row.id, row);
      if (!older) refreshListedPreview(state, messages.latest, previewAt);
      if (messages.state && writes === state.convoWrites) state.convo = messages.state;
      if (messages.label_set && labelWrites === state.labelWrites) showLabelSet(state, messages.label_set);
      if ("reminder" in messages && reminderWrites === state.reminderWrites) showReminder(state, messages.reminder);
      for (const row of replies.replies) state.replies.set(row.id, row);
      for (const row of echoes.echoes) state.echoes.set(row.id, row);
      for (const id of state.notes.keys()) {
        const reply = state.replies.get(id);
        if (reply && !((reply.status === "unknown" && !reply.resolved_at) || (reply.status === "failed" && reply.safe_to_retry && ![...state.replies.values()].some((row) => row.retry_of === id)))) state.notes.delete(id);
      }
      state.beforeMessages = messages.before;
      state.beforeReplies = replies.before;
      state.beforeEchoes = echoes.before;
      state.status = status;
      state.context = context;
      const remaining = Date.parse(status.window_expires_at) - Date.parse(status.checked_at);
      state.deadline = Number.isFinite(remaining) && remaining > 0 ? performance.now() + remaining : 0;
      clearTimeout(expiryTimer);
      if (remaining > 0)
        expiryTimer = setTimeout(
          () => {
            if (current(state, session)) controls();
          },
          Math.min(remaining + 10, 2147483647),
        );
      timeline(state);
      byId("inbox-message-status").textContent = "수신과 수동 답장 이력입니다. 새로고침으로 최신 발송 상태를 확인하세요.";
      // Messages arrive newest first, so the first one of a fresh load is the newest stored message.
      if (!older && messages.messages.length) void markRead(state, session, messages.messages[0].id);
    } catch (error) {
      if (!current(state, session) || request !== state.readRequest) return;
      state.status = null;
      byId("inbox-message-status").textContent = `${errorMessage(error)} 대화 새로고침으로 다시 확인해 주세요.`;
    } finally {
      if (current(state, session) && request === state.readRequest) {
        state.loading = false;
        controls();
      }
    }
  }

  async function submitOperation(state, operation) {
    if (state.busy || selected !== state) return;
    const session = epoch,
      restoreFocus = holdFocus();
    state.operation = operation;
    state.busy = true;
    state.notice = "요청을 접수하고 있습니다…";
    controls();
    try {
      await api(operation.path, operation.method, operation.body);
      if (epoch !== session) return;
      state.operation = null;
      if (operation.kind === "create") {
        state.draft = "";
        state.scheduleEnabled = false;
        state.scheduleLocal = "";
      }
      if (operation.replyId) state.notes.delete(operation.replyId);
      if (operation.replyId && ["reschedule", "cancel"].includes(operation.kind)) state.scheduleEdits.delete(operation.replyId);
      state.notice =
        operation.kind === "cancel"
          ? "예약을 취소했습니다. 이 메시지는 보내지 않습니다."
          : operation.kind === "reschedule"
            ? "예약을 수정했습니다. 새 예정 시각을 이력에서 확인해 주세요."
            : operation.kind === "resolution"
              ? "검토 결과를 기록했습니다. 메시지는 다시 보내지 않습니다."
              : operation.kind === "handoff"
                ? "상담 상태를 변경했습니다."
                : operation.kind === "create" && !operation.body.schedule_local
                  ? "보내기를 요청했습니다. Meta 접수 여부는 이력에서 확인해 주세요."
                  : "예약을 접수했습니다. 처리 결과는 이력에서 확인해 주세요.";
    } catch (error) {
      if (epoch !== session) return;
      if (error.status >= 400 && error.status < 500) {
        state.operation = null;
        state.notice = failure(error.code);
      } else state.notice = "요청의 접수 여부를 확인하지 못했습니다. 문구를 변경하지 않고 같은 요청의 접수를 확인해 주세요.";
    } finally {
      if (epoch === session) {
        state.busy = false;
        if (!state.operation && state.scheduleZone !== getTimeZone()) {
          state.scheduleLocal = "";
          state.scheduleZone = getTimeZone();
        }
        if (selected === state) {
          controls();
          // After the reload, which re-renders the history: a history card's button is then replaced and stays unfocused.
          if (!state.operation) await loadConversation();
          restoreFocus();
        }
      }
    }
  }

  function conversationKey(state) {
    return `${state.row.connection_id}:${state.row.recipient_id}`;
  }

  // The sender username comes only from the list, and an identity link can be confirmed or detached between list
  // loads, so choosing a conversation and every list load that returns the open conversation rewrite the title.
  function conversationTitle(row) {
    byId("inbox-conversation-title").textContent = `@${row.username || "연결 계정"} · ${row.sender_username ? `@${row.sender_username} · ` : ""}DM 사용자 ${formatText(row.recipient_id)}`;
  }

  function choose(row) {
    clearTimeout(expiryTimer);
    const key = `${row.connection_id}:${row.recipient_id}`;
    if (!states.has(key))
      states.set(key, {
        row,
        draft: "",
        scheduleEnabled: false,
        scheduleLocal: "",
        scheduleZone: getTimeZone() || "Asia/Seoul",
        scheduleEdits: new Map(),
        notes: new Map(),
        messages: new Map(),
        replies: new Map(),
        echoes: new Map(),
        readRequest: 0,
        loading: false,
        busy: false,
        operation: null,
        convo: row.state,
        stateBusy: false,
        convoWrites: 0,
        stateNotice: "",
        readMark: null,
        readUnread: null,
        readSeq: 0,
        labelSet: row.label_set ?? { version: 0, labels: [] },
        labelDraft: null,
        labelBase: 0,
        labelBusy: false,
        labelNotice: "",
        labelWrites: 0,
        memos: [],
        memoBefore: null,
        memoLoaded: false,
        memoLoading: false,
        memoRequest: 0,
        memoDraft: "",
        memoBusy: false,
        memoNotice: "",
        reminder: row.reminder ?? null,
        reminderDraft: null,
        // The stored reminder a draft was started on; saveReminder sends its ID and version, not the latest read's.
        reminderBase: null,
        // Set when this tab saved a new workspace time zone, until a reread returns due_local in that zone.
        reminderZoneStale: false,
        // The default due time the editor showed when the member started a draft with no stored reminder.
        reminderDefault: "",
        reminderBusy: false,
        reminderNotice: "",
        reminderWrites: 0,
      });
    replyTemplates.conversationChanged();
    selected = states.get(key);
    conversationTitle(row);
    byId("inbox-thread-refresh").hidden = false;
    byId("inbox-back-to-list").hidden = false;
    for (const button of byId("inbox-conversations").children) button.setAttribute("aria-pressed", String(button.dataset.key === key));
    timeline(selected);
    renderMemos(selected);
    controls();
    void loadConversation();
    void loadMemos();
  }

  // The one-column layout stacks the conversation below the list, so only there does focusing its heading scroll.
  const oneColumn = () => matchMedia("(max-width: 700px)").matches;
  function focusConversation() {
    byId("inbox-conversation-title").focus({ preventScroll: !oneColumn() });
  }

  async function loadList(more = false) {
    if (more && (listBusy || !after)) return;
    const session = epoch,
      request = more ? listRequest : ++listRequest;
    if (!more) {
      byId("inbox-conversations").replaceChildren();
      listed.clear();
      after = null;
    }
    listBusy = true;
    byId("inbox-more").disabled = true;
    byId("inbox-status").textContent = "대화를 불러오고 있습니다…";
    const query = new URLSearchParams();
    if (byId("inbox-account").value) query.set("connection_id", byId("inbox-account").value);
    if (byId("inbox-status-filter").value) query.set("status", byId("inbox-status-filter").value);
    if (byId("inbox-assignee-filter").value) query.set("assignee", byId("inbox-assignee-filter").value);
    if (byId("inbox-label-filter").value) query.set("label", byId("inbox-label-filter").value);
    if (byId("inbox-unread").checked) query.set("unread", "true");
    if (reminderFilter) query.set("reminder", "due");
    if (searchText) query.set("q", searchText);
    if (more) query.set("after", after);
    const reads = readSeq,
      unreadOnly = query.has("unread"),
      previewAt = ++previewSeq;
    try {
      const page = await api(`/api/inbox?${query}`);
      if (epoch !== session || request !== listRequest) return;
      dueCheckedAt = Date.parse(page.checked_at);
      clockOffset = dueCheckedAt - Date.now();
      // The server always sends an integer; anything else counts as none rather than showing NaN.
      dueCount = Number.isSafeInteger(page.due_reminder_count) ? page.due_reminder_count : 0;
      for (const row of page.conversations) {
        // A read mark applied after this request started may have committed after the list snapshot; the row's
        // read position shows which came first, so an older count cannot bring the badge back and a newer DM
        // counted after the mark is kept.
        const known = states.get(`${row.connection_id}:${row.recipient_id}`);
        if (known?.readSeq > reads && known.readMark) reconcile(row, { last_read_message_id: known.readMark, unread_count: known.readUnread });
        const open = selected?.row.connection_id === row.connection_id && selected?.row.recipient_id === row.recipient_id;
        // The open conversation's title follows the newest list row even when the unread filter hides that row.
        if (open) conversationTitle(row);
        if (unreadOnly && row.unread_count === 0) continue;
        row.preview_seq = previewAt;
        const button = node("button", "", "secondary");
        rowContent(button, row);
        button.dataset.key = `${row.connection_id}:${row.recipient_id}`;
        listed.set(button.dataset.key, { row, button });
        button.setAttribute("aria-pressed", String(open));
        button.addEventListener("click", () => {
          choose(row);
          focusConversation();
        });
        byId("inbox-conversations").append(button);
      }
      after = page.after;
      reminderBadge();
      byId("inbox-status").textContent = byId("inbox-conversations").children.length
        ? "대화를 선택하세요. 초안은 대화마다 따로 보관됩니다."
        : reminderFilter && !searchText
          ? "기한이 된 내 리마인더가 없거나 다른 보기 조건에 맞지 않습니다."
          : filtered()
            ? "검색어나 보기 조건에 맞는 대화가 없습니다."
            : "보관한 DM이 없습니다. 계정에서 DM 보관을 켠 뒤 새 DM을 받아 주세요.";
    } catch (error) {
      if (epoch === session && request === listRequest) byId("inbox-status").textContent = errorMessage(error);
    } finally {
      if (epoch === session && request === listRequest) {
        listBusy = false;
        byId("inbox-more").disabled = false;
        byId("inbox-more").hidden = !after;
      }
    }
  }

  function reset() {
    epoch++;
    replyTemplates.reset();
    listRequest++;
    states.clear();
    selected = null;
    replyTemplates.conversationChanged();
    after = null;
    listBusy = false;
    assignees = [];
    labels = [];
    labelsBusy = false;
    searchText = "";
    listed.clear();
    clearTimeout(expiryTimer);
    clearInterval(reminderTimer);
    reminderTimer = undefined;
    reminderFilter = false;
    dueCount = 0;
    dueCheckedAt = 0;
    clockOffset = 0;
    reminderBadge();
    byId("inbox-account").replaceChildren(new Option("모든 계정", ""));
    byId("inbox-status-filter").value = "";
    byId("inbox-assignee-filter").value = "";
    assigneeOptions();
    byId("inbox-unread").checked = false;
    byId("inbox-search").value = "";
    byId("inbox-label-filter").replaceChildren(new Option("전체", ""));
    byId("inbox-labels-section").hidden = true;
    byId("inbox-label-form").reset();
    rules = [];
    rulesBusy = false;
    ruleEditing = null;
    byId("inbox-label-rules-section").hidden = true;
    byId("inbox-label-rule-form").reset();
    byId("inbox-label-rule-form").classList.remove("editing");
    byId("inbox-label-options").dataset.key = "";
    for (const id of ["inbox-conversations", "inbox-messages", "inbox-label-list", "inbox-label-rule-list", "inbox-label-options", "inbox-note-list"]) byId(id).replaceChildren();
    for (const id of ["inbox-status", "inbox-message-status", "inbox-reply-status", "inbox-state-status", "inbox-labels-status", "inbox-label-rules-status"]) byId(id).textContent = "";
    byId("inbox-reply-text").value = "";
    byId("inbox-send-timing").value = "now";
    byId("inbox-schedule-local").value = "";
    byId("inbox-schedule-fields").hidden = true;
    byId("inbox-note-text").value = "";
    byId("inbox-reminder-editor").reset();
    byId("inbox-reminder-status").textContent = "";
    byId("inbox-conversation-title").textContent = "대화를 선택하세요";
    for (const id of ["inbox-more", "inbox-older", "inbox-thread-refresh", "inbox-back-to-list"]) byId(id).hidden = true;
    controls();
  }
  // Admins can also pick a member; agents filter by themselves or unassigned only.
  function assigneeOptions() {
    const select = byId("inbox-assignee-filter"),
      previous = select.value;
    const options = [new Option("전체", ""), new Option("나", "me"), new Option("미배정", "none")];
    for (const member of assignees) if (member.user_id !== getUserId()) options.push(new Option(person(member), member.user_id));
    select.replaceChildren(...options);
    select.value = options.some((option) => option.value === previous) ? previous : "";
  }
  for (const id of ["inbox-status-filter", "inbox-assignee-filter", "inbox-label-filter", "inbox-unread"]) byId(id).addEventListener("change", () => void loadList());
  byId("inbox-reminder-filter").addEventListener("click", () => {
    reminderFilter = !reminderFilter;
    reminderBadge();
    void loadList();
  });
  byId("inbox-reminder-due").addEventListener("input", reminderInput);
  byId("inbox-reminder-note").addEventListener("input", reminderInput);
  byId("inbox-reminder-editor").addEventListener("submit", (event) => {
    event.preventDefault();
    if (byId("inbox-reminder-save").disabled || !event.currentTarget.reportValidity()) return;
    void saveReminder();
  });
  byId("inbox-reminder-done").addEventListener("click", () => void finishReminder("complete"));
  byId("inbox-reminder-cancel").addEventListener("click", () => void finishReminder("cancel"));
  byId("inbox-search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    searchText = byId("inbox-search").value.trim();
    void loadList();
  });
  // Clearing the box (including its clear button) shows every conversation again.
  byId("inbox-search").addEventListener("input", (event) => {
    if (!event.target.value && searchText) {
      searchText = "";
      void loadList();
    }
  });
  byId("inbox-claim").addEventListener("click", () => {
    if (!selected?.convo || byId("inbox-claim").disabled) return;
    const mine = selected.convo.assignee?.user_id === getUserId();
    void changeConversation({ assignee_user_id: mine ? null : getUserId() });
  });
  byId("inbox-close").addEventListener("click", () => {
    if (!selected?.convo || byId("inbox-close").disabled) return;
    void changeConversation({ status: selected.convo.status === "closed" ? "open" : "closed" });
  });
  byId("inbox-assign").addEventListener("change", (event) => {
    if (!selected?.convo) return;
    const value = event.target.value || null;
    if (value === (selected.convo.assignee?.user_id ?? null)) return;
    void changeConversation({ assignee_user_id: value });
  });
  byId("inbox-account").addEventListener("change", () => {
    selected = null;
    replyTemplates.conversationChanged();
    byId("inbox-messages").replaceChildren();
    byId("inbox-conversation-title").textContent = "대화를 선택하세요";
    byId("inbox-thread-refresh").hidden = true;
    byId("inbox-back-to-list").hidden = true;
    clearTimeout(expiryTimer);
    controls();
    void loadList();
  });
  byId("inbox-refresh").addEventListener("click", () => {
    void replyTemplates.load();
    void loadLabels();
    void loadList();
    if (selected) {
      void loadConversation();
      void loadMemos();
    }
  });
  byId("inbox-more").addEventListener("click", () => void loadList(true));
  byId("inbox-older").addEventListener("click", () => void loadConversation(true));
  // A filter or reload can leave the chosen conversation out of the list; then the first listed one takes focus.
  byId("inbox-back-to-list").addEventListener("click", () => {
    const list = byId("inbox-conversations");
    (list.querySelector('[aria-pressed="true"]') ?? list.querySelector("button") ?? byId("inbox-search")).focus();
  });
  byId("inbox-thread-refresh").addEventListener("click", () => {
    void loadConversation();
    void loadMemos();
  });
  byId("inbox-label-editor").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!byId("inbox-label-save").disabled) void saveLabels();
  });
  byId("inbox-note-text").addEventListener("input", (event) => {
    if (selected && !selected.memoBusy) {
      selected.memoDraft = event.target.value;
      selected.memoNotice = "";
      memoControls();
    }
  });
  byId("inbox-note-text").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      if (!byId("inbox-note-add").disabled) byId("inbox-note-form").requestSubmit();
    }
  });
  byId("inbox-note-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!byId("inbox-note-add").disabled) void addMemo();
  });
  byId("inbox-notes-older").addEventListener("click", () => void loadMemos(true));
  byId("inbox-label-form").elements.name.addEventListener("input", (event) => checkLabelName(event.target));
  byId("inbox-label-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (labelsBusy || !form.reportValidity()) return;
    void manageLabels(async () => {
      await api("/api/inbox/labels", "POST", { name: form.elements.name.value });
      form.reset();
      return "라벨을 추가했습니다.";
    });
  });
  for (const name of ["keywords", "excluded_keywords"]) byId("inbox-label-rule-form").elements[name].addEventListener("input", (event) => checkRuleWords(event.target));
  byId("inbox-label-rule-form").addEventListener("submit", (event) => {
    event.preventDefault();
    saveRule(event.currentTarget);
  });
  byId("inbox-label-rule-cancel").addEventListener("click", () => {
    stopRuleEdit();
    byId("inbox-label-rules-status").textContent = "";
  });
  byId("inbox-send-timing").addEventListener("change", (event) => {
    if (!selected || selected.operation || selected.busy) return;
    selected.scheduleEnabled = event.target.value === "later";
    if (selected.scheduleZone !== getTimeZone()) selected.scheduleLocal = "";
    selected.scheduleZone = getTimeZone();
    controls();
  });
  byId("inbox-schedule-local").addEventListener("input", (event) => {
    if (!selected || selected.operation || selected.busy) return;
    selected.scheduleLocal = event.target.value;
    selected.scheduleZone = getTimeZone();
    controls();
  });
  byId("inbox-schedule-local").addEventListener("keydown", (event) => {
    if (event.key === "Enter") event.preventDefault();
  });
  byId("inbox-reply-text").addEventListener("input", (event) => {
    if (selected && !selected.operation && !selected.busy) {
      selected.draft = event.target.value;
      selected.notice = "";
      controls();
    }
  });
  byId("inbox-reply-text").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      if (!byId("inbox-send").disabled) byId("inbox-composer").requestSubmit();
    }
  });
  for (const kind of ["paste", "drop", "dragover"])
    byId("inbox-composer").addEventListener(kind, (event) => {
      const transfer = event.clipboardData || event.dataTransfer;
      if (!transfer || !(transfer.files?.length || Array.from(transfer.items || []).some((item) => item.kind === "file") || Array.from(transfer.types || []).includes("Files"))) return;
      event.preventDefault();
      // Do not replace the uncertain-receipt instructions while that original request is locked.
      if (kind !== "dragover" && selected && !selected.operation && !selected.busy) {
        selected.notice = textOnly;
        controls();
      }
    });
  byId("inbox-composer").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!selected || byId("inbox-send").disabled || !event.currentTarget.reportValidity()) return;
    const state = selected;
    if (textSupport(state.status) !== true || !state.status?.allowed || expired(state) || state.status.blocked_by_unknown) return;
    void submitOperation(state, {
      kind: "create",
      path: `${base(state)}/replies`,
      method: "POST",
      body: {
        request_key: crypto.randomUUID(),
        expected_handoff_version: state.status.handoff_version,
        text: state.draft,
        content_type: "text",
        ...(state.scheduleEnabled ? { schedule_local: state.scheduleLocal, expected_time_zone: state.scheduleZone } : {}),
      },
    });
  });
  byId("inbox-request-check").addEventListener("click", () => {
    if (selected?.operation) void submitOperation(selected, selected.operation);
  });
  byId("inbox-handoff").addEventListener("click", () => {
    if (!selected || byId("inbox-handoff").disabled) return;
    const state = selected;
    void submitOperation(state, {
      kind: "handoff",
      path: `${base(state)}/handoff`,
      method: "PUT",
      body: { active: !state.status.handoff_active, expected_version: state.status.handoff_version },
    });
  });
  reset();
  return {
    reset,
    // Drops drafts and the open conversation of a connection whose data was deleted, then reloads the list.
    forgetConnection(connectionId) {
      for (const key of states.keys()) if (key.startsWith(`${connectionId}:`)) states.delete(key);
      if (selected?.row.connection_id === connectionId) {
        selected = null;
        replyTemplates.conversationChanged();
        byId("inbox-messages").replaceChildren();
        byId("inbox-conversation-title").textContent = "대화를 선택하세요";
        byId("inbox-thread-refresh").hidden = true;
        byId("inbox-back-to-list").hidden = true;
        clearTimeout(expiryTimer);
      }
      controls();
      void loadList();
    },
    loadList,
    loadConversation,
    // After this tab saves a new workspace time zone: stored due_local values and draft due times are in the old zone,
    // while the server reads a sent due_local in the new one. Drafts are dropped, edits of a stored reminder wait for
    // a reread, and the open conversation and the list are read again.
    timeZoneChanged() {
      zoneChanges++;
      for (const state of states.values()) {
        if (!state.operation) {
          if (state.scheduleLocal) state.notice = "작업 공간 시간대가 바뀌었습니다. 문구는 보존했으니 예약 시각을 다시 선택해 주세요.";
          state.scheduleLocal = "";
          state.scheduleZone = getTimeZone();
        }
        if (reminderDirty(state)) state.reminderNotice = "작업 공간 시간대가 바뀌어 편집하던 리마인더를 지웠습니다. 새 시간대로 다시 정해 주세요.";
        state.reminderDraft = null;
        state.reminderZoneStale = Boolean(state.reminder);
      }
      if (selected) {
        reminderControls();
        void loadConversation();
      }
      if (listed.size) void loadList();
    },
    renderSendSettings,
    hasDrafts: () =>
      replyTemplates.hasDrafts() || [...states.values()].some((state) => state.draft || state.scheduleLocal || state.scheduleEdits.size || state.operation || state.memoDraft.trim() || state.labelDraft || reminderDirty(state) || [...state.notes.values()].some(Boolean)),
    initialize() {
      void replyTemplates.load();
      const select = byId("inbox-account"),
        previous = select.value;
      select.replaceChildren(new Option("모든 계정", ""));
      for (const account of getConnections()) select.append(new Option(account.username || account.account_id, account.id));
      if (getConnections().some((account) => account.id === previous)) select.value = previous;
      byId("inbox-labels-section").hidden = !isAdmin();
      byId("inbox-label-rules-section").hidden = !isAdmin();
      clearInterval(reminderTimer);
      reminderTimer = setInterval(tickReminders, 60000);
      void loadLabels();
      void loadRules();
      void loadList();
      if (isAdmin()) {
        const session = epoch;
        api("/api/inbox/assignees")
          .then((result) => {
            if (epoch !== session) return;
            assignees = result.assignees;
            assigneeOptions();
            conversationControls();
          })
          .catch(() => undefined);
      }
    },
  };
}
