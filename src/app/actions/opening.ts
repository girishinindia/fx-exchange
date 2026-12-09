"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrors, optText, runAction, type ActionState } from "@/lib/action";
import { getCompanyInfo } from "@/lib/company";
import { bk } from "@/lib/book";
import { withTenant } from "@/lib/db";
import { has0028 } from "@/lib/schema";
import { D, formatQty, quoteToRate, quoteValue, RATE_DP } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import type { LineInput } from "@/lib/ledger";
import { tenantOf } from "@/lib/session";
import { postVoucher } from "@/server/services/ledger";
import { openingBalanceSheet } from "@/server/services/opening-sheet";

/**
 * The company's opening balance, as an accountant brings it from the old books.
 *
 * Debit side: cash, bank, each foreign currency in hand (with the rate it was acquired at, which
 * becomes its cost when it is sold) and any other asset. Credit side: loans, other payables and
 * capital accounts. The Capital Account (OB-EQUITY) balances the voucher; when the accountant
 * types the capital from the old books, the whole opening must come to exactly that figure or
 * nothing is posted. It posts the same OPENING voucher the full form would. A company that
 * started with money owed to it or by it uses the full voucher form, which is linked from the
 * same screen; that is a job for whoever keeps the books, not for the first morning.
 */
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date");
const NUM = /^\d{1,15}(\.\d{1,12})?$/;
const Row = z.object({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  amount: z.string().trim().default(""),
  rate: z.string().trim().default(""),
});
const Opening = z.object({
  date: DATE,
  narration: optText(300),
  rows: z.array(Row),
  /** the Capital Account as in the old books; blank = the balancing figure */
  capital: z.string().trim().default(""),
});

export async function postSimpleOpeningAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  let target = "";
  const res = await runAction(async () => {
    const s = await requirePermission("company.manage");
    const company = await getCompanyInfo(s);

    // rows arrive as row.N.currency / row.N.amount / row.N.rate
    const idx = new Set<string>();
    for (const k of fd.keys()) { const m = /^row\.(\d+)\./.exec(k); if (m) idx.add(m[1]); }
    const rows = [...idx].map((i) => ({
      currency: String(fd.get(`row.${i}.currency`) ?? ""),
      amount: String(fd.get(`row.${i}.amount`) ?? ""),
      rate: String(fd.get(`row.${i}.rate`) ?? ""),
    }));
    const v = Opening.safeParse({ date: fd.get("date"), narration: fd.get("narration"), rows, capital: String(fd.get("capital") ?? "") });
    if (!v.success) return { fieldErrors: fieldErrors(v.error), error: v.error.issues[0]?.message };

    // book-currency accounts an opening may be put on, and which side each is on
    const { accounts, inverse } = await withTenant(await tenantOf(s), async (tx) => ({
      accounts: await tx<{ code: string; name: string; grp: string }[]>`
        select code, name, account_group as grp from ex.account
         where is_active and code <> 'OB-EQUITY'
           and ((account_group = 'CASH_BANK' and trim(currency_code) = ${company.baseCurrency})
                or account_group in ('OTHER_ASSET', 'OTHER_LIABILITY', 'EQUITY'))`,
      inverse: new Set((await has0028(tx))
        ? (await tx<{ c: string }[]>`select trim(currency_code) as c from ex.company_currency where quote_inverse`).map((r) => r.c)
        : []),
    }));
    const byCode = new Map(accounts.map((a) => [a.code, a]));

    const lines: LineInput[] = [];
    let dr = D(0), cr = D(0);
    // cash, bank, other assets (Dr) · loans, other payables, capital accounts (Cr)
    for (const [k, raw] of fd.entries()) {
      const m = /^acct\.(.+)\.amount$/.exec(k);
      if (!m || typeof raw !== "string" || !raw.trim()) continue;
      const a = byCode.get(m[1]);
      if (!a) return { error: `${m[1]} is not an account an opening can be put on.` };
      if (!NUM.test(raw.trim())) return { error: `${a.name}: enter an amount, without commas or a minus sign.` };
      const amount = D(raw.trim()).toDecimalPlaces(2);
      if (amount.isZero()) continue;
      const side = a.grp === "CASH_BANK" || a.grp === "OTHER_ASSET" ? "D" : "C";
      lines.push({ accountCode: a.code, currency: company.baseCurrency, fxAmount: amount.toFixed(4), rate: "1", inrAmount: amount.toFixed(2), dc: side });
      if (side === "D") dr = dr.plus(amount); else cr = cr.plus(amount);
    }
    // each foreign currency in hand, at the rate it was acquired at
    for (const r of v.data.rows) {
      if (!r.amount || D(r.amount).isZero()) continue;
      if (r.currency === company.baseCurrency) return { error: `${r.currency} is the book currency — put it on Cash or Bank.` };
      if (!NUM.test(r.amount)) return { error: `${r.currency}: enter the units in hand, without commas or a minus sign.` };
      const inv = inverse.has(r.currency);
      const how = inv ? `${r.currency} per 1 ${company.baseCurrency}` : `${company.baseCurrency} per 1 ${r.currency}`;
      if (!r.rate || !NUM.test(r.rate) || D(r.rate).isZero()) {
        return { error: `${r.currency}: enter the rate it was acquired at — ${how}. That rate becomes its cost when it is sold.` };
      }
      const amount = D(r.amount);
      const worth = quoteValue(amount, r.rate, inv);
      if (worth.isZero()) return { error: `${r.currency}: at that rate ${formatQty(amount)} ${r.currency} is worth nothing in ${company.baseCurrency}. Check the rate (${how}).` };
      lines.push({
        accountCode: `CASH-${r.currency}`, currency: r.currency,
        fxAmount: amount.toFixed(4), rate: quoteToRate(r.rate, inv).toFixed(RATE_DP), inrAmount: worth.toFixed(2), dc: "D",
      });
      dr = dr.plus(worth);
    }
    if (lines.length === 0) {
      return { error: "Nothing to post. If the company started with nothing at all, there is no opening balance to record — go straight to Deposits." };
    }

    // The Capital Account balances the voucher. If the accountant typed the capital from the old
    // books, the whole opening — this voucher and every party opening already posted — must come
    // to exactly that; otherwise something is missing and nothing is posted.
    const balance = dr.minus(cr);                                  // this voucher's own difference
    if (v.data.capital !== "") {
      if (!/^-?\d{1,15}(\.\d{1,2})?$/.test(v.data.capital)) return { error: "Capital Account: enter the amount as in your old books." };
      const sheet = await openingBalanceSheet(s);
      const whole = balance.plus(D(sheet?.assets ?? 0)).minus(D(sheet?.liabilities ?? 0));   // with the parties' openings
      const typed = D(v.data.capital);
      if (!typed.equals(whole)) {
        const short = whole.minus(typed);
        return { error: `Not tallied — with the Capital Account at ${bk().fm(typed)} the ${short.isPositive() ? "credit" : "debit"} side is ${bk().fm(short.abs())} short. Nothing has been posted. Correct the figures, or clear the Capital Account box to let it take the balance.` };
      }
    }
    if (!balance.isZero()) {
      lines.push({
        accountCode: "OB-EQUITY", currency: company.baseCurrency,
        fxAmount: balance.abs().toFixed(4), rate: "1", inrAmount: balance.abs().toFixed(2), dc: balance.isPositive() ? "C" : "D",
      });
    }

    const posted = await postVoucher(s, {
      type: "OPENING", date: v.data.date,
      narration: v.data.narration ?? `Opening balance as at ${v.data.date}`,
      lines,
    });
    revalidatePath("/opening"); revalidatePath("/dashboard"); revalidatePath("/accounts");
    target = `/vouchers/${posted.id}`;
    return { ok: true, message: `Opening balance ${posted.voucherNo} posted.` };
  });
  if (res.ok && target) redirect(target);
  return res;
}
