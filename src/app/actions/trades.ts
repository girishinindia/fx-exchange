"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fieldErrors, optText, runAction, type ActionState } from "@/lib/action";
import { formatQty } from "@/lib/money";
import { requireSession } from "@/lib/session";
import {
  calcTrade, postCompanyOpening, postDrawerTransfer, postPartyCurrencyOpening, postTrade,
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
      outCurrency: c.out.currency, inCurrency: c.in.currency, outAmount: c.out.amount, inAmount: c.in.amount,
    } };
  });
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
      if (r.via !== "CASH" && r.via !== "BANK") return { error: `${r.currency}: say Cash or Bank` };
      lines.push({ currency: r.currency, via: r.via, amount: r.amount, rate: r.rate || null });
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
