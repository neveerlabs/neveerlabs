import { createClient } from "@supabase/supabase-js";

export type Environment = Record<string, string | undefined>;

export class ServerConfigurationError extends Error {
  constructor() {
    super("Server configuration is unavailable.");
    this.name = "ServerConfigurationError";
  }
}

export class RequestBodyError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413,
  ) {
    super(message);
    this.name = "RequestBodyError";
  }
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]";
}

export function createServiceRoleClient(env: Environment) {
  const rawUrl = env.SUPABASE_URL?.trim();
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!rawUrl || !serviceRoleKey || serviceRoleKey.length > 4096 || /\s/.test(serviceRoleKey)) {
    throw new ServerConfigurationError();
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ServerConfigurationError();
  }

  const localHttpAllowed =
    env.NODE_ENV !== "production" &&
    url.protocol === "http:" &&
    isLoopback(url.hostname);
  if (
    (url.protocol !== "https:" && !localHttpAllowed) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    throw new ServerConfigurationError();
  }

  return createClient(url.origin, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export function safeErrorLabel(error: unknown): string {
  if (!error || typeof error !== "object") return "UnknownError";

  const name = "name" in error && typeof error.name === "string" &&
      /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(error.name)
    ? error.name
    : "Error";
  const code = "code" in error && typeof error.code === "string" &&
      /^[A-Za-z0-9_-]{1,24}$/.test(error.code)
    ? error.code
    : null;
  return code ? `${name} (${code})` : name;
}

export function logSafeError(context: string, error: unknown): void {
  console.error(context, safeErrorLabel(error));
}
