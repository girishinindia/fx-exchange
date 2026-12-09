"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { postPartyOpeningAction } from "@/app/actions/party-opening";
import { useFormAction } from "@/components/useFormAction";
import { OpeningLinesEditor } from "@/components/OpeningLinesEditor";
import { Badge, Icon, cn } from "@/components/ui";
import type { ActionState } from "@/lib/action";
import { useBook, useQuotes } from "@/components/book";
import { formatQty } from "@/lib/money";
import type { OpeningRow } from "@/server/party-opening-core";

const newNonce = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9]/g, "").slice(0, 32);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => { const [y, m, d] = iso.split("-"); return `${d} ${MONTHS[Number(m) - 1]} ${y}`; };

const head = "text-[10.5px] font-semibold uppercase tracking-wide text-slate-500";
const COLS = "grid grid-cols-[1.1fr_3.4fr_0.8fr]";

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
      <div className="min-w-[980px]">
        <div className={cn(COLS, "gap-3 border-b border-slate-100 bg-sky-50/70 px-4 py-2.5")}>
          <div className={head}>Party</div>
          <div className={head}>Opening — one line per currency · <span className="text-sky-700">Dr</span> they owe us · <span className="text-amber-700">Cr</span> we owe them</div>
          <div className={cn(head, "text-right")}>Voucher</div>
        </div>
        {rows.map((r) => (
          <Row key={r.partyId} r={r} asOn={asOn} baseCurrency={baseCurrency} currencies={currencies} canPost={canPost} focused={focus === r.partyId} />
        ))}
      </div>
    </div>
  );
}

function Row({ r, asOn, baseCurrency, currencies, canPost, focused }: { r: OpeningRow; asOn: string; baseCurrency: string; currencies: string[]; canPost: boolean; focused: boolean }) {
  const B = useBook();
  const Q = useQuotes();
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
  const rowCls = cn(COLS, "items-start gap-3 border-b border-slate-50 px-4 py-3 last:border-b-0", focused && "bg-amber-50/60");

  // ------------------------------------------------------------------ posted
  if (r.opening) {
    const o = r.opening;
    return (
      <div ref={ref} className={rowCls}>
        {name}
        <div className="space-y-1 pt-1 text-sm">
          {o.lines.map((l, i) => (
            <div key={i} className="flex flex-wrap items-baseline gap-2">
              <SideChip side={l.side} />
              {l.kind === "rupees"
                ? <b>{B.fm(l.inr)}</b>
                : <><b>{formatQty(l.units)} {l.currency}</b> <span className="text-slate-500">@ {Q.show(l.rate, l.currency)} = {B.fm(l.inr)}</span></>}
              {l.kind === "handover" && <span className="text-[11px] text-slate-400">to hand over</span>}
            </div>
          ))}
        </div>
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
        <div className="pt-1 text-sm text-slate-500">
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

        <OpeningLinesEditor baseCurrency={baseCurrency} currencies={currencies} compact />

        <div className="text-right">
          <button type="submit" disabled={pending}
            className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-sm font-bold text-white hover:bg-sky-700 disabled:opacity-50">
            <Icon name={pending ? "fa-spinner fa-spin" : "fa-check"} className="mr-1" />Post
          </button>
        </div>

        {(state.error || state.message) && (
          <div className={cn("col-span-3 rounded-lg px-3 py-2 text-sm", state.error ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700")}>
            <Icon name={state.error ? "fa-circle-exclamation" : "fa-circle-check"} className="mr-1.5" />{state.error ?? state.message}
          </div>
        )}
      </div>
    </form>
  );
}

export function SideChip({ side }: { side: "DR" | "CR" }) {
  return side === "DR"
    ? <span className="rounded-md bg-sky-100 px-1.5 py-0.5 text-[11px] font-extrabold text-sky-800" title="they owe us">Dr</span>
    : <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-extrabold text-amber-800" title="we owe them">Cr</span>;
}
