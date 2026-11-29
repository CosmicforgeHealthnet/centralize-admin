"use client";

// Channel actions (verification decide/revoke, moderate, post takedown,
// report resolve). Same governance as the product verification case actions
// (components/verification/products/CaseActions.tsx), whose request tracking
// this reuses:
//
//  - A command that needs a second person (all five channel commands are R3
//    and TWO_PERSON) is proposed first; a DIFFERENT staff member decides it
//    in the approvals inbox; then the requester runs the SAME command once
//    with approval_ref. The prepared command is kept in this browser because
//    the approval binds its exact body and operation id.
//  - Nothing is ever resent automatically: an open outcome is settled by
//    reading the operation back. VERSION_CONFLICT asks for a refresh.

import { useState } from "react";
import { Send, ShieldCheck } from "lucide-react";
import OperationStatusDrawer from "@/components/products/OperationStatusDrawer";
import { capabilityUsable } from "@/components/approvals/CapabilityNotice";
import { OperationOutcome, PreparedRequest, Refusal } from "@/components/verification/products/CaseActions";
import { usePreparedCommands } from "@/lib/prepared-commands";
import { approvalIdOf, buildBridgeCommand, buildProposeCommand, intentDigestOf, proposeCapability } from "@/lib/product-approvals";
import { useSubmitProductOperation } from "@/lib/products.queries";
import { ProductApiError, toProductApiError } from "@/lib/products.service";
import type { CommandScope, ProductCapabilities, ProductCapability, ResourceDetailQuery } from "@/types/products.types";
import { codeLabel, type ChannelActionDef } from "./channels";

const primaryButton = "inline-flex items-center gap-1.5 rounded-md bg-[#1c3866] px-3.5 py-1.5 font-poppins text-[12px] font-medium text-white transition-all hover:bg-[#162d52] disabled:opacity-60";
const outlineButton = "inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 font-poppins text-[12px] font-medium text-foreground hover:bg-muted disabled:opacity-60";
const selectClass = "h-8 rounded-md border border-border bg-background px-2 font-poppins text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const CFMEET = "cfmeet";

export function commandCapabilityOf(caps: ProductCapabilities | undefined, command: string): ProductCapability | null {
  return caps?.capabilities.find((c) => c.id === `${CFMEET}.${command}`) ?? null;
}

function blockedText(capability: ProductCapability): string {
  const codes = capability.blockers.map((b) => b.code).join(", ");
  return `Switched off: ${capability.state}${codes ? ` (${codes})` : ""}`;
}

interface Values {
  reason: string;
  note: string;
}

function ActionForm({ action, version, noun, needsApproval, busy, onSubmit, onCancel }: {
  action: ChannelActionDef;
  version: number;
  noun: string;
  needsApproval: boolean;
  busy: boolean;
  onSubmit: (values: Values) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState(action.reasons[0]);
  const [note, setNote] = useState("");
  return (
    <form
      aria-label={action.label}
      className="flex flex-col gap-3 rounded-[10px] border border-border bg-background p-3"
      onSubmit={(e) => { e.preventDefault(); onSubmit({ reason, note: note.trim() }); }}
    >
      <h4 className="font-poppins text-[13px] font-semibold text-foreground">{action.label}</h4>
      <label className="flex flex-col gap-1">
        <span className="font-poppins text-[11px] text-muted-foreground">Reason (required)</span>
        <select className={selectClass} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason">
          {action.reasons.map((r) => <option key={r} value={r}>{codeLabel(r)}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-poppins text-[11px] text-muted-foreground">Note (optional, no personal data)</span>
        <textarea
          className="min-h-[60px] rounded-md border border-border bg-background p-2 font-poppins text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          aria-label="Note"
        />
      </label>
      <p className="font-poppins text-[11px] text-muted-foreground">
        {needsApproval
          ? `A different staff member must approve this exact request (${noun} version ${version}). Then you run it once from here.`
          : `This is sent once for ${noun} version ${version}. You may be asked to confirm with your authenticator app.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryButton} disabled={busy}>
          {needsApproval ? <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> : <Send className="h-3.5 w-3.5" aria-hidden="true" />}
          {busy ? "Submitting…" : needsApproval ? "Request approval" : action.label}
        </button>
        <button type="button" className={outlineButton} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

export interface ChannelCommandsProps {
  /** Accessible name of the action group, e.g. "Verification actions". */
  label: string;
  actions: readonly ChannelActionDef[];
  /** The command target. `id` is the path parameter ("<channel>:<post>" for a takedown). */
  target: { type: string; id: string };
  /** The record's current row version (the commands' expected_version). */
  version: number;
  /** What the version belongs to ("application", "channel", "report"). */
  noun: string;
  /** Which of this browser's requests belong here (default: the exact target id). */
  matchTarget?: (targetId: string) => boolean;
  capabilities: ProductCapabilities | undefined;
  scope: CommandScope;
  readQuery: ResourceDetailQuery;
  staffId: string | null;
  onRefresh: () => void;
  /** Disables starting a new request (e.g. the form above is incomplete). */
  disabledReason?: string | null;
}

export default function ChannelCommands({ label, actions, target, version, noun, matchTarget, capabilities, scope, readQuery, staffId, onRefresh, disabledReason }: ChannelCommandsProps) {
  const prepared = usePreparedCommands(CFMEET, staffId);
  const belongs = matchTarget ?? ((id: string) => id === target.id);
  const commands = new Set(actions.map((a) => `${CFMEET}.${a.command}`));
  const mine = prepared.records.filter((r) => commands.has(r.command.capability_id) && belongs(r.command.target.id));
  const pending = mine.some((r) => !r.run);
  const [openAction, setOpenAction] = useState<string | null>(null);
  const [error, setError] = useState<ProductApiError | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [directId, setDirectId] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const direct = useSubmitProductOperation(CFMEET);
  const propose = useSubmitProductOperation(CFMEET);
  const proposeCap = capabilities?.capabilities.find((c) => c.id === proposeCapability(CFMEET)) ?? null;
  const busy = direct.isPending || propose.isPending || preparing;
  const directOperation = direct.data?.operation ?? null;

  const build = (action: ChannelActionDef, values: Values) => {
    const body: Record<string, unknown> = { ...action.fields, reason_code: values.reason, expected_version: version };
    if (values.note) body.note = values.note;
    return buildBridgeCommand({
      capability_id: `${CFMEET}.${action.command}`,
      target: { type: target.type, id: target.id, expected_version: version },
      body,
      reason_code: values.reason,
      case_reference: null,
      scope,
    });
  };

  const sendDirect = (action: ChannelActionDef, values: Values) => {
    setError(null);
    let command;
    try { command = build(action, values); } catch (err) { setError(toProductApiError(err)); return; }
    setDirectId(command.command_id);
    direct.mutate(command, {
      onSuccess: (result) => {
        setOpenAction(null);
        if (result.operation.status === "UNKNOWN_OUTCOME") setDrawerOpen(true);
        onRefresh();
      },
      onError: (err) => { if (err.kind === "unknown_outcome") setDrawerOpen(true); else setError(err); },
    });
  };

  const requestApproval = async (action: ChannelActionDef, values: Values) => {
    setError(null);
    if (!staffId) {
      setError(new ProductApiError({ status: null, code: "UNAUTHENTICATED", reason: "SESSION_REQUIRED", source: "client", message: "Sign in again to request an approval." }));
      return;
    }
    setPreparing(true);
    let run;
    let proposeCommand;
    try {
      run = build(action, values);
      const digest = await intentDigestOf(run, staffId);
      proposeCommand = buildProposeCommand(CFMEET, run, digest);
      // Kept before sending, so a lost answer is resolved by reading the propose back.
      prepared.save({
        version: 1, product_id: CFMEET, staff_id: staffId, action_label: action.label, command: run, intent_digest: digest,
        propose_command_id: proposeCommand.command_id, approval_id: null, created_at: new Date().toISOString(), expires_at: null, run: null,
      });
    } catch (err) {
      setPreparing(false);
      setError(toProductApiError(err));
      return;
    }
    setPreparing(false);
    const runId = run.command_id;
    propose.mutate(proposeCommand, {
      onSuccess: (result) => {
        const approvalId = approvalIdOf(result.operation);
        const expires = result.operation.approval && typeof result.operation.approval.expires_at === "string" ? result.operation.approval.expires_at : null;
        prepared.update(runId, { approval_id: approvalId, expires_at: expires });
        setOpenAction(null);
      },
      onError: (err) => {
        // Definitely not recorded: forget it. Unknown: keep it and read the propose back.
        if (err.kind !== "unknown_outcome") {
          prepared.remove(runId);
          setError(err);
        } else setOpenAction(null);
      },
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {mine.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label={`Your requests: ${label}`}>
          {mine.map((record) => (
            <PreparedRequest
              key={record.command.command_id}
              productId={CFMEET}
              record={record}
              item={{ version }}
              noun={noun}
              readQuery={readQuery}
              staffId={staffId as string}
              onUpdate={(patch) => prepared.update(record.command.command_id, patch)}
              onRemove={() => prepared.remove(record.command.command_id)}
              onRefresh={onRefresh}
            />
          ))}
        </ul>
      )}

      {directOperation && directId && <OperationOutcome operation={directOperation} noun={noun} onRefresh={onRefresh} onView={() => setDrawerOpen(true)} />}
      {error && <Refusal error={error} noun={noun} onRefresh={onRefresh} />}

      {actions.length === 0 ? (
        <p className="font-poppins text-[12px] text-muted-foreground">No actions apply in this state.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
            {actions.map((action) => {
              const capability = commandCapabilityOf(capabilities, action.command);
              if (!capability) return null;
              const needsApproval = capability.requires_independent_approval;
              const usable = capabilityUsable(capability) && (!needsApproval || capabilityUsable(proposeCap));
              const reason = !capabilityUsable(capability) ? blockedText(capability) : needsApproval && proposeCap && !capabilityUsable(proposeCap) ? blockedText(proposeCap) : null;
              return (
                <div key={action.id} className="flex flex-col gap-0.5">
                  <button
                    type="button"
                    className={action.destructive ? outlineButton : primaryButton}
                    disabled={!usable || busy || pending || !!disabledReason}
                    aria-expanded={openAction === action.id}
                    onClick={() => { setError(null); setOpenAction(openAction === action.id ? null : action.id); }}
                  >
                    {action.label}
                    {needsApproval && <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">2-person</span>}
                  </button>
                  {reason && <span className="font-mono text-[10px] text-muted-foreground">{reason}</span>}
                </div>
              );
            })}
          </div>
          {disabledReason && <p className="font-poppins text-[11px] text-muted-foreground">{disabledReason}</p>}
          {pending && <p className="font-poppins text-[11px] text-muted-foreground">Finish or dismiss your pending request here before starting another.</p>}
          {actions.map((action) => {
            const capability = commandCapabilityOf(capabilities, action.command);
            if (openAction !== action.id || !capability || pending || disabledReason) return null;
            const needsApproval = capability.requires_independent_approval;
            return (
              <ActionForm
                key={action.id}
                action={action}
                version={version}
                noun={noun}
                needsApproval={needsApproval}
                busy={busy}
                onCancel={() => setOpenAction(null)}
                onSubmit={(values) => (needsApproval ? void requestApproval(action, values) : sendDirect(action, values))}
              />
            );
          })}
        </div>
      )}

      <OperationStatusDrawer productId={CFMEET} operationId={directId} open={drawerOpen} onOpenChange={setDrawerOpen} />
    </div>
  );
}
