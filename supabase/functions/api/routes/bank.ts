import { DatabaseError, eq } from "../db.ts";
import { ApiError, objectId, ok, type ApiContext, type Route } from "../shared.ts";

type Row = Record<string, unknown>;
type Period = { year: number; month: number; key: string; start: string; end: string };

const PAGE_SIZE = 500;

function numberValue(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function stringValue(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function period(yearValue: unknown, monthValue: unknown): Period {
  const year = Number(yearValue);
  const month = Number(monthValue);
  if (!Number.isInteger(year) || year < 1970 || year > 3000 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new ApiError(400, "Mes o año inválido");
  }
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));
  return {
    year,
    month,
    key: `${year}-${String(month).padStart(2, "0")}`,
    start: start.toISOString(),
    end: end.toISOString()
  };
}

async function selectAll<T extends Row>(context: ApiContext, table: string, query: Record<string, string | number | boolean>): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await context.db.select<T>(table, {
      ...query,
      limit: String(PAGE_SIZE),
      offset: String(offset)
    });
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

function legacyMovement(row: Row): Row {
  return {
    _id: row.id,
    user: row.user_id,
    type: row.movement_type,
    category: row.category,
    description: row.description,
    amount: numberValue(row.amount),
    date: row.movement_date,
    relatedId: row.related_id ?? undefined,
    relatedModel: row.related_model ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    __v: 0
  };
}

function legacyClosing(row: Row): Row {
  return {
    _id: row.id,
    user: row.user_id,
    month: numberValue(row.month),
    year: numberValue(row.year),
    totalAmount: numberValue(row.total_amount),
    details: row.details && typeof row.details === "object" ? row.details : {},
    closedAt: row.closed_at,
    isLocked: row.is_locked !== false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    __v: 0
  };
}

function legacyTemplate(row: Row): Row {
  return {
    _id: row.id,
    user: row.user_id,
    name: row.name,
    category: row.category,
    defaultAmount: numberValue(row.default_amount),
    dueDay: numberValue(row.due_day),
    isActive: row.is_active !== false,
    isVariable: row.is_variable === true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    __v: 0
  };
}

function legacyInstance(row: Row): Row {
  return {
    _id: row.id,
    user: row.user_id,
    template: row.template_id,
    month: numberValue(row.month),
    year: numberValue(row.year),
    status: row.status,
    confirmedAt: row.confirmed_at ?? undefined,
    amount: numberValue(row.amount),
    bankMovement: row.bank_movement_id ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    __v: 0
  };
}

function translateDatabaseError(error: unknown, messages: { conflict?: string; missing?: string; invalid?: string } = {}): never {
  if (error instanceof DatabaseError) {
    if (error.code === "P0001" || error.code === "23505") {
      throw new ApiError(400, messages.conflict || "La operación ya está realizada");
    }
    if (error.code === "P0002") throw new ApiError(404, messages.missing || "Registro no encontrado");
    if (["22023", "22P02", "23514"].includes(error.code || "")) {
      throw new ApiError(400, messages.invalid || "Datos inválidos");
    }
  }
  throw error;
}

function normalizeMonths(items: unknown): Period[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const result: Period[] = [];
  for (const item of items) {
    let yearValue: unknown;
    let monthValue: unknown;
    if (typeof item === "string") {
      const match = /^(\d{4})-(\d{2})$/.exec(item);
      if (!match) continue;
      yearValue = match[1];
      monthValue = match[2];
    } else if (item && typeof item === "object") {
      const selected = item as Record<string, unknown>;
      yearValue = selected.year;
      monthValue = selected.month;
    }
    const year = Number(yearValue);
    const month = Number(monthValue);
    if (!Number.isInteger(year) || year < 1970 || year > 3000 || !Number.isInteger(month) || month < 1 || month > 12) continue;
    const bounds = period(year, month);
    if (!seen.has(bounds.key)) {
      seen.add(bounds.key);
      result.push(bounds);
    }
  }
  return result;
}

function monthParts(value: unknown): { year: number; month: number } | null {
  if (value == null) return null;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return null;
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}

function ensureMonth(map: Map<string, Row>, year: number, month: number): Row {
  const key = `${year}-${String(month).padStart(2, "0")}`;
  let item = map.get(key);
  if (!item) {
    item = {
      key,
      year,
      month,
      total: 0,
      movementsTotal: 0,
      receiptsTotal: 0,
      manualIncomesTotal: 0,
      closingsTotal: 0,
      movementCount: 0,
      receiptCount: 0,
      manualIncomeCount: 0,
      closingCount: 0
    };
    map.set(key, item);
  }
  return item;
}

function addToMonth(item: Row, field: string, value: number): void {
  item[field] = numberValue(item[field]) + value;
}

async function getBankData(context: ApiContext): Promise<Response> {
  const userId = context.user!._id;
  const monthValue = context.query.get("month");
  const yearValue = context.query.get("year");
  const selectedPeriod = monthValue && yearValue ? period(yearValue, monthValue) : null;
  const type = context.query.get("type") || "all";

  const movementQuery: Record<string, string | number | boolean> = {
    select: "*",
    user_id: eq(userId),
    order: "movement_date.desc,created_at.desc"
  };
  if (selectedPeriod) {
    movementQuery.movement_date = `gte.${selectedPeriod.start}`;
    movementQuery.and = `(movement_date.lt.${selectedPeriod.end})`;
  }
  if (type === "cierres") movementQuery.category = eq("cierre_mes");
  else if (type === "ingresos") movementQuery.movement_type = eq("income");
  else if (type === "gastos") movementQuery.movement_type = eq("expense");

  const [allMovements, visibleMovements, closingRows, monthRows] = await Promise.all([
    selectAll<Row>(context, "bank_movements", { select: "amount", user_id: eq(userId) }),
    selectAll<Row>(context, "bank_movements", movementQuery),
    selectAll<Row>(context, "monthly_closings", {
      select: "*",
      user_id: eq(userId),
      order: "year.desc,month.desc"
    }),
    selectedPeriod
      ? selectAll<Row>(context, "bank_movements", {
        select: "amount",
        user_id: eq(userId),
        movement_date: `gte.${selectedPeriod.start}`,
        and: `(movement_date.lt.${selectedPeriod.end})`
      })
      : Promise.resolve([] as Row[])
  ]);

  const balance = allMovements.reduce((sum, row) => sum + numberValue(row.amount), 0);
  const monthVariation = monthRows.reduce((sum, row) => sum + numberValue(row.amount), 0);
  const monthIncomes = monthRows.reduce((sum, row) => {
    const amount = numberValue(row.amount);
    return sum + (amount > 0 ? amount : 0);
  }, 0);
  const monthExpenses = monthRows.reduce((sum, row) => {
    const amount = numberValue(row.amount);
    return sum + (amount < 0 ? amount : 0);
  }, 0);

  return ok({
    balance,
    movements: visibleMovements.map(legacyMovement),
    closings: closingRows.map(legacyClosing),
    monthStats: {
      variation: monthVariation,
      incomes: monthIncomes,
      expenses: monthExpenses,
      finalBalance: balance
    }
  });
}

async function closeMonth(context: ApiContext): Promise<Response> {
  if (context.body.month == null || context.body.year == null) throw new ApiError(400, "Falta mes o año");
  const month = period(context.body.year, context.body.month);
  try {
    const rows = await context.db.rpc<Row | Row[]>("bank_close_month", {
      p_user_id: context.user!._id,
      p_month: month.month,
      p_year: month.year,
      p_closing_id: objectId(),
      p_movement_id: objectId()
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) throw new ApiError(500, "No se pudo cerrar el mes");
    return ok(legacyClosing(row));
  } catch (error) {
    translateDatabaseError(error, { conflict: "Este mes ya está cerrado", invalid: "Mes o año inválido" });
  }
}

async function openMonth(context: ApiContext): Promise<Response> {
  const selected = period(context.body.year, context.body.month);
  const result = await context.db.rpc<{ opened: boolean }>("bank_open_month", {
    p_user_id: context.user!._id,
    p_month: selected.month,
    p_year: selected.year
  });
  if (!result?.opened) throw new ApiError(404, "Mes no encontrado o no cerrado");
  return ok({ message: "Mes reabierto correctamente" });
}

async function resetBankFromMonth(context: ApiContext): Promise<Response> {
  if (context.body.confirm !== "RESET") throw new ApiError(400, "Confirmacion requerida");
  const selected = period(context.body.year, context.body.month);
  const result = await context.db.rpc<{ deletedMovements: number; deletedClosings: number }>("bank_reset_from_month", {
    p_user_id: context.user!._id,
    p_month: selected.month,
    p_year: selected.year
  });
  return ok({
    from: selected.start,
    deletedMovements: numberValue(result?.deletedMovements),
    deletedClosings: numberValue(result?.deletedClosings)
  });
}

async function listBankIncomeMonths(context: ApiContext): Promise<Response> {
  const userId = context.user!._id;
  const [movements, receipts, incomes, closings] = await Promise.all([
    selectAll<Row>(context, "bank_movements", {
      select: "movement_date,amount",
      user_id: eq(userId),
      movement_type: eq("income")
    }),
    selectAll<Row>(context, "income_receipts", {
      select: "year,month,amount_received",
      user_id: eq(userId)
    }),
    selectAll<Row>(context, "incomes", {
      select: "income_date,amount",
      user_id: eq(userId)
    }),
    selectAll<Row>(context, "monthly_closings", {
      select: "year,month,total_amount",
      user_id: eq(userId)
    })
  ]);
  const months = new Map<string, Row>();

  for (const movement of movements) {
    const parts = monthParts(movement.movement_date);
    if (!parts) continue;
    const item = ensureMonth(months, parts.year, parts.month);
    const amount = numberValue(movement.amount);
    addToMonth(item, "movementsTotal", amount);
    addToMonth(item, "total", amount);
    addToMonth(item, "movementCount", 1);
  }
  for (const receipt of receipts) {
    const item = ensureMonth(months, numberValue(receipt.year), numberValue(receipt.month));
    addToMonth(item, "receiptsTotal", numberValue(receipt.amount_received));
    addToMonth(item, "receiptCount", 1);
  }
  for (const income of incomes) {
    const parts = monthParts(income.income_date);
    if (!parts) continue;
    const item = ensureMonth(months, parts.year, parts.month);
    addToMonth(item, "manualIncomesTotal", numberValue(income.amount));
    addToMonth(item, "manualIncomeCount", 1);
  }
  for (const closing of closings) {
    const item = ensureMonth(months, numberValue(closing.year), numberValue(closing.month));
    addToMonth(item, "closingsTotal", numberValue(closing.total_amount));
    addToMonth(item, "closingCount", 1);
  }

  const data = [...months.values()]
    .filter((item) => numberValue(item.total) > 0
      || numberValue(item.receiptsTotal) > 0
      || numberValue(item.manualIncomesTotal) > 0
      || numberValue(item.closingsTotal) > 0)
    .sort((a, b) => numberValue(b.year) - numberValue(a.year) || numberValue(b.month) - numberValue(a.month));
  return ok(data);
}

async function resetSelectedIncomeMonths(context: ApiContext): Promise<Response> {
  if (context.body.confirm !== "RESET") throw new ApiError(400, "Confirmacion requerida");
  const selected = normalizeMonths(context.body.months);
  if (!selected.length) throw new ApiError(400, "Selecciona al menos un mes valido");

  const result = await context.db.rpc<Row>("bank_reset_selected_income_months", {
    p_user_id: context.user!._id,
    p_months: selected.map(({ year, month }) => ({ year, month }))
  });
  return ok({
    months: selected.map(({ key, year, month }) => ({ key, year, month })),
    deletedIncomeReceipts: numberValue(result?.deletedIncomeReceipts),
    deletedManualIncomes: numberValue(result?.deletedManualIncomes),
    deletedClosings: numberValue(result?.deletedClosings),
    deletedBankMovements: numberValue(result?.deletedBankMovements)
  });
}

function numericField(value: unknown, label: string, options: { min?: number; max?: number; integer?: boolean } = {}): number {
  const number = Number(value);
  if (!Number.isFinite(number)
    || (options.min !== undefined && number < options.min)
    || (options.max !== undefined && number > options.max)
    || (options.integer && !Number.isInteger(number))) {
    throw new ApiError(400, `${label} inválido`);
  }
  return number;
}

function templatePatch(body: Record<string, unknown>, creating: boolean): Row {
  const patch: Row = {};
  if (creating || Object.hasOwn(body, "name")) {
    if (typeof body.name !== "string" || body.name.trim() === "") throw new ApiError(400, "Nombre de plantilla requerido");
    patch.name = body.name;
  }
  if (creating || Object.hasOwn(body, "category")) {
    if (body.category !== undefined && typeof body.category !== "string") throw new ApiError(400, "Categoría inválida");
    patch.category = body.category ?? "mensual";
  }
  if (creating || Object.hasOwn(body, "defaultAmount")) {
    patch.default_amount = numericField(body.defaultAmount, "Importe", { min: 0 });
  }
  if (creating || Object.hasOwn(body, "dueDay")) {
    patch.due_day = numericField(body.dueDay, "Día de vencimiento", { min: 1, max: 31, integer: true });
  }
  if (creating || Object.hasOwn(body, "isVariable")) {
    if (body.isVariable !== undefined && typeof body.isVariable !== "boolean") throw new ApiError(400, "Tipo de gasto inválido");
    patch.is_variable = body.isVariable ?? false;
  }
  if (!creating && Object.hasOwn(body, "isActive")) {
    if (typeof body.isActive !== "boolean") throw new ApiError(400, "Estado de plantilla inválido");
    patch.is_active = body.isActive;
  }
  if (creating && (patch.default_amount === undefined || patch.due_day === undefined)) {
    throw new ApiError(400, "Importe y día de vencimiento requeridos");
  }
  return patch;
}

async function getTemplates(context: ApiContext): Promise<Response> {
  const rows = await selectAll<Row>(context, "monthly_expense_templates", {
    select: "*",
    user_id: eq(context.user!._id),
    is_active: eq(true),
    order: "created_at.asc"
  });
  return ok(rows.map(legacyTemplate));
}

async function createTemplate(context: ApiContext): Promise<Response> {
  const fields = templatePatch(context.body, true);
  const rows = await context.db.insert<Row>("monthly_expense_templates", {
    id: objectId(),
    user_id: context.user!._id,
    ...fields
  });
  if (!rows[0]) throw new ApiError(500, "No se pudo crear la plantilla");
  return ok(legacyTemplate(rows[0]), 201);
}

async function updateTemplate(context: ApiContext): Promise<Response> {
  const patch = templatePatch(context.body, false);
  if (!Object.keys(patch).length) throw new ApiError(400, "No hay cambios para guardar");
  patch.updated_at = new Date().toISOString();
  const rows = await context.db.update<Row>("monthly_expense_templates", {
    id: eq(context.params.id),
    user_id: eq(context.user!._id)
  }, patch);
  if (!rows[0]) throw new ApiError(404, "Plantilla no encontrada");
  return ok(legacyTemplate(rows[0]));
}

async function deleteTemplate(context: ApiContext): Promise<Response> {
  try {
    await context.db.rpc("monthly_expense_delete_template", {
      p_user_id: context.user!._id,
      p_template_id: context.params.id
    });
  } catch (error) {
    translateDatabaseError(error, { missing: "Plantilla no encontrada" });
  }
  return ok({ message: "Plantilla eliminada" });
}

async function getMonthlyStatus(context: ApiContext): Promise<Response> {
  if (!context.query.get("month") || !context.query.get("year")) throw new ApiError(400, "Mes y año requeridos");
  const selected = period(context.query.get("year"), context.query.get("month"));
  const [templates, instances] = await Promise.all([
    selectAll<Row>(context, "monthly_expense_templates", {
      select: "*",
      user_id: eq(context.user!._id),
      is_active: eq(true),
      order: "created_at.asc"
    }),
    selectAll<Row>(context, "monthly_expense_instances", {
      select: "*",
      user_id: eq(context.user!._id),
      month: eq(selected.month),
      year: eq(selected.year)
    })
  ]);
  const instanceMap = new Map(instances.map((instance) => [stringValue(instance.template_id), instance]));
  const data = templates.map((template) => {
    const instance = instanceMap.get(stringValue(template.id));
    return {
      templateId: template.id,
      name: template.name,
      category: template.category,
      dueDay: numberValue(template.due_day),
      defaultAmount: numberValue(template.default_amount),
      isVariable: template.is_variable === true,
      status: instance ? instance.status : "pending",
      amount: instance ? numberValue(instance.amount) : numberValue(template.default_amount),
      confirmedAt: instance?.confirmed_at ?? null,
      instanceId: instance?.id ?? null
    };
  });
  return ok(data);
}

async function confirmExpense(context: ApiContext): Promise<Response> {
  const selected = period(context.body.year, context.body.month);
  const templateId = typeof context.body.templateId === "string" ? context.body.templateId : "";
  if (!templateId) throw new ApiError(400, "Plantilla no válida");
  const amount = context.body.amount === undefined ? null : numericField(context.body.amount, "Importe", { min: 0 });
  try {
    const result = await context.db.rpc<Row>("monthly_expense_confirm", {
      p_user_id: context.user!._id,
      p_template_id: templateId,
      p_month: selected.month,
      p_year: selected.year,
      p_amount: amount,
      p_instance_id: objectId(),
      p_bank_movement_id: objectId()
    });
    if (!result) throw new ApiError(500, "No se pudo confirmar el gasto");
    return ok(legacyInstance(result));
  } catch (error) {
    translateDatabaseError(error, {
      conflict: "Gasto ya confirmado para este mes",
      missing: "Plantilla no encontrada",
      invalid: "Importe, mes o año inválido"
    });
  }
}

async function revokeExpense(context: ApiContext): Promise<Response> {
  const result = await context.db.rpc<{ deleted: boolean }>("monthly_expense_revoke", {
    p_user_id: context.user!._id,
    p_instance_id: context.params.instanceId
  });
  if (!result?.deleted) throw new ApiError(404, "Instancia no encontrada");
  return ok({ message: "Confirmación revertida" });
}

export const bankRoutes: Route[] = [
  { method: "GET", path: "/bank", auth: true, handler: getBankData },
  { method: "POST", path: "/bank/close", auth: true, handler: closeMonth },
  { method: "POST", path: "/bank/open", auth: true, handler: openMonth },
  { method: "POST", path: "/bank/reset", auth: true, handler: resetBankFromMonth },
  { method: "GET", path: "/bank/income-months", auth: true, handler: listBankIncomeMonths },
  { method: "POST", path: "/bank/reset-income-months", auth: true, handler: resetSelectedIncomeMonths },
  { method: "GET", path: "/monthly-expenses/templates", auth: true, handler: getTemplates },
  { method: "POST", path: "/monthly-expenses/templates", auth: true, handler: createTemplate },
  { method: "PATCH", path: "/monthly-expenses/templates/:id", auth: true, handler: updateTemplate },
  { method: "DELETE", path: "/monthly-expenses/templates/:id", auth: true, handler: deleteTemplate },
  { method: "GET", path: "/monthly-expenses/status", auth: true, handler: getMonthlyStatus },
  { method: "POST", path: "/monthly-expenses/confirm", auth: true, handler: confirmExpense },
  { method: "DELETE", path: "/monthly-expenses/revoke/:instanceId", auth: true, handler: revokeExpense }
];
