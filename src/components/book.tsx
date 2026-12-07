"use client";

import { createContext, useContext, type ReactNode } from "react";
import { bookMoney, type BookMoney } from "@/lib/money";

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
const BookContext = createContext<string>("INR");

export function BookProvider({ code, children }: { code: string; children: ReactNode }) {
  return <BookContext.Provider value={code}>{children}</BookContext.Provider>;
}

export function useBook(): BookMoney {
  return bookMoney(useContext(BookContext));
}
