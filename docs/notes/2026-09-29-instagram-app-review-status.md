# Instagram App Review와 추가 사용자 검증 기록

## 2026-09-29 읽기 전용 확인

개인 Meta 개발자 대시보드에서 메인 앱 `AutoChatter` (`1802833180713730`)는 게시됨으로 표시됐습니다.
Instagram OAuth 앱 `AutoMessage - IG` (`1822350878757042`)의 `instagram_business_basic`, `instagram_business_manage_comments`, `instagram_business_manage_messages`는 각각 테스트 준비 완료로 표시됐습니다.
이 화면에서 Standard 또는 Advanced Access 승인과 App Review 제출·완료 상태는 확인하지 못했습니다.
따라서 앱 역할이 없는 사용자의 연결 권한은 아직 미확인입니다.

Instagram 로그인 API 설정에서 `ai.you.wanted`의 계정별 Webhook 구독 스위치는 켜져 있었습니다.
별도 Instagram 제품의 Webhooks 필드 목록에서는 `comments`, `messages`, `messaging_postbacks`가 각각 구독 취소됨으로 표시됐습니다.
두 화면의 의미와 실제 배송 관계는 이 조회만으로 확정할 수 없습니다.
기존 댓글 수신 기록을 이 화면 차이만으로 무효로 보거나, 일반 사용자 구독 성공으로 확대 해석하지 않습니다.

[Meta의 Instagram API with Instagram Login 컬렉션](https://www.postman.com/meta/workspace/instagram/documentation/23987686-9386f468-7714-490f-9bfc-9442db5c8f00)에 나오는 권한 이름을 코드의 OAuth 요청 범위와 대조했습니다.
운영 정책 페이지는 [서비스 약관](https://auto-chat.donminzzi.kr/service), [개인정보처리방침](https://auto-chat.donminzzi.kr/privacy), [데이터 삭제](https://auto-chat.donminzzi.kr/data-deletion)이며 이 날짜의 공개 GET 요청에 각각 200을 확인했습니다.

## 심사 설명과 시연 순서

서비스는 전문 계정 소유자가 Instagram으로 로그인해 계정을 연결하고, 자신의 게시물에 댓글 조건·첫 DM·필요한 경우 팔로우 확인 뒤의 후속 메시지를 설정하는 자동화 도구입니다.
`instagram_business_basic`은 연결한 전문 계정과 게시물을 확인하는 데, `instagram_business_manage_comments`는 댓글 이벤트 및 비공개 답장을 처리하는 데, `instagram_business_manage_messages`는 수신 DM과 허용된 응답을 처리하는 데 사용합니다.
운영 화면은 연결·규칙·연락처·인박스·처리 내역을 제공하며, 사용자는 연결을 해제하고 데이터 삭제를 요청할 수 있습니다.

심사 영상은 다음 화면을 실제 계정과 테스트 데이터로 연속 녹화합니다.

1. 서비스 로그인과 Instagram 전문 계정 OAuth 권한 동의.
2. 연결한 계정의 게시물 선택, 댓글 키워드·첫 DM 규칙 설정, 수신·발송 스위치 확인.
3. 다른 테스트 계정의 댓글과 실제 비공개 답장, 확인 응답 및 후속 메시지.
4. 인박스에서 수신·수동 응답, 계정 연결 해제, 정책·삭제 안내 페이지.

영상은 아직 녹화하지 않았고 Meta 심사도 제출하지 않았습니다.
녹화 전에는 각 시나리오가 현재 앱 권한과 전송 정책에서 실제로 가능한지 다시 확인해야 합니다.
검수 설명과 화면은 실제로 시연한 동작만 제출합니다.

## 남은 실계정 검증

- 앱 역할이 없는 별도의 Instagram 전문 계정으로 OAuth 연결과 권한 동의를 확인합니다.
- 연결된 계정의 Webhook 구독 응답과 실제 `comments`·`messages`·`messaging_postbacks` 이벤트를 확인합니다.
- 기존 연결과 별개로 댓글 중복, 첫 DM의 허용된 발송, 버튼 응답, 팔로우 상태 확인 불가를 구분해 기록합니다.
- 테스트 계정의 연결을 해제하고 이후 수신·발송이 멈추는지 확인합니다.
- Meta 대시보드에서 각 권한의 실제 Access 등급과 App Review 결과를 확인한 뒤 일반 사용자 연결 공개 여부를 결정합니다.

실계정 연결·설정 변경·발송은 아직 이 기록에서 완료로 표시하지 않습니다.
관련 제품 계약은 [일반 사용자 연결 공개 조건](../specs/2026-09-29-instagram-public-access.md)에 있습니다.

## 2026-11-28 읽기 전용 확인과 제출 준비

### 대시보드 상태

개인 Meta 개발자 대시보드의 메인 앱 `AutoChatter`(`1802833180713730`)를 읽기만 했습니다.

- 앱 게시 상태는 "게시됨"이고, 이용 사례는 "Instagram에서 메시지 및 콘텐츠 관리" 하나입니다.
- 서비스가 OAuth로 요청하는 세 권한(`src/app/instagram-oauth.ts`)은 모두 "테스트 준비 완료"이며, 화면의 API 호출 수는 `instagram_business_basic` 515, `instagram_business_manage_comments` 33, `instagram_business_manage_messages` 44였습니다.
- 이용 사례 화면은 "Instagram 권한에 대한 고급 액세스 권한을 얻으려면 앱 검수를 완료하세요"라고 안내했습니다. 세 권한 모두 고급 액세스가 아닙니다.
- 앱 검수 화면은 "제출되지 않음"이고, 새 요청 초안에 Human Agent, `instagram_business_basic`, `instagram_business_manage_messages`, `instagram_business_content_publish`, `instagram_business_manage_insights`, `instagram_business_manage_comments`가 들어 있었습니다.
- 기본 설정에는 개인정보처리방침(`/privacy`), 서비스 약관(`/service`), 데이터 삭제(`/data-deletion`) URL이 운영 주소로 들어가 있었고, 세 URL은 이날 공개 GET에 200을 돌려줬습니다. 카테고리는 "비즈니스용 Messenger 봇"입니다.
- 비즈니스 인증 상태는 이 화면들에서 확인하지 못했습니다.

### 제출 범위

- 초안에서 서비스가 쓰지 않는 `instagram_business_content_publish`, `instagram_business_manage_insights`와 Human Agent를 빼고, 코드가 요청하는 세 권한만 제출합니다. 쓰지 않는 권한의 요청은 거절 사유가 됩니다.
- Human Agent는 24시간이 지난 대화에 상담원이 7일까지 답하는 기능입니다. 지금 수동 답장은 24시간 창 안에서만 보내므로 이번 제출에 넣지 않습니다.

### 권한별 사용 설명 초안

`instagram_business_basic`:

> AutoChatter lets an Instagram professional account owner automate replies to comments and direct messages on their own account. After the owner logs in with Instagram, we read the account's ID and username to show which account is connected, and we read the account's own media (ID, caption, media type, image or thumbnail URL, permalink, timestamp) so the owner can choose the post that a comment rule applies to. We do not read other accounts' profiles or media.

`instagram_business_manage_comments`:

> The owner creates a rule for one of their own posts (keywords to match, words to exclude, and a first message). We receive comment webhooks for the connected account, match the comment text against the owner's rules, and send one private reply to the commenter for a matching comment, within the seven days Meta allows. We store the comment ID, the commenter's ID and username and the comment text to prevent duplicate replies and to show the owner a history. We never post public replies, hide or delete comments.

`instagram_business_manage_messages`:

> We use the messaging permission for three things on the connected account only: (1) after the private reply, we receive the commenter's reply or button tap and send the follow-up message the owner configured; (2) the owner can start an automated flow when someone sends a direct message that matches a keyword; (3) the owner's team can read received messages in the AutoChatter inbox and send a manual reply inside the 24-hour messaging window. Every send is checked just before it is made against the 24-hour window, the recipient's opt-out and the owner's pause and handoff settings. Message text is kept so the owner can read the conversation, and the owner can delete a person's or the whole account's data from the settings page.

### 영상 장면 순서 초안

한 영상에 세 권한을 순서대로 보여 줍니다. 각 장면은 운영에서 실제로 되는 동작만 녹화합니다.

1. `https://auto-chat.donminzzi.kr/app/`에 로그인하고, "계정"에서 Instagram으로 로그인해 세 권한에 동의합니다. 연결된 계정의 사용자명이 나오는 것을 보여 줍니다(`instagram_business_basic`).
2. "자동화"에서 연결한 계정의 게시물을 고르고, 키워드·첫 DM 규칙을 저장합니다(`instagram_business_basic`).
3. 다른 Instagram 계정으로 그 게시물에 키워드 댓글을 달고, 휴대폰에서 비공개 답장이 도착하는 것과 대시보드의 처리 내역을 보여 줍니다(`instagram_business_manage_comments`).
4. 같은 계정이 답장하거나 버튼을 누르면 후속 메시지가 오는 것을 보여 줍니다(`instagram_business_manage_messages`).
5. "인박스"에서 받은 DM을 열고, 상담을 시작해 수동 답장을 보내고, 휴대폰에서 받는 것을 보여 줍니다(`instagram_business_manage_messages`).
6. "계정"의 연결 해제와 "설정"의 데이터 삭제, 정책 페이지 세 개를 보여 줍니다.

### 심사관이 앱을 쓰는 방법

- 운영은 `INSTAGRAM_PUBLIC_CONNECT_ENABLED=false`이므로, `INSTAGRAM_INTERNAL_EMAILS`에 있는 확인된 이메일만 Instagram 계정을 연결할 수 있습니다([공개 접근 명세](../specs/2026-09-29-instagram-public-access.md)).
- 심사관이 직접 연결해 보려면 심사용 대시보드 계정을 하나 만들고 그 이메일을 `INSTAGRAM_INTERNAL_EMAILS`에 더해야 합니다. 아니면 영상과 설명만으로 제출합니다.
- 발송은 운영에서 꺼져 있으므로(`SEND_ENABLED=false`), 심사관이 보내기를 시험하는 동안에는 발송 창을 열어야 합니다.

### 정한 것

- 2026-11-28에 초안에서 Human Agent, `instagram_business_content_publish`, `instagram_business_manage_insights`를 뺐습니다. 초안에는 `instagram_business_basic`, `instagram_business_manage_messages`, `instagram_business_manage_comments`만 남아 있고, 상태는 "제출되지 않음"입니다.
- 심사관용 대시보드 계정은 만들지 않고, 실제 계정으로 녹화한 영상과 사용 설명만으로 제출합니다. 운영의 공개 연결과 발송 설정은 바꾸지 않습니다. 심사관이 직접 시험하겠다고 하면 그때 계정을 준비합니다.

### 남은 일

- 영상 녹화(제 휴대폰과 다른 Instagram 계정이 필요하고, 장면 3~5는 발송 창이 필요합니다).
- 비즈니스 인증 필요 여부와 현재 상태.
- 제출 자체(제 Meta 계정으로 남는 행동).

## 2026-11-29 영상 녹화

### Meta의 화면 녹화 요건

2026-11-28에 [화면 녹화 안내](https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings)와 [Instagram 플랫폼 앱 검수](https://developers.facebook.com/docs/instagram-platform/app-review)를 읽었습니다.

- 로그아웃 상태에서 로그인까지의 전체 흐름, Instagram 로그인 버튼과 권한 동의 흐름 전체, 그리고 각 권한을 쓰는 기능을 보여 줘야 합니다. 녹화에서 권한의 필요가 보이지 않으면 그 권한은 승인되지 않습니다.
- 오디오는 넣지 않습니다. UI가 영어가 아니면 자막이나 설명을 붙입니다.
- Instagram 쪽 안내는 권한마다 스크린캐스트를 올리는 방식입니다. 한 영상으로 여러 권한을 다뤄도 되는지, 파일 형식·용량·길이 제한은 두 문서에 없었습니다.

### 녹화와 발송 창

대시보드와 다른 프로필의 웹 Instagram(제 다른 계정)을 한 화면에 두고 Mac 화면 녹화로 한 번에 찍었습니다. 파일은 8분 20초, 1386×1426, H.264이고 오디오 트랙이 없습니다.

| 시각(UTC) | 영상 위치 | 내용                                                          |
| --------- | --------- | ------------------------------------------------------------- |
| 10:46:22  | 0:00      | 녹화 시작. 로그아웃 상태의 대시보드 로그인                    |
| 10:49:55  | 3:33      | `11ebbff`를 `--var SEND_ENABLED:true`로 배포(버전 `7b404c1c`) |
| 10:50:37  | 4:15      | 키워드 `리플릿` 댓글에 대한 비공개 답장 `sent`                |
| 10:51:17  | 4:55      | 확인 응답 뒤 후속 메시지 발송 시작, `sent`                    |
| 10:53:31  | 7:09      | 인박스 상담 전환 중 수동 답장 `sent`                          |
| 10:55:17  | 녹화 뒤   | 기본값으로 다시 배포해 발송을 끔(버전 `2d524d69`)             |

- 영상 위치는 녹화 시작 시각과 DB의 `sent_at`·발송 시작 시각의 차이입니다. 화면의 표시 시각과 몇 초 차이가 날 수 있습니다.
- 준비 단계에서 Deploy 워크플로를 끄고(`11ebbff`의 자동 배포 뒤, 진행 중인 실행 없음), 팔로우 조건 규칙 `커서`를 잠시 껐습니다. 시연 규칙 `리플릿`은 녹화 중 대시보드에서 새로 만들었습니다.
- 발송이 켜져 있던 동안 나간 것은 위 세 건뿐이고(DM 플로 0건), 세 건 모두 Meta 메시지 ID가 기록되었습니다. 끈 직후 대기 중인 발송 행은 0건이었고, 상담 전환은 해제(`active=false`)되어 있었습니다.
- 녹화 뒤 `리플릿` 규칙을 끄고 `커서` 규칙을 다시 켰습니다. 그사이 `main`이 움직이지 않았음을 확인하고 Deploy 워크플로를 다시 켰습니다.

### 녹화에 빠진 것

15초 간격과 처음·마지막 30초의 2초 간격 프레임으로 확인했습니다.

- 장면 1의 Instagram 로그인과 권한 동의 화면이 없습니다. 영상은 대시보드 이메일 로그인 뒤 바로 자동화 화면으로 갑니다. Meta 요건에 따라 이 흐름은 따로 찍어 붙여야 합니다.
- 정책 페이지 세 개(`/privacy`, `/service`, `/data-deletion`)가 나오지 않습니다. 계정 화면의 연결 해제 버튼은 나옵니다.
- 영어 자막은 아직 없습니다.

두 장면은 발송이 필요 없으므로 발송 창 없이 따로 찍을 수 있습니다.
이미 연결된 계정을 다시 연결할 때 Instagram이 동의 화면을 보여 주는지는 확인하지 않았습니다.

### 영어 자막 초안

| 장면 | 자막                                                                                                                  |
| ---- | --------------------------------------------------------------------------------------------------------------------- |
| 1    | The owner logs in and connects their Instagram professional account. The app shows the connected username.            |
| 2    | The owner picks one of their own posts and sets a keyword and the first private reply.                                |
| 3    | A follower comments with the keyword. The app sends one private reply, and the history shows it was accepted by Meta. |
| 4    | The follower taps the button. The app receives the reply and sends the configured follow-up message.                  |
| 5    | The owner reads the conversation in the inbox and sends a manual reply within the 24-hour window.                     |
| 6    | The owner can disconnect the account and delete data. Privacy policy, terms and data deletion pages.                  |

### 보충 녹화

같은 날 55초짜리 보충 영상을 찍었습니다(1260×1426, 오디오 없음).

- 0:00~0:18에 개인정보처리방침, 데이터 삭제 안내, 서비스 이용약관 페이지가 나옵니다.
- 0:18~0:42에 계정 화면의 "계정 연결"에서 Instagram 동의 화면을 거쳐 대시보드로 돌아옵니다.
- 동의 화면은 첫 동의 화면이 아니라 "이전에 연결하셨습니다. 계속 공유하시겠어요?"라는 재동의 화면이고, 세 권한의 이름이 나오지 않습니다. 첫 동의 화면을 띄우려면 Instagram에서 앱 권한을 제거해야 하는데, 그러면 앱 해제 처리가 연결을 비활성으로 바꾸고 이 연결의 댓글 규칙을 모두 끕니다(`disconnectInTransaction`). 그래서 재동의 화면으로 제출하기로 했습니다.
- 동의 화면의 앱 이름은 Instagram 앱 이름인 "AutoMessage - IG"입니다.
- 이 재연결로 12:45:58Z에 새 토큰을 받았고(만료 2027-01-28), 웹훅 구독 확인을 통과했습니다. 재연결은 계정 발송 설정을 끄므로(`instagram-oauth.ts`의 연결 저장) 계정 발송 설정이 `false`가 되었고, 다음 발송 창 때 다시 정하기로 하고 꺼 두었습니다. 댓글 규칙은 바뀌지 않았습니다.

검수자에게 보일 설명에 다음 문장을 넣습니다.

> The consent screen in the video is Instagram's re-consent screen, because this test account had connected the app before. AutoMessage - IG is the Instagram app name of AutoChatter. The app requests exactly instagram_business_basic, instagram_business_manage_comments and instagram_business_manage_messages.

### 남은 일(2026-11-29)

- 본 영상과 보충 영상을 합치고 영어 자막을 넣습니다.
- 비즈니스 인증 필요 여부와 현재 상태.
- 제출.

## 2026-11-30 제출 준비

- 두 영상을 ffmpeg로 이어 붙이고, ImageMagick으로 만든 영어 자막 띠 11개를 덧씌웠습니다(9분 15초, 1386×1426, 30fps, 오디오 없음). 순서는 대시보드 로그인, 재동의 화면, 본 영상의 나머지, 정책 페이지입니다. 자막 구간은 DB의 발송 시각을 기준으로 잡고, 구간마다 프레임을 뽑아 화면과 맞는지 확인했습니다.
- 앱 검수 화면에서 "다음"을 눌러 제출 양식을 열었습니다. 양식은 인증, 앱 설정, 허용되는 사용 방법, 데이터 처리, 검수자 지침의 다섯 단계이고, 앱 설정만 완료 상태였습니다.
- 인증 단계는 앱에 연결된 비즈니스 포트폴리오의 인증이 "완료되지 않음"이라 막혀 있습니다. 이전에 신청한 인증이 반려되어 2026-11-30에 다시 신청했습니다.
- `instagram_business_basic` 안내는 검수자가 자기 Instagram 프로페셔널 계정을 연결할 수 있도록 앱 로그인 정보를 달라고 하고, Instagram 계정 로그인 정보는 주지 말라고 합니다. 그래서 2026-11-28에 정한 "영상과 설명만으로 제출"을 바꿔, 검수용 대시보드 계정을 하나 만들고 그 이메일을 `INSTAGRAM_INTERNAL_EMAILS`에 더했습니다(Worker 버전 `9d3d3b4c`, `SEND_ENABLED`와 `INSTAGRAM_PUBLIC_CONNECT_ENABLED`는 `false`). 이 계정은 자기 작업 공간을 소유하며 연결이 없고, 계정 화면의 "계정 연결" 버튼이 켜진 것을 확인했습니다.
- `instagram_business_manage_comments` 안내는 자동화가 설정된 게시물 링크와 키워드를 달라고 하고, 비공개 답장이 30초 안에 받은 메시지함에 나타나야 한다고 합니다. 그래서 검수 기간 동안 운영 발송을 켜 두기로 했습니다. 제출 직전에 Deploy 워크플로를 끄고 `SEND_ENABLED=true`로 배포한 뒤 `ai.you.wanted`의 계정 발송 설정과 시연 규칙 `리플릿`을 켭니다. 그동안 다른 켜진 규칙도 실제 댓글에 답합니다.
- `instagram_business_manage_comments`의 필수 API 테스트 호출은 "완료됨"이었습니다.
- 데이터 처리 단계는 데이터 처리자, 데이터 책임자와 국가, 지난 12개월 국가 보안 요청, 공공 기관 요청 정책을 묻습니다.

### 제출

2026-11-30 약 01:58Z에 세 권한(`instagram_business_basic`, `instagram_business_manage_messages`, `instagram_business_manage_comments`)을 제출했습니다. 앱 검수 화면의 상태는 "검토 진행 중"이고, Meta는 대부분 20일 이내에 검토한다고 안내합니다.

- 비즈니스 포트폴리오 인증은 다시 신청한 뒤 완료되어, 인증 단계가 통과했습니다.
- 권한마다 사용 설명과 시험 단계(영어), 영상, 허용되는 사용 방법 준수 동의를 넣었습니다. 세 권한에 같은 영상을 올렸습니다.
- 데이터 처리 답변: 처리자는 Supabase(IT 솔루션, 대한민국)와 Cloudflare(IT 솔루션, 대한민국·미국), 책임자는 donminzzi lab(대한민국), 지난 12개월 국가 보안 요청은 없음, 공공 기관 요청 정책은 "해당 사항 없음"입니다. Cloudflare의 처리 국가는 Worker가 요청을 받은 위치에서 실행되므로 확정할 수 없어, 대시보드 요청과 Meta 웹훅의 주된 출발지를 적었습니다.
- 검수자 지침 단계를 열기 위해 앱 기본 설정에 플랫폼 "웹사이트"(`https://auto-chat.donminzzi.kr/`)를 추가했습니다. 지침에는 접근 방법과 A~D 시험 단계를 적고, Facebook 로그인 통합은 "아니요"로 답했습니다. 테스트 로그인 정보에는 검수용 대시보드 계정을 넣었습니다.
- 시연 게시물은 `ai.you.wanted`의 `리플릿` 규칙이 걸린 게시물이고, 키워드는 `리플릿`입니다.

### 검수 기간의 운영 상태

검수자가 시연 게시물에 댓글을 달면 30초 안에 비공개 답장이 가야 하므로, 검수 기간에는 발송을 켜 둡니다.

- 2026-11-30 01:15:49Z에 Deploy 워크플로를 끄고 `05fc627`을 `--var SEND_ENABLED:true`로 배포했습니다(버전 `e59ecbea`). `INSTAGRAM_PUBLIC_CONNECT_ENABLED`는 `false`입니다.
- `ai.you.wanted`의 계정 발송 설정과 `리플릿`·`커서` 규칙이 켜져 있습니다. 그동안 두 규칙은 실제 댓글에 답합니다.
- Deploy 워크플로가 꺼져 있으므로 `main`에 머지한 변경은 자동 배포되지 않습니다. 검수 기간에 배포할 때는 같은 `--var SEND_ENABLED:true`를 붙여 수동으로 배포합니다.

### 남은 일(2026-11-30)

- 검수 결과를 기다립니다. 결과가 나오면 발송을 기본값으로 되돌리고 Deploy 워크플로를 다시 켭니다.
- 승인되면 [일반 사용자 연결 공개 조건](../specs/2026-09-29-instagram-public-access.md)의 "공개 전 확인"을 진행합니다. 검수용 대시보드 계정은 허용 목록에서 빼고 데이터와 함께 삭제합니다.
- 거절되면 사유를 기록하고 보완해 다시 제출합니다.

## 2026-12-19 승인과 실계정 검증

### 승인

2026-12-19에 "검토가 완료되었으며 회원님의 요청 및 앱 설정이 승인되었습니다"라는 Meta 알림을 확인했습니다.
알림에 적힌 시각은 2026-12-18 19:58(KST)이며, 제출 시각(2026-11-30)이 아니라 알림을 받은 시각으로 보입니다.
앱 대시보드의 권한 목록에서 제출한 세 권한(`instagram_business_basic`, `instagram_business_manage_comments`, `instagram_business_manage_messages`)만 "게시 준비됨"이고, 추가해 둔 나머지 권한은 "테스트 준비 완료"였습니다.
이 화면에는 "고급 액세스"라는 표시가 없었으므로, 앱 역할이 없는 계정의 실제 연결로 승인 적용을 확인했습니다.

### 운영 설정 복구

- 검수 기간의 마지막 활성 버전은 2026-12-05에 배포한 `273b21c2`(커밋 `a1a2d85`, `SEND_ENABLED=true`)였습니다.
- 12:28:49Z에 `38733f6`을 기본값으로 배포해 발송을 끄고(버전 `99ee797a`), Deploy 워크플로를 다시 켰습니다. 공개 smoke 35/35가 통과했습니다.
- 운영 DB에서 migration 084의 열 2개와 트리거를 확인했습니다. 발송과 무관한 정기 작업 8단계는 배포 뒤 매분 성공했고, 켜진 경보는 없었습니다.
- 발송을 켠 2026-11-30 01:15:49Z부터 이 조회까지 비공개 답장을 보낸 기록은 0건이었습니다.

### 앱 역할이 없는 계정의 검증

연결한 계정은 `blog._.minzzi`, 댓글을 단 계정은 `minzzi._.andrew`입니다.
앱 역할 목록에 `blog._.minzzi`가 없는 것을 확인했고, 첫 동의 화면에 세 권한이 모두 표시되었습니다.
대시보드는 허용 목록에 있는 기존 계정으로 사용했고, 공개 연결(`INSTAGRAM_PUBLIC_CONNECT_ENABLED`)은 계속 `false`였습니다.

| 시각(UTC) | 확인한 것                                                                             |
| --------- | ------------------------------------------------------------------------------------- |
| 14:11:39  | OAuth 연결과 장기 토큰 발급(만료 2027-02-17)                                          |
| 14:12:12  | 정기 구독 확인에서 필수 필드(`comments`, `messages`, `messaging_postbacks`) 누락 없음 |
| 15:05:52  | Deploy 워크플로를 끄고 `85d4499`를 `--var SEND_ENABLED:true`로 배포(버전 `1a5b470a`)  |
| 15:06:47  | 키워드 댓글 수신, 15:06:57 비공개 답장 `sent`                                         |
| 15:07:03  | 확인 버튼 응답 수신, 15:07:15 팔로우하지 않은 상태로 판정해 안내 메시지 발송          |
| 15:07:21  | 확인 버튼 응답 수신, 15:07:32 팔로우한 상태로 판정해 완료 메시지 발송                 |
| 15:08:49  | 같은 사람이 같은 게시물에 단 두 번째 키워드 댓글 수신, 추가 답장 행 없음              |
| 15:10:43  | 연결 해제 확인: 비활성, 계정 발송 꺼짐, 저장된 토큰 없음                              |
| 15:10:50  | 기본값으로 다시 배포해 발송을 끔(버전 `a77196da`)                                     |
| 15:11:21  | 해제 뒤에 단 댓글이 저장되지 않았고 답장 행도 없음                                    |

- 발송을 켜기 전에 대기 중인 발송과 실행할 캠페인 승인이 0건인 것을 확인했습니다. 켜진 규칙은 검증용 규칙 하나였습니다.
- 발송이 켜져 있던 동안 이 연결에서 나간 메시지는 위 3건이고, 받은 계정의 DM함에서 세 메시지를 모두 확인했습니다.
- 끝난 뒤 `SEND_ENABLED=false`와 공개 smoke 35/35를 확인하고 Deploy 워크플로를 다시 켰습니다.
- 준비 과정에서 `ai.you.wanted`의 연결도 해제되었습니다. 검증이 끝난 시점에 활성 연결은 없으며, 다시 쓰려면 재연결하고 계정 발송과 규칙을 다시 켜야 합니다.

### 확인하지 않은 것

- 팔로우 상태를 확인할 수 없는 경우(`unknown`)와 Meta가 같은 웹훅 이벤트를 다시 보내는 경우는 실계정에서 나오지 않았습니다. 위의 두 번째 댓글은 서로 다른 댓글 이벤트입니다.
- 새 계정은 기존 작업 공간에 연결했으므로, 서로 다른 실제 사용자의 작업 공간 격리를 확인한 것은 아닙니다.

### 남은 일(2026-12-19)

- 검수용 대시보드 계정을 허용 목록에서 빼고 데이터와 함께 삭제합니다.
- [#62](https://github.com/AndrewDongminYoo/auto-chatter/issues/62)의 남은 조건 가운데 공개 전에 필요한 것을 정한 뒤 공개 연결 여부를 결정합니다.

## 2026-12-19 검수용 계정 정리

- 조회에서 검수용 로그인 계정의 마지막 로그인은 2026-11-30 01:03Z로, 제출(약 01:58Z) 전이었습니다. 작업 공간에는 멤버 1행 말고 데이터가 없었고 Instagram 연결도 없었습니다.
- `INSTAGRAM_INTERNAL_EMAILS`를 소유자 이메일 하나로 다시 등록하고, secret 변경으로 빠진 커밋 태그를 되살리려고 `1d29257`을 다시 배포했습니다(버전 `9d91537e`, `SEND_ENABLED=false`, 공개 smoke 35/35).
- 23:09:12Z에 관리자 연결에서 `delete_workspace_data`로 작업 공간을 삭제했습니다. 멤버 1행과 작업 공간 행만 지워졌고 `workspace_deletion_records`에 증적 1건이 남았습니다.
- 이어서 Supabase 대시보드에서 로그인 계정을 삭제하고, 이 사용자의 Auth 감사 기록 1행을 지웠습니다. 같은 조건의 조회는 0행이고, 작업 공간이나 멤버 행은 다시 생기지 않았습니다.
- 삭제 전에 만든 백업은 바꾸지 않았습니다.

공개 연결 전에 남은 조건은 [일반 사용자 연결의 공개 전 조건](2026-12-20-public-connect-readiness.md)에 있습니다.
