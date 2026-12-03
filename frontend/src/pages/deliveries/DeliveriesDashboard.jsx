import { useState, useEffect, useMemo, useCallback } from "react";
import { apiFetch } from "../../lib/api";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { Input } from "../../components/ui/Input";
import { Badge } from "../../components/ui/Badge";
import { useCurrency } from "../../context/CurrencyContext";
import "./deliveries-dashboard.css";
import { 
  Briefcase, 
  Calendar as CalendarIcon, 
  CalendarDays,
  Plus, 
  Trash2, 
  Edit2, 
  ChevronLeft,
  ChevronRight,
  FileText,
  Lock,
  AlertTriangle,
  Save,
  Upload,
  Clock3,
  Moon,
  List,
  Building2
} from "lucide-react";

const COMPANY_COLORS = ["#45b8ff", "#ba8bff", "#ff8b72", "#f6b84a", "#39d6bb", "#f06ca8"];

function colorForCompany(companyId = "") {
  const hash = String(companyId).split("").reduce((total, char) => total + char.charCodeAt(0), 0);
  return COMPANY_COLORS[hash % COMPANY_COLORS.length];
}

const MONEY_PATTERN = /-?\d{1,3}(?:[.\s]\d{3})*(?:[,.]\d{1,2})?|-?\d+(?:[,.]\d{1,2})?/g;

function parsePayrollNumber(value) {
  const raw = String(value ?? "").trim().replace(/\s/g, "").replace(/[^\d.,-]/g, "");
  if (!raw) return null;
  const lastComma = raw.lastIndexOf(",");
  const lastDot = raw.lastIndexOf(".");
  let normalized = raw;

  if (lastComma > -1 && lastDot > -1) {
    normalized = lastComma > lastDot
      ? raw.replace(/\./g, "").replace(",", ".")
      : raw.replace(/,/g, "");
  } else if (lastComma > -1) {
    normalized = raw.replace(",", ".");
  } else {
    normalized = raw.replace(/\.(?=\d{3}(?:\.|$))/g, "");
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizePayrollText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function compactNumber(value) {
  if (!Number.isFinite(value)) return "";
  return Number(value.toFixed(2)).toString();
}

function lineValue(lines, keywordGroups, { max = 100000, min = 0 } = {}) {
  for (const line of lines) {
    const normalizedLine = normalizePayrollText(line);
    const matchesKeywords = keywordGroups.every((group) =>
      group.some((keyword) => normalizedLine.includes(keyword))
    );
    if (!matchesKeywords) continue;

    const values = Array.from(line.matchAll(MONEY_PATTERN))
      .map((match) => parsePayrollNumber(match[0]))
      .filter((number) => number !== null && number >= min && number <= max);

    if (values.length > 0) return values[values.length - 1];
  }
  return null;
}

function linePercent(lines, keywordGroups) {
  for (const line of lines) {
    const normalizedLine = normalizePayrollText(line);
    const matchesKeywords = keywordGroups.every((group) =>
      group.some((keyword) => normalizedLine.includes(keyword))
    );
    if (!matchesKeywords) continue;

    const match = line.match(/-?\d+(?:[,.]\d+)?\s*%/);
    if (!match) continue;
    const parsed = parsePayrollNumber(match[0]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function sumLinePercents(lines, keywordGroupsList) {
  let total = 0;
  let found = false;
  keywordGroupsList.forEach((keywordGroups) => {
    const value = linePercent(lines, keywordGroups);
    if (value === null) return;
    total += value;
    found = true;
  });
  return found ? Number(total.toFixed(2)) : null;
}

function lineAmount(lines, keywordGroups) {
  for (const line of lines) {
    const normalizedLine = normalizePayrollText(line);
    const matchesKeywords = keywordGroups.every((group) =>
      group.some((keyword) => normalizedLine.includes(keyword))
    );
    if (!matchesKeywords) continue;

    const euroMatches = Array.from(line.matchAll(/-?\d{1,3}(?:[.\s]\d{3})*(?:[,.]\d{1,2})?\s*€|-?\d+(?:[,.]\d{1,2})?\s*€/g));
    const values = euroMatches
      .map((match) => parsePayrollNumber(match[0]))
      .filter((number) => number !== null && number >= 0);
    if (values.length > 0) return values[values.length - 1];
  }
  return null;
}

function sumLineAmounts(lines, keywordGroupsList) {
  let total = 0;
  let found = false;
  keywordGroupsList.forEach((keywordGroups) => {
    const value = lineAmount(lines, keywordGroups);
    if (value === null) return;
    total += value;
    found = true;
  });
  return found ? Number(total.toFixed(2)) : null;
}

function inferCompanyNameFromFile(fileName) {
  return String(fileName || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\b(nomina|nómina|payroll|recibo|salario|salary)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function inferCompanyNameFromPayrollText(lines, fallback) {
  const companySuffix = /\b(?:s\.?\s*l\.?|s\.?\s*a\.?|slu|sl|sa|sll|coop)\b/i;
  for (const line of lines) {
    const cleaned = line
      .replace(/\b(trabajador|empresa|empleador)\b/gi, "")
      .replace(/\b(cif|dni|naf|domicilio|puesto|antiguedad)\b.*$/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length < 4 || !companySuffix.test(cleaned)) continue;
    return cleaned;
  }
  return fallback;
}

function inferPayrollFields(text, fileName) {
  const lines = String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const fallbackName = inferCompanyNameFromFile(fileName);
  const inferred = {
    name: inferCompanyNameFromPayrollText(lines, fallbackName),
    hourlyRateDefault: lineValue(lines, [["hora", "h."], ["normal", "ordinaria", "estandar"]], { max: 200 }),
    nightHourlyRateDefault: lineValue(lines, [["hora", "h.", "precio", "valor", "importe", "tarifa"], ["nocturn"]], { max: 200 }),
    deductions: {
      commonContingencies: linePercent(lines, [["contingencia"], ["comun"]]),
      unemploymentAccident: linePercent(lines, [["desempleo"]]),
      irpf: linePercent(lines, [["irpf"]]),
      other: sumLinePercents(lines, [
        [["mecanismo"], ["equidad"]],
        [["formacion"], ["profesional"]],
        [["otras", "otros"], ["deduccion", "deducciones"]]
      ])
    },
    supplements: {
      benefits: lineAmount(lines, [["beneficio", "beneficios"]]),
      agreementBonus: lineAmount(lines, [["plus"], ["convenio"]]),
      proratedPayments: lineAmount(lines, [["prorrata", "pagas"]]),
      voluntaryImprovement: lineAmount(lines, [["mejora"], ["voluntaria"]]),
      other: sumLineAmounts(lines, [
        [["plus"], ["festivo"]],
        [["hora", "horas"], ["extra", "extraordinaria"]],
        [["plus"], ["hora", "horas"], ["nocturn"]]
      ])
    }
  };

  if (inferred.hourlyRateDefault === null) {
    inferred.hourlyRateDefault = lineValue(lines, [["precio", "valor", "importe"], ["hora", "h."]], { max: 200 });
  }

  return inferred;
}

function hasUsefulPayrollText(text) {
  const normalized = normalizePayrollText(text);
  const keywords = ["irpf", "contingencia", "desempleo", "hora", "tarifa", "precio", "nocturn", "plus", "prorrata", "nomina"];
  return normalized.length > 120 && keywords.some((keyword) => normalized.includes(keyword));
}

async function extractPdfText(pdf) {
  const pages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const rows = new Map();

    content.items.forEach((item) => {
      const [, , , , x, y] = item.transform || [];
      const rowKey = Math.round(Number(y || 0) / 4) * 4;
      if (!rows.has(rowKey)) rows.set(rowKey, []);
      rows.get(rowKey).push({ x: Number(x || 0), text: item.str });
    });

    const pageText = Array.from(rows.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([, items]) => items
        .sort((a, b) => a.x - b.x)
        .map((item) => item.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()
      )
      .filter(Boolean)
      .join("\n");

    pages.push(pageText);
  }
  return pages.join("\n");
}

async function extractPdfTextWithOcr(pdf, onProgress) {
  const { createWorker } = await import("tesseract.js");
  onProgress?.("PDF sin texto claro. Aplicando OCR...");
  const worker = await createWorker("spa+eng", 1, {
    logger: (message) => {
      if (message.status === "recognizing text") {
        onProgress?.(`Reconociendo nómina... ${Math.round((message.progress || 0) * 100)}%`);
      }
    }
  });

  try {
    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      onProgress?.(`Analizando página ${pageNumber} de ${pdf.numPages}...`);
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 2.2 });
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      canvas.width = viewport.width;
      canvas.height = viewport.height;

      await page.render({ canvasContext: context, viewport }).promise;
      const { data } = await worker.recognize(canvas);
      pages.push(data.text || "");
    }
    return pages.join("\n");
  } finally {
    await worker.terminate();
  }
}

async function extractImageText(file, onProgress) {
  const { createWorker } = await import("tesseract.js");
  onProgress?.("Aplicando OCR a la imagen...");
  const worker = await createWorker("spa+eng", 1, {
    logger: (message) => {
      if (message.status === "recognizing text") {
        onProgress?.(`Reconociendo nómina... ${Math.round((message.progress || 0) * 100)}%`);
      }
    }
  });
  const url = URL.createObjectURL(file);

  try {
    const { data } = await worker.recognize(url);
    return data.text || "";
  } finally {
    URL.revokeObjectURL(url);
    await worker.terminate();
  }
}

async function extractPayrollText(file, onProgress) {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    const pdfjsLib = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.mjs?url");
    pdfjsLib.GlobalWorkerOptions.workerSrc = worker.default;

    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    onProgress?.("Leyendo texto del PDF...");
    const text = await extractPdfText(pdf);
    if (hasUsefulPayrollText(text)) return text;
    return extractPdfTextWithOcr(pdf, onProgress);
  }

  if (file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name)) {
    return extractImageText(file, onProgress);
  }

  if (file.type.startsWith("text/") || /\.(txt|csv)$/i.test(file.name)) {
    return file.text();
  }

  throw new Error("Formato no compatible. Usa PDF, imagen o TXT.");
}

export default function DeliveriesDashboard() {
  const { formatCurrency } = useCurrency();
  const [stats, setStats] = useState(null);
  const [entries, setEntries] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [loading, setLoading] = useState(true);
  
  // Calendar State
  const [currentDate, setCurrentDate] = useState(new Date()); // For month navigation
  const [selectedDate, setSelectedDate] = useState(() => {
    const now = new Date();
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  }); // Selected specific day (UTC midnight)

  // Closing State
  const [isMonthClosed, setIsMonthClosed] = useState(false);
  const [isUnlockModalOpen, setIsUnlockModalOpen] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState("");

  // Modal State
  const [isCompanyModalOpen, setIsCompanyModalOpen] = useState(false);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [isSummaryModalOpen, setIsSummaryModalOpen] = useState(false);
  const [isReceiptsModalOpen, setIsReceiptsModalOpen] = useState(false);

  const [receiptDrafts, setReceiptDrafts] = useState({});
  const [extraReceiptEnabled, setExtraReceiptEnabled] = useState({});
  const [savingCompanyId, setSavingCompanyId] = useState(null);
  const [viewMode, setViewMode] = useState("calendar");
  const [editingEntryId, setEditingEntryId] = useState(null);
  const [savingEntry, setSavingEntry] = useState(false);
  
  // Form State
  const [entryForm, setEntryForm] = useState({
    companyId: "",
    normalHours: "",
    nightHours: "",
    notes: ""
  });

  const [companyFormMode, setCompanyFormMode] = useState("simple");
  const [payrollImportStatus, setPayrollImportStatus] = useState({ type: "idle", message: "" });

  const [companyForm, setCompanyForm] = useState({
    id: null,
    name: "",
    hourlyRateDefault: "",
    nightHourlyRateDefault: "",
    description: "",
    deductions: {
      commonContingencies: 4.85,
      unemploymentAccident: 1.65,
      irpf: 20.0,
      other: 0,
      otherConcept: ""
    },
    supplements: {
      benefits: 0,
      agreementBonus: 0,
      proratedPayments: 0,
      voluntaryImprovement: 0,
      other: 0
    },
    limitRule: {
      enabled: false,
      amount: 1600
    }
  });

  // Initial Load (removed to prevent duplicate with currentDate effect)

  const formatReceiptDraft = (value) => {
    if (value === undefined || value === null || value === "") return "";
    const parsed = Number(String(value).trim().replace(/\./g, "").replace(",", "."));
    if (Number.isFinite(parsed) && parsed === 0) return "";
    if (!Number.isFinite(parsed)) return "";
    return new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 }).format(parsed);
  };

  const formatMoneyInput = (value) => {
    const raw = String(value ?? "").replace(/[^\d.,]/g, "");
    if (!raw) return "";

    const lastComma = raw.lastIndexOf(",");
    const lastDot = raw.lastIndexOf(".");
    const sepIndex = Math.max(lastComma, lastDot);
    const hasDecimal = sepIndex >= 0 && raw.slice(sepIndex + 1).replace(/\D/g, "").length <= 2;

    const integerDigits = (hasDecimal ? raw.slice(0, sepIndex) : raw)
      .replace(/\D/g, "")
      .replace(/^0+(?=\d)/, "");
    const decimalDigits = hasDecimal ? raw.slice(sepIndex + 1).replace(/\D/g, "").slice(0, 2) : "";
    const groupedInteger = integerDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");

    return hasDecimal ? `${groupedInteger || "0"},${decimalDigits}` : groupedInteger;
  };

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      // Use UTC dates to match backend storage (which saves YYYY-MM-DD as UTC midnight)
      const year = currentDate.getFullYear();
      const month = currentDate.getMonth();
      
      // Start of month in UTC
      const from = new Date(Date.UTC(year, month, 1)).toISOString();
      // End of month in UTC (last millisecond of the month)
      const to = new Date(Date.UTC(year, month + 1, 0, 23, 59, 59, 999)).toISOString();

      const [statsRes, entriesRes, bankRes, receiptsRes] = await Promise.all([
        apiFetch(`/work-entries/stats?from=${from}&to=${to}&syncRates=1`),
        apiFetch(`/work-entries?from=${from}&to=${to}&syncRates=1`),
        apiFetch(`/bank?month=${month + 1}&year=${year}`), // Check if month is closed
        apiFetch(`/income-receipts?month=${month + 1}&year=${year}`)
      ]);

      setStats(statsRes.data);
      setEntries(entriesRes.data);
      setReceipts(receiptsRes.data || []);

      setReceiptDrafts((prev) => {
        const next = { ...prev };
        (receiptsRes.data || []).forEach((r) => {
          const cid = r.company?._id || r.company;
          if (!cid) return;
          const key = String(cid);
          if (next[key] === undefined) {
            next[key] = {
              payroll: formatReceiptDraft(r.payrollAmount ?? r.amountReceived),
              extra: formatReceiptDraft(r.extraAmount)
            };
          }
        });
        return next;
      });

      setExtraReceiptEnabled((prev) => {
        const next = { ...prev };
        (receiptsRes.data || []).forEach((r) => {
          const cid = r.company?._id || r.company;
          if (!cid) return;
          const key = String(cid);
          if (next[key] === undefined && Number(r.extraAmount || 0) > 0) {
            next[key] = true;
          }
        });
        return next;
      });
      
      // Check closing status
      const isClosed = bankRes.data?.closings?.some(c => c.month === month + 1 && c.year === year);
      setIsMonthClosed(!!isClosed);

    } catch (error) {
      console.error("Error loading data:", error);
    } finally {
      setLoading(false);
    }
  }, [currentDate]);


  const fetchCompanies = useCallback(async () => {
    try {
      const year = currentDate.getFullYear();
      const month = currentDate.getMonth();
      const res = await apiFetch(`/companies?month=${month + 1}&year=${year}`);
      setCompanies(res.data);
    } catch (error) {
      console.error("Error loading companies:", error);
    }
  }, [currentDate]);

  useEffect(() => {
    fetchData();
    fetchCompanies();
  }, [fetchCompanies, fetchData]);

  const handleCreateEntry = async (e) => {
    e.preventDefault();
    const normalHours = Number(entryForm.normalHours || 0);
    const nightHours = Number(entryForm.nightHours || 0);
    const hours = Number((normalHours + nightHours).toFixed(2));
    if (hours < 0.1 || hours > 24) {
      alert("Introduce entre 0,1 y 24 horas en total.");
      return;
    }

    setSavingEntry(true);
    try {
      await apiFetch(editingEntryId ? `/work-entries/${editingEntryId}` : "/work-entries", {
        method: editingEntryId ? "PATCH" : "POST",
        body: {
          companyId: entryForm.companyId,
          normalHours,
          nightHours,
          hours,
          notes: entryForm.notes,
          date: ymdUTC(selectedDate)
        }
      });

      setEntryForm({
        companyId: "",
        normalHours: "",
        nightHours: "",
        notes: ""
      });
      setEditingEntryId(null);
      setIsDetailsModalOpen(false);
      await fetchData();
    } catch (error) {
      alert(error.message);
    } finally {
      setSavingEntry(false);
    }
  };

  const startNewEntry = (date = selectedDate) => {
    setSelectedDate(date);
    setEditingEntryId(null);
    setEntryForm({
      companyId: companies[0]?._id || "",
      normalHours: "",
      nightHours: "",
      notes: ""
    });
    setIsDetailsModalOpen(true);
  };

  const startEditingEntry = (entry) => {
    const date = new Date(entry.date);
    setSelectedDate(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())));
    setEditingEntryId(entry._id);
    setEntryForm({
      companyId: entry.company?._id || entry.company || "",
      normalHours: String(entry.normalHours ?? entry.hours ?? ""),
      nightHours: String(entry.nightHours ?? ""),
      notes: entry.notes || ""
    });
    setIsDetailsModalOpen(true);
  };

  const changeMonth = (delta) => {
    const next = new Date(currentDate.getFullYear(), currentDate.getMonth() + delta, 1);
    setCurrentDate(next);
    setSelectedDate(new Date(Date.UTC(next.getFullYear(), next.getMonth(), 1)));
  };

  const handleDelete = async (id) => {
    // Eliminar confirmación: if (!window.confirm("¿Eliminar registro?")) return;
    try {
      await apiFetch(`/work-entries/${id}`, { method: "DELETE" });
      fetchData();
    } catch (e) {
      alert(e.message);
    }
  };

  const handlePayrollUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      setPayrollImportStatus({ type: "loading", message: "Leyendo nómina..." });
      const text = await extractPayrollText(file, (message) => {
        setPayrollImportStatus({ type: "loading", message });
      });
      const inferred = inferPayrollFields(text, file.name);
      const detected = [
        inferred.name ? "empresa" : null,
        inferred.hourlyRateDefault !== null ? "hora normal" : null,
        inferred.nightHourlyRateDefault !== null ? "hora nocturna" : null,
        ...Object.entries(inferred.deductions)
          .filter(([, value]) => value !== null)
          .map(([key]) => key === "irpf" ? "IRPF" : "deducciones"),
        ...Object.entries(inferred.supplements)
          .filter(([, value]) => value !== null)
          .map(([key]) => key === "other" ? "extras" : "complementos")
      ].filter(Boolean);

      setCompanyFormMode("complete");
      setCompanyForm((prev) => {
        const next = {
          ...prev,
          name: prev.name || inferred.name,
          deductions: { ...prev.deductions },
          supplements: { ...prev.supplements }
        };

        if (inferred.hourlyRateDefault !== null) {
          next.hourlyRateDefault = compactNumber(inferred.hourlyRateDefault);
        }
        if (inferred.nightHourlyRateDefault !== null) {
          next.nightHourlyRateDefault = compactNumber(inferred.nightHourlyRateDefault);
        }

        Object.entries(inferred.deductions).forEach(([key, value]) => {
          if (value === null) return;
          next.deductions[key] = value;
        });

        Object.entries(inferred.supplements).forEach(([key, value]) => {
          if (value === null) return;
          next.supplements[key] = value;
        });

        return next;
      });

      const uniqueDetected = Array.from(new Set(detected));
      setPayrollImportStatus({
        type: uniqueDetected.length > 0 ? "success" : "warning",
        message: uniqueDetected.length > 0
          ? `Datos detectados: ${uniqueDetected.join(", ")}.`
          : "No se detectaron importes claros; revisa la nómina o introduce los datos manualmente."
      });
    } catch (error) {
      setPayrollImportStatus({ type: "error", message: error.message || "No se pudo leer la nómina." });
    } finally {
      event.target.value = "";
    }
  };

  // --- Company Management Handlers (Same as before) ---
  const handleSaveCompany = async (e) => {
    e.preventDefault();
    try {
      const isEdit = !!companyForm.id;
      const year = currentDate.getFullYear();
      const month = currentDate.getMonth();
      const url = isEdit 
        ? `/companies/${companyForm.id}?month=${month + 1}&year=${year}` 
        : `/companies`;
      const method = isEdit ? "PATCH" : "POST";

      const isSimpleCreate = !isEdit && companyFormMode === "simple";
      const payload = isSimpleCreate ? {
        name: companyForm.name.trim(),
        hourlyRateDefault: 0,
        nightHourlyRateDefault: 0,
        description: "",
        deductions: {
          commonContingencies: 0,
          unemploymentAccident: 0,
          irpf: 0,
          other: 0,
          otherConcept: ""
        },
        supplements: {
          benefits: 0,
          agreementBonus: 0,
          proratedPayments: 0,
          voluntaryImprovement: 0,
          other: 0
        },
        limitRule: {
          enabled: false,
          amount: 0
        }
      } : {
        name: companyForm.name,
        hourlyRateDefault: companyForm.hourlyRateDefault,
        nightHourlyRateDefault: companyForm.nightHourlyRateDefault,
        description: companyForm.description,
        deductions: companyForm.deductions,
        supplements: companyForm.supplements,
        limitRule: companyForm.limitRule
      };

      await apiFetch(url, { method, body: payload });

      setIsCompanyModalOpen(false);
      resetCompanyForm();
      fetchCompanies();
      fetchData(); // Recargar los registros para reflejar el nuevo precio/hora
    } catch (error) {
      alert(error.message);
    }
  };

  const resetCompanyForm = () => {
    setCompanyForm({
      id: null,
      name: "",
      hourlyRateDefault: "",
      nightHourlyRateDefault: "",
      description: "",
      deductions: {
        commonContingencies: 4.85,
        unemploymentAccident: 1.65,
        irpf: 20.0,
        other: 0,
        otherConcept: ""
      },
      supplements: {
        benefits: 0,
        agreementBonus: 0,
        proratedPayments: 0,
        voluntaryImprovement: 0,
        other: 0
      },
      limitRule: {
        enabled: false,
        amount: 1600
      }
    });
    setCompanyFormMode("simple");
    setPayrollImportStatus({ type: "idle", message: "" });
  };

  const handleEditCompany = (company) => {
    setCompanyFormMode("complete");
    setPayrollImportStatus({ type: "idle", message: "" });
    setCompanyForm({
      id: company._id,
      name: company.name,
      hourlyRateDefault: company.hourlyRateDefault,
      nightHourlyRateDefault: company.nightHourlyRateDefault ?? "",
      description: company.description || "",
      deductions: {
        commonContingencies: company.deductions?.commonContingencies ?? 4.85,
        unemploymentAccident: company.deductions?.unemploymentAccident ?? 1.65,
        irpf: company.deductions?.irpf ?? 20.0,
        other: company.deductions?.other ?? 0,
        otherConcept: company.deductions?.otherConcept || ""
      },
      supplements: {
        benefits: company.supplements?.benefits ?? 0,
        agreementBonus: company.supplements?.agreementBonus ?? 0,
        proratedPayments: company.supplements?.proratedPayments ?? 0,
        voluntaryImprovement: company.supplements?.voluntaryImprovement ?? 0,
        other: company.supplements?.other ?? 0
      },
      limitRule: {
        enabled: company.limitRule?.enabled ?? false,
        amount: company.limitRule?.amount ?? 1600
      }
    });
    setIsCompanyModalOpen(true);
  };

  const handleDeleteCompany = async (id) => {
    if (!window.confirm("¿Eliminar empresa?")) return;
    try {
      await apiFetch(`/companies/${id}`, { method: "DELETE" });
      fetchCompanies();
    } catch (error) {
      alert(error.message);
    }
  };

    const ymdUTC = (d) => {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, "0");
      const day = String(d.getUTCDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };

    // Filter entries for the selected date
    const selectedDateEntries = useMemo(() => {
      const selectedKey = ymdUTC(selectedDate);
      return entries.filter(e => ymdUTC(new Date(e.date)) === selectedKey);
    }, [entries, selectedDate]);

    // Calendar Generation
    const calendarDays = useMemo(() => {
      const year = currentDate.getFullYear();
      const month = currentDate.getMonth();
      const firstDay = new Date(Date.UTC(year, month, 1));
      const lastDay = new Date(Date.UTC(year, month + 1, 0));
      
      const days = [];
      
      // Fill previous month days (Lunes = 1, Domingo = 0 en getDay())
      // Queremos que la semana empiece en Lunes
      // getDay(): Dom=0, Lun=1, Mar=2...
      // Si es Lunes(1), padding=0. Si es Domingo(0), padding=6.
      let startPadding = firstDay.getDay() - 1;
      if (startPadding === -1) startPadding = 6;
      
      for (let i = 0; i < startPadding; i++) {
        days.push(null);
      }
      
      // Fill current month days
      for (let i = 1; i <= lastDay.getUTCDate(); i++) {
        days.push(new Date(Date.UTC(year, month, i)));
      }
      
      return days;
    }, [currentDate]);

  const handleUnlockMonth = async (e) => {
    e.preventDefault();
    try {
      await apiFetch("/bank/open", {
        method: "POST",
        body: { 
          month: currentDate.getMonth() + 1, 
          year: currentDate.getFullYear(),
          password: unlockPassword
        }
      });
      setIsUnlockModalOpen(false);
      setUnlockPassword("");
      fetchData(); // Refresh
    } catch (e) {
      alert(e.message);
    }
  };

  const totalReceivedThisMonth = useMemo(() => {
    return (receipts || []).reduce((sum, r) => sum + Number(r.amountReceived || 0), 0);
  }, [receipts]);

  const parseMoneyDraft = (value) => {
    const raw = String(value ?? "").trim().replace(/[^\d.,]/g, "");
    if (!raw) return 0;
    const parsed = raw.includes(",")
      ? Number(raw.replace(/\./g, "").replace(",", "."))
      : Number(raw.replace(/\.(?=\d{3}(?:\.|$))/g, ""));
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  };

  const avgHoursPerWorkedDay = useMemo(() => {
    const days = new Set();
    (entries || []).forEach((e) => {
      const d = new Date(e.date);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      days.add(key);
    });
    const workedDays = Math.max(1, days.size);
    const totalHours = Number(stats?.totalHours || 0);
    return totalHours / workedDays;
  }, [entries, stats]);

  const normalHoursThisMonth = useMemo(() => entries.reduce(
    (sum, entry) => sum + Number(entry.normalHours ?? entry.hours ?? 0), 0
  ), [entries]);
  const nightHoursThisMonth = useMemo(() => entries.reduce(
    (sum, entry) => sum + Number(entry.nightHours || 0), 0
  ), [entries]);
  const workedDaysThisMonth = useMemo(() => new Set(entries.map((entry) => ymdUTC(new Date(entry.date)))).size, [entries]);
  const monthlyEstimate = useMemo(() => entries.reduce((sum, entry) => sum + Number(entry.total || 0), 0), [entries]);
  const formCompany = companies.find((company) => String(company._id) === String(entryForm.companyId));
  const formEstimate = Number((
    Number(entryForm.normalHours || 0) * Number(formCompany?.hourlyRateDefault || 0) +
    Number(entryForm.nightHours || 0) * Number(formCompany?.nightHourlyRateDefault || 0)
  ).toFixed(2));

  const saveReceipt = async (companyId) => {
    setSavingCompanyId(companyId);
    try {
      const year = currentDate.getFullYear();
      const month = currentDate.getMonth() + 1;
      const draft = receiptDrafts[String(companyId)] || {};
      const isExtraEnabled = !!extraReceiptEnabled[String(companyId)];
      await apiFetch("/income-receipts", {
        method: "POST",
        body: {
          companyId,
          year,
          month,
          payrollAmount: parseMoneyDraft(draft.payroll),
          extraAmount: isExtraEnabled ? parseMoneyDraft(draft.extra) : 0
        }
      });
      await fetchData();
    } catch (e) {
      alert(e.message || "Error al guardar el cobro");
    } finally {
      setSavingCompanyId(null);
    }
  };

  return (
    <div className="hours-page animate-fade-in">
      <header className="hours-header">
        <div className="hours-title-group">
          <div className="hours-title-icon"><Briefcase size={23} /></div>
          <div>
            <p className="hours-eyebrow">JORNADAS Y COBROS</p>
            <h1>Mis horas</h1>
            <p className="hours-subtitle">Registra tus jornadas y consulta lo generado.</p>
          </div>
        </div>
        <div className="hours-month-nav" aria-label="Cambiar mes">
          <button type="button" title="Mes anterior" aria-label="Mes anterior" onClick={() => changeMonth(-1)}><ChevronLeft size={19} /></button>
          <span>{currentDate.toLocaleDateString("es-ES", { month: "long", year: "numeric" })}</span>
          <button type="button" title="Mes siguiente" aria-label="Mes siguiente" onClick={() => changeMonth(1)}><ChevronRight size={19} /></button>
        </div>
      </header>

      <div className="hours-toolbar">
        <div className="hours-toolbar-actions">
          {isMonthClosed && (
            <Button variant="outline" size="sm" onClick={() => setIsUnlockModalOpen(true)} className="hours-unlock-button">
              <Lock size={16} /> Mes cerrado
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => { resetCompanyForm(); setIsCompanyModalOpen(true); }}>
            <Building2 size={16} /> Empresas
          </Button>
          <Button variant="outline" size="sm" onClick={() => setIsReceiptsModalOpen(true)}>
            <Save size={16} /> Cobros
          </Button>
          <Button variant="outline" size="sm" onClick={() => setIsSummaryModalOpen(true)}>
            <FileText size={16} /> Resumen
          </Button>
        </div>
        <Button onClick={() => startNewEntry()} disabled={isMonthClosed || companies.length === 0}>
          <Plus size={18} /> Añadir horas
        </Button>
      </div>

      {isMonthClosed && (
        <div className="hours-locked-notice"><Lock size={16} /> Este mes está cerrado. Desbloquéalo para editar jornadas.</div>
      )}

      <section className="hours-metrics" aria-label="Resumen del mes">
        <article className="hours-metric hours-metric-blue">
          <span>Horas registradas</span>
          <strong>{Number(stats?.totalHours || 0).toFixed(1)}<small> h</small></strong>
          <em><Clock3 size={14} /> {normalHoursThisMonth.toFixed(1)} h normal · <Moon size={12} /> {nightHoursThisMonth.toFixed(1)} h noche</em>
        </article>
        <article className="hours-metric hours-metric-violet">
          <span>Días trabajados</span>
          <strong>{workedDaysThisMonth}</strong>
          <em>Media de {avgHoursPerWorkedDay.toFixed(1)} h por día</em>
        </article>
        <article className="hours-metric hours-metric-amber">
          <span>Generado estimado</span>
          <strong>{formatCurrency(monthlyEstimate)}</strong>
          <em>Bruto estimado según tarifas</em>
        </article>
        <article className="hours-metric hours-metric-coral">
          <span>Cobrado</span>
          <strong>{formatCurrency(totalReceivedThisMonth)}</strong>
          <em>Importe real guardado en Banco</em>
        </article>
      </section>

      <div className="hours-view-row">
        <div className="hours-view-tabs" role="tablist" aria-label="Vista de jornadas">
          <button type="button" role="tab" aria-selected={viewMode === "calendar"} className={viewMode === "calendar" ? "active" : ""} onClick={() => setViewMode("calendar")}>
            <CalendarDays size={17} /> Calendario
          </button>
          <button type="button" role="tab" aria-selected={viewMode === "list"} className={viewMode === "list" ? "active" : ""} onClick={() => setViewMode("list")}>
            <List size={17} /> Registros <span>{entries.length}</span>
          </button>
        </div>
        <div className="hours-company-legend">
          {companies.map((company) => (
            <span key={company._id}><i style={{ backgroundColor: colorForCompany(company._id) }} />{company.name}</span>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="hours-loading">Cargando tus jornadas…</div>
      ) : viewMode === "calendar" ? (
        <>
          <section className="hours-calendar-panel">
            <div className="hours-panel-heading">
              <div><CalendarIcon size={18} /><h2>Calendario mensual</h2></div>
              <span>{entries.length} {entries.length === 1 ? "registro" : "registros"}</span>
            </div>
            <div className="hours-weekdays">
              {["L", "M", "X", "J", "V", "S", "D"].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}
            </div>
            <div className="hours-calendar-grid">
              {calendarDays.map((day, index) => {
                if (!day) return <div key={`empty-${index}`} className="hours-calendar-empty" />;
                const dayKey = ymdUTC(day);
                const isSelected = dayKey === ymdUTC(selectedDate);
                const now = new Date();
                const isToday = dayKey === ymdUTC(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
                const dayEntries = entries.filter((entry) => ymdUTC(new Date(entry.date)) === dayKey);
                const dayHours = dayEntries.reduce((sum, entry) => sum + Number(entry.hours || 0), 0);
                const dayColors = [...new Set(dayEntries.map((entry) => colorForCompany(entry.company?._id || entry.company)))].slice(0, 3);
                return (
                  <button
                    type="button"
                    key={dayKey}
                    aria-label={`${day.getUTCDate()} ${currentDate.toLocaleDateString("es-ES", { month: "long" })}${dayEntries.length ? `, ${dayHours.toFixed(1)} horas` : ""}`}
                    aria-pressed={isSelected}
                    className={`hours-calendar-day${isSelected ? " selected" : ""}${isToday ? " today" : ""}${dayEntries.length ? " has-entries" : ""}`}
                    onClick={() => setSelectedDate(day)}
                  >
                    <span className="hours-day-number">{day.getUTCDate()}</span>
                    {dayEntries.length > 0 && <span className="hours-day-total">{dayHours.toFixed(1)} h</span>}
                    <span className="hours-day-dots">{dayColors.map((color) => <i key={color} style={{ backgroundColor: color }} />)}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="hours-selected-day">
            <div className="hours-selected-heading">
              <div>
                <p className="hours-eyebrow">DÍA SELECCIONADO</p>
                <h2>{selectedDate.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" })}</h2>
              </div>
              <Button variant="outline" size="sm" onClick={() => startNewEntry(selectedDate)} disabled={isMonthClosed || companies.length === 0}>
                <Plus size={16} /> Añadir jornada
              </Button>
            </div>
            {selectedDateEntries.length ? (
              <div className="hours-entry-list">
                {selectedDateEntries.map((entry) => {
                  const companyId = entry.company?._id || entry.company;
                  const color = colorForCompany(companyId);
                  return (
                    <article className="hours-entry-row" key={entry._id} style={{ "--company-color": color }}>
                      <span className="hours-entry-color" />
                      <div className="hours-entry-company"><strong>{entry.company?.name || "Empresa"}</strong>{entry.notes && <span>{entry.notes}</span>}</div>
                      <div className="hours-entry-breakdown"><span>{Number(entry.normalHours ?? entry.hours ?? 0).toFixed(1)} h normales</span><span>{Number(entry.nightHours || 0).toFixed(1)} h nocturnas</span></div>
                      <div className="hours-entry-total"><strong>{Number(entry.hours || 0).toFixed(1)} h</strong><span>estimado {formatCurrency(Number(entry.total || 0))}</span></div>
                      <div className="hours-entry-actions">
                        <button type="button" title="Editar jornada" aria-label="Editar jornada" disabled={isMonthClosed} onClick={() => startEditingEntry(entry)}><Edit2 size={16} /></button>
                        <button type="button" title="Eliminar jornada" aria-label="Eliminar jornada" disabled={isMonthClosed} onClick={() => handleDelete(entry._id)}><Trash2 size={16} /></button>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="hours-empty-day"><CalendarDays size={22} /><span>No hay horas registradas este día.</span></div>
            )}
          </section>
        </>
      ) : (
        <section className="hours-list-panel">
          <div className="hours-panel-heading">
            <div><List size={18} /><h2>Jornadas del mes</h2></div>
            <span>{entries.length} {entries.length === 1 ? "registro" : "registros"}</span>
          </div>
          {entries.length ? (
            <div className="hours-entry-list">
              {entries.map((entry) => {
                const companyId = entry.company?._id || entry.company;
                const color = colorForCompany(companyId);
                return (
                  <article className="hours-entry-row" key={entry._id} style={{ "--company-color": color }}>
                    <span className="hours-entry-color" />
                    <div className="hours-entry-company"><strong>{entry.company?.name || "Empresa"}</strong><span>{new Date(entry.date).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short" })}{entry.notes ? ` · ${entry.notes}` : ""}</span></div>
                    <div className="hours-entry-breakdown"><span>{Number(entry.normalHours ?? entry.hours ?? 0).toFixed(1)} h normales</span><span>{Number(entry.nightHours || 0).toFixed(1)} h nocturnas</span></div>
                    <div className="hours-entry-total"><strong>{Number(entry.hours || 0).toFixed(1)} h</strong><span>estimado {formatCurrency(Number(entry.total || 0))}</span></div>
                    <div className="hours-entry-actions">
                      <button type="button" title="Editar jornada" aria-label="Editar jornada" disabled={isMonthClosed} onClick={() => startEditingEntry(entry)}><Edit2 size={16} /></button>
                      <button type="button" title="Eliminar jornada" aria-label="Eliminar jornada" disabled={isMonthClosed} onClick={() => handleDelete(entry._id)}><Trash2 size={16} /></button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="hours-empty-day"><CalendarDays size={22} /><span>Aún no hay jornadas este mes.</span></div>
          )}
        </section>
      )}

      {/* Summary Modal */}
      <Modal
        isOpen={isSummaryModalOpen}
        onClose={() => setIsSummaryModalOpen(false)}
        title="Resumen de jornadas"
      >
        <div className="hours-summary-modal">
          <div><span>Horas normales</span><strong>{normalHoursThisMonth.toFixed(1)} h</strong></div>
          <div><span>Horas nocturnas</span><strong>{nightHoursThisMonth.toFixed(1)} h</strong></div>
          <div><span>Generado estimado</span><strong>{formatCurrency(monthlyEstimate)}</strong></div>
          <div><span>Cobrado y enviado a Banco</span><strong>{formatCurrency(totalReceivedThisMonth)}</strong></div>
          {companies.map((company) => {
            const companyEntries = entries.filter((entry) => String(entry.company?._id || entry.company) === String(company._id));
            if (!companyEntries.length) return null;
            const companyHours = companyEntries.reduce((sum, entry) => sum + Number(entry.hours || 0), 0);
            const companyEstimated = companyEntries.reduce((sum, entry) => sum + Number(entry.total || 0), 0);
            return <div key={company._id}><span>{company.name} · {companyHours.toFixed(1)} h</span><strong>{formatCurrency(companyEstimated)}</strong></div>;
          })}
          <p>El importe generado es una estimación bruta según las tarifas configuradas. El cobro real se registra por separado.</p>
        </div>
      </Modal>

      {/* Receipts Modal */}
      <Modal
        isOpen={isReceiptsModalOpen}
        onClose={() => setIsReceiptsModalOpen(false)}
        title="Cobros del mes (guardar envia a Banco)"
      >
        <div style={{ display: "grid", gap: "0.75rem" }}>
          {companies.length === 0 ? (
            <div style={{ color: "var(--color-text-secondary)" }}>No tienes empresas creadas.</div>
          ) : (
            companies.map((c) => {
              const cid = String(c._id);
              const draft = receiptDrafts[cid] || { payroll: "", extra: "" };
              const payrollValue = draft.payroll ?? "";
              const extraValue = draft.extra ?? "";
              const isExtraEnabled = !!extraReceiptEnabled[cid];
              const totalDraft = parseMoneyDraft(payrollValue) + (isExtraEnabled ? parseMoneyDraft(extraValue) : 0);
              return (
                <div key={cid} style={{ display: "grid", gap: "0.75rem", padding: "0.85rem", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", background: "var(--color-surface)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
                    <div style={{ fontWeight: 800, minWidth: 0 }}>{c.name}</div>
                    <div style={{ color: "var(--color-success)", fontWeight: 800, whiteSpace: "nowrap" }}>
                      {formatCurrency(totalDraft)}
                    </div>
                  </div>

                  <label style={{ display: "grid", gap: "0.35rem" }}>
                    <span style={{ color: "var(--color-text-secondary)", fontSize: "0.82rem", fontWeight: 700 }}>Nómina</span>
                    <input
                      value={payrollValue}
                      onChange={(e) => setReceiptDrafts((prev) => ({
                        ...prev,
                        [cid]: { ...(prev[cid] || {}), payroll: formatMoneyInput(e.target.value) }
                      }))}
                      inputMode="decimal"
                      placeholder=""
                      style={{
                        width: "100%",
                        padding: "0.6rem 0.75rem",
                        borderRadius: "var(--radius-sm)",
                        border: "1px solid var(--color-border)",
                        background: "rgba(15, 23, 42, 0.18)",
                        color: "var(--color-text)"
                      }}
                    />
                  </label>

                  {isExtraEnabled ? (
                    <label style={{ display: "grid", gap: "0.35rem", padding: "0.7rem", border: "1px solid rgba(148, 163, 184, 0.14)", borderRadius: "var(--radius-md)", background: "rgba(15, 23, 42, 0.12)" }}>
                      <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", color: "var(--color-text-secondary)", fontSize: "0.82rem", fontWeight: 700 }}>
                        Cobro extra
                        <button
                          type="button"
                          onClick={() => {
                            setExtraReceiptEnabled((prev) => ({ ...prev, [cid]: false }));
                            setReceiptDrafts((prev) => ({
                              ...prev,
                              [cid]: { ...(prev[cid] || {}), extra: "" }
                            }));
                          }}
                          style={{
                            border: 0,
                            background: "transparent",
                            color: "var(--color-text-secondary)",
                            cursor: "pointer",
                            fontWeight: 700,
                            fontSize: "0.78rem"
                          }}
                        >
                          Quitar
                        </button>
                      </span>
                      <input
                        value={extraValue}
                        onChange={(e) => setReceiptDrafts((prev) => ({
                          ...prev,
                          [cid]: { ...(prev[cid] || {}), extra: formatMoneyInput(e.target.value) }
                        }))}
                        inputMode="decimal"
                        placeholder=""
                        style={{
                          width: "100%",
                          padding: "0.6rem 0.75rem",
                          borderRadius: "var(--radius-sm)",
                          border: "1px solid var(--color-border)",
                          background: "rgba(15, 23, 42, 0.18)",
                          color: "var(--color-text)"
                        }}
                      />
                    </label>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setExtraReceiptEnabled((prev) => ({ ...prev, [cid]: true }))}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "0.5rem",
                        width: "100%",
                        minHeight: 40,
                        borderRadius: 12,
                        border: "1px dashed var(--color-border)",
                        background: "rgba(15, 23, 42, 0.12)",
                        color: "var(--color-text-secondary)",
                        cursor: "pointer",
                        fontWeight: 800
                      }}
                    >
                      <Plus size={16} />
                      Añadir cobro extra
                    </button>
                  )}

                  <button
                    type="button"
                    title="Guardar"
                    onClick={() => saveReceipt(cid)}
                    disabled={savingCompanyId === cid}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "0.5rem",
                      width: "100%",
                      minHeight: 42,
                      borderRadius: 12,
                      border: "1px solid var(--color-border)",
                      background: "rgba(15, 23, 42, 0.18)",
                      color: "var(--color-text)",
                      cursor: savingCompanyId === cid ? "wait" : "pointer",
                      opacity: savingCompanyId === cid ? 0.6 : 1,
                      fontWeight: 800
                    }}
                  >
                    <Save size={18} />
                    Guardar en Banco
                  </button>
                </div>
              );
            })
          )}
        </div>
      </Modal>

      <Modal
        isOpen={isDetailsModalOpen}
        onClose={() => { setIsDetailsModalOpen(false); setEditingEntryId(null); }}
        title={editingEntryId ? "Editar jornada" : "Añadir horas"}
      >
        <form className="hours-entry-form" onSubmit={handleCreateEntry}>
          <div className="hours-form-date"><CalendarDays size={17} />{selectedDate.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</div>
          <div>
            <label className="hours-form-label">Empresa</label>
            <div className="hours-company-choices">
              {companies.map((company) => {
                const color = colorForCompany(company._id);
                const isSelected = String(entryForm.companyId) === String(company._id);
                return (
                  <button
                    type="button"
                    key={company._id}
                    className={`hours-company-choice${isSelected ? " selected" : ""}`}
                    style={{ "--company-color": color }}
                    disabled={!!editingEntryId && !isSelected}
                    onClick={() => setEntryForm((prev) => ({ ...prev, companyId: company._id }))}
                  >
                    <i />{company.name}
                  </button>
                );
              })}
              {!companies.length && <span className="hours-form-hint">Añade una empresa para registrar horas.</span>}
            </div>
          </div>

          <div className="hours-form-fields">
            <Input label="Horas normales" type="number" min="0" max="24" step="0.1" inputMode="decimal" placeholder="0" value={entryForm.normalHours}
              onChange={(event) => setEntryForm((prev) => ({ ...prev, normalHours: event.target.value }))} />
            <Input label="Horas nocturnas" type="number" min="0" max="24" step="0.1" inputMode="decimal" placeholder="0" value={entryForm.nightHours}
              onChange={(event) => setEntryForm((prev) => ({ ...prev, nightHours: event.target.value }))} />
          </div>
          <div className="hours-form-total">
            <span>Total de la jornada</span>
            <strong>{(Number(entryForm.normalHours || 0) + Number(entryForm.nightHours || 0)).toFixed(2)} h</strong>
          </div>
          <Input label="Notas (opcional)" placeholder="Turno, observaciones…" value={entryForm.notes}
            onChange={(event) => setEntryForm((prev) => ({ ...prev, notes: event.target.value }))} />
          <div className="hours-form-estimate">
            <span>Generado bruto estimado</span>
            <strong>{formatCurrency(formEstimate)}</strong>
            <small>{formCompany ? `Normal ${formatCurrency(Number(formCompany.hourlyRateDefault || 0))}/h · Nocturna ${formatCurrency(Number(formCompany.nightHourlyRateDefault || 0))}/h` : "Se calcula con las tarifas de la empresa"}</small>
          </div>
          <div className="hours-form-actions">
            <Button type="button" variant="outline" onClick={() => { setIsDetailsModalOpen(false); setEditingEntryId(null); }}>Cancelar</Button>
            <Button type="submit" disabled={savingEntry || isMonthClosed || !entryForm.companyId || !(Number(entryForm.normalHours || 0) + Number(entryForm.nightHours || 0))}>
              <Save size={17} />{savingEntry ? "Guardando…" : editingEntryId ? "Guardar cambios" : "Guardar jornada"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Details Modal (legacy implementation disabled) */}
      <Modal 
        isOpen={false}
        onClose={() => setIsDetailsModalOpen(false)} 
        title={selectedDate.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          
          {/* List of Entries for Selected Date */}
          {selectedDateEntries.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
               {selectedDateEntries.map(entry => (
                 <div key={entry._id} style={{ 
                   display: "flex", justifyContent: "space-between", alignItems: "center", 
                   padding: "1rem", backgroundColor: "var(--color-surface)", 
                   borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)"
                 }}>
                    <div>
                      <div style={{ fontWeight: 600, marginBottom: "0.25rem" }}>{entry.company?.name || "Empresa"}</div>
                      <div style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>
                        {entry.hours}h
                      </div>
                      {entry.notes && <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)", marginTop: "0.25rem" }}>"{entry.notes}"</div>}
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontWeight: "bold", color: "var(--color-success)", fontSize: "1.125rem" }}>
                        {Number(entry.hours || 0).toFixed(1)}h
                      </div>
                      <button 
                        onClick={() => handleDelete(entry._id)}
                        disabled={isMonthClosed}
                        style={{ 
                          background: "none", 
                          border: "none", 
                          color: isMonthClosed ? "var(--color-text-secondary)" : "var(--color-danger)", 
                          cursor: isMonthClosed ? "not-allowed" : "pointer", 
                          fontSize: "0.75rem", 
                          marginTop: "0.25rem", 
                          textDecoration: isMonthClosed ? "none" : "underline" 
                        }}
                      >
                        Eliminar
                      </button>
                    </div>
                 </div>
               ))}
            </div>
          )}

          {/* Add Entry Form */}
          <div style={{ 
            backgroundColor: "var(--color-surface)", 
            borderRadius: "var(--radius-md)", 
            padding: "0", 
            opacity: isMonthClosed ? 0.5 : 1,
            pointerEvents: isMonthClosed ? "none" : "auto"
          }}>
             <h3 style={{ fontSize: "1rem", fontWeight: 600, marginBottom: "1rem" }}>
               {selectedDateEntries.length > 0 ? "Añadir otro registro" : "Registrar actividad"}
             </h3>
             <form onSubmit={handleCreateEntry} style={{ display: "grid", gap: "1rem" }}>
                <div>
                  <label style={{ display: "block", marginBottom: "0.5rem", fontSize: "0.75rem", fontWeight: 600, color: "var(--color-text-secondary)" }}>EMPRESA</label>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(100px, 1fr))", gap: "0.5rem" }}>
                    {companies.map(c => {
                      const isSelected = entryForm.companyId === c._id;
                      return (
                        <div 
                          key={c._id}
                          onClick={() => {
                            setEntryForm({
                              ...entryForm,
                              companyId: c._id,
                              hourlyRate: 0
                            });
                          }}
                          style={{
                            padding: "0.75rem",
                            borderRadius: "var(--radius-md)",
                            border: isSelected ? "2px solid var(--color-primary)" : "1px solid var(--color-border)",
                            backgroundColor: isSelected ? "var(--color-primary-light)" : "var(--color-surface)",
                            color: isSelected ? "var(--color-primary)" : "var(--color-text)",
                            cursor: "pointer",
                            textAlign: "center",
                            fontSize: "0.875rem",
                            fontWeight: isSelected ? 600 : 400,
                            transition: "all 0.2s"
                          }}
                        >
                          {c.name}
                        </div>
                      );
                    })}
                    {companies.length === 0 && <p style={{ fontSize: "0.8rem", color: "var(--color-text-secondary)" }}>No hay empresas. Añade una arriba.</p>}
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
                  <Input 
                    label="HORAS" 
                    type="number" step="0.1" required 
                    placeholder="0.0"
                    value={entryForm.hours}
                    onChange={(e) => setEntryForm({...entryForm, hours: e.target.value})}
                  />
                </div>

                <Input 
                  label="NOTAS" 
                  placeholder="Opcional..."
                  value={entryForm.notes}
                  onChange={(e) => setEntryForm({...entryForm, notes: e.target.value})}
                />

                <Button type="submit" disabled={companies.length === 0 || !entryForm.companyId || !entryForm.hours} style={{ width: "100%" }}>
                  <Plus size={16} style={{ marginRight: "0.5rem" }} /> 
                  Guardar
                </Button>
             </form>
          </div>
        </div>
      </Modal>

      {/* Modal: Unlock Month */}
      <Modal 
        isOpen={isUnlockModalOpen} 
        onClose={() => setIsUnlockModalOpen(false)} 
        title="Desbloquear Mes"
      >
        <form onSubmit={handleUnlockMonth} style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
          <div style={{ textAlign: "center", color: "var(--color-warning)" }}>
            <div style={{ margin: "0 auto 1rem", width: "48px", height: "48px", borderRadius: "50%", backgroundColor: "var(--color-warning-bg)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Lock size={24} />
            </div>
            <p style={{ fontWeight: 600 }}>Mes Protegido</p>
            <p style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)", marginTop: "0.5rem" }}>
              Introduce tu contraseña para desbloquear este mes.
            </p>
          </div>

          <div style={{ padding: "1rem", backgroundColor: "var(--color-surface)", borderRadius: "var(--radius-md)", border: "1px solid var(--color-warning)", fontSize: "0.875rem" }}>
            <strong style={{ display: "flex", alignItems: "center", gap: "0.5rem", color: "var(--color-warning)", marginBottom: "0.5rem" }}>
              <AlertTriangle size={16} /> Advertencia
            </strong>
            Al desbloquear, el saldo transferido al Banco se revertirá. Si haces cambios en la nómina, deberás volver a cerrar el mes para actualizar el Banco.
          </div>

          <Input 
            label="Contraseña" 
            type="password" 
            placeholder="Tu contraseña de acceso"
            value={unlockPassword}
            onChange={(e) => setUnlockPassword(e.target.value)}
            required
          />

          <div style={{ display: "flex", gap: "1rem" }}>
            <Button type="button" variant="ghost" onClick={() => setIsUnlockModalOpen(false)} style={{ flex: 1 }}>Cancelar</Button>
            <Button type="submit" variant="primary" style={{ flex: 1, backgroundColor: "var(--color-warning)", borderColor: "var(--color-warning)" }}>
              Desbloquear
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Create/Edit Company (Same as before) */}
      <Modal 
        isOpen={isCompanyModalOpen} 
        onClose={() => { setIsCompanyModalOpen(false); resetCompanyForm(); }} 
        title={companyForm.id ? "Editar Empresa" : "Nueva Empresa"}
      >
        <form onSubmit={handleSaveCompany} style={{ display: "grid", gap: "1rem" }}>
          {!companyForm.id && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem", padding: "0.35rem", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", background: "rgba(15, 23, 42, 0.18)" }}>
              <Button
                type="button"
                variant={companyFormMode === "simple" ? "primary" : "ghost"}
                onClick={() => setCompanyFormMode("simple")}
              >
                Simple
              </Button>
              <Button
                type="button"
                variant={companyFormMode === "complete" ? "primary" : "ghost"}
                onClick={() => setCompanyFormMode("complete")}
              >
                Completo
              </Button>
            </div>
          )}

          <div style={{ display: "grid", gap: "0.55rem", padding: "0.85rem", border: "1px dashed var(--color-border)", borderRadius: "var(--radius-md)", background: "rgba(15, 23, 42, 0.14)" }}>
            <input
              id="company-payroll-upload"
              type="file"
              accept=".pdf,.txt,.csv,.png,.jpg,.jpeg,.webp,application/pdf,text/plain,image/*"
              onChange={handlePayrollUpload}
              style={{ display: "none" }}
            />
            <label
              htmlFor="company-payroll-upload"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "0.5rem",
                minHeight: 42,
                padding: "0.75rem 1rem",
                borderRadius: "var(--radius-full)",
                border: "1px solid var(--color-border)",
                color: "var(--color-text)",
                background: "rgba(15, 23, 42, 0.22)",
                fontWeight: 700,
                cursor: "pointer"
              }}
            >
              <Upload size={18} />
              Cargar nómina
            </label>
            {payrollImportStatus.message && (
              <div
                style={{
                  fontSize: "0.82rem",
                  color: payrollImportStatus.type === "error"
                    ? "var(--color-danger)"
                    : payrollImportStatus.type === "success"
                      ? "var(--color-success)"
                      : "var(--color-text-secondary)"
                }}
              >
                {payrollImportStatus.message}
              </div>
            )}
          </div>

          <Input 
            label="Nombre de la Empresa" required placeholder="Ej: MRJ..."
            value={companyForm.name} onChange={(e) => setCompanyForm({...companyForm, name: e.target.value})}
          />

          {(companyForm.id || companyFormMode === "complete") && (
            <>
              <Input 
                label={`Precio Hora Estándar (${formatCurrency(0).replace("0,00", "").trim()})`} type="number" step="0.01" required placeholder="Ej: 15.50"
                value={companyForm.hourlyRateDefault} onChange={(e) => setCompanyForm({...companyForm, hourlyRateDefault: e.target.value})}
              />
              <Input 
                label={`Precio Hora Nocturna (${formatCurrency(0).replace("0,00", "").trim()})`} type="number" step="0.01" placeholder="Ej: 18.00"
                value={companyForm.nightHourlyRateDefault} onChange={(e) => setCompanyForm({...companyForm, nightHourlyRateDefault: e.target.value})}
              />
              <Input 
                label="Descripción (Opcional)" placeholder="Notas..."
                value={companyForm.description} onChange={(e) => setCompanyForm({...companyForm, description: e.target.value})}
              />
              <hr style={{ border: "0", borderTop: "1px solid var(--color-border)", margin: "0.5rem 0" }} />
              <h3 style={{ fontSize: "1rem", fontWeight: 600 }}>Deducciones (%)</h3>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
                <Input label="Contingencias" type="number" step="0.01" value={companyForm.deductions?.commonContingencies || 0} onChange={(e) => setCompanyForm({...companyForm, deductions: { ...companyForm.deductions, commonContingencies: parseFloat(e.target.value) || 0 }})} />
                <Input label="Desempleo" type="number" step="0.01" value={companyForm.deductions?.unemploymentAccident || 0} onChange={(e) => setCompanyForm({...companyForm, deductions: { ...companyForm.deductions, unemploymentAccident: parseFloat(e.target.value) || 0 }})} />
                <Input label="IRPF" type="number" step="0.01" value={companyForm.deductions?.irpf || 0} onChange={(e) => setCompanyForm({...companyForm, deductions: { ...companyForm.deductions, irpf: parseFloat(e.target.value) || 0 }})} />
                <Input label="Otras" type="number" step="0.01" value={companyForm.deductions?.other || 0} onChange={(e) => setCompanyForm({...companyForm, deductions: { ...companyForm.deductions, other: parseFloat(e.target.value) || 0 }})} />
              </div>
              <hr style={{ border: "0", borderTop: "1px solid var(--color-border)", margin: "0.5rem 0" }} />
              <h3 style={{ fontSize: "1rem", fontWeight: 600 }}>Complementos (Aumentan Nómina)</h3>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
                <Input label={`Beneficios (${formatCurrency(0).replace("0,00", "").trim()})`} type="number" step="0.01" value={companyForm.supplements?.benefits || 0} onChange={(e) => setCompanyForm({...companyForm, supplements: { ...companyForm.supplements, benefits: parseFloat(e.target.value) || 0 }})} />
                <Input label={`Plus Convenio (${formatCurrency(0).replace("0,00", "").trim()})`} type="number" step="0.01" value={companyForm.supplements?.agreementBonus || 0} onChange={(e) => setCompanyForm({...companyForm, supplements: { ...companyForm.supplements, agreementBonus: parseFloat(e.target.value) || 0 }})} />
                <Input label={`Prorrata Pagas (${formatCurrency(0).replace("0,00", "").trim()})`} type="number" step="0.01" value={companyForm.supplements?.proratedPayments || 0} onChange={(e) => setCompanyForm({...companyForm, supplements: { ...companyForm.supplements, proratedPayments: parseFloat(e.target.value) || 0 }})} />
                <Input label={`Mejora Voluntaria (${formatCurrency(0).replace("0,00", "").trim()})`} type="number" step="0.01" value={companyForm.supplements?.voluntaryImprovement || 0} onChange={(e) => setCompanyForm({...companyForm, supplements: { ...companyForm.supplements, voluntaryImprovement: parseFloat(e.target.value) || 0 }})} />
                <Input label={`Otros (${formatCurrency(0).replace("0,00", "").trim()})`} type="number" step="0.01" value={companyForm.supplements?.other || 0} onChange={(e) => setCompanyForm({...companyForm, supplements: { ...companyForm.supplements, other: parseFloat(e.target.value) || 0 }})} />
              </div>
              <hr style={{ border: "0", borderTop: "1px solid var(--color-border)", margin: "0.5rem 0" }} />
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <h3 style={{ fontSize: "1rem", fontWeight: 600 }}>Límite Salarial</h3>
                <label style={{ display: "flex", gap: "0.5rem", fontSize: "0.875rem" }}>
                  <input type="checkbox" checked={companyForm.limitRule?.enabled || false} onChange={(e) => setCompanyForm({...companyForm, limitRule: { ...companyForm.limitRule, enabled: e.target.checked }})} /> Activar
                </label>
              </div>
              {companyForm.limitRule?.enabled && (
                 <Input label={`Límite (${formatCurrency(0).replace("0,00", "").trim()})`} type="number" step="0.01" value={companyForm.limitRule?.amount || 1600} onChange={(e) => setCompanyForm({...companyForm, limitRule: { ...companyForm.limitRule, amount: parseFloat(e.target.value) || 0 }})} />
              )}
            </>
          )}
          <div style={{ display: "flex", gap: "1rem", marginTop: "1rem" }}>
            <Button type="button" variant="ghost" onClick={() => { setIsCompanyModalOpen(false); resetCompanyForm(); }} style={{ flex: 1 }}>Cancelar</Button>
            <Button type="submit" style={{ flex: 1 }}>Guardar</Button>
          </div>
        </form>
        {companies.length > 0 && !companyForm.id && (
          <div style={{ marginTop: "2rem", paddingTop: "1rem", borderTop: "1px solid var(--color-border)" }}>
            <h4 style={{ fontSize: "0.875rem", fontWeight: 600, marginBottom: "1rem" }}>Empresas Existentes</h4>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
              {companies.map(c => (
                <div key={c._id} style={{ display: "flex", justifyContent: "space-between", padding: "0.5rem", backgroundColor: "var(--color-surface)", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)" }}>
                  <span onClick={() => handleEditCompany(c)} style={{ cursor: "pointer", flex: 1 }}>{c.name}</span>
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <Edit2 size={16} onClick={() => handleEditCompany(c)} style={{ cursor: "pointer" }} />
                    <Trash2 size={16} color="var(--color-danger)" onClick={() => handleDeleteCompany(c._id)} style={{ cursor: "pointer" }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
