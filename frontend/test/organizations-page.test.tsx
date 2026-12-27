import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import OrganizationsPage from "../components/tenants/organizations-page";
import {
  activeUser,
  apiOrigin,
  deferred,
  jsonResponse,
  pendingUser,
  signedInFetch,
  tenantAccess,
} from "./support/tenants";
import type { TenantAccess } from "../lib/tenants/types";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

describe("Organization list and creation through the production client", () => {
  let fetcher: Mock<typeof fetch>;
  beforeEach(() => {
    fetcher = signedInFetch();
    push.mockReset();
  });
  function empty(): void {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { items: [], nextCursor: null }));
  }
  async function ready(): Promise<ReturnType<typeof userEvent.setup>> {
    empty();
    render(<OrganizationsPage apiOrigin={apiOrigin} />);
    await screen.findByText(/No organizations yet/);
    return userEvent.setup();
  }
  async function create(user: ReturnType<typeof userEvent.setup>, name: string = "Studio"): Promise<void> {
    await user.type(screen.getByRole("textbox", { name: "Organization name" }), name);
    await user.click(screen.getByRole("button", { name: "Create organization" }));
  }
  it("loads identity before the bounded list and shows the first-workspace state", async () => {
    const pending: ReturnType<typeof deferred<Response>> = deferred<Response>();
    fetcher.mockReturnValueOnce(pending.promise);
    render(<OrganizationsPage apiOrigin={apiOrigin} />);
    expect(screen.getByRole("status")).toHaveTextContent(/checking your account/i);
    expect(await screen.findByText("Loading organizations…")).toBeVisible();
    await act(async () => {
      pending.resolve(jsonResponse(200, 1001, { items: [], nextCursor: null }));
    });
    expect(await screen.findByText(/No organizations yet/)).toBeVisible();
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([apiOrigin + "/auth/me", apiOrigin + "/tenants?limit=20"]);
  });
  it("keeps tenant data out of browser storage", async () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    await ready();
    expect(getItem).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });
  it("gives pending accounts verification/account links without tenant requests", async () => {
    fetcher.mockReset().mockResolvedValue(jsonResponse(200, 1001, { user: pendingUser }));
    render(<OrganizationsPage apiOrigin={apiOrigin} />);
    expect(await screen.findByRole("link", { name: "Verify your email" })).toHaveAttribute(
      "href",
      "/auth/verify-email",
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("offers sign-in after missing or expired authentication", async () => {
    fetcher.mockReset().mockResolvedValue(jsonResponse(401, 2003));
    render(<OrganizationsPage apiOrigin={apiOrigin} />);
    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
  it("allows an explicit identity retry after an operational failure", async () => {
    fetcher
      .mockReset()
      .mockResolvedValueOnce(jsonResponse(503, 3002))
      .mockResolvedValueOnce(jsonResponse(200, 1001, { user: activeUser }));
    empty();
    render(<OrganizationsPage apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Check account again" }));
    expect(await screen.findByText(/No organizations yet/)).toBeVisible();
  });
  it("paginates accessible organizations and resets to the first page on refresh", async () => {
    const items: TenantAccess[] = Array.from({ length: 20 }, (_, index) =>
      tenantAccess(index + 1, "Team " + (index + 1)),
    );
    fetcher
      .mockResolvedValueOnce(jsonResponse(200, 1001, { items, nextCursor: items.at(-1)!.tenant.id }))
      .mockResolvedValueOnce(jsonResponse(200, 1001, { items: [tenantAccess(21, "Last Team")], nextCursor: null }))
      .mockResolvedValueOnce(jsonResponse(200, 1001, { items: [], nextCursor: null }));
    render(<OrganizationsPage apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("link", { name: "Open Last Team" })).toHaveAttribute(
      "href",
      "/organizations/" + tenantAccess(21).tenant.id,
    );
    expect(screen.getByRole("link", { name: "Open Team 1" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    expect(fetcher.mock.calls[2][0]).toBe(apiOrigin + "/tenants?limit=20&after=" + items.at(-1)!.tenant.id);
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText(/No organizations yet/)).toBeVisible();
    expect(screen.queryByText("Last Team")).not.toBeInTheDocument();
    expect(fetcher.mock.calls[3][0]).toBe(apiOrigin + "/tenants?limit=20");
  });
  it("escapes names, distinguishes non-owner membership and renders URL switching links", async () => {
    const access: TenantAccess = tenantAccess(1, "<img src=x onerror=alert(1)>");
    access.membership.isOwner = false;
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { items: [access], nextCursor: null }));
    const { container } = render(<OrganizationsPage apiOrigin={apiOrigin} />);
    expect(await screen.findByRole("link", { name: access.tenant.name })).toBeVisible();
    expect(screen.getByText("Member", { exact: true })).toBeVisible();
    expect(container.querySelector("img")).toBeNull();
  });
  it("rejects an empty name locally with accessible field feedback", async () => {
    const user: ReturnType<typeof userEvent.setup> = await ready();
    await user.click(screen.getByRole("button", { name: "Create organization" }));
    expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(/single-line name/);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("creates once, navigates only after 201 and retains a committed receipt", async () => {
    const user: ReturnType<typeof userEvent.setup> = await ready();
    const pending: ReturnType<typeof deferred<Response>> = deferred<Response>();
    fetcher.mockReturnValueOnce(pending.promise);
    await create(user, "  Studio  ");
    expect(screen.getByRole("button", { name: "Creating…" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    expect(push).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(3);
    await act(async () => {
      pending.resolve(jsonResponse(201, 1001, tenantAccess(1, "Studio")));
    });
    expect(push).toHaveBeenCalledExactlyOnceWith("/organizations/" + tenantAccess().tenant.id);
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Create organization" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Open organization" })).toBeVisible();
  });
  it("retains the receipt when navigation throws", async () => {
    const user: ReturnType<typeof userEvent.setup> = await ready();
    push.mockImplementationOnce(() => {
      throw new Error("navigation failed");
    });
    fetcher.mockResolvedValueOnce(jsonResponse(201, 1001, tenantAccess(1, "Studio")));
    await create(user);
    expect(await screen.findByRole("link", { name: "Open organization" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Create organization" })).toBeDisabled();
  });
  it.each([
    [400, 2001, "name or link"],
    [403, 2004, "request was rejected"],
    [429, 2008, "Too many requests"],
  ])("preserves draft for known rejection %s", async (status, code, message) => {
    const user: ReturnType<typeof userEvent.setup> = await ready();
    fetcher.mockResolvedValueOnce(
      jsonResponse(
        Number(status),
        Number(code),
        null,
        code === 2008 ? { meta: { retryAfterSeconds: 60 } } : {},
        code === 2008 ? { "Retry-After": "60" } : {},
      ),
    );
    await create(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(String(message));
    expect(screen.getByRole("textbox")).toHaveValue("Studio");
    expect(screen.queryByText(/Creation may have completed/)).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
  it.each(["network", "malformed", "server", "unavailable"])(
    "requires reconciliation after uncertain %s creation",
    async (mode) => {
      const user: ReturnType<typeof userEvent.setup> = await ready();
      if (mode === "network") {
        fetcher.mockRejectedValueOnce(new Error("lost response"));
      } else if (mode === "malformed") {
        fetcher.mockResolvedValueOnce(jsonResponse(201, 1001, {}));
      } else {
        fetcher.mockResolvedValueOnce(jsonResponse(mode === "server" ? 500 : 503, mode === "server" ? 3001 : 3002));
      }
      await create(user);
      expect(await screen.findByText(/Creation may have completed/)).toBeVisible();
      expect(screen.getByRole("textbox")).toHaveValue("Studio");
      expect(screen.getByRole("button", { name: "Create organization" })).toBeDisabled();
      expect(screen.queryByRole("button", { name: "Create another organization" })).not.toBeInTheDocument();
      empty();
      await user.click(screen.getByRole("button", { name: "Check organizations" }));
      expect(await screen.findByText(/does not prove creation failed/)).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Create another organization" }));
      expect(screen.getByRole("textbox")).toHaveValue("Studio");
      expect(screen.getByRole("button", { name: "Create organization" })).toBeEnabled();
      expect(fetcher).toHaveBeenCalledTimes(4);
      expect(push).not.toHaveBeenCalled();
    },
  );
  it("keeps uncertain creation paused when reconciliation fails", async () => {
    const user: ReturnType<typeof userEvent.setup> = await ready();
    fetcher.mockRejectedValueOnce(new Error("lost"));
    await create(user);
    fetcher.mockResolvedValueOnce(jsonResponse(503, 3002));
    await user.click(screen.getByRole("button", { name: "Check organizations" }));
    expect(screen.queryByRole("button", { name: "Create another organization" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create organization" })).toBeDisabled();
  });
  it("preserves the list after an operational refresh failure", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { items: [tenantAccess()], nextCursor: null }));
    render(<OrganizationsPage apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await screen.findByRole("link", { name: "Open Cedar Studio" });
    fetcher.mockResolvedValueOnce(jsonResponse(503, 3002));
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/temporarily unavailable/);
    expect(screen.getByRole("link", { name: "Open Cedar Studio" })).toBeVisible();
  });
  it.each([
    [401, 2003, "Sign in"],
    [403, 2010, "Verify your email"],
  ])("clears all tenant UI on access loss %s", async (status, code, link) => {
    const user: ReturnType<typeof userEvent.setup> = await ready();
    fetcher.mockResolvedValueOnce(jsonResponse(Number(status), Number(code)));
    await create(user);
    expect(await screen.findByRole("link", { name: String(link) })).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByText(/No organizations yet/)).not.toBeInTheDocument();
  });
  it("aborts a competing list read after creation discovers auth loss", async () => {
    const user: ReturnType<typeof userEvent.setup> = await ready();
    const pending: ReturnType<typeof deferred<Response>> = deferred<Response>();
    fetcher.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(jsonResponse(401, 2003));
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    const signal: AbortSignal = fetcher.mock.calls[2][1]!.signal!;
    await create(user);
    await screen.findByRole("link", { name: "Sign in" });
    expect(signal.aborted).toBe(true);
    await act(async () => {
      pending.resolve(jsonResponse(200, 1001, { items: [tenantAccess()], nextCursor: null }));
    });
    expect(screen.queryByText("Cedar Studio")).not.toBeInTheDocument();
  });
  it("handles Strict Mode request cleanup without being stuck on loading", async () => {
    fetcher
      .mockReset()
      .mockImplementation(async (url) =>
        String(url).endsWith("/auth/me")
          ? jsonResponse(200, 1001, { user: activeUser })
          : jsonResponse(200, 1001, { items: [], nextCursor: null }),
      );
    render(
      <StrictMode>
        <OrganizationsPage apiOrigin={apiOrigin} />
      </StrictMode>,
    );
    expect(await screen.findByText(/No organizations yet/)).toBeVisible();
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled());
  });
  it("keeps list and creation throttle buckets independent", async () => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 60 } }, { "Retry-After": "60" }),
    );
    render(<OrganizationsPage apiOrigin={apiOrigin} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in 60 seconds");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Create organization" })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
