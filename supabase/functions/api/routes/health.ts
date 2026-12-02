import { ApiError, ok, type Route } from "../shared.ts";

export const healthRoutes: Route[] = [
  {
    method: "GET",
    path: "/health",
    handler: async ({ db }) => {
      try {
        await db.select("users", { select: "id", limit: "1" });
        return ok({ status: "ok" });
      } catch {
        throw new ApiError(503, "Servicio no disponible");
      }
    }
  }
];
