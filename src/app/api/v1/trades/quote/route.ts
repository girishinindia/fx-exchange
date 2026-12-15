import { apiError, json, readJson, requirePermissionApi, withApi } from "@/lib/api";
import { chooseQuote } from "@/server/services/trades";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/trades/quote — { currency, dir: "unit" | "base" } — the entry form's first answer to
 * "which way round is this currency's rate typed?": unit = "1 EUR = ? USD", base = "1 USD = ? INR".
 * It only fills in a choice nobody has made (`saved` says whether it did); changing one that
 * exists is PATCH /api/v1/currencies/{id}. Never a rate. voucher.create.
 */
export const POST = withApi(async (req, s) => {
  await requirePermissionApi(s, "voucher.create");
  const b = await readJson<{ currency?: string; dir?: string }>(req);
  const currency = String(b.currency ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency) || (b.dir !== "unit" && b.dir !== "base")) return apiError("invalid", "Send currency and dir (unit or base).", 400);
  return json(await chooseQuote(s, { currency, dir: b.dir }));
});
