"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { bookMoney, quotesFor, type BookMoney, type Quotes } from "@/lib/money";

/**
 * The company's book currency, for client components.
 *
 * The portal layout wraps every page in <BookProvider code="AED">; a client component then
 * writes money with
 *
 *   const B = useBook();
 *   B.fm(total)   B.sign   B.txt("Receive ₹")
 *
 * A context and not a variable, so the server's first render of a page and the browser's
 * agree, and two companies being served at once never see each other's currency.
 */
const BookContext = createContext<{ code: string; inverse: string[] }>({ code: "INR", inverse: [] });

export function BookProvider({ code, inverse = [], children }: { code: string; inverse?: string[]; children: ReactNode }) {
  const key = inverse.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the list's contents
  const value = useMemo(() => ({ code, inverse }), [code, key]);
  return <BookContext.Provider value={value}>{children}</BookContext.Provider>;
}

export function useBook(): BookMoney {
  return bookMoney(useContext(BookContext).code);
}

/**
 * How this company quotes each currency (0028). A rate box shows and takes the quote the desk
 * says out loud — "101.20 INR per 1 USD" — and posts the stored rate through a hidden field:
 *
 *   const Q = useQuotes();
 *   <Label>{Q.label(cur)}</Label>
 *   <input value={typed} … />
 *   <input type="hidden" name="rate" value={Q.toRate(typed, cur)} />
 */
export function useQuotes(): Quotes {
  const { code, inverse } = useContext(BookContext);
  return useMemo(() => quotesFor(code, inverse), [code, inverse]);
}
