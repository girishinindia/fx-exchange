import { RuleError } from "@/lib/action";
import { json, page, qStr, readJson, requirePermissionApi, withApi } from "@/lib/api";
import { openingIsEmpty, OpeningRefused, type NewPartyOpening } from "@/server/party-opening-core";
import { addPartyWithOpening, listParties, saveParty, type PartyInput } from "@/server/services/parties";
import { addPartyWithCurrencyOpening, openingSheet, type PartyOpeningLine } from "@/server/services/trades";

export const dynamic = "force-dynamic";

/** GET /api/v1/parties?kind=CLIENT|DEPOSITOR&q=&limit=&offset= */
export const GET = withApi(async (req, s) => {
  if (qStr(req, "openingOptions") === "1") {
    const sheet = await openingSheet(s, 0);
    return json({ base: sheet.base, currencies: sheet.currencies });
  }
  const kind = qStr(req, "kind");
  const { rows, total } = await listParties(s, {
    kind: kind === "CLIENT" || kind === "DEPOSITOR" ? kind : null,
    q: qStr(req, "q") ?? null,
    active: qStr(req, "active") === "all" ? null : true,
    ...page(req),
  });
  return json({ parties: rows, total });
});

/**
 * POST /api/v1/parties — add a depositor / client.
 * Optional `opening: { lines: [{ currency, side, amount, rate?, handOver? }], nonce }` adds the
 * party and posts its opening balance in one transaction (needs voucher.create too): a refused
 * opening (422) adds no party. The same nonce sent again returns the party it already made (200).
 * An opening with nothing in it is ignored.
 *
 * The multi-currency desk sends `currencyOpening: { date?, lines: [{ currency, amount, side:
 * "OWES_US" | "WE_OWE", rate? | perBase? }], nonce? }` instead — one line per currency, the party
 * and its opening saved together or not at all.
 * GET /api/v1/parties?openingOptions=1 returns only { base, currencies: [{ code, name, enabled }] }
 * for that form.
 */
export const POST = withApi(async (req, s) => {
  await requirePermissionApi(s, "party.manage");
  const { opening, currencyOpening, ...body } = await readJson<PartyInput & { opening?: NewPartyOpening | null; currencyOpening?: { date?: string | null; lines?: PartyOpeningLine[]; nonce?: string | null } | null }>(req);
  if (currencyOpening?.lines?.length && !body.id) {
    await requirePermissionApi(s, "voucher.create");
    try {
      return json(await addPartyWithCurrencyOpening(s, body, { date: currencyOpening.date ?? null, lines: currencyOpening.lines, nonce: currencyOpening.nonce ?? null }), 201);
    } catch (e) {
      if (e instanceof RuleError || (e as { code?: string }).code === "P0001") throw new RuleError(`${(e as Error).message} — the party has not been added yet.`);
      throw e;
    }
  }
  if (opening && !body.id && !openingIsEmpty(opening)) {
    await requirePermissionApi(s, "voucher.create");
    try {
      const saved = await addPartyWithOpening(s, body, opening);
      return json(saved, saved.duplicate ? 200 : 201);
    } catch (e) {
      if (e instanceof OpeningRefused) throw new RuleError(`${e.message} — the party has not been added yet.`);
      throw e;
    }
  }
  const saved = await saveParty(s, body);
  return json(saved, 201);
});
