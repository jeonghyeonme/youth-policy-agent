# STATUS — 지금 상태와 다음 할 일

> **작업 시작점.** 이 파일은 "지금"만 담고 **덮어쓴다**(80줄 상한). 끝난 일은 지우고 경위는 [log/](log/README.md)로 보낸다.
> PM이 관리한다. 작업자는 자기 담당 줄의 "상태"만 고치고, 새 일·우선순위 변경은 PM에게 말한다.
> 마지막 갱신: 2026-12-03 · [log/045](log/045.md)

## 현재 단계

**기획 끝 → 구현 준비.** [5주 구현 계획](plan.md)(시작 가정 11/16, 할 일 T7~T10). `web/`에 정책 로직(T7), `POST /api/chat`(T8), 채팅 화면(T9)이 있다. 배포는 아직이다. 스택은 Next.js + Vercel([D11](decisions/D11.md)), 코드는 `web/`([D12](decisions/D12.md)). 기준 브랜치는 `main`([D16](decisions/D16.md)), PR마다 CI가 돈다([D17](decisions/D17.md)). 제안서: [reference/proposal.md](reference/proposal.md)

## 할 일

| # | 할 일 | 담당 | 상태 | 기한 | 근거 |
| --- | --- | --- | --- | --- | --- |
| T1 | 팀 인원·역할 확정 | PM | 대기 | - | Q5 |
| T4 | API별 컨텍스트 소모량 측정 — [결과](../experiments/context-measurement/results.md). 남은 것: Groq 무료 한도 확인(콘솔 Settings → Limits, 사람) | PM | 진행 중 | - | [측정 계획](../experiments/context-measurement/README.md) |
| T6 | 공공데이터포털 운영계정 신청(시연 전, 활용 사례 등록) | PM | 대기 (서비스가 동작한 뒤) | 시연 전 | [D8](decisions/D8.md) |
| T9 | 3주: 채팅 화면(완료, log/039), Vercel 첫 배포 (M2). 남은 것: Vercel 프로젝트·환경변수(PM 계정), 서울 밖 지역 코드표(공식 법정동코드 파일), 실제 키로 화면에서 한 번 확인 | PM(배포) · AI(코드) | 진행 중 | 12/6 | [계획](plan.md), [D14](decisions/D14.md) |
| T10 | 4주: 오류 처리·개인정보 점검 완료(log/043, [점검표](reference/privacy-check.md)). 남은 것: 품질 점검(T11 평가 세트로), 배포 후 로그 확인. LH 연결은 보류([D20](decisions/D20.md)) | AI(Claude Code) | 진행 중 | 12/13 | [계획](plan.md) |
| T11 | 평가 세트: 첫 실행 완료(log/041, 이해 10/10, 찾기 3/7 실패, 잘못된 "가능" 0). 남은 것: `web/scripts/probe-categories.ts` 실행(사람, 온통청년 6회) → 복지문화·참여권리 0건 원인 확인 → 요청 넓히기 규칙 → 다시 실행. E03~E10 판정 정답 | 사람(실행) · AI(분석·수정) | 진행 중 | - | [평가 세트](../experiments/eval/README.md) |
| T12 | LLM 후보 비교(D23): 업체 키 발급 → 평가 세트를 `LLM_PROVIDER=nvidia·gemini·openrouter`로 실행 → Groq 기준과 채점표 비교 → 교체·추가를 새 Q로. 코드 준비는 끝(log/040) | 사람(키·실행) · AI(비교 정리) | 대기 (T11 기준 실행 후) | - | [D23](decisions/D23.md), [평가 세트](../experiments/eval/README.md#다른-llm-업체로-돌리기-d23) |
| T13 | 정책 DB(D18): Supabase 프로젝트 `youth-policy-agent`(서울)와 표 적용 끝(log/045). 남은 것: 온통청년 이용약관 저장 허용 확인(PM) → `.env`에 `SUPABASE_URL`·`SUPABASE_SECRET_KEY` → 첫 적재(`web/scripts/sync-policies.ts`, 사람) → GitHub Secrets·`SYNC_POLICIES_ENABLED` → 서버가 DB를 읽게 바꾸기(AI) | PM(약관·키) · AI(서버) | 대기 (약관 확인) | - | [D18](decisions/D18.md) |

상태 값: `대기` · `진행 중` · `막힘(이유)` · `검토 중` — 끝나면 줄을 지우고 `log/`에 남긴다.

## PM 승인 대기 (승인 전 착수 금지)

[AGENTS.md "PM 승인이 필요한 결정"](../AGENTS.md#pm-승인이-필요한-결정)에 해당하는 것. 누구든(AI 포함) 올릴 수 있고, **PM이 승인하기 전에는 그 결정에 기대는 작업을 진행하지 않는다.** 승인되면 `decisions/D<번호>.md`로 옮기고 여기서 지운다.

| # | 정할 것 | 선택지 / 추천안 | 올린 사람 | 막고 있는 일 |
| --- | --- | --- | --- | --- |
| Q5 | 팀 인원·역할 (LLM은 Groq `openai/gpt-oss-120b`로 정함, [D5](decisions/D5.md)·[D7](decisions/D7.md)) | 인원에 따라 나눈다(추천). 남은 일의 대부분이 데이터 파이프라인과 품질 평가라(추정) 화면보다 이쪽에 사람을 더 둔다. **2명**: 서버·데이터(Supabase 적재·매일 갱신·`lib/`) / 화면·평가(채팅 화면·Streamlit·평가 세트). **3명**: 데이터(Supabase·갱신·전처리) / AI·평가(평가 세트·프롬프트·업체 비교 Q14) / 화면(Next.js·Streamlit). 겹치는 곳은 `api/chat` 형식(D14)과 DB 표 구조 — 바꿀 때 서로 알린다 | PM | T1, 역할 분담 |

## 열린 위험

- **Groq 무료 한도(실측으로 확인됨)**: 질문 A 한 번에 약 6,000토큰(이해 1,113 + 판정 4,896)을 썼고, 바로 이어 B를 돌리자 429(13초 뒤 재시도)가 났다(log/029). 분당 8,000토큰이면 서비스 전체가 분당 답변 1번이다. 이해 단계 추론을 `low`로 낮췄다. 콘솔 한도 확인은 아직. 시연 규모가 크면 D7·D8 "다시 볼 때"에 해당한다.
- **걸러도 큰 결과**: 온통청년은 `zipCd`(시군구 코드)로 거를 수 있다. 그래도 대표 질문 A는 지역·나이·취업으로 걸러 약 250건(약 13만 자)이 남는다. 상위 8건만 넘기는 3단계로 정했다([D9](decisions/D9.md)). [결과](../experiments/context-measurement/results.md#온통청년-지역-필터-2026-11-08-확인)
- **2단계 호출**: 복지로 두 API·잡알리오는 목록 → 상세라 정책 N건에 N+1번 호출. 복지로 중앙부처 한도 100이면 상세 수십 건으로 하루를 다 쓴다.
- **복지로 중앙부처 API 개발계정 트래픽 100**: 팀 개발에 빠듯하다. 응답을 저장해 두고 재사용한다(AGENTS.md).
- **API 키 공유 방식**: 저장소 밖에서 공유한다. 채팅 AI에 키나 `.env` 내용을 붙여넣지 않는다.
- **일정**: 주차별 계획이 없다. Q5(인원·역할)가 정해지면 세운다.
