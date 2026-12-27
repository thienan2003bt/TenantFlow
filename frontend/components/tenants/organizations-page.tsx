"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { PageProps } from "@/lib/auth/types";
import { createTenantClient } from "@/lib/tenants/tenant-client";
import { useTenantRequest } from "@/lib/tenants/use-tenant-request";
import type { TenantAccess, TenantClient, TenantOutcome, TenantPage } from "@/lib/tenants/types";
import { TenantSession, type AccessFailureHandler } from "./tenant-session";
import { OrganizationShell, TenantFeedback } from "./tenant-ui";
import { CreateOrganizationForm } from "./create-organization-form";

function OrganizationList({ client, deny }: { client: TenantClient; deny: AccessFailureHandler }) {
  const request: ReturnType<typeof useTenantRequest> = useTenantRequest();
  const { run } = request;
  const [items, setItems] = useState<TenantAccess[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<boolean>(false);
  const receive = useCallback(
    (result: TenantOutcome<TenantPage> | undefined, after?: string): boolean => {
      if (result === undefined) {
        return false;
      }
      if (!result.ok) {
        deny(result);
        return false;
      }
      setItems((previous) => {
        const merged: TenantAccess[] = after === undefined ? result.data.items : [...previous, ...result.data.items];
        return Array.from(new Map(merged.map((item) => [item.tenant.id, item])).values());
      });
      setNextCursor(result.data.nextCursor);
      setLoaded(true);
      return true;
    },
    [deny],
  );
  const load = useCallback(
    async (after?: string): Promise<boolean> => {
      const result: TenantOutcome<TenantPage> | undefined = await run((signal) => client.list({ after }, signal));
      return receive(result, after);
    },
    [client, receive, run],
  );
  useEffect(() => {
    void run((signal) => client.list({}, signal)).then((result) => receive(result));
  }, [client, receive, run]);
  const refresh = useCallback((): Promise<boolean> => load(), [load]);

  return (
    <div className="organizations-layout">
      <section className="organization-panel" aria-labelledby="organization-list-title" aria-busy={request.pending}>
        <div className="organization-list-heading">
          <div>
            <h2 id="organization-list-title">Your organizations</h2>
            <p className="muted">Choose a workspace to continue.</p>
          </div>
          <button
            type="button"
            className="secondary"
            disabled={request.disabled}
            onClick={() => {
              void refresh();
            }}
          >
            Refresh
          </button>
        </div>
        <TenantFeedback error={request.error} remaining={request.remaining} />
        {request.pending && <p role="status">Loading organizations…</p>}
        {loaded && items.length === 0 && (
          <div className="organization-empty">
            <span className="organization-initial" aria-hidden="true">
              TF
            </span>
            <h3>Your first workspace starts here</h3>
            <p>No organizations yet. Create one to get started.</p>
          </div>
        )}
        {items.length > 0 && (
          <ul className="organization-list">
            {items.map(({ tenant, membership }) => (
              <li key={tenant.id} className="organization-item">
                <span className="organization-initial" aria-hidden="true">
                  {Array.from(tenant.name).slice(0, 2).join("").toUpperCase()}
                </span>
                <div className="organization-item-body">
                  <h3>
                    <Link href={"/organizations/" + tenant.id} prefetch={false}>
                      {tenant.name}
                    </Link>
                  </h3>
                  <p>
                    <span className="badge">{membership.isOwner ? "Owner" : "Member"}</span>{" "}
                    <span className="muted">Active</span>
                  </p>
                  <p className="field-hint">
                    Created{" "}
                    <time dateTime={tenant.createdAt}>
                      {new Date(tenant.createdAt).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" })}
                    </time>{" "}
                    · <span title={tenant.id}>{tenant.id.slice(0, 8)}</span>
                  </p>
                </div>
                <Link
                  className="button secondary"
                  href={"/organizations/" + tenant.id}
                  prefetch={false}
                  aria-label={`Open ${tenant.name}`}
                >
                  Open <span aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {nextCursor !== null && (
          <button
            type="button"
            className="secondary"
            disabled={request.disabled}
            onClick={() => {
              void load(nextCursor);
            }}
          >
            Load more
          </button>
        )}
      </section>
      <CreateOrganizationForm client={client} deny={deny} checkOrganizations={refresh} />
    </div>
  );
}

export default function OrganizationsPage({ apiOrigin }: PageProps) {
  const client: TenantClient = useMemo(() => createTenantClient(apiOrigin), [apiOrigin]);
  return (
    <OrganizationShell
      title="A place for every team"
      description="Create an organization, or pick up where you left off."
    >
      <TenantSession key={apiOrigin} apiOrigin={apiOrigin}>
        {(deny) => <OrganizationList client={client} deny={deny} />}
      </TenantSession>
    </OrganizationShell>
  );
}
