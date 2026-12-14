"use client";

import { useState } from "react";
import { savePartyAction } from "@/app/actions/parties";
import { ActionForm } from "@/components/ActionForm";
import { Field, Note, SelectField } from "@/components/ui";
import type { PartyRow } from "@/server/services/parties";
import { NewPartyOpening, type NewPartyOpeningInfo } from "./NewPartyOpening";

/**
 * A name, a way to reach them, and nothing else. Every party is a depositor and a
 * client at once — the desk buys from whoever walks in and sells to whoever walks in,
 * and asking which one at the counter only slowed the entry down. City, address,
 * nationality, GSTIN and ID proof were dropped for the same reason; the columns are
 * still in the database for the companies that filled them in before.
 *
 * A new party can also carry its opening balance (`opening` is passed only to someone who may
 * post vouchers). An existing party's opening is posted from its own page instead.
 */
export function PartyForm({ party, opening }: { party?: PartyRow; opening?: NewPartyOpeningInfo }) {
  const [withOpening, setWithOpening] = useState(false);
  const submit = party ? "Save changes" : withOpening ? "Add party and post opening" : "Add party";
  return (
    <ActionForm action={savePartyAction} submit={submit}>
      {party && <input type="hidden" name="id" value={party.id} />}

      <div className="grid md:grid-cols-2 gap-4">
        <Field label="Name" name="fullName" required defaultValue={party?.full_name} placeholder="Rajesh Traders" />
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

      {!party && opening && <NewPartyOpening info={opening} open={withOpening} onOpen={setWithOpening} />}

      {party && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={party.is_active} className="h-4 w-4 accent-sky-600" />
          Active
        </label>
      )}
    </ActionForm>
  );
}
