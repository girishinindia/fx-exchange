import { apiError, json, readJson, withApi } from "@/lib/api";
import { setCurrencyQuote, updateCurrency } from "@/server/services/admin";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/v1/currencies/{id}
 *   { order, active }        — display order and whether it can be dealt
 *   { quoteInverse }         — true: its rate is typed and shown as "units per 1 book currency" (0028)
 * Either or both. A rate sent to this API is always the stored one, "book currency per 1 unit";
 * quoteInverse only tells a screen which way round to ask for it.
 */
export const PATCH = withApi(async (req, s, ctx) => {
  const { id } = await ctx.params;
  if (!/^\d+$/.test(id)) return apiError("invalid", "Bad currency id.", 400);
  const body = await readJson<{ order?: number; active?: boolean; quoteInverse?: boolean }>(req);
  const hasQuote = typeof body.quoteInverse === "boolean";
  const hasMain = typeof body.order === "number" && typeof body.active === "boolean";
  if (!hasQuote && !hasMain) return apiError("invalid", "Send order (number) and active (boolean), or quoteInverse (boolean).", 400);
  let out: Record<string, unknown> = {};
  if (hasMain) out = { ...out, ...(await updateCurrency(s, { id: Number(id), order: body.order as number, active: body.active as boolean })) };
  if (hasQuote) out = { ...out, ...(await setCurrencyQuote(s, { id: Number(id), inverse: body.quoteInverse as boolean })) };
  return json(out);
});
