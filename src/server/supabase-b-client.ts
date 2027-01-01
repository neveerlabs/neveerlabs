import { createClient } from "@supabase/supabase-js";
import type { Environment } from "./security.js";

function requiredEnv(env: Environment, name: keyof Environment): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

function supabaseB(env: Environment = process.env) {
  const url = requiredEnv(env, "SUPABASE_B_URL");
  const key = requiredEnv(env, "SUPABASE_B_SERVICE_ROLE_KEY");
  const bucket = requiredEnv(env, "SUPABASE_B_BUCKET");
  return {
    bucket,
    client: createClient(url, key, { auth: { persistSession: false } }),
  };
}

export async function createSignedUploadUrl(objectKey: string, env: Environment = process.env) {
  const { client, bucket } = supabaseB(env);
  const { data, error } = await client.storage
    .from(bucket)
    .createSignedUploadUrl(objectKey);
  if (error) throw error;
  if (!data?.signedUrl) throw new Error("Supabase B did not return a signed upload URL.");
  return data.signedUrl;
}

export async function headObject(
  objectKey: string,
  env: Environment = process.env,
): Promise<{ exists: boolean; size: number; contentType?: string }> {
  const { client, bucket } = supabaseB(env);
  const slash = objectKey.lastIndexOf("/");
  const folder = slash >= 0 ? objectKey.slice(0, slash) : "";
  const name = slash >= 0 ? objectKey.slice(slash + 1) : objectKey;
  const { data, error } = await client.storage.from(bucket).list(folder, {
    limit: 100,
    search: name,
  });
  if (error) throw error;
  const item = data?.find((entry) => entry.name === name);
  if (!item) return { exists: false, size: 0 };
  const metadata = item.metadata as { size?: number; mimetype?: string } | null;
  return {
    exists: true,
    size: metadata?.size ?? 0,
    contentType: metadata?.mimetype,
  };
}

export async function deleteObject(objectKey: string, env: Environment = process.env) {
  const { client, bucket } = supabaseB(env);
  const { error } = await client.storage.from(bucket).remove([objectKey]);
  if (error) throw error;
}

export async function deleteObjects(objectKeys: string[], env: Environment = process.env) {
  if (objectKeys.length === 0) return;
  const { client, bucket } = supabaseB(env);
  const { error } = await client.storage.from(bucket).remove(objectKeys);
  if (error) throw error;
}

export function getPublicUrl(objectKey: string, env: Environment = process.env): string {
  const { client, bucket } = supabaseB(env);
  return client.storage.from(bucket).getPublicUrl(objectKey).data.publicUrl;
}
