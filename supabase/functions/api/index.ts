import { authRoutes } from "./routes/auth.ts";
import { administrationRoutes } from "./routes/administration.ts";
import { bankRoutes } from "./routes/bank.ts";
import { billingRoutes } from "./routes/billing.ts";
import { financialRoutes } from "./routes/financial.ts";
import { healthRoutes } from "./routes/health.ts";
import { homeRoutes } from "./routes/home.ts";
import { lendingRoutes } from "./routes/lending.ts";
import { handleApi } from "./router.ts";

const routes = [
  ...healthRoutes,
  ...authRoutes,
  ...administrationRoutes,
  ...bankRoutes,
  ...billingRoutes,
  ...financialRoutes,
  ...homeRoutes,
  ...lendingRoutes
];

Deno.serve((request) => handleApi(request, routes));
