"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { TenantFailure } from "@/lib/tenants/types";

export function tenantFailureMessage(error: TenantFailure): string {
  switch (error.reason) {
    case "invalid-input":
      return "Check the organization name or link and try again.";
    case "auth-required":
      return "Sign in to continue. Your session may have ended.";
    case "verification-required":
      return "Verify your email before using organizations.";
    case "forbidden":
      return "This request was rejected. Reload this page before trying again.";
    case "not-found":
      return "Organization unavailable. Return to your organizations to choose another.";
    case "rate-limited":
      return "Too many requests. Wait before trying again.";
    case "unavailable":
      return "Organizations are temporarily unavailable. Please try again later.";
    case "network":
      return "We could not reach TenantFlow. Check your connection and try again.";
    default:
      return "We could not confirm the response. Please try again later.";
  }
}

export function TenantFeedback({ error, remaining = 0 }: { error: TenantFailure | null; remaining?: number }) {
  return error === null ? null : (
    <p role="alert" className="notice notice-error">
      {tenantFailureMessage(error)} {remaining > 0 && `Try again in ${remaining} seconds.`}
    </p>
  );
}

export function OrganizationShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="organization-shell">
      <header className="organization-heading">
        <div>
          <p className="eyebrow">TenantFlow / Workspaces</p>
          <h1>{title}</h1>
          <p className="intro">{description}</p>
        </div>
        <nav aria-label="Organization navigation">
          <Link href="/organizations" prefetch={false}>
            Organizations
          </Link>
          <Link href="/account" prefetch={false}>
            Account
          </Link>
        </nav>
      </header>
      {children}
    </section>
  );
}
