import type { Metadata } from "next";
import Link from "next/link";
import { Card, Icon, Kpi, Note, PageHeader } from "@/components/ui";
import { fmtDate, todayISO } from "@/lib/format";
import { formatQty } from "@/lib/money";
import { getPermissions } from "@/lib/permissions";
import { requireSession } from "@/lib/session";
import { currencyBooks, recentTrades } from "@/server/services/trades";

export const metadata: Metadata = { title: "Books" };

const iso = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const z = (v: string, dp = 2) => (Number(v) === 0 ? "·" : formatQty(v, dp));

/**
 * The books of the multi-currency desk on one page: the trial balance by currency (opening,
 * in, out and closing for Cash and Bank), the profit made on each currency, what every party
 * owes or is owed in every currency, and the latest entries.
 */
export default async function BooksPage({ searchParams }: PageProps<"/books">) {
  const s = await requireSession();
  if (s.preview) return <Note tone="amber">Needs a real login.</Note>;
  const perms = await getPermissions(s);
  if (!perms.has("report.view")) return <Note tone="rose">You do not have permission to see the books.</Note>;
  const sp = await searchParams;
  const from = iso(sp.from), to = iso(sp.to);
  const [b, trades] = await Promise.all([currencyBooks(s, from, to), perms.has("voucher.view") ? recentTrades(s, { limit: 25 }) : Promise.resolve([])]);
  const base = b.base;
  // the same dates on the report pages; with no dates, from the first day of the books to today
  const range = `?from=${from ?? "2000-01-01"}&to=${to ?? todayISO()}`;
  const viaWord = (v: string) => (v === "CASH" ? "cash" : v === "BANK" ? "bank" : "account");

  return (
    <>
      <PageHeader title="Books" crumbs={["Reports"]}
        subtitle={from || to ? `${from ? fmtDate(from) : "The beginning"} to ${fmtDate(to ?? todayISO())}` : "Everything to date. Profit and stock value are in " + base + "."}
        actions={
          <form action="/books" method="get" className="flex flex-wrap items-end gap-2 text-xs">
            <label>From<input type="date" name="from" defaultValue={from ?? ""} className="ml-1 rounded-lg border border-slate-200 px-2 py-1" /></label>
            <label>To<input type="date" name="to" defaultValue={to ?? ""} className="ml-1 rounded-lg border border-slate-200 px-2 py-1" /></label>
            <button type="submit" className="rounded-lg border border-slate-200 bg-white px-3 py-1 font-semibold hover:bg-slate-50">Show</button>
            {(from || to) && <Link href="/books" className="text-sky-700 underline">all dates</Link>}
          </form>
        } />

      <p className="no-print flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
        <span><Icon name="fa-print" className="mr-1" />Print, PDF, Excel or CSV:</span>
        <Link href={`/reports/currencytrial${range}`} className="font-semibold text-sky-700 underline">Trial balance by currency</Link>
        <Link href={`/reports/currencyprofit${range}`} className="font-semibold text-sky-700 underline">Profit by currency</Link>
        <Link href="/reports/partycurrency" className="font-semibold text-sky-700 underline">Party balances by currency</Link>
        <Link href={`/reports/entries${range}`} className="font-semibold text-sky-700 underline">Entries register</Link>
      </p>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Currency in hand" value={`${formatQty(b.totals.stockValue)} ${base}`} sub="Cash and Bank, at what it cost" icon="fa-vault" tone="sky" />
        <Kpi label="Parties owe us" value={`${formatQty(b.totals.owedToUs)} ${base}`} sub="all currencies, in book value" icon="fa-arrow-down" tone="emerald" />
        <Kpi label="We owe parties" value={`${formatQty(b.totals.weOwe)} ${base}`} sub="all currencies, in book value" icon="fa-arrow-up" tone="rose" />
        <Kpi label={Number(b.totals.profit) < 0 ? "Loss" : "Profit"} value={`${formatQty(b.totals.profit)} ${base}`} sub={from || to ? "in these dates" : "to date"} icon="fa-chart-line" tone="amber" />
      </div>

      <Card padded={false} title="Trial balance by currency" icon="fa-list-check">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[60rem] text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2 text-left" rowSpan={2}>Currency</th>
                <th className="px-3 py-2 text-center" colSpan={2}>Opening</th>
                <th className="px-3 py-2 text-center" colSpan={2}>In (+)</th>
                <th className="px-3 py-2 text-center" colSpan={2}>Out (−)</th>
                <th className="px-3 py-2 text-center" colSpan={2}>Closing</th>
                <th className="px-3 py-2 text-right" rowSpan={2}>Avg cost ({base})</th>
                <th className="px-3 py-2 text-right" rowSpan={2}>Value ({base})</th>
                <th className="px-4 py-2 text-right" rowSpan={2}>Profit / loss ({base})</th>
              </tr>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-400">
                {["Cash", "Bank", "Cash", "Bank", "Cash", "Bank", "Cash", "Bank"].map((h, i) => <th key={i} className="px-3 py-1 text-right font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {b.trial.map((t) => (
                <tr key={t.currency} className="border-t border-sky-50">
                  <td className="px-4 py-2 font-bold">{t.currency}</td>
                  {[t.openingCash, t.openingBank].map((v, i) => <td key={`o${i}`} className="px-3 py-2 text-right tabular-nums text-slate-600">{z(v)}</td>)}
                  {[t.inCash, t.inBank].map((v, i) => <td key={`i${i}`} className="px-3 py-2 text-right tabular-nums text-emerald-700">{z(v)}</td>)}
                  {[t.outCash, t.outBank].map((v, i) => <td key={`x${i}`} className="px-3 py-2 text-right tabular-nums text-rose-700">{z(v)}</td>)}
                  {[t.closingCash, t.closingBank].map((v, i) => <td key={`c${i}`} className="px-3 py-2 text-right font-semibold tabular-nums">{z(v)}</td>)}
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{t.avgCost && t.currency !== base ? formatQty(t.avgCost, 6) : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{z(t.closingValue)}</td>
                  <td className={`px-4 py-2 text-right font-semibold tabular-nums ${Number(t.profit) > 0 ? "text-emerald-700" : Number(t.profit) < 0 ? "text-rose-700" : "text-slate-400"}`}>{Number(t.profit) > 0 ? "+" : ""}{z(t.profit)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 font-bold">
                <td className="px-4 py-2" colSpan={10}>Total</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatQty(b.totals.stockValue)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatQty(b.totals.profit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="border-t border-sky-50 px-4 py-2 text-xs text-slate-500"><Icon name="fa-circle-info" className="mr-1" />Closing = Opening + In − Out. Opening is the opening balance{from ? " plus everything before the first date" : ""}. Profit on a currency is what it fetched when it went out, less its average cost.</p>
      </Card>

      <Card padded={false} title="Party balances by currency" icon="fa-users">
        {b.parties.length === 0 ? <p className="p-4 text-sm text-slate-500">Nobody owes anything, and nothing is owed.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2">Party</th><th className="px-3 py-2">Currency</th><th className="px-3 py-2 text-right">Owes us</th><th className="px-3 py-2 text-right">We owe</th><th className="px-4 py-2 text-right">Book value ({base})</th>
              </tr></thead>
              <tbody>
                {b.parties.map((p) => (
                  <tr key={`${p.partyId}-${p.currency}`} className="border-t border-sky-50">
                    <td className="px-4 py-2"><Link href={`/parties/${p.partyId}`} className="font-medium text-sky-700">{p.name}</Link> <span className="text-slate-400">{p.partyCode}</span></td>
                    <td className="px-3 py-2 font-semibold">{p.currency}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-emerald-700">{Number(p.fx) > 0 ? formatQty(p.fx) : ""}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-rose-700">{Number(p.fx) < 0 ? formatQty(String(-Number(p.fx))) : ""}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-600">{formatQty(String(Math.abs(Number(p.value))))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {trades.length > 0 && (
        <Card padded={false} title="Latest entries" icon="fa-clock-rotate-left" actions={<Link href="/vouchers" className="text-xs text-sky-700 underline">every voucher</Link>}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2">Date</th><th className="px-3 py-2">Voucher</th><th className="px-3 py-2">Entry</th><th className="px-3 py-2">Party</th>
                <th className="px-3 py-2 text-right">Received</th><th className="px-3 py-2 text-right">Gave</th><th className="px-4 py-2 text-right">Profit ({base})</th>
              </tr></thead>
              <tbody>
                {trades.map((t) => (
                  <tr key={t.id} className={`border-t border-sky-50 ${t.status === "REVERSED" ? "text-slate-400" : ""}`}>
                    <td className="px-4 py-2 text-slate-600">{fmtDate(t.date)}</td>
                    <td className="px-3 py-2"><Link href={`/vouchers/${t.voucherId}`} className="font-medium text-sky-700">{t.voucherNo.split("/").slice(-2).join("/")}</Link></td>
                    <td className="px-3 py-2">{t.kind.charAt(0) + t.kind.slice(1).toLowerCase()}{t.status === "REVERSED" && <span className="ml-1 inline-block no-underline">(reversed)</span>}</td>
                    <td className="px-3 py-2">{t.party}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatQty(t.inAmount)} {t.inCurrency} <span className="text-[11px] text-slate-400">{viaWord(t.inVia)}</span></td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatQty(t.outAmount)} {t.outCurrency} <span className="text-[11px] text-slate-400">{viaWord(t.outVia)}</span></td>
                    <td className={`px-4 py-2 text-right tabular-nums ${Number(t.profit) > 0 ? "text-emerald-700" : Number(t.profit) < 0 ? "text-rose-700" : "text-slate-400"}`}>{z(t.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
