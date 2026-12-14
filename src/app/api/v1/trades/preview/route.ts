import { json, readJson, requirePermissionApi, withApi } from "@/lib/api";
import { calcTrade, type TradeInput } from "@/server/services/trades";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/trades/preview — what an entry would post, without posting it: the value of each
 * side in the book currency, the average cost of what goes out, the rate it is sold at, the
 * party's cross rate and the profit. Same body as POST /api/v1/trades. voucher.create.
 */
export const POST = withApi(async (req, s) => {
  await requirePermissionApi(s, "voucher.create");
  return json(await calcTrade(s, await readJson<TradeInput>(req)));
});
