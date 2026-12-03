import { createElement, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  Banknote,
  BriefcaseBusiness,
  ChevronDown,
  ChevronRight,
  FileText,
  HandCoins,
  Home,
  Settings,
  Target,
  TrendingDown
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { Skeleton } from "../components/ui/Skeleton";
import { useCurrency } from "../context/CurrencyContext";

const secondaryItems = [
  { title: "Banco manual", description: "Saldo y movimientos", icon: Banknote, link: "/bank", color: "blue" },
  { title: "Ingresos", description: "Registro de ingresos", icon: ArrowUpRight, link: "/incomes", color: "green" },
  { title: "Objetivos", description: "Metas personales", icon: Target, link: "/goals", color: "teal" },
  { title: "Reportes", description: "Resumen y estadísticas", icon: FileText, link: "/reports", color: "slate" },
  { title: "Ajustes", description: "Perfil y configuración", icon: Settings, link: "/profile", color: "slate" },
];

function DashboardTile({ title, description, icon, link, color, badge }) {
  return (
    <Link className={`dashboard-tile ${color}`} to={link}>
      <span className="dashboard-tile-heading">
        <span className="dashboard-tile-title">{icon && createElement(icon, { size: 22, strokeWidth: 2.5 })}<strong>{title}</strong></span>
        <ChevronRight size={17} strokeWidth={2.7} />
      </span>
      <span className="dashboard-tile-description">{description}</span>
      {badge > 0 && <span className="dashboard-tile-badge">{badge}</span>}
      <span className="dashboard-card-glow" aria-hidden="true" />
    </Link>
  );
}

export default function Dashboard() {
  const { formatCurrency } = useCurrency();
  const [user, setUser] = useState(null);
  const [homeBadge, setHomeBadge] = useState(0);
  const [openMore, setOpenMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [accountTotals, setAccountTotals] = useState({ credits: null, debts: null });

  useEffect(() => {
    let active = true;

    const loadDashboard = async () => {
      try {
        const storedUser = localStorage.getItem("user");
        if (storedUser) {
          if (active) setUser(JSON.parse(storedUser));
        } else {
          const response = await apiFetch("/auth/me");
          if (active && response.data) {
            setUser(response.data);
            localStorage.setItem("user", JSON.stringify(response.data));
          }
        }

        const [homeResult, creditsResult, debtsResult] = await Promise.allSettled([
          apiFetch("/home"),
          apiFetch("/credits"),
          apiFetch("/debts")
        ]);

        if (!active) return;
        const home = homeResult.status === "fulfilled" ? homeResult.value.data?.home : null;
        const credits = creditsResult.status === "fulfilled" ? creditsResult.value.data?.summary?.totalPending : null;
        const debts = debtsResult.status === "fulfilled" ? debtsResult.value.data?.summary?.totalPending : null;

        if (Array.isArray(home?.shoppingList)) {
          setHomeBadge(home.shoppingList.filter((item) => !item.isBought).length);
        }
        setAccountTotals({ credits, debts });
      } catch (error) {
        console.error("Error loading dashboard:", error);
      } finally {
        if (active) setLoading(false);
      }
    };

    loadDashboard();
    return () => { active = false; };
  }, []);

  const month = new Date().toLocaleString("es-ES", { month: "long" });

  return (
    <div className="animate-fade-in dashboard-home">
      <div className="dashboard-home-header">
        <div>
          <h1 className="dashboard-home-title">Hola, {user?.name?.split(" ")[0] || "Prudencio"} 👋</h1>
          <p>Ten tus cuentas personales al día.</p>
        </div>
        <div className="dashboard-month-pill"><span>{month}</span><ChevronDown size={14} /></div>
      </div>

      <section className="dashboard-account-card" aria-labelledby="dashboard-account-heading">
        <div className="dashboard-account-heading">
          <span><HandCoins size={23} strokeWidth={2.4} /><strong id="dashboard-account-heading">Cuentas con personas</strong></span>
          <span className="dashboard-account-note">Préstamos y devoluciones personales</span>
        </div>
        <div className="dashboard-account-links">
          <Link to="/credits"><span>Me deben</span><strong>{loading || accountTotals.credits === null ? "Abrir cuentas" : formatCurrency(accountTotals.credits)}</strong><ChevronRight size={17} /></Link>
          <Link to="/debts"><span>Debo</span><strong>{loading || accountTotals.debts === null ? "Ver deudas" : formatCurrency(accountTotals.debts)}</strong><ChevronRight size={17} /></Link>
        </div>
      </section>

      <div className="dashboard-menu-grid dashboard-core-grid">
        {loading ? (
          [0, 1, 2].map((item) => <Skeleton key={item} height="106px" borderRadius="16px" />)
        ) : (
          <>
            <DashboardTile title="H & C" description="Horas y cobros" icon={BriefcaseBusiness} link="/deliveries" color="green" />
            <DashboardTile title="Gastos" description="Controla tus gastos" icon={TrendingDown} link="/expenses" color="red" />
            <DashboardTile title="Hogar" description="Lista y gastos compartidos" icon={Home} link="/home" color="orange" badge={homeBadge} />
          </>
        )}
      </div>

      <section className="dashboard-more-section">
        <button className="dashboard-more-toggle" aria-expanded={openMore} onClick={() => setOpenMore((open) => !open)}>
          <span>Más apartados</span><ChevronDown size={17} className={openMore ? "is-open" : ""} />
        </button>
        {openMore && <div className="dashboard-menu-grid dashboard-secondary-grid">
          {secondaryItems.map((item) => <DashboardTile key={item.link} {...item} />)}
        </div>}
      </section>
    </div>
  );
}
