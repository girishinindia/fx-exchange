import type { Metadata } from "next";
import Link from "next/link";
import { Card, Icon, LinkButton, Note, PageHeader } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { getPermissions } from "@/lib/permissions";
import { requireSession } from "@/lib/session";
import { openingSheet } from "@/server/services/party-opening";
import { OpeningBalanceSheetCard } from "@/components/OpeningBalanceSheetCard";
import { openingBalanceSheet } from "@/server/services/opening-sheet";
import { OpeningGrid } from "./OpeningGrid";

export const metadata: Metadata = { title: "Opening balances" };

const SOURCE: Record<string, string> = {
  "books-start": "the books start date in Company settings",
  "company-opening": "the date of the company's own opening balance",
  "first-entry": "the date of the company's first entry — set a books start date in Company settings to fix it",
  today: "today, because nothing has been posted yet — set a books start date in Company settings to fix it",
};

/**
 * What each client and depositor owed, or was owed, on the day the books started — one row
 * per party, posted once each. Everything else (Collect, Hand over and Pay on Home, receipts,
 * ageing, statements) picks the figures up from the ledger with no further step.
 */
export default async function PartyOpeningPage({ searchParams }: PageProps<"/parties/opening">) {
  const s = await requireSession();
  if (s.preview) return <Note tone="amber">Needs a real login.</Note>;
  const perms = await getPermissions(s);
  if (!perms.has("party.view")) return <Note tone="rose">You do not have permission to see parties.</Note>;
  const canPost = perms.has("party.manage") && perms.has("voucher.create");

  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
  const q = one("q").slice(0, 60) || null;
  const show = one("show") === "open" || one("show") === "posted" ? one("show") : "all";
  const focus = one("party") || null;

  const [sheet, balance] = await Promise.all([openingSheet(s, q), openingBalanceSheet(s)]);
  const posted = sheet.rows.filter((r) => r.opening).length;
  const rows = sheet.rows.filter((r) => (show === "open" ? !r.opening : show === "posted" ? !!r.opening : true));
  const sel = "mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm";

  return (
    <>
      <PageHeader
        title="Opening balances"
        crumbs={["Parties"]}
        subtitle="What each client and depositor owed, or was owed, on the day the books started. Entered once per party."
        actions={<LinkButton href="/parties" variant="ghost" icon="fa-users">All parties</LinkButton>}
      />

      <div className="grid gap-4 lg:grid-cols-[1fr_auto]">
        <Note icon="fa-calendar-day">
          Every opening is dated <b>{fmtDate(sheet.asOn.date)}</b> — {SOURCE[sheet.asOn.source]}. Receipts settle the
          oldest bill first, so a party whose first entry is earlier than that cannot be given an opening until the date is moved back.
        </Note>
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          <b className="text-slate-900">{posted}</b> of {sheet.rows.length} parties have an opening
        </div>
      </div>

      <Card>
        <form className="flex flex-wrap items-end gap-3">
          <label className="block w-44"><span className="text-xs font-medium text-slate-500">Show</span>
            <select name="show" defaultValue={show} className={sel}>
              <option value="all">Everyone</option>
              <option value="open">Not posted yet</option>
              <option value="posted">Posted</option>
            </select>
          </label>
          <label className="block w-64"><span className="text-xs font-medium text-slate-500">Search</span>
            <input name="q" defaultValue={q ?? ""} placeholder="Name, code or mobile" className={sel} /></label>
          <button className="rounded-lg bg-sky-600 px-3.5 py-2 text-sm font-medium text-white"><Icon name="fa-filter" className="mr-1" />Apply</button>
          <Link href="/parties/opening" className="px-2 py-2 text-sm text-sky-700">Reset</Link>
        </form>
      </Card>

      <OpeningGrid
        rows={rows}
        asOn={sheet.asOn.date}
        baseCurrency={sheet.baseCurrency}
        currencies={sheet.currencies}
        canPost={canPost}
        focus={focus}
      />

      {balance && balance.vouchers > 0 && <OpeningBalanceSheetCard sheet={balance} />}

      <p className="text-xs text-slate-500">
        <Icon name="fa-circle-info" className="mr-1" />
        Each row posts one journal — the party&apos;s side against <b>Opening Balance Equity</b>. No drawer moves and the
        day&apos;s result does not change. A currency is carried at the rate you type; nothing is filled in for you. To correct a posted
        opening, open its voucher and press <b>Reverse</b>, then post the right figures here.
      </p>
    </>
  );
}
