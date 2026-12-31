# STATUS — 지금 상태와 다음 할 일

> **작업 시작점.** 이 파일은 "지금"만 담고 **덮어쓴다**(80줄 상한). 끝난 일은 지우고 경위는 [log/](log/README.md)로 보낸다.
> PM이 관리한다. 작업자는 자기 담당 줄의 "상태"만 고치고, 새 일·우선순위 변경은 PM에게 말한다.
> 마지막 갱신: 2026-12-31 · [log/073](log/073.md) · [D24](decisions/D24.md) · [D25](decisions/D25.md)

## 현재 단계

**기획 끝 → 구현 준비.** [5주 구현 계획](plan.md)(시작 가정 11/16, 할 일 T7~T10). `web/`에 정책 로직(T7), `POST /api/chat`(T8), 채팅 화면(T9)이 있다. https://youth-policy-agent.vercel.app 에 배포했다(`main` 병합마다 자동 배포, log/053). 스택은 Next.js + Vercel([D11](decisions/D11.md)), 코드는 `web/`([D12](decisions/D12.md)). 기준 브랜치는 `main`([D16](decisions/D16.md)), PR마다 CI가 돈다([D17](decisions/D17.md)). 제안서: [reference/proposal.md](reference/proposal.md)

## 할 일

| # | 할 일 | 담당 | 상태 | 기한 | 근거 |
| --- | --- | --- | --- | --- | --- |
| T1 | 팀 인원·역할 확정 | PM | 대기 | - | Q5 |
| T4 | API별 컨텍스트 소모량 측정 — [결과](../experiments/context-measurement/results.md). 남은 것: Groq 무료 한도 확인(콘솔 Settings → Limits, 사람) | PM | 진행 중 | - | [측정 계획](../experiments/context-measurement/README.md) |
| T6 | 공공데이터포털 운영계정 신청(시연 전, 활용 사례 등록) | PM | 대기 (서비스가 동작한 뒤) | 시연 전 | [D8](decisions/D8.md) |
| T9 | 3주: 채팅 화면(완료, log/039), Vercel 첫 배포(완료, 배포 주소에서 질문 A 1회 확인, log/053). 남은 것: 서울 밖 구·군 이름(공식 행정구역 파일, 시·도까지는 log/067), Vercel에서 서버가 쓰지 않는 `SUPABASE_SECRET_KEY`(쓰기 권한) 빼기(PM) | PM(설정) · AI(코드) | 진행 중 | 12/6 | [계획](plan.md), [D14](decisions/D14.md) |
| T10 | 4주: 오류 처리·개인정보 점검 완료(log/043, [점검표](reference/privacy-check.md)). 남은 것: 응답 속도 — 진행 단계 표시·정책별 동시 판정·판정 캐시 완료(log/063·065), 배포 주소에서 속도 확인(PM), Groq 묶음 판정(log/073) 배포 뒤 판정 실패 로그 확인, 품질 점검(T11 평가 세트로), 배포 후 로그 확인(질문 직후 런타임 로그 0건, 요청 본문 여부는 대시보드 Logs에서 볼 것, log/053). LH 연결은 보류([D20](decisions/D20.md)) | AI(Claude Code) | 진행 중 | 12/13 | [계획](plan.md) |
| T11 | 평가 세트: 판정 프롬프트 수정 후 잘못된 "가능" 8 → 3, 일치 29/44(log/052). 늘리기 1단계(log/058): 조건 주는 방식·조건 뽑기 채점, E11~E15 추가. 남은 것: E16~E30 초안, E11~E15 판정 정답, 1회 실행(유사 검색 켜고 끄고), 정답 초안 PM 검토, 남은 잘못된 "가능" 3건(귀농 의향·대학 소속·본문 날짜), E02·E06 분류 한계 | PM(검토) · AI | 진행 중 | - | [평가 세트](../experiments/eval/README.md) |
| T12 | LLM 후보 비교(D23): 업체 키 발급 → 평가 세트를 `LLM_PROVIDER=nvidia·gemini·openrouter`로 실행 → Groq 기준과 채점표 비교 → 교체·추가를 새 Q로. 코드 준비는 끝(log/040). OpenAI 후보 추가(유료, 평가 전용, PM 승인 2026-12-08, log/059) | 사람(키·실행) · AI(비교 정리) | 대기 (T11 기준 실행 후) | - | [D23](decisions/D23.md), [평가 세트](../experiments/eval/README.md#다른-llm-업체로-돌리기-d23) |
| T13 | 정책 DB(D18): 적재 3,999건, 서버가 DB를 읽음(log/047, `SUPABASE_URL`·`SUPABASE_PUBLISHABLE_KEY`가 있을 때). 남은 것: GitHub Secrets·`SYNC_POLICIES_ENABLED`로 매일 갱신 켜기(PM), 온통청년 이용약관 저장 허용 확인(PM) | PM | 진행 중 | - | [D18](decisions/D18.md) |
| T14 | KSCI 2쪽 논문: 아키텍처와 제약 저울질 중심. 그림 3종 인쇄 규격 맞춤 완료([figures](paper/figures/README.md), log/054). 본문 초안 완료·Codex P0~P2 반영·양식에 넣어 2쪽 확인([draft](paper/draft.md), log/055). P2 반영본도 한글에서 2쪽 확인(PM). 저자 정보는 양식 확인본에 넣음. D24 구조로 고친 v8(`paper/draft-in-template-v8.hwpx`, log/064), 동시 판정·지역·조회 표현을 고친 v9(`paper/draft-in-template-v9.hwpx`, log/068). 남은 것: v9를 한글에서 열어 2쪽인지 확인(PM), 서비스 LLM 표기(gpt-5-mini 추정) 확인(PM), 일일 갱신을 켠 것으로 쓴 호출 한도 문단은 T13을 실제로 켜야 맞음 | PM · AI(초안) | 진행 중 | - | log/055 |
| T15 | 대화형 추천([D24](decisions/D24.md)): 조건 입력란 없애기, 질문에서 조건 뽑기, 추천·비추천 표시, 결과 뒤 추가 정보 묻기, 민감 정보 안내. 구현 계획 승인(2026-12-06), 브랜치 `claude/t15-conversational`. 구현·테스트 끝, 남은 것: 화면 확인, 평가 세트 다시 돌리기, 앞 턴 분류(`previous`) 요청 항목 PM 확인 | PM(승인) · AI(구현) | 검토 대기 | - | [D24](decisions/D24.md), [log/056](log/056.md) |
| T16 | 유사 검색([D25](decisions/D25.md)): `pg_trgm` 구현·평가 2회 비교 결과 효과 없음 → 끔(기본값 유지, 코드·DB 함수는 남김). PM 확인 뒤 줄 삭제 | AI | 끝 | - | [D25](decisions/D25.md), [log/057](log/057.md) |

상태 값: `대기` · `진행 중` · `막힘(이유)` · `검토 중` — 끝나면 줄을 지우고 `log/`에 남긴다.

## PM 승인 대기 (승인 전 착수 금지)

[AGENTS.md "PM 승인이 필요한 결정"](../AGENTS.md#pm-승인이-필요한-결정)에 해당하는 것. 누구든(AI 포함) 올릴 수 있고, **PM이 승인하기 전에는 그 결정에 기대는 작업을 진행하지 않는다.** 승인되면 `decisions/D<번호>.md`로 옮기고 여기서 지운다.

| # | 정할 것 | 선택지 / 추천안 | 올린 사람 | 막고 있는 일 |
| --- | --- | --- | --- | --- |
| Q5 | 팀 인원·역할 (LLM은 Groq `openai/gpt-oss-120b`로 정함, [D5](decisions/D5.md)·[D7](decisions/D7.md)) | 인원에 따라 나눈다(추천). 남은 일의 대부분이 데이터 파이프라인과 품질 평가라(추정) 화면보다 이쪽에 사람을 더 둔다. **2명**: 서버·데이터(Supabase 적재·매일 갱신·`lib/`) / 화면·평가(채팅 화면·Streamlit·평가 세트). **3명**: 데이터(Supabase·갱신·전처리) / AI·평가(평가 세트·프롬프트·업체 비교 Q14) / 화면(Next.js·Streamlit). 겹치는 곳은 `api/chat` 형식(D14)과 DB 표 구조 — 바꿀 때 서로 알린다 | PM | T1, 역할 분담 |

## 열린 위험

- **Groq 무료 한도(실측으로 확인됨)**: 질문 A 한 번에 약 6,000토큰(이해 1,113 + 판정 4,896)을 썼고, 바로 이어 B를 돌리자 429(13초 뒤 재시도)가 났다(log/029). 분당 8,000토큰이면 서비스 전체가 분당 답변 1번이다. 이해 단계 추론을 `low`로 낮췄다. 콘솔 한도 확인은 아직. 시연 규모가 크면 D7·D8 "다시 볼 때"에 해당한다.
- **다른 지역 정책을 "가능"으로 안내**: 마포구 사용자에게 광양시 정책이 나왔다(운영 1회, log/073). 원인은 아직 보지 않았다.
- **걸러도 큰 결과**: 온통청년은 `zipCd`(시군구 코드)로 거를 수 있다. 그래도 대표 질문 A는 지역·나이·취업으로 걸러 약 250건(약 13만 자)이 남는다. 상위 8건만 넘기는 3단계로 정했다([D9](decisions/D9.md)). [결과](../experiments/context-measurement/results.md#온통청년-지역-필터-2026-11-08-확인)
- **2단계 호출**: 복지로 두 API·잡알리오는 목록 → 상세라 정책 N건에 N+1번 호출. 복지로 중앙부처 한도 100이면 상세 수십 건으로 하루를 다 쓴다.
- **복지로 중앙부처 API 개발계정 트래픽 100**: 팀 개발에 빠듯하다. 응답을 저장해 두고 재사용한다(AGENTS.md).
- **API 키 공유 방식**: 저장소 밖에서 공유한다. 채팅 AI에 키나 `.env` 내용을 붙여넣지 않는다.
- **일정**: 주차별 계획이 없다. Q5(인원·역할)가 정해지면 세운다.
