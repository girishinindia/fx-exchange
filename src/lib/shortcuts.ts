/**
 * Keyboard shortcuts: one key per entry, Shift + that key for its list, G then a letter to go
 * somewhere, and a few keys that work everywhere.
 *
 * Plain letters on purpose. Ctrl+letter and the F-keys already belong to the browser (print,
 * reload, find, the address bar) and differ between Chrome, Edge and Safari; a plain letter
 * means the same thing on every machine, and it never fires while the cursor is in a box, so a
 * name with a D or an S in it is typed as usual.
 *
 * `need` is the list of permissions any one of which opens the screen — the same ones the page
 * itself asks for — so the help never offers a key that leads somewhere the person is refused.
 * Pure data and pure functions: the server picks what this person may use, the client listens.
 */

export type ShortcutGroup = "new" | "list" | "go" | "everywhere";

export type Shortcut = {
  id: string;
  group: ShortcutGroup;
  /** what to press, as shown: ["D"], ["Shift", "D"], ["G", "P"], ["Ctrl", "Enter"] */
  keys: string[];
  label: string;
  /** where it goes; absent for the ones the listener handles itself (ledger, help, search, save, mode) */
  href?: string;
  /** any one of these permissions is enough; absent = everybody */
  need?: string[];
  adminOnly?: boolean;
  /** only in one portal (the home screen differs) */
  mode?: "full" | "simple";
};

const VIEW_LIST = ["voucher.view", "report.view"];

export const SHORTCUTS: Shortcut[] = [
  // ---- a new entry
  // the Simple portal opens every one of these as a line on the Entry page; the Full portal keeps its full forms
  { id: "deposit",    group: "new", keys: ["D"], label: "Record a deposit",       href: "/deposits/new",    need: ["voucher.create"], mode: "full" },
  { id: "deposit-s",  group: "new", keys: ["D"], label: "In — a party gives us money", href: "/entry?mode=in",  need: ["voucher.create"], mode: "simple" },
  { id: "deal",       group: "new", keys: ["S"], label: "Sell — book a deal",     href: "/deals/new",       need: ["deal.manage"], mode: "full" },
  { id: "deal-s",     group: "new", keys: ["S"], label: "Sale (Exchange, paid later)", href: "/entry?mode=sale", need: ["voucher.create"], mode: "simple" },
  { id: "exchange",   group: "new", keys: ["X"], label: "Exchange",               href: "/entry?mode=exchange", need: ["voucher.create"] },
  { id: "payout",     group: "new", keys: ["H"], label: "Hand currency over",     href: "/payouts/new",     need: ["voucher.create"], mode: "full" },
  { id: "payout-s",   group: "new", keys: ["H"], label: "Purchase (Exchange, pay later)", href: "/entry?mode=purchase", need: ["voucher.create"], mode: "simple" },
  { id: "receipt",    group: "new", keys: ["R"], label: "Record a receipt",       href: "/receipts/new",    need: ["voucher.create"], mode: "full" },
  { id: "receipt-s",  group: "new", keys: ["R"], label: "In — a party pays us",   href: "/entry?mode=in", need: ["voucher.create"], mode: "simple" },
  { id: "settlement", group: "new", keys: ["P"], label: "Pay a depositor",        href: "/settlements/new", need: ["voucher.create"], mode: "full" },
  { id: "settlement-s", group: "new", keys: ["P"], label: "Out — we give a party money", href: "/entry?mode=out",  need: ["voucher.create"], mode: "simple" },
  { id: "expense",    group: "new", keys: ["E"], label: "Expense",                href: "/entry?mode=expense",  need: ["voucher.create"] },
  { id: "transfer",   group: "new", keys: ["T"], label: "Cash ⇄ Bank",            href: "/entry?mode=move", need: ["voucher.create"] },
  { id: "voucher",    group: "new", keys: ["J"], label: "Journal — new voucher",  href: "/vouchers/new",    need: ["voucher.create"] },
  { id: "party",      group: "new", keys: ["N"], label: "New party",              href: "/parties/new",     need: ["party.manage"] },
  { id: "ledger",     group: "new", keys: ["L"], label: "Open a party's ledger",  need: ["party.view"] },

  // ---- the lists: Shift + the same key
  { id: "deposits",    group: "list", keys: ["Shift", "D"], label: "Deposits",          href: "/deposits",    need: [...VIEW_LIST, "voucher.create"] },
  { id: "deals",       group: "list", keys: ["Shift", "S"], label: "Deals",             href: "/deals",       need: [...VIEW_LIST, "deal.manage"] },
  { id: "payouts",     group: "list", keys: ["Shift", "H"], label: "Currency payouts",  href: "/payouts",     need: [...VIEW_LIST, "voucher.create"] },
  { id: "receipts",    group: "list", keys: ["Shift", "R"], label: "Receipts",          href: "/receipts",    need: [...VIEW_LIST, "voucher.create"] },
  { id: "settlements", group: "list", keys: ["Shift", "P"], label: "Settlements",       href: "/settlements", need: [...VIEW_LIST, "voucher.create"] },
  { id: "vouchers",    group: "list", keys: ["Shift", "J"], label: "Vouchers",          href: "/vouchers",    need: ["voucher.view", "voucher.create"] },
  { id: "parties",     group: "list", keys: ["Shift", "L"], label: "All parties",       href: "/parties",     need: ["party.view", "party.manage"] },

  // ---- go to: G, then a letter
  { id: "go-home-full",   group: "go", keys: ["G", "H"], label: "Dashboard",               href: "/dashboard", mode: "full" },
  { id: "go-home-simple", group: "go", keys: ["G", "H"], label: "Books",                   href: "/books",     mode: "simple" },
  { id: "go-entry",    group: "go", keys: ["G", "E"], label: "Entry — the day sheet",       href: "/entry",           need: ["deal.manage", "voucher.create", "report.view"] },
  { id: "go-money",    group: "go", keys: ["G", "M"], label: "Books — what is where",       href: "/books",           need: ["report.view"] },
  { id: "go-parties",  group: "go", keys: ["G", "P"], label: "Parties",                     href: "/parties",         need: ["party.view", "party.manage"] },
  { id: "go-ledger",   group: "go", keys: ["G", "L"], label: "Chart of accounts",           href: "/accounts",        need: ["voucher.view", "account.manage", "report.view"] },
  { id: "go-vouchers", group: "go", keys: ["G", "V"], label: "Vouchers",                    href: "/vouchers",        need: ["voucher.view", "voucher.create"] },
  { id: "go-opening",  group: "go", keys: ["G", "B"], label: "Opening balance (company)",   href: "/opening",         need: ["company.manage"] },
  { id: "go-popening", group: "go", keys: ["G", "O"], label: "Party opening balances",      href: "/parties/opening", need: ["party.view", "party.manage"] },
  { id: "go-reports",  group: "go", keys: ["G", "R"], label: "Reports",                     href: "/reports",         need: ["report.view"] },
  { id: "go-close",    group: "go", keys: ["G", "C"], label: "Day close",                   href: "/reports/day-close", need: ["report.view"] },
  { id: "go-ca",       group: "go", keys: ["G", "K"], label: "Pack for the CA",             href: "/reports/ca-pack", need: ["report.view"] },
  { id: "go-year",     group: "go", keys: ["G", "Y"], label: "Year end",                    href: "/admin/year-end",  need: ["fy.lock"] },
  { id: "go-audit",    group: "go", keys: ["G", "A"], label: "Audit log",                   href: "/admin/audit",     need: ["audit.view"] },
  // offered only inside the Full portal, which is switched off (lib/ui-mode.ts)
  { id: "go-switch",   group: "go", keys: ["G", "F"], label: "Switch Full ⇄ Simple portal", mode: "full" },

  // ---- everywhere
  { id: "save",   group: "everywhere", keys: ["Ctrl", "Enter"], label: "Save the form you are in" },
  { id: "escape", group: "everywhere", keys: ["Esc"],           label: "Leave the box · close a window" },
  { id: "search", group: "everywhere", keys: ["/"],             label: "Search" },
  { id: "help",   group: "everywhere", keys: ["?"],             label: "This list of keys" },
];

/** The shortcuts this person may use, in this portal. */
export function allowedShortcuts(perms: Iterable<string>, opts: { isAdmin: boolean; mode: "full" | "simple" }): Shortcut[] {
  const have = new Set(perms);
  return SHORTCUTS.filter((s) =>
    (!s.mode || s.mode === opts.mode) &&
    (!s.adminOnly || opts.isAdmin) &&
    (!s.need || s.need.some((p) => have.has(p))),
  );
}

/** The key a single-letter or Shift+letter shortcut listens for, as KeyboardEvent.code. */
const codeOf = (letter: string) => `Key${letter.toUpperCase()}`;

/**
 * Which shortcut a key press means. `chord` is true when G was pressed just before. Uses
 * `code` (the physical key) so it works the same with Caps Lock on and on a Mac, and with a
 * Gujarati keyboard layout switched on, where `key` would be a Gujarati letter.
 */
export function matchShortcut(list: Shortcut[], ev: { code: string; key: string; shiftKey: boolean }, chord: boolean): Shortcut | undefined {
  if (chord) return list.find((s) => s.group === "go" && codeOf(s.keys[1]) === ev.code);
  if (ev.key === "?") return list.find((s) => s.id === "help");
  if (ev.key === "/" && !ev.shiftKey) return list.find((s) => s.id === "search");
  if (ev.shiftKey) return list.find((s) => s.group === "list" && codeOf(s.keys[1]) === ev.code);
  return list.find((s) => s.group === "new" && codeOf(s.keys[0]) === ev.code);
}

/** Every shortcut that the same key press could mean, whether or not this person may use it. */
export function matchAny(ev: { code: string; key: string; shiftKey: boolean }, chord: boolean): Shortcut | undefined {
  return matchShortcut(SHORTCUTS, ev, chord);
}
