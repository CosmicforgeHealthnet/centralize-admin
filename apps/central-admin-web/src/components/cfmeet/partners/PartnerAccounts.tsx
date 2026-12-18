"use client";

// Partner Portal accounts (cfmeet ADR 0075): search by company or exact
// email address (an address is matched by CF Meet's keyed digest and always
// travels in a POST body, never a URL), new sign-ups in a window, and one
// account in a drawer: workspaces, live sessions, created / last sign-in,
// security events, Suspend / Restore / Close (two-person) and Sign out (R2).
// CF Meet returns a masked address only.

import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Meta, TimeText } from "@/components/approvals/ApprovalCard";
import ProductDataState, { RefreshButton } from "@/components/products/ProductDataState";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { useProductResource, useProductResourcesInfinite } from "@/lib/products.queries";
import { qualityOf } from "@/lib/products.service";
import CfMeetCommands, { CFMEET, codeLabel } from "../CfMeetCommands";
import {
  ACCOUNT_STATES,
  accountActionsFor,
  commandScopeOf,
  PARTNER_COLLECTIONS,
  PARTNERS_READ,
  readQueryOf,
  SEARCH,
  SIGN_OUT_ACTION,
  STATE_LABEL,
  TARGET,
  type Page,
  type PartnerAccount,
  type PartnerSecurityEvent,
} from "./partners";
import { CollectionBlocked, inputClass, labelClass, linkButton, loadMoreClass, PartnerBadge, selectClass, usePartnerExposure, WINDOWS, type PartnersCtx } from "./ui";

// ── One account (drawer) ──────────────────────────────────────────

function SecurityEvents({ ctx, accountId }: { ctx: PartnersCtx; accountId: string }) {
  const { exposure, blocked } = usePartnerExposure(ctx.caps, PARTNER_COLLECTIONS.securityEvents);
  const query = useMemo(() => readQueryOf(ctx.scope), [ctx.scope]);
  const list = useProductResourcesInfinite<Page<PartnerSecurityEvent>>(CFMEET, PARTNERS_READ, PARTNER_COLLECTIONS.securityEvents, { ...query, parent: accountId, limit: 50 }, { enabled: !blocked });
  const pages = list.data?.pages ?? [];
  const items = pages.flatMap((p) => p.result.data?.items ?? []);
  if (blocked) return <CollectionBlocked title="Security events" state={exposure as string} />;
  return (
    <section aria-label="Security events" className="flex flex-col gap-2">
      <h3 className="font-poppins text-[13px] font-semibold text-foreground">Security events</h3>
      <ProductDataState
        title="Security events"
        loading={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        empty={!!list.data && items.length === 0}
        emptyMessage="No security event is recorded for this account."
        quality={pages[0] ? qualityOf(pages[0]) : null}
        compact
      >
        <ul className="flex flex-col divide-y divide-border rounded-[10px] border border-border">
          {items.map((e) => (
            <li key={e.event_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 font-poppins text-[12px]">
              <span className="text-foreground">{codeLabel(e.event_type)}</span>
              <span className="text-muted-foreground"><TimeText iso={e.occurred_at} /></span>
            </li>
          ))}
        </ul>
        {list.hasNextPage && (
          <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className={loadMoreClass}>
            {list.isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        )}
      </ProductDataState>
    </section>
  );
}

function AccountDetail({ ctx, accountId }: { ctx: PartnersCtx; accountId: string }) {
  const { exposure, blocked } = usePartnerExposure(ctx.caps, PARTNER_COLLECTIONS.account);
  const query = useMemo(() => readQueryOf(ctx.scope), [ctx.scope]);
  const detail = useProductResource<PartnerAccount>(CFMEET, PARTNERS_READ, PARTNER_COLLECTIONS.account, accountId, query, { enabled: !blocked });
  const a = detail.data?.result.data;
  if (blocked) return <CollectionBlocked title="Partner account" state={exposure as string} />;
  return (
    <ProductDataState title="Partner account" loading={detail.isPending} error={detail.error} onRetry={() => detail.refetch()} quality={detail.data ? qualityOf(detail.data) : null}>
      {a && (
        <div className="flex flex-col gap-4">
          <section aria-label="Account" className="flex flex-col gap-3 rounded-[10px] border border-border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col">
                <h3 className="font-poppins text-[14px] font-semibold text-foreground">{a.company_name}</h3>
                <span className="font-mono text-[12px] text-muted-foreground">{a.email_masked}</span>
              </div>
              <div className="flex items-center gap-1">
                <PartnerBadge state={a.state} />
                <RefreshButton onClick={() => void detail.refetch()} busy={detail.isFetching} label="Refresh account" />
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Meta label="Workspaces">{a.workspaces.toLocaleString()}</Meta>
              <Meta label="Active sessions">{a.active_sessions.toLocaleString()}</Meta>
              <Meta label="Country">{a.country ?? "—"}</Meta>
              <Meta label="Created"><TimeText iso={a.created_at} /></Meta>
              <Meta label="Last sign-in"><TimeText iso={a.last_sign_in_at} /></Meta>
              <Meta label="Version">{a.version}</Meta>
            </dl>
            <p className="font-poppins text-[11px] text-muted-foreground">CF Meet shares a masked address only: never the address, a password or a session.</p>
          </section>

          <section aria-label="Account state" className="flex flex-col gap-2">
            <h3 className="font-poppins text-[13px] font-semibold text-foreground">Account state</h3>
            <p className="font-poppins text-[11px] text-muted-foreground">
              Suspending signs the partner out and blocks sign-in; restore lets them back in; closing is final. Each needs a second staff member.
            </p>
            {a.state === "CLOSED" ? (
              <p className="font-poppins text-[12px] text-muted-foreground">This account is closed; nothing more can be changed.</p>
            ) : (
              <CfMeetCommands
                label="Account state actions"
                actions={accountActionsFor(a.state)}
                target={{ type: TARGET.account, id: a.account_id }}
                version={a.version}
                noun="account"
                capabilities={ctx.caps}
                scope={commandScopeOf(ctx.scope)}
                readQuery={query}
                staffId={ctx.staffId}
                onRefresh={ctx.refresh}
              />
            )}
          </section>

          {a.state !== "CLOSED" && (
            <section aria-label="Sessions" className="flex flex-col gap-2">
              <h3 className="font-poppins text-[13px] font-semibold text-foreground">Sessions</h3>
              <p className="font-poppins text-[11px] text-muted-foreground">Ends every Partner Portal session of this account now. The partner can sign in again.</p>
              <CfMeetCommands
                label="Session actions"
                actions={[SIGN_OUT_ACTION]}
                target={{ type: TARGET.account, id: a.account_id }}
                version={null}
                noun="account"
                capabilities={ctx.caps}
                scope={commandScopeOf(ctx.scope)}
                readQuery={query}
                staffId={ctx.staffId}
                onRefresh={ctx.refresh}
              />
            </section>
          )}

          <SecurityEvents ctx={ctx} accountId={a.account_id} />
        </div>
      )}
    </ProductDataState>
  );
}

export function AccountDrawer({ ctx, account, onClose }: { ctx: PartnersCtx; account: PartnerAccount | null; onClose: () => void }) {
  return (
    <Drawer open={!!account} onOpenChange={(open) => { if (!open) onClose(); }} direction="right">
      <DrawerContent className="data-[vaul-drawer-direction=right]:w-full data-[vaul-drawer-direction=right]:sm:max-w-2xl">
        <DrawerHeader className="flex flex-row items-start justify-between gap-2 border-b border-border">
          <div className="min-w-0">
            <DrawerTitle>{account?.company_name ?? "Partner account"}</DrawerTitle>
            <DrawerDescription className="break-all font-mono text-[11px]">{account?.account_id ?? ""}</DrawerDescription>
          </div>
          <DrawerClose className="rounded-md p-2 text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Close">
            <X className="h-4 w-4" aria-hidden="true" />
          </DrawerClose>
        </DrawerHeader>
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          {account && <AccountDetail key={account.account_id} ctx={ctx} accountId={account.account_id} />}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

// ── Account tables ────────────────────────────────────────────────

function AccountTable({ items, onOpen, label }: { items: PartnerAccount[]; onOpen: (a: PartnerAccount) => void; label: string }) {
  return (
    <div className="overflow-x-auto rounded-[10px] border border-border">
      <table aria-label={label} className="w-full min-w-[720px] text-left font-poppins text-[12px]">
        <thead className="bg-muted/40 text-[11px] text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">Company</th>
            <th scope="col" className="px-3 py-2 font-medium">Address (masked)</th>
            <th scope="col" className="px-3 py-2 font-medium">Country</th>
            <th scope="col" className="px-3 py-2 font-medium">State</th>
            <th scope="col" className="px-3 py-2 font-medium">Workspaces</th>
            <th scope="col" className="px-3 py-2 font-medium">Sessions</th>
            <th scope="col" className="px-3 py-2 font-medium">Created</th>
            <th scope="col" className="px-3 py-2 font-medium">Last sign-in</th>
          </tr>
        </thead>
        <tbody>
          {items.map((a) => (
            <tr key={a.account_id} className="border-t border-border hover:bg-muted/30">
              <td className="px-3 py-2"><button type="button" className={linkButton} onClick={() => onOpen(a)}>{a.company_name}</button></td>
              <td className="px-3 py-2 font-mono text-[11px]">{a.email_masked}</td>
              <td className="px-3 py-2">{a.country ?? "—"}</td>
              <td className="px-3 py-2"><PartnerBadge state={a.state} /></td>
              <td className="px-3 py-2">{a.workspaces.toLocaleString()}</td>
              <td className="px-3 py-2">{a.active_sessions.toLocaleString()}</td>
              <td className="px-3 py-2"><TimeText iso={a.created_at} /></td>
              <td className="px-3 py-2"><TimeText iso={a.last_sign_in_at} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AccountsView({ ctx, onOpen }: { ctx: PartnersCtx; onOpen: (a: PartnerAccount) => void }) {
  const { exposure, blocked } = usePartnerExposure(ctx.caps, PARTNER_COLLECTIONS.accounts);
  const [text, setText] = useState("");
  const [term, setTerm] = useState<string | null>(null);
  const [state, setState] = useState("");
  const query = useMemo(() => readQueryOf(ctx.scope), [ctx.scope]);
  const list = useProductResourcesInfinite<Page<PartnerAccount>>(CFMEET, PARTNERS_READ, PARTNER_COLLECTIONS.accounts, { ...query, limit: 50, ...(term ? { q: term } : {}) }, { enabled: !blocked });
  const pages = list.data?.pages ?? [];
  const all = pages.flatMap((p) => p.result.data?.items ?? []);
  // The Bridge's account search has no state filter: filter the loaded accounts here.
  const items = all.filter((a) => !state || a.state === state);
  const trimmed = text.trim();
  const valid = trimmed === "" || SEARCH.test(trimmed);
  if (blocked) return <CollectionBlocked title="Partner accounts" state={exposure as string} />;
  return (
    <section aria-label="Partner accounts" className="flex flex-col gap-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (valid) setTerm(trimmed || null); }}>
        <label className="flex min-w-[240px] flex-1 flex-col gap-1">
          <span className={labelClass}>Company or exact email address</span>
          <input className={inputClass} value={text} onChange={(e) => setText(e.target.value)} placeholder="Acme, or name@company.com" aria-label="Search partner accounts" maxLength={128} />
        </label>
        <button type="submit" disabled={!valid} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1c3866] px-3 font-poppins text-[12px] font-medium text-white disabled:opacity-60">
          <Search className="h-3.5 w-3.5" aria-hidden="true" /> Search
        </button>
        {term && (
          <button type="button" onClick={() => { setText(""); setTerm(null); }} className="inline-flex h-8 items-center rounded-md border border-border px-3 font-poppins text-[12px] text-foreground hover:bg-muted">Clear</button>
        )}
        <label className="flex flex-col gap-1">
          <span className={labelClass}>State</span>
          <select className={selectClass} value={state} onChange={(e) => setState(e.target.value)} aria-label="Filter by state">
            <option value="">All states</option>
            {ACCOUNT_STATES.map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
          </select>
        </label>
        <RefreshButton onClick={() => void list.refetch()} busy={list.isFetching} label="Refresh accounts" />
      </form>
      {!valid && <p className="font-poppins text-[11px] text-red-700 dark:text-red-300">Use letters, digits, spaces and . _ @ : - only.</p>}
      <p className="font-poppins text-[11px] text-muted-foreground">An email address must be complete: CF Meet matches it exactly and it is sent in the request body, never in a link. Results show masked addresses only.</p>
      <ProductDataState
        title="Partner accounts"
        loading={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        empty={!!list.data && all.length === 0}
        emptyMessage={term ? "No partner account matches this search." : "No Partner Portal account exists in this scope."}
        quality={pages[0] ? qualityOf(pages[0]) : null}
      >
        <p className="font-poppins text-[11px] text-muted-foreground">
          {items.length} of {all.length} loaded {all.length === 1 ? "account" : "accounts"}{state ? " match the state filter (it applies to loaded accounts)" : ""}{list.hasNextPage ? " · more available" : ""}
        </p>
        <AccountTable items={items} onOpen={onOpen} label="Partner accounts" />
        {items.length === 0 && all.length > 0 && <p className="font-poppins text-[12px] text-muted-foreground">No loaded account matches this filter.</p>}
        {list.hasNextPage && (
          <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className={loadMoreClass}>
            {list.isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        )}
      </ProductDataState>
    </section>
  );
}

export function SignUpsView({ ctx, onOpen }: { ctx: PartnersCtx; onOpen: (a: PartnerAccount) => void }) {
  const { exposure, blocked } = usePartnerExposure(ctx.caps, PARTNER_COLLECTIONS.signUps);
  const [days, setDays] = useState<number>(7);
  // The window is fixed when chosen, so the paged read stays on one window.
  const [anchor, setAnchor] = useState(() => Date.now());
  const query = useMemo(() => ({ ...readQueryOf(ctx.scope), start: new Date(anchor - days * 86400000).toISOString(), end: new Date(anchor).toISOString() }), [ctx.scope, days, anchor]);
  const list = useProductResourcesInfinite<Page<PartnerAccount>>(CFMEET, PARTNERS_READ, PARTNER_COLLECTIONS.signUps, { ...query, limit: 50 }, { enabled: !blocked });
  const pages = list.data?.pages ?? [];
  const items = pages.flatMap((p) => p.result.data?.items ?? []);
  if (blocked) return <CollectionBlocked title="New sign-ups" state={exposure as string} />;
  return (
    <section aria-label="New sign-ups" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="flex flex-col gap-1">
          <span className={labelClass}>Window</span>
          <select className={selectClass} value={days} onChange={(e) => { setDays(Number(e.target.value)); setAnchor(Date.now()); }} aria-label="Window">
            {WINDOWS.map((w) => <option key={w.days} value={w.days}>{w.label}</option>)}
          </select>
        </label>
        <RefreshButton onClick={() => setAnchor(Date.now())} busy={list.isFetching} label="Refresh sign-ups" />
      </div>
      <ProductDataState
        title="New sign-ups"
        loading={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        empty={!!list.data && items.length === 0}
        emptyMessage="No partner signed up in this window."
        quality={pages[0] ? qualityOf(pages[0]) : null}
      >
        <p className="font-poppins text-[11px] text-muted-foreground">{items.length} loaded {items.length === 1 ? "sign-up" : "sign-ups"}{list.hasNextPage ? " · more available" : ""}</p>
        <AccountTable items={items} onOpen={onOpen} label="New sign-ups" />
        {list.hasNextPage && (
          <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className={loadMoreClass}>
            {list.isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        )}
      </ProductDataState>
    </section>
  );
}
