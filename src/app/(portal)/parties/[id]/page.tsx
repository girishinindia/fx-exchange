import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, Icon, Kpi, LinkButton, Note, PageHeader } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { balanceLabel, partyAccountLabel, partyBalanceWords } from "@/lib/ledger";
import { formatINR, formatQty , formatRate } from "@/lib/money";
import { getPermissions } from "@/lib/permissions";
import { requireSession } from "@/lib/session";
import { DepositorCycle, type Cycle } from "@/components/DepositorCycle";
import { withTenant } from "@/lib/db";
import { tenantOf } from "@/lib/session";
import { partyBalances, partyLedger } from "@/server/services/ledger";
import { getParty } from "@/server/services/parties";
import { partyOpening } from "@/server/services/party-opening";
import { SideChip } from "../opening/OpeningGrid";

type Earned = {
  funded_deals: number; currency_dealt: string; cost_of_that: string;
  dealing_margin: string; rate_gain: string; total_earned: string;
};

export const metadata: Metadata = { title: "Party" };

export default async function PartyPage({ params }: PageProps<"/parties/[id]">) {
  const s = await requireSession();
  if (s.preview) return <Note tone="amber">Needs a real login.</Note>;
  const perms = await getPermissions(s);
  if (!perms.has("party.view")) return <Note tone="rose">You do not have permission to see parties.</Note>;
  const { id } = await params;
  const party = await getParty(s, Number(id));
  if (!party) notFound();

  const [balances, ledger] = await Promise.all([
    perms.has("report.view") ? partyBalances(s) : Promise.resolve([]),
    perms.has("report.view") ? partyLedger(s, Number(id)) : Promise.resolve({ opening: "0", openingByAccount: {} as Record<string, string>, entries: [] }),
  ]);
  // what the desk has made out of this depositor, and what they are still owed, in currency
  const [earned, owedFx, cycle] = party.is_depositor && perms.has("report.view")
    ? await withTenant(await tenantOf(s), async (tx) => {
        const [e] = await tx<Earned[]>`
          select funded_deals::int as funded_deals, currency_dealt::text, cost_of_that::text,
                 dealing_margin::text, rate_gain::text, total_earned::text
            from ex.v_depositor_profit where party_id = ${Number(id)}`;
        const due = await tx<{ currency_code: string; fx_due: string; inr_value: string }[]>`
          select currency_code, fx_due::text, inr_value::text
            from ex.v_depositor_due where party_id = ${Number(id)} order by inr_value desc`;
        const [cy] = await tx<Cycle[]>`
          select currency, status, deposit_count::int as deposit_count, deposited_fx::text, deposited_inr::text,
                 dealt_fx::text, unspent_fx::text, deal_count::int as deal_count,
                 billed_inr::text, collected_inr::text, uncollected_inr::text,
                 settled_fx::text, settled_inr::text, owed_fx::text, owed_inr::text, earned_inr::text
            from ex.v_depositor_cycle where party_id = ${Number(id)}`;
        return [e ?? null, due, cy ?? null] as const;
      })
    : [null, [] as { currency_code: string; fx_due: string; inr_value: string }[], null];

  // what they owed, or were owed, on the day the books started — or the way to add it
  const op = party.party_code === "WALK-IN" ? null : await partyOpening(s, Number(id));
  const canOpen = perms.has("party.manage") && perms.has("voucher.create");
  // a depositor's currency account is usually owed TO them; an opening Dr can put it the other way
  const weOweFx = owedFx.filter((c) => Number(c.fx_due) > 0);
  const theyOweFx = owedFx.filter((c) => Number(c.fx_due) < 0);

  const mine = balances.filter((b) => b.party_id === String(party.id));
  const receivable = mine.filter((b) => b.account_group === "RECEIVABLE").reduce((a, b) => a + Number(b.balance_inr), 0);
  const payable = mine.filter((b) => b.account_group === "PAYABLE").reduce((a, b) => a - Number(b.balance_inr), 0);
  const currencyDue = mine.filter((b) => b.account_group === "CURRENCY_PAYABLE");
  // A running balance per account, never across them: rupees they owe us and currency we owe
  // them are two separate debts, and adding them together gave a figure that meant nothing.
  const withBalance = ledger.entries.reduce<{ rows: (typeof ledger.entries[number] & { running: number })[]; acc: Record<string, number> }>(
    (s2, e) => {
      const acc = (s2.acc[e.account_code] ?? Number(ledger.openingByAccount[e.account_code] ?? 0)) + Number(e.debit_inr) - Number(e.credit_inr);
      s2.rows.push({ ...e, running: acc });
      return { rows: s2.rows, acc: { ...s2.acc, [e.account_code]: acc } };
    },
    { rows: [], acc: {} },
  ).rows;
  const ACCOUNT_TONE: Record<string, "sky" | "amber" | "violet"> = { RECEIVABLE: "sky", CURRENCY_PAYABLE: "amber", PAYABLE: "violet" };
  const inr = (n: number) => formatINR(n);
  const currencyOwedInr = currencyDue.reduce((a, c) => a - Number(c.balance_inr), 0);

  return (
    <>
      <PageHeader
        title={party.full_name}
        crumbs={["Parties"]}
        subtitle={<>{party.party_code} · {party.is_depositor && <Badge tone="violet">Depositor</Badge>} {party.is_client && <Badge tone="sky">Client</Badge>} {party.phone ? `· ${party.phone}` : ""}</>}
        actions={
          <span className="flex flex-wrap gap-2">
            {party.is_client && perms.has("report.view") && (
              <LinkButton href={`/reports/clientstatement?party=${party.id}`} icon="fa-file-invoice" variant="ghost">Client statement</LinkButton>
            )}
            {party.is_depositor && perms.has("report.view") && (
              <LinkButton href={`/reports/depositorstatement?party=${party.id}`} icon="fa-file-invoice-dollar" variant="ghost">Depositor statement</LinkButton>
            )}
            {party.is_depositor && perms.has("voucher.create") && Number(payable) > 0 && (
              <LinkButton href={`/settlements/new?depositor=${party.id}`} icon="fa-up-long" variant="ghost">Settle</LinkButton>
            )}
            {perms.has("party.manage") && <LinkButton href={`/parties/${party.id}/edit`} icon="fa-pen" variant="ghost">Edit</LinkButton>}
          </span>
        }
      />
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {party.is_client && <Kpi label="Owes us (rupees)" value={formatINR(receivable, { decimals: 0 })} sub={balanceLabel(receivable, "CLIENT")} icon="fa-file-invoice" tone="sky" />}
        {party.is_client && (
          <Kpi label="Currency still to deliver" icon="fa-coins" tone="amber"
            value={currencyDue.length ? currencyDue.map((c) => `${formatQty(-Number(c.balance_fx), 2)} ${c.currency_code.trim()}`).join(" · ") : "—"}
            sub={currencyDue.length ? formatINR(currencyDue.reduce((a, c) => a - Number(c.balance_inr), 0), { decimals: 0 }) : "nothing pending"} />
        )}
        {party.is_depositor && (
          <Kpi label="We owe" icon="fa-hand-holding-dollar" tone="rose"
            value={weOweFx.length ? weOweFx.map((c) => `${formatQty(c.fx_due, 2)} ${c.currency_code.trim()}`).join(" · ") : "—"}
            sub={weOweFx.length ? `carried at ${formatINR(weOweFx.reduce((a, c) => a + Number(c.inr_value), 0), { decimals: 0 })}` : balanceLabel(Math.min(-payable, 0), "DEPOSITOR")} />
        )}
        {party.is_depositor && theyOweFx.length > 0 && (
          // currency they owed us on the first day (an opening Dr) — their next deposit in it clears it
          <Kpi label="Owes us (currency)" icon="fa-coins" tone="sky"
            value={theyOweFx.map((c) => `${formatQty(-Number(c.fx_due), 2)} ${c.currency_code.trim()}`).join(" · ")}
            sub={`carried at ${formatINR(-theyOweFx.reduce((a, c) => a + Number(c.inr_value), 0), { decimals: 0 })} · cleared by their next deposit`} />
        )}
      </div>

      {op && (op.opening || canOpen) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
          <span className="font-semibold text-slate-900"><Icon name="fa-flag-checkered" className="mr-1.5 text-slate-400" />Opening balance</span>
          {op.opening ? (
            <>
              <span className="text-slate-500">as on {fmtDate(op.opening.date)}</span>
              {op.opening.lines.map((l, i) => (
                <span key={i} className="inline-flex items-baseline gap-1.5">
                  <SideChip side={l.side} />
                  {l.kind === "rupees" ? <b>{formatINR(l.inr)}</b> : <><b>{formatQty(l.units)} {l.currency}</b> @ {formatRate(Number(l.rate))}</>}
                  {l.kind === "handover" && <span className="text-[11px] text-slate-400">to hand over</span>}
                </span>
              ))}
              <Link href={`/vouchers/${op.opening.voucherId}`} className="ml-auto font-semibold text-sky-700 hover:underline">{op.opening.voucherNo.split("/").slice(-2).join("/")}</Link>
            </>
          ) : (
            <>
              <span className="text-slate-500">none — if {party.full_name} owed, or was owed, anything on {fmtDate(op.asOn.date)}, enter it once</span>
              <LinkButton href={`/parties/opening?q=${encodeURIComponent(party.party_code)}&party=${party.id}`} icon="fa-plus" variant="ghost" className="ml-auto">Add opening</LinkButton>
            </>
          )}
        </div>
      )}

      {cycle && (
        <Card title={`${party.full_name}'s money, round the loop`} icon="fa-rotate"
              actions={<LinkButton href="/reports/cycles" variant="ghost">Every depositor</LinkButton>}>
          <DepositorCycle c={cycle} name={party.full_name} />
        </Card>
      )}

      {earned && (
        <Card title="What this depositor has earned us" icon="fa-chart-line"
              actions={<LinkButton href={`/reports/depositorprofit?q=${encodeURIComponent(party.full_name)}`} variant="ghost">All depositors</LinkButton>}>
          {earned.funded_deals === 0 && Number(earned.rate_gain) === 0 ? (
            <p className="text-sm text-slate-600">
              None of {party.full_name}&apos;s money has gone out on a deal yet, and nothing has been settled, so there is nothing
              to show. That is not the same as nothing to earn — it appears here the moment their currency funds a deal.
            </p>
          ) : (
            <>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <Kpi label="Deals their money funded" value={String(earned.funded_deals)}
                  sub={Number(earned.currency_dealt) ? `${formatQty(earned.currency_dealt, 2)} dealt out` : "nothing dealt yet"}
                  icon="fa-right-left" tone="sky" />
                <Kpi label="Margin on those deals" value={formatINR(earned.dealing_margin, { decimals: 0 })}
                  sub="their share of what each deal made" icon="fa-percent" tone="emerald" />
                <Kpi label="On the rate" value={formatINR(earned.rate_gain, { decimals: 0 })}
                  sub={Number(earned.rate_gain) === 0 ? "nothing settled yet" : Number(earned.rate_gain) > 0 ? "the rate moved our way" : "the rate moved against us"}
                  icon="fa-arrow-trend-up" tone={Number(earned.rate_gain) < 0 ? "rose" : "violet"} />
                <Kpi label="Earned altogether" value={formatINR(earned.total_earned, { decimals: 0 })}
                  sub={`against ${formatINR(earned.cost_of_that, { decimals: 0 })} of their money spent`} icon="fa-sack-dollar" tone="amber" />
              </div>
              <p className="mt-3 text-xs text-slate-500">
                <Icon name="fa-circle-info" className="mr-1" />
                The margin is each deal&apos;s own margin split across the deposits that paid for it, in proportion to what each
                one cost — so every depositor&apos;s share added together is the company&apos;s margin exactly, counted once.
              </p>
            </>
          )}
        </Card>
      )}

      <Card title="Ledger" icon="fa-book" padded={false} actions={<LinkButton href={`/reports/partybalances?q=${encodeURIComponent(party.full_name)}`} variant="ghost">All balances</LinkButton>}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm whitespace-nowrap">
            <thead className="bg-sky-50/70">
              <tr>{["Date", "Voucher", "Account", "Particulars", "Currency", "Amount", "Rate", "Debit (₹)", "Credit (₹)", "Account balance"].map((h, i) => (
                <th key={h} className={`px-3 py-2.5 text-xs font-semibold uppercase text-slate-500 ${i >= 5 ? "text-right" : "text-left"}`}>{h}</th>
              ))}</tr>
            </thead>
            <tbody>
              {ledger.entries.length === 0 && <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-500">No entries yet.</td></tr>}
              {withBalance.map((e, i) => {
                return (
                  <tr key={`${e.voucher_id}-${i}`} className="border-t border-sky-50 hover:bg-sky-50/50">
                    <td className="px-3 py-2.5 text-slate-600">{fmtDate(e.voucher_date)}</td>
                    <td className="px-3 py-2.5"><Link href={`/vouchers/${e.voucher_id}`} className="text-sky-700 font-medium">{e.voucher_no.split("/").slice(-2).join("/")}</Link></td>
                    <td className="px-3 py-2.5"><Badge tone={ACCOUNT_TONE[e.account_group] ?? "slate"}>{partyAccountLabel(e.account_group)}</Badge></td>
                    <td className="px-3 py-2.5 whitespace-normal min-w-[12rem]">{e.is_opening && <span className="mr-1.5"><Badge tone="amber">Opening</Badge></span>}{e.narration ?? e.voucher_type}</td>
                    <td className="px-3 py-2.5">{e.currency_code.trim()}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatQty(e.fx_amount, 2)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">{Number(e.manual_rate) === 1 ? "—" : formatRate(e.manual_rate)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{Number(e.debit_inr) ? formatINR(e.debit_inr) : ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{Number(e.credit_inr) ? formatINR(e.credit_inr) : ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-medium">{partyBalanceWords(e.account_group, e.running, inr)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {ledger.entries.length > 0 && (
          <div className="grid gap-3 border-t border-sky-50 p-4 sm:grid-cols-3">
            {party.is_client && (
              <div className="rounded-lg bg-sky-50 px-3 py-2 text-sm"><div className="font-semibold text-sky-900">Owes us (rupees)</div>
                <div className="tabular-nums">{receivable > 0 ? formatINR(receivable) : receivable < 0 ? `paid ahead ${formatINR(-receivable)}` : "—"}</div></div>
            )}
            {party.is_client && (
              <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm"><div className="font-semibold text-amber-900">Currency we owe them</div>
                <div className="tabular-nums">{currencyDue.length ? `${currencyDue.map((c) => `${c.currency_code.trim()} ${formatQty(-Number(c.balance_fx), 2)}`).join(" · ")} · ${formatINR(currencyOwedInr)}` : "—"}</div></div>
            )}
            {party.is_depositor && (
              <div className="rounded-lg bg-violet-50 px-3 py-2 text-sm"><div className="font-semibold text-violet-900">We owe them as a depositor</div>
                <div className="tabular-nums">{owedFx.length ? `${owedFx.map((c) => `${c.currency_code.trim()} ${formatQty(Math.abs(Number(c.fx_due)), 2)}${Number(c.fx_due) < 0 ? " owed to us" : ""}`).join(" · ")} · ${formatINR(payable)}` : "—"}</div></div>
            )}
          </div>
        )}
      </Card>
      {party.notes && <Note icon="fa-note-sticky">{party.notes}</Note>}
      <p className="text-xs text-slate-500"><Icon name="fa-circle-info" className="mr-1" />Each line shows the balance of its own account. Rupees they owe us and currency we owe them are separate balances — neither cancels the other.</p>
    </>
  );
}
