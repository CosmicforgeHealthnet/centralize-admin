"use client";

// Verification queue of one governed product through the HQ verification
// inbox (Karryam: dispatch riders, taxi drivers, truck providers, vendors,
// fleet companies). Cases are a mirror of the product's records, read again
// through Product Integration Core when the page opens and every few minutes.
// The queue shows one row per vendor, person or vehicle; opening it shows
// their details and every check with its documents. A decision is sent to the
// owning service after an explicit confirmation, and every outcome is
// confirmed by reading the case back, never assumed.

import { useMemo, useState } from "react";
import { ArrowLeft, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock3, FileCheck2, MessageSquareWarning, RefreshCw, Search, XCircle } from "lucide-react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TimeText } from "@/components/approvals/ApprovalCard";
import PickList from "@/components/ui/pick-list";
import CaseDocuments from "./CaseDocuments";
import ScopeBar from "@/components/approvals/ScopeBar";
import { MfaStepUpProvider } from "@/components/products/MfaStepUp";
import ProductDataState from "@/components/products/ProductDataState";
import { useMfaStepUp } from "@/lib/mfa-step-up";
import { useScopeSelection, type ProductWithCapability } from "@/lib/products.discovery";
import { toProductApiError } from "@/lib/products.service";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth.store";
import {
  ACTION_LABEL,
  ACTION_REASONS,
  actionsForStatus,
  applicantName,
  caseTitle,
  fetchApplicant,
  hasApplicant,
  humanize,
  isOpenStatus,
  mainCase,
  profileKey,
  profileKind,
  profileRef,
  readbackOutcome,
  reasonLabel,
  shortRef,
  sortChecks,
  statusLabel,
  statusTone,
  SUBJECT_LABEL,
  verificationInbox,
  waitingDays,
  waitingText,
  type ApplicantField,
  type InboxAction,
  type InboxCase,
  type InboxDecision,
  type ProfileStatus,
} from "@/lib/verification-inbox.service";

const inputClass = "h-10 rounded-lg border border-border bg-background px-3 font-poppins text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const buttonClass = "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 font-poppins text-[13px] font-semibold transition-colors disabled:opacity-50";
const label = "font-poppins text-[12px] font-semibold text-foreground";

const TONE: Record<ReturnType<typeof statusTone>, string> = {
  open: "bg-amber-100 text-amber-900 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:ring-amber-900",
  good: "bg-emerald-100 text-emerald-900 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:ring-emerald-900",
  bad: "bg-red-100 text-red-900 ring-red-200 dark:bg-red-950/50 dark:text-red-200 dark:ring-red-900",
  muted: "bg-muted text-muted-foreground ring-border",
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 font-poppins text-[12px] font-semibold ring-1 ring-inset", TONE[statusTone(status)])}>
      {statusLabel(status)}
    </span>
  );
}

/** How long it has waited, amber after 3 days and red after 7. */
function Waiting({ days }: { days: number | null }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-poppins text-[13px]",
      days !== null && days >= 7 ? "font-semibold text-red-700 dark:text-red-300" : days !== null && days >= 3 ? "font-semibold text-amber-700 dark:text-amber-300" : "text-foreground")}>
      <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {waitingText(days)}
    </span>
  );
}

const NOTICE_TONE = {
  good: "bg-emerald-50 text-emerald-900 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:ring-emerald-900",
  wait: "bg-amber-50 text-amber-900 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900",
  bad: "bg-red-50 text-red-900 ring-red-200 dark:bg-red-950/40 dark:text-red-200 dark:ring-red-900",
} as const;

/** A result line that stays until the reviewer moves on. */
function Notice({ tone, children }: { tone: keyof typeof NOTICE_TONE; children: React.ReactNode }) {
  return <p role="status" className={cn("rounded-lg px-3 py-2 font-poppins text-[13px] ring-1 ring-inset", NOTICE_TONE[tone])}>{children}</p>;
}

function errorText(err: unknown): string {
  const e = toProductApiError(err);
  return e.message || humanize(e.reason || e.code);
}

// A vendor's branch and brand checks sit under the vendor, not in tabs of their own.
const QUEUES = ["", "VENDOR", "DISPATCH_RIDER", "TAXI_DRIVER", "TRUCK_PROVIDER", "COMPANY", "VEHICLE", "OTHER"] as const;
const STATUSES: { value: ProfileStatus; label: string }[] = [
  { value: "open", label: "Needs review" },
  { value: "reply", label: "Waiting for their reply" },
  { value: "verified", label: "Verified" },
  { value: "rejected", label: "Rejected" },
  { value: "suspended", label: "Suspended or expired" },
  { value: "all", label: "Everything" },
];
const SORTS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Waiting longest" },
] as const;
const PERIODS = [
  { value: "any", label: "Any time" },
  { value: "today", label: "Today" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
] as const;
const PAGE_SIZE = 20;

/** Start of the picked period, in the reviewer's own day. */
function periodStart(period: string): string | undefined {
  if (period === "any") return undefined;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (period !== "today") d.setDate(d.getDate() - Number(period) + 1);
  return d.toISOString();
}

// ── Queue ─────────────────────────────────────────────────────────

/** One vendor, person or vehicle with all its checks: the queue shows one row each. */
interface Group {
  key: string;
  main: InboxCase;
  cases: InboxCase[];
  open: InboxCase[];
  status: string;
  /** The most recent submission of this profile. */
  latest: string | null;
  waiting: number | null;
}

function toGroup(key: string, cases: InboxCase[]): Group | null {
  if (!cases.length) return null;
  const open = cases.filter((c) => isOpenStatus(c.status));
  const bad = cases.find((c) => statusTone(c.status) === "bad");
  const times = (list: InboxCase[]) => list.map((c) => c.source_created_at ?? c.first_observed_at).filter((d): d is string => Boolean(d)).sort();
  const oldestOpen = times(open)[0] ?? null;
  return {
    key, main: mainCase(cases), cases, open, status: (open[0] ?? bad ?? cases[0]).status,
    latest: times(cases).at(-1) ?? null, waiting: open.length ? waitingDays(oldestOpen) : null,
  };
}

/**
 * Who a case is about, read once per case and kept for a while. The queue
 * reads without asking for a new code; the profile page asks when needed.
 */
function useApplicant(productId: string, item: InboxCase | undefined, { stepUp = false } = {}) {
  const { withStepUp } = useMfaStepUp();
  return useQuery({
    queryKey: ["verification-applicant", productId, item?.id, stepUp],
    enabled: Boolean(item && hasApplicant(item)),
    queryFn: () => {
      const read = () => fetchApplicant(productId, item as InboxCase);
      return stepUp ? withStepUp(read) : read();
    },
    staleTime: 600_000,
    retry: false,
  });
}

/** The profile's name, or its kind and short reference until (or unless) details arrive. */
function ProfileName({ productId, group }: { productId: string; group: Group }) {
  const applicant = useApplicant(productId, group.main);
  const name = applicantName(applicant.data);
  const kind = profileKind(group.main);
  const ref = shortRef(profileRef(group.main));
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-[14px] font-semibold text-foreground">{name ?? `${kind} ${ref}`}</span>
      <span className="text-[12px] text-muted-foreground">{name ? `${kind} · ${ref}` : kind}</span>
    </span>
  );
}

function CaseQueue({ productId, onOpen }: { productId: string; onOpen: (id: string) => void }) {
  const [subject, setSubject] = useState("");
  const [status, setStatus] = useState<ProfileStatus>("open");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [period, setPeriod] = useState<string>("any");
  const [typed, setTyped] = useState("");
  const [page, setPage] = useState(1);
  const search = typed.trim().length >= 2 ? typed.trim() : "";
  // Any filter change starts again from the first page.
  const filter = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  const meta = useQuery({ queryKey: ["verification-inbox", productId, "meta"], queryFn: () => verificationInbox.meta(), staleTime: 30_000 });
  const since = periodStart(period);
  const profiles = useQuery({
    queryKey: ["verification-inbox", productId, "cases", "profiles", subject, status, sort, since ?? "", search, page],
    queryFn: () => verificationInbox.profiles({
      product_id: productId,
      // The Vendors tab holds every vendor check, branch and brand ones too.
      ...(subject === "VENDOR" ? { case_kind: "vendor-cases" } : subject ? { subject_type: subject } : {}),
      status, sort, ...(since ? { submitted_since: since } : {}), ...(search ? { q: search } : {}),
      page, page_size: PAGE_SIZE,
    }),
    placeholderData: keepPreviousData,
  });
  const groups = useMemo(() => (profiles.data?.items ?? []).map((p) => toGroup(p.key, p.cases)).filter((g): g is Group => g !== null), [profiles.data]);
  const total = profiles.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const first = total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const last = Math.min(total, page * PAGE_SIZE);

  const counts = new Map<string, number>();
  for (const r of meta.data?.open_counts ?? []) {
    if (r.product_id !== productId) continue;
    const tab = r.subject_type === "VENDOR_BRANCH" || r.subject_type === "BRAND" ? "VENDOR" : r.subject_type;
    counts.set(tab, (counts.get(tab) ?? 0) + r.count);
  }
  const waiting = [...counts.values()].reduce((a, b) => a + b, 0);
  // Only the kinds with something waiting (and the one picked) earn a tab.
  const tabs = QUEUES.filter((q) => q === "" || q === subject || (counts.get(q) ?? 0) > 0);
  const open = (g: Group) => onOpen((g.open[0] ?? g.main).id);

  return (
    <section aria-label="Verification queue" className="flex flex-col gap-4">
      <div role="tablist" aria-label="Who is being verified" className="flex flex-wrap gap-2">
        {tabs.map((q) => {
          const n = q ? counts.get(q) ?? 0 : waiting;
          return (
            <button
              key={q || "all"}
              type="button"
              role="tab"
              aria-selected={subject === q}
              onClick={() => filter(setSubject)(q)}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-4 py-2 font-poppins text-[13px] transition-colors",
                subject === q ? "border-primary bg-primary font-semibold text-white" : "border-border bg-card text-foreground hover:border-primary/50",
              )}
            >
              {q ? SUBJECT_LABEL[q] : "Everyone"}
              {n > 0 && (
                <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", subject === q ? "bg-white/25 text-white" : "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200")}>
                  {n}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="relative w-full">
          <span className="sr-only">Search by reference</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input value={typed} onChange={(e) => { setTyped(e.target.value.replace(/[^A-Za-z0-9._:@-]/g, "")); setPage(1); }} placeholder="Search by reference, e.g. vb_98d0" className={cn(inputClass, "w-full pl-9")} />
        </label>
        <PickList label="Status" value={status} onChange={(v) => filter(setStatus)(v as ProfileStatus)} options={STATUSES} />
        <PickList label="Sort" value={sort} onChange={(v) => filter(setSort)(v as "newest" | "oldest")} options={SORTS.map((o) => ({ value: o.value, label: o.label }))} />
        <PickList label="Submitted" value={period} onChange={filter(setPeriod)} options={PERIODS.map((o) => ({ value: o.value, label: o.label }))} />
      </div>

      <ProductDataState
        title="Verification queue"
        loading={profiles.isPending}
        error={profiles.error}
        onRetry={() => profiles.refetch()}
        empty={!!profiles.data && groups.length === 0}
        emptyMessage={status === "open" && !search && period === "any" ? "Nothing is waiting for review. New submissions appear here by themselves." : "Nothing matches these filters."}
      >
        <p className="font-poppins text-[13px] text-muted-foreground" aria-live="polite">
          Showing {first}–{last} of {total}
        </p>
        {/* Phones: one card per vendor, person or vehicle. */}
        <ul className={cn("flex flex-col gap-2 sm:hidden", profiles.isPlaceholderData && "opacity-60")}>
          {groups.map((g) => (
            <li key={g.key}>
              <button type="button" onClick={() => open(g)} className="flex w-full flex-col gap-2 rounded-xl border border-border bg-card p-4 text-left font-poppins hover:border-primary/50">
                <span className="flex items-start justify-between gap-2">
                  <ProfileName productId={productId} group={g} />
                  <StatusBadge status={g.status} />
                </span>
                <span className="text-[13px] text-foreground">{checksText(g)}</span>
                <span className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
                  <span>Submitted <TimeText iso={g.latest} /></span>
                  {g.waiting !== null && <Waiting days={g.waiting} />}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {/* Larger screens: a table, one row per vendor, person or vehicle. */}
        <div className={cn("hidden overflow-x-auto rounded-xl border border-border sm:block", profiles.isPlaceholderData && "opacity-60")}>
          <table className="w-full text-left font-poppins text-[13px]">
            <thead className="bg-muted/50 text-[12px] font-semibold text-foreground">
              <tr>
                <th scope="col" className="px-4 py-3">Who</th>
                <th scope="col" className="px-4 py-3">Checks</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3">Waiting</th>
                <th scope="col" className="px-4 py-3">Submitted</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.key} onClick={() => open(g)} className="cursor-pointer border-t border-border align-top hover:bg-muted/40">
                  <td className="max-w-[18rem] px-4 py-3">
                    <button type="button" onClick={(e) => { e.stopPropagation(); open(g); }} className="w-full text-left hover:text-primary">
                      <ProfileName productId={productId} group={g} />
                    </button>
                  </td>
                  <td className="px-4 py-3 text-foreground">{checksText(g)}</td>
                  <td className="px-4 py-3"><StatusBadge status={g.status} /></td>
                  <td className="px-4 py-3">{g.waiting !== null ? <Waiting days={g.waiting} /> : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-4 py-3 text-muted-foreground"><TimeText iso={g.latest} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <nav aria-label="Pages" className="mt-2 flex flex-wrap items-center justify-between gap-3 font-poppins text-[13px]">
            <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1 || profiles.isFetching} className={cn(buttonClass, "border border-border text-foreground hover:bg-muted")}>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Previous
            </button>
            <span className="text-muted-foreground">Page {page} of {pages}</span>
            <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages || profiles.isFetching} className={cn(buttonClass, "border border-border text-foreground hover:bg-muted")}>
              Next <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </nav>
        )}
      </ProductDataState>
    </section>
  );
}

/** "Business registration, Owner identity · 2 waiting". */
function checksText(g: Group): string {
  const titles = [...new Set(sortChecks(g.cases).map((c) => caseTitle(c)))].join(", ");
  return g.open.length && g.open.length < g.cases.length ? `${titles} · ${g.open.length} waiting` : titles;
}

// ── Decisions ─────────────────────────────────────────────────────

const DECISION_STATUS: Record<string, string> = {
  AWAITING_APPROVAL: "Waiting for a second reviewer",
  SUBMITTING: "Sending…",
  SUBMITTED: "Sent, waiting for confirmation",
  CONFIRMED: "Done",
  FAILED: "Refused by Karryam",
  CANCELLED: "Cancelled",
  SUPERSEDED: "Replaced by a newer submission",
};

function DecisionRow({ decision, staffId, onChanged }: { decision: InboxDecision; staffId: string | null; onChanged: () => void }) {
  const { withStepUp } = useMfaStepUp();
  const mine = staffId !== null && decision.requester_id === staffId;
  const [found, setFound] = useState<ReturnType<typeof readbackOutcome> | null>(null);
  const run = useMutation({
    mutationFn: () => withStepUp(() => verificationInbox.readback(decision.id)),
    onMutate: () => setFound(null),
    onSuccess: (r) => { setFound(readbackOutcome(r)); onChanged(); },
  });

  return (
    <li className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4 font-poppins text-[13px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold text-foreground">{ACTION_LABEL[decision.action]} · <span className="font-normal">{reasonLabel(decision.reason_code)}</span></span>
        <span className="text-[12px] text-muted-foreground">{mine ? "You" : "Another reviewer"} · <TimeText iso={decision.created_at} /></span>
      </div>
      {decision.note && <p className="text-foreground">“{decision.note}”</p>}
      <p className={cn("text-[12px]", decision.status === "FAILED" ? "font-semibold text-red-700 dark:text-red-300" : "text-muted-foreground")}>
        {DECISION_STATUS[decision.status] ?? humanize(decision.status)}
        {decision.failure_reason && ` · ${humanize(decision.failure_reason)}`}
        {decision.confirmed_status && ` · now ${statusLabel(decision.confirmed_status).toLowerCase()}`}
      </p>
      {decision.status === "SUBMITTED" && (
        <button type="button" disabled={run.isPending} onClick={() => run.mutate()} className={cn(buttonClass, "mt-1 self-start border border-border text-foreground hover:bg-muted")}>
          <RefreshCw className={cn("h-4 w-4", run.isPending && "animate-spin")} aria-hidden="true" /> {run.isPending ? "Checking…" : "Check the result"}
        </button>
      )}
      {found && <Notice tone={found.tone}>{found.text}</Notice>}
      {run.error && <p role="alert" className="text-[12px] text-red-700 dark:text-red-300">{errorText(run.error)}</p>}
    </li>
  );
}

/** What each decision does, in one line. */
const ACTION_HELP: Record<InboxAction, string> = {
  APPROVE: "They're verified and can start working on Karryam.",
  REQUEST_MORE_INFO: "They're asked to fix or add something, then it comes back here.",
  REJECT: "They're not verified. They can apply again later.",
  SUSPEND: "They stop working on Karryam until this is reviewed again.",
  REOPEN_CASE: "The case opens again for review after an appeal.",
};
const ACTION_ICON: Record<InboxAction, typeof CheckCircle2> = {
  APPROVE: CheckCircle2, REQUEST_MORE_INFO: MessageSquareWarning, REJECT: XCircle, SUSPEND: XCircle, REOPEN_CASE: RefreshCw,
};
const danger = (a: InboxAction) => a === "REJECT" || a === "SUSPEND";
// Approve first, Reject last: the order a reviewer reads them in.
const ORDER: InboxAction[] = ["APPROVE", "REQUEST_MORE_INFO", "REOPEN_CASE", "SUSPEND", "REJECT"];

function inAYear(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

function DecideForm({ item, who, onDone }: { item: InboxCase; who: string; onDone: () => void }) {
  const { withStepUp } = useMfaStepUp();
  const actions = ORDER.filter((a) => actionsForStatus(item.status, item.case_kind).includes(a));
  const [action, setAction] = useState<InboxAction | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [expiresOn, setExpiresOn] = useState(inAYear());
  const [appeal, setAppeal] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [sent, setSent] = useState<ReturnType<typeof readbackOutcome> | null>(null);
  const needsExpiry = action === "APPROVE" && item.case_kind === "vendor-cases";
  const decide = useMutation({
    mutationFn: () => withStepUp(() => verificationInbox.decide(item.id, {
      expected_version: item.source_version, action: action as InboxAction, reason_code: reason, note: note.trim(),
      ...(action === "REOPEN_CASE" ? { params: { appeal_ref: appeal.trim() } } : {}),
      ...(needsExpiry ? { params: { expires_on: expiresOn } } : {}),
    })),
    onSuccess: async ({ decision }) => {
      setAction(null);
      setReason("");
      setNote("");
      setReviewing(false);
      // A failed observation can be retried without resubmitting the decision.
      const r = decision.status === "SUBMITTED" ? await verificationInbox.readback(decision.id).catch(() => null) : null;
      setSent(readbackOutcome(r ?? { decision }));
      onDone();
    },
  });

  if (sent) return <Notice tone={sent.tone}>{sent.text}</Notice>;
  if (!item.decidable) return <p className="font-poppins text-[13px] text-muted-foreground">You can look at this check but not decide on it.</p>;
  if (!actions.length) return <p className="font-poppins text-[13px] text-muted-foreground">There’s nothing to decide while it’s {statusLabel(item.status).toLowerCase()}.</p>;

  const pick = (a: InboxAction) => { setAppeal(""); setAction(a); setReason(ACTION_REASONS[a][0]); setReviewing(false); };
  const valid = Boolean(action && reason && (action !== "REOPEN_CASE" || appeal.trim()) && note.trim().length >= 3 && (!needsExpiry || /^\d{4}-\d{2}-\d{2}$/.test(expiresOn)));

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {actions.map((a) => {
          const Icon = ACTION_ICON[a];
          const on = action === a;
          return (
            <button
              key={a}
              type="button"
              onClick={() => pick(a)}
              aria-pressed={on}
              className={cn("flex flex-col items-start gap-1 rounded-xl border-2 p-4 text-left font-poppins transition-colors",
                on ? (danger(a) ? "border-red-600 bg-red-50 dark:bg-red-950/40" : "border-primary bg-primary/10") : "border-border bg-card hover:border-primary/50")}
            >
              <span className={cn("inline-flex items-center gap-2 text-[14px] font-semibold",
                danger(a) ? "text-red-700 dark:text-red-300" : a === "APPROVE" ? "text-primary" : "text-foreground")}>
                <Icon className="h-4 w-4" aria-hidden="true" /> {ACTION_LABEL[a]}
              </span>
              <span className="text-[12px] text-muted-foreground">{ACTION_HELP[a]}</span>
            </button>
          );
        })}
      </div>

      {action && !reviewing && (
        <form className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4" onSubmit={(e) => { e.preventDefault(); if (valid) setReviewing(true); }}>
          <div className="flex flex-col gap-1.5">
            <span className={label}>Reason</span>
            <PickList label="Reason" value={reason} onChange={setReason} className="sm:max-w-md" options={ACTION_REASONS[action].map((r) => ({ value: r, label: reasonLabel(r) }))} />
          </div>
          {action === "REOPEN_CASE" && (
            <label className="flex flex-col gap-1.5">
              <span className={label}>Appeal reference</span>
              <input required maxLength={128} value={appeal} onChange={(e) => setAppeal(e.target.value)} className={cn(inputClass, "sm:max-w-md")} />
            </label>
          )}
          {needsExpiry && (
            <label className="flex flex-col gap-1.5">
              <span className={label}>Verified until</span>
              <input type="date" value={expiresOn} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setExpiresOn(e.target.value)} className={cn(inputClass, "sm:max-w-xs")} />
              <span className="font-poppins text-[12px] text-muted-foreground">After this date they’re asked to verify again. One year is usual.</span>
            </label>
          )}
          <label className="flex flex-col gap-1.5">
            <span className={label}>{action === "REQUEST_MORE_INFO" ? "What they need to fix or add" : "Note for the record"}</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder={action === "REQUEST_MORE_INFO" ? "e.g. The CAC certificate is blurry. Please upload a clear photo." : "e.g. ID and CAC documents match the business details."}
              className="rounded-lg border border-border bg-background p-3 font-poppins text-[13px] text-foreground placeholder:text-muted-foreground"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={!valid} className={cn(buttonClass, danger(action) ? "bg-red-600 text-white hover:bg-red-700" : "bg-primary text-white hover:bg-primary/90")}>
              Continue
            </button>
            <button type="button" onClick={() => setAction(null)} className={cn(buttonClass, "border border-border text-foreground hover:bg-muted")}>Cancel</button>
          </div>
        </form>
      )}

      {action && reviewing && (
        <div role="alertdialog" aria-label="Confirm decision" className={cn("flex flex-col gap-3 rounded-xl border-2 p-4 font-poppins", danger(action) ? "border-red-600" : "border-primary")}>
          <p className="text-[15px] font-semibold text-foreground">{ACTION_LABEL[action]} {who}?</p>
          <dl className="grid grid-cols-1 gap-2 text-[13px] sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted-foreground">Reason</dt><dd className="text-foreground">{reasonLabel(reason)}</dd>
            {needsExpiry && <><dt className="text-muted-foreground">Verified until</dt><dd className="text-foreground">{new Date(expiresOn).toLocaleDateString()}</dd></>}
            <dt className="text-muted-foreground">Note</dt><dd className="text-foreground">{note.trim()}</dd>
          </dl>
          <p className="text-[12px] text-muted-foreground">{ACTION_HELP[action]}</p>
          {decide.error && <p role="alert" className="text-[13px] font-semibold text-red-700 dark:text-red-300">{errorText(decide.error)}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={decide.isPending} onClick={() => decide.mutate()} className={cn(buttonClass, danger(action) ? "bg-red-600 text-white hover:bg-red-700" : "bg-primary text-white hover:bg-primary/90")}>
              {decide.isPending ? "Sending…" : `Confirm: ${ACTION_LABEL[action].toLowerCase()}`}
            </button>
            <button type="button" disabled={decide.isPending} onClick={() => setReviewing(false)} className={cn(buttonClass, "border border-border text-foreground hover:bg-muted")}>Back</button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Approve every waiting check of one profile with one reason and note. Each
 * check is still sent and confirmed on its own; a refusal stops the rest.
 */
function ApproveAll({ cases, who, onDone }: { cases: InboxCase[]; who: string; onDone: () => void }) {
  const { withStepUp } = useMfaStepUp();
  const decidable = cases.filter((c) => c.decidable && actionsForStatus(c.status, c.case_kind).includes("APPROVE"));
  const [open, setOpen] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reason, setReason] = useState(ACTION_REASONS.APPROVE[0]);
  const [note, setNote] = useState("");
  const [expiresOn, setExpiresOn] = useState(inAYear());
  const [sent, setSent] = useState(0);
  const [summary, setSummary] = useState<{ tone: "good" | "wait" | "bad"; text: string } | null>(null);
  const needsExpiry = decidable.some((c) => c.case_kind === "vendor-cases");
  const run = useMutation({
    mutationFn: async () => {
      setSent(0);
      const outcomes: ReturnType<typeof readbackOutcome>[] = [];
      for (const c of decidable) {
        const { decision } = await withStepUp(() => verificationInbox.decide(c.id, {
          expected_version: c.source_version, action: "APPROVE", reason_code: reason, note: note.trim(),
          ...(c.case_kind === "vendor-cases" ? { params: { expires_on: expiresOn } } : {}),
        }));
        const r = decision.status === "SUBMITTED" ? await verificationInbox.readback(decision.id).catch(() => null) : null;
        outcomes.push(readbackOutcome(r ?? { decision }));
        setSent((n) => n + 1);
      }
      return outcomes;
    },
    onSuccess: (outcomes) => {
      const n = outcomes.length;
      const confirmed = outcomes.filter((o) => o.tone === "good").length;
      const refused = outcomes.filter((o) => o.tone === "bad").length;
      setSummary(refused ? { tone: "bad", text: `${refused} of ${n} checks were refused by Karryam. See each check below.` }
        : confirmed === n ? { tone: "good", text: `All ${n} checks approved and confirmed.` }
        : { tone: "wait", text: `All ${n} checks sent and approved in Karryam. HQ is still confirming ${n - confirmed}; use Check the result on each in a moment.` });
      setOpen(false); setReviewing(false); setNote("");
    },
    onSettled: () => onDone(),
  });
  if (summary) return <Notice tone={summary.tone}>{summary.text}</Notice>;
  if (decidable.length < 2) return null;
  const valid = note.trim().length >= 3 && (!needsExpiry || /^\d{4}-\d{2}-\d{2}$/.test(expiresOn));

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={cn(buttonClass, "self-start bg-primary text-white hover:bg-primary/90")}>
        <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Approve all {decidable.length} waiting checks
      </button>
    );
  }
  return (
    <section aria-label="Approve all waiting checks" className="flex flex-col gap-4 rounded-xl border-2 border-primary bg-card p-4 font-poppins">
      <p className="text-[15px] font-semibold text-foreground">Approve all {decidable.length} waiting checks for {who}</p>
      <ul className="flex flex-col gap-1 text-[13px] text-foreground">
        {decidable.map((c) => <li key={c.id}>{caseTitle(c)}</li>)}
      </ul>
      {!reviewing ? (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (valid) setReviewing(true); }}>
          <div className="flex flex-col gap-1.5">
            <span className={label}>Reason</span>
            <PickList label="Reason" value={reason} onChange={setReason} className="sm:max-w-md" options={ACTION_REASONS.APPROVE.map((r) => ({ value: r, label: reasonLabel(r) }))} />
          </div>
          {needsExpiry && (
            <label className="flex flex-col gap-1.5">
              <span className={label}>Verified until</span>
              <input type="date" value={expiresOn} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setExpiresOn(e.target.value)} className={cn(inputClass, "sm:max-w-xs")} />
              <span className="text-[12px] text-muted-foreground">After this date they’re asked to verify again. One year is usual.</span>
            </label>
          )}
          <label className="flex flex-col gap-1.5">
            <span className={label}>Note for the record</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} placeholder="e.g. Business, owner ID and branch documents all match." className="rounded-lg border border-border bg-background p-3 text-[13px] text-foreground placeholder:text-muted-foreground" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={!valid} className={cn(buttonClass, "bg-primary text-white hover:bg-primary/90")}>Continue</button>
            <button type="button" onClick={() => setOpen(false)} className={cn(buttonClass, "border border-border text-foreground hover:bg-muted")}>Cancel</button>
          </div>
        </form>
      ) : (
        <div role="alertdialog" aria-label="Confirm approving all" className="flex flex-col gap-3">
          <dl className="grid grid-cols-1 gap-2 text-[13px] sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted-foreground">Reason</dt><dd className="text-foreground">{reasonLabel(reason)}</dd>
            {needsExpiry && <><dt className="text-muted-foreground">Verified until</dt><dd className="text-foreground">{new Date(expiresOn).toLocaleDateString()}</dd></>}
            <dt className="text-muted-foreground">Note</dt><dd className="text-foreground">{note.trim()}</dd>
          </dl>
          <p className="text-[12px] text-muted-foreground">{ACTION_HELP.APPROVE} Each check is sent and confirmed on its own.</p>
          {run.isPending && <p role="status" className="text-[13px] text-foreground">Sending {Math.min(sent + 1, decidable.length)} of {decidable.length}…</p>}
          {run.error && <p role="alert" className="text-[13px] font-semibold text-red-700 dark:text-red-300">Stopped after {sent} of {decidable.length}: {errorText(run.error)}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={run.isPending} onClick={() => run.mutate()} className={cn(buttonClass, "bg-primary text-white hover:bg-primary/90")}>
              {run.isPending ? "Sending…" : `Confirm: approve ${decidable.length} checks`}
            </button>
            <button type="button" disabled={run.isPending} onClick={() => setReviewing(false)} className={cn(buttonClass, "border border-border text-foreground hover:bg-muted")}>Back</button>
          </div>
        </div>
      )}
    </section>
  );
}

// ── Profile ───────────────────────────────────────────────────────

/** Labelled details, two columns on wider screens. */
function Details({ fields }: { fields: ApplicantField[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {fields.map((f) => (
        <div key={f.label} className="flex min-w-0 flex-col gap-0.5">
          <dt className="font-poppins text-[12px] text-muted-foreground">{f.label}</dt>
          <dd className="break-words font-poppins text-[14px] text-foreground">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A vendor profile opens with who they are: the business, its owner (from
 * the identity check) and the customer support contact. Each check then
 * shows only its own part. "Business email/phone" is the older label of
 * the support contact.
 */
const VENDOR_PROFILE_ORDER = ["Business", "Legal name", "Representative", "Role", "Representative email", "Representative phone", "Support email", "Support phone"];
const SUPPORT_RENAME: Record<string, string> = { "Business email": "Support email", "Business phone": "Support phone" };

function vendorHeadline(main: ApplicantField[] | null | undefined, owner: ApplicantField[] | null | undefined): ApplicantField[] {
  const byLabel = new Map<string, string>();
  for (const f of [...(main ?? []), ...(owner ?? [])]) {
    const label = SUPPORT_RENAME[f.label] ?? f.label;
    if (VENDOR_PROFILE_ORDER.includes(label) && !byLabel.has(label)) byLabel.set(label, f.value);
  }
  return VENDOR_PROFILE_ORDER.filter((l) => byLabel.has(l)).map((label) => ({ label, value: byLabel.get(label) as string }));
}

function ProfileView({ productId, id, onBack }: { productId: string; id: string; onBack: () => void }) {
  const queryClient = useQueryClient();
  const opened = useQuery({ queryKey: ["verification-inbox", productId, "case", id], queryFn: () => verificationInbox.get(id) });
  const first = opened.data?.case;
  const ref = first ? profileRef(first) : "";
  const siblings = useQuery({
    queryKey: ["verification-inbox", productId, "profile", ref],
    enabled: ref.length >= 2,
    queryFn: () => verificationInbox.list({ product_id: productId, q: ref, order: "oldest" }),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["verification-inbox", productId] });
  const cases = useMemo(() => {
    if (!first) return [];
    const key = profileKey(first);
    const found = (siblings.data?.items ?? []).filter((c) => profileKey(c) === key);
    return sortChecks(found.some((c) => c.id === first.id) ? found : [first, ...found]);
  }, [first, siblings.data]);
  const main = cases.length ? mainCase(cases) : undefined;
  const applicant = useApplicant(productId, main, { stepUp: true });
  const vendor = main?.case_kind === "vendor-cases";
  // The owner's own contact comes with the vendor's identity check.
  const identity = vendor ? cases.find((c) => c.check_type === "IDENTITY") : undefined;
  const owner = useApplicant(productId, identity, { stepUp: true });
  const name = applicantName(applicant.data) ?? (main ? `${profileKind(main)} ${shortRef(profileRef(main))}` : "");
  const headline = vendor ? vendorHeadline(applicant.data, owner.data) : applicant.data ?? [];
  const open = cases.filter((c) => isOpenStatus(c.status));
  const oldest = open.map((c) => c.source_created_at ?? c.first_observed_at).filter((d): d is string => Boolean(d)).sort()[0];
  const days = open.length ? waitingDays(oldest) : null;

  return (
    <section aria-label="Verification profile" className="flex flex-col gap-5">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-2 self-start font-poppins text-[13px] font-semibold text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to the list
      </button>
      <ProductDataState title="Verification profile" loading={opened.isPending} error={opened.error} onRetry={() => opened.refetch()}>
        {main && (
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="break-words font-poppins text-[18px] font-semibold text-foreground">{name}</h2>
                  <span className="font-poppins text-[13px] text-muted-foreground">{profileKind(main)} · {shortRef(profileRef(main))}</span>
                </div>
                <div className="flex flex-col items-start gap-1.5 sm:items-end">
                  <span className="font-poppins text-[13px] text-foreground">
                    {open.length
                      ? `${open.length} of ${cases.length} ${cases.length === 1 ? "check needs" : "checks need"} review`
                      : `${cases.length} ${cases.length === 1 ? "check" : "checks"}, none waiting`}
                  </span>
                  {days !== null && <Waiting days={days} />}
                </div>
              </div>
              {hasApplicant(main) && applicant.isPending ? (
                <p className="font-poppins text-[13px] text-muted-foreground">Loading their details…</p>
              ) : applicant.error ? (
                <p role="alert" className="font-poppins text-[13px] text-red-700 dark:text-red-300">Their details couldn’t be loaded: {errorText(applicant.error)}</p>
              ) : headline.length ? (
                <Details fields={headline} />
              ) : (
                <p className="font-poppins text-[13px] text-muted-foreground">No contact details came with this submission.</p>
              )}
            </div>

            {/* Stays mounted so its result line survives the refresh. */}
            <ApproveAll cases={open} who={name} onDone={refresh} />

            <section aria-label="Checks" className="flex flex-col gap-3">
              <h3 className="font-poppins text-[15px] font-semibold text-foreground">Checks</h3>
              {siblings.isPending && <p className="font-poppins text-[13px] text-muted-foreground">Loading every check…</p>}
              <ol className="flex flex-col gap-3">
                {cases.map((c) => (
                  <li key={c.id}>
                    <CheckCard productId={productId} item={c} who={name} headline={headline} startOpen={c.id === id || cases.length === 1} onDone={refresh} />
                  </li>
                ))}
              </ol>
            </section>
          </div>
        )}
      </ProductDataState>
    </section>
  );
}

/** One check of a profile: its own details, documents, decision and history. */
function CheckCard({ productId, item, who, headline, startOpen, onDone }: { productId: string; item: InboxCase; who: string; headline: ApplicantField[]; startOpen: boolean; onDone: () => void }) {
  const [expanded, setExpanded] = useState(startOpen);
  const staffId = useAuthStore((s) => (s.user?.id ? String(s.user.id) : null));
  const detail = useQuery({ queryKey: ["verification-inbox", productId, "case", item.id], queryFn: () => verificationInbox.get(item.id), enabled: expanded });
  const vehicle = item.subject_type === "VEHICLE";
  // A vehicle's card is titled by the vehicle, so its details load up front.
  const applicant = useApplicant(productId, expanded || vehicle ? item : undefined, { stepUp: true });
  const c = detail.data?.case ?? item;
  const decisions = detail.data?.decisions ?? [];
  const sending = decisions.some((d) => ["AWAITING_APPROVAL", "SUBMITTING", "SUBMITTED"].includes(d.status));
  // Only what the profile header doesn't already show.
  const shown = new Set(headline.map((f) => `${f.label}\u0000${f.value}`));
  const own = (applicant.data ?? [])
    .map((f) => (c.case_kind === "vendor-cases" && SUPPORT_RENAME[f.label] ? { ...f, label: SUPPORT_RENAME[f.label] } : f))
    .filter((f) => !shown.has(`${f.label}\u0000${f.value}`));
  const days = isOpenStatus(c.status) ? waitingDays(c.source_created_at ?? c.first_observed_at) : null;
  const vehicleName = vehicle ? vehicleTitle(applicant.data) : null;
  const title = vehicleName ?? caseTitle(c);

  return (
    <div className="flex flex-col rounded-xl border border-border bg-card">
      <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} className="flex flex-wrap items-center justify-between gap-3 p-4 text-left font-poppins">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[15px] font-semibold text-foreground">{title}</span>
          <span className="text-[12px] text-muted-foreground">Submitted <TimeText iso={c.source_created_at} /></span>
        </span>
        <span className="flex items-center gap-3">
          {days !== null && <Waiting days={days} />}
          <StatusBadge status={c.status} />
          <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", expanded && "rotate-180")} aria-hidden="true" />
        </span>
      </button>
      {expanded && (
        <div className="flex flex-col gap-5 border-t border-border p-4">
          {own.length > 0 && <Details fields={own} />}
          {c.reason_code && <p className="font-poppins text-[13px] text-muted-foreground">Last reason: {reasonLabel(c.reason_code)}</p>}
          {c.case_kind === "provider-cases" || c.case_kind === "vendor-cases" ? <CaseDocuments productId={productId} item={c} /> : <OtherDocuments item={c} />}
          <section aria-label="Decision" className="flex flex-col gap-3">
            <h4 className="font-poppins text-[13px] font-semibold text-foreground">Your decision</h4>
            {sending
              ? <p className="font-poppins text-[13px] text-muted-foreground">A decision is already on its way. See its progress below.</p>
              : <DecideForm key={c.id + ":" + c.source_version} item={c} who={`${who} (${title.toLowerCase()})`} onDone={onDone} />}
          </section>
          {decisions.length > 0 && (
            <section aria-label="History" className="flex flex-col gap-3">
              <h4 className="font-poppins text-[13px] font-semibold text-foreground">History</h4>
              <ol className="flex flex-col gap-2">
                {decisions.map((d) => <DecisionRow key={d.id} decision={d} staffId={staffId} onChanged={onDone} />)}
              </ol>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

/** "2020 Toyota Corolla · E2E-TAX-001" from a vehicle's details. */
function vehicleTitle(fields: ApplicantField[] | null | undefined): string | null {
  const pick = (...labels: string[]) => fields?.find((f) => labels.includes(f.label))?.value;
  const name = pick("Vehicle", "Bike", "Truck");
  const plate = pick("Plate number");
  return name || plate ? [name, plate].filter(Boolean).join(" · ") : null;
}

/** Document references of a case family without an in-page viewer. */
function OtherDocuments({ item }: { item: InboxCase }) {
  return (
    <section aria-label="Documents" className="flex flex-col gap-2">
      <h4 className="font-poppins text-[13px] font-semibold text-foreground">Documents</h4>
      {item.documents_incomplete && <p role="alert" className="rounded-lg bg-amber-100 p-3 font-poppins text-[13px] text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Some documents couldn’t be loaded. Refresh before deciding.</p>}
      {(item.document_refs ?? []).length === 0 ? (
        <p className="font-poppins text-[13px] text-muted-foreground">No documents came with this submission.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {(item.document_refs ?? []).map((d, i) => (
            <li key={`${d.kind}-${d.reference ?? i}`} className="flex items-center gap-2 rounded-lg border border-border p-3 font-poppins text-[13px]">
              <FileCheck2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="text-foreground">{humanize(d.kind.replace(/^count:/, ""))}</span>
              {typeof d.count === "number" && <span className="text-muted-foreground">{d.count}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ── Section ───────────────────────────────────────────────────────

function Section({ entry, caseId, onCaseChange }: ProductInboxSectionProps) {
  const productId = entry.product.product_id;
  const queryClient = useQueryClient();
  const scope = useScopeSelection(entry.product.effective_scope, true);
  const staffId = useAuthStore((s) => s.user?.id);
  // The scope picker only matters when there is a real choice to make.
  const choices = Object.values(entry.product.effective_scope ?? {}).some((v) => Array.isArray(v) && v.length > 1);
  // Reads the product again when the page opens and every few minutes. It
  // only refreshes the queue: opening evidence must not change the version
  // under a reviewer, so this key sits outside the invalidated mirror prefix.
  const sync = useQuery({
    queryKey: ["verification-source", staffId, productId, scope.value],
    enabled: Boolean(staffId && scope.complete && !caseId),
    staleTime: 60_000,
    refetchInterval: (q) => q.state.error && !toProductApiError(q.state.error).retryable ? false : 300_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: (count, error) => count < 2 && toProductApiError(error).retryable,
    retryDelay: (count) => 5000 * 2 ** count,
    queryFn: async () => {
      const result = await verificationInbox.sync(productId, {
        market: scope.value.market ?? undefined, organization: scope.value.organization ?? undefined,
        zone: scope.value.zone ?? undefined, tenant: scope.value.tenant ?? undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ["verification-inbox", productId, "cases"] });
      await queryClient.invalidateQueries({ queryKey: ["verification-inbox", productId, "meta"] });
      return result;
    },
  });

  return (
    <div className="flex flex-col gap-4">
      {choices && <ScopeBar effective={entry.product.effective_scope} value={scope.value} onChange={(dim, v) => scope.set(dim, v)} requireZoneTenant label="Area" />}
      {!caseId && (
        <div className="flex flex-wrap items-center gap-2 font-poppins text-[12px] text-muted-foreground" role="status">
          {sync.isFetching
            ? <span className="inline-flex items-center gap-1.5"><RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Getting the latest submissions…</span>
            : sync.error
              ? <span className="font-semibold text-red-700 dark:text-red-300">Couldn’t get the latest submissions: {errorText(sync.error)}</span>
              : sync.dataUpdatedAt
                ? <span>Up to date as of {new Date(sync.dataUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                : null}
          {!sync.isFetching && (
            <button type="button" disabled={!staffId || !scope.complete} onClick={() => void sync.refetch({ cancelRefetch: false })} className="font-semibold text-primary underline-offset-2 hover:underline disabled:opacity-50">
              Refresh
            </button>
          )}
        </div>
      )}
      {caseId ? (
        <ProfileView productId={productId} id={caseId} onBack={() => onCaseChange(null)} />
      ) : (
        <CaseQueue productId={productId} onOpen={(id) => onCaseChange(id)} />
      )}
    </div>
  );
}

export interface ProductInboxSectionProps {
  entry: ProductWithCapability;
  /** The open case (controlled by the page, mirrored in `?case=`). */
  caseId: string | null;
  onCaseChange: (caseId: string | null) => void;
}

export default function ProductInboxSection(props: ProductInboxSectionProps) {
  const name = props.entry.product.display_name ?? props.entry.product.product_id;
  return (
    <MfaStepUpProvider description="Verification decisions need a recent confirmation. Enter the 6-digit code from your authenticator app.">
      <div className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-4 sm:p-6">
        <div>
          <h1 className="font-poppins text-[20px] font-semibold text-foreground">{name} verification</h1>
          <p className="mt-1 font-poppins text-[13px] text-muted-foreground">
            Check new riders, drivers, truck providers, vendors and fleet companies before they can work.
          </p>
        </div>
        <Section {...props} />
      </div>
    </MfaStepUpProvider>
  );
}
