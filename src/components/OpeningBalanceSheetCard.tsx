import Link from "next/link";
import { Card, Icon, cn } from "@/components/ui";
import { formatINR } from "@/lib/money";
import type { OpeningBalanceSheet } from "@/server/services/opening-sheet";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => { const [y, m, d] = iso.split("-"); return `${d} ${MONTHS[Number(m) - 1]} ${y}`; };

/**
 * Everything the books started with, the way an accountant checks an opening: assets on the
 * Dr side, what is owed on the Cr side, both totals, and the difference — which is the
 * company's own capital, held in Opening Balance Equity. The tick says the two agree.
 */
export function OpeningBalanceSheetCard({ sheet, links = true }: { sheet: OpeningBalanceSheet; links?: boolean }) {
  const diff = Number(sheet.difference);
  const rows = Math.max(sheet.dr.length, sheet.cr.length, 1);
  const cell = "px-3 py-2 align-top";
  const line = (l: OpeningBalanceSheet["dr"][number] | undefined) => l
    ? <><div className="font-medium text-slate-800">{l.label}</div>{l.detail && <div className="text-[11px] text-slate-500">{l.detail}</div>}</>
    : null;

  return (
    <Card title={`Opening balance sheet${sheet.date ? ` · as on ${day(sheet.date)}` : ""}`} icon="fa-scale-balanced" padded={false}
      actions={links && (
        <span className="flex gap-3 text-xs font-semibold">
          <Link href="/reports/balancesheet" className="text-sky-700 hover:underline"><Icon name="fa-scale-balanced" className="mr-1" />Balance sheet</Link>
          <Link href="/reports/trialbalance" className="text-sky-700 hover:underline"><Icon name="fa-list-check" className="mr-1" />Trial balance</Link>
        </span>
      )}>
      {sheet.vouchers === 0 ? (
        <div className="px-4 py-6 text-center text-sm text-slate-500">Nothing has been posted as an opening yet.</div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-sky-50/70">
                <tr className="text-xs font-semibold uppercase text-slate-500">
                  <th className="px-3 py-2 text-left">Dr — what we hold, and what is owed to us</th>
                  <th className="px-3 py-2 text-right">₹</th>
                  <th className="border-l border-sky-100 px-3 py-2 text-left">Cr — what we owe</th>
                  <th className="px-3 py-2 text-right">₹</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: rows }, (_, i) => (
                  <tr key={i} className="border-t border-sky-50">
                    <td className={cell}>{line(sheet.dr[i])}</td>
                    <td className={cn(cell, "text-right tabular-nums")}>{sheet.dr[i] ? formatINR(sheet.dr[i].inr) : ""}</td>
                    <td className={cn(cell, "border-l border-sky-50")}>{line(sheet.cr[i]) ?? (i === 0 ? <span className="text-slate-400">nothing</span> : null)}</td>
                    <td className={cn(cell, "text-right tabular-nums")}>{sheet.cr[i] ? formatINR(sheet.cr[i].inr) : ""}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 font-bold">
                  <td className="px-3 py-2">Total Dr</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatINR(sheet.totalDr)}</td>
                  <td className="border-l border-sky-50 px-3 py-2">Total Cr</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatINR(sheet.totalCr)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className={cn("m-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-3",
            sheet.reconciles ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900")}>
            <span className="text-sm">Difference in opening balance <span className="text-xs">(Dr − Cr)</span></span>
            <span className="text-lg font-extrabold tabular-nums">{formatINR(Math.abs(diff))} {diff >= 0 ? "Dr" : "Cr"}</span>
            <span className="text-sm">
              {diff >= 0 ? "→ the company's own capital" : "→ owed more than held: the company starts below zero"}, in <b>Opening Balance Equity</b>
              {sheet.reconciles
                ? <> ({formatINR(Math.abs(Number(sheet.equity)))} {Number(sheet.equity) >= 0 ? "Cr" : "Dr"}). <Icon name="fa-circle-check" className="ml-1" /> Dr = Cr</>
                : <> — but it holds {formatINR(sheet.equity)}. Check the opening vouchers.</>}
            </span>
          </div>
        </>
      )}
    </Card>
  );
}
