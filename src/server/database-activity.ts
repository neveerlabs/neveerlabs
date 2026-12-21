import type { SupabaseClient } from "@supabase/supabase-js";
import { logSafeError } from "./security.js";

const activityTrackingIntervalMs = 5 * 60 * 1000;
let lastActivityTrackingAttempt = 0;
let activityTrackingRequest: Promise<void> | null = null;

export async function trackDatabaseActivity(
  supabase: SupabaseClient,
): Promise<void> {
  const now = Date.now();
  if (
    activityTrackingRequest ||
    now - lastActivityTrackingAttempt < activityTrackingIntervalMs
  ) return;

  lastActivityTrackingAttempt = now;
  try {
    activityTrackingRequest = Promise.resolve(
      supabase.rpc("touch_database_activity"),
    )
      .then(({ error }) => {
        if (error) throw new Error("Unable to record database activity.");
      })
      .catch((error: unknown) => {
        logSafeError("Database activity tracking failed:", error);
      })
      .finally(() => {
        activityTrackingRequest = null;
      });
  } catch (error) {
    logSafeError("Database activity tracking failed:", error);
  }
}
