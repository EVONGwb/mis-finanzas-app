import { eq } from "./db.ts";
import type { ApiContext, ApiUser } from "./shared.ts";

export type JwtPayload = { sub?: string; exp?: number; iat?: number };

export class InvalidSessionToken extends Error {
  constructor() {
    super("Invalid session token");
    this.name = "InvalidSessionToken";
  }
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

function parseExpiresIn(value: string | undefined): number {
  const match = String(value || "7d").trim().match(/^(\d+)\s*([smhd])$/i);
  if (!match) return 7 * 24 * 60 * 60;
  const multiplier = { s: 1, m: 60, h: 3600, d: 86400 }[match[2].toLowerCase() as "s" | "m" | "h" | "d"];
  return Number(match[1]) * multiplier;
}

function jwtKey(secret: string, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, usages);
}

export async function signToken(payload: Record<string, unknown>): Promise<string> {
  const secret = Deno.env.get("JWT_SECRET");
  if (!secret) throw new Error("JWT_SECRET is not configured");
  const now = Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = encodeBase64Url(new TextEncoder().encode(JSON.stringify({
    ...payload,
    iat: now,
    exp: now + parseExpiresIn(Deno.env.get("JWT_EXPIRES_IN"))
  })));
  const unsigned = `${header}.${body}`;
  const signature = await crypto.subtle.sign("HMAC", await jwtKey(secret, ["sign"]), new TextEncoder().encode(unsigned));
  return `${unsigned}.${encodeBase64Url(new Uint8Array(signature))}`;
}

export async function verifyToken(token: string): Promise<JwtPayload> {
  const secret = Deno.env.get("JWT_SECRET");
  if (!secret) throw new Error("JWT_SECRET is not configured");
  const parts = token.split(".");
  try {
    if (parts.length !== 3) throw new InvalidSessionToken();
    const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
    if (header?.alg !== "HS256") throw new InvalidSessionToken();
    const valid = await crypto.subtle.verify(
      "HMAC",
      await jwtKey(secret, ["verify"]),
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid) throw new InvalidSessionToken();
    const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1]))) as JwtPayload;
    if (typeof payload.exp !== "number" || payload.exp <= Date.now() / 1000) throw new InvalidSessionToken();
    if (typeof payload.sub !== "string" || !/^[a-f0-9]{24}$/i.test(payload.sub)) throw new InvalidSessionToken();
    return payload;
  } catch (error) {
    if (error instanceof InvalidSessionToken) throw error;
    throw new InvalidSessionToken();
  }
}

export function sessionCookie(token: string): string {
  const seconds = parseExpiresIn(Deno.env.get("JWT_EXPIRES_IN"));
  return `mf_session=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${seconds}`;
}

export function clearSessionCookie(): string {
  return "mf_session=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0";
}

export function getCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get("cookie") || "";
  for (const part of cookie.split(";")) {
    const index = part.indexOf("=");
    if (index < 0 || part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function tokenFromRequest(request: Request): string | null {
  const authorization = request.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || getCookie(request, "mf_session");
}

export async function loadUser(context: ApiContext, token?: string | null): Promise<ApiUser | null> {
  if (!token) return null;
  let payload: JwtPayload;
  try {
    payload = await verifyToken(token);
  } catch (error) {
    if (!(error instanceof InvalidSessionToken)) throw error;
    return null;
  }
  const rows = await context.db.select<Record<string, unknown>>("users", {
    select: "id,email,name,role,avatar,currency,promo_used,subscription_status,current_period_end,created_at,updated_at",
    id: eq(payload.sub!) as string,
    limit: "1"
  });
  const user = rows[0];
  if (!user) return null;
  return {
    _id: String(user.id),
    email: String(user.email || ""),
    name: String(user.name || ""),
    role: String(user.role || "user"),
    avatar: typeof user.avatar === "string" ? user.avatar : null,
    currency: String(user.currency || "EUR"),
    promoUsed: Boolean(user.promo_used),
    subscriptionStatus: user.subscription_status,
    currentPeriodEnd: user.current_period_end,
    createdAt: user.created_at,
    updatedAt: user.updated_at
  };
}
