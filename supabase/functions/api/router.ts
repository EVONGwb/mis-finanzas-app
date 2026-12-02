import { loadUser, tokenFromRequest } from "./auth.ts";
import { serverApiKey, SupabaseRestDatabase } from "./db.ts";
import { ApiError, fail, type ApiContext, type Route } from "./shared.ts";

function normalizePath(pathname: string): string {
  const functionPrefix = "/functions/v1/api";
  const functionIndex = pathname.indexOf(functionPrefix);
  if (functionIndex >= 0) return pathname.slice(functionIndex + functionPrefix.length) || "/";
  if (pathname === "/api") return "/";
  if (pathname.startsWith("/api/")) return pathname.slice(4);
  return pathname || "/";
}

function matchPath(template: string, actual: string): Record<string, string> | null {
  const expected = template.split("/").filter(Boolean);
  const received = actual.split("/").filter(Boolean);
  if (expected.length !== received.length) return null;
  const params: Record<string, string> = {};
  for (let index = 0; index < expected.length; index++) {
    const segment = expected[index];
    if (segment.startsWith(":")) {
      try {
        params[segment.slice(1)] = decodeURIComponent(received[index]);
      } catch {
        return null;
      }
    } else if (segment !== received[index]) {
      return null;
    }
  }
  return params;
}

const allowedOrigins = new Set([
  "https://misfinanzas.es",
  "https://www.misfinanzas.es",
  "https://mis-finanzas-app.vercel.app",
  "https://mis-finanzas-app-nine.vercel.app",
  "https://mis-finanzas-app-git-codex-supabase-migration-hgfon.vercel.app",
  "https://traec4kjypht.vercel.app",
  "http://localhost:5173",
  "http://localhost:5176",
  "http://127.0.0.1:5176"
]);

function originAllowed(origin: string, configured: string[]): boolean {
  if (allowedOrigins.has(origin)) return true;
  if (configured.includes(origin)) return true;
  return /^https?:\/\/localhost:\d+$/.test(origin) || /^https?:\/\/127\.0\.0\.1:\d+$/.test(origin);
}

function withCors(response: Response, origin: string | null): Response {
  const headers = new Headers(response.headers);
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.append("Vary", "Origin");
  }
  headers.set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization,Content-Type,Stripe-Signature,Apikey,X-Client-Info");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function errorResponse(error: unknown): Response {
  if (error instanceof ApiError) return fail(error.status, error.message, error.details);
  console.error("API request failed", error instanceof Error ? error.name : "unknown");
  return fail(500, "Error interno");
}

function clientAddress(request: Request): string {
  const cloudflareAddress = request.headers.get("cf-connecting-ip")?.trim();
  if (cloudflareAddress && /^[0-9a-fA-F:.]{3,64}$/.test(cloudflareAddress)) return cloudflareAddress;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  const nearestAddress = forwarded?.at(-1);
  if (nearestAddress && /^[0-9a-fA-F:.]{3,64}$/.test(nearestAddress)) return nearestAddress;
  return "unknown";
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

async function checkGlobalRateLimit(request: Request, db: SupabaseRestDatabase): Promise<boolean> {
  const windowMs = positiveInteger(Deno.env.get("RATE_LIMIT_WINDOW_MS"), 60_000);
  const maxRequests = positiveInteger(Deno.env.get("RATE_LIMIT_MAX"), 120);
  const input = `global:${clientAddress(request)}`;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)));
  const keyHash = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return db.rpc<boolean>("api_consume_rate_limit", {
    p_key_hash: keyHash,
    p_limit: maxRequests,
    p_window_seconds: Math.max(1, Math.ceil(windowMs / 1000))
  });
}

export async function handleApi(request: Request, routes: Route[]): Promise<Response> {
  const origin = request.headers.get("origin");
  const configuredOrigins = (Deno.env.get("CORS_ORIGINS") || "").split(",").map((item) => item.trim()).filter(Boolean);
  if (origin && !originAllowed(origin, configuredOrigins)) return withCors(fail(403, "Origen no permitido"), null);
  if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }), origin);

  const url = new URL(request.url);
  const path = normalizePath(url.pathname);
  const routeMatch = routes
    .filter((route) => route.method.toUpperCase() === request.method.toUpperCase())
    .map((route) => ({ route, params: matchPath(route.path, path) }))
    .find((match) => match.params !== null);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = serverApiKey();
  if (!supabaseUrl || !serviceKey) return withCors(fail(503, "Servicio no disponible"), origin);
  const db = new SupabaseRestDatabase(supabaseUrl, serviceKey);

  try {
    if (!(await checkGlobalRateLimit(request, db))) {
      const response = fail(429, "Demasiadas solicitudes. Inténtalo más tarde.");
      response.headers.set("Retry-After", String(Math.max(1, Math.ceil(positiveInteger(Deno.env.get("RATE_LIMIT_WINDOW_MS"), 60_000) / 1000))));
      return withCors(response, origin);
    }
  } catch (error) {
    return withCors(errorResponse(error), origin);
  }

  if (!routeMatch || !routeMatch.params) return withCors(fail(404, "Ruta no encontrada", { path }), origin);

  let rawBody = "";
  let body: Record<string, unknown> = {};
  if (!["GET", "HEAD"].includes(request.method.toUpperCase())) {
    rawBody = await request.text();
    if (rawBody && (request.headers.get("content-type") || "").includes("application/json")) {
      try {
        const parsed = JSON.parse(rawBody);
        body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return withCors(fail(400, "JSON inválido"), origin);
      }
    }
  }

  const context: ApiContext = {
    request,
    path,
    params: routeMatch.params,
    query: url.searchParams,
    body,
    rawBody,
    db,
    user: null
  };
  try {
    const route = routeMatch.route;
    if (route.auth) {
      context.user = await loadUser(context, tokenFromRequest(request));
      if (!context.user) throw new ApiError(401, "No autenticado");
    }
    if (route.role && context.user?.role !== route.role) throw new ApiError(403, "No autorizado");
    return withCors(await route.handler(context), origin);
  } catch (error) {
    return withCors(errorResponse(error), origin);
  }
}
