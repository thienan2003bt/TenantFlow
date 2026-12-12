import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { waitForAcceptanceShutdown } from "./browser-acceptance.mjs";

const browserMode = process.argv.length === 3 && process.argv[2] === "--browser";
if (process.argv.length > 2 && !browserMode) {
  throw new Error("Use npm run test:db or npm run test:db -- --browser.");
}

const backend = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const container = `tenantflow-registration-db-${randomUUID()}`;
const ownerLabel = "io.tenantflow.test-owner=registration";
const database = "tenantflow_registration_test";
const username = "registration_test";
const password = randomUUID();
let owned = false;
let child;
let browserPage;
let interrupted = false;

function docker(args, { allowFailure = false, timeout = 15000 } = {}) {
  const result = spawnSync("docker", args, { encoding: "utf8", windowsHide: true, timeout });
  if (!allowFailure && (result.error || result.status !== 0)) {
    throw new Error(`Docker ${args[0]} failed: ${result.error?.message || result.stderr.trim()}`);
  }
  return result;
}

const onSignal = () => {
  interrupted = true;
  child?.kill("SIGTERM");
  browserPage?.kill("SIGTERM");
};
process.once("SIGINT", onSignal);
process.once("SIGTERM", onSignal);

try {
  docker(["version", "--format", "{{.Server.Version}}"]);
  console.log("Preparing disposable PostgreSQL 17 for registration tests...");
  docker(
    [
      "create",
      "--name",
      container,
      "--label",
      ownerLabel,
      "--publish",
      "127.0.0.1::5432",
      "--mount",
      "type=tmpfs,destination=/var/lib/postgresql/data",
      "--env",
      `POSTGRES_DB=${database}`,
      "--env",
      `POSTGRES_USER=${username}`,
      "--env",
      `POSTGRES_PASSWORD=${password}`,
      "postgres:17",
    ],
    { timeout: 120000 },
  );
  owned = true;
  docker(["start", container]);

  const deadline = Date.now() + 90000;
  let ready = false;
  while (!interrupted && Date.now() < deadline) {
    const probe = docker(["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", username, "-d", database], {
      allowFailure: true,
    });
    if (probe.status === 0) {
      ready = true;
      break;
    }
    await delay(250);
  }
  if (!ready) {
    throw new Error(interrupted ? "Database test interrupted." : "PostgreSQL readiness timed out.");
  }

  const mapping = docker(["port", container, "5432/tcp"]).stdout.trim();
  const port = /^127\.0\.0\.1:(\d+)$/.exec(mapping)?.[1];
  if (!port) {
    throw new Error("Expected an isolated loopback PostgreSQL port mapping.");
  }
  const env = {
    ...process.env,
    NODE_ENV: "test",
    TENANTFLOW_TEST_DB_OWNER: container,
    TENANTFLOW_TEST_DB_HOST: "127.0.0.1",
    TENANTFLOW_TEST_DB_PORT: port,
    TENANTFLOW_TEST_DB_USERNAME: username,
    TENANTFLOW_TEST_DB_PASSWORD: password,
    TENANTFLOW_TEST_DB_NAME: database,
  };
  // Use the installed runner directly; never load the application's .env file.
  child = spawn(
    process.execPath,
    [resolve(backend, "node_modules/vitest/vitest.mjs"), "run", "--config", "vitest.config.db.ts"],
    {
      cwd: backend,
      env,
      stdio: "inherit",
      windowsHide: true,
    },
  );
  const watchdog = setTimeout(() => {
    interrupted = true;
    child.kill("SIGTERM");
  }, 180000);
  try {
    const code = await new Promise((resolveExit, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolveExit(code));
    });
    if (interrupted || code !== 0) {
      throw new Error("PostgreSQL integration tests failed or were interrupted.");
    }
    // Exercise the compiled entry point using only this run's disposable database settings.
    const cleanupEnv = {
      ...env,
      DB_HOST: env.TENANTFLOW_TEST_DB_HOST,
      DB_PORT: env.TENANTFLOW_TEST_DB_PORT,
      DB_USERNAME: env.TENANTFLOW_TEST_DB_USERNAME,
      DB_PASSWORD: env.TENANTFLOW_TEST_DB_PASSWORD,
      DB_NAME: env.TENANTFLOW_TEST_DB_NAME,
    };
    const cleanupOptions = { cwd: backend, env: cleanupEnv, encoding: "utf8", windowsHide: true, timeout: 15000 };
    const cleanup = spawnSync(process.execPath, [resolve(backend, "scripts/cleanup-sessions.mjs")], cleanupOptions);
    if (cleanup.error || cleanup.status !== 0 || !/^Deleted \d+ session\(s\)/.test(cleanup.stdout)) {
      throw new Error("Compiled session-cleanup smoke check failed against the disposable database.");
    }
    const invalidCleanup = spawnSync(process.execPath, [resolve(backend, "scripts/cleanup-sessions.mjs")], {
      ...cleanupOptions,
      env: { ...cleanupEnv, DB_PORT: "0", DB_PASSWORD: "cleanup-smoke-secret" },
    });
    if (
      invalidCleanup.error ||
      invalidCleanup.status !== 1 ||
      invalidCleanup.stdout !== "" ||
      !invalidCleanup.stderr.includes("Session cleanup command failed.") ||
      invalidCleanup.stderr.includes("cleanup-smoke-secret")
    ) {
      throw new Error("Session-cleanup failure smoke check did not fail safely.");
    }
    console.log("Compiled session-cleanup success and safe-failure smoke checks passed.");
    const verificationCleanup = spawnSync(
      process.execPath,
      [resolve(backend, "scripts/cleanup-verification-tokens.mjs")],
      cleanupOptions,
    );
    const verificationCount =
      /^Deleted (\d+) verification token\(s\) beyond the seven-day retention period\.\r?\n$/.exec(
        verificationCleanup.stdout ?? "",
      );
    if (
      verificationCleanup.error ||
      verificationCleanup.status !== 0 ||
      !verificationCount ||
      Number(verificationCount[1]) > 100 ||
      verificationCleanup.stderr !== ""
    ) {
      throw new Error("Compiled verification-token cleanup smoke check failed against the disposable database.");
    }
    const invalidVerificationCleanup = spawnSync(
      process.execPath,
      [resolve(backend, "scripts/cleanup-verification-tokens.mjs")],
      {
        ...cleanupOptions,
        env: { ...cleanupEnv, DB_PORT: "0", DB_PASSWORD: "verification-cleanup-smoke-secret" },
      },
    );
    if (
      invalidVerificationCleanup.error ||
      invalidVerificationCleanup.status !== 1 ||
      invalidVerificationCleanup.stdout !== "" ||
      invalidVerificationCleanup.stderr !==
        "Verification token cleanup command failed. Check the database configuration and availability.\n"
    ) {
      throw new Error("Verification-token cleanup failure smoke check did not fail safely.");
    }
    console.log("Compiled verification-token cleanup success and safe-failure smoke checks passed.");
    const resetCleanup = spawnSync(
      process.execPath,
      [resolve(backend, "scripts/cleanup-password-reset-tokens.mjs")],
      cleanupOptions,
    );
    const resetCount = /^Deleted (\d+) password reset token\(s\) beyond the seven-day retention period\.\r?\n$/.exec(
      resetCleanup.stdout ?? "",
    );
    if (
      resetCleanup.error ||
      resetCleanup.status !== 0 ||
      !resetCount ||
      Number(resetCount[1]) > 100 ||
      resetCleanup.stderr !== ""
    ) {
      throw new Error("Compiled password-reset-token cleanup smoke check failed against the disposable database.");
    }
    const invalidResetCleanup = spawnSync(
      process.execPath,
      [resolve(backend, "scripts/cleanup-password-reset-tokens.mjs")],
      { ...cleanupOptions, env: { ...cleanupEnv, DB_PORT: "0", DB_PASSWORD: "reset-cleanup-smoke-secret" } },
    );
    if (
      invalidResetCleanup.error ||
      invalidResetCleanup.status !== 1 ||
      invalidResetCleanup.stdout !== "" ||
      invalidResetCleanup.stderr !==
        "Password reset token cleanup command failed. Check the database configuration and availability.\n"
    ) {
      throw new Error("Password-reset-token cleanup failure smoke check did not fail safely.");
    }
    console.log("Compiled password-reset-token cleanup success and safe-failure smoke checks passed.");
  } finally {
    clearTimeout(watchdog);
  }
  if (browserMode) {
    const browserEnv = {
      ...env,
      NODE_ENV: "development",
      PORT: "14401",
      DB_HOST: env.TENANTFLOW_TEST_DB_HOST,
      DB_PORT: env.TENANTFLOW_TEST_DB_PORT,
      DB_USERNAME: env.TENANTFLOW_TEST_DB_USERNAME,
      DB_PASSWORD: env.TENANTFLOW_TEST_DB_PASSWORD,
      DB_NAME: env.TENANTFLOW_TEST_DB_NAME,
    };
    child = spawn(process.execPath, [resolve(backend, "dist/main.js")], {
      cwd: backend,
      env: browserEnv,
      stdio: "inherit",
      windowsHide: true,
    });
    browserPage = spawn(process.execPath, [resolve(backend, "scripts/auth-browser-check.mjs")], {
      cwd: backend,
      env,
      stdio: "inherit",
      windowsHide: true,
    });
    console.log(
      "Disposable browser acceptance: http://localhost:3000/?apiPort=14401 | Swagger: http://localhost:14401/docs",
    );
    console.log("Type stop and Enter to stop the owned servers and remove the disposable database.");
    await waitForAcceptanceShutdown([child, browserPage]);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Database test failed.");
  process.exitCode = 1;
} finally {
  process.removeListener("SIGINT", onSignal);
  process.removeListener("SIGTERM", onSignal);
  if (owned) {
    // Remove only this run's uniquely named and labelled container. No shared volume is mounted.
    const identity = docker(
      ["inspect", "--format", '{{ index .Config.Labels "io.tenantflow.test-owner" }}', container],
      { allowFailure: true },
    );
    if (identity.status !== 0 || identity.stdout.trim() !== "registration") {
      console.error(`Could not verify test-container ownership for cleanup: ${container}`);
      process.exitCode = 1;
    } else {
      const stop = docker(["stop", "--timeout", "10", container], { allowFailure: true, timeout: 20000 });
      const remove = docker(["rm", "--volumes", container], { allowFailure: true });
      if (stop.status !== 0 || remove.status !== 0) {
        console.error(`Test-container cleanup needs attention: ${container}`);
        process.exitCode = 1;
      } else {
        console.log("Removed disposable PostgreSQL container and its test storage.");
      }
    }
  }
}
