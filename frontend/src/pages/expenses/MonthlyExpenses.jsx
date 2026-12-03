import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../../lib/api";
import { getToken } from "../../lib/auth";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { Badge } from "../../components/ui/Badge";
import { useCurrency } from "../../context/CurrencyContext";
import { Plus, Trash2, Edit2, CalendarDays, Check, Clock3 } from "lucide-react";

export default function MonthlyExpenses({ month, year, onUpdate }) {
  const { formatCurrency } = useCurrency();
  const [expenses, setExpenses] = useState([]);
  const [loading, setLoading] = useState(true);
  
  // Template Management
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const [templateForm, setTemplateForm] = useState({
    id: null,
    name: "",
    category: "mensual",
    defaultAmount: "",
    dueDay: 1,
    isVariable: false
  });

  // Confirmation Logic
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [selectedExpense, setSelectedExpense] = useState(null);
  const [confirmAmount, setConfirmAmount] = useState("");

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/monthly-expenses/status?month=${month}&year=${year}`, { token: getToken() });
      setExpenses(res.data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [month, year]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // --- Template Actions ---
  const handleSaveTemplate = async (e) => {
    e.preventDefault();
    try {
      const isEdit = !!templateForm.id;
      const url = isEdit ? `/monthly-expenses/templates/${templateForm.id}` : "/monthly-expenses/templates";
      const method = isEdit ? "PATCH" : "POST";
      
      await apiFetch(url, {
        method,
        token: getToken(),
        body: {
          name: templateForm.name,
          category: templateForm.category,
          defaultAmount: Number(templateForm.defaultAmount),
          dueDay: Number(templateForm.dueDay),
          isVariable: templateForm.isVariable
        }
      });
      
      setIsTemplateModalOpen(false);
      resetTemplateForm();
      fetchData();
      if (onUpdate) onUpdate();
    } catch (e) {
      alert(e.message);
    }
  };

  const handleDeleteTemplate = async (id) => {
    if (!window.confirm("¿Eliminar esta plantilla de gastos fijos?")) return;
    try {
      await apiFetch(`/monthly-expenses/templates/${id}`, { method: "DELETE", token: getToken() });
      fetchData();
      if (onUpdate) onUpdate();
    } catch (e) {
      alert(e.message);
    }
  };

  const resetTemplateForm = () => {
    setTemplateForm({ id: null, name: "", category: "mensual", defaultAmount: "", dueDay: 1, isVariable: false });
  };

  const openEditTemplate = (item) => {
    setTemplateForm({
      id: item.templateId,
      name: item.name,
      category: item.category,
      defaultAmount: item.defaultAmount,
      dueDay: item.dueDay,
      isVariable: item.isVariable
    });
    setIsTemplateModalOpen(true);
  };

  // --- Confirmation Actions ---
  const handleClickConfirm = (item) => {
    setSelectedExpense(item);
    setConfirmAmount(item.defaultAmount); // Pre-fill with default
    
    if (item.isVariable) {
      setConfirmModalOpen(true); // Open modal to edit amount
    } else {
      // Direct confirm if fixed
      if (window.confirm(`¿Confirmar el pago de ${item.name} por ${formatCurrency(item.defaultAmount)}?`)) {
        executeConfirm(item.templateId, item.defaultAmount);
      }
    }
  };

  const executeConfirm = async (templateId, amount) => {
    try {
      await apiFetch("/monthly-expenses/confirm", {
        method: "POST",
        token: getToken(),
        body: { templateId, month, year, amount }
      });
      setConfirmModalOpen(false);
      fetchData();
      if (onUpdate) onUpdate();
    } catch (e) {
      alert(e.message);
    }
  };

  const handleRevoke = async (instanceId) => {
    if (!window.confirm("¿Cancelar pago? Se devolverá el dinero al Banco.")) return;
    try {
      await apiFetch(`/monthly-expenses/revoke/${instanceId}`, { method: "DELETE", token: getToken() });
      fetchData();
      if (onUpdate) onUpdate();
    } catch (e) {
      alert(e.message);
    }
  };

  return (
    <div className="expenses-fixed-view">
      <div className="expenses-fixed-header">
        <div>
          <h2>Pagos recurrentes</h2>
          <p>Revisa lo previsto y confirma cada pago cuando lo realices.</p>
        </div>
        <Button onClick={() => { resetTemplateForm(); setIsTemplateModalOpen(true); }}>
          <Plus size={16} /> Nueva plantilla
        </Button>
      </div>

      <div className="expenses-fixed-list">
        {loading ? (
          <div className="expenses-empty-state">Cargando gastos fijos…</div>
        ) : expenses.length === 0 ? (
          <div className="expenses-empty-state">
            <span className="expenses-empty-icon"><CalendarDays size={20} /></span>
            <strong>Aún no tienes gastos fijos</strong>
            <span>Crea una plantilla para recordar alquileres, recibos y otros pagos recurrentes.</span>
          </div>
        ) : (
          expenses.map(item => (
            <article key={item.templateId} className={`expenses-fixed-row ${item.status === "confirmed" ? "confirmed" : "pending"}`}>
              <span className={`expenses-fixed-state-icon ${item.status === "confirmed" ? "confirmed" : "pending"}`}>
                {item.status === "confirmed" ? <Check size={18} /> : <Clock3 size={18} />}
              </span>
              <div className="expenses-fixed-details">
                <div className="expenses-fixed-name">
                  <strong>{item.name}</strong>
                  {item.isVariable && <Badge variant="outline">Variable</Badge>}
                </div>
                <span>Día {item.dueDay} <i aria-hidden="true">·</i> {item.category}</span>
              </div>
              <div className="expenses-fixed-amount">
                <strong>{formatCurrency(item.amount)}</strong>
                <span>{item.status === "confirmed" ? "Pagado" : "Pendiente"}</span>
              </div>
              <div className="expenses-fixed-actions">
                {item.status === "pending" ? (
                  <Button size="sm" onClick={() => handleClickConfirm(item)}>Confirmar pago</Button>
                ) : (
                  <button className="expenses-icon-button" type="button" onClick={() => handleRevoke(item.instanceId)} title="Deshacer pago" aria-label={`Deshacer pago de ${item.name}`}>↩</button>
                )}
                <button className="expenses-icon-button" type="button" onClick={() => openEditTemplate(item)} title="Editar plantilla" aria-label={`Editar ${item.name}`}><Edit2 size={15} /></button>
                <button className="expenses-icon-button danger" type="button" onClick={() => handleDeleteTemplate(item.templateId)} title="Eliminar plantilla" aria-label={`Eliminar ${item.name}`}><Trash2 size={15} /></button>
              </div>
            </article>
          ))
        )}
      </div>

      {/* Modal: Template Form */}
      <Modal isOpen={isTemplateModalOpen} onClose={() => setIsTemplateModalOpen(false)} title={templateForm.id ? "Editar Plantilla" : "Nueva Plantilla Mensual"}>
        <form onSubmit={handleSaveTemplate} style={{ display: "grid", gap: "1rem" }}>
          <Input label="Nombre del Gasto" value={templateForm.name} onChange={(e) => setTemplateForm({...templateForm, name: e.target.value})} required placeholder="Ej: Alquiler" />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
            <Input label={`Importe base (${formatCurrency(0).replace(/[\d\s.,]/g, "").trim()})`} type="number" min="0" step="0.01" value={templateForm.defaultAmount} onChange={(e) => setTemplateForm({...templateForm, defaultAmount: e.target.value})} required />
            <Input label="Día de Cobro" type="number" min="1" max="31" value={templateForm.dueDay} onChange={(e) => setTemplateForm({...templateForm, dueDay: e.target.value})} required />
          </div>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input type="checkbox" checked={templateForm.isVariable} onChange={(e) => setTemplateForm({...templateForm, isVariable: e.target.checked})} id="isVariable" />
            <label htmlFor="isVariable" style={{ fontSize: "0.875rem" }}>Es importe variable (confirmar cada mes)</label>
          </div>
          
          <div style={{ display: "flex", gap: "1rem", marginTop: "1rem" }}>
            {templateForm.id && (
              <Button type="button" variant="ghost" onClick={() => handleDeleteTemplate(templateForm.id)} style={{ color: "var(--color-danger)" }}>Eliminar</Button>
            )}
            <div style={{ flex: 1 }}></div>
            <Button type="button" variant="ghost" onClick={() => setIsTemplateModalOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="danger">Guardar</Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Confirm Variable Amount */}
      <Modal isOpen={confirmModalOpen} onClose={() => setConfirmModalOpen(false)} title={`Confirmar ${selectedExpense?.name}`}>
        <div style={{ display: "grid", gap: "1rem" }}>
          <p style={{ color: "var(--color-text-secondary)" }}>Este es un gasto variable. Confirma el importe exacto para este mes.</p>
          <Input 
            label={`Importe Real (${formatCurrency(0).replace("0,00", "").trim()})`} 
            type="number" 
            value={confirmAmount} 
            onChange={(e) => setConfirmAmount(e.target.value)} 
            autoFocus
          />
          <Button onClick={() => executeConfirm(selectedExpense.templateId, confirmAmount)} variant="success" style={{ width: "100%" }}>
            Confirmar y Descontar
          </Button>
        </div>
      </Modal>
    </div>
  );
}
