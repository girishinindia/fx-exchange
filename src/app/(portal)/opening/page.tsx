import type { Metadata } from "next";
import Link from "next/link";
import { Card, Icon, Note, PageHeader } from "@/components/ui";
import { getCompanyInfo } from "@/lib/company";
import { withTenant } from "@/lib/db";
import { has0028 } from "@/lib/schema";
import { todayISO } from "@/lib/format";
import { fmB, T } from "@/lib/book";
import { requirePermission } from "@/lib/permissions";
import { tenantOf } from "@/lib/session";
import { VoucherForm, type AccountOpt, type PartyOpt } from "../vouchers/VoucherForm";
import { OpeningBalanceSheetCard } from "@/components/OpeningBalanceSheetCard";
import { openingBalanceSheet } from "@/server/services/opening-sheet";
import { SimpleOpeningForm } from "./SimpleOpeningForm";

export const metadata: Metadata = { title: "Opening balance" };

export default async function OpeningPage({ searchParams }: PageProps<"/opening">) {
  const s = await requirePermission("company.manage");
  if (s.preview) return <Note tone="amber">Needs a real login.</Note>;
  const company = await getCompanyInfo(s);
  // the full voucher form is one link away, for a company that started with money owed to it
  // or by it; the first morning gets the simple question
  const advanced = (await searchParams).full === "1";
  const { accounts, parties, existing, currencies, openingAccounts } = await withTenant(await tenantOf(s), async (tx) => {
    const quoted = (await has0028(tx)) ? tx`cc.quote_inverse` : tx`false`;
    const currencies = await tx<{ code: string; name: string; inverse: boolean }[]>`
      select trim(cc.currency_code) as code, m.name, ${quoted} as inverse
        from ex.company_currency cc join ex.currency_master m on m.code = cc.currency_code
       where cc.is_active order by cc.currency_code`;
    const accounts = await tx<AccountOpt[]>`
      select id, code, name, currency_code, is_control, party_kind from ex.account where is_active order by sort_order, code`;
    // what the simple form can take an opening for, beside the foreign currencies: the book
    // currency's cash and bank, other assets, loans and other payables, capital accounts
    const openingAccounts = await tx<{ code: string; name: string; group: string }[]>`
      select code, name, account_group as "group" from ex.account
       where is_active and code <> 'OB-EQUITY'
         and ((account_group = 'CASH_BANK' and trim(currency_code) = ${company.baseCurrency})
              or account_group in ('OTHER_ASSET', 'OTHER_LIABILITY', 'EQUITY'))
       order by case account_group when 'CASH_BANK' then 1 when 'OTHER_ASSET' then 2 when 'OTHER_LIABILITY' then 3 else 4 end, sort_order, code`;
    const parties = await tx<PartyOpt[]>`select id, full_name, is_client, is_depositor from ex.party where is_active order by full_name`;
    const [existing] = await tx<{ id: string; voucher_no: string; total_inr: string; voucher_date: string }[]>`
      select id, voucher_no, total_inr::text, to_char(voucher_date, 'YYYY-MM-DD') as voucher_date
        from ex.voucher where voucher_type = 'OPENING' and status = 'POSTED' limit 1`;
    return { accounts, parties, existing, currencies, openingAccounts };
  });

  // what has been posted as an opening so far — the company's own voucher and every party's
  const sheet = await openingBalanceSheet(s);

  if (existing) {
    return (
      <>
        <PageHeader title="Opening balance" crumbs={["Ledger"]} subtitle="The books are already open." />
        <Note tone="emerald" icon="fa-circle-check">
          Opening balance <Link href={`/vouchers/${existing.id}`} className="underline font-medium">{existing.voucher_no}</Link> was posted for {fmB(existing.total_inr)}.
          It is posted once and never again — any later correction is a journal voucher.
        </Note>
        <Note icon="fa-user-clock">
          What each client or depositor owed, or was owed, on the first day is entered per party, under{" "}
          <Link href="/parties/opening" className="underline font-medium">Party opening balances</Link>.
        </Note>
        {sheet && <OpeningBalanceSheetCard sheet={sheet} />}
      </>
    );
  }

  if (!advanced) {
    return (
      <>
        <PageHeader
          title="Opening balance"
          crumbs={["Ledger", "Opening balance"]}
          subtitle="What the company held, what it owed and its capital on the day it starts on FX Desk — as in your old books. Both sides must agree. Posted once, then locked."
        />
        <Card>
          <SimpleOpeningForm currencies={currencies.filter((c) => c.code !== company.baseCurrency)} baseCurrency={company.baseCurrency}
            accounts={openingAccounts}
            primaryCurrency={company.primaryCurrency} today={company.booksStartDate ?? todayISO()}
            parties={sheet && sheet.vouchers > 0 ? { dr: sheet.assets, cr: sheet.liabilities } : null} />
        </Card>
        {sheet && sheet.vouchers > 0 && <OpeningBalanceSheetCard sheet={sheet} />}
        <p className="text-xs text-slate-500">
          <Icon name="fa-circle-info" className="mr-1" />
          Clients or depositors who owed, or were owed, something on the first day? Enter them one by one under{" "}
          <Link href="/parties/opening" className="text-sky-700 underline">Party opening balances</Link> — before or after this;
          what is posted there is counted above. A loan, a capital account of a partner, furniture or a deposit you have given?{" "}
          <Link href="/accounts" className="text-sky-700 underline">Add the account</Link> under Chart of accounts and it appears here.
          Whoever keeps the books can also use the{" "}
          <Link href="/opening?full=1" className="text-sky-700 underline">full opening voucher</Link> instead.
        </p>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Opening balance — full voucher"
        crumbs={["Ledger", "Opening balance"]}
        subtitle={`Every account, any side. Book currency ${company.baseCurrency}, deal currency ${company.primaryCurrency}.`}
        actions={<Link href="/opening" className="text-sm text-sky-700 underline">Back to the simple form</Link>}
      />
      <Note icon="fa-lightbulb">
        {T("Debit what you hold — cash and bank in each currency (with the rate it cost you), and rupees clients already owe you. ")}
        Credit what you owe — depositors, loans, currency still to be delivered to clients — and the <b>Capital Account</b>,
        the company&apos;s own capital, for the rest. Debits and credits must be equal.
      </Note>
      <Card>
        <VoucherForm accounts={accounts} parties={parties} baseCurrency={company.baseCurrency} today={company.booksStartDate ?? todayISO()}
          fixedType="OPENING" title="Post opening balance" />
      </Card>
      <p className="text-xs text-slate-500"><Icon name="fa-circle-info" className="mr-1" />Opening foreign currency needs the rate it was acquired at — that rate becomes its cost when it is sold.</p>
    </>
  );
}
