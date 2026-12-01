# Instagram 인박스 발신 echo와 수정 이벤트 설계

[#20](https://github.com/AndrewDongminYoo/auto-chatter/issues/20)의 남은 범위인 발신 echo와 수정 이벤트를 다룹니다.
첨부·미지원·취소 수신은 [첫 설계](2026-11-26-instagram-inbox-attachments-design.md)(#412, #413, migration 079)가 다룹니다.

## 결정 (2026-11-30)

- 발신 echo는 저장하고 대화에 표시만 합니다. 수신 메시지와 분리해 두고, 대화에는 "Instagram 앱에서 보냄"으로 표시합니다.
- echo는 24시간 응답 창을 열지 않고, 활성 연락처 원장에 기록하지 않습니다. 라벨 규칙, 플로 응답 대기, 팔로우 확인, 조기 응답 보관, DM 트리거에 넘기지 않고, 상담 전환을 시작하거나 끝내지 않습니다.
- 수정 이벤트는 마지막 본문만 남깁니다. 수신 메시지의 저장 본문을 바꾸고 수정 횟수를 표시합니다. 이전 본문은 남기지 않습니다.
- 이번 PR은 `subscribed_fields`를 바꾸지 않습니다. 어느 구독 필드로 오든 payload 모양으로 읽습니다.

## 공식 문서 확인 (2026-11-30 조회)

- [메시징 웹훅](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks): `messages` 필드는 비즈니스가 메시지를 보낼 때도 알립니다. Instagram 계정 자신이 보낸 메시지에는 `is_echo`가 있습니다. 어느 앱이 보냈는지 알려 주는 필드는 없습니다.
- [웹훅 예시](https://developers.facebook.com/docs/instagram-platform/webhooks/examples): echo의 `sender.id`는 프로페셔널 계정 ID이고 `recipient.id`는 상대의 Instagram 범위 ID입니다. 수정 이벤트는 `messaging[]` 항목에 `sender {id: <상대의 범위 ID>}`, `recipient {id: <계정>}`, `timestamp`, `"message_edit": {"mid", "text", "num_edit"}`가 옵니다.
- [필드 표](https://developers.facebook.com/documentation/instagram-platform/webhooks/fields): Instagram 로그인 열에 `message_echoes`가 별도 필드로 있습니다. 수정 이벤트의 필드는 없습니다.
- 문서에 없는 것: 같은 앱이 API로 보낸 메시지가 echo로 돌아오는지, 수정 이벤트를 보내는 구독 필드, `num_edit`가 0부터 세는지 1부터 세는지.

## 수신 해석

`parseMessageUpdates`(`src/instagram/message-updates.ts`)가 서명 검증 뒤에 같은 본문을 따로 읽습니다.
`parseMessageEvents`는 지금처럼 echo와 수정 이벤트를 버리므로, 둘은 `InstagramMessage`가 되지 않고 `ingestMessages`에 들어가지 않습니다.
잘못된 이벤트는 건너뛰고 본문 전체를 실패시키지 않습니다.

| 입력                                            | 검사                                                                                                                                        | 결과                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `message_edit`                                  | `sender.id`가 숫자이고 계정이 아님, `recipient.id`가 계정, `mid` 유효, 본문은 DM 텍스트 규칙, `num_edit`는 0 이상 2,147,483,647 이하의 정수 | 수정                                     |
| `message.is_echo`이고 `text`가 있음             | `sender.id`가 계정, `recipient.id`가 1~40자리 숫자이고 계정이 아님, `mid` 유효, 본문은 DM 텍스트 규칙                                       | `text` echo, 첨부가 있으면 종류와 제목도 |
| `message.is_echo`이고 `text` 없이 `attachments` | 같은 봉투 검사                                                                                                                              | `attachment` echo                        |
| `message.is_echo`이고 `is_unsupported`          | 같은 봉투 검사                                                                                                                              | `unsupported` echo                       |
| `message.is_echo`이고 `is_deleted`              | 봉투가 있으면 `sender.id`는 계정, `recipient.id`는 숫자이고 계정이 아님. 봉투 없이 `mid`만 와도 받음                                        | echo 취소                                |
| `is_self: true`                                 |                                                                                                                                             | 지금처럼 버림                            |

DM 텍스트 규칙은 10,000 UTF-16 단위 이하, NUL 없음, UTF-8 왕복 일치입니다.
첨부는 첫 설계의 `readAttachments`를 그대로 써서 종류와 제목만 남기고, 미디어 URL과 미디어 ID는 읽지 않습니다.

## 저장과 처리 순서

웹훅은 댓글, 수신 DM(`ingestMessages`)을 먼저 커밋한 뒤 별도 트랜잭션(`ingestMessageUpdates`)으로 수정과 echo를 처리합니다.
Cloudflare Worker는 수신 DM의 깨우기 뒤, 읽음 저장 앞에서 처리합니다. echo와 수정은 할 일을 만들지 않으므로 아무것도 깨우지 않습니다.
같은 본문에 원본과 수정이 함께 오면 원본이 먼저 커밋되므로 수정이 적용됩니다.

트랜잭션의 잠금 순서는 `ingestMessages`와 같습니다.

1. 메시지 ID advisory lock(`lockMessageIds`). 수정은 원본의 동시 전달을, echo 취소는 echo의 동시 전달을 기다립니다.
2. 본문에 나온 계정의 모든 연결을 ID 순서로 `FOR SHARE`. 행을 쓰기 전에 잡으므로 삭제 함수와 교착하지 않고 그 뒤에 줄 섭니다.
3. echo를 저장할 수 있는 대화(연결, 상대)마다 echo 대화 advisory lock을 (연결, 상대) 순서로 배타적으로 잡습니다(`lockEchoConversations`). echo 화면은 `id < before` 커서로 읽으므로, 수신 DM(#127)처럼 한 대화의 echo는 ID 순서대로 커밋되어야 합니다. 그렇지 않으면 늦게 커밋된 낮은 ID의 echo를 다음 페이지가 건너뜁니다. 수신 대화 잠금과 다른 키이므로 echo는 수신 DM이나 상태 변경을 기다리지 않습니다.
4. 쓰기.

### 수정

- 계정의 연결에 저장된 같은 `message_id`, 같은 보낸 사람(`recipient_id`)의 `text` 종류 수신 메시지만 바꿉니다. 첫 설계의 취소처럼 비활성 연결의 사본도 바꿉니다.
- 저장된 `edit_count`보다 큰 `num_edit`일 때만 `text`와 `edit_count`를 바꿉니다. 중복이나 늦게 온 수정은 아무것도 바꾸지 않으므로 가장 큰 `num_edit`의 본문으로 수렴합니다.
- 취소된 메시지(`deleted_at`), 취소가 먼저 와서 만든 `deleted` 행, 버튼 응답, 첨부, 미지원 메시지는 바꾸지 않습니다. `instagram_inbox_messages_edit` CHECK가 `text` 종류가 아닌 행에 수정 횟수를 막습니다.
- 원본이 저장되지 않은 수정은 버립니다. 원본이 나중에 오면 처음 본문으로 저장되고 수정 표시가 없습니다. 보류한 수정을 따로 저장하지 않으려는 선택이며, 테스트가 이 동작을 고정합니다.
- `message_at`, `received_at`, 읽음 위치, 목록 순서는 바뀌지 않습니다. 검색과 목록 미리 보기는 바뀐 본문을 읽습니다.
- 수정은 새 DM이 아닙니다. 응답 창, `instagram_dm_last_inbound`, 활성 연락처 원장, 라벨 규칙, 다시 열기, 자동화에 닿지 않습니다.

### echo

- `instagram_inbox_echoes`에 저장합니다. 수신 메시지 테이블 `instagram_inbox_messages`와 따로 두어서, 그 테이블을 수신으로 읽는 기존 소비자(응답 창, 원장, 라벨, 플로, 보고서, 캠페인 창, 목록과 개수)가 echo를 볼 수 없습니다.
- 수신과 같은 저장 조건(연결이 활성, `inbox_enabled`, `inbox_enabled_at <= message_at`)과 1분 앞선 시각 제한을 씁니다. 재전송은 `(connection_id, message_id)` 고유 제약으로 아무것도 더하지 않습니다.
- echo만 있는 상대는 인박스 목록에 나타나지 않습니다. 목록, 개수, 안 읽음, 미리 보기, 정렬은 수신 메시지만 읽습니다.
- echo 취소는 계정의 연결에 저장된 사본의 본문과 첨부를 비우고 `deleted_at`을 남깁니다. 취소가 먼저 오면 `deleted` 행을 저장해서 늦은 echo가 본문을 남기지 못합니다. 받는 사람이 없는 취소는 `recipient_id`가 NULL인 `deleted` 행을 저장하고, 어느 대화도 이 행을 읽지 않습니다. 늦은 echo는 그 행에 받는 사람을 채우고, 대화 잠금을 잡은 채로 행에 새 ID를 줍니다. 그래서 그 행은 대화에 나타나는 순간의 ID 순서를 따르고, `id < before` 커서가 그 행을 건너뛰지 않습니다. 수신 메시지의 취소와 echo의 취소는 서로의 테이블을 건드리지 않습니다.

### 서비스 발송과의 중복 제거

서비스가 보낸 메시지(비공개 답장, 팔로우 후속 메시지, 수동 답장, DM 플로와 외부 플로 시작, 캠페인)의 echo도 저장합니다.
대화 화면의 echo 조회가 발송 테이블의 `provider_message_id`와 같은 echo를 읽을 때 뺍니다(`sentByServiceSql`, 읽음 저장과 같은 목록).
그래서 echo가 먼저 오고 발송이 나중에 ID를 기록해도, 기록한 뒤부터 대화에 두 번 나오지 않습니다.
결과를 모르는 발송(`unknown`)처럼 ID를 기록하지 못한 서비스 발송의 echo는 "Instagram 앱에서 보냄"으로 보입니다. Meta가 보낸 앱을 알려 주지 않으므로 이 경우를 구분하지 않습니다.

## 화면

- 대화 화면은 `GET /api/connections/<연결>/inbox/<상대>/echoes`(`agent`)로 echo를 따로 읽습니다. 자체 `before` 커서로 50개씩 읽고, 수신 메시지 응답과 섞지 않습니다. 읽음 위치는 수신 메시지 ID만 씁니다.
- echo는 수동 답장과 같은 오른쪽 말풍선으로 그리고 아래에 "Instagram 앱에서 보냄 · 시각"을 적습니다. 첨부·미지원·취소 echo는 수신과 같은 안내 말풍선을 쓰고, 취소는 "Instagram 앱에서 보낸 뒤 취소한 메시지입니다."로 적습니다.
- 수정된 수신 메시지는 "수신 · 수정됨 N회 · 시각"으로 적습니다. `num_edit`가 0이면 "수정됨"만 적습니다. 취소된 메시지에는 수정 표시를 적지 않습니다.

## 데이터 경로

- migration 083이 `instagram_inbox_messages.edit_count`와 CHECK, `instagram_inbox_echoes`를 만들고, 세 삭제 함수를 통째로 다시 정의해서 연결·사람(DM 받는 사람 ID)·작업 공간 삭제가 echo를 지우게 합니다. `deploy/migrate-multi-user.sql`이 실행합니다.
- `deploy/supabase-access.sql`이 서버 역할에 SELECT, INSERT, UPDATE만 줍니다. DELETE는 주지 않습니다.
- 작업 공간 내보내기는 `instagram_inbox_echoes`를 수신 메시지와 다른 테이블로 내보냅니다. 연결이 있어야 하는 행이므로 작업 공간 이동 검사에는 넣지 않습니다.
- 삭제 기록의 표시 이름은 "인스타그램 앱에서 보낸 DM"입니다.

## 범위 밖

- 배포, 운영 migration 적용, 구독 필드 변경, 실계정 확인. Meta 앱 검수 기간에는 Deploy workflow가 꺼져 있고, 이 PR은 `wrangler.json`의 `SEND_ENABLED`를 바꾸지 않습니다.
- 계정 주인이 Instagram 앱에서 답장했을 때 자동화를 멈추는 기능.
- 스토리 답장과 스토리 멘션(#294).

## 운영 적용

2026-11-30에 운영 DB 조회·백업·적용과 배포를 승인받아 진행했습니다.

- 05:56:45Z 사전 조회에서 `instagram_inbox_echoes` 테이블, `edit_count` 열, `instagram_inbox_messages_edit` 제약이 모두 없었고 수신 메시지는 25건이었습니다.
- Git에서 제외된 `deploy/secrets/backups/2026-11-30-migration-083/public-pre-083.dump`에 `public` 스키마를 저장했습니다(456,556바이트, SHA-256 `73edfcd417fd4686fbe1a6c12dbd7964f7716856b523db65ec2d165c638ddc15`, 목록 항목 810개).
- 05:57:09Z에 `deploy/migrate-multi-user.sql`을 관리자 연결로 실행했고 오류 없이 `COMMIT`으로 끝났습니다.
- 사후 조회에서 새 테이블·열·제약을 확인했습니다. 서버 역할은 새 테이블에 SELECT·INSERT·UPDATE만 있고 DELETE는 없으며, RLS가 켜져 있고 시퀀스 사용 권한이 있습니다. 삭제 함수 세 개의 정의가 바뀌었고 수신 메시지는 25건 그대로였습니다.
- 앱 검수 기간이라 Deploy workflow가 꺼져 있어, 05:57:42Z에 `a9b8a13`을 `--var SEND_ENABLED:true`로 수동 배포했습니다(버전 `b21ea3ae`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`). 공개 smoke 35/35가 통과했고, 정기 작업 12단계가 05:58Z에 모두 성공했으며 켜진 경보는 없었습니다.

### 실계정 확인

구독 필드(`comments`, `messages`, `messaging_postbacks`, `messaging_seen`)를 바꾸지 않은 채 2026-12-01에 확인했습니다.

- 연결한 계정이 Instagram 앱에서 테스트 계정에 텍스트 DM을 보냈습니다. 02:32:34Z에 보낸 echo가 2초 뒤 `instagram_inbox_echoes`에 `text` 행으로 저장되었고, 서비스 발송으로 분류되지 않았습니다. 인박스 대화에 "Instagram 앱에서 보냄"으로 표시되었습니다.
- 테스트 계정이 보낸 DM을 한 번 수정했습니다. 새 행 없이 원래 행(02:33:24Z)의 `edit_count`가 1이 되었고, 대화에 바뀐 본문과 "수정됨 1회"가 표시되었습니다.
- 두 이벤트가 어느 구독 필드로 왔는지는 서비스가 원문 페이로드를 저장하지 않아 확인하지 못했습니다. 위 네 필드만으로 들어온다는 것은 확인했습니다.
- 서비스가 보낸 메시지의 echo가 화면에서 빠지는 동작은 실계정으로 만들지 않았고 DB·workerd 테스트가 다룹니다.
