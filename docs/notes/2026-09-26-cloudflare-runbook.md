# Cloudflare + Supabase 배포 절차

## 현재 상태

Cloudflare 어댑터와 로컬 검증 경로를 구현했습니다.
2026-09-26 승인된 개인 계정에서 Supabase 프로젝트와 Cloudflare 리소스를 생성하고 workers.dev에 배포했습니다.
2026-09-28 `auto-chat.donminzzi.kr`를 같은 계정의 기존 `auto-chatter` Worker에 Custom Domain으로 연결했습니다.
새 도메인의 `/app/`, `/privacy`, `/service`, `/data-deletion`은 HTTPS 200, 로그인하지 않은 `/api/me`는 401로 응답했습니다.
이때 도메인 루트 `/`에만 적용되는 Cloudflare Redirect Rule(Single Redirects, 영역 `donminzzi.kr`)을 두어 `/app/`로 302 이동시키고 쿼리 문자열을 보존했습니다.
이 규칙은 Worker의 정적 자산보다 먼저 실행되어 #383에서 배포한 소개 페이지를 가렸기 때문에, 2026-11-21 Cloudflare 대시보드에서 삭제했습니다.
wrangler OAuth 토큰은 이 영역의 ruleset을 조회하거나 수정하지 못하므로(403, code 10000) 대시보드에서 작업했습니다.
2026-11-21T06:33Z `curl`에서 `/`는 200과 `<title>AUTO-CHATTER | Instagram 댓글·DM 자동화</title>`(`public/index.html`)를, `/app/`은 200을 반환했습니다.
기존 workers.dev 주소의 `/service`도 200으로 유지했습니다.
Supabase Auth의 Site URL을 `https://auto-chat.donminzzi.kr/app/`로 변경하고 저장 후 재조회로 확인했습니다.
확인 이메일의 실제 복귀는 아직 실사용 계정으로 검증하지 않았습니다.
Meta Instagram Login의 OAuth 콜백에는 새 도메인 주소를 추가하고 기존 workers.dev 주소도 유지했습니다.
동일한 Worker 코드의 설정 버전 `29e958e0-57bb-47b6-b4c4-753a0df4783c`을 100% 활성화해 운영 `APP_ORIGIN`을 `https://auto-chat.donminzzi.kr`로 바꿨으며 `SEND_ENABLED=false`를 유지했습니다.
제가 Meta 웹훅 콜백을 새 도메인으로 변경했고, 2026-09-28 Meta 설정 재조회에서 새 주소와 `comments`·`messages` 구독 및 `ai.you.wanted` 계정 구독을 확인했습니다.
2026-09-28 새 도메인 로그인 후 게시한 `auto-chatter 도메인 수신 테스트` 댓글이 운영 `instagram_comment_events`에 `2026-09-28 03:53:26.961295+00` 시각으로 저장된 것을 Supabase Table Editor에서 확인했습니다.
2026-09-28 제가 `ai.you.wanted`에 테스트 DM을 보낸 직후 Worker 실시간 로그에서 `POST /webhooks/instagram`의 HTTP 200 응답을 확인했습니다.
현재 운영 코드는 일반 DM 본문을 저장하지 않으므로 이 로그만으로 개별 메시지 내용까지 대조하지는 못했습니다.
기본 배포 설정은 `SEND_ENABLED=false`입니다.
승인된 단일 게시물의 첫 DM 테스트에서 실제 수신과 DB의 `sent` 행·공급자 메시지 ID를 확인한 뒤 전역·계정·규칙 발송을 모두 중지했습니다.
테스트 승인 범위와 중지 절차는 [첫 실발송 테스트 기록](2026-09-26-first-live-reply-test.md)에 있습니다.
이후 승인된 새 게시물에서 미팔로우 안내와 팔로우 후 완료 DM의 수신·DB 상태를 확인하고 전역·계정·규칙 발송을 다시 중지했습니다.
검증 결과와 중지 절차는 [팔로우 분기 실발송 테스트](2026-09-26-live-follow-test.md)에 있습니다.
`INSTAGRAM_APP_SECRET`과 `INSTAGRAM_VERIFY_TOKEN`의 등록을 확인했습니다.
Instagram Login 제품 설정에서 `comments` 구독이 활성화된 화면을 확인했고, 대시보드 테스트 직후 수신된 POST의 HTTP 200 응답을 Worker 로그로 확인했습니다.
첫 대시보드 테스트 당시에는 workspace·Instagram 연결·규칙이 없어 이벤트와 outbox도 0건이었습니다.
이후 제가 지정한 `ai.you.wanted`의 수신 연결을 등록했습니다.
실제 테스트 댓글 저장과 비공개 답장 1건의 발송·수신은 2026-09-26에 확인했습니다.
다중 사용자 코드와 003–006 DB 마이그레이션은 2026-09-26에 발송을 비활성화한 상태로 운영 배포했습니다.
2026-09-26 다중 사용자 전환에서 확인한 Worker 버전은 `dfa763f7-742d-497a-8e58-6eeb737837bd`이며 배포 코드 태그는 `6d71ef7`입니다.
이 식별자는 최신 배포 버전 확인을 대신하지 않습니다.
2026-09-28에는 migration 014까지를 운영 DB에 적용하고 병합된 Worker를 배포했습니다.
이 문장은 CLAUDE.md에 기록되어 있던 내용을 옮긴 것이며, 적용 시각·Worker 버전 같은 원래 근거는 이 저장소에 따로 남아 있지 않습니다.
이후 스키마 조회 결과는 [#13 운영 검증 기록](2026-09-29-issue13-production-verification.md)에 있습니다.
팔로우 조건 테스트를 마친 뒤 전역 `SEND_ENABLED=false`를 배포하고 실제 버전 조회로 확인했습니다.
실행 코드 변경 없이 이전에 검증한 소유권 수정 버전을 사용합니다.
운영 로그인 요청의 503 해소를 확인했고, 제가 회원가입 완료를 보고한 뒤 DB에서 이메일 인증·로그인 완료를 확인했습니다.
관리자 스크립트로 확인된 제 계정을 기존 수신 전용 작업 공간에 배정했습니다.
메일 수신 화면과 확인 링크의 복귀는 직접 관찰하지 않았습니다.
재현과 검증 결과는 [인증 런타임 수정 기록](2026-09-26-auth-fetch-runtime-fix.md)에 있습니다.
배포된 앱 ID `1822350878757042`와 secrets 다섯 개의 등록을 확인했습니다.
이후 제가 Instagram OAuth 연결을 완료했고, 저장된 암호화 토큰을 복호화해 조회한 Meta 프로필이 `ai.you.wanted`와 일치함을 확인했습니다.
Meta 구독 조회에서 `comments`·`messages`를 확인했으며 토큰 만료는 `2026-11-24T12:20:10.423Z`입니다.
OAuth 연결 확인 시점에는 계정 수신 활성화·발송 비활성화·규칙과 outbox 0개였습니다.
이후 실제 OAuth 수신 테스트 댓글을 DB에서 확인했습니다.
이메일 확인 링크 복귀·여러 실제 사용자 간 격리·팔로우 조회 불가와 실제 중복 이벤트 검증은 남아 있습니다.
Advanced Access는 2026-12-19에 앱 역할이 없는 계정으로 확인했습니다([기록](2026-09-29-instagram-app-review-status.md#2026-12-19-승인과-실계정-검증)).
아래 운영 구성 안내는 현재 코드 기준이며, 완료한 DB·Worker 전환·소유권 배정과 남은 Auth·OAuth 검증은 [다중 사용자 배포 전환](2026-09-26-multi-user-cutover.md)에 기록합니다.
아래 신규 DB 초기화와 리소스 생성 절차는 다른 환경을 준비할 때 사용하는 절차이며, 이미 생성한 환경에 다시 실행하지 않습니다.

| 리소스            | 최초 배포 시 확인한 값                                        |
| ----------------- | ------------------------------------------------------------- |
| Supabase 조직     | `hvpqangvavstdhyqkfww` (`second projects`, 생성 시 Free 확인) |
| Supabase 프로젝트 | `auto-chatter`, `asjjftrioaxzspkbtebf`, 서울 `ap-northeast-2` |
| Cloudflare 계정   | `dd47bef237425c1e64a1bc9a2aa64310`                            |
| Hyperdrive        | `auto-chatter-db`, `026b7ba593a24852bbfd182456ff1c03`         |
| 원본 DB 연결      | Direct endpoint, `auto_chatter_server`, 최대 5개 연결         |
| 원본 TLS          | `verify-full`, Supabase Root 2021 CA 등록                     |
| CA 등록 ID        | `041172f1-77cf-4683-8577-6afc644027e0`                        |
| Queue             | `auto-chatter-replies`, 메시지 보관 86,400초                  |
| 최초 Worker 버전  | `b4760d1d-4b21-4207-96da-52e0e4a881d7`                        |

현재 Meta 웹훅 주소는 `https://auto-chat.donminzzi.kr/webhooks/instagram`입니다.
두 웹훅 secrets 등록 후 검증 매개변수 누락·잘못된 Verify token·서명 없는 POST 요청이 모두 403으로 거부되는 것을 확인했습니다.
정상 구독 확인은 Meta 대시보드에 같은 Verify token을 입력하고 Verify and Save를 실행해 확인합니다.
Instagram Login 경로는 공통 Webhooks 메뉴 대신 **Instagram 로그인이 포함된 API 설정 → Webhooks 구성**에서 설정합니다.
해당 제품 화면의 `comments` 구독과 대상 계정의 Webhook 구독을 함께 확인합니다.
관리자·서버 DB 비밀번호는 새로 생성했으며 로컬 `deploy/secrets/supabase-provisioning.json`에만 저장했습니다.
디렉터리는 0700, 파일은 0600으로 생성했고 전체 디렉터리를 Git에서 제외했습니다.
제가 비밀번호 관리 도구에 보관하기 전까지 이 파일을 삭제하지 않습니다.

### 수신 계정

승인과 Instagram 제품 화면의 계정 ID를 기준으로 `ai.you.wanted` (`17841437471464257`)를 등록했습니다.
workspace ID는 `eedede37-b94a-4afe-b072-c728932e7c04`, connection ID는 `a5df4215-fb1e-46d4-93f4-13c0176fb031`입니다.
연결의 `active=true`는 댓글 저장을 허용하며, 실제 메시지 발송은 별도 `SEND_ENABLED=false`로 차단합니다.
등록 직후 조회에서 연결 한 개와 발송 규칙·outbox 0건을 확인했습니다.
현재 코드에서는 계정 ID와 연결 ID를 DB의 연결 행에서 읽으며 Worker 전역 환경 변수로 지정하지 않습니다.
Graph 버전은 `wrangler.json`의 `META_GRAPH_VERSION=v26.0`으로 지정되어 있습니다.
대시보드 예제의 계정 ID가 등록 계정과 다르면 HTTP 200이어도 저장 대상이 아니므로, 실제 댓글 저장 검증과 구분합니다.

### 개인정보 안내와 Meta 게시

제가 Meta 앱은 아직 개발·미게시 상태이며 개인정보처리방침 URL 누락으로 게시가 막혔다고 확인했습니다.
이후 개인정보 안내 페이지 배포를 마친 뒤 Meta 앱을 직접 게시했습니다.
2026-09-28 Meta 앱 설정 재조회에서 개인정보처리방침 URL은 `https://auto-chat.donminzzi.kr/privacy`, 서비스 약관 URL은 `https://auto-chat.donminzzi.kr/service`, 사용자 데이터 삭제 안내 URL은 `https://auto-chat.donminzzi.kr/data-deletion`로 확인했습니다.
삭제 안내 페이지는 이메일 기반 수동 요청 절차이며 자동 삭제 콜백 URL이 아닙니다.
세 페이지는 로그인·DB·Meta secrets 없이 열리고, 승인된 운영자 연락처와 보관·삭제 정책 및 서비스 이용 조건을 안내합니다.
구현 범위와 수동 삭제 절차는 [개인정보 안내 페이지 계획](../plans/2026-09-26-public-privacy-pages.md)에 기록합니다.
이 URL 준비만으로 앱이 공개되거나 다른 Meta 심사 요건을 충족한 것으로 간주하지 않습니다.

## 구성

| 구성 요소                    | 역할                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------- |
| Workers `fetch`              | 웹훅 구독 확인·원문 서명 검사·댓글과 DM 이벤트 처리, 인증된 `/api/` 요청 처리            |
| 정적 자산 `/app/`            | Supabase Auth 로그인, Instagram OAuth 연결, 계정별 규칙 설정                             |
| Queue `auto-chatter-replies` | 연결 ID만 담는 처리 알림                                                                 |
| Workers `queue`              | 연결별 확인 응답 우선 처리, 알림당 최대 한 행 claim·발송, 같은 연결의 다음 due 작업 알림 |
| 매분 Cron                    | 중단된 발송을 `unknown`으로 정리하고 due 작업 알림 복구                                  |
| Supabase PostgreSQL          | 작업 공간·소유권·암호화 토큰·이벤트·규칙·outbox·팔로우 대화·cooldown 저장                |
| Hyperdrive                   | 이벤트별 DB 연결 중개, 조회 캐시는 비활성화                                              |

Cloudflare 경로는 여러 사용자의 Instagram Login 연결을 처리합니다.
Queue의 연결 ID로 DB에서 해당 계정의 암호화 토큰과 만료 시각·발송 스위치를 확인하며 `TOKEN_ENCRYPTION_KEY`로 토큰을 복호화합니다.
웹훅은 수신 이벤트에 포함된 계정만, 소비자는 처리 중인 연결만 깨우며 Cron은 전체 연결의 due 작업을 찾습니다.
전역 `SEND_ENABLED=true` 외에도 계정별 `send_enabled`, 유효한 저장 토큰과 연결·규칙의 활성 상태가 필요합니다.
Facebook Login은 기존 Node 워커 경로에서만 지원합니다.
기존 `pg`를 재사용하며 ORM이나 Supabase JavaScript SDK를 추가하지 않습니다.

## 1. Supabase 준비

인증 요청의 Worker 제한(IP·경로별 분당 30회, 이메일 해시별 분당 5회)은 `wrangler.json`의 Durable Object 바인딩 `AUTH_LIMITER`(클래스 `AuthLimiter`, 마이그레이션 태그 `v1`)가 키마다 셉니다. 2026-10-05 16:27Z 배포 전까지 쓰던 rate limit 바인딩 `AUTH_IP_LIMIT`·`AUTH_EMAIL_LIMIT`은 기계별로 세어 새 연결에서 한도가 걸리지 않아 바꿨습니다([#148](https://github.com/AndrewDongminYoo/auto-chatter/issues/148)).
가입·복구·인증 메일 재전송은 이메일 제한을 공유하고 로그인은 별도로 집계합니다.
이 세 메일 요청은 접속 IP별 시간당 10회와 프로젝트 전체 시간당 15회 제한도 통과해야 하며, 고정 창 경계에서 요청이 몰려도 Supabase 메일 한도(시간당 30통)를 넘지 않도록 프로젝트 전체 제한을 그 절반 이하로 유지합니다([#165](https://github.com/AndrewDongminYoo/auto-chatter/issues/165), [인증 명세](../specs/2026-09-28-auth-completion.md)).
같은 키의 요청은 어느 접속 위치로 들어와도 이름으로 정한 하나의 Durable Object가 세므로 전역으로 집계되며, IP 제한은 공유 IP 사용자에게 함께 적용될 수 있습니다.
Supabase Auth의 자체 이메일·IP 제한은 별도로 적용됩니다.
2026-10-06 제가 사생활 보호 창에서 테스트 계정으로 가입 메일, 인증 링크, 만료 링크, 복구 메일, 이전 세션 폐기, 새 비밀번호 로그인과 이전 비밀번호 거부를 확인했습니다. 메일 도착은 Gmail에서, 사용자 생성·이메일 인증·비밀번호 변경 시각과 세션 0개는 운영 DB에서 확인했으며, 세부 결과와 자료 충돌은 [#15 기록](https://github.com/AndrewDongminYoo/auto-chatter/issues/15#issuecomment-6008039226)에 있습니다.
테스트 작업 공간은 public 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-06-issue15/`에 백업한 뒤 `delete_workspace_data`로 삭제했습니다.
위 확인 때까지 인증 메일은 Supabase 기본 메일 서비스(`noreply@mail.app.supabase.io`)로 발송됐습니다. 이 서비스는 팀원 주소에만 시간당 2통까지 보내므로 일반 사용자에게는 메일이 가지 않습니다.
2026-10-06 제가 사용자 지정 SMTP를 켰습니다([#151](https://github.com/AndrewDongminYoo/auto-chatter/issues/151)). 발신자는 `auto-chatter <no-reply@auth.donminzzi.kr>`이고, 경로는 Resend SMTP(`smtp.resend.com`, 포트 465, 사용자 `resend`)입니다. Resend 계정은 party-os 알림 메일과 같은 계정이며, 인증 메일만 하위 도메인 `auth.donminzzi.kr`로 분리했습니다.
설정 위치는 세 곳입니다. Resend에는 도메인 `auth.donminzzi.kr`(도쿄 리전)과 이 도메인으로 제한한 API 키가 있습니다. Cloudflare의 `donminzzi.kr` zone에는 Resend가 안내한 DKIM(`resend._domainkey.auth`)과 `send.auth`·`rsend.auth` 레코드가 있습니다. Supabase에는 Authentication의 SMTP 설정이 있고, SMTP 비밀번호가 곧 그 API 키입니다. 키는 Supabase 화면에만 입력했고 저장소와 이 문서에는 기록하지 않습니다.
Supabase Auth의 메일 발송 한도는 사용자 지정 SMTP의 기본값인 시간당 30통으로 유지했습니다. 이 한도는 Worker의 이메일별 분당 5회 제한과 별개입니다. 같은 Resend 계정의 일·월 발송량은 party-os와 함께 집계됩니다.
같은 날 09:44:58Z에 제가 `ydm2790+ac-smtp-test@gmail.com`으로 가입하자 가입 인증 메일이 이 발신자로 도착했습니다. 도쿄 리전 SES(`e234-52.smtp-out.ap-northeast-1.amazonses.com`)를 거쳤고, Gmail 검사 결과는 SPF pass(반송 경로 `rsend.auth.donminzzi.kr`), DKIM pass(`d=auth.donminzzi.kr`, `s=resend`), DMARC pass(루트 정책 `p=none`)였습니다. 테스트 사용자는 제가 삭제했습니다.
팀원 주소 제한은 기본 서비스에만 있으므로, 이 발신자로 도착한 것은 사용자 지정 SMTP 경로를 탔다는 근거입니다. 다만 Gmail의 `+` 주소는 기본 서비스에서도 메일을 받았으므로, 팀원이 아닌 별도 주소로 받은 확인은 아닙니다.

이 서비스 전용 프로젝트를 사용합니다.
관리자 psql 연결은 비밀 관리 도구나 로컬 `PGSERVICE` 설정으로 제공하고 비밀번호를 명령 이력에 쓰지 않습니다.
신규 DB에는 두 파일을 한 트랜잭션으로 적용합니다.
`SUPABASE_ADMIN_SERVICE`는 비밀번호가 아닌 로컬 psql 서비스 이름입니다.

```bash
PGSERVICE="$SUPABASE_ADMIN_SERVICE" psql -X --set ON_ERROR_STOP=1 --single-transaction \
  --file db/schema.sql --file deploy/supabase-access.sql
```

`deploy/supabase-access.sql`에 열거한 제품 테이블에 RLS를 켜고 `PUBLIC`, `anon`, `authenticated`, `service_role`의 접근 권한을 회수합니다.
`auto_chatter_server`와 기존 Compose 역할 `automations_app`이 있으면 해당 역할에 SELECT·INSERT·UPDATE 정책과 필요한 sequence 접근을 허용합니다.
`public`에 이미 있는 함수는 `PUBLIC`과 API 역할 세 곳의 실행 권한을 회수합니다.
서버에는 서버가 호출하거나 쓰기 제약 검사에 필요한 함수의 실행 권한을 명시적으로 부여합니다.
이 스크립트와 앱 migration은 같은 관리자 역할로 실행합니다. Supabase에서는 `postgres`입니다.
해당 관리자가 새로 만드는 함수에 `PUBLIC`과 API 역할의 실행 권한이 자동으로 붙지 않도록 전역 기본 권한과 `public` 스키마 기본 권한을 함께 바꿉니다.
전역 기본 권한 변경은 해당 관리자가 다른 스키마에 새로 만드는 함수에도 적용됩니다.
Supabase가 관리하는 다른 역할의 기본 권한과 다른 스키마의 기존 함수에는 이 변경을 적용하지 않습니다.
이 역할들은 전체 서비스 데이터를 처리하는 신뢰된 서버 역할이며 사용자별 격리는 서버의 세션·workspace 검사로 수행합니다.
`PUBLIC`의 public 스키마 CREATE도 회수하므로 공유 프로젝트에는 그대로 적용하지 않습니다.
새 테이블은 이 권한 파일에도 등록해야 합니다.
기존에 같은 이름의 역할에 관리자 속성, 다른 역할 membership, DB·스키마·테이블·시퀀스 소유권이 있으면 SQL은 중단합니다.

역할은 처음에 NOLOGIN으로 생성됩니다.
관리자 psql에서 아래 SQL을 실행한 뒤 `\password auto_chatter_server` 명령으로 비밀번호를 대화형 설정합니다.

```sql
ALTER ROLE auto_chatter_server LOGIN;
```

연결의 `active`는 수신 허용 여부입니다.
발송 준비 전에는 연결의 `send_enabled`, 규칙의 `enabled`와 전역 `SEND_ENABLED`를 false로 유지합니다.
기존 DB에는 신규 초기화 명령 대신 백업 후 `deploy/migrate-multi-user.sql`을 관리자 연결로 실행합니다.
이 실행 스크립트가 003–019 마이그레이션과 접근 권한 갱신을 한 트랜잭션으로 처리하며, 자세한 순서는 [다중 사용자 배포 전환](2026-09-26-multi-user-cutover.md)을 따릅니다.
운영 DB에는 2026-09-29에 015까지 적용했습니다.
015 적용 전에 연결 테이블의 기존 1행을 Git에서 제외된 `deploy/secrets/backups/2026-09-29-pr72/instagram-connections.json`에 보관했고, 적용 후 두 신규 컬럼을 운영 DB에서 재조회했습니다.
전체 DB 덤프는 로컬 Docker가 실행 중이지 않아 생성하지 못했습니다.
PR #72 병합 커밋 `f4511c0bd9375dc2237945db1280016444b3da12`은 Worker 버전 `9b1df9ee-39c1-401a-ac77-0b90ca4860c2`로 배포했습니다.
배포 확인에서 전역 `SEND_ENABLED=false`, 활성 규칙 0개, 공개 페이지 200, 로그인하지 않은 `/api/me` 401, `/app/app.js`의 로컬 파일과 원격 파일의 SHA-256 일치를 확인했습니다.
PR #73 병합 커밋 `6c7f91421d817acc06ab50fb7ac1f52a7b5d00aa`은 2026-09-29에 Worker 버전 `9c424163-508b-460e-9b36-fb8f167deb71`로 배포하고 100% 활성 상태를 조회했습니다.
이 배포에는 DB 마이그레이션이 없으며 `SEND_ENABLED=false`입니다.
`/service`, `/privacy`, `/data-deletion`, `/app/`는 200, 로그인하지 않은 `/api/me`와 임의 연결 상태 조회는 401을 반환했고 `/app/app.js`의 운영 응답과 로컬 파일 SHA-256이 일치했습니다.
2026-09-30에는 PR #84 병합 커밋 `100e5f175ae8db3315656dc182623ad4de43db18`까지를 운영에 적용했습니다.
적용 전 운영 DB는 015까지 적용된 상태였고, 활성 연결 1개·발송 비활성·활성 규칙 0개·발송 중 행 0개였습니다.
public 스키마 전체를 Homebrew `pg_dump` 17로 Git에서 제외된 `deploy/secrets/backups/2026-09-30-pr84/public-before-016-018.dump`에 백업했으며 데이터 테이블 19개가 들어 있습니다.
관리자 연결은 로컬 Direct endpoint 대신 Session pooler `aws-0-ap-northeast-2.pooler.supabase.com`을 TLS `verify-full`로 사용했습니다.
`deploy/migrate-multi-user.sql`을 실행해 migration 016–018을 적용했습니다.
적용 후 새 테이블 5개의 RLS, 삭제 함수의 `SECURITY DEFINER`와 `postgres` 소유, `auto_chatter_server`에만 있는 함수 실행 권한을 조회했습니다.
서버 역할의 제품 테이블 DELETE 권한은 0개였고, `flow_versions` UPDATE, 삭제 증적 INSERT·UPDATE, 동의 이벤트 UPDATE 권한도 없었습니다.
기존 행 수(연결 1, 댓글 9, outbox 3)와 발송 비활성 상태는 유지됐습니다.
Worker 버전 `a5b205b7-b5c8-4c38-9502-ef62085512d2`를 배포하고 100% 활성 상태를 조회했으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 4개는 200이었고 `/privacy`와 `/data-deletion`에서 보관 예외 문장을 확인했습니다.
로그인하지 않은 `/api/me`와 삭제 API는 401, 서명 없는 웹훅은 403이었으며 `/app/app.js`의 운영 응답과 로컬 파일 SHA-256이 일치했습니다.
배포 직후 cron 1회가 예외 없이 완료된 것을 Worker 실시간 로그로 확인했습니다.
동의 guard, 플로 발행, 연결 데이터 삭제의 실계정 동작은 검증하지 않았습니다.
같은 날 PR #86 병합 커밋 `3aa3f0f949c0a94fdd8eb95e9742de14a6851afd`까지를 운영에 적용했습니다.
적용 전 운영 DB는 018까지 적용된 상태였고, 활성 연결 1개·발송 비활성·발송 중 행 0개였습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-09-30-pr86/public-before-019.dump`에 백업했으며 데이터 테이블 24개가 들어 있습니다.
관리자 연결은 앞과 같은 Session pooler를 TLS `verify-full`로 사용했고, `deploy/migrate-multi-user.sql`을 실행해 migration 019를 적용했습니다.
적용 후 삭제 증적의 `scope` 컬럼 기본값이 `connection`인 것을 조회했습니다.
`delete_person_data`는 `SECURITY INVOKER`이고 `postgres`가 소유하며, `auto_chatter_server`, `anon`, `authenticated`, `service_role`, PUBLIC 어느 쪽에도 실행 권한이 없었습니다.
`delete_connection_data`의 서버 역할 실행 권한은 유지됐고, 서버 역할의 제품 테이블 DELETE 권한은 0개였습니다.
기존 행 수(연결 1, 댓글 9, outbox 3, 삭제 증적 0)는 유지됐습니다.
Worker 버전 `37a5b991-f658-4930-8c8a-9f481edbc4f8`를 배포하고 100% 활성 상태를 조회했으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 4개는 200이었고 `/privacy`와 `/data-deletion`에서 이용자 단위 삭제에도 수신 거부 기록을 남긴다는 문장을 확인했습니다.
로그인하지 않은 `/api/me`와 삭제 증적 목록 API는 401, 서명 없는 웹훅은 403이었으며 `/app/app.js`의 운영 응답과 로컬 파일 SHA-256이 일치했습니다.
배포 후 cron 2회가 예외 없이 완료됐습니다.
이용자 단위 삭제 함수는 운영 데이터에 실행하지 않았습니다.
같은 날 PR #88 병합 커밋 `926f5a7c473f3f401865930fe9564917ed175439`(연결 데이터 삭제 화면)을 Worker 버전 `15eba181-5bbe-416b-8f03-09ea9eb09954`로 배포하고 100% 활성 상태를 조회했습니다.
이 배포에는 DB 마이그레이션이 없으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 3개와 `/app/`은 200이었고, `/privacy`, `/data-deletion`, `/service`에서 설정 화면의 직접 삭제 경로 문장을 확인했습니다.
로그인하지 않은 `/api/me`와 삭제 기록 조회는 401, 서명 없는 웹훅은 403이었으며 `/app/`의 `app.js`, `inbox.js`, `styles.css`는 운영 응답과 로컬 파일의 SHA-256이 일치했습니다.
배포 후 cron 2회가 예외 없이 완료됐습니다.
실제 해제된 연결에서의 삭제와 기록 표시는 검증하지 않았습니다.
같은 날 PR #91 병합 커밋 `f5d7362d5b389baf7718fb87814d58a2c04b6118`까지를 운영에 적용했습니다. 이 커밋에는 PR #90의 작업 공간 내보내기가 포함됩니다.
적용 전 운영 DB는 019까지 적용된 상태였고, 연결 1개(수신 켜짐·발송 꺼짐)·활성 규칙 0개·발송 중 행 0개였습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-09-30-pr91/public-before-020.dump`에 백업했으며 데이터 테이블 24개가 들어 있습니다.
관리자 연결은 앞과 같은 Session pooler를 TLS `verify-full`로 사용했고, 해당 커밋의 `deploy/migrate-multi-user.sql`을 실행해 migration 020을 적용했습니다.
적용 후 `workspace_deletion_records`의 RLS, `delete_workspace_data`의 `SECURITY INVOKER`와 `postgres` 소유를 조회했습니다.
`auto_chatter_server`, `anon`, `authenticated`, `service_role`은 새 함수를 실행하거나 새 증적을 읽을 수 없었고, 서버 역할의 연결 삭제 함수 실행 권한은 유지됐으며 제품 테이블 DELETE 권한은 0개였습니다.
기존 행 수(작업 공간 2, 연결 1, 댓글 9, outbox 3, 삭제 증적 0)는 유지됐습니다.
Worker 버전 `4528cdc8-d42e-496a-a14b-84de27735b24`를 해당 커밋에서 배포하고 100% 활성 상태를 조회했으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 3개와 `/app/`은 200이었고 `/privacy`와 `/data-deletion`에서 작업 공간 전체 삭제 문장을, `/privacy`에서 데이터 내보내기 경로를 확인했습니다.
로그인하지 않은 `/api/me`, 삭제 기록 조회, `/api/workspace/export`는 401, 서명 없는 웹훅은 403이었으며 `/app/`의 `app.js`, `inbox.js`, `styles.css`는 운영 응답과 배포 커밋 파일의 SHA-256이 일치했습니다.
배포 후 cron 2회가 예외 없이 완료됐습니다.
작업 공간 전체 삭제 함수와 내보내기는 운영 데이터에 실행하지 않았습니다.
이후 `main`에 병합된 PR #92(migration 021, 플로 실행)는 운영에 적용하거나 배포하지 않았으며, 그 Worker 코드는 021이 먼저 적용되어야 합니다.
같은 날 이어서 PR #92(migration 021, 플로 실행)를 포함한 `main` 커밋 `79606e5b0c93908bf2f325131d5c7c132caa679f`을 운영에 적용했습니다.
적용 전 운영 DB는 020까지 적용된 상태였고, 연결 1개(수신 켜짐·발송 꺼짐)·활성 규칙 0개·플로 0개·발송 중 행 0개였습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-09-30-pr92/public-before-021.dump`에 백업했으며 데이터 테이블 25개가 들어 있습니다.
관리자 연결은 앞과 같은 Session pooler를 TLS `verify-full`로 사용했고, 해당 커밋의 `deploy/migrate-multi-user.sql`을 실행해 migration 021을 적용했습니다.
적용 후 `flow_runs`와 `flow_step_runs`의 RLS를 조회했습니다. 서버 역할은 두 테이블을 조회·삽입할 수 있고 `flow_runs`만 수정할 수 있으며, `anon`과 `authenticated`는 조회할 수 없었습니다.
`flows.enabled`의 기본값은 false이고, `private_reply_outbox.rule_id`는 NULL을 허용하며 `flow_run_id` 열이 추가됐습니다.
연결·작업 공간 삭제 함수는 플로 실행 기록을 삭제하도록 바뀌었고 세 삭제 함수의 실행 권한은 그대로였으며, 서버 역할의 제품 테이블 DELETE 권한은 0개였습니다.
기존 행 수(작업 공간 2, 연결 1, 댓글 9, outbox 3)는 유지됐습니다.
Worker 버전 `a2b8908d-80db-474f-920b-61398d7c6eb5`를 해당 커밋에서 배포하고 100% 활성 상태를 조회했으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 3개와 `/app/`은 200이었고, 로그인하지 않은 `/api/me`, 삭제 기록 조회, 내보내기, `/api/flows`는 401, 서명 없는 웹훅은 403이었으며 `/app/`의 정적 파일 세 개는 배포 커밋 파일과 SHA-256이 일치했습니다.
배포 후 cron 2회가 예외 없이 완료됐습니다.
켜진 플로가 없으므로 플로 실행과 발송은 운영에서 동작하지 않았습니다.
같은 날 이어서 PR #96(migration 022, 작업 공간 역할), PR #95(migration 023, 삭제 전 발송 행 잠금), PR #98을 포함한 `main` 커밋 `beb6bbe7a86ca047a2828d30487b244021126267`을 운영에 적용했습니다.
적용 전 운영 DB는 021까지 적용된 상태였고, 연결 1개(수신 켜짐·발송 꺼짐)·활성 규칙 0개·켜진 플로 0개·발송 중 행 0개·멤버 1명이었습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-09-30-pr98/public-before-022-023.dump`에 백업했으며 데이터 테이블 27개가 들어 있습니다.
관리자 연결은 앞과 같은 Session pooler를 TLS `verify-full`로 사용했고, 해당 커밋의 `deploy/migrate-multi-user.sql`을 실행해 migration 022와 023을 적용했습니다.
적용 후 `workspace_members.role`의 기본값이 `owner`이고 기존 멤버 1명이 `owner`인 것, 작업 공간당 멤버 한 명 제약이 사라지고 작업 공간 인덱스와 소유자 한 명 부분 고유 인덱스가 생긴 것을 조회했습니다.
`delete_connection_data`와 `delete_workspace_data`의 정의에는 `NOWAIT` 잠금이 들어 있었고, 세 삭제 함수의 소유자와 `SECURITY DEFINER` 여부, 실행 권한(`auto_chatter_server`는 연결 삭제 함수만)은 그대로였으며 서버 역할의 제품 테이블 DELETE 권한은 0개였습니다.
기존 행 수(작업 공간 2, 멤버 1, 연결 1, 댓글 9, outbox 3, 플로 0, 플로 실행 0, 삭제 증적 0)와 발송 꺼짐 상태는 유지됐습니다.
Worker 버전 `1b798c51-2c9d-492a-9f53-9e59b376ca9e`를 해당 커밋에서 배포하고 100% 활성 상태를 조회했으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 3개와 `/app/`은 200이었고, 로그인하지 않은 `/api/me`, `/api/flows`, 내보내기는 401, 서명 없는 웹훅은 403이었으며 `/app/`의 정적 파일 세 개는 배포 커밋 파일과 SHA-256이 일치했습니다.
배포 후 cron 3회가 예외와 오류 로그 없이 완료됐습니다.
운영 작업 공간에는 소유자 한 명만 있으므로 상담원·관리자 권한 검사와 삭제 잠금은 운영 데이터로 실행하지 않았습니다.
같은 날 이어서 PR #100(#31 첫 구현, 플로 태그·필드 동작과 메시지 변수) 병합 커밋 `f7c6c72748ba2049cdd301ae8b00c8e9cedef771`을 Worker 버전 `99bbdca3-6d60-4849-8c6c-e1f2c510aae0`로 배포하고 100% 활성 상태를 조회했습니다.
배포 전 활성 버전은 `1b798c51-2c9d-492a-9f53-9e59b376ca9e`였습니다.
이 배포에는 DB 마이그레이션이 없으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 3개와 `/app/`은 200이었고, 로그인하지 않은 `/api/me`, `/api/flows`, 내보내기는 401, 서명 없는 웹훅은 403이었으며 `/app/`의 정적 파일 세 개는 배포 커밋 파일과 SHA-256이 일치했습니다.
배포 후 cron 2회가 예외와 오류 로그 없이 완료됐습니다.
운영 DB는 조회하지 않았으며, 플로 동작과 연락처 잠금은 운영 데이터로 실행하지 않았습니다.
2026-10-01에는 PR #102(#21 초대와 멤버 관리, migration 024)와 PR #103(`/privacy`의 멤버·초대 정보 안내)을 포함한 `main` 커밋 `9299c634b66e8cd8f5b225a7b01b6b65292e7413`을 운영에 적용했습니다.
적용 전 운영 DB는 023까지 적용된 상태였고, 연결 1개(발송 꺼짐)·켜진 플로 0개·발송 중 행 0개·멤버 1명이었습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-10-01-pr102/public-before-024.dump`에 백업했으며 데이터 테이블 27개가 들어 있습니다.
PR #102를 포함한 `main` 커밋 `f69bc12`의 `deploy/migrate-multi-user.sql`을 관리자 연결로 실행해 migration 024를 적용했습니다. PR #103은 이 러너를 바꾸지 않았습니다.
적용 후 `workspace_members`에 `email`, `removed_at`, `removed_by` 열이 생기고 `workspace_invites`의 RLS가 켜진 것을 조회했습니다.
서버 역할은 초대 테이블을 조회·삽입·수정할 수 있지만 삭제할 수 없고, `anon`과 `authenticated`는 조회할 수 없었습니다.
`delete_workspace_data`의 정의에는 초대 테이블이 들어 있었고, 서버 역할의 삭제 함수 실행 권한(연결 삭제 함수만)은 그대로였으며 서버 역할의 제품 테이블 DELETE 권한은 0개였습니다.
기존 행 수(작업 공간 2, 멤버 1, 연결 1, 댓글 9, outbox 3)는 유지됐고 초대는 0건입니다.
기존 멤버 1명의 `email`은 비어 있으며, 코드상 그 사용자의 다음 로그인 요청에서 기록되지만 운영에서는 아직 확인하지 않았습니다.
Worker 버전 `c792df2c-b4a9-4713-9607-6725e14d6caf`를 해당 커밋에서 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `99bbdca3-6d60-4849-8c6c-e1f2c510aae0`였습니다.
`SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 3개와 `/app/`은 200이었고, `/privacy`에는 멤버·초대 정보 항목과 시행일 2026년 10월 1일이 표시됐습니다.
로그인하지 않은 `/api/me`, 삭제 기록 조회, 내보내기, 멤버 목록은 401, 다른 출처에서 보낸 초대 수락 요청과 서명 없는 웹훅은 403이었으며 `/app/`의 정적 파일 세 개는 배포 커밋 파일과 SHA-256이 일치했습니다.
배포 후 cron 3회가 예외와 오류 로그 없이 완료됐습니다.
운영 작업 공간에는 소유자 한 명만 있고 초대가 없으므로 초대 발급·수락과 멤버 제거는 운영 데이터로 실행하지 않았습니다.
같은 날 이어서 PR #105(#32 첫 구현, 지연 노드와 cron 재개, migration 025)의 병합 커밋 `e0e5ea2a6d05e250f3170c95304bb8b3c6d823cb`을 운영에 적용했습니다.
적용 전 운영 DB는 024까지 적용된 상태였고, 연결 1개(발송 꺼짐)·플로 0개·플로 실행 0개·발송 중 행 0개였습니다.
`flow_runs`에는 이름이 자동으로 붙은 상태 검사 제약 `flow_runs_check`와 `flow_runs_status_check`가 있었습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-10-01-pr105/public-before-025.dump`에 백업했으며 데이터 테이블 28개가 들어 있습니다.
해당 커밋의 `deploy/migrate-multi-user.sql`을 관리자 연결로 실행해 migration 025를 적용했습니다.
적용 후 두 상태 검사 제약이 사라지고 `flow_runs_state` 제약, `resume_at`·`resume_node_id` 열, `flow_runs_due_idx` 부분 인덱스가 생긴 것을 조회했습니다.
서버 역할은 `flow_runs`를 수정할 수 있지만 삭제할 수 없고, `anon`은 조회할 수 없었으며, 서버 역할의 제품 테이블 DELETE 권한은 0개였습니다.
기존 행 수(작업 공간 2, 멤버 1, 연결 1, 댓글 9, outbox 3, 플로 0, 플로 실행 0)는 유지됐습니다.
Worker 버전 `bd87ed0e-b0a4-4d5f-940a-ff5223af9945`를 해당 커밋에서 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `c792df2c-b4a9-4713-9607-6725e14d6caf`였습니다.
`SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 3개와 `/app/`은 200이었고, 로그인하지 않은 `/api/me`, 삭제 기록 조회, 내보내기, `/api/flows`, 멤버 목록은 401, 서명 없는 웹훅은 403이었으며 `/app/`의 정적 파일 세 개는 배포 커밋 파일과 SHA-256이 일치했습니다.
배포 후 새 버전에서 cron 2회가 예외와 오류 로그 없이 완료됐습니다.
운영에는 플로가 없으므로 지연과 재개는 운영 데이터로 실행하지 않았습니다.
같은 날 이어서 PR #107(응답 대기, migration 026), PR #109(`/privacy`의 플로 응답 정보 안내), PR #110(작업 공간 시간대와 시각 대기, migration 027)을 포함한 `main` 커밋 `f59a5693c25352962751708aad22c9a340cb314d`을 운영에 적용했습니다.
재부팅으로 임시 디렉터리의 관리자 연결 보조 스크립트가 지워져, 같은 Session pooler와 TLS `verify-full`(Git에서 제외된 `deploy/secrets/supabase-ca.crt`)로 다시 만들었습니다.
적용 전 운영 DB는 025까지 적용된 상태였고, 연결 1개(발송 꺼짐)·플로 0개·플로 실행 0개·발송 중 행 0개였습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-10-01-pr110/public-before-026-027.dump`에 백업했으며 데이터 테이블 28개가 들어 있습니다.
해당 커밋의 `deploy/migrate-multi-user.sql`을 관리자 연결로 실행해 migration 026과 027을 적용했습니다.
적용 후 `flow_runs_state` 제약에 `awaiting_reply`가 들어가고 `reply_message_id` 열과 응답 대기 인덱스 2개가 생긴 것, `workspaces.time_zone`이 NOT NULL에 기본값 `Asia/Seoul`이고 작업 공간 2개가 모두 `Asia/Seoul`인 것을 조회했습니다.
서버 역할은 `workspaces.time_zone`을 수정할 수 있고 `flow_runs`를 삭제할 수 없으며, `anon`은 `workspaces`를 조회할 수 없었고, 서버 역할의 제품 테이블 DELETE 권한은 0개였습니다.
기존 행 수(작업 공간 2, 멤버 1, 연결 1, 댓글 9, outbox 3, 플로 0, 플로 실행 0)는 유지됐습니다.
Worker 버전 `94be1bcd-d527-464c-a7a3-fb8dda6470fe`를 해당 커밋에서 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `bd87ed0e-b0a4-4d5f-940a-ff5223af9945`였습니다.
`SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 3개와 `/app/`은 200이었고, `/privacy`에는 플로 응답 정보 항목, 인박스 설정의 예외 문장 2개와 시행일 2026년 10월 1일이 표시됐습니다.
로그인하지 않은 `/api/me`, `/api/flows`, 멤버 목록, 내보내기, 삭제 기록 조회는 401, 다른 출처에서 보낸 작업 공간 설정 변경과 서명 없는 웹훅은 403이었으며 `/app/`의 정적 파일 세 개는 배포 커밋 파일과 SHA-256이 일치했습니다.
배포 전 같은 점검에서는 `app.js`·`styles.css` 해시와 새 `/privacy` 문구가 일치하지 않아, 점검이 배포 전후를 구별하는 것을 확인했습니다.
배포 후 새 버전에서 cron 3회가 예외와 오류 로그 없이 완료됐습니다.
운영에는 플로가 없으므로 응답 대기와 시각 대기는 운영 데이터로 실행하지 않았고, 시간대 설정 화면도 운영에서 조작하지 않았습니다.
같은 날 이어서 PR #111(시각 대기를 비공개 답장 창 합계에서 1,560분으로 세는 발행 검증 변경)과 PR #112(문서)를 포함한 `main` 커밋 `d23cef2e6795c91db213f75c953407f409cb9a31`을 Worker 버전 `01e7f0b9-9bf9-478c-9fe1-3ca35824ee52`로 배포하고 100% 활성 상태를 조회했습니다.
배포 전 활성 버전은 `94be1bcd-d527-464c-a7a3-fb8dda6470fe`였습니다.
이 배포에는 DB 마이그레이션이 없으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
앞과 같은 점검(공개 페이지, 로그인하지 않은 API와 다른 출처 요청 거부, 서명 없는 웹훅 거부, 정적 파일 해시, `/privacy` 문구와 시행일)을 모두 통과했고, 배포 후 새 버전에서 cron 3회가 예외와 오류 로그 없이 완료됐습니다.
운영에는 플로가 없으므로 바뀐 발행 검증은 운영 데이터로 실행하지 않았습니다.
2026-10-02에는 승인에 따라 PR #114(migration 028, 발송 기록 전 응답 보관), PR #115(migration 029, 대화 담당자와 상태), PR #116(migration 030, 정기 작업 기록), PR #117·#118(migration 031, 플로 외부 전송)을 포함한 `main` 커밋 `dc17c72cd562a45c095e8706cdfffc7e0a1ff9d9`의 마이그레이션을 운영 DB에 적용했습니다. Worker는 배포하지 않았습니다.
적용 전 운영 DB는 027까지 적용된 상태였고, 네 migration의 테이블 8개가 모두 없었으며, 연결 1개(수신 켜짐·발송 꺼짐)·켜진 플로 0개·활성 규칙 0개·발송 중 행 0개였습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-10-02-pr118/public-before-028-031.dump`에 백업했으며 데이터 테이블 28개가 들어 있습니다.
관리자 연결은 앞과 같은 Session pooler를 TLS `verify-full`(Git에서 제외된 `deploy/secrets/supabase-ca.crt`)로 사용했고, 해당 커밋의 `deploy/migrate-multi-user.sql`을 실행해 migration 028~031을 한 트랜잭션으로 적용했습니다. 실행 로그에 오류나 경고는 없었습니다.
적용 후 public 테이블은 28개에서 36개가 됐고, 새 테이블 8개(`instagram_unmatched_replies`, `instagram_inbox_conversations`, `instagram_inbox_conversation_events`, `scheduled_steps`, `webhook_endpoints`, `webhook_signing_keys`, `webhook_deliveries`, `webhook_redelivery_events`) 모두 RLS가 켜진 것을 조회했습니다.
서버 역할의 제품 테이블 DELETE 권한은 0개였고, `webhook_redelivery_events`와 `instagram_inbox_conversation_events`의 UPDATE 권한도 없었으며, `anon`과 `authenticated`에는 public 테이블 권한이 없었습니다.
세 삭제 함수의 정의에는 `webhook_deliveries`가 들어 있었고, 소유자(`postgres`), `SECURITY DEFINER` 여부(연결 삭제 함수만), 서버 역할의 실행 권한(연결 삭제 함수만)은 그대로였습니다.
기존 행 수(작업 공간 2, 멤버 1, 연결 1, 댓글 9, outbox 3, 플로 0, 플로 실행 0)와 발송 꺼짐 상태는 유지됐습니다.
운영 Worker는 `d23cef2`에서 배포한 `01e7f0b9-9bf9-478c-9fe1-3ca35824ee52` 그대로이므로, 새 테이블을 쓰는 기능(발송 전 응답 보관, 대화 담당자, 운영 상태, 외부 전송)은 운영에서 아직 동작하지 않습니다. 이후 `main`을 배포할 때는 `/privacy` 시행일을 배포일로 옮겨야 합니다.
같은 날 이어서 승인에 따라 PR #120(`/privacy` 시행일을 2026년 10월 2일로 변경)과 PR #121(초대 링크 잠금)을 포함한 `main` 커밋 `2e45865`의 Worker를 버전 `3174fdde-e922-4f03-83be-7b49b02a4d2a`로 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `01e7f0b9-9bf9-478c-9fe1-3ca35824ee52`였습니다.
자동 모드에서 에이전트의 배포 명령이 거부되어, 배포는 제가 같은 명령을 직접 실행했습니다. 이 배포에는 새 DB 마이그레이션이 없으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 페이지 3개와 `/app/`은 200이었고, `/privacy`에는 시행일 2026년 10월 2일, 외부 전송 문장, 발송 전 응답 보관 문장이 표시됐습니다.
로그인하지 않은 `/api/me`, `/api/flows`, 내보내기, `/api/workspace/health`, `/api/webhooks/endpoints`, `/api/webhooks/deliveries`는 401, 다른 출처에서 보낸 작업 공간 설정 변경과 서명 없는 웹훅은 403이었으며 `/app/`의 정적 파일 네 개(`app.js`, `inbox.js`, `styles.css`, `webhook-labels.js`)는 배포 커밋 파일과 SHA-256이 일치했습니다.
같은 점검을 배포 전에 실행했을 때는 `/privacy`의 세 문장과 정적 파일 해시가 일치하지 않았고, 배포 직후 첫 실행에서도 일부가 이전 응답이었다가 다시 실행했을 때 모두 일치했습니다(`/privacy`는 `max-age=300`).
배포 후 새 버전에서 cron 3회가 예외와 오류 로그 없이 완료됐습니다(`wrangler tail`).
운영에는 플로, 등록한 외부 전송 주소, 여러 멤버가 없으므로 발송 전 응답 보관, 대화 담당자, 외부 전송은 운영 데이터로 실행하지 않았고, 운영 상태 화면과 Workers Logs Query Builder의 JSON 필드 추출도 아직 확인하지 않았습니다.
같은 날 이어서 승인에 따라 PR #123(플로 테스트 실행 API)과 PR #124(플로 편집기 화면, 화면 승인 뒤 병합)를 포함한 `main` 커밋 `58d7e63`의 Worker를 버전 `1e19dc31-3ca2-4436-967f-092401636003`로 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `3174fdde-e922-4f03-83be-7b49b02a4d2a`였습니다.
이 배포에는 DB 마이그레이션이 없으며(`2e45865` 이후 `db/`, `deploy/`, `wrangler.json`, 공개 페이지 변경 없음), 배포 명령은 이번에도 제가 직접 실행했고 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
앞과 같은 공개 점검에 다른 출처에서 보낸 `POST /api/flows/<id>/test-run` 거부(403)와 새 정적 파일 두 개(`flow-editor.js`, `flow-editor-model.js`)의 해시를 더해 22개 항목이 모두 통과했습니다. 같은 점검을 배포 전에 실행했을 때는 정적 파일 네 개의 해시가 일치하지 않았습니다.
배포 후 새 버전에서 cron 3회가 예외와 오류 로그 없이 완료됐습니다(`wrangler tail`).
운영에는 플로가 없으므로 편집기와 테스트 실행은 운영 데이터로 조작하지 않았습니다.
2026-10-03에는 승인에 따라 PR #126(인박스 검색·필터·멤버별 읽음 상태, migration 032)을 포함한 `main` 커밋 `b227782`의 마이그레이션을 운영 DB에 적용하고 Worker를 배포했습니다.
적용 전 운영 DB는 031까지 적용된 상태였고(`instagram_inbox_read_state` 없음, public 테이블 36개), 연결 1개(수신 켜짐·발송 꺼짐)·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-10-03-pr126/public-before-032.dump`에 백업했으며 데이터 테이블 36개가 들어 있습니다.
관리자 연결은 앞과 같은 Session pooler를 TLS `verify-full`로 사용했고, 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 실행 로그에 오류나 경고는 없었습니다.
적용 후 public 테이블은 37개가 됐고, `instagram_inbox_read_state`는 RLS가 켜져 있으며 서버 역할의 권한은 SELECT·INSERT·UPDATE뿐이었습니다.
서버 역할의 제품 테이블 DELETE 권한은 0개, `anon`과 `authenticated`의 public 테이블 권한도 0개였습니다.
세 삭제 함수의 정의에는 `instagram_inbox_read_state`가 들어 있었고, 소유자(`postgres`), `SECURITY DEFINER` 여부와 서버 역할의 실행 권한(둘 다 연결 삭제 함수만)은 그대로였습니다.
기존 행 수(작업 공간 2, 멤버 1, 연결 1, 댓글 9, outbox 3, 인박스 메시지 3, 플로 0, 플로 실행 0)와 발송 꺼짐 상태는 유지됐습니다.
이어서 같은 커밋의 Worker를 버전 `ca3b077b-2dcc-4bc2-8227-d2b7380c4328`로 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `1e19dc31-3ca2-4436-967f-092401636003`였습니다.
배포 명령은 이번에도 제가 직접 실행했고 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다. `wrangler.json`과 공개 페이지는 바뀌지 않아 `/privacy` 시행일은 2026년 10월 2일 그대로입니다.
앞과 같은 공개 점검에 로그인하지 않은 `GET /api/inbox`(검색·안 읽음 조건 포함)의 401과 다른 출처에서 보낸 읽음 표시 `POST`의 403, `/app/`의 정적 파일 7개 해시를 더해 24개 항목이 모두 통과했습니다.
같은 점검을 배포 전에 실행했을 때는 `app.js`, `inbox.js`, `styles.css`의 해시가 일치하지 않았습니다. `index.html`은 그때 `/app/index.html`의 빈 응답으로 비교했으므로, 배포 전후 구별은 확인하지 않았습니다.
배포 후 cron 3회(05:36, 05:37, 05:38 UTC)에서 `scheduled_steps`에 기록된 6개 단계가 모두 성공으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
운영에는 여러 멤버가 없고 인박스 메시지가 3건뿐이므로 검색·필터·읽음 표시는 운영 화면에서 조작하지 않았습니다. 읽음 기준선의 알려진 한계는 [#127](https://github.com/AndrewDongminYoo/auto-chatter/issues/127)에 있습니다.
같은 날 이어서 승인에 따라 PR #129(#127 대화별 DM 수집 직렬화와 #130 follow 워커의 잠금 순서)를 포함한 `main` 커밋 `35ae48d`의 Worker를 버전 `0a53d66b-8153-4bb5-9665-7d3e9e04d5b8`로 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `ca3b077b-2dcc-4bc2-8227-d2b7380c4328`였습니다.
이 배포에는 DB 마이그레이션이 없고(`b227782` 이후 `db/`, `deploy/`, `public/`, `wrangler.json`, 공개 페이지 변경 없음), 배포 명령은 제가 직접 실행했으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다. 첫 실행은 원래 체크아웃에 `node_modules`가 없어 `wrangler`를 찾지 못하고 아무것도 배포하지 않은 채 끝났고, lockfile로 다시 설치한 뒤 같은 명령을 실행했습니다.
앞과 같은 공개 점검 24개 항목이 모두 통과했지만, 정적 파일이 바뀌지 않아 이 점검은 배포 전후를 구별하지 못합니다. 배포 증거는 활성 버전의 변경과, 배포 후 cron 3회(11:06, 11:07, 11:08 UTC)에서 `scheduled_steps`의 6개 단계가 모두 성공으로 갱신되고 배포 이후의 실패 기록과 경보가 없었던 것입니다.
2026-10-04에는 승인에 따라 PR #131(#23-B 인박스 라벨과 내부 메모, migration 033)을 포함한 `main` 커밋 `6e3df5b`의 마이그레이션을 운영 DB에 적용하고 Worker를 배포했습니다.
적용 전 운영 DB는 032까지 적용된 상태였고(033의 테이블 4개 없음, public 테이블 37개), 연결 1개(수신 켜짐·발송 꺼짐)·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-10-04-pr131/public-before-033.dump`에 백업했으며 데이터 테이블 37개가 들어 있습니다.
관리자 연결은 앞과 같은 Session pooler를 TLS `verify-full`로 사용했고, 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 실행 로그에 오류나 경고는 없었습니다.
적용 후 public 테이블은 41개가 됐고, 새 테이블 4개(`instagram_inbox_labels`, `instagram_inbox_conversation_labels`, `instagram_inbox_label_events`, `instagram_inbox_notes`) 모두 RLS가 켜져 있었습니다.
서버 역할의 권한은 라벨 정의와 대화별 라벨이 SELECT·INSERT·UPDATE, 라벨 변경 이력과 내부 메모가 SELECT·INSERT뿐이었고, 제품 테이블 DELETE 권한은 0개, `anon`과 `authenticated`의 public 테이블 권한도 0개였습니다.
연결 삭제와 사람 삭제 함수의 정의에는 대화 단위 테이블 3개가, 작업 공간 삭제 함수에는 라벨 정의까지 4개가 들어 있었고, 소유자(`postgres`), `SECURITY DEFINER` 여부와 서버 역할의 실행 권한(둘 다 연결 삭제 함수만)은 그대로였습니다.
기존 행 수(작업 공간 2, 멤버 1, 연결 1, 댓글 9, outbox 3, 인박스 메시지 3, 읽음 0, 플로 0, 플로 실행 0)와 발송 꺼짐 상태는 유지됐습니다.
이어서 같은 커밋의 Worker를 버전 `7c9859f7-ba05-4eb6-9040-402cec865ccf`로 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `0a53d66b-8153-4bb5-9665-7d3e9e04d5b8`였습니다.
배포 명령은 이번에도 제가 직접 실행했고 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다. `wrangler.json`과 공개 페이지는 바뀌지 않아 `/privacy` 시행일은 2026년 10월 2일 그대로입니다.
같은 공개 점검 24개 항목이 모두 통과했고, 배포 전에 실행했을 때는 바뀐 정적 파일 4개(`app.js`, `inbox.js`, `styles.css`, `index.html`)의 해시가 일치하지 않아 점검이 배포 전후를 구별하는 것을 확인했습니다.
배포 후 cron 3회(02:36, 02:38, 02:39 UTC)에서 `scheduled_steps`의 6개 단계가 모두 성공으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
운영에는 여러 멤버와 라벨이 없으므로 라벨, 라벨 필터, 내부 메모는 운영 화면에서 조작하지 않았습니다.
같은 날 이어서 승인에 따라 PR #135(#23-C 인박스 리마인더, migration 034)를 포함한 `main` 커밋 `b1f5654`의 마이그레이션을 운영 DB에 적용하고 Worker를 배포했습니다.
적용 전 운영 DB는 033까지 적용된 상태였고(034의 테이블 2개 없음, public 테이블 41개), 연결 1개(수신 켜짐·발송 꺼짐)·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-10-04-pr135/public-before-034.dump`에 백업했으며 데이터 테이블 41개가 들어 있습니다.
관리자 연결은 앞과 같은 Session pooler를 TLS `verify-full`로 사용했고, 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 실행 로그에 오류나 경고는 없었습니다.
적용 후 public 테이블은 43개가 됐고, 새 테이블 2개(`instagram_inbox_reminders`, `instagram_inbox_reminder_events`) 모두 RLS가 켜져 있었으며, 진행 중 리마인더를 멤버·대화마다 하나로 막는 부분 고유 인덱스가 있었습니다.
서버 역할의 권한은 리마인더가 SELECT·INSERT·UPDATE, 리마인더 변경 이력이 SELECT·INSERT뿐이었고, 제품 테이블 DELETE 권한은 0개, `anon`과 `authenticated`의 public 테이블 권한도 0개였습니다.
삭제 함수 3개의 정의에는 새 테이블 2개가 모두 들어 있었고, 소유자(`postgres`), `SECURITY DEFINER` 여부와 서버 역할의 실행 권한(둘 다 연결 삭제 함수만)은 그대로였습니다.
기존 행 수(작업 공간 2, 멤버 1, 연결 1, 댓글 9, outbox 3, 인박스 메시지 3, 대화 상태 0, 라벨 0, 메모 0, 플로 0, 플로 실행 0)와 발송 꺼짐 상태는 유지됐습니다.
이어서 같은 커밋의 Worker를 버전 `e74b1633-d268-4911-b7f3-74d54dc7425a`로 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `7c9859f7-ba05-4eb6-9040-402cec865ccf`였습니다.
배포 명령은 이번에도 제가 직접 실행했고 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다. `wrangler.json`과 공개 페이지는 바뀌지 않아 `/privacy` 시행일은 2026년 10월 2일 그대로입니다.
공개 점검에 리마인더 경로 4개(로그인 없는 `GET /api/inbox?reminder=due`와 `GET /api/inbox/reminders`의 401, 다른 출처의 리마인더 만들기·완료 요청의 403)를 더한 28개 항목이 모두 통과했고, 배포 전에 실행했을 때는 바뀐 정적 파일 4개(`app.js`, `inbox.js`, `styles.css`, `index.html`)의 해시가 일치하지 않아 점검이 배포 전후를 구별하는 것을 확인했습니다. 리마인더 경로 4개는 이전 Worker에서도 같은 코드를 돌려주므로 배포를 구별하지 않습니다.
배포 후 cron 3회(06:20, 06:21, 06:22 UTC)에서 `scheduled_steps`의 6개 단계가 모두 성공으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
운영에는 여러 멤버와 리마인더가 없으므로 리마인더 배지, 필터, 편집 칸은 운영 화면에서 조작하지 않았습니다.
같은 날 이어서 승인에 따라 PR #137(#132 키워드 자동 라벨 규칙, migration 035)과 그 뒤에 병합된 PR #138~#141을 포함한 `main` 커밋 `4f79511`의 마이그레이션을 운영 DB에 적용하고 Worker를 배포했습니다. #138~#141에는 마이그레이션이 없습니다.
적용 전 운영 DB는 034까지 적용된 상태였고(035의 테이블 없음, 라벨 변경 이력의 `rule_id` 열 없음, public 테이블 43개), 연결 1개(수신 켜짐·발송 꺼짐)·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
public 스키마 전체를 Git에서 제외된 `deploy/secrets/backups/2026-10-04-pr137/public-before-035.dump`에 백업했으며 데이터 테이블 43개가 들어 있습니다.
관리자 연결은 앞과 같은 Session pooler를 TLS `verify-full`로 사용했고, 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 실행 로그에 오류나 경고는 없었습니다.
적용 후 public 테이블은 44개가 됐고, 새 테이블 `instagram_inbox_label_rules`는 RLS가 켜져 있었습니다. 서버 역할의 권한은 규칙이 SELECT·INSERT·UPDATE, 라벨 변경 이력은 그대로 SELECT·INSERT뿐이었고, 제품 테이블 DELETE 권한은 0개, `anon`과 `authenticated`의 public 테이블 권한도 0개였습니다.
라벨 변경 이력의 `actor_id`와 `rule_id`는 둘 다 NULL을 허용하고 그중 정확히 하나만 채우는 CHECK가 들어갔으며, 규칙을 지우는 삭제 함수는 작업 공간 삭제 함수뿐이었습니다. 세 삭제 함수의 소유자, `SECURITY DEFINER` 여부와 서버 역할의 실행 권한은 그대로였습니다.
기존 행 수(작업 공간 2, 멤버 1, 연결 1, 댓글 9, outbox 3, 인박스 메시지 3, 그 밖의 인박스 테이블 0, 플로 0)와 발송 꺼짐 상태는 유지됐습니다.
이어서 이번에는 배포 요청에 따라 같은 커밋의 Worker를 직접 버전 `90bb728b-4f11-42bc-b663-762dc3d4113a`로 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `e74b1633-d268-4911-b7f3-74d54dc7425a`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 점검에 라벨 규칙 경로 3개(로그인 없는 `GET /api/inbox/label-rules`의 401, 다른 출처의 규칙 만들기·보관 요청의 403)를 더한 31개 항목이 모두 통과했고, 배포 전에는 바뀐 정적 파일 4개의 해시만 일치하지 않았습니다.
배포 후 cron 3회(14:10, 14:11, 14:12 UTC)에서 `scheduled_steps`의 6개 단계가 모두 성공으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
운영에는 라벨과 규칙이 없으므로 규칙 관리 칸과 자동 라벨은 운영 화면에서 조작하지 않았습니다.
2026-10-04 Cloudflare가 무료 플랜의 Worker CPU 한도(호출당 10ms)를 24시간 동안 100번 넘게 초과했다는 메일을 보냈습니다.
Cloudflare GraphQL 분석 API(`workersInvocationsAdaptive`)로 확인한 결과, 2026-10-03 14:30Z부터 24시간 동안 호출 1,585번 가운데 837번이 `exceededResources`로 끝났고, 정상 종료된 748번의 CPU 중앙값도 17ms였습니다. 호출의 대부분은 매분 실행하는 cron입니다.
시간대별 CPU 중앙값은 2026-10-02 09:57Z 배포(`3174fdde`, `main` `2e45865`) 직후 3.2ms에서 21.7ms로 올랐습니다. 그 배포에 들어간 PR #114·#116으로 cron 단계와 단계별 기록이 늘어, 빈 로컬 DB에서 발송을 끈 cron 한 번의 쿼리가 직전 배포 커밋 `d23cef2`의 2개에서 18개가 됐습니다.
발송이 꺼져 있어 잘못 보낸 것은 없었고, 끊긴 회차의 남은 단계는 다음 분의 실행이 이어서 처리했습니다.
제가 계정을 Workers Paid로 전환했습니다. HTTP 요청의 CPU 한도는 기본 30초(최대 5분)이고, cron은 주기가 1시간 미만이면 30초, 1시간 이상이면 15분이므로 매분 실행하는 이 cron의 한도는 30초입니다([한도 문서](https://developers.cloudflare.com/workers/platform/limits/#cpu-time)와 [가격 문서](https://developers.cloudflare.com/workers/platform/pricing/), 2026-10-05 확인). 결제 시각은 이 문서에 기록하지 않았습니다.
분석 API에서 마지막 `exceededResources`는 2026-10-04 14:07Z였고, 14:10Z부터 확인한 15:30Z까지 강제 종료는 0번, CPU가 10ms를 넘는 정상 종료는 66번이었습니다.
cron의 쿼리 수를 줄이는 개선은 [#142](https://github.com/AndrewDongminYoo/auto-chatter/issues/142)에서 다룹니다.
2026-10-05에는 요청에 따라 PR #145(#142의 일부: 단계 기록 묶어 쓰기, 경보 평가 한 번에 읽기)를 포함한 `main` 커밋 `a19de4b`의 Worker를 버전 `fb5544e0-18c9-4d38-b1cb-76f758e9f9ca`로 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `90bb728b-4f11-42bc-b663-762dc3d4113a`였습니다.
`4f79511` 이후 `db/`, `deploy/`, `public/`, `wrangler.json`과 패키지 파일이 바뀌지 않아 마이그레이션은 없었고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다. 배포 전 원래 체크아웃에 `node_modules`가 없어 lockfile로 다시 설치했습니다.
같은 공개 점검 31개 항목이 모두 통과했지만, 정적 파일이 바뀌지 않아 이 점검은 배포 전후를 구별하지 못합니다. 배포 후 cron 3회(00:14, 00:15, 00:16 UTC)에서 `scheduled_steps`의 6개 단계가 모두 성공으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
빈 로컬 DB에서 발송을 끈 cron 한 번의 쿼리는 18개에서 7개가 됐습니다. 분석 API의 CPU는 배포 전 3시간(2026-10-04 21:00Z~10-05 00:13Z, 호출 210번) 중앙값 16.1ms·P90 18.5ms·P99 21.3ms에서, 배포 후 2시간 20분(00:15Z~02:35Z, 143번) 9.2ms·11.7ms·13.7ms로 줄었고, 두 구간 모두 `exceededResources`는 없었습니다. P90이 아직 무료 플랜 한도(10ms)를 넘으므로 유료 플랜은 유지합니다.
2026-10-05 14:15Z에는 요청에 따라 PR #147(#144: 줄바꿈이 든 댓글 규칙 키워드 거부)을 포함한 `main` 커밋 `0bb3715`의 Worker를 버전 `5baa0a01-038a-4948-8b87-fadbe6e81857`로 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `fb5544e0-18c9-4d38-b1cb-76f758e9f9ca`였습니다.
`a19de4b` 이후 `db/`, `deploy/`, `public/`, `wrangler.json`과 lockfile이 바뀌지 않아(`package.json`에는 라이선스 필드만 추가됐습니다) 마이그레이션은 없었고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 점검 31개 항목이 모두 통과했지만, 정적 파일이 바뀌지 않아 이 점검은 배포 전후를 구별하지 못합니다. 배포 후 cron 3회(14:17, 14:18, 14:19 UTC)에서 `scheduled_steps`의 6개 단계가 모두 성공으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
같은 날 16:27Z에는 요청에 따라 PR #149(#148: 인증 요청 제한을 Durable Object로 집계)를 포함한 `main` 커밋 `77db96e`의 Worker를 버전 `d6c2b64c-aa0b-467f-afed-45a1e1ee6802`로 배포하고 100% 활성 상태를 조회했습니다. 배포 전 활성 버전은 `5baa0a01-038a-4948-8b87-fadbe6e81857`였습니다.
이 배포는 `wrangler.json`의 Durable Object 마이그레이션 `v1`로 `AuthLimiter` 네임스페이스를 만들고 rate limit 바인딩 `AUTH_IP_LIMIT`·`AUTH_EMAIL_LIMIT`을 없앴습니다. DB 마이그레이션은 없으며 `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
[롤백 문서](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)(2026-10-05 확인)는 두 버전 사이에 Durable Object 클래스 수명 주기 변경이 있으면 롤백을 허용하지 않으므로, 이 버전보다 앞선 버전으로는 `wrangler rollback`할 수 없습니다. 문제가 생기면 `AuthLimiter`와 `v1`을 남긴 채 고친 코드를 배포하는 것을 우선 복구 방법으로 정했습니다. 클래스를 없애야 한다면 이 저장소가 쓰는 `migrations` 배열 방식의 [삭제 마이그레이션](https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/#delete-migration)(2026-10-05 확인)을 따라 바인딩과 코드에서 클래스를 지우고 `deleted_classes: ["AuthLimiter"]` 마이그레이션을 새 태그로 추가해 배포하며, 이때 저장된 창은 모두 지워집니다. `limitAuthRequest`는 제한 바인딩이 없으면 인증 요청을 `503 auth_unavailable`로 거절하므로, 같은 배포에서 다른 제한 바인딩을 연결해야 합니다.
배포 전 16:22Z에 존재하지 않는 주소 하나로 `POST /api/auth/recover`를 요청마다 새 연결로 8번 보냈을 때는 모두 200이었습니다. 배포 후 16:28Z에 같은 방식으로 8번 보내자 5번은 200, 이어서 3번은 `429 auth_rate_limited`였습니다.
이어서 새 창이 열리도록 65초를 기다린 뒤 서로 다른 존재하지 않는 주소 35개로 보내자 처음 30번은 200, 다음 3번은 429였습니다. 이 35번에 63초가 걸려 마지막 2번은 첫 요청이 연 60초 창이 끝난 뒤에 도착했고 200이었습니다. 503 `auth_unavailable`은 없었습니다.
공개 점검 31개 항목도 모두 통과했지만 정적 파일이 바뀌지 않아 배포 전후를 구별하지 못합니다. 배포 후 `scheduled_steps`를 16:29:52Z, 16:30:57Z, 16:32:02Z, 16:44:14Z에 조회했을 때 6개 단계의 마지막 성공 시각은 16:29:50, 16:29:50(아직 갱신 전), 16:31:51, 16:43:50이었고, 배포 이후의 실패 기록과 경보는 없었습니다.
2026-10-06 04:39Z에는 PR #153(대시보드 메뉴 화면 분리와 시작하기 목록)을 포함한 `main` 커밋 `3745c82`의 Worker를 제가 직접 버전 `ededa5c9-df9b-4b19-bd15-05109d923485`로 배포했고, 04:39:58Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `d6c2b64c-aa0b-467f-afed-45a1e1ee6802`였습니다.
`77db96e` 이후 바뀐 코드는 `public/app/`의 `index.html`, `app.js`, `styles.css`뿐이어서 마이그레이션은 없었고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
정적 파일 8개의 상태 코드와 SHA-256을 `main`의 파일과 비교하고 공개 경로·웹후크 거부·세션 없는 API 거부를 확인하는 22개 항목의 점검은, 배포 전에는 바뀐 세 파일의 해시만 달라 19개가 통과했고 배포 후에는 22개가 모두 통과했습니다.
운영 DB는 조회하지 않아 `scheduled_steps`의 단계별 결과는 읽지 않았습니다. 대신 분석 API의 `workersInvocationsAdaptive`에서 배포 후 04:41Z~04:44Z의 cron을 포함한 새 버전 호출이 모두 `success`였고 오류는 0건이었습니다.
2026-10-07에는 승인된 #13 확인 버튼 실발송 테스트를 위해 `main` 커밋 `791267e`를 `--var SEND_ENABLED:true`로 배포했습니다. 버전 `d9d0fe42-0139-40aa-b78f-6ec18e58d22a`가 00:41:03Z부터 100% 활성화됐고, 버전 조회에서 `SEND_ENABLED=true`를 확인했습니다. 이 커밋은 `3745c82`와 코드가 같고 문서만 다릅니다.
테스트 뒤 같은 커밋을 기본값으로 다시 배포해 버전 `c825eebe-e1f9-4950-8a95-a550e854f238`이 00:44:00Z부터 100% 활성화됐고, 버전 조회에서 `SEND_ENABLED=false`를 확인했습니다. 발송 3건과 종료 조회 결과는 [#13 운영 적용 검증 기록](2026-09-29-issue13-production-verification.md#2026-10-07-후속-검증)에 있습니다.
같은 날 01:54Z에는 "운영 DB 조회·백업, 마이그레이션 036~037 적용, 운영 배포" 승인에 따라 PR #157(sharp 0.35.5), #158(숫자·날짜 필드 순서 비교, migration 036), #159(태그·필드 AND/OR, migration 037)를 포함한 `main` 커밋 `c922e91`을 적용했습니다.
적용 전 조회에서 `instagram_contact_segments`는 0행이었고, `contact_segment_field_condition`은 `eq`·`is_set`·`is_unset`만 허용했으며 `condition_operator` 열은 없었습니다. `public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-07-migration-036-037/public-pre-036.dump`(275,070바이트, SHA-256 `b7db6e893f0d82b855d52b4b9ec2a24d040ce7b54fc61be10392537b07bae181`)에 저장했고 목록 읽기가 성공했습니다.
해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했고, 로그는 `COMMIT`으로 끝났으며 오류나 경고는 없었습니다. 적용 후 조회에서 field 조건 CHECK가 `gt`·`gte`·`lt`·`lte`를 포함하고, `condition_operator`가 `NOT NULL DEFAULT 'and'`로 추가되고 `contact_segment_condition_operator` CHECK가 생겼습니다. RLS와 `auto_chatter_server`의 SELECT·INSERT·UPDATE 권한은 그대로였습니다.
이어서 Worker를 버전 `cd170b5c-6af0-4bb8-995f-3b2874452567`로 배포했고, 01:55:22Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `c825eebe-e1f9-4950-8a95-a550e854f238`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
정적 파일·공개 경로 22개 항목 점검은 배포 전에 바뀐 `index.html`과 `app.js`의 해시만 달라 20개가 통과했고, 배포 후에는 22개가 모두 통과했습니다.
`scheduled_steps`를 01:55:45Z, 01:56:50Z, 01:57:56Z에 조회했을 때, 발송과 무관하게 실행되는 6개 단계는 두 번째 조회부터 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다. `SEND_ENABLED=true`일 때만 실행되는 `stale_recovery`, `wake`, `webhook_delivery`의 마지막 성공은 앞의 실발송 테스트 중인 00:43Z입니다.
같은 날 03:27Z에는 요청에 따라 PR #162(#62 보안 회귀 테스트)와 #163(다른 작업 공간의 연결 해제 요청에 `404 connection_not_found`)을 포함한 `main` 커밋 `e924c09`의 Worker를 버전 `8eaeb7b0-d3ba-4af9-babb-825c098877ef`로 배포했고, 03:27:51Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `cd170b5c-6af0-4bb8-995f-3b2874452567`였습니다.
`c922e91` 이후 실행 코드는 `src/app/settings.ts`의 연결 해제만 바뀌었고 나머지는 테스트와 문서이므로 마이그레이션은 없었으며, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
22개 항목 점검은 모두 통과했지만 정적 파일이 바뀌지 않아 배포 전후를 구별하지 못합니다. 운영 DB는 조회하지 않았고, 분석 API의 `workersInvocationsAdaptive`에서 배포 후 03:27Z~03:30Z의 cron을 포함한 새 버전 호출이 모두 `success`였고 오류는 0건이었습니다.
같은 날 05:08Z에는 요청에 따라 PR #170(#165: 인증 메일 요청의 IP별 시간당 10회·프로젝트 전체 시간당 15회 제한)을 포함한 `main` 커밋 `2fa939c`의 Worker를 버전 `ca5c276d-2e3e-44fd-8b9e-3749e1c82d9b`로 배포했고, 05:08:18Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `8eaeb7b0-d3ba-4af9-babb-825c098877ef`였습니다.
`e924c09` 이후 실행 코드는 `src/app/auth-rate-limit.ts`와 `src/cloudflare/auth-limiter.ts`만 바뀌었고, 두 제한은 기존 `AuthLimiter` Durable Object의 새 이름(`mail-ip:`, `mail:`)을 쓰므로 Wrangler 설정과 마이그레이션은 바뀌지 않았습니다. `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
배포 후 05:08:47Z~05:09:06Z에 존재하지 않는 서로 다른 주소(`example.com`) 11개로 `POST /api/auth/recover`를 요청마다 새 연결로 보내자 처음 10번은 `200 recovery_requested`, 11번째는 `429 auth_rate_limited`였습니다. 이 확인은 그 시간 창의 프로젝트 전체 한도 15회 가운데 10회를 썼습니다.
22개 항목 점검은 모두 통과했지만 정적 파일이 바뀌지 않아 배포 전후를 구별하지 못합니다. 운영 DB는 조회하지 않았고, 분석 API에서 배포 후 05:08Z~05:11Z의 cron을 포함한 새 버전 호출이 모두 `success`였고 오류는 0건이었습니다.
같은 날 제가 PR #172(#164: Supabase 비밀 키와 사용자 IP 전달)의 `main` 커밋 `8ffc2c5`를 배포했고, 이전 secret을 삭제하면서 생긴 버전 `7070d24a-795f-406b-b213-ec553e06b80d`가 13:26:48Z부터 활성화됐습니다. 자세한 확인 내용은 [#164의 완료 기록](https://github.com/AndrewDongminYoo/auto-chatter/issues/164)에 있습니다.
2026-10-11에는 "마이그레이션 진행하고 배포해주세요" 요청에 따라 PR #174(#166: 게시물 조회·작업 공간 내보내기·OAuth 시작의 사용자별 제한)와 PR #175(#173: 만료된 OAuth state 정리, migration 038)를 포함한 `main` 커밋 `13577c1`을 적용했습니다.
적용 전 조회(06:02Z)에서 운영 DB는 037까지 적용된 상태였고(`delete_expired_oauth_states` 없음, public 테이블 44개), OAuth state 6행이 모두 만료 상태였으며, 연결 1개(수신 켜짐·발송 꺼짐)·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-11-migration-038/public-pre-038.dump`(275,589바이트, SHA-256 `245e3994714369cdb7bd5caaa29316b286a2ae48904099d5669f94cc6b714c6b`)에 저장했고, 목록 읽기에서 데이터 테이블 44개를 확인했습니다.
관리자 연결은 앞과 같은 Session pooler를 TLS `verify-full`로 사용했고, 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE 129건은 모두 이미 있는 객체를 건너뛴다는 알림이었습니다.
적용 후 `public.delete_expired_oauth_states()`는 소유자 `postgres`, `SECURITY DEFINER`, `search_path=public, pg_temp`였고, 실행 권한은 `auto_chatter_server`에만 있었습니다(`anon`, `authenticated`, `service_role`, PUBLIC은 없음). 서버 역할의 테이블 DELETE·TRUNCATE 권한과 `anon`·`authenticated`의 public 테이블 권한은 계속 0개였습니다.
이어서 Worker를 버전 `3880574d-1b20-44f0-a4c6-05e871900116`로 배포했고, 06:07:44Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `7070d24a-795f-406b-b213-ec553e06b80d`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다. 새 제한은 기존 `AuthLimiter` Durable Object의 새 이름을 쓰므로 Wrangler 설정은 바뀌지 않았습니다.
정적 파일 8개의 해시와 공개 경로·세션 없는 API 거부·다른 출처 요청 거부·웹후크 거부를 확인하는 18개 항목의 점검은, 배포 전에는 바뀐 `app.js`의 해시만 달라 17개가 통과했고 배포 후에는 18개가 모두 통과했습니다. Python `urllib`처럼 `Accept` 헤더 없이 요청하면 Cloudflare가 `/app/`에 Web Analytics 스크립트를 넣어 해시가 달라지므로, 점검은 `Accept: */*`를 보냅니다.
`scheduled_steps`를 06:08:43Z, 06:09:48Z, 06:10:53Z에 조회했을 때 새 단계 `oauth_state_cleanup`을 포함해 발송과 무관하게 실행되는 7개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다. 첫 조회에서 이미 OAuth state가 0행이 되어 만료된 6행이 지워진 것을 확인했습니다.
같은 날 07:58Z에는 "039 마이그레이션 진행하고 배포해주세요" 요청에 따라 PR #177(#16: Meta가 토큰을 거부한 연결의 재연결 필요 표시, migration 039)을 포함한 `main` 커밋 `ec6841e`을 적용했습니다.
적용 전 조회에서 운영 DB는 038까지 적용된 상태였고(`reauth_*` 열 없음, public 테이블 44개), 연결 1개(수신 켜짐·발송 꺼짐)·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-11-migration-039/public-pre-039.dump`(276,200바이트, SHA-256 `a4d78d27512fd69dd5218a24fceab25b2beb1a5fe46ee9ef3f212c643e415007`)에 저장했고, 목록 읽기에서 데이터 테이블 44개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류는 없었으며, NOTICE 129건은 038 적용 때와 같은 건너뛰기 알림이었습니다.
적용 후 `instagram_connections`에 `reauth_required_at`·`reauth_token_obtained_at`(timestamptz)과 `reauth_reason`(text)이 NULL 허용으로 추가됐고, `instagram_connections_reauth_reason`·`instagram_connections_reauth_marker` CHECK가 생겼습니다. `auto_chatter_server`는 새 열을 SELECT·UPDATE할 수 있고, 서버 역할의 테이블 DELETE·TRUNCATE 권한과 `anon`·`authenticated`의 public 테이블 권한은 계속 0개였습니다. 표시가 남은 연결은 0개였습니다.
이어서 Worker를 버전 `20d5078d-0105-4b8d-8f17-d8ef63c8a284`로 배포했고, 07:59:31Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `3880574d-1b20-44f0-a4c6-05e871900116`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
18개 항목 점검은 배포 전에는 바뀐 `app.js`의 해시만 달라 17개가 통과했고, 배포 후에는 18개가 모두 통과했습니다.
`scheduled_steps`를 08:01:32Z, 08:02:38Z, 08:03:43Z에 조회했을 때 발송과 무관하게 실행되는 7개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
`token_refresh`는 갱신할 토큰이 있을 때만 새 열을 쓰므로, 이 성공은 새 열을 쓰는 경로를 보여 주지 않습니다. 대신 `GET /api/connections`의 조회문을 관리자 연결의 읽기 전용 트랜잭션에서 실행해 연결 1개가 표시 없이(`credential_status=valid`) 반환되는 것을 확인했습니다. 관리자 역할은 서버 역할의 구성원이 아니므로 서버 역할로는 실행하지 않았습니다.
로그인한 화면의 "재연결 필요" 배지와 Meta가 실제로 토큰을 거부했을 때의 기록은 운영에서 확인하지 않았습니다.
같은 날 12:48Z에는 "040 마이그레이션 진행하고 배포해주세요" 요청에 따라 PR #180(#16: Meta 권한 해제 콜백, migration 040)을 포함한 `main` 커밋 `094e182`를 적용했습니다.
적용 전 조회에서 운영 DB는 039까지 적용된 상태였고(`instagram_user_id`·`deauthorized_at` 열 없음, public 테이블 44개), 연결 1개(수신 켜짐·발송 꺼짐·토큰 있음)·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-11-migration-040/public-pre-040.dump`(276,716바이트, SHA-256 `30efd7db5305e1723f567716f3009ea2a3842824bb4c9e47fe0f99ef7f82966c`)에 저장했고, 목록 읽기에서 데이터 테이블 44개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류는 없었으며, NOTICE 132건은 모두 건너뛰기 알림이었습니다(039의 세 열을 다시 실행한 3건이 늘었습니다).
적용 후 `instagram_connections`에 `instagram_user_id`(text)와 `deauthorized_at`(timestamptz)이 NULL 허용으로 추가됐고, `auto_chatter_server`는 두 열을 SELECT·UPDATE할 수 있습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한과 `anon`·`authenticated`의 public 테이블 권한은 계속 0개였습니다. 기존 연결은 `instagram_user_id`가 비어 있어 재연결하기 전까지 `account_id`로만 일치합니다. `GET /api/connections`의 조회문을 관리자 연결의 읽기 전용 트랜잭션에서 실행해 연결 1개가 `deauthorized_at` 없이 반환되는 것을 확인했습니다.
이어서 Worker를 버전 `f1f3e9b5-9480-4346-a8a3-e76db680d293`로 배포했고, 12:50:42Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `20d5078d-0105-4b8d-8f17-d8ef63c8a284`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다. 콜백이 쓰는 `INSTAGRAM_OAUTH_APP_SECRET`은 secret 이름 목록에서 확인했습니다.
18개 항목 점검은 배포 전에는 바뀐 `app.js`의 해시만 달라 17개가 통과했고, 배포 후에는 18개가 모두 통과했습니다. 배포 후 `/instagram/deauthorize`는 `GET`에 405, 본문 없는 `POST`와 위조한 서명의 `POST`에 400을 응답했습니다.
`scheduled_steps`를 12:52:33Z, 12:53:38Z, 12:54:44Z에 조회했을 때 발송과 무관하게 실행되는 7개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다. 같은 조회에서 연결은 수신 켜짐·토큰 있음·`deauthorized_at` 없음으로 그대로였습니다.
서명이 맞는 콜백의 처리, 화면의 "Instagram에서 권한 해제됨" 배지, Meta가 실제로 보내는 ID는 운영에서 확인하지 않았습니다. Meta 앱 대시보드에 Deauthorize callback URL을 등록하는 일은 제가 따로 진행합니다([권한 해제 콜백](../specs/2026-09-28-instagram-token-refresh.md#권한-해제-콜백-16)).
제가 Business login settings의 Deauthorize callback URL에 `https://auto-chat.donminzzi.kr/instagram/deauthorize`를 등록했고, 15:10Z에 저장을 마쳤습니다. 등록 직전에 같은 주소는 `GET`에 405, 본문 없는 `POST`에 400을 응답했습니다. 같은 화면의 데이터 삭제 요청 URL은 비어 있습니다. 앱 검수를 제출하기 전에 이 칸을 채워야 하지만, `/data-deletion`은 안내 페이지일 뿐 Meta의 데이터 삭제 콜백이 아니므로 아직 등록하지 않았습니다.
2026-10-12 03:12Z에는 "041 마이그레이션 진행하고 배포해주세요" 요청에 따라 PR #183(#179: 웹후크 구독 유실 주기 검사, migration 041)을 포함한 `main` 커밋 `f9c4c9c`를 적용했습니다.
적용 전 조회에서 운영 DB는 040까지 적용된 상태였고(`subscription_*` 열 없음, public 테이블 44개), 연결 1개(수신 켜짐·발송 꺼짐·만료 전 토큰 있음·재연결 필요 표시 없음)·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-12-migration-041/public-pre-041.dump`(276,828바이트, SHA-256 `8902c4131d38c4c8fedd57e8d89c7c4d2c6be50febede02ce1c6b82c070ea1c8`)에 저장했고, 목록 읽기에서 데이터 테이블 44개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE 134건은 모두 건너뛰기 알림이었습니다(040의 두 열을 다시 실행한 2건이 늘었습니다).
적용 후 `instagram_connections`에 `subscription_check_attempted_at`·`subscription_checked_at`·`subscription_missing_at`·`subscription_token_obtained_at`(모두 timestamptz)이 NULL 허용으로 추가됐고, `auto_chatter_server`는 네 열을 SELECT·UPDATE할 수 있습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한과 `anon`·`authenticated`의 public 테이블 권한은 계속 0개였습니다. `GET /api/connections`의 조회문을 관리자 연결의 읽기 전용 트랜잭션에서 실행해 연결 1개가 구독 기록 없이 반환되는 것을 확인했습니다.
이어서 Worker를 버전 `0370bb92-b6e6-453b-82de-7cef131e3c1f`로 배포했고, 03:14:21Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `f1f3e9b5-9480-4346-a8a3-e76db680d293`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`, `META_GRAPH_VERSION=v26.0`을 유지했습니다.
18개 항목 점검은 배포 전에는 바뀐 `app.js`의 해시만 달라 17개가 통과했고, 배포 후에는 18개가 모두 통과했습니다.
`scheduled_steps`를 03:16:00Z, 03:17:06Z, 03:18:11Z에 조회했을 때 새 단계 `subscription_check`를 포함해 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
배포 직후 03:14:25Z의 cron이 운영 연결 1개의 구독을 Meta에서 확인했고, 결과는 구독이 있음(`subscription_checked_at` 03:14:26Z, `subscription_missing_at` 없음, 기록이 현재 토큰과 일치)이었습니다. 이후 두 번의 실행은 6시간 간격에 따라 같은 연결을 다시 확인하지 않았습니다.
이어서 제가 로그인한 계정 화면에서 "Meta 상태 확인"을 실행했고, 화면에는 저장된 기록("Meta가 필수 웹후크 구독 필드를 반환했습니다. 마지막 확인: 2026. 10. 12. 오후 12:37:04.")과 이번 확인 결과가 함께 표시됐습니다. 03:37:33Z의 조회에서 `subscription_check_attempted_at`은 03:37:04.19Z, `subscription_checked_at`은 03:37:04.68Z로 갱신됐고, 유실 기록은 없었으며 기록은 현재 토큰과 일치했습니다. 수동 확인도 시도 시각을 갱신하므로, cron의 다음 확인은 그로부터 6시간 뒤로 미뤄집니다.
구독이 실제로 유실된 경우의 기록과 화면의 "웹후크 구독 유실" 배지는 실제 구독을 해제해야 하므로 운영에서 확인하지 않았습니다.
2026-10-12 08:14Z에는 "042·043 마이그레이션 진행하고 배포해주세요" 요청에 따라 `main` 커밋 `fb2a621`을 적용했습니다. 이 커밋에는 PR #187(#184: 발송 전 계정 확인이 `refresh_rejected` 표시를 지우지 않음), PR #188(#60 일부: 계정별 비공개 답장 시간당 한도와 cron 깨우기 순환, migration 042), PR #190(#167 일부: 작업 공간을 돌아가는 웹후크 전달 순서, migration 043)이 들어 있습니다.
적용 전 조회에서 운영 DB는 041까지 적용된 상태였고(`provider_called_at`·`send_woken_at` 열과 두 새 인덱스 없음, public 테이블 44개), 연결 1개(수신 켜짐·발송 꺼짐)·비공개 답장 4행·외부 전송 0행·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-12-migration-042-043/public-pre-042-043.dump`(277,330바이트, SHA-256 `d32ef71eab2d44fbc5489764e0e427c875d6dce9395c9e732790d552e36adc70`)에 저장했고, 목록 읽기에서 데이터 테이블 44개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행해 042와 043을 함께 적용했습니다. 로그는 `COMMIT`으로 끝났고 오류는 없었으며, NOTICE 138건은 모두 건너뛰기 알림이었습니다(041의 네 열을 다시 실행한 4건이 늘었습니다).
적용 후 `private_reply_outbox.provider_called_at`과 `instagram_connections.send_woken_at`(모두 timestamptz)이 NULL 허용으로 추가됐고, `auto_chatter_server`는 두 열을 SELECT·UPDATE할 수 있습니다. 인덱스 `private_reply_outbox_provider_called_idx`와 `webhook_deliveries_workspace_attempt_idx`는 유효(`indisvalid`) 상태입니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한과 `anon`·`authenticated`의 public 테이블 권한은 계속 0개였습니다. 관리자 연결의 읽기 전용 트랜잭션에서 cron 깨우기의 순서·한도 조건과 웹후크 claim의 정렬 조회를 실행해, 연결 1개가 한도 여유 있음·`send_woken_at` 없음으로 반환되고 기한이 된 웹후크 전달은 없음을 확인했습니다.
이어서 Worker를 버전 `d62e2d49-7fee-4029-b7c7-28217b76cc5d`로 배포했고, 08:18:05Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `0370bb92-b6e6-453b-82de-7cef131e3c1f`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
이번 커밋은 `public/`을 바꾸지 않았으므로 18개 항목 점검은 배포 전과 배포 후 모두 18개가 통과했습니다.
`scheduled_steps`를 08:19:51Z, 08:20:51Z, 08:21:52Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
발송이 꺼져 있어 `wake`·`webhook_delivery`·`stale_recovery` 단계는 실행되지 않으므로, 시간당 한도의 셈, cron 깨우기의 `send_woken_at` 기록, 작업 공간 순환 전달, #184의 표시 유지는 운영에서 실행되지 않았습니다.
2026-10-12 10:47Z에는 "044 마이그레이션 진행하고 배포해주세요" 요청에 따라 `main` 커밋 `868d737`을 적용했습니다. 이 커밋에는 PR #192(#189: 데이터 삭제 뒤에도 비공개 답장 예산의 최근 호출 수를 연결 행에 이월, migration 044)와 PR #193(#167: 로그인한 API 쓰기와 받은 편지함 목록의 기본 요청 한도, 마이그레이션 없음)이 들어 있습니다.
적용 전 조회에서 운영 DB는 043까지 적용된 상태였고(`private_reply_carried_*` 열과 `carry_deleted_private_reply_calls` 함수·트리거 없음, public 테이블 44개), 연결 1개(수신 켜짐·발송 꺼짐)·비공개 답장 4행(호출 기록 0행)·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-12-migration-044/public-pre-044.dump`(278,256바이트, SHA-256 `42981b4adcee166f0e93a35c8db9c776a60f84f94a48bce218d4ee37f7043a0b`)에 저장했고, 목록 읽기에서 데이터 테이블 44개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE 143건은 모두 건너뛰기 알림이었습니다(042·043을 다시 실행한 4건과, 처음 적용한 044의 없는 트리거를 지우는 1건이 늘었습니다).
적용 후 `instagram_connections`에 `private_reply_carried_calls`(integer, NOT NULL, 기본값 0, CHECK `>= 0`)와 `private_reply_carried_until`(timestamptz, NULL 허용)이 추가됐고, `auto_chatter_server`는 두 열을 SELECT·UPDATE할 수 있습니다. 트리거 함수 `carry_deleted_private_reply_calls`는 SECURITY INVOKER에 `search_path=public, pg_temp`로 고정됐고, 같은 이름의 문장 단위 `AFTER DELETE` 트리거가 `private_reply_outbox`에서 활성 상태입니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한과 `anon`·`authenticated`의 public 테이블 권한은 계속 0개였습니다. 관리자 연결의 읽기 전용 트랜잭션에서 새 예산 조건을 실행해, 연결 1개가 이월 0·한도 여유 있음으로 반환되는 것을 확인했습니다.
이어서 Worker를 버전 `294292f3-aa59-40a9-8f45-6a2c45148016`로 배포했고, 10:52:38Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `d62e2d49-7fee-4029-b7c7-28217b76cc5d`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다. 새 요청 한도는 기존 `AUTH_LIMITER` Durable Object 바인딩을 쓰므로 `wrangler.json`은 바뀌지 않았습니다.
18개 항목 점검은 배포 전에는 바뀐 `app.js`와 `inbox.js`의 해시만 달라 16개가 통과했고, 배포 직후의 첫 점검에서는 `app.js`의 해시만 달라 17개가 통과했습니다. 10:59:30Z에 다시 받은 `app.js`는 로컬 파일과 해시가 같았고(`cf-cache-status: MISS`, `cache-control: no-store`), 11:02Z에 끝난 재점검에서는 18개가 모두 통과했습니다.
`scheduled_steps`를 10:57:17Z, 10:58:18Z, 10:59:18Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
적용 뒤 데이터 삭제를 실행하지 않았으므로 이월 트리거는 실행되지 않았고, 로그인한 세션으로 요청하지 않았으므로 새 요청 한도의 `429`와 한도 장치가 응답하지 않을 때의 동작도 운영에서 확인하지 않았습니다.
2026-10-12 14:07Z에는 "045 마이그레이션 진행하고 배포해주세요" 요청에 따라 `main` 커밋 `0ce8aa1`을 적용했습니다. 이 커밋에는 PR #195(#52 1단계: 요금제 권한과 멤버 자리·연결 한도, migration 045)와 PR #197(#62 3차 점검: 테스트와 점검 기록만)이 들어 있습니다.
적용 전 조회에서 운영 DB는 044까지 적용된 상태였고(`workspaces`의 열은 `id`, `time_zone`뿐이고 `workspaces_plan` 제약 없음, public 테이블 44개), 작업 공간 3개·제거되지 않은 멤버 2명·열린 초대 0개·연결된 계정 1개·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다. `auto_chatter_server`는 `workspaces`에 테이블 단위 SELECT·INSERT·UPDATE를 가지고 있었습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-12-migration-045/public-pre-045.dump`(280,578바이트, SHA-256 `469372874d65149758a79ab4c732f0626b8d749fc9a66c2ba995dd9e1a9228a8`)에 저장했고, 목록 읽기에서 데이터 테이블 44개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE 144건은 모두 건너뛰기 알림이었습니다(044의 두 열을 다시 실행한 2건이 늘고, 이번에는 트리거가 있으므로 044의 트리거 삭제 알림 1건이 줄었습니다).
적용 후 `workspaces.plan`(text, NOT NULL, 기본값 `free`)과 `workspaces_plan` CHECK(`free`, `essential`, `pro`, `business`, `advanced`)가 생겼고, 기존 작업 공간 3개는 모두 `advanced`였습니다. `auto_chatter_server`의 `workspaces` 권한은 SELECT와 열 단위 INSERT(`id`, `time_zone`), UPDATE(`time_zone`)로 좁혀졌습니다. 그래서 `plan`의 INSERT·UPDATE 권한은 없고, 행 잠금에 필요한 UPDATE 권한은 `time_zone` 하나로 남습니다. 이 프로젝트에는 `automations_app` 역할이 없습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한과 `anon`·`authenticated`의 public 테이블 권한은 계속 0개였습니다. 관리자 연결의 읽기 전용 트랜잭션에서 사용량 조회를 실행해, 세 작업 공간의 멤버·열린 초대·연결 수(1·0·0, 0·0·0, 1·0·1)가 `advanced` 한도(10, 10) 안인 것을 확인했습니다.
이어서 Worker를 버전 `f8271e30-ad3c-40bd-8195-754a6c3fed77`로 배포했고, 14:11:37Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `294292f3-aa59-40a9-8f45-6a2c45148016`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
18개 항목 점검은 배포 전에는 바뀐 `index.html`과 `app.js`의 해시만 달라 16개가 통과했습니다. 배포 직후의 반영 지연을 피해 2분 뒤 14:13:50Z에 시작한 점검에서는 18개가 모두 통과했고, 새 파일 `plan-labels.js`도 200으로 응답하며 로컬 파일과 해시가 같았습니다.
`scheduled_steps`를 14:15:59Z, 14:16:59Z, 14:17:59Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
로그인한 세션으로 요청하지 않았으므로, 화면의 요금제·사용량 표시와 `seat_limit_reached`·`connection_limit_reached` 거절은 운영에서 확인하지 않았습니다.
이후 제가 로그인한 설정 화면의 스크린샷을 보냈고, 화면에는 "요금제: 어드밴스드 · 멤버 1/10명(대기 중인 초대 포함) · Instagram 계정 1/10개"가 표시됐습니다. 이 값은 사후 확인의 사용량 조회(멤버 1, 열린 초대 0, 연결 1)와 같습니다. 한도 초과 거절은 여전히 운영에서 확인하지 않았습니다.
2026-10-12 15:59Z에는 "머지되면 배포까지 진행해주세요" 요청에 따라 PR #200(#199 관련: `/app/*`의 `Cache-Control`을 `no-store`에서 `no-cache`로 바꾸고 로고를 192×192, 20,369바이트로 줄임)을 포함한 `main` 커밋 `6987580`을 배포했습니다. DB 변경은 없어 마이그레이션을 실행하지 않았습니다.
배포 전 활성 버전은 `f8271e30-ad3c-40bd-8195-754a6c3fed77`였고, 그때 `/app/`은 `Cache-Control: no-store`, 로고는 950,745바이트였습니다. 18개 항목 점검은 바뀐 로고의 해시만 달라 17개가 통과했습니다.
Worker를 버전 `bd9ed6d9-daea-4d84-a47a-226ebfdafdbd`로 배포했고, 15:59:30Z부터 100% 활성 상태임을 조회했습니다. `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
배포 후 2분을 기다려 16:01:43Z에 시작한 점검에서는 18개가 모두 통과했습니다. 같은 점검에서 `/app/`, `/app/app.js`, `/app/styles.css`는 `Cache-Control: no-cache`와 ETag를 보냈고, `app.js`를 받은 ETag로 다시 요청하면 본문 없는 `304`가 돌아왔으며, 로고는 20,369바이트(0.89초)였습니다. 이때 `/cdn-cgi/trace`는 `colo=CDG`였습니다([#199](https://github.com/AndrewDongminYoo/auto-chatter/issues/199)).
`scheduled_steps`를 16:02:20Z, 16:03:20Z, 16:04:21Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
브라우저가 실제로 파일을 보관했다가 다시 쓰는지는 제 브라우저에서 확인하지 않았습니다.
2026-10-16의 공개 URL 재측정과 남은 판단 한계는 [#199 네트워크 측정 기록](2026-10-16-network-routing-measurements.md)에 있습니다.

2026-10-17 10:29Z에는 "운영 적용과 배포 진행해주세요" 요청에 따라 `main` 커밋 `335968b`를 적용했습니다. 이 커밋에는 마지막 배포 커밋 `6987580` 뒤에 병합된 PR #201~#218의 18개가 들어 있으며, 그중 DB를 바꾸는 PR은 #208(046), #209(047), #210(048), #211(049), #212(050), #213(051), #214(052), #215(053), #218(054)입니다.
적용 전 조회에서 운영 DB는 PostgreSQL 17.6이며 045까지 적용된 상태였습니다. 046~054가 만드는 열·테이블·인덱스는 하나도 없었고, public 테이블은 44개였습니다. 작업 공간 3개, 연결된 계정 1개, 세그먼트 0개, 수동 답장 0개, 발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
관리자 연결 보조 스크립트는 scratchpad에 다시 만들었고, 앞과 같은 Session pooler를 TLS `verify-full`(Git에서 제외된 `deploy/secrets/supabase-ca.crt`)로 사용했습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-17-migration-046-054/public-pre-046-054.dump`(281,259바이트, SHA-256 `6f5c38e4e314ce69a167c5db14e727937c13f70ee1dab45da34fe84e97392b06`)에 저장했고, 목록 읽기에서 데이터 테이블 44개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 153건이었습니다.
적용 후 046~054의 확인 지점이 모두 생겼고 public 테이블은 `workspace_reply_templates`가 더해져 45개가 됐습니다. `instagram_contact_segments.version`은 NOT NULL에 기본값 1이며 `contact_segment_version` CHECK가 생겼습니다. `auto_chatter_server`의 `workspace_reply_templates` 권한은 SELECT·INSERT·UPDATE였습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
이어서 Worker를 버전 `6697d52f-e9ec-42bd-b9ac-f9c48309aa35`로 배포했고, 10:32:28Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `bd9ed6d9-daea-4d84-a47a-226ebfdafdbd`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다. `wrangler.json`과 `public/_headers`는 바뀌지 않았습니다.
공개 점검은 공개 페이지 3개, `/app/`, `/app/`으로 받은 `index.html`과 `/app/`의 스크립트·스타일 13개의 해시, 로그인하지 않은 API 3개의 401, 서명 없는 웹훅의 403으로 이루어진 21개 항목입니다. 배포 전에는 바뀐 파일 4개(`index.html`, `app.js`, `inbox.js`, `styles.css`)의 해시가 다르고 새 파일 5개(`contact-csv-preview.js`, `flow-run-reports.js`, `handoff-reports.js`, `manual-reply-reports.js`, `reply-templates.js`)가 404여서 12개가 통과했습니다. 배포 2분 뒤 10:34:59Z의 점검에서는 21개가 모두 통과했습니다.
`scheduled_steps`를 10:34:59Z, 10:36:25Z, 10:38:00Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
같은 세 번의 조회에서 `stale_recovery`, `wake`, `webhook_delivery`는 발송이 꺼져 있어 실행되지 않았고, 마지막 성공 시각은 배포 전인 00:43:49Z 그대로였습니다. 그래서 049가 예약 답장을 걸러 내도록 바꾼 claim·wake 질의는 운영에서 아직 실행되지 않았으며, 발송을 켜는 첫 실행에서 확인해야 합니다.
로그인한 세션으로 요청하지 않았으므로 이번에 배포한 세그먼트 수정·답장 템플릿·예약 답장·리포트·CSV 사전 검사와 적용 화면과 API는 운영에서 실행하지 않았습니다.

2026-10-17 13:07Z에는 "운영 적용 배포해주세요" 요청에 따라 `main` 커밋 `098c513`을 적용했습니다. 이 커밋에는 PR #219(앞 기록, 문서만)와 PR #220(#26 일부: 작업 공간 시간대 기준 달력 활동 기간, migration 055)이 들어 있습니다.
적용 전 조회에서 운영 DB는 054까지 적용된 상태였고(`instagram_contact_segments.version` 있음, `last_comment_period` 열과 `contact_segment_calendar_period` 제약 없음, public 테이블 45개), 작업 공간 3개·세그먼트 0개·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-17-migration-055/public-pre-055.dump`(289,152바이트, SHA-256 `8b6ef019db821f18098b24d11073d1b7f5b731228545026b28f578b8f303e71e`)에 저장했고, 목록 읽기에서 데이터 테이블 45개를 확인했습니다.
앞과 같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 162건이었습니다.
적용 후 `last_comment_period`(text, nullable)와 `contact_segment_calendar_period` CHECK(네 기간 값만 허용하고 고정 기간·최근 일수와 함께 쓰지 못함)가 생겼습니다. `auto_chatter_server`는 이 열에 SELECT·INSERT·UPDATE를 가졌고, `anon`·`authenticated`의 열 권한은 없었습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, API 역할의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
이어서 Worker를 버전 `bc04b8bf-f2f0-45e0-b126-523c42b7f555`로 배포했고, 13:08:55Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `6697d52f-e9ec-42bd-b9ac-f9c48309aa35`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
21개 항목의 공개 점검은 배포 전에는 바뀐 `index.html`과 `app.js`의 해시만 달라 19개가 통과했고, 배포 2분 뒤 13:11:11Z의 점검에서는 21개가 모두 통과했습니다.
`scheduled_steps`를 13:11:11Z, 13:12:29Z, 13:13:43Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다. `stale_recovery`, `wake`, `webhook_delivery`는 발송이 꺼져 있어 이번에도 실행되지 않았습니다.
로그인한 세션으로 요청하지 않았으므로 달력 활동 기간의 화면과 API는 운영에서 실행하지 않았습니다.

2026-10-17 15:01Z에는 "운영 적용 및 배포 진행해주세요" 요청에 따라 `main` 커밋 `8fdb6fe`를 적용했습니다. 이 커밋에는 PR #221(앞 기록, 문서만)과 PR #222(#26 일부: 다중 태그 조건, migration 056)가 들어 있습니다.
적용 전 조회에서 운영 DB는 055까지 적용된 상태였고(`last_comment_period` 있음, `tags`·`tag_mode` 열과 `contact_segment_multi_tag` 제약 없음, `contact_segment_condition_operator`는 `tag`만 태그 조건으로 인정, public 테이블 45개), 작업 공간 3개·세그먼트 0개·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-18-migration-056/public-pre-056.dump`(289,501바이트, SHA-256 `0790736e00a90e9433af0f93ec4e2e96968d7b3b35e6c41fa16b324166998e44`)에 저장했고, 목록 읽기에서 데이터 테이블 45개를 확인했습니다. 디렉터리 이름의 날짜는 작업한 현지 날짜이며, UTC로는 2026-10-17입니다.
앞과 같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 163건이었습니다.
적용 후 `tags`(text 배열)와 `tag_mode`(text) 열, 태그 2~5개·각 1~40자·NULL 요소 금지·`tag`와 함께 쓰지 못함을 검사하는 `contact_segment_multi_tag` CHECK가 생겼고, `contact_segment_condition_operator`는 `tag`나 `tags`를 태그 조건으로 인정하도록 바뀌었습니다. `auto_chatter_server`는 두 열에 SELECT·INSERT·UPDATE를 가졌습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
배포 전 메인 체크아웃의 `node_modules`가 없어 `wrangler`를 찾지 못했으므로 `corepack pnpm install --frozen-lockfile`로 다시 설치했고, 작업 트리는 그대로 깨끗했습니다.
이어서 Worker를 버전 `49f4fae8-c3e7-4031-b24c-afb7cd254f4d`로 배포했고, 15:02:30Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `bc04b8bf-f2f0-45e0-b126-523c42b7f555`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
21개 항목의 공개 점검은 배포 전에는 바뀐 `index.html`과 `app.js`의 해시만 달라 19개가 통과했고, 배포 2분 뒤 15:04:54Z의 점검에서는 21개가 모두 통과했습니다.
`scheduled_steps`를 15:04:55Z, 15:06:28Z, 15:07:52Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다. `stale_recovery`, `wake`, `webhook_delivery`는 발송이 꺼져 있어 이번에도 실행되지 않았습니다.
로그인한 세션으로 요청하지 않았으므로 다중 태그 조건의 화면과 API는 운영에서 실행하지 않았습니다.

2026-10-17 23:27Z에는 "운영 배포 적용하고" 요청에 따라 `main` 커밋 `baca76f`를 적용했습니다. 이 커밋에는 PR #224(#26 일부: 다중 필드 조건, migration 057, 이미 적용한 056의 OR 결합 제약 재생성 가드)와 PR #223(앞 기록, 문서만)이 들어 있습니다.
적용 전 조회에서 운영 DB는 056까지 적용된 상태였고(`tags` 있음, `field_conditions`·`field_mode` 열과 `contact_segment_multi_field` 제약 없음, `contact_segment_condition_operator`는 필드 조건으로 `field_id`만 인정, public 테이블 45개), 작업 공간 3개·세그먼트 0개·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-18-migration-057/public-pre-057.dump`(290,333바이트, SHA-256 `0ecf518e6cbaa7ec53e360d5c54eee70da7f0d1aa31fcea2ad6ff2fec7bfa6d5`)에 저장했고, 목록 읽기에서 데이터 테이블 45개를 확인했습니다. 디렉터리 이름의 날짜는 작업한 현지 날짜이며, UTC로는 2026-10-17입니다.
앞과 같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 165건이었습니다. 실행기가 056을 057보다 먼저 다시 적용했고, 그때는 아직 057의 규칙이 없어 056은 같은 OR 결합 규칙을 다시 만들었습니다.
적용 후 `field_conditions`(jsonb)와 `field_mode`(text) 열, 필드 조건 2~3개의 형식·순서·연산자별 값 형식을 검사하는 `contact_segment_multi_field` CHECK가 생겼고, `contact_segment_condition_operator`는 태그 조건으로 `tag`나 `tags`, 필드 조건으로 `field_id`나 `field_conditions`를 인정하도록 바뀌었습니다. `auto_chatter_server`는 두 열에 SELECT·INSERT·UPDATE를 가졌습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
배포 전 `main`의 `baca76f`와 `bf21488` CI가 통과한 것을 확인했습니다.
이어서 Worker를 버전 `73e9b1e6-1cb4-457f-aa8f-ebc31345285b`로 배포했고, 23:30:09Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `49f4fae8-c3e7-4031-b24c-afb7cd254f4d`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
21개 항목의 공개 점검은 배포 전에는 바뀐 `index.html`과 `app.js`의 해시만 달라 19개가 통과했고, 배포 뒤 23:33:53Z의 점검에서는 21개가 모두 통과했습니다.
`scheduled_steps`를 23:33:53Z, 23:35:15Z, 23:36:36Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다. `stale_recovery`, `wake`, `webhook_delivery`는 발송이 꺼져 있어 이번에도 실행되지 않았습니다.
로그인한 세션으로 요청하지 않았으므로 다중 필드 조건의 화면과 API는 운영에서 실행하지 않았습니다.

2026-10-18 11:36Z에는 "운영 DB에 적용하고 배포해주세요" 요청에 따라 `main` 커밋 `3bd679f`를 적용했습니다. 이 커밋에는 PR #226(세그먼트 CSV 내보내기, 마이그레이션 없음), PR #227(DM 동의 조건, migration 058), PR #228(DM 활동 조건, migration 059), PR #230(중첩 조건 그룹, migration 060), PR #231(그룹 편집기, 마이그레이션 없음), PR #232(대상 스냅샷, migration 061)와 PR #225(앞 기록, 문서만)가 들어 있습니다.
적용 전 조회에서 운영 DB는 057까지 적용된 상태였고(`field_conditions` 있음, `dm_consent_purpose`·`last_dm_days`·`condition_tree` 열, `instagram_inbox_messages_latest_idx` 색인, `instagram_segment_snapshots` 테이블 없음, public 테이블 45개), 작업 공간 3개·세그먼트 0개·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다. 059가 트랜잭션 안에서 `CONCURRENTLY` 없이 만드는 색인의 대상인 `instagram_inbox_messages`는 5행(64 kB)이었습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-18-migration-061/public-pre-058-061.dump`(294,840바이트, SHA-256 `833ec068b0136e9bbb6b4b71d76c71aeabc56d4022e26c33e29eaf49aa28d776`)에 저장했고, 목록 읽기에서 데이터 테이블 45개를 확인했습니다.
앞과 같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 173건이었습니다.
적용 후 public 테이블은 47개가 되었습니다. `instagram_contact_segments`에 `dm_consent_purpose`·`dm_consent_state`(text), `last_dm_days`(integer), `condition_tree`(jsonb) 열과 `contact_segment_dm_consent`·`contact_segment_dm_activity`·`contact_segment_condition_tree` CHECK가 생겼고, `contact_segment_condition_operator`는 그대로 남았습니다. 색인 `instagram_inbox_messages_latest_idx`(작업 공간·연결·상대·`message_at DESC`)와 고유 색인 `instagram_contact_segments_id_workspace`가 생겼습니다.
새 테이블 `instagram_segment_snapshots`와 `instagram_segment_snapshot_members`는 RLS가 켜져 있고, `auto_chatter_server`는 두 테이블에 INSERT·SELECT만 가졌습니다. `delete_connection_data`, `delete_person_data`, `delete_workspace_data`의 본문이 모두 스냅샷 대상 행을 지웁니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
배포 전 `main`의 `3bd679f`, `0e9e8bb`, `d44dc12` CI가 통과한 것을 확인했습니다.
이어서 Worker를 버전 `ff26b265-37ee-4ea0-802b-314062a227ee`로 배포했고, 11:38:07Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `73e9b1e6-1cb4-457f-aa8f-ebc31345285b`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 점검은 정적 파일이 두 개 늘어 23개 항목입니다. 배포 전에는 바뀐 `index.html`·`app.js`·`styles.css`의 해시와 새 `condition-tree-model.js`·`segment-snapshots.js`의 404로 5개가 실패했고, 배포 뒤의 점검에서는 23개가 모두 통과했습니다.
`scheduled_steps`를 11:38:52Z, 11:40:19Z, 11:41:31Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다. `stale_recovery`, `wake`, `webhook_delivery`는 발송이 꺼져 있어 이번에도 실행되지 않았습니다.
세 단계의 마지막 성공 시각은 날짜까지 다시 읽은 결과 2026-10-07 00:43:49Z이며, 그 뒤로는 실행된 적이 없습니다. Worker는 `SEND_ENABLED`가 `true`일 때만 이 세 단계를 실행합니다(`src/cloudflare/index.ts`의 `scheduled`). 처음 기록에는 시각만 출력하는 조회 결과를 보고 날짜를 2026-10-18로 잘못 적었고, 2026-10-19에 날짜를 확인해 고쳤습니다.
로그인한 세션으로 요청하지 않았으므로 DM 조건, 중첩 조건 그룹, 그룹 편집기, 세그먼트 CSV 내보내기, 대상 스냅샷의 화면과 API는 운영에서 실행하지 않았습니다.

2026-10-26 13:48Z에는 "운영 반영 진행하고" 요청에 따라 `main` 커밋 `fb0e8b2`를 적용했습니다. 이 커밋에는 앞 기록 이후의 PR #236~#244, #251, #253~#258이 들어 있으며, 그중 migration은 PR #241(운영자 식별자 연결 확인, migration 062)과 PR #242(캠페인 초안, migration 063)뿐입니다.
배포 전 활성 Worker 버전은 2026-10-19 06:53Z에 만든 `0be5a01a-bcac-4743-8b17-80972dcee4e8`이었습니다. 이 버전의 배포 기록은 이 문서에 없습니다.
적용 전 조회에서 운영 DB는 061까지 적용된 상태였고(`instagram_segment_snapshots` 있음, `instagram_contact_identity_links`·`campaign_drafts` 없음, public 테이블 47개), 작업 공간 3개·고정 대상 0개·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-26-migration-063/public-pre-062-063.dump`(307,913바이트, SHA-256 `9982f8d40a6c99322d8a95979a26e7d7321f66685b7e63f4f02ff2fc7641d8ed`)에 저장했고, 목록 읽기에서 데이터 테이블 47개를 확인했습니다.
앞과 같은 Session pooler와 TLS `verify-full`로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 188건이었습니다.
적용 후 public 테이블은 50개가 되었습니다. 새 테이블 `campaign_drafts`, `instagram_contact_identity_links`, `instagram_contact_identity_link_events`는 RLS가 켜져 있고, `auto_chatter_server`는 앞의 두 테이블에 SELECT·INSERT·UPDATE, 감사 테이블에 SELECT·INSERT만 가졌습니다.
`delete_connection_data`, `delete_person_data`, `delete_workspace_data`의 본문이 모두 식별자 연결 테이블을 다루고, `campaign_drafts`는 작업 공간 범위이므로 `delete_workspace_data`만 다룹니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
배포 전 `main`의 `fb0e8b2` CI가 통과한 것을 확인했습니다.
이어서 Worker를 버전 `4790f0f4-38c1-45e8-8c05-7c6175691a0a`로 배포했고, 13:50:50Z부터 100% 활성 상태임을 조회했습니다. `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 점검은 `campaign-drafts.js`·`contact-identity-links.js`가 늘어 23개 항목입니다(정적 파일 18개, 공개 페이지 3개, 잘못된 확인 토큰과 서명 없는 웹후크 요청의 403 2개). 배포 전에는 바뀐 `index.html`·`app.js`·`styles.css`·`contact-csv-preview.js`·`segment-snapshots.js`의 해시와 새 두 파일의 404로 7개가 실패했고, 배포 뒤 13:53:00Z의 점검에서는 23개가 모두 통과했습니다.
`scheduled_steps`를 13:53:02Z, 13:54:07Z, 13:55:12Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다. `stale_recovery`, `wake`, `webhook_delivery`의 마지막 성공은 계속 2026-10-07 00:43:49Z입니다.
배포 전 버전에서 기록된 실패도 남아 있습니다: `early_reply_reconcile`(2026-10-23 00:44:39Z), `flow_resume`(2026-10-25 18:42:26Z), `kept_reply_cleanup`(2026-10-25 23:51:22Z), `alerts`(2026-10-25 03:00:37Z)가 `unexpected_error`, `cron`이 `step_failed`(2026-10-25 23:51:24Z)였고, 모두 다음 실행에서 성공했으며 경보는 켜지지 않았습니다. 원인은 조사하지 않았습니다.
로그인한 세션으로 요청하지 않았으므로 식별자 연결 확인, 캠페인 초안과 그 미리보기의 화면과 API는 운영에서 실행하지 않았습니다.

2026-10-27 01:31Z에는 "운영 배포해주세요" 요청에 따라 `main` 커밋 `8d52245`를 배포했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #259(CI의 Node.js 26 전환), PR #260(앞 기록, 문서만), PR #261(캠페인 초안 발송 조건 미리보기 화면)이며 migration은 없습니다.
같은 요청에서 운영 DB의 public 외래 키 74개를 읽기 전용으로 조회해 새 DB에 `db/schema.sql`을 적용한 결과와 정렬 후 비교했고 차이가 없었습니다. 식별자 연결 두 테이블의 `instagram_connections` 외래 키도 있었습니다. 로컬 테스트 셋업에서 이 외래 키가 사라지는 문제는 [#262](https://github.com/AndrewDongminYoo/auto-chatter/issues/262)에 기록했습니다.
배포 전 `main`의 `8d52245` CI가 통과한 것을 확인했습니다.
Worker를 버전 `e8fa53d7-5d6f-436d-aa3b-a7809ff806f5`로 배포했고, 01:31:04Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `4790f0f4-38c1-45e8-8c05-7c6175691a0a`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
23개 항목의 공개 점검은 배포 전에는 바뀐 `index.html`·`app.js`·`campaign-drafts.js`·`styles.css`의 해시만 달라 19개가 통과했고, 배포 뒤 01:32:39Z의 점검에서는 23개가 모두 통과했습니다.
`scheduled_steps`를 01:32:40Z, 01:33:45Z, 01:34:51Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
앞 배포 버전 `4790f0f4`에서도 단계 실패가 기록됐습니다: `oauth_state_cleanup`(2026-10-26 17:29:22Z)과 `flow_resume`(18:44:52Z)이 `unexpected_error`, `cron`이 `step_failed`(18:44:57Z)였고, 모두 다음 실행에서 성공했으며 경보는 켜지지 않았습니다. 원인은 조사하지 않았습니다.
로그인한 세션으로 요청하지 않았으므로 미리보기 화면은 운영에서 실행하지 않았습니다.

2026-10-27 04:17Z에는 "운영 DB 마이그레이션 적용하고 배포해주세요" 요청에 따라 `main` 커밋 `e3523cb`를 적용했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #263(앞 기록, 문서만)과 PR #264(캠페인 실행 승인 기록, migration 064)입니다.
이 작업 직전에 운영 Mac이 재부팅되어 임시 디렉터리의 관리자 연결 보조 스크립트가 지워졌으므로, 같은 Session pooler와 TLS `verify-full`(Git에서 제외된 `deploy/secrets/supabase-ca.crt`)로 다시 만들었습니다.
적용 전 조회에서 운영 DB는 063까지 적용된 상태였고(`campaign_drafts` 있음, `campaign_approvals`·`campaign_approval_events` 없음, public 테이블 50개), 작업 공간 3개·캠페인 초안 0개·발송 중 행 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-27-migration-064/public-pre-064.dump`(327,103바이트, SHA-256 `e29bf0993e26fc4444f98c7f4b0fea7b7ce89a2f12f70e1b19fecd24e990edba`)에 저장했고, 목록 읽기에서 데이터 테이블 50개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 191건이었습니다.
적용 후 public 테이블은 52개가 되었습니다. 새 테이블 `campaign_approvals`와 `campaign_approval_events`는 RLS가 켜져 있고, `auto_chatter_server`는 앞 테이블에 SELECT·INSERT·UPDATE, 감사 테이블에 SELECT·INSERT만 가졌습니다. 초안당 유효 승인 하나를 강제하는 부분 고유 색인 `campaign_approvals_active_draft`가 생겼습니다.
`delete_workspace_data`만 두 테이블을 다루며, 연결·개인 삭제 함수는 회원 식별자가 없는 승인 기록을 다루지 않습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
배포 전 `main`의 `e3523cb` CI가 통과한 것을 확인했습니다.
이어서 Worker를 버전 `d58cdd9b-6265-491c-8134-b5a75476dcfb`로 배포했고, 04:18:56Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `e8fa53d7-5d6f-436d-aa3b-a7809ff806f5`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
정적 파일이 바뀌지 않아 23개 항목의 공개 점검은 배포 전후 모두 통과했으며, 배포를 구별하는 근거는 새 활성 버전과 아래 cron 조회입니다.
`scheduled_steps`를 04:20:22Z, 04:21:27Z, 04:22:32Z에 조회했을 때 발송과 무관하게 실행되는 8개 단계가 모두 배포 뒤의 성공 시각으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
로그인한 세션으로 요청하지 않았으므로 실행 승인 API는 운영에서 실행하지 않았습니다.

2026-10-27 05:39Z에는 "배포 올려주세요" 요청에 따라 `main` 커밋 `48a32c5`를 배포했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #266(앞 기록, 문서만)과 PR #267(캠페인 실행 승인 화면)이며 migration은 없습니다.
배포 전 `main`의 `48a32c5` CI가 통과한 것을 확인했습니다.
Worker를 버전 `cb7e7d5e-d26e-479b-b7da-04e44024adcf`로 배포했고, 05:39:02Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `d58cdd9b-6265-491c-8134-b5a75476dcfb`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
23개 항목의 공개 점검은 배포 전에는 바뀐 `index.html`·`app.js`·`campaign-drafts.js`·`styles.css`의 해시만 달라 19개가 통과했고, 배포 뒤 05:40:36Z의 점검에서는 23개가 모두 통과했습니다.
`scheduled_steps`를 05:40:38Z, 05:41:43Z, 05:42:48Z에 조회했습니다. 앞의 두 조회에서는 발송과 무관한 8개 단계의 마지막 성공이 모두 배포 전인 05:37:11~12Z에 머물렀고, 세 번째 조회에서 모두 배포 뒤의 05:42:31~35Z로 갱신됐습니다. 배포 이후의 실패 기록과 경보는 없었습니다.
따라서 05:38Z부터 05:41Z까지 약 4분 동안 cron 기록이 없었습니다. 앞선 배포들에서는 배포 1~2분 안에 성공이 갱신됐으며, 이 공백의 원인은 조사하지 않았습니다.
로그인한 세션으로 요청하지 않았으므로 실행 승인 화면은 운영에서 실행하지 않았습니다.

2026-10-27 08:52Z에는 "운영 DB 조회, 백업, migration 065 적용, Worker 배포를 승인합니다" 요청에 따라 `main` 커밋 `b18b6c8`을 적용했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #268(앞 기록, 문서만)과 PR #269(캠페인 실행과 수신자별 발송 행, migration 065)입니다.
적용 전 조회에서 운영 DB는 064까지 적용된 상태였고(`campaign_approvals` 있음, `campaign_runs`·`campaign_deliveries` 없음, public 테이블 52개), 캠페인 승인은 상태와 관계없이 0개, 발송 중 행은 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
따라서 [캠페인 실행 계약](../specs/2026-10-27-campaign-runs.md#이미-있는-승인과-배포-순서)이 정한 기존 `approved` 승인의 확인과 취소 결정은 이번 적용에서 다룰 대상이 없었습니다. `SEND_ENABLED`를 켜기 직전에 같은 조회를 다시 합니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-27-migration-065/public-pre-065.dump`(338,651바이트, SHA-256 `6929efe00c2e11e52461f81682f0cd9a30131891a14c0627c6429d8f565d17fd`)에 저장했고, 목록 읽기에서 데이터 테이블 52개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 196건이었습니다.
적용 후 public 테이블은 54개가 되었습니다. 새 테이블 `campaign_runs`와 `campaign_deliveries`는 RLS가 켜져 있고, `auto_chatter_server`는 두 테이블에 SELECT·INSERT·UPDATE만 가졌습니다.
`campaign_approvals`의 상태 CHECK에 `executed`가 들어갔고 `start_failed_at` 열이 생겼으며, 세 테이블의 색인과 고유 제약 이름은 `db/schema.sql`과 같았습니다. 세 삭제 함수는 모두 `campaign_deliveries`를 다룹니다.
서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
배포 전 `main`의 `b18b6c8` CI가 통과한 것을 확인했습니다.
이어서 Worker를 버전 `f4947ceb-d58f-4164-af47-46a9dcc8b25e`로 배포했고, 08:54:12Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `cb7e7d5e-d26e-479b-b7da-04e44024adcf`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
23개 항목의 공개 점검은 배포 전에는 바뀐 `app.js`·`campaign-drafts.js`의 해시만 달라 21개가 통과했고, 배포 뒤 08:54:39Z의 점검에서는 23개가 모두 통과했습니다.
`scheduled_steps`를 08:55:52Z, 08:56:57Z, 08:58:02Z에 조회했습니다. 발송과 무관한 8개 단계는 첫 조회부터 모두 배포 뒤의 성공 시각(08:55:11~12Z)으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
`SEND_ENABLED`가 거짓이므로 새 단계 `campaign_start`는 실행되지 않았고 `scheduled_steps`에 행이 없습니다.
`cron` 행의 마지막 실패는 배포 전인 08:42:32Z의 `step_failed`였고, 그 시각에 실패를 기록한 개별 단계 행은 없었습니다. 10-23부터 간헐적으로 남은 단계별 `unexpected_error`와 함께 원인은 조사하지 않았습니다.
로그인한 세션으로 요청하지 않았으므로 실행 조회·취소 API는 운영에서 실행하지 않았습니다.

2026-10-29 05:08Z에는 "운영 DB 조회, 백업, migration 066 적용, Worker 배포를 승인합니다" 요청에 따라 `main` 커밋 `9ecc418`을 적용했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #270(앞 기록, 문서만), PR #271(의존성과 품질 도구 갱신)과 PR #272(캠페인 발송 worker, migration 066)입니다.
적용 전 조회에서 운영 DB는 065까지 적용된 상태였고(`campaign_deliveries`에 `next_attempt_at`·`provider_called_at` 없음, public 테이블 54개), 캠페인 실행·발송 행·승인은 모두 0개, 발송 중 행은 0개(비공개 답장, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-29-migration-066/public-pre-066.dump`(353,567바이트, SHA-256 `32a736ed4f220fa6f41db1cb8650f10c0ad96fc48ab568bcaf6a0e096e64e8a4`)에 저장했고, 목록 읽기에서 데이터 테이블 54개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 196건이었습니다.
적용 후 public 테이블은 54개 그대로이고, `campaign_deliveries`에 `next_attempt_at`(NOT NULL, 기본값 `now()`)과 `provider_called_at`(NULL 허용)이 생겼습니다. 새 색인 `campaign_deliveries_due_idx`·`campaign_deliveries_called_idx`·`campaign_deliveries_sending_idx`를 포함한 색인 이름은 `db/schema.sql`과 같았습니다.
두 캠페인 테이블은 RLS가 켜져 있고 `auto_chatter_server`는 SELECT·INSERT·UPDATE만 가졌습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
배포 전 `main`의 `9ecc418` CI가 통과한 것을 확인했습니다. main 체크아웃의 `node_modules`가 없어서 배포 전에 `corepack pnpm install --frozen-lockfile`로 다시 설치했습니다.
이어서 Worker를 버전 `3c3dfcca-8793-454f-884b-6701175c766c`로 배포했고, 05:09:28Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `f4947ceb-d58f-4164-af47-46a9dcc8b25e`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
23개 항목의 공개 점검은 배포 전에는 바뀐 `index.html`·`campaign-drafts.js`의 해시만 달라 21개가 통과했고, 배포 뒤 05:09:55Z의 점검에서는 23개가 모두 통과했습니다.
`scheduled_steps`를 05:11:10Z, 05:12:15Z, 05:13:20Z에 조회했습니다. 발송과 무관한 8개 단계는 첫 조회부터 모두 배포 뒤의 성공 시각(05:10:12~14Z)으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
`SEND_ENABLED`가 거짓이므로 `stale_recovery`, `wake`, `webhook_delivery`, `campaign_start`와 캠페인 발송은 실행되지 않았습니다.
배포 전의 실패 기록으로 `kept_reply_cleanup`의 2026-10-27T10:42:22Z `unexpected_error`와 `cron`의 2026-10-28T16:04:47Z `step_failed`가 새로 남아 있었습니다. 앞 기록의 간헐적 실패와 같이 원인은 조사하지 않았습니다.
로그인한 세션으로 요청하지 않았으므로 캠페인 화면과 API는 운영에서 실행하지 않았고, 실제 캠페인 발송도 하지 않았습니다.

2026-10-29 09:07Z에는 "운영 배포해주세요" 요청에 따라 `main` 커밋 `e0e6726`을 배포했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #276(캠페인 실행 현황·취소 화면)과 PR #275(앞 기록, 문서만)이며 migration은 없습니다.
배포 시점에 `e0e6726`의 CI는 진행 중이었고, 코드가 같은 `38ffd27`의 CI는 통과한 상태였습니다. `e0e6726`의 CI도 그 뒤 통과했습니다.
Worker를 버전 `3c3ddd7c-1c9e-4d84-9b4f-f9c2f5718a63`로 배포했고, 09:07:39Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `3c3dfcca-8793-454f-884b-6701175c766c`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
23개 항목의 공개 점검은 배포 전에는 바뀐 `app.js`·`campaign-drafts.js`·`styles.css`·`index.html`의 해시만 달라 19개가 통과했고, 배포 뒤 09:08:14Z의 점검에서는 23개가 모두 통과했습니다.
`scheduled_steps`를 09:09:19Z, 09:10:25Z, 09:11:30Z에 조회했습니다. 발송과 무관한 8개 단계는 첫 조회부터 모두 배포 뒤의 성공 시각(09:09:11~13Z)으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
로그인한 세션으로 요청하지 않았으므로 실행 현황 화면은 운영에서 실행하지 않았고, 실제 캠페인 발송도 하지 않았습니다.

2026-10-29 11:02Z에는 "운영 DB 조회, 백업, migration 067 적용, Worker 배포를 승인합니다" 요청에 따라 `main` 커밋 `32bd56b`를 적용했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #279(끝난 캠페인 행 정리와 복구된 결과의 24시간 창, migration 067, 앞 기록 포함)입니다.
적용 전 조회에서 운영 DB는 066까지 적용된 상태였고(`recovered_at` 열 없음, `campaign_delivery_attempt` CHECK는 `pending`·`cancelled`만 시도 열 없이 허용, public 테이블 54개), 캠페인 실행·발송 행·승인은 모두 0개, 발송 중 행은 0개(비공개 답장, 팔로우 응답, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-10-29-migration-067/public-pre-067.dump`(354,890바이트, SHA-256 `d3932de49ca4762bc602f8e2d7394ca2dd439743f40f7c829116b6df0293ec02`)에 저장했고, 목록 읽기에서 데이터 테이블 54개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 201건이었습니다.
적용 후 public 테이블은 54개 그대로이고, `private_reply_outbox`와 `instagram_follow_conversations`에 NULL을 허용하는 `recovered_at`이 생겼으며, `campaign_delivery_attempt` CHECK는 `blocked`도 시도 열 없이 허용합니다.
세 테이블은 RLS가 켜져 있고 `auto_chatter_server`는 SELECT·INSERT·UPDATE만 가졌습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
배포 전 `main`의 `32bd56b` CI가 통과한 것을 확인했습니다.
이어서 Worker를 버전 `ccf5240a-51c4-4dd8-bb67-9506a9d6deb8`로 배포했고, 11:03:28Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `3c3ddd7c-1c9e-4d84-9b4f-f9c2f5718a63`이었고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
정적 파일이 바뀌지 않아 23개 항목의 공개 점검은 배포 전(11:03:10Z)과 배포 뒤(11:03:53Z) 모두 통과했으며, 배포를 구별하는 근거는 새 활성 버전과 아래 cron 조회입니다.
`scheduled_steps`를 11:04:59Z, 11:06:04Z, 11:07:09Z에 조회했습니다. 발송과 무관한 8개 단계는 첫 조회부터 모두 배포 뒤의 성공 시각(11:04:11~13Z)으로 갱신됐고, 배포 이후의 실패 기록과 경보는 없었습니다.
`SEND_ENABLED`가 거짓이므로 `stale_recovery`와 `campaign_start`(끝난 행 정리 포함)는 실행되지 않았고, 실제 캠페인 발송도 하지 않았습니다.

2026-10-29 12:59Z에는 "Worker 배포를 승인합니다" 요청에 따라 `main` 커밋 `2e46561`을 migration 없이 배포했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #281(앞 기록)과 PR #282(승인 쓰기 결과 확인과 거절 뒤 포커스, 세그먼트 스냅숏 CSV 테스트 수정)입니다.
배포 전 `main`의 `2e46561` CI(실행 40874368386)가 통과한 것을 확인했습니다.
Worker를 버전 `9bf7a62e-5d0f-413f-a8f8-a220ea6ed772`로 배포했고, 12:59:35Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `ccf5240a-51c4-4dd8-bb67-9506a9d6deb8`이었고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
23개 항목의 공개 점검은 배포 전에는 바뀐 `campaign-drafts.js`·`index.html`의 해시만 달라 21개가 통과했고, 배포 뒤 13:00:05Z의 점검에서는 23개가 모두 통과했습니다.
배포 승인에 운영 DB 조회가 포함되지 않아 배포 직후에는 `scheduled_steps`를 조회하지 않았습니다. 그 뒤 제가 직접 실행한 읽기 전용 조회로 13:20:23Z, 13:21:28Z, 13:22:33Z에 확인했습니다.
발송과 무관한 8개 단계는 첫 조회부터 모두 배포 뒤의 성공 시각(13:20:11~13Z)으로 갱신됐고, 이후 조회마다 다시 갱신됐습니다. 가장 최근 실패 기록은 배포 전인 2026-10-28 16:04:47Z의 `cron` `step_failed`이며, 배포 이후의 실패 기록과 켜진 경보는 없었습니다.
`stale_recovery`·`wake`·`webhook_delivery`의 마지막 성공은 2026-10-07 00:43:49Z로, `SEND_ENABLED`가 거짓이라 실행되지 않은 상태 그대로입니다.
로그인한 세션으로 요청하지 않았으므로 승인 화면은 운영에서 실행하지 않았고, 실제 캠페인 발송도 하지 않았습니다.

2026-10-29 15:30Z에는 "운영 DB 조회와 Worker 배포를 승인합니다" 요청에 따라 `main` 커밋 `5d52546`을 migration 없이 배포했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #283(앞 기록)과 PR #284(`campaign_start`의 두 번째 이후 부분 실패를 `cron_step_part_failed`로 기록, 앞 기록의 cron 확인 포함)입니다.
배포 전 `main`의 `5d52546` CI(실행 40885753889)가 통과한 것을 확인했습니다.
Worker를 버전 `15941dfd-94f5-4635-8deb-3ee9d05b722f`로 배포했고, 15:30:51Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `9bf7a62e-5d0f-413f-a8f8-a220ea6ed772`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
공개 점검은 공개 페이지 3개, 잘못된 검증 토큰과 서명 없는 웹훅 요청의 403, 다른 출처 `POST /api/workspace`의 403, 로그인 없는 `GET /api/inbox`의 401, `/app/` 정적 파일 17개의 해시로 24개 항목입니다.
정적 파일이 바뀌지 않아 이 점검은 배포 전(15:30:31Z)과 배포 뒤(15:31:22Z) 모두 통과했으며, 배포를 구별하는 근거는 새 활성 버전과 아래 cron 조회입니다.
`scheduled_steps`를 15:31:32Z, 15:32:37Z, 15:33:42Z에 조회했습니다. 발송과 무관한 8개 단계는 첫 조회부터 모두 배포 뒤의 성공 시각(15:31:11~13Z)으로 갱신됐고, 배포 이후의 실패 기록과 켜진 경보는 없었습니다.
`SEND_ENABLED`가 거짓이므로 `stale_recovery`·`wake`·`webhook_delivery`·`campaign_start`는 실행되지 않았고, 새 `cron_step_part_failed` 줄을 쓰는 경로도 운영에서는 실행되지 않았습니다.

2026-11-08 05:05Z부터 "현재까지 병합된 코드를 운영 DB에 적용하고 배포합시다" 요청에 따라 `main` 커밋 `effec88`을 적용했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #285(앞 기록), #286·#289(문서와 주석), #287과 `89b7b1c`(Trunk 도구), #288(Compose의 PostgreSQL 18), #290(DB 테스트 스키마 초기화), #295(DM 시작 트리거, migration 068)입니다.
배포 전 `main`의 `effec88` CI(실행 42448362933)가 통과한 것을 확인했고, 배포는 이 커밋만 체크아웃한 별도 worktree에서 실행했습니다.
적용 전 조회에서 운영 DB는 067까지 적용된 상태였고(public 테이블 54개, `instagram_dm_start_events`·`flow_dm_deliveries` 없음, `flow_runs.event_id` NOT NULL), 플로·버전·실행은 모두 0개, 발송 중 행은 0개(비공개 답장, 팔로우 응답, 수동 답장, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-11-08-migration-068/public-pre-068.dump`(355,024바이트, SHA-256 `3c47af710b391e649d9879780818df56063f9406a9648ad6dfdc06b45b62aa37`)에 저장했고, 목록 읽기에서 데이터 테이블 54개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 209건이었습니다.
적용 후 public 테이블은 56개이고, `flow_versions.trigger_type`(NOT NULL, 기본값 `instagram_comment`), `flow_runs.dm_start_event_id`, NULL을 허용하는 `flow_runs.event_id`와 제약 `flow_versions_trigger_key`·`flow_runs_dm_start_event`·`flow_runs_source`·`flow_runs_dm_start_unique`가 생겼습니다. 댓글이 아닌 버전, DM 시작 기록, DM 발송 행은 모두 0개입니다.
두 새 테이블은 RLS가 켜져 있고 `auto_chatter_server`는 SELECT·INSERT·UPDATE만 가졌습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
migration 적용과 Worker 배포 사이에는 이 Mac의 Wrangler 로그인 정보가 없어 약 30분 동안 이전 Worker(`15941dfd`)가 068 스키마에서 실행됐습니다. 이전 코드는 댓글 실행만 만들고 `event_id`를 항상 채우므로 새 제약을 그대로 통과합니다.
로그인을 다시 한 뒤 Worker를 버전 `71fc15a3-3ba4-434d-ba13-2c55fded2af9`로 배포했고, 05:37:25Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `15941dfd-94f5-4635-8deb-3ee9d05b722f`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
24개 항목의 공개 점검은 배포 전(05:06:01Z)에는 바뀐 `app.js`·`flow-editor-model.js`·`flow-editor.js`의 해시만 달라 21개가 통과했고, 배포 뒤 05:38:03Z의 점검에서는 24개가 모두 통과했습니다.
`scheduled_steps`를 05:38:23Z, 05:39:28Z, 05:40:34Z에 조회했습니다. 발송과 무관한 8개 단계는 첫 조회부터 모두 배포 뒤의 성공 시각(05:38:11~12Z)으로 갱신됐고, 이후 조회마다 다시 갱신됐습니다. 가장 최근 실패 기록은 배포 전인 2026-10-28 16:04:47Z의 `cron` `step_failed`이며, 배포 이후의 실패 기록과 켜진 경보는 없었습니다.
`SEND_ENABLED`가 거짓이므로 `stale_recovery`·`wake`·`webhook_delivery`는 2026-10-07 00:43:49Z의 마지막 성공 그대로입니다. DM 트리거 플로는 운영에 없으므로 DM 시작 경로는 운영에서 실행되지 않았고, DM 발송 행을 보내는 worker는 아직 없습니다(#291).

2026-11-08 07:54Z에는 "운영 DB 조회, 백업, migration 069 적용, Worker 배포 승인합니다" 요청에 따라 `main` 커밋 `ad0492a`를 적용했습니다. 앞 기록 이후 이 커밋에 들어온 변경은 PR #296(앞 기록), #297(재전송된 DM의 반대 방향 배제), #298(DM 플로 발송 worker와 메시징 ID 일시정지, migration 069), `058298b`·`ad0492a`(Trunk 린터와 개발 도구 의존성)입니다.
배포 전 `main`의 `ad0492a` CI(실행 42460574907)가 통과한 것을 확인했고, 배포는 이 커밋만 체크아웃한 별도 worktree에서 실행했습니다.
적용 전 조회에서 운영 DB는 068까지 적용된 상태였고(public 테이블 56개, `instagram_dm_automation` 없음, `flow_dm_deliveries`는 `pending`만 허용), DM 발송 행·DM 시작 기록·DM 트리거 버전은 모두 0개, 발송 중 행은 0개(비공개 답장, 팔로우 응답, 수동 답장, 캠페인, 외부 전송)였습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-11-08-migration-069/public-pre-069.dump`(370,383바이트, SHA-256 `83f7350c4b572df2120fce9f07cc7767486feb88f18ddb67d489417efe9fa32a`)에 저장했고, 목록 읽기에서 데이터 테이블 56개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 한 트랜잭션으로 실행했습니다. 로그는 `COMMIT`으로 끝났고 오류나 경고는 없었으며, NOTICE는 212건이었습니다.
적용 후 public 테이블은 57개이고, `flow_dm_deliveries`에 발송 상태·시도·공급자 열과 제약 `flow_dm_delivery_status`·`flow_dm_delivery_attempt`·`flow_dm_delivery_sent`·`flow_dm_delivery_failure`, 인덱스 `flow_dm_deliveries_due_idx`·`flow_dm_deliveries_sending_idx`가 생겼습니다. `instagram_dm_automation`이 생겼고, 세 삭제 함수가 이 테이블을 지웁니다.
두 테이블은 RLS가 켜져 있고 `auto_chatter_server`는 SELECT·INSERT·UPDATE만 가졌습니다. 서버 역할의 테이블 DELETE·TRUNCATE 권한, `anon`·`authenticated`의 public 테이블 권한, RLS가 꺼진 public 테이블은 모두 0개였습니다.
이어서 Worker를 버전 `1a319e19-e02b-472f-8dbf-ae83b6cabfde`로 배포했고, 07:59:39Z부터 100% 활성 상태임을 조회했습니다. 배포 전 활성 버전은 `71fc15a3-3ba4-434d-ba13-2c55fded2af9`였고, `SEND_ENABLED=false`, `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`를 유지했습니다.
정적 파일이 바뀌지 않아 24개 항목의 공개 점검은 배포 전(07:54:59Z)과 배포 뒤(08:00:22Z) 모두 통과했으며, 배포를 구별하는 근거는 새 활성 버전과 아래 cron 조회입니다.
`scheduled_steps`를 08:00:38Z, 08:01:43Z, 08:02:48Z에 조회했습니다. 발송과 무관한 8개 단계는 첫 조회부터 모두 배포 뒤의 성공 시각(08:00:11~12Z)으로 갱신됐고, 이후 조회마다 다시 갱신됐습니다. 가장 최근 실패 기록은 배포 전인 2026-10-28 16:04:47Z의 `cron` `step_failed`이며, 배포 이후의 실패 기록과 켜진 경보는 없었습니다.
`SEND_ENABLED`가 거짓이므로 `stale_recovery`·`wake`·`webhook_delivery`는 2026-10-07 00:43:49Z의 마지막 성공 그대로이고, DM 플로 발송 worker는 운영에서 실행되지 않았습니다. 실계정 발송 확인은 #293에서 따로 승인받습니다.
예약 갱신은 수신 중인 계정에서 취득한 지 24시간 이상 지난 유효한 토큰만 만료 30일 전부터 시도합니다.
연락처·필터·필드·자동화 중지·수신 인박스의 실계정 검증은 별도로 수행해야 합니다.
다른 DB로 이전할 때의 데이터 복사는 자동화되어 있지 않습니다.

앞 기록 이후 migration이 없는 코드 배포는 [GitHub Actions 자동 배포](#github-actions-자동-배포)가 실행했고, 배포한 버전과 스모크 결과는 각 실행의 job summary에 남아 있습니다.
2026-11-10 00:14Z에는 "조회, 백업, 적용 및 배포 진행해주세요" 요청에 따라 `main` 커밋 `ac1fa7f`를 적용했습니다. 마지막 배포(`8d81ea1`, PR #314) 이후 이 커밋에 들어온 변경은 PR #316(읽음 이벤트 저장, migration 070)과 #317(리포트 테스트)이며, 두 병합의 자동 배포는 migration 검사에서 멈췄습니다.
적용 전 조회에서 운영 DB는 069까지 적용된 상태였고 `instagram_message_reads`는 없었습니다. 다섯 발송 테이블의 행은 `private_reply_outbox` 4개, `instagram_follow_conversations` 3개, 나머지 0개였고, 실행 중인 다른 세션은 없었습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-11-10-migration-070/public-pre-070.dump`(377,899바이트, SHA-256 `bf1eb289d7e6fc75f19fcd55135ec0f8c68c2264fb386514be1d3e407b16e173`)에 저장했고, 목록 읽기에서 데이터 테이블 57개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 실행했습니다. 실행은 exit 0으로 끝났고, 로그 225줄에 오류는 없었으며 모두 NOTICE였습니다.
적용 후 `instagram_message_reads`가 생겼고 RLS가 켜져 있으며, `auto_chatter_server`는 SELECT·INSERT·UPDATE만 가졌습니다. 다섯 발송 테이블에 `*_provider_message_idx` 인덱스가 생겼고, 세 삭제 함수가 새 테이블을 지웁니다.
이어서 Deploy 워크플로를 `migrations_applied`를 켜고 수동 실행했습니다(실행 42726913928). Worker 버전 `7eb77c2a-6f7c-44aa-8f83-12043e775cba`가 활성이 됐고 공개 스모크 검사 26개가 통과했습니다.
`scheduled_steps`를 00:18:48Z, 00:19:53Z, 00:20:59Z에 조회했습니다. 발송과 무관한 8개 단계는 배포(00:15:53Z) 뒤 매분 성공 시각이 갱신됐고, 배포 이후의 실패 기록과 켜진 경보는 없었습니다.

같은 날 Instagram 연결을 다시 하면서 운영 연결이 약 2시간 동안 끊겼습니다. 순서대로 다음이 확인됐습니다.

- Meta 앱 대시보드에서 계정을 다시 추가하자 서비스의 연결 행(`token_obtained_at`)은 바뀌지 않았고, 계정의 `subscribed_apps` 응답만 `comments`·`messages`·`messaging_postbacks`에서 `messages` 하나로 바뀌었습니다. 이 상태에서는 댓글과 postback 웹훅이 오지 않습니다. 재연결은 서비스 대시보드의 "계정 연결"로만 합니다.
- 서비스 대시보드에서 연결을 해제한 뒤 "계정 연결" 버튼이 꺼져 있었습니다. 2026-11-10 이전 활성 버전(`7eb77c2a`)의 바인딩에는 `INSTAGRAM_INTERNAL_EMAILS`가 없었고, 로컬 `.env`의 값은 비어 있었습니다. 빈 값으로 등록을 시도했는데 저장되지 않았는지는 확인하지 않았습니다. 검수용 이메일을 `wrangler secret put`으로 등록한 뒤 연결을 시작할 수 있었습니다.
- 연결은 `{"error":"instagram_connection_failed"}`로 끝났습니다. PR #318의 진단 로그는 `long_lived_exchange_http_400_igapiexception_100`, 즉 코드 교환은 성공하고 장기 토큰 교환이 Meta의 `IGApiException` 코드 100으로 거절됐다고 남겼습니다. 앱 역할에서 그 계정의 Instagram 테스터 초대가 "대기 중"이었고, Instagram에서 초대를 수락한 뒤 다음 연결이 성공했습니다.
- 성공한 연결은 새 토큰(`token_obtained_at` 02:48Z)을 저장했고, 계정 구독은 `comments`·`messages`·`messaging_postbacks`·`messaging_seen` 네 필드가 됐습니다.
- `wrangler secret put`은 커밋 태그가 없는 Worker 버전을 만듭니다. 그 뒤 PR #318 병합의 자동 배포는 "has no workers/tag"로 멈췄고, `migrations_applied`를 켠 수동 실행(실행 42737813206)으로 버전 `59c88580-385f-4e36-84a9-356e4df93240`을 배포했습니다(공개 스모크 검사 26개 통과).

2026-11-10에는 PR #325 병합(12:21:31Z) 뒤에 "운영 반영부터 하고 배포합시다" 요청에 따라 `main` 커밋 `50b0182`를 적용했습니다. 이 커밋에 새로 들어온 변경은 PR #325(팔로우 응답 메시지 ID 기록, migration 071)이며, 그 병합의 자동 배포는 migration 검사에서 멈췄습니다.
적용 전 조회에서 `instagram_follow_messages`는 없었고 `instagram_message_reads`는 있었습니다. `instagram_follow_conversations`는 4행이고 그중 3행에 메시지 ID가 있었으며, 3개 모두 복사 조건(공백이 아니고 512자 이하)을 만족했습니다. `sending` 상태의 행은 없었고, 저장된 읽음은 2건이었습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-11-10-migration-071/public-pre-071.dump`(385,583바이트, SHA-256 `8c6e2f7c32a7adac00b9e5fc9d3aebe1c8b46189c17f4e21d50a38f074abf32a`)에 저장했고, 목록 읽기에서 데이터 테이블 58개를 확인했습니다.
같은 관리자 연결로 해당 커밋의 `deploy/migrate-multi-user.sql`을 실행했습니다. 실행은 exit 0과 `COMMIT`으로 끝났고, 로그 662줄에 `ERROR`나 `FATAL`은 없었으며 `NOTICE`를 담은 줄은 231줄이었습니다.
적용 후 `instagram_follow_messages`에는 기존 메시지 ID 3개가 `sent_at` 없이 복사됐습니다. RLS가 켜져 있고, `auto_chatter_server`는 SELECT·INSERT만 가지며 `anon`·`authenticated`에는 권한이 없습니다. 세 삭제 함수가 새 테이블을 지웁니다.
이어서 Deploy 워크플로를 `migrations_applied`를 켜고 수동 실행했습니다(실행 42816934155). Worker 버전 `7315a894-5c06-426b-a113-9f995801534c`(태그 `50b0182`)가 12:34:58Z에 활성이 됐고 공개 스모크 검사 26개가 통과했습니다.
`scheduled_steps`를 12:35:35Z, 12:36:41Z, 12:37:46Z에 조회했습니다. 발송과 무관한 8개 단계는 배포 뒤 매분 성공 시각이 갱신됐고, 가장 최근 실패 기록은 배포 전인 2026-10-28 16:04:47Z의 `cron` `step_failed`이며, 켜진 경보는 없었습니다.
`stale_recovery`·`wake`·`webhook_delivery`·`campaign_start`의 마지막 성공은 2026-11-10 05:04:13~14Z 그대로였습니다. 이 단계들은 `SEND_ENABLED`가 참일 때만 실행됩니다.
이번 반영은 팔로우 응답을 실제로 보내거나 새 테이블에 발송 기록이 쌓이는 것을 확인하지 않았습니다.

2026-11-18~19에는 #293과 #36의 실계정 검증을 위해 5절의 발송 전환 절차를 따랐습니다. Deploy 워크플로를 끈 뒤 2026-11-18 03:45Z에 `6bb5e31`을 `--var SEND_ENABLED:true`로 배포했고(버전 `032f0027`), 2026-11-19 04:36Z에 같은 커밋을 기본값으로 다시 배포했습니다(버전 `e5aa60ff`, `SEND_ENABLED=false`). 워크플로를 다시 켜고 그 사이 들어온 `eec10e9`를 수동 실행 44459583505로 배포했습니다(버전 `02ed9fbf`, `SEND_ENABLED=false`). 시험 결과는 [실계정 검증 기록](2026-11-19-live-dm-trigger-campaign-verification.md)에 있습니다.

2026-11-19 14:28Z에는 "운영 DB 조회, 백업, migration 073 적용, Worker 배포를 승인합니다" 요청에 따라 `main` 커밋 `9f1670e`를 적용했습니다. 이 커밋에 새로 들어온 변경은 PR #374(댓글 규칙 보관, migration 073)이며, 그 병합의 자동 배포는 migration 검사에서 멈췄습니다(실행 44536693310).
읽기 전용 사전 조회에서 073의 열·CHECK·부분 인덱스가 없고 `(connection_id, media_id)` 전체 고유 제약이 있으며, 규칙 6개 중 켜진 규칙이 0개임을 확인했습니다.
`public` 스키마를 Git에서 제외된 `deploy/secrets/backups/2026-11-19-migration-073/public-pre-073.dump`(402,090바이트, SHA-256 `ddf3c82ef250e8bf3911985811095add6de099e801a3bce2383e5e7883d4954e`)에 저장했고, 목록 읽기에서 테이블 60개를 확인했습니다.
같은 관리자 연결로 `deploy/migrate-multi-user.sql`을 실행했습니다. 실행은 exit 0과 `COMMIT`으로 끝났고, 로그 674줄에 `ERROR`나 `FATAL`은 없었습니다.
적용 후 `archived_at` 열, CHECK `instagram_comment_rules_archived_disabled`, 부분 고유 인덱스 `instagram_comment_rules_active_media`(`WHERE archived_at IS NULL`)가 있고 전체 고유 제약은 없습니다. 규칙 6개는 그대로이며 보관된 규칙은 0개였고, `auto_chatter_server`는 INSERT·SELECT·UPDATE만 가집니다.
14:28:18Z에 적용을 마치고 바로 Deploy 워크플로를 `migrations_applied`를 켜고 수동 실행했습니다(실행 44544114591). Worker 버전 `bf0b8f10-204c-4e9c-91cd-941f224a3376`(태그 `9f1670e`, `SEND_ENABLED=false`)이 활성이 됐고 공개 스모크 검사가 통과했습니다. 적용과 배포 사이에 새 규칙 저장이 실패할 수 있던 구간은 약 1분이었습니다.
`scheduled_steps`를 14:29:31Z, 14:30:36Z, 14:31:41Z에 조회했습니다. 발송과 무관한 8개 단계는 배포 뒤 매분 성공 시각이 갱신됐고 켜진 경보는 없었습니다. `kept_reply_cleanup`·`oauth_state_cleanup`·`cron`의 가장 최근 실패 기록은 배포 전인 2026-11-18 10:02Z이며 원인은 조사하지 않았습니다. 발송 단계 4개의 마지막 성공은 발송을 끈 2026-11-19 04:36Z 그대로였습니다.
배포 뒤 운영 대시보드에서 게시물이 삭제된 규칙들이 "게시물이 삭제되었거나 볼 수 없습니다"로 표시되어, 삭제된 게시물에 Graph가 오류 코드 100·하위 코드 33을 준다는 판정이 맞음을 확인했습니다. 그 규칙들은 대시보드에서 모두 보관했습니다.

## 2. Cloudflare 준비

Queue `auto-chatter-replies`를 생성합니다.
Hyperdrive에는 Supabase의 Direct connection과 `auto_chatter_server` 자격 증명을 설정합니다.
[공식 Supabase 연결 안내](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/supabase/)에 따라 pooled endpoint 대신 Direct 연결을 사용합니다.
관리자 `postgres` 역할을 애플리케이션에 연결하지 않습니다.

Hyperdrive 조회 캐시는 반드시 끄고 원본 TLS 검증을 설정합니다.
Wrangler의 대응 옵션은 `--caching-disabled`, `--sslmode verify-full`이며, `verify-full`에는 먼저 등록한 CA 인증서 ID도 필요합니다.
[TLS 설정 문서](https://developers.cloudflare.com/hyperdrive/configuration/tls-ssl-certificates-for-hyperdrive/)에 따라 Supabase 공식 CA를 등록한 뒤 `--ca-certificate-id`로 지정합니다.
배포 전에 API 또는 대시보드에서 캐시 비활성화와 TLS 설정을 확인합니다.
로컬 에뮬레이션으로 원격 캐시 설정을 검증할 수는 없습니다.
[조회 캐시 문서](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/)와 [Wrangler 옵션](https://developers.cloudflare.com/hyperdrive/reference/wrangler-commands/)을 참고합니다.

`wrangler.json`에는 현재 개인 계정 ID와 실제 Hyperdrive ID가 반영되어 있습니다.
`workers_dev`는 true이고 `preview_urls`는 false입니다.
다른 환경에 배포할 때는 계정 ID, Hyperdrive ID, Queue와 공개 주소를 먼저 교체합니다.
계정·환경이 다르면 Queue와 DB도 분리합니다.

## 3. Workers 환경 값

비밀값은 Worker secrets에 대화형으로 입력합니다.
`INSTAGRAM_VERIFY_TOKEN`은 Meta에서 발급받는 값이 아니라 운영자가 생성하는 임의의 비밀 문자열입니다.
Worker secret과 Meta 대시보드의 Verify token에 같은 값을 저장합니다.
등록된 secret 이름을 조회하는 것으로 값이 올바르다는 사실까지 확인할 수는 없습니다.

```bash
corepack pnpm exec wrangler secret put INSTAGRAM_APP_SECRET --env-file /dev/null
corepack pnpm exec wrangler secret put INSTAGRAM_VERIFY_TOKEN --env-file /dev/null
corepack pnpm exec wrangler secret put SUPABASE_SECRET_KEY --env-file /dev/null
corepack pnpm exec wrangler secret put INSTAGRAM_OAUTH_APP_SECRET --env-file /dev/null
corepack pnpm exec wrangler secret put TOKEN_ENCRYPTION_KEY --env-file /dev/null
```

`SUPABASE_SECRET_KEY`는 Supabase 대시보드의 API 키 설정에서 이 Worker 전용으로 새로 만든 비밀 키(`sb_secret_`로 시작)입니다([#164](https://github.com/AndrewDongminYoo/auto-chatter/issues/164)).
비밀 키만으로는 사용자 IP가 반영되지 않습니다. [Supabase 문서](https://supabase.com/docs/guides/auth/rate-limits#ip-address-forwarding)(2026-10-07 확인)에 따르면 새 프로젝트는 대시보드의 **Authentication > Rate Limits > IP Address Forwarding**을 명시적으로 켜야 하며(Management API의 `security_sb_forwarded_for_enabled`), 꺼져 있으면 Supabase가 `Sb-Forwarded-For`를 무시하고 계속 Worker의 출구 IP로 셉니다. 이 설정은 이전 Worker 버전에 영향이 없으므로 배포 전에 켭니다.
이 키를 읽는 코드를 배포하기 전에 먼저 등록해야 합니다. 등록하지 않으면 로그인 경로뿐 아니라 모든 `/api/*` 요청이 `503 auth_not_configured`를 반환해 대시보드 전체가 멈춥니다. 웹훅과 cron은 이 키를 읽지 않으므로 계속 동작합니다.
이전 `SUPABASE_PUBLISHABLE_KEY` secret은 운영 브라우저에서 로그인, `/api/me`, 세션 갱신이 동작하는 것을 확인한 뒤에만 `wrangler secret delete SUPABASE_PUBLISHABLE_KEY`로 삭제합니다. 이전 Worker 버전은 이 secret을 읽으므로, 먼저 삭제하면 `wrangler rollback`으로 되돌린 버전도 503을 반환합니다.
비밀 키는 Auth 관리자 권한을 가지므로 다른 곳에 재사용하지 않으며, 노출되었다면 Supabase에서 그 키만 폐기하고 새 키로 바꿉니다.

검수용 이메일의 Meta 앱 역할을 확인했다면 #14 연결 제한 코드 배포 전에 다음 secret을 등록합니다.

```bash
corepack pnpm exec wrangler secret put INSTAGRAM_INTERNAL_EMAILS --env-file /dev/null
```

| 이름                               | 위치                     | 용도                                                                       |
| ---------------------------------- | ------------------------ | -------------------------------------------------------------------------- |
| `APP_ORIGIN`                       | `wrangler.json`의 `vars` | 경로·끝 슬래시 없는 정확한 HTTPS 서비스 origin                             |
| `SUPABASE_URL`                     | `wrangler.json`의 `vars` | Supabase 프로젝트 URL                                                      |
| `INSTAGRAM_OAUTH_APP_ID`           | `wrangler.json`의 `vars` | Instagram 비즈니스 로그인 앱 ID, 메인 Meta 앱 ID와 구별                    |
| `META_GRAPH_VERSION`               | `wrangler.json`의 `vars` | 실제 앱에서 사용할 Graph 버전                                              |
| `SEND_ENABLED`                     | `wrangler.json`의 `vars` | 전역 발송 스위치, 최초 배포는 문자열 `false`                               |
| `INSTAGRAM_PUBLIC_CONNECT_ENABLED` | `wrangler.json`의 `vars` | 일반 사용자 OAuth 연결 허용 스위치, 승인·실계정 검증 전에는 문자열 `false` |
| `SUPABASE_SECRET_KEY`              | Worker secret            | Supabase Auth 호출용 비밀 키, 사용자 IP 전달(`Sb-Forwarded-For`)에 필요    |
| `INSTAGRAM_OAUTH_APP_SECRET`       | Worker secret            | Instagram OAuth 앱 secret                                                  |
| `INSTAGRAM_INTERNAL_EMAILS`        | Worker secret            | 검수용으로 허용할 확인된 이메일의 쉼표 구분 목록                           |
| `TOKEN_ENCRYPTION_KEY`             | Worker secret            | 32바이트 무작위 키의 canonical base64                                      |
| `TOKEN_ENCRYPTION_KEY_PREVIOUS`    | Worker secret            | 키 교체 중에만 두는 이전 키, 평소에는 등록하지 않음                        |
| `INSTAGRAM_APP_SECRET`             | Worker secret            | 웹훅 서명 검증                                                             |
| `INSTAGRAM_VERIFY_TOKEN`           | Worker secret            | 웹훅 URL 구독 확인                                                         |

`INSTAGRAM_INTERNAL_EMAILS`는 #14 일반 사용자 연결 제한 코드를 운영에 배포하기 전에 검수용 사용자 이메일만 쉼표로 구분해 등록합니다.
등록한 이메일의 Meta 앱 역할은 별도로 확인해야 합니다.
이 비밀값이 없으면 `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`에서 모든 새 OAuth 연결이 제한됩니다.
`.env.example`의 `INSTAGRAM_INTERNAL_EMAILS`는 비어 있으므로, 그 파일 값을 그대로 쓰지 말고 이메일을 직접 입력합니다. 등록 뒤 `wrangler secret list`에 이름이 보이는지 확인합니다(2026-11-10까지 운영에는 이 바인딩이 없었습니다).
`wrangler secret put`은 커밋 태그가 없는 Worker 버전을 만들므로, 다음 자동 배포는 [마이그레이션 정지](#github-actions-자동-배포)에서 멈춥니다. 적용할 migration이 없는지 확인한 뒤 `migrations_applied`를 켜고 수동 실행합니다.
일반 사용자 공개 스위치는 [연결 공개 조건](../specs/2026-09-29-instagram-public-access.md)의 실계정·승인 확인 전에는 바꾸지 않습니다.

`TOKEN_ENCRYPTION_KEY`는 `openssl rand -base64 32`로 생성하고 안전하게 백업합니다.
키를 잃으면 기존 계정 토큰과 웹훅 서명 키를 복호화할 수 없어 재연결과 서명 키 교체가 필요합니다.
키를 바꿀 때는 [토큰 암호화 키 교체](#토큰-암호화-키-교체) 절차를 따릅니다.
Instagram 계정 토큰은 OAuth 연결을 통해 암호화하여 DB에 저장합니다.
Cloudflare는 `META_INSTAGRAM_ACCESS_TOKEN`, `META_INSTAGRAM_ACCOUNT_ID`, `META_INSTAGRAM_CONNECTION_ID`, `META_LOGIN_MODE`를 런타임 설정으로 사용하지 않습니다.
DB 연결은 `HYPERDRIVE`, 작업 알림은 `REPLY_QUEUE` 바인딩을 사용하므로 `DATABASE_URL`도 Worker secret으로 등록하지 않습니다.

저장소 루트의 `.env.example`은 Node 환경 변수와 위 Cloudflare 설정을 구분한 참고 템플릿입니다.
Node package scripts는 환경 파일을 자동으로 읽지 않으므로 필요한 값을 shell에 export하거나 Node의 `--env-file`로 명시적으로 불러옵니다.
Node 단일 계정 워커는 환경 변수 토큰을 계속 사용하며 Cloudflare 전용 `SEND_ENABLED=false`로 중지되지 않습니다.
Compose는 `deploy/environment.example`을 `deploy/runtime.env`로 복사하고 `--env-file deploy/runtime.env`로 전달합니다.
Cloudflare의 비밀이 아닌 값은 `wrangler.json`, secrets는 위 명령으로 설정하며 루트 템플릿을 그대로 배포하지 않습니다.
Wrangler 빌드·배포 명령은 `--env-file /dev/null`로 로컬 비밀 파일 자동 로드를 피합니다.

## 4. 검증과 배포

테스트는 격리된 로컬 PostgreSQL의 `automations_test` DB와 관리자 역할이 필요합니다.
제품 테이블을 초기화하고 테스트 역할·스키마 권한을 바꾸므로 운영 DB에서는 실행하지 않습니다.
두 DB 검사 명령을 같은 DB에서 동시에 실행하지 않습니다.

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm check-types
corepack pnpm test
TEST_DATABASE_URL=postgres://postgres:local-dev@127.0.0.1:5433/automations_test corepack pnpm test:db
TEST_DATABASE_URL=postgres://postgres:local-dev@127.0.0.1:5433/automations_test corepack pnpm test:cloudflare
```

Wrangler 4.116.0·Miniflare 4.20260730.0을 함께 고정했습니다.
조사한 Miniflare v4와 v5 alpha에는 타입 선언 누락이 있어 런타임 검증 도구는 `.mjs`로 실행합니다.
애플리케이션의 strict TypeScript 설정은 유지합니다.
Trunk 보안 검사에서 발견한 개발 도구의 전이 의존성은 `pnpm-workspace.yaml`에서 같은 버전 계열로 보정했습니다.
실제 설치 결과는 sharp 0.35.4, undici 7.30.0이며 패치 근거는 [sharp 보안 공지](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c), [undici 보안 공지](https://github.com/advisories/GHSA-4cwx-7wf7-3272)입니다.
override 주석에 관련 공지를 기록했으며 도구 업데이트 시 제거 가능 여부를 다시 확인합니다.
Workers가 지원하지 않는 Fetch `redirect: error`는 어댑터에서 `manual` 요청과 3xx 거부로 대체합니다.
토큰을 다른 호스트로 전달하지 않는 transport 계약을 유지합니다.

실제 바인딩과 운영 승인을 확인하고 [다중 사용자 배포 전환](2026-09-26-multi-user-cutover.md)의 DB 마이그레이션·Auth·OAuth 설정을 마친 뒤 배포합니다.

```bash
corepack pnpm exec wrangler deploy --env-file /dev/null --tag "$(git rev-parse HEAD)"
```

평소 배포는 아래 GitHub Actions 워크플로가 하며, 직접 배포가 필요하면 그 워크플로의 수동 실행을 씁니다.
노트북에서 배포할 때는 테스트한 커밋의 깨끗한 checkout에서 위처럼 `--tag`에 전체 SHA를 넘깁니다.
태그 없이 배포하면 다음 자동 실행이 마이그레이션 검사에서 멈춥니다.

`SEND_ENABLED=false`에서 공개 주소의 구독 확인, 잘못된 서명 거부, 실제 댓글 event/outbox 저장, 중복 이벤트 제거를 먼저 확인합니다.
DB 저장 실패는 503을 반환합니다.
DB 커밋 뒤 Queue 발행 실패는 200을 반환하고 고정 오류 문구를 남기며, 발송 활성화 후 Cron이 due 작업을 복구합니다.

### GitHub Actions 자동 배포

`.github/workflows/deploy.yaml`은 `main` push의 `CI` 워크플로가 성공하면 그 실행이 검사한 커밋을 배포합니다.
PR의 CI 실행은 배포하지 않습니다.
그 사이 `main`이 더 새 커밋으로 움직였으면 배포하지 않고 성공으로 끝나며, 새 커밋의 CI 실행이 배포합니다.
배포는 `wrangler deploy --env-file /dev/null --tag <커밋 SHA> --message <실행 URL>`이며 `--var`를 넘기지 않으므로 `SEND_ENABLED`는 `wrangler.json`의 `false`를 유지합니다.
배포 뒤 활성 버전의 `workers/tag`가 배포한 커밋과 같은지 읽어 확인하고, `scripts/production-smoke.sh`로 공개 스모크 검사를 최대 6번(10초 간격) 실행합니다.
스모크 검사는 공개 페이지 200, 잘못된 구독 토큰과 서명 없는 webhook 403, 교차 출처 `POST /api/workspace` 403, 세션 없는 `GET /api/inbox` 401, `public/app/` 파일과 `/app/` 응답의 SHA-256 일치를 확인하며 메시지를 보내지 않고 자격 증명이 필요 없습니다.
로컬에서도 `bash scripts/production-smoke.sh [기준 URL]`로 같은 검사를 실행합니다.
배포한 버전 ID, 커밋, 스모크 결과는 실행의 job summary에 남습니다.

**병합이 곧 배포**: 자동 배포에서는 위의 "배포 전에 마칠 설정"이 병합 전에 마칠 설정이 됩니다.
새 `wrangler secret put` 값, 바인딩, Auth·OAuth 설정이 필요한 변경은 그 설정을 마친 뒤 병합합니다.
미리 할 수 없으면 병합 전에 Deploy 워크플로를 끄고(`gh workflow disable deploy.yaml` 또는 Actions 화면), 설정을 마친 뒤 다시 켜고 수동 실행합니다.
마이그레이션 검사는 DB 파일만 보므로 이런 설정 누락은 막지 않습니다.

**롤백 중에는 자동 배포를 끕니다**: `wrangler rollback`으로 되돌리기 전에 Deploy 워크플로를 끕니다.
되돌린 버전도 자기 `workers/tag`를 가지고 있어 마이그레이션 검사를 통과하므로, 켜 두면 다음 병합이 되돌린 코드를 포함한 `main` HEAD를 다시 배포합니다.
워크플로를 꺼도 이미 만들어진 실행은 취소되지 않고, 되돌린 뒤에도 `main` HEAD는 문제 커밋이라 남은 실행이 그 커밋을 다시 배포할 수 있습니다.
그래서 끈 뒤 `gh run list --workflow deploy.yaml --status <상태>`를 `queued`, `requested`, `waiting`, `pending`, `in_progress`마다 실행해, 아직 시작하지 않은 실행은 `gh run cancel <실행 ID>`로 취소하고 `in_progress` 실행은 끝날 때까지 기다립니다.
다섯 목록이 모두 비었을 때 되돌립니다.
수정이 `main`에 들어간 뒤 `gh workflow enable deploy.yaml`로 다시 켜고, 그 커밋을 수동 실행으로 배포합니다.

**마이그레이션 정지**: 배포 전에 `scripts/deploy-migration-guard.sh`가 활성 버전의 `workers/tag`를 읽습니다.
태그 커밋부터 배포 커밋까지 `db/migrations/`, `db/schema.sql`, `deploy/*.sql` 중 하나라도 바뀌었으면 자동 배포는 실패로 멈춥니다.
태그가 없거나, 전체 SHA가 아니거나, 배포 커밋의 조상이 아니거나, 활성 배포가 한 버전 100%가 아니어도 같은 방식으로 멈춥니다.
GitHub에는 DB 관리자 자격 증명을 두지 않으므로, 멈추면 지금처럼 로컬 관리자 연결로 백업한 뒤 `psql -f deploy/migrate-multi-user.sql`을 적용합니다([다중 사용자 배포 전환](2026-09-26-multi-user-cutover.md)).
그다음 Actions의 Deploy 워크플로를 `main`에서 수동 실행하고 `migrations_applied`를 켭니다.
수동 실행은 현재 `main` HEAD를 배포하며, 그 SHA의 최신 `CI` push 실행이 성공으로 끝나지 않았으면 멈춥니다.
`migrations_applied`를 끄고 수동 실행하면 자동 실행과 같은 마이그레이션 검사를 거칩니다.

2026-11-08에 배포된 활성 버전에는 태그가 없으므로, 이 워크플로가 병합된 뒤 첫 자동 실행은 마이그레이션 검사에서 멈추는 것이 정상입니다.
첫 배포는 적용할 마이그레이션이 없는지 확인한 뒤 `migrations_applied`를 켠 수동 실행으로 합니다.
그 뒤 버전에는 커밋 SHA 태그가 붙어 자동 배포가 이어집니다.

**한 번만 하는 설정**: 워크플로를 병합하기 전에 저장소 Settings → Environments에서 `production` Environment를 만들고 Environment secret `CLOUDFLARE_API_TOKEN`을 등록합니다.
설정 전에 병합하면 첫 자동 실행은 태그 검사 전에 활성 배포를 읽지 못해 멈춥니다.
토큰은 계정 소유자가 이 계정만 대상으로 만든 Cloudflare API 토큰이며 Workers Scripts 편집 권한을 줍니다.
`wrangler.json`의 `auto-chat.donminzzi.kr` custom domain도 배포 때 갱신되므로 그 zone의 Workers Routes 편집 권한도 줍니다([Cloudflare Workers 권한](https://developers.cloudflare.com/workers/authorization/)).
Cloudflare의 "Edit Cloudflare Workers" 토큰 템플릿으로 만들면 계정과 zone 범위를 고르는 단계가 있으므로 이 계정과 `donminzzi.kr` zone으로 좁힙니다([GitHub Actions 안내](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)).
Queue consumer와 Cron trigger 갱신에 권한이 더 필요한지는 확인하지 않았습니다.
첫 수동 실행이 권한 오류로 실패하면 토큰에 바로 권한을 더하지 않고, 오류에 나온 권한을 검토해 승인한 뒤에만 같은 계정 범위로 추가합니다.
계정 ID는 `wrangler.json`에 있으므로 secret으로 두지 않습니다.

<!-- cspell:words PGDATABASE PGHOST PGPASSFILE PGPORT PGSSLROOTCERT PGUSER -->

`scheduled_steps`로 확인하는 Cron 점검은 운영 DB 읽기가 필요하므로, 운영 DB 조회 승인을 받은 뒤 로컬에서 실행합니다.
PostgreSQL 17 클라이언트 기본 경로가 다르면 `PSQL17_BIN`에 `psql`의 절대 경로를 지정합니다.
셸 환경에 운영 DB의 `PGHOST`, `PGDATABASE`, `PGUSER`, 필요한 `PGPORT`와 `PGSSLROOTCERT`를 설정하고, 비밀번호는 `PGPASSFILE` 또는 기존의 보호된 환경으로 전달합니다.
이 스크립트는 서비스 설정 대신 환경 값을 사용하고 TLS `verify-full`을 강제합니다.

```bash
scripts/inspect-production.sh query /absolute/path/to/preflight.sql
scripts/inspect-production.sh query /absolute/path/to/post-deploy-check.sql
scripts/inspect-production.sh cron
```

마이그레이션 예상값은 각 작업의 사전·사후 SQL 파일에 적습니다.
래퍼는 읽기 전용 트랜잭션으로 시작하고 클라이언트 오류 원문은 연결 정보 보호를 위해 숨깁니다.
신뢰할 수 있는 검사 SQL만 지정합니다. 래퍼는 임의 SQL이나 psql 메타 명령의 권한을 제한하는 도구가 아닙니다.
Cron 조회는 65초 간격으로 세 번 읽습니다.
발송 설정 때문에 쉬는 단계를 제외한 각 단계의 마지막 성공이 배포 시각보다 늦고 마지막 실패가 배포 이후에 기록되지 않았는지 UTC로 비교합니다.

## 5. 발송 전환과 복구

실제 댓글 조회와 승인된 첫 비공개 답장 발송·수신 1건을 확인했습니다.
첫 발송을 별도로 승인한 뒤 기존 Compose 발송 워커를 중지하고 `SEND_ENABLED=true`로 전환합니다.
OAuth로 연결한 계정의 유효한 토큰, `active=true`, `send_enabled=true`와 대상 규칙의 `enabled=true`도 확인합니다.
Cron은 기존 pending 행도 처리하므로 활성화 전에 backlog를 검토합니다.
migration 065 뒤에는 남은 캠페인 승인도 첫 Cron에서 실행을 시작하므로, 전환 직전에 [기존 승인 점검 절차](../specs/2026-10-27-campaign-runs.md#이미-있는-승인과-배포-순서)를 따릅니다.

**발송을 켠 동안에는 자동 배포를 끕니다**: [자동 배포](#github-actions-자동-배포)는 `--var`를 넘기지 않으므로, `--var SEND_ENABLED:true`로 켠 발송은 다음 병합에서 `wrangler.json`의 `false`로 돌아가 멈춥니다.
발송을 켜기 전에 Deploy 워크플로를 끄고(`gh workflow disable deploy.yaml`), 끄기 전에 시작된 실행이 대기 중이거나 진행 중이 아닌지 `gh run list --workflow deploy.yaml`로 확인해 끝나기를 기다리거나 취소합니다.
그다음 활성 버전의 `workers/tag` 커밋을 깨끗한 checkout에서 `--tag`에 그 전체 SHA를 넘기고 `--var SEND_ENABLED:true`를 더해 배포합니다.
워크플로를 꺼 둔 동안 병합한 커밋은 배포되지 않습니다.
발송을 끌 때는 장애 대응을 포함해 같은 커밋을 `--var` 없이 `--tag`만 넘겨 배포하고, 활성 버전 조회에서 `SEND_ENABLED=false`를 확인한 뒤에만 `gh workflow enable deploy.yaml`로 다시 켭니다.
그 사이 `main`이 움직였으면 다시 켠 뒤 수동 실행으로 최신 커밋을 배포합니다.
`wrangler.json`의 `SEND_ENABLED`는 커밋에서 `false`로 유지하므로, 장애 때 끈 발송을 다음 자동 배포가 다시 켜지는 않습니다.

기존 발송 상태와 속도 제한 backoff를 유지합니다.
Queue 알림 재시도와 Meta 발송 재시도는 별개입니다.
소비자 오류로 다시 전달된 알림도 DB의 `sending`·완료 행을 다시 claim하지 않습니다.
알림 소실과 Queue 재시도 소진은 Cron이 복구하며 `unknown`은 수동 검토 대상으로 남습니다.
계정 발송이 켜져 있고 유효한 저장 토큰이 있는 연결은 수신이 비활성이어도 기존 워커 정책을 거쳐 due 작업이 `blocked`로 정리됩니다.
발송 중지·토큰 누락·만료 연결은 소비자가 건너뛰므로 이 정리를 보장하지 않습니다.
연결 cooldown이 있으면 기존 claim 정책대로 만료 후 처리합니다.
Queue 동시 실행 수는 1이며 이미 발송에 들어간 요청은 설정 변경으로 취소되지 않습니다.

장애 시 위 자동 배포 절차대로 `SEND_ENABLED=false`로 배포하고 진행 중 요청 종료를 확인합니다.
DB 상태와 고정 오류 로그를 확인하고 `unknown`을 일괄 pending으로 되돌리지 않습니다.
롤백 때도 같은 DB를 유지하며 Cloudflare와 Node 발송 워커를 동시에 켜지 않습니다.
백업·복구 옵션과 요금은 선택한 Supabase 프로젝트 플랜에서 별도 확인합니다.

### 토큰 암호화 키 교체

`TOKEN_ENCRYPTION_KEY`를 바꿀 때는 이전 키를 `TOKEN_ENCRYPTION_KEY_PREVIOUS`에 함께 두고, cron 단계 `token_key_rewrap`이 저장된 비밀값을 모두 새 키로 다시 봉인한 뒤에 이전 키를 지웁니다.
형식과 동시성 규칙은 [토큰 암호화 키 교체 spec](../specs/2026-11-24-token-key-rotation.md)에 있습니다.
운영 키를 바꾸는 일이므로 실행 전에 별도 승인을 받습니다.

1. 활성 버전이 #61 키링 코드를 포함하는지 확인합니다. `wrangler deployments status`로 활성 버전 ID를 읽고 `wrangler versions view <ID> --json`의 `workers/tag` 커밋이 #61 병합 커밋을 포함하는지 `git merge-base --is-ancestor`로 봅니다. 포함하지 않은 버전은 `TOKEN_ENCRYPTION_KEY_PREVIOUS`를 읽지 않으므로, 아래 4단계 뒤에 이전 토큰을 모두 열지 못합니다.
2. 지금 쓰는 키 값을 `TOKEN_ENCRYPTION_KEY_PREVIOUS`로 등록합니다. 두 이름이 같은 키를 가리키는 동안 `token_key_rewrap`은 돌지 않으므로 암호문도 동작도 바뀌지 않습니다.
3. 아래 조회를 실행해 지금 보이는 `kid`를 모두 기록하고 시각을 적어 둡니다. 이 `kid`는 이전 키의 식별자입니다. v1 행만 있으면 기록할 `kid`가 없습니다.
4. `openssl rand -base64 32`로 새 키를 만들어 안전하게 백업한 뒤 `TOKEN_ENCRYPTION_KEY`로 등록합니다. 2단계보다 먼저 하면 그 사이에 이전 토큰을 열 수 없는 구간이 생깁니다.
5. 다음 cron 실행 뒤 `scheduled_steps`의 `token_key_rewrap` 행을 읽습니다. `failure_code`는 성공한 뒤에도 남으므로, 상태는 `last_success_at`과 `last_failure_at` 중 늦은 쪽으로 판단합니다. 실패가 늦고 `failure_code`가 `not_configured`이면 `TOKEN_ENCRYPTION_KEY_PREVIOUS` 값이 32바이트 canonical base64가 아닌 것이며, 이때는 토큰 갱신, 구독 확인, 발송도 같은 이유로 실패하므로 바로 고칩니다.
6. 실패가 늦고 `failure_code`가 `token_key_rewrap_failed`이면 두 키 모두로 열 수 없는 행이 있는 것입니다. 해당 계정은 다시 연결하고 웹훅 서명 키는 교체해서, 그 행이 새 키로 바뀌거나 폐기되게 합니다. 이 단계가 실패하는 동안 cron 실행 전체가 실패로 기록되어 `cron_stale` 경보가 켜져 있으므로, 그동안 다른 cron 장애를 경보만으로 알아챌 수 없습니다.
7. 이전 키를 지워도 되는 조건은 네 가지를 모두 만족할 때입니다: 4단계에서 10분 이상 지난 뒤 관리자 연결에서 실행한 `SELECT count(*) FROM pg_stat_activity WHERE usename='auto_chatter_server' AND xact_start < '<4단계 시각 + 10분>'`이 0, `token_key_rewrap`의 `last_success_at`이 그 확인 뒤이고 `last_failure_at`보다 늦음, 아래 조회에 v1 행이 없음, 남은 `kid`가 하나이고 3단계에서 기록한 `kid`가 아님. 첫 조건은 4단계 전에 시작한 OAuth 콜백이 이전 키로 봉인한 토큰을 그 뒤에 저장하는 경우를 막습니다. 콜백의 공급자 호출과 DB 쿼리는 Worker 쪽에서 각각 10초 상한이 있으므로 10분 뒤에는 Worker 쪽 콜백이 끝나 있습니다. 그 콜백의 트랜잭션은 키 교체 뒤에 시작했더라도 모두 4단계 시각 + 10분 이전에 시작했으므로, 서버에서 아직 끝나지 않았다면 이 조회에 남습니다. 9단계의 사후 확인은 그래도 놓친 행을 위한 복구 경로입니다. 한 번 실행에 표마다 최대 500행을 다시 봉인하므로, 행이 많으면 여러 번의 실행을 기다립니다.
8. 7단계 조건을 확인한 뒤 `wrangler secret delete TOKEN_ENCRYPTION_KEY_PREVIOUS`로 이전 키를 지웁니다.
9. 1시간 뒤와 다음 날에 아래 조회를 다시 실행합니다. v1 행이나 새 키가 아닌 `kid`가 보이면 늦게 저장된 이전 키의 행이므로, 백업한 이전 키를 `TOKEN_ENCRYPTION_KEY_PREVIOUS`로 다시 등록하고 5단계부터 반복합니다. 이전 키의 백업은 이 확인이 끝날 때까지 지우지 않습니다.

```sql
SELECT 'token' AS kind,split_part(access_token_encrypted,'.',1) AS version,
  CASE WHEN access_token_encrypted LIKE 'v2.%' THEN split_part(access_token_encrypted,'.',2) END AS kid,count(*)
FROM instagram_connections WHERE access_token_encrypted IS NOT NULL GROUP BY 1,2,3
UNION ALL
SELECT 'signing_key',split_part(secret_encrypted,'.',1),
  CASE WHEN secret_encrypted LIKE 'v2.%' THEN split_part(secret_encrypted,'.',2) END,count(*)
FROM webhook_signing_keys WHERE retired_at IS NULL AND secret_encrypted IS NOT NULL GROUP BY 1,2,3
ORDER BY 1,2,3;
```

`kid`는 키에서 계산한 식별자이므로 키 값을 셸에 꺼내지 않아도 됩니다.
각 `wrangler secret put`과 `delete`는 커밋 태그가 없는 Worker 버전을 만들므로, 다음 자동 배포는 [마이그레이션 정지](#github-actions-자동-배포)에서 멈춥니다. 적용할 migration이 없는지 확인한 뒤 `migrations_applied`를 켜고 수동 실행합니다.
#61 이전 Worker 버전은 v2 봉투를 읽지 못합니다. 이 코드가 배포된 뒤 새로 연결하거나 갱신한 토큰과 새로 만든 서명 키는 v2이므로, 그 이전 버전으로 `wrangler rollback`하면 해당 계정의 발송과 웹훅 서명이 실패합니다. 저장된 값은 그대로이므로 #61 이후 버전으로 다시 배포하면 복구됩니다.
4단계 이전에 만든 Worker 버전으로는 `wrangler rollback`하지 않습니다. 되돌린 버전이 그 버전에 묶인 이전 secret 값을 쓰는지는 2026-11-24 Cloudflare 문서에서 확인하지 못했고, 그렇다면 새 키로 봉인한 행을 모두 열 수 없습니다. 코드를 되돌려야 하면 되돌릴 커밋을 지금 secret 그대로 다시 배포합니다.

### 백업 복구 훈련

2026-11-30에 정한 목표와 담당:

- RPO 24시간, RTO 4시간입니다. RTO에는 새 Supabase 프로젝트 준비, 복구, Hyperdrive 연결 변경, secret 등록, 배포가 들어갑니다.
- 운영 Supabase 프로젝트는 2026-12-01부터 Pro 플랜이 아니므로 두 경로에서 직접 뜨는 `public`과 `auth` 덤프를 사용합니다.
  두 경로 중 가장 최근에 복구할 수 있는 백업을 기준으로 RPO 24시간을 판단합니다.
  UTC 날짜마다 산출물이 한 개씩 있어도 생성 시각에 따라 백업 사이가 24시간을 넘을 수 있습니다.
- 주 경로: 비공개 저장소 `AndrewDongminYoo/auto-chatter-backup`의 GitHub Actions workflow가 같은 범위를 덤프합니다. 별도 Cloudflare Worker `auto-chatter-backup-trigger`가 cron으로 매일 03:17 KST와 06:17 KST에 이 workflow를 실행하고, workflow 자체의 `schedule`은 예비로 남깁니다. 그날 UTC 날짜의 백업이 이미 있으면 뒤의 실행은 덤프하지 않습니다.
  - 접속 역할 `auto_chatter_backup`은 `pg_read_all_data` 멤버이고 `BYPASSRLS`이며, 트랜잭션은 기본으로 읽기 전용이고 쓰기 권한이 없습니다. 접속 제한은 2개입니다. 비밀번호는 SCRAM 검증값으로만 등록했습니다. 원문은 그 저장소의 `production` environment secret과, 교체에 쓰려고 남긴 무시되는 `deploy/secrets/`의 로컬 사본에 있습니다.
  - 묶음은 공개 키로 `openssl cms`(AES-256-GCM) 암호화해 비공개 산출물로 14일 동안 둡니다. 개인 키는 runner와 저장소에 없고, 비밀번호 관리자에 둡니다. 개인 키가 없으면 이 경로의 백업은 열 수 없습니다. 복호화에는 OpenSSL 3 이상이 필요하며, macOS 기본 LibreSSL로는 열리지 않습니다.
  - GitHub의 `schedule` 실행은 늦어질 수 있어서(2026-12-01 회차는 약 21시간 늦었습니다) Cloudflare cron으로 시각을 정합니다. Worker는 그 저장소에만 Actions 권한이 있는 토큰을 쓰며, 토큰이 만료되면 `schedule`만 남으므로 만료 전에 교체합니다. 보조 경로도 유지합니다.
  - 새 public 테이블은 `pg_read_all_data`로 따로 권한을 주지 않아도 덤프됩니다. 백업 역할의 권한은 `deploy/supabase-access.sql`이 다루지 않습니다.
- 보조 경로: 2026-12-01부터 운영용 Mac의 예약 작업이 UTC 하루에 한 번 `public` 전체와 아래 [로그인 사용자 백업](#로그인-사용자-백업)의 `auth` 덤프를 뜹니다. Mac이 꺼져 있던 날은 다음에 켜졌을 때 그날 분을 뜨며, 꺼져 있던 동안의 날짜는 비게 됩니다.
  - 덤프를 검증한 뒤 묶음을 암호화해 iCloud Drive에 사본을 두고, 매번 복호화해 SHA-256을 원본과 비교한 다음에만 사본을 올립니다. 로컬과 사본 모두 최근 14일 분을 보존하며, 실패하면 macOS 알림과 로그를 남깁니다.
  - 사본의 암호화 비밀번호는 그 Mac의 login Keychain과 비밀번호 관리자에 둡니다. Keychain 항목은 동기화되지 않으므로, Mac을 잃으면 비밀번호 관리자의 사본으로만 백업을 열 수 있습니다.
  - migration 직전 덤프는 이 작업과 별개로 계속 뜹니다.
- `TOKEN_ENCRYPTION_KEY`의 보관 담당자는 운영자 한 명이고, 사본은 비밀번호 관리자에 둡니다. 키가 없으면 복구한 DB의 토큰을 열 수 없어 모든 계정을 다시 연결해야 합니다. 키를 바꾸면 비밀번호 관리자의 사본도 같은 날 바꿉니다.

migration마다 뜨는 백업은 `pg_dump -Fc --schema=public`이며 Supabase의 `auth` 스키마(로그인 사용자)는 들어 있지 않습니다.
이 백업만으로는 데이터와 스키마를 되살릴 수 있지만, 대시보드 로그인 계정은 되살릴 수 없습니다. `workspace_members.user_id`가 가리키는 사용자는 아래 [로그인 사용자 백업](#로그인-사용자-백업)으로 복구하거나, 같은 이메일로 다시 가입한 뒤 [작업 공간 소유자 지정](../../deploy/assign-workspace-owner.sql)으로 다시 묶어야 합니다.
분리된 환경에 복구할 때는 발송을 켜지 않고, 운영 데이터가 들어 있으므로 훈련이 끝나면 그 클러스터를 지웁니다.

1. PostgreSQL 17 클러스터를 새로 만들고 덤프가 참조하는 역할 `auto_chatter_server`, `anon`, `authenticated`, `service_role`, `supabase_admin`을 `NOLOGIN`으로 만듭니다. 없으면 기본 권한 복구에서 멈춥니다.
2. `ENCODING 'UTF8' TEMPLATE template0`으로 DB를 만들고 빈 `public` 스키마를 지웁니다(`DROP SCHEMA public`). 덤프가 `CREATE SCHEMA public`을 담고 있어서 지우지 않으면 첫 항목에서 멈춥니다.
3. `pg_restore --exit-on-error --single-transaction -d <대상>`으로 복구합니다.
4. 복구한 DB를 그 백업을 뜬 직전의 운영 조회 값과 비교합니다: 삭제 함수 세 개의 `md5(pg_get_functiondef(...))`, 주요 테이블 행 수, 모든 테이블의 RLS, 서버 역할의 DELETE 권한 0개, 토큰 봉투의 버전.
5. 백업 뒤에 적용한 migration이 있으면 `deploy/migrate-multi-user.sql`을 복구본에 실행하고, 결과를 적용 후 운영 조회 값과 비교합니다.
6. 같은 클러스터에 `db/schema.sql`과 `deploy/supabase-access.sql`을 한 트랜잭션으로 적용한 DB를 만들고, 두 DB의 `pg_dump --schema-only --schema=public --no-owner`를 줄 단위로 정렬해 비교합니다.

2026-11-30 훈련 결과(백업 `2026-11-30-migration-083/public-pre-083.dump`, 로컬 일회용 클러스터):

- 복구 1초, migration 실행기 재생 1초 미만. 오류 없이 끝났습니다.
- 복구본은 083 적용 전 운영 조회 값과 같았습니다: 삭제 함수 md5 세 개, 수신 메시지 25건, 테이블 66개 모두 RLS, 서버 역할 DELETE 0개, `anon` 조회 0개, 토큰 봉투 `v2.` 1개, 대기·발송 중·`unknown` 발송 행 0건.
- 실행기를 재생한 뒤에는 083 적용 후 운영 조회 값과 같았습니다: 삭제 함수 md5 세 개, `instagram_inbox_echoes`를 포함한 테이블 67개 모두 RLS, 서버 역할 DELETE 0개.
- `db/schema.sql`로 만든 DB와의 차이는 세 가지뿐이었습니다. 나중에 추가한 열의 순서, `AND`를 묶는 괄호만 다른 CHECK 식 3개, 그리고 운영에만 있는 Supabase 기본 권한(스키마 `USAGE`, 기본 권한, 함수 5개의 API 역할 실행 권한)입니다. 함수, 트리거, 정책, 인덱스의 본문은 같았습니다.
- 토큰 복호화는 확인하지 않았습니다. 운영 `TOKEN_ENCRYPTION_KEY`를 로컬로 꺼내지 않았기 때문입니다.
- 실제 장애 복구 시간에는 새 Supabase 프로젝트 준비, Hyperdrive 연결 변경, secret 등록, 배포, 로그인 사용자 복구가 더해지며 이번 훈련은 그 시간을 재지 않았습니다.

#### 정기 백업 실행 확인

2026-12-04에 두 백업 경로의 실행 이력과 암호화 산출물을 확인했습니다.

- 비공개 저장소의 수동 실행 `47003236461`은 12월 3일 00:28 UTC에 산출물을 올렸습니다.
  내려받은 ZIP의 SHA-256이 GitHub 기록과 일치했고, ZIP 무결성과 내부 파일의 CMS AES-256-GCM 형식도 확인했습니다.
  이 산출물의 복호화와 복구는 아직 확인하지 않았습니다.
- 12월 4일 03:17·06:17 KST의 `workflow_dispatch` 실행과 04:36 KST의 GitHub 예약 실행은 모두 12월 3일 UTC 산출물 한 개를 찾아 덤프를 건너뛰었습니다.
  시간이 겹칠 때는 전체 실행 상태와 함께 `backup` 작업 및 새 산출물 생성 여부를 확인합니다.
- 운영용 Mac의 예약 작업은 12월 1일부터 3일까지 UTC 날짜별로 완료됐고 iCloud Drive 사본도 확인했습니다.
  GitHub의 12월 1일과 2일 산출물은 약 30시간 47분 간격으로 올라왔고, 그 사이에 운영용 Mac의 12월 2일 사본이 생성됐습니다.

#### 로그인 사용자 백업

관리자 계정(`postgres.<project_ref>`)으로 Session pooler에 `sslmode=verify-full`로 접속하면 `auth` 스키마를 읽고 덤프할 수 있습니다.
`auth` 객체의 소유자는 `supabase_auth_admin`이므로 소유자와 권한은 덤프하지 않습니다.
덤프는 다른 백업과 같이 `deploy/secrets/backups/<날짜>-auth/`에 두고, 비밀번호 해시가 들어 있으므로 파일 권한을 600으로 둡니다.

1. 데이터: `pg_dump -Fc --data-only --table=auth.users --table=auth.identities`.
2. 구조: `pg_dump --schema-only --schema=auth --no-owner --no-privileges`. 복구 시험에 쓰고, 덤프를 뜬 시점의 `auth` 버전을 남기기 위해 같은 디렉터리에 둡니다.
3. 버전: `SELECT max(version) FROM auth.schema_migrations`를 덤프 옆에 적습니다.

`users`와 `identities`만 덤프하는 이유는 2026-12-01 운영 조회에서 `mfa_factors`, `sso_providers`, `saml_providers`, `one_time_tokens`가 모두 0행이었기 때문입니다.
세션(`sessions` 5행)과 refresh token은 다시 로그인하면 새로 생기므로 덤프하지 않습니다.
MFA나 SSO를 켜면 해당 테이블을 데이터 덤프에 추가합니다.

복구 시험은 일회용 클러스터에서 합니다: 구조 덤프를 적용하고, 데이터 덤프를 `pg_restore --data-only --no-owner --exit-on-error`로 넣은 뒤, 운영과 복구본에서 같은 지문을 비교합니다.
지문은 테이블별 행 수와, ID 순으로 정렬해 이은 문자열의 `md5`입니다(`users`는 ID·이메일·비밀번호 해시, `identities`는 ID·사용자 ID·provider).

2026-12-01 결과(`auth` 버전 `20261116120000`):

- 구조 적용과 데이터 복구가 오류 없이 끝났고, `users` 2행과 `identities` 2행의 지문이 운영과 같았습니다.
- 운영 `workspace_members` 3행 중 1행(혼자인 작업 공간의 owner)은 운영에서도 `auth.users`에 사용자가 없습니다. 복구본도 같은 상태이므로 비교 기준은 "멤버 3명 중 2명이 로그인 사용자와 이어짐"입니다.
- 그 작업 공간에는 멤버 행 말고 데이터가 없었습니다(작업 공간 범위 테이블 모두 0행, 연결 0개). 2026-12-01 11:36Z에 관리자 연결에서 `delete_workspace_data`로 작업 공간을 삭제했고, 멤버 1행과 작업 공간 행만 지워졌으며 `workspace_deletion_records`에 증적 1건이 남았습니다. 이후 비교 기준은 "멤버 2명 모두 로그인 사용자와 이어짐"입니다. 2026-12-19에 검수용 계정을 삭제한 뒤의 비교 기준은 "멤버 1명이 로그인 사용자와 이어짐"입니다([기록](2026-09-29-instagram-app-review-status.md#2026-12-19-검수용-계정-정리)).
- 그 로그인 사용자가 언제 어떻게 없어졌는지는 확인하지 못했습니다. 이 프로젝트의 `auth.audit_log_entries`는 0행이고, Auth 사용자를 지운 작업 기록은 없습니다.
- 이 시험은 운영 덤프의 로컬 복구 범위를 확인했습니다.
  새 Supabase 프로젝트의 관리자 계정으로 복구할 수 있는지는 아래 훈련에서 확인했습니다.

#### 새 Supabase 프로젝트의 Auth 복구 훈련

2026-12-04에 운영과 다른 Free 조직의 서울 리전에 격리 프로젝트를 만들었습니다.
대상 PostgreSQL은 17.12였고, `auth.schema_migrations`의 최신 버전은 12월 3일 운영 덤프와 같은 `20261116120000`이었습니다.
Session pooler에 TLS `verify-full`로 연결해 관리자에게 두 Auth 테이블의 `INSERT` 권한이 있고 새 프로젝트의 두 테이블이 비어 있음을 확인했습니다.

1. 운영 백업의 Auth 구조를 로컬 PostgreSQL 17 클러스터에 적용한 뒤 합성 이메일 계정과 연결된 이메일 식별자를 각각 한 행씩 만들었습니다.
2. 정기 백업과 같은 `pg_dump -Fc --data-only --table=auth.users --table=auth.identities`로 덤프를 만들었습니다.
   대상에서 합성 계정의 로그인 요청이 `invalid_credentials`로 거부되는 것을 확인한 뒤, 대상에 이미 있는 Auth 스키마에 `pg_restore --data-only --no-owner --exit-on-error --single-transaction`으로 데이터를 복구했습니다.
   두 행의 지문이 일치했고, 지문에 인증 시각을 넣을 때는 연결의 시간대 차이를 피하기 위해 UTC로 변환했습니다.
3. 복구한 계정의 기존 비밀번호로 새 세션이 발급됐고 Supabase의 `/auth/v1/user`가 원본과 같은 사용자 ID를 반환했습니다.
   로컬에서 실행한 애플리케이션의 `/api/auth/login`도 기존 비밀번호로 세션 쿠키를 발급했고, `/api/me`에서 같은 ID와 발송 비활성 상태를 확인했습니다.
   잘못된 비밀번호는 두 경로에서 모두 거부됐습니다.

이 훈련에는 운영 사용자 데이터가 들어가지 않았습니다.
운영 덤프를 사용한 로그인과 작업 공간 접근, Hyperdrive 전환과 배포를 포함한 전체 RTO 측정은 남아 있습니다.
[Supabase의 Auth 사용자 이전 안내](https://supabase.com/kb/troubleshooting/migrating-auth-users-between-projects)는 대상의 Auth 스키마를 사용하는 데이터 이전 방법을 설명합니다.

#### 최신 암호화 사본 복구와 롤백 호환성

2026-12-04에 운영용 Mac의 iCloud Drive 암호화 사본을 메모리에서 열었습니다.
덤프와 메타데이터 네 파일의 SHA-256이 로컬 사본과 일치했고, 덤프 세 파일의 SHA-256은 메타데이터에 적힌 값과도 일치했습니다.
같은 덤프의 `public`과 `auth`를 일회용 로컬 PostgreSQL 17 DB 한 곳에 복구했습니다.
복구는 약 1.6초 걸렸고 활성 작업 공간 멤버 2명은 모두 인증된 Auth 사용자와 이어졌습니다.
Auth 사용자와 이메일 식별자는 각각 2행, 활성 연락처 원장은 6행, 암호화 토큰은 1행이었습니다.
`public` 테이블 67개에 RLS가 켜져 있었고 서버 역할에 DELETE 권한이 있는 테이블은 0개였습니다.
`deploy/migrate-multi-user.sql`을 다시 실행한 뒤에도 이 결과는 유지됐습니다.

합성 키와 발송 데이터로 키 교체와 재전달을 검증했습니다.
선별한 Node·DB 테스트 71개와 `corepack pnpm test:cloudflare`의 테스트 106개가 통과했습니다.
Cron은 10분 넘게 `sending` 상태에 있던 비공개 답장을 `unknown`으로 바꿨습니다.
큐가 같은 알림을 다시 전달했을 때 발송 호출은 0회였습니다.
#406 직전 코드(`bd1bf1e`)는 v1 봉투를 열었고, 현재 코드는 키링으로 v1 봉투를 읽고 새 키로 봉인한 v2 봉투를 열었습니다.
이전 코드에 새 키를 주어도 v2 봉투는 열리지 않았고, 현재 코드에서도 이전 키만으로는 새 키로 봉인한 v2 봉투를 열 수 없었습니다.
[Cloudflare 버전 문서](https://developers.cloudflare.com/workers/versions-and-deployments/)에 따르면 secret 변경은 새 버전을 만듭니다.
[롤백 문서](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)에 따르면 이전 Worker 버전을 선택해도 연결된 데이터는 되돌아가지 않습니다.
따라서 키를 교체한 뒤 코드를 되돌릴 때는 #406 이후 커밋을 현재 키로 다시 배포하는 절차를 따릅니다.

합성 Auth 훈련용 Supabase 프로젝트는 삭제하고 목록에서 사라진 것을 확인했습니다.

#### 운영 백업으로 격리 환경 복구

2026-12-04에 운영 Worker의 `be35d74` 배포, 직전 버전 `6d7febae` 롤백, 새 버전 `06e1e8db` 복귀를 차례로 실행했습니다.
각 전환에서 대상 버전이 트래픽 100%를 받고 공개 스모크 35개가 통과했습니다.
복귀 뒤 Cron이 성공했고, 새 운영 Auth 세션으로 같은 작업 공간에 접근했습니다.
기존 Hyperdrive 바인딩과 발송 설정을 유지했습니다.

같은 날 12월 4일 운영 백업의 `public`과 Auth를 별도 Supabase 프로젝트에 복구했습니다.
공개 주소와 Cron이 없는 별도 Worker를 발송이 꺼진 상태로 배포했고, TLS `verify-full`과 캐시 비활성화를 적용한 새 Hyperdrive로 연결했습니다.
Worker가 서버 역할로 활성 멤버 2명과 원장 6행을 읽었습니다.
복구 토큰 1건은 보관한 키로 로컬에서 복호화됐고 다른 키로는 거부됐습니다.

복구 시작부터 환경 준비까지 5분 31초 걸렸습니다.
12월 5일 복구한 운영 계정으로 로그인해 새 Auth 세션이 기존 작업 공간 소유자와 연결된 것을 확인했습니다.
로그인, `/api/me`, 작업 공간 초기화와 멤버 목록 요청은 모두 200을 반환했습니다.
복구 시작부터 첫 소유자 로그인까지는 운영자 대기를 포함해 14시간 50분 43초였습니다.
이 훈련에서 로그인까지의 경과 시간은 4시간 복구 목표를 넘었습니다.
운영 서비스의 Hyperdrive 전환과 운영 암호화 키 교체 훈련은 남아 있습니다.

2026-12-09 정리: 이 훈련의 Supabase 프로젝트 `auto-chatter-61-recovery`, 같은 이름의 Hyperdrive와 Worker가 남아 있었습니다.
운영 백업 사본이 들어 있을 수 있으므로 세 자원을 삭제했고, 각 목록에서 사라진 것을 확인했습니다.
훈련이 끝나면 프로젝트, Hyperdrive, Worker, 큐를 모두 지우고 목록에서 사라진 것을 확인합니다.

#### 복구 시간 재측정

2026-12-09에 같은 범위를 로그인 시각을 미리 정하고 다시 측정했습니다.
절차와 설정은 측정 시작 전에 정했고, 이 준비 시간은 측정에 넣지 않았습니다.
백업은 운영용 Mac의 12월 9일 00:57Z 일일 덤프(`auth` 버전 `20261116120000`)를 썼으므로, 암호화 사본을 내려받아 여는 시간도 들어 있지 않습니다.

| 경과 | 단계                                                                  |
| ---- | --------------------------------------------------------------------- |
| 0:00 | 운영과 다른 Free 조직의 서울 리전에 새 프로젝트 생성 시작             |
| 0:40 | 관리자 연결 확인, 대상 `auth` 버전이 덤프와 같고 Auth 사용자 0명      |
| 0:50 | `auto_chatter_server`를 `LOGIN` 역할로 생성                           |
| 0:59 | Auth 두 테이블 데이터 복구                                            |
| 1:16 | `public` 복구(아래 첫 시도 실패 포함)                                 |
| 1:34 | 서버 역할로 연결하는 새 Hyperdrive 생성(캐시 비활성화, `verify-full`) |
| 2:19 | 별도 Worker 배포와 비밀값 등록 완료, 로그인 대기 시작                 |
| 5:04 | 첫 소유자 로그인(새 프로젝트의 첫 Auth 세션, 사용자는 작업 공간 멤버) |

복구 시작부터 첫 소유자 로그인까지 5분 4초 걸려 4시간 복구 목표 안에 들었습니다.
로그인은 운영자가 마쳤다고 알렸고, 새 프로젝트의 `auth.sessions`에서 그 시각의 세션을 확인했습니다. `/api/me`와 작업 공간 요청의 응답 코드는 따로 기록하지 않았습니다.

복구본은 12월 4일 기준값과 같았습니다: 테이블 67개 모두 RLS, 서버 역할의 DELETE 권한 0개, 활성 멤버 2명 모두 Auth 사용자와 연결, 활성 연락처 원장 6행.

Supabase 프로젝트에 `public`을 복구할 때 필요한 절차:

- 덤프의 `SCHEMA - public`과 `COMMENT - SCHEMA public` 항목은 새 프로젝트에 이미 있으므로 `pg_restore -l`로 만든 목록에서 뺍니다.
- `supabase_admin`의 `DEFAULT ACL` 세 항목(TABLES, SEQUENCES, FUNCTIONS)도 뺍니다. 관리자 계정은 이 기본 권한을 바꿀 수 없어 `permission denied to change default privileges`로 멈추며, 단일 트랜잭션 복구 전체가 롤백됩니다. 새 프로젝트에 같은 기본 권한이 이미 있습니다.
- ACL이 참조하는 제품 역할은 `auto_chatter_server` 하나이므로 복구 전에 만듭니다.
- 덤프를 만든 `pg_dump`와 같은 주 버전(17)의 `pg_restore`를 씁니다.

훈련용 Worker는 운영과 다른 이름의 설정 파일로 배포했습니다. 라우트, Cron, 큐 consumer가 없고 `SEND_ENABLED`는 `false`이며, 운영 큐가 아닌 전용 큐에 연결했습니다.
`TOKEN_ENCRYPTION_KEY`는 임의 값이어서 이번에는 토큰 복호화를 확인하지 않았습니다(12월 4일 훈련에서 확인).
훈련 뒤 프로젝트, Hyperdrive, Worker, 큐를 삭제하고 각 목록에서 사라진 것을 확인했습니다.
운영 서비스의 Hyperdrive 전환과 운영 암호화 키 교체 훈련은 남아 있습니다.

## 6. 운영 로그와 경보

지표·경보·로그 형식의 계약은 [운영 지표·경보 명세](../specs/2026-10-01-operations-health.md)가 소유합니다.
이 절은 Cloudflare에서 그것을 보는 방법만 다룹니다.

### Workers Logs 설정

`wrangler.json`의 `observability`로 Workers Logs를 켜고 표본 비율은 1(모든 호출)로 둡니다.
호출 로그(`logs.invocation_logs`)는 껐습니다. 문서는 호출 로그에 요청·응답 정보가 들어간다고만 설명하고 쿼리 문자열을 가리는지 밝히지 않는데, `/api/instagram/callback`의 쿼리에는 OAuth 인증 코드가 들어 있기 때문입니다.
그래서 Workers Logs에는 `logOperation`이 남긴 허용 필드 줄만 남습니다. 호출 로그를 끈 상태에서 처리되지 않은 예외가 어떻게 기록되는지는 문서에서 확인하지 못했습니다.
설정은 `corepack pnpm build:cloudflare`(dry run)로 검증했으며 배포는 하지 않았습니다.

2026-10-01에 확인한 [Workers Logs 문서](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)의 수치입니다.

| 항목            | Workers Free                             | Workers Paid                            |
| --------------- | ---------------------------------------- | --------------------------------------- |
| 보존 기간       | 3일                                      | 7일                                     |
| 포함 이벤트     | 하루 200,000건                           | 월 2,000만 건, 초과 시 100만 건당 $0.60 |
| 로그 한 건 크기 | 256 KB 초과분 잘림                       | 같음                                    |
| 계정 일일 한도  | 50억 건, 넘으면 그날 남은 시간은 1% 표본 | 같음                                    |

각 로그 줄은 `logOperation`이 쓰는 JSON 문자열 한 줄입니다. 문서는 JSON 형식 로그를 권장하고 `console.log`에 넘긴 객체의 필드를 추출하는 예만 보여 주며, JSON 문자열 메시지의 필드도 추출하는지는 밝히지 않습니다. 아래 키 필터가 동작하는지는 배포 뒤 Query Builder에서 확인해야 합니다.
로그는 Cloudflare 계정에서 Workers를 볼 수 있는 사람이 조회하며, 이 서비스는 따로 접근 범위를 두지 않습니다. 로그 줄에는 본문·토큰·이메일이 없으므로 보존 기간 안의 조회 권한만 계정 멤버 관리로 통제합니다.

### 검색

[Query Builder 문서](https://developers.cloudflare.com/workers/observability/query-builder/)(2026-10-01 확인)대로 대시보드의 Workers & Pages에서 Observability를 열고 키·연산자·값으로 거릅니다.

- 경보: `code`가 `alert_`로 시작하는 줄. `event`가 `alert_started`이면 시작, `alert_cleared`이면 해제, `alert_new_occurrence`이면 켜진 `alert_unknown_outcome` 동안 새로 생긴 `unknown`입니다.
- Cron 단계 실패: `event = cron_step_failed`, 단계는 `step`, 원인 분류는 `code`입니다. `campaign_start`에서 같은 실행의 두 번째 이후 부분 실패는 `event = cron_step_part_failed`이고 부분 이름은 `part`입니다. DB 연결 풀 열기·닫기 실패는 `event = cron_run_failed`, 단계 결과나 `cron` 행 기록 실패는 `event = cron_step_record_failed`·`cron_record_failed`입니다.
- Queue 발행 실패: `event = queue_publish_failed`. 이후 Cron의 `wake` 단계가 복구합니다.
- 한 요청이나 한 Cron 실행의 줄 모음: 같은 `correlation_id`. 웹훅·API는 응답의 `cf-ray` 값과 같습니다.
- 한 연결의 줄: `connection_id`.
- Instagram 계정 연결 실패(`{"error":"instagram_connection_failed"}` 등): 실패 응답의 `cf-ray`와 같은 `correlation_id`나 실패한 시각 전후의 `event = instagram_oauth_provider_failed` 줄을 찾으면 `code`가 실패한 단계와 Meta 응답 분류를 알려 줍니다(형식은 [운영 지표·경보 명세](../specs/2026-10-01-operations-health.md#로그)).

### 알림 연결

2026-10-01에 확인한 [Cloudflare Notifications 목록](https://developers.cloudflare.com/notifications/notification-available/)에는 Workers 로그 검색 결과나 로그 필드로 보내는 알림 종류가 없었습니다.
[Workers Issues](https://developers.cloudflare.com/workers/observability/issues/)(공개 베타, 2026-10-01 확인)는 오류 로그와 처리되지 않은 예외를 이슈로 묶고 자동화로 웹훅·채팅 등에 보낼 수 있다고 설명하지만, `observability.issues.enabled`에는 Wrangler 4.134.0 이상이 필요하고 이 저장소는 4.116.0이므로 켜지 않았습니다.
경보는 지금은 대시보드의 운영 상태 영역과 위의 로그 검색으로 확인합니다. 외부 알림을 붙이려면 Wrangler를 올려 Issues를 켜고 `alert_started`·`alert_new_occurrence`·`cron_step_failed`·`cron_step_record_failed`·`cron_record_failed`·`cron_run_failed` 줄을 대상으로 자동화를 만드는 작업을 별도로 승인받아 진행합니다. 이 PR은 클라우드 리소스를 만들지 않았습니다.

### 장애 대응

- Queue 발행 실패(`queue_publish_failed`): 답장은 DB에 남아 있습니다. 다음 Cron의 `wake`가 다시 알리므로, 1분 안에 같은 연결의 `queue_message_failed`나 `cron_step_failed`(`step = wake`)가 이어지지 않는지 봅니다.
- DB 장애(`database_unavailable`·`connection_unavailable`, 오류 코드가 없는 연결 시간 초과는 `unexpected_error`): 매 Cron 실행의 `cron_step_failed`와 `cron_step_record_failed`가 단계마다 남고 Cron이 실패합니다. 이 동안에는 경보 상태를 DB에 쓸 수 없으므로 화면도 열리지 않을 수 있습니다. Hyperdrive와 Supabase 상태를 먼저 확인합니다.
- 발송 제한: 화면의 연결 행에 일시 중지 끝 시각이 보이며, 그 연결의 답장은 그때까지 큐 지연에서 빠집니다. 끝난 뒤에도 `oldest_pending`이 켜지면 Queue 소비를 확인합니다.
- 토큰 갱신 실패(`cron_step_failed`, `step = token_refresh`, `code = token_refresh_failed`): 동작은 [운영 상태 명세](../specs/2026-10-01-operations-health.md)의 정기 작업 기록 절을 따릅니다. 같은 연결 시도가 며칠 연속 실패하면 그 작업 공간에 계정 재연결을 안내합니다.
- Instagram 계정 재연결: 서비스 대시보드(`/app/`)의 "계정 연결"로만 합니다. Meta 앱 대시보드에서 계정을 추가하면 서비스 토큰은 그대로이고 계정의 웹훅 구독 필드만 바뀔 수 있습니다. 연결 전에 `wrangler secret list`에 `INSTAGRAM_INTERNAL_EMAILS`가 있는지, Meta 앱 역할에서 그 계정의 Instagram 테스터 초대가 수락됐는지 확인합니다. 초대가 "대기 중"이면 장기 토큰 교환이 `instagram_oauth_provider_failed`(`long_lived_exchange_http_400_igapiexception_100`)로 실패합니다. 연결 뒤에는 연결 행의 새 `token_obtained_at`·`active`·토큰 저장과, 계정의 `subscribed_apps`에 `comments`·`messages`·`messaging_postbacks`·`messaging_seen`이 모두 있는지 확인합니다.
- Cron 복구: 다음 성공한 Cron이 `alert_cleared`(`code = alert_cron_stale` 등)를 남기고 화면의 마지막 정기 작업 성공 시각이 갱신됩니다.
- `unknown_outcome`: 결과 미확인 답장은 자동 재시도하지 않습니다. 위의 5절대로 일괄 pending으로 되돌리지 않습니다.

## 검증 경계

### 최초 배포 당시 확인

아래 리소스·권한 조회와 테스트 건수는 다중 사용자 전환 이전의 최초 배포 기록입니다.
현재 스키마의 권한과 OAuth·사용자 격리는 배포 전환 절차에서 다시 확인해야 합니다.

로컬 workerd 테스트는 pg TCP 연결, 서명, Queue·Cron 호출, 전용 서버 역할의 로그인과 RLS 적용을 확인합니다.
Graph 응답은 테스트용이며 외부 네트워크 호출을 대신 처리합니다.
실제 Hyperdrive 생성 시 Supabase Direct 연결과 서버 역할 인증에 성공했고, 반환된 설정에서 캐시 비활성화와 `verify-full`을 확인했습니다.
Supabase에서 제품 테이블 5개의 RLS, 서버 역할의 SELECT·INSERT·UPDATE 허용 및 DELETE 차단, API 역할 3개의 SELECT 차단을 조회했습니다.
Worker 배포 명령은 Queue 생산자·소비자와 매분 Cron 등록을 확인했습니다.
공개 HTTPS 요청에서 루트의 404를 확인했습니다.
웹훅은 최초 secrets 미등록 상태에서 503을 반환했고, 두 secrets 등록 후 잘못된 검증 토큰과 서명 없는 요청을 403으로 거부했습니다.
이는 거부 동작의 검증이며 정상 토큰으로 구독 확인에 성공했거나 실제 Meta 서명을 검증했다는 증거는 아닙니다.
이후 제가 대시보드 테스트를 전송한 직후 웹훅 POST 한 건이 HTTP 200으로 처리됐고 오류 로그·예외는 없었습니다.
이 요청은 서버의 서명 검사와 파서를 통과했지만, 원문을 기록하지 않았으므로 댓글 포함 여부와 DB 처리 경로는 이 로그만으로 단정하지 않습니다.
별도 DB 조회에서 workspace·연결·규칙·이벤트·outbox가 모두 0건임을 확인했으며, 이 테스트로 댓글 저장을 검증했다고 간주하지 않습니다.
이후 수신 연결을 등록하고 실제 테스트 댓글 저장을 2026-09-26에 확인했습니다.
실제 Cron 복구 실행, Meta 발송 권한과 실발송은 아직 검증하지 않았습니다.

2026-09-26 로컬에서 타입 검사, 기존 단위 테스트 46건, 기존 PostgreSQL 테스트 36건, Cloudflare 관련 테스트 15건, Docker 이미지 빌드를 통과했습니다.
발송 안전성과 DB 접근 권한에 대한 독립적 정적 리뷰를 수행했고, 비활성 연결의 정체·API 역할 권한 잔존·기존 역할 소유권 우회를 수정한 뒤 두 리뷰 모두 승인됐습니다.
