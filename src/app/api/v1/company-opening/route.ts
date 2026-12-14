import { json, readJson, requirePermissionApi, withApi } from "@/lib/api";
import { postCompanyOpening, type OpeningLine } from "@/server/services/trades";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/company-opening — what the company held on the first day, currency by currency.
 * Body: { date?, lines: [{ currency, via: "CASH" | "BANK", amount, rate? | perBase? }], clientRef? }
 * Posted once. company.manage.
 */
export const POST = withApi(async (req, s) => {
  await requirePermissionApi(s, "company.manage");
  return json(await postCompanyOpening(s, await readJson<{ date?: string | null; lines: OpeningLine[]; clientRef?: string | null }>(req)), 201);
});
