/**
 * Party opening balances — what a client or depositor owed, or was owed, on the day the
 * books started. One journal per party, posted through ex.fn_post_voucher like everything
 * else, so the ledger, the to-do list, receipts, ageing and statements all read it with no
 * further change.
 *
 * This file runs inside a transaction that the caller has already scoped to one company
 * (RLS + app.company_id). It imports nothing from the app, so the database tests and the
 * scenario script can drive it directly against a real Postgres.
 *
 * Why a JOURNAL and not the OPENING voucher type: the web and the phone both decide "the
 * books are already open" by finding any OPENING voucher, and fn_post_voucher allows exactly
 * one. A client's opening must not hide the company's own opening form. These journals are
 * recognised by their client_ref prefix, which no screen lets anybody type.
 *
 * The rules, all checked here with the party row locked so two people cannot race:
 *   1. One live opening per party. To change it, reverse it and post again.
 *   2. Dated on the company's "as on" date, and refused if that is after the party's first
 *      entry — receipts settle the oldest bill first, so the opening must be the oldest.
 *   3. A currency rate is typed every time. Nothing is remembered or filled in.
 *   4. Permissions are fn_post_voucher's own (voucher.create); the caller adds party.manage.
 *   5. No drawer moves. Only the party's accounts and Opening Balance Equity are touched.
 */
// type-only: erased at runtime, so the tests and the scenario can load this file on its own
import type { Tx } from "@/lib/db";

/** Marks a party opening. Never typed by a person, so it cannot be faked from a form. */
export const OPENING_REF_PREFIX = "party-opening:";
/** What the voucher shows as its reference, on statements and the board. */
export const OPENING_REFERENCE = "OPENING";
export const WALK_IN_CODE = "WALK-IN";

/** A rule the desk broke — shown to them word for word. */
export class OpeningRefused extends Error {}

export type CurrencyLine = { currency: string; units: string; rate: string };

export type PartyOpeningInput = {
  partyId: number;
  /** a client owes us rupees */
  owesUsInr?: string | null;
  /** a client paid us rupees in advance */
  paidAheadInr?: string | null;
  /** currency we still owe a client — to be handed over */
  handOver?: CurrencyLine | null;
  /** currency we owe a depositor — they brought it, we have not paid them yet */
  depositorOwed?: CurrencyLine | null;
  note?: string | null;
  /** one per attempt: a double-click posts once */
  nonce: string;
};

export type OpeningCurrency = { currency: string; units: string; rate: string; inr: string };

export type PartyOpening = {
  voucherId: string;
  voucherNo: string;
  date: string;
  owesUsInr: string | null;
  paidAheadInr: string | null;
  handOver: OpeningCurrency[];
  depositorOwed: OpeningCurrency[];
};

export type AsOn = { date: string; source: "books-start" | "company-opening" | "first-entry" | "today" };

export type OpeningRow = {
  partyId: string;
  partyCode: string;
  fullName: string;
  isClient: boolean;
  isDepositor: boolean;
  firstEntry: string | null;
  opening: PartyOpening | null;
};

// ------------------------------------------------------------------------------ numbers

const DEC = /^\d{1,12}(\.\d+)?$/;

/** A positive amount typed by a person, or null when the box was left empty. */
function amount(v: string | null | undefined, label: string, dp: number): string | null {
  const s = (v ?? "").toString().trim().replace(/,/g, "");
  if (!s) return null;
  if (!DEC.test(s)) throw new OpeningRefused(`${label}: enter a number`);
  const parts = s.split(".");
  if (parts[1] && parts[1].length > dp) throw new OpeningRefused(`${label}: at most ${dp} decimals`);
  if (!(Number(s) > 0)) throw new OpeningRefused(`${label} must be more than 0`);
  return s;
}

/** "500.0000" → "500.00", "86.125000" → "86.125": at least two decimals, no trailing noise. */
const trimDp = (v: string) => {
  const [i, f = ""] = String(v).split(".");
  const t = f.replace(/0+$/, "");
  return `${i}.${t.length >= 2 ? t : t.padEnd(2, "0")}`;
};

/** Paise as an integer, so the balancing line is exact. */
const paise = (inr: string) => Math.round(Number(inr) * 100);
const rupees = (p: number) => (p / 100).toFixed(2);
/** Rupees for units × rate, rounded the way fn_post_voucher rounds them. */
const valueOf = (units: string, rate: string) => paise((Number(units) * Number(rate)).toFixed(4));

// ------------------------------------------------------------------------------ reads

/**
 * The single date every party opening is dated on: the books start date if the company
 * has set one, otherwise the date of its own opening voucher, otherwise its first entry,
 * otherwise today.
 */
export async function asOnDate(tx: Tx): Promise<AsOn> {
  const [co] = await tx<{ d: string | null; today: string }[]>`
    select to_char(books_start_date, 'YYYY-MM-DD') as d, to_char(ex.fn_company_today(), 'YYYY-MM-DD') as today from ex.company`;
  if (co?.d) return { date: co.d, source: "books-start" };
  const [ob] = await tx<{ d: string | null }[]>`
    select to_char(min(voucher_date), 'YYYY-MM-DD') as d from ex.voucher where voucher_type = 'OPENING' and status = 'POSTED'`;
  if (ob?.d) return { date: ob.d, source: "company-opening" };
  const [first] = await tx<{ d: string | null }[]>`
    select to_char(min(v.voucher_date), 'YYYY-MM-DD') as d
      from ex.voucher v
      left join ex.voucher o on o.id = v.reversal_of
     where coalesce(v.client_ref, '') not like ${OPENING_REF_PREFIX + "%"}
       and coalesce(o.client_ref, '') not like ${OPENING_REF_PREFIX + "%"}`;
  if (first?.d) return { date: first.d, source: "first-entry" };
  return { date: co?.today ?? new Date().toISOString().slice(0, 10), source: "today" };
}

/** The date of a party's first entry of any kind, not counting its opening. */
export async function firstEntry(tx: Tx, partyId: number): Promise<string | null> {
  const [r] = await tx<{ d: string | null }[]>`
    select to_char(min(v.voucher_date), 'YYYY-MM-DD') as d
      from ex.voucher_line l
      join ex.voucher v on v.id = l.voucher_id
      left join ex.voucher o on o.id = v.reversal_of
     where l.party_id = ${partyId}
       and coalesce(v.client_ref, '') not like ${OPENING_REF_PREFIX + "%"}
       and coalesce(o.client_ref, '') not like ${OPENING_REF_PREFIX + "%"}`;
  return r?.d ?? null;
}

type LineRow = { voucher_id: string; code: string; dc: "D" | "C"; currency: string; fx: string; rate: string; inr: string };

function readOpening(v: { id: string; voucher_no: string; d: string }, lines: LineRow[]): PartyOpening {
  const own = lines.filter((l) => String(l.voucher_id) === String(v.id));
  const cur = (code: string) =>
    own
      .filter((l) => l.code === code && l.dc === "C")
      .map((l) => ({ currency: l.currency, units: trimDp(l.fx), rate: trimDp(l.rate), inr: Number(l.inr).toFixed(2) }));
  const rec = (dc: "D" | "C") => {
    const p = own.filter((l) => l.code === "CLIENT-REC" && l.dc === dc).reduce((a, l) => a + paise(l.inr), 0);
    return p ? rupees(p) : null;
  };
  return {
    voucherId: String(v.id), voucherNo: v.voucher_no, date: v.d,
    owesUsInr: rec("D"), paidAheadInr: rec("C"),
    handOver: cur("CLIENT-CUR-PAY"), depositorOwed: cur("DEP-PAY"),
  };
}

async function linesOf(tx: Tx, voucherIds: string[]): Promise<LineRow[]> {
  if (!voucherIds.length) return [];
  return tx<LineRow[]>`
    select l.voucher_id::text as voucher_id, a.code, l.dc, trim(l.currency_code) as currency,
           l.fx_amount::text as fx, l.manual_rate::text as rate, l.inr_amount::text as inr
      from ex.voucher_line l
      join ex.account a on a.id = l.account_id
     where l.voucher_id in ${tx(voucherIds.map(Number))}
     order by l.voucher_id, l.line_no`;
}

/** The party's opening that still counts — posted and not reversed — or null. */
export async function liveOpening(tx: Tx, partyId: number): Promise<PartyOpening | null> {
  const [v] = await tx<{ id: string; voucher_no: string; d: string }[]>`
    select id::text as id, voucher_no, to_char(voucher_date, 'YYYY-MM-DD') as d
      from ex.voucher
     where party_id = ${partyId} and voucher_type = 'JOURNAL' and status = 'POSTED'
       and client_ref like ${OPENING_REF_PREFIX + "%"}
     order by id desc limit 1`;
  if (!v) return null;
  return readOpening(v, await linesOf(tx, [v.id]));
}

/** Every active party except walk-in, with its opening (if any) and its first entry date. */
export async function listOpenings(tx: Tx, q?: string | null): Promise<OpeningRow[]> {
  const like = q ? `%${q}%` : null;
  const parties = await tx<{ id: string; party_code: string; full_name: string; is_client: boolean; is_depositor: boolean; first: string | null }[]>`
    with first as (
      select l.party_id, min(v.voucher_date) as d
        from ex.voucher_line l
        join ex.voucher v on v.id = l.voucher_id
        left join ex.voucher o on o.id = v.reversal_of
       where l.party_id is not null
         and coalesce(v.client_ref, '') not like ${OPENING_REF_PREFIX + "%"}
         and coalesce(o.client_ref, '') not like ${OPENING_REF_PREFIX + "%"}
       group by l.party_id)
    select p.id::text as id, p.party_code, p.full_name, p.is_client, p.is_depositor,
           to_char(f.d, 'YYYY-MM-DD') as first
      from ex.party p
      left join first f on f.party_id = p.id
     where p.is_active and p.party_code <> ${WALK_IN_CODE}
       and (${like}::text is null or p.full_name ilike ${like} or p.party_code ilike ${like} or coalesce(p.phone, '') ilike ${like})
     order by p.full_name`;
  const live = await tx<{ id: string; voucher_no: string; d: string; party_id: string }[]>`
    select distinct on (party_id) id::text as id, voucher_no, to_char(voucher_date, 'YYYY-MM-DD') as d, party_id::text as party_id
      from ex.voucher
     where voucher_type = 'JOURNAL' and status = 'POSTED' and client_ref like ${OPENING_REF_PREFIX + "%"} and party_id is not null
     order by party_id, id desc`;
  const lines = await linesOf(tx, live.map((v) => v.id));
  const byParty = new Map(live.map((v) => [v.party_id, readOpening(v, lines)]));
  return parties.map((p) => ({
    partyId: p.id, partyCode: p.party_code, fullName: p.full_name, isClient: p.is_client, isDepositor: p.is_depositor,
    firstEntry: p.first, opening: byParty.get(p.id) ?? null,
  }));
}

// ------------------------------------------------------------------------------ the post

type Line = {
  account_code: string; party_id?: number; currency: string; fx_amount: string; rate: string; inr_amount: string;
  dc: "D" | "C"; remarks?: string;
};

/**
 * Post one party's opening. Returns the voucher, or { duplicate: true } when the same attempt
 * (same nonce) was already posted — a double-click, a retry after a dropped connection.
 */
export async function postPartyOpening(tx: Tx, input: PartyOpeningInput): Promise<{ id: string; voucherNo: string; date: string; duplicate: boolean }> {
  const partyId = Number(input.partyId);
  if (!Number.isInteger(partyId) || partyId <= 0) throw new OpeningRefused("Choose the party");
  const nonce = (input.nonce ?? "").toString().trim();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(nonce)) throw new OpeningRefused("Please try again");
  const ref = `${OPENING_REF_PREFIX}${partyId}:${nonce}`;

  // the same attempt twice is the first attempt's answer, not a refusal
  const [again] = await tx<{ id: string; voucher_no: string; d: string }[]>`
    select id::text as id, voucher_no, to_char(voucher_date, 'YYYY-MM-DD') as d from ex.voucher where client_ref = ${ref}`;
  if (again) return { id: again.id, voucherNo: again.voucher_no, date: again.d, duplicate: true };

  // the party row stays locked until the transaction ends: two people posting the same
  // party's opening at once queue here, and the second one sees the first one's voucher
  const [party] = await tx<{ id: string; party_code: string; full_name: string; is_client: boolean; is_depositor: boolean; is_active: boolean }[]>`
    select id::text as id, party_code, full_name, is_client, is_depositor, is_active from ex.party where id = ${partyId} for update`;
  if (!party) throw new OpeningRefused("That party was not found");
  if (!party.is_active) throw new OpeningRefused(`${party.full_name} is inactive — make them active first`);
  if (party.party_code === WALK_IN_CODE) throw new OpeningRefused("Walk-in customers have no opening balance");

  // rule 1 — one live opening per party
  const existing = await liveOpening(tx, partyId);
  if (existing) {
    throw new OpeningRefused(
      `${party.full_name} already has an opening balance (${existing.voucherNo.split("/").slice(-2).join("/")}). ` +
      `To change it, reverse that voucher and post the right figures again.`);
  }

  // what was typed
  const owes = amount(input.owesUsInr, "Owes us", 2);
  const ahead = amount(input.paidAheadInr, "Paid ahead", 2);
  if (owes && ahead) throw new OpeningRefused("A client either owed us or had paid ahead on the first day — not both. Enter only the difference.");

  const [co] = await tx<{ base: string }[]>`select trim(base_currency_code) as base from ex.company`;
  const base = co.base;
  const active = new Set(
    (await tx<{ c: string }[]>`select trim(currency_code) as c from ex.company_currency where is_active`).map((r) => r.c));

  const currencyLine = (c: CurrencyLine | null | undefined, label: string): CurrencyLine | null => {
    if (!c) return null;
    const cur = (c.currency ?? "").toString().trim().toUpperCase();
    const units = amount(c.units, `${label} — units`, 4);
    const rateTyped = (c.rate ?? "").toString().trim();
    if (!units && !rateTyped) return null; // the whole group was left empty
    if (!units) throw new OpeningRefused(`${label}: enter how many units`);
    if (!cur) throw new OpeningRefused(`${label}: choose the currency`);
    if (cur === base) throw new OpeningRefused(`${label}: rupees go in the rupee boxes, not here`);
    if (!active.has(cur)) throw new OpeningRefused(`${label}: the company does not deal in ${cur}`);
    // rule 3 — the rate is typed, every time; an empty box is never filled in for them
    const rate = amount(rateTyped, `${label} — rate`, 6);
    if (!rate) throw new OpeningRefused(`${label}: type the rate it is carried at`);
    return { currency: cur, units, rate };
  };
  const handOver = currencyLine(input.handOver, "Currency to hand over");
  const depOwed = currencyLine(input.depositorOwed, "Depositor's currency");

  if (!owes && !ahead && !handOver && !depOwed) throw new OpeningRefused("Type at least one amount");
  if ((owes || ahead || handOver) && !party.is_client) throw new OpeningRefused(`${party.full_name} is not a client`);
  if (depOwed && !party.is_depositor) throw new OpeningRefused(`${party.full_name} is not a depositor`);

  // rule 2 — the opening must be the oldest thing on the party's account
  const asOn = await asOnDate(tx);
  const first = await firstEntry(tx, partyId);
  if (first && first < asOn.date) {
    throw new OpeningRefused(
      `${party.full_name} already has entries from ${fmt(first)}, and an opening balance must be older than all of them. ` +
      `The opening date is ${fmt(asOn.date)}` +
      (asOn.source === "books-start" ? " (the books start date in Company settings)." : ". Set a books start date of " + fmt(first) + " or earlier in Company settings."));
  }

  // the lines — party side first, Opening Balance Equity balances it to the paisa
  const pid = partyId;
  const lines: Line[] = [];
  let dr = 0, cr = 0;
  if (owes) {
    lines.push({ account_code: "CLIENT-REC", party_id: pid, currency: base, fx_amount: owes, rate: "1", inr_amount: rupees(paise(owes)), dc: "D", remarks: "owed to us on the first day" });
    dr += paise(owes);
  }
  if (ahead) {
    lines.push({ account_code: "CLIENT-REC", party_id: pid, currency: base, fx_amount: ahead, rate: "1", inr_amount: rupees(paise(ahead)), dc: "C", remarks: "paid ahead before the first day" });
    cr += paise(ahead);
  }
  if (handOver) {
    const p = valueOf(handOver.units, handOver.rate);
    lines.push({ account_code: "CLIENT-CUR-PAY", party_id: pid, currency: handOver.currency, fx_amount: handOver.units, rate: handOver.rate, inr_amount: rupees(p), dc: "C", remarks: "currency still to hand over" });
    cr += p;
  }
  if (depOwed) {
    const p = valueOf(depOwed.units, depOwed.rate);
    lines.push({ account_code: "DEP-PAY", party_id: pid, currency: depOwed.currency, fx_amount: depOwed.units, rate: depOwed.rate, inr_amount: rupees(p), dc: "C", remarks: "owed to the depositor on the first day" });
    cr += p;
  }
  const net = dr - cr;
  if (net !== 0) {
    lines.push({ account_code: "OB-EQUITY", currency: base, fx_amount: rupees(Math.abs(net)), rate: "1", inr_amount: rupees(Math.abs(net)), dc: net > 0 ? "C" : "D" });
  }
  if (lines.length < 2) throw new OpeningRefused("Type at least one amount");

  const note = (input.note ?? "").toString().trim().slice(0, 200);
  const [r] = await tx<{ v: { id: string; voucher_no: string; duplicate: boolean } }[]>`
    select ex.fn_post_voucher(${tx.json({
      type: "JOURNAL",
      date: asOn.date,
      party_id: pid,
      narration: `Opening balance — ${party.full_name}${note ? ` · ${note}` : ""}`,
      reference_no: OPENING_REFERENCE,
      client_ref: ref,
      lines,
    } as never)}) as v`;
  return { id: String(r.v.id), voucherNo: r.v.voucher_no, date: asOn.date, duplicate: !!r.v.duplicate };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmt(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** True for a voucher this module posted. */
export const isPartyOpeningRef = (clientRef: string | null | undefined) => !!clientRef && clientRef.startsWith(OPENING_REF_PREFIX);

// ------------------------------------------------------------------ the party insert
// Shared by every way a party is added: the Parties form and API (services/parties.ts) and
// "add a party with its opening balance" below, which inserts the party and posts its opening
// in one transaction. It lives here, not in a file of its own, so the scenario script can still
// load this one file with plain node.

export type NewParty = {
  partyCode?: string | null;
  fullName: string;
  partyForm: "INDIVIDUAL" | "BUSINESS";
  isDepositor: boolean;
  isClient: boolean;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  nationality?: string | null;
  idProofType?: string | null;
  idProofNumber?: string | null;
  gstin?: string | null;
  notes?: string | null;
  isActive?: boolean;
};

/**
 * Insert a party; the code is generated (P-00001) when not given. The digits are compared as
 * numbers: compared as text, "5" beats "00006" and a company with codes of mixed widths got
 * a code that already existed.
 */
export async function insertParty(tx: Tx, d: NewParty): Promise<{ id: string; partyCode: string }> {
  if (!d.isClient && !d.isDepositor) throw new Error("A party must be a depositor, a client, or both");
  const [{ code }] = await tx<{ code: string }[]>`
    select 'P-' || lpad((coalesce(max(nullif(regexp_replace(party_code, '\\D', '', 'g'), '')::numeric), 0) + 1)::text, 5, '0') as code
      from ex.party`;
  const [row] = await tx<{ id: string; party_code: string }[]>`
    insert into ex.party (party_code, full_name, party_form, is_depositor, is_client, phone, email, address, city,
                          nationality, id_proof_type, id_proof_number, gstin, notes, is_active)
    values (${d.partyCode || code}, ${d.fullName}, ${d.partyForm}, ${d.isDepositor}, ${d.isClient}, ${d.phone ?? null},
            ${d.email ?? null}, ${d.address ?? null}, ${d.city ?? null}, ${d.nationality ?? null}, ${d.idProofType ?? null},
            ${d.idProofNumber ?? null}, ${d.gstin ?? null}, ${d.notes ?? null}, ${d.isActive ?? true})
    returning id, party_code`;
  return { id: String(row.id), partyCode: row.party_code };
}

// ------------------------------------------------------------------ new party with its opening

/** What the New party form sends for the opening — the party is not there yet, so no id. */
export type NewPartyOpening = Omit<PartyOpeningInput, "partyId">;

const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === "";
const blankLine = (c: CurrencyLine | null | undefined) => !c || (blank(c.units) && blank(c.rate));

/** True when nothing was typed — the section was opened and left empty, which means "no opening". */
export function openingIsEmpty(o: NewPartyOpening | null | undefined): boolean {
  return !o || (blank(o.owesUsInr) && blank(o.paidAheadInr) && blankLine(o.handOver) && blankLine(o.depositorOwed));
}

/**
 * Add a party and post its opening in the caller's one transaction. Every rule of
 * postPartyOpening applies; if any refuses, the error rolls the whole transaction back and the
 * party is not added either — nothing half-saved.
 *
 * Idempotent by the opening's nonce: the same attempt sent twice (a double tap, a retry after a
 * dropped connection) finds the party it already made and returns that, instead of adding a
 * second client with the same name.
 */
export async function createPartyWithOpening(
  tx: Tx,
  party: NewParty,
  opening: NewPartyOpening,
): Promise<{ id: string; partyCode: string; opening: { id: string; voucherNo: string; date: string }; duplicate: boolean }> {
  const nonce = (opening.nonce ?? "").toString().trim();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(nonce)) throw new OpeningRefused("Please try again");
  if (openingIsEmpty(opening)) throw new OpeningRefused("Nothing was entered for the opening balance");

  // client_ref is party-opening:<partyId>:<nonce>; the nonce never contains ':'
  const [again] = await tx<{ party_id: string; party_code: string; id: string; voucher_no: string; d: string }[]>`
    select p.id::text as party_id, p.party_code, v.id::text as id, v.voucher_no, to_char(v.voucher_date, 'YYYY-MM-DD') as d
      from ex.voucher v
      join ex.party p on p.id = split_part(v.client_ref, ':', 2)::bigint
     where v.client_ref like ${OPENING_REF_PREFIX + "%"} and split_part(v.client_ref, ':', 3) = ${nonce}
     limit 1`;
  if (again) {
    return { id: again.party_id, partyCode: again.party_code, opening: { id: again.id, voucherNo: again.voucher_no, date: again.d }, duplicate: true };
  }

  const made = await insertParty(tx, party);
  const posted = await postPartyOpening(tx, { ...opening, partyId: Number(made.id), nonce });
  return { ...made, opening: { id: posted.id, voucherNo: posted.voucherNo, date: posted.date }, duplicate: false };
}
