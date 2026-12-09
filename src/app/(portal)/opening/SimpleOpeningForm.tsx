"use client";

import { useState } from "react";
import { postSimpleOpeningAction } from "@/app/actions/opening";
import { useFormAction } from "@/components/useFormAction";
import { Field, Icon, Note } from "@/components/ui";
import type { ActionState } from "@/lib/action";
import { useBook } from "@/components/book";
import { quoteValue } from "@/lib/money";

const n = (v: string) => (v && !Number.isNaN(Number(v)) ? Number(v) : 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

export type OpeningAccount = { code: string; name: string; group: string };

/**
 * The company's opening balance, the way an accountant brings it from the old books: what it
 * held (cash, bank, each currency, other assets) on the debit side, what it owed (loans, other
 * payables) and its capital on the credit side — and the two totals must agree before anything
 * is posted.
 *
 * The Capital Account is the balancing figure when its box is left empty. An accountant who has
 * the figure in the old books types it; if the two sides then differ the page says by how much
 * and will not post, because a difference in opening balances means something is still missing.
 *
 * What each client and depositor owed or was owed is entered per party (People → Opening
 * balances); what is already posted there is counted here, so the picture is whole.
 *
 * Foreign currency needs the rate it was acquired at — that is what it will cost when a deal
 * sells it. Nothing is filled in.
 */
export function SimpleOpeningForm({
  currencies, accounts, baseCurrency, primaryCurrency, today, parties,
}: {
  /** the foreign currencies the company deals in; inverse = quoted as units per 1 book currency */
  currencies: { code: string; name: string; inverse: boolean }[];
  /** book-currency accounts an opening can be put on: cash, bank, other assets, loans, capital accounts */
  accounts: OpeningAccount[];
  baseCurrency: string; primaryCurrency: string; today: string;
  /** party openings already posted: what parties owe us (Dr) and what we owe them (Cr) */
  parties?: { dr: string; cr: string } | null;
}) {
  const B = useBook();
  const [state, onSubmit, pending] = useFormAction<ActionState>(postSimpleOpeningAction, {});
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [rates, setRates] = useState<Record<string, string>>({});
  const [capital, setCapital] = useState("");

  const ordered = [...currencies].sort((a, b) => (a.code === primaryCurrency ? 0 : 1) - (b.code === primaryCurrency ? 0 : 1) || a.code.localeCompare(b.code));
  const cur = ordered.map((c) => {
    const amount = n(amounts[c.code] ?? ""), quote = n(rates[c.code] ?? "");
    return { ...c, amount, quote, worth: amount > 0 && quote > 0 ? quoteValue(amount, quote, c.inverse).toNumber() : 0, missingRate: amount > 0 && quote <= 0 };
  });
  const isDr = (g: string) => g === "CASH_BANK" || g === "OTHER_ASSET";
  const drAccts = accounts.filter((a) => isDr(a.group)), crAccts = accounts.filter((a) => !isDr(a.group));
  const acctAmount = (code: string) => n(amounts[`acct:${code}`] ?? "");

  const pDr = Number(parties?.dr ?? 0), pCr = Number(parties?.cr ?? 0);
  const totalDr = r2(drAccts.reduce((a, x) => a + acctAmount(x.code), 0) + cur.reduce((a, c) => a + c.worth, 0) + pDr);
  const otherCr = r2(crAccts.reduce((a, x) => a + acctAmount(x.code), 0) + pCr);
  const balancing = r2(totalDr - otherCr);                    // what the Capital Account must be
  const typed = capital.trim() !== "";
  const cap = typed ? n(capital) : balancing;
  const totalCr = r2(otherCr + cap);
  const short = r2(totalDr - totalCr);                        // > 0: the credit side is short
  const tallied = Math.abs(short) < 0.005;
  const anything = drAccts.concat(crAccts).some((a) => acctAmount(a.code) > 0) || cur.some((c) => c.amount > 0);
  const blocked = cur.some((c) => c.missingRate);

  const box = "w-36 rounded-lg border border-slate-200 px-2.5 py-1.5 text-right text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-200";
  const acctRow = (a: OpeningAccount, i: number, side: "Dr" | "Cr") => (
    <tr key={a.code} className="border-t border-sky-50">
      <td className="px-4 py-2">
        <input type="hidden" name={`acct.${a.code}.code`} value={a.code} />
        <span className="font-semibold text-slate-800">{a.name}</span>
        {a.group === "OTHER_ASSET" && <span className="ml-2 text-[11px] text-slate-400">other asset</span>}
        {a.group === "OTHER_LIABILITY" && <span className="ml-2 text-[11px] text-slate-400">loan / other payable</span>}
        {a.group === "EQUITY" && <span className="ml-2 text-[11px] text-slate-400">capital</span>}
      </td>
      <td className="px-2 py-2 text-xs font-semibold text-slate-500">{side}</td>
      <td className="px-4 py-2 text-right">
        <input name={`acct.${a.code}.amount`} inputMode="decimal" placeholder="0.00" aria-label={`${a.name} — amount`}
          value={amounts[`acct:${a.code}`] ?? ""} onChange={(e) => setAmounts({ ...amounts, [`acct:${a.code}`]: e.target.value })} className={box} />
      </td>
      <td className="px-4 py-2 text-right text-slate-300">—</td>
      <td className="px-4 py-2 text-right tabular-nums text-slate-700">{acctAmount(a.code) > 0 ? B.fm(acctAmount(a.code)) : <span className="text-slate-300">—</span>}</td>
    </tr>
  );
  const head = (label: string, hint: string) => (
    <tr className="border-t border-sky-100 bg-sky-50/70">
      <td colSpan={5} className="px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{label} <span className="font-normal normal-case text-slate-400">— {hint}</span></td>
    </tr>
  );

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {state.error && <Note tone="rose" icon="fa-circle-exclamation"><span className="whitespace-pre-line">{state.error}</span></Note>}
      {state.ok && <Note tone="emerald" icon="fa-circle-check">{state.message}</Note>}

      <div className="grid md:grid-cols-2 gap-3">
        <Field label="As at" name="date" type="date" required defaultValue={today} hint="The day the company starts on FX Desk." />
        <Field label="Note" name="narration" placeholder="Opening balance as at 1 April 2026" />
      </div>

      <div className="overflow-x-auto rounded-xl border border-sky-100">
        <table className="w-full min-w-[680px] text-sm">
          <thead className="bg-sky-50/70">
            <tr>
              {["Account", "Dr / Cr", "Amount", "Rate", `Value (${baseCurrency})`].map((h, i) => (
                <th key={h} className={`px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500 ${i > 1 ? "text-right" : "text-left"}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {head("Assets", "what the company held on that day")}
            {drAccts.map((a, i) => acctRow(a, i, "Dr"))}
            {cur.map((c, i) => (
              <tr key={c.code} className="border-t border-sky-50">
                <td className="px-4 py-2">
                  <input type="hidden" name={`row.${i}.currency`} value={c.code} />
                  <span className="font-semibold text-slate-800">Cash/Bank — {c.code}</span>
                  <span className="ml-2 text-xs text-slate-500">{c.name}</span>
                  {c.code === primaryCurrency && <span className="ml-2 text-[11px] text-slate-400">dealing</span>}
                </td>
                <td className="px-2 py-2 text-xs font-semibold text-slate-500">Dr</td>
                <td className="px-4 py-2 text-right">
                  <input name={`row.${i}.amount`} inputMode="decimal" placeholder="0.00" aria-label={`${c.code} — units`}
                    value={amounts[c.code] ?? ""} onChange={(e) => setAmounts({ ...amounts, [c.code]: e.target.value })} className={box} />
                </td>
                <td className="px-4 py-2 text-right">
                  <input name={`row.${i}.rate`} inputMode="decimal" placeholder={c.inverse ? `${c.code} per 1 ${baseCurrency}` : `${baseCurrency} per 1 ${c.code}`}
                    aria-label={c.inverse ? `${c.code} per 1 ${baseCurrency}` : `${baseCurrency} per 1 ${c.code}`}
                    value={rates[c.code] ?? ""} onChange={(e) => setRates({ ...rates, [c.code]: e.target.value })}
                    className={`w-36 rounded-lg border px-2.5 py-1.5 text-right text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-200 ${c.missingRate ? "border-amber-400 bg-amber-50" : "border-slate-200"}`} />
                  <div className="mt-0.5 text-[10px] text-slate-400">{c.inverse ? `${c.code} per 1 ${baseCurrency}` : `${baseCurrency} per 1 ${c.code}`}</div>
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-slate-700">{c.worth > 0 ? B.fm(c.worth) : <span className="text-slate-300">—</span>}</td>
              </tr>
            ))}
            {parties && pDr > 0 && (
              <tr className="border-t border-sky-50 text-slate-600">
                <td className="px-4 py-2">Parties owe us <span className="text-xs text-slate-400">— party openings already posted</span></td>
                <td className="px-2 py-2 text-xs font-semibold text-slate-500">Dr</td><td colSpan={2} />
                <td className="px-4 py-2 text-right tabular-nums">{B.fm(pDr)}</td>
              </tr>
            )}
            {head("Liabilities and capital", "what the company owed, and its own capital")}
            {crAccts.map((a, i) => acctRow(a, i, "Cr"))}
            {parties && pCr > 0 && (
              <tr className="border-t border-sky-50 text-slate-600">
                <td className="px-4 py-2">We owe parties <span className="text-xs text-slate-400">— party openings already posted</span></td>
                <td className="px-2 py-2 text-xs font-semibold text-slate-500">Cr</td><td colSpan={2} />
                <td className="px-4 py-2 text-right tabular-nums">{B.fm(pCr)}</td>
              </tr>
            )}
            <tr className="border-t border-sky-50 bg-emerald-50/40">
              <td className="px-4 py-2">
                <span className="font-semibold text-slate-800">Capital Account</span>
                <span className="ml-2 text-[11px] text-slate-500">{typed ? "as in your old books" : "the balancing figure — or type the figure from your old books"}</span>
              </td>
              <td className="px-2 py-2 text-xs font-semibold text-slate-500">{cap >= 0 ? "Cr" : "Dr"}</td>
              <td className="px-4 py-2 text-right">
                <input name="capital" inputMode="decimal" placeholder={anything ? Math.abs(balancing).toFixed(2) : "0.00"} aria-label="Capital Account — amount"
                  value={capital} onChange={(e) => setCapital(e.target.value)} className={box} />
              </td>
              <td className="px-4 py-2 text-right text-slate-300">—</td>
              <td className="px-4 py-2 text-right font-semibold tabular-nums text-slate-800">{anything || typed ? B.fm(Math.abs(cap)) : <span className="text-slate-300">—</span>}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-200 font-bold">
              <td className="px-4 py-2.5" colSpan={2}>Total Dr <span className="tabular-nums">{B.fm(cap < 0 ? r2(totalDr - cap) : totalDr)}</span></td>
              <td className="px-4 py-2.5 text-right" colSpan={3}>Total Cr <span className="tabular-nums">{B.fm(cap < 0 ? otherCr : totalCr)}</span></td>
            </tr>
          </tfoot>
        </table>
      </div>

      {anything && (tallied ? (
        <Note tone="emerald" icon="fa-circle-check">
          <b>Tallied</b> — both sides {B.fm(cap < 0 ? r2(totalDr - cap) : totalDr)}.{" "}
          {!typed && <>The Capital Account takes {B.fm(Math.abs(balancing))} {balancing >= 0 ? "Cr" : "Dr"}: what the company held and was owed, less what it owed.</>}
        </Note>
      ) : (
        <Note tone="rose" icon="fa-triangle-exclamation">
          <b>Not tallied</b> — the {short > 0 ? "credit" : "debit"} side is {B.fm(Math.abs(short))} short. Something from the old books is still missing,
          or a figure is wrong. Correct it, or{" "}
          <button type="button" onClick={() => setCapital("")} className="font-semibold underline">let the Capital Account take the balance</button>.
        </Note>
      ))}
      {blocked && (
        <Note tone="amber" icon="fa-triangle-exclamation">
          Foreign currency needs the rate it was acquired at. It is not a valuation for today — it is what that currency will cost when a deal sells it, so it has to be what you actually paid.
        </Note>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending || !anything || blocked || !tallied}
          className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
          <Icon name={pending ? "fa-spinner fa-spin" : "fa-flag-checkered"} />Open the books with this
        </button>
        <span className="text-xs text-slate-500">
          Posted once, then locked. {!anything && "If the company starts with nothing, there is nothing to post — go straight to Deposits."}
        </span>
      </div>
    </form>
  );
}
