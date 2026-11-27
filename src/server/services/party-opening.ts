import "server-only";
import { withTenant } from "@/lib/db";
import { assertPermission } from "@/lib/permissions";
import { tenantOf, type Session } from "@/lib/session";
import {
  asOnDate, liveOpening, listOpenings, postPartyOpening,
  type AsOn, type OpeningRow, type PartyOpeningInput,
} from "@/server/party-opening-core";

export { OpeningRefused, isPartyOpeningRef } from "@/server/party-opening-core";
export type { AsOn, OpeningRow, PartyOpening, PartyOpeningInput } from "@/server/party-opening-core";

/**
 * Party opening balances, for the screens. The rules live in party-opening-core.ts and run
 * inside one tenant transaction; this file only adds who may do it.
 *   read  — party.view
 *   post  — party.manage, plus voucher.create, which fn_post_voucher checks for itself
 */

export type OpeningSheet = {
  asOn: AsOn;
  baseCurrency: string;
  dealingCurrency: string;
  /** foreign currencies the company deals in — the choices for the currency boxes */
  currencies: string[];
  rows: OpeningRow[];
};

async function currencies(tx: Parameters<Parameters<typeof withTenant>[1]>[0]) {
  const [co] = await tx<{ base: string; prim: string }[]>`
    select trim(base_currency_code) as base, trim(primary_currency_code) as prim from ex.company`;
  const cur = (await tx<{ c: string }[]>`
    select trim(currency_code) as c from ex.company_currency where is_active and trim(currency_code) <> ${co.base}
     order by (trim(currency_code) = ${co.prim}) desc, currency_code`).map((r) => r.c);
  return { base: co.base, prim: co.prim, cur };
}

export async function openingSheet(s: Session, q?: string | null): Promise<OpeningSheet> {
  await assertPermission("party.view", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const c = await currencies(tx);
    return { asOn: await asOnDate(tx), baseCurrency: c.base, dealingCurrency: c.prim, currencies: c.cur, rows: await listOpenings(tx, q) };
  });
}

/** One party's opening (or null), and what the form needs to add one. */
export async function partyOpening(s: Session, partyId: number) {
  await assertPermission("party.view", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const c = await currencies(tx);
    return { asOn: await asOnDate(tx), baseCurrency: c.base, dealingCurrency: c.prim, currencies: c.cur, opening: await liveOpening(tx, partyId) };
  });
}

export async function postOpening(s: Session, input: PartyOpeningInput) {
  await assertPermission("party.manage", s);
  await assertPermission("voucher.create", s);
  return withTenant(await tenantOf(s), (tx) => postPartyOpening(tx, input));
}

/** What the New party form needs to offer an opening: the date it will carry and the currencies. */
export async function newPartyOpeningInfo(s: Session) {
  await assertPermission("party.view", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const c = await currencies(tx);
    return { asOn: await asOnDate(tx), baseCurrency: c.base, currencies: c.cur };
  });
}
