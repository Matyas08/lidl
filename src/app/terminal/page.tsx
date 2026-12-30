"use client";

/*
 * PRACOVNÍ TERMINÁL (Zebra TC56) – součást Store Manager Simulatoru.
 * Umístění v projektu: app/terminal/page.tsx  →  adresa /terminal
 *
 * Jak to drží pohromadě s hrou:
 *  - Terminál ČTE stav hry (zboží, zaměstnanci, směny, vybavení) ze stejné databáze (tabulka app_state).
 *  - Terminál ČTE i práci ostatních zaměstnanců: co v simulaci udělají (doplnění, pečení, odpisy, příjem, čipování,
 *    kontroly…), zapisuje hra jako úkony do klíče sms-terminal-sim-v1. Terminál je jen ukazuje, do skladu se znovu nepromítají.
 *  - Terminál ZAPISUJE jen do svých klíčů: seznam provedených úkonů (akce) a záznamy (úkoly, zprávy).
 *  - Hra si akce pravidelně načítá a promítne je do skladu, odpisů a pošty (viz „Terminál“ v hlavním page.tsx).
 * Díky tomu si hra a terminál navzájem nepřepisují data, i když běží na dvou zařízeních zároveň.
 *
 * Zebra TC56 / Android 7.1.2:
 *  - rozhraní je stavěné na 5" displej (360 × 640 CSS px), velká tlačítka, žádné hover efekty ani animace,
 *  - fyzická čtečka: DataWedge v režimu „Keystroke output“ (kód se „napíše“ a ukončí Enterem),
 *  - kamera (BarcodeDetector) je jen doplněk – použije se, pokud ji prohlížeč umí,
 *  - nepoužívá se nic, co starší Chrome na Androidu 7 nezná (dvh, :has, structuredClone, crypto.randomUUID…).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { createClient } from "@supabase/supabase-js";
import { STORE, keyFor, posStart, posEnd, promoEndPlan, isLongPromoDate } from "../stores";
import { RestockGame, PalletGame, TillGame, SortGame, MG_INFO, MG_CSS } from "../lide";
import type { MgKind } from "../lide";

/* ================================================================== */
/*  Databáze                                                           */
/* ================================================================== */
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const STORE_ID = process.env.NEXT_PUBLIC_STORE_ID || "prodejna-014";
const STORE_LABEL = `PRODEJNA ${(STORE_ID.match(/\d+/) || ["014"])[0]}${STORE.id === "vltava" ? " · VLTAVA" : ""}`;
const db = SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

// Klíče aktivní prodejny (po přestupu na ČB Vltava má každá prodejna svá data – viz stores.ts).
const K_RAW = {
  actions: "sms-terminal-actions-v1", // úkony z terminálu (zapisuje terminál, čte hra)
  records: "sms-terminal-records-v1", // úkoly a zprávy (jen terminál)
  applied: "sms-terminal-applied-v1", // které úkony už hra zpracovala (zapisuje hra)
  products: "sms-stock-v1",
  employees: "sms-employees-v5",
  plan: "sms-plan-v1",
  dayPlans: "sms-dayplans-v1",
  start: "sms-start-date-v1",
  equipment: "sms-equipment-v1",
  stockTasks: "sms-stock-tasks-v1",
  sim: "sms-terminal-sim-v1", // práce zaměstnanců ze simulace (zapisuje hra)
  info: "sms-terminal-info-v1", // pauzy a kdo je teď na pokladně (zapisuje hra)
  ops: "sms-ops-v1", // provoz: denní plán pečení, tašky s ovocem a zeleninou (zapisuje hra)
  labels: "sms-labels-v1", // ceny vytištěné na cenovkách (zapisuje hra, terminál posílá úkon „label“)
  sales: "sms-product-sales-v1", // prodané kusy po dnech (zapisuje hra) – historie položky
  map: "sms-store-map-v1", // mapa prodejny: denik teplot HACCP (zapisuje hra)
  layout: "sms-store-layout-v1", // rozložení prodejny (regály) – „Kde to je?“
  papers: "sms-papers-v1", // papírování (zapisuje hra) – stažení výrobků z prodeje (recall)
  sale: "sms-sale-cats-v1", // slevové kategorie a slevový regál (zapisuje hra; terminál posílá „discount“ s ref sale:<kategorie>)
};
const K = Object.fromEntries(Object.entries(K_RAW).map(([k, v]) => [k, keyFor(v)])) as typeof K_RAW;
const USER_KEY = "sms-terminal-user";
const SYNC_MS = 8000;
const MAX_ACTIONS = 600;
const MAX_PHOTOS = 12;

/* Úložiště v prohlížeči – stejné jako ve hře: co se nevejde do localStorage (~5 MB), je v IndexedDB „sms-store“
 * a v localStorage je jen seznam takových klíčů (sms-idb-keys). Změny ve velkém úložišti hlásí kanál „sms-sync“. */
const IDB_KEYS = "sms-idb-keys";
const idbKeySet = (): string[] => { try { const r = JSON.parse(localStorage.getItem(IDB_KEYS) || "[]"); return Array.isArray(r) ? r : []; } catch { return []; } };
let idbP: Promise<IDBDatabase | null> | null = null;
const idbOpen = (): Promise<IDBDatabase | null> => {
  if (!idbP) idbP = new Promise((ok) => {
    try {
      const r = indexedDB.open("sms-store", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("kv"); };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ok(null);
    } catch { ok(null); }
  });
  return idbP;
};
const idbGet = async (key: string): Promise<unknown> => {
  const db = await idbOpen();
  if (!db) return null;
  return new Promise((ok) => { try { const q = db.transaction("kv").objectStore("kv").get(key); q.onsuccess = () => ok(q.result ?? null); q.onerror = () => ok(null); } catch { ok(null); } });
};
const idbSet = async (key: string, value: unknown): Promise<boolean> => {
  const db = await idbOpen();
  if (!db) return false;
  return new Promise((ok) => { try { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").put(value, key); t.oncomplete = () => ok(true); t.onerror = () => ok(false); } catch { ok(false); } });
};
const syncChan: BroadcastChannel | null = typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("sms-sync") : null;
const readLocal = async (key: string): Promise<unknown> => {
  try {
    if (idbKeySet().indexOf(key) >= 0) return await idbGet(key);
    const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null;
  } catch { return null; }
};
const writeLocal = (key: string, value: unknown) => {
  let json = "";
  try { json = JSON.stringify(value); } catch { return; }
  try {
    localStorage.setItem(key, json);
    const ks = idbKeySet();
    if (ks.indexOf(key) >= 0) localStorage.setItem(IDB_KEYS, JSON.stringify(ks.filter((k) => k !== key)));
    return;
  } catch { /* plné → velké úložiště */ }
  try { localStorage.removeItem(key); } catch { /* nic */ }
  const ks = idbKeySet();
  if (ks.indexOf(key) < 0) { try { localStorage.setItem(IDB_KEYS, JSON.stringify(ks.concat(key))); } catch { /* nic */ } }
  void idbSet(key, value).then((ok) => { if (ok && syncChan) syncChan.postMessage({ key }); });
};
async function readRemote(keys: string[]): Promise<Record<string, unknown> | null> {
  if (!db) return null;
  try {
    const { data, error } = await db.from("app_state").select("key,value").eq("store_id", STORE_ID).in("key", keys);
    if (error) return null;
    const out: Record<string, unknown> = {};
    ((data || []) as { key: string; value: unknown }[]).forEach((r) => { out[r.key] = r.value; });
    return out;
  } catch { return null; }
}
async function writeRemote(key: string, value: unknown): Promise<boolean> {
  if (!db) return true;
  try {
    const { error } = await db.from("app_state").upsert([{ store_id: STORE_ID, key, value, updated_at: new Date().toISOString() }], { onConflict: "store_id,key" });
    return !error;
  } catch { return false; }
}

/* ================================================================== */
/*  Typy (zrcadlí hlavní hru – jen to, co terminál potřebuje)          */
/* ================================================================== */
type Product = {
  id: string; name: string; category: string; price: number;
  shelf: number; min: number; max: number; warehouse: number;
  perHour: number; shelfLife: number; expires: number;
  ordered: number; orderAt: number | null; inbound?: { qty: number; at: number; express?: boolean }[];
  discount: boolean; discountPct?: number;
  promo?: { key: string; name: string; from: number; until: number };
  osa?: { axis: string }; // na které akční ose zboží je
};
type Employee = { id: string; name: string; contract: string; status: string; position?: string; role?: string; terminatedDay?: number; guestOf?: string; external?: boolean };
type Member = { employeeId: string; position: string; from?: string; to?: string; coversCash?: boolean; fresh?: boolean };
type Shift = { id: string; name: string; start: string; end: string; members: Member[]; promoEnd?: string };
type Equip = { id: string; name: string; kind: string; broken: boolean; fault?: string; fixAt?: number; fixBy?: string };
type StockTask = { id: string; productId: string; employeeId: string; qty?: number };
type Info = { day: number; hour: number; people: Record<string, { brk?: string; till?: boolean }> };
type BakeDay = { day: number; by: string; auto: boolean; trays: Record<string, number>; done: Record<string, number>; notes: string[] };
// Palety a aptzas (zapisuje hra). Terminál posílá úkony pallet / aptzas / aptcount, hra je provede.
type TPallet = { id: string; no: number; kind: string; day: number; items: { id: string; qty: number }[]; stage: "nová" | "aptzas"; pm?: boolean; mix?: string[] }; // mix = smíšená paleta (malé palety složené do jedné)
// Výsledek kontroly aptzasu (zadání do regálu nebo přepočet) – zapisuje hra, terminál ho ukáže jako oznámení.
type TPalCheck = { id: string; day: number; at: number; by: string; what: string; total: number; ok: boolean; bad: { name: string; booked: number; counted: number }[] };
type TPal = { pallets: TPallet[]; rack: { id: string; productId: string; qty: number; booked: number; day: number; by: string }[]; jobs: { id: string; palletId: string; employeeId: string; truckId: string; startMs: number; durationMs: number }[]; diffs?: { id: string; name: string; how: string; day: number }[]; checks?: TPalCheck[] };
type Ops = { bake?: Record<string, BakeDay>; rescue?: Record<string, { bags: number; sold: number; units: number; by: string }>; pal?: TPal };

// Stažení výrobku z prodeje (recall) – vyhlašuje hra v Dokumentech, Zebra ho potvrdí úkonem „recall“.
type TRecall = { id: string; day: number; h: number; productId: string; name: string; category: string; batch: string; reason: string; dueH: number; state: string; who?: string; qty?: number; share?: number }; // share = část zásoby, kterou tvoří šarže
// Kolik kusů tvoří stahovaná šarže (stejně jako recallCut v hlavním page.tsx).
const recallQty = (p: Product, share = 1) => { const t = p.shelf + p.warehouse; return share >= 1 ? t : Math.min(t, Math.max(t ? 1 : 0, Math.round(t * share))); };

type RoleKey = "zam" | "pokl" | "sklad" | "zast" | "ved";
const ROLE_LABEL: Record<RoleKey, string> = { zam: "ZAMĚSTNANEC", pokl: "POKLADNÍ", sklad: "SKLADNÍK", zast: "ZÁSTUPCE VEDOUCÍHO", ved: "VEDOUCÍ PRODEJNY" };

// Jak byl úkon doložen: sken kódu zboží, zadaný počet / měření, fotka – nebo jen potvrzení bez důkazu.
type Proof = "scan" | "count" | "photo" | "none";
type ActType =
  | "scan" | "price" | "restock" | "missing" | "count" | "writeoff" | "expiry" | "discount"
  | "receive" | "issue" | "bake" | "check" | "inspect" | "fault" | "msg" | "task" | "clock" | "rescue" | "cash" | "handover" | "label" | "gap"
  | "order" | "send" | "pallet" | "aptzas" | "aptcount" | "recall" | "till";
type TAction = {
  id: string; at: number; day: number;
  by: string; byName: string; role: RoleKey;
  type: ActType; proof: Proof;
  productId?: string; productName?: string;
  qty?: number; qty2?: number;
  reason?: string; note?: string; ref?: string; photo?: string;
  sim?: boolean; // úkon zaměstnance ze simulace (zapsala ho hra)
};
type TTask = {
  id: string; kind: "task"; at: number;
  title: string; note?: string; assignee: string; // id zaměstnance nebo "all"
  createdBy: string; createdName: string; productId?: string; needScan: boolean;
  state: "open" | "confirmed" | "done"; doneBy?: string; doneName?: string; doneAt?: number; proof?: Proof;
};
type TMsg = { id: string; kind: "msg"; at: number; thread: string; from: string; fromName: string; text: string }; // thread = id zaměstnance nebo "all"
// Skutečný čárový kód (z obalu, naskenovaný kamerou nebo čtečkou) přiřazený ke zboží ve hře.
type TCode = { id: string; kind: "code"; at: number; code: string; productId: string; by: string; byName: string };
type TRecord = TTask | TMsg | TCode;

const ACT_LABEL: Record<ActType, string> = {
  scan: "Sken zboží", price: "Kontrola ceny", restock: "Doplnění", missing: "Chybějící zboží", count: "Inventura",
  writeoff: "Odpis", expiry: "Kontrola expirace", discount: "Sleva", receive: "Příjem zboží", issue: "Výdej zboží",
  bake: "Pečení", check: "Úklid / hygiena", inspect: "Kontrola prodejny", fault: "Závada", msg: "Zpráva", task: "Úkol", clock: "Docházka",
  rescue: "Tašky (O+Z / pečivo)", cash: "Uzávěrka pokladny", handover: "Předávka směny", label: "Cenovka", gap: "Mezera v regálu",
  order: "Do objednávky", send: "Poslat doplnit", pallet: "Rozvoz palety", aptzas: "Zadání aptzasu", aptcount: "Přepočet aptzasu", recall: "Stažení z prodeje", till: "Pokladna (minihra)",
};
const WO_REASONS = ["Prošlé", "Poškozené", "Zkažené / plíseň", "Vrácené zákazníkem", "Manko / krádež", "Chyba dodávky", "Jiné"];

/* ================================================================== */
/*  Oprávnění                                                          */
/* ================================================================== */
type ModuleKey =
  | "scan" | "price" | "restock" | "inventory" | "expiry" | "writeoff" | "receive" | "tasks" | "chat" | "fault"
  | "bakery" | "clean" | "inspect" | "shifts" | "results" | "activity" | "codes" | "labels" | "where" | "gaps" | "history" | "haccp" | "pallets" | "recall" | "games";
const ALL: RoleKey[] = ["zam", "pokl", "sklad", "zast", "ved"];
const FLOOR: RoleKey[] = ["zam", "sklad", "zast", "ved"]; // lidé na ploše (bez pokladních)
const STOCK: RoleKey[] = ["sklad", "zast", "ved"];
const LEAD: RoleKey[] = ["zast", "ved"];
const MODULES: { key: ModuleKey; label: string; icon: string; roles: RoleKey[] }[] = [
  { key: "scan", label: "Skenovat zboží", icon: "▥", roles: ALL },
  { key: "recall", label: "Stažení z prodeje", icon: "⚠", roles: FLOOR },
  { key: "where", label: "Kde to je?", icon: "⌖", roles: ALL },
  { key: "history", label: "Historie položky", icon: "↺", roles: ALL },
  { key: "price", label: "Kontrola cen", icon: "Kč", roles: ALL },
  { key: "labels", label: "Cenovky", icon: "🏷", roles: FLOOR },
  { key: "restock", label: "Doplňování", icon: "▤", roles: FLOOR },
  { key: "gaps", label: "Mezery v regálu", icon: "▦", roles: FLOOR },
  { key: "pallets", label: "Palety a aptzas", icon: "▣", roles: FLOOR },
  { key: "inventory", label: "Inventura", icon: "≡", roles: STOCK },
  { key: "expiry", label: "Trvanlivost", icon: "◷", roles: FLOOR },
  { key: "haccp", label: "Teploty HACCP", icon: "🌡", roles: FLOOR },
  { key: "writeoff", label: "Odpisy", icon: "✕", roles: STOCK },
  { key: "receive", label: "Příjem zboží", icon: "⇩", roles: STOCK },
  { key: "tasks", label: "Moje úkoly", icon: "✓", roles: ALL },
  { key: "chat", label: "Komunikace", icon: "✉", roles: ALL },
  { key: "fault", label: "Nahlásit závadu", icon: "⚠", roles: ALL },
  { key: "bakery", label: "Pekárna", icon: "◐", roles: FLOOR },
  { key: "clean", label: "Úklid a hygiena", icon: "✧", roles: ALL },
  { key: "inspect", label: "Kontrola prodejny", icon: "◉", roles: ALL },
  { key: "shifts", label: "Docházka a směny", icon: "◴", roles: ALL },
  { key: "results", label: "Výsledky", icon: "▲", roles: ALL },
  { key: "activity", label: "Činnosti týmu", icon: "☰", roles: LEAD },
  { key: "codes", label: "Čárové kódy", icon: "║", roles: ALL },
  { key: "games", label: "Minihry", icon: "🎮", roles: ALL },
];
const can = (role: RoleKey, m: ModuleKey) => !!MODULES.find((x) => x.key === m)?.roles.includes(role);
const isLead = (role: RoleKey) => LEAD.includes(role);
// Slevy smí dávat jen vedení; odpisy sklad a vedení.
const canDiscount = (role: RoleKey) => isLead(role);
const canWriteOff = (role: RoleKey) => STOCK.includes(role);

const MANAGER_ID = "mgr-tibitanzl";
const roleOf = (e: Employee): RoleKey => {
  if (e.id.startsWith("mgr-")) return "ved";
  if (e.role) return "zast"; // vedoucí směny, zástupci
  if (e.position === "Hlavní pokladní") return "pokl";
  if (e.position === "Skladník" || e.position === "Krabicování / doplňování") return "sklad";
  return "zam";
};

/* ================================================================== */
/*  Pomocné funkce                                                     */
/* ================================================================== */
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const pad = (n: number) => String(n).padStart(2, "0");
const hm = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const kc = (n: number) => `${(Math.round(n * 100) / 100).toLocaleString("cs-CZ", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}\u00a0Kč`; // pevná mezera, ať se cena neláme
const arr = <T,>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);
const clampInt = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number.isFinite(n) ? n : 0)));
const devOffset = () => { try { return Number(localStorage.getItem("sms-dev-offset") || 0) || 0; } catch { return 0; } };
const nowMs = () => Date.now() + devOffset();

// Herní den = počet dní od začátku hry (stejně jako v hlavní aplikaci).
const dayFromStart = (start: string | null, ms: number) => {
  if (!start) return 1;
  const [y, m, d] = start.split("-").map(Number);
  const n = new Date(ms);
  return Math.max(1, Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() - new Date(y, m - 1, d).getTime()) / 86400000) + 1);
};
// Plán dne i s delší odpolední v akční den (stejně jako v hlavní aplikaci).
const dayShifts = (list: Shift[], start: string | null, day: number): Shift[] => {
  if (!start) return list;
  const [y, m, d] = start.split("-").map(Number);
  return promoEndPlan(list, isLongPromoDate(new Date(y, m - 1, d + day - 1)));
};
const dateOfDay = (start: string | null, day: number) => {
  if (!start) return `Den ${day}`;
  const [y, m, d] = start.split("-").map(Number);
  const dt = new Date(y, m - 1, d + day - 1);
  return `${["ne", "po", "út", "st", "čt", "pá", "so"][dt.getDay()]} ${dt.getDate()}. ${dt.getMonth() + 1}.`;
};

// Čárový kód zboží: hra kódy nemá, terminál si je odvodí z ID položky (vždy stejný, prefix 859 = ČR).
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const eanOf = (id: string) => {
  const body = `859${String(hash(id) % 1000000000).padStart(9, "0")}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body[i]) * (i % 2 ? 3 : 1);
  return body + String((10 - (sum % 10)) % 10);
};
const findByCode = (products: Product[], raw: string, codes: Record<string, string> = {}): Product | undefined => {
  const code = raw.trim();
  if (!code) return undefined;
  const qr = code.replace(/^SMS:/i, "");
  const own = codes[code];
  return (own ? products.find((p) => p.id === own) : undefined) || products.find((p) => eanOf(p.id) === code || p.id === qr || p.name.toLowerCase() === code.toLowerCase());
};
// Pípnutí a zavibrování po skenu (jako skutečná Zebra). Když prohlížeč neumí, nic se neděje.
let audioCtx: AudioContext | null = null;
const beep = (ok: boolean) => {
  try { if (navigator.vibrate) navigator.vibrate(ok ? 50 : [90, 60, 90]); } catch { /* nic */ }
  try {
    const W = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Ctor = W.AudioContext || W.webkitAudioContext;
    if (!Ctor) return;
    audioCtx = audioCtx || new Ctor();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = ok ? 2400 : 380;
    g.gain.value = 0.08;
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + (ok ? 0.09 : 0.3));
  } catch { /* nic */ }
};

const discPct = (p: Product) => (p.discount ? Math.max(0, Math.min(90, p.discountPct ?? 30)) : 0);
const priceNow = (p: Product) => p.price * (1 - discPct(p) / 100);
// Peče se z mražených polotovarů; rohlíky vozí hotové pekař a tašky s pečivem ze včera se nepečou (stejně jako ve hře).
const isBake = (p: Product) => p.category === "Pečivo" && p.id !== "roh" && p.id !== "rcz" && p.id !== "rescue-pec";
const BAKE_LAST = 19 * 60; // poslední pečení v 19:00:00
const bakeClosed = () => { const d = new Date(nowMs()); return d.getHours() * 60 + d.getMinutes() + (d.getSeconds() > 0 ? 1 : 0) > BAKE_LAST; };
const daysLeft = (p: Product, day: number) => p.expires - day;

/* Stejná pravidla jako ve hře: sleva nikdy pod nákupní cenu, maso den před koncem −20 %, v den spotřeby nejvíc bez ztráty,
 * jinak jen tolik, aby se přebytek stihl prodat. Pečivo s náplní se 2 h před zavíračkou (−2) už nepeče. */
const PURCHASE_RATIO = 0.75; // nákupní cena = 75 % prodejní (jako ve hře)
const OPEN_FROM = 7, OPEN_TO = 21;
const MINUS2 = (OPEN_TO - 2) * 60;
const PEC_NO_BAG = /tvaroh|šunk|sýr|pizza|salám|krém|pudink|smetan|vaj|mas[oa]\b|párk|klobás|nugát|šlehač/i;
const isFilled = (p: Product) => PEC_NO_BAG.test(p.name);
const safeMaxPct = (p: Product) => {
  const floor = p.price * PURCHASE_RATIO + (p.price < 10 ? 0 : 1);
  const pct = Math.floor((1 - floor / p.price) * 100);
  return pct >= 5 ? pct : 0;
};
// Prodej za hodinu: průměr z posledních 7 uzavřených dní (14 otevíracích hodin), jinak odhad z běžného prodeje.
const ratePerHour = (p: Product, sales: Record<string, Record<string, number>>, day: number) => {
  const ds = Array.from({ length: 7 }, (_, i) => day - 7 + i).filter((d) => sales[String(d)]);
  return ds.length ? ds.reduce((n, d) => n + (sales[String(d)][p.id] ?? 0), 0) / ds.length / (OPEN_TO - OPEN_FROM) : p.perHour * 0.6;
};
const smartDisc = (p: Product, sales: Record<string, Record<string, number>>, day: number, hour: number) => {
  const max = safeMaxPct(p);
  const hours = Math.max(0, OPEN_TO - Math.max(hour, OPEN_FROM)) + Math.max(0, p.expires - day) * (OPEN_TO - OPEN_FROM);
  const expect = Math.round(ratePerHour(p, sales, day) * hours);
  const surplus = Math.max(0, Math.round(p.shelf - expect));
  if (p.category === "MASO") return { pct: max ? (p.expires > day ? Math.min(max, 20) : max) : 0, expect, surplus, max };
  if (!max || surplus < 1) return { pct: 0, expect, surplus, max };
  const boost = expect > 0.1 ? p.shelf / expect : 4;
  const raw = 100 * Math.pow(Math.max(0, boost - 1) / 2.4, 1 / 0.8);
  return { pct: Math.min(max, Math.max(10, Math.ceil(raw / 5) * 5)), expect, surplus, max };
};

/*
 * Jediné místo, kde se úkon z terminálu promítá do stavu položky.
 * STEJNÁ funkce je v hlavním page.tsx (applyTerminalStock) – při změně uprav obě.
 */
function applyStock(p: Product, a: TAction, day: number): Product {
  const q = Math.max(0, Math.round(a.qty ?? 0));
  switch (a.type) {
    case "restock":
    case "bake": {
      const n = Math.min(q, p.warehouse, Math.max(0, p.max - p.shelf));
      if (n <= 0) return p;
      const empty = p.shelf === 0;
      return { ...p, shelf: p.shelf + n, warehouse: p.warehouse - n, expires: empty ? day + p.shelfLife : p.expires, discount: empty ? false : p.discount, discountPct: empty ? undefined : p.discountPct };
    }
    case "writeoff": {
      const n = Math.min(q, p.shelf + p.warehouse);
      const fromShelf = Math.min(n, p.shelf);
      const left = p.shelf - fromShelf;
      const reset = a.reason === "Prošlé" || left === 0;
      return { ...p, shelf: left, warehouse: p.warehouse - (n - fromShelf), discount: reset ? false : p.discount, discountPct: reset ? undefined : p.discountPct };
    }
    case "count":
      return { ...p, shelf: q, warehouse: Math.max(0, Math.round(a.qty2 ?? 0)) };
    case "discount":
      return q <= 0 ? { ...p, discount: false, discountPct: undefined } : { ...p, discount: true, discountPct: Math.min(90, q) };
    case "receive":
      return { ...p, warehouse: Math.max(0, p.warehouse - Math.max(0, Math.round(a.qty2 ?? 0))) };
    case "issue":
      return { ...p, warehouse: Math.max(0, p.warehouse - q) };
    case "rescue": {
      const left = Math.max(0, p.shelf - Math.min(q, p.shelf));
      return { ...p, shelf: left, ...(left === 0 ? { discount: false, discountPct: undefined } : {}) };
    }
    default:
      return p;
  }
}
const STOCK_TYPES: ActType[] = ["restock", "bake", "writeoff", "count", "discount", "receive", "issue", "rescue"];

/* ================================================================== */
/*  Synchronizace s databází                                           */
/* ================================================================== */
type HaccpRec = { unit: string; slot: string; value: number; by: string; time: string };
type Snap = { products: Product[]; employees: Employee[]; plan: Shift[]; dayPlans: Record<string, Shift[]>; start: string | null; equipment: Equip[]; stockTasks: StockTask[]; applied: string[]; sim: TAction[]; info: Info | null; ops: Ops; labels: Record<string, number>; sales: Record<string, Record<string, number>>; haccp: Record<string, HaccpRec[]>; layout: unknown; recalls: TRecall[]; sale: TSale };
type TSale = { cats: { id: string; name: string; pct: number; color: string; active: boolean }[]; items: { productId: string; catId: string; state: string }[] };
const SALE_BG: Record<string, [string, string]> = { "žlutá": ["#fde047", "#713f12"], "oranžová": ["#fdba74", "#7c2d12"], "červená": ["#fca5a5", "#7f1d1d"], "zelená": ["#86efac", "#14532d"], "modrá": ["#93c5fd", "#1e3a8a"], "růžová": ["#f9a8d4", "#831843"] };
const EMPTY: Snap = { products: [], employees: [], plan: [], dayPlans: {}, start: null, equipment: [], stockTasks: [], applied: [], sim: [], info: null, ops: {}, labels: {}, sales: {}, haccp: {}, layout: null, recalls: [], sale: { cats: [], items: [] } };
const obj = <T,>(x: unknown, fallback: T): T => (x && typeof x === "object" && !Array.isArray(x) ? (x as T) : fallback);

const mergeActions = (a: TAction[], b: TAction[]): TAction[] => {
  const map = new Map<string, TAction>();
  [...a, ...b].forEach((x) => { if (x && typeof x.id === "string" && !map.has(x.id)) map.set(x.id, x); });
  const list = Array.from(map.values()).sort((x, y) => x.at - y.at).slice(-MAX_ACTIONS);
  // Fotky zabírají místo – nechává se jen posledních pár.
  let photos = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    if (!list[i].photo) continue;
    photos++;
    if (photos > MAX_PHOTOS) list[i] = { ...list[i], photo: undefined };
  }
  return list;
};
const mergeRecords = (a: TRecord[], b: TRecord[]): TRecord[] => {
  const map = new Map<string, TRecord>();
  [...a, ...b].forEach((x) => { if (!x || typeof x.id !== "string") return; const cur = map.get(x.id); if (!cur || x.at > cur.at) map.set(x.id, x); });
  return Array.from(map.values()).sort((x, y) => x.at - y.at).slice(-800);
};
const sig = (list: { id: string; at: number }[]) => list.map((x) => `${x.id}:${x.at}`).join("|");

type SyncState = "načítám" | "uloženo" | "ukládám" | "offline" | "jen toto zařízení";

function useSync() {
  const [snap, setSnap] = useState<Snap>(EMPTY);
  const [actions, setActions] = useState<TAction[]>([]);
  const [records, setRecords] = useState<TRecord[]>([]);
  const [state, setState] = useState<SyncState>("načítám");
  const [loaded, setLoaded] = useState(false);
  const actionsRef = useRef<TAction[]>([]);
  const recordsRef = useRef<TRecord[]>([]);
  const busy = useRef(false);

  const sync = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const remote = await readRemote(Object.values(K));
      // Bez databáze se čte z prohlížeče (i z velkého úložiště) – načte se všechno najednou.
      const local: Record<string, unknown> = {};
      if (!remote) for (const key of Object.values(K)) local[key] = await readLocal(key);
      const get = (key: string) => (remote ? remote[key] : local[key]);
      setSnap({
        products: arr<Product>(get(K.products)), employees: arr<Employee>(get(K.employees)), plan: arr<Shift>(get(K.plan)),
        dayPlans: (get(K.dayPlans) && typeof get(K.dayPlans) === "object" ? get(K.dayPlans) : {}) as Record<string, Shift[]>,
        start: typeof get(K.start) === "string" ? (get(K.start) as string) : null,
        equipment: arr<Equip>(get(K.equipment)), stockTasks: arr<StockTask>(get(K.stockTasks)), applied: arr<string>(get(K.applied)),
        sim: arr<TAction>(get(K.sim)).filter((a) => a && typeof a.id === "string" && typeof a.at === "number").map((a) => ({ ...a, sim: true })),
        info: obj<Info | null>(get(K.info), null), ops: obj<Ops>(get(K.ops), {}),
        labels: obj<Record<string, number>>(get(K.labels), {}),
        sales: obj<Record<string, Record<string, number>>>(get(K.sales), {}),
        haccp: obj<Record<string, HaccpRec[]>>(obj<{ haccp?: unknown }>(get(K.map), {}).haccp, {}),
        layout: get(K.layout) ?? null,
        recalls: arr<TRecall>(obj<{ recalls?: unknown }>(get(K.papers), {}).recalls),
        sale: { cats: arr<TSale["cats"][number]>(obj<{ cats?: unknown }>(get(K.sale), {}).cats), items: arr<TSale["items"][number]>(obj<{ items?: unknown }>(get(K.sale), {}).items) },
      });
      // Úkony a záznamy: sloučit, co má toto zařízení, s tím, co je v databázi (jiný terminál mohl přidat své).
      const remoteA = arr<TAction>(get(K.actions));
      const mergedA = mergeActions(actionsRef.current.length ? actionsRef.current : arr<TAction>(remote ? await readLocal(K.actions) : local[K.actions]), remoteA);
      const remoteR = arr<TRecord>(get(K.records));
      const mergedR = mergeRecords(recordsRef.current.length ? recordsRef.current : arr<TRecord>(remote ? await readLocal(K.records) : local[K.records]), remoteR);
      actionsRef.current = mergedA; recordsRef.current = mergedR;
      setActions(mergedA); setRecords(mergedR);
      writeLocal(K.actions, mergedA); writeLocal(K.records, mergedR);
      let ok = true;
      if (db && remote) {
        if (sig(mergedA) !== sig(remoteA)) { setState("ukládám"); ok = (await writeRemote(K.actions, mergedA)) && ok; }
        if (sig(mergedR) !== sig(remoteR)) { setState("ukládám"); ok = (await writeRemote(K.records, mergedR)) && ok; }
      }
      setState(!db ? "jen toto zařízení" : remote && ok ? "uloženo" : "offline");
      setLoaded(true);
    } finally { busy.current = false; }
  };
  const syncRef = useRef(sync);
  syncRef.current = sync;

  useEffect(() => {
    void syncRef.current();
    const id = window.setInterval(() => { void syncRef.current(); }, SYNC_MS);
    const onStorage = () => { void syncRef.current(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener("online", onStorage);
    if (syncChan) syncChan.addEventListener("message", onStorage);
    return () => { window.clearInterval(id); window.removeEventListener("storage", onStorage); window.removeEventListener("online", onStorage); if (syncChan) syncChan.removeEventListener("message", onStorage); };
  }, []);

  // Nový úkon: hned do paměti a prohlížeče, do databáze při nejbližší synchronizaci (za chvilku).
  const post = (a: TAction) => {
    const next = mergeActions(actionsRef.current, [a]);
    actionsRef.current = next; setActions(next); writeLocal(K.actions, next);
    setState(db ? "ukládám" : "jen toto zařízení");
    window.setTimeout(() => { void syncRef.current(); }, 150);
  };
  const save = (r: TRecord) => {
    const next = mergeRecords(recordsRef.current, [r]);
    recordsRef.current = next; setRecords(next); writeLocal(K.records, next);
    setState(db ? "ukládám" : "jen toto zařízení");
    window.setTimeout(() => { void syncRef.current(); }, 150);
  };
  return { snap, actions, records, state, loaded, post, save };
}

/* ================================================================== */
/*  Čtečka: fyzická (DataWedge → klávesy + Enter) i kamera             */
/* ================================================================== */
type Via = "scan" | "manual";

// Když není aktivní žádné textové pole, rychlá série znaků ukončená Enterem = sken z fyzické čtečky.
function useHardwareScan(onScan: (code: string) => void) {
  const cb = useRef(onScan);
  cb.current = onScan;
  useEffect(() => {
    let buf = "";
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return; // pole si sken řeší samo
      const now = Date.now();
      if (e.key === "Enter") {
        if (buf.length >= 4) { e.preventDefault(); cb.current(buf); }
        buf = "";
        return;
      }
      if (e.key.length !== 1) return;
      if (now - last > 150) buf = "";
      buf += e.key;
      last = now;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

type DetectorLike = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
// Kamera: v Chrome na Androidu čte kódy vestavěný BarcodeDetector. Jinde (iPhone, počítač, Firefox…) se
// za běhu načte čtečka ZXing z CDN. Kamera vyžaduje HTTPS (na Vercelu je) a povolení v prohlížeči.
const hasDetector = () => typeof window !== "undefined" && "BarcodeDetector" in window;
const cameraSupported = () => typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
const ZXING_URL = "https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js";
type ZxReader = {
  decodeFromConstraints: (c: MediaStreamConstraints, v: HTMLVideoElement, cb: (res: { getText: () => string } | null) => void) => Promise<void>;
  reset: () => void;
};
type ZxLib = { BrowserMultiFormatReader: new () => ZxReader };
let zxingLoad: Promise<ZxLib> | null = null;
const loadZxing = (): Promise<ZxLib> => {
  const w = window as unknown as { ZXing?: ZxLib };
  if (w.ZXing) return Promise.resolve(w.ZXing);
  if (!zxingLoad) {
    zxingLoad = new Promise<ZxLib>((ok, bad) => {
      const el = document.createElement("script");
      el.src = ZXING_URL;
      el.async = true;
      el.onload = () => (w.ZXing ? ok(w.ZXing) : bad(new Error("ZXing")));
      el.onerror = () => { zxingLoad = null; bad(new Error("ZXing")); };
      document.head.appendChild(el);
    });
  }
  return zxingLoad;
};

function CameraScan({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let alive = true;
    let reader: ZxReader | null = null;
    const hit = (code: string) => { if (!alive) return; alive = false; onCode(code); };
    const fail = (e: unknown) => {
      const name = (e as { name?: string } | null)?.name || "";
      setErr(name === "NotAllowedError" ? "Prohlížeč nemá povolenou kameru. Povol ji u adresy stránky (ikona zámku) a zkus to znovu."
        : name === "NotFoundError" ? "Zařízení nemá kameru. Použij čtečku nebo napiš kód."
        : location.protocol !== "https:" && location.hostname !== "localhost" ? "Kamera funguje jen přes HTTPS."
        : "Kameru se nepodařilo spustit. Zkus to znovu, nebo napiš kód ručně.");
      setBusy(false);
    };
    (async () => {
      try {
        if (!video.current) return;
        if (hasDetector()) {
          const Ctor = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => DetectorLike }).BarcodeDetector;
          const det = new Ctor({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "qr_code"] });
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
          if (!alive || !video.current) return;
          video.current.srcObject = stream;
          await video.current.play();
          setBusy(false);
          timer = window.setInterval(async () => {
            if (!video.current || !alive) return;
            try { const found = await det.detect(video.current); if (found.length) hit(found[0].rawValue); } catch { /* další pokus */ }
          }, 300);
        } else {
          const ZX = await loadZxing();
          if (!alive || !video.current) return;
          reader = new ZX.BrowserMultiFormatReader();
          await reader.decodeFromConstraints({ video: { facingMode: "environment" } }, video.current, (res) => { if (res) hit(res.getText()); });
          setBusy(false);
        }
      } catch (e) {
        if ((e as { message?: string } | null)?.message === "ZXing") { setErr("Čtečku pro kameru se nepodařilo načíst (chybí internet?). Použij čtečku nebo napiš kód."); setBusy(false); return; }
        fail(e);
      }
    })();
    return () => {
      alive = false; window.clearInterval(timer);
      try { reader?.reset(); } catch { /* nic */ }
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "#000", zIndex: 50, display: "flex", flexDirection: "column" }}>
      <div style={{ position: "relative", flex: 1, overflow: "hidden" }}>
        <video ref={video} playsInline muted autoPlay style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        {!err && <div style={{ position: "absolute", left: "10%", right: "10%", top: "40%", height: "20%", border: "3px solid #22c55e", borderRadius: 12, boxShadow: "0 0 0 2000px rgba(0,0,0,.35)" }} />}
        {busy && !err && <div style={{ position: "absolute", top: 16, left: 0, right: 0, textAlign: "center", color: "#fff", fontSize: 16, fontWeight: 700 }}>Spouštím kameru…</div>}
        {!busy && !err && <div style={{ position: "absolute", bottom: 16, left: 0, right: 0, textAlign: "center", color: "#fff", fontSize: 15, fontWeight: 700 }}>Namiř kód do zeleného rámečku</div>}
      </div>
      {err && <div style={{ color: "#fff", padding: 16, fontSize: 16 }}>{err}</div>}
      <button onClick={onClose} style={{ ...S.btn, margin: 12, background: "#fff", color: "#111" }}>Zavřít kameru</button>
    </div>
  );
}

/* ================================================================== */
/*  Vzhled – 5" displej, velká tlačítka                                 */
/* ================================================================== */
const C = { bg: "#f2f4f6", ink: "#17202b", sub: "#566373", line: "#dfe4ea", blue: "#0050aa", green: "#1c7a46", red: "#c8102e", amber: "#8a5a00", card: "#ffffff", side: "#1d232b", yel: "#ffd800" };
const S: Record<string, CSSProperties> = {
  body: { padding: 10, display: "flex", flexDirection: "column", gap: 10 },
  card: { background: C.card, border: `1px solid ${C.line}`, borderRadius: 10, padding: 12 },
  btn: { minHeight: 52, borderRadius: 8, border: "none", background: C.blue, color: "#fff", fontSize: 17, fontWeight: 600, padding: "0 14px", cursor: "pointer", fontFamily: "inherit" },
  btn2: { minHeight: 52, borderRadius: 8, border: "1px solid #c9d1da", background: "#fff", color: C.ink, fontSize: 16, fontWeight: 600, padding: "0 14px", cursor: "pointer", fontFamily: "inherit" },
  input: { minHeight: 50, borderRadius: 8, border: "1px solid #c9d1da", background: "#fff", fontSize: 18, padding: "0 12px", width: "100%", boxSizing: "border-box", fontFamily: "inherit", color: C.ink },
  label: { fontSize: 13, fontWeight: 600, color: C.sub, marginBottom: 4, display: "block" },
  h2: { fontSize: 17, fontWeight: 700, margin: 0 },
  small: { fontSize: 13, color: C.sub },
};
const PROOF_INFO: Record<Proof, { text: string; bg: string; fg: string }> = {
  scan: { text: "PROVEDENO · sken", bg: "#e6f4ec", fg: "#14603a" },
  count: { text: "PROVEDENO · počet", bg: "#e6f4ec", fg: "#14603a" },
  photo: { text: "PROVEDENO · foto", bg: "#e6f4ec", fg: "#14603a" },
  none: { text: "JEN POTVRZENO", bg: "#fff6d6", fg: "#6b4600" },
};

function Pill({ text, bg, fg }: { text: string; bg: string; fg: string }) {
  return <span style={{ display: "inline-block", fontSize: 11, fontWeight: 800, letterSpacing: ".3px", padding: "3px 7px", borderRadius: 6, background: bg, color: fg, whiteSpace: "nowrap" }}>{text}</span>;
}
function ProofPill({ proof }: { proof: Proof }) { const i = PROOF_INFO[proof]; return <Pill text={i.text} bg={i.bg} fg={i.fg} />; }
function Btn({ children, onClick, kind = "primary", disabled, color, style }: { children: ReactNode; onClick: () => void; kind?: "primary" | "ghost"; disabled?: boolean; color?: string; style?: CSSProperties }) {
  const base = kind === "primary" ? S.btn : S.btn2;
  return <button onClick={onClick} disabled={disabled} style={{ ...base, ...(color && kind === "primary" ? { background: color } : {}), ...(color && kind === "ghost" ? { color, borderColor: color } : {}), opacity: disabled ? 0.45 : 1, ...style }}>{children}</button>;
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label style={{ display: "block" }}><span style={S.label}>{label}</span>{children}</label>;
}
function TextIn({ value, onChange, placeholder, numeric }: { value: string; onChange: (v: string) => void; placeholder?: string; numeric?: boolean }) {
  return <input style={S.input} value={value} placeholder={placeholder} inputMode={numeric ? "numeric" : undefined} onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)} />;
}
function AreaIn({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return <textarea style={{ ...S.input, minHeight: 84, padding: 12, resize: "none" }} value={value} placeholder={placeholder} onChange={(e: ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)} />;
}
function Pick({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <select style={S.input} value={value} onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
// Počet kusů: velké − / + a přímé zadání čísla.
function Qty({ value, onChange, max = 9999, label }: { value: number; onChange: (n: number) => void; max?: number; label?: string }) {
  const set = (n: number) => onChange(clampInt(n, 0, max));
  return (
    <div>
      {label && <span style={S.label}>{label}</span>}
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={() => set(value - 1)} style={{ ...S.btn2, width: 60, fontSize: 26 }}>−</button>
        <input style={{ ...S.input, textAlign: "center", fontSize: 24, fontWeight: 800 }} inputMode="numeric" value={String(value)}
          onChange={(e: ChangeEvent<HTMLInputElement>) => set(Number(e.target.value.replace(/[^\d]/g, "")) || 0)} />
        <button onClick={() => set(value + 1)} style={{ ...S.btn2, width: 60, fontSize: 26 }}>+</button>
      </div>
    </div>
  );
}
function Empty({ text }: { text: string }) { return <div style={{ ...S.card, textAlign: "center", color: C.sub, fontSize: 15 }}>{text}</div>; }

// Fotka nedostatku: zmenší se na 320 px, ať se vejde do databáze.
function PhotoIn({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const w = 320, h = Math.round((img.height / img.width) * w) || 240;
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        const ctx = cv.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        onChange(cv.toDataURL("image/jpeg", 0.5));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };
  return (
    <div>
      <span style={S.label}>Fotka (nepovinná – ale dokládá, že kontrola proběhla)</span>
      {value ? (
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt="Fotka nedostatku" style={{ width: 110, borderRadius: 8, border: `1px solid ${C.line}` }} />
          <Btn kind="ghost" onClick={() => onChange("")}>Smazat fotku</Btn>
        </div>
      ) : (
        <label style={{ ...S.btn2, display: "flex", alignItems: "center", justifyContent: "center" }}>
          📷 Vyfotit
          <input type="file" accept="image/*" capture="environment" onChange={pick} style={{ display: "none" }} />
        </label>
      )}
    </div>
  );
}

/* ---------- EAN-13 jako obrázek (pro tisk / skenování z obrazovky) ---------- */
const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const EAN_G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const EAN_R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
function Ean({ code, height = 54 }: { code: string; height?: number }) {
  const d = code.split("").map(Number);
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (EAN_PARITY[d[0]][i - 1] === "L" ? EAN_L : EAN_G)[d[i]];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += EAN_R[d[i]];
  bits += "101";
  return (
    <svg viewBox={`0 0 ${bits.length + 14} ${height + 14}`} style={{ width: "100%", maxWidth: 230, background: "#fff", display: "block" }} role="img" aria-label={`Čárový kód ${code}`}>
      {bits.split("").map((b, i) => (b === "1" ? <rect key={i} x={i + 7} y={2} width={1} height={height} fill="#000" /> : null))}
      <text x={(bits.length + 14) / 2} y={height + 12} textAnchor="middle" fontSize="9" fontFamily="monospace">{code}</text>
    </svg>
  );
}

/* ================================================================== */
/*  Sdílené části: hledání zboží, karta zboží, ověření skenem          */
/* ================================================================== */
type Ctx = {
  user: Employee; role: RoleKey; day: number; start: string | null;
  products: Product[]; snap: Snap; actions: TAction[]; records: TRecord[];
  act: (type: ActType, proof: Proof, extra?: Partial<TAction>) => void;
  save: (r: TRecord) => void;
  toast: (text: string, tone?: "ok" | "bad") => void;
  scanned: { code: string; n: number } | null; // poslední kód z fyzické čtečky
  go: (m: ModuleKey | "home") => void;
  codes: Record<string, string>; // vlastní (skutečné) čárové kódy → id zboží
  focus: string | null; // zboží naposledy otevřené ve Skenovat zboží (pro tlačítka „Kde to je?“ apod.)
  setFocus: (id: string | null) => void;
};

// Vyhledání zboží: fyzická čtečka, kamera, ruční kód, nebo výběr ze seznamu podle názvu.
function ProductFinder({ ctx, onPick, filter }: { ctx: Ctx; onPick: (p: Product, via: Via) => void; filter?: (p: Product) => boolean }) {
  const [text, setText] = useState("");
  const [cam, setCam] = useState(false);
  const [unknown, setUnknown] = useState(""); // naskenovaný kód, který nikdo nezná – jde přiřadit ke zboží
  const [assignQ, setAssignQ] = useState("");
  const keys = useRef<{ first: number; n: number }>({ first: 0, n: 0 });
  const seen = useRef(0);
  const list = filter ? ctx.products.filter(filter) : ctx.products;

  const resolve = (code: string, via: Via) => {
    const p = findByCode(list, code, ctx.codes);
    if (p) { beep(true); setUnknown(""); onPick(p, via); setText(""); return; }
    beep(false);
    const other = findByCode(ctx.products, code, ctx.codes);
    if (other) { ctx.toast(`${other.name} sem nepatří`, "bad"); return; }
    // Číselný kód (EAN z opravdového obalu) jde přiřadit ke zboží ve hře.
    if (/^\d{6,14}$/.test(code.trim())) { setUnknown(code.trim()); setAssignQ(""); setText(""); } else ctx.toast(`Kód ${code} neznám`, "bad");
  };
  const assign = (p: Product) => {
    ctx.save({ id: `code-${unknown}`, kind: "code", at: nowMs(), code: unknown, productId: p.id, by: ctx.user.id, byName: ctx.user.name });
    ctx.toast(`Kód přiřazen: ${p.name}`, "ok");
    const ok = !filter || filter(p);
    setUnknown("");
    if (ok) onPick(p, "scan");
  };
  const aq = assignQ.trim().toLowerCase();
  const aHits = aq.length >= 2 ? ctx.products.filter((p) => p.name.toLowerCase().includes(aq)).slice(0, 8) : [];
  // Sken z fyzické čtečky, když není aktivní žádné pole.
  useEffect(() => {
    if (ctx.scanned && ctx.scanned.n !== seen.current) { seen.current = ctx.scanned.n; resolve(ctx.scanned.code, "scan"); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.scanned]);
  useEffect(() => { seen.current = ctx.scanned ? ctx.scanned.n : 0; /* starý sken z jiné obrazovky se nepočítá */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Čtečka píše do pole mnohem rychleji než člověk – podle toho se pozná sken od ručního zadání.
  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    const now = Date.now();
    if (e.key === "Enter") {
      const k = keys.current;
      const fast = k.n >= 6 && (now - k.first) / k.n < 45;
      keys.current = { first: 0, n: 0 };
      if (text.trim()) resolve(text, fast ? "scan" : "manual");
      return;
    }
    if (e.key.length === 1) keys.current = keys.current.n === 0 ? { first: now, n: 1 } : { first: keys.current.first, n: keys.current.n + 1 };
  };
  const q = text.trim().toLowerCase();
  const hits = q.length >= 2 && !/^\d+$/.test(q) ? list.filter((p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q)).slice(0, 12) : [];

  return (
    <div style={S.card}>
      <span style={S.label}>Naskenuj čtečkou, nebo napiš kód / název</span>
      <div style={{ display: "flex", gap: 8 }}>
        <input style={S.input} value={text} placeholder="EAN nebo název zboží" onKeyDown={onKey} onChange={(e: ChangeEvent<HTMLInputElement>) => setText(e.target.value)} />
        <button onClick={() => { if (cameraSupported()) setCam(true); else ctx.toast("Tenhle prohlížeč nepustí stránku ke kameře. Použij čtečku nebo napiš kód.", "bad"); }} style={{ ...S.btn2, width: 60, fontSize: 22 }} aria-label="Skenovat kamerou">📷</button>
      </div>
      {unknown && (
        <div style={{ marginTop: 10, border: `2px solid ${C.amber}`, borderRadius: 10, padding: 10, background: "#fffcf0" }}>
          <div style={{ fontWeight: 800 }}>Neznámý kód {unknown}</div>
          <div style={{ ...S.small, marginBottom: 8 }}>Je to kód z opravdového obalu? Přiřaď ho ke zboží ve hře – příště ho Zebra pozná.</div>
          <TextIn value={assignQ} onChange={setAssignQ} placeholder="Napiš název zboží…" />
          {aHits.map((p) => (
            <button key={p.id} onClick={() => assign(p)} style={{ ...S.btn2, width: "100%", marginTop: 6, textAlign: "left", minHeight: 46, fontWeight: 600 }}>
              {p.name} <span style={{ color: C.sub, fontWeight: 400 }}>· {p.category}</span>
            </button>
          ))}
          <button onClick={() => setUnknown("")} style={{ background: "none", border: "none", color: C.blue, fontSize: 15, fontWeight: 700, padding: "8px 0 0", fontFamily: "inherit" }}>Zrušit</button>
        </div>
      )}
      {hits.length > 0 && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
          {hits.map((p) => (
            <button key={p.id} onClick={() => { onPick(p, "manual"); setText(""); }} style={{ ...S.btn2, textAlign: "left", minHeight: 48, fontWeight: 600 }}>
              {p.name} <span style={{ color: C.sub, fontWeight: 400 }}>· {p.category}</span>
            </button>
          ))}
        </div>
      )}
      {q.length >= 2 && !/^\d+$/.test(q) && hits.length === 0 && <div style={{ ...S.small, marginTop: 8 }}>Nic nenalezeno.</div>}
      {cam && <CameraScan onClose={() => setCam(false)} onCode={(code) => { setCam(false); resolve(code, "scan"); }} />}
    </div>
  );
}

function ProductCard({ p, day, showCode }: { p: Product; day: number; showCode?: boolean }) {
  const pct = discPct(p);
  const left = daysLeft(p, day);
  const fresh = p.shelfLife <= 30;
  return (
    <div style={S.card}>
      <div style={{ fontSize: 19, fontWeight: 800, lineHeight: 1.2 }}>{p.name}</div>
      <div style={S.small}>{p.category}{p.promo ? ` · akce ${p.promo.name}` : ""} · EAN {eanOf(p.id)}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 8 }}>
        <span style={{ fontSize: 28, fontWeight: 800, color: pct ? C.red : C.ink }}>{kc(priceNow(p))}</span>
        {pct > 0 && <span style={{ fontSize: 15, color: C.sub, textDecoration: "line-through" }}>{kc(p.price)}</span>}
        {pct > 0 && <Pill text={`AKCE −${pct} %`} bg="#fdecef" fg="#8f0c21" />}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        {[["Regál", `${p.shelf} / ${p.max}`, p.shelf === 0 ? C.red : p.shelf <= p.min ? C.amber : C.ink], ["Sklad", String(p.warehouse), p.warehouse === 0 ? C.red : C.ink], ["Na cestě", String(p.ordered || 0), C.ink]].map(([l, v, col]) => (
          <div key={l} style={{ flex: 1, background: "#f2f4f6", borderRadius: 8, padding: "6px 8px" }}>
            <div style={{ fontSize: 12, color: C.sub }}>{l}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: col }}>{v}</div>
          </div>
        ))}
      </div>
      {fresh && p.shelf > 0 && (
        <div style={{ marginTop: 8, fontSize: 14, fontWeight: 700, color: left < 0 ? C.red : left <= 1 ? C.amber : C.green }}>
          {left < 0 ? `PROŠLÉ (${-left} d po datu)` : left === 0 ? "Spotřebovat DNES" : `Vydrží ještě ${left} d`}
        </div>
      )}
      {showCode && <div style={{ marginTop: 10 }}><Ean code={eanOf(p.id)} /></div>}
    </div>
  );
}

// Ověření úkonu skenem: dokud zaměstnanec nenaskenuje kód právě tohoto zboží, uloží se úkon jen jako „potvrzeno“.
function useVerify(ctx: Ctx, p: Product | null, via: Via | null) {
  const [ok, setOk] = useState(false);
  const seen = useRef(ctx.scanned ? ctx.scanned.n : 0);
  useEffect(() => { setOk(via === "scan"); }, [p?.id, via]);
  useEffect(() => {
    if (!p || !ctx.scanned || ctx.scanned.n === seen.current) return;
    seen.current = ctx.scanned.n;
    const hit = findByCode(ctx.products, ctx.scanned.code, ctx.codes);
    if (hit && hit.id === p.id) { beep(true); setOk(true); ctx.toast("Ověřeno skenem", "ok"); }
    else { beep(false); ctx.toast("To je jiné zboží", "bad"); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.scanned]);
  return ok;
}
function VerifyNote({ ok }: { ok: boolean }) {
  return (
    <div style={{ ...S.card, background: ok ? "#e6f4ec" : "#fffcf0", borderColor: ok ? "#9fd4b5" : "#ecd68a", fontSize: 14, fontWeight: 700, color: ok ? "#14603a" : "#6b4600" }}>
      {ok ? "✓ Ověřeno skenem – uloží se jako PROVEDENO" : "Naskenuj kód zboží čtečkou. Bez skenu se úkon uloží jen jako POTVRZENO."}
    </div>
  );
}
const pInfo = (p: Product) => ({ productId: p.id, productName: p.name });

// Kolik zboží leží na aptzasu: regál aptzasu (stav v systému) + zbytkové palety (aptzasy) ze závozu.
const aptOf = (snap: Snap, id: string) => {
  const pal = snap.ops.pal;
  if (!pal) return { rack: 0, pallet: 0, total: 0 };
  const rack = pal.rack.filter((r) => r.productId === id).reduce((n, r) => n + r.booked, 0);
  const pallet = pal.pallets.filter((x) => x.stage === "aptzas" && x.kind !== "MOPRO" && x.kind !== "MASO").reduce((n, x) => n + x.items.filter((it) => it.id === id).reduce((m, it) => m + it.qty, 0), 0);
  return { rack, pallet, total: rack + pallet };
};
function AptBox({ ctx, p }: { ctx: Ctx; p: Product }) {
  const a = aptOf(ctx.snap, p.id);
  if (!a.total) return null;
  return (
    <div style={{ ...S.card, borderColor: "#ecd68a", background: "#fffcf0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <div style={S.h2}>▣ Na aptzasu</div>
        <span style={{ fontSize: 22, fontWeight: 900 }}>{a.total} ks</span>
      </div>
      <div style={S.small}>{[a.rack ? `regál aptzasu ${a.rack} ks` : "", a.pallet ? `zbytková paleta ${a.pallet} ks` : ""].filter(Boolean).join(" · ")} · na krámě {p.shelf}/{p.max} ks</div>
    </div>
  );
}
// Kdo je dnes na směně a může jít doplňovat (bez hlavní pokladní a bez těch, co už doplňují).
const shiftPeople = (ctx: Ctx) => {
  const today = dayShifts(arr<Shift>(ctx.snap.dayPlans[String(ctx.day)] ?? ctx.snap.plan), ctx.start, ctx.day);
  const busy = new Set(ctx.snap.stockTasks.map((t) => t.employeeId));
  const seen = new Set<string>();
  const out: { id: string; label: string; busy: boolean }[] = [];
  today.forEach((s) => s.members.forEach((m) => {
    if (seen.has(m.employeeId) || m.position === "Hlavní pokladní") return;
    const e = ctx.snap.employees.find((x) => x.id === m.employeeId);
    if (!e || e.status === "Dovolená" || e.status === "Nemoc") return;
    seen.add(m.employeeId);
    out.push({ id: m.employeeId, label: `${e.name} · ${m.position} (${m.from || posStart(s.start, m.position)}–${m.to || posEnd(s, m.position)})`, busy: busy.has(m.employeeId) });
  }));
  return out.sort((a, b) => Number(a.busy) - Number(b.busy) || a.label.localeCompare(b.label, "cs"));
};
// „Poslat doplnit“ – vedení vybere člověka ze směny, hra ho pošle doplnit regál (bere se nejdřív z aptzasu).
function SendRestock({ ctx, p }: { ctx: Ctx; p: Product }) {
  const people = shiftPeople(ctx);
  const [who, setWho] = useState("");
  const applied = new Set(ctx.snap.applied);
  const working = ctx.snap.stockTasks.find((t) => t.productId === p.id);
  const waiting = ctx.actions.some((a) => a.type === "send" && a.productId === p.id && !a.sim && !applied.has(a.id));
  if (!isLead(ctx.role) || p.warehouse <= 0 || p.shelf >= p.max) return null;
  const nameOf = (id: string) => ctx.snap.employees.find((e) => e.id === id)?.name || "kolega";
  if (working) return <div style={{ ...S.card, fontWeight: 700, color: C.blue }}>↑ Doplňuje {nameOf(working.employeeId)}</div>;
  if (waiting) return <div style={{ ...S.card, fontWeight: 700, color: C.amber }}>Posláno – čeká na hru…</div>;
  return (
    <div style={S.card}>
      <div style={S.h2}>Poslat někoho doplnit</div>
      <div style={{ ...S.small, marginBottom: 8 }}>Na krámě {p.shelf}/{p.max} ks{aptOf(ctx.snap, p.id).total ? " · bere se nejdřív z aptzasu" : ""}</div>
      <Pick value={who} onChange={setWho} options={[{ value: "", label: "Vybere hra (nejvhodnější volný)" }, ...people.map((x) => ({ value: x.id, label: `${x.label}${x.busy ? " – už doplňuje" : ""}` }))]} />
      <div style={{ height: 8 }} />
      <Btn style={{ width: "100%" }} onClick={() => {
        ctx.act("send", "none", { ...pInfo(p), ref: who || undefined, note: who ? `→ ${nameOf(who)}` : undefined });
        ctx.toast(who ? `${nameOf(who).split(" ")[0]} jde doplnit ${p.name}` : `Posláno doplnit ${p.name}`, "ok");
        setWho("");
      }}>↑ Poslat doplnit na krám</Btn>
    </div>
  );
}

/* ================================================================== */
/*  1 + 2  Skenování, vyhledávání, ceny a zásoby                       */
/* ================================================================== */
function ScanScreen({ ctx }: { ctx: Ctx }) {
  const [sel, setSel] = useState<{ id: string; via: Via } | null>(null);
  const p = sel ? ctx.products.find((x) => x.id === sel.id) || null : null;
  const pick = (x: Product, via: Via) => { setSel({ id: x.id, via }); ctx.setFocus(x.id); ctx.act("scan", via === "scan" ? "scan" : "none", pInfo(x)); };
  return (
    <>
      <ProductFinder ctx={ctx} onPick={pick} />
      {p ? (
        <>
          <ProductCard p={p} day={ctx.day} showCode />
          <AptBox ctx={ctx} p={p} />
          <SendRestock ctx={ctx} p={p} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <Btn kind="ghost" onClick={() => ctx.go("where")}>⌖ Kde to je?</Btn>
            <Btn kind="ghost" onClick={() => ctx.go("history")}>↺ Historie</Btn>
            {can(ctx.role, "price") && <Btn kind="ghost" onClick={() => ctx.go("price")}>Kontrola ceny</Btn>}
            {can(ctx.role, "restock") && <Btn kind="ghost" onClick={() => ctx.go("restock")}>Doplnit</Btn>}
            {can(ctx.role, "expiry") && <Btn kind="ghost" onClick={() => ctx.go("expiry")}>Expirace</Btn>}
            {can(ctx.role, "writeoff") && <Btn kind="ghost" onClick={() => ctx.go("writeoff")}>Odepsat</Btn>}
            {STOCK.includes(ctx.role) && <Btn kind="ghost" onClick={() => { ctx.act("order", "scan", pInfo(p)); ctx.toast("Přidáno do košíku objednávky", "ok"); }}>🛒 Do objednávky</Btn>}
          </div>
        </>
      ) : <Empty text="Namiř čtečku na čárový kód a stiskni boční tlačítko. Uvidíš cenu, zásobu na regále i ve skladu." />}
    </>
  );
}

/* ================================================================== */
/*  3  Kontrola cenovek a akčních cen                                  */
/* ================================================================== */
function PriceScreen({ ctx }: { ctx: Ctx }) {
  const [sel, setSel] = useState<{ id: string; via: Via } | null>(null);
  const p = sel ? ctx.products.find((x) => x.id === sel.id) || null : null;
  const ok = useVerify(ctx, p, sel ? sel.via : null);
  const promo = ctx.products.filter((x) => (x.discount || x.promo) && x.shelf > 0);
  const checkedToday = new Set(ctx.actions.filter((a) => a.type === "price" && a.day === ctx.day).map((a) => a.productId));
  const report = (reason: string) => {
    if (!p) return;
    ctx.act("price", ok ? "scan" : "none", { ...pInfo(p), reason, qty: Math.round(priceNow(p) * 100) / 100 });
    ctx.toast(reason === "Cenovka souhlasí" ? "Zapsáno: cenovka souhlasí" : `Nahlášeno: ${reason}`, reason === "Cenovka souhlasí" ? "ok" : "bad");
    setSel(null);
  };
  return (
    <>
      <ProductFinder ctx={ctx} onPick={(x, via) => setSel({ id: x.id, via })} />
      {p ? (
        <>
          <ProductCard p={p} day={ctx.day} />
          <VerifyNote ok={ok} />
          <div style={S.card}>
            <div style={S.h2}>Na cenovce má být: {kc(priceNow(p))}</div>
            <div style={S.small}>{discPct(p) ? `Akční cena −${discPct(p)} % (běžná ${kc(p.price)})` : p.promo ? (p.osa ? p.promo.name : `Akční zboží – ${p.promo.name}`) : "Běžná cena, bez akce"}</div>
          </div>
          <Btn onClick={() => report("Cenovka souhlasí")} color={C.green}>✓ Cenovka souhlasí</Btn>
          <Btn kind="ghost" color={C.red} onClick={() => report("Špatná cena na cenovce")}>Špatná cena</Btn>
          <Btn kind="ghost" color={C.red} onClick={() => report("Chybí cenovka")}>Chybí cenovka</Btn>
          {(discPct(p) > 0 || p.promo) && <Btn kind="ghost" color={C.red} onClick={() => report("Chybí akční cenovka")}>Chybí akční cenovka</Btn>}
        </>
      ) : (
        <div style={S.card}>
          <div style={S.h2}>Akční ceny k překontrolování ({promo.filter((x) => checkedToday.has(x.id)).length}/{promo.length})</div>
          {promo.length === 0 && <div style={S.small}>Dnes není nic v akci.</div>}
          {promo.map((x) => (
            <button key={x.id} onClick={() => setSel({ id: x.id, via: "manual" })} style={{ ...S.btn2, width: "100%", marginTop: 8, textAlign: "left", display: "flex", gap: 10, justifyContent: "space-between", alignItems: "center", fontWeight: 600 }}>
              <span>{checkedToday.has(x.id) ? "✓ " : ""}{x.name}</span>
              <span style={{ color: C.red, fontWeight: 800 }}>{kc(priceNow(x))}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/* ================================================================== */
/*  3b  Cenovky: tisk a výměna cenovek po změně ceny                   */
/* ================================================================== */
// Cena na cenovce drží hra (sms-labels-v1). Úkon „label“ = vytištěno a vyměněno, hra si cenu cenovky přepíše.
const tagPrice = (p: Product) => Math.round(priceNow(p) * 100) / 100;
function LabelsScreen({ ctx }: { ctx: Ctx }) {
  const [sel, setSel] = useState<{ id: string; via: Via } | null>(null);
  const [printed, setPrinted] = useState(false);
  const p = sel ? ctx.products.find((x) => x.id === sel.id) || null : null;
  const ok = useVerify(ctx, p, sel ? sel.via : null);
  const labels = ctx.snap.labels;
  // Co už je vyměněné z tohoto terminálu, ale hra to ještě nenačetla.
  const pending = new Map<string, number>();
  ctx.actions.filter((a) => a.type === "label" && a.productId && !ctx.snap.applied.includes(a.id)).forEach((a) => pending.set(a.productId as string, a.qty ?? 0));
  const onLabel = (x: Product) => pending.get(x.id) ?? labels[x.id];
  const issue = (x: Product): string | null => {
    if (x.id === "rescue-oz" || x.id === "rescue-pec") return null; // tašky mají cenu na tašce
    const l = onLabel(x);
    if (l == null) return labels.__init && x.promo ? "Chybí cenovka" : null;
    const e = tagPrice(x);
    return Math.abs(l - e) < 0.01 ? null : l < e ? `Na cenovce ${kc(l)} – pokladna účtuje víc` : `Na cenovce ${kc(l)} – chybí sleva`;
  };
  const todo = ctx.products.filter((x) => x.shelf > 0 && issue(x)).sort((a, b) => Number(/víc/.test(issue(b) ?? "")) - Number(/víc/.test(issue(a) ?? "")));
  const done = (x: Product) => {
    ctx.act("label", ok ? "scan" : "none", { ...pInfo(x), qty: tagPrice(x) });
    ctx.toast(`Cenovka vyměněna: ${kc(tagPrice(x))}`, "ok");
    setSel(null); setPrinted(false);
  };
  return (
    <>
      <ProductFinder ctx={ctx} onPick={(x, via) => { setSel({ id: x.id, via }); setPrinted(false); }} />
      {p ? (
        <>
          <ProductCard p={p} day={ctx.day} />
          <div style={S.card}>
            <div style={S.h2}>Nová cenovka: {kc(tagPrice(p))}</div>
            <div style={S.small}>{issue(p) ?? "Cenovka je aktuální – není potřeba měnit."}</div>
            {printed && (
              <div style={{ marginTop: 10, border: "2px dashed #9aa7b5", borderRadius: 8, padding: 10, background: discPct(p) || p.promo ? "#fef9c3" : "#fff" }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>{p.name}</div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                  <span style={{ fontSize: 30, fontWeight: 900, color: discPct(p) ? C.red : C.ink }}>{kc(tagPrice(p))}</span>
                  {discPct(p) > 0 && <span style={{ textDecoration: "line-through", color: C.sub }}>{kc(p.price)}</span>}
                </div>
                <Ean code={eanOf(p.id)} height={36} />
              </div>
            )}
          </div>
          {!printed ? <Btn onClick={() => setPrinted(true)}>🖨 Vytisknout cenovku</Btn> : (
            <>
              <VerifyNote ok={ok} />
              <Btn color={C.green} onClick={() => done(p)}>✓ Vyměněno u regálu</Btn>
            </>
          )}
        </>
      ) : (
        <div style={S.card}>
          <div style={S.h2}>K výměně ({todo.length})</div>
          {todo.length === 0 && <div style={S.small}>Všechny cenovky sedí s pokladnou. 👍</div>}
          {todo.map((x) => (
            <button key={x.id} onClick={() => { setSel({ id: x.id, via: "manual" }); setPrinted(false); }} style={{ ...S.btn2, width: "100%", marginTop: 8, textAlign: "left", fontWeight: 600 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><span>{x.name}</span><span style={{ fontWeight: 800 }}>{kc(tagPrice(x))}</span></div>
              <div style={{ fontSize: 13, color: /víc/.test(issue(x) ?? "") ? C.red : C.amber, fontWeight: 600 }}>{issue(x)}</div>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/* ================================================================== */
/*  4  Doplňování a chybějící zboží                                    */
/* ================================================================== */
function RestockScreen({ ctx }: { ctx: Ctx }) {
  const [sel, setSel] = useState<{ id: string; via: Via } | null>(() => (ctx.focus ? { id: ctx.focus, via: "manual" } : null));
  const [qty, setQty] = useState(0);
  const p = sel ? ctx.products.find((x) => x.id === sel.id) || null : null;
  const ok = useVerify(ctx, p, sel ? sel.via : null);
  const room = p ? Math.min(p.warehouse, Math.max(0, p.max - p.shelf)) : 0;
  useEffect(() => { setQty(room); /* výchozí = doplnit do plna */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.id]);
  const need = ctx.products.filter((x) => !isBake(x) && x.shelf <= Math.max(x.min, Math.ceil(x.min * 1.5)) && x.warehouse > 0).sort((a, b) => a.shelf / Math.max(1, a.min) - b.shelf / Math.max(1, b.min));
  const gone = ctx.products.filter((x) => x.shelf <= x.min && x.warehouse === 0);
  const reported = new Set(ctx.actions.filter((a) => a.type === "missing" && a.day === ctx.day).map((a) => a.productId));
  const expired = p ? p.shelf > 0 && p.expires < ctx.day : false;
  // Zboží, které leží na aptzasu, a kolik ho je na krámě (nejprázdnější regály nahoře).
  const onApt = ctx.products.map((x) => ({ x, a: aptOf(ctx.snap, x.id).total })).filter((y) => y.a > 0 && y.x.shelf < y.x.max)
    .sort((m, n) => m.x.shelf / Math.max(1, m.x.max) - n.x.shelf / Math.max(1, n.x.max));
  const workingIds = new Set(ctx.snap.stockTasks.map((t) => t.productId));

  if (p) return (
    <>
      <ProductCard p={p} day={ctx.day} />
      <AptBox ctx={ctx} p={p} />
      <SendRestock ctx={ctx} p={p} />
      {expired ? <div style={{ ...S.card, color: C.red, fontWeight: 700 }}>Na regále je prošlé zboží. Nejdřív ho odepiš (Odpisy), pak doplň.</div> : room === 0 ? (
        <div style={{ ...S.card, fontWeight: 700 }}>{p.warehouse === 0 ? "Ve skladu nic není – nahlas jako chybějící." : "Regál je plný."}</div>
      ) : (
        <>
          <VerifyNote ok={ok} />
          <div style={S.card}><Qty label={`Kolik kusů jsi doplnil(a) – max. ${room}`} value={qty} onChange={setQty} max={room} /></div>
          <Btn disabled={qty <= 0} onClick={() => { ctx.act("restock", ok ? "scan" : "none", { ...pInfo(p), qty }); ctx.toast(`Doplněno ${qty} ks`, "ok"); setSel(null); }}>Uložit doplnění</Btn>
        </>
      )}
      {p.warehouse === 0 && !reported.has(p.id) && <Btn kind="ghost" color={C.red} onClick={() => { ctx.act("missing", ok ? "scan" : "none", pInfo(p)); ctx.toast("Nahlášeno vedení", "ok"); setSel(null); }}>Nahlásit chybějící zboží</Btn>}
      <Btn kind="ghost" onClick={() => setSel(null)}>Zpět na seznam</Btn>
    </>
  );
  return (
    <>
      <ProductFinder ctx={ctx} onPick={(x, via) => setSel({ id: x.id, via })} />
      {onApt.length > 0 && (
        <div style={{ ...S.card, borderColor: "#ecd68a" }}>
          <div style={S.h2}>▣ Na aptzasu – doplnit na krám ({onApt.length})</div>
          <div style={S.small}>Kolik je na aptzasu a kolik na krámě.{isLead(ctx.role) ? " Klikni a pošli někoho doplnit." : ""}</div>
          {onApt.slice(0, 40).map(({ x, a }) => (
            <button key={x.id} onClick={() => setSel({ id: x.id, via: "manual" })} style={{ ...S.btn2, width: "100%", marginTop: 8, textAlign: "left", display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 600 }}>
              <span>{x.name}<span style={{ display: "block", fontSize: 12, color: C.sub, fontWeight: 400 }}>aptzas {a} ks{workingIds.has(x.id) ? " · doplňuje se" : ""}</span></span>
              <span style={{ color: x.shelf === 0 ? C.red : x.shelf <= x.min ? C.amber : C.green, fontWeight: 800, whiteSpace: "nowrap" }}>krám {x.shelf}/{x.max}</span>
            </button>
          ))}
        </div>
      )}
      <div style={S.card}>
        <div style={S.h2}>K doplnění ze skladu ({need.length})</div>
        {need.length === 0 && <div style={S.small}>Regály jsou plné.</div>}
        {need.slice(0, 40).map((x) => (
          <button key={x.id} onClick={() => setSel({ id: x.id, via: "manual" })} style={{ ...S.btn2, width: "100%", marginTop: 8, textAlign: "left", display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between", fontWeight: 600 }}>
            <span>{x.name}{aptOf(ctx.snap, x.id).total ? <span style={{ display: "block", fontSize: 12, color: C.amber, fontWeight: 700 }}>▣ aptzas {aptOf(ctx.snap, x.id).total} ks</span> : null}</span><span style={{ color: x.shelf === 0 ? C.red : C.amber, fontWeight: 800 }}>{x.shelf}/{x.max}</span>
          </button>
        ))}
      </div>
      <div style={S.card}>
        <div style={S.h2}>Chybí i ve skladu ({gone.length})</div>
        {gone.length === 0 && <div style={S.small}>Nic nechybí.</div>}
        {gone.slice(0, 40).map((x) => (
          <button key={x.id} onClick={() => setSel({ id: x.id, via: "manual" })} style={{ ...S.btn2, width: "100%", marginTop: 8, textAlign: "left", display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between", fontWeight: 600 }}>
            <span>{x.name}</span><span style={{ color: reported.has(x.id) ? C.green : C.red, fontWeight: 800 }}>{reported.has(x.id) ? "nahlášeno" : x.ordered ? "na cestě" : "nahlásit"}</span>
          </button>
        ))}
      </div>
    </>
  );
}

/* ================================================================== */
/*  5  Inventura                                                       */
/* ================================================================== */
function InventoryScreen({ ctx }: { ctx: Ctx }) {
  const [sel, setSel] = useState<{ id: string; via: Via } | null>(null);
  const [shelf, setShelf] = useState(0);
  const [wh, setWh] = useState(0);
  const [last, setLast] = useState<{ name: string; diff: number } | null>(null);
  const p = sel ? ctx.products.find((x) => x.id === sel.id) || null : null;
  const ok = useVerify(ctx, p, sel ? sel.via : null);
  useEffect(() => { setShelf(0); setWh(0); }, [sel?.id]);
  const counted = new Map<string, TAction>();
  ctx.actions.filter((a) => a.type === "count" && a.day === ctx.day && a.productId).forEach((a) => counted.set(a.productId as string, a));
  const cats = Array.from(new Set(ctx.products.map((x) => x.category)));
  const [cat, setCat] = useState("");
  const list = ctx.products.filter((x) => !cat || x.category === cat);

  if (p) return (
    <>
      <div style={S.card}>
        <div style={{ fontSize: 19, fontWeight: 800 }}>{p.name}</div>
        <div style={S.small}>{p.category} · EAN {eanOf(p.id)} · počítá se naslepo, systémový stav uvidíš až po uložení</div>
      </div>
      <VerifyNote ok={ok} />
      <div style={S.card}><Qty label="Spočítáno na regále" value={shelf} onChange={setShelf} /></div>
      <div style={S.card}><Qty label="Spočítáno ve skladu" value={wh} onChange={setWh} /></div>
      <Btn onClick={() => {
        const diff = shelf + wh - (p.shelf + p.warehouse);
        ctx.act("count", ok ? "scan" : "count", { ...pInfo(p), qty: shelf, qty2: wh, note: `systém ${p.shelf}+${p.warehouse}, rozdíl ${diff > 0 ? "+" : ""}${diff}` });
        setLast({ name: p.name, diff });
        setSel(null);
      }}>Uložit počet</Btn>
      <Btn kind="ghost" onClick={() => setSel(null)}>Zrušit</Btn>
    </>
  );
  return (
    <>
      {last && (
        <div style={{ ...S.card, background: last.diff === 0 ? "#e6f4ec" : "#fdecef", fontWeight: 700 }}>
          {last.name}: {last.diff === 0 ? "sedí se systémem ✓" : `rozdíl ${last.diff > 0 ? "+" : ""}${last.diff} ks ${last.diff < 0 ? "(manko)" : "(přebytek)"}`}
        </div>
      )}
      <ProductFinder ctx={ctx} onPick={(x, via) => setSel({ id: x.id, via })} />
      <div style={S.card}>
        <div style={S.h2}>Dnes spočítáno {ctx.products.filter((x) => counted.has(x.id)).length} / {ctx.products.length}</div>
        <div style={{ marginTop: 8 }}><Pick value={cat} onChange={setCat} options={[{ value: "", label: "Všechny kategorie" }, ...cats.map((c) => ({ value: c, label: c }))]} /></div>
        {list.map((x) => {
          const a = counted.get(x.id);
          return (
            <button key={x.id} onClick={() => setSel({ id: x.id, via: "manual" })} style={{ ...S.btn2, width: "100%", marginTop: 8, textAlign: "left", display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between", fontWeight: 600, background: a ? "#f1f9f4" : "#fff" }}>
              <span>{a ? "✓ " : ""}{x.name}</span>
              <span style={{ color: C.sub }}>{a ? `${(a.qty ?? 0) + (a.qty2 ?? 0)} ks` : "spočítat"}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

/* ================================================================== */
/*  6  Odpisy                                                          */
/* ================================================================== */
function WriteOffScreen({ ctx }: { ctx: Ctx }) {
  const [sel, setSel] = useState<{ id: string; via: Via } | null>(null);
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState(WO_REASONS[1]);
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState("");
  const [central, setCentral] = useState(true);
  const p = sel ? ctx.products.find((x) => x.id === sel.id) || null : null;
  const ok = useVerify(ctx, p, sel ? sel.via : null);
  // Zkažené / plesnivé ovoce a zelenina ještě v trvanlivosti = vada zboží: jde za centrálou, nepočítá se do odpisů prodejny.
  const canCentral = !!p && p.category === "Ovoce a zelenina" && reason === "Zkažené / plíseň" && p.expires >= ctx.day;
  useEffect(() => {
    const x = sel ? ctx.products.find((y) => y.id === sel.id) : null;
    const exp = !!x && x.shelf > 0 && x.expires < ctx.day;
    setQty(exp && x ? x.shelf : 1); setReason(exp ? "Prošlé" : x && x.category === "Ovoce a zelenina" ? "Zkažené / plíseň" : WO_REASONS[1]); setNote(""); setPhoto(""); setCentral(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.id]);
  const today = ctx.actions.filter((a) => a.type === "writeoff" && a.day === ctx.day).slice().reverse();

  if (p) return (
    <>
      <ProductCard p={p} day={ctx.day} />
      <VerifyNote ok={ok} />
      <div style={S.card}><Qty label={`Kolik kusů vyřadit – max. ${p.shelf + p.warehouse}`} value={qty} onChange={setQty} max={p.shelf + p.warehouse} /></div>
      <div style={S.card}>
        <Field label="Důvod vyřazení"><Pick value={reason} onChange={setReason} options={WO_REASONS.map((r) => ({ value: r, label: r }))} /></Field>
        <div style={{ height: 10 }} />
        <Field label="Poznámka"><TextIn value={note} onChange={setNote} placeholder="např. roztržený obal" /></Field>
        <div style={{ height: 10 }} />
        <PhotoIn value={photo} onChange={setPhoto} />
      </div>
      {canCentral && (
        <button onClick={() => setCentral(!central)} style={{ ...S.btn2, textAlign: "left", display: "flex", gap: 10, alignItems: "center", borderColor: central ? C.blue : C.line }}>
          <span style={{ width: 28, height: 28, borderRadius: 6, border: `2px solid ${central ? C.blue : C.line}`, background: central ? C.blue : "#fff", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{central ? "✓" : ""}</span>
          <span>Vada zboží – jde za centrálou<span style={{ display: "block", fontSize: 12, color: C.sub, fontWeight: 400 }}>zkažené ještě v trvanlivosti, nepočítá se do odpisů prodejny</span></span>
        </button>
      )}
      <Btn color={C.red} disabled={qty <= 0} onClick={() => {
        const cen = canCentral && central;
        ctx.act("writeoff", ok ? "scan" : photo ? "photo" : "none", { ...pInfo(p), qty, reason, note: note.trim() || undefined, photo: photo || undefined, ref: cen ? "central" : undefined });
        ctx.toast(`Odepsáno ${qty} ks (${reason}${cen ? " · za centrálou" : ""})`, "ok"); setSel(null);
      }}>Odepsat {qty} ks</Btn>
      <Btn kind="ghost" onClick={() => setSel(null)}>Zrušit</Btn>
    </>
  );
  return (
    <>
      <ProductFinder ctx={ctx} onPick={(x, via) => setSel({ id: x.id, via })} filter={(x) => x.shelf + x.warehouse > 0} />
      <div style={S.card}>
        <div style={S.h2}>Dnešní odpisy ({today.length})</div>
        {today.length === 0 && <div style={S.small}>Zatím nic.</div>}
        {today.map((a) => (
          <div key={a.id} style={{ borderTop: `1px solid ${C.line}`, padding: "8px 0", marginTop: 8 }}>
            <div style={{ fontWeight: 700 }}>{a.productName} · {a.qty} ks</div>
            <div style={S.small}>{a.reason}{a.note ? ` · ${a.note}` : ""} · {a.byName} {hm(a.at)}</div>
            <ProofPill proof={a.proof} />{a.ref === "central" && <> <Pill text="ZA CENTRÁLOU" bg="#e8f0f9" fg="#0050aa" /></>}
          </div>
        ))}
      </div>
    </>
  );
}

/* ================================================================== */
/*  7  Expirace a čerstvost                                            */
/* ================================================================== */
function YellowTag({ p, pct }: { p: Product; pct: number }) {
  const price = Math.round(p.price * (1 - pct / 100) * 100) / 100;
  return (
    <div style={{ border: "2px dashed #ca8a04", borderRadius: 8, padding: 10, background: "#fde047" }}>
      <div style={{ fontSize: 12, fontWeight: 900, letterSpacing: ".5px" }}>SLEVA −{pct} % · SPOTŘEBUJTE BRZY</div>
      <div style={{ fontWeight: 800, fontSize: 15 }}>{p.name}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span style={{ fontSize: 30, fontWeight: 900, color: C.red }}>{kc(price)}</span>
        <span style={{ textDecoration: "line-through", color: "#713f12" }}>{kc(p.price)}</span>
      </div>
    </div>
  );
}
function ExpiryScreen({ ctx }: { ctx: Ctx }) {
  const [sel, setSel] = useState<{ id: string; via: Via } | null>(null);
  const [bagQty, setBagQty] = useState(0);
  const [cat, setCat] = useState("");
  const [range, setRange] = useState<0 | 2 | 3>(2);
  const [printed, setPrinted] = useState<{ id: string; pct: number } | null>(null);
  const p = sel ? ctx.products.find((x) => x.id === sel.id) || null : null;
  const ok = useVerify(ctx, p, sel ? sel.via : null);
  const fresh = ctx.products.filter((x) => x.shelfLife <= 30 && x.shelf > 0 && x.id !== "rescue-oz");
  const cats = Array.from(new Set(fresh.map((x) => x.category)));
  const list = fresh.filter((x) => (!cat || x.category === cat) && daysLeft(x, ctx.day) <= range).sort((a, b) => a.expires - b.expires);
  const checked = new Set(ctx.actions.filter((a) => a.type === "expiry" && a.day === ctx.day).map((a) => a.productId));
  // Sleva + rovnou žlutá cenovka: terminál ji „vytiskne“ a cena na cenovce se ve hře hned přepíše.
  const discount = (x: Product, pct: number, proof: Proof) => {
    ctx.act("discount", proof, { ...pInfo(x), qty: pct, reason: "blíží se konec trvanlivosti" });
    ctx.act("label", proof, { ...pInfo(x), qty: Math.round(x.price * (1 - pct / 100) * 100) / 100, note: "žlutá cenovka" });
  };
  const hourNow = new Date(nowMs()).getHours();
  const sd = (x: Product) => smartDisc(x, ctx.snap.sales, ctx.day, hourNow);
  // Co má smysl zlevnit teď (končí dnes / zítra a doporučená sleva je vyšší než současná).
  const todoList = fresh.filter((x) => daysLeft(x, ctx.day) >= 0 && daysLeft(x, ctx.day) <= 1 && !x.promo && sd(x).pct > discPct(x));

  if (p) {
    const left = daysLeft(p, ctx.day);
    const pr = printed && printed.id === p.id ? printed : null;
    return (
      <>
        <ProductCard p={p} day={ctx.day} />
        <VerifyNote ok={ok} />
        {pr && (
          <>
            <YellowTag p={p} pct={pr.pct} />
            <Btn color={C.green} onClick={() => { discount(p, pr.pct, ok ? "scan" : "none"); ctx.toast(`Zlevněno −${pr.pct} %, žlutá cenovka nalepená`, "ok"); setPrinted(null); setSel(null); }}>✓ Nalepeno na zboží</Btn>
            <Btn kind="ghost" onClick={() => setPrinted(null)}>Zpět</Btn>
          </>
        )}
        {!pr && left >= 0 && <Btn color={C.green} onClick={() => { ctx.act("expiry", ok ? "scan" : "none", { ...pInfo(p), reason: "Zkontrolováno – v pořádku", qty: left }); ctx.toast("Zapsáno", "ok"); setSel(null); }}>✓ Zkontrolováno, v pořádku</Btn>}
        {!pr && p.category === "Ovoce a zelenina" && p.shelf > 0 && (
          <div style={{ ...S.card, borderColor: "#9fd4b5" }}>
            <div style={S.h2}>🥕 Do tašek s ovocem a zeleninou</div>
            <div style={{ ...S.small, marginBottom: 8 }}>Co nevypadá dobře, ale jde sníst, dej do tašek (4 ks = 1 taška). Neodepisuje se.</div>
            <Qty label={`Kolik kusů – max. ${p.shelf}`} value={bagQty} onChange={setBagQty} max={p.shelf} />
            <div style={{ height: 8 }} />
            <Btn color={C.green} disabled={bagQty <= 0} style={{ width: "100%" }} onClick={() => { ctx.act("rescue", ok ? "scan" : "count", { ...pInfo(p), qty: bagQty }); ctx.toast(`${bagQty} ks do tašek`, "ok"); setBagQty(0); setSel(null); }}>Dát {bagQty} ks do tašek</Btn>
          </div>
        )}
        {!pr && left >= 0 && canDiscount(ctx.role) && (() => {
          const s = sd(p);
          const cur = discPct(p);
          return (
            <div style={S.card}>
              <div style={S.h2}>Zlevnit a vytisknout žlutou cenovku</div>
              <div style={{ ...S.small, marginTop: 4 }}>Na regále {p.shelf} ks · do konce trvanlivosti se prodá asi {s.expect} ks{s.surplus ? ` · navíc ${s.surplus} ks` : ""}</div>
              <div style={{ ...S.small, marginTop: 2 }}>{p.category === "MASO" ? "Maso: den před koncem −20 %, v den spotřeby nejvíc, kolik jde bez ztráty." : "Sleva je jen taková, aby se zbytek prodal – nikdy pod nákupní cenu."}</div>
              {s.pct > cur ? (
                <Btn color={C.amber} style={{ width: "100%", marginTop: 8 }} onClick={() => setPrinted({ id: p.id, pct: s.pct })}>🖨 Doporučeno −{s.pct} % · {kc(p.price * (1 - s.pct / 100))}</Btn>
              ) : (
                <div style={{ fontWeight: 700, marginTop: 8, color: C.green }}>{!s.max ? "Sleva by šla pod nákupní cenu – nezlevňuj." : cur >= s.max ? `Už zlevněno na maximum bez ztráty (−${s.max} %).` : "Prodá se i bez slevy – nezlevňuj."}</div>
              )}
              {s.max > 0 && s.max > Math.max(cur, s.pct) && <Btn kind="ghost" style={{ width: "100%", marginTop: 8 }} onClick={() => setPrinted({ id: p.id, pct: s.max })}>🖨 Maximum bez ztráty −{s.max} %</Btn>}
            </div>
          );
        })()}
        {!pr && left >= 0 && canDiscount(ctx.role) && p.shelf > 0 && (() => {
          const cats = ctx.snap.sale.cats.filter((c) => c.active);
          const inRack = ctx.snap.sale.items.find((i) => i.productId === p.id && ["Přesouvá se", "Čeká na člověka", "Na regálu"].includes(i.state));
          if (!cats.length) return null;
          return (
            <div style={S.card}>
              <div style={S.h2}>🏷 {p.category === "Pečivo" ? "Zlevnit podle slevové kategorie" : "Do slevového regálu"}</div>
              {inRack ? <div style={{ ...S.small, marginTop: 4, color: C.green, fontWeight: 700 }}>Už je ve slevovém regálu ({ctx.snap.sale.cats.find((c) => c.id === inRack.catId)?.name ?? "sleva"}).</div> : (
                <>
                  <div style={{ ...S.small, margin: "4px 0 8px" }}>{p.category === "Pečivo" ? `Vyber kategorii a nalep cedulku – pečivo (${p.shelf} ks) zůstává na svém místě, nikam se nenese.` : `Vyber kategorii, nalep cedulku a přenes všech ${p.shelf} ks do slevového regálu.`}</div>
                  {cats.map((c) => {
                    const [bg, fg] = SALE_BG[c.color] ?? ["#fde047", "#713f12"];
                    return (
                      <Btn key={c.id} style={{ width: "100%", marginTop: 6, background: bg, color: fg, border: `2px solid ${fg}` }}
                        onClick={() => {
                          const price = Math.round(p.price * (1 - c.pct / 100) * 100) / 100;
                          ctx.act("discount", ok ? "scan" : "none", { ...pInfo(p), qty: c.pct, reason: `slevový regál – ${c.name}`, ref: `sale:${c.id}` });
                          ctx.act("label", ok ? "scan" : "none", { ...pInfo(p), qty: price, note: `cedulka ${c.color}` });
                          ctx.toast(p.category === "Pečivo" ? `${p.name} zlevněno na místě (${c.name} −${c.pct} %)` : `${p.name} → slevový regál (${c.name} −${c.pct} %)`, "ok"); setSel(null);
                        }}>{c.name} −{c.pct} % · {kc(p.price * (1 - c.pct / 100))}</Btn>
                    );
                  })}
                </>
              )}
            </div>
          );
        })()}
        {!pr && left >= 0 && !canDiscount(ctx.role) && <Btn kind="ghost" onClick={() => { ctx.act("expiry", ok ? "scan" : "none", { ...pInfo(p), reason: "Návrh na slevu – blíží se konec trvanlivosti", qty: left }); ctx.toast("Návrh poslán vedení", "ok"); setSel(null); }}>Navrhnout slevu vedení</Btn>}
        {!pr && left < 0 && (canWriteOff(ctx.role)
          ? <Btn color={C.red} onClick={() => { ctx.act("writeoff", ok ? "scan" : "none", { ...pInfo(p), qty: p.shelf, reason: "Prošlé", note: "kontrola trvanlivosti" }); ctx.toast(`Odepsáno ${p.shelf} ks prošlého`, "ok"); setSel(null); }}>Stáhnout z regálu a odepsat {p.shelf} ks</Btn>
          : <Btn color={C.red} onClick={() => { ctx.act("expiry", ok ? "scan" : "none", { ...pInfo(p), reason: "PROŠLÉ na regále – staženo, čeká na odpis", qty: left }); ctx.toast("Nahlášeno vedení", "ok"); setSel(null); }}>Stáhnout z regálu a nahlásit</Btn>)}
        {!pr && <Btn kind="ghost" onClick={() => setSel(null)}>Zpět na seznam</Btn>}
      </>
    );
  }
  return (
    <>
      <ProductFinder ctx={ctx} onPick={(x, via) => setSel({ id: x.id, via })} filter={(x) => x.shelf > 0} />
      <div style={S.card}>
        <div style={S.h2}>Obchůzka trvanlivosti</div>
        <div style={{ marginTop: 8 }}><Pick value={cat} onChange={setCat} options={[{ value: "", label: "Všechny úseky" }, ...cats.map((c) => ({ value: c, label: c }))]} /></div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginTop: 8 }}>
          {([[0, "Dnes"], [2, "Do 2 dnů"], [3, "Do 3 dnů"]] as [0 | 2 | 3, string][]).map(([r, l]) => (
            <Btn key={r} kind={range === r ? "primary" : "ghost"} onClick={() => setRange(r)} style={{ fontSize: 14, padding: "0 6px" }}>{l}</Btn>
          ))}
        </div>
      </div>
      {canDiscount(ctx.role) && todoList.length > 0 && (
        <Btn color={C.amber} onClick={() => { todoList.forEach((x) => discount(x, sd(x).pct, "none")); ctx.toast(`Zlevněno ${todoList.length} položek (bez ztráty), žluté cenovky vytištěné`, "ok"); }}>
          🖨 Zlevnit vše doporučené ({todoList.length})
        </Btn>
      )}
      <div style={S.card}>
        <div style={S.h2}>Prošlé a končící ({list.length})</div>
        {list.length === 0 && <div style={S.small}>Všechno čerstvé.</div>}
        {list.map((x) => {
          const left = daysLeft(x, ctx.day);
          return (
            <button key={x.id} onClick={() => setSel({ id: x.id, via: "manual" })} style={{ ...S.btn2, width: "100%", marginTop: 8, textAlign: "left", display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between", fontWeight: 600, background: x.discount ? "#fefce8" : "#fff" }}>
              <span>{checked.has(x.id) ? "✓ " : ""}{x.name} <span style={{ color: C.sub, fontWeight: 400 }}>· {x.shelf} ks</span></span>
              <span style={{ fontWeight: 800, color: left < 0 ? C.red : C.amber, textAlign: "right" }}>{left < 0 ? "PROŠLÉ" : left === 0 ? "dnes" : `${left} d`}{x.discount ? ` · −${discPct(x)} %` : ""}{left >= 0 && left <= 1 && sd(x).pct > discPct(x) ? <span style={{ display: "block", fontSize: 12, color: C.green }}>zlevnit −{sd(x).pct} %</span> : null}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

/* ================================================================== */
/*  8  Příjem a výdej zboží                                            */
/* ================================================================== */
const ISSUE_TARGETS = ["Převod na jinou prodejnu", "Vratka dodavateli", "Vlastní spotřeba prodejny", "Potravinová banka / charita"];
function ReceiveScreen({ ctx }: { ctx: Ctx }) {
  const [tab, setTab] = useState<"in" | "out">("in");
  const [sel, setSel] = useState<{ id: string; via: Via } | null>(null);
  const [qty, setQty] = useState(0);
  const [bad, setBad] = useState(0);
  const [note, setNote] = useState("");
  const [target, setTarget] = useState(ISSUE_TARGETS[0]);
  const p = sel ? ctx.products.find((x) => x.id === sel.id) || null : null;
  const ok = useVerify(ctx, p, sel ? sel.via : null);
  useEffect(() => { setQty(0); setBad(0); setNote(""); }, [sel?.id, tab]);
  const inbound = ctx.products.filter((x) => (x.ordered || 0) > 0);
  const log = ctx.actions.filter((a) => (a.type === "receive" || a.type === "issue") && a.day === ctx.day).slice().reverse();
  const absHour = (ctx.day - 1) * 24 + new Date(nowMs()).getHours();

  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <Btn kind={tab === "in" ? "primary" : "ghost"} onClick={() => { setTab("in"); setSel(null); }}>⇩ Příjem</Btn>
        <Btn kind={tab === "out" ? "primary" : "ghost"} onClick={() => { setTab("out"); setSel(null); }}>⇧ Výdej</Btn>
      </div>
      {p ? (
        <>
          <ProductCard p={p} day={ctx.day} />
          <VerifyNote ok={ok} />
          {tab === "in" ? (
            <>
              <div style={S.card}><Qty label="Přijato v pořádku (ks)" value={qty} onChange={setQty} /></div>
              <div style={S.card}><Qty label="Z toho poškozeno / chybná dodávka (ks) – odepíše se" value={bad} onChange={setBad} max={p.warehouse} /></div>
              <div style={S.card}><Field label="Poznámka k dodávce"><TextIn value={note} onChange={setNote} placeholder="např. promáčklé kartony" /></Field></div>
              <Btn disabled={qty + bad <= 0} onClick={() => { ctx.act("receive", ok ? "scan" : "count", { ...pInfo(p), qty, qty2: bad, note: note.trim() || undefined }); ctx.toast("Příjem zapsán", "ok"); setSel(null); }}>Potvrdit příjem</Btn>
            </>
          ) : (
            <>
              <div style={S.card}><Qty label={`Kolik kusů vydat ze skladu – max. ${p.warehouse}`} value={qty} onChange={setQty} max={p.warehouse} /></div>
              <div style={S.card}><Field label="Kam zboží jde"><Pick value={target} onChange={setTarget} options={ISSUE_TARGETS.map((t) => ({ value: t, label: t }))} /></Field></div>
              <Btn disabled={qty <= 0} onClick={() => { ctx.act("issue", ok ? "scan" : "count", { ...pInfo(p), qty, reason: target }); ctx.toast(`Vydáno ${qty} ks`, "ok"); setSel(null); }}>Potvrdit výdej</Btn>
            </>
          )}
          <Btn kind="ghost" onClick={() => setSel(null)}>Zrušit</Btn>
        </>
      ) : (
        <>
          <ProductFinder ctx={ctx} onPick={(x, via) => setSel({ id: x.id, via })} filter={tab === "out" ? (x) => x.warehouse > 0 : undefined} />
          {tab === "in" && (
            <div style={S.card}>
              <div style={S.h2}>Objednáno – na cestě ({inbound.length})</div>
              {inbound.length === 0 && <div style={S.small}>Žádná dodávka na cestě.</div>}
              {inbound.slice(0, 40).map((x) => (
                <div key={x.id} style={{ borderTop: `1px solid ${C.line}`, padding: "8px 0", marginTop: 8, display: "flex", justifyContent: "space-between" }}>
                  <span style={{ fontWeight: 600 }}>{x.name}</span>
                  <span style={{ fontWeight: 800 }}>{x.ordered} ks{x.orderAt != null ? ` · za ${Math.max(0, x.orderAt - absHour)} h` : ""}</span>
                </div>
              ))}
            </div>
          )}
          <div style={S.card}>
            <div style={S.h2}>Dnešní pohyby ({log.length})</div>
            {log.length === 0 && <div style={S.small}>Zatím nic.</div>}
            {log.map((a) => (
              <div key={a.id} style={{ borderTop: `1px solid ${C.line}`, padding: "8px 0", marginTop: 8 }}>
                <div style={{ fontWeight: 700 }}>{a.type === "receive" ? "⇩" : "⇧"} {a.productName} · {a.qty} ks{a.qty2 ? ` (poškozeno ${a.qty2})` : ""}</div>
                <div style={S.small}>{a.reason || a.note || ""} · {a.byName} {hm(a.at)}</div>
                <ProofPill proof={a.proof} />
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

/* ================================================================== */
/*  9  Pekárna                                                         */
/* ================================================================== */
function BakeryScreen({ ctx }: { ctx: Ctx }) {
  const [sel, setSel] = useState<{ id: string; via: Via } | null>(null);
  const [qty, setQty] = useState(0);
  const p = sel ? ctx.products.find((x) => x.id === sel.id) || null : null;
  const ok = useVerify(ctx, p, sel ? sel.via : null);
  const room = p ? Math.min(p.warehouse, Math.max(0, p.max - p.shelf)) : 0;
  const nowD = new Date(nowMs());
  const nowMin = nowD.getHours() * 60 + nowD.getMinutes();
  const minus2 = nowMin >= MINUS2;
  // Od 16:00 se peče jen tolik, kolik se do zavíračky prodá (co je v regálu, se odečte).
  const lateNeed = (x: Product) => Math.max(0, Math.ceil(ratePerHour(x, ctx.snap.sales, ctx.day) * Math.max(1, OPEN_TO - nowD.getHours()) * 1.1 - x.shelf));
  useEffect(() => { setQty(p && nowMin >= 16 * 60 ? Math.min(room, lateNeed(p)) : room); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.id]);
  const list = ctx.products.filter(isBake);
  const baked = ctx.actions.filter((a) => a.type === "bake" && a.day === ctx.day);
  const plan = ctx.snap.ops.bake ? ctx.snap.ops.bake[String(ctx.day)] : undefined;
  // Víc pecí: péct nejde, jen když jsou porouchané všechny. Jedna rozbitá ubere jen svoje místa.
  const ovens = ctx.snap.equipment.filter((e) => e.kind === "pec");
  const ovenBroken = ovens.length > 0 && ovens.every((e) => e.broken);
  const ovensDown = ovens.filter((e) => e.broken);

  if (p) return (
    <>
      <ProductCard p={p} day={ctx.day} />
      {bakeClosed() ? <div style={{ ...S.card, color: C.red, fontWeight: 700 }}>Po 19:00 se už nepeče – doprodává se, co je na krámě.</div> : minus2 && isFilled(p) ? <div style={{ ...S.card, color: C.red, fontWeight: 700 }}>−2: pečivo s náplní (tvaroh, šunka, sýr…) se 2 hodiny před zavíračkou už nepeče.</div> : ovenBroken ? <div style={{ ...S.card, color: C.red, fontWeight: 700 }}>{ovens.length > 1 ? "Všechny pece jsou porouchané" : "Pec je porouchaná"} – péct nejde. Nahlas závadu.</div> : room === 0 ? (
        <div style={{ ...S.card, fontWeight: 700 }}>{p.warehouse === 0 ? "Došel polotovar v mrazáku." : "Regál pečiva je plný."}</div>
      ) : (
        <>
          <VerifyNote ok={ok} />
          {nowMin >= 16 * 60 && <div style={{ ...S.card, background: "#fffcf0", borderColor: "#ecd68a", fontSize: 14, fontWeight: 700, color: "#6b4600" }}>Odpoledne peč po málu – do zavíračky se prodá asi {lateNeed(p) + p.shelf} ks, v regálu je {p.shelf}. {minus2 ? "Teď je −2: nejvýš jeden plech." : ""}</div>}
          <div style={S.card}><Qty label={`Upečeno a vystaveno (ks) – max. ${room}`} value={qty} onChange={setQty} max={room} /></div>
          <Btn disabled={qty <= 0} onClick={() => { ctx.act("bake", ok ? "scan" : "count", { ...pInfo(p), qty }); ctx.toast(`Zapsáno: upečeno ${qty} ks`, "ok"); setSel(null); }}>Zapsat pečení</Btn>
        </>
      )}
      <Btn kind="ghost" onClick={() => setSel(null)}>Zpět</Btn>
    </>
  );
  return (
    <>
      <div style={S.card}>
        <div style={S.h2}>Pečivo dnes</div>
        <div style={S.small}>Upečeno {baked.reduce((n, a) => n + (a.qty ?? 0), 0)} ks v {baked.length} dávkách{ovenBroken ? ` · ${ovens.length > 1 ? "VŠECHNY PECE" : "PEC"} MIMO PROVOZ` : ovensDown.length ? ` · mimo provoz: ${ovensDown.map((e) => e.name).join(", ")}` : ""}</div>
        {plan && <div style={{ ...S.small, marginTop: 6 }}>Plán pečení: {Object.values(plan.trays).reduce((a, b) => a + b, 0)} plechů ve vlnách 6:00 · 10:00 · 13:00 · 16:00 · 19:00 (poslední) · připravil(a) {plan.by}</div>}
        <div style={{ ...S.small, marginTop: 6 }}>−2: od 19:00 se pečivo s náplní nepeče, zbytek jen po málu. Od 16:00 peč jen tolik, kolik se do zavíračky prodá.</div>
      </div>
      <ProductFinder ctx={ctx} onPick={(x, via) => setSel({ id: x.id, via })} filter={isBake} />
      {list.length === 0 && <Empty text="V sortimentu není žádné pečivo." />}
      {list.map((x) => {
        const mine = baked.filter((a) => a.productId === x.id).reduce((n, a) => n + (a.qty ?? 0), 0);
        const old = x.shelf > 0 && x.expires < ctx.day;
        return (
          <button key={x.id} onClick={() => setSel({ id: x.id, via: "manual" })} style={{ ...S.btn2, textAlign: "left", padding: 12, minHeight: 64 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{x.name}</span>
              <span style={{ color: old ? C.red : x.shelf <= x.min ? C.amber : C.green }}>{old ? "STARÉ" : `${x.shelf}/${x.max}`}</span>
            </div>
            <div style={{ ...S.small, fontWeight: 400 }}>{minus2 && isFilled(x) ? <b style={{ color: C.red }}>−2 nepéct · </b> : null}polotovar {x.warehouse} ks · dnes upečeno {Math.max(mine, plan?.done[x.id] ?? 0)} ks{plan && plan.trays[x.id] != null ? ` · plán ${plan.trays[x.id]} pl.` : ""}</div>
          </button>
        );
      })}
    </>
  );
}

/* ================================================================== */
/*  10  Úklid a hygiena                                                */
/* ================================================================== */
type CheckItem = { id: string; text: string; measure?: string }; // measure = je potřeba zapsat naměřenou hodnotu
const CHECKLISTS: { key: string; title: string; roles: RoleKey[]; items: CheckItem[] }[] = [
  { key: "open", title: "Otevření prodejny", roles: ALL, items: [
    { id: "open-vstup", text: "Vstup, vozíky a košíky čisté a připravené" }, { id: "open-podlaha", text: "Podlahy suché, bez překážek" },
    { id: "open-regaly", text: "Regály srovnané, uličky průchozí" }, { id: "open-cenovky", text: "Akční cenovky na svých místech" } ] },
  { key: "haccp", title: "Hygiena čerstvých úseků (HACCP)", roles: FLOOR, items: [
    { id: "haccp-mopro", text: "Teplota chladicího regálu MOPRO", measure: "°C (má být 2–6)" }, { id: "haccp-maso", text: "Teplota chladicího pultu MASO", measure: "°C (má být 0–4)" },
    { id: "haccp-mraz", text: "Teplota mrazicích boxů", measure: "°C (má být −18 a méně)" }, { id: "haccp-ovo", text: "Teplota chlazení ovoce a zeleniny", measure: "°C (má být 2–10)" }, { id: "haccp-pulty", text: "Pulty a nářadí u masa vydezinfikované" },
    { id: "haccp-pekarna", text: "Pekárna: plechy, pec a pracovní plocha čisté" }, { id: "haccp-ruce", text: "Mýdlo, dezinfekce a ručníky doplněné" } ] },
  { key: "day", title: "Úklid během dne", roles: ALL, items: [
    { id: "day-ovoce", text: "Ovoce a zelenina přebrané, shnilé kusy pryč" }, { id: "day-kose", text: "Koše na prodejně vynesené" },
    { id: "day-wc", text: "Toalety a zázemí uklizené" }, { id: "day-sklad", text: "Sklad: průchody volné, kartony slisované" } ] },
  { key: "cash", title: "Pokladny", roles: ["pokl", "zast", "ved"], items: [
    { id: "cash-pasy", text: "Pokladní pásy a skenery otřené" }, { id: "cash-tasky", text: "Tašky a účtenkové kotoučky doplněné" }, { id: "cash-zona", text: "Pokladní zóna doplněná a srovnaná" } ] },
  { key: "close", title: "Zavírání prodejny", roles: ALL, items: [
    { id: "close-cerstve", text: "Čerstvé pulty uklizené, zboží zakryté" }, { id: "close-podlahy", text: "Podlahy vytřené" },
    { id: "close-odpad", text: "Odpad a kartony odvezené" }, { id: "close-dvere", text: "Zadní vchod a sklad zamčené" } ] },
];
function CleanScreen({ ctx }: { ctx: Ctx }) {
  const [measuring, setMeasuring] = useState<CheckItem | null>(null);
  const [val, setVal] = useState("");
  const done = new Map<string, TAction>();
  ctx.actions.filter((a) => a.type === "check" && a.day === ctx.day && a.ref).forEach((a) => done.set(a.ref as string, a));
  const lists = CHECKLISTS.filter((l) => l.roles.includes(ctx.role));
  const tick = (it: CheckItem) => {
    if (done.has(it.id)) return;
    if (it.measure) { setMeasuring(it); setVal(""); return; }
    ctx.act("check", "none", { ref: it.id, note: it.text });
  };
  return (
    <>
      {measuring && (
        <div style={{ ...S.card, borderColor: C.blue }}>
          <div style={S.h2}>{measuring.text}</div>
          <div style={{ height: 8 }} />
          <Field label={`Naměřená hodnota – ${measuring.measure}`}><TextIn value={val} onChange={setVal} placeholder="např. 4" /></Field>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 10 }}>
            <Btn kind="ghost" onClick={() => setMeasuring(null)}>Zrušit</Btn>
            <Btn disabled={!/^-?\d+([.,]\d+)?$/.test(val.trim())} onClick={() => { ctx.act("check", "count", { ref: measuring.id, note: `${measuring.text}: ${val.trim()} °C`, qty: Number(val.trim().replace(",", ".")) }); setMeasuring(null); }}>Zapsat</Btn>
          </div>
        </div>
      )}
      {lists.map((l) => {
        const n = l.items.filter((it) => done.has(it.id)).length;
        return (
          <div key={l.key} style={S.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={S.h2}>{l.title}</div>
              <Pill text={`${n}/${l.items.length}`} bg={n === l.items.length ? "#e6f4ec" : "#e5e9ee"} fg={n === l.items.length ? "#14603a" : C.ink} />
            </div>
            {l.items.map((it) => {
              const a = done.get(it.id);
              return (
                <button key={it.id} onClick={() => tick(it)} style={{ ...S.btn2, width: "100%", marginTop: 8, textAlign: "left", display: "flex", gap: 10, alignItems: "center", fontWeight: 600, background: a ? "#f1f9f4" : "#fff", minHeight: 56 }}>
                  <span style={{ width: 28, height: 28, borderRadius: 6, border: `2px solid ${a ? C.green : C.line}`, background: a ? C.green : "#fff", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{a ? "✓" : ""}</span>
                  <span style={{ flex: 1 }}>
                    {it.text}{it.measure ? " 🌡" : ""}
                    {a && <span style={{ display: "block", fontSize: 12, color: C.sub, fontWeight: 400 }}>{a.byName} · {hm(a.at)}{a.qty != null ? ` · ${a.qty} °C` : ""}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

/* ================================================================== */
/*  11  Kontrola prodejny a fotografování nedostatků                   */
/* ================================================================== */
const AREAS = ["Vstup a vozíky", "Ovoce a zelenina", "Pečivo", "Chlazené zboží", "Mražené zboží", "Maso a uzeniny", "Trvanlivé a nápoje", "Drogerie", "Pokladny", "Sklad", "Zázemí"];
function InspectScreen({ ctx }: { ctx: Ctx }) {
  const [area, setArea] = useState("");
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState("");
  const today = ctx.actions.filter((a) => a.type === "inspect" && a.day === ctx.day);
  const lastOf = (ar: string) => today.filter((a) => a.reason === ar).slice(-1)[0];
  if (area) return (
    <>
      <div style={S.card}><div style={S.h2}>{area}</div><div style={S.small}>Projdi úsek a zapiš stav. Fotka dokládá, že kontrola opravdu proběhla.</div></div>
      <div style={S.card}>
        <Field label="Co je špatně (nech prázdné, když je vše v pořádku)"><AreaIn value={text} onChange={setText} placeholder="např. rozsypaná mouka v uličce 3" /></Field>
        <div style={{ height: 10 }} />
        <PhotoIn value={photo} onChange={setPhoto} />
      </div>
      <Btn color={C.green} disabled={!!text.trim()} onClick={() => { ctx.act("inspect", photo ? "photo" : "none", { reason: area, note: "V pořádku", photo: photo || undefined }); ctx.toast("Zapsáno: v pořádku", "ok"); setArea(""); setText(""); setPhoto(""); }}>✓ Úsek je v pořádku</Btn>
      <Btn color={C.red} disabled={!text.trim()} onClick={() => { ctx.act("inspect", photo ? "photo" : "none", { reason: area, note: text.trim(), ref: "nedostatek", photo: photo || undefined }); ctx.toast("Nedostatek nahlášen vedení", "ok"); setArea(""); setText(""); setPhoto(""); }}>Nahlásit nedostatek</Btn>
      <Btn kind="ghost" onClick={() => setArea("")}>Zpět</Btn>
    </>
  );
  return (
    <>
      <div style={S.card}><div style={S.h2}>Obchůzka prodejny – dnes {new Set(today.map((a) => a.reason)).size}/{AREAS.length} úseků</div></div>
      {AREAS.map((ar) => {
        const a = lastOf(ar);
        const badOne = a && a.ref === "nedostatek";
        return (
          <button key={ar} onClick={() => { setArea(ar); setText(""); setPhoto(""); }} style={{ ...S.btn2, textAlign: "left", display: "flex", justifyContent: "space-between", alignItems: "center", background: a ? (badOne ? "#fdf4f5" : "#f1f9f4") : "#fff" }}>
            <span>{ar}</span>
            {a ? <span style={{ fontSize: 13, color: badOne ? C.red : C.green }}>{badOne ? "nedostatek" : "v pořádku"} · {hm(a.at)}</span> : <span style={{ fontSize: 13, color: C.sub }}>zkontrolovat</span>}
          </button>
        );
      })}
    </>
  );
}

/* ================================================================== */
/*  12  Hlášení závad                                                  */
/* ================================================================== */
function FaultScreen({ ctx }: { ctx: Ctx }) {
  const [eq, setEq] = useState("");
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState("");
  const list = ctx.snap.equipment;
  const mine = ctx.actions.filter((a) => a.type === "fault").slice(-15).reverse();
  const absHour = (ctx.day - 1) * 24 + new Date(nowMs()).getHours();
  return (
    <>
      <div style={S.card}>
        <Field label="Čeho se závada týká">
          <Pick value={eq} onChange={setEq} options={[{ value: "", label: "Jiné / obecná závada" }, ...list.map((e) => ({ value: e.id, label: `${e.name}${e.broken ? " – PORUCHA" : ""}` }))]} />
        </Field>
        <div style={{ height: 10 }} />
        <Field label="Popis závady"><AreaIn value={text} onChange={setText} placeholder="Co se stalo, od kdy, co to omezuje" /></Field>
        <div style={{ height: 10 }} />
        <PhotoIn value={photo} onChange={setPhoto} />
      </div>
      <Btn color={C.red} disabled={text.trim().length < 5} onClick={() => {
        const e = list.find((x) => x.id === eq);
        ctx.act("fault", photo ? "photo" : "none", { ref: eq || undefined, reason: e ? e.name : "Obecná závada", note: text.trim(), photo: photo || undefined });
        ctx.toast("Závada nahlášena vedení", "ok"); setText(""); setPhoto(""); setEq("");
      }}>Nahlásit závadu</Btn>
      <div style={S.card}>
        <div style={S.h2}>Stav vybavení</div>
        {list.length === 0 && <div style={S.small}>Seznam vybavení se nenačetl.</div>}
        {list.map((e) => (
          <div key={e.id} style={{ borderTop: `1px solid ${C.line}`, padding: "8px 0", marginTop: 8, display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span style={{ fontWeight: 600 }}>{e.name}{e.broken && e.fault ? <span style={{ display: "block", fontSize: 12, color: C.sub, fontWeight: 400 }}>{e.fault}</span> : null}</span>
            <span style={{ fontWeight: 800, color: e.broken ? C.red : C.green, textAlign: "right" }}>{e.broken ? (e.fixAt != null ? `opravuje ${e.fixBy || "servis"} · ${Math.max(0, e.fixAt - absHour)} h` : "PORUCHA") : "funguje"}</span>
          </div>
        ))}
      </div>
      {mine.length > 0 && (
        <div style={S.card}>
          <div style={S.h2}>Poslední hlášení</div>
          {mine.map((a) => (
            <div key={a.id} style={{ borderTop: `1px solid ${C.line}`, padding: "8px 0", marginTop: 8 }}>
              <div style={{ fontWeight: 700 }}>{a.reason}</div>
              <div style={S.small}>{a.note} · {a.byName} · {dateOfDay(ctx.start, a.day)} {hm(a.at)}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/* ================================================================== */
/*  13  Komunikace zaměstnanců s vedením                               */
/* ================================================================== */
function ChatScreen({ ctx, staff }: { ctx: Ctx; staff: Employee[] }) {
  const lead = isLead(ctx.role);
  const msgs = ctx.records.filter((r): r is TMsg => r.kind === "msg");
  const [thread, setThread] = useState(lead ? "" : ctx.user.id);
  const [text, setText] = useState("");
  const send = (th: string) => {
    const t = text.trim();
    if (!t) return;
    ctx.save({ id: uid(), kind: "msg", at: nowMs(), thread: th, from: ctx.user.id, fromName: ctx.user.name, text: t });
    // Zprávu zaměstnance dostane vedoucí i do pošty ve hře.
    if (!lead) ctx.act("msg", "none", { note: t });
    setText("");
  };
  const nameOf = (id: string) => (id === "all" ? "Všem zaměstnancům" : staff.find((e) => e.id === id)?.name || "Zaměstnanec");
  if (lead && !thread) {
    const threads = Array.from(new Set(msgs.map((m) => m.thread)));
    const others = staff.filter((e) => roleOf(e) !== "ved" && !threads.includes(e.id));
    return (
      <>
        <Btn onClick={() => setThread("all")}>📣 Zpráva všem zaměstnancům</Btn>
        {threads.filter((t) => t !== "all").map((t) => {
          const last = msgs.filter((m) => m.thread === t).slice(-1)[0];
          return (
            <button key={t} onClick={() => setThread(t)} style={{ ...S.btn2, textAlign: "left", padding: 12, minHeight: 64 }}>
              <div>{nameOf(t)}</div>
              <div style={{ ...S.small, fontWeight: 400 }}>{last ? `${last.fromName.split(" ")[0]}: ${last.text.slice(0, 60)}` : ""}</div>
            </button>
          );
        })}
        <div style={S.card}>
          <Field label="Napsat dalšímu zaměstnanci"><Pick value="" onChange={(v) => { if (v) setThread(v); }} options={[{ value: "", label: "Vyber zaměstnance…" }, ...others.map((e) => ({ value: e.id, label: e.name }))]} /></Field>
        </div>
      </>
    );
  }
  const shown = msgs.filter((m) => m.thread === thread || (!lead && m.thread === "all") || (lead && thread === "all" && m.thread === "all"));
  return (
    <>
      <div style={S.card}>
        <div style={S.h2}>{lead ? nameOf(thread) : "Vedení prodejny"}</div>
        {lead && <button onClick={() => setThread("")} style={{ background: "none", border: "none", color: C.blue, fontSize: 15, fontWeight: 700, padding: "6px 0", fontFamily: "inherit" }}>‹ Všechny konverzace</button>}
      </div>
      {shown.length === 0 && <Empty text="Zatím žádné zprávy." />}
      {shown.map((m) => {
        const me = m.from === ctx.user.id;
        return (
          <div key={m.id} style={{ alignSelf: me ? "flex-end" : "flex-start", maxWidth: "86%", background: me ? "#e8f0f9" : "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "8px 12px" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.sub }}>{m.thread === "all" ? "📣 " : ""}{me ? "Já" : m.fromName} · {hm(m.at)}</div>
            <div style={{ fontSize: 16, whiteSpace: "pre-wrap" }}>{m.text}</div>
          </div>
        );
      })}
      <div style={S.card}>
        <AreaIn value={text} onChange={setText} placeholder={lead ? "Napiš zprávu…" : "Napiš vedení…"} />
        <div style={{ height: 8 }} />
        <Btn disabled={!text.trim()} onClick={() => send(thread)} style={{ width: "100%" }}>Odeslat</Btn>
      </div>
    </>
  );
}

/* ================================================================== */
/*  14  Úkoly – přidělení a potvrzení                                  */
/* ================================================================== */
const TASK_STATE: Record<TTask["state"], { text: string; bg: string; fg: string }> = {
  open: { text: "ČEKÁ", bg: "#e5e9ee", fg: "#17202b" },
  confirmed: { text: "JEN POTVRZENO", bg: "#fff6d6", fg: "#6b4600" },
  done: { text: "PROVEDENO", bg: "#e6f4ec", fg: "#14603a" },
};
function TasksScreen({ ctx, staff }: { ctx: Ctx; staff: Employee[] }) {
  const lead = isLead(ctx.role);
  const all = ctx.records.filter((r): r is TTask => r.kind === "task").slice().reverse();
  const mine = all.filter((t) => t.assignee === ctx.user.id || t.assignee === "all");
  const [tab, setTab] = useState<"mine" | "team">("mine");
  const [openId, setOpenId] = useState("");
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [who, setWho] = useState("all");
  const [prod, setProd] = useState("");
  const [needScan, setNeedScan] = useState(false);
  const [photo, setPhoto] = useState("");
  const open = all.find((t) => t.id === openId) || null;
  const openProduct = open && open.productId ? ctx.products.find((p) => p.id === open.productId) || null : null;
  const ok = useVerify(ctx, openProduct, null);
  const gameTasks = ctx.snap.stockTasks.filter((t) => t.employeeId === ctx.user.id);
  const nameOf = (id: string) => (id === "all" ? "Všichni" : staff.find((e) => e.id === id)?.name || "?");

  const finish = (t: TTask, proof: Proof) => {
    const state: TTask["state"] = proof === "none" ? "confirmed" : "done";
    ctx.save({ ...t, at: nowMs(), state, proof, doneBy: ctx.user.id, doneName: ctx.user.name, doneAt: nowMs() });
    ctx.act("task", proof, { ref: t.id, note: t.title, reason: state === "done" ? "provedeno" : "potvrzeno", productId: t.productId, productName: openProduct?.name, photo: proof === "photo" ? photo : undefined });
    ctx.toast(state === "done" ? "Úkol proveden a doložen" : "Úkol potvrzen (bez důkazu)", "ok");
    setOpenId(""); setPhoto("");
  };

  if (open) return (
    <>
      <div style={S.card}>
        <div style={{ fontSize: 19, fontWeight: 800 }}>{open.title}</div>
        {open.note && <div style={{ fontSize: 15, marginTop: 6 }}>{open.note}</div>}
        <div style={{ ...S.small, marginTop: 6 }}>Zadal(a) {open.createdName} · pro: {nameOf(open.assignee)}</div>
        <div style={{ marginTop: 8 }}><Pill {...TASK_STATE[open.state]} />{open.doneName ? <span style={S.small}> · {open.doneName} {open.doneAt ? hm(open.doneAt) : ""}</span> : null}</div>
      </div>
      {openProduct && <ProductCard p={openProduct} day={ctx.day} />}
      {open.state !== "done" && (open.assignee === ctx.user.id || open.assignee === "all" || lead) && (
        <>
          {openProduct && <VerifyNote ok={ok} />}
          {!openProduct && <div style={S.card}><PhotoIn value={photo} onChange={setPhoto} /></div>}
          {openProduct && ok && <Btn color={C.green} onClick={() => finish(open, "scan")}>✓ Provedeno (ověřeno skenem)</Btn>}
          {!openProduct && photo && <Btn color={C.green} onClick={() => finish(open, "photo")}>✓ Provedeno (doloženo fotkou)</Btn>}
          {open.needScan && !ok
            ? <div style={{ ...S.card, color: C.amber, fontWeight: 700 }}>Tento úkol jde uzavřít jen po naskenování zboží.</div>
            : open.state === "open" && !(openProduct && ok) && !(!openProduct && photo) && <Btn kind="ghost" onClick={() => finish(open, "none")}>Jen potvrdit (bez důkazu)</Btn>}
        </>
      )}
      <Btn kind="ghost" onClick={() => { setOpenId(""); setPhoto(""); }}>Zpět</Btn>
    </>
  );

  if (adding) return (
    <>
      <div style={S.card}>
        <Field label="Co je potřeba udělat"><TextIn value={title} onChange={setTitle} placeholder="např. Doplnit mléko v chlaďáku" /></Field>
        <div style={{ height: 10 }} />
        <Field label="Podrobnosti"><AreaIn value={note} onChange={setNote} /></Field>
        <div style={{ height: 10 }} />
        <Field label="Komu"><Pick value={who} onChange={setWho} options={[{ value: "all", label: "Všem na směně" }, ...staff.filter((e) => roleOf(e) !== "ved").map((e) => ({ value: e.id, label: `${e.name} (${ROLE_LABEL[roleOf(e)].toLowerCase()})` }))]} /></Field>
        <div style={{ height: 10 }} />
        <Field label="Týká se zboží (nepovinné)"><Pick value={prod} onChange={(v) => { setProd(v); if (!v) setNeedScan(false); }} options={[{ value: "", label: "— žádné —" }, ...ctx.products.map((p) => ({ value: p.id, label: p.name }))]} /></Field>
        {prod && (
          <button onClick={() => setNeedScan(!needScan)} style={{ ...S.btn2, width: "100%", marginTop: 10, textAlign: "left", display: "flex", gap: 10, alignItems: "center" }}>
            <span style={{ width: 28, height: 28, borderRadius: 6, border: `2px solid ${needScan ? C.blue : C.line}`, background: needScan ? C.blue : "#fff", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}>{needScan ? "✓" : ""}</span>
            Vyžadovat sken zboží (nejde jen odkliknout)
          </button>
        )}
      </div>
      <Btn disabled={title.trim().length < 3} onClick={() => {
        ctx.save({ id: uid(), kind: "task", at: nowMs(), title: title.trim(), note: note.trim() || undefined, assignee: who, createdBy: ctx.user.id, createdName: ctx.user.name, productId: prod || undefined, needScan, state: "open" });
        ctx.toast("Úkol přidělen", "ok"); setAdding(false); setTitle(""); setNote(""); setProd(""); setNeedScan(false);
      }}>Přidělit úkol</Btn>
      <Btn kind="ghost" onClick={() => setAdding(false)}>Zrušit</Btn>
    </>
  );

  const list = tab === "mine" ? mine : all;
  return (
    <>
      {lead && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Btn kind={tab === "mine" ? "primary" : "ghost"} onClick={() => setTab("mine")}>Moje</Btn>
          <Btn kind={tab === "team" ? "primary" : "ghost"} onClick={() => setTab("team")}>Celý tým ({all.length})</Btn>
        </div>
      )}
      {lead && <Btn onClick={() => setAdding(true)}>+ Přidělit nový úkol</Btn>}
      {tab === "mine" && gameTasks.map((t) => (
        <div key={t.id} style={{ ...S.card, borderColor: C.blue }}>
          <div style={{ fontWeight: 700 }}>Doplnit: {ctx.products.find((p) => p.id === t.productId)?.name || "zboží"}</div>
          <div style={S.small}>{t.qty ? `${t.qty} ks · ` : ""}Úkol od vedoucího z plánu doplňování – právě probíhá</div>
        </div>
      ))}
      {list.length === 0 && gameTasks.length === 0 && <Empty text={tab === "mine" ? "Nemáš žádné úkoly." : "Tým nemá žádné úkoly."} />}
      {list.map((t) => (
        <button key={t.id} onClick={() => setOpenId(t.id)} style={{ ...S.btn2, textAlign: "left", padding: 12, minHeight: 68 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
            <span>{t.title}</span><Pill {...TASK_STATE[t.state]} />
          </div>
          <div style={{ ...S.small, fontWeight: 400 }}>{tab === "team" ? `${nameOf(t.assignee)} · ` : ""}{t.needScan ? "vyžaduje sken · " : ""}{t.doneName ? `${t.doneName} ${t.doneAt ? hm(t.doneAt) : ""}${t.proof && t.proof !== "none" ? ` · ${PROOF_INFO[t.proof].text.toLowerCase()}` : ""}` : `od ${t.createdName}`}</div>
        </button>
      ))}
    </>
  );
}

/* ================================================================== */
/*  15  Docházka a směny                                               */
/* ================================================================== */
const CLOCK_STEPS = ["Příchod", "Začátek pauzy", "Konec pauzy", "Odchod"];
function ShiftsScreen({ ctx, staff }: { ctx: Ctx; staff: Employee[] }) {
  const lead = isLead(ctx.role);
  const [tab, setTab] = useState<"me" | "team">("me");
  const planOf = (d: number): Shift[] => dayShifts(arr<Shift>(ctx.snap.dayPlans[String(d)] ?? ctx.snap.plan), ctx.start, d);
  const myPunch = ctx.actions.filter((a) => a.type === "clock" && a.day === ctx.day && a.by === ctx.user.id);
  const lastStep = myPunch.length ? myPunch[myPunch.length - 1].reason || "" : "";
  // Co jde čipnout teď: po příchodu pauza nebo odchod, v pauze jen její konec…
  const allowed = lastStep === "" || lastStep === "Odchod" ? ["Příchod"] : lastStep === "Začátek pauzy" ? ["Konec pauzy"] : ["Začátek pauzy", "Odchod"];
  const week = Array.from({ length: 7 }, (_, i) => ctx.day + i).map((d) => ({ d, shifts: planOf(d).filter((s) => s.members.some((m) => m.employeeId === ctx.user.id)) }));
  const nameOf = (id: string) => staff.find((e) => e.id === id)?.name || "?";

  return (
    <>
      {lead && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Btn kind={tab === "me" ? "primary" : "ghost"} onClick={() => setTab("me")}>Moje docházka</Btn>
          <Btn kind={tab === "team" ? "primary" : "ghost"} onClick={() => setTab("team")}>Dnešní směny</Btn>
        </div>
      )}
      {tab === "me" ? (
        <>
          <div style={S.card}>
            <div style={S.h2}>Čipování · {dateOfDay(ctx.start, ctx.day)}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 10 }}>
              {CLOCK_STEPS.map((s) => (
                <Btn key={s} kind={allowed.includes(s) ? "primary" : "ghost"} disabled={!allowed.includes(s)} color={s === "Odchod" ? C.red : s === "Příchod" ? C.green : undefined}
                  onClick={() => { ctx.act("clock", "count", { reason: s }); ctx.toast(`${s} ${hm(nowMs())}`, "ok"); }}>{s}</Btn>
              ))}
            </div>
            {myPunch.length > 0 && <div style={{ ...S.small, marginTop: 10 }}>{myPunch.map((a) => `${a.reason} ${hm(a.at)}`).join(" · ")}</div>}
          </div>
          <div style={S.card}>
            <div style={S.h2}>Moje směny – 7 dní</div>
            {week.map(({ d, shifts }) => (
              <div key={d} style={{ borderTop: `1px solid ${C.line}`, padding: "8px 0", marginTop: 8, display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontWeight: 700 }}>{d === ctx.day ? "Dnes" : dateOfDay(ctx.start, d)}</span>
                <span style={{ textAlign: "right", color: shifts.length ? C.ink : C.sub }}>
                  {shifts.length ? shifts.map((s) => { const m = s.members.find((x) => x.employeeId === ctx.user.id); return `${s.name} ${m?.from || posStart(s.start, m?.position)}–${m?.to || posEnd(s, m?.position)}${m ? ` · ${m.position}` : ""}`; }).join(", ") : "volno"}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : (
        planOf(ctx.day).map((s) => (
          <div key={s.id} style={S.card}>
            <div style={S.h2}>{s.name} · {s.start}–{s.end}</div>
            {s.members.length === 0 && <div style={S.small}>Nikdo není ve směně.</div>}
            {s.members.map((m) => {
              const punches = ctx.actions.filter((a) => a.type === "clock" && a.day === ctx.day && a.by === m.employeeId);
              const e = staff.find((x) => x.id === m.employeeId);
              return (
                <div key={m.employeeId} style={{ borderTop: `1px solid ${C.line}`, padding: "8px 0", marginTop: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontWeight: 700 }}>{nameOf(m.employeeId)}</span>
                    <span style={{ fontSize: 13, color: C.sub }}>{m.from || posStart(s.start, m.position)}–{m.to || posEnd(s, m.position)}</span>
                  </div>
                  <div style={S.small}>{m.position}{e && e.status !== "Aktivní" ? ` · ${e.status.toLowerCase()}` : ""}</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: punches.length ? C.green : C.amber }}>{punches.length ? punches.map((a) => `${a.reason} ${hm(a.at)}`).join(" · ") : "bez čipnutí v terminálu"}</div>
                </div>
              );
            })}
          </div>
        ))
      )}
    </>
  );
}

/* ================================================================== */
/*  16  Výsledky zaměstnanců  +  přehled činností pro vedení           */
/* ================================================================== */
// Úkony, u kterých má smysl hlídat, jestli byly doložené (sken / počet / foto), nebo jen odkliknuté.
const VERIFIABLE: ActType[] = ["price", "restock", "count", "writeoff", "expiry", "receive", "issue", "bake", "check", "inspect", "task", "rescue"];
function statsOf(list: TAction[]) {
  const work = list.filter((a) => VERIFIABLE.includes(a.type));
  const proven = work.filter((a) => a.proof !== "none").length;
  const by: Partial<Record<ActType, number>> = {};
  list.forEach((a) => { by[a.type] = (by[a.type] || 0) + 1; });
  return { total: work.length, proven, confirmed: work.length - proven, share: work.length ? Math.round((proven / work.length) * 100) : 0, by };
}
function ResultsScreen({ ctx, staff }: { ctx: Ctx; staff: Employee[] }) {
  const lead = isLead(ctx.role);
  const [range, setRange] = useState<1 | 7>(1);
  const [who, setWho] = useState(lead ? "" : ctx.user.id);
  const inRange = ctx.actions.filter((a) => a.day > ctx.day - range);
  const ids = Array.from(new Set(inRange.map((a) => a.by)));
  const nameOf = (id: string) => staff.find((e) => e.id === id)?.name || inRange.find((a) => a.by === id)?.byName || "?";
  const card = (id: string, big: boolean) => {
    const s = statsOf(inRange.filter((a) => a.by === id));
    return (
      <div key={id} style={S.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <div style={S.h2}>{nameOf(id)}</div>
          <Pill text={`${s.share} % doloženo`} bg={s.share >= 70 ? "#e6f4ec" : s.share >= 40 ? "#fff6d6" : "#fdecef"} fg={s.share >= 70 ? "#14603a" : s.share >= 40 ? "#6b4600" : "#8f0c21"} />
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          {[["Úkonů", s.total, C.ink], ["Provedeno", s.proven, C.green], ["Jen potvrzeno", s.confirmed, C.amber]].map(([l, v, col]) => (
            <div key={String(l)} style={{ flex: 1, background: "#f2f4f6", borderRadius: 8, padding: "6px 8px" }}>
              <div style={{ fontSize: 12, color: C.sub }}>{l}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: String(col) }}>{v}</div>
            </div>
          ))}
        </div>
        {big && (
          <div style={{ marginTop: 10 }}>
            {(Object.keys(s.by) as ActType[]).sort((a, b) => (s.by[b] || 0) - (s.by[a] || 0)).map((t) => (
              <div key={t} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", borderTop: `1px solid ${C.line}`, fontSize: 15 }}>
                <span>{ACT_LABEL[t]}</span><strong>{s.by[t]}×</strong>
              </div>
            ))}
            {s.total === 0 && <div style={S.small}>V tomto období žádné úkony.</div>}
          </div>
        )}
        {!big && <button onClick={() => setWho(id)} style={{ background: "none", border: "none", color: C.blue, fontSize: 15, fontWeight: 700, padding: "8px 0 0", fontFamily: "inherit" }}>Podrobnosti ›</button>}
      </div>
    );
  };
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <Btn kind={range === 1 ? "primary" : "ghost"} onClick={() => setRange(1)}>Dnes</Btn>
        <Btn kind={range === 7 ? "primary" : "ghost"} onClick={() => setRange(7)}>7 dní</Btn>
      </div>
      {who ? (
        <>
          {card(who, true)}
          {lead && <Btn kind="ghost" onClick={() => setWho("")}>‹ Celý tým</Btn>}
        </>
      ) : (
        <>
          {ids.length === 0 && <Empty text="V tomto období nikdo nic nezapsal." />}
          {ids.sort((a, b) => statsOf(inRange.filter((x) => x.by === b)).total - statsOf(inRange.filter((x) => x.by === a)).total).map((id) => card(id, false))}
        </>
      )}
    </>
  );
}

function describe(a: TAction) {
  if (a.type === "recall") return `${a.productName || ""} · staženo z prodeje${a.qty != null ? ` ${a.qty} ks` : ""}${a.reason ? ` (šarže ${a.reason})` : ""}`;
  const q = a.qty != null ? ` · ${a.qty}${a.type === "discount" ? " %" : a.type === "check" ? " °C" : a.type === "price" ? " Kč" : " ks"}` : "";
  switch (a.type) {
    case "count": return `${a.productName} · regál ${a.qty}, sklad ${a.qty2}${a.note ? ` (${a.note})` : ""}`;
    case "receive": return `${a.productName} · přijato ${a.qty} ks${a.qty2 ? `, poškozeno ${a.qty2}` : ""}${a.note ? ` · ${a.note}` : ""}`;
    case "clock": return a.reason || "";
    case "check": case "msg": return a.note || "";
    case "task": return `${a.note} – ${a.reason}`;
    case "fault": case "inspect": return `${a.reason}: ${a.note}`;
    case "rescue": return `${a.productName || ""} · ${a.qty ?? 0} ks do tašek`;
    case "cash": return a.qty ? `${a.qty > 0 ? "přebytek +" : "manko −"}${Math.abs(a.qty)} Kč${a.note ? ` · ${a.note}` : ""}` : `zásuvka sedí${a.note ? ` · ${a.note}` : ""}`;
    case "handover": return a.note || "";
    case "label": return `${a.productName || ""} · nová cenovka ${kc(a.qty ?? 0)}${a.note ? ` (${a.note})` : ""}`;
    case "gap": return `${a.productName || ""} · mezera v regálu${a.qty ? `, chybí ${a.qty} ks` : ""}`;
    case "order": return `${a.productName || ""} · do košíku objednávky`;
    case "send": return `${a.productName || ""} · poslán(a) doplnit${a.note ? ` ${a.note}` : ""}`;
    case "pallet": return `${a.note || "paleta"} · rozvoz`;
    case "aptzas": return `${a.reason || "aptzas"} · zadán do regálu aptzasu`;
    case "aptcount": return a.ref === "all" ? "celý regál aptzasu · přepočet" : `${a.productName || ""} · přepočet v regálu aptzasu${a.qty != null ? ` – napočítáno ${a.qty} ks` : ""}`;
    default: return `${a.productName || ""}${q}${a.reason ? ` · ${a.reason}` : ""}${a.note ? ` · ${a.note}` : ""}`;
  }
}
function ActivityScreen({ ctx }: { ctx: Ctx }) {
  const [who, setWho] = useState("");
  const [only, setOnly] = useState<"" | "none" | "proven">("");
  const [photo, setPhoto] = useState("");
  const people = Array.from(new Map(ctx.actions.map((a) => [a.by, a.byName])).entries());
  const applied = new Set(ctx.snap.applied);
  const list = ctx.actions.filter((a) => a.type !== "scan" && (!who || a.by === who) && (!only || (only === "none" ? a.proof === "none" && VERIFIABLE.includes(a.type) : a.proof !== "none"))).slice(-150).reverse();
  return (
    <>
      <div style={S.card}>
        <Pick value={who} onChange={setWho} options={[{ value: "", label: "Všichni zaměstnanci" }, ...people.map(([id, name]) => ({ value: id, label: name }))]} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginTop: 8 }}>
          <Btn kind={only === "" ? "primary" : "ghost"} onClick={() => setOnly("")} style={{ fontSize: 14, padding: "0 6px" }}>Vše</Btn>
          <Btn kind={only === "proven" ? "primary" : "ghost"} onClick={() => setOnly("proven")} style={{ fontSize: 14, padding: "0 6px" }}>Provedeno</Btn>
          <Btn kind={only === "none" ? "primary" : "ghost"} onClick={() => setOnly("none")} style={{ fontSize: 14, padding: "0 6px" }}>Jen potvrz.</Btn>
        </div>
      </div>
      {photo && (
        <div onClick={() => setPhoto("")} style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,.85)", zIndex: 40, display: "flex", alignItems: "center", justifyContent: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo} alt="Fotka k úkonu" style={{ maxWidth: "94%", borderRadius: 8 }} />
        </div>
      )}
      {list.length === 0 && <Empty text="Žádné záznamy." />}
      {list.map((a) => (
        <div key={a.id} style={S.card}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
            <strong style={{ fontSize: 16 }}>{ACT_LABEL[a.type]}</strong>
            {VERIFIABLE.includes(a.type) ? <ProofPill proof={a.proof} /> : null}
          </div>
          <div style={{ fontSize: 15, marginTop: 4 }}>{describe(a)}</div>
          <div style={{ ...S.small, marginTop: 4 }}>
            {a.byName} ({ROLE_LABEL[a.role].toLowerCase()}) · {a.day === ctx.day ? "dnes" : dateOfDay(ctx.start, a.day)} {hm(a.at)}
            {a.sim ? " · práce na směně" : STOCK_TYPES.concat(["recall", "missing", "fault", "inspect", "msg", "price", "gap", "label", "order", "send", "pallet", "aptzas", "aptcount"]).includes(a.type) ? ` · ${applied.has(a.id) ? "zapsáno ve hře" : "čeká na zpracování hrou"}` : ""}
          </div>
          {a.photo && <button onClick={() => setPhoto(a.photo || "")} style={{ ...S.btn2, minHeight: 40, marginTop: 8, fontSize: 14 }}>📷 Zobrazit fotku</button>}
        </div>
      ))}
    </>
  );
}

/* ================================================================== */
/*  17  Kde to je? – zboží na mapě prodejny                            */
/* ================================================================== */
// Rozložení prodejny staví hráč v Obchodě (klíč sms-store-layout-v1). Terminál ho jen čte.
type MRoom = { id: string; kind: string; name: string; x: number; y: number; w: number; d: number };
type MDil = { label: string; ids: string[] };
type MFix = { id: string; kind: string; name: string; x: number; y: number; w: number; d: number; dily?: MDil[]; osa?: string };
type MLayout = { rooms: MRoom[]; fixtures: MFix[] };
const asLayout = (x: unknown): MLayout | null => {
  const l = x as MLayout | null;
  return l && typeof l === "object" && Array.isArray(l.rooms) && Array.isArray(l.fixtures) ? l : null;
};
// Které kategorie patří na které vybavení (stejně jako v StoreMap.tsx).
const FIX_CATS: Record<string, string[]> = { mopro: ["MOPRO"], maso: ["MASO"], oz: ["Ovoce a zelenina"], akce: ["Akční zboží"], mrazak: ["TIKO"], pecivo: ["Pečivo"] };
const ROOM_COL: Record<string, string> = { plocha: "#f2ede3", vestibul: "#e3e8ef", sklad: "#e5dfd2", pucko: "#dcd4c4", rampa: "#cdcdcd", pekarna: "#f5e2c6", tomra: "#dbe7f1", zazemi: "#e3eedf", kancelar: "#ebe4f3" };
type Spot = { fix: MFix; dil?: string };
function locate(l: MLayout, p: Product): { shelf: Spot | null; store: Spot | null } {
  const inDil = l.fixtures.find((f) => (f.dily ?? []).some((d) => d.ids.includes(p.id)));
  const assigned = new Set(l.fixtures.flatMap((f) => (f.dily ?? []).flatMap((d) => d.ids)));
  let shelf: Spot | null = inDil ? { fix: inDil, dil: (inDil.dily ?? []).find((d) => d.ids.includes(p.id))?.label } : null;
  if (!shelf && !assigned.has(p.id)) {
    const f = l.fixtures.find((x) => (p.promo ? x.kind === "akce" && (x.osa ?? "troso") === (p.osa?.axis ?? "troso") : (FIX_CATS[x.kind] ?? []).includes(p.category)));
    if (f) shelf = { fix: f };
  }
  // Zásoba: maso a MOPRO v chladicím boxu, TIKO a pečivo v mrazáku pekárny, ostatní ve skladovém regálu.
  const storeKind = p.category === "MOPRO" || p.category === "MASO" ? "chladbox" : p.category === "TIKO" || p.category === "Pečivo" ? "mrazak" : "skladregal";
  const sf = l.fixtures.find((x) => x.kind === storeKind);
  return { shelf, store: sf ? { fix: sf } : null };
}
function MiniMap({ l, hi, hi2 }: { l: MLayout; hi?: string; hi2?: string }) {
  const W = Math.max(40, ...l.rooms.map((r) => r.x + r.w), ...l.fixtures.map((f) => f.x + f.w)) + 1;
  const D = Math.max(30, ...l.rooms.map((r) => r.y + r.d), ...l.fixtures.map((f) => f.y + f.d)) + 1;
  return (
    <svg viewBox={`-0.5 -0.5 ${W} ${D}`} style={{ width: "100%", background: "#fff", borderRadius: 8, border: `1px solid ${C.line}`, display: "block" }} role="img" aria-label="Mapa prodejny">
      {l.rooms.map((r) => <rect key={r.id} x={r.x} y={r.y} width={r.w} height={r.d} fill={ROOM_COL[r.kind] || "#eee"} stroke="#9aa7b5" strokeWidth={0.15} />)}
      {l.fixtures.filter((f) => f.kind !== "kamion").map((f) => {
        const on = f.id === hi, on2 = f.id === hi2;
        return <rect key={f.id} x={f.x} y={f.y} width={Math.max(0.4, f.w)} height={Math.max(0.4, f.d)} fill={on ? C.red : on2 ? C.blue : "#b8bfca"} stroke={on || on2 ? "#000" : "none"} strokeWidth={0.25} />;
      })}
      {l.rooms.map((r) => <text key={`t-${r.id}`} x={r.x + 0.6} y={r.y + 1.6} fontSize={1.3} fill="#475569">{r.name}</text>)}
    </svg>
  );
}
function WhereScreen({ ctx }: { ctx: Ctx }) {
  const [id, setId] = useState<string | null>(ctx.focus);
  const p = id ? ctx.products.find((x) => x.id === id) || null : null;
  const l = asLayout(ctx.snap.layout);
  const loc = p && l ? locate(l, p) : null;
  return (
    <>
      <ProductFinder ctx={ctx} onPick={(x) => { setId(x.id); ctx.setFocus(x.id); }} />
      {!p && <Empty text="Naskenuj nebo vyhledej zboží – ukážu, kde ho najdeš na prodejně a ve skladu." />}
      {p && (
        <>
          <div style={S.card}>
            <div style={{ fontSize: 19, fontWeight: 800 }}>{p.name}</div>
            <div style={S.small}>{p.category}</div>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <div style={{ flex: 1, background: "#fdecef", borderRadius: 8, padding: "6px 8px" }}>
                <div style={{ fontSize: 12, color: "#8f0c21" }}>■ Na prodejně</div>
                <div style={{ fontSize: 15, fontWeight: 800 }}>{loc?.shelf ? `${loc.shelf.fix.name}${loc.shelf.dil ? ` · ${loc.shelf.dil}` : ""}` : "nezařazeno"}</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: p.shelf === 0 ? C.red : C.ink }}>{p.shelf} ks</div>
              </div>
              <div style={{ flex: 1, background: "#e8f0f9", borderRadius: 8, padding: "6px 8px" }}>
                <div style={{ fontSize: 12, color: "#0050aa" }}>■ Zásoba</div>
                <div style={{ fontSize: 15, fontWeight: 800 }}>{loc?.store ? loc.store.fix.name : "sklad"}</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: p.warehouse === 0 ? C.red : C.ink }}>{p.warehouse} ks{p.ordered ? ` · na cestě ${p.ordered}` : ""}</div>
              </div>
            </div>
          </div>
          {l ? <MiniMap l={l} hi={loc?.shelf?.fix.id} hi2={loc?.store?.fix.id} /> : <Empty text="Mapa prodejny se ještě nenačetla. Otevři ve hře Obchod." />}
          {l && !loc?.shelf && <div style={{ ...S.small, padding: "0 2px" }}>Zboží zatím není v žádném dílu regálu. Přiřadíš ho ve hře: Obchod → stavěcí režim → regál → díly.</div>}
          {can(ctx.role, "restock") && p.shelf < p.max && p.warehouse > 0 && <Btn kind="ghost" onClick={() => ctx.go("restock")}>Doplnit ze skladu</Btn>}
        </>
      )}
    </>
  );
}

/* ================================================================== */
/*  18  Mezery v regálu – projdi úsek, Zebra pošle lidi doplnit       */
/* ================================================================== */
function GapsScreen({ ctx }: { ctx: Ctx }) {
  const cats = Array.from(new Set(ctx.products.filter((x) => !isBake(x) && x.id !== "rescue-oz").map((x) => x.category)));
  const [cat, setCat] = useState(cats[0] || "");
  const [picked, setPicked] = useState<string[]>([]);
  const list = ctx.products.filter((x) => x.category === cat && x.id !== "rescue-oz").sort((a, b) => a.shelf / Math.max(1, a.max) - b.shelf / Math.max(1, b.max));
  const sentToday = new Set(ctx.actions.filter((a) => a.type === "gap" && a.day === ctx.day).map((a) => a.productId));
  const working = new Set(ctx.snap.stockTasks.map((t) => t.productId));
  useEffect(() => { setPicked(list.filter((x) => x.shelf <= x.min && !working.has(x.id)).map((x) => x.id)); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cat]);
  const toggle = (id: string) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const send = () => {
    const items = ctx.products.filter((x) => picked.includes(x.id));
    items.forEach((x) => ctx.act("gap", "scan", { ...pInfo(x), qty: Math.max(0, x.max - x.shelf), reason: cat }));
    const noStock = items.filter((x) => x.warehouse === 0).length;
    ctx.toast(`Posláno ${items.length} mezer${noStock ? ` (${noStock} není ve skladu)` : ""}`, "ok");
    setPicked([]);
  };
  return (
    <>
      <div style={S.card}>
        <div style={S.h2}>Úsek</div>
        <div style={{ marginTop: 8 }}><Pick value={cat} onChange={setCat} options={cats.map((c) => ({ value: c, label: c }))} /></div>
        <div style={{ ...S.small, marginTop: 8 }}>Projdi regál a označ mezery. Kódem zboží ho přidáš rovnou. Úkoly na doplnění dostanou volní lidé na směně.</div>
      </div>
      <ProductFinder ctx={ctx} onPick={(x) => { if (x.category !== cat) setCat(x.category); setPicked((l) => (l.includes(x.id) ? l : [...l, x.id])); }} />
      <Btn disabled={!picked.length} onClick={send}>Vytvořit úkoly na doplnění ({picked.length})</Btn>
      <div style={S.card}>
        {list.length === 0 && <div style={S.small}>V tomto úseku není zboží.</div>}
        {list.map((x) => {
          const on = picked.includes(x.id);
          const state = working.has(x.id) ? "doplňuje se" : sentToday.has(x.id) ? "nahlášeno" : x.shelf === 0 ? "PRÁZDNÉ" : x.shelf <= x.min ? "dochází" : "ok";
          const col = state === "PRÁZDNÉ" ? C.red : state === "dochází" ? C.amber : state === "ok" ? C.green : C.blue;
          return (
            <button key={x.id} onClick={() => toggle(x.id)} style={{ ...S.btn2, width: "100%", marginTop: 8, textAlign: "left", display: "flex", gap: 10, alignItems: "center", fontWeight: 600, background: on ? "#e8f0f9" : "#fff", borderColor: on ? C.blue : C.line }}>
              <span style={{ width: 26, height: 26, borderRadius: 6, border: `2px solid ${on ? C.blue : C.line}`, background: on ? C.blue : "#fff", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{on ? "✓" : ""}</span>
              <span style={{ flex: 1 }}>{x.name}<span style={{ display: "block", fontSize: 12, color: C.sub, fontWeight: 400 }}>regál {x.shelf}/{x.max} · sklad {x.warehouse}</span></span>
              <span style={{ fontSize: 13, fontWeight: 800, color: col }}>{state}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

/* ================================================================== */
/*  19  Historie položky – prodeje, dodávky, odpisy, návrh objednávky */
/* ================================================================== */
function HistoryScreen({ ctx }: { ctx: Ctx }) {
  const [id, setId] = useState<string | null>(ctx.focus);
  const p = id ? ctx.products.find((x) => x.id === id) || null : null;
  const days = Array.from({ length: 7 }, (_, i) => ctx.day - 6 + i);
  const sold = days.map((d) => (p ? ctx.snap.sales[String(d)]?.[p.id] ?? 0 : 0));
  const known = days.filter((d) => ctx.snap.sales[String(d)] && d < ctx.day);
  const avg = p && known.length ? known.reduce((n, d) => n + (ctx.snap.sales[String(d)]?.[p.id] ?? 0), 0) / known.length : p ? p.perHour * 14 : 0;
  const mine = p ? ctx.actions.filter((a) => a.productId === p.id && a.day > ctx.day - 7) : [];
  const lastIn = p ? ctx.actions.filter((a) => a.productId === p.id && a.type === "receive").slice(-1)[0] : undefined;
  const wo = mine.filter((a) => a.type === "writeoff");
  const woQty = wo.reduce((n, a) => n + (a.qty ?? 0), 0);
  const restocks = mine.filter((a) => a.type === "restock" || a.type === "bake");
  const max = Math.max(1, ...sold);
  // Doporučená objednávka: na 3 dny prodeje + minimum na regále, minus co je v prodejně a na cestě.
  // Co se odepsalo jako prošlé / zkažené (ne za centrálou), se zjevně neprodá – návrh se o to zmenší (jako ve hře).
  const wasted = p && p.shelfLife <= 14 && !isBake(p) ? wo.filter((a) => a.ref !== "central" && (a.reason === "Prošlé" || a.reason === "Zkažené / plíseň")).reduce((n, a) => n + (a.qty ?? 0), 0) : 0;
  const rec = p ? Math.max(0, Math.ceil(avg * 3 + p.min - wasted * 0.7 - (p.shelf + p.warehouse + (p.ordered || 0)))) : 0;
  const absHour = (ctx.day - 1) * 24 + new Date(nowMs()).getHours();
  return (
    <>
      <ProductFinder ctx={ctx} onPick={(x) => { setId(x.id); ctx.setFocus(x.id); }} />
      {!p && <Empty text="Naskenuj zboží – uvidíš prodeje za týden, dodávky, odpisy a kolik objednat." />}
      {p && (
        <>
          <ProductCard p={p} day={ctx.day} />
          <div style={S.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <div style={S.h2}>Prodej za 7 dní</div>
              <span style={{ fontWeight: 800 }}>{sold.reduce((a, b) => a + b, 0)} ks</span>
            </div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 90, marginTop: 10 }}>
              {days.map((d, i) => (
                <div key={d} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                  <span style={{ fontSize: 11, fontWeight: 700 }}>{sold[i] || ""}</span>
                  <div style={{ width: "100%", height: Math.max(2, Math.round((sold[i] / max) * 60)), background: d === ctx.day ? "#a9c3e0" : C.blue, borderRadius: 3 }} />
                  <span style={{ fontSize: 10, color: C.sub }}>{d === ctx.day ? "dnes" : dateOfDay(ctx.start, d).split(" ")[0]}</span>
                </div>
              ))}
            </div>
            <div style={{ ...S.small, marginTop: 8 }}>{known.length ? `Průměrně ${Math.round(avg * 10) / 10} ks za den` : "Prodeje se teprve začínají zapisovat – zatím odhad podle běžného prodeje."}</div>
          </div>
          <div style={S.card}>
            {[
              ["Poslední dodávka", lastIn ? `${dateOfDay(ctx.start, lastIn.day)} ${hm(lastIn.at)} · ${lastIn.qty ?? 0} ks${lastIn.qty2 ? ` (poškozeno ${lastIn.qty2})` : ""}` : "za poslední dny žádná"],
              ["Další dodávka", p.ordered ? `${p.ordered} ks${p.orderAt != null ? ` · za ${Math.max(0, p.orderAt - absHour)} h` : ""}` : "nic objednáno"],
              ["Doplněno na regál (7 dní)", `${restocks.length}× · ${restocks.reduce((n, a) => n + (a.qty ?? 0), 0)} ks`],
              ["Odpisy (7 dní)", woQty ? `${woQty} ks · ${Array.from(new Set(wo.map((a) => a.reason || "jiné"))).join(", ")}` : "žádné"],
            ].map(([l, v]) => (
              <div key={l} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "7px 0", borderTop: `1px solid ${C.line}`, fontSize: 15 }}>
                <span style={{ color: C.sub }}>{l}</span><strong style={{ textAlign: "right" }}>{v}</strong>
              </div>
            ))}
          </div>
          <div style={{ ...S.card, borderColor: rec ? C.amber : "#9fd4b5", background: rec ? "#fffcf0" : "#f1f9f4" }}>
            <div style={S.h2}>{p.promo ? "Akční zboží – neobjednává se" : rec ? `Doporučeno objednat: ${rec} ks` : "Objednávat není potřeba"}</div>
            <div style={S.small}>{p.promo ? `Akce ${p.promo.name} se doprodává.` : `Na 3 dny prodeje + minimum na regále (${p.min} ks), po odečtení zásoby a zboží na cestě.${wasted ? ` Minulý týden se odepsalo ${wasted} ks prošlého / zkaženého – návrh je o to menší.` : woQty > avg ? " Hodně se odepisuje – objednávej spíš míň." : ""}`}</div>
          </div>
        </>
      )}
    </>
  );
}

/* ================================================================== */
/*  20  Teploty HACCP – obchůzka chlazení s teploměrem                 */
/* ================================================================== */
// Stejné jednotky a stejný „teploměr“ jako denik teplot v Obchodě (StoreMap.tsx, HACCP_UNITS a haccpTemp).
const T_UNITS: { id: string; ref: string; name: string; equip: string; min: number; max: number; base: number; freezer?: boolean }[] = [
  { id: "mopro", ref: "haccp-mopro", name: "Chlazení MOPRO", equip: "chl-mopro", min: 0, max: 6, base: 3.6 },
  { id: "maso", ref: "haccp-maso", name: "Pult MASO", equip: "chl-maso", min: 0, max: 4, base: 2.2 },
  { id: "ovo", ref: "haccp-ovo", name: "Chlazení ovoce a zeleniny", equip: "chl-ovo", min: 2, max: 10, base: 6.5 },
  { id: "mraz", ref: "haccp-mraz", name: "Mrazák TIKO", equip: "mraz", min: -30, max: -18, base: -21, freezer: true },
];
const tempNow = (u: (typeof T_UNITS)[number], broken: boolean, now: number) => {
  const w = Math.sin(now / 600000 + u.base) * (u.freezer ? 1.2 : 0.7);
  const v = broken ? (u.freezer ? -9 + w : u.max + 3.5 + w) : u.base + w;
  return Math.round(v * 10) / 10;
};
function HaccpScreen({ ctx }: { ctx: Ctx }) {
  const [measure, setMeasure] = useState<{ id: string; val: string } | null>(null);
  const hour = new Date(nowMs()).getHours();
  const slot = hour < 14 ? "ráno" : "večer";
  const denik = ctx.snap.haccp[String(ctx.day)] ?? [];
  const mineToday = ownTemps(ctx.actions, ctx.day);
  const recOf = (u: (typeof T_UNITS)[number], sl: string): { value: number; by: string; time: string } | null => {
    const own = mineToday.filter((a) => a.ref === u.ref && (new Date(a.at).getHours() < 14 ? "ráno" : "večer") === sl).slice(-1)[0];
    if (own) return { value: own.qty as number, by: own.byName, time: hm(own.at) };
    const r = denik.find((x) => x.unit === u.id && x.slot === sl);
    return r ? { value: r.value, by: r.by, time: r.time } : null;
  };
  const okVal = (u: (typeof T_UNITS)[number], v: number) => v >= u.min && v <= u.max;
  const norm = (u: (typeof T_UNITS)[number]) => (u.freezer ? `${u.max} °C a méně` : `${u.min} až ${u.max} °C`);
  const cur = measure ? T_UNITS.find((u) => u.id === measure.id) || null : null;
  const valN = measure ? Number(measure.val.replace(",", ".")) : NaN;
  const eqOf = (u: (typeof T_UNITS)[number]) => ctx.snap.equipment.find((e) => e.id === u.equip);
  const missing = T_UNITS.filter((u) => !recOf(u, slot)).length;

  if (cur && measure) {
    const bad = Number.isFinite(valN) && !okVal(cur, valN);
    const eq = eqOf(cur);
    return (
      <>
        <div style={S.card}>
          <div style={S.h2}>{cur.name}</div>
          <div style={S.small}>Norma {norm(cur)} · zápis „{slot}“</div>
          <div style={{ textAlign: "center", fontSize: 54, fontWeight: 900, color: bad ? C.red : C.green, margin: "10px 0" }}>{Number.isFinite(valN) ? `${valN.toLocaleString("cs-CZ")} °C` : "—"}</div>
          <Field label="Naměřená teplota (jde přepsat)"><TextIn value={measure.val} onChange={(v) => setMeasure({ ...measure, val: v })} numeric /></Field>
        </div>
        {bad && (
          <div style={{ ...S.card, background: "#fdecef", borderColor: "#efb4be", color: "#8f0c21", fontWeight: 700 }}>
            ⚠ Teplota mimo normu! Zkontroluj zboží a zavřené dveře chlazení.{eq?.broken ? (eq.fixAt != null ? ` Oprava běží (${eq.fixBy || "servis"}).` : " Po zápisu hra automaticky objedná servis.") : " Za hodinu přeměř."}
          </div>
        )}
        <Btn disabled={!Number.isFinite(valN)} color={bad ? C.red : C.green} onClick={() => {
          ctx.act("check", "count", { ref: cur.ref, note: `${cur.name}: ${valN} °C`, qty: valN });
          ctx.toast(bad ? "Zapsáno – teplota mimo normu nahlášena" : "Zapsáno do deníku teplot", bad ? "bad" : "ok");
          setMeasure(null);
        }}>Zapsat do deníku</Btn>
        {bad && !eq?.broken && <Btn kind="ghost" color={C.red} onClick={() => {
          ctx.act("fault", "count", { ref: cur.equip, reason: eq?.name || cur.name, note: `Teplota ${valN} °C mimo normu (${norm(cur)})` });
          ctx.toast("Závada nahlášena vedení", "ok");
        }}>Nahlásit závadu chlazení</Btn>}
        <Btn kind="ghost" onClick={() => setMeasure(null)}>Zpět</Btn>
      </>
    );
  }
  return (
    <>
      <div style={{ ...S.card, borderColor: missing ? C.amber : "#9fd4b5" }}>
        <div style={S.h2}>Deník teplot · {dateOfDay(ctx.start, ctx.day)}</div>
        <div style={S.small}>{missing ? `Pro zápis „${slot}“ chybí ${missing} ${missing === 1 ? "měření" : missing < 5 ? "měření" : "měření"}.` : `Zápis „${slot}“ je kompletní ✓`} Ranní zápis do 12:00, večerní do 21:00.</div>
      </div>
      {T_UNITS.map((u) => {
        const eq = eqOf(u);
        const r1 = recOf(u, "ráno"), r2 = recOf(u, "večer");
        return (
          <div key={u.id} style={S.card}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
              <div><div style={S.h2}>{u.name}</div><div style={S.small}>norma {norm(u)}{eq?.broken ? " · PORUCHA" : ""}</div></div>
              <Btn onClick={() => setMeasure({ id: u.id, val: String(tempNow(u, !!eq?.broken, nowMs())) })} style={{ minHeight: 46 }}>🌡 Změřit</Btn>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              {([["Ráno", r1], ["Večer", r2]] as [string, { value: number; by: string; time: string } | null][]).map(([l, r]) => (
                <div key={l} style={{ flex: 1, background: r ? (okVal(u, r.value) ? "#e6f4ec" : "#fdecef") : "#f2f4f6", borderRadius: 8, padding: "6px 8px" }}>
                  <div style={{ fontSize: 12, color: C.sub }}>{l}</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: r ? (okVal(u, r.value) ? C.green : C.red) : C.sub }}>{r ? `${r.value.toLocaleString("cs-CZ")} °C` : "—"}</div>
                  {r && <div style={{ fontSize: 11, color: C.sub }}>{r.by} · {r.time}</div>}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

/* ---------- Čárové kódy: k vytištění nebo skenování z monitoru ---------- */
function CodesScreen({ ctx }: { ctx: Ctx }) {
  const cats = Array.from(new Set(ctx.products.map((p) => p.category)));
  const [cat, setCat] = useState(cats[0] || "");
  return (
    <>
      <div style={S.card}>
        <div style={S.small}>Zboží ve hře nemá skutečné obaly, proto má každá položka vlastní kód. Otevři tuhle stránku na počítači (nebo ji vytiskni) a kódy skenuj čtečkou terminálu.</div>
        <div style={{ height: 8 }} />
        <Pick value={cat} onChange={setCat} options={cats.map((c) => ({ value: c, label: c }))} />
      </div>
      {ctx.products.filter((p) => p.category === cat).map((p) => (
        <div key={p.id} style={S.card}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>{p.name} · {kc(priceNow(p))}</div>
          <Ean code={eanOf(p.id)} />
        </div>
      ))}
    </>
  );
}

/* ================================================================== */
/*  Palety a aptzas (stav drží hra v sms-ops-v1 → pal)                 */
/* ================================================================== */
const PK_NAME: Record<string, string> = { MOPRO: "MOPRO", MASO: "Maso", TROSO: "Troso – suché zboží", VODY: "Vody a nápoje", OZ: "Ovoce a zelenina", APTZAS: "Aptzas" };
const PK_ICON: Record<string, string> = { MOPRO: "❄", MASO: "◆", TROSO: "▥", VODY: "◉", OZ: "✿", APTZAS: "▣" };
const PK_WHERE: Record<string, string> = { MOPRO: "kilcka MOPRO", MASO: "kilcka maso", TROSO: "sklad", VODY: "sklad", OZ: "sklad – O+Z", APTZAS: "u regálů" };
const tMixed = (pl: TPallet) => !!pl.mix && pl.mix.length > 1;
const tMixName = (pl: TPallet) => (pl.mix || []).map((k) => (PK_NAME[k] || k).split(" –")[0]).join(" + ");
const tPalName = (pl: TPallet) => (pl.kind === "APTZAS" ? `Aptzas ${pl.no}` : pl.stage === "aptzas" ? `${tMixed(pl) ? tMixName(pl) : PK_NAME[pl.kind] || pl.kind} · zbytek v kilcce` : tMixed(pl) ? `Smíšená (${tMixName(pl)}) · paleta ${pl.no}` : `${PK_NAME[pl.kind] || pl.kind} · paleta ${pl.no}`);
const tPalIcon = (pl: TPallet) => (tMixed(pl) ? "⧉" : PK_ICON[pl.kind]);
const tPalWhere = (pl: TPallet) => (tMixed(pl) ? (pl.kind === "MOPRO" || pl.kind === "MASO" ? "kilcka MOPRO / maso" : "sklad") : PK_WHERE[pl.kind]);
function PalletsScreen({ ctx }: { ctx: Ctx }) {
  const pal = ctx.snap.ops.pal || { pallets: [], rack: [], jobs: [] };
  const [store, setStore] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  // Přepočet regálu aptzasu: „all“ = celý regál, jinak id jedné položky.
  const [recount, setRecount] = useState<string | null>(null);
  const name = (id: string) => ctx.products.find((p) => p.id === id)?.name || id;
  const applied = new Set(ctx.snap.applied);
  const waiting = (type: ActType, ref: string) => ctx.actions.some((a) => a.type === type && a.ref === ref && !a.sim && !applied.has(a.id));
  const fresh = pal.pallets.filter((x) => x.stage === "nová").sort((a, b) => a.day - b.day || a.no - b.no);
  const apt = pal.pallets.filter((x) => x.stage === "aptzas").sort((a, b) => a.day - b.day || a.no - b.no);
  const job = (id: string) => pal.jobs.find((j) => j.palletId === id);
  const who = (id: string) => ctx.snap.employees.find((e) => e.id === id)?.name || "kolega";
  const days = Array.from(new Set(pal.rack.map((r) => r.day))).sort((a, b) => b - a);

  const lastCheck = (pal.checks || [])[0];
  const pendingCheck = ctx.actions.some((a) => (a.type === "aptzas" || a.type === "aptcount") && !a.sim && !applied.has(a.id));
  const checkBanner = pendingCheck ? (
    <div style={{ ...S.card, borderColor: C.amber, background: "#fffcf0", fontWeight: 700, color: "#6b4600" }}>Kontroluji aptzas… výsledek za chvilku</div>
  ) : lastCheck && lastCheck.day >= ctx.day - 1 ? (
    <div style={{ ...S.card, borderColor: lastCheck.ok ? "#9fd4b5" : "#efb4be", background: lastCheck.ok ? "#e6f4ec" : "#fdecef" }}>
      <div style={{ fontSize: 18, fontWeight: 900, color: lastCheck.ok ? "#14603a" : "#8f0c21" }}>{lastCheck.ok ? "✓ Aptzas sedí" : `⚠ Nesedí ${lastCheck.bad.length} z ${lastCheck.total}`}</div>
      <div style={S.small}>{lastCheck.what} · {lastCheck.by} · {dateOfDay(ctx.start, lastCheck.day)} {hm(lastCheck.at)}</div>
      {!lastCheck.ok && lastCheck.bad.slice(0, 6).map((b, i) => <div key={i} style={{ fontSize: 14, marginTop: 4 }}><b>{b.name}</b>: v systému {b.booked}, napočítáno {b.counted} ks</div>)}
    </div>
  ) : null;

  const recList = recount === "all" ? pal.rack : pal.rack.filter((r) => r.id === recount);
  if (recount && recList.length) return (
    <>
      <div style={S.card}>
        <div style={S.h2}>▣ {recount === "all" ? `Přepočet celého regálu aptzasu (${recList.length})` : "Přepočet položky v regálu aptzasu"}</div>
        <div style={S.small}>Spočítej, co v regálu opravdu je, a zadej to. Po odeslání ti Zebra hned řekne, jestli stav sedí se systémem.</div>
      </div>
      {recList.map((r) => (
        <div key={r.id} style={S.card}>
          <Qty label={`${name(r.productId)} · zadáno ${dateOfDay(ctx.start, r.day)}`} value={counts[r.id] ?? r.qty} onChange={(n) => setCounts((c) => ({ ...c, [r.id]: n }))} />
        </div>
      ))}
      <Btn color={C.green} onClick={() => {
        if (recount === "all") {
          const c: Record<string, number> = {};
          recList.forEach((r) => { c[r.id] = counts[r.id] ?? r.qty; });
          ctx.act("aptcount", "count", { ref: "all", note: JSON.stringify(c), reason: "celý regál aptzasu" });
        } else {
          const r = recList[0];
          ctx.act("aptcount", "count", { ref: r.id, productId: r.productId, productName: name(r.productId), qty: counts[r.id] ?? r.qty });
        }
        ctx.toast("Odesláno – kontroluji stav", "ok"); setRecount(null); setCounts({});
      }}>✓ Odeslat přepočet</Btn>
      <Btn kind="ghost" onClick={() => { setRecount(null); setCounts({}); }}>Zpět</Btn>
    </>
  );

  const sp = store ? pal.pallets.find((x) => x.id === store) : undefined;
  if (sp) return (
    <>
      <div style={S.card}>
        <div style={S.h2}>{tPalIcon(sp)} {tPalName(sp)} → regál aptzasu</div>
        <div style={S.small}>Spočítej, co na paletě opravdu je, a zadej to. Co zadáš, bude v systému – když se spleteš, stav nebude sedět.</div>
      </div>
      {sp.items.map((it) => (
        <div key={it.id} style={S.card}>
          <Qty label={name(it.id)} value={counts[it.id] ?? it.qty} onChange={(n) => setCounts((c) => ({ ...c, [it.id]: n }))} />
        </div>
      ))}
      <Btn color={C.green} onClick={() => {
        const c: Record<string, number> = {};
        sp.items.forEach((it) => { c[it.id] = counts[it.id] ?? it.qty; });
        ctx.act("aptzas", "count", { ref: sp.id, note: JSON.stringify(c), reason: tPalName(sp) });
        ctx.toast("Aptzas zadán – kontroluji počty", "ok"); setStore(null); setCounts({});
      }}>✓ Zadat do regálu aptzasu</Btn>
      <Btn kind="ghost" onClick={() => { setStore(null); setCounts({}); }}>Zpět</Btn>
    </>
  );

  const palCard = (pl: TPallet) => {
    const j = job(pl.id);
    const pcs = pl.items.reduce((n, x) => n + x.qty, 0);
    const mine = j && j.employeeId === ctx.user.id;
    return (
      <div key={pl.id} style={{ ...S.card, borderColor: j ? C.blue : pl.stage === "aptzas" ? C.amber : C.line }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
          <div style={{ fontSize: 16, fontWeight: 800 }}>{tPalIcon(pl)} {tPalName(pl)}</div>
          {pl.day < ctx.day && <Pill text="ZE VČERA" bg="#fdecef" fg="#8f0c21" />}
        </div>
        <div style={S.small}>{dateOfDay(ctx.start, pl.day)} · {tPalWhere(pl)} · {pl.items.length} druhů · {pcs} ks{pl.pm ? " · odpoledne provezeno" : ""}</div>
        {pl.stage === "aptzas" && pl.kind === "APTZAS" ? (
          <div style={{ marginTop: 6 }}>
            {pl.items.filter((x) => x.qty > 0).map((x) => { const pr = ctx.products.find((y) => y.id === x.id); return (
              <div key={x.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 14, padding: "3px 0", borderTop: `1px solid ${C.line}` }}>
                <span>{name(x.id)} <span style={{ color: C.sub }}>· {x.qty} ks</span></span>
                {pr && <span style={{ fontWeight: 800, color: pr.shelf === 0 ? C.red : pr.shelf <= pr.min ? C.amber : C.green, whiteSpace: "nowrap" }}>krám {pr.shelf}/{pr.max}</span>}
              </div>
            ); })}
          </div>
        ) : <div style={{ ...S.small, marginTop: 4 }}>{pl.items.slice(0, 6).map((x) => `${name(x.id)} ${x.qty}`).join(", ")}{pl.items.length > 6 ? "…" : ""}</div>}
        {j ? <div style={{ marginTop: 8, fontWeight: 700, color: C.blue }}>{mine ? "Vezeš ji ty" : `Veze ${who(j.employeeId)}`} · hotovo {hm(j.startMs + j.durationMs)}</div>
          : waiting("pallet", pl.id) ? <div style={{ marginTop: 8, fontWeight: 700, color: C.amber }}>Čeká na hru…</div>
          : (
            <div style={{ display: "grid", gridTemplateColumns: pl.kind === "APTZAS" ? "1fr 1fr" : "1fr", gap: 8, marginTop: 8 }}>
              <Btn onClick={() => { ctx.act("pallet", "none", { ref: pl.id, note: tPalName(pl) }); ctx.toast("Bereš si paletu – paleťák vybere systém", "ok"); }}>📦 Rozvézt</Btn>
              {pl.kind === "APTZAS" && <Btn kind="ghost" onClick={() => setStore(pl.id)}>▣ Zadat do regálu</Btn>}
            </div>
          )}
      </div>
    );
  };

  return (
    <>
      {checkBanner}
      <div style={S.card}>
        <div style={S.h2}>Palety k rozvozu ({fresh.length})</div>
        <div style={S.small}>Nejdřív chlazené z kilcky (MOPRO, maso). Co se nevejde do regálu, jde na aptzas (max. 2).</div>
      </div>
      {fresh.length ? fresh.map(palCard) : <Empty text="Všechny palety jsou rozvezené." />}
      <div style={S.card}>
        <div style={S.h2}>Aptzas ({apt.filter((x) => x.kind === "APTZAS").length}/2)</div>
        <div style={S.small}>Zbytky z ranního rozvozu. Odpoledne provézt znovu, co se nevejde, zadat do regálu aptzasu.</div>
      </div>
      {apt.length ? apt.map(palCard) : <Empty text="Žádný aptzas." />}
      <div style={S.card}>
        <div style={S.h2}>Regál aptzasu ({pal.rack.length})</div>
        {!pal.rack.length && <div style={S.small}>Prázdný.</div>}
        {pal.rack.length > 0 && (waiting("aptcount", "all")
          ? <div style={{ ...S.small, color: C.amber, fontWeight: 700, marginTop: 6 }}>Přepočet celého regálu čeká na hru…</div>
          : <Btn kind="ghost" onClick={() => { setCounts({}); setRecount("all"); }} style={{ width: "100%", marginTop: 8 }}>▣ Přepočítat celý regál</Btn>)}
        {days.map((d) => (
          <div key={d} style={{ marginTop: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: d < ctx.day - 2 ? C.red : C.sub }}>Zadáno {dateOfDay(ctx.start, d)}</div>
            {pal.rack.filter((r) => r.day === d).map((r) => (
              <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: `1px solid ${C.line}` }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700 }}>{name(r.productId)}</div>
                  <div style={S.small}>v systému {r.booked} ks · zadal(a) {r.by}{(() => { const pr = ctx.products.find((y) => y.id === r.productId); return pr ? <b style={{ color: pr.shelf === 0 ? C.red : pr.shelf <= pr.min ? C.amber : C.green }}> · krám {pr.shelf}/{pr.max}</b> : null; })()}</div>
                </div>
                {can(ctx.role, "restock") && (() => { const pr = ctx.products.find((y) => y.id === r.productId); return pr && pr.shelf < pr.max ? <button onClick={() => { ctx.setFocus(pr.id); ctx.go("restock"); }} style={{ ...S.btn2, minHeight: 44, fontSize: 14 }}>↑ Doplnit</button> : null; })()}
                {waiting("aptcount", r.id) ? <span style={{ ...S.small, color: C.amber, fontWeight: 700 }}>čeká…</span>
                  : <button onClick={() => { setCounts({}); setRecount(r.id); }} style={{ ...S.btn2, minHeight: 44, fontSize: 14 }}>Přepočítat</button>}
              </div>
            ))}
          </div>
        ))}
      </div>
      {(pal.diffs || []).length > 0 && (
        <div style={{ ...S.card, borderColor: C.red }}>
          <div style={{ ...S.h2, color: C.red }}>Nesedí stavy</div>
          {(pal.diffs || []).slice(0, 8).map((x) => <div key={x.id} style={{ ...S.small, marginTop: 4 }}>{dateOfDay(ctx.start, x.day)} · <b>{x.name}</b> – {x.how}</div>)}
        </div>
      )}
    </>
  );
}

/* ================================================================== */
/*  Přihlášení a hlavní obrazovka                                      */
/* ================================================================== */
function Login({ staff, onPick, loaded, state }: { staff: Employee[]; onPick: (e: Employee) => void; loaded: boolean; state: SyncState }) {
  const [q, setQ] = useState("");
  const list = staff.filter((e) => e.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div style={{ flex: 1, overflowY: "auto", background: C.bg }}>
      <div style={{ background: C.side, borderBottom: `3px solid ${C.yel}`, color: "#fff", padding: "14px 14px 16px" }}>
        <div style={{ fontSize: 22, fontWeight: 800 }}>Kdo bere Zebru?</div>
        <div style={{ fontSize: 13, opacity: 0.8 }}>{STORE_LABEL}</div>
      </div>
      <div style={S.body}>
        <TextIn value={q} onChange={setQ} placeholder="Hledat jméno" />
        {!loaded && <Empty text="Načítám data prodejny…" />}
        {loaded && staff.length === 0 && <Empty text={state === "offline" ? "Databáze není dostupná. Zkontroluj připojení Wi-Fi." : "V prodejně zatím nejsou žádní zaměstnanci. Přidej je ve hře."} />}
        {list.map((e) => (
          <button key={e.id} onClick={() => onPick(e)} style={{ ...S.btn2, textAlign: "left", padding: 12, minHeight: 64, flexShrink: 0 }}>
            <div>{e.name}</div>
            <div style={{ ...S.small, fontWeight: 400 }}>{ROLE_LABEL[roleOf(e)]}{e.position ? ` · ${e.position}` : ""}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ================================================================== */
/*  Telefon: rám, stavový řádek, zamykací obrazovka, plocha, lišta      */
/* ================================================================== */
// Na počítači je vidět celé zařízení (odolný ruční terminál), na skutečné Zebře nebo mobilu jen displej přes celou obrazovku.
const PHONE_CSS = `
html, body { margin: 0; background: #20252d; }
.zp { position: fixed; top: 0; left: 0; right: 0; bottom: 0; font-family: "IBM Plex Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif; color: ${C.ink}; -webkit-tap-highlight-color: transparent; }
.zp button { -webkit-tap-highlight-color: transparent; }
.zp-dev, .zp-scr { position: absolute; top: 0; left: 0; right: 0; bottom: 0; }
/* transform = vyskakovací okna (position: fixed) zůstanou uvnitř displeje */
.zp-scr { overflow: hidden; background: #0b1220; display: flex; flex-direction: column; transform: translateZ(0); }
.zp-hw { display: none; }
.zp-scroll::-webkit-scrollbar { width: 6px; } .zp-scroll::-webkit-scrollbar-thumb { background: #b6c0ce; border-radius: 6px; }
.zp-pages { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; flex: 1; scrollbar-width: none; }
.zp-pages::-webkit-scrollbar { display: none; }
.zp-pages > div { flex: 0 0 100%; scroll-snap-align: start; box-sizing: border-box; }
.zp-app { background: none; border: 0; padding: 0; font: inherit; color: #fff; cursor: pointer; display: flex; flex-direction: column; align-items: center; min-width: 0; position: relative; }
.zp-app:active .zp-ic { transform: scale(.92); }
.zp-ic { width: 54px; height: 54px; border-radius: 14px; display: flex; align-items: center; justify-content: center; font-size: 25px; font-weight: 700; color: #fff; border: 1px solid rgba(255,255,255,.08); box-sizing: border-box; }
.zp-app small { margin-top: 6px; font-size: 11.5px; line-height: 1.15; text-align: center; color: #d5dbe2; max-width: 80px; }
.zp-bdg { position: absolute; top: -5px; right: 50%; margin-right: -34px; min-width: 20px; height: 20px; padding: 0 5px; box-sizing: border-box; border-radius: 10px; background: #c8102e; color: #fff; font-size: 12px; font-weight: 800; display: flex; align-items: center; justify-content: center; }
.zp-nav { display: flex; background: #05080f; height: 48px; flex: 0 0 48px; position: relative; z-index: 75; }
.zp-nav button { flex: 1; background: none; border: 0; color: #e5e7eb; font-size: 19px; cursor: pointer; display: flex; align-items: center; justify-content: center; }
@keyframes zpAlarm { 0%, 100% { background: #a50d25; } 50% { background: #c8102e; } }
.zp-alarm { animation: zpAlarm 1.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .zp-alarm { animation: none; } }
@media (min-width: 560px) and (min-height: 480px) {
  .zp { display: flex; align-items: center; justify-content: center; background: radial-gradient(circle at 50% 30%, #4b5563, #1f242c 70%); }
  .zp-dev { position: relative; top: auto; left: auto; right: auto; bottom: auto; width: 436px; height: 850px; max-height: calc(100vh - 24px); flex: 0 0 auto; box-sizing: border-box; background: linear-gradient(90deg, #121417, #2c3036 12%, #1b1e22 50%, #2c3036 88%, #121417); border-radius: 58px 58px 66px 66px; box-shadow: 0 30px 70px rgba(0,0,0,.55), inset 0 0 0 3px #3a3f47; }
  .zp-scr { top: 62px; left: 28px; right: 28px; bottom: 60px; border-radius: 8px; box-shadow: 0 0 0 3px #000; }
  .zp-hw { display: block; position: absolute; }
}
`;
const LOOK_BG = "#2d3743"; // ikony mají jednu barvu, modrá = hlavní akce, červená = výstraha
const APP_LOOK: Partial<Record<ModuleKey, [string, string]>> = {
  scan: ["▥", "#0050aa"], recall: ["⚠", "#c8102e"], where: ["📍", LOOK_BG], history: ["↺", LOOK_BG], price: ["Kč", LOOK_BG], labels: ["🏷", LOOK_BG],
  restock: ["▤", LOOK_BG], gaps: ["▦", LOOK_BG], pallets: ["📦", LOOK_BG], inventory: ["📋", LOOK_BG], expiry: ["◷", LOOK_BG], haccp: ["🌡", LOOK_BG],
  writeoff: ["🗑", LOOK_BG], receive: ["🚚", LOOK_BG], tasks: ["✓", LOOK_BG], chat: ["💬", LOOK_BG], fault: ["🔧", LOOK_BG], bakery: ["🥐", LOOK_BG],
  clean: ["🧽", LOOK_BG], inspect: ["🔍", LOOK_BG], shifts: ["📅", LOOK_BG], results: ["📈", LOOK_BG], activity: ["☰", LOOK_BG], codes: ["║", LOOK_BG], games: ["🎮", LOOK_BG],
};
const DOCK: ModuleKey[] = ["scan", "restock", "tasks", "chat"];
const WALL = "#1d232b";
const CLOSE_HM = 22;

type Note = { key: string; icon: string; title: string; text: string; tone: "red" | "amber" | "blue"; go: ModuleKey };

function AppIcon({ m, badge, onOpen, label = true }: { m: (typeof MODULES)[number]; badge?: number | string; onOpen: () => void; label?: boolean }) {
  const look = APP_LOOK[m.key] || [m.icon, "#334155"];
  return (
    <button className="zp-app" onClick={onOpen} aria-label={m.label}>
      <span className="zp-ic" style={{ background: look[1] }}>{look[0]}</span>
      {badge ? <span className="zp-bdg">{badge}</span> : null}
      {label && <small>{m.label}</small>}
    </button>
  );
}

// Které teploty teď chybí v deníku. Ráno se hlásí od 8:00, večer od 18:00 – dokud je někdo nezapíše.
const ownTemps = (actions: TAction[], day: number) => actions.filter((a) => !a.sim && a.type === "check" && a.day === day && a.qty != null && T_UNITS.some((u) => u.ref === a.ref));
function missingTemps(snap: Snap, actions: TAction[], day: number, hour: number) {
  if (!((hour >= 8 && hour < 14) || (hour >= 18 && hour < CLOSE_HM))) return { slot: "", units: [] as typeof T_UNITS };
  const slot = hour < 14 ? "ráno" : "večer";
  const own = ownTemps(actions, day).filter((a) => (new Date(a.at).getHours() < 14 ? "ráno" : "večer") === slot);
  const rec = snap.haccp[String(day)] ?? [];
  return { slot, units: T_UNITS.filter((u) => !own.some((a) => a.ref === u.ref) && !rec.some((r) => r.unit === u.id && r.slot === slot)) };
}

/* ================================================================== */
/*  Stažení z prodeje (recall) – šarže z centrály                      */
/* ================================================================== */
function RecallScreen({ ctx }: { ctx: Ctx }) {
  const [sel, setSel] = useState<{ id: string; via: Via } | null>(null);
  const done = new Set(ctx.actions.filter((a) => a.type === "recall").map((a) => a.ref));
  const open = ctx.snap.recalls.filter((r) => (r.state === "Nové" || r.state === "Stahuje se") && !done.has(r.id));
  const past = ctx.snap.recalls.filter((r) => !open.includes(r)).slice(-6).reverse();
  const r = open.find((x) => x.id === sel?.id) || null;
  const p = r ? ctx.products.find((x) => x.id === r.productId) || null : null;
  const ok = useVerify(ctx, p, sel ? sel.via : null);
  const hh = (abs: number) => `${pad(abs % 24)}:00`;
  if (r) return (
    <>
      <div style={{ ...S.card, borderColor: C.red, borderWidth: 2 }}>
        <div style={{ ...S.h2, color: C.red }}>⚠ {r.name}</div>
        <div style={{ fontSize: 15, marginTop: 4 }}>Šarže <b>{r.batch}</b> · stáhnout do <b>{hh(r.dueH)}</b></div>
        <div style={{ ...S.small, marginTop: 4 }}>Důvod: {r.reason}</div>
        {p && <div style={{ fontSize: 15, fontWeight: 800, marginTop: 6 }}>{(r.share ?? 1) >= 1 ? `Celá zásoba: ${recallQty(p, r.share)} ks` : `Šarže ${r.batch}: asi ${recallQty(p, r.share)} ks z ${p.shelf + p.warehouse} – zbytek má jinou šarži a zůstává`}</div>}
        <div style={{ ...S.small, marginTop: 6 }}>Projdi regál, sklad i aptzas a hledej šarži na obalu. Zboží dej stranou do skladu s cedulkou „NEPRODÁVAT – RECALL“.</div>
      </div>
      {p ? <ProductCard p={p} day={ctx.day} /> : <Empty text="Zboží už v systému není." />}
      <VerifyNote ok={ok} />
      {!ok && <ProductFinder ctx={ctx} filter={(x) => x.id === r.productId} onPick={(_x, via) => setSel({ id: r.id, via })} />}
      <Btn color={C.red} onClick={() => { ctx.act("recall", ok ? "scan" : "none", { ...(p ? pInfo(p) : { productId: r.productId, productName: r.name }), ref: r.id, qty: p ? recallQty(p, r.share) : 0, reason: r.batch }); ctx.toast("Staženo – protokol se zapíše ve hře", "ok"); setSel(null); }}>
        Staženo z regálu, skladu i aptzasu{p ? ` (${recallQty(p, r.share)} ks)` : ""}
      </Btn>
      <Btn kind="ghost" onClick={() => setSel(null)}>Zpět</Btn>
    </>
  );
  return (
    <>
      {open.length === 0 && <Empty text="Žádné stažení z prodeje. 👍" />}
      {open.map((x) => (
        <button key={x.id} onClick={() => setSel({ id: x.id, via: "manual" })} style={{ ...S.card, textAlign: "left", fontFamily: "inherit", borderColor: C.red, borderWidth: 2, cursor: "pointer", color: C.ink }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: C.red }}>⚠ {x.name}</div>
          <div style={{ fontSize: 14, marginTop: 4 }}>Šarže {x.batch} · do {hh(x.dueH)}{x.state === "Stahuje se" && x.who ? ` · pověřen(a) ${x.who}` : ""}</div>
          <div style={{ ...S.small, marginTop: 2 }}>{x.reason}</div>
        </button>
      ))}
      {past.length > 0 && (
        <div style={S.card}>
          <div style={S.h2}>Dřívější</div>
          {past.map((x) => <div key={x.id} style={{ ...S.small, marginTop: 6 }}>{x.name} · {x.batch} · {done.has(x.id) && x.state !== "Staženo" ? "staženo, čeká na hru" : x.state}{x.who ? ` · ${x.who}` : ""}</div>)}
        </div>
      )}
    </>
  );
}

export default function TerminalPage() {
  const { snap, actions, records, state, loaded, post, save } = useSync();
  const [userId, setUserId] = useState<string | null>(null);
  const [screen, setScreen] = useState<ModuleKey | "home">("home");
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "bad" } | null>(null);
  const [scanned, setScanned] = useState<{ code: string; n: number } | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  // Telefon: zamčená obrazovka, vysunutá lišta s oznámeními, naposledy otevřené aplikace, odložená výstraha.
  const [locked, setLocked] = useState(true);
  const [shade, setShade] = useState(false);
  const [recents, setRecents] = useState<ModuleKey[] | null>(null);
  const [used, setUsed] = useState<ModuleKey[]>([]);
  const [page, setPage] = useState(0);
  const [snooze, setSnooze] = useState<Record<string, number>>({});
  const [wantTemps, setWantTemps] = useState(false); // výstraha otevřená ještě před přihlášením
  const pagesRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Oznámení o výsledku kontroly aptzasu (vyskočí, jakmile ho hra zpracuje).
  const [checkPop, setCheckPop] = useState<TPalCheck | null>(null);
  const seenCheck = useRef<string | null | undefined>(undefined);
  // Aktuální čas se čte až v prohlížeči (v useEffect) – při sestavení webu (prerender) se Date.now() volat nesmí.
  const [now, setNow] = useState<number | null>(null);
  const scanN = useRef(0);

  useEffect(() => {
    try { setUserId(localStorage.getItem(USER_KEY)); } catch { /* nic */ }
    setNow(nowMs());
    const id = window.setInterval(() => setNow(nowMs()), 20000); // hodiny v záhlaví
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);
  useHardwareScan((code) => { scanN.current += 1; setScanned({ code, n: scanN.current }); });

  // Kdo se může přihlásit: aktivní lidé prodejny + vedoucí (i když ve hře není v seznamu zaměstnanců).
  const staff = useMemo(() => {
    const list = snap.employees.filter((e) => e.terminatedDay == null && !e.external && !e.guestOf);
    return list.some((e) => roleOf(e) === "ved") ? list : [{ id: MANAGER_ID, name: "Vedoucí prodejny", contract: "HPP", status: "Aktivní" } as Employee, ...list];
  }, [snap.employees]);
  const user = staff.find((e) => e.id === userId) || null;
  // Vlastní čárové kódy (z opravdových obalů) přiřazené ke zboží.
  const codes = useMemo(() => {
    const m: Record<string, string> = {};
    records.forEach((r) => { if (r.kind === "code") m[r.code] = r.productId; });
    return m;
  }, [records]);
  const day = useMemo(() => (now == null ? 1 : dayFromStart(snap.start, now)), [snap.start, now]);

  // Zboží tak, jak bude vypadat, až hra zpracuje čekající úkony z terminálu (ať terminál reaguje hned).
  const products = useMemo(() => {
    const applied = new Set(snap.applied);
    const pending = actions.filter((a) => STOCK_TYPES.includes(a.type) && a.productId && !applied.has(a.id) && a.day >= day - 1);
    if (!pending.length) return snap.products;
    return snap.products.map((p) => pending.filter((a) => a.productId === p.id).reduce((cur, a) => applyStock(cur, a, day), p));
  }, [snap.products, snap.applied, actions, day]);

  // Nová kontrola aptzasu → oznámení (staré kontroly z doby před otevřením terminálu se nehlásí).
  const latestCheck = (snap.ops.pal?.checks || [])[0] || null;
  useEffect(() => {
    if (!loaded) return;
    const id = latestCheck ? latestCheck.id : null;
    if (seenCheck.current === undefined) { seenCheck.current = id; return; }
    if (!latestCheck || id === seenCheck.current) return;
    seenCheck.current = id;
    if (user && (latestCheck.by.indexOf(user.name) === 0 || isLead(roleOf(user)))) { setCheckPop(latestCheck); beep(latestCheck.ok); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, latestCheck && latestCheck.id]);

  // Úkony celého týmu: co zapsal kdokoli na terminálu + práce zaměstnanců ze simulace.
  const teamActions = useMemo(() => {
    const cut = now ?? Infinity;
    return [...actions, ...snap.sim.filter((a) => a.at <= cut)].sort((x, y) => x.at - y.at);
  }, [actions, snap.sim, now]);

  const clock = now ?? 0;
  const hour = now == null ? -1 : new Date(clock).getHours();
  const ready = loaded && now != null && snap.employees.length > 0;
  const role: RoleKey = user ? roleOf(user) : "zam";
  const open = (m: ModuleKey | "home") => {
    setShade(false); setRecents(null); setScreen(m);
    if (m !== "home") setUsed((l) => [m, ...l.filter((x) => x !== m)].slice(0, 6));
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };
  const temps = ready ? missingTemps(snap, actions, day, hour) : { slot: "", units: [] as typeof T_UNITS };
  // Porucha chlazení, kterou ještě nikdo neřeší a za poslední hodinu ji nikdo nepřeměřil.
  const hot = ready ? T_UNITS.filter((u) => {
    const eq = snap.equipment.find((e) => e.id === u.equip);
    return !!eq && eq.broken && eq.fixAt == null && !ownTemps(actions, day).some((a) => a.ref === u.ref && clock - a.at < 3600000);
  }) : [];
  const alarmKey = hot.length ? `hot-${day}-${hot.map((u) => u.id).join()}` : temps.units.length ? `miss-${day}-${temps.slot}` : "";
  const alarm = !!alarmKey && screen !== "haccp" && (user ? can(role, "haccp") : locked) && !(clock < (snooze[alarmKey] ?? 0));
  useEffect(() => { if (alarm) beep(false); }, [alarm]);
  const toTemps = () => {
    setLocked(false);
    if (user) open("haccp"); else setWantTemps(true);
  };
  const doneRecall = new Set(actions.filter((a) => a.type === "recall").map((a) => a.ref));
  const openRecalls = snap.recalls.filter((r) => (r.state === "Nové" || r.state === "Stahuje se") && !doneRecall.has(r.id)).length;
  const myTasks = user ? records.filter((r) => r.kind === "task" && r.state === "open" && (r.assignee === user.id || r.assignee === "all")).length : 0;
  const cheap = user && isLead(role) && ready ? products.filter((x) => x.shelfLife <= 30 && x.shelf > 0 && !x.promo && x.id !== "rescue-oz" && daysLeft(x, day) >= 0 && daysLeft(x, day) <= 1 && smartDisc(x, snap.sales, day, hour).pct > discPct(x)).length : 0;
  const notes: Note[] = [];
  if (hot.length) notes.push({ key: "hot", icon: "🌡", title: "Teplota mimo normu", text: hot.map((u) => u.name).join(", "), tone: "red", go: "haccp" });
  if (temps.units.length) notes.push({ key: "temp", icon: "⚠", title: "Chybí zápis teploty", text: `${temps.slot} · ${temps.units.map((u) => u.name).join(", ")}`, tone: "red", go: "haccp" });
  if (openRecalls) notes.push({ key: "recall", icon: "⚠", title: `Stažení z prodeje (${openRecalls})`, text: "Otevři a stáhni šarži z regálu i skladu", tone: "red", go: "recall" });
  if (cheap) notes.push({ key: "cheap", icon: "◷", title: `K zlevnění: ${cheap}`, text: "Končí dnes nebo zítra – sleva bez ztráty", tone: "amber", go: "expiry" });
  if (myTasks) notes.push({ key: "tasks", icon: "✓", title: `Úkoly: ${myTasks}`, text: "Čekají na tebe v Moje úkoly", tone: "blue", go: "tasks" });
  const seen = user ? notes.filter((n) => can(role, n.go)) : notes.filter((n) => n.tone === "red");
  const NOTE_C = { red: "#c8102e", amber: "#b87700", blue: "#0050aa" };
  const noteCards = (dark: boolean) => seen.map((n) => (
    <button key={n.key} onClick={() => { setLocked(false); setShade(false); if (user) open(n.go); else if (n.go === "haccp") setWantTemps(true); }} style={{ display: "flex", gap: 10, alignItems: "center", width: "100%", textAlign: "left", border: 0, borderRadius: 14, padding: "10px 12px", marginBottom: 8, fontFamily: "inherit", cursor: "pointer", background: dark ? "rgba(255,255,255,.14)" : "#fff", color: dark ? "#fff" : C.ink }}>
      <span style={{ width: 34, height: 34, borderRadius: 17, background: NOTE_C[n.tone], color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17, flexShrink: 0 }}>{n.icon}</span>
      <span style={{ minWidth: 0 }}><b style={{ display: "block", fontSize: 15 }}>{n.title}</b><span style={{ fontSize: 13, opacity: 0.85 }}>{n.text}</span></span>
    </button>
  ));
  const longDate = now == null ? "" : new Date(clock).toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" });
  const battery = hour < 0 ? 100 : Math.max(18, 100 - Math.max(0, hour - 6) * 5); // přes noc je v kolébce
  const syncColor = state === "uloženo" ? "#4ade80" : state === "offline" ? "#f87171" : "#fbbf24";
  const logout = () => { try { localStorage.removeItem(USER_KEY); } catch { /* nic */ } setUserId(null); setScreen("home"); setShade(false); setUsed([]); };

  const phone = (inside: ReactNode, opts: { dark?: boolean } = {}) => (
    <div className="zp">
      <style>{PHONE_CSS}</style>
      <div className="zp-dev">
        <span className="zp-hw" style={{ top: 22, left: 168, width: 100, height: 8, borderRadius: 6, background: "repeating-linear-gradient(90deg, #0a0b0d 0 4px, #33383f 4px 7px)" }} />
        <span className="zp-hw" style={{ top: 20, right: 112, width: 12, height: 12, borderRadius: 8, background: syncColor, boxShadow: `0 0 8px ${syncColor}` }} title={`Synchronizace: ${state}`} />
        <span className="zp-hw" style={{ top: 37, left: 0, right: 0, textAlign: "center", color: "#aab2bd", fontSize: 12, fontWeight: 800, letterSpacing: "3px" }}>TERMINÁL</span>
        {(["left", "right"] as const).map((sd) => (
          <button key={sd} className="zp-hw" onClick={() => { if (user && !locked) open("scan"); else setLocked(false); }} aria-label="Tlačítko čtečky – otevře skenování" title="Tlačítko čtečky – otevře skenování"
            style={{ top: 250, [sd]: -7, width: 13, height: 92, border: 0, borderRadius: 6, background: "linear-gradient(#facc15, #ca8a04)", cursor: "pointer", boxShadow: "0 2px 4px rgba(0,0,0,.5)" }} />
        ))}
        <button className="zp-hw" onClick={() => { setLocked((v) => !v); setShade(false); setRecents(null); }} aria-label="Zamknout / odemknout" title="Zamknout / odemknout"
          style={{ top: 14, right: 62, width: 26, height: 26, borderRadius: 13, border: "2px solid #4b525c", background: "#1b1e22", color: "#cbd2dc", fontSize: 13, cursor: "pointer", padding: 0 }}>⏻</button>
        <span className="zp-hw" style={{ bottom: 22, left: 158, width: 120, height: 14, background: "repeating-linear-gradient(90deg, #0a0b0d 0 5px, #33383f 5px 9px)", borderRadius: 4 }} />
        <div className="zp-scr">
          <button onClick={() => { if (user && !locked) setShade((v) => !v); }} aria-label="Stavový řádek – oznámení" style={{ flex: "0 0 28px", height: 28, display: "flex", alignItems: "center", justifyContent: "space-between", border: 0, padding: "0 12px", background: opts.dark ? "transparent" : C.side, color: "#fff", fontFamily: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer", position: "relative", zIndex: 74 }}>
            <span style={{ display: "flex", alignItems: "center" }}>{now == null ? "" : hm(clock)}{seen.slice(0, 4).map((n) => <span key={n.key} style={{ marginLeft: 7, fontSize: 12, color: n.tone === "red" ? "#efb4be" : "#fff" }}>{n.icon}</span>)}</span>
            <span style={{ display: "flex", alignItems: "center" }}>
              <span style={{ width: 8, height: 8, borderRadius: 8, background: syncColor, marginRight: 6 }} />
              <svg width="15" height="12" viewBox="0 0 16 12" aria-hidden="true" style={{ marginRight: 7, opacity: state === "offline" ? 0.35 : 1 }}><path d="M8 12L0 3.2A12 12 0 0 1 16 3.2z" fill="#fff" /></svg>
              {battery} %
              <span style={{ width: 20, height: 10, border: "1.5px solid #fff", borderRadius: 3, marginLeft: 5, padding: 1, boxSizing: "border-box" }}><span style={{ display: "block", height: "100%", width: `${battery}%`, background: battery < 25 ? "#f87171" : "#fff", borderRadius: 1 }} /></span>
            </span>
          </button>
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", position: "relative" }}>{inside}</div>

          {shade && user && (
            <div onClick={() => setShade(false)} style={{ position: "absolute", top: 28, left: 0, right: 0, bottom: 48, background: "rgba(2,6,15,.55)", zIndex: 66 }}>
              <div onClick={(ev) => ev.stopPropagation()} style={{ background: "#28303a", color: "#fff", padding: 12, borderRadius: "0 0 20px 20px", maxHeight: "86%", overflowY: "auto" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                  <span><b style={{ display: "block", fontSize: 16 }}>{user.name}</b><span style={{ fontSize: 12.5, opacity: 0.75 }}>{ROLE_LABEL[role]} · {STORE_LABEL}</span></span>
                  <button onClick={logout} style={{ background: "rgba(255,255,255,.14)", border: 0, color: "#fff", borderRadius: 20, minHeight: 38, padding: "0 14px", fontSize: 13.5, fontWeight: 700, fontFamily: "inherit", cursor: "pointer" }}>Odhlásit</button>
                </div>
                {seen.length ? noteCards(true) : <div style={{ fontSize: 14, opacity: 0.7, padding: "8px 2px 14px" }}>Žádná oznámení 👍</div>}
                <div style={{ fontSize: 12, opacity: 0.6, textAlign: "center" }}>Synchronizace: {state}</div>
              </div>
            </div>
          )}
          {recents && user && (
            <div onClick={() => setRecents(null)} style={{ position: "absolute", top: 28, left: 0, right: 0, bottom: 48, background: "rgba(2,6,15,.88)", zIndex: 67, padding: 16, overflowY: "auto", color: "#fff" }}>
              <div style={{ fontSize: 14, opacity: 0.75, marginBottom: 10 }}>Naposledy otevřené</div>
              {recents.length ? recents.map((k) => {
                const m = MODULES.find((x) => x.key === k) as (typeof MODULES)[number], look = APP_LOOK[k] || [m.icon, "#334155"];
                return (
                  <button key={k} onClick={(ev) => { ev.stopPropagation(); open(k); }} style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", background: "#2d3743", border: 0, borderRadius: 16, padding: 12, marginBottom: 10, color: "#fff", fontFamily: "inherit", fontSize: 17, fontWeight: 700, cursor: "pointer", textAlign: "left" }}>
                    <span className="zp-ic" style={{ background: look[1], width: 42, height: 42, fontSize: 20, borderRadius: 12 }}>{look[0]}</span>{m.label}
                  </button>
                );
              }) : <div style={{ opacity: 0.7 }}>Zatím nic.</div>}
            </div>
          )}

          {alarm && (
            <div className="zp-alarm" role="alertdialog" aria-label={hot.length ? "Teplota mimo normu" : "Chybí zápis teploty"} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 80, color: "#fff", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", textAlign: "center", padding: 20, overflowY: "auto" }}>
              <div style={{ fontSize: 82, lineHeight: 1 }}>⚠️</div>
              <div style={{ fontSize: 31, fontWeight: 900, lineHeight: 1.12, marginTop: 12 }}>{hot.length ? "TEPLOTA MIMO NORMU" : "CHYBÍ ZÁPIS TEPLOTY"}</div>
              <div style={{ fontSize: 16, marginTop: 8, opacity: 0.95 }}>{hot.length ? "Chlazení nefunguje – přeměř ho a zapiš, hra pak zavolá servis." : `Zápis „${temps.slot}“ ještě není hotový:`}</div>
              <div style={{ margin: "16px 0", width: "100%", maxWidth: 340 }}>
                {(hot.length ? hot : temps.units).map((u) => <div key={u.id} style={{ background: "rgba(0,0,0,.22)", borderRadius: 10, padding: "9px 12px", marginBottom: 6, fontSize: 16, fontWeight: 700 }}>🌡 {u.name}</div>)}
              </div>
              <button onClick={toTemps} style={{ ...S.btn, background: "#fff", color: C.red, width: "100%", maxWidth: 340, minHeight: 58, fontSize: 19, fontWeight: 900, flexShrink: 0 }}>Zapsat teploty</button>
              <button onClick={() => setSnooze((x) => ({ ...x, [alarmKey]: nowMs() + 10 * 60000 }))} style={{ background: "none", border: "2px solid rgba(255,255,255,.6)", color: "#fff", borderRadius: 10, minHeight: 46, width: "100%", maxWidth: 340, marginTop: 10, fontSize: 15, fontWeight: 700, fontFamily: "inherit", cursor: "pointer", flexShrink: 0 }}>Připomenout za 10 minut</button>
            </div>
          )}

          <div className="zp-nav">
            <button aria-label="Zpět" onClick={() => { if (shade) setShade(false); else if (recents) setRecents(null); else if (screen !== "home") open("home"); }}>◁</button>
            <button aria-label="Domů" onClick={() => { if (locked) { setLocked(false); return; } open("home"); }}>○</button>
            <button aria-label="Naposledy otevřené aplikace" onClick={() => { if (user && !locked) { setShade(false); setRecents((r) => (r ? null : used.filter((k) => can(role, k)))); } }}>▢</button>
          </div>

          {toast && (
            <div style={{ position: "absolute", left: 0, right: 0, bottom: 62, display: "flex", justifyContent: "center", zIndex: 78, pointerEvents: "none", padding: "0 12px" }}>
              <div style={{ background: toast.tone === "ok" ? C.green : C.red, color: "#fff", fontSize: 16, fontWeight: 800, padding: "12px 18px", borderRadius: 24, textAlign: "center" }}>{toast.text}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (locked) return phone(
    <div onClick={() => setLocked(false)} role="button" tabIndex={0} aria-label="Odemknout" onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") setLocked(false); }}
      style={{ flex: 1, background: WALL, color: "#fff", display: "flex", flexDirection: "column", alignItems: "center", padding: "52px 16px 18px", marginTop: -28, cursor: "pointer", overflow: "hidden" }}>
      <div style={{ fontSize: 84, fontWeight: 200, letterSpacing: "-2px", lineHeight: 1 }}>{now == null ? "" : hm(clock)}</div>
      <div style={{ fontSize: 17, marginTop: 8 }}>{longDate}</div>
      <div style={{ fontSize: 13, opacity: 0.75, marginTop: 4 }}>{STORE_LABEL}{user ? ` · ${user.name}` : ""}</div>
      <div onClick={(ev) => ev.stopPropagation()} style={{ width: "100%", marginTop: 26, overflowY: "auto" }}>{noteCards(true)}</div>
      <div style={{ marginTop: "auto", fontSize: 14, opacity: 0.85, paddingTop: 12 }}>Klepni pro odemčení</div>
    </div>, { dark: true });

  if (!user) return phone(<Login staff={staff} loaded={loaded} state={state} onPick={(e) => {
    try { localStorage.setItem(USER_KEY, e.id); } catch { /* nic */ }
    setUserId(e.id);
    setScreen(wantTemps && can(roleOf(e), "haccp") ? "haccp" : "home");
    setWantTemps(false);
  }} />);

  const ctx: Ctx = {
    user, role, day, start: snap.start, products, snap, actions: teamActions, records, scanned, save, codes, focus, setFocus,
    act: (type, proof, extra) => post({ id: uid(), at: nowMs(), day, by: user.id, byName: user.name, role, type, proof, ...extra }),
    toast: (text, tone = "ok") => setToast({ text, tone }),
    go: (m) => { if (m === "home" || can(role, m)) open(m); },
  };
  const mod = MODULES.find((m) => m.key === screen);
  const allowed = MODULES.filter((m) => m.roles.includes(role));
  const dock = DOCK.map((k) => allowed.find((m) => m.key === k)).filter((m): m is (typeof MODULES)[number] => !!m);
  const grid = allowed.filter((m) => !DOCK.includes(m.key));
  const pages = [grid.slice(0, 8), ...Array.from({ length: Math.ceil(Math.max(0, grid.length - 8) / 16) }, (_, i) => grid.slice(8 + i * 16, 24 + i * 16))];
  const badgeOf = (k: ModuleKey) => (k === "recall" ? openRecalls : k === "tasks" ? myTasks : k === "expiry" ? cheap : k === "haccp" ? (hot.length + temps.units.length ? "!" : 0) : 0);

  return phone(
    <>
        {screen !== "home" && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, background: screen === "recall" ? C.red : C.side, borderBottom: `3px solid ${C.yel}`, color: "#fff", padding: "5px 8px", flexShrink: 0 }}>
            <button onClick={() => open("home")} aria-label="Zpět na plochu" style={{ background: "none", border: "none", color: "#fff", minWidth: 44, minHeight: 44, fontSize: 26, fontFamily: "inherit", cursor: "pointer" }}>‹</button>
            <div style={{ fontSize: 18, fontWeight: 600 }}>{mod ? mod.label : ""}</div>
          </div>
        )}
        {screen === "home" && (
          <div style={{ flex: 1, minHeight: 0, background: WALL, display: "flex", flexDirection: "column", marginTop: -28, paddingTop: 28 }}>
            <div className="zp-pages" ref={pagesRef} onScroll={(ev) => { const el = ev.currentTarget; setPage(Math.round(el.scrollLeft / Math.max(1, el.clientWidth))); }}>
              {pages.map((list, pi) => (
                <div key={pi} className="zp-scroll" style={{ padding: "14px 12px 4px", overflowY: "auto" }}>
                  {pi === 0 && (() => {
                    const today = dayShifts(arr<Shift>(snap.dayPlans[String(day)] ?? snap.plan), snap.start, day);
                    const mine = today.map((s) => ({ s, m: s.members.find((x) => x.employeeId === user.id) })).filter((x): x is { s: Shift; m: Member } => !!x.m);
                    const inf = snap.info && snap.info.day === day ? snap.info.people[user.id] : undefined;
                    const tillNow = !!inf?.till && snap.info?.hour === hour;
                    const work = teamActions.filter((a) => a.by === user.id && a.day === day && VERIFIABLE.includes(a.type));
                    const myStock = snap.stockTasks.filter((t) => t.employeeId === user.id);
                    return (
                      <>
                        <div style={{ color: "#fff", padding: "2px 4px 12px", textShadow: "0 1px 4px rgba(0,0,0,.5)" }}>
                          <div style={{ fontSize: 46, fontWeight: 300, lineHeight: 1 }}>{hm(clock)}</div>
                          <div style={{ fontSize: 14, marginTop: 4 }}>{longDate}</div>
                        </div>
                        <button onClick={() => open("shifts")} style={{ display: "block", width: "100%", textAlign: "left", border: 0, borderRadius: 12, padding: 12, marginBottom: 12, background: "#fff", color: C.ink, fontFamily: "inherit", cursor: "pointer" }}>
                          <div style={{ fontSize: 12, fontWeight: 800, color: C.blue }}>MOJE SMĚNA DNES</div>
                          {mine.length === 0 ? <div style={{ fontSize: 15, marginTop: 3 }}>Dnes nemáš směnu.</div> : mine.map(({ s, m }) => (
                            <div key={s.id} style={{ marginTop: 3, fontSize: 15 }}>
                              <strong>{s.name} {m.from || posStart(s.start, m.position)}–{m.to || posEnd(s, m.position)}</strong> · {m.position}
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 5 }}>
                                {m.coversCash && m.position !== "Hlavní pokladní" && <Pill text="₭ ODBÍHÁŠ NA POKLADNU" bg="#e8f0f9" fg="#0050aa" />}
                                {m.fresh && <Pill text="❦ ČERSTVOST" bg="#e6f4ec" fg="#14603a" />}
                                {inf?.brk && <Pill text={`PAUZA ${inf.brk}`} bg="#e5e9ee" fg={C.ink} />}
                                {tillNow && <Pill text="TEĎ JSI NA POKLADNĚ" bg="#fdecef" fg="#8f0c21" />}
                              </div>
                            </div>
                          ))}
                          {myStock.length > 0 && <div style={{ fontSize: 13, marginTop: 5, color: C.blue, fontWeight: 700 }}>Právě děláš: {myStock.map((t) => products.find((p) => p.id === t.productId)?.name || "zboží").join(", ")}</div>}
                          <div style={{ fontSize: 12.5, color: C.sub, marginTop: 5 }}>Dnes {work.length} úkonů · {work.filter((a) => a.proof !== "none").length} doložených</div>
                        </button>
                        {seen.filter((n) => n.tone !== "blue").length > 0 && <button onClick={() => setShade(true)} style={{ width: "100%", border: 0, borderRadius: 14, padding: "9px 12px", marginBottom: 12, background: seen.some((n) => n.tone === "red") ? "#c8102e" : "#8a5a00", color: "#fff", fontFamily: "inherit", fontSize: 14.5, fontWeight: 800, textAlign: "left", cursor: "pointer" }}>{seen[0].icon} {seen[0].title}{seen.length > 1 ? ` a další (${seen.length - 1})` : ""}</button>}
                      </>
                    );
                  })()}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gridRowGap: 16, gridColumnGap: 4, paddingTop: 4 }}>
                    {list.map((m) => <AppIcon key={m.key} m={m} badge={badgeOf(m.key)} onOpen={() => open(m.key)} />)}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", justifyContent: "center", height: 26, alignItems: "center" }}>
              {pages.map((_, i) => <button key={i} aria-label={`Stránka ${i + 1}`} onClick={() => { const el = pagesRef.current; if (el) el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" }); }} style={{ width: 30, height: 26, padding: 0, border: 0, background: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><span style={{ width: i === page ? 20 : 8, height: 8, borderRadius: 4, background: i === page ? "#fff" : "rgba(255,255,255,.45)" }} /></button>)}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(1, dock.length)}, 1fr)`, background: "#28303a", margin: "0 10px 10px", borderRadius: 18, padding: "10px 4px" }}>
              {dock.map((m) => <AppIcon key={m.key} m={m} badge={badgeOf(m.key)} onOpen={() => open(m.key)} label={false} />)}
            </div>
          </div>
        )}
        {screen !== "home" && <div ref={scrollRef} className="zp-scroll" style={{ flex: 1, minHeight: 0, overflowY: "auto", background: C.bg }}><div style={S.body}>
          {!can(role, screen) && <Empty text="Na tuhle část nemáš oprávnění." />}
          {screen === "scan" && can(role, "scan") && <ScanScreen ctx={ctx} />}
          {screen === "price" && can(role, "price") && <PriceScreen ctx={ctx} />}
          {screen === "labels" && can(role, "labels") && <LabelsScreen ctx={ctx} />}
          {screen === "restock" && can(role, "restock") && <RestockScreen ctx={ctx} />}
          {screen === "inventory" && can(role, "inventory") && <InventoryScreen ctx={ctx} />}
          {screen === "expiry" && can(role, "expiry") && <ExpiryScreen ctx={ctx} />}
          {screen === "writeoff" && can(role, "writeoff") && <WriteOffScreen ctx={ctx} />}
          {screen === "receive" && can(role, "receive") && <ReceiveScreen ctx={ctx} />}
          {screen === "bakery" && can(role, "bakery") && <BakeryScreen ctx={ctx} />}
          {screen === "clean" && can(role, "clean") && <CleanScreen ctx={ctx} />}
          {screen === "inspect" && can(role, "inspect") && <InspectScreen ctx={ctx} />}
          {screen === "fault" && can(role, "fault") && <FaultScreen ctx={ctx} />}
          {screen === "chat" && can(role, "chat") && <ChatScreen ctx={ctx} staff={staff} />}
          {screen === "tasks" && can(role, "tasks") && <TasksScreen ctx={ctx} staff={staff} />}
          {screen === "shifts" && can(role, "shifts") && <ShiftsScreen ctx={ctx} staff={staff} />}
          {screen === "results" && can(role, "results") && <ResultsScreen ctx={ctx} staff={staff} />}
          {screen === "activity" && can(role, "activity") && <ActivityScreen ctx={ctx} />}
          {screen === "codes" && can(role, "codes") && <CodesScreen ctx={ctx} />}
          {screen === "where" && can(role, "where") && <WhereScreen ctx={ctx} />}
          {screen === "gaps" && can(role, "gaps") && <GapsScreen ctx={ctx} />}
          {screen === "history" && can(role, "history") && <HistoryScreen ctx={ctx} />}
          {screen === "haccp" && can(role, "haccp") && <HaccpScreen ctx={ctx} />}
          {screen === "pallets" && can(role, "pallets") && <PalletsScreen ctx={ctx} />}
          {screen === "recall" && can(role, "recall") && <RecallScreen ctx={ctx} />}
          {screen === "games" && can(role, "games") && <GamesScreen ctx={ctx} />}
        </div></div>}

        {checkPop && (
          <div onClick={() => setCheckPop(null)} style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(15,23,42,.55)", zIndex: 70, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
            <div onClick={(e: { stopPropagation: () => void }) => e.stopPropagation()} style={{ ...S.card, width: "100%", maxWidth: 440, borderWidth: 3, borderColor: checkPop.ok ? C.green : C.red }}>
              <div style={{ fontSize: 44, textAlign: "center" }}>{checkPop.ok ? "✓" : "⚠"}</div>
              <div style={{ fontSize: 24, fontWeight: 900, textAlign: "center", color: checkPop.ok ? C.green : C.red }}>{checkPop.ok ? "Aptzas sedí" : "Aptzas nesedí"}</div>
              <div style={{ ...S.small, textAlign: "center", marginTop: 4 }}>{checkPop.what} · {checkPop.total} {checkPop.total === 1 ? "položka" : checkPop.total < 5 ? "položky" : "položek"} · {checkPop.by}</div>
              {checkPop.ok
                ? <div style={{ fontSize: 15, textAlign: "center", marginTop: 10 }}>Napočítané kusy odpovídají stavu v systému.</div>
                : <div style={{ marginTop: 10 }}>{checkPop.bad.slice(0, 8).map((b, i) => <div key={i} style={{ fontSize: 15, padding: "4px 0", borderTop: `1px solid ${C.line}` }}><b>{b.name}</b>: v systému {b.booked}, napočítáno {b.counted} ks</div>)}<div style={{ ...S.small, marginTop: 6 }}>Stav v systému je přepsaný na napočítaný počet.</div></div>}
              <Btn onClick={() => setCheckPop(null)} color={checkPop.ok ? C.green : C.red} style={{ width: "100%", marginTop: 12 }}>OK</Btn>
            </div>
          </div>
        )}
    </>
  );
}

// Minihry na Zebře: stejné jako ve hře, výsledek se pošle do hry jako úkon terminálu (doplnění, paleta, tašky, odpisy, pokladna).
function GamesScreen({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState<{ kind: MgKind; id?: string } | null>(null);
  const [pick, setPick] = useState(false);
  const low = ctx.products.filter((p) => p.warehouse > 0 && p.shelf < p.max && p.id !== "rescue-oz").sort((a, b) => a.shelf / Math.max(1, a.max) - b.shelf / Math.max(1, b.max)).slice(0, 6);
  const pal = ctx.snap.ops.pal || { pallets: [], rack: [], jobs: [] };
  const fresh = pal.pallets.filter((x) => x.stage === "nová" && !(pal.jobs || []).some((j: { palletId?: string }) => j.palletId === x.id));
  const fruit = ctx.products.filter((p) => p.category === "Ovoce a zelenina" && p.shelf > 0 && p.id !== "rescue-oz");
  const done = (text: string) => { ctx.toast(text); setOpen(null); };
  const tile = (kind: MgKind, sub: string, onGo: () => void, off = false) => (
    <button key={kind} disabled={off} onClick={onGo} style={{ ...S.card, textAlign: "left", fontFamily: "inherit", cursor: off ? "default" : "pointer", opacity: off ? 0.55 : 1, display: "flex", gap: 12, alignItems: "center" }}>
      <span style={{ fontSize: 34 }}>{MG_INFO[kind].icon}</span>
      <span><b style={{ fontSize: 17 }}>{MG_INFO[kind].title}</b><br /><span style={S.small}>{sub}</span></span>
    </button>
  );
  const p = open?.kind === "regal" ? ctx.products.find((x) => x.id === open.id) : undefined;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <style>{MG_CSS}</style>
      {tile("regal", low.length ? `Dochází ${low.length} položek – vyber regál` : "Teď nic nedochází", () => setPick((v) => !v), !low.length)}
      {pick && low.map((x) => <Btn key={x.id} onClick={() => setOpen({ kind: "regal", id: x.id })} style={{ width: "100%" }}>{x.name} · {x.shelf}/{x.max}</Btn>)}
      {tile("paleta", fresh.length ? `Paleta k rozvozu čeká (${fresh.length})` : "Žádná paleta – trénink", () => setOpen({ kind: "paleta", id: fresh[0]?.id }))}
      {tile("pokladna", "90 s na pokladně – obsloužení se připíšou do tržby", () => setOpen({ kind: "pokladna" }))}
      {tile("ovoce", fruit.length ? "Ranní kontrola ovoce a zeleniny" : "Ovoce došlo", () => setOpen({ kind: "ovoce" }), !fruit.length)}
      {open?.kind === "regal" && p && <RestockGame product={p} warehouse={p.warehouse} freeSpace={p.max - p.shelf} onClose={() => setOpen(null)} onDone={(r) => {
        const n = Math.min(p.warehouse, Math.max(0, p.max - p.shelf), Math.max(1, Math.round((r.placed / 8) * Math.max(0, p.max - p.shelf))));
        ctx.act("restock", "scan", { productId: p.id, productName: p.name, qty: n, ref: r.oldBehind ? `fifo:${Math.min(p.shelf, r.oldBehind * 3)}` : undefined, note: `minihra ${r.score} b.` });
        done(`Doplněno ${n} ks · ${r.score} b.`);
      }} />}
      {open?.kind === "paleta" && <PalletGame title={open.id ? "Naostro" : "Trénink"} onClose={() => setOpen(null)} onDone={(r) => {
        if (open.id) ctx.act("pallet", "scan", { ref: open.id, note: `minihra ${r.score} b.` });
        if (r.fell) { const v = ctx.products.find((x) => x.warehouse > 2 && x.category === "Nápoje"); if (v) ctx.act("writeoff", "photo", { productId: v.id, productName: v.name, qty: 2, reason: "Poškozené", note: "spadlo z palety (minihra)" }); }
        done(`Paleta ${r.fell ? "– něco spadlo" : "drží"} · ${r.score} b.`);
      }} />}
      {open?.kind === "pokladna" && <TillGame products={ctx.products.filter((x) => x.shelf > 0 && x.id !== "rescue-oz")} onClose={() => setOpen(null)} onDone={(r) => {
        if (r.customers) ctx.act("till", "count", { qty: r.revenue, qty2: r.customers, note: JSON.stringify(r.sold), reason: r.underage ? "nezletilý" : undefined, ref: String(r.score) });
        done(`${r.customers} zákazníků · ${r.score} b.`);
      }} />}
      {open?.kind === "ovoce" && <SortGame products={fruit} onClose={() => setOpen(null)} onDone={(r) => {
        r.bag.forEach((b) => ctx.act("rescue", "count", { productId: b.id, productName: ctx.products.find((x) => x.id === b.id)?.name, qty: b.qty, note: "ranní kontrola (minihra)" }));
        r.waste.forEach((w) => ctx.act("writeoff", "photo", { productId: w.id, productName: ctx.products.find((x) => x.id === w.id)?.name, qty: w.qty, reason: "Zkažené / plíseň", ref: new Date().getHours() < 12 ? "central" : undefined, note: "ranní kontrola (minihra)" }));
        done(`Roztříděno · ${r.score} b.`);
      }} />}
    </div>
  );
}