import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, Icon, Kpi, LinkButton, Note, PageHeader } from "@/components/ui";
import { CurrencyOpeningForm } from "@/components/CurrencyOpeningForm";
import { getCompanyInfo } from "@/lib/company";
import { withTenant } from "@/lib/db";
import { fmtDate, todayISO } from "@/lib/format";
import { formatQty } from "@/lib/money";
import { getPermissions } from "@/lib/permissions";
import { requireSession, tenantOf } from "@/lib/session";
import { getParty } from "@/server/services/parties";
import { partyCurrencyLedger } from "@/server/services/trades";

export const metadata: Metadata = { title: "Party" };

/**
 * One party of the multi-currency desk: what stands on its account in every currency, its
 * opening balance, and its ledger — one running balance per currency, never mixed.
 */
export default async function PartyPage({ params }: PageProps<"/parties/[id]">) {
  const s = await requireSession();
  if (s.preview) return <Note tone="amber">Needs a real login.</Note>;
  const perms = await getPermissions(s);
  if (!perms.has("party.view")) return <Note tone="rose">You do not have permission to see parties.</Note>;
  const { id } = await params;
  const party = await getParty(s, Number(id));
  if (!party) notFound();
  const company = await getCompanyInfo(s);
  const { balances, lines, hasOpening } = await partyCurrencyLedger(s, Number(id));
  const currencies = await withTenant(await tenantOf(s), async (tx) => (await tx<{ code: string }[]>`
    select trim(currency_code) as code from ex.company_currency where is_active
     order by (trim(currency_code) = ${company.baseCurrency}) desc, display_order, currency_code`).map((c) => c.code));
  const canOpen = perms.has("party.manage") && perms.has("voucher.create") && party.party_code !== "WALK-IN";
  const open = balances.filter((b) => Number(b.fx) !== 0);
  const byCur = [...new Set(lines.map((l) => l.currency))];

  return (
    <>
      <PageHeader
        title={party.full_name}
        crumbs={["People"]}
        subtitle={<>{party.party_code}{party.phone ? ` · ${party.phone}` : ""}{!party.is_active && <> · <Badge tone="slate">Not active</Badge></>}</>}
        actions={
          <span className="flex flex-wrap gap-2">
            {perms.has("report.view") && <LinkButton href={`/reports/partyledger?party=${party.id}&from=2000-01-01`} icon="fa-file-invoice" variant="ghost">Statement</LinkButton>}
            {perms.has("voucher.create") && <LinkButton href={`/entry?mode=receive&party=${party.id}`} icon="fa-inbox" variant="ghost">Receive</LinkButton>}
            {perms.has("voucher.create") && <LinkButton href={`/entry?mode=pay&party=${party.id}`} icon="fa-up-long" variant="ghost">Pay</LinkButton>}
            {perms.has("party.manage") && <LinkButton href={`/parties/${party.id}/edit`} icon="fa-pen" variant="ghost">Edit</LinkButton>}
          </span>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {open.length === 0 && <Kpi label="On this party's account" value="Nothing" sub="no balance in any currency" icon="fa-scale-balanced" tone="sky" />}
        {open.map((b) => Number(b.fx) > 0
          ? <Kpi key={b.currency} label={`Owes us · ${b.currency}`} value={`${formatQty(b.fx)} ${b.currency}`} sub={b.currency === company.baseCurrency ? "to collect" : `carried at ${formatQty(b.value)} ${company.baseCurrency}`} icon="fa-arrow-down" tone="emerald" />
          : <Kpi key={b.currency} label={`We owe · ${b.currency}`} value={`${formatQty(String(-Number(b.fx)))} ${b.currency}`} sub={b.currency === company.baseCurrency ? "to pay" : `carried at ${formatQty(String(-Number(b.value)))} ${company.baseCurrency}`} icon="fa-arrow-up" tone="rose" />)}
      </div>

      {canOpen && !hasOpening && (
        <Card title={`Opening balance of ${party.full_name}`} icon="fa-flag-checkered">
          <p className="mb-3 text-sm text-slate-600">If {party.full_name} owed us anything, or we owed them, on the day the books started, enter it once here — currency by currency. Leave it alone if there was nothing.</p>
          <CurrencyOpeningForm mode="party" partyId={String(party.id)} partyName={party.full_name} currencies={currencies}
            base={company.baseCurrency} today={company.booksStartDate ?? todayISO()} />
        </Card>
      )}

      <Card padded={false} title="Ledger, by currency" icon="fa-book">
        {lines.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">No entries yet.</p>
        ) : byCur.map((cur) => (
          <div key={cur} className="border-t border-sky-50 first:border-t-0">
            <div className="bg-slate-50 px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-600">{cur}</div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-2">Date</th><th className="px-3 py-2">Voucher</th><th className="px-3 py-2">Entry</th>
                    <th className="px-3 py-2 text-right">Owes us (+)</th><th className="px-3 py-2 text-right">We owe (−)</th><th className="px-4 py-2 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.filter((l) => l.currency === cur).map((l, i) => (
                    <tr key={`${l.voucherId}-${i}`} className={`border-t border-sky-50 ${l.status === "REVERSED" ? "text-slate-400" : ""}`}>
                      <td className="px-4 py-2 text-slate-600">{fmtDate(l.date)}</td>
                      <td className="px-3 py-2"><Link href={`/vouchers/${l.voucherId}`} className="font-medium text-sky-700">{l.voucherNo.split("/").slice(-2).join("/")}</Link></td>
                      <td className="px-3 py-2">{l.isOpening ? <Badge tone="amber">Opening</Badge> : l.label}{l.status === "REVERSED" && <span className="ml-1.5"><Badge tone="slate">reversed</Badge></span>}{l.narration && l.narration.toLowerCase() !== l.label.toLowerCase() && !l.isOpening ? <span className="text-slate-500"> · {l.narration}</span> : null}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.debit ? formatQty(l.debit) : ""}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.credit ? formatQty(l.credit) : ""}</td>
                      <td className="px-4 py-2 text-right font-medium tabular-nums">
                        {Number(l.balance) > 0 ? `${formatQty(l.balance)} owes us` : Number(l.balance) < 0 ? `${formatQty(String(-Number(l.balance)))} we owe` : "settled"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </Card>
      {party.notes && <Note icon="fa-note-sticky">{party.notes}</Note>}
      <p className="text-xs text-slate-500"><Icon name="fa-circle-info" className="mr-1" />Each currency keeps its own balance. A reversed entry and its reversal both stay in the ledger and cancel each other.</p>
    </>
  );
}
