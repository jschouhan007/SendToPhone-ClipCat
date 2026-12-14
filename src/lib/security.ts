import crypto from "node:crypto";

export const SESSION_COOKIE_NAME = "stp_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

function safeEqualString(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, "utf8");
  const bBuf = Buffer.from(b, "utf8");
  if (aBuf.length !== bBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function getSessionSecret(): string {
  return (
    process.env.SESSION_SECRET?.trim() ||
    process.env.UPLOAD_SECRET?.trim() ||
    process.env.PWA_PASSCODE?.trim() ||
    ""
  );
}

export function verifyPasscode(candidate: string): boolean {
  const expected = (process.env.PWA_PASSCODE || "").trim();
  if (!expected) return false;
  return safeEqualString(candidate.trim(), expected);
}

export function createSessionToken(nowMs = Date.now()): string {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error("SESSION_SECRET or PWA_PASSCODE must be configured");
  }
  const exp = Math.floor(nowMs / 1000) + SESSION_MAX_AGE_SECONDS;
  const nonce = crypto.randomBytes(16).toString("hex");
  const payload = `${exp}.${nonce}`;
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null, nowMs = Date.now()): boolean {
  if (!token) return false;
  const secret = getSessionSecret();
  if (!secret) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expRaw, nonce, sig] = parts;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp * 1000 < nowMs) return false;

  const payload = `${expRaw}.${nonce}`;
  const expectedSig = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return safeEqualString(sig, expectedSig);
}

export function isAuthorizedUploader(req: Request): boolean {
  const expected = (process.env.UPLOAD_SECRET || "").trim();
  if (!expected) return false;
  const provided = (req.headers.get("x-upload-secret") || "").trim();
  if (!provided) return false;
  return safeEqualString(provided, expected);
}

export function verifyCronAuth(req: Request): boolean {
  const secret = (process.env.CRON_SECRET || "").trim();
  if (!secret) return false;
  const auth = (req.headers.get("authorization") || "").trim();
  if (!auth.toLowerCase().startsWith("bearer ")) return false;
  const token = auth.slice(7).trim();
  return safeEqualString(token, secret);
}

export function getAllowedOrigins(): string[] {
  const raw = (
    process.env.ALLOWED_LOCAL_ORIGIN || "http://localhost:3000,http://127.0.0.1:3000"
  ).trim();
  return raw
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = (req.headers.get("origin") || "").trim().replace(/\/+$/, "");
  const allowed = getAllowedOrigins();
  const matchedOrigin = origin && allowed.includes(origin) ? origin : allowed[0] || "http://localhost:3000";

  return {
    "Access-Control-Allow-Origin": matchedOrigin,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-upload-secret, authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function isAllowedCorsOrigin(req: Request): boolean {
  const origin = (req.headers.get("origin") || "").trim().replace(/\/+$/, "");
  if (!origin) return true; // Server-to-server request (e.g. localhost Next.js server route)
  return getAllowedOrigins().includes(origin);
}
