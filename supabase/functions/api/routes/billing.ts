import { eq } from "../db.ts";
import { ApiError, ok, type ApiContext, type Route } from "../shared.ts";

const STRIPE_API = "https://api.stripe.com/v1";
const STRIPE_TOLERANCE_SECONDS = 300;

function stripeSecret(): string {
  const secret = Deno.env.get("STRIPE_SECRET_KEY");
  if (!secret) throw new ApiError(503, "Stripe no configurado");
  return secret;
}

function frontendUrl(): string {
  return (Deno.env.get("FRONTEND_URL") || "https://www.misfinanzas.es").replace(/\/$/, "");
}

async function stripeRequest(path: string, fields: Record<string, string>): Promise<Record<string, unknown>> {
  const form = new URLSearchParams(fields);
  const response = await fetch(`${STRIPE_API}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${stripeSecret()}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: form,
    signal: AbortSignal.timeout(12_000)
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const stripeError = payload.error as Record<string, unknown> | undefined;
    console.error("Stripe request failed", response.status, stripeError?.type || "unknown");
    throw new ApiError(response.status >= 500 ? 502 : 400, "No se pudo completar la operación de pago");
  }
  return payload;
}

async function createCheckout(context: ApiContext): Promise<Response> {
  const price = Deno.env.get("STRIPE_PRICE_ID_MONTHLY");
  if (!price) throw new ApiError(503, "Precio mensual de Stripe no configurado");
  const rows = await context.db.select<Record<string, unknown>>("users", {
    select: "id,email,name,stripe_customer_id",
    id: eq(context.user!._id),
    limit: "1"
  });
  const user = rows[0];
  if (!user) throw new ApiError(404, "Usuario no encontrado");

  let customerId = typeof user.stripe_customer_id === "string" ? user.stripe_customer_id : "";
  if (!customerId) {
    const customer = await stripeRequest("/customers", {
      email: String(user.email || ""),
      name: String(user.name || ""),
      "metadata[userId]": String(user.id)
    });
    customerId = String(customer.id || "");
    if (!customerId) throw new ApiError(502, "No se pudo preparar el pago");
    await context.db.update("users", { id: eq(String(user.id)) }, { stripe_customer_id: customerId });
  }

  const session = await stripeRequest("/checkout/sessions", {
    customer: customerId,
    mode: "subscription",
    "line_items[0][price]": price,
    "line_items[0][quantity]": "1",
    "subscription_data[metadata][userId]": String(user.id),
    success_url: `${frontendUrl()}/subscribe/success`,
    cancel_url: `${frontendUrl()}/subscribe/cancel`
  });
  if (typeof session.url !== "string") throw new ApiError(502, "Stripe no devolvió el enlace de pago");
  return ok({ url: session.url });
}

async function createPortal(context: ApiContext): Promise<Response> {
  const rows = await context.db.select<Record<string, unknown>>("users", {
    select: "stripe_customer_id",
    id: eq(context.user!._id),
    limit: "1"
  });
  const customerId = rows[0]?.stripe_customer_id;
  if (typeof customerId !== "string" || !customerId) {
    throw new ApiError(400, "No tienes suscripción activa para gestionar");
  }
  const session = await stripeRequest("/billing_portal/sessions", {
    customer: customerId,
    return_url: `${frontendUrl()}/profile`
  });
  if (typeof session.url !== "string") throw new ApiError(502, "Stripe no devolvió el enlace de gestión");
  return ok({ url: session.url });
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function equalHex(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

async function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secretName: string
): Promise<boolean> {
  const signingSecret = Deno.env.get(secretName);
  if (!signingSecret || !header) return false;
  const values = header.split(",").map((part) => part.trim().split("=", 2));
  const timestamp = values.find(([key]) => key === "t")?.[1];
  const signatures = values.filter(([key]) => key === "v1").map(([, value]) => value);
  if (!timestamp || !/^\d+$/.test(timestamp) || !signatures.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > STRIPE_TOLERANCE_SECONDS) return false;

  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(signingSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signedPayload = `${timestamp}.${rawBody}`;
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedPayload)));
  const expected = hex(digest);
  return signatures.some((signature) => /^[a-f0-9]{64}$/i.test(signature) && equalHex(signature.toLowerCase(), expected));
}

function stripeCustomer(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value) return String((value as { id: unknown }).id);
  return "";
}

async function applyWebhook(context: ApiContext, secretName: string): Promise<Response> {
  if (!(await verifyStripeSignature(context.rawBody, context.request.headers.get("stripe-signature"), secretName))) {
    return new Response("Webhook Error: firma inválida", { status: 400 });
  }
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(context.rawBody);
  } catch {
    return new Response("Webhook Error: JSON inválido", { status: 400 });
  }
  const data = event.data as Record<string, unknown> | undefined;
  const object = data?.object as Record<string, unknown> | undefined;
  if (!object) return ok({ received: true });

  const eventType = String(event.type || "");
  const customerId = stripeCustomer(object.customer);
  if (!customerId) return ok({ received: true });

  if (["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"].includes(eventType)) {
    const patch: Record<string, unknown> = {
      stripe_subscription_id: typeof object.id === "string" ? object.id : null,
      subscription_status: String(object.status || "inactive"),
      current_period_end: typeof object.current_period_end === "number"
        ? new Date(object.current_period_end * 1000).toISOString()
        : null
    };
    if (["active", "trialing"].includes(String(object.status))) patch.promo_used = true;
    await context.db.update("users", { stripe_customer_id: eq(customerId) }, patch);
  } else if (eventType === "invoice.payment_failed") {
    await context.db.update("users", { stripe_customer_id: eq(customerId) }, { subscription_status: "past_due" });
  }
  return ok({ received: true });
}

export const billingRoutes: Route[] = [
  { method: "POST", path: "/billing/create-checkout-session", auth: true, handler: createCheckout },
  { method: "POST", path: "/billing/create-portal-session", auth: true, handler: createPortal },
  { method: "POST", path: "/billing/webhook", handler: (context) => applyWebhook(context, "STRIPE_WEBHOOK_SECRET") },
  { method: "POST", path: "/billing/webhook/live", handler: (context) => applyWebhook(context, "STRIPE_WEBHOOK_SECRET_LIVE") }
];
