import { json, readJson, requirePermissionApi, withApi } from "@/lib/api";
import { openingSheet, partyCurrencyLedger, savePartyOpenings, type PartyOpeningLine } from "@/server/services/trades";

export const dynamic = "force-dynamic";

/**
 * GET  /api/v1/parties/{id}/currency — the party's balance in every currency, its ledger with a
 * running balance per currency, its posted opening (`opening`: { voucherNo, date, lines } or null),
 * the currencies an opening line may use (`currencies`: [{ code, name, enabled }]) and whether this
 * person may change a posted opening (`mayChange`). party.view.
 * POST /api/v1/parties/{id}/currency — post or change its opening:
 *   { date?, lines: [{ currency, amount, side: "OWES_US" | "WE_OWE", rate? | perBase? }], reason?, nonce? }
 *   With an opening already posted, `reason` is required: the old voucher is reversed and the new
 *   one posted in its place (no lines = the opening is removed). A currency that is not switched
 *   on is switched on for someone with currency.manage. party.manage and voucher.create
 *   (+ voucher.reverse to change).
 */
export const GET = withApi(async (_req, s, ctx) => {
  await requirePermissionApi(s, "party.view");
  const id = Number((await ctx.params).id);
  const [ledger, sheet] = [await partyCurrencyLedger(s, id), await openingSheet(s, id)];
  return json({ ...ledger, opening: sheet.parties[0]?.opening ?? null, currencies: sheet.currencies, mayChange: sheet.mayChange });
});

export const POST = withApi(async (req, s, ctx) => {
  await requirePermissionApi(s, "party.manage");
  await requirePermissionApi(s, "voucher.create");
  const b = await readJson<{ date?: string | null; lines?: PartyOpeningLine[]; reason?: string | null; nonce?: string | null }>(req);
  const [r] = await savePartyOpenings(s, { items: [{ partyId: Number((await ctx.params).id), date: b.date ?? null, lines: b.lines ?? [] }], reason: b.reason ?? null, nonce: b.nonce ?? null });
  return json(r, r.duplicate ? 200 : 201);
});
