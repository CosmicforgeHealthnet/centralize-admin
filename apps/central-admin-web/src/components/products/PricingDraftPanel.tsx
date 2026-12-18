"use client";

import { useRef, useState } from "react";
import api from "@/lib/api";
import { useAuthStore } from "@/stores/auth.store";
import { Button } from "@/components/ui/button";
import { useMfaStepUp } from "@/components/products/MfaStepUp";
import OperationStatusDrawer from "@/components/products/OperationStatusDrawer";
import { useProductCapabilities } from "@/lib/products.queries";
import { buildOperationCommand, getResource, toProductApiError } from "@/lib/products.service";
import type { OperationCommand } from "@/types/products.types";

const productId = "karryam";
const capabilityId = "karryam.pricing.policy.draft.update";
const actionRequestsPath = "/api/product-action-requests";
const scopeLabels = {
  market: "Market",
  organization: "Organization",
  zone: "Zone",
  tenant: "Tenant",
} as const;
const scopeFields = Object.keys(scopeLabels) as Array<keyof typeof scopeLabels>;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

interface PricingVersion {
  id: string;
  version_no: number;
  status: string;
  body_hash: string;
  body: Record<string, unknown>;
}

interface ActionRequest {
  id: string;
  product_id: string;
  capability_id: string;
  status: string;
  reason: string;
  requester_id: string;
  approver_id: string | null;
  operation_id: string | null;
  execution_reason: string | null;
  command: OperationCommand;
}

function isDraft(version: PricingVersion | undefined, id: string): version is PricingVersion {
  return !!version && version.id === id && version.status === "DRAFT" &&
    /^[a-f0-9]{64}$/.test(version.body_hash) && !!version.body &&
    typeof version.body === "object" && !Array.isArray(version.body);
}

export default function PricingDraftPanel() {
  const { withStepUp } = useMfaStepUp();
  const staffId = useAuthStore((state) => state.user?.id);
  const discovery = useProductCapabilities(productId);
  const canWrite = discovery.data?.result.capabilities.some((cap) => cap.id === capabilityId && cap.state === "AVAILABLE");
  const [scope, setScope] = useState({ market: "", organization: "", zone: "", tenant: "" });
  const [versionId, setVersionId] = useState("");
  const [purpose, setPurpose] = useState("");
  const [version, setVersion] = useState<PricingVersion | null>(null);
  const [draft, setDraft] = useState("");
  const [reason, setReason] = useState("");
  const [requestId, setRequestId] = useState("");
  const [request, setRequest] = useState<ActionRequest | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lockedEdit, setLockedEdit] = useState(false);
  const [showAudit, setShowAudit] = useState(false);
  const inFlight = useRef(false);

  const run = async (fn: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try { await fn(); }
    catch (err) { setError(toProductApiError(err).message); }
    finally { inFlight.current = false; setBusy(false); }
  };

  const loadVersion = () => run(async () => {
    setVersion(null);
    setLockedEdit(false);
    const end = new Date();
    const response = await withStepUp(() => getResource<{ success: boolean; data: PricingVersion }>(
      productId, "karryam.pricing.read", "pricing.policy.version.read", versionId,
      { ...scope, purpose, start: new Date(end.getTime() - 3600000).toISOString(), end: end.toISOString() },
    ));
    const result = response.result.data;
    if (result?.success !== true || !isDraft(result.data, versionId)) {
      setError("Pricing did not return an editable draft for this version and scope.");
      return;
    }
    setVersion(result.data);
    setDraft(JSON.stringify(result.data.body, null, 2));
  });

  const submit = () => run(async () => {
    if (!version || !canWrite || lockedEdit) return;
    let body: unknown;
    try { body = JSON.parse(draft); }
    catch { setError("Enter a valid JSON policy object."); return; }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      setError("Enter a valid JSON policy object.");
      return;
    }
    const command = buildOperationCommand({
      capability_id: capabilityId,
      target: { type: "pricing.policy.version", id: version.id },
      reason_code: reason,
      scope: { market: [scope.market], organization: [scope.organization], zone: [scope.zone], tenant: [scope.tenant] },
      params: { body: { expected_body_hash: version.body_hash, body } },
    });
    const params = { body: { ...command.params.body, idempotency_key: command.idempotency_key } };
    setLockedEdit(true);
    const response = await api.post<{ data: ActionRequest }>(actionRequestsPath, {
      product_id: productId, section: "pricing", capability_id: capabilityId, reason, command: { ...command, params },
    });
    setRequestId(response.data.data.id);
    setRequest(response.data.data);
  });

  const loadRequest = async (id: string) => {
    const response = await withStepUp(() => api.get<{ data: ActionRequest }>(`${actionRequestsPath}/${id}`, { params: { refresh: 1 } }));
    const row = response.data.data;
    if (row.product_id !== productId || row.capability_id !== capabilityId) {
      setRequest(null);
      setError("Enter a Karryam pricing draft request ID.");
      return;
    }
    setRequest(row);
  };

  const act = (action: "approve" | "reject" | "execute") => run(async () => {
    if (!request || !canWrite) return;
    const id = request.id;
    await withStepUp(() => api.post(`${actionRequestsPath}/${id}/${action}`));
    await loadRequest(id);
  });

  const ownRequest = String(staffId) === request?.requester_id;
  const scopeReady = scopeFields.every((field) => scope[field].trim() === scope[field] && scope[field] !== "");
  const control = "rounded-md border bg-background px-3 py-2 text-sm";
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6 text-foreground">
      <header>
        <h1 className="text-2xl font-semibold">Karryam pricing</h1>
        {!canWrite && <p className="mt-2 text-sm text-muted-foreground">Draft edits require an available, approved Pricing capability.</p>}
      </header>
      {error && <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{error}</p>}
      <section className="space-y-4 rounded-lg border p-4" aria-labelledby="pricing-draft">
        <h2 id="pricing-draft" className="font-semibold">Policy draft</h2>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          {scopeFields.map((field) => (
            <label key={field} className="grid gap-1 text-sm">{scopeLabels[field]}
              <input className={control} value={scope[field]} onChange={(e) => { setScope({ ...scope, [field]: e.target.value }); setVersion(null); }} />
            </label>
          ))}
          <label className="grid gap-1 text-sm">Version ID<input className={control} value={versionId} onChange={(e) => { setVersionId(e.target.value); setVersion(null); }} /></label>
          <label className="grid gap-1 text-sm">Read purpose<input className={control} value={purpose} onChange={(e) => { setPurpose(e.target.value); setVersion(null); }} /></label>
        </fieldset>
        <Button type="button" onClick={loadVersion} disabled={busy || !scopeReady || !versionId.trim() || !purpose.trim()}>Read draft from Pricing</Button>
        {version && <div className="space-y-3">
          <p className="text-sm">Draft version {version.version_no}</p>
          <label className="grid gap-1 text-sm">Policy JSON
            <textarea className={`${control} font-mono`} rows={10} value={draft} onChange={(e) => setDraft(e.target.value)} readOnly={busy || !canWrite || lockedEdit} />
          </label>
          <label className="grid gap-1 text-sm">Reason code<input className={control} value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy || lockedEdit} /></label>
          <Button type="button" onClick={submit} disabled={busy || !canWrite || lockedEdit || !reason.trim()}>Request approval</Button>
        </div>}
      </section>
      <section className="space-y-3 rounded-lg border p-4" aria-labelledby="pricing-approval">
        <h2 id="pricing-approval" className="font-semibold">Pricing action request</h2>
        <label className="grid gap-1 text-sm">Request ID<input className={control} value={requestId} onChange={(e) => { setRequestId(e.target.value); setRequest(null); }} disabled={busy} /></label>
        <Button type="button" variant="outline" onClick={() => run(() => loadRequest(requestId))} disabled={busy || !uuid.test(requestId)}>Refresh request</Button>
        {request && <div className="space-y-3">
          <p role="status" className="text-sm">{request.status === "EXECUTING" ? "Awaiting confirmation from Pricing" : request.status}</p>
          <p className="text-sm">{request.reason}</p>
          {request.execution_reason && <p className="text-sm text-muted-foreground">{request.execution_reason}</p>}
          <details className="text-sm">
            <summary>Review exact target, scope and changes</summary>
            <pre className="mt-2 overflow-auto rounded-md border p-3">{JSON.stringify(request.command, null, 2)}</pre>
          </details>
          <div className="flex flex-wrap gap-2">
            {!ownRequest && request.status === "PENDING" && <>
              <Button type="button" onClick={() => act("approve")} disabled={busy || !canWrite}>Approve</Button>
              <Button type="button" variant="outline" onClick={() => act("reject")} disabled={busy || !canWrite}>Reject</Button>
            </>}
            {ownRequest && request.status === "APPROVED" &&
              <Button type="button" onClick={() => act("execute")} disabled={busy || !canWrite}>Apply approved draft edit</Button>}
            {ownRequest && request.operation_id &&
              <Button type="button" variant="outline" onClick={() => setShowAudit(true)}>View source result and audit</Button>}
          </div>
        </div>}
      </section>
      <OperationStatusDrawer productId={productId} operationId={ownRequest ? request?.operation_id ?? null : null}
        open={showAudit && !!request?.operation_id && ownRequest} onOpenChange={setShowAudit} />
    </div>
  );
}
