import {
  GetBucketCorsCommand,
  PutBucketCorsCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import fs from "node:fs/promises";
import path from "node:path";

const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
};

function normalizeEndpoint(rawEndpoint) {
  const trimmed = rawEndpoint.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const endpoint = withScheme.replace(/\/+$/, "");
  try {
    const parsed = new URL(endpoint);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
      throw new Error("invalid");
    }
  } catch {
    throw new Error("B2_ENDPOINT is invalid.");
  }
  return endpoint;
}

function regionFromEndpoint(endpoint) {
  return endpoint.match(/s3\.([^.]+)\.backblazeb2\.com/i)?.[1] ?? "us-west-004";
}

const allowedOrigins = [
  "https://neverlabs.vercel.app",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

let client;
let bucket;
try {
  bucket = required("B2_BUCKET_NAME");
  const endpoint = normalizeEndpoint(required("B2_ENDPOINT"));
  client = new S3Client({
    endpoint,
    region: regionFromEndpoint(endpoint),
    forcePathStyle: true,
    credentials: {
      accessKeyId: required("B2_KEY_ID"),
      secretAccessKey: required("B2_APP_KEY"),
    },
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : "B2 configuration is invalid.");
  process.exit(1);
}

try {
  await client.send(new PutBucketCorsCommand({
    Bucket: bucket,
    CORSConfiguration: {
      CORSRules: [{
        AllowedOrigins: allowedOrigins,
        AllowedMethods: ["PUT", "GET", "HEAD"],
        AllowedHeaders: ["*"],
        ExposeHeaders: ["ETag"],
        MaxAgeSeconds: 3600,
      }],
    },
  }));
  console.log("S3 PutBucketCors succeeded.");
  try {
    await client.send(new GetBucketCorsCommand({ Bucket: bucket }));
    console.log("S3 GetBucketCors succeeded.");
  } catch (error) {
    console.warn("PutBucketCors succeeded, but GetBucketCors verification failed.");
  }
} catch (error) {
  const fallbackPath = path.resolve("backup/b2-cors-rules.json");
  const nativeRules = [{
    corsRuleName: "neverlabs-releases",
    allowedOrigins,
    allowedHeaders: ["*"],
    allowedOperations: ["s3_put", "s3_get", "s3_head"],
    exposeHeaders: ["ETag"],
    maxAgeSeconds: 3600,
  }];
  await fs.mkdir(path.dirname(fallbackPath), { recursive: true });
  await fs.writeFile(fallbackPath, `${JSON.stringify(nativeRules, null, 2)}\n`);
  console.error("S3 PutBucketCors failed or is unsupported.");
  console.log(`Native fallback CORS JSON: ${fallbackPath}`);
  console.log(`Run: b2 set-bucket-cors ${bucket} ${fallbackPath}`);
  console.log(`Verify: b2 get-bucket-cors ${bucket}`);
  process.exitCode = 2;
}
