"use client";

// Small shared pieces of the Partners section views.

import { collectionExposure } from "@/components/verification/products/verification-cases";
import { cn } from "@/lib/utils";
import type { CfMeetCapabilities, CfMeetScope } from "../catalog";
import { codeLabel } from "../CfMeetCommands";
import { PARTNERS_READ, STATE_LABEL } from "./partners";

export const selectClass = "h-8 rounded-md border border-border bg-background px-2 font-poppins text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
export const inputClass = "h-8 rounded-md border border-border bg-background px-2 font-poppins text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
export const linkButton = "break-all text-left font-poppins text-[12px] font-semibold text-primary underline-offset-2 hover:underline";
export const loadMoreClass = "mt-2 self-center rounded-md border border-border px-3 py-1.5 font-poppins text-[12px] font-medium text-foreground hover:bg-muted disabled:opacity-60";
export const labelClass = "font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground";

const TONE: Record<string, string> = {
  ACTIVE: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  RESOLVED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  OPEN: "bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300",
  WAITING_ON_CF_MEET: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  WAITING_ON_PARTNER: "bg-muted text-foreground",
  SUSPENDED: "bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300",
  URGENT: "bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300",
  HIGH: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  CLOSED: "bg-muted text-muted-foreground",
  NORMAL: "bg-muted text-foreground",
  LOW: "bg-muted text-muted-foreground",
};

export function PartnerBadge({ state }: { state: string }) {
  return <span className={cn("inline-flex whitespace-nowrap rounded-full px-2 py-0.5 font-poppins text-[10px] font-semibold", TONE[state] ?? "bg-muted text-foreground")}>{STATE_LABEL[state] ?? codeLabel(state)}</span>;
}

export function CollectionBlocked({ title, state }: { title: string; state: string }) {
  return (
    <section role="alert" className="rounded-lg border border-border bg-card p-3 text-center font-poppins text-[12px] text-muted-foreground">
      {title} blocked: this collection is <span className="font-mono">{state}</span> at CF Meet.
    </section>
  );
}

/** Exposure of one partners collection; `blocked` when CF Meet Admin says it is not readable. */
export function usePartnerExposure(caps: CfMeetCapabilities, collection: string) {
  const exposure = collectionExposure(caps, PARTNERS_READ, collection);
  return { exposure, blocked: exposure !== null && exposure !== "READ_ONLY" };
}

/** Shared context of every Partners view. */
export interface PartnersCtx {
  caps: CfMeetCapabilities;
  scope: CfMeetScope;
  staffId: string | null;
  refresh: () => void;
}

export const WINDOWS = [{ days: 1, label: "Last 24 hours" }, { days: 7, label: "Last 7 days" }, { days: 31, label: "Last 31 days" }] as const;
