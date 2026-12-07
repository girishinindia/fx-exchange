import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { cache } from "react";
import { bookMoney, type BookMoney, type Num } from "@/lib/money";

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

const perRender = cache(() => ({ code: "INR" }));
const perCall = new AsyncLocalStorage<{ code: string }>();

export function setBook(code: string | null | undefined): void {
  const c = (code ?? "INR").trim().toUpperCase() || "INR";
  perRender().code = c;
  const st = perCall.getStore();
  if (st) st.code = c;
}

export function bookCode(): string {
  return perCall.getStore()?.code ?? perRender().code;
}

/** Run a server action or a route handler with its own book-currency slot. */
export function withBook<R>(fn: () => Promise<R>): Promise<R> {
  return perCall.run({ code: "INR" }, fn);
}

export const bk = (): BookMoney => bookMoney(bookCode());
/** an amount in this company's book currency */
export const fmB = (v: Num, opts?: { decimals?: number; symbol?: boolean }): string => bk().fm(v, opts);
/** wording written for rupees, said in this company's book currency */
export const T = (s: string): string => bk().txt(s);
