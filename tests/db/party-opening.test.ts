/**
 * Party opening balances against a real database (always rolled back).
 *
 * The point of these tests is less the journal itself than what everything else makes of it:
 * the to-do list, the receipt guard, "collected" per deal (oldest bill first), the currency
 * still to hand over, the depositor still to pay, and the drawers — which must not move.
 * Then the five rules: one live opening, the date, the typed rate, the party kind, walk-in.
 *   DATABASE_ADMIN_URL — admin connection. Skipped when not set.
 */
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { createPartyWithOpening, listOpenings, liveOpening, OpeningRefused, openingIsEmpty, postPartyOpening } from "../../src/server/party-opening-core";

const ADMIN = process.env.DATABASE_ADMIN_URL;
class Rollback extends Error {}
type Tx = postgres.TransactionSql;
type Fn = "fn_post_deposit" | "fn_post_deal" | "fn_post_payout" | "fn_post_receipt" | "fn_post_settlement" | "fn_post_voucher";

const call = async (tx: Tx, fn: Fn, p: Record<string, unknown>) => {
  const [r] = await tx<{ v: Record<string, string | boolean> }[]>`select ex.${tx(fn)}(${tx.json(p as never)}) as v`;
  return r.v;
};
let n = 0;
const nonce = () => `test${Date.now()}${++n}`;

async function setup(tx: Tx, code: string) {
  await tx`set local role ex_security`;
  const [{ cid }] = await tx`select (ex.fn_register_company(${code} || '_' || txid_current(), 'Opening Test', 'Admin', ${code + "@test.invalid"}, 'x', 'INR', 'USD')->>'company_id')::bigint as cid`;
  await tx`set local role ex_app`;
  await tx`select set_config('app.company_id', ${String(cid)}, true)`;
  const [{ admin }] = await tx`select id as admin from ex.app_user where user_type = 'ADMIN'`;
  await tx`select set_config('app.user_id', ${String(admin)}, true)`;
  await tx`update ex.company set books_start_date = '2026-04-01'`;
  // every party is a depositor and a client, as the screens now make them
  const mk = async (c: string, name: string) =>
    (await tx<{ id: string }[]>`insert into ex.party (party_code, full_name, is_depositor, is_client) values (${c}, ${name}, true, true) returning id`)[0].id;
  return {
    divya: Number(await mk("P1", "Divya Travels")),
    sunrise: Number(await mk("P2", "Sunrise Tours")),
    coral: Number(await mk("P3", "Coral Traders")),
    mehta: Number(await mk("P4", "Mehta Exports")),
    late: Number(await mk("P5", "Late Starter")),
  };
}

const rollback = async (sql: postgres.Sql, body: (tx: Tx) => Promise<void>) => {
  try {
    await sql.begin(async (tx) => { await body(tx); throw new Rollback(); });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
};

const refused = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return e instanceof OpeningRefused ? e.message : `NOT A REFUSAL: ${(e as Error).message}`; }
  return "NOT REFUSED";
};

/** Inside a transaction a failed statement poisons the rest, so each risky call gets a savepoint. */
const attempt = <T>(tx: Tx, fn: () => Promise<T>) => tx.savepoint(fn);

const drawers = async (tx: Tx) =>
  Object.fromEntries((await tx<{ code: string; fx: string }[]>`
    select a.code, coalesce(sum(case when l.dc = 'D' then l.fx_amount else -l.fx_amount end), 0)::text as fx
      from ex.account a left join ex.voucher_line l on l.account_id = a.id
     where a.account_group = 'CASH_BANK' group by a.code order by a.code`).map((r) => [r.code, Number(r.fx)]));

describe.skipIf(!ADMIN)("party opening balances", () => {
  const sql = postgres(ADMIN ?? "", { prepare: false, max: 1, onnotice: () => {} });
  afterAll(() => sql.end());

  it("is read by every screen as if it had always been there, and moves no drawer", async () => {
    const r: Record<string, unknown> = {};
    await rollback(sql, async (tx) => {
      const p = await setup(tx, "POB");

      // the company's own opening: rupees in the drawer, and the dollars we already hold
      await call(tx, "fn_post_voucher", { type: "OPENING", date: "2026-04-01", lines: [
        { account_code: "CASH-INR", fx_amount: "200000", dc: "D" },
        { account_code: "CASH-USD", currency: "USD", fx_amount: "1500", rate: "86", dc: "D" },
        { account_code: "OB-EQUITY", fx_amount: "329000", dc: "C" },
      ] });
      const before = await drawers(tx);

      // the three client cases and the depositor case
      const a = await postPartyOpening(tx, { partyId: p.divya, owesUsInr: "18400", nonce: nonce() });
      const b = await postPartyOpening(tx, { partyId: p.sunrise, paidAheadInr: "25000", nonce: nonce() });
      const c = await postPartyOpening(tx, { partyId: p.coral, handOver: { currency: "USD", units: "500", rate: "86" }, nonce: nonce() });
      const d = await postPartyOpening(tx, { partyId: p.mehta, depositorOwed: { currency: "USD", units: "1000", rate: "86" }, nonce: nonce() });
      r.numbers = [a, b, c, d].map((x) => x.voucherNo.split("/").slice(-2).join("/"));
      r.dates = [a, b, c, d].map((x) => x.date);

      // rule 5 — not one drawer moved
      r.drawersUnchanged = JSON.stringify(await drawers(tx)) === JSON.stringify(before);

      // what each screen reads
      const bal = async (party: number, group: string) =>
        Number((await tx<{ b: string }[]>`select coalesce(sum(balance_inr), 0)::text as b from ex.v_party_balance where party_id = ${party} and account_group = ${group}`)[0].b);
      r.divyaOwes = await bal(p.divya, "RECEIVABLE");
      r.sunriseOwes = await bal(p.sunrise, "RECEIVABLE");
      const [due] = await tx<{ fx: string; inr: string }[]>`select fx_due::text as fx, inr_value::text as inr from ex.v_currency_due where party_id = ${p.coral}`;
      r.coralDue = [Number(due.fx), Number(due.inr)];
      const [dep] = await tx<{ fx: string; inr: string }[]>`select fx_due::text as fx, inr_value::text as inr from ex.v_depositor_due where party_id = ${p.mehta}`;
      r.mehtaDue = [Number(dep.fx), Number(dep.inr)];

      // stock for the deals below comes from a deposit, as every deal's currency does
      await call(tx, "fn_post_deposit", { depositor_id: p.late, date: "2026-04-02", fx_amount: "2000", rate: "86" });

      // Divya: a new deal after the opening, then she pays 30,000 — the opening is cleared first
      await call(tx, "fn_post_deal", { client_id: p.divya, date: "2026-04-05", fx_currency: "USD", fx_amount: "581.40", fx_to_inr_rate: "86", src_currency: "USD", src_amount: "581.40" });
      const rc = await call(tx, "fn_post_receipt", { client_id: p.divya, date: "2026-04-09", inr_amount: "30000" });
      r.receiptWasOwed = Number(rc.was_owed);
      const [col] = await tx<{ billed: string; collected: string }[]>`
        select c.billed_inr::text as billed, c.collected_inr::text as collected from ex.v_deal_collection c where c.client_id = ${p.divya}`;
      r.dealCollected = [Number(col.billed), Number(col.collected)];
      r.divyaOwesAfter = await bal(p.divya, "RECEIVABLE");

      // Sunrise: paid ahead, so her first deal is collected the moment it is made
      await call(tx, "fn_post_deal", { client_id: p.sunrise, date: "2026-04-06", fx_currency: "USD", fx_amount: "200", fx_to_inr_rate: "87", src_currency: "USD", src_amount: "200" });
      const [s1] = await tx<{ collected: string }[]>`select collected_inr::text as collected from ex.v_deal_collection where client_id = ${p.sunrise}`;
      r.sunriseDealCollected = Number(s1.collected);

      // Coral: hand the dollars over — released at the carried 86
      const po = await call(tx, "fn_post_payout", { client_id: p.coral, date: "2026-04-07", currency: "USD", fx_amount: "500" });
      r.coralPayout = [Number(po.now_due_fx), Number(po.released_inr)];

      // Mehta: paid at 85.80 against a carried 86.00 — ₹200 in our favour
      const st = await call(tx, "fn_post_settlement", { depositor_id: p.mehta, date: "2026-04-08", fx_amount: "1000", rate: "85.80" });
      r.mehtaSettled = [Number(st.inr_amount), Number(st.gain_inr ?? 0)];

      // the screen's own read
      const rows = await listOpenings(tx);
      r.listed = rows.filter((x) => x.opening).map((x) => x.fullName);
      const lo = await liveOpening(tx, p.coral);
      r.coralOpening = lo?.handOver;

      const [tb] = await tx<{ dr: string; cr: string }[]>`select sum(debit_inr)::text as dr, sum(credit_inr)::text as cr from ex.v_trial_balance`;
      r.tbAgrees = Number(tb.dr) === Number(tb.cr);
    });

    expect(r.numbers).toEqual(["JV/00001", "JV/00002", "JV/00003", "JV/00004"]);
    expect(r.dates).toEqual(["2026-04-01", "2026-04-01", "2026-04-01", "2026-04-01"]);
    expect(r.drawersUnchanged).toBe(true);
    expect(r.divyaOwes).toBe(18400);
    expect(r.sunriseOwes).toBe(-25000);
    expect(r.coralDue).toEqual([500, 43000]);
    expect(r.mehtaDue).toEqual([1000, 86000]);
    // 18,400 opening + 50,000.40 deal; she pays 30,000: 18,400 clears the opening, 11,600 the deal
    expect(r.receiptWasOwed).toBe(68400.4);
    expect(r.dealCollected).toEqual([50000.4, 11600]);
    expect(r.divyaOwesAfter).toBe(38400.4);
    expect(r.sunriseDealCollected).toBe(17400);
    expect(r.coralPayout).toEqual([0, 43000]);
    expect(r.mehtaSettled).toEqual([85800, 200]);
    expect(r.listed).toEqual(["Coral Traders", "Divya Travels", "Mehta Exports", "Sunrise Tours"]);
    expect(r.coralOpening).toEqual([{ currency: "USD", units: "500.00", rate: "86.00", inr: "43000.00" }]);
    expect(r.tbAgrees).toBe(true);
  });

  it("keeps its five rules", async () => {
    const r: Record<string, string | boolean | number> = {};
    await rollback(sql, async (tx) => {
      const p = await setup(tx, "POR");
      const [walk] = await tx<{ id: string }[]>`insert into ex.party (party_code, full_name, is_client) values ('WALK-IN', 'Walk-in', true) returning id`;
      const [onlyClient] = await tx<{ id: string }[]>`insert into ex.party (party_code, full_name, is_client) values ('C9', 'Only A Client', true) returning id`;

      // rule 1 — one live opening per party; a second is refused, a reversal frees the slot
      await postPartyOpening(tx, { partyId: p.divya, owesUsInr: "1000", nonce: nonce() });
      r.second = await attempt(tx, () => refused(postPartyOpening(tx, { partyId: p.divya, owesUsInr: "2000", nonce: nonce() })));
      const live = await liveOpening(tx, p.divya);
      await tx`select ex.fn_reverse_voucher(${Number(live!.voucherId)}::bigint, ${"typed the wrong figure"})`;
      const again = await postPartyOpening(tx, { partyId: p.divya, owesUsInr: "2000", nonce: nonce() });
      r.afterReversal = (await liveOpening(tx, p.divya))?.owesUsInr ?? "none";
      r.againNo = again.voucherNo.split("/").slice(-2).join("/");
      const [{ owes }] = await tx<{ owes: string }[]>`select coalesce(sum(balance_inr), 0)::text as owes from ex.v_party_balance where party_id = ${p.divya} and account_group = 'RECEIVABLE'`;
      r.owesAfterReversal = Number(owes);

      // the same attempt twice posts once
      const k = nonce();
      const x1 = await postPartyOpening(tx, { partyId: p.sunrise, owesUsInr: "500", nonce: k });
      const x2 = await postPartyOpening(tx, { partyId: p.sunrise, owesUsInr: "500", nonce: k });
      r.dup = x2.duplicate && x1.voucherNo === x2.voucherNo;

      // rule 2 — a party with an entry before the opening date is refused…
      await call(tx, "fn_post_deposit", { depositor_id: p.late, date: "2026-04-01", fx_amount: "100", rate: "86" });
      await tx`update ex.company set books_start_date = '2026-04-03'`;
      r.tooLate = await attempt(tx, () => refused(postPartyOpening(tx, { partyId: p.late, owesUsInr: "100", nonce: nonce() })));
      // …and allowed once the opening date is moved back to the first entry
      await tx`update ex.company set books_start_date = '2026-04-01'`;
      r.onTheDay = (await postPartyOpening(tx, { partyId: p.late, owesUsInr: "100", nonce: nonce() })).date;

      // rule 3 — the rate is typed, never filled in
      r.noRate = await attempt(tx, () => refused(postPartyOpening(tx, { partyId: p.coral, handOver: { currency: "USD", units: "500", rate: "" }, nonce: nonce() })));
      r.notDealt = await attempt(tx, () => refused(postPartyOpening(tx, { partyId: p.coral, handOver: { currency: "JPY", units: "500", rate: "0.6" }, nonce: nonce() })));
      r.rupeesAsCurrency = await attempt(tx, () => refused(postPartyOpening(tx, { partyId: p.coral, handOver: { currency: "INR", units: "500", rate: "1" }, nonce: nonce() })));

      // the kind of party, walk-in, and nonsense
      r.notDepositor = await attempt(tx, () => refused(postPartyOpening(tx, { partyId: Number(onlyClient.id), depositorOwed: { currency: "USD", units: "10", rate: "86" }, nonce: nonce() })));
      r.walkIn = await attempt(tx, () => refused(postPartyOpening(tx, { partyId: Number(walk.id), owesUsInr: "100", nonce: nonce() })));
      r.both = await attempt(tx, () => refused(postPartyOpening(tx, { partyId: p.mehta, owesUsInr: "100", paidAheadInr: "50", nonce: nonce() })));
      r.nothing = await attempt(tx, () => refused(postPartyOpening(tx, { partyId: p.mehta, nonce: nonce() })));
      r.negative = await attempt(tx, () => refused(postPartyOpening(tx, { partyId: p.mehta, owesUsInr: "-100", nonce: nonce() })));

      // a closed year refuses with the ledger's own words
      const [{ fy }] = await tx<{ fy: string }[]>`select id as fy from ex.fy_period where fy_code = '2026-27'`;
      await tx`select ex.fn_lock_fy(${Number(fy)}, 'Signed off by the CA')`;
      r.locked = await attempt(tx, async () => {
        try { await postPartyOpening(tx, { partyId: p.mehta, owesUsInr: "100", nonce: nonce() }); return "NOT REFUSED"; }
        catch (e) { return (e as Error).message; }
      });
    });

    expect(r.second).toMatch(/already has an opening balance \(JV\/00001\)/);
    expect(r.afterReversal).toBe("2000.00");
    expect(r.owesAfterReversal).toBe(2000);
    expect(r.againNo).toBe("JV/00002");
    expect(r.dup).toBe(true);
    expect(r.tooLate).toMatch(/already has entries from 01 Apr 2026.*03 Apr 2026/);
    expect(r.onTheDay).toBe("2026-04-01");
    expect(r.noRate).toMatch(/type the rate/);
    expect(r.notDealt).toMatch(/does not deal in JPY/);
    expect(r.rupeesAsCurrency).toMatch(/rupee boxes/);
    expect(r.notDepositor).toMatch(/is not a depositor/);
    expect(r.walkIn).toMatch(/Walk-in customers have no opening balance/);
    expect(r.both).toMatch(/not both/);
    expect(r.nothing).toMatch(/at least one amount/);
    expect(r.negative).toMatch(/enter a number/);
    expect(r.locked).toMatch(/financial year .* is closed/);
  });

  it("adds a new party and its opening together, or neither", async () => {
    const r: Record<string, unknown> = {};
    await rollback(sql, async (tx) => {
      await setup(tx, "PNEW");
      const parties = async () => Number((await tx<{ n: string }[]>`select count(*)::text as n from ex.party`)[0].n);
      const vouchers = async () => Number((await tx<{ n: string }[]>`select count(*)::text as n from ex.voucher`)[0].n);
      const before = { parties: await parties(), vouchers: await vouchers() };
      const party = (name: string) => ({ fullName: name, partyForm: "BUSINESS" as const, isClient: true, isDepositor: true, phone: "98250 00000" });

      // a refused opening (no rate) saves neither the party nor anything else
      // (the refusal is caught outside the savepoint, so the savepoint rolls back as the real
      // transaction would — caught inside, the savepoint would keep the half-made party)
      r.refused = await refused(attempt(tx, () => createPartyWithOpening(tx, party("Kavya Holidays"),
        { owesUsInr: "15000", handOver: { currency: "USD", units: "200", rate: "" }, nonce: nonce() })));
      r.afterRefusal = { parties: await parties(), vouchers: await vouchers() };
      r.kavyaMissing = (await tx`select 1 from ex.party where full_name = 'Kavya Holidays'`).length === 0;

      // the same, with the rate typed: both are saved, and the opening reads back
      const n1 = nonce();
      const made = await createPartyWithOpening(tx, party("Kavya Holidays"),
        { owesUsInr: "15000", handOver: { currency: "USD", units: "200", rate: "86.25" }, nonce: n1 });
      r.made = made;
      r.afterMade = { parties: await parties(), vouchers: await vouchers() };
      const o = await liveOpening(tx, Number(made.id));
      r.opening = o && { owes: o.owesUsInr, hand: o.handOver.map((c) => `${c.currency} ${c.units} @ ${c.rate} = ${c.inr}`), date: o.date };

      // sent again with the same nonce — a double tap — is the same party, not a second one
      const again = await createPartyWithOpening(tx, party("Kavya Holidays"),
        { owesUsInr: "15000", handOver: { currency: "USD", units: "200", rate: "86.25" }, nonce: n1 });
      r.again = { sameId: again.id === made.id, duplicate: again.duplicate, sameVoucher: again.opening.id === made.opening.id };
      r.afterAgain = { parties: await parties(), vouchers: await vouchers() };

      // a closed year: the party is not added either
      const [{ fy }] = await tx<{ fy: string }[]>`select id as fy from ex.fy_period where fy_code = '2026-27'`;
      await tx`select ex.fn_lock_fy(${Number(fy)}, 'Signed off by the CA')`;
      try { await attempt(tx, () => createPartyWithOpening(tx, party("Late Arrival"), { owesUsInr: "100", nonce: nonce() })); r.locked = "NOT REFUSED"; }
      catch (e) { r.locked = (e as Error).message; }
      r.lateMissing = (await tx`select 1 from ex.party where full_name = 'Late Arrival'`).length === 0;

      r.empty = [openingIsEmpty({ nonce: "x" }), openingIsEmpty({ owesUsInr: " ", handOver: { currency: "USD", units: "", rate: "" }, nonce: "x" }),
        openingIsEmpty({ paidAheadInr: "5", nonce: "x" })];
      r.emptyRefused = await refused(attempt(tx, () => createPartyWithOpening(tx, party("Nobody"), { nonce: nonce() })));
      r.before = before;
    });

    const b = r.before as { parties: number; vouchers: number };
    expect(r.refused).toMatch(/type the rate/);
    expect(r.afterRefusal).toEqual(b);
    expect(r.kavyaMissing).toBe(true);
    expect(r.afterMade).toEqual({ parties: b.parties + 1, vouchers: b.vouchers + 1 });
    expect((r.made as { partyCode: string }).partyCode).toMatch(/^P-\d{5}$/);
    expect((r.made as { duplicate: boolean }).duplicate).toBe(false);
    expect(r.opening).toEqual({ owes: "15000.00", hand: ["USD 200.00 @ 86.25 = 17250.00"], date: "2026-04-01" });
    expect(r.again).toEqual({ sameId: true, duplicate: true, sameVoucher: true });
    expect(r.afterAgain).toEqual(r.afterMade);
    expect(r.locked).toMatch(/financial year .* is closed/);
    expect(r.lateMissing).toBe(true);
    expect(r.empty).toEqual([true, true, false]);
    expect(r.emptyRefused).toMatch(/Nothing was entered/);
  });
});
