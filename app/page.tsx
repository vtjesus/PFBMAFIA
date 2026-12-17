"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase, workspaceId } from "@/lib/supabase";

type Order = {
  id: string;
  order_number: number;
  created_at: string;
  order_date: string;
  source: string;
  source_details: string;
  client_contact: string;
  discord_nick: string; // имя / ник клиента
  account_id: string;
  boost_type: string;
  start_value: number;
  target_value: number;
  current_value: number;
  mmr_per_win: number;
  price: number;
  currency: string;
  expenses: number;
  deadline: string | null;
  paid_at: string | null;
  duo_share_bogdan: number;
  description: string;
  status: string;
  assignee_name: string;
  screenshot_paths: string[];
  created_by: string;
};

type HistoryRow = {
  id: string;
  action: string;
  field: string | null;
  old_value: string | null;
  new_value: string | null;
  user_email: string | null;
  created_at: string;
};

type InlineTarget = {
  orderId: string;
  field: "price" | "assignee" | "description";
};

const STATUSES = ["Новый", "В работе", "Выполнено", "Ожидаю выплату", "Выплачено", "Отменено"];
const KANBAN_COLS = ["Новый", "В работе", "Выполнено", "Ожидаю выплату"];
const PERFORMERS = ["Богдан", "Артём", "Делали в дуо", "Свой вариант"];
const SOURCES = ["Выдаватель", "FunPay", "Другое"];
const BOOST_TYPES = ["Рейтинг", "Калибровка", "Порядочность", "Отмыв LP"];
const CURRENCIES: Record<string, string> = { RUB: "₽", USD: "$", EUR: "€", UAH: "₴" };
const UNITS: Record<string, string> = {
  Рейтинг: "MMR",
  Калибровка: "игр",
  Порядочность: "очков",
  "Отмыв LP": "LP",
};
const TRACKED: Record<string, string> = {
  status: "Статус",
  assignee_name: "Исполнитель",
  price: "Цена",
  currency: "Валюта",
  expenses: "Расходы",
  boost_type: "Тип буста",
  source: "Источник",
  discord_nick: "Клиент",
  start_value: "Начальное значение",
  target_value: "Целевое значение",
  current_value: "Текущее значение",
  mmr_per_win: "MMR за победу",
  deadline: "Дедлайн",
  paid_at: "Дата выплаты",
  duo_share_bogdan: "Доля Богдана (%)",
};

const HOT_DEADLINE_MS = 6 * 60 * 60 * 1000;

const localInput = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

const emptyForm = () => ({
  order_date: localInput(new Date()),
  source: "Выдаватель",
  source_details: "",
  client_contact: "",
  discord_nick: "",
  account_id: "",
  boost_type: "Рейтинг",
  start_value: "",
  target_value: "",
  current_value: "",
  mmr_per_win: "25",
  price: "",
  currency: "RUB",
  expenses: "0",
  deadline: "",
  paid_at: "",
  duo_share: "50",
  description: "",
  status: "Новый",
  assignee_name: "",
});

const num = (v: any) => {
  const n = Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};
const money = (n: number, c: string) =>
  `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(n)} ${CURRENCIES[c] || c}`;
const norm = (v: any) => (v === null || v === undefined ? "" : String(v));
const DONE_STATUSES = ["Выполнено", "Ожидаю выплату", "Выплачено", "Отменено"];
const isArchived = (o: Order) => (o.status || "Новый") === "Выплачено";
const isOverdue = (o: Order) =>
  !isArchived(o) &&
  !!o.deadline &&
  new Date(o.deadline).getTime() < Date.now() &&
  !DONE_STATUSES.includes(o.status || "Новый");
const isHotDeadline = (o: Order) => {
  if (isArchived(o) || !o.deadline || DONE_STATUSES.includes(o.status || "Новый")) return false;
  const diff = new Date(o.deadline).getTime() - Date.now();
  return diff > 0 && diff <= HOT_DEADLINE_MS;
};
const fmtDate = (v: string) =>
  new Date(v).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
const isDateKey = (k: string) => k === "deadline" || k === "paid_at";
const SORTS: Record<string, string> = {
  date_desc: "Сначала новые",
  date_asc: "Сначала старые",
  price_desc: "Цена: дороже",
  price_asc: "Цена: дешевле",
  deadline: "Дедлайн: ближайшие",
  status: "По статусу",
};
const NO_DEADLINE = 8.64e15;
const sorter = (k: string) => (a: Order, b: Order) => {
  switch (k) {
    case "date_asc":
      return new Date(a.order_date).getTime() - new Date(b.order_date).getTime();
    case "price_desc":
      return b.price - a.price;
    case "price_asc":
      return a.price - b.price;
    case "deadline":
      return (a.deadline ? new Date(a.deadline).getTime() : NO_DEADLINE) -
        (b.deadline ? new Date(b.deadline).getTime() : NO_DEADLINE);
    case "status":
      return STATUSES.indexOf(a.status || "Новый") - STATUSES.indexOf(b.status || "Новый");
    default:
      return new Date(b.order_date).getTime() - new Date(a.order_date).getTime();
  }
};

// Сколько побед осталось: округление вверх ((цель − текущее) / MMR за победу)
function winsLeft(target: number, current: number, perWin: number) {
  const step = perWin > 0 ? perWin : 25;
  return Math.max(0, Math.ceil((target - current) / step));
}

function progressPct(o: { start_value: number; target_value: number; current_value: number }) {
  const total = o.target_value - o.start_value;
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, ((o.current_value - o.start_value) / total) * 100));
}

function formatReport(o: Order) {
  const u = UNITS[o.boost_type] || "";
  const prefix = DONE_STATUSES.includes(o.status) ? "Готово" : `Статус: ${o.status || "Новый"}`;
  const rangePart =
    o.target_value > 0 || o.start_value > 0
      ? `апнули с ${o.start_value} до ${o.current_value}${u ? ` ${u}` : ""}`
      : `текущее: ${o.current_value}${u ? ` ${u}` : ""}`;
  const screenPart = o.screenshot_paths?.length ? ", скрин приложил" : "";
  return `${prefix}, ${rangePart}${screenPart}`;
}

function monthKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(key: string) {
  const [y, m] = key.split("-").map(Number);
  if (!y || !m) return key;
  return new Date(y, m - 1, 1).toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
}

function extractImageFiles(items?: DataTransferItemList | null, files?: FileList | null): File[] {
  const out: File[] = [];
  if (items) {
    for (const item of Array.from(items)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) {
          const ext = (item.type.split("/")[1] || "png").replace("+xml", "");
          const name =
            f.name && f.name !== "image.png"
              ? f.name
              : `clipboard-${Date.now()}-${out.length + 1}.${ext}`;
          out.push(new File([f], name, { type: f.type || item.type }));
        }
      }
    }
  }
  if (!out.length && files) {
    for (const f of Array.from(files)) {
      if (f.type.startsWith("image/")) out.push(f);
    }
  }
  return out;
}

export default function Home() {
  const [session, setSession] = useState<any>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [view, setView] = useState<"orders" | "archive" | "finance">("orders");
  const [ordersLayout, setOrdersLayout] = useState<"grid" | "kanban">("grid");
  const [dragOrderId, setDragOrderId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);

  const [orders, setOrders] = useState<Order[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [performerFilter, setPerformerFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [copiedKey, setCopiedKey] = useState("");
  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("");

  // Фильтры архива
  const [archSearch, setArchSearch] = useState("");
  const [archPerformer, setArchPerformer] = useState("");
  const [archDate, setArchDate] = useState("");
  const [archCurrency, setArchCurrency] = useState("");

  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<Order | null>(null);
  const [form, setForm] = useState(emptyForm());
  const [customPerformer, setCustomPerformer] = useState("");
  const [uploads, setUploads] = useState<File[]>([]);
  const [keepPaths, setKeepPaths] = useState<string[]>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [recentHistory, setRecentHistory] = useState<Array<HistoryRow & { order_id: string }>>([]);

  const [imageLinks, setImageLinks] = useState<Record<string, string>>({});
  const [lightbox, setLightbox] = useState<{ paths: string[]; index: number } | null>(null);
  const [inlineEdit, setInlineEdit] = useState<InlineTarget | null>(null);
  const [inlinePrice, setInlinePrice] = useState("");
  const [inlineAssigneeSelect, setInlineAssigneeSelect] = useState("");
  const [inlineAssigneeCustom, setInlineAssigneeCustom] = useState("");
  const [inlineDuoShare, setInlineDuoShare] = useState("50");
  const [inlineDesc, setInlineDesc] = useState("");
  const [inlineSaving, setInlineSaving] = useState(false);
  const [period, setPeriod] = useState<"all" | "week" | "month">("month");
  const [finCurrency, setFinCurrency] = useState("RUB");
  const [sortBy, setSortBy] = useState("date_desc");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [visible, setVisible] = useState(20);
  const [archVisible, setArchVisible] = useState(20);

  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_e, next) => setSession(next));
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session) loadOrders();
    else {
      setOrders([]);
      setRecentHistory([]);
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      const typing =
        !!el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable);

      if (e.key === "Escape") {
        if (lightbox) {
          e.preventDefault();
          setLightbox(null);
          return;
        }
        if (notifOpen) {
          e.preventDefault();
          setNotifOpen(false);
          return;
        }
        if (inlineEdit) {
          e.preventDefault();
          setInlineEdit(null);
          return;
        }
        if (modal) {
          e.preventDefault();
          closeModal();
          return;
        }
      }

      if (lightbox) {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          setLightbox((prev) =>
            prev ? { ...prev, index: (prev.index + 1) % prev.paths.length } : null
          );
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          setLightbox((prev) =>
            prev
              ? { ...prev, index: (prev.index - 1 + prev.paths.length) % prev.paths.length }
              : null
          );
        }
        return;
      }

      if (!typing && e.key === "/" && view === "orders") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lightbox, notifOpen, inlineEdit, modal, view]);

  // Вставка скриншотов из буфера обмена (Ctrl + V / Cmd + V) при открытой модалке заказа
  useEffect(() => {
    if (!modal) return;
    function handlePaste(e: ClipboardEvent) {
      const pasted = extractImageFiles(e.clipboardData?.items, e.clipboardData?.files);
      if (pasted.length) {
        e.preventDefault();
        setUploads((prev) => [...prev, ...pasted]);
      }
    }
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [modal]);

  async function signUrls(paths: string[]) {
    const entries = await Promise.all(
      paths.map(async (path) => {
        const { data } = await supabase.storage.from("order-screenshots").createSignedUrl(path, 3600);
        return data?.signedUrl ? ([path, data.signedUrl] as const) : null;
      })
    );
    return Object.fromEntries(entries.filter(Boolean) as [string, string][]);
  }

  async function loadRecentHistory() {
    const { data, error } = await supabase
      .from("order_history")
      .select("id, order_id, action, field, old_value, new_value, user_email, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      setNotice("Ошибка чтения order_history: " + error.message);
      return;
    }
    setRecentHistory((data || []) as Array<HistoryRow & { order_id: string }>);
  }

  async function loadOrders() {
    setLoading(true);
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("order_date", { ascending: false });

    if (error) setNotice(error.message);

    const rows = ((data || []) as any[]).map((o) => ({
      ...o,
      start_value: num(o.start_value),
      target_value: num(o.target_value),
      current_value: num(o.current_value),
      mmr_per_win: num(o.mmr_per_win) || 25,
      price: num(o.price),
      expenses: num(o.expenses),
      deadline: o.deadline || null,
      paid_at: o.paid_at || null,
      duo_share_bogdan: o.duo_share_bogdan == null ? 50 : num(o.duo_share_bogdan),
      currency: o.currency || "RUB",
      source: o.source || "Выдаватель",
      boost_type: o.boost_type || "Рейтинг",
      screenshot_paths: o.screenshot_paths || [],
    })) as Order[];
    setOrders(rows);

    const paths = rows.flatMap((o) => o.screenshot_paths);
    setImageLinks(paths.length ? await signUrls(paths) : {});
    await loadRecentHistory();
    setLoading(false);
  }

  async function loadHistory(orderId: string) {
    const { data, error } = await supabase
      .from("order_history")
      .select("id, action, field, old_value, new_value, user_email, created_at")
      .eq("order_id", orderId)
      .order("created_at", { ascending: false });
    if (error) {
      setNotice("Ошибка загрузки истории заказа: " + error.message);
      return;
    }
    setHistory((data || []) as HistoryRow[]);
  }

  async function insertHistoryRows(
    orderId: string,
    rows: Array<{
      action?: string;
      field: string | null;
      old_value: string | null;
      new_value: string | null;
    }>
  ) {
    if (!session?.user || !rows.length) return [];
    const { data, error } = await supabase
      .from("order_history")
      .insert(
        rows.map((r) => ({
          action: r.action || "changed",
          field: r.field,
          old_value: r.old_value,
          new_value: r.new_value,
          order_id: orderId,
          workspace_id: workspaceId,
          user_id: session.user.id,
          user_email: session.user.email,
        }))
      )
      .select("id, action, field, old_value, new_value, user_email, created_at");

    if (error) {
      setNotice("Не удалось записать в историю действий: " + error.message);
      return [];
    }
    const inserted = (data || []) as HistoryRow[];
    if (inserted.length) {
      setRecentHistory((prev) => [
        ...inserted.map((x) => ({ ...x, order_id: orderId })),
        ...prev,
      ]);
      if (editing?.id === orderId) {
        setHistory((prev) => [...inserted, ...prev]);
      }
    }
    return inserted;
  }

  async function copyText(key: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? "" : prev)), 1400);
    } catch {
      setNotice("Не удалось скопировать в буфер обмена.");
    }
  }

  async function adjustProgress(o: Order, dir: 1 | -1) {
    if (!session?.user) return;
    const step = o.boost_type === "Рейтинг" ? num(o.mmr_per_win) || 25 : 1;
    const prevVal = num(o.current_value);
    const nextVal = Math.max(0, prevVal + dir * step);
    if (nextVal === prevVal) return;

    const { data, error } = await supabase
      .from("orders")
      .update({ current_value: nextVal })
      .eq("id", o.id)
      .eq("workspace_id", workspaceId)
      .select("id");

    if (error || !data?.length) {
      setNotice(error?.message || "Прогресс не обновился: нет прав на изменение.");
      return;
    }

    setOrders((prev) => prev.map((x) => (x.id === o.id ? { ...x, current_value: nextVal } : x)));
    if (editing?.id === o.id) {
      setEditing((prev) => (prev ? { ...prev, current_value: nextVal } : null));
      setForm((prev) => ({ ...prev, current_value: String(nextVal) }));
    }

    const u = UNITS[o.boost_type] || "";
    const tag =
      o.boost_type === "Рейтинг"
        ? `${dir > 0 ? "+1 win" : "-1 win"} (${dir > 0 ? "+" : "-"}${step} ${u})`
        : `${dir > 0 ? "+" : "-"}${step} ${u}`;

    await insertHistoryRows(o.id, [
      {
        action: "changed",
        field: `${TRACKED.current_value} (${tag})`,
        old_value: String(prevVal),
        new_value: String(nextVal),
      },
    ]);
  }

  function startInlineEdit(o: Order, field: InlineTarget["field"]) {
    setInlineEdit({ orderId: o.id, field });
    if (field === "price") {
      setInlinePrice(String(o.price));
    } else if (field === "assignee") {
      const current = o.assignee_name || "";
      const isCustom = !!current && !PERFORMERS.includes(current);
      setInlineAssigneeSelect(isCustom ? "Свой вариант" : current);
      setInlineAssigneeCustom(isCustom ? current : "");
      setInlineDuoShare(String(o.duo_share_bogdan ?? 50));
    } else if (field === "description") {
      setInlineDesc(o.description || "");
    }
  }

  async function saveInlineEdit(o: Order) {
    if (!session?.user || !inlineEdit || inlineEdit.orderId !== o.id || inlineSaving) return;

    let patch: Record<string, any> | null = null;
    const histRows: Array<{ field: string; old_value: string; new_value: string }> = [];

    if (inlineEdit.field === "price") {
      const nextPrice = Math.max(0, num(inlinePrice));
      if (nextPrice !== num(o.price)) {
        patch = { price: nextPrice };
        histRows.push({
          field: TRACKED.price,
          old_value: norm(o.price) || "—",
          new_value: norm(nextPrice) || "—",
        });
      }
    } else if (inlineEdit.field === "assignee") {
      const nextAssignee =
        inlineAssigneeSelect === "Свой вариант"
          ? inlineAssigneeCustom.trim()
          : inlineAssigneeSelect.trim();
      if (!nextAssignee) {
        setNotice("Укажи исполнителя.");
        return;
      }
      const nextShare = Math.min(100, Math.max(0, num(inlineDuoShare)));
      const assigneeChanged = nextAssignee !== (o.assignee_name || "");
      const shareChanged =
        nextAssignee === "Делали в дуо" && nextShare !== num(o.duo_share_bogdan);

      if (assigneeChanged || shareChanged) {
        patch = {
          assignee_name: nextAssignee,
          duo_share_bogdan: nextShare,
        };
        if (assigneeChanged) {
          histRows.push({
            field: TRACKED.assignee_name,
            old_value: o.assignee_name || "—",
            new_value: nextAssignee,
          });
        }
        if (shareChanged) {
          histRows.push({
            field: TRACKED.duo_share_bogdan,
            old_value: norm(o.duo_share_bogdan) || "—",
            new_value: norm(nextShare) || "—",
          });
        }
      }
    } else if (inlineEdit.field === "description") {
      const nextDesc = inlineDesc.trim();
      if (nextDesc !== (o.description || "")) {
        patch = { description: nextDesc };
        histRows.push({
          field: "Описание",
          old_value: o.description || "—",
          new_value: nextDesc || "—",
        });
      }
    }

    if (!patch) {
      setInlineEdit(null);
      return;
    }

    setInlineSaving(true);
    const { data, error } = await supabase
      .from("orders")
      .update(patch)
      .eq("id", o.id)
      .eq("workspace_id", workspaceId)
      .select("id");

    setInlineSaving(false);

    if (error || !data?.length) {
      setNotice(error?.message || "Не удалось сохранить изменение: нет прав на изменение.");
      return;
    }

    setOrders((prev) => prev.map((x) => (x.id === o.id ? { ...x, ...patch } : x)));
    if (editing?.id === o.id) {
      setEditing((prev) => (prev ? { ...prev, ...patch } : null));
      setForm((prev) => ({
        ...prev,
        ...(patch.price !== undefined ? { price: String(patch.price) } : {}),
        ...(patch.assignee_name !== undefined
          ? {
              assignee_name: PERFORMERS.includes(patch.assignee_name)
                ? patch.assignee_name
                : "Свой вариант",
            }
          : {}),
        ...(patch.duo_share_bogdan !== undefined
          ? { duo_share: String(patch.duo_share_bogdan) }
          : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
      }));
    }

    if (histRows.length) {
      await insertHistoryRows(o.id, histRows);
    }

    setInlineEdit(null);
  }

  async function authenticate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice("");
    const result =
      authMode === "login"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    if (result.error) setNotice(result.error.message);
    else if (authMode === "signup")
      setNotice("Аккаунт создан. Если включено подтверждение email, проверь почту.");
    setBusy(false);
  }

  async function saveOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!session?.user) return;

    if (!form.discord_nick.trim()) return setNotice("Укажи ник или имя клиента.");
    if (form.source === "Другое" && !form.source_details.trim())
      return setNotice("Укажи площадку, где нашёл клиента.");
    if (!form.assignee_name) return setNotice("Выбери, кто выполнил заказ.");
    if (form.assignee_name === "Свой вариант" && !customPerformer.trim())
      return setNotice("Укажи имя исполнителя.");

    setBusy(true);
    setNotice("");

    const paths = [...keepPaths];
    const added: string[] = [];
    for (const file of uploads) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${workspaceId}/${crypto.randomUUID()}-${safeName}`;
      const { error } = await supabase.storage
        .from("order-screenshots")
        .upload(path, file, { upsert: false });
      if (error) {
        setNotice("Ошибка загрузки скриншота: " + error.message);
        setBusy(false);
        return;
      }
      paths.push(path);
      added.push(path);
    }

    const paidAt = form.paid_at
      ? new Date(form.paid_at).toISOString()
      : form.status === "Выплачено"
        ? new Date().toISOString()
        : null;

    const payload = {
      workspace_id: workspaceId,
      order_date: new Date(form.order_date).toISOString(),
      source: form.source,
      source_details: form.source === "Другое" ? form.source_details.trim() : "",
      client_contact: form.client_contact.trim(),
      discord_nick: form.discord_nick.trim(),
      account_id: form.account_id.trim(),
      boost_type: form.boost_type,
      start_value: num(form.start_value),
      target_value: num(form.target_value),
      current_value: num(form.current_value),
      mmr_per_win: num(form.mmr_per_win) || 25,
      price: num(form.price),
      currency: form.currency,
      expenses: num(form.expenses),
      deadline: form.deadline ? new Date(form.deadline).toISOString() : null,
      paid_at: paidAt,
      duo_share_bogdan: Math.min(100, Math.max(0, num(form.duo_share))),
      description: form.description.trim(),
      status: form.status,
      assignee_name:
        form.assignee_name === "Свой вариант" ? customPerformer.trim() : form.assignee_name,
      screenshot_paths: paths,
    };

    const hist: Array<{
      action?: string;
      field: string | null;
      old_value: string | null;
      new_value: string | null;
    }> = [];
    let error: any = null;

    if (editing) {
      const res = await supabase
        .from("orders")
        .update(payload)
        .eq("id", editing.id)
        .eq("workspace_id", workspaceId)
        .select("id");
      error = res.error;
      if (!error && (!res.data || res.data.length === 0)) {
        error = {
          message:
            "Заказ не обновился: у базы нет прав на изменение (RLS) или заказ не найден.",
        };
      }

      if (!error) {
        const val = (k: string, v: any) =>
          isDateKey(k) ? (v ? String(new Date(v).getTime()) : "") : norm(v);
        const show = (k: string, v: any) =>
          isDateKey(k) ? (v ? fmtDate(v) : "—") : norm(v) || "—";
        for (const key of Object.keys(TRACKED)) {
          const before = (editing as any)[key];
          const after = (payload as any)[key];
          if (val(key, before) !== val(key, after))
            hist.push({
              action: "changed",
              field: TRACKED[key],
              old_value: show(key, before),
              new_value: show(key, after),
            });
        }
        if (added.length)
          hist.push({
            action: "changed",
            field: "Скриншоты",
            old_value: "",
            new_value: `добавлено: ${added.length}`,
          });
        const removed = (editing.screenshot_paths || []).filter((p) => !keepPaths.includes(p));
        if (removed.length) {
          hist.push({
            action: "changed",
            field: "Скриншоты",
            old_value: "",
            new_value: `удалено: ${removed.length}`,
          });
          await supabase.storage.from("order-screenshots").remove(removed);
        }
        if (hist.length) {
          await insertHistoryRows(editing.id, hist);
        }
        if (editing.status !== payload.status)
          notifyDiscord(
            editing,
            editing.status || "Новый",
            payload.status,
            payload.assignee_name,
            payload.price,
            payload.currency
          );
      }
    } else {
      const res = await supabase
        .from("orders")
        .insert({ ...payload, created_by: session.user.id })
        .select("id")
        .single();
      error = res.error;
      if (!error && res.data) {
        const createdRows: Array<{
          action?: string;
          field: string | null;
          old_value: string | null;
          new_value: string | null;
        }> = [
          {
            action: "created",
            field: null,
            old_value: null,
            new_value: null,
          },
        ];
        if (added.length) {
          createdRows.push({
            action: "changed",
            field: "Скриншоты",
            old_value: "",
            new_value: `добавлено: ${added.length}`,
          });
        }
        await insertHistoryRows(res.data.id, createdRows);
      }
    }

    if (error) {
      setNotice(error.message);
    } else {
      closeModal();
      await loadOrders();
    }
    setBusy(false);
  }

  async function notifyDiscord(
    o: Order,
    from: string,
    to: string,
    assignee: string,
    price: number,
    currency: string
  ) {
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      if (!token) return;
      await fetch("/api/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          number: o.order_number,
          client: o.discord_nick,
          from,
          to,
          assignee,
          price: money(price, currency),
          by: session?.user?.email || "",
        }),
      });
    } catch {}
  }

  async function quickStatus(o: Order, status: string) {
    if (!session?.user || status === o.status) return;
    const patch: any = { status };
    if (status === "Выплачено" && !o.paid_at) patch.paid_at = new Date().toISOString();
    const { data, error } = await supabase
      .from("orders")
      .update(patch)
      .eq("id", o.id)
      .eq("workspace_id", workspaceId)
      .select("id");
    if (error || !data?.length) {
      setNotice(error?.message || "Статус не изменился: нет прав на изменение.");
      return;
    }
    setOrders((prev) => prev.map((x) => (x.id === o.id ? { ...x, ...patch } : x)));
    if (editing?.id === o.id) {
      setEditing((prev) => (prev ? { ...prev, ...patch } : null));
      setForm((prev) => ({
        ...prev,
        status,
        ...(patch.paid_at ? { paid_at: localInput(new Date(patch.paid_at)) } : {}),
      }));
    }
    const rows: Array<{ field: string; old_value: string; new_value: string }> = [
      { field: "Статус", old_value: o.status || "Новый", new_value: status },
    ];
    if (patch.paid_at) rows.push({ field: "Дата выплаты", old_value: "—", new_value: fmtDate(patch.paid_at) });
    await insertHistoryRows(o.id, rows);
    notifyDiscord(o, o.status || "Новый", status, o.assignee_name, o.price, o.currency);
  }

  async function restoreFromArchive(o: Order) {
    if (!session?.user) return;
    const nextStatus = "Выполнено";
    const { data, error } = await supabase
      .from("orders")
      .update({ status: nextStatus })
      .eq("id", o.id)
      .eq("workspace_id", workspaceId)
      .select("id");

    if (error || !data?.length) {
      setNotice(error?.message || "Не удалось вернуть заказ в активные: нет прав на изменение.");
      return;
    }

    setOrders((prev) => prev.map((x) => (x.id === o.id ? { ...x, status: nextStatus } : x)));
    await insertHistoryRows(o.id, [
      {
        field: "Статус (возврат из архива)",
        old_value: o.status || "Выплачено",
        new_value: nextStatus,
      },
    ]);
    notifyDiscord(o, o.status || "Выплачено", nextStatus, o.assignee_name, o.price, o.currency);
  }

  function exportCsv() {
    const list = view === "archive" ? filteredArchive : filteredActive;
    const head = [
      "№",
      "Дата",
      "Источник",
      "Клиент",
      "Контакт",
      "Тип",
      "Старт",
      "Текущее",
      "Цель",
      "Цена",
      "Валюта",
      "Расходы",
      "Статус",
      "Исполнитель",
      "Дедлайн",
      "Дата выплаты",
    ];
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = list.map((o) =>
      [
        o.order_number,
        fmtDate(o.order_date),
        o.source === "Другое" ? o.source_details : o.source,
        o.discord_nick,
        o.client_contact,
        o.boost_type,
        o.start_value,
        o.current_value,
        o.target_value,
        o.price,
        o.currency,
        o.expenses,
        o.status,
        o.assignee_name,
        o.deadline ? fmtDate(o.deadline) : "",
        o.paid_at ? fmtDate(o.paid_at) : "",
      ]
        .map(esc)
        .join(";")
    );
    const blob = new Blob(["\ufeff" + [head.map(esc).join(";"), ...lines].join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = view === "archive" ? "orders-archive.csv" : "orders.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function closeModal() {
    setModal(false);
    setEditing(null);
    setUploads([]);
    setKeepPaths([]);
    setIsDraggingFiles(false);
    setHistory([]);
    setCustomPerformer("");
    setForm(emptyForm());
  }

  function openNew() {
    setEditing(null);
    setCustomPerformer("");
    setForm(emptyForm());
    setUploads([]);
    setKeepPaths([]);
    setIsDraggingFiles(false);
    setHistory([]);
    setModal(true);
  }

  function openEdit(o: Order) {
    setNotice("");
    setEditing(o);
    const isCustom = !!o.assignee_name && !PERFORMERS.includes(o.assignee_name);
    setCustomPerformer(isCustom ? o.assignee_name : "");
    setForm({
      order_date: localInput(new Date(o.order_date)),
      source: o.source,
      source_details: o.source_details || "",
      client_contact: o.client_contact || "",
      discord_nick: o.discord_nick,
      account_id: o.account_id || "",
      boost_type: o.boost_type,
      start_value: String(o.start_value),
      target_value: String(o.target_value),
      current_value: String(o.current_value),
      mmr_per_win: String(o.mmr_per_win),
      price: String(o.price),
      currency: o.currency,
      expenses: String(o.expenses),
      deadline: o.deadline ? localInput(new Date(o.deadline)) : "",
      paid_at: o.paid_at ? localInput(new Date(o.paid_at)) : "",
      duo_share: String(o.duo_share_bogdan),
      description: o.description || "",
      status: o.status || "Новый",
      assignee_name: isCustom ? "Свой вариант" : o.assignee_name || "",
    });
    setUploads([]);
    setKeepPaths(o.screenshot_paths || []);
    setIsDraggingFiles(false);
    setModal(true);
    loadHistory(o.id);
  }

  async function deleteOrder(o: Order) {
    if (!confirm(`Удалить заказ #${o.order_number}? Это действие нельзя отменить.`)) return;
    setBusy(true);
    const { error } = await supabase
      .from("orders")
      .delete()
      .eq("id", o.id)
      .eq("workspace_id", workspaceId);
    if (error) setNotice(error.message);
    else {
      if (o.screenshot_paths?.length)
        await supabase.storage.from("order-screenshots").remove(o.screenshot_paths);
      await loadOrders();
    }
    setBusy(false);
  }

  const activeOrders = useMemo(() => orders.filter((o) => !isArchived(o)), [orders]);
  const archivedOrders = useMemo(() => orders.filter((o) => isArchived(o)), [orders]);

  const urgentDeadlines = useMemo(
    () =>
      activeOrders
        .filter((o) => isOverdue(o) || isHotDeadline(o))
        .sort((a, b) => new Date(a.deadline!).getTime() - new Date(b.deadline!).getTime()),
    [activeOrders]
  );

  const performerOptions = useMemo(() => {
    const base = ["Богдан", "Артём", "Делали в дуо"];
    const extra = Array.from(
      new Set(
        orders
          .map((o) => (o.assignee_name || "").trim())
          .filter((name) => name && !base.includes(name))
      )
    );
    return [...base, ...extra];
  }, [orders]);

  const filteredActive = useMemo(
    () =>
      activeOrders
        .filter((o) => {
          const q = search.toLowerCase();
          const matches =
            !q ||
            [
              o.discord_nick,
              o.client_contact,
              o.account_id,
              o.description,
              String(o.order_number),
              o.assignee_name || "",
              o.source_details || "",
            ].some((v) => (v || "").toLowerCase().includes(q));
          const date = !dateFilter || o.order_date.slice(0, 10) === dateFilter;
          const status = !statusFilter || (o.status || "Новый") === statusFilter;
          const perf = !performerFilter || (o.assignee_name || "") === performerFilter;
          return matches && date && status && perf && (!overdueOnly || isOverdue(o));
        })
        .sort(sorter(sortBy)),
    [activeOrders, search, dateFilter, statusFilter, performerFilter, overdueOnly, sortBy]
  );

  const filteredArchive = useMemo(
    () =>
      archivedOrders
        .filter((o) => {
          const q = archSearch.toLowerCase();
          const matches =
            !q ||
            [
              o.discord_nick,
              o.client_contact,
              o.account_id,
              o.description,
              String(o.order_number),
              o.assignee_name || "",
              o.source_details || "",
            ].some((v) => (v || "").toLowerCase().includes(q));
          const date =
            !archDate ||
            o.order_date.slice(0, 10) === archDate ||
            (o.paid_at ? o.paid_at.slice(0, 10) === archDate : false);
          const perf = !archPerformer || (o.assignee_name || "") === archPerformer;
          const curr = !archCurrency || (o.currency || "RUB") === archCurrency;
          return matches && date && perf && curr;
        })
        .sort(sorter(sortBy)),
    [archivedOrders, archSearch, archDate, archPerformer, archCurrency, sortBy]
  );

  // ---------- Финансы ----------
  const finance = useMemo(() => {
    const since =
      period === "week" ? Date.now() - 7 * 864e5 : period === "month" ? Date.now() - 30 * 864e5 : 0;
    const rows = orders.filter(
      (o) =>
        o.currency === finCurrency &&
        o.status !== "Отменено" &&
        new Date(o.order_date).getTime() >= since
    );
    const net = (o: Order) => o.price - o.expenses;
    const sum = (list: Order[], f: (o: Order) => number) => list.reduce((a, o) => a + f(o), 0);

    const bogdan = rows.filter((o) => o.assignee_name === "Богдан");
    const artem = rows.filter((o) => o.assignee_name === "Артём");
    const duo = rows.filter((o) => o.assignee_name === "Делали в дуо");
    const other = rows.filter((o) => !["Богдан", "Артём", "Делали в дуо"].includes(o.assignee_name));

    const duoNet = sum(duo, net);
    const duoBogdan = sum(duo, (o) => (net(o) * o.duo_share_bogdan) / 100);
    const duoArtem = duoNet - duoBogdan;
    const paidRows = orders.filter(
      (o) =>
        o.currency === finCurrency &&
        o.status === "Выплачено" &&
        new Date(o.paid_at || o.order_date).getTime() >= since
    );
    return {
      count: rows.length,
      revenue: sum(rows, (o) => o.price),
      expenses: sum(rows, (o) => o.expenses),
      profit: sum(rows, net),
      paid: sum(paidRows, (o) => o.price),
      pending: sum(
        rows.filter((o) => o.status === "Ожидаю выплату"),
        (o) => o.price
      ),
      bogdanSolo: sum(bogdan, net),
      artemSolo: sum(artem, net),
      duoNet,
      duoBogdan,
      duoArtem,
      bogdan: sum(bogdan, net) + duoBogdan,
      artem: sum(artem, net) + duoArtem,
      other: sum(other, net),
      counts: { bogdan: bogdan.length, artem: artem.length, duo: duo.length, other: other.length },
    };
  }, [orders, period, finCurrency]);

  const monthlyStats = useMemo(() => {
    const map = new Map<
      string,
      {
        month: string;
        count: number;
        revenue: number;
        expenses: number;
        profit: number;
        bogdanPaid: number;
        artemPaid: number;
      }
    >();

    for (const o of orders) {
      if (o.currency !== finCurrency || o.status === "Отменено") continue;
      const key = monthKey(o.order_date);
      const item = map.get(key) || {
        month: key,
        count: 0,
        revenue: 0,
        expenses: 0,
        profit: 0,
        bogdanPaid: 0,
        artemPaid: 0,
      };
      const net = o.price - o.expenses;
      const shareBogdan = Math.min(100, Math.max(0, num(o.duo_share_bogdan)));

      item.count += 1;
      item.revenue += o.price;
      item.expenses += o.expenses;
      item.profit += net;

      if (o.status === "Выплачено") {
        let bShare = 0;
        let aShare = 0;
        if (o.assignee_name === "Богдан") {
          bShare = net;
        } else if (o.assignee_name === "Артём") {
          aShare = net;
        } else if (o.assignee_name === "Делали в дуо") {
          bShare = (net * shareBogdan) / 100;
          aShare = net - bShare;
        }
        item.bogdanPaid += bShare;
        item.artemPaid += aShare;
      }

      map.set(key, item);
    }

    return Array.from(map.values()).sort((a, b) => b.month.localeCompare(a.month));
  }, [orders, finCurrency]);

  const notifications = useMemo(() => {
    const now = Date.now();
    const myEmail = (session?.user?.email || "").toLowerCase();

    const lastActivityByOrder = new Map<string, number>();
    for (const h of recentHistory) {
      const ts = new Date(h.created_at).getTime();
      if (!lastActivityByOrder.has(h.order_id) || ts > lastActivityByOrder.get(h.order_id)!) {
        lastActivityByOrder.set(h.order_id, ts);
      }
    }

    const overdue = activeOrders.filter(isOverdue);
    const hot = activeOrders.filter(isHotDeadline);
    const stale = activeOrders.filter((o) => {
      if (DONE_STATUSES.includes(o.status || "Новый")) return false;
      const last = lastActivityByOrder.get(o.id) || new Date(o.order_date).getTime();
      return now - last > 2 * 864e5;
    });

    const teamChanges = recentHistory
      .filter((h) => h.user_email && h.user_email.toLowerCase() !== myEmail)
      .slice(0, 8);

    const total = overdue.length + hot.length + stale.length + teamChanges.length;
    return { overdue, hot, stale, teamChanges, total };
  }, [activeOrders, recentHistory, session]);

  const analytics = useMemo(() => {
    const rows = orders.filter((o) => o.currency === finCurrency && o.status !== "Отменено");
    const avgCheck = rows.length ? rows.reduce((a, o) => a + o.price, 0) / rows.length : 0;

    const days: Array<{ label: string; key: string; revenue: number; count: number }> = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 864e5);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
      days.push({ label, key, revenue: 0, count: 0 });
    }
    const dayMap = new Map(days.map((d) => [d.key, d]));
    for (const o of rows) {
      const k = o.order_date.slice(0, 10);
      const slot = dayMap.get(k);
      if (slot) {
        slot.revenue += o.price;
        slot.count += 1;
      }
    }
    const maxDayRevenue = Math.max(1, ...days.map((d) => d.revenue));

    const spanMs = period === "week" ? 7 * 864e5 : period === "month" ? 30 * 864e5 : 0;
    let deltaPct: number | null = null;
    if (spanMs > 0) {
      const now = Date.now();
      const curRev = rows
        .filter((o) => new Date(o.order_date).getTime() >= now - spanMs)
        .reduce((a, o) => a + o.price, 0);
      const prevRev = rows
        .filter((o) => {
          const t = new Date(o.order_date).getTime();
          return t >= now - spanMs * 2 && t < now - spanMs;
        })
        .reduce((a, o) => a + o.price, 0);
      if (prevRev > 0) deltaPct = ((curRev - prevRev) / prevRev) * 100;
      else if (curRev > 0) deltaPct = 100;
    }

    return { avgCheck, days, maxDayRevenue, deltaPct };
  }, [orders, finCurrency, period]);

  const todayStr = new Date().toISOString().slice(0, 10);
  const unit = UNITS[form.boost_type];
  const formWins = winsLeft(num(form.target_value), num(form.current_value), num(form.mmr_per_win));

  function renderOrderCard(o: Order, isArchiveView: boolean) {
    const u = UNITS[o.boost_type] || "";
    const step = o.boost_type === "Рейтинг" ? num(o.mmr_per_win) || 25 : 1;
    const left = winsLeft(o.target_value, o.current_value, o.mmr_per_win);
    const status = o.status || "Новый";
    const overdue = isOverdue(o);
    const hot = !overdue && isHotDeadline(o);
    const reportText = formatReport(o);

    return (
      <article className="order-card" key={o.id}>
        <div className="card-top">
          <span className="order-number">#{String(o.order_number).padStart(4, "0")}</span>
          <span className="date-label">{new Date(o.order_date).toLocaleString("ru-RU")}</span>
        </div>
        <h3>{o.discord_nick}</h3>
        <p className="client-sub">
          {[
            o.source === "Другое" ? o.source_details : o.source,
            o.client_contact,
            o.account_id && `ID ${o.account_id}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>

        <div className="copy-bar">
          {o.account_id && (
            <button
              type="button"
              className="copy-btn"
              onClick={() => copyText(`id-${o.id}`, o.account_id)}
            >
              {copiedKey === `id-${o.id}` ? "ID скопирован ✓" : `Копировать ID (${o.account_id})`}
            </button>
          )}
          {o.client_contact && (
            <button
              type="button"
              className="copy-btn"
              onClick={() => copyText(`contact-${o.id}`, o.client_contact)}
            >
              {copiedKey === `contact-${o.id}` ? "Контакт ✓" : "Контакт"}
            </button>
          )}
          <button
            type="button"
            className="copy-btn"
            onClick={() => copyText(`report-${o.id}`, reportText)}
            title={reportText}
          >
            {copiedKey === `report-${o.id}` ? "Отчёт ✓" : "Отчёт"}
          </button>
        </div>

        <div className="tags">
          <select
            className={`status-pill quick-select status-${status.replaceAll(" ", "-")}`}
            value={status}
            onChange={(e) => quickStatus(o, e.target.value)}
            aria-label="Статус заказа"
          >
            {STATUSES.map((st) => (
              <option key={st}>{st}</option>
            ))}
          </select>
          {!isArchiveView && status !== "Выполнено" && (
            <button
              type="button"
              className="quick-status-btn"
              onClick={() => quickStatus(o, "Выполнено")}
            >
              Выполнено
            </button>
          )}
          {!isArchiveView && status !== "Выплачено" && (
            <button
              type="button"
              className="quick-status-btn paid"
              onClick={() => quickStatus(o, "Выплачено")}
            >
              Выплачено
            </button>
          )}
          {isArchiveView && (
            <button
              type="button"
              className="quick-status-btn"
              onClick={() => restoreFromArchive(o)}
            >
              Вернуть в активные
            </button>
          )}
          <span className="tag">{o.boost_type}</span>
          {o.deadline && (
            <span className={`tag ${overdue ? "tag-red" : hot ? "tag-amber" : ""}`}>
              {overdue ? "Просрочен · " : hot ? "Горящий · " : "Дедлайн · "}
              {fmtDate(o.deadline)}
            </span>
          )}
          {o.paid_at && <span className="tag">Выплата · {fmtDate(o.paid_at)}</span>}
        </div>

        {o.target_value > 0 && (
          <div className="progress">
            <div className="progress-head">
              <span>
                {o.start_value} → <b>{o.current_value}</b> / {o.target_value} {u}
              </span>
              <span>{Math.round(progressPct(o))}%</span>
            </div>
            <div className="bar">
              <i style={{ width: `${progressPct(o)}%` }} />
            </div>
            <div className="progress-foot">
              <span>
                {o.boost_type === "Рейтинг"
                  ? left > 0
                    ? `Осталось ≈ ${left} побед (+${o.mmr_per_win} MMR за победу)`
                    : "Цель достигнута"
                  : o.current_value >= o.target_value
                    ? "Цель достигнута"
                    : `Осталось ${o.target_value - o.current_value} ${u}`}
              </span>
              <span className="step-group">
                <button
                  type="button"
                  className="step-btn"
                  onClick={() => adjustProgress(o, -1)}
                  disabled={o.current_value <= 0}
                >
                  {o.boost_type === "Рейтинг" ? "-1 win" : `-${step}`}
                </button>
                <button
                  type="button"
                  className="step-btn"
                  onClick={() => adjustProgress(o, 1)}
                >
                  {o.boost_type === "Рейтинг" ? "+1 win" : `+${step}`}
                </button>
              </span>
            </div>
          </div>
        )}

        {inlineEdit?.orderId === o.id && inlineEdit.field === "assignee" ? (
          <div
            className="inline-box"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                saveInlineEdit(o);
              }
            }}
          >
            <div className="inline-row">
              <select
                value={inlineAssigneeSelect}
                onChange={(e) => {
                  setInlineAssigneeSelect(e.target.value);
                  if (e.target.value !== "Свой вариант") setInlineAssigneeCustom("");
                }}
              >
                <option value="">Не указан</option>
                {PERFORMERS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              {inlineAssigneeSelect === "Свой вариант" && (
                <input
                  value={inlineAssigneeCustom}
                  onChange={(e) => setInlineAssigneeCustom(e.target.value)}
                  placeholder="Имя исполнителя"
                  autoFocus
                />
              )}
              {inlineAssigneeSelect === "Делали в дуо" && (
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={inlineDuoShare}
                  onChange={(e) => setInlineDuoShare(e.target.value)}
                  placeholder="Доля Богдана %"
                  style={{ width: 92 }}
                />
              )}
            </div>
            <div className="inline-actions">
              <button
                type="button"
                className="step-btn"
                onClick={() => saveInlineEdit(o)}
                disabled={inlineSaving}
              >
                {inlineSaving ? "..." : "Сохранить"}
              </button>
              <button
                type="button"
                className="copy-btn"
                onClick={() => setInlineEdit(null)}
                disabled={inlineSaving}
              >
                Отмена
              </button>
            </div>
          </div>
        ) : (
          <div
            className="assignee editable-field"
            title="Кликни, чтобы быстро сменить исполнителя"
            onClick={() => startInlineEdit(o, "assignee")}
          >
            Исполнитель: <b>{o.assignee_name || "Не указан"}</b>
            {o.assignee_name === "Делали в дуо" &&
              ` (Богдан ${o.duo_share_bogdan}% / Артём ${100 - o.duo_share_bogdan}%)`}
          </div>
        )}

        {inlineEdit?.orderId === o.id && inlineEdit.field === "description" ? (
          <div
            className="inline-box"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                saveInlineEdit(o);
              }
            }}
          >
            <textarea
              rows={2}
              value={inlineDesc}
              onChange={(e) => setInlineDesc(e.target.value)}
              placeholder="Описание / комментарий..."
              autoFocus
            />
            <div className="inline-actions">
              <button
                type="button"
                className="step-btn"
                onClick={() => saveInlineEdit(o)}
                disabled={inlineSaving}
              >
                {inlineSaving ? "..." : "Сохранить"}
              </button>
              <button
                type="button"
                className="copy-btn"
                onClick={() => setInlineEdit(null)}
                disabled={inlineSaving}
              >
                Отмена
              </button>
            </div>
          </div>
        ) : o.description ? (
          <p
            className="description editable-field"
            title="Кликни, чтобы быстро изменить описание"
            onClick={() => startInlineEdit(o, "description")}
          >
            {o.description}
          </p>
        ) : (
          <button
            type="button"
            className="add-note-btn"
            onClick={() => startInlineEdit(o, "description")}
          >
            + заметка
          </button>
        )}

        {o.screenshot_paths.length > 0 && (
          <div className="screenshots">
            {o.screenshot_paths.map((p, idx) =>
              imageLinks[p] ? (
                <button
                  key={p}
                  type="button"
                  className="shot-btn"
                  onClick={() => setLightbox({ paths: o.screenshot_paths, index: idx })}
                >
                  <img src={imageLinks[p]} alt="Скриншот заказа" />
                </button>
              ) : null
            )}
          </div>
        )}

        {inlineEdit?.orderId === o.id && inlineEdit.field === "price" ? (
          <div
            className="money-line inline-money"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                saveInlineEdit(o);
              }
            }}
          >
            <span>Цена ({o.currency})</span>
            <div className="inline-actions">
              <input
                type="number"
                step="any"
                min="0"
                className="inline-price-input"
                value={inlinePrice}
                onChange={(e) => setInlinePrice(e.target.value)}
                autoFocus
              />
              <button
                type="button"
                className="step-btn"
                onClick={() => saveInlineEdit(o)}
                disabled={inlineSaving}
              >
                {inlineSaving ? "..." : "OK"}
              </button>
              <button
                type="button"
                className="copy-btn"
                onClick={() => setInlineEdit(null)}
                disabled={inlineSaving}
              >
                ×
              </button>
            </div>
          </div>
        ) : (
          <div
            className="money-line editable-field"
            title="Кликни, чтобы быстро изменить цену"
            onClick={() => startInlineEdit(o, "price")}
          >
            <span>Цена</span>
            <b>{money(o.price, o.currency)}</b>
          </div>
        )}

        <div className="card-actions">
          <span className="attachment-count">Файлов: {o.screenshot_paths.length}</span>
          <div>
            <button className="text-action" onClick={() => openEdit(o)}>
              Изменить
            </button>
            <button
              className="text-action danger"
              onClick={() => deleteOrder(o)}
              disabled={busy}
            >
              Удалить
            </button>
          </div>
        </div>
      </article>
    );
  }

  // ---------- Авторизация ----------
  if (!session)
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <div className="brand-mark">OD</div>
          <h1>пацанский ворк</h1>
          <p className="muted">Общая история заказов вашей команды.</p>
          <form onSubmit={authenticate} className="stack">
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
              />
            </label>
            <label>
              Пароль
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Минимум 6 символов"
                minLength={6}
                required
              />
            </label>
            <button className="primary" disabled={busy}>
              {busy ? "Подождите..." : authMode === "login" ? "Войти" : "Создать аккаунт"}
            </button>
          </form>
          <button
            className="link-button"
            onClick={() => setAuthMode(authMode === "login" ? "signup" : "login")}
          >
            {authMode === "login" ? "Нет аккаунта? Зарегистрироваться" : "Уже есть аккаунт? Войти"}
          </button>
          {notice && <p className="notice">{notice}</p>}
          <p className="tiny muted">Доступ к заказам получают только участники общей рабочей области.</p>
        </section>
      </main>
    );

  return (
    <main className="app-shell">
      <aside className="side-rail left" aria-hidden="true">
        <div className="side-card">
          <img src="/БОДЯН.jpg" alt="" />
        </div>
      </aside>

      <aside className="side-rail right" aria-hidden="true">
        <div className="side-card">
          <img src="/ТЁМИК.jpg" alt="" />
        </div>
      </aside>

      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">OD</div>
          пацанский ворк
        </div>
        <div className="user-area">
          <div className="notif-wrap">
            <button
              type="button"
              className="ghost notif-btn"
              onClick={() => setNotifOpen((v) => !v)}
              aria-label="Уведомления"
            >
              Уведомления
              {notifications.total > 0 && (
                <span className="notif-badge">{notifications.total}</span>
              )}
            </button>
            {notifOpen && (
              <div className="notif-panel">
                <div className="notif-head">
                  <b>Центр уведомлений</b>
                  <button type="button" className="copy-btn" onClick={() => setNotifOpen(false)}>
                    ×
                  </button>
                </div>
                {notifications.total === 0 ? (
                  <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                    Всё спокойно, срочных уведомлений нет.
                  </p>
                ) : (
                  <div className="notif-list">
                    {notifications.overdue.map((o) => (
                      <div key={`ov-${o.id}`} className="notif-item overdue">
                        <span>
                          Просрочен #{String(o.order_number).padStart(4, "0")} · {o.discord_nick}
                        </span>
                        <button
                          type="button"
                          className="copy-btn"
                          onClick={() => {
                            setNotifOpen(false);
                            openEdit(o);
                          }}
                        >
                          Открыть
                        </button>
                      </div>
                    ))}
                    {notifications.hot.map((o) => (
                      <div key={`ht-${o.id}`} className="notif-item hot">
                        <span>
                          Скоро дедлайн #{String(o.order_number).padStart(4, "0")} · {o.discord_nick}
                        </span>
                        <button
                          type="button"
                          className="copy-btn"
                          onClick={() => {
                            setNotifOpen(false);
                            openEdit(o);
                          }}
                        >
                          Открыть
                        </button>
                      </div>
                    ))}
                    {notifications.stale.map((o) => (
                      <div key={`st-${o.id}`} className="notif-item">
                        <span>
                          Без обновлений 2+ дн. #{String(o.order_number).padStart(4, "0")} ·{" "}
                          {o.discord_nick}
                        </span>
                        <button
                          type="button"
                          className="copy-btn"
                          onClick={() => {
                            setNotifOpen(false);
                            openEdit(o);
                          }}
                        >
                          Открыть
                        </button>
                      </div>
                    ))}
                    {notifications.teamChanges.map((h) => {
                      const ord = orders.find((x) => x.id === h.order_id);
                      return (
                        <div key={`tm-${h.id}`} className="notif-item team">
                          <span>
                            {h.user_email}:{" "}
                            {h.action === "created" ? "создал" : `${h.field} → ${h.new_value}`}
                            {ord ? ` (#${ord.order_number})` : ""}
                          </span>
                          <small>{fmtDate(h.created_at)}</small>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
          <span>{session.user.email}</span>
          <button className="ghost" onClick={() => supabase.auth.signOut()}>
            Выйти
          </button>
        </div>
      </header>

      <nav className="tabs">
        <button
          className={`tab ${view === "orders" ? "active" : ""}`}
          onClick={() => setView("orders")}
        >
          ордеры ({activeOrders.length})
        </button>
        <button
          className={`tab ${view === "archive" ? "active" : ""}`}
          onClick={() => setView("archive")}
        >
          архив ({archivedOrders.length})
        </button>
        <button
          className={`tab ${view === "finance" ? "active" : ""}`}
          onClick={() => setView("finance")}
        >
          деньги
        </button>
      </nav>

      {notice && (
        <div className="notice wide">
          {notice}
          <button onClick={() => setNotice("")}>×</button>
        </div>
      )}

      {view === "orders" ? (
        <>
          <section className="page-heading">
            <div>
              <h1>История заказов</h1>
              <p className="muted">
                Активные заказы · «Выплачено» уходит в архив · поиск: «/», закрыть окно: «Esc»
              </p>
            </div>
            <div className="heading-actions">
              <div className="period">
                <button
                  type="button"
                  className={ordersLayout === "grid" ? "active" : ""}
                  onClick={() => setOrdersLayout("grid")}
                >
                  Список
                </button>
                <button
                  type="button"
                  className={ordersLayout === "kanban" ? "active" : ""}
                  onClick={() => setOrdersLayout("kanban")}
                >
                  Kanban
                </button>
              </div>
              <button className="primary" onClick={openNew}>
                ＋ Новый заказ
              </button>
            </div>
          </section>

          {urgentDeadlines.length > 0 && (
            <section className="deadline-alert-box">
              <div className="deadline-alert-head">
                <b>Дедлайны на контроле ({urgentDeadlines.length})</b>
                <span className="muted">Просроченные и до 6 часов</span>
              </div>
              <div className="deadline-alert-list">
                {urgentDeadlines.map((o) => {
                  const overdue = isOverdue(o);
                  return (
                    <div key={o.id} className={`deadline-pill ${overdue ? "overdue" : "hot"}`}>
                      <span>
                        #{String(o.order_number).padStart(4, "0")} · <b>{o.discord_nick}</b> ·{" "}
                        {overdue ? "Просрочен" : "Скоро срок"} ({fmtDate(o.deadline!)})
                      </span>
                      <button type="button" className="copy-btn" onClick={() => openEdit(o)}>
                        Открыть
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className="stats">
            <div className="stat-card">
              <span>Активных клов</span>
              <strong>{activeOrders.length}</strong>
              <small>В архиве: {archivedOrders.length}</small>
            </div>
            <div className="stat-card">
              <span>воркаем</span>
              <strong>{activeOrders.filter((o) => o.status === "В работе").length}</strong>
              <small>
                Сегодня: {activeOrders.filter((o) => o.order_date.slice(0, 10) === todayStr).length} ·
                Просрочено: {activeOrders.filter(isOverdue).length}
              </small>
            </div>
            <div className="stat-card">
              <span>всего</span>
              <strong>{filteredActive.length}</strong>
              <small>с учётом фильтров</small>
            </div>
          </section>

          <section className="toolbar">
            <div className="searchbox">
              <span>⌕</span>
              <input
                ref={searchRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск (/): клиент, контакт, ID аккаунта, описание..."
              />
            </div>
            <input
              className="date-input"
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
            />
            <select
              className="status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">Все активные статусы</option>
              {STATUSES.filter((s) => s !== "Выплачено").map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select
              className="status-filter"
              value={performerFilter}
              onChange={(e) => setPerformerFilter(e.target.value)}
              aria-label="Исполнитель"
            >
              <option value="">Все исполнители</option>
              {performerOptions.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              className="status-filter"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Сортировка"
            >
              {Object.entries(SORTS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <button
              className={`ghost ${overdueOnly ? "on" : ""}`}
              onClick={() => setOverdueOnly(!overdueOnly)}
            >
              проебаны сроки
            </button>
            <button className="ghost" onClick={exportCsv}>
              Экспорт CSV
            </button>
            {(search || dateFilter || statusFilter || performerFilter || overdueOnly) && (
              <button
                className="ghost"
                onClick={() => {
                  setSearch("");
                  setDateFilter("");
                  setStatusFilter("");
                  setPerformerFilter("");
                  setOverdueOnly(false);
                }}
              >
                Сбросить
              </button>
            )}
          </section>

          {loading ? (
            <div className="empty">Загружаем заказы...</div>
          ) : filteredActive.length === 0 ? (
            <div className="empty">
              <h3>Активных заказов не найдено</h3>
              <p>Добавь новый заказ, проверь архив или измени фильтры.</p>
              <button className="primary" onClick={openNew}>
                Добавить заказ
              </button>
            </div>
          ) : ordersLayout === "kanban" ? (
            <section className="kanban-board">
              {KANBAN_COLS.map((col) => {
                const colOrders = filteredActive.filter((o) => (o.status || "Новый") === col);
                return (
                  <div
                    key={col}
                    className={`kanban-col ${dragOverStatus === col ? "drag-over" : ""}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverStatus(col);
                    }}
                    onDragLeave={() => setDragOverStatus((prev) => (prev === col ? null : prev))}
                    onDrop={async (e) => {
                      e.preventDefault();
                      setDragOverStatus(null);
                      const id = e.dataTransfer.getData("text/plain") || dragOrderId;
                      setDragOrderId(null);
                      const target = orders.find((x) => x.id === id);
                      if (target && target.status !== col) {
                        await quickStatus(target, col);
                      }
                    }}
                  >
                    <div className="kanban-col-head">
                      <b>{col}</b>
                      <span>{colOrders.length}</span>
                    </div>
                    <div className="kanban-col-body">
                      {colOrders.map((o) => (
                        <article
                          key={o.id}
                          className="kanban-card"
                          draggable
                          onDragStart={(e) => {
                            setDragOrderId(o.id);
                            e.dataTransfer.setData("text/plain", o.id);
                          }}
                          onDragEnd={() => {
                            setDragOrderId(null);
                            setDragOverStatus(null);
                          }}
                        >
                          <div className="card-top">
                            <span className="order-number">
                              #{String(o.order_number).padStart(4, "0")}
                            </span>
                            <span className="date-label">{money(o.price, o.currency)}</span>
                          </div>
                          <b>{o.discord_nick}</b>
                          <small className="muted">
                            {o.assignee_name || "Не указан"} · {o.boost_type}
                          </small>
                          {o.deadline && (
                            <span
                              className={`tag ${
                                isOverdue(o) ? "tag-red" : isHotDeadline(o) ? "tag-amber" : ""
                              }`}
                            >
                              {fmtDate(o.deadline)}
                            </span>
                          )}
                          <div className="kanban-card-actions">
                            <button type="button" className="copy-btn" onClick={() => openEdit(o)}>
                              Открыть
                            </button>
                            {col === "Ожидаю выплату" && (
                              <button
                                type="button"
                                className="quick-status-btn paid"
                                onClick={() => quickStatus(o, "Выплачено")}
                              >
                                Выплачено
                              </button>
                            )}
                          </div>
                        </article>
                      ))}
                      {colOrders.length === 0 && (
                        <p className="muted kanban-empty">Перетащи заказ сюда</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </section>
          ) : (
            <section className="orders-grid">
              {filteredActive.slice(0, visible).map((o) => renderOrderCard(o, false))}
              {filteredActive.length > visible && (
                <button className="ghost more" onClick={() => setVisible(visible + 20)}>
                  Показать ещё ({filteredActive.length - visible})
                </button>
              )}
            </section>
          )}
        </>
      ) : view === "archive" ? (
        <>
          <section className="page-heading">
            <div>
              <h1>Архив заказов</h1>
              <p className="muted">
                Выплаченные заказы хранятся здесь, чтобы не захламлять активный список.
              </p>
            </div>
            <button className="ghost" onClick={exportCsv}>
              Экспорт CSV
            </button>
          </section>

          <section className="toolbar">
            <div className="searchbox">
              <span>⌕</span>
              <input
                value={archSearch}
                onChange={(e) => setArchSearch(e.target.value)}
                placeholder="Поиск в архиве: клиент, контакт, ID, № заказа, описание..."
              />
            </div>
            <input
              className="date-input"
              type="date"
              value={archDate}
              onChange={(e) => setArchDate(e.target.value)}
              aria-label="Фильтр по дате в архиве"
            />
            <select
              className="status-filter"
              value={archPerformer}
              onChange={(e) => setArchPerformer(e.target.value)}
              aria-label="Исполнитель в архиве"
            >
              <option value="">Все исполнители</option>
              {performerOptions.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              className="status-filter"
              value={archCurrency}
              onChange={(e) => setArchCurrency(e.target.value)}
              aria-label="Валюта в архиве"
            >
              <option value="">Все валюты</option>
              {Object.keys(CURRENCIES).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            {(archSearch || archDate || archPerformer || archCurrency) && (
              <button
                className="ghost"
                onClick={() => {
                  setArchSearch("");
                  setArchDate("");
                  setArchPerformer("");
                  setArchCurrency("");
                }}
              >
                Сбросить
              </button>
            )}
          </section>

          {loading ? (
            <div className="empty">Загружаем архив...</div>
          ) : filteredArchive.length === 0 ? (
            <div className="empty">
              <h3>В архиве пока пусто</h3>
              <p>Когда заказ получит статус «Выплачено», он появится здесь.</p>
            </div>
          ) : (
            <section className="orders-grid">
              {filteredArchive.slice(0, archVisible).map((o) => renderOrderCard(o, true))}
              {filteredArchive.length > archVisible && (
                <button className="ghost more" onClick={() => setArchVisible(archVisible + 20)}>
                  Показать ещё ({filteredArchive.length - archVisible})
                </button>
              )}
            </section>
          )}
        </>
      ) : (
        <>
          <section className="page-heading">
            <div>
              <h1>деньги</h1>
              <p className="muted">
                Отменённые заказы не учитываются. Дуо делится по доле из заказа (по умолчанию 50/50).
                «Выплачено» считается по дате выплаты.
              </p>
            </div>
            <div className="period">
              {(
                [
                  ["week", "Неделя"],
                  ["month", "Месяц"],
                  ["all", "Всё время"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  className={period === k ? "active" : ""}
                  onClick={() => setPeriod(k)}
                >
                  {label}
                </button>
              ))}
              <select
                style={{ width: "auto" }}
                value={finCurrency}
                onChange={(e) => setFinCurrency(e.target.value)}
              >
                {Object.keys(CURRENCIES).map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
          </section>

          <section className="stats four">
            <div className="stat-card">
              <span>Выручка</span>
              <strong>{money(finance.revenue, finCurrency)}</strong>
              <small>Заказов: {finance.count}</small>
            </div>
            <div className="stat-card">
              <span>Выплачено</span>
              <strong>{money(finance.paid, finCurrency)}</strong>
              <small>Ожидает выплаты: {money(finance.pending, finCurrency)}</small>
            </div>
            <div className="stat-card">
              <span>Расходы</span>
              <strong>{money(finance.expenses, finCurrency)}</strong>
              <small>Комиссии и затраты</small>
            </div>
            <div className="stat-card accent">
              <span>Чистая прибыль</span>
              <strong>{money(finance.profit, finCurrency)}</strong>
              <small>Выручка − расходы</small>
            </div>
          </section>

          <section className="stats" style={{ marginTop: 12 }}>
            <div className="stat-card">
              <span>Средний чек</span>
              <strong>{money(analytics.avgCheck, finCurrency)}</strong>
              <small>За всё время в {finCurrency}</small>
            </div>
            <div className="stat-card">
              <span>Динамика выручки</span>
              <strong>
                {analytics.deltaPct === null
                  ? "—"
                  : `${analytics.deltaPct >= 0 ? "+" : ""}${Math.round(analytics.deltaPct)}%`}
              </strong>
              <small>
                {period === "all" ? "Выбери неделю или месяц" : "К предыдущему периоду"}
              </small>
            </div>
          </section>

          <h2 className="section-title">Доход по дням (последние 14 дней)</h2>
          <div className="bar-chart">
            {analytics.days.map((d) => (
              <div
                key={d.key}
                className="bar-col"
                title={`${d.label}: ${money(d.revenue, finCurrency)} (${d.count} зак.)`}
              >
                <div className="bar-track">
                  <div
                    className="bar-fill"
                    style={{ height: `${Math.round((d.revenue / analytics.maxDayRevenue) * 100)}%` }}
                  />
                </div>
                <small>{d.label}</small>
              </div>
            ))}
          </div>

          <h2 className="section-title">Прибыль по участникам</h2>
          <table className="fin-table">
            <thead>
              <tr>
                <th>Участник</th>
                <th>Соло</th>
                <th>Доля от дуо</th>
                <th>Итого</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Богдан ({finance.counts.bogdan})</td>
                <td>{money(finance.bogdanSolo, finCurrency)}</td>
                <td>{money(finance.duoBogdan, finCurrency)}</td>
                <td>
                  <b>{money(finance.bogdan, finCurrency)}</b>
                </td>
              </tr>
              <tr>
                <td>Артём ({finance.counts.artem})</td>
                <td>{money(finance.artemSolo, finCurrency)}</td>
                <td>{money(finance.duoArtem, finCurrency)}</td>
                <td>
                  <b>{money(finance.artem, finCurrency)}</b>
                </td>
              </tr>
              <tr>
                <td>Дуо, всего ({finance.counts.duo})</td>
                <td>—</td>
                <td>{money(finance.duoNet, finCurrency)}</td>
                <td>{money(finance.duoNet, finCurrency)}</td>
              </tr>
              <tr>
                <td>Другие исполнители ({finance.counts.other})</td>
                <td>{money(finance.other, finCurrency)}</td>
                <td>—</td>
                <td>{money(finance.other, finCurrency)}</td>
              </tr>
            </tbody>
          </table>

          <h2 className="section-title">Статистика по месяцам ({finCurrency})</h2>
          {monthlyStats.length === 0 ? (
            <div className="empty">
              <h3>Нет данных за выбранную валюту</h3>
              <p>Создай заказ в {finCurrency}, чтобы увидеть разбивку по месяцам.</p>
            </div>
          ) : (
            <table className="fin-table">
              <thead>
                <tr>
                  <th>Месяц</th>
                  <th>Заказов</th>
                  <th>Выручка</th>
                  <th>Расходы</th>
                  <th>Прибыль</th>
                  <th>Выплачено Богдану</th>
                  <th>Выплачено Артёму</th>
                </tr>
              </thead>
              <tbody>
                {monthlyStats.map((m) => (
                  <tr key={m.month}>
                    <td>{formatMonthLabel(m.month)}</td>
                    <td>{m.count}</td>
                    <td>{money(m.revenue, finCurrency)}</td>
                    <td>{money(m.expenses, finCurrency)}</td>
                    <td>
                      <b>{money(m.profit, finCurrency)}</b>
                    </td>
                    <td>{money(m.bogdanPaid, finCurrency)}</td>
                    <td>{money(m.artemPaid, finCurrency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {modal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <section className="modal">
            <div className="modal-head">
              <div>
                <h2>{editing ? `Заказ #${editing.order_number}` : "Новый заказ"}</h2>
                <p>
                  {editing
                    ? "Изменения попадут в историю заказа."
                    : "Заполни данные клиента и условия буста."}
                </p>
              </div>
              <button className="close" onClick={closeModal} aria-label="Закрыть">
                ×
              </button>
            </div>

            <form onSubmit={saveOrder} className="stack">
              <label>
                Дата и время
                <input
                  type="datetime-local"
                  value={form.order_date}
                  onChange={(e) => setForm({ ...form, order_date: e.target.value })}
                  required
                />
              </label>

              <div className="form-section">Клиент</div>
              <div className="form-row">
                <label>
                  Источник
                  <select
                    value={form.source}
                    onChange={(e) => setForm({ ...form, source: e.target.value })}
                  >
                    {SOURCES.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  {form.source === "Выдаватель"
                    ? "Ник выдавателя"
                    : form.source === "FunPay"
                      ? "Ник или ID клиента"
                      : "Данные клиента"}
                  <input
                    value={form.discord_nick}
                    onChange={(e) => setForm({ ...form, discord_nick: e.target.value })}
                    required
                  />
                </label>
              </div>
              {form.source === "Другое" && (
                <label>
                  Площадка
                  <input
                    value={form.source_details}
                    onChange={(e) => setForm({ ...form, source_details: e.target.value })}
                    placeholder="Например, Telegram-чат, ЛС"
                    required
                  />
                </label>
              )}
              <div className="form-row">
                <label>
                  Discord / Telegram
                  <input
                    value={form.client_contact}
                    onChange={(e) => setForm({ ...form, client_contact: e.target.value })}
                    placeholder="Необязательно"
                  />
                </label>
                <label>
                  ID аккаунта
                  <input
                    value={form.account_id}
                    onChange={(e) => setForm({ ...form, account_id: e.target.value })}
                    placeholder="Необязательно"
                  />
                </label>
              </div>

              <div className="form-section">Буст</div>
              <label>
                Тип буста
                <select
                  value={form.boost_type}
                  onChange={(e) => setForm({ ...form, boost_type: e.target.value })}
                >
                  {BOOST_TYPES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <div className="form-row three">
                <label>
                  Начальное ({unit})
                  <input
                    type="number"
                    step="any"
                    value={form.start_value}
                    onChange={(e) => setForm({ ...form, start_value: e.target.value })}
                  />
                </label>
                <label>
                  Текущее ({unit})
                  <input
                    type="number"
                    step="any"
                    value={form.current_value}
                    onChange={(e) => setForm({ ...form, current_value: e.target.value })}
                  />
                </label>
                <label>
                  Целевое ({unit})
                  <input
                    type="number"
                    step="any"
                    value={form.target_value}
                    onChange={(e) => setForm({ ...form, target_value: e.target.value })}
                  />
                </label>
              </div>
              {form.boost_type === "Рейтинг" && (
                <>
                  <label>
                    MMR за победу
                    <input
                      type="number"
                      step="any"
                      value={form.mmr_per_win}
                      onChange={(e) => setForm({ ...form, mmr_per_win: e.target.value })}
                    />
                  </label>
                  <div className="calc-box">
                    Осталось MMR:{" "}
                    <b>{Math.max(0, num(form.target_value) - num(form.current_value))}</b> ·
                    Примерно побед: <b>{formWins}</b>
                  </div>
                </>
              )}

              <div className="form-section">Деньги</div>
              <div className="form-row three">
                <label>
                  Цена
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={form.price}
                    onChange={(e) => setForm({ ...form, price: e.target.value })}
                  />
                </label>
                <label>
                  Валюта
                  <select
                    value={form.currency}
                    onChange={(e) => setForm({ ...form, currency: e.target.value })}
                  >
                    {Object.keys(CURRENCIES).map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Расходы
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={form.expenses}
                    onChange={(e) => setForm({ ...form, expenses: e.target.value })}
                  />
                </label>
              </div>

              <div className="form-section">Выполнение</div>
              <div className="form-row">
                <label>
                  Статус заказа
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value })}
                  >
                    {STATUSES.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Кто выполнил
                  <select
                    value={form.assignee_name}
                    onChange={(e) => {
                      setForm({ ...form, assignee_name: e.target.value });
                      if (e.target.value !== "Свой вариант") setCustomPerformer("");
                    }}
                    required
                  >
                    <option value="">Выбери исполнителя</option>
                    {PERFORMERS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {form.assignee_name === "Свой вариант" && (
                <label>
                  Имя исполнителя
                  <input
                    value={customPerformer}
                    onChange={(e) => setCustomPerformer(e.target.value)}
                    required
                  />
                </label>
              )}

              {form.assignee_name === "Делали в дуо" && (
                <label>
                  Доля Богдана, % (Артём получает{" "}
                  {100 - Math.min(100, Math.max(0, num(form.duo_share)))}%)
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    value={form.duo_share}
                    onChange={(e) => setForm({ ...form, duo_share: e.target.value })}
                  />
                </label>
              )}
              <div className="form-row">
                <label>
                  Дедлайн
                  <input
                    type="datetime-local"
                    value={form.deadline}
                    onChange={(e) => setForm({ ...form, deadline: e.target.value })}
                  />
                </label>
                <label>
                  Дата выплаты
                  <input
                    type="datetime-local"
                    value={form.paid_at}
                    onChange={(e) => setForm({ ...form, paid_at: e.target.value })}
                  />
                </label>
              </div>

              <label>
                Описание
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Детали заказа, пожелания, результат..."
                />
              </label>

              {keepPaths.length > 0 && (
                <div className="thumbs">
                  {keepPaths.map((p) => (
                    <div className="thumb" key={p}>
                      {imageLinks[p] ? <img src={imageLinks[p]} alt="Скриншот" /> : null}
                      <button
                        type="button"
                        aria-label="Убрать скриншот"
                        onClick={() => setKeepPaths(keepPaths.filter((x) => x !== p))}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <label
                className={`upload-area ${isDraggingFiles ? "dragging" : ""}`}
                onDragEnter={(e) => {
                  e.preventDefault();
                  setIsDraggingFiles(true);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFiles(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setIsDraggingFiles(false);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFiles(false);
                  const dropped = extractImageFiles(e.dataTransfer?.items, e.dataTransfer?.files);
                  if (dropped.length) {
                    setUploads((prev) => [...prev, ...dropped]);
                  }
                }}
              >
                <b>Прикрепить скриншоты</b>
                <small>
                  Перетащи файлы сюда, нажми Ctrl+V или выбери вручную. PNG, JPG, WEBP.
                </small>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  onChange={(e) => {
                    const picked = Array.from(e.target.files || []);
                    if (picked.length) setUploads((prev) => [...prev, ...picked]);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
              {uploads.length > 0 && (
                <div className="pending-files">
                  <p className="file-list">
                    Новых файлов: {uploads.length} — {uploads.map((f) => f.name).join(", ")}
                  </p>
                  <button type="button" className="copy-btn" onClick={() => setUploads([])}>
                    Очистить выбранные
                  </button>
                </div>
              )}

              {notice && (
                <div className="notice wide" role="alert">
                  {notice}
                  <button type="button" onClick={() => setNotice("")}>
                    ×
                  </button>
                </div>
              )}

              <div className="modal-actions">
                <button type="button" className="ghost" onClick={closeModal}>
                  Отмена
                </button>
                <button className="primary" disabled={busy}>
                  {busy ? "Сохраняем..." : editing ? "Сохранить изменения" : "Создать заказ"}
                </button>
              </div>
            </form>

            {editing && (
              <div className="history">
                <h3>Лента активности</h3>
                {history.length === 0 ? (
                  <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                    Записей пока нет.
                  </p>
                ) : (
                  <ul>
                    {history.map((h) => (
                      <li key={h.id}>
                        {h.action === "created"
                          ? "Заказ создан"
                          : h.old_value
                            ? `${h.field}: ${h.old_value} → ${h.new_value}`
                            : `${h.field}: ${h.new_value}`}
                        <small>
                          {h.user_email || "—"} · {new Date(h.created_at).toLocaleString("ru-RU")}
                        </small>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {lightbox && lightbox.paths[lightbox.index] && (
        <div
          className="lightbox-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setLightbox(null);
          }}
        >
          <div className="lightbox" role="dialog" aria-modal="true">
            <div className="lightbox-top">
              <span>
                Скриншот {lightbox.index + 1} / {lightbox.paths.length}
              </span>
              <div className="lightbox-nav">
                {lightbox.paths.length > 1 && (
                  <>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() =>
                        setLightbox((prev) =>
                          prev
                            ? {
                                ...prev,
                                index: (prev.index - 1 + prev.paths.length) % prev.paths.length,
                              }
                            : null
                        )
                      }
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() =>
                        setLightbox((prev) =>
                          prev ? { ...prev, index: (prev.index + 1) % prev.paths.length } : null
                        )
                      }
                    >
                      →
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="close"
                  onClick={() => setLightbox(null)}
                  aria-label="Закрыть просмотр"
                >
                  ×
                </button>
              </div>
            </div>
            <div className="lightbox-stage">
              <img
                src={imageLinks[lightbox.paths[lightbox.index]]}
                alt={`Скриншот ${lightbox.index + 1}`}
              />
            </div>
          </div>
        </div>
      )}
    </main>
  );
}