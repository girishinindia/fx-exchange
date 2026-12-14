import { json, readJson, requirePermissionApi, withApi } from "@/lib/api";
import { postDrawerTransfer } from "@/server/services/trades";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/drawer-transfers — Cash ⇄ Bank in one currency, at what it is carried at.
 * Body: { currency, from: "CASH" | "BANK", to: "CASH" | "BANK", amount, date?, narration?, referenceNo?, clientRef? }
 * voucher.create.
 */
export const POST = withApi(async (req, s) => {
  await requirePermissionApi(s, "voucher.create");
  return json(await postDrawerTransfer(s, await readJson<Parameters<typeof postDrawerTransfer>[1]>(req)), 201);
});
