import { describe, expect, it } from "vitest";
import { quoteLabel, quoteToRate, quoteValue, quotesFor, rateToQuote } from "@/lib/money";

/**
 * 0028 — a rate is stored as "book currency per 1 unit" to 12 decimals; a currency may be typed
 * and shown the other way round. The client's case: books in USD, a rupee balance of 10,00,000
 * at 101.20 rupees to the dollar must come to USD 9,881.42 — it was refused when the rate was
 * kept to six decimals (10,00,000 × 0.009881 = 9,881.00).
 */
describe("quoted rates", () => {
  it("values the client's rupees in dollars to the cent", () => {
    expect(quoteToRate("101.20", true).toFixed(12)).toBe("0.009881422925");
    expect(quoteValue("1000000", "101.20", true).toFixed(2)).toBe("9881.42");
    // the six-decimal rate that used to be stored gave the wrong value
    expect(quoteValue("1000000", "0.009881", false).toFixed(2)).toBe("9881.00");
  });

  it("leaves a currency quoted the usual way exactly as typed", () => {
    expect(quoteToRate("86.125", false).toString()).toBe("86.125");
    expect(quoteValue("1000", "86.125", false).toFixed(2)).toBe("86125.00");
    expect(rateToQuote("86.125", false).toString()).toBe("86.125");
  });

  it("gives back the quote that was typed — strong currency or weak", () => {
    for (const q of ["101.20", "83.4567", "0.55", "278.15", "1", "3.6725", "7.10", "155.25", "16250.75", "0.0125", "1350.5"]) {
      expect(rateToQuote(quoteToRate(q, true), true).toNumber()).toBe(Number(q));
    }
  });

  it("shows a rate worked out from a balance without arithmetic noise", () => {
    const Q = quotesFor("USD", ["INR", "AED"]);
    // 5,445.88 ÷ 20,000 AED: the two decimals of the value cannot carry six decimals of rate
    expect(Q.show(5445.88 / 20000, "AED")).toBe("3.672501");
    expect(Q.show(5445.88 / 20000, "AED", { avg: true })).toBe("3.6725");
    expect(Q.show(9881.42 / 1000000, "INR", { avg: true })).toBe("101.20");
    // a currency quoted the usual way is untouched
    expect(Q.show("1.085", "EUR", { avg: true })).toBe("1.085");
    expect(Q.show(null, "INR")).toBe("");
  });

  it("previews exactly what will be posted — value = round(units × stored rate, 2)", () => {
    const Q = quotesFor("USD", ["INR"]);
    const stored = Q.toRate("101.20", "INR");
    expect(stored).toBe("0.009881422925");
    expect(Math.round(1000000 * Number(stored) * 100) / 100).toBe(quoteValue("1000000", "101.20", true).toNumber());
    expect(Q.rateNum("101.20", "INR")).toBe(0.009881422925);
  });

  it("knows which currencies are quoted the other way round, and says so on the box", () => {
    const Q = quotesFor("USD", ["INR", "aed "]);
    expect(Q.inv("INR")).toBe(true);
    expect(Q.inv("AED")).toBe(true);
    expect(Q.inv("EUR")).toBe(false);
    expect(Q.label("INR")).toBe("INR per 1 USD");
    expect(Q.label("EUR")).toBe("USD per 1 EUR");
    expect(quotesFor("INR", []).label("USD")).toBe("₹ per 1 USD");
    expect(quoteLabel("USD", "INR", false)).toBe("USD per 1 INR");
    expect(Q.show("0.009881422925", "INR")).toBe("101.20");
    expect(Q.show("1.08", "EUR")).toBe("1.08");
    expect(Q.plain("0.009881422925", "INR")).toBe("101.2");
    expect(Q.plain("0.000061535621", "IDR")).toBe("0.000061535621");
  });

  it("passes on what it cannot read, so the server can refuse it by name", () => {
    const Q = quotesFor("USD", ["INR"]);
    expect(Q.toRate("", "INR")).toBe("");
    expect(Q.toRate("abc", "INR")).toBe("abc");
    expect(Q.toRate("0", "INR")).toBe("0");
    expect(Q.rateNum("abc", "INR")).toBe(0);
    expect(Q.toRate("1,01.20", "INR")).toBe("0.009881422925");      // a comma typed from habit is dropped
    expect(Q.toRate("86.5", "EUR")).toBe("86.5");
  });

  it("turns a total typed instead of a rate into a rate that gives the total back", () => {
    const Q = quotesFor("USD", ["INR"]);
    const rate = Q.fromNumber(9881.42 / 1000000);
    expect(Math.round(1000000 * Number(rate) * 100) / 100).toBe(9881.42);
    const third = Q.fromNumber(1000 / 3);
    expect(Math.round(3 * Number(third) * 100) / 100).toBe(1000);
    expect(Q.fromNumber(0)).toBe("");
    expect(Q.fromNumber(Number.NaN)).toBe("");
  });
});
