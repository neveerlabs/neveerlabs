import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Environment } from "./security";

function requiredEnv(env: Environment, name: keyof Environment): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

function regionFromEndpoint(endpoint: string): string {
  const match = endpoint.match(/s3\.([^.]+)\.backblazeb2\.com/i);
  return match?.[1] ?? "us-west-004";
}

function normalizeEndpoint(rawEndpoint: string): string {
  const trimmed = rawEndpoint.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const endpoint = withScheme.replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error("B2_ENDPOINT is invalid.");
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
    throw new Error("B2_ENDPOINT is invalid.");
  }
  return endpoint;
}

function b2Client(env: Environment): {
  client: S3Client;
  bucket: string;
} {
  const endpoint = normalizeEndpoint(requiredEnv(env, "B2_ENDPOINT"));
  const keyId = requiredEnv(env, "B2_KEY_ID");
  const appKey = requiredEnv(env, "B2_APP_KEY");
  const bucket = requiredEnv(env, "B2_BUCKET_NAME");

  return {
    bucket,
    client: new S3Client({
      endpoint,
      region: regionFromEndpoint(endpoint),
      forcePathStyle: true,
      credentials: { accessKeyId: keyId, secretAccessKey: appKey },
    }),
  };
}

export async function presignPut(
  key: string,
  contentType: string,
  expiresInSec: number,
  env: Environment = process.env,
): Promise<string> {
  const { client, bucket } = b2Client(env);
  return getSignedUrl(
    client,
    new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }),
    { expiresIn: expiresInSec },
  );
}

export async function headObject(
  key: string,
  env: Environment = process.env,
): Promise<{ exists: boolean; size: number; contentType?: string }> {
  const { client, bucket } = b2Client(env);
  try {
    const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { exists: true, size: result.ContentLength ?? 0, contentType: result.ContentType };
  } catch (error) {
    const status =
      typeof error === "object" && error !== null && "$metadata" in error
        ? (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
        : undefined;
    if (status === 404) return { exists: false, size: 0 };
    throw error;
  }
}

export async function getObjectStream(
  key: string,
  env: Environment = process.env,
): Promise<{ stream: ReadableStream<Uint8Array>; size?: number; contentType?: string }> {
  const { client, bucket } = b2Client(env);
  const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!result.Body) throw new Error(`Object not found: ${key}`);
  const body = result.Body as { transformToWebStream?: () => ReadableStream<Uint8Array> };
  if (!body.transformToWebStream) throw new Error("B2 object body does not support streaming.");
  return {
    stream: body.transformToWebStream(),
    size: result.ContentLength,
    contentType: result.ContentType,
  };
}

export async function deleteObject(key: string, env: Environment = process.env): Promise<void> {
  const { client, bucket } = b2Client(env);
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
