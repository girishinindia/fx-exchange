"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  postExpenseAction, postHandOverAction, postPayDepositorAction, postPurchaseAction, postReceiveAction,
  postSaleAction, postTransferAction,
} from "@/app/actions/counter";
import { useFormAction } from "@/components/useFormAction";
import { Icon, Note, cn } from "@/components/ui";
import type { ActionState } from "@/lib/action";
import { useBook, useQuotes } from "@/components/book";
import { formatQty } from "@/lib/money";

export type PartyOpt = { id: string; full_name: string; party_code: string; phone: string | null; is_client: boolean; is_depositor: boolean; receivable_inr: string; owed_fx: string; owed_inr: string; walk_in?: boolean };
/** One parcel a sale can draw on: a depositor's lot, or (own) the company's own stock of that currency — its opening balance. */
export type DepositOpt = { deposit_id: string; voucher_no: string | null; depositor_name: string; manual_rate: string; fx_unallocated: string; currency_code: string; own?: boolean };
export type CashOpt = { code: string; name: string; currency_code: string };
export type ExpenseOpt = { code: string; name: string };
/** one open promise: a client still to be given a currency, or a depositor still to be paid for one */
export type DueOpt = { party_id: string; full_name: string; party_code: string; currency_code: string; fx_due: string; inr_value: string };

export type LineKind = "buy" | "sell" | "receive" | "handover" | "pay" | "expense" | "transfer";

type Props = {
  mode: LineKind;
  /** the W key: open on Sell with the walk-in customer already chosen */
  walkInFirst?: boolean;
  /** ?party= / ?due= from Home's to-do: the party (and currency) to open with */
  preselect?: string;
  parties: PartyOpt[];
  currencies: string[];      // every currency the desk deals in, the dealing currency first
  deposits: DepositOpt[];    // oldest first, with something left, any currency
  cash: CashOpt[];
  expenseHeads: ExpenseOpt[];
  clientDue: DueOpt[];       // currency still to hand over, per client and currency
  depositorDue: DueOpt[];    // currency still owed to depositors, per depositor and currency
  base: string; primary: string; today: string;
  canSell: boolean; canCreate: boolean;
  /** show only these lines (the multi-currency desk keeps Expense from this form and nothing else) */
  only?: LineKind[];
};

type Shared = Props & { onSaved: (message: string) => void; onFailed: () => void };

const num = (v: string) => { const n = Number(v.replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const r2 = (n: number) => Math.round(n * 100) / 100;

/* ---------------------------------------------------------------------------------------------
 * Small pieces every line uses
 * ------------------------------------------------------------------------------------------- */

const fieldCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-200";
const rateCls = "w-full rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-200 placeholder:text-amber-700/60";
const numCls = "text-right tabular-nums";

function Label({ children, tone }: { children: ReactNode; tone?: "amber" }) {
  return <span className={cn("mb-1 block text-[11px] font-semibold uppercase tracking-wide", tone === "amber" ? "text-amber-700" : "text-slate-500")}>{children}</span>;
}

/** Two or three choices side by side — the one picked is filled. */
function Seg<T extends string>({ value, onChange, options, tone = "emerald" }: {
  value: T; onChange: (v: T) => void; options: Array<{ value: T; label: ReactNode; disabled?: boolean; title?: string }>; tone?: "emerald" | "sky" | "slate";
}) {
  const on = { emerald: "bg-emerald-600 text-white", sky: "bg-sky-600 text-white", slate: "bg-slate-700 text-white" }[tone];
  return (
    <div className="flex overflow-hidden rounded-lg border border-slate-200 text-xs font-bold">
      {options.map((o) => (
        <button key={o.value} type="button" disabled={o.disabled} title={o.title} onClick={() => onChange(o.value)}
          className={cn("flex-1 px-2 py-2 disabled:opacity-40", value === o.value ? on : "bg-white text-slate-600 hover:bg-slate-50")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

type PickItem = { key: string; title: string; sub?: string; right?: string; search: string; walkIn?: boolean };

/** Type a name, code or mobile; Enter takes the first match. */
function Picker({ label, placeholder, items, value, onChange, autoFocus, empty }: {
  label: string; placeholder: string; items: PickItem[]; value: string; onChange: (key: string) => void; autoFocus?: boolean; empty?: string;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const picked = items.find((i) => i.key === value) ?? null;
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const l = !s ? items : items.filter((i) => i.search.toLowerCase().includes(s));
    return [...l.filter((i) => i.walkIn), ...l.filter((i) => !i.walkIn)].slice(0, 8);
  }, [items, q]);
  return (
    <label className="relative block">
      <Label>{label}</Label>
      <input value={picked ? picked.title : q} autoComplete="off" autoFocus={autoFocus} placeholder={placeholder}
        onChange={(e) => { onChange(""); setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => { if (e.key === "Enter" && !picked && list[0]) { e.preventDefault(); onChange(list[0].key); setOpen(false); } }}
        className={cn(fieldCls, picked?.right && "pr-40")} />
      {picked?.right && <span className="absolute right-2 top-[30px] max-w-[45%] truncate rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">{picked.right}</span>}
      {open && !picked && (
        <ul className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {list.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">{empty ?? "No match"}</li>}
          {list.map((i) => (
            <li key={i.key}><button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(i.key); setOpen(false); }}
              className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-sky-50">
              <span className="min-w-0 truncate">{i.walkIn && <Icon name="fa-person-walking" className="mr-1 text-sky-600" />}<b>{i.title}</b> {i.sub && <span className="text-slate-400">{i.sub}</span>}</span>
              {i.right && <span className="shrink-0 text-xs text-slate-500">{i.right}</span>}
            </button></li>
          ))}
        </ul>
      )}
    </label>
  );
}

const isBank = (c: CashOpt) => c.code.startsWith("BANK") || /bank/i.test(c.name);

/** Row 1 of every line — the date, today unless it is changed. */
function DateRow({ today }: { today: string }) {
  return (
    <label className="block w-44">
      <Label>Date</Label>
      <input type="date" name="date" defaultValue={today} max={today} required className={fieldCls} />
    </label>
  );
}

/**
 * Row 3 of every line — where the rupees move: ₹ Cash · ₹ Bank, and the bank's reference number
 * only when Bank is the one picked. Two grid cells. A value of "later" (a trade marked "not paid
 * yet") leaves neither picked and posts no account.
 */
function Money({ label, name, rupee, value, onChange, refName = "referenceNo" }: {
  label: string; name: string; rupee: CashOpt[]; value: string; onChange: (v: string) => void;
  /** Buy and Sell carry two references — the currency's and the rupees' — so the rupee one is renamed there */
  refName?: string;
}) {
  const B = useBook();
  const short = (c: CashOpt) => c.name.replace(/ — .*$/, "");
  const picked = rupee.find((c) => c.code === value);
  return (
    <>
      <div>
        <Label>{label}</Label>
        <Seg value={value} onChange={onChange} options={rupee.map((c) => ({ value: c.code, label: <>{B.sign} {short(c)}</> }))} />
        {picked && <input type="hidden" name={name} value={value} />}
      </div>
      {picked && isBank(picked)
        ? <label className="block"><Label>Transaction ref no.</Label>
            <input name={refName} placeholder="NEFT / UPI / cheque no." maxLength={60} className={fieldCls} /></label>
        : <div className="hidden sm:block" />}
    </>
  );
}

/**
 * How the currency itself moved — notes over the counter, or through the bank — and the bank's
 * reference when it was the bank. A mark on the voucher: the currency still has one pocket.
 * Two grid cells, like Money.
 */
function Via({ label }: { label: string }) {
  const [via, setVia] = useState<"CASH" | "BANK">("CASH");
  return (
    <>
      <div>
        <Label>{label}</Label>
        <Seg value={via} onChange={setVia} options={[{ value: "CASH", label: "Cash" }, { value: "BANK", label: "Bank" }]} />
        <input type="hidden" name="via" value={via} />
      </div>
      {via === "BANK"
        ? <label className="block"><Label>Transaction ref no.</Label>
            <input name="referenceNo" placeholder="SWIFT / wire / transfer no." maxLength={60} className={fieldCls} /></label>
        : <div className="hidden sm:block" />}
    </>
  );
}

/** Row 4 of every line — a free note. */
function Notes({ placeholder }: { placeholder: string }) {
  return (
    <label className="block">
      <Label>Notes</Label>
      <input name="narration" placeholder={placeholder} className={fieldCls} />
    </label>
  );
}

/** The foot of every line: what it comes to on the left, the save button on the right. */
function Footer({ pending, disabled, button, tone, children }: {
  pending: boolean; disabled?: boolean; button: string; tone: string; children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 text-xs text-slate-500">{children}</div>
      <button type="submit" disabled={pending || disabled}
        className={cn("ml-auto flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50", tone)}>
        <Icon name={pending ? "fa-spinner fa-spin" : "fa-check"} />{button}
        <kbd className="rounded border border-white/40 px-1 text-[10px] font-normal">↵</kbd>
      </button>
    </div>
  );
}

/** "Why this rate" — a note for the auditor, opened only when someone wants to leave one. */
function RateReason() {
  const [open, setOpen] = useState(false);
  return open
    ? <input name="rateJustification" autoFocus placeholder="Why this rate — for the auditor" maxLength={300} className={cn(fieldCls, "mt-2")} />
    : <button type="button" onClick={() => setOpen(true)} className="ml-3 text-xs text-sky-700 hover:underline">why this rate</button>;
}

/** Tell the page once a line is saved (it shows the message and gives a fresh, empty line),
 *  or refused (the last line's green message goes, so it is never read as this one's). */
function useSaved(state: ActionState, p: { onSaved: (m: string) => void; onFailed: () => void }) {
  const seen = useRef(state);
  const { onSaved, onFailed } = p;
  useEffect(() => {
    if (state !== seen.current) { if (state.ok) onSaved(state.message ?? "Saved"); else if (state.error) onFailed(); }
    seen.current = state;
  }, [state, onSaved, onFailed]);
}

const Err = ({ state }: { state: ActionState }) => state.error ? <Note tone="rose" icon="fa-circle-exclamation"><span className="whitespace-pre-line">{state.error}</span></Note> : null;

const partyItem = (c: PartyOpt, right?: string): PickItem => c.walk_in
  ? { key: c.id, title: "Walk-in", sub: "no account · settles on the spot", search: "walk-in walkin traveller", walkIn: true }
  : { key: c.id, title: c.full_name, sub: `${c.party_code}${c.phone ? ` · ${c.phone}` : ""}`, right, search: `${c.full_name} ${c.party_code} ${c.phone ?? ""}` };

/* ---------------------------------------------------------------------------------------------
 * The page: seven buttons in three groups, one line under them
 * ------------------------------------------------------------------------------------------- */

// "₹" and "Rupees" here stand for the book currency: B.txt() says them in it where they are drawn
const GROUPS: Array<{ title: string; items: Array<{ k: LineKind; label: string; icon: string; sub: string; on: string }> }> = [
  { title: "Trade", items: [
    { k: "buy", label: "Buy", icon: "fa-plus", sub: "take currency, give ₹", on: "bg-emerald-600" },
    { k: "sell", label: "Sell", icon: "fa-minus", sub: "give currency, take ₹", on: "bg-amber-600" },
  ] },
  { title: "Settle what is pending", items: [
    { k: "receive", label: "Receive ₹", icon: "fa-inbox", sub: "a client pays", on: "bg-teal-600" },
    { k: "handover", label: "Hand over", icon: "fa-money-bill-transfer", sub: "give a client currency", on: "bg-orange-600" },
    { k: "pay", label: "Pay depositor", icon: "fa-up-long", sub: "₹ to a depositor", on: "bg-indigo-600" },
  ] },
  { title: "Rupees only", items: [
    { k: "expense", label: "Expense", icon: "fa-receipt", sub: "₹ out, with a reason", on: "bg-violet-600" },
    { k: "transfer", label: "Cash⇄Bank", icon: "fa-right-left", sub: "drawer ⇄ bank", on: "bg-sky-600" },
  ] },
];

export function EntryForm(p: Props) {
  const B = useBook();
  const router = useRouter();
  const allowed = (k: LineKind) => (k === "sell" ? p.canSell : k === "buy" ? true : p.canCreate);
  const [kind, setKind] = useState<LineKind>(allowed(p.mode) ? p.mode : "buy");
  const [fresh, setFresh] = useState(0);              // a new key = a new, empty line
  const [flash, setFlash] = useState<string | null>(null);
  const [preselect, setPreselect] = useState(p.preselect);

  const switchKind = (k: LineKind) => { if (!allowed(k)) return; setKind(k); setFlash(null); setPreselect(undefined); setFresh((n) => n + 1); };
  const onSaved = useMemo(() => (m: string) => { setFlash(m); setPreselect(undefined); setFresh((n) => n + 1); router.refresh(); }, [router]);
  const onFailed = useMemo(() => () => setFlash(null), []);
  const shared: Shared = { ...p, preselect, walkInFirst: p.walkInFirst && fresh === 0, onSaved, onFailed };

  return (
    <div className="space-y-4" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setFlash(null); setPreselect(undefined); setFresh((n) => n + 1); } }}>
      <div className={cn("grid gap-3", p.only ? "max-w-xs" : "md:grid-cols-[2fr_3fr_2fr]")}>
        {GROUPS.map((g) => ({ ...g, items: g.items.filter((t) => !p.only || p.only.includes(t.k)) })).filter((g) => g.items.length > 0).map((g) => (
          <div key={g.title}>
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{B.txt(g.title)}</div>
            <div className="flex overflow-hidden rounded-xl border border-slate-200 text-center text-sm font-bold">
              {g.items.map((t) => (
                <button key={t.k} type="button" onClick={() => switchKind(t.k)} disabled={!allowed(t.k)}
                  className={cn("flex-1 px-1 py-2 disabled:opacity-40", kind === t.k ? `${t.on} text-white` : "bg-white text-slate-600 hover:bg-slate-50")}>
                  <Icon name={t.icon} className="mr-1" />{B.txt(t.label)}
                  <span className={cn("block text-[10px] font-normal", kind === t.k ? "text-white/80" : "text-slate-400")}>{B.txt(t.sub)}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {flash && <Note tone="emerald" icon="fa-circle-check">{flash}</Note>}

      {kind === "buy" && <BuyLine key={`buy${fresh}`} {...shared} />}
      {kind === "sell" && <SellLine key={`sell${fresh}`} {...shared} />}
      {kind === "receive" && <ReceiveLine key={`rec${fresh}`} {...shared} />}
      {kind === "handover" && <HandOverLine key={`ho${fresh}`} {...shared} />}
      {kind === "pay" && <PayLine key={`pay${fresh}`} {...shared} />}
      {kind === "expense" && <ExpenseLine key={`exp${fresh}`} {...shared} />}
      {kind === "transfer" && <TransferLine key={`tr${fresh}`} {...shared} />}

      <p className="hidden text-right text-xs text-slate-400 sm:block">
        <kbd className="rounded border px-1">Tab</kbd> next · <kbd className="rounded border px-1">Enter</kbd> saves · <kbd className="rounded border px-1">Esc</kbd> clears · no rate is ever remembered
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Buy — a depositor hands over currency
 * ------------------------------------------------------------------------------------------- */

function BuyLine(p: Shared) {
  const B = useBook();
  const Q = useQuotes();
  const [state, onSubmit, pending] = useFormAction<ActionState>(postPurchaseAction, {});
  useSaved(state, p);
  const rupee = p.cash.filter((c) => c.currency_code.trim() === p.base);
  const depositors = p.parties.filter((x) => x.is_depositor);
  const [partyId, setPartyId] = useState(p.preselect && depositors.some((x) => x.id === p.preselect) ? p.preselect : "");
  const party = depositors.find((x) => x.id === partyId) ?? null;
  const [currency, setCurrency] = useState(p.primary);
  const [amount, setAmount] = useState("");
  const [rate, setRate] = useState("");
  const [byTotal, setByTotal] = useState(false);
  const [total, setTotal] = useState("");
  const [keep, setKeep] = useState(true);
  const [toPrimary, setToPrimary] = useState("");
  const cashCode = rupee[0]?.code ?? `CASH-${p.base}`;
  // the rupee account it is paid from, or "later" = not paid yet. A deposit opens unpaid: the
  // party leaves currency with the desk the way money is left with a bank, and is paid another day.
  const [pay, setPay] = useState("later");
  const [otherRate, setOtherRate] = useState(false);  // paid at a rate other than the one booked
  const [payRate, setPayRate] = useState("");

  const foreign = currency !== p.primary;
  const changing = foreign && !keep;
  const amt = num(amount);
  const held = changing ? amt * num(toPrimary) : amt;          // what the desk ends up holding
  const heldCur = changing ? p.primary : currency;
  // `rate` is the quote as the desk says it; `rt` and `rateStr` are the stored rate it stands
  // for (book currency per 1 unit) — the same figure the server posts, so the preview agrees
  const rt = byTotal ? (held ? num(total) / held : 0) : Q.rateNum(rate, heldCur);
  const rateStr = byTotal ? Q.fromNumber(rt) : Q.toRate(rate, heldCur);
  const worth = r2(held * rt);
  const from = party?.walk_in && pay === "later" ? cashCode : pay;   // a walk-in always settles now
  const paidNow = from !== "later";
  const payRt = otherRate ? Q.rateNum(payRate, heldCur) : rt;

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Err state={state} />
      <DateRow today={p.today} />
      <div className="grid grid-cols-3 gap-3 lg:grid-cols-[1.6fr_.8fr_.9fr_1fr]">
        <div className="col-span-3 lg:col-span-1"><Picker label="Depositor — name, code, mobile or walk-in" placeholder="Aarti… or walk-in" autoFocus value={partyId}
          onChange={setPartyId}
          items={depositors.map((c) => partyItem(c, Number(c.owed_fx) ? `owed ${formatQty(c.owed_fx)}` : undefined))} /></div>
        <label className="block"><Label>Currency</Label>
          <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={fieldCls}>
            {p.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></label>
        <label className="block"><Label>Units</Label>
          <input name="fxAmount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="100" required className={cn(fieldCls, numCls)} /></label>
        {byTotal
          ? <label className="block"><Label>{B.txt("Worth ₹ — total")}</Label>
              <input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="8600" required className={cn(rateCls, numCls)} /></label>
          : <label className="block"><Label tone="amber">{Q.label(heldCur)}</Label>
              <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="today's rate" required className={cn(rateCls, numCls)} /></label>}
      </div>
      <input type="hidden" name="depositorId" value={partyId} />
      <input type="hidden" name="rate" value={rateStr} />

      {foreign && (
        <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
          <div><Label>Keep the {currency}, or change it into {p.primary}?</Label>
            <Seg value={keep ? "keep" : "change"} onChange={(v) => setKeep(v === "keep")}
              options={[{ value: "keep", label: `Keep ${currency}` }, { value: "change", label: `Change into ${p.primary}` }]} /></div>
          {changing && <label className="block"><Label>1 {currency} = ? {p.primary}</Label>
            <input name="toPrimaryRate" inputMode="decimal" value={toPrimary} onChange={(e) => setToPrimary(e.target.value)} placeholder="1.08" required className={cn(fieldCls, numCls)} /></label>}
          <input type="hidden" name="keep" value={keep ? "on" : ""} />
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_1fr]">
        <Via label={`${currency} received in`} />
      </div>
      <input type="hidden" name="payNow" value={paidNow ? "on" : ""} />
      {paidNow && <input type="hidden" name="payRate" value={otherRate ? Q.toRate(payRate, heldCur) : rateStr} />}
      {paidNow && (
        <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_1fr]">
          <Money label={B.txt("₹ paid from")} name="paidBy" refName="payReferenceNo" rupee={rupee} value={from} onChange={setPay} />
          {otherRate && <label className="block"><Label tone="amber">Rate paid — {Q.label(heldCur)}</Label>
            <input inputMode="decimal" value={payRate} onChange={(e) => setPayRate(e.target.value)} placeholder="rate paid today" required autoFocus className={cn(rateCls, numCls)} /></label>}
        </div>
      )}
      <p className="text-xs text-slate-500">
        {paidNow
          ? <><Icon name="fa-arrow-right-from-bracket" className="mr-1" />{held > 0 && payRt > 0 ? <>{B.txt("₹ out now: ")}<b>{B.fm(r2(held * payRt))}</b></> : <>{B.txt("The rupees go out now, at the rate typed above.")}</>}
              <button type="button" onClick={() => { setOtherRate((o) => !o); setPayRate(""); }} className="ml-3 text-sky-700 hover:underline">{otherRate ? "paid at the same rate" : "paid at a different rate"}</button>
              {!party?.walk_in && <button type="button" onClick={() => { setPay("later"); setOtherRate(false); }} className="ml-3 text-sky-700 hover:underline">not paid yet</button>}</>
          : <><Icon name="fa-clock" className="mr-1" />{B.txt("No rupees are paid now — it waits on Home under ")}<b>Pay</b>.
              <button type="button" onClick={() => setPay(cashCode)} className="ml-3 text-sky-700 hover:underline">{B.txt("rupees paid now")}</button></>}
      </p>

      <Notes placeholder="brought from Dubai" />

      <Footer pending={pending} disabled={!partyId} button="Add the purchase" tone="bg-emerald-600 hover:bg-emerald-700">
        <div className="text-sm text-slate-700">
          {worth > 0
            ? <>{changing && <>{formatQty(held)} {p.primary} · </>}Worth <b>{B.fm(worth)}</b>{byTotal && rt > 0 && <> · {Q.show(rt, heldCur)} {Q.label(heldCur)}</>}</>
            : <span className="text-slate-500">Type units and {byTotal ? "the total" : "the rate"}{B.txt(" — the rupee value shows here.")}</span>}
          <button type="button" onClick={() => { setByTotal((b) => !b); setTotal(""); setRate(""); }} className="ml-3 text-xs text-sky-700 hover:underline">
            {byTotal ? "type the rate instead" : "type the total instead"}</button>
          <RateReason />
        </div>
      </Footer>
    </form>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Sell — a client takes currency
 * ------------------------------------------------------------------------------------------- */

function SellLine(p: Shared) {
  const B = useBook();
  const Q = useQuotes();
  const [state, onSubmit, pending] = useFormAction<ActionState>(postSaleAction, {});
  useSaved(state, p);
  const rupee = p.cash.filter((c) => c.currency_code.trim() === p.base);
  const clients = p.parties.filter((x) => x.is_client);
  const firstParty = p.walkInFirst ? clients.find((x) => x.walk_in)?.id : p.preselect && clients.some((x) => x.id === p.preselect) ? p.preselect : "";
  const [partyId, setPartyId] = useState(firstParty ?? "");
  const party = clients.find((x) => x.id === partyId) ?? null;
  const [currency, setCurrency] = useState(p.primary);
  const [amount, setAmount] = useState("");
  const [rate, setRate] = useState("");
  const [byTotal, setByTotal] = useState(false);
  const [total, setTotal] = useState("");
  const [fundFrom, setFundFrom] = useState<"own" | "primary" | null>(null);
  const [lotsFirst, setLotsFirst] = useState(false);          // depositors' lots before the company's own stock
  const [src, setSrc] = useState("");
  const cashCode = rupee[0]?.code ?? `CASH-${p.base}`;
  // the rupee account it comes into, or "later" = not paid yet. An account that may only book
  // deals (no voucher.create) posts the deal alone: the receipt and the hand-over wait on Home.
  // A sale opens unpaid, like a deposit: the client's rupees are taken another day with Receive ₹.
  const [recv, setRecv] = useState("later");
  const drawers = p.cash.filter((c) => c.currency_code.trim() === currency);
  const [drawer, setDrawer] = useState("");

  const amt = num(amount);
  const rt = byTotal ? (amt ? num(total) / amt : 0) : Q.rateNum(rate, currency);
  const rateStr = byTotal ? Q.fromNumber(rt) : Q.toRate(rate, currency);
  const billed = r2(amt * rt);

  // funded from that currency's own stock when there is any (or it is the dealing currency),
  // otherwise by spending the dealing currency — the same rule the server applies
  const stockOf = (cur: string) => p.deposits.filter((d) => d.currency_code === cur).reduce((a, d) => a + Number(d.fx_unallocated), 0);
  const ownStock = stockOf(currency);
  const choice = currency !== p.primary && ownStock > 0;
  const own = fundFrom ? fundFrom === "own" : (currency === p.primary || ownStock > 0);
  const srcCurrency = own ? currency : p.primary;
  const srcQty = own ? amt : num(src);
  // what pays for it: the company's own stock first (nothing is older than the opening balance),
  // then depositors' lots oldest first — or the lots first, when the desk says so
  const parcels = p.deposits.filter((d) => d.currency_code === srcCurrency);
  const bothKinds = parcels.some((d) => d.own) && parcels.some((d) => !d.own);
  const ordered = useMemo(() => (lotsFirst ? [...parcels.filter((d) => !d.own), ...parcels.filter((d) => d.own)] : parcels),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.deposits, srcCurrency, lotsFirst]);
  const fifo = useMemo(() => {
    let left = srcQty; const rows: Array<{ d: DepositOpt; take: number }> = []; let cost = 0;
    for (const d of ordered) {
      if (left <= 0) break;
      const take = Math.min(left, Number(d.fx_unallocated));
      if (take > 0) { rows.push({ d, take }); cost += take * Number(d.manual_rate); left -= take; }
    }
    return { rows, cost: r2(cost), short: left > 0.00005 ? left : 0 };
  }, [ordered, srcQty]);
  const margin = billed && fifo.cost ? r2(billed - fifo.cost) : 0;
  const into = party?.walk_in && recv === "later" && p.canCreate ? cashCode : recv;   // a walk-in always pays now
  const receivedNow = into !== "later";

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Err state={state} />
      <DateRow today={p.today} />
      <div className="grid grid-cols-3 gap-3 lg:grid-cols-[1.6fr_.8fr_.9fr_1fr]">
        <div className="col-span-3 lg:col-span-1"><Picker label="Client — name, code, mobile or walk-in" placeholder="Bhumika… or walk-in" autoFocus={!firstParty} value={partyId}
          onChange={setPartyId}
          items={clients.map((c) => partyItem(c, Number(c.receivable_inr) ? `owes ${B.fm(c.receivable_inr, { decimals: 0 })}` : undefined))} /></div>
        <label className="block"><Label>Currency</Label>
          <select name="fxCurrency" value={currency} onChange={(e) => { setCurrency(e.target.value); setFundFrom(null); setDrawer(""); }} className={fieldCls}>
            {p.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></label>
        <label className="block"><Label>Units</Label>
          <input name="fxAmount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="100" required autoFocus={!!firstParty} className={cn(fieldCls, numCls)} /></label>
        {byTotal
          ? <label className="block"><Label>{B.txt("Client pays ₹ — total")}</Label>
              <input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="8800" required className={cn(rateCls, numCls)} /></label>
          : <label className="block"><Label tone="amber">{Q.label(currency)}</Label>
              <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="today's rate" required className={cn(rateCls, numCls)} /></label>}
      </div>
      <input type="hidden" name="clientId" value={partyId} />
      <input type="hidden" name="fxToInrRate" value={rateStr} />
      <input type="hidden" name="srcCurrency" value={srcCurrency} />
      <input type="hidden" name="ownFirst" value={lotsFirst ? "0" : "1"} />

      {(choice || !own) && (
        <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
          {choice
            ? <div><Label>Where the {currency} comes from</Label>
                <Seg value={own ? "own" : "primary"} onChange={setFundFrom} tone="sky"
                  options={[{ value: "own", label: `${currency} in stock (${formatQty(ownStock)})` }, { value: "primary", label: `Buy it with ${p.primary}` }]} /></div>
            : <p className="self-end text-xs text-slate-500">No {currency} in stock — this sale spends {p.primary}.</p>}
          {!own && <label className="block"><Label>{p.primary} it costs us</Label>
            <input name="srcAmount" inputMode="decimal" value={src} onChange={(e) => setSrc(e.target.value)} placeholder="28.28" required className={cn(fieldCls, numCls)} /></label>}
        </div>
      )}

      {p.canCreate ? (
        <>
          <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_1fr]">
            <Via label={`${currency} given from`} />
            {drawers.length > 1 && (
              <label className="block"><Label>{currency} given out of</Label>
                <select name="handOverAccount" value={drawer || drawers[0].code} onChange={(e) => setDrawer(e.target.value)} className={fieldCls}>
                  {drawers.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </select></label>)}
          </div>
          {receivedNow && (
            <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_1fr]">
              <Money label={B.txt("₹ received in")} name="paidBy" refName="payReferenceNo" rupee={rupee} value={into} onChange={setRecv} />
            </div>
          )}
          <p className="text-xs text-slate-500">
            {receivedNow
              ? <><Icon name="fa-arrow-right-to-bracket" className="mr-1" />{billed > 0 ? <>{B.txt("₹ in now: ")}<b>{B.fm(billed)}</b></> : <>{B.txt("The rupees come in now.")}</>} The {currency} is handed over with the sale.
                  {!party?.walk_in && <button type="button" onClick={() => setRecv("later")} className="ml-3 text-sky-700 hover:underline">not paid yet</button>}</>
              : <><Icon name="fa-clock" className="mr-1" />{B.isINR ? "No rupees are taken now — they wait on Home under " : `No ${B.code} is taken now — it waits on Home under `}<b>{B.txt("Receive ₹")}</b>. The {currency} is handed over with the sale.
                  <button type="button" onClick={() => setRecv(cashCode)} className="ml-3 text-sky-700 hover:underline">{B.txt("rupees received now")}</button></>}
          </p>
        </>
      ) : (
        <p className="text-xs text-slate-500"><Icon name="fa-clock" className="mr-1" />Your account books the deal only — the receipt and the hand-over wait on Home.</p>
      )}
      <input type="hidden" name="collect" value={receivedNow ? "on" : ""} />
      <input type="hidden" name="handOver" value={p.canCreate ? "on" : ""} />

      <Notes placeholder="tourist visa · Dubai trip" />

      <Footer pending={pending} disabled={!partyId || (srcQty > 0 && fifo.short > 0)} button="Add the sale" tone="bg-amber-600 hover:bg-amber-700">
        <div className="text-sm text-slate-700">
          {billed > 0
            ? <>Client pays <b>{B.fm(billed)}</b>
                {srcQty > 0 && (fifo.short > 0
                  ? <span className="ml-2 text-rose-700"><Icon name="fa-triangle-exclamation" className="mr-1" />Only {formatQty(stockOf(srcCurrency))} {srcCurrency} in stock — buy first.</span>
                  : <> · cost {B.fm(fifo.cost)} · <b className={margin < 0 ? "text-rose-700" : "text-emerald-700"}>{margin < 0 ? "loss" : "margin"} {B.fm(Math.abs(margin))}</b></>)}</>
            : <span className="text-slate-500">Type units and {byTotal ? "the total" : "the rate"} — the bill and the margin show here.</span>}
          <button type="button" onClick={() => { setByTotal((b) => !b); setTotal(""); setRate(""); }} className="ml-3 text-xs text-sky-700 hover:underline">
            {byTotal ? "type the rate instead" : "type the total instead"}</button>
          <RateReason />
          {billed > 0 && srcQty > 0 && fifo.short === 0 && fifo.rows.length > 0 && (
            <span className="block text-xs text-slate-500">{fifo.rows[0].d.own ? "Company's own stock first" : "Oldest lot first"} — {fifo.rows.map((r) => `${formatQty(r.take)} from ${r.d.own ? "the company's own stock" : r.d.depositor_name} @ ${Q.show(r.d.manual_rate, srcCurrency, { avg: true })}`).join(", ")}
              {bothKinds && <button type="button" onClick={() => setLotsFirst((v) => !v)} className="ml-2 text-sky-700 hover:underline">{lotsFirst ? "use the company's own stock first" : "use depositors' lots first"}</button>}</span>)}
        </div>
      </Footer>
    </form>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Receive ₹ — a client pays what a sale billed
 * ------------------------------------------------------------------------------------------- */

function ReceiveLine(p: Shared) {
  const B = useBook();
  const [state, onSubmit, pending] = useFormAction<ActionState>(postReceiveAction, {});
  useSaved(state, p);
  const rupee = p.cash.filter((c) => c.currency_code.trim() === p.base);
  const clients = p.parties.filter((x) => x.is_client && !x.walk_in)
    .sort((a, b) => Number(b.receivable_inr) - Number(a.receivable_inr));
  const [partyId, setPartyId] = useState(p.preselect && clients.some((x) => x.id === p.preselect) ? p.preselect : "");
  const party = clients.find((x) => x.id === partyId) ?? null;
  const [amount, setAmount] = useState("");
  const [into, setInto] = useState(rupee[0]?.code ?? `CASH-${p.base}`);
  const [advance, setAdvance] = useState(false);
  const owed = Math.max(Number(party?.receivable_inr ?? 0), 0);
  const taking = num(amount);
  const extra = r2(Math.max(taking - owed, 0));

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Err state={state} />
      <DateRow today={p.today} />
      <div className="grid gap-3 lg:grid-cols-[1.6fr_1fr_1fr]">
        <Picker label="Client who is paying" placeholder="Name, code or mobile" autoFocus={!partyId} value={partyId} onChange={(k) => { setPartyId(k); setAmount(""); }}
          empty="No client found" items={clients.map((c) => partyItem(c, Number(c.receivable_inr) > 0 ? `owes ${B.fm(c.receivable_inr, { decimals: 0 })}` : "owes nothing"))} />
        <label className="block"><Label>{B.txt("Amount ₹")}</Label>
          <div className="relative">
            <input name="inrAmount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" required autoFocus={!!partyId} className={cn(fieldCls, numCls, owed > 0 && "pr-20")} />
            {owed > 0 && <button type="button" onClick={() => setAmount(owed.toFixed(2))} className="absolute right-2 top-1/2 -translate-y-1/2 text-xs font-semibold text-sky-700 hover:underline">All of it</button>}
          </div></label>
      </div>
      <input type="hidden" name="clientId" value={partyId} />
      <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_1fr]">
        <Money label={B.txt("₹ comes into")} name="accountCode" rupee={rupee} value={into} onChange={setInto} />
      </div>


      {extra > 0 && (
        <label className={cn("flex items-start gap-3 rounded-xl border px-4 py-3 text-sm", advance ? "border-amber-200 bg-amber-50" : "border-rose-200 bg-rose-50")}>
          <input type="checkbox" name="allowAdvance" checked={advance} onChange={(e) => setAdvance(e.target.checked)} className="mt-0.5" />
          <span><b>{B.fm(extra)} more than {party?.full_name} owes.</b> Tick only if it really is an advance — it is used up by their next deal. Otherwise correct the amount.</span>
        </label>
      )}

      <Notes placeholder="part payment · against the Dubai sale" />

      <Footer pending={pending} disabled={!partyId || taking <= 0 || (extra > 0 && !advance)} button="Record the receipt" tone="bg-teal-600 hover:bg-teal-700">
        {party && <span className="text-sm text-slate-700">Owes <b>{B.fm(owed)}</b>{taking > 0 && <> → after this {extra > 0 ? <b className="text-amber-700">{B.fm(extra)} paid in advance</b> : <b>{B.fm(r2(owed - taking))}</b>}</>}</span>}
      </Footer>
    </form>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Hand over — a client is given the currency a sale promised
 * ------------------------------------------------------------------------------------------- */

function HandOverLine(p: Shared) {
  const [state, onSubmit, pending] = useFormAction<ActionState>(postHandOverAction, {});
  useSaved(state, p);
  const key = (d: DueOpt) => `${d.party_id}:${d.currency_code.trim()}`;
  const [picked, setPicked] = useState(p.preselect && p.clientDue.some((d) => key(d) === p.preselect || d.party_id === p.preselect)
    ? key(p.clientDue.find((d) => key(d) === p.preselect || d.party_id === p.preselect)!) : "");
  const row = p.clientDue.find((d) => key(d) === picked) ?? null;
  const cur = row?.currency_code.trim() ?? "";
  const drawers = p.cash.filter((c) => c.currency_code.trim() === cur);
  const [drawer, setDrawer] = useState("");
  const [amount, setAmount] = useState("");
  const owed = Number(row?.fx_due ?? 0);
  const giving = num(amount);

  if (p.clientDue.length === 0) return <Note tone="emerald" icon="fa-circle-check">Nothing to hand over — every client has the currency their deal promised.</Note>;
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Err state={state} />
      <DateRow today={p.today} />
      <div className="grid gap-3 lg:grid-cols-[1.6fr_1fr_1fr]">
        <Picker label="Client to hand currency to" placeholder="Name or code" autoFocus={!picked} value={picked} onChange={(k) => { setPicked(k); setAmount(""); setDrawer(""); }}
          items={p.clientDue.map((d) => ({ key: key(d), title: d.full_name, sub: d.party_code, right: `${formatQty(d.fx_due)} ${d.currency_code.trim()} to give`, search: `${d.full_name} ${d.party_code} ${d.currency_code}` }))} />
        <label className="block"><Label>Units of {cur || "currency"}</Label>
          <div className="relative">
            <input name="fxAmount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" required autoFocus={!!picked} className={cn(fieldCls, numCls, owed > 0 && "pr-20")} />
            {owed > 0 && <button type="button" onClick={() => setAmount(String(owed))} className="absolute right-2 top-1/2 -translate-y-1/2 text-xs font-semibold text-sky-700 hover:underline">All of it</button>}
          </div></label>
        {drawers.length > 1
          ? <label className="block"><Label>Out of</Label>
              <select name="accountCode" value={drawer || drawers[0].code} onChange={(e) => setDrawer(e.target.value)} className={fieldCls}>
                {drawers.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select></label>
          : <div className="self-end pb-2 text-xs text-slate-500">{drawers[0] ? `Out of ${drawers[0].name}` : ""}</div>}
      </div>
      <input type="hidden" name="clientId" value={row?.party_id ?? ""} />
      <input type="hidden" name="currency" value={cur} />

      <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_1fr]">
        <Via label={`${cur || "Currency"} given from`} />
      </div>

      <Notes placeholder="collected by the client's driver" />

      <Footer pending={pending} disabled={!row || giving <= 0 || giving > owed + 0.00005} button="Hand it over" tone="bg-orange-600 hover:bg-orange-700">
        {row && <span className="text-sm text-slate-700">To give <b>{formatQty(owed)} {cur}</b>{giving > 0 && <> → still to give after this <b className={giving > owed ? "text-rose-700" : ""}>{formatQty(Math.max(owed - giving, 0))} {cur}</b>{giving > owed && <span className="ml-2 text-rose-700">more than is owed</span>}</>}
          <span className="block text-xs text-slate-500">No rate to type — the deal&apos;s rate is used.</span></span>}
      </Footer>
    </form>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Pay depositor — rupees for the currency they are owed, at today's rate
 * ------------------------------------------------------------------------------------------- */

function PayLine(p: Shared) {
  const B = useBook();
  const Q = useQuotes();
  const [state, onSubmit, pending] = useFormAction<ActionState>(postPayDepositorAction, {});
  useSaved(state, p);
  const rupee = p.cash.filter((c) => c.currency_code.trim() === p.base);
  const key = (d: DueOpt) => `${d.party_id}:${d.currency_code.trim()}`;
  const start = p.depositorDue.find((d) => key(d) === p.preselect || d.party_id === p.preselect);
  const [picked, setPicked] = useState(start ? key(start) : "");
  const row = p.depositorDue.find((d) => key(d) === picked) ?? null;
  const cur = row?.currency_code.trim() ?? p.primary;
  const inRupees = cur === p.base;
  const [amount, setAmount] = useState("");
  const [rate, setRate] = useState("");
  const [from, setFrom] = useState(rupee[0]?.code ?? `CASH-${p.base}`);
  const owed = Number(row?.fx_due ?? 0);
  const carried = owed > 0 ? Number(row?.inr_value ?? 0) / owed : 0;
  const paying = num(amount);
  const rt = inRupees ? 1 : Q.rateNum(rate, cur);
  const out = r2(paying * rt);
  const diff = r2(paying * carried - out);

  if (p.depositorDue.length === 0) return <Note tone="emerald" icon="fa-circle-check">Nothing to pay — every depositor has been paid what they are owed.</Note>;
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Err state={state} />
      <DateRow today={p.today} />
      <div className="grid gap-3 lg:grid-cols-[1.6fr_1fr_1fr]">
        <Picker label="Depositor to pay" placeholder="Name or code" autoFocus={!picked} value={picked} onChange={(k) => { setPicked(k); setAmount(""); }}
          items={p.depositorDue.map((d) => ({ key: key(d), title: d.full_name, sub: d.party_code, right: `owed ${formatQty(d.fx_due)} ${d.currency_code.trim()}`, search: `${d.full_name} ${d.party_code} ${d.currency_code}` }))} />
        <label className="block"><Label>Units of {cur}</Label>
          <div className="relative">
            <input name="fxAmount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" required autoFocus={!!picked} className={cn(fieldCls, numCls, owed > 0 && "pr-20")} />
            {owed > 0 && <button type="button" onClick={() => setAmount(String(owed))} className="absolute right-2 top-1/2 -translate-y-1/2 text-xs font-semibold text-sky-700 hover:underline">All of it</button>}
          </div></label>
        {inRupees
          ? <input type="hidden" name="rate" value="1" />
          : <label className="block"><Label tone="amber">{Q.label(cur)} — today</Label>
              <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="today's rate" required className={cn(rateCls, numCls)} />
              <input type="hidden" name="rate" value={Q.toRate(rate, cur)} /></label>}
      </div>
      <input type="hidden" name="depositorId" value={row?.party_id ?? ""} />
      <input type="hidden" name="currency" value={cur} />
      <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_1fr]">
        <Money label={B.txt("₹ paid from")} name="accountCode" rupee={rupee} value={from} onChange={setFrom} />
      </div>

      <Notes placeholder="part payment" />

      <Footer pending={pending} disabled={!row || paying <= 0 || paying > owed + 0.00005 || (!inRupees && rt <= 0)} button="Pay the depositor" tone="bg-indigo-600 hover:bg-indigo-700">
        {row && <span className="text-sm text-slate-700">Owed <b>{formatQty(owed)} {cur}</b>{!inRupees && <> (booked at {Q.show(carried, cur, { avg: true })})</>}
          {out > 0 && <> → pay <b>{B.fm(out)}</b>{!inRupees && Math.abs(diff) > 0.5 && <> · <b className={diff < 0 ? "text-rose-700" : "text-emerald-700"}>{diff < 0 ? "loss" : "gain"} {B.fm(Math.abs(diff))}</b></>}
            {paying > owed + 0.00005 && <span className="ml-2 text-rose-700">more than is owed</span>}</>}</span>}
      </Footer>
    </form>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Expense and Cash⇄Bank — rupees only
 * ------------------------------------------------------------------------------------------- */

function ExpenseLine(p: Shared) {
  const B = useBook();
  const [state, onSubmit, pending] = useFormAction<ActionState>(postExpenseAction, {});
  useSaved(state, p);
  const rupee = p.cash.filter((c) => c.currency_code.trim() === p.base);
  const [head, setHead] = useState(p.expenseHeads[0]?.code ?? "");
  const [from, setFrom] = useState(rupee[0]?.code ?? `CASH-${p.base}`);
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Err state={state} />
      <DateRow today={p.today} />
      <div className="grid gap-3 sm:grid-cols-[1.6fr_1fr_1fr]">
        <label className="block"><Label>What for</Label>
          <select name="accountCode" value={head} onChange={(e) => setHead(e.target.value)} className={fieldCls}>
            {p.expenseHeads.map((h) => <option key={h.code} value={h.code}>{h.name}</option>)}
          </select></label>
        <label className="block"><Label>{B.txt("Amount ₹")}</Label>
          <input name="inrAmount" inputMode="decimal" placeholder="50" required autoFocus className={cn(fieldCls, numCls)} /></label>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_1fr]">
        <Money label={B.txt("₹ paid from")} name="paidFrom" rupee={rupee} value={from} onChange={setFrom} />
      </div>
      <Notes placeholder="staff tea · October rent" />
      <Footer pending={pending} button="Add the expense" tone="bg-violet-600 hover:bg-violet-700" />
    </form>
  );
}

function TransferLine(p: Shared) {
  const B = useBook();
  const [state, onSubmit, pending] = useFormAction<ActionState>(postTransferAction, {});
  useSaved(state, p);
  const rupee = p.cash.filter((c) => c.currency_code.trim() === p.base);
  const [toBank, setToBank] = useState(true);
  if (rupee.length < 2) return <Note tone="amber">{B.txt("This company has one rupee account. Add a bank account under More → Chart of accounts to move money between them.")}</Note>;
  const short = (c: CashOpt) => c.name.replace(/ — .*$/, "");
  const [a, b] = rupee;
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Err state={state} />
      <DateRow today={p.today} />
      <div className="grid gap-3 sm:grid-cols-[1.6fr_1fr_1fr]">
        <div><Label>Direction</Label>
          <Seg value={toBank ? "to" : "back"} onChange={(v) => setToBank(v === "to")} tone="sky"
            options={[{ value: "to", label: `${short(a)} → ${short(b)}` }, { value: "back", label: `${short(b)} → ${short(a)}` }]} /></div>
        <label className="block"><Label>{B.txt("Amount ₹")}</Label>
          <input name="inrAmount" inputMode="decimal" placeholder="2000" required autoFocus className={cn(fieldCls, numCls)} /></label>
        <label className="block"><Label>Bank slip / ref no.</Label>
          <input name="referenceNo" placeholder="deposit slip · cheque no." maxLength={60} className={fieldCls} /></label>
      </div>
      <input type="hidden" name="from" value={toBank ? a.code : b.code} />
      <input type="hidden" name="to" value={toBank ? b.code : a.code} />
      <Notes placeholder={toBank ? "drawer to bank" : "cash withdrawn"} />
      <Footer pending={pending} button={B.txt("Move the rupees")} tone="bg-sky-600 hover:bg-sky-700" />
    </form>
  );
}
