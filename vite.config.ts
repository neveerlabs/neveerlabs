import { defineConfig, loadEnv } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { handleAdminRequest, readJsonBody } from "./src/server/admin-handler";
import {
  handleBlogAdminRequest,
  handlePublicBlogRequest,
} from "./src/server/blog-handler";
import { handleReleaseArchiveRequest } from "./src/server/archive-handler";
import { handleProjectPreviewRequest } from "./src/server/project-preview";
import { handleOgImageRequest } from "./src/server/og-image";
import { handleMetaPreviewRequest } from "./src/server/meta-preview";
import {
  handlePublicShareRequest,
  handleSharesAdminRequest,
} from "./src/server/share-handler";
import { handleShareCleanupRequest } from "./src/server/share-cleanup";
import { handleProjectsRequest } from "./api/projects";
import { safeErrorLabel } from "./src/server/security";

declare const process: {
  env: Record<string, string | undefined>;
  cwd(): string;
};

function deploymentMetadataPlugin(env: Record<string, string | undefined>): Plugin {
  const vercelProductionOrigin = env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "";
  const vercelDeploymentOrigin = env.VERCEL_URL
    ? `https://${env.VERCEL_URL}`
    : "";
  const origin = (
    env.SITE_URL ||
    env.URL ||
    env.DEPLOY_PRIME_URL ||
    (env.VERCEL_ENV === "production" ? vercelProductionOrigin : "") ||
    vercelDeploymentOrigin ||
    env.CF_PAGES_URL ||
    ""
  ).replace(/\/+$/, "");
  const imageOrigin = (
    env.SITE_URL ||
    env.URL ||
    env.DEPLOY_PRIME_URL ||
    vercelProductionOrigin ||
    origin ||
    env.CF_PAGES_URL ||
    ""
  ).replace(/\/+$/, "");

  return {
    name: "deployment-metadata-origin",
    apply: "build",
    transformIndexHtml(html) {
      if (!origin) return html;

      const rootUrl = `${origin}/`;
      const imageUrl = `${imageOrigin}/images/og-preview.png`;

      return html
        .replace(
          /(<link rel="canonical" href=")\/(")/,
          (_match, prefix: string, suffix: string) => `${prefix}${rootUrl}${suffix}`,
        )
        .replace(
          /(<meta property="og:url" content=")\/(")/,
          (_match, prefix: string, suffix: string) => `${prefix}${rootUrl}${suffix}`,
        )
        .replace(
          /(content=")\/images\/og-preview\.png(")/g,
          (_match, prefix: string, suffix: string) =>
            `${prefix}${imageUrl}${suffix}`,
        );
    },
  };
}

function localProjectsApiPlugin(env: Record<string, string | undefined>): Plugin {
  return {
    name: "local-projects-api",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const requestUrl = new URL(
          request.url ?? "/",
          `http://${request.headers.host ?? "localhost"}`,
        );
        if (requestUrl.pathname !== "/api/projects") {
          next();
          return;
        }

        void handleProjectsRequest(
          {
            method: request.method,
            url: request.url,
            headers: { host: request.headers.host },
          },
          {
            status(code) {
              response.statusCode = code;
              return this;
            },
            setHeader(name, value) {
              response.setHeader(name, value);
              return this;
            },
            json(body) {
              response.end(JSON.stringify(body));
              return this;
            },
          },
          env,
        ).catch((error: unknown) => {
          server.config.logger.error(`Projects API request failed: ${safeErrorLabel(error)}`);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
          }
          response.end(JSON.stringify({ error: "Projects are temporarily unavailable." }));
        });
      });
    },
  };
}

function localProjectPreviewPlugin(env: Record<string, string | undefined>): Plugin {
  const previewCrawler =
    /bot|crawler|spider|preview|fetcher|link[- ]?expand|sara|copilot|chatgpt|openai|anthropic|claude|perplexity|facebookexternalhit|twitterbot|xbot|linkedin|slack|discord|telegram|whatsapp|pinterest|reddit|skypeuripreview|tiktok|googlebot|bingbot|yandex|applebot/i;

  return {
    name: "local-project-preview",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const requestUrl = new URL(
          request.url ?? "/",
          `http://${request.headers.host ?? "localhost"}`,
        );
        if (requestUrl.pathname === "/api/og") {
          void handleOgImageRequest(
            { method: request.method, url: request.url },
            {
              status(code) {
                response.statusCode = code;
                return this;
              },
              setHeader(name, value) {
                response.setHeader(name, value);
                return this;
              },
              end(body) {
                response.end(body);
                return this;
              },
            },
            env,
          ).catch((error: unknown) => {
            server.config.logger.error(`OG image request failed: ${safeErrorLabel(error)}`);
            if (!response.headersSent) {
              response.statusCode = 500;
              response.setHeader("Content-Type", "text/plain; charset=utf-8");
            }

            response.end("OG image is temporarily unavailable.");
          });
          return;
        }

        if (requestUrl.pathname === "/api/meta") {
          void handleMetaPreviewRequest(
            {
              method: request.method,
              url: request.url,
              headers: {
                host: request.headers.host,
                "x-forwarded-host": request.headers["x-forwarded-host"],
                "x-forwarded-proto": request.headers["x-forwarded-proto"],
              },
            },
            {
              status(code) {
                response.statusCode = code;
                return this;
              },
              setHeader(name, value) {
                response.setHeader(name, value);
                return this;
              },
              end(body) {
                response.end(body);
                return this;
              },
            },
            env,
          ).catch((error: unknown) => {
            server.config.logger.error(`Meta preview request failed: ${safeErrorLabel(error)}`);
            if (!response.headersSent) {
              response.statusCode = 500;
              response.setHeader("Content-Type", "text/plain; charset=utf-8");
            }
            response.end("Meta preview is temporarily unavailable.");
          });
          return;
        }

        const userAgent = request.headers["user-agent"] ?? "";
        if (!previewCrawler.test(userAgent)) {
          next();
          return;
        }

        const projectRoute = requestUrl.pathname.match(/^\/(en|zh)\/projects\/([^/]+)\/?$/);
        const blogRoute = requestUrl.pathname.match(/^\/(en|zh)\/blog\/([^/]+)\/?$/);
        if (!projectRoute && !blogRoute) {
          next();
          return;
        }

        let routeId: string;
        try {
          routeId = decodeURIComponent((projectRoute ?? blogRoute)![2]);
        } catch {
          response.statusCode = 400;
          response.setHeader("Content-Type", "text/plain; charset=utf-8");
          response.end("Invalid preview route.");
          return;
        }

        const previewUrl = projectRoute
          ? new URLSearchParams({ lang: projectRoute[1], name: routeId })
          : new URLSearchParams({ lang: (blogRoute as RegExpMatchArray)[1], type: "blog", id: routeId });
        const previewRequest = {
          method: request.method,
          url: projectRoute
            ? `/api/project-preview?${previewUrl}`
            : `/api/meta?${previewUrl}`,
          headers: {
            host: request.headers.host,
            "x-forwarded-host": request.headers["x-forwarded-host"],
            "x-forwarded-proto": request.headers["x-forwarded-proto"],
          },
        };
        const previewResponse = {
          status(code: number) {
            response.statusCode = code;
            return this;
          },
          setHeader(name: string, value: string | number | readonly string[]) {
            response.setHeader(name, value);
            return this;
          },
          end(body?: string) {
            response.end(body);
            return this;
          },
        };
        const previewHandler = projectRoute
          ? handleProjectPreviewRequest(previewRequest, previewResponse, env)
          : handleMetaPreviewRequest(previewRequest, previewResponse, env);
        void previewHandler.catch((error: unknown) => {
          server.config.logger.error(`Preview request failed: ${safeErrorLabel(error)}`);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader("Content-Type", "text/plain; charset=utf-8");
          }
          response.end("Preview is temporarily unavailable.");
        });
      });
    },
  };
}

function localShareApiPlugin(env: Record<string, string | undefined>): Plugin {
  return {
    name: "local-share-api",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const requestUrl = new URL(
          request.url ?? "/",
          `http://${request.headers.host ?? "localhost"}`,
        );
        if (
          requestUrl.pathname !== "/api/share" &&
          requestUrl.pathname !== "/api/shares" &&
          requestUrl.pathname !== "/api/share-cleanup"
        ) {
          next();
          return;
        }

        const adapter = {
          status(code: number) {
            response.statusCode = code;
            return this;
          },
          setHeader(name: string, value: string | number | readonly string[]) {
            response.setHeader(name, value);
            return this;
          },
          json(body: unknown) {
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify(body));
            return this;
          },
          redirect(url: string, status = 302) {
            response.statusCode = status;
            response.setHeader("Location", url);
            response.end();
            return this;
          },
          end(body?: string) {
            response.end(body);
            return this;
          },
        };

        void (async () => {
          const body = request.method === "POST"
            ? await readJsonBody({
              method: request.method,
              url: request.url,
              headers: request.headers,
              [Symbol.asyncIterator]: request[Symbol.asyncIterator].bind(request),
            })
            : undefined;
          const shareRequest = {
            method: request.method,
            url: request.url,
            headers: request.headers,
            body,
            [Symbol.asyncIterator]: request[Symbol.asyncIterator].bind(request),
          };
          if (requestUrl.pathname === "/api/share") {
            await handlePublicShareRequest(shareRequest, adapter, env);
          } else if (requestUrl.pathname === "/api/shares") {
            await handleSharesAdminRequest(shareRequest, adapter, env);
          } else {
            await handleShareCleanupRequest(
              {
                method: request.method,
                headers: request.headers,
              },
              adapter,
              env,
            );
          }
        })().catch((error: unknown) => {
          server.config.logger.error(`Share API request failed: ${safeErrorLabel(error)}`);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
          }
          response.end(JSON.stringify({ error: "Share API request failed." }));
        });
      });
    },
  };
}

function localReleaseArchivePlugin(env: Record<string, string | undefined>): Plugin {
  return {
    name: "local-release-archive",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const requestUrl = new URL(
          request.url ?? "/",
          `http://${request.headers.host ?? "localhost"}`,
        );
        if (!/\/archive\//.test(requestUrl.pathname)) {
          next();
          return;
        }

        void handleReleaseArchiveRequest(
          {
            method: request.method,
            url: request.url,
            headers: request.headers,
          },
          {
            status(code) {
              response.statusCode = code;
              return this;
            },
            setHeader(name, value) {
              response.setHeader(name, value);
              return this;
            },
            end(body) {
              if (body === undefined) response.end();
              else response.end(Buffer.from(body));
              return this;
            },
            json(body) {
              response.setHeader("Content-Type", "application/json; charset=utf-8");
              response.end(JSON.stringify(body));
              return this;
            },
          },
          env,
        ).catch((error: unknown) => {
          server.config.logger.error(`Release archive request failed: ${safeErrorLabel(error)}`);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
          }
          response.end(JSON.stringify({ error: "Release archive is temporarily unavailable." }));
        });
      });
    },
  };
}

function localAdminApiPlugin(env: Record<string, string | undefined>): Plugin {
  return {
    name: "local-admin-api",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const requestUrl = new URL(
          request.url ?? "/",
          `http://${request.headers.host ?? "localhost"}`,
        );
        if (
          requestUrl.pathname !== "/api/admin" &&
          !requestUrl.pathname.startsWith("/api/admin/")
        ) {
          next();
          return;
        }

        const adminRequest = {
          method: request.method,
          url: request.url,
          headers: request.headers,
          body: undefined,
          [Symbol.asyncIterator]: request[Symbol.asyncIterator].bind(request),
        };
        const adminResponse = {
          status(code: number) {
            response.statusCode = code;
            return this;
          },
          setHeader(name: string, value: string | number | readonly string[]) {
            response.setHeader(name, value);
            return this;
          },
          json(body: unknown) {
            response.end(JSON.stringify(body));
            return this;
          },
        };
        const action = requestUrl.pathname.replace(/\/+$/, "").slice("/api/admin".length);
        const handler = action === "/blog"
          ? handleBlogAdminRequest
          : handleAdminRequest;
        void handler(adminRequest, adminResponse, env).catch((error: unknown) => {
          server.config.logger.error(`Admin request failed: ${safeErrorLabel(error)}`);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
          }
          response.end(JSON.stringify({ error: "Admin request failed." }));
        });
      });
    },
  };
}

function localPublicBlogApiPlugin(env: Record<string, string | undefined>): Plugin {
  return {
    name: "local-public-blog-api",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const requestUrl = new URL(
          request.url ?? "/",
          `http://${request.headers.host ?? "localhost"}`,
        );
        if (requestUrl.pathname !== "/api/blog") {
          next();
          return;
        }

        void handlePublicBlogRequest(
          {
            method: request.method,
            url: request.url,
            headers: { host: request.headers.host },
          },
          {
            status(code) {
              response.statusCode = code;
              return this;
            },
            setHeader(name, value) {
              response.setHeader(name, value);
              return this;
            },
            json(body) {
              response.end(JSON.stringify(body));
              return this;
            },
          },
          env,
        ).catch((error: unknown) => {
          server.config.logger.error(`Blog API request failed: ${safeErrorLabel(error)}`);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
          }
          response.end(JSON.stringify({ error: "Blog posts are temporarily unavailable." }));
        });
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = {
    ...loadEnv(mode, process.cwd(), ""),
    ...process.env,
  };

  return {
    server: {
      allowedHosts: ["equations-souls-generally-artificial.trycloudflare.com"],
    },
    plugins: [
      react(),
      tailwindcss(),
      deploymentMetadataPlugin(env),
      localProjectsApiPlugin(env),
      localProjectPreviewPlugin(env),
      localShareApiPlugin(env),
      localReleaseArchivePlugin(env),
      localAdminApiPlugin(env),
      localPublicBlogApiPlugin(env),
    ],
  };
});
