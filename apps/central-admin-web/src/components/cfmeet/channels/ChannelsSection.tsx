"use client";

// CF Meet · Channels (/dashboard/cfmeet?section=channels): channel
// verification and moderation by HQ (cfmeet ADR 0072). Channel owners apply
// for verification and users report channels and posts in CF Meet; only HQ
// decides. Four views over `cfmeet.messaging.read`:
//
//   Verification queue  applications (pending first), the applicant channel,
//                       approve / reject, and revoke a granted badge
//   Reports             channel and post reports, resolve as actioned or dismissed
//   Channel             one channel by id: state and counts, restrict / suspend /
//                       ban / restore, revoke verification, take down a post
//   Action history      every verification and moderation action HQ took
//
// Every action is R3 and needs a second staff member (ChannelCommands).
// CF Meet shares handles, codes, states, counts and times only.

import { useMemo, useState } from "react";
import { ArrowLeft, BadgeCheck, Search } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Meta, TimeText } from "@/components/approvals/ApprovalCard";
import ProductDataState, { RefreshButton } from "@/components/products/ProductDataState";
import ServiceDataState from "@/components/shared/ServiceDataState";
import { collectionExposure } from "@/components/verification/products/verification-cases";
import { useProductResource, useProductResourcesInfinite } from "@/lib/products.queries";
import { qualityOf } from "@/lib/products.service";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth.store";
import type { ResourceDetailQuery } from "@/types/products.types";
import type { CfMeetCapabilities, CfMeetScope } from "../catalog";
import ChannelCommands, { CFMEET } from "./ChannelCommands";
import {
  ABUSE_PURPOSE,
  ACTION_LABEL,
  CHANNEL_COLLECTIONS,
  codeLabel,
  commandScopeOf,
  defaultPurpose,
  MESSAGING_READ,
  moderationActionsFor,
  postTargetId,
  readQueryOf,
  REPORT_ACTIONS,
  REPORT_STATES,
  REVOKE_ACTION,
  scopeComplete,
  STATE_LABEL,
  TAKEDOWN_ACTION,
  TARGET,
  UUID,
  VERIFICATION_ACTIONS,
  VERIFICATION_PURPOSE,
  VERIFICATION_STATES,
  type Channel,
  type ChannelAction,
  type ChannelPurpose,
  type ChannelReport,
  type ChannelVerification,
  type Page,
} from "./channels";

const selectClass = "h-8 rounded-md border border-border bg-background px-2 font-poppins text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const inputClass = "h-8 rounded-md border border-border bg-background px-2 font-mono text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const linkButton = "break-all text-left font-mono text-[11px] font-semibold text-primary underline-offset-2 hover:underline";
const loadMoreClass = "mt-2 self-center rounded-md border border-border px-3 py-1.5 font-poppins text-[12px] font-medium text-foreground hover:bg-muted disabled:opacity-60";

const TONE: Record<string, string> = {
  PENDING: "bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300",
  OPEN: "bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300",
  APPROVED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  ACTIVE: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  ACTIONED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  RESTRICTED: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  SUSPENDED: "bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300",
  BANNED: "bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300",
  REJECTED: "bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300",
  REVOKED: "bg-muted text-muted-foreground",
  DISMISSED: "bg-muted text-muted-foreground",
};

export function ChannelStateBadge({ state }: { state: string }) {
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 font-poppins text-[10px] font-semibold", TONE[state] ?? "bg-muted text-foreground")}>{STATE_LABEL[state] ?? codeLabel(state)}</span>;
}

function CollectionBlocked({ title, state }: { title: string; state: string }) {
  return (
    <section role="alert" className="rounded-lg border border-border bg-card p-3 text-center font-poppins text-[12px] text-muted-foreground">
      {title} blocked: this collection is <span className="font-mono">{state}</span> at CF Meet.
    </section>
  );
}

function useExposure(caps: CfMeetCapabilities, collection: string) {
  const exposure = collectionExposure(caps, MESSAGING_READ, collection);
  return { exposure, blocked: exposure !== null && exposure !== "READ_ONLY" };
}

/** Shared context of every view. */
interface Ctx {
  caps: CfMeetCapabilities;
  scope: CfMeetScope;
  staffId: string | null;
  refresh: () => void;
}

// ── One channel (detail, moderation, revoke, takedown) ────────────

function ChannelCard({ channel }: { channel: Channel }) {
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <h3 className="flex items-center gap-1.5 font-poppins text-[14px] font-semibold text-foreground">
            {channel.handle ? `@${channel.handle}` : "Channel without a handle"}
            {channel.verified && <BadgeCheck className="h-4 w-4 text-sky-600" aria-label="Verified" />}
          </h3>
          <span className="break-all font-mono text-[11px] text-muted-foreground">{channel.channel_id}</span>
        </div>
        <ChannelStateBadge state={channel.moderation_state} />
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Meta label="Verified">{channel.verified ? <>Yes, since <TimeText iso={channel.verified_at} /></> : "No"}</Meta>
        <Meta label="Moderation reason">{codeLabel(channel.moderation_reason)}</Meta>
        <Meta label="Visibility">{codeLabel(channel.visibility)}</Meta>
        <Meta label="Category">{codeLabel(channel.category)}</Meta>
        <Meta label="Country">{channel.country ?? "—"}</Meta>
        <Meta label="Language">{channel.language ?? "—"}</Meta>
        <Meta label="Followers">{channel.follower_count.toLocaleString()}</Meta>
        <Meta label="Posts">{channel.post_count.toLocaleString()}</Meta>
        <Meta label="Open reports">{channel.open_reports.toLocaleString()}</Meta>
        <Meta label="Version">{channel.version}</Meta>
        <Meta label="Created"><TimeText iso={channel.created_at} /></Meta>
        <Meta label="State changed"><TimeText iso={channel.moderation_changed_at} /></Meta>
      </dl>
    </div>
  );
}

function TakedownPanel({ ctx, channel, query, initialPost }: { ctx: Ctx; channel: Channel; query: ResourceDetailQuery; initialPost: string | null }) {
  const [postId, setPostId] = useState(initialPost ?? "");
  const id = postId.trim().toLowerCase();
  const valid = UUID.test(id);
  return (
    <section aria-label="Take down a post" className="flex flex-col gap-2">
      <h3 className="font-poppins text-[13px] font-semibold text-foreground">Take down a post</h3>
      <p className="font-poppins text-[11px] text-muted-foreground">HQ never sees posts. Use the post id from a report. The post, its reactions and its media are removed, and its open reports are actioned.</p>
      <label className="flex max-w-[420px] flex-col gap-1">
        <span className="font-poppins text-[11px] text-muted-foreground">Post id</span>
        <input className={inputClass} value={postId} onChange={(e) => setPostId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" aria-label="Post id" />
      </label>
      <ChannelCommands
        label="Post actions"
        actions={[TAKEDOWN_ACTION]}
        target={{ type: TARGET.post, id: postTargetId(channel.channel_id, valid ? id : "") }}
        matchTarget={(t) => t.startsWith(channel.channel_id + ":")}
        version={channel.version}
        noun="channel"
        capabilities={ctx.caps}
        scope={commandScopeOf(ctx.scope)}
        readQuery={query}
        staffId={ctx.staffId}
        onRefresh={ctx.refresh}
        disabledReason={valid ? null : "Enter the post id (a UUID) first."}
      />
    </section>
  );
}

function ChannelDetail({ ctx, channelId, purpose, post, moderation }: { ctx: Ctx; channelId: string; purpose: ChannelPurpose; post: string | null; moderation: boolean }) {
  const { exposure, blocked } = useExposure(ctx.caps, CHANNEL_COLLECTIONS.channel);
  const query = useMemo(() => readQueryOf(ctx.scope, purpose), [ctx.scope, purpose]);
  const detail = useProductResource<Channel>(CFMEET, MESSAGING_READ, CHANNEL_COLLECTIONS.channel, channelId, query, { enabled: !blocked });
  const c = detail.data?.result.data;
  if (blocked) return <CollectionBlocked title="Channel" state={exposure as string} />;
  return (
    <ProductDataState title="Channel" loading={detail.isPending} error={detail.error} onRetry={() => detail.refetch()} quality={detail.data ? qualityOf(detail.data) : null}>
      {c && (
        <div className="flex flex-col gap-4">
          <div className="flex justify-end"><RefreshButton onClick={() => void detail.refetch()} busy={detail.isFetching} label="Refresh channel" /></div>
          <ChannelCard channel={c} />
          {moderation && (
            <section aria-label="Moderation" className="flex flex-col gap-2">
              <h3 className="font-poppins text-[13px] font-semibold text-foreground">Moderation</h3>
              <p className="font-poppins text-[11px] text-muted-foreground">
                Restricted channels stay visible but cannot grow; suspended channels are hidden; a ban also rejects a pending verification application. Restore returns the channel to active.
              </p>
              <ChannelCommands
                label="Moderation actions"
                actions={moderationActionsFor(c.moderation_state)}
                target={{ type: TARGET.channel, id: c.channel_id }}
                version={c.version}
                noun="channel"
                capabilities={ctx.caps}
                scope={commandScopeOf(ctx.scope)}
                readQuery={query}
                staffId={ctx.staffId}
                onRefresh={ctx.refresh}
              />
            </section>
          )}
          {c.verified && (
            <section aria-label="Verification badge" className="flex flex-col gap-2">
              <h3 className="font-poppins text-[13px] font-semibold text-foreground">Verification badge</h3>
              <ChannelCommands
                label="Badge actions"
                actions={[REVOKE_ACTION]}
                target={{ type: TARGET.channel, id: c.channel_id }}
                matchTarget={(t) => t === c.channel_id}
                version={c.version}
                noun="channel"
                capabilities={ctx.caps}
                scope={commandScopeOf(ctx.scope)}
                readQuery={query}
                staffId={ctx.staffId}
                onRefresh={ctx.refresh}
              />
            </section>
          )}
          {moderation && <TakedownPanel ctx={ctx} channel={c} query={query} initialPost={post} />}
        </div>
      )}
    </ProductDataState>
  );
}

function ChannelLookup({ ctx, purpose, channelId, post, onOpen }: { ctx: Ctx; purpose: ChannelPurpose; channelId: string | null; post: string | null; onOpen: (id: string | null) => void }) {
  const [text, setText] = useState(channelId ?? "");
  const id = text.trim().toLowerCase();
  const valid = UUID.test(id);
  return (
    <section aria-label="Channel" className="flex flex-col gap-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (valid) onOpen(id); }}>
        <label className="flex min-w-[320px] flex-1 flex-col gap-1">
          <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Channel id</span>
          <input className={inputClass} value={text} onChange={(e) => setText(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" aria-label="Channel id" />
        </label>
        <button type="submit" disabled={!valid} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1c3866] px-3 font-poppins text-[12px] font-medium text-white disabled:opacity-60">
          <Search className="h-3.5 w-3.5" aria-hidden="true" /> Open channel
        </button>
      </form>
      <p className="font-poppins text-[11px] text-muted-foreground">CF Meet looks channels up by id only (handles are not searchable through HQ). Open one from a report, an application or the action history, or paste its id.</p>
      {channelId ? <ChannelDetail key={channelId} ctx={ctx} channelId={channelId} purpose={purpose} post={post} moderation={purpose === ABUSE_PURPOSE} /> : null}
    </section>
  );
}

// ── Verification queue ────────────────────────────────────────────

function VerificationQueue({ ctx, onOpen }: { ctx: Ctx; onOpen: (application: ChannelVerification) => void }) {
  const { exposure, blocked } = useExposure(ctx.caps, CHANNEL_COLLECTIONS.verifications);
  const query = useMemo(() => readQueryOf(ctx.scope, VERIFICATION_PURPOSE), [ctx.scope]);
  const list = useProductResourcesInfinite<Page<ChannelVerification>>(CFMEET, MESSAGING_READ, CHANNEL_COLLECTIONS.verifications, { ...query, limit: 50 }, { enabled: !blocked });
  const [state, setState] = useState("PENDING");
  const pages = list.data?.pages ?? [];
  const all = pages.flatMap((p) => p.result.data?.items ?? []);
  // The source offers no state filter through the Bridge: filter the loaded applications here.
  const items = all.filter((a) => !state || a.state === state);
  if (blocked) return <CollectionBlocked title="Verification applications" state={exposure as string} />;
  return (
    <section aria-label="Verification queue" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="flex flex-col gap-1">
          <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">State</span>
          <select className={selectClass} value={state} onChange={(e) => setState(e.target.value)} aria-label="Filter by state">
            <option value="">All states</option>
            {VERIFICATION_STATES.map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
          </select>
        </label>
        <RefreshButton onClick={() => void list.refetch()} busy={list.isFetching} label="Refresh applications" />
      </div>
      <ProductDataState
        title="Verification applications"
        loading={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        empty={!!list.data && all.length === 0}
        emptyMessage="No channel has applied for verification in this scope."
        quality={pages[0] ? qualityOf(pages[0]) : null}
      >
        <p className="font-poppins text-[11px] text-muted-foreground">
          {items.length} of {all.length} loaded {all.length === 1 ? "application" : "applications"}{state ? " match the filter (it applies to loaded applications)" : ""}{list.hasNextPage ? " · more available" : ""}
        </p>
        <div className="overflow-x-auto rounded-[10px] border border-border">
          <table className="w-full min-w-[720px] text-left font-poppins text-[12px]">
            <thead className="bg-muted/40 text-[11px] text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Channel</th>
                <th scope="col" className="px-3 py-2 font-medium">Basis</th>
                <th scope="col" className="px-3 py-2 font-medium">Category</th>
                <th scope="col" className="px-3 py-2 font-medium">Country</th>
                <th scope="col" className="px-3 py-2 font-medium">Followers</th>
                <th scope="col" className="px-3 py-2 font-medium">State</th>
                <th scope="col" className="px-3 py-2 font-medium">Applied</th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.application_id} className="border-t border-border hover:bg-muted/30">
                  <td className="px-3 py-2">
                    <button type="button" onClick={() => onOpen(a)} className={linkButton}>{a.handle ? `@${a.handle}` : a.channel_id}</button>
                  </td>
                  <td className="px-3 py-2">{codeLabel(a.basis)}</td>
                  <td className="px-3 py-2">{codeLabel(a.category)}</td>
                  <td className="px-3 py-2">{a.country ?? "—"}</td>
                  <td className="px-3 py-2">{a.follower_count.toLocaleString()}</td>
                  <td className="px-3 py-2"><ChannelStateBadge state={a.state} /></td>
                  <td className="px-3 py-2"><TimeText iso={a.created_at} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {items.length === 0 && all.length > 0 && <p className="font-poppins text-[12px] text-muted-foreground">No loaded application matches this filter.</p>}
        {list.hasNextPage && (
          <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className={loadMoreClass}>
            {list.isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        )}
      </ProductDataState>
    </section>
  );
}

function ApplicationDetail({ ctx, application, onBack }: { ctx: Ctx; application: ChannelVerification; onBack: () => void }) {
  const query = useMemo(() => readQueryOf(ctx.scope, VERIFICATION_PURPOSE), [ctx.scope]);
  // The queue's own (cached) read: after an action and a refresh this shows
  // the application's new state and version, never the row first opened.
  const { blocked } = useExposure(ctx.caps, CHANNEL_COLLECTIONS.verifications);
  const list = useProductResourcesInfinite<Page<ChannelVerification>>(CFMEET, MESSAGING_READ, CHANNEL_COLLECTIONS.verifications, { ...query, limit: 50 }, { enabled: !blocked });
  const fresh = list.data?.pages.flatMap((p) => p.result.data?.items ?? []).find((x) => x.application_id === application.application_id);
  const a = fresh ?? application;
  return (
    <section aria-label="Verification application" className="flex flex-col gap-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 self-start font-poppins text-[12px] font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to the queue
      </button>
      <div className="flex flex-col gap-3 rounded-[10px] border border-border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col">
            <h2 className="font-poppins text-[14px] font-semibold text-foreground">{a.handle ? `@${a.handle}` : "Channel without a handle"}</h2>
            <span className="break-all font-mono text-[11px] text-muted-foreground">Application {a.application_id}</span>
          </div>
          <ChannelStateBadge state={a.state} />
        </div>
        {!a.channel_exists && <p role="status" className="rounded-md bg-muted/50 p-2 font-poppins text-[12px] text-foreground">The channel no longer exists. Approving is refused; reject the application.</p>}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Meta label="Basis">{codeLabel(a.basis)}</Meta>
          <Meta label="Category">{codeLabel(a.category)}</Meta>
          <Meta label="Country">{a.country ?? "—"}</Meta>
          <Meta label="Language">{a.language ?? "—"}</Meta>
          <Meta label="Followers">{a.follower_count.toLocaleString()}</Meta>
          <Meta label="Posts">{a.post_count.toLocaleString()}</Meta>
          <Meta label="Channel created"><TimeText iso={a.channel_created_at} /></Meta>
          <Meta label="Applied"><TimeText iso={a.created_at} /></Meta>
          <Meta label="Application version">{a.version}</Meta>
          <Meta label="Decision">{a.decision_reason ? codeLabel(a.decision_reason) : "—"}</Meta>
          <Meta label="Decided"><TimeText iso={a.decided_at} /></Meta>
          <Meta label="CF Meet application">{a.application_scope_id}</Meta>
        </dl>
      </div>
      <section aria-label="Decision" className="flex flex-col gap-2">
        <h3 className="font-poppins text-[13px] font-semibold text-foreground">Decision</h3>
        {a.state === "PENDING" ? (
          <ChannelCommands
            label="Verification actions"
            actions={VERIFICATION_ACTIONS}
            target={{ type: TARGET.verification, id: a.application_id }}
            version={a.version}
            noun="application"
            capabilities={ctx.caps}
            scope={commandScopeOf(ctx.scope)}
            readQuery={query}
            staffId={ctx.staffId}
            onRefresh={ctx.refresh}
          />
        ) : (
          <p className="font-poppins text-[12px] text-muted-foreground">This application is {STATE_LABEL[a.state]?.toLowerCase() ?? a.state}; only a pending application can be decided.</p>
        )}
      </section>
      {a.channel_exists && (
        <section aria-label="Applicant channel" className="flex flex-col gap-2">
          <h3 className="font-poppins text-[13px] font-semibold text-foreground">Applicant channel now</h3>
          <ChannelDetail ctx={ctx} channelId={a.channel_id} purpose={VERIFICATION_PURPOSE} post={null} moderation={false} />
        </section>
      )}
    </section>
  );
}

// ── Reports ───────────────────────────────────────────────────────

function ReportRow({ ctx, report, query, onOpenChannel }: { ctx: Ctx; report: ChannelReport; query: ResourceDetailQuery; onOpenChannel: (channel: string, post: string | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="flex flex-col gap-2 rounded-[10px] border border-border bg-card p-3" aria-label={`Report ${report.report_id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-poppins text-[13px] font-semibold text-foreground">{codeLabel(report.category)} · {report.post_id ? "post" : "channel"}</span>
          <span className="break-all font-mono text-[11px] text-muted-foreground">Report {report.report_id}</span>
          <span className="font-poppins text-[11px] text-muted-foreground">Reported <TimeText iso={report.created_at} />{report.resolved_at ? <> · resolved <TimeText iso={report.resolved_at} /></> : null}</span>
        </div>
        <ChannelStateBadge state={report.status} />
      </div>
      <div className="flex flex-wrap gap-3 font-poppins text-[12px]">
        <button type="button" className={linkButton} onClick={() => onOpenChannel(report.channel_id, report.post_id)}>
          {report.post_id ? "Open channel (post prefilled)" : "Open channel"}
        </button>
        {report.status === "OPEN" && (
          <button type="button" className={linkButton} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Hide resolution" : "Resolve"}</button>
        )}
      </div>
      {report.status === "OPEN" && open && (
        <ChannelCommands
          label="Report actions"
          actions={REPORT_ACTIONS}
          target={{ type: TARGET.report, id: report.report_id }}
          version={report.version}
          noun="report"
          capabilities={ctx.caps}
          scope={commandScopeOf(ctx.scope)}
          readQuery={query}
          staffId={ctx.staffId}
          onRefresh={ctx.refresh}
        />
      )}
    </li>
  );
}

function ReportsQueue({ ctx, onOpenChannel }: { ctx: Ctx; onOpenChannel: (channel: string, post: string | null) => void }) {
  const { exposure, blocked } = useExposure(ctx.caps, CHANNEL_COLLECTIONS.reports);
  const query = useMemo(() => readQueryOf(ctx.scope, ABUSE_PURPOSE), [ctx.scope]);
  const list = useProductResourcesInfinite<Page<ChannelReport>>(CFMEET, MESSAGING_READ, CHANNEL_COLLECTIONS.reports, { ...query, limit: 50 }, { enabled: !blocked });
  const [state, setState] = useState("OPEN");
  const pages = list.data?.pages ?? [];
  const all = pages.flatMap((p) => p.result.data?.items ?? []);
  const items = all.filter((r) => !state || r.status === state);
  if (blocked) return <CollectionBlocked title="Channel reports" state={exposure as string} />;
  return (
    <section aria-label="Reports" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="flex flex-col gap-1">
          <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Status</span>
          <select className={selectClass} value={state} onChange={(e) => setState(e.target.value)} aria-label="Filter by status">
            <option value="">All statuses</option>
            {REPORT_STATES.map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
          </select>
        </label>
        <RefreshButton onClick={() => void list.refetch()} busy={list.isFetching} label="Refresh reports" />
      </div>
      <ProductDataState
        title="Channel reports"
        loading={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        empty={!!list.data && all.length === 0}
        emptyMessage="No channel or post has been reported in this scope."
        quality={pages[0] ? qualityOf(pages[0]) : null}
      >
        <p className="font-poppins text-[11px] text-muted-foreground">Reports carry the category only: never the reporter or their note.</p>
        <ul className="flex flex-col gap-2">
          {items.map((r) => <ReportRow key={r.report_id} ctx={ctx} report={r} query={query} onOpenChannel={onOpenChannel} />)}
        </ul>
        {items.length === 0 && all.length > 0 && <p className="font-poppins text-[12px] text-muted-foreground">No loaded report matches this filter.</p>}
        {list.hasNextPage && (
          <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className={loadMoreClass}>
            {list.isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        )}
      </ProductDataState>
    </section>
  );
}

// ── Action history ────────────────────────────────────────────────

const WINDOWS = [{ days: 1, label: "Last 24 hours" }, { days: 7, label: "Last 7 days" }, { days: 31, label: "Last 31 days" }] as const;

function ActionHistory({ ctx, purpose, onOpenChannel }: { ctx: Ctx; purpose: ChannelPurpose; onOpenChannel: (channel: string) => void }) {
  const { exposure, blocked } = useExposure(ctx.caps, CHANNEL_COLLECTIONS.actions);
  const [days, setDays] = useState<number>(7);
  // The window is fixed when chosen, so the paged read stays on one window.
  const [anchor, setAnchor] = useState(() => Date.now());
  const query = useMemo(() => ({ ...readQueryOf(ctx.scope, purpose), start: new Date(anchor - days * 86400000).toISOString(), end: new Date(anchor).toISOString() }), [ctx.scope, purpose, days, anchor]);
  const list = useProductResourcesInfinite<Page<ChannelAction>>(CFMEET, MESSAGING_READ, CHANNEL_COLLECTIONS.actions, { ...query, limit: 50 }, { enabled: !blocked });
  const pages = list.data?.pages ?? [];
  const items = pages.flatMap((p) => p.result.data?.items ?? []);
  if (blocked) return <CollectionBlocked title="Channel action history" state={exposure as string} />;
  return (
    <section aria-label="Action history" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="flex flex-col gap-1">
          <span className="font-poppins text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Window</span>
          <select className={selectClass} value={days} onChange={(e) => { setDays(Number(e.target.value)); setAnchor(Date.now()); }} aria-label="Window">
            {WINDOWS.map((w) => <option key={w.days} value={w.days}>{w.label}</option>)}
          </select>
        </label>
        <RefreshButton onClick={() => setAnchor(Date.now())} busy={list.isFetching} label="Refresh history" />
      </div>
      <ProductDataState
        title="Channel action history"
        loading={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        empty={!!list.data && items.length === 0}
        emptyMessage="HQ took no channel action in this window."
        quality={pages[0] ? qualityOf(pages[0]) : null}
      >
        <div className="overflow-x-auto rounded-[10px] border border-border">
          <table className="w-full min-w-[720px] text-left font-poppins text-[12px]">
            <thead className="bg-muted/40 text-[11px] text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">When</th>
                <th scope="col" className="px-3 py-2 font-medium">Action</th>
                <th scope="col" className="px-3 py-2 font-medium">Resulting state</th>
                <th scope="col" className="px-3 py-2 font-medium">Reason</th>
                <th scope="col" className="px-3 py-2 font-medium">Channel</th>
                <th scope="col" className="px-3 py-2 font-medium">Post / report</th>
              </tr>
            </thead>
            <tbody>
              {items.map((x) => (
                <tr key={x.action_id} className="border-t border-border">
                  <td className="px-3 py-2"><TimeText iso={x.created_at} /></td>
                  <td className="px-3 py-2">{ACTION_LABEL[x.action] ?? codeLabel(x.action)}</td>
                  <td className="px-3 py-2">{x.resulting_state ? <ChannelStateBadge state={x.resulting_state} /> : "—"}</td>
                  <td className="px-3 py-2">{codeLabel(x.reason)}</td>
                  <td className="px-3 py-2"><button type="button" className={linkButton} onClick={() => onOpenChannel(x.channel_id)}>{x.channel_id}</button></td>
                  <td className="break-all px-3 py-2 font-mono text-[11px]">{x.post_id ?? x.report_id ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list.hasNextPage && (
          <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className={loadMoreClass}>
            {list.isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        )}
      </ProductDataState>
    </section>
  );
}

// ── Section ───────────────────────────────────────────────────────

const TABS = [
  { id: "verification", label: "Verification queue" },
  { id: "reports", label: "Reports" },
  { id: "channel", label: "Channel" },
  { id: "history", label: "Action history" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export default function ChannelsSection({ caps, scope, role }: { caps: CfMeetCapabilities; scope: CfMeetScope; role: string | null | undefined }) {
  const staffId = useAuthStore((s) => (s.user?.id ? String(s.user.id) : null));
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("verification");
  const [application, setApplication] = useState<ChannelVerification | null>(null);
  const [channel, setChannel] = useState<{ id: string; post: string | null } | null>(null);
  const purpose = defaultPurpose(role);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["products", "product", CFMEET, "resources", MESSAGING_READ] });
  const ctx: Ctx = { caps, scope, staffId, refresh };
  const readModule = caps.capabilities.find((c) => c.id === MESSAGING_READ);

  const openChannel = (id: string, post: string | null = null) => {
    setChannel({ id, post });
    setTab("channel");
  };

  if (!readModule) {
    return <ServiceDataState empty title="Channels" message="The active CF Meet capabilities list no Messaging read." compact />;
  }
  if (!scopeComplete(scope)) {
    return <ServiceDataState empty title="Choose a scope" message="Channel reads need a market, organization, zone and tenant." compact />;
  }

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Channel views" className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "rounded-[8px] border px-3 py-1.5 font-poppins text-[12px] transition-all",
              tab === t.id ? "border-primary bg-primary font-semibold text-white" : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <p className="font-poppins text-[11px] text-muted-foreground">
        Every action here is high risk: you request it, a different staff member approves it in the approvals inbox, then you run it once.
      </p>
      {tab === "verification" && (application
        ? <ApplicationDetail key={application.application_id} ctx={ctx} application={application} onBack={() => setApplication(null)} />
        : <VerificationQueue ctx={ctx} onOpen={setApplication} />)}
      {tab === "reports" && <ReportsQueue ctx={ctx} onOpenChannel={openChannel} />}
      {tab === "channel" && <ChannelLookup key={channel?.id ?? "none"} ctx={ctx} purpose={purpose} channelId={channel?.id ?? null} post={channel?.post ?? null} onOpen={(id) => setChannel(id ? { id, post: null } : null)} />}
      {tab === "history" && <ActionHistory ctx={ctx} purpose={purpose} onOpenChannel={(id) => openChannel(id)} />}
    </div>
  );
}
