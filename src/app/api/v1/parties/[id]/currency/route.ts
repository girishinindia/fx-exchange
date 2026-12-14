import { json, readJson, requirePermissionApi, withApi } from "@/lib/api";
import { partyCurrencyLedger, postPartyCurrencyOpening, type PartyOpeningLine } from "@/server/services/trades";

export const dynamic = "force-dynamic";

/**
 * GET  /api/v1/parties/{id}/currency — the party's balance in every currency, its ledger with a
 * running balance per currency, and whether it has an opening balance. party.view.
 * POST /api/v1/parties/{id}/currency — its opening balance:
 *   { date?, lines: [{ currency, amount, side: "OWES_US" | "WE_OWE", rate? | perBase? }], nonce? }
 *   One live opening per party. party.manage and voucher.create.
 */
export const GET = withApi(async (_req, s, ctx) => {
  await requirePermissionApi(s, "party.view");
  return json(await partyCurrencyLedger(s, Number((await ctx.params).id)));
});

export const POST = withApi(async (req, s, ctx) => {
  await requirePermissionApi(s, "party.manage");
  await requirePermissionApi(s, "voucher.create");
  const b = await readJson<{ date?: string | null; lines: PartyOpeningLine[]; nonce?: string | null }>(req);
  return json(await postPartyCurrencyOpening(s, { partyId: Number((await ctx.params).id), date: b.date, lines: b.lines, nonce: b.nonce }), 201);
});
