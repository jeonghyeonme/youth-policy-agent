"use client";
// 채팅 화면(T9, D24). 조건 입력란 없이 질문만 받는다. 서버가 질문에서 뽑은 조건(코드 값)을 돌려주면
// 이 브라우저의 sessionStorage에만 두었다가 다음 요청에 보낸다(D11, D21, D24).
// 결과를 먼저 보여 주고(추천·비추천), 그 뒤에 더 알려 주면 좋은 정보를 묻는다.
// 생김새는 UI 시안(디자인 캔버스 "청년 정책 안내 에이전트 UI 시안", 2026-12-06)을 따른다.
import { useState, useSyncExternalStore } from "react";
import { ANSWERS } from "@/lib/chat/types.ts";
import type { Answer, Card, ChatResponse } from "@/lib/chat/types.ts";
import { followUpRequest, sendChat } from "@/lib/ui/send.ts";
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

function ChatScreen({ initial }: { initial: Saved }) {
  const [saved, setSaved] = useState<Saved>(initial);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);

  const update = (next: Saved) => {
    setSaved(next);
    save(storage(), next);
  };

  const canSend = question.trim().length > 0 && question.length <= MAX && !pending;

  const submit = async () => {
    if (!canSend) return;
    const q = question.trim();
    setPending(true);
    const result = await sendChat({ question: q, profile: saved.profile, ...(saved.previous && { previous: saved.previous }) });
    update(addTurn(saved, { question: q, result }));
    setQuestion("");
    setPending(false);
  };

  /** 고른 확인 질문 답과 추가 정보로 "추가 확인 필요" 카드만 다시 판정한다(D21, D24) */
  const reJudge = async (question: string, data: ChatResponse, picked: Record<string, Answer>, extra: string) => {
    if (pending) return;
    const req = followUpRequest(question, data, saved.profile, picked, extra);
    if (!req) return;
    setPending(true);
    const result = await sendChat(req);
    const answered = data.cards.filter((c) => c.askUser && picked[c.id] && c.verdict === "확인 필요").map((c) => ({ name: c.name, question: c.askUser!, answer: picked[c.id] }));
    update(addTurn(saved, { question, answered, ...(extra.trim() && { extra: extra.trim() }), result }));
    setPending(false);
  };

  const empty = saved.turns.length === 0 && !pending;
  const composer = (
    <Composer
      value={question}
      onChange={setQuestion}
      onSubmit={submit}
      canSend={canSend}
      rows={empty ? 2 : 1}
      placeholder={empty ? "예: 서울 마포구 사는 26살인데 아직 취업 못 했어요. 받을 수 있는 지원금 있어요?" : "더 묻거나 조건을 알려 주세요 (예: 27살이고 관악구 살아요)"}
    />
  );

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className={`flex flex-wrap items-center justify-between gap-4 px-6 py-3.5 ${empty ? "" : "border-b border-zinc-100 dark:border-zinc-900"}`}>
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-teal-800">
            <Shield className="text-white" />
          </span>
          <span className="font-bold">청년 정책 안내</span>
        </div>
        <button
          type="button"
          onClick={() => update(EMPTY)}
          disabled={saved.turns.length === 0 || pending}
          className="flex min-h-10 items-center gap-1.5 rounded-full border border-zinc-200 px-3.5 text-sm text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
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
                <p className="leading-relaxed text-zinc-600 dark:text-zinc-400">
                  상황을 편하게 말해 주세요. 나이·사는 곳·취업 상태처럼 말씀에 들어 있는 조건으로 받을 수 있는 청년 정책을 추천해 드려요.
                </p>
              </div>
              {composer}
              <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-2.5">
                {EXAMPLES.map((e) => (
                  <button
                    key={e.text}
                    type="button"
                    onClick={() => setQuestion(e.text)}
                    className="flex flex-col items-start gap-1.5 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3.5 text-left hover:border-zinc-300 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800"
                  >
                    <span className="text-[13px] font-bold text-teal-800 dark:text-teal-400">{e.topic}</span>
                    <span className="text-sm leading-normal text-zinc-700 dark:text-zinc-300">{e.text}</span>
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
                      <Reply data={t.result.data} reJudged={Boolean(t.answered || t.extra)} busy={pending} onReJudge={(picked, extra) => t.result.ok && reJudge(t.question, t.result.data, picked, extra)} />
                    ) : (
                      <p className="rounded-2xl bg-orange-50 px-4 py-3 text-orange-900 dark:bg-orange-950 dark:text-orange-100">{t.result.message}</p>
                    )}
                  </Assistant>
                </li>
              ))}
              {pending && (
                <li>
                  <Assistant>
                    <p className="pt-1 text-zinc-500">정책을 찾고 자격을 확인하고 있어요. 10초 정도 걸려요…</p>
                  </Assistant>
                </li>
              )}
            </ol>
          </main>
          <div className="sticky bottom-0 flex justify-center bg-gradient-to-b from-white/0 to-white to-30% px-6 pb-5 pt-3 dark:from-zinc-950/0 dark:to-zinc-950">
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
      className="flex items-end gap-2.5 rounded-3xl border border-zinc-300 bg-white py-2.5 pl-[18px] pr-2.5 shadow-[0_4px_20px_rgba(24,24,27,0.06)] focus-within:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900"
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
        <button type="submit" disabled={!canSend} aria-label="보내기" className="flex h-11 w-11 items-center justify-center rounded-full bg-zinc-900 text-white disabled:opacity-30 dark:bg-zinc-100 dark:text-zinc-900">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      </div>
    </form>
  );
}

function UserBubble({ turn }: { turn: Saved["turns"][number] }) {
  const cls = "max-w-[80%] self-end rounded-[20px] bg-zinc-100 px-[18px] py-3 leading-relaxed dark:bg-zinc-800";
  if (!turn.answered && !turn.extra) return <p className={cls}>{turn.question}</p>;
  return (
    <div className={cls}>
      <p>추가 정보를 알려 드렸어요</p>
      <ul className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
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
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-teal-50 dark:bg-teal-950">
        <Shield className="text-teal-800 dark:text-teal-400" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-5">{children}</div>
    </div>
  );
}

/** 답변 한 턴: 조건 안내 → 추천 → 비추천(추가 확인 필요, 다시 판정) → 비추천(해당 안 됨, 접힘) → 더 알려 주면 좋은 정보 */
function Reply({ data, reJudged, busy, onReJudge }: { data: ChatResponse; reJudged: boolean; busy: boolean; onReJudge: (picked: Record<string, Answer>, extra: string) => void }) {
  const [picked, setPicked] = useState<Record<string, Answer>>({});
  const [extra, setExtra] = useState("");

  const recommended = data.cards.filter((c) => c.recommend);
  const open = data.cards.filter((c) => !c.recommend && c.verdict === "확인 필요");
  const notFit = data.cards.filter((c) => !c.recommend && c.verdict === "불가");
  const answeredCount = open.filter((c) => c.askUser && picked[c.id]).length;
  const ready = answeredCount > 0 || extra.trim().length > 0;

  return (
    <>
      <Lead data={data} reJudged={reJudged} />

      {recommended.length > 0 && (
        <Section dot="bg-teal-700" title={`추천 ${recommended.length}건`}>
          {recommended.map((c) => (
            <article key={c.id} className="flex flex-col gap-2 rounded-2xl border border-zinc-200 px-[18px] py-4 dark:border-zinc-800">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <h3 className="font-bold">{c.name}</h3>
                <Deadline card={c} />
              </div>
              {c.operator && <p className="text-[13px] text-zinc-500">{c.operator}</p>}
              <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">{c.reason}</p>
              <div className="flex flex-wrap items-center gap-4">
                <Link card={c} />
                <Support card={c} />
              </div>
            </article>
          ))}
        </Section>
      )}

      {open.length > 0 && (
        <Section dot="bg-amber-700" title={`비추천 · 추가 확인이 필요해요 ${open.length}건`}>
          <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">지금 정보로는 대상인지 알 수 없어 추천하지 않았어요. 아래 질문에 답하거나 정보를 더 알려 주시겠어요?</p>
          {open.map((c) => (
            <article key={c.id} className="flex flex-col gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/60 px-[18px] py-4 dark:border-amber-900 dark:bg-amber-950/40">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <h3 className="font-bold">{c.name}</h3>
                <Link card={c} small />
              </div>
              <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">{c.reason}</p>
              {c.askUser && (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-2 text-sm font-medium text-orange-900 dark:text-orange-200">{c.askUser}</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {ANSWERS.map((a) => {
                      const on = picked[c.id] === a;
                      return (
                        <button
                          key={a}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setPicked({ ...picked, [c.id]: a })}
                          className={`min-h-10 rounded-full border px-[18px] text-sm ${on ? "border-orange-900 bg-orange-900 text-white dark:border-orange-200 dark:bg-orange-200 dark:text-orange-950" : "border-amber-300 bg-white text-zinc-700 hover:bg-amber-50 dark:border-amber-800 dark:bg-zinc-900 dark:text-zinc-300"}`}
                        >
                          {a}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}
            </article>
          ))}
          <div className="flex flex-col gap-2.5 rounded-2xl border border-zinc-300 px-4 py-3.5 focus-within:border-zinc-500 dark:border-zinc-700">
            <label className="flex flex-col gap-2.5 text-sm font-medium">
              <span>
                추가 정보 <span className="font-normal text-zinc-500">(선택)</span>
              </span>
              <textarea
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                maxLength={MAX}
                rows={2}
                placeholder="예: 대학교 졸업했고 혼자 살아요"
                className="resize-none bg-transparent text-[15px] font-normal leading-relaxed outline-none placeholder:text-zinc-400"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13px] text-zinc-500">{answeredCount > 0 ? `답 ${answeredCount}개 선택됨` : "답을 고르거나 정보를 적어 주세요"}</span>
              <button
                type="button"
                disabled={busy || !ready}
                onClick={() => onReJudge(picked, extra)}
                className="min-h-11 rounded-full bg-zinc-900 px-5 text-sm font-medium text-white disabled:opacity-30 dark:bg-zinc-100 dark:text-zinc-900"
              >
                다시 판정
              </button>
            </div>
          </div>
        </Section>
      )}

      {notFit.length > 0 && (
        <details className="border-t border-zinc-100 pt-3.5 dark:border-zinc-900">
          <summary className="flex cursor-pointer items-center gap-2 text-[15px] font-bold">
            <span className="h-2 w-2 rounded-full bg-zinc-400" />
            비추천 · 해당되지 않아요 {notFit.length}건
          </summary>
          <div className="mt-2.5 flex flex-col gap-2.5">
            {notFit.map((c) => (
              <article key={c.id} className="flex flex-col gap-1.5 rounded-2xl border border-zinc-200 bg-zinc-50 px-[18px] py-3.5 dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <h3 className="text-[15px] font-bold text-zinc-600 dark:text-zinc-400">{c.name}</h3>
                  <Link card={c} small />
                </div>
                <p className="text-sm text-zinc-500">{c.reason}</p>
              </article>
            ))}
          </div>
        </details>
      )}

      {data.askMore.length > 0 && data.cards.length > 0 && (
        <div className="flex flex-col gap-2.5 rounded-2xl bg-teal-50/60 px-[18px] py-4 dark:bg-teal-950/40">
          <p className="text-[15px] leading-relaxed">지금 알려 주신 정보로는 이게 최선이에요. 아래 정보를 알려 주시면 더 많고 정확한 정책을 찾아 드릴 수 있어요.</p>
          <ul className="flex flex-wrap gap-1.5">
            {data.askMore.map((a) => (
              <li key={a} className="rounded-full border border-teal-200 bg-white px-3 py-1.5 text-[13px] dark:border-teal-900 dark:bg-zinc-900">
                {a}
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.more > 0 && <p className="text-[13px] text-zinc-500">비슷한 정책이 {data.more}건 더 있어요. 질문을 더 구체적으로 하면 다른 정책을 볼 수 있어요.</p>}
    </>
  );
}

/** 맨 앞 안내: 판정 불가면 솔직히 말하고, 아니면 읽은 조건과 "○○ 조건에 부합하는 정책들입니다"(D24 C·E·F) */
function Lead({ data, reJudged }: { data: ChatResponse; reJudged: boolean }) {
  const lines: string[] = [];
  if (data.status === "cannot_judge") {
    lines.push(
      data.cards.length === 0
        ? "질문에 맞는 정책을 찾지 못해 판단할 수 없어요. 질문을 바꾸거나 온통청년에서 직접 찾아봐 주세요."
        : "지금은 자격을 판단하지 못했어요. 찾은 정책은 아래에 두었으니 공고에서 직접 확인해 주세요.",
    );
  } else {
    if (reJudged) lines.push("알려 주신 정보를 반영해 다시 판정했어요.");
    lines.push(data.conditions.length > 0 ? `${data.conditions.join(", ")} 조건에 부합하는 정책들입니다.` : "알려 주신 조건이 없어 질문 내용과 가장 가까운 정책들을 골랐어요.");
  }
  if (data.cards.length > 0) lines.push(NOTICE);
  return (
    <div className="flex flex-col gap-2.5">
      {data.conditions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] text-zinc-500">읽은 조건</span>
          {data.conditions.map((c) => (
            <span key={c} className="rounded-full bg-zinc-100 px-2.5 py-1 text-[13px] font-medium dark:bg-zinc-800">
              {c}
            </span>
          ))}
        </div>
      )}
      <p className="leading-relaxed">{lines.join(" ")}</p>
      {data.regionScope === "nationwide" && data.cards.length > 0 && (
        <Note icon={<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />}>
          사는 곳을 몰라 전국 대상 정책만 찾았어요. 사는 구를 알려 주시면 지역 정책도 찾아 드려요.
        </Note>
      )}
      {data.sensitive.length > 0 && (
        <Note icon={<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>}>
          {data.sensitive.join("·")} 정보는 민감한 정보라 검색에 이용하지 않았어요.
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

const Deadline = ({ card }: { card: Card }) => <span className="text-xs text-zinc-500">{card.applyEnd ? `신청 마감 ${card.applyEnd}` : "상시 신청"}</span>;

function Link({ card, small }: { card: Card; small?: boolean }) {
  if (!card.url) return null;
  return (
    <a href={card.url} target="_blank" rel="noopener noreferrer" className={`font-medium text-teal-800 hover:text-teal-950 hover:underline dark:text-teal-400 ${small ? "text-[13px]" : "text-sm"}`}>
      공고 확인하기 ↗
    </a>
  );
}

function Support({ card }: { card: Card }) {
  if (!card.support) return null;
  return (
    <details className="text-sm text-zinc-600 dark:text-zinc-400">
      <summary className="cursor-pointer">지원 내용</summary>
      <p className="mt-1.5 whitespace-pre-line">{card.support}</p>
    </details>
  );
}
