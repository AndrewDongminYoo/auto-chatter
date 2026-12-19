# Messaging Automation Platform

ManyChat 유료 기능에 대응하는 자체 운영형 메시징 자동화 서비스를 만드는 저장소입니다.
Instagram 댓글·DM 웹훅 수신, 사용자별 로그인·계정 연결·규칙 설정, 댓글 키워드별 첫 DM과 응답 후 팔로우 조건별 후속 DM을 구현했습니다.
다중 사용자 코드와 DB 마이그레이션은 2026-09-26에 운영 배포했으며 발송은 비활성화했습니다.
제 이메일 인증·작업 공간 소유권 배정·Instagram OAuth 연결과 실제 첫 비공개 답장 1건의 발송·수신을 확인했습니다.
이후 승인된 새 게시물에서 첫 DM → 미팔로우 안내 → 팔로우 후 완료 DM의 실제 수신과 DB 상태를 확인하고 발송을 다시 중지했습니다.
2026-12-19에 Meta 앱 검수 승인과 앱 역할이 없는 계정의 연결·수신·발송을 확인했습니다([기록](docs/notes/2026-09-29-instagram-app-review-status.md#2026-12-19-승인과-실계정-검증)).
여러 실제 사용자 간 격리 검증은 남아 있고, 일반 사용자의 계정 연결은 아직 열지 않았습니다.
Instagram Login과 Facebook Login용 Meta Graph 어댑터와 별도 발송 워커 명령이 있습니다.
Meta 개발자 대시보드에서 일반 DM 발송에 직접 성공했습니다.
제가 실행한 `meta:check`에서 토큰의 Instagram 계정 ID와 설정값이 일치하는 것도 확인했습니다.
실제 댓글 조회와 이 저장소의 Cloudflare 워커를 통한 댓글 비공개 답장 1건의 발송·수신도 확인했습니다.

## 문서

- [전체 구현·검증 로드맵](https://github.com/AndrewDongminYoo/auto-chatter/issues/11): 남은 작업의 완료 조건과 선행 관계를 GitHub 이슈로 추적합니다.
- [백로그·문서 드리프트 수정 기록](docs/notes/2026-09-27-manychat-backlog.md): 현재 코드와 운영 증거를 구분한 등록 기준입니다.
- [시장·API·오픈소스 조사](docs/notes/2026-09-25-manychat-research.md): ManyChat 요금제, 공식 연동 경로, 비용과 재사용 후보를 정리했습니다.
- [ChatbotX 채택 검증](docs/notes/2026-09-25-chatbotx-validation.md): 고정 커밋의 라이선스·설치·검사 결과와 직접 구현으로 전환한 근거를 기록했습니다.
- [Instagram 수신 검증](docs/notes/2026-09-25-ingress-validation.md): 실제 PostgreSQL 통합 테스트와 적대적 검토 결과를 기록했습니다.
- [Meta 권한과 발송 워커](docs/notes/2026-09-25-meta-permissions-and-worker.md): 공식 권한 조건, 발송 상태, 실제 계정 확인에 남은 조건을 기록했습니다.
- [제품·기술 명세](docs/specs/2026-09-25-messaging-automation-platform.md): 목표와 비목표, 기술 스택, 아키텍처, 과금과 AI 에이전트 경계를 정의했습니다.
- [Instagram 동의·수신 거부 계약](docs/specs/2026-09-29-channel-consent.md): 동의 근거의 범위와 재동의 조건, 발송 직전 차단 및 운영 미적용 상태를 정리했습니다.
- [다중 사용자 자동화](docs/specs/2026-09-26-multi-user-automations.md): 사용자별 계정 연결과 응답 후 팔로우 확인 흐름입니다.
- [다중 사용자 배포 전환](docs/notes/2026-09-26-multi-user-cutover.md): 검증 결과, 외부 설정, 마이그레이션과 수동 삭제 절차입니다.
- [첫 실발송 테스트](docs/notes/2026-09-26-first-live-reply-test.md): 실제 수신·공급자 응답 대조, 소유권 ID 수정과 테스트 후 발송 중지 결과입니다.
- [팔로우 분기 실발송 테스트](docs/notes/2026-09-26-live-follow-test.md): 승인한 문구, 대상 게시물, 진행 단계와 종료 후 중지 절차입니다.
- [구현 계획](docs/plans/2026-09-25-delivery-plan.md): 검증 순서, 단계별 완료 조건, 개발 에이전트 워크플로를 기록했습니다.

## 현재 결정

공식 플랫폼 API만 사용하고, 채널별 제한을 발송 직전에 검사합니다.
ChatbotX Community Edition의 현재 고정 커밋은 채택을 보류하고 최소 기능을 직접 구현합니다.
현재 수신기는 구독 확인과 원본 본문 서명을 검증하고, 활성 연결의 댓글을 저장합니다.
수신 인박스 보관을 별도로 켠 연결에서는 보관 시작 시각 이후의 텍스트 DM과 확인 버튼 응답도 저장합니다.
연락처·태그·저장된 필터·사용자 정의 필드·연락처별 자동화 중지·수신 인박스는 구현 및 로컬 검증을 마쳤습니다.
[CSV 태그 사전 검사](docs/specs/2026-10-17-contact-csv-preview.md)는 관리자가 내보낸 v1 파일의 태그 교체 예상 결과와 오류·중복을 확인합니다.
[CSV 태그 변경 적용](docs/specs/2026-10-17-contact-csv-import.md)은 오류·중복·조회 불가가 없는 검사 결과의 변경 예상 행만 전부 아니면 전무로 교체하며, 검사 뒤 바뀐 태그는 거절합니다.
두 기능 모두 최대 128KiB·500행이며 신규 연락처·식별자 병합은 포함하지 않습니다.
[최근 댓글 활동 조건](docs/specs/2026-10-16-segment-relative-activity.md)은 조회 시각 직전 1\~366일의 마지막 댓글 저장 기록을 고르며, 하루는 24시간입니다.
저장 필터와 다음 페이지도 매번 다시 계산하며 배포 전 전체 실행기로 migration 053을 적용해야 합니다.
[달력 기간 조건](docs/specs/2026-10-16-segment-relative-activity.md#달력-기간)은 작업 공간 시간대의 오늘·어제·이번 달·지난달을 매 조회에서 계산하며 배포 전 전체 실행기로 migration 055를 적용해야 합니다.
[다중 태그 조건](docs/specs/2026-09-27-contact-segments.md#다중-태그-조건)은 태그 1\~5개를 모두 포함·하나 이상 포함으로 고르며 배포 전 전체 실행기로 migration 056을 적용해야 합니다.
[다중 필드 조건](docs/specs/2026-09-27-contact-segments.md#다중-필드-조건)은 서로 다른 필드의 조건 1\~3개를 모두 만족·하나 이상 만족으로 고르며 배포 전 전체 실행기로 migration 057을 적용해야 합니다.
운영에서 새 텍스트 DM 두 건과 확인 버튼 postback 한 건의 보관을 확인했으며, 실제 웹훅 재전송의 중복 차단과 다른 사용자 계정의 격리는 남아 있습니다.
[상담 전환 서버 API](docs/specs/2026-09-27-inbox-human-handoff.md)는 검증된 대화의 자동화를 독립 사유로 중지하고 버전·감사 기록을 보관합니다.
수동 답장·상담 시작·자동화 재개 화면과 대화별 초안·발신 상태 안내를 구현하고 합성 브라우저로 검증했습니다.
수동 답장 서버 API·outbox·발신 이력과 감사 재시도를 구현했습니다.
[답장 템플릿](docs/specs/2026-10-16-inbox-reply-templates.md)은 관리자가 저장한 문구에 상담원이 변수 값을 직접 입력해 미리보고 기존 초안에 추가합니다.
템플릿 단계는 migration 048이며, [일회성 예약 답장](docs/specs/2026-10-16-inbox-scheduled-replies.md)은 작업 공간 시간대로 시각을 정하고 대기 중 수정·취소할 수 있습니다.
예약은 현재 답장 가능 시간 안에서만 접수하며 발송 직전에 수신 거부·상담 상태·생성자 권한을 다시 검사합니다.
운영 적용 전 전체 실행기로 migration 049까지 적용해야 하며, #24의 운영 검증은 아직 남아 있습니다.
[수동 답장 현황](docs/specs/2026-10-16-manual-reply-reports.md)은 관리자가 계정·접수 기간별 현재 상태를 조회하고 같은 결과를 CSV로 내려받는 #50의 첫 단계입니다.
‘Meta 접수’와 ‘결과 확인 필요’를 구분하며 전달·읽음·전환 성공을 추정하지 않습니다.
리포트 배포 전 전체 실행기로 기간 조회 인덱스 migration 050을 적용해야 합니다.
[플로 실행 현황](docs/specs/2026-10-16-flow-run-reports.md)은 실행 생성 기간·계정·플로별 현재 실행 상태와 첫 답장의 상태를 별도로 조회하고 같은 결과를 CSV로 내려받습니다.
실행 종료나 Meta 접수로 전달·전환 성공을 추정하지 않으며, 배포 전에 전체 실행기로 기간 조회 인덱스 migration 051을 적용해야 합니다.
날짜·계정·플로별로 나누어 볼 수 있고, 응답 대기에 도달한 실행과 받는이의 DM으로 대기가 끝난 실행을 함께 셉니다(받는이 답장은 전달·읽음·전환을 뜻하지 않음).
이로써 #50의 리포트 범위를 마치며, 제공자 읽음 이벤트(#312)는 서비스가 보낸 메시지의 읽음 저장까지만 구현했고(리포트 표시는 남음) 비용 리포트(#313)는 별도 이슈로 남아 있습니다.
[상담 전환 이력](docs/specs/2026-10-16-handoff-reports.md)은 기간·계정별 시작·해제 횟수와 변경된 대화 수를 집계하고 같은 결과를 CSV로 내려받습니다.
배포 전에 전체 실행기로 기간 조회 인덱스 migration 052를 적용해야 합니다.
해제는 자동 발송 재개나 상담 해결을 뜻하지 않으며, 플로 귀속·성공 전환율·비용 분석과 운영 검증은 남아 있습니다.
[캠페인 실행 현황](docs/specs/2026-11-09-campaign-run-reports.md)은 실행 시작 기간·캠페인별 실행 상태, 시작 시점 대상 평가, 그 실행들의 발송 행 상태를 별도로 조회하고 같은 결과를 CSV로 내려받습니다.
‘Meta 접수’는 Meta가 요청을 받았다는 뜻일 뿐이며, 이 리포트는 migration 없이 배포할 수 있습니다.
상담 전환이 활성화된 저장 대화와 24시간 안의 텍스트 DM만 허용하며 결과가 불명확한 발송은 자동 재시도하지 않습니다.
채널별 동의 원장과 Instagram 자동·수동 답장의 수신 거부 가드를 로컬에서 구현했습니다.
철회한 기존 대기 발송은 자동 재동의 후에도 재생하지 않습니다.
운영 migration 016과 Worker 배포는 2026-09-30에 적용했고, 실계정 동작은 아직 검증하지 않았습니다.
팀 배정 구현과 수동 답장·상담 흐름의 실계정 검증 및 실발송은 남아 있으며 [서버 계약](docs/specs/2026-09-27-inbox-manual-replies.md)과 [화면 계약](docs/specs/2026-09-28-inbox-manual-reply-ui.md)에 경계를 정리했습니다.
최신 기능별 검증 범위는 [대체제 기준과 격차](docs/notes/2026-09-27-manychat-parity.md)를 따릅니다.
같은 댓글은 하나의 이벤트로 기록하고 같은 계정·게시물·발신자에게는 개인 답장 요청을 하나만 보관합니다.
Facebook Login 어댑터는 토큰 권한, Page와 Instagram 계정 연결, 댓글 생성 시각과 미디어 소유를 발송 직전에 확인합니다.
Instagram Login 어댑터는 Instagram 사용자 토큰의 계정 ID와 댓글·미디어 소유를 확인하고 `graph.instagram.com`에 개인 답장을 요청합니다.
`corepack pnpm start`는 웹훅 수신기만 시작합니다.
`corepack pnpm worker:instagram`은 설정된 단일 연결에 대해 실제 발송을 수행하므로 Meta 앱과 테스트 계정에서 권한을 확인한 뒤에 실행해야 합니다.

## 로컬 실행

운영 배포 방향은 **Cloudflare Workers + Queues + Supabase PostgreSQL**입니다.
Hyperdrive를 통해 DB에 연결하며, 매분 예약 실행으로 누락된 처리 알림과 지연 작업을 복구합니다.
현재 구현은 여러 Instagram Login 연결의 암호화 토큰을 DB에서 읽고 계정별로 처리하며 발송은 기본 비활성화입니다.
`/app/`에서 사용자별 계정을 연결하고 게시물을 사진·본문·날짜로 선택해 키워드·답장·팔로우 조건과 최근 처리 상태를 관리합니다.
게시물 선택기의 검증 범위와 남은 확인은 [사용성 검증 기록](docs/notes/2026-09-26-media-picker-usability.md)에 정리했습니다.
Supabase Auth 및 OAuth secrets와 마이그레이션은 아래 배포 전환 문서에 따라 설정해야 합니다.
설정과 전환 순서는 [Cloudflare 배포 절차](docs/notes/2026-09-26-cloudflare-runbook.md), 구현 범위는 [전환 계획](docs/plans/2026-09-26-cloudflare-supabase.md)을 따릅니다.
2026-09-26 Supabase 서울 리전 프로젝트와 Cloudflare Queue·Hyperdrive를 생성하고 Worker를 workers.dev에 배포했습니다.
발송 기본값은 비활성화이며 2026-09-26 실발송 검증 종료 시 규칙·계정·전역 스위치를 모두 비활성화했습니다.
웹훅 secrets 두 개의 등록과 잘못된 검증 토큰·서명 없는 요청의 거부를 확인했습니다.
Meta 대시보드에서 전송한 테스트 웹훅의 HTTP 200 응답도 확인했습니다.
2026-09-26 검증 종료 시 운영 DB의 두 테스트 규칙과 해당 계정의 발송이 비활성화 상태이며 미완료 outbox·팔로우 대화가 없음을 확인했습니다.
실제 테스트 댓글 저장, 첫 비공개 답장과 미팔로우·팔로워 후속 DM 수신을 2026-09-26에 확인했습니다.

로컬 통합 환경과 단일 서버 대체 배포에는 `Dockerfile`과 `compose.yaml`을 사용합니다.
기본 실행은 DB와 수신기만 시작하며, 실제 발송과 공개 HTTPS는 각각 `send`와 `public` 프로필로 활성화합니다.
환경 설정, 백업·복원과 업데이트 절차는 [배포 운영 절차](docs/notes/2026-09-26-deployment-runbook.md)를 따릅니다.

Node.js 24 이상, pnpm 10, PostgreSQL 17이 필요합니다.
개발용 일회성 DB는 다음처럼 시작하고 초기 스키마를 적용할 수 있습니다.

```bash
docker run --rm -d --name automations-postgres -p 127.0.0.1:5433:5432 -e POSTGRES_PASSWORD=local-dev -e POSTGRES_DB=automations postgres:17-alpine
docker exec -i automations-postgres psql -U postgres -d automations < db/schema.sql
```

기존 스키마로 만든 DB에는 아직 적용하지 않은 001·002 마이그레이션을 먼저 적용합니다.
이후 003–019와 서버 접근 정책은 전용 실행 파일로 한 트랜잭션에서 적용합니다.
오류가 나면 전체 트랜잭션이 롤백되며, 성공하기 전에는 새 수신기와 워커를 배포하지 않습니다.

```bash
docker exec -i automations-postgres psql -v ON_ERROR_STOP=1 -U postgres -d automations < db/migrations/001_reply_worker.sql
docker exec -i automations-postgres psql -v ON_ERROR_STOP=1 -U postgres -d automations < db/migrations/002_rate_limit_backoff.sql
# 저장소 루트에서 PostgreSQL 클라이언트(psql)로 실행합니다.
psql postgres://postgres:local-dev@127.0.0.1:5433/automations -f deploy/migrate-multi-user.sql
```

활성 Instagram 연결과 키워드 규칙은 `db/schema.sql`의 테이블에 별도로 등록해야 합니다.
실제 계정 ID와 Meta 앱 비밀값을 준비한 뒤 환경 변수를 설정하고 서버를 시작합니다.

```bash
export DATABASE_URL=postgres://postgres:local-dev@127.0.0.1:5433/automations
export INSTAGRAM_APP_SECRET=your-app-secret
export INSTAGRAM_VERIFY_TOKEN=your-verify-token
corepack pnpm install --frozen-lockfile
corepack pnpm start
```

수신 경로는 `GET/POST /webhooks/instagram`입니다.
기본 주소는 `127.0.0.1:3000`이며 배포 프록시에서 접근할 때는 `HOST`와 `PORT`를 설정합니다.
개발용 DB 종료는 `docker stop automations-postgres`입니다.

## Meta 권한 확인과 발송 워커

다음 환경 변수는 서버에서만 설정합니다.
토큰 값은 저장소나 검사 결과에 기록하지 않습니다.

| 변수                                                                             | 용도                                                                                                |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `META_LOGIN_MODE`                                                                | `instagram`은 현재 앱의 Instagram Login 경로입니다. 생략하면 기존 `facebook` 경로를 사용합니다.     |
| `META_GRAPH_VERSION`                                                             | 앱에서 사용할 명시적 Graph API 버전입니다.                                                          |
| `META_INSTAGRAM_ACCESS_TOKEN`                                                    | Instagram Login 경로의 Instagram 사용자 토큰입니다.                                                 |
| `META_APP_ID`, `META_APP_ACCESS_TOKEN`, `META_USER_ACCESS_TOKEN`, `META_PAGE_ID` | Facebook Login 경로에서만 앱 권한과 Page 연결을 확인합니다.                                         |
| `META_INSTAGRAM_ACCOUNT_ID`                                                      | 전문 계정의 `user_id`입니다. Meta 앱 ID나 Instagram 앱 ID와 다릅니다.                               |
| `META_INSTAGRAM_CONNECTION_ID`                                                   | 발송 워커가 처리할 DB 연결 하나입니다. Instagram Login의 읽기 전용 계정 확인에는 필요하지 않습니다. |
| `DATABASE_URL`                                                                   | 발송 워커가 outbox에 접근할 때 필요합니다.                                                          |

현재 앱은 Instagram Login 사용 사례를 설정했으므로 `META_LOGIN_MODE=instagram`을 지정합니다.
이 경로에서 `corepack pnpm meta:check`는 토큰의 전문 계정 ID만 읽기 전용으로 확인하며, 부여된 권한 범위와 실제 발송 가능 여부는 증명하지 않습니다.
패키지 명령은 로컬 환경 변수 파일을 자동으로 읽지 않으므로, 실행 전에 필수 변수를 현재 셸로 내보내야 합니다.
Facebook Login 경로에서는 토큰 범위, Page 연결과 `MESSAGING` 작업을 확인합니다.
앱 검수와 실제 발송 성공은 어느 경로에서도 별도 확인이 필요합니다.
전문 계정과 토큰을 준비하고 권한을 확인한 뒤 `corepack pnpm worker:instagram`을 실행합니다.
발송 결과가 불명확한 요청은 `unknown`으로 남기며 자동으로 재발송하지 않습니다.

## 로컬 확인

일반 테스트는 DB가 필요하지 않습니다.
DB 통합 테스트는 별도의 로컬 `automations_test` DB만 사용하며 해당 DB의 제품 테이블을 초기화합니다.
`test:cloudflare`는 DB 역할과 public 스키마 권한도 바꾸므로, UTF8로 초기화한 폐기 가능한 전용 PostgreSQL 클러스터에서 실행해야 합니다.
위 개발용 컨테이너를 사용한다면 테스트 DB를 한 번 생성합니다.

```bash
docker exec automations-postgres createdb -U postgres automations_test
```

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm check-types
corepack pnpm test
TEST_DATABASE_URL=postgres://postgres:local-dev@127.0.0.1:5433/automations_test corepack pnpm test:db
TEST_DATABASE_URL='postgres://postgres@127.0.0.1:<port>/automations_test' corepack pnpm test:cloudflare
```

`test:cloudflare`는 배포하지 않고 번들을 만든 뒤 로컬 workerd·PostgreSQL·가짜 Graph 응답으로 검증합니다.
위 명령의 `<port>`는 전용 클러스터의 포트로 바꿔야 하며, 개발용 DB 서버나 실제 서비스 DB를 가리키면 안 됩니다.
Supabase 권한 SQL 테스트는 격리된 테스트 DB 서버에서만 실행합니다.

## 라이선스

[PolyForm Noncommercial License 1.0.0](LICENSE)을 따릅니다.
비상업적 목적의 사용, 수정, 재배포는 허용되며, 상업적으로 사용하려면 저작권자와 별도로 계약해야 합니다.
