"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { chooseQuoteAction, savePartyOpeningsAction } from "@/app/actions/trades";
import { useFormAction } from "@/components/useFormAction";
import { Icon, Note, cn } from "@/components/ui";
import type { ActionState } from "@/lib/action";
import { fmtDate } from "@/lib/format";
import { formatQty } from "@/lib/money";
import type { CurrencyChoice, OpeningSheet, PostedOpening } from "@/server/services/trades";

/**
 * Party opening balances — what a party owed us, or we owed the party, on the day the books
 * began. One line per currency; a party may have as many lines as it has currencies, some owed
 * to us and some owed by us.
 *
 *   OpeningRows        the lines of one party (also used by the New party form)
 *   PartyOpeningSheet  one party or every party on one sheet; posts the new openings and changes
 *                      posted ones (the old voucher is reversed with the reason typed, and the
 *                      corrected one posted in its place)
 *
 * A rate is typed for each line in another currency and is what that balance is carried at.
 * A currency the company has not switched on yet can be chosen by an Administrator; it is
 * switched on, with its Cash and Bank, when the opening is saved.
 */
/** dir "": nobody has said which way round this currency's rate is typed — the line asks before it takes a rate */
export type Row = { currency: string; side: "OWES_US" | "WE_OWE"; amount: string; rate: string; dir: "unit" | "base" | "" };

const num = (v: string) => { const n = Number(String(v).replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const clean = (v: string) => v.replace(/,/g, "").trim();
const fieldCls = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-200";
const rateCls = "w-full rounded-lg border-2 border-amber-400 bg-amber-50 px-2.5 py-2 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-200 placeholder:text-amber-700/60";
const selCls = "w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm";

export const rowValue = (r: Row, base: string) => (r.currency === base ? num(r.amount) : num(r.rate) > 0 && r.dir ? (r.dir === "unit" ? num(r.amount) * num(r.rate) : num(r.amount) / num(r.rate)) : 0);
export const rowReady = (r: Row, base: string) => num(r.amount) > 0 && (r.currency === base || (num(r.rate) > 0 && r.dir !== ""));
export const rowFilled = (r: Row) => num(r.amount) > 0;
/** What the server takes for one line. */
export const lineOf = (r: Row, base: string) => ({
  currency: r.currency, side: r.side, amount: clean(r.amount),
  rate: r.currency !== base && r.dir === "unit" ? clean(r.rate) : null,
  perBase: r.currency !== base && r.dir === "base" ? clean(r.rate) : null,
});
export const rowsOfPosted = (o: PostedOpening): Row[] => o.lines.map((l) => ({ currency: l.currency, side: l.side, amount: l.amount, rate: l.rate ?? "", dir: "unit" }));
/** The direction a currency's rate is typed in: the company's choice, or "" (ask) when none has been made. */
const picked: Record<string, "unit" | "base"> = {};   // answered on this page since it was loaded
const dirOf = (currency: string, base: string, currencies?: CurrencyChoice[]): Row["dir"] => {
  if (currency === base || !currencies) return "unit";
  if (picked[currency]) return picked[currency];
  const c = currencies.find((x) => x.code === currency);
  return c?.quote === undefined ? "unit" : c.quote ?? "";
};
export const newRow = (currency: string, base?: string, currencies?: CurrencyChoice[]): Row => ({ currency, side: "OWES_US", amount: "", rate: "", dir: dirOf(currency, base ?? currency, currencies) });

export function OpeningRows({ rows, onChange, base, currencies, name }: { rows: Row[]; onChange: (r: Row[]) => void; base: string; currencies: CurrencyChoice[]; name: string }) {
  const set = (i: number, patch: Partial<Row>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const used = new Set(rows.map((r) => r.currency));
  const next = currencies.find((c) => c.enabled && !used.has(c.code)) ?? currencies.find((c) => !used.has(c.code));
  const on = currencies.filter((c) => c.enabled), off = currencies.filter((c) => !c.enabled);
  return (
    <div className="space-y-2">
      {rows.map((r, i) => {
        const isNew = !currencies.find((c) => c.code === r.currency)?.enabled;
        return (
          <div key={i} className="grid grid-cols-2 items-center gap-2 md:grid-cols-[7.5rem_11rem_1fr_1.2fr_8rem_2rem]">
            <select aria-label="Currency" value={r.currency} onChange={(e) => set(i, { currency: e.target.value, rate: "", dir: dirOf(e.target.value, base, currencies) })} className={selCls}>
              {on.map((c) => <option key={c.code} value={c.code} disabled={used.has(c.code) && c.code !== r.currency}>{c.code}</option>)}
              {off.length > 0 && <optgroup label="Switch on a new currency">{off.map((c) => <option key={c.code} value={c.code} disabled={used.has(c.code) && c.code !== r.currency}>{c.code} — {c.name}</option>)}</optgroup>}
            </select>
            <select aria-label="Which way" value={r.side} onChange={(e) => set(i, { side: e.target.value as Row["side"] })}
              className={cn(selCls, r.side === "OWES_US" ? "text-emerald-700" : "text-rose-700")}>
              <option value="OWES_US">{name} owes us</option>
              <option value="WE_OWE">We owe {name}</option>
            </select>
            <input aria-label="Amount" inputMode="decimal" autoComplete="off" value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} placeholder="amount" className={fieldCls} />
            {r.currency === base ? <span className="hidden text-right text-xs text-slate-400 md:block">no rate needed</span> : r.dir === "" ? (
              <div className="flex items-center gap-1" data-choose-quote>
                {(["base", "unit"] as const).map((d) => (
                  <button key={d} type="button" onClick={() => { picked[r.currency] = d; set(i, { dir: d, rate: "" }); void chooseQuoteAction(r.currency, d); }}
                    className="flex-1 whitespace-nowrap rounded-lg border-2 border-amber-400 bg-amber-50 px-2 py-1.5 text-xs font-bold tabular-nums text-amber-900 hover:bg-amber-100">
                    {d === "base" ? `1 ${base} = ? ${r.currency}` : `1 ${r.currency} = ? ${base}`}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <span className="whitespace-nowrap text-[11px] text-slate-500">1 {r.dir === "unit" ? r.currency : base} =</span>
                <input aria-label="Rate" inputMode="decimal" autoComplete="off" value={r.rate} onChange={(e) => set(i, { rate: e.target.value })} placeholder="type the rate" className={rateCls} />
                <span className="text-[11px] text-slate-500">{r.dir === "unit" ? base : r.currency}</span>
                <button type="button" title="Quote it the other way round" onClick={() => set(i, { dir: r.dir === "unit" ? "base" : "unit", rate: "" })} className="rounded border border-slate-200 px-1.5 py-1 text-xs text-slate-500 hover:bg-slate-50"><Icon name="fa-right-left" /></button>
              </div>
            )}
            <span className="text-right text-xs tabular-nums text-slate-600">
              {rowValue(r, base) > 0 ? `${formatQty(String(rowValue(r, base)))} ${base}` : "·"}
              {isNew && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-800">new</span>}
            </span>
            <button type="button" title="Remove this line" onClick={() => onChange(rows.filter((_r, k) => k !== i))} className="text-slate-400 hover:text-rose-600"><Icon name="fa-xmark" /></button>
          </div>
        );
      })}
      {next && (
        <button type="button" onClick={() => onChange([...rows, newRow(next.code, base, currencies)])} className="text-xs font-semibold text-sky-700 hover:underline">
          <Icon name="fa-plus" className="mr-1" />Add a currency
        </button>
      )}
    </div>
  );
}

type Block = { rows: Row[]; editing: boolean };

export function PartyOpeningSheet({ sheet, today, single }: { sheet: OpeningSheet; today: string; single?: boolean }) {
  const router = useRouter();
  const [state, onSubmit, pending] = useFormAction<ActionState>(savePartyOpeningsAction, {});
  const first = (p: OpeningSheet["parties"][number]): Block => ({ rows: p.opening ? rowsOfPosted(p.opening) : single ? [newRow(sheet.base)] : [], editing: false });
  const [blocks, setBlocks] = useState<Record<string, Block>>(() => Object.fromEntries(sheet.parties.map((p) => [p.id, first(p)])));
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState("");
  // after a save the page comes back with the posted openings; show those, not what was typed
  const stamp = sheet.parties.map((p) => `${p.id}:${p.opening?.voucherId ?? ""}`).join(",");
  const [seen, setSeen] = useState(stamp);
  if (seen !== stamp) { setSeen(stamp); setBlocks(Object.fromEntries(sheet.parties.map((p) => [p.id, first(p)]))); setReason(""); }
  useEffect(() => { if (state.ok) router.refresh(); }, [state, router]);

  const patch = (id: string, b: Partial<Block>) => setBlocks((all) => ({ ...all, [id]: { ...all[id], ...b } }));
  const items = useMemo(() => sheet.parties.flatMap((p) => {
    const b = blocks[p.id];
    if (!b) return [];
    const filled = b.rows.filter(rowFilled);
    if (p.opening ? !b.editing : filled.length === 0) return [];
    return [{ partyId: Number(p.id), date: p.opening && b.editing ? p.opening.date : date, lines: filled.map((r) => lineOf(r, sheet.base)), ready: filled.every((r) => rowReady(r, sheet.base)) }];
  }), [blocks, sheet, date]);
  const changing = sheet.parties.some((p) => p.opening && blocks[p.id]?.editing);
  const missingRate = items.some((i) => !i.ready);
  const canSave = items.length > 0 && !missingRate && (!changing || reason.trim().length >= 3);
  let owes = 0, owed = 0;
  for (const p of sheet.parties) for (const r of blocks[p.id]?.rows ?? []) { const v = rowValue(r, sheet.base); if (r.side === "OWES_US") owes += v; else owed += v; }
  const payload = JSON.stringify({ items: items.map((i) => ({ partyId: i.partyId, date: i.date, lines: i.lines })), reason: changing ? reason.trim() : null, nonce: "" });

  return (
    <form className="space-y-4" onSubmit={(e) => {
      // a fresh reference for each press, so a slow connection cannot post an opening twice
      const ref = `os-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const el = e.currentTarget.elements.namedItem("payload");
      if (el instanceof HTMLInputElement) el.value = JSON.stringify({ ...JSON.parse(payload), nonce: ref });
      onSubmit(e);
    }}>
      <input type="hidden" name="payload" defaultValue={payload} />
      {sheet.parties.some((p) => !p.opening) && <label className="block w-48">
        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">{single ? "As on" : "New openings as on"}</span>
        <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
      </label>}

      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
        {sheet.parties.map((p) => {
          const b = blocks[p.id] ?? { rows: [], editing: false };
          const locked = !!p.opening && !b.editing;
          return (
            <div key={p.id} className="space-y-2 p-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {!single && <a href={`/parties/${p.id}`} className="font-semibold text-sky-800 hover:underline">{p.name}</a>}
                {!single && <span className="text-xs text-slate-400">{p.code}</span>}
                {p.opening && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">posted · {p.opening.voucherNo.split("/").slice(-2).join("/")} · {fmtDate(p.opening.date)}</span>}
                {p.opening && sheet.mayChange && (
                  <button type="button" className="text-xs font-semibold text-sky-700 hover:underline"
                    onClick={() => patch(p.id, b.editing ? { editing: false, rows: rowsOfPosted(p.opening!) } : { editing: true })}>
                    {b.editing ? "Leave it as it was" : "Change"}
                  </button>
                )}
                {!p.opening && b.rows.length === 0 && <span className="text-xs text-slate-400">no opening balance</span>}
              </div>
              {locked ? (
                <div className="flex flex-wrap gap-2 text-sm">
                  {p.opening!.lines.map((l) => (
                    <span key={l.currency} className={cn("rounded-lg px-2.5 py-1 tabular-nums", l.side === "OWES_US" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800")}>
                      {l.side === "OWES_US" ? "owes us" : "we owe"} <b>{formatQty(l.amount)} {l.currency}</b>{l.currency !== sheet.base && l.rate ? <span className="text-xs opacity-70"> @ {formatQty(l.rate, 6)}</span> : null}
                    </span>
                  ))}
                </div>
              ) : (
                <OpeningRows rows={b.rows} onChange={(rows) => patch(p.id, { rows })} base={sheet.base} currencies={sheet.currencies} name={p.name} />
              )}
              {p.opening && b.editing && b.rows.filter(rowFilled).length === 0 && <p className="text-xs text-rose-700">With no lines, this party&rsquo;s opening balance is removed.</p>}
            </div>
          );
        })}
        {sheet.parties.length === 0 && <p className="p-4 text-sm text-slate-500">No parties yet. Add a party first.</p>}
      </div>

      {changing && (
        <label className="block max-w-xl">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Why is the posted opening being changed? *</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Wrong amount typed · balance confirmed with the party" className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
          <span className="mt-1 block text-xs text-slate-500">The old opening voucher is reversed with this reason and the corrected one is posted. Both stay on record.</span>
        </label>
      )}
      {missingRate && <Note tone="amber" icon="fa-triangle-exclamation">Type the rate for every line in another currency — it is what that balance is carried at in the books.</Note>}
      {state.error && <Note tone="rose" icon="fa-circle-exclamation">{state.error}</Note>}
      {state.ok && <Note tone="emerald" icon="fa-circle-check">{state.message}</Note>}
      {!(single && sheet.parties.every((p) => p.opening && !blocks[p.id]?.editing)) && <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-600">
          Parties owe us <b className="text-emerald-700">{formatQty(String(owes))}</b> · we owe parties <b className="text-rose-700">{formatQty(String(owed))}</b> · {sheet.base}, at the rates typed
        </p>
        <button type="submit" disabled={pending || !canSave} className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
          <Icon name="fa-check" className="mr-1" />{pending ? "Posting…" : single ? (changing ? "Save the corrected opening" : "Post opening balance") : `Post ${items.length || ""} opening${items.length === 1 ? "" : "s"}`.replace("  ", " ")}
        </button>
      </div>}
    </form>
  );
}
