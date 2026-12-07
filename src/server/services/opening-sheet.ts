import "server-only";
import { withTenant } from "@/lib/db";
import { getPermissions } from "@/lib/permissions";
import { tenantOf, type Session } from "@/lib/session";
import { OPENING_REF_PREFIX } from "@/server/party-opening-core";
import { T, bk } from "@/lib/book";

/**
 * The opening balance sheet: everything the books started with, Dr against Cr, and the
 * difference — which is what Opening Balance Equity holds, the company's own capital.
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
  /** Dr − Cr: positive is capital the company brought; negative, more owed than held */
  difference: string;
  /** what Opening Balance Equity actually holds from these vouchers (credit positive) */
  equity: string;
  /** difference and equity agree to the paisa */
  reconciles: boolean;
  vouchers: number;
};

type Raw = {
  code: string; name: string; account_group: string; currency: string; dc: "D" | "C";
  fx: string; inr: string; rate: string | null; parties: number; names: string | null;
  sort_order: number;
};

/** 101.200000 → "101.20", 15.330000 → "15.33", 86.083942 → "86.083942" */
const fmtRate = (v: string) => { const [i, f = ""] = v.split("."); const t = f.replace(/0+$/, ""); return `${i}.${t.length >= 2 ? t : t.padEnd(2, "0")}`; };
const fmtQty = (v: string) => Number(v).toLocaleString(bk().isINR ? "en-IN" : "en-US", { maximumFractionDigits: 4, minimumFractionDigits: 2 });

function labelOf(r: Raw, base: string): { label: string; detail: string | null } {
  const who = r.names ? (r.parties > 3 ? `${r.parties} parties` : r.names) : null;
  const foreign = r.currency !== base;
  const qty = foreign ? `${fmtQty(r.fx)} ${r.currency}${r.rate ? ` @ ${fmtRate(r.rate)}` : ""}` : null;
  switch (`${r.account_group}:${r.dc}`) {
    case "CASH_BANK:D": return { label: r.name, detail: qty };
    case "CASH_BANK:C": return { label: `${r.name} (overdrawn)`, detail: qty };
    case "RECEIVABLE:D": return { label: T("Parties owe us — rupees"), detail: who };
    case "RECEIVABLE:C": return { label: T("Clients paid ahead — rupees"), detail: who };
    case "PAYABLE:D": return { label: `Parties owe us — ${r.currency}`, detail: [qty, who].filter(Boolean).join(" · ") };
    case "PAYABLE:C": return { label: `Depositors — we owe ${r.currency}`, detail: [qty, who].filter(Boolean).join(" · ") };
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
    const tDr = dr.reduce((a, l) => a + paise(l.inr), 0);
    const tCr = cr.reduce((a, l) => a + paise(l.inr), 0);
    return {
      baseCurrency: co.base, date: d, dr, cr,
      totalDr: (tDr / 100).toFixed(2), totalCr: (tCr / 100).toFixed(2),
      difference: ((tDr - tCr) / 100).toFixed(2), equity: (eq / 100).toFixed(2),
      reconciles: tDr - tCr === eq, vouchers: n,
    };
  });
}
