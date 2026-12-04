import type { OpeningLineInput } from "@/server/party-opening-core";

/**
 * The opening table's rows as the forms send them: line.0.currency, line.0.side, line.0.amount,
 * line.0.rate, line.0.handOver, line.1.… Rows left empty are dropped here; everything else is
 * checked by the core, so the desk gets one set of rules whichever screen they use.
 */
export function openingLinesFromForm(fd: FormData, prefix = "line"): OpeningLineInput[] {
  const s = (k: string) => {
    const v = fd.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  const out: OpeningLineInput[] = [];
  for (let i = 0; i < 50; i++) {
    const currency = s(`${prefix}.${i}.currency`);
    if (!currency && !fd.has(`${prefix}.${i}.side`)) continue;
    const amount = s(`${prefix}.${i}.amount`);
    const rate = s(`${prefix}.${i}.rate`);
    if (!amount && !rate) continue;
    out.push({
      currency,
      side: (s(`${prefix}.${i}.side`).toUpperCase() === "CR" ? "CR" : s(`${prefix}.${i}.side`).toUpperCase() === "DR" ? "DR" : "") as OpeningLineInput["side"],
      amount, rate: rate || null,
      handOver: s(`${prefix}.${i}.handOver`) === "1",
    });
  }
  return out;
}

/** The words beside Dr and Cr, everywhere the opening is shown. */
export const SIDE_LABEL = { DR: "Dr — they owe us", CR: "Cr — we owe them" } as const;
