import { SupabaseRestDatabase } from "./db.ts";

export type ApiUser = {
  _id: string;
  email: string;
  name: string;
  role: string;
  avatar?: string | null;
  currency?: string;
  [key: string]: unknown;
};

export type ApiContext = {
  request: Request;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  rawBody: string;
  db: SupabaseRestDatabase;
  user: ApiUser | null;
};

export type Route = {
  method: string;
  path: string;
  auth?: boolean;
  role?: string;
  handler: (context: ApiContext) => Response | Promise<Response>;
};

export class ApiError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

export function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const resultHeaders = new Headers(headers);
  resultHeaders.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { status, headers: resultHeaders });
}

export function ok(data?: unknown, status = 200): Response {
  return json(data === undefined ? { ok: true } : { ok: true, data }, status);
}

export function fail(status: number, message: string, details?: unknown): Response {
  return json({
    ok: false,
    error: { message, ...(details ? { details } : {}) }
  }, status);
}

export function objectId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export function mongoId(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "$oid" in value) {
    return String((value as { $oid: unknown }).$oid);
  }
  return "";
}

export function mongoDate(value: unknown): string | null {
  if (value == null) return null;
  let dateValue = value;
  if (typeof value === "object" && value !== null && "$date" in value) {
    dateValue = (value as { $date: unknown }).$date;
  }
  if (typeof dateValue === "object" && dateValue !== null) {
    dateValue = (dateValue as { $numberLong?: unknown; $numberInt?: unknown }).$numberLong
      ?? (dateValue as { $numberInt?: unknown }).$numberInt;
  }
  const numeric = typeof dateValue === "string" && /^-?\d+$/.test(dateValue)
    ? Number(dateValue)
    : dateValue;
  const date = typeof numeric === "number" ? new Date(numeric) : new Date(String(numeric));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
