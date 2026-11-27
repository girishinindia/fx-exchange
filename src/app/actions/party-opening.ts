"use server";

import { revalidatePath } from "next/cache";
import { RuleError, runAction, type ActionState } from "@/lib/action";
import { requireSession } from "@/lib/session";
import { OpeningRefused, postOpening } from "@/server/services/party-opening";

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Post one party's opening balance from the grid or the party page. Every field is optional
 * except the party; the rules — one live opening, the date, the typed rate — are the core's.
 */
export async function postPartyOpeningAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const s = await requireSession();
    const partyId = Number(str(fd, "partyId"));
    const rupees = str(fd, "rupeeSide"); // "owes" | "ahead"
    const rupeeAmount = str(fd, "rupees");
    try {
      const r = await postOpening(s, {
        partyId,
        owesUsInr: rupees === "ahead" ? null : rupeeAmount,
        paidAheadInr: rupees === "ahead" ? rupeeAmount : null,
        handOver: { currency: str(fd, "handCur"), units: str(fd, "handUnits"), rate: str(fd, "handRate") },
        depositorOwed: { currency: str(fd, "depCur"), units: str(fd, "depUnits"), rate: str(fd, "depRate") },
        note: str(fd, "note") || null,
        nonce: str(fd, "nonce"),
      });
      revalidatePath("/parties/opening");
      revalidatePath(`/parties/${partyId}`);
      revalidatePath("/home");
      return { ok: true, message: `Posted ${r.voucherNo.split("/").slice(-2).join("/")}, dated ${r.date}.`, data: { voucherNo: r.voucherNo, voucherId: r.id } };
    } catch (e) {
      // the desk's own mistakes come back in the desk's words
      if (e instanceof OpeningRefused) throw new RuleError(e.message);
      throw e;
    }
  });
}
