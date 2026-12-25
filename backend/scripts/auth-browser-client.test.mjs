import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("./auth-browser-check/app.js", import.meta.url), "utf8");

function fixture({ search = "?apiPort=14401", mutate = (_path, result) => result, networkError = false } = {}) {
  const elements = Object.fromEntries(
    ["result", "context", "account", "connect", "register", "sessions"].map((id) => [
      "#" + id,
      { textContent: "Ready.", disabled: false },
    ]),
  );
  const buttons = [elements["#connect"], elements["#register"], elements["#sessions"]];
  const window = {};
  window.top = window;
  let requests = 0;
  let registrations = 0;
  let authenticated = false;
  const sandbox = {
    document: { querySelector: (selector) => elements[selector], querySelectorAll: () => buttons, cookie: "" },
    location: { origin: "http://localhost:3000", search },
    isSecureContext: true,
    URLSearchParams,
    TypeError,
    window,
    fetch: async (url, options = {}) => {
      requests += 1;
      if (networkError) {
        throw new TypeError("synthetic network failure");
      }
      const path = new URL(url).pathname;
      let result = {
        status: 200,
        body: { code: 1001, message: "OK", data: null },
        headers: { "Cache-Control": "no-store" },
      };
      if (path === "/auth/register") {
        const statuses = [202, 202, 400, 400, 400, 429];
        result.status = statuses[registrations++] ?? 202;
        result.body.code = result.status === 202 ? 1002 : result.status === 429 ? 2008 : 2001;
        if (result.status === 429) {
          result.headers["Retry-After"] = "12";
          result.body.meta = { retryAfterSeconds: 12 };
        }
      } else if (path === "/auth/logout") {
        authenticated = false;
        result = { ...result, status: 204, body: null };
      } else if (path === "/auth/login") {
        const input = JSON.parse(options.body);
        authenticated = input.password === sandbox.browserCredentials.password;
        result.status = authenticated ? 200 : 401;
        result.body.code = authenticated ? 1001 : 2002;
      } else if (path === "/auth/me") {
        result.status = authenticated ? 200 : 401;
        result.body.code = authenticated ? 1001 : 2003;
      }
      if (authenticated && path !== "/auth/logout") {
        result.body.data = {
          user: {
            id: "fixture-user",
            email: sandbox.browserCredentials.email,
            status: "pending_verification",
            emailVerified: false,
          },
        };
      }
      result = mutate(path, result);
      return new Response(result.body === null ? null : JSON.stringify(result.body), result);
    },
  };
  runInNewContext(source, sandbox, { filename: "auth-browser-check/app.js" });
  return { elements, buttons, requests: () => requests };
}

test("registration helper accepts the complete valid six-response sequence", async () => {
  const page = fixture();
  await page.elements["#register"].onclick();
  assert.equal(page.requests(), 6);
  assert.doesNotMatch(page.elements["#result"].textContent, /Error:/);
});

test("session helper accepts the pending caller lifecycle", async () => {
  const page = fixture();
  await page.elements["#sessions"].onclick();
  assert.match(page.elements["#result"].textContent, /Session lifecycle passed/);
  assert.equal(
    page.buttons.every((button) => button.disabled === false),
    true,
  );
});

for (const port of ["0", "65536", "invalid"]) {
  test("invalid apiPort " + port + " is visible and disables unusable controls", () => {
    let page;
    assert.doesNotThrow(() => {
      page = fixture({ search: "?apiPort=" + port });
    });
    assert.match(page.elements["#result"].textContent, /Error:.*apiPort/);
    assert.equal(
      page.buttons.every((button) => button.disabled === true),
      true,
    );
  });
}

test("registration helper rejects a missing no-store header immediately", async () => {
  const page = fixture({ mutate: (_path, result) => ({ ...result, headers: {} }) });
  await page.elements["#register"].onclick();
  assert.equal(page.requests(), 1);
  assert.match(page.elements["#result"].textContent, /Error:.*no-store/);
});

test("registration helper rejects the wrong numeric response code", async () => {
  const page = fixture({ mutate: (_path, result) => ({ ...result, body: { ...result.body, code: 9999 } }) });
  await page.elements["#register"].onclick();
  assert.equal(page.requests(), 1);
  assert.match(page.elements["#result"].textContent, /Error:/);
});

test("registration throttle requires browser-readable Retry-After", async () => {
  const page = fixture({
    mutate: (_path, result) => {
      if (result.status === 429) {
        delete result.headers["Retry-After"];
      }
      return result;
    },
  });
  await page.elements["#register"].onclick();
  assert.match(page.elements["#result"].textContent, /Error:.*Retry-After/);
});

test("registration throttle requires matching retry metadata", async () => {
  const page = fixture({
    mutate: (_path, result) => {
      if (result.status === 429) {
        result.body.meta.retryAfterSeconds = 99;
      }
      return result;
    },
  });
  await page.elements["#register"].onclick();
  assert.match(page.elements["#result"].textContent, /Error:.*Retry-After/);
});

test("session rejection requires the safe null data envelope", async () => {
  const page = fixture({
    mutate: (_path, result) => {
      if (result.status === 401) {
        result.body.data = { unexpected: true };
      }
      return result;
    },
  });
  await page.elements["#sessions"].onclick();
  assert.equal(page.requests(), 2);
  assert.match(page.elements["#result"].textContent, /Error:.*data/);
});

test("network rejection is visible and restores controls", async () => {
  const page = fixture({ networkError: true });
  await page.elements["#connect"].onclick();
  assert.match(page.elements["#result"].textContent, /synthetic network failure/);
  assert.equal(
    page.buttons.every((button) => button.disabled === false),
    true,
  );
});
