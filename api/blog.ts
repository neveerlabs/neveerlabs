import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handlePublicBlogRequest } from "../src/server/blog-handler.js";

export default async function blogHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handlePublicBlogRequest(request, response);
}
