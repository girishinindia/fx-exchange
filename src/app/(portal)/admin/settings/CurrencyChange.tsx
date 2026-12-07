"use client";

import { useState } from "react";
import { changeCurrencies } from "@/app/actions/settings";
import { ActionForm } from "@/components/ActionForm";
import { ModalButton } from "@/components/ModalButton";
import { Field, Note, SelectField } from "@/components/ui";

type Cur = { value: string; label: string; forBooks: boolean };

/**
 * Company Settings → Books & currency → Change the currencies.
 *
 * Offered only while the company has no voucher (the page decides; the database decides again).
 * The Administrator picks the currency the books are kept in and the dealing currency, types
 * the company code, and both are changed together — so the two can also swap places.
 */
export function CurrencyChange({ code, book, dealing, currencies }: { code: string; book: string; dealing: string; currencies: Cur[] }) {
  return (
    <ModalButton label="Change the currencies" icon="fa-pen" title="Change the currencies" variant="secondary">
      <ChangeForm code={code} book={book} dealing={dealing} currencies={currencies} />
    </ModalButton>
  );
}

function ChangeForm({ code, book, dealing, currencies }: { code: string; book: string; dealing: string; currencies: Cur[] }) {
  const [b, setB] = useState(book);
  const [d, setD] = useState(dealing);
  // the two are never the same: choosing one for the books moves the dealing currency off it
  const chooseBook = (v: string) => { setB(v); if (v === d) setD(v === book ? dealing : book === v ? dealing : book); };
  const same = b === book && d === dealing;

  return (
    <ActionForm action={changeCurrencies} submit="Change it" icon="fa-check" closeOnSuccess>
      <Note tone="amber" icon="fa-triangle-exclamation">
        This is possible only because <b>{code}</b> has no entries yet. With the first entry — an opening
        balance counts — both currencies are locked for good.
      </Note>
      <SelectField label="Books kept in" name="bookCurrency" required value={b} onChange={(e) => chooseBook(e.target.value)}
                   options={currencies.filter((c) => c.forBooks)}
                   hint="Every ledger, trial balance and report totals in this. The cash and bank accounts are renamed to match." />
      <SelectField label="Dealing currency" name="dealingCurrency" required value={d} onChange={(e) => setD(e.target.value)}
                   options={currencies.filter((c) => c.value !== b)}
                   hint="What depositors bring in. Every deposit is counted in it and every deal is priced from it." />
      <Field label="Type the company code to confirm" name="confirmCode" required autoComplete="off" placeholder={code}
             className="[&_input]:uppercase" />
      {same && <p className="text-xs text-slate-500">These are the currencies already set — choose a different one to change anything.</p>}
      {!same && (
        <p className="text-xs text-slate-600">
          After this: books in <b>{b}</b>{b !== book && <> (was {book})</>}, dealing in <b>{d}</b>{d !== dealing && <> (was {dealing})</>}.
          A currency that is no longer one of the two stays switched on as an ordinary currency; switch it off under Currencies if you do not deal in it.
        </p>
      )}
    </ActionForm>
  );
}
