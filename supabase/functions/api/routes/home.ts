import { eq } from "../db.ts";
import { ApiError, json, ok, type ApiContext, type Route } from "../shared.ts";

type Row = Record<string, unknown> & { id: string };
type HomeRow = Row & { name: string; created_by: string | null };
type MemberRow = { home_id: string; user_id: string; created_at: string };
type ProductRow = Row & {
  home_id: string; name: string; category: string; unit: string; stock: number;
  target_stock: number; min_stock: number; note: string | null;
};
type ShoppingRow = Row & {
  home_id: string; product_name: string; quantity: number; unit: string; status: string;
  added_by: string | null; bought_by: string | null; bought_at: string | null;
};
type PurchaseRow = Row & {
  home_id: string; product_name: string; quantity: number; unit: string | null;
  price: number | null; buyer: string | null; purchase_date: string;
};
type UserRow = Row & { name: string; email: string };
type RequestRow = Row & {
  from_user_id: string; to_user_id: string; status: string;
  created_at: string; updated_at: string;
};

const now = () => new Date().toISOString();

function newId(): string {
  return [...crypto.getRandomValues(new Uint8Array(12))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function numberValue(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function publicUser(user: UserRow | null): Record<string, unknown> | null {
  if (!user) return null;
  return { _id: user.id, name: user.name, email: user.email };
}

function publicHome(home: HomeRow, members?: Array<Record<string, unknown> | string>): Record<string, unknown> {
  return {
    _id: home.id,
    name: home.name,
    members: members ?? [],
    createdBy: home.created_by,
    createdAt: home.created_at,
    updatedAt: home.updated_at
  };
}

function publicProduct(product: ProductRow): Record<string, unknown> {
  return {
    _id: product.id,
    home: product.home_id,
    name: product.name,
    category: product.category,
    unit: product.unit,
    stock: Number(product.stock),
    targetStock: Number(product.target_stock),
    minStock: Number(product.min_stock),
    note: product.note ?? "",
    createdAt: product.created_at,
    updatedAt: product.updated_at
  };
}

function publicShoppingItem(item: ShoppingRow, addedBy?: Record<string, unknown> | null): Record<string, unknown> {
  return {
    _id: item.id,
    home: item.home_id,
    productName: item.product_name,
    quantity: Number(item.quantity),
    unit: item.unit,
    status: item.status,
    addedBy: addedBy === undefined ? item.added_by : addedBy,
    boughtBy: item.bought_by,
    boughtAt: item.bought_at,
    createdAt: item.created_at,
    updatedAt: item.updated_at
  };
}

function publicPurchase(purchase: PurchaseRow, buyer?: Record<string, unknown> | null): Record<string, unknown> {
  return {
    _id: purchase.id,
    home: purchase.home_id,
    productName: purchase.product_name,
    quantity: Number(purchase.quantity),
    unit: purchase.unit,
    price: purchase.price == null ? purchase.price : Number(purchase.price),
    buyer: buyer === undefined ? purchase.buyer : buyer,
    date: purchase.purchase_date,
    createdAt: purchase.created_at,
    updatedAt: purchase.updated_at
  };
}

async function findUser(context: ApiContext, id: string): Promise<UserRow | null> {
  const rows = await context.db.select<UserRow>("users", {
    select: "id,name,email",
    id: eq(id),
    limit: "1"
  });
  return rows[0] ?? null;
}

async function memberships(context: ApiContext, userId: string): Promise<MemberRow[]> {
  return context.db.select<MemberRow>("home_members", {
    select: "home_id,user_id,created_at",
    user_id: eq(userId),
    order: "created_at.asc"
  });
}

async function membersForHome(context: ApiContext, homeId: string): Promise<MemberRow[]> {
  return context.db.select<MemberRow>("home_members", {
    select: "home_id,user_id,created_at",
    home_id: eq(homeId),
    order: "created_at.asc"
  });
}

async function findHomeForUser(context: ApiContext, userId: string): Promise<HomeRow | null> {
  const links = await memberships(context, userId);
  for (const link of links) {
    const homes = await context.db.select<HomeRow>("homes", {
      select: "id,name,created_by,created_at,updated_at",
      id: eq(link.home_id),
      limit: "1"
    });
    if (homes[0]) return homes[0];
  }
  return null;
}

async function getHomeOrCreate(context: ApiContext, userId: string): Promise<HomeRow> {
  const existing = await findHomeForUser(context, userId);
  if (existing) return existing;

  const timestamp = now();
  const inserted = await context.db.insert<HomeRow>("homes", {
    id: newId(), name: "Mi Hogar", created_by: userId,
    created_at: timestamp, updated_at: timestamp
  });
  const home = inserted[0];
  if (!home) throw new ApiError(500, "No se pudo crear el hogar");
  try {
    await context.db.insert<MemberRow>("home_members", {
      home_id: home.id, user_id: userId, created_at: timestamp
    });
  } catch (error) {
    try { await context.db.delete("homes", { id: eq(home.id) }); } catch { /* Best-effort cleanup. */ }
    throw error;
  }
  return home;
}

async function populatedMembers(context: ApiContext, homeId: string): Promise<Array<Record<string, unknown>>> {
  const links = await membersForHome(context, homeId);
  return Promise.all(links.map(async (link) => {
    const user = await findUser(context, link.user_id);
    return publicUser(user) ?? { _id: link.user_id, name: "", email: "" };
  }));
}

async function pendingRequestFor(context: ApiContext, userId: string): Promise<Record<string, unknown> | null> {
  const [sent, received] = await Promise.all([
    context.db.select<RequestRow>("home_requests", {
      select: "id,from_user_id,to_user_id,status,created_at,updated_at",
      from_user_id: eq(userId), status: eq("pending"), order: "created_at.desc", limit: "1"
    }),
    context.db.select<RequestRow>("home_requests", {
      select: "id,from_user_id,to_user_id,status,created_at,updated_at",
      to_user_id: eq(userId), status: eq("pending"), order: "created_at.desc", limit: "1"
    })
  ]);
  const request = [...sent, ...received]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (!request) return null;
  const [fromUser, toUser] = await Promise.all([
    findUser(context, request.from_user_id), findUser(context, request.to_user_id)
  ]);
  return {
    _id: request.id,
    fromUser: publicUser(fromUser) ?? { _id: request.from_user_id, name: "", email: "" },
    toUser: publicUser(toUser) ?? { _id: request.to_user_id, name: "", email: "" },
    status: request.status,
    createdAt: request.created_at,
    updatedAt: request.updated_at
  };
}

async function requireHome(context: ApiContext): Promise<HomeRow> {
  const home = await findHomeForUser(context, context.user!._id);
  if (!home) throw new ApiError(404, "No tienes un hogar vinculado");
  return home;
}

function productInput(body: Record<string, unknown>, partial: boolean): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [source, target] of [["name", "name"], ["category", "category"], ["unit", "unit"], ["note", "note"]]) {
    if (Object.hasOwn(body, source)) {
      const value = text(body[source]);
      if (source === "name" && !value) throw new ApiError(400, "Nombre de producto obligatorio");
      patch[target] = source === "note" && !value ? null : value;
    }
  }
  const numericFields = [
    { source: "stock", target: "stock", fallback: 0, min: 0 },
    { source: "targetStock", target: "target_stock", fallback: 1, min: 1 },
    { source: "minStock", target: "min_stock", fallback: 1, min: 0 }
  ];
  for (const field of numericFields) {
    if (!partial || Object.hasOwn(body, field.source)) {
      const value = numberValue(body[field.source], field.fallback);
      if (!Number.isFinite(value) || value < field.min) throw new ApiError(400, "Cantidad de inventario inválida");
      patch[field.target] = value;
    }
  }
  if (!partial) {
    patch.name = text(body.name);
    if (!patch.name) throw new ApiError(400, "Nombre de producto obligatorio");
    if (!Object.hasOwn(body, "category")) patch.category = "General";
    if (!Object.hasOwn(body, "unit")) patch.unit = "ud";
    if (!Object.hasOwn(body, "note")) patch.note = null;
  }
  return patch;
}

async function updateHomeData(
  context: ApiContext,
  table: string,
  homeId: string,
  sourceHomeId: string,
  patch: Record<string, unknown>
): Promise<void> {
  await context.db.update(table, { home_id: eq(sourceHomeId) }, { ...patch, home_id: homeId, updated_at: now() });
}

const routes: Route[] = [
  {
    method: "GET", path: "/home", auth: true,
    handler: async (context) => {
      const home = await getHomeOrCreate(context, context.user!._id);
      const [members, pendingRequest, shoppingList] = await Promise.all([
        populatedMembers(context, home.id),
        pendingRequestFor(context, context.user!._id),
        context.db.select<ShoppingRow>("home_shopping_items", {
          select: "id,home_id,product_name,quantity,unit,status,added_by,bought_by,bought_at,created_at,updated_at",
          home_id: eq(home.id), status: eq("pending")
        })
      ]);
      return ok({
        home: { ...publicHome(home, members), shoppingList: shoppingList.map((item) => publicShoppingItem(item)) },
        pendingRequest
      });
    }
  },
  {
    method: "POST", path: "/home/request", auth: true,
    handler: async (context) => {
      const partnerId = text(context.body.partnerId);
      const userId = context.user!._id;
      if (!partnerId) throw new ApiError(400, "ID de usuario obligatorio");
      if (partnerId === userId) throw new ApiError(400, "No puedes vincularte contigo mismo");

      const [existingHome, partner] = await Promise.all([
        findHomeForUser(context, userId), findUser(context, partnerId)
      ]);
      const currentMembers = existingHome ? await membersForHome(context, existingHome.id) : [];
      if (currentMembers.length >= 4) throw new ApiError(400, "El hogar ya ha alcanzado el límite de 4 miembros");
      if (!partner) throw new ApiError(404, "Usuario no encontrado");

      const partnerHome = await findHomeForUser(context, partnerId);
      const partnerMembers = partnerHome ? await membersForHome(context, partnerHome.id) : [];
      if (partnerHome && partnerMembers.length > 1 && partnerHome.id !== existingHome?.id) {
        throw new ApiError(400, "El usuario ya pertenece a otro hogar compartido");
      }
      if (existingHome && partnerMembers.some((member) => member.home_id === existingHome.id && member.user_id === partnerId)) {
        throw new ApiError(400, "El usuario ya es miembro de tu hogar");
      }

      const [outgoing, incoming] = await Promise.all([
        context.db.select<RequestRow>("home_requests", {
          select: "id", from_user_id: eq(userId), to_user_id: eq(partnerId), status: eq("pending"), limit: "1"
        }),
        context.db.select<RequestRow>("home_requests", {
          select: "id", from_user_id: eq(partnerId), to_user_id: eq(userId), status: eq("pending"), limit: "1"
        })
      ]);
      if (outgoing.length || incoming.length) throw new ApiError(400, "Ya existe una solicitud pendiente con este usuario");

      const timestamp = now();
      const inserted = await context.db.insert<RequestRow>("home_requests", {
        id: newId(), from_user_id: userId, to_user_id: partnerId,
        status: "pending", created_at: timestamp, updated_at: timestamp
      });
      const request = inserted[0];
      if (!request) throw new ApiError(500, "No se pudo enviar la solicitud");
      return ok({
        _id: request.id, fromUser: request.from_user_id, toUser: request.to_user_id,
        status: request.status, createdAt: request.created_at, updatedAt: request.updated_at
      }, 201);
    }
  },
  {
    method: "POST", path: "/home/respond", auth: true,
    handler: async (context) => {
      const requestId = text(context.body.requestId);
      const action = text(context.body.action);
      if (!requestId) throw new ApiError(400, "Solicitud no encontrada");
      const rows = await context.db.select<RequestRow>("home_requests", {
        select: "id,from_user_id,to_user_id,status,created_at,updated_at",
        id: eq(requestId), limit: "1"
      });
      const request = rows[0];
      if (!request) throw new ApiError(404, "Solicitud no encontrada");
      if (request.to_user_id !== context.user!._id) throw new ApiError(403, "No autorizado");
      if (request.status !== "pending") throw new ApiError(400, "La solicitud ya fue respondida");

      if (action === "reject") {
        await context.db.update("home_requests", { id: eq(request.id) }, { status: "rejected", updated_at: now() });
        return json({ ok: true, message: "Solicitud rechazada" });
      }
      if (action !== "accept") throw new ApiError(400, "Acción inválida");

      let targetHome = await findHomeForUser(context, request.from_user_id);
      const sourceHome = await findHomeForUser(context, context.user!._id);
      if (!targetHome) {
        const timestamp = now();
        const inserted = await context.db.insert<HomeRow>("homes", {
          id: newId(), name: "Nuevo Hogar Compartido", created_by: request.from_user_id,
          created_at: timestamp, updated_at: timestamp
        });
        targetHome = inserted[0] ?? null;
        if (!targetHome) throw new ApiError(500, "No se pudo crear el hogar compartido");
        try {
          await context.db.insert<MemberRow>("home_members", {
            home_id: targetHome.id, user_id: request.from_user_id, created_at: timestamp
          });
        } catch (error) {
          try { await context.db.delete("homes", { id: eq(targetHome.id) }); } catch { /* Best-effort cleanup. */ }
          throw error;
        }
      }

      const separateSource = Boolean(sourceHome && sourceHome.id !== targetHome.id);
      const sourceMembers = separateSource ? await membersForHome(context, sourceHome!.id) : [];
      const targetMembers = await membersForHome(context, targetHome.id);
      const alreadyMember = targetMembers.some((member) => member.user_id === context.user!._id);
      if (!alreadyMember && targetMembers.length >= 4) throw new ApiError(400, "El hogar destino ya está lleno (máx 4)");

      if (separateSource) {
        // Household data can only be transferred when the source home is private to this user.
        // In a shared home, leave its records with the remaining members and only unlink this user.
        const sourceIsPrivate = sourceMembers.length <= 1;
        if (sourceIsPrivate) {
          for (const table of ["home_products", "home_shopping_items", "home_purchases"]) {
            await updateHomeData(context, table, targetHome.id, sourceHome!.id, {});
          }
        }
        await context.db.insert<MemberRow>("home_members", {
          home_id: targetHome.id, user_id: context.user!._id, created_at: now()
        });
        await context.db.delete("home_members", {
          home_id: eq(sourceHome!.id), user_id: eq(context.user!._id)
        });
        if (sourceIsPrivate) await context.db.delete("homes", { id: eq(sourceHome!.id) });
      } else if (!alreadyMember) {
        await context.db.insert<MemberRow>("home_members", {
          home_id: targetHome.id, user_id: context.user!._id, created_at: now()
        });
      }

      const newMemberCount = alreadyMember ? targetMembers.length : targetMembers.length + 1;
      if (newMemberCount === 2 && targetHome.name === "Mi Hogar") {
        const updated = await context.db.update<HomeRow>("homes", { id: eq(targetHome.id) }, {
          name: "Hogar Compartido", updated_at: now()
        });
        targetHome = updated[0] ?? { ...targetHome, name: "Hogar Compartido" };
      }
      await context.db.update("home_requests", { id: eq(request.id) }, { status: "accepted", updated_at: now() });
      const members = await membersForHome(context, targetHome.id);
      return ok(publicHome(targetHome, members.map((member) => member.user_id)));
    }
  },
  {
    method: "POST", path: "/home/leave", auth: true,
    handler: async (context) => {
      const home = await requireHome(context);
      const currentMembers = await membersForHome(context, home.id);
      await context.db.delete("home_members", { home_id: eq(home.id), user_id: eq(context.user!._id) });
      if (currentMembers.length <= 1) {
        for (const table of ["home_products", "home_shopping_items", "home_purchases"]) {
          await context.db.delete(table, { home_id: eq(home.id) });
        }
        await context.db.delete("homes", { id: eq(home.id) });
      }
      return json({ ok: true, message: "Te has desvinculado del hogar" });
    }
  },
  {
    method: "PATCH", path: "/home/name", auth: true,
    handler: async (context) => {
      const name = text(context.body.name);
      if (!name) throw new ApiError(400, "Nombre inválido");
      const home = await requireHome(context);
      const updated = await context.db.update<HomeRow>("homes", { id: eq(home.id) }, { name, updated_at: now() });
      const result = updated[0];
      if (!result) throw new ApiError(404, "Hogar no encontrado");
      return ok(publicHome(result, await membersForHome(context, result.id).then((rows) => rows.map((row) => row.user_id))));
    }
  },
  {
    method: "GET", path: "/home/inventory", auth: true,
    handler: async (context) => {
      const home = await requireHome(context);
      const products = await context.db.select<ProductRow>("home_products", {
        select: "id,home_id,name,category,unit,stock,target_stock,min_stock,note,created_at,updated_at",
        home_id: eq(home.id), order: "name.asc"
      });
      return ok(products.map(publicProduct));
    }
  },
  {
    method: "POST", path: "/home/inventory", auth: true,
    handler: async (context) => {
      const home = await requireHome(context);
      const fields = productInput(context.body, false);
      const timestamp = now();
      const inserted = await context.db.insert<ProductRow>("home_products", {
        id: newId(), home_id: home.id, ...fields, created_at: timestamp, updated_at: timestamp
      });
      if (!inserted[0]) throw new ApiError(500, "No se pudo guardar el producto");
      return ok(publicProduct(inserted[0]), 201);
    }
  },
  {
    method: "PATCH", path: "/home/inventory/:id", auth: true,
    handler: async (context) => {
      const home = await requireHome(context);
      const productId = text(context.params.id);
      const patch = productInput(context.body, true);
      if (!Object.keys(patch).length) throw new ApiError(400, "No hay cambios válidos");
      const rows = await context.db.update<ProductRow>("home_products", {
        id: eq(productId), home_id: eq(home.id)
      }, { ...patch, updated_at: now() });
      if (!rows[0]) throw new ApiError(404, "Producto no encontrado");
      return ok(publicProduct(rows[0]));
    }
  },
  {
    method: "DELETE", path: "/home/inventory/:id", auth: true,
    handler: async (context) => {
      const home = await requireHome(context);
      await context.db.delete("home_products", {
        id: eq(text(context.params.id)), home_id: eq(home.id)
      });
      return json({ ok: true, message: "Producto eliminado" });
    }
  },
  {
    method: "GET", path: "/home/shopping-list", auth: true,
    handler: async (context) => {
      const home = await requireHome(context);
      const list = await context.db.select<ShoppingRow>("home_shopping_items", {
        select: "id,home_id,product_name,quantity,unit,status,added_by,bought_by,bought_at,created_at,updated_at",
        home_id: eq(home.id), status: eq("pending"), order: "created_at.desc"
      });
      const populated = await Promise.all(list.map(async (item) => ({
        item,
        user: item.added_by ? await findUser(context, item.added_by) : null
      })));
      return ok(populated.map(({ item, user }) => publicShoppingItem(item, publicUser(user))));
    }
  },
  {
    method: "POST", path: "/home/shopping-list", auth: true,
    handler: async (context) => {
      const home = await requireHome(context);
      const productName = text(context.body.productName);
      if (!productName) throw new ApiError(400, "Nombre de producto obligatorio");
      const quantity = numberValue(context.body.quantity, 1);
      if (!Number.isFinite(quantity) || quantity < 0.1) throw new ApiError(400, "Cantidad inválida");
      const unit = text(context.body.unit) || "ud";
      const pending = await context.db.select<ShoppingRow>("home_shopping_items", {
        select: "id,home_id,product_name,quantity,unit,status,added_by,bought_by,bought_at,created_at,updated_at",
        home_id: eq(home.id), status: eq("pending")
      });
      const existing = pending.find((item) => item.product_name.toLocaleLowerCase() === productName.toLocaleLowerCase());
      if (existing) {
        const updated = await context.db.update<ShoppingRow>("home_shopping_items", {
          id: eq(existing.id), home_id: eq(home.id), status: eq("pending")
        }, {
          quantity: Number(existing.quantity) + quantity,
          unit,
          updated_at: now()
        });
        if (!updated[0]) throw new ApiError(409, "No se pudo actualizar la cantidad");
        return json({ ok: true, data: publicShoppingItem(updated[0]), message: "Cantidad actualizada" });
      }
      const timestamp = now();
      const inserted = await context.db.insert<ShoppingRow>("home_shopping_items", {
        id: newId(), home_id: home.id, product_name: productName, quantity, unit,
        status: "pending", added_by: context.user!._id, bought_by: null, bought_at: null,
        created_at: timestamp, updated_at: timestamp
      });
      if (!inserted[0]) throw new ApiError(500, "No se pudo añadir el producto a la lista");
      return ok(publicShoppingItem(inserted[0]), 201);
    }
  },
  {
    method: "POST", path: "/home/shopping-list/:id/buy", auth: true,
    handler: async (context) => {
      const home = await requireHome(context);
      const itemId = text(context.params.id);
      const rows = await context.db.select<ShoppingRow>("home_shopping_items", {
        select: "id,home_id,product_name,quantity,unit,status,added_by,bought_by,bought_at,created_at,updated_at",
        id: eq(itemId), home_id: eq(home.id), limit: "1"
      });
      const item = rows[0];
      if (!item) throw new ApiError(404, "Item no encontrado");
      if (item.status !== "pending") throw new ApiError(400, "El producto ya está marcado como comprado");
      let quantity = numberValue(context.body.quantity, Number(item.quantity));
      if (quantity === 0) quantity = Number(item.quantity);
      const pricePerUnit = numberValue(context.body.pricePerUnit, 0);
      if (!Number.isFinite(quantity) || quantity < 0.1 || !Number.isFinite(pricePerUnit) || pricePerUnit < 0) {
        throw new ApiError(400, "Cantidad o precio inválido");
      }
      const totalPrice = Math.round(quantity * pricePerUnit * 100) / 100;
      const timestamp = now();
      const bought = await context.db.update<ShoppingRow>("home_shopping_items", {
        id: eq(item.id), home_id: eq(home.id), status: eq("pending")
      }, {
        status: "bought", bought_by: context.user!._id, bought_at: timestamp,
        quantity, updated_at: timestamp
      });
      if (!bought[0]) throw new ApiError(409, "El producto ya no está pendiente");

      try {
        const inserted = await context.db.insert<PurchaseRow>("home_purchases", {
          id: newId(), home_id: home.id, product_name: item.product_name, quantity,
          unit: item.unit, price: totalPrice, buyer: context.user!._id,
          purchase_date: timestamp, created_at: timestamp, updated_at: timestamp
        });
        if (!inserted[0]) throw new ApiError(500, "No se pudo registrar la compra");
      } catch (error) {
        try {
          await context.db.update("home_shopping_items", { id: eq(item.id), home_id: eq(home.id) }, {
            status: "pending", bought_by: item.bought_by, bought_at: item.bought_at,
            quantity: item.quantity, updated_at: now()
          });
        } catch { /* Best-effort rollback if history insertion fails. */ }
        throw error;
      }

      if (context.body.updateInventory === true) {
        const products = await context.db.select<ProductRow>("home_products", {
          select: "id,home_id,name,category,unit,stock,target_stock,min_stock,note,created_at,updated_at",
          home_id: eq(home.id)
        });
        const product = products.find((candidate) => candidate.name.toLocaleLowerCase() === item.product_name.toLocaleLowerCase());
        if (product) {
          await context.db.update("home_products", { id: eq(product.id), home_id: eq(home.id) }, {
            stock: Number(product.stock) + quantity, updated_at: now()
          });
        }
      }
      return ok(publicShoppingItem(bought[0]));
    }
  },
  {
    method: "DELETE", path: "/home/shopping-list/:id", auth: true,
    handler: async (context) => {
      const home = await requireHome(context);
      await context.db.delete("home_shopping_items", {
        id: eq(text(context.params.id)), home_id: eq(home.id)
      });
      return json({ ok: true, message: "Item eliminado" });
    }
  },
  {
    method: "GET", path: "/home/history", auth: true,
    handler: async (context) => {
      const home = await requireHome(context);
      const history = await context.db.select<PurchaseRow>("home_purchases", {
        select: "id,home_id,product_name,quantity,unit,price,buyer,purchase_date,created_at,updated_at",
        home_id: eq(home.id), order: "purchase_date.desc", limit: "50"
      });
      const populated = await Promise.all(history.map(async (purchase) => ({
        purchase,
        user: purchase.buyer ? await findUser(context, purchase.buyer) : null
      })));
      return ok(populated.map(({ purchase, user }) => publicPurchase(purchase, publicUser(user))));
    }
  }
];

export const homeRoutes: Route[] = routes;
