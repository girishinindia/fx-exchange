"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { findLedgerParties, type LedgerPick } from "@/app/actions/shortcuts";
import { cn, Icon } from "@/components/ui";
import { Modal } from "@/components/ui/client";
import { matchAny, matchShortcut, type Shortcut, type ShortcutGroup } from "@/lib/shortcuts";
import { useBook } from "@/components/book";

/** Ask the shortcut layer to open its help — the ⌨ buttons in both headers send this. */
export const HELP_EVENT = "fx:shortcuts-help";
export function openShortcutHelp() {
  window.dispatchEvent(new Event(HELP_EVENT));
}

const noSubscribe = () => () => {};
const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** One key cap. "Ctrl" reads ⌘ on a Mac. */
export function Kbd({ k, className }: { k: string; className?: string }) {
  // false on the server, the real answer in the browser — no mismatch while hydrating
  const mac = useSyncExternalStore(noSubscribe, isMac, () => false);
  const label = k === "Ctrl" && mac ? "⌘" : k === "Shift" ? "⇧ Shift" : k === "Enter" ? "Enter ↵" : k;
  return (
    <kbd className={cn("inline-flex min-w-[1.6rem] items-center justify-center rounded-md border border-slate-300 border-b-[3px] bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-bold leading-none text-slate-700", className)}>
      {label}
    </kbd>
  );
}

export function Keys({ keys, className }: { keys: string[]; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1", className)}>{keys.map((k, i) => <Kbd key={i} k={k} />)}</span>;
}

/** A box someone is typing in — letters there are letters, never shortcuts. */
function isTyping(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(el.type);
  return (el as HTMLElement).isContentEditable === true;
}

/** The form a save key means: the one the cursor is in, else the page's first entry form. */
function formToSave(): HTMLFormElement | null {
  const scope: ParentNode = document.querySelector("dialog[open]") ?? document.querySelector("main") ?? document;
  const active = document.activeElement;
  const own = active instanceof Element ? active.closest("form") : null;
  if (own && scope.contains(own) && !own.matches("[role=search]")) return own;
  for (const f of Array.from(scope.querySelectorAll("form"))) {
    if (f.matches("[role=search], [data-no-save-key], [method=get]")) continue;
    if (f.querySelector("button[type=submit], button:not([type])")) return f;
  }
  return null;
}

function submitButton(f: HTMLFormElement): HTMLButtonElement | null {
  return f.querySelector<HTMLButtonElement>("button[type=submit], button:not([type])");
}

const GROUPS: Array<{ g: ShortcutGroup; title: string; hint?: string }> = [
  { g: "new", title: "New entry" },
  { g: "list", title: "Lists", hint: "Shift + the same key" },
  { g: "go", title: "Go to", hint: "G, then a letter" },
  { g: "everywhere", title: "Everywhere" },
];

/**
 * The keyboard layer of the portal: one listener for the whole app, the help window, the
 * ledger finder, a "G…" chip while a two-key shortcut waits, a "Ctrl Enter — save" pill
 * while the cursor is in a form, and a short note when a key is not open to this person.
 */
export function Shortcuts({ items }: { items: Shortcut[] }) {
  const router = useRouter();
  const B = useBook();     // "Receive ₹ from a client" is said in the company's book currency
  const [help, setHelp] = useState(false);
  const [ledger, setLedger] = useState(false);
  const [chord, setChord] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [inForm, setInForm] = useState(false);
  const chordRef = useRef(false);
  const chordTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  const endChord = useCallback(() => {
    chordRef.current = false;
    setChord(false);
    if (chordTimer.current) clearTimeout(chordTimer.current);
  }, []);

  const run = useCallback((s: Shortcut) => {
    switch (s.id) {
      case "help": setHelp(true); return;
      case "ledger": setLedger(true); return;
      case "search": {
        const box = Array.from(document.querySelectorAll<HTMLInputElement>("input[aria-label=Search]")).find((i) => i.offsetParent !== null);
        if (box) { box.focus(); box.select(); } else router.push("/search");
        return;
      }
      case "go-switch": {
        const f = document.querySelector<HTMLFormElement>("form[data-mode-switch]");
        if (f) f.requestSubmit();
        return;
      }
      default:
        if (s.href) router.push(s.href);
    }
  }, [router]);

  useEffect(() => {
    const onHelp = () => setHelp(true);
    window.addEventListener(HELP_EVENT, onHelp);

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;

      // Save — works inside a box too, which is the point of it
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.altKey) {
        const f = formToSave();
        if (!f) return;
        e.preventDefault();
        const b = submitButton(f);
        if (b?.disabled) { say("Not ready to save yet — fill in what is missing."); return; }
        if (b) b.click(); else f.requestSubmit();
        return;
      }

      const active = document.activeElement;
      if (e.key === "Escape") {
        endChord();
        if (!document.querySelector("dialog[open]") && isTyping(active)) (active as HTMLElement).blur();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTyping(active)) return;
      if (document.querySelector("dialog[open]")) return; // a window is open — its keys are its own

      const chorded = chordRef.current;
      if (!chorded && e.code === "KeyG" && !e.shiftKey) {
        e.preventDefault();
        chordRef.current = true;
        setChord(true);
        if (chordTimer.current) clearTimeout(chordTimer.current);
        chordTimer.current = setTimeout(endChord, 1800);
        return;
      }
      if (chorded && ["ShiftLeft", "ShiftRight"].includes(e.code)) return;

      const hit = matchShortcut(items, e, chorded);
      if (chorded) endChord();
      if (hit) { e.preventDefault(); run(hit); return; }

      const exists = matchAny(e, chorded);
      if (exists) { e.preventDefault(); say(`${B.txt(exists.label)} — not open to your account.`); return; }
      if (chorded) say("No shortcut on that key — press ? to see them all.");
    };

    // the save pill: only while the cursor is inside a form that saves something
    const onFocus = () => {
      const a = document.activeElement;
      const f = a instanceof Element ? a.closest("form") : null;
      setInForm(!!f && !f.matches("[role=search], [data-no-save-key], [method=get]") && !!submitButton(f));
    };

    const onBlur = () => setTimeout(onFocus, 0);
    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    return () => {
      window.removeEventListener(HELP_EVENT, onHelp);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onBlur);
    };
  }, [items, run, say, endChord, B]);

  const by = (g: ShortcutGroup) => items.filter((s) => s.group === g);

  return (
    <>
      <div aria-live="polite" className="no-print pointer-events-none fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2">
        {chord && (
          <div className="flex items-center gap-2 rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-lg">
            <Kbd k="G" className="border-slate-500 bg-slate-700 text-white" /> … then a letter
          </div>
        )}
        {toast && <div className="rounded-full bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">{toast}</div>}
      </div>

      {/* the round ⌨ button, bottom-right on every page — the same list as ? */}
      <button type="button" onClick={() => setHelp(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts"
        className="no-print fixed bottom-4 right-4 z-40 grid h-12 w-12 place-items-center rounded-full bg-sky-600 text-white shadow-lg shadow-sky-600/30 transition hover:bg-sky-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-200">
        <Icon name="fa-keyboard" className="text-lg" />
        <span className="absolute -right-1 -top-1 rounded-full border border-sky-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-sky-700">?</span>
      </button>

      {inForm && !help && !ledger && (
        <div className="no-print pointer-events-none fixed bottom-6 right-20 z-40 hidden items-center gap-1.5 rounded-full border border-sky-100 bg-white/95 px-3 py-1.5 text-xs text-slate-500 shadow sm:flex">
          <Keys keys={["Ctrl", "Enter"]} /> save <span className="mx-1 text-slate-300">·</span> <Kbd k="Esc" /> leave the box
        </div>
      )}

      <Modal open={help} onClose={() => setHelp(false)} title="Keyboard shortcuts" width="max-w-3xl">
        <p className="text-sm text-slate-500">
          Press a key when the cursor is not in a box — inside a box, press <Kbd k="Esc" /> first. Only the keys your account may use are listed.
        </p>
        <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {GROUPS.map(({ g, title, hint }) => by(g).length > 0 && (
            <div key={g}>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                {title}{hint && <span className="ml-1 normal-case tracking-normal font-normal">· {hint}</span>}
              </div>
              <ul className="space-y-1.5">
                {by(g).map((s) => (
                  <li key={s.id} className="flex items-center gap-2 text-sm">
                    <Keys keys={s.keys} className="w-28 shrink-0" />
                    <span className="text-slate-700">{B.txt(s.label)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Modal>

      {/* mounted only while open, so each L starts with an empty box */}
      {ledger && <LedgerFinder onClose={() => setLedger(false)} onPick={(id) => { setLedger(false); router.push(`/parties/${id}`); }} canListAll={items.some((s) => s.id === "parties")} />}
    </>
  );
}

/** L: type a name, code or mobile, Enter opens that party's ledger. */
function LedgerFinder({ onClose, onPick, canListAll }: { onClose: () => void; onPick: (id: string) => void; canListAll: boolean }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<LedgerPick[]>([]);
  const [at, setAt] = useState(0);
  const [pending, start] = useTransition();
  const box = useRef<HTMLInputElement>(null);
  const asked = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => box.current?.focus(), 30);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const n = ++asked.current;
    const t = setTimeout(() => start(async () => {
      const r = await findLedgerParties(q);
      if (n === asked.current) { setRows(r); setAt(0); }
    }), q ? 150 : 0);
    return () => clearTimeout(t);
  }, [q]);

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, rows.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (rows[at]) onPick(rows[at].id); }
  };

  return (
    <Modal open onClose={onClose} title="Open a ledger" width="max-w-lg">
      <div className="relative">
        <Icon name="fa-book" className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400" />
        <input ref={box} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} aria-label="Party for the ledger"
          placeholder="Party name, code or mobile…" autoComplete="off"
          className="w-full rounded-lg border border-sky-200 py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-sky-200" />
      </div>
      <ul className="min-h-[3rem] divide-y divide-slate-100 rounded-lg border border-slate-100">
        {rows.length === 0 && (
          <li className="px-3 py-3 text-sm text-slate-500">{pending ? "Looking…" : q ? "No party matches." : "No parties yet."}</li>
        )}
        {rows.map((r, i) => (
          <li key={r.id}>
            <button type="button" onMouseEnter={() => setAt(i)} onClick={() => onPick(r.id)}
              className={cn("flex w-full items-center gap-3 px-3 py-2 text-left text-sm", i === at ? "bg-sky-50" : "hover:bg-slate-50")}>
              <span className="font-mono text-xs text-slate-500">{r.code}</span>
              <span className={cn("font-medium", r.active ? "text-slate-800" : "text-slate-400 line-through")}>{r.name}</span>
              {r.phone && <span className="ml-auto text-xs text-slate-400">{r.phone}</span>}
              {i === at && <Kbd k="Enter" className="ml-2" />}
            </button>
          </li>
        ))}
      </ul>
      <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <Keys keys={["↑", "↓"]} /> choose · <Kbd k="Enter" /> open the ledger · <Kbd k="Esc" /> close
        {canListAll && <span>· <Keys keys={["Shift", "L"]} /> all parties</span>}
      </p>
    </Modal>
  );
}
