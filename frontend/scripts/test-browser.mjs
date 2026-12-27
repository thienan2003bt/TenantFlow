import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdirSync, createWriteStream, cpSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import {
  parseBrowserSelection,
  readMappedPort,
  removeOwnedDatabase,
  startNode,
  stopNodes,
} from "./browser-resources.mjs";

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const backend = resolve(frontend, "../backend");
const nonce = randomUUID();
const container = `tenantflow-browser-${nonce}`;
const handles = [];
const logs = [];
const abort = new AbortController();
let owned = false;
let dataSource;
const signal = () => abort.abort();
process.once("SIGINT", signal);
process.once("SIGTERM", signal);
const watchdog = setTimeout(signal, 360_000);

function docker(args, allowFailure = false) {
  const result = spawnSync("docker", args, { encoding: "utf8", windowsHide: true, timeout: 30_000 });
  if (!allowFailure && (result.error || result.status !== 0)) {
    throw new Error(`Docker ${args[0]} failed: ${result.error?.message ?? result.stderr.trim()}`);
  }
  return result;
}

async function requireFreePort(port) {
  for (const host of ["127.0.0.1", "::1"]) {
    const server = createServer();
    await new Promise((resolvePort, reject) => {
      server.once("error", () =>
        reject(new Error(`Port ${port} is in use; stop your own app first. No existing server will be reused.`)),
      );
      server.listen(port, host, () => server.close(resolvePort));
    });
  }
}

function start(args, cwd, env, label, capture = false) {
  abort.signal.throwIfAborted();
  const handle = startNode(args, { cwd, env, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
  handles.push(handle);
  if (capture) {
    const log = createWriteStream(resolve(frontend, "test-results", `${label}.log`));
    logs.push(log);
    handle.child.stdout.pipe(log, { end: false });
    handle.child.stderr.pipe(log, { end: false });
  }
  return handle;
}

async function command(args, cwd, env, label) {
  const handle = start(args, cwd, env, label);
  const result = await Promise.race([
    handle.closed,
    new Promise((_, reject) =>
      abort.signal.addEventListener("abort", () => reject(new Error("Browser acceptance interrupted or timed out.")), {
        once: true,
      }),
    ),
  ]);
  if (result.error || result.code !== 0) {
    throw new Error(`${label} failed. Inspect the output above.`);
  }
}

async function ready(url, handle) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    abort.signal.throwIfAborted();
    if (handle.done) {
      throw new Error("An owned app exited during startup; inspect frontend/test-results service logs.");
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.status === 200) {
        return;
      }
    } catch {
      // Startup is bounded and never substitutes a retained application.
    }
    await delay(100, undefined, { signal: abort.signal });
  }
  throw new Error(`Acceptance startup timed out for ${url}.`);
}

try {
  const selection = parseBrowserSelection(process.argv.slice(2));
  if (selection.listOnly) {
    const env = { ...process.env, TENANTFLOW_BROWSER_DISCOVERY: "1" };
    delete env.NO_COLOR;
    await command(
      [resolve(frontend, "node_modules/@playwright/test/cli.js"), "test", ...selection.args],
      frontend,
      env,
      "Playwright discovery",
    );
  } else {
    await requireFreePort(3000);
    await requireFreePort(14400);
    docker(["version", "--format", "{{.Server.Version}}"]);
    mkdirSync(resolve(frontend, "test-results"), { recursive: true });
    const env = { ...process.env, NEXT_PUBLIC_API_ORIGIN: "http://localhost:14400" };
    if (env.NO_COLOR !== undefined) {
      delete env.FORCE_COLOR;
    }
    console.log("Building the real Nest API and production Next frontend...");
    await command([resolve(backend, "node_modules/@nestjs/cli/bin/nest.js"), "build"], backend, env, "Nest build");
    await command([resolve(frontend, "node_modules/next/dist/bin/next"), "build"], frontend, env, "Next build");
    await command([resolve(frontend, "scripts/check-build.mjs")], frontend, env, "Compiled route smoke");
    cpSync(resolve(frontend, "public"), resolve(frontend, ".next/standalone/public"), { recursive: true });
    cpSync(resolve(frontend, ".next/static"), resolve(frontend, ".next/standalone/.next/static"), { recursive: true });

    console.log("Creating an owned PostgreSQL 17 container with temporary storage...");
    const databasePassword = randomUUID();
    docker([
      "create",
      "--name",
      container,
      "--label",
      `io.tenantflow.browser-owner=${nonce}`,
      "--publish",
      "127.0.0.1::5432",
      "--mount",
      "type=tmpfs,destination=/var/lib/postgresql/data",
      "--env",
      "POSTGRES_DB=tenantflow_browser_acceptance",
      "--env",
      "POSTGRES_USER=browser_test",
      "--env",
      `POSTGRES_PASSWORD=${databasePassword}`,
      "postgres:17",
    ]);
    owned = true;
    docker(["start", container]);
    const port = readMappedPort(docker(["port", container, "5432/tcp"]).stdout);
    const deadline = Date.now() + 30_000;
    while (true) {
      abort.signal.throwIfAborted();
      if (
        docker(
          [
            "exec",
            container,
            "pg_isready",
            "-h",
            "127.0.0.1",
            "-U",
            "browser_test",
            "-d",
            "tenantflow_browser_acceptance",
          ],
          true,
        ).status === 0
      ) {
        break;
      }
      if (Date.now() >= deadline) {
        throw new Error("Owned PostgreSQL readiness timed out.");
      }
      await delay(200, undefined, { signal: abort.signal });
    }
    const backendRequire = createRequire(resolve(backend, "package.json"));
    backendRequire("reflect-metadata");
    const { DataSource } = backendRequire("typeorm");
    const { createDatabaseOptions } = await import(
      pathToFileURL(resolve(backend, "dist/database/database.options.js"))
    );
    const options = createDatabaseOptions({
      DB_HOST: "127.0.0.1",
      DB_PORT: port,
      DB_USERNAME: "browser_test",
      DB_PASSWORD: databasePassword,
      DB_NAME: "tenantflow_browser_acceptance",
    });
    dataSource = new DataSource(options);
    await dataSource.initialize();
    await dataSource.runMigrations({ transaction: "all" });
    const fixtures = { runId: nonce, database: { container, port, password: databasePassword } };
    await dataSource.destroy();
    const backendEnv = {
      ...env,
      NODE_ENV: "development",
      PORT: "14400",
      DB_HOST: "127.0.0.1",
      DB_PORT: String(port),
      DB_USERNAME: "browser_test",
      DB_PASSWORD: databasePassword,
      DB_NAME: "tenantflow_browser_acceptance",
      FRONTEND_VERIFICATION_URL: "http://localhost:3000/auth/verify-email",
      FRONTEND_PASSWORD_RESET_URL: "http://localhost:3000/auth/reset-password",
    };
    const api = start([resolve(backend, "dist/main.js")], backend, backendEnv, "browser-api", true);
    await ready("http://localhost:14400", api);
    const ui = start(
      [resolve(frontend, ".next/standalone/server.js")],
      frontend,
      { ...env, NODE_ENV: "production", HOSTNAME: "localhost", PORT: "3000" },
      "browser-ui",
      true,
    );
    await ready("http://localhost:3000/auth/login", ui);
    const testEnv = { ...env, TENANTFLOW_BROWSER_RUN: nonce, TENANTFLOW_BROWSER_FIXTURES: JSON.stringify(fixtures) };
    delete testEnv.NO_COLOR;
    console.log("Running headless Chromium acceptance with isolated browser contexts...");
    await command(
      [resolve(frontend, "node_modules/@playwright/test/cli.js"), "test", ...selection.args],
      frontend,
      testEnv,
      "Playwright acceptance",
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Browser acceptance failed.");
  process.exitCode = 1;
} finally {
  clearTimeout(watchdog);
  process.off("SIGINT", signal);
  process.off("SIGTERM", signal);
  let childrenClosed = false;
  try {
    await stopNodes(handles);
    childrenClosed = true;
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Acceptance process cleanup failed.");
    process.exitCode = 1;
  }
  for (const log of logs) {
    log.end();
  }
  if (owned && childrenClosed) {
    try {
      removeOwnedDatabase(docker, container, nonce);
      console.log("Removed owned browser-acceptance servers, PostgreSQL container and temporary storage.");
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Acceptance database cleanup failed.");
      process.exitCode = 1;
    }
  } else if (owned) {
    console.error(`Manual cleanup required for owned container ${container}; retained data was not touched.`);
  }
}
