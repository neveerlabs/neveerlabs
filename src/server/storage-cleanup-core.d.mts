import type { SupabaseClient } from "@supabase/supabase-js";

export type CleanupTarget = "media" | "release";
export type CleanupEnvironment = Record<string, string | undefined>;
export interface CleanupRequest {
  target: CleanupTarget;
  bucket: string;
  objectKey: string;
  reason: string;
}
export interface PendingCleanup {
  id: string;
  target: CleanupTarget;
  bucket: string;
  object_key: string;
  reason: string;
  attempts: number;
  status: "pending";
  last_error: string | null;
  created_at: string;
}
export type CleanupResult =
  | { status: "resolved"; attempts: number }
  | { status: "skipped"; reason: string }
  | { status: "pending"; attempts?: number; error: string };
export interface CleanupDependencies {
  env?: CleanupEnvironment;
  sleep?: (milliseconds: number) => Promise<void>;
  storageClientFactory?: (target: CleanupTarget) => SupabaseClient;
}
export function mediaObjectKeyFromUrl(value: unknown, env?: CleanupEnvironment): string | null;
export function enqueueCleanup(
  supabase: SupabaseClient,
  request: CleanupRequest,
): Promise<{ queued: true; alreadyQueued: boolean }>;
export function listPendingCleanups(
  supabase: SupabaseClient,
  options?: { limit?: number },
): Promise<PendingCleanup[]>;
export function skipCleanup(
  supabase: SupabaseClient,
  request: CleanupRequest,
  reason?: string,
): Promise<void>;
export function tryCleanupNow(
  supabase: SupabaseClient,
  request: CleanupRequest,
  dependencies?: CleanupDependencies,
): Promise<CleanupResult>;
export function processPendingCleanups(
  supabase: SupabaseClient,
  options?: CleanupDependencies & { limit?: number },
): Promise<{ processed: number; resolved: number; skipped: number; failed: number }>;
