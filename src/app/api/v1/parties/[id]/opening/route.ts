import { RuleError } from "@/lib/action";
import { ApiProblem, json, readJson, requirePermissionApi, withApi } from "@/lib/api";
import { getParty } from "@/server/services/parties";
import { OpeningRefused, partyOpening, postOpening, type PartyOpeningInput } from "@/server/services/party-opening";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/parties/{id}/opening
 * What the party owed, or was owed, on the day the books started (`opening`, null when none),
 * the date every opening is dated on (`asOn`), and the currencies the form may offer.
 */
export const GET = withApi(async (_req, s, ctx) => {
  const { id } = await ctx.params;
  const party = await getParty(s, Number(id));
  if (!party) throw new ApiProblem("not_found", "Party not found.", 404);
  return json(await partyOpening(s, Number(id)));
});

/**
 * POST /api/v1/parties/{id}/opening
 * { owesUsInr?, paidAheadInr?, handOver?: {currency, units, rate}, depositorOwed?: {currency, units, rate}, note?, nonce }
 * One journal against Opening Balance Equity, dated `asOn`. Refused (422) when the party
 * already has one, has entries before `asOn`, or a currency has no typed rate.
 */
export const POST = withApi(async (req, s, ctx) => {
  await requirePermissionApi(s, "party.manage");
  await requirePermissionApi(s, "voucher.create");
  const { id } = await ctx.params;
  const body = await readJson<Omit<PartyOpeningInput, "partyId">>(req);
  try {
    const r = await postOpening(s, { ...body, partyId: Number(id) });
    return json(r, r.duplicate ? 200 : 201);
  } catch (e) {
    if (e instanceof OpeningRefused) throw new RuleError(e.message);
    throw e;
  }
});
