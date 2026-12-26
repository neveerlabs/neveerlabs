import {
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const scryptOptions = {
  N: 16384,
  r: 8,
  p: 1,
  maxmem: 32 * 1024 * 1024,
};

function encodeBase64Url(value) {
  return value.toString("base64url");
}

function decodeBase64Url(value, expectedLength) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const decoded = Buffer.from(value, "base64url");
  return decoded.length === expectedLength ? decoded : null;
}

export async function hashProjectPassword(password) {
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("Project password must be a non-empty string.");
  }
  const salt = randomBytes(16);
  const derivedKey = await scryptAsync(password, salt, 64, scryptOptions);
  return `scrypt$16384$8$1$${encodeBase64Url(salt)}$${encodeBase64Url(derivedKey)}`;
}

export async function verifyProjectPassword(password, storedHash) {
  if (typeof password !== "string" || password.length === 0 ||
      typeof storedHash !== "string") {
    return false;
  }
  const parts = storedHash.split("$");
  if (
    parts.length !== 6 ||
    parts[0] !== "scrypt" ||
    parts[1] !== "16384" ||
    parts[2] !== "8" ||
    parts[3] !== "1"
  ) {
    return false;
  }
  const salt = decodeBase64Url(parts[4], 16);
  const expectedHash = decodeBase64Url(parts[5], 64);
  if (!salt || !expectedHash) return false;
  const derivedKey = await scryptAsync(password, salt, 64, scryptOptions);
  return timingSafeEqual(derivedKey, expectedHash);
}
