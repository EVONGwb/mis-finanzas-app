import { useState, useEffect, useMemo } from "react";
import { apiFetch } from "../lib/api";
import { Button } from "../components/ui/Button";
import { Modal } from "../components/ui/Modal";
import { Input } from "../components/ui/Input";
import { Skeleton } from "../components/ui/Skeleton";
import { useCurrency } from "../context/CurrencyContext";
import {
  ArrowUpDown,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Copy,
  Edit2,
  HandCoins,
  Plus,
  Search,
  Trash2,
  UserRound
} from "lucide-react";
import "./credits.css";

export default function Debts() {
  const { formatCurrency } = useCurrency();
  const [data, setData] = useState({ summary: { totalPending: 0, totalPaidGlobal: 0, globalProgress: 0 }, list: [] });
  const [loading, setLoading] = useState(true);
  
  // UI State
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState("pending"); // 'all', 'pending', 'paid', 'overdue'
  
  // Modals
  const [isDebtModalOpen, setIsDebtModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  
  // Forms & Selected Item
  const [selectedDebt, setSelectedDebt] = useState(null);
  const [debtForm, setDebtForm] = useState({
    id: null,
    name: "",
    creditor: "",
    totalAmount: "",
    startDate: new Date().toISOString().split("T")[0],
    dueDate: "",
    description: ""
  });
  
  const [paymentForm, setPaymentForm] = useState({
    amount: "",
    date: new Date().toISOString().split("T")[0],
    note: ""
  });

  useEffect(() => {
    fetchDebts();
  }, []);

  const fetchDebts = async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/debts");
      if (res && res.data) {
        setData(res.data);
      } else {
        setData({ summary: { totalPending: 0, totalPaidGlobal: 0, globalProgress: 0 }, list: [] });
      }
    } catch (error) {
      console.error("Error loading debts:", error);
      setData({ summary: { totalPending: 0, totalPaidGlobal: 0, globalProgress: 0 }, list: [] });
    } finally {
      setLoading(false);
    }
  };


  const handleSaveDebt = async (e) => {
    e.preventDefault();
    try {
      const isEdit = !!debtForm.id;
      const url = isEdit ? `/debts/${debtForm.id}` : "/debts";
      const method = isEdit ? "PATCH" : "POST";

      await apiFetch(url, {
        method,
        body: debtForm
      });

      setIsDebtModalOpen(false);
      resetDebtForm();
      fetchDebts();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleAddPayment = async (e) => {
    e.preventDefault();
    if (!selectedDebt) return;
    try {
      await apiFetch(`/debts/${selectedDebt._id}/payments`, {
        method: "POST",
        body: paymentForm
      });

      setIsPaymentModalOpen(false);
      setPaymentForm({ amount: "", date: new Date().toISOString().split("T")[0], note: "" });
      fetchDebts();
      if (isDetailModalOpen) {
        setIsDetailModalOpen(false); // Close detail to refresh list
      }
    } catch (error) {
      alert(error.message);
    }
  };

  const handleDeleteDebt = async (id) => {
    if (!window.confirm("¿Estás seguro de eliminar esta deuda?")) return;
    try {
      await apiFetch(`/debts/${id}`, { method: "DELETE" });
      setIsDetailModalOpen(false);
      fetchDebts();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleDeletePayment = async (paymentId) => {
    if (!window.confirm("¿Eliminar este pago?")) return;
    try {
      await apiFetch(`/debts/${selectedDebt._id}/payments/${paymentId}`, {
        method: "DELETE"
      });
      fetchDebts();
      // Refresh detail modal
      const updated = data.list.find(d => d._id === selectedDebt._id);
      if (updated) {
        setSelectedDebt(updated);
      }
    } catch (error) {
      alert(error.message);
    }
  };

  const resetDebtForm = () => {
    setDebtForm({
      id: null,
      name: "",
      creditor: "",
      totalAmount: "",
      startDate: new Date().toISOString().split("T")[0],
      dueDate: "",
      description: ""
    });
  };

  const openEditModal = (debt) => {
    setDebtForm({
      id: debt._id,
      name: debt.name,
      creditor: debt.creditor || "",
      totalAmount: debt.totalAmount,
      startDate: debt.startDate ? debt.startDate.split("T")[0] : "",
      dueDate: debt.dueDate ? debt.dueDate.split("T")[0] : "",
      description: debt.description || ""
    });
    setIsDebtModalOpen(true);
  };

  const openPaymentModal = (debt, e) => {
    e?.stopPropagation();
    setSelectedDebt(debt);
    setPaymentForm({ amount: "", date: new Date().toISOString().split("T")[0], note: "" });
    setIsPaymentModalOpen(true);
  };

  const openDetailModal = (debt) => {
    setSelectedDebt(debt);
    setIsDetailModalOpen(true);
  };

  // Filter Logic
  const filteredDebts = useMemo(() => {
    if (!data?.list) return [];
    return data.list.filter(debt => {
      const query = searchQuery.trim().toLowerCase();
      const matchesSearch = !query || [debt.name, debt.creditor, debt.trackingCode]
        .some((value) => String(value || "").toLowerCase().includes(query));
      
      if (!matchesSearch) return false;

      const today = new Date();
      const dueDate = debt.dueDate ? new Date(debt.dueDate) : null;
      const isOverdue = dueDate && dueDate < today && debt.remaining > 0;

      if (activeTab === 'all') return true;
      if (activeTab === 'pending') return debt.remaining > 0;
      if (activeTab === 'paid') return debt.remaining <= 0;
      if (activeTab === 'overdue') return isOverdue;
      
      return true;
    }).sort((a, b) => Number(b.remaining || 0) - Number(a.remaining || 0));
  }, [data, searchQuery, activeTab]);

  // UI Helpers
  const getProgressColor = (progress) => {
    if (progress >= 100) return "var(--credits-violet)";
    if (progress > 50) return "var(--credits-cyan)";
    return "var(--credits-blue)";
  };

  const debts = data?.list || [];
  const pendingCount = debts.filter((debt) => Number(debt.remaining) > 0).length;
  const paidCount = debts.length - pendingCount;
  const overdueCount = debts.filter((debt) => debt.remaining > 0 && debt.dueDate && new Date(debt.dueDate) < new Date()).length;
  const filterOptions = [
    { id: "pending", label: "Pendientes", count: pendingCount },
    { id: "overdue", label: "Vencidas", count: overdueCount },
    { id: "paid", label: "Pagadas", count: paidCount },
    { id: "all", label: "Todas", count: debts.length }
  ];

  const getDebtStatus = (debt) => {
    if (Number(debt.remaining) <= 0) return { label: "Pagada", className: "paid" };
    if (debt.dueDate && new Date(debt.dueDate) < new Date()) return { label: "Vencida", className: "overdue" };
    return { label: "Pendiente", className: "pending" };
  };

  const getInitials = (name = "") => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?";

  const handleCopyTrackingCode = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      alert("Código copiado");
    } catch {
      alert("No se pudo copiar el código");
    }
  };

  return (
    <div className="animate-fade-in credits-page">
      <header className="credits-header">
        <div className="credits-header-copy">
          <div className="credits-eyebrow"><HandCoins size={16} /> Control de deudas</div>
          <h1>Debo</h1>
          <p>Ten al día lo que debes y registra cada pago.</p>
        </div>
        <button type="button" className="credits-add-button" onClick={() => { resetDebtForm(); setIsDebtModalOpen(true); }}>
          <Plus size={18} /> <span>Nueva deuda</span>
        </button>
      </header>

      <section className="credits-summary" aria-label="Resumen de deudas">
        {loading ? (
          <Skeleton height="148px" borderRadius="16px" />
        ) : (
          <>
            <div className="credits-summary-top">
              <div>
                <span className="credits-summary-label">Pendiente total</span>
                <strong className="credits-total-value">{formatCurrency(data?.summary?.totalPending || 0)}</strong>
              </div>
              <span className="credits-record-count">{debts.length} {debts.length === 1 ? "deuda" : "deudas"}</span>
            </div>
            <div className="credits-summary-stats">
              <div><span>En curso</span><strong>{pendingCount} {pendingCount === 1 ? "deuda" : "deudas"}</strong></div>
              <div><span>Pagado total</span><strong>{formatCurrency(data?.summary?.totalPaidGlobal || 0)}</strong></div>
            </div>
            <div className="credits-summary-progress">
              <div><span>Progreso global</span><strong>{Number(data?.summary?.globalProgress || 0).toFixed(0)}%</strong></div>
              <div className="credits-progress-track"><span style={{ width: `${Math.min(100, Math.max(0, Number(data?.summary?.globalProgress || 0)))}%` }} /></div>
            </div>
          </>
        )}
      </section>

      <section className="credits-list-panel" aria-labelledby="debts-list-title">
        <div className="credits-toolbar">
          <label className="credits-search">
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              placeholder="Buscar acreedor, concepto o código"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Buscar por acreedor, concepto o código"
            />
          </label>
          <div className="credits-filters" role="tablist" aria-label="Filtrar deudas">
            {filterOptions.map((option) => (
              <button
                key={option.id}
                type="button"
                role="tab"
                aria-selected={activeTab === option.id}
                className={activeTab === option.id ? "is-active" : ""}
                onClick={() => setActiveTab(option.id)}
              >
                {option.label}<span>{option.count}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="credits-list-heading">
          <h2 id="debts-list-title">Acreedores</h2>
          <span><ArrowUpDown size={14} /> Saldo pendiente</span>
        </div>

        <div className="credits-table-head" aria-hidden="true">
          <span>Acreedor / concepto</span><span>Pendiente</span><span>Progreso</span><span>Acciones</span>
        </div>

        <div className="credits-list">
          {loading ? (
            <><Skeleton height="84px" /><Skeleton height="84px" /><Skeleton height="84px" /></>
          ) : filteredDebts.length === 0 ? (
            <div className="credits-empty">
              <span className="credits-empty-icon"><UserRound size={22} /></span>
              <strong>{debts.length === 0 ? "Aún no tienes deudas registradas" : "No hay deudas con este filtro"}</strong>
              <p>{debts.length === 0 ? "Añade una deuda para llevar el control de lo que vas pagando." : "Prueba otro filtro o cambia la búsqueda."}</p>
              {debts.length === 0 && <button type="button" className="credits-empty-action" onClick={() => { resetDebtForm(); setIsDebtModalOpen(true); }}><Plus size={16} /> Añadir deuda</button>}
            </div>
          ) : (
            filteredDebts.map((debt, index) => {
              const status = getDebtStatus(debt);
              const progress = Math.min(100, Math.max(0, Number(debt.progress || 0)));
              const remaining = Math.max(0, Number(debt.remaining || 0));
              const paid = Math.max(0, Number(debt.totalPaid ?? (Number(debt.totalAmount || 0) - remaining)));
              const creditorName = debt.creditor || "Sin acreedor";
              const dueLabel = debt.dueDate
                ? `Vence ${new Date(debt.dueDate).toLocaleDateString("es-ES", { day: "2-digit", month: "short" })}`
                : "Sin fecha";

              return (
                <article className="credits-item" key={debt._id}>
                  <button type="button" className="credits-person-button" onClick={() => openDetailModal(debt)}>
                    <span className={`credits-avatar tone-${index % 4}`}>{getInitials(creditorName)}</span>
                    <span className="credits-person-copy">
                      <strong>{creditorName}</strong>
                      <small>{debt.name}</small>
                      {debt.trackingCode && <span className="credits-tracking-code">Código · {debt.trackingCode}</span>}
                    </span>
                  </button>

                  <div className="credits-balance">
                    <strong>{formatCurrency(remaining)}</strong>
                    <span>{remaining > 0 ? "pendiente" : "completada"}</span>
                  </div>

                  <div className="credits-progress-cell">
                    <div className="credits-progress-head">
                      <span>{progress.toFixed(0)}%</span>
                      <span className={`credits-status ${status.className}`}>
                        {status.className === "overdue" ? <CircleAlert size={12} /> : status.className === "paid" ? <CheckCircle2 size={12} /> : <i />}
                        {status.label}
                      </span>
                    </div>
                    <div className="credits-row-progress"><span className={`tone-${index % 4}`} style={{ width: `${progress}%` }} /></div>
                    <div className="credits-progress-meta"><span>{formatCurrency(paid)} pagado</span><span><CalendarDays size={12} />{dueLabel}</span></div>
                  </div>

                  <div className="credits-item-actions">
                    {debt.trackingCode && <button type="button" className="credits-icon-button" aria-label={`Copiar código ${debt.trackingCode}`} title="Copiar código" onClick={() => handleCopyTrackingCode(debt.trackingCode)}><Copy size={16} /></button>}
                    {remaining > 0 && <button type="button" className="credits-pay-button" onClick={() => openPaymentModal(debt)}><Plus size={15} /><span>Pagar</span></button>}
                    <button type="button" className="credits-icon-button details" aria-label={`Ver detalle de ${creditorName}`} title="Ver detalle" onClick={() => openDetailModal(debt)}><ChevronRight size={18} /></button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </section>

      {/* DETALLE MODAL (Full Screen-ish) */}
      {isDetailModalOpen && selectedDebt && (
        <Modal
          isOpen={isDetailModalOpen}
          onClose={() => setIsDetailModalOpen(false)}
          title="Detalle de la Deuda"
        >
          <div className="credits-dialog-content">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: "1.5rem" }}>
            <div>
              <h2 style={{ fontSize: "1.5rem", fontWeight: "bold", marginBottom: "0.25rem" }}>{selectedDebt.name}</h2>
              <p style={{ color: "var(--color-text-secondary)" }}>{selectedDebt.creditor}</p>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.5rem", marginBottom: "2rem", textAlign: "center" }}>
            <div style={{ padding: "1rem 0.5rem", backgroundColor: "var(--color-surface-hover)", borderRadius: "var(--radius-md)" }}>
              <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>Total</div>
              <div style={{ fontWeight: "bold" }}>{formatCurrency(selectedDebt.totalAmount)}</div>
            </div>
            <div style={{ padding: "1rem 0.5rem", backgroundColor: "var(--color-surface-hover)", borderRadius: "var(--radius-md)" }}>
              <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>Pagado</div>
              <div style={{ fontWeight: "bold", color: "var(--credits-cyan)" }}>{formatCurrency(selectedDebt.totalPaid)}</div>
            </div>
            <div style={{ padding: "1rem 0.5rem", backgroundColor: "var(--color-surface-hover)", borderRadius: "var(--radius-md)" }}>
              <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>Restante</div>
              <div style={{ fontWeight: "bold", color: "var(--color-danger)" }}>{formatCurrency(selectedDebt.remaining)}</div>
            </div>
          </div>

          {selectedDebt.trackingCode && (
            <div style={{ marginBottom: "1.5rem", padding: "1rem", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", backgroundColor: "var(--color-surface-hover)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
                <div>
                  <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)", marginBottom: "0.25rem" }}>Código de seguimiento</div>
                  <div style={{ fontWeight: 800 }}>{selectedDebt.trackingCode}</div>
                </div>
                <Button size="sm" variant="outline" onClick={() => handleCopyTrackingCode(selectedDebt.trackingCode)}>
                  Copiar
                </Button>
              </div>
            </div>
          )}

          <div style={{ marginBottom: "2rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.5rem" }}>
              <span style={{ fontWeight: 600 }}>Progreso del pago</span>
              <span style={{ fontWeight: 600 }}>{(selectedDebt.progress || 0).toFixed(1)}%</span>
            </div>
            <div style={{ height: "10px", backgroundColor: "var(--color-surface-hover)", borderRadius: "99px", overflow: "hidden" }}>
              <div style={{ width: `${selectedDebt.progress}%`, height: "100%", backgroundColor: getProgressColor(selectedDebt.progress) }}></div>
            </div>
            {selectedDebt.remaining <= 0 && (
              <div className="credits-dialog-complete">
                <CheckCircle2 size={18} /> ¡DEUDA PAGADA!
              </div>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem", marginBottom: "2rem" }}>
            {selectedDebt.remaining > 0 && (
              <Button className="credits-dialog-primary" onClick={() => openPaymentModal(selectedDebt)} style={{ display: "flex", justifyContent: "center", gap: "0.5rem" }}>
                <Plus size={18} /> Añadir Pago
              </Button>
            )}
            <Button variant="outline" onClick={() => { setIsDetailModalOpen(false); openEditModal(selectedDebt); }} style={{ display: "flex", justifyContent: "center", gap: "0.5rem" }}>
              <Edit2 size={18} /> Editar
            </Button>
          </div>

          <div style={{ marginBottom: "2rem" }}>
            <Button variant="ghost" onClick={() => handleDeleteDebt(selectedDebt._id)} style={{ width: "100%", color: "var(--color-danger)", display: "flex", justifyContent: "center", gap: "0.5rem" }}>
              <Trash2 size={18} /> Eliminar Deuda
            </Button>
          </div>

          <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: "1.5rem" }}>
            <h3 style={{ fontSize: "1rem", fontWeight: 600, marginBottom: "1rem" }}>Historial</h3>
            {(!selectedDebt.payments || selectedDebt.payments.length === 0) ? (
              <div style={{ padding: "1rem", textAlign: "center", color: "var(--color-text-secondary)", fontStyle: "italic" }}>
                 Sin pagos registrados
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                {[...selectedDebt.payments].reverse().map((payment, idx) => (
                  <div key={payment._id || idx} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0.75rem", backgroundColor: "var(--color-surface-hover)", borderRadius: "var(--radius-md)" }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                      <span style={{ fontWeight: 600, color: "var(--credits-cyan)" }}>+{formatCurrency(payment.amount)}</span>
                      <span style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>
                        {new Date(payment.date).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" })}
                        {payment.note && ` — ${payment.note}`}
                      </span>
                    </div>
                    <button
                      onClick={() => handleDeletePayment(payment._id)}
                      style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-danger)", padding: "0.25rem", display: "flex", alignItems: "center" }}
                      title="Eliminar pago"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          </div>
        </Modal>
      )}

      {/* Modal: Crear/Editar Deuda (Original logic preserved) */}
      <Modal 
        isOpen={isDebtModalOpen} 
        onClose={() => setIsDebtModalOpen(false)} 
        title={debtForm.id ? "Editar Deuda" : "Nueva Deuda"}
      >
        <form className="credits-dialog-content" onSubmit={handleSaveDebt} style={{ display: "grid", gap: "1rem" }}>
          <Input 
            label="Nombre" required placeholder="Ej: Préstamo Coche"
            value={debtForm.name} onChange={(e) => setDebtForm({...debtForm, name: e.target.value})}
          />
          <Input 
            label="Acreedor" placeholder="Ej: Banco"
            value={debtForm.creditor} onChange={(e) => setDebtForm({...debtForm, creditor: e.target.value})}
          />
          <Input 
            label={`Total (${formatCurrency(0).replace(/\d/g, "").replace(/[,.]/g, "").trim()})`} 
            type="number" step="0.01" required 
            value={debtForm.totalAmount} onChange={(e) => setDebtForm({...debtForm, totalAmount: e.target.value})}
          />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
            <Input label="Inicio" type="date" value={debtForm.startDate} onChange={(e) => setDebtForm({...debtForm, startDate: e.target.value})} />
            <Input label="Vencimiento" type="date" value={debtForm.dueDate} onChange={(e) => setDebtForm({...debtForm, dueDate: e.target.value})} />
          </div>
          <Input label="Notas" value={debtForm.description} onChange={(e) => setDebtForm({...debtForm, description: e.target.value})} />
          <div style={{ display: "flex", gap: "1rem", marginTop: "1rem" }}>
            <Button type="button" variant="ghost" onClick={() => setIsDebtModalOpen(false)} style={{ flex: 1 }}>Cancelar</Button>
            <Button className="credits-dialog-primary" type="submit" style={{ flex: 1 }}>Guardar</Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Añadir Pago */}
      <Modal 
        isOpen={isPaymentModalOpen} 
        onClose={() => setIsPaymentModalOpen(false)} 
        title="Registrar Pago"
      >
        <div className="credits-dialog-content">
        <div className="credits-payment-summary">
          <p style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>{selectedDebt?.name}</p>
          <div style={{ fontSize: "1.5rem", fontWeight: "bold", color: "var(--color-text)" }}>
             {selectedDebt && formatCurrency(selectedDebt.remaining)} <span style={{ fontSize: "0.8rem", fontWeight: "normal" }}>pendientes</span>
          </div>
        </div>

        <form onSubmit={handleAddPayment} style={{ display: "grid", gap: "1rem" }}>
          <Input 
            label={`Importe (${formatCurrency(0).replace(/\d/g, "").replace(/[,.]/g, "").trim()})`} 
            type="number" step="0.01" required max={selectedDebt?.remaining}
            value={paymentForm.amount} onChange={(e) => setPaymentForm({...paymentForm, amount: e.target.value})}
          />
          <Input label="Fecha" type="date" required value={paymentForm.date} onChange={(e) => setPaymentForm({...paymentForm, date: e.target.value})} />
          <Input label="Nota" placeholder="Opcional" value={paymentForm.note} onChange={(e) => setPaymentForm({...paymentForm, note: e.target.value})} />
          
          <div style={{ display: "flex", gap: "1rem", marginTop: "1rem" }}>
            <Button type="button" variant="ghost" onClick={() => setIsPaymentModalOpen(false)} style={{ flex: 1 }}>Cancelar</Button>
            <Button className="credits-dialog-primary" type="submit" style={{ flex: 1 }}>Confirmar</Button>
          </div>
        </form>
        </div>
      </Modal>
    </div>
  );
}
