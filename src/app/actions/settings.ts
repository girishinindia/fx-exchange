"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fieldErrors, runAction, type ActionState } from "@/lib/action";
import { CompanyProfile, saveCompanyProfile as save } from "@/server/services/admin";
import { withTenant } from "@/lib/db";
import { assertPermission } from "@/lib/permissions";
import { tenantOf } from "@/lib/session";

// ------------------------------------------------------------------ company profile
// The schema and the update live in server/services/admin so /api/v1/company is the same code.
export async function saveCompanyProfile(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await assertPermission("company.manage");
    const v = CompanyProfile.safeParse(Object.fromEntries(fd));
    if (!v.success) return { fieldErrors: fieldErrors(v.error) };
    await save(s, v.data);
    revalidatePath("/", "layout");
    return { ok: true, message: "Company profile saved." };
  });
}

// ------------------------------------------------------------------ books
const Books = z.object({
  booksStart: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date the books start").optional().or(z.literal("")),
});

/**
 * Only the date the books open. The other settings of the books are not on this form:
 *   · the financial year runs 1 April to 31 March, held by a database constraint;
 *   · the two currencies have their own action below, which works only until the first voucher —
 *     a setting that can be changed after it is a setting that can quietly falsify a year of trading.
 */
export async function saveBooks(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await assertPermission("company.manage");
    const v = Books.safeParse(Object.fromEntries(fd));
    if (!v.success) return { fieldErrors: fieldErrors(v.error) };
    await withTenant(await tenantOf(s), (tx) =>
      tx`update ex.company set books_start_date = ${v.data.booksStart || null} where id = ${s.companyId}`);
    revalidatePath("/", "layout");
    return { ok: true, message: "Saved." };
  });
}

// ------------------------------------------------------------------ the two currencies
const Currencies = z.object({
  bookCurrency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Choose the currency the books are kept in"),
  dealingCurrency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Choose the dealing currency"),
  confirmCode: z.string().trim().min(1, "Type the company code to confirm"),
});

/**
 * The currency the books are kept in, and the dealing currency — both at once, so they can also
 * swap. The rule is in the database (ex.fn_change_company_currencies, migration 0027): the
 * Administrator only, the company code typed out, and only while the company has no voucher of
 * any kind. Everything here is the form in front of that rule.
 */
export async function changeCurrencies(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await assertPermission("company.manage");
    const v = Currencies.safeParse(Object.fromEntries(fd));
    if (!v.success) return { fieldErrors: fieldErrors(v.error), error: v.error.issues[0]?.message };
    if (v.data.bookCurrency === v.data.dealingCurrency) {
      return { error: `The dealing currency cannot be ${v.data.bookCurrency}, which is the currency the books are kept in.` };
    }
    const [r] = await withTenant(await tenantOf(s), (tx) =>
      tx<{ v: { changed: boolean; book_currency: string; dealing_currency: string } }[]>`
        select ex.fn_change_company_currencies(${tx.json({
          book_currency: v.data.bookCurrency, dealing_currency: v.data.dealingCurrency, confirm_code: v.data.confirmCode,
        } as never)}) as v`);
    revalidatePath("/", "layout");
    return r.v.changed
      ? { ok: true, message: `Done — the books are kept in ${r.v.book_currency} and the desk deals in ${r.v.dealing_currency}.` }
      : { ok: true, message: "Nothing was changed — those are the currencies already set." };
  });
}
