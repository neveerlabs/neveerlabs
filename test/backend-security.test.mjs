import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import { after, describe, it } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
  appType: "custom",
  configFile: false,
  logLevel: "silent",
  root: process.cwd(),
  server: { middlewareMode: true },
});

after(async () => vite.close());

const [admin, blog, security, projects, projectPreview, ogImage, metaPreview, archive, adminApi, databaseActivity, projectSlug, projectPassword, validation, shareHandler, shareCleanup] = await Promise.all([
  vite.ssrLoadModule("/src/server/admin-handler.ts"),
  vite.ssrLoadModule("/src/server/blog-handler.ts"),
  vite.ssrLoadModule("/src/server/security.ts"),
  vite.ssrLoadModule("/api/projects.ts"),
  vite.ssrLoadModule("/src/server/project-preview.ts"),
  vite.ssrLoadModule("/src/server/og-image.ts"),
  vite.ssrLoadModule("/src/server/meta-preview.ts"),
  vite.ssrLoadModule("/src/server/archive-handler.ts"),
  vite.ssrLoadModule("/api/admin-handler.ts"),
  vite.ssrLoadModule("/src/server/database-activity.ts"),
  vite.ssrLoadModule("/src/utils/projectSlug.ts"),
  vite.ssrLoadModule("/src/server/project-password-core.mjs"),
  vite.ssrLoadModule("/src/server/admin-validation-core.mjs"),
  vite.ssrLoadModule("/src/server/share-handler.ts"),
  vite.ssrLoadModule("/src/server/share-cleanup.ts"),
]);

function responseMock() {
  return {
    headers: {},
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    redirect(url, status = 302) {
      this.statusCode = status;
      this.headers.location = url;
      return this;
    },
    end(body) {
      this.body = body;
      return this;
    },
  };
}

function requestMock({
  method = "GET",
  url = "/api/admin",
  headers = {},
  body,
  query = {},
} = {}) {
  return {
    method,
    url,
    headers,
    body,
    query,
    async *[Symbol.asyncIterator]() {},
  };
}

class FakeQuery {
  constructor(table, rows, calls) {
    this.table = table;
    this.rows = rows;
    this.calls = calls;
    this.filters = [];
    this.columns = "*";
    this.operation = "select";
    this.payload = null;
  }

  select(columns) {
    this.columns = columns;
    this.calls.push({ table: this.table, method: "select", columns });
    return this;
  }

  insert(values) {
    this.operation = "insert";
    this.payload = values;
    return this;
  }

  delete() {
    this.operation = "delete";
    return this;
  }

  update(values) {
    this.operation = "update";
    this.payload = values;
    return this;
  }

  eq(column, value) {
    this.filters.push((row) => row[column] === value);
    this.calls.push({ table: this.table, method: "eq", column, value });
    return this;
  }

  gt(column, value) {
    this.filters.push((row) => new Date(row[column]).getTime() > new Date(value).getTime());
    return this;
  }

  lte(column, value) {
    this.filters.push((row) => new Date(row[column]).getTime() <= new Date(value).getTime());
    return this;
  }

  in(column, values) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }

  not(column, operator, value) {
    this.filters.push((row) => operator !== "is" || row[column] !== value);
    return this;
  }

  order(column, options = {}) {
    this.sort = {
      column,
      ascending: options.ascending !== false,
    };
    this.calls.push({ table: this.table, method: "order", column, options });
    return this;
  }

  limit(count) {
    this.limitCount = count;
    this.calls.push({ table: this.table, method: "limit", count });
    return this;
  }

  range() {
    return this;
  }

  selectedRows() {
    if (this.operation === "insert") {
      const row = {
        id: `test-blog-${this.rows.length + 1}`,
        ...(this.table === "pending_storage_cleanup"
          ? { status: "pending", attempts: 0 }
          : {}),
        ...this.payload,
      };
      this.rows.push(row);
      this.operation = "select";
      return this.columns === "*"
        ? [row]
        : [Object.fromEntries(this.columns.split(",").map((field) => {
            const key = field.trim();
            return [key, row[key]];
          }).filter(([, value]) => value !== undefined))];
    }

    let rows = this.rows.filter((row) => this.filters.every((filter) => filter(row)));
    if (this.sort) {
      rows = [...rows].sort((left, right) => {
        const comparison = String(left[this.sort.column] ?? "").localeCompare(
          String(right[this.sort.column] ?? ""),
        );
        return this.sort.ascending ? comparison : -comparison;
      });
    }
    if (this.limitCount !== undefined) rows = rows.slice(0, this.limitCount);
    if (this.operation === "update") {
      rows.forEach((row) => Object.assign(row, this.payload));
      this.operation = "select";
    } else if (this.operation === "delete") {
      for (const row of rows) {
        const index = this.rows.indexOf(row);
        if (index !== -1) this.rows.splice(index, 1);
      }
      this.operation = "select";
    }
    if (this.columns === "*") return rows;
    const fields = this.columns.split(",").map((field) => field.trim());
    return rows.map((row) => Object.fromEntries(
      fields.filter((field) => field in row).map((field) => [field, row[field]]),
    ));
  }

  async maybeSingle() {
    return { data: this.selectedRows()[0] ?? null, error: null };
  }

  async single() {
    return { data: this.selectedRows()[0] ?? null, error: null };
  }

  then(resolve, reject) {
    return Promise.resolve({ data: this.selectedRows(), error: null }).then(resolve, reject);
  }
}

function fakeClient(rows, calls = [], loginRateLimits = new Map(), rpcErrors = new Map()) {
  return {
    calls,
    async rpc(name, args) {
      calls.push({ method: "rpc", name, args });
      if (name === "admin_login_rate_limit") {
        const key = args.p_client_key_hash;
        const operation = args.p_operation;
        const entry = loginRateLimits.get(key);
        const now = Date.now();
        if (operation === "begin") {
          if (!entry || entry.expiresAt <= now) {
            loginRateLimits.set(key, { failures: 1, expiresAt: now + 15 * 60 * 1000 });
          } else {
            entry.failures = Math.min(entry.failures + 1, 6);
          }
          return {
            data: loginRateLimits.get(key).failures > 5,
            error: null,
          };
        }
        if (operation === "clear") {
          loginRateLimits.delete(key);
          return { data: false, error: null };
        }
      }
      if (rpcErrors.has(name)) {
        return { data: null, error: rpcErrors.get(name) };
      }
      return { data: null, error: null };
    },
    storage: {
      from() {
        return {
          async list() {
            return { data: [], error: null };
          },
          getPublicUrl(path) {
            return { data: { publicUrl: `https://storage.example/${path}` } };
          },
          async createSignedUploadUrl(path) {
            return { data: { signedUrl: `https://storage.example/upload/${path}` }, error: null };
          },
          async remove() {
            return { data: [], error: null };
          },
        };
      },
    },
    from(table) {
      rows[table] ??= [];
      return new FakeQuery(table, rows[table], calls);
    },
  };
}

const env = {
  NODE_ENV: "test",
  ADMIN_PASSWORD: "test-only-password",
  ADMIN_SESSION_SECRET: "test-session-secret-0123456789abcdef",
  CRON_SECRET: "test-cron-secret-0123456789abcdef0123456789",
};

async function adminSessionCookie() {
  const response = responseMock();
  await admin.handleAdminRequest(
    requestMock({
      method: "POST",
      url: "/api/admin/login",
      headers: {
        host: "localhost:5173",
        origin: "http://localhost:5173",
        "x-real-ip": "203.0.113.10",
        "content-type": "application/json",
      },
      body: { password: env.ADMIN_PASSWORD },
    }),
    response,
    env,
    () => fakeClient({}),
  );
  assert.equal(response.statusCode, 200);
  assert.match(response.headers["set-cookie"], /Path=\//);
  assert.match(response.headers["set-cookie"], /HttpOnly/);
  assert.match(response.headers["set-cookie"], /SameSite=Strict/);
  return response.headers["set-cookie"].split(";", 1)[0];
}

function vercelRewriteRequest(
  action,
  { method = "GET", body, cookie, extraQuery = {} } = {},
) {
  const actionParts = action.split("/");
  const rewriteQuery = new URLSearchParams({
    adminAction: action,
    action,
    ...Object.fromEntries(actionParts.map((part, index) => [String(index), part])),
    ...extraQuery,
  });
  const query = {
    adminAction: actionParts.length > 1 ? actionParts : action,
    action,
    ...Object.fromEntries(actionParts.map((part, index) => [String(index), part])),
    ...extraQuery,
  };
  return requestMock({
    method,
    url: `/api/admin-handler?${rewriteQuery}`,
    headers: {
      host: "localhost:5173",
      origin: "http://localhost:5173",
      cookie,
      ...(method === "GET" ? {} : { "content-type": "application/json" }),
    },
    body,
    query,
  });
}

describe("admin request security", () => {
  it("keeps commit_manager license validation PostgreSQL-safe", async () => {
    const sql = await readFile(
      new URL("../supabase/commit_manager.sql", import.meta.url),
      "utf8",
    );
    assert.match(sql, /license_name/);
    assert.match(sql, /license_content/);
    assert.equal(sql.includes("chr(0)"), false);
    assert.equal(sql.includes("license_file_name"), false);
    assert.equal(sql.includes("license_url"), false);
  });

  it("uses safe CLI password and license normalization", async () => {
    const cli = await readFile(
      new URL("../scripts/admin-cli.mjs", import.meta.url),
      "utf8",
    );
    const projectsManager = await readFile(
      new URL("../scripts/projects-manager.mjs", import.meta.url),
      "utf8",
    );
    assert.match(cli, /normalized\.password = null/);
    assert.match(cli, /normalized\.license_content = null/);
    assert.match(cli, /delete normalized\.password/);
    assert.match(cli, /has_license_content/);
    assert.ok(cli.includes("[redacted]"));
    assert.match(projectsManager, /hashProjectPassword/);
    assert.match(projectsManager, /normalizeProjectManagerLicense/);
  });

  it("validates project, changelog, contributor, blog, and storage records", () => {
    assert.doesNotThrow(() => validation.validateProjectRecord({
      name: "Safe project",
      visibility: "public",
      platform: ["web"],
      description: { en: "English", zh: "中文" },
      tech_stack: ["React"],
      keyword: ["portfolio"],
      primary_media: "https://cdn.example/cover.png",
      media: ["https://cdn.example/gallery.png"],
      url: "https://example.com",
      sort_order: 1,
      footer_pin_order: 1,
      license_name: "MIT",
      license_content: "line 1\nline 2\r\n\ttext",
    }, "insert"));
    assert.throws(
      () => validation.validateProjectRecord({
        name: "Bad",
        visibility: "public",
        license_name: "MIT",
        license_content: "bad\u0000text",
      }, "update"),
      /null bytes/,
    );
    assert.doesNotThrow(() => validation.validateChangelogRecord({
      project_id: "550e8400-e29b-41d4-a716-446655440000",
      title: "Release",
      version: "v1",
      release: "latest",
      description: { en: "English", zh: "中文" },
      media: [],
      assets: [],
      contributors: [],
      released_at: "2026-12-30T00:00:00Z",
    }, "insert"));
    assert.throws(
      () => validation.validateContributorRecord({
        name: "Bad",
        url: "http://localhost/private",
      }, "insert"),
      /URL/,
    );
    assert.doesNotThrow(() => validation.validateBlogRecord({
      slug: "safe-post",
      title: { en: "Title", zh: "标题" },
      excerpt: { en: "", zh: "" },
      content: { en: "Body", zh: "正文" },
      tags: ["news"],
      cover_image: null,
      status: "draft",
      featured: false,
      published_at: null,
    }));
    assert.doesNotThrow(() => validation.validateStorageUpload({
      target: "release",
      fileName: "release.zip",
      size: 1024,
      contentType: "application/zip",
      key: "release/2026/release.zip",
    }));
  });

  it("throttles database activity tracking and does not await or propagate failures", async () => {
    let resolveRpc;
    let rpcCount = 0;
    const client = {
      rpc() {
        rpcCount += 1;
        return new Promise((resolve) => {
          resolveRpc = resolve;
        });
      },
    };

    await Promise.all([
      databaseActivity.trackDatabaseActivity(client),
      databaseActivity.trackDatabaseActivity(client),
    ]);
    assert.equal(rpcCount, 1);
    resolveRpc({ error: new Error("tracking failure") });
    await new Promise((resolve) => setImmediate(resolve));
  });

  it("fails closed for missing or cross-origin credentials", async () => {
    const crossOrigin = responseMock();
    await blog.handleBlogAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/blog",
        headers: {
          host: "localhost:5173",
          origin: "https://attacker.example",
          "content-type": "application/json",
        },
        body: {},
      }),
      crossOrigin,
      env,
    );
    assert.equal(crossOrigin.statusCode, 403);

    const noSession = responseMock();
    await blog.handleBlogAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/blog",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        body: {},
      }),
      noSession,
      env,
    );
    assert.equal(noSession.statusCode, 401);
  });

  it("signs a short-lived session and rejects unsupported methods", async () => {
    const cookie = await adminSessionCookie();
    const validSession = admin.hasValidSession(
      requestMock({ headers: { cookie } }),
      env,
    );
    assert.equal(validSession, true);

    const unsupported = responseMock();
    await admin.handleAdminRequest(
      requestMock({ method: "DELETE", url: "/api/admin/projects" }),
      unsupported,
      env,
    );
    assert.equal(unsupported.statusCode, 405);
  });

  it("routes Vercel rewrites without leaking internal route parameters to admin handlers", async () => {
    const cookie = await adminSessionCookie();
    const client = fakeClient({
      projects: [],
      project_changelogs: [],
      contributors: [],
      project_contributors: [],
      changelog_contributors: [],
      blog_posts: [],
    });
    const clientFactory = () => client;
    const requests = [
      ["logout", "POST", {}],
      ["projects", "GET"],
      ["changelogs", "GET"],
      ["contributors", "GET"],
      ["media", "GET"],
      ["media/prepare", "POST", { name: "cover.png" }],
      ["media/upload-url", "POST", { path: "admin/2026/cover.png" }],
      ["media/cleanup", "POST", { paths: ["admin/2026/cover.png"] }],
      ["media/delete", "POST", { paths: ["projects/demo/cover.png"] }],
      ["commit", "POST", {
        changes: [{
          table: "projects",
          operation: "update",
          record: {
            id: "550e8400-e29b-41d4-a716-446655440000",
            name: "Safe project",
            visibility: "public",
          },
        }],
      }],
      ["blog", "GET"],
    ];

    for (const [action, method, body] of requests) {
      const response = responseMock();
      await adminApi.handleAdminApiRequest(
        vercelRewriteRequest(action, { method, body, cookie }),
        response,
        env,
        clientFactory,
      );
      assert.equal(response.statusCode, 200, action);
    }

    const duplicateRewriteLogout = responseMock();
    await adminApi.handleAdminApiRequest(
      requestMock({
        method: "POST",
        url: "/api/admin-handler?adminAction=logout&action=logout&action=logout&0=logout&0=logout",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        body: {},
        query: { adminAction: "logout" },
      }),
      duplicateRewriteLogout,
      env,
      clientFactory,
    );
    assert.equal(duplicateRewriteLogout.statusCode, 200);
    assert.match(duplicateRewriteLogout.headers["set-cookie"], /Max-Age=0/);

    const localLogout = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/logout",
        headers: {
          host: "127.0.0.1:5173",
          origin: "http://127.0.0.1:5173",
          "content-type": "application/json",
        },
        body: {},
      }),
      localLogout,
      env,
    );
    assert.equal(localLogout.statusCode, 200);
    assert.match(localLogout.headers["set-cookie"], /Max-Age=0/);

    const productionLogout = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/logout",
        headers: {
          host: "neverlabs.example",
          origin: "https://neverlabs.example",
          "x-forwarded-proto": "https",
          "content-type": "application/json",
        },
        body: {},
      }),
      productionLogout,
      { ...env, NODE_ENV: "production" },
    );
    assert.equal(productionLogout.statusCode, 200);
    assert.match(productionLogout.headers["set-cookie"], /; Secure$/);

    const unexpectedLogoutQuery = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/logout?debug=1",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        body: {},
      }),
      unexpectedLogoutQuery,
      env,
    );
    assert.equal(unexpectedLogoutQuery.statusCode, 400);

    let clientCreated = false;
    const unexpected = responseMock();
    await adminApi.handleAdminApiRequest(
      vercelRewriteRequest("projects", {
        cookie,
        extraQuery: { debug: "1" },
      }),
      unexpected,
      env,
      () => {
        clientCreated = true;
        return client;
      },
    );
    assert.equal(unexpected.statusCode, 400);
    assert.equal(clientCreated, false);

    const malformedUrl = responseMock();
    await adminApi.handleAdminApiRequest(
      requestMock({
        url: "http://[invalid",
        query: { adminAction: "projects" },
      }),
      malformedUrl,
      env,
      () => {
        clientCreated = true;
        return client;
      },
    );
    assert.equal(malformedUrl.statusCode, 400);
    assert.equal(clientCreated, false);
  });

  it("does not use the service-role key as an admin session secret", async () => {
    const unconfiguredEnv = {
      NODE_ENV: "test",
      ADMIN_PASSWORD: "test-only-password",
      SUPABASE_SERVICE_ROLE_KEY: "s".repeat(64),
    };
    const response = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/login",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        body: { password: unconfiguredEnv.ADMIN_PASSWORD },
      }),
      response,
      unconfiguredEnv,
    );
    assert.equal(response.statusCode, 503);
    assert.equal(response.headers["set-cookie"], undefined);

    const readResponse = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "GET",
        url: "/api/admin/projects",
        headers: { host: "localhost:5173" },
      }),
      readResponse,
      unconfiguredEnv,
    );
    assert.equal(readResponse.statusCode, 503);

    for (const invalidEnv of [
      { ...env, ADMIN_SESSION_SECRET: ` ${"s".repeat(40)}` },
      { ...env, ADMIN_SESSION_SECRET: "s".repeat(31) },
      { ...env, ADMIN_PASSWORD: "   " },
    ]) {
      const invalidConfigResponse = responseMock();
      await admin.handleAdminRequest(
        requestMock({
          method: "POST",
          url: "/api/admin/login",
          headers: {
            host: "localhost:5173",
            origin: "http://localhost:5173",
            "x-real-ip": "203.0.113.11",
            "content-type": "application/json",
          },
          body: { password: env.ADMIN_PASSWORD },
        }),
        invalidConfigResponse,
        invalidEnv,
      );
      assert.equal(invalidConfigResponse.statusCode, 503);
      assert.equal(invalidConfigResponse.headers["set-cookie"], undefined);
    }
  });

  it("sets Secure on production session cookies and rejects login query parameters", async () => {
    const productionEnv = { ...env, NODE_ENV: "production" };
    const secureResponse = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/login",
        headers: {
          host: "neverlabs.example",
          origin: "https://neverlabs.example",
          "x-forwarded-proto": "https",
          "content-type": "application/json",
        },
        body: { password: productionEnv.ADMIN_PASSWORD },
      }),
      secureResponse,
      productionEnv,
      () => fakeClient({}),
    );
    assert.equal(secureResponse.statusCode, 200);
    assert.match(secureResponse.headers["set-cookie"], /; Secure$/);
    assert.equal(
      admin.isSameOrigin(
        requestMock({
          headers: {
            host: "neverlabs.example",
            origin: "http://neverlabs.example",
            "x-forwarded-proto": "http",
          },
        }),
        productionEnv,
      ),
      false,
    );
    assert.equal(
      admin.isSameOrigin(
        requestMock({
          headers: {
            host: "neverlabs.example",
            origin: "https://neverlabs.example",
            "x-forwarded-proto": ["https", "http"],
          },
        }),
        productionEnv,
      ),
      false,
    );

    const unexpected = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/login?debug=1",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        body: { password: env.ADMIN_PASSWORD },
      }),
      unexpected,
      env,
    );
    assert.equal(unexpected.statusCode, 400);
  });

  it("throttles repeated login failures per client and sets safe headers", async () => {
    const clientIp = "203.0.113.217";
    const loginRateLimits = new Map();
    const clientFactory = () => fakeClient({}, [], loginRateLimits);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = responseMock();
      await admin.handleAdminRequest(
        requestMock({
          method: "POST",
          url: "/api/admin/login",
          headers: {
            host: "localhost:5173",
            origin: "http://localhost:5173",
            "x-real-ip": clientIp,
            "x-forwarded-for": `198.51.100.${attempt + 1}`,
            "content-type": "application/json",
          },
          body: { password: "wrong-password" },
        }),
        response,
        env,
        clientFactory,
      );
      assert.equal(response.statusCode, 401);
    }

    const blocked = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/login",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          "x-real-ip": clientIp,
          "content-type": "application/json",
        },
        body: { password: env.ADMIN_PASSWORD },
      }),
      blocked,
      env,
      clientFactory,
    );
    assert.equal(blocked.statusCode, 429);
    assert.equal(blocked.headers["cache-control"], "no-store");
    assert.equal(blocked.headers["x-content-type-options"], "nosniff");
    assert.equal(blocked.headers["referrer-policy"], "no-referrer");
  });

  it("fails closed when the shared login rate limiter is unavailable", async () => {
    const response = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/login",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          "x-real-ip": "203.0.113.218",
          "content-type": "application/json",
        },
        body: { password: "wrong-password" },
      }),
      response,
      env,
      () => ({
        async rpc() {
          return {
            data: null,
            error: { code: "PGRST202", message: "private backend detail" },
          };
        },
      }),
    );
    assert.equal(response.statusCode, 503);
    assert.equal(response.headers["set-cookie"], undefined);
  });

  it("uses a shared fallback key for ambiguous client IP headers", async () => {
    const loginRateLimits = new Map();
    const clientFactory = () => fakeClient({}, [], loginRateLimits);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = responseMock();
      await admin.handleAdminRequest(
        requestMock({
          method: "POST",
          url: "/api/admin/login",
          headers: {
            host: "localhost:5173",
            origin: "http://localhost:5173",
            "x-real-ip": [`203.0.113.${attempt + 1}`, `198.51.100.${attempt + 1}`],
            "x-forwarded-for": `192.0.2.${attempt + 1}`,
            "content-type": "application/json",
          },
          body: { password: "wrong-password" },
        }),
        response,
        env,
        clientFactory,
      );
      assert.equal(response.statusCode, 401);
    }

    const blocked = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/login",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          "x-real-ip": ["203.0.113.99", "198.51.100.99"],
          "x-forwarded-for": "192.0.2.99",
          "content-type": "application/json",
        },
        body: { password: env.ADMIN_PASSWORD },
      }),
      blocked,
      env,
      clientFactory,
    );
    assert.equal(blocked.statusCode, 429);
  });

  it("allows only known commit fields", () => {
    const id = "550e8400-e29b-41d4-a716-446655440000";
    assert.equal(admin.isAllowedCommitChange({
      table: "projects",
      operation: "update",
      record: {
        id,
        name: "Safe project",
        visibility: "public",
        license_name: "MIT License",
        license_content: "MIT license text\n",
      },
    }), true);
    assert.equal(admin.isAllowedCommitChange({
      table: "projects",
      operation: "update",
      record: {
        id,
        name: "Safe project",
        license_name: "MIT License",
        license_content: "bad\u0000text",
      },
    }), false);
    assert.equal(admin.isAllowedCommitChange({
      table: "projects",
      operation: "update",
      record: { id, name: "Safe project", visibility: "public" },
    }), true);
    assert.equal(admin.isAllowedCommitChange({
      table: "projects",
      operation: "update",
      record: { id, name: "Safe project", is_admin: true },
    }), false);
    assert.equal(admin.isAllowedCommitChange({
      table: "project_changelogs",
      operation: "update",
      record: {
        id,
        project_id: id,
        title: "Release",
        version: "v1",
        release: "latest",
        description: { en: "Release", zh: "Release" },
        media: [],
        assets: [{
          name: "release.zip",
          url: "https://neverlabs.vercel.app/release/2026/release.zip",
          size: 123,
          contentType: "application/zip",
          provider: "b2",
          objectKey: "release/2026/release.zip",
        }],
        contributors: [],
        released_at: "2026-12-21T00:00:00Z",
        assets_provider: "b2",
        assets_migrated_at: "2026-12-21T00:00:00Z",
      },
    }), true);
    assert.equal(admin.isAllowedCommitChange({
      table: "project_changelogs",
      operation: "update",
      record: {
        id,
        project_id: id,
        title: "Release",
        version: "v1",
        release: "latest",
        description: { en: "Supabase B release", zh: "Supabase B release" },
        media: [],
        assets: [{
          name: "release.zip",
          url: "https://example.supabase.co/storage/v1/object/public/neverlabs-releases/release/2026/release.zip",
          size: 123,
          contentType: "application/zip",
          provider: "supabase-b",
          objectKey: "release/2026/release.zip",
        }],
        contributors: [],
        released_at: "2026-12-21T00:00:00Z",
        assets_provider: "supabase-b",
        assets_migrated_at: "2026-12-21T00:00:00Z",
      },
    }), true);
    assert.equal(admin.isAllowedCommitChange({
      table: "project_changelogs",
      operation: "update",
      record: {
        id,
        project_id: id,
        title: "Release",
        version: "v1",
        release: "latest",
        description: { en: "Updated description", zh: "Updated description" },
        media: [],
        assets: [],
        contributors: [],
        released_at: "2026-12-21T00:00:00Z",
      },
    }), true);
  });

  it("hashes project download passwords before commit and strips them from admin responses", async () => {
    const cookie = await adminSessionCookie();
    const calls = [];
    const client = fakeClient({
      projects: [{
        id: "550e8400-e29b-41d4-a716-446655440000",
        name: "Private Project",
        visibility: "private",
        password: "scrypt$16384$8$1$stored-salt$stored-hash",
      }, {
        id: "550e8400-e29b-41d4-a716-446655440001",
        name: "Public Project",
        visibility: "public",
        password: null,
      }],
      project_contributors: [],
    }, calls);
    const commitResponse = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/commit",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          cookie,
          "content-type": "application/json",
        },
        body: {
          changes: [{
            table: "projects",
            operation: "insert",
            record: {
              id: "550e8400-e29b-41d4-a716-446655440000",
              name: "Private Project",
              visibility: "private",
              password: "secret",
            },
          }],
          mediaPathsToDelete: [],
        },
      }),
      commitResponse,
      env,
      () => client,
    );
    assert.equal(commitResponse.statusCode, 200);
    const rpcCall = calls.find((call) =>
      call.method === "rpc" && call.name === "apply_projects_commit",
    );
    const storedPassword = rpcCall.args.p_changes[0].record.password;
    assert.equal(storedPassword.startsWith("scrypt$16384$8$1$"), true);
    assert.equal(storedPassword === "secret", false);

    const projectsResponse = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "GET",
        url: "/api/admin/projects",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          cookie,
        },
      }),
      projectsResponse,
      env,
      () => client,
    );
    assert.equal(projectsResponse.statusCode, 200);
    assert.equal(projectsResponse.headers["cache-control"], "no-store");
    assert.equal(projectsResponse.headers["cdn-cache-control"], "no-store");
    const privateProject = projectsResponse.body.find(
      (project) => project.name === "Private Project",
    );
    const publicProject = projectsResponse.body.find(
      (project) => project.name === "Public Project",
    );
    assert.equal("password" in privateProject, false);
    assert.equal(privateProject.has_password, true);
    assert.equal("password" in publicProject, false);
    assert.equal(publicProject.has_password, false);
  });

  it("maps private project password SQL rejection to a clear 400", async () => {
    const cookie = await adminSessionCookie();
    const calls = [];
    const rpcErrors = new Map([[
      "apply_projects_commit",
      { message: "Private projects need a download password" },
    ]]);
    const client = fakeClient({}, calls, new Map(), rpcErrors);
    const response = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/commit",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          cookie,
          "content-type": "application/json",
        },
        body: {
          changes: [{
            table: "projects",
            operation: "update",
            record: {
              id: "550e8400-e29b-41d4-a716-446655440000",
              name: "Private Project",
              visibility: "private",
            },
          }],
          mediaPathsToDelete: [],
        },
      }),
      response,
      env,
      () => client,
    );
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.error, "Private projects need a download password");
  });

  it("treats password mask sentinels as unchanged private project passwords", async () => {
    const cookie = await adminSessionCookie();
    const calls = [];
    const client = fakeClient({}, calls);
    const response = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/commit",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          cookie,
          "content-type": "application/json",
        },
        body: {
          changes: [{
            table: "projects",
            operation: "update",
            record: {
              id: "550e8400-e29b-41d4-a716-446655440000",
              name: "Private Project",
              visibility: "private",
              password: "********",
            },
          }],
          mediaPathsToDelete: [],
        },
      }),
      response,
      env,
      () => client,
    );
    assert.equal(response.statusCode, 200);
    const rpcCall = calls.find((call) =>
      call.method === "rpc" && call.name === "apply_projects_commit",
    );
    assert.equal("password" in rpcCall.args.p_changes[0].record, false);
  });

  it("clears a private project password when update sends null", async () => {
    const cookie = await adminSessionCookie();
    const calls = [];
    const client = fakeClient({}, calls);
    const response = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/commit",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          cookie,
          "content-type": "application/json",
        },
        body: {
          changes: [{
            table: "projects",
            operation: "update",
            record: {
              id: "550e8400-e29b-41d4-a716-446655440000",
              name: "Private Project",
              visibility: "private",
              password: null,
            },
          }],
          mediaPathsToDelete: [],
        },
      }),
      response,
      env,
      () => client,
    );
    assert.equal(response.statusCode, 200);
    const rpcCall = calls.find((call) =>
      call.method === "rpc" && call.name === "apply_projects_commit",
    );
    assert.equal(rpcCall.args.p_changes[0].record.password, null);
  });

  it("drops legacy license fields and normalizes license pairs", async () => {
    const cookie = await adminSessionCookie();
    const calls = [];
    const client = fakeClient({}, calls);
    const response = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/commit",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          cookie,
          "content-type": "application/json",
        },
        body: {
          changes: [{
            table: "projects",
            operation: "update",
            record: {
              id: "550e8400-e29b-41d4-a716-446655440000",
              name: "Safe project",
              license_name: "MIT License",
              license_content: "line 1\nline 2\r\n\tindented",
              license_file_name: "LICENSE",
              license_url: "https://cdn.example/legacy",
            },
          }],
          mediaPathsToDelete: [],
        },
      }),
      response,
      env,
      () => client,
    );
    assert.equal(response.statusCode, 200);
    const rpcCall = calls.find((call) =>
      call.method === "rpc" && call.name === "apply_projects_commit",
    );
    const record = rpcCall.args.p_changes[0].record;
    assert.equal("license_file_name" in record, false);
    assert.equal("license_url" in record, false);
    assert.equal(record.license_content.includes("\n"), true);

    const deleteLicenseResponse = responseMock();
    await admin.handleAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/admin/commit",
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          cookie,
          "content-type": "application/json",
        },
        body: {
          changes: [{
            table: "projects",
            operation: "update",
            record: {
              id: "550e8400-e29b-41d4-a716-446655440000",
              name: "Safe project",
              license_name: null,
              license_content: null,
            },
          }],
          mediaPathsToDelete: [],
        },
      }),
      deleteLicenseResponse,
      env,
      () => client,
    );
    assert.equal(deleteLicenseResponse.statusCode, 200);
  });

  it("returns explicit client errors for malformed and oversized JSON", async () => {
    await assert.rejects(
      admin.readJsonBody(requestMock({ body: "{" })),
      (error) => error.status === 400,
    );
    await assert.rejects(
      admin.readJsonBody(requestMock({ body: "x".repeat(4 * 1024 * 1024 + 1) })),
      (error) => error.status === 413,
    );
  });
});

describe("public data and validation boundaries", () => {
  it("accepts only canonical blog slugs and allowlisted post fields", () => {
    assert.equal(blog.isValidBlogSlug("safe-post-2"), true);
    assert.equal(blog.isValidBlogSlug("../draft"), false);
    assert.equal(blog.isValidBlogSlug("Uppercase"), false);
    assert.equal(blog.getBlogInputError({ status: "published", is_admin: true }), "Unexpected fields are not allowed.");
    assert.equal(blog.getBlogInputError({
      title: { en: "Valid", zh: "有效", internal: "hidden" },
    }), '"title" must contain English and Chinese strings.');
  });

  it("rejects malformed public blog slugs before database access", async () => {
    const response = responseMock();
    let clientCreated = false;
    await blog.handlePublicBlogRequest(
      requestMock({
        method: "GET",
        url: "/api/blog?slug=../draft",
        headers: { host: "localhost" },
      }),
      response,
      env,
      () => {
        clientCreated = true;
        return fakeClient({});
      },
    );
    assert.equal(response.statusCode, 400);
    assert.equal(clientCreated, false);
  });

  it("exposes only published public fields while an authenticated admin can list drafts", async () => {
    const posts = [
      {
        id: "published-id",
        slug: "published-post",
        title: { en: "Published", zh: "已发布" },
        excerpt: { en: "", zh: "" },
        content: { en: "Public", zh: "公开" },
        tags: [],
        cover_image: null,
        status: "published",
        featured: false,
        published_at: "2026-01-01T00:00:00.000Z",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
        internal_note: "must not leak",
      },
      {
        id: "draft-id",
        slug: "draft-post",
        title: { en: "Draft", zh: "草稿" },
        excerpt: { en: "", zh: "" },
        content: { en: "Private", zh: "私密" },
        tags: [],
        cover_image: null,
        status: "draft",
        featured: false,
        published_at: null,
        created_at: "2026-01-02T00:00:00.000Z",
        updated_at: "2026-01-02T00:00:00.000Z",
        internal_note: "must not leak",
      },
    ];
    const client = fakeClient({ blog_posts: posts });
    const publicResponse = responseMock();
    await blog.handlePublicBlogRequest(
      requestMock({ method: "GET", url: "/api/blog", headers: { host: "localhost" } }),
      publicResponse,
      env,
      () => client,
    );
    assert.equal(publicResponse.statusCode, 200);
    assert.equal(
      publicResponse.headers["cache-control"],
      "public, s-maxage=300, stale-while-revalidate=600",
    );
    assert.deepEqual(publicResponse.body.map((post) => post.slug), ["published-post"]);
    assert.equal("status" in publicResponse.body[0], false);
    assert.equal("updated_at" in publicResponse.body[0], false);
    assert.equal("internal_note" in publicResponse.body[0], false);

    const publicDetailResponse = responseMock();
    await blog.handlePublicBlogRequest(
      requestMock({
        method: "GET",
        url: "/api/blog?slug=published-post",
        headers: { host: "localhost" },
      }),
      publicDetailResponse,
      env,
      () => client,
    );
    assert.equal(publicDetailResponse.statusCode, 200);
    assert.equal(
      publicDetailResponse.headers["cache-control"],
      "public, s-maxage=600, stale-while-revalidate=1200",
    );

    const cookie = await adminSessionCookie();
    const adminResponse = responseMock();
    await blog.handleBlogAdminRequest(
      requestMock({
        url: "/api/admin/blog",
        headers: { host: "localhost:5173", cookie },
      }),
      adminResponse,
      env,
      () => client,
    );
    assert.deepEqual(
      adminResponse.body.map((post) => post.slug).sort(),
      ["draft-post", "published-post"],
    );
    assert.equal(adminResponse.headers["cache-control"], "no-store");
  });

  it("preserves custom blog publish times and defaults published null times to now", async () => {
    const cookie = await adminSessionCookie();
    const requestBlog = async (method, url, body, rows = []) => {
      const response = responseMock();
      await blog.handleBlogAdminRequest(
        requestMock({
          method,
          url,
          headers: {
            host: "localhost:5173",
            origin: "http://localhost:5173",
            cookie,
            "content-type": "application/json",
          },
          body,
        }),
        response,
        env,
        () => fakeClient({ blog_posts: rows }),
      );
      return response;
    };

    const customDraftTime = "2026-04-03T10:15:00+02:00";
    const customDraft = await requestBlog("POST", "/api/admin/blog", {
      slug: "custom-draft-time",
      status: "draft",
      published_at: customDraftTime,
    });
    assert.equal(customDraft.statusCode, 201);
    assert.equal(customDraft.body.published_at, "2026-04-03T08:15:00.000Z");

    const customPublishedTime = "2026-05-04T11:30:00.000Z";
    const customPublished = await requestBlog("POST", "/api/admin/blog", {
      slug: "custom-published-time",
      status: "published",
      published_at: customPublishedTime,
    });
    assert.equal(customPublished.statusCode, 201);
    assert.equal(customPublished.body.published_at, customPublishedTime);

    const fallbackCreateStart = Date.now();
    const fallbackCreate = await requestBlog("POST", "/api/admin/blog", {
      slug: "published-time-fallback",
      status: "published",
      published_at: null,
    });
    const fallbackCreateEnd = Date.now();
    assert.equal(fallbackCreate.statusCode, 201);
    assert.ok(
      Date.parse(fallbackCreate.body.published_at) >= fallbackCreateStart &&
      Date.parse(fallbackCreate.body.published_at) <= fallbackCreateEnd,
    );

    const omittedCreateStart = Date.now();
    const omittedCreate = await requestBlog("POST", "/api/admin/blog", {
      slug: "published-time-omitted",
      status: "published",
    });
    const omittedCreateEnd = Date.now();
    assert.equal(omittedCreate.statusCode, 201);
    assert.ok(
      Date.parse(omittedCreate.body.published_at) >= omittedCreateStart &&
      Date.parse(omittedCreate.body.published_at) <= omittedCreateEnd,
    );

    const postId = "550e8400-e29b-41d4-a716-446655440000";
    const customUpdateTime = "2026-06-05T12:45:00.000Z";
    const customUpdate = await requestBlog(
      "PUT",
      `/api/admin/blog?id=${postId}`,
      { status: "published", published_at: customUpdateTime },
      [{ id: postId, status: "draft", published_at: null }],
    );
    assert.equal(customUpdate.statusCode, 200);
    assert.equal(customUpdate.body.published_at, customUpdateTime);

    const fallbackUpdateStart = Date.now();
    const fallbackUpdate = await requestBlog(
      "PUT",
      `/api/admin/blog?id=${postId}`,
      { published_at: null },
      [{ id: postId, status: "published", published_at: customUpdateTime }],
    );
    const fallbackUpdateEnd = Date.now();
    assert.equal(fallbackUpdate.statusCode, 200);
    assert.ok(
      Date.parse(fallbackUpdate.body.published_at) >= fallbackUpdateStart &&
      Date.parse(fallbackUpdate.body.published_at) <= fallbackUpdateEnd,
    );

    const fallbackOnPublishStart = Date.now();
    const fallbackOnPublish = await requestBlog(
      "PUT",
      `/api/admin/blog?id=${postId}`,
      { status: "published" },
      [{ id: postId, status: "draft", published_at: null }],
    );
    const fallbackOnPublishEnd = Date.now();
    assert.equal(fallbackOnPublish.statusCode, 200);
    assert.ok(
      Date.parse(fallbackOnPublish.body.published_at) >= fallbackOnPublishStart &&
      Date.parse(fallbackOnPublish.body.published_at) <= fallbackOnPublishEnd,
    );

    const fallbackExistingPublishedStart = Date.now();
    const fallbackExistingPublished = await requestBlog(
      "PUT",
      `/api/admin/blog?id=${postId}`,
      { featured: true },
      [{ id: postId, status: "published", published_at: null }],
    );
    const fallbackExistingPublishedEnd = Date.now();
    assert.equal(fallbackExistingPublished.statusCode, 200);
    assert.ok(
      Date.parse(fallbackExistingPublished.body.published_at) >= fallbackExistingPublishedStart &&
      Date.parse(fallbackExistingPublished.body.published_at) <= fallbackExistingPublishedEnd,
    );

    const invalidLocalTimestamp = await requestBlog("POST", "/api/admin/blog", {
      slug: "invalid-local-time",
      status: "published",
      published_at: "2026-12-10T09:30",
    });
    assert.equal(invalidLocalTimestamp.statusCode, 422);

    const invalidCalendarDate = await requestBlog("POST", "/api/admin/blog", {
      slug: "invalid-calendar-date",
      status: "published",
      published_at: "2026-02-31T09:30:00Z",
    });
    assert.equal(invalidCalendarDate.statusCode, 422);
  });

  it("deletes only Supabase blog covers after the row is removed", async () => {
    const cookie = await adminSessionCookie();
    const id = "550e8400-e29b-41d4-a716-446655440000";
    const coverKey = "admin/2026/blog-cover.webp";
    const rows = {
      blog_posts: [{
        id,
        cover_image: `https://supabase.example/storage/v1/object/public/project-media/${coverKey}`,
      }],
    };
    const client = fakeClient(rows);
    const response = responseMock();
    await blog.handleBlogAdminRequest(
      requestMock({
        method: "DELETE",
        url: `/api/admin/blog?id=${id}`,
        headers: {
          host: "localhost:5173",
          origin: "http://localhost:5173",
          cookie,
        },
      }),
      response,
      { ...env, SUPABASE_URL: "https://supabase.example" },
      () => client,
    );

    assert.equal(response.statusCode, 200);
    assert.deepEqual(rows.blog_posts, []);
    assert.deepEqual(response.body.cleanedStorage, [{
      target: "media",
      bucket: "project-media",
      objectKey: coverKey,
    }]);
    assert.equal(rows.pending_storage_cleanup[0].status, "resolved");
  });

  it("includes public and private projects in listings and detail lookups", async () => {
    const projectRows = [
      {
        id: "public-id",
        name: "Public",
        visibility: "public",
        footer_pin_order: 1,
        description: { en: "", zh: "" },
        license_name: "MIT License",
        license_content: "secret license text",
      },
      {
        id: "private-id",
        name: "Private Project",
        visibility: "private",
        footer_pin_order: null,
        description: { en: "", zh: "" },
      },
    ];
    const client = fakeClient({
      projects: projectRows,
      project_changelogs: [],
      project_contributors: [],
    });
    const listResponse = responseMock();
    await projects.handleProjectsRequest(
      requestMock({ url: "/api/projects" }),
      listResponse,
      env,
      () => client,
    );
    assert.equal(listResponse.statusCode, 200);
    assert.equal(
      listResponse.headers["cache-control"],
      "no-store, no-cache, must-revalidate",
    );
    assert.equal(listResponse.headers["cdn-cache-control"], "no-store");
    assert.deepEqual(
      listResponse.body.map((project) => project.name),
      ["Public", "Private Project"],
    );
    assert.equal("license_content" in listResponse.body[0], false);
    assert.equal("license_file_name" in listResponse.body[0], false);
    assert.equal("license_url" in listResponse.body[0], false);
    assert.equal(listResponse.body[0].license_name, "MIT License");

    const pinnedResponse = responseMock();
    await projects.handleProjectsRequest(
      requestMock({ url: "/api/projects?footer=pinned" }),
      pinnedResponse,
      env,
      () => client,
    );
    assert.equal(pinnedResponse.statusCode, 200);
    assert.deepEqual(pinnedResponse.body, [
      { id: "public-id", name: "Public", footer_pin_order: 1 },
    ]);

    const detailResponse = responseMock();
    await projects.handleProjectsRequest(
      requestMock({ url: "/api/projects?name=private-project" }),
      detailResponse,
      env,
      () => client,
    );
    assert.equal(detailResponse.statusCode, 200);
    assert.equal(
      detailResponse.headers["cache-control"],
      "no-store, no-cache, must-revalidate",
    );
    assert.equal(detailResponse.headers["cdn-cache-control"], "no-store");
    assert.equal(detailResponse.body.name, "Private Project");

    const malformedResponse = responseMock();
    await projects.handleProjectsRequest(
      requestMock({ url: "/api/projects?name=../private-project" }),
      malformedResponse,
      env,
      () => client,
    );
    assert.equal(malformedResponse.statusCode, 400);

    const missingResponse = responseMock();
    await projects.handleProjectsRequest(
      requestMock({ url: "/api/projects?name=does-not-exist" }),
      missingResponse,
      env,
      () => client,
    );
    assert.equal(missingResponse.statusCode, 404);
    assert.equal(missingResponse.headers["cache-control"], "no-store");
  });

  it("renders private project previews and still returns 404 for missing projects", async () => {
    const client = fakeClient({
      projects: [
        {
          name: "Private Project",
          visibility: "private",
          description: { en: "Hidden", zh: "隐藏" },
          primary_media: null,
        },
      ],
    });
    const response = responseMock();
    await projectPreview.handleProjectPreviewRequest(
      {
        method: "GET",
        url: "/api/project-preview?lang=en&name=Private%20Project",
        headers: { host: "localhost:5173" },
      },
      response,
      env,
      () => client,
    );
    assert.equal(response.statusCode, 200);
    assert.equal(
      response.headers["cache-control"],
      "public, s-maxage=600, stale-while-revalidate=1200",
    );
    assert.match(response.body, /Private Project/);
    assert.match(response.body, /Hidden/);
    assert.match(response.body, /\/api\/og\?type=project&amp;id=Private-Project/);

    const malformedResponse = responseMock();
    await projectPreview.handleProjectPreviewRequest(
      {
        method: "GET",
        url: "/api/project-preview?lang=en&name=../private-project",
        headers: { host: "localhost:5173" },
      },
      malformedResponse,
      env,
      () => client,
    );
    assert.equal(malformedResponse.statusCode, 400);

    const missingResponse = responseMock();
    await projectPreview.handleProjectPreviewRequest(
      {
        method: "GET",
        url: "/api/project-preview?lang=en&name=does-not-exist",
        headers: { host: "localhost:5173" },
      },
      missingResponse,
      env,
      () => client,
    );
    assert.equal(missingResponse.statusCode, 404);
    assert.equal(missingResponse.headers["cache-control"], "no-store");
  });

  it("renders project previews from rewritten paths without query parameters", async () => {
    const client = fakeClient({
      projects: [
        {
          name: "Sara",
          visibility: "public",
          description: { en: "Sara English", zh: "Sara 中文" },
          primary_media: "https://cdn.example/sara.png",
        },
      ],
    });
    const response = responseMock();
    await projectPreview.handleProjectPreviewRequest(
      {
        method: "GET",
        url: "/en/projects/Sara",
        headers: { host: "localhost:5173" },
      },
      response,
      env,
      () => client,
    );

    assert.equal(response.statusCode, 200);
    assert.ok(response.body.includes(
      '<meta property="og:title" content="neverlabs - Sara" />',
    ));
    assert.match(response.body, /Sara English/);
    assert.match(
      response.body,
      /property="og:image" content="http:\/\/localhost:5173\/api\/og\?type=project&amp;id=Sara"/,
    );
  });

  it("redirects OG image requests to project and blog media or the default logo", async () => {
    const client = fakeClient({
      projects: [
        {
          name: "Sara",
          visibility: "public",
          primary_media: "https://cdn.example/sara.png",
        },
      ],
      blog_posts: [
        {
          slug: "hello-world",
          status: "published",
          cover_image: "https://cdn.example/hello.png",
        },
      ],
    });

    const projectResponse = responseMock();
    await ogImage.handleOgImageRequest(
      { method: "GET", url: "/api/og?type=project&id=Sara" },
      projectResponse,
      env,
      () => client,
    );
    assert.equal(projectResponse.statusCode, 302);
    assert.equal(projectResponse.headers.location, "https://cdn.example/sara.png");

    const blogResponse = responseMock();
    await ogImage.handleOgImageRequest(
      { method: "GET", url: "/api/og?type=blog&id=hello-world" },
      blogResponse,
      env,
      () => client,
    );
    assert.equal(blogResponse.statusCode, 302);
    assert.equal(blogResponse.headers.location, "https://cdn.example/hello.png");

    const fallbackResponse = responseMock();
    await ogImage.handleOgImageRequest(
      { method: "GET", url: "/api/og?type=blog&id=missing" },
      fallbackResponse,
      env,
      () => client,
    );
    assert.equal(fallbackResponse.statusCode, 302);
    assert.equal(fallbackResponse.headers.location, "/images/og-preview.png");
  });

  it("renders dynamic blog meta previews with the OG image endpoint", async () => {
    const client = fakeClient({
      blog_posts: [
        {
          slug: "hello-world",
          status: "published",
          title: { en: "Hello World", zh: "你好世界" },
          excerpt: { en: "An English excerpt.", zh: "中文摘要。" },
          content: { en: "", zh: "" },
          cover_image: "https://cdn.example/hello.png",
        },
      ],
    });
    const response = responseMock();
    await metaPreview.handleMetaPreviewRequest(
      {
        method: "GET",
        url: "/api/meta?lang=en&type=blog&id=hello-world",
        headers: { host: "localhost:5173" },
      },
      response,
      env,
      () => client,
    );

    assert.equal(response.statusCode, 200);
    assert.match(
      response.body,
      /property="og:image" content="http:\/\/localhost:5173\/api\/og\?type=blog&amp;id=hello-world"/,
    );
  });

  it("creates, lists, serves, and deletes ephemeral shares", async () => {
    const cookie = await adminSessionCookie();
    const id = "550e8400-e29b-41d4-a716-446655440000";
    const expiredId = "550e8400-e29b-41d4-a716-446655440003";
    const client = fakeClient({
      share: [
        {
          id: expiredId,
          title: "Old expired share",
          files: [],
          expires_at: "2000-01-01T00:00:00.000Z",
          created_at: "2000-01-01T00:00:00.000Z",
        },
      ],
    });
    const deletedPaths = [];
    const createResponse = responseMock();
    await shareHandler.handleSharesAdminRequest(
      requestMock({
        method: "POST",
        url: "/api/shares",
        headers: { cookie },
        body: {
          id,
          title: "Temporary files",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          files: [{
            name: "hello.txt",
            url: "https://storage.example/hello.txt",
            size: 5,
            contentType: "text/plain",
            path: `share/${id}/hello.txt`,
          }],
        },
      }),
      createResponse,
      env,
      () => client,
    );
    assert.equal(createResponse.statusCode, 201);

    const listResponse = responseMock();
    await shareHandler.handleSharesAdminRequest(
      requestMock({
        method: "GET",
        url: "/api/shares",
        headers: { cookie },
      }),
      listResponse,
      env,
      () => client,
    );
    assert.equal(listResponse.statusCode, 200);
    assert.ok(listResponse.body.some((share) => share.title === "Temporary files"));

    const publicResponse = responseMock();
    await shareHandler.handlePublicShareRequest(
      requestMock({ url: `/api/share?id=${id}` }),
      publicResponse,
      env,
      () => client,
    );
    assert.equal(publicResponse.statusCode, 200);
    assert.equal(publicResponse.body.title, "Temporary files");

    const fileResponse = responseMock();
    await shareHandler.handlePublicShareRequest(
      requestMock({ url: `/api/share?id=${id}&file=hello.txt` }),
      fileResponse,
      env,
      () => client,
    );
    assert.equal(fileResponse.statusCode, 302);
    assert.equal(fileResponse.headers.location, "https://storage.example/hello.txt");

    const deleteResponse = responseMock();
    await shareHandler.handleSharesAdminRequest(
      requestMock({
        method: "DELETE",
        url: `/api/shares?id=${id}`,
        headers: { cookie },
      }),
      deleteResponse,
      env,
      () => client,
      async (paths) => deletedPaths.push(...paths),
    );
    assert.equal(deleteResponse.statusCode, 200);
    assert.deepEqual(deletedPaths, [`share/${id}/hello.txt`]);
  });

  it("returns 404 for expired or missing public shares", async () => {
    const id = "550e8400-e29b-41d4-a716-446655440001";
    const deletedPaths = [];
    const client = fakeClient({
      share: [{
        id,
        title: "Expired",
        files: [{
          name: "expired.txt",
          url: "https://storage.example/expired.txt",
          size: 7,
          contentType: "text/plain",
          path: `share/${id}/expired.txt`,
        }],
        expires_at: "2000-01-01T00:00:00.000Z",
        created_at: "2000-01-01T00:00:00.000Z",
      }],
    });
    const response = responseMock();
    await shareHandler.handlePublicShareRequest(
      requestMock({ url: `/api/share?id=${id}` }),
      response,
      env,
      () => client,
      async (paths) => deletedPaths.push(...paths),
    );
    assert.equal(response.statusCode, 404);
    assert.deepEqual(deletedPaths, [`share/${id}/expired.txt`]);
  });

  it("cleans expired shares and their storage objects", async () => {
    const id = "550e8400-e29b-41d4-a716-446655440002";
    const deletedPaths = [];
    const client = fakeClient({
      share: [{
        id,
        title: "Expired",
        files: [{
          name: "old.txt",
          url: "https://storage.example/old.txt",
          size: 3,
          contentType: "text/plain",
          path: `share/${id}/old.txt`,
        }],
        expires_at: "2000-01-01T00:00:00.000Z",
        created_at: "2000-01-01T00:00:00.000Z",
      }],
    });
    const response = responseMock();
    await shareCleanup.handleShareCleanupRequest(
      requestMock({
        url: "/api/share-cleanup",
        headers: { authorization: `Bearer ${env.CRON_SECRET}` },
      }),
      response,
      env,
      async (paths) => deletedPaths.push(...paths),
      () => client,
    );
    assert.equal(response.statusCode, 200);
    assert.deepEqual(deletedPaths, [`share/${id}/old.txt`]);
  });

  it("renders blog meta previews from rewritten paths with published title and excerpt", async () => {
    const client = fakeClient({
      blog_posts: [
        {
          slug: "hello-world",
          status: "published",
          title: { en: "Hello World", zh: "你好世界" },
          excerpt: { en: "An English excerpt.", zh: "中文摘要。" },
          content: { en: "", zh: "" },
          cover_image: "https://cdn.example/hello.png",
        },
      ],
    });
    const response = responseMock();
    await metaPreview.handleMetaPreviewRequest(
      {
        method: "GET",
        url: "/en/blog/hello-world",
        headers: { host: "localhost:5173" },
      },
      response,
      env,
      () => client,
    );

    assert.equal(response.statusCode, 200);
    assert.match(response.body, /<title>Hello World<\/title>/);
    assert.match(response.body, /property="og:title" content="Hello World"/);
    assert.match(response.body, /property="og:description" content="An English excerpt\."/);
    assert.match(
      response.body,
      /property="og:image" content="http:\/\/localhost:5173\/api\/og\?type=blog&amp;id=hello-world"/,
    );
  });

  it("serves portfolio media for private projects but keeps release archives public-only", async () => {
    const client = fakeClient({
      projects: [
        {
          id: "private-project-id",
          name: "Private Project",
          visibility: "private",
          primary_media: "https://cdn.example/cover.png",
          media: ["https://cdn.example/gallery.webp"],
        },
        {
          id: "public-project-id",
          name: "Public Project",
          visibility: "public",
          primary_media: "https://cdn.example/public-cover.png",
          media: [],
        },
      ],
      project_changelogs: [{
        project_id: "private-project-id",
        version: "v1.0",
        assets: [{
          name: "private.zip",
          url: "https://cdn.example/private.zip",
          contentType: "application/zip",
        }],
      }],
    });
    const originalFetch = globalThis.fetch;
    const fetchedUrls = [];
    globalThis.fetch = async (input) => {
      fetchedUrls.push(String(input));
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };

    try {
      const response = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/projects/private-project/archive/public/media/cover.png",
          headers: { host: "localhost" },
        }),
        response,
        env,
        () => client,
      );
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers["cache-control"], "public, max-age=300");
      assert.deepEqual([...response.body], [1, 2, 3]);
      assert.deepEqual(fetchedUrls, ["https://cdn.example/cover.png"]);

      const privateGalleryResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/projects/private-project/archive/public/media/gallery.webp",
          headers: { host: "localhost" },
        }),
        privateGalleryResponse,
        env,
        () => client,
      );
      assert.equal(privateGalleryResponse.statusCode, 200);
      assert.deepEqual(fetchedUrls, [
        "https://cdn.example/cover.png",
        "https://cdn.example/gallery.webp",
      ]);

      const publicMediaResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/projects/public-project/archive/public/media/public-cover.png",
          headers: { host: "localhost" },
        }),
        publicMediaResponse,
        env,
        () => client,
      );
      assert.equal(publicMediaResponse.statusCode, 200);
      assert.equal(publicMediaResponse.headers["cache-control"], "public, max-age=300");
      assert.deepEqual(fetchedUrls, [
        "https://cdn.example/cover.png",
        "https://cdn.example/gallery.webp",
        "https://cdn.example/public-cover.png",
      ]);

      const privateReleaseResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/projects/private-project/archive/public/release/v1.0/private.zip",
          headers: { host: "localhost" },
        }),
        privateReleaseResponse,
        env,
        () => client,
      );
      assert.equal(privateReleaseResponse.statusCode, 403);
      assert.equal(privateReleaseResponse.headers["cache-control"], "private, no-store");
      assert.deepEqual(fetchedUrls, [
        "https://cdn.example/cover.png",
        "https://cdn.example/gallery.webp",
        "https://cdn.example/public-cover.png",
      ]);

      const traversalResponse = responseMock();
      let clientCreated = false;
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/projects/private-project/archive/public/media/%2F..%2Fsecret.png",
          headers: { host: "localhost" },
        }),
        traversalResponse,
        env,
        () => {
          clientCreated = true;
          return client;
        },
      );
      assert.equal(traversalResponse.statusCode, 400);
      assert.equal(clientCreated, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("requires private release passwords and accepts a 60-second session", async () => {
    const hash = await projectPassword.hashProjectPassword("secret");
    assert.equal(hash.startsWith("scrypt$16384$8$1$"), true);
    assert.equal(hash === "secret", false);
    assert.equal(await projectPassword.verifyProjectPassword("secret", hash), true);
    assert.equal(await projectPassword.verifyProjectPassword("wrong", hash), false);

    const client = fakeClient({
      projects: [{
        id: "public-project-id",
        name: "Public Project",
        visibility: "public",
        license_name: "MIT License",
        license_content: "MIT license text\n",
      }, {
        id: "private-project-id",
        name: "Private Project",
        visibility: "private",
        password: hash,
        license_name: "MIT License",
        license_content: "private license text\n",
      }, {
        id: "unconfigured-project-id",
        name: "Unconfigured Project",
        visibility: "private",
        password: null,
      }],
      project_changelogs: [{
        project_id: "private-project-id",
        version: "v1.0",
        released_at: "2026-01-01T00:00:00Z",
        assets: [{
          name: "private.zip",
          url: "https://cdn.example/private.zip",
          contentType: "application/zip",
        }],
      }, {
        project_id: "private-project-id",
        version: "v2.0",
        released_at: "2026-02-01T00:00:00Z",
        assets: [{
          name: "latest.zip",
          url: "https://cdn.example/latest.zip",
          contentType: "application/zip",
        }],
      }, {
        project_id: "public-project-id",
        version: "v1.0",
        released_at: "2026-01-01T00:00:00Z",
        assets: [{
          name: "public.zip",
          url: "https://cdn.example/public.zip",
          contentType: "application/zip",
        }],
      }],
    });
    const originalFetch = globalThis.fetch;
    const fetchedUrls = [];
    globalThis.fetch = async (input) => {
      fetchedUrls.push(String(input));
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };

    try {
      const publicResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/public-project/releases/v1.0/download/public.zip",
          headers: { host: "localhost" },
        }),
        publicResponse,
        env,
        () => client,
      );
      assert.equal(publicResponse.statusCode, 200);

      const publicLicenseResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/public-project/license",
          headers: { host: "localhost" },
        }),
        publicLicenseResponse,
        env,
        () => client,
      );
      assert.equal(publicLicenseResponse.statusCode, 200);
      assert.equal(publicLicenseResponse.headers["content-type"], "text/plain; charset=utf-8");
      assert.equal(
        new TextDecoder().decode(publicLicenseResponse.body),
        "MIT license text\n",
      );
      assert.match(
        publicLicenseResponse.headers["content-disposition"],
        /filename="LICENSE"/,
      );
      assert.doesNotMatch(
        publicLicenseResponse.headers["content-disposition"],
        /LICENSE\.txt/i,
      );

      const publicAllResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/public-project/releases/v1.0/download",
          headers: { host: "localhost" },
        }),
        publicAllResponse,
        env,
        () => client,
      );
      assert.equal(publicAllResponse.statusCode, 200);
      assert.equal(publicAllResponse.headers["content-type"], "application/zip");
      assert.match(
        publicAllResponse.headers["content-disposition"],
        /Public-Project-v1\.0-assets\.zip/,
      );
      const publicZip = await JSZip.loadAsync(publicAllResponse.body);
      assert.equal(await publicZip.file("public.zip").async("string"), "\u0001\u0002\u0003");

      const missingPasswordResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/releases/v1.0/download/private.zip",
          headers: { host: "localhost" },
        }),
        missingPasswordResponse,
        env,
        () => client,
      );
      assert.equal(missingPasswordResponse.statusCode, 401);
      assert.equal(missingPasswordResponse.body.error, "Release password required.");

      const privateLicenseResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/license",
          headers: { host: "localhost" },
        }),
        privateLicenseResponse,
        env,
        () => client,
      );
      assert.equal(privateLicenseResponse.statusCode, 401);
      assert.equal(privateLicenseResponse.body.error, "Release password required.");

      const missingPasswordAllResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/releases/latest/download/",
          headers: { host: "localhost" },
        }),
        missingPasswordAllResponse,
        env,
        () => client,
      );
      assert.equal(missingPasswordAllResponse.statusCode, 401);
      assert.equal(missingPasswordAllResponse.body.error, "Release password required.");

      const wrongPasswordResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/releases/v1.0/download/private.zip",
          headers: {
            host: "localhost",
            "x-download-password": "wrong",
          },
        }),
        wrongPasswordResponse,
        env,
        () => client,
      );
      assert.equal(wrongPasswordResponse.statusCode, 401);
      assert.equal(wrongPasswordResponse.body.error, "Invalid release password.");

      const passwordResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/releases/v1.0/download/private.zip",
          headers: {
            host: "localhost",
            "x-download-password": "secret",
          },
        }),
        passwordResponse,
        env,
        () => client,
      );
      assert.equal(passwordResponse.statusCode, 200);
      assert.match(passwordResponse.headers["set-cookie"], /HttpOnly/);
      assert.match(passwordResponse.headers["set-cookie"], /SameSite=Lax/);
      assert.match(passwordResponse.headers["set-cookie"], /Max-Age=60/);
      assert.equal(passwordResponse.headers["cache-control"], "private, no-store");
      assert.equal(passwordResponse.headers.vary, "Cookie");

      const privateLicensePasswordResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/license",
          headers: {
            host: "localhost",
            "x-download-password": "secret",
          },
        }),
        privateLicensePasswordResponse,
        env,
        () => client,
      );
      assert.equal(privateLicensePasswordResponse.statusCode, 200);
      assert.match(privateLicensePasswordResponse.headers["set-cookie"], /HttpOnly/);
      assert.match(privateLicensePasswordResponse.headers["set-cookie"], /Max-Age=60/);
      assert.equal(
        new TextDecoder().decode(privateLicensePasswordResponse.body),
        "private license text\n",
      );

      const passwordAllResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/releases/latest/download/",
          headers: {
            host: "localhost",
            "x-download-password": "secret",
          },
        }),
        passwordAllResponse,
        env,
        () => client,
      );
      assert.equal(passwordAllResponse.statusCode, 200);
      assert.equal(passwordAllResponse.headers["content-type"], "application/zip");
      assert.equal(passwordAllResponse.headers["cache-control"], "private, no-store");
      assert.equal(passwordAllResponse.headers.vary, "Cookie");
      assert.match(
        passwordAllResponse.headers["content-disposition"],
        /Private-Project-latest-assets\.zip/,
      );
      const privateZip = await JSZip.loadAsync(passwordAllResponse.body);
      assert.equal(await privateZip.file("latest.zip").async("string"), "\u0001\u0002\u0003");

      const cookie = passwordResponse.headers["set-cookie"].split(";")[0];
      const cookieResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/releases/v1.0/download/private.zip",
          headers: { host: "localhost", cookie },
        }),
        cookieResponse,
        env,
        () => client,
      );
      assert.equal(cookieResponse.statusCode, 200);

      const expiredAt = Math.floor(Date.now() / 1000) - 1;
      const expiredSignature = createHmac("sha256", env.ADMIN_SESSION_SECRET)
        .update(`release-download:private-project-id:${expiredAt}`)
        .digest("base64url");
      const expiredCookieResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/releases/v1.0/download/private.zip",
          headers: {
            host: "localhost",
            cookie: `${expiredAt}.private-project-id.${expiredSignature}`,
          },
        }),
        expiredCookieResponse,
        env,
        () => client,
      );
      assert.equal(expiredCookieResponse.statusCode, 401);

      const latestMissingPasswordResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/releases/latest/download/latest.zip",
          headers: { host: "localhost" },
        }),
        latestMissingPasswordResponse,
        env,
        () => client,
      );
      assert.equal(latestMissingPasswordResponse.statusCode, 401);

      const latestPasswordResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/releases/latest/download/latest.zip",
          headers: {
            host: "localhost",
            "x-download-password": "secret",
          },
        }),
        latestPasswordResponse,
        env,
        () => client,
      );
      assert.equal(latestPasswordResponse.statusCode, 200);

      const unconfiguredResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/unconfigured-project/releases/v1.0/download/missing.zip",
          headers: { host: "localhost" },
        }),
        unconfiguredResponse,
        env,
        () => client,
      );
      assert.equal(unconfiguredResponse.statusCode, 403);
      assert.equal(unconfiguredResponse.body.error, "Release access is not configured.");
      const invalidSecretResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/private-project/releases/v1.0/download/private.zip",
          headers: { host: "localhost" },
        }),
        invalidSecretResponse,
        { ...env, ADMIN_SESSION_SECRET: "short" },
        () => client,
      );
      assert.equal(invalidSecretResponse.statusCode, 503);
      assert.equal(
        invalidSecretResponse.body.error,
        "Release access is temporarily unavailable.",
      );
      assert.deepEqual(fetchedUrls, [
        "https://cdn.example/public.zip",
        "https://cdn.example/public.zip",
        "https://cdn.example/private.zip",
        "https://cdn.example/latest.zip",
        "https://cdn.example/private.zip",
        "https://cdn.example/latest.zip",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("supports the new and legacy release paths and resolves latest", async () => {
    const client = fakeClient({
      projects: [{
        id: "public-project-id",
        name: "Public Project",
        visibility: "public",
      }],
      project_changelogs: [{
        project_id: "public-project-id",
        version: "v1.0",
        released_at: "2026-01-01T00:00:00Z",
        assets: [{
          name: "v1.zip",
          url: "https://cdn.example/v1.zip",
          contentType: "application/zip",
        }],
      }, {
        project_id: "public-project-id",
        version: "v2.0",
        released_at: "2026-02-01T00:00:00Z",
        assets: [{
          name: "shared.zip",
          url: "https://cdn.example/v2-shared.zip",
          contentType: "application/zip",
        }],
      }, {
        project_id: "public-project-id",
        version: "v3.0",
        released_at: "2026-03-01T00:00:00Z",
        assets: [{
          name: "shared.zip",
          url: "https://cdn.example/v3-shared.zip",
          contentType: "application/zip",
        }],
      }],
    });
    const originalFetch = globalThis.fetch;
    const fetchedUrls = [];
    globalThis.fetch = async (input) => {
      fetchedUrls.push(String(input));
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };

    try {
      assert.equal(
        projectSlug.releaseAssetPath("Public Project", "v1.0", "v1.zip"),
        "/archive/projects/Public-Project/releases/v1.0/download/v1.zip",
      );
      assert.equal(
        projectSlug.releaseAllAssetsPath("Public Project", "latest"),
        "/archive/projects/Public-Project/releases/latest/download/",
      );

      const newPathResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/public-project/releases/v1.0/download/v1.zip",
          headers: { host: "localhost" },
        }),
        newPathResponse,
        env,
        () => client,
      );
      assert.equal(newPathResponse.statusCode, 200);

      const legacyPathResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/projects/public-project/archive/public/release/v1.0/v1.zip",
          headers: { host: "localhost" },
        }),
        legacyPathResponse,
        env,
        () => client,
      );
      assert.equal(legacyPathResponse.statusCode, 200);

      const latestResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/public-project/releases/latest/download/shared.zip",
          headers: { host: "localhost" },
        }),
        latestResponse,
        env,
        () => client,
      );
      assert.equal(latestResponse.statusCode, 200);
      assert.deepEqual(fetchedUrls, [
        "https://cdn.example/v1.zip",
        "https://cdn.example/v1.zip",
        "https://cdn.example/v3-shared.zip",
      ]);

      const missingLatestAssetResponse = responseMock();
      await archive.handleReleaseArchiveRequest(
        requestMock({
          method: "GET",
          url: "/archive/projects/public-project/releases/latest/download/missing.zip",
          headers: { host: "localhost" },
        }),
        missingLatestAssetResponse,
        env,
        () => client,
      );
      assert.equal(missingLatestAssetResponse.statusCode, 404);
      assert.equal(missingLatestAssetResponse.body.error, "Release asset not found.");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("does not include error messages or secrets in log labels", () => {
    const unsafeError = Object.assign(
      new Error("SUPABASE_SERVICE_ROLE_KEY=secret-value"),
      { code: "PGRST123" },
    );
    const label = security.safeErrorLabel(unsafeError);
    assert.equal(label, "Error (PGRST123)");
    assert.equal(label.includes("secret-value"), false);
  });
});
