import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { cache } from "react";
import { bookMoney, quotesFor, type BookMoney, type Num, type Quotes } from "@/lib/money";

/**
 * The book currency of the company being served, for code that runs on the server.
 *
 * Every page and every server action begins with requireSession(), which looks the company's
 * book currency up and puts it here. After that anything rendering or composing a message can
 * write money without being handed the currency:
 *
 *   fmB(total)          ₹11,87,500.00   or   AED 1,187,500.00
 *   T("Receive ₹")      Receive ₹       or   Receive AED
 *
 * It is kept in two request-scoped places and never in a module variable, because one server
 * process serves many companies at once:
 *   · React's cache() — one object per render of a page, shared by every server component in it;
 *   · AsyncLocalStorage — one object per server action or route handler wrapped in withBook().
 * Client components cannot read either: they use useBook() from components/book.tsx.
 */

type Slot = { code: string; inverse: string[] };
const perRender = cache((): Slot => ({ code: "INR", inverse: [] }));
const perCall = new AsyncLocalStorage<Slot>();

/** `inverse` — the currencies this company quotes as "units per 1 book currency" (0028). */
export function setBook(code: string | null | undefined, inverse: readonly string[] = []): void {
  const c = (code ?? "INR").trim().toUpperCase() || "INR";
  const inv = inverse.map((x) => x.trim().toUpperCase());
  const r = perRender(); r.code = c; r.inverse = inv;
  const st = perCall.getStore();
  if (st) { st.code = c; st.inverse = inv; }
}

/** the currencies quoted the other way round — handed to <BookProvider> by the portal layout */
export function bookInverse(): string[] {
  return perCall.getStore()?.inverse ?? perRender().inverse;
}

export function bookCode(): string {
  return perCall.getStore()?.code ?? perRender().code;
}

/** Run a server action or a route handler with its own book-currency slot. */
export function withBook<R>(fn: () => Promise<R>): Promise<R> {
  return perCall.run({ code: "INR", inverse: [] }, fn);
}

export const bk = (): BookMoney => bookMoney(bookCode());
/** an amount in this company's book currency */
export const fmB = (v: Num, opts?: { decimals?: number; symbol?: boolean }): string => bk().fm(v, opts);
/** wording written for rupees, said in this company's book currency */
export const T = (s: string): string => bk().txt(s);
/** how this company quotes its currencies: qt().label("USD"), qt().show(rate, "USD") … */
export const qt = (): Quotes => quotesFor(bookCode(), bookInverse());
