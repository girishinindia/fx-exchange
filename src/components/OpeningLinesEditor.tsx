"use client";

import { useState } from "react";
import { Icon, cn } from "@/components/ui";
import { useBook, useQuotes } from "@/components/book";
import { SIDE_LABEL } from "@/lib/opening-lines";

type Row = { key: number; currency: string; side: "DR" | "CR"; amount: string; rate: string; handOver: boolean };

const num = (v: string) => { const n = Number(String(v).replace(/,/g, "")); return Number.isFinite(n) && n > 0 ? n : 0; };

const box = "w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-200";
const rateBox = "w-full rounded-lg border-2 border-amber-400 bg-amber-50 px-2 py-1 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-200 placeholder:text-amber-700/60";
const pick = "w-full rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-sm";
const head = "px-2 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500";

/**
 * A party's opening the way an accountant writes it: one row per currency, Dr (they owe us) or
 * Cr (we owe them), the amount, and — for anything but rupees — the rate, typed every time in
 * the orange box. A foreign Cr row can be marked "to hand over" when it is a deal not yet
 * delivered rather than a depositor's money. The rupee value of each row and the net Dr or Cr
 * show as it is typed; the difference goes to the Capital Account when it is posted.
 *
 * Its rows travel with whatever form it sits in, as line.N.currency / side / amount / rate /
 * handOver.
 */
export function OpeningLinesEditor({ baseCurrency, currencies, compact = false }: {
  baseCurrency: string;
  /** the foreign currencies the company deals in */
  currencies: string[];
  compact?: boolean;
}) {
  const B = useBook();
  const Q = useQuotes();
  const all = [baseCurrency, ...currencies.filter((c) => c !== baseCurrency)];
  const [seq, setSeq] = useState(1);
  const [rows, setRows] = useState<Row[]>([{ key: 0, currency: baseCurrency, side: "DR", amount: "", rate: "", handOver: false }]);
  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => {
    // the next currency not yet on the table, so the obvious next row is one click
    const used = new Set(rows.map((r) => r.currency));
    const next = all.find((c) => !used.has(c)) ?? all[0];
    setRows((rs) => [...rs, { key: seq, currency: next, side: "DR", amount: "", rate: "", handOver: false }]);
    setSeq(seq + 1);
  };

  const valueOf = (r: Row) => {
    const a = num(r.amount);
    if (!a) return 0;
    if (r.currency === baseCurrency) return Math.round(a * 100) / 100;
    const rt = Q.rateNum(r.rate, r.currency);      // the stored rate the typed quote stands for
    return rt ? Math.round(a * rt * 100) / 100 : 0;
  };
  const dr = rows.filter((r) => r.side === "DR").reduce((a, r) => a + valueOf(r), 0);
  const cr = rows.filter((r) => r.side === "CR").reduce((a, r) => a + valueOf(r), 0);
  const net = Math.round((dr - cr) * 100) / 100;

  return (
    <div className={cn("rounded-xl border border-slate-200 bg-white", compact ? "p-2" : "p-3")}>
      <table className="w-full">
        <thead>
          <tr>
            <th className={cn(head, "w-24 text-left")}>Currency</th>
            <th className={cn(head, "w-44 text-left")}>Dr / Cr</th>
            <th className={cn(head, "text-right")}>Amount</th>
            <th className={cn(head, "w-32 text-right")}>Rate</th>
            <th className={cn(head, "w-28 text-right")}>{B.txt("₹ value")}</th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const rupees = r.currency === baseCurrency;
            const v = valueOf(r);
            return (
              <tr key={r.key} className="align-top">
                <td className="px-1 py-1">
                  <select name={`line.${i}.currency`} value={r.currency} className={pick} aria-label="Currency"
                    onChange={(e) => set(r.key, { currency: e.target.value, rate: "", handOver: false })}>
                    {all.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </td>
                <td className="px-1 py-1">
                  <select name={`line.${i}.side`} value={r.side} aria-label="Dr or Cr"
                    onChange={(e) => set(r.key, { side: e.target.value as Row["side"], handOver: false })}
                    className={cn(pick, "font-semibold", r.side === "DR" ? "text-sky-800" : "text-amber-800")}>
                    <option value="DR">{SIDE_LABEL.DR}</option>
                    <option value="CR">{SIDE_LABEL.CR}</option>
                  </select>
                  {!rupees && r.side === "CR" && (
                    <label className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500" title="A deal already booked whose currency has not been handed over yet — it will be cleared by a payout, not a settlement">
                      <input type="checkbox" name={`line.${i}.handOver`} value="1" checked={r.handOver}
                        onChange={(e) => set(r.key, { handOver: e.target.checked })} className="rounded border-slate-300" />
                      from a deal, to hand over
                    </label>
                  )}
                </td>
                <td className="px-1 py-1">
                  <input name={`line.${i}.amount`} inputMode="decimal" value={r.amount} placeholder={rupees ? B.txt("₹") : "units"}
                    onChange={(e) => set(r.key, { amount: e.target.value })} className={box} aria-label="Amount" />
                </td>
                <td className="px-1 py-1">
                  {rupees ? <div className="py-1.5 text-right text-slate-300">—</div> : (
                    <>
                      <input type="hidden" name={`line.${i}.rate`} value={Q.toRate(r.rate, r.currency)} />
                      <input inputMode="decimal" value={r.rate} placeholder="rate" title={Q.label(r.currency)}
                        onChange={(e) => set(r.key, { rate: e.target.value })} className={rateBox} aria-label={`Rate — ${Q.label(r.currency)}`} />
                      <div className="mt-0.5 text-right text-[10px] text-slate-400 whitespace-nowrap">{Q.label(r.currency)}</div>
                    </>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right text-sm tabular-nums text-slate-700">
                  {v ? B.fm(v) : <span className="text-slate-300">—</span>}
                </td>
                <td className="px-1 py-1 text-center">
                  {rows.length > 1 && (
                    <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                      className="h-8 w-8 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label="Remove this line">
                      <Icon name="fa-xmark" />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-100">
            <td colSpan={2} className="px-1 pt-2">
              {rows.length < 12 && (
                <button type="button" onClick={add} className="rounded-lg px-2 py-1 text-sm font-semibold text-sky-700 hover:bg-sky-50">
                  <Icon name="fa-plus" className="mr-1" />Add currency
                </button>
              )}
            </td>
            <td colSpan={2} className="px-2 pt-2 text-right text-xs text-slate-500">
              Dr {B.fm(dr)} · Cr {B.fm(cr)}
            </td>
            <td className="whitespace-nowrap px-2 pt-2 text-right text-sm font-bold tabular-nums">
              {net === 0 ? <span className="text-slate-400">—</span>
                : <span className={net > 0 ? "text-sky-800" : "text-amber-800"}>{B.fm(Math.abs(net))} {net > 0 ? "Dr" : "Cr"}</span>}
            </td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
