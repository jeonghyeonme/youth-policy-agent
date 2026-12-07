// 답을 기다리는 동안 보여 줄 단계. 서버는 끝난 뒤 한 번에 답하므로(api/chat 응답 형식) 지금 단계를 알 수 없어,
// 흐른 시간으로 어림한다. 경계값은 평가 실행의 LLM 호출별 시간(run-eval 보고서 "LLM 호출 평균")에 맞춰 고친다.

export type Stage = { label: string; state: "done" | "now" | "next" };

/** 이해(LLM) → 찾기(DB) → 판정(LLM). startsAt은 그 단계가 시작된다고 보는 시각(밀리초, 가정) */
const STEPS = [
  { label: "질문과 조건 이해하기", startsAt: 0 },
  { label: "정책 찾기", startsAt: 3_000 },
  { label: "자격 판정하기", startsAt: 4_000 },
] as const;

export const stagesAt = (elapsedMs: number): Stage[] => {
  const now = STEPS.findLastIndex((s) => elapsedMs >= s.startsAt);
  return STEPS.map((s, i) => ({ label: s.label, state: i < now ? "done" : i === now ? "now" : "next" }));
};
