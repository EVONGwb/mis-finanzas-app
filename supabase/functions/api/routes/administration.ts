import * as bcrypt from "bcryptjs";
import { eq, type Query } from "../db.ts";
import { ApiError, objectId, ok, type ApiContext, type ApiUser, type Route } from "../shared.ts";

type UserRow = Record<string, unknown> & { id: string; email: string; role: string };

const userColumns = "id,email,name,role,avatar,currency,created_at,updated_at";

function publicUser(row: UserRow): ApiUser {
  return {
    _id: row.id,
    email: row.email,
    name: String(row.name || ""),
    role: String(row.role || "user"),
    avatar: typeof row.avatar === "string" ? row.avatar : null,
    currency: String(row.currency || "EUR"),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function requiredText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function validId(value: string): boolean {
  return /^[a-f0-9]{24}$/i.test(value);
}

function validEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

async function findUser(context: ApiContext, id: string): Promise<UserRow | null> {
  if (!validId(id)) throw new ApiError(400, "ID inválido");
  const rows = await context.db.select<UserRow>("users", {
    select: `${userColumns},password_hash,google_id,stripe_customer_id,stripe_subscription_id,subscription_status,current_period_end,promo_used,biometric_enabled,webauthn_credentials,webauthn_current_challenge`,
    id: eq(id),
    limit: "1"
  });
  return rows[0] || null;
}

async function writeAudit(
  context: ApiContext,
  action: string,
  entity: string,
  entityId: string,
  message: string,
  before?: unknown,
  after?: unknown
): Promise<void> {
  try {
    await context.db.insert("audit_logs", {
      id: objectId(),
      actor: context.user ? { userId: context.user._id, email: context.user.email, role: context.user.role } : null,
      action,
      entity,
      entity_id: entityId,
      message,
      before_data: before ?? null,
      after_data: after ?? null,
      meta: {
        ip: context.request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null,
        userAgent: context.request.headers.get("user-agent"),
        origin: context.request.headers.get("origin"),
        path: context.request.url,
        method: context.request.method
      }
    });
  } catch {
    // Auditing is best-effort, as it is in the existing API.
  }
}

async function createAdminUser(context: ApiContext, withPassword: boolean): Promise<Response> {
  const email = requiredText(context.body.email).toLowerCase();
  const name = requiredText(context.body.name);
  const role = requiredText(context.body.role) || "user";
  const password = requiredText(context.body.password);
  if (!email || (withPassword && !password)) throw new ApiError(400, withPassword ? "Email y contraseña son obligatorios" : "Falta email");
  if (!validEmail(email)) throw new ApiError(400, "Email inválido");
  if (!["user", "admin"].includes(role)) throw new ApiError(400, "Rol inválido");
  if (withPassword && password.length < 6) throw new ApiError(400, "La contraseña debe tener al menos 6 caracteres");

  const existing = await context.db.select<UserRow>("users", { select: "id", email: eq(email), limit: "1" });
  if (existing.length) throw new ApiError(409, "Ese email ya existe");
  const row: Record<string, unknown> = {
    id: objectId(), email, name, role, currency: "EUR"
  };
  if (withPassword) row.password_hash = await bcrypt.hash(password, 10);
  let inserted: UserRow[];
  try {
    inserted = await context.db.insert<UserRow>("users", row);
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") throw new ApiError(409, "Ese email ya existe");
    throw error;
  }
  const user = inserted[0];
  if (!user) throw new ApiError(500, "No se pudo crear el usuario");
  const safe = publicUser(user);
  await writeAudit(context, "USER_CREATE", "User", user.id, `User created: ${email}`, undefined, safe);
  return ok(safe, 201);
}

async function updateUser(context: ApiContext, id: string): Promise<Response> {
  const patch: Record<string, unknown> = {};
  if (typeof context.body.name === "string") patch.name = context.body.name.trim();
  if (typeof context.body.role === "string") {
    if (!["admin", "user"].includes(context.body.role)) throw new ApiError(400, "Role inválido", { allowed: ["user", "admin"] });
    patch.role = context.body.role;
  }
  if (!Object.keys(patch).length) throw new ApiError(400, "No hay cambios para guardar");
  const before = await findUser(context, id);
  if (!before) throw new ApiError(404, "Usuario no encontrado");
  const rows = await context.db.update<UserRow>("users", { id: eq(id) }, patch);
  const updated = rows[0];
  if (!updated) throw new ApiError(404, "Usuario no encontrado");
  await writeAudit(context, patch.role ? "USER_ROLE_CHANGE" : "USER_UPDATE", "User", id, `User updated: ${updated.email}`, publicUser(before), publicUser(updated));
  return ok(publicUser(updated));
}

async function changeRole(context: ApiContext, id: string): Promise<Response> {
  const role = requiredText(context.body.role);
  if (!["admin", "user"].includes(role)) throw new ApiError(400, "Rol inválido");
  if (context.user?._id === id && role !== "admin") throw new ApiError(403, "No puedes quitarte el rol de administrador a ti mismo");
  const user = await findUser(context, id);
  if (!user) throw new ApiError(404, "Usuario no encontrado");
  const updated = (await context.db.update<UserRow>("users", { id: eq(id) }, { role }))[0];
  if (!updated) throw new ApiError(404, "Usuario no encontrado");
  await writeAudit(context, "USER_ROLE_CHANGE", "User", id, `Role changed from ${user.role} to ${role} for ${user.email}`, { role: user.role }, { role });
  return ok({ _id: id, role });
}

async function resetPassword(context: ApiContext, id: string): Promise<Response> {
  const password = requiredText(context.body.password);
  if (password.length < 6) throw new ApiError(400, "La contraseña debe tener al menos 6 caracteres");
  const user = await findUser(context, id);
  if (!user) throw new ApiError(404, "Usuario no encontrado");
  const passwordHash = await bcrypt.hash(password, 10);
  await context.db.update("users", { id: eq(id) }, { password_hash: passwordHash });
  await writeAudit(context, "USER_PASSWORD_RESET", "User", id, `Password reset for ${user.email}`, { _id: id, email: user.email });
  return ok({ message: "Contraseña actualizada correctamente" });
}

async function deleteUser(context: ApiContext, id: string): Promise<Response> {
  if (!validId(id)) throw new ApiError(400, "ID inválido");
  if (context.user?._id === id) throw new ApiError(403, "No puedes eliminar tu propia cuenta desde aquí");
  const user = await findUser(context, id);
  if (!user) throw new ApiError(404, "Usuario no encontrado");
  try {
    await context.db.delete("users", { id: eq(id) });
  } catch (error) {
    if ((error as { code?: string })?.code === "23503") {
      throw new ApiError(409, "No se puede eliminar este usuario mientras tenga datos asociados");
    }
    throw error;
  }
  await writeAudit(context, "USER_DELETE", "User", id, `User deleted: ${user.email}`, publicUser(user));
  return ok({ message: "Usuario eliminado" });
}

function sum(rows: Array<{ amount?: unknown }>): number {
  return rows.reduce((total, row) => total + Number(row.amount || 0), 0);
}

async function dashboardStats(context: ApiContext): Promise<Response> {
  const [userCount, incomeCount, expenseCount, incomeRows, expenseRows, recentUsers, logs] = await Promise.all([
    context.db.count("users"),
    context.db.count("incomes"),
    context.db.count("expenses"),
    context.db.select<{ amount: unknown }>("incomes", { select: "amount" }),
    context.db.select<{ amount: unknown }>("expenses", { select: "amount" }),
    context.db.select<UserRow>("users", { select: userColumns, order: "created_at.desc", limit: "5" }),
    context.db.select<Record<string, unknown>>("audit_logs", { select: "*", order: "created_at.desc", limit: "5" })
  ]);
  const actorIds = [...new Set(logs.map((row) => {
    const actor = row.actor as Record<string, unknown> | null;
    return typeof actor?.userId === "string" ? actor.userId : "";
  }).filter(Boolean))];
  const actorQuery: Query = { select: "id,name,email" };
  if (actorIds.length) actorQuery.id = `in.(${actorIds.map((id) => `"${id}"`).join(",")})`;
  const actors = actorIds.length ? await context.db.select<Record<string, unknown>>("users", actorQuery) : [];
  const actorMap = new Map(actors.map((user) => [String(user.id), user]));
  const recentLogs = logs.map((row) => {
    const actor = row.actor as Record<string, unknown> | null;
    const actorUser = actor && typeof actor.userId === "string" ? actorMap.get(actor.userId) : undefined;
    return {
      ...row,
      entityId: row.entity_id,
      before: row.before_data,
      after: row.after_data,
      createdAt: row.created_at,
      actor: actor ? { ...actor, userId: actorUser || actor.userId } : null
    };
  });
  return ok({
    counts: { users: userCount, incomes: incomeCount, expenses: expenseCount },
    financials: { totalIncomeAmount: sum(incomeRows), totalExpenseAmount: sum(expenseRows) },
    recentUsers: recentUsers.map(publicUser),
    recentLogs
  });
}

async function listAudit(context: ApiContext): Promise<Response> {
  const page = Math.max(1, Number.parseInt(context.query.get("page") || "1", 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(context.query.get("limit") || "50", 10) || 50));
  const filters: Query = {
    select: "*",
    order: "created_at.desc",
    limit: String(limit),
    offset: String((page - 1) * limit)
  };
  const action = context.query.get("action");
  const entity = context.query.get("entity");
  const actorEmail = context.query.get("actorEmail");
  if (action) filters.action = eq(action);
  if (entity) filters.entity = eq(entity);
  if (actorEmail) {
    const safePattern = actorEmail.replace(/[\\%_*]/g, "\\$&");
    filters["actor->>email"] = `ilike.*${safePattern}*`;
  }
  const rows = await context.db.select<Record<string, unknown>>("audit_logs", filters);
  const actorIds = [...new Set(rows.map((row) => {
    const actor = row.actor as Record<string, unknown> | null;
    return typeof actor?.userId === "string" ? actor.userId : "";
  }).filter(Boolean))];
  const actors = actorIds.length ? await context.db.select<Record<string, unknown>>("users", {
    select: "id,name,email",
    id: `in.(${actorIds.map((id) => `"${id}"`).join(",")})`
  }) : [];
  const actorMap = new Map(actors.map((user) => [String(user.id), user]));
  const items = rows.map((row) => {
    const actor = row.actor as Record<string, unknown> | null;
    const actorUser = actor && typeof actor.userId === "string" ? actorMap.get(actor.userId) : undefined;
    return {
      ...row,
      entityId: row.entity_id,
      before: row.before_data,
      after: row.after_data,
      createdAt: row.created_at,
      actor: actor ? { ...actor, userId: actorUser || actor.userId } : null
    };
  });
  // The legacy endpoint reports total pages. Cap the scan to a defensible number;
  // the normal dashboard only requests a small, recent window.
  const countFilters = Object.fromEntries(Object.entries(filters).filter(([key]) => !["select", "order", "limit", "offset"].includes(key)));
  const total = await context.db.count("audit_logs", countFilters);
  return ok({ items, total, page, limit, pages: Math.ceil(total / limit) });
}

export const administrationRoutes: Route[] = [
  { method: "GET", path: "/users", auth: true, handler: async (context) => {
    const rows = await context.db.select<UserRow>("users", { select: userColumns, order: "created_at.desc", limit: "200" });
    return ok(rows.map(publicUser));
  } },
  { method: "POST", path: "/users", auth: true, role: "admin", handler: (context) => createAdminUser(context, false) },
  { method: "GET", path: "/users/:id", auth: true, handler: async (context) => {
    const user = await findUser(context, context.params.id);
    if (!user) throw new ApiError(404, "Usuario no encontrado");
    return ok(publicUser(user));
  } },
  { method: "PATCH", path: "/users/:id", auth: true, role: "admin", handler: (context) => updateUser(context, context.params.id) },
  { method: "DELETE", path: "/users/:id", auth: true, role: "admin", handler: (context) => deleteUser(context, context.params.id) },
  { method: "GET", path: "/admin/dashboard", auth: true, role: "admin", handler: dashboardStats },
  { method: "GET", path: "/admin/users", auth: true, role: "admin", handler: async (context) => {
    const rows = await context.db.select<UserRow>("users", { select: userColumns, order: "created_at.desc" });
    return ok(rows.map(publicUser));
  } },
  { method: "POST", path: "/admin/users", auth: true, role: "admin", handler: (context) => createAdminUser(context, true) },
  { method: "PATCH", path: "/admin/users/:id/role", auth: true, role: "admin", handler: (context) => changeRole(context, context.params.id) },
  { method: "PATCH", path: "/admin/users/:id/password", auth: true, role: "admin", handler: (context) => resetPassword(context, context.params.id) },
  { method: "DELETE", path: "/admin/users/:id", auth: true, role: "admin", handler: (context) => deleteUser(context, context.params.id) },
  { method: "GET", path: "/audit", auth: true, role: "admin", handler: listAudit }
];
