/**
 * Migration 0032, written after Think North's live test (15 Dec 2026).
 *
 * What has to hold:
 *
 *   · an exchange with Cash or Bank on both sides is also written through the party's ledger —
 *     "gave us" and "took", in each currency — and the party's balance and book value do not move;
 *   · a side left "Later" keeps its one line on the party's account, and the side that changes
 *     hands now is still shown in the ledger;
 *   · with the book currency on neither side and no rate typed, what we received is taken into
 *     the books at the cost of what we gave: no profit on the entry, the profit comes when it is sold;
 *   · with a rate typed, the figures are what they always were;
 *   · a side left "Later" with nothing to value it by still asks for the rate;
 *   · the entry reverses cleanly;
 *   · the rate a currency was typed the right way round gives the right book value (the case that
 *     started this: 100,000 INR at "1 USD = 98.23 INR" is 1,018.02 USD, not 9,823,000).
 *
 *   DATABASE_ADMIN_URL — admin connection. Skipped when not set.
 */
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

const ADMIN = process.env.DATABASE_ADMIN_URL;
class Rollback extends Error {}
type Tx = postgres.TransactionSql;
type J = Record<string, unknown>;

const call = async (tx: Tx, fn: string, p: J) => {
  const [r] = await tx<{ v: J }[]>`select ex.${tx(fn)}(${tx.json(p as never)}) as v`;
  return r.v;
};
const fails = async (tx: Tx, run: (t: Tx) => Promise<unknown>) => {
  try { await tx.savepoint((sp) => run(sp as Tx)); return "ALLOWED"; }
  catch (e) { return String((e as Error).message); }
};
const rollback = async (sql: postgres.Sql, body: (tx: Tx) => Promise<void>) => {
  try { await sql.begin(async (tx) => { await body(tx); throw new Rollback(); }); }
  catch (e) { if (!(e instanceof Rollback)) throw e; }
};

/** Books in USD; INR, AED and CNY switched on; one party, Tk. */
async function desk(tx: Tx, tag: string) {
  await tx`reset role`;
  await tx`set local role ex_security`;
  const [{ id }] = await tx<{ id: string }[]>`
    insert into ex.platform_user (full_name, email, password_hash, must_change_password)
    values (${"Super " + tag}, ${tag + "-" + Date.now() + "@geniusitens.test"}, 'h', false) returning id`;
  await tx`set local role ex_platform`;
  const co = await call(tx, "fn_platform_create_company", {
    actor: Number(id), code: "X_" + tag, legal_name: "Deal Rate " + tag,
    admin_name: "Admin " + tag, admin_email: `admin-x-${tag}@test.invalid`, admin_password_hash: "h",
  });
  await tx`set local role ex_app`;
  await tx`select set_config('app.company_id', ${String(co.company_id)}, true), set_config('app.user_id', ${String(co.admin_id)}, true)`;
  await call(tx, "fn_complete_profile", { full_name: "Admin " + tag });
  await call(tx, "fn_complete_company_setup", { legal_name: "Deal Rate " + tag, primary_currency: "INR", base_currency: "USD" });
  await tx`insert into ex.company_currency (currency_code) values ('AED'), ('CNY')`;
  const [p] = await tx<{ id: string }[]>`insert into ex.party (party_code, full_name, is_depositor, is_client) values ('TK', 'Tk', true, true) returning id`;
  return Number(p.id);
}

const lines = (tx: Tx, voucherId: unknown) => tx<{ acc: string; pty: boolean; cur: string; fx: string; val: string; dc: string; remarks: string }[]>`
  select a.code as acc, (l.party_id is not null) as pty, trim(l.currency_code) as cur, l.fx_amount::float8::text as fx,
         l.inr_amount::text as val, l.dc, l.remarks
    from ex.voucher_line l join ex.account a on a.id = l.account_id where l.voucher_id = ${Number(voucherId)} order by l.line_no`;
const balances = async (tx: Tx, party: number) => (await tx<{ c: string; fx: string; v: string }[]>`
  select trim(currency_code) as c, fx::float8::text as fx, book_value::text as v from ex.v_party_currency_balance where party_id = ${party} and (fx <> 0 or book_value <> 0) order by 1`)
  .map((r) => `${r.c} ${r.fx} ${r.v}`);

describe.skipIf(!ADMIN)("0032 — exchange through the party's ledger, one deal rate", () => {
  const sql = postgres(ADMIN ?? "", { prepare: false, max: 1, onnotice: () => {} });
  afterAll(() => sql.end());

  it("a rate typed as rupees per dollar gives the dollar value — not a hundred times too much", async () => {
    await rollback(sql, async (tx) => {
      const tk = await desk(tx, "A");
      const r = await call(tx, "fn_post_trade", { party_id: tk, in: { currency: "INR", amount: 100000, via: "CASH", per_base: 98.23 }, out: { currency: "INR", amount: 100000, via: "ACCOUNT" } });
      expect(r.in_value).toBe("1018.02");
      // the same figure typed the other way round is the mistake the screens now question
      const wrong = await call(tx, "fn_trade_calc", { party_id: tk, in: { currency: "AED", amount: 100, via: "CASH", rate: 3.67 }, out: { currency: "AED", amount: 100, via: "ACCOUNT" } });
      expect((wrong.in as J).value).toBe(367);
      expect(wrong.in_carried_rate).toBeNull();   // nothing to compare the first rate with
    });
  });

  it("cash for cash, no rate typed: valued at cost, written through the party's ledger, no balance moves", async () => {
    await rollback(sql, async (tx) => {
      const tk = await desk(tx, "B");
      await call(tx, "fn_post_trade", { party_id: tk, in: { currency: "INR", amount: 100000, via: "CASH", per_base: 100 }, out: { currency: "INR", amount: 100000, via: "ACCOUNT" } });
      const before = await balances(tx, tk);
      const leg = { in: { currency: "CNY", amount: 1000, via: "BANK" }, out: { currency: "INR", amount: 15300, via: "CASH" } };
      const c = await call(tx, "fn_trade_calc", { party_id: tk, ...leg });
      expect(c.valued_at_cost).toBe(true);
      expect(c.profit).toBe(0);
      const r = await call(tx, "fn_post_trade", { party_id: tk, ...leg });
      expect([r.kind, r.in_value, r.out_value, String(r.profit)]).toEqual(["EXCHANGE", "153.00", "153.00", "0"]);
      expect((await lines(tx, r.id)).map((l) => `${l.acc}${l.pty ? "*" : ""} ${l.cur} ${l.fx} ${l.val} ${l.dc} ${l.remarks}`)).toEqual([
        "BANK-CNY CNY 1000 153.00 D Received",
        "PARTY-AC* CNY 1000 153.00 C Gave us CNY (Bank)",
        "PARTY-AC* CNY 1000 153.00 D Exchanged for INR",
        "PARTY-AC* INR 15300 153.00 C Exchanged from CNY",
        "PARTY-AC* INR 15300 153.00 D Took INR (Cash)",
        "CASH-INR INR 15300 153.00 C Given",
      ]);
      expect(await balances(tx, tk)).toEqual(before);
      const led = await tx<{ c: string; d: string | null; k: string | null; b: string; t: string }[]>`
        select trim(currency_code) as c, debit_fx::float8::text as d, credit_fx::float8::text as k, balance_fx::float8::text as b, line_remarks as t
          from ex.v_party_currency_ledger where party_id = ${tk} and voucher_id = ${Number(r.id)} order by currency_code, line_no`;
      expect(led.map((l) => `${l.c} ${l.d ?? "-"} ${l.k ?? "-"} ${l.b} ${l.t}`)).toEqual([
        "CNY - 1000 -1000 Gave us CNY (Bank)", "CNY 1000 - 0 Exchanged for INR",
        "INR - 15300 -115300 Exchanged from CNY", "INR 15300 - -100000 Took INR (Cash)",
      ]);
      // the profit comes when the CNY is sold: 1,000 CNY carried at 153, sold for 160 USD
      const sold = await call(tx, "fn_post_trade", { party_id: tk, in: { currency: "USD", amount: 160, via: "CASH" }, out: { currency: "CNY", amount: 1000, via: "BANK" } });
      expect(String(sold.profit)).toBe("7");
      // and the exchange reverses cleanly once the later entry is out of the way
      await tx`select ex.fn_reverse_voucher(${Number(sold.id)}, 'test')`;
      await tx`select ex.fn_reverse_voucher(${Number(r.id)}, 'test')`;
      expect(await balances(tx, tk)).toEqual(before);
      const [{ d }] = await tx<{ d: string }[]>`select coalesce(sum(case dc when 'D' then inr_amount else -inr_amount end), 0)::text as d from ex.voucher_line`;
      expect(Number(d)).toBe(0);
    });
  });

  it("with rates typed the figures are what they always were; the party lines are still written", async () => {
    await rollback(sql, async (tx) => {
      const tk = await desk(tx, "C");
      await call(tx, "fn_post_trade", { party_id: tk, in: { currency: "INR", amount: 100000, via: "CASH", per_base: 100 }, out: { currency: "INR", amount: 100000, via: "ACCOUNT" } });
      const r = await call(tx, "fn_post_trade", { party_id: tk, in: { currency: "CNY", amount: 1000, via: "BANK", per_base: 6.83 }, out: { currency: "INR", amount: 15300, via: "CASH", per_base: 102 } });
      expect([r.in_value, r.out_value, String(r.profit)]).toEqual(["146.41", "153.00", "-6.59"]);
      const l = await lines(tx, r.id);
      expect(l.filter((x) => x.pty).map((x) => `${x.cur} ${x.val} ${x.dc}`)).toEqual(["CNY 146.41 C", "CNY 146.41 D", "INR 153.00 C", "INR 153.00 D"]);
      expect(l.at(-1)?.acc).toBe("FX-LOSS");
    });
  });

  it("a side left Later keeps its own line; with nothing to value it by, the rate is still asked", async () => {
    await rollback(sql, async (tx) => {
      const tk = await desk(tx, "D");
      // purchase: CNY into the bank now, dollars owed
      const r = await call(tx, "fn_post_trade", { party_id: tk, in: { currency: "CNY", amount: 7210, via: "BANK", per_base: 7.21 }, out: { currency: "USD", amount: 1000, via: "ACCOUNT" } });
      expect(r.kind).toBe("PURCHASE");
      expect((await lines(tx, r.id)).map((l) => `${l.acc}${l.pty ? "*" : ""} ${l.cur} ${l.dc}`)).toEqual(["BANK-CNY CNY D", "PARTY-AC* CNY C", "PARTY-AC* CNY D", "PARTY-AC* USD C"]);
      expect(await balances(tx, tk)).toEqual(["USD -1000 -1000.00"]);
      expect(await fails(tx, (t) => call(t, "fn_trade_calc", { party_id: tk, in: { currency: "AED", amount: 100, via: "CASH" }, out: { currency: "CNY", amount: 200, via: "ACCOUNT" } }))).toMatch(/Enter the rate for AED/);
      // what the currency is carried at is reported for the screens to compare a typed rate with
      const c = await call(tx, "fn_trade_calc", { party_id: tk, in: { currency: "CNY", amount: 100, via: "BANK", rate: 7.21 }, out: { currency: "USD", amount: 721, via: "ACCOUNT" } });
      expect(Number(c.in_carried_rate)).toBeCloseTo(1000 / 7210, 9);
    });
  });
});
