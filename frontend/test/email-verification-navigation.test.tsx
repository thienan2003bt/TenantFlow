import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PageModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse, token } from "./support/responses";

const replacement: string = Buffer.alloc(32, 8).toString("base64url");

describe("Mounted email verification link replacement", () => {
  let Page: PageModule["default"];
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    Page = (await subject<PageModule>("components/auth/email-verification-page.tsx")).default;
    fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    window.history.replaceState({ keep: true }, "", "/auth/verify-email#token=" + token);
    vi.spyOn(Storage.prototype, "setItem");
  });
  async function navigate(hash: string): Promise<void> {
    await act(async () => {
      const oldURL: string = window.location.href;
      window.history.replaceState(window.history.state, "", "/auth/verify-email" + hash);
      window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: window.location.href }));
    });
  }
  function scrubbed(): void {
    expect(window.location.hash).toBe("");
    expect(document.body.innerHTML).not.toContain(replacement);
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
  }
  it("captures and scrubs a newly opened link after an initially missing proof", async () => {
    window.history.replaceState(null, "", "/auth/verify-email");
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.queryByRole("button", { name: /^verify email$/i })).not.toBeInTheDocument();
    await navigate("#token=" + replacement);
    expect(screen.getByRole("button", { name: /^verify email$/i })).toBeEnabled();
    scrubbed();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("submits only replacement proof after an explicit click", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    render(<Page apiOrigin={apiOrigin} />);
    await navigate("#token=" + replacement);
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^verify email$/i }));
    });
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ token: replacement });
    expect(screen.getByRole("heading", { name: /^email verified$/i })).toBeVisible();
    scrubbed();
  });
  it("clears completion state when another email link opens", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    render(<Page apiOrigin={apiOrigin} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^verify email$/i }));
    });
    expect(screen.getByRole("heading", { name: /^email verified$/i })).toBeVisible();
    await navigate("#token=" + replacement);
    expect(screen.getByRole("heading", { name: /^verify your email$/i })).toBeVisible();
    expect(screen.getByRole("button", { name: /^verify email$/i })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    scrubbed();
  });
  it.each(["", "#token=bad", "#token=" + replacement + "%0A"])(
    "discards previous proof after malformed replacement %#",
    async (hash) => {
      render(<Page apiOrigin={apiOrigin} />);
      await navigate(hash);
      expect(screen.queryByRole("button", { name: /^verify email$/i })).not.toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(/missing|invalid/i);
      expect(fetcher).not.toHaveBeenCalled();
      scrubbed();
    },
  );
  it("aborts old confirmation and ignores its late successful response", async () => {
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^verify email$/i }));
    });
    const signal: AbortSignal = fetcher.mock.calls[0][1]?.signal as AbortSignal;
    try {
      await navigate("#token=" + replacement);
      expect(signal.aborted).toBe(true);
    } finally {
      await act(async () => {
        finish(jsonResponse(200, 1001));
      });
    }
    expect(screen.queryByRole("heading", { name: /^email verified$/i })).not.toBeInTheDocument();
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^verify email$/i }));
    });
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({ token: replacement });
    scrubbed();
  });
  it("cancels stale resend feedback when a new link opens", async () => {
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /request new email/i }));
    });
    const signal: AbortSignal = fetcher.mock.calls[0][1]?.signal as AbortSignal;
    try {
      await navigate("#token=" + replacement);
      expect(signal.aborted).toBe(true);
    } finally {
      await act(async () => {
        finish(jsonResponse(202, 1002));
      });
    }
    expect(screen.queryByText(/verification request accepted/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^verify email$/i })).toBeEnabled();
    scrubbed();
  });
  it("ignores a queued hash event whose URL was already scrubbed", async () => {
    render(<Page apiOrigin={apiOrigin} />);
    await navigate("#token=" + replacement);
    await act(async () => {
      window.dispatchEvent(
        new HashChangeEvent("hashchange", { newURL: window.location.origin + "/auth/verify-email#token=" + token }),
      );
    });
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^verify email$/i }));
    });
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ token: replacement });
    scrubbed();
  });
  it("blocks replacement confirmation when history scrubbing fails", async () => {
    render(<Page apiOrigin={apiOrigin} />);
    await act(async () => {
      window.history.replaceState(null, "", "/auth/verify-email#token=" + replacement);
      vi.spyOn(window.history, "replaceState").mockImplementation(() => {
        throw new DOMException("blocked");
      });
      window.dispatchEvent(new HashChangeEvent("hashchange", { newURL: window.location.href }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/unable/i);
    expect(screen.queryByRole("button", { name: /^verify email$/i })).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
