# 개인정보 점검표 (T10)

> 점검: 2026-12-03 · [log/043](../log/043.md) · 규칙: [AGENTS.md "개인정보"](../../AGENTS.md#개인정보) · 관련 결정: [D10](../decisions/D10.md), [D11](../decisions/D11.md), [D18](../decisions/D18.md), [D21](../decisions/D21.md)

사용자 값이 어디로 가고 어디에 남는지, 무엇으로 확인했는지 적는다. 코드를 바꾸면 해당 줄의 확인 방법을 다시 돌린다.

## 어디로 가나

| 값 | 브라우저 | 서버 | 온통청년 API | LLM | 확인 |
| --- | --- | --- | --- | --- | --- |
| 질문 문장(300자) | sessionStorage | 요청 처리 중 메모리에만 | **보내지 않음** | 보냄(D10) | `chat.test.ts` "개인정보: 공공 API 요청에는…" |
| 나이·취업·학력·혼인·소득 구간·주택·가구원 수(선택지) | sessionStorage | 메모리에만 | 보내지 않음(필터는 서버에서) | 보냄(D10) | 같은 테스트, `judge.ts` `describeProfile` |
| 시군구 코드 | sessionStorage | 메모리에만 | 보냄(`zipCd`, 지역 필터). 정책 DB를 쓰면 DB에 같은 값만 보낸다 | 보내지 않음 | 같은 테스트, `db.test.ts` "DB 요청: …" |
| 확인 질문의 답(예·아니오·모름) | sessionStorage | 메모리에만 | 보내지 않음 | 보냄(D21) | `chat.test.ts` "followUp 검증…", "LLM이 낸 확인 질문의 답은…" |
| LLM이 고른 분류·키워드 | sessionStorage(응답에 포함) | 메모리에만 | 보냄(코드정의서 목록 안의 값만) | - | `chat.test.ts`, `validate.ts` `parseFollowUp` |

## 어디에 남나

| 곳 | 남는 것 | 확인 |
| --- | --- | --- |
| 브라우저 sessionStorage | 조건·대화. 탭을 닫으면 사라진다. "대화 지우기"로 지운다. 저장소가 막혀 있으면 저장하지 않고 동작 | `ui.test.ts` "대화는 sessionStorage에…", "저장값이 깨졌거나…" |
| 브라우저의 다른 저장소(localStorage·쿠키)·분석 도구 | 없음 | 코드 검색(`localStorage`, `document.cookie`, `sendBeacon`, `gtag`, `analytics`): 0건 |
| 서버 로그 | 실패 **종류만**(`chat failed: LlmError` 등). 질문·선택값·키·외부 응답 내용 없음 | `route.test.ts` 전체. JSON.parse 오류 문구에 입력이 섞이는 문제를 찾아 고쳤다(log/043) |
| 서버 DB | 없음. 정책 DB(D18)를 붙여도 공공 정책 데이터만 둔다 | D18 |
| 평가 기록(`experiments/eval/runs/`) | 가상 인물의 질문 번호, 정책 이름·판정·토큰 | `lib/eval/cases.ts` |

## 키

| 확인 | 결과 |
| --- | --- |
| 키를 읽는 곳 | 서버(`app/api/chat/route.ts`)와 사람이 돌리는 스크립트(`web/scripts/`)뿐 |
| 오류 응답·로그에 키가 든 URL이 나오나 | 아니오(`route.test.ts` "온통청년 장애·시간 초과…") |
| 브라우저로 가는 코드(`.next/static`)에 키 이름·API 주소가 있나 | 아니오. 빌드 후 `api.groq.com`, `youthcenter.go.kr`, `GROQ_API_KEY`, `YOUTHCENTER_API_KEY`, `apiKeyNm` 검색 0건 |

## 아직 확인하지 않은 것

- 배포(Vercel) 환경의 기본 로그: 요청 경로·상태 코드는 남는다. 요청 본문은 남기지 않는 것으로 알지만 배포 후 로그 화면에서 확인한다.
- LLM 업체의 데이터 보관 정책: Groq는 확인 전. Gemini 무료 단계는 시험 전에 약관을 확인한다(D23). OpenAI(비교 후보, log/057)도 시험 전에 API 데이터 보관 기간을 확인한다.
