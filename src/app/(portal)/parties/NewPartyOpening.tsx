"use client";

import { useState } from "react";
import { OpeningLinesEditor } from "@/components/OpeningLinesEditor";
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
            Only if something was owed either way on {day(info.asOn.date)} — Dr or Cr, in any currency. Most new parties start at nothing.
          </span>
        </span>
      </button>
    );
  }

  return (
    <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-4 space-y-4">
      <input type="hidden" name="withOpening" value="1" />
      <input type="hidden" name="nonce" value={nonce} />
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-sky-900"><Icon name="fa-flag" className="mr-1.5 text-sky-600" />Opening balance</div>
          <div className="mt-0.5 text-xs text-slate-600">
            Dated <b>{day(info.asOn.date)}</b> — {SOURCE[info.asOn.source]}. One line per currency: <b>Dr</b> if they owe us,
            <b> Cr</b> if we owe them. Every rate is typed by hand.
          </div>
        </div>
        <button type="button" onClick={() => onOpen(false)} className="shrink-0 text-xs font-semibold text-slate-500 hover:text-rose-600">
          <Icon name="fa-xmark" className="mr-1" />No opening balance after all
        </button>
      </div>

      <OpeningLinesEditor baseCurrency={info.baseCurrency} currencies={info.currencies} />

      <div className="text-[11px] text-slate-500">
        <Icon name="fa-circle-info" className="mr-1" />
        Saved together with the party: if the opening cannot be posted, the party is not added either — fix it and press the button again.
        To change it later, reverse its voucher and post again from the party&apos;s page.
      </div>
    </div>
  );
}
