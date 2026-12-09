import Decimal from "decimal.js";

/**
 * Money helpers. Amounts arrive from Postgres as strings (numeric) and are
 * handled with decimal.js — never with JS floating point.
 * The authoritative maths (stock, average cost, profit) lives in Postgres functions;
 * these helpers are for display and live previews on forms.
 */

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type Num = Decimal.Value;

export const D = (v: Num) => new Decimal(v);

/** Indian grouping: 12,44,437.75 */
function groupIndian(intPart: string): string {
  if (intPart.length <= 3) return intPart;
  const last3 = intPart.slice(-3);
  let rest = intPart.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) parts.unshift(rest);
  return `${parts.join(",")},${last3}`;
}

/** Western grouping for currency quantities: 12,450.00 */
function groupWestern(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function formatINR(v: Num, opts: { decimals?: number; symbol?: boolean } = {}): string {
  const { decimals = 2, symbol = true } = opts;
  const d = D(v).toDecimalPlaces(decimals);
  const neg = d.isNegative() && !d.isZero();
  const [i, f] = d.abs().toFixed(decimals).split(".");
  return `${neg ? "-" : ""}${symbol ? "₹" : ""}${groupIndian(i)}${f ? `.${f}` : ""}`;
}

/**
 * How one company's book currency is written.
 *
 * The books of a desk in India are in rupees, and the whole desk was first written for that:
 * "₹", lakh-crore commas, "Receive ₹", "No rupees are paid now". A company whose books are
 * kept in another currency gets the three-letter code and thousands commas instead — the code
 * and not "$", because a money-changer handles several kinds of dollar.
 *
 *   bookMoney("INR").fm("1187500")  →  ₹11,87,500.00
 *   bookMoney("AED").fm("1187500")  →  AED 1,187,500.00
 *   bookMoney("AED").txt("Receive ₹")              →  Receive AED
 *   bookMoney("AED").txt("No rupees are paid now") →  No AED are paid now
 *
 * For INR every function returns exactly what the desk has always shown.
 */
export type BookMoney = {
  /** the ISO code: INR, AED, USD… */
  code: string;
  /** what stands inside labels: "₹", or the code */
  sign: string;
  /** what goes directly in front of a number: "₹", or the code and a space */
  pre: string;
  isINR: boolean;
  /** an amount in the book currency */
  fm: (v: Num, opts?: { decimals?: number; symbol?: boolean }) => string;
  /** wording written for rupees ("₹", "rupees"), said in this currency */
  txt: (s: string) => string;
};

const NBSP = "\u00a0";
const books = new Map<string, BookMoney>();

const ONE_OF: Record<string, string> = { are: "is", were: "was", have: "has", go: "goes", come: "comes", move: "moves", sit: "sits" };
export function bookMoney(code: string | null | undefined = "INR"): BookMoney {
  const c = (code ?? "INR").trim().toUpperCase() || "INR";
  const hit = books.get(c);
  if (hit) return hit;
  const b: BookMoney = c === "INR"
    ? { code: c, sign: "₹", pre: "₹", isINR: true, fm: formatINR, txt: (s) => s }
    : {
        code: c, sign: c, pre: c + NBSP, isINR: false,
        fm: (v, opts = {}) => {
          const { decimals = 2, symbol = true } = opts;
          const d = D(v).toDecimalPlaces(decimals);
          const neg = d.isNegative() && !d.isZero();
          const [i, f] = d.abs().toFixed(decimals).split(".");
          return `${neg ? "-" : ""}${symbol ? c + NBSP : ""}${groupWestern(i)}${f ? `.${f}` : ""}`;
        },
        txt: (s) => s
          .replace(/₹\s?(?=\d)/g, c + NBSP)          // ₹500 → AED 500
          .replace(/₹/g, c)                           // Receive ₹ → Receive AED · (₹) → (AED)
          // a code reads as one thing, where "rupees" read as many: keep the sentence grammatical
          .replace(/\b(?:([Tt])hese )?[Rr]upees (are|were|have|go|come|move|sit)\b/g,
            (_m, t: string | undefined, v: string) => `${t ? `${t}his ` : ""}${c} ${ONE_OF[v]}`)
          .replace(/\b([Tt])hese rupees\b/g, (_m, t: string) => `${t}his ${c}`)
          .replace(/\b([Aa]) rupee\b/g, (_m, a: string) => `${a}${/^[AEIO]/.test(c) ? "n" : ""} ${c}`)
          .replace(/\b[Rr]upees?\b/g, c),             // rupees received → AED received
      };
  books.set(c, b);
  return b;
}

export function formatQty(v: Num, decimals = 2): string {
  const d = D(v).toDecimalPlaces(decimals);
  const neg = d.isNegative() && !d.isZero();
  const [i, f] = d.abs().toFixed(decimals).split(".");
  return `${neg ? "-" : ""}${groupWestern(i)}${f ? `.${f}` : ""}`;
}

/**
 * A rate, shown as it was typed: at least two decimals, at most six, trailing zeros dropped.
 * 86 reads 86.00, 1.08 reads 1.08, 95.308448 reads 95.308448 — a person never loses a digit
 * they entered, and never has to read six zeros they did not.
 */
export function formatRate(v: Num, min = 2, max = 6): string {
  const s = D(v).toDecimalPlaces(max).toFixed(max);
  const [i, f = ""] = s.split(".");
  const trimmed = f.replace(/0+$/, "");
  return `${i}.${trimmed.length >= min ? trimmed : trimmed.padEnd(min, "0")}`;
}

// ------------------------------------------------------------------ quoted rates (0028)
// A rate is stored as "book currency per 1 unit", to 12 decimals. A desk quotes some currencies
// the other way round — with books in USD nobody says "0.009881 USD per rupee", they say
// "101.20 rupees to the dollar". ex.company_currency.quote_inverse records which way each
// currency is quoted; what is stored never changes direction, only what is typed and shown.
//
// One rule, used by every screen and by the server: the value of a line is
//     round(units × stored rate, 2)
// and the stored rate is the quote itself, or 1 ÷ quote to 12 decimals. Because the preview on
// the screen and the posting in the database both go through the same stored rate, the figure
// the operator sees is always the figure that is posted.
export const RATE_DP = 12;

/** the quote as typed → the rate that is stored (book currency per 1 unit) */
export function quoteToRate(quote: Num, inverse: boolean): Decimal {
  const q = D(quote);
  if (!inverse) return q.toDecimalPlaces(RATE_DP);
  return q.isZero() ? D(0) : D(1).div(q).toDecimalPlaces(RATE_DP);
}

/** book-currency value of `units` at a typed quote */
export function quoteValue(units: Num, quote: Num, inverse: boolean): Decimal {
  return D(units).times(quoteToRate(quote, inverse)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/**
 * a stored rate → the figure the desk quotes.
 *
 * Turning 1 ÷ quote back into the quote can only be as exact as the twelve decimals kept: a
 * rupee at 0.009881422925 has ten digits that mean something, a rupiah at 0.000061535621 only
 * eight. The quote is therefore given to one digit fewer than the stored rate carries (and never
 * more than `maxDp` decimals), so 101.20 comes back as 101.20 and 16250.75 as 16250.75 — not
 * with a tail of arithmetic noise.
 */
export function rateToQuote(rate: Num, inverse: boolean, maxDp = 6): Decimal {
  const r = D(rate);
  if (!inverse) return r;
  if (r.isZero() || r.isNegative()) return D(0);
  const q = D(1).div(r);
  const carried = RATE_DP + r.e + 1;                    // significant digits in the stored rate
  const whole = Math.max(q.e + 1, 0);                   // digits before the quote's decimal point
  const dp = Math.max(0, Math.min(maxDp, carried - 1 - whole));
  return q.toDecimalPlaces(dp);
}

/** "INR per 1 USD", or the other way round for a currency quoted inversely */
export function quoteLabel(book: string, currency: string, inverse: boolean): string {
  return inverse ? `${currency} per 1 ${book}` : `${book} per 1 ${currency}`;
}

/**
 * How one company quotes its currencies — built from the book currency and the list of
 * currencies quoted the other way round. Pure, so the server (lib/book.ts) and the browser
 * (components/book.tsx) share it.
 */
export type Quotes = {
  /** is this currency quoted as "units per 1 book currency"? */
  inv: (currency: string | null | undefined) => boolean;
  /** the words that go over a rate box */
  label: (currency: string) => string;
  /** typed quote → the stored rate, as the string a form posts ("" while nothing usable is typed) */
  toRate: (quote: string, currency: string) => string;
  /** typed quote → the stored rate as a number, for a preview */
  rateNum: (quote: string, currency: string) => number;
  /**
   * a stored rate → the quote, formatted for a screen. `avg` marks a figure worked out from a
   * balance (value ÷ units) rather than typed: for a currency quoted the other way round it is
   * shown to four decimals, because the paise lost in the value would otherwise show as noise.
   */
  show: (rate: Num | null | undefined, currency: string, opts?: { avg?: boolean }) => string;
  /** a stored rate → the quote as a plain figure for an input box */
  plain: (rate: Num | null | undefined, currency: string) => string;
  /** a figure worked out by the desk (total ÷ units) → the stored-rate string */
  fromNumber: (rate: number) => string;
};

export function quotesFor(book: string, inverse: readonly string[]): Quotes {
  const set = new Set(inverse.map((c) => c.trim().toUpperCase()));
  const inv = (c: string | null | undefined) => !!c && set.has(c.trim().toUpperCase());
  const clean = (q: string) => q.replace(/,/g, "").trim();
  const usable = (q: string) => /^\d*\.?\d+$|^\d+\.$/.test(q) && Number(q) > 0;
  const trim = (d: Decimal) => d.toFixed(RATE_DP).replace(/\.?0+$/, "");
  const toRate = (quote: string, currency: string) => {
    const q = clean(quote);
    if (!usable(q)) return q;                         // let the server say what is wrong with it
    return trim(quoteToRate(q, inv(currency)));
  };
  return {
    inv,
    label: (c) => quoteLabel(book === "INR" ? "₹" : book, c, inv(c)),
    toRate,
    rateNum: (quote, currency) => { const r = Number(toRate(quote, currency)); return Number.isFinite(r) ? r : 0; },
    show: (rate, c, opts) => {
      if (rate == null || rate === "" || !Number.isFinite(Number(rate))) return "";
      return formatRate(rateToQuote(rate, inv(c), inv(c) && opts?.avg ? 4 : 6));
    },
    plain: (rate, c) => (rate == null || rate === "" ? "" : rateToQuote(rate, inv(c)).toString()),
    fromNumber: (rate) => (Number.isFinite(rate) && rate > 0 ? trim(D(rate.toPrecision(15))) : ""),
  };
}

/** quantity × rate, rounded to paise */
export function amount(quantity: Num, rate: Num): Decimal {
  return D(quantity).mul(rate).toDecimalPlaces(2);
}

/** New weighted-average cost after buying `buyQty` at `buyRate` on top of `qty` at `avg`. */
export function weightedAverage(qty: Num, avg: Num, buyQty: Num, buyRate: Num): Decimal {
  const q = D(qty).plus(buyQty);
  if (q.isZero()) return D(0);
  return D(qty).mul(avg).plus(D(buyQty).mul(buyRate)).div(q).toDecimalPlaces(6);
}

/** Gross profit on a sale at `rate` of `quantity` held at average cost `avg`. */
export function saleProfit(quantity: Num, rate: Num, avg: Num): Decimal {
  return amount(quantity, rate).minus(amount(quantity, avg));
}

/** Is `rate` within ±tolerancePct of `standard`? */
export function withinTolerance(rate: Num, standard: Num, tolerancePct: Num): boolean {
  const s = D(standard);
  if (s.isZero()) return false;
  return D(rate).minus(s).abs().div(s).mul(100).lte(tolerancePct);
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below100(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
}
function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", r ? below100(r) : ""].filter(Boolean).join(" ");
}

/** Indian-system words for a rupee amount: "Rupees Two Lakh Nine Thousand Six Hundred Twenty-Five and Fifty Paise only". */
export function amountInWords(v: Num): string {
  const d = D(v).abs().toDecimalPlaces(2);
  let rupees = d.floor().toNumber();
  const paise = d.minus(d.floor()).mul(100).toNumber();
  if (rupees === 0 && paise === 0) return "Rupees Zero only";
  const parts: string[] = [];
  const crore = Math.floor(rupees / 10_000_000);
  rupees %= 10_000_000;
  const lakh = Math.floor(rupees / 100_000);
  rupees %= 100_000;
  const thousand = Math.floor(rupees / 1000);
  rupees %= 1000;
  if (crore) parts.push(`${crore >= 1000 ? amountInWords(crore).replace(/^Rupees | only$/g, "") : below1000(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (rupees) parts.push(below1000(rupees));
  const r = parts.length ? `Rupees ${parts.join(" ")}` : "Rupees Zero";
  return `${r}${paise ? ` and ${below100(paise)} Paise` : ""} only`;
}
