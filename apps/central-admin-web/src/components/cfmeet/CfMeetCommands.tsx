"use client";

// Governed CF Meet actions on one record (channel verification and moderation,
// Partner Portal accounts, support tickets, status page and changelog). Same
// governance as the product verification case actions
// (components/verification/products/CaseActions.tsx), whose request tracking
// this reuses:
//
//  - A command that needs a second person (R3/R4 or TWO_PERSON: the server's
//    `requires_independent_approval`) is proposed first; a DIFFERENT staff
//    member decides it in the approvals inbox; then the requester runs the
//    SAME command once with approval_ref. The prepared command is kept in
//    this browser because the approval binds its exact body and operation id.
//  - Any other command (R2) is sent directly, once. Every write may ask for an
//    MFA step-up; the idempotency key is `hq.<command_id>`.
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

const primaryButton = "inline-flex items-center gap-1.5 rounded-md bg-[#1c3866] px-3.5 py-1.5 font-poppins text-[12px] font-medium text-white transition-all hover:bg-[#162d52] disabled:opacity-60";
const outlineButton = "inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 font-poppins text-[12px] font-medium text-foreground hover:bg-muted disabled:opacity-60";
const selectClass = "h-8 rounded-md border border-border bg-background px-2 font-poppins text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const inputClass = "h-8 rounded-md border border-border bg-background px-2 font-poppins text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const textareaClass = "min-h-[60px] rounded-md border border-border bg-background p-2 font-poppins text-[12px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const CFMEET = "cfmeet";

/** "NOTABLE_PUBLIC_FIGURE" -> "Notable public figure". */
export function codeLabel(code: string | null | undefined): string {
  if (!code) return "—";
  const text = code.toLowerCase().replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** An input whose value goes into the command body under `name`. */
export type ActionInput =
  | { kind: "text" | "textarea"; name: string; label: string; required?: boolean; maxLength: number; hint?: string }
  | { kind: "select"; name: string; label: string; required?: boolean; options: readonly string[] }
  | { kind: "checkbox"; name: string; label: string; hint?: string }
  /** Comma-separated values sent as a de-duplicated string array (omitted when empty). */
  | { kind: "list"; name: string; label: string; maxItems: number; itemMaxLength: number; hint?: string }
  /** A local date and time sent as an ISO-8601 UTC instant (omitted when empty). */
  | { kind: "datetime"; name: string; label: string; hint?: string };

/** One action HQ can take. The server decides; callers only hide actions that cannot apply. */
export interface CfMeetActionDef {
  id: string;
  /** Bridge command id; the HQ capability is `cfmeet.<command>`. */
  command: string;
  label: string;
  /** Fixed body fields besides operation_id, reason_code, expected_version and note. */
  fields: Record<string, string>;
  /** Reason codes (UPPER_SNAKE, 3-48 characters). The first is the default. */
  reasons: readonly string[];
  destructive?: boolean;
  /** No expected_version in the body or target (the source command is unversioned). */
  unversioned?: boolean;
  /** The reason is fixed (reasons[0]) and not shown. */
  reasonHidden?: boolean;
  /** No optional note field. */
  noNote?: boolean;
  /** Extra inputs that go into the body. */
  inputs?: readonly ActionInput[];
}

export function commandCapabilityOf(caps: ProductCapabilities | undefined, command: string): ProductCapability | null {
  return caps?.capabilities.find((c) => c.id === `${CFMEET}.${command}`) ?? null;
}

function blockedText(capability: ProductCapability): string {
  const codes = capability.blockers.map((b) => b.code).join(", ");
  return `Switched off: ${capability.state}${codes ? ` (${codes})` : ""}`;
}

type InputValue = string | boolean;

interface Values {
  reason: string;
  note: string;
  inputs: Record<string, InputValue>;
}

function listOf(value: string): string[] {
  return [...new Set(value.split(",").map((v) => v.trim()).filter(Boolean))];
}

/** Body values of the extra inputs; empty optional values are left out. */
export function inputBody(inputs: readonly ActionInput[] | undefined, values: Record<string, InputValue>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const input of inputs ?? []) {
    const raw = values[input.name];
    if (input.kind === "checkbox") { body[input.name] = raw === true; continue; }
    const text = typeof raw === "string" ? raw : "";
    if (input.kind === "list") { const items = listOf(text); if (items.length) body[input.name] = items; continue; }
    if (input.kind === "datetime") { if (text) body[input.name] = new Date(text).toISOString(); continue; }
    const value = input.kind === "select" ? text : text.trim();
    if (value) body[input.name] = value;
  }
  return body;
}

/** Why the inputs cannot be sent yet, or null. */
function inputProblem(inputs: readonly ActionInput[] | undefined, values: Record<string, InputValue>): string | null {
  for (const input of inputs ?? []) {
    const raw = values[input.name];
    const text = typeof raw === "string" ? raw : "";
    if ((input.kind === "text" || input.kind === "textarea" || input.kind === "select") && input.required && !text.trim()) return `${input.label} is required.`;
    if (input.kind === "list") {
      const items = listOf(text);
      if (items.length > input.maxItems) return `${input.label}: at most ${input.maxItems}.`;
      if (items.some((i) => i.length > input.itemMaxLength)) return `${input.label}: each at most ${input.itemMaxLength} characters.`;
    }
    if (input.kind === "datetime" && text && Number.isNaN(Date.parse(text))) return `${input.label} is not a valid time.`;
  }
  return null;
}

function initialInputs(inputs: readonly ActionInput[] | undefined): Record<string, InputValue> {
  const out: Record<string, InputValue> = {};
  for (const input of inputs ?? []) out[input.name] = input.kind === "checkbox" ? false : input.kind === "select" && input.required ? input.options[0] : "";
  return out;
}

function InputField({ input, value, onChange }: { input: ActionInput; value: InputValue; onChange: (v: InputValue) => void }) {
  const hint = "hint" in input && input.hint ? <span className="font-poppins text-[10px] text-muted-foreground">{input.hint}</span> : null;
  if (input.kind === "checkbox") {
    return (
      <label className="flex flex-col gap-0.5">
        <span className="flex items-center gap-2 font-poppins text-[12px] text-foreground">
          <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} aria-label={input.label} />
          {input.label}
        </span>
        {hint}
      </label>
    );
  }
  const text = typeof value === "string" ? value : "";
  const required = "required" in input && input.required;
  const label = <span className="font-poppins text-[11px] text-muted-foreground">{input.label}{required ? " (required)" : ""}</span>;
  if (input.kind === "select") {
    return (
      <label className="flex flex-col gap-1">
        {label}
        <select className={selectClass} value={text} onChange={(e) => onChange(e.target.value)} aria-label={input.label}>
          {!required && <option value="">Unchanged / not set</option>}
          {input.options.map((o) => <option key={o} value={o}>{codeLabel(o)}</option>)}
        </select>
      </label>
    );
  }
  if (input.kind === "textarea") {
    return (
      <label className="flex flex-col gap-1">
        {label}
        <textarea className={textareaClass} maxLength={input.maxLength} value={text} onChange={(e) => onChange(e.target.value)} aria-label={input.label} />
        <span className="font-poppins text-[10px] text-muted-foreground">{text.length} / {input.maxLength}{input.hint ? ` · ${input.hint}` : ""}</span>
      </label>
    );
  }
  return (
    <label className="flex flex-col gap-1">
      {label}
      <input
        className={inputClass}
        type={input.kind === "datetime" ? "datetime-local" : "text"}
        maxLength={input.kind === "text" ? input.maxLength : undefined}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        aria-label={input.label}
      />
      {hint}
    </label>
  );
}

function ActionForm({ action, version, noun, needsApproval, busy, onSubmit, onCancel }: {
  action: CfMeetActionDef;
  version: number | null;
  noun: string;
  needsApproval: boolean;
  busy: boolean;
  onSubmit: (values: Values) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState(action.reasons[0]);
  const [note, setNote] = useState("");
  const [inputs, setInputs] = useState<Record<string, InputValue>>(() => initialInputs(action.inputs));
  const problem = inputProblem(action.inputs, inputs);
  const subject = action.unversioned || version === null ? noun : `${noun} version ${version}`;
  return (
    <form
      aria-label={action.label}
      className="flex flex-col gap-3 rounded-[10px] border border-border bg-background p-3"
      onSubmit={(e) => { e.preventDefault(); if (!problem) onSubmit({ reason, note: note.trim(), inputs }); }}
    >
      <h4 className="font-poppins text-[13px] font-semibold text-foreground">{action.label}</h4>
      {(action.inputs ?? []).map((input) => (
        <InputField key={input.name} input={input} value={inputs[input.name]} onChange={(v) => setInputs((prev) => ({ ...prev, [input.name]: v }))} />
      ))}
      {!action.reasonHidden && (
        <label className="flex flex-col gap-1">
          <span className="font-poppins text-[11px] text-muted-foreground">Reason (required)</span>
          <select className={selectClass} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason">
            {action.reasons.map((r) => <option key={r} value={r}>{codeLabel(r)}</option>)}
          </select>
        </label>
      )}
      {!action.noNote && (
        <label className="flex flex-col gap-1">
          <span className="font-poppins text-[11px] text-muted-foreground">Note (optional, no personal data)</span>
          <textarea className={textareaClass} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
        </label>
      )}
      {problem && <p className="font-poppins text-[11px] text-red-700 dark:text-red-300">{problem}</p>}
      <p className="font-poppins text-[11px] text-muted-foreground">
        {needsApproval
          ? `A different staff member must approve this exact request (${subject}). Then you run it once from here.`
          : `This is sent once for ${subject}. You may be asked to confirm with your authenticator app.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryButton} disabled={busy || !!problem}>
          {needsApproval ? <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> : <Send className="h-3.5 w-3.5" aria-hidden="true" />}
          {busy ? "Submitting…" : needsApproval ? "Request approval" : action.label}
        </button>
        <button type="button" className={outlineButton} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

export interface CfMeetCommandsProps {
  /** Accessible name of the action group, e.g. "Verification actions". */
  label: string;
  actions: readonly CfMeetActionDef[];
  /** The command target. `id` is the path parameter ("<channel>:<post>" for a takedown). */
  target: { type: string; id: string };
  /** The record's current row version (the commands' expected_version); null when unversioned. */
  version: number | null;
  /** What the version belongs to ("application", "channel", "account", "ticket"). */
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

export default function CfMeetCommands({ label, actions, target, version, noun, matchTarget, capabilities, scope, readQuery, staffId, onRefresh, disabledReason }: CfMeetCommandsProps) {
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

  const build = (action: CfMeetActionDef, values: Values) => {
    const versioned = !action.unversioned && version !== null;
    const reason = action.reasonHidden ? action.reasons[0] : values.reason;
    const body: Record<string, unknown> = { ...action.fields, ...inputBody(action.inputs, values.inputs), reason_code: reason };
    if (versioned) body.expected_version = version;
    if (values.note) body.note = values.note;
    return buildBridgeCommand({
      capability_id: `${CFMEET}.${action.command}`,
      target: { type: target.type, id: target.id, expected_version: versioned ? version : null },
      body,
      reason_code: reason,
      case_reference: null,
      scope,
    });
  };

  const sendDirect = (action: CfMeetActionDef, values: Values) => {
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

  const requestApproval = async (action: CfMeetActionDef, values: Values) => {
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
              item={{ version: record.command.target.expected_version === null ? null : version }}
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
