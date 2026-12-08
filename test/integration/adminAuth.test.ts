import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { createAdminAuthGuard } from "../../src/auth/apiKey.js";
import { loadConfig } from "../../src/config.js";
import { openDb } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { createTenantsRepo } from "../../src/db/repo/tenants.js";

const ADMIN_TOKEN = "admin-bootstrap-token";
let db: Database.Database;
let app: ReturnType<typeof buildApp>;

function makeApp(withGuard = true) {
  const guard = withGuard ? createAdminAuthGuard(db, ADMIN_TOKEN) : undefined;
  guard?.ensureBootstrapUser("admin@example.test", "correct-horse");
  return buildApp({
    config: loadConfig({
      INGEST_HMAC_SECRET: "s".repeat(32),
      ADMIN_BOOTSTRAP_TOKEN: ADMIN_TOKEN,
      SIGNED_URL_SECRET: "b".repeat(32),
      PUBLIC_BASE_URL: "https://mail.example.test",
    }),
    db,
    storage: {} as never,
    adminAuthGuard: guard,
  });
}

beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
});

afterEach(async () => {
  await app.close();
  db.close();
});

describe("admin login", () => {
  it("issues a session token that authorises the admin API", async () => {
    app = makeApp();

    const login = await app.inject({
      method: "POST",
      url: "/v1/admin/login",
      payload: { email: "admin@example.test", password: "correct-horse" },
    });
    expect(login.statusCode).toBe(200);
    const token = login.json().adminSessionToken as string;
    expect(token.startsWith("at_")).toBe(true);

    const tenants = await app.inject({
      method: "GET",
      url: "/v1/admin/tenants",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(tenants.statusCode).toBe(200);
    expect(tenants.json().tenants).toEqual([]);
  });

  it("rejects a wrong password and an unknown email", async () => {
    app = makeApp();

    for (const payload of [
      { email: "admin@example.test", password: "nope" },
      { email: "ghost@example.test", password: "correct-horse" },
    ]) {
      const res = await app.inject({ method: "POST", url: "/v1/admin/login", payload });
      expect(res.statusCode).toBe(401);
    }
  });

  it("keeps the bootstrap token working for scripts and first-run setup", async () => {
    app = makeApp();

    const res = await app.inject({
      method: "GET",
      url: "/v1/admin/tenants",
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    expect(res.statusCode).toBe(200);

    const wrong = await app.inject({
      method: "GET",
      url: "/v1/admin/tenants",
      headers: { authorization: "Bearer ek_not-a-real-key" },
    });
    expect(wrong.statusCode).toBe(401);
  });

  it("invalidates the session on logout", async () => {
    app = makeApp();

    const login = await app.inject({
      method: "POST",
      url: "/v1/admin/login",
      payload: { email: "admin@example.test", password: "correct-horse" },
    });
    const token = login.json().adminSessionToken as string;

    const out = await app.inject({
      method: "POST",
      url: "/v1/admin/logout",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(out.statusCode).toBe(204);

    const after = await app.inject({
      method: "GET",
      url: "/v1/admin/tenants",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(after.statusCode).toBe(401);
  });

  it("reuses a tenant created with the bootstrap token after login", async () => {
    const tenant = createTenantsRepo(db).createTenant("Acme");
    app = makeApp();

    const login = await app.inject({
      method: "POST",
      url: "/v1/admin/login",
      payload: { email: "admin@example.test", password: "correct-horse" },
    });
    const token = login.json().adminSessionToken as string;

    const res = await app.inject({
      method: "GET",
      url: "/v1/admin/tenants",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.json().tenants.map((row: { id: string }) => row.id)).toEqual([tenant.id]);
  });
});
