import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const sharedDir = path.dirname(fileURLToPath(import.meta.url));
const secretFile = path.join(sharedDir, ".sso_secret");

const loadSecret = () => {
  if (process.env.SSO_SECRET) return process.env.SSO_SECRET;

  try {
    return fs.readFileSync(secretFile, "utf8").trim();
  } catch {
    const secret = crypto.randomBytes(32).toString("hex");
    try {
      fs.writeFileSync(secretFile, secret, { mode: 0o600, flag: "wx" });
      return secret;
    } catch {
      return fs.readFileSync(secretFile, "utf8").trim();
    }
  }
};

const secret = loadSecret();
const TOKEN_TTL_MS = 5 * 60 * 1000;
export const ADMIN_ACCESS_COOKIE = "libra_admin";
const ADMIN_ACCESS_TTL_MS = 12 * 60 * 60 * 1000;

const encode = (value) => Buffer.from(value).toString("base64url");

const sign = (payload) => {
  const body = encode(JSON.stringify(payload));
  const signature = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
};

export const createSsoToken = (email, next = "/", ttlMs = TOKEN_TTL_MS) => sign({
  email: String(email).trim().toLowerCase(),
  next,
  exp: Date.now() + ttlMs,
  nonce: crypto.randomBytes(8).toString("hex")
});

// The central member portal signs this cookie after an Admin or Staff login.
// Catalog and Borrow portal instances verify it against the shared secret and
// still re-check the account role in the shared database on every request.
export const createAdminAccessToken = (email) =>
  createSsoToken(email, "/", ADMIN_ACCESS_TTL_MS);

export const adminAccessCookieOptions = () => ({
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: ADMIN_ACCESS_TTL_MS
});

export const readCookie = (req, name) => {
  const header = req?.headers?.cookie;
  if (!header) return null;

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
};

export const adminEmailFromCookie = (req) => {
  const token = readCookie(req, ADMIN_ACCESS_COOKIE);
  if (!token) return null;
  const payload = verifySsoToken(token);
  return payload ? payload.email : null;
};

export const verifySsoToken = (token) => {
  if (typeof token !== "string" || !token.includes(".")) return null;

  const [body, signature] = token.split(".");
  const expected = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  const provided = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (provided.length !== expectedBuffer.length || !crypto.timingSafeEqual(provided, expectedBuffer)) {
    return null;
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (typeof payload.email !== "string" || typeof payload.next !== "string") return null;
  if (!payload.next.startsWith("/") || payload.next.startsWith("//")) return null;
  if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;

  return payload;
};
