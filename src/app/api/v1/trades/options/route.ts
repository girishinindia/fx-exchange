import { json, requirePermissionApi, withApi } from "@/lib/api";
import { entryOptions } from "@/server/services/trades";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/trades/options — everything the entry form needs in one call: the book currency,
 * the company's currencies, the parties, what each currency's Cash and Bank hold, and every
 * party's balance by currency (fx > 0: the party owes us). voucher.view.
 */
export const GET = withApi(async (_req, s) => {
  await requirePermissionApi(s, "voucher.view");
  return json(await entryOptions(s));
});
