import { eq, isNull } from "../db.ts";
import { ApiError, objectId, ok, type ApiContext, type Route } from "../shared.ts";

type Row = Record<string, unknown> & { id: string };
type PaymentRow = Row & {
  amount: number | string;
  payment_date: string;
  note?: string | null;
  created_at?: string;
  updated_at?: string;
};
type LendingKind = "debt" | "credit";
type LendingConfig = {
  recordTable: "debts" | "credits";
  paymentTable: "debt_payments" | "credit_payments";
  foreignKey: "debt_id" | "credit_id";
  label: string;
  personColumn: "creditor" | "debtor";
  publicPersonLabel: "Acreedor" | "Deudor";
  publicType: "debt" | "credit";
};

const CONFIG: Record<LendingKind, LendingConfig> = {
  debt: {
    recordTable: "debts",
    paymentTable: "debt_payments",
    foreignKey: "debt_id",
    label: "Deuda",
    personColumn: "creditor",
    publicPersonLabel: "Acreedor",
    publicType: "debt"
  },
  credit: {
    recordTable: "credits",
    paymentTable: "credit_payments",
    foreignKey: "credit_id",
    label: "Crédito",
    personColumn: "debtor",
    publicPersonLabel: "Deudor",
    publicType: "credit"
  }
};

const PUBLIC_WINDOW_MS = 10 * 60 * 1000;
const PUBLIC_IP_LIMIT = 30;

function normalizeCode(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function isTrackingCodeValid(code: string): boolean {
  return /^MF-[A-Z0-9]{6,10}$/.test(code);
}

function isDeudaCodeValid(code: string): boolean {
  return /^MF-[A-Z0-9]{6,10}$/.test(code) || /^[A-Z0-9]{6,64}$/.test(code);
}

function requestAddress(request: Request): string {
  const cloudflareAddress = request.headers.get("cf-connecting-ip")?.trim();
  if (cloudflareAddress && /^[0-9a-fA-F:.]{3,64}$/.test(cloudflareAddress)) return cloudflareAddress;

  // The final forwarded address is the nearest proxy-added value; do not trust a client-supplied first entry.
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  const nearestAddress = forwarded?.at(-1);
  if (nearestAddress && /^[0-9a-fA-F:.]{3,64}$/.test(nearestAddress)) return nearestAddress;
  return "unknown";
}

async function consumeAttempt(context: ApiContext, key: string, limit: number): Promise<void> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  const keyHash = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const allowed = await context.db.rpc<boolean>("api_consume_rate_limit", {
    p_key_hash: keyHash,
    p_limit: limit,
    p_window_seconds: PUBLIC_WINDOW_MS / 1000
  });
  if (!allowed) throw new ApiError(429, "Demasiadas consultas. Inténtalo más tarde.");
}

async function enforcePublicLimit(context: ApiContext, family: string, rawCode: unknown): Promise<string> {
  const code = normalizeCode(rawCode);
  await consumeAttempt(context, `ip:${family}:${requestAddress(context.request)}`, PUBLIC_IP_LIMIT);
  return code;
}

function numeric(value: unknown): number {
  if (typeof value !== "number" && typeof value !== "string") return Number.NaN;
  if (typeof value === "string" && !value.trim()) return Number.NaN;
  const result = Number(value);
  return Number.isFinite(result) ? result : Number.NaN;
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  const result = typeof value === "string" ? value.trim() : "";
  if (!result) throw new ApiError(400, `${label} es obligatorio`);
  if (result.length > maxLength) throw new ApiError(400, `${label} supera la longitud permitida`);
  return result;
}

function optionalText(value: unknown, label: string, maxLength: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ApiError(400, `${label} inválido`);
  const result = value.trim();
  if (result.length > maxLength) throw new ApiError(400, `${label} supera la longitud permitida`);
  return result;
}

function dateValue(value: unknown, label: string, fallbackNow = false): string | null {
  if (value === undefined) return fallbackNow ? new Date().toISOString() : null;
  if (value === null || value === "") return null;
  if (typeof value !== "string" && typeof value !== "number" && !(value instanceof Date)) {
    throw new ApiError(400, `${label} inválida`);
  }
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new ApiError(400, `${label} inválida`);
  return parsed.toISOString();
}

function paymentDate(value: unknown): string {
  return dateValue(value, "La fecha", true)!;
}

function amountValue(value: unknown, label: string, minimum: number): number {
  const amount = numeric(value);
  if (!Number.isFinite(amount) || amount < minimum) throw new ApiError(400, `${label} inválido`);
  return amount;
}

function isUniqueConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; status?: unknown };
  return candidate.code === "23505" || candidate.status === 409;
}

function generateTrackingCode(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code = "MF-";
  const buffer = new Uint8Array(16);
  while (code.length < 9) {
    crypto.getRandomValues(buffer);
    for (const byte of buffer) {
      if (byte >= 252) continue;
      code += chars[byte % chars.length];
      if (code.length === 9) break;
    }
  }
  return code;
}

function paymentJson(row: PaymentRow): Record<string, unknown> {
  return {
    _id: row.id,
    id: row.id,
    amount: Number(row.amount) || 0,
    date: row.payment_date,
    note: row.note || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function sumPayments(payments: PaymentRow[]): number {
  return payments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
}

function serializeRecord(row: Row, payments: PaymentRow[]): Record<string, unknown> {
  const totalAmount = Number(row.total_amount) || 0;
  const totalPaid = sumPayments(payments);
  const remaining = Math.max(0, totalAmount - totalPaid);
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    creditor: row.creditor ?? undefined,
    debtor: row.debtor ?? undefined,
    totalAmount,
    startDate: row.start_date,
    dueDate: row.due_date ?? undefined,
    description: row.description ?? undefined,
    status: row.status,
    trackingCode: row.tracking_code ?? undefined,
    payments: payments.map(paymentJson),
    totalPaid,
    remaining,
    progress: totalAmount > 0 ? Math.min(100, (totalPaid / totalAmount) * 100) : 100,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function paymentsFor(context: ApiContext, config: LendingConfig, id: string): Promise<PaymentRow[]> {
  return await context.db.select<PaymentRow>(config.paymentTable, {
    select: "id,amount,payment_date,note,created_at,updated_at",
    [config.foreignKey]: eq(id),
    order: "created_at.asc,id.asc"
  });
}

async function getOwnedRecord(
  context: ApiContext,
  kind: LendingKind,
  id: string
): Promise<Row> {
  const config = CONFIG[kind];
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new ApiError(404, `${config.label} no encontrada`);
  const rows = await context.db.select<Row>(config.recordTable, {
    select: "*",
    id: eq(id),
    user_id: eq(context.user!._id),
    limit: "1"
  });
  if (!rows[0]) throw new ApiError(404, `${config.label} no encontrada`);
  return rows[0];
}

async function recordWithPayments(context: ApiContext, kind: LendingKind, row: Row): Promise<Record<string, unknown>> {
  return serializeRecord(row, await paymentsFor(context, CONFIG[kind], row.id));
}

async function ensureTrackingCode(context: ApiContext, kind: LendingKind, initialRow: Row): Promise<Row> {
  const config = CONFIG[kind];
  let row = initialRow;
  if (typeof row.tracking_code === "string" && row.tracking_code) return row;

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const trackingCode = generateTrackingCode();
    const expectedCode = row.tracking_code;
    const filters = {
      id: eq(row.id),
      user_id: eq(context.user!._id),
      ...(expectedCode == null ? { tracking_code: isNull() } : { tracking_code: eq(String(expectedCode)) })
    };
    try {
      const updated = await context.db.update<Row>(config.recordTable, filters, {
        tracking_code: trackingCode,
        updated_at: new Date().toISOString()
      });
      if (updated[0]) return updated[0];

      const latest = await context.db.select<Row>(config.recordTable, {
        select: "*", id: eq(row.id), user_id: eq(context.user!._id), limit: "1"
      });
      if (!latest[0]) throw new ApiError(404, `${config.label} no encontrada`);
      row = latest[0];
      if (typeof row.tracking_code === "string" && row.tracking_code) return row;
    } catch (error) {
      if (isUniqueConflict(error)) continue;
      throw error;
    }
  }
  throw new ApiError(503, "No se pudo asignar un código de seguimiento");
}

async function listRecords(context: ApiContext, kind: LendingKind): Promise<Response> {
  const config = CONFIG[kind];
  const fetched = await context.db.select<Row>(config.recordTable, {
    select: "*",
    user_id: eq(context.user!._id),
    order: "status.asc,due_date.asc,created_at.desc"
  });
  const records = await Promise.all(fetched.map((row) => ensureTrackingCode(context, kind, row)));
  const list = await Promise.all(records.map((row) => recordWithPayments(context, kind, row)));

  let totalActive = 0;
  let totalPending = 0;
  let totalPaid = 0;
  let totalAmount = 0;
  for (const item of list) {
    const amount = Number(item.totalAmount) || 0;
    const paid = Number(item.totalPaid) || 0;
    if (item.status === "active") totalActive += 1;
    totalAmount += amount;
    totalPaid += paid;
    totalPending += Math.max(0, amount - paid);
  }
  const summary = {
    totalActive,
    totalPending,
    ...(kind === "debt" ? { totalPaidGlobal: totalPaid } : { totalCollectedGlobal: totalPaid }),
    globalProgress: totalAmount > 0 ? (totalPaid / totalAmount) * 100 : 0
  };
  return ok({ list, summary });
}

function recordPayload(context: ApiContext, kind: LendingKind, id?: string): Record<string, unknown> {
  const config = CONFIG[kind];
  const payload: Record<string, unknown> = {};
  if (!id) {
    payload.id = objectId();
    payload.user_id = context.user!._id;
    payload.status = "active";
  }

  if (context.body.name !== undefined || !id) payload.name = requiredText(context.body.name, "El nombre", 100);
  if (context.body[config.personColumn] !== undefined || (!id && kind === "credit")) {
    const person = optionalText(context.body[config.personColumn], kind === "debt" ? "El acreedor" : "El deudor", 100);
    if (kind === "credit" && !person) throw new ApiError(400, "El deudor es obligatorio");
    payload[config.personColumn] = person;
  }
  if (context.body.totalAmount !== undefined || !id) {
    payload.total_amount = amountValue(context.body.totalAmount, "El importe total", 0.01);
  }
  if (context.body.startDate !== undefined || !id) {
    payload.start_date = dateValue(context.body.startDate, "La fecha de inicio", !id);
  }
  if (context.body.dueDate !== undefined || !id) payload.due_date = dateValue(context.body.dueDate, "La fecha límite");
  if (context.body.description !== undefined || !id) payload.description = optionalText(context.body.description, "La descripción", 500);
  if (id && context.body.status !== undefined) {
    if (context.body.status !== "active" && context.body.status !== "paid") throw new ApiError(400, "Estado inválido");
    payload.status = context.body.status;
  }
  return payload;
}

async function createRecord(context: ApiContext, kind: LendingKind): Promise<Response> {
  const config = CONFIG[kind];
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const payload = recordPayload(context, kind);
    payload.tracking_code = generateTrackingCode();
    try {
      const rows = await context.db.insert<Row>(config.recordTable, payload);
      if (!rows[0]) throw new ApiError(500, `No se pudo crear ${kind === "debt" ? "la deuda" : "el crédito"}`);
      return ok(await recordWithPayments(context, kind, rows[0]), 201);
    } catch (error) {
      if (isUniqueConflict(error)) continue;
      throw error;
    }
  }
  throw new ApiError(503, "No se pudo generar un código único");
}

async function updateRecord(context: ApiContext, kind: LendingKind): Promise<Response> {
  const config = CONFIG[kind];
  const current = await getOwnedRecord(context, kind, context.params.id);
  const patch = recordPayload(context, kind, current.id);
  if (!Object.keys(patch).length) return ok(await recordWithPayments(context, kind, current));
  patch.updated_at = new Date().toISOString();
  const updated = await context.db.update<Row>(config.recordTable, {
    id: eq(current.id), user_id: eq(context.user!._id)
  }, patch);
  if (!updated[0]) throw new ApiError(404, `${config.label} no encontrada`);
  return ok(await recordWithPayments(context, kind, updated[0]));
}

async function removePayments(context: ApiContext, config: LendingConfig, parentId: string): Promise<PaymentRow[]> {
  return await context.db.delete<PaymentRow>(config.paymentTable, { [config.foreignKey]: eq(parentId) });
}

async function restorePayments(context: ApiContext, config: LendingConfig, payments: PaymentRow[]): Promise<void> {
  if (!payments.length) return;
  const rows = payments.map((payment) => ({
    id: payment.id,
    [config.foreignKey]: payment[config.foreignKey],
    amount: payment.amount,
    payment_date: payment.payment_date,
    note: payment.note ?? null,
    created_at: payment.created_at,
    updated_at: payment.updated_at
  }));
  await context.db.insert(config.paymentTable, rows);
}

async function deleteRecord(context: ApiContext, kind: LendingKind): Promise<Response> {
  const config = CONFIG[kind];
  const current = await getOwnedRecord(context, kind, context.params.id);
  const payments = await removePayments(context, config, current.id);
  try {
    const deleted = await context.db.delete<Row>(config.recordTable, {
      id: eq(current.id), user_id: eq(context.user!._id)
    });
    if (!deleted[0]) {
      await restorePayments(context, config, payments);
      throw new ApiError(404, `${config.label} no encontrada`);
    }
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) {
      try {
        await restorePayments(context, config, payments);
      } catch {
        throw new ApiError(503, "No se pudo completar la eliminación; verifica el historial de pagos");
      }
    }
    throw error;
  }
  return ok({ message: kind === "debt" ? "Deuda eliminada" : "Crédito eliminado" });
}

async function updateStatus(context: ApiContext, kind: LendingKind, row: Row, payments: PaymentRow[]): Promise<Row> {
  const totalAmount = Number(row.total_amount) || 0;
  const status = sumPayments(payments) >= totalAmount ? "paid" : "active";
  const updated = await context.db.update<Row>(CONFIG[kind].recordTable, {
    id: eq(row.id), user_id: eq(context.user!._id)
  }, { status, updated_at: new Date().toISOString() });
  if (!updated[0]) throw new ApiError(404, `${CONFIG[kind].label} no encontrada`);
  return updated[0];
}

async function addPayment(context: ApiContext, kind: LendingKind): Promise<Response> {
  const config = CONFIG[kind];
  const record = await getOwnedRecord(context, kind, context.params.id);
  const amount = amountValue(context.body.amount, "El importe", 0.01);
  const date = paymentDate(context.body.date);
  const note = optionalText(context.body.note, "La nota", 200);
  const paymentId = objectId();
  const inserted = await context.db.insert<PaymentRow>(config.paymentTable, {
    id: paymentId,
    [config.foreignKey]: record.id,
    amount,
    payment_date: date,
    note
  });
  if (!inserted[0]) throw new ApiError(500, "No se pudo registrar el pago");

  try {
    const payments = await paymentsFor(context, config, record.id);
    const updated = await updateStatus(context, kind, record, payments);
    return ok(serializeRecord({
      ...updated,
      status: sumPayments(payments) >= Number(record.total_amount) ? "paid" : "active"
    }, payments), 201);
  } catch (error) {
    try {
      await context.db.delete(config.paymentTable, { id: eq(inserted[0].id) });
    } catch {
      throw new ApiError(503, "El pago se guardó, pero no se pudo actualizar su estado");
    }
    throw error;
  }
}

async function deletePayment(context: ApiContext, kind: LendingKind): Promise<Response> {
  const config = CONFIG[kind];
  const record = await getOwnedRecord(context, kind, context.params.id);
  const found = await context.db.select<PaymentRow>(config.paymentTable, {
    select: "id,amount,payment_date,note,created_at,updated_at",
    id: eq(context.params.paymentId),
    [config.foreignKey]: eq(record.id),
    limit: "1"
  });
  const payment = found[0];
  if (!payment) throw new ApiError(404, "Pago no encontrado");

  const removed = await context.db.delete<PaymentRow>(config.paymentTable, {
    id: eq(payment.id), [config.foreignKey]: eq(record.id)
  });
  if (!removed[0]) throw new ApiError(404, "Pago no encontrado");

  try {
    const remaining = await paymentsFor(context, config, record.id);
    const updated = await updateStatus(context, kind, record, remaining);
    return ok(serializeRecord(updated, remaining));
  } catch (error) {
    try {
      await restorePayments(context, config, [payment]);
    } catch {
      throw new ApiError(503, "No se pudo completar la operación; verifica el historial de pagos");
    }
    throw error;
  }
}

async function publicLendingLookup(context: ApiContext, kind: LendingKind): Promise<Response> {
  const config = CONFIG[kind];
  const code = await enforcePublicLimit(context, kind, context.body.codigo);
  if (!isTrackingCodeValid(code)) throw new ApiError(400, "Código inválido");
  const rows = await context.db.select<Row>(config.recordTable, {
    select: `id,name,${config.personColumn},total_amount,start_date,due_date,status,tracking_code`,
    tracking_code: eq(code),
    limit: "1"
  });
  const record = rows[0];
  if (!record) throw new ApiError(404, "Código no encontrado");

  const payments = await paymentsFor(context, config, record.id);
  const total = Math.max(0, Number(record.total_amount) || 0);
  const paidTotal = Math.max(0, sumPayments(payments));
  const paid = Math.min(paidTotal, total);
  const percent = total > 0 ? Math.round((paid / total) * 100) : 100;
  const history = payments
    .slice()
    .sort((left, right) => new Date(right.payment_date).getTime() - new Date(left.payment_date).getTime())
    .map((payment) => ({
      amount: Math.max(0, Number(payment.amount) || 0),
      date: payment.payment_date,
      note: payment.note || ""
    }));

  return ok({
    tipo: config.publicType,
    codigo: record.tracking_code,
    concepto: record.name,
    personaLabel: config.publicPersonLabel,
    persona: record[config.personColumn] ?? null,
    total,
    pagado: paid,
    pendiente: Math.max(0, total - paid),
    porcentajePagado: percent,
    fechaInicio: record.start_date,
    fechaFin: record.due_date,
    estado: record.status === "paid" ? "pagado" : "activo",
    historialPagos: history
  });
}

async function publicDeudaLookup(context: ApiContext): Promise<Response> {
  const code = await enforcePublicLimit(context, "deuda", context.body.codigo);
  if (!isDeudaCodeValid(code)) throw new ApiError(400, "Código inválido");
  const rows = await context.db.select<Row>("deuda_trackings", {
    select: "cliente_codigo,total,pagado,fecha_inicio,fecha_fin,estado",
    cliente_codigo: eq(code),
    limit: "1"
  });
  const deuda = rows[0];
  if (!deuda) throw new ApiError(404, "Código no encontrado");

  const total = Math.max(0, Number(deuda.total) || 0);
  const paid = Math.max(0, Math.min(total, Number(deuda.pagado) || 0));
  return ok({
    codigo: deuda.cliente_codigo,
    total,
    pagado: paid,
    pendiente: Math.max(0, total - paid),
    porcentajePagado: total > 0 ? Math.round((paid / total) * 100) : 100,
    fechaInicio: deuda.fecha_inicio,
    fechaFin: deuda.fecha_fin,
    estado: deuda.estado
  });
}

async function createDeudaTracking(context: ApiContext): Promise<Response> {
  const total = amountValue(context.body.total, "Total", Number.MIN_VALUE);
  const rawPaid = context.body.pagado === undefined ? 0 : numeric(context.body.pagado);
  if (!Number.isFinite(rawPaid) || rawPaid < 0) throw new ApiError(400, "Pagado inválido");
  const paid = Math.min(rawPaid, total);
  const startDate = dateValue(context.body.fechaInicio, "La fecha de inicio", true)!;
  const endDate = dateValue(context.body.fechaFin, "La fecha de fin");
  const requestedStatus = typeof context.body.estado === "string"
    ? context.body.estado.trim().toLowerCase()
    : "";
  if (requestedStatus && !["activo", "pagado"].includes(requestedStatus)) {
    throw new ApiError(400, "Estado inválido");
  }
  const status = requestedStatus || (paid >= total ? "pagado" : "activo");
  const rawUserId = context.body.userId;
  let userId: string | null = null;
  if (rawUserId !== undefined && rawUserId !== null && String(rawUserId).trim()) {
    userId = String(rawUserId).trim();
    if (!/^[a-fA-F0-9]{24}$/.test(userId)) throw new ApiError(400, "userId inválido");
    const users = await context.db.select<Row>("users", { select: "id", id: eq(userId), limit: "1" });
    if (!users[0]) throw new ApiError(400, "userId inválido");
  }

  const rawLength = context.body.codigoLength === undefined ? 6 : numeric(context.body.codigoLength);
  const length = Number.isFinite(rawLength) ? Math.trunc(rawLength) : Number.NaN;
  if (length < 6 || length > 10) throw new ApiError(400, "Longitud de código inválida");
  for (let attempt = 0; attempt < 10; attempt += 1) {
    let code = "MF-";
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    const bytes = new Uint8Array(16);
    while (code.length < length + 3) {
      crypto.getRandomValues(bytes);
      for (const byte of bytes) {
        if (byte >= 252) continue;
        code += chars[byte % chars.length];
        if (code.length === length + 3) break;
      }
    }
    try {
      const inserted = await context.db.insert<Row>("deuda_trackings", {
        id: objectId(),
        user_id: userId,
        cliente_codigo: code,
        total,
        pagado: paid,
        fecha_inicio: startDate,
        fecha_fin: endDate,
        estado: status
      });
      const row = inserted[0];
      if (!row) throw new ApiError(500, "No se pudo crear el seguimiento");
      return ok({
        codigo: row.cliente_codigo,
        total: Number(row.total),
        pagado: Number(row.pagado),
        fechaInicio: row.fecha_inicio,
        fechaFin: row.fecha_fin,
        estado: row.estado
      }, 201);
    } catch (error) {
      if (isUniqueConflict(error)) continue;
      throw error;
    }
  }
  throw new ApiError(503, "No se pudo generar un código único");
}

export const lendingRoutes: Route[] = [
  { method: "POST", path: "/debts/consultar", handler: (context) => publicLendingLookup(context, "debt") },
  {
    method: "GET", path: "/debts", auth: true,
    handler: (context) => listRecords(context, "debt")
  },
  {
    method: "POST", path: "/debts", auth: true,
    handler: (context) => createRecord(context, "debt")
  },
  {
    method: "PATCH", path: "/debts/:id", auth: true,
    handler: (context) => updateRecord(context, "debt")
  },
  {
    method: "DELETE", path: "/debts/:id", auth: true,
    handler: (context) => deleteRecord(context, "debt")
  },
  {
    method: "POST", path: "/debts/:id/payments", auth: true,
    handler: (context) => addPayment(context, "debt")
  },
  {
    method: "DELETE", path: "/debts/:id/payments/:paymentId", auth: true,
    handler: (context) => deletePayment(context, "debt")
  },
  { method: "POST", path: "/credits/consultar", handler: (context) => publicLendingLookup(context, "credit") },
  {
    method: "GET", path: "/credits", auth: true,
    handler: (context) => listRecords(context, "credit")
  },
  {
    method: "POST", path: "/credits", auth: true,
    handler: (context) => createRecord(context, "credit")
  },
  {
    method: "PATCH", path: "/credits/:id", auth: true,
    handler: (context) => updateRecord(context, "credit")
  },
  {
    method: "DELETE", path: "/credits/:id", auth: true,
    handler: (context) => deleteRecord(context, "credit")
  },
  {
    method: "POST", path: "/credits/:id/payments", auth: true,
    handler: (context) => addPayment(context, "credit")
  },
  {
    method: "DELETE", path: "/credits/:id/payments/:paymentId", auth: true,
    handler: (context) => deletePayment(context, "credit")
  },
  { method: "POST", path: "/deuda/consultar", handler: publicDeudaLookup },
  {
    method: "POST", path: "/deuda/crear", auth: true, role: "admin",
    handler: createDeudaTracking
  }
];
