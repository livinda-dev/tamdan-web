import crypto from "crypto";

export const SESSION_COOKIE_NAME = "tamdan_session";
export const DEFAULT_SESSION_MAX_AGE = 30 * 24 * 60 * 60; // 30 days in seconds

const PBKDF2_PREFIX = "pbkdf2";
const PBKDF2_ITERATIONS = 210_000;
const PBKDF2_KEYLEN = 64;
const PBKDF2_DIGEST = "sha512";

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "JWT_SECRET environment variable must be set and at least 32 characters long."
    );
  }
  return secret;
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Decodes JWT payload WITHOUT verifying signature.
 * Safe ONLY for client-side display hints. Never use for server-side auth!
 */
export function decodeJwtPayload<T = unknown>(jwt?: string): T | null {
  if (!jwt) return null;
  const parts = jwt.split(".");
  if (parts.length < 2) return null;
  const payloadB64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  try {
    const padded = payloadB64 + "===".slice((payloadB64.length + 3) % 4);
    const json =
      typeof window !== "undefined"
        ? decodeURIComponent(escape(window.atob(padded)))
        : Buffer.from(padded, "base64").toString("utf8");
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

export function isValidEmailFormat(email: string): boolean {
  if (!email || typeof email !== "string") return false;
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email.trim());
}

/**
 * Hashes a password with a unique 16-byte random salt and PBKDF2-SHA512 (210,000 iterations).
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto
    .pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_DIGEST)
    .toString("hex");
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${salt}$${derived}`;
}

export function isLegacyPasswordHash(storedHash: string): boolean {
  return !storedHash.startsWith(`${PBKDF2_PREFIX}$`);
}

/**
 * Verifies a password against either the modern salted PBKDF2 format or a legacy hash
 * using constant-time comparison.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash) return false;

  if (storedHash.startsWith(`${PBKDF2_PREFIX}$`)) {
    const parts = storedHash.split("$");
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    const salt = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10_000 || !salt || !expectedHex) {
      return false;
    }

    const derived = crypto.pbkdf2Sync(
      password,
      salt,
      iterations,
      PBKDF2_KEYLEN,
      PBKDF2_DIGEST
    );
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  // Legacy fallback (1000 iterations with static salt) — constant-time comparison
  // Callers should re-hash and upgrade the stored password after a successful login.
  const legacyDerived = crypto.pbkdf2Sync(
    password,
    "tamdan_auth_salt",
    1000,
    64,
    "sha512"
  );
  const legacyExpected = Buffer.from(storedHash, "hex");
  if (legacyDerived.length !== legacyExpected.length) return false;
  return crypto.timingSafeEqual(legacyDerived, legacyExpected);
}

/**
 * Creates an HMAC-SHA256 (HS256) cryptographically signed JWT.
 */
export function createJwtToken(payload: Record<string, unknown>): string {
  const secret = getJwtSecret();
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: Record<string, unknown> = {
    iat: now,
    exp: now + DEFAULT_SESSION_MAX_AGE,
    ...payload,
  };

  const headerB64 = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
    "base64url"
  );
  const payloadB64 = Buffer.from(JSON.stringify(fullPayload)).toString("base64url");
  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = crypto
    .createHmac("sha256", secret)
    .update(signingInput)
    .digest("base64url");

  return `${signingInput}.${signature}`;
}

/**
 * Cryptographically verifies an HS256 JWT signature and validates `exp` and `iat`.
 * Returns the decoded payload or `null` if invalid/expired.
 */
export function verifyJwtToken<T extends Record<string, unknown> = Record<string, unknown>>(
  token?: string | null
): T | null {
  if (!token || typeof token !== "string") return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== "HS256") return null;

    const secret = getJwtSecret();
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest();

    const actualSig = Buffer.from(sigB64, "base64url");
    if (actualSig.length !== expectedSig.length) return null;
    if (!crypto.timingSafeEqual(actualSig, expectedSig)) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as T & {
      exp?: unknown;
      iat?: unknown;
    };

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp <= now) {
      return null;
    }
    if (payload.iat !== undefined && (typeof payload.iat !== "number" || payload.iat > now + 60)) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

/**
 * Builds a Set-Cookie header value for the HttpOnly session cookie.
 */
export function buildSessionCookieHeader(
  token: string,
  maxAge = DEFAULT_SESSION_MAX_AGE
): string {
  const isProd = process.env.NODE_ENV === "production";
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (isProd) {
    parts.push("Secure");
  }
  return parts.join("; ");
}
