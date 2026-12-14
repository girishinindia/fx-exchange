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
  // Profit is counted in the book currency; the multi-currency desk keeps its books in dollars
  // unless the company chooses otherwise. (baseCurrency is only the placeholder the console set.)
  const [book, setBook] = useState(baseCurrency === "INR" ? "USD" : baseCurrency);
  const [deal, setDeal] = useState<string[]>([]);
  // the book currency is never also ticked as a currency dealt in
  const chooseBook = (v: string) => { setBook(v); setDeal(deal.filter((c) => c !== v)); };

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
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Your currencies</h2>
        <div className="grid md:grid-cols-2 gap-3">
          <SelectField label="Your books are kept in" name="baseCurrency" required
                       value={book} onChange={(e) => chooseBook(e.target.value)}
                       options={currencies.filter((c) => c.forBooks)}
                       hint={`Profit and the value of every currency you hold are counted in ${book}.`} />
        </div>
        <div>
          <input type="hidden" name="dealList" value="1" />
          <span className="mb-1 block text-sm font-medium text-slate-700">Currencies you deal in <span className="text-rose-600">*</span></span>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 bg-white p-3 text-sm sm:grid-cols-3 lg:grid-cols-4">
            {currencies.filter((c) => c.value !== book).map((c) => (
              <label key={c.value} className="flex items-center gap-2">
                <input type="checkbox" name="deal" value={c.value} checked={deal.includes(c.value)}
                  onChange={(e) => setDeal(e.target.checked ? [...deal, c.value] : deal.filter((v) => v !== c.value))} className="h-4 w-4 accent-sky-600" />
                <span className="truncate">{c.label}</span>
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">Each one gets its own Cash and Bank balance. Tick at least one; more can be switched on later under More → Currencies.</p>
        </div>
        <Note tone="amber" icon="fa-lock">
          <b>The book currency locks with your first entry.</b> Until then an Administrator can change it under
          More → Company Settings → Books &amp; currency. After the first entry — an opening balance
          counts — it cannot be changed: every currency is valued, and all profit is counted, in {book}.
        </Note>
      </section>

      <SubmitButton pending={pending} icon="fa-flag-checkered">
        {pending ? "Setting up…" : `Set ${code} up — books in ${book}`}
      </SubmitButton>
    </form>
  );
}
