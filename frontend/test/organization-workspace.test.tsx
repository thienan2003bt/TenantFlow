import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import OrganizationWorkspace from "../components/tenants/organization-workspace";
import { apiOrigin, deferred, jsonResponse, signedInFetch, tenantAccess } from "./support/tenants";

describe("Protected organization workspace and URL switching", () => {
  let fetcher: Mock<typeof fetch>;
  const firstId: string = tenantAccess().tenant.id;
  const secondId: string = tenantAccess(2).tenant.id;
  beforeEach(() => {
    fetcher = signedInFetch();
  });
  it("loads the requested deep link and exposes only its caller membership", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess()));
    render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    expect(await screen.findByRole("heading", { name: "Cedar Studio" })).toBeVisible();
    expect(screen.getByText("Owner", { exact: true })).toBeVisible();
    expect(screen.getByText(firstId)).toBeVisible();
    expect(fetcher.mock.calls[1][0]).toBe(apiOrigin + "/tenants/" + firstId);
    expect(fetcher.mock.calls[1][1]).toMatchObject({ method: "GET", credentials: "include", cache: "no-store" });
    expect(screen.getByRole("link", { name: /Back to organizations/ })).toHaveAttribute("href", "/organizations");
    expect(screen.queryByRole("button", { name: /settings|invite|remove/i })).not.toBeInTheDocument();
  });
  it("resolves again after unmount/remount rather than using a persistent tenant cache", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess()));
    const first = render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    await screen.findByRole("heading", { name: "Cedar Studio" });
    first.unmount();
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
    render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    await screen.findByRole("link", { name: "Sign in" });
    expect(screen.queryByRole("heading", { name: "Cedar Studio" })).not.toBeInTheDocument();
  });
  it("clears A immediately during successful A-to-B navigation", async () => {
    const pending: ReturnType<typeof deferred<Response>> = deferred<Response>();
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess())).mockReturnValueOnce(pending.promise);
    const { rerender } = render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    await screen.findByRole("heading", { name: "Cedar Studio" });
    rerender(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={secondId} />);
    expect(screen.queryByRole("heading", { name: "Cedar Studio" })).not.toBeInTheDocument();
    await act(async () => {
      pending.resolve(jsonResponse(200, 1001, tenantAccess(2, "Birch Studio")));
    });
    expect(await screen.findByRole("heading", { name: "Birch Studio" })).toBeVisible();
  });
  it("never leaves A visible under an unavailable B route", async () => {
    fetcher
      .mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess()))
      .mockResolvedValueOnce(jsonResponse(404, 2005));
    const { rerender } = render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    await screen.findByRole("heading", { name: "Cedar Studio" });
    rerender(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={secondId} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Organization unavailable");
    expect(screen.queryByRole("heading", { name: "Cedar Studio" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
  it("aborts A and ignores a late result after B has resolved", async () => {
    const pending: ReturnType<typeof deferred<Response>> = deferred<Response>();
    fetcher
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess(2, "Birch Studio")));
    const { rerender } = render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    await screen.findByText("Loading organization…");
    const signal: AbortSignal = fetcher.mock.calls[1][1]!.signal!;
    rerender(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={secondId} />);
    expect(signal.aborted).toBe(true);
    await screen.findByRole("heading", { name: "Birch Studio" });
    await act(async () => {
      pending.resolve(jsonResponse(200, 1001, tenantAccess()));
    });
    expect(screen.queryByRole("heading", { name: "Cedar Studio" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Birch Studio" })).toBeVisible();
  });
  it("rejects malformed IDs after identity resolution without a tenant request", async () => {
    render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId="../account" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/organization name or link/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("hides malformed detail responses including a different returned tenant ID", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess(2, "Private other tenant")));
    render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not confirm/);
    expect(screen.queryByText("Private other tenant")).not.toBeInTheDocument();
  });
  it.each([
    [401, 2003, "Sign in"],
    [403, 2010, "Verify your email"],
  ])("handles fresh authorization denial %s", async (status, code, name) => {
    fetcher.mockResolvedValueOnce(jsonResponse(Number(status), Number(code)));
    render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    expect(await screen.findByRole("link", { name: String(name) })).toBeVisible();
    expect(screen.queryByText(firstId)).not.toBeInTheDocument();
  });
  it("keeps CSRF rejection distinct from email verification and exposes no server text", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(403, 2004));
    render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/request was rejected/);
    expect(screen.queryByRole("link", { name: "Verify your email" })).not.toBeInTheDocument();
    expect(screen.queryByText(/private untrusted server text/)).not.toBeInTheDocument();
  });
  it("retries a failed read only on request and targets the current ID", async () => {
    fetcher
      .mockResolvedValueOnce(jsonResponse(503, 3002))
      .mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess()));
    render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Cedar Studio" })).toBeVisible();
    expect(fetcher.mock.calls.slice(1).map(([url]) => url)).toEqual([
      apiOrigin + "/tenants/" + firstId,
      apiOrigin + "/tenants/" + firstId,
    ]);
  });
  it("preserves URL-based selection and renders names as escaped text", async () => {
    const name: string = "<script>alert(1)</script>";
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, tenantAccess(1, name)));
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { container } = render(<OrganizationWorkspace apiOrigin={apiOrigin} tenantId={firstId} />);
    expect(await screen.findByRole("heading", { name })).toBeVisible();
    expect(container.querySelector("script")).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
  });
});
