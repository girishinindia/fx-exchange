/**
 * "Paid back" and "Paid" — what the depositor was actually given (always rolled back).
 *
 * Three depositors: one settled at a gain, one at a loss, one settled and then reversed; then
 * the year-end revaluation restates what is still owed. Before 0024 the revaluation and the
 * reversal both counted as "paid back", and the Settlement register showed the book value
 * instead of the cash whenever the rate moved in the desk's favour.
 *   DATABASE_ADMIN_URL — admin connection. Skipped when not set.
 */
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { REPORTS } from "@/lib/reports";
import type { Tx as AppTx } from "@/lib/db";

const ADMIN = process.env.DATABASE_ADMIN_URL;
class Rollback extends Error {}
type Tx = postgres.TransactionSql;
type Fn = "fn_post_deposit" | "fn_post_settlement" | "fn_post_voucher" | "fn_revalue_currency";

const call = async (tx: Tx, fn: Fn, p: Record<string, unknown>) => {
  const [r] = await tx<{ v: Record<string, string> }[]>`select ex.${tx(fn)}(${tx.json(p as never)}) as v`;
  return r.v;
};

async function setup(tx: Tx) {
  await tx`set local role ex_security`;
  const [{ cid }] = await tx`select (ex.fn_register_company('PB_' || txid_current(), 'Paid Back Test', 'Admin', 'pb@test.invalid', 'x', 'INR', 'USD')->>'company_id')::bigint as cid`;
  await tx`set local role ex_app`;
  await tx`select set_config('app.company_id', ${String(cid)}, true)`;
  const [{ admin }] = await tx`select id as admin from ex.app_user where user_type = 'ADMIN'`;
  await tx`select set_config('app.user_id', ${String(admin)}, true)`;
  const ins = async (code: string, name: string) =>
    (await tx<{ id: string }[]>`insert into ex.party (party_code, full_name, is_depositor) values (${code}, ${name}, true) returning id`)[0].id;
  return { gain: await ins("D1", "Gain Exports"), loss: await ins("D2", "Loss Overseas"), undone: await ins("D3", "Undone Traders") };
}

const rollback = async (sql: postgres.Sql, body: (tx: Tx) => Promise<void>) => {
  try {
    await sql.begin(async (tx) => { await body(tx); throw new Rollback(); });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
};

describe.skipIf(!ADMIN)("paid back to depositors", () => {
  const sql = postgres(ADMIN ?? "", { prepare: false, max: 1, onnotice: () => {} });
  afterAll(() => sql.end());

  it("counts only standing settlements, and the register shows the cash", async () => {
    const r: Record<string, unknown> = {};
    await rollback(sql, async (tx) => {
      const d = await setup(tx);
      await call(tx, "fn_post_voucher", {
        type: "JOURNAL", date: "2026-04-01",
        lines: [{ account_code: "CASH-INR", fx_amount: "2000000", dc: "D" }, { account_code: "OB-EQUITY", fx_amount: "2000000", dc: "C" }],
      });
      await call(tx, "fn_post_deposit", { depositor_id: d.gain, date: "2026-04-02", fx_amount: "10000", rate: "86" });
      await call(tx, "fn_post_deposit", { depositor_id: d.loss, date: "2026-04-02", fx_amount: "5000", rate: "86.40" });
      await call(tx, "fn_post_deposit", { depositor_id: d.undone, date: "2026-04-02", fx_amount: "2000", rate: "86" });

      await call(tx, "fn_post_settlement", { depositor_id: d.gain, date: "2026-04-10", fx_amount: "5000", rate: "85.80" });   // pays 4,29,000 for 4,30,000
      await call(tx, "fn_post_settlement", { depositor_id: d.loss, date: "2026-04-11", fx_amount: "5000", rate: "86.70" });   // pays 4,33,500 for 4,32,000
      const s3 = await call(tx, "fn_post_settlement", { depositor_id: d.undone, date: "2026-04-12", fx_amount: "2000", rate: "86" });
      await tx`select ex.fn_reverse_voucher(${Number(s3.voucher_id ?? s3.id)}, 'paid the wrong party')`;

      await call(tx, "fn_revalue_currency", { date: "2027-03-31", rates: [{ currency: "USD", rate: "87.50" }] });

      r.summary = await tx`
        select full_name, total_settled::text as paid_back, outstanding_fx::text as owed, outstanding_inr::text as carried
          from ex.v_depositor_summary order by full_name`;

      const res = await REPORTS.settlements.run(tx as unknown as AppTx, { from: "2026-04-01", to: "2027-03-31", group: "month", cur: null, q: null, party: null }, { ownUserId: null });
      r.register = res.rows.map((x) => ({ who: x.depositor, settled: x.settled, rate: x.rate, paid: x.amount, book: x.released, gain: x.gain }));
      r.totals = { paid: res.totals?.amount, book: res.totals?.released, gain: res.totals?.gain };
    });

    expect(r.summary).toEqual([
      // the revaluation restates what is still owed, and is not a payment
      { full_name: "Gain Exports", paid_back: "430000.00", owed: "5000.0000", carried: "437500.00" },
      { full_name: "Loss Overseas", paid_back: "432000.00", owed: "0", carried: "0.00" },
      // a reversed settlement paid nobody
      { full_name: "Undone Traders", paid_back: "0", owed: "2000.0000", carried: "175000.00" },
    ]);
    expect(r.register).toEqual([
      { who: "Gain Exports", settled: "5000.00", rate: "85.800000", paid: "429000.00", book: "430000.00", gain: "1000.00" },
      { who: "Loss Overseas", settled: "5000.00", rate: "86.700000", paid: "433500.00", book: "432000.00", gain: "-1500.00" },
    ]);
    expect(r.totals).toEqual({ paid: "862500.00", book: "862000.00", gain: "-500.00" });
  });
});
