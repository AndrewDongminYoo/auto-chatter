# 보안 회귀 점검 6차: 수신·받은편지함, 발송 한도, 비밀값과 권한

## 범위

[5차 점검](2026-11-28-security-regression-audit-5.md)이 범위에서 뺀 서버 변경을 2026-12-20 `main` `aa55447` 기준으로 점검했습니다.

- 수신과 받은편지함: 댓글 작성자 사용자명 #394, 확인된 연결의 사용자명 #402, DM 사용자명 프로필 조회 #405, 첨부·미지원 메시지·회수 #412, 수정과 발신 에코 #424
- 발송 조건과 한도: DM 시작 플로 제한 #404, 활성 연락처 원장 #407, 활성 연락처 한도 #410, 요금제별 쓰기 한도 #414, 메모와 동의 상한 #416, 캠페인 시간당 예산 이월 #431
- 비밀값과 권한: 토큰 암호화 키 회전 #406, 연결 상태 확인의 POST 전환 #398, 공개 함수 실행 권한 제한 #428

기능별 불변 조건은 [CLAUDE.md](../../CLAUDE.md), [기능별 불변 조건](../agents/feature-invariants.md)과 각 명세가 소유하므로 여기서 다시 적지 않습니다.
세 관점으로 나눠 코드를 읽었고, 결함으로 보고된 항목은 로컬 임시 PostgreSQL에서 테스트로 재현했습니다.

## 고친 것

각 테스트는 고치기 전의 코드에서 실패하고 고친 뒤 통과하는 것을 확인했습니다.

### 1. 다른 사이트에서 연 `GET /api/inbox`가 저장된 토큰으로 Meta를 호출하고 DB에 씀 (낮음)

- `requireSameOrigin`은 GET이 아닌 요청에만 적용됩니다(`src/app/api.ts`). 세션 쿠키는 `SameSite=Lax`라서 다른 사이트에서의 최상위 탐색 GET에도 붙습니다.
- 고치기 전에는 다른 사이트에서 연 `GET /api/inbox`가 `listInbox` → `refreshDmProfiles`를 거쳐 피해자의 저장 토큰으로 Graph 프로필 조회를 최대 5번 하고, `instagram_dm_profiles` 행을 만들거나 갱신하며, `INBOX_LIST_LIMIT`를 썼습니다.
- 공격자는 응답을 읽거나 저장 값을 고를 수 없습니다. #398이 연결 상태 확인에서 고친 것과 같은 종류이며, 이 경로는 UUID를 몰라도 됩니다.
- 미디어 경로(`GET /api/connections/:id/media`)도 Meta를 호출했습니다. 쓰지는 않으며 연결 UUID가 필요합니다.
- `/api/inbox`와 미디어 경로의 GET은 `Sec-Fetch-Site`가 있고 `same-origin`이나 `none`이 아니면 `403 cross_site_request`입니다(`refuseCrossSiteGet`).
  - 모든 `/api/*` GET에 걸지 않았습니다. `/api/instagram/callback`은 instagram.com에서 리디렉션되어 오는 교차 사이트 GET입니다. `/api/auth/*`에는 GET이 없습니다.
  - `Sec-Fetch-Site`를 보내지 않는 브라우저는 이 검사로 보호되지 않습니다. 더 강한 대안은 프로필 갱신을 대시보드가 부르는 POST로 옮기는 것입니다.
- 테스트: `src/app/inbox-dm-profiles.db.test.ts`의 교차 사이트 받은편지함 탐색은 Graph 호출과 프로필 행이 없습니다. 고치기 전에는 Graph 호출 1건이 있었습니다. `src/app/api.test.ts`에서 미디어 경로의 `cross-site`·`same-site`는 403이고 Graph 호출이 없으며, `same-origin`·`none`은 200입니다. 같은 파일에서 `cross-site`로 표시된 OAuth 콜백은 코드 교환까지 갑니다. 검사를 모든 GET에 걸면 이 콜백 테스트가 실패하는 것을 확인했습니다.

### 2. 회신 대기 플로가 짝 없는 서로게이트가 든 DM을 받으면 웹훅 본문의 DM 전체가 롤백됨 (낮음)

- DM 본문은 길이만 검사합니다. 회신을 텍스트 필드에 저장하는 대기 단계는 `isValidFieldValue`로 값을 검사하는데, 이 함수는 `\p{Cc}`와 `\p{Cf}`만 거절하고 `\p{Cs}`는 받았습니다(`src/app/contact-fields.ts`).
- 저장할 때 `JSON.stringify("\ud800")::jsonb`가 `invalid input syntax for type json`으로 실패하고, `ingestMessages` 트랜잭션이 같은 본문의 다른 DM과 함께 롤백되었습니다. 웹훅은 503을 돌려주므로 Meta가 다시 보낼 때마다 같은 오류가 났습니다.
- 서명된 본문이라 공격자가 고를 수 있는 것은 실제 DM의 내용뿐입니다. Meta가 짝 없는 서로게이트 이스케이프를 실제로 보내는지는 확인하지 못했습니다.
- `isValidFieldValue`의 텍스트 분기가 `\p{Cs}`도 거절합니다. 이 함수를 쓰는 다른 경로(필드 저장, 플로 정의, 공개 API 연락처 쓰기)도 jsonb에 저장하므로 함께 거절됩니다. 대기 단계 결과는 `reply_invalid`이고 실행은 계속됩니다. 1000자 초과 회신과 같은 처리입니다.
- 테스트: `src/app/flow-reply-wait.db.test.ts`에서 짝 없는 서로게이트 회신이 `reply_invalid`로 기록되고 실행이 계속됩니다. 고치기 전에는 위 PostgreSQL 오류로 실패했습니다.

### 3. 미디어 경로가 키 설정 오류를 "다시 연결하세요"로 보고함 (낮음)

- `connectionMedia`는 `openSecret`의 모든 예외를 `409 media_reconnect_required`로 바꿨습니다(`src/app/instagram-media.ts`).
- `TOKEN_ENCRYPTION_KEY_PREVIOUS`가 형식에 맞지 않을 때도 같은 답이 나왔습니다. 규칙을 만들 때 이 경로를 거치므로 사용자에게 재연결을 안내했지만, 재연결도 같은 키 때문에 503으로 실패합니다.
- 이전 키를 너무 일찍 지워 v2 행의 키 ID가 키 링에 없는 경우는 재연결하면 현재 키로 다시 봉인되므로 `409`를 그대로 둡니다.
- 구독 확인, 토큰 갱신, 프로필 조회, 큐는 같은 오류를 재연결 표시 없이 따로 분류합니다.
- 토큰을 열기 전에 키 링을 검증하고, 키 오류이면 OAuth 흐름과 같이 `503 instagram_not_configured`를 돌려줍니다.
- 테스트: `src/app/instagram-media.test.ts`에서 형식이 틀린 이전 키는 Graph 호출 없이 `503 instagram_not_configured`입니다. 고치기 전에는 `409 media_reconnect_required`였습니다.

## 추가한 방어 회귀 테스트

코드에는 방어가 있지만 테스트가 없던 경계입니다.
각 테스트는 지금의 코드에서 통과하고, 괄호 안의 변이를 넣으면 실패하는 것을 확인했습니다.

- `src/app/webhook-delivery.test.ts`: 봉인한 서명 비밀값이 다른 엔드포인트, 다른 작업 공간, 토큰 문맥(`${workspaceId}:${accountId}` 형태)에서 열리지 않습니다. (`signingKeyContext`가 종류 접두사 없이 `${workspaceId}:${endpointId}`를 돌려줌)
- `src/app/token-key-rewrap.db.test.ts`: 재봉인이 읽은 뒤에 연결 해제가 토큰을 NULL로 바꾸면, 재봉인이 그 토큰을 되살리지 않습니다. (`AND c.access_token_encrypted=u.old` 제거)
- `src/app/instagram-subscription-check.db.test.ts`: 복호화되지 않는 토큰은 재연결 표시(`reauth_required_at`)를 남기지 않습니다. (`undecryptable`도 `token_rejected`처럼 기록)
- `src/app/instagram-oauth.db.test.ts`: 암호화 키가 틀린 토큰 갱신도 재연결 표시를 남기지 않습니다. (`openSecret` 실패 시 `markReauthRequired` 호출)
- `src/app/api.test.ts`: 허용 목록에 있지만 이메일을 확인하지 않은 사용자는 Instagram OAuth URL을 받지 못하고 `401 confirmed_email_required`입니다. (`auth.ts`의 `email_confirmed_at` 검사 제거)
- `src/app/inbox-dm-profiles.db.test.ts`: 다른 작업 공간 연결의 대화를 `refreshDmProfiles`에 넘겨도 그 연결 행을 읽지 않습니다. (`workspace_id=$1`을 `$1::uuid IS NOT NULL`로 바꿈)
  - Graph 호출과 프로필 행은 AAD 문맥과 받은편지함 메시지의 복합 외래 키가 따로 막으므로, 이 변이에서 실패하는 단언은 다른 연결의 `token_unreadable` 로그가 없다는 단언뿐입니다.
- `src/instagram/reply-worker.db.test.ts`: 활성 연락처 한도를 읽지 못하면 비공개 답장을 보내지 않고 `pending`(`active_contact_limit_unavailable`)으로 미룹니다. `assertActiveContactLimit`도 읽기 실패를 `retry` 처리로 바꿉니다. (워커의 catch가 미루지 않고 진행 / `throw`를 `return`으로 바꿈)

## 테스트를 추가하지 않은 방어

아래 방어는 코드에 있지만 이번에 테스트를 추가하지 않았습니다. 괄호 안은 테스트가 잡아야 할 변이입니다.

- 이전 키만으로 서명 비밀값을 여는 웹훅 전달 경로 (`deliverDueWebhooks`에 `tokenKeys(env)` 대신 현재 키만 넘김)
- 12바이트 IV와 16바이트 태그를 요구하는 v2 봉투 형식 검사 (`tag.length !== 16` 제거)
- 한 본문에 계정별 항목이 여러 개일 때 항목 단위의 `recipient === entry.id` 검사 (`payload.entry[0].id`와 비교)
- 수정 이벤트가 자기 계정의 메시지에만 적용되는 `c.account_id=$1` 조인 (조인 조건 제거)
- 수정 이벤트가 postback을 바꾸지 못하게 하는 `m.kind='text'` 조건 (조건 제거)
- 이전 키로 봉인한 토큰으로 프로필을 조회하는 경로 (`openSecret`에 현재 키만 넘김)
- Node 비공개 답장 경로에서 한도 초과 작업 공간의 `provider_called_at`이 NULL로 남는 것 (한도 검사를 기록 뒤로 옮김)
- 상한에 걸린 동의 부여 두 건의 동시 요청 (`channel-consent.ts`의 `FOR NO KEY UPDATE` 제거)
- migration 084를 두 번 적용해도 이월 값과 트리거가 하나씩 남는 것 (제약 `DO` 블록의 `IF NOT EXISTS` 제거)
- 알 수 없는 요금제에서 `planLimits`가 예외를 던져 발송을 미루는 것 (`free`로 대체)

## 결정한 것과 남은 확인

- **외부인이 무료 작업 공간을 이달 한도 초과 상태로 만들 수 있음 (중간, 확인됨).**
  [활성 연락처 한도 설계](../specs/2026-11-25-active-contact-limit-design.md)는 "새 사람의 댓글 하나로 초과 상태가 될 수 있으며, 이것은 의도된 동작"이라고 받아들입니다.
  그러나 Instagram 계정 26개가 댓글이나 DM을 하나씩 보내면 무료 작업 공간(한도 25)의 모든 발송이 그달 끝까지 `blocked`(`active_contact_limit`)로 끝난다는 점, 즉 외부인이 일부러 일으킬 수 있다는 점은 적혀 있지 않습니다.
  선택지는 두 가지였습니다. 이 위험을 받아들인 성질로 명세에 적거나, 받기만 한 연락처는 한도까지만 세고 넘기지 않게 해서 이미 센 사람에게는 계속 답할 수 있게 하는 것입니다.
  2026-12-20에 두 번째 안으로 정했고, 설계의 [정정 절](../specs/2026-11-25-active-contact-limit-design.md#정정-2026-12-20-받기만-한-새-사람의-상한)에 적은 대로 구현했습니다.
- **Supabase 이메일 자동 확인 설정 (일부 확인).** Instagram 연결 허용 목록은 `email_confirmed_at`이 있는 사용자만 통과시킵니다. 운영 Supabase에서 이메일 확인이 꺼져 있으면 가입할 때 `email_confirmed_at`이 채워지므로, 허용 목록의 주소로 가입한 누구나 이 관문을 통과합니다.
  2026-12-20에 운영 대시보드에서 "Secure email change"가 켜져 있는 것을 확인했습니다. "Confirm email"(이메일 확인 필수)은 아직 확인하지 않았습니다.

## 그럴듯하지만 재현하지 않은 것

- **큐 깨우기의 공평성 (중간, 추정).** 큐는 모든 테넌트가 함께 쓰고 한 번에 메시지 하나를 처리합니다(`wrangler.json`, `max_concurrency: 1`, `max_batch_size: 1`).
  서명된 웹훅마다 계정 범위 깨우기가 연결마다 메시지를 보내며 이미 큐에 있는 연결을 건너뛰지 않고, 각 메시지는 끝날 때 자기 연결을 다시 깨웁니다.
  밀린 일이 있는 연결 A에 웹훅이 N번 오면 A의 메시지 N개가 계속 돌아서 A가 큐의 약 N/(N+1)을 차지할 수 있습니다.
  [발송 한도 명세](../specs/2026-10-12-send-quotas.md#cron-깨우기의-공평성)의 공평성 논증은 연결당 메시지 하나를 전제하고, 테스트는 cron 깨우기만 다룹니다. Cloudflare Queues의 실제 전달 동작은 확인하지 않았습니다.
  제안: 메시지를 발행할 때 연결에 "큐에 있음" 표시를 남기고 소비자가 claim할 때 지우며, 계정 범위 깨우기는 표시가 있는 연결을 건너뜁니다.

## 참고 사항

- 회수(`withdrawInboxMessage`)와 에코 회수는 저장된 행의 `recipient_id`를 발신자와 비교하지 않습니다. 수정 경로는 비교합니다. `account_id`가 고유하고 본문이 서명되어 있어 다른 테넌트에 영향은 없습니다.
- 수신자 없이 먼저 도착한 에코 회수 행은 `recipient_id`가 NULL이라 `delete_person_data`가 지우지 못합니다. 행에는 `message_id`만 있고, 연결·작업 공간 삭제는 지웁니다.
- 첨부 제목의 양방향 제어 문자(U+202E 등)가 같은 span의 "Instagram 앱에서 확인하세요" 문구 순서를 뒤집을 수 있습니다. HTML 삽입 경로는 없습니다. 제목을 `unicode-bidi: isolate`인 별도 요소에 넣거나 `\p{Cf}`를 지우면 됩니다.
- 접근 권한 카탈로그 테스트는 `relkind IN ('r','p')`만 봅니다. `supabase-access.sql`은 함수의 기본 권한만 회수하므로, 나중에 뷰나 시퀀스가 생기면 Supabase 기본 권한이 적용될 수 있습니다. 지금은 뷰가 없고 identity 시퀀스 7개가 권한 목록과 맞습니다. 운영의 실제 기본 권한은 확인하지 않았습니다.
- 다른 사이트에서의 탐색으로 피해자의 내보내기 한도와 미디어 조회 한도를 쓸 수 있습니다. 데이터는 노출되지 않습니다.
- `public/app/inbox.js`의 주석은 사용자명이 "확인된 신원 연결에서만" 온다고 적지만, #405 이후로는 프로필 API도 출처입니다.

## 확인한 의심 사항

- 수신: `entry.id`를 DM·수정·에코·회수의 발신자·수신자와 대조하고, 모든 갱신이 `account_id`·`workspace_id`·`connection_id`로 묶입니다. 새 이벤트 종류는 자동화를 시작하거나 24시간 창을 열지 않습니다. 순서가 뒤바뀐 수정·회수·중복 에코가 처리되고 테스트가 있습니다.
- 프로필 조회: 경로는 버전과 숫자 1~40자리 수신자뿐이라 SSRF가 없습니다. 토큰은 Authorization 헤더로만 가고 `redirect: "manual"`과 3초 제한이 있으며, `claim_id`가 조회와 응답 저장을 묶습니다.
- 발송: 모든 발송 경로가 claim 뒤와 POST 직전에 활성 연락처 한도, 수신 거부, 일시 중지, 연결과 발송 스위치, 토큰, 쿨다운, 24시간 창을 다시 읽습니다. 원장의 사람 키가 검사의 키와 경로별로 일치하고, 삭제된 행도 계속 셉니다.
- 키 회전: 저장된 비밀값을 여는 모든 경로가 `tokenKeys`를 쓰고, 봉인은 현재 키만 씁니다. 토큰과 서명 키의 AAD 문맥이 겹치지 않습니다. 재봉인은 조건부 갱신이라 더 새로운 갱신·재연결·키 폐기가 이깁니다.
- 권한: 67개 테이블이 접근 스크립트에 있고, `supabase-access.sql`과 `deploy/init-app-user.sh`의 `REVOKE UPDATE` 목록 21개가 같습니다. SECURITY DEFINER 함수 두 개는 `search_path`가 고정되어 있고 API 역할에 EXECUTE가 없습니다.
- 내보내기는 `access_token_encrypted`, `secret_encrypted`, `key_hash`, `token_hash`, `request_hash`를 뺍니다.

## 검증

같은 작업 트리에서 `check-types`와 `lint`가 exit 0이었습니다.
세 수정을 커밋한 뒤 `test` 756개와 `test:db` 1,158개가 모두 통과했습니다.
각 커밋의 pre-commit `trunk check`에서 바뀐 파일에 문제가 없었습니다. `test:cloudflare`와 `trunk check --all`은 실행하지 않았습니다.

## 테스트하지 않은 항목

- 운영 Supabase의 이메일 확인 설정과 기본 권한.
- Cloudflare Queues와 Durable Object의 실제 동작, Workers 런타임이 `HEAD`를 `GET`으로 바꾸는지 여부.
- Meta가 짝 없는 서로게이트, 양방향 제어 문자, 수신자 없는 회수를 실제로 보내는지 여부.
- 운영 Worker에서의 동작. 단위·DB 테스트는 운영 동작을 증명하지 않습니다.
