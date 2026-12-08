import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { generateApiKey } from "../../src/auth/apiKey.js";
import { loadConfig } from "../../src/config.js";
import { openDb } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { createApiKeysRepo } from "../../src/db/repo/apiKeys.js";
import { createTenantsRepo } from "../../src/db/repo/tenants.js";
import { createLocalStorage } from "../../src/services/storage.js";
import type { MailProvider, MailProviderInput } from "../../src/services/mail/provider.js";

let root: string;
let db: Database.Database;
let app: ReturnType<typeof buildApp>;
let sent: MailProviderInput[];

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "email-receive-identity-"));
  db = openDb(path.join(root, "test.db"));
  migrate(db);
  sent = [];
  const provider: MailProvider = {
    async send(input) {
      sent.push(input);
      return { accepted: true, resendMessageId: `r-${sent.length}` };
    },
  };
  app = buildApp({
    config: loadConfig({
      INGEST_HMAC_SECRET: "s".repeat(32),
      ADMIN_BOOTSTRAP_TOKEN: "admin-bootstrap-token",
      SIGNED_URL_SECRET: "b".repeat(32),
      PUBLIC_BASE_URL: "https://mail.example.test",
      DATA_DIR: root,
    }),
    db,
    storage: createLocalStorage(root),
    mailProvider: provider,
  });
});

afterEach(async () => {
  await app.close();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

function tenantWithDomains(domains: string[], scopes: Array<"read" | "admin"> = ["read", "admin"]) {
  const tenants = createTenantsRepo(db);
  const tenant = tenants.createTenant("acme");
  for (const domain of domains) tenants.addDomain(tenant.id, domain);
  const generated = generateApiKey();
  const key = createApiKeysRepo(db).create({
    tenantId: tenant.id,
    name: "test",
    prefix: generated.prefix,
    keyHash: generated.hash,
    scopes,
  });
  return { tenantId: tenant.id, keyId: key.id, plaintext: generated.plaintext };
}

const auth = (key: string) => ({ authorization: `Bearer ${key}` });

describe("GET /v1/me", () => {
  it("reports every domain of the calling tenant so the composer can offer them", async () => {
    const acme = tenantWithDomains(["acme.test", "mail.acme.test"]);
    const res = await app.inject({ method: "GET", url: "/v1/me", headers: auth(acme.plaintext) });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { domains: string[]; tenant: { id: string }; key: { id: string; scopes: string[] } };
    expect(body.domains.sort()).toEqual(["acme.test", "mail.acme.test"]);
    expect(body.tenant.id).toBe(acme.tenantId);
    expect(body.key.id).toBe(acme.keyId);
    expect(body.key.scopes).toContain("admin");
  });

  it("requires an API key", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/me" });
    expect(res.statusCode).toBe(401);
  });

  it("sends from any local part of any registered domain", async () => {
    const acme = tenantWithDomains(["acme.test", "shop.acme.test"]);

    for (const from of ["nyak@shop.acme.test", "anything.else@acme.test"]) {
      const res = await app.inject({
        method: "POST",
        url: "/v1/outbound",
        headers: auth(acme.plaintext),
        payload: { fromAddr: from, to: ["friend@example.net"], subject: "halo", text: "hai" },
      });
      expect(res.statusCode).toBe(202);
      expect(res.json()).toMatchObject({ accepted: true });
    }

    expect(sent.map((message) => message.fromAddr)).toEqual([
      "nyak@shop.acme.test",
      "anything.else@acme.test",
    ]);
  });

  it("still refuses a domain the tenant does not own", async () => {
    const acme = tenantWithDomains(["acme.test"]);
    const res = await app.inject({
      method: "POST",
      url: "/v1/outbound",
      headers: auth(acme.plaintext),
      payload: { fromAddr: "nyak@other.test", to: ["friend@example.net"], subject: "halo", text: "hai" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "from_addr_not_allowed" });
    expect(sent).toHaveLength(0);
  });
});
