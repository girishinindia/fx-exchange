"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { checkbox, fieldErrors, optId, optText, RuleError, runAction, type ActionState } from "@/lib/action";
import { assertPermission } from "@/lib/permissions";
import { openingIsEmpty, type NewPartyOpening } from "@/server/party-opening-core";
import { addPartyWithOpening, saveParty } from "@/server/services/parties";
import { OpeningRefused } from "@/server/services/party-opening";

// A party is a name and a way to reach them. Address, city, nationality, GSTIN and ID proof
// are no longer asked for anywhere; the columns stay in ex.party so the companies that filled
// them in keep what they had, and this form simply leaves them alone.
const Party = z.object({
  id: optId(),
  partyForm: z.enum(["INDIVIDUAL", "BUSINESS"]),
  fullName: z.string().trim().min(2, "Enter the name").max(160),
  phone: optText(20).refine((v) => v === null || /^[0-9+\- ]{8,20}$/.test(v), "Mobile: digits only"),
  email: optText(200).refine((v) => v === null || z.string().email().safeParse(v).success, "Enter a valid email"),
  notes: optText(500),
  active: checkbox,
});

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};

/** The opening part of the New party form, when it was opened; null when it was not or was left empty. */
function openingOf(fd: FormData): NewPartyOpening | null {
  if (str(fd, "withOpening") !== "1") return null;
  const side = str(fd, "rupeeSide"); // "owes" | "ahead"
  const rupees = str(fd, "rupees");
  const o: NewPartyOpening = {
    owesUsInr: side === "ahead" ? null : rupees,
    paidAheadInr: side === "ahead" ? rupees : null,
    handOver: { currency: str(fd, "handCur"), units: str(fd, "handUnits"), rate: str(fd, "handRate") },
    depositorOwed: { currency: str(fd, "depCur"), units: str(fd, "depUnits"), rate: str(fd, "depRate") },
    nonce: str(fd, "nonce"),
  };
  return openingIsEmpty(o) ? null : o;
}

/** Add or edit a depositor / client — a new one with its opening balance, if one was entered. */
export async function savePartyAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  let target = "";
  const res = await runAction(async () => {
    const s = await assertPermission("party.manage");
    const raw = Object.fromEntries(fd);
    const v = Party.safeParse({ ...raw, id: raw.id || undefined, active: raw.active ?? (raw.id ? "" : "on") });
    if (!v.success) return { fieldErrors: fieldErrors(v.error) };
    const d = v.data;
    const party = {
      id: d.id,
      fullName: d.fullName,
      partyForm: d.partyForm,
      // every party buys and sells — there is nothing to choose at the counter
      isDepositor: true,
      isClient: true,
      phone: d.phone,
      email: d.email,
      notes: d.notes,
      isActive: d.active,
    };
    const opening = d.id ? null : openingOf(fd);
    if (opening) {
      try {
        // both or neither: a refused opening adds no party, and the form keeps what was typed
        const saved = await addPartyWithOpening(s, party, opening);
        revalidatePath("/parties");
        revalidatePath("/parties/opening");
        revalidatePath("/home");
        target = `/parties/${saved.id}`;
        return { ok: true, message: `${d.fullName} added (${saved.partyCode}) with an opening balance (${saved.opening.voucherNo.split("/").slice(-2).join("/")}).` };
      } catch (e) {
        // the desk's own mistakes, and the ledger's refusals (a closed year), in their words
        const ledger = (e as { code?: string }).code === "P0001";
        if (e instanceof OpeningRefused || ledger) throw new RuleError(`${(e as Error).message} — the party has not been added yet.`);
        throw e;
      }
    }
    const saved = await saveParty(s, party);
    revalidatePath("/parties");
    target = `/parties/${saved.id}`;
    return { ok: true, message: `${d.fullName} saved (${saved.partyCode}).` };
  });
  if (res.ok && target) redirect(target);
  return res;
}
