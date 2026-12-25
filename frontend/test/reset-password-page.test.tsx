import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PageModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse, token } from "./support/responses";

describe("Reset-password screen", () => {
  let Page: PageModule["default"];
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    Page = (await subject<PageModule>("components/auth/reset-password-page.tsx")).default;
    fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    window.history.replaceState({ keep: true }, "", "/auth/reset-password?tracking=ignored#token=" + token);
    vi.spyOn(Storage.prototype, "setItem");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  function form(): HTMLFormElement {
    return screen.getByRole("button", { name: /reset password|resetting/i }).closest("form")!;
  }
  function fill(password: string = "Allowed-7391!", confirmation: string = password): void {
    fireEvent.change(screen.getByLabelText(/^new password$/i), { target: { value: password } });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), { target: { value: confirmation } });
  }
  function noProofExposure(): void {
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("");
    expect(document.body.innerHTML).not.toContain(token);
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
    expect(console.log).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  }
  it("scrubs proof before any request and offers two independent new-password inputs", () => {
    render(<Page apiOrigin={apiOrigin} />);
    expect(window.history.state).toEqual({ keep: true });
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^new password$/i)).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText(/^confirm new password$/i)).toHaveAttribute("type", "password");
    fill("Allowed-7391!", "Different-7391!");
    expect(screen.getByLabelText(/^confirm new password$/i)).toHaveValue("Different-7391!");
    noProofExposure();
  });
  it("keeps proof through StrictMode, submits exact JSON once and clears secrets after success", async () => {
    const password: string = "  Exact-7391!\u{1f600}  ";
    fetcher.mockImplementationOnce(async (url, options) => {
      noProofExposure();
      expect(url).toBe(apiOrigin + "/auth/password-reset/confirm");
      expect(JSON.parse(String(options?.body))).toEqual({ token, password });
      return jsonResponse(200, 1001);
    });
    render(
      <React.StrictMode>
        <Page apiOrigin={apiOrigin} />
      </React.StrictMode>,
    );
    expect(fetcher).not.toHaveBeenCalled();
    fill(password);
    await userEvent.setup().click(screen.getByRole("button", { name: /^reset password$/i }));
    expect(await screen.findByRole("heading", { name: /^password reset$/i })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(/previous sessions have ended/i);
    expect(screen.getByRole("link", { name: /^sign in$/i })).toHaveAttribute("href", "/auth/login");
    expect(screen.queryByLabelText(/^new password$/i)).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(document.body.innerHTML).not.toContain(password);
    noProofExposure();
  });
  it.each(["", "#token=bad", "#token=" + token + "&token=" + token])(
    "offers recovery for missing/malformed proof %#",
    (hash: string) => {
      window.history.replaceState(null, "", "/auth/reset-password" + hash);
      render(<Page apiOrigin={apiOrigin} />);
      expect(screen.getByRole("alert")).toHaveTextContent(/missing|malformed/i);
      expect(screen.queryByLabelText(/^new password$/i)).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: /request a new reset link/i })).toHaveAttribute(
        "href",
        "/auth/forgot-password",
      );
      expect(fetcher).not.toHaveBeenCalled();
      noProofExposure();
    },
  );
  it("blocks requests when history scrubbing fails", () => {
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {
      throw new DOMException("history blocked");
    });
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/unable to prepare/i);
    expect(screen.queryByLabelText(/^new password$/i)).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(["short", "a".repeat(129), "Allowed-7391!\ud800"])(
    "stops invalid password input before fetching %#",
    async (password: string) => {
      render(<Page apiOrigin={apiOrigin} />);
      fill(password);
      await act(async () => {
        fireEvent.submit(form());
      });
      expect(screen.getByRole("alert")).toHaveTextContent(/8-128 valid characters/i);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  it("stops mismatched passwords and clears the local error when editing", async () => {
    render(<Page apiOrigin={apiOrigin} />);
    fill("Allowed-7391!", "Different-7391!");
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/do not match/i);
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^new password$/i), { target: { value: "Different-7391!" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("preserves proof after ambiguous 400/2001 so a corrected password can succeed", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(400, 2001)).mockResolvedValueOnce(jsonResponse(200, 1001));
    render(<Page apiOrigin={apiOrigin} />);
    fill();
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(/password.*link/i);
    expect(screen.getByLabelText(/^new password$/i)).toHaveValue("");
    expect(screen.getByLabelText(/^confirm new password$/i)).toHaveValue("");
    fill("Corrected-7391!");
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("heading", { name: /^password reset$/i })).toBeVisible();
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({ token, password: "Corrected-7391!" });
    noProofExposure();
  });
  it.each(["network", "overload"] as const)(
    "shows one safe error, retains proof and permits explicit retry after %s",
    async (kind) => {
      if (kind === "network") {
        fetcher.mockRejectedValueOnce(new Error("private " + token));
      } else {
        fetcher.mockResolvedValueOnce(jsonResponse(503, 3002));
      }
      fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
      render(<Page apiOrigin={apiOrigin} />);
      fill();
      await act(async () => {
        fireEvent.submit(form());
      });
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(document.body.textContent).not.toContain("private " + token);
      expect(document.body.textContent).not.toContain("private untrusted server text");
      noProofExposure();
      expect(fetcher).toHaveBeenCalledOnce();
      if (kind === "network") {
        expect(screen.getByText(/previous submission completed/i)).toBeVisible();
      }
      fill();
      await act(async () => {
        fireEvent.submit(form());
      });
      expect(screen.getByRole("heading", { name: /^password reset$/i })).toBeVisible();
      noProofExposure();
    },
  );
  it("honors Retry-After without automatically replaying a password change", async () => {
    vi.useFakeTimers();
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 3 } }, { "Retry-After": "3" }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    fill();
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("button", { name: /^reset password$/i })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByRole("button", { name: /^reset password$/i })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledOnce();
    noProofExposure();
  });
  it("blocks duplicate submissions, aborts on unmount and cannot recover proof on remount", async () => {
    fetcher.mockImplementationOnce(
      (_url, options) =>
        new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
            once: true,
          });
        }),
    );
    const view: ReturnType<typeof render> = render(<Page apiOrigin={apiOrigin} />);
    fill();
    fireEvent.submit(form());
    fireEvent.submit(form());
    expect(fetcher).toHaveBeenCalledOnce();
    expect(screen.getByLabelText(/^new password$/i)).toBeDisabled();
    const signal: AbortSignal | null | undefined = fetcher.mock.calls[0][1]?.signal;
    view.unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => undefined);
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.queryByLabelText(/^new password$/i)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/missing|malformed/i);
    noProofExposure();
  });

  function openFragment(fragment: string): void {
    window.history.replaceState({ keep: true }, "", "/auth/reset-password" + fragment);
    fireEvent(window, new HashChangeEvent("hashchange"));
  }

  it("captures a replacement link in the mounted page, scrubs it and discards old passwords", async () => {
    const replacementToken: string = "A".repeat(43);
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    render(
      <React.StrictMode>
        <Page apiOrigin={apiOrigin} />
      </React.StrictMode>,
    );
    fill("Original-7391!");
    openFragment("#token=" + replacementToken);
    noProofExposure();
    expect(document.body.innerHTML).not.toContain(replacementToken);
    expect(screen.getByLabelText(/^new password$/i)).toHaveValue("");
    expect(screen.getByLabelText(/^confirm new password$/i)).toHaveValue("");
    expect(fetcher).not.toHaveBeenCalled();
    fill("Replacement-7391!");
    await userEvent.setup().click(screen.getByRole("button", { name: /^reset password$/i }));
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      token: replacementToken,
      password: "Replacement-7391!",
    });
    expect(screen.getByRole("heading", { name: /^password reset$/i })).toBeVisible();
  });

  it("recovers from an initially missing link when a fragment arrives without remounting", () => {
    window.history.replaceState(null, "", "/auth/reset-password");
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/missing|malformed/i);
    openFragment("#token=" + token);
    expect(screen.getByLabelText(/^new password$/i)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
    noProofExposure();
  });

  it("reopens a fresh form after completion when another reset link arrives", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    render(<Page apiOrigin={apiOrigin} />);
    fill();
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("heading", { name: /^password reset$/i })).toBeVisible();
    openFragment("#token=" + "A".repeat(43));
    expect(screen.getByLabelText(/^new password$/i)).toHaveValue("");
    expect(screen.queryByRole("heading", { name: /^password reset$/i })).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledOnce();
    noProofExposure();
  });

  it("aborts the old request and ignores a late success when a new link replaces it", async () => {
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    render(<Page apiOrigin={apiOrigin} />);
    fill();
    fireEvent.submit(form());
    const signal: AbortSignal | null | undefined = fetcher.mock.calls[0][1]?.signal;
    const replacementToken: string = "A".repeat(43);
    openFragment("#token=" + replacementToken);
    expect(signal?.aborted).toBe(true);
    expect(screen.getByLabelText(/^new password$/i)).toBeEnabled();
    await act(async () => {
      finish(jsonResponse(200, 1001));
    });
    expect(screen.queryByRole("heading", { name: /^password reset$/i })).not.toBeInTheDocument();
    fill("Replacement-7391!");
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
      token: replacementToken,
      password: "Replacement-7391!",
    });
    expect(screen.getByRole("heading", { name: /^password reset$/i })).toBeVisible();
    noProofExposure();
  });

  it("discards old proof if a newly opened fragment is malformed", () => {
    render(<Page apiOrigin={apiOrigin} />);
    openFragment("#token=bad");
    expect(screen.getByRole("alert")).toHaveTextContent(/missing|malformed/i);
    expect(screen.queryByLabelText(/^new password$/i)).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
    noProofExposure();
  });

  it("fails closed if a replacement fragment cannot be scrubbed", () => {
    render(<Page apiOrigin={apiOrigin} />);
    window.history.replaceState(null, "", "/auth/reset-password#token=" + "A".repeat(43));
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {
      throw new DOMException("history blocked");
    });
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(screen.getByRole("alert")).toHaveTextContent(/unable to prepare/i);
    expect(screen.queryByLabelText(/^new password$/i)).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("removes its fragment listener when the page unmounts", () => {
    const view: ReturnType<typeof render> = render(<Page apiOrigin={apiOrigin} />);
    view.unmount();
    window.history.replaceState(null, "", "/auth/reset-password#token=" + token);
    const replace: ReturnType<typeof vi.spyOn> = vi.spyOn(window.history, "replaceState");
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(replace).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("ignores superseded queued fragment events instead of clearing the latest proof", async () => {
    render(<Page apiOrigin={apiOrigin} />);
    const earlierUrl: string = window.location.origin + "/auth/reset-password#token=" + token;
    const latestToken: string = "A".repeat(43);
    window.history.replaceState(null, "", "/auth/reset-password#token=" + latestToken);
    const latestUrl: string = window.location.href;
    fireEvent(window, new HashChangeEvent("hashchange", { newURL: earlierUrl }));
    fireEvent(window, new HashChangeEvent("hashchange", { newURL: latestUrl }));
    fireEvent(window, new HashChangeEvent("hashchange", { newURL: latestUrl }));
    expect(fetcher).not.toHaveBeenCalled();
    noProofExposure();
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    fill();
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      token: latestToken,
      password: "Allowed-7391!",
    });
  });
});
