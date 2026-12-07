// 보내기 전에 브라우저에서 민감한 값을 가린다(log/070). 질문 문장은 이해 단계 LLM으로 가므로(log/069),
// 패턴으로 잡히는 값은 서버·LLM에 닿기 전에 지운다. 이름처럼 패턴으로 못 잡는 것은 서버의 민감 정보 표시(D24 F)가 맡는다.

export const REDACTED = ["주민등록번호", "전화번호", "이메일", "소득 금액", "상세 주소"] as const;
export type Redacted = (typeof REDACTED)[number];

/** 순서가 중요하다: 주민등록번호를 전화번호보다, 전화번호를 금액보다 먼저 지운다 */
const RULES: readonly [Redacted, RegExp][] = [
  ["주민등록번호", /\d{6}\s*-\s*[1-8]\d{6}/g],
  ["전화번호", /(?:\+82[-\s]?)?0\d{1,2}[-\s.]?\d{3,4}[-\s.]?\d{4}/g],
  ["이메일", /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  // 2,800만원 · 3천만 원 · 180만 · 1억 2천만원 · 2500000원
  ["소득 금액", /\d[\d,]*(?:\.\d+)?\s*(?:억(?:\s*\d[\d,]*\s*(?:천만|백만|만))?|천만|백만|만)\s*원?|\d[\d,]*\s*원/g],
  // 망원동 123-4 · 월드컵로 25 · 101동 1203호. 동 이름만("망원동에 살아요")은 지역이라 두고, 번지가 붙을 때만 지운다
  ["상세 주소", /[가-힣\d]*(?:동|로|길)\s*\d+(?:-\d+)?(?:\s*(?:번지|호))?(?:\s*\d+\s*호)?|\d+\s*번지/g],
];

/** 가린 문장과, 가린 종류(RULES 순서) */
export const redact = (text: string): { text: string; removed: Redacted[] } => {
  const removed: Redacted[] = [];
  let out = text;
  for (const [kind, re] of RULES) {
    const next = out.replace(re, `[${kind}]`);
    if (next !== out) removed.push(kind);
    out = next;
  }
  return { text: out, removed };
};
