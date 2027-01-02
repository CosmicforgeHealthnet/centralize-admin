"use client";

// Styled single-choice dropdown (replaces the browser <select>): a button that
// opens a listbox. Keyboard: Enter/Space/ArrowDown open, arrows move, Enter
// picks, Escape closes. Closes on outside click.

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PickOption {
  value: string;
  label: string;
}

export interface PickListProps {
  value: string;
  options: readonly PickOption[];
  onChange: (value: string) => void;
  label: string;
  className?: string;
}

export default function PickList({ value, options, onChange, label, className }: PickListProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const show = () => { setActive(Math.max(0, options.findIndex((o) => o.value === value))); setOpen(true); };
  const pick = (i: number) => { const o = options[i]; if (o) onChange(o.value); setOpen(false); };

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) { e.preventDefault(); show(); }
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(options.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(active); }
    else if (e.key === "Tab") setOpen(false);
  };

  return (
    <div ref={root} className={cn("relative", className)}>
      <button
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
        className="flex h-8 w-full min-w-[160px] items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 text-left font-poppins text-[12px] text-foreground transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="truncate">{selected?.label ?? "Choose…"}</span>
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open && (
        <ul
          ref={list}
          id={id}
          role="listbox"
          aria-label={label}
          className="absolute left-0 z-50 mt-1 max-h-64 w-full min-w-[200px] overflow-auto rounded-md border border-border bg-popover p-1 shadow-lg"
        >
          {options.map((o, i) => (
            <li
              key={o.value || "__all"}
              data-index={i}
              role="option"
              aria-selected={o.value === value}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => { e.preventDefault(); pick(i); }}
              className={cn(
                "flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 font-poppins text-[12px] text-popover-foreground",
                i === active && "bg-muted",
                o.value === value && "font-semibold",
              )}
            >
              <span className="truncate">{o.label}</span>
              {o.value === value && <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
