"use client";

// Verification queue of one governed product through the HQ verification
// inbox (Karryam: dispatch riders, taxi drivers, truck providers, vendors,
// fleet companies). Cases are a mirror of the product's records: "Sync" reads
// them again through Product Integration Core. A decision is sent to the
// owning service; APPROVE and SUSPEND first need a second reviewer (a
// different leader or a Super/Executive account), then the requester runs it.
// Every outcome is confirmed by reading the case back, never assumed.

import { useMemo, useState } from "react";
import { ArrowLeft, FileCheck2, RefreshCw } from "lucide-react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Meta, TimeText } from "@/components/approvals/ApprovalCard";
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
  humanize,
  statusTone,
  SUBJECT_LABEL,
  verificationInbox,
  type InboxAction,
  type InboxCase,
  type InboxDecision,
} from "@/lib/verification-inbox.service";

const selectClass = "h-8 rounded-md border border-border bg-background px-2 font-poppins text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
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

const QUEUES = ["", "DISPATCH_RIDER", "TAXI_DRIVER", "TRUCK_PROVIDER", "VENDOR", "COMPANY", "VEHICLE"] as const;
const STATUS_FILTERS = ["", "PENDING_REVIEW", "MORE_INFO_REQUIRED", "VERIFIED", "REJECTED", "SUSPENDED"] as const;

// ── Queue ─────────────────────────────────────────────────────────

function CaseQueue({ productId, onOpen }: { productId: string; onOpen: (id: string) => void }) {
  const [subject, setSubject] = useState("");
  const [status, setStatus] = useState("PENDING_REVIEW");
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
        <label className="flex flex-col gap-1">
          <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Status</span>
          <select className={selectClass} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            {STATUS_FILTERS.map((s) => <option key={s || "all"} value={s}>{s ? humanize(s) : "All statuses"}</option>)}
          </select>
        </label>
        <RefreshButton onClick={() => void cases.refetch()} busy={cases.isFetching} label="Refresh queue" />
      </div>
      <ProductDataState
        title="Verification queue"
        loading={cases.isPending}
        error={cases.error}
        onRetry={() => cases.refetch()}
        empty={!!cases.data && items.length === 0}
        emptyMessage="Nothing here. Use Sync to read the latest submissions from the product."
      >
        <div className="overflow-x-auto rounded-[10px] border border-border">
          <table className="w-full min-w-[640px] text-left font-poppins text-[12px]">
            <thead className="bg-muted/40 text-[11px] text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Who</th>
                <th scope="col" className="px-3 py-2 font-medium">Case</th>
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
                      {SUBJECT_LABEL[c.subject_type]?.replace(/s$/, "") ?? humanize(c.subject_type)}
                    </button>
                    <span className="block break-all font-mono text-[10px] text-muted-foreground">{c.subject_id ?? c.organization_id ?? "—"}</span>
                  </td>
                  <td className="px-3 py-2">{humanize(c.case_kind)}</td>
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
  AWAITING_APPROVAL: "Waiting for a second reviewer",
  SUBMITTING: "Sending",
  SUBMITTED: "Sent, waiting for confirmation",
  CONFIRMED: "Confirmed by the product",
  FAILED: "Refused by the product",
  CANCELLED: "Cancelled",
  SUPERSEDED: "Out of date (the case changed)",
};

function DecisionRow({ decision, staffId, onChanged }: { decision: InboxDecision; staffId: string | null; onChanged: () => void }) {
  const { withStepUp } = useMfaStepUp();
  const mine = staffId !== null && decision.requester_id === staffId;
  const request = useQuery({
    queryKey: ["product-action-request", decision.action_request_id],
    queryFn: () => verificationInbox.request(decision.action_request_id as string),
    enabled: decision.mode === "APPROVAL" && decision.status === "AWAITING_APPROVAL" && !!decision.action_request_id,
  });
  const [note, setNote] = useState("");
  const run = useMutation({
    mutationFn: (step: "approve" | "reject" | "execute" | "readback") => withStepUp<unknown>(() => {
      if (step === "approve") return verificationInbox.approveRequest(decision.action_request_id as string, note || "Checked the documents");
      if (step === "reject") return verificationInbox.rejectRequest(decision.action_request_id as string, note || "Not agreed");
      if (step === "execute") return verificationInbox.execute(decision.id);
      return verificationInbox.readback(decision.id);
    }),
    onSuccess: onChanged,
  });
  const approved = request.data?.status === "APPROVED";
  const pending = request.data?.status === "PENDING";

  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3 font-poppins text-[12px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold text-foreground">{ACTION_LABEL[decision.action]} · <span className="font-mono text-[11px] font-normal text-muted-foreground">{decision.reason_code}</span></span>
        <span className="text-[11px] text-muted-foreground">{mine ? "You" : decision.requester_id} · <TimeText iso={decision.created_at} /></span>
      </div>
      {decision.note && <p className="text-foreground">{decision.note}</p>}
      <p className={cn("text-[11px]", decision.status === "FAILED" ? "text-red-600 dark:text-red-400" : "text-muted-foreground")}>
        {DECISION_STATUS[decision.status] ?? humanize(decision.status)}
        {decision.status === "AWAITING_APPROVAL" && approved && " · approved, ready to run"}
        {decision.failure_reason && ` · ${humanize(decision.failure_reason)}`}
        {decision.confirmed_status && ` · case is now ${humanize(decision.confirmed_status)}`}
      </p>

      {decision.status === "AWAITING_APPROVAL" && !mine && pending && (
        <div className="flex flex-col gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Note for the record (optional)" className="h-8 rounded-md border border-border bg-background px-2 text-[12px]" />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={run.isPending} onClick={() => run.mutate("approve")} className={cn(buttonClass, "bg-primary text-white hover:bg-primary/90")}>Agree and approve</button>
            <button type="button" disabled={run.isPending} onClick={() => run.mutate("reject")} className={cn(buttonClass, "border border-border text-foreground hover:bg-muted")}>Do not agree</button>
          </div>
        </div>
      )}
      {decision.status === "AWAITING_APPROVAL" && mine && pending && (
        <p className="text-[11px] text-muted-foreground">Another leader (or a Super/Executive account) must agree before this is sent.</p>
      )}
      {decision.status === "AWAITING_APPROVAL" && mine && approved && (
        <button type="button" disabled={run.isPending} onClick={() => run.mutate("execute")} className={cn(buttonClass, "self-start bg-primary text-white hover:bg-primary/90")}>Send to the product</button>
      )}
      {decision.status === "SUBMITTED" && (
        <button type="button" disabled={run.isPending} onClick={() => run.mutate("readback")} className={cn(buttonClass, "self-start border border-border text-foreground hover:bg-muted")}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Check the result
        </button>
      )}
      {run.error && <p role="alert" className="text-[11px] text-red-600 dark:text-red-400">{errorText(run.error)}</p>}
    </li>
  );
}

function DecideForm({ item, secondReviewer, onDone }: { item: InboxCase; secondReviewer: InboxAction[]; onDone: () => void }) {
  const { withStepUp } = useMfaStepUp();
  const actions = actionsForStatus(item.status);
  const [action, setAction] = useState<InboxAction | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const needsExpiry = action === "APPROVE" && item.case_kind === "vendor-cases";
  const decide = useMutation({
    mutationFn: () => withStepUp(() => verificationInbox.decide(item.id, {
      action: action as InboxAction, reason_code: reason, note: note.trim(),
      ...(needsExpiry ? { params: { expires_on: expiresOn } } : {}),
    })),
    onSuccess: () => { setAction(null); setReason(""); setNote(""); onDone(); },
  });

  if (!item.decidable) return <p className="font-poppins text-[12px] text-muted-foreground">This record is shown for information; decisions are made on its case.</p>;
  if (!actions.length) return <p className="font-poppins text-[12px] text-muted-foreground">No decision applies while the case is {humanize(item.status).toLowerCase()}.</p>;

  const pick = (a: InboxAction) => { setAction(a); setReason(ACTION_REASONS[a][0]); };
  const valid = action && reason && note.trim().length >= 3 && (!needsExpiry || /^\d{4}-\d{2}-\d{2}$/.test(expiresOn));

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
        <form className="flex flex-col gap-2 rounded-md border border-border p-3" onSubmit={(e) => { e.preventDefault(); if (valid) decide.mutate(); }}>
          <label className="flex flex-col gap-1">
            <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Reason</span>
            <select className={selectClass} value={reason} onChange={(e) => setReason(e.target.value)}>
              {ACTION_REASONS[action].map((r) => <option key={r} value={r}>{humanize(r)}</option>)}
            </select>
          </label>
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
          {secondReviewer.includes(action) && <p className="font-poppins text-[11px] text-muted-foreground">A second reviewer must agree before this is sent.</p>}
          {decide.error && <p role="alert" className="font-poppins text-[11px] text-red-600 dark:text-red-400">{errorText(decide.error)}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={!valid || decide.isPending} className={cn(buttonClass, "bg-primary text-white hover:bg-primary/90")}>
              {decide.isPending ? "Sending…" : secondReviewer.includes(action) ? "Request approval" : ACTION_LABEL[action]}
            </button>
            <button type="button" onClick={() => setAction(null)} className={cn(buttonClass, "border border-border text-foreground hover:bg-muted")}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}

// ── Case ──────────────────────────────────────────────────────────

function CaseView({ productId, id, secondReviewer, onBack }: { productId: string; id: string; secondReviewer: InboxAction[]; onBack: () => void }) {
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
                  <h2 className="font-poppins text-[14px] font-semibold text-foreground">{SUBJECT_LABEL[c.subject_type]?.replace(/s$/, "") ?? humanize(c.subject_type)} · {humanize(c.case_kind)}</h2>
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

            <section aria-label="Documents" className="flex flex-col gap-2">
              <h3 className="font-poppins text-[13px] font-semibold text-foreground">Documents</h3>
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

            <section aria-label="Decision" className="flex flex-col gap-2">
              <h3 className="font-poppins text-[13px] font-semibold text-foreground">Decision</h3>
              {open ? <p className="font-poppins text-[12px] text-muted-foreground">A decision is in progress below.</p> : <DecideForm item={c} secondReviewer={secondReviewer} onDone={refresh} />}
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

function Section({ entry, caseId, onCaseChange, secondReviewer }: ProductInboxSectionProps & { secondReviewer: InboxAction[] }) {
  const productId = entry.product.product_id;
  const queryClient = useQueryClient();
  const scope = useScopeSelection(entry.product.effective_scope, true);
  const sync = useMutation({
    mutationFn: () => verificationInbox.sync(productId, {
      market: scope.value.market ?? undefined, organization: scope.value.organization ?? undefined,
      zone: scope.value.zone ?? undefined, tenant: scope.value.tenant ?? undefined,
    }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["verification-inbox", productId] }),
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <ScopeBar effective={entry.product.effective_scope} value={scope.value} onChange={(dim, v) => scope.set(dim, v)} requireZoneTenant label="Verification scope" />
        <button type="button" disabled={!scope.complete || sync.isPending} onClick={() => sync.mutate()} className={cn(buttonClass, "bg-primary text-white hover:bg-primary/90")}>
          <RefreshCw className={cn("h-3.5 w-3.5", sync.isPending && "animate-spin")} aria-hidden="true" /> {sync.isPending ? "Syncing…" : "Sync submissions"}
        </button>
      </div>
      {sync.data && <p role="status" className="font-poppins text-[11px] text-muted-foreground">Read {sync.data.observed} records: {sync.data.inserted} new, {sync.data.updated} changed.</p>}
      {sync.error && <p role="alert" className="font-poppins text-[11px] text-red-600 dark:text-red-400">{errorText(sync.error)}</p>}
      {caseId ? (
        <CaseView productId={productId} id={caseId} secondReviewer={secondReviewer} onBack={() => onCaseChange(null)} />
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
  const meta = useQuery({ queryKey: ["verification-inbox", "meta"], queryFn: verificationInbox.meta, staleTime: 60_000 });
  const secondReviewer = useMemo(() => meta.data?.second_reviewer_actions ?? ["APPROVE", "SUSPEND"], [meta.data]) as InboxAction[];
  return (
    <MfaStepUpProvider description="Verification decisions need a recent confirmation. Enter the 6-digit code from your authenticator app.">
      <div className="flex flex-col gap-4 rounded-[12px] border border-border bg-card p-4 sm:p-5">
        <div>
          <h1 className="font-poppins text-[15px] font-semibold text-foreground">{name} verification</h1>
          <p className="mt-0.5 font-poppins text-[12px] text-muted-foreground">
            Check riders, drivers, truck providers, vendors and fleet companies. Approvals and suspensions need a second reviewer.
          </p>
        </div>
        <Section {...props} secondReviewer={secondReviewer} />
      </div>
    </MfaStepUpProvider>
  );
}
