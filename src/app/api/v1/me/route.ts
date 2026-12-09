import { json, withApi } from "@/lib/api";
import { bookInverse } from "@/lib/book";
import { getCompanyInfo } from "@/lib/company";
import { getPermissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/** GET /api/v1/me — who is signed in, what they may do, and how the books are set up. */
export const GET = withApi(async (_req, s) => {
  const [perms, company] = await Promise.all([getPermissions(s), getCompanyInfo(s)]);
  return json({
    user: { id: String(s.userId), name: s.userName, email: s.email, type: s.userType },
    company: {
      id: String(s.companyId), code: company.code, name: company.name,
      bookCurrency: company.baseCurrency, dealCurrency: company.primaryCurrency,
      dealCurrencyLocked: company.primaryLocked, fiscalYearStartMonth: company.fiscalYearStartMonth,
      // currencies whose rate the desk types and shows as "units per 1 book currency" (0028).
      // Every rate sent to or read from this API stays "book currency per 1 unit".
      quoteInverse: bookInverse(),
    },
    permissions: [...perms].sort(),
  });
});
