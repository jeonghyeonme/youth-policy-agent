"use client";
// 채팅 화면(T9). 조건은 선택지로만 받고(D10), 대화는 이 브라우저의 sessionStorage에만 둔다(D11, D21).
import { useState, useSyncExternalStore } from "react";
import type { Card, ChatResponse } from "@/lib/chat/types.ts";
import type { Verdict } from "@/lib/policy/types.ts";
import { AGES, HOUSEHOLDS, HOUSINGS, INCOMES, JOBS, MARITAL, REGIONS, SCHOOLS } from "@/lib/ui/options.ts";
import type { Option } from "@/lib/ui/options.ts";
import { sendChat } from "@/lib/ui/send.ts";
import { load, save } from "@/lib/ui/session.ts";
import type { Profile, Saved } from "@/lib/ui/session.ts";

type Draft = Record<"age" | "sggCode" | "job" | "school" | "marital" | "incomeBand" | "housing" | "householdSize", string>;

const BLANK: Draft = { age: "", sggCode: "", job: "", school: "", marital: "", incomeBand: "", housing: "", householdSize: "" };

const toDraft = (p: Profile | null): Draft =>
  p
    ? {
        age: String(p.age),
        sggCode: p.sggCode,
        job: p.job,
        school: p.school ?? "",
        marital: p.marital ?? "",
        incomeBand: p.incomeBand ?? "",
        housing: p.housing ?? "",
        householdSize: p.householdSize ? String(p.householdSize) : "",
      }
    : BLANK;

/** 필수(나이·지역·취업 상태)가 비면 null. 고르지 않은 선택 항목은 보내지 않는다. */
const toProfile = (d: Draft): Profile | null => {
  if (!d.age || !d.sggCode || !d.job) return null;
  return {
    age: Number(d.age),
    sggCode: d.sggCode,
    job: d.job,
    ...(d.school && { school: d.school }),
    ...(d.marital && { marital: d.marital }),
    ...(d.incomeBand && { incomeBand: d.incomeBand as Profile["incomeBand"] }),
    ...(d.housing && { housing: d.housing as Profile["housing"] }),
    ...(d.householdSize && { householdSize: Number(d.householdSize) }),
  };
};

const storage = () => (typeof window === "undefined" ? undefined : window.sessionStorage);

const EXAMPLES = ["아직 취업 못 했는데 받을 수 있는 지원금 있어요?", "자취를 시작하는데 월세 지원 받을 수 있나요?", "창업을 준비 중인데 지원받을 수 있는 게 있을까요?"];

const noop = () => () => {};

/** sessionStorage는 브라우저에만 있어서, 저장된 대화를 읽는 화면은 브라우저에서만 그린다 */
export default function Chat() {
  const inBrowser = useSyncExternalStore(noop, () => true, () => false);
  return inBrowser ? <ChatScreen initial={load(storage())} /> : <div className="flex-1" />;
}

function ChatScreen({ initial }: { initial: Saved }) {
  const [saved, setSaved] = useState<Saved>(initial);
  const [draft, setDraft] = useState<Draft>(() => toDraft(initial.profile));
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [profileOpen, setProfileOpen] = useState(initial.profile === null);

  const update = (next: Saved) => {
    setSaved(next);
    save(storage(), next);
  };

  const profile = toProfile(draft);
  const canSend = profile !== null && question.trim().length > 0 && question.length <= 300 && !pending;

  const submit = async () => {
    if (!canSend || !profile) return;
    const q = question.trim();
    setPending(true);
    setProfileOpen(false);
    const result = await sendChat({ question: q, profile });
    update({ profile, turns: [...saved.turns, { question: q, result }] });
    setQuestion("");
    setPending(false);
  };

  const field = (key: keyof Draft) => ({
    value: draft[key],
    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setDraft({ ...draft, [key]: e.target.value }),
  });

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">청년 정책 안내 에이전트</h1>
        <p className="text-zinc-600 dark:text-zinc-400">내 조건을 고르고 궁금한 것을 물어보면, 받을 수 있는 청년 정책을 근거와 함께 알려 드려요.</p>
      </header>

      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => setProfileOpen(!profileOpen)}
          className="flex w-full items-center justify-between px-4 py-3 text-left"
          aria-expanded={profileOpen}
        >
          <span className="font-medium">내 조건</span>
          <span className="text-sm text-zinc-500">{profile ? summary(draft) : "나이·지역·취업 상태는 꼭 골라 주세요"}</span>
        </button>
        {profileOpen && (
          <div className="grid grid-cols-1 gap-3 border-t border-zinc-200 px-4 py-4 sm:grid-cols-2 dark:border-zinc-800">
            <Select label="나이" required {...field("age")} options={AGES.map((a) => ({ value: String(a), label: `${a}세` }))} />
            <label className="flex flex-col gap-1 text-sm">
              <span>
                사는 곳 <span className="text-orange-700 dark:text-orange-400">*</span>
              </span>
              <select className={SELECT} {...field("sggCode")}>
                <option value="">선택</option>
                {REGIONS.map((r) => (
                  <optgroup key={r.sido} label={r.sido}>
                    {r.items.map((o) => (
                      <option key={o.value} value={o.value}>
                        {r.sido} {o.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <span className="text-xs text-zinc-500">지금은 서울만 고를 수 있어요</span>
            </label>
            <Select label="취업 상태" required {...field("job")} options={JOBS} />
            <Select label="학력" {...field("school")} options={SCHOOLS} />
            <Select label="혼인" {...field("marital")} options={MARITAL} />
            <Select label="연 소득(본인)" {...field("incomeBand")} options={INCOMES} />
            <Select label="주택" {...field("housing")} options={HOUSINGS} />
            <Select label="가구원 수" {...field("householdSize")} options={HOUSEHOLDS} />
            <p className="text-xs text-zinc-500 sm:col-span-2">고른 값은 이 브라우저에만 저장되고, 답변을 만드는 데만 씁니다. 금액·주소는 묻지 않아요.</p>
          </div>
        )}
      </section>

      <ol className="flex flex-col gap-6" aria-live="polite">
        {saved.turns.map((t, i) => (
          <li key={i} className="flex flex-col gap-3">
            <p className="self-end rounded-2xl bg-zinc-900 px-4 py-2 text-white dark:bg-zinc-100 dark:text-zinc-900">{t.question}</p>
            {t.result.ok ? <Answer data={t.result.data} /> : <p className="rounded-lg bg-orange-50 px-4 py-3 text-orange-900 dark:bg-orange-950 dark:text-orange-100">{t.result.message}</p>}
          </li>
        ))}
        {pending && <li className="text-zinc-500">정책을 찾고 자격을 확인하고 있어요. 10초 정도 걸려요…</li>}
      </ol>

      {saved.turns.length === 0 && !pending && (
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((e) => (
            <button key={e} type="button" onClick={() => setQuestion(e)} className="rounded-full border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">
              {e}
            </button>
          ))}
        </div>
      )}

      <form
        className="sticky bottom-0 flex flex-col gap-2 bg-background pb-4 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="flex gap-2">
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            maxLength={300}
            rows={2}
            placeholder={profile ? "궁금한 것을 물어보세요" : "먼저 내 조건에서 나이·지역·취업 상태를 골라 주세요"}
            className="flex-1 resize-none rounded-xl border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
            aria-label="질문"
          />
          <button type="submit" disabled={!canSend} className="rounded-xl bg-zinc-900 px-4 font-medium text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900">
            묻기
          </button>
        </div>
        <div className="flex justify-between text-xs text-zinc-500">
          <span>최종 자격은 각 운영 기관이 정해요. 신청 전에 공고를 꼭 확인하세요.</span>
          {saved.turns.length > 0 && (
            <button type="button" onClick={() => update({ ...saved, turns: [] })} className="underline">
              대화 지우기
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

const SELECT = "rounded-lg border border-zinc-300 bg-transparent px-2 py-2 dark:border-zinc-700";

function Select({ label, required, options, value, onChange }: { label: string; required?: boolean; options: Option[]; value: string; onChange: React.ChangeEventHandler<HTMLSelectElement> }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span>
        {label} {required && <span className="text-orange-700 dark:text-orange-400">*</span>}
      </span>
      <select className={SELECT} value={value} onChange={onChange}>
        <option value="">{required ? "선택" : "선택 안 함"}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const summary = (d: Draft): string => {
  const region = REGIONS.flatMap((r) => r.items).find((o) => o.value === d.sggCode)?.label ?? "";
  const job = JOBS.find((o) => o.value === d.job)?.label ?? "";
  return `${d.age}세 · ${region} · ${job}`;
};

const VERDICT: Record<Verdict, { label: string; className: string }> = {
  가능: { label: "받을 수 있어 보여요", className: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100" },
  "확인 필요": { label: "확인이 필요해요", className: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100" },
  불가: { label: "해당되지 않아요", className: "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200" },
};

const ORDER: Record<Verdict, number> = { 가능: 0, "확인 필요": 1, 불가: 2 };

function Answer({ data }: { data: ChatResponse }) {
  if (data.cards.length === 0) {
    return <p className="rounded-lg bg-zinc-100 px-4 py-3 dark:bg-zinc-900">조건에 맞는 정책을 찾지 못했어요. 질문을 바꾸거나 내 조건을 다시 확인해 주세요.</p>;
  }
  const cards = [...data.cards].sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict]);
  const count = (v: Verdict) => data.cards.filter((c) => c.verdict === v).length;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        조건에 맞는 정책 {data.matched}건 중 {data.cards.length}건을 살펴봤어요. 받을 수 있어 보여요 {count("가능")}건 · 확인 필요 {count("확인 필요")}건 · 해당 안 됨 {count("불가")}건
      </p>
      {cards.map((c) => (
        <PolicyCard key={c.id} card={c} />
      ))}
      {data.more > 0 && <p className="text-sm text-zinc-500">비슷한 정책이 {data.more}건 더 있어요. 질문을 더 구체적으로 하면 다른 정책을 볼 수 있어요.</p>}
    </div>
  );
}

function PolicyCard({ card }: { card: Card }) {
  const v = VERDICT[card.verdict];
  return (
    <article className="flex flex-col gap-2 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-0.5 text-sm font-medium ${v.className}`}>{v.label}</span>
        <span className="text-xs text-zinc-500">{card.applyEnd ? `신청 마감 ${card.applyEnd}` : "상시 신청"}</span>
      </div>
      <h3 className="font-semibold">{card.name}</h3>
      <p className="text-xs text-zinc-500">{card.operator}</p>
      <p className="text-sm">{card.reason}</p>
      {card.askUser && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">확인할 것: {card.askUser}</p>}
      <details className="text-sm text-zinc-600 dark:text-zinc-400">
        <summary className="cursor-pointer">지원 내용</summary>
        <p className="mt-1 whitespace-pre-line">{card.support}</p>
      </details>
      {card.url && (
        <a href={card.url} target="_blank" rel="noopener noreferrer" className="self-start text-sm font-medium underline">
          자세히 보기·신청하기
        </a>
      )}
    </article>
  );
}
