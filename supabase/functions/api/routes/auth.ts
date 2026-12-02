import * as bcrypt from "bcryptjs";
import { clearSessionCookie, getCookie, InvalidSessionToken, sessionCookie, signToken, type JwtPayload, verifyToken } from "../auth.ts";
import { eq } from "../db.ts";
import { ApiError, objectId, ok, type ApiContext, type ApiUser, type Route } from "../shared.ts";

type UserRow = Record<string, unknown> & { id: string; email: string; password_hash?: string | null };

function value(body: Record<string, unknown>, key: string): string {
  return typeof body[key] === "string" ? (body[key] as string).trim() : "";
}

function validEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function publicUser(row: UserRow): ApiUser {
  return {
    _id: row.id,
    email: row.email,
    name: String(row.name || ""),
    role: String(row.role || "user"),
    avatar: typeof row.avatar === "string" ? row.avatar : null,
    currency: String(row.currency || "EUR")
  };
}

async function findByEmail(context: ApiContext, email: string): Promise<UserRow | null> {
  const rows = await context.db.select<UserRow>("users", {
    select: "id,email,name,role,password_hash,google_id,avatar,currency",
    email: eq(email),
    limit: "1"
  });
  return rows[0] || null;
}

function withCookie(response: Response, cookie: string): Response {
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", cookie);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function googleProfile(context: ApiContext): Promise<{ email: string; name: string; picture: string | null; googleId: string }> {
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  if (!clientId) throw new ApiError(503, "Inicio con Google no disponible");
  const idToken = value(context.body, "idToken");
  const accessToken = value(context.body, "accessToken");
  if (!idToken && !accessToken) throw new ApiError(400, "Falta idToken o accessToken");

  let claims: Record<string, unknown>;
  let profile: Record<string, unknown>;
  if (idToken) {
    const url = new URL("https://oauth2.googleapis.com/tokeninfo");
    url.searchParams.set("id_token", idToken);
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new ApiError(401, "Token de Google inválido");
    claims = await response.json();
    const issuer = claims.iss;
    if (claims.aud !== clientId || !["accounts.google.com", "https://accounts.google.com"].includes(String(issuer))) {
      throw new ApiError(401, "Token de Google inválido");
    }
    if (claims.email_verified !== true && claims.email_verified !== "true") {
      throw new ApiError(401, "La cuenta de Google no tiene el email verificado");
    }
    profile = claims;
  } else {
    const tokenInfoUrl = new URL("https://oauth2.googleapis.com/tokeninfo");
    tokenInfoUrl.searchParams.set("access_token", accessToken);
    const tokenResponse = await fetch(tokenInfoUrl, { signal: AbortSignal.timeout(8000) });
    if (!tokenResponse.ok) throw new ApiError(401, "Token de Google inválido");
    claims = await tokenResponse.json();
    if (claims.aud && claims.aud !== clientId) throw new ApiError(401, "Token de Google inválido");

    const profileResponse = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000)
    });
    if (!profileResponse.ok) throw new ApiError(401, "Token de Google inválido");
    profile = await profileResponse.json();
    if (profile.email_verified !== true) throw new ApiError(401, "La cuenta de Google no tiene el email verificado");
  }

  const email = String(profile.email || "").toLowerCase();
  const googleId = String(profile.sub || "");
  if (!validEmail(email) || !googleId) throw new ApiError(401, "Token inválido (sin email)");
  return {
    email,
    googleId,
    name: String(profile.name || ""),
    picture: typeof profile.picture === "string" ? profile.picture : null
  };
}

async function googleLogin(context: ApiContext): Promise<Response> {
  const profile = await googleProfile(context);
  let user = await findByEmail(context, profile.email);
  if (!user) {
    const inserted = await context.db.insert<UserRow>("users", {
      id: objectId(),
      email: profile.email,
      name: profile.name,
      google_id: profile.googleId,
      avatar: profile.picture,
      role: "user",
      currency: "EUR"
    });
    user = inserted[0] || null;
    if (!user) user = await findByEmail(context, profile.email);
  } else if (!user.google_id) {
    const patch: Record<string, unknown> = { google_id: profile.googleId };
    if (!user.avatar && profile.picture) patch.avatar = profile.picture;
    const updated = await context.db.update<UserRow>("users", { id: eq(user.id) }, patch);
    user = updated[0] || { ...user, ...patch };
  }
  if (!user) throw new ApiError(500, "No se pudo iniciar sesión");

  const token = await signToken({ sub: user.id });
  return withCookie(ok({ token, user: publicUser(user) }), sessionCookie(token));
}

async function getSession(context: ApiContext): Promise<Response> {
  const token = getCookie(context.request, "mf_session");
  if (!token) return ok({ authenticated: false });

  let payload: JwtPayload;
  try {
    payload = await verifyToken(token);
  } catch (error) {
    if (!(error instanceof InvalidSessionToken)) throw error;
    return withCookie(ok({ authenticated: false }), clearSessionCookie());
  }
  const rows = await context.db.select<UserRow>("users", {
    select: "id,email,name,role,avatar,currency,promo_used,subscription_status,current_period_end,created_at,updated_at",
    id: eq(payload.sub!),
    limit: "1"
  });
  const user = rows[0];
  if (!user) return withCookie(ok({ authenticated: false }), clearSessionCookie());
  return ok({ authenticated: true, user: publicUser(user) });
}

async function registerAdmin(context: ApiContext): Promise<Response> {
  const email = value(context.body, "email").toLowerCase();
  const password = value(context.body, "password");
  const name = value(context.body, "name");
  const role = value(context.body, "role") || "user";
  if (!email || !password) throw new ApiError(400, "Falta email o password");
  if (!validEmail(email)) throw new ApiError(400, "Email inválido");
  if (password.length < 6) throw new ApiError(400, "Password mínimo 6 caracteres");
  if (!["user", "admin"].includes(role)) throw new ApiError(400, "Role inválido");
  if (await findByEmail(context, email)) throw new ApiError(409, "Ese email ya existe");

  const passwordHash = await bcrypt.hash(password, 10);
  const users = await context.db.insert<UserRow>("users", {
    id: objectId(), email, name, role, password_hash: passwordHash, currency: "EUR"
  });
  const user = users[0];
  if (!user) throw new ApiError(500, "No se pudo crear el usuario");
  return ok({ _id: user.id, email: user.email, name: user.name, role: user.role }, 201);
}

export const authRoutes: Route[] = [
  {
    method: "POST", path: "/auth/register",
    handler: () => { throw new ApiError(410, "Registro con email/contraseña deshabilitado. Usa Google."); }
  },
  {
    method: "POST", path: "/auth/login",
    handler: async (context) => {
      const email = value(context.body, "email").toLowerCase();
      const password = value(context.body, "password");
      if (!email || !password) throw new ApiError(400, "Falta email o contraseña");
      const user = await findByEmail(context, email);
      const passwordMatches = user?.password_hash ? await bcrypt.compare(password, user.password_hash) : false;
      if (!passwordMatches) {
        throw new ApiError(401, "Credenciales inválidas");
      }
      const token = await signToken({ sub: user.id });
      return withCookie(ok({ token, user: publicUser(user) }), sessionCookie(token));
    }
  },
  { method: "POST", path: "/auth/google", handler: googleLogin },
  { method: "POST", path: "/auth/logout", handler: () => withCookie(ok(), clearSessionCookie()) },
  { method: "GET", path: "/auth/session", handler: getSession },
  { method: "POST", path: "/auth/register-admin", auth: true, role: "admin", handler: registerAdmin },
  {
    method: "GET", path: "/auth/me", auth: true,
    handler: ({ user }) => ok(user)
  },
  {
    method: "PUT", path: "/auth/profile", auth: true,
    handler: async (context) => {
      const patch: Record<string, unknown> = {};
      if (typeof context.body.name === "string") patch.name = context.body.name;
      if (typeof context.body.currency === "string") patch.currency = context.body.currency;
      if (!Object.keys(patch).length) return ok(context.user);
      const updated = await context.db.update<UserRow>("users", { id: eq(context.user!._id) }, patch);
      const user = updated[0];
      if (!user) throw new ApiError(404, "Usuario no encontrado");
      return ok({ _id: user.id, email: user.email, name: user.name, role: user.role, currency: user.currency });
    }
  }
];
