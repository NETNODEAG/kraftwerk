import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

/** The slot in the thing's head (`FocusBar`) where a page puts the field its thing is renamed in; the plain name steps back for it. */
export const THING_TITLE = "kw-thing-title";

/**
 * The name of a thing that is renamed on its page (a deck, a whiteboard, a contact, a routine): a field in the
 * thing's head, in place of its name there — the page under it does not say it again.
 */
export function ThingTitle({ value, label, onChange }: { value: string; label: string; onChange: (value: string) => void }) {
  // The head is a sibling above the page: its slot is there once both are up.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const el = document.getElementById(THING_TITLE);
    if (el !== slot) setSlot(el);
  });
  if (!slot) return null;
  return createPortal(
    <input
      value={value}
      aria-label={label}
      title={label}
      size={Math.max(8, value.length)}
      className="h-7 min-w-0 max-w-full truncate rounded-control border border-transparent bg-transparent px-1.5 font-[inherit] text-sm font-semibold text-fg outline-none [field-sizing:content] hover:border-line focus:border-accent"
      onChange={(e) => onChange(e.target.value)}
    />,
    slot,
  );
}
