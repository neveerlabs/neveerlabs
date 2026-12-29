export function isSafeWebUrl(value: unknown, allowLocalPath?: boolean, httpsOnly?: boolean): boolean;
export function validateProjectRecord(input: unknown, operation?: "insert" | "update"): Record<string, unknown>;
export function validateContributorRecord(input: unknown, operation?: "insert" | "update"): Record<string, unknown>;
export function validateChangelogRecord(input: unknown, operation?: "insert" | "update"): Record<string, unknown>;
export function validateBlogRecord(input: unknown): Record<string, unknown>;
export function validateStorageUpload(input: {
  target: "media" | "release";
  fileName: string;
  size: number;
  contentType: string;
  key?: string;
}): true;
