"use server";

import { getPermissions } from "@/lib/permissions";
import { requireSession } from "@/lib/session";
import { listParties } from "@/server/services/parties";

export type LedgerPick = { id: string; name: string; code: string; phone: string | null; active: boolean };

/**
 * The L key's finder: up to eight parties matching what is typed — name, code or mobile —
 * for opening one's ledger. Nothing for someone who may not see parties; the page they would
 * land on refuses them anyway, and an empty list says so without a round of errors.
 */
export async function findLedgerParties(q: string): Promise<LedgerPick[]> {
  const s = await requireSession();
  if (s.preview) return [];
  const perms = await getPermissions(s);
  if (!perms.has("party.view")) return [];
  const term = typeof q === "string" ? q.trim().slice(0, 60) : "";
  const { rows } = await listParties(s, { q: term || null, limit: 8 });
  return rows.map((r) => ({ id: String(r.id), name: r.full_name, code: r.party_code, phone: r.phone, active: r.is_active }));
}
