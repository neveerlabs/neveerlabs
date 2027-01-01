import { timingSafeEqual } from "node:crypto";
import { createServiceRoleClient, logSafeError, type Environment } from "./security.js";
import { deleteObjects } from "./supabase-b-client.js";

interface CleanupRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface CleanupResponse {
  status(code: number): CleanupResponse;
  setHeader(name: string, value: string | number | readonly string[]): CleanupResponse;
  json(body: unknown): CleanupResponse;
}

type StorageDeleteFactory = (
  objectKeys: string[],
  env: Environment,
) => Promise<void>;
type ServiceRoleClientFactory = (
  env: Environment,
) => ReturnType<typeof createServiceRoleClient>;

function authorized(request: CleanupRequest, secret: string): boolean {
  const authorization = request.headers.authorization;
  const value = Array.isArray(authorization)
    ? authorization.length === 1 ? authorization[0] : undefined
    : authorization;
  if (!value) return false;
  const supplied = Buffer.from(value);
  const expected = Buffer.from(`Bearer ${secret}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function handleShareCleanupRequest(
  request: CleanupRequest,
  response: CleanupResponse,
  env: Environment = process.env,
  storageDelete: StorageDeleteFactory = deleteObjects,
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "Method not allowed." });
    return;
  }
  const secret = env.CRON_SECRET?.trim();
  if (!secret || secret.length < 32 || !authorized(request, secret)) {
    response.status(401).json({ error: "Unauthorized." });
    return;
  }

  try {
    const supabase = clientFactory(env);
    const { data: shares, error } = await supabase
      .from("share")
      .select("id,files")
      .lte("expires_at", new Date().toISOString());
    if (error) throw error;

    let deletedFiles = 0;
    for (const share of shares ?? []) {
      const paths = Array.isArray(share.files)
        ? share.files
          .map((file: unknown) =>
            file && typeof file === "object" && "path" in file &&
            typeof file.path === "string" ? file.path : null
          )
          .filter((path): path is string => Boolean(path))
        : [];
      try {
        await storageDelete(paths, env);
        deletedFiles += paths.length;
      } catch (error) {
        logSafeError("Expired share storage cleanup failed:", error);
      }
      const { error: deleteError } = await supabase
        .from("share")
        .delete()
        .eq("id", share.id);
      if (deleteError) {
        logSafeError("Expired share row cleanup failed:", deleteError);
      }
    }
    response.status(200).json({
      expiredShares: shares?.length ?? 0,
      deletedFiles,
    });
  } catch (error) {
    logSafeError("Share cleanup failed:", error);
    response.status(503).json({ error: "Share cleanup failed." });
  }
}
