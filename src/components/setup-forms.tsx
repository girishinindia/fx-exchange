"use client";

import { useState } from "react";
import { useFormAction } from "@/components/useFormAction";
import { Field, Note, SelectField } from "@/components/ui";
import { SubmitButton } from "@/components/forms";
import { completeCompanySetupAction, completeProfileAction, type SetupState } from "@/app/actions/setup";

function Message({ state }: { state: SetupState }) {
  if (state.error) return <Note tone="rose" icon="fa-circle-exclamation">{state.error}</Note>;
  return null;
}

export function ProfileSetupForm({ name, phone }: { name: string; phone: string | null }) {
  const [state, onSubmit, pending] = useFormAction<SetupState>(completeProfileAction, {});
  return (
    <form onSubmit={onSubmit} className="mt-6 space-y-4">
      <Message state={state} />
      <Field label="Your full name" name="fullName" required autoFocus defaultValue={name}
             hint="This goes on every voucher you post, so put your real name." />
      <Field label="Mobile" name="phone" inputMode="tel" defaultValue={phone ?? ""}
             hint="So the desk can reach you. You can leave it blank." />
      <SubmitButton pending={pending} icon="fa-check" className="w-full">
        {pending ? "Saving…" : "That's me — continue"}
      </SubmitButton>
    </form>
  );
}

export function CompanySetupForm({
  code, legalName, baseCurrency, currencies,
}: {
  code: string; legalName: string; baseCurrency: string;
  /** every currency; forBooks = it has two decimal places, so the books can be kept in it */
  currencies: Array<{ value: string; label: string; forBooks: boolean }>;
}) {
  const [state, onSubmit, pending] = useFormAction<SetupState>(completeCompanySetupAction, {});
  const [book, setBook] = useState(baseCurrency);
  const [currency, setCurrency] = useState(baseCurrency === "USD" ? "EUR" : "USD");
  // the two are never the same: choosing one for the books moves the other off it
  const chooseBook = (v: string) => { setBook(v); if (v === currency) setCurrency(v === "USD" ? "EUR" : "USD"); };

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <Message state={state} />

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Who you are</h2>
        <div className="grid md:grid-cols-2 gap-3">
          <Field label="Registered name" name="legalName" required autoFocus defaultValue={legalName}
                 hint="Exactly as it appears on your licence." />
          <Field label="Short name" name="displayName" placeholder={legalName}
                 hint="What you would like to see at the top of the screen. Optional." />
        </div>
        <div className="grid md:grid-cols-3 gap-3">
          <Field label="Phone" name="phone" inputMode="tel" />
          <Field label="Email" name="email" type="email" />
          <Field label="Licence no." name="licenseNo" />
        </div>
        <div className="grid md:grid-cols-2 gap-3">
          <Field label="GSTIN" name="gstin" className="[&_input]:uppercase" />
          <Field label="PAN" name="pan" className="[&_input]:uppercase" />
        </div>
        <Field label="Address" name="address" />
        <div className="grid md:grid-cols-3 gap-3">
          <Field label="City" name="city" />
          <Field label="State" name="state" />
          <Field label="PIN code" name="pincode" inputMode="numeric" />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Your two currencies</h2>
        <div className="grid md:grid-cols-2 gap-3">
          <SelectField label="Your books are kept in" name="baseCurrency" required
                       value={book} onChange={(e) => chooseBook(e.target.value)}
                       options={currencies.filter((c) => c.forBooks)}
                       hint={`Every ledger, trial balance and report totals in ${book}. A desk in India keeps its books in INR.`} />
          <SelectField label="The currency depositors bring you" name="primaryCurrency" required
                       value={currency} onChange={(e) => setCurrency(e.target.value)}
                       options={currencies.filter((c) => c.value !== book)}
                       hint="The dealing currency. Nearly every desk deals in dollars." />
        </div>
        <Note tone="amber" icon="fa-lock">
          <b>Both lock with your first entry.</b> Until then an Administrator can change either one under
          More → Company Settings → Books &amp; currency. After the first entry — an opening balance
          counts — neither can be changed: every ledger is totalled in {book}, every deposit this desk
          takes is in {currency}, and every deal is priced from it.
        </Note>
      </section>

      <SubmitButton pending={pending} icon="fa-flag-checkered">
        {pending ? "Setting up…" : `Set ${code} up — books in ${book}, dealing in ${currency}`}
      </SubmitButton>
    </form>
  );
}
