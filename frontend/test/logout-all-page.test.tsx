import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PageModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse, pendingUser } from "./support/responses";

function success(): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
describe("Account sign out everywhere", () => {
  let Page: PageModule["default"];
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    Page = (await subject<PageModule>("components/auth/account-page.tsx")).default;
    fetcher = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse(200, 1001, { user: pendingUser }));
    vi.stubGlobal("fetch", fetcher);
  });
  async function showAccount(): Promise<void> {
    render(<Page apiOrigin={apiOrigin} />);
    await screen.findByText(pendingUser.email);
  }
  async function signOut(): Promise<void> {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^sign out everywhere$/i }));
    });
  }
  it("explains that the current browser is included and clears local identity only on success", async () => {
    await showAccount();
    expect(screen.getByText(/including this browser/i)).toBeVisible();
    fetcher.mockResolvedValueOnce(success());
    await signOut();
    expect(fetcher.mock.calls[1][0]).toBe(apiOrigin + "/auth/logout-all");
    expect(screen.getByRole("status")).toHaveTextContent(/signed out everywhere/i);
    expect(screen.queryByText(pendingUser.email)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^current password$/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^sign in$/i })).toHaveAttribute("href", "/auth/login");
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /check again/i }));
    });
    expect(screen.queryByText(/signed out everywhere/i)).not.toBeInTheDocument();
  });
  it("does not offer the action to an unauthenticated visitor", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
    render(<Page apiOrigin={apiOrigin} />);
    await screen.findByRole("link", { name: /^sign in$/i });
    expect(screen.queryByRole("button", { name: /sign out everywhere/i })).not.toBeInTheDocument();
  });
  it.each([503, 500, 403])("preserves account state after %i", async (status) => {
    await showAccount();
    fetcher.mockResolvedValueOnce(jsonResponse(status, status === 503 ? 3002 : status === 500 ? 3001 : 2004));
    await signOut();
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.getByText(pendingUser.email)).toBeVisible();
    expect(screen.getByRole("button", { name: /sign out everywhere/i })).toBeEnabled();
    expect(screen.queryByText(/signed out everywhere/i)).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("private untrusted server text");
  });
  it("clears a stale caller on 401 without claiming global success", async () => {
    await showAccount();
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
    await signOut();
    expect(screen.queryByText(pendingUser.email)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/sign in/i);
    expect(screen.queryByText(/signed out everywhere/i)).not.toBeInTheDocument();
  });
  it("blocks duplicates, current logout and password changes while the request is in flight", async () => {
    await showAccount();
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const button: HTMLElement = screen.getByRole("button", { name: /sign out everywhere/i });
    try {
      await act(async () => {
        fireEvent.click(button);
        fireEvent.click(button);
      });
      expect(button).toBeDisabled();
      expect(screen.getByRole("button", { name: /^sign out$/i })).toBeDisabled();
      expect(screen.getByLabelText(/^current password$/i)).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: /^sign out$/i }));
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => {
        finish(success());
      });
    }
  });
  it("honors the shared cooldown without automatic resubmission", async () => {
    await showAccount();
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 2 } }, { "Retry-After": "2" }),
    );
    await signOut();
    expect(screen.getByRole("button", { name: /sign out everywhere/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^sign out$/i })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(/2/);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("preserves identity and allows an explicit retry after a network failure", async () => {
    await showAccount();
    fetcher.mockRejectedValueOnce(new TypeError("network unavailable"));
    await signOut();
    expect(screen.getByText(pendingUser.email)).toBeVisible();
    expect(screen.getByRole("button", { name: /sign out everywhere/i })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  describe.each(["sign out everywhere", "change password"])(
    "Check again after %s loses authentication",
    (operation) => {
      async function loseAuthentication(): Promise<void> {
        await showAccount();
        if (operation === "change password") {
          fireEvent.change(screen.getByLabelText(/^current password$/i), { target: { value: "Current-7391!" } });
          fireEvent.change(screen.getByLabelText(/^new password$/i), { target: { value: "Replacement-8426!" } });
          fireEvent.change(screen.getByLabelText(/^repeat new password$/i), { target: { value: "Replacement-8426!" } });
        }
        fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: new RegExp("^" + operation + "$", "i") }));
        });
        expect(screen.getByRole("alert")).toHaveTextContent(/session is missing or expired/i);
        expect(screen.queryByText(pendingUser.email)).not.toBeInTheDocument();
      }
      async function checkAgain(): Promise<void> {
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: /check again/i }));
        });
        expect(fetcher.mock.calls[2][0]).toBe(apiOrigin + "/auth/me");
      }
      it("replaces the stale action error after successful restoration and still displays later action errors", async () => {
        await loseAuthentication();
        fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { user: pendingUser }));
        await checkAgain();
        expect(screen.getByText(pendingUser.email)).toBeVisible();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: /sign out everywhere/i })).toBeEnabled();
        fetcher.mockResolvedValueOnce(jsonResponse(503, 3002));
        await signOut();
        expect(screen.getByRole("alert")).toHaveTextContent(/temporarily unavailable/i);
        expect(screen.getByText(pendingUser.email)).toBeVisible();
      });
      it.each([
        { status: 503, code: 3002, message: /temporarily unavailable/i },
        { status: 500, code: 3001, message: /could not confirm the result/i },
        { status: 0, code: 0, message: /unable to connect/i },
      ])("shows the latest restoration failure instead of the old 401 ($status)", async ({ status, code, message }) => {
        await loseAuthentication();
        if (status === 0) {
          fetcher.mockRejectedValueOnce(new TypeError("private transport detail"));
        } else {
          fetcher.mockResolvedValueOnce(jsonResponse(status, code));
        }
        await checkAgain();
        expect(screen.getByRole("alert")).toHaveTextContent(message);
        expect(screen.getByRole("alert")).not.toHaveTextContent(/session is missing or expired/i);
        expect(screen.queryByText(pendingUser.email)).not.toBeInTheDocument();
        expect(screen.queryByText(/signed out everywhere/i)).not.toBeInTheDocument();
        expect(fetcher).toHaveBeenCalledTimes(3);
      });
    },
  );
  it("aborts pending browser work when the account page unmounts", async () => {
    const page: ReturnType<typeof render> = render(<Page apiOrigin={apiOrigin} />);
    await screen.findByText(pendingUser.email);
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    await signOut();
    const signal: AbortSignal = fetcher.mock.calls[1][1]!.signal!;
    page.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => {
      finish(success());
    });
  });
});
