import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

interface Env {
  B2_KEY_ID: string;
  B2_APP_KEY: string;
  B2_BUCKET_NAME: string;
  B2_ENDPOINT: string;
}

class WorkerMisconfiguredError extends Error {}

function regionFromEndpoint(endpoint: string): string {
  return endpoint.match(/s3\.([^.]+)\.backblazeb2\.com/i)?.[1] ?? "us-west-004";
}

function normalizeEndpoint(rawEndpoint: string | undefined): string {
  const trimmed = rawEndpoint?.trim();
  if (!trimmed) throw new WorkerMisconfiguredError();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const normalized = withScheme.replace(/\/+$/, "");
  try {
    const parsed = new URL(normalized);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
      throw new WorkerMisconfiguredError();
    }
  } catch {
    throw new WorkerMisconfiguredError();
  }
  return normalized;
}

function b2Client(env: Env): { client: S3Client; bucket: string } {
  if (!env.B2_KEY_ID?.trim() || !env.B2_APP_KEY?.trim() || !env.B2_BUCKET_NAME?.trim() || !env.B2_ENDPOINT?.trim()) {
    throw new WorkerMisconfiguredError();
  }
  const endpoint = normalizeEndpoint(env.B2_ENDPOINT);
  return {
    bucket: env.B2_BUCKET_NAME,
    client: new S3Client({
      endpoint,
      region: regionFromEndpoint(endpoint),
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.B2_KEY_ID,
        secretAccessKey: env.B2_APP_KEY,
      },
    }),
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;
    if (!pathname.startsWith("/release/")) return new Response("Not found", { status: 404 });
    const key = pathname.slice(1);
    if (
      pathname.startsWith("//") ||
      key.split("/").some((segment) => segment === ".." || segment === ".") ||
      key.includes("\\")
    ) {
      return new Response("Invalid object path", { status: 400 });
    }

    try {
      const { client, bucket } = b2Client(env);
      const command = request.method === "HEAD"
        ? new HeadObjectCommand({ Bucket: bucket, Key: key })
        : new GetObjectCommand({ Bucket: bucket, Key: key });
      const signedUrl = await getSignedUrl(client, command, { expiresIn: 900 });
      const upstream = await fetch(signedUrl, {
        method: request.method,
        headers: { Range: request.headers.get("Range") ?? "" },
      });
      if (upstream.status === 404) {
        return new Response(request.method === "HEAD" ? null : JSON.stringify({ error: "Not found" }), {
          status: 404,
          headers: request.method === "HEAD" ? undefined : { "Content-Type": "application/json" },
        });
      }
      if (!upstream.ok) return new Response(null, { status: upstream.status });

      const headers = new Headers();
      for (const name of ["Content-Type", "Content-Length", "Accept-Ranges", "ETag", "Last-Modified"]) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
      return new Response(request.method === "HEAD" ? null : upstream.body, {
        status: upstream.status,
        headers,
      });
    } catch (error) {
      if (error instanceof WorkerMisconfiguredError) {
        return new Response("Worker misconfigured", { status: 500 });
      }
      return new Response("B2 request failed", { status: 500 });
    }
  },
};
