import { createServer } from "node:http";

const page = String.raw`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>TenantFlow authentication check</title>
<style>
body { font: 16px system-ui; max-width: 900px; margin: 40px auto; padding: 16px; }
button { margin: 8px 8px 8px 0; padding: 10px; }
pre { white-space: pre-wrap; background: #f1f5f9; padding: 16px; }
</style>
<h1>Authentication browser check</h1>
<p>These checks create one pending test account and use the TenantFlow session cookie in this browser.</p>
<p>Restart the API before running the six-request sequence. Repeat runs share its hourly limit.</p>
<p id="context"></p>
<p id="account"></p>
<button id="connect">Check API connection</button>
<button id="register">Run six registration checks</button>
<button id="sessions">Run session lifecycle checks</button>
<pre id="result">Ready. Check the API connection first.</pre>
<script>
const output = document.querySelector("#result");
const apiPort = new URLSearchParams(location.search).get("apiPort") || "14400";
if (!/^\d+$/.test(apiPort) || Number(apiPort) < 1 || Number(apiPort) > 65535) {
  throw new Error("apiPort must be an integer from 1 to 65535.");
}
const apiOrigin = "http://localhost:" + Number(apiPort);
let accountRegistered = false;
document.querySelector("#context").textContent = "Origin: " + location.origin + " | Secure context: " + isSecureContext + " | API: " + apiOrigin;
function ensureContext() {
  if (location.origin !== "http://localhost:3000" || !isSecureContext || window !== window.top) {
    throw new Error("Open http://localhost:3000 in a normal top-level browser tab and use that page's console.");
  }
}
globalThis.browserCredentials = {
  email: "browser-check-" + Date.now() + "@example.com",
  password: "Allowed-Reg-7391!",
};
document.querySelector("#account").textContent = "Test account: " + browserCredentials.email + " | Test password: " + browserCredentials.password;
globalThis.registerAuth = async (payload) => {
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
  buttons.forEach((button) => { button.disabled = true; });
  output.textContent = "";
  try {
    ensureContext();
    await action();
  } catch (error) {
    output.textContent += String(error);
    if (error instanceof TypeError) {
      output.textContent += "\nCheck that the API is running, then inspect the browser console for a network or CORS error.";
    }
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
}
document.querySelector("#connect").onclick = () => run(async () => {
  const response = await fetch(apiOrigin + "/health-check", { credentials: "include" });
  output.textContent = "API status: " + response.status + "\n" + await response.text();
});
document.querySelector("#register").onclick = () => run(async () => {
  const input = browserCredentials;
  const cases = [
    ["New account", input, 202],
    ["Duplicate", { ...input, email: " " + input.email.toUpperCase() + " ", password: "Different-Allowed-8329!" }, 202],
    ["Weak password", { ...input, password: "weak" }, 400],
    ["Blocklisted password", { ...input, password: "Password1!" }, 400],
    ["Unknown field", { ...input, toString: "unexpected" }, 400],
    ["Hourly limit", input, 429],
  ];
  for (const [name, payload, expected] of cases) {
    const result = await registerAuth(payload);
    if (name === "New account" && result.status === 202) { accountRegistered = true; }
    output.textContent += name + ": expected " + expected + ", received " + result.status + "\n";
    output.textContent += JSON.stringify(result, null, 2) + "\n\n";
    if (result.status !== expected) {
      if (result.status === 429) {
        throw new Error("Rate limit reached early. Wait for Retry-After or restart the local API before a fresh sequence.");
      }
      if (result.status >= 500) {
        throw new Error("Server failure. Inspect the API and PostgreSQL terminals; verify InitialAuth is applied to the API's database. A health-check 200 does not verify the schema. Restarting the API does not apply migrations.");
      }
      throw new Error("Unexpected response. Inspect the response above and the failed request in the browser Network panel.");
    }
  }
});

globalThis.loginAuth = (payload = browserCredentials) => authRequest("/auth/login", payload);
globalThis.readCaller = () => authRequest("/auth/me");
globalThis.logoutAuth = () => authRequest("/auth/logout", {});

async function authRequest(path, payload) {
  ensureContext();
  const response = await fetch(apiOrigin + path, {
    method: payload === undefined ? "GET" : "POST",
    credentials: "include",
    ...(payload === undefined ? {} : {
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
  if (result.status !== expectedStatus || result.cacheControl !== "no-store" ||
      (expectedCode !== undefined && result.body?.code !== expectedCode) ||
      (expectedStatus === 204 && result.body !== null)) {
    throw new Error(name + " failed: " + JSON.stringify(result) + ". Check the API and its attempt window.");
  }
  output.textContent += "PASS " + name + ": " + result.status + " | no-store\n";
}

document.querySelector("#sessions").onclick = () => run(async () => {
  check("Initial logout", await logoutAuth(), 204);
  check("Anonymous caller", await readCaller(), 401, 2003);
  if (!accountRegistered) {
    check("Register pending account", await registerAuth(browserCredentials), 202, 1002);
    accountRegistered = true;
  }
  check("Wrong password", await loginAuth({ ...browserCredentials, password: "Different-Allowed-8329!" }), 401, 2002);
  const login = await loginAuth();
  check("Login", login, 200, 1001);
  const user = login.body.data.user;
  if (user.status !== "pending_verification" || user.emailVerified !== false ||
      Object.keys(user).sort().join(",") !== "email,emailVerified,id,status" ||
      Object.keys(login.body.data).join(",") !== "user") {
    throw new Error("Login must return only the safe pending caller fields.");
  }
  if (document.cookie.split(";").some((cookie) => cookie.trim().startsWith("tenantflow_session_dev="))) {
    throw new Error("Session cookie must be HttpOnly.");
  }
  const caller = await readCaller();
  check("Browser cookie reuse and caller read", caller, 200, 1001);
  if (caller.body.data.user.id !== user.id) { throw new Error("Caller identity changed."); }
  check("Logout", await logoutAuth(), 204);
  check("Caller after logout", await readCaller(), 401, 2003);
  check("Repeated anonymous logout", await logoutAuth(), 204);
  check("Fresh login", await loginAuth(), 200, 1001);
  check("Final logout", await logoutAuth(), 204);
  output.textContent += "Session lifecycle passed. Inspect Network/Application for cookie flags, CORS and clearing.\n";
});
</script>
</html>`;

const server = createServer((_request, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  response.end(page);
});
server.on("error", (error) => {
  console.error(
    error.code === "EADDRINUSE"
      ? "Port 3000 is in use. Stop its server before starting this check page."
      : error.message,
  );
  process.exitCode = 1;
});
server.listen(3000, "127.0.0.1", () => {
  console.log("Open http://localhost:3000 in a normal browser tab. Stop this page with Ctrl+C.");
});
function stop() {
  server.close();
  server.closeAllConnections();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
