import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PageModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse, pendingUser } from "./support/responses";

describe("Application-owned Nest sign-in screen", () => {
  let Page: PageModule["default"];
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    const subjectModule: PageModule = await subject<PageModule>("components/auth/login-page.tsx");
    Page = subjectModule.default;
    fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    vi.spyOn(Storage.prototype, "setItem");
    window.history.replaceState(null, "", "/auth/login?next=https://evil.example");
  });
  async function fill(): Promise<ReturnType<typeof userEvent.setup>> {
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.type(screen.getByLabelText(/^email$/i), "caller@example.com");
    await user.type(screen.getByLabelText(/^password$/i), "  Allowed-Reg-7391!  ");
    return user;
  }
  it("offers labelled password inputs without network activity on mount", () => {
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.getByLabelText(/^email$/i)).toHaveAttribute("type", "email");
    expect(screen.getByLabelText(/^password$/i)).toHaveAttribute("type", "password");
    expect(screen.getByLabelText(/^password$/i)).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByRole("link", { name: /register|create account/i })).toHaveAttribute("href", "/auth/register");
    expect(screen.getByRole("link", { name: /forgot password/i })).toHaveAttribute("href", "/auth/forgot-password");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("logs a pending user into Nest and directs verification without storing credentials", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { user: pendingUser }));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = await fill();
    await user.click(screen.getByRole("button", { name: /^sign in$/i }));
    expect(await screen.findByRole("link", { name: /verify.*email/i })).toHaveAttribute("href", "/auth/verify-email");
    expect(fetcher.mock.calls[0][0]).toBe(`${apiOrigin}/auth/login`);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      email: "caller@example.com",
      password: "  Allowed-Reg-7391!  ",
    });
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
    expect(document.body.innerHTML).not.toContain("Allowed-Reg-7391!");
    expect(document.body.innerHTML).not.toContain("evil.example");
  });
  it("shows active sign-in and allows logout through Nest's empty 204 response", async () => {
    fetcher
      .mockResolvedValueOnce(
        jsonResponse(200, 1001, {
          user: { ...pendingUser, status: "active", emailVerified: true },
        }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 204,
          headers: { "Cache-Control": "no-store" },
        }),
      );
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = await fill();
    await user.click(screen.getByRole("button", { name: /^sign in$/i }));
    expect(await screen.findByRole("status")).toHaveTextContent(/signed in/i);
    await user.click(screen.getByRole("button", { name: /^sign out$/i }));
    expect(await screen.findByRole("status")).toHaveTextContent(/signed out/i);
    expect(fetcher.mock.calls[1][0]).toBe(`${apiOrigin}/auth/logout`);
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
  });
  it.each([
    [401, 2002, /email or password|credentials/i],
    [503, 3002, /unavailable|try again|temporar/i],
  ])("shows safe sign-in feedback for HTTP %i/code %i", async (status, code, message) => {
    fetcher.mockResolvedValueOnce(jsonResponse(Number(status), Number(code)));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = await fill();
    await user.click(screen.getByRole("button", { name: /^sign in$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message as RegExp);
    expect(screen.getByLabelText(/^password$/i)).toHaveValue("");
    expect(document.body.textContent).not.toContain("private untrusted");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("honors login throttling without automatic retries", async () => {
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 2 } }, { "Retry-After": "2" }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    await fill();
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/wait|too many|retry/i);
    expect(screen.getByRole("button", { name: /^sign in$/i })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByRole("button", { name: /^sign in$/i })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("preserves signed-in UI when logout fails operationally", async () => {
    fetcher
      .mockResolvedValueOnce(
        jsonResponse(200, 1001, {
          user: { ...pendingUser, status: "active", emailVerified: true },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(503, 3002));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = await fill();
    await user.click(screen.getByRole("button", { name: /^sign in$/i }));
    await user.click(await screen.findByRole("button", { name: /^sign out$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/unavailable|try again|temporar/i);
    expect(screen.getByRole("button", { name: /^sign out$/i })).toBeEnabled();
    expect(screen.queryByText(/signed out/i)).not.toBeInTheDocument();
  });

  it("does not submit empty credentials", async () => {
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^sign in$/i }));
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("prevents duplicate login submissions while the request is pending", async () => {
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = await fill();
    await user.dblClick(screen.getByRole("button", { name: /^sign in$/i }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish(jsonResponse(200, 1001, { user: pendingUser }));
    });
    expect(await screen.findByRole("link", { name: /verify.*email/i })).toBeVisible();
  });
});
