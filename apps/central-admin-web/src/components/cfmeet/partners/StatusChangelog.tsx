"use client";

// Public platform status and changelog of the Partner Portal (cfmeet ADR
// 0075). Everything written here is PUBLIC: it appears on the partners'
// status page and changelog. Recording and updating an incident use the
// ops-incident purpose; changelog entries are immutable once published.
// CF Meet releases no list of status incidents or changelog entries to HQ,
// so an update names the incident id and its current version (shown on the
// public status page; 1 for a new incident, one more after each update).

import { useMemo, useState } from "react";
import CfMeetCommands from "../CfMeetCommands";
import { CHANGELOG_ACTION, commandScopeOf, NEW_RECORD, readQueryOf, STATUS_RECORD_ACTION, STATUS_UPDATE_ACTION, TARGET, UUID } from "./partners";
import { inputClass, type PartnersCtx } from "./ui";

function UpdateIncident({ ctx }: { ctx: PartnersCtx }) {
  const [incident, setIncident] = useState("");
  const [versionText, setVersionText] = useState("");
  const id = incident.trim().toLowerCase();
  const version = /^[1-9][0-9]{0,8}$/.test(versionText.trim()) ? Number(versionText.trim()) : null;
  const query = useMemo(() => readQueryOf(ctx.scope), [ctx.scope]);
  const problem = !UUID.test(id) ? "Enter the incident id (a UUID) first." : version === null ? "Enter the incident's current version (1 or more)." : null;
  return (
    <section aria-label="Update a status incident" className="flex flex-col gap-2 rounded-[10px] border border-border bg-card p-4">
      <h3 className="font-poppins text-[13px] font-semibold text-foreground">Update a status incident</h3>
      <p className="font-poppins text-[11px] text-muted-foreground">
        CF Meet does not list status incidents to HQ. Use the incident id and version shown on the public status page (a new incident is version 1; each update adds one). A wrong version is refused, never applied.
      </p>
      <div className="flex flex-wrap gap-2">
        <label className="flex min-w-[280px] flex-1 flex-col gap-1">
          <span className="font-poppins text-[11px] text-muted-foreground">Incident id</span>
          <input className={`${inputClass} font-mono`} value={incident} onChange={(e) => setIncident(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" aria-label="Incident id" />
        </label>
        <label className="flex w-[140px] flex-col gap-1">
          <span className="font-poppins text-[11px] text-muted-foreground">Current version</span>
          <input className={inputClass} inputMode="numeric" value={versionText} onChange={(e) => setVersionText(e.target.value)} aria-label="Current version" />
        </label>
      </div>
      <CfMeetCommands
        label="Incident update actions"
        actions={[STATUS_UPDATE_ACTION]}
        target={{ type: TARGET.incident, id: UUID.test(id) ? id : NEW_RECORD }}
        matchTarget={(t) => t !== NEW_RECORD}
        version={version}
        noun="incident"
        capabilities={ctx.caps}
        scope={commandScopeOf(ctx.scope)}
        readQuery={query}
        staffId={ctx.staffId}
        onRefresh={ctx.refresh}
        disabledReason={problem}
      />
    </section>
  );
}

export default function StatusChangelog({ ctx }: { ctx: PartnersCtx }) {
  const query = useMemo(() => readQueryOf(ctx.scope), [ctx.scope]);
  return (
    <div className="flex flex-col gap-4">
      <p role="note" className="rounded-md border border-amber-600/30 bg-amber-50 p-3 font-poppins text-[12px] text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        Everything written here is public: it appears on the Partner Portal status page and changelog. Write no personal data and nothing internal.
      </p>
      <section aria-label="Record a status incident" className="flex flex-col gap-2 rounded-[10px] border border-border bg-card p-4">
        <h3 className="font-poppins text-[13px] font-semibold text-foreground">Record a status incident</h3>
        <p className="font-poppins text-[11px] text-muted-foreground">Opens an incident on the public status page. Status defaults to investigating and the start time to now.</p>
        <CfMeetCommands
          label="Status incident actions"
          actions={[STATUS_RECORD_ACTION]}
          target={{ type: TARGET.incident, id: NEW_RECORD }}
          version={null}
          noun="incident"
          capabilities={ctx.caps}
          scope={commandScopeOf(ctx.scope)}
          readQuery={query}
          staffId={ctx.staffId}
          onRefresh={ctx.refresh}
        />
      </section>
      <UpdateIncident ctx={ctx} />
      <section aria-label="Publish a changelog entry" className="flex flex-col gap-2 rounded-[10px] border border-border bg-card p-4">
        <h3 className="font-poppins text-[13px] font-semibold text-foreground">Publish a changelog entry</h3>
        <p className="font-poppins text-[11px] text-muted-foreground">Entries cannot be edited or removed after publishing.</p>
        <CfMeetCommands
          label="Changelog actions"
          actions={[CHANGELOG_ACTION]}
          target={{ type: TARGET.changelog, id: NEW_RECORD }}
          version={null}
          noun="changelog entry"
          capabilities={ctx.caps}
          scope={commandScopeOf(ctx.scope)}
          readQuery={query}
          staffId={ctx.staffId}
          onRefresh={ctx.refresh}
        />
      </section>
    </div>
  );
}
