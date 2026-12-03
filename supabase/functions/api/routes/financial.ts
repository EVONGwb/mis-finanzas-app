import { DatabaseError, eq } from "../db.ts";
import { ApiError, json, objectId, ok, type ApiContext, type Route } from "../shared.ts";

type Row = Record<string, unknown> & { id: string };
type Handler = (context: ApiContext) => Promise<Response>;

const DEFAULT_DEDUCTIONS = {
  commonContingencies: 4.85,
  unemploymentAccident: 1.65,
  irpf: 20,
  other: 0,
  otherConcept: ""
};
const DEFAULT_SUPPLEMENTS = {
  benefits: 0,
  agreementBonus: 0,
  proratedPayments: 0,
  voluntaryImprovement: 0,
  other: 0,
  otherConcept: ""
};
const DEFAULT_LIMIT_RULE = { enabled: false, amount: 1600 };

function currentUserId(context: ApiContext): string {
  if (!context.user?._id) throw new ApiError(401, "No autenticado");
  return context.user._id;
}

function guarded(handler: Handler): Handler {
  return async (context) => {
    try {
      return await handler(context);
    } catch (error) {
      if (error instanceof DatabaseError) {
        if (error.code === "23505") throw new ApiError(409, "Ya existe un registro con esos datos");
        if (error.code === "23503") throw new ApiError(409, "El registro tiene datos asociados y no se puede eliminar");
        if (error.code === "P0002") throw new ApiError(404, "No encontrado");
        if (error.code === "23514" || error.code === "22P02") throw new ApiError(400, "Datos inválidos");
      }
      throw error;
    }
  };
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function has(value: unknown): boolean {
  return value !== undefined && value !== null;
}

function numberValue(value: unknown): number {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return NaN;
    const normalized = trimmed.includes(",") ? trimmed.replace(/\./g, "").replace(",", ".") : trimmed;
    return Number(normalized);
  }
  return Number(value);
}

function receiptAmount(value: unknown): number {
  const raw = String(value ?? "").trim().replace(/[^\d.,]/g, "");
  if (!raw) return 0;
  const parsed = raw.includes(",")
    ? Number(raw.replace(/\./g, "").replace(",", "."))
    : Number(raw.replace(/\.(?=\d{3}(?:\.|$))/g, ""));
  return Number.isFinite(parsed) ? parsed : NaN;
}

function validDate(value: unknown, label = "date"): string {
  if (!has(value) || value === "") throw new ApiError(400, `Falta ${label}`);
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new ApiError(400, `${label} inválida`);
  return date.toISOString();
}

function period(context: ApiContext, required = false): { month: number; year: number } | null {
  const monthValue = context.query.get("month");
  const yearValue = context.query.get("year");
  if (!monthValue || !yearValue) {
    if (required) throw new ApiError(400, "Faltan month/year");
    return null;
  }
  const month = Number(monthValue);
  const year = Number(yearValue);
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 1970 || year > 3000) {
    throw new ApiError(400, "Mes/año inválido");
  }
  return { month, year };
}

function datePeriod(date: string): { month: number; year: number } {
  const parsed = new Date(date);
  return { month: parsed.getUTCMonth() + 1, year: parsed.getUTCFullYear() };
}

function companyFromRow(row: Row): Record<string, unknown> {
  return {
    _id: row.id,
    user: row.user_id,
    name: row.name,
    hourlyRateDefault: Number(row.hourly_rate_default ?? 0),
    nightHourlyRateDefault: Number(row.night_hourly_rate_default ?? 0),
    isActive: row.is_active !== false,
    deductions: row.deductions || { ...DEFAULT_DEDUCTIONS },
    supplements: row.supplements || { ...DEFAULT_SUPPLEMENTS },
    limitRule: row.limit_rule || { ...DEFAULT_LIMIT_RULE },
    description: row.description ?? undefined,
    monthlyOverrides: Array.isArray(row.monthly_overrides) ? row.monthly_overrides : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function workEntryFromRow(row: Row, company?: Record<string, unknown> | string | null): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    _id: row.id,
    user: row.user_id,
    company: company === undefined ? row.company_id : company,
    date: row.work_date,
    hours: Number(row.hours),
    normalHours: Number(row.normal_hours ?? row.hours ?? 0),
    nightHours: Number(row.night_hours ?? 0),
    hourlyRate: Number(row.hourly_rate ?? 0),
    nightHourlyRate: Number(row.night_hourly_rate ?? 0),
    total: Number(row.total ?? 0),
    notes: row.notes ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
  return entry;
}

function incomeFromRow(row: Row): Record<string, unknown> {
  return {
    _id: row.id,
    user: row.user_id,
    date: row.income_date,
    amount: Number(row.amount),
    category: row.category,
    concept: row.concept,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function expenseFromRow(row: Row): Record<string, unknown> {
  return {
    _id: row.id,
    user: row.user_id,
    date: row.expense_date,
    amount: Number(row.amount),
    category: row.category,
    concept: row.concept,
    paymentMethod: row.payment_method,
    type: row.expense_type,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function receiptFromRow(row: Row, company: Record<string, unknown> | null): Record<string, unknown> {
  return {
    _id: row.id,
    user: row.user_id,
    company,
    year: Number(row.year),
    month: Number(row.month),
    amountReceived: Number(row.amount_received),
    payrollAmount: Number(row.payroll_amount ?? 0),
    extraAmount: Number(row.extra_amount ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mergeObject(base: unknown, patch: unknown): Record<string, unknown> {
  const existing = base && typeof base === "object" && !Array.isArray(base)
    ? base as Record<string, unknown>
    : {};
  const incoming = patch && typeof patch === "object" && !Array.isArray(patch)
    ? patch as Record<string, unknown>
    : {};
  return { ...existing, ...incoming };
}

function effectiveRate(company: Row, month: number, year: number): number {
  const overrides = Array.isArray(company.monthly_overrides) ? company.monthly_overrides : [];
  const override = overrides.find((item) => item && typeof item === "object" &&
    Number((item as Record<string, unknown>).month) === month &&
    Number((item as Record<string, unknown>).year) === year) as Record<string, unknown> | undefined;
  return Number(override?.hourlyRateDefault ?? company.hourly_rate_default ?? 0);
}

function effectiveNightRate(company: Row, month: number, year: number): number {
  const overrides = Array.isArray(company.monthly_overrides) ? company.monthly_overrides : [];
  const override = overrides.find((item) => item && typeof item === "object" &&
    Number((item as Record<string, unknown>).month) === month &&
    Number((item as Record<string, unknown>).year) === year) as Record<string, unknown> | undefined;
  return Number(override?.nightHourlyRateDefault ?? company.night_hourly_rate_default ?? 0);
}

async function findOwnedCompany(context: ApiContext, id: string): Promise<Row | null> {
  const userId = currentUserId(context);
  const rows = await context.db.select<Row>("companies", {
    select: "*", id: eq(id), user_id: eq(userId), limit: "1"
  });
  return rows[0] || null;
}

async function selectAll<T extends Row>(
  context: ApiContext,
  table: string,
  query: Record<string, string | number | boolean>
): Promise<T[]> {
  const rows: T[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const page = await context.db.select<T>(table, { ...query, limit: String(pageSize), offset: String(offset) });
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

async function monthIsLocked(context: ApiContext, userId: string, month: number, year: number): Promise<boolean> {
  const rows = await context.db.select<Row>("monthly_closings", {
    select: "id", user_id: eq(userId), month: eq(month), year: eq(year), is_locked: eq(true), limit: "1"
  });
  return rows.length > 0;
}

async function syncWorkEntriesRates(context: ApiContext, userId: string, from?: string | null, to?: string | null): Promise<void> {
  if (!from || !to) return;
  const start = validDate(from, "from");
  const end = validDate(to, "to");
  if (new Date(start) > new Date(end)) throw new ApiError(400, "Rango de fechas inválido");

  const [entries, companies, closings] = await Promise.all([
    selectAll<Row>(context, "work_entries", {
      select: "*", user_id: eq(userId), work_date: `gte.${start}`, and: `(work_date.lte.${end})`, order: "work_date.asc"
    }),
    selectAll<Row>(context, "companies", { select: "*", user_id: eq(userId) }),
    context.db.select<Row>("monthly_closings", { select: "month,year,is_locked", user_id: eq(userId) })
  ]);
  const companyById = new Map(companies.map((company) => [company.id, company]));
  const lockedPeriods = new Set(closings.filter((closing) => closing.is_locked === true)
    .map((closing) => `${Number(closing.year)}-${Number(closing.month)}`));
  const updates: Array<{ id: string; hourly_rate: number; night_hourly_rate: number; total: number }> = [];

  for (const entry of entries) {
    const { month, year } = datePeriod(String(entry.work_date));
    if (lockedPeriods.has(`${year}-${month}`)) continue;
    const company = companyById.get(String(entry.company_id));
    if (!company) continue;
    const rate = effectiveRate(company, month, year);
    const nightRate = effectiveNightRate(company, month, year);
    const normalHours = Number(entry.normal_hours ?? entry.hours ?? 0);
    const nightHours = Number(entry.night_hours ?? 0);
    const total = Number((normalHours * rate + nightHours * nightRate).toFixed(2));
    if (Number(entry.hourly_rate) !== rate || Number(entry.night_hourly_rate ?? 0) !== nightRate || Number(entry.total) !== total) {
      updates.push({ id: entry.id, hourly_rate: rate, night_hourly_rate: nightRate, total });
    }
  }

  for (let index = 0; index < updates.length; index += 8) {
    await Promise.all(updates.slice(index, index + 8).map((patch) => context.db.update("work_entries", {
      id: eq(patch.id), user_id: eq(userId)
    }, { hourly_rate: patch.hourly_rate, night_hourly_rate: patch.night_hourly_rate, total: patch.total })));
  }
}

function money(value: unknown, field: string, allowZero = true): number {
  const amount = numberValue(value);
  if (!Number.isFinite(amount) || (allowZero ? amount < 0 : amount <= 0)) {
    throw new ApiError(400, `${field} inválido`);
  }
  return amount;
}

async function listCompanies(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const rows = await context.db.select<Row>("companies", {
    select: "*", user_id: eq(userId), order: "name.asc"
  });
  const selectedPeriod = period(context);
  const result = rows.map((row) => {
    const company = companyFromRow(row);
    if (!selectedPeriod) return company;
    const overrides = Array.isArray(row.monthly_overrides) ? row.monthly_overrides : [];
    const override = overrides.find((item) => item && typeof item === "object" &&
      Number((item as Record<string, unknown>).month) === selectedPeriod.month &&
      Number((item as Record<string, unknown>).year) === selectedPeriod.year) as Record<string, unknown> | undefined;
    if (!override) return company;
    return {
      ...company,
      hourlyRateDefault: override.hourlyRateDefault ?? company.hourlyRateDefault,
      nightHourlyRateDefault: override.nightHourlyRateDefault ?? company.nightHourlyRateDefault,
      deductions: mergeObject(company.deductions, override.deductions),
      supplements: mergeObject(company.supplements, override.supplements),
      limitRule: mergeObject(company.limitRule, override.limitRule)
    };
  });
  return ok(result);
}

async function createCompany(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const name = text(context.body.name);
  if (!name || name.length > 100 || !has(context.body.hourlyRateDefault)) {
    throw new ApiError(400, "Nombre y precio/hora son obligatorios");
  }
  const hourlyRate = money(context.body.hourlyRateDefault, "Precio/hora");
  const nightRate = has(context.body.nightHourlyRateDefault)
    ? money(context.body.nightHourlyRateDefault, "Precio/hora nocturna")
    : 0;
  const row = {
    id: objectId(), user_id: userId, name,
    hourly_rate_default: hourlyRate,
    night_hourly_rate_default: nightRate,
    is_active: true,
    deductions: mergeObject(DEFAULT_DEDUCTIONS, context.body.deductions),
    supplements: mergeObject(DEFAULT_SUPPLEMENTS, context.body.supplements),
    limit_rule: mergeObject(DEFAULT_LIMIT_RULE, context.body.limitRule),
    description: text(context.body.description) || null,
    monthly_overrides: []
  };
  const inserted = await context.db.insert<Row>("companies", row);
  if (!inserted[0]) throw new ApiError(500, "No se pudo crear la empresa");
  return ok(companyFromRow(inserted[0]), 201);
}

async function updateCompany(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const company = await findOwnedCompany(context, context.params.id);
  if (!company) throw new ApiError(404, "Empresa no encontrada");
  const patch: Record<string, unknown> = {};
  const selectedPeriod = period(context);

  if (typeof context.body.name === "string" && context.body.name.trim()) {
    const name = context.body.name.trim();
    if (name.length > 100) throw new ApiError(400, "El nombre no puede exceder 100 caracteres");
    patch.name = name;
  }
  if (has(context.body.isActive)) {
    if (typeof context.body.isActive !== "boolean") throw new ApiError(400, "isActive inválido");
    patch.is_active = context.body.isActive;
  }
  if (has(context.body.description)) {
    const description = text(context.body.description);
    if (description.length > 500) throw new ApiError(400, "La descripción es demasiado larga");
    patch.description = description || null;
  }

  const overrides = Array.isArray(company.monthly_overrides) ? [...company.monthly_overrides] : [];
  const overrideIndex = selectedPeriod
    ? overrides.findIndex((item) => item && typeof item === "object" &&
      Number((item as Record<string, unknown>).month) === selectedPeriod.month &&
      Number((item as Record<string, unknown>).year) === selectedPeriod.year)
    : -1;

  if (selectedPeriod && (has(context.body.hourlyRateDefault) || has(context.body.nightHourlyRateDefault) ||
    has(context.body.deductions) || has(context.body.supplements) || has(context.body.limitRule))) {
    if (overrideIndex < 0) {
      overrides.push({
        month: selectedPeriod.month,
        year: selectedPeriod.year,
        hourlyRateDefault: Number(company.hourly_rate_default ?? 0),
        nightHourlyRateDefault: Number(company.night_hourly_rate_default ?? 0),
        deductions: mergeObject(DEFAULT_DEDUCTIONS, company.deductions),
        supplements: mergeObject(DEFAULT_SUPPLEMENTS, company.supplements),
        limitRule: mergeObject(DEFAULT_LIMIT_RULE, company.limit_rule)
      });
    }
    const index = overrideIndex < 0 ? overrides.length - 1 : overrideIndex;
    const current = mergeObject(overrides[index], {});
    if (has(context.body.hourlyRateDefault)) current.hourlyRateDefault = money(context.body.hourlyRateDefault, "Precio/hora");
    if (has(context.body.nightHourlyRateDefault)) current.nightHourlyRateDefault = money(context.body.nightHourlyRateDefault, "Precio/hora nocturna");
    if (has(context.body.deductions)) current.deductions = mergeObject(current.deductions, context.body.deductions);
    if (has(context.body.supplements)) current.supplements = mergeObject(current.supplements, context.body.supplements);
    if (has(context.body.limitRule)) current.limitRule = mergeObject(current.limitRule, context.body.limitRule);
    overrides[index] = current;
    patch.monthly_overrides = overrides;
  } else {
    if (has(context.body.hourlyRateDefault)) patch.hourly_rate_default = money(context.body.hourlyRateDefault, "Precio/hora");
    if (has(context.body.nightHourlyRateDefault)) patch.night_hourly_rate_default = money(context.body.nightHourlyRateDefault, "Precio/hora nocturna");
    if (has(context.body.deductions)) patch.deductions = mergeObject(company.deductions, context.body.deductions);
    if (has(context.body.supplements)) patch.supplements = mergeObject(company.supplements, context.body.supplements);
    if (has(context.body.limitRule)) patch.limit_rule = mergeObject(company.limit_rule, context.body.limitRule);
  }

  if (has(context.body.hourlyRateDefault) || has(context.body.nightHourlyRateDefault)) {
    if (selectedPeriod && await monthIsLocked(context, userId, selectedPeriod.month, selectedPeriod.year)) {
      throw new ApiError(403, "El mes está cerrado y no se puede modificar.");
    }
    let query: Record<string, string | number | boolean> = { user_id: eq(userId), company_id: eq(company.id) };
    if (selectedPeriod) {
      const start = new Date(Date.UTC(selectedPeriod.year, selectedPeriod.month - 1, 1)).toISOString();
      const end = new Date(Date.UTC(selectedPeriod.year, selectedPeriod.month, 1)).toISOString();
      query = { ...query, work_date: `gte.${start}`, and: `(work_date.lt.${end})` };
    }
    const entries = await context.db.select<Row>("work_entries", { select: "id,work_date,hours,normal_hours,night_hours", ...query });
    const rateCompany = { ...company, ...patch } as Row;
    for (let index = 0; index < entries.length; index += 8) {
      await Promise.all(entries.slice(index, index + 8).map((entry) => {
        const entryPeriod = selectedPeriod || datePeriod(String(entry.work_date));
        const hourlyRate = effectiveRate(rateCompany, entryPeriod.month, entryPeriod.year);
        const nightHourlyRate = effectiveNightRate(rateCompany, entryPeriod.month, entryPeriod.year);
        const normalHours = Number(entry.normal_hours ?? entry.hours ?? 0);
        const nightHours = Number(entry.night_hours ?? 0);
        return context.db.update("work_entries", { id: eq(entry.id), user_id: eq(userId) }, {
          hourly_rate: hourlyRate,
          night_hourly_rate: nightHourlyRate,
          total: Number((normalHours * hourlyRate + nightHours * nightHourlyRate).toFixed(2))
        });
      }));
    }
  }

  if (!Object.keys(patch).length) return ok(companyFromRow(company));
  const updated = await context.db.update<Row>("companies", {
    id: eq(company.id), user_id: eq(userId)
  }, patch);
  if (!updated[0]) throw new ApiError(404, "Empresa no encontrada");
  const result = companyFromRow(updated[0]);
  if (selectedPeriod) {
    const override = (result.monthlyOverrides as Array<Record<string, unknown>>).find((item) =>
      Number(item.month) === selectedPeriod.month && Number(item.year) === selectedPeriod.year);
    if (override) {
      Object.assign(result, {
        hourlyRateDefault: override.hourlyRateDefault ?? result.hourlyRateDefault,
        nightHourlyRateDefault: override.nightHourlyRateDefault ?? result.nightHourlyRateDefault,
        deductions: mergeObject(result.deductions, override.deductions),
        supplements: mergeObject(result.supplements, override.supplements),
        limitRule: mergeObject(result.limitRule, override.limitRule)
      });
    }
  }
  return ok(result);
}

async function deleteCompany(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const company = await findOwnedCompany(context, context.params.id);
  if (!company) throw new ApiError(404, "Empresa no encontrada");
  const [entries, receipts] = await Promise.all([
    context.db.select<Row>("work_entries", { select: "id", user_id: eq(userId), company_id: eq(company.id), limit: "1" }),
    context.db.select<Row>("income_receipts", { select: "id", user_id: eq(userId), company_id: eq(company.id), limit: "1" })
  ]);
  if (entries.length || receipts.length) throw new ApiError(409, "No se puede eliminar una empresa con horas o cobros registrados");
  const deleted = await context.db.delete<Row>("companies", { id: eq(company.id), user_id: eq(userId) });
  if (!deleted[0]) throw new ApiError(404, "Empresa no encontrada");
  return json({ ok: true, message: "Empresa eliminada" });
}

async function listWorkEntries(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const from = context.query.get("from");
  const to = context.query.get("to");
  if (from && to && context.query.get("syncRates") === "1") await syncWorkEntriesRates(context, userId, from, to);
  const query: Record<string, string | number | boolean> = {
    select: "*", user_id: eq(userId), order: "work_date.desc,created_at.desc"
  };
  if (from && to) {
    query.work_date = `gte.${validDate(from, "from")}`;
    query.and = `(work_date.lte.${validDate(to, "to")})`;
  }
  const companyId = context.query.get("companyId");
  if (companyId) query.company_id = eq(companyId);
  const [rows, companies] = await Promise.all([
    selectAll<Row>(context, "work_entries", query),
    selectAll<Row>(context, "companies", { select: "*", user_id: eq(userId) })
  ]);
  const companyById = new Map(companies.map((company) => [company.id, { _id: company.id, name: company.name }]));
  return ok(rows.map((row) => workEntryFromRow(row, companyById.get(String(row.company_id)) || null)));
}

async function workEntryStats(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const from = context.query.get("from");
  const to = context.query.get("to");
  if (from && to && context.query.get("syncRates") === "1") await syncWorkEntriesRates(context, userId, from, to);
  const query: Record<string, string | number | boolean> = { select: "*", user_id: eq(userId) };
  if (from && to) {
    query.work_date = `gte.${validDate(from, "from")}`;
    query.and = `(work_date.lte.${validDate(to, "to")})`;
  }
  const [entries, companies] = await Promise.all([
    selectAll<Row>(context, "work_entries", query),
    selectAll<Row>(context, "companies", { select: "*", user_id: eq(userId) })
  ]);
  const companyById = new Map(companies.map((company) => [company.id, company]));
  const totalHours = entries.reduce((sum, entry) => sum + Number(entry.hours || 0), 0);
  const normalHours = entries.reduce((sum, entry) => sum + Number(entry.normal_hours ?? entry.hours ?? 0), 0);
  const nightHours = entries.reduce((sum, entry) => sum + Number(entry.night_hours || 0), 0);
  const totalEarnings = entries.reduce((sum, entry) => sum + Number(entry.total || 0), 0);
  const days = new Set(entries.map((entry) => String(entry.work_date).slice(0, 10)));
  const groups = new Map<string, { totalHours: number; totalEarnings: number }>();
  for (const entry of entries) {
    const key = String(entry.company_id);
    const group = groups.get(key) || { totalHours: 0, totalEarnings: 0 };
    group.totalHours += Number(entry.hours || 0);
    group.totalEarnings += Number(entry.total || 0);
    groups.set(key, group);
  }
  const byCompany = [...groups.entries()].map(([id, totals]) => ({
    companyName: companyById.get(id)?.name || "",
    totalHours: totals.totalHours,
    totalEarnings: totals.totalEarnings
  })).sort((a, b) => b.totalEarnings - a.totalEarnings);
  return ok({
    totalHours,
    normalHours,
    nightHours,
    totalEarnings,
    dailyAverage: totalEarnings / Math.max(days.size, 1),
    topCompany: byCompany[0] || null,
    byCompany
  });
}

async function createWorkEntry(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const companyId = text(context.body.companyId);
  const date = validDate(context.body.date);
  const hasSplitHours = has(context.body.normalHours) || has(context.body.nightHours);
  const normalHours = hasSplitHours
    ? money(context.body.normalHours ?? 0, "Horas normales")
    : money(context.body.hours, "Horas", false);
  const nightHours = hasSplitHours ? money(context.body.nightHours ?? 0, "Horas nocturnas") : 0;
  const hours = Number((normalHours + nightHours).toFixed(2));
  if (hours < 0.1) throw new ApiError(400, "Introduce al menos 0,1 horas de trabajo");
  if (hours > 24) throw new ApiError(400, "No puedes trabajar más de 24h en un día");
  if (!companyId) throw new ApiError(400, "Faltan campos obligatorios");
  const company = await findOwnedCompany(context, companyId);
  if (!company) throw new ApiError(404, "Empresa no encontrada");
  const { month, year } = datePeriod(date);
  if (await monthIsLocked(context, userId, month, year)) throw new ApiError(403, "El mes está cerrado y no se puede modificar.");
  const hourlyRate = effectiveRate(company, month, year);
  const nightHourlyRate = effectiveNightRate(company, month, year);
  const notes = text(context.body.notes);
  if (notes.length > 500) throw new ApiError(400, "Las notas son demasiado largas");
  const inserted = await context.db.insert<Row>("work_entries", {
    id: objectId(), user_id: userId, company_id: company.id, work_date: date, hours,
    normal_hours: normalHours, night_hours: nightHours,
    hourly_rate: hourlyRate, night_hourly_rate: nightHourlyRate,
    total: Number((normalHours * hourlyRate + nightHours * nightHourlyRate).toFixed(2)), notes: notes || null
  });
  if (!inserted[0]) throw new ApiError(500, "No se pudo guardar el registro");
  return ok(workEntryFromRow(inserted[0]), 201);
}

async function updateWorkEntry(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const rows = await context.db.select<Row>("work_entries", {
    select: "*", id: eq(context.params.id), user_id: eq(userId), limit: "1"
  });
  const entry = rows[0];
  if (!entry) throw new ApiError(404, "Registro no encontrado");
  const patch: Record<string, unknown> = {};
  const originalPeriod = datePeriod(String(entry.work_date));
  if (await monthIsLocked(context, userId, originalPeriod.month, originalPeriod.year)) {
    throw new ApiError(403, "El mes del registro está cerrado y no se puede modificar.");
  }
  if (has(context.body.date)) {
    const date = validDate(context.body.date);
    const nextPeriod = datePeriod(date);
    if (await monthIsLocked(context, userId, nextPeriod.month, nextPeriod.year)) {
      throw new ApiError(403, "No se puede mover el registro a un mes cerrado.");
    }
    patch.work_date = date;
  }
  const hasSplitHours = has(context.body.normalHours) || has(context.body.nightHours);
  if (hasSplitHours) {
    const normalHours = has(context.body.normalHours)
      ? money(context.body.normalHours, "Horas normales")
      : Number(entry.normal_hours ?? entry.hours ?? 0);
    const nightHours = has(context.body.nightHours)
      ? money(context.body.nightHours, "Horas nocturnas")
      : Number(entry.night_hours ?? 0);
    const hours = Number((normalHours + nightHours).toFixed(2));
    if (hours < 0.1) throw new ApiError(400, "Introduce al menos 0,1 horas de trabajo");
    if (hours > 24) throw new ApiError(400, "No puedes trabajar más de 24h en un día");
    patch.normal_hours = normalHours;
    patch.night_hours = nightHours;
    patch.hours = hours;
  } else if (has(context.body.hours)) {
    const hours = money(context.body.hours, "Horas", false);
    if (hours > 24) throw new ApiError(400, "No puedes trabajar más de 24h en un día");
    patch.hours = hours;
    patch.normal_hours = hours;
    patch.night_hours = 0;
  }
  if (has(context.body.hourlyRate)) patch.hourly_rate = money(context.body.hourlyRate, "Precio/hora");
  if (has(context.body.notes)) {
    const notes = text(context.body.notes);
    if (notes.length > 500) throw new ApiError(400, "Las notas son demasiado largas");
    patch.notes = notes || null;
  }
  if (has(patch.hours) || has(patch.hourly_rate) || has(patch.night_hourly_rate) || patch.work_date) {
    const dateForRate = String(patch.work_date ?? entry.work_date);
    const { month, year } = datePeriod(dateForRate);
    const company = await findOwnedCompany(context, String(entry.company_id));
    if (!company) throw new ApiError(404, "Empresa no encontrada");
    patch.hourly_rate = has(context.body.hourlyRate)
      ? Number(patch.hourly_rate)
      : effectiveRate(company, month, year);
    patch.night_hourly_rate = effectiveNightRate(company, month, year);
    const normalHours = Number(patch.normal_hours ?? entry.normal_hours ?? entry.hours ?? 0);
    const nightHours = Number(patch.night_hours ?? entry.night_hours ?? 0);
    patch.total = Number((normalHours * Number(patch.hourly_rate) + nightHours * Number(patch.night_hourly_rate)).toFixed(2));
  }
  if (!Object.keys(patch).length) return ok(workEntryFromRow(entry));
  const updated = await context.db.update<Row>("work_entries", { id: eq(entry.id), user_id: eq(userId) }, patch);
  if (!updated[0]) throw new ApiError(404, "Registro no encontrado");
  return ok(workEntryFromRow(updated[0]));
}

async function deleteWorkEntry(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const rows = await context.db.select<Row>("work_entries", {
    select: "*", id: eq(context.params.id), user_id: eq(userId), limit: "1"
  });
  if (!rows[0]) throw new ApiError(404, "Registro no encontrado");
  const { month, year } = datePeriod(String(rows[0].work_date));
  if (await monthIsLocked(context, userId, month, year)) throw new ApiError(403, "El mes del registro está cerrado y no se puede eliminar.");
  const deleted = await context.db.delete<Row>("work_entries", { id: eq(rows[0].id), user_id: eq(userId) });
  if (!deleted[0]) throw new ApiError(404, "Registro no encontrado");
  return json({ ok: true, message: "Registro eliminado" });
}

async function listIncomes(context: ApiContext): Promise<Response> {
  const rows = await context.db.select<Row>("incomes", {
    select: "*", user_id: eq(currentUserId(context)), order: "income_date.desc", limit: "200"
  });
  return ok(rows.map(incomeFromRow));
}

async function createIncome(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const date = validDate(context.body.date);
  if (!has(context.body.amount)) throw new ApiError(400, "Falta amount");
  const inserted = await context.db.insert<Row>("incomes", {
    id: objectId(), user_id: userId, income_date: date, amount: money(context.body.amount, "amount"),
    category: text(context.body.category, "salary") || "salary",
    concept: text(context.body.concept), source: text(context.body.source)
  });
  if (!inserted[0]) throw new ApiError(500, "No se pudo guardar el ingreso");
  return ok(incomeFromRow(inserted[0]), 201);
}

async function deleteIncome(context: ApiContext): Promise<Response> {
  const deleted = await context.db.delete<Row>("incomes", {
    id: eq(context.params.id), user_id: eq(currentUserId(context))
  });
  if (!deleted[0]) throw new ApiError(404, "No encontrado");
  return ok(incomeFromRow(deleted[0]));
}

async function listIncomeReceipts(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const selected = period(context, true)!;
  const [receipts, companies] = await Promise.all([
    context.db.select<Row>("income_receipts", {
      select: "*", user_id: eq(userId), month: eq(selected.month), year: eq(selected.year), order: "created_at.desc"
    }),
    context.db.select<Row>("companies", { select: "*", user_id: eq(userId), order: "name.asc" })
  ]);
  const companyById = new Map(companies.map((company) => [company.id, companyFromRow(company)]));
  const result = receipts.map((receipt) => receiptFromRow(
    receipt, companyById.get(String(receipt.company_id)) || null
  )).sort((a, b) => {
    const left = String((a.company as Record<string, unknown> | null)?.name || "");
    const right = String((b.company as Record<string, unknown> | null)?.name || "");
    if (left !== right) return left.localeCompare(right);
    return new Date(String(b.createdAt)).getTime() - new Date(String(a.createdAt)).getTime();
  });
  return ok(result);
}

async function upsertIncomeReceipt(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const companyId = text(context.body.companyId);
  const month = Number(context.body.month);
  const year = Number(context.body.year);
  if (!companyId) throw new ApiError(400, "Falta companyId");
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 1970 || year > 3000) {
    throw new ApiError(400, "Faltan month/year");
  }
  if (!has(context.body.amountReceived) && !has(context.body.payrollAmount) && !has(context.body.extraAmount)) {
    throw new ApiError(400, "Falta importe");
  }
  const company = await findOwnedCompany(context, companyId);
  if (!company) throw new ApiError(404, "Empresa no encontrada");
  const payroll = context.body.payrollAmount === undefined
    ? receiptAmount(context.body.amountReceived || 0)
    : receiptAmount(context.body.payrollAmount || 0);
  const extra = context.body.extraAmount === undefined ? 0 : receiptAmount(context.body.extraAmount || 0);
  if (!Number.isFinite(payroll) || payroll < 0) throw new ApiError(400, "payrollAmount invalido");
  if (!Number.isFinite(extra) || extra < 0) throw new ApiError(400, "extraAmount invalido");
  const amount = Number((payroll + extra).toFixed(2));
  const receiptDate = new Date(Date.UTC(year, month, 0, 12, 0, 0)).toISOString();
  const receipt = await context.db.rpc<Row>("financial_upsert_income_receipt", {
    p_user_id: userId,
    p_receipt_id: objectId(),
    p_company_id: company.id,
    p_month: month,
    p_year: year,
    p_amount_received: amount,
    p_payroll_amount: payroll,
    p_extra_amount: extra,
    p_movement_id: objectId(),
    p_movement_date: receiptDate,
    p_description: `Ingreso recibido - ${String(company.name)} (${String(month).padStart(2, "0")}/${year})`
  });
  if (!receipt?.id) throw new ApiError(500, "No se pudo guardar el cobro");
  return ok(receiptFromRow(receipt, companyFromRow(company)), 201);
}

async function listExpenses(context: ApiContext): Promise<Response> {
  const rows = await context.db.select<Row>("expenses", {
    select: "*", user_id: eq(currentUserId(context)), order: "expense_date.desc", limit: "200"
  });
  return ok(rows.map(expenseFromRow));
}

async function createExpense(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const date = validDate(context.body.date);
  if (!has(context.body.amount)) throw new ApiError(400, "Falta amount");
  const amount = money(context.body.amount, "amount");
  const category = text(context.body.category, "general") || "general";
  const concept = text(context.body.concept);
  const type = text(context.body.type, "daily") || "daily";
  if (!(["daily", "monthly"] as string[]).includes(type)) throw new ApiError(400, "type inválido");
  const paymentMethod = text(context.body.paymentMethod, "cash") || "cash";
  const expense = await context.db.rpc<Row>("financial_create_expense", {
    p_user_id: userId,
    p_expense_id: objectId(),
    p_date: date,
    p_amount: amount,
    p_category: category,
    p_concept: concept,
    p_payment_method: paymentMethod,
    p_expense_type: type,
    p_movement_id: objectId()
  });
  if (!expense?.id) throw new ApiError(500, "No se pudo guardar el gasto");
  return ok(expenseFromRow(expense), 201);
}

async function updateExpense(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const [existing] = await context.db.select<Row>("expenses", {
    select: "*", id: eq(context.params.id), user_id: eq(userId), limit: "1"
  });
  if (!existing) throw new ApiError(404, "Gasto no encontrado");
  if (existing.expense_type !== "daily") {
    throw new ApiError(400, "Este gasto no se puede editar desde movimientos");
  }
  if (has(context.body.type) && text(context.body.type) !== "daily") {
    throw new ApiError(400, "Este gasto no se puede editar desde movimientos");
  }

  const date = has(context.body.date) ? validDate(context.body.date) : String(existing.expense_date);
  const amount = has(context.body.amount)
    ? money(context.body.amount, "amount", false)
    : Number(existing.amount);
  const category = has(context.body.category)
    ? (text(context.body.category, "general") || "general")
    : String(existing.category || "general");
  const concept = has(context.body.concept) ? text(context.body.concept) : String(existing.concept || "");
  const paymentMethod = has(context.body.paymentMethod)
    ? (text(context.body.paymentMethod, "cash") || "cash")
    : String(existing.payment_method || "cash");

  const expense = await context.db.rpc<Row>("financial_update_expense", {
    p_user_id: userId,
    p_expense_id: context.params.id,
    p_date: date,
    p_amount: amount,
    p_category: category,
    p_concept: concept,
    p_payment_method: paymentMethod,
    p_movement_id: objectId()
  });
  if (!expense?.id) throw new ApiError(500, "No se pudo actualizar el gasto");
  return ok(expenseFromRow(expense));
}

async function deleteExpense(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const result = await context.db.rpc<{ deleted: boolean; expense: Row }>("financial_delete_expense", {
    p_user_id: userId,
    p_expense_id: context.params.id
  });
  if (!result?.deleted || !result.expense) throw new ApiError(404, "No encontrado");
  return ok(expenseFromRow(result.expense));
}

async function resetExpenses(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  if (context.body.confirm !== "RESET") throw new ApiError(400, "Confirmacion requerida");
  const result = await context.db.rpc<Record<string, number>>("financial_reset_expenses", {
    p_user_id: userId
  });
  return ok(result);
}

async function getSummary(context: ApiContext): Promise<Response> {
  const userId = currentUserId(context);
  const now = new Date();
  const year = Number(context.query.get("year") || now.getFullYear());
  const month = Number(context.query.get("month") || now.getMonth() + 1);
  if (!Number.isInteger(year) || year < 1970 || year > 3000 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new ApiError(400, "Parámetros inválidos (year, month)");
  }
  const start = new Date(Date.UTC(year, month - 1, 1)).toISOString();
  const end = new Date(Date.UTC(year, month, 1)).toISOString();
  const [allIncomes, allExpenses, recentIncomes, recentExpenses] = await Promise.all([
    selectAll<Row>(context, "incomes", {
      select: "*", user_id: eq(userId), income_date: `gte.${start}`, and: `(income_date.lt.${end})`
    }),
    selectAll<Row>(context, "expenses", {
      select: "*", user_id: eq(userId), expense_date: `gte.${start}`, and: `(expense_date.lt.${end})`
    }),
    context.db.select<Row>("incomes", {
      select: "*", user_id: eq(userId), order: "income_date.desc,created_at.desc", limit: "5"
    }),
    context.db.select<Row>("expenses", {
      select: "*", user_id: eq(userId), order: "expense_date.desc,created_at.desc", limit: "5"
    })
  ]);
  const totalIncome = allIncomes.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const totalExpenses = allExpenses.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const incomeByDay = new Map<number, number>();
  const expenseByDay = new Map<number, number>();
  for (const row of allIncomes) {
    const day = new Date(String(row.income_date)).getUTCDate();
    incomeByDay.set(day, (incomeByDay.get(day) || 0) + Number(row.amount || 0));
  }
  for (const row of allExpenses) {
    const day = new Date(String(row.expense_date)).getUTCDate();
    expenseByDay.set(day, (expenseByDay.get(day) || 0) + Number(row.amount || 0));
  }
  const chartData = Array.from({ length: new Date(Date.UTC(year, month, 0)).getUTCDate() }, (_, index) => {
    const day = index + 1;
    return { day, name: String(day), ingresos: incomeByDay.get(day) || 0, gastos: expenseByDay.get(day) || 0 };
  });
  const categoryTotals = new Map<string, number>();
  for (const row of allExpenses) {
    const category = String(row.category || "general");
    categoryTotals.set(category, (categoryTotals.get(category) || 0) + Number(row.amount || 0));
  }
  const expensesByCategory = [...categoryTotals.entries()].map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
  const recentActivity = [
    ...recentIncomes.map((row) => ({
      _id: row.id, title: row.concept || row.source || "Sin concepto", amount: Number(row.amount),
      date: row.income_date, type: "income", category: row.category
    })),
    ...recentExpenses.map((row) => ({
      _id: row.id, title: row.concept || "Sin concepto", amount: Number(row.amount),
      date: row.expense_date, type: "expense", category: row.category
    }))
  ].sort((a, b) => new Date(String(b.date)).getTime() - new Date(String(a.date)).getTime()).slice(0, 5);
  return ok({
    period: { year, month },
    totals: { incomes: totalIncome, expenses: totalExpenses, balance: totalIncome - totalExpenses },
    counts: { incomes: allIncomes.length, expenses: allExpenses.length },
    recentActivity,
    chartData,
    expensesByCategory
  });
}

export const financialRoutes: Route[] = [
  { method: "GET", path: "/companies", auth: true, handler: guarded(listCompanies) },
  { method: "POST", path: "/companies", auth: true, handler: guarded(createCompany) },
  { method: "PATCH", path: "/companies/:id", auth: true, handler: guarded(updateCompany) },
  { method: "DELETE", path: "/companies/:id", auth: true, handler: guarded(deleteCompany) },
  { method: "GET", path: "/work-entries", auth: true, handler: guarded(listWorkEntries) },
  { method: "GET", path: "/work-entries/stats", auth: true, handler: guarded(workEntryStats) },
  { method: "POST", path: "/work-entries", auth: true, handler: guarded(createWorkEntry) },
  { method: "PATCH", path: "/work-entries/:id", auth: true, handler: guarded(updateWorkEntry) },
  { method: "DELETE", path: "/work-entries/:id", auth: true, handler: guarded(deleteWorkEntry) },
  { method: "GET", path: "/incomes", auth: true, handler: guarded(listIncomes) },
  { method: "POST", path: "/incomes", auth: true, handler: guarded(createIncome) },
  { method: "DELETE", path: "/incomes/:id", auth: true, handler: guarded(deleteIncome) },
  { method: "GET", path: "/income-receipts", auth: true, handler: guarded(listIncomeReceipts) },
  { method: "POST", path: "/income-receipts", auth: true, handler: guarded(upsertIncomeReceipt) },
  { method: "GET", path: "/expenses", auth: true, handler: guarded(listExpenses) },
  { method: "POST", path: "/expenses", auth: true, handler: guarded(createExpense) },
  { method: "PATCH", path: "/expenses/:id", auth: true, handler: guarded(updateExpense) },
  { method: "POST", path: "/expenses/reset", auth: true, handler: guarded(resetExpenses) },
  { method: "DELETE", path: "/expenses/:id", auth: true, handler: guarded(deleteExpense) },
  { method: "GET", path: "/summary", auth: true, handler: guarded(getSummary) }
];
