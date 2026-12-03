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
  Share2,
  Trash2,
  UserRound
} from "lucide-react";
import "./credits.css";

export default function Credits() {
  const { formatCurrency } = useCurrency();
  const [data, setData] = useState({ summary: { totalPending: 0, totalCollectedGlobal: 0, globalProgress: 0 }, list: [] });
  const [loading, setLoading] = useState(true);
  
  // UI State
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState("pending"); // 'all', 'pending', 'paid', 'overdue'

  // Modals
  const [isCreditModalOpen, setIsCreditModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  
  // Forms & Selected Item
  const [selectedCredit, setSelectedCredit] = useState(null);
  const [creditForm, setCreditForm] = useState({
    id: null,
    name: "",
    debtor: "",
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

  const [toast, setToast] = useState(null);

  useEffect(() => {
    fetchCredits();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  const fetchCredits = async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/credits");
      if (res && res.data) {
        setData(res.data);
        return res.data;
      } else {
        const empty = { summary: { totalPending: 0, totalCollectedGlobal: 0, globalProgress: 0 }, list: [] };
        setData(empty);
        return empty;
      }
    } catch (error) {
      console.error("Error loading credits:", error);
      const empty = { summary: { totalPending: 0, totalCollectedGlobal: 0, globalProgress: 0 }, list: [] };
      setData(empty);
      return empty;
    } finally {
      setLoading(false);
    }
  };

  const handleSaveCredit = async (e) => {
    e.preventDefault();
    try {
      const isEdit = !!creditForm.id;
      const url = isEdit ? `/credits/${creditForm.id}` : "/credits";
      const method = isEdit ? "PATCH" : "POST";

      await apiFetch(url, {
        method,
        body: creditForm
      });

      setIsCreditModalOpen(false);
      resetCreditForm();
      fetchCredits();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleAddPayment = async (e) => {
    e.preventDefault();
    if (!selectedCredit) return;
    try {
      const res = await apiFetch(`/credits/${selectedCredit._id}/payments`, {
        method: "POST",
        body: paymentForm
      });

      setIsPaymentModalOpen(false);
      setPaymentForm({ amount: "", date: new Date().toISOString().split("T")[0], note: "" });
      if (res?.data) setSelectedCredit(res.data);
      await fetchCredits();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleDeletePayment = async (paymentId) => {
    if (!selectedCredit || !paymentId) return;
    if (!window.confirm("¿Eliminar este cobro del historial?")) return;
    try {
      const res = await apiFetch(`/credits/${selectedCredit._id}/payments/${paymentId}`, {
        method: "DELETE"
      });
      if (res?.data) setSelectedCredit(res.data);
      await fetchCredits();
    } catch (error) {
      alert(error.message || "Error al eliminar el cobro");
    }
  };

  const handleDeleteCredit = async (id) => {
    if (!window.confirm("¿Estás seguro de eliminar este registro?")) return;
    try {
      await apiFetch(`/credits/${id}`, { method: "DELETE" });
      setIsDetailModalOpen(false);
      fetchCredits();
    } catch (error) {
      alert(error.message);
    }
  };

  const resetCreditForm = () => {
    setCreditForm({
      id: null,
      name: "",
      debtor: "",
      totalAmount: "",
      startDate: new Date().toISOString().split("T")[0],
      dueDate: "",
      description: ""
    });
  };

  const openEditModal = (credit) => {
    setCreditForm({
      id: credit._id,
      name: credit.name,
      debtor: credit.debtor || "",
      totalAmount: credit.totalAmount,
      startDate: credit.startDate ? credit.startDate.split("T")[0] : "",
      dueDate: credit.dueDate ? credit.dueDate.split("T")[0] : "",
      description: credit.description || ""
    });
    setIsCreditModalOpen(true);
  };

  const openPaymentModal = (credit, e) => {
    e?.stopPropagation();
    setSelectedCredit(credit);
    setPaymentForm({ amount: "", date: new Date().toISOString().split("T")[0], note: "" });
    setIsPaymentModalOpen(true);
  };

  const openDetailModal = (credit) => {
    setSelectedCredit(credit);
    setIsDetailModalOpen(true);
  };

  // Filter Logic
  const filteredCredits = useMemo(() => {
    if (!data?.list) return [];
    return data.list.filter(credit => {
      const query = searchQuery.trim().toLowerCase();
      const matchesSearch = !query || [credit.name, credit.debtor, credit.trackingCode]
        .some((value) => value?.toLowerCase().includes(query));
      
      if (!matchesSearch) return false;

      const today = new Date();
      const dueDate = credit.dueDate ? new Date(credit.dueDate) : null;
      const isOverdue = dueDate && dueDate < today && credit.remaining > 0;

      if (activeTab === 'all') return true;
      if (activeTab === 'pending') return credit.remaining > 0;
      if (activeTab === 'paid') return credit.remaining <= 0;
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

  const credits = data?.list || [];
  const pendingCount = credits.filter((credit) => Number(credit.remaining) > 0).length;
  const paidCount = credits.length - pendingCount;
  const overdueCount = credits.filter((credit) => credit.remaining > 0 && credit.dueDate && new Date(credit.dueDate) < new Date()).length;
  const filterOptions = [
    { id: "pending", label: "Pendientes", count: pendingCount },
    { id: "overdue", label: "Vencidos", count: overdueCount },
    { id: "paid", label: "Cobrados", count: paidCount },
    { id: "all", label: "Todos", count: credits.length }
  ];

  const getCreditStatus = (credit) => {
    if (Number(credit.remaining) <= 0) return { label: "Cobrado", className: "paid" };
    if (credit.dueDate && new Date(credit.dueDate) < new Date()) return { label: "Vencido", className: "overdue" };
    return { label: "Pendiente", className: "pending" };
  };

  const getInitials = (name = "") => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?";

  const showToast = (message, variant = "success") => {
    setToast({ message, variant, key: Date.now() });
  };

  const handleCopyTrackingCode = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      showToast("Código copiado", "success");
    } catch {
      showToast("No se pudo copiar el código", "error");
    }
  };

  const handleShareTrackingCode = async (code) => {
    const message = `Consulta tu cobro en MIS FINANZAS con este código: ${code}`;
    try {
      if (navigator.share) {
        await navigator.share({ text: message });
        return;
      }
      await navigator.clipboard.writeText(message);
      showToast("Mensaje copiado para compartir", "success");
    } catch {
      showToast("No se pudo compartir", "error");
    }
  };

  return (
    <div className="animate-fade-in credits-page">
      {toast && <div key={toast.key} className={`credits-toast ${toast.variant === "error" ? "is-error" : ""}`} role="status">{toast.message}</div>}

      <header className="credits-header">
        <div className="credits-header-copy">
          <div className="credits-eyebrow"><HandCoins size={16} /> Préstamos personales</div>
          <h1>Me deben</h1>
          <p>Controla lo que has prestado y registra cada devolución.</p>
        </div>
        <button type="button" className="credits-add-button" onClick={() => { resetCreditForm(); setIsCreditModalOpen(true); }}>
          <Plus size={18} /> <span>Nuevo préstamo</span>
        </button>
      </header>

      <section className="credits-summary" aria-label="Resumen de cuentas por cobrar">
        {loading ? (
          <Skeleton height="148px" borderRadius="16px" />
        ) : (
          <>
            <div className="credits-summary-top">
              <div>
                <span className="credits-summary-label">Pendiente total</span>
                <strong className="credits-total-value">{formatCurrency(data?.summary?.totalPending || 0)}</strong>
              </div>
              <span className="credits-record-count">{credits.length} {credits.length === 1 ? "registro" : "registros"}</span>
            </div>
            <div className="credits-summary-stats">
              <div><span>En curso</span><strong>{pendingCount} {pendingCount === 1 ? "cuenta" : "cuentas"}</strong></div>
              <div><span>Cobrado total</span><strong>{formatCurrency(data?.summary?.totalCollectedGlobal || 0)}</strong></div>
            </div>
            <div className="credits-summary-progress">
              <div><span>Progreso global</span><strong>{Number(data?.summary?.globalProgress || 0).toFixed(0)}%</strong></div>
              <div className="credits-progress-track"><span style={{ width: `${Math.min(100, Math.max(0, Number(data?.summary?.globalProgress || 0)))}%` }} /></div>
            </div>
          </>
        )}
      </section>

      <section className="credits-list-panel" aria-labelledby="credits-list-title">
        <div className="credits-toolbar">
          <label className="credits-search">
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              placeholder="Buscar persona, concepto o código"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Buscar por persona, concepto o código"
            />
          </label>
          <div className="credits-filters" role="tablist" aria-label="Filtrar cuentas">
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
          <h2 id="credits-list-title">Personas</h2>
          <span><ArrowUpDown size={14} /> Saldo pendiente</span>
        </div>

        <div className="credits-table-head" aria-hidden="true">
          <span>Persona / concepto</span><span>Pendiente</span><span>Progreso</span><span>Acciones</span>
        </div>

        <div className="credits-list">
          {loading ? (
            <><Skeleton height="84px" /><Skeleton height="84px" /><Skeleton height="84px" /></>
          ) : filteredCredits.length === 0 ? (
            <div className="credits-empty">
              <span className="credits-empty-icon"><UserRound size={22} /></span>
              <strong>{credits.length === 0 ? "Aún no tienes préstamos registrados" : "No hay cuentas con este filtro"}</strong>
              <p>{credits.length === 0 ? "Añade a una persona para empezar a llevar el control de sus devoluciones." : "Prueba otro filtro o cambia la búsqueda."}</p>
              {credits.length === 0 && <button type="button" className="credits-empty-action" onClick={() => { resetCreditForm(); setIsCreditModalOpen(true); }}><Plus size={16} /> Añadir préstamo</button>}
            </div>
          ) : (
            filteredCredits.map((credit, index) => {
              const status = getCreditStatus(credit);
              const progress = Math.min(100, Math.max(0, Number(credit.progress || 0)));
              const remaining = Math.max(0, Number(credit.remaining || 0));
              const paid = Math.max(0, Number(credit.totalPaid ?? (Number(credit.totalAmount || 0) - remaining)));
              const personName = credit.debtor || "Sin deudor";
              const dueLabel = credit.dueDate
                ? `Vence ${new Date(credit.dueDate).toLocaleDateString("es-ES", { day: "2-digit", month: "short" })}`
                : "Sin fecha";

              return (
                <article className="credits-item" key={credit._id}>
                  <button type="button" className="credits-person-button" onClick={() => openDetailModal(credit)}>
                    <span className={`credits-avatar tone-${index % 4}`}>{getInitials(personName)}</span>
                    <span className="credits-person-copy">
                      <strong>{personName}</strong>
                      <small>{credit.name}</small>
                      {credit.trackingCode && <span className="credits-tracking-code">Código · {credit.trackingCode}</span>}
                    </span>
                  </button>

                  <div className="credits-balance">
                    <strong>{formatCurrency(remaining)}</strong>
                    <span>{remaining > 0 ? "pendiente" : "completado"}</span>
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
                    <div className="credits-progress-meta"><span>{formatCurrency(paid)} cobrado</span><span><CalendarDays size={12} />{dueLabel}</span></div>
                  </div>

                  <div className="credits-item-actions">
                    {credit.trackingCode && (
                      <>
                        <button type="button" className="credits-icon-button" aria-label={`Copiar código ${credit.trackingCode}`} title="Copiar código" onClick={() => handleCopyTrackingCode(credit.trackingCode)}><Copy size={16} /></button>
                        <button type="button" className="credits-icon-button" aria-label={`Compartir código ${credit.trackingCode}`} title="Compartir código" onClick={() => handleShareTrackingCode(credit.trackingCode)}><Share2 size={16} /></button>
                      </>
                    )}
                    {remaining > 0 && <button type="button" className="credits-pay-button" onClick={() => openPaymentModal(credit)}><Plus size={15} /><span>Cobrar</span></button>}
                    <button type="button" className="credits-icon-button details" aria-label={`Ver detalle de ${personName}`} title="Ver detalle" onClick={() => openDetailModal(credit)}><ChevronRight size={18} /></button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </section>

      {/* DETALLE MODAL (Full Screen-ish) */}
      {isDetailModalOpen && selectedCredit && (
        <Modal 
           isOpen={isDetailModalOpen} 
           onClose={() => setIsDetailModalOpen(false)} 
           title="Detalle del Cobro"
        >
            <div className="credits-dialog-content">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: "1.5rem" }}>
              <div>
                <h2 style={{ fontSize: "1.5rem", fontWeight: "bold", marginBottom: "0.25rem" }}>{selectedCredit.name}</h2>
                <p style={{ color: "var(--color-text-secondary)" }}>{selectedCredit.debtor}</p>
              </div>
            </div>

            {selectedCredit.trackingCode && (
              <div style={{ marginBottom: "1.5rem", padding: "1rem", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", backgroundColor: "var(--color-surface-hover)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
                  <div>
                    <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)", marginBottom: "0.25rem" }}>Código de seguimiento</div>
                    <div style={{ fontWeight: 800, letterSpacing: "0.04em", color: "var(--color-text)" }}>{selectedCredit.trackingCode}</div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => handleCopyTrackingCode(selectedCredit.trackingCode)}>
                    Copiar
                  </Button>
                </div>
              </div>
            )}

            {/* Main Stats in Detail */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.5rem", marginBottom: "2rem", textAlign: "center" }}>
              <div style={{ padding: "1rem 0.5rem", backgroundColor: "var(--color-surface-hover)", borderRadius: "var(--radius-md)" }}>
                <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>Total</div>
                <div style={{ fontWeight: "bold" }}>{formatCurrency(selectedCredit.totalAmount)}</div>
              </div>
              <div style={{ padding: "1rem 0.5rem", backgroundColor: "var(--color-surface-hover)", borderRadius: "var(--radius-md)" }}>
                <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>Cobrado</div>
                <div style={{ fontWeight: "bold", color: "var(--credits-cyan)" }}>{formatCurrency(selectedCredit.totalPaid)}</div>
              </div>
              <div style={{ padding: "1rem 0.5rem", backgroundColor: "var(--color-surface-hover)", borderRadius: "var(--radius-md)" }}>
                <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>Falta</div>
                <div style={{ fontWeight: "bold", color: "var(--color-warning)" }}>{formatCurrency(selectedCredit.remaining)}</div>
              </div>
            </div>

            {/* Progress */}
            <div style={{ marginBottom: "2rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.5rem" }}>
                <span style={{ fontWeight: 600 }}>Progreso del cobro</span>
                <span style={{ fontWeight: 600 }}>{(selectedCredit.progress || 0).toFixed(1)}%</span>
              </div>
              <div style={{ height: "10px", backgroundColor: "var(--color-surface-hover)", borderRadius: "99px", overflow: "hidden" }}>
                <div style={{ width: `${selectedCredit.progress}%`, height: "100%", backgroundColor: getProgressColor(selectedCredit.progress) }}></div>
              </div>
              {selectedCredit.remaining <= 0 && (
                <div className="credits-dialog-complete">
                  <CheckCircle2 size={18} /> ¡TOTALMENTE COBRADO!
                </div>
              )}
            </div>

            {/* Actions */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem", marginBottom: "2rem" }}>
               {selectedCredit.remaining > 0 && (
                 <Button className="credits-dialog-primary" onClick={() => openPaymentModal(selectedCredit)} style={{ display: "flex", justifyContent: "center", gap: "0.5rem" }}>
                   <Plus size={18} /> Añadir Cobro
                 </Button>
               )}
               <Button variant="outline" onClick={() => { setIsDetailModalOpen(false); openEditModal(selectedCredit); }} style={{ display: "flex", justifyContent: "center", gap: "0.5rem" }}>
                 <Edit2 size={18} /> Editar
               </Button>
            </div>
            
            <div style={{ marginBottom: "2rem" }}>
               <Button variant="ghost" onClick={() => handleDeleteCredit(selectedCredit._id)} style={{ width: "100%", color: "var(--color-danger)", display: "flex", justifyContent: "center", gap: "0.5rem" }}>
                 <Trash2 size={18} /> Eliminar Registro
               </Button>
            </div>

            {/* Historial de cobros */}
            <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: "1.5rem" }}>
              <h3 style={{ fontSize: "1rem", fontWeight: 600, marginBottom: "1rem" }}>Historial de cobros</h3>
              {(!selectedCredit.payments || selectedCredit.payments.length === 0) ? (
                <div style={{ padding: "1rem", textAlign: "center", color: "var(--color-text-secondary)", fontStyle: "italic", backgroundColor: "var(--color-surface-hover)", borderRadius: "var(--radius-md)" }}>
                  No hay cobros registrados todavía
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                  {[...selectedCredit.payments]
                    .sort((a, b) => new Date(b?.date || 0) - new Date(a?.date || 0))
                    .map((payment, idx) => (
                      <div
                        key={payment._id || `${payment.date}-${idx}`}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "flex-start",
                          gap: "0.75rem",
                          padding: "0.85rem",
                          backgroundColor: "var(--color-surface-hover)",
                          border: "1px solid var(--color-border)",
                          borderRadius: "var(--radius-md)"
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, color: "var(--credits-cyan)" }}>
                            +{formatCurrency(payment.amount || 0)}
                          </div>
                          <div style={{ marginTop: "0.25rem", color: "var(--color-text-secondary)", fontSize: "0.85rem", fontWeight: 600 }}>
                            {payment.date
                              ? new Date(payment.date).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" })
                              : "Sin fecha"}
                          </div>
                          {payment.note ? (
                            <div style={{ marginTop: "0.25rem", color: "var(--color-text-secondary)", fontSize: "0.85rem", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {payment.note}
                            </div>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          title="Eliminar cobro"
                          onClick={() => handleDeletePayment(payment._id)}
                          style={{
                            background: "none",
                            border: "none",
                            color: "var(--color-danger)",
                            cursor: "pointer",
                            padding: "0.25rem",
                            flex: "0 0 auto"
                          }}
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

      {/* Modal: Crear/Editar Crédito */}
      <Modal 
        isOpen={isCreditModalOpen} 
        onClose={() => setIsCreditModalOpen(false)} 
        title={creditForm.id ? "Editar Préstamo" : "Nuevo Préstamo"}
      >
        <form className="credits-dialog-content" onSubmit={handleSaveCredit} style={{ display: "grid", gap: "1rem" }}>
          <Input 
            label="Concepto" required placeholder="Ej: Préstamo a Juan"
            value={creditForm.name} onChange={(e) => setCreditForm({...creditForm, name: e.target.value})}
          />
          <Input 
            label="Deudor" required placeholder="Ej: Juan Pérez"
            value={creditForm.debtor} onChange={(e) => setCreditForm({...creditForm, debtor: e.target.value})}
          />
          <Input 
            label={`Total (${formatCurrency(0).replace(/\d/g, "").replace(/[,.]/g, "").trim()})`} 
            type="number" step="0.01" required 
            value={creditForm.totalAmount} onChange={(e) => setCreditForm({...creditForm, totalAmount: e.target.value})}
          />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
            <Input label="Fecha" type="date" value={creditForm.startDate} onChange={(e) => setCreditForm({...creditForm, startDate: e.target.value})} />
            <Input label="Vencimiento" type="date" value={creditForm.dueDate} onChange={(e) => setCreditForm({...creditForm, dueDate: e.target.value})} />
          </div>
          <Input label="Notas" value={creditForm.description} onChange={(e) => setCreditForm({...creditForm, description: e.target.value})} />
          <div style={{ display: "flex", gap: "1rem", marginTop: "1rem" }}>
            <Button type="button" variant="ghost" onClick={() => setIsCreditModalOpen(false)} style={{ flex: 1 }}>Cancelar</Button>
            <Button className="credits-dialog-primary" type="submit" style={{ flex: 1 }}>Guardar</Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Registrar Cobro */}
      <Modal 
        isOpen={isPaymentModalOpen} 
        onClose={() => setIsPaymentModalOpen(false)} 
        title="Registrar Cobro"
      >
        <div className="credits-dialog-content">
        <div className="credits-payment-summary">
          <p style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>{selectedCredit?.name}</p>
          <div style={{ fontSize: "1.5rem", fontWeight: "bold", color: "var(--color-text)" }}>
             {selectedCredit && formatCurrency(selectedCredit.remaining)} <span style={{ fontSize: "0.8rem", fontWeight: "normal" }}>pendientes</span>
          </div>
        </div>

        <form onSubmit={handleAddPayment} style={{ display: "grid", gap: "1rem" }}>
          <Input 
            label={`Importe (${formatCurrency(0).replace(/\d/g, "").replace(/[,.]/g, "").trim()})`} 
            type="number" step="0.01" required max={selectedCredit?.remaining}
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
