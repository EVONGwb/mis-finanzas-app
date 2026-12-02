export class DatabaseError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, code?: string) {
    super("Supabase database request failed");
    this.name = "DatabaseError";
    this.status = status;
    this.code = code;
  }
}

export type Query = Record<string, string | number | boolean>;

export function serverApiKey(): string | null {
  const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeys) {
    try {
      const parsed = JSON.parse(secretKeys) as Record<string, unknown>;
      if (typeof parsed.default === "string" && parsed.default) return parsed.default;
    } catch {
      // Fall back to the legacy key while projects finish migrating key formats.
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || null;
}

export function eq(value: string | number | boolean): string {
  if (typeof value !== "string") return `eq.${value}`;
  const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
  return /[",\\():]/.test(value) ? `eq."${escaped}"` : `eq.${value}`;
}

export function isNull(): string {
  return "is.null";
}

export class SupabaseRestDatabase {
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(baseUrl: string, apiKey: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.apiKey = apiKey;
  }

  select<T>(table: string, query: Query): Promise<T[]> {
    return this.request<T[]>(`/rest/v1/${encodeURIComponent(table)}${this.query(query)}`);
  }

  insert<T>(table: string, rows: unknown, query: Query = {}): Promise<T[]> {
    return this.request<T[]>(`/rest/v1/${encodeURIComponent(table)}${this.query(query)}`, {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(rows)
    });
  }

  upsert<T>(table: string, rows: unknown, conflict: string): Promise<T[]> {
    return this.request<T[]>(`/rest/v1/${encodeURIComponent(table)}${this.query({ on_conflict: conflict })}`, {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(rows)
    });
  }

  update<T>(table: string, filters: Query, patch: unknown): Promise<T[]> {
    return this.request<T[]>(`/rest/v1/${encodeURIComponent(table)}${this.query(filters)}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(patch)
    });
  }

  delete<T>(table: string, filters: Query): Promise<T[]> {
    return this.request<T[]>(`/rest/v1/${encodeURIComponent(table)}${this.query(filters)}`, {
      method: "DELETE",
      headers: { Prefer: "return=representation" }
    });
  }

  async count(table: string, filters: Query = {}): Promise<number> {
    const params = new URLSearchParams({ select: "id" });
    for (const [key, value] of Object.entries(filters)) params.set(key, String(value));
    const headers = new Headers({
      apikey: this.apiKey,
      Prefer: "count=exact",
      Range: "0-0"
    });
    if (!this.apiKey.startsWith("sb_secret_")) headers.set("Authorization", `Bearer ${this.apiKey}`);
    const response = await fetch(`${this.baseUrl}/rest/v1/${encodeURIComponent(table)}?${params}`, {
      method: "HEAD",
      headers,
      signal: AbortSignal.timeout(12_000)
    });
    if (!response.ok) {
      let code: string | undefined;
      try {
        const payload = await response.json();
        code = typeof payload?.code === "string" ? payload.code : undefined;
      } catch {
        // Keep database response bodies out of client-visible errors.
      }
      throw new DatabaseError(response.status, code);
    }
    const total = response.headers.get("content-range")?.split("/").at(-1);
    const count = Number(total);
    if (!Number.isSafeInteger(count) || count < 0) throw new DatabaseError(502);
    return count;
  }

  rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    return this.request<T>(`/rest/v1/rpc/${encodeURIComponent(name)}`, {
      method: "POST",
      body: JSON.stringify(args)
    });
  }

  private query(query: Query): string {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) params.set(key, String(value));
    const serialized = params.toString();
    return serialized ? `?${serialized}` : "";
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("apikey", this.apiKey);
    // Opaque sb_secret keys are API keys, not JWTs. Supabase's gateway
    // translates them from apikey; a Bearer value would fail JWT validation.
    if (!this.apiKey.startsWith("sb_secret_")) {
      headers.set("Authorization", `Bearer ${this.apiKey}`);
    }
    headers.set("Accept", "application/json");
    if (init.body) headers.set("Content-Type", "application/json");

    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(12_000)
    });
    if (!response.ok) {
      let code: string | undefined;
      try {
        const payload = await response.json();
        code = typeof payload?.code === "string" ? payload.code : undefined;
      } catch {
        // Do not leak database error messages into API responses.
      }
      throw new DatabaseError(response.status, code);
    }
    if (response.status === 204) return null as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : null) as T;
  }
}
