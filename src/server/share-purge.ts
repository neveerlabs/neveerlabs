import { deleteObjects } from "./supabase-b-client.js";
import {
  createServiceRoleClient,
  logSafeError,
  type Environment,
} from "./security.js";

type SupabaseClient = ReturnType<typeof createServiceRoleClient>;
type StorageDeleteFactory = (
  objectKeys: string[],
  env: Environment,
) => Promise<void>;

interface ShareForPurge {
  id: string;
  files?: unknown;
}

function sharePaths(files: unknown): string[] {
  if (!Array.isArray(files)) return [];
  return files
    .map((file: unknown) =>
      file && typeof file === "object" && "path" in file &&
      typeof file.path === "string" ? file.path : null
    )
    .filter((path): path is string => Boolean(path));
}

export async function purgeShare(
  supabase: SupabaseClient,
  share: ShareForPurge,
  env: Environment = process.env,
  storageDelete: StorageDeleteFactory = deleteObjects,
): Promise<number> {
  const paths = sharePaths(share.files);
  try {
    await storageDelete(paths, env);
  } catch (error) {
    logSafeError("Share storage purge failed:", error);
  }

  const { error: deleteError } = await supabase
    .from("share")
    .delete()
    .eq("id", share.id);
  if (deleteError) {
    logSafeError("Share row purge failed:", deleteError);
  }
  return paths.length;
}
