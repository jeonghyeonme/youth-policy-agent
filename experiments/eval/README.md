# 평가 세트 — 답변이 어느 단계에서 틀리는지 잰다

> [D22](../../docs/decisions/D22.md)(벡터 검색 도입 조건) · [D23](../../docs/decisions/D23.md)(LLM 후보 비교) · 질문과 정답: [`web/lib/eval/cases.ts`](../../web/lib/eval/cases.ts)

질문 10개(가상 인물)에 단계별 정답을 붙여 두고, 실행 기록을 채점한다.

| 단계 | 정답 | 채점 |
| --- | --- | --- |
| 이해 | 맞다고 볼 대분류·중분류 | LLM이 고른 분류가 목록 안에 있나 |
| 찾기 | 질문에 맞는 정책 이름(`relevant`) | 상위 카드에 나왔나 / 후보에는 있었는데 순위에서 밀렸나 / 후보에도 없나 |
| 판정 | 정책 이름 → 정답 판정(`verdicts`) | 일치 수, 잘못된 "가능" 수 |

E01·E02는 Q4 정답표([q4/labels.json](../context-measurement/q4/labels.json))를 그대로 옮겼다(테스트가 둘이 같은지 확인한다). E03~E10은 이해 단계 정답만 있고 찾기·판정은 **라벨 전**이다.

## 돌리기 (사람, 실제 키)

```bash
cd web
```

```bash
node --env-file=../.env scripts/run-eval.ts --out ../experiments/eval/runs/2026-12-03-groq.json
```

- `--out`은 폴더가 없으면 만들고 UTF-8로 저장한다. Windows PowerShell에서 `>`로 저장하면 UTF-16 파일이 되니 `--out`을 쓴다.
- 반드시 저장소의 `web` 폴더 안에서 실행한다(`../experiments`가 저장소의 `experiments`를 가리켜야 한다).

- 질문 하나에 온통청년 최대 2회, LLM 2회. 10개면 LLM 약 6만 토큰(실측 답변당 약 6,100토큰 × 10, 계산). 분당 한도에 걸리면 기다렸다 다시 부르므로 몇 분 걸린다.
- 일부만: `scripts/run-eval.ts --out <파일> E01 E03`.
- 판정 추론 강도 실험(log/056): `scripts/run-eval.ts --out <파일> --judge-effort low`. 판정 호출만 바꾼다(지금 서비스는 기본값 medium). 채점표에 "LLM 호출 평균: 이해 N초 · 판정 N초"가 나오니, 같은 날 옵션 없이 한 번 더 돌려 시간과 판정 일치를 나란히 본다.
- 채점표는 실행 끝에 화면(stderr)에 나온다. 저장한 기록을 다시 채점: `node scripts/score-eval.ts ../experiments/eval/runs/<파일>.json`.
- 실행 기록에는 가상 인물의 질문 번호와 공공 정책 이름·판정·토큰만 들어 있다. 키는 들어 있지 않다.

## 라벨 붙이기 (E03~E10)

1. 첫 실행 기록에서 질문마다 `candidates`(필터를 통과한 정책 전체)를 읽는다.
2. 질문에 맞는 정책을 `relevant`에 넣는다. 이름 일부로 적는다(공백 무시 부분 일치).
3. 그중 판정을 확인할 정책은 원문(자격 조건)을 읽고 `verdicts`에 "가능 / 불가 / 확인 필요"를 적는다. Q4처럼 **LLM 판정을 보기 전에** 정한다.
4. `score-eval.ts`로 같은 기록을 다시 채점한다.

정책 데이터가 바뀌면 `relevant`가 "후보에도 없음"으로 나온다. 그때는 실제로 정책이 내려갔는지 확인하고 라벨을 고친다.

## 결과 읽기

- **찾기 실패**: 라벨된 질문 중 `relevant`가 상위 카드에 다 나오지 않은 질문 수. 10개 중 3개 이상이면 D22에 따라 임베딩 후보를 조사한다.
- **잘못된 "가능"**: 받을 수 없는 정책을 받을 수 있다고 한 수. 가장 피해야 할 오류다(D10).
- **LLM 후보 비교(D23)**: 같은 정답으로 후보마다 실행 기록을 만들어 채점표를 나란히 본다.

## 다른 LLM 업체로 돌리기 (D23)

`.env`에 그 업체 키를 넣고, 실행할 때 `LLM_PROVIDER`(필요하면 `LLM_MODEL`)를 붙인다. 기록의 `provider`·`model`에 남는다.

| 업체 | `LLM_PROVIDER` | 키 | 모델 |
| --- | --- | --- | --- |
| Groq(기준) | 비움 또는 `groq` | `GROQ_API_KEY` | 기본 `openai/gpt-oss-120b` |
| NVIDIA Build | `nvidia` | `NVIDIA_API_KEY` | 기본 `openai/gpt-oss-120b`(같은 모델이라 업체 차이만 본다) |
| Gemini | `gemini` | `GEMINI_API_KEY` | `LLM_MODEL` 필수. AI Studio에서 무료로 쓸 수 있는 Flash-Lite 계열 이름 |
| OpenRouter | `openrouter` | `OPENROUTER_API_KEY` | `LLM_MODEL` 필수. 이름이 `:free`로 끝나는 모델 |
| OpenAI(유료, log/057) | `openai` | `OPENAI_API_KEY` | `LLM_MODEL` 필수. 콘솔에서 쓸 수 있는 모델 이름. `temperature`는 보내지 않는다 |

```bash
LLM_PROVIDER=nvidia node --env-file=../.env scripts/run-eval.ts --out ../experiments/eval/runs/2026-12-03-nvidia.json
```

Windows PowerShell은 환경변수를 먼저 정한다(같은 창에서만 유지된다. 끝나면 `Remove-Item Env:LLM_PROVIDER`).

```powershell
$env:LLM_PROVIDER="nvidia"; node --env-file=../.env scripts/run-eval.ts --out ../experiments/eval/runs/2026-12-03-nvidia.json
```

- Gemini는 시험 전에 무료 단계의 데이터 사용 약관을 확인한다(D23). 질문은 모두 가상 인물이다.
- JSON 모드(`response_format`)는 Groq만 실측했다. 다른 업체가 무시해도 코드 블록으로 싼 JSON은 읽는다. JSON이 아닌 답이 오면 그 질문은 오류로 기록된다. 그것도 비교 결과다.
- OpenAI는 유료다. 평가 세트 한 번(LLM 20회, 약 6만 토큰)의 비용은 모델 단가 × 토큰으로 미리 계산하고, 콘솔에서 사용 한도(budget)를 걸어 둔다.
- 무료 한도가 업체마다 다르다. 분당 한도에 걸리면 기다렸다 다시 부르지만(최대 3회 시도), 하루 한도(예: OpenRouter 무료 하루 50회, 질문당 2회)는 넘기면 실패한다.
