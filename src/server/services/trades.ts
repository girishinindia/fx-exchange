import "server-only";
import { withTenant } from "@/lib/db";
import { RuleError } from "@/lib/action";
import { assertPermission, getPermissions } from "@/lib/permissions";
import { tenantOf, type Session } from "@/lib/session";
import { has0032 } from "@/lib/schema";
import { insertParty } from "@/server/party-opening-core";
import type { PartyInput } from "@/server/services/parties";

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
  /** no rate was typed: what we received is carried at the cost of what we gave (0032) */
  valuedAtCost: boolean;
  /** what the currency received is carried at today, book currency per 1 unit — null when none is held */
  inCarriedRate: string | null;
};

const calcOf = (r: Raw): TradeCalc => {
  const i = r.in as Raw, o = r.out as Raw;
  return {
    kind: String(r.kind) as TradeKind, base: String(r.base).trim(),
    in: { currency: String(i.currency).trim(), amount: String(i.amount), via: String(i.via) as Via, value: String(i.value), rate: String(i.rate) },
    out: { currency: String(o.currency).trim(), amount: String(o.amount), via: String(o.via) as Via, value: String(o.value),
           costRate: String(o.cost_rate), soldRate: String(o.sold_rate), holds: o.holds == null ? null : String(o.holds) },
    crossRate: String(r.cross_rate), profit: String(r.profit), profitCurrency: String(r.profit_currency).trim(),
    valuedAtCost: r.valued_at_cost === true, inCarriedRate: r.in_carried_rate == null ? null : String(r.in_carried_rate),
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

// ------------------------------------------------------------------ party openings, one or many
type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];

/** A party's posted opening, read back from its voucher: one line per currency. */
export type PostedOpening = { voucherId: string; voucherNo: string; date: string; lines: Array<{ currency: string; side: "OWES_US" | "WE_OWE"; amount: string; rate: string | null }> };
export type OpeningItem = { partyId: number; date?: string | null; lines: PartyOpeningLine[] };
export type SavedOpening = { partyId: string; voucherNo: string | null; changed: boolean; removed: boolean; duplicate: boolean };

const openingRef = (partyId: number | string) => `party-opening:${partyId}:%`;

async function postedOpenings(tx: Tx, partyId?: number): Promise<Map<string, PostedOpening>> {
  const rows = await tx<{ party_id: string; voucher_id: string; voucher_no: string; date: string; currency: string; dc: string; fx: string; rate: string | null }[]>`
    select l.party_id::text as party_id, v.id::text as voucher_id, v.voucher_no, to_char(v.voucher_date, 'YYYY-MM-DD') as date,
           trim(l.currency_code) as currency, l.dc, trim(trailing '.' from trim(trailing '0' from l.fx_amount::text)) as fx,
           trim(trailing '.' from trim(trailing '0' from l.manual_rate::text)) as rate
      from ex.voucher v
      join ex.voucher_line l on l.voucher_id = v.id
      join ex.account a on a.id = l.account_id and a.account_group = 'PARTY'
     where v.client_ref like 'party-opening:%' and v.status = 'POSTED'
       and (${partyId ?? null}::bigint is null or l.party_id = ${partyId ?? null})
     order by v.id, l.id`;
  const out = new Map<string, PostedOpening>();
  for (const r of rows) {
    const o = out.get(r.party_id) ?? { voucherId: r.voucher_id, voucherNo: r.voucher_no, date: r.date, lines: [] };
    o.lines.push({ currency: r.currency, side: r.dc === "D" ? "OWES_US" : "WE_OWE", amount: r.fx, rate: r.rate });
    out.set(r.party_id, o);
  }
  return out;
}

/**
 * A currency a line names that the company has not switched on yet is switched on here, with its
 * Cash and Bank accounts — but only for someone who may manage currencies.
 */
async function ensureCurrencies(tx: Tx, s: Session, codes: string[]) {
  const want = [...new Set(codes.map((c) => c.trim().toUpperCase()))];
  if (want.length === 0) return;
  const have = new Set((await tx<{ code: string }[]>`select trim(currency_code) as code from ex.company_currency where is_active`).map((r) => r.code));
  const missing = want.filter((c) => !have.has(c));
  if (missing.length === 0) return;
  if (!(await getPermissions(s)).has("currency.manage")) {
    throw new RuleError(`${missing.join(", ")} is not switched on for this company. An Administrator can switch it on under More → Currencies.`);
  }
  for (const code of missing) {
    const [m] = await tx<{ code: string }[]>`select code from ex.currency_master where code = ${code} and is_active`;
    if (!m) throw new RuleError(`${code} is not a currency FX Desk knows.`);
    await tx`
      insert into ex.company_currency (currency_code, display_order, is_active) values (${code}, 50, true)
      on conflict (company_id, currency_code) do update set is_active = true`;
  }
  await tx`select ex.fn_seed_multi_currency()`;
}

/**
 * One party's opening, inside a transaction that is already open.
 *   no opening yet        → it is posted
 *   an opening is posted  → that voucher is reversed with `reason` and the new one posted in its place;
 *                           with no lines, it is only reversed (the party had no opening after all)
 * The same nonce sent again changes nothing and returns what the first press made.
 */
async function saveOpeningTx(tx: Tx, item: OpeningItem, reason: string | null, nonce: string | null): Promise<SavedOpening> {
  const [old] = await tx<{ id: string; voucher_no: string; client_ref: string }[]>`
    select id::text as id, voucher_no, client_ref from ex.voucher where client_ref like ${openingRef(item.partyId)} and status = 'POSTED' order by id desc limit 1`;
  const ref = nonce ? `${nonce}-${item.partyId}` : null;
  if (old && ref && old.client_ref.endsWith(`:${ref}`)) return { partyId: String(item.partyId), voucherNo: old.voucher_no, changed: false, removed: false, duplicate: true };
  if (old) {
    if (!reason || reason.trim().length < 3) throw new RuleError("Say why the opening balance is being changed.");
    await tx`select ex.fn_reverse_voucher(${old.id}, ${reason.trim()})`;
  }
  if (item.lines.length === 0) {
    if (!old) throw new RuleError("Enter at least one amount.");
    return { partyId: String(item.partyId), voucherNo: null, changed: true, removed: true, duplicate: false };
  }
  const [r] = await tx<{ r: Raw }[]>`select ex.fn_post_party_opening(${tx.json({
    party_id: item.partyId, date: item.date ?? null, nonce: ref,
    lines: item.lines.map((l) => ({ currency: l.currency, amount: l.amount, side: l.side, rate: l.rate || null, per_base: l.perBase || null })) } as never)}) as r`;
  return { partyId: String(item.partyId), voucherNo: String(r.r.voucher_no), changed: !!old, removed: false, duplicate: false };
}

/** The openings of one party or of many, all saved or none. Changing a posted one also needs voucher.reverse (the database checks). */
export async function savePartyOpenings(s: Session, v: { items: OpeningItem[]; reason?: string | null; nonce?: string | null }): Promise<SavedOpening[]> {
  await assertPermission("party.manage", s);
  await assertPermission("voucher.create", s);
  if (v.items.length === 0) throw new RuleError("Nothing to save.");
  return withTenant(await tenantOf(s), async (tx) => {
    await ensureCurrencies(tx, s, v.items.flatMap((i) => i.lines.map((l) => l.currency)));
    const out: SavedOpening[] = [];
    for (const item of v.items) out.push(await saveOpeningTx(tx, item, v.reason ?? null, v.nonce ?? null));
    return out;
  });
}

/** A new party and its opening balance, together: both are saved or neither is. */
export async function addPartyWithCurrencyOpening(s: Session, d: PartyInput, o: { date?: string | null; lines: PartyOpeningLine[]; nonce?: string | null }) {
  await assertPermission("party.manage", s);
  await assertPermission("voucher.create", s);
  if (d.id) throw new Error("An opening balance can only be added this way to a new party");
  return withTenant(await tenantOf(s), async (tx) => {
    await ensureCurrencies(tx, s, o.lines.map((l) => l.currency));
    const party = await insertParty(tx, d);
    const saved = await saveOpeningTx(tx, { partyId: Number(party.id), date: o.date, lines: o.lines }, null, o.nonce ?? null);
    return { ...party, opening: saved };
  });
}

/** quote: which way round its rate is typed — unit "1 EUR = ? USD", base "1 USD = ? INR", null when nobody has chosen */
export type CurrencyChoice = { code: string; name: string; enabled: boolean; quote?: "unit" | "base" | null };
export type OpeningSheet = {
  base: string; currencies: CurrencyChoice[]; mayEnable: boolean; mayChange: boolean;
  parties: Array<{ id: string; code: string; name: string; opening: PostedOpening | null }>;
};

/** Everything the opening sheet needs: every active party with its posted opening, and the currencies on offer. */
export async function openingSheet(s: Session, onlyParty?: number): Promise<OpeningSheet> {
  await assertPermission("party.view", s);
  const perms = await getPermissions(s);
  const mayEnable = perms.has("currency.manage");
  return withTenant(await tenantOf(s), async (tx) => {
    const [co] = await tx<{ base: string }[]>`select trim(base_currency_code) as base from ex.company where id = ex.current_company_id()`;
    const h32 = await has0032(tx);
    const currencies = await tx<CurrencyChoice[]>`
      select m.code, m.name, coalesce(cc.is_active, false) as enabled,
             ${h32 ? tx`case when cc.quote_inverse then 'base' when cc.quote_chosen then 'unit' end` : tx`'unit'`} as quote
        from ex.currency_master m
        left join ex.company_currency cc on cc.currency_code = m.code
       where m.is_active and (coalesce(cc.is_active, false) or ${mayEnable})
       order by (m.code = ${co.base}) desc, coalesce(cc.is_active, false) desc, cc.display_order nulls last, m.code`;
    const parties = await tx<{ id: string; code: string; name: string }[]>`
      select id::text as id, party_code as code, full_name as name from ex.party
       where is_active and party_code <> 'WALK-IN' and (${onlyParty ?? null}::bigint is null or id = ${onlyParty ?? null})
       order by full_name`;
    const posted = await postedOpenings(tx, onlyParty);
    return { base: co.base, currencies, mayEnable, mayChange: perms.has("voucher.reverse"),
      parties: parties.map((p) => ({ ...p, opening: posted.get(p.id) ?? null })) };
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
  /** which way round each currency's rate is typed, for the currencies where it has been chosen:
   *  unit = "1 EUR = ? USD", base = "1 USD = ? INR". A currency missing here has not been chosen yet. */
  quote: Record<string, "unit" | "base">;
  /** false until migration 0032 is in: the form then works as it did */
  dealRate: boolean;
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
    const h32 = await has0032(tx);
    const quote: EntryOptions["quote"] = {};
    if (h32) {
      const q = await tx<{ code: string; inverse: boolean; chosen: boolean }[]>`
        select trim(currency_code) as code, quote_inverse as inverse, (quote_chosen or quote_inverse) as chosen
          from ex.company_currency where is_active and not is_base`;
      for (const r of q) if (r.chosen) quote[r.code] = r.inverse ? "base" : "unit";
    }
    return { base: co.base, currencies: cur.map((c) => c.code), parties, stock, balances, quote, dealRate: h32 };
  });
}

/**
 * The first time a currency's rate is typed, the form asks which way round it is said and keeps
 * the answer for the company. It only ever fills in a choice nobody has made: changing one that
 * exists is done under More → Currencies.
 */
export async function chooseQuote(s: Session, v: { currency: string; dir: "unit" | "base" }): Promise<{ saved: boolean }> {
  await assertPermission("voucher.create", s);
  return withTenant(await tenantOf(s), async (tx) => {
    if (!(await has0032(tx))) return { saved: false };
    const r = await tx`
      update ex.company_currency set quote_inverse = ${v.dir === "base"}, quote_chosen = true
       where trim(currency_code) = ${v.currency} and is_active and not is_base and not quote_chosen and not quote_inverse`;
    return { saved: r.count > 0 };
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
  /** one leg of an exchange written through the ledger: "Gave us CNY (Cash)", "Took INR (Cash)" … */
  detail: string | null;
};
export async function partyCurrencyLedger(s: Session, partyId: number): Promise<{ balances: PartyBalanceRow[]; lines: PartyLedgerLine[]; hasOpening: boolean }> {
  await assertPermission("party.view", s);
  return withTenant(await tenantOf(s), async (tx) => {
    const balances = await tx<PartyBalanceRow[]>`
      select b.party_id::text as "partyId", b.party_code as "partyCode", b.full_name as name, trim(b.currency_code) as currency,
             b.fx::text as fx, b.book_value::text as value, b.position
        from ex.v_party_currency_balance b where b.party_id = ${partyId} order by b.currency_code`;
    const h32 = await has0032(tx);
    const lines = await tx<PartyLedgerLine[]>`
      select trim(l.currency_code) as currency, to_char(l.voucher_date, 'YYYY-MM-DD') as date, l.voucher_id::text as "voucherId",
             l.voucher_no as "voucherNo",
             case when l.is_opening then 'Opening balance' when l.voucher_type = 'REVERSAL' then 'Reversal'
                  else initcap(coalesce(l.kind, l.voucher_type)) end as label,
             ${h32 ? tx`case when l.line_remarks ~ '^(Gave us|Took|Exchanged) ' then l.line_remarks end` : tx`null::text`} as detail,
             l.status, l.narration, l.debit_fx::text as debit, l.credit_fx::text as credit, '0' as balance,
             l.is_opening as "isOpening"
        from ex.v_party_currency_ledger l
        join ex.voucher v on v.id = l.voucher_id
        left join ex.voucher o on o.id = v.reversal_of
       where l.party_id = ${partyId}
       -- a reversal sits straight after the entry it cancels, so the running balance never doubles
       order by l.currency_code, coalesce(o.voucher_date, l.voucher_date), coalesce(o.id, l.voucher_id), (v.reversal_of is not null), l.voucher_id${h32 ? tx`, l.line_no` : tx``}`;
    const run = new Map<string, number>();
    for (const l of lines) {
      const b = Math.round(((run.get(l.currency) ?? 0) + Number(l.debit ?? 0) - Number(l.credit ?? 0)) * 10000) / 10000;
      run.set(l.currency, b);
      l.balance = b.toFixed(4);
    }
    const [o] = await tx<{ n: number }[]>`
      select count(*)::int as n from ex.voucher where client_ref like ${"party-opening:" + partyId + ":%"} and status = 'POSTED'`;
    return { balances, lines, hasOpening: o.n > 0 };
  });
}
