"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { normalizeTenantName } from "@/lib/tenants/tenant-input";
import { useTenantRequest } from "@/lib/tenants/use-tenant-request";
import type { TenantAccess, TenantClient, TenantOutcome } from "@/lib/tenants/types";
import type { AccessFailureHandler } from "./tenant-session";
import { TenantFeedback } from "./tenant-ui";

export function CreateOrganizationForm({
  client,
  deny,
  checkOrganizations,
}: {
  client: TenantClient;
  deny: AccessFailureHandler;
  checkOrganizations: () => Promise<boolean>;
}) {
  const router: ReturnType<typeof useRouter> = useRouter();
  const id: string = useId();
  const request: ReturnType<typeof useTenantRequest> = useTenantRequest();
  const [name, setName] = useState<string>("");
  const [invalid, setInvalid] = useState<boolean>(false);
  const [uncertain, setUncertain] = useState<boolean>(false);
  const [checked, setChecked] = useState<boolean>(false);
  const [checking, setChecking] = useState<boolean>(false);
  const [receipt, setReceipt] = useState<TenantAccess | null>(null);
  const blocked: boolean = request.disabled || uncertain || receipt !== null;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (blocked) {
      return;
    }
    if (normalizeTenantName(name) === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    const result: TenantOutcome<TenantAccess> | undefined = await request.run((signal) => client.create(name, signal));
    if (result === undefined) {
      return;
    }
    if (result.ok) {
      setReceipt(result.data);
      setName("");
      try {
        router.push("/organizations/" + result.data.tenant.id);
      } catch {
        // The receipt below remains usable when navigation cannot complete.
      }
    } else {
      deny(result);
      if (result.reason === "network" || result.reason === "unexpected" || result.reason === "unavailable") {
        setUncertain(true);
        setChecked(false);
      }
    }
  }

  return (
    <aside className="organization-panel organization-create" aria-labelledby={`${id}-title`}>
      <p className="eyebrow">Make room for your work</p>
      <h2 id={`${id}-title`}>Create an organization</h2>
      <p className="muted">You’ll become its owner and first member.</p>
      <form className="auth-form" noValidate onSubmit={submit} aria-busy={request.pending}>
        <div className="field">
          <label htmlFor={`${id}-name`}>Organization name</label>
          <input
            id={`${id}-name`}
            name="name"
            autoComplete="off"
            value={name}
            disabled={blocked}
            aria-invalid={invalid}
            aria-describedby={`${id}-hint${invalid ? ` ${id}-error` : ""}`}
            onChange={(event) => {
              setName(event.target.value);
              setInvalid(false);
            }}
          />
          <p id={`${id}-hint`} className="field-hint">
            1–100 characters. Names can be shared by different organizations.
          </p>
        </div>
        {invalid && (
          <p id={`${id}-error`} role="alert" className="notice notice-error">
            Enter a single-line name with 1–100 characters and no control characters.
          </p>
        )}
        {!uncertain && <TenantFeedback error={request.error} remaining={request.remaining} />}
        <button type="submit" disabled={blocked}>
          {request.pending ? "Creating…" : "Create organization"}
        </button>
      </form>
      {receipt !== null && (
        <p role="status" className="notice notice-success">
          Created {receipt.tenant.name}.{" "}
          <Link href={"/organizations/" + receipt.tenant.id} prefetch={false}>
            Open organization
          </Link>
        </p>
      )}
      {uncertain && (
        <div className="notice">
          <p role="alert">
            Creation may have completed. Check your organizations before starting another attempt. Your draft is kept
            here.
          </p>
          <button
            type="button"
            className="secondary"
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              try {
                setChecked(await checkOrganizations());
              } finally {
                setChecking(false);
              }
            }}
          >
            {checking ? "Checking organizations…" : "Check organizations"}
          </button>
          {checked && (
            <>
              <p>
                Review the refreshed list and load more if needed. Duplicate names are allowed; a missing name on this
                page does not prove creation failed.
              </p>
              <button
                type="button"
                className="secondary"
                disabled={request.disabled || checking}
                onClick={() => {
                  setUncertain(false);
                  setChecked(false);
                }}
              >
                Create another organization
              </button>
            </>
          )}
          {request.remaining > 0 && <p role="status">Try again in {request.remaining} seconds.</p>}
        </div>
      )}
    </aside>
  );
}
