import "server-only";
import { withTenant } from "@/lib/db";
import { getPermissions } from "@/lib/permissions";
import { tenantOf, type Session } from "@/lib/session";
import { OPENING_REF_PREFIX } from "@/server/party-opening-core";
import { T, bk, qt } from "@/lib/book";

/**
 * The opening balance sheet: everything the books started with — liabilities and capital on
 * one side, assets on the other, and the two totals equal. The Capital Account is a line of its
 * own on the credit side (on the debit side, if the company started owing more than it held);
 * it is not shown as a "difference", because to an accountant a difference in opening balances
 * is an error, and this is not one.
 *
 * Read from the posted opening vouchers themselves (the company's OPENING voucher and every
 * party opening journal still standing), so it always agrees with the ledger: there is no
 * second copy of the figures to drift.
 */

export type SheetLine = {
  key: string;
  label: string;
  /** "20,000 USD @ 101.20" style detail, or the parties' names */
  detail: string | null;
  currency: string;
  fx: string;
  inr: string;
};

export type OpeningBalanceSheet = {
  baseCurrency: string;
  date: string | null;
  dr: SheetLine[];
  cr: SheetLine[];
  totalDr: string;
  totalCr: string;
  /** total Dr − total Cr with the Capital Account included: 0.00 when the opening tallies */
  difference: string;
  /** what the Capital Account (OB-EQUITY) holds from these vouchers (credit positive) */
  equity: string;
  /** the two totals agree to the paisa */
  reconciles: boolean;
  /** the two sides before the Capital Account takes its place: what is held and owed to us, and what we owe */
  assets: string;
  liabilities: string;
  vouchers: number;
};

type Raw = {
  code: string; name: string; account_group: string; currency: string; dc: "D" | "C";
  fx: string; inr: string; rate: string | null; parties: number; names: string | null;
  sort_order: number;
};

/** 101.200000 → "101.20", 15.330000 → "15.33", 86.083942 → "86.083942" */
const fmtQty = (v: string) => Number(v).toLocaleString(bk().isINR ? "en-IN" : "en-US", { maximumFractionDigits: 4, minimumFractionDigits: 2 });

function labelOf(r: Raw, base: string): { label: string; detail: string | null } {
  const who = r.names ? (r.parties > 3 ? `${r.parties} parties` : r.names) : null;
  const foreign = r.currency !== base;
  const qty = foreign ? `${fmtQty(r.fx)} ${r.currency}${r.rate ? ` @ ${qt().show(r.rate, r.currency)}` : ""}` : null;
  switch (`${r.account_group}:${r.dc}`) {
    case "CASH_BANK:D": return { label: r.name, detail: qty };
    case "CASH_BANK:C": return { label: `${r.name} (overdrawn)`, detail: qty };
    case "RECEIVABLE:D": return { label: T("Parties owe us — rupees"), detail: who };
    case "RECEIVABLE:C": return { label: T("Clients paid ahead — rupees"), detail: who };
    case "PAYABLE:D": return { label: `Parties owe us — ${r.currency}`, detail: [qty, who].filter(Boolean).join(" · ") };
    case "PAYABLE:C": return { label: `Depositors — we owe ${r.currency}`, detail: [qty, who].filter(Boolean).join(" · ") };
    case "OTHER_LIABILITY:C": case "OTHER_ASSET:D": case "EQUITY:C": return { label: r.name, detail: qty };
    case "CURRENCY_PAYABLE:C": return { label: `Currency to hand over — ${r.currency}`, detail: [qty, who].filter(Boolean).join(" · ") };
    default: return { label: r.name, detail: [qty, who].filter(Boolean).join(" · ") || null };
  }
}

export async function openingBalanceSheet(s: Session): Promise<OpeningBalanceSheet | null> {
  const perms = await getPermissions(s);
  if (!perms.has("voucher.view") && !perms.has("report.view") && !perms.has("company.manage") && !perms.has("party.view")) return null;
  return withTenant(await tenantOf(s), async (tx) => {
    const [co] = await tx<{ base: string }[]>`select trim(base_currency_code) as base from ex.company`;
    const opening = tx`
      v.status = 'POSTED'
      and (v.voucher_type = 'OPENING' or (v.voucher_type = 'JOURNAL' and v.client_ref like ${OPENING_REF_PREFIX + "%"}))`;
    const raw = await tx<Raw[]>`
      select a.code, a.name, a.account_group, trim(l.currency_code) as currency, l.dc,
             sum(l.fx_amount)::text as fx, sum(l.inr_amount)::text as inr,
             case when count(distinct l.manual_rate) = 1 then min(l.manual_rate)::text end as rate,
             count(distinct l.party_id)::int as parties,
             string_agg(distinct p.full_name, ', ') as names, min(a.sort_order) as sort_order
        from ex.voucher_line l
        join ex.voucher v on v.id = l.voucher_id
        join ex.account a on a.id = l.account_id
        left join ex.party p on p.id = l.party_id
       where ${opening}
       group by a.code, a.name, a.account_group, trim(l.currency_code), l.dc
       order by min(a.sort_order), a.code, l.dc desc, trim(l.currency_code)`;
    const [{ n, d }] = await tx<{ n: number; d: string | null }[]>`
      select count(*)::int as n, to_char(min(v.voucher_date), 'YYYY-MM-DD') as d from ex.voucher v where ${opening}`;

    const paise = (v: string) => Math.round(Number(v) * 100);
    const lines = raw.filter((r) => r.code !== "OB-EQUITY");
    const eq = raw.filter((r) => r.code === "OB-EQUITY").reduce((a, r) => a + (r.dc === "C" ? paise(r.inr) : -paise(r.inr)), 0);
    const side = (dc: "D" | "C") => lines.filter((r) => r.dc === dc).map((r): SheetLine => {
      const l = labelOf(r, co.base);
      return { key: `${r.code}:${r.currency}:${r.dc}`, label: l.label, detail: l.detail, currency: r.currency, fx: r.fx, inr: Number(r.inr).toFixed(2) };
    });
    const dr = side("D"), cr = side("C");
    // the Capital Account takes its place among the lines, on the side its balance is on
    if (eq !== 0) {
      const capital: SheetLine = {
        key: "OB-EQUITY", label: "Capital Account",
        detail: eq > 0 ? "the company's own capital" : "debit balance — the company started owing more than it held",
        currency: co.base, fx: (Math.abs(eq) / 100).toFixed(2), inr: (Math.abs(eq) / 100).toFixed(2),
      };
      if (eq > 0) cr.unshift(capital); else dr.push(capital);
    }
    const tDr = dr.reduce((a, l) => a + paise(l.inr), 0);
    const tCr = cr.reduce((a, l) => a + paise(l.inr), 0);
    const assets = tDr - (eq < 0 ? -eq : 0), liabilities = tCr - (eq > 0 ? eq : 0);
    return {
      assets: (assets / 100).toFixed(2), liabilities: (liabilities / 100).toFixed(2),
      baseCurrency: co.base, date: d, dr, cr,
      totalDr: (tDr / 100).toFixed(2), totalCr: (tCr / 100).toFixed(2),
      difference: ((tDr - tCr) / 100).toFixed(2), equity: (eq / 100).toFixed(2),
      reconciles: tDr === tCr, vouchers: n,
    };
  });
}
