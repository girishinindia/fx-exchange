/**
 * The book currency and the dealing currency: chosen at set-up, changeable until the first
 * voucher, locked after it (migration 0027).
 *
 * What has to hold:
 *
 *   · first set-up can put the books in any two-decimal currency, and the cash and bank
 *     accounts follow it ("Cash — AED", "Bank — AED", one pocket for everything else);
 *   · the Administrator can change either currency while the company has no voucher, and
 *     only by typing the company code;
 *   · the moment a voucher exists the change is refused — by the routine and, separately, by
 *     the trigger on the company row, so no other path can do it either;
 *   · a company that never asks stays exactly as it was: books in INR;
 *   · entries posted in a non-INR company balance and land in that currency's accounts.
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
    actor: Number(id), code: "K_" + tag, legal_name: "Currency Test " + tag,
    admin_name: "Admin " + tag, admin_email: `admin-${tag}@test.invalid`, admin_password_hash: "h",
  });
  await tx`set local role ex_app`;
  await tx`select set_config('app.company_id', ${String(co.company_id)}, true),
                  set_config('app.user_id', ${String(co.admin_id)}, true)`;
  await call(tx, "fn_complete_profile", { full_name: "Admin " + tag });
  return { companyId: Number(co.company_id), code: "K_" + tag };
}

const state = async (tx: Tx) => {
  const [c] = await tx<{ book: string; deal: string; locked: boolean }[]>`
    select trim(base_currency_code) as book, trim(primary_currency_code) as deal, primary_currency_locked as locked from ex.company`;
  const cash = await tx<{ code: string; name: string }[]>`
    select code, name from ex.account where account_group = 'CASH_BANK' order by sort_order, code`;
  const cur = await tx<{ c: string; is_base: boolean }[]>`
    select trim(currency_code) as c, is_base from ex.company_currency where is_active order by currency_code`;
  return { ...c, cash: cash.map((a) => `${a.code}=${a.name}`), currencies: cur.map((x) => x.c + (x.is_base ? "*" : "")) };
};

describe.skipIf(!ADMIN)("book currency and dealing currency", () => {
  const sql = postgres(ADMIN ?? "", { prepare: false, max: 1, onnotice: () => {} });
  afterAll(() => sql.end());

  it("set-up without a book currency keeps the books in INR, as before", async () => {
    await rollback(sql, async (tx) => {
      await opened(tx, "A");
      await call(tx, "fn_complete_company_setup", { legal_name: "Currency Test A", primary_currency: "USD" });
      expect(await state(tx)).toEqual({
        book: "INR", deal: "USD", locked: true,
        cash: ["CASH-INR=Cash — INR", "BANK-INR=Bank — INR", "CASH-USD=Cash/Bank — USD"],
        currencies: ["INR*", "USD"],
      });
    });
  });

  it("set-up can put the books in AED; the placeholder rupee accounts go", async () => {
    await rollback(sql, async (tx) => {
      await opened(tx, "B");
      const r = await call(tx, "fn_complete_company_setup", { legal_name: "Currency Test B", primary_currency: "USD", base_currency: "AED" });
      expect(r.base_currency).toBe("AED");
      expect(await state(tx)).toEqual({
        book: "AED", deal: "USD", locked: true,
        cash: ["CASH-AED=Cash — AED", "BANK-AED=Bank — AED", "CASH-USD=Cash/Bank — USD"],
        currencies: ["AED*", "USD"],
      });
    });
  });

  it("set-up refuses the same currency twice, an unknown one, and a book currency without two decimals", async () => {
    await rollback(sql, async (tx) => {
      await opened(tx, "C");
      const setup = (p: Record<string, unknown>) => (t: Tx) => call(t, "fn_complete_company_setup", { legal_name: "Currency Test C", ...p });
      expect(await fails(tx, setup({ primary_currency: "AED", base_currency: "AED" }))).toMatch(/cannot be AED, which is the currency the books are kept in/);
      expect(await fails(tx, setup({ primary_currency: "USD", base_currency: "XXX" }))).toMatch(/XXX is not a currency this software knows/);
      expect(await fails(tx, setup({ primary_currency: "USD", base_currency: "JPY" }))).toMatch(/cannot be kept in JPY/);
      expect(await fails(tx, setup({ primary_currency: "USD", base_currency: "KWD" }))).toMatch(/cannot be kept in KWD/);
      // nothing stuck: the company is still not set up, and an ordinary set-up still works
      await call(tx, "fn_complete_company_setup", { legal_name: "Currency Test C", primary_currency: "JPY" });   // yen may be dealt in
      expect((await state(tx)).deal).toBe("JPY");
    });
  });

  it("the Administrator changes the dealing currency while the books are empty", async () => {
    await rollback(sql, async (tx) => {
      const { code } = await opened(tx, "D");
      await call(tx, "fn_complete_company_setup", { legal_name: "Currency Test D", primary_currency: "USD" });
      expect(await fails(tx, (t) => call(t, "fn_change_company_currencies", { dealing_currency: "AED", confirm_code: "WRONG" })))
        .toMatch(/Type the company code .* exactly to confirm/);
      expect((await state(tx)).deal).toBe("USD");

      const r = await call(tx, "fn_change_company_currencies", { dealing_currency: "AED", confirm_code: code.toLowerCase() });
      expect(r).toMatchObject({ changed: true, dealing_currency: "AED", was_dealing_currency: "USD", book_currency: "INR" });
      expect(await state(tx)).toEqual({
        book: "INR", deal: "AED", locked: true,
        cash: ["CASH-INR=Cash — INR", "BANK-INR=Bank — INR", "CASH-AED=Cash/Bank — AED", "CASH-USD=Cash/Bank — USD"],
        currencies: ["AED", "INR*", "USD"],         // the old dealing currency stays switched on
      });
    });
  });

  it("the Administrator changes the book currency, and can swap the two", async () => {
    await rollback(sql, async (tx) => {
      const { code } = await opened(tx, "E");
      await call(tx, "fn_complete_company_setup", { legal_name: "Currency Test E", primary_currency: "USD" });

      await call(tx, "fn_change_company_currencies", { book_currency: "GBP", confirm_code: code });
      expect(await state(tx)).toEqual({
        book: "GBP", deal: "USD", locked: true,
        cash: ["CASH-GBP=Cash — GBP", "BANK-GBP=Bank — GBP", "CASH-INR=Cash/Bank — INR", "CASH-USD=Cash/Bank — USD"],
        currencies: ["GBP*", "INR", "USD"],
      });

      // books in USD, dealing in GBP — each takes the other's place in one go
      await call(tx, "fn_change_company_currencies", { book_currency: "USD", dealing_currency: "GBP", confirm_code: code });
      const s = await state(tx);
      expect(s).toMatchObject({ book: "USD", deal: "GBP" });
      expect(s.cash).toEqual(["CASH-USD=Cash — USD", "BANK-USD=Bank — USD", "CASH-GBP=Cash/Bank — GBP", "CASH-INR=Cash/Bank — INR"]);
      expect(s.currencies).toEqual(["GBP", "INR", "USD*"]);

      expect(await fails(tx, (t) => call(t, "fn_change_company_currencies", { book_currency: "GBP", confirm_code: code })))
        .toMatch(/cannot be GBP, which is the currency the books are kept in/);
      expect(await fails(tx, (t) => call(t, "fn_change_company_currencies", { book_currency: "JPY", confirm_code: code })))
        .toMatch(/cannot be kept in JPY/);
    });
  });

  it("a Desk user cannot change them", async () => {
    await rollback(sql, async (tx) => {
      const { code } = await opened(tx, "F");
      await call(tx, "fn_complete_company_setup", { legal_name: "Currency Test F", primary_currency: "USD" });
      await tx`reset role`;
      const [{ id }] = await tx<{ id: string }[]>`
        insert into ex.app_user (company_id, full_name, email, password_hash, user_type, status)
        select id, 'Desk F', 'desk-f@test.invalid', 'h', 'USER', 'ACTIVE' from ex.company where code = ${code} returning id`;
      await tx`insert into ex.user_role (company_id, user_id, role_id)
               select r.company_id, ${id}, r.id from ex.role r join ex.company c on c.id = r.company_id where c.code = ${code} and r.code = 'USER'`;
      await tx`set local role ex_app`;
      await tx`select set_config('app.user_id', ${String(id)}, true)`;
      expect(await fails(tx, (t) => call(t, "fn_change_company_currencies", { dealing_currency: "AED", confirm_code: code })))
        .toMatch(/Permission denied: company.manage/);
    });
  });

  it("the first voucher locks both — in the routine and in the trigger", async () => {
    await rollback(sql, async (tx) => {
      const { code, companyId } = await opened(tx, "G");
      await call(tx, "fn_complete_company_setup", { legal_name: "Currency Test G", primary_currency: "USD", base_currency: "AED" });
      const [{ p }] = await tx<{ p: string }[]>`insert into ex.party (party_code, full_name, is_depositor) values ('P-G', 'Depositor G', true) returning id as p`;
      const dep = await call(tx, "fn_post_deposit", { depositor_id: Number(p), fx_amount: "1000", rate: "3.6725" });
      expect(String(dep.voucher_no)).toMatch(/DEP\/00001$/);

      // the deposit balanced in dirhams and landed in the dollar pocket
      const lines = await tx<{ code: string; dc: string; cur: string; fx: string; book: string }[]>`
        select a.code, l.dc, trim(l.currency_code) as cur, l.fx_amount::text as fx, l.inr_amount::text as book
          from ex.voucher_line l join ex.account a on a.id = l.account_id order by l.line_no`;
      expect(lines).toEqual([
        { code: "CASH-USD", dc: "D", cur: "USD", fx: "1000.0000", book: "3672.50" },
        { code: "DEP-PAY", dc: "C", cur: "USD", fx: "1000.0000", book: "3672.50" },
      ]);

      expect(await fails(tx, (t) => call(t, "fn_change_company_currencies", { dealing_currency: "EUR", confirm_code: code })))
        .toMatch(/cannot be changed once an entry has been posted/);
      expect(await fails(tx, (t) => call(t, "fn_change_company_currencies", { book_currency: "INR", confirm_code: code })))
        .toMatch(/cannot be changed once an entry has been posted/);

      // and no other path: a direct update, even from the owner of the table, even with the routine's flag
      await tx`reset role`;
      expect(await fails(tx, (t) => t`update ex.company set primary_currency_code = 'EUR' where id = ${companyId}`))
        .toMatch(/dealing currency cannot be changed once an entry has been posted/);
      expect(await fails(tx, async (t) => {
        await t`select set_config('ex.currency_change', 'on', true)`;
        await t`update ex.company set base_currency_code = 'INR' where id = ${companyId}`;
      })).toMatch(/book currency cannot be changed once an entry has been posted/);
    });
  });

  it("without the routine, the trigger refuses even an empty company", async () => {
    await rollback(sql, async (tx) => {
      const { companyId } = await opened(tx, "H");
      await call(tx, "fn_complete_company_setup", { legal_name: "Currency Test H", primary_currency: "USD" });
      await tx`reset role`;
      expect(await fails(tx, (t) => t`update ex.company set primary_currency_code = 'EUR' where id = ${companyId}`))
        .toMatch(/dealing currency is locked/);
      expect(await fails(tx, (t) => t`update ex.company set base_currency_code = 'AED' where id = ${companyId}`))
        .toMatch(/book currency is changed from Company Settings/);
      expect(await fails(tx, (t) => t`update ex.company set primary_currency_locked = false where id = ${companyId}`))
        .toMatch(/cannot be unlocked/);
    });
  });

  it("a sale and a receipt in a company with books in USD and dealing in EUR balance in dollars", async () => {
    await rollback(sql, async (tx) => {
      await opened(tx, "I");
      await call(tx, "fn_complete_company_setup", { legal_name: "Currency Test I", primary_currency: "EUR", base_currency: "USD" });
      await tx`insert into ex.company_currency (currency_code) values ('GBP')`;
      const [{ d }] = await tx<{ d: string }[]>`insert into ex.party (party_code, full_name, is_depositor) values ('D-I', 'Depositor I', true) returning id as d`;
      const [{ c }] = await tx<{ c: string }[]>`insert into ex.party (party_code, full_name, is_client) values ('C-I', 'Client I', true) returning id as c`;
      await call(tx, "fn_post_deposit", { depositor_id: Number(d), fx_amount: "10000", rate: "1.08" });           // 10,000 EUR at 1.08 USD
      const deal = await call(tx, "fn_post_deal", { client_id: Number(c), fx_currency: "GBP", fx_amount: "1000", fx_to_inr_rate: "1.30", src_currency: "EUR", src_amount: "1180" });
      expect(String(deal.voucher_no)).toMatch(/DEAL\/00001$/);
      await call(tx, "fn_post_receipt", { client_id: Number(c), inr_amount: "1300", account_code: "BANK-USD" });

      const [t] = await tx<{ dr: string; cr: string }[]>`
        select sum(inr_amount) filter (where dc = 'D')::text as dr, sum(inr_amount) filter (where dc = 'C')::text as cr from ex.voucher_line`;
      expect(t.dr).toBe(t.cr);
      const bal = await tx<{ code: string; b: string }[]>`
        select a.code, sum(case when l.dc = 'D' then l.inr_amount else -l.inr_amount end)::text as b
          from ex.voucher_line l join ex.account a on a.id = l.account_id
         where a.code in ('BANK-USD', 'CLIENT-REC', 'FX-MARGIN') group by a.code order by a.code`;
      expect(bal).toEqual([
        { code: "BANK-USD", b: "1300.00" },       // the receipt went into the dollar bank account
        { code: "CLIENT-REC", b: "0.00" },        // billed 1,300.00, paid 1,300.00
        { code: "FX-MARGIN", b: "-25.60" },       // 1,300.00 − 1,180 EUR × 1.08
      ]);
    });
  });
});
