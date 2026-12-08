import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // `.claude/worktrees/*` holds throwaway Claude Code checkouts with their
    // own copies of these tests; `worker/` has its own vitest project.
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.claude/**",
      "worker/**",
    ],
    // better-sqlite3 is a native module; a single fork per file avoids WAL
    // handles piling up across parallel workers.
    pool: "forks",
  },
});
