import "server-only";
import type { Tx } from "@/lib/db";

/**
 * Has database migration 0028 been applied?
 *
 * The code that uses 0028 reaches production by a push; the migration is run by hand. If the push
 * comes first, the desk must go on working exactly as it did — not fail on a column that is not
 * there yet. The few queries that read what 0028 adds (which way round a currency is quoted, the
 * company's own stock, a lot's carrying rate) ask here first and fall back to what they read
 * before. Everything that 0028 makes possible — selling the opening stock, quoting a currency
 * the other way round, the new kinds of account — simply is not offered until it is in.
 *
 * Once it has been seen, it is never asked again; until then it is asked at most every 30 seconds.
 */
let seen = false;
let askedAt = 0;

export async function has0028(tx: Tx): Promise<boolean> {
  if (seen) return true;
  if (Date.now() - askedAt < 30_000) return false;
  const [r] = await tx<{ ok: boolean }[]>`
    select exists (select 1 from pg_attribute
                    where attrelid = 'ex.company_currency'::regclass and attname = 'quote_inverse' and not attisdropped) as ok`;
  askedAt = Date.now();
  seen = !!r?.ok;
  return seen;
}

/**
 * Has migration 0032 been applied? (an exchange written through the party's ledger, one deal rate,
 * and the chosen direction of a currency's rate). Same rule as above: until it is in, the desk
 * works as it did.
 */
let seen32 = false;
let asked32 = 0;

export async function has0032(tx: Tx): Promise<boolean> {
  if (seen32) return true;
  if (Date.now() - asked32 < 30_000) return false;
  const [r] = await tx<{ ok: boolean }[]>`
    select exists (select 1 from pg_attribute
                    where attrelid = 'ex.company_currency'::regclass and attname = 'quote_chosen' and not attisdropped) as ok`;
  asked32 = Date.now();
  seen32 = !!r?.ok;
  return seen32;
}
