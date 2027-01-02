"use client";

// Partner support desk (cfmeet ADR 0075): the ticket inbox (state and
// priority filters on the loaded tickets: the Bridge's ticket list takes no
// filter) and one ticket's thread: partner messages, staff replies and
// staff-only internal notes, a reply (with the internal-note switch) and the
// ticket state. Subjects and messages are free text the partner or staff
// wrote (personal data): they are shown, never copied elsewhere.

import { useMemo, useState } from "react";
import { ArrowLeft, Lock } from "lucide-react";
import { Meta, TimeText } from "@/components/approvals/ApprovalCard";
import ProductDataState, { RefreshButton } from "@/components/products/ProductDataState";
import { useProductResource, useProductResourcesInfinite } from "@/lib/products.queries";
import { qualityOf } from "@/lib/products.service";
import { cn } from "@/lib/utils";
import CfMeetCommands, { CFMEET, codeLabel } from "../CfMeetCommands";
import {
  authorLabel,
  commandScopeOf,
  PARTNER_COLLECTIONS,
  PARTNERS_READ,
  readQueryOf,
  STATE_LABEL,
  TARGET,
  TICKET_PRIORITIES,
  TICKET_REPLY_ACTION,
  TICKET_STATES,
  ticketActionsFor,
  ticketOrder,
  type Page,
  type PartnerTicket,
  type PartnerTicketDetail,
} from "./partners";
import { CollectionBlocked, labelClass, linkButton, loadMoreClass, PartnerBadge, selectClass, usePartnerExposure, type PartnersCtx } from "./ui";

const UNRESOLVED = "UNRESOLVED";

function TicketThread({ ctx, ticket, onBack }: { ctx: PartnersCtx; ticket: PartnerTicket; onBack: () => void }) {
  const { exposure, blocked } = usePartnerExposure(ctx.caps, PARTNER_COLLECTIONS.ticket);
  const query = useMemo(() => readQueryOf(ctx.scope), [ctx.scope]);
  const detail = useProductResource<PartnerTicketDetail>(CFMEET, PARTNERS_READ, PARTNER_COLLECTIONS.ticket, ticket.ticket_id, query, { enabled: !blocked });
  const t = detail.data?.result.data;
  return (
    <section aria-label="Support ticket" className="flex flex-col gap-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 self-start font-poppins text-[12px] font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to the inbox
      </button>
      {blocked ? (
        <CollectionBlocked title="Support ticket" state={exposure as string} />
      ) : (
        <ProductDataState title="Support ticket" loading={detail.isPending} error={detail.error} onRetry={() => detail.refetch()} quality={detail.data ? qualityOf(detail.data) : null}>
          {t && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-3 rounded-[10px] border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col">
                    <h2 className="break-words font-poppins text-[14px] font-semibold text-foreground">{t.subject}</h2>
                    <span className="font-mono text-[11px] text-muted-foreground">{t.number}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <PartnerBadge state={t.priority} />
                    <PartnerBadge state={t.state} />
                    <RefreshButton onClick={() => void detail.refetch()} busy={detail.isFetching} label="Refresh ticket" />
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Meta label="Category">{codeLabel(t.category)}</Meta>
                  <Meta label="Opened by">{codeLabel(t.opened_by_kind)}</Meta>
                  <Meta label="Workspace"><span className="break-all font-mono text-[11px]">{t.workspace_id}</span></Meta>
                  <Meta label="API request">{t.request_ref ? <span className="break-all font-mono text-[11px]">{t.request_ref}</span> : "—"}</Meta>
                  <Meta label="Opened"><TimeText iso={t.created_at} /></Meta>
                  <Meta label="Last message"><TimeText iso={t.last_message_at} /></Meta>
                  <Meta label="Resolved"><TimeText iso={t.resolved_at} /></Meta>
                  <Meta label="Version">{t.version}</Meta>
                </dl>
              </div>

              <section aria-label="Messages" className="flex flex-col gap-2">
                <h3 className="font-poppins text-[13px] font-semibold text-foreground">Messages</h3>
                {t.messages_truncated && <p role="status" className="font-poppins text-[11px] text-muted-foreground">Only the latest 100 messages are shown; older ones exist at CF Meet.</p>}
                {t.messages.length === 0 ? (
                  <p className="font-poppins text-[12px] text-muted-foreground">No message yet.</p>
                ) : (
                  <ol className="flex flex-col gap-2">
                    {t.messages.map((m) => (
                      <li
                        key={m.message_id}
                        aria-label={m.internal_note ? "Internal note" : "Message"}
                        className={cn(
                          "flex flex-col gap-1 rounded-[10px] border p-3",
                          m.internal_note ? "border-dashed border-amber-500/60 bg-amber-50 dark:bg-amber-950/30" : m.author_ref.startsWith("hq:") || m.author_ref.startsWith("operator:") ? "border-border bg-muted/40" : "border-border bg-card",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 font-poppins text-[11px] text-muted-foreground">
                          <span className="font-semibold text-foreground">{authorLabel(m, ctx.staffId)}</span>
                          <span className="flex items-center gap-2">
                            {m.internal_note && (
                              <span className="inline-flex items-center gap-1 rounded bg-amber-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-900/60 dark:text-amber-200">
                                <Lock className="h-3 w-3" aria-hidden="true" /> Internal note · staff only
                              </span>
                            )}
                            <TimeText iso={m.created_at} />
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap break-words font-poppins text-[12px] text-foreground">{m.text}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              <section aria-label="Reply" className="flex flex-col gap-2">
                <h3 className="font-poppins text-[13px] font-semibold text-foreground">Reply</h3>
                <p className="font-poppins text-[11px] text-muted-foreground">A reply is emailed to the partner and shown in their portal. Tick “Internal note” to write a note only staff can read.</p>
                <CfMeetCommands
                  label="Reply actions"
                  actions={[TICKET_REPLY_ACTION]}
                  target={{ type: TARGET.ticket, id: t.ticket_id }}
                  version={t.version}
                  noun="ticket"
                  capabilities={ctx.caps}
                  scope={commandScopeOf(ctx.scope)}
                  readQuery={query}
                  staffId={ctx.staffId}
                  onRefresh={ctx.refresh}
                />
              </section>

              <section aria-label="Ticket state" className="flex flex-col gap-2">
                <h3 className="font-poppins text-[13px] font-semibold text-foreground">Ticket state</h3>
                <CfMeetCommands
                  label="Ticket state actions"
                  actions={ticketActionsFor(t.state)}
                  target={{ type: TARGET.ticket, id: t.ticket_id }}
                  version={t.version}
                  noun="ticket"
                  capabilities={ctx.caps}
                  scope={commandScopeOf(ctx.scope)}
                  readQuery={query}
                  staffId={ctx.staffId}
                  onRefresh={ctx.refresh}
                />
              </section>
            </div>
          )}
        </ProductDataState>
      )}
    </section>
  );
}

function TicketList({ ctx, onOpen }: { ctx: PartnersCtx; onOpen: (t: PartnerTicket) => void }) {
  const { exposure, blocked } = usePartnerExposure(ctx.caps, PARTNER_COLLECTIONS.tickets);
  const query = useMemo(() => readQueryOf(ctx.scope), [ctx.scope]);
  const list = useProductResourcesInfinite<Page<PartnerTicket>>(CFMEET, PARTNERS_READ, PARTNER_COLLECTIONS.tickets, { ...query, limit: 50 }, { enabled: !blocked });
  const [state, setState] = useState(UNRESOLVED);
  const [priority, setPriority] = useState("");
  const pages = list.data?.pages ?? [];
  const all = pages.flatMap((p) => p.result.data?.items ?? []);
  const items = all
    .filter((t) => !state || (state === UNRESOLVED ? t.state !== "RESOLVED" && t.state !== "CLOSED" : t.state === state))
    .filter((t) => !priority || t.priority === priority)
    .sort(ticketOrder);
  if (blocked) return <CollectionBlocked title="Support tickets" state={exposure as string} />;
  return (
    <section aria-label="Support inbox" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <label className="flex flex-col gap-1">
            <span className={labelClass}>State</span>
            <select className={selectClass} value={state} onChange={(e) => setState(e.target.value)} aria-label="Filter by state">
              <option value={UNRESOLVED}>Not resolved or closed</option>
              <option value="">All states</option>
              {TICKET_STATES.map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Priority</span>
            <select className={selectClass} value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filter by priority">
              <option value="">All priorities</option>
              {TICKET_PRIORITIES.map((p) => <option key={p} value={p}>{STATE_LABEL[p]}</option>)}
            </select>
          </label>
        </div>
        <RefreshButton onClick={() => void list.refetch()} busy={list.isFetching} label="Refresh tickets" />
      </div>
      <ProductDataState
        title="Support tickets"
        loading={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        empty={!!list.data && all.length === 0}
        emptyMessage="No partner has opened a support ticket in this scope."
        quality={pages[0] ? qualityOf(pages[0]) : null}
      >
        <p className="font-poppins text-[11px] text-muted-foreground">
          {items.length} of {all.length} loaded {all.length === 1 ? "ticket" : "tickets"} (filters apply to loaded tickets){list.hasNextPage ? " · more available" : ""}
        </p>
        <div className="overflow-x-auto rounded-[10px] border border-border">
          <table aria-label="Support tickets" className="w-full min-w-[720px] text-left font-poppins text-[12px]">
            <thead className="bg-muted/40 text-[11px] text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Ticket</th>
                <th scope="col" className="px-3 py-2 font-medium">Subject</th>
                <th scope="col" className="px-3 py-2 font-medium">Category</th>
                <th scope="col" className="px-3 py-2 font-medium">Priority</th>
                <th scope="col" className="px-3 py-2 font-medium">State</th>
                <th scope="col" className="px-3 py-2 font-medium">Last message</th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => (
                <tr key={t.ticket_id} className="border-t border-border hover:bg-muted/30">
                  <td className="px-3 py-2"><button type="button" className={linkButton} onClick={() => onOpen(t)}>{t.number}</button></td>
                  <td className="max-w-[320px] truncate px-3 py-2" title={t.subject}>{t.subject}</td>
                  <td className="px-3 py-2">{codeLabel(t.category)}</td>
                  <td className="px-3 py-2"><PartnerBadge state={t.priority} /></td>
                  <td className="px-3 py-2"><PartnerBadge state={t.state} /></td>
                  <td className="px-3 py-2"><TimeText iso={t.last_message_at} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {items.length === 0 && all.length > 0 && <p className="font-poppins text-[12px] text-muted-foreground">No loaded ticket matches these filters.</p>}
        {list.hasNextPage && (
          <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className={loadMoreClass}>
            {list.isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        )}
      </ProductDataState>
    </section>
  );
}

export default function SupportInbox({ ctx }: { ctx: PartnersCtx }) {
  const [ticket, setTicket] = useState<PartnerTicket | null>(null);
  return ticket ? <TicketThread key={ticket.ticket_id} ctx={ctx} ticket={ticket} onBack={() => setTicket(null)} /> : <TicketList ctx={ctx} onOpen={setTicket} />;
}
