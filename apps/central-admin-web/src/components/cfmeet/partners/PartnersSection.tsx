"use client";

// CF Meet · Partners (/dashboard/cfmeet?section=partners). HQ's controls for
// the CF Meet Partner Portal (cfmeet ADR 0075, Bridge contract 2.2.0) plus
// the existing workspace and platform browser:
//
//   Accounts             search (company or exact email; masked addresses
//                        only), state filter, account drawer: workspaces,
//                        sessions, security events, suspend / restore / close
//                        (two-person) and sign out everywhere
//   New sign-ups         accounts created in a window
//   Support inbox        tickets, thread with staff-only internal notes, reply
//                        and state
//   Status & changelog   record / update a public status incident, publish a
//                        changelog entry
//   Workspaces & platform the generic module browser (partners, identity) and
//                        the partner reports
//
// Every read uses the support-review purpose. Every command goes through the
// operations pipeline (CfMeetCommands): MFA step-up, idempotency
// `hq.<command_id>`, readback of an open outcome; R3 two-person commands
// through the approvals inbox.

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import ServiceDataState from "@/components/shared/ServiceDataState";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth.store";
import { BlockedPanel } from "../CfMeetBlocked";
import { CFMEET } from "../CfMeetCommands";
import ModuleBrowser from "../ModuleBrowser";
import ReportsPanel from "../ReportsPanel";
import { moduleById, type CfMeetCapabilities, type CfMeetScope } from "../catalog";
import type { CfMeetSectionDef } from "../sections";
import { AccountDrawer, AccountsView, SignUpsView } from "./PartnerAccounts";
import StatusChangelog from "./StatusChangelog";
import SupportInbox from "./SupportInbox";
import { PARTNERS_READ, scopeComplete, type PartnerAccount } from "./partners";
import type { PartnersCtx } from "./ui";

const TABS = [
  { id: "accounts", label: "Accounts" },
  { id: "sign-ups", label: "New sign-ups" },
  { id: "support", label: "Support inbox" },
  { id: "status", label: "Status & changelog" },
  { id: "platform", label: "Workspaces & platform" },
] as const;
export type PartnersTab = (typeof TABS)[number]["id"];
export const PARTNER_TABS: readonly string[] = TABS.map((t) => t.id);

function Platform({ def, caps, scope }: { def: CfMeetSectionDef; caps: CfMeetCapabilities; scope: CfMeetScope }) {
  return (
    <div className="flex flex-col gap-4">
      {def.modules.map((moduleId) => {
        const m = moduleById(caps, moduleId);
        return m ? (
          <ModuleBrowser key={`${def.id}:${moduleId}`} caps={caps} module={m} scope={scope} purpose={def.purpose} />
        ) : (
          <BlockedPanel key={moduleId} title={`CF Meet ${moduleId}`} state="UNAVAILABLE" blockers={[{ code: "MODULE_NOT_IN_CONTRACT", detail: "The active CF Meet capabilities list no such module." }]} />
        );
      })}
      <ReportsPanel caps={caps} reportIds={def.reports} scope={scope} purpose={def.purpose} />
    </div>
  );
}

export default function PartnersSection({ def, caps, scope, initialTab }: { def: CfMeetSectionDef; caps: CfMeetCapabilities; scope: CfMeetScope; initialTab?: string | null }) {
  const staffId = useAuthStore((s) => (s.user?.id ? String(s.user.id) : null));
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<PartnersTab>(initialTab && PARTNER_TABS.includes(initialTab) ? (initialTab as PartnersTab) : "accounts");
  const [account, setAccount] = useState<PartnerAccount | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["products", "product", CFMEET, "resources", PARTNERS_READ] });
  const ctx: PartnersCtx = { caps, scope, staffId, refresh };
  const readModule = caps.capabilities.find((c) => c.id === PARTNERS_READ);

  let body;
  if (tab === "platform") body = <Platform def={def} caps={caps} scope={scope} />;
  else if (!readModule) body = <ServiceDataState empty title="Partners" message="The active CF Meet capabilities list no Partners read." compact />;
  else if (!scopeComplete(scope)) body = <ServiceDataState empty title="Choose a scope" message="Partner reads need a market, organization, zone and tenant." compact />;
  else if (tab === "accounts") body = <AccountsView ctx={ctx} onOpen={setAccount} />;
  else if (tab === "sign-ups") body = <SignUpsView ctx={ctx} onOpen={setAccount} />;
  else if (tab === "support") body = <SupportInbox ctx={ctx} />;
  else body = <StatusChangelog ctx={ctx} />;

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Partner views" className="flex flex-wrap gap-1.5">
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
      {body}
      <AccountDrawer ctx={ctx} account={account} onClose={() => setAccount(null)} />
    </div>
  );
}
