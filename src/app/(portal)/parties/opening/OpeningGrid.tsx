"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { postPartyOpeningAction } from "@/app/actions/party-opening";
import { useFormAction } from "@/components/useFormAction";
import { Badge, Icon, cn } from "@/components/ui";
import type { ActionState } from "@/lib/action";
import { formatINR, formatQty, formatRate } from "@/lib/money";
import type { OpeningRow } from "@/server/party-opening-core";

const newNonce = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9]/g, "").slice(0, 32);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => { const [y, m, d] = iso.split("-"); return `${d} ${MONTHS[Number(m) - 1]} ${y}`; };

const box = "w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-200";
const rateBox = "w-full rounded-lg border-2 border-amber-400 bg-amber-50 px-2 py-1 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-200 placeholder:text-amber-700/60";
const pick = "w-full rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-sm";
const head = "text-[10.5px] font-semibold uppercase tracking-wide text-slate-500";

/**
 * One row per party. A posted row shows what was posted and where; an open row is a small
 * form of its own, so posting one party never touches what is typed in another.
 */
export function OpeningGrid({ rows, asOn, baseCurrency, currencies, canPost, focus }: {
  rows: OpeningRow[]; asOn: string; baseCurrency: string; currencies: string[]; canPost: boolean; focus: string | null;
}) {
  if (rows.length === 0) {
    return <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500">No parties match.</div>;
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <div className="min-w-[1080px]">
        <div className="grid grid-cols-[1.35fr_1.15fr_1.6fr_1.6fr_0.9fr] gap-3 border-b border-slate-100 bg-sky-50/70 px-4 py-2.5">
          <div className={head}>Party</div>
          <div className={head}>Rupees · {baseCurrency}</div>
          <div className={head}>Currency we still owe them, as a client</div>
          <div className={head}>Currency we owe them, as a depositor</div>
          <div className={cn(head, "text-right")}>Opening</div>
        </div>
        {rows.map((r) => (
          <Row key={r.partyId} r={r} asOn={asOn} currencies={currencies} canPost={canPost} focused={focus === r.partyId} />
        ))}
      </div>
    </div>
  );
}

function Row({ r, asOn, currencies, canPost, focused }: { r: OpeningRow; asOn: string; currencies: string[]; canPost: boolean; focused: boolean }) {
  const [state, onSubmit, pending] = useFormAction<ActionState>(postPartyOpeningAction, {});
  // one per row, for as long as the row is a form: a double click or a retry after a dropped
  // connection is the same attempt and posts once. A successful post turns the row into its
  // posted view, so the form — and this nonce — go away with it.
  const [nonce] = useState(newNonce);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focused) ref.current?.scrollIntoView({ block: "center" }); }, [focused]);

  const name = (
    <div>
      <Link href={`/parties/${r.partyId}`} className="font-semibold text-sky-700 hover:underline">{r.fullName}</Link>
      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
        {r.partyCode}
        {r.isClient && <Badge tone="sky">Client</Badge>}
        {r.isDepositor && <Badge tone="violet">Depositor</Badge>}
      </div>
      {r.firstEntry && <div className="mt-0.5 text-[11px] text-slate-400">first entry {day(r.firstEntry)}</div>}
    </div>
  );
  const rowCls = cn("grid grid-cols-[1.35fr_1.15fr_1.6fr_1.6fr_0.9fr] items-start gap-3 border-b border-slate-50 px-4 py-3 last:border-b-0", focused && "bg-amber-50/60");

  // ------------------------------------------------------------------ posted
  if (r.opening) {
    const o = r.opening;
    const cur = (list: typeof o.handOver) => list.length
      ? list.map((c) => <div key={c.currency}><b>{formatQty(c.units)} {c.currency}</b> <span className="text-slate-500">@ {formatRate(Number(c.rate))} = {formatINR(c.inr)}</span></div>)
      : <span className="text-slate-300">—</span>;
    return (
      <div ref={ref} className={rowCls}>
        {name}
        <div className="pt-1 text-sm">
          {o.owesUsInr ? <><b>{formatINR(o.owesUsInr)}</b> <span className="text-slate-500">owed to us</span></>
            : o.paidAheadInr ? <><b>{formatINR(o.paidAheadInr)}</b> <span className="text-slate-500">paid ahead</span></>
            : <span className="text-slate-300">—</span>}
        </div>
        <div className="pt-1 text-sm">{cur(o.handOver)}</div>
        <div className="pt-1 text-sm">{cur(o.depositorOwed)}</div>
        <div className="pt-1 text-right">
          <Link href={`/vouchers/${o.voucherId}`} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-100">
            <Icon name="fa-circle-check" />{o.voucherNo.split("/").slice(-2).join("/")}
          </Link>
          <div className="mt-1 text-[11px] text-slate-400">to change: reverse it, post again</div>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------ open
  const blocked = !!r.firstEntry && r.firstEntry < asOn;
  if (!canPost || blocked) {
    return (
      <div ref={ref} className={rowCls}>
        {name}
        <div className="col-span-3 pt-1 text-sm text-slate-500">
          {blocked
            ? <span className="text-amber-700"><Icon name="fa-triangle-exclamation" className="mr-1" />Has entries from {day(r.firstEntry!)}, before the opening date {day(asOn)}. An opening must be older than every entry — move the books start date back in Company settings to give this party one.</span>
            : "No opening balance."}
        </div>
        <div className="pt-1 text-right"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-500">not posted</span></div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="contents">
      <div ref={ref} className={rowCls}>
        {name}
        <input type="hidden" name="partyId" value={r.partyId} />
        <input type="hidden" name="nonce" value={nonce} />

        {/* rupees: one amount, and which way it goes */}
        <div>
          {r.isClient ? (
            <div className="grid grid-cols-[1fr_1.1fr] gap-1.5">
              <select name="rupeeSide" defaultValue="owes" className={pick} aria-label="Which way">
                <option value="owes">Owes us</option>
                <option value="ahead">Paid ahead</option>
              </select>
              <input name="rupees" inputMode="decimal" placeholder="₹" className={box} aria-label="Rupees" />
            </div>
          ) : <span className="text-xs text-slate-400">not a client</span>}
        </div>

        <CurrencyBoxes prefix="hand" enabled={r.isClient} currencies={currencies} disabledText="not a client" />
        <CurrencyBoxes prefix="dep" enabled={r.isDepositor} currencies={currencies} disabledText="not a depositor" />

        <div className="text-right">
          <button type="submit" disabled={pending}
            className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-sm font-bold text-white hover:bg-sky-700 disabled:opacity-50">
            <Icon name={pending ? "fa-spinner fa-spin" : "fa-check"} className="mr-1" />Post
          </button>
        </div>

        {(state.error || state.message) && (
          <div className={cn("col-span-5 rounded-lg px-3 py-2 text-sm", state.error ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700")}>
            <Icon name={state.error ? "fa-circle-exclamation" : "fa-circle-check"} className="mr-1.5" />{state.error ?? state.message}
          </div>
        )}
      </div>
    </form>
  );
}

/** Currency, units and the rate — the rate in the orange box, empty every time. */
function CurrencyBoxes({ prefix, enabled, currencies, disabledText }: { prefix: string; enabled: boolean; currencies: string[]; disabledText: string }) {
  if (!enabled) return <span className="pt-1 text-xs text-slate-400">{disabledText}</span>;
  if (currencies.length === 0) return <span className="pt-1 text-xs text-slate-400">no foreign currency enabled</span>;
  return (
    <div className="grid grid-cols-[0.8fr_1.1fr_1fr] gap-1.5">
      <select name={`${prefix}Cur`} defaultValue={currencies[0]} className={pick} aria-label="Currency">
        {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <input name={`${prefix}Units`} inputMode="decimal" placeholder="units" className={box} aria-label="Units" />
      <input name={`${prefix}Rate`} inputMode="decimal" placeholder="rate ₹" className={rateBox} aria-label="Rate in rupees" />
    </div>
  );
}
