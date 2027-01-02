"use client";

// Documents of one rider, driver or vehicle verification case, each viewable
// inside the admin. The file is fetched through the product (same scope,
// purpose and audit as reading the case), shown from memory and never saved.

import { useEffect, useMemo, useState } from "react";
import { Eye, FileText, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useMfaStepUp } from "@/lib/mfa-step-up";
import { getResourceContent, listResources, toProductApiError } from "@/lib/products.service";
import { cn } from "@/lib/utils";
import { humanize, type InboxCase } from "@/lib/verification-inbox.service";

const CAPABILITY = "karryam.verification.read";
const LIST = "verification.resources.provider-case-documents.list";
const DETAIL = "verification.resources.provider-case-documents.detail";
// A vendor case's documents are opened by position: "<case>:1", "<case>:2", ...
const VENDOR_DETAIL = "verification.resources.vendor-cases.detail";
const PURPOSE = "verification_inbox";
const DAY = 24 * 60 * 60 * 1000;

interface DocumentItem {
  reference: string;
  status?: string;
  created_at?: string;
  references?: { kind: string; reference: string }[];
  dimensions?: { name: string; value: string | null }[];
}

const KIND_LABEL: Record<string, string> = {
  GOVT_ID: "Government ID",
  DRIVER_LICENSE: "Driver's licence",
  VEHICLE_REGISTRATION: "Vehicle registration",
  VEHICLE_INSURANCE: "Vehicle insurance",
  PROOF_OF_ADDRESS: "Proof of address",
  SELFIE: "Selfie",
};

function scopeQuery(item: InboxCase) {
  return {
    market: item.scope.market ?? "",
    organization: item.scope.organization ?? "",
    ...(item.scope.zone ? { zone: item.scope.zone } : {}),
    ...(item.scope.tenant ? { tenant: item.scope.tenant } : {}),
    purpose: PURPOSE,
  };
}

/** How many documents a vendor case carries (the case's document counter). */
function vendorDocumentCount(item: InboxCase): number {
  const counted = (item.document_refs ?? []).find((r) => r.kind === "count:document_count" && typeof r.count === "number");
  return counted?.count ?? 0;
}

export default function CaseDocuments({ productId, item }: { productId: string; item: InboxCase }) {
  const { withStepUp } = useMfaStepUp();
  const [open, setOpen] = useState<{ id: string; label: string; collection: string } | null>(null);
  const vendor = item.case_kind === "vendor-cases";
  const docs = useQuery({
    enabled: !vendor,
    queryKey: ["verification-inbox", productId, "documents", item.case_reference],
    queryFn: async () => {
      const end = new Date();
      const start = new Date(end.getTime() - 90 * DAY);
      const page = await withStepUp(() => listResources<{ items: DocumentItem[] }>(productId, CAPABILITY, LIST, {
        ...scopeQuery(item), start: start.toISOString(), end: end.toISOString(), limit: 100,
      }));
      const items = page.result.data?.items ?? [];
      return items.filter((d) => d.references?.some((r) => r.kind === "case" && r.reference === item.case_reference));
    },
    staleTime: 30_000,
  });

  if (vendor) {
    const count = vendorDocumentCount(item);
    const title = item.check_type ? humanize(item.check_type) + " document" : "Document";
    return (
      <section aria-label="Documents" className="flex flex-col gap-2">
        <h3 className="font-poppins text-[13px] font-semibold text-foreground">Documents</h3>
        {count === 0 ? (
          <p className="font-poppins text-[12px] text-muted-foreground">No documents were submitted with this case.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {Array.from({ length: count }, (_, i) => {
              const label = count === 1 ? title : `${title} ${i + 1}`;
              return (
                <DocumentRow key={i} label={label} onView={() => setOpen({ id: `${item.case_reference}:${i + 1}`, label, collection: VENDOR_DETAIL })} />
              );
            })}
          </ul>
        )}
        {open && <DocumentViewer productId={productId} item={item} documentId={open.id} collection={open.collection} label={open.label} onClose={() => setOpen(null)} />}
      </section>
    );
  }

  return (
    <section aria-label="Documents" className="flex flex-col gap-2">
      <h3 className="font-poppins text-[13px] font-semibold text-foreground">Documents</h3>
      {docs.isPending ? (
        <p className="font-poppins text-[12px] text-muted-foreground">Loading documents…</p>
      ) : docs.error ? (
        <p role="alert" className="font-poppins text-[12px] text-red-600 dark:text-red-400">{toProductApiError(docs.error).message}</p>
      ) : (docs.data ?? []).length === 0 ? (
        <p className="font-poppins text-[12px] text-muted-foreground">No documents were submitted with this case.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {(docs.data ?? []).map((d) => {
            const label = KIND_LABEL[d.status ?? ""] ?? humanize(d.status ?? "Document");
            return <DocumentRow key={d.reference} label={label} onView={() => setOpen({ id: d.reference, label, collection: DETAIL })} />;
          })}
        </ul>
      )}
      {open && <DocumentViewer productId={productId} item={item} documentId={open.id} collection={open.collection} label={open.label} onClose={() => setOpen(null)} />}
    </section>
  );
}

function DocumentRow({ label, onView }: { label: string; onView: () => void }) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-md border border-border p-2.5">
      <span className="flex min-w-0 items-center gap-2 font-poppins text-[13px] text-foreground">
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </span>
      <button
        type="button"
        onClick={onView}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-primary/10 px-3 py-1.5 font-poppins text-[12px] font-semibold text-primary hover:bg-primary/15"
      >
        <Eye className="h-3.5 w-3.5" aria-hidden="true" /> View
      </button>
    </li>
  );
}

function DocumentViewer({ productId, item, documentId, collection, label, onClose }: { productId: string; item: InboxCase; documentId: string; collection: string; label: string; onClose: () => void }) {
  const { withStepUp } = useMfaStepUp();
  const file = useQuery({
    queryKey: ["verification-inbox", productId, "document-file", documentId],
    queryFn: () => withStepUp(() => getResourceContent(productId, CAPABILITY, collection, documentId, scopeQuery(item))),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  // In-memory link to the file, released when the viewer closes.
  const url = useMemo(() => (file.data ? URL.createObjectURL(file.data) : null), [file.data]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const pdf = file.data?.type === "application/pdf";

  return (
    <div role="dialog" aria-modal="true" aria-label={label} className="fixed inset-0 z-50 flex flex-col bg-black/80 p-3 sm:p-6" onClick={onClose}>
      <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 pb-3" onClick={(e) => e.stopPropagation()}>
        <span className="font-poppins text-[14px] font-semibold text-white">{label}</span>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 items-center justify-center overflow-auto rounded-xl bg-neutral-900" onClick={(e) => e.stopPropagation()}>
        {file.isPending ? (
          <p className="font-poppins text-[13px] text-white/70">Opening document…</p>
        ) : file.error ? (
          <p role="alert" className="max-w-sm px-4 text-center font-poppins text-[13px] text-white/80">{toProductApiError(file.error).message || "This document could not be opened."}</p>
        ) : url && pdf ? (
          <iframe title={label} src={url} className="h-full min-h-[70vh] w-full rounded-xl bg-white" />
        ) : url ? (
          // eslint-disable-next-line @next/next/no-img-element -- in-memory object URL, not an optimisable asset
          <img src={url} alt={label} className={cn("max-h-full max-w-full object-contain")} />
        ) : null}
      </div>
    </div>
  );
}
