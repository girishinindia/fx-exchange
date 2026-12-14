import { json, requirePermissionApi, withApi } from "@/lib/api";
import { currencyBooks } from "@/server/services/trades";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/books?from=&to= — the books by currency: the trial balance (opening, in, out and
 * closing for Cash and Bank, average cost, value, profit), every party's balance in every
 * currency, and four totals in the book currency. Without dates: everything to date. report.view.
 */
export const GET = withApi(async (req, s) => {
  await requirePermissionApi(s, "report.view");
  const q = req.nextUrl.searchParams;
  const d = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(q.get(k) ?? "") ? q.get(k) : null);
  return json(await currencyBooks(s, d("from"), d("to")));
});
