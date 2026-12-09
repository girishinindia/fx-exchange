/**
 * The books read the way an accountant reads them (migration 0028).
 *
 * What has to hold:
 *
 *   · currency entered as the company's opening balance can be sold — it is the company's own
 *     stock, costed at what it is carried at, and selling all of it leaves nothing behind;
 *   · own stock goes first (it is the oldest) unless the desk asks for depositors' lots first;
 *   · a depositor's lot is costed at what it is carried at after a year-end revaluation, so the
 *     drawer never keeps rupees with no units;
 *   · with the books in dollars, a rupee amount at "101.20 rupees per dollar" is worth exactly
 *     amount ÷ 101.20 and is not refused;
 *   · an accountant can add a capital account, a loan and another asset, and open with them.
 *
 *   DATABASE_ADMIN_URL — admin connection. Skipped when not set.
 */
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

const ADMIN = process.env.DATABASE_ADMIN_URL;
class Rollback extends Error {}
type Tx = postgres.TransactionSql;

const call = async (tx: Tx, fn: string, p: Record<string, unknown>) => {
  try {
    const [r] = await tx<{ v: Record<string, unknown> }[]>`select ex.${tx(fn)}(${tx.json(p as never)}) as v`;
    return r.v;
  } catch (e) { const x = e as Error & { where?: string }; x.message = `${fn}: ${x.message} | where: ${x.where ?? "-"}`; throw x; }
};

const fails = async (tx: Tx, run: (t: Tx) => Promise<unknown>) => {
  try { await tx.savepoint((sp) => run(sp as Tx)); return "ALLOWED"; }
  catch (e) { return String((e as Error).message); }
};

const rollback = async (sql: postgres.Sql, body: (tx: Tx) => Promise<void>) => {
  try {
    await sql.begin(async (tx) => { await body(tx); throw new Rollback(); });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
};

/** A company as the console opens it (books INR, dealing USD, not set up), with its Administrator in context. */
async function opened(tx: Tx, tag: string) {
  await tx`reset role`;
  await tx`set local role ex_security`;
  const [{ id }] = await tx<{ id: string }[]>`
    insert into ex.platform_user (full_name, email, password_hash, must_change_password)
    values (${"Super " + tag}, ${tag + "-" + Date.now() + "@geniusitens.test"}, 'h', false) returning id`;
  await tx`set local role ex_platform`;
  const co = await call(tx, "fn_platform_create_company", {
    actor: Number(id), code: "A_" + tag, legal_name: "Accountant Test " + tag,
    admin_name: "Admin " + tag, admin_email: `admin-${tag}@test.invalid`, admin_password_hash: "h",
  });
  await tx`set local role ex_app`;
  await tx`select set_config('app.company_id', ${String(co.company_id)}, true),
                  set_config('app.user_id', ${String(co.admin_id)}, true)`;
  await call(tx, "fn_complete_profile", { full_name: "Admin " + tag });
  return { companyId: Number(co.company_id), code: "A_" + tag };
}


const setup = async (tx: Tx, tag: string, book = "INR", deal = "USD") => {
  const co = await opened(tx, tag);
  await call(tx, "fn_complete_company_setup", { legal_name: "Accountant Test " + tag, primary_currency: deal, base_currency: book });
  return co;
};
const party = async (tx: Tx, code: string, kind: "depositor" | "client") => {
  const [{ id }] = await tx<{ id: string }[]>`
    insert into ex.party (party_code, full_name, is_depositor, is_client) values (${code}, ${"Party " + code}, ${kind === "depositor"}, ${kind === "client"}) returning id`;
  return Number(id);
};
/** An opening the way the Opening page posts it: one debit per line, the capital account for the rest. */
const opening = async (tx: Tx, date: string, lines: { account: string; cur: string; fx: string; rate: string; inr: string }[], capital: string) =>
  call(tx, "fn_post_voucher", { type: "OPENING", date, narration: "Opening balance", lines: [
    ...lines.map((l) => ({ account_code: l.account, currency: l.cur, fx_amount: l.fx, rate: l.rate, inr_amount: l.inr, dc: "D" })),
    { account_code: "OB-EQUITY", currency: lines[0].cur === "INR" || lines.some((l) => l.rate === "1") ? lines.find((l) => l.rate === "1")!.cur : lines[0].cur, fx_amount: capital, rate: "1", inr_amount: capital, dc: "C" },
  ] });
const drawer = async (tx: Tx, code: string) => {
  const [r] = await tx<{ fx: string; inr: string }[]>`
    select coalesce(sum(case l.dc when 'D' then l.fx_amount else -l.fx_amount end), 0)::text as fx,
           coalesce(sum(case l.dc when 'D' then l.inr_amount else -l.inr_amount end), 0)::text as inr
      from ex.voucher_line l join ex.account a on a.id = l.account_id where a.code = ${code}`;
  return { fx: Number(r.fx), inr: Number(r.inr) };
};
const own = async (tx: Tx, cur: string) => {
  const [r] = await tx<{ fx: string; inr: string }[]>`select fx::text, inr::text from ex.v_own_stock where currency_code = ${cur}`;
  return r ? { fx: Number(r.fx), inr: Number(r.inr) } : { fx: 0, inr: 0 };
};
const balanced = async (tx: Tx) => {
  const [r] = await tx<{ d: string }[]>`select coalesce(sum(case dc when 'D' then inr_amount else -inr_amount end), 0)::text as d from ex.voucher_line`;
  return Number(r.d);
};

describe.skipIf(!ADMIN)("the books as an accountant reads them (0028)", () => {
  const sql = postgres(ADMIN ?? "", { prepare: false, max: 1, onnotice: () => {} });
  afterAll(async () => { await sql.end(); });

  it("sells currency that came in as the opening balance, and leaves nothing behind", async () => {
    await rollback(sql, async (tx) => {
      await setup(tx, "S1");
      await tx`insert into ex.company_currency (currency_code) values ('AED')`;
      const c = await party(tx, "C-1", "client");
      // the client's own entries of 4 Dec: rupees, dollars and dirhams in hand, nothing else
      await opening(tx, "2026-07-19", [
        { account: "CASH-INR", cur: "INR", fx: "1000000", rate: "1", inr: "1000000" },
        { account: "CASH-USD", cur: "USD", fx: "20000", rate: "101.20", inr: "2024000" },
        { account: "CASH-AED", cur: "AED", fx: "20000", rate: "27.63", inr: "552600" },
      ], "3576600");
      expect(await own(tx, "AED")).toEqual({ fx: 20000, inr: 552600 });
      expect(await own(tx, "USD")).toEqual({ fx: 20000, inr: 2024000 });

      // 5,000 dirhams at 28.00, out of the company's own dirhams
      const d1 = await call(tx, "fn_post_deal", { client_id: c, date: "2026-07-20", fx_currency: "AED", fx_amount: "5000", fx_to_inr_rate: "28" });
      expect([d1.src_currency, d1.billed_inr, d1.src_cost_inr, d1.margin_inr]).toEqual(["AED", "140000.00", "138150.00", "1850.00"]);
      const f = await tx<{ dep: string | null; fx: string; cost: string }[]>`select deposit_id::text as dep, fx_allocated::text as fx, cost_inr::text as cost from ex.deal_funding`;
      expect(f).toEqual([{ dep: null, fx: "5000.0000", cost: "138150.00" }]);
      // still in the drawer until it is handed over; then 15,000 are left, all the company's own
      await call(tx, "fn_post_payout", { client_id: c, date: "2026-07-20", currency: "AED", fx_amount: "5000" });
      expect(await drawer(tx, "CASH-AED")).toEqual({ fx: 15000, inr: 414450 });
      expect(await own(tx, "AED")).toEqual({ fx: 15000, inr: 414450 });

      // euros the desk does not hold, paid for with its own dollars
      await tx`insert into ex.company_currency (currency_code) values ('EUR')`;
      const d2 = await call(tx, "fn_post_deal", { client_id: c, date: "2026-07-21", fx_currency: "EUR", fx_amount: "1000", fx_to_inr_rate: "110", src_amount: "1080" });
      expect([d2.src_currency, d2.src_cost_inr, d2.margin_inr]).toEqual(["USD", "109296.00", "704.00"]);   // 1,080 × 101.20
      expect(await own(tx, "USD")).toEqual({ fx: 18920, inr: 1914704 });

      // more than the company owns is refused, and says what there is
      expect(await fails(tx, (sp) => call(sp, "fn_post_deal", { client_id: c, date: "2026-07-22", fx_currency: "AED", fx_amount: "15001", fx_to_inr_rate: "28" })))
        .toMatch(/was allocated|stock/);

      // the rest of the dirhams: the drawer ends at nothing — no units, no rupees
      await call(tx, "fn_post_deal", { client_id: c, date: "2026-07-22", fx_currency: "AED", fx_amount: "15000", fx_to_inr_rate: "27.50" });
      await call(tx, "fn_post_payout", { client_id: c, date: "2026-07-22", currency: "AED", fx_amount: "15000" });
      expect(await drawer(tx, "CASH-AED")).toEqual({ fx: 0, inr: 0 });
      expect(await own(tx, "AED")).toEqual({ fx: 0, inr: 0 });
      expect(await balanced(tx)).toBe(0);
    });
  });

  it("takes the company's own stock first, or the depositors' lots first when asked", async () => {
    await rollback(sql, async (tx) => {
      await setup(tx, "S2");
      await tx`insert into ex.company_currency (currency_code) values ('EUR')`;
      const d = await party(tx, "D-2", "depositor"); const c = await party(tx, "C-2", "client");
      await opening(tx, "2026-07-01", [
        { account: "CASH-INR", cur: "INR", fx: "100000", rate: "1", inr: "100000" },
        { account: "CASH-USD", cur: "USD", fx: "1000", rate: "90", inr: "90000" },
      ], "190000");
      await call(tx, "fn_post_deposit", { depositor_id: d, date: "2026-07-02", fx_amount: "5000", rate: "86" });
      expect(await own(tx, "USD")).toEqual({ fx: 1000, inr: 90000 });          // the lot is the depositor's, not the company's

      const slices = async (deal: Record<string, unknown>) => (await tx<{ dep: boolean; fx: string; cost: string }[]>`
        select deposit_id is not null as dep, fx_allocated::text as fx, cost_inr::text as cost from ex.deal_funding where deal_id = ${Number(deal.id)} order by id`)
        .map((s) => `${s.dep ? "lot" : "own"} ${Number(s.fx)} ${Number(s.cost)}`);

      // 1,500 dollars' worth: the company's 1,000 at 90 first, then 500 of the lot at 86
      const a = await call(tx, "fn_post_deal", { client_id: c, date: "2026-07-03", fx_currency: "EUR", fx_amount: "1300", fx_to_inr_rate: "100", src_amount: "1500" });
      expect(await slices(a)).toEqual(["own 1000 90000", "lot 500 43000"]);
      expect(a.src_cost_inr).toBe("133000.00");
      expect(await own(tx, "USD")).toEqual({ fx: 0, inr: 0 });

      // a second company-owned parcel; this time the desk asks for the depositor's lot first
      await call(tx, "fn_post_voucher", { type: "JOURNAL", date: "2026-07-04", narration: "Dollars brought in by the owner", lines: [
        { account_code: "CASH-USD", currency: "USD", fx_amount: "200", rate: "91", inr_amount: "18200", dc: "D" },
        { account_code: "OB-EQUITY", currency: "INR", fx_amount: "18200", rate: "1", inr_amount: "18200", dc: "C" }] });
      const b = await call(tx, "fn_post_deal", { client_id: c, date: "2026-07-05", fx_currency: "EUR", fx_amount: "4000", fx_to_inr_rate: "100", src_amount: "4600", own_first: false });
      expect(await slices(b)).toEqual(["own 100 9100", "lot 4500 387000"]);
      expect(await own(tx, "USD")).toEqual({ fx: 100, inr: 9100 });
      // and the desk may name the slices itself
      const cdeal = await call(tx, "fn_post_deal", { client_id: c, date: "2026-07-06", fx_currency: "EUR", fx_amount: "80", fx_to_inr_rate: "100", src_amount: "100",
        funding: [{ own: true, fx_allocated: "100" }] });
      expect(await slices(cdeal)).toEqual(["own 100 9100"]);
      expect(await drawer(tx, "CASH-USD")).toEqual({ fx: 0, inr: 0 });
      expect(await balanced(tx)).toBe(0);
    });
  });

  it("costs a lot at what it is carried at after the year-end revaluation", async () => {
    await rollback(sql, async (tx) => {
      await setup(tx, "S3");
      await tx`insert into ex.company_currency (currency_code) values ('EUR')`;
      const d = await party(tx, "D-3", "depositor"); const c = await party(tx, "C-3", "client");
      await call(tx, "fn_post_deposit", { depositor_id: d, date: "2026-10-02", fx_amount: "10000", rate: "86" });
      await call(tx, "fn_revalue_currency", { date: "2027-03-31", rates: [{ currency: "USD", rate: "87.50" }] });
      expect(await drawer(tx, "CASH-USD")).toEqual({ fx: 10000, inr: 875000 });
      const [s] = await tx<{ r: string }[]>`select carry_rate::text as r from ex.v_deposit_status`;
      expect(Number(s.r)).toBe(87.5);
      expect(await own(tx, "USD")).toEqual({ fx: 0, inr: 0 });                  // nothing here is the company's own

      // next year the whole lot is sold: it leaves at 87.50, and the drawer ends at nothing
      const deal = await call(tx, "fn_post_deal", { client_id: c, date: "2027-04-02", fx_currency: "EUR", fx_amount: "9000", fx_to_inr_rate: "98", src_amount: "10000" });
      expect([deal.src_cost_inr, deal.margin_inr]).toEqual(["875000.00", "7000.00"]);
      expect(await drawer(tx, "CASH-USD")).toEqual({ fx: 0, inr: 0 });
      expect(await balanced(tx)).toBe(0);
    });
  });

  it("values rupees exactly when the books are kept in dollars", async () => {
    await rollback(sql, async (tx) => {
      await setup(tx, "S4", "USD", "INR");
      await tx`update ex.company_currency set quote_inverse = true where currency_code = 'INR'`;
      const [q] = await tx<{ q: boolean }[]>`select quote_inverse as q from ex.company_currency where currency_code = 'INR'`;
      expect(q.q).toBe(true);
      // ₹10,00,000 at 101.20 rupees to the dollar: the screens send the rate as dollars per rupee, to 12 places
      const rate = (1 / 101.2).toFixed(12);
      await call(tx, "fn_post_voucher", { type: "OPENING", date: "2026-07-19", narration: "Opening balance", lines: [
        { account_code: "CASH-USD", currency: "USD", fx_amount: "20000", rate: "1", inr_amount: "20000", dc: "D" },
        { account_code: "CASH-INR", currency: "INR", fx_amount: "1000000", rate, inr_amount: "9881.42", dc: "D" },
        { account_code: "OB-EQUITY", currency: "USD", fx_amount: "29881.42", rate: "1", inr_amount: "29881.42", dc: "C" }] });
      expect(await drawer(tx, "CASH-INR")).toEqual({ fx: 1000000, inr: 9881.42 });
      // a deposit of rupees at the same quote is worth the same, to the cent
      const d = await party(tx, "D-4", "depositor");
      const dep = await call(tx, "fn_post_deposit", { depositor_id: d, date: "2026-07-20", fx_amount: "1000000", rate });
      expect(dep.inr_amount).toBe("9881.42");
      // paying the depositor back in full at 100.00 rupees to the dollar: nothing is left on their account
      await call(tx, "fn_post_settlement", { depositor_id: d, date: "2026-07-21", fx_amount: "1000000", rate: (1 / 100).toFixed(12), account_code: "CASH-USD" });
      const [due] = await tx<{ n: string }[]>`select count(*)::text as n from ex.v_depositor_due`;
      expect(due.n).toBe("0");
      const [res] = await tx<{ inr: string }[]>`
        select coalesce(sum(case l.dc when 'D' then l.inr_amount else -l.inr_amount end), 0)::text as inr
          from ex.voucher_line l join ex.account a on a.id = l.account_id where a.code = 'DEP-PAY'`;
      expect(Number(res.inr)).toBe(0);
      expect(await balanced(tx)).toBe(0);
    });
  });

  it("lets an accountant open with capital, a loan and another asset", async () => {
    await rollback(sql, async (tx) => {
      await setup(tx, "S5");
      const [cap] = await tx<{ name: string }[]>`select name from ex.account where code = 'OB-EQUITY'`;
      expect(cap.name).toBe("Capital Account");
      await tx`insert into ex.account (code, name, account_type, account_group) values
        ('FURNITURE', 'Furniture', 'ASSET', 'OTHER_ASSET'), ('LOAN-HDFC', 'HDFC loan', 'LIABILITY', 'OTHER_LIABILITY'), ('CAP-PARTNER', 'Partner capital', 'EQUITY', 'EQUITY')`;
      expect(await fails(tx, (sp) => sp`insert into ex.account (code, name, account_type, account_group) values ('X', 'X', 'ASSET', 'NONSENSE')`)).toMatch(/account_group/);
      await call(tx, "fn_post_voucher", { type: "OPENING", date: "2026-07-19", narration: "Opening balance", lines: [
        { account_code: "CASH-INR", currency: "INR", fx_amount: "400000", rate: "1", inr_amount: "400000", dc: "D" },
        { account_code: "BANK-INR", currency: "INR", fx_amount: "600000", rate: "1", inr_amount: "600000", dc: "D" },
        { account_code: "FURNITURE", currency: "INR", fx_amount: "150000", rate: "1", inr_amount: "150000", dc: "D" },
        { account_code: "LOAN-HDFC", currency: "INR", fx_amount: "500000", rate: "1", inr_amount: "500000", dc: "C" },
        { account_code: "CAP-PARTNER", currency: "INR", fx_amount: "250000", rate: "1", inr_amount: "250000", dc: "C" },
        { account_code: "OB-EQUITY", currency: "INR", fx_amount: "400000", rate: "1", inr_amount: "400000", dc: "C" }] });
      const tb = await tx<{ t: string; d: string }[]>`
        select a.account_type as t, sum(case l.dc when 'D' then l.inr_amount else -l.inr_amount end)::text as d
          from ex.voucher_line l join ex.account a on a.id = l.account_id group by 1 order by 1`;
      expect(tb).toEqual([{ t: "ASSET", d: "1150000.00" }, { t: "EQUITY", d: "-650000.00" }, { t: "LIABILITY", d: "-500000.00" }]);
    });
  });
});
