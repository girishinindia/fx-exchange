#!/usr/bin/env node
/**
 * LOCAL ONLY. Party opening balances, run through the real code, so every figure a tester is
 * told to expect is what the screens will show.
 *
 *   node --experimental-strip-types --no-warnings scripts/party-opening-scenario.mjs --db <admin URL>
 *
 * The posting goes through src/server/party-opening-core.ts itself — the same function the
 * web grid, the party page and the phone call — so the rules proved here are the rules the
 * desk meets. Everything else (to-do, receipts, payouts, settlements) is the ledger's own.
 * Output: docs/testing/party-opening-run.txt. Leaves company C010 in place for the screens:
 * admin@opening.test / Test-Desk-2026.
 */
import { hash } from "@node-rs/argon2";
import { writeFileSync } from "node:fs";
import postgres from "postgres";
import { createPartyWithOpening, listOpenings, liveOpening, OpeningRefused, postPartyOpening } from "../src/server/party-opening-core.ts";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DB = opt("--db", process.env.DATABASE_ADMIN_URL);
if (!DB) { console.error("--db <admin URL> is required"); process.exit(2); }
if (/supabase\.(co|com)/.test(DB)) { console.error("Refusing to run the scenario against Supabase"); process.exit(2); }

const sql = postgres(DB, { prepare: false, max: 1, onnotice: () => {} });
const money = (n) => Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (no) => String(no).split("/").slice(-2).join("/");
const CODE = "C010";
const START = "2026-04-01";

const out = [];
const log = (s = "") => out.push(s);
const head = (t) => log(`\n${"=".repeat(78)}\n${t}\n${"=".repeat(78)}`);
const sub = (t) => log(`\n--- ${t} ${"-".repeat(Math.max(0, 70 - t.length))}`);
let nonceN = 0;
const nonce = () => `scenario${CODE}${++nonceN}${Date.now()}`;

// ------------------------------------------------------------------ the company, from scratch
await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [row] = await tx`select id from ex.company where code = ${CODE}`;
  if (row) {
    for (const t of ["deal_funding", "deal", "deposit", "voucher_line", "voucher", "voucher_series",
                     "fy_period", "account", "party", "user_role", "app_user", "role_permission",
                     "role", "company_currency", "login_history", "backup_log", "audit_log"]) {
      await tx`delete from ex.${tx(t)} where company_id = ${row.id}`;
    }
    await tx`delete from ex.company where id = ${row.id}`;
  }
});

const pwHash = await hash("Test-Desk-2026", { memoryCost: 19456, timeCost: 2, parallelism: 1 });
let cid, admin;
await sql.begin(async (tx) => {
  await tx`set local role ex_security`;
  [{ cid }] = await tx`select (ex.fn_register_company(${CODE}, 'Opening Test', 'Test Admin', 'admin@opening.test', ${pwHash}, 'INR', 'USD')->>'company_id')::bigint as cid`;
  await tx`set local role ex_app`;
  await tx`select set_config('app.company_id', ${String(cid)}, true)`;
  [{ admin }] = await tx`select id as admin from ex.app_user where user_type = 'ADMIN'`;
  await tx`select set_config('app.user_id', ${String(admin)}, true)`;
  await tx`select ex.fn_complete_company_setup(${tx.json({ legal_name: "Opening Test Forex", display_name: "Opening Test", primary_currency: "USD", city: "Surat" })})`;
  await tx`insert into ex.company_currency (currency_code) values ('EUR')`;
  await tx`update ex.company set books_start_date = ${START}`;
});

const t = (fn) => sql.begin(async (tx) => {
  await tx`set local role ex_app`;
  await tx`select set_config('app.company_id', ${String(cid)}, true)`;
  await tx`select set_config('app.user_id', ${String(admin)}, true)`;
  return fn(tx);
});
const call = (name, payload) => t(async (tx) => (await tx`select ex.${tx(name)}(${tx.json(payload)}) as r`)[0].r);
const open = (input) => t((tx) => postPartyOpening(tx, { nonce: nonce(), ...input }));
const refusal = async (fn) => {
  try { await fn(); return "NOT REFUSED"; }
  catch (e) { return e instanceof OpeningRefused ? e.message : `(database) ${String(e.message || e)}`; }
};

const party = {};
await t(async (tx) => {
  const mk = async (code, name) => {
    const [r] = await tx`insert into ex.party (party_code, full_name, is_depositor, is_client) values (${code}, ${name}, true, true) returning id, party_code, full_name`;
    party[name] = { ...r, id: Number(r.id) };
  };
  for (const [c, n] of [["P-00001", "Divya Travels"], ["P-00002", "Sunrise Tours"], ["P-00003", "Coral Traders"],
                        ["P-00004", "Mehta Exports"], ["P-00005", "Kiran Exports"], ["P-00006", "Ravi Tours"]]) await mk(c, n);
  await tx`insert into ex.party (party_code, full_name, is_depositor, is_client) values ('WALK-IN', 'Walk-in', true, true)`;
});

const drawers = () => t(async (tx) => tx`
  select a.code, coalesce(sum(case when l.dc = 'D' then l.fx_amount else -l.fx_amount end), 0)::text as fx
    from ex.account a left join ex.voucher_line l on l.account_id = a.id
   where a.account_group = 'CASH_BANK' group by a.code order by a.code`);
const showDrawers = (rows) => rows.map((r) => `${r.code} ${money(r.fx)}`).join("   ");
const owes = (id) => t(async (tx) => Number((await tx`select coalesce(sum(balance_inr), 0)::text as b from ex.v_party_balance where party_id = ${id} and account_group = 'RECEIVABLE'`)[0].b));
const todo = () => t(async (tx) => {
  const hand = await tx`select d.full_name, trim(d.currency_code) as c, d.fx_due::text as fx, d.inr_value::text as inr from ex.v_currency_due d where d.fx_due > 0 order by d.full_name`;
  const coll = await tx`select b.full_name, sum(b.balance_inr)::text as inr from ex.v_party_balance b where b.account_group = 'RECEIVABLE' group by b.full_name having sum(b.balance_inr) > 0 order by b.full_name`;
  const pay = await tx`select d.full_name, trim(d.currency_code) as c, d.fx_due::text as fx, d.inr_value::text as inr from ex.v_depositor_due d where d.fx_due > 0 order by d.full_name`;
  return [
    ...hand.map((r) => `  HAND OVER  ${r.full_name.padEnd(15)} ${r.c} ${money(r.fx)}  worth Rs ${money(r.inr)}`),
    ...coll.map((r) => `  COLLECT    ${r.full_name.padEnd(15)} Rs ${money(r.inr)}`),
    ...pay.map((r) => `  PAY        ${r.full_name.padEnd(15)} ${r.c} ${money(r.fx)}  carried at Rs ${money(r.inr)} (${(Number(r.inr) / Number(r.fx)).toFixed(2)} a ${r.c})`),
  ];
});

// ================================================================== the story
head("PARTY OPENING BALANCES — THE COMPANY");
log(`  company ${CODE}  Opening Test   books in INR, deals in USD, also EUR   books start ${START}`);
log(`  every party is a client and a depositor: Divya Travels, Sunrise Tours, Coral Traders,`);
log(`  Mehta Exports, Kiran Exports, Ravi Tours — and the built-in Walk-in`);

const ob = await call("fn_post_voucher", { type: "OPENING", date: START, lines: [
  { account_code: "CASH-INR", fx_amount: "300000", dc: "D" },
  { account_code: "CASH-USD", currency: "USD", fx_amount: "1500", rate: "86", dc: "D" },
  { account_code: "OB-EQUITY", fx_amount: "429000", dc: "C" },
] });
log(`\n  ${ob.voucher_no}  the company's own opening: Rs 3,00,000 in the drawer, USD 1,500 @ 86.00`);
const before = await drawers();
log(`  drawers: ${showDrawers(before)}`);

head(`STEP 1 — FOUR PARTIES, FOUR KINDS OF OPENING (all dated ${START})`);
const o1 = await open({ partyId: party["Divya Travels"].id, owesUsInr: "18400" });
log(`  ${o1.voucherNo}  Divya Travels   owes us Rs 18,400.00`);
const o2 = await open({ partyId: party["Sunrise Tours"].id, paidAheadInr: "25000" });
log(`  ${o2.voucherNo}  Sunrise Tours   paid ahead Rs 25,000.00`);
const o3 = await open({ partyId: party["Coral Traders"].id, handOver: { currency: "USD", units: "500", rate: "86" } });
log(`  ${o3.voucherNo}  Coral Traders   we still owe them USD 500.00 @ 86.00 = Rs 43,000.00`);
const o4 = await open({ partyId: party["Mehta Exports"].id, depositorOwed: { currency: "USD", units: "1000", rate: "86" } });
log(`  ${o4.voucherNo}  Mehta Exports   we owe them, as a depositor, USD 1,000.00 @ 86.00 = Rs 86,000.00`);
log(`  every one is dated ${[o1, o2, o3, o4].map((o) => o.date).every((d) => d === START) ? START : "NOT ALL ON " + START}`);

sub("the drawers did not move");
const after = await drawers();
log(`  before: ${showDrawers(before)}`);
log(`  after:  ${showDrawers(after)}   ${JSON.stringify(before) === JSON.stringify(after) ? "UNCHANGED" : "CHANGED — WRONG"}`);

sub("Home → To do, straight after");
for (const l of await todo()) log(l);
log(`  (Sunrise Tours is not on it: paid ahead is money we hold, not money owed to us)`);

sub("the grid — Party opening balances");
for (const r of await t((tx) => listOpenings(tx))) {
  const o = r.opening;
  const what = !o ? "not posted" : [
    o.owesUsInr && `owes us Rs ${money(o.owesUsInr)}`, o.paidAheadInr && `paid ahead Rs ${money(o.paidAheadInr)}`,
    ...o.handOver.map((c) => `hand over ${c.currency} ${money(c.units)} @ ${c.rate}`),
    ...o.depositorOwed.map((c) => `we owe ${c.currency} ${money(c.units)} @ ${c.rate}`),
  ].filter(Boolean).join(" · ") + `   ${short(o.voucherNo)}`;
  log(`  ${r.fullName.padEnd(15)} ${what}`);
}

head("STEP 2 — THE MONTH CARRIES ON");
const dep = await call("fn_post_deposit", { depositor_id: party["Kiran Exports"].id, date: "2026-04-02", fx_amount: "2000", rate: "86" });
log(`  02 Apr  ${dep.voucher_no}  Kiran Exports deposits USD 2,000.00 @ 86.00 — stock for the deals below`);
const d1 = await call("fn_post_deal", { client_id: party["Divya Travels"].id, date: "2026-04-05", fx_currency: "USD", fx_amount: "581.40", fx_to_inr_rate: "86", src_currency: "USD", src_amount: "581.40" });
log(`  05 Apr  ${d1.voucher_no}  Divya Travels buys USD 581.40 @ 86.00 — bill Rs 50,000.40`);
log(`          Divya now owes Rs ${money(await owes(party["Divya Travels"].id))} (18,400.00 opening + 50,000.40 deal)`);
const d2 = await call("fn_post_deal", { client_id: party["Sunrise Tours"].id, date: "2026-04-06", fx_currency: "USD", fx_amount: "200", fx_to_inr_rate: "87", src_currency: "USD", src_amount: "200" });
log(`  06 Apr  ${d2.voucher_no}  Sunrise Tours buys USD 200.00 @ 87.00 — bill Rs 17,400.00`);
const p1 = await call("fn_post_payout", { client_id: party["Coral Traders"].id, date: "2026-04-07", currency: "USD", fx_amount: "500" });
log(`  07 Apr  ${p1.voucher_no}  Coral Traders handed USD 500.00 — released Rs ${money(p1.released_inr)} at the carried 86.00, still to hand over ${money(p1.now_due_fx)}`);
const s1 = await call("fn_post_settlement", { depositor_id: party["Mehta Exports"].id, date: "2026-04-08", fx_amount: "1000", rate: "85.80" });
log(`  08 Apr  ${s1.voucher_no}  Mehta Exports paid USD 1,000.00 @ 85.80 = Rs ${money(s1.inr_amount)} — gain Rs ${money(s1.gain_inr ?? 0)} against the carried 86.00`);
const r1 = await call("fn_post_receipt", { client_id: party["Divya Travels"].id, date: "2026-04-09", inr_amount: "30000" });
log(`  09 Apr  ${r1.voucher_no}  Divya Travels pays Rs 30,000.00 (she owed Rs ${money(r1.was_owed)}) — now owes Rs ${money(r1.now_owed)}`);

sub("oldest bill first: the opening is cleared before the deal");
for (const c of await t((tx) => tx`
    select p.full_name, v.voucher_no, c.billed_inr::text as billed, c.collected_inr::text as collected
      from ex.v_deal_collection c join ex.deal d on d.id = c.deal_id join ex.voucher v on v.id = d.voucher_id join ex.party p on p.id = c.client_id
     order by c.deal_date`)) {
  log(`  ${c.full_name.padEnd(15)} ${short(c.voucher_no)}  billed Rs ${money(c.billed).padStart(10)}   collected Rs ${money(c.collected).padStart(10)}`);
}
log(`  Divya: Rs 30,000.00 paid — Rs 18,400.00 cleared the opening, Rs 11,600.00 went to the deal`);
log(`  Sunrise: the deal was collected in full out of the Rs 25,000.00 paid ahead; Rs ${money(-(await owes(party["Sunrise Tours"].id)))} still ahead`);

sub("Home → To do, after the month");
const td = await todo();
for (const l of td) log(l);
if (!td.length) log("  nothing open");

head("STEP 3 — WHAT THE SCREEN MUST REFUSE");
const refused = [
  ["a second opening for Divya Travels", () => open({ partyId: party["Divya Travels"].id, owesUsInr: "1000" })],
  ["a currency with no rate typed", () => open({ partyId: party["Ravi Tours"].id, handOver: { currency: "USD", units: "100", rate: "" } })],
  ["a currency the company does not deal in", () => open({ partyId: party["Ravi Tours"].id, handOver: { currency: "GBP", units: "100", rate: "110" } })],
  ["owes us and paid ahead, both", () => open({ partyId: party["Ravi Tours"].id, owesUsInr: "1000", paidAheadInr: "500" })],
  ["nothing typed at all", () => open({ partyId: party["Ravi Tours"].id })],
  ["an opening for Walk-in", async () => {
    const [w] = await t((tx) => tx`select id from ex.party where party_code = 'WALK-IN'`);
    return open({ partyId: Number(w.id), owesUsInr: "100" });
  }],
];
for (const [what, fn] of refused) log(`  ${what.padEnd(42)} -> ${await refusal(fn)}`);

sub("the date rule — the opening must be older than every entry");
await t((tx) => tx`update ex.company set books_start_date = '2026-04-03'`);
log(`  books start date moved to 2026-04-03; Kiran Exports has a deposit on 2026-04-02`);
log(`  -> ${await refusal(() => open({ partyId: party["Kiran Exports"].id, owesUsInr: "5000" }))}`);
await t((tx) => tx`update ex.company set books_start_date = ${START}`);
log(`  books start date back to ${START} — Kiran Exports can now be given an opening if needed`);

head("STEP 4 — A WRONG OPENING PUT RIGHT");
const w1 = await open({ partyId: party["Ravi Tours"].id, owesUsInr: "5000" });
log(`  ${w1.voucherNo}  Ravi Tours owes us Rs 5,000.00 — but it should have been Rs 7,500.00`);
const lw = await t((tx) => liveOpening(tx, party["Ravi Tours"].id));
const rev = await t(async (tx) => (await tx`select ex.fn_reverse_voucher(${Number(lw.voucherId)}::bigint, ${"typed the wrong figure"}) as r`)[0].r);
log(`  ${rev.voucher_no}  reverses ${short(w1.voucherNo)} — reason: typed the wrong figure`);
const w2 = await open({ partyId: party["Ravi Tours"].id, owesUsInr: "7500" });
log(`  ${w2.voucherNo}  Ravi Tours owes us Rs 7,500.00 — accepted, because the first one no longer counts`);
log(`  Ravi Tours owes: Rs ${money(await owes(party["Ravi Tours"].id))}`);

head("STEP 5 — A NEW CLIENT ADDED WITH THEIR OPENING, IN ONE GO");
const partyCount = () => t(async (tx) => Number((await tx`select count(*)::text as n from ex.party`)[0].n));
const nisha = { fullName: "Nisha Travels", partyForm: "BUSINESS", isClient: true, isDepositor: true, phone: "98250 22222" };
const before5 = await partyCount();
log(`  parties before: ${before5}`);
log(`  New party "Nisha Travels" with an opening of Rs 12,000.00 owed and USD 50.00 to hand over, rate left empty`);
log(`  -> ${await refusal(() => t((tx) => createPartyWithOpening(tx, nisha, { owesUsInr: "12000", handOver: { currency: "USD", units: "50", rate: "" }, nonce: nonce() })))}`);
log(`  parties after the refusal: ${await partyCount()} — the party was not added either`);
const n5 = nonce();
const made5 = await t((tx) => createPartyWithOpening(tx, nisha, { owesUsInr: "12000", nonce: n5 }));
log(`  the same, with only the rupees: ${made5.partyCode} Nisha Travels added and ${short(made5.opening.voucherNo)} posted, dated ${made5.opening.date}`);
const again5 = await t((tx) => createPartyWithOpening(tx, nisha, { owesUsInr: "12000", nonce: n5 }));
log(`  sent again with the same attempt (a double tap): ${again5.partyCode}, ${again5.duplicate ? "the party already made — nothing new" : "A SECOND PARTY"}`);
log(`  parties now: ${await partyCount()} (one more than before)   Nisha owes Rs ${money(await owes(Number(made5.id)))}`);

head("DO THE BOOKS AGREE");
const [tb] = await t((tx) => tx`select sum(debit_inr)::text as dr, sum(credit_inr)::text as cr from ex.v_trial_balance`);
log(`  trial balance  Dr Rs ${money(tb.dr)}  =  Cr Rs ${money(tb.cr)}   ${Number(tb.dr) === Number(tb.cr) ? "AGREES" : "DOES NOT AGREE"}`);
const [eq] = await t((tx) => tx`select (-coalesce(sum(case when l.dc = 'D' then l.inr_amount else -l.inr_amount end), 0))::text as b
  from ex.voucher_line l join ex.account a on a.id = l.account_id where a.code = 'OB-EQUITY'`);
log(`  Opening Balance Equity  Rs ${money(eq.b)}`);
log(`    = 4,29,000.00 company + 18,400.00 Divya − 25,000.00 Sunrise − 43,000.00 Coral − 86,000.00 Mehta + 7,500.00 Ravi + 12,000.00 Nisha`);
const eqWant = 429000 + 18400 - 25000 - 43000 - 86000 + 7500 + 12000;
log(`    = ${money(eqWant)}   ${Number(eq.b) === eqWant ? "AGREES" : "DOES NOT AGREE"}`);
const [pl] = await t((tx) => tx`select (-coalesce(sum(case when l.dc = 'D' then l.inr_amount else -l.inr_amount end), 0))::text as b
  from ex.voucher_line l join ex.account a on a.id = l.account_id where a.account_group in ('INCOME', 'ROUNDING')`);
log(`  earned so far Rs ${money(pl.b)} — Sunrise's deal at 87.00 against stock at 86.00, and Mehta paid at 85.80`);
log(`  (no opening balance is income: an opening only moves Opening Balance Equity)`);

const file = new URL("../docs/testing/party-opening-run.txt", import.meta.url).pathname;
writeFileSync(file, out.join("\n") + "\n");
await sql.end();
console.log(`Opening Test: trial balance ${Number(tb.dr) === Number(tb.cr) ? "agrees" : "DOES NOT AGREE"} -> ${file}`);
