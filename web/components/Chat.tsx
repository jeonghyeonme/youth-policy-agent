"use client";
// 채팅 화면(T9, D24). 조건 입력란 없이 질문만 받는다. 서버가 질문에서 뽑은 조건(코드 값)을 돌려주면
// 이 브라우저의 sessionStorage에만 두었다가 다음 요청에 보낸다(D11, D21, D24).
// 결과를 먼저 보여 주고(판정한 상위 정책 한 목록 + 접는 나머지 목록, 카드별 확인할 조건 라벨), 그 뒤에 더 알려 주면 좋은 정보를 묻는다.
// 추천·비추천 구분은 없고 해당 안 되는 정책은 보여 주지 않는다(log/060, log/061).
// 정보는 아래 대화창으로만 더 받는다. 카드별 확인 질문 버튼·추가 정보 입력란·다시 판정은 없앴다(log/060, PM 2026-12-08).
// 생김새는 UI 시안(디자인 캔버스 "청년 정책 안내 에이전트 UI 시안", 2026-12-06)을 따른다.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Card, ChatResponse } from "@/lib/chat/types.ts";
import { stagesAt } from "@/lib/ui/progress.ts";
import { redact } from "@/lib/ui/redact.ts";
import { sendChat } from "@/lib/ui/send.ts";
import { addTurn, EMPTY, load, save } from "@/lib/ui/session.ts";
import type { Saved } from "@/lib/ui/session.ts";

const storage = () => (typeof window === "undefined" ? undefined : window.sessionStorage);

const EXAMPLES = [
  { topic: "일자리", text: "아직 취업 못 했는데 받을 수 있는 지원금 있어요?" },
  { topic: "주거", text: "자취를 시작하는데 월세 지원 받을 수 있나요?" },
  { topic: "창업", text: "창업을 준비 중인데 지원받을 수 있는 게 있을까요?" },
];

const NOTICE = "자세한 사항은 해당 공고를 확인하시길 바랍니다.";
const MAX = 300;

const noop = () => () => {};

/** sessionStorage는 브라우저에만 있어서, 저장된 대화를 읽는 화면은 브라우저에서만 그린다 */
export default function Chat() {
  const inBrowser = useSyncExternalStore(noop, () => true, () => false);
  return inBrowser ? <ChatScreen initial={load(storage())} /> : <div className="flex-1" />;
}

/** 이벤트 처리 중에만 부른다(렌더 중 Date.now 금지 규칙) */
const sentAt = () => Date.now();

function ChatScreen({ initial }: { initial: Saved }) {
  const [saved, setSaved] = useState<Saved>(initial);
  const [question, setQuestion] = useState("");
  /** 답을 기다리는 중이면 보낸 시각 */
  const [pending, setPending] = useState<number | null>(null);

  const update = (next: Saved) => {
    setSaved(next);
    save(storage(), next);
  };

  const canSend = question.trim().length > 0 && question.length <= MAX && pending === null;

  /** 입력창 내용이나 자주 묻는 질문을 바로 보낸다 */
  const send = async (text: string) => {
    const trimmed = text.trim();
    if (pending !== null || trimmed.length === 0 || trimmed.length > MAX) return;
    // 전화번호·금액·상세 주소 등은 서버·LLM에 닿기 전에 가린다. 화면·저장에도 가린 문장만 남긴다(log/070)
    const { text: q, removed } = redact(trimmed);
    setPending(sentAt());
    const result = await sendChat({ question: q, profile: saved.profile, ...(saved.previous && { previous: saved.previous }) });
    update(addTurn(saved, { question: q, ...(removed.length > 0 && { removed }), result }));
    setQuestion("");
    setPending(null);
  };

  const empty = saved.turns.length === 0 && pending === null;

  // 질문을 보내거나 답변이 오면 맨 아래로 내린다(log/062)
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!empty) bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [saved.turns.length, pending, empty]);
  const composer = (
    <Composer
      value={question}
      onChange={setQuestion}
      onSubmit={() => send(question)}
      canSend={canSend}
      rows={empty ? 2 : 1}
      placeholder={empty ? "예: 서울 마포구 사는 26살인데 아직 취업 못 했어요. 받을 수 있는 지원금 있어요?" : "더 묻거나 조건을 알려 주세요 (예: 27살이고 관악구 살아요)"}
    />
  );

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-white text-zinc-900">
      <header className={`flex flex-wrap items-center justify-between gap-4 px-6 py-3.5 ${empty ? "" : "border-b border-zinc-100"}`}>
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-teal-800">
            <Shield className="text-white" />
          </span>
          <span className="font-bold">청년 정책 안내</span>
        </div>
        <button
          type="button"
          onClick={() => update(EMPTY)}
          disabled={saved.turns.length === 0 || pending !== null}
          className="flex min-h-10 items-center gap-1.5 rounded-full border border-zinc-200 px-3.5 text-sm text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          새 대화
        </button>
      </header>

      {empty ? (
        <>
          <main className="flex flex-1 flex-col items-center justify-center px-6 pb-16 pt-10">
            <div className="flex w-full max-w-[720px] flex-col gap-7">
              <div className="flex flex-col gap-2.5 text-center">
                <h1 className="text-[32px] font-bold leading-snug tracking-tight">어떤 지원이 필요하세요?</h1>
                <p className="leading-relaxed text-zinc-600">
                  상황을 편하게 말해 주세요. 나이·사는 곳·취업 상태처럼 말씀에 들어 있는 조건으로 받을 수 있는 청년 정책을 추천해 드려요.
                </p>
              </div>
              {composer}
              <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-2.5">
                {EXAMPLES.map((e) => (
                  <button
                    key={e.text}
                    type="button"
                    onClick={() => send(e.text)}
                    className="flex flex-col items-start gap-1.5 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3.5 text-left hover:border-zinc-300 hover:bg-zinc-100"
                  >
                    <span className="text-[13px] font-bold text-teal-800">{e.topic}</span>
                    <span className="text-sm leading-normal text-zinc-700">{e.text}</span>
                  </button>
                ))}
              </div>
            </div>
          </main>
          <footer className="px-6 pb-6 pt-4 text-center text-xs leading-relaxed text-zinc-500">
            대화와 조건은 이 브라우저에만 저장돼요. 소득 금액·이름·주소는 검색에 쓰지 않아요. 최종 자격은 각 운영 기관이 정해요.
          </footer>
        </>
      ) : (
        <>
          <main className="flex flex-1 justify-center px-6 pb-6 pt-8">
            <ol className="flex w-full max-w-[760px] flex-col gap-7" aria-live="polite">
              {saved.turns.map((t, i) => (
                <li key={i} className="flex flex-col gap-7">
                  <UserBubble turn={t} />
                  <Assistant>
                    {t.result.ok ? (
                      <Reply data={t.result.data} reJudged={Boolean(t.answered || t.extra)} removed={t.removed ?? []} />
                    ) : (
                      <p className="rounded-2xl bg-orange-50 px-4 py-3 text-orange-900">{t.result.message}</p>
                    )}
                  </Assistant>
                </li>
              ))}
              {pending !== null && (
                <li>
                  <Assistant>
                    <Progress key={pending} since={pending} />
                  </Assistant>
                </li>
              )}
            </ol>
            <div ref={bottom} />
          </main>
          <div className="sticky bottom-0 flex justify-center bg-gradient-to-b from-white/0 to-white to-30% px-6 pb-5 pt-3">
            <div className="flex w-full max-w-[760px] flex-col gap-2">
              {composer}
              <p className="text-center text-xs text-zinc-500">최종 자격은 각 운영 기관이 정해요. 신청 전에 공고를 꼭 확인하세요.</p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** 답을 기다리는 동안 단계와 흐른 초. 단계는 시간으로 어림한 것이다(lib/ui/progress.ts, log/063) */
function Progress({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const elapsed = Math.max(0, now - since);
  return (
    <div className="flex flex-col gap-1.5 pt-1 text-sm" aria-live="polite">
      <ol className="flex flex-col gap-1">
        {stagesAt(elapsed).map((s) => (
          <li key={s.label} className={s.state === "next" ? "text-zinc-400" : s.state === "now" ? "font-medium" : "text-zinc-500"}>
            <span aria-hidden className="inline-block w-5">{s.state === "done" ? "✓" : s.state === "now" ? "…" : "·"}</span>
            {s.label}
          </li>
        ))}
      </ol>
      <p className="text-zinc-500">{Math.floor(elapsed / 1000)}초 지났어요. 보통 10~20초 걸려요.</p>
    </div>
  );
}

function Shield({ className }: { className: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

function Composer({ value, onChange, onSubmit, canSend, rows, placeholder }: { value: string; onChange: (v: string) => void; onSubmit: () => void; canSend: boolean; rows: number; placeholder: string }) {
  return (
    <form
      className="flex items-end gap-2.5 rounded-3xl border border-zinc-300 bg-white py-2.5 pl-[18px] pr-2.5 shadow-[0_4px_20px_rgba(24,24,27,0.06)] focus-within:border-zinc-500"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSubmit();
          }
        }}
        maxLength={MAX}
        rows={rows}
        placeholder={placeholder}
        aria-label="질문"
        className="flex-1 resize-none bg-transparent py-2 leading-relaxed outline-none placeholder:text-zinc-400"
      />
      <div className="flex flex-col items-end gap-1">
        {value.length > 0 && <span className="text-xs text-zinc-500">{value.length} / {MAX}</span>}
        <button type="submit" disabled={!canSend} aria-label="보내기" className="flex h-11 w-11 items-center justify-center rounded-full bg-zinc-900 text-white disabled:opacity-30">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      </div>
    </form>
  );
}

function UserBubble({ turn }: { turn: Saved["turns"][number] }) {
  const cls = "max-w-[80%] self-end rounded-[20px] bg-zinc-100 px-[18px] py-3 leading-relaxed";
  if (!turn.answered && !turn.extra)
    return (
      <>
        <p className={cls}>{turn.question}</p>
        {turn.removed && turn.removed.length > 0 && (
          <p className="-mt-5 flex items-center gap-1.5 self-end text-[13px] text-zinc-500">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
            보내기 전에 지운 정보: {turn.removed.join("·")}. 서버와 AI에 전달되지 않았어요.
          </p>
        )}
      </>
    );
  return (
    <div className={cls}>
      <p>추가 정보를 알려 드렸어요</p>
      <ul className="mt-1 text-sm text-zinc-600">
        {turn.answered?.map((a) => (
          <li key={a.name}>
            {a.name}: {a.answer}
          </li>
        ))}
        {turn.extra && <li className="whitespace-pre-line">{turn.extra}</li>}
      </ul>
    </div>
  );
}

function Assistant({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3.5">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-teal-50">
        <Shield className="text-teal-800" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-5">{children}</div>
    </div>
  );
}

/** 답변 한 턴: 조건 안내 → 찾은 정책(판정 상위, 불가 제외) → 다른 정책(접힘, 판정 안 함) → 더 알려 주면 좋은 정보 */
/** reJudged: 예전 "다시 판정" 턴(저장된 대화에 남아 있을 수 있다) */
function Reply({ data, reJudged, removed }: { data: ChatResponse; reJudged: boolean; removed: string[] }) {
  // 추천·비추천 구분 없이 한 목록(log/061). 해당 안 되는(불가) 정책만 뺀다. 예전에 저장된 대화에는 needs·others가 없다
  const shown = data.cards.filter((c) => c.verdict !== "불가");
  const others = data.others ?? [];

  return (
    <>
      <Lead data={data} reJudged={reJudged} removed={removed} />

      {shown.length > 0 && (
        <Section dot="bg-teal-700" title={`찾은 정책 ${shown.length}건`}>
          <p className="text-sm leading-relaxed text-zinc-600">신청할 수 있는지는 공고에서 직접 확인해 주세요. 노란 표시는 공고에서 더 확인해야 할 조건이에요.</p>
          {shown.map((c) => (
            <article key={c.id} className="flex flex-col gap-2 rounded-2xl border border-zinc-200 px-[18px] py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <h3 className="font-bold">{c.name}</h3>
                <Deadline card={c} />
              </div>
              {c.operator && <p className="text-[13px] text-zinc-500">{c.operator}</p>}
              <Needs needs={c.needs ?? []} />
              <p className="text-sm leading-relaxed text-zinc-700">{c.reason}</p>
              <Link card={c} />
            </article>
          ))}
        </Section>
      )}

      {others.length > 0 && (
        <details className="border-t border-zinc-100 pt-3.5">
          <summary className="flex cursor-pointer items-center gap-2 text-[15px] font-bold">
            <span className="h-2 w-2 rounded-full bg-zinc-400" />
            다른 정책 {others.length}건 더 보기
          </summary>
          <ul className="mt-2.5 flex flex-col divide-y divide-zinc-100">
            {others.map((o) => (
              <li key={o.id} className="flex flex-col gap-1.5 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <span className="text-[15px] font-medium">{o.name}</span>
                  <Deadline card={o} />
                </div>
                {o.operator && <p className="text-[13px] text-zinc-500">{o.operator}</p>}
                <Needs needs={o.needs ?? []} />
                <Link card={o} small />
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[13px] text-zinc-500">자격은 판정하지 않은 목록이에요. 공고에서 직접 확인해 주세요.</p>
        </details>
      )}

      {data.askMore.length > 0 && data.cards.length > 0 && (
        <div className="flex flex-col gap-2.5 rounded-2xl bg-teal-50/60 px-[18px] py-4">
          <p className="text-[15px] leading-relaxed">지금 알려 주신 정보로는 이게 최선이에요. 아래 정보를 알려 주시면 더 많고 정확한 정책을 찾아 드릴 수 있어요.</p>
          <ul className="flex flex-wrap gap-1.5">
            {data.askMore.map((a) => (
              <li key={a} className="rounded-full border border-teal-200 bg-white px-3 py-1.5 text-[13px]">
                {a}
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.more > others.length && <p className="text-[13px] text-zinc-500">비슷한 정책이 {data.more - others.length}건 더 있어요. 질문을 더 구체적으로 하면 다른 정책을 볼 수 있어요.</p>}
    </>
  );
}

/** 맨 앞 안내: 판정 불가면 솔직히 말하고, 아니면 읽은 조건과 "○○ 조건에 부합하는 정책들입니다"(D24 C·E·F) */
function Lead({ data, reJudged, removed }: { data: ChatResponse; reJudged: boolean; removed: string[] }) {
  // 브라우저에서 이미 가린 종류는 다시 알리지 않는다(서버의 "주소" = 가린 "상세 주소")
  const sensitive = data.sensitive.filter((s) => !removed.includes(s) && !(s === "주소" && removed.includes("상세 주소")));
  const lines: string[] = [];
  if (data.status === "cannot_judge") {
    lines.push(
      data.cards.length === 0
        ? "질문에 맞는 정책을 찾지 못해 판단할 수 없어요. 질문을 바꾸거나 온통청년에서 직접 찾아봐 주세요."
        : "지금은 자격을 판단하지 못했어요. 찾은 정책은 아래에 두었으니 공고에서 직접 확인해 주세요.",
    );
  } else {
    if (reJudged) lines.push("알려 주신 정보를 반영해 다시 판정했어요.");
    // 해당 안 되는(불가) 정책은 화면에 없다. 그것만 남았으면 "부합하는 정책" 대신 못 찾았다고 말한다
    if (data.cards.length > 0 && data.cards.every((c) => !c.recommend && c.verdict === "불가")) lines.push("알려 주신 조건에 맞는 정책을 찾지 못했어요. 질문을 바꾸거나 정보를 더 알려 주시면 다시 찾아 볼게요.");
    else lines.push(data.conditions.length > 0 ? `${data.conditions.join(", ")} 조건에 부합하는 정책들입니다.` : "알려 주신 조건이 없어 질문 내용과 가장 가까운 정책들을 골랐어요.");
  }
  if (data.cards.some((c) => c.recommend || c.verdict !== "불가")) lines.push(NOTICE);
  return (
    <div className="flex flex-col gap-2.5">
      {data.conditions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] text-zinc-500">읽은 조건</span>
          {data.conditions.map((c) => (
            <span key={c} className="rounded-full bg-zinc-100 px-2.5 py-1 text-[13px] font-medium">
              {c}
            </span>
          ))}
        </div>
      )}
      <p className="leading-relaxed">{lines.join(" ")}</p>
      {data.regionScope === "nationwide" && data.cards.length > 0 && (
        <Note icon={<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />}>
          사는 곳을 몰라 전국 대상 정책만 찾았어요. 사는 지역(시·도, 서울은 구까지)을 알려 주시면 지역 정책도 찾아 드려요.
        </Note>
      )}
      {sensitive.length > 0 && (
        <Note icon={<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>}>
          {sensitive.join("·")} 정보는 민감한 정보라 검색에 이용하지 않았어요.
        </Note>
      )}
    </div>
  );
}

function Note({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-[13px] text-zinc-500">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mt-0.5 shrink-0">
        {icon}
      </svg>
      <span>{children}</span>
    </p>
  );
}

function Section({ dot, title, children }: { dot: string; title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="flex items-center gap-2 text-[15px] font-bold">
        <span className={`h-2 w-2 rounded-full ${dot}`} />
        {title}
      </h2>
      {children}
    </section>
  );
}

const Deadline = ({ card }: { card: Pick<Card, "applyEnd"> }) => <span className="text-xs text-zinc-500">{card.applyEnd ? `신청 마감 ${card.applyEnd}` : "상시 신청"}</span>;

function Link({ card, small }: { card: Pick<Card, "url">; small?: boolean }) {
  if (!card.url) return null;
  return (
    <a href={card.url} target="_blank" rel="noopener noreferrer" className={`font-medium text-teal-800 hover:text-teal-950 hover:underline ${small ? "text-[13px]" : "text-sm"}`}>
      공고 확인하기 ↗
    </a>
  );
}

/** 공고에서 더 확인할 조건 라벨(log/061). 서버 규칙으로 만든 이름만 보여 준다 */
function Needs({ needs }: { needs: string[] }) {
  if (needs.length === 0) return null;
  return (
    <ul className="flex flex-wrap items-center gap-1.5" aria-label="공고에서 확인할 조건">
      {needs.map((n) => (
        <li key={n} className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[12px] font-medium text-amber-900">
          확인: {n}
        </li>
      ))}
    </ul>
  );
}
