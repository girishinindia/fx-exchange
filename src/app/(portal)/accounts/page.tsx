import type { Metadata } from "next";
import Link from "next/link";
import { ModalButton } from "@/components/ModalButton";
import { Badge, Card, Icon, Note, PageHeader } from "@/components/ui";
import { ACCOUNT_GROUPS, ACCOUNT_TYPES } from "@/lib/ledger";
import { fmB, T } from "@/lib/book";
import { formatQty } from "@/lib/money";
import { getPermissions } from "@/lib/permissions";
import { requireSession } from "@/lib/session";
import { withTenant } from "@/lib/db";
import { tenantOf } from "@/lib/session";
import { listAccounts } from "@/server/services/accounts";
import { AccountForm } from "./AccountForm";

export const metadata: Metadata = { title: "Chart of accounts" };

export default async function AccountsPage() {
  const s = await requireSession();
  if (s.preview) return <Note tone="amber">Needs a real login.</Note>;
  const perms = await getPermissions(s);
  if (!perms.has("voucher.view") && !perms.has("account.manage") && !perms.has("report.view")) {
    return <Note tone="rose">You do not have permission to see the chart of accounts.</Note>;
  }
  const canManage = perms.has("account.manage");
  const accounts = await listAccounts(s);
  const currencies = await withTenant(await tenantOf(s), (tx) =>
    tx<{ code: string }[]>`select trim(currency_code) as code from ex.company_currency where is_active order by currency_code`);

  const byType = Object.keys(ACCOUNT_TYPES).map((t) => ({ type: t as keyof typeof ACCOUNT_TYPES, rows: accounts.filter((a) => a.account_type === t) }));
  // Dr / Cr, the way an accountant reads a ledger: a debit balance and a credit balance, never a minus sign
  const paise = (v: string | number) => Math.round(Number(v) * 100);
  const drcr = (p: number) => p === 0 ? <span className="text-slate-400">0.00</span>
    : <>{fmB(Math.abs(p) / 100)} <span className={p > 0 ? "text-sky-700" : "text-amber-700"}>{p > 0 ? "Dr" : "Cr"}</span></>;
  const totalDr = accounts.reduce((a, x) => a + Math.max(paise(x.balance_inr), 0), 0);
  const totalCr = accounts.reduce((a, x) => a + Math.max(-paise(x.balance_inr), 0), 0);

  return (
    <>
      <PageHeader
        title="Chart of accounts"
        crumbs={["Ledger"]}
        subtitle="Every voucher posts into these accounts. Cash and bank accounts hold one currency each; control accounts carry a balance per party."
        actions={canManage && (
          <ModalButton label="Add account" icon="fa-plus" title="Add an account">
            <AccountForm currencies={currencies.map((c) => c.code)} />
          </ModalButton>
        )}
      />
      {byType.filter((g) => g.rows.length > 0).map((g) => (
        <Card key={g.type} title={ACCOUNT_TYPES[g.type]} icon="fa-folder-open" padded={false}>
          <table className="w-full text-sm">
            <thead className="bg-sky-50/70">
              <tr>{["Code", "Name", "Kind", "Holds", T("Balance (₹) Dr / Cr"), ""].map((h, i) => (
                <th key={h + i} className={`px-4 py-2.5 text-xs font-semibold uppercase text-slate-500 ${i === 4 ? "text-right" : "text-left"}`}>{h}</th>
              ))}</tr>
            </thead>
            <tbody>
              {g.rows.map((a) => (
                <tr key={a.id} className={`border-t border-sky-50 ${a.is_active ? "" : "opacity-60"}`}>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{a.code}</td>
                  <td className="px-4 py-2.5">
                    {perms.has("report.view") ? <Link href={`/reports/journal?q=${encodeURIComponent(a.name)}`} className="text-sky-700">{a.name}</Link> : a.name}
                    {!a.is_active && <span className="ml-2"><Badge tone="slate">Inactive</Badge></span>}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">{ACCOUNT_GROUPS[a.account_group as keyof typeof ACCOUNT_GROUPS] ?? a.account_group}{a.is_control && <span className="ml-2"><Badge tone="violet">per party</Badge></span>}</td>
                  <td className="px-4 py-2.5 text-slate-600">{a.currency_code ? `${formatQty(a.balance_fx, 2)} ${a.currency_code.trim()}` : "—"}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{drcr(paise(a.balance_inr))}</td>
                  <td className="px-4 py-2.5 text-right">
                    {canManage && (
                      <ModalButton variant="icon" icon="fa-pen" tooltip="Edit" title={`Edit ${a.name}`}>
                        <AccountForm currencies={currencies.map((c) => c.code)} account={a} />
                      </ModalButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-sky-100 bg-sky-50/40">
                <td colSpan={4} className="px-4 py-2.5 text-sm font-semibold text-slate-700">Total {ACCOUNT_TYPES[g.type]}</td>
                <td className="px-4 py-2.5 text-right font-bold tabular-nums">{drcr(g.rows.reduce((a, x) => a + paise(x.balance_inr), 0))}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </Card>
      ))}
      <div className={`flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border px-4 py-3 text-sm ${totalDr === totalCr ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900"}`}>
        <span>Total Dr <b className="tabular-nums">{fmB(totalDr / 100)}</b></span>
        <span>Total Cr <b className="tabular-nums">{fmB(totalCr / 100)}</b></span>
        <span className="font-semibold">{totalDr === totalCr ? <><Icon name="fa-circle-check" className="mr-1" />Dr = Cr — the books balance</> : "Dr and Cr differ — check the latest vouchers"}</span>
        <span className="ml-auto flex gap-3 text-xs font-semibold">
          {perms.has("company.manage") && <Link href="/opening" className="text-sky-700 hover:underline">Opening balance sheet</Link>}
          {perms.has("report.view") && <Link href="/reports/balancesheet" className="text-sky-700 hover:underline">Balance sheet</Link>}
          {perms.has("report.view") && <Link href="/reports/trialbalance" className="text-sky-700 hover:underline">Trial balance</Link>}
        </span>
      </div>
      <p className="text-xs text-slate-500"><Icon name="fa-circle-info" className="mr-1" />A cash or bank account is created automatically for every currency you add under Administration → Currencies.</p>
    </>
  );
}
