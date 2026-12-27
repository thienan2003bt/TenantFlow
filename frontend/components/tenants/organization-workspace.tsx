"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { PageProps } from "@/lib/auth/types";
import { createTenantClient } from "@/lib/tenants/tenant-client";
import { useTenantRequest } from "@/lib/tenants/use-tenant-request";
import type { TenantAccess, TenantClient, TenantOutcome } from "@/lib/tenants/types";
import { TenantSession, type AccessFailureHandler } from "./tenant-session";
import { OrganizationShell, TenantFeedback } from "./tenant-ui";

function Workspace({ tenantId, client, deny }: { tenantId: string; client: TenantClient; deny: AccessFailureHandler }) {
  const request: ReturnType<typeof useTenantRequest> = useTenantRequest();
  const { run } = request;
  const [access, setAccess] = useState<TenantAccess | null>(null);
  const receive = useCallback(
    (result: TenantOutcome<TenantAccess> | undefined): void => {
      if (result?.ok) {
        setAccess(result.data);
      } else if (result !== undefined) {
        deny(result);
      }
    },
    [deny],
  );
  const load = useCallback(async (): Promise<void> => {
    const result: TenantOutcome<TenantAccess> | undefined = await run((signal) => client.get(tenantId, signal));
    receive(result);
  }, [client, receive, run, tenantId]);
  useEffect(() => {
    void run((signal) => client.get(tenantId, signal)).then(receive);
  }, [client, receive, run, tenantId]);
  return (
    <section className="organization-panel">
      <Link href="/organizations" prefetch={false}>
        ← Back to organizations
      </Link>
      {request.pending && <p role="status">Loading organization…</p>}
      <TenantFeedback error={request.error} remaining={request.remaining} />
      {access !== null && (
        <div className="workspace-summary">
          <span className="organization-initial" aria-hidden="true">
            {Array.from(access.tenant.name).slice(0, 2).join("").toUpperCase()}
          </span>
          <h2>{access.tenant.name}</h2>
          <p className="muted">You’re viewing this organization through your active membership.</p>
          <dl className="workspace-details">
            <div>
              <dt>Your membership</dt>
              <dd>{access.membership.isOwner ? "Owner" : "Member"}</dd>
            </div>
            <div>
              <dt>Organization status</dt>
              <dd>Active</dd>
            </div>
            <div>
              <dt>Organization ID</dt>
              <dd className="organization-id">{access.tenant.id}</dd>
            </div>
            <div>
              <dt>Joined</dt>
              <dd>
                <time dateTime={access.membership.joinedAt}>
                  {new Date(access.membership.joinedAt).toLocaleDateString("en", {
                    dateStyle: "long",
                    timeZone: "UTC",
                  })}
                </time>
              </dd>
            </div>
          </dl>
        </div>
      )}
      {request.error !== null && request.error.reason !== "not-found" && request.error.reason !== "invalid-input" && (
        <button
          type="button"
          className="secondary"
          disabled={request.disabled}
          onClick={() => {
            void load();
          }}
        >
          Try again
        </button>
      )}
    </section>
  );
}

export default function OrganizationWorkspace({ apiOrigin, tenantId }: PageProps & { tenantId: string }) {
  const client: TenantClient = useMemo(() => createTenantClient(apiOrigin), [apiOrigin]);
  return (
    <OrganizationShell
      title="Organization workspace"
      description="Your organization and your access, checked with TenantFlow."
    >
      <TenantSession key={apiOrigin} apiOrigin={apiOrigin}>
        {(deny) => <Workspace key={tenantId} tenantId={tenantId} client={client} deny={deny} />}
      </TenantSession>
    </OrganizationShell>
  );
}
