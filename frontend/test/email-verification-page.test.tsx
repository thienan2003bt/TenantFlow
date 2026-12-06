import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PageModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse, token } from "./support/responses";

describe("Public email verification screen using the Nest backend", () => {
  let Page: PageModule["default"];
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    const subjectModule: PageModule = await subject<PageModule>("components/auth/email-verification-page.tsx");
    Page = subjectModule.default;
    fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    window.history.replaceState({ keep: true }, "", `/auth/verify-email#token=${token}`);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(Storage.prototype, "setItem");
  });
  function assertNoProofExposure(): void {
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("");
    expect(document.body.innerHTML).not.toContain(token);
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
    expect(console.log).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  }
  it("scrubs the link and waits for an explicit click without any mount-time API calls", () => {
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.getByRole("button", { name: /^verify email$/i })).toBeEnabled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(window.history.state).toEqual({ keep: true });
    assertNoProofExposure();
  });
  it("keeps captured proof usable under React StrictMode's repeated effects", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    render(
      <React.StrictMode>
        <Page apiOrigin={apiOrigin} />
      </React.StrictMode>,
    );
    expect(fetcher).not.toHaveBeenCalled();
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^verify email$/i }));
    expect(await screen.findByRole("heading", { name: /email verified/i })).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      token,
    });
    assertNoProofExposure();
  });
  it("confirms through POST after scrubbing and offers fresh Nest sign-in after success", async () => {
    fetcher.mockImplementationOnce(async (url, options) => {
      assertNoProofExposure();
      expect(url).toBe(`${apiOrigin}/auth/email-verification/confirm`);
      expect(options?.method).toBe("POST");
      return jsonResponse(200, 1001);
    });
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^verify email$/i }));
    expect(await screen.findByRole("heading", { name: /email verified/i })).toBeVisible();
    expect(screen.getByRole("link", { name: /sign in/i })).toHaveAttribute("href", "/auth/login");
    expect(screen.queryByRole("button", { name: /^verify email$/i })).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
    assertNoProofExposure();
  });
  it("prevents duplicate submissions while confirmation is pending", async () => {
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.dblClick(screen.getByRole("button", { name: /^verify email$/i }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish(jsonResponse(200, 1001));
    });
    expect(await screen.findByRole("heading", { name: /email verified/i })).toBeVisible();
  });
  it.each(["", "#token=bad", `#token=${token}&token=${token}`])(
    "shows recovery instead of sending malformed proof %#",
    (hash: string) => {
      window.history.replaceState(null, "", `/auth/verify-email${hash}`);
      render(<Page apiOrigin={apiOrigin} />);
      expect(screen.getByRole("alert")).toHaveTextContent(/invalid|expired|missing/i);
      expect(screen.queryByRole("button", { name: /^verify email$/i })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /request new email/i })).toBeEnabled();
      expect(fetcher).not.toHaveBeenCalled();
      assertNoProofExposure();
    },
  );
  it("treats expired/replayed proof as terminal and offers a new email", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(400, 2001));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^verify email$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid|expired/i);
    expect(screen.queryByRole("button", { name: /^verify email$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /request new email/i })).toBeEnabled();
    assertNoProofExposure();
  });
  it("lets the user explicitly retry a temporary failure without automatic replay", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(503, 3002)).mockResolvedValueOnce(jsonResponse(200, 1001));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^verify email$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/unavailable|try again|temporar/i);
    expect(screen.getByRole("button", { name: /^verify email$/i })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: /^verify email$/i }));
    expect(await screen.findByRole("heading", { name: /email verified/i })).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(2);
    assertNoProofExposure();
  });
  it("honors Retry-After without automatically resubmitting when the countdown ends", async () => {
    vi.useFakeTimers();
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 3 } }, { "Retry-After": "3" }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^verify email$/i }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/wait|too many|retry/i);
    expect(screen.getByRole("button", { name: /^verify email$/i })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByRole("button", { name: /^verify email$/i })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByRole("button", { name: /^verify email$/i })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("requests resend without a recipient and describes acceptance without promising delivery", async () => {
    window.history.replaceState(null, "", "/auth/verify-email");
    fetcher.mockResolvedValueOnce(jsonResponse(202, 1002));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /request new email/i }));
    expect(await screen.findByRole("status")).toHaveTextContent(/request accepted/i);
    expect(screen.getByRole("status")).not.toHaveTextContent(/email sent|delivered/i);
    expect(fetcher.mock.calls[0][0]).toBe(`${apiOrigin}/auth/email-verification/request`);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({});
    assertNoProofExposure();
  });
  it("routes an unauthenticated resend user to the application's own sign-in page", async () => {
    window.history.replaceState(null, "", "/auth/verify-email");
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /request new email/i }));
    expect(await screen.findByRole("link", { name: /sign in/i })).toHaveAttribute("href", "/auth/login");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("shows a safe network error without displaying raw errors or logging proof", async () => {
    fetcher.mockRejectedValueOnce(new Error(`private error with ${token}`));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^verify email$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/connect|network|try again/i);
    expect(screen.getByRole("alert")).not.toHaveTextContent("private");
    assertNoProofExposure();
  });
  it("aborts pending confirmation when the screen unmounts", async () => {
    fetcher.mockImplementationOnce(
      (_url, options) =>
        new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
            once: true,
          });
        }),
    );
    const view: ReturnType<typeof render> = render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^verify email$/i }));
    const signal: AbortSignal | null | undefined = fetcher.mock.calls[0][1]?.signal;
    expect(signal).toBeDefined();
    view.unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => undefined);
  });
  it("blocks confirmation if replacing the exposed URL fails", () => {
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {
      throw new DOMException("history blocked");
    });
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/link|reload|unable/i);
    const button: HTMLElement | null = screen.queryByRole("button", {
      name: /^verify email$/i,
    });
    if (button !== null) {
      expect(button).toBeDisabled();
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
});
