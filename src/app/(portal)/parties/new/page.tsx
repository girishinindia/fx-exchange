import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";
import { requirePermission } from "@/lib/permissions";
import { PartyForm } from "../PartyForm";

export const metadata: Metadata = { title: "Add party" };

export default async function NewPartyPage() {
  await requirePermission("party.manage");
  return (
    <>
      <PageHeader title="Add a party" crumbs={["Parties"]} subtitle="A client, a depositor or a supplier — one record per firm or person. Its opening balance is entered on its own page after it is saved." />
      <Card className="max-w-3xl"><PartyForm /></Card>
    </>
  );
}
