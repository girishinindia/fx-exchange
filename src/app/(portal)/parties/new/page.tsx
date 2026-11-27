import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";
import { hasPermission, requirePermission } from "@/lib/permissions";
import { newPartyOpeningInfo } from "@/server/services/party-opening";
import { PartyForm } from "../PartyForm";

export const metadata: Metadata = { title: "Add party" };

export default async function NewPartyPage() {
  const s = await requirePermission("party.manage");
  // the opening balance part is offered only to someone who may post the voucher it makes
  const opening = !s.preview && (await hasPermission(s, "voucher.create")) ? await newPartyOpeningInfo(s) : undefined;
  return (
    <>
      <PageHeader title="Add a depositor or client" crumbs={["Parties"]} subtitle="One record per firm or person — a name and a way to reach them." />
      <Card className="max-w-3xl"><PartyForm opening={opening} /></Card>
    </>
  );
}
