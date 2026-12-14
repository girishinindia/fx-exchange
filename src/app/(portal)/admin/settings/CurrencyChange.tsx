"use client";

import { useState } from "react";
import { changeCurrencies } from "@/app/actions/settings";
import { ActionForm } from "@/components/ActionForm";
import { ModalButton } from "@/components/ModalButton";
import { Field, Note, SelectField } from "@/components/ui";

type Cur = { value: string; label: string; forBooks: boolean };

/**
 * Company Settings → Books & currency → Change the book currency.
 *
 * Offered only while the company has no voucher (the page decides; the database decides again).
 * The Administrator picks the currency the books are kept in and types the company code. The
 * database still wants a second, different currency (the old "dealing currency"); it is kept as
 * it was, or moved to the old book currency when the new book currency would collide with it,
 * and is never shown.
 */
export function CurrencyChange({ code, book, dealing, currencies }: { code: string; book: string; dealing: string; currencies: Cur[] }) {
  return (
    <ModalButton label="Change the book currency" icon="fa-pen" title="Change the book currency" variant="secondary">
      <ChangeForm code={code} book={book} dealing={dealing} currencies={currencies} />
    </ModalButton>
  );
}

function ChangeForm({ code, book, dealing, currencies }: { code: string; book: string; dealing: string; currencies: Cur[] }) {
  const [b, setB] = useState(book);
  // the stored second currency is never the same as the book currency: it moves off it when needed
  const d = b === dealing ? book : dealing;
  const same = b === book;

  return (
    <ActionForm action={changeCurrencies} submit="Change it" icon="fa-check" closeOnSuccess>
      <Note tone="amber" icon="fa-triangle-exclamation">
        This is possible only because <b>{code}</b> has no entries yet. With the first entry — an opening
        balance counts — the book currency is locked for good.
      </Note>
      <SelectField label="Books kept in" name="bookCurrency" required value={b} onChange={(e) => setB(e.target.value)}
                   options={currencies.filter((c) => c.forBooks)}
                   hint="Every ledger, trial balance and report totals in this. The cash and bank accounts are renamed to match." />
      <input type="hidden" name="dealingCurrency" value={d} />
      <Field label="Type the company code to confirm" name="confirmCode" required autoComplete="off" placeholder={code}
             className="[&_input]:uppercase" />
      {same && <p className="text-xs text-slate-500">The books are already kept in {book} — choose a different currency to change anything.</p>}
      {!same && (
        <p className="text-xs text-slate-600">
          After this: books in <b>{b}</b> (was {book}). The old book currency stays switched on as an ordinary currency;
          switch it off under Currencies if you do not deal in it.
        </p>
      )}
    </ActionForm>
  );
}
