import { useEffect, useMemo, useState } from "react";
import {
  CircleHelp,
  Clapperboard,
  HeartPulse,
  House,
  Pencil,
  Search,
  ShoppingCart,
  Trash2,
  Truck,
  Zap,
} from "lucide-react";
import { apiFetch } from "../../lib/api";
import { getToken } from "../../lib/auth";
import { useCurrency } from "../../context/CurrencyContext";
import { Modal } from "../../components/ui/Modal";
import { Button } from "../../components/ui/Button";

const categories = [
  { id: "food", label: "Alimentación", color: "coral", icon: ShoppingCart },
  { id: "transport", label: "Transporte", color: "blue", icon: Truck },
  { id: "leisure", label: "Ocio", color: "violet", icon: Clapperboard },
  { id: "home", label: "Hogar", color: "amber", icon: House },
  { id: "health", label: "Salud", color: "pink", icon: HeartPulse },
  { id: "utilities", label: "Recibos", color: "amber", icon: Zap },
  { id: "general", label: "Otros", color: "mint", icon: CircleHelp },
];

const categoryById = new Map(categories.map((category) => [category.id, category]));

const localDateValue = () => {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
};

const emptyForm = (preset = {}) => ({
  date: localDateValue(),
  amount: "",
  category: "general",
  concept: "",
  paymentMethod: "cash",
  type: "daily",
  ...preset,
});

const categoryInfo = (id) => categoryById.get(id) || {
  id,
  label: id ? `${id.charAt(0).toUpperCase()}${id.slice(1)}` : "Otros",
  color: "mint",
  icon: CircleHelp,
};

const paymentLabels = {
  cash: "Efectivo",
  card: "Tarjeta",
  transfer: "Transferencia",
  other: "Otro",
};

export default function DailyExpenses({
  items,
  categoryTotals,
  isLoading,
  createOpen,
  createPreset,
  isActive,
  onCloseCreate,
  onUpdate,
}) {
  const { formatCurrency } = useCurrency();
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [formData, setFormData] = useState(() => emptyForm());
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (!createOpen) return;
    setEditingId(null);
    setErrorMessage("");
    setFormData(emptyForm(createPreset || {}));
  }, [createOpen, createPreset]);

  const filteredItems = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("es");
    return items.filter((item) => {
      const matchesCategory = categoryFilter === "all" || (item.category || "general") === categoryFilter;
      const matchesSearch = !query || `${item.concept || ""} ${categoryInfo(item.category).label}`.toLocaleLowerCase("es").includes(query);
      return matchesCategory && matchesSearch;
    });
  }, [items, search, categoryFilter]);

  const openEdit = (item) => {
    setEditingId(item._id);
    setFormData({
      date: localDateValueFrom(item.date),
      amount: String(item.amount ?? ""),
      category: item.category || "general",
      concept: item.concept || "",
      paymentMethod: item.paymentMethod || "cash",
      type: item.type || "daily",
    });
    setErrorMessage("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const amount = Number(String(formData.amount).replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      setErrorMessage("Introduce un importe mayor que cero.");
      return;
    }

    setSaving(true);
    setErrorMessage("");
    try {
      await apiFetch(editingId ? `/expenses/${editingId}` : "/expenses", {
        method: editingId ? "PATCH" : "POST",
        token: getToken(),
        body: { ...formData, amount },
      });
      setEditingId(null);
      onCloseCreate();
      await onUpdate();
    } catch (error) {
      setErrorMessage(error.message || "No se pudo guardar el gasto.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item) => {
    const concept = item.concept || "este gasto";
    if (!window.confirm(`¿Eliminar ${concept}? También se actualizará el movimiento asociado en Banco.`)) return;
    setDeletingId(item._id);
    try {
      await apiFetch(`/expenses/${item._id}`, { method: "DELETE", token: getToken() });
      await onUpdate();
    } catch (error) {
      setErrorMessage(error.message || "No se pudo eliminar el gasto.");
    } finally {
      setDeletingId(null);
    }
  };

  const maximumCategoryTotal = Math.max(...categoryTotals.map((item) => item.amount), 1);

  return (
    <div className="expenses-content-grid" hidden={!isActive}>
      <section className="expenses-movement-section">
        <div className="expenses-section-heading">
          <div>
            <h2>Movimientos recientes</h2>
            <p>{filteredItems.length} {filteredItems.length === 1 ? "movimiento" : "movimientos"} este mes</p>
          </div>
          <div className="expenses-search-field">
            <Search size={16} aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar movimiento"
              aria-label="Buscar movimientos por concepto o categoría"
            />
          </div>
        </div>

        <div className="expenses-filter-row">
          <label htmlFor="expense-category-filter">Categoría</label>
          <select id="expense-category-filter" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
            <option value="all">Todas</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
          </select>
        </div>

        {errorMessage && !createOpen && <p className="expenses-inline-error" role="alert">{errorMessage}</p>}

        {isLoading ? (
          <div className="expenses-empty-state">Cargando movimientos…</div>
        ) : filteredItems.length === 0 ? (
          <div className="expenses-empty-state">
            <ReceiptEmpty />
            <strong>{items.length ? "No hay resultados con estos filtros" : "Todavía no hay gastos este mes"}</strong>
            <span>{items.length ? "Prueba otra búsqueda o categoría." : "Anota un gasto para empezar a ver tus movimientos aquí."}</span>
          </div>
        ) : (
          <div className="expenses-movement-list">
            {filteredItems.map((item) => {
              const category = categoryInfo(item.category);
              const Icon = category.icon;
              return (
                <article className="expenses-movement-row" key={item._id}>
                  <span className={`expenses-category-icon ${category.color}`}><Icon size={18} /></span>
                  <div className="expenses-movement-main">
                    <strong>{item.concept || "Gasto"}</strong>
                    <span>{category.label} <i aria-hidden="true">·</i> {paymentLabels[item.paymentMethod] || "Otro"}</span>
                  </div>
                  <time dateTime={new Date(item.date).toISOString()}>{formatShortDate(item.date)}</time>
                  <strong className="expenses-movement-amount">−{formatCurrency(item.amount)}</strong>
                  <div className="expenses-row-actions">
                    <button type="button" title="Editar gasto" aria-label={`Editar ${item.concept || "gasto"}`} onClick={() => openEdit(item)}><Pencil size={15} /></button>
                    <button type="button" title="Eliminar gasto" aria-label={`Eliminar ${item.concept || "gasto"}`} disabled={deletingId === item._id} onClick={() => handleDelete(item)}><Trash2 size={15} /></button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <aside className="expenses-category-section">
        <div className="expenses-section-heading compact">
          <div>
            <h2>Por categoría</h2>
            <p>Gastos previstos y registrados</p>
          </div>
        </div>
        {categoryTotals.length === 0 ? (
          <p className="expenses-category-empty">Las categorías aparecerán al registrar gastos.</p>
        ) : (
          <div className="expenses-category-list">
            {categoryTotals.slice(0, 6).map(({ category: id, amount }) => {
              const category = categoryInfo(id);
              return (
                <div className="expenses-category-item" key={id}>
                  <div className="expenses-category-label">
                    <span className={`expenses-category-dot ${category.color}`} />
                    <span>{category.label}</span>
                    <strong>{formatCurrency(amount)}</strong>
                  </div>
                  <div className="expenses-category-track"><span className={category.color} style={{ width: `${Math.max(4, (amount / maximumCategoryTotal) * 100)}%` }} /></div>
                </div>
              );
            })}
          </div>
        )}
      </aside>

      <Modal isOpen={createOpen || Boolean(editingId)} onClose={() => { setEditingId(null); onCloseCreate(); }} title={editingId ? "Editar gasto" : "Anotar gasto"}>
        <form className="expenses-form" onSubmit={handleSubmit}>
          <label className="expenses-field expenses-amount-field">
            <span>Importe</span>
            <div className="expenses-amount-input"><span>{formatCurrency(0).replace(/[\d\s.,]/g, "").trim() || "€"}</span><input autoFocus type="number" min="0.01" step="0.01" inputMode="decimal" value={formData.amount} onChange={(event) => setFormData({ ...formData, amount: event.target.value })} placeholder="0,00" required /></div>
          </label>

          <label className="expenses-field">
            <span>Concepto</span>
            <input value={formData.concept} onChange={(event) => setFormData({ ...formData, concept: event.target.value })} placeholder="Ej. Compra semanal" required />
          </label>

          <fieldset className="expenses-category-picker">
            <legend>Categoría</legend>
            <div>
              {categories.map((category) => {
                const Icon = category.icon;
                return (
                  <button
                    type="button"
                    key={category.id}
                    className={`${category.color} ${formData.category === category.id ? "selected" : ""}`}
                    aria-pressed={formData.category === category.id}
                    onClick={() => setFormData({ ...formData, category: category.id })}
                  >
                    <Icon size={16} /> {category.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="expenses-form-row">
            <label className="expenses-field"><span>Fecha</span><input type="date" value={formData.date} onChange={(event) => setFormData({ ...formData, date: event.target.value })} required /></label>
            <label className="expenses-field"><span>Forma de pago</span><select value={formData.paymentMethod} onChange={(event) => setFormData({ ...formData, paymentMethod: event.target.value })}><option value="cash">Efectivo</option><option value="card">Tarjeta</option><option value="transfer">Transferencia</option><option value="other">Otro</option></select></label>
          </div>

          {errorMessage && <p className="expenses-inline-error" role="alert">{errorMessage}</p>}
          <div className="expenses-form-actions">
            <Button type="button" variant="ghost" disabled={saving} onClick={() => { setEditingId(null); onCloseCreate(); }}>Cancelar</Button>
            <Button type="submit" disabled={saving}>{saving ? "Guardando…" : editingId ? "Guardar cambios" : "Guardar gasto"}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function localDateValueFrom(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}

function formatShortDate(value) {
  let date = new Date(value);
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const [year, month, day] = value.slice(0, 10).split("-").map(Number);
    date = new Date(year, month - 1, day);
  }
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Hoy";
  if (date.toDateString() === yesterday.toDateString()) return "Ayer";
  return date.toLocaleDateString("es-ES", { day: "numeric", month: "short" }).replace(".", "");
}

function ReceiptEmpty() {
  return <span className="expenses-empty-icon"><CircleHelp size={20} /></span>;
}
