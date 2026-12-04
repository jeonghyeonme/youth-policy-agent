# web — 서비스 코드

Next.js(TypeScript) 앱이다. Vercel에 배포하며 Root Directory는 `web`이다([D11](../docs/decisions/D11.md), [D12](../docs/decisions/D12.md)). 계획은 [docs/plan.md](../docs/plan.md).

## 실행

```bash
npm ci
```

```bash
npm run dev
```

## 검사 (CI와 같다)

저장소 루트에서 `py .github/scripts/check_all.py`(macOS·Linux는 `python3`)로 전체를 한 번에 돌린다. `web/`만 돌릴 때:

```bash
npm run lint && npm run typecheck && npm test && npm run build
```

- 테스트는 Node.js 내장 테스트 도구(`node --test`)로 TypeScript를 바로 실행한다. Node 22 이상이 필요하다.
- 테스트는 공공 API·Groq를 부르지 않는다. `experiments/context-measurement/samples/`의 저장 응답을 읽는다(AGENTS.md "트래픽").
- `lib/` 안의 파일은 서로 `.ts` 확장자를 붙여 불러온다(Node가 그대로 실행하기 위해).

## 구조

| 위치 | 하는 일 | 근거 |
| --- | --- | --- |
| `lib/policy/types.ts` | 정책·사용자 조건 타입. 나이는 숫자로만 판단(0~0은 제한 없음) | log/017 |
| `lib/policy/filter.ts` | 지역·나이·취업·신청 가능 필터 | D9 2단계 |
| `lib/policy/rank.ts` | 이름에 든 질문 단어(3점)·본문(1점)·고른 키워드 가산 → 맞춤도 → 지역 전용 순위, 상위 5건 | D9 3단계, log/050 |
| `lib/policy/codeVerdict.ts` | 코드 요건 판정, LLM 판정과 합치기 | D10 |
| `lib/sources/youthcenter.ts` | 온통청년 API 요청·응답 해석 | D6, log/011·016 |
| `lib/sources/cache.ts` | 공공 API 응답 메모리 캐시 | D8 |
| `lib/policy/medianIncome.ts` | 2026년 기준 중위소득 표(보건복지부) | D10 개선 |
| `lib/llm/vocab.ts` | LLM이 고를 수 있는 분류 값(코드정의서). 목록 밖 값은 API로 보내지 않는다 | AGENTS.md "개인정보" |
| `lib/llm/understand.ts` | 질문 → 대분류·중분류·정책 키워드·순위용 단어 | D9 1단계 |
| `lib/llm/judge.ts` | 서술형 자격 판정 프롬프트와 결과 해석 | D10 2단계 |
| `lib/llm/client.ts` | LLM 호출(fetch, JSON 모드), 한도 오류. 업체 표(Groq 기본, Gemini·OpenRouter·NVIDIA는 비교용)와 환경변수로 고르기 | D5, D7, D23 |
| `lib/chat/types.ts` | `api/chat` 요청·응답 형식 — 고정, 바꾸려면 PM 승인 | D14 |
| `lib/chat/validate.ts` | 요청 본문 검증 | |
| `lib/chat/answer.ts` | 질문 한 턴: 이해 → 온통청년 → 필터·순위 → 코드 판정 + 서술형 판정 → 카드. `reJudge`: 확인 질문에 답한 정책만 다시 판정 | D9, D10, D21 |
| `app/api/chat/route.ts` | `POST /api/chat`. 키는 여기서만 읽고, 요청 내용은 로그에 남기지 않는다 | D11 |
| `app/page.tsx`, `components/Chat.tsx` | 채팅 화면: 조건 선택지, 질문, 판정 카드, "N건 더 있음". 대화는 sessionStorage에만 | T9, D10, D11, D21 |
| `lib/ui/options.ts` | 화면 선택지. 지역은 지금 서울 25개 구만 | D10 |
| `lib/ui/session.ts`, `lib/ui/send.ts` | 대화 저장(sessionStorage), `api/chat` 호출 결과를 화면 상태로 | D11 |
| `lib/db/policies.ts`, `lib/db/rest.ts` | 정책 DB(Supabase) 한 행 ↔ Policy, 적재용 REST 호출(secret 키) | D18 |
| `lib/db/read.ts`, `lib/sources/policies.ts` | 서버가 정책 DB를 읽는다(publishable 키). DB 설정이 없으면 온통청년 API. 분류는 예전·지금 이름을 함께 찾는다(`vocab.ts`의 `MAJOR_NAMES`) | D18, log/046 |
| `supabase/migrations/` | 정책 DB 표 정의(policies, RLS 읽기 전용) | D18 |
| `scripts/sync-policies.ts` | 온통청년 전체 → Supabase 적재. 매일 GitHub Actions(`.github/workflows/sync-policies.yml`, 켜기 전까지 꺼짐) | D18 |
| `lib/policy/codes.ts` | 코드정의서 이름표. 판정 이유와 화면 선택지가 함께 쓴다 | |
| `lib/eval/cases.ts` | 평가 세트: 질문 10개와 단계별 정답 | D22, D23 |
| `lib/eval/score.ts` | 실행 기록을 이해·찾기·판정 단계별로 채점 | D22, D23 |

## 실제 키로 한 번 돌려 보기 (사람이 로컬에서)

```bash
node --env-file=../.env scripts/try-question.ts A
```

`A` 또는 `B`(대표 질문, D2). 질문 하나에 온통청년 최대 2회, Groq 2회를 부른다. AI 도구는 실행하지 않는다(AGENTS.md "API 키").

## 평가 세트 돌리기 (사람이 로컬에서)

```bash
node --env-file=../.env scripts/run-eval.ts --out ../experiments/eval/runs/<날짜>-groq.json
```

질문 10개를 실제 키로 돌리고 채점표를 찍는다. 저장한 기록 다시 채점은 `node scripts/score-eval.ts <파일>`. 절차와 라벨 붙이는 법: [experiments/eval/README.md](../experiments/eval/README.md).

## 환경변수

`.env.example`(저장소 루트)의 이름을 쓴다. 서버가 쓰는 것은 `YOUTHCENTER_API_KEY`, `GROQ_API_KEY`. `LLM_PROVIDER`·`LLM_MODEL`을 비우면 Groq `openai/gpt-oss-120b`다(D7). 다른 업체(`gemini`, `openrouter`, `nvidia`)는 평가 세트 비교용이고(D23), 배포 서버의 업체를 바꾸는 것은 비교 결과를 보고 새 결정으로 한다. 로컬 `npm run dev`는 `web/.env.local`, 스크립트는 루트 `.env`, 배포는 Vercel 환경변수. 키 값은 커밋하지 않는다.
