import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleAdminRequest } from "../src/server/admin-handler.js";
import { handleBlogAdminRequest } from "../src/server/blog-handler.js";
import {
  createServiceRoleClient,
  type Environment,
} from "../src/server/security.js";

interface AdminHandlerRequest extends AsyncIterable<Uint8Array> {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

const adminActions = new Set([
  "login",
  "logout",
  "projects",
  "changelogs",
  "contributors",
  "media",
  "media/prepare",
  "media/upload-url",
  "media/cleanup",
  "media/delete",
  "commit",
  "blog",
]);

type ServiceRoleClientFactory = (
  env: Environment,
) => ReturnType<typeof createServiceRoleClient>;

export function forwardedAdminUrl(
  requestUrl: string | undefined,
  action: string,
): string {
  const parsedUrl = new URL(requestUrl ?? "/api/admin-handler", "http://localhost");
  const query = new URLSearchParams(parsedUrl.search);
  if (parsedUrl.pathname.replace(/\/+$/, "") === "/api/admin-handler") {
    const actionParts = action.split("/");
    for (const key of [...new Set(query.keys())]) {
      const values = query.getAll(key);
      if (values.length !== 1) continue;

      const value = values[0];
      const numericIndex = /^\d+$/.test(key) ? Number(key) : -1;
      const isInternalAction =
        key === "adminAction" && value === action;
      const isInternalWildcard =
        (key === "action" && value === action) ||
        (numericIndex >= 0 &&
          (value === action || value === actionParts[numericIndex]));
      if (isInternalAction || isInternalWildcard) query.delete(key);
    }
  }

  const encodedAction = action.split("/").map(encodeURIComponent).join("/");
  const queryString = query.toString();
  return `/api/admin/${encodedAction}${queryString ? `?${queryString}` : ""}`;
}

export async function handleAdminApiRequest(
  request: VercelRequest,
  response: VercelResponse,
  env: Environment = process.env,
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");

  const actionValue = request.query.adminAction;
  const action = Array.isArray(actionValue)
    ? actionValue.join("/")
    : actionValue ?? "";
  if (!adminActions.has(action)) {
    response.status(404).json({ error: "Admin API endpoint not found." });
    return;
  }

  let forwardedUrl: string;
  try {
    forwardedUrl = forwardedAdminUrl(request.url, action);
  } catch {
    response.status(400).json({ error: "Invalid admin request URL." });
    return;
  }

  const forwardedRequest: AdminHandlerRequest = {
    method: request.method,
    url: forwardedUrl,
    headers: request.headers,
    body: request.body,
    [Symbol.asyncIterator]: request[Symbol.asyncIterator].bind(request),
  };

  if (action === "blog") {
    await handleBlogAdminRequest(forwardedRequest, response, env, clientFactory);
    return;
  }

  await handleAdminRequest(forwardedRequest, response, env, clientFactory);
}

export default async function adminHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handleAdminApiRequest(request, response);
}
