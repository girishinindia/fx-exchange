import type { Metadata } from "next";
import { Card, LinkButton, Note, PageHeader } from "@/components/ui";
import { PartyOpeningSheet } from "@/components/PartyOpeningSheet";
import { getCompanyInfo } from "@/lib/company";
import { todayISO } from "@/lib/format";
import { getPermissions } from "@/lib/permissions";
import { requireSession } from "@/lib/session";
import { openingSheet } from "@/server/services/trades";

export const metadata: Metadata = { title: "Opening balances" };

/**
 * Every party's opening balance on one sheet: what each owed us, or we owed them, on the day
 * the books began — one line per currency. New ones are posted together; a posted one can be
 * changed (its voucher is reversed with a reason and the corrected one posted).
 */
export default async function PartyOpeningsPage() {
  const s = await requireSession();
  if (s.preview) return <Note tone="amber">Needs a real login.</Note>;
  const perms = await getPermissions(s);
  if (!perms.has("party.view")) return <Note tone="rose">You do not have permission to see parties.</Note>;
  const company = await getCompanyInfo(s);
  const sheet = await openingSheet(s);
  const canPost = perms.has("party.manage") && perms.has("voucher.create");
  return (
    <>
      <PageHeader title="Opening balances of parties" crumbs={["People"]}
        subtitle={`What each party owed you, or you owed them, on the day the books began — currency by currency. Values are in ${company.baseCurrency}.`}
        actions={<LinkButton href="/parties" icon="fa-arrow-left" variant="ghost">People</LinkButton>} />
      <Card>
        {canPost
          ? <PartyOpeningSheet sheet={sheet} today={todayISO()} />
          : <Note tone="amber">Your account can see parties but cannot post opening balances.</Note>}
      </Card>
      <Note icon="fa-circle-info">
        A party can have a line in every currency — some where it owes you and some where you owe it. Each line in another currency needs the rate that
        balance is carried at. The other side of every opening goes to the Capital Account, so the balance sheet stays tallied.
      </Note>
    </>
  );
}
