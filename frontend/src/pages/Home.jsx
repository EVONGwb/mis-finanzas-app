import { useState, useEffect } from "react";
import { apiFetch } from "../lib/api";
import { getToken } from "../lib/auth";
import { Button } from "../components/ui/Button";
import { Modal } from "../components/ui/Modal";
import { Input } from "../components/ui/Input";
import { Badge } from "../components/ui/Badge";
import { Skeleton } from "../components/ui/Skeleton";
import { useCurrency } from "../context/CurrencyContext";
import "./home.css";
import { 
  Home as HomeIcon, 
  ShoppingCart, 
  Package, 
  History, 
  Plus, 
  Check, 
  Trash2, 
  Edit2, 
  UserPlus,
  UserMinus,
  AlertCircle,
  ChevronRight,
  Users,
  ClipboardList,
  CircleCheck
} from "lucide-react";

const FOOD_IMAGES = {
  // Frutas y Verduras
  "manzana": "https://spoonacular.com/cdn/ingredients_100x100/apple.jpg",
  "platano": "https://spoonacular.com/cdn/ingredients_100x100/bananas.jpg",
  "naranja": "https://spoonacular.com/cdn/ingredients_100x100/orange.jpg",
  "limon": "https://spoonacular.com/cdn/ingredients_100x100/lemon.jpg",
  "tomate": "https://spoonacular.com/cdn/ingredients_100x100/tomato.jpg",
  "lechuga": "https://spoonacular.com/cdn/ingredients_100x100/iceberg-lettuce.jpg",
  "patata": "https://spoonacular.com/cdn/ingredients_100x100/potatoes.jpg",
  "cebolla": "https://spoonacular.com/cdn/ingredients_100x100/onion.jpg",
  "zanahoria": "https://spoonacular.com/cdn/ingredients_100x100/carrots.jpg",
  "ajo": "https://spoonacular.com/cdn/ingredients_100x100/garlic.jpg",
  "pimiento": "https://spoonacular.com/cdn/ingredients_100x100/red-pepper.jpg",
  "pepino": "https://spoonacular.com/cdn/ingredients_100x100/cucumber.jpg",
  "aguacate": "https://spoonacular.com/cdn/ingredients_100x100/avocado.jpg",
  
  // Lácteos y Huevos
  "leche": "https://spoonacular.com/cdn/ingredients_100x100/milk.png",
  "huevo": "https://spoonacular.com/cdn/ingredients_100x100/egg.png",
  "queso": "https://spoonacular.com/cdn/ingredients_100x100/cheddar-cheese.png",
  "yogur": "https://spoonacular.com/cdn/ingredients_100x100/plain-yogurt.jpg",
  "mantequilla": "https://spoonacular.com/cdn/ingredients_100x100/butter-sliced.jpg",
  "nata": "https://spoonacular.com/cdn/ingredients_100x100/heavy-cream.jpg",

  // Panadería y Cereales
  "pan": "https://spoonacular.com/cdn/ingredients_100x100/white-bread.jpg",
  "arroz": "https://spoonacular.com/cdn/ingredients_100x100/uncooked-white-rice.png",
  "pasta": "https://spoonacular.com/cdn/ingredients_100x100/fusilli.jpg",
  "harina": "https://spoonacular.com/cdn/ingredients_100x100/flour.png",
  "cereal": "https://spoonacular.com/cdn/ingredients_100x100/rice-krispies.jpg",
  "galletas": "https://spoonacular.com/cdn/ingredients_100x100/cookies-isolated.jpg",

  // Carnes y Pescados
  "pollo": "https://spoonacular.com/cdn/ingredients_100x100/chicken-breast.jpg",
  "carne": "https://spoonacular.com/cdn/ingredients_100x100/beef-cubes-raw.png",
  "pescado": "https://spoonacular.com/cdn/ingredients_100x100/fish-fillet.jpg",
  "jamon": "https://spoonacular.com/cdn/ingredients_100x100/ham.jpg",
  "salchicha": "https://spoonacular.com/cdn/ingredients_100x100/frankfurter.jpg",
  "bacon": "https://spoonacular.com/cdn/ingredients_100x100/raw-bacon.png",
  "atun": "https://spoonacular.com/cdn/ingredients_100x100/canned-tuna.png",

  // Bebidas
  "agua": "https://spoonacular.com/cdn/ingredients_100x100/water.jpg",
  "cafe": "https://spoonacular.com/cdn/ingredients_100x100/brewed-coffee.jpg",
  "te": "https://spoonacular.com/cdn/ingredients_100x100/tea-bags.jpg",
  "jugo": "https://spoonacular.com/cdn/ingredients_100x100/apple-juice.jpg",
  "zumo": "https://spoonacular.com/cdn/ingredients_100x100/orange-juice.jpg",
  "cerveza": "https://spoonacular.com/cdn/ingredients_100x100/beer.jpg",
  "vino": "https://spoonacular.com/cdn/ingredients_100x100/red-wine.jpg",
  "refresco": "https://spoonacular.com/cdn/ingredients_100x100/soda-can.jpg",

  // Otros
  "aceite": "https://spoonacular.com/cdn/ingredients_100x100/olive-oil.jpg",
  "sal": "https://spoonacular.com/cdn/ingredients_100x100/salt.jpg",
  "azucar": "https://spoonacular.com/cdn/ingredients_100x100/sugar-in-bowl.jpg",
  "salsa": "https://spoonacular.com/cdn/ingredients_100x100/tomato-sauce-jar.jpg",
  "chocolate": "https://spoonacular.com/cdn/ingredients_100x100/milk-chocolate.jpg",
  "miel": "https://spoonacular.com/cdn/ingredients_100x100/honey.png",
  "helado": "https://spoonacular.com/cdn/ingredients_100x100/vanilla-ice-cream.png"
};

const DEFAULT_FOOD_IMAGE = "https://cdn-icons-png.flaticon.com/512/2927/2927347.png";

const getFoodImage = (name) => {
  if (!name) return DEFAULT_FOOD_IMAGE;
  const lowerName = name.toLowerCase();
  
  // Búsqueda exacta
  if (FOOD_IMAGES[lowerName]) return FOOD_IMAGES[lowerName];
  
  // Búsqueda parcial (prioriza coincidencias más largas para evitar falsos positivos cortos)
  const keys = Object.keys(FOOD_IMAGES).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (lowerName.includes(key)) return FOOD_IMAGES[key];
  }
  
  return DEFAULT_FOOD_IMAGE;
};

export default function Home() {
  const { formatCurrency } = useCurrency();
  const [activeTab, setActiveTab] = useState("list"); // 'list', 'inventory', 'history', 'settings'
  const [homeData, setHomeData] = useState(null);
  const [loading, setLoading] = useState(true);
  
  // Data States
  const [shoppingList, setShoppingList] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [history, setHistory] = useState([]);
  const [inventoryLoaded, setInventoryLoaded] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);

  // Modal States
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [isItemModalOpen, setIsItemModalOpen] = useState(false);
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [isNameModalOpen, setIsNameModalOpen] = useState(false);
  const [newName, setNewName] = useState("");

  const [isBuyModalOpen, setIsBuyModalOpen] = useState(false);
  const [selectedItemToBuy, setSelectedItemToBuy] = useState(null);
  const [buyForm, setBuyForm] = useState({ quantity: "", pricePerUnit: "" });
  const [isBuying, setIsBuying] = useState(false);

  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [productSuggestions, setProductSuggestions] = useState([]);
  const [showProductSuggestions, setShowProductSuggestions] = useState(false);

  // Forms
  const [productForm, setProductForm] = useState({
    name: "", category: "General", unit: "ud", stock: 0, targetStock: 1, minStock: 1, note: ""
  });
  const [itemForm, setItemForm] = useState({
    productName: "", quantity: 1, unit: "ud"
  });
  const [linkForm, setLinkForm] = useState({ partnerId: "" });

  useEffect(() => {
    fetchHomeData();
  }, []);

  useEffect(() => {
    if (homeData?.home) {
      if (activeTab === "list") {
        fetchShoppingList();
        fetchInventory();
        fetchHistory();
      }
      if (activeTab === "inventory") fetchInventory();
      if (activeTab === "history") fetchHistory();
    }
  }, [activeTab, homeData]);

  const fetchHomeData = async () => {
    setLoading(true);
    try {
      const resHome = await apiFetch("/home", { token: getToken() });
      setHomeData(resHome.data);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  const fetchInventory = async () => {
    const res = await apiFetch("/home/inventory", { token: getToken() });
    setInventory(res.data);
    setInventoryLoaded(true);
  };

  const fetchShoppingList = async () => {
    const res = await apiFetch("/home/shopping-list", { token: getToken() });
    setShoppingList(res.data);
  };

  const fetchHistory = async () => {
    const res = await apiFetch("/home/history", { token: getToken() });
    setHistory(res.data);
    setHistoryLoaded(true);
  };

  // --- HANDLERS ---

  const handleSendRequest = async (e) => {
    e.preventDefault();
    try {
      await apiFetch("/home/request", {
        method: "POST",
        token: getToken(),
        body: linkForm
      });
      alert("Solicitud enviada");
      setIsLinkModalOpen(false);
      fetchHomeData();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleRespondRequest = async (requestId, action) => {
    try {
      await apiFetch("/home/respond", {
        method: "POST",
        token: getToken(),
        body: { requestId, action }
      });
      fetchHomeData();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleLeaveHome = async () => {
    if (!confirm("¿Seguro que quieres desvincularte? Se creará un nuevo hogar vacío para ti.")) return;
    try {
      await apiFetch("/home/leave", { method: "POST", token: getToken() });
      fetchHomeData();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleUpdateName = async (e) => {
    e.preventDefault();
    try {
      await apiFetch("/home/name", {
        method: "PATCH",
        token: getToken(),
        body: { name: newName }
      });
      setIsNameModalOpen(false);
      fetchHomeData();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleEditStock = async (prod, newStock) => {
    try {
      await apiFetch(`/home/inventory/${prod._id}`, {
        method: "PATCH",
        token: getToken(),
        body: { stock: parseFloat(newStock) || 0 }
      });
      fetchInventory();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleEditProduct = (prod) => {
    setProductForm({
      id: prod._id,
      name: prod.name,
      category: prod.category,
      unit: prod.unit,
      stock: prod.stock,
      targetStock: prod.targetStock,
      minStock: prod.minStock,
      note: prod.note || ""
    });
    setIsProductModalOpen(true);
  };

  const handleSaveProduct = async (e) => {
    e.preventDefault();
    try {
      const isEdit = !!productForm.id;
      const url = isEdit ? `/home/inventory/${productForm.id}` : "/home/inventory";
      const method = isEdit ? "PATCH" : "POST";

      await apiFetch(url, {
        method,
        token: getToken(),
        body: productForm
      });
      
      setIsProductModalOpen(false);
      setProductForm({ name: "", category: "General", unit: "ud", stock: 0, targetStock: 1, minStock: 1, note: "" });
      fetchInventory();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleNewProductInputChange = (value) => {
    setProductForm({...productForm, name: value});
    if (value.length > 0) {
      const lowerVal = value.toLowerCase();
      const matched = Object.keys(FOOD_IMAGES).filter(k => k.includes(lowerVal));
      setProductSuggestions(matched.slice(0, 5));
      setShowProductSuggestions(true);
    } else {
      setShowProductSuggestions(false);
    }
  };

  const selectProductSuggestion = (name) => {
    setProductForm({...productForm, name: name.charAt(0).toUpperCase() + name.slice(1)});
    setShowProductSuggestions(false);
  };

  const handleAddItem = async (e) => {
    e.preventDefault();
    try {
      await apiFetch("/home/shopping-list", {
        method: "POST",
        token: getToken(),
        body: itemForm
      });
      setIsItemModalOpen(false);
      setItemForm({ productName: "", quantity: 1, unit: "ud" });
      fetchShoppingList();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleProductInputChange = (value) => {
    setItemForm({...itemForm, productName: value});
    if (value.length > 0) {
      const lowerVal = value.toLowerCase();
      const matched = Object.keys(FOOD_IMAGES).filter(k => k.includes(lowerVal));
      setSuggestions(matched.slice(0, 5));
      setShowSuggestions(true);
    } else {
      setShowSuggestions(false);
    }
  };

  const selectSuggestion = (name) => {
    setItemForm({...itemForm, productName: name.charAt(0).toUpperCase() + name.slice(1)});
    setShowSuggestions(false);
  };

  const openBuyModal = (item) => {
    setSelectedItemToBuy(item);
    setBuyForm({ quantity: item.quantity, pricePerUnit: "" });
    setIsBuyModalOpen(true);
  };

  const handleConfirmBuy = async (e) => {
    e.preventDefault();
    if (!selectedItemToBuy) return;
    
    setIsBuying(true);
    try {
      await apiFetch(`/home/shopping-list/${selectedItemToBuy._id}/buy`, {
        method: "POST",
        token: getToken(),
        body: { 
          quantity: parseFloat(buyForm.quantity) || selectedItemToBuy.quantity,
          pricePerUnit: parseFloat(buyForm.pricePerUnit) || 0,
          updateInventory: true 
        }
      });
      setIsBuyModalOpen(false);
      setSelectedItemToBuy(null);
      fetchShoppingList();
      fetchInventory();
      fetchHistory();
    } catch (error) {
      alert(error.message);
    } finally {
      setIsBuying(false);
    }
  };

  const handleDeleteItem = async (id) => {
    // if (!confirm("¿Borrar?")) return;
    try {
      await apiFetch(`/home/shopping-list/${id}`, { method: "DELETE", token: getToken() });
      fetchShoppingList();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleDeleteProduct = async (id) => {
    if (!confirm("¿Borrar producto del inventario?")) return;
    try {
      await apiFetch(`/home/inventory/${id}`, { method: "DELETE", token: getToken() });
      fetchInventory();
    } catch (error) {
      alert(error.message);
    }
  };

  const handleImageError = (e) => {
    e.target.onerror = null; 
    e.target.src = DEFAULT_FOOD_IMAGE;
  };

  // --- RENDER ---

  if (loading) return <div className="home-loading"><Skeleton height="300px" borderRadius="18px" /></div>;

  // 1. SIN HOGAR: PANTALLA DE VINCULACIÓN (Eliminada - Ahora siempre hay hogar)
  if (!homeData?.home) return null;

  // 2. CON HOGAR: panel compartido
  const memberList = homeData.home.members || [];
  const currentUser = JSON.parse(localStorage.getItem("user") || "null");
  const lowStockCount = inventory.filter((product) => Number(product.stock) <= Number(product.minStock)).length;
  const initials = (name = "") => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?";
  const formatShortDate = (date) => new Date(date).toLocaleDateString("es-ES", { day: "numeric", month: "short" });

  return (
    <div className="home-page animate-fade-in">
      <header className="home-header">
        <div className="home-heading">
          <div className="home-heading-icon"><HomeIcon size={24} strokeWidth={2.2} /></div>
          <div className="home-heading-copy">
            <p className="home-eyebrow">CASA COMPARTIDA</p>
            <div className="home-title-row">
              <h1 title={homeData.home.name}>{homeData.home.name}</h1>
              <button
                className="home-icon-button"
                type="button"
                onClick={() => { setNewName(homeData.home.name); setIsNameModalOpen(true); }}
                title="Cambiar nombre del hogar"
                aria-label="Cambiar nombre del hogar"
              ><Edit2 size={16} /></button>
            </div>
            <p className="home-subtitle">La lista de la compra, coordinada entre todos.</p>
          </div>
        </div>

        <div className="home-header-tools">
          <div className="home-members" aria-label={`${memberList.length} miembros del hogar`}>
            <div className="home-avatar-stack">
              {memberList.slice(0, 4).map((member, index) => (
                <span className={`home-avatar home-avatar-${index % 4}`} key={member._id || member.name || index} title={member.name || "Miembro"}>
                  {initials(member.name)}
                </span>
              ))}
            </div>
            <span><strong>{memberList.length}</strong><small>miembro{memberList.length === 1 ? "" : "s"}</small></span>
          </div>
          <div className="home-header-actions">
            {memberList.length < 4 && !homeData.pendingRequest && (
              <Button size="sm" variant="outline" className="home-invite-button" onClick={() => setIsLinkModalOpen(true)}>
                <UserPlus size={16} /> Invitar
              </Button>
            )}
            {memberList.length > 1 && (
              <Button size="sm" variant="ghost" className="home-leave-button" onClick={handleLeaveHome} title="Desvincular este hogar">
                <UserMinus size={16} /><span>Salir</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      {homeData.pendingRequest && (
        <section className="home-request-banner" aria-labelledby="home-request-title">
          <div className="home-request-icon"><Users size={18} /></div>
          <div className="home-request-copy">
            <h2 id="home-request-title">Solicitud para compartir hogar</h2>
            {homeData.pendingRequest.toUser?._id === currentUser?._id ? (
              <p><strong>{homeData.pendingRequest.fromUser?.name || "Un usuario"}</strong> quiere compartir su lista e inventario contigo. Al aceptar, los datos de ambos hogares se fusionarán.</p>
            ) : (
              <p>Esperando la respuesta de <strong>{homeData.pendingRequest.toUser?.name || "la otra persona"}</strong>.</p>
            )}
          </div>
          {homeData.pendingRequest.toUser?._id === currentUser?._id && (
            <div className="home-request-actions">
              <Button size="sm" onClick={() => handleRespondRequest(homeData.pendingRequest._id, "accept")}>Aceptar y fusionar</Button>
              <Button size="sm" variant="ghost" onClick={() => handleRespondRequest(homeData.pendingRequest._id, "reject")}>Rechazar</Button>
            </div>
          )}
        </section>
      )}

      <section className="home-summary" aria-label="Resumen del hogar">
        <div className="home-summary-item home-summary-coral">
          <span className="home-summary-icon"><ShoppingCart size={17} /></span>
          <span className="home-summary-label">Por comprar</span>
          <strong>{shoppingList.length}</strong>
          <small>artículos pendientes</small>
        </div>
        <div className="home-summary-item home-summary-amber">
          <span className="home-summary-icon"><AlertCircle size={17} /></span>
          <span className="home-summary-label">Stock bajo</span>
          <strong>{inventoryLoaded ? lowStockCount : "—"}</strong>
          <small>{inventoryLoaded ? "productos para reponer" : "consultando inventario"}</small>
        </div>
        <div className="home-summary-item home-summary-blue">
          <span className="home-summary-icon"><Package size={17} /></span>
          <span className="home-summary-label">Inventario</span>
          <strong>{inventoryLoaded ? inventory.length : "—"}</strong>
          <small>productos registrados</small>
        </div>
      </section>

      <nav className="home-tabs" role="tablist" aria-label="Secciones del hogar">
        <button type="button" role="tab" aria-selected={activeTab === "list"} className={activeTab === "list" ? "active" : ""} onClick={() => setActiveTab("list")}>
          <ShoppingCart size={17} /><span>Lista</span><em>{shoppingList.length}</em>
        </button>
        <button type="button" role="tab" aria-selected={activeTab === "inventory"} className={activeTab === "inventory" ? "active" : ""} onClick={() => setActiveTab("inventory")}>
          <Package size={17} /><span>Inventario</span>
        </button>
        <button type="button" role="tab" aria-selected={activeTab === "history"} className={activeTab === "history" ? "active" : ""} onClick={() => setActiveTab("history")}>
          <History size={17} /><span>Historial</span>
        </button>
      </nav>

      {activeTab === "list" && (
        <div className="home-list-layout animate-fade-in" role="tabpanel">
          <section className="home-panel home-list-panel">
            <div className="home-panel-heading">
              <div><p className="home-panel-kicker">ORGANIZACIÓN DIARIA</p><h2>Lista compartida</h2><p>Lo que hace falta en casa, sin duplicar compras.</p></div>
              <Button className="home-add-button" onClick={() => setIsItemModalOpen(true)}><Plus size={17} /> Añadir artículo</Button>
            </div>

            {shoppingList.length ? (
              <div className="home-shopping-list">
                {shoppingList.map((item) => (
                  <article className="home-shopping-row" key={item._id}>
                    <div className="home-product-image"><img src={getFoodImage(item.productName)} onError={handleImageError} alt="" /></div>
                    <div className="home-shopping-info">
                      <h3>{item.productName}</h3>
                      <p><span>{item.quantity} {item.unit}</span><i aria-hidden="true">·</i><span>Añadido por {item.addedBy?.name || "un miembro"}</span></p>
                    </div>
                    <div className="home-shopping-actions">
                      <Button size="sm" className="home-buy-button" onClick={() => openBuyModal(item)} aria-label={`Anotar compra de ${item.productName}`}>
                        <Check size={16} /><span>Anotar compra</span>
                      </Button>
                      <Button size="icon" variant="ghost" className="home-delete-button" onClick={() => handleDeleteItem(item._id)} title={`Quitar ${item.productName}`} aria-label={`Quitar ${item.productName} de la lista`}>
                        <Trash2 size={17} />
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="home-empty-state">
                <span className="home-empty-icon"><ClipboardList size={25} /></span>
                <h3>La lista está al día</h3>
                <p>Añade lo que haga falta y aparecerá aquí para todos los miembros.</p>
                <Button variant="outline" onClick={() => setIsItemModalOpen(true)}><Plus size={16} /> Añadir primer artículo</Button>
              </div>
            )}
          </section>

          <aside className="home-panel home-recent-panel">
            <div className="home-recent-heading"><div><p className="home-panel-kicker">REGISTRO MANUAL</p><h2>Compras recientes</h2></div><button type="button" className="home-text-link" onClick={() => setActiveTab("history")}>Ver todo <ChevronRight size={15} /></button></div>
            {history.slice(0, 4).length ? (
              <div className="home-recent-list">
                {history.slice(0, 4).map((entry) => (
                  <div className="home-recent-row" key={entry._id}>
                    <span className="home-recent-check"><CircleCheck size={16} /></span>
                    <div className="home-recent-copy"><strong>{entry.productName}</strong><span>{entry.quantity} {entry.unit} · {entry.buyer?.name || "Miembro"}</span></div>
                    <time dateTime={entry.date}>{formatShortDate(entry.date)}</time>
                  </div>
                ))}
              </div>
            ) : (
              <div className="home-recent-empty"><History size={20} /><span>{historyLoaded ? "Las compras registradas aparecerán aquí." : "Cargando compras recientes…"}</span></div>
            )}
          </aside>
        </div>
      )}

      {activeTab === "inventory" && (
        <section className="home-panel home-inventory-panel animate-fade-in" role="tabpanel">
          <div className="home-panel-heading">
            <div><p className="home-panel-kicker">DESPENSA DE CASA</p><h2>Inventario</h2><p>Controla lo que hay y pide lo que está por terminarse.</p></div>
            <Button className="home-add-button" onClick={() => setIsProductModalOpen(true)}><Plus size={17} /> Nuevo producto</Button>
          </div>
          {inventory.length ? (
            <div className="home-inventory-grid">
              {inventory.map((prod) => {
                const isLow = Number(prod.stock) <= Number(prod.minStock);
                const fill = Math.min(100, Math.max(0, (Number(prod.stock) / Math.max(Number(prod.targetStock), 1)) * 100));
                return (
                  <article className={`home-inventory-card ${isLow ? "is-low" : ""}`} key={prod._id}>
                    <div className="home-inventory-card-top">
                      <div className="home-product-image"><img src={getFoodImage(prod.name)} onError={handleImageError} alt="" /></div>
                      <button type="button" className="home-product-title" onClick={() => handleEditProduct(prod)} title={`Editar ${prod.name}`}>{prod.name}<Edit2 size={14} /></button>
                      {isLow && <Badge variant="warning">Reponer</Badge>}
                    </div>
                    <label className="home-stock-label" htmlFor={`home-stock-${prod._id}`}>Cantidad disponible</label>
                    <div className="home-stock-value">
                      <input
                        id={`home-stock-${prod._id}`}
                        type="number"
                        min="0"
                        step="0.1"
                        defaultValue={prod.stock}
                        aria-label={`Cantidad disponible de ${prod.name}`}
                        onBlur={(e) => {
                          const val = parseFloat(e.target.value);
                          if (!isNaN(val) && val !== Number(prod.stock)) handleEditStock(prod, val);
                        }}
                        onKeyDown={(e) => { if (e.key === "Enter") e.target.blur(); }}
                      />
                      <span>{prod.unit}</span>
                    </div>
                    <div className="home-stock-meter" aria-label={`Stock ${Math.round(fill)} por ciento del objetivo`}><span style={{ width: `${fill}%` }} /></div>
                    <div className="home-stock-caption"><span>Mínimo {prod.minStock} {prod.unit}</span><span>Objetivo {prod.targetStock} {prod.unit}</span></div>
                    {isLow && <p className="home-stock-warning"><AlertCircle size={14} /> Faltan {Math.max(0, Number(prod.targetStock) - Number(prod.stock))} {prod.unit} para el objetivo</p>}
                    <div className="home-inventory-actions">
                      <Button
                        size="sm"
                        variant="outline"
                        className="home-order-button"
                        onClick={async () => {
                          try {
                            await apiFetch("/home/shopping-list", {
                              method: "POST", token: getToken(),
                              body: { productName: prod.name, quantity: Math.max(0.1, Number(prod.targetStock) - Number(prod.stock)), unit: prod.unit }
                            });
                            setActiveTab("list");
                          } catch (error) { alert(error.message); }
                        }}
                      ><ShoppingCart size={15} /> Añadir a lista</Button>
                      <Button size="icon" variant="ghost" className="home-delete-button" onClick={() => handleDeleteProduct(prod._id)} title={`Eliminar ${prod.name}`} aria-label={`Eliminar ${prod.name} del inventario`}><Trash2 size={16} /></Button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="home-empty-state">
              <span className="home-empty-icon home-empty-blue"><Package size={25} /></span>
              <h3>Empieza tu inventario</h3>
              <p>Guarda los productos que usáis con frecuencia y recibe avisos cuando toque reponer.</p>
              <Button variant="outline" onClick={() => setIsProductModalOpen(true)}><Plus size={16} /> Crear producto</Button>
            </div>
          )}
        </section>
      )}

      {activeTab === "history" && (
        <section className="home-panel home-history-panel animate-fade-in" role="tabpanel">
          <div className="home-panel-heading">
            <div><p className="home-panel-kicker">ACTIVIDAD DEL HOGAR</p><h2>Historial de compras</h2><p>Compras registradas manualmente por los miembros.</p></div>
          </div>
          {history.length ? (
            <div className="home-history-list">
              <div className="home-history-header"><span>Producto</span><span>Cantidad</span><span>Total</span><span>Compró</span><span>Fecha</span></div>
              {history.map((entry) => (
                <article className="home-history-row" key={entry._id}>
                  <div className="home-history-product"><span className="home-product-image"><img src={getFoodImage(entry.productName)} onError={handleImageError} alt="" /></span><strong>{entry.productName}</strong></div>
                  <span className="home-history-quantity">{entry.quantity} {entry.unit}</span>
                  <strong className="home-history-price">{formatCurrency(entry.price)}</strong>
                  <span className="home-history-buyer">{entry.buyer?.name || "Miembro"}</span>
                  <time dateTime={entry.date}>{new Date(entry.date).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" })}</time>
                </article>
              ))}
            </div>
          ) : (
            <div className="home-empty-state">
              <span className="home-empty-icon home-empty-blue"><History size={25} /></span>
              <h3>Aún no hay compras guardadas</h3>
              <p>Cuando alguien marque un artículo como comprado, aparecerá aquí con su cantidad, precio y fecha.</p>
            </div>
          )}
        </section>
      )}

      {/* Modals */}
      <Modal isOpen={isItemModalOpen} onClose={() => setIsItemModalOpen(false)} title="Añadir a la Lista">
        <form onSubmit={handleAddItem} style={{ display: "grid", gap: "1rem" }}>
          <div style={{ position: "relative" }}>
            <label style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--color-text-secondary)", marginLeft: "0.25rem", marginBottom: "0.25rem", display: "block" }}>Producto</label>
            <input 
              required 
              value={itemForm.productName} 
              onChange={e => handleProductInputChange(e.target.value)} 
              onFocus={() => itemForm.productName && setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
              style={{
                width: "100%",
                padding: "0.75rem 1rem",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--color-border)",
                fontSize: "1rem",
                outline: "none",
                backgroundColor: "var(--color-surface)",
                height: "50px"
              }}
            />
            {showSuggestions && suggestions.length > 0 && (
              <div style={{ 
                position: "absolute", 
                top: "100%", 
                left: 0, 
                right: 0, 
                backgroundColor: "var(--color-surface)", 
                border: "1px solid var(--color-border)", 
                borderRadius: "0 0 8px 8px", 
                zIndex: 10,
                maxHeight: "200px",
                overflowY: "auto",
                boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.1)"
              }}>
                {suggestions.map(s => (
                  <div 
                    key={s} 
                    onClick={() => selectSuggestion(s)}
                    style={{ 
                      padding: "0.75rem 1rem", 
                      cursor: "pointer", 
                      display: "flex", 
                      alignItems: "center", 
                      gap: "0.75rem",
                      borderBottom: "1px solid var(--color-border)",
                    }}
                    onMouseEnter={(e) => e.target.style.backgroundColor = "var(--color-surface-hover)"}
                    onMouseLeave={(e) => e.target.style.backgroundColor = "transparent"}
                  >
                    <img src={FOOD_IMAGES[s]} onError={handleImageError} alt={s} style={{ width: "32px", height: "32px", objectFit: "contain" }} />
                    <span style={{ textTransform: "capitalize" }}>{s}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: "1rem" }}>
            <Input label="Cantidad" type="number" required value={itemForm.quantity} onChange={e => setItemForm({...itemForm, quantity: e.target.value})} />
            <Input label="Unidad" required value={itemForm.unit} onChange={e => setItemForm({...itemForm, unit: e.target.value})} />
          </div>
          <Button type="submit">Añadir</Button>
        </form>
      </Modal>

      <Modal isOpen={isProductModalOpen} onClose={() => { setIsProductModalOpen(false); setProductForm({ name: "", category: "General", unit: "ud", stock: 0, targetStock: 1, minStock: 1, note: "" }); }} title={productForm.id ? "Editar Producto" : "Nuevo Producto"}>
        <form onSubmit={handleSaveProduct} style={{ display: "grid", gap: "1rem" }}>
          <div style={{ position: "relative" }}>
            <label style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--color-text-secondary)", marginLeft: "0.25rem", marginBottom: "0.25rem", display: "block" }}>Nombre</label>
            <input 
              required 
              value={productForm.name} 
              onChange={e => handleNewProductInputChange(e.target.value)} 
              onFocus={() => productForm.name && setShowProductSuggestions(true)}
              onBlur={() => setTimeout(() => setShowProductSuggestions(false), 200)}
              style={{
                width: "100%",
                padding: "0.75rem 1rem",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--color-border)",
                fontSize: "1rem",
                outline: "none",
                backgroundColor: "var(--color-surface)",
                height: "50px"
              }}
            />
            {showProductSuggestions && productSuggestions.length > 0 && (
              <div style={{ 
                position: "absolute", 
                top: "100%", 
                left: 0, 
                right: 0, 
                backgroundColor: "var(--color-surface)", 
                border: "1px solid var(--color-border)", 
                borderRadius: "0 0 8px 8px", 
                zIndex: 10,
                maxHeight: "200px",
                overflowY: "auto",
                boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.1)"
              }}>
                {productSuggestions.map(s => (
                  <div 
                    key={s} 
                    onClick={() => selectProductSuggestion(s)}
                    style={{ 
                      padding: "0.75rem 1rem", 
                      cursor: "pointer", 
                      display: "flex", 
                      alignItems: "center", 
                      gap: "0.75rem",
                      borderBottom: "1px solid var(--color-border)",
                    }}
                    onMouseEnter={(e) => e.target.style.backgroundColor = "var(--color-surface-hover)"}
                    onMouseLeave={(e) => e.target.style.backgroundColor = "transparent"}
                  >
                    <img src={FOOD_IMAGES[s]} onError={handleImageError} alt={s} style={{ width: "32px", height: "32px", objectFit: "contain" }} />
                    <span style={{ textTransform: "capitalize" }}>{s}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: "1rem" }}>
            <Input label="Stock Actual" type="number" required value={productForm.stock} onChange={e => setProductForm({...productForm, stock: e.target.value})} />
            <Input label="Unidad" required value={productForm.unit} onChange={e => setProductForm({...productForm, unit: e.target.value})} />
          </div>
          <div style={{ display: "flex", gap: "1rem" }}>
            <Input label="Stock Mínimo (Alerta)" type="number" required value={productForm.minStock} onChange={e => setProductForm({...productForm, minStock: e.target.value})} />
            <Input label="Stock Objetivo" type="number" required value={productForm.targetStock} onChange={e => setProductForm({...productForm, targetStock: e.target.value})} />
          </div>
          <Input label="Nota (Opcional)" value={productForm.note} onChange={e => setProductForm({...productForm, note: e.target.value})} />
          <Button type="submit">Guardar Producto</Button>
        </form>
      </Modal>

      <Modal isOpen={isBuyModalOpen} onClose={() => setIsBuyModalOpen(false)} title="Confirmar Compra">
        <form onSubmit={handleConfirmBuy} style={{ display: "grid", gap: "1rem" }}>
          <p style={{ color: "var(--color-text-secondary)", fontSize: "0.875rem" }}>
            Producto: <strong>{selectedItemToBuy?.productName}</strong>
          </p>
          
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
            <Input 
              label={`Cantidad (${selectedItemToBuy?.unit || "ud"})`}
              type="number" 
              step="0.01" 
              required
              value={buyForm.quantity} 
              onChange={e => setBuyForm({...buyForm, quantity: e.target.value})} 
            />
            <Input 
              label="Precio por Unidad ($)" 
              type="number" 
              step="0.01" 
              placeholder="0.00"
              value={buyForm.pricePerUnit} 
              onChange={e => setBuyForm({...buyForm, pricePerUnit: e.target.value})} 
            />
          </div>

          <div style={{ padding: "0.75rem", backgroundColor: "var(--color-surface-hover)", borderRadius: "var(--radius-sm)", textAlign: "right" }}>
            <span style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>Total Estimado: </span>
            <span style={{ fontWeight: "bold", fontSize: "1.1rem" }}>
              {formatCurrency((parseFloat(buyForm.quantity) || 0) * (parseFloat(buyForm.pricePerUnit) || 0))}
            </span>
          </div>

          <div style={{ display: "flex", gap: "1rem", marginTop: "0.5rem" }}>
            <Button type="button" variant="ghost" onClick={() => setIsBuyModalOpen(false)} style={{ flex: 1 }}>Cancelar</Button>
            <Button type="submit" style={{ flex: 1 }} isLoading={isBuying}>Confirmar</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={isLinkModalOpen} onClose={() => setIsLinkModalOpen(false)} title="Invitar Nuevo Miembro">
        <form onSubmit={handleSendRequest} style={{ display: "grid", gap: "1rem" }}>
          <p style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>
            Pide a tu familiar su ID de usuario (lo puede ver en su Perfil). Al enviar la solicitud, se unirá a este hogar y compartirá todo el inventario y listas.
          </p>
          <Input 
            label="ID de Usuario a Invitar" 
            required 
            value={linkForm.partnerId}
            onChange={(e) => setLinkForm({ partnerId: e.target.value })}
          />
          <Button type="submit">Enviar Solicitud</Button>
        </form>
      </Modal>

      <Modal isOpen={isNameModalOpen} onClose={() => setIsNameModalOpen(false)} title="Renombrar Hogar">
        <form onSubmit={handleUpdateName} style={{ display: "grid", gap: "1rem" }}>
          <Input 
            label="Nombre del Hogar" 
            required 
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <Button type="submit">Guardar</Button>
        </form>
      </Modal>
    </div>
  );
}
