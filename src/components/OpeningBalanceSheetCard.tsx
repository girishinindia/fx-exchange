import Link from "next/link";
import { Card, Icon, cn } from "@/components/ui";
import { fmB, T } from "@/lib/book";
import type { OpeningBalanceSheet } from "@/server/services/opening-sheet";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => { const [y, m, d] = iso.split("-"); return `${d} ${MONTHS[Number(m) - 1]} ${y}`; };

/**
 * Everything the books started with, the way an accountant checks an opening: assets on the
 * Dr side, what is owed on the Cr side, both totals, and the difference — which is the
 * company's own capital, shown as the Capital Account among the lines. The tick says the two sides agree.
 */
export function OpeningBalanceSheetCard({ sheet, links = true }: { sheet: OpeningBalanceSheet; links?: boolean }) {
  const diff = Number(sheet.difference);          // 0 when the opening tallies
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
                  <th className="px-3 py-2 text-left">Liabilities &amp; capital <span className="font-normal normal-case text-slate-400">(Cr — what we owe, and our own)</span></th>
                  <th className="px-3 py-2 text-right">{T("₹")}</th>
                  <th className="border-l border-sky-100 px-3 py-2 text-left">Assets <span className="font-normal normal-case text-slate-400">(Dr — what we hold, and what is owed to us)</span></th>
                  <th className="px-3 py-2 text-right">{T("₹")}</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: rows }, (_, i) => (
                  <tr key={i} className="border-t border-sky-50">
                    <td className={cell}>{line(sheet.cr[i]) ?? (i === 0 ? <span className="text-slate-400">nothing</span> : null)}</td>
                    <td className={cn(cell, "text-right tabular-nums")}>{sheet.cr[i] ? fmB(sheet.cr[i].inr) : ""}</td>
                    <td className={cn(cell, "border-l border-sky-50")}>{line(sheet.dr[i]) ?? (i === 0 ? <span className="text-slate-400">nothing</span> : null)}</td>
                    <td className={cn(cell, "text-right tabular-nums")}>{sheet.dr[i] ? fmB(sheet.dr[i].inr) : ""}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 font-bold">
                  <td className="px-3 py-2">Total</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmB(sheet.totalCr)}</td>
                  <td className="border-l border-sky-50 px-3 py-2">Total</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmB(sheet.totalDr)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className={cn("m-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-3",
            sheet.reconciles ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900")}>
            {sheet.reconciles ? (
              <>
                <span className="text-base font-extrabold"><Icon name="fa-circle-check" className="mr-1.5" />Tallied</span>
                <span className="text-sm">— both sides {fmB(sheet.totalDr)}.</span>
                {Number(sheet.equity) !== 0 && (
                  <span className="text-sm">The <b>Capital Account</b> stands at {fmB(Math.abs(Number(sheet.equity)))} {Number(sheet.equity) >= 0 ? "Cr" : "Dr"}: what the company holds and is owed, less what it owes.</span>)}
              </>
            ) : (
              <>
                <span className="text-base font-extrabold"><Icon name="fa-triangle-exclamation" className="mr-1.5" />Not tallied</span>
                <span className="text-sm">— the two sides differ by <b>{fmB(Math.abs(diff))}</b>. Check the opening vouchers.</span>
              </>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
