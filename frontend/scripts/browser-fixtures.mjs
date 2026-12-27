import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyOwnedDatabase } from "./browser-resources.mjs";

const backend = resolve(dirname(fileURLToPath(import.meta.url)), "../../backend");

/** Opens fixture access only after the wrapper's container label and loopback mapping are verified. */
export async function openBrowserFixtureStore(runtime) {
  const docker = (args) => {
    const result = spawnSync("docker", args, { encoding: "utf8", windowsHide: true, timeout: 15_000 });
    if (result.error || result.status !== 0) {
      throw new Error("Cannot verify browser fixture database ownership.");
    }
    return result;
  };
  verifyOwnedDatabase(docker, runtime);
  const requireBackend = createRequire(resolve(backend, "package.json"));
  requireBackend("reflect-metadata");
  const { DataSource } = requireBackend("typeorm");
  const { createDatabaseOptions } = await import(pathToFileURL(resolve(backend, "dist/database/database.options.js")));
  const { PasswordService } = await import(pathToFileURL(resolve(backend, "dist/auth/password/password.service.js")));
  const { SessionService } = await import(pathToFileURL(resolve(backend, "dist/auth/session.service.js")));
  const dataSource = new DataSource(
    createDatabaseOptions({
      DB_HOST: "127.0.0.1",
      DB_PORT: runtime.database.port,
      DB_USERNAME: "browser_test",
      DB_PASSWORD: runtime.database.password,
      DB_NAME: "tenantflow_browser_acceptance",
    }),
  );
  await dataSource.initialize();
  try {
    // Public synthetic credentials. A dedicated UI case tests actual password login/cookie policy.
    const password = "Browser-Acceptance-7391!Cedar";
    const passwordHash = await new PasswordService().hash(password);
    const sessions = new SessionService();
    return {
      async createScenario() {
        const actorIds = new Set();
        async function createActor({ verified = true } = {}) {
          return dataSource.transaction(async (manager) => {
            const [{ now }] = await manager.query("SELECT date_trunc('milliseconds', clock_timestamp()) AS now");
            const id = randomUUID();
            const email = `actor.${id}@browser.example.test`;
            await manager.query(
              "INSERT INTO users (id,email,email_canonical,status,email_verified_at,created_at,updated_at) VALUES ($1,$2,$2,$3,$4,$5,$5)",
              [id, email, verified ? "active" : "pending_verification", verified ? now : null, now],
            );
            await manager.query(
              "INSERT INTO password_credentials (user_id,password_hash,created_at) VALUES ($1,$2,$3)",
              [id, passwordHash, now],
            );
            const session = await sessions.create(manager, id);
            actorIds.add(id);
            return { id, email, password, credential: session.credential };
          });
        }
        const actor = await createActor();
        return {
          actor,
          createActor,
          async createOrganization(name, owner = actor) {
            if (!actorIds.has(owner.id)) {
              throw new Error("Fixture owner must belong to this test scenario.");
            }
            return dataSource.transaction(async (manager) => {
              const [{ now }] = await manager.query("SELECT date_trunc('milliseconds', clock_timestamp()) AS now");
              const id = randomUUID();
              await manager.query(
                "INSERT INTO tenants (id,name,owner_user_id,created_at,updated_at) VALUES ($1,$2,$3,$4,$4)",
                [id, name, owner.id, now],
              );
              await manager.query(
                "INSERT INTO tenant_memberships (id,tenant_id,user_id,created_at,updated_at,joined_at) VALUES ($1,$2,$3,$4,$4,$4)",
                [randomUUID(), id, owner.id, now],
              );
              return { id, name };
            });
          },
        };
      },
      close: () => dataSource.destroy(),
    };
  } catch (error) {
    await dataSource.destroy();
    throw error;
  }
}
