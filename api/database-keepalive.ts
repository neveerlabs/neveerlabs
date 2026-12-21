import type { VercelRequest, VercelResponse } from "@vercel/node";
import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  createServiceRoleClient,
  logSafeError,
} from "../src/server/security.js";
import { processPendingCleanups } from "../src/server/storage-cleanup.js";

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

  let aStatus: unknown;
  let aError = false;
  let supabaseA: ReturnType<typeof createServiceRoleClient> | undefined;
  try {
    supabaseA = createServiceRoleClient(env);
    const { data, error } = await supabaseA.rpc("run_database_keepalive");
    if (error) throw error;
    if (!Array.isArray(data) || !data[0]) {
      throw new Error("Database keepalive returned no status.");
    }
    aStatus = data[0];
  } catch (error) {
    logSafeError("Database keepalive failed:", error);
    aError = true;
  }

  let storageCleanup: unknown;
  let storageCleanupError = false;
  try {
    if (!supabaseA) throw new Error("Supabase A client is unavailable.");
    storageCleanup = await processPendingCleanups(supabaseA, { env, limit: 10 });
  } catch (error) {
    logSafeError("Pending storage cleanup failed:", error);
    storageCleanup = { status: "error" };
    storageCleanupError = true;
  }

  let bStatus: unknown;
  const bUrl = env.SUPABASE_B_URL?.trim();
  const bKey = env.SUPABASE_B_SERVICE_ROLE_KEY?.trim();
  if (!bUrl || !bKey) {
    bStatus = { status: "skipped", reason: "SUPABASE_B env is not configured." };
  } else {
    try {
      const supabaseB = createClient(bUrl, bKey, { auth: { persistSession: false } });
      const { data, error } = await supabaseB.rpc("run_database_keepalive_b");
      if (error) throw error;
      if (!Array.isArray(data) || !data[0]) {
        throw new Error("Supabase B keepalive returned no status.");
      }
      bStatus = data[0];
    } catch (error) {
      logSafeError("Supabase B database keepalive failed:", error);
      bStatus = { status: "error" };
    }
  }

  if (aError || storageCleanupError) {
    response.status(503).json({
      a: aError ? { status: "error" } : aStatus,
      b: bStatus,
      storageCleanup,
    });
    return;
  }
  response.status(200).json({ a: aStatus, b: bStatus, storageCleanup });
}

export default async function databaseKeepaliveHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handleDatabaseKeepalive(request, response);
}
