import { json, withApi } from "@/lib/api";
import { openingBalanceSheet } from "@/server/services/opening-sheet";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/opening-sheet — the opening balance sheet: everything posted as an opening (the
 * company's opening voucher and each party's opening balance), two-sided.
 *
 *   sheet.cr / sheet.dr     the lines of each side — liabilities and capital · assets
 *   sheet.totalCr/totalDr   the two totals; sheet.reconciles says they agree to the paisa
 *   sheet.assets/liabilities  the two sides before the Capital Account takes its place — what
 *                           a new opening has to be added to when the capital is typed
 *
 * `sheet` is null when nothing has been posted yet, or the caller may not see the books.
 */
export const GET = withApi(async (_req, s) => json({ sheet: await openingBalanceSheet(s) }));
