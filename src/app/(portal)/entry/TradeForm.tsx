"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { chooseQuoteAction, postDrawerTransferAction, postTradeAction, previewTradeAction } from "@/app/actions/trades";
import { useFormAction } from "@/components/useFormAction";
import { Icon, Note, cn } from "@/components/ui";
import type { ActionState } from "@/lib/action";
import { formatQty } from "@/lib/money";
import type { EntryOptions } from "@/server/services/trades";

/**
 * The entry line of the multi-currency desk. Every entry has two sides — what we received and
 * what we gave — and each side is Cash, Bank or "later" (the party's account):
 *
 *   In         money in, against the party's account (a deposit, or a receipt when the party owed it)
 *   Out        money out, against the party's account
 *   Exchange   one currency in, another out — both now, or one side "later" (a purchase or a sale on credit)
 *   Cash ⇄ Bank   the same currency between its two pockets
 *
 * Every rate is typed for this entry and never remembered. The figures under the form come
 * from the database (ex.fn_trade_calc), so the cost and the profit shown are what will post.
 */

/** In (a party gives us money) · Out (we give a party money) · Exchange (one currency for another; a side left "Later"
 *  makes it a purchase or a sale on credit) · move (Cash ⇄ Bank). The database names each entry itself. */
export type TradeTab = "in" | "out" | "exchange" | "move";
type Via = "CASH" | "BANK" | "ACCOUNT";
type Dir = "unit" | "base";     // unit: 1 EUR = x USD ·  base: 1 USD = x CNY

type Props = { tab: TradeTab; preset?: "purchase" | "sale"; preParty?: string; opts: EntryOptions; today: string };
type Shared = Props & { onSaved: (m: string) => void; onFailed: () => void };

const num = (v: string) => { const n = Number(String(v).replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const fieldCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-200";
const rateCls = "w-full rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-200 placeholder:text-amber-700/60";
const numCls = "text-right tabular-nums";
const trim = (n: number, dp: number) => (Number.isFinite(n) && n > 0 ? String(Number(n.toFixed(dp))) : "");

function Label({ children, tone }: { children: ReactNode; tone?: "amber" }) {
  return <span className={cn("mb-1 block text-[11px] font-semibold uppercase tracking-wide", tone === "amber" ? "text-amber-700" : "text-slate-500")}>{children}</span>;
}

function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: ReactNode }> }) {
  return (
    <div className="flex overflow-hidden rounded-lg border border-slate-200 text-xs font-bold">
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)}
          className={cn("flex-1 px-2 py-2", value === o.value ? "bg-sky-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const VIA_NOW: Array<{ value: Via; label: string }> = [{ value: "CASH", label: "Cash" }, { value: "BANK", label: "Bank" }];
const VIA_ALL: Array<{ value: Via; label: string }> = [...VIA_NOW, { value: "ACCOUNT", label: "Later" }];

function PartyPick({ opts, value, onChange, autoFocus }: { opts: EntryOptions; value: string; onChange: (id: string) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const picked = opts.parties.find((p) => p.id === value) ?? null;
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (!s ? opts.parties : opts.parties.filter((p) => `${p.name} ${p.code} ${p.phone ?? ""}`.toLowerCase().includes(s))).slice(0, 8);
  }, [opts.parties, q]);
  const bal = opts.balances.filter((b) => b.partyId === value);
  return (
    <div>
      <label className="relative block">
        <Label>Party</Label>
        <input value={picked ? picked.name : q} autoComplete="off" autoFocus={autoFocus} placeholder="Type a name, code or mobile"
          onChange={(e) => { onChange(""); setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => { if (e.key === "Enter" && !picked && list[0]) { e.preventDefault(); onChange(list[0].id); setOpen(false); } }}
          className={fieldCls} />
        {open && !picked && (
          <ul className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
            {list.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">No party by that name — add one under People</li>}
            {list.map((p) => (
              <li key={p.id}><button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(p.id); setOpen(false); }}
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-sky-50">
                <span className="min-w-0 truncate"><b>{p.name}</b> <span className="text-slate-400">{p.code}</span></span>
              </button></li>
            ))}
          </ul>
        )}
      </label>
      {picked && (
        <p className="mt-1 flex flex-wrap gap-1 text-[11px]">
          {bal.length === 0 && <span className="text-slate-400">Nothing on this party&rsquo;s account</span>}
          {bal.map((b) => num(b.fx) > 0
            ? <span key={b.currency} className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">owes us {formatQty(b.fx)} {b.currency}</span>
            : <span key={b.currency} className="rounded-full bg-rose-50 px-2 py-0.5 font-semibold text-rose-700">we owe {formatQty(String(-num(b.fx)))} {b.currency}</span>)}
        </p>
      )}
    </div>
  );
}

/** The rate box of one currency: "1 EUR = [ ] USD", with a button to quote it the other way round.
 *  Until somebody has said which way round this currency is quoted, it asks — it never assumes. */
function RateBox({ cur, base, value, onChange, dir, onDir, label, optional, amount }: {
  cur: string; base: string; value: string; onChange: (v: string) => void; dir: Dir | null; onDir: (d: Dir) => void; label: string; optional?: boolean; amount?: string;
}) {
  if (cur === base) return <div><Label>{label}</Label><div className="rounded-lg border border-dashed border-slate-200 px-3 py-2 text-sm text-slate-400">{base} is the book currency — no rate</div></div>;
  if (dir === null) {
    const pick = "rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm font-bold tabular-nums text-amber-900 hover:bg-amber-100";
    return (
      <div>
        <Label tone="amber">How do you say the {cur} rate?</Label>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={pick} onClick={() => onDir("base")}>1 {base} = ? {cur}</button>
          <button type="button" className={pick} onClick={() => onDir("unit")}>1 {cur} = ? {base}</button>
        </div>
        <p className="mt-1 text-[11px] text-slate-500">Choose once. FX Desk will ask for the {cur} rate this way from now on; it can be changed under More → Currencies.</p>
      </div>
    );
  }
  const worth = valueOf(num(amount ?? ""), cur, base, num(value), dir);
  return (
    <label className="block">
      <Label tone="amber">{label}{optional ? " (only if needed)" : ""}</Label>
      <div className="flex items-center gap-2">
        <span className="whitespace-nowrap text-xs font-semibold text-slate-600">1 {dir === "unit" ? cur : base} =</span>
        <input inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} placeholder="type the rate" className={cn(rateCls, numCls)} />
        <span className="whitespace-nowrap text-xs font-semibold text-slate-600">{dir === "unit" ? base : cur}</span>
        <button type="button" title="Quote it the other way round" onClick={() => { onDir(dir === "unit" ? "base" : "unit"); onChange(""); }}
          className="rounded-lg border border-slate-200 px-2 py-2 text-xs text-slate-500 hover:bg-slate-50"><Icon name="fa-right-left" /></button>
      </div>
      {worth > 0 && <p className="mt-1 text-xs font-semibold tabular-nums text-slate-700" data-check-line>{formatQty(String(num(amount ?? "")))} {cur} = {formatQty(String(worth))} {base}</p>}
    </label>
  );
}

/** Which way round a currency is quoted is a habit of the desk. The company's choice (More → Currencies, or the
 *  first answer given here) decides; turning it round with the arrows is kept on this computer. Never a rate. */
const DIR_KEY = "fx_quote_dir";
const dirSubscribe = (fn: () => void) => { window.addEventListener("fx-quote-dir", fn); return () => window.removeEventListener("fx-quote-dir", fn); };
const dirSnapshot = () => { try { return window.localStorage.getItem(DIR_KEY) ?? "{}"; } catch { return "{}"; } };
function useDir(cur: string, opts: EntryOptions): [Dir | null, (d: Dir) => void] {
  const raw = useSyncExternalStore(dirSubscribe, dirSnapshot, () => "{}");
  const map = useMemo(() => { try { return JSON.parse(raw) as Record<string, Dir>; } catch { return {}; } }, [raw]);
  const company = opts.quote[cur] ?? null;
  const local = map[cur] === "base" || map[cur] === "unit" ? map[cur] : null;
  const set = (d: Dir) => {
    try { window.localStorage.setItem(DIR_KEY, JSON.stringify({ ...map, [cur]: d })); } catch { /* no storage */ }
    window.dispatchEvent(new Event("fx-quote-dir"));
    // the first answer for a currency nobody has chosen yet is kept for the whole company
    if (opts.dealRate && company === null && cur !== opts.base) void chooseQuoteAction(cur, d);
  };
  // before migration 0032 the form works as it did: "1 EUR = ? USD" unless turned round here
  return [local ?? company ?? (opts.dealRate ? null : "unit"), set];
}

const valueOf = (amount: number, cur: string, base: string, rate: number, dir: Dir | null) =>
  cur === base ? amount : rate > 0 && dir ? (dir === "unit" ? amount * rate : amount / rate) : 0;

/** A fresh reference for each press of Save, so a line sent twice by a slow connection posts once. */
const stamp = (e: FormEvent<HTMLFormElement>) => {
  const el = e.currentTarget.elements.namedItem("clientRef");
  if (el instanceof HTMLInputElement) el.value = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

function CommonRows({ today }: { today: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-[11rem_1fr_2fr]">
      <label className="block"><Label>Date</Label><input type="date" name="date" defaultValue={today} max={today} required className={fieldCls} /></label>
      <label className="block"><Label>Reference no.</Label><input name="referenceNo" maxLength={60} autoComplete="off" placeholder="bank ref / slip no." className={fieldCls} /></label>
      <label className="block"><Label>Note</Label><input name="narration" maxLength={300} autoComplete="off" placeholder="optional" className={fieldCls} /></label>
      <input type="hidden" name="clientRef" defaultValue="" />
    </div>
  );
}

const Err = ({ state }: { state: ActionState }) => state.error ? <Note tone="rose" icon="fa-circle-exclamation"><span className="whitespace-pre-line">{state.error}</span></Note> : null;

function useSaved(state: ActionState, p: { onSaved: (m: string) => void; onFailed: () => void }) {
  const seen = useRef(state);
  const { onSaved, onFailed } = p;
  useEffect(() => {
    if (state !== seen.current) { if (state.ok) onSaved(state.message ?? "Saved"); else if (state.error) onFailed(); }
    seen.current = state;
  }, [state, onSaved, onFailed]);
}

type PreviewOk = {
  inValue: string; outValue: string; costRate: string; soldRate: string; crossRate: string; profit: string; profitCurrency: string; holds: string; base: string;
  inCurrency: string; outCurrency: string; inAmount: string; outAmount: string; outVia: string; valuedAtCost: string; inCarriedRate: string; inRate: string;
};
type Preview = PreviewOk | { error: string } | null;

/**
 * A rate typed the wrong way round still makes a valid entry — only a hundred times too big or too small.
 * Before saving, the form compares what the typed rate makes one unit worth with what that currency is
 * carried at, and asks when they are far apart (or when there is nothing yet to compare it with).
 */
const FAR = 5;
function rateQuestion(pv: Preview, typedIn: boolean, typedOut: boolean): string | null {
  if (!pv || "error" in pv) return null;
  const say = (cur: string, unit: number) => `1 ${cur} = ${formatQty(String(unit), 6)} ${pv.base}  ·  1 ${pv.base} = ${formatQty(String(1 / unit), 1 / unit >= 10 ? 2 : 4)} ${cur}`;
  if ((typedIn || typedOut) && pv.inCurrency !== pv.base) {
    const unit = num(pv.inRate), ref = num(pv.inCarriedRate);
    const line = `${formatQty(pv.inAmount)} ${pv.inCurrency} = ${formatQty(pv.inValue)} ${pv.base}`;
    if (unit > 0 && !(ref > 0)) return `This is the first rate for ${pv.inCurrency}.\n${say(pv.inCurrency, unit)}\n${line}`;
    if (unit > 0 && (unit / ref > FAR || ref / unit > FAR)) return `This rate is far from what ${pv.inCurrency} is carried at (1 ${pv.inCurrency} = ${formatQty(String(ref), 6)} ${pv.base}).\n${say(pv.inCurrency, unit)}\n${line}`;
  }
  if (typedOut && pv.outCurrency !== pv.base && pv.outVia !== "ACCOUNT") {
    const unit = num(pv.soldRate), ref = num(pv.costRate);
    if (unit > 0 && ref > 0 && (unit / ref > FAR || ref / unit > FAR)) return `This rate is far from what ${pv.outCurrency} costs us (1 ${pv.outCurrency} = ${formatQty(String(ref), 6)} ${pv.base}).\n${say(pv.outCurrency, unit)}`;
  }
  return null;
}

/** Holds Save back once when the rate looks wrong; "Yes, save" lets exactly that entry through. */
function useRateGuard(pv: Preview, key: string, typedIn: boolean, typedOut: boolean) {
  const [asked, setAsked] = useState("");
  const question = rateQuestion(pv, typedIn, typedOut);
  const hold = (e: FormEvent<HTMLFormElement>) => {
    // "Yes, save" is itself a submit button: pressing it is the answer
    const by = (e.nativeEvent as SubmitEvent).submitter;
    if (question && !(by instanceof HTMLElement && by.dataset.rateOk === "1")) { e.preventDefault(); setAsked(key); return true; }
    return false;
  };
  const box = question && asked === key ? (
    <div className="rounded-lg border-2 border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-rate-question>
      <p className="whitespace-pre-line font-semibold tabular-nums">{question}</p>
      <div className="mt-2 flex items-center gap-2">
        <b>Is that right?</b>
        <button type="button" className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 font-bold text-slate-700 hover:bg-slate-50" onClick={() => setAsked("")}>No</button>
        <button type="submit" data-rate-ok="1" className="rounded-lg bg-sky-600 px-4 py-1.5 font-bold text-white hover:bg-sky-700">Yes, save</button>
      </div>
    </div>
  ) : null;
  return { hold, box };
}

/** Asks the database what the entry would post, a moment after the typing stops. */
function usePreview(fields: Record<string, string>, ready: boolean): Preview {
  const [got, setGot] = useState<{ key: string; pv: Preview }>({ key: "", pv: null });
  const key = JSON.stringify(fields);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const t = setTimeout(async () => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(JSON.parse(key) as Record<string, string>)) fd.set(k, v);
      const r = await previewTradeAction({}, fd);
      if (!live) return;
      setGot({ key, pv: r.ok && r.data ? (r.data as unknown as Preview) : r.error ? { error: r.error } : null });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [key, ready]);
  // only the answer to what is on the screen now — never the figures of a line since changed
  return ready && got.key === key ? got.pv : null;
}

function PreviewStrip({ pv, outCur, outVia, outDir = "unit" }: { pv: Preview; outCur: string; outVia: Via; outDir?: Dir | null }) {
  if (!pv) return null;
  if ("error" in pv) return <Note tone="amber" icon="fa-triangle-exclamation">{pv.error}</Note>;
  const profit = num(pv.profit);
  const tile = "rounded-lg bg-slate-50 px-3 py-2";
  return (
    <div className="grid gap-2 text-sm sm:grid-cols-4">
      <div className={tile}><div className="text-[11px] text-slate-500">Worth in the books</div><b>{formatQty(pv.inValue)} {pv.base}</b></div>
      {outVia !== "ACCOUNT" && outCur !== pv.base ? (
        <>
          <div className={tile}><div className="text-[11px] text-slate-500">{outCur} costs us (average)</div><b>{outDir === "base" && num(pv.costRate) > 0 ? `1 ${pv.base} = ${formatQty(String(1 / num(pv.costRate)), 4)} ${outCur}` : `1 ${outCur} = ${formatQty(pv.costRate, 6)} ${pv.base}`}</b></div>
          <div className={tile}><div className="text-[11px] text-slate-500">Cost of what we give</div><b>{formatQty(pv.outValue)} {pv.base}</b></div>
        </>
      ) : (
        <div className={cn(tile, "sm:col-span-2")}><div className="text-[11px] text-slate-500">Given, in the books</div><b>{formatQty(pv.outValue)} {pv.base}</b></div>
      )}
      <div className={cn(tile, profit > 0 && "bg-emerald-50", profit < 0 && "bg-rose-50")}>
        <div className="text-[11px] text-slate-500">{profit < 0 ? "Loss" : "Profit"}{profit !== 0 ? ` on ${pv.profitCurrency}` : ""}</div>
        <b className={cn(profit > 0 && "text-emerald-700", profit < 0 && "text-rose-700")}>{profit > 0 ? "+" : profit < 0 ? "−" : ""}{formatQty(String(Math.abs(profit)))} {pv.base}</b>
      </div>
      {pv.valuedAtCost === "1" && (
        <p className="text-xs text-slate-500 sm:col-span-4" data-at-cost>
          No {pv.base} rate was typed, so the {pv.inCurrency} is taken into the books at what the {pv.outCurrency} given cost us. The profit shows when the {pv.inCurrency} is sold.
        </p>
      )}
    </div>
  );
}

function Holds({ opts, cur }: { opts: EntryOptions; cur: string }) {
  const s = opts.stock.find((x) => x.currency === cur);
  return <p className="mt-1 text-[11px] text-slate-500">We hold: Cash {formatQty(s?.cash ?? "0")} · Bank {formatQty(s?.bank ?? "0")} {cur}</p>;
}

const SaveBar = ({ pending, label }: { pending: boolean; label: string }) => (
  <div className="flex justify-end">
    <button type="submit" disabled={pending} className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
      <Icon name="fa-check" className="mr-1" />{pending ? "Saving…" : label}
    </button>
  </div>
);

/* ---------------------------------------------------------------------------------------------
 * In · Out — one currency, in or out, against the party's account
 * ------------------------------------------------------------------------------------------- */
function OneSided(p: Shared) {
  const out = p.tab === "out";
  const base = p.opts.base;
  const [state, onSubmit, pending] = useFormAction<ActionState>(postTradeAction, {});
  useSaved(state, p);
  const [partyId, setPartyId] = useState(p.preParty ?? "");
  const [cur, setCur] = useState(base);
  const [amount, setAmount] = useState("");
  const [via, setVia] = useState<Via>("CASH");
  const [rate, setRate] = useState("");
  const [dir, setDir] = useDir(cur, p.opts);
  // a rate is needed only for a fresh balance in another currency; settling an existing one needs none
  const bal = num(p.opts.balances.find((b) => b.partyId === partyId && b.currency === cur)?.fx ?? "0");
  const settles = out ? bal < 0 && num(amount) <= -bal : bal > 0 && num(amount) <= bal;
  const needRate = cur !== base && !settles;
  // no kind is sent: the database calls money in a Receipt when the party owed it and a Deposit otherwise
  const rateField = rate && cur !== base && dir ? (dir === "unit" ? { rate } : { perBase: rate }) : {};
  const inLeg = out ? { via: "ACCOUNT" } : { via, ...rateField };
  const outLeg = out ? { via, ...rateField } : { via: "ACCOUNT" };
  const hidden: Record<string, string> = {
    partyId, inCurrency: cur, inAmount: amount, inVia: inLeg.via, inRate: ("rate" in inLeg && inLeg.rate) || "", inPerBase: ("perBase" in inLeg && inLeg.perBase) || "",
    outCurrency: cur, outAmount: amount, outVia: outLeg.via, outRate: ("rate" in outLeg && outLeg.rate) || "", outPerBase: ("perBase" in outLeg && outLeg.perBase) || "",
  };
  const ready = !!partyId && num(amount) > 0 && (!needRate || num(rate) > 0);
  const pv = usePreview({ ...hidden, date: p.today }, ready);
  const guard = useRateGuard(pv, JSON.stringify(hidden), !out && "rate" in rateField || !out && "perBase" in rateField, out && ("rate" in rateField || "perBase" in rateField));
  const owes = !out && bal > 0;
  const words = out ? ["Paid from", "Save payment"] : ["Received in", owes ? "Save receipt" : "Save deposit"];
  return (
    <form onSubmit={(e) => { if (guard.hold(e)) return; stamp(e); onSubmit(e); }} className="space-y-3">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr_1fr]">
        <PartyPick opts={p.opts} value={partyId} onChange={setPartyId} autoFocus />
        <label className="block"><Label>Currency</Label>
          <select value={cur} onChange={(e) => { setCur(e.target.value); setRate(""); }} className={fieldCls}>{p.opts.currencies.map((c) => <option key={c}>{c}</option>)}</select>
          {out && <Holds opts={p.opts} cur={cur} />}
        </label>
        <label className="block"><Label>Amount</Label><input inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className={cn(fieldCls, numCls)} /></label>
        <div><Label>{words[0]}</Label><Seg value={via} onChange={setVia} options={VIA_NOW} /></div>
      </div>
      {cur !== base && (
        <div className="grid gap-3 md:grid-cols-2">
          <RateBox cur={cur} base={base} value={rate} onChange={setRate} dir={dir} onDir={setDir} label={`Rate for ${cur}`} optional={!needRate} amount={amount} />
          <p className="self-end text-xs text-slate-500">
            {needRate ? `The rate values this ${cur} in the books (${base}). The party's balance stays in ${cur}.`
                      : `This settles a balance already on the party's account, so no rate is needed.`}
          </p>
        </div>
      )}
      <CommonRows today={p.today} />
      <PreviewStrip pv={pv} outCur={cur} outVia={outLeg.via as Via} outDir={dir} />
      {guard.box}
      <Err state={state} />
      <SaveBar pending={pending} label={words[1]} />
    </form>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Exchange — one currency in, another out. Either side may be "Later": then it is a purchase or a sale on credit.
 * ------------------------------------------------------------------------------------------- */
function TwoSided(p: Shared) {
  const base = p.opts.base;
  const other = p.opts.currencies.find((c) => c !== base) ?? base;
  const third = p.opts.currencies.find((c) => c !== base && c !== other) ?? base;
  // ?mode=purchase / ?mode=sale (old links, the S and H keys) only choose what the form starts with
  const init = { exchange: { ic: other, oc: third, iv: "CASH", ov: "CASH" }, purchase: { ic: other, oc: base, iv: "BANK", ov: "ACCOUNT" }, sale: { ic: base, oc: other, iv: "ACCOUNT", ov: "BANK" } }[p.preset ?? "exchange"];
  const [state, onSubmit, pending] = useFormAction<ActionState>(postTradeAction, {});
  useSaved(state, p);
  const [partyId, setPartyId] = useState(p.preParty ?? "");
  const [inCur, setInCur] = useState(init.ic);
  const [outCur, setOutCur] = useState(init.oc);
  const [inVia, setInVia] = useState<Via>(init.iv as Via);
  const [outVia, setOutVia] = useState<Via>(init.ov as Via);
  const [inAmt, setInAmt] = useState("");
  const [outAmt, setOutAmt] = useState("");
  const [inRate, setInRate] = useState("");
  const [outRate, setOutRate] = useState("");
  const [inDir, setInDir] = useDir(inCur, p.opts);
  const [outDir, setOutDir] = useDir(outCur, p.opts);
  // the side whose amount is typed; the other side's amount follows from the two rates until it is typed too
  const [lead, setLead] = useState<"in" | "out">(p.preset === "sale" ? "out" : "in");
  const [manual, setManual] = useState(false);

  // One deal rate: when the book currency is on neither side and what we give is in hand, the desk types
  // the party's own rate ("1 CNY = 15.30 INR") and nothing against the book currency. The database then
  // takes what we received into the books at the cost of what we gave.
  const canDeal = p.opts.dealRate && inCur !== base && outCur !== base && inCur !== outCur && outVia !== "ACCOUNT";
  const [bookRates, setBookRates] = useState(false);
  const deal = canDeal && !bookRates;
  const [dealRate, setDealRate] = useState("");
  const [dealPer, setDealPer] = useState<"in" | "out">("in");   // in: 1 inCur = x outCur · out: 1 outCur = x inCur

  const leadVal = lead === "in" ? valueOf(num(inAmt), inCur, base, num(inRate), inDir) : valueOf(num(outAmt), outCur, base, num(outRate), outDir);
  const follow = (() => {
    if (deal) {
      const r = num(dealRate), a = num(lead === "in" ? inAmt : outAmt);
      if (!(r > 0) || !(a > 0)) return "";
      return trim((lead === "in") === (dealPer === "in") ? a * r : a / r, 2);
    }
    const cur = lead === "in" ? outCur : inCur, rate = num(lead === "in" ? outRate : inRate), dir = lead === "in" ? outDir : inDir;
    if (!(leadVal > 0)) return "";
    if (cur === base) return trim(leadVal, 2);
    if (!(rate > 0) || !dir) return "";
    return trim(dir === "unit" ? leadVal / rate : leadVal * rate, 2);
  })();
  const inAmount = lead === "out" && !manual ? follow : inAmt;
  const outAmount = lead === "in" && !manual ? follow : outAmt;
  const cross = num(inAmount) > 0 && num(outAmount) > 0 ? num(outAmount) / num(inAmount) : 0;

  // what it will be saved as — the same rule the database applies
  const naming = outVia === "ACCOUNT" && inVia !== "ACCOUNT" ? "purchase" : inVia === "ACCOUNT" && outVia !== "ACCOUNT" ? "sale" : "exchange";
  const typedIn = !deal && inCur !== base && !!inDir && num(inRate) > 0, typedOut = !deal && outCur !== base && !!outDir && num(outRate) > 0;
  const hidden: Record<string, string> = {
    partyId,
    inCurrency: inCur, inAmount, inVia, inRate: typedIn && inDir === "unit" ? inRate : "", inPerBase: typedIn && inDir === "base" ? inRate : "",
    outCurrency: outCur, outAmount, outVia, outRate: typedOut && outDir === "unit" ? outRate : "", outPerBase: typedOut && outDir === "base" ? outRate : "",
  };
  const ready = !!partyId && inCur !== outCur && num(inAmount) > 0 && num(outAmount) > 0;
  const pv = usePreview({ ...hidden, date: p.today }, ready);
  const guard = useRateGuard(pv, JSON.stringify(hidden), typedIn, typedOut);

  const side = (which: "in" | "out") => {
    const isIn = which === "in";
    const cur = isIn ? inCur : outCur, setCur = isIn ? setInCur : setOutCur;
    const via = isIn ? inVia : outVia, setVia = isIn ? setInVia : setOutVia;
    const amount = isIn ? inAmount : outAmount;
    const isLead = lead === which;
    return (
      <div className={cn("space-y-3 rounded-xl border p-3", isIn ? "border-emerald-200 bg-emerald-50/40" : "border-rose-200 bg-rose-50/40")}>
        <div className={cn("text-xs font-bold uppercase tracking-wide", isIn ? "text-emerald-700" : "text-rose-700")}>
          <Icon name={isIn ? "fa-arrow-down" : "fa-arrow-up"} className="mr-1" />{isIn ? "We received (+)" : "We gave (−)"}
        </div>
        <div className="grid grid-cols-[7rem_1fr] gap-2">
          <label className="block"><Label>Currency</Label>
            <select value={cur} onChange={(e) => { setCur(e.target.value); if (isIn) setInRate(""); else setOutRate(""); }} className={fieldCls}>{p.opts.currencies.map((c) => <option key={c}>{c}</option>)}</select>
          </label>
          <label className="block"><Label>Amount{!isLead && !manual ? " (worked out)" : ""}</Label>
            <input inputMode="decimal" autoComplete="off" value={amount} placeholder="0.00" className={cn(fieldCls, numCls)}
              onChange={(e) => {
                if (isIn) setInAmt(e.target.value); else setOutAmt(e.target.value);
                // typing the other amount first makes that side the one typed; typing it second fixes both by hand
                if (!isLead) { if (num(isIn ? outAmt : inAmt) > 0) setManual(true); else { setLead(which); setManual(false); } }
              }} />
          </label>
        </div>
        <div><Label>{isIn ? "Received in" : "Given from"}</Label><Seg value={via} onChange={setVia} options={VIA_ALL} /></div>
        {!isIn && via !== "ACCOUNT" && <Holds opts={p.opts} cur={cur} />}
        {via === "ACCOUNT" && <p className="text-[11px] text-slate-500">{isIn ? `Nothing changes hands now — the party owes us this ${cur}.` : `Nothing changes hands now — we owe the party this ${cur}.`}</p>}
        {!deal && <RateBox cur={cur} base={base} value={isIn ? inRate : outRate} onChange={isIn ? setInRate : setOutRate} dir={isIn ? inDir : outDir} onDir={isIn ? setInDir : setOutDir}
          label={isIn ? `Buying rate for ${cur}` : `Selling rate for ${cur}`} amount={amount} />}
      </div>
    );
  };

  return (
    <form onSubmit={(e) => { if (guard.hold(e)) return; stamp(e); onSubmit(e); }} className="space-y-3">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="max-w-xl"><PartyPick opts={p.opts} value={partyId} onChange={setPartyId} autoFocus /></div>
      <div className="grid gap-3 md:grid-cols-2">{side("in")}{side("out")}</div>
      {canDeal && (deal ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3" data-deal-rate>
          <label className="block max-w-xl">
            <Label tone="amber">Deal rate — {inCur} for {outCur}</Label>
            <div className="flex items-center gap-2">
              <span className="whitespace-nowrap text-xs font-semibold text-slate-600">1 {dealPer === "in" ? inCur : outCur} =</span>
              <input inputMode="decimal" autoComplete="off" value={dealRate} onChange={(e) => { setDealRate(e.target.value); setManual(false); }} placeholder="type the rate" className={cn(rateCls, numCls)} />
              <span className="whitespace-nowrap text-xs font-semibold text-slate-600">{dealPer === "in" ? outCur : inCur}</span>
              <button type="button" title="Quote it the other way round" onClick={() => { setDealPer(dealPer === "in" ? "out" : "in"); setDealRate(""); }}
                className="rounded-lg border border-slate-200 px-2 py-2 text-xs text-slate-500 hover:bg-slate-50"><Icon name="fa-right-left" /></button>
            </div>
          </label>
          <p className="mt-2 text-xs text-slate-500">
            {base} is not part of this deal, so no {base} rate is asked. The {inCur} goes into the books at what the {outCur} cost us.{" "}
            <button type="button" className="underline" onClick={() => setBookRates(true)}>Type {base} rates instead</button>
          </p>
        </div>
      ) : (
        <p className="text-xs text-slate-500"><button type="button" className="underline" onClick={() => { setBookRates(false); setInRate(""); setOutRate(""); }}>Use one deal rate ({inCur} for {outCur}) instead of {base} rates</button></p>
      ))}
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
        {inCur === outCur && <span className="font-semibold text-rose-700">Choose two different currencies.</span>}
        {cross > 0 && inCur !== outCur && <span>The party&rsquo;s rate: <b>1 {inCur} = {formatQty(String(cross), 6)} {outCur}</b> · <b>1 {outCur} = {formatQty(String(1 / cross), 6)} {inCur}</b></span>}
        {manual && <button type="button" className="underline" onClick={() => setManual(false)}>work the other amount out from the rates again</button>}
      </div>
      <CommonRows today={p.today} />
      <PreviewStrip pv={pv} outCur={outCur} outVia={outVia} outDir={outDir} />
      {guard.box}
      <Err state={state} />
      <SaveBar pending={pending} label={`Save ${naming}`} />
    </form>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Cash ⇄ Bank
 * ------------------------------------------------------------------------------------------- */
function MoveLine(p: Shared) {
  const [state, onSubmit, pending] = useFormAction<ActionState>(postDrawerTransferAction, {});
  useSaved(state, p);
  const [cur, setCur] = useState(p.opts.base);
  const [from, setFrom] = useState<"CASH" | "BANK">("CASH");
  return (
    <form onSubmit={(e) => { stamp(e); onSubmit(e); }} className="space-y-3">
      <input type="hidden" name="currency" value={cur} /><input type="hidden" name="from" value={from} />
      <div className="grid gap-3 md:grid-cols-[1fr_2fr_1fr]">
        <label className="block"><Label>Currency</Label>
          <select value={cur} onChange={(e) => setCur(e.target.value)} className={fieldCls}>{p.opts.currencies.map((c) => <option key={c}>{c}</option>)}</select>
          <Holds opts={p.opts} cur={cur} />
        </label>
        <div><Label>Move</Label><Seg value={from} onChange={setFrom} options={[{ value: "CASH", label: "Cash → Bank" }, { value: "BANK", label: "Bank → Cash" }]} /></div>
        <label className="block"><Label>Amount</Label><input name="amount" inputMode="decimal" autoComplete="off" autoFocus placeholder="0.00" className={cn(fieldCls, numCls)} /></label>
      </div>
      <CommonRows today={p.today} />
      <Err state={state} />
      <SaveBar pending={pending} label="Save move" />
    </form>
  );
}

const TABS: Array<{ k: TradeTab; label: string; sub: string; icon: string; on: string }> = [
  { k: "in", label: "In", sub: "a party gives us money", icon: "fa-down-long", on: "bg-emerald-600" },
  { k: "out", label: "Out", sub: "we give a party money", icon: "fa-up-long", on: "bg-rose-600" },
  { k: "exchange", label: "Exchange", sub: "one currency for another · buy · sell", icon: "fa-right-left", on: "bg-sky-600" },
];

export function TradeForm(p: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<TradeTab>(p.tab);
  const [fresh, setFresh] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);
  const onSaved = useMemo(() => (m: string) => { setFlash(m); setFresh((n) => n + 1); router.refresh(); }, [router]);
  const onFailed = useMemo(() => () => setFlash(null), []);
  const shared = { ...p, tab, onSaved, onFailed };
  const key = `${tab}${fresh}`;

  return (
    <div className="space-y-4" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setFlash(null); setFresh((n) => n + 1); } }}>
      <div className="flex flex-wrap gap-2">
        <div className="flex min-w-0 flex-1 overflow-hidden rounded-xl border border-slate-200 text-center text-sm font-bold">
          {TABS.map((t) => (
            <button key={t.k} type="button" onClick={() => { setTab(t.k); setFlash(null); setFresh((n) => n + 1); }}
              className={cn("flex-1 px-1 py-2.5 text-base", tab === t.k ? `${t.on} text-white` : "bg-white text-slate-600 hover:bg-slate-50")}>
              <Icon name={t.icon} className="mr-1" />{t.label}
              <span className={cn("hidden text-[10px] font-normal lg:block", tab === t.k ? "text-white/80" : "text-slate-400")}>{t.sub}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-col justify-center gap-1 text-xs font-semibold">
          <button type="button" onClick={() => { setTab("move"); setFlash(null); setFresh((n) => n + 1); }}
            className={cn("rounded-lg px-2 py-0.5 text-left", tab === "move" ? "bg-slate-700 text-white" : "text-sky-700 hover:underline")}>
            <Icon name="fa-building-columns" className="mr-1" />Cash ⇄ Bank
          </button>
          <Link href="/entry?mode=expense" className="rounded-lg px-2 py-0.5 text-sky-700 hover:underline"><Icon name="fa-receipt" className="mr-1" />Expense</Link>
        </div>
      </div>

      {flash && <Note tone="emerald" icon="fa-circle-check">{flash}</Note>}

      {(tab === "in" || tab === "out") && <OneSided key={key} {...shared} />}
      {tab === "exchange" && <TwoSided key={key} {...shared} />}
      {tab === "move" && <MoveLine key={key} {...shared} />}

      <p className="hidden text-right text-xs text-slate-400 sm:block">
        <kbd className="rounded border px-1">Tab</kbd> next · <kbd className="rounded border px-1">Enter</kbd> saves · <kbd className="rounded border px-1">Esc</kbd> clears · no rate is ever remembered
      </p>
    </div>
  );
}
