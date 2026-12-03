import { createElement, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Ellipsis,
  House,
  ReceiptText,
  ShoppingBasket,
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { getToken } from "../lib/auth";
import { useCurrency } from "../context/CurrencyContext";
import { Modal } from "../components/ui/Modal";
import { Button } from "../components/ui/Button";
import MonthlyExpenses from "./expenses/MonthlyExpenses";
import DailyExpenses from "./expenses/DailyExpenses";
import "./expenses/expenses.css";

const monthName = (month, year) => new Date(year, month - 1).toLocaleString("es-ES", { month: "long", year: "numeric" });
const calendarDate = (value) => {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const [dateYear, dateMonth, dateDay] = value.slice(0, 10).split("-").map(Number);
    return new Date(dateYear, dateMonth - 1, dateDay);
  }
  return new Date(value);
};

export default function Expenses() {
  const navigate = useNavigate();
  const { formatCurrency } = useCurrency();
  const [activeTab, setActiveTab] = useState("movements");
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [year, setYear] = useState(new Date().getFullYear());
  const [yearDraft, setYearDraft] = useState(new Date().getFullYear());
  const [filterOpen, setFilterOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createPreset, setCreatePreset] = useState(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetConfirmation, setResetConfirmation] = useState("");
  const [resetStatus, setResetStatus] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [dailyItems, setDailyItems] = useState([]);
  const [monthlyItems, setMonthlyItems] = useState([]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [monthlyResponse, dailyResponse] = await Promise.all([
        apiFetch(`/monthly-expenses/status?month=${month}&year=${year}`, { token: getToken() }),
        apiFetch("/expenses", { token: getToken() }),
      ]);
      setMonthlyItems(monthlyResponse.data || []);
      setDailyItems(dailyResponse.data || []);
    } catch (error) {
      console.error("No se pudieron cargar los gastos:", error);
    } finally {
      setLoading(false);
    }
  }, [month, year]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const monthDailyItems = useMemo(() => dailyItems.filter((item) => {
    const date = calendarDate(item.date);
    return date.getMonth() + 1 === month && date.getFullYear() === year && (item.type || "daily") === "daily";
  }), [dailyItems, month, year]);

  const totals = useMemo(() => {
    const recurringPaid = monthlyItems.reduce((sum, item) => sum + (item.status === "confirmed" ? Number(item.amount || 0) : 0), 0);
    const recurringPending = monthlyItems.reduce((sum, item) => sum + (item.status === "confirmed" ? 0 : Number(item.amount || 0)), 0);
    const dailyTotal = monthDailyItems.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const spent = recurringPaid + dailyTotal;
    return {
      spent,
      pending: recurringPending,
      total: spent + recurringPending,
    };
  }, [monthDailyItems, monthlyItems]);

  const categoryTotals = useMemo(() => {
    const sums = new Map();
    [...monthDailyItems, ...monthlyItems].forEach((item) => {
      const category = item.category || "general";
      sums.set(category, (sums.get(category) || 0) + Number(item.amount || 0));
    });
    return [...sums.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
  }, [monthDailyItems, monthlyItems]);

  const changeMonth = (delta) => {
    const next = new Date(year, month - 1 + delta, 1);
    setMonth(next.getMonth() + 1);
    setYear(next.getFullYear());
  };

  const openCreate = (preset = null) => {
    setCreatePreset(preset);
    setCreateOpen(true);
  };

  const openResetModal = () => {
    setResetConfirmation("");
    setResetStatus("");
    setResetOpen(true);
  };

  const handleResetExpenses = async () => {
    if (resetConfirmation !== "RESET") return;
    setResetLoading(true);
    setResetStatus("");
    try {
      const response = await apiFetch("/expenses/reset", {
        method: "POST",
        token: getToken(),
        body: { confirm: "RESET" },
      });
      const data = response.data || {};
      setResetStatus(`Historial eliminado. Gastos: ${data.deletedDailyExpenses || 0}; plantillas: ${data.deletedMonthlyTemplates || 0}; pagos: ${data.deletedMonthlyInstances || 0}; movimientos: ${data.deletedBankMovements || 0}.`);
      setResetConfirmation("");
      setResetVersion((value) => value + 1);
      await fetchData();
    } catch (error) {
      setResetStatus(error.message || "No se pudo resetear el historial de gastos.");
    } finally {
      setResetLoading(false);
    }
  };

  const tabs = [
    { id: "movements", label: "Movimientos", icon: ReceiptText },
    { id: "fixed", label: "Gastos fijos", icon: CircleDollarSign },
    { id: "home", label: "Hogar", icon: House },
  ];

  return (
    <div className="animate-fade-in expenses-page">
      <header className="expenses-heading">
        <div>
          <h1>Gastos</h1>
          <p>Controla en qué se va tu dinero</p>
        </div>
        <div className="expenses-heading-actions">
          <details className="expenses-more">
            <summary aria-label="Más opciones" title="Más opciones"><Ellipsis size={19} /></summary>
            <div className="expenses-more-menu">
              <button type="button" onClick={() => { setYearDraft(year); setFilterOpen(true); }}>
                <CalendarDays size={16} /> Cambiar año
              </button>
              <button type="button" onClick={openResetModal}>
                <AlertCircle size={16} /> Resetear historial
              </button>
            </div>
          </details>
        </div>
      </header>

      <div className="expenses-period-row">
        <div className="expenses-month-control" aria-label="Mes seleccionado">
          <button type="button" onClick={() => changeMonth(-1)} aria-label="Mes anterior"><ChevronLeft size={18} /></button>
          <span>{monthName(month, year)}</span>
          <button type="button" onClick={() => changeMonth(1)} aria-label="Mes siguiente"><ChevronRight size={18} /></button>
        </div>
        <Button className="expenses-add-button" onClick={() => openCreate()}>
          <span aria-hidden="true">+</span> Anotar gasto
        </Button>
      </div>

      <section className="expenses-summary" aria-label="Resumen del mes">
        <div className="expenses-summary-item expenses-summary-spent">
          <span>Gastado</span>
          <strong>{formatCurrency(totals.spent)}</strong>
        </div>
        <div className="expenses-summary-item expenses-summary-pending">
          <span>Pendiente</span>
          <strong>{formatCurrency(totals.pending)}</strong>
        </div>
        <div className="expenses-summary-item expenses-summary-total">
          <span>Total del mes</span>
          <strong>{formatCurrency(totals.total)}</strong>
        </div>
      </section>

      <nav className="expenses-tabs" aria-label="Secciones de gastos">
        {tabs.map(({ id, label, icon }) => (
          <button
            key={id}
            type="button"
            className={activeTab === id ? "active" : ""}
            onClick={() => setActiveTab(id)}
            aria-current={activeTab === id ? "page" : undefined}
          >
            {createElement(icon, { size: 16 })} {label}
          </button>
        ))}
      </nav>

      <DailyExpenses
        items={monthDailyItems}
        categoryTotals={categoryTotals}
        isLoading={loading}
        isActive={activeTab === "movements"}
        createOpen={createOpen}
        createPreset={createPreset}
        onCloseCreate={() => setCreateOpen(false)}
        onUpdate={fetchData}
      />

      {activeTab === "fixed" && (
        <MonthlyExpenses key={`monthly-${resetVersion}-${month}-${year}`} month={month} year={year} onUpdate={fetchData} />
      )}

      {activeTab === "home" && (
        <section className="expenses-home-panel">
          <div className="expenses-home-icon"><ShoppingBasket size={23} /></div>
          <div className="expenses-home-copy">
            <h2>Compras del hogar</h2>
            <p>Usa la lista compartida en Hogar y registra aquí el importe de la compra para mantener tus gastos al día.</p>
            <div className="expenses-home-actions">
              <Button onClick={() => navigate("/home")}>Abrir Hogar <ChevronRight size={16} /></Button>
              <Button variant="outline" onClick={() => openCreate({ category: "food", concept: "Compra del hogar" })}>Registrar una compra</Button>
            </div>
          </div>
        </section>
      )}

      <Modal isOpen={filterOpen} onClose={() => setFilterOpen(false)} title="Filtrar por año">
        <div className="expenses-year-modal">
          <label htmlFor="expenses-year">Año</label>
          <select id="expenses-year" value={yearDraft} onChange={(event) => setYearDraft(Number(event.target.value))}>
            {Array.from({ length: 11 }, (_, index) => new Date().getFullYear() - 5 + index).map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
          <div>
            <Button variant="ghost" onClick={() => setFilterOpen(false)}>Cancelar</Button>
            <Button onClick={() => { setYear(yearDraft); setFilterOpen(false); }}>Aplicar</Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={resetOpen}
        onClose={() => { if (!resetLoading) setResetOpen(false); }}
        title="Resetear gastos"
      >
        <div className="expenses-reset-content">
          <div className="expenses-reset-warning">
            <strong><AlertCircle size={17} /> Eliminación completa</strong>
            <p>Se borrarán todos los gastos variables, plantillas mensuales, pagos confirmados y movimientos del Banco asociados a gastos.</p>
          </div>
          <label htmlFor="expenses-reset-confirm">Escribe RESET para confirmar</label>
          <input
            id="expenses-reset-confirm"
            value={resetConfirmation}
            onChange={(event) => setResetConfirmation(event.target.value)}
            placeholder="RESET"
            autoComplete="off"
            disabled={resetLoading}
          />
          {resetStatus && <p className="expenses-reset-status">{resetStatus}</p>}
          <div className="expenses-reset-actions">
            <Button variant="ghost" disabled={resetLoading} onClick={() => setResetOpen(false)}>Cancelar</Button>
            <Button variant="danger" isLoading={resetLoading} disabled={resetConfirmation !== "RESET" || resetLoading} onClick={handleResetExpenses}>Eliminar todo</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
