import { json, readJson, requirePermissionApi, withApi } from "@/lib/api";
import { postTrade, recentTrades, type TradeInput } from "@/server/services/trades";

export const dynamic = "force-dynamic";

/**
 * The multi-currency desk's entries.
 *
 * GET  /api/v1/trades?date=YYYY-MM-DD&party=<id>&limit=50 — newest first. voucher.view.
 * POST /api/v1/trades — one entry: what was received and what was given. voucher.create.
 *   Body: { partyId, date?, kind?, in: Leg, out: Leg, narration?, referenceNo?, clientRef? }
 *   Leg:  { currency, amount, via: "CASH" | "BANK" | "ACCOUNT", rate? | perBase? }
 *   `rate` is book currency per 1 unit; `perBase` is units per 1 book currency. Neither is needed for
 *   the book currency, or when the side settles a balance already on the party's account.
 *   kind: DEPOSIT | WITHDRAWAL | EXCHANGE | PURCHASE | SALE | RECEIPT | PAYMENT (worked out when left out).
 *   The same clientRef never posts twice. No rate is remembered.
 */
export const GET = withApi(async (req, s) => {
  await requirePermissionApi(s, "voucher.view");
  const q = req.nextUrl.searchParams;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(q.get("date") ?? "") ? q.get("date") : null;
  const party = /^\d+$/.test(q.get("party") ?? "") ? Number(q.get("party")) : null;
  const limit = Math.min(Math.max(Number(q.get("limit")) || 50, 1), 500);
  return json({ items: await recentTrades(s, { date, partyId: party, limit }) });
});

export const POST = withApi(async (req, s) => {
  await requirePermissionApi(s, "voucher.create");
  return json(await postTrade(s, await readJson<TradeInput>(req)), 201);
});
