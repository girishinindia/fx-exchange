import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";
import { todayISO } from "@/lib/format";
import { getPermissions, requirePermission } from "@/lib/permissions";
import { requireSession } from "@/lib/session";
import { openingSheet } from "@/server/services/trades";
import { PartyForm } from "../PartyForm";

export const metadata: Metadata = { title: "Add party" };

export default async function NewPartyPage() {
  await requirePermission("party.manage");
  const s = await requireSession();
  const perms = await getPermissions(s);
  // someone who may post vouchers can enter the party's opening balance on the same form
  const sheet = perms.has("voucher.create") ? await openingSheet(s, 0) : null;
  return (
    <>
      <PageHeader title="Add a party" crumbs={["People"]} subtitle="A customer or a supplier — one record per firm or person. If the party already owed you something, or you owed them, tick the box and enter it with the party." />
      <Card className="max-w-4xl"><PartyForm opening={sheet ? { base: sheet.base, currencies: sheet.currencies, today: todayISO() } : undefined} /></Card>
    </>
  );
}
