"use client";

import { cn, Icon } from "@/components/ui";
import { Kbd, openShortcutHelp } from "@/components/layout/Shortcuts";

/** The ⌨ button in both headers: opens the list of shortcut keys (same as pressing ?). */
export function ShortcutHelpButton({ onDark = false }: { onDark?: boolean }) {
  return (
    <button type="button" onClick={openShortcutHelp} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts"
      className={cn(
        "hidden items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 text-xs font-semibold",
        // the Simple header is full at tablet width; there the ? key is the way in
        onDark ? "xl:flex border border-white/30 text-white/90 hover:bg-white/15" : "sm:flex border border-sky-200 bg-white text-sky-700 hover:bg-sky-50",
      )}>
      <Icon name="fa-keyboard" className="text-[12px]" />
      <span className={onDark ? "hidden 2xl:inline" : "hidden xl:inline"}>Shortcuts</span>
      <Kbd k="?" className={onDark ? "border-white/40 bg-white/10 text-white" : ""} />
    </button>
  );
}
