import assert from "node:assert/strict";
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

const [admin, blog, security, projects, projectPreview] = await Promise.all([
  vite.ssrLoadModule("/src/server/admin-handler.ts"),
  vite.ssrLoadModule("/src/server/blog-handler.ts"),
  vite.ssrLoadModule("/src/server/security.ts"),
  vite.ssrLoadModule("/api/projects.ts"),
  vite.ssrLoadModule("/src/server/project-preview.ts"),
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
    end(body) {
      this.body = body;
      return this;
    },
  };
}

function requestMock({ method = "GET", url = "/api/admin", headers = {}, body } = {}) {
  return {
    method,
    url,
    headers,
    body,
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
  }

  select(columns) {
    this.columns = columns;
    this.calls.push({ table: this.table, method: "select", columns });
    return this;
  }

  eq(column, value) {
    this.filters.push((row) => row[column] === value);
    this.calls.push({ table: this.table, method: "eq", column, value });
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

  order() {
    return this;
  }

  limit() {
    return this;
  }

  range() {
    return this;
  }

  selectedRows() {
    const rows = this.rows.filter((row) => this.filters.every((filter) => filter(row)));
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

function fakeClient(rows, calls = []) {
  return {
    calls,
    async rpc() {
      return { data: null, error: null };
    },
    from(table) {
      return new FakeQuery(table, rows[table] ?? [], calls);
    },
  };
}

const env = {
  NODE_ENV: "test",
  ADMIN_PASSWORD: "test-only-password",
  ADMIN_SESSION_SECRET: "test-session-secret-0123456789abcdef",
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
        "content-type": "application/json",
      },
      body: { password: env.ADMIN_PASSWORD },
    }),
    response,
    env,
  );
  assert.equal(response.statusCode, 200);
  return response.headers["set-cookie"].split(";", 1)[0];
}

describe("admin request security", () => {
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

  it("allows only known commit fields", () => {
    const id = "550e8400-e29b-41d4-a716-446655440000";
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
    assert.deepEqual(publicResponse.body.map((post) => post.slug), ["published-post"]);
    assert.equal("status" in publicResponse.body[0], false);
    assert.equal("updated_at" in publicResponse.body[0], false);
    assert.equal("internal_note" in publicResponse.body[0], false);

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
  });

  it("does not return private projects from the public projects endpoint", async () => {
    const client = fakeClient({
      projects: [
        { id: "public-id", name: "Public", visibility: "public", description: { en: "", zh: "" } },
        { id: "private-id", name: "Private", visibility: "private", description: { en: "", zh: "" } },
      ],
      project_changelogs: [],
      project_contributors: [],
    });
    const response = responseMock();
    await projects.handleProjectsRequest(
      { method: "GET", url: "/api/projects", headers: { host: "localhost" } },
      response,
      env,
      () => client,
    );
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.map((project) => project.name), ["Public"]);
    assert.equal(
      client.calls.some((call) =>
        call.table === "projects" &&
        call.method === "eq" &&
        call.column === "visibility" &&
        call.value === "public"
      ),
      true,
    );
  });

  it("does not render a private project through the preview endpoint", async () => {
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
    assert.equal(response.statusCode, 404);
    assert.equal(response.body, "Project not found.");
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
