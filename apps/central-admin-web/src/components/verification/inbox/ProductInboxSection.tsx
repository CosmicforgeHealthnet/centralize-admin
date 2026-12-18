"use client";

// Verification queue of one governed product through the HQ verification
// inbox (Karryam: dispatch riders, taxi drivers, truck providers, vendors,
// fleet companies). Cases are a mirror of the product's records: "Sync" reads
// them again through Product Integration Core. A decision is sent to the
// owning service after confirmation.
// Every outcome is confirmed by reading the case back, never assumed.

import { useState } from "react";
import { ArrowLeft, FileCheck2, RefreshCw } from "lucide-react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Meta, TimeText } from "@/components/approvals/ApprovalCard";
import PickList from "@/components/ui/pick-list";
import CaseDocuments from "./CaseDocuments";
import ScopeBar from "@/components/approvals/ScopeBar";
import { MfaStepUpProvider } from "@/components/products/MfaStepUp";
import ProductDataState, { RefreshButton } from "@/components/products/ProductDataState";
import { useMfaStepUp } from "@/lib/mfa-step-up";
import { useScopeSelection, type ProductWithCapability } from "@/lib/products.discovery";
import { toProductApiError } from "@/lib/products.service";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth.store";
import {
  ACTION_LABEL,
  ACTION_REASONS,
  actionsForStatus,
  caseTitle,
  subjectName,
  humanize,
  statusTone,
  SUBJECT_LABEL,
  verificationInbox,
  type InboxAction,
  type InboxCase,
  type InboxDecision,
} from "@/lib/verification-inbox.service";

const inputClass = "h-8 rounded-md border border-border bg-background px-2 font-poppins text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const buttonClass = "inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 font-poppins text-[12px] font-medium disabled:opacity-60";

const TONE: Record<ReturnType<typeof statusTone>, string> = {
  open: "bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300",
  good: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  bad: "bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300",
  muted: "bg-muted text-muted-foreground",
};

function StatusBadge({ status }: { status: string }) {
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 font-poppins text-[10px] font-semibold", TONE[statusTone(status)])}>{humanize(status)}</span>;
}

function errorText(err: unknown): string {
  const e = toProductApiError(err);
  return e.message || humanize(e.reason || e.code);
}

const QUEUES = ["", "DISPATCH_RIDER", "TAXI_DRIVER", "TRUCK_PROVIDER", "VENDOR", "VENDOR_BRANCH", "BRAND", "COMPANY", "VEHICLE", "OTHER"] as const;
const STATUS_FILTERS = ["", "PENDING", "IN_PROGRESS", "PENDING_REVIEW", "MORE_INFO_REQUIRED", "CHANGES_REQUIRED", "VERIFIED", "REJECTED", "SUSPENDED", "EXPIRED"] as const;

// ── Queue ─────────────────────────────────────────────────────────

function CaseQueue({ productId, onOpen }: { productId: string; onOpen: (id: string) => void }) {
  const [subject, setSubject] = useState("");
  const [status, setStatus] = useState("");
  const cases = useInfiniteQuery({
    queryKey: ["verification-inbox", productId, "cases", subject, status],
    queryFn: ({ pageParam }) => verificationInbox.list({ product_id: productId, subject_type: subject || undefined, status: status || undefined, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  const items = cases.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section aria-label="Verification queue" className="flex flex-col gap-3">
      <div role="tablist" aria-label="Who is being verified" className="flex flex-wrap gap-1.5">
        {QUEUES.map((q) => (
          <button
            key={q || "all"}
            type="button"
            role="tab"
            aria-selected={subject === q}
            onClick={() => setSubject(q)}
            className={cn(
              "rounded-[8px] border px-3 py-1.5 font-poppins text-[12px] transition-all",
              subject === q ? "border-primary bg-primary font-semibold text-white" : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
            )}
          >
            {q ? SUBJECT_LABEL[q] : "Everyone"}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Status</span>
          <PickList label="Filter by status" value={status} onChange={setStatus} options={STATUS_FILTERS.map((s) => ({ value: s, label: s ? humanize(s) : "All statuses" }))} />
        </div>
        <RefreshButton onClick={() => void cases.refetch()} busy={cases.isFetching} label="Refresh queue" />
      </div>
      <ProductDataState
        title="Verification queue"
        loading={cases.isPending}
        error={cases.error}
        onRetry={() => cases.refetch()}
        empty={!!cases.data && items.length === 0}
        emptyMessage="No submissions match this queue."
      >
        <ul className="flex flex-col gap-2 sm:hidden">
          {items.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onOpen(c.id)} className="flex w-full flex-col gap-1.5 rounded-[10px] border border-border bg-card p-3 text-left font-poppins hover:border-primary/40">
                <span className="flex items-start justify-between gap-2">
                  <span className="text-[13px] font-semibold text-foreground">{subjectName(c.subject_type)}</span>
                  <StatusBadge status={c.status} />
                </span>
                <span className="text-[12px] text-foreground">{caseTitle(c)}</span>
                <span className="break-all font-mono text-[10px] text-muted-foreground">{c.subject_id ?? c.organization_id ?? "—"}</span>
                <span className="text-[11px] text-muted-foreground">{documentCount(c)} documents · <TimeText iso={c.source_created_at ?? c.first_observed_at} /></span>
              </button>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto rounded-[10px] border border-border sm:block">
          <table className="w-full text-left font-poppins text-[12px]">
            <thead className="bg-muted/40 text-[11px] text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Who</th>
                <th scope="col" className="px-3 py-2 font-medium">Check</th>
                <th scope="col" className="px-3 py-2 font-medium">Status</th>
                <th scope="col" className="px-3 py-2 font-medium">Documents</th>
                <th scope="col" className="px-3 py-2 font-medium">Submitted</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} onClick={() => onOpen(c.id)} className="cursor-pointer border-t border-border hover:bg-muted/30">
                  <td className="px-3 py-2">
                    <button type="button" onClick={() => onOpen(c.id)} className="text-left font-semibold text-primary underline-offset-2 hover:underline">
                      {subjectName(c.subject_type)}
                    </button>
                    <span className="block break-all font-mono text-[10px] text-muted-foreground">{c.subject_id ?? c.organization_id ?? "—"}</span>
                  </td>
                  <td className="px-3 py-2">{caseTitle(c)}</td>
                  <td className="px-3 py-2"><StatusBadge status={c.status} /></td>
                  <td className="px-3 py-2">{documentCount(c)}</td>
                  <td className="px-3 py-2"><TimeText iso={c.source_created_at ?? c.first_observed_at} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {cases.hasNextPage && (
          <button type="button" onClick={() => void cases.fetchNextPage()} disabled={cases.isFetchingNextPage} className={cn(buttonClass, "mt-2 self-center border border-border text-foreground hover:bg-muted")}>
            {cases.isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        )}
      </ProductDataState>
    </section>
  );
}

function documentCount(c: InboxCase): string {
  const refs = c.document_refs ?? [];
  const counted = refs.find((r) => typeof r.count === "number");
  if (counted) return String(counted.count);
  return refs.length ? String(refs.length) : "—";
}

// ── Decisions ─────────────────────────────────────────────────────

const DECISION_STATUS: Record<string, string> = {
  AWAITING_APPROVAL: "Legacy decision awaiting reconciliation",
  SUBMITTING: "Sending",
  SUBMITTED: "Sent, waiting for confirmation",
  CONFIRMED: "Confirmed by the product",
  FAILED: "Refused by the product",
  CANCELLED: "Cancelled",
  SUPERSEDED: "Superseded",
};

function DecisionRow({ decision, staffId, onChanged }: { decision: InboxDecision; staffId: string | null; onChanged: () => void }) {
  const { withStepUp } = useMfaStepUp();
  const mine = staffId !== null && decision.requester_id === staffId;
  const run = useMutation({
    mutationFn: () => withStepUp(() => verificationInbox.readback(decision.id)),
    onSuccess: onChanged,
  });

  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3 font-poppins text-[12px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold text-foreground">{ACTION_LABEL[decision.action]} · <span className="font-mono text-[11px] font-normal text-muted-foreground">{decision.reason_code}</span></span>
        <span className="text-[11px] text-muted-foreground">{mine ? "You" : decision.requester_id} · <TimeText iso={decision.created_at} /></span>
      </div>
      {decision.note && <p className="text-foreground">{decision.note}</p>}
      <p className={cn("text-[11px]", decision.status === "FAILED" ? "text-red-600 dark:text-red-400" : "text-muted-foreground")}>
        {DECISION_STATUS[decision.status] ?? humanize(decision.status)}
        {decision.failure_reason && ` · ${humanize(decision.failure_reason)}`}
        {decision.confirmed_status && ` · case is now ${humanize(decision.confirmed_status)}`}
      </p>

      {decision.status === "SUBMITTED" && (
        <button type="button" disabled={run.isPending} onClick={() => run.mutate()} className={cn(buttonClass, "self-start border border-border text-foreground hover:bg-muted")}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Check the result
        </button>
      )}
      {run.error && <p role="alert" className="text-[11px] text-red-600 dark:text-red-400">{errorText(run.error)}</p>}
    </li>
  );
}

function DecideForm({ item, onDone }: { item: InboxCase; onDone: () => void }) {
  const { withStepUp } = useMfaStepUp();
  const actions = actionsForStatus(item.status, item.case_kind);
  const [action, setAction] = useState<InboxAction | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [appeal, setAppeal] = useState("");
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
      if (decision.status === "SUBMITTED") {
        // A failed observation can be retried without resubmitting the decision.
        await verificationInbox.readback(decision.id).catch(() => undefined);
      }
      onDone();
    },
  });

  if (!item.decidable) return <p className="font-poppins text-[12px] text-muted-foreground">This case is read-only for your account.</p>;
  if (!actions.length) return <p className="font-poppins text-[12px] text-muted-foreground">No decision applies while the case is {humanize(item.status).toLowerCase()}.</p>;

  const pick = (a: InboxAction) => { setAppeal(""); setAction(a); setReason(ACTION_REASONS[a][0]); };
  const valid = action && reason && (action !== "REOPEN_CASE" || appeal.trim()) && note.trim().length >= 3 && (!needsExpiry || /^\d{4}-\d{2}-\d{2}$/.test(expiresOn));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => pick(a)}
            className={cn(buttonClass, action === a
              ? a === "REJECT" || a === "SUSPEND" ? "bg-red-600 text-white" : "bg-primary text-white"
              : "border border-border text-foreground hover:bg-muted")}
          >
            {ACTION_LABEL[a]}
          </button>
        ))}
      </div>
      {action && (
        <form className="flex flex-col gap-2 rounded-md border border-border p-3" onSubmit={(e) => { e.preventDefault(); if (valid && window.confirm(`${ACTION_LABEL[action]} for ${item.subject_id ?? item.case_reference}?\n${humanize(reason)}\n${note.trim()}`)) decide.mutate(); }}>
          <div className="flex flex-col gap-1">
            <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Reason</span>
            <PickList label="Reason" value={reason} onChange={setReason} className="sm:max-w-xs" options={ACTION_REASONS[action].map((r) => ({ value: r, label: humanize(r) }))} />
          </div>
          {action === "REOPEN_CASE" && (
            <label className="flex flex-col gap-1">
              <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Appeal reference</span>
              <input required maxLength={128} value={appeal} onChange={(e) => setAppeal(e.target.value)} className={cn(inputClass, "sm:max-w-xs")} />
            </label>
          )}
          {needsExpiry && (
            <label className="flex flex-col gap-1">
              <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Approval valid until</span>
              <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 font-poppins text-[12px]" />
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {action === "REQUEST_MORE_INFO" ? "What they need to fix" : "Note"}
            </span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} className="rounded-md border border-border bg-background p-2 font-poppins text-[12px]" />
          </label>
          {decide.error && <p role="alert" className="font-poppins text-[11px] text-red-600 dark:text-red-400">{errorText(decide.error)}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={!valid || decide.isPending} className={cn(buttonClass, "bg-primary text-white hover:bg-primary/90")}>
              {decide.isPending ? "Sending…" : ACTION_LABEL[action]}
            </button>
            <button type="button" onClick={() => setAction(null)} className={cn(buttonClass, "border border-border text-foreground hover:bg-muted")}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}

// ── Case ──────────────────────────────────────────────────────────

function CaseView({ productId, id, onBack }: { productId: string; id: string; onBack: () => void }) {
  const queryClient = useQueryClient();
  const staffId = useAuthStore((s) => (s.user?.id ? String(s.user.id) : null));
  const detail = useQuery({ queryKey: ["verification-inbox", productId, "case", id], queryFn: () => verificationInbox.get(id) });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["verification-inbox", productId] });
  const c = detail.data?.case;
  const decisions = detail.data?.decisions ?? [];
  const open = decisions.some((d) => ["AWAITING_APPROVAL", "SUBMITTING", "SUBMITTED"].includes(d.status));

  return (
    <section aria-label="Verification case" className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 font-poppins text-[12px] font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to the queue
        </button>
        <RefreshButton onClick={refresh} busy={detail.isFetching} label="Refresh case" />
      </div>
      <ProductDataState title="Verification case" loading={detail.isPending} error={detail.error} onRetry={() => detail.refetch()}>
        {c && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 rounded-[10px] border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col">
                  <h2 className="font-poppins text-[14px] font-semibold text-foreground">{subjectName(c.subject_type)} · {caseTitle(c)}</h2>
                  <span className="break-all font-mono text-[11px] text-muted-foreground">{c.case_reference}</span>
                </div>
                <StatusBadge status={c.status} />
              </div>
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Meta label="Person or business">{c.subject_id ?? "—"}</Meta>
                <Meta label="Company">{c.organization_id ?? "—"}</Meta>
                <Meta label="From">{c.source_service}</Meta>
                <Meta label="Submitted"><TimeText iso={c.source_created_at} /></Meta>
                <Meta label="Last change"><TimeText iso={c.source_updated_at} /></Meta>
                <Meta label="Last read"><TimeText iso={c.last_observed_at} /></Meta>
                {c.reason_code && <Meta label="Reason">{humanize(c.reason_code)}</Meta>}
              </dl>
            </div>

            {c.case_kind === "provider-cases" || c.case_kind === "vendor-cases" ? (
              <CaseDocuments productId={productId} item={c} />
            ) : (
              <section aria-label="Documents" className="flex flex-col gap-2">
                <h3 className="font-poppins text-[13px] font-semibold text-foreground">Documents</h3>
                {c.documents_incomplete && <p role="alert" className="rounded-md bg-amber-100 p-2 font-poppins text-[12px] text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Some document references could not be loaded. Refresh before deciding.</p>}
                {(c.document_refs ?? []).length === 0 ? (
                  <p className="font-poppins text-[12px] text-muted-foreground">No documents were listed for this case.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {(c.document_refs ?? []).map((d, i) => (
                      <li key={`${d.kind}-${d.reference ?? i}`} className="flex items-center gap-2 rounded-md border border-border p-2 font-poppins text-[12px]">
                        <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="text-foreground">{humanize(d.kind.replace(/^count:/, ""))}</span>
                        <span className="break-all font-mono text-[11px] text-muted-foreground">{typeof d.count === "number" ? d.count : d.reference}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section aria-label="Decision" className="flex flex-col gap-2">
              <h3 className="font-poppins text-[13px] font-semibold text-foreground">Decision</h3>
              {open ? <p className="font-poppins text-[12px] text-muted-foreground">A decision is in progress below.</p> : <DecideForm key={c.id + ":" + c.source_version} item={c} onDone={refresh} />}
            </section>

            {decisions.length > 0 && (
              <section aria-label="Decisions" className="flex flex-col gap-2">
                <h3 className="font-poppins text-[13px] font-semibold text-foreground">History</h3>
                <ol className="flex flex-col gap-2">
                  {decisions.map((d) => <DecisionRow key={d.id} decision={d} staffId={staffId} onChanged={refresh} />)}
                </ol>
              </section>
            )}
          </div>
        )}
      </ProductDataState>
    </section>
  );
}

// ── Section ───────────────────────────────────────────────────────

function Section({ entry, caseId, onCaseChange }: ProductInboxSectionProps) {
  const productId = entry.product.product_id;
  const queryClient = useQueryClient();
  const scope = useScopeSelection(entry.product.effective_scope, true);
  const staffId = useAuthStore((s) => s.user?.id);
  // Only refresh the queue. Opening evidence must not change the version
  // under a reviewer. Keep this key outside the invalidated mirror prefix.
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
      return result;
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <ScopeBar effective={entry.product.effective_scope} value={scope.value} onChange={(dim, v) => scope.set(dim, v)} requireZoneTenant label="Verification scope" />
        {!caseId && <button type="button" disabled={!staffId || !scope.complete || sync.isFetching} onClick={() => void sync.refetch({ cancelRefetch: false })} className={cn(buttonClass, "bg-primary text-white hover:bg-primary/90")}>
          <RefreshCw className={cn("h-3.5 w-3.5", sync.isFetching && "animate-spin")} aria-hidden="true" /> {sync.isFetching ? "Syncing…" : "Sync submissions"}
        </button>}
      </div>
      {!caseId && sync.data && !sync.error && <p role="status" className="font-poppins text-[11px] text-muted-foreground">Submissions checked {sync.data.observed} · {sync.data.inserted} new, {sync.data.updated} changed.</p>}
      {!caseId && sync.error && <p role="alert" className="font-poppins text-[11px] text-red-600 dark:text-red-400">{errorText(sync.error)}</p>}
      {caseId ? (
        <CaseView productId={productId} id={caseId} onBack={() => onCaseChange(null)} />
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
      <div className="flex flex-col gap-4 rounded-[12px] border border-border bg-card p-4 sm:p-5">
        <div>
          <h1 className="font-poppins text-[15px] font-semibold text-foreground">{name} verification</h1>
          <p className="mt-0.5 font-poppins text-[12px] text-muted-foreground">
            Check riders, drivers, truck providers, vendors and fleet companies.
          </p>
        </div>
        <Section {...props} />
      </div>
    </MfaStepUpProvider>
  );
}
