import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleAdminRequest } from "../src/server/admin-handler.js";
import { handleBlogAdminRequest } from "../src/server/blog-handler.js";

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

export default async function adminHandler(
  request: VercelRequest,
  response: VercelResponse,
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

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(request.query)) {
    if (key === "adminAction") continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) query.append(key, item);
    }
  }
  const encodedAction = action.split("/").map(encodeURIComponent).join("/");
  const queryString = query.toString();
  const forwardedRequest: AdminHandlerRequest = {
    method: request.method,
    url: `/api/admin/${encodedAction}${queryString ? `?${queryString}` : ""}`,
    headers: request.headers,
    body: request.body,
    [Symbol.asyncIterator]: request[Symbol.asyncIterator].bind(request),
  };

  if (action === "blog") {
    await handleBlogAdminRequest(forwardedRequest, response);
    return;
  }

  await handleAdminRequest(forwardedRequest, response);
}
