import type { VercelRequest, VercelResponse } from "@vercel/node";
import { timingSafeEqual } from "node:crypto";
import {
  createServiceRoleClient,
  logSafeError,
} from "../src/server/security.js";

type Environment = Record<string, string | undefined>;

function isAuthorized(request: VercelRequest, secret: string): boolean {
  const authorization = request.headers.authorization;
  const value = Array.isArray(authorization)
    ? authorization.length === 1 ? authorization[0] : undefined
    : authorization;
  if (typeof value !== "string") return false;

  const supplied = Buffer.from(value);
  const expected = Buffer.from(`Bearer ${secret}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function handleDatabaseKeepalive(
  request: VercelRequest,
  response: VercelResponse,
  env: Environment = process.env,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");

  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "Method not allowed." });
    return;
  }

  const secret = env.CRON_SECRET?.trim();
  if (!secret || secret.length < 32) {
    response.status(503).json({ error: "Database keepalive is temporarily unavailable." });
    return;
  }

  if (!isAuthorized(request, secret)) {
    response.status(401).json({ error: "Unauthorized." });
    return;
  }

  try {
    const supabase = createServiceRoleClient(env);
    const { data, error } = await supabase.rpc("run_database_keepalive");
    if (error) throw error;
    if (!Array.isArray(data) || !data[0]) {
      throw new Error("Database keepalive returned no status.");
    }

    response.status(200).json(data[0]);
  } catch (error) {
    logSafeError("Database keepalive failed:", error);
    response.status(503).json({ error: "Database keepalive is temporarily unavailable." });
  }
}

export default async function databaseKeepaliveHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handleDatabaseKeepalive(request, response);
}
