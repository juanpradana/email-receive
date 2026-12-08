import type { FastifyPluginAsync } from "fastify";
import { createApiKeyGuard } from "../auth/apiKey.js";
import { createApiKeysRepo } from "../db/repo/apiKeys.js";
import { createTenantsRepo } from "../db/repo/tenants.js";

/**
 * Identity endpoints used by the webmail composer.
 *
 * `GET /v1/me` is authenticated with the caller's API key and answers "who am
 * I allowed to send as": the registered domains of my tenant plus the address
 * the client configured. The composer needs this to offer a sender picker
 * instead of silently refusing a perfectly valid `anything@farzani.shop`.
 */
export const identityRoutes: FastifyPluginAsync = async (app) => {
  const guard = createApiKeyGuard(createApiKeysRepo(app.deps.db));

  app.get("/v1/me", { preHandler: guard.authenticate }, async (request, reply) => {
    const auth = request.auth;
    if (!auth) return reply.code(401).send({ error: "unauthenticated" });

    const tenants = createTenantsRepo(app.deps.db);
    const tenant = tenants.findById(auth.tenantId);
    if (!tenant) return reply.code(404).send({ error: "tenant_not_found" });

    const keys = createApiKeysRepo(app.deps.db).listByTenant(auth.tenantId);
    const current = keys.find((row) => row.id === auth.keyId);

    return {
      tenant: { id: tenant.id, name: tenant.name },
      domains: tenants.listDomains(auth.tenantId),
      key: {
        id: auth.keyId,
        name: current?.name ?? null,
        scopes: auth.scopes,
      },
    };
  });
};
