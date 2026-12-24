import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PageModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse, pendingUser } from "./support/responses";

const currentPassword: string = "  Current-7391!  ";
const newPassword: string = "  Replacement-8426!😀  ";

describe("Account password change", () => {
  let Page: PageModule["default"];
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    Page = (await subject<PageModule>("components/auth/account-page.tsx")).default;
    fetcher = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse(200, 1001, { user: pendingUser }));
    vi.stubGlobal("fetch", fetcher);
    vi.spyOn(Storage.prototype, "getItem");
    vi.spyOn(Storage.prototype, "setItem");
  });
  async function showAccount(): Promise<void> {
    render(<Page apiOrigin={apiOrigin} />);
    await screen.findByText(pendingUser.email);
  }
  function fill(
    current: string = currentPassword,
    replacement: string = newPassword,
    repeated: string = replacement,
  ): void {
    fireEvent.change(screen.getByLabelText(/^current password$/i), { target: { value: current } });
    fireEvent.change(screen.getByLabelText(/^new password$/i), { target: { value: replacement } });
    fireEvent.change(screen.getByLabelText(/^repeat new password$/i), { target: { value: repeated } });
  }
  function form(): HTMLFormElement {
    return screen.getByRole("button", { name: /^change password$|please wait/i }).closest("form")!;
  }
  async function submit(): Promise<void> {
    await act(async () => {
      fireEvent.submit(form());
    });
  }
  it("shows the form only after session restoration and preserves pending verification navigation", async () => {
    await showAccount();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: /verify your email/i })).toBeVisible();
    expect(screen.getByLabelText(/^current password$/i)).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByLabelText(/^new password$/i)).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText(/^repeat new password$/i)).toHaveAttribute("type", "password");
    expect(Storage.prototype.getItem).not.toHaveBeenCalled();
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
  });
  it("does not offer a change form to an unauthenticated visitor", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
    render(<Page apiOrigin={apiOrigin} />);
    expect(await screen.findByRole("link", { name: /^sign in$/i })).toBeVisible();
    expect(screen.queryByLabelText(/^current password$/i)).not.toBeInTheDocument();
  });
  it.each([
    { current: "short", replacement: newPassword },
    { current: currentPassword, replacement: "short" },
    { current: currentPassword, replacement: "Aa1!" + "😀".repeat(125) },
    { current: "Current-7391!\ud800", replacement: newPassword },
    { current: currentPassword, replacement: "Replacement-8426!\ud800" },
  ])("rejects invalid code-point bounds before POST %#", async ({ current, replacement }) => {
    await showAccount();
    fill(current, replacement);
    await submit();
    expect(screen.getByRole("alert")).toHaveTextContent(/8-128 valid characters/i);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects mismatched confirmation and clears local validation on edit", async () => {
    await showAccount();
    fill(currentPassword, newPassword, "Different-9137!");
    await submit();
    expect(screen.getByRole("alert")).toHaveTextContent(/do not match/i);
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText(/^repeat new password$/i), { target: { value: newPassword } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("rejects reuse of the current password before POST", async () => {
    await showAccount();
    fill(currentPassword, currentPassword);
    await submit();
    expect(screen.getByRole("alert")).toHaveTextContent(/different new password/i);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("submits exact fields once and clears account and password state on committed success", async () => {
    await showAccount();
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    fill();
    await submit();
    expect(fetcher.mock.calls[1][0]).toBe(apiOrigin + "/auth/password/change");
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({ currentPassword, newPassword });
    expect(screen.getByRole("status")).toHaveTextContent(/previous sessions have ended/i);
    expect(screen.queryByText(pendingUser.email)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^current password$/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^sign in$/i })).toHaveAttribute("href", "/auth/login");
    expect(document.body.innerHTML).not.toContain(currentPassword);
    expect(document.body.innerHTML).not.toContain(newPassword);
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /check again/i }));
    });
    expect(screen.queryByText(/previous sessions have ended/i)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/sign in/i);
  });
  it("accepts 128 code points containing astral characters without UTF-16 truncation", async () => {
    await showAccount();
    const replacement: string = "Aa1!" + "😀".repeat(124);
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    expect(screen.getByLabelText(/^new password$/i)).toHaveAttribute("maxlength", "256");
    fill(currentPassword, replacement);
    await submit();
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body)).newPassword).toBe(replacement);
    expect(screen.getByRole("status")).toHaveTextContent(/password changed/i);
  });
  it.each([
    [400, 2001, /check your current password/i],
    [403, 2004, /blocked|allowed|trusted|origin/i],
    [503, 3002, /unavailable/i],
    [500, 3001, /unexpected|try again/i],
  ] as const)("preserves caller state and clears password fields after %i", async (status, code, message) => {
    await showAccount();
    fetcher.mockResolvedValueOnce(jsonResponse(status, code));
    fill();
    await submit();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByText(pendingUser.email)).toBeVisible();
    for (const label of [/^current password$/i, /^new password$/i, /^repeat new password$/i]) {
      expect(screen.getByLabelText(label)).toHaveValue("");
    }
    expect(screen.getByRole("button", { name: /^change password$/i })).toBeEnabled();
    expect(document.body.innerHTML).not.toContain("private untrusted server text");
  });
  it("clears stale caller state after authentication is lost", async () => {
    await showAccount();
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
    fill();
    await submit();
    expect(screen.getByRole("alert")).toHaveTextContent(/sign in/i);
    expect(screen.queryByText(pendingUser.email)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^change password$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^sign in$/i })).toBeVisible();
  });
  it("suppresses duplicate change and concurrent logout until completion", async () => {
    await showAccount();
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    fill();
    const element: HTMLFormElement = form();
    try {
      await act(async () => {
        fireEvent.submit(element);
        fireEvent.submit(element);
      });
      expect(screen.getByRole("button", { name: /please wait/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: /^sign out$/i })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: /^sign out$/i }));
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(screen.getByLabelText(/^current password$/i)).toHaveValue("");
    } finally {
      await act(async () => {
        finish(jsonResponse(200, 1001));
      });
    }
    expect(screen.getByRole("status")).toHaveTextContent(/password changed/i);
  });
  it("honors Retry-After without an automatic resubmission", async () => {
    await showAccount();
    vi.useFakeTimers();
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 2 } }, { "Retry-After": "2" }),
    );
    fill();
    await submit();
    expect(screen.getByRole("button", { name: /^change password$/i })).toBeDisabled();
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole("button", { name: /^change password$/i })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("explains ambiguous password-change failure without automatically retrying", async () => {
    await showAccount();
    fetcher.mockRejectedValueOnce(new Error("private password details"));
    fill();
    await submit();
    expect(screen.getByText(/if your submission completed/i)).toBeVisible();
    expect(screen.getByText(pendingUser.email)).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("does not show password-change recovery advice for a failed sign-out", async () => {
    await showAccount();
    fetcher.mockRejectedValueOnce(new Error("private logout details"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^sign out$/i }));
    });
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByText(/if your submission completed/i)).not.toBeInTheDocument();
    expect(screen.getByText(pendingUser.email)).toBeVisible();
  });
  it("aborts pending password work on unmount without retaining form values", async () => {
    render(<Page apiOrigin={apiOrigin} />);
    await screen.findByText(pendingUser.email);
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    fill();
    await submit();
    const signal: AbortSignal = fetcher.mock.calls[1][1]?.signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    const { cleanup } = await import("@testing-library/react");
    cleanup();
    expect(signal.aborted).toBe(true);
    await act(async () => {
      finish(jsonResponse(200, 1001));
    });
    expect(document.body.innerHTML).not.toContain(currentPassword);
  });
});
