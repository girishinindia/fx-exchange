import { describe, expect, it } from "vitest";
import { allowedShortcuts, matchAny, matchShortcut, SHORTCUTS } from "@/lib/shortcuts";

const ev = (code: string, key: string, shiftKey = false) => ({ code, key, shiftKey });
const EVERYTHING = ["company.manage", "party.view", "party.manage", "account.manage", "fy.lock", "voucher.view", "voucher.create", "deal.manage", "report.view", "audit.view"];

describe("shortcut keys", () => {
  it("never gives two shortcuts the same key in the same place", () => {
    for (const mode of ["full", "simple"] as const) {
      const list = allowedShortcuts(EVERYTHING, { isAdmin: true, mode });
      const seen = new Set<string>();
      for (const s of list) {
        const k = `${s.group}:${s.keys.join("+")}`;
        expect(seen.has(k), k).toBe(false);
        seen.add(k);
      }
    }
  });

  it("G is never a one-key shortcut, since it starts the two-key ones", () => {
    expect(SHORTCUTS.some((s) => s.group === "new" && s.keys[0] === "G")).toBe(false);
  });

  it("maps each transaction key to its screen", () => {
    const list = allowedShortcuts(EVERYTHING, { isAdmin: true, mode: "full" });
    const go = (code: string, key: string, shift = false, chord = false) => matchShortcut(list, ev(code, key, shift), chord)?.href ?? matchShortcut(list, ev(code, key, shift), chord)?.id;
    expect(go("KeyD", "d")).toBe("/deposits/new");
    expect(go("KeyS", "s")).toBe("/deals/new");
    expect(go("KeyW", "w")).toBe("/entry?mode=sell&party=walk-in");
    expect(go("KeyH", "h")).toBe("/payouts/new");
    expect(go("KeyR", "r")).toBe("/receipts/new");
    expect(go("KeyP", "p")).toBe("/settlements/new");
    expect(go("KeyE", "e")).toBe("/entry?mode=expense");
    expect(go("KeyT", "t")).toBe("/entry?mode=transfer");
    expect(go("KeyJ", "j")).toBe("/vouchers/new");
    expect(go("KeyN", "n")).toBe("/parties/new");
    expect(go("KeyL", "l")).toBe("ledger");
    expect(go("KeyD", "D", true)).toBe("/deposits");
    expect(go("KeyL", "L", true)).toBe("/parties");
    expect(go("KeyP", "p", false, true)).toBe("/parties");
    expect(go("KeyH", "h", false, true)).toBe("/dashboard");
    expect(go("KeyC", "c", false, true)).toBe("/reports/day-close");
    expect(go("Slash", "?", true)).toBe("help");
    expect(go("Slash", "/")).toBe("search");
  });

  it("in the Simple portal every entry key opens its line on the Entry page", () => {
    const list = allowedShortcuts(EVERYTHING, { isAdmin: true, mode: "simple" });
    const go = (code: string, key: string) => matchShortcut(list, ev(code, key), false)?.href;
    expect(go("KeyD", "d")).toBe("/entry?mode=buy");
    expect(go("KeyS", "s")).toBe("/entry?mode=sell");
    expect(go("KeyH", "h")).toBe("/entry?mode=handover");
    expect(go("KeyR", "r")).toBe("/entry?mode=receive");
    expect(go("KeyP", "p")).toBe("/entry?mode=pay");
    expect(go("KeyE", "e")).toBe("/entry?mode=expense");
    expect(go("KeyT", "t")).toBe("/entry?mode=transfer");
  });

  it("works by the physical key — Caps Lock or a Gujarati layout makes no difference", () => {
    const list = allowedShortcuts(EVERYTHING, { isAdmin: true, mode: "full" });
    expect(matchShortcut(list, ev("KeyD", "D"), false)?.id).toBe("deposit");
    expect(matchShortcut(list, ev("KeyD", "્"), false)?.id).toBe("deposit");
  });

  it("offers only what the account may open, and Home follows the portal", () => {
    const viewer = allowedShortcuts(["party.view", "report.view"], { isAdmin: false, mode: "simple" });
    expect(viewer.some((s) => s.id === "deposit")).toBe(false);
    expect(viewer.some((s) => s.id === "ledger")).toBe(true);
    expect(viewer.find((s) => s.id.startsWith("go-home"))?.href).toBe("/home");
    expect(matchShortcut(viewer, ev("KeyD", "d"), false)).toBeUndefined();
    expect(matchAny(ev("KeyD", "d"), false)?.label).toBe("Record a deposit"); // so it can say "not open to your account"
  });
});
