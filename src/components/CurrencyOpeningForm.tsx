"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { chooseQuoteAction, postCompanyOpeningAction, postPartyCurrencyOpeningAction } from "@/app/actions/trades";
import { useFormAction } from "@/components/useFormAction";
import { Icon, Note, cn } from "@/components/ui";
import type { ActionState } from "@/lib/action";
import { formatQty } from "@/lib/money";

/**
 * Opening balances by currency.
 *
 *   company — what the company held on the first day: one row for Cash and one for Bank in every
 *             currency, each with the rate it is carried at — typed the way the desk says it
 *             ("1 USD = ? INR" or "1 GBP = ? USD"); a currency nobody has chosen that for asks first.
 *   party   — what a party owed us, or we owed the party, in every currency.
 *
 * Empty rows are skipped. A rate is typed here once, for this entry, and is what that currency
 * costs in the books until more of it comes in.
 */
type Dir = "unit" | "base";
type Props =
  | { mode: "company"; currencies: string[]; base: string; today: string; quote?: Record<string, Dir> }
  | { mode: "party"; currencies: string[]; base: string; today: string; partyId: string; partyName: string; quote?: Record<string, Dir> };

const fieldCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-200";
const rateCls = "w-full rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-200 placeholder:text-amber-700/60";
const num = (v: string) => { const n = Number(v.replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };

export function CurrencyOpeningForm(p: Props) {
  const router = useRouter();
  const action = p.mode === "company" ? postCompanyOpeningAction : postPartyCurrencyOpeningAction;
  const [state, onSubmit, pending] = useFormAction<ActionState>(action, {});
  const rows = p.mode === "company"
    ? p.currencies.flatMap((c) => [{ cur: c, via: "CASH" }, { cur: c, via: "BANK" }])
    : p.currencies.map((c) => ({ cur: c, via: "" }));
  const [amount, setAmount] = useState<string[]>(rows.map(() => ""));
  const [rate, setRate] = useState<string[]>(rows.map(() => ""));
  const [side, setSide] = useState<string[]>(rows.map(() => "OWES_US"));
  // which way round each currency's rate is typed: the company's choice, or asked here the first time
  const [dirs, setDirs] = useState<Record<string, Dir>>(p.quote ?? {});
  const choose = (cur: string, d: Dir, first: boolean) => {
    setDirs({ ...dirs, [cur]: d });
    setRate(rate.map((v, i) => (rows[i].cur === cur ? "" : v)));
    if (first) void chooseQuoteAction(cur, d);
  };
  useEffect(() => { if (state.ok) router.refresh(); }, [state, router]);

  const value = (i: number) => {
    const d = dirs[rows[i].cur];
    if (rows[i].cur === p.base) return num(amount[i]);
    if (!d || !(num(rate[i]) > 0)) return 0;
    return d === "unit" ? num(amount[i]) * num(rate[i]) : num(amount[i]) / num(rate[i]);
  };
  const missingRate = rows.some((r, i) => num(amount[i]) > 0 && r.cur !== p.base && !(num(rate[i]) > 0));
  const total = rows.reduce((a, _r, i) => a + (p.mode === "party" && side[i] === "WE_OWE" ? -value(i) : value(i)), 0);
  const any = rows.some((_r, i) => num(amount[i]) > 0);
  const set = (arr: string[], fn: (v: string[]) => void, i: number, v: string) => { const n = [...arr]; n[i] = v; fn(n); };

  if (state.ok) return <Note tone="emerald" icon="fa-circle-check">{state.message}</Note>;

  return (
    <form className="space-y-4" onSubmit={(e) => {
      // a fresh reference for each press, so a slow connection cannot post the opening twice
      const ref = `o-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      for (const k of ["nonce", "clientRef"]) { const el = e.currentTarget.elements.namedItem(k); if (el instanceof HTMLInputElement) el.value = ref; }
      onSubmit(e);
    }}>
      {p.mode === "party" && <input type="hidden" name="partyId" value={p.partyId} />}
      <input type="hidden" name="nonce" defaultValue="" /><input type="hidden" name="clientRef" defaultValue="" />
      <label className="block w-48">
        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">As on</span>
        <input type="date" name="date" defaultValue={p.today} max={p.today} required className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
      </label>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
              <th className="px-2 py-1.5">Currency</th>
              <th className="px-2 py-1.5">{p.mode === "company" ? "Held in" : "Who owes"}</th>
              <th className="px-2 py-1.5 text-right">Amount</th>
              <th className="px-2 py-1.5 text-right">Rate</th>
              <th className="px-2 py-1.5 text-right">Worth in {p.base}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className={cn("border-t border-slate-100", p.mode === "company" && r.via === "CASH" && i > 0 && "border-t-2 border-slate-200")}>
                <td className="px-2 py-1.5 font-semibold">{r.cur}<input type="hidden" name={`cur_${i}`} value={r.cur} /></td>
                <td className="px-2 py-1.5">
                  {p.mode === "company" ? (
                    <><span className="text-slate-600">{r.via === "CASH" ? "Cash" : "Bank"}</span><input type="hidden" name={`via_${i}`} value={r.via} /></>
                  ) : (
                    <select name={`side_${i}`} value={side[i]} onChange={(e) => set(side, setSide, i, e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm">
                      <option value="OWES_US">{p.partyName} owes us</option>
                      <option value="WE_OWE">We owe {p.partyName}</option>
                    </select>
                  )}
                </td>
                <td className="px-2 py-1.5"><input name={`amount_${i}`} inputMode="decimal" autoComplete="off" value={amount[i]} onChange={(e) => set(amount, setAmount, i, e.target.value)} placeholder="0.00" className={fieldCls} /></td>
                <td className="px-2 py-1.5">
                  {r.cur === p.base ? <span className="block text-right text-slate-400">—</span>
                    : !dirs[r.cur] ? (
                      <div className="flex justify-end gap-1" data-choose-quote>
                        <button type="button" onClick={() => choose(r.cur, "base", true)} className="rounded-lg border-2 border-amber-400 bg-amber-50 px-2 py-1.5 text-xs font-bold tabular-nums text-amber-900 hover:bg-amber-100">1 {p.base} = ? {r.cur}</button>
                        <button type="button" onClick={() => choose(r.cur, "unit", true)} className="rounded-lg border-2 border-amber-400 bg-amber-50 px-2 py-1.5 text-xs font-bold tabular-nums text-amber-900 hover:bg-amber-100">1 {r.cur} = ? {p.base}</button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-1">
                        <span className="whitespace-nowrap text-[11px] font-semibold text-slate-500">1 {dirs[r.cur] === "unit" ? r.cur : p.base} =</span>
                        <input name={dirs[r.cur] === "unit" ? `rate_${i}` : `perBase_${i}`} inputMode="decimal" autoComplete="off" value={rate[i]} onChange={(e) => set(rate, setRate, i, e.target.value)} placeholder="type the rate" className={rateCls} />
                        <span className="text-[11px] font-semibold text-slate-500">{dirs[r.cur] === "unit" ? p.base : r.cur}</span>
                        <button type="button" title="Quote it the other way round" onClick={() => choose(r.cur, dirs[r.cur] === "unit" ? "base" : "unit", false)} className="rounded border border-slate-200 px-1.5 py-1 text-xs text-slate-500 hover:bg-slate-50"><Icon name="fa-right-left" /></button>
                      </div>
                    )}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-700">{value(i) > 0 ? `${formatQty(String(value(i)))} ${p.base}` : "·"}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-200 font-semibold">
              <td className="px-2 py-2" colSpan={4}>{p.mode === "company" ? "Total, credited to the Capital Account" : "Net (owed to us less owed by us)"}</td>
              <td className="px-2 py-2 text-right tabular-nums">{formatQty(String(total))} {p.base}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {missingRate && <Note tone="amber" icon="fa-triangle-exclamation">Type the rate for every currency that has an amount — it is what that currency is carried at in the books.</Note>}
      {state.error && <Note tone="rose" icon="fa-circle-exclamation">{state.error}</Note>}
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500"><Icon name="fa-circle-info" className="mr-1" />Posted once. To change it afterwards, reverse its voucher and enter it again.</p>
        <button type="submit" disabled={pending || !any || missingRate} className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
          <Icon name="fa-check" className="mr-1" />{pending ? "Posting…" : "Post opening balance"}
        </button>
      </div>
    </form>
  );
}
