"use client";

import { useState } from "react";
import { savePartyAction } from "@/app/actions/parties";
import { ActionForm } from "@/components/ActionForm";
import { Field, Note, SelectField } from "@/components/ui";
import type { PartyRow } from "@/server/services/parties";
import { OpeningRows, lineOf, newRow, rowFilled, rowReady, type Row } from "@/components/PartyOpeningSheet";
import type { CurrencyChoice } from "@/server/services/trades";

export type NewPartyOpeningInfo = { base: string; currencies: CurrencyChoice[]; today: string };

/**
 * A name, a way to reach them, and nothing else. Every party is a depositor and a
 * client at once — the desk buys from whoever walks in and sells to whoever walks in,
 * and asking which one at the counter only slowed the entry down. City, address,
 * nationality, GSTIN and ID proof were dropped for the same reason; the columns are
 * still in the database for the companies that filled them in before.
 *
 * A new party can also carry its opening balance, one line per currency (`opening` is passed
 * only to someone who may post vouchers). An existing party's opening is on its own page.
 */
export function PartyForm({ party, opening }: { party?: PartyRow; opening?: NewPartyOpeningInfo }) {
  const [withOpening, setWithOpening] = useState(false);
  const [rows, setRows] = useState<Row[]>(opening ? [newRow(opening.base)] : []);
  const [date, setDate] = useState(opening?.today ?? "");
  const [name, setName] = useState(party?.full_name ?? "");
  const filled = rows.filter(rowFilled);
  const posting = !party && !!opening && withOpening && filled.length > 0;
  const missingRate = posting && !filled.every((r) => rowReady(r, opening!.base));
  const payload = posting && !missingRate ? JSON.stringify({ date, lines: filled.map((r) => lineOf(r, opening!.base)), nonce: `np-${date}-${name.trim().slice(0, 30)}` }) : "";
  const submit = party ? "Save changes" : posting ? "Add party + opening" : "Add party";
  return (
    <ActionForm action={savePartyAction} submit={submit}>
      {party && <input type="hidden" name="id" value={party.id} />}

      <div className="grid md:grid-cols-2 gap-4">
        <Field label="Name" name="fullName" required defaultValue={party?.full_name} placeholder="Rajesh Traders" onChange={(e) => setName(e.target.value)} />
        <SelectField label="Type" name="partyForm" defaultValue={party?.party_form ?? "BUSINESS"}
          options={[{ value: "BUSINESS", label: "Business / firm" }, { value: "INDIVIDUAL", label: "Individual" }]} />
        <Field label="Mobile" name="phone" defaultValue={party?.phone ?? ""} placeholder="98765 43210" />
        <Field label="Email" name="email" type="email" defaultValue={party?.email ?? ""} />
        <Field label="Notes" name="notes" defaultValue={party?.notes ?? ""} className="md:col-span-2" />
      </div>

      <Note icon="fa-user-group">
        One record does everything: this party can deposit, exchange, buy from us or sell to us (a supplier),
        and keeps one balance per currency.
      </Note>

      {!party && opening && (
        <div className="space-y-3 rounded-xl border border-slate-200 p-3">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={withOpening} onChange={(e) => setWithOpening(e.target.checked)} className="h-4 w-4 accent-sky-600" />
            This party has an opening balance
          </label>
          {withOpening && (
            <>
              <p className="text-xs text-slate-500">What stood between you and this party on the day the books began — one line for each currency.</p>
              <label className="block w-48">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">As on</span>
                <input type="date" value={date} max={opening.today} onChange={(e) => setDate(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
              </label>
              <OpeningRows rows={rows} onChange={setRows} base={opening.base} currencies={opening.currencies} name={name.trim() || "the party"} />
              {missingRate && <Note tone="amber" icon="fa-triangle-exclamation">Type the rate for every line in another currency.</Note>}
            </>
          )}
          <input type="hidden" name="currencyOpening" value={payload} />
        </div>
      )}

      {party && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={party.is_active} className="h-4 w-4 accent-sky-600" />
          Active
        </label>
      )}
    </ActionForm>
  );
}
