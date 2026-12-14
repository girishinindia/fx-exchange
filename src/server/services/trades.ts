import "server-only";
import { withTenant } from "@/lib/db";
import { assertPermission } from "@/lib/permissions";
import { tenantOf, type Session } from "@/lib/session";

/**
 * The multi-currency desk (migration 0029).
 *
 * One entry has two sides — what we received and what we gave — and each side is Cash, Bank or
 * the party's account. Everything is worked out and posted by the database (ex.fn_trade_calc,
 * ex.fn_post_trade); this file only carries the figures to and from it.
 *
 * A rate is typed for this entry and never remembered. `rate` is book currency per 1 unit;
 * `perBase` is units per 1 book currency (7.21 RMB for 1 USD). Give one of them, or neither
 * when the side is in the book currency or settles a balance already on the party's account.
 */

export type Via = "CASH" | "BANK" | "ACCOUNT";
export type TradeKind = "DEPOSIT" | "WITHDRAWAL" | "EXCHANGE" | "PURCHASE" | "SALE" | "RECEIPT" | "PAYMENT";
export type TradeLeg = { currency: string; amount: string; via: Via; rate?: string | null; perBase?: string | null };
export type TradeInput = {
  partyId: number; date?: string | null; kind?: TradeKind | null;
  in: TradeLeg; out: TradeLeg;
  narration?: string | null; referenceNo?: string | null; clientRef?: string | null;
};

type Raw = Record<string, unknown>;
const leg = (l: TradeLeg) => ({ currency: l.currency, amount: l.amount, via: l.via, rate: l.rate || null, per_base: l.perBase || null });
const payload = (v: TradeInput) => ({
  party_id: v.partyId, date: v.date ?? null, kind: v.kind ?? null, in: leg(v.in), out: leg(v.out),
  narration: v.narration ?? null, reference_no: v.referenceNo ?? null, client_ref: v.clientRef ?? null,
});

export type TradeCalc = {
  kind: TradeKind; base: string;
  in: { currency: string; amount: string; via: Via; value: string; rate: string };
  out: { currency: string; amount: string; via: Via; value: string; costRate: string; soldRate: string; holds: string | null };
  crossRate: string; profit: string; profitCurrency: string;
};

const calcOf = (r: Raw): TradeCalc => {
  const i = r.in as Raw, o = r.out as Raw;
  return {
    kind: String(r.kind) as TradeKind, base: String(r.base).trim(),
    in: { currency: String(i.currency).trim(), amount: String(i.amount), via: String(i.via) as Via, value: String(i.value), rate: String(i.rate) },
    out: { currency: String(o.currency).trim(), amount: String(o.amount), via: String(o.via) as Via, value: String(o.value),
           costRate: String(o.cost_rate), soldRate: String(o.sold_rate), holds: o.holds == null ? null : String(o.holds) },
    crossRate: String(r.cross_rate), profit: String(r.profit), profitCurrency: String(r.profit_currency).trim(),
  };
};

/** What the entry would post — values, cost, profit — without posting it. */
export async function calcTrade(s: Session, v: TradeInput): Promise<TradeCalc> {
  await assertPermission("voucher.create", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const [r] = await tx<{ r: Raw }[]>`select ex.fn_trade_calc(${tx.json(payload(v) as never)}) as r`;
    return calcOf(r.r);
  });
}

export type PostedTrade = { voucherId: string; voucherNo: string; tradeId: string; kind: TradeKind; inValue: string; outValue: string; profit: string; profitCurrency: string; duplicate: boolean };

export async function postTrade(s: Session, v: TradeInput): Promise<PostedTrade> {
  await assertPermission("voucher.create", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const [r] = await tx<{ r: Raw }[]>`select ex.fn_post_trade(${tx.json(payload(v) as never)}) as r`;
    const x = r.r;
    return {
      voucherId: String(x.id), voucherNo: String(x.voucher_no), tradeId: String(x.trade_id ?? ""), kind: String(x.kind ?? "") as TradeKind,
      inValue: String(x.in_value ?? "0"), outValue: String(x.out_value ?? "0"), profit: String(x.profit ?? "0"),
      profitCurrency: String(x.profit_currency ?? "").trim(), duplicate: x.duplicate === true,
    };
  });
}

/** Cash ⇄ Bank in one currency, at what it is carried at. */
export async function postDrawerTransfer(s: Session, v: { currency: string; from: "CASH" | "BANK"; to: "CASH" | "BANK"; amount: string; date?: string | null; narration?: string | null; referenceNo?: string | null; clientRef?: string | null }) {
  await assertPermission("voucher.create", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const [r] = await tx<{ r: Raw }[]>`select ex.fn_post_drawer_transfer(${tx.json({
      currency: v.currency, from: v.from, to: v.to, amount: v.amount, date: v.date ?? null,
      narration: v.narration ?? null, reference_no: v.referenceNo ?? null, client_ref: v.clientRef ?? null } as never)}) as r`;
    return { voucherId: String(r.r.id), voucherNo: String(r.r.voucher_no) };
  });
}

// ------------------------------------------------------------------ opening balances
export type OpeningLine = { currency: string; via: "CASH" | "BANK"; amount: string; rate?: string | null; perBase?: string | null };
export async function postCompanyOpening(s: Session, v: { date?: string | null; lines: OpeningLine[]; clientRef?: string | null }) {
  await assertPermission("company.manage", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const [r] = await tx<{ r: Raw }[]>`select ex.fn_post_company_opening(${tx.json({
      date: v.date ?? null, client_ref: v.clientRef ?? null,
      lines: v.lines.map((l) => ({ currency: l.currency, via: l.via, amount: l.amount, rate: l.rate || null, per_base: l.perBase || null })) } as never)}) as r`;
    return { voucherId: String(r.r.id), voucherNo: String(r.r.voucher_no), total: String(r.r.total ?? "0") };
  });
}

export type PartyOpeningLine = { currency: string; amount: string; side: "OWES_US" | "WE_OWE"; rate?: string | null; perBase?: string | null };
export async function postPartyCurrencyOpening(s: Session, v: { partyId: number; date?: string | null; lines: PartyOpeningLine[]; nonce?: string | null }) {
  await assertPermission("party.manage", s);
  await assertPermission("voucher.create", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const [r] = await tx<{ r: Raw }[]>`select ex.fn_post_party_opening(${tx.json({
      party_id: v.partyId, date: v.date ?? null, nonce: v.nonce ?? null,
      lines: v.lines.map((l) => ({ currency: l.currency, amount: l.amount, side: l.side, rate: l.rate || null, per_base: l.perBase || null })) } as never)}) as r`;
    return { voucherId: String(r.r.id), voucherNo: String(r.r.voucher_no) };
  });
}

// ------------------------------------------------------------------ what the Entry form needs
export type StockRow = { currency: string; cash: string; bank: string; total: string; value: string; avgCost: string | null };
export type PartyBal = { partyId: string; currency: string; fx: string };
export type EntryOptions = {
  base: string;
  currencies: string[];
  parties: { id: string; name: string; code: string; phone: string | null }[];
  stock: StockRow[];
  balances: PartyBal[];
};

export async function entryOptions(s: Session): Promise<EntryOptions> {
  await assertPermission("voucher.view", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const [co] = await tx<{ base: string }[]>`select trim(base_currency_code) as base from ex.company`;
    const cur = await tx<{ code: string }[]>`
      select trim(currency_code) as code from ex.company_currency where is_active
       order by (trim(currency_code) = ${co.base}) desc, display_order, currency_code`;
    const parties = await tx<EntryOptions["parties"]>`
      select id::text as id, full_name as name, party_code as code, phone from ex.party
       where is_active and party_code <> 'WALK-IN' order by full_name`;
    const stock = await tx<StockRow[]>`
      select trim(currency_code) as currency, cash_fx::text as cash, bank_fx::text as bank, total_fx::text as total,
             book_value::text as value, avg_cost::text as "avgCost" from ex.v_currency_stock`;
    const balances = await tx<PartyBal[]>`
      select party_id::text as "partyId", trim(currency_code) as currency, fx::text as fx from ex.v_party_currency_balance where fx <> 0`;
    return { base: co.base, currencies: cur.map((c) => c.code), parties, stock, balances };
  });
}

// ------------------------------------------------------------------ the books by currency
export type TrialRow = {
  currency: string;
  openingCash: string; openingBank: string; inCash: string; inBank: string; outCash: string; outBank: string;
  closingCash: string; closingBank: string; closingFx: string; closingValue: string; avgCost: string | null; profit: string;
};
export type PartyBalanceRow = { partyId: string; partyCode: string; name: string; currency: string; fx: string; value: string; position: "OWES_US" | "WE_OWE" | "SETTLED" };
export type TradeRow = {
  id: string; voucherId: string; voucherNo: string; date: string; kind: TradeKind; status: string; party: string;
  inCurrency: string; inAmount: string; inVia: Via; outCurrency: string; outAmount: string; outVia: Via; profit: string; profitCurrency: string;
};
export type CurrencyBooks = {
  base: string; from: string | null; to: string | null;
  trial: TrialRow[];
  parties: PartyBalanceRow[];
  totals: { stockValue: string; owedToUs: string; weOwe: string; profit: string };
};

export async function currencyBooks(s: Session, from: string | null, to: string | null): Promise<CurrencyBooks> {
  await assertPermission("report.view", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const [co] = await tx<{ base: string }[]>`select trim(base_currency_code) as base from ex.company`;
    const trial = await tx<TrialRow[]>`
      select trim(currency_code) as currency,
             opening_cash::text as "openingCash", opening_bank::text as "openingBank",
             in_cash::text as "inCash", in_bank::text as "inBank", out_cash::text as "outCash", out_bank::text as "outBank",
             closing_cash::text as "closingCash", closing_bank::text as "closingBank", closing_fx::text as "closingFx",
             closing_value::text as "closingValue", avg_cost::text as "avgCost", profit::text as profit
        from ex.fn_currency_trial_balance(${from}::date, ${to}::date)`;
    const parties = await tx<PartyBalanceRow[]>`
      select b.party_id::text as "partyId", b.party_code as "partyCode", b.full_name as name, trim(b.currency_code) as currency,
             b.fx::text as fx, b.book_value::text as value, b.position
        from ex.v_party_currency_balance b where b.fx <> 0 order by b.full_name, b.currency_code`;
    const n = (v: string) => Number(v) || 0;
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0).toFixed(2);
    return {
      base: co.base, from, to, trial, parties,
      totals: {
        stockValue: sum(trial.map((t) => n(t.closingValue))),
        owedToUs: sum(parties.filter((p) => n(p.value) > 0).map((p) => n(p.value))),
        weOwe: sum(parties.filter((p) => n(p.value) < 0).map((p) => -n(p.value))),
        profit: sum(trial.map((t) => n(t.profit))),
      },
    };
  });
}

export async function recentTrades(s: Session, opts: { date?: string | null; partyId?: number | null; limit?: number } = {}): Promise<TradeRow[]> {
  await assertPermission("voucher.view", s);
  return withTenant(await tenantOf(s), async (tx) => tx<TradeRow[]>`
    select t.id::text as id, v.id::text as "voucherId", v.voucher_no as "voucherNo", to_char(t.trade_date, 'YYYY-MM-DD') as date,
           t.kind, v.status, p.full_name as party,
           trim(t.in_currency) as "inCurrency", t.in_amount::text as "inAmount", t.in_via as "inVia",
           trim(t.out_currency) as "outCurrency", t.out_amount::text as "outAmount", t.out_via as "outVia",
           t.profit::text as profit, trim(t.profit_currency) as "profitCurrency"
      from ex.trade t join ex.voucher v on v.id = t.voucher_id join ex.party p on p.id = t.party_id
     where (${opts.date ?? null}::date is null or t.trade_date = ${opts.date ?? null}::date)
       and (${opts.partyId ?? null}::bigint is null or t.party_id = ${opts.partyId ?? null}::bigint)
     order by t.trade_date desc, t.id desc limit ${Math.min(opts.limit ?? 50, 500)}`);
}

export type PartyLedgerLine = {
  currency: string; date: string; voucherId: string; voucherNo: string; label: string; status: string; narration: string | null;
  debit: string | null; credit: string | null; balance: string; isOpening: boolean;
};
export async function partyCurrencyLedger(s: Session, partyId: number): Promise<{ balances: PartyBalanceRow[]; lines: PartyLedgerLine[]; hasOpening: boolean }> {
  await assertPermission("party.view", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const balances = await tx<PartyBalanceRow[]>`
      select b.party_id::text as "partyId", b.party_code as "partyCode", b.full_name as name, trim(b.currency_code) as currency,
             b.fx::text as fx, b.book_value::text as value, b.position
        from ex.v_party_currency_balance b where b.party_id = ${partyId} order by b.currency_code`;
    const lines = await tx<PartyLedgerLine[]>`
      select trim(l.currency_code) as currency, to_char(l.voucher_date, 'YYYY-MM-DD') as date, l.voucher_id::text as "voucherId",
             l.voucher_no as "voucherNo",
             case when l.is_opening then 'Opening balance' when l.voucher_type = 'REVERSAL' then 'Reversal'
                  else initcap(coalesce(l.kind, l.voucher_type)) end as label,
             l.status, l.narration, l.debit_fx::text as debit, l.credit_fx::text as credit, l.balance_fx::text as balance,
             l.is_opening as "isOpening"
        from ex.v_party_currency_ledger l where l.party_id = ${partyId}
       order by l.currency_code, l.voucher_date, l.voucher_id`;
    const [o] = await tx<{ n: number }[]>`
      select count(*)::int as n from ex.voucher where client_ref like ${"party-opening:" + partyId + ":%"} and status = 'POSTED'`;
    return { balances, lines, hasOpening: o.n > 0 };
  });
}
