import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  enqueueCleanup,
  mediaObjectKeyFromUrl,
  tryCleanupNow,
} from "../src/server/storage-cleanup-core.mjs";

class MemoryQuery {
  constructor(state, table) {
    this.state = state;
    this.table = table;
    this.operation = "select";
    this.filters = [];
    this.payload = null;
  }

  select() {
    return this;
  }

  insert(payload) {
    this.operation = "insert";
    this.payload = payload;
    return this;
  }

  update(payload) {
    this.operation = "update";
    this.payload = payload;
    return this;
  }

  eq(column, value) {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  order() {
    return this;
  }

  limit() {
    return this;
  }

  range() {
    return this;
  }

  result() {
    const rows = this.state[this.table];
    if (this.operation === "insert") {
      rows.push({
        id: `queue-${rows.length + 1}`,
        attempts: 0,
        status: "pending",
        ...this.payload,
      });
      return { data: null, error: null };
    }

    const matching = rows.filter((row) => this.filters.every((filter) => filter(row)));
    if (this.operation === "update") {
      matching.forEach((row) => Object.assign(row, this.payload));
      return { data: matching, error: null };
    }
    return { data: matching, error: null };
  }

  maybeSingle() {
    return Promise.resolve(this.result()).then(({ data, error }) => ({
      data: data?.[0] ?? null,
      error,
    }));
  }

  then(resolve, reject) {
    return Promise.resolve(this.result()).then(resolve, reject);
  }
}

function makeSupabase({ projects = [], blog_posts = [], project_changelogs = [] } = {}) {
  const state = {
    projects,
    blog_posts,
    project_changelogs,
    pending_storage_cleanup: [],
  };
  return {
    state,
    from(table) {
      return new MemoryQuery(state, table);
    },
  };
}

function storageClient(removalErrors = []) {
  const removed = [];
  return {
    removed,
    client: {
      storage: {
        from() {
          return {
            async remove(keys) {
              const nextError = removalErrors.shift();
              if (nextError) return { error: nextError };
              removed.push(...keys);
              return { error: null };
            },
          };
        },
      },
    },
  };
}

describe("storage cleanup queue", () => {
  it("only removes an unreferenced object and resolves its queue row", async () => {
    const supabase = makeSupabase();
    const storage = storageClient();
    const request = {
      target: "media",
      bucket: "project-media",
      objectKey: "admin/2026/cover.webp",
      reason: "blog_delete",
    };

    await enqueueCleanup(supabase, request);
    const result = await tryCleanupNow(supabase, request, {
      env: { SUPABASE_URL: "https://db.example" },
      storageClientFactory: () => storage.client,
      sleep: async () => {},
    });

    assert.deepEqual(result, { status: "resolved", attempts: 1 });
    assert.deepEqual(storage.removed, [request.objectKey]);
    assert.equal(supabase.state.pending_storage_cleanup[0].status, "resolved");
  });

  it("skips a referenced object without removing it", async () => {
    const objectKey = "admin/2026/shared.webp";
    const supabase = makeSupabase({
      projects: [{ media: [{ path: objectKey }] }],
    });
    const storage = storageClient();
    const request = {
      target: "media",
      bucket: "project-media",
      objectKey,
      reason: "asset_remove",
    };

    await enqueueCleanup(supabase, request);
    const result = await tryCleanupNow(supabase, request, {
      storageClientFactory: () => storage.client,
    });

    assert.deepEqual(result, { status: "skipped", reason: "referenced" });
    assert.deepEqual(storage.removed, []);
    assert.equal(supabase.state.pending_storage_cleanup[0].status, "skipped");
  });

  it("retries transient failures and records a redacted pending error", async () => {
    const supabase = makeSupabase();
    const storage = storageClient([
      { statusCode: 503, message: "private-token" },
      { statusCode: 503, message: "private-token" },
      { statusCode: 503, message: "private-token" },
      { statusCode: 503, message: "private-token" },
    ]);
    const delays = [];
    const request = {
      target: "release",
      bucket: "neverlabs-releases",
      objectKey: "release/2026/package.zip",
      reason: "changelog_delete",
    };

    await enqueueCleanup(supabase, request);
    const result = await tryCleanupNow(supabase, request, {
      storageClientFactory: () => storage.client,
      sleep: async (milliseconds) => delays.push(milliseconds),
    });

    assert.equal(result.status, "pending");
    assert.equal(result.attempts, 4);
    assert.deepEqual(delays, [500, 1000, 2000]);
    assert.equal(result.error, "Storage cleanup failed (HTTP 503).");
    assert.equal(supabase.state.pending_storage_cleanup[0].attempts, 4);
    assert.equal(supabase.state.pending_storage_cleanup[0].last_error.includes("private-token"), false);
  });

  it("accepts only project-media URLs from the configured Supabase origin", () => {
    const env = { SUPABASE_URL: "https://db.example" };

    assert.equal(
      mediaObjectKeyFromUrl("https://db.example/storage/v1/object/public/project-media/blog/cover.webp", env),
      "blog/cover.webp",
    );
    assert.equal(
      mediaObjectKeyFromUrl("/images/blog/cover.webp", env),
      null,
    );
    assert.equal(
      mediaObjectKeyFromUrl("https://other.example/storage/v1/object/public/project-media/blog/cover.webp", env),
      null,
    );
  });
});
