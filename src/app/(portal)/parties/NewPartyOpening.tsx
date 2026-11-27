"use client";

import { useState } from "react";
import { Icon } from "@/components/ui";
import type { AsOn } from "@/server/party-opening-core";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => { const [y, m, d] = iso.split("-"); return `${d} ${MONTHS[Number(m) - 1]} ${y}`; };

const SOURCE: Record<AsOn["source"], string> = {
  "books-start": "the books start date",
  "company-opening": "the date of the company's own opening balance",
  "first-entry": "the date of the company's first entry",
  today: "today — nothing has been posted yet",
};

const newNonce = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9]/g, "").slice(0, 32);

const box = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-200";
const rateBox = "w-full rounded-lg border-2 border-amber-400 bg-amber-50 px-2.5 py-1.5 text-sm text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-200 placeholder:text-amber-700/60";
const pick = "w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm";
const label = "text-xs font-semibold text-slate-600";

export type NewPartyOpeningInfo = { asOn: AsOn; baseCurrency: string; currencies: string[] };

/**
 * The opening balance, offered on the New party form only — closed until somebody asks for it,
 * because most new parties start at nothing. Open, its fields go with the form and the server
 * adds the party and posts the opening in one transaction: if the opening is refused (a rate not
 * typed, a closed year) the party is not added either, and everything typed stays on screen.
 * Left open but empty, it means "no opening" and the party is simply added.
 */
export function NewPartyOpening({ info, open, onOpen }: { info: NewPartyOpeningInfo; open: boolean; onOpen: (v: boolean) => void }) {
  // one per form: a double click, or a retry after a dropped connection, adds one party
  const [nonce] = useState(newNonce);

  if (!open) {
    return (
      <button type="button" onClick={() => onOpen(true)}
        className="flex w-full items-center gap-3 rounded-xl border border-dashed border-sky-300 bg-sky-50/50 px-4 py-3 text-left hover:bg-sky-50">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-100 text-sky-700"><Icon name="fa-plus" /></span>
        <span>
          <span className="block text-sm font-semibold text-sky-800">Add an opening balance</span>
          <span className="block text-xs text-slate-500">
            Only if they owed us, had paid ahead, or were owed currency on {day(info.asOn.date)}. Most new parties start at nothing.
          </span>
        </span>
      </button>
    );
  }

  const cur = (prefix: string, title: string) => (
    <div>
      <div className={label}>{title}</div>
      {info.currencies.length === 0 ? (
        <div className="mt-1 text-xs text-slate-400">No foreign currency is enabled for the company.</div>
      ) : (
        <div className="mt-1 grid grid-cols-[0.8fr_1.2fr_1.1fr] gap-2">
          <select name={`${prefix}Cur`} defaultValue={info.currencies[0]} className={pick} aria-label="Currency">
            {info.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <input name={`${prefix}Units`} inputMode="decimal" placeholder="units" className={box} aria-label="Units" />
          <input name={`${prefix}Rate`} inputMode="decimal" placeholder="rate ₹" className={rateBox} aria-label="Rate in rupees" />
        </div>
      )}
    </div>
  );

  return (
    <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-4 space-y-4">
      <input type="hidden" name="withOpening" value="1" />
      <input type="hidden" name="nonce" value={nonce} />
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-sky-900"><Icon name="fa-flag" className="mr-1.5 text-sky-600" />Opening balance</div>
          <div className="mt-0.5 text-xs text-slate-600">
            Dated <b>{day(info.asOn.date)}</b> — {SOURCE[info.asOn.source]}. Fill in only what applies; every rate is typed by hand.
          </div>
        </div>
        <button type="button" onClick={() => onOpen(false)} className="shrink-0 text-xs font-semibold text-slate-500 hover:text-rose-600">
          <Icon name="fa-xmark" className="mr-1" />No opening balance after all
        </button>
      </div>

      <div>
        <div className={label}>Rupees · {info.baseCurrency}</div>
        <div className="mt-1 grid grid-cols-[1fr_1.2fr] gap-2 md:max-w-sm">
          <select name="rupeeSide" defaultValue="owes" className={pick} aria-label="Which way">
            <option value="owes">Owes us</option>
            <option value="ahead">Paid ahead</option>
          </select>
          <input name="rupees" inputMode="decimal" placeholder="₹" className={box} aria-label="Rupees" />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {cur("hand", "Currency we still owe them, to hand over")}
        {cur("dep", "Currency we owe them, as a depositor")}
      </div>

      <div className="text-[11px] text-slate-500">
        <Icon name="fa-circle-info" className="mr-1" />
        Saved together with the party: if the opening cannot be posted, the party is not added either — fix it and press the button again.
        To change it later, reverse its voucher and post again from the party&apos;s page.
      </div>
    </div>
  );
}
