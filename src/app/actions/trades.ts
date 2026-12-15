"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fieldErrors, optText, runAction, type ActionState } from "@/lib/action";
import { formatQty } from "@/lib/money";
import { requireSession } from "@/lib/session";
import {
  calcTrade, chooseQuote, postCompanyOpening, postDrawerTransfer, postPartyCurrencyOpening, postTrade, savePartyOpenings,
  type OpeningLine, type PartyOpeningLine, type TradeInput, type TradeKind, type Via,
} from "@/server/services/trades";

const cur = z.string().trim().regex(/^[A-Za-z]{3}$/, "Choose the currency").transform((v) => v.toUpperCase());
const amt = (label: string) => z.string().trim().transform((v) => v.replace(/,/g, ""))
  .refine((v) => /^\d{1,12}(\.\d{1,4})?$/.test(v) && Number(v) > 0, `${label}: enter an amount greater than 0`);
const optRate = z.string().trim().optional().transform((v) => (v ? v.replace(/,/g, "") : null))
  .refine((v) => v === null || (/^\d{1,9}(\.\d{1,12})?$/.test(v) && Number(v) > 0), "Rate: enter a number greater than 0");
const via = z.enum(["CASH", "BANK", "ACCOUNT"]);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date");

const Trade = z.object({
  partyId: z.coerce.number().int().positive("Choose the party"),
  date,
  // left out by the entry page: the database names the entry from what was received and given
  kind: z.enum(["DEPOSIT", "WITHDRAWAL", "EXCHANGE", "PURCHASE", "SALE", "RECEIPT", "PAYMENT"]).optional(),
  inCurrency: cur, inAmount: amt("Received"), inVia: via, inRate: optRate, inPerBase: optRate,
  outCurrency: cur, outAmount: amt("Given"), outVia: via, outRate: optRate, outPerBase: optRate,
  referenceNo: optText(60), narration: optText(300), clientRef: optText(80),
});

const inputOf = (d: z.infer<typeof Trade>): TradeInput => ({
  partyId: d.partyId, date: d.date, kind: (d.kind as TradeKind | undefined) ?? null,
  in: { currency: d.inCurrency, amount: d.inAmount, via: d.inVia as Via, rate: d.inRate, perBase: d.inPerBase },
  out: { currency: d.outCurrency, amount: d.outAmount, via: d.outVia as Via, rate: d.outRate, perBase: d.outPerBase },
  referenceNo: d.referenceNo, narration: d.narration, clientRef: d.clientRef,
});

const refresh = () => { for (const p of ["/entry", "/books", "/home", "/money", "/dashboard", "/vouchers", "/parties", "/opening"]) revalidatePath(p); };
const tail = (no: string) => no.split("/").slice(-2).join("/");
const kindWord: Record<string, string> = { DEPOSIT: "Deposit", WITHDRAWAL: "Withdrawal", EXCHANGE: "Exchange", PURCHASE: "Purchase", SALE: "Sale", RECEIPT: "Receipt", PAYMENT: "Payment" };

/** Works the entry out and returns the figures for the preview strip. Posts nothing. */
export async function previewTradeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await requireSession();
    const v = Trade.safeParse(Object.fromEntries(fd));
    if (!v.success) return { error: v.error.issues[0]?.message };
    const c = await calcTrade(s, inputOf(v.data));
    return { ok: true, data: {
      base: c.base, inValue: c.in.value, outValue: c.out.value, costRate: c.out.costRate, soldRate: c.out.soldRate,
      crossRate: c.crossRate, profit: c.profit, profitCurrency: c.profitCurrency, holds: c.out.holds ?? "", outVia: c.out.via,
      valuedAtCost: c.valuedAtCost ? "1" : "", inCarriedRate: c.inCarriedRate ?? "", inRate: c.in.rate,
      outCurrency: c.out.currency, inCurrency: c.in.currency, outAmount: c.out.amount, inAmount: c.in.amount,
    } };
  });
}

/** The entry form's "which way round is this rate typed?" — kept for the company the first time it is answered. */
export async function chooseQuoteAction(currency: string, dir: "unit" | "base"): Promise<void> {
  try {
    if (!/^[A-Z]{3}$/.test(currency) || (dir !== "unit" && dir !== "base")) return;
    await chooseQuote(await requireSession(), { currency, dir });
  } catch { /* the choice still holds on this computer */ }
}

export async function postTradeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await requireSession();
    const v = Trade.safeParse(Object.fromEntries(fd));
    if (!v.success) return { fieldErrors: fieldErrors(v.error), error: v.error.issues[0]?.message };
    const d = v.data;
    const r = await postTrade(s, inputOf(d));
    refresh();
    if (r.duplicate) return { ok: true, message: `Already saved as ${tail(r.voucherNo)}.` };
    const p = Number(r.profit);
    const pl = p > 0 ? ` Profit ${formatQty(r.profit)} on ${r.profitCurrency}.` : p < 0 ? ` Loss ${formatQty(String(-p))} on ${r.profitCurrency}.` : "";
    const word = kindWord[r.kind] ?? "Entry";
    const where = (v: string) => (v === "CASH" ? "Cash" : v === "BANK" ? "Bank" : "the party's account");
    if (d.inCurrency === d.outCurrency) {
      // one currency, in or out, against the party's account
      const now = d.inVia === "ACCOUNT" ? `paid from ${where(d.outVia)}` : `received in ${where(d.inVia)}`;
      return { ok: true, message: `${word} saved (${tail(r.voucherNo)}): ${formatQty(d.inAmount)} ${d.inCurrency} ${now}.${pl}` };
    }
    return { ok: true, message: `${word} saved (${tail(r.voucherNo)}): received ${formatQty(d.inAmount)} ${d.inCurrency} (${where(d.inVia)}), gave ${formatQty(d.outAmount)} ${d.outCurrency} (${where(d.outVia)}).${pl}` };
  });
}

const Move = z.object({
  currency: cur, amount: amt("Amount"), from: z.enum(["CASH", "BANK"]), date,
  referenceNo: optText(60), narration: optText(300), clientRef: optText(80),
});

export async function postDrawerTransferAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await requireSession();
    const v = Move.safeParse(Object.fromEntries(fd));
    if (!v.success) return { fieldErrors: fieldErrors(v.error), error: v.error.issues[0]?.message };
    const d = v.data;
    const to = d.from === "CASH" ? "BANK" : "CASH";
    const r = await postDrawerTransfer(s, { currency: d.currency, from: d.from, to, amount: d.amount, date: d.date, narration: d.narration, referenceNo: d.referenceNo, clientRef: d.clientRef });
    refresh();
    return { ok: true, message: `${formatQty(d.amount)} ${d.currency} moved from ${d.from === "CASH" ? "Cash" : "Bank"} to ${to === "CASH" ? "Cash" : "Bank"} (${tail(r.voucherNo)}).` };
  });
}

/** Rows arrive as cur_0, via_0, amount_0, rate_0 … — empty rows are skipped. */
function rowsOf(fd: FormData) {
  const out: Array<Record<string, string>> = [];
  for (let i = 0; i < 60; i++) {
    const g = (k: string) => { const v = fd.get(`${k}_${i}`); return typeof v === "string" ? v.trim().replace(/,/g, "") : ""; };
    if (!fd.has(`cur_${i}`)) break;
    if (!g("amount")) continue;
    out.push({ currency: g("cur").toUpperCase(), via: g("via"), side: g("side"), amount: g("amount"), rate: g("rate"), perBase: g("perBase") });
  }
  return out;
}
const numOk = (v: string, dp: number) => new RegExp(`^\\d{1,12}(\\.\\d{1,${dp}})?$`).test(v) && Number(v) > 0;

export async function postCompanyOpeningAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await requireSession();
    const d = String(fd.get("date") ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return { error: "Choose the date the books start" };
    const rows = rowsOf(fd);
    if (rows.length === 0) return { error: "Enter at least one amount. A company that starts with nothing needs no opening entry." };
    const lines: OpeningLine[] = [];
    for (const r of rows) {
      if (!numOk(r.amount, 4)) return { error: `${r.currency}: enter an amount greater than 0` };
      if (r.rate && !numOk(r.rate, 12)) return { error: `${r.currency}: enter the rate as a number` };
      if (r.perBase && !numOk(r.perBase, 12)) return { error: `${r.currency}: enter the rate as a number` };
      if (r.via !== "CASH" && r.via !== "BANK") return { error: `${r.currency}: say Cash or Bank` };
      lines.push({ currency: r.currency, via: r.via, amount: r.amount, rate: r.rate || null, perBase: r.perBase || null });
    }
    const r = await postCompanyOpening(s, { date: d, lines, clientRef: String(fd.get("clientRef") ?? "") || null });
    refresh();
    return { ok: true, message: `Opening balance posted (${tail(r.voucherNo)}), worth ${formatQty(r.total)} in the books.` };
  });
}

export async function postPartyCurrencyOpeningAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await requireSession();
    const partyId = Number(fd.get("partyId"));
    if (!Number.isInteger(partyId) || partyId <= 0) return { error: "Choose the party" };
    const d = String(fd.get("date") ?? "");
    const rows = rowsOf(fd);
    if (rows.length === 0) return { error: "Enter at least one amount" };
    const lines: PartyOpeningLine[] = [];
    for (const r of rows) {
      if (!numOk(r.amount, 4)) return { error: `${r.currency}: enter an amount greater than 0` };
      if (r.rate && !numOk(r.rate, 12)) return { error: `${r.currency}: enter the rate as a number` };
      if (r.side !== "OWES_US" && r.side !== "WE_OWE") return { error: `${r.currency}: say who owes whom` };
      lines.push({ currency: r.currency, amount: r.amount, side: r.side, rate: r.rate || null });
    }
    const r = await postPartyCurrencyOpening(s, { partyId, date: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null, lines, nonce: String(fd.get("nonce") ?? "") || null });
    refresh();
    revalidatePath(`/parties/${partyId}`);
    return { ok: true, message: `Opening balance posted (${tail(r.voucherNo)}).` };
  });
}

/* ---------------------------------------------------------------------------------------------
 * Party openings from the opening sheet, the party page and the New party form. The screen sends
 * one JSON field, `payload`: { items: [{ partyId, date, lines }], reason?, nonce }.
 * ------------------------------------------------------------------------------------------- */
const numStr = (dp: number) => z.string().trim().transform((v) => v.replace(/,/g, "")).refine((v) => new RegExp(`^\\d{1,12}(\\.\\d{1,${dp}})?$`).test(v) && Number(v) > 0, "Enter a number greater than 0");
const OpeningLineIn = z.object({
  currency: cur, side: z.enum(["OWES_US", "WE_OWE"]), amount: numStr(4),
  rate: numStr(12).nullish(), perBase: numStr(12).nullish(),
});
const OpeningDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date").nullish();
const OpeningPayload = z.object({
  items: z.array(z.object({ partyId: z.coerce.number().int().positive(), date: OpeningDate, lines: z.array(OpeningLineIn).max(30) })).min(1, "Nothing to save").max(300),
  reason: z.string().trim().max(300).nullish(),
  nonce: z.string().trim().max(60).nullish(),
});
const NewPartyOpeningPayload = z.object({ date: OpeningDate, lines: z.array(OpeningLineIn).min(1).max(30), nonce: z.string().trim().max(60).nullish() });

/** Parses the New party form's `currencyOpening` field; null when it is absent or has no lines. */
export async function parseNewPartyOpening(raw: unknown) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let j: unknown;
  try { j = JSON.parse(raw); } catch { return null; }
  if (!j || typeof j !== "object" || !Array.isArray((j as { lines?: unknown }).lines) || (j as { lines: unknown[] }).lines.length === 0) return null;
  const v = NewPartyOpeningPayload.safeParse(j);
  if (!v.success) return { error: `Opening balance — ${v.error.issues[0]?.message ?? "check the amounts and rates"}` } as const;
  return { data: v.data } as const;
}

export async function savePartyOpeningsAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await requireSession();
    let j: unknown;
    try { j = JSON.parse(String(fd.get("payload") ?? "")); } catch { return { error: "Nothing to save." }; }
    const v = OpeningPayload.safeParse(j);
    if (!v.success) return { error: v.error.issues[0]?.message ?? "Check the amounts and rates." };
    const saved = await savePartyOpenings(s, { items: v.data.items.map((i) => ({ partyId: i.partyId, date: i.date ?? null, lines: i.lines })), reason: v.data.reason ?? null, nonce: v.data.nonce ?? null });
    refresh();
    revalidatePath("/parties/opening");
    for (const r of saved) revalidatePath(`/parties/${r.partyId}`);
    const posted = saved.filter((r) => !r.removed && !r.changed).length, changed = saved.filter((r) => r.changed && !r.removed).length, removed = saved.filter((r) => r.removed).length;
    const parts = [posted && `${posted} posted`, changed && `${changed} changed`, removed && `${removed} removed`].filter(Boolean);
    const only = saved.length === 1 && saved[0].voucherNo ? ` (${tail(saved[0].voucherNo)})` : "";
    return { ok: true, message: `Opening balance: ${parts.join(", ") || "already saved"}${only}.` };
  });
}
