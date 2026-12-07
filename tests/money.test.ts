import { describe, expect, it } from "vitest";
import { amount, amountInWords, bookMoney, formatINR, formatQty, saleProfit, weightedAverage, withinTolerance } from "@/lib/money";

describe("formatINR", () => {
  it("uses Indian grouping", () => {
    expect(formatINR("1244437.75")).toBe("₹12,44,437.75");
    expect(formatINR(209625)).toBe("₹2,09,625.00");
    expect(formatINR("999")).toBe("₹999.00");
    expect(formatINR("10000000")).toBe("₹1,00,00,000.00");
  });
  it("handles negatives, zero and options", () => {
    expect(formatINR("-41250")).toBe("-₹41,250.00");
    expect(formatINR(0)).toBe("₹0.00");
    expect(formatINR("-0.001")).toBe("₹0.00");
    expect(formatINR("186400", { decimals: 0 })).toBe("₹1,86,400");
    expect(formatINR("150000", { symbol: false })).toBe("1,50,000.00");
  });
  it("rounds half up", () => {
    expect(formatINR("0.005")).toBe("₹0.01");
  });
});

describe("formatQty", () => {
  it("uses western grouping for currency quantities", () => {
    expect(formatQty("12450")).toBe("12,450.00");
    expect(formatQty("145000", 0)).toBe("145,000");
  });
});

describe("exchange maths (worked example from the build plan)", () => {
  it("amount = quantity × rate, exact to paise", () => {
    expect(amount("2500", "83.75").toFixed(2)).toBe("209375.00");
    expect(amount("0.1", "0.2").toFixed(2)).toBe("0.02"); // no float drift
  });
  it("weighted average cost after a BUY", () => {
    expect(weightedAverage("13750", "83.2522", "1200", "83.10").toFixed(4)).toBe("83.2400");
  });
  it("profit on a SELL at average cost", () => {
    expect(saleProfit("2500", "83.75", "83.24").toFixed(2)).toBe("1275.00");
  });
  it("tolerance check (±0.50%)", () => {
    expect(withinTolerance("83.75", "83.90", "0.50")).toBe(true); // −0.18%
    expect(withinTolerance("83.40", "83.90", "0.50")).toBe(false); // −0.60%
  });
});

describe("amount in words (receipts)", () => {
  it("uses the Indian system", () => {
    expect(amountInWords("209625")).toBe("Rupees Two Lakh Nine Thousand Six Hundred Twenty-Five only");
    expect(amountInWords("12345678.50")).toBe("Rupees One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight and Fifty Paise only");
    expect(amountInWords("100")).toBe("Rupees One Hundred only");
    expect(amountInWords("0.05")).toBe("Rupees Zero and Five Paise only");
    expect(amountInWords("1000000")).toBe("Rupees Ten Lakh only");
  });
});

describe("bookMoney — money in the currency the books are kept in", () => {
  it("writes an INR book exactly as before", () => {
    const b = bookMoney("INR");
    expect(b.isINR).toBe(true);
    expect(b.fm("1244437.75")).toBe(formatINR("1244437.75"));
    expect(b.fm("-41250")).toBe("-₹41,250.00");
    expect(b.fm("150000", { symbol: false })).toBe("1,50,000.00");
    expect(b.fm("186400", { decimals: 0 })).toBe("₹1,86,400");
    expect(b.txt("₹ in the drawer — rupees received, ₹500")).toBe("₹ in the drawer — rupees received, ₹500");
    expect(b.sign).toBe("₹");
    expect(b.pre).toBe("₹");
  });
  it("writes any other book with its three-letter code and western grouping", () => {
    const b = bookMoney("AED");
    expect(b.isINR).toBe(false);
    expect(b.fm("1187500")).toBe("AED\u00a01,187,500.00");
    expect(b.fm("-41250")).toBe("-AED\u00a041,250.00");
    expect(b.fm(0)).toBe("AED\u00a00.00");
    expect(b.fm("150000", { symbol: false })).toBe("150,000.00");
    expect(b.fm("186400", { decimals: 0 })).toBe("AED\u00a0186,400");
    expect(b.sign).toBe("AED");
    expect(b.pre).toBe("AED\u00a0");
  });
  it("rewrites the rupee wording of a label, and nothing else", () => {
    const b = bookMoney("usd ");
    expect(b.code).toBe("USD");
    expect(b.txt("₹ in the drawer")).toBe("USD in the drawer");
    expect(b.txt("Rate ₹83.50")).toBe("Rate USD\u00a083.50");
    expect(b.txt("Rupees received")).toBe("USD received");
    expect(b.txt("a rupee account, in rupees")).toBe("a USD account, in USD");
    expect(b.txt("Currency in, currency out")).toBe("Currency in, currency out");
  });
  it("keeps the sentence grammatical when a code stands where 'rupees' stood", () => {
    const b = bookMoney("AED");
    expect(b.txt("No rupees are paid now — it waits on Home under Pay.")).toBe("No AED is paid now — it waits on Home under Pay.");
    expect(b.txt("The rupees go out now")).toBe("The AED goes out now");
    expect(b.txt("These rupees are what settles the deposit")).toBe("This AED is what settles the deposit");
    expect(b.txt("a rupee balance")).toBe("an AED balance");
    expect(bookMoney("USD").txt("a rupee balance")).toBe("a USD balance");
    expect(b.txt("Rupees moved between two rupee accounts")).toBe("AED moved between two AED accounts");
  });
  it("falls back to INR when no code is given", () => {
    expect(bookMoney("").code).toBe("INR");
    expect(bookMoney(null as unknown as string).fm("999")).toBe("₹999.00");
  });
});
