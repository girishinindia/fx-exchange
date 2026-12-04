/**
 * A party's opening as Dr / Cr lines, in any currency (always rolled back).
 *
 * What Vardhanbhai (Think & North) asked for: one table, every currency, Dr or Cr. The new case
 * is a foreign currency on the Dr side — the party owes US dollars. It lives on the party's own
 * currency account as a debit, their next dollar deposit clears it, and year end restates it.
 *   DATABASE_ADMIN_URL — admin connection. Skipped when not set.
 */
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { liveOpening, OpeningRefused, postPartyOpening } from "../../src/server/party-opening-core";

const ADMIN = process.env.DATABASE_ADMIN_URL;
class Rollback extends Error {}
type Tx = postgres.TransactionSql;

const call = async (tx: Tx, fn: "fn_post_deposit" | "fn_post_voucher" | "fn_revalue_currency" | "fn_post_settlement", p: Record<string, unknown>) => {
  const [r] = await tx<{ v: Record<string, string> }[]>`select ex.${tx(fn)}(${tx.json(p as never)}) as v`;
  return r.v;
};
let n = 0;
const nonce = () => `lines${Date.now()}${++n}`;

async function setup(tx: Tx) {
  await tx`set local role ex_security`;
  const [{ cid }] = await tx`select (ex.fn_register_company('OL_' || txid_current(), 'Lines Test', 'Admin', 'ol@test.invalid', 'x', 'INR', 'USD')->>'company_id')::bigint as cid`;
  await tx`set local role ex_app`;
  await tx`select set_config('app.company_id', ${String(cid)}, true)`;
  const [{ admin }] = await tx`select id as admin from ex.app_user where user_type = 'ADMIN'`;
  await tx`select set_config('app.user_id', ${String(admin)}, true)`;
  await tx`update ex.company set books_start_date = '2026-07-19'`;
  await tx`insert into ex.company_currency (currency_code) values ('EUR')`;
  const mk = async (c: string, name: string) =>
    Number((await tx<{ id: string }[]>`insert into ex.party (party_code, full_name, is_depositor, is_client) values (${c}, ${name}, true, true) returning id`)[0].id);
  return { pvj: await mk("P1", "pvj"), other: await mk("P2", "Other Party") };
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

describe.skipIf(!ADMIN)("party opening as Dr / Cr lines", () => {
  const sql = postgres(ADMIN ?? "", { prepare: false, max: 1, onnotice: () => {} });
  afterAll(() => sql.end());

  it("posts every currency on either side, and a dollar debt is cleared by their dollars", async () => {
    const r: Record<string, unknown> = {};
    await rollback(sql, async (tx) => {
      const p = await setup(tx);
      const posted = await postPartyOpening(tx, {
        partyId: p.pvj, nonce: nonce(), lines: [
          { currency: "INR", side: "DR", amount: "157000" },
          { currency: "USD", side: "DR", amount: "1000", rate: "101.20" },
          { currency: "EUR", side: "CR", amount: "500", rate: "93" },
          { currency: "EUR", side: "CR", amount: "200", rate: "94", handOver: true },
        ],
      });
      r.voucher = posted.voucherNo.split("/").slice(-2).join("/");
      const o = await liveOpening(tx, p.pvj);
      r.lines = o?.lines.map((l) => `${l.currency} ${l.side} ${l.units} @ ${l.rate} = ${l.inr} (${l.kind})`);
      r.owesUs = o?.depositorOwesUs;
      // 1,57,000 + 1,01,200 − 46,500 − 18,800 = 1,92,900 Dr, balanced by Opening Balance Equity
      [r.equity] = await tx`select l.dc, l.inr_amount::text as inr from ex.voucher_line l join ex.account a on a.id = l.account_id
                             where a.code = 'OB-EQUITY' and l.voucher_id = ${Number(posted.id)}`;
      r.dueAfterOpening = await tx`select currency_code, fx_due::text as fx, inr_value::text as inr from ex.v_depositor_due where party_id = ${p.pvj} order by 1`;

      // they bring USD 600, then 400 — the debt goes to 400, then to nothing
      await call(tx, "fn_post_deposit", { depositor_id: p.pvj, date: "2026-07-20", fx_amount: "600", rate: "101" });
      r.dueAfterPart = await tx`select currency_code, fx_due::text as fx from ex.v_depositor_due where party_id = ${p.pvj} and currency_code = 'USD'`;
      await call(tx, "fn_post_deposit", { depositor_id: p.pvj, date: "2026-07-21", fx_amount: "400", rate: "101" });
      r.dueAfterAll = await tx`select currency_code, fx_due::text as fx from ex.v_depositor_due where party_id = ${p.pvj} and currency_code = 'USD'`;
      // nothing to settle with someone who owed us — the dollars they brought only paid their debt
      try {
        await tx.savepoint((sp) => call(sp as unknown as Tx, "fn_post_settlement", { depositor_id: p.pvj, date: "2026-07-22", currency: "USD", fx_amount: "1", rate: "101" }));
        r.settle = "NOT REFUSED";
      } catch (e) { r.settle = (e as Error).message; }

      const [tb] = await tx`select sum(debit_inr)::text as dr, sum(credit_inr)::text as cr from ex.v_trial_balance`;
      r.tb = tb;
    });

    expect(r.voucher).toBe("JV/00001");
    expect(r.lines).toEqual([
      "INR DR 157000.00 @ 1.00 = 157000.00 (rupees)",
      "USD DR 1000.00 @ 101.20 = 101200.00 (currency)",
      "EUR CR 500.00 @ 93.00 = 46500.00 (currency)",
      "EUR CR 200.00 @ 94.00 = 18800.00 (handover)",
    ]);
    expect(r.owesUs).toEqual([{ currency: "USD", units: "1000.00", rate: "101.20", inr: "101200.00" }]);
    expect(r.equity).toEqual({ dc: "C", inr: "192900.00" });
    expect(r.dueAfterOpening).toEqual([
      { currency_code: "EUR", fx: "500.0000", inr: "46500.00" },
      { currency_code: "USD", fx: "-1000.0000", inr: "-101200.00" },
    ]);
    expect(r.dueAfterPart).toEqual([{ currency_code: "USD", fx: "-400.0000" }]);
    expect(r.dueAfterAll).toEqual([]);
    expect(r.settle).toMatch(/do not owe this depositor any USD/);
    expect((r.tb as { dr: string }).dr).toBe((r.tb as { cr: string }).cr);
  });

  it("restates a dollar debt at year end as a gain when the dollar rises", async () => {
    const r: Record<string, unknown> = {};
    await rollback(sql, async (tx) => {
      const p = await setup(tx);
      await postPartyOpening(tx, { partyId: p.other, nonce: nonce(), lines: [{ currency: "USD", side: "DR", amount: "1000", rate: "86" }] });
      const out = await call(tx, "fn_revalue_currency", { date: "2027-03-31", rates: [{ currency: "USD", rate: "87.50" }] });
      r.gain = out.gain_inr;
      r.lines = await tx`select a.code, l.dc, l.fx_amount::text as fx, l.inr_amount::text as inr
                           from ex.voucher_line l join ex.voucher v on v.id = l.voucher_id join ex.account a on a.id = l.account_id
                          where v.voucher_type = 'REVALUATION' order by l.line_no`;
      [r.due] = await tx`select fx_due::text as fx, inr_value::text as inr from ex.v_depositor_due where party_id = ${p.other}`;
    });
    expect(r.gain).toBe("1500.00");
    expect(r.lines).toEqual([
      { code: "DEP-PAY", dc: "C", fx: "1000.0000", inr: "86000.00" },
      { code: "DEP-PAY", dc: "D", fx: "1000.0000", inr: "87500.00" },
      { code: "UNREAL-FX", dc: "C", fx: "1500.0000", inr: "1500.00" },
    ]);
    expect(r.due).toEqual({ fx: "-1000.0000", inr: "-87500.00" });
  });

  it("refuses what an accountant would refuse", async () => {
    const errs: Record<string, string> = {};
    await rollback(sql, async (tx) => {
      const p = await setup(tx);
      const t = (lines: Parameters<typeof postPartyOpening>[1]["lines"]) =>
        refused(tx.savepoint(() => postPartyOpening(tx, { partyId: p.pvj, nonce: nonce(), lines })));
      errs.noRate = await t([{ currency: "USD", side: "DR", amount: "1000" }]);
      errs.bothSides = await t([{ currency: "USD", side: "DR", amount: "1000", rate: "86" }, { currency: "USD", side: "CR", amount: "200", rate: "86" }]);
      errs.rupeesBoth = await t([{ currency: "INR", side: "DR", amount: "100" }, { currency: "INR", side: "CR", amount: "50" }]);
      errs.twice = await t([{ currency: "USD", side: "CR", amount: "1", rate: "86" }, { currency: "USD", side: "CR", amount: "2", rate: "86" }]);
      errs.noSide = await t([{ currency: "USD", side: "" as never, amount: "1", rate: "86" }]);
      errs.empty = await t([{ currency: "USD", side: "DR", amount: "", rate: "" }]);
    });
    expect(errs.noRate).toMatch(/USD Dr: type the rate/);
    expect(errs.bothSides).toMatch(/enter only the difference/);
    expect(errs.rupeesBoth).toMatch(/not both/);
    expect(errs.twice).toMatch(/USD Cr is entered twice/);
    expect(errs.noSide).toMatch(/choose Dr or Cr/);
    expect(errs.empty).toMatch(/at least one amount/);
  });
});
