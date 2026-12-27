import * as React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PageModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse, pendingUser } from "./support/responses";

describe("Account view restores only server-verified Nest identity", () => {
  let Page: PageModule["default"];
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    const subjectModule: PageModule = await subject("components/auth/account-page.tsx");
    Page = subjectModule.default;
    fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    vi.spyOn(Storage.prototype, "getItem");
    vi.spyOn(Storage.prototype, "setItem");
  });
  it("reads the persisted session through GET me instead of browser storage", async () => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, { user: { ...pendingUser, status: "active", emailVerified: true } }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    expect(await screen.findByText(pendingUser.email)).toBeVisible();
    expect(screen.getByRole("link", { name: "Your organizations" })).toHaveAttribute("href", "/organizations");
    expect(fetcher.mock.calls[0][0]).toBe(`${apiOrigin}/auth/me`);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "GET", credentials: "include" });
    expect(Storage.prototype.getItem).not.toHaveBeenCalled();
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
  });
  it("offers sign-in after expiry, revocation or missing credentials", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
    render(<Page apiOrigin={apiOrigin} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/sign in to continue/i);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/verification email/i);
    expect(screen.getByRole("link", { name: /^sign in$/i })).toHaveAttribute("href", "/auth/login");
    expect(screen.queryByText(pendingUser.email)).not.toBeInTheDocument();
  });
  it("gives pending accounts a verification path", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { user: pendingUser }));
    render(<Page apiOrigin={apiOrigin} />);
    expect(await screen.findByRole("link", { name: /verify your email/i })).toHaveAttribute(
      "href",
      "/auth/verify-email",
    );
  });
  it("keeps the current identity after operational logout failure", async () => {
    fetcher
      .mockResolvedValueOnce(jsonResponse(200, 1001, { user: pendingUser }))
      .mockResolvedValueOnce(jsonResponse(503, 3002));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^sign out$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/unavailable/i);
    expect(screen.getByText(pendingUser.email)).toBeVisible();
    expect(screen.getByRole("button", { name: /^sign out$/i })).toBeEnabled();
  });
  it("clears the displayed identity only after logout succeeds", async () => {
    fetcher
      .mockResolvedValueOnce(jsonResponse(200, 1001, { user: pendingUser }))
      .mockResolvedValueOnce(new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^sign out$/i }));
    expect(await screen.findByRole("link", { name: /^sign in$/i })).toBeVisible();
    expect(screen.queryByText(pendingUser.email)).not.toBeInTheDocument();
  });
});
