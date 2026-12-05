const output = document.querySelector("#result");

try {
  const apiPort = new URLSearchParams(location.search).get("apiPort") || "14400";
  if (!/^\d+$/.test(apiPort) || Number(apiPort) < 1 || Number(apiPort) > 65535) {
    throw new Error("apiPort must be an integer from 1 to 65535.");
  }
  const apiOrigin = "http://localhost:" + Number(apiPort);
  let accountRegistered = false;
  document.querySelector("#context").textContent =
    "Origin: " + location.origin + " | Secure context: " + isSecureContext + " | API: " + apiOrigin;
  function ensureContext() {
    if (location.origin !== "http://localhost:3000" || !isSecureContext || window !== window.top) {
      throw new Error("Open http://localhost:3000 in a normal top-level browser tab and use that page's console.");
    }
  }
  const browserCredentials = {
    email: "browser-check-" + Date.now() + "@example.com",
    password: "Allowed-Reg-7391!",
  };
  document.querySelector("#account").textContent =
    "Test account: " + browserCredentials.email + " | Test password: " + browserCredentials.password;
  const registerAuth = async (payload) => {
    ensureContext();
    const response = await fetch(apiOrigin + "/auth/register", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return {
      status: response.status,
      body: await response.json(),
      cacheControl: response.headers.get("Cache-Control"),
      retryAfter: response.headers.get("Retry-After"),
    };
  };
  async function run(action) {
    const buttons = document.querySelectorAll("button");
    buttons.forEach((button) => {
      button.disabled = true;
    });
    output.textContent = "";
    try {
      ensureContext();
      await action();
    } catch (error) {
      output.textContent += String(error);
      if (error instanceof TypeError) {
        output.textContent +=
          "\nCheck that the API is running, then inspect the browser console for a network or CORS error.";
      }
    } finally {
      buttons.forEach((button) => {
        button.disabled = false;
      });
    }
  }
  document.querySelector("#connect").onclick = () =>
    run(async () => {
      const response = await fetch(apiOrigin + "/health-check", { credentials: "include" });
      output.textContent = "API status: " + response.status + "\n" + (await response.text());
    });
  document.querySelector("#register").onclick = () =>
    run(async () => {
      const input = browserCredentials;
      const cases = [
        ["New account", input, 202],
        [
          "Duplicate",
          { ...input, email: " " + input.email.toUpperCase() + " ", password: "Different-Allowed-8329!" },
          202,
        ],
        ["Weak password", { ...input, password: "weak" }, 400],
        ["Blocklisted password", { ...input, password: "Password1!" }, 400],
        ["Unknown field", { ...input, toString: "unexpected" }, 400],
        ["Hourly limit", input, 429],
      ];
      for (const [name, payload, expected] of cases) {
        const result = await registerAuth(payload);
        output.textContent += name + ": expected " + expected + ", received " + result.status + "\n";
        output.textContent += JSON.stringify(result, null, 2) + "\n\n";
        if (result.status !== expected) {
          if (result.status === 429) {
            throw new Error(
              "Rate limit reached early. Wait for Retry-After or restart the local API before a fresh sequence.",
            );
          }
          if (result.status >= 500) {
            throw new Error(
              `Server failure. Inspect the API and PostgreSQL terminals; verify InitialAuth is applied to the API's database.
             A health-check 200 does not verify the schema. Restarting the API does not apply migrations.`,
            );
          }
          throw new Error(
            "Unexpected response. Inspect the response above and the failed request in the browser Network panel.",
          );
        }
        check(name, result, expected, expected === 202 ? 1002 : expected === 429 ? 2008 : 2001);
        if (name === "New account") {
          accountRegistered = true;
        }
      }
    });

  const loginAuth = (payload = browserCredentials) => authRequest("/auth/login", payload);
  const readCaller = () => authRequest("/auth/me");
  const logoutAuth = () => authRequest("/auth/logout", {});

  async function authRequest(path, payload) {
    ensureContext();
    const response = await fetch(apiOrigin + path, {
      method: payload === undefined ? "GET" : "POST",
      credentials: "include",
      ...(payload === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text === "" ? null : JSON.parse(text),
      cacheControl: response.headers.get("Cache-Control"),
      retryAfter: response.headers.get("Retry-After"),
    };
  }

  function check(name, result, expectedStatus, expectedCode) {
    if (result.cacheControl !== "no-store") {
      throw new Error(name + " requires Cache-Control: no-store.");
    }
    if (result.status !== expectedStatus || (expectedCode !== undefined && result.body?.code !== expectedCode)) {
      throw new Error(name + " returned an unexpected status or response code. Check the API and its attempt window.");
    }
    if (expectedStatus === 204 && result.body !== null) {
      throw new Error(name + " requires an empty response body.");
    }
    if ((expectedStatus === 202 || expectedStatus >= 400) && result.body?.data !== null) {
      throw new Error(name + " requires data: null.");
    }
    if (expectedStatus === 429) {
      const retryAfter = Number(result.retryAfter);
      if (
        !/^\d+$/.test(result.retryAfter ?? "") ||
        !Number.isSafeInteger(retryAfter) ||
        retryAfter < 1 ||
        result.body?.meta?.retryAfterSeconds !== retryAfter
      ) {
        throw new Error(name + " requires a readable positive Retry-After matching retry metadata.");
      }
    }
    output.textContent += "PASS " + name + ": " + result.status + " | no-store\n";
  }

  document.querySelector("#sessions").onclick = () =>
    run(async () => {
      check("Initial logout", await logoutAuth(), 204);
      check("Anonymous caller", await readCaller(), 401, 2003);
      if (!accountRegistered) {
        check("Register pending account", await registerAuth(browserCredentials), 202, 1002);
        accountRegistered = true;
      }
      check(
        "Wrong password",
        await loginAuth({ ...browserCredentials, password: "Different-Allowed-8329!" }),
        401,
        2002,
      );
      const login = await loginAuth();
      check("Login", login, 200, 1001);
      const user = login.body.data.user;
      if (
        user.status !== "pending_verification" ||
        user.emailVerified !== false ||
        Object.keys(user).sort().join(",") !== "email,emailVerified,id,status" ||
        Object.keys(login.body.data).join(",") !== "user"
      ) {
        throw new Error("Login must return only the safe pending caller fields.");
      }
      if (document.cookie.split(";").some((cookie) => cookie.trim().startsWith("tenantflow_session_dev="))) {
        throw new Error("Session cookie must be HttpOnly.");
      }
      const caller = await readCaller();
      check("Browser cookie reuse and caller read", caller, 200, 1001);
      if (caller.body.data.user.id !== user.id) {
        throw new Error("Caller identity changed.");
      }
      check("Logout", await logoutAuth(), 204);
      check("Caller after logout", await readCaller(), 401, 2003);
      check("Repeated anonymous logout", await logoutAuth(), 204);
      check("Fresh login", await loginAuth(), 200, 1001);
      check("Final logout", await logoutAuth(), 204);
      output.textContent +=
        "Session lifecycle passed. Inspect Network/Application for cookie flags, CORS and clearing.\n";
    });

  Object.assign(globalThis, { browserCredentials, registerAuth, loginAuth, readCaller, logoutAuth });
} catch (error) {
  output.textContent = "Error: " + (error instanceof Error ? error.message : String(error));
  document.querySelectorAll("button").forEach((button) => {
    button.disabled = true;
  });
}
