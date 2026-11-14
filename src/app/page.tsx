"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createClient } from "@supabase/supabase-js";

type Status = "Aktivní" | "Dovolená" | "Nemoc" | "Volno" | "Výpomoc" | "Školení"; // Volno = brigádník nemá svůj den, Výpomoc = pracuje na jiné prodejně
type Contract = "HPP" | "DPP" | "DPČ";

type Employee = {
  id: string;
  name: string;
  contract: Contract;
  salary: number; // HPP: měsíční mzda
  status: Status;
  performance: number;
  rate?: number; // DPP / DPČ: hodinová sazba
  position?: Position; // pracovní zařazení
  hiredDay?: number;
  terminatedDay?: number; // ukončený pracovní poměr – zůstává v historii
  sickUntil?: number; // automatická nemoc: do kterého dne
  guestOf?: string; // půjčený člověk z jiné prodejny
  external?: boolean; // externista (není náš zaměstnanec) – např. oblastní manažer Tomáš Buřič
  trainer?: boolean; // schválená role trenéra (vedení je trenérem vždy)
  onboarding?: Onboarding; // týdenní zaučení nového HPP zaměstnance
  bonuses?: { day: number; amount: number; note: string; traineeId?: string }[]; // bonusy do výplaty
  guestDays?: number[]; // dny, kdy u nás pomáhá
  role?: Role; // vedoucí směny / zástupce
  area?: string; // za co odpovídá
  personality?: string;
  skills?: Skills; // schopnosti z životopisu
  trainingQueue?: string[]; // školení, která má udělat jako první
  workDays?: number[]; // brigádník: dny v týdnu, kdy může chodit (0 = pondělí)
  vacationDays?: number; // individuální roční nárok na dovolenou (jinak podle pravidel)
  discipline?: DiscRec[]; // napomenutí, výtky, srážky, pochvaly a bonusy
  resign?: Resignation; // podaná výpověď (běží výpovědní lhůta)
  focus?: Focus[]; // zaměření: jen tito lidé smí na pekárnu / dělat specialistu čerstvosti
  history?: { day: number; text: string }[];
};

// Ukázkoví lidé, plán, školení a žádosti o volno. Vypnuto – prodejna začíná prázdná
// lokálně i na hostingu. Pro testování to jde zapnout přepsáním na true.
const DEMO_DATA = false;

const STATUSES: Status[] = ["Aktivní", "Dovolená", "Nemoc", "Volno", "Výpomoc", "Školení"];

/* ---------- Kmenoví zaměstnanci (HPP) a brigádníci (DPP, DPČ) ---------- */
// Limity podle zákoníku práce (ověř aktuální znění): DPP max. 300 h za rok u jednoho zaměstnavatele,
// DPČ max. v průměru 20 h týdně (zákon dovoluje vyrovnání až za 52 týdnů – tady hlídáme poslední 4 týdny).
const DPP_YEAR_LIMIT = 300;
const DPC_WEEK_LIMIT = 20;
const GAME_YEAR = 360; // herní rok = 12 měsíců po 30 dnech
const DAY_SHORT = ["Po", "Út", "St", "Čt", "Pá", "So", "Ne"];
// Skutečné datum herního dne 1 (nastavuje Home po načtení) – podle něj se počítají dny v týdnu.
let GAME_START_MS: number | null = null;
const weekdayIndex = (day: number) =>
  GAME_START_MS == null ? (day - 1) % 7 : (new Date(GAME_START_MS + (day - 1) * 86400000 + 43200000).getDay() + 6) % 7;
const isBrigadnik = (e: { contract: Contract }) => e.contract !== "HPP";
const typeLabel = (e: { contract: Contract }) => (isBrigadnik(e) ? `Brigádník (${e.contract})` : "Kmenový (HPP)");
const hashDays = (id: string) => {
  let x = 7;
  for (const ch of id) x = (x * 31 + ch.charCodeAt(0)) % 9973;
  const a = x % 7;
  return [a, (a + 2) % 7, (a + 4) % 7].sort((p, q) => p - q);
};
// Brigádníci chodí jen v domluvené dny; kmenoví podle plánu směn.
const workDaysOf = (e: { id: string; contract: Contract; workDays?: number[] }) =>
  isBrigadnik(e) ? (e.workDays && e.workDays.length ? e.workDays : hashDays(e.id)) : [0, 1, 2, 3, 4, 5, 6];
const daysText = (days: number[]) => days.map((d) => DAY_SHORT[d]).join(", ");
const withContract = (e: { name: string; contract: Contract }) => `${e.name} (${e.contract})`;
// „Vedení směny“ smí dělat jen kmenový zaměstnanec s rolí ve vedení (vedoucí, zástupce, manažer) – nikdy brigádník.
const canLead = (e?: { contract: Contract; role?: string }) => !!e && !!e.role && !isBrigadnik(e);
// Zaměření (Training → Zaměření): pekárnu a čerstvost smí dělat jen lidé s tímto zaměřením, zbytek může každý.
type Focus = "Čerstvost" | "Pekárna";
const FOCUSES: { key: Focus; icon: string; text: string }[] = [
  { key: "Čerstvost", icon: "❦", text: "Specialista čerstvosti – kontrola ovoce, zeleniny, MOPRA a masa, vyřazování" },
  { key: "Pekárna", icon: "◐", text: "Pekař – pečení z polotovarů, regál pečiva" },
];
const hasFocus = (e: { focus?: Focus[] } | undefined, f: Focus) => !!e?.focus?.includes(f);
const positionsFor = (e?: { contract: Contract; role?: string; focus?: Focus[]; id?: string }, current?: Position, shift?: { name: string; inventory?: unknown }) =>
  isInvShift(shift)
    ? POSITIONS.filter((p) => p.name === "Inventura" || (p.name === "Inventura vedení" && (canLead(e) || (!!e?.id && isManagement(e.id)) || current === p.name)))
    : POSITIONS.filter((p) => !INV_POS.includes(p.name) &&
    (p.name !== "Vedení směny" || canLead(e)) &&
    (p.name !== "Pekař" || hasFocus(e, "Pekárna") || current === "Pekař") &&
    (p.name !== "Bez pozice" || current === "Bez pozice") &&
    (!shift || !isMidShift(shift) || !MID_EXCLUDED.includes(p.name) || current === p.name));
// Opraví plán: kdo nesmí vést směnu, dostane místo „Vedení směny“ běžný úkol.
const fixLeadership = (list: Shift[], byId: Map<string, Employee>): Shift[] => {
  let changed = false;
  const next = list.map((s) => ({
    ...s,
    members: s.members.map((m) => {
      if (m.position !== "Vedení směny") return m;
      const e = byId.get(m.employeeId);
      if (!e || canLead(e)) return m;
      changed = true;
      return { ...m, position: "Krabicování / doplňování" as Position };
    }),
  }));
  return changed ? next : list;
};

type Position =
  | "Vedení směny"
  | "Hlavní pokladní"
  | "Pekař"
  | "Krabicování / doplňování"
  | "Attendant"
  | "Brigádník"
  | "Bez pozice"
  | "Inventura vedení"
  | "Inventura"
  // staré pozice – už se nevybírají, zůstávají jen kvůli starým datům (převedou se)
  | "Skladník"
  | "Specialista čerstvosti";

// Pozice, které jde na směně vybrat, a kolik jich je potřeba na ranní / odpolední.
// „Odbíhá na pokladnu“ (pokladny 2–4) a „Specialista čerstvosti“ (jeden z vedení) se volí zaškrtnutím u člověka.
const POSITIONS: { name: Position; need: number; short: string; icon: string; hint: string }[] = [
  { name: "Vedení směny", need: 2, short: "Vedení", icon: "★", hint: "vedoucí, zástupci, manažeři" },
  { name: "Hlavní pokladní", need: 1, short: "Pokladna 1", icon: "₭", hint: "hlavní pokladna č. 1" },
  { name: "Pekař", need: 1, short: "Pekárna", icon: "◒", hint: "pečení a regál pečiva" },
  { name: "Krabicování / doplňování", need: 2, short: "Krabicování", icon: "▤", hint: "vybalování a doplňování regálů" },
  { name: "Attendant", need: 1, short: "Attendant", icon: "✎", hint: "odpisy, kontrola prodejny, dokumentace" },
  { name: "Brigádník", need: 0, short: "Brigádníci", icon: "◇", hint: "kolik jich bude – bez povinného počtu" },
  { name: "Bez pozice", need: 0, short: "Bez pozice", icon: "?", hint: "přiděl jim pozici" },
  // Jen na směně Inventura.
  { name: "Inventura vedení", need: 0, short: "Inv. vedení", icon: "★", hint: "řídí inventuru, kontroluje a podepisuje protokol" },
  { name: "Inventura", need: 0, short: "Inventura", icon: "📋", hint: "počítání zboží na prodejně a ve skladu" },
];
const INV_POS: Position[] = ["Inventura vedení", "Inventura"];
const isInvShift = (s?: { inventory?: unknown } | null) => !!s?.inventory;
const posMeta = (p: Position) => POSITIONS.find((x) => x.name === p) ?? { name: p, need: 0, short: p, icon: "•", hint: "" };
// Převod starých názvů pozic z uložených dat.
const LEGACY_POS: Record<string, Position> = {
  "Skladník": "Bez pozice", "Specialista čerstvosti": "Bez pozice", "Dokumentace": "Attendant", "Hlavní pokladník": "Hlavní pokladní",
};
const normPos = (p: string): Position => LEGACY_POS[p] ?? (POSITIONS.some((x) => x.name === p) ? (p as Position) : "Bez pozice");
// Pro výchozí pozici zaměstnance (profil, nábor) – staré „Specialista čerstvosti“ apod. → běžná práce.
const normEmpPos = (p: string): Position => {
  const n = LEGACY_POS[p] ? (p === "Specialista čerstvosti" || p === "Skladník" ? "Krabicování / doplňování" : LEGACY_POS[p]) : normPos(p);
  return n === "Bez pozice" ? "Krabicování / doplňování" : n;
};

type Member = { employeeId: string; position: Position; coversCash: boolean; fresh?: boolean; from?: string; to?: string }; // from/to = vlastní čas ve směně (Docházka)
// custom = vlastní směna vytvořená manažerem (např. noční) – má vlastní potřebu lidí v `needs`.
type Shift = { id: string; name: string; start: string; end: string; members: Member[]; custom?: boolean; needs?: Needs; inventory?: Inventory };
// Inventura = zvláštní směna se seznamem úkolů, které se za ni musí stihnout.
type InvTask = { id: string; text: string; done?: boolean; by?: "auto" | "me"; who?: string; progress?: number };
// Jak dlouho úkol trvá průměrnému člověku (minuty) a jak rychlý kdo je.
const invTaskMins = (text: string) => /ve skladu/i.test(text) ? 120 : /Spočítat regály/i.test(text) ? 80 : /Kontrolní přepočet/i.test(text) ? 60 : /pokladny a trezor/i.test(text) ? 40 : 45;
const invSpeed = (e?: { id: string; performance?: number; skills?: Skills }) => {
  if (!e) return 1;
  const own = ([...e.id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 7 - 3) * 0.05; // každý má trochu jiné tempo
  const v = ((e.performance ?? 70) / 75) * (0.75 + (e.skills?.sklad ?? 3) * 0.08) + own;
  return Math.max(0.5, Math.min(1.7, Math.round(v * 100) / 100));
};
const invSpeedLabel = (v: number) => (v >= 1.25 ? "⚡ rychlý" : v >= 0.95 ? "běžné tempo" : v >= 0.75 ? "pomalejší" : "🐢 pomalý");
type InvPerson = { id: string; name: string; present: boolean; speed: number; lead: boolean };
type Inventory = { tasks: InvTask[]; result?: string; ok?: boolean; report?: InvReport };
// Inventurní protokol: účetní (systémový) vs. skutečný stav každé položky.
type InvLine = { id: string; name: string; category: string; price: number; book: number; real: number; expired: number };
type InvReport = { day: number; date: string; start: string; end: string; people: string[]; lines: InvLine[]; tasksDone: number; tasksTotal: number };

// Potřeba lidí se liší podle směny. Ranní a odpolední podle tabulky výše, mezisměna = 1 člověk.
type Needs = { pos: Partial<Record<Position, number>>; cash: number; total: number; fresh: number };
const FULL_NEEDS: Needs = {
  pos: Object.fromEntries(POSITIONS.map((p) => [p.name, p.need])) as Partial<Record<Position, number>>,
  cash: 0, total: 0, fresh: 1,
};
const MID_NEEDS: Needs = { pos: {}, cash: 0, total: 1, fresh: 0 };
// Na mezisměně se pekárna, krabicování ani odbíhání na pokladnu neplánuje.
const MID_EXCLUDED: Position[] = ["Pekař", "Krabicování / doplňování"];
const isMidShift = (s: { name: string; needs?: Needs }) => !s.needs && s.name.trim().toLowerCase().startsWith("mezi");
const needsOf = (s: Shift): Needs => {
  // Inventura: 1× vedení inventury, zbytek počítá (i starší inventury uložené bez rozpisu pozic).
  if (s.inventory && s.needs && !INV_POS.some((p) => (s.needs!.pos[p] ?? 0) > 0)) {
    const t = Math.max(1, s.needs.total);
    return { pos: { "Inventura vedení": 1, Inventura: Math.max(0, t - 1) }, cash: 0, total: t, fresh: 0 };
  }
  return s.needs ?? (isMidShift(s) ? MID_NEEDS : FULL_NEEDS);
};
// „Volná“ směna: jen počet lidí, pozici každému vybereš (mezisměna nebo vlastní směna bez rozpisu pozic).
const hasPosNeeds = (n: Needs) => Object.values(n.pos).some((x) => (x ?? 0) > 0);
const isFlexShift = (s: Shift) => (s.needs ? !hasPosNeeds(s.needs) : isMidShift(s));
// Směna přes půlnoc (např. noční 22:00–06:00).
const isOvernight = (s: { start: string; end: string }) => toMin(s.end) <= toMin(s.start);
// Přípona id u noční směny, která po půlnoci ještě běží ze včerejšího plánu.
const PREV_SHIFT = "@prev";
// Jak daleko dopředu jde plánovat směny (dny).
const PLAN_HORIZON = 55;
const needOf = (n: Needs, p: Position) => n.pos[p] ?? 0;
// Když běží víc směn najednou (např. ranní + mezisměna), potřeby se sčítají.
const sumNeeds = (list: Shift[]): Needs => ({
  pos: Object.fromEntries(
    POSITIONS.map((p) => [p.name, list.reduce((n, s) => n + needOf(needsOf(s), p.name), 0)])
  ) as Partial<Record<Position, number>>,
  cash: list.reduce((n, s) => n + needsOf(s).cash, 0),
  total: list.reduce((n, s) => n + needsOf(s).total, 0),
  fresh: list.reduce((n, s) => n + needsOf(s).fresh, 0),
});

type Coverage = {
  rows: { name: Position; count: number; need: number }[];
  cash: number;
  cashNeed: number;
  fresh: number;
  freshNeed: number;
  unassigned: number;
  present: number;
  absent: number;
  total: number;
  totalNeed: number;
  missing: { label: string; position?: Position; count: number }[];
};

const coverageOf = (members: Member[], employees: Employee[], needs: Needs): Coverage => {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const present = members.filter((x) => isPresent(byId.get(x.employeeId)));
  const rows = POSITIONS.map(({ name }) => ({
    name,
    count: present.filter((x) => x.position === name).length,
    need: needOf(needs, name),
  }));
  const cash = present.filter((x) => x.position !== "Hlavní pokladní" && x.coversCash).length;
  const fresh = present.filter((x) => x.fresh).length;
  const missing: Coverage["missing"] = rows
    .filter((r) => r.count < r.need)
    .map((r) => ({ label: r.name, position: r.name, count: r.need - r.count }));
  if (cash < needs.cash) missing.push({ label: "pokladny 2–4", count: needs.cash - cash });
  // Celkový počet lidí: započítá se jen to, co už nechybí na konkrétních pozicích.
  const posMissing = missing.reduce((n, x) => n + x.count, 0);
  const restMissing = needs.total - present.length - posMissing;
  if (restMissing > 0) missing.push({ label: restMissing === 1 ? "člověk" : "lidé", count: restMissing });
  return {
    rows, cash, cashNeed: needs.cash, fresh, freshNeed: needs.fresh,
    unassigned: present.filter((x) => x.position === "Bez pozice").length,
    present: present.length, absent: members.length - present.length, total: members.length, totalNeed: needs.total, missing,
  };
};
const missingText = (c: Coverage) => c.missing.map((x) => `${x.count}× ${x.label}`).join(", ");
const missingCount = (c: Coverage) => c.missing.reduce((n, x) => n + x.count, 0);
const positionOrder = (p: Position) => POSITIONS.findIndex((x) => x.name === p);

const m = (n: number, position: Position, coversCash = false): Member => ({
  employeeId: `e${n}`,
  position,
  coversCash,
});

const defaultPlan = (): Shift[] => [
  {
    id: "s1", name: "Ranní", start: "05:30", end: "13:30",
    members: [
      m(1, "Hlavní pokladní"), m(2, "Pekař"), m(3, "Brigádník"),
      m(5, "Krabicování / doplňování", true), m(6, "Krabicování / doplňování", true),
      m(9, "Attendant"),
    ],
  },
  { id: "s2", name: "Mezisměna", start: "09:00", end: "17:00", members: [m(10, "Attendant")] },
  {
    id: "s3", name: "Odpolední", start: "13:30", end: "21:30",
    members: [
      m(12, "Hlavní pokladní"), m(13, "Brigádník"), m(14, "Krabicování / doplňování", true),
      m(16, "Attendant"),
    ],
  },
];

const initialPlan = (): Shift[] =>
  DEMO_DATA ? defaultPlan() : defaultPlan().map((s) => ({ ...s, members: [] }));

// Odstraní duplicitní směny, duplicitní lidi a lidi, kteří už neexistují.
const cleanPlan = (list: Shift[], validIds: Set<string>): Shift[] => {
  const shiftIds = new Set<string>();
  const people = new Set<string>();
  const next = list
    .filter((s) => !shiftIds.has(s.id) && !!shiftIds.add(s.id))
    .map((s) => ({
      ...s,
      members: s.members.filter((x) => {
        if (!validIds.has(x.employeeId) || people.has(x.employeeId)) return false;
        people.add(x.employeeId);
        return true;
      }).map((x) => {
        // Staré pozice → nové (Skladník / Specialista čerstvosti → „Bez pozice“, Dokumentace → Attendant).
        let pos = normPos(x.position);
        // Na inventuře jen pozice inventury, jinde nikdy.
        if (s.inventory && !INV_POS.includes(pos)) pos = "Inventura";
        if (!s.inventory && INV_POS.includes(pos)) pos = "Bez pozice";
        const mid = isMidShift(s);
        // Na mezisměně se pekárna, krabicování ani pokladny 2–4 neplánují.
        if (mid && MID_EXCLUDED.includes(pos)) pos = "Bez pozice";
        const fresh = !!x.fresh && !mid && !s.inventory;
        const cash = mid || s.inventory ? false : x.coversCash;
        return pos === x.position && fresh === !!x.fresh && cash === x.coversCash ? x : { ...x, position: pos, fresh: fresh || undefined, coversCash: cash };
      }),
    }));
  return JSON.stringify(next) === JSON.stringify(list) ? list : next;
};

const isShift = (x: unknown): x is Shift => {
  const s = x as Partial<Shift> | null;
  return !!s && typeof s.id === "string" && typeof s.name === "string" &&
    typeof s.start === "string" && typeof s.end === "string" && Array.isArray(s.members);
};

const toMin = (time: string) => {
  const [h, mi] = time.split(":").map(Number);
  return h * 60 + mi;
};
const pad = (n: number) => String(n).padStart(2, "0");
const shiftCovers = (s: Shift, min: number) => {
  const from = toMin(s.start);
  const to = toMin(s.end);
  return from <= to ? min >= from && min < to : min >= from || min < to;
};

// Cena za kus na haléře (u slev na levné zboží, např. rohlíky).
const money2 = (amount: number) =>
  new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
/* ---------- Docházka: vlastní časy lidí ve směně + korektury čipování ---------- */
// Člověk může mít ve směně vlastní čas (Member.from / Member.to) – nastavuje se v Docházka → Časová osa.
const memberTimes = (s: { start: string; end: string }, x: Member) => ({ start: x.from ?? s.start, end: x.to ?? s.end });
const hasOwnTime = (x: Member) => !!(x.from || x.to);
const spanHours = (start: string, end: string) => ((toMin(end) - toMin(start) + 1440) % 1440) / 60;
const memberHours = (s: Shift, x: Member) => { const t = memberTimes(s, x); return spanHours(t.start, t.end); };
const timeCovers = (start: string, end: string, min: number) => {
  const a = toMin(start), b = toMin(end);
  return a <= b ? min >= a && min < b : min >= a || min < b;
};
const memberCovers = (s: Shift, x: Member, min: number) => {
  if (!hasOwnTime(x)) return shiftCovers(s, min);
  const t = memberTimes(s, x);
  return timeCovers(t.start, t.end, min);
};
// Směny, ve kterých je v danou minutu někdo opravdu v práci (respektuje vlastní časy lidí).
const shiftsAtMin = (plan: Shift[], min: number): Shift[] => plan
  .map((s) => (s.members.some(hasOwnTime) ? { ...s, members: s.members.filter((x) => memberCovers(s, x, min)) } : s))
  .filter((s) => shiftCovers(s, min) || (s.members.length > 0 && s.members.some(hasOwnTime)));
const PLAN_LAYOUT_EVENT = "sms-plan-layout-change";
const readPlanLayout = (): "cards" | "rows" => { try { return localStorage.getItem("sms-plan-layout") === "rows" ? "rows" : "cards"; } catch { return "cards"; } };
const minToTime = (m: number) => { const v = ((Math.round(m) % 1440) + 1440) % 1440; return `${pad(Math.floor(v / 60))}:${pad(v % 60)}`; };

type AttFixKind = "příchod" | "odchod" | "pauza";
// Korektura docházky: někdo si zapomněl čipnout příchod, odchod nebo pauzu.
type AttFix = {
  id: string; employeeId: string; day: number; shift: string; kind: AttFixKind;
  from: string; to: string; // plánovaný čas
  clockIn?: string; clockOut?: string; // co je zapsáno čipem (chybí = nezapsáno)
  state: "Čeká" | "Opraveno"; source: "Čip" | "E-mail HR"; mailId?: string; created: number;
  fixedFrom?: string; fixedTo?: string; pause?: number; fixedDay?: number;
};
const isAttFixes = (x: unknown) => Array.isArray(x) && x.every((f) => f && typeof f.id === "string" && typeof f.employeeId === "string" && typeof f.day === "number" && typeof f.kind === "string");
const ATT_FIX_TEXT: Record<AttFixKind, string> = { "příchod": "Chybí příchod", "odchod": "Chybí odchod", "pauza": "Nezapsaná pauza" };
const HR_ATT_SUBJECT = "Docházka – chybějící záznamy";
const makeAttFix = (day: number, s: Shift, x: Member, created: number): AttFix => {
  const t = memberTimes(s, x);
  const kinds: AttFixKind[] = ["příchod", "odchod", "pauza"];
  const kind = kinds[Math.floor(Math.random() * kinds.length)];
  const jitter = () => Math.floor(Math.random() * 7) - 3;
  return {
    id: crypto.randomUUID(), employeeId: x.employeeId, day, shift: s.name, kind, from: t.start, to: t.end,
    clockIn: kind === "příchod" ? undefined : minToTime(toMin(t.start) + jitter()),
    clockOut: kind === "odchod" ? undefined : minToTime(toMin(t.end) + jitter() + 3),
    state: "Čeká", source: "Čip", created,
  };
};

const money = (amount: number) =>
  new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", maximumFractionDigits: 0 }).format(amount);

const women = ["Petra", "Lucie", "Anna", "Eva", "Jana", "Tereza", "Hana", "Veronika"];
const men = ["Martin", "Tomáš", "Jan", "Pavel", "Jakub", "Michal", "Ondřej", "Lukáš"];
const surnames: [string, string][] = [
  ["Novotná", "Novotný"], ["Dvořáková", "Dvořák"], ["Svobodová", "Svoboda"],
  ["Černá", "Černý"], ["Procházková", "Procházka"], ["Kučerová", "Kučera"],
  ["Veselá", "Veselý"], ["Horáková", "Horák"], ["Němcová", "Němec"], ["Marešová", "Mareš"],
];

function makeEmployees(): Employee[] {
  return Array.from({ length: 40 }, (_, i) => {
    const female = i % 2 === 0;
    const contract: Contract = i < 4 || i % 3 !== 0 ? "HPP" : i % 2 ? "DPČ" : "DPP";
    const id = `e${i + 1}`;
    const planned = defaultPlan().flatMap((s) => s.members).find((x) => x.employeeId === id);
    return {
      id,
      name: `${(female ? women : men)[Math.floor(i / 2) % 8]} ${surnames[i % 10][female ? 0 : 1]}`,
      contract,
      salary: contract === "HPP" ? 25000 + (i % 5) * 1500 : 0,
      rate: contract === "HPP" ? undefined : 150 + (i % 4) * 10,
      position: planned?.position ?? "Krabicování / doplňování",
      hiredDay: 1,
      status: i % 19 === 7 ? "Nemoc" : i % 17 === 3 ? "Dovolená" : "Aktivní",
      performance: 70 + ((i * 13) % 28),
    };
  });
}

const initials = (name: string) => name.split(" ").map((part) => part[0]).slice(0, 2).join("");
const tone = (status: Status) => (status === "Aktivní" ? "working" : status === "Nemoc" ? "ill" : "off");
const isPresent = (e?: Employee) => !!e && e.status === "Aktivní";

/*
 * Úložiště dat – Supabase (sdílené mezi zařízeními) + localStorage jako rychlá záloha.
 * Bez nastavených proměnných NEXT_PUBLIC_SUPABASE_URL a NEXT_PUBLIC_SUPABASE_ANON_KEY
 * aplikace funguje dál jen s localStorage (např. při lokálním vývoji).
 * Tabulka: app_state (store_id, key, value jsonb) – viz supabase.sql.
 */
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const STORE_ID = process.env.NEXT_PUBLIC_STORE_ID || "prodejna-014";
// Požadavek odeslaný při zavírání stránky dostane keepalive, aby ho prohlížeč dokončil i po zavření (limit ~64 kB).
let keepaliveOnce = false;
const supabase = SUPABASE_URL && SUPABASE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_KEY, {
      global: {
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          const keepalive = keepaliveOnce;
          keepaliveOnce = false;
          return fetch(input, keepalive ? { ...init, keepalive: true } : init);
        },
      },
    })
  : null;

const pendingSaves = new Map<string, unknown>(); // fronta změn pro databázi
const lastQueued = new Map<string, unknown>(); // co už je načtené / zařazené k uložení (porovnává se podle reference)
const liveValues = new Map<string, () => unknown>(); // aktuální hodnoty všech usePersisted – pro uložení při zavření
let remoteCache: Map<string, unknown> | null = null; // stav z databáze načtený jedním dotazem
let remoteRows: Promise<Map<string, unknown> | null> | null = null;
let storageLocked = false; // po smazání dat už nic neukládáme (stránka se obnoví)
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let retryMs = 0;

// Klíče, jejichž poslední změna ještě není potvrzená databází. Přežije zavření stránky:
// při dalším otevření se taková změna vezme z prohlížeče a pošle se znovu (jinak by ji přepsal starší stav z databáze).
const UNSYNCED_KEY = "sms-unsynced";
let unsynced: Set<string> | null = null;
function unsyncedKeys(): Set<string> {
  if (!unsynced) {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(UNSYNCED_KEY) || "[]");
      unsynced = new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);
    } catch { unsynced = new Set(); }
  }
  return unsynced;
}
function writeUnsynced() {
  try { localStorage.setItem(UNSYNCED_KEY, JSON.stringify(Array.from(unsyncedKeys()))); } catch { /* plné úložiště */ }
}

function scheduleFlush(ms = 1500) {
  if (!saveTimer) saveTimer = setTimeout(() => { void flushSaves(); }, ms);
}

// Změny se do databáze posílají dávkově (max. jednou za 1,5 s), ať se nezahltí.
// Když se uložení nepovede, dávka se vrátí do fronty a zkouší se znovu (5 s, 10 s … max. 60 s).
async function flushSaves(closing = false) {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  const db = supabase;
  if (!db || storageLocked || pendingSaves.size === 0) return;
  if (flushing) { scheduleFlush(300); return; }
  flushing = true;
  const batch = Array.from(pendingSaves.entries());
  pendingSaves.clear();
  const rows = batch.map(([key, value]) => ({ store_id: STORE_ID, key, value, updated_at: new Date().toISOString() }));
  let failed: string | null = null;
  try {
    keepaliveOnce = closing;
    const { error } = await db.from("app_state").upsert(rows, { onConflict: "store_id,key" });
    if (error) failed = error.message;
  } catch (e) {
    failed = e instanceof Error ? e.message : "síť";
  }
  keepaliveOnce = false;
  flushing = false;
  if (storageLocked) return;
  if (failed) {
    // Novější hodnota ve frontě má přednost před tou, která se nepovedla odeslat.
    batch.forEach(([key, value]) => { if (!pendingSaves.has(key)) pendingSaves.set(key, value); });
    retryMs = Math.min(retryMs ? retryMs * 2 : 5000, 60000);
    console.warn(`Supabase: uložení se nepovedlo, další pokus za ${retryMs / 1000} s`, failed);
    scheduleFlush(retryMs);
    return;
  }
  retryMs = 0;
  const open = unsyncedKeys();
  let changed = false;
  batch.forEach(([key]) => { if (!pendingSaves.has(key) && open.delete(key)) changed = true; });
  if (changed) writeUnsynced();
  if (pendingSaves.size) scheduleFlush();
}

// Zařadí hodnotu k uložení (prohlížeč hned, databáze dávkově). Stejnou hodnotu podruhé neukládá.
function queueSave(key: string, value: unknown) {
  if (storageLocked) return;
  if (lastQueued.has(key) && lastQueued.get(key) === value) return;
  lastQueued.set(key, value);
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* plné úložiště */ }
  if (!supabase) return;
  remoteCache?.set(key, value);
  pendingSaves.set(key, value);
  const open = unsyncedKeys();
  if (!open.has(key)) { open.add(key); writeUnsynced(); }
  scheduleFlush();
}

// Při zavření nebo přepnutí karty: vezme aktuální hodnoty všech stavů (i ty, co ještě čekají na zpožděné uložení)
// a pošle je jedním požadavkem.
function flushNow() {
  if (storageLocked) return;
  liveValues.forEach((get, key) => queueSave(key, get()));
  void flushSaves(true);
}
if (typeof window !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushNow(); });
  window.addEventListener("pagehide", flushNow);
  window.addEventListener("online", () => { if (pendingSaves.size) void flushSaves(); });
}

// Celý stav prodejny se z databáze načte jedním dotazem (dřív jeden dotaz na každý klíč).
function loadRemote(): Promise<Map<string, unknown> | null> {
  const db = supabase;
  if (!db) return Promise.resolve(null);
  if (!remoteRows) {
    remoteRows = (async () => {
      try {
        const { data, error } = await db.from("app_state").select("key,value").eq("store_id", STORE_ID);
        if (error) {
          console.warn("Supabase: načtení se nepovedlo, použije se záloha v prohlížeči", error.message);
          return null;
        }
        remoteCache = new Map(((data ?? []) as { key: string; value: unknown }[]).map((r) => [r.key, r.value]));
        return remoteCache;
      } catch {
        console.warn("Supabase: načtení se nepovedlo, použije se záloha v prohlížeči");
        return null;
      }
    })();
  }
  return remoteRows;
}

const storage = {
  async load(key: string): Promise<unknown> {
    const remote = await loadRemote();
    const readLocal = (): unknown => {
      const saved = localStorage.getItem(key);
      return saved ? JSON.parse(saved) : null;
    };
    let value: unknown = null;
    if (!remote) {
      // Bez databáze (nebo když je nedostupná) se použije záloha v prohlížeči.
      value = readLocal();
    } else if (unsyncedKeys().has(key)) {
      // Změna z minula, kterou se nepodařilo odeslat: má přednost před databází a pošle se znovu.
      let local: unknown = null;
      try { local = readLocal(); } catch { /* poškozená záloha */ }
      if (local !== null) {
        value = local;
        remote.set(key, local);
        pendingSaves.set(key, local);
        scheduleFlush();
      } else {
        unsyncedKeys().delete(key);
        writeUnsynced();
        value = remote.get(key) ?? null;
      }
    } else {
      // Databáze je hlavní zdroj: když v ní záznam není, začíná se od nuly (ne ze zálohy v prohlížeči).
      value = remote.get(key) ?? null;
      if (value !== null) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* plné úložiště */ } }
    }
    if (value !== null) lastQueued.set(key, value);
    return value;
  },
  async save(key: string, value: unknown): Promise<void> {
    queueSave(key, value);
  },
  // Smaže všechna data této prodejny (databáze i prohlížeč).
  async clearAll(): Promise<void> {
    storageLocked = true;
    pendingSaves.clear();
    unsynced = new Set();
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    Object.keys(localStorage).filter((k) => k.startsWith("sms-")).forEach((k) => localStorage.removeItem(k));
    if (supabase) {
      const { error } = await supabase.from("app_state").delete().eq("store_id", STORE_ID);
      if (error) throw new Error(error.message);
    }
  },
};

// Automatické načtení po otevření stránky a uložení po každé změně.
function usePersisted<T>(key: string, initial: T | (() => T), valid: (x: unknown) => boolean = () => true) {
  const [value, setValue] = useState<T>(initial);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    storage
      .load(key)
      .then((parsed) => {
        if (alive && parsed !== null && valid(parsed)) setValue(parsed as T);
      })
      .catch(() => { /* poškozená data ignorujeme */ })
      .finally(() => { if (alive) setReady(true); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // Ukládání s krátkým zpožděním: při rychlém klikání se neukládá po každém kliku celý stav (plán směn je velký).
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    if (!ready) return;
    const t = window.setTimeout(() => queueSave(key, value), 400);
    return () => window.clearTimeout(t);
  }, [key, value, ready]);
  // Aktuální hodnota je k dispozici pro flushNow (zavření stránky); při odpojení komponenty se uloží hned.
  useEffect(() => {
    if (!ready) return;
    liveValues.set(key, () => latest.current);
    return () => { queueSave(key, latest.current); liveValues.delete(key); };
  }, [key, ready]);
  return [value, setValue, ready] as const;
}
const isEmployeeList = (x: unknown) =>
  Array.isArray(x) &&
  x.every((item) =>
    item && typeof item.id === "string" && typeof item.name === "string" && typeof item.contract === "string" &&
    typeof item.salary === "number" && typeof item.performance === "number" && STATUSES.includes(item.status));
const isRecord = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);

/* ---------- Statistiky zaměstnanců a školení ---------- */

type EmpStats = { hours: number; moves: number; tasks: number; log: string[] };
type StatsMap = Record<string, EmpStats>;
const EMPTY_STATS: EmpStats = { hours: 0, moves: 0, tasks: 0, log: [] };
const addStats = (all: StatsMap, id: string, change: Partial<Omit<EmpStats, "log">>, entry?: string): StatsMap => {
  const cur = all[id] ?? EMPTY_STATS;
  return {
    ...all,
    [id]: {
      hours: cur.hours + (change.hours ?? 0),
      moves: cur.moves + (change.moves ?? 0),
      tasks: cur.tasks + (change.tasks ?? 0),
      log: entry ? [entry, ...cur.log].slice(0, 40) : cur.log,
    },
  };
};

type Onboarding = { startDay: number; trainerId?: string; progress: Record<keyof Skills, number>; daysWorked: number; doneDay?: number };
// Školení může být zaměřené na sekci (naučí se ji lépe) a určené jen pro někoho.
type TrainSection = "Obecné" | "Krabicování" | "Pokladna" | "Pekárna" | "Čerstvost" | "Vedení směny";
type TrainAudience = "Všichni" | "Vedení směny" | "Kmenoví" | "Brigádníci" | "Vybraní";
type Training = {
  id: string; name: string; description: string; mandatory: boolean; created: string; minutes?: number;
  section?: TrainSection; audience?: TrainAudience; assigned?: string[]; // assigned = pro „Vybraní“
};
const TRAIN_SECTIONS: { name: TrainSection; icon: string; effect: string }[] = [
  { name: "Obecné", icon: "✎", effect: "BOZP, pravidla prodejny – bez vlivu na rychlost" },
  { name: "Krabicování", icon: "▤", effect: "doplňuje regály až o 30 % rychleji" },
  { name: "Pokladna", icon: "₭", effect: "na pokladně projde víc zákazníků – tržby až +12 %" },
  { name: "Pekárna", icon: "◐", effect: "peče až o 30 % rychleji" },
  { name: "Čerstvost", icon: "❦", effect: "jako specialista čerstvosti prodá víc čerstvého zboží (až +12 %)" },
  { name: "Vedení směny", icon: "★", effect: "lépe organizuje směnu – tržby až +6 %" },
];
const TRAIN_AUDIENCES: { name: TrainAudience; text: string }[] = [
  { name: "Všichni", text: "všichni zaměstnanci" },
  { name: "Vedení směny", text: "jen vedoucí a zástupci" },
  { name: "Kmenoví", text: "jen kmenoví (HPP)" },
  { name: "Brigádníci", text: "jen brigádníci (DPP, DPČ)" },
  { name: "Vybraní", text: "jen lidé, které vybereš" },
];
// Školení v zázemí: člověk odejde ze svého úseku na danou dobu (reálný čas).
type TrainingSession = { employeeId: string; trainingId: string; startMs: number; durationMs: number };
const isSessions = (x: unknown) => Array.isArray(x) && x.every((t) => t && typeof t.employeeId === "string" && typeof t.startMs === "number");
const trainingMinutes = (t: Training) => t.minutes ?? 10;
type TrainingResult = { progress: number; score: number | null; attempts: number; done: boolean; completedAt: string };
type Results = Record<string, Record<string, TrainingResult>>; // zaměstnanec -> školení -> výsledek
const PASS_SCORE = 60;

const initialTrainings = (): Training[] =>
  DEMO_DATA
    ? [
        { id: "t1", name: "BOZP a požární ochrana", description: "Bezpečnost práce, únikové cesty, hasicí přístroje, manipulace s paletami.", mandatory: true, created: "Den 1 · 06:00" },
        { id: "t2", name: "Obsluha pokladny", description: "Otevření a uzavření pokladny, storno, vratky, kontrola věku u alkoholu.", mandatory: false, created: "Den 1 · 06:00" },
      ]
    : [];

// Pro koho školení je.
const canTake = (e: { id: string; contract: Contract; role?: string }, t: Training) => {
  const a = t.audience ?? "Všichni";
  if (a === "Vedení směny") return !!e.role || e.id.startsWith("mgr-");
  if (a === "Kmenoví") return !isBrigadnik(e);
  if (a === "Brigádníci") return isBrigadnik(e);
  if (a === "Vybraní") return (t.assigned ?? []).includes(e.id);
  return true;
};
// Úroveň v sekci (0–3): součet úspěšně dokončených školení té sekce, vážený výsledkem.
const trainLevel = (employeeId: string, section: TrainSection, trainings: Training[], results: Results) =>
  Math.min(3, trainings.filter((t) => t.section === section).reduce((n, t) => {
    const r = results[employeeId]?.[t.id];
    return n + (r?.done ? (r.score ?? 60) / 100 : 0);
  }, 0));
// Aktuální školení a výsledky pro výpočty mimo komponenty (rychlost doplňování) – nastavuje se při každém vykreslení hry.
const TRAIN_REG: { trainings: Training[]; results: Results } = { trainings: [], results: {} };
const lvlOf = (employeeId: string, section: TrainSection) => trainLevel(employeeId, section, TRAIN_REG.trainings, TRAIN_REG.results);
// Vliv proškolených lidí na směně na tržby: celkově (pokladna, vedení) a u čerstvého zboží.
const trainSalesBoost = (members: Member[], trainings: Training[], results: Results) => {
  const lv = (id: string, sec: TrainSection) => trainLevel(id, sec, trainings, results);
  const cash = Math.min(0.12, members.filter((m) => m.position === "Hlavní pokladní" || m.coversCash).reduce((n, m) => n + lv(m.employeeId, "Pokladna") * 0.04, 0));
  const lead = Math.min(0.06, members.filter((m) => m.position === "Vedení směny").reduce((n, m) => n + lv(m.employeeId, "Vedení směny") * 0.02, 0));
  const fresh = Math.min(0.12, Math.max(0, ...members.filter((m) => m.fresh).map((m) => lv(m.employeeId, "Čerstvost") * 0.04)));
  return { all: 1 + cash + lead, fresh: 1 + fresh };
};

const trainingSummary = (employeeId: string, trainings: Training[], results: Results) => {
  const mine = results[employeeId] ?? {};
  const done = trainings.filter((t) => mine[t.id]?.done);
  const scores = done.map((t) => mine[t.id]?.score ?? 0);
  return {
    done: done.length,
    total: trainings.length,
    avg: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
  };
};

/* ---------- Obsazení jedné směny: kdo co dělá ---------- */

function CoverageGrid({ cov }: { cov: Coverage }) {
  return (
    <div className="coverage">
      <div className={`coverage-item ${cov.absent > 0 ? "low" : ""}`}>
        <span>Přítomno na směně</span><strong>{cov.present} / {cov.total}</strong>
      </div>
      {cov.rows.filter((r) => r.need > 0 || r.count > 0).map((r) => (
        <div key={r.name} className={`coverage-item ${r.count < r.need ? "low" : ""}`}>
          <span>{r.name}</span><strong>{r.count} / {r.need}</strong>
        </div>
      ))}
      {cov.totalNeed > 0 && (
        <div className={`coverage-item ${cov.present < cov.totalNeed ? "low" : ""}`}>
          <span>Potřeba lidí</span><strong>{cov.present} / {cov.totalNeed}</strong>
        </div>
      )}
      {(cov.cashNeed > 0 || cov.cash > 0) && (
        <div className={`coverage-item ${cov.cash < cov.cashNeed ? "low" : ""}`}>
          <span>Odbíhají na pokladny 2–4</span><strong>{cov.cash}</strong>
        </div>
      )}
      {cov.freshNeed > 0 && (
        <div className={`coverage-item ${cov.fresh < cov.freshNeed ? "low" : ""}`}>
          <span>Specialista čerstvosti</span><strong>{cov.fresh ? "✓ vybrán" : "nevybrán"}</strong>
        </div>
      )}
    </div>
  );
}

function MissingLine({ cov }: { cov: Coverage }) {
  return (
    <p style={{ margin: "8px 0 12px", fontSize: 13, fontWeight: 600, color: cov.missing.length ? "#b42318" : "#16743a" }}>
      {cov.missing.length
        ? `Chybí: ${missingText(cov)}. Směna může běžet i tak – lidi dorovnej, až to půjde.`
        : "✓ Směna je plně obsazená."}
    </p>
  );
}

// Rychlý přesun člověka na jiný úsek během běžící směny (např. z vybalování na pekárnu).
function MoveRow({ shifts, employees, onMove }: {
  shifts: Shift[];
  employees: Employee[];
  onMove: (shiftId: string, employeeId: string, to: Position) => void;
}) {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const people = shifts.flatMap((s) =>
    s.members.filter((x) => isPresent(byId.get(x.employeeId))).map((x) => ({ shiftId: s.id, x }))
  );
  const [who, setWho] = useState("");
  const [to, setTo] = useState<Position>("Pekař");
  const current = people.find((p) => p.x.employeeId === who) ?? people[0];
  if (people.length === 0) return null;
  return (
    <div className="add-row">
      <select value={current?.x.employeeId ?? ""} onChange={(e) => setWho(e.target.value)}>
        {people.map(({ x }) => (
          <option key={x.employeeId} value={x.employeeId}>
            {byId.get(x.employeeId)?.name} ({byId.get(x.employeeId)?.contract}{byId.get(x.employeeId)?.guestOf ? `, půjčený – ${byId.get(x.employeeId)?.guestOf?.replace("Prodejna ", "")}` : ""}) – teď: {x.position}
          </option>
        ))}
      </select>
      <select value={to} onChange={(e) => setTo(e.target.value as Position)}>
        {POSITIONS.filter((p) => p.name !== "Bez pozice" && !INV_POS.includes(p.name)).map((p) => <option key={p.name}>{p.name}</option>)}
      </select>
      <button
        className="start-button"
        disabled={!current || current.x.position === to || (to === "Vedení směny" && !canLead(byId.get(current.x.employeeId))) || (to === "Pekař" && !hasFocus(byId.get(current.x.employeeId), "Pekárna"))}
        onClick={() => current && onMove(current.shiftId, current.x.employeeId, to)}
      >
        ⇄ Přesunout
      </button>
    </div>
  );
}

// Povinný nepřetržitý odpočinek mezi směnami (zákoník práce § 90: aspoň 11 h během 24 h).
const MIN_REST_H = 11;
const shiftSpan = (s: Shift, d: number): [number, number] => {
  const st = (d - 1) * 1440 + toMin(s.start);
  let en = (d - 1) * 1440 + toMin(s.end);
  if (en <= st) en += 1440;
  return [st, en];
};
// Vrátí důvod, proč člověk na směnu v den d nemůže (krátký odpočinek před/po), nebo null.
// Začátek a konec práce člověka ve směně v minutách od začátku hry – s jeho vlastním časem, pokud ho má.
const memberSpan = (s: Shift, d: number, employeeId: string): [number, number] => {
  const x = s.members.find((m) => m.employeeId === employeeId);
  const t = x ? memberTimes(s, x) : { start: s.start, end: s.end };
  const st = (d - 1) * 1440 + toMin(t.start);
  let en = (d - 1) * 1440 + toMin(t.end);
  if (en <= st) en += 1440;
  return [st, en];
};
// Nejdřívější příchod, kterým se dodrží odpočinek po směně z předchozího dne (null = není potřeba nebo to pozdějším příchodem nejde).
function lateStartFor(employeeId: string, d: number, shift: Shift, planOfDay: (dd: number) => Shift[]): string | null {
  if (d < 2) return null;
  const [st, en] = memberSpan(shift, d, employeeId);
  const prev = planOfDay(d - 1).find((x) => x.members.some((m) => m.employeeId === employeeId));
  if (!prev) return null;
  const oe = memberSpan(prev, d - 1, employeeId)[1];
  const need = Math.ceil((oe + MIN_REST_H * 60) / 15) * 15;
  if (need <= st || need > en - 120) return null; // aspoň 2 hodiny práce musí zbýt
  const next = planOfDay(d + 1).find((x) => x.members.some((m) => m.employeeId === employeeId));
  if (next && memberSpan(next, d + 1, employeeId)[0] - en < MIN_REST_H * 60) return null;
  return minToTime(need - (d - 1) * 1440);
}
function restIssueFor(employeeId: string, d: number, shift: Shift, planOfDay: (dd: number) => Shift[], label?: (dd: number) => string): string | null {
  const [st, en] = memberSpan(shift, d, employeeId);
  for (const dd of [d - 1, d + 1]) {
    if (dd < 1) continue; // před začátkem hry se nepracovalo
    const other = planOfDay(dd).find((x) => x.members.some((m) => m.employeeId === employeeId));
    if (!other) continue;
    const [os, oe] = memberSpan(other, dd, employeeId);
    const gap = dd < d ? st - oe : os - en;
    if (gap < MIN_REST_H * 60) {
      const when = label ? label(dd) : dd < d ? "den předtím" : "den potom";
      return `${dd < d ? "předtím" : "potom"} ${other.name.toLowerCase()} (${when}) – odpočinek jen ${Math.max(0, Math.floor(gap / 60))} h, min. ${MIN_REST_H} h`;
    }
  }
  return null;
}

// Nováček ↔ trenér v plánu: jsou na stejné směně? (d = den plánu, null = šablona)
type PairInfo = { text: string; ok: boolean; bringId?: string };
function pairingInfo(e: Employee, shift: Shift, plan: Shift[], byId: Map<string, Employee>, d: number | null): PairInfo | null {
  const inRange = (ob: Onboarding) => ob.doneDay == null && (d == null || (d >= ob.startDay && d < ob.startDay + ONBOARDING_DAYS));
  const shiftOf = (id: string) => plan.find((x) => x.members.some((m) => m.employeeId === id));
  const ob = e.onboarding;
  if (ob && inRange(ob) && e.terminatedDay == null) {
    const dayTxt = d == null ? "" : ` ${d - ob.startDay + 1}/${ONBOARDING_DAYS}`;
    if (!ob.trainerId) return { text: `◎ V zaučení${dayTxt} · nemá trenéra`, ok: false };
    const tr = byId.get(ob.trainerId);
    const trShift = shiftOf(ob.trainerId);
    if (trShift?.id === shift.id) return { text: `◎ V zaučení${dayTxt} · trenér ${tr?.name ?? ""} je s ním na směně ✓`, ok: true };
    if (tr && tr.status !== "Aktivní") return { text: `◎ V zaučení${dayTxt} · trenér ${tr.name} ten den nemůže (${tr.status.toLowerCase()})`, ok: false };
    return { text: `◎ V zaučení${dayTxt} · trenér ${tr?.name ?? "?"} je ${trShift ? `na směně ${trShift.name}` : "mimo plán"}`, ok: false, bringId: ob.trainerId };
  }
  const mine = [...byId.values()].filter((t) => t.onboarding && t.onboarding.trainerId === e.id && inRange(t.onboarding) && t.terminatedDay == null);
  if (mine.length === 0) return null;
  const parts = mine.map((t) => {
    const ts = shiftOf(t.id);
    return `${t.name} ${ts?.id === shift.id ? "✓" : ts ? `(je na ${ts.name.toLowerCase()})` : "(není v plánu)"}`;
  });
  return { text: `◎ Zaučuje: ${parts.join(", ")}`, ok: mine.every((t) => shiftOf(t.id)?.id === shift.id) };
}

function ShiftCrew({ shift, employees, onChange, restIssue, pairInfo, onBringTrainer }: {
  shift: Shift;
  employees: Employee[];
  onChange: (members: Member[]) => void;
  restIssue?: (employeeId: string) => string | null;
  pairInfo?: (employeeId: string) => PairInfo | null;
  onBringTrainer?: (trainerId: string) => void;
}) {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const cov = coverageOf(shift.members, employees, needsOf(shift));
  const update = (id: string, patch: Partial<Member>) =>
    onChange(shift.members.map((x) => (x.employeeId === id ? { ...x, ...patch } : x)));
  // Řazení podle úseku, ať jsou stejné pozice pohromadě.
  const sorted = [...shift.members].sort((a, b) => positionOrder(a.position) - positionOrder(b.position));

  return (
    <>
      <CoverageGrid cov={cov} />
      <MissingLine cov={cov} />

      <div className="employee-table crew">
        <div className="table-header">
          <span>ZAMĚSTNANEC</span><span>ÚKOL NA SMĚNĚ</span><span>POKLADNY / ČERSTVOST</span><span>DOCHÁZKA</span><span>AKCE</span>
        </div>
        {shift.members.length === 0 && <div className="empty-employees">Na směně zatím nikdo není.</div>}
        {sorted.map((x, index) => {
          const e = byId.get(x.employeeId);
          if (!e) return null;
          return (
            <div className="employee-row" key={x.employeeId}>
              <div className="employee-name">
                <div className={`employee-avatar avatar-${index % 5}`}>{initials(e.name)}</div>
                <div>
                  <strong>{e.name}</strong>
                  {e.guestOf ? (
                    <span style={{ color: "#2456b8", fontWeight: 700 }}>⇄ Půjčený z jiné prodejny: {e.guestOf.replace("Prodejna ", "")} · {e.contract}</span>
                  ) : (
                    <span>{isBrigadnik(e) ? `Brigádník ${e.contract} · chodí ${daysText(workDaysOf(e))}` : "Kmenový · HPP"}</span>
                  )}
                  {restIssue?.(x.employeeId) && (
                    <small style={{ display: "block", color: "#b42318", fontWeight: 700 }}>⚠ Nesmí: {restIssue(x.employeeId)}</small>
                  )}
                  {(() => {
                    const pi = pairInfo?.(x.employeeId);
                    if (!pi) return null;
                    return (
                      <small style={{ display: "block", color: pi.ok ? "#16743a" : "#b54708", fontWeight: 700 }}>
                        {pi.text}
                        {pi.bringId && onBringTrainer && (
                          <button className="skip-button" style={{ marginLeft: 8, padding: "2px 8px", fontSize: 11 }} onClick={() => onBringTrainer(pi.bringId as string)}>
                            Přidat trenéra sem
                          </button>
                        )}
                      </small>
                    );
                  })()}
                </div>
              </div>
              <div>
                <select className="assign-select" value={x.position} onChange={(ev) => update(x.employeeId, { position: ev.target.value as Position })}>
                  {positionsFor(e, x.position, shift).map((p) => <option key={p.name}>{p.name}</option>)}
                </select>
                {x.position === "Vedení směny" && !canLead(e) && (
                  <small style={{ display: "block", color: "#b42318", fontWeight: 600, marginTop: 3 }}>Nemůže vést směnu – {isBrigadnik(e) ? "je brigádník" : "nemá roli vedoucího"}</small>
                )}
              </div>
              <div>
                {hasFocus(e, "Čerstvost") && !isMidShift(shift) && (
                  <label className="check" style={{ display: "block", marginBottom: 4 }} title="Specialista čerstvosti – jeden z vedení">
                    <input type="checkbox" checked={!!x.fresh}
                      onChange={(ev) => onChange(shift.members.map((y) => ({ ...y, fresh: y.employeeId === x.employeeId ? ev.target.checked || undefined : undefined })))} />
                    Specialista čerstvosti
                  </label>
                )}
                {isMidShift(shift) ? (
                  <span className="muted-text">—</span>
                ) : x.position === "Hlavní pokladní" ? (
                  <span className="muted-text">Pokladna č. 1</span>
                ) : (
                  <label className="check">
                    <input type="checkbox" checked={x.coversCash} onChange={(ev) => update(x.employeeId, { coversCash: ev.target.checked })} />
                    Odbíhá na pokladnu 2–4
                  </label>
                )}
              </div>
              <div><span className={`employee-status ${tone(e.status)}`}><i />{e.status}</span></div>
              <button className="dismiss-button" onClick={() => onChange(shift.members.filter((y) => y.employeeId !== x.employeeId))}>Odebrat</button>
            </div>
          );
        })}
      </div>
    </>
  );
}

// Plán směn – vzhled (scoped .pln-*): týdenní přehled + nástěnka se „sloty“ pozic.
const PLN_CSS = `
.pln { margin-top: 22px; display: grid; gap: 18px; }
.pln-card { background: #fff; border: 1px solid #e7ebf2; border-radius: 18px; padding: 20px 22px; box-shadow: 0 1px 2px rgba(16,24,40,.04); }
.pln-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 14px; flex-wrap: wrap; margin-bottom: 14px; }
.pln-head h2 { margin: 0; font-size: 20px; font-weight: 800; color: #101828; letter-spacing: -.01em; }
.pln-head p { margin: 4px 0 0; font-size: 13px; color: #667085; max-width: 640px; line-height: 1.45; }
.pln-days { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; }
.pln-day { flex: 0 0 auto; min-width: 92px; border: 1px solid #e4e7ec; background: #fff; border-radius: 12px; padding: 8px 12px; text-align: left; cursor: pointer;
  font: inherit; color: #344054; transition: border-color .15s, box-shadow .15s, background .15s; }
.pln-day:hover { border-color: #b8c4da; }
.pln-day.sel { border-color: #2563eb; background: #eff4ff; box-shadow: 0 0 0 3px rgba(37,99,235,.12); }
.pln-day small { display: block; font-size: 11px; color: #667085; text-transform: uppercase; letter-spacing: .06em; font-weight: 700; }
.pln-day strong { display: flex; align-items: center; gap: 6px; font-size: 15px; color: #101828; margin-top: 2px; }
.pln-day em { display: block; font-style: normal; font-size: 11px; color: #98a2b3; margin-top: 2px; }
.pln-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: 0 0 8px; }
.pln-dot.ok { background: #16a34a; } .pln-dot.warn { background: #f59e0b; } .pln-dot.bad { background: #dc2626; } .pln-dot.none { background: #d0d5dd; }
.pln-matrix { overflow-x: auto; margin-top: 14px; }
.pln-matrix table { border-collapse: separate; border-spacing: 6px; width: 100%; min-width: 820px; }
.pln-matrix th { font-size: 11px; color: #667085; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; text-align: left; padding: 0 4px; }
.pln-matrix th.rowh { width: 120px; }
.pln-rowname { font-size: 13px; font-weight: 800; color: #101828; }
.pln-rowname small { display: block; font-weight: 500; color: #98a2b3; font-size: 11px; }
.pln-cell { border: 1px solid #edf0f4; border-radius: 12px; padding: 8px 9px; vertical-align: top; cursor: pointer; background: #fcfcfd; min-width: 96px; transition: border-color .15s, background .15s; }
.pln-cell:hover { border-color: #b8c4da; background: #fff; }
.pln-cell.sel { border-color: #2563eb; background: #f5f8ff; }
.pln-cell .bar { height: 5px; border-radius: 5px; background: #eef1f6; overflow: hidden; margin: 2px 0 6px; }
.pln-cell .bar i { display: block; height: 100%; border-radius: 5px; }
.pln-cell .num { display: flex; justify-content: space-between; font-size: 12px; font-weight: 800; color: #101828; }
.pln-cell .num span { font-weight: 600; font-size: 11px; }
.pln-faces { display: flex; flex-wrap: wrap; gap: 3px; }
.pln-face { width: 22px; height: 22px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 9px; font-weight: 800; color: #fff; position: relative; }
.pln-face.off { opacity: .35; }
.pln-face b { position: absolute; right: -3px; top: -3px; width: 10px; height: 10px; border-radius: 50%; border: 2px solid #fff; }
.pln-legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: #667085; margin-top: 10px; }
.pln-legend span { display: inline-flex; align-items: center; gap: 6px; }
.pln-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: #f8fafc; border: 1px solid #e7ebf2; border-radius: 14px; padding: 10px 14px; font-size: 13px; color: #344054; }
.pln-bar .grow { flex: 1; min-width: 220px; }
.pln-btn { border: 1px solid #d0d5dd; background: #fff; color: #344054; border-radius: 10px; padding: 7px 12px; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.pln-btn:hover { background: #f9fafb; }
.pln-btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
.pln-btn.primary:hover { background: #1d4ed8; }
.pln-sum { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; }
.pln-sumitem { border-radius: 14px; padding: 12px 14px; border: 1px solid #e7ebf2; background: #fff; }
.pln-sumitem span { font-size: 12px; color: #667085; font-weight: 600; }
.pln-sumitem strong { display: block; font-size: 18px; color: #101828; margin: 3px 0 2px; }
.pln-sumitem small { font-size: 12px; font-weight: 700; }
.pln-board { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; }
.pln-shift { background: #fff; border: 1px solid #e7ebf2; border-radius: 18px; overflow: hidden; box-shadow: 0 1px 2px rgba(16,24,40,.05); min-width: 0; }
.pln-shift-top { padding: 14px 20px 12px; color: #fff; }
.pln-shift-top .row { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.pln-shift-top h3 { margin: 0; font-size: 17px; font-weight: 800; color: #fff; }
.pln-shift-top .time { display: inline-flex; align-items: center; gap: 4px; background: rgba(255,255,255,.18); border-radius: 10px; padding: 3px 6px; }
.pln-shift-top .time input { background: transparent; border: 0; color: #fff; font: inherit; font-size: 13px; font-weight: 700; width: 74px; color-scheme: dark; }
.pln-shift-top .meta { display: flex; gap: 12px; flex-wrap: wrap; font-size: 12px; margin-top: 8px; color: rgba(255,255,255,.88); }
.pln-shift-top .prog { height: 6px; border-radius: 6px; background: rgba(255,255,255,.25); margin-top: 10px; overflow: hidden; }
.pln-shift-top .prog i { display: block; height: 100%; background: #fff; border-radius: 6px; }
.pln-shift.t0 .pln-shift-top { background: linear-gradient(135deg, #b45309, #f59e0b); }
.pln-shift.t1 .pln-shift-top { background: linear-gradient(135deg, #6d28d9, #a855f7); }
.pln-shift.t2 .pln-shift-top { background: linear-gradient(135deg, #1e40af, #3b82f6); }
.pln-shift.t3 .pln-shift-top { background: linear-gradient(135deg, #0f766e, #14b8a6); }
.pln-shift-body { padding: 14px 16px 16px; display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 12px; align-items: start; }
.pln-sec { border: 1px solid #eef1f6; border-radius: 14px; padding: 10px; background: #fcfcfd; min-width: 0; }
.pln-sec.low { border-color: #fecaca; background: #fff8f8; }
.pln-sec.warn { border-color: #fde68a; background: #fffcf0; }
.pln-sec-h { display: flex; align-items: center; gap: 8px; margin-bottom: 7px; }
.pln-ico { width: 24px; height: 24px; border-radius: 8px; display: grid; place-items: center; font-size: 12px; font-weight: 800; background: #eef2ff; color: #3730a3; flex: 0 0 24px; }
.pln-sec-h b { font-size: 13px; color: #101828; }
.pln-sec-h small { display: none; }
.pln-sec-h b { line-height: 1.2; }
.pln-cnt { margin-left: auto; font-size: 12px; font-weight: 800; border-radius: 20px; padding: 2px 9px; background: #ecfdf3; color: #067647; white-space: nowrap; }
.pln-cnt.low { background: #fee4e2; color: #b42318; }
.pln-cnt.free { background: #f2f4f7; color: #475467; }
.pln-person { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; column-gap: 8px; row-gap: 6px; align-items: center; background: #fff; border: 1px solid #e7ebf2; border-radius: 12px; padding: 8px; margin-top: 6px; min-width: 0; }
.pln-person.out { opacity: .55; }
.pln-person .av { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-size: 11px; font-weight: 800; }
.pln-person .who { min-width: 0; }
.pln-person .who strong { display: block; font-size: 13px; color: #101828; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pln-tags { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 2px; }
.pln-tag { font-size: 10px; font-weight: 800; border-radius: 6px; padding: 1px 6px; background: #f2f4f7; color: #475467; }
.pln-tag.hpp { background: #eff4ff; color: #1d4ed8; } .pln-tag.br { background: #fef6e7; color: #b54708; }
.pln-tag.guest { background: #e0f2fe; color: #0369a1; } .pln-tag.bad { background: #fee4e2; color: #b42318; }
.pln-tag.ok { background: #dcfae6; color: #067647; } .pln-tag.mid { background: #fef0c7; color: #93370d; }
.pln-person .acts { grid-column: 1 / -1; display: flex; gap: 5px; align-items: center; flex-wrap: wrap; padding-top: 6px; border-top: 1px dashed #eef1f6; }
.pln-person .acts select { margin-left: auto; flex: 1 1 100px; min-width: 0; max-width: none; }
.pln-person select { max-width: 140px; font: inherit; font-size: 11px; border: 1px solid #e4e7ec; border-radius: 8px; padding: 3px 4px; background: #f9fafb; color: #344054; }
.pln-tgl { font: inherit; font-size: 11px; font-weight: 800; border: 1px solid #e4e7ec; background: #fff; color: #98a2b3; border-radius: 8px; padding: 3px 7px; cursor: pointer; white-space: nowrap; }
.pln-tgl.on { background: #ecfdf3; border-color: #a6f4c5; color: #067647; }
.pln-tgl.cash.on { background: #f4f3ff; border-color: #d9d6fe; color: #5925dc; }
.pln-x { border: 0; background: transparent; color: #98a2b3; font-size: 16px; line-height: 1; cursor: pointer; padding: 2px 4px; border-radius: 6px; }
.pln-x:hover { background: #fee4e2; color: #b42318; }
.pln-note { grid-column: 1 / -1; font-size: 11px; font-weight: 700; line-height: 1.5; }
.pln-note button { margin-left: 6px; font: inherit; font-size: 11px; font-weight: 800; border: 1px solid #fcd34d; background: #fffbeb; color: #92400e; border-radius: 7px; padding: 1px 7px; cursor: pointer; }
.pln-slot { margin-top: 6px; border: 1.5px dashed #cfd6e3; border-radius: 12px; display: flex; align-items: center; gap: 8px; padding: 5px 8px; background: #fff; }
.pln-sec.low .pln-slot { border-color: #f6a9a3; }
.pln-slot i { font-style: normal; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: #f2f4f7; color: #667085; font-weight: 800; flex: 0 0 26px; }
.pln-slot select { flex: 1; min-width: 0; width: 100%; border: 0; background: transparent; font: inherit; font-size: 13px; color: #475467; cursor: pointer; padding: 4px 0; }
.pln-foot { grid-column: 1 / -1; display: flex; gap: 6px; flex-wrap: wrap; border-top: 1px dashed #e4e7ec; padding-top: 10px; }
.pln-shift.is-mid .pln-shift-body { grid-template-columns: minmax(0, 1fr); }
.pln-shift.is-mid .pln-sec { max-width: 560px; }
.pln-cnt.over { background: #fef0c7; color: #93370d; }
.pln-chip { font-size: 11px; font-weight: 700; border-radius: 20px; padding: 3px 10px; background: #f2f4f7; color: #475467; }
.pln-chip.ok { background: #dcfae6; color: #067647; } .pln-chip.warn { background: #fef0c7; color: #93370d; } .pln-chip.bad { background: #fee4e2; color: #b42318; }
.pln-chip.cash { background: #f4f3ff; color: #5925dc; }
.pln-empty { text-align: center; color: #98a2b3; font-size: 13px; padding: 26px; border: 1.5px dashed #e4e7ec; border-radius: 14px; }

/* --- Kompaktní editor dne (pe-*) – střídmý profesionální vzhled --- */
.pe-alert { background: #fffbfa; border: 1px solid #fda29b; color: #7a271a; border-radius: 10px; padding: 10px 14px; font-size: 13px; line-height: 1.45; }
.pe-wrap { background: #fff; border: 1px solid #e4e7ec; border-radius: 12px; padding: 16px; display: grid; gap: 12px; }
.pe-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: #475467; }
.pln-btn.sm { padding: 2px 8px; font-size: 12px; border-radius: 6px; }
.pe-shift { border: 1px solid #e4e7ec; border-radius: 10px; background: #fff; overflow: hidden; }
.pe-sh { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; padding: 10px 14px; cursor: pointer; user-select: none; background: #f9fafb; border-bottom: 1px solid #eaecf0; }
.pe-sh:hover { background: #f2f4f7; }
.pe-sh h3 { margin: 0; font-size: 14px; font-weight: 700; color: #101828; letter-spacing: 0; }
.pe-chev { color: #98a2b3; font-size: 11px; width: 10px; }
.pe-time { display: inline-flex; align-items: center; gap: 2px; background: #fff; border: 1px solid #d0d5dd; border-radius: 6px; padding: 0 4px; font-size: 13px; color: #475467; cursor: default; }
.pe-time input { border: 0; background: transparent; font: inherit; font-weight: 500; color: #344054; width: 70px; }
.pe-stat { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; color: #344054; }
.pe-stat::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: #12b76a; }
.pe-stat.warn::before { background: #f79009; }
.pe-stat.bad::before { background: #f04438; }
.pe-stat.none::before { background: #98a2b3; }
.pe-stat.bad { color: #b42318; }
.pe-stat.warn { color: #b54708; }
.pe-meta { font-size: 12px; color: #667085; margin-left: auto; }
.pe-prog { display: none; }
.pe-body { padding: 0 14px 6px; }
.pe-cols, .pe-row { display: grid; grid-template-columns: 230px 70px minmax(0, 1fr); align-items: center; gap: 4px 12px; }
.pe-cols { padding: 8px 0 6px; font-size: 11px; font-weight: 600; color: #667085; text-transform: uppercase; letter-spacing: .04em; border-bottom: 1px solid #eaecf0; }
.pe-row { padding: 7px 0; border-bottom: 1px solid #f2f4f7; }
.pe-row:last-child { border-bottom: 0; }
.pe-pos { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pe-pos .ic { width: 18px; text-align: center; font-size: 12px; color: #98a2b3; flex: 0 0 18px; }
.pe-pos .lb { font-size: 13px; font-weight: 500; color: #344054; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pe-ct { font-size: 13px; font-variant-numeric: tabular-nums; color: #475467; }
.pe-ct.low { color: #b42318; font-weight: 600; }
.pe-people { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-width: 0; }
.pe-pill { position: relative; display: inline-flex; align-items: center; gap: 7px; height: 28px; border: 1px solid #d0d5dd; background: #fff; border-radius: 6px; padding: 0 9px 0 3px; font: inherit; font-size: 13px; color: #101828; cursor: pointer; max-width: 100%; }
.pe-pill:hover { background: #f9fafb; }
.pe-pill.on { border-color: #1d4ed8; box-shadow: 0 0 0 2px rgba(29,78,216,.15); }
.pe-pill.warn { border-color: #fec84b; }
.pe-pill.bad { border-color: #fda29b; }
.pe-pill.out { color: #98a2b3; text-decoration: line-through; }
.pe-pill .av { width: 22px; height: 22px; border-radius: 4px; background: #f2f4f7; color: #475467; font-size: 10px; font-weight: 600; display: inline-grid; place-items: center; flex: 0 0 22px; }
.pe-pill .nm { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pe-pill em { font-style: normal; font-size: 11px; font-weight: 500; color: #667085; }
.pe-pill em.br, .pe-pill em.g { border: 1px solid #e4e7ec; border-radius: 4px; padding: 0 4px; }
.pe-pill { padding-right: 3px; gap: 2px; cursor: grab; }
.pe-pill:active { cursor: grabbing; }
.pe-open { display: inline-flex; align-items: center; gap: 7px; cursor: pointer; padding-right: 4px; min-width: 0; }
.pe-act { border: 0; background: transparent; color: #98a2b3; font: inherit; font-size: 12px; line-height: 1; width: 20px; height: 20px; border-radius: 4px; cursor: pointer; display: none; }
.pe-act.is-on { display: inline-block; color: #344054; background: #f2f4f7; }
.pe-act.rm { display: inline-block; font-size: 15px; }
.pe-pill:hover .pe-act { display: inline-block; }
.pe-act:hover { background: #eaecf0; color: #101828; }
.pe-act.rm:hover { background: #fef3f2; color: #b42318; }
.pe-row.drop, .pe-sh.drop { background: #eff4ff; outline: 2px dashed #84adff; outline-offset: -2px; }
.pe-pill .dot { position: absolute; top: -3px; right: -3px; width: 8px; height: 8px; border-radius: 50%; background: #f79009; border: 2px solid #fff; }
.pe-pill.bad .dot { background: #f04438; }
.pe-people .pln-slot { margin: 0; padding: 0 0 0 6px; border: 1px dashed #d0d5dd; border-radius: 6px; background: #fff; height: 28px; min-height: 0; width: auto; display: inline-flex; align-items: center; gap: 2px; box-shadow: none; }
.pe-people .pln-slot i { font-style: normal; color: #667085; background: none; width: auto; height: auto; }
.pe-people .pln-slot select { width: auto; max-width: 230px; font-size: 12px; padding: 2px 4px; color: #475467; background: transparent; border: 0; }
.pe-edit { grid-column: 1 / -1; background: #f9fafb; border: 1px solid #e4e7ec; border-radius: 8px; padding: 10px 12px; margin: 4px 0; display: grid; gap: 8px; }
.pe-edit-h { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 14px; color: #101828; }
.pe-edit-a { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pe-edit-a label { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: #475467; }
.pe-edit-a select { border: 1px solid #d0d5dd; border-radius: 6px; padding: 5px 8px; font: inherit; font-size: 13px; background: #fff; }
.pe-edit-n { font-size: 12px; line-height: 1.5; }
.pe-edit .pln-tag { background: #fff; border: 1px solid #e4e7ec; color: #475467; }
.pe-edit .pln-tgl { border-radius: 6px; }
.pe-note { font-size: 12px; margin-top: 6px; }
.pe-note.warn { color: #b54708; }
.pln-cell .miss { font-size: 11px; font-weight: 600; color: #b42318; line-height: 1.3; margin-top: 2px; }
.pln-cell .ok { font-size: 11px; color: #98a2b3; }
.pln-dayh { cursor: pointer; border-radius: 10px; padding: 4px 6px !important; }
.pln-dayh:hover { background: #f2f4f7; }
.pln-dayh.sel { background: #eff4ff; color: #1d4ed8 !important; }
.pln-dayh em { display: block; font-style: normal; font-weight: 500; text-transform: none; letter-spacing: 0; font-size: 11px; color: #98a2b3; }
@media (max-width: 720px) { .pe-row, .pe-cols { grid-template-columns: 1fr 60px; } .pe-people { grid-column: 1 / -1; } .pe-meta { margin-left: 0; } }

/* --- Jednotný střídmý vzhled celé stránky Plán směn --- */
.pln { gap: 14px; }
.pln-card { border-radius: 12px; box-shadow: none; border-color: #e4e7ec; padding: 18px 20px; }
.pln-head h2 { font-size: 17px; font-weight: 700; letter-spacing: 0; }
.pln-head p { font-size: 13px; }
.pln-btn { border-radius: 8px; font-weight: 600; }
.pln-btn.primary { background: #1d4ed8; border-color: #1d4ed8; }
.pln-bar { border-radius: 10px; background: #fff; border-color: #e4e7ec; }
.pln-day { border-radius: 8px; }
.pln-day.sel { border-color: #1d4ed8; background: #f5f8ff; box-shadow: none; }
.pln-matrix table { border-spacing: 0; }
.pln-matrix th { font-weight: 600; letter-spacing: .03em; padding: 6px; border-bottom: 1px solid #eaecf0; }
.pln-matrix td { border-bottom: 1px solid #f2f4f7; }
.pln-cell { border: 0; border-radius: 0; background: #fff; padding: 8px; }
.pln-cell:hover { background: #f9fafb; }
.pln-cell.sel { background: #f5f8ff; }
.pln-cell .bar { height: 3px; }
.pln-rowname { font-weight: 700; font-size: 13px; }
.pln-dot { width: 7px; height: 7px; flex: 0 0 7px; }
.pln-dot.ok { background: #12b76a; } .pln-dot.warn { background: #f79009; } .pln-dot.bad { background: #f04438; }
.pln-dayh.sel { background: #f5f8ff; color: #1d4ed8 !important; }

/* --- Přepínač a měsíční kalendář --- */
.pln-seg { display: inline-flex; border: 1px solid #d0d5dd; border-radius: 8px; overflow: hidden; }
.pln-seg button { border: 0; border-left: 1px solid #d0d5dd; background: #fff; font: inherit; font-size: 13px; font-weight: 600; color: #344054; padding: 6px 12px; cursor: pointer; }
.pln-seg button:first-child { border-left: 0; }
.pln-seg button.on { background: #f2f4f7; color: #101828; }
.pln-seg button:disabled { color: #d0d5dd; cursor: default; }
.pln-cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; margin-top: 14px; }
.pln-cal-h { font-size: 11px; font-weight: 600; color: #667085; text-transform: uppercase; letter-spacing: .04em; padding: 0 4px 2px; }
.pln-cal-d { display: flex; flex-direction: column; gap: 3px; align-items: stretch; text-align: left; min-height: 104px; border: 1px solid #e4e7ec; border-radius: 8px; background: #fff; padding: 7px 8px; font: inherit; cursor: pointer; }
.pln-cal-d:hover { border-color: #98a2b3; }
.pln-cal-d.sel { border-color: #1d4ed8; box-shadow: 0 0 0 2px rgba(29,78,216,.15); }
.pln-cal-d.today .dt { color: #1d4ed8; }
.pln-cal-d.past { background: #f9fafb; border-color: #f2f4f7; cursor: default; }
.pln-cal-d.past .dt { color: #d0d5dd; }
.pln-cal-d .dt { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: #101828; margin-bottom: 2px; }
.pln-cal-d .own { margin-left: auto; font-size: 11px; color: #98a2b3; }
.pln-cal-d .ln { display: flex; justify-content: space-between; gap: 6px; font-size: 12px; color: #475467; }
.pln-cal-d .ln .sn { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pln-cal-d .ln .sc { font-variant-numeric: tabular-nums; }
.pln-cal-d .ln.bad { color: #b42318; font-weight: 600; }
.pln-cal-d .off { font-size: 11px; color: #98a2b3; margin-top: auto; }

/* --- Zobrazení Karty (jako dřív: pozice vedle sebe, u člověka hned výběr pozice) --- */
.pe-body.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(255px, 1fr)); gap: 10px; padding: 12px 14px 14px; align-items: start; }
.pe-body.cards .pe-cols { display: none; }
.pe-body.cards .pe-note { grid-column: 1 / -1; margin: 0; }
.pe-sec { border: 1px solid #e4e7ec; border-radius: 10px; background: #fcfcfd; padding: 9px; display: grid; gap: 6px; min-width: 0; }
.pe-sec.low { border-color: #fda29b; background: #fffbfa; }
.pe-sec.drop { background: #eff4ff; outline: 2px dashed #84adff; outline-offset: -2px; }
.pe-sec-h { display: flex; align-items: center; gap: 7px; font-size: 13px; color: #101828; }
.pe-sec-h .ic { width: 18px; text-align: center; color: #98a2b3; }
.pe-sec-h b { font-weight: 600; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pe-sec-slots { display: grid; gap: 6px; }
.pe-sec-slots .pln-slot { margin: 0; border: 1px dashed #d0d5dd; border-radius: 8px; background: #fff; padding: 0 0 0 8px; display: flex; align-items: center; gap: 4px; min-height: 32px; box-shadow: none; }
.pe-sec-slots .pln-slot i { font-style: normal; color: #667085; background: none; width: auto; height: auto; }
.pe-sec-slots .pln-slot select { flex: 1; min-width: 0; font-size: 12px; border: 0; background: transparent; color: #475467; padding: 4px; }
/* Malé „+“ pro přidání člověka navíc nad limit pozice. */
.pln-slot.mini, .pe-people .pln-slot.mini, .pe-sec-slots .pln-slot.mini { position: relative; width: 28px; height: 28px; min-height: 0; flex: 0 0 28px; padding: 0; margin: 0; justify-self: start; justify-content: center; border: 1px dashed #d0d5dd; border-radius: 7px; background: #fff; gap: 0; cursor: pointer; }
.pln-slot.mini:hover { border-color: #98a2b3; background: #f9fafb; }
.pln-slot.mini i { width: auto; height: auto; flex: none; background: none; color: #667085; font-size: 15px; line-height: 1; font-weight: 700; }
.pln-slot.mini select { position: absolute; inset: 0; width: 100%; max-width: none; height: 100%; opacity: 0; cursor: pointer; padding: 0; }
.pe-card { position: relative; background: #fff; border: 1px solid #e4e7ec; border-radius: 8px; padding: 7px 8px; display: grid; gap: 6px; cursor: grab; }
/* DPP / DPČ – barevný proužek vlevo, barevné iniciály a štítek. */
.pe-pill.k-dpp, .pe-card.k-dpp { border-left: 4px solid #7a5af8; background: #faf8ff; }
.pe-pill.k-dpc, .pe-card.k-dpc { border-left: 4px solid #0e9384; background: #f5fbfa; }
.pe-pill.k-dpp .av, .pe-card.k-dpp .av { background: #ebe9fe; color: #5925dc; }
.pe-pill.k-dpc .av, .pe-card.k-dpc .av { background: #ccfbef; color: #107569; }
.pe-pill.k-dpp em.br, .pe-card.k-dpp em.ctag { background: #7a5af8; border-color: #7a5af8; color: #fff; font-weight: 700; }
.pe-pill.k-dpc em.br, .pe-card.k-dpc em.ctag { background: #0e9384; border-color: #0e9384; color: #fff; font-weight: 700; }
.pe-card em.ctag { font-style: normal; font-size: 10px; border-radius: 4px; padding: 0 5px; margin-right: 5px; border: 1px solid; }
.pe-pill.k-ext, .pe-card.k-ext { border-left: 4px solid #c2410c; background: #fff7ed; }
.pe-pill.k-ext .av, .pe-card.k-ext .av { background: #ffedd5; color: #9a3412; }
.pe-pill em.ext, .pe-card em.ctag.ext { font-style: normal; font-size: 10px; font-weight: 800; background: #c2410c; color: #fff; border: 1px solid #c2410c; border-radius: 4px; padding: 0 5px; margin-left: 4px; }
.pe-card em.ctag.ext { margin-left: 0; margin-right: 5px; }
.pe-legend { display: inline-flex; align-items: center; gap: 5px; margin-right: 12px; font-size: 12px; color: #475467; }
.pe-legend i { width: 10px; height: 10px; border-radius: 2px; display: inline-block; margin-left: 4px; }
.pe-legend i.k-dpp { background: #7a5af8; } .pe-legend i.k-dpc { background: #0e9384; } .pe-legend i.k-ext { background: #c2410c; }
.pe-card:active { cursor: grabbing; }
.pe-card.warn { border-color: #fec84b; }
.pe-card.bad { border-color: #fda29b; }
.pe-card.out { opacity: .6; }
.pe-card-h { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pe-card-h .av { width: 26px; height: 26px; border-radius: 5px; background: #f2f4f7; color: #475467; font-size: 10px; font-weight: 600; display: grid; place-items: center; flex: 0 0 26px; }
.pe-card-h .who { flex: 1; min-width: 0; }
.pe-card-h strong { display: block; font-size: 13px; font-weight: 600; color: #101828; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pe-card-h small { display: block; font-size: 11px; color: #667085; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pe-card-h .pe-act.rm { display: inline-block; }
.pe-card-a { display: flex; gap: 5px; align-items: center; }
.pe-card-a select { flex: 1; min-width: 0; border: 1px solid #d0d5dd; border-radius: 6px; padding: 4px 6px; font: inherit; font-size: 12px; background: #fff; }
.pe-card-a .pln-tgl { border-radius: 6px; font-size: 12px; padding: 3px 7px; }
.pe-card-n { font-size: 11.5px; line-height: 1.45; }
`;

const PLN_SWATCH: Record<string, string> = {
  "Vedení směny": "#1d4ed8", "Hlavní pokladní": "#7c3aed", "Pekař": "#c2410c", "Krabicování / doplňování": "#0f766e",
  "Attendant": "#475467", "Brigádník": "#b45309", "Bez pozice": "#98a2b3",
};
const shiftTone = (s: Shift, i: number) => {
  const n = s.name.toLowerCase();
  if (n.startsWith("ran")) return 0;
  if (n.startsWith("mezi")) return 1;
  if (n.startsWith("odp")) return 2;
  return i % 4;
};
const fillState = (cov: Coverage) => {
  const miss = missingCount(cov);
  if (cov.total === 0) return "none";
  if (miss === 0) return cov.unassigned > 0 || (cov.freshNeed > 0 && cov.fresh < cov.freshNeed) ? "warn" : "ok";
  return miss <= 1 ? "warn" : "bad";
};
const needTotal = (cov: Coverage) => Math.max(cov.totalNeed, cov.rows.reduce((n, r) => n + r.need, 0));
const filledTotal = (cov: Coverage) =>
  cov.totalNeed > 0 ? Math.min(cov.present, cov.totalNeed) : cov.rows.reduce((n, r) => n + Math.min(r.count, r.need), 0);

/* ---------- Plán směn ---------- */

// Jak bude tým vypadat v daný den: schválené volno, nemoc, dny brigádníků.
function expectedForDay(employees: Employee[], leaves: LeaveRequest[], d: number, loans: Loan[] = []): Employee[] {
  return employees.map((e) => {
    if (loans.some((l) => l.employeeId === e.id && l.day === d)) return { ...e, status: "Výpomoc" as Status };
    if (leaves.some((l) => l.employeeId === e.id && l.state === "Schváleno" && d >= l.from && d <= l.to)) return { ...e, status: "Dovolená" as Status };
    if (e.status === "Nemoc" && (e.sickUntil == null || e.sickUntil >= d)) return e;
    if (e.status === "Dovolená") {
      // Dovolená ze schválené žádosti platí jen v jejích dnech – po jejím konci je člověk zase k dispozici.
      // Bez konce zůstává jen dovolená nastavená ručně (bez žádosti).
      const fromLeave = leaves.some((l) => l.employeeId === e.id && l.state === "Schváleno");
      if (!fromLeave) return e;
    }
    if (e.external) return { ...e, status: "Aktivní" as Status };
    if (e.guestOf) return { ...e, status: ((e.guestDays ?? []).includes(d) ? "Aktivní" : "Volno") as Status };
    return { ...e, status: "Aktivní" as Status };
  });
}

// Tiskový plán směn – A4 na šířku: týdenní rozpis po směnách a pozicích + přehled po lidech.
const PRINT_CSS = `
.plp { position: fixed; inset: 0; z-index: 9999; background: #eef1f5; overflow: auto; font-family: "Segoe UI", Arial, sans-serif; color: #111827; }
.plp-toolbar { position: sticky; top: 0; z-index: 2; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 12px 20px; background: #101828; color: #fff; }
.plp-toolbar strong { font-size: 15px; margin-right: auto; }
.plp-toolbar label { font-size: 13px; display: inline-flex; gap: 6px; align-items: center; }
.plp-toolbar select { font: inherit; font-size: 13px; border-radius: 8px; padding: 5px 8px; border: 0; }
.plp-toolbar button { font: inherit; font-size: 13px; font-weight: 700; border-radius: 9px; padding: 7px 14px; border: 1px solid rgba(255,255,255,.25); background: transparent; color: #fff; cursor: pointer; }
.plp-toolbar button.go { background: #2563eb; border-color: #2563eb; }
.plp-sheet { width: 277mm; min-height: 190mm; margin: 18px auto; background: #fff; padding: 9mm 10mm; box-shadow: 0 6px 24px rgba(16,24,40,.12); box-sizing: border-box; }
.plp-sheet + .plp-sheet { page-break-before: always; break-before: page; }
.plp-head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2.5px solid #111827; padding-bottom: 6px; margin-bottom: 8px; }
.plp-head h1 { margin: 0; font-size: 20px; letter-spacing: -.01em; }
.plp-head .sub { font-size: 11px; color: #4b5563; margin-top: 2px; }
.plp-head .right { text-align: right; font-size: 11px; color: #4b5563; }
.plp-head .right b { display: block; font-size: 15px; color: #111827; }
.plp table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 9.5px; }
.plp th, .plp td { border: 1px solid #9ca3af; padding: 3px 4px; vertical-align: top; }
.plp thead th { background: #111827; color: #fff; font-size: 10px; text-align: center; padding: 4px; }
.plp thead th small { display: block; font-weight: 400; opacity: .8; font-size: 9px; }
.plp thead th.we { background: #374151; }
.plp .shiftrow td { background: #e5e7eb; font-weight: 800; font-size: 10.5px; padding: 4px 6px; border-top: 2px solid #111827; }
.plp .shiftrow td span { font-weight: 500; color: #4b5563; margin-left: 6px; }
.plp td.pos { font-weight: 700; background: #f9fafb; width: 30mm; }
.plp td.pos small { display: block; font-weight: 500; color: #6b7280; font-size: 8.5px; }
.plp .nm { display: block; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.plp .nm.out { text-decoration: line-through; color: #9ca3af; }
.plp .nm i { font-style: normal; font-weight: 800; }
.plp .gap { display: block; color: #b91c1c; font-weight: 800; letter-spacing: .02em; }
.plp .gap::before { content: "☐ "; }
.plp .cnt { float: right; font-size: 8.5px; font-weight: 800; color: #6b7280; }
.plp .cnt.low { color: #b91c1c; }
.plp td.today { background: #fffbeb; }
.plp .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 9.5px; color: #374151; margin-top: 7px; }
.plp .legend b { font-weight: 800; }
.plp .sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16mm; margin-top: 9mm; font-size: 10px; color: #374151; }
.plp .sign div { border-top: 1px solid #111827; padding-top: 3px; }
.plp .ppl td { text-align: center; }
.plp .ppl td.who { text-align: left; font-weight: 700; }
.plp .ppl td.who small { font-weight: 500; color: #6b7280; margin-left: 4px; }
.plp .code { display: inline-block; min-width: 16px; font-weight: 800; border-radius: 3px; padding: 0 3px; }
.plp .code.R { background: #fde68a; } .plp .code.M { background: #ddd6fe; } .plp .code.O { background: #bfdbfe; } .plp .code.X { background: #e5e7eb; }
.plp .ppl td.off { color: #6b7280; font-size: 8.5px; }
.plp .ppl td.sum { font-weight: 800; }
.plp .group td { background: #f3f4f6; font-weight: 800; text-align: left; font-size: 9.5px; }
.plp .month { font-size: 8.5px; }
.plp .month th { padding: 2px 0; font-size: 8.5px; }
.plp .month td { padding: 2px 1px; height: 13px; }
.plp .month td.who { padding: 2px 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.plp .month td.who small { display: block; margin-left: 0; font-size: 7.5px; }
.plp .month td.wkd { background: #f9fafb; }
.plp .month .code { min-width: 0; padding: 0 2px; font-size: 8px; }
@media print {
  @page { size: A4 landscape; margin: 7mm; }
  body > *:not(.plp) { display: none !important; }
  html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
  .plp { position: static; background: #fff; overflow: visible; }
  .plp-toolbar { display: none !important; }
  .plp-sheet { box-shadow: none; margin: 0; width: auto; min-height: 0; padding: 0; }
  .plp thead th, .plp .shiftrow td, .plp .code, .plp td.today, .plp .group td { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
`;

function PrintPlan({ days: weekDays, startOptions, start, setStart, planOf, staffOf, allEmployees, dateOf, day, onClose, lastDay }: {
  lastDay: number; // poslední den, který jde plánovat (pro měsíční rozpis)
  days: number[];
  startOptions: number[];
  start: number;
  setStart: (d: number) => void;
  planOf: (d: number) => Shift[];
  staffOf: (d: number) => Employee[];
  allEmployees: Employee[];
  dateOf: (d: number) => string;
  day: number;
  onClose: () => void;
}) {
  const [showPeople, setShowPeople] = useState(true);
  // Týden = rozpis po směnách a pozicích; Měsíc = rozpis po lidech na celý měsíc (řádky lidé, sloupce dny).
  const [mode, setMode] = useState<"week" | "month">("week");
  const monthDays = Array.from({ length: Math.max(1, Math.min(31, lastDay - start + 1)) }, (_, i) => start + i);
  const days = mode === "month" ? monthDays : weekDays;
  const byIdAll = new Map(allEmployees.map((e) => [e.id, e]));
  const names: string[] = [];
  days.forEach((d) => planOf(d).forEach((s) => { if (!names.includes(s.name)) names.push(s.name); }));
  const shiftTime = (name: string) => {
    const s = days.map((d) => planOf(d).find((x) => x.name === name)).find(Boolean);
    return s ? `${s.start}–${s.end}` : "";
  };
  const isWeekend = (d: number) => weekdayIndex(d) >= 5;
  const code = (name: string) => (name.toLowerCase().startsWith("ran") ? "R" : name.toLowerCase().startsWith("mezi") ? "M" : name.toLowerCase().startsWith("odp") ? "O" : "X");
  const short = (n: string) => { const [f, ...r] = n.split(" "); return `${r.join(" ")} ${f.charAt(0)}.`; };

  // Poznámka u jména: čerstvost, pokladny 2–4, zaučení, půjčený.
  const marks = (e: Employee, m: Member, d: number) => {
    const out: string[] = [];
    if (m.fresh) out.push("❦");
    if (m.coversCash) out.push("₭");
    const ob = e.onboarding;
    if (ob && ob.doneDay == null && d >= ob.startDay && d < ob.startDay + ONBOARDING_DAYS) {
      const tr = ob.trainerId ? byIdAll.get(ob.trainerId) : undefined;
      out.push(`◎${tr ? ` ${tr.name.split(" ").slice(-1)[0]}` : ""}`);
    }
    if (allEmployees.some((t) => t.onboarding && t.onboarding.doneDay == null && t.onboarding.trainerId === e.id && d >= t.onboarding.startDay && d < t.onboarding.startDay + ONBOARDING_DAYS)) out.push("T");
    if (e.guestOf) out.push(`⇄ ${e.guestOf.replace("Prodejna ", "")}`);
    return out.join(" ");
  };

  // Lidé, kteří se v týdnu objeví (kmenoví + brigádníci + půjčení).
  const people = allEmployees
    .filter((e) => !isManagement(e.id) || days.some((d) => planOf(d).some((s) => s.members.some((m) => m.employeeId === e.id))))
    .filter((e) => !e.guestOf || days.some((d) => planOf(d).some((s) => s.members.some((m) => m.employeeId === e.id))));
  const groups: { label: string; list: Employee[] }[] = [
    { label: "Vedení", list: people.filter((e) => !!e.role && !e.guestOf) },
    { label: "Kmenoví zaměstnanci (HPP)", list: people.filter((e) => !e.role && !e.guestOf && !isBrigadnik(e)) },
    { label: "Brigádníci (DPP / DPČ)", list: people.filter((e) => !e.role && !e.guestOf && isBrigadnik(e)) },
    { label: "Půjčení z jiných prodejen", list: people.filter((e) => !!e.guestOf && !e.external) },
    { label: "Externisté", list: people.filter((e) => !!e.external) },
  ].map((g) => ({ ...g, list: [...g.list].sort((a, b) => a.name.localeCompare(b.name, "cs")) })).filter((g) => g.list.length);

  const range = `${dateOf(days[0])} – ${dateOf(days[days.length - 1])}`;
  const Head = ({ title }: { title: string }) => (
    <div className="plp-head">
      <div>
        <h1>{title}</h1>
        <div className="sub">Prodejna {MY_STORE} · období {range}</div>
      </div>
      <div className="right"><b>{range}</b>Vytištěno {dateOf(day)} · manažer Matyáš Tibitanzl</div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="plp">
      <style>{PRINT_CSS}</style>
      <div className="plp-toolbar">
        <strong>🖨 Tisk plánu směn</strong>
        <label>Od dne
          <select value={start} onChange={(e) => setStart(Number(e.target.value))}>
            {startOptions.map((d) => <option key={d} value={d}>{DAY_SHORT[weekdayIndex(d)]} {dateOf(d)}{d === day ? " (dnes)" : ""}</option>)}
          </select>
        </label>
        <label>Rozsah
          <select value={mode} onChange={(e) => setMode(e.target.value as "week" | "month")}>
            <option value="week">Týden (7 dní)</option>
            <option value="month">Měsíc ({monthDays.length} dní)</option>
          </select>
        </label>
        {mode === "week" && <label><input type="checkbox" checked={showPeople} onChange={(e) => setShowPeople(e.target.checked)} /> 2. strana: přehled po lidech</label>}
        <button className="go" onClick={() => window.print()}>Tisknout</button>
        <button onClick={onClose}>Zavřít</button>
      </div>

      {mode === "month" && (() => {
        // Měsíční rozpis: kdo kdy jde na jakou směnu (R/M/O… = směna, D = dovolená, N = nemoc, V = výpomoc, prázdné = volno).
        const cell = (e: Employee, d: number) => {
          const st = staffOf(d).find((x) => x.id === e.id) ?? e;
          const sh = planOf(d).find((s) => s.members.some((m) => m.employeeId === e.id));
          const m = sh?.members.find((x) => x.employeeId === e.id);
          if (st.status === "Dovolená") return { t: "D", cls: "off", h: 0 };
          if (st.status === "Nemoc") return { t: "N", cls: "off", h: 0 };
          if (st.status === "Výpomoc") return { t: "V", cls: "off", h: 0 };
          if (!sh || !m) return { t: "", cls: "", h: 0 };
          if (isBrigadnik(e) && !e.guestOf && st.status === "Volno") return { t: "", cls: "", h: 0 };
          const c = code(sh.name);
          return { t: `${c === "X" ? sh.name.trim().charAt(0).toUpperCase() || "X" : c}${m.fresh ? "❦" : ""}${m.coversCash && m.position !== "Hlavní pokladní" ? "₭" : ""}`, cls: `code ${c}`, h: memberHours(sh, m), own: hasOwnTime(m) ? `${memberTimes(sh, m).start}–${memberTimes(sh, m).end}` : "" };
        };
        const shiftNames: string[] = [];
        monthDays.forEach((d) => planOf(d).forEach((s) => { if (!shiftNames.includes(s.name)) shiftNames.push(s.name); }));
        return (
          <div className="plp-sheet">
            <Head title="Plán směn – měsíční rozpis" />
            <table className="ppl month">
              <thead>
                <tr>
                  <th style={{ width: "34mm" }}>Zaměstnanec</th>
                  {monthDays.map((d) => <th key={d} className={isWeekend(d) ? "we" : ""}>{dateOf(d).split(".")[0]}<small>{DAY_SHORT[weekdayIndex(d)]}</small></th>)}
                  <th style={{ width: "9mm" }}>Směn</th>
                  <th style={{ width: "10mm" }}>Hodin</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <Fragment key={g.label}>
                    <tr className="group"><td colSpan={monthDays.length + 3}>{g.label}</td></tr>
                    {g.list.map((e) => {
                      const cells = monthDays.map((d) => cell(e, d));
                      return (
                        <tr key={e.id}>
                          <td className="who">{short(e.name)}<small>{isBrigadnik(e) ? e.contract : e.role ? "" : "HPP"}</small></td>
                          {cells.map((c, i) => <td key={i} className={`${c.cls === "off" ? "off" : ""} ${isWeekend(monthDays[i]) ? "wkd" : ""}`}>{c.t && c.cls !== "off" ? <span className={c.cls} title={"own" in c && c.own ? `Vlastní čas ${c.own}` : undefined}>{c.t}{"own" in c && c.own ? "*" : ""}</span> : c.t}</td>)}
                          <td className="sum">{cells.filter((c) => c.h > 0).length}</td>
                          <td className="sum">{Math.round(cells.reduce((n, c) => n + c.h, 0))}</td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
                <tr className="group"><td colSpan={monthDays.length + 3}>Obsazení směn (přítomno / potřeba)</td></tr>
                {shiftNames.map((name) => (
                  <tr key={name}>
                    <td className="who">{name}<small>{shiftTime(name)}</small></td>
                    {monthDays.map((d) => {
                      const sh = planOf(d).find((s) => s.name === name);
                      if (!sh) return <td key={d} className="off">–</td>;
                      const cov = coverageOf(sh.members, staffOf(d), needsOf(sh));
                      const need = needTotal(cov);
                      const ok = !cov.missing.length;
                      return <td key={d} style={{ fontSize: 8, fontWeight: 700, color: ok ? "#374151" : "#b91c1c" }}>{filledTotal(cov)}/{need}</td>;
                    })}
                    <td colSpan={2} />
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="legend">
              {shiftNames.map((n) => <span key={n}><span className={`code ${code(n)}`}>{code(n) === "X" ? n.trim().charAt(0).toUpperCase() : code(n)}</span> {n} {shiftTime(n)}</span>)}
              <span><b>D</b> dovolená</span><span><b>N</b> nemoc</span><span><b>V</b> výpomoc jinde</span><span>prázdné = volno</span>
              <span><b>❦</b> čerstvost</span><span><b>₭</b> pokladny 2–4</span>
            </div>
            <div className="sign"><div>Vypracoval: Matyáš Tibitanzl, manažer prodejny</div><div>Datum</div><div>Podpis</div></div>
          </div>
        );
      })()}
      {mode === "week" && (
        <>
      {/* Strana 1: rozpis po směnách a pozicích */}
      <div className="plp-sheet">
        <Head title="Plán směn – rozpis pozic" />
        <table>
          <thead>
            <tr>
              <th style={{ width: "30mm" }}>Pozice</th>
              {days.map((d) => <th key={d} className={isWeekend(d) ? "we" : ""}>{WEEKDAYS[weekdayIndex(d)]}<small>{dateOf(d)}{d === day ? " · dnes" : ""}</small></th>)}
            </tr>
          </thead>
          <tbody>
            {names.map((name) => {
              const sample = days.map((d) => planOf(d).find((x) => x.name === name)).find(Boolean) as Shift;
              const mid = isFlexShift(sample);
              const midLabel = isMidShift(sample) ? "Na mezisměně" : "Na směně";
              const posList = POSITIONS.filter((p) => days.some((d) => {
                const sh = planOf(d).find((x) => x.name === name);
                return sh && (needOf(needsOf(sh), p.name) > 0 || sh.members.some((m) => m.position === p.name));
              }));
              const rows = mid ? [null] : posList;
              return [
                <tr key={`${name}-h`} className="shiftrow"><td colSpan={days.length + 1}>{name}<span>{shiftTime(name)}{mid ? ` · ${needsOf(sample).total} ${needsOf(sample).total === 1 ? "člověk" : "lidé"}` : ""}</span></td></tr>,
                ...rows.map((p) => (
                  <tr key={`${name}-${p?.name ?? "mid"}`}>
                    <td className="pos">{p ? p.name : midLabel}{p && needOf(needsOf(sample), p.name) > 0 && <small>potřeba {needOf(needsOf(sample), p.name)}×</small>}</td>
                    {days.map((d) => {
                      const sh = planOf(d).find((x) => x.name === name);
                      if (!sh) return <td key={d} />;
                      const st = new Map(staffOf(d).map((e) => [e.id, e]));
                      const list = sh.members.filter((m) => (p ? m.position === p.name : true))
                        .sort((a, b) => positionOrder(a.position) - positionOrder(b.position));
                      const need = p ? needOf(needsOf(sh), p.name) : needsOf(sh).total;
                      const present = list.filter((m) => isPresent(st.get(m.employeeId))).length;
                      return (
                        <td key={d} className={d === day ? "today" : ""}>
                          {need > 0 && <span className={`cnt ${present < need ? "low" : ""}`}>{present}/{need}</span>}
                          {list.map((m) => {
                            const e = st.get(m.employeeId) ?? byIdAll.get(m.employeeId);
                            if (!e) return null;
                            const out = !isPresent(e);
                            const mk = marks(e, m, d);
                            return (
                              <span key={m.employeeId} className={`nm ${out ? "out" : ""}`} title={e.name}>
                                {short(e.name)}{isBrigadnik(e) && !e.guestOf ? " (B)" : ""}{mid ? ` – ${posMeta(m.position).short}` : ""}{hasOwnTime(m) ? ` ${m.from ?? ""}–${m.to ?? ""}` : ""}
                                {mk && <i> {mk}</i>}{out ? ` – ${e.status.toLowerCase()}` : ""}
                              </span>
                            );
                          })}
                          {Array.from({ length: Math.max(0, need - present) }, (_, i) => <span key={`g${i}`} className="gap">chybí</span>)}
                        </td>
                      );
                    })}
                  </tr>
                )),
              ];
            })}
          </tbody>
        </table>
        <div className="legend">
          <span><b>❦</b> specialista čerstvosti</span>
          <span><b>₭</b> odbíhá na pokladny 2–4</span>
          <span><b>◎ jméno</b> v zaučení (u koho)</span>
          <span><b>T</b> trenér – ten den zaučuje</span>
          <span><b>(B)</b> brigádník</span>
          <span><b>⇄</b> půjčený z jiné prodejny</span>
          <span><b>☐ chybí</b> neobsazené místo</span>
          <span><s>přeškrtnuté</s> nepřítomen (dovolená, nemoc…)</span>
        </div>
        <div className="sign"><div>Sestavil(a)</div><div>Schválil: Matyáš Tibitanzl, manažer prodejny</div><div>Vyvěšeno dne</div></div>
      </div>

      {/* Strana 2: kdo kdy jde */}
      {showPeople && (
        <div className="plp-sheet">
          <Head title="Plán směn – přehled po zaměstnancích" />
          <table className="ppl">
            <thead>
              <tr>
                <th style={{ width: "48mm" }}>Zaměstnanec</th>
                {days.map((d) => <th key={d} className={isWeekend(d) ? "we" : ""}>{DAY_SHORT[weekdayIndex(d)]}<small>{dateOf(d)}</small></th>)}
                <th style={{ width: "16mm" }}>Hodin</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => [
                <tr key={g.label} className="group"><td colSpan={days.length + 2}>{g.label}</td></tr>,
                ...g.list.map((e) => {
                  let hours = 0;
                  return (
                    <tr key={e.id}>
                      <td className="who">{e.name}<small>{e.external ? "externista · oblastní manažer" : e.guestOf ? `${e.contract} · ${e.guestOf.replace("Prodejna ", "")}` : e.role ?? e.contract}</small></td>
                      {days.map((d) => {
                        const sh = planOf(d).find((s) => s.members.some((m) => m.employeeId === e.id));
                        const st = staffOf(d).find((x) => x.id === e.id) ?? e;
                        if (sh && isPresent(st)) {
                          const m = sh.members.find((x) => x.employeeId === e.id) as Member;
                          hours += memberHours(sh, m);
                          return (
                            <td key={d} className={d === day ? "today" : ""}>
                              <span className={`code ${code(sh.name)}`}>{code(sh.name) === "X" ? sh.name.trim().charAt(0).toUpperCase() || "X" : code(sh.name)}</span> {hasOwnTime(m) ? <b>{memberTimes(sh, m).start}–{memberTimes(sh, m).end}</b> : `${sh.start}–${sh.end}`}
                              <div style={{ fontSize: 8.5, color: "#4b5563" }}>{posMeta(m.position).short}{marks(e, m, d) ? ` · ${marks(e, m, d)}` : ""}</div>
                            </td>
                          );
                        }
                        const why = st.status === "Dovolená" ? "dovolená" : st.status === "Nemoc" ? "nemoc" : st.status === "Výpomoc" ? "výpomoc" : st.status === "Školení" ? "školení" : "";
                        return <td key={d} className={`off ${d === day ? "today" : ""}`}>{why || (sh ? st.status.toLowerCase() : "–")}</td>;
                      })}
                      <td className="sum">{hours ? `${Math.round(hours * 10) / 10} h` : "–"}</td>
                    </tr>
                  );
                }),
              ])}
            </tbody>
          </table>
          <div className="legend">
            <span><span className="code R">R</span> ranní</span>
            <span><span className="code M">M</span> mezisměna</span>
            <span><span className="code O">O</span> odpolední</span>
            <span><b>–</b> volno</span>
            <span>Změny plánu hlásí zaměstnanec vedoucímu směny nejpozději den předem.</span>
          </div>
          <div className="sign"><div>Sestavil(a)</div><div>Schválil: Matyáš Tibitanzl, manažer prodejny</div><div>Vyvěšeno dne</div></div>
        </div>
      )}
        </>
      )}
    </div>,
    document.body,
  );
}

// Plán směn: šablona (platí pro každý den) + vlastní plány na konkrétní dny dopředu.
function PlanPage({ template, setTemplate, dayPlans, setDayPlans, day, employees, leaves, setNotice, dateOf, loans, att }: {
  att: AttMap;
  dateOf: (d: number) => string;
  loans: Loan[];
  template: Shift[];
  setTemplate: React.Dispatch<React.SetStateAction<Shift[]>>;
  dayPlans: Record<string, Shift[]>;
  setDayPlans: React.Dispatch<React.SetStateAction<Record<string, Shift[]>>>;
  day: number;
  employees: Employee[];
  leaves: LeaveRequest[];
  setNotice: (text: string) => void;
}) {
  const [sel, setSel] = useState<"template" | number>(day);
  const [printOpen, setPrintOpen] = useState(false);
  const [printStart, setPrintStart] = useState(day);
  // Týdenní tabulka: 8 dní od zvoleného týdne; měsíční kalendář: celé týdny do PLAN_HORIZON dní dopředu.
  const [view, setView] = useState<"week" | "month">("week");
  const [weekOff, setWeekOff] = useState(0);
  const lastDay = day + PLAN_HORIZON - 1;
  const weekStart = Math.min(day + weekOff * 7, lastDay - 7);
  const days = Array.from({ length: 8 }, (_, i) => weekStart + i);
  const selDay = sel === "template" ? null : Math.min(Math.max(sel, day), lastDay);
  const pickDay = (d: number) => {
    setSel(d);
    if (typeof document !== "undefined") setTimeout(() => document.getElementById("pln-editor")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const ids = new Set(employees.map((e) => e.id));
  const own = selDay !== null ? dayPlans[String(selDay)] : undefined;
  const shown = cleanPlan(selDay === null ? template : own ?? template, ids);
  const staff = selDay === null || selDay === day ? employees : expectedForDay(employees, leaves, selDay, loans);

  const setShown: React.Dispatch<React.SetStateAction<Shift[]>> = (update) => {
    if (selDay === null) return setTemplate(update);
    setDayPlans((dp) => {
      const base = dp[String(selDay)] ?? template;
      const next = typeof update === "function" ? update(base) : update;
      return { ...dp, [String(selDay)]: next };
    });
  };
  // Výkon: plán a lidi každého dne se během jednoho vykreslení spočítají jen jednou (dřív se to dělalo
  // znovu pro každou buňku tabulky, každého kandidáta a každý den kontroly limitů DPP/DPČ).
  const planCache = new Map<number, Shift[]>();
  const planOfDayLocal = (d: number) => {
    let pl = planCache.get(d);
    if (!pl) { pl = cleanPlan(dayPlans[String(d)] ?? template, ids); planCache.set(d, pl); }
    return pl;
  };
  const [faces, setFaces] = useState(false); // v týdenní tabulce ukázat lidi (kolečka s iniciálami)

  // Limity DPP / DPČ: kolik hodin má brigádník naplánováno v den d (mimo plánovaný den).
  // Naplánované hodiny: den → (člověk → hodiny), spočítá se jednou pro den.
  const hoursCache = new Map<number, Map<string, number>>();
  const hoursMapOf = (d: number) => {
    let m = hoursCache.get(d);
    if (m) return m;
    m = new Map<string, number>();
    const own = !!dayPlans[String(d)];
    const pl = d === selDay ? shown : planOfDayLocal(d);
    pl.forEach((sh) => {
      sh.members.forEach((x) => {
        const e = byId.get(x.employeeId);
        // Ze šablony chodí brigádník jen ve své dny.
        if (!own && d !== selDay && e && isBrigadnik(e) && !workDaysOf(e).includes(weekdayIndex(d))) return;
        if (!m!.has(x.employeeId)) m!.set(x.employeeId, memberHours(sh, x));
      });
    });
    hoursCache.set(d, m);
    return m;
  };
  const brigResults = new Map<string, BrigCheck>();
  const brigCheck = (e: Employee, s: Shift): BrigCheck => {
    const key = `${e.id}|${s.id}|${s.start}|${s.end}`;
    const hit = brigResults.get(key);
    if (hit) return hit;
    const r = brigPlanCheck(e, shiftHours(s), att, day, selDay, (d) => hoursMapOf(d).get(e.id) ?? 0, lastDay);
    brigResults.set(key, r);
    return r;
  };

  /* --- Vlastní směny (např. noční): název, od–do, počet lidí, případně rozpis pozic --- */
  const CUSTOM_POS = POSITIONS.filter((p) => p.name !== "Bez pozice" && !INV_POS.includes(p.name));
  const emptyForm = { name: "", start: "22:00", end: "06:00", total: "3", fresh: false, scope: "all" as "all" | "day", pos: {} as Partial<Record<Position, string>> };
  const [csOpen, setCsOpen] = useState(false);
  const [csEdit, setCsEdit] = useState<string | null>(null);
  const [cs, setCs] = useState(emptyForm);
  const csPosSum = CUSTOM_POS.reduce((n, p) => n + Math.max(0, Math.round(Number(cs.pos[p.name] || 0))), 0);
  const openCustom = (sh?: Shift) => {
    if (sh) {
      const n = needsOf(sh);
      setCs({
        name: sh.name, start: sh.start, end: sh.end, total: String(n.total), fresh: n.fresh > 0, scope: "all",
        pos: Object.fromEntries(Object.entries(n.pos).filter(([, v]) => (v ?? 0) > 0).map(([k, v]) => [k, String(v)])) as Partial<Record<Position, string>>,
      });
      setCsEdit(sh.id);
    } else {
      setCs({ ...emptyForm, scope: selDay === null ? "all" : "day" });
      setCsEdit(null);
    }
    setCsOpen(true);
  };
  const saveCustom = () => {
    const name = cs.name.trim();
    if (!name) return setNotice("Zadej název směny (např. Noční).");
    if (!/^\d{2}:\d{2}$/.test(cs.start) || !/^\d{2}:\d{2}$/.test(cs.end) || cs.start === cs.end) return setNotice("Zadej platný začátek a konec směny (nesmí být stejné).");
    const pos = Object.fromEntries(CUSTOM_POS
      .map((p) => [p.name, Math.max(0, Math.round(Number(cs.pos[p.name] || 0)))] as const)
      .filter(([, v]) => v > 0)) as Partial<Record<Position, number>>;
    const total = Math.max(0, Math.round(Number(cs.total) || 0));
    if (total === 0 && csPosSum === 0) return setNotice("Zadej, kolik lidí má na směně být.");
    const needs: Needs = { pos, cash: 0, total: Math.max(total, csPosSum), fresh: cs.fresh ? 1 : 0 };
    const sameName = (list: Shift[]) => list.some((x) => x.id !== csEdit && x.name.trim().toLowerCase() === name.toLowerCase());
    if (sameName(template) || (selDay !== null && sameName(shown))) return setNotice(`Směna „${name}“ už existuje – zvol jiný název.`);
    const hours = ((toMin(cs.end) - toMin(cs.start) + 1440) % 1440) / 60;
    if (csEdit) {
      const upd = (list: Shift[]) => list.map((x) => (x.id === csEdit ? { ...x, name, start: cs.start, end: cs.end, needs } : x));
      setTemplate(upd);
      setDayPlans((dp) => Object.fromEntries(Object.entries(dp).map(([k, v]) => [k, upd(v)])));
      setNotice(`Směna ${name} upravena (${cs.start}–${cs.end}, ${needs.total} lidí).`);
    } else {
      const sh: Shift = { id: `c-${crypto.randomUUID()}`, name, start: cs.start, end: cs.end, members: [], custom: true, needs };
      if (cs.scope === "all" || selDay === null) {
        setTemplate((l) => [...l, sh]);
        // Dny, které už mají vlastní plán, dostanou směnu taky (jinak by ji neměly).
        setDayPlans((dp) => Object.fromEntries(Object.entries(dp).map(([k, v]) => [k, v.some((x) => x.id === sh.id) ? v : [...v, sh]])));
        setNotice(`Přidána směna ${name} (${cs.start}–${cs.end}, ${needs.total} lidí) do šablony i do všech dnů.`);
      } else {
        setShown((l) => [...l, sh]);
        setNotice(`Přidána směna ${name} (${cs.start}–${cs.end}, ${needs.total} lidí) jen pro ${dayLabel(selDay)}.`);
      }
    }
    if (hours > SHIFT_NORM) setNotice(`Pozor: směna ${name} má ${hours} h – co je nad ${SHIFT_NORM} h, počítá se jako přesčas.`);
    setCsOpen(false);
    setCsEdit(null);
  };
  /* --- Inventura: naplánovat zvláštní směnu s úkoly na zvolený den --- */
  const [invOpen, setInvOpen] = useState(false);
  const [inv, setInv] = useState({ day: 0, start: "20:00", end: "02:00", total: "6", tasks: [] as string[], add: "" });
  const openInv = () => {
    setInv({ day: selDay !== null && selDay > day ? selDay : day + 1, start: "20:00", end: "02:00", total: "6", tasks: invDefaultTasks(), add: "" });
    setCsOpen(false);
    setInvOpen(true);
  };
  const saveInv = () => {
    const d = inv.day;
    if (!/^\d{2}:\d{2}$/.test(inv.start) || !/^\d{2}:\d{2}$/.test(inv.end) || inv.start === inv.end) return setNotice("Zadej platný začátek a konec inventury.");
    const total = Math.max(1, Math.min(30, Math.round(Number(inv.total) || 0)));
    const tasks = inv.tasks.map((t) => t.trim()).filter(Boolean);
    if (!tasks.length) return setNotice("Inventura potřebuje aspoň jeden úkol.");
    const cur = d === selDay ? shown : planOfDayLocal(d);
    if (cur.some((x) => x.inventory)) return setNotice(`Na ${dateOf(d)} už inventura naplánovaná je – uprav tu stávající.`);
    const sh: Shift = {
      id: `inv-${crypto.randomUUID()}`, name: "Inventura", start: inv.start, end: inv.end, members: [], custom: true,
      needs: { pos: { "Inventura vedení": 1, Inventura: Math.max(0, total - 1) }, cash: 0, total, fresh: 0 },
      inventory: { tasks: tasks.map((text) => ({ id: crypto.randomUUID(), text })) },
    };
    if (d === selDay) setShown((l) => [...l, sh]);
    else setDayPlans((dp) => ({ ...dp, [String(d)]: [...cleanPlan(dp[String(d)] ?? template, ids), sh] }));
    setInvOpen(false);
    setSel(d);
    setNotice(`Inventura naplánovaná na ${dayLabel(d)} ${inv.start}–${inv.end} (${total} lidí, ${tasks.length} úkolů). Teď na ni přiřaď lidi.`);
  };
  const deleteCustom = (sh: Shift) => {
    if (!window.confirm(`Smazat směnu „${sh.name}“ ze šablony i ze všech dnů? Lidé na ní zařazení se uvolní.`)) return;
    const drop = (list: Shift[]) => list.filter((x) => x.id !== sh.id);
    setTemplate(drop);
    setDayPlans((dp) => Object.fromEntries(Object.entries(dp).map(([k, v]) => [k, drop(v)])));
    setNotice(`Směna ${sh.name} smazána.`);
  };

  const dayLabel = (d: number) => `${d === day ? "Dnes" : d === day + 1 ? "Zítra" : dateOf(d)} · ${DAY_SHORT[weekdayIndex(d)]}`;
  const byId = new Map(employees.map((e) => [e.id, e]));
  const staffCache = new Map<number, Employee[]>();
  const staffOf = (d: number) => {
    if (d === day) return employees;
    let st = staffCache.get(d);
    if (!st) { st = expectedForDay(employees, leaves, d, loans); staffCache.set(d, st); }
    return st;
  };
  const off = (d: number) => staffOf(d).filter((e) => e.status !== "Aktivní").length;
  const dayState = (d: number) => {
    const st = staffOf(d);
    const states = planOfDayLocal(d).map((sh) => fillState(coverageOf(sh.members, st, needsOf(sh))));
    return states.includes("bad") ? "bad" : states.includes("warn") ? "warn" : states.every((x) => x === "none") ? "none" : "ok";
  };
  // Řádky týdenního přehledu = směny podle názvu (ze šablony + vlastních plánů).
  const rowNames: string[] = [];
  [template, ...days.map((d) => planOfDayLocal(d))].forEach((pl) => pl.forEach((s) => { if (!rowNames.includes(s.name)) rowNames.push(s.name); }));

  const resetDay = () => {
    if (selDay === null) return;
    setDayPlans((dp) => {
      const next = { ...dp };
      delete next[String(selDay)];
      return next;
    });
    setNotice(`${dayLabel(selDay)} se zase řídí šablonou.`);
  };
  const copyNext = () => {
    if (selDay === null) return;
    const target = selDay + 1;
    setDayPlans((dp) => ({ ...dp, [String(target)]: dp[String(selDay)] ?? template }));
    setSel(target);
    setNotice(`Plán zkopírován na ${dayLabel(target)}.`);
  };
  // Zkopíruje plán vybraného dne na stejný den v týdnu ve všech dalších týdnech (do konce plánování).
  const copyWeekly = () => {
    if (selDay === null) return;
    const targets: number[] = [];
    for (let d = selDay + 7; d <= lastDay; d += 7) targets.push(d);
    if (!targets.length) return setNotice("Dál už plánovat nejde.");
    if (!window.confirm(`Zkopírovat plán (${dayLabel(selDay)}) na ${targets.length} dalších ${DAY_SHORT[weekdayIndex(selDay)]}: ${targets.map((d) => dateOf(d)).join(", ")}?`)) return;
    setDayPlans((dp) => ({ ...dp, ...Object.fromEntries(targets.map((d) => [String(d), dp[String(selDay)] ?? template])) }));
    setNotice(`Plán zkopírován na ${targets.length} dalších ${DAY_SHORT[weekdayIndex(selDay)]}.`);
  };
  const saveAsTemplate = () => {
    if (selDay === null || !window.confirm("Nastavit plán tohoto dne jako šablonu pro všechny dny bez vlastního plánu?")) return;
    setTemplate(shown);
    setNotice("Šablona směn byla přepsána plánem vybraného dne.");
  };

  return (
    <div className="pln">
      <style>{PLN_CSS}</style>
      <div className="pln-card">
        <div className="pln-head">
          <div>
            <h2>Plán směn</h2>
            <p>Vyber den nahoře nebo klikni do přehledu. Šablona platí pro každý den bez vlastního plánu (✎). Dovolené, nemoci a dny brigádníků se u budoucích dnů počítají samy.</p>
          </div>
          <button className="pln-btn primary" onClick={() => { setPrintStart(selDay ?? day); setPrintOpen(true); }}>🖨 Tisk plánu</button>
        </div>
        {printOpen && (
          <PrintPlan
            days={Array.from({ length: 7 }, (_, i) => Math.max(day, printStart) + i)}
            startOptions={Array.from({ length: PLAN_HORIZON - 6 }, (_, i) => day + i)}
            start={Math.max(day, printStart)} setStart={setPrintStart}
            planOf={planOfDayLocal} staffOf={staffOf} allEmployees={employees} dateOf={dateOf} day={day} lastDay={lastDay}
            onClose={() => setPrintOpen(false)} />
        )}
        <div className="pln-days" style={{ alignItems: "center" }}>
          <button className={`pln-day ${sel === "template" ? "sel" : ""}`} onClick={() => setSel("template")}>
            <small>Vzor</small><strong>Šablona</strong><em>pro všechny dny</em>
          </button>
          <div className="pln-seg">
            <button className={view === "week" ? "on" : ""} onClick={() => setView("week")}>Týden</button>
            <button className={view === "month" ? "on" : ""} onClick={() => setView("month")}>Měsíc</button>
          </div>
          {view === "week" && (
            <div className="pln-seg">
              <button disabled={weekOff <= 0} onClick={() => setWeekOff((w) => Math.max(0, w - 1))}>‹</button>
              <button onClick={() => setWeekOff(0)} className={weekOff === 0 ? "on" : ""}>Od dneška</button>
              <button disabled={weekStart + 8 > lastDay} onClick={() => setWeekOff((w) => w + 1)}>›</button>
            </div>
          )}
          <span style={{ fontSize: 12, color: "#667085", flex: 1, minWidth: 200 }}>
            {view === "week" ? "Den vybereš kliknutím na jeho sloupec." : "Klikni na den v kalendáři a pod ním ho naplánuješ."} Plánovat jde {PLAN_HORIZON} dní dopředu (do {dateOf(lastDay)}).
          </span>
          {view === "week" && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "#344054", cursor: "pointer" }}>
              <input type="checkbox" checked={faces} onChange={(e) => setFaces(e.target.checked)} /> Zobrazit lidi
            </label>
          )}
        </div>

        {view === "month" && (() => {
          const ws = weekStartOf(day);
          const weeks = Math.ceil((lastDay - ws + 1) / 7);
          return (
            <div className="pln-cal">
              {DAY_SHORT.map((w) => <div key={w} className="pln-cal-h">{w}</div>)}
              {Array.from({ length: weeks * 7 }, (_, i) => ws + i).map((d) => {
                if (d < day || d > lastDay) return <div key={d} className="pln-cal-d past"><span className="dt">{d >= 1 ? dateOf(d) : ""}</span></div>;
                const st = staffOf(d);
                const pl = planOfDayLocal(d);
                const n = off(d);
                return (
                  <button key={d} className={`pln-cal-d ${selDay === d ? "sel" : ""} ${d === day ? "today" : ""}`} onClick={() => pickDay(d)}>
                    <span className="dt">
                      <span className={`pln-dot ${dayState(d)}`} />
                      {d === day ? "Dnes" : dateOf(d)}
                      {dayPlans[String(d)] && <span className="own" title="Vlastní plán dne">✎</span>}
                    </span>
                    {pl.map((sh) => {
                      const cov = coverageOf(sh.members, st, needsOf(sh));
                      const need = needTotal(cov);
                      const filled = filledTotal(cov);
                      const bad = cov.missing.length > 0;
                      return (
                        <span key={sh.id} className={`ln ${bad ? "bad" : ""}`} title={`${sh.name} ${sh.start}–${sh.end}: ${bad ? `chybí ${missingText(cov)}` : "obsazeno"}`}>
                          <span className="sn">{sh.name}</span><span className="sc">{filled}/{need}</span>
                        </span>
                      );
                    })}
                    {n > 0 && <span className="off">{n} nepřítomno</span>}
                  </button>
                );
              })}
            </div>
          );
        })()}

        {/* Týdenní přehled: řádky = směny, sloupce = dny. */}
        {view === "week" && <div className="pln-matrix">
          <table>
            <thead>
              <tr>
                <th className="rowh">Směna</th>
                {days.map((d) => (
                  <th key={d} className={`pln-dayh ${selDay === d ? "sel" : ""}`} onClick={() => pickDay(d)} title="Upravit tento den">
                    <span className={`pln-dot ${dayState(d)}`} style={{ marginRight: 5 }} />
                    {d === day ? "Dnes" : d === day + 1 ? "Zítra" : DAY_SHORT[weekdayIndex(d)]} {dateOf(d)}{dayPlans[String(d)] ? " ✎" : ""}
                    <em>{off(d) ? `${off(d)} nepřítomno` : "všichni k dispozici"}</em>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rowNames.map((name) => (
                <tr key={name}>
                  <td><div className="pln-rowname">{name}<small>{template.find((s) => s.name === name) ? `${template.find((s) => s.name === name)?.start}–${template.find((s) => s.name === name)?.end}` : "jen některé dny"}</small></div></td>
                  {days.map((d) => {
                    const dayStaff = staffOf(d);
                    const dayById = new Map(dayStaff.map((e) => [e.id, e]));
                    const dayPlan = planOfDayLocal(d);
                    const sh = dayPlan.find((s) => s.name === name);
                    if (!sh) return <td key={d} className="pln-cell" onClick={() => setSel(d)}><span style={{ color: "#98a2b3", fontSize: 12 }}>—</span></td>;
                    const cov = coverageOf(sh.members, dayStaff, needsOf(sh));
                    const need = needTotal(cov);
                    const filled = filledTotal(cov);
                    const state = fillState(cov);
                    const color = state === "ok" ? "#16a34a" : state === "warn" ? "#f59e0b" : state === "bad" ? "#dc2626" : "#d0d5dd";
                    const tips = cov.missing.length ? `Chybí: ${missingText(cov)}` : "Plně obsazeno";
                    return (
                      <td key={d} className={`pln-cell ${selDay === d ? "sel" : ""}`} onClick={() => setSel(d)} title={tips}>
                        <div className="num">{filled}/{need}<span style={{ color }}>{cov.missing.length ? `−${missingCount(cov)}` : "✓"}</span></div>
                        <div className="bar"><i style={{ width: `${need ? Math.min(100, (filled / need) * 100) : 0}%`, background: color }} /></div>
                        {!faces && (cov.missing.length ? <div className="miss" title={`Chybí ${missingText(cov)}`}>chybí {missingCount(cov)}</div> : <div className="ok">{sh.members.length} lidí</div>)}
                        {!faces && (() => {
                          const flags = sh.members.filter((m) => restIssueFor(m.employeeId, d, sh, planOfDayLocal, dateOf)).length;
                          return flags ? <div className="miss">⚠ {flags}× nesmí (odpočinek)</div> : null;
                        })()}
                        {faces && <div className="pln-faces">
                          {[...sh.members].sort((a, b) => positionOrder(a.position) - positionOrder(b.position)).map((m) => {
                            const e = dayById.get(m.employeeId) ?? byId.get(m.employeeId);
                            if (!e) return null;
                            const rest = restIssueFor(e.id, d, sh, planOfDayLocal, dateOf);
                            const pi = pairingInfo(e, sh, dayPlan, dayById, d);
                            const flag = rest ? "#dc2626" : pi ? (pi.ok ? "#16a34a" : "#f59e0b") : "";
                            const what = [`${e.name} – ${m.position}${m.fresh ? " + čerstvost" : ""}${m.coversCash ? " + pokladny 2–4" : ""}`,
                              isPresent(e) ? "" : e.status, rest ? `⚠ ${rest}` : "", pi?.text ?? "", e.guestOf ? `⇄ ${e.guestOf}` : ""].filter(Boolean).join("\n");
                            return (
                              <span key={m.employeeId} className={`pln-face ${isPresent(e) ? "" : "off"}`} title={what}
                                style={{ background: PLN_SWATCH[m.position] ?? "#98a2b3", outline: e.guestOf ? "2px solid #0ea5e9" : undefined }}>
                                {initials(e.name)}
                                {flag && <b style={{ background: flag }} />}
                              </span>
                            );
                          })}
                        </div>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
        {view === "week" && faces && <div className="pln-legend">
          {POSITIONS.filter((p) => p.name !== "Bez pozice" && !INV_POS.includes(p.name)).map((p) => (
            <span key={p.name}><i className="pln-face" style={{ width: 12, height: 12, background: PLN_SWATCH[p.name] }} />{p.short}</span>
          ))}
          <span><span className="pln-dot bad" /> nesmí (11 h odpočinek)</span>
          <span><span className="pln-dot ok" /> nováček + trenér spolu</span>
          <span><span className="pln-dot warn" /> nováček bez trenéra</span>
        </div>}
      </div>

      <div className="pln-bar" id="pln-editor" style={{ scrollMarginTop: 12 }}>
        <span className="grow">
          <strong>{selDay === null ? "Šablona" : dayLabel(selDay)}</strong>
          {selDay === null
            ? " – vzorový plán pro všechny dny bez vlastního plánu."
            : own ? " – má vlastní plán." : " – řídí se šablonou. Jakákoli úprava vytvoří vlastní plán jen pro tento den."}
          {selDay === day ? " Přesuny během směny na Přehledu se ukládají sem." : ""}
        </span>
        {selDay !== null && own && <button className="pln-btn" onClick={resetDay}>Vrátit na šablonu</button>}
        {selDay !== null && selDay < lastDay && <button className="pln-btn" onClick={copyNext}>Kopírovat na další den →</button>}
        {selDay !== null && selDay + 7 <= lastDay && <button className="pln-btn" onClick={copyWeekly}>Kopírovat na další {DAY_SHORT[weekdayIndex(selDay)]} ↻</button>}
        {selDay !== null && own && <button className="pln-btn" onClick={saveAsTemplate}>Použít jako šablonu</button>}
      </div>

      {invOpen && (
        <div className="pln-card">
          <div className="pln-head"><div><h2>📋 Naplánovat inventuru</h2><p>Vytvoří na zvolený den směnu „Inventura“ s úkoly. Přiřaď na ni lidi – během směny úkoly plní (můžeš je odškrtávat i sám) a po skončení se spočítají rozdíly ve skladu.</p></div></div>
          <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Den
                <select value={inv.day} onChange={(e) => setInv({ ...inv, day: Number(e.target.value) })} style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd" }}>
                  {Array.from({ length: 90 }, (_, i) => day + i).map((d) => <option key={d} value={d}>{dayLabel(d)}</option>)}
                </select>
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Od
                <input type="time" value={inv.start} onChange={(e) => setInv({ ...inv, start: e.target.value })} style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd" }} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Do
                <input type="time" value={inv.end} onChange={(e) => setInv({ ...inv, end: e.target.value })} style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd" }} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Počet lidí (1 vedení + počítání)
                <input type="number" min={1} max={30} value={inv.total} onChange={(e) => setInv({ ...inv, total: e.target.value })} style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd", width: 90 }} />
              </label>
              <span style={{ fontSize: 12, color: "#667085", paddingBottom: 8 }}>
                {inv.start !== inv.end ? `${((toMin(inv.end) - toMin(inv.start) + 1440) % 1440) / 60} h${toMin(inv.end) <= toMin(inv.start) ? " · přes půlnoc" : ""}` : ""}
              </span>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#344054", marginBottom: 6 }}>Úkoly, které se musí za inventuru splnit ({inv.tasks.length})</div>
              <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 4, fontSize: 13 }}>
                {inv.tasks.map((t, i) => (
                  <li key={i}>
                    <span style={{ display: "inline-flex", gap: 6, alignItems: "center", width: "100%" }}>
                      <input value={t} onChange={(e) => setInv({ ...inv, tasks: inv.tasks.map((x, j) => (j === i ? e.target.value : x)) })} style={{ flex: 1, padding: "4px 8px", borderRadius: 6, border: "1px solid #e4e7ec", font: "inherit" }} />
                      <button className="pln-btn sm" title="Odebrat úkol" onClick={() => setInv({ ...inv, tasks: inv.tasks.filter((_, j) => j !== i) })}>✕</button>
                    </span>
                  </li>
                ))}
              </ol>
              <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                <input value={inv.add} placeholder="Přidat vlastní úkol…" onChange={(e) => setInv({ ...inv, add: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter" && inv.add.trim()) setInv({ ...inv, tasks: [...inv.tasks, inv.add.trim()], add: "" }); }}
                  style={{ flex: 1, padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd", font: "inherit" }} />
                <button className="pln-btn" disabled={!inv.add.trim()} onClick={() => setInv({ ...inv, tasks: [...inv.tasks, inv.add.trim()], add: "" })}>+ Přidat</button>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="pln-btn primary" onClick={saveInv}>Naplánovat inventuru</button>
              <button className="pln-btn" onClick={() => setInvOpen(false)}>Zrušit</button>
            </div>
          </div>
        </div>
      )}
      <div className={csOpen ? "pln-card" : "pln-bar"}>
        {csOpen ? (
          <div className="pln-head"><div><h2>{csEdit ? "Upravit vlastní směnu" : "Nová vlastní směna"}</h2><p>Zadej název, od kdy do kdy a kolik lidí na ní má být (případně i na jakých pozicích).</p></div></div>
        ) : (
          <>
            <span className="grow"><strong>Vlastní směny:</strong> {template.some((x) => x.custom) ? template.filter((x) => x.custom).map((x) => `${x.name} ${x.start}–${x.end}`).join(", ") : "zatím žádné – přidej třeba noční směnu na doplňování"}</span>
            <button className="pln-btn" onClick={() => openInv()}>📋 Inventura</button>
            <button className="pln-btn primary" onClick={() => openCustom()}>+ Přidat vlastní směnu</button>
          </>
        )}
        {csOpen && (
          <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Název směny
                <input value={cs.name} placeholder="např. Noční" onChange={(e) => setCs({ ...cs, name: e.target.value })} style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd", minWidth: 160 }} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Od
                <input type="time" value={cs.start} onChange={(e) => setCs({ ...cs, start: e.target.value })} style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd" }} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Do
                <input type="time" value={cs.end} onChange={(e) => setCs({ ...cs, end: e.target.value })} style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd" }} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Počet lidí celkem
                <input type="number" min={0} max={30} value={cs.total} onChange={(e) => setCs({ ...cs, total: e.target.value })} style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd", width: 90 }} />
              </label>
              <span style={{ fontSize: 12, color: "#667085", paddingBottom: 8 }}>
                {cs.start && cs.end && cs.start !== cs.end ? `${((toMin(cs.end) - toMin(cs.start) + 1440) % 1440) / 60} h${toMin(cs.end) <= toMin(cs.start) ? " · přes půlnoc" : ""}` : ""}
              </span>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#344054", marginBottom: 6 }}>Kolik lidí na jakou pozici <small style={{ fontWeight: 400, color: "#667085" }}>(nepovinné – když nevyplníš, pozici každému vybereš sama na směně)</small></div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                {CUSTOM_POS.map((p) => (
                  <label key={p.name} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#344054", border: "1px solid #e4e7ec", borderRadius: 8, padding: "4px 8px" }}>
                    {p.icon} {p.short}
                    <input type="number" min={0} max={20} value={cs.pos[p.name] ?? ""} placeholder="0"
                      onChange={(e) => setCs({ ...cs, pos: { ...cs.pos, [p.name]: e.target.value } })} style={{ width: 48, padding: "3px 6px", borderRadius: 6, border: "1px solid #d0d5dd" }} />
                  </label>
                ))}
              </div>
              {csPosSum > Math.round(Number(cs.total) || 0) && <small style={{ color: "#b54708" }}>Na pozicích je {csPosSum} lidí – celkový počet se podle toho zvedne na {csPosSum}.</small>}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center", fontSize: 13, color: "#344054" }}>
              <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                <input type="checkbox" checked={cs.fresh} onChange={(e) => setCs({ ...cs, fresh: e.target.checked })} /> Potřebuje specialistu čerstvosti
              </label>
              {!csEdit && selDay !== null && (
                <select value={cs.scope} onChange={(e) => setCs({ ...cs, scope: e.target.value as "all" | "day" })} style={{ padding: "5px 8px", borderRadius: 8, border: "1px solid #d0d5dd" }}>
                  <option value="all">Přidat do šablony a všech dnů</option>
                  <option value="day">Jen pro {dayLabel(selDay)}</option>
                </select>
              )}
              <span style={{ flex: 1 }} />
              <button className="pln-btn" onClick={() => { setCsOpen(false); setCsEdit(null); }}>Zrušit</button>
              <button className="pln-btn primary" onClick={saveCustom}>{csEdit ? "Uložit změny" : "✓ Přidat směnu"}</button>
            </div>
          </div>
        )}
      </div>

      <PlanEditor key={String(sel)} plan={shown} setPlan={setShown} onEditShift={(sh) => openCustom(sh)} onDeleteShift={deleteCustom}
        // Šablona platí pro všechny dny – dnešní nemoc či dovolená nikomu nebrání v zařazení do šablony.
        employees={selDay === null ? staff.filter((e) => !e.guestOf || e.external).map((e) => ({ ...e, status: "Aktivní" as Status })) : staff} setNotice={setNotice}
        allowGuests={selDay !== null}
        planDay={selDay}
        brigCheck={brigCheck}
        restIssue={selDay === null ? undefined : (id, s) => restIssueFor(id, selDay, s, (dd) => (dd === selDay ? shown : planOfDayLocal(dd)), (dd) => dateOf(dd))}
        lateStart={selDay === null ? undefined : (id, s) => lateStartFor(id, selDay, s, (dd) => (dd === selDay ? shown : planOfDayLocal(dd)))} />
    </div>
  );
}

// Tolerance (norma přirozených úbytků) – rozdíl do 0,3 % hodnoty zásob je v pořádku.
const INV_TOLERANCE = 0.003;
function InvReportView({ r, onClose, dateOf }: { r: InvReport; onClose: () => void; dateOf?: (d: number) => string }) {
  const kc = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")} Kč`;
  const sg = (n: number) => (n > 0 ? `+${n}` : String(n));
  const rows = r.lines.map((l) => {
    const counted = l.book - l.expired;
    const diff = l.real - counted;
    return { ...l, counted, diff, diffKc: diff * l.price };
  });
  const bookKc = rows.reduce((n, l) => n + l.book * l.price, 0);
  const realKc = rows.reduce((n, l) => n + l.real * l.price, 0);
  const expKc = rows.reduce((n, l) => n + l.expired * l.price, 0);
  const manko = rows.reduce((n, l) => n + (l.diffKc < 0 ? -l.diffKc : 0), 0);
  const plus = rows.reduce((n, l) => n + (l.diffKc > 0 ? l.diffKc : 0), 0);
  const net = plus - manko;
  const pct = bookKc ? (net / bookKc) * 100 : 0;
  const loss = manko - plus + expKc;
  const ok = -net <= bookKc * INV_TOLERANCE;
  const diffs = rows.filter((l) => l.diff !== 0).sort((a, b) => a.diffKc - b.diffKc);
  const expired = rows.filter((l) => l.expired > 0).sort((a, b) => b.expired * b.price - a.expired * a.price);
  const cats = [...new Set(rows.map((l) => l.category))].map((c) => {
    const list = rows.filter((l) => l.category === c);
    const m = list.reduce((n, l) => n + (l.diffKc < 0 ? -l.diffKc : 0), 0);
    const p = list.reduce((n, l) => n + (l.diffKc > 0 ? l.diffKc : 0), 0);
    return { c, items: list.length, bad: list.filter((l) => l.diff !== 0).length, book: list.reduce((n, l) => n + l.book * l.price, 0), real: list.reduce((n, l) => n + l.real * l.price, 0), m, p, exp: list.reduce((n, l) => n + l.expired * l.price, 0) };
  }).sort((a, b) => (b.m - b.p) - (a.m - a.p));
  const worst = cats[0];
  const box = (label: string, value: string, color = "#111827") => (
    <div style={{ border: "1px solid #9ca3af", padding: "5px 8px" }}><div style={{ fontSize: 9, color: "#4b5563", textTransform: "uppercase", letterSpacing: ".03em" }}>{label}</div><div style={{ fontSize: 15, fontWeight: 800, color }}>{value}</div></div>
  );
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="plp">
      <style>{PRINT_CSS}</style>
      <div className="plp-toolbar">
        <strong>📄 Inventurní protokol · {r.date}</strong>
        <button className="go" onClick={() => window.print()}>Tisknout / PDF</button>
        <button onClick={onClose}>Zavřít</button>
      </div>
      <div className="plp-sheet">
        <div className="plp-head">
          <div><h1>Inventurní protokol – fyzická inventura zásob</h1><div className="sub">Prodejna {MY_STORE} · inventura {r.date} {r.start}–{r.end} · úkoly splněny {r.tasksDone}/{r.tasksTotal}</div></div>
          <div className="right"><b>{ok ? "V TOLERANCI" : "NAD TOLERANCÍ"}</b>norma úbytků {(INV_TOLERANCE * 100).toLocaleString("cs-CZ")} % hodnoty zásob</div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginBottom: 8 }}>
          {box("Účetní stav zásob", kc(bookKc))}
          {box("Skutečný stav zásob", kc(realKc))}
          {box("Inventurní rozdíl (netto)", `${net > 0 ? "+" : ""}${kc(net)}`, net < 0 ? "#b91c1c" : "#15803d")}
          {box("Rozdíl v % zásob", `${pct > 0 ? "+" : ""}${pct.toLocaleString("cs-CZ", { maximumFractionDigits: 2 })} %`, ok ? "#15803d" : "#b91c1c")}
          {box("Manko (chybí)", kc(manko), "#b91c1c")}
          {box("Přebytek (navíc)", kc(plus), "#15803d")}
          {box("Odpis prošlého", kc(expKc), "#b45309")}
          {box("Celková ztráta", kc(Math.max(0, loss)), loss > 0 ? "#b91c1c" : "#15803d")}
        </div>
        <div style={{ fontSize: 10, marginBottom: 8, lineHeight: 1.5 }}>
          <b>Shrnutí:</b> přepočteno {rows.length} položek, rozdíl zjištěn u {diffs.length} ({rows.length ? Math.round((diffs.length / rows.length) * 100) : 0} %), prošlé zboží odepsáno u {expired.length} položek.
          {" "}{ok ? "Inventurní rozdíl je v toleranci přirozených úbytků." : `Manko přesahuje normu přirozených úbytků o ${kc(-net - bookKc * INV_TOLERANCE)} – doporučeno prošetřit příčiny (krádeže, chyby při příjmu, neodepsané škody).`}
          {worst && worst.m - worst.p > 0 ? ` Nejvyšší manko: ${worst.c} (${kc(worst.m - worst.p)}).` : ""}
        </div>
        <table>
          <thead><tr><th style={{ width: "26%" }}>Oddělení</th><th>Položek</th><th>S rozdílem</th><th>Účetní stav</th><th>Skutečný stav</th><th>Manko</th><th>Přebytek</th><th>Odpis prošlého</th><th>Rozdíl netto</th></tr></thead>
          <tbody>
            {cats.map((c) => (
              <tr key={c.c}><td style={{ fontWeight: 700 }}>{c.c}</td><td style={{ textAlign: "right" }}>{c.items}</td><td style={{ textAlign: "right" }}>{c.bad}</td><td style={{ textAlign: "right" }}>{kc(c.book)}</td><td style={{ textAlign: "right" }}>{kc(c.real)}</td>
                <td style={{ textAlign: "right", color: "#b91c1c" }}>{c.m ? kc(c.m) : "–"}</td><td style={{ textAlign: "right", color: "#15803d" }}>{c.p ? kc(c.p) : "–"}</td><td style={{ textAlign: "right", color: "#b45309" }}>{c.exp ? kc(c.exp) : "–"}</td>
                <td style={{ textAlign: "right", fontWeight: 800, color: c.p - c.m < 0 ? "#b91c1c" : "#111827" }}>{c.p - c.m ? kc(c.p - c.m) : "–"}</td></tr>
            ))}
            <tr className="group"><td>Celkem</td><td style={{ textAlign: "right" }}>{rows.length}</td><td style={{ textAlign: "right" }}>{diffs.length}</td><td style={{ textAlign: "right" }}>{kc(bookKc)}</td><td style={{ textAlign: "right" }}>{kc(realKc)}</td><td style={{ textAlign: "right" }}>{kc(manko)}</td><td style={{ textAlign: "right" }}>{kc(plus)}</td><td style={{ textAlign: "right" }}>{kc(expKc)}</td><td style={{ textAlign: "right" }}>{kc(net)}</td></tr>
          </tbody>
        </table>
        <div className="sign">
          <div>Inventurní komise: {r.people.length ? r.people.join(", ") : "—"}</div>
          <div>Vedoucí prodejny: Matyáš Tibitanzl · datum {r.date}</div>
          <div>Podpis</div>
        </div>
      </div>
      <div className="plp-sheet">
        <div className="plp-head"><div><h1>Inventurní rozdíly po položkách</h1><div className="sub">Položky, kde se skutečný stav liší od účetního · seřazeno od největšího manka</div></div><div className="right"><b>{diffs.length} položek</b>{r.date}</div></div>
        {diffs.length === 0 ? <div style={{ fontSize: 11, padding: 8 }}>Bez rozdílů – skutečný stav odpovídá účetnímu.</div> : (
          <table>
            <thead><tr><th style={{ width: "30%" }}>Položka</th><th style={{ width: "16%" }}>Oddělení</th><th>Cena / ks</th><th>Účetně ks</th><th>Skutečně ks</th><th>Rozdíl ks</th><th>Rozdíl Kč</th><th>Typ</th></tr></thead>
            <tbody>
              {diffs.map((l) => (
                <tr key={l.id}><td style={{ fontWeight: 700 }}>{l.name}</td><td>{l.category}</td><td style={{ textAlign: "right" }}>{kc(l.price)}</td><td style={{ textAlign: "right" }}>{l.counted}</td><td style={{ textAlign: "right" }}>{l.real}</td>
                  <td style={{ textAlign: "right", fontWeight: 800, color: l.diff < 0 ? "#b91c1c" : "#15803d" }}>{sg(l.diff)}</td>
                  <td style={{ textAlign: "right", fontWeight: 800, color: l.diff < 0 ? "#b91c1c" : "#15803d" }}>{l.diffKc > 0 ? "+" : ""}{kc(l.diffKc)}</td><td style={{ textAlign: "center" }}>{l.diff < 0 ? "manko" : "přebytek"}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        {expired.length > 0 && (
          <>
            <h3 style={{ fontSize: 12, margin: "10px 0 4px" }}>Odpis prošlého zboží při inventuře</h3>
            <table>
              <thead><tr><th style={{ width: "40%" }}>Položka</th><th>Oddělení</th><th>Ks</th><th>Cena / ks</th><th>Hodnota odpisu</th></tr></thead>
              <tbody>{expired.map((l) => <tr key={l.id}><td>{l.name}</td><td>{l.category}</td><td style={{ textAlign: "right" }}>{l.expired}</td><td style={{ textAlign: "right" }}>{kc(l.price)}</td><td style={{ textAlign: "right", color: "#b45309", fontWeight: 700 }}>{kc(l.expired * l.price)}</td></tr>)}</tbody>
            </table>
          </>
        )}
        <div className="legend"><span><b>Účetní stav</b> = co eviduje systém (regál + sklad)</span><span><b>Skutečný stav</b> = co se při inventuře napočítalo</span><span><b>Manko</b> = chybí oproti systému</span><span><b>Přebytek</b> = navíc oproti systému</span>{dateOf ? <span>vytištěno {dateOf(r.day)}</span> : null}</div>
        <div className="sign"><div>Sepsal(a)</div><div>Zkontroloval(a)</div><div>Schválil: Matyáš Tibitanzl</div></div>
      </div>
    </div>,
    document.body,
  );
}

// Seznam úkolů inventury (v plánu směn i v Přehledu).
function InvChecklist({ inv, onToggle, dateOf, people = [], onAssign }: {
  inv: Inventory; onToggle?: (taskId: string) => void; dateOf?: (d: number) => string;
  people?: InvPerson[]; onAssign?: (taskId: string, who: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const done = inv.tasks.filter((t) => t.done).length;
  const byId = new Map(people.map((p) => [p.id, p]));
  // Každý dělá najednou jen jeden úkol – první nehotový, který má přidělený; další čekají ve frontě.
  const activeOf = new Map<string, string>();
  inv.tasks.forEach((t) => { if (!t.done && t.who && !activeOf.has(t.who)) activeOf.set(t.who, t.id); });
  const eta = (t: InvTask, sp: number) => Math.max(1, Math.round(((100 - (t.progress ?? 0)) / 100) * invTaskMins(t.text) / sp));
  return (
    <div style={{ margin: "6px 12px 8px", padding: "8px 10px", border: "1px solid #fedf89", background: "#fffcf5", borderRadius: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 700, color: "#93370d", marginBottom: 6 }}>
        <span>📋 Úkoly inventury</span><span>{done}/{inv.tasks.length} hotovo</span>
      </div>
      <div style={{ height: 5, borderRadius: 99, background: "#fef0c7", overflow: "hidden", marginBottom: 8 }}>
        <i style={{ display: "block", height: "100%", width: `${inv.tasks.length ? (done / inv.tasks.length) * 100 : 0}%`, background: done === inv.tasks.length ? "#16a34a" : "#f79009" }} />
      </div>
      {people.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 6, marginBottom: 8 }}>
          {people.map((p) => {
            const tid = activeOf.get(p.id);
            const t = tid ? inv.tasks.find((x) => x.id === tid) : undefined;
            const queue = inv.tasks.filter((x) => !x.done && x.who === p.id).length;
            const mine = inv.tasks.filter((x) => x.done && x.who === p.id).length;
            return (
              <div key={p.id} style={{ border: "1px solid #f5e1b5", background: "#fff", borderRadius: 8, padding: "5px 8px", fontSize: 12, opacity: p.present ? 1 : 0.55 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                  <b>{p.lead ? "★ " : ""}{p.name}</b>
                  <span style={{ color: "#667085" }}>{invSpeedLabel(p.speed)}</span>
                </div>
                {!p.present ? <div style={{ color: "#b42318" }}>není na směně</div>
                  : t ? (
                    <>
                      <div style={{ color: "#344054", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={t.text}>{t.text}</div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <div style={{ flex: 1, height: 7, borderRadius: 99, background: "#f2f4f7", overflow: "hidden" }}>
                          <i style={{ display: "block", height: "100%", width: `${Math.min(100, t.progress ?? 0)}%`, background: "#2563eb", transition: "width .6s" }} />
                        </div>
                        <span style={{ fontWeight: 700, color: "#1d4ed8", minWidth: 32, textAlign: "right" }}>{Math.floor(t.progress ?? 0)} %</span>
                      </div>
                      <div style={{ color: "#667085" }}>ještě ≈ {eta(t, p.speed)} min{queue > 1 ? ` · ve frontě ${queue - 1}` : ""} · hotovo {mine}</div>
                    </>
                  ) : <div style={{ color: "#667085" }}>volný – vezme si další úkol · hotovo {mine}</div>}
              </div>
            );
          })}
        </div>
      )}
      <div style={{ display: "grid", gap: 3 }}>
        {inv.tasks.map((t) => {
          const p = t.who ? byId.get(t.who) : undefined;
          const active = !t.done && t.who && activeOf.get(t.who) === t.id;
          return (
            <div key={t.id} style={{ display: "grid", gridTemplateColumns: "auto 1fr auto 120px", gap: 8, alignItems: "center", fontSize: 12.5 }}>
              <input type="checkbox" checked={!!t.done} disabled={!onToggle} onChange={() => onToggle?.(t.id)} />
              <span style={{ color: t.done ? "#667085" : "#344054", textDecoration: t.done ? "line-through" : "none" }}>
                {t.text}{t.done && t.by === "auto" && p ? <small style={{ color: "#98a2b3" }}> · {p.name.split(" ")[0]}</small> : null}
              </span>
              {onAssign && !t.done && people.length > 0 ? (
                <select value={t.who ?? ""} onChange={(e) => onAssign(t.id, e.target.value || null)} style={{ font: "inherit", fontSize: 12, padding: "2px 4px", borderRadius: 6, border: "1px solid #e4e7ec", maxWidth: 150 }}>
                  <option value="">— kdo bude volný —</option>
                  {people.map((x) => <option key={x.id} value={x.id}>{x.lead ? "★ " : ""}{x.name}</option>)}
                </select>
              ) : <span style={{ fontSize: 12, color: "#667085" }}>{p?.name ?? ""}</span>}
              {t.done ? <span style={{ fontSize: 11, color: "#067647", fontWeight: 700 }}>✓ hotovo</span>
                : active ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <div style={{ flex: 1, height: 6, borderRadius: 99, background: "#f2f4f7", overflow: "hidden" }}><i style={{ display: "block", height: "100%", width: `${Math.min(100, t.progress ?? 0)}%`, background: "#2563eb", transition: "width .6s" }} /></div>
                    <span style={{ fontSize: 11, color: "#1d4ed8", fontWeight: 700 }}>{Math.floor(t.progress ?? 0)}%</span>
                  </div>
                ) : <span style={{ fontSize: 11, color: "#98a2b3" }}>{t.who ? "ve frontě" : `≈ ${invTaskMins(t.text)} min`}</span>}
            </div>
          );
        })}
      </div>
      {inv.result && <div style={{ marginTop: 6, fontSize: 12.5, fontWeight: 700, color: inv.ok ? "#067647" : "#b42318" }}>{inv.result}</div>}
      {inv.report && <button className="pln-btn primary" style={{ marginTop: 6 }} onClick={() => setOpen(true)}>📄 Inventurní protokol</button>}
      {open && inv.report && <InvReportView r={inv.report} onClose={() => setOpen(false)} dateOf={dateOf} />}
    </div>
  );
}

// Barevné odlišení DPP / DPČ v plánu směn.
const contractCls = (e: Employee) => (e.external ? "k-ext" : e.contract === "DPP" ? "k-dpp" : e.contract === "DPČ" ? "k-dpc" : "");

function PlanEditor({ plan, setPlan, employees, setNotice, restIssue, allowGuests = false, planDay = null, onEditShift, onDeleteShift, brigCheck, lateStart }: {
  lateStart?: (employeeId: string, s: Shift) => string | null;
  brigCheck?: (e: Employee, s: Shift) => BrigCheck; // limity DPP / DPČ
  onEditShift?: (s: Shift) => void; // úprava vlastní směny (název, čas, počty lidí)
  onDeleteShift?: (s: Shift) => void; // smazání vlastní směny
  planDay?: number | null; // den, který se plánuje (null = šablona)
  allowGuests?: boolean; // půjčení lidé jdou plánovat jen na konkrétní dny (ne do šablony)
  restIssue?: (employeeId: string, s: Shift) => string | null;
  plan: Shift[];
  setPlan: React.Dispatch<React.SetStateAction<Shift[]>>;
  employees: Employee[];
  setNotice: (text: string) => void;
}) {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const taken = new Set(plan.flatMap((s) => s.members.map((x) => x.employeeId)));
  const free = employees
    .filter((e) => e.status === "Aktivní" && !taken.has(e.id) && (!e.guestOf || e.external || allowGuests))
    .sort((a, b) => Number(!!a.guestOf) - Number(!!b.guestOf) || a.name.localeCompare(b.name));
  const patch = (id: string, change: Partial<Shift>) =>
    setPlan((list) => list.map((s) => (s.id === id ? { ...s, ...change } : s)));
  const covOf = (s: Shift) => coverageOf(s.members, employees, needsOf(s));
  // Mzdový náklad směny za den: HPP podílem z měsíční mzdy, DPP/DPČ podle hodin směny (+ odvody).
  const shiftCost = (s: Shift) =>
    s.members.reduce((n, x) => {
      const e = byId.get(x.employeeId);
      if (!e) return n;
      const hours = memberHours(s, x);
      const over = Math.max(0, hours - SHIFT_NORM);
      const gross = e.contract === "HPP"
        ? e.salary / MONTH_DAYS + over * rateOf(e) * (1 + OVERTIME_BONUS)
        : hours * rateOf(e) + over * rateOf(e) * OVERTIME_BONUS;
      return n + gross * (e.contract === "DPP" ? 1 : 1 + LEVY);
    }, 0);
  const shiftOfMember = (id: string) => plan.find((x) => x.members.some((m) => m.employeeId === id));
  const blocked = (e: Employee, s: Shift) => restIssue?.(e.id, s) ?? brigCheck?.(e, s).issue ?? null;
  // Brigádníci, kteří jsou v tomto plánu už teď přes limit (např. po zkopírování dne nebo změně času směny).
  const overLimit = plan.flatMap((s) => s.members.map((m) => ({ s, e: byId.get(m.employeeId) })))
    .filter((x): x is { s: Shift; e: Employee } => !!x.e && isBrigadnik(x.e))
    .map(({ s, e }) => ({ s, e, issue: brigCheck?.(e, { ...s, members: s.members.filter((m) => m.employeeId !== e.id) }).issue ?? null }))
    .filter((x) => x.issue);
  // Změna času směny: neprojde, když by tím někdo z brigádníků přetáhl limit.
  const setTime = (s: Shift, change: { start?: string; end?: string }) => {
    const next = { ...s, ...change };
    const bad = s.members.map((m) => byId.get(m.employeeId)).filter((e): e is Employee => !!e && isBrigadnik(e))
      .map((e) => ({ e, issue: brigCheck?.(e, { ...next, members: next.members.filter((m) => m.employeeId !== e.id) }).issue }))
      .find((x) => x.issue);
    if (bad) return setNotice(`Čas směny nejde změnit: ${bad.e.name} by přetáhl(a) limit – ${bad.issue}.`);
    patch(s.id, change);
  };

  // Kdo připadá v úvahu na pozici: na vedení jen vedoucí/zástupci/manažeři (i z jiné směny – přesunou se).
  const candidatesFor = (s: Shift, pos: Position | null) => {
    if (pos === "Vedení směny") {
      return employees
        .filter((e) => e.status === "Aktivní" && canLead(e) && !s.members.some((m) => m.employeeId === e.id))
        .sort((a, b) => (a.role ?? "").localeCompare(b.role ?? ""));
    }
    // Na pekárnu jen lidé se zaměřením Pekárna (Training → Zaměření).
    const list = pos === "Pekař" ? free.filter((e) => hasFocus(e, "Pekárna")) : [...free];
    if (pos === "Brigádník") list.sort((a, b) => Number(!isBrigadnik(a)) - Number(!isBrigadnik(b)));
    return list;
  };
  const defaultPosFor = (s: Shift, e: Employee): Position => {
    if (s.inventory) return positionsFor(e, undefined, s).some((p) => p.name === "Inventura vedení") && !s.members.some((m) => m.position === "Inventura vedení") ? "Inventura vedení" : "Inventura";
    if (!isFlexShift(s)) return "Krabicování / doplňování";
    if (isBrigadnik(e)) return "Brigádník";
    return e.position && positionsFor(e, undefined, s).some((p) => p.name === e.position) ? e.position : "Attendant";
  };
  // Krátký odpočinek přidání nebrání: člověka lze dát do směny a čas mu upravit (late = rovnou s pozdějším příchodem).
  // Napevno brání jen limit hodin DPP / DPČ.
  const add = (s: Shift, employeeId: string, pos: Position | null, late?: string) => {
    const e = byId.get(employeeId);
    if (!e) return;
    const limit = brigCheck?.(e, s).issue ?? null;
    if (limit) return setNotice(`${e.name} na tuto směnu nemůže: ${limit}.`);
    const rest = late ? null : restIssue?.(e.id, s) ?? null;
    const position = pos ?? defaultPosFor(s, e);
    const from = shiftOfMember(employeeId);
    setPlan((list) => list.map((x) => {
      if (x.id === s.id) return { ...x, members: [...x.members.filter((m) => m.employeeId !== employeeId), { employeeId, position, coversCash: false, ...(late ? { from: late, to: s.end } : {}) }] };
      if (x.id === from?.id) return { ...x, members: x.members.filter((m) => m.employeeId !== employeeId) };
      return x;
    }));
    if (late) return setNotice(`${e.name} přidán(a) na ${s.name} s pozdějším příchodem v ${late} – odpočinek ${MIN_REST_H} h je dodržen.`);
    if (rest) return setNotice(`${e.name} přidán(a) na ${s.name} i přes krátký odpočinek (${rest}). Uprav mu čas v zobrazení Časová osa, aby měl ${MIN_REST_H} h pauzu.`);
    if (from && from.id !== s.id) setNotice(`${e.name} přesunut(a) ze směny ${from.name} na ${s.name} (${position}).`);
  };
  const update = (s: Shift, id: string, change: Partial<Member>) =>
    patch(s.id, { members: s.members.map((x) => (x.employeeId === id ? { ...x, ...change } : x)) });
  const remove = (s: Shift, id: string) => patch(s.id, { members: s.members.filter((x) => x.employeeId !== id) });

  const bringTrainer = (s: Shift, trainerId: string) => {
    const tr = byId.get(trainerId);
    if (!tr) return;
    const issue = restIssue?.(trainerId, s);
    if (issue) return setNotice(`${tr.name} na tuto směnu nemůže: ${issue}.`);
    if (tr.status !== "Aktivní") return setNotice(`${tr.name} ten den nemůže (${tr.status.toLowerCase()}).`);
    const from = shiftOfMember(trainerId);
    const old = from?.members.find((m) => m.employeeId === trainerId)?.position;
    const pos: Position = old && positionsFor(tr, undefined, s).some((p) => p.name === old) ? old : canLead(tr) ? "Vedení směny" : defaultPosFor(s, tr);
    setPlan((list) => list.map((x) => {
      if (x.id === s.id) return { ...x, members: [...x.members.filter((m) => m.employeeId !== trainerId), { employeeId: trainerId, position: pos, coversCash: false }] };
      if (x.id === from?.id) return { ...x, members: x.members.filter((m) => m.employeeId !== trainerId) };
      return x;
    }));
    setNotice(`${tr.name} je teď na směně ${s.name} spolu se svým nováčkem${from && from.id !== s.id ? ` (přesunut(a) ze směny ${from.name})` : ""}.`);
  };

  const confirmPlan = () => {
    const gaps = plan.map((s) => ({ s, cov: covOf(s) })).filter(({ cov }) => cov.missing.length > 0);
    if (gaps.length === 0) return setNotice("Plán směn je potvrzený a všechny směny jsou plně obsazené.");
    const list = gaps.map(({ s, cov }) => `• ${s.name}: chybí ${missingText(cov)}`).join("\n");
    if (!window.confirm(`Některé směny nejsou plně obsazené:\n\n${list}\n\nChceš plán přesto potvrdit a pokračovat?`)) return;
    setNotice(`Plán potvrzen s nedostatky (${gaps.map(({ s }) => s.name).join(", ")}). Během směny můžeš lidi přesouvat na Přehledu.`);
  };

  // Kdo je v zaučení a kdo ho zaučuje (pro výběr do slotu).
  const obText = (e: Employee) => {
    const parts: string[] = [];
    const ob = e.onboarding;
    if (ob && ob.doneDay == null && (planDay == null || (planDay >= ob.startDay && planDay < ob.startDay + ONBOARDING_DAYS))) {
      const dd = planDay == null ? "" : ` ${planDay - ob.startDay + 1}/${ONBOARDING_DAYS}`;
      const tr = ob.trainerId ? byId.get(ob.trainerId) : undefined;
      const trShift = ob.trainerId ? shiftOfMember(ob.trainerId) : undefined;
      parts.push(`◎ v zaučení${dd} – zaučuje ${tr ? `${tr.name}${trShift ? ` (${trShift.name.toLowerCase()})` : ""}` : "zatím nikdo"}`);
    }
    const mine = employees.filter((t) => t.onboarding && t.onboarding.doneDay == null && t.onboarding.trainerId === e.id &&
      (planDay == null || (planDay >= t.onboarding.startDay && planDay < t.onboarding.startDay + ONBOARDING_DAYS)));
    if (mine.length) parts.push(`◎ zaučuje ${mine.map((t) => { const ts = shiftOfMember(t.id); return `${t.name}${ts ? ` (${ts.name.toLowerCase()})` : ""}`; }).join(", ")}`);
    return parts.length ? ` · ${parts.join(" · ")}` : "";
  };

  // Výběr člověka do prázdného slotu (rovnou přidá).
  const SlotPicker = ({ s, pos, label, mini }: { s: Shift; pos: Position | null; label: string; mini?: boolean }) => {
    const offDay = (e: Employee) => planDay != null && isBrigadnik(e) && !e.guestOf && !workDaysOf(e).includes(weekdayIndex(planDay));
    const list = [...candidatesFor(s, pos)].sort((a, b) => Number(offDay(a)) - Number(offDay(b)));
    const ok = list.filter((e) => !blocked(e, s));
    const no = list.filter((e) => blocked(e, s));
    const lead = pos === "Vedení směny";
    const text = (e: Employee) => {
      const other = shiftOfMember(e.id);
      return `${e.external ? "EXT · " : ""}${e.name} · ${lead && e.role ? e.role : e.contract}${e.external ? " · externista" : e.guestOf ? ` · ⇄ ${e.guestOf.replace("Prodejna ", "")}` : ""}${obText(e)}${offDay(e) ? ` · obvykle chodí ${daysText(workDaysOf(e))}` : ""}${brigCheck && isBrigadnik(e) && !e.guestOf ? (() => { const c = brigCheck(e, s); return ` · ${c.pct != null && c.pct >= LIMIT_DANGER ? "🔴 " : c.pct != null && c.pct >= LIMIT_WARN ? "🟠 " : ""}${c.note}${c.pct != null ? ` (${c.pct} %)` : ""}`; })() : ""}${other && other.id !== s.id ? ` (teď ${other.name})` : ""}`;
    };
    return (
      <div className={`pln-slot${mini ? " mini" : ""}`} title={mini ? label.replace("…", "") : undefined}>
        <i>+</i>
        <select value="" aria-label={label} onChange={(ev) => { const [id, late] = ev.target.value.split("@"); if (id) add(s, id, pos, late || undefined); }}>
          <option value="">{ok.length ? label : lead ? "Žádný volný vedoucí ani zástupce" : pos === "Pekař" ? "Nikdo volný se zaměřením pekárna (Training → Zaměření)" : "Nikdo volný"}</option>
          {lead ? (
            <>
              {ok.some((e) => !e.external) && <optgroup label="Vedoucí, zástupci, manažeři">{ok.filter((e) => !e.external).map((e) => <option key={e.id} value={e.id}>{text(e)}</option>)}</optgroup>}
              {ok.some((e) => e.external) && <optgroup label="Externisté">{ok.filter((e) => e.external).map((e) => <option key={e.id} value={e.id}>{text(e)}</option>)}</optgroup>}
            </>
          ) : (
            <>
              {ok.some((e) => !e.guestOf && !isBrigadnik(e) && !isManagement(e.id)) && <optgroup label="Kmenoví (HPP)">{ok.filter((e) => !e.guestOf && !isBrigadnik(e) && !isManagement(e.id)).map((e) => <option key={e.id} value={e.id}>{text(e)}</option>)}</optgroup>}
              {ok.some((e) => !e.guestOf && isBrigadnik(e)) && <optgroup label="Brigádníci (DPP / DPČ)">{ok.filter((e) => !e.guestOf && isBrigadnik(e)).map((e) => <option key={e.id} value={e.id}>{text(e)}</option>)}</optgroup>}
              {ok.some((e) => e.guestOf && !e.external) && <optgroup label="Půjčení z jiných prodejen">{ok.filter((e) => e.guestOf && !e.external).map((e) => <option key={e.id} value={e.id}>{text(e)}</option>)}</optgroup>}
              {ok.some((e) => e.external) && <optgroup label="Externisté">{ok.filter((e) => e.external).map((e) => <option key={e.id} value={e.id}>{text(e)}</option>)}</optgroup>}
              {ok.some((e) => isManagement(e.id)) && <optgroup label="Vedení prodejny">{ok.filter((e) => isManagement(e.id)).map((e) => <option key={e.id} value={e.id}>{text(e)}</option>)}</optgroup>}
            </>
          )}
          {no.length > 0 && (
            <optgroup label={`Krátký odpočinek (${MIN_REST_H} h) – přidat jde, čas pak uprav · limit DPP / DPČ přidat nejde`}>
              {no.flatMap((e) => {
                const limit = brigCheck?.(e, s).issue ?? null;
                if (limit) return [<option key={e.id} value={e.id} disabled>{e.name} – {limit}</option>];
                // Když jde odpočinek dodržet pozdějším příchodem, nabídne se rovnou i ten.
                const late = lateStart?.(e.id, s) ?? null;
                return [
                  ...(late ? [<option key={`${e.id}-late`} value={`${e.id}@${late}`}>{e.name} – přijde později, od {late} (odpočinek dodržen)</option>] : []),
                  <option key={e.id} value={e.id}>{e.name} – přidat i přes krátký odpočinek (čas upravím sám)</option>,
                ];
              })}
            </optgroup>
          )}
        </select>
      </div>
    );
  };

  // Kompaktní zobrazení: člověk = malý štítek, kliknutím se otevře úprava (pozice, čerstvost, pokladna, odebrat).
  const [picked, setPicked] = useState<{ sid: string; eid: string } | null>(null);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  // Zobrazení: „karty“ (pozice vedle sebe, u člověka rovnou výběr pozice – jako dřív) nebo „tabulka“ (kompaktní řádky).
  const [layout, setLayout] = useState<"cards" | "rows">(() => {
    try { return localStorage.getItem("sms-plan-layout") === "rows" ? "rows" : "cards"; } catch { return "cards"; }
  });
  useEffect(() => {
    try { localStorage.setItem("sms-plan-layout", layout); } catch { /* nic */ }
    window.dispatchEvent(new Event(PLAN_LAYOUT_EVENT));
  }, [layout]);
  // Horní přepínač Karty / Tabulka na stránce Docházka mění totéž zobrazení.
  useEffect(() => {
    const sync = () => { const v = readPlanLayout(); setLayout((cur) => (cur === v ? cur : v)); };
    window.addEventListener(PLAN_LAYOUT_EVENT, sync);
    return () => window.removeEventListener(PLAN_LAYOUT_EVENT, sync);
  }, []);

  // Karta člověka (zobrazení Karty): jméno, pozice, ❦ / ₭, upozornění – vše hned vidět, bez rozklikávání.
  const personCard = (s: Shift, x: Member) => {
    const e = byId.get(x.employeeId);
    if (!e) return null;
    const f = flagsOf(s, x);
    const mid = isMidShift(s);
    const pi = pairingInfo(e, s, plan, byId, planDay);
    const canCash = !mid && x.position !== "Hlavní pokladní";
    const canFresh = !mid && hasFocus(e, "Čerstvost");
    return (
      <div key={x.employeeId} draggable title="Táhni myší = přesun na jinou pozici nebo směnu"
        onDragStart={(ev) => { ev.dataTransfer.setData("text/plain", x.employeeId); ev.dataTransfer.effectAllowed = "move"; }}
        onDragEnd={() => setDragOver(null)}
        className={`pe-card ${f.bad.length ? "bad" : f.warn.length ? "warn" : ""} ${isPresent(e) ? "" : "out"} ${contractCls(e)}`}>
        <div className="pe-card-h">
          <span className="av">{initials(e.name)}</span>
          <div className="who">
            <strong>{e.name}</strong>
            <small>
              {isBrigadnik(e) && <em className="ctag">{e.contract}</em>}
              {e.external && <em className="ctag ext">EXTERNISTA</em>}
              {e.external ? "oblastní vedení" : e.guestOf ? `⇄ ${e.guestOf.replace("Prodejna ", "")}${isBrigadnik(e) ? "" : ` · ${e.contract}`}` : isBrigadnik(e) ? "" : e.contract}
              {e.role ? ` · ${e.role}` : ""}
              {(e.focus ?? []).map((fc) => (fc === "Pekárna" ? " · ◐ pekárna" : " · ❦ čerstvost")).join("")}
            </small>
            {isBrigadnik(e) && !e.guestOf && brigCheck && (() => { const c = brigCheck(e, { ...s, members: s.members.filter((m) => m.employeeId !== e.id) }); return c.pct != null ? <LimitBar pct={c.pct} text={c.note} /> : null; })()}
          </div>
          <button className="pe-act rm" title="Odebrat ze směny" onClick={() => remove(s, x.employeeId)}>×</button>
        </div>
        <div className="pe-card-a">
          <select value={x.position} title="Pozice na směně" onChange={(ev) => update(s, x.employeeId, { position: ev.target.value as Position })}>
            {positionsFor(e, x.position, s).map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
          {canFresh && (
            <button className={`pln-tgl ${x.fresh ? "on" : ""}`} title="Specialista čerstvosti"
              onClick={() => patch(s.id, { members: s.members.map((y) => ({ ...y, fresh: y.employeeId === x.employeeId ? !x.fresh || undefined : undefined })) })}>❦</button>
          )}
          {canCash && (
            <button className={`pln-tgl cash ${x.coversCash ? "on" : ""}`} title="Odbíhá na pokladnu č. 2, 3, 4" onClick={() => update(s, x.employeeId, { coversCash: !x.coversCash })}>₭ 2–4</button>
          )}
        </div>
        {(f.bad.length > 0 || f.warn.length > 0 || f.ok.length > 0) && (
          <div className="pe-card-n">
            {f.bad.map((t) => <div key={t} style={{ color: "#b42318" }}>⚠ {t}</div>)}
            {f.warn.map((t) => <div key={t} style={{ color: "#b54708" }}>! {t}</div>)}
            {f.ok.map((t) => <div key={t} style={{ color: "#067647" }}>✓ {t}</div>)}
            {pi?.bringId && <button className="pln-btn sm" style={{ marginTop: 4 }} onClick={() => bringTrainer(s, pi.bringId as string)}>Přidat trenéra sem</button>}
          </div>
        )}
      </div>
    );
  };
  const TONE = ["#d97706", "#7c3aed", "#2563eb", "#0d9488"];

  const flagsOf = (s: Shift, x: Member) => {
    const e = byId.get(x.employeeId);
    if (!e) return { bad: [] as string[], warn: [] as string[], ok: [] as string[] };
    const bad: string[] = [];
    const warn: string[] = [];
    const ok: string[] = [];
    if (hasOwnTime(x)) ok.push(`vlastní čas ${memberTimes(s, x).start}–${memberTimes(s, x).end}`);
    const rest = restIssue?.(x.employeeId, s) ?? null;
    if (rest) bad.push(`Krátký odpočinek: ${rest} – uprav čas`);
    if (!isPresent(e)) bad.push(e.status);
    if (x.position === "Vedení směny" && !canLead(e)) bad.push(`nemůže vést směnu`);
    if (x.position === "Pekař" && !hasFocus(e, "Pekárna")) bad.push("nemá zaměření pekárna");
    if (x.fresh && !hasFocus(e, "Čerstvost")) bad.push("nemá zaměření čerstvost");
    if (x.position === "Bez pozice") warn.push("přiděl pozici");
    const pi = pairingInfo(e, s, plan, byId, planDay);
    if (pi) (pi.ok ? ok : warn).push(pi.text.replace(/^[^\wÁ-ž]+/, ""));
    return { bad, warn, ok };
  };

  // Přesun přetažením: na jinou pozici ve stejné směně, nebo do jiné směny.
  const [dragOver, setDragOver] = useState<string | null>(null);
  const moveTo = (s: Shift, employeeId: string, pos: Position | null) => {
    const e = byId.get(employeeId);
    if (!e) return;
    const cur = s.members.find((m) => m.employeeId === employeeId);
    const target = pos ?? (cur ? cur.position : defaultPosFor(s, e));
    if (!positionsFor(e, cur?.position, s).some((p) => p.name === target)) return setNotice(`${e.name} nemůže být na pozici ${target}.`);
    if (cur) {
      if (cur.position === target) return;
      update(s, employeeId, { position: target, coversCash: target === "Hlavní pokladní" ? false : cur.coversCash });
      return setNotice(`${e.name} → ${target}.`);
    }
    add(s, employeeId, target);
  };
  const dropProps = (key: string, s: Shift, pos: Position | null) => ({
    onDragOver: (ev: React.DragEvent) => { ev.preventDefault(); if (dragOver !== key) setDragOver(key); },
    onDragLeave: () => setDragOver((k) => (k === key ? null : k)),
    onDrop: (ev: React.DragEvent) => {
      ev.preventDefault();
      setDragOver(null);
      const eid = ev.dataTransfer.getData("text/plain");
      if (eid) moveTo(s, eid, pos);
    },
  });

  const pill = (s: Shift, x: Member) => {
    const e = byId.get(x.employeeId);
    if (!e) return null;
    const f = flagsOf(s, x);
    const on = picked?.sid === s.id && picked.eid === x.employeeId;
    const mid = isMidShift(s);
    const tip = [`${e.name} – ${x.position}`, e.guestOf ? `⇄ ${e.guestOf}` : e.contract, ...f.bad.map((t) => `⚠ ${t}`), ...f.warn.map((t) => `! ${t}`), ...f.ok,
      "", "Klik = podrobnosti · táhni myší = přesun"].join("\n");
    const canCash = !mid && x.position !== "Hlavní pokladní";
    const canFresh = !mid && hasFocus(e, "Čerstvost");
    return (
      <div key={x.employeeId} title={tip} draggable
        onDragStart={(ev) => { ev.dataTransfer.setData("text/plain", x.employeeId); ev.dataTransfer.effectAllowed = "move"; }}
        onDragEnd={() => setDragOver(null)}
        className={`pe-pill ${f.bad.length ? "bad" : f.warn.length ? "warn" : ""} ${isPresent(e) ? "" : "out"} ${on ? "on" : ""} ${contractCls(e)}`}>
        <span className="pe-open" role="button" tabIndex={0} onClick={() => setPicked(on ? null : { sid: s.id, eid: x.employeeId })}>
          <span className="av">{initials(e.name)}</span>
          <span className="nm">{e.name}</span>
          {e.external ? <em className="ext" title="Externista – oblastní manažer">EXT</em> : e.guestOf && <em className="g">⇄</em>}
          {isBrigadnik(e) && <em className="br">{e.contract}</em>}
          {isBrigadnik(e) && !e.guestOf && brigCheck && (() => { const c = brigCheck(e, { ...s, members: s.members.filter((m) => m.employeeId !== e.id) }); return c.pct != null && c.pct >= LIMIT_WARN ? <LimitBar pct={c.pct} text={c.note} compact /> : null; })()}
        </span>
        {canFresh && (
          <button className={`pe-act ${x.fresh ? "is-on" : ""}`} title={x.fresh ? "Zrušit specialistu čerstvosti" : "Určit jako specialistu čerstvosti"}
            onClick={() => patch(s.id, { members: s.members.map((y) => ({ ...y, fresh: y.employeeId === x.employeeId ? !x.fresh || undefined : undefined })) })}>❦</button>
        )}
        {canCash && (
          <button className={`pe-act ${x.coversCash ? "is-on" : ""}`} title={x.coversCash ? "Neodbíhá na pokladny" : "Odbíhá na pokladny 2–4"}
            onClick={() => update(s, x.employeeId, { coversCash: !x.coversCash })}>₭</button>
        )}
        <button className="pe-act rm" title="Odebrat ze směny" onClick={() => { remove(s, x.employeeId); if (on) setPicked(null); }}>×</button>
        {(f.bad.length > 0 || f.warn.length > 0) && <i className="dot" />}
      </div>
    );
  };

  // Panel úprav pro vybraného člověka (zobrazí se pod řádkem s jeho pozicí).
  const editor = (s: Shift) => {
    if (!picked || picked.sid !== s.id) return null;
    const x = s.members.find((m) => m.employeeId === picked.eid);
    const e = x && byId.get(x.employeeId);
    if (!x || !e) return null;
    const mid = isMidShift(s);
    const f = flagsOf(s, x);
    const pi = pairingInfo(e, s, plan, byId, planDay);
    return (
      <div className="pe-edit">
        <div className="pe-edit-h">
          <strong>{e.name}</strong>
          <span className={`pln-tag ${e.guestOf ? "guest" : isBrigadnik(e) ? "br" : "hpp"}`}>{e.guestOf ? `⇄ ${e.guestOf.replace("Prodejna ", "")} · ${e.contract}` : e.contract}</span>
          {e.role && <span className="pln-tag">{e.role}</span>}
          {(e.focus ?? []).map((fc) => <span key={fc} className="pln-tag ok">{fc === "Pekárna" ? "◐ pekárna" : "❦ čerstvost"}</span>)}
          {isBrigadnik(e) && !e.guestOf && brigCheck && <span className="pln-tag">{brigCheck(e, { ...s, members: s.members.filter((m) => m.employeeId !== e.id) }).note}</span>}
          <span style={{ flex: 1 }} />
          <button className="pln-x" title="Zavřít" onClick={() => setPicked(null)}>×</button>
        </div>
        <div className="pe-edit-a">
          <label>Pozice
            <select value={x.position} onChange={(ev) => update(s, x.employeeId, { position: ev.target.value as Position })}>
              {positionsFor(e, x.position, s).map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
            </select>
          </label>
          {!mid && hasFocus(e, "Čerstvost") && (
            <button className={`pln-tgl ${x.fresh ? "on" : ""}`} title="Specialista čerstvosti"
              onClick={() => patch(s.id, { members: s.members.map((y) => ({ ...y, fresh: y.employeeId === x.employeeId ? !x.fresh || undefined : undefined })) })}>
              ❦ Čerstvost
            </button>
          )}
          {!mid && x.position !== "Hlavní pokladní" && (
            <button className={`pln-tgl cash ${x.coversCash ? "on" : ""}`} title="Odbíhá na pokladnu č. 2, 3, 4" onClick={() => update(s, x.employeeId, { coversCash: !x.coversCash })}>
              ₭ Pokladny 2–4
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button className="pln-btn" style={{ color: "#b42318" }} onClick={() => { remove(s, x.employeeId); setPicked(null); }}>Odebrat ze směny</button>
        </div>
        {(f.bad.length > 0 || f.warn.length > 0 || f.ok.length > 0) && (
          <div className="pe-edit-n">
            {f.bad.map((t) => <div key={t} style={{ color: "#b42318" }}>⚠ {t}</div>)}
            {f.warn.map((t) => <div key={t} style={{ color: "#b54708" }}>! {t}</div>)}
            {f.ok.map((t) => <div key={t} style={{ color: "#067647" }}>✓ {t}</div>)}
            {pi?.bringId && <button className="pln-btn" style={{ marginTop: 4 }} onClick={() => bringTrainer(s, pi.bringId as string)}>Přidat trenéra sem</button>}
          </div>
        )}
      </div>
    );
  };

  const issuesCount = (s: Shift) => s.members.filter((x) => { const f = flagsOf(s, x); return f.bad.length || f.warn.length; }).length;

  return (
    <>
      {employees.length === 0 && <div className="pln-empty">Zatím nemáš žádné zaměstnance. Nejdřív je přijmi na stránce Zaměstnanci.</div>}

      {overLimit.length > 0 && (
        <div className="pe-alert">
          <strong>⚠ Brigádníci přes limit DPP / DPČ:</strong> {overLimit.map((x) => `${x.e.name} (${x.s.name}) – ${x.issue}`).join(" · ")}. Odeber je z některé směny nebo jim směnu zkrať.
        </div>
      )}

      <div className="pe-wrap">
        <div className="pe-toolbar">
          <span className="pe-legend"><i className="k-dpp" />DPP <i className="k-dpc" />DPČ <i className="k-ext" />Externista</span>
          <span>Volných lidí: <strong>{free.filter((e) => !isManagement(e.id)).length}</strong> · <b>×</b> odebere · <b>přetažením</b> přesuneš na jinou pozici nebo směnu{layout === "rows" ? " · klik na jméno = podrobnosti" : ""}</span>
          <span style={{ flex: 1 }} />
          <div className="pln-seg">
            <button className={layout === "cards" ? "on" : ""} onClick={() => setLayout("cards")}>▦ Karty</button>
            <button className={layout === "rows" ? "on" : ""} onClick={() => setLayout("rows")}>☰ Tabulka</button>
          </div>
          <button className="pln-btn" onClick={() => setClosed(Object.fromEntries(plan.map((s) => [s.id, true])))}>Sbalit vše</button>
          <button className="pln-btn" onClick={() => setClosed({})}>Rozbalit vše</button>
          <button className="pln-btn primary" onClick={confirmPlan}>✓ Potvrdit plán</button>
        </div>

        {plan.map((s, si) => {
          const cov = covOf(s);
          const mid = isMidShift(s);
          const flex = isFlexShift(s);
          const need = needTotal(cov);
          const filled = filledTotal(cov);
          const st = fillState(cov);
          const allowed = s.inventory ? POSITIONS.filter((p) => INV_POS.includes(p.name)) : POSITIONS.filter((p) => !INV_POS.includes(p.name) && (!mid || !MID_EXCLUDED.includes(p.name)));
          const freshName = s.members.find((m) => m.fresh);
          const color = TONE[shiftTone(s, si) % TONE.length];
          const isClosed = !!closed[s.id];
          const issues = issuesCount(s);
          const posRow = (key: string, icon: string, iconColor: string, label: string, hint: string, count: string, low: boolean, people: Member[], slots: React.ReactNode, dropPos: Position | null = null) => layout === "cards" ? (
            <div key={key} className={`pe-sec ${low ? "low" : ""} ${dragOver === `${s.id}:${key}` ? "drop" : ""}`} {...dropProps(`${s.id}:${key}`, s, dropPos)}>
              <div className="pe-sec-h" title={hint}>
                <span className="ic">{icon}</span>
                <b>{label}</b>
                <span className={`pe-ct ${low ? "low" : ""}`}>{count}</span>
              </div>
              {people.map((x) => personCard(s, x))}
              <div className="pe-sec-slots">{slots}</div>
            </div>
          ) : (
            <div key={key} className={`pe-row ${low ? "low" : ""} ${dragOver === `${s.id}:${key}` ? "drop" : ""}`} {...dropProps(`${s.id}:${key}`, s, dropPos)}>
              <div className="pe-pos" title={hint}>
                <span className="ic" data-c={iconColor}>{icon}</span>
                <span className="lb">{label}</span>
              </div>
              <span className={`pe-ct ${low ? "low" : ""}`}>{count}</span>
              <div className="pe-people">
                {people.map((x) => pill(s, x))}
                {slots}
              </div>
              {people.some((x) => picked?.sid === s.id && picked.eid === x.employeeId) && editor(s)}
            </div>
          );
          return (
            <div key={s.id} className={`pe-shift ${st}`}>
              <div className={`pe-sh ${dragOver === `${s.id}:head` ? "drop" : ""}`} onClick={() => setClosed((c) => ({ ...c, [s.id]: !c[s.id] }))} {...dropProps(`${s.id}:head`, s, null)}>
                <span className="pe-chev">{isClosed ? "▸" : "▾"}</span>
                <h3>{s.name}</h3>
                {s.custom && <span style={{ fontSize: 11, color: "#667085", border: "1px solid #e4e7ec", borderRadius: 4, padding: "0 5px" }}>vlastní</span>}
                <span className="pe-time" onClick={(ev) => ev.stopPropagation()}>
                  <input type="time" value={s.start} onChange={(e) => setTime(s, { start: e.target.value })} />–
                  <input type="time" value={s.end} onChange={(e) => setTime(s, { end: e.target.value })} />
                </span>
                <span className={`pe-stat ${st}`} title={cov.missing.length ? `Chybí ${missingText(cov)}` : "Plně obsazeno"}>{filled}/{need} {cov.missing.length ? `· chybí ${missingCount(cov)}` : "obsazeno"}</span>
                {issues > 0 && <span className="pe-stat warn">{issues} upozornění</span>}
                <span className="pe-meta">
                  {s.members.length} lidí · ≈ {money(shiftCost(s))}
                  {!mid && (needsOf(s).fresh > 0 || freshName) && <> · ❦ {freshName ? byId.get(freshName.employeeId)?.name.split(" ")[0] ?? "?" : <b style={{ color: "#b54708" }}>čerstvost nevybrána</b>}</>}
                  {!mid && cov.cash > 0 && <> · ₭ {cov.cash}</>}
                  {shiftHours(s) > SHIFT_NORM && <> · ⚠ {shiftHours(s)} h</>}
                </span>
                {s.custom && (
                  <span onClick={(ev) => ev.stopPropagation()} style={{ display: "inline-flex", gap: 4 }}>
                    {onEditShift && <button className="pln-btn sm" title="Upravit směnu" onClick={() => onEditShift(s)}>✎</button>}
                    {onDeleteShift && <button className="pln-btn sm" title="Smazat směnu" onClick={() => onDeleteShift(s)}>🗑</button>}
                  </span>
                )}
              </div>
              <div className="pe-prog"><i style={{ width: `${need ? Math.min(100, (filled / need) * 100) : 0}%` }} /></div>
              {s.inventory && (
                <InvChecklist inv={s.inventory}
                  people={s.members.map((m) => { const e = byId.get(m.employeeId); return { id: m.employeeId, name: e?.name ?? "?", present: isPresent(e), speed: invSpeed(e), lead: m.position === "Inventura vedení" }; })}
                  onAssign={(tid, who) => setPlan((list) => list.map((x) => (x.id === s.id && x.inventory ? {
                    ...x, inventory: { ...x.inventory, tasks: x.inventory.tasks.map((t) => (t.id === tid ? { ...t, who: who ?? undefined, progress: who === t.who ? t.progress : 0 } : t)) },
                  } : x)))}
                  onToggle={(tid) => setPlan((list) => list.map((x) => (x.id === s.id && x.inventory ? {
                  ...x, inventory: { ...x.inventory, tasks: x.inventory.tasks.map((t) => (t.id === tid ? { ...t, done: !t.done, by: "me" as const, progress: !t.done ? 100 : 0 } : t)) },
                } : x)))} />
              )}

              {!isClosed && (
                <div className={`pe-body ${layout}`}>
                  <div className="pe-cols"><span>Pozice</span><span>Obsazeno</span><span>Zaměstnanci</span></div>
                  {flex
                    ? posRow("flex", String(cov.totalNeed), color, mid ? "Na mezisměně" : "Na směně", "pozici každému vybereš",
                        `${cov.present}/${cov.totalNeed}`, cov.present < cov.totalNeed,
                        [...s.members].sort((a, b) => positionOrder(a.position) - positionOrder(b.position)),
                        <>
                          {Array.from({ length: Math.max(0, Math.max(mid ? 1 : 0, cov.totalNeed) - s.members.length) }, (_, i) => (
                            <SlotPicker key={i} s={s} pos={null} label={mid ? "Obsadit mezisměnu…" : "Obsadit…"} />
                          ))}
                          {!mid && s.members.length >= cov.totalNeed && <SlotPicker s={s} pos={null} label="Přidat dalšího…" mini />}
                        </>)
                    : allowed.map((p) => {
                        const people = s.members.filter((m) => m.position === p.name);
                        const row = cov.rows.find((r) => r.name === p.name);
                        const n = row?.need ?? 0;
                        const count = row?.count ?? 0;
                        if (p.name === "Bez pozice" && people.length === 0) return null;
                        if (n === 0 && people.length === 0 && p.name !== "Brigádník") return null;
                        const empty = Math.max(0, n - people.length);
                        return posRow(p.name, p.icon, PLN_SWATCH[p.name] ?? "#667085", p.name, p.hint, n === 0 ? String(count) : `${count}/${n}`, count < n, people,
                          <>
                            {Array.from({ length: empty }, (_, i) => <SlotPicker key={i} s={s} pos={p.name} label={`Obsadit: ${p.short}…`} />)}
                            {n === 0 && p.name === "Brigádník" && <SlotPicker s={s} pos="Brigádník" label="Přidat brigádníka…" />}
                            {n > 0 && empty === 0 && <SlotPicker s={s} pos={p.name} label={`Přidat navíc: ${p.short}…`} mini />}
                          </>, p.name);
                      })}
                  {!flex && s.custom && cov.present < cov.totalNeed &&
                    posRow("more", "+", color, "Další lidé", `celkem má být na směně ${cov.totalNeed} lidí`, `${cov.present}/${cov.totalNeed}`, true, [],
                      <SlotPicker s={s} pos={null} label="Přidat člověka…" />)}
                  {cov.unassigned > 0 && <div className="pe-note warn">? Bez pozice: {cov.unassigned} – přiděl jim pozici {layout === "cards" ? "(výběr pozice na kartě)" : "(klikni na člověka)"}</div>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ---------- Zaměstnanci ---------- */

/* ---------- Vedení prodejny: vedoucí směn a jejich zástupci ---------- */

type Role = "Manažer prodejny" | "Zástupce manažera" | "Vedoucí směny" | "Zástupce vedoucího" | "Oblastní manažer";
type Leader = {
  id: string;
  name: string;
  role: Role;
  areas: Category[]; // za co odpovídá (prázdné = technika)
  areaLabel: string;
  personality: string;
  shiftName: string; // na kterou směnu patří (podle názvu)
  salary: number;
  performance: number;
  strict: boolean; // přísní lidé hned píšou, když najdou problém
  fix: (p: Product) => string; // co řekne, když vyřazuje prošlé
  warn: (items: Product[]) => string; // e-mail, když najde problém ve svém resortu
};

const LEADERS: Leader[] = [
  {
    id: "lead-peslova", name: "Lucie Pešlová", role: "Vedoucí směny", areas: ["Ovoce a zelenina"], areaLabel: "Ovoce a zelenina – nejvyšší úroveň kontroly čerstvosti",
    personality: "Hodná, ale když se naštve, je jako Martin", shiftName: "Ranní", salary: 38000, performance: 91, strict: false,
    fix: (p) => `Lucie Pešlová: „${p.name} už nevypadá dobře, dávám to pryč. Čerstvost je u nás na prvním místě.“`,
    warn: (items) => `Tak teď mě to fakt naštvalo. V ovoci a zelenině mám najednou ${items.length} problémů (${items.map((p) => p.name).join(", ")}). Tohle se nesmí opakovat – kdo měl dneska na starost kontrolu čerstvosti? Chci to mít vyřešené ještě dnes.`,
  },
  {
    id: "lead-pechanek", name: "Martin Pechánek", role: "Vedoucí směny", areas: [], areaLabel: "Technické věci na prodejně (chlazení, pokladny, závady)",
    personality: "V pohodě chlap, ale má přirozenou autoritu", shiftName: "Odpolední", salary: 39000, performance: 90, strict: false,
    fix: (p) => `Martin Pechánek: „${p.name} jsem vyřadil.“`,
    warn: () => "",
  },
  {
    id: "lead-odvarova", name: "Markéta Odvárová", role: "Vedoucí směny", areas: ["Pečivo"], areaLabel: "Pekárna",
    personality: "Přísná", shiftName: "Mezisměna", salary: 38000, performance: 92, strict: true,
    fix: (p) => `Markéta Odvárová: „${p.name} je staré. V mé pekárně nic takového ležet nebude. Vyřazeno.“`,
    warn: (items) => `V pekárně jsem našla tohle: ${items.map((p) => p.name).join(", ")}. Takhle to v mé pekárně vypadat nebude. Pečivo musí být čerstvé a regály plné po celý den. Očekávám, že se to už nebude opakovat.`,
  },
  {
    id: "dep-drevikovska", name: "Natálie Dřevikovská", role: "Zástupce vedoucího", areas: ["MOPRO"], areaLabel: "MOPRO – mléčné a chlazené výrobky",
    personality: "Klidná slečna", shiftName: "Ranní", salary: 33000, performance: 88, strict: false,
    fix: (p) => `Natálie Dřevikovská: „${p.name} prošlo, v klidu jsem to vyřadila.“`,
    warn: (items) => `Ahoj, jen pro info – v MOPRu jsem narazila na ${items.map((p) => p.name).join(", ")}. Postupně to řeším, ale kdybys mi mohl/a poslat někoho na doplnění chlaďáků, bylo by to super.`,
  },
  {
    id: "dep-monicova", name: "Nikola Moničová", role: "Zástupce vedoucího", areas: ["MASO"], areaLabel: "Maso a uzeniny",
    personality: "Velmi přísná – u masa jde o zdraví (salmonela)", shiftName: "Odpolední", salary: 34000, performance: 90, strict: true,
    fix: (p) => `Nikola Moničová: „${p.name} po datu?! To je riziko salmonely! Okamžitě vyřazuji.“`,
    warn: (items) => `Našla jsem v mase prošlé zboží: ${items.map((p) => p.name).join(", ")}. U masa tohle prostě nejde – hrozí salmonela a pokuta z hygieny. Vyřadila jsem to, ale chci vědět, jak se to mohlo stát a kdo to měl kontrolovat.`,
  },
  {
    id: "dep-rejvant", name: "Petr Rejvant", role: "Zástupce vedoucího", areas: ["Sladké a slané", "Drogerie", "Trvanlivé a koření", "Nápoje", "TIKO"], areaLabel: "Všechno ostatní – sladké, slané, drogerie, trvanlivé, nápoje, mražené",
    personality: "Pohodář, který má přehled o všem ostatním", shiftName: "Mezisměna", salary: 33000, performance: 87, strict: false,
    fix: (p) => `Petr Rejvant: „${p.name} jsem vyřadil, už to bylo po datu.“`,
    warn: (items) => `Čau, v mém úseku jsou nějaké díry: ${items.map((p) => p.name).join(", ")}. Doplňuju, co jde, ale něco bude chtít objednat.`,
  },
];

const leaderOf = (id: string) => LEADERS.find((l) => l.id === id);
// Vedení celé prodejny: manažer (hráč) a zástupkyně, která dohlíží na chod a plní zadané úkoly.
const MANAGER_ID = "mgr-tibitanzl";
const LENKA_ID = "mgr-petranova";
const isManagement = (id: string) => id.startsWith("mgr-");
const MANAGEMENT: Employee[] = [
  {
    id: MANAGER_ID, name: "Matyáš Tibitanzl", contract: "HPP", salary: 55000, status: "Aktivní", performance: 95,
    position: "Vedení směny", hiredDay: 1, role: "Manažer prodejny", area: "Celá prodejna", personality: "Šéf – rozhoduje o všem",
    history: [{ day: 1, text: "Manažer prodejny" }],
  },
  {
    id: LENKA_ID, name: "Lenka Petráňová", contract: "HPP", salary: 45000, status: "Aktivní", performance: 93,
    position: "Vedení směny", hiredDay: 1, role: "Zástupce manažera", area: "Dohled nad chodem prodejny (7:00–19:00)",
    personality: "Pečlivá a spolehlivá, hlídá, aby nic nezapadlo",
    history: [{ day: 1, text: "Zástupkyně manažera" }],
  },
];

type TodoItem = { key: string; group: string; title: string; detail: string; urgent: boolean };

function LenkaPanel({ lenka, items, queue, setQueue, hour }: {
  lenka?: Employee;
  items: TodoItem[];
  queue: string[];
  setQueue: React.Dispatch<React.SetStateAction<string[]>>;
  hour: number;
}) {
  const live = queue.filter((k) => items.some((i) => i.key === k));
  const itemOf = (k: string) => items.find((i) => i.key === k);
  const working = !!lenka && isPresent(lenka) && hour >= 7 && hour <= 19;
  const groups = Array.from(new Set(items.map((i) => i.group)));
  const add = (k: string) => setQueue((q) => (q.includes(k) ? q : [...q, k]));
  const remove = (k: string) => setQueue((q) => q.filter((x) => x !== k));
  const up = (k: string) => setQueue((q) => {
    const i = q.indexOf(k);
    if (i <= 0) return q;
    const next = [...q];
    [next[i - 1], next[i]] = [next[i], next[i - 1]];
    return next;
  });
  const rowText = { flex: 1, minWidth: 220, fontSize: 13, color: "#344054" } as const;

  return (
    <div className="panel" style={{ marginTop: 18 }}>
      <div className="panel-heading">
        <div>
          <h2>Lenka Petráňová – zástupkyně manažera</h2>
          <p>
            {!lenka ? "Není v týmu" : !isPresent(lenka) ? `Dnes chybí (${lenka.status.toLowerCase()})` : working ? "Na place · zvládne 1 úkol za hodinu" : "Mimo pracovní dobu (pracuje 7:00–19:00)"}
            {" · "}Vyber, co má řešit přednostně. Ostatní zůstává na tobě.
          </p>
        </div>
        <span className="task-count">{live.length}</span>
      </div>

      {live.length > 0 ? (
        <div className="crew-block">
          <h3>Lenčin plán práce</h3>
          {live.map((k, i) => {
            const it = itemOf(k);
            if (!it) return null;
            return (
              <div className="add-row" key={k}>
                <span style={rowText}>
                  <strong>{i === 0 && working ? "▶ Teď dělá: " : `${i + 1}. `}{it.title}</strong><br />
                  <small style={{ color: "#667085" }}>{it.group} · {it.detail}</small>
                </span>
                {i > 0 && <button className="skip-button" onClick={() => up(k)}>↑ Dřív</button>}
                <button className="dismiss-button" onClick={() => remove(k)}>Vrátit mně</button>
              </div>
            );
          })}
        </div>
      ) : (
        <p style={{ fontSize: 13, color: "#667085" }}>Lenka zatím nemá nic zadáno.</p>
      )}

      <div className="crew-block">
        <div className="add-row">
          <span style={rowText}><strong>Co je potřeba vyřídit ({items.length})</strong></span>
          {items.some((i) => i.urgent && !live.includes(i.key)) && (
            <button className="start-button" onClick={() => setQueue((q) => [...q, ...items.filter((i) => i.urgent && !q.includes(i.key)).map((i) => i.key)])}>
              Dát Lence vše urgentní
            </button>
          )}
        </div>
        {items.length === 0 && <p style={{ fontSize: 13, color: "#16743a", fontWeight: 600 }}>✓ Teď není nic k vyřízení.</p>}
        {groups.map((g) => (
          <div key={g}>
            <span style={{ color: "#667085", fontSize: 11, fontWeight: 700, display: "block", margin: "10px 0 4px" }}>{g.toUpperCase()}</span>
            {items.filter((i) => i.group === g).map((it) => {
              const pos = live.indexOf(it.key);
              return (
                <div className="add-row" key={it.key}>
                  <span style={rowText}>
                    {it.urgent && <span style={{ color: "#b42318", fontWeight: 800 }}>! </span>}
                    <strong>{it.title}</strong><br />
                    <small style={{ color: "#667085" }}>{it.detail}</small>
                  </span>
                  {pos >= 0
                    ? <span className="muted-text">U Lenky – {pos + 1}. v pořadí</span>
                    : <button className="speed-button" onClick={() => add(it.key)}>Dát Lence</button>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

const leaderEmployee = (l: Leader): Employee => ({
  id: l.id, name: l.name, contract: "HPP", salary: l.salary, status: "Aktivní", performance: l.performance,
  position: "Vedení směny", hiredDay: 1, role: l.role, area: l.areaLabel, personality: l.personality,
  history: [{ day: 1, text: `${l.role} – ${l.areaLabel}` }],
});

/* ---------- Uchazeči o práci (životopisy) ---------- */

type Skills = { pokladna: number; cerstvost: number; sklad: number; pekarna: number; spolehlivost: number };
const SKILL_LABELS: Record<keyof Skills, string> = {
  pokladna: "Pokladna", cerstvost: "Čerstvé zboží", sklad: "Sklad a doplňování", pekarna: "Pekárna", spolehlivost: "Spolehlivost",
};
type Candidate = {
  id: string; name: string; age: number; experience: string; about: string;
  skills: Skills; contract: Contract; expected: number; position: Position; arrived: number;
  workDays?: number[]; // brigádník: kdy může chodit
  wantsRole?: LeadRole; // hlásí se na vedoucí funkci
  cv?: CV; // krátký životopis
};
type LeadRole = "Vedoucí směny" | "Zástupce vedoucího";
type CV = {
  education: string; jobs: { where: string; role: string; years: string }[]; strengths: string[]; weakness: string;
  motivation: string; start: string; languages: string; hobbies: string; reference: string; leadExp?: string;
};
const isCandidates = (x: unknown) => Array.isArray(x) && x.every((c) => c && typeof c.id === "string" && c.skills);

const ARCHETYPES: { exp: string; pos: Position; base: Skills; young?: boolean }[] = [
  { exp: "Pokladní v supermarketu, 3 roky", pos: "Hlavní pokladní", base: { pokladna: 5, cerstvost: 2, sklad: 2, pekarna: 1, spolehlivost: 4 } },
  { exp: "Skladník v logistickém centru, 5 let", pos: "Krabicování / doplňování", base: { pokladna: 1, cerstvost: 2, sklad: 5, pekarna: 1, spolehlivost: 4 } },
  { exp: "Pekař v rodinné pekárně", pos: "Pekař", base: { pokladna: 2, cerstvost: 3, sklad: 2, pekarna: 5, spolehlivost: 3 } },
  { exp: "Prodej ovoce a zeleniny na trhu", pos: "Krabicování / doplňování", base: { pokladna: 3, cerstvost: 5, sklad: 3, pekarna: 1, spolehlivost: 3 } },
  { exp: "Student, brigády v obchodě", pos: "Krabicování / doplňování", base: { pokladna: 3, cerstvost: 2, sklad: 3, pekarna: 1, spolehlivost: 2 }, young: true },
  { exp: "Bez praxe, chce se učit", pos: "Krabicování / doplňování", base: { pokladna: 1, cerstvost: 1, sklad: 2, pekarna: 1, spolehlivost: 3 }, young: true },
  { exp: "Administrativa v kanceláři, 4 roky", pos: "Attendant", base: { pokladna: 2, cerstvost: 2, sklad: 1, pekarna: 1, spolehlivost: 5 } },
  { exp: "Doplňování zboží v drogerii, 2 roky", pos: "Krabicování / doplňování", base: { pokladna: 2, cerstvost: 2, sklad: 4, pekarna: 1, spolehlivost: 4 } },
  { exp: "Obsluha v bistru, 2 roky", pos: "Hlavní pokladní", base: { pokladna: 4, cerstvost: 3, sklad: 2, pekarna: 2, spolehlivost: 3 } },
];
// Uchazeči na vedoucí funkce (jen HPP).
const LEAD_ARCHETYPES: { exp: string; role: LeadRole; base: Skills }[] = [
  { exp: "Vedoucí směny v supermarketu, 4 roky", role: "Vedoucí směny", base: { pokladna: 4, cerstvost: 4, sklad: 4, pekarna: 2, spolehlivost: 5 } },
  { exp: "Zástupce vedoucího v diskontu, 3 roky", role: "Zástupce vedoucího", base: { pokladna: 4, cerstvost: 3, sklad: 4, pekarna: 2, spolehlivost: 4 } },
  { exp: "Vedoucí drogerie, 6 let", role: "Vedoucí směny", base: { pokladna: 4, cerstvost: 2, sklad: 4, pekarna: 1, spolehlivost: 5 } },
  { exp: "Mistr ve výrobě, 5 let – chce do obchodu", role: "Vedoucí směny", base: { pokladna: 2, cerstvost: 3, sklad: 5, pekarna: 2, spolehlivost: 5 } },
  { exp: "Hlavní pokladní, 7 let – chce se posunout", role: "Zástupce vedoucího", base: { pokladna: 5, cerstvost: 3, sklad: 3, pekarna: 2, spolehlivost: 4 } },
];
const CV_PLACES = ["Potraviny U Nádraží", "Hypermarket Jih", "Diskont Plus", "Drogerie Kvítek", "Pekárna Zlatý klas", "Logistika Vltava", "Bistro Na Rohu", "Sklad e-shopu Rychlík", "Čerpací stanice Rovná", "Zelenina Hájek", "Řeznictví Novák", "Kavárna Mlýnek", "Supermarket Sever", "Velkoobchod Budějovice"];
const CV_SCHOOLS = ["SOU obchodní – prodavač/ka", "SŠ obchodní, maturita", "Gymnázium, maturita", "SOU potravinářské – pekař/ka", "Základní škola", "VOŠ ekonomická", "Bc. ekonomika a management", "SOU – kuchař/číšník", "Studuje SŠ (dálkově)"];
const CV_STRENGTHS = ["rychlost u pokladny", "pečlivost", "komunikace se zákazníky", "fyzická zdatnost", "orientace v číslech", "spolehlivost a dochvilnost", "týmový hráč", "klid ve stresu", "samostatnost", "smysl pro pořádek", "znalost čerstvého zboží", "ochota učit se", "flexibilita na směny", "pozitivní přístup"];
const CV_LEAD_STRENGTHS = ["vedení týmu 8–12 lidí", "plánování směn", "řešení reklamací a stížností", "zaučování nováčků", "práce s objednávkami a odpisy", "motivace lidí", "inventury a kontrola stavu"];
const CV_WEAK = ["občas moc perfekcionista/ka", "neumí moc říkat ne", "nemá rád/a změny na poslední chvíli", "zatím malá praxe", "horší s počítačem", "potřebuje jasné zadání", "bývá netrpělivý/á", "nemůže o víkendech každý týden"];
const CV_MOTIV = [
  "Chci stabilní práci v týmu, kde se můžu dál učit.", "Bydlím kousek od prodejny a hledám práci nablízku.", "Baví mě kontakt s lidmi a práce, kde se pořád něco děje.",
  "Po mateřské se chci vrátit do obchodu, kde jsem se cítila dobře.", "Potřebuju přivýdělek ke studiu a vyhovuje mi práce na směny.", "Láká mě větší prodejna a možnost kariérního růstu.",
  "V minulé práci nebyla možnost se posunout, tady ji vidím.", "Chci práci, kde je vidět výsledek – plné regály a spokojení zákazníci.",
];
const CV_LEAD_MOTIV = [
  "Mám zkušenosti s vedením lidí a chci je využít na větší prodejně.", "Rád/a vedu tým, který táhne za jeden provaz – a umím ho postavit.",
  "Chci se posunout na pozici, kde budu mít odpovědnost za chod směny.", "V minulé firmě jsem zastupoval/a vedoucího a chci teď vést sám/sama.",
];
const CV_HOBBY = ["běh a turistika", "vaření a pečení", "fotbal", "čtení", "zahrádka", "počítačové hry", "jóga", "rybaření", "cyklistika", "hudba – hraje na kytaru", "crossfit", "pejsek a procházky"];
const CV_REF = ["Reference od bývalého vedoucího: „Spolehlivý/á, rád/a bych ho/ji vzal/a zpátky.“", "Reference: dochvilný/á, bez absencí.", "Reference: šikovný/á, občas potřeboval/a víc vedení.", "Reference nedoložil/a.", "Reference: výborná práce se zákazníky."];
const pickN = <T,>(arr: T[], n: number) => [...arr].sort(() => Math.random() - 0.5).slice(0, n);
function makeCV(age: number, young: boolean, lead: boolean, exp: string): CV {
  const years = (min: number, max: number) => { const y = min + Math.floor(Math.random() * (max - min + 1)); return `${y} ${y === 1 ? "rok" : y < 5 ? "roky" : "let"}`; };
  const nJobs = young ? (Math.random() < 0.5 ? 1 : 0) : 1 + Math.floor(Math.random() * 3);
  const jobs = [
    { where: pick(CV_PLACES), role: exp.split(",")[0], years: exp.match(/\d+ (rok|roky|let)/)?.[0] ?? years(1, 4) },
    ...pickN(CV_PLACES, nJobs).map((where) => ({ where, role: pick(["Prodavač/ka", "Pokladní", "Skladník/ice", "Doplňovač/ka zboží", "Obsluha", "Brigáda – doplňování", "Pomocná síla"]), years: young ? "brigáda" : years(1, 5) })),
  ].filter((j) => !/^(Bez praxe|Student)/.test(j.role));
  return {
    education: young && age < 20 ? "Studuje SŠ" : pick(lead ? CV_SCHOOLS.filter((x) => !/Základní|Studuje/.test(x)) : CV_SCHOOLS),
    jobs,
    strengths: lead ? [...pickN(CV_LEAD_STRENGTHS, 2), ...pickN(CV_STRENGTHS, 1)] : pickN(CV_STRENGTHS, 3),
    weakness: pick(CV_WEAK),
    motivation: pick(lead ? CV_LEAD_MOTIV : CV_MOTIV),
    start: pick(["ihned", "od příštího týdne", "za 2 týdny", "po výpovědní lhůtě (2 měsíce)", "od 1. dne příštího měsíce"]),
    languages: pick(["čeština", "čeština, angličtina (základy)", "čeština, němčina (komunikativně)", "čeština, slovenština", "čeština, ukrajinština, angličtina", "čeština, angličtina (dobře)"]),
    hobbies: pickN(CV_HOBBY, 2).join(", "),
    reference: pick(CV_REF),
    leadExp: lead ? pick(["vedl/a tým 6 lidí", "vedl/a tým 10 lidí", "zastupoval/a vedoucího při dovolených", "měl/a na starost ranní směny a objednávky", "vedl/a oddělení čerstvosti"]) : undefined,
  };
}

const ABOUT = [
  "Jsem spolehlivý/á a rád/a pracuji s lidmi.", "Hledám stabilní práci blízko bydliště.", "Můžu nastoupit ihned.",
  "Chci se naučit něco nového a posunout se.", "Preferuji ranní směny.", "Mám řidičák a vlastní auto.",
  "Studuji dálkově, hodí se mi kratší úvazek.", "Mám ráda pořádek a čistotu.", "Nebojím se fyzické práce.",
];

const skillAvg = (s: Skills) => (s.pokladna + s.cerstvost + s.sklad + s.pekarna + s.spolehlivost) / 5;
const skillFor = (s: Skills | undefined, p: Position) => {
  if (!s) return 3;
  if (p === "Hlavní pokladní") return s.pokladna;
  if (p === "Specialista čerstvosti") return s.cerstvost;
  if (p === "Pekař") return s.pekarna;
  if (p === "Skladník" || p === "Krabicování / doplňování") return s.sklad;
  return s.spolehlivost;
};
const dots = (n: number) => "●".repeat(n) + "○".repeat(5 - n);

function makeCandidate(day: number, lead = Math.random() < 0.15): Candidate {
  const female = Math.random() < 0.5;
  if (lead) {
    const la = pick(LEAD_ARCHETYPES);
    const clampL = (n: number) => Math.max(1, Math.min(5, n));
    const skillsL = Object.fromEntries((Object.keys(la.base) as (keyof Skills)[]).map((k) => [k, clampL(la.base[k] + Math.floor(Math.random() * 3) - 1)])) as Skills;
    const [femL, mascL] = pick(surnames);
    const ageL = 26 + Math.floor(Math.random() * 28);
    const base = la.role === "Vedoucí směny" ? 37000 : 32000;
    return {
      id: crypto.randomUUID(), name: `${pick(female ? women : men)} ${female ? femL : mascL}`, age: ageL,
      experience: la.exp, about: `Hlásím se na pozici ${la.role.toLowerCase()}.`, skills: skillsL, contract: "HPP",
      expected: Math.round((base + skillAvg(skillsL) * 700 + Math.random() * 3000) / 500) * 500,
      position: "Vedení směny", arrived: day, wantsRole: la.role, cv: makeCV(ageL, false, true, la.exp),
    };
  }
  const a = pick(ARCHETYPES);
  const clamp = (n: number) => Math.max(1, Math.min(5, n));
  const skills = Object.fromEntries(
    (Object.keys(a.base) as (keyof Skills)[]).map((k) => [k, clamp(a.base[k] + Math.floor(Math.random() * 3) - 1)])
  ) as Skills;
  const contract: Contract = a.young ? (Math.random() < 0.5 ? "DPP" : "DPČ") : Math.random() < 0.75 ? "HPP" : "DPČ";
  const avg = skillAvg(skills);
  const expected = contract === "HPP"
    ? Math.round((25000 + avg * 1300 + Math.random() * 2500) / 500) * 500
    : Math.round((135 + avg * 9 + Math.random() * 20) / 5) * 5;
  const [fem, masc] = pick(surnames);
  const age = a.young ? 18 + Math.floor(Math.random() * 7) : 22 + Math.floor(Math.random() * 37);
  return {
    id: crypto.randomUUID(),
    name: `${pick(female ? women : men)} ${female ? fem : masc}`,
    age,
    experience: a.exp,
    about: pick(ABOUT),
    skills, contract, expected, position: a.pos, arrived: day,
    cv: makeCV(age, !!a.young, false, a.exp),
    workDays: contract === "HPP" ? undefined
      : [0, 1, 2, 3, 4, 5, 6].filter(() => Math.random() < 0.45).concat(Math.floor(Math.random() * 7))
        .filter((d, i, arr) => arr.indexOf(d) === i).sort((p, q) => p - q),
  };
}

type Offer = { contract: Contract; amount: number; position: Position; trainingIds: string[]; workDays?: number[]; role?: LeadRole };

function RecruitPanel({ candidates, trainings, onOffer, onReject, onAdvertise }: {
  candidates: Candidate[];
  trainings: Training[];
  onOffer: (candidateId: string, offer: Offer) => void;
  onReject: (candidateId: string) => void;
  onAdvertise: (lead: boolean) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [contract, setContract] = useState<Contract>("HPP");
  const [amount, setAmount] = useState("");
  const [position, setPosition] = useState<Position>("Krabicování / doplňování");
  const [chosen, setChosen] = useState<string[]>([]);
  const [role, setRole] = useState<LeadRole | "">("");
  const [cvOpen, setCvOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "lead" | "other">("all");

  const open = (c: Candidate) => {
    if (openId === c.id) return setOpenId(null);
    setOpenId(c.id);
    setContract(c.contract);
    setAmount(String(c.expected));
    setPosition(c.position);
    setRole(c.wantsRole ?? "");
    setChosen(trainings.filter((t) => t.mandatory).map((t) => t.id));
  };

  const submit = (event: React.FormEvent<HTMLFormElement>, c: Candidate) => {
    event.preventDefault();
    const n = Math.round(Number(amount));
    if (!Number.isFinite(n) || n <= 0) return;
    const asLead = contract === "HPP" && role ? role : undefined;
    onOffer(c.id, { contract, amount: n, position: asLead ? "Vedení směny" : position, trainingIds: chosen, workDays: contract === "HPP" ? undefined : c.workDays ?? [0, 2, 4], role: asLead });
    setOpenId(null);
  };

  return (
    <div style={{ marginBottom: 14 }}>
      <div className="add-row">
        <span style={{ flex: 1, minWidth: 220, fontSize: 13, color: "#344054" }}>
          <strong>Uchazeči o práci ({candidates.length})</strong><br />
          <small style={{ color: "#667085" }}>Životopisy chodí samy. Vyber podle schopností, nabídni smlouvu, mzdu a školení. Když nabídneš o hodně méně, než čeká, místo odmítne.</small>
        </span>
        <button className="skip-button" onClick={() => onAdvertise(false)}>Podat inzerát (1 500 Kč)</button>
        <button className="skip-button" onClick={() => onAdvertise(true)}>🎖 Inzerát na vedoucího směny (3 000 Kč)</button>
      </div>
      {candidates.some((c) => c.wantsRole) && (
        <div style={{ display: "flex", gap: 6, margin: "0 0 10px" }}>
          {([["all", `Všichni (${candidates.length})`], ["lead", `🎖 Na vedoucího (${candidates.filter((c) => c.wantsRole).length})`], ["other", `Ostatní (${candidates.filter((c) => !c.wantsRole).length})`]] as const).map(([k, l]) => (
            <button key={k} className={filter === k ? "start-button" : "dismiss-button"} style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
      )}
      {candidates.length === 0 && <div className="empty-employees">Zatím nikdo neposlal životopis. Počkej, nebo podej inzerát.</div>}
      {candidates.filter((c) => (filter === "lead" ? !!c.wantsRole : filter === "other" ? !c.wantsRole : true)).map((c) => {
        const isOpen = openId === c.id;
        const ratioPreview = c.expected ? Math.round((Number(amount) / c.expected) * 100) : 100;
        return (
          <div className="crew-block" key={c.id} style={c.wantsRole ? { borderLeft: "4px solid #1d4ed8" } : undefined}>
            <div className="add-row">
              <span style={{ flex: 1, minWidth: 220, fontSize: 13, color: "#344054" }}>
                {c.wantsRole && <span style={{ display: "inline-block", fontSize: 11, fontWeight: 800, color: "#fff", background: "#1d4ed8", borderRadius: 5, padding: "1px 7px", marginRight: 6 }}>🎖 hlásí se na: {c.wantsRole}</span>}
                <strong>{c.name}</strong>, {c.age} let · <Chip label={c.contract === "HPP" ? "V řešení" : "Čeká na odpověď"} text={c.contract === "HPP" ? "Kmenový" : "Brigádník"} /> · {c.experience}<br />
                <small style={{ color: "#667085" }}>„{c.about}“ · chce {c.contract}, {c.contract === "HPP" ? `${money(c.expected)} měsíčně` : `${money(c.expected)} za hodinu`} · hodí se na: {c.position}{c.workDays ? ` · může chodit: ${daysText(c.workDays)}` : ""}</small>
              </span>
              {c.cv && <button className="skip-button" onClick={() => setCvOpen(cvOpen === c.id ? null : c.id)}>{cvOpen === c.id ? "Skrýt životopis" : "📄 Životopis"}</button>}
              <button className="start-button" onClick={() => open(c)}>{isOpen ? "Zavřít" : "Vybrat"}</button>
              <button className="dismiss-button" onClick={() => onReject(c.id)}>Odmítnout</button>
            </div>
            {cvOpen === c.id && c.cv && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10, margin: "8px 0", padding: 12, background: "#f9fafb", border: "1px solid #eaecf0", borderRadius: 10, fontSize: 13, color: "#344054" }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", textTransform: "uppercase", marginBottom: 4 }}>Pracovní zkušenosti</div>
                  {c.cv.jobs.length ? c.cv.jobs.map((j, i) => <div key={i}>• <b>{j.role}</b> – {j.where} <span style={{ color: "#667085" }}>({j.years})</span></div>) : <div style={{ color: "#667085" }}>zatím bez praxe</div>}
                  {c.cv.leadExp && <div style={{ marginTop: 4, color: "#1d4ed8", fontWeight: 600 }}>🎖 Zkušenost s vedením: {c.cv.leadExp}</div>}
                  <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", textTransform: "uppercase", margin: "8px 0 4px" }}>Vzdělání</div>
                  <div>{c.cv.education}</div>
                </div>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", textTransform: "uppercase", marginBottom: 4 }}>Silné stránky</div>
                  <div>{c.cv.strengths.map((x) => `✓ ${x}`).join(" · ")}</div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", textTransform: "uppercase", margin: "8px 0 4px" }}>Na čem pracuje</div>
                  <div>{c.cv.weakness}</div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", textTransform: "uppercase", margin: "8px 0 4px" }}>Jazyky · koníčky</div>
                  <div>{c.cv.languages} · {c.cv.hobbies}</div>
                </div>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", textTransform: "uppercase", marginBottom: 4 }}>Motivace</div>
                  <div style={{ fontStyle: "italic" }}>„{c.cv.motivation}“</div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", textTransform: "uppercase", margin: "8px 0 4px" }}>Nástup · reference</div>
                  <div>Může nastoupit: <b>{c.cv.start}</b></div>
                  <div style={{ color: "#475467" }}>{c.cv.reference}</div>
                </div>
              </div>
            )}
            <div className="coverage">
              {(Object.keys(SKILL_LABELS) as (keyof Skills)[]).map((k) => (
                <div key={k} className={`coverage-item ${c.skills[k] <= 2 ? "low" : ""}`}>
                  <span>{SKILL_LABELS[k]}</span><strong style={{ letterSpacing: 2 }}>{dots(c.skills[k])}</strong>
                </div>
              ))}
            </div>
            {isOpen && (
              <form className="employee-form" onSubmit={(e) => submit(e, c)}>
                <h3>Nabídka místa – {c.name}</h3>
                <label>Smlouva
                  <select value={contract} onChange={(e) => setContract(e.target.value as Contract)}>
                    <option>HPP</option><option>DPP</option><option>DPČ</option>
                  </select>
                </label>
                <label>{contract === "HPP" ? "Měsíční mzda v Kč" : "Hodinová sazba v Kč"}
                  <input type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                </label>
                {contract === "HPP" && (
                  <label>Funkce
                    <select value={role} onChange={(e) => setRole(e.target.value as LeadRole | "")}>
                      <option value="">Bez funkce (běžný zaměstnanec)</option>
                      <option value="Zástupce vedoucího">Zástupce vedoucího</option>
                      <option value="Vedoucí směny">Vedoucí směny</option>
                    </select>
                  </label>
                )}
                {!(contract === "HPP" && role) && <label>Pozice
                  <select value={position} onChange={(e) => setPosition(e.target.value as Position)}>
                    {POSITIONS.filter((p) => p.name !== "Vedení směny" && p.name !== "Bez pozice" && !INV_POS.includes(p.name)).map((p) => <option key={p.name}>{p.name}</option>)}
                  </select>
                </label>}
                <div style={{ gridColumn: "1 / -1", fontSize: 13, color: "#344054" }}>
                  <strong>Školení, která udělá jako první</strong>
                  {trainings.length === 0 && <div style={{ color: "#667085" }}>Zatím nemáš žádné školení – vytvoř ho dole na stránce.</div>}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 6 }}>
                    {trainings.map((t) => (
                      <label key={t.id} className="check">
                        <input type="checkbox" checked={chosen.includes(t.id)}
                          onChange={(e) => setChosen((list) => (e.target.checked ? [...list, t.id] : list.filter((x) => x !== t.id)))} />
                        {t.name}{t.mandatory ? " (povinné)" : ""}
                      </label>
                    ))}
                  </div>
                  <div style={{ marginTop: 8, color: contract === c.contract && ratioPreview >= 100 ? "#16743a" : ratioPreview < 85 ? "#b42318" : "#b54708" }}>
                    {contract !== c.contract && `Chtěl/a ${c.contract} – jiná smlouva ho/ji trochu odradí. `}
                    {c.wantsRole && (contract !== "HPP" || !role) && `Hlásí se na ${c.wantsRole.toLowerCase()} – bez funkce nabídku nejspíš odmítne. `}
                    {c.wantsRole === "Vedoucí směny" && role === "Zástupce vedoucího" && contract === "HPP" && "Chtěl/a vedoucího směny – nižší funkce ho/ji trochu odradí. "}
                    {!c.wantsRole && role && contract === "HPP" && (c.skills.spolehlivost < 4 ? "Pozor: nemá zkušenost s vedením a spolehlivost má nízkou. " : "Nemá zkušenost s vedením – bude se to teprve učit. ")}
                    {ratioPreview < 85 ? `Nabízíš ${ratioPreview} % toho, co čeká – nejspíš odmítne.`
                      : ratioPreview < 100 ? `Nabízíš ${ratioPreview} % – přijme, ale nebude moc motivovaný/á.`
                      : ratioPreview >= 110 ? `Nabízíš ${ratioPreview} % – přijme s nadšením (vyšší výkon).`
                      : "Odpovídá očekávání."}
                  </div>
                </div>
                <button className="start-button" type="submit">Nabídnout místo</button>
              </form>
            )}
          </div>
        );
      })}
    </div>
  );
}

type HireData = { name: string; contract: Contract; amount: number; position: Position; performance?: number; skills?: Skills; trainingQueue?: string[]; workDays?: number[]; role?: LeadRole };

const czPlural = (n: number, one: string, few: string, many: string) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);

function EmployeesPage({ employees, former, setEmployees, plan, plannedIds, setNotice, trainings, setTrainings, results, stats, stamp, day, att, candidates, onOffer, onReject, onAdvertise, onTerminate, onUpdate, onDuty, sessions, onSendTraining, onDiscipline, dateOf, onPersuade, onAcceptResign }: {
  onDiscipline: (employeeId: string, kind: DiscKind, reason: string, amount?: number) => void;
  dateOf: (d: number) => string;
  onPersuade: (employeeId: string, how: "bonus" | "raise") => void;
  onAcceptResign: (employeeId: string, now: boolean) => void;
  onDuty: Set<string>;
  plannedIds: Map<string, { d: number; name: string }>;
  sessions: TrainingSession[];
  onSendTraining: (employeeId: string, trainingId: string) => void;
  employees: Employee[];
  former: Employee[];
  setEmployees: React.Dispatch<React.SetStateAction<Employee[]>>;
  plan: Shift[];
  setNotice: (text: string) => void;
  trainings: Training[];
  setTrainings: React.Dispatch<React.SetStateAction<Training[]>>;
  results: Results;
  stats: StatsMap;
  stamp: string;
  day: number;
  att: AttMap;
  candidates: Candidate[];
  onOffer: (candidateId: string, offer: Offer) => void;
  onReject: (candidateId: string) => void;
  onAdvertise: (lead: boolean) => void;
  onTerminate: (id: string) => void;
  onUpdate: (id: string, change: Partial<Employee>, note: string) => void;
}) {
  const [profileId, setProfileId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("Vše");
  const [typeTab, setTypeTab] = useState<"Vše" | "Kmenoví" | "Brigádníci">("Vše");
  const [showForm, setShowForm] = useState(false);
  const [tab, setTab] = useState<"list" | "train" | "hr">("list");

  type QuickFilter = "Vše" | "Na směně" | "Brigádníci" | "S postihem" | "Ve výpovědi" | "V zaučení" | "U limitu" | "Bez směny";
  const [quick, setQuick] = useState<QuickFilter>("Vše");

  // 0 odpracovaných hodin a žádná naplánovaná směna (dnes ani v příštích 7 dnech).
  const idleOf = (e: Employee) => (stats[e.id] ?? EMPTY_STATS).hours === 0 && !plannedIds.has(e.id) && !isManagement(e.id);
  const nearLimit = (e: Employee) => isBrigadnik(e) && !e.guestOf && brigLimit(e, att, day).pct >= LIMIT_WARN;
  const quickTests: Record<QuickFilter, (e: Employee) => boolean> = {
    "Vše": () => true,
    "Na směně": (e) => onDuty.has(e.id),
    "Brigádníci": (e) => isBrigadnik(e),
    "S postihem": (e) => activePenalties(e, day).length > 0,
    "Ve výpovědi": (e) => e.resign?.state === "Podaná",
    "V zaučení": (e) => inOnboarding(e),
    "U limitu": nearLimit,
    "Bez směny": (e) => idleOf(e) && e.status !== "Dovolená" && e.status !== "Nemoc",
  };
  const quickCount = (f: QuickFilter) => employees.filter(quickTests[f]).length;
  const visible = (() => {
    const q = query.trim().toLowerCase();
    return employees.filter((e) =>
      (statusFilter === "Vše" || e.status === statusFilter) &&
      (typeTab === "Vše" || (typeTab === "Brigádníci") === isBrigadnik(e)) &&
      quickTests[quick](e) &&
      e.name.toLowerCase().includes(q));
  })();
  const core = employees.filter((e) => !isBrigadnik(e));
  const brig = employees.filter(isBrigadnik);
  const brigWarn = brig.filter((e) => !e.guestOf && brigLimit(e, att, day).pct >= LIMIT_WARN).length;

  const payroll = employees.filter((e) => e.contract === "HPP").reduce((sum, e) => sum + e.salary, 0);
  const hourly = employees.filter((e) => e.contract !== "HPP").length;
  const shiftOf = (id: string) => plan.find((s) => s.members.some((x) => x.employeeId === id))?.name ?? "—";
  const setStatus = (id: string, status: Status) =>
    setEmployees((list) => list.map((e) => (e.id === id ? { ...e, status } : e)));

  const dismiss = (employee: Employee) => {
    if (!window.confirm(`Opravdu chceš ukončit pracovní poměr se zaměstnancem ${employee.name}? Zůstane v historii mezd a docházky.`)) return;
    onTerminate(employee.id);
    setProfileId(null);
  };

  const profile = employees.find((e) => e.id === profileId);
  if (profile) {
    return (
      <EmployeeProfile
        employee={profile}
        plan={plan}
        trainings={trainings}
        results={results}
        stats={stats[profile.id] ?? EMPTY_STATS}
        onBack={() => setProfileId(null)}
        onDismiss={() => dismiss(profile)}
        onStatus={(s) => setStatus(profile.id, s)}
        onUpdate={(change, note) => onUpdate(profile.id, change, note)}
        day={day}
        att={att}
        onShift={onDuty.has(profile.id)}
        session={sessions.find((x) => x.employeeId === profile.id)}
        onSendTraining={(trainingId) => onSendTraining(profile.id, trainingId)}
        onDiscipline={(kind, reason, amount) => onDiscipline(profile.id, kind, reason, amount)}
        dateOf={dateOf}
      />
    );
  }

  const leadersG = visible.filter((e) => !!e.role || isManagement(e.id));
  const hppG = visible.filter((e) => !isBrigadnik(e) && !e.role && !isManagement(e.id));
  const brigG = visible.filter(isBrigadnik);
  const ROSTER_COLS = "minmax(230px, 2.3fr) minmax(140px, 1.3fr) minmax(130px, 1.1fr) minmax(120px, 1fr) minmax(130px, 1.1fr)";
  const perfTone = (p: number) => (p >= 85 ? { bg: "#e8f7ed", fg: "#16743a" } : p >= 60 ? { bg: "#fff3dc", fg: "#975a08" } : { bg: "#feeceb", fg: "#b42318" });
  const tag = (text: string, bg: string, fg: string, title?: string) => (
    <em key={text} title={title} style={{ fontStyle: "normal", fontSize: 11, fontWeight: 700, borderRadius: 20, padding: "1px 8px", marginLeft: 6, background: bg, color: fg, whiteSpace: "nowrap" }}>{text}</em>
  );

  const row = (e: Employee, index: number) => {
    const myTrainings = trainings.filter((tr) => canTake(e, tr));
    const t = trainingSummary(e.id, myTrainings, results);
    const idle = idleOf(e);
    const tone2 = e.status === "Dovolená" ? { bg: "#fff4e5", bar: "#f79009", fg: "#b54708" } : e.status === "Nemoc" ? { bg: "#fef3f2", bar: "#f04438", fg: "#b42318" } : null;
    const levels = TRAIN_SECTIONS.filter((x) => x.name !== "Obecné").map((x) => ({ x, l: trainLevel(e.id, x.name, trainings, results) })).filter((y) => y.l >= 0.6);
    const pens = activePenalties(e, day);
    const pt = perfTone(e.performance);
    const working = onDuty.has(e.id);
    return (
      <div className="employee-row" key={e.id} role="button" tabIndex={0}
        onClick={() => setProfileId(e.id)}
        onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); setProfileId(e.id); } }}
        style={{ gridTemplateColumns: ROSTER_COLS, cursor: "pointer", ...(tone2 ? { background: tone2.bg, boxShadow: `inset 4px 0 0 ${tone2.bar}` } : {}) }}
        title={idle && !tone2 ? "0 h a žádná naplánovaná směna – zařaď ho do plánu. Kliknutím otevřeš profil." : "Kliknutím otevřeš profil"}>
        <div className="employee-name">
          <div className={`employee-avatar avatar-${index % 5}`} style={tone2 ? { background: "#fff", color: tone2.fg } : undefined}>{initials(e.name)}</div>
          <div>
            <strong style={tone2 ? { color: tone2.fg } : undefined}>
              {e.name}
              {e.resign?.state === "Podaná" && tag("výpověď", "#feeceb", "#b42318", `Podal(a) výpověď – poslední den ${dateOf(e.resign.lastDay)}`)}
              {pens.length > 0 && tag(pens.length === 1 ? pens[0].kind.toLowerCase() : `${pens.length}× postih`, "#feeceb", "#b42318", `Postihy za posledních 30 dní: ${pens.map((r) => r.kind.toLowerCase()).join(", ")}`)}
              {inOnboarding(e) && tag(`zaučení ${Math.min(ONBOARDING_DAYS, day - (e.onboarding?.startDay ?? day) + 1)}/${ONBOARDING_DAYS}`, "#e8efff", "#2456b8")}
            </strong>
            <span>
              {e.role ? e.role : e.position ?? (isBrigadnik(e) ? "Brigádník" : "Zaměstnanec")}
              {!e.role && isTrainer(e) ? " · trenér" : ""}
              {` · ${(stats[e.id] ?? EMPTY_STATS).hours} h`}
              {isBrigadnik(e) ? ` · chodí ${daysText(workDaysOf(e))}` : ""}
            </span>
            {levels.length > 0 && (
              <span style={{ display: "flex", gap: 6, marginTop: 2, fontSize: 12, color: "#475467" }}>
                {levels.map(({ x, l }) => <em key={x.name} style={{ fontStyle: "normal" }} title={`${x.name} ${"★".repeat(Math.max(1, Math.round(l)))} – ${x.effect}`}>{x.icon}{Math.max(1, Math.round(l)) > 1 ? "★" : ""}</em>)}
              </span>
            )}
            {idle && !tone2 && <span style={{ color: "#b42318", fontWeight: 700 }}>⚠ 0 h · nemá naplánovanou směnu</span>}
            {isBrigadnik(e) && !e.guestOf && (() => { const l = brigLimit(e, att, day); return <span style={{ display: "block", marginTop: 2 }}><LimitBar pct={l.pct} text={`${l.kind}: ${l.text}`} /></span>; })()}
          </div>
        </div>
        <div className="employee-role">
          {(() => {
            if (idle) return "Bez směny";
            const next = plannedIds.get(e.id);
            if (next && next.d > day) return <span style={{ color: "#667085" }}>Další: {next.d === day + 1 ? "zítra" : DAY_SHORT[weekdayIndex(next.d)]} · {next.name}</span>;
            return shiftOf(e.id);
          })()}
        </div>
        <div className="employee-pay"><strong>{e.contract}</strong><span>{wageLabel(e)}</span></div>
        <div>
          <span className={`employee-status ${working ? "working" : tone(e.status)}`}><i />{working ? "Na směně" : e.status}</span>
        </div>
        <div>
          <span style={{ display: "inline-block", minWidth: 52, textAlign: "center", borderRadius: 20, padding: "2px 10px", fontSize: 12, fontWeight: 700, background: pt.bg, color: pt.fg }}>{e.performance} %</span>
          <small style={{ display: "block", marginTop: 2, color: "#667085", fontSize: 11 }}>{t.total ? `školení ${t.done}/${t.total}${t.avg !== null ? ` · ⌀ ${t.avg} %` : ""}` : "bez školení"}</small>
        </div>
      </div>
    );
  };
  const group = (title: string, sub: string, list: Employee[]) => (
    <div className="panel subpage-panel" key={title}>
      <div className="panel-heading"><div><h2>{title} <span style={{ color: "#98a2b3", fontWeight: 500 }}>({list.length})</span></h2><p>{sub}</p></div></div>
      <div className="employee-table roster">
        <div className="table-header" style={{ gridTemplateColumns: ROSTER_COLS }}><span>ZAMĚSTNANEC</span><span>SMĚNA</span><span>SMLOUVA A MZDA</span><span>STAV</span><span>VÝKON</span></div>
        {list.length === 0 && <div className="empty-employees">Nikdo.</div>}
        {list.map((e, i) => row(e, i))}
      </div>
    </div>
  );

  // Povýšení / degradace (Personální oddělení).
  const ROLE_SALARY: Record<Role, number> = { "Manažer prodejny": 55000, "Zástupce manažera": 44000, "Vedoucí směny": 38000, "Zástupce vedoucího": 33000, "Oblastní manažer": 0 };
  const ROLE_ORDER: (Role | "")[] = ["", "Zástupce vedoucího", "Vedoucí směny", "Zástupce manažera"];
  const setRole = (e: Employee, role: Role | "") => {
    if (isBrigadnik(e)) return setNotice("Brigádník nemůže mít vedoucí roli – nejdřív mu změň smlouvu na HPP.");
    if (isManagement(e.id)) return setNotice(`${e.name} patří do vedení prodejny – její roli tady měnit nejde.`);
    const old = e.role ?? "";
    if (old === role) return;
    const up = ROLE_ORDER.indexOf(role) > ROLE_ORDER.indexOf(old);
    if (!role) {
      if (!window.confirm(`Degradovat ${e.name} z role „${old}“ na běžného zaměstnance? Přestane moct vést směnu.`)) return;
      onUpdate(e.id, { role: undefined }, `Degradace: ${old} → zaměstnanec`);
      return setNotice(`${e.name} už není ${old.toLowerCase()}. Mzdu případně uprav v profilu.`);
    }
    const newSalary = Math.max(e.salary, up ? ROLE_SALARY[role] : e.salary);
    if (!window.confirm(`${up ? "Povýšit" : "Přeřadit"} ${e.name} na „${role}“?${up && newSalary > e.salary ? ` Mzda se zvedne na ${money(newSalary)}.` : ""}`)) return;
    onUpdate(e.id, { role, salary: newSalary }, `${up ? "Povýšení" : "Změna role"}: ${old || "zaměstnanec"} → ${role}${newSalary !== e.salary ? ` · mzda ${money(newSalary)}` : ""}`);
    setNotice(`${e.name} je teď ${role.toLowerCase()}.`);
  };
  const hppAll = employees.filter((e) => !isBrigadnik(e) && !e.guestOf).sort((a, b) => ROLE_ORDER.indexOf(b.role ?? "") - ROLE_ORDER.indexOf(a.role ?? "") || a.name.localeCompare(b.name, "cs"));

  // Řádek stavů: každý člověk je právě v jedné skupině, takže součet dá celkový počet.
  const resignCount = employees.filter((e) => e.resign?.state === "Podaná").length;
  const offDuty = (st: Status) => employees.filter((e) => !onDuty.has(e.id) && e.status === st).length;
  const pickStatus = (st: Status) => () => { setQuick("Vše"); setStatusFilter(statusFilter === st ? "Vše" : st); };
  const statusRow: { label: string; n: number; bg: string; fg: string; on: boolean; pick: () => void }[] = ([
    { label: "na směně teď", n: employees.filter((e) => onDuty.has(e.id)).length, bg: "#e8f7ed", fg: "#16743a", on: quick === "Na směně", pick: () => { setStatusFilter("Vše"); setQuick(quick === "Na směně" ? "Vše" : "Na směně"); } },
    { label: "mimo směnu", n: offDuty("Aktivní"), bg: "#fff", fg: "#344054", on: statusFilter === "Aktivní", pick: pickStatus("Aktivní") },
    { label: "volno", n: offDuty("Volno"), bg: "#f2f4f7", fg: "#475467", on: statusFilter === "Volno", pick: pickStatus("Volno") },
    { label: "dovolená", n: offDuty("Dovolená"), bg: "#fff4e5", fg: "#b54708", on: statusFilter === "Dovolená", pick: pickStatus("Dovolená") },
    { label: "nemoc", n: offDuty("Nemoc"), bg: "#fef3f2", fg: "#b42318", on: statusFilter === "Nemoc", pick: pickStatus("Nemoc") },
    { label: "výpomoc jinde", n: offDuty("Výpomoc"), bg: "#f2f4f7", fg: "#475467", on: statusFilter === "Výpomoc", pick: pickStatus("Výpomoc") },
    { label: "školení", n: offDuty("Školení"), bg: "#e8efff", fg: "#2456b8", on: statusFilter === "Školení", pick: pickStatus("Školení") },
  ]).filter((s) => s.n > 0 || s.label === "na směně teď");
  const showQuick = (f: QuickFilter) => () => { setStatusFilter("Vše"); setQuick(f); };
  const attention: { text: string; urgent: boolean; run: () => void }[] = [];
  if (resignCount) attention.push({ text: `${resignCount} ${czPlural(resignCount, "výpověď", "výpovědi", "výpovědí")} – zkus přemluvit`, urgent: true, run: () => setTab("hr") });
  if (brigWarn) attention.push({ text: `${brigWarn} ${czPlural(brigWarn, "brigádník se blíží", "brigádníci se blíží", "brigádníků se blíží")} limitu hodin`, urgent: false, run: showQuick("U limitu") });
  if (quickCount("Bez směny")) attention.push({ text: `${quickCount("Bez směny")} bez naplánované směny`, urgent: false, run: showQuick("Bez směny") });
  if (quickCount("S postihem")) attention.push({ text: `${quickCount("S postihem")} s postihem za 30 dní`, urgent: false, run: showQuick("S postihem") });
  if (quickCount("V zaučení")) attention.push({ text: `${quickCount("V zaučení")} v zaučení`, urgent: false, run: showQuick("V zaučení") });
  const quickList: QuickFilter[] = (["Vše", "Na směně", "Brigádníci", "S postihem", "Ve výpovědi", "V zaučení", "U limitu", "Bez směny"] as QuickFilter[])
    .filter((f) => !["U limitu", "Bez směny"].includes(f) || quick === f || quickCount(f) > 0);
  return (
    <div style={{ marginTop: 22 }}>
      <div role="tablist" aria-label="Části stránky Zaměstnanci" style={{ display: "flex", flexWrap: "wrap", gap: 4, borderBottom: "1px solid #d5dce5", marginBottom: 16 }}>
        {([
          ["list", "Zaměstnanci", `${employees.length}`, 0],
          ["train", "Školení", `${trainings.length}`, 0],
          ["hr", "Personální oddělení", candidates.length ? `nábor ${candidates.length}` : "", resignCount],
        ] as const).map(([k, t, sub, alert]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} style={{
            display: "inline-flex", alignItems: "center", gap: 8, minHeight: 42, padding: "0 16px", cursor: "pointer", font: "inherit",
            border: 0, borderBottom: `3px solid ${tab === k ? "#2463eb" : "transparent"}`, background: "transparent",
            color: tab === k ? "#1a3a8a" : "#475467", fontWeight: tab === k ? 700 : 600,
          }}>
            {t}
            {sub && <span style={{ color: "#667085", fontWeight: 400, fontSize: 12 }}>· {sub}</span>}
            {alert > 0 && <span style={{ minWidth: 20, padding: "1px 7px", borderRadius: 20, background: "#b42318", color: "#fff", fontSize: 11, fontWeight: 700, textAlign: "center" }} title="Podané výpovědi">{alert}</span>}
          </button>
        ))}
      </div>

      {tab === "list" && (
        <>
          <div className="panel subpage-panel" style={{ padding: "12px 16px" }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <strong style={{ fontSize: 15, marginRight: 4 }}>{employees.length} {czPlural(employees.length, "člověk", "lidé", "lidí")}</strong>
              {statusRow.map((s) => (
                <button key={s.label} onClick={s.pick} title="Zobrazit jen tyto lidi" style={{
                  display: "inline-flex", alignItems: "center", gap: 6, minHeight: 34, padding: "0 12px", borderRadius: 20, cursor: "pointer", font: "inherit", fontSize: 13,
                  border: `1px solid ${s.on ? "#2463eb" : "#e4e7ec"}`, background: s.on ? "#e8efff" : s.bg, color: s.fg,
                }}>
                  <strong>{s.n}</strong> {s.label}
                </button>
              ))}
              <span style={{ marginLeft: "auto", fontSize: 12, color: "#667085" }}>Fixní mzdy HPP <strong style={{ color: "#344054" }}>{money(payroll)}</strong> · + {hourly} na DPP/DPČ podle hodin · cíl prodejny 35–45 lidí</span>
            </div>
          </div>

          {attention.length > 0 && (
            <div className="panel subpage-panel" style={{ padding: "10px 16px", borderColor: "#fedf89", background: "#fffcf5" }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <strong style={{ fontSize: 13, color: "#93370d", marginRight: 4 }}>Vyžaduje pozornost</strong>
                {attention.map((a) => (
                  <button key={a.text} onClick={a.run} style={{ minHeight: 34, padding: "0 12px", borderRadius: 8, cursor: "pointer", font: "inherit", fontSize: 13, fontWeight: 600, border: "1px solid #fedf89", background: "#fff", color: a.urgent ? "#b42318" : "#93370d" }}>
                    {a.text} →
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="toolbar" style={{ marginTop: 14 }}>
            <input placeholder="Hledat podle jména…" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filtr podle stavu">
              <option value="Vše">Všechny stavy</option>
              {STATUSES.map((st) => <option key={st}>{st}</option>)}
            </select>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
            {quickList.map((f) => (
              <button key={f} className={`speed-button ${quick === f ? "selected" : ""}`} style={{ minHeight: 34, padding: "4px 12px", fontSize: 13 }} onClick={() => setQuick(f)}>
                {f === "Na směně" ? "Na směně teď" : f}{f !== "Vše" && <span style={{ marginLeft: 6, color: "#667085", fontWeight: 400 }}>{quickCount(f)}</span>}
              </button>
            ))}
            {(quick !== "Vše" || statusFilter !== "Vše" || query) && (
              <button className="text-button" onClick={() => { setQuick("Vše"); setStatusFilter("Vše"); setQuery(""); }}>Zrušit filtry ({visible.length} z {employees.length})</button>
            )}
          </div>
          {employees.length === 0 && <div className="empty-employees">Zatím nemáš žádné zaměstnance. Přijmi je v záložce Personální oddělení.</div>}
          {employees.length > 0 && visible.length === 0 && <div className="empty-employees">Tomuhle filtru nikdo neodpovídá.</div>}
          {group("Vedení směny", "Vedoucí, zástupci a vedení prodejny", leadersG)}
          {group("Kmenoví zaměstnanci – HPP", "Hlavní pracovní poměr", hppG)}
          {group("Brigádníci – DPP, DPČ", "Dohody – hlídej limity hodin", brigG)}
        </>
      )}

      {tab === "train" && (
        <TrainingsPanel trainings={trainings} setTrainings={setTrainings} employees={employees} results={results} stamp={stamp} setNotice={setNotice} />
      )}

      {tab === "hr" && (
        <>
          {(() => {
            const res = employees.filter((e) => e.resign?.state === "Podaná").sort((a, b) => (a.resign?.lastDay ?? 0) - (b.resign?.lastDay ?? 0));
            return (
              <div className="panel subpage-panel" style={res.length ? { borderColor: "#fda29b" } : undefined}>
                <div className="panel-heading"><div><h2>Výpovědi {res.length > 0 && <span style={{ color: "#b42318" }}>({res.length})</span>}</h2><p>Kdo podal výpověď a do kdy ještě chodí. Můžeš ho zkusit přemluvit (max. 2 pokusy) – bonus nebo přidání na mzdě; víc pomůže, když odchází kvůli penězům, méně, když se stěhuje.</p></div></div>
                {res.length === 0 && <div className="empty-employees">Nikdo teď výpověď nepodal.</div>}
                {res.map((e) => {
                  const r = e.resign as Resignation;
                  const left = r.lastDay - day;
                  const done = (r.tries ?? 0) >= 2;
                  return (
                    <div key={e.id} className="add-row" style={{ alignItems: "center", flexWrap: "wrap" }}>
                      <span style={{ flex: 1, minWidth: 260, fontSize: 13, color: "#344054" }}>
                        <strong>{e.name}</strong> <small style={{ color: "#667085" }}>· {e.contract}{e.position ? ` · ${e.position}` : ""}</small><br />
                        „{r.reason}“
                        <small style={{ display: "block", color: left <= 2 ? "#b42318" : "#667085" }}>Podáno {dateOf(r.day)} · poslední den {dateOf(r.lastDay)} ({left <= 0 ? "dnes" : `za ${left} ${left === 1 ? "den" : left < 5 ? "dny" : "dní"}`}){r.tries ? ` · pokusů přemluvit: ${r.tries}` : ""}</small>
                      </span>
                      {!done && <button className="start-button" onClick={() => onPersuade(e.id, "bonus")}>Nabídnout bonus {money(isBrigadnik(e) ? 1000 : 2000)}</button>}
                      {!done && <button className="start-button" onClick={() => onPersuade(e.id, "raise")}>Přidat 10 % na mzdě</button>}
                      {!done && <button className="skip-button" onClick={() => onAcceptResign(e.id, false)}>Přijmout výpověď</button>}
                      <button className="dismiss-button" onClick={() => { if (window.confirm(`${e.name} odejde hned dnes (dohodou). Pokračovat?`)) onAcceptResign(e.id, true); }}>Odejít hned</button>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          <div className="panel subpage-panel">
            <div className="panel-heading">
              <div><h2>Nábor</h2><p>Uchazeči a inzeráty</p></div>
              <button className="start-button" onClick={() => setShowForm(!showForm)}>{showForm ? "Zavřít uchazeče" : `+ Přijmout zaměstnance (${candidates.length})`}</button>
            </div>
            {showForm && <RecruitPanel candidates={candidates} trainings={trainings} onOffer={onOffer} onReject={onReject} onAdvertise={onAdvertise} />}
          </div>

          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2>Role a povýšení</h2><p>Povyš kmenového zaměstnance na zástupce vedoucího, vedoucího směny nebo zástupce manažera – nebo ho degraduj. Jen lidé s rolí smí vést směnu.</p></div></div>
            <div className="employee-table crew">
              <div className="table-header"><span>ZAMĚSTNANEC</span><span>SOUČASNÁ ROLE</span><span>MZDA</span><span>VÝKON</span><span>ZMĚNIT ROLI</span></div>
              {hppAll.map((e) => (
                <div className="employee-row" key={e.id}>
                  <div className="employee-name"><div><strong>{e.name}</strong><span>{e.contract}{e.area ? ` · ${e.area}` : ""}</span></div></div>
                  <div className="employee-role">{e.role ?? "Zaměstnanec"}</div>
                  <div className="employee-pay"><strong>{money(e.salary)}</strong><span>měsíčně</span></div>
                  <div className="employee-role">{e.performance} %</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {isManagement(e.id) ? <span style={{ fontSize: 12, color: "#667085" }}>vedení prodejny</span> : (
                      <>
                        {ROLE_ORDER.indexOf(e.role ?? "") < ROLE_ORDER.length - 1 && (
                          <button className="start-button" onClick={() => setRole(e, ROLE_ORDER[ROLE_ORDER.indexOf(e.role ?? "") + 1] as Role)}>↑ Povýšit na {ROLE_ORDER[ROLE_ORDER.indexOf(e.role ?? "") + 1]}</button>
                        )}
                        {e.role && (
                          <button className="skip-button" onClick={() => {
                            const i = ROLE_ORDER.indexOf(e.role ?? "");
                            setRole(e, i > 0 ? ROLE_ORDER[i - 1] : "");
                          }}>↓ Degradovat</button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2>Kázeň a odměny</h2><p>Poslední napomenutí, výtky, srážky, pochvaly a bonusy. Udělit je můžeš v profilu zaměstnance nebo přes WhatsApp vedoucímu („dej Jakubovi výtku za prošlé maso“).</p></div></div>
            {(() => {
              const all = employees.flatMap((e) => (e.discipline ?? []).map((r) => ({ e, r }))).sort((a, b) => b.r.day - a.r.day).slice(0, 25);
              return all.length === 0 ? <div className="empty-employees">Zatím nikdo nic nedostal.</div> : all.map(({ e, r }) => (
                <div key={r.id} className="add-row" style={{ alignItems: "center" }}>
                  <span style={{ width: 24, height: 24, borderRadius: 6, display: "inline-grid", placeItems: "center", background: `${DISC_INFO[r.kind].color}18`, color: DISC_INFO[r.kind].color, fontWeight: 800 }}>{DISC_INFO[r.kind].icon}</span>
                  <span style={{ flex: 1, fontSize: 13, color: "#344054" }}>
                    <strong>{e.name}</strong> · <span style={{ color: DISC_INFO[r.kind].color, fontWeight: 600 }}>{r.kind}{r.amount ? ` ${money(r.amount)}` : ""}</span> · {r.reason}
                    <small style={{ display: "block", color: "#667085" }}>{dateOf(r.day)} · {r.by}</small>
                  </span>
                  <button className="skip-button" onClick={() => setProfileId(e.id)}>Profil</button>
                </div>
              ));
            })()}
          </div>

          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2>Ukončit pracovní poměr</h2><p>Propuštění zaměstnance – zůstane v historii mezd a docházky</p></div></div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {employees.filter((e) => !isManagement(e.id) && !e.guestOf).sort((a, b) => a.name.localeCompare(b.name, "cs")).map((e) => (
                <button key={e.id} className="dismiss-button" style={{ fontSize: 12 }} onClick={() => dismiss(e)}>{e.name} ✕</button>
              ))}
            </div>
          </div>

          {former.length > 0 && (
            <div className="panel subpage-panel">
              <div className="panel-heading"><div><h2>Ukončené pracovní poměry</h2><p>Zůstávají v historii mezd, docházky a financí</p></div></div>
              <div className="employee-table crew">
                <div className="table-header"><span>ZAMĚSTNANEC</span><span>SMLOUVA</span><span>NÁSTUP</span><span>UKONČENÍ</span><span>POSLEDNÍ MZDA</span></div>
                {former.map((e) => (
                  <div className="employee-row" key={e.id}>
                    <div className="employee-name"><div><strong>{e.name}</strong><span>{e.position ?? ""}</span></div></div>
                    <div className="employee-role">{e.contract}</div>
                    <div className="employee-role">Den {e.hiredDay ?? 1}</div>
                    <div className="employee-role">Den {e.terminatedDay}</div>
                    <div className="employee-role">{wageLabel(e)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ---------- Školení ---------- */

function TrainingsPanel({ trainings, setTrainings, employees, results, stamp, setNotice }: {
  trainings: Training[];
  setTrainings: React.Dispatch<React.SetStateAction<Training[]>>;
  employees: Employee[];
  results: Results;
  stamp: string;
  setNotice: (text: string) => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [mandatory, setMandatory] = useState("Ano");
  const [minutes, setMinutes] = useState("10");
  const [section, setSection] = useState<TrainSection>("Krabicování");
  const [audience, setAudience] = useState<TrainAudience>("Všichni");
  const [assigned, setAssigned] = useState<string[]>([]);
  const [pickFor, setPickFor] = useState<string | null>(null); // u kterého školení se vybírají lidé

  const create = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) return setNotice("Vyplň název školení.");
    if (audience === "Vybraní" && assigned.length === 0) return setNotice("Vyber aspoň jednoho člověka, pro kterého školení je.");
    setTrainings((list) => [
      ...list,
      { id: crypto.randomUUID(), name: name.trim(), description: description.trim(), mandatory: mandatory === "Ano", created: stamp,
        minutes: Math.max(1, Math.min(120, Math.round(Number(minutes) || 10))), section, audience, assigned: audience === "Vybraní" ? assigned : undefined },
    ]);
    const who = audience === "Vybraní" ? `${assigned.length} vybraných lidí` : TRAIN_AUDIENCES.find((x) => x.name === audience)?.text;
    setNotice(`Školení „${name.trim()}“ (${section}) vytvořeno pro: ${who}.`);
    setName("");
    setDescription("");
    setAssigned([]);
    setShowForm(false);
  };
  const patch = (id: string, change: Partial<Training>) => setTrainings((list) => list.map((x) => (x.id === id ? { ...x, ...change } : x)));
  const remove = (t: Training) => {
    if (!window.confirm(`Opravdu smazat školení „${t.name}“? Výsledky zaměstnanců se skryjí.`)) return;
    setTrainings((list) => list.filter((x) => x.id !== t.id));
  };
  const team = employees.filter((e) => !e.guestOf).sort((a, b) => a.name.localeCompare(b.name, "cs"));
  const picker = (sel: string[], onChange: (ids: string[]) => void) => (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, maxHeight: 180, overflowY: "auto", border: "1px solid #e4e7ec", borderRadius: 8, padding: 8 }}>
      {team.map((e) => (
        <label key={e.id} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, border: "1px solid #e4e7ec", borderRadius: 6, padding: "2px 8px", background: sel.includes(e.id) ? "#eff4ff" : "#fff" }}>
          <input type="checkbox" checked={sel.includes(e.id)} onChange={(ev) => onChange(ev.target.checked ? [...sel, e.id] : sel.filter((x) => x !== e.id))} />
          {e.name} <small style={{ color: "#98a2b3" }}>{e.role ?? e.contract}</small>
        </label>
      ))}
    </div>
  );
  const sel = (style?: Record<string, string | number>) => ({ font: "inherit", fontSize: 13, border: "1px solid #d0d5dd", borderRadius: 8, padding: "5px 8px", background: "#fff", ...style });

  return (
    <div className="panel subpage-panel">
      <div className="panel-heading">
        <div>
          <h2>Školení</h2>
          <p>Školení se zaměřuje na sekci, kterou se lidé naučí (krabicování, pokladna, pekárna…), a je určené jen pro někoho. Kdo ho úspěšně dokončí, pracuje v té sekci rychleji a lépe – čím víc školení a lepší výsledek, tím větší efekt (až 3 úrovně).</p>
        </div>
        <button className="start-button" onClick={() => setShowForm(!showForm)}>{showForm ? "Zrušit" : "+ Nové školení"}</button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8, marginBottom: 14 }}>
        {TRAIN_SECTIONS.filter((x) => x.name !== "Obecné").map((x) => {
          const trained = team.filter((e) => trainLevel(e.id, x.name, trainings, results) >= 0.6).length;
          return (
            <div key={x.name} style={{ border: "1px solid #e4e7ec", borderRadius: 8, padding: "8px 10px", fontSize: 12, color: "#475467" }}>
              <strong style={{ display: "block", fontSize: 13, color: "#101828" }}>{x.icon} {x.name} <span style={{ fontWeight: 500, color: "#667085" }}>· proškoleno {trained}</span></strong>
              {x.effect}
            </div>
          );
        })}
      </div>

      {showForm && (
        <form className="employee-form" onSubmit={create}>
          <h3>Nové školení</h3>
          <label>Název školení
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Např. Rychlé doplňování MOPRA" maxLength={80} required />
          </label>
          <label>Sekce – co se naučí
            <select value={section} onChange={(e) => setSection(e.target.value as TrainSection)}>
              {TRAIN_SECTIONS.map((x) => <option key={x.name} value={x.name}>{x.icon} {x.name} – {x.effect}</option>)}
            </select>
          </label>
          <label>Pro koho
            <select value={audience} onChange={(e) => setAudience(e.target.value as TrainAudience)}>
              {TRAIN_AUDIENCES.map((x) => <option key={x.name} value={x.name}>{x.name} – {x.text}</option>)}
            </select>
          </label>
          <label>Povinné
            <select value={mandatory} onChange={(e) => setMandatory(e.target.value)}><option>Ano</option><option>Ne</option></select>
          </label>
          <label>Délka školení (minuty)
            <input type="number" min="1" max="120" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </label>
          {audience === "Vybraní" && (
            <div style={{ gridColumn: "1 / -1", display: "grid", gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: "#344054" }}>Vyber lidi ({assigned.length})</span>
              {picker(assigned, setAssigned)}
            </div>
          )}
          <label style={{ gridColumn: "1 / -1" }}>Obsah školení
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3}
              placeholder="Co se v něm zaměstnanci naučí…"
              style={{ padding: 10, border: "1px solid #d5dce5", borderRadius: 8, resize: "vertical" }} />
          </label>
          <button className="start-button" type="submit">Vytvořit školení</button>
        </form>
      )}

      <div className="employee-table roster">
        <div className="table-header">
          <span>ŠKOLENÍ</span><span>SEKCE A PRO KOHO</span><span>DOKONČILO</span><span>PRŮMĚR</span><span>PRŮBĚH</span><span>AKCE</span>
        </div>
        {trainings.length === 0 && <div className="empty-employees">Zatím nemáš žádné školení. Vytvoř první přes „Nové školení“.</div>}
        {trainings.map((t, index) => {
          const eligible = employees.filter((e) => canTake(e, t));
          const done = eligible.filter((e) => results[e.id]?.[t.id]?.done);
          const scores = done.map((e) => results[e.id]?.[t.id]?.score ?? 0);
          const failed = eligible.filter((e) => (results[e.id]?.[t.id]?.attempts ?? 0) > 0 && !results[e.id]?.[t.id]?.done).length;
          const pct = eligible.length ? Math.round((done.length / eligible.length) * 100) : 0;
          return (
            <div key={t.id}>
              <div className="employee-row">
                <div className="employee-name">
                  <div className={`employee-avatar avatar-${index % 5}`}>{TRAIN_SECTIONS.find((x) => x.name === (t.section ?? "Obecné"))?.icon ?? "✎"}</div>
                  <div><strong>{t.name}</strong><span>{t.description || "Bez popisu"} · {t.mandatory ? "povinné" : "dobrovolné"} ·{" "}
                    <input type="number" min="1" max="120" value={trainingMinutes(t)} style={{ width: 52, font: "inherit", fontSize: 12, border: "1px solid #e4e7ec", borderRadius: 4 }}
                      onChange={(e) => patch(t.id, { minutes: Math.max(1, Math.min(120, Math.round(Number(e.target.value) || 1))) })} /> min</span></div>
                </div>
                <div style={{ display: "grid", gap: 4 }}>
                  <select value={t.section ?? "Obecné"} onChange={(e) => patch(t.id, { section: e.target.value as TrainSection })} style={sel()}>
                    {TRAIN_SECTIONS.map((x) => <option key={x.name} value={x.name}>{x.icon} {x.name}</option>)}
                  </select>
                  <select value={t.audience ?? "Všichni"} onChange={(e) => { patch(t.id, { audience: e.target.value as TrainAudience }); if (e.target.value === "Vybraní") setPickFor(t.id); }} style={sel()}>
                    {TRAIN_AUDIENCES.map((x) => <option key={x.name} value={x.name}>{x.name}{x.name === "Vybraní" && t.audience === "Vybraní" ? ` (${(t.assigned ?? []).length})` : ""}</option>)}
                  </select>
                </div>
                <div className="employee-pay"><strong>{done.length} / {eligible.length}</strong><span>{failed ? `${failed} neprošlo, zkouší znovu` : `vytvořeno ${t.created}`}</span></div>
                <div className="employee-role">{scores.length ? `⌀ ${Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)} %` : "—"}</div>
                <div className="performance">
                  <div className="performance-track"><span style={{ width: `${pct}%` }} /></div>
                  <small>{pct}%</small>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {t.audience === "Vybraní" && <button className="skip-button" onClick={() => setPickFor(pickFor === t.id ? null : t.id)}>Lidé</button>}
                  <button className="dismiss-button" onClick={() => remove(t)}>Smazat</button>
                </div>
              </div>
              {pickFor === t.id && t.audience === "Vybraní" && (
                <div style={{ padding: "6px 12px 12px" }}>{picker(t.assigned ?? [], (ids) => patch(t.id, { assigned: ids }))}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Osobní profil zaměstnance ---------- */

/* ---------- Výpovědi: zaměstnanec může sám odejít (kvůli problémům, naštvání nebo jen tak) ---------- */
type ResignCause = "postihy" | "volno" | "přetížení" | "peníze" | "jen tak";
type Resignation = { day: number; lastDay: number; reason: string; cause: ResignCause; state: "Podaná" | "Stažená"; tries?: number };
const RESIGN_NOTICE_HPP = 14; // výpovědní lhůta v herních dnech
const RESIGN_NOTICE_BRIG = 5;
const RESIGN_TEXT: Record<ResignCause, string[]> = {
  "postihy": ["Po té výtce už tu nechci dál pracovat.", "Pořád dostávám jen postihy, mám toho dost.", "Srážka z výplaty byla poslední kapka."],
  "volno": ["Zamítli jste mi volno, které jsem nutně potřeboval(a). Odcházím.", "Nemůžu si vzít volno, ani když ho potřebuju – končím."],
  "přetížení": ["Mám moc hodin a jsem vyčerpaný(á).", "Pořád přesčasy a žádné volno, takhle to nejde."],
  "peníze": ["Jinde mi nabídli víc peněz.", "Za tu mzdu to dál dělat nechci."],
  "jen tak": ["Stěhuju se do jiného města.", "Našel(a) jsem si práci blíž domova.", "Jdu studovat a nebudu to stíhat.", "Chci zkusit něco úplně jiného.", "Rodinné důvody – potřebuju víc času doma."],
};
// Jak snadno ho jde přemluvit (podle důvodu odchodu): s bonusem / s přidáním na mzdě.
const RESIGN_PERSUADE: Record<ResignCause, { bonus: number; raise: number }> = {
  "postihy": { bonus: 0.35, raise: 0.5 },
  "volno": { bonus: 0.4, raise: 0.45 },
  "přetížení": { bonus: 0.3, raise: 0.45 },
  "peníze": { bonus: 0.45, raise: 0.8 },
  "jen tak": { bonus: 0.12, raise: 0.2 },
};

/* ---------- Kázeň a odměny: napomenutí → výtka → srážka, pochvala a bonus ---------- */
type DiscKind = "Napomenutí" | "Výtka" | "Srážka" | "Pochvala" | "Bonus";
type DiscRec = { id: string; day: number; kind: DiscKind; reason: string; amount?: number; by: string };
const DISC_KINDS: DiscKind[] = ["Napomenutí", "Výtka", "Srážka", "Pochvala", "Bonus"];
const PENALTIES: DiscKind[] = ["Napomenutí", "Výtka", "Srážka"];
const DISC_WINDOW = 30; // za kolik dní se postih „promlčí“ (pro další stupeň)
const DISC_SRAZKA = 500;
const DISC_BONUS = 1000;
const DISC_INFO: Record<DiscKind, { icon: string; color: string; perf: number; text: string }> = {
  "Napomenutí": { icon: "!", color: "#b54708", perf: -2, text: "ústní upozornění, výkon −2" },
  "Výtka": { icon: "⚠", color: "#c4320a", perf: -4, text: "písemná výtka, výkon −4" },
  "Srážka": { icon: "−", color: "#b42318", perf: -5, text: "srážka z výplaty, výkon −5" },
  "Pochvala": { icon: "★", color: "#067647", perf: 2, text: "pochvala, výkon +2" },
  "Bonus": { icon: "+", color: "#067647", perf: 3, text: "bonus do výplaty, výkon +3" },
};
const activePenalties = (e: Employee, day: number) => (e.discipline ?? []).filter((r) => PENALTIES.includes(r.kind) && day - r.day < DISC_WINDOW);
// Další stupeň postihu podle toho, co člověk dostal za posledních 30 dní.
const nextPenalty = (e: Employee, day: number): DiscKind => {
  const a = activePenalties(e, day);
  if (a.some((r) => r.kind === "Výtka" || r.kind === "Srážka")) return "Srážka";
  if (a.some((r) => r.kind === "Napomenutí")) return "Výtka";
  return "Napomenutí";
};
const applyDisc = (e: Employee, rec: DiscRec): Employee => {
  const money_ = rec.amount && (rec.kind === "Srážka" || rec.kind === "Bonus") ? rec.amount : 0;
  return {
    ...e,
    performance: Math.max(0, Math.min(100, e.performance + DISC_INFO[rec.kind].perf)),
    bonuses: money_ ? [...(e.bonuses ?? []), { day: rec.day, amount: rec.kind === "Srážka" ? -money_ : money_, note: `${rec.kind}: ${rec.reason}` }] : e.bonuses,
    discipline: [...(e.discipline ?? []), rec],
    history: [...(e.history ?? []), { day: rec.day, text: `${rec.kind}${money_ ? ` ${money(money_)}` : ""}: ${rec.reason} (${rec.by})` }],
  };
};

function DisciplinePanel({ employee, day, dateOf, onGive }: {
  employee: Employee;
  day: number;
  dateOf: (d: number) => string;
  onGive: (kind: DiscKind, reason: string, amount?: number) => void;
}) {
  const [kind, setKind] = useState<DiscKind>(nextPenalty(employee, day));
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState(String(DISC_SRAZKA));
  const list = [...(employee.discipline ?? [])].reverse();
  const active = activePenalties(employee, day);
  const needsAmount = kind === "Srážka" || kind === "Bonus";
  const give = () => {
    if (!reason.trim()) return;
    const a = needsAmount ? Math.max(0, Math.round(Number(amount) || 0)) : undefined;
    onGive(kind, reason.trim(), a);
    setReason("");
    setKind(kind === "Pochvala" || kind === "Bonus" ? kind : nextPenalty({ ...employee, discipline: [...(employee.discipline ?? []), { id: "x", day, kind, reason: "", by: "" }] }, day));
  };
  return (
    <div className="panel subpage-panel">
      <div className="panel-heading">
        <div>
          <h2>Kázeň a odměny</h2>
          <p>Postihy jdou postupně: napomenutí → výtka → srážka z výplaty. Za posledních {DISC_WINDOW} dní: {active.length ? active.map((r) => r.kind.toLowerCase()).join(", ") : "nic"} – další stupeň by byl <strong>{nextPenalty(employee, day).toLowerCase()}</strong>.</p>
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
        <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Co udělit
          <select value={kind} onChange={(e) => { const k = e.target.value as DiscKind; setKind(k); setAmount(String(k === "Bonus" ? DISC_BONUS : DISC_SRAZKA)); }}
            style={{ font: "inherit", fontSize: 13, border: "1px solid #d0d5dd", borderRadius: 8, padding: "6px 8px" }}>
            {DISC_KINDS.map((k) => <option key={k} value={k}>{DISC_INFO[k].icon} {k}{k === nextPenalty(employee, day) ? " (další stupeň)" : ""}</option>)}
          </select>
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054", flex: 1, minWidth: 220 }}>Důvod
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={kind === "Pochvala" || kind === "Bonus" ? "např. skvěle zvládnutá směna" : "např. prošlé maso v regálu"}
            onKeyDown={(e) => { if (e.key === "Enter") give(); }}
            style={{ font: "inherit", fontSize: 13, border: "1px solid #d0d5dd", borderRadius: 8, padding: "6px 8px" }} />
        </label>
        {needsAmount && (
          <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Částka (Kč)
            <input type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 100, font: "inherit", fontSize: 13, border: "1px solid #d0d5dd", borderRadius: 8, padding: "6px 8px" }} />
          </label>
        )}
        <button className={PENALTIES.includes(kind) ? "dismiss-button" : "start-button"} disabled={!reason.trim()} onClick={give}>
          {PENALTIES.includes(kind) ? `Udělit ${kind.toLowerCase()}` : kind === "Bonus" ? "Dát bonus" : "Pochválit"}
        </button>
      </div>
      <small style={{ display: "block", color: "#667085", marginTop: 6 }}>{DISC_INFO[kind].icon} {kind}: {DISC_INFO[kind].text}{needsAmount ? " – promítne se do výplaty tento měsíc" : ""}.</small>
      <div style={{ marginTop: 12 }}>
        {list.length === 0 && <div className="empty-employees">Zatím žádné záznamy.</div>}
        {list.map((r) => (
          <div key={r.id} className="add-row" style={{ alignItems: "center", opacity: PENALTIES.includes(r.kind) && day - r.day >= DISC_WINDOW ? 0.55 : 1 }}>
            <span style={{ width: 24, height: 24, borderRadius: 6, display: "inline-grid", placeItems: "center", background: `${DISC_INFO[r.kind].color}18`, color: DISC_INFO[r.kind].color, fontWeight: 800 }}>{DISC_INFO[r.kind].icon}</span>
            <span style={{ flex: 1, fontSize: 13, color: "#344054" }}>
              <strong style={{ color: DISC_INFO[r.kind].color }}>{r.kind}{r.amount ? ` ${money(r.amount)}` : ""}</strong> · {r.reason}
              <small style={{ display: "block", color: "#667085" }}>{dateOf(r.day)} · udělil(a) {r.by}{PENALTIES.includes(r.kind) && day - r.day >= DISC_WINDOW ? " · promlčeno" : ""}</small>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function EmployeeProfile({ employee, plan, trainings, results, stats, onBack, onDismiss, onStatus, onUpdate, day, att, onShift, session, onSendTraining, onDiscipline, dateOf }: {
  onDiscipline: (kind: DiscKind, reason: string, amount?: number) => void;
  dateOf: (d: number) => string;
  onShift: boolean;
  session?: TrainingSession;
  onSendTraining: (trainingId: string) => void;
  employee: Employee;
  plan: Shift[];
  trainings: Training[];
  results: Results;
  stats: EmpStats;
  onBack: () => void;
  onDismiss: () => void;
  onStatus: (s: Status) => void;
  onUpdate: (change: Partial<Employee>, note: string) => void;
  day: number;
  att: AttMap;
}) {
  const shift = plan.find((s) => s.members.some((x) => x.employeeId === employee.id));
  const member = shift?.members.find((x) => x.employeeId === employee.id);
  const t = trainingSummary(employee.id, trainings, results);
  const mine = results[employee.id] ?? {};
  const pay = payRow(employee, monthOf(day), att, day);
  const [editContract, setEditContract] = useState<Contract>(employee.contract);
  const [editAmount, setEditAmount] = useState(String(employee.contract === "HPP" ? employee.salary : rateOf(employee)));
  const [editPosition, setEditPosition] = useState<Position>(employee.position ?? member?.position ?? "Krabicování / doplňování");
  const [editRole, setEditRole] = useState<string>(employee.role ?? "");

  const saveJob = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const notes0: string[] = [];
    const amount = Math.round(Number(editAmount));
    if (!Number.isFinite(amount) || amount <= 0) return;
    const leads = editContract === "HPP" && !!editRole;
    const change: Partial<Employee> = {
      contract: editContract,
      position: editPosition === "Vedení směny" && !leads ? "Krabicování / doplňování" : editPosition,
      role: (leads ? editRole : undefined) as Role | undefined,
    };
    if (!leads && editRole) notes0.push("role odebrána – brigádník nemůže být ve vedení");
    const notes: string[] = [...notes0];
    if (leads && editRole !== (employee.role ?? "")) notes.push(`role → ${editRole}`);
    if (!editRole && employee.role && !isManagement(employee.id)) notes.push("role odebrána");
    if (editContract !== employee.contract) notes.push(`smlouva ${employee.contract} → ${editContract}`);
    if (editPosition !== (employee.position ?? member?.position)) notes.push(`pozice → ${editPosition}`);
    if (editContract === "HPP") {
      change.salary = amount;
      if (amount !== employee.salary || editContract !== employee.contract) notes.push(`mzda ${money(amount)} měsíčně`);
    } else {
      change.rate = amount;
      if (amount !== rateOf(employee) || editContract !== employee.contract) notes.push(`sazba ${money(amount)} za hodinu`);
    }
    if (notes.length === 0) return;
    onUpdate(change, `Změna: ${notes.join(", ")}`);
  };

  return (
    <div style={{ marginTop: 22 }}>
      <div className="panel subpage-panel">
        <div className="panel-heading">
          <div className="employee-name">
            <div className="employee-avatar avatar-0">{initials(employee.name)}</div>
            <div><h2>{employee.name}</h2><p>Osobní profil · {employee.contract} · {wageLabel(employee)} · {employee.position ?? member?.position ?? "bez zařazení"} · nástup den {employee.hiredDay ?? 1}</p></div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="skip-button" onClick={onBack}>← Zpět na seznam</button>
            <button className="dismiss-button" onClick={onDismiss}>Propustit</button>
          </div>
        </div>

        {(employee.role || employee.skills) && (
          <div className="coverage" style={{ marginBottom: 14 }}>
            {employee.role && <div className="coverage-item"><span>Role</span><strong>{employee.role}</strong><span>{employee.area}</span></div>}
            {employee.personality && <div className="coverage-item"><span>Povaha</span><strong style={{ fontSize: 14 }}>{employee.personality}</strong></div>}
            {employee.skills && (Object.keys(SKILL_LABELS) as (keyof Skills)[]).map((k) => (
              <div key={k} className="coverage-item"><span>{SKILL_LABELS[k]}</span><strong style={{ letterSpacing: 2 }}>{dots(employee.skills?.[k] ?? 0)}</strong></div>
            ))}
          </div>
        )}

        <div className="stats-grid">
          <div className="stat-card"><div className="stat-top"><span>Odpracováno</span><span className="stat-icon blue">◷</span></div><div className="stat-value">{stats.hours} h</div><div className="stat-foot muted">Hodiny na směnách v simulaci</div></div>
          <div className="stat-card"><div className="stat-top"><span>Výkon</span><span className="stat-icon green">↗</span></div><div className="stat-value">{employee.performance} %</div><div className="stat-foot muted">Roste s dokončenými školeními</div></div>
          <div className="stat-card"><div className="stat-top"><span>Školení</span><span className="stat-icon gold">✎</span></div><div className="stat-value">{t.done}<small> / {t.total}</small></div><div className="stat-foot muted">{t.avg !== null ? `Průměrný výsledek ${t.avg} %` : "Zatím nic nedokončil(a)"}</div></div>
          <div className="stat-card"><div className="stat-top"><span>Přesuny a úkoly</span><span className="stat-icon orange">⇄</span></div><div className="stat-value">{stats.moves}<small> / {stats.tasks}</small></div><div className="stat-foot muted">Přesunů během směn / splněných úkolů</div></div>
        </div>

        <div className="coverage">
          <div className="coverage-item"><span>Docházka</span>
            <select className={`status-select ${tone(employee.status)}`} value={employee.status} onChange={(e) => onStatus(e.target.value as Status)}>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          <div className={`coverage-item ${shift ? "" : "low"}`}><span>Směna</span><strong>{shift ? shift.name : "Nezařazen(a)"}</strong><span>{shift ? `${shift.start}–${shift.end}` : "Přidej v Plánu směn"}</span></div>
          <div className="coverage-item"><span>Úkol na směně</span><strong>{member?.position ?? "—"}</strong><span>{member?.coversCash && member.position !== "Hlavní pokladní" ? "Odbíhá na pokladnu" : ""}</span></div>
          <div className="coverage-item"><span>Smlouva</span><strong>{employee.contract}</strong><span>{wageLabel(employee)}</span></div>
        </div>
      </div>

      <div className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Mzda a docházka – {monthOf(day)}. měsíc</h2><p>Počítá se automaticky ze skutečně odpracovaných směn</p></div></div>
        <div className="coverage">
          <div className="coverage-item"><span>Typ úvazku</span><strong>{typeLabel(employee)}</strong><span>{isBrigadnik(employee) ? "Chodí jen v domluvené dny" : "Stálé směny podle plánu"}</span></div>
          {isBrigadnik(employee) && (() => {
            const lim = brigLimit(employee, att, day);
            return <div className={`coverage-item ${lim.pct >= 80 ? "low" : ""}`}><span>Limit {lim.kind}</span><strong>{lim.text}</strong><span>{lim.pct >= 100 ? "Překročeno! Uber směny nebo převeď na jinou smlouvu." : lim.pct >= 80 ? "Blíží se limit" : `Vyčerpáno ${lim.pct} %`}</span></div>;
          })()}
          <div className="coverage-item"><span>Odpracováno</span><strong>{pay.hours} h</strong><span>{pay.workDays} směn</span></div>
          <div className={`coverage-item ${pay.overtime ? "low" : ""}`}><span>Přesčasy</span><strong>{pay.overtime} h</strong><span>Nad {SHIFT_NORM} h denně</span></div>
          <div className={`coverage-item ${pay.sickDays ? "low" : ""}`}><span>Nemoc</span><strong>{pay.sickDays} dní</strong></div>
          <div className="coverage-item"><span>Dovolená</span><strong>{pay.vacationDays} dní</strong></div>
          <div className="coverage-item"><span>Hrubá mzda zatím</span><strong>{money(pay.gross)}</strong><span>Náklad vč. odvodů {money(pay.total)}</span></div>
        </div>

        {isBrigadnik(employee) && (
          <div className="add-row">
            <span style={{ flex: 1, minWidth: 200, fontSize: 13, color: "#344054" }}><strong>Dny, kdy může chodit</strong><br /><small style={{ color: "#667085" }}>V ostatní dny má volno a na směně chybí.</small></span>
            {DAY_SHORT.map((label, i) => {
              const days = workDaysOf(employee);
              const on = days.includes(i);
              return (
                <button key={label} className={`speed-button ${on ? "selected" : ""}`} onClick={() => {
                  const next = on ? days.filter((x) => x !== i) : [...days, i].sort((p, q) => p - q);
                  if (next.length === 0) return;
                  onUpdate({ workDays: next }, `Dostupnost: ${daysText(next)}`);
                }}>{label}</button>
              );
            })}
          </div>
        )}

        <form className="employee-form" onSubmit={saveJob}>
          <h3>Pracovní zařazení a mzda</h3>
          <label>Pozice
            <select value={editPosition} onChange={(e) => setEditPosition(e.target.value as Position)}>
              {POSITIONS.filter((p) => p.name !== "Bez pozice" && !INV_POS.includes(p.name) && (p.name !== "Vedení směny" || (editRole && editContract === "HPP"))).map((p) => <option key={p.name}>{p.name}</option>)}
            </select>
          </label>
          <label>Role ve vedení
            <select value={editRole} onChange={(e) => {
              setEditRole(e.target.value);
              if (e.target.value === "Vedoucí směny" || e.target.value === "Zástupce vedoucího") setEditPosition("Vedení směny");
            }} disabled={isManagement(employee.id) || (editContract !== "HPP" && !editRole)}>
              <option value="">{editContract !== "HPP" ? "Brigádník nemůže být ve vedení" : "Bez role"}</option>
              {editContract === "HPP" && <option>Vedoucí směny</option>}
              {editContract === "HPP" && <option>Zástupce vedoucího</option>}
              {isManagement(employee.id) && employee.role && <option>{employee.role}</option>}
            </select>
          </label>
          <label>Smlouva
            <select value={editContract} onChange={(e) => {
              const c = e.target.value as Contract;
              setEditContract(c);
              setEditAmount(String(c === "HPP" ? employee.salary || 28000 : employee.rate ?? DEFAULT_RATE));
            }}>
              <option>HPP</option><option>DPP</option><option>DPČ</option>
            </select>
          </label>
          <label>{editContract === "HPP" ? "Měsíční mzda v Kč" : "Hodinová sazba v Kč"}
            <input type="number" min="1" value={editAmount} onChange={(e) => setEditAmount(e.target.value)} required />
          </label>
          <button className="start-button" type="submit">Uložit změny</button>
        </form>

        {(employee.history ?? []).length > 0 && (
          <>
            <span style={{ color: "#667085", fontSize: 11, fontWeight: 700, display: "block", margin: "12px 0 4px" }}>HISTORIE MEZD A ZAŘAZENÍ</span>
            {[...(employee.history ?? [])].reverse().map((h, i) => (
              <div key={i} style={{ fontSize: 13, color: "#475467", padding: "3px 0" }}>Den {h.day} · {h.text}</div>
            ))}
          </>
        )}
      </div>

      {employee.id !== MANAGER_ID ? <DisciplinePanel employee={employee} day={day} dateOf={dateOf} onGive={onDiscipline} /> : null}

      <div className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Školení</h2><p>Jak si vede ve školeních, která jsi vytvořil(a)</p></div></div>
        <div className="employee-table crew">
          <div className="table-header"><span>ŠKOLENÍ</span><span>STAV</span><span>PRŮBĚH</span><span>VÝSLEDEK</span><span>POKUSY</span></div>
          {trainings.filter((tr) => canTake(employee, tr)).length === 0 && <div className="empty-employees">Pro tohoto člověka zatím není žádné školení.</div>}
          {trainings.filter((tr) => canTake(employee, tr)).map((tr) => {
            const r = mine[tr.id];
            const state = r?.done ? "Vyřešený" : r && r.attempts > 0 ? "Urgentní" : r && r.progress > 0 ? "V řešení" : "Nový";
            const text = r?.done ? "Dokončeno" : r && r.attempts > 0 ? "Neprošel(a), zkouší znovu" : r && r.progress > 0 ? "Probíhá" : "Nezahájeno";
            return (
              <div className="employee-row" key={tr.id}>
                <div className="employee-name">
                  <div>
                    <strong>{tr.name}</strong>
                    <span>{tr.section && tr.section !== "Obecné" ? `${tr.section} · ` : ""}{tr.mandatory ? "Povinné" : "Dobrovolné"} · délka {trainingMinutes(tr)} min</span>
                    {session?.trainingId === tr.id ? (
                      <TimeBar startMs={session.startMs} durationMs={session.durationMs} name="V zázemí" />
                    ) : !r?.done && (
                      <button className="skip-button" style={{ marginTop: 6 }}
                        disabled={!onShift || !!session || employee.status !== "Aktivní"}
                        title={session ? "Už je na jiném školení" : !onShift ? "Poslat jde jen člověka, který je právě na směně" : ""}
                        onClick={() => onSendTraining(tr.id)}>
                        {session ? "Je na jiném školení" : !onShift ? "Není na směně" : "Poslat do zázemí na školení"}
                      </button>
                    )}
                  </div>
                </div>
                <div><Chip label={session?.trainingId === tr.id ? "V řešení" : state} text={session?.trainingId === tr.id ? "Právě v zázemí" : text} /></div>
                <div className="performance">
                  <div className="performance-track"><span style={{ width: `${r?.done ? 100 : Math.round(r?.progress ?? 0)}%` }} /></div>
                  <small>{r?.done ? 100 : Math.round(r?.progress ?? 0)}%</small>
                </div>
                <div className="employee-pay"><strong>{r?.score !== null && r?.score !== undefined ? `${r.score} %` : "—"}</strong><span>{r?.done ? r.completedAt : ""}</span></div>
                <div className="employee-role">{(r?.attempts ?? 0) + (r?.done ? 1 : 0)}</div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Historie</h2><p>Přesuny, úkoly a školení</p></div></div>
        {stats.log.length === 0 && <div className="empty-employees">Zatím žádné záznamy.</div>}
        {stats.log.map((h, i) => <div key={i} style={{ fontSize: 13, color: "#475467", padding: "4px 0" }}>{h}</div>)}
      </div>
    </div>
  );
}


/* ---------- Komunikace (e-mailová schránka a požadavky) ---------- */

type MailStatus = "Nový" | "V řešení" | "Čeká na odpověď" | "Vyřešený";
type Priority = "Nízká" | "Normální" | "Vysoká" | "Urgentní";

type Mail = {
  id: string;
  from: string;
  store: string;
  subject: string;
  category: string;
  body: string;
  time: string;
  priority: Priority;
  status: MailStatus;
  read: boolean;
  archived: boolean;
  sent: boolean;
  needsAction: boolean;
  deadline: string;
  assignee: string; // id zaměstnance
  note: string;
  history: string[];
  dueAt?: number; // herní hodina, do kdy je potřeba to vyřešit
  overdue?: boolean;
  auto?: boolean; // přišlo automaticky
  help?: HelpRequest; // žádost o výpomoc z jiné prodejny
};
type HelpRequest = { count: number; day: number; shift: string; store: string; sent?: string[] };
type Loan = { employeeId: string; day: number; store: string };
const isLoans = (x: unknown) => Array.isArray(x) && x.every((l) => l && typeof l.employeeId === "string" && typeof l.day === "number");

const MAIL_STATUSES: MailStatus[] = ["Nový", "V řešení", "Čeká na odpověď", "Vyřešený"];
const PRIORITIES: Priority[] = ["Nízká", "Normální", "Vysoká", "Urgentní"];
const FOLDERS = ["Doručené", "Nepřečtené", "Odeslané", "Archivované", "Vyžadují řešení"] as const;
type Folder = (typeof FOLDERS)[number];
// Naše prodejna: České Budějovice – u Kohinooru. Okolní prodejny seřazené podle vzdálenosti (přibližně).
const MY_STORE = "ČB – Kohinoor";
const STORE_KM: Record<string, number> = {
  "Prodejna ČB Vltava": 3,
  "Prodejna Srubec": 7,
  "Prodejna Trhové Sviny": 25,
  "Prodejna Vodňany": 30,
  "Prodejna Týn nad Vltavou": 32,
  "Prodejna Písek": 50,
  "Prodejna Vimperk": 65,
};
const STORES = ["Centrála", ...Object.keys(STORE_KM)];

const CHIP: Record<string, [string, string]> = {
  "Nízká": ["#edf0f4", "#475467"],
  "Normální": ["#edf0f4", "#475467"],
  "Vysoká": ["#ffeadb", "#b54708"],
  "Urgentní": ["#feeceb", "#b42318"],
  "Nový": ["#edf0f4", "#344054"],
  "V řešení": ["#e8efff", "#2456b8"],
  "Čeká na odpověď": ["#fff3dc", "#975a08"],
  "Vyřešený": ["#e8f7ed", "#16743a"],
};

const CATEGORY: Record<string, [string, string, string]> = {
  "Personální požadavek": ["♙", "#ffeadb", "#b54708"],
  "Kontrola kvality": ["✓", "#feeceb", "#b42318"],
  "Provozní problém": ["⚙", "#e8efff", "#2456b8"],
  "Cenovky a akce": ["Kč", "#fff3dc", "#975a08"],
  "Přesun zboží": ["▣", "#e8f7ed", "#16743a"],
  "Zpráva": ["✉", "#edf0f4", "#475467"],
  "Stížnost zákazníka": ["☹", "#feeceb", "#b42318"],
};

function Chip({ label, text }: { label: string; text?: string }) {
  const [bg, fg] = CHIP[label] ?? CHIP["Nový"];
  return (
    <span style={{ background: bg, color: fg, padding: "3px 10px", borderRadius: 20, fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>
      {text ?? label}
    </span>
  );
}

const newMail = (
  id: string, store: string, subject: string, category: string, time: string,
  priority: Priority, status: MailStatus, body: string, read = false
): Mail => ({
  id, store, subject, category, body, time, priority, status, read,
  from: store === "Centrála" ? "Oblastní manažer" : `Vedoucí – ${store}`,
  archived: false, sent: false, needsAction: true, deadline: "", assignee: "", note: "",
  history: [`${time} · Zpráva přijata`],
});

const initialMails = (): Mail[] => (DEMO_DATA ? demoMails() : []);
const demoMails = (): Mail[] => [
  newMail("m1", "Prodejna Srubec", "Prodejna Srubec – žádost o výpomoc", "Personální požadavek", "Dnes 09:15", "Vysoká", "Nový",
    "Potřebujeme posilu na odpolední směnu kvůli pracovní neschopnosti dvou zaměstnanců. Dokážete uvolnit alespoň jednoho člověka od 13:30?"),
  newMail("m2", "Centrála", "Centrála – kontrola zboží", "Kontrola kvality", "Dnes 08:40", "Urgentní", "Nový",
    "Zkontrolujte šarži určeného výrobku, ověřte datum spotřeby a zašlete výsledek včetně fotografie."),
  newMail("m3", "Prodejna ČB Vltava", "Prodejna ČB Vltava – závada chladicího boxu", "Provozní problém", "Včera 16:20", "Normální", "V řešení",
    "Prosíme o kontrolu závady a potvrzení dalšího postupu."),
  newMail("m4", "Centrála", "Centrála – kontrola cenovek a akčních nabídek", "Cenovky a akce", "Včera 14:05", "Normální", "Nový",
    "Do konce týdne projděte cenovky u akčního zboží a ověřte, že odpovídají letáku. Poznamenejte případné rozdíly.", true),
  newMail("m5", "Prodejna Písek", "Prodejna Písek – přesun zboží", "Přesun zboží", "Pondělí 11:30", "Nízká", "Čeká na odpověď",
    "Máme přebytek mléčných výrobků. Mohli byste dvě palety převzít do konce týdne?", true),
];

const isMail = (x: unknown): x is Mail => {
  const s = x as Partial<Mail> | null;
  return !!s && typeof s.id === "string" && typeof s.subject === "string" &&
    typeof s.store === "string" && typeof s.body === "string" && Array.isArray(s.history);
};

/* ---------- Automatické odpovědi na odeslané e-maily ---------- */
type PendingReply = { id: string; dueMs: number; store: string; fromName: string; subject: string; body: string };
const isPendingReplies = (x: unknown) => Array.isArray(x) && x.every((r) => r && typeof r.id === "string" && typeof r.dueMs === "number");

// Odpověď podle toho, komu a o čem píšeš (podle klíčových slov ve zprávě).
function makeReply(store: string, toName: string, subject: string, text: string): { fromName: string; body: string } {
  const t = `${subject} ${text}`.toLowerCase();
  const has = (...words: string[]) => words.some((w) => t.includes(w));
  const any = (list: string[]) => list[Math.floor(Math.random() * list.length)];
  // Jen poděkování (bez otázky) → odpoví „rádo se stalo“, ať v textu stojí cokoliv dalšího.
  const thanksOnly = has("děkuj", "díky", "dík") && !t.includes("?");
  if (store === "Centrála") {
    const fromName = toName && toName !== "Centrála" ? toName : `Regionální manažer – ${BOSS_NAME}`;
    const body =
      thanksOnly ? "Není zač, kdyby cokoliv, ozvěte se."
      : has("lidi", "personál", "chybí", "výpomoc", "nemoc") ? any([
        "Dobrý den, rozumím. Zkuste si prosím půjčit lidi z okolních prodejen (sekce Výpomoc) a pošlete mi, jak jste směny obsadil(a).",
        "Díky za info. Personál je teď napjatý všude, doporučuji upravit plán směn a případně si vypůjčit brigádníky ze Srubce nebo z ČB Vltava.",
      ])
      : has("zboží", "objedn", "dodáv", "sklad", "palet") ? any([
        "Dobrý den, objednávku jsme zaznamenali, dodávka dorazí podle plánu. Hlídejte prosím stav regálů.",
        "Díky, předal jsem to logistice. Pokud by něco chybělo déle, ozvěte se.",
      ])
      : has("ztrát", "tržb", "výsled", "náklad", "mzd") ? any([
        "Děkuji za vysvětlení. Zaměřte se prosím na plné obsazení pokladen a na odpisy – to dělá největší rozdíl.",
        "Beru na vědomí. Do konce týdne chci vidět zlepšení výsledku, hlavně v ranních hodinách.",
      ])
      : has("kontrol", "šarž", "kvalit", "hygien", "cenovk", "leták") ? any([
        "Děkuji za provedení kontroly, výsledek jsem si zapsal. Dobrá práce.",
        "Super, díky. Prosím pokračujte v pravidelných kontrolách, příští týden se zastavím osobně.",
      ])
      : has("děkuj", "díky") ? "Není zač, kdyby cokoliv, ozvěte se."
      : any([
        "Dobrý den, děkuji za zprávu, beru na vědomí.",
        "Díky za informaci, podívám se na to a případně se ozvu.",
      ]);
    return { fromName, body: `${body}\n\nS pozdravem\n${fromName}` };
  }
  if (store === "Zákazník") {
    return {
      fromName: toName || "Zákazník",
      body: has("omlouv", "vrác", "reklamac", "náhrad")
        ? any(["Děkuji za rychlé vyřízení a omluvu, oceňuji to.", "Dobře, děkuji. Doufám, že se to už nebude opakovat."])
        : any(["Děkuji za odpověď.", "Dobře, díky za info."]),
    };
  }
  if (store === "Zaměstnanec") {
    return {
      fromName: toName || "Zaměstnanec",
      body: any(["Díky moc za pochopení, ozvu se, jakmile budu fit.", "Děkuji, budu se snažit být co nejdřív zpátky.", "Jasně, rozumím, díky!"]),
    };
  }
  const fromName = `Vedoucí – ${store}`;
  const body =
    thanksOnly ? any(["Rádo se stalo, kdykoliv!", "Není zač, příště zase pomůžeme my vám."])
    : has("lidi", "výpomoc", "pomoc", "půjč", "brigád") ? any([
      "Ahoj, teď to máme taky napnuté, ale zítra bychom mohli 1–2 lidi uvolnit. Mrkni do sekce Výpomoc.",
      "Bohužel teď nikoho volného nemáme, zkus to prosím ve Srubci nebo na Vltavě.",
    ])
    : has("zboží", "palet", "přesun", "převz") ? any([
      "Ahoj, paletu vám můžeme poslat zítra ráno s rozvozem.",
      "Díky, převezmeme to. Pošli prosím, kolik toho je.",
    ])
    : has("děkuj", "díky") ? any(["Rádo se stalo, kdykoliv!", "Není zač, příště zase pomůžeme my vám."])
    : any(["Ahoj, díky za zprávu, mrknu na to a ozvu se.", "Jasně, beru na vědomí. Kdyby něco, napiš."]);
  return { fromName, body: `${body}\n\n${fromName}` };
}

// Výběr lidí, které pošleme na výpomoc. Lze poslat i méně, než chtějí.
function HelpPicker({ mail, employees, planOf, onSend, dateOf }: {
  mail: Mail;
  employees: (d: number) => Employee[];
  planOf: (d: number) => Shift[];
  onSend: (mailId: string, ids: string[]) => void;
  dateOf: (d: number) => string;
}) {
  const help = mail.help as HelpRequest;
  const [chosen, setChosen] = useState<string[]>([]);
  const staff = employees(help.day).filter((e) => !isManagement(e.id) && !e.guestOf);
  const plan = planOf(help.day);
  const shiftOf = (id: string) => plan.find((s) => s.members.some((m) => m.employeeId === id));
  const available = staff.filter((e) => e.status === "Aktivní")
    .sort((a, b) => Number(!!shiftOf(a.id)) - Number(!!shiftOf(b.id)) || Number(!!a.role) - Number(!!b.role));
  const unavailable = staff.filter((e) => e.status !== "Aktivní");
  const toggle = (id: string) =>
    setChosen((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= help.count ? list : [...list, id]));

  if (help.sent) {
    return (
      <div className="crew-block">
        <h3>Výpomoc vyřízena</h3>
        <p style={{ fontSize: 13 }}>
          {help.sent.length ? `Posláno ${help.sent.length} z ${help.count}: ${help.sent.map((id) => employees(help.day).find((e) => e.id === id)?.name ?? "?").join(", ")}` : "Nikoho jsme poslat nemohli."}
        </p>
      </div>
    );
  }

  return (
    <div className="crew-block">
      <h3>Poslat lidi na výpomoc – {help.store}</h3>
      <p style={{ margin: "0 0 8px", fontSize: 13, color: "#475467" }}>
        Chtějí <strong>{help.count}</strong> {help.count === 1 ? "člověka" : "lidi"} na {help.shift.toLowerCase()} směnu, {dateOf(help.day)} ({weekdayOf(help.day)}).
        Vybráno {chosen.length} z {help.count}. Kdo je v plánu na ten den, z naší směny se odebere.
      </p>
      {available.length === 0 && <div className="empty-employees">Ten den nemáš nikoho volného.</div>}
      {available.map((e) => {
        const sh = shiftOf(e.id);
        const on = chosen.includes(e.id);
        return (
          <label key={e.id} className="add-row" style={{ cursor: "pointer" }}>
            <input type="checkbox" checked={on} disabled={!on && chosen.length >= help.count} onChange={() => toggle(e.id)} />
            <span style={{ flex: 1, minWidth: 200, fontSize: 13, color: "#344054" }}>
              <strong>{e.name}</strong> <Chip label={e.contract === "HPP" ? "V řešení" : "Čeká na odpověď"} text={e.contract} />{e.role ? ` · ${e.role}` : ""}<br />
              <small style={{ color: sh ? "#b54708" : "#667085" }}>{e.position ?? "bez pozice"} · {sh ? `v plánu: ${sh.name} (odebere se)` : "ten den není v plánu"}</small>
            </span>
          </label>
        );
      })}
      {unavailable.length > 0 && (
        <p style={{ fontSize: 12, color: "#98a2b3" }}>Ten den nemůžou: {unavailable.map((e) => `${withContract(e)} – ${e.status.toLowerCase()}`).join(", ")}</p>
      )}
      <div className="time-controls">
        <button className="start-button" disabled={chosen.length === 0} onClick={() => onSend(mail.id, chosen)}>
          Poslat {chosen.length} z {help.count}
        </button>
        <button className="skip-button" onClick={() => onSend(mail.id, [])}>Nemáme koho poslat</button>
      </div>
    </div>
  );
}

function MailPage({ mails, setMails, employees, stamp, setNotice, helpEmployees, planOf, onSendHelp, dateOf, onSent }: {
  onSent: (store: string, toName: string, subject: string, body: string) => void;
  helpEmployees: (d: number) => Employee[];
  planOf: (d: number) => Shift[];
  onSendHelp: (mailId: string, ids: string[]) => void;
  dateOf: (d: number) => string;
  mails: Mail[];
  setMails: React.Dispatch<React.SetStateAction<Mail[]>>;
  employees: Employee[];
  stamp: string;
  setNotice: (text: string) => void;
}) {
  const [folder, setFolder] = useState<Folder>("Doručené");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [composing, setComposing] = useState(false);
  const [to, setTo] = useState(STORES[0]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  const inbox = (x: Mail) => !x.sent && !x.archived && !x.help; // žádosti o výpomoc jsou ve Výpomoci
  const inFolder: Record<Folder, (x: Mail) => boolean> = {
    "Doručené": inbox,
    "Nepřečtené": (x) => inbox(x) && !x.read,
    "Odeslané": (x) => x.sent,
    "Archivované": (x) => x.archived && !x.sent && !x.help,
    "Vyžadují řešení": (x) => inbox(x) && x.needsAction && x.status !== "Vyřešený",
  };

  const q = query.trim().toLowerCase();
  const visible = mails
    .filter(inFolder[folder])
    .filter((x) => !q || [x.store, x.subject, x.from, x.body].some((t) => t.toLowerCase().includes(q)));
  const selected = mails.find((x) => x.id === selectedId) ?? null;
  const team = employees.filter((e) => e.status === "Aktivní");

  const update = (id: string, patch: Partial<Mail>, entry?: string) =>
    setMails((list) =>
      list.map((x) =>
        x.id === id ? { ...x, ...patch, history: entry ? [...x.history, `${stamp} · ${entry}`] : x.history } : x
      )
    );

  const open = (x: Mail) => {
    setSelectedId(x.id);
    setReply("");
    if (!x.read) update(x.id, { read: true });
  };

  const setStatus = (x: Mail, status: MailStatus) =>
    update(
      x.id,
      { status, archived: status === "Vyřešený" ? true : x.archived },
      `Stav změněn na „${status}“${status === "Vyřešený" ? " (přesunuto do archivu)" : ""}`
    );

  const assign = (x: Mail, employeeId: string) => {
    const name = employees.find((e) => e.id === employeeId)?.name;
    update(x.id, { assignee: employeeId }, name ? `Přiděleno: ${name}` : "Přidělení zrušeno");
  };

  const sendMail = (store: string, mailSubject: string, mailBody: string, toName = "") => {
    onSent(store, toName, mailSubject, mailBody);
    return setMails((list) => [
      {
        id: crypto.randomUUID(), from: `Vedoucí – ${MY_STORE}`, store, subject: mailSubject,
        category: "Zpráva", body: mailBody, time: stamp, priority: "Normální", status: "Nový",
        read: true, archived: false, sent: true, needsAction: false, deadline: "", assignee: "", note: "",
        history: [`${stamp} · Odesláno`],
      },
      ...list,
    ]);
  };

  const sendReply = (x: Mail) => {
    if (!reply.trim()) return setNotice("Napiš nejdřív text odpovědi.");
    sendMail(x.store, `Re: ${x.subject.replace(/^Re: /, "")}`, reply.trim(), x.from);
    update(x.id, { status: x.status === "Nový" ? "V řešení" : x.status }, "Odpověď odeslána");
    setReply("");
    setNotice(`Odpověď pro ${x.store} byla odeslána.`);
  };

  const forward = (x: Mail) => {
    sendMail("Centrála", `Fwd: ${x.subject}`, x.body);
    update(x.id, {}, "Přeposláno vedení");
    setNotice("Zpráva byla přeposlána vedení.");
  };

  const compose = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!subject.trim() || !body.trim()) return setNotice("Vyplň předmět i obsah zprávy.");
    sendMail(to, subject.trim(), body.trim());
    setSubject("");
    setBody("");
    setComposing(false);
    setFolder("Odeslané");
    setNotice(`Zpráva pro ${to} byla odeslána.`);
  };

  const label = { color: "#667085", fontSize: 11, fontWeight: 700, display: "block", marginBottom: 4 } as const;

  return (
    <div style={{ marginTop: 22 }}>
      <div className="panel">
        <div className="panel-heading">
          <div><h2>Komunikace</h2><p>Zprávy z jiných prodejen a od centrály, úkoly a kontroly</p></div>
          <button className="start-button" onClick={() => setComposing(!composing)}>{composing ? "Zrušit" : "+ Nová zpráva"}</button>
        </div>

        {composing && (
          <form className="employee-form" onSubmit={compose}>
            <h3>Nová zpráva</h3>
            <label>Příjemce
              <select value={to} onChange={(e) => setTo(e.target.value)}>{STORES.map((s) => <option key={s}>{s}</option>)}</select>
            </label>
            <label>Předmět
              <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} required />
            </label>
            <label style={{ gridColumn: "1 / -1" }}>Obsah
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4}
                style={{ padding: 10, border: "1px solid #d5dce5", borderRadius: 8, resize: "vertical" }} required />
            </label>
            <button className="start-button" type="submit">Odeslat zprávu</button>
          </form>
        )}

        <div className="time-controls" style={{ marginBottom: 12 }}>
          {FOLDERS.map((f) => (
            <button key={f} className={`speed-button ${folder === f ? "selected" : ""}`} onClick={() => setFolder(f)}>
              {f} ({mails.filter(inFolder[f]).length})
            </button>
          ))}
        </div>
        <div className="toolbar">
          <input placeholder="Hledat podle prodejny, předmětu, odesílatele nebo obsahu…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16, alignItems: "start" }}>
          <div>
            {visible.length === 0 && <div className="empty-employees">V této složce nic není.</div>}
            {visible.map((x) => {
              const [icon, bg, fg] = CATEGORY[x.category] ?? CATEGORY["Zpráva"];
              return (
                <button key={x.id} className="task-item" onClick={() => open(x)}
                  style={{ alignItems: "flex-start", background: x.id === selectedId ? "#f1f6ff" : "#ffffff" }}>
                  <span style={{ width: 36, height: 36, borderRadius: 10, background: bg, color: fg, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, flexShrink: 0 }}>{icon}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <strong style={{ fontWeight: x.read ? 600 : 800 }}>
                      {!x.read && <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: "#2463eb", marginRight: 6 }} />}
                      {x.sent ? `Komu: ${x.store} – ` : ""}{x.subject}
                    </strong>
                    <small>{x.category} · {x.time}</small>
                    <span style={{ display: "block", fontSize: 13, color: "#475467", margin: "4px 0 6px" }}>
                      {x.body.length > 110 ? `${x.body.slice(0, 110)}…` : x.body}
                    </span>
                    {!x.sent && (
                      <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <Chip label={x.priority} text={`${x.priority} priorita`} />
                        <Chip label={x.status} />
                        {x.overdue && x.status !== "Vyřešený" && <Chip label="Urgentní" text="Po termínu" />}
                        {x.deadline && !x.overdue && x.status !== "Vyřešený" && <Chip label="Čeká na odpověď" text={`Termín: ${x.deadline}`} />}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="panel" style={{ margin: 0 }}>
            {!selected ? (
              <div className="empty-employees">Vyber zprávu vlevo a zobrazí se její obsah.</div>
            ) : (
              <>
                <h3 style={{ marginBottom: 4 }}>{selected.subject}</h3>
                <p style={{ margin: "0 0 12px", fontSize: 12 }}>
                  {selected.sent ? "Odesláno" : `Od: ${selected.from}`} · {selected.store} · {selected.time}
                </p>
                <p style={{ color: "#344054", fontSize: 14, whiteSpace: "pre-wrap" }}>{selected.body}</p>
                {selected.help && !selected.sent && (
                  <HelpPicker key={selected.id} mail={selected} employees={helpEmployees} planOf={planOf} onSend={onSendHelp} dateOf={dateOf} />
                )}

                {!selected.sent && (
                  <>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, margin: "14px 0" }}>
                      <div>
                        <span style={label}>STAV</span>
                        <select className="assign-select" value={selected.status} onChange={(e) => setStatus(selected, e.target.value as MailStatus)}>
                          {MAIL_STATUSES.map((s) => <option key={s}>{s}</option>)}
                        </select>
                      </div>
                      <div>
                        <span style={label}>PRIORITA</span>
                        <select className="assign-select" value={selected.priority} onChange={(e) => update(selected.id, { priority: e.target.value as Priority }, `Priorita: ${e.target.value}`)}>
                          {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
                        </select>
                      </div>
                      <div>
                        <span style={label}>PŘIDĚLENO</span>
                        <select className="assign-select" value={selected.assignee} onChange={(e) => assign(selected, e.target.value)}>
                          <option value="">Nikdo</option>
                          {team.map((e) => <option key={e.id} value={e.id}>{withContract(e)}</option>)}
                        </select>
                      </div>
                      <div>
                        <span style={label}>TERMÍN</span>
                        <input className="assign-select" placeholder="Např. Dnes do 14:00" value={selected.deadline} onChange={(e) => update(selected.id, { deadline: e.target.value })} />
                      </div>
                    </div>

                    <span style={label}>POZNÁMKA O PROVEDENÉ KONTROLE</span>
                    <textarea value={selected.note} onChange={(e) => update(selected.id, { note: e.target.value })} rows={3}
                      placeholder="Co jsi zkontroloval a jaký byl výsledek…"
                      style={{ width: "100%", padding: 10, border: "1px solid #d5dce5", borderRadius: 8, resize: "vertical", marginBottom: 12 }} />

                    <span style={label}>ODPOVĚĎ</span>
                    <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} placeholder="Napiš odpověď odesílateli…"
                      style={{ width: "100%", padding: 10, border: "1px solid #d5dce5", borderRadius: 8, resize: "vertical", marginBottom: 10 }} />
                    <div className="time-controls">
                      <button className="start-button" onClick={() => sendReply(selected)}>Odpovědět</button>
                      <button className="skip-button" onClick={() => forward(selected)}>Přeposlat vedení</button>
                      <button className="skip-button" onClick={() => update(selected.id, { archived: !selected.archived }, selected.archived ? "Vráceno z archivu" : "Archivováno")}>
                        {selected.archived ? "Vrátit z archivu" : "Archivovat"}
                      </button>
                    </div>
                  </>
                )}

                <div style={{ marginTop: 16, borderTop: "1px solid #edf0f4", paddingTop: 10 }}>
                  <span style={label}>HISTORIE</span>
                  {selected.history.map((h, i) => <div key={i} style={{ fontSize: 12, color: "#667085" }}>{h}</div>)}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Zásoby a zboží ---------- */

type Category =
  | "MOPRO" | "TIKO" | "MASO" | "Ovoce a zelenina" | "Pečivo"
  | "Trvanlivé a koření" | "Sladké a slané" | "Nápoje" | "Drogerie" | "Akční zboží";

// Výchozí úkoly inventury (kategorie se doplní podle sortimentu).
const invDefaultTasks = (): string[] => [
  "Uzavřít příjem zboží a připravit inventurní soupisy",
  "Uklidit a srovnat sklad (zázemí) před počítáním",
  "Spočítat zboží ve skladu",
  ...CATEGORIES.map((c) => `Spočítat regály: ${c.name}`),
  "Vytřídit a odepsat prošlé a poškozené zboží",
  "Kontrolní přepočet (namátkově 10 % položek)",
  "Spočítat pokladny a trezor",
  "Zapsat rozdíly do systému a podepsat protokol",
];
const CATEGORIES: { name: Category; icon: string; note: string; fresh: boolean }[] = [
  { name: "MOPRO", icon: "❄", note: "Mléčné a chlazené výrobky z chladicích regálů", fresh: true },
  { name: "TIKO", icon: "✱", note: "Mražené zboží z mrazicích boxů", fresh: false },
  { name: "MASO", icon: "◆", note: "Čerstvé a balené maso, uzeniny", fresh: true },
  { name: "Ovoce a zelenina", icon: "✿", note: "Čerstvé ovoce a zelenina", fresh: true },
  { name: "Pečivo", icon: "◐", note: "Pečivo z pekárny", fresh: true },
  { name: "Trvanlivé a koření", icon: "▥", note: "Těstoviny, rýže, mouka, koření, omáčky", fresh: false },
  { name: "Sladké a slané", icon: "★", note: "Čokolády, sušenky, chipsy", fresh: false },
  { name: "Nápoje", icon: "◉", note: "Voda, limonády, džusy, pivo", fresh: false },
  { name: "Drogerie", icon: "◇", note: "Drogerie a domácnost", fresh: false },
  { name: "Akční zboží", icon: "🏷", note: "Sezónní a akční zboží z centrály – jen na dobu akce, nedá se doobjednat", fresh: false },
];

type Product = {
  id: string;
  name: string;
  category: Category;
  price: number;
  shelf: number; // kusů na prodejně
  min: number; // pod tímto počtem „dochází“
  max: number; // kapacita regálu
  warehouse: number; // kusů ve skladu
  perHour: number; // průměrný prodej za hodinu
  shelfLife: number; // trvanlivost ve dnech
  expires: number; // herní den, do kterého zboží na prodejně vydrží
  ordered: number; // celkem na cestě (součet inbound)
  orderAt: number | null; // nejbližší dodávka (herní hodina)
  inbound?: Inbound[]; // jednotlivé objednávky na cestě
  discount: boolean; // je zlevněno
  discountPct?: number; // o kolik % (když chybí, platí původních 30 %)
  promo?: { key: string; name: string; from: number; until: number }; // akční zboží: ke které akci patří a od kdy do kdy se prodává
};
// Sleva: efektivní procento a o kolik víc lidí zboží kupuje (čím větší sleva, tím víc, ale s klesajícím účinkem).
const discPct = (p: { discount: boolean; discountPct?: number }) => (p.discount ? Math.max(0, Math.min(90, p.discountPct ?? 30)) : 0);
const discBoost = (pct: number) => (pct <= 0 ? 1 : 1 + 2.4 * Math.pow(pct / 100, 0.8));

/* ---------- Sezóny a svátky: kalendář mění poptávku, otevírací dobu i žádosti o volno ---------- */
type Season = {
  key: string; name: string; icon: string;
  demand: number; // násobek běžného počtu zákazníků
  cats?: Partial<Record<Category, number>>; // co jde na odbyt víc (násobí se s demand)
  closed?: boolean; // zavřeno ze zákona
  closeAt?: number; // zavírá se dřív (hodina)
  announce?: boolean; // centrála na to upozorní předem
  note: string;
};
const gameDate = (d: number) => (GAME_START_MS == null ? null : new Date(GAME_START_MS + (d - 1) * 86400000 + 43200000));
const easterSunday = (y: number) => {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, dd = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - dd - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day, 12);
};
// Black Friday = pátek po čtvrtém čtvrtku v listopadu.
const blackFriday = (y: number) => {
  const first = new Date(y, 10, 1, 12).getDay();
  return new Date(y, 10, 1 + ((4 - first + 7) % 7) + 21 + 1, 12);
};
const daysBetween = (a: Date, b: Date) => Math.round((new Date(a.getFullYear(), a.getMonth(), a.getDate(), 12).getTime() - new Date(b.getFullYear(), b.getMonth(), b.getDate(), 12).getTime()) / 86400000);
// Dny, kdy musí mít velké prodejny ze zákona zavřeno.
const isClosedDate = (dt: Date) => {
  const m = dt.getMonth() + 1, d = dt.getDate();
  if ((m === 1 && d === 1) || (m === 5 && d === 8) || (m === 9 && d === 28) || (m === 10 && d === 28) || (m === 12 && (d === 25 || d === 26))) return true;
  return daysBetween(dt, easterSunday(dt.getFullYear())) === 1; // Velikonoční pondělí
};
const seasonOfDate = (dt: Date): Season | null => {
  const m = dt.getMonth() + 1, d = dt.getDate(), y = dt.getFullYear();
  if (isClosedDate(dt)) return { key: `closed-${m}-${d}`, name: "Státní svátek – zavřeno", icon: "🔒", demand: 0, closed: true, note: "Prodejna má ze zákona zavřeno, nic se neprodá. Směny dnes nepotřebuješ." };
  if (m === 12 && d === 24) return { key: "stedry-den", name: "Štědrý den", icon: "🎄", demand: 1.5, closeAt: 12, cats: { MASO: 1.6, Pečivo: 1.5, "Nápoje": 1.4, "Sladké a slané": 1.4 }, note: "Otevřeno jen do 12:00, dopoledne nápor na poslední chvíli." };
  if (m === 12 && d >= 17 && d <= 23) return { key: "vanoce", name: "Vánoční nápor", icon: "🎄", demand: 1.6, announce: true, cats: { "Sladké a slané": 1.5, MASO: 1.35, "Trvanlivé a koření": 1.4, MOPRO: 1.25, "Nápoje": 1.3 }, note: "Nejsilnější týden roku: cukroví, maso, máslo, mouka a nápoje mizí z regálů. Posil pokladny a objednej s předstihem." };
  if (m === 12 && d === 31) return { key: "silvestr", name: "Silvestr", icon: "🎆", demand: 1.45, announce: true, cats: { "Nápoje": 1.7, "Sladké a slané": 1.6, Pečivo: 1.4, MASO: 1.3 }, note: "Nápoje, slané a pečivo na chlebíčky. Zítra je zavřeno." };
  if (m === 12 && d >= 27 && d <= 30) return { key: "mezi-svatky", name: "Mezi svátky", icon: "🥂", demand: 1.15, cats: { "Nápoje": 1.4, "Sladké a slané": 1.3 }, note: "Lidé doplňují zásoby na Silvestra, půlka týmu chce volno." };
  if (m === 1 && d >= 2 && d <= 10) return { key: "po-svatcich", name: "Povánoční útlum", icon: "❄", demand: 0.8, note: "Po svátcích chodí míň lidí – pozor na přezásobení a odpisy." };
  const bf = daysBetween(dt, blackFriday(y));
  if (bf === 0) return { key: "black-friday", name: "Black Friday", icon: "🏷", demand: 1.7, announce: true, cats: { Drogerie: 1.5, "Sladké a slané": 1.3, "Nápoje": 1.3 }, note: "Největší akční den roku: fronty od rána, drogerie a trvanlivé jdou po paletách." };
  if (bf >= -4 && bf <= 2) return { key: "black-week", name: "Black Friday týden", icon: "🏷", demand: 1.25, announce: true, cats: { Drogerie: 1.35, "Sladké a slané": 1.2 }, note: "Akční týden – víc zákazníků každý den, vrchol v pátek." };
  if (m === 12 && d <= 16) return { key: "advent", name: "Advent", icon: "🕯", demand: 1.2, cats: { "Sladké a slané": 1.35, "Trvanlivé a koření": 1.3 }, note: "Peče se cukroví a nakupují se dárky – poptávka roste každý týden." };
  const es = daysBetween(dt, easterSunday(y));
  if (es >= -4 && es <= -1) return { key: "velikonoce", name: "Velikonoce", icon: "🐣", demand: 1.4, announce: true, cats: { MASO: 1.4, MOPRO: 1.35, "Sladké a slané": 1.4, Pečivo: 1.25 }, note: "Před Velikonocemi jdou vejce, maso, mazance a čokoláda. V pondělí je zavřeno." };
  const next = new Date(y, dt.getMonth(), d + 1, 12);
  if (isClosedDate(next)) return { key: `pred-svatkem-${m}-${d}`, name: "Den před svátkem", icon: "🛒", demand: 1.35, cats: { Pečivo: 1.3, MASO: 1.2 }, note: "Zítra je zavřeno, lidé nakupují do zásoby." };
  if (m === 7 || m === 8) return { key: "leto", name: "Letní sezóna", icon: "☀", demand: 1, cats: { "Nápoje": 1.4, TIKO: 1.35, "Ovoce a zelenina": 1.2, MASO: 1.15 }, note: "Vedra a grilování: nápoje, zmrzlina, ovoce a maso. Lidé chtějí dovolené." };
  return null;
};
const seasonOf = (d: number): Season | null => { const dt = gameDate(d); return dt ? seasonOfDate(dt) : null; };
const seasonOpenAt = (s: Season | null, h: number) => !s || (!s.closed && (s.closeAt == null || h <= s.closeAt));
const seasonCat = (s: Season | null, c: Category) => (s ? s.demand * (s.cats?.[c] ?? 1) : 1);
// Jak moc objednat navíc: průměr dvou dalších dnů (zavřený den = 0, Štědrý den jen dopoledne).
const seasonOrderFactor = (day: number, c: Category) => {
  const f = (d: number) => { const s = seasonOf(d); return !s ? 1 : s.closed ? 0 : seasonCat(s, c) * (s.closeAt != null ? 0.45 : 1); };
  return Math.max(0.3, (f(day + 1) + f(day + 2)) / 2);
};
const pctText = (f: number) => (f === 1 ? "běžný provoz" : `${f > 1 ? "+" : "−"}${Math.abs(Math.round((f - 1) * 100))} % zákazníků`);
// Nejbližší sezóny a svátky: po sobě jdoucí dny stejné sezóny se spojí do jednoho období.
type SeasonSpan = { season: Season; from: number; to: number; peak: number };
const upcomingSeasons = (day: number, horizon: number): SeasonSpan[] => {
  const out: SeasonSpan[] = [];
  for (let d = day + 1; d <= day + horizon; d++) {
    const s = seasonOf(d);
    if (!s) continue;
    const last = out[out.length - 1];
    const fam = (k: string) => (k.startsWith("closed-") ? "closed" : k);
    if (last && last.to === d - 1 && fam(last.season.key) === fam(s.key)) { last.to = d; last.peak = Math.max(last.peak, s.demand); }
    else out.push({ season: s, from: d, to: d, peak: s.demand });
  }
  return out;
};
/* ---------- Akční zboží: centrála ho rozveze před akcí, prodává se jen po dobu akce ---------- */
type PromoItem = [name: string, price: number, perHour: number, shelf: number];
type Campaign = { key: string; name: string; icon: string; lead: number; span: (y: number) => [Date, Date]; items: PromoItem[] };
const dOf = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);
const shiftDate = (dt: Date, n: number) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n, 12);
const CAMPAIGNS: Campaign[] = [
  { key: "black", name: "Black Friday", icon: "🏷", lead: 7, span: (y) => [shiftDate(blackFriday(y), -4), shiftDate(blackFriday(y), 2)], items: [
    ["Froté ručníky 2 ks", 129, 1.2, 24], ["Fleecová deka", 159, 1.2, 24], ["Prací gel XXL 5 l", 219, 1.4, 24],
    ["Sada kuchyňských nožů", 249, 0.8, 16], ["Powerbanka 10 000 mAh", 299, 0.7, 12], ["Sada hrnců 3 ks", 399, 0.6, 10] ] },
  { key: "zima", name: "Zimní oblečení", icon: "🧤", lead: 7, span: (y) => [dOf(y, 11, 1), dOf(y + 1, 1, 31)], items: [
    ["Zimní čepice", 99, 0.4, 24], ["Pletené rukavice", 89, 0.4, 24], ["Termo ponožky 3 páry", 119, 0.5, 30],
    ["Zimní šála", 129, 0.3, 20], ["Domácí pantofle", 149, 0.3, 20], ["Dětská zimní bunda", 499, 0.15, 10] ] },
  { key: "vanoce", name: "Vánoce", icon: "🎄", lead: 7, span: (y) => [dOf(y, 12, 1), dOf(y, 12, 24)], items: [
    ["Adventní kalendář čokoládový", 79, 1.6, 40], ["Čokoládový Mikuláš", 39, 2.0, 48], ["Balicí papír vánoční", 35, 1.8, 48],
    ["Čokoládová kolekce Vánoční", 149, 1.4, 30], ["Vánoční kolekce na stromeček", 119, 1.2, 30], ["Vánoční ozdoby – sada 12 ks", 99, 1.0, 24],
    ["Světelný řetěz LED", 179, 0.7, 18], ["Vánoční ponožky dárkové", 89, 0.9, 24], ["Dárková sada kosmetiky", 229, 0.7, 16], ["Prskavky a svíčky", 45, 1.6, 40] ] },
  { key: "silvestr", name: "Silvestr", icon: "🎆", lead: 4, span: (y) => [dOf(y, 12, 27), dOf(y, 12, 31)], items: [
    ["Sekt polosuchý 0,75 l", 109, 3.0, 48], ["Dětské šampaňské", 59, 1.6, 30], ["Slané party mixy XXL", 79, 2.2, 36],
    ["Party konfety a čepičky", 69, 1.4, 24], ["Novoroční čočka dárková", 39, 1.0, 24] ] },
  { key: "valentyn", name: "Valentýn", icon: "💝", lead: 5, span: (y) => [dOf(y, 2, 8), dOf(y, 2, 14)], items: [
    ["Bonboniéra srdce", 129, 1.6, 24], ["Růže v květináči", 99, 1.2, 20], ["Sekt rosé", 139, 1.2, 24], ["Plyšový medvídek", 149, 0.8, 16] ] },
  { key: "velikonoce", name: "Velikonoce", icon: "🐣", lead: 7, span: (y) => [shiftDate(easterSunday(y), -14), shiftDate(easterSunday(y), -1)], items: [
    ["Čokoládový zajíc", 49, 2.0, 48], ["Čokoládová vajíčka", 69, 1.8, 40], ["Barvy na vajíčka", 29, 1.6, 40],
    ["Mazanec balený", 59, 1.4, 30], ["Pomlázka pletená", 79, 0.9, 20], ["Velikonoční dekorace", 89, 0.9, 20] ] },
  { key: "zahrada", name: "Jaro na zahradě", icon: "🌱", lead: 7, span: (y) => [dOf(y, 4, 1), dOf(y, 5, 31)], items: [
    ["Substrát pro květiny 20 l", 69, 0.6, 24], ["Semínka zeleniny – mix", 25, 0.7, 40], ["Sazenice bylinek", 39, 0.6, 30], ["Zahradní rukavice", 59, 0.3, 20] ] },
  { key: "leto", name: "Léto", icon: "☀", lead: 7, span: (y) => [dOf(y, 6, 15), dOf(y, 8, 31)], items: [
    ["Opalovací krém SPF 30", 149, 0.5, 24], ["Dřevěné uhlí 2,5 kg", 69, 0.6, 24], ["Plážové žabky", 79, 0.4, 24], ["Jednorázový gril", 99, 0.4, 18],
    ["Letní tričko", 129, 0.4, 24], ["Sluneční brýle", 99, 0.3, 20], ["Nafukovací lehátko", 129, 0.25, 14] ] },
  { key: "skola", name: "Zpátky do školy", icon: "🎒", lead: 7, span: (y) => [dOf(y, 8, 15), dOf(y, 9, 10)], items: [
    ["Sešity – sada 10 ks", 59, 1.2, 36], ["Pastelky a fixy", 79, 0.9, 24], ["Svačinový box", 69, 0.8, 20], ["Penál vybavený", 199, 0.5, 14], ["Školní batoh", 399, 0.3, 10] ] },
  { key: "dusicky", name: "Dušičky a Halloween", icon: "🕯", lead: 6, span: (y) => [dOf(y, 10, 20), dOf(y, 11, 2)], items: [
    ["Hřbitovní svíčka", 25, 2.6, 60], ["Chryzantéma v květináči", 89, 1.0, 20], ["Halloweenské dekorace", 59, 1.0, 24], ["Dušičkový věnec", 149, 0.7, 16] ] },
];
const PROMO_CLEAR_DAYS = 4; // tolik dní po akci běží doprodej, pak jde zbytek do odpisu
const dayOfDate = (dt: Date) => (GAME_START_MS == null ? 0 : Math.floor((dt.getTime() - GAME_START_MS) / 86400000) + 1);
type CampaignRun = { c: Campaign; year: number; from: number; until: number };
// Akce, které se v rozmezí dnů d0–d1 naváží nebo prodávají.
const campaignRuns = (d0: number, d1: number): CampaignRun[] => {
  const dt = gameDate(d0);
  if (!dt) return [];
  const out: CampaignRun[] = [];
  CAMPAIGNS.forEach((c) => [dt.getFullYear() - 1, dt.getFullYear(), dt.getFullYear() + 1].forEach((year) => {
    const [a, b] = c.span(year);
    const from = dayOfDate(a), until = dayOfDate(b);
    if (from - c.lead <= d1 && until >= d0) out.push({ c, year, from, until });
  }));
  return out.sort((x, y) => x.from - y.from);
};
const promoId = (run: CampaignRun, i: number) => `akce-${run.c.key}-${run.year}-${i}`;
// Kdy která položka dorazí: závozy jsou rozložené do týdne před začátkem akce.
const promoArrive = (run: CampaignRun, i: number) => run.from - run.c.lead + Math.floor((i * run.c.lead) / run.c.items.length);
// Zájem o akční zboží: před akcí slabší, po akci už jen doprodej.
const promoFactor = (p: Product, d: number) => (!p.promo ? 1 : d < p.promo.from ? 0.45 : d <= p.promo.until ? 1 : 0.3);
const dm = (d: number) => { const dt = gameDate(d); return dt ? `${dt.getDate()}. ${dt.getMonth() + 1}.` : `den ${d}`; };

// Kdy lidé nejvíc chtějí volno.
const leaveSeasonOf = (d: number): { boost: number; reasons: string[] } | null => {
  const dt = gameDate(d);
  if (!dt) return null;
  const m = dt.getMonth() + 1, dd = dt.getDate();
  if ((m === 12 && dd >= 22) || (m === 1 && dd <= 2)) return { boost: 3, reasons: ["Vánoce s rodinou", "Svátky u rodičů", "Volno mezi svátky", "Silvestr na horách"] };
  const es = daysBetween(dt, easterSunday(dt.getFullYear()));
  if (es >= -3 && es <= 1) return { boost: 1.6, reasons: ["Velikonoce u rodiny", "Prodloužené Velikonoce"] };
  if (m === 7 || m === 8) return { boost: 1.6, reasons: ["Dovolená u moře", "Letní dovolená s dětmi", "Týden na chalupě", "Doprovod dětí na tábor"] };
  return null;
};
/* ---------- Vybavení prodejny: co se může porouchat a co to způsobí ---------- */
type EquipKind = "kasa" | "chlazení" | "mrazák" | "pec" | "váha" | "dveře" | "tiskárna";
type Equip = {
  id: string; name: string; kind: EquipKind; category?: Category; // u chlazení/váhy: kterého zboží se týká
  broken: boolean; since?: number; // od kdy (herní hodina)
  fixAt?: number; fixBy?: string; // kdy bude opraveno a kým (Martin / servis)
  fault?: string; // co se stalo
};
const EQUIP_INFO: Record<EquipKind, { effect: string; martin: boolean; service: number; hours: number; faults: string[] }> = {
  kasa: { effect: "méně zákazníků projde pokladnou – tržby dolů", martin: true, service: 1800, hours: 2, faults: ["nejde terminál na karty", "zasekla se tiskárna účtenek", "nereaguje skener", "spadl systém pokladny"] },
  chlazení: { effect: "zboží v chlazení rychleji kazí a hůř se prodává", martin: false, service: 4500, hours: 3, faults: ["netáhne kompresor", "teplota vystoupala na 9 °C", "teče voda z výparníku"] },
  mrazák: { effect: "mražené zboží se kazí, prodej mraženého dolů", martin: false, service: 4200, hours: 3, faults: ["námraza a vysoká teplota", "nejde ventilátor"] },
  pec: { effect: "nejde péct pečivo – regály s pečivem se nedoplní", martin: false, service: 3800, hours: 3, faults: ["nehřeje", "chyba řídicí jednotky", "nejde páření"] },
  váha: { effect: "ovoce a zelenina se hůř prodává (zákazníci nemají kde vážit)", martin: true, service: 1200, hours: 2, faults: ["neukazuje váhu", "netiskne štítky"] },
  dveře: { effect: "zákazníci se hůř dostanou dovnitř – méně zákazníků", martin: true, service: 2500, hours: 2, faults: ["automatické dveře se neotevírají", "dveře se zasekávají"] },
  tiskárna: { effect: "nejdou tisknout cenovky – drobně nižší prodej", martin: true, service: 900, hours: 2, faults: ["došel toner", "zasekl se papír"] },
};
const defaultEquip = (): Equip[] => [
  { id: "kasa1", name: "Pokladna č. 1", kind: "kasa", broken: false },
  { id: "kasa2", name: "Pokladna č. 2", kind: "kasa", broken: false },
  { id: "kasa3", name: "Pokladna č. 3", kind: "kasa", broken: false },
  { id: "kasa4", name: "Pokladna č. 4", kind: "kasa", broken: false },
  { id: "chl-mopro", name: "Chladicí regál MOPRO", kind: "chlazení", category: "MOPRO", broken: false },
  { id: "chl-maso", name: "Chladicí pult MASO", kind: "chlazení", category: "MASO", broken: false },
  { id: "chl-ovo", name: "Chlazení ovoce a zeleniny", kind: "chlazení", category: "Ovoce a zelenina", broken: false },
  { id: "mraz", name: "Mrazicí boxy (TIKO)", kind: "mrazák", category: "TIKO", broken: false },
  { id: "pec", name: "Pec v pekárně", kind: "pec", category: "Pečivo", broken: false },
  { id: "vaha", name: "Váha na ovoce", kind: "váha", category: "Ovoce a zelenina", broken: false },
  { id: "dvere", name: "Vstupní dveře", kind: "dveře", broken: false },
  { id: "tisk", name: "Tiskárna cenovek", kind: "tiskárna", broken: false },
];
const isEquipList = (x: unknown) => Array.isArray(x) && x.every((e) => e && typeof e.id === "string" && typeof e.broken === "boolean");
// Kolik tržeb zůstane kvůli poruchám (celkově) a pro konkrétní kategorii zboží.
const equipSalesFactor = (eq: Equip[]) => eq.filter((e) => e.broken).reduce((f, e) =>
  f * (e.kind === "kasa" ? (e.id === "kasa1" ? 0.82 : 0.92) : e.kind === "dveře" ? 0.85 : e.kind === "tiskárna" ? 0.97 : 1), 1);
const equipCatFactor = (eq: Equip[], cat: Category) => eq.filter((e) => e.broken && e.category === cat).reduce((f, e) =>
  f * (e.kind === "chlazení" || e.kind === "mrazák" ? 0.6 : e.kind === "váha" ? 0.7 : 1), 1);
const ovenBroken = (eq: Equip[]) => eq.some((e) => e.kind === "pec" && e.broken);

// Doplnění, které lidé na směně udělali sami, když manažer nebyl přihlášen – čeká, až ho manažer odklikne.
type AwayRestock = {
  id: string; productId: string; name: string; category: Category; qty: number; by: string; byId?: string;
  day: number; time: string; kind: "Doplněno" | "Upečeno" | "Chybí ve skladu"; removed?: number;
};
const isAwayRestocks = (x: unknown) => Array.isArray(x) && x.every((r) => r && typeof r.id === "string" && typeof r.productId === "string" && typeof r.kind === "string");
// „Skoro chybí“ = zbývá nejvýš půldruhého minima. Lidé doplní dřív, než regál opravdu dojde.
const nearLow = (p: { shelf: number; min: number }) => p.shelf <= Math.max(p.min, Math.ceil(p.min * 1.5));
const AWAY_PER_WORKER = 3; // kolik druhů zboží stihne jeden člověk doplnit za hodinu, když nejsi přihlášený
// Objednávka na cestě: běžná (závoz v 6:00) nebo expres (do 2 h).
type Inbound = { qty: number; at: number; express?: boolean };

const P = (
  id: string, name: string, category: Category, price: number, shelf: number, min: number, max: number,
  warehouse: number, perHour: number, shelfLife: number, expiresIn: number
): Product => ({
  id, name, category, price, shelf, min, max, warehouse, perHour, shelfLife,
  expires: 1 + expiresIn, ordered: 0, orderAt: null, discount: false,
});

// Na začátku je všechno v pořádku: plné regály, zásoby ve skladu, čerstvé zboží s datem dopředu.
// Problémy (dochází, došlo, prošlé) vznikají až postupně prodejem a stárnutím zboží.
const seed = (id: string, n: number) => {
  let x = n;
  for (const ch of id) x = (x * 31 + ch.charCodeAt(0)) % 9973;
  return (x % 1000) / 1000; // stabilní „náhoda“ podle položky
};
const freshStart = (p: Product): Product => ({
  ...p,
  shelf: Math.round(p.max * (0.8 + seed(p.id, 1) * 0.2)),
  warehouse: Math.max(p.warehouse, Math.round(p.max * (1.2 + seed(p.id, 2) * 0.8))),
  expires: 1 + Math.max(3, Math.round(p.shelfLife * (0.6 + seed(p.id, 3) * 0.4))),
  ordered: 0,
  orderAt: null,
  discount: false,
});
const initialProducts = (): Product[] => sampleProducts().map(freshStart);
// Pečivo se na prodejně peče z mražených polotovarů – „sklad“ = polotovar v mrazáku.
const isBake = (p: { category: Category }) => p.category === "Pečivo";
const sampleProducts = (): Product[] => [
  // ---------- MOPRO ----------
  P("mlk", "Mléko polotučné 1 l", "MOPRO", 24.9, 30, 12, 60, 80, 4, 10, 0),
  P("mlp", "Mléko plnotučné 1 l", "MOPRO", 27.9, 20, 8, 40, 40, 2, 10, 0),
  P("mlt", "Trvanlivé mléko 1,5 % 1 l", "MOPRO", 19.9, 30, 12, 60, 80, 3, 120, 90),
  P("jog", "Jogurt bílý 150 g", "MOPRO", 12.9, 14, 10, 40, 30, 2, 14, -1),
  P("jgo", "Jogurt ovocný jahoda 150 g", "MOPRO", 14.9, 24, 10, 48, 40, 2.5, 21, 10),
  P("jgr", "Řecký jogurt 400 g", "MOPRO", 39.9, 12, 5, 24, 20, 0.8, 21, 12),
  P("kef", "Kefírové mléko 500 ml", "MOPRO", 24.9, 10, 5, 20, 15, 0.6, 14, 7),
  P("pud", "Pudink čokoládový 4×125 g", "MOPRO", 34.9, 10, 4, 20, 15, 0.6, 28, 15),
  P("mas", "Máslo 250 g", "MOPRO", 54.9, 25, 8, 40, 30, 2, 30, 12),
  P("ram", "Rostlinný tuk na pečení 250 g", "MOPRO", 29.9, 14, 5, 24, 20, 0.6, 60, 40),
  P("eid", "Eidam 30 % plátky", "MOPRO", 32.9, 6, 8, 30, 20, 1.5, 21, 9),
  P("gou", "Gouda plátky 100 g", "MOPRO", 29.9, 18, 6, 30, 25, 1.2, 28, 15),
  P("moz", "Mozzarella 125 g", "MOPRO", 22.9, 15, 6, 30, 20, 1, 21, 10),
  P("hrm", "Hermelín 120 g", "MOPRO", 34.9, 10, 4, 20, 15, 0.6, 28, 14),
  P("tav", "Tavený sýr trojúhelníčky", "MOPRO", 39.9, 12, 4, 20, 15, 0.5, 60, 40),
  P("tva", "Tvaroh měkký", "MOPRO", 19.9, 18, 6, 25, 15, 1, 14, 6),
  P("sme", "Smetana ke šlehání", "MOPRO", 29.9, 15, 6, 25, 20, 1, 21, 10),
  P("zak", "Zakysaná smetana 200 g", "MOPRO", 19.9, 12, 5, 24, 15, 0.8, 21, 10),
  P("vej", "Vejce M 10 ks", "MOPRO", 49.9, 30, 10, 50, 60, 2.5, 28, 18),
  // ---------- TIKO (mražené) ----------
  P("piz", "Pizza Margherita mražená", "TIKO", 59.9, 12, 5, 20, 20, 0.6, 180, 120),
  P("pzs", "Pizza šunková mražená", "TIKO", 69.9, 10, 4, 20, 20, 0.5, 180, 120),
  P("hra", "Hranolky 750 g", "TIKO", 39.9, 4, 5, 20, 0, 0.6, 365, 200),
  P("zmr", "Zmrzlina vanilková 1 l", "TIKO", 69.9, 10, 4, 16, 10, 0.4, 365, 150),
  P("nan", "Nanuky smetanové 6 ks", "TIKO", 79.9, 8, 3, 14, 10, 0.3, 365, 200),
  P("zel", "Mražená zeleninová směs", "TIKO", 34.9, 14, 5, 20, 15, 0.5, 365, 200),
  P("spe", "Mražený špenát 450 g", "TIKO", 29.9, 10, 4, 18, 12, 0.4, 365, 200),
  P("ryb", "Rybí prsty 15 ks", "TIKO", 64.9, 9, 4, 16, 10, 0.4, 365, 180),
  P("knd", "Knedlíky mražené ovocné", "TIKO", 54.9, 8, 3, 14, 10, 0.3, 270, 150),
  P("pel", "Pelmeně 500 g", "TIKO", 49.9, 8, 3, 14, 10, 0.3, 270, 150),
  P("ker", "Krevety mražené 200 g", "TIKO", 99.9, 6, 2, 10, 8, 0.2, 365, 200),
  // ---------- MASO a uzeniny ----------
  P("kur", "Kuřecí prsní řízky 500 g", "MASO", 99.9, 0, 6, 20, 15, 1.2, 6, 3),
  P("kst", "Kuřecí stehna 1 kg", "MASO", 89.9, 10, 4, 18, 12, 0.8, 6, 3),
  P("kcl", "Kuře celé chlazené", "MASO", 119.9, 6, 3, 12, 8, 0.5, 6, 3),
  P("mle", "Mleté maso vepřové 500 g", "MASO", 79.9, 10, 5, 18, 10, 1, 4, 0),
  P("mlh", "Mleté maso hovězí 400 g", "MASO", 99.9, 8, 3, 14, 8, 0.5, 4, 1),
  P("krk", "Vepřová krkovice", "MASO", 139.9, 8, 4, 14, 8, 0.6, 6, 3),
  P("pli", "Vepřová plec bez kosti", "MASO", 129.9, 6, 3, 12, 8, 0.5, 6, 3),
  P("hov", "Hovězí zadní 500 g", "MASO", 189.9, 4, 2, 8, 6, 0.3, 7, 4),
  P("kln", "Klobása grilovací", "MASO", 59.9, 10, 4, 20, 15, 0.8, 21, 10),
  P("sun", "Šunka nejvyšší jakosti", "MASO", 39.9, 12, 6, 24, 15, 1, 14, 5),
  P("sal2", "Salám Vysočina 100 g", "MASO", 34.9, 14, 5, 24, 15, 0.8, 30, 15),
  P("slm", "Uherský salám 100 g", "MASO", 44.9, 10, 4, 20, 12, 0.5, 45, 25),
  P("par", "Párky jemné", "MASO", 44.9, 16, 6, 24, 15, 1, 21, 8),
  P("slp", "Slanina plátky 150 g", "MASO", 39.9, 10, 4, 20, 12, 0.6, 28, 14),
  P("los", "Losos filet chlazený", "MASO", 159.9, 5, 2, 10, 6, 0.3, 5, 2),
  // ---------- Ovoce a zelenina ----------
  P("ban", "Banány 1 kg", "Ovoce a zelenina", 29.9, 40, 15, 70, 60, 4, 6, 3),
  P("jab", "Jablka 1 kg", "Ovoce a zelenina", 34.9, 35, 12, 60, 50, 3, 20, 10),
  P("hru", "Hrušky 1 kg", "Ovoce a zelenina", 44.9, 15, 6, 30, 20, 1, 10, 6),
  P("pom", "Pomeranče 1,5 kg", "Ovoce a zelenina", 49.9, 20, 8, 35, 30, 1.5, 21, 12),
  P("man", "Mandarinky 1 kg", "Ovoce a zelenina", 39.9, 20, 8, 35, 30, 1.5, 14, 8),
  P("cit", "Citrony 500 g", "Ovoce a zelenina", 24.9, 15, 5, 25, 20, 0.6, 21, 12),
  P("hro", "Hroznové víno bílé 500 g", "Ovoce a zelenina", 59.9, 10, 4, 20, 12, 0.7, 7, 4),
  P("jah", "Jahody 500 g", "Ovoce a zelenina", 69.9, 8, 4, 18, 10, 0.8, 3, 1),
  P("avo", "Avokádo", "Ovoce a zelenina", 24.9, 15, 5, 25, 20, 0.8, 7, 4),
  P("raj", "Rajčata keříková", "Ovoce a zelenina", 59.9, 8, 10, 35, 30, 2, 6, 2),
  P("rch", "Cherry rajčata 250 g", "Ovoce a zelenina", 34.9, 12, 5, 24, 15, 1, 7, 4),
  P("oku", "Okurka salátová", "Ovoce a zelenina", 19.9, 20, 8, 35, 25, 2, 7, 4),
  P("pap", "Paprika červená", "Ovoce a zelenina", 79.9, 12, 5, 24, 15, 1, 10, 6),
  P("mrk", "Mrkev 1 kg", "Ovoce a zelenina", 19.9, 15, 6, 30, 25, 1, 21, 14),
  P("cib", "Cibule 1 kg", "Ovoce a zelenina", 19.9, 20, 6, 30, 30, 1, 30, 20),
  P("cesn", "Česnek 3 ks", "Ovoce a zelenina", 24.9, 15, 5, 25, 20, 0.6, 45, 30),
  P("bra", "Brambory 2 kg", "Ovoce a zelenina", 44.9, 18, 6, 30, 40, 1, 30, 20),
  P("sal", "Ledový salát", "Ovoce a zelenina", 29.9, 6, 4, 18, 10, 1, 4, -1),
  P("zam", "Žampiony 250 g", "Ovoce a zelenina", 34.9, 10, 4, 20, 12, 0.8, 5, 2),
  P("bro", "Brokolice", "Ovoce a zelenina", 39.9, 8, 3, 16, 10, 0.6, 6, 3),
  // ---------- Pečivo – peče se na prodejně z mražených polotovarů ----------
  P("roh", "Rohlík", "Pečivo", 2.9, 25, 40, 200, 300, 25, 1, 0),
  P("rcz", "Rohlík celozrnný", "Pečivo", 4.9, 30, 15, 80, 120, 6, 1, 0),
  P("hou", "Houska", "Pečivo", 3.9, 30, 15, 80, 120, 6, 1, 0),
  P("kai", "Kaiserka se sezamem", "Pečivo", 5.9, 20, 10, 60, 80, 4, 1, 0),
  P("bag", "Bageta francouzská", "Pečivo", 19.9, 15, 6, 30, 40, 2, 1, 0),
  P("bgc", "Bageta cereální", "Pečivo", 24.9, 10, 5, 25, 30, 1.2, 1, 0),
  P("chl", "Chléb kmínový", "Pečivo", 39.9, 12, 6, 25, 20, 1.5, 3, 1),
  P("chv", "Chléb vícezrnný", "Pečivo", 44.9, 10, 4, 20, 20, 1, 3, 1),
  P("cro", "Croissant máslový", "Pečivo", 14.9, 18, 8, 40, 40, 2, 1, 0),
  P("crc", "Croissant s čokoládou", "Pečivo", 16.9, 15, 6, 35, 40, 1.5, 1, 0),
  P("kob", "Kobliha s marmeládou", "Pečivo", 12.9, 15, 6, 35, 40, 1.5, 1, 0),
  P("don", "Donut s polevou", "Pečivo", 19.9, 10, 4, 25, 30, 1, 1, 0),
  P("lou", "Loupák", "Pečivo", 6.9, 20, 8, 40, 60, 2, 1, 0),
  P("pre", "Preclík", "Pečivo", 9.9, 15, 6, 30, 40, 1.2, 1, 0),
  P("sat", "Šáteček tvarohový", "Pečivo", 14.9, 12, 5, 30, 30, 1, 1, 0),
  P("pbg", "Pizza bageta šunková", "Pečivo", 29.9, 10, 4, 20, 30, 0.8, 1, 0),
  P("muf", "Muffin borůvkový", "Pečivo", 19.9, 10, 4, 24, 30, 0.8, 2, 1),
  // ---------- Trvanlivé a koření ----------
  P("tes", "Těstoviny vřetena 500 g", "Trvanlivé a koření", 24.9, 30, 10, 50, 60, 1, 540, 400),
  P("spg", "Špagety 500 g", "Trvanlivé a koření", 24.9, 30, 10, 50, 60, 1.2, 540, 400),
  P("ryz", "Rýže dlouhozrnná 1 kg", "Trvanlivé a koření", 39.9, 25, 8, 40, 40, 0.8, 540, 400),
  P("mou", "Mouka hladká 1 kg", "Trvanlivé a koření", 19.9, 20, 8, 40, 50, 0.8, 365, 250),
  P("cuk", "Cukr krystal 1 kg", "Trvanlivé a koření", 24.9, 25, 8, 40, 50, 0.8, 999, 900),
  P("olj", "Olej slunečnicový 1 l", "Trvanlivé a koření", 44.9, 20, 6, 30, 40, 0.7, 365, 250),
  P("olv", "Olivový olej extra panenský 0,5 l", "Trvanlivé a koření", 149.9, 8, 3, 14, 10, 0.2, 540, 400),
  P("sul", "Sůl jodidovaná", "Trvanlivé a koření", 9.9, 20, 6, 30, 30, 0.3, 999, 900),
  P("pep", "Pepř černý mletý", "Trvanlivé a koření", 24.9, 3, 5, 20, 20, 0.2, 720, 500),
  P("pap2", "Paprika sladká mletá", "Trvanlivé a koření", 19.9, 12, 4, 20, 15, 0.2, 720, 500),
  P("kec", "Kečup jemný", "Trvanlivé a koření", 34.9, 15, 5, 25, 20, 0.5, 270, 200),
  P("hor", "Hořčice plnotučná", "Trvanlivé a koření", 19.9, 15, 5, 25, 20, 0.4, 270, 200),
  P("maj", "Majonéza 250 ml", "Trvanlivé a koření", 34.9, 12, 4, 20, 15, 0.4, 180, 120),
  P("rajp", "Rajčatový protlak 200 g", "Trvanlivé a koření", 14.9, 20, 6, 30, 30, 0.5, 720, 500),
  P("tun", "Tuňák ve vlastní šťávě", "Trvanlivé a koření", 39.9, 18, 6, 30, 30, 0.6, 999, 900),
  P("faz", "Fazole v tomatě", "Trvanlivé a koření", 24.9, 15, 5, 25, 20, 0.4, 720, 500),
  P("kuk", "Kukuřice sterilovaná", "Trvanlivé a koření", 22.9, 15, 5, 25, 20, 0.4, 720, 500),
  P("ovl", "Ovesné vločky 500 g", "Trvanlivé a koření", 22.9, 15, 5, 25, 25, 0.5, 365, 250),
  P("mus", "Müsli křupavé 500 g", "Trvanlivé a koření", 59.9, 10, 4, 20, 15, 0.4, 270, 180),
  P("med", "Med květový 500 g", "Trvanlivé a koření", 99.9, 8, 3, 14, 10, 0.2, 720, 600),
  P("dzm", "Džem jahodový", "Trvanlivé a koření", 39.9, 10, 4, 20, 15, 0.3, 365, 250),
  P("kav", "Káva mletá 250 g", "Trvanlivé a koření", 89.9, 15, 5, 25, 25, 0.6, 365, 250),
  P("kvz", "Káva zrnková 1 kg", "Trvanlivé a koření", 299.9, 6, 2, 10, 8, 0.2, 365, 250),
  P("caj", "Čaj černý 20 sáčků", "Trvanlivé a koření", 34.9, 12, 4, 20, 15, 0.3, 720, 500),
  // ---------- Sladké a slané ----------
  P("cok", "Čokoláda mléčná 100 g", "Sladké a slané", 29.9, 30, 10, 50, 40, 1.5, 270, 200),
  P("cko", "Čokoláda hořká 70 % 100 g", "Sladké a slané", 34.9, 15, 5, 30, 20, 0.6, 365, 250),
  P("tyc", "Čokoládová tyčinka", "Sladké a slané", 14.9, 30, 10, 50, 40, 1.5, 270, 200),
  P("bon", "Bonboniéra", "Sladké a slané", 99.9, 8, 3, 14, 10, 0.2, 365, 250),
  P("gum", "Gumoví medvídci 200 g", "Sladké a slané", 29.9, 15, 5, 25, 20, 0.6, 365, 250),
  P("sus", "Sušenky máslové", "Sladké a slané", 24.9, 22, 8, 40, 30, 1, 180, 150),
  P("opl", "Oplatky lískooříškové", "Sladké a slané", 19.9, 20, 6, 30, 25, 0.8, 270, 200),
  P("chi", "Chipsy solené", "Sladké a slané", 34.9, 5, 8, 35, 0, 1.2, 120, 90),
  P("chp", "Chipsy paprikové", "Sladké a slané", 34.9, 18, 6, 30, 25, 1, 120, 90),
  P("tyl", "Slané tyčinky 200 g", "Sladké a slané", 24.9, 15, 5, 25, 20, 0.6, 180, 120),
  P("ara", "Arašídy pražené solené", "Sladké a slané", 39.9, 12, 4, 20, 15, 0.4, 270, 200),
  P("orm", "Oříšková směs 200 g", "Sladké a slané", 69.9, 8, 3, 14, 10, 0.2, 270, 200),
  // ---------- Nápoje ----------
  P("min", "Minerální voda 1,5 l", "Nápoje", 12.9, 48, 20, 90, 120, 3, 365, 300),
  P("vnp", "Voda neperlivá 1,5 l", "Nápoje", 9.9, 40, 15, 80, 100, 2.5, 365, 300),
  P("col", "Cola 1,5 l", "Nápoje", 39.9, 30, 12, 60, 60, 2, 180, 150),
  P("lim", "Limonáda citron 1,5 l", "Nápoje", 24.9, 20, 8, 40, 40, 1, 180, 150),
  P("ice", "Ledový čaj broskev 1,5 l", "Nápoje", 29.9, 15, 6, 30, 30, 0.8, 180, 150),
  P("ene", "Energetický nápoj 250 ml", "Nápoje", 24.9, 24, 8, 48, 48, 1.5, 365, 250),
  P("piv", "Pivo světlé 0,5 l", "Nápoje", 19.9, 60, 24, 120, 150, 4, 180, 120),
  P("pvn", "Pivo nealkoholické 0,5 l", "Nápoje", 17.9, 24, 8, 48, 48, 1, 180, 120),
  P("vnc", "Víno červené suché 0,75 l", "Nápoje", 99.9, 12, 4, 24, 20, 0.6, 999, 900),
  P("vnb", "Víno bílé polosuché 0,75 l", "Nápoje", 99.9, 12, 4, 24, 20, 0.6, 999, 900),
  P("dzu", "Pomerančový džus 1 l", "Nápoje", 39.9, 0, 6, 24, 0, 0.8, 120, 90),
  P("dzj", "Jablečný džus 1 l", "Nápoje", 34.9, 15, 5, 24, 20, 0.6, 120, 90),
  // ---------- Drogerie ----------
  P("toa", "Toaletní papír 8 rolí", "Drogerie", 89.9, 14, 6, 24, 30, 0.5, 999, 900),
  P("kuc", "Kuchyňské utěrky 2 role", "Drogerie", 39.9, 12, 4, 20, 20, 0.4, 999, 900),
  P("kap", "Papírové kapesníky 10 bal.", "Drogerie", 29.9, 15, 5, 25, 25, 0.5, 999, 900),
  P("pra", "Prací gel 1,5 l", "Drogerie", 149.9, 8, 4, 14, 10, 0.2, 720, 500),
  P("avi", "Aviváž 1 l", "Drogerie", 79.9, 8, 3, 14, 10, 0.2, 720, 500),
  P("nad", "Prostředek na nádobí 500 ml", "Drogerie", 34.9, 12, 4, 20, 15, 0.4, 720, 500),
  P("tab", "Tablety do myčky 40 ks", "Drogerie", 159.9, 6, 2, 10, 8, 0.15, 720, 500),
  P("myd", "Tekuté mýdlo", "Drogerie", 39.9, 12, 4, 18, 15, 0.3, 720, 500),
  P("sam", "Šampon 400 ml", "Drogerie", 69.9, 10, 3, 16, 12, 0.3, 720, 500),
  P("spr", "Sprchový gel 250 ml", "Drogerie", 39.9, 12, 4, 20, 15, 0.4, 720, 500),
  P("zub", "Zubní pasta", "Drogerie", 34.9, 12, 4, 20, 15, 0.4, 720, 500),
  P("dez", "Deodorant sprej", "Drogerie", 59.9, 10, 3, 16, 12, 0.3, 720, 500),
  P("plk", "Pleny vel. 4", "Drogerie", 279.9, 4, 2, 8, 6, 0.1, 999, 900),
];

const isProduct = (x: unknown): x is Product => {
  const p = x as Partial<Product> | null;
  return !!p && typeof p.id === "string" && typeof p.shelf === "number" && typeof p.expires === "number" &&
    CATEGORIES.some((c) => c.name === p.category);
};

/* ---------- Objednávky zboží ---------- */
// Běžná objednávka: uzávěrka ve 22:00, závoz ráno v 6:00. Expres: do 2 hodin za příplatek.
const ORDER_CUTOFF_H = 22;
const DELIVERY_H = 6;
const EXPRESS_HOURS = 2;
const EXPRESS_SURCHARGE = 0.2; // +20 % z ceny zboží
const EXPRESS_MIN_FEE = 400; // minimální příplatek za expres
const OPEN_FROM = 8; // prodej běží v hodinách 8–21
const OPEN_TO = 21;
// Nejbližší běžný závoz pro objednávku odeslanou v herní hodině abs.
const nextDelivery = (abs: number) => {
  let t = Math.floor(abs / 24) * 24 + DELIVERY_H;
  while (t - (24 + DELIVERY_H - ORDER_CUTOFF_H) <= abs) t += 24;
  return t;
};
const inboundOf = (p: Product): Inbound[] =>
  p.inbound ?? (p.ordered > 0 && p.orderAt != null ? [{ qty: p.ordered, at: p.orderAt }] : []);
const withInbound = (p: Product, list: Inbound[]): Product => ({
  ...p, inbound: list, ordered: list.reduce((n, x) => n + x.qty, 0), orderAt: list.length ? Math.min(...list.map((x) => x.at)) : null,
});
// Kapacita skladu pro položku (čerstvé s krátkou trvanlivostí mají míň místa).
const whCap = (p: Product) => (p.shelfLife <= 7 && !isBake(p) ? p.max * 2 : p.max * 3);
// Objednává se po baleních / kartonech.
const packOf = (p: Product) => (p.max >= 150 ? 50 : p.max >= 60 ? 12 : p.max >= 24 ? 6 : 4);
const dailySales = (p: Product) => p.perHour * (OPEN_TO - OPEN_FROM + 1);
const openHoursBetween = (from: number, to: number) => {
  let n = 0;
  for (let t = from + 1; t <= to; t++) { const h = t % 24; if (h >= OPEN_FROM && h <= OPEN_TO) n++; }
  return n;
};
// Kolik kusů je k dispozici (regál bez prošlého + sklad).
const usableStock = (p: Product, day: number) => (p.expires < day ? 0 : p.shelf) + p.warehouse;
// Na kolik dní zásoba vydrží (regál + sklad + co je na cestě).
const daysLeft = (p: Product, day: number) => {
  const d = dailySales(p);
  return d > 0 ? (usableStock(p, day) + p.ordered) / d : 99;
};
// Doporučené množství: pokrýt prodej do dalšího závozu po tom nejbližším + minimum na regálu.
const recommendQty = (p: Product, abs: number, day: number) => {
  if (p.promo) return 0; // akční zboží posílá jen centrála
  const T = nextDelivery(abs);
  const hours = openHoursBetween(abs, T + 24);
  let demand = p.perHour * hours * 1.1 * seasonOrderFactor(day, p.category) + p.min;
  // Čerstvé zboží nemá smysl objednávat na déle, než vydrží.
  if (p.shelfLife <= 7 && !isBake(p)) demand = Math.min(demand, p.perHour * openHoursBetween(abs, T + p.shelfLife * 24) + p.min);
  const have = usableStock(p, day) + p.ordered;
  const room = Math.max(0, whCap(p) - p.warehouse - p.ordered);
  const need = Math.max(0, Math.min(room, demand - have));
  if (need <= 0) return 0;
  const pack = packOf(p);
  return Math.min(Math.floor(room / pack) * pack, Math.ceil(need / pack) * pack);
};
// Nákupní cena objednávky (přepočtená na celý sortiment prodejny).
const orderCost = (p: Product, qty: number) => qty * p.price * PURCHASE_RATIO * SORTIMENT_FACTOR;
const expressFee = (cost: number) => (cost > 0 ? Math.max(EXPRESS_MIN_FEE, cost * EXPRESS_SURCHARGE) : 0);
const hourLabel = (abs: number, today: number) => {
  const d = Math.floor(abs / 24) + 1;
  return `${d === today ? "dnes" : d === today + 1 ? "zítra" : `den ${d}`} ${pad(abs % 24)}:00`;
};

type Level = "expired" | "out" | "low" | "soon" | "ok";
const LEVELS: Record<Level, { label: string; icon: string; bg: string; fg: string; rank: number }> = {
  expired: { label: "Prošlé", icon: "!", bg: "#feeceb", fg: "#b42318", rank: 4 },
  out: { label: "Došlo", icon: "!", bg: "#ffeadb", fg: "#c4320a", rank: 3 },
  low: { label: "Dochází", icon: "!", bg: "#fff6d6", fg: "#a15c07", rank: 2 },
  soon: { label: "Brzy expiruje", icon: "◷", bg: "#e8efff", fg: "#2456b8", rank: 1 },
  ok: { label: "V pořádku", icon: "✓", bg: "#e8f7ed", fg: "#16743a", rank: 0 },
};

const levelOf = (p: Product, day: number): Level =>
  p.shelf > 0 && p.expires < day ? "expired"
    : p.shelf === 0 ? "out"
    : p.shelf <= p.min ? "low"
    : p.shelfLife <= 30 && p.expires - day <= 1 && !p.discount ? "soon"
    : "ok";

const worstLevel = (list: Product[], day: number): Level =>
  list.reduce<Level>((w, p) => (LEVELS[levelOf(p, day)].rank > LEVELS[w].rank ? levelOf(p, day) : w), "ok");

function LevelBadge({ level, text }: { level: Level; text?: string }) {
  const l = LEVELS[level];
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, background: l.bg, color: l.fg, padding: "3px 10px 3px 4px", borderRadius: 20, fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>
      <i style={{ display: "inline-flex", width: 16, height: 16, borderRadius: "50%", background: l.fg, color: "#ffffff", fontStyle: "normal", fontSize: 10, alignItems: "center", justifyContent: "center" }}>{l.icon}</i>
      {text ?? l.label}
    </span>
  );
}

// Doplnění regálu běží v reálném čase: startMs + durationMs (max. 5 minut, zkušení rychleji).
type StockTask = { id: string; productId: string; employeeId: string; doneAt: number; startMs?: number; durationMs?: number };
const RESTOCK_MAX_S = 300;
const devOffset = () => {
  try { return Number(localStorage.getItem("sms-dev-offset") || 0) || 0; } catch { return 0; }
};
// Jak dlouho mu doplnění trvá (v sekundách): vedení a zkušení skladníci rychleji, nováčci až 5 minut.
// Pečení z polotovaru trvá déle než doplnění; pekař to zvládne nejrychleji.
const BAKE_MIN_S = 150;
// Do pekárny (pec + kynárna) se najednou vejdou 4 druhy pečiva – jeden pekař je může péct všechny naráz.
const OVEN_SLOTS = 4;
function restockSeconds(e: Employee | undefined, st: EmpStats | undefined, day: number, bake = false) {
  if (!e) return RESTOCK_MAX_S;
  if (bake) {
    let b = e.position === "Pekař" ? 0.55 : 1;
    const pk = e.skills?.pekarna;
    if (pk) b *= [1, 1, 0.95, 0.85, 0.75, 0.65][pk] ?? 1;
    if (e.performance >= 90) b *= 0.9;
    b *= 1 - 0.1 * lvlOf(e.id, "Pekárna"); // školení Pekárna
    return Math.round(Math.max(BAKE_MIN_S, Math.min(RESTOCK_MAX_S, RESTOCK_MAX_S * b)));
  }
  let f = 1;
  if (isManagement(e.id) || e.role) f *= 0.45; // vedoucí, zástupci, manažeři
  const sk = e.skills?.sklad;
  if (sk) f *= [1, 1, 0.95, 0.85, 0.7, 0.55][sk] ?? 1; // schopnost „Sklad a doplňování“ z životopisu
  if (e.position === "Krabicování / doplňování" || e.position === "Skladník") f *= 0.85; // je na to zaučený
  f *= 1 - 0.1 * lvlOf(e.id, "Krabicování"); // školení Krabicování
  if (day - (e.hiredDay ?? 1) >= 30) f *= 0.9; // déle ve firmě
  if ((st?.tasks ?? 0) >= 20) f *= 0.9; // má už hodně za sebou
  if (e.performance >= 90) f *= 0.9;
  else if (e.performance < 65) f *= 1.1;
  return Math.round(Math.max(45, Math.min(RESTOCK_MAX_S, RESTOCK_MAX_S * f)));
}
const mmss = (ms: number) => {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(sec / 60)}:${pad(sec % 60)}`;
};

// Lišta s odpočtem doplňování (obnovuje se každou sekundu).
function RestockBar({ task, name }: { task: StockTask; name: string }) {
  return <TimeBar startMs={task.startMs ?? 0} durationMs={task.durationMs ?? RESTOCK_MAX_S * 1000} name={name} />;
}
function TimeBar({ startMs, durationMs, name }: { startMs: number; durationMs: number; name: string }) {
  const start = startMs;
  const dur = durationMs;
  const [now, setNow] = useState(start);
  useEffect(() => {
    const read = () => setNow(Date.now() + devOffset());
    read();
    const id = window.setInterval(read, 1000);
    return () => window.clearInterval(id);
  }, []);
  const pct = Math.min(100, Math.max(0, Math.round(((now - start) / dur) * 100)));
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 180 }}>
      <span className="muted-text">{name} · {now >= start + dur ? "dokončuje…" : `zbývá ${mmss(start + dur - now)}`}</span>
      <span className="performance" style={{ flex: 1, minWidth: 70 }}>
        <span className="performance-track" style={{ display: "block" }}><span style={{ width: `${pct}%` }} /></span>
      </span>
    </span>
  );
}

type StockActions = {
  writeOff: (id: string) => void;
  order: (id: string) => void;
  placeOrder: (lines: { id: string; qty: number }[], express: boolean) => void;
  writeOffCustom: (id: string, qty: number, reason: WoReason, note?: string) => void;
  bakeBatch: (ids: string[], workerId: string) => void;
  restock: (id: string, workerId?: string) => void;
  restockLow: () => void;
  discount: (id: string, pct?: number) => void; // pct 0 = zrušit slevu
  workersFor: (id: string) => WorkerOption[];
};
// Kdo může jít doplňovat: lidé na směně; hlavní pokladník je zamčený (je na pokladně).
type WorkerOption = { id: string; label: string; seconds: number; disabled: boolean; reason?: string };

function StockButtons({ p, day, tasks, employees, actions }: {
  p: Product;
  day: number;
  tasks: StockTask[];
  employees: Employee[];
  actions: StockActions;
}) {
  const level = levelOf(p, day);
  const task = tasks.find((t) => t.productId === p.id);
  const worker = task ? employees.find((e) => e.id === task.employeeId)?.name : null;
  const canOrder = whCap(p) - p.warehouse - p.ordered > 0 && daysLeft(p, day) < 2;
  const [picking, setPicking] = useState(false);
  const [who, setWho] = useState("");
  const [disc, setDisc] = useState<string | null>(null); // otevřené nastavení slevy – co manažer napsal do políčka (%)
  const [wo, setWo] = useState<{ qty: number; reason: WoReason; note: string } | null>(null);
  const options = picking ? actions.workersFor(p.id) : [];
  const usable = options.filter((o) => !o.disabled);
  const chosen = usable.find((o) => o.id === who) ?? usable[0];
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      {level === "expired" && <button className="dismiss-button" onClick={() => actions.writeOff(p.id)}>Odepsat</button>}
      {(level === "out" || level === "low") && p.warehouse > 0 && !task && !picking && (
        <button className="start-button" onClick={() => setPicking(true)}>{isBake(p) ? "Poslat upéct" : "Poslat doplnit"}</button>
      )}
      {picking && !task && (
        <>
          <select className="assign-select" value={chosen?.id ?? ""} onChange={(e) => setWho(e.target.value)} style={{ maxWidth: 320 }}>
            {usable.length === 0 && <option value="">Nikdo volný na směně</option>}
            {options.map((o) => (
              <option key={o.id} value={o.id} disabled={o.disabled}>
                {o.label}{o.disabled ? ` – ${o.reason}` : ` · cca ${mmss(o.seconds * 1000)}`}
              </option>
            ))}
          </select>
          <button className="start-button" disabled={!chosen} onClick={() => { if (chosen) { actions.restock(p.id, chosen.id); setPicking(false); } }}>Poslat</button>
          <button className="skip-button" onClick={() => setPicking(false)}>×</button>
        </>
      )}
      {disc === null && p.shelf > 0 && level !== "expired" && (
        <button className={p.discount ? "start-button" : "skip-button"} title="Nastavit slevu v %"
          onClick={() => setDisc(p.discount ? String(discPct(p)) : "")}>
          {p.discount ? `Sleva −${discPct(p)} % ✎` : level === "soon" ? "% Zlevnit (končí)" : "% Zlevnit"}
        </button>
      )}
      {disc !== null && (() => {
        const raw = disc.replace(",", ".").trim();
        const num = Number(raw);
        const valid = raw !== "" && Number.isFinite(num) && num >= 0 && num <= 90;
        const v = valid ? Math.round(num) : 0;
        const price = p.price * (1 - v / 100);
        const margin = price - p.price * PURCHASE_RATIO;
        const apply = () => { if (valid) { actions.discount(p.id, v); setDisc(null); } };
        return (
          <div className="wo-form" style={{ flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#344054" }}>Sleva</span>
            <input autoFocus inputMode="numeric" placeholder="např. 25" value={disc} style={{ width: 80 }} title="Napiš, o kolik % zlevnit (0–90)"
              onChange={(e) => setDisc(e.target.value.replace(/[^\d.,]/g, ""))}
              onKeyDown={(e) => { if (e.key === "Enter") apply(); if (e.key === "Escape") setDisc(null); }} />
            <span style={{ fontSize: 12 }}>%</span>
            <button className="start-button" disabled={!valid} onClick={apply}>{valid && v === 0 ? "Bez slevy" : valid ? `Zlevnit −${v} %` : "Zlevnit"}</button>
            {p.discount && <button className="dismiss-button" onClick={() => { actions.discount(p.id, 0); setDisc(null); }}>Zrušit slevu</button>}
            <button className="skip-button" onClick={() => setDisc(null)}>×</button>
            <span style={{ fontSize: 12, color: "#475467", flexBasis: "100%" }}>
              {raw === "" ? "Napiš, o kolik procent chceš zboží zlevnit (0–90 %), a potvrď Enterem."
                : !valid ? <span style={{ color: "#b42318" }}>Zadej číslo od 0 do 90.</span>
                : <>
                    {money2(p.price)} → <strong>{money2(price)}</strong> · prodej cca <strong>{discBoost(v).toFixed(1)}×</strong> víc
                    {" · "}
                    <span style={{ color: margin < 0 ? "#b42318" : "#067647", fontWeight: 600 }}>
                      {margin < 0 ? `prodáváš pod nákupní cenou (−${money2(-margin)} / ks)` : `zisk ${money2(margin)} / ks`}
                    </span>
                    {margin < 0 && level !== "soon" && " – vyplatí se hlavně u zboží, které by jinak prošlo"}
                  </>}
            </span>
          </div>
        );
      })()}
      {canOrder && (level !== "ok" || p.warehouse < p.min) && (
        <button className="skip-button" onClick={() => actions.order(p.id)} title="Objedná doporučené množství na nejbližší ranní závoz">Objednat</button>
      )}
      {!wo && p.shelf + p.warehouse > 0 && (
        <button className="skip-button" title="Odepsat poškozené, zkažené, vrácené… s důvodem" onClick={() => setWo({ qty: 1, reason: level === "expired" ? "Prošlé" : "Poškozené", note: "" })}>✕ Odpis</button>
      )}
      {wo && (
        <div className="wo-form">
          <input type="number" min={1} max={p.shelf + p.warehouse} value={wo.qty} onChange={(e) => setWo({ ...wo, qty: Number(e.target.value) || 0 })} title="Kusů" />
          <select value={wo.reason} onChange={(e) => setWo({ ...wo, reason: e.target.value as WoReason })}>
            {WO_REASONS.map((r) => <option key={r}>{r}</option>)}
          </select>
          <input placeholder="Poznámka (nepovinné)" value={wo.note} onChange={(e) => setWo({ ...wo, note: e.target.value })} style={{ width: 150 }} />
          <button className="dismiss-button" disabled={wo.qty < 1} onClick={() => { actions.writeOffCustom(p.id, wo.qty, wo.reason, wo.note); setWo(null); }}>Odepsat</button>
          <button className="skip-button" onClick={() => setWo(null)}>×</button>
        </div>
      )}
      {task && <RestockBar task={task} name={isBake(p) ? `Peče ${worker ?? ""} ◐` : `Doplňuje ${worker ?? ""}`} />}
      {p.ordered > 0 && <span className="muted-text">Na cestě {p.ordered} ks{inboundOf(p).some((x) => x.express) ? " ⚡" : ""}</span>}
    </div>
  );
}

/* ---------- Odpisy zboží: evidence + tiskový protokol ---------- */
const WO_REASONS = ["Prošlé", "Poškozené", "Zkažené / plíseň", "Vrácené zákazníkem", "Manko / krádež", "Chyba dodávky", "Jiné"] as const;
type WoReason = (typeof WO_REASONS)[number];
const WO_TONE: Record<WoReason, string> = {
  "Prošlé": "#b42318", "Poškozené": "#c4320a", "Zkažené / plíseň": "#7a5af8", "Vrácené zákazníkem": "#0e7090",
  "Manko / krádež": "#344054", "Chyba dodávky": "#b54708", "Jiné": "#667085",
};
type WriteOffRec = {
  id: string; day: number; time: string; productId: string; name: string; category: Category;
  qty: number; unit: number; value: number; storeValue: number; reason: WoReason; by: string; note?: string;
};
const isWriteOffs = (x: unknown) => Array.isArray(x) && x.every((w) => w && typeof w.id === "string" && typeof w.qty === "number");
// Záznam odpisu: hodnota v nákupních cenách (za kus) + přepočet na celou prodejnu (jako ve Financích).
const woRecord = (p: Product, qty: number, reason: WoReason, by: string, day: number, time: string, note?: string): WriteOffRec => {
  const unit = Math.round(p.price * PURCHASE_RATIO * 100) / 100;
  return {
    id: crypto.randomUUID(), day, time, productId: p.id, name: p.name, category: p.category, qty, unit,
    value: Math.round(unit * qty * 100) / 100, storeValue: Math.round(qty * p.price * PURCHASE_RATIO * SORTIMENT_FACTOR), reason, by, note,
  };
};
const czk2 = (n: number) => new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

const WO_CSS = `
.wo { margin-top: 14px; display: grid; gap: 14px; }
.wo-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
.wo-kpi { background: #fff; border: 1px solid #e7ebf2; border-radius: 16px; padding: 14px 16px; }
.wo-kpi span { font-size: 12px; color: #667085; font-weight: 600; }
.wo-kpi strong { display: block; font-size: 21px; color: #101828; margin: 3px 0 2px; }
.wo-kpi small { font-size: 12px; color: #667085; }
.wo-card { background: #fff; border: 1px solid #e7ebf2; border-radius: 18px; padding: 16px 18px; }
.wo-tools { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; }
.wo-tools .grow { flex: 1; }
.wo-seg { display: inline-flex; border: 1px solid #d0d5dd; border-radius: 10px; overflow: hidden; }
.wo-seg button { border: 0; background: #fff; padding: 7px 12px; font: inherit; font-size: 13px; font-weight: 700; color: #475467; cursor: pointer; border-right: 1px solid #eaecf0; }
.wo-seg button:last-child { border-right: 0; }
.wo-seg button.on { background: #101828; color: #fff; }
.wo-tools select { font: inherit; font-size: 13px; border: 1px solid #d0d5dd; border-radius: 10px; padding: 7px 10px; background: #fff; }
.wo-btn { border: 1px solid #101828; background: #101828; color: #fff; border-radius: 10px; padding: 8px 14px; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; }
.wo-bars { display: grid; gap: 6px; margin-bottom: 14px; }
.wo-bar { display: grid; grid-template-columns: 150px 1fr 110px; gap: 10px; align-items: center; font-size: 12px; color: #344054; }
.wo-bar .t { height: 8px; border-radius: 8px; background: #f2f4f7; overflow: hidden; }
.wo-bar .t i { display: block; height: 100%; border-radius: 8px; }
.wo-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.wo-table th { text-align: left; font-size: 11px; color: #667085; text-transform: uppercase; letter-spacing: .05em; padding: 6px 8px; border-bottom: 1px solid #e7ebf2; white-space: nowrap; }
.wo-table td { padding: 8px; border-bottom: 1px solid #f2f4f7; vertical-align: top; }
.wo-reason { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; white-space: nowrap; }
.wo-reason i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.wo-form { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; background: #fff8f6; border: 1px solid #fecdca; border-radius: 12px; padding: 8px; }
.wo-form input, .wo-form select { font: inherit; font-size: 12px; border: 1px solid #d0d5dd; border-radius: 8px; padding: 5px 8px; background: #fff; }
.wo-form input[type=number] { width: 70px; }

.wop { position: fixed; inset: 0; z-index: 9999; background: #eef1f5; overflow: auto; font-family: "Segoe UI", Arial, sans-serif; color: #111827; }
.wop-toolbar { position: sticky; top: 0; z-index: 2; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 12px 20px; background: #101828; color: #fff; }
.wop-toolbar strong { font-size: 15px; margin-right: auto; }
.wop-toolbar button { font: inherit; font-size: 13px; font-weight: 700; border-radius: 9px; padding: 7px 14px; border: 1px solid rgba(255,255,255,.25); background: transparent; color: #fff; cursor: pointer; }
.wop-toolbar button.go { background: #2563eb; border-color: #2563eb; }
.wop-sheet { width: 190mm; min-height: 270mm; margin: 18px auto; background: #fff; padding: 12mm 12mm 14mm; box-shadow: 0 6px 24px rgba(16,24,40,.12); box-sizing: border-box; font-size: 10px; }
.wop-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10mm; }
.wop-brand { display: flex; gap: 10px; align-items: center; }
.wop-logo { width: 13mm; height: 13mm; border-radius: 3mm; background: #111827; color: #fff; display: grid; place-items: center; font-weight: 900; font-size: 15px; letter-spacing: -.02em; }
.wop-brand b { display: block; font-size: 12px; }
.wop-brand small { color: #4b5563; font-size: 9.5px; }
.wop-doc { text-align: right; }
.wop-doc h1 { margin: 0; font-size: 19px; letter-spacing: .01em; text-transform: uppercase; }
.wop-doc div { color: #4b5563; margin-top: 2px; }
.wop-doc b { color: #111827; }
.wop-meta { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #111827; margin-top: 6mm; }
.wop-meta div { padding: 2.2mm 3mm; border-right: 1px solid #d1d5db; }
.wop-meta div:last-child { border-right: 0; }
.wop-meta span { display: block; font-size: 8px; text-transform: uppercase; letter-spacing: .08em; color: #6b7280; }
.wop-meta b { font-size: 11px; }
.wop h2 { font-size: 10.5px; text-transform: uppercase; letter-spacing: .1em; margin: 6mm 0 2mm; padding-bottom: 1.2mm; border-bottom: 1.5px solid #111827; }
.wop table { width: 100%; border-collapse: collapse; }
.wop th { background: #f3f4f6; text-align: left; font-size: 8.5px; text-transform: uppercase; letter-spacing: .05em; padding: 1.8mm 2mm; border-bottom: 1px solid #111827; }
.wop td { padding: 1.6mm 2mm; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
.wop td.r, .wop th.r { text-align: right; white-space: nowrap; }
.wop tr.sum td { border-top: 1.5px solid #111827; border-bottom: 0; font-weight: 800; background: #f9fafb; }
.wop .rs { display: inline-block; padding: 0 1.6mm; border-radius: 1mm; font-weight: 700; font-size: 8.5px; border: 1px solid currentColor; white-space: nowrap; }
.wop .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; }
.wop .note { margin-top: 4mm; font-size: 9px; color: #374151; line-height: 1.5; border-left: 2px solid #111827; padding-left: 3mm; }
.wop .sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8mm; margin-top: 14mm; }
.wop .sign div { border-top: 1px solid #111827; padding-top: 1.5mm; font-size: 9px; color: #374151; }
.wop .sign b { display: block; color: #111827; font-size: 9.5px; }
.wop .foot { margin-top: 8mm; display: flex; justify-content: space-between; font-size: 8px; color: #9ca3af; border-top: 1px solid #e5e7eb; padding-top: 2mm; }
.wop .empty { text-align: center; color: #6b7280; padding: 10mm; border: 1px dashed #d1d5db; }
@media print {
  @page { size: A4 portrait; margin: 8mm; }
  body > *:not(.wop) { display: none !important; }
  html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
  .wop { position: static; background: #fff; overflow: visible; }
  .wop-toolbar { display: none !important; }
  .wop-sheet { box-shadow: none; margin: 0; width: auto; min-height: 0; padding: 0; }
  .wop th, .wop tr.sum td, .wop-logo, .wop .rs { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .wop tr { break-inside: avoid; }
}
`;

type WoPeriod = "today" | "yesterday" | "week" | "month" | "all";
const WO_PERIODS: { key: WoPeriod; label: string }[] = [
  { key: "today", label: "Dnes" }, { key: "yesterday", label: "Včera" }, { key: "week", label: "7 dní" }, { key: "month", label: "30 dní" }, { key: "all", label: "Vše" },
];
const woRange = (k: WoPeriod, day: number): [number, number] =>
  k === "today" ? [day, day] : k === "yesterday" ? [Math.max(1, day - 1), Math.max(1, day - 1)] : k === "week" ? [Math.max(1, day - 6), day] : k === "month" ? [Math.max(1, day - 29), day] : [1, day];

function WriteOffPanel({ list, day, dateOf, clock }: { list: WriteOffRec[]; day: number; dateOf: (d: number) => string; clock: string }) {
  const [period, setPeriod] = useState<WoPeriod>("week");
  const [reason, setReason] = useState<WoReason | "Vše">("Vše");
  const [cat, setCat] = useState<Category | "Vše">("Vše");
  const [printing, setPrinting] = useState(false);
  const [from, to] = woRange(period, day);
  const rows = list
    .filter((w) => w.day >= from && w.day <= to)
    .filter((w) => reason === "Vše" || w.reason === reason)
    .filter((w) => cat === "Vše" || w.category === cat)
    .sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));
  const sum = (l: WriteOffRec[]) => l.reduce((n, w) => n + w.value, 0);
  const byReason = WO_REASONS.map((r) => ({ r, l: rows.filter((w) => w.reason === r) })).filter((x) => x.l.length);
  const maxR = Math.max(1, ...byReason.map((x) => sum(x.l)));
  const top = [...byReason].sort((a, b) => sum(b.l) - sum(a.l))[0];
  const items = new Set(rows.map((w) => w.productId)).size;

  return (
    <div className="wo">
      <style>{WO_CSS}</style>
      <div className="wo-kpis">
        <div className="wo-kpi"><span>Odepsáno za období</span><strong>{czk2(sum(rows))}</strong><small>v nákupních cenách</small></div>
        <div className="wo-kpi"><span>Záznamů / kusů</span><strong>{rows.length} / {rows.reduce((n, w) => n + w.qty, 0)} ks</strong><small>{items} různých položek</small></div>
        <div className="wo-kpi"><span>Nejčastější důvod</span><strong style={{ color: top ? WO_TONE[top.r] : undefined }}>{top ? top.r : "–"}</strong><small>{top ? `${Math.round((sum(top.l) / Math.max(1, sum(rows))) * 100)} % hodnoty` : "žádné odpisy"}</small></div>
        <div className="wo-kpi"><span>Dopad na hospodaření</span><strong>{money(rows.reduce((n, w) => n + w.storeValue, 0))}</strong><small>přepočet na celou prodejnu (jako ve Financích)</small></div>
      </div>

      <div className="wo-card">
        <div className="wo-tools">
          <span className="wo-seg">{WO_PERIODS.map((p) => <button key={p.key} className={period === p.key ? "on" : ""} onClick={() => setPeriod(p.key)}>{p.label}</button>)}</span>
          <select value={reason} onChange={(e) => setReason(e.target.value as WoReason | "Vše")}>
            <option value="Vše">Všechny důvody</option>
            {WO_REASONS.map((r) => <option key={r}>{r}</option>)}
          </select>
          <select value={cat} onChange={(e) => setCat(e.target.value as Category | "Vše")}>
            <option value="Vše">Všechny kategorie</option>
            {CATEGORIES.map((c) => <option key={c.name}>{c.name}</option>)}
          </select>
          <span className="grow" />
          <button className="wo-btn" onClick={() => setPrinting(true)}>🖨 Tisk protokolu</button>
        </div>

        {byReason.length > 0 && (
          <div className="wo-bars">
            {byReason.map(({ r, l }) => (
              <div key={r} className="wo-bar">
                <span className="wo-reason"><i style={{ background: WO_TONE[r] }} />{r}</span>
                <span className="t"><i style={{ width: `${(sum(l) / maxR) * 100}%`, background: WO_TONE[r] }} /></span>
                <span style={{ textAlign: "right", fontWeight: 700 }}>{czk2(sum(l))} · {l.length}×</span>
              </div>
            ))}
          </div>
        )}

        {rows.length === 0 ? (
          <div className="empty-employees">Za vybrané období nejsou žádné odpisy.</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="wo-table">
              <thead><tr><th>Datum</th><th>Zboží</th><th>Množství</th><th>Hodnota</th><th>Důvod</th><th>Odepsal(a)</th><th>Poznámka</th></tr></thead>
              <tbody>
                {[...rows].reverse().map((w) => (
                  <tr key={w.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{dateOf(w.day)} · {w.time}</td>
                    <td><strong>{w.name}</strong><div style={{ fontSize: 11, color: "#98a2b3" }}>{w.category}</div></td>
                    <td>{w.qty} ks</td>
                    <td style={{ whiteSpace: "nowrap" }}>{czk2(w.value)}</td>
                    <td><span className="wo-reason" style={{ color: WO_TONE[w.reason] }}><i style={{ background: WO_TONE[w.reason] }} />{w.reason}</span></td>
                    <td>{w.by}</td>
                    <td style={{ color: "#667085" }}>{w.note ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {printing && <WriteOffPrint rows={rows} from={from} to={to} day={day} clock={clock} dateOf={dateOf}
        filter={[reason !== "Vše" ? `důvod: ${reason}` : "", cat !== "Vše" ? `kategorie: ${cat}` : ""].filter(Boolean).join(" · ")}
        onClose={() => setPrinting(false)} />}
    </div>
  );
}

function WriteOffPrint({ rows, from, to, day, clock, dateOf, filter, onClose }: {
  rows: WriteOffRec[]; from: number; to: number; day: number; clock: string; dateOf: (d: number) => string; filter: string; onClose: () => void;
}) {
  if (typeof document === "undefined") return null;
  const sum = (l: WriteOffRec[]) => l.reduce((n, w) => n + w.value, 0);
  const qty = (l: WriteOffRec[]) => l.reduce((n, w) => n + w.qty, 0);
  const docNo = `ODP/${String(to).padStart(4, "0")}/${String(rows.length).padStart(3, "0")}`;
  const byReason = WO_REASONS.map((r) => ({ r, l: rows.filter((w) => w.reason === r) })).filter((x) => x.l.length);
  const byCat = CATEGORIES.map((c) => ({ c: c.name, l: rows.filter((w) => w.category === c.name) })).filter((x) => x.l.length);
  const period = from === to ? dateOf(from) : `${dateOf(from)} – ${dateOf(to)}`;
  return createPortal(
    <div className="wop">
      <style>{WO_CSS}</style>
      <div className="wop-toolbar">
        <strong>🖨 Protokol o odpisu zboží · {period}</strong>
        <button className="go" onClick={() => window.print()}>Tisknout</button>
        <button onClick={onClose}>Zavřít</button>
      </div>
      <div className="wop-sheet">
        <div className="wop-top">
          <div className="wop-brand">
            <div className="wop-logo">SM</div>
            <div><b>Prodejna {MY_STORE}</b><small>České Budějovice · vedoucí prodejny Matyáš Tibitanzl</small></div>
          </div>
          <div className="wop-doc">
            <h1>Protokol o odpisu zboží</h1>
            <div>Číslo dokladu <b>{docNo}</b></div>
            <div>Vystaveno {dateOf(day)} v {clock}</div>
          </div>
        </div>

        <div className="wop-meta">
          <div><span>Období</span><b>{period}</b></div>
          <div><span>Počet záznamů</span><b>{rows.length}</b></div>
          <div><span>Odepsáno kusů</span><b>{qty(rows)} ks</b></div>
          <div><span>Celková hodnota</span><b>{czk2(sum(rows))}</b></div>
        </div>
        {filter && <div style={{ marginTop: "2mm", color: "#4b5563" }}>Výběr: {filter}</div>}

        <h2>Soupis odepsaného zboží</h2>
        {rows.length === 0 ? <div className="empty">V daném období nebylo odepsáno žádné zboží.</div> : (
          <table>
            <thead><tr><th style={{ width: "7mm" }}>Č.</th><th style={{ width: "20mm" }}>Datum</th><th>Zboží</th><th className="r">Množ.</th><th className="r">Nák. cena / ks</th><th className="r">Hodnota</th><th>Důvod</th><th>Odepsal(a)</th></tr></thead>
            <tbody>
              {rows.map((w, i) => (
                <tr key={w.id}>
                  <td>{i + 1}</td>
                  <td>{dateOf(w.day)}<div style={{ color: "#6b7280" }}>{w.time}</div></td>
                  <td><b>{w.name}</b><div style={{ color: "#6b7280" }}>{w.category}{w.note ? ` · ${w.note}` : ""}</div></td>
                  <td className="r">{w.qty} ks</td>
                  <td className="r">{czk2(w.unit)}</td>
                  <td className="r"><b>{czk2(w.value)}</b></td>
                  <td><span className="rs" style={{ color: WO_TONE[w.reason] }}>{w.reason}</span></td>
                  <td>{w.by}</td>
                </tr>
              ))}
              <tr className="sum"><td colSpan={3}>Celkem</td><td className="r">{qty(rows)} ks</td><td /><td className="r">{czk2(sum(rows))}</td><td colSpan={2} /></tr>
            </tbody>
          </table>
        )}

        {rows.length > 0 && (
          <div className="two">
            <div>
              <h2>Souhrn podle důvodu</h2>
              <table>
                <thead><tr><th>Důvod</th><th className="r">Záznamů</th><th className="r">Kusů</th><th className="r">Hodnota</th><th className="r">Podíl</th></tr></thead>
                <tbody>
                  {byReason.map(({ r, l }) => (
                    <tr key={r}><td><span className="rs" style={{ color: WO_TONE[r] }}>{r}</span></td><td className="r">{l.length}</td><td className="r">{qty(l)}</td><td className="r">{czk2(sum(l))}</td><td className="r">{Math.round((sum(l) / Math.max(0.01, sum(rows))) * 100)} %</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h2>Souhrn podle kategorie</h2>
              <table>
                <thead><tr><th>Kategorie</th><th className="r">Kusů</th><th className="r">Hodnota</th></tr></thead>
                <tbody>
                  {byCat.map(({ c, l }) => <tr key={c}><td>{c}</td><td className="r">{qty(l)}</td><td className="r">{czk2(sum(l))}</td></tr>)}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="note">
          Zboží uvedené v protokolu bylo vyřazeno z prodeje a fyzicky zlikvidováno, případně vráceno dodavateli dle platných postupů.
          Hodnoty jsou uvedeny v nákupních cenách. V hospodaření prodejny (přepočet na celý sortiment) odpovídají částce {money(rows.reduce((n, w) => n + w.storeValue, 0))}.
          {rows.some((w) => w.category === "MASO" || w.category === "MOPRO") ? " Potraviny živočišného původu byly předány k likvidaci jako vedlejší produkty živočišného původu." : ""}
        </div>

        <div className="sign">
          <div><b>Vyhotovil(a)</b>jméno, podpis</div>
          <div><b>Kontroloval(a) – vedoucí směny</b>jméno, podpis</div>
          <div><b>Schválil – vedoucí prodejny</b>Matyáš Tibitanzl</div>
        </div>
        <div className="foot"><span>{docNo} · {MY_STORE}</span><span>Store Manager Simulator · interní doklad</span></div>
      </div>
    </div>,
    document.body,
  );
}

/* ---------- Reporty úseků: vedoucí posílají denně před zavíračkou + na vyžádání ---------- */
const REPORT_HOUR = 20; // denní report chodí ve 20:00 (hodinu před zavíračkou)
type ReportItem = { name: string; category: Category; level: Level; shelf: number; max: number; warehouse: number; left: number | null; action: string };
type ReportRec = {
  id: string; leaderId: string; author: string; role: string; onBehalf?: string; resort: string; categories: Category[];
  day: number; time: string; abs: number; kind: "Denní" | "Na vyžádání"; note?: string;
  total: number; ok: number; low: number; out: number; expired: number; soon: number;
  score: number; rating: string; stockValue: number;
  woToday: { count: number; qty: number; value: number }; woWeek: { count: number; qty: number; value: number; reasons: { r: string; v: number }[] };
  items: ReportItem[]; good: string[]; bad: string[]; tasks: string[]; comment: string;
  tech?: string[];
};
type ReportReq = { id: string; leaderIds: string[]; dueAbs: number; note: string; createdAbs: number; done: string[] };
const isReports = (x: unknown) => Array.isArray(x) && x.every((r) => r && typeof r.id === "string" && typeof r.leaderId === "string");
const isReportReqs = (x: unknown) => Array.isArray(x) && x.every((r) => r && typeof r.id === "string" && Array.isArray(r.leaderIds));
const ratingOf = (s: number) => (s >= 90 ? "Výborná" : s >= 75 ? "Dobrá" : s >= 55 ? "Dostatečná" : "Nevyhovující");
// Pod 85 % svítí report červeně.
const REPORT_RED = 85;
const ratingTone = (s: number) => (s < REPORT_RED ? "#b42318" : s >= 90 ? "#067647" : "#2e7d32");

function makeReport(l: Leader, author: Employee | undefined, onBehalf: string | undefined, products: Product[], wos: WriteOffRec[],
  day: number, abs: number, kind: ReportRec["kind"], note: string | undefined, extra: { techMails: string[]; coverage: string; tasksOpen: number }): ReportRec {
  const time = `${pad(abs % 24)}:00`;
  const mine = l.areas.length ? products.filter((p) => l.areas.includes(p.category)) : [];
  const lv = (p: Product) => levelOf(p, day);
  const cnt = (x: Level) => mine.filter((p) => lv(p) === x).length;
  const total = mine.length;
  const penalty = mine.reduce((n, p) => n + ({ expired: 14, out: 8, low: 4, soon: 2, ok: 0 } as Record<Level, number>)[lv(p)], 0);
  const score = total ? Math.max(0, Math.min(100, Math.round(100 - (penalty / total) * 6))) : 100;
  const myWo = wos.filter((w) => l.areas.includes(w.category));
  const sum = (list: WriteOffRec[]) => ({ count: list.length, qty: list.reduce((n, w) => n + w.qty, 0), value: Math.round(list.reduce((n, w) => n + w.value, 0) * 100) / 100 });
  const week = myWo.filter((w) => w.day > day - 7);
  const reasons = WO_REASONS.map((r) => ({ r, v: Math.round(week.filter((w) => w.reason === r).reduce((n, w) => n + w.value, 0) * 100) / 100 })).filter((x) => x.v > 0);
  const actionOf = (p: Product): string => {
    const x = lv(p);
    if (x === "expired") return "Ihned vyřadit a odepsat (Prošlé)";
    if (x === "out") return p.warehouse > 0 ? (isBake(p) ? "Upéct z polotovaru" : "Doplnit ze skladu") : `Objednat ${recommendQty(p, abs, day) || packOf(p)} ks${p.ordered ? " (už je na cestě)" : ""}`;
    if (x === "low") return p.warehouse > 0 ? (isBake(p) ? "Dopéct" : "Doplnit ze skladu") : "Objednat na ranní závoz";
    if (x === "soon") return "Zlevnit (třeba −30 %) / prodat přednostně";
    return "";
  };
  const items: ReportItem[] = mine.filter((p) => lv(p) !== "ok")
    .sort((a, b) => LEVELS[lv(b)].rank - LEVELS[lv(a)].rank)
    .map((p) => ({ name: p.name, category: p.category, level: lv(p), shelf: p.shelf, max: p.max, warehouse: p.warehouse,
      left: p.shelfLife > 60 || p.shelf === 0 ? null : p.expires - day, action: actionOf(p) }));
  const s = (n: number) => seed(`${l.id}-${day}-${abs}`, n);
  const pickS = (list: string[], n: number) => list[Math.floor(s(n) * list.length) % list.length];
  const good: string[] = [];
  const bad: string[] = [];
  const tasks: string[] = [];
  const ok = cnt("ok");
  if (total) {
    if (ok / total >= 0.85) good.push(`Většina sortimentu je v pořádku (${ok} z ${total} položek).`);
    if (!cnt("expired")) good.push("V regálech není žádné zboží po datu spotřeby.");
    if (!cnt("out")) good.push("Žádné prázdné místo v regálu.");
    const full = mine.filter((p) => p.shelf >= p.max * 0.8).length;
    if (full / total >= 0.6) good.push(`Regály jsou dobře doplněné (${full} položek nad 80 % kapacity).`);
    if (sum(myWo.filter((w) => w.day === day)).value === 0) good.push("Dnes bez odpisů.");
    if (cnt("expired")) bad.push(`${cnt("expired")}× zboží po datu spotřeby v regálu (${mine.filter((p) => lv(p) === "expired").slice(0, 3).map((p) => p.name).join(", ")}).`);
    if (cnt("out")) bad.push(`${cnt("out")}× prázdné místo v regálu (${mine.filter((p) => lv(p) === "out").slice(0, 3).map((p) => p.name).join(", ")}).`);
    if (cnt("low")) bad.push(`${cnt("low")}× zboží pod minimem.`);
    if (cnt("soon")) bad.push(`${cnt("soon")}× zboží s končící trvanlivostí – nutné zlevnit nebo prodat přednostně.`);
    const d = sum(myWo.filter((w) => w.day === day));
    if (d.count) bad.push(`Dnes odepsáno ${d.qty} ks za ${czk2(d.value)} (${myWo.filter((w) => w.day === day).map((w) => w.reason).filter((v, i, a) => a.indexOf(v) === i).join(", ")}).`);
    const noWh = mine.filter((p) => p.warehouse === 0 && !p.ordered).length;
    if (noWh) bad.push(`${noWh}× zboží nemá zásobu ve skladu ani objednávku.`);
    if (cnt("expired")) tasks.push("Ranní směna: kontrola data spotřeby celého úseku před otevřením.");
    if (cnt("out") || cnt("low")) tasks.push("Doplnit chybějící zboží ze skladu, zbytek objednat do 22:00 na ranní závoz.");
    if (cnt("soon")) tasks.push("Označit zlevněné zboží a umístit na viditelné místo.");
    if (l.areas.includes("Ovoce a zelenina")) tasks.push("Ráno přebrat ovoce a zeleninu, nahnilé kusy odepsat s důvodem „Zkažené“.");
    if (l.areas.includes("Pečivo")) tasks.push("Pekárna plná do 19:00 – péct menší dávky častěji (4 druhy najednou).");
    if (l.areas.includes("MOPRO") || l.areas.includes("MASO")) tasks.push("Kontrola teplot chladicích boxů a záznam do deníku teplot.");
  }
  const tech = l.areas.length ? undefined : [
    extra.coverage,
    extra.techMails.length ? `Nahlášené závady: ${extra.techMails.join("; ")}.` : "Bez nahlášených technických závad.",
    `Rozpracované doplňování / pečení: ${extra.tasksOpen}.`,
  ];
  if (!l.areas.length) {
    if (!extra.techMails.length) good.push("Pokladny, chlazení i pece fungují bez závad.");
    else { bad.push(`${extra.techMails.length}× nevyřešená technická závada.`); tasks.push("Urgovat servis a hlásit stav vedoucímu prodejny."); }
    tasks.push("Večerní obchůzka: teploty, osvětlení, zabezpečení zadního vchodu.");
  }
  const mood = score >= 90 ? 0 : score >= 75 ? 1 : score >= 55 ? 2 : 3;
  const comments: Record<string, string[][]> = {
    "lead-peslova": [["Ovoce a zelenina dnes vypadá krásně, jsem spokojená.", "Dneska paráda, čerstvost drží."],
      ["Celkem dobré, jen pár věcí je potřeba dorovnat.", "Až na drobnosti v pořádku."],
      ["Tohle se mi nelíbí, čerstvost není taková, jakou chci.", "Musíme přidat, zákazník vidí ovoce jako první."],
      ["Tak teď mě to fakt naštvalo. Takhle úsek vypadat nesmí!", "Nevyhovující stav, zítra to chci vidět jinak."]],
    "lead-odvarova": [["Pekárna v pořádku, pečivo čerstvé.", "Regály plné, tak to má být."],
      ["Drobné mezery, jinak v pořádku.", "Odpoledne bylo potřeba dopéct dřív."],
      ["V pekárně to dnes nebylo podle mých představ.", "Málo pečeno, regály poloprázdné."],
      ["Takhle moje pekárna vypadat nebude. Nepřijatelné.", "Staré pečivo v regálu – to se nesmí opakovat."]],
    "dep-drevikovska": [["MOPRO je v klidu, vše doplněné.", "V pohodě, chlaďáky plné."],
      ["Pár věcí dochází, ráno to doplníme.", "V klidu, jen drobnosti."],
      ["Potřebovala bych víc lidí na doplnění chlaďáků.", "Dochází víc věcí, než bych chtěla."],
      ["V MOPRu je to dnes špatné, potřebuju pomoc.", "Hodně prázdných míst, sama to nestíhám."]],
    "dep-monicova": [["Maso v pořádku, hygiena dodržena.", "Úsek čistý a čerstvý."],
      ["Celkově dobré, pár položek doplnit.", "Bez zásadních problémů."],
      ["Upozorňuji na nedostatky – u masa nesmí být kompromis.", "Kontrola čerstvosti musí být důslednější."],
      ["Nepřípustné. Riziko pro zákazníky – okamžitá náprava.", "Takhle to u masa nejde (salmonela!)."]],
    "dep-rejvant": [["Ostatní sortiment v pořádku.", "Všechno doplněné, bez problémů."],
      ["Pár mezer v regálech, doplníme.", "Drobnosti, jinak OK."],
      ["Víc prázdných míst, chce to lepší objednávky.", "Doplňování nestíháme."],
      ["Hodně chybí, je potřeba objednat a doplnit.", "Špatný stav, potřebuju posilu na doplňování."]],
    "lead-pechanek": [["Technika v pořádku, provoz bez problémů.", "Klidný den, vše funguje."],
      ["Drobné závady, řeším.", "Vše podstatné funguje."],
      ["Je tu pár věcí, co potřebují servis.", "Technika potřebuje pozornost."],
      ["Závady omezují provoz, potřebuju servis co nejdřív.", "Kritický stav techniky."]],
  };
  const comment = pickS((comments[l.id] ?? comments["dep-rejvant"])[l.areas.length ? mood : extra.techMails.length ? 2 : 0], 1);
  return {
    id: crypto.randomUUID(), leaderId: l.id, author: author?.name ?? l.name, role: l.role, onBehalf,
    resort: l.areas.length ? (l.areas.length > 2 ? "Ostatní sortiment" : l.areas.join(", ")) : "Provoz a technika",
    categories: l.areas, day, time, abs, kind, note,
    total, ok, low: cnt("low"), out: cnt("out"), expired: cnt("expired"), soon: cnt("soon"),
    score: l.areas.length ? score : extra.techMails.length ? Math.max(40, 100 - extra.techMails.length * 20) : 100,
    rating: ratingOf(l.areas.length ? score : extra.techMails.length ? Math.max(40, 100 - extra.techMails.length * 20) : 100),
    stockValue: Math.round(mine.reduce((n, p) => n + (p.shelf + p.warehouse) * p.price, 0)),
    woToday: sum(myWo.filter((w) => w.day === day)), woWeek: { ...sum(week), reasons },
    items, good: good.slice(0, 5), bad, tasks: tasks.slice(0, 5), comment, tech,
  };
}

const REP_CSS = `
.rep { margin-top: 22px; display: grid; gap: 16px; }
.rep-tabs { display: flex; gap: 8px; flex-wrap: wrap; }
.rep-card { background: #fff; border: 1px solid #e7ebf2; border-radius: 18px; padding: 18px 20px; }
.rep-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
.rep-lead { border: 1px solid #e7ebf2; border-radius: 16px; padding: 14px; background: #fcfcfd; display: grid; gap: 8px; }
.rep-lead .top { display: flex; align-items: center; gap: 10px; }
.rep-lead strong { color: #101828; font-size: 14px; display: block; }
.rep-lead small { color: #667085; font-size: 12px; }
.rep-score { margin-left: auto; width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; font-weight: 800; font-size: 13px; color: #fff; flex: 0 0 46px; }
.rep-list { width: 100%; border-collapse: collapse; font-size: 13px; }
.rep-list th { text-align: left; font-size: 11px; color: #667085; text-transform: uppercase; letter-spacing: .05em; padding: 6px 8px; border-bottom: 1px solid #e7ebf2; }
.rep-list td { padding: 9px 8px; border-bottom: 1px solid #f2f4f7; vertical-align: middle; }
.rep-list tr:hover td { background: #f9fafb; cursor: pointer; }
.rep-kind { font-size: 11px; font-weight: 800; border-radius: 6px; padding: 2px 7px; }
.rep-kind.d { background: #eef4ff; color: #3538cd; } .rep-kind.v { background: #fdf2fa; color: #c11574; }
.rep-form { display: grid; gap: 12px; }
.rep-form label.l { font-size: 12px; font-weight: 700; color: #344054; display: block; margin-bottom: 4px; }
.rep-form select, .rep-form textarea { font: inherit; font-size: 13px; border: 1px solid #d0d5dd; border-radius: 10px; padding: 8px 10px; background: #fff; }
.rep-form textarea { width: 100%; min-height: 70px; resize: vertical; box-sizing: border-box; }
.rep-pick { display: flex; gap: 8px; flex-wrap: wrap; }
.rep-pick button { font: inherit; font-size: 13px; font-weight: 700; border: 1px solid #d0d5dd; background: #fff; border-radius: 12px; padding: 8px 12px; cursor: pointer; color: #344054; text-align: left; }
.rep-pick button.on { background: #101828; color: #fff; border-color: #101828; }
.rep-pick button small { display: block; font-weight: 500; font-size: 11px; opacity: .75; }
.rep-btn { border: 1px solid #101828; background: #101828; color: #fff; border-radius: 10px; padding: 8px 14px; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; }
.rep-btn.light { background: #fff; color: #344054; border-color: #d0d5dd; }
.rep-btn:disabled { opacity: .45; cursor: not-allowed; }

/* dokument reportu – stejný na obrazovce i v tisku */
.rpd { background: #fff; color: #111827; font-family: "Segoe UI", Arial, sans-serif; font-size: 10.5px; }
.rpd-top { display: flex; justify-content: space-between; gap: 10mm; align-items: flex-start; border-bottom: 2.5px solid #111827; padding-bottom: 3mm; }
.rpd-brand { display: flex; gap: 10px; align-items: center; }
.rpd-logo { width: 12mm; height: 12mm; border-radius: 3mm; background: #111827; color: #fff; display: grid; place-items: center; font-weight: 900; font-size: 14px; }
.rpd-brand b { display: block; font-size: 12px; } .rpd-brand small { color: #4b5563; }
.rpd-doc { text-align: right; } .rpd-doc h1 { margin: 0; font-size: 17px; text-transform: uppercase; letter-spacing: .02em; }
.rpd-doc div { color: #4b5563; margin-top: 1px; } .rpd-doc b { color: #111827; }
.rpd-meta { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #111827; margin-top: 4mm; }
.rpd-meta div { padding: 2mm 3mm; border-right: 1px solid #d1d5db; } .rpd-meta div:last-child { border-right: 0; }
.rpd-meta span { display: block; font-size: 8px; text-transform: uppercase; letter-spacing: .08em; color: #6b7280; } .rpd-meta b { font-size: 11px; }
.rpd-kpis { display: grid; grid-template-columns: 1.4fr repeat(5, 1fr); gap: 2mm; margin-top: 4mm; }
.rpd-kpi { border: 1px solid #e5e7eb; border-radius: 2mm; padding: 2mm 3mm; } .rpd-kpi span { display: block; font-size: 8px; text-transform: uppercase; letter-spacing: .06em; color: #6b7280; }
.rpd-kpi b { font-size: 15px; } .rpd-kpi.score { color: #fff; border: 0; }
.rpd-kpi.score span { color: rgba(255,255,255,.85); }
.rpd h2 { font-size: 10px; text-transform: uppercase; letter-spacing: .1em; margin: 5mm 0 2mm; padding-bottom: 1mm; border-bottom: 1.5px solid #111827; }
.rpd table { width: 100%; border-collapse: collapse; }
.rpd th { background: #f3f4f6; text-align: left; font-size: 8.5px; text-transform: uppercase; letter-spacing: .05em; padding: 1.6mm 2mm; border-bottom: 1px solid #111827; }
.rpd td { padding: 1.5mm 2mm; border-bottom: 1px solid #e5e7eb; vertical-align: top; } .rpd td.r, .rpd th.r { text-align: right; white-space: nowrap; }
.rpd .st { display: inline-block; font-size: 8.5px; font-weight: 800; border: 1px solid currentColor; border-radius: 1mm; padding: 0 1.5mm; white-space: nowrap; }
.rpd .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; }
.rpd ul { margin: 0; padding-left: 4mm; } .rpd li { margin: 0 0 1.2mm; line-height: 1.45; }
.rpd .quote { margin-top: 4mm; border-left: 2.5px solid #111827; padding: 1mm 0 1mm 3mm; font-style: italic; color: #1f2937; }
.rpd .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 14mm; margin-top: 10mm; }
.rpd .sign div { border-top: 1px solid #111827; padding-top: 1.5mm; font-size: 9px; color: #374151; } .rpd .sign b { display: block; color: #111827; }
.rpd .foot { margin-top: 6mm; display: flex; justify-content: space-between; font-size: 8px; color: #9ca3af; border-top: 1px solid #e5e7eb; padding-top: 2mm; }
.rpd .muted { color: #6b7280; }
.rep-paper { background: #fff; border: 1px solid #e7ebf2; border-radius: 6px; box-shadow: 0 8px 26px rgba(16,24,40,.08); padding: 28px 32px; max-width: 900px; margin: 0 auto; }

.rpp { position: fixed; inset: 0; z-index: 9999; background: #eef1f5; overflow: auto; }
.rpp-toolbar { position: sticky; top: 0; z-index: 2; display: flex; gap: 10px; align-items: center; padding: 12px 20px; background: #101828; color: #fff; font-family: "Segoe UI", Arial, sans-serif; }
.rpp-toolbar strong { margin-right: auto; font-size: 15px; }
.rpp-toolbar button { font: inherit; font-size: 13px; font-weight: 700; border-radius: 9px; padding: 7px 14px; border: 1px solid rgba(255,255,255,.25); background: transparent; color: #fff; cursor: pointer; }
.rpp-toolbar button.go { background: #2563eb; border-color: #2563eb; }
.rpp-sheet { width: 190mm; min-height: 270mm; margin: 18px auto; background: #fff; padding: 12mm; box-shadow: 0 6px 24px rgba(16,24,40,.12); box-sizing: border-box; }
.rpp-sheet + .rpp-sheet { break-before: page; page-break-before: always; }
@media print {
  @page { size: A4 portrait; margin: 9mm; }
  body > *:not(.rpp) { display: none !important; }
  html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
  .rpp { position: static; background: #fff; overflow: visible; }
  .rpp-toolbar { display: none !important; }
  .rpp-sheet { box-shadow: none; margin: 0; width: auto; min-height: 0; padding: 0; }
  .rpd th, .rpd-logo, .rpd .st, .rpd-kpi.score { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .rpd tr { break-inside: avoid; }
}
`;

function ReportDoc({ r, dateOf }: { r: ReportRec; dateOf: (d: number) => string }) {
  const no = `RPT/${String(r.day).padStart(4, "0")}/${r.leaderId.split("-")[1]?.slice(0, 4).toUpperCase() ?? "X"}-${r.time.slice(0, 2)}`;
  return (
    <div className="rpd">
      <div className="rpd-top">
        <div className="rpd-brand">
          <div className="rpd-logo">SM</div>
          <div><b>Prodejna {MY_STORE}</b><small>Report úseku · interní dokument</small></div>
        </div>
        <div className="rpd-doc">
          <h1>Report úseku – {r.resort}</h1>
          <div>Číslo <b>{no}</b> · {r.kind === "Denní" ? "Denní report před uzávěrkou" : "Report na vyžádání"}</div>
          <div>Odesláno <b>{dateOf(r.day)} v {r.time}</b></div>
        </div>
      </div>
      <div className="rpd-meta">
        <div><span>Zpracoval(a)</span><b>{r.author}</b></div>
        <div><span>Funkce</span><b>{r.onBehalf ? `Zástupce manažera (za ${r.onBehalf})` : r.role}</b></div>
        <div><span>Úsek</span><b>{r.resort}</b></div>
        <div><span>Pro</span><b>Matyáš Tibitanzl</b></div>
      </div>
      {r.note && <div style={{ marginTop: "2mm" }} className="muted">Zadání od vedoucího prodejny: „{r.note}“</div>}

      <div className="rpd-kpis">
        <div className="rpd-kpi score" style={{ background: ratingTone(r.score) }}><span>{r.categories.length ? "Hodnocení čerstvosti" : "Stav provozu"}</span><b>{r.score} % · {r.rating}</b></div>
        {r.categories.length ? (
          <>
            <div className="rpd-kpi"><span>Položek</span><b>{r.total}</b></div>
            <div className="rpd-kpi"><span>V pořádku</span><b style={{ color: "#067647" }}>{r.ok}</b></div>
            <div className="rpd-kpi"><span>Dochází / došlo</span><b style={{ color: "#b54708" }}>{r.low} / {r.out}</b></div>
            <div className="rpd-kpi"><span>Prošlé</span><b style={{ color: r.expired ? "#b42318" : undefined }}>{r.expired}</b></div>
            <div className="rpd-kpi"><span>Odpisy dnes</span><b>{czk2(r.woToday.value)}</b></div>
          </>
        ) : (
          <>
            <div className="rpd-kpi" style={{ gridColumn: "span 5" }}><span>Shrnutí</span><b style={{ fontSize: 11 }}>{r.tech?.[0]}</b></div>
          </>
        )}
      </div>

      {r.categories.length > 0 && (
        <>
          <h2>Zboží vyžadující pozornost</h2>
          {r.items.length === 0 ? <div className="muted">Všechny položky úseku jsou v pořádku.</div> : (
            <table>
              <thead><tr><th>Zboží</th><th>Stav</th><th className="r">Regál</th><th className="r">Sklad</th><th className="r">Trvanlivost</th><th>Opatření</th></tr></thead>
              <tbody>
                {r.items.map((it, i) => (
                  <tr key={i}>
                    <td><b>{it.name}</b>{r.categories.length > 1 && <div className="muted">{it.category}</div>}</td>
                    <td><span className="st" style={{ color: LEVELS[it.level].fg }}>{LEVELS[it.level].label}</span></td>
                    <td className="r">{it.shelf}/{it.max}</td>
                    <td className="r">{it.warehouse}</td>
                    <td className="r">{it.left === null ? "–" : it.left < 0 ? `prošlo (${-it.left} d)` : it.left === 0 ? "dnes" : `${it.left} d`}</td>
                    <td>{it.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {r.tech && (
        <>
          <h2>Provoz a technika</h2>
          <ul>{r.tech.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </>
      )}

      <div className="cols">
        <div>
          <h2>Co je dobře</h2>
          {r.good.length ? <ul>{r.good.map((x, i) => <li key={i}>{x}</li>)}</ul> : <div className="muted">—</div>}
        </div>
        <div>
          <h2>Co je špatně</h2>
          {r.bad.length ? <ul>{r.bad.map((x, i) => <li key={i}>{x}</li>)}</ul> : <div className="muted">Bez nedostatků.</div>}
        </div>
      </div>

      {r.categories.length > 0 && (
        <>
          <h2>Odpisy úseku – posledních 7 dní</h2>
          {r.woWeek.count === 0 ? <div className="muted">Bez odpisů.</div> : (
            <table>
              <thead><tr><th>Důvod</th><th className="r">Hodnota</th></tr></thead>
              <tbody>
                {r.woWeek.reasons.map((x) => <tr key={x.r}><td>{x.r}</td><td className="r">{czk2(x.v)}</td></tr>)}
                <tr><td><b>Celkem ({r.woWeek.count} záznamů, {r.woWeek.qty} ks)</b></td><td className="r"><b>{czk2(r.woWeek.value)}</b></td></tr>
              </tbody>
            </table>
          )}
        </>
      )}

      <h2>Úkoly a doporučení</h2>
      {r.tasks.length ? <ol style={{ margin: 0, paddingLeft: "4.5mm" }}>{r.tasks.map((x, i) => <li key={i} style={{ marginBottom: "1.2mm" }}>{x}</li>)}</ol> : <div className="muted">—</div>}

      <div className="quote">„{r.comment}“ — {r.author}</div>

      <div className="sign">
        <div><b>Zpracoval(a): {r.author}</b>{r.onBehalf ? `za úsek ${r.resort}` : r.role}</div>
        <div><b>Převzal: Matyáš Tibitanzl</b>vedoucí prodejny · datum, podpis</div>
      </div>
      <div className="foot"><span>{no} · {MY_STORE}</span><span>Hodnota zásob úseku (prodejní ceny): {money(r.stockValue)}</span></div>
    </div>
  );
}

function ReportsPrint({ list, dateOf, onClose }: { list: ReportRec[]; dateOf: (d: number) => string; onClose: () => void }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="rpp">
      <style>{REP_CSS}</style>
      <div className="rpp-toolbar">
        <strong>🖨 {list.length === 1 ? `Report – ${list[0].resort}` : `${list.length} reportů`} · tisk nebo „Uložit jako PDF“</strong>
        <button className="go" onClick={() => window.print()}>Tisknout / PDF</button>
        <button onClick={onClose}>Zavřít</button>
      </div>
      {list.map((r) => <div key={r.id} className="rpp-sheet"><ReportDoc r={r} dateOf={dateOf} /></div>)}
    </div>,
    document.body,
  );
}

function ReportsPage({ reports, reqs, staff, day, absHour, dateOf, onRequest, onCancelReq, onNow }: {
  reports: ReportRec[];
  reqs: ReportReq[];
  staff: Employee[];
  day: number;
  absHour: number;
  dateOf: (d: number) => string;
  onRequest: (leaderIds: string[], dueAbs: number, note: string) => void;
  onCancelReq: (id: string) => void;
  onNow: (leaderIds: string[]) => void;
}) {
  const [tab, setTab] = useState<"in" | "new">("in");
  const [open, setOpen] = useState<string | null>(null);
  const [printList, setPrintList] = useState<ReportRec[] | null>(null);
  const [who, setWho] = useState<string>("Vše");
  // Výchozí: jen dnešní reporty – starší jsou schované (dají se najít ve filtru dne).
  const [dayF, setDayF] = useState<number | "all">(day);
  // Nový den = staré reporty zmizí, ukáže se aktuální den.
  useEffect(() => setDayF((f) => (f === "all" ? f : day)), [day]);
  const [pick, setPick] = useState<string[]>([]);
  const [dueDay, setDueDay] = useState(day);
  const [dueHour, setDueHour] = useState(Math.min(21, (absHour % 24) + 2));
  const [note, setNote] = useState("");
  const leaders = LEADERS.filter((l) => staff.some((e) => e.id === l.id && e.terminatedDay == null));
  const list = reports.filter((r) => (who === "Vše" || r.leaderId === who) && (dayF === "all" || r.day === dayF)).sort((a, b) => b.abs - a.abs || a.resort.localeCompare(b.resort));
  const sel = reports.find((r) => r.id === open);
  const latest = (id: string) => reports.filter((r) => r.leaderId === id && r.day === day).sort((a, b) => b.abs - a.abs)[0];
  const daysWith = [...new Set(reports.map((r) => r.day))].sort((a, b) => b - a);
  const dueAbs = (dueDay - 1) * 24 + dueHour;
  const statusOf = (e?: Employee) => (e && e.status !== "Aktivní" ? e.status.toLowerCase() : "");

  return (
    <div className="rep">
      <style>{REP_CSS}</style>
      <div className="rep-tabs">
        <button className={`speed-button ${tab === "in" ? "selected" : ""}`} onClick={() => setTab("in")}>▤ Dnešní reporty ({reports.filter((r) => r.day === day).length})</button>
        <button className={`speed-button ${tab === "new" ? "selected" : ""}`} onClick={() => setTab("new")}>✎ Zadat report{reqs.some((q) => q.done.length < q.leaderIds.length) ? ` · čeká ${reqs.filter((q) => q.done.length < q.leaderIds.length).length}` : ""}</button>
      </div>

      {tab === "in" && !sel && (
        <>
          <div className="rep-card">
            <div className="trn-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 18 }}>Úseky prodejny</h3>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#667085" }}>Vedoucí úseků posílají report každý den ve {REPORT_HOUR}:00, hodinu před zavíračkou. Když chybí, pošle ho za ně Lenka.</p>
              </div>
            </div>
            <div className="rep-grid">
              {leaders.map((l) => {
                const r = latest(l.id);
                const e = staff.find((x) => x.id === l.id);
                return (
                  <div key={l.id} className="rep-lead" style={r && r.score < REPORT_RED ? { borderColor: "#fda29b", background: "#fff6f5" } : undefined}>
                    <div className="top">
                      {e && <Avatar e={e} />}
                      <div style={{ minWidth: 0 }}>
                        <strong>{l.name}</strong>
                        <small>{l.role} · {l.areas.length ? (l.areas.length > 2 ? "Ostatní sortiment" : l.areas.join(", ")) : "Provoz a technika"}{statusOf(e) ? ` · ${statusOf(e)}` : ""}</small>
                      </div>
                      {r && <span className="rep-score" style={{ background: ratingTone(r.score) }}>{r.score}</span>}
                    </div>
                    <small style={r && r.score < REPORT_RED ? { color: "#b42318", fontWeight: 700 } : undefined}>{r ? `Dnešní report: ${r.time} · ${r.rating}${r.bad.length ? ` · ${r.bad.length} nedostatků` : ""}${r.score < REPORT_RED ? " · pod 85 %" : ""}` : `Dnešní report ještě nepřišel (chodí ve ${REPORT_HOUR}:00).`}</small>
                    <div style={{ display: "flex", gap: 6 }}>
                      {r && <button className="rep-btn light" onClick={() => setOpen(r.id)}>Otevřít</button>}
                      <button className="rep-btn light" onClick={() => onNow([l.id])}>Vyžádat hned</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rep-card">
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
              <h3 style={{ margin: 0, fontSize: 18, marginRight: "auto" }}>Doručené reporty</h3>
              <select value={who} onChange={(e) => setWho(e.target.value)} style={{ font: "inherit", fontSize: 13, border: "1px solid #d0d5dd", borderRadius: 10, padding: "7px 10px" }}>
                <option value="Vše">Všichni vedoucí</option>
                {leaders.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              <select value={String(dayF)} onChange={(e) => setDayF(e.target.value === "all" ? "all" : Number(e.target.value))} style={{ font: "inherit", fontSize: 13, border: "1px solid #d0d5dd", borderRadius: 10, padding: "7px 10px" }}>
                {!daysWith.includes(day) && <option value={day}>{dateOf(day)} (dnes)</option>}
                {daysWith.map((d) => <option key={d} value={d}>{dateOf(d)}{d === day ? " (dnes)" : " – starší"}</option>)}
                <option value="all">Všechny dny (archiv)</option>
              </select>
              <button className="rep-btn" disabled={!list.length} onClick={() => setPrintList([...list].reverse())}>🖨 Tisk / PDF ({list.length})</button>
            </div>
            {list.length === 0 ? <div className="empty-employees">{dayF === day ? `Dnešní reporty ještě nepřišly – chodí ve ${REPORT_HOUR}:00. Můžeš si je vyžádat hned. Starší najdeš ve výběru dne.` : "Pro tento výběr nejsou žádné reporty."}</div> : (
              <table className="rep-list">
                <thead><tr><th>Odesláno</th><th>Od</th><th>Úsek</th><th>Typ</th><th>Hodnocení</th><th>Nedostatky</th></tr></thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id} onClick={() => setOpen(r.id)} style={r.score < REPORT_RED ? { background: "#fff6f5" } : undefined}>
                      <td style={{ whiteSpace: "nowrap" }}>{dateOf(r.day)} · {r.time}</td>
                      <td><strong>{r.author}</strong>{r.onBehalf && <div style={{ fontSize: 11, color: "#667085" }}>za {r.onBehalf}</div>}</td>
                      <td>{r.resort}</td>
                      <td><span className={`rep-kind ${r.kind === "Denní" ? "d" : "v"}`}>{r.kind}</span></td>
                      <td><span style={{ fontWeight: 800, color: ratingTone(r.score) }}>{r.score < REPORT_RED ? "⚠ " : ""}{r.score} % · {r.rating}</span></td>
                      <td>{r.bad.length ? `${r.bad.length}×` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {tab === "in" && sel && (
        <div style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="rep-btn light" onClick={() => setOpen(null)}>← Zpět na seznam</button>
            <span style={{ marginRight: "auto" }} />
            <button className="rep-btn" onClick={() => setPrintList([sel])}>🖨 Tisk / uložit PDF</button>
          </div>
          <div className="rep-paper"><ReportDoc r={sel} dateOf={dateOf} /></div>
        </div>
      )}

      {tab === "new" && (
        <>
          <div className="rep-card rep-form">
            <h3 style={{ margin: 0, fontSize: 18 }}>Zadat report</h3>
            <div>
              <label className="l">Od koho chceš report</label>
              <div className="rep-pick">
                {leaders.map((l) => {
                  const on = pick.includes(l.id);
                  return (
                    <button key={l.id} className={on ? "on" : ""} onClick={() => setPick((p) => (on ? p.filter((x) => x !== l.id) : [...p, l.id]))}>
                      {on ? "✓ " : ""}{l.name}<small>{l.areas.length ? (l.areas.length > 2 ? "Ostatní sortiment" : l.areas.join(", ")) : "Provoz a technika"}</small>
                    </button>
                  );
                })}
                <button onClick={() => setPick(pick.length === leaders.length ? [] : leaders.map((l) => l.id))}>{pick.length === leaders.length ? "Zrušit výběr" : "Vybrat všechny"}<small>všechny úseky</small></button>
              </div>
            </div>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <div>
                <label className="l">Do kdy</label>
                <select value={dueDay} onChange={(e) => setDueDay(Number(e.target.value))}>
                  {Array.from({ length: 8 }, (_, i) => day + i).map((d) => <option key={d} value={d}>{d === day ? "dnes" : d === day + 1 ? "zítra" : DAY_SHORT[weekdayIndex(d)]} {dateOf(d)}</option>)}
                </select>
                <select value={dueHour} onChange={(e) => setDueHour(Number(e.target.value))} style={{ marginLeft: 6 }}>
                  {Array.from({ length: 15 }, (_, i) => i + 7).map((h) => <option key={h} value={h}>{pad(h)}:00</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="l">Na co se mají zaměřit (nepovinné)</label>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="např. čerstvost ovoce po ranní dodávce, stav pekárny odpoledne, prošlé zboží v chlaďácích…" />
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="rep-btn" disabled={!pick.length || dueAbs <= absHour} onClick={() => { onRequest(pick, dueAbs, note.trim()); setPick([]); setNote(""); }}>Odeslat zadání</button>
              <button className="rep-btn light" disabled={!pick.length} onClick={() => { onNow(pick); setPick([]); setTab("in"); }}>Chci to hned</button>
              {dueAbs <= absHour && <span style={{ color: "#b42318", fontSize: 13, fontWeight: 700, alignSelf: "center" }}>Termín musí být v budoucnu.</span>}
            </div>
          </div>
          <div className="rep-card">
            <h3 style={{ margin: "0 0 10px", fontSize: 18 }}>Zadané reporty</h3>
            {reqs.length === 0 ? <div className="empty-employees">Zatím jsi nic nezadal(a).</div> : (
              <table className="rep-list">
                <thead><tr><th>Termín</th><th>Od koho</th><th>Zadání</th><th>Stav</th><th /></tr></thead>
                <tbody>
                  {[...reqs].sort((a, b) => b.createdAbs - a.createdAbs).map((q) => (
                    <tr key={q.id} style={{ cursor: "default" }}>
                      <td style={{ whiteSpace: "nowrap" }}>{dateOf(Math.floor(q.dueAbs / 24) + 1)} do {pad(q.dueAbs % 24)}:00</td>
                      <td>{q.leaderIds.map((id) => LEADERS.find((l) => l.id === id)?.name ?? id).join(", ")}</td>
                      <td style={{ color: "#667085" }}>{q.note || "—"}</td>
                      <td><span style={{ fontWeight: 800, color: q.done.length >= q.leaderIds.length ? "#067647" : q.dueAbs < absHour ? "#b42318" : "#b54708" }}>
                        {q.done.length >= q.leaderIds.length ? "✓ Doručeno" : `${q.done.length}/${q.leaderIds.length} doručeno`}</span></td>
                      <td>{q.done.length < q.leaderIds.length && <button className="rep-btn light" onClick={() => onCancelReq(q.id)}>Zrušit</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
      {printList && <ReportsPrint list={printList} dateOf={dateOf} onClose={() => setPrintList(null)} />}
    </div>
  );
}

// Sestaví report pro vedoucího – když není v práci, pošle ho za něj Lenka.
function buildReport(l: Leader, emps: Employee[], prods: Product[], wos: WriteOffRec[], mails: Mail[], shiftsNow: Shift[], tasksOpen: number,
  day: number, abs: number, kind: ReportRec["kind"], note?: string): ReportRec {
  const me = emps.find((e) => e.id === l.id);
  const lenka = emps.find((e) => e.id === LENKA_ID && e.terminatedDay == null);
  const away = !me || me.status !== "Aktivní";
  const author = away && lenka ? lenka : me;
  const cov = coverageOf(shiftsNow.flatMap((s) => s.members), emps, sumNeeds(shiftsNow));
  const techMails = mails.filter((m) => !m.sent && m.status !== "Vyřešený" && !m.archived && /porucha|nefunkční|pec v pekárně|chlad/i.test(m.subject)).map((m) => m.subject);
  const coverage = shiftsNow.length ? `Obsazení směny ${shiftsNow.map((s) => s.name).join(" + ")}: přítomno ${cov.present}${cov.missing.length ? `, chybí ${missingText(cov)}` : ", plně obsazeno"}.` : "Mimo provozní dobu.";
  const r = makeReport(l, author, away && lenka ? l.name : undefined, prods, wos, day, abs, kind, note, { techMails, coverage, tasksOpen });
  return away && lenka ? { ...r, role: "Zástupce manažera" } : r;
}

/* ---------- Objednávkový list ---------- */
const ORD_CSS = `
.ord { margin-top: 14px; display: grid; gap: 14px; }
.ord-hero { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.ord-box { background: #fff; border: 1px solid #e7ebf2; border-radius: 16px; padding: 14px 16px; }
.ord-box span { font-size: 12px; color: #667085; font-weight: 600; }
.ord-box strong { display: block; font-size: 20px; color: #101828; margin: 3px 0 2px; }
.ord-box small { font-size: 12px; color: #667085; }
.ord-box.dark { background: linear-gradient(135deg, #172554, #1e40af); color: #fff; border: 0; }
.ord-box.dark span, .ord-box.dark small { color: rgba(255,255,255,.8); }
.ord-box.dark strong { color: #fff; }
.ord-mode { display: flex; gap: 8px; flex-wrap: wrap; }
.ord-mode button { flex: 1; min-width: 220px; text-align: left; border: 1.5px solid #e4e7ec; background: #fff; border-radius: 14px; padding: 10px 14px; cursor: pointer; font: inherit; color: #344054; }
.ord-mode button b { display: block; font-size: 14px; color: #101828; }
.ord-mode button small { font-size: 12px; color: #667085; }
.ord-mode button.on { border-color: #2563eb; background: #eff4ff; box-shadow: 0 0 0 3px rgba(37,99,235,.12); }
.ord-mode button.on.exp { border-color: #d97706; background: #fffbeb; box-shadow: 0 0 0 3px rgba(217,119,6,.14); }
.ord-card { background: #fff; border: 1px solid #e7ebf2; border-radius: 18px; padding: 16px 18px; }
.ord-tools { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; }
.ord-tools .grow { flex: 1; }
.ord-btn { border: 1px solid #d0d5dd; background: #fff; color: #344054; border-radius: 10px; padding: 7px 12px; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.ord-btn:hover { background: #f9fafb; }
.ord-btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
.ord-btn.primary.exp { background: #d97706; border-color: #d97706; }
.ord-btn:disabled { opacity: .45; cursor: not-allowed; }
.ord-cats { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
.ord-cats button { border: 1px solid #e4e7ec; background: #fff; border-radius: 20px; padding: 5px 12px; font: inherit; font-size: 12px; font-weight: 700; color: #475467; cursor: pointer; }
.ord-cats button.on { background: #101828; color: #fff; border-color: #101828; }
.ord-cats button i { font-style: normal; margin-left: 5px; background: #fee4e2; color: #b42318; border-radius: 10px; padding: 0 6px; }
.ord-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.ord-table th { text-align: left; font-size: 11px; color: #667085; text-transform: uppercase; letter-spacing: .05em; padding: 6px 8px; border-bottom: 1px solid #e7ebf2; white-space: nowrap; }
.ord-table td { padding: 8px; border-bottom: 1px solid #f2f4f7; vertical-align: middle; }
.ord-table tr.cat td { background: #f8fafc; font-weight: 800; color: #101828; font-size: 12px; padding: 6px 8px; }
.ord-table tr.has td { background: #f5f8ff; }
.ord-name strong { display: block; color: #101828; }
.ord-name small { color: #98a2b3; font-size: 11px; }
.ord-bar { width: 90px; height: 6px; border-radius: 6px; background: #eef1f6; overflow: hidden; margin-top: 4px; }
.ord-bar i { display: block; height: 100%; }
.ord-days { font-weight: 800; border-radius: 8px; padding: 2px 8px; font-size: 12px; white-space: nowrap; }
.ord-days.bad { background: #fee4e2; color: #b42318; } .ord-days.warn { background: #fef0c7; color: #93370d; } .ord-days.ok { background: #dcfae6; color: #067647; }
.ord-rec { border: 1px dashed #b2ccff; background: #f5f8ff; color: #1d4ed8; border-radius: 8px; padding: 3px 8px; font: inherit; font-size: 12px; font-weight: 800; cursor: pointer; white-space: nowrap; }
.ord-rec:disabled { border-color: #e4e7ec; background: #fff; color: #98a2b3; cursor: default; }
.ord-qty { display: inline-flex; align-items: center; border: 1px solid #d0d5dd; border-radius: 10px; overflow: hidden; background: #fff; }
.ord-qty button { border: 0; background: #f9fafb; width: 28px; height: 30px; font-size: 15px; font-weight: 800; cursor: pointer; color: #344054; }
.ord-qty input { width: 54px; border: 0; text-align: center; font: inherit; font-weight: 800; font-size: 13px; height: 30px; color: #101828; }
.ord-sum { position: sticky; bottom: 0; z-index: 3; display: flex; gap: 14px; align-items: center; flex-wrap: wrap; background: #101828; color: #fff; border-radius: 16px; padding: 12px 16px; box-shadow: 0 10px 28px rgba(16,24,40,.25); }
.ord-sum .grow { flex: 1; min-width: 200px; font-size: 13px; color: rgba(255,255,255,.85); }
.ord-sum strong { font-size: 18px; color: #fff; }
.ord-sum .warn { color: #fda29b; font-weight: 700; }
`;

function OrderPanel({ products, day, absHour, cash, onSend }: {
  products: Product[];
  day: number;
  absHour: number;
  cash: number;
  onSend: (lines: { id: string; qty: number }[], express: boolean) => void;
}) {
  const [qty, setQty] = useState<Record<string, number>>({});
  const [express, setExpress] = useState(false);
  const [cat, setCat] = useState<Category | "Vše" | "Dochází">("Dochází");
  const T = nextDelivery(absHour);
  const cutoffIn = T - 8 - absHour; // hodin do uzávěrky (22:00)
  const room = (p: Product) => Math.max(0, whCap(p) - p.warehouse - p.ordered);
  const set = (p: Product, n: number) => {
    const pack = packOf(p);
    const v = Math.max(0, Math.min(Math.floor(room(p) / pack) * pack || room(p), Math.round(n)));
    setQty((q) => ({ ...q, [p.id]: v }));
  };
  const urgent = (p: Product) => daysLeft(p, day) < 1.5 && room(p) > 0;
  const list = products.filter((p) => cat === "Vše" ? true : cat === "Dochází" ? urgent(p) : p.category === cat);
  const lines = products.filter((p) => (qty[p.id] ?? 0) > 0).map((p) => ({ p, q: qty[p.id] }));
  const goods = lines.reduce((n, x) => n + orderCost(x.p, x.q), 0);
  const fee = express ? expressFee(goods) : 0;
  const total = goods + fee;
  const takeRec = (items: Product[]) => setQty((q) => {
    const next = { ...q };
    items.forEach((p) => { const r = recommendQty(p, absHour, day); if (r > 0) next[p.id] = r; });
    return next;
  });
  const cats = CATEGORIES.map((c) => ({ ...c, n: products.filter((p) => p.category === c.name && urgent(p)).length }));
  const send = () => {
    if (!lines.length) return;
    if (total > cash && !window.confirm(`Objednávka (${money(total)}) je vyšší než peníze na účtu (${money(cash)}). Účet půjde do mínusu. Odeslat?`)) return;
    onSend(lines.map((x) => ({ id: x.p.id, qty: x.q })), express);
    setQty({});
  };
  const grouped = CATEGORIES.map((c) => ({ c, items: list.filter((p) => p.category === c.name) })).filter((g) => g.items.length);

  return (
    <div className="ord">
      <style>{ORD_CSS}</style>
      <div className="ord-hero">
        <div className="ord-box dark">
          <span>Nejbližší závoz</span>
          <strong>{hourLabel(T, day)}</strong>
          <small>uzávěrka ve {ORDER_CUTOFF_H}:00 · {cutoffIn <= 1 ? "končí za necelou hodinu!" : `zbývá ${cutoffIn} h`}</small>
        </div>
        <div className="ord-box">
          <span>Na účtu</span>
          <strong style={{ color: cash < 0 ? "#b42318" : undefined }}>{money(cash)}</strong>
          <small>zboží se platí hned při objednávce</small>
        </div>
        <div className="ord-box">
          <span>Na cestě</span>
          <strong>{products.filter((p) => p.ordered > 0).length} položek</strong>
          <small>{products.reduce((n, p) => n + p.ordered, 0)} ks · {products.some((p) => inboundOf(p).some((x) => x.express)) ? "⚡ i expres" : "běžný závoz"}</small>
        </div>
        <div className="ord-box">
          <span>Brzy dojde</span>
          <strong style={{ color: products.some(urgent) ? "#b42318" : "#067647" }}>{products.filter(urgent).length}</strong>
          <small>zásoba na méně než 1,5 dne</small>
        </div>
      </div>

      <div className="ord-mode">
        <button className={!express ? "on" : ""} onClick={() => setExpress(false)}>
          <b>▤ Běžná objednávka</b>
          <small>Dorazí {hourLabel(T, day)} · bez příplatku · objednávej do {ORDER_CUTOFF_H}:00</small>
        </button>
        <button className={express ? "on exp" : ""} onClick={() => setExpress(true)}>
          <b>⚡ Expres</b>
          <small>Dorazí do {EXPRESS_HOURS} h ({hourLabel(absHour + EXPRESS_HOURS, day)}) · příplatek {Math.round(EXPRESS_SURCHARGE * 100)} %, min. {money(EXPRESS_MIN_FEE)}</small>
        </button>
      </div>

      <div className="ord-card">
        <div className="ord-cats">
          <button className={cat === "Dochází" ? "on" : ""} onClick={() => setCat("Dochází")}>⚠ Brzy dojde<i>{products.filter(urgent).length}</i></button>
          <button className={cat === "Vše" ? "on" : ""} onClick={() => setCat("Vše")}>Vše ({products.length})</button>
          {cats.map((c) => (
            <button key={c.name} className={cat === c.name ? "on" : ""} onClick={() => setCat(c.name)}>{c.icon} {c.name}{c.n > 0 && <i>{c.n}</i>}</button>
          ))}
        </div>
        <div className="ord-tools">
          <span className="grow" style={{ fontSize: 13, color: "#667085" }}>
            Doporučení = prodej do dalšího závozu po tom nejbližším + minimum na regálu, zaokrouhleno na balení. Čerstvé jen na tolik dní, kolik vydrží.
          </span>
          <button className="ord-btn" onClick={() => takeRec(list)}>✓ Převzít doporučení ({cat === "Vše" ? "vše" : cat === "Dochází" ? "brzy dojde" : cat})</button>
          <button className="ord-btn" onClick={() => setQty({})} disabled={!lines.length}>Vynulovat</button>
        </div>

        {list.length === 0 ? (
          <div className="empty-employees">{cat === "Dochází" ? "✓ Nic nedochází – zásoby vydrží aspoň 1,5 dne." : "Žádné zboží."}</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="ord-table">
              <thead>
                <tr><th>Zboží</th><th>Regál</th><th>Sklad / kapacita</th><th>Na cestě</th><th>Prodej / den</th><th>Vydrží</th><th>Doporučeno</th><th>Objednat</th><th style={{ textAlign: "right" }}>Cena</th></tr>
              </thead>
              <tbody>
                {grouped.map(({ c, items }) => [
                  <tr key={c.name} className="cat"><td colSpan={9}>{c.icon} {c.name}</td></tr>,
                  ...items.map((p) => {
                    const dl = daysLeft(p, day);
                    const rec = recommendQty(p, absHour, day);
                    const q = qty[p.id] ?? 0;
                    const pack = packOf(p);
                    const cap = whCap(p);
                    const fill = (p.warehouse + p.ordered + q) / cap;
                    const expired = p.shelf > 0 && p.expires < day;
                    return (
                      <tr key={p.id} className={q > 0 ? "has" : ""}>
                        <td className="ord-name"><strong>{p.name}{isBake(p) ? " – polotovar" : ""}</strong><small>{money(p.price)} · balení {pack} ks · {isBake(p) ? `mražený polotovar, po upečení vydrží ${p.shelfLife} d` : `trvanlivost ${p.shelfLife > 60 ? "dlouhá" : `${p.shelfLife} d`}`}</small></td>
                        <td>{p.shelf}/{p.max}{expired && <div style={{ color: "#b42318", fontSize: 11, fontWeight: 700 }}>prošlé</div>}</td>
                        <td>
                          {p.warehouse} / {cap}
                          <div className="ord-bar"><i style={{ width: `${Math.min(100, fill * 100)}%`, background: fill > 0.95 ? "#d92d20" : fill > 0.75 ? "#f59e0b" : "#2563eb" }} /></div>
                        </td>
                        <td>{p.ordered ? <span title={inboundOf(p).map((x) => `${x.qty} ks · ${hourLabel(x.at, day)}${x.express ? " (expres)" : ""}`).join("\n")}>{p.ordered} ks{inboundOf(p).some((x) => x.express) ? " ⚡" : ""}<div style={{ fontSize: 11, color: "#667085" }}>{p.orderAt != null ? hourLabel(p.orderAt, day) : ""}</div></span> : <span style={{ color: "#98a2b3" }}>–</span>}</td>
                        <td>{Math.round(dailySales(p))} ks</td>
                        <td><span className={`ord-days ${dl < 1 ? "bad" : dl < 2 ? "warn" : "ok"}`}>{dl >= 30 ? "30+ d" : `${dl.toFixed(1).replace(".", ",")} d`}</span></td>
                        <td><button className="ord-rec" disabled={rec === 0} onClick={() => set(p, rec)} title="Kliknutím převezmeš">{rec ? `${rec} ks` : "není třeba"}</button></td>
                        <td>
                          <span className="ord-qty">
                            <button onClick={() => set(p, q - pack)} aria-label="Méně">−</button>
                            <input value={q || ""} placeholder="0" inputMode="numeric" onChange={(e) => set(p, Number(e.target.value.replace(/\D/g, "")) || 0)} />
                            <button onClick={() => set(p, q + pack)} aria-label="Více" disabled={room(p) - q < 1}>+</button>
                          </span>
                          {room(p) === 0 && <div style={{ fontSize: 11, color: "#b42318", fontWeight: 700 }}>sklad plný</div>}
                        </td>
                        <td style={{ textAlign: "right", fontWeight: 700, whiteSpace: "nowrap" }}>{q ? money(orderCost(p, q)) : "–"}</td>
                      </tr>
                    );
                  }),
                ])}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="ord-sum">
        <div className="grow">
          {lines.length ? `${lines.length} položek · ${lines.reduce((n, x) => n + x.q, 0)} ks` : "Zatím nic v objednávce – zadej množství nebo převezmi doporučení."}
          {express && fee > 0 && <div>Příplatek za expres: {money(fee)}</div>}
          {total > cash && lines.length > 0 && <div className="warn">Na účtu je jen {money(cash)} – účet půjde do mínusu.</div>}
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 12, color: "rgba(255,255,255,.7)" }}>Celkem</div>
          <strong>{money(total)}</strong>
        </div>
        <button className={`ord-btn primary ${express ? "exp" : ""}`} disabled={!lines.length} onClick={send}>
          {express ? `⚡ Odeslat expres (do ${EXPRESS_HOURS} h)` : `Odeslat objednávku · závoz ${hourLabel(T, day)}`}
        </button>
      </div>
    </div>
  );
}

/* ---------- Pekárna: pec na 4 druhy pečiva ---------- */
/* ---------- Pekárna: plechy, večerní sleva, statistika a plán pečení ---------- */
// Mražené pečivo se ve skladu počítá na plechy (pl.), rozbalený plech na kusy.
const TRAY_SIZE: Record<string, number> = { roh: 30, rcz: 24, hou: 24, kai: 20, bag: 12, bgc: 12, chl: 6, chv: 6, cro: 16, crc: 16, kob: 20, don: 12, lou: 20, pre: 15, sat: 15, pbg: 10, muf: 12 };
const trayOf = (p: { id: string }) => TRAY_SIZE[p.id] ?? 12;
const trayText = (p: { id: string }, qty: number) => {
  const t = trayOf(p);
  const full = Math.floor(qty / t), rest = qty % t;
  return rest ? `${full} pl. + ${rest} ks` : `${full} pl.`;
};
const kc = (v: number) => `${v.toFixed(2).replace(".", ",")} Kč`;

// Večerní sleva: po 19:00 zlevní člověk na čerstvosti pečivo, které ten den končí.
// Cena neklesne pod nákupní cenu + 2 Kč; u zboží do 10 Kč stačí, aby nebylo ve ztrátě.
const EVENING_DISCOUNT_HOUR = 19;
const EVENING_MIN_PROFIT = 2;
const EVENING_CHEAP_PRICE = 10;
const eveningFloor = (p: { price: number }) => p.price * PURCHASE_RATIO + (p.price < EVENING_CHEAP_PRICE ? 0 : EVENING_MIN_PROFIT);
const eveningPct = (p: { price: number }) => {
  const pct = Math.floor((1 - eveningFloor(p) / p.price) * 100);
  return pct >= 5 ? Math.min(50, pct) : 0;
};

// Statistika pečení: za každý den a druh – prodáno (s), z toho ve slevě (d), odepsáno (w), upečeno (b), stav regálu ráno (start).
type BakeRec = { s: number; d: number; start?: number; b?: number; w?: number };
type BakeStats = Record<string, Record<string, BakeRec>>;
type BakePlan = Record<string, Record<string, number>>; // den v týdnu (0 = pondělí) → druh → počet plechů
const addBakeSale = (stats: BakeStats, day: number, p: Product, n: number, discounted: boolean): BakeStats => {
  const key = String(day);
  const rec = stats[key]?.[p.id] ?? { s: 0, d: 0, start: p.shelf };
  return { ...stats, [key]: { ...(stats[key] ?? {}), [p.id]: { ...rec, s: rec.s + n, d: rec.d + (discounted ? n : 0) } } };
};
const defaultTrays = (p: Product) => Math.max(1, Math.ceil(dailySales(p) / trayOf(p)));
const planTrays = (plan: BakePlan, p: Product, wd: number) => plan[String(wd)]?.[p.id] ?? defaultTrays(p);
type BakeAvg = { n: number; b: number; s: number; d: number; w: number };
// Průměr za poslední (nejvýš) 4 stejné dny v týdnu.
const bakeAverage = (stats: BakeStats, productId: string, wd: number, today: number): BakeAvg | null => {
  const recs: BakeRec[] = [];
  for (let dd = today - 1; dd >= 1 && dd >= today - 60 && recs.length < 4; dd--) {
    if (weekdayIndex(dd) !== wd) continue;
    const r = stats[String(dd)]?.[productId];
    if (r && r.b != null) recs.push(r);
  }
  if (!recs.length) return null;
  const avg = (f: (r: BakeRec) => number) => Math.round(recs.reduce((n, r) => n + f(r), 0) / recs.length);
  return { n: recs.length, b: avg((r) => r.b ?? 0), s: avg((r) => r.s), d: avg((r) => r.d), w: avg((r) => r.w ?? 0) };
};
const suggestTrays = (p: Product, a: BakeAvg): { trays: number; why: string } => {
  const soldOut = a.w === 0 && a.d === 0 && a.s >= a.b * 0.97;
  const trays = Math.max(1, Math.ceil(a.s / trayOf(p)) + (soldOut ? 1 : 0));
  return { trays, why: soldOut ? "vyprodalo se" : a.w > 0 ? "zbývalo, odepisovalo se" : a.d > 0 ? "zbývalo do slevy" : "podle prodeje" };
};
const buildBakePlan = (products: Product[], stats: BakeStats, today: number, prev: BakePlan): BakePlan => {
  const next: BakePlan = { ...prev };
  for (let wd = 0; wd < 7; wd++) {
    const row = { ...(prev[String(wd)] ?? {}) };
    products.filter(isBake).forEach((p) => { const a = bakeAverage(stats, p.id, wd, today); if (a) row[p.id] = suggestTrays(p, a).trays; });
    next[String(wd)] = row;
  }
  return next;
};
const BAKE_COLS = "minmax(180px, 2fr) 1.2fr 1.3fr 1.6fr 2fr";
const BAKE_STAT_COLS = "minmax(180px, 2fr) 1fr 1fr 1fr 1fr 1fr 2fr";

function BakeryPanel({ products, day, hour, woList, stats, plan, onApplyPlan, freshName, eveningOn, onEvening }: {
  products: Product[];
  day: number;
  hour: number;
  woList: WriteOffRec[];
  stats: BakeStats;
  plan: BakePlan;
  onApplyPlan: () => void;
  freshName: string | null;
  eveningOn: boolean;
  onEvening: (on: boolean) => void;
}) {
  const todayWd = weekdayIndex(day);
  const [wd, setWd] = useState(todayWd);
  const [showAll, setShowAll] = useState(false);
  const bake = products.filter(isBake).sort((a, b) => LEVELS[levelOf(b, day)].rank - LEVELS[levelOf(a, day)].rank || a.name.localeCompare(b.name, "cs"));
  const shown = showAll ? bake : bake.slice(0, 8);
  const dueTonight = bake.filter((p) => p.shelf > 0 && p.expires <= day && !p.discount && eveningPct(p) > 0);
  const hasData = bake.some((p) => bakeAverage(stats, p.id, wd, day));
  const head = { display: "grid", gap: 12, padding: "8px 10px", background: "#f8fafc", fontSize: 11, fontWeight: 700, letterSpacing: ".4px", color: "#5b6676" };
  const line = { display: "grid", gap: 12, alignItems: "center", padding: "8px 10px", borderTop: "1px solid #edf0f4", fontSize: 13 };
  return (
    <>
      <div className="panel subpage-panel" style={{ display: "flex", flexWrap: "wrap", gap: "10px 20px", alignItems: "center", background: eveningOn ? "#f1f6ff" : "#f8fafc", borderColor: eveningOn ? "#c7d7f7" : "#e5e9ef" }}>
        <div style={{ flex: "1 1 420px" }}>
          <strong style={{ display: "block", fontSize: 15, color: eveningOn ? "#1a3a8a" : "#344054" }}>
            Večerní sleva pečiva · {eveningOn ? (hour >= EVENING_DISCOUNT_HOUR ? "dnes už proběhla" : `dnes v ${EVENING_DISCOUNT_HOUR}:00`) : "vypnuto"}
          </strong>
          <span style={{ fontSize: 13, color: "#344054" }}>
            Pečivo, které dnes končí, zlevní člověk na čerstvosti. Cena neklesne pod nákup + {EVENING_MIN_PROFIT} Kč; u zboží do {EVENING_CHEAP_PRICE} Kč stačí, aby nebylo ve ztrátě.
            {eveningOn && hour < EVENING_DISCOUNT_HOUR ? ` Dnes se to týká ${dueTonight.length} ${czPlural(dueTonight.length, "druhu", "druhů", "druhů")}.` : ""}
          </span>
        </div>
        <div style={{ fontSize: 13, color: freshName ? "#344054" : "#b42318", fontWeight: freshName ? 400 : 700 }}>
          {freshName ? <>Čerstvost teď: <strong>{freshName}</strong></> : "Na směně teď nikdo nemá čerstvost"}
        </div>
        <button className="skip-button" onClick={() => onEvening(!eveningOn)}>{eveningOn ? "Vypnout večerní slevu" : "Zapnout večerní slevu"}</button>
      </div>

      <div className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Plán pečení · {WEEKDAYS[todayWd].toLowerCase()}</h2>
            <p>Sklad se počítá na plechy (pl.), rozbalený plech na kusy. Plán je vodítko, kolik plechů dnes upéct – každé pondělí se sám upraví podle prodejů.</p>
          </div>
        </div>
        <div style={{ overflowX: "auto" }}>
          <div style={{ minWidth: 900 }}>
            <div style={{ ...head, gridTemplateColumns: BAKE_COLS }}><span>DRUH · PLECH</span><span>NA PRODEJNĚ</span><span>SKLAD</span><span>DNES UPEČENO / PLÁN</span><span>VEČERNÍ SLEVA</span></div>
            {shown.map((p) => {
              const t = trayOf(p);
              const rec = stats[String(day)]?.[p.id];
              const wo = woList.filter((w) => w.day === day && w.productId === p.id).reduce((n, w) => n + w.qty, 0);
              const baked = rec?.start == null ? null : Math.max(0, rec.s + wo + p.shelf - rec.start);
              const target = planTrays(plan, p, todayWd);
              const done = baked == null ? 0 : Math.round((baked / t) * 10) / 10;
              const lvl = levelOf(p, day);
              const pct = eveningPct(p);
              return (
                <div key={p.id} style={{ ...line, gridTemplateColumns: BAKE_COLS, background: lvl === "out" || lvl === "low" ? "#fffaf0" : undefined }}>
                  <div><strong style={{ display: "block", fontSize: 14 }}>{p.name}</strong><span style={{ fontSize: 12, color: "#5b6676" }}>plech {t} ks · {kc(p.price)}</span></div>
                  <span style={{ color: lvl === "out" || lvl === "low" ? "#9a3412" : undefined, fontWeight: lvl === "out" || lvl === "low" ? 700 : 400 }}>{p.shelf} / {p.max} ks</span>
                  <div><strong style={{ color: p.warehouse < t ? "#9a3412" : undefined }}>{trayText(p, p.warehouse)}</strong>{p.ordered > 0 && <span style={{ display: "block", fontSize: 12, color: "#5b6676" }}>{trayText(p, p.ordered)} na cestě</span>}</div>
                  <div>
                    <div aria-hidden="true" style={{ height: 6, borderRadius: 4, background: "#edf0f4", overflow: "hidden" }}><div style={{ width: `${Math.min(100, Math.round((done / target) * 100))}%`, height: "100%", background: done >= target ? "#16803d" : "#2463eb" }} /></div>
                    <span style={{ fontSize: 12, color: "#475467" }}>{baked == null ? `— / ${target} pl. · počítá se od zítřka` : `${String(done).replace(".", ",")} / ${target} pl.${done >= target ? " · hotovo" : ""}`}</span>
                  </div>
                  <div>
                    {p.discount ? <strong style={{ color: "#16743a" }}>zlevněno −{discPct(p)} % · {kc(p.price * (1 - discPct(p) / 100))}</strong>
                      : p.shelf === 0 ? <span style={{ color: "#5b6676" }}>regál je prázdný</span>
                      : p.expires > day ? <span style={{ color: "#5b6676" }}>končí {p.expires === day + 1 ? "zítra" : `za ${p.expires - day} dny`} · dnes se nezlevňuje</span>
                      : pct === 0 ? <span style={{ color: "#5b6676" }}>sleva by šla pod náklady</span>
                      : <><strong>{kc(p.price * (1 - pct / 100))}</strong> <span style={{ fontSize: 12, color: "#5b6676" }}>· −{pct} % · {p.price < EVENING_CHEAP_PRICE ? "bez ztráty" : `zisk ${EVENING_MIN_PROFIT} Kč`}</span></>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        {bake.length > 8 && <button className="text-button" style={{ marginTop: 10 }} onClick={() => setShowAll((v) => !v)}>{showAll ? "Zobrazit méně" : `Zobrazit dalších ${bake.length - 8} druhů`}</button>}
      </div>

      <div className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Statistika pečení · {WEEKDAYS[wd].toLowerCase()}</h2>
            <p>Každý den se zapisuje, kolik se upeklo, prodalo, zlevnilo a odepsalo. Průměr je z posledních (nejvýš) 4 stejných dnů v týdnu.</p>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <select value={wd} onChange={(e) => setWd(Number(e.target.value))} aria-label="Den v týdnu" style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #d0d5dd", fontSize: 13 }}>
              {WEEKDAYS.map((n, i) => <option key={n} value={i}>{n}</option>)}
            </select>
            <button className="start-button" disabled={!hasData} onClick={onApplyPlan} title="Přepíše plán pečení na všechny dny v týdnu podle průměrů">Použít návrhy hned</button>
          </div>
        </div>
        {!hasData && <div className="empty-employees">Pro tento den zatím nejsou data – statistika se začne plnit první půlnocí po nasazení.</div>}
        {hasData && (
          <div style={{ overflowX: "auto" }}>
            <div style={{ minWidth: 900 }}>
              <div style={{ ...head, gridTemplateColumns: BAKE_STAT_COLS }}><span>DRUH</span><span>UPEČENO ⌀</span><span>PRODÁNO ⌀</span><span>ZLEVNĚNO ⌀</span><span>ODEPSÁNO ⌀</span><span>PLÁN TEĎ</span><span>NÁVRH</span></div>
              {bake.map((p) => {
                const a = bakeAverage(stats, p.id, wd, day);
                if (!a) return null;
                const now = planTrays(plan, p, wd);
                const sg = suggestTrays(p, a);
                return (
                  <div key={p.id} style={{ ...line, gridTemplateColumns: BAKE_STAT_COLS }}>
                    <strong>{p.name}</strong><span>{a.b} ks</span><span>{a.s} ks</span><span>{a.d} ks</span>
                    <span style={{ color: a.w > 0 ? "#9f1c12" : undefined, fontWeight: a.w > 0 ? 700 : 400 }}>{a.w} ks</span>
                    <span>{now} pl.</span>
                    <span><strong style={{ color: sg.trays > now ? "#16743a" : sg.trays < now ? "#9a3412" : undefined }}>{sg.trays} pl.</strong> <span style={{ fontSize: 12, color: "#5b6676" }}>· {sg.trays === now ? "beze změny" : `${sg.trays > now ? "+" : "−"}${Math.abs(sg.trays - now)} pl., ${sg.why}`}{a.n < 4 ? ` · z ${a.n} ${czPlural(a.n, "dne", "dnů", "dnů")}` : ""}</span></span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

const STOCK_COLS = "minmax(180px, 1.8fr) minmax(140px, 1.3fr) minmax(140px, 1.3fr) minmax(110px, 1fr) minmax(120px, 1fr) minmax(260px, 2.1fr)";

function OvenPanel({ products, tasks, employees, day, actions }: {
  products: Product[];
  tasks: StockTask[];
  employees: Employee[];
  day: number;
  actions: StockActions;
}) {
  const [sel, setSel] = useState<string[]>([]);
  const [baker, setBaker] = useState("");
  const bake = products.filter(isBake);
  const inOven = tasks.filter((t) => bake.some((p) => p.id === t.productId));
  const free = Math.max(0, OVEN_SLOTS - inOven.length);
  const options = bake
    .filter((p) => p.warehouse > 0 && !tasks.some((t) => t.productId === p.id))
    .sort((a, b) => LEVELS[levelOf(b, day)].rank - LEVELS[levelOf(a, day)].rank || a.shelf / a.max - b.shelf / b.max);
  const workers = bake.length ? actions.workersFor(bake[0].id) : [];
  const usable = workers.filter((w) => !w.disabled);
  const chosenBaker = usable.find((w) => w.id === baker) ?? usable[0];
  const picked = sel.filter((id) => options.some((p) => p.id === id)).slice(0, free);
  const toggle = (id: string) => setSel((l) => (l.includes(id) ? l.filter((x) => x !== id) : l.length >= free ? l : [...l, id]));
  const suggest = () => setSel(options.filter((p) => levelOf(p, day) !== "ok" || p.shelf < p.max * 0.5).slice(0, free).map((p) => p.id));
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? "";
  return (
    <div style={{ border: "1px solid #fed7aa", background: "linear-gradient(135deg, #fff7ed, #ffffff)", borderRadius: 18, padding: 16, margin: "0 0 14px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <span style={{ width: 36, height: 36, borderRadius: 10, background: "#c2410c", color: "#fff", display: "grid", placeItems: "center", fontWeight: 800 }}>◐</span>
        <div style={{ flex: 1, minWidth: 200 }}>
          <strong style={{ display: "block", fontSize: 16, color: "#101828" }}>Pekárna – pec</strong>
          <small style={{ color: "#667085" }}>Najednou se vejdou {OVEN_SLOTS} druhy pečiva. Péct smí jen lidé se zaměřením Pekárna.</small>
        </div>
        <span style={{ fontWeight: 800, color: free ? "#067647" : "#b42318", background: "#fff", border: "1px solid #fed7aa", borderRadius: 20, padding: "3px 12px", fontSize: 13 }}>
          V peci {inOven.length}/{OVEN_SLOTS}
        </span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${OVEN_SLOTS}, minmax(0, 1fr))`, gap: 8, marginBottom: 12 }}>
        {Array.from({ length: OVEN_SLOTS }, (_, i) => {
          const t = inOven[i];
          const p = t ? products.find((x) => x.id === t.productId) : undefined;
          return (
            <div key={i} style={{ border: t ? "1px solid #fdba74" : "1.5px dashed #fed7aa", background: t ? "#fff" : "rgba(255,255,255,.6)", borderRadius: 12, padding: 10, minHeight: 64 }}>
              {t && p ? (
                <>
                  <strong style={{ display: "block", fontSize: 13, color: "#101828" }}>{p.name}</strong>
                  <RestockBar task={t} name={nameOf(t.employeeId)} />
                </>
              ) : <span style={{ color: "#c2410c", fontSize: 12, fontWeight: 700 }}>Místo {i + 1} – volné</span>}
            </div>
          );
        })}
      </div>
      {free > 0 && (
        <>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            {options.length === 0 && <span style={{ fontSize: 13, color: "#667085" }}>Není z čeho péct – objednej polotovary (Zásoby → Objednávka zboží).</span>}
            {options.map((p) => {
              const on = picked.includes(p.id);
              const lvl = levelOf(p, day);
              return (
                <button key={p.id} onClick={() => toggle(p.id)} disabled={!on && picked.length >= free}
                  style={{ font: "inherit", fontSize: 12, fontWeight: 700, borderRadius: 20, padding: "5px 11px", cursor: "pointer",
                    border: `1px solid ${on ? "#c2410c" : "#e4e7ec"}`, background: on ? "#c2410c" : "#fff", color: on ? "#fff" : "#344054", opacity: !on && picked.length >= free ? 0.5 : 1 }}>
                  {on ? "✓ " : ""}{p.name} · {p.shelf}/{p.max}{lvl === "out" ? " · došlo" : lvl === "low" ? " · dochází" : lvl === "expired" ? " · staré" : ""}
                </button>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button className="skip-button" onClick={suggest} disabled={!options.length}>Vybrat, co dochází</button>
            <select className="assign-select" value={chosenBaker?.id ?? ""} onChange={(e) => setBaker(e.target.value)} style={{ maxWidth: 360 }}>
              {usable.length === 0 && <option value="">Na směně není volný pekař (zaměření Pekárna)</option>}
              {workers.map((w) => <option key={w.id} value={w.id} disabled={w.disabled}>{w.label}{w.disabled ? ` – ${w.reason}` : ""}</option>)}
            </select>
            <button className="start-button" disabled={!picked.length || !chosenBaker}
              onClick={() => { if (chosenBaker) { actions.bakeBatch(picked, chosenBaker.id); setSel([]); } }}>
              ◐ Péct {picked.length ? `${picked.length}/${free}` : ""}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// Seznam toho, co lidé doplnili sami, když jsi nebyl(a) přihlášen(a) – odklikáš to.
function AwayPanel({ list, dateOf, onConfirm, onOrder }: {
  list: AwayRestock[];
  dateOf: (d: number) => string;
  onConfirm: (ids: string[]) => void;
  onOrder: (productId: string) => void;
}) {
  const done = list.filter((r) => r.kind !== "Chybí ve skladu");
  const miss = list.filter((r) => r.kind === "Chybí ve skladu");
  const Row = ({ r }: { r: AwayRestock }) => (
    <div className="add-row" style={{ alignItems: "center" }}>
      <span style={{ flex: 1, minWidth: 220, fontSize: 13, color: "#344054" }}>
        <strong>{r.kind === "Chybí ve skladu" ? "⚠" : r.kind === "Upečeno" ? "◐" : "▣"} {r.name}</strong>
        <small style={{ color: "#667085", marginLeft: 6 }}>{r.category}</small><br />
        <small style={{ color: "#667085" }}>
          {r.kind === "Chybí ve skladu"
            ? "skoro došlo, ale ve skladu nic není – je potřeba objednat"
            : `${r.kind.toLowerCase()} ${r.qty} ks · ${r.by}${r.removed ? ` · vyřadil(a) ${r.removed} ks prošlého` : ""}`}
          {` · ${dateOf(r.day)} ${r.time}`}
        </small>
      </span>
      {r.kind === "Chybí ve skladu" && <button className="speed-button" onClick={() => onOrder(r.productId)}>Objednat</button>}
      <button className="speed-button selected" onClick={() => onConfirm([r.id])}>✓ Potvrdit</button>
    </div>
  );
  return (
    <div className="panel subpage-panel">
      <div className="panel-heading">
        <div>
          <h2>Doplněno bez tebe</h2>
          <p>Když nejsi přihlášený(á), lidé na směně sami doplní a upečou, co skoro dochází. Tady to zkontroluješ a odklikneš – potvrzený úkol se člověku započítá do statistik.</p>
        </div>
        {list.length > 0 && <button className="start-button" onClick={() => onConfirm(list.map((r) => r.id))}>✓ Potvrdit vše ({list.length})</button>}
      </div>
      {list.length === 0 && <p style={{ color: "#667085", fontSize: 13 }}>✓ Nic nečeká na potvrzení.</p>}
      {miss.length > 0 && (
        <>
          <div className="panel-heading" style={{ marginTop: 6 }}><div><h2 style={{ fontSize: 15 }}>Chybí ve skladu ({miss.length})</h2><p>Tohle doplnit nešlo – objednej to v Objednávce zboží nebo tlačítkem Objednat.</p></div></div>
          {miss.map((r) => <Row key={r.id} r={r} />)}
        </>
      )}
      {done.length > 0 && (
        <>
          <div className="panel-heading" style={{ marginTop: 6 }}><div><h2 style={{ fontSize: 15 }}>Doplněno a upečeno ({done.length})</h2></div></div>
          {done.map((r) => <Row key={r.id} r={r} />)}
        </>
      )}
    </div>
  );
}

function StockPage({ products, day, tasks, employees, actions, writeOffs, absHour, cash, woList, dateOf, clock, away, onConfirmAway, hour, bakeStats, bakePlan, onApplyBakePlan, freshName, eveningOn, onEvening }: {
  hour: number;
  bakeStats: BakeStats;
  bakePlan: BakePlan;
  onApplyBakePlan: () => void;
  freshName: string | null;
  eveningOn: boolean;
  onEvening: (on: boolean) => void;
  away: AwayRestock[];
  onConfirmAway: (ids: string[]) => void;
  woList: WriteOffRec[];
  dateOf: (d: number) => string;
  clock: string;
  absHour: number;
  cash: number;
  products: Product[];
  day: number;
  tasks: StockTask[];
  employees: Employee[];
  actions: StockActions;
  writeOffs: number;
}) {
  const [cat, setCat] = useState<Category | "Vše">("Vše");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"Vše" | "Problémy" | "Expirace" | Level>("Problémy"); // výchozí pohled: jen to, co je potřeba řešit
  const [view, setView] = useState<"stock" | "bake" | "order" | "wo" | "away" | "incoming">(away.length ? "away" : "stock");
  // Všechny objednávky na cestě, seřazené podle toho, kdy dorazí.
  const incoming = products.flatMap((p) => inboundOf(p).map((x, i) => ({ key: `${p.id}-${i}`, p, ...x }))).sort((a, b) => a.at - b.at || a.p.name.localeCompare(b.p.name, "cs"));
  const nearList = products.filter((p) => p.warehouse > 0 && !tasks.some((t) => t.productId === p.id) && ((p.shelf > 0 && p.expires < day) || nearLow(p)));

  const count = (l: Level) => products.filter((p) => levelOf(p, day) === l).length;
  const q = query.trim().toLowerCase();
  const visible = products
    .filter((p) => cat === "Vše" || p.category === cat)
    .filter((p) => !q || p.name.toLowerCase().includes(q))
    .filter((p) => filter === "Vše" || filter === "Expirace" || (filter === "Problémy" ? levelOf(p, day) !== "ok" : levelOf(p, day) === filter))
    .sort((a, b) => filter === "Expirace"
      // Expiruje nejdřív: podle toho, kolik dní zbývá do konce spotřeby; prázdné regály (nic neexpiruje) na konec.
      ? Number(a.shelf === 0) - Number(b.shelf === 0) || a.expires - b.expires || a.name.localeCompare(b.name, "cs")
      : LEVELS[levelOf(b, day)].rank - LEVELS[levelOf(a, day)].rank);
  const value = products.reduce((sum, p) => sum + (p.shelf + p.warehouse) * p.price, 0);
  const problemCount = products.filter((p) => levelOf(p, day) !== "ok").length;
  const scopeAll = products.filter((p) => cat === "Vše" || p.category === cat).length;
  const scopeProblems = products.filter((p) => (cat === "Vše" || p.category === cat) && levelOf(p, day) !== "ok").length;

  return (
    <div style={{ marginTop: 22 }}>
      <div className="stats-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
        <div className="stat-card"><div className="stat-top"><span>Dochází</span><span className="stat-icon gold">!</span></div><div className="stat-value">{count("low")}</div><div className="stat-foot muted">Pod minimem na prodejně</div></div>
        <div className="stat-card"><div className="stat-top"><span>Došlo</span><span className="stat-icon orange">!</span></div><div className="stat-value">{count("out")}</div><div className="stat-foot muted">Prázdné místo v regálu</div></div>
        <div className="stat-card"><div className="stat-top"><span>Prošlé</span><span className="stat-icon orange" style={{ background: "#feeceb", color: "#b42318" }}>!</span></div><div className="stat-value">{count("expired")}</div><div className="stat-foot muted">Musí se hned odepsat</div></div>
        <div className="stat-card" style={{ background: "#f1f6ff", borderColor: "#c7d7f7" }}><div className="stat-top"><span>Brzy expiruje</span><span className="stat-icon blue">◷</span></div><div className="stat-value">{count("soon")}</div><div className="stat-foot muted">Končí dnes nebo zítra · zlevnit</div></div>
        <div className="stat-card" style={writeOffs > 0 ? { background: "#fff5f5", borderColor: "#f0caca" } : undefined}><div className="stat-top"><span>Odpisy dnes</span><span className="stat-icon orange" style={{ background: "#feeceb", color: "#b42318" }}>✕</span></div><div className="stat-value" style={writeOffs > 0 ? { color: "#9f1c12" } : undefined}>{money(writeOffs)}</div><div className="stat-foot muted">{woList.filter((w) => w.day === day).length} položek · zboží za {money(value)}</div></div>
      </div>

      <style>{WO_CSS}</style>
      <div className="time-controls" style={{ margin: "18px 0 0" }}>
        <button className={`speed-button ${view === "stock" ? "selected" : ""}`} onClick={() => setView("stock")}>▥ Zásoby</button>
        <button className={`speed-button ${view === "bake" ? "selected" : ""}`} onClick={() => setView("bake")}>◐ Pekárna</button>
        <button className={`speed-button ${view === "order" ? "selected" : ""}`} onClick={() => setView("order")}>
          ▤ Objednávka zboží{products.some((p) => daysLeft(p, day) < 1 && whCap(p) - p.warehouse - p.ordered > 0) ? " · !" : ""}
        </button>
        <button className={`speed-button ${view === "incoming" ? "selected" : ""}`} onClick={() => setView("incoming")}>
          🚚 Objednáno · na cestě{incoming.length ? ` (${incoming.length})` : ""}
        </button>
        <button className={`speed-button ${view === "wo" ? "selected" : ""}`} onClick={() => setView("wo")}>
          ✕ Odpisy{woList.some((w) => w.day === day) ? ` · dnes ${woList.filter((w) => w.day === day).length}` : ""}
        </button>
        <button className={`speed-button ${view === "away" ? "selected" : ""}`} onClick={() => setView("away")}>
          ▣ Doplněno bez tebe{away.length ? ` · ${away.length}` : ""}
        </button>
      </div>
      {view === "stock" && nearList.length > 0 && (
        <div className="add-row" style={{ marginTop: 12, alignItems: "center", background: nearList.length ? "#fffbeb" : "#f0fdf4", borderRadius: 12, padding: "10px 14px" }}>
          <span style={{ flex: 1, minWidth: 220, fontSize: 13, color: "#344054" }}>
            <strong>{nearList.length ? `Skoro dochází: ${nearList.length} položek` : "✓ Regály jsou dost plné"}</strong><br />
            <small style={{ color: "#667085" }}>
              {nearList.length ? nearList.slice(0, 6).map((p) => `${p.name} (${p.shelf}/${p.max})`).join(", ") + (nearList.length > 6 ? "…" : "") : "Nic není pod půldruhým minimem."}
            </small>
          </span>
          {nearList.length > 0 && <button className="start-button" onClick={actions.restockLow}>▣ Poslat doplnit vše</button>}
        </div>
      )}
      {view === "incoming" && (
        <div className="panel subpage-panel">
          <div className="panel-heading">
            <div>
              <h2>Objednané zboží na cestě</h2>
              <p>{incoming.length ? `${incoming.length} objednávek · ${incoming.reduce((n, x) => n + x.qty, 0)} ks · běžné dorazí ranním závozem v 6:00, expres do 2 hodin` : "Teď nic objednaného není."}</p>
            </div>
          </div>
          {[...new Set(incoming.map((x) => x.at))].map((at) => {
            const group = incoming.filter((x) => x.at === at);
            return (
              <div key={at} style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "#344054", padding: "6px 0", borderBottom: "1px solid #eaecf0" }}>
                  🚚 Dorazí {hourLabel(at, day)}{group.some((x) => x.express) ? " · ⚡ expres" : " · ranní závoz"} <span style={{ color: "#667085", fontWeight: 500 }}>· {group.length} druhů, {group.reduce((n, x) => n + x.qty, 0)} ks</span>
                </div>
                {group.map((x) => (
                  <div className="add-row" key={x.key} style={{ alignItems: "center" }}>
                    <span style={{ flex: 1, minWidth: 200, fontSize: 13, color: "#344054" }}>
                      <strong>{x.p.name}</strong> <small style={{ color: "#667085" }}>· {x.p.category}</small>
                    </span>
                    <span style={{ fontSize: 13, minWidth: 90 }}><strong>{x.qty} ks</strong>{x.express ? " ⚡" : ""}</span>
                    <span style={{ fontSize: 12, color: "#667085", minWidth: 190 }}>teď: regál {x.p.shelf}/{x.p.max} · sklad {x.p.warehouse}</span>
                    <span style={{ fontSize: 12, color: "#667085", minWidth: 110 }}>≈ {money(orderCost(x.p, x.qty))}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
      {view === "incoming" ? null : view === "bake" ? (
        <>
          <OvenPanel products={products} tasks={tasks} employees={employees} day={day} actions={actions} />
          <BakeryPanel products={products} day={day} hour={hour} woList={woList} stats={bakeStats} plan={bakePlan} onApplyPlan={onApplyBakePlan} freshName={freshName} eveningOn={eveningOn} onEvening={onEvening} />
        </>
      ) : view === "away" ? <AwayPanel list={away} dateOf={dateOf} onConfirm={onConfirmAway} onOrder={actions.order} /> : view === "wo" ? <WriteOffPanel list={woList} day={day} dateOf={dateOf} clock={clock} /> : view === "order" ? <OrderPanel products={products} day={day} absHour={absHour} cash={cash} onSend={actions.placeOrder} /> : (
      <div className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Zboží podle kategorií</h2>
            <p>Žlutý vykřičník = dochází, oranžový = došlo, červený = prošlé, modrý = brzy expiruje.</p>
          </div>
        </div>

        <div className="coverage" style={{ marginBottom: 12 }}>
          <div className="coverage-item" style={{ cursor: "pointer", borderColor: cat === "Vše" ? "#2463eb" : undefined, background: cat === "Vše" ? "#f1f6ff" : undefined }} onClick={() => setCat("Vše")}>
            <span>Všechny kategorie</span>
            <strong>{problemCount ? `${problemCount} k řešení` : "✓ OK"}</strong>
            <span>{products.length} položek</span>
          </div>
          {CATEGORIES.map((c) => {
            const items = products.filter((p) => p.category === c.name);
            const problems = items.filter((p) => levelOf(p, day) !== "ok");
            const on = cat === c.name;
            return (
              <div key={c.name} className={`coverage-item ${!on && problems.some((p) => ["expired", "out"].includes(levelOf(p, day))) ? "low" : ""}`}
                style={{ cursor: "pointer", borderColor: on ? "#2463eb" : undefined, background: on ? "#f1f6ff" : undefined }} onClick={() => setCat(on ? "Vše" : c.name)}>
                <span>{c.icon} {c.name}</span>
                <strong>{problems.length ? `${problems.length} k řešení` : "✓ OK"}</strong>
                <span>{c.note}</span>
              </div>
            );
          })}
        </div>
        {cat === "Pečivo" && (
          <div className="add-row" style={{ alignItems: "center", background: "#fff7ed", borderRadius: 10, padding: "8px 12px", marginBottom: 12 }}>
            <span style={{ flex: 1, fontSize: 13, color: "#344054" }}>Pec, plán pečení, plechy a večerní sleva jsou v záložce Pekárna.</span>
            <button className="start-button" onClick={() => setView("bake")}>◐ Otevřít Pekárnu</button>
          </div>
        )}

        <div className="toolbar">
          <div role="group" aria-label="Co zobrazit" style={{ display: "flex", border: "1px solid #d5dce5", borderRadius: 8, overflow: "hidden" }}>
            <button onClick={() => setFilter("Problémy")} aria-pressed={filter === "Problémy"} style={{ minHeight: 40, padding: "0 14px", border: 0, cursor: "pointer", font: "inherit", background: filter === "Problémy" ? "#e8efff" : "#fff", color: filter === "Problémy" ? "#1a3a8a" : "#344054", fontWeight: filter === "Problémy" ? 700 : 600 }}>K řešení · {scopeProblems}</button>
            <button onClick={() => setFilter("Vše")} aria-pressed={filter === "Vše"} style={{ minHeight: 40, padding: "0 14px", border: 0, borderLeft: "1px solid #d5dce5", cursor: "pointer", font: "inherit", background: filter === "Vše" ? "#e8efff" : "#fff", color: filter === "Vše" ? "#1a3a8a" : "#344054", fontWeight: filter === "Vše" ? 700 : 600 }}>Všechno · {scopeAll}</button>
          </div>
          <input placeholder="Hledat zboží…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Filtr podle stavu">
            <option value="Problémy">Jen k řešení</option>
            <option value="Vše">Všechno</option>
            <option value="Expirace">⏳ Expiruje nejdřív</option>
            {(["expired", "out", "low", "soon", "ok"] as Level[]).map((l) => <option key={l} value={l}>{LEVELS[l].label}</option>)}
          </select>
          <button className={`speed-button ${filter === "Expirace" ? "selected" : ""}`} title="Všechno zboží seřazené podle toho, kdy mu končí spotřeba"
            onClick={() => setFilter(filter === "Expirace" ? "Problémy" : "Expirace")}>⏳ Expiruje nejdřív</button>
        </div>

        <div className="employee-table roster">
          <div className="table-header" style={{ gridTemplateColumns: STOCK_COLS }}>
            <span>ZBOŽÍ</span><span>NA PRODEJNĚ</span><span>SKLAD</span><span>TRVANLIVOST</span><span>STAV</span><span>AKCE</span>
          </div>
          {visible.length === 0 && <div className="empty-employees">Žádné zboží neodpovídá filtru.</div>}
          {filter === "Expirace" && visible.length > 0 && (
            <div className="empty-employees" style={{ textAlign: "left", padding: "8px 12px" }}>
              Seřazeno od zboží, kterému končí spotřeba nejdřív. Prázdné regály (nic neexpiruje) jsou na konci. Rychle končící zboží můžeš rovnou zlevnit tlačítkem % Zlevnit.
            </div>
          )}
          {visible.map((p) => {
            const level = levelOf(p, day);
            const left = p.expires - day;
            return (
              <div className="employee-row" key={p.id} style={{ gridTemplateColumns: STOCK_COLS }}>
                <div className="employee-name">
                  <div><strong>{p.name}</strong><span>{p.category} · {money(p.price)}</span></div>
                </div>
                <div className="performance">
                  <div className="performance-track"><span style={{ width: `${Math.min(100, Math.round((p.shelf / p.max) * 100))}%` }} /></div>
                  <small>{p.shelf} / {p.max} ks</small>
                </div>
                <div className="employee-pay"><strong>{isBake(p) ? trayText(p, p.warehouse) : `${p.warehouse} ks`}</strong><span>{p.ordered ? `+ ${isBake(p) ? trayText(p, p.ordered) : `${p.ordered} ks`} na cestě` : isBake(p) ? `plech ${trayOf(p)} ks · peče se na prodejně` : `min. na prodejně ${p.min}`}</span></div>
                <div className="employee-role">
                  {filter === "Expirace" && p.shelf > 0 ? (
                    // V režimu „Expiruje nejdřív“ ukáže přesný počet dní a datum i u trvanlivého zboží.
                    <span style={{ color: left <= 1 ? "#b42318" : left <= 3 ? "#b54708" : "#344054", fontWeight: left <= 3 ? 700 : 500 }}>
                      {left < 0 ? `Prošlo před ${-left} d` : left === 0 ? "Končí dnes" : left === 1 ? "Končí zítra" : `Ještě ${left} d`}
                      <small style={{ display: "block", color: "#667085", fontWeight: 400 }}>spotřebovat do {dateOf(p.expires)}</small>
                    </span>
                  ) : p.shelf === 0 ? "—" : p.shelfLife > 60 ? "Trvanlivé" : left < 0 ? `Prošlo před ${-left} d` : left === 0 ? "Končí dnes" : `Ještě ${left} d`}
                </div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  <LevelBadge level={level} />
                  {p.discount && <Chip label="Vysoká" text={`−${discPct(p)} %`} />}
                </div>
                <StockButtons p={p} day={day} tasks={tasks} employees={employees} actions={actions} />
              </div>
            );
          })}
        </div>
      </div>
      )}
    </div>
  );
}

/* ---------- Finance, mzdy a docházka ---------- */

const MONTH_DAYS = 30; // herní měsíc = 30 dní
const monthOf = (day: number) => Math.ceil(day / MONTH_DAYS);
const firstDayOf = (month: number) => (month - 1) * MONTH_DAYS + 1;
const WEEKDAYS = ["Pondělí", "Úterý", "Středa", "Čtvrtek", "Pátek", "Sobota", "Neděle"];
const weekdayOf = (day: number) => WEEKDAYS[weekdayIndex(day)];

// Zjednodušené mzdové parametry – uprav podle aktuální legislativy.
const LEVY = 0.338; // odvody zaměstnavatele: sociální 24,8 % + zdravotní 9 %
const DPP_LEVY_LIMIT = 11500; // DPP: pod tímto měsíčním výdělkem se neodvádí
const DPC_LEVY_LIMIT = 4500; // DPČ: od tohoto měsíčního výdělku se odvádí
const HPP_MONTH_HOURS = 174; // průměrný měsíční fond pro hodinovou sazbu HPP
const SHIFT_NORM = 8; // co je nad 8 hodin za den, je přesčas
const OVERTIME_BONUS = 0.25; // příplatek za přesčas
const SICK_RATE = 0.6; // náhrada mzdy při nemoci (zjednodušeně 60 %)
const DEFAULT_RATE = 160; // výchozí hodinovka DPP / DPČ
const PURCHASE_RATIO = 0.75; // nákupní cena zboží = 75 % prodejní (platí se centrále podle prodeje)
// Položky v Zásobách jsou vzorek sortimentu (143 položek) – tržby celé prodejny jsou zhruba 14× vyšší (stejně jako dřív 41 položek × 35).
const SORTIMENT_FACTOR = 14;

type AttStatus = "Práce" | "Dovolená" | "Nemoc" | "Mimo plán";
type Att = { h: number; s: AttStatus; shift?: string };
type AttMap = Record<string, Record<string, Att>>; // den -> zaměstnanec -> docházka

type Tx = { id: string; day: number; time: string; kind: "Příjem" | "Výdaj"; category: string; amount: number; note: string; cashless?: boolean };
type CostItem = { id: string; name: string; monthly: number };
type DayAcc = { day: number; revenue: number; customers: number; purchases: number; extra: number; income: number; writeOffs: number; factorSum: number; factorHours: number; online?: boolean };
// Den, kdy nikdo nebyl přihlášen – prodejna „stála“ (žádné náklady, mzdy ani události).
const PAUSE_KEY = "__pauza";
const OFFLINE_SIM_DAYS = 7; // kolik dní nepřítomnosti se dohraje naplno
type DayRecord = { day: number; revenue: number; customers: number; income: number; costs: number; wages: number; purchases: number; extra: number; writeOffs: number; hours: number; staffFactor: number };
type PayRow = { id: string; name: string; contract: Contract; hours: number; overtime: number; sickDays: number; vacationDays: number; workDays: number; gross: number; levy: number; total: number; bonus?: number };
type Payroll = { month: number; rows: PayRow[]; total: number; paidDay: number };

const emptyAcc = (day: number): DayAcc => ({ day, revenue: 0, customers: 0, purchases: 0, extra: 0, income: 0, writeOffs: 0, factorSum: 0, factorHours: 0 });

const DEFAULT_COSTS: CostItem[] = [
  { id: "c1", name: "Nájem prodejny", monthly: 85000 },
  { id: "c2", name: "Energie (elektřina, chlazení)", monthly: 42000 },
  { id: "c3", name: "Úklid a hygiena", monthly: 9000 },
  { id: "c4", name: "Odvoz odpadu", monthly: 4500 },
  { id: "c5", name: "Ostraha a zabezpečení", monthly: 6000 },
  { id: "c6", name: "Pokladní systém a IT", monthly: 3500 },
  { id: "c7", name: "Servis chladicích zařízení", monthly: 5000 },
];

const rateOf = (e: Employee) => (e.contract === "HPP" ? e.salary / HPP_MONTH_HOURS : e.rate ?? DEFAULT_RATE);
const wageLabel = (e: Employee) => (e.contract === "HPP" ? `${money(e.salary)} / měs.` : `${money(rateOf(e))} / hod.`);
const employedOn = (e: Employee, day: number) => (e.hiredDay ?? 1) <= day && (e.terminatedDay == null || day <= e.terminatedDay);
const shiftHours = (s: Shift) => ((toMin(s.end) - toMin(s.start) + 1440) % 1440) / 60;
const isTx = (x: unknown) => Array.isArray(x) && x.every((t) => t && typeof t.id === "string" && typeof t.amount === "number");

// Mzda za měsíc (nebo jeho dosavadní část) podle skutečné docházky.
function payRow(e: Employee, month: number, att: AttMap, upToDay: number): PayRow {
  const first = firstDayOf(month);
  const last = Math.min(month * MONTH_DAYS, upToDay);
  let hours = 0, overtime = 0, sick = 0, vacation = 0, employed = 0, workDays = 0;
  for (let d = first; d <= last; d++) {
    if (!employedOn(e, d)) continue;
    if (att[d]?.[PAUSE_KEY]) continue; // pauza – nepočítá se
    employed++;
    const a = att[d]?.[e.id];
    if (!a) continue;
    hours += a.h;
    overtime += Math.max(0, a.h - SHIFT_NORM);
    if (a.h > 0) workDays++;
    if (a.s === "Nemoc") sick++;
    if (a.s === "Dovolená") vacation++;
  }
  const rate = rateOf(e);
  let gross: number;
  if (e.contract === "HPP" && !e.guestOf) {
    // Fixní měsíční mzda (poměrně za dny v pracovním poměru), nemoc s náhradou, přesčasy navíc.
    const daily = e.salary / MONTH_DAYS;
    gross = daily * (employed - sick) + daily * SICK_RATE * sick + overtime * rate * (1 + OVERTIME_BONUS);
  } else {
    // DPP a DPČ: jen odpracované hodiny + příplatek za přesčas.
    gross = hours * rate + overtime * rate * OVERTIME_BONUS;
  }
  // Bonusy (např. trenér +1 500 Kč za nováčka) v daném měsíci.
  const bonus = (e.bonuses ?? []).filter((b) => b.day >= first && b.day <= last).reduce((n, b) => n + b.amount, 0);
  gross += bonus;
  const levyApplies =
    e.contract === "HPP" || (e.contract === "DPČ" && gross >= DPC_LEVY_LIMIT) || (e.contract === "DPP" && gross >= DPP_LEVY_LIMIT);
  const levy = levyApplies ? gross * LEVY : 0;
  return {
    id: e.id, name: e.name, contract: e.contract, hours, overtime, sickDays: sick, vacationDays: vacation, workDays,
    gross: Math.round(gross), levy: Math.round(levy), total: Math.round(gross + levy), bonus,
  };
}

// Čerpání zákonného limitu brigádníka (DPP: hodiny za herní rok, DPČ: průměr hodin týdně za 4 týdny).
function brigLimit(e: Employee, att: AttMap, day: number) {
  if (e.contract === "DPP") {
    const yearStart = Math.floor((day - 1) / GAME_YEAR) * GAME_YEAR + 1;
    let used = 0;
    for (let d = yearStart; d <= day; d++) used += att[d]?.[e.id]?.h ?? 0;
    return { kind: "DPP" as const, used, limit: DPP_YEAR_LIMIT, pct: Math.round((used / DPP_YEAR_LIMIT) * 100), text: `${used} / ${DPP_YEAR_LIMIT} h za rok` };
  }
  const from = Math.max(e.hiredDay ?? 1, day - 27);
  let hours = 0;
  for (let d = from; d <= day; d++) hours += att[d]?.[e.id]?.h ?? 0;
  const weeks = Math.max(1, (day - from + 1) / 7);
  const avg = Math.round((hours / weeks) * 10) / 10;
  return { kind: "DPČ" as const, used: avg, limit: DPC_WEEK_LIMIT, pct: Math.round((avg / DPC_WEEK_LIMIT) * 100), text: `⌀ ${avg} / ${DPC_WEEK_LIMIT} h týdně` };
}

// Hlídání limitů DPP / DPČ při plánování směn: odpracované hodiny (docházka) + naplánované směny + nová směna.
// hoursOn(d) = kolik hodin má člověk naplánováno v den d (bez dne, na který ho právě dáváš).
// Vrací důvod, proč ho na směnu dát nejde (null = jde), a krátkou poznámku, kolik mu zbývá.
type BrigCheck = { issue: string | null; note: string; pct?: number }; // pct = jak blízko limitu (100 = limit)
// Barva podle toho, jak blízko je brigádník limitu hodin.
const LIMIT_WARN = 75;
const LIMIT_DANGER = 90;
const limitTone = (pct: number) => (pct >= LIMIT_DANGER ? { c: "#b42318", bg: "#fef3f2", label: "u limitu" } : pct >= LIMIT_WARN ? { c: "#b54708", bg: "#fffaeb", label: "blíží se limitu" } : { c: "#067647", bg: "#ecfdf3", label: "v pořádku" });
// Malý ukazatel čerpání limitu (proužek + procenta).
function LimitBar({ pct, text, compact = false }: { pct: number; text?: string; compact?: boolean }) {
  const t = limitTone(pct);
  return (
    <span title={`${text ?? ""} · ${pct} % limitu – ${t.label}`} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: compact ? 10.5 : 12, color: t.c, fontWeight: 600, whiteSpace: "nowrap" }}>
      <span style={{ width: compact ? 34 : 54, height: 5, borderRadius: 3, background: "#eaecf0", overflow: "hidden", display: "inline-block" }}>
        <span style={{ display: "block", height: "100%", width: `${Math.min(100, pct)}%`, background: t.c }} />
      </span>
      {pct >= LIMIT_WARN ? "⚠ " : ""}{pct} %{compact ? "" : ` · ${text ?? ""}`}
    </span>
  );
}
const brigPlanCheck = (e: Employee, addH: number, att: AttMap, today: number, targetDay: number | null,
  hoursOn: (d: number) => number, horizon: number): BrigCheck => {
  if (!isBrigadnik(e) || e.guestOf) return { issue: null, note: "" };
  const worked = (d: number) => att[d]?.[e.id]?.h ?? 0;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  // Šablona: platí pro každý jeho pracovní den v týdnu.
  if (targetDay === null) {
    const perWeek = r1(addH * workDaysOf(e).length);
    if (e.contract === "DPČ") {
      return perWeek > DPC_WEEK_LIMIT
        ? { issue: `DPČ – v šabloně by měl ${perWeek} h týdně (${workDaysOf(e).length} dny × ${r1(addH)} h), max. ${DPC_WEEK_LIMIT} h`, note: "" }
        : { issue: null, note: `DPČ ${perWeek}/${DPC_WEEK_LIMIT} h týdně`, pct: Math.round((perWeek / DPC_WEEK_LIMIT) * 100) };
    }
    const yearStart = Math.floor((today - 1) / GAME_YEAR) * GAME_YEAR + 1;
    let used = 0;
    for (let d = yearStart; d < today; d++) used += worked(d);
    const left = r1(DPP_YEAR_LIMIT - used);
    return addH > left
      ? { issue: `DPP – zbývá mu jen ${left} h z ${DPP_YEAR_LIMIT} h za rok`, note: "" }
      : { issue: null, note: `DPP zbývá ${left} h`, pct: Math.round(((DPP_YEAR_LIMIT - left) / DPP_YEAR_LIMIT) * 100) };
  }
  // Konkrétní den: minulé dny podle docházky, dnešek a dál podle plánu.
  const hoursAt = (d: number) => (d < today ? worked(d) : d === targetDay ? addH : hoursOn(d));
  const end = Math.max(targetDay, horizon);
  if (e.contract === "DPP") {
    const yearStart = Math.floor((targetDay - 1) / GAME_YEAR) * GAME_YEAR + 1;
    const yearEnd = yearStart + GAME_YEAR - 1;
    let total = 0;
    for (let d = yearStart; d <= Math.min(end, yearEnd); d++) total += hoursAt(d);
    total = r1(total);
    const before = r1(total - addH);
    return total > DPP_YEAR_LIMIT
      ? { issue: `DPP – měl by ${total} h za rok, max. ${DPP_YEAR_LIMIT} h (zbývá mu ${r1(Math.max(0, DPP_YEAR_LIMIT - before))} h, směna má ${r1(addH)} h)`, note: "" }
      : { issue: null, note: `DPP zbývá ${r1(DPP_YEAR_LIMIT - total)} h`, pct: Math.round((total / DPP_YEAR_LIMIT) * 100) };
  }
  // DPČ: průměr za 4 týdny nesmí přesáhnout 20 h – kontroluje se každé 4týdenní okno, do kterého den spadá.
  let worst = 0;
  for (let w = targetDay; w <= Math.max(targetDay, horizon); w++) {
    const from = Math.max(e.hiredDay ?? 1, w - 27);
    let h = 0;
    for (let d = from; d <= w; d++) h += hoursAt(d);
    const avg = h / Math.max(1, (w - from + 1) / 7);
    worst = Math.max(worst, avg);
  }
  worst = r1(worst);
  return worst > DPC_WEEK_LIMIT
    ? { issue: `DPČ – průměr by byl ${worst} h týdně, max. ${DPC_WEEK_LIMIT} h (za 4 týdny)`, note: "" }
    : { issue: null, note: `DPČ ⌀ ${worst}/${DPC_WEEK_LIMIT} h týdně`, pct: Math.round((worst / DPC_WEEK_LIMIT) * 100) };
};

const payrollOf = (staff: Employee[], month: number, att: AttMap, upToDay: number) =>
  staff
    .filter((e) => {
      for (let d = firstDayOf(month); d <= Math.min(month * MONTH_DAYS, upToDay); d++) if (employedOn(e, d)) return true;
      return false;
    })
    .map((e) => payRow(e, month, att, upToDay));

// Mzdový náklad jednoho dne = přírůstek mzdy od začátku měsíce.
const dayWages = (staff: Employee[], day: number, att: AttMap) => {
  const month = monthOf(day);
  const upTo = (d: number) => payrollOf(staff, month, att, d).reduce((n, r) => n + r.total, 0);
  return upTo(day) - (day === firstDayOf(month) ? 0 : upTo(day - 1));
};

// Vliv personálního obsazení na tržby: bez hlavního pokladníka polovina zákazníků odejde,
// každé další chybějící místo ubere 7 %.
const staffFactor = (shifts: Shift[], employees: Employee[]) => {
  if (shifts.length === 0) return 0;
  const cov = coverageOf(shifts.flatMap((s) => s.members), employees, sumNeeds(shifts));
  if (cov.present === 0) return 0;
  let f = 1;
  cov.missing.forEach((m) => { f *= Math.pow(m.position === "Hlavní pokladní" ? 0.5 : 0.93, m.count); });
  return Math.max(0.1, f);
};

const dailyCosts = (costs: CostItem[]) => costs.reduce((n, c) => n + c.monthly, 0) / MONTH_DAYS;
const expensesOf = (r: DayRecord) => r.costs + r.wages + r.purchases + r.extra + r.writeOffs;
const resultOf = (r: DayRecord) => r.revenue + r.income - expensesOf(r);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const signed = (n: number) => `${n >= 0 ? "+" : "−"} ${money(Math.abs(n))}`;
const diffText = (cur: number, prev?: number) => {
  if (prev === undefined) return "—";
  if (prev === 0) return cur === 0 ? "0 %" : "nové";
  const d = Math.round(((cur - prev) / Math.abs(prev)) * 100);
  return `${d >= 0 ? "+" : ""}${d} %`;
};

const sumRecords = (list: DayRecord[]): DayRecord =>
  list.reduce<DayRecord>(
    (a, r) => ({
      day: r.day, revenue: a.revenue + r.revenue, customers: a.customers + r.customers, income: a.income + r.income,
      costs: a.costs + r.costs, wages: a.wages + r.wages, purchases: a.purchases + r.purchases, extra: a.extra + r.extra,
      writeOffs: a.writeOffs + r.writeOffs, hours: a.hours + r.hours, staffFactor: a.staffFactor + r.staffFactor / list.length,
    }),
    { day: 0, revenue: 0, customers: 0, income: 0, costs: 0, wages: 0, purchases: 0, extra: 0, writeOffs: 0, hours: 0, staffFactor: 0 }
  );

const ATT_CHIP: Record<AttStatus, [string, string, string]> = {
  "Práce": ["P", "#e8f7ed", "#16743a"],
  "Dovolená": ["D", "#e8efff", "#2456b8"],
  "Nemoc": ["N", "#feeceb", "#b42318"],
  "Mimo plán": ["–", "#edf0f4", "#667085"],
};

const FIN_TABS = ["Přehled", "Týdenní výpis", "Tržby", "Náklady", "Mzdy", "Docházka", "Transakce"] as const;
type FinTab = (typeof FIN_TABS)[number];

/* ---------- Týdenní výpis: jak si prodejna vedla za týden (Po–Ne) ---------- */

const weekStartOf = (d: number) => d - weekdayIndex(d);

type WeekSummary = {
  from: number; to: number; list: DayRecord[]; rec: DayRecord; result: number; running: boolean;
  fines: number; woCount: number; woByReason: { reason: string; value: number; qty: number }[]; woTop: { name: string; value: number; qty: number }[];
};
const weekSummary = (ws: number, allDays: DayRecord[], txs: Tx[], wos: WriteOffRec[], today: number): WeekSummary => {
  const from = Math.max(1, ws);
  const to = ws + 6;
  const list = allDays.filter((r) => r.day >= from && r.day <= to).sort((a, b) => a.day - b.day);
  const rec = sumRecords(list);
  const inWeek = (d: number) => d >= from && d <= to;
  const fines = txs.filter((t) => inWeek(t.day) && t.kind === "Výdaj" && (t.category === "Sankce od centrály" || t.category.startsWith("Pokuta"))).reduce((n, t) => n + t.amount, 0);
  const w = wos.filter((x) => inWeek(x.day));
  const group = <K extends string>(key: (x: WriteOffRec) => K) => {
    const m = new Map<K, { value: number; qty: number }>();
    w.forEach((x) => { const g = m.get(key(x)) ?? { value: 0, qty: 0 }; m.set(key(x), { value: g.value + x.storeValue, qty: g.qty + x.qty }); });
    return [...m.entries()].map(([k, v]) => ({ k, ...v })).sort((a, b) => b.value - a.value);
  };
  return {
    from, to, list, rec, result: resultOf(rec), running: today >= from && today <= to, fines, woCount: w.length,
    woByReason: group((x) => x.reason).map(({ k, ...v }) => ({ reason: k, ...v })),
    woTop: group((x) => x.name).slice(0, 5).map(({ k, ...v }) => ({ name: k, ...v })),
  };
};

// Slovní hodnocení týdne – co šlo dobře a na co si dát pozor.
const weekNotes = (w: WeekSummary, prev?: WeekSummary) => {
  const r = w.rec;
  const good: string[] = [];
  const bad: string[] = [];
  if (!w.list.length) return { good, bad };
  const avgDay = (x: WeekSummary) => (x.list.length ? x.rec.revenue / x.list.length : 0);
  if (prev && prev.list.length) {
    const d = avgDay(prev) ? Math.round(((avgDay(w) - avgDay(prev)) / avgDay(prev)) * 100) : 0;
    if (d >= 3) good.push(`Průměrná denní tržba je o ${d} % vyšší než minulý týden.`);
    else if (d <= -3) bad.push(`Průměrná denní tržba je o ${-d} % nižší než minulý týden.`);
    else good.push("Tržby jsou na stejné úrovni jako minulý týden.");
  }
  if (w.result >= 0) good.push(`Týden je v zisku ${signed(w.result)}.`);
  else bad.push(`Týden je ve ztrátě ${signed(w.result)} – tržby nepokryly náklady a mzdy.`);
  const wagePct = pct(r.wages, r.revenue);
  if (r.revenue && wagePct > 20) bad.push(`Mzdy tvoří ${wagePct} % tržeb (zdravě do 15–20 %) – zvaž, jestli nejsou směny přeplněné.`);
  else if (r.revenue) good.push(`Mzdy tvoří ${wagePct} % tržeb – v pořádku.`);
  const woPct = r.revenue ? Math.round((r.writeOffs / r.revenue) * 1000) / 10 : 0;
  if (woPct > 2) bad.push(`Odpisy jsou ${woPct} % tržeb${w.woByReason[0] ? `, nejvíc kvůli důvodu „${w.woByReason[0].reason}“` : ""}.`);
  else if (r.writeOffs > 0) good.push(`Odpisy jsou nízké (${woPct} % tržeb).`);
  if (r.staffFactor > 0 && r.staffFactor < 0.95) bad.push(`Kvůli chybějícím lidem na směnách se prodávalo jen na ${Math.round(r.staffFactor * 100)} % – část zákazníků odešla.`);
  else if (r.staffFactor >= 0.95) good.push("Směny byly obsazené, zákazníci neodcházeli.");
  if (w.fines > 0) bad.push(`Sankce a pokuty za týden: ${money(w.fines)}.`);
  if (w.list.length > 1) {
    const best = [...w.list].sort((a, b) => b.revenue - a.revenue)[0];
    const worst = [...w.list].sort((a, b) => a.revenue - b.revenue)[0];
    good.push(`Nejlepší den: ${weekdayOf(best.day)} (${money(best.revenue)}), nejslabší: ${weekdayOf(worst.day)} (${money(worst.revenue)}).`);
  }
  return { good, bad };
};

function WeekPrint({ w, prev, notes, dateOf, onClose }: {
  w: WeekSummary; prev?: WeekSummary; notes: { good: string[]; bad: string[] }; dateOf: (d: number) => string; onClose: () => void;
}) {
  if (typeof document === "undefined") return null;
  const r = w.rec;
  const p = prev?.rec;
  const line = (label: string, cur: number, old: number | undefined, fmt: (n: number) => string = money) => (
    <tr key={label}><td className="pos">{label}</td><td>{fmt(cur)}</td><td>{old === undefined ? "—" : fmt(old)}</td><td>{diffText(cur, old)}</td></tr>
  );
  return createPortal(
    <div className="plp">
      <style>{PRINT_CSS}</style>
      <div className="plp-toolbar">
        <strong>🖨 Tisk týdenního výpisu</strong>
        <button className="go" onClick={() => window.print()}>Tisknout</button>
        <button onClick={onClose}>Zavřít</button>
      </div>
      <div className="plp-sheet">
        <div className="plp-head">
          <div>
            <h1>Týdenní výpis prodejny</h1>
            <div className="sub">Prodejna {MY_STORE} · {dateOf(w.from)} – {dateOf(w.to)}{w.running ? " · týden ještě běží" : ""}</div>
          </div>
          <div className="right"><b>{signed(w.result)}</b>výsledek týdne</div>
        </div>
        <table style={{ fontSize: 11 }}>
          <thead><tr><th>Ukazatel</th><th>Tento týden</th><th>Minulý týden</th><th>Změna</th></tr></thead>
          <tbody>
            {line("Tržby", r.revenue, p?.revenue)}
            {line("Zákazníci", r.customers, p?.customers, (n) => String(n))}
            {line("Nákup prodaného zboží", r.purchases, p?.purchases)}
            {line("Mzdy vč. odvodů", r.wages, p?.wages)}
            {line("Provozní náklady", r.costs, p?.costs)}
            {line("Odpisy", r.writeOffs, p?.writeOffs)}
            {line("Ostatní výdaje a sankce", r.extra, p?.extra)}
            {line("Výsledek", w.result, prev ? prev.result : undefined, signed)}
            {line("Odpracované hodiny", r.hours, p?.hours, (n) => `${n} h`)}
          </tbody>
        </table>
        <table style={{ fontSize: 11, marginTop: 10 }}>
          <thead><tr><th>Den</th><th>Tržby</th><th>Zákazníci</th><th>Výdaje</th><th>Výsledek</th><th>Hodiny</th><th>Vliv personálu</th></tr></thead>
          <tbody>
            {w.list.map((d) => (
              <tr key={d.day}><td className="pos">{weekdayOf(d.day)} {dateOf(d.day)}</td><td>{money(d.revenue)}</td><td>{d.customers}</td><td>{money(expensesOf(d))}</td><td>{signed(resultOf(d))}</td><td>{d.hours} h</td><td>{Math.round(d.staffFactor * 100)} %</td></tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginTop: 10, fontSize: 11 }}>
          <div><b>Co šlo dobře</b><ul style={{ margin: "4px 0 0 16px", padding: 0 }}>{notes.good.map((t) => <li key={t}>{t}</li>)}</ul></div>
          <div><b>Na co si dát pozor</b><ul style={{ margin: "4px 0 0 16px", padding: 0 }}>{notes.bad.length ? notes.bad.map((t) => <li key={t}>{t}</li>) : <li>Nic zásadního.</li>}</ul></div>
        </div>
        <div className="sign"><div>Vypracoval: Matyáš Tibitanzl, manažer prodejny</div><div>Datum</div><div>Podpis</div></div>
      </div>
    </div>,
    document.body
  );
}

function WeeklyReport({ allDays, day, txs, writeoffs, dateOf }: {
  allDays: DayRecord[]; day: number; txs: Tx[]; writeoffs: WriteOffRec[]; dateOf: (d: number) => string;
}) {
  const weeks = Array.from(new Set([weekStartOf(day), ...allDays.map((r) => weekStartOf(r.day))])).sort((a, b) => b - a);
  const [sel, setSel] = useState<number>(weeks[0]);
  const [printing, setPrinting] = useState(false);
  const w = weekSummary(sel, allDays, txs, writeoffs, day);
  const prevRaw = weekSummary(sel - 7, allDays, txs, writeoffs, day);
  const prev = prevRaw.list.length ? prevRaw : undefined;
  const r = w.rec;
  const p = prev?.rec;
  const notes = weekNotes(w, prev);
  const maxRev = Math.max(1, ...w.list.map((x) => x.revenue));
  const kpi = (label: string, value: string, sub: string, low = false) => (
    <div className={`coverage-item ${low ? "low" : ""}`}><span>{label}</span><strong>{value}</strong><span>{sub}</span></div>
  );
  const vs = (cur: number, old?: number) => (old === undefined ? "minulý týden bez dat" : `${diffText(cur, old)} oproti minulému týdnu`);
  const basket = r.customers ? r.revenue / r.customers : 0;
  const pBasket = p && p.customers ? p.revenue / p.customers : undefined;

  return (
    <>
      <div className="panel-heading">
        <div>
          <h2>Týdenní výpis · {dateOf(w.from)} – {dateOf(w.to)}</h2>
          <p>Jak si prodejna vedla za týden (pondělí–neděle){w.running ? " · týden ještě běží, dnešek je průběžně" : ""} · {w.list.length} {w.list.length === 1 ? "den" : w.list.length < 5 ? "dny" : "dní"} s daty</p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <select value={sel} onChange={(e) => setSel(Number(e.target.value))} style={{ padding: "7px 10px", borderRadius: 9, border: "1px solid #d0d5dd", fontSize: 13 }}>
            {weeks.map((ws) => <option key={ws} value={ws}>{dateOf(Math.max(1, ws))} – {dateOf(ws + 6)}{ws === weekStartOf(day) ? " (tento týden)" : ""}</option>)}
          </select>
          <button className="speed-button" disabled={!w.list.length} onClick={() => setPrinting(true)}>🖨 Tisk</button>
        </div>
      </div>

      {!w.list.length ? (
        <p style={{ color: "#667085", fontSize: 13 }}>Za tento týden zatím nejsou žádná data. Výpis se plní s každým odehraným dnem.</p>
      ) : (
        <>
          <div className="coverage">
            {kpi("Tržby za týden", money(r.revenue), vs(r.revenue, p?.revenue), !!p && r.revenue < p.revenue)}
            {kpi("Výsledek týdne", signed(w.result), prev ? `minulý týden ${signed(prev.result)}` : "příjmy − výdaje", w.result < 0)}
            {kpi("Pokrytí nákladů", `${pct(r.revenue + r.income, expensesOf(r))} %`, "tržby / všechny výdaje", r.revenue + r.income < expensesOf(r))}
            {kpi("Zákazníci", String(r.customers), vs(r.customers, p?.customers))}
            {kpi("Průměrný nákup", basket ? money(basket) : "—", pBasket === undefined ? "na zákazníka" : vs(basket, pBasket))}
            {kpi("Odpracované hodiny", `${r.hours} h`, r.hours ? `${money(r.revenue / r.hours)} tržby na hodinu` : "—")}
            {kpi("Vliv personálu", `${Math.round(r.staffFactor * 100)} %`, r.staffFactor < 0.95 ? "chyběli lidé na směnách" : "směny obsazené", r.staffFactor > 0 && r.staffFactor < 0.95)}
            {kpi("Podíl mezd na tržbách", r.revenue ? `${pct(r.wages, r.revenue)} %` : "—", "zdravě do 15–20 %", pct(r.wages, r.revenue) > 20)}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14, marginTop: 16 }}>
            <div className="coverage-item" style={{ borderColor: "#bbf7d0" }}>
              <span style={{ fontWeight: 700, color: "#067647" }}>✓ Co šlo dobře</span>
              {notes.good.length ? notes.good.map((t) => <span key={t} style={{ display: "block", marginTop: 4 }}>{t}</span>) : <span>—</span>}
            </div>
            <div className="coverage-item" style={{ borderColor: notes.bad.length ? "#fecaca" : "#e7ebf2" }}>
              <span style={{ fontWeight: 700, color: notes.bad.length ? "#b42318" : "#067647" }}>{notes.bad.length ? "! Na co si dát pozor" : "✓ Nic zásadního k řešení"}</span>
              {notes.bad.map((t) => <span key={t} style={{ display: "block", marginTop: 4 }}>{t}</span>)}
            </div>
          </div>

          <div className="panel-heading" style={{ marginTop: 18 }}><div><h2>Hospodaření za týden</h2><p>Souhrn všech dní v týdnu{prev ? " · v závorce minulý týden" : ""}</p></div></div>
          <div className="finance-line"><span>Tržby</span><strong>{money(r.revenue)}{p ? <small style={{ color: "#667085", fontWeight: 500 }}> ({money(p.revenue)})</small> : null}</strong></div>
          {r.income > 0 && <div className="finance-line"><span>Ostatní příjmy</span><strong>{money(r.income)}</strong></div>}
          <div className="finance-line"><span>Nákup prodaného zboží</span><strong className="expense">− {money(r.purchases)}</strong></div>
          <div className="finance-line"><span>Mzdy vč. odvodů</span><strong className="expense">− {money(r.wages)}{p ? <small style={{ color: "#667085", fontWeight: 500 }}> ({money(p.wages)})</small> : null}</strong></div>
          <div className="finance-line"><span>Provozní náklady</span><strong className="expense">− {money(r.costs)}</strong></div>
          {r.writeOffs > 0 && <div className="finance-line"><span>Odpisy zboží</span><strong className="expense">− {money(r.writeOffs)}{p ? <small style={{ color: "#667085", fontWeight: 500 }}> ({money(p.writeOffs)})</small> : null}</strong></div>}
          {r.extra > 0 && <div className="finance-line"><span>Ostatní výdaje a sankce</span><strong className="expense">− {money(r.extra)}</strong></div>}
          <div className="finance-line total"><span>Výsledek týdne</span><strong>{signed(w.result)}</strong></div>

          <div className="panel-heading" style={{ marginTop: 18 }}><div><h2>Den po dni</h2><p>Tržby a výsledek každého dne v týdnu</p></div></div>
          <div className="employee-table roster">
            <div className="table-header"><span>DEN</span><span>TRŽBY</span><span>VÝDAJE</span><span>MZDY</span><span>VÝSLEDEK</span><span>TRŽBY</span></div>
            {w.list.map((d) => (
              <div className="employee-row" key={d.day}>
                <div className="employee-name"><div><strong>{weekdayOf(d.day)}{d.day === day ? " (dnes)" : ""}</strong><span>{dateOf(d.day)} · {d.customers} zákazníků</span></div></div>
                <div className="employee-pay"><strong>{money(d.revenue)}</strong><span>vliv personálu {Math.round(d.staffFactor * 100)} %</span></div>
                <div className="employee-pay"><strong>{money(d.costs + d.purchases + d.extra + d.writeOffs)}</strong><span>{d.writeOffs ? `odpisy ${money(d.writeOffs)}` : "bez odpisů"}</span></div>
                <div className="employee-pay"><strong>{money(d.wages)}</strong><span>{d.hours} h</span></div>
                <div className="employee-pay"><strong style={{ color: resultOf(d) >= 0 ? "#16743a" : "#b42318" }}>{signed(resultOf(d))}</strong><span>{d.day === day ? "průběžně" : `pokrytí ${pct(d.revenue + d.income, expensesOf(d))} %`}</span></div>
                <div className="employee-role">
                  <div style={{ height: 8, borderRadius: 4, background: "#eef2f6", overflow: "hidden", minWidth: 80 }}>
                    <i style={{ display: "block", height: "100%", width: `${Math.round((d.revenue / maxRev) * 100)}%`, background: resultOf(d) >= 0 ? "#16a34a" : "#f97316" }} />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {w.woCount > 0 && (
            <>
              <div className="panel-heading" style={{ marginTop: 18 }}><div><h2>Odpisy za týden</h2><p>{w.woCount} záznamů · {money(r.writeOffs)}</p></div></div>
              <div className="coverage">
                {w.woByReason.map((x) => kpi(x.reason, money(x.value), `${x.qty} ks`))}
              </div>
              <p style={{ fontSize: 13, color: "#475467", marginTop: 8 }}>
                Nejvíc odepsáno: {w.woTop.map((x) => `${x.name} (${x.qty} ks, ${money(x.value)})`).join(", ")}
              </p>
            </>
          )}
        </>
      )}
      {printing && <WeekPrint w={w} prev={prev} notes={notes} dateOf={dateOf} onClose={() => setPrinting(false)} />}
    </>
  );
}

function FinancePage({ day, cash, today, days, payrolls, txs, costs, setCosts, staff, employees, att, activeShifts, plan, onAddTx, onUpdate, writeoffs, dateOf }: {
  writeoffs: WriteOffRec[];
  dateOf: (d: number) => string;
  day: number;
  cash: number;
  today: DayAcc;
  days: DayRecord[];
  payrolls: Payroll[];
  txs: Tx[];
  costs: CostItem[];
  setCosts: React.Dispatch<React.SetStateAction<CostItem[]>>;
  staff: Employee[];
  employees: Employee[];
  att: AttMap;
  activeShifts: Shift[];
  plan: Shift[];
  onAddTx: (kind: Tx["kind"], category: string, amount: number, note: string) => void;
  onUpdate: (id: string, change: Partial<Employee>, note: string) => void;
}) {
  const [tab, setTab] = useState<FinTab>("Přehled");
  const [txFilter, setTxFilter] = useState("Vše");
  const [txQuery, setTxQuery] = useState("");
  const [costName, setCostName] = useState("");
  const [costAmount, setCostAmount] = useState("");
  const [txKind, setTxKind] = useState<Tx["kind"]>("Výdaj");
  const [txCategory, setTxCategory] = useState("Opravy a údržba");
  const [txAmount, setTxAmount] = useState("");
  const [txNote, setTxNote] = useState("");
  const [wageDraft, setWageDraft] = useState<Record<string, string>>({});

  // Dnešní den průběžně (ještě není uzavřený).
  const todayHours = Object.values(att[day] ?? {}).reduce((n, a) => n + a.h, 0);
  const todayRec: DayRecord = {
    day, revenue: today.revenue, customers: today.customers, income: today.income, costs: dailyCosts(costs),
    wages: dayWages(staff, day, att), purchases: today.purchases, extra: today.extra, writeOffs: today.writeOffs,
    hours: todayHours, staffFactor: today.factorHours ? today.factorSum / today.factorHours : staffFactor(activeShifts, employees),
  };
  const allDays = [...days.filter((r) => r.day !== day), todayRec].sort((a, b) => a.day - b.day);
  const yesterday = allDays.find((r) => r.day === day - 1);
  const month = monthOf(day);
  const months = Array.from(new Set(allDays.map((r) => monthOf(r.day)))).sort((a, b) => a - b)
    .map((m) => ({ month: m, rec: sumRecords(allDays.filter((r) => monthOf(r.day) === m)), count: allDays.filter((r) => monthOf(r.day) === m).length }));
  const thisMonth = months.find((m) => m.month === month);
  const factorNow = staffFactor(activeShifts, employees);
  const presentNow = activeShifts.flatMap((s) => s.members).filter((x) => isPresent(employees.find((e) => e.id === x.employeeId))).length;
  const chart = allDays.slice(-14);
  const maxRevenue = Math.max(1, ...chart.map((r) => r.revenue));

  const payrollNow = payrollOf(staff, month, att, day);
  const payrollTotal = payrollNow.reduce((n, r) => n + r.total, 0);
  const elapsed = day - firstDayOf(month) + 1;
  const payrollForecast = Math.round((payrollTotal / elapsed) * MONTH_DAYS);
  const hppFixed = employees.filter((e) => e.contract === "HPP").reduce((n, e) => n + e.salary, 0);

  const coverItem = (label: string, r: DayRecord) => {
    const exp = expensesOf(r);
    const ok = r.revenue + r.income >= exp;
    return (
      <div className={`coverage-item ${ok ? "" : "low"}`}>
        <span>{label}</span>
        <strong>{pct(r.revenue + r.income, exp)} %</strong>
        <span>{ok ? "Tržby pokrývají náklady i mzdy" : `Chybí ${money(exp - r.revenue - r.income)}`}</span>
      </div>
    );
  };

  const addCost = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const amount = Number(costAmount);
    if (!costName.trim() || !Number.isFinite(amount) || amount <= 0) return;
    setCosts((list) => [...list, { id: crypto.randomUUID(), name: costName.trim(), monthly: Math.round(amount) }]);
    setCostName("");
    setCostAmount("");
  };

  const addTransaction = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const amount = Number(txAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    onAddTx(txKind, txCategory, amount, txNote.trim() || txCategory);
    setTxAmount("");
    setTxNote("");
  };

  const commitWage = (e: Employee) => {
    const raw = wageDraft[e.id];
    if (raw === undefined) return;
    const amount = Math.round(Number(raw));
    setWageDraft((w) => {
      const next = { ...w };
      delete next[e.id];
      return next;
    });
    if (!Number.isFinite(amount) || amount <= 0) return;
    if (e.contract === "HPP" && amount !== e.salary) onUpdate(e.id, { salary: amount }, `Změna mzdy: ${money(e.salary)} → ${money(amount)} měsíčně`);
    if (e.contract !== "HPP" && amount !== rateOf(e)) onUpdate(e.id, { rate: amount }, `Změna sazby: ${money(rateOf(e))} → ${money(amount)} za hodinu`);
  };

  const q = txQuery.trim().toLowerCase();
  const visibleTx = txs
    .filter((t) => txFilter === "Vše" || t.kind === txFilter)
    .filter((t) => !q || `${t.category} ${t.note}`.toLowerCase().includes(q))
    .slice(0, 150);

  const last7 = Array.from({ length: 7 }, (_, i) => day - 6 + i).filter((d) => d >= 1);
  const shiftOf = (id: string) => plan.find((s) => s.members.some((x) => x.employeeId === id));

  return (
    <div style={{ marginTop: 22 }}>
      <div className="stats-grid">
        <div className="stat-card"><div className="stat-top"><span>Zůstatek prodejny</span><span className="stat-icon gold">Kč</span></div><div className="stat-value">{money(cash)}</div><div className="stat-foot muted">Aktuální peníze prodejny</div></div>
        <div className="stat-card"><div className="stat-top"><span>Tržby dnes</span><span className="stat-icon green">↗</span></div><div className="stat-value">{money(todayRec.revenue)}</div><div className="stat-foot muted">Včera {yesterday ? money(yesterday.revenue) : "—"} · {todayRec.customers} zákazníků</div></div>
        <div className="stat-card"><div className="stat-top"><span>Výdaje dnes</span><span className="stat-icon orange">−</span></div><div className="stat-value">{money(expensesOf(todayRec))}</div><div className="stat-foot muted">Provoz, mzdy, zboží, odpisy</div></div>
        <div className="stat-card"><div className="stat-top"><span>Výsledek dnes</span><span className="stat-icon blue">=</span></div><div className="stat-value">{signed(resultOf(todayRec))}</div><div className={`stat-foot ${resultOf(todayRec) >= 0 ? "positive" : "muted"}`}>Příjmy minus výdaje</div></div>
      </div>

      <div className="panel subpage-panel">
        <div className="time-controls" style={{ marginBottom: 12, flexWrap: "wrap" }}>
          {FIN_TABS.map((t) => (
            <button key={t} className={`speed-button ${tab === t ? "selected" : ""}`} onClick={() => setTab(t)}>{t}</button>
          ))}
        </div>

        {tab === "Přehled" && (
          <>
            <div className="panel-heading"><div><h2>Pokrývají tržby náklady a mzdy?</h2><p>Den {day} ({weekdayOf(day)}) · {month}. měsíc, {elapsed}. den</p></div></div>
            <div className="coverage">
              {coverItem("Dnes (průběžně)", todayRec)}
              {yesterday && coverItem(`Včera (den ${yesterday.day})`, yesterday)}
              {thisMonth && coverItem(`Tento měsíc (${thisMonth.count} dní)`, thisMonth.rec)}
            </div>

            <div className="panel-heading" style={{ marginTop: 18 }}><div><h2>Výsledek dnešního dne</h2><p>Automatický výpočet: příjmy − výdaje</p></div></div>
            <div className="finance-line"><span>Tržby</span><strong>{money(todayRec.revenue)}</strong></div>
            {todayRec.income > 0 && <div className="finance-line"><span>Ostatní příjmy</span><strong>{money(todayRec.income)}</strong></div>}
            <div className="finance-line"><span>Provozní náklady (denní podíl)</span><strong className="expense">− {money(todayRec.costs)}</strong></div>
            <div className="finance-line"><span>Mzdy vč. odvodů (podle docházky)</span><strong className="expense">− {money(todayRec.wages)}</strong></div>
            <div className="finance-line"><span>Nákup prodaného zboží ({Math.round(PURCHASE_RATIO * 100)} % tržeb)</span><strong className="expense">− {money(todayRec.purchases)}</strong></div>
            {todayRec.writeOffs > 0 && <div className="finance-line"><span>Odpisy prošlého zboží</span><strong className="expense">− {money(todayRec.writeOffs)}</strong></div>}
            {todayRec.extra > 0 && <div className="finance-line"><span>Ostatní výdaje</span><strong className="expense">− {money(todayRec.extra)}</strong></div>}
            <div className="finance-line total"><span>Finanční výsledek</span><strong>{signed(resultOf(todayRec))}</strong></div>

            <div className="panel-heading" style={{ marginTop: 18 }}><div><h2>Provoz a personál</h2><p>Jak obsazení směn ovlivňuje peníze</p></div></div>
            <div className="coverage">
              <div className="coverage-item"><span>Lidé právě na směně</span><strong>{presentNow}</strong><span>{activeShifts.map((s) => s.name).join(" + ") || "Žádná směna"}</span></div>
              <div className={`coverage-item ${factorNow < 1 ? "low" : ""}`}><span>Vliv obsazení na tržby teď</span><strong>{Math.round(factorNow * 100)} %</strong><span>{factorNow < 1 ? "Chybějící lidé = odcházející zákazníci" : "Plné obsazení"}</span></div>
              <div className={`coverage-item ${todayRec.staffFactor < 0.95 ? "low" : ""}`}><span>Průměrný vliv dnes</span><strong>{Math.round(todayRec.staffFactor * 100)} %</strong><span>Za otevírací dobu</span></div>
              <div className="coverage-item"><span>Tržba na odpracovanou hodinu</span><strong>{todayRec.hours ? money(todayRec.revenue / todayRec.hours) : "—"}</strong><span>{todayRec.hours} h odpracováno dnes</span></div>
              <div className={`coverage-item ${pct(todayRec.wages, todayRec.revenue) > 25 ? "low" : ""}`}><span>Podíl mezd na tržbách</span><strong>{todayRec.revenue ? `${pct(todayRec.wages, todayRec.revenue)} %` : "—"}</strong><span>Zdravě do 15–20 %</span></div>
            </div>

            <div className="stat-card" style={{ marginTop: 18 }}>
              <div className="stat-top"><span>Tržby za posledních {chart.length} dní</span><span className="stat-icon green">↗</span></div>
              <div className="mini-chart">
                {chart.map((r) => <i key={r.day} title={`Den ${r.day}: ${money(r.revenue)}`} style={{ height: `${Math.max(4, Math.round((r.revenue / maxRevenue) * 100))}%` }} />)}
              </div>
            </div>
          </>
        )}

        {tab === "Týdenní výpis" && <WeeklyReport allDays={allDays} day={day} txs={txs} writeoffs={writeoffs} dateOf={dateOf} />}

        {tab === "Tržby" && (
          <>
            <div className="panel-heading"><div><h2>Tržby po dnech</h2><p>Porovnání s předchozím dnem · tržby celé prodejny (vzorek sortimentu × {SORTIMENT_FACTOR})</p></div></div>
            <div className="employee-table roster">
              <div className="table-header"><span>DEN</span><span>TRŽBY</span><span>PROVOZ A ZBOŽÍ</span><span>MZDY</span><span>VÝSLEDEK</span><span>ZMĚNA TRŽEB</span></div>
              {[...allDays].reverse().slice(0, 60).map((r) => {
                const prev = allDays.find((x) => x.day === r.day - 1);
                return (
                  <div className="employee-row" key={r.day}>
                    <div className="employee-name"><div><strong>Den {r.day}{r.day === day ? " (dnes)" : ""}</strong><span>{weekdayOf(r.day)} · {r.customers} zákazníků</span></div></div>
                    <div className="employee-pay"><strong>{money(r.revenue)}</strong><span>vliv personálu {Math.round(r.staffFactor * 100)} %</span></div>
                    <div className="employee-pay"><strong>{money(r.costs + r.purchases + r.extra + r.writeOffs)}</strong><span>zboží {money(r.purchases)}{r.writeOffs ? ` · odpisy ${money(r.writeOffs)}` : ""}</span></div>
                    <div className="employee-pay"><strong>{money(r.wages)}</strong><span>{r.hours} h</span></div>
                    <div className="employee-pay"><strong style={{ color: resultOf(r) >= 0 ? "#16743a" : "#b42318" }}>{signed(resultOf(r))}</strong><span>pokrytí {pct(r.revenue + r.income, expensesOf(r))} %</span></div>
                    <div className="employee-role">{r.day === day ? "průběžně" : diffText(r.revenue, prev?.revenue)}</div>
                  </div>
                );
              })}
            </div>

            <div className="panel-heading" style={{ marginTop: 18 }}><div><h2>Tržby po měsících</h2><p>Měsíc = 30 herních dní</p></div></div>
            <div className="employee-table roster">
              <div className="table-header"><span>MĚSÍC</span><span>TRŽBY</span><span>PROVOZ A ZBOŽÍ</span><span>MZDY</span><span>VÝSLEDEK</span><span>ZMĚNA TRŽEB</span></div>
              {[...months].reverse().map(({ month: m, rec, count }) => {
                const prev = months.find((x) => x.month === m - 1);
                return (
                  <div className="employee-row" key={m}>
                    <div className="employee-name"><div><strong>{m}. měsíc{m === month ? " (běží)" : ""}</strong><span>{count} dní · {rec.customers} zákazníků</span></div></div>
                    <div className="employee-pay"><strong>{money(rec.revenue)}</strong><span>⌀ {money(rec.revenue / count)} / den</span></div>
                    <div className="employee-pay"><strong>{money(rec.costs + rec.purchases + rec.extra + rec.writeOffs)}</strong><span>odpisy {money(rec.writeOffs)}</span></div>
                    <div className="employee-pay"><strong>{money(rec.wages)}</strong><span>{rec.hours} h</span></div>
                    <div className="employee-pay"><strong style={{ color: resultOf(rec) >= 0 ? "#16743a" : "#b42318" }}>{signed(resultOf(rec))}</strong><span>pokrytí {pct(rec.revenue + rec.income, expensesOf(rec))} %</span></div>
                    <div className="employee-role">{prev ? diffText(rec.revenue / count, prev.rec.revenue / prev.count) + " / den" : "—"}</div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {tab === "Náklady" && (
          <>
            <div className="panel-heading"><div><h2>Pravidelné provozní náklady</h2><p>Měsíční částky – každý den se strhne 1/30. Celkem {money(costs.reduce((n, c) => n + c.monthly, 0))} měsíčně.</p></div></div>
            <div className="employee-table crew">
              <div className="table-header"><span>NÁKLAD</span><span>MĚSÍČNĚ</span><span>DENNĚ</span><span>PODÍL</span><span>AKCE</span></div>
              {costs.map((c) => (
                <div className="employee-row" key={c.id}>
                  <div className="employee-name"><div><strong>{c.name}</strong></div></div>
                  <div>
                    <input className="assign-select" type="number" min="0" value={c.monthly}
                      onChange={(e) => setCosts((list) => list.map((x) => (x.id === c.id ? { ...x, monthly: Math.max(0, Math.round(Number(e.target.value) || 0)) } : x)))} />
                  </div>
                  <div className="employee-role">{money(c.monthly / MONTH_DAYS)}</div>
                  <div className="employee-role">{pct(c.monthly, costs.reduce((n, x) => n + x.monthly, 0))} %</div>
                  <button className="dismiss-button" onClick={() => setCosts((list) => list.filter((x) => x.id !== c.id))}>Odebrat</button>
                </div>
              ))}
            </div>
            <form className="employee-form" onSubmit={addCost}>
              <h3>Nový pravidelný náklad</h3>
              <label>Název<input value={costName} onChange={(e) => setCostName(e.target.value)} placeholder="Např. Pojištění" maxLength={60} required /></label>
              <label>Měsíčně v Kč<input type="number" min="1" value={costAmount} onChange={(e) => setCostAmount(e.target.value)} required /></label>
              <button className="start-button" type="submit">Přidat náklad</button>
            </form>

            <form className="employee-form" onSubmit={addTransaction}>
              <h3>Jednorázový pohyb peněz</h3>
              <label>Typ
                <select value={txKind} onChange={(e) => setTxKind(e.target.value as Tx["kind"])}><option>Výdaj</option><option>Příjem</option></select>
              </label>
              <label>Kategorie
                <select value={txCategory} onChange={(e) => setTxCategory(e.target.value)}>
                  {(txKind === "Výdaj"
                    ? ["Opravy a údržba", "Materiál a vybavení", "Marketing", "Pokuta / reklamace", "Ostatní výdaj"]
                    : ["Dotace / bonus z centrály", "Prodej obalů", "Ostatní příjem"]
                  ).map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label>Částka v Kč<input type="number" min="1" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} required /></label>
              <label>Poznámka<input value={txNote} onChange={(e) => setTxNote(e.target.value)} maxLength={80} placeholder="Např. oprava dveří mrazáku" /></label>
              <button className="start-button" type="submit">Zapsat</button>
            </form>

            {thisMonth && (
              <>
                <div className="panel-heading" style={{ marginTop: 18 }}><div><h2>Výdaje tento měsíc</h2><p>{thisMonth.count} dní · průběžně</p></div></div>
                <div className="coverage">
                  <div className="coverage-item"><span>Provozní náklady</span><strong>{money(thisMonth.rec.costs)}</strong><span>{pct(thisMonth.rec.costs, expensesOf(thisMonth.rec))} % výdajů</span></div>
                  <div className="coverage-item"><span>Mzdy vč. odvodů</span><strong>{money(thisMonth.rec.wages)}</strong><span>{pct(thisMonth.rec.wages, expensesOf(thisMonth.rec))} % výdajů</span></div>
                  <div className="coverage-item"><span>Nákup zboží</span><strong>{money(thisMonth.rec.purchases)}</strong><span>{pct(thisMonth.rec.purchases, expensesOf(thisMonth.rec))} % výdajů</span></div>
                  <div className="coverage-item"><span>Ostatní výdaje</span><strong>{money(thisMonth.rec.extra)}</strong><span>Jednorázové</span></div>
                  <div className={`coverage-item ${thisMonth.rec.writeOffs > 0 ? "low" : ""}`}><span>Odpisy zboží</span><strong>{money(thisMonth.rec.writeOffs)}</strong><span>{pct(thisMonth.rec.writeOffs, expensesOf(thisMonth.rec))} % výdajů</span></div>
                </div>
              </>
            )}
          </>
        )}

        {tab === "Mzdy" && (
          <>
            <div className="coverage">
              <div className="coverage-item"><span>Tým</span><strong>{employees.length} lidí</strong><span>HPP {employees.filter((e) => e.contract === "HPP").length} · DPČ {employees.filter((e) => e.contract === "DPČ").length} · DPP {employees.filter((e) => e.contract === "DPP").length}</span></div>
              <div className="coverage-item"><span>Fixní mzdy HPP</span><strong>{money(hppFixed)}</strong><span>Měsíčně bez odvodů</span></div>
              <div className="coverage-item"><span>Mzdy {month}. měsíce zatím</span><strong>{money(payrollTotal)}</strong><span>{elapsed} z {MONTH_DAYS} dní · vč. odvodů</span></div>
              <div className="coverage-item"><span>Odhad celého měsíce</span><strong>{money(payrollForecast)}</strong><span>Výplata {month * MONTH_DAYS}. den o půlnoci</span></div>
            </div>

            <div className="panel-heading" style={{ marginTop: 18 }}><div><h2>Mzdy zaměstnanců – {month}. měsíc</h2><p>Mzdu nebo sazbu přepiš přímo v tabulce. HPP = měsíční mzda, DPP a DPČ = hodinová sazba.</p></div></div>
            <div className="employee-table roster">
              <div className="table-header"><span>ZAMĚSTNANEC</span><span>MZDA / SAZBA</span><span>ODPRACOVÁNO</span><span>ABSENCE</span><span>HRUBÁ MZDA</span><span>NÁKLAD CELKEM</span></div>
              {payrollNow.map((r) => {
                const e = staff.find((x) => x.id === r.id);
                if (!e) return null;
                const active = e.terminatedDay == null;
                return (
                  <div className="employee-row" key={r.id}>
                    <div className="employee-name"><div><strong>{e.name}</strong><span>{e.contract} · {e.position ?? "bez zařazení"}{active ? "" : ` · ukončen(a) den ${e.terminatedDay}`}</span></div></div>
                    <div>
                      {active ? (
                        <input className="assign-select" type="number" min="1"
                          value={wageDraft[e.id] ?? String(e.contract === "HPP" ? e.salary : rateOf(e))}
                          onChange={(ev) => setWageDraft((w) => ({ ...w, [e.id]: ev.target.value }))}
                          onBlur={() => commitWage(e)}
                          onKeyDown={(ev) => { if (ev.key === "Enter") commitWage(e); }} />
                      ) : <span className="muted-text">{wageLabel(e)}</span>}
                    </div>
                    <div className="employee-pay"><strong>{r.hours} h</strong><span>{r.workDays} směn{r.overtime ? ` · přesčas ${r.overtime} h` : ""}</span></div>
                    <div className="employee-pay"><strong>{r.sickDays + r.vacationDays} dní</strong><span>nemoc {r.sickDays} · dovolená {r.vacationDays}</span></div>
                    <div className="employee-pay"><strong>{money(r.gross)}</strong><span>{r.bonus ? `vč. bonusů ${money(r.bonus)}` : e.contract === "HPP" ? "fixní + přesčasy" : "podle hodin"}</span></div>
                    <div className="employee-pay"><strong>{money(r.total)}</strong><span>odvody {money(r.levy)}</span></div>
                  </div>
                );
              })}
            </div>

            <div className="panel-heading" style={{ marginTop: 18 }}><div><h2>Mzdové náklady po měsících</h2><p>Uzavřené a vyplacené měsíce + běžící měsíc</p></div></div>
            <div className="employee-table roster">
              <div className="table-header"><span>MĚSÍC</span><span>HPP</span><span>DPP A DPČ</span><span>PŘESČASY</span><span>ODVODY</span><span>CELKEM</span></div>
              {[{ month, rows: payrollNow, total: payrollTotal, paidDay: 0 }, ...[...payrolls].reverse()].map((p) => {
                const hpp = p.rows.filter((r) => r.contract === "HPP");
                const other = p.rows.filter((r) => r.contract !== "HPP");
                return (
                  <div className="employee-row" key={`${p.month}-${p.paidDay}`}>
                    <div className="employee-name"><div><strong>{p.month}. měsíc</strong><span>{p.paidDay ? `vyplaceno den ${p.paidDay}` : "běží – průběžně"} · {p.rows.length} lidí</span></div></div>
                    <div className="employee-pay"><strong>{money(hpp.reduce((n, r) => n + r.gross, 0))}</strong><span>{hpp.length} lidí</span></div>
                    <div className="employee-pay"><strong>{money(other.reduce((n, r) => n + r.gross, 0))}</strong><span>{other.reduce((n, r) => n + r.hours, 0)} h</span></div>
                    <div className="employee-role">{p.rows.reduce((n, r) => n + r.overtime, 0)} h</div>
                    <div className="employee-role">{money(p.rows.reduce((n, r) => n + r.levy, 0))}</div>
                    <div className="employee-pay"><strong>{money(p.total)}</strong><span>vč. odvodů</span></div>
                  </div>
                );
              })}
            </div>
            <p style={{ fontSize: 12, color: "#667085" }}>
              Výpočet je zjednodušený: odvody zaměstnavatele {Math.round(LEVY * 1000) / 10} % (DPČ od {money(DPC_LEVY_LIMIT)}, DPP od {money(DPP_LEVY_LIMIT)} měsíčně),
              přesčas nad {SHIFT_NORM} h denně s příplatkem {OVERTIME_BONUS * 100} %, nemoc u HPP {SICK_RATE * 100} % denní mzdy. Hodnoty uprav v kódu podle aktuální legislativy.
            </p>
          </>
        )}

        {tab === "Docházka" && (
          <>
            <div className="coverage">
              {(["Práce", "Dovolená", "Nemoc", "Mimo plán"] as AttStatus[]).map((st) => {
                const n = employees.filter((e) => {
                  const a = att[day]?.[e.id];
                  if (a) return a.s === st;
                  if (st === "Nemoc") return e.status === "Nemoc";
                  if (st === "Dovolená") return e.status === "Dovolená";
                  if (st === "Mimo plán") return e.status === "Aktivní" && !shiftOf(e.id);
                  return false;
                }).length;
                const label = st === "Práce" ? "Dnes v práci" : st === "Mimo plán" ? "Dnes mimo plán" : `Dnes – ${st.toLowerCase()}`;
                return <div key={st} className={`coverage-item ${st === "Nemoc" && n ? "low" : ""}`}><span>{label}</span><strong>{n}</strong></div>;
              })}
              <div className={`coverage-item ${payrollNow.some((r) => r.overtime) ? "low" : ""}`}><span>Přesčasy tento měsíc</span><strong>{payrollNow.reduce((n, r) => n + r.overtime, 0)} h</strong><span>Směny delší než {SHIFT_NORM} h</span></div>
            </div>
            <p style={{ fontSize: 12, color: "#667085", margin: "8px 0 12px" }}>
              P = práce · D = dovolená · N = nemoc · – = mimo plán. Docházka se zapisuje automaticky každou herní hodinu podle plánu směn a stavu zaměstnance.
            </p>
            <div className="employee-table crew">
              <div className="table-header"><span>ZAMĚSTNANEC</span><span>POSLEDNÍCH 7 DNÍ</span><span>ODPRACOVÁNO (MĚSÍC)</span><span>ABSENCE (MĚSÍC)</span><span>SMĚNA</span></div>
              {employees.map((e) => {
                const r = payrollNow.find((x) => x.id === e.id);
                const s = shiftOf(e.id);
                return (
                  <div className="employee-row" key={e.id}>
                    <div className="employee-name"><div><strong>{e.name}</strong><span>{e.contract} · {e.status}</span></div></div>
                    <div style={{ display: "flex", gap: 3 }}>
                      {last7.map((d) => {
                        const a = att[d]?.[e.id];
                        const [letter, bg, fg] = a ? ATT_CHIP[a.s] : ["·", "#ffffff", "#c0c6d0"];
                        return (
                          <span key={d} title={`Den ${d}: ${a ? `${a.s}${a.h ? `, ${a.h} h` : ""}` : "bez záznamu"}`}
                            style={{ width: 22, height: 22, borderRadius: 6, background: bg, color: fg, fontSize: 11, fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center", border: "1px solid #edf0f4" }}>
                            {letter}
                          </span>
                        );
                      })}
                    </div>
                    <div className="employee-pay"><strong>{r?.hours ?? 0} h</strong><span>{r?.workDays ?? 0} směn{r?.overtime ? ` · přesčas ${r.overtime} h` : ""}</span></div>
                    <div className="employee-pay"><strong>{(r?.sickDays ?? 0) + (r?.vacationDays ?? 0)} dní</strong><span>nemoc {r?.sickDays ?? 0} · dovolená {r?.vacationDays ?? 0}</span></div>
                    <div className="employee-role">{s ? `${s.name} ${s.start}–${s.end}` : "Nezařazen(a)"}</div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {tab === "Transakce" && (
          <>
            <div className="toolbar">
              <input placeholder="Hledat v kategorii nebo poznámce…" value={txQuery} onChange={(e) => setTxQuery(e.target.value)} />
              <select value={txFilter} onChange={(e) => setTxFilter(e.target.value)}><option>Vše</option><option>Příjem</option><option>Výdaj</option></select>
            </div>
            <div className="employee-table crew">
              <div className="table-header"><span>DATUM</span><span>TYP</span><span>KATEGORIE</span><span>POZNÁMKA</span><span>ČÁSTKA</span></div>
              {visibleTx.length === 0 && <div className="empty-employees">Zatím žádné transakce. Tržby a náklady se zapisují při uzávěrce dne o půlnoci, nákupy zboží a ruční pohyby hned.</div>}
              {visibleTx.map((t) => (
                <div className="employee-row" key={t.id}>
                  <div className="employee-role">Den {t.day} · {t.time}</div>
                  <div><Chip label={t.kind === "Příjem" ? "Vyřešený" : "Urgentní"} text={t.kind} /></div>
                  <div className="employee-role">{t.category}</div>
                  <div className="employee-role">{t.note}{t.cashless ? " (bez pohybu peněz)" : ""}</div>
                  <div className="employee-pay"><strong style={{ color: t.kind === "Příjem" ? "#16743a" : "#b42318" }}>{t.kind === "Příjem" ? "+" : "−"} {money(t.amount)}</strong></div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- Úkoly z Priorit dne ---------- */

type CheckState = { state: "ok" | "problem" | "sent"; who?: string };

const SHIFT_CHECKS = [
  { key: "clean", name: "Čistota a pořádek", hint: "Uličky volné, žádné krabice v cestě, čistá podlaha u vstupu." },
  { key: "prices", name: "Cenovky a akční zboží", hint: "Cenovky sedí s letákem, akční zboží je vystavené a označené." },
  { key: "cold", name: "Chladicí a mrazicí pulty", hint: "MOPRO do 8 °C, TIKO pod −18 °C, dveře mrazáků zavřené." },
  { key: "queue", name: "Pokladny a fronty", hint: "Ve frontě max. 3 lidé, v pokladnách drobné, druhá pokladna připravená." },
  { key: "bakery", name: "Pekárna", hint: "Regály plné, peče se podle plánu, u každého druhu cenovka." },
];

function TaskPanel({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="panel" id="task-detail" style={{ marginTop: 18 }}>
      <div className="panel-heading">
        <div><h2>{title}</h2><p>{subtitle}</p></div>
        <button className="text-button" onClick={onClose}>Zavřít ×</button>
      </div>
      {children}
    </div>
  );
}

const rowText = { flex: 1, minWidth: 200, fontSize: 13, color: "#344054" } as const;
const okText = { margin: "4px 0 8px", fontSize: 13, fontWeight: 600, color: "#16743a" } as const;

function ShiftCheck({ shifts, plan, employees, checks, setChecks, onMove, onCash, onReplace, onSend, onFinish, onClose, onOpenPlan }: {
  shifts: Shift[];
  plan: Shift[];
  employees: Employee[];
  checks: Record<string, CheckState>;
  setChecks: React.Dispatch<React.SetStateAction<Record<string, CheckState>>>;
  onMove: (shiftId: string, employeeId: string, to: Position) => void;
  onCash: (shiftId: string, employeeId: string) => void;
  onReplace: (shiftId: string, absentId: string, newId: string) => void;
  onSend: (employeeId: string, what: string) => void;
  onFinish: (openIssues: number) => void;
  onClose: () => void;
  onOpenPlan: () => void;
}) {
  const [pick, setPick] = useState<Record<string, string>>({});
  const byId = new Map(employees.map((e) => [e.id, e]));
  const members = shifts.flatMap((s) => s.members.map((x) => ({ shiftId: s.id, x })));
  const present = members.filter(({ x }) => isPresent(byId.get(x.employeeId)));
  const absent = members.filter(({ x }) => !isPresent(byId.get(x.employeeId)));
  const taken = new Set(plan.flatMap((s) => s.members.map((x) => x.employeeId)));
  const free = employees.filter((e) => e.status === "Aktivní" && !taken.has(e.id) && !isManagement(e.id));
  const cov = coverageOf(members.map((m) => m.x), employees, sumNeeds(shifts));
  const surplus = (p: Position) => {
    const r = cov.rows.find((x) => x.name === p);
    return !!r && r.count > r.need;
  };
  const pickOf = (key: string, options: string[]) => (pick[key] && options.includes(pick[key]) ? pick[key] : options[0] ?? "");
  const setPicked = (key: string, value: string) => setPick((p) => ({ ...p, [key]: value }));
  const nameOf = (id: string) => byId.get(id)?.name ?? "";

  const unchecked = SHIFT_CHECKS.filter((c) => checks[c.key]?.state !== "ok" && checks[c.key]?.state !== "sent").length;
  const openIssues = absent.length + missingCount(cov) + unchecked;

  if (shifts.length === 0) {
    return (
      <TaskPanel title="Kontrola směny" subtitle="Teď neběží žádná směna." onClose={onClose}>
        <div className="empty-employees">Kontrolu udělej, až směna začne – nebo si nastav plán.</div>
        <button className="start-button" onClick={onOpenPlan}>Otevřít Plán směn</button>
      </TaskPanel>
    );
  }

  return (
    <TaskPanel
      title={`Kontrola směny – ${shifts.map((s) => s.name).join(" + ")}`}
      subtitle="Projdi body jeden po druhém. Co nesedí, hned naprav nebo pošli někoho, ať to opraví."
      onClose={onClose}
    >
      <div className="crew-block">
        <h3>1. Docházka</h3>
        {absent.length === 0 && <p style={okText}>✓ Všichni naplánovaní lidé jsou v práci ({present.length}).</p>}
        {absent.map(({ shiftId, x }) => {
          const options = free.map((e) => e.id);
          const key = `abs-${x.employeeId}`;
          return (
            <div className="add-row" key={key}>
              <span style={rowText}><strong>{nameOf(x.employeeId)}</strong> – {byId.get(x.employeeId)?.status} · chybí na úseku {x.position}</span>
              <select value={pickOf(key, options)} onChange={(e) => setPicked(key, e.target.value)}>
                {options.length === 0 && <option value="">Nikdo volný</option>}
                {free.map((e) => <option key={e.id} value={e.id}>{withContract(e)}</option>)}
              </select>
              <button className="start-button" disabled={!options.length} onClick={() => onReplace(shiftId, x.employeeId, pickOf(key, options))}>Povolat náhradu</button>
            </div>
          );
        })}
      </div>

      <div className="crew-block">
        <h3>2. Obsazení úseků</h3>
        <CoverageGrid cov={cov} />
        {cov.missing.filter((m) => m.position).length === 0 && <p style={okText}>✓ Všechny úseky jsou obsazené.</p>}
        {cov.missing.filter((m) => m.position).map((m) => {
          const pos = m.position as Position;
          const candidates = present
            .filter(({ x }) => x.position !== pos)
            .filter(({ x }) => pos !== "Vedení směny" || canLead(byId.get(x.employeeId)))
            .sort((a, b) => Number(surplus(b.x.position)) - Number(surplus(a.x.position)));
          const options = candidates.map(({ x }) => x.employeeId);
          const key = `pos-${pos}`;
          const chosen = candidates.find(({ x }) => x.employeeId === pickOf(key, options));
          return (
            <div className="add-row" key={key}>
              <span style={rowText}>Chybí <strong>{m.count}× {pos}</strong></span>
              <select value={pickOf(key, options)} onChange={(e) => setPicked(key, e.target.value)}>
                {candidates.length === 0 && <option value="">Nikdo k dispozici</option>}
                {candidates.map(({ x }) => (
                  <option key={x.employeeId} value={x.employeeId}>
                    {nameOf(x.employeeId)} – {x.position}{surplus(x.position) ? " (přebývá)" : ""}
                  </option>
                ))}
              </select>
              <button className="start-button" disabled={!chosen} onClick={() => chosen && onMove(chosen.shiftId, chosen.x.employeeId, pos)}>Poslat na úsek</button>
            </div>
          );
        })}
      </div>

      <div className="crew-block">
        <h3>3. Pokladny</h3>
        {cov.cash >= cov.cashNeed ? (
          <p style={okText}>✓ Na pokladny 2–4 odbíhá {cov.cash} lidí (vybíráš u směny).</p>
        ) : (() => {
          const candidates = present.filter(({ x }) => x.position !== "Hlavní pokladní" && !x.coversCash);
          const options = candidates.map(({ x }) => x.employeeId);
          const chosen = candidates.find(({ x }) => x.employeeId === pickOf("cash", options));
          return (
            <div className="add-row">
              <span style={rowText}>Na druhé pokladny chybí <strong>{cov.cashNeed - cov.cash}</strong> lidí</span>
              <select value={pickOf("cash", options)} onChange={(e) => setPicked("cash", e.target.value)}>
                {candidates.length === 0 && <option value="">Nikdo k dispozici</option>}
                {candidates.map(({ x }) => <option key={x.employeeId} value={x.employeeId}>{nameOf(x.employeeId)} – {x.position}</option>)}
              </select>
              <button className="start-button" disabled={!chosen} onClick={() => chosen && onCash(chosen.shiftId, chosen.x.employeeId)}>Určit na pokladnu</button>
            </div>
          );
        })()}
      </div>

      <div className="crew-block">
        <h3>4. Obchůzka prodejny</h3>
        {SHIFT_CHECKS.map((c) => {
          const st = checks[c.key];
          const options = present.map(({ x }) => x.employeeId);
          const key = `send-${c.key}`;
          return (
            <div className="add-row" key={c.key}>
              <span style={rowText}>
                <strong>{c.name}</strong><br />
                <small style={{ color: "#667085" }}>{c.hint}</small>
                {st?.state === "sent" && <><br /><small style={{ color: "#2456b8", fontWeight: 700 }}>→ Napravuje: {st.who}</small></>}
              </span>
              <button className={`speed-button ${st?.state === "ok" ? "selected" : ""}`} onClick={() => setChecks((all) => ({ ...all, [c.key]: { state: "ok" } }))}>✓ V pořádku</button>
              <button className={`speed-button ${st?.state === "problem" || st?.state === "sent" ? "selected" : ""}`} onClick={() => setChecks((all) => ({ ...all, [c.key]: { state: "problem" } }))}>! Problém</button>
              {st?.state === "problem" && (
                <>
                  <select value={pickOf(key, options)} onChange={(e) => setPicked(key, e.target.value)}>
                    {present.map(({ x }) => <option key={x.employeeId} value={x.employeeId}>{nameOf(x.employeeId)} – {x.position}</option>)}
                  </select>
                  <button className="start-button" disabled={!options.length} onClick={() => {
                    const id = pickOf(key, options);
                    onSend(id, c.name);
                    setChecks((all) => ({ ...all, [c.key]: { state: "sent", who: nameOf(id) } }));
                  }}>Poslat napravit</button>
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="add-row">
        <span style={{ ...rowText, fontWeight: 700, color: openIssues ? "#b42318" : "#16743a" }}>
          {openIssues ? `Zbývá ${openIssues} nevyřešených bodů – kontrolu můžeš uložit i tak.` : "✓ Vše zkontrolováno a v pořádku."}
        </span>
        <button className="start-button" onClick={() => onFinish(openIssues)}>Dokončit kontrolu</button>
      </div>
    </TaskPanel>
  );
}

function StockCheck({ products, day, tasks, employees, actions, checked, setChecked, onFinish, onClose, onOpenPage }: {
  products: Product[];
  day: number;
  tasks: StockTask[];
  employees: Employee[];
  actions: StockActions;
  checked: Partial<Record<Category, boolean>>;
  setChecked: React.Dispatch<React.SetStateAction<Partial<Record<Category, boolean>>>>;
  onFinish: (openIssues: number, unchecked: number) => void;
  onClose: () => void;
  onOpenPage: () => void;
}) {
  const problems = products.filter((p) => levelOf(p, day) !== "ok");
  const unchecked = CATEGORIES.filter((c) => !checked[c.name]).length;
  return (
    <TaskPanel title="Prověření stavu zásob" subtitle="Projdi kategorie, ověř zboží v regálech a hned vyřeš, co nesedí." onClose={onClose}>
      <div className="add-row">
        <span style={rowText}>Kategorie zkontrolováno: <strong>{CATEGORIES.length - unchecked} / {CATEGORIES.length}</strong> · položek k řešení: <strong>{problems.length}</strong></span>
        <button className="text-button" onClick={onOpenPage}>Otevřít Zásoby a zboží ↗</button>
      </div>
      {CATEGORIES.map((c) => {
        const items = products.filter((p) => p.category === c.name);
        const bad = items.filter((p) => levelOf(p, day) !== "ok").sort((a, b) => LEVELS[levelOf(b, day)].rank - LEVELS[levelOf(a, day)].rank);
        return (
          <div className="crew-block" key={c.name}>
            <h3>{c.icon} {c.name} {checked[c.name] ? "✓" : ""}</h3>
            <p style={{ margin: "0 0 6px", fontSize: 12, color: "#667085" }}>{c.note} · {items.length} položek</p>
            {bad.length === 0 && <p style={okText}>✓ Vše v pořádku.</p>}
            {bad.map((p) => (
              <div className="add-row" key={p.id}>
                <span style={rowText}><strong>{p.name}</strong> – na prodejně {p.shelf} ks, sklad {p.warehouse} ks</span>
                <LevelBadge level={levelOf(p, day)} />
                <StockButtons p={p} day={day} tasks={tasks} employees={employees} actions={actions} />
              </div>
            ))}
            <button className={`speed-button ${checked[c.name] ? "selected" : ""}`} onClick={() => setChecked((all) => ({ ...all, [c.name]: !all[c.name] }))}>
              {checked[c.name] ? "✓ Zkontrolováno" : "Označit jako zkontrolované"}
            </button>
          </div>
        );
      })}
      <div className="add-row">
        <span style={{ ...rowText, fontWeight: 700, color: problems.length || unchecked ? "#b42318" : "#16743a" }}>
          {problems.length || unchecked
            ? `Zbývá ${problems.length} položek k řešení a ${unchecked} nezkontrolovaných kategorií.`
            : "✓ Zásoby jsou ověřené a v pořádku."}
        </span>
        <button className="start-button" onClick={() => onFinish(problems.length, unchecked)}>Dokončit kontrolu zásob</button>
      </div>
    </TaskPanel>
  );
}

type LeaveRequest = { id: string; employeeId: string; from: number; to: number; reason: string; state: "Čeká" | "Schváleno" | "Zamítnuto" | "Propadlo" };

const initialLeaves = (): LeaveRequest[] =>
  DEMO_DATA
    ? [
        { id: "l1", employeeId: "e4", from: 2, to: 3, reason: "Rodinné důvody", state: "Čeká" },
        { id: "l2", employeeId: "e8", from: 3, to: 5, reason: "Dovolená u moře", state: "Čeká" },
      ]
    : [];

function LeavePanel({ leaves, employees, plan, onDecide, onClose, check }: {
  check?: (l: LeaveRequest) => LeaveCheckResult;
  leaves: LeaveRequest[];
  employees: Employee[];
  plan: Shift[];
  onDecide: (id: string, approve: boolean) => void;
  onClose: () => void;
}) {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const list = leaves.filter((l) => byId.has(l.employeeId)).sort((a, b) => Number(b.state === "Čeká") - Number(a.state === "Čeká"));
  return (
    <TaskPanel title="Žádosti o volno" subtitle="Před schválením se podívej, jestli po dobu volna nebude chybět člověk na směně." onClose={onClose}>
      {list.length === 0 && <div className="empty-employees">Žádné žádosti o volno.</div>}
      {list.map((l) => {
        const e = byId.get(l.employeeId);
        const shift = plan.find((s) => s.members.some((x) => x.employeeId === l.employeeId));
        const pos = shift?.members.find((x) => x.employeeId === l.employeeId)?.position;
        return (
          <div className="add-row" key={l.id}>
            <span style={rowText}>
              <strong>{e?.name}</strong> · den {l.from}–{l.to} · {l.reason}<br />
              <small style={{ color: shift ? "#b54708" : "#667085" }}>
                {shift ? `Je na směně ${shift.name} (${pos}) – během volna tam bude chybět.` : "Není v plánu směn, volno neovlivní provoz."}
              </small>
              {check && l.state === "Čeká" && <LeaveIssues check={check(l)} />}
            </span>
            {l.state === "Čeká" ? (
              <>
                <button className="start-button" onClick={() => onDecide(l.id, true)}>Schválit</button>
                <button className="dismiss-button" onClick={() => onDecide(l.id, false)}>Zamítnout</button>
              </>
            ) : (
              <Chip label={l.state === "Schváleno" ? "Vyřešený" : "Urgentní"} text={l.state} />
            )}
          </div>
        );
      })}
    </TaskPanel>
  );
}

/* ---------- Dovolené: nárok, kontrola obsazenosti, automatické schvalování ---------- */

type LeaveRules = {
  yearDays: number; // roční nárok kmenového zaměstnance (HPP) ve dnech
  brigDays: number; // roční nárok brigádníka (0 = jen neplacené volno, nárok se nehlídá)
  maxOff: number; // kolik lidí smí být na dovolené současně
  maxPerPos: number; // kolik lidí ze stejné pozice smí být pryč současně
  minNotice: number; // kolik dní předem musí žádost přijít (0 = nehlídá se)
  auto: boolean; // žádosti bez problému se schválí samy
};
const DEFAULT_LEAVE_RULES: LeaveRules = { yearDays: 20, brigDays: 0, maxOff: 2, maxPerPos: 1, minNotice: 0, auto: false };
const isLeaveRules = (x: unknown) => !!x && typeof x === "object" && typeof (x as LeaveRules).yearDays === "number" && typeof (x as LeaveRules).maxOff === "number";

const yearOfDay = (d: number) => Math.floor((d - 1) / GAME_YEAR);
// Kolik dní dovolené rozsah „stojí“: jen dny, kdy by člověk normálně chodil do práce (případně jen v daném roce).
const leaveDaysOf = (e: Employee, from: number, to: number, year?: number) => {
  const wd = workDaysOf(e);
  let n = 0;
  for (let d = from; d <= to; d++) {
    if (year !== undefined && yearOfDay(d) !== year) continue;
    if (wd.includes(weekdayIndex(d))) n++;
  }
  return n;
};
const dnyText = (n: number) => `${n} ${n === 1 ? "den" : n >= 2 && n <= 4 ? "dny" : "dní"}`;
const entitlementOf = (e: Employee, r: LeaveRules) => e.vacationDays ?? (isBrigadnik(e) ? r.brigDays : r.yearDays);
const hasEntitlement = (e: Employee, r: LeaveRules) => entitlementOf(e, r) > 0;

type LeaveBalance = { ent: number; used: number; planned: number; pending: number; left: number };
const leaveBalance = (e: Employee, leaves: LeaveRequest[], r: LeaveRules, year: number, today: number, skipId?: string): LeaveBalance => {
  let used = 0, planned = 0, pending = 0;
  leaves.filter((l) => l.employeeId === e.id && l.id !== skipId).forEach((l) => {
    for (let d = l.from; d <= l.to; d++) {
      if (yearOfDay(d) !== year || !workDaysOf(e).includes(weekdayIndex(d))) continue;
      if (l.state === "Schváleno") { if (d < today) used++; else planned++; }
      else if (l.state === "Čeká") pending++;
    }
  });
  const ent = entitlementOf(e, r);
  return { ent, used, planned, pending, left: ent - used - planned };
};

type LeaveIssue = { kind: "nárok" | "kapacita" | "pozice" | "termín" | "minulost"; text: string };
type LeaveCheckResult = { days: number; issues: LeaveIssue[]; blocking: boolean };
// Kontrola žádosti: nárok, kolik lidí je v těch dnech pryč (celkem i ze stejné pozice), včasnost.
const leaveCheck = (l: { id?: string; employeeId: string; from: number; to: number }, employees: Employee[], leaves: LeaveRequest[],
  r: LeaveRules, posOf: (id: string) => Position | undefined, today: number, byManager = false): LeaveCheckResult => {
  const e = employees.find((x) => x.id === l.employeeId);
  if (!e) return { days: 0, issues: [], blocking: false };
  const issues: LeaveIssue[] = [];
  const days = leaveDaysOf(e, l.from, l.to);
  if (l.to < today) issues.push({ kind: "minulost", text: "Termín už proběhl." });
  if (hasEntitlement(e, r)) {
    for (let y = yearOfDay(l.from); y <= yearOfDay(l.to); y++) {
      const need = leaveDaysOf(e, l.from, l.to, y);
      const b = leaveBalance(e, leaves, r, y, today, l.id);
      if (need > b.left) issues.push({ kind: "nárok", text: `Nemá nárok: chce ${dnyText(need)}, zbývá mu ${Math.max(0, b.left)} z ${b.ent}${yearOfDay(l.from) !== yearOfDay(l.to) ? ` (rok ${y + 1})` : ""}.` });
    }
  }
  // Lhůta „předem“ platí jen pro žádosti zaměstnanců, ne když dovolenou zapisuje manažer.
  if (!byManager && r.minNotice > 0 && l.from - today < r.minNotice) issues.push({ kind: "termín", text: `Žádost přišla pozdě – má přijít aspoň ${r.minNotice} dní předem.` });
  const pos = posOf(e.id);
  const others = leaves.filter((x) => x.state === "Schváleno" && x.id !== l.id && x.employeeId !== e.id && x.from <= l.to && x.to >= l.from);
  const fullDays: number[] = [];
  const posDays: number[] = [];
  for (let d = Math.max(l.from, today); d <= l.to; d++) {
    const off = new Set(others.filter((x) => d >= x.from && d <= x.to).map((x) => x.employeeId));
    if (off.size + 1 > r.maxOff) fullDays.push(d);
    if (pos && [...off].filter((id) => posOf(id) === pos).length + 1 > r.maxPerPos) posDays.push(d);
  }
  if (fullDays.length) issues.push({ kind: "kapacita", text: `V ${fullDays.length === 1 ? "1 den" : `${fullDays.length} dnech`} by bylo pryč víc než ${r.maxOff} lidí najednou.` });
  if (posDays.length) issues.push({ kind: "pozice", text: `Z pozice ${pos} by bylo pryč víc než ${r.maxPerPos} ${r.maxPerPos === 1 ? "člověk" : "lidé"} najednou.` });
  return { days, issues, blocking: issues.some((i) => i.kind === "nárok" || i.kind === "minulost") };
};
// Pozice člověka podle šablony směn, jinak podle jeho zařazení.
const posOfFrom = (plan: Shift[], employees: Employee[]) => (id: string): Position | undefined =>
  plan.flatMap((s) => s.members).find((m) => m.employeeId === id)?.position ?? employees.find((e) => e.id === id)?.position;

const LV_INPUT: Record<string, string | number> = { padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd", fontSize: 13 };
const LV_LABEL: Record<string, string | number> = { display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" };
const issueColor = (k: LeaveIssue["kind"]) => (k === "nárok" || k === "minulost" ? "#b42318" : "#b54708");

function LeaveIssues({ check }: { check: LeaveCheckResult }) {
  if (!check.issues.length) return <small style={{ display: "block", color: "#067647", fontWeight: 600 }}>✓ Nárok i obsazenost v pořádku</small>;
  return (
    <>
      {check.issues.map((i) => (
        <small key={i.text} style={{ display: "block", color: issueColor(i.kind), fontWeight: 600 }}>⚠ {i.text}</small>
      ))}
    </>
  );
}

// Skupiny lidí na stránce Dovolená: vedení / kmenoví HPP / brigádníci.
const LV_NAME_W = 230; // šířka sloupce se jménem v kalendáři dovolených
const LV_LIST_COLS = "2fr 1.3fr 1.5fr 2.2fr 130px";
const LV_GROUPS = ["Vedení", "HPP", "DPP / DPČ"] as const;
const lvGroupOf = (e: Employee): (typeof LV_GROUPS)[number] => (isManagement(e.id) || e.role ? "Vedení" : isBrigadnik(e) ? "DPP / DPČ" : "HPP");
const LV_GROUP_COLOR: Record<(typeof LV_GROUPS)[number], string> = { "Vedení": "#1d4ed8", HPP: "#344054", "DPP / DPČ": "#7a5af8" };

function LeavePage({ leaves, setLeaves, employees, plan, rules, setRules, day, dateOf, onDecide, onUpdate, setNotice, onPlanned }: {
  onPlanned?: (items: { employeeId: string; from: number; to: number }[]) => void; // napsat lidem na WhatsApp
  leaves: LeaveRequest[];
  setLeaves: React.Dispatch<React.SetStateAction<LeaveRequest[]>>;
  employees: Employee[];
  plan: Shift[];
  rules: LeaveRules;
  setRules: (r: LeaveRules) => void;
  day: number;
  dateOf: (d: number) => string;
  onDecide: (id: string, approve: boolean) => void;
  onUpdate: (id: string, patch: Partial<Employee>) => void;
  setNotice: (text: string) => void;
}) {
  const team = employees.filter((e) => !e.guestOf && e.terminatedDay == null).sort((a, b) => a.name.localeCompare(b.name, "cs"));
  const byId = new Map(team.map((e) => [e.id, e]));
  const posOf = posOfFrom(plan, team);
  const check = (l: { id?: string; employeeId: string; from: number; to: number }, byManager = false) => leaveCheck(l, team, leaves, rules, posOf, day, byManager);
  const year = yearOfDay(day);
  const pending = leaves.filter((l) => l.state === "Čeká" && byId.has(l.employeeId)).sort((a, b) => a.from - b.from);
  const upcoming = leaves.filter((l) => l.state === "Schváleno" && l.to >= day && byId.has(l.employeeId)).sort((a, b) => a.from - b.from);
  const history = leaves.filter((l) => (l.state !== "Čeká" && !(l.state === "Schváleno" && l.to >= day)) && byId.has(l.employeeId)).sort((a, b) => b.from - a.from).slice(0, 100);
  const [lvTab, setLvTab] = useState<"cal" | "req" | "rules" | "hist">("cal");

  // Zadání dovolené manažerem
  const [who, setWho] = useState(team[0]?.id ?? "");
  const [from, setFrom] = useState(day + 1);
  const [to, setTo] = useState(day + 1);
  const [reason, setReason] = useState("Dovolená");
  const draft = { employeeId: who, from, to: Math.max(from, to) };
  const draftCheck = who ? check(draft, true) : null;
  const dayOptions = Array.from({ length: 120 }, (_, i) => day + i);
  const addLeave = () => {
    const e = byId.get(who);
    if (!e || !draftCheck) return;
    if (draftCheck.blocking) return setNotice(`Dovolenou nejde zapsat: ${draftCheck.issues.filter((i) => i.kind === "nárok" || i.kind === "minulost").map((i) => i.text).join(" ")}`);
    if (draftCheck.issues.length && !window.confirm(`${e.name}: ${draftCheck.issues.map((i) => i.text).join(" ")}\n\nPřesto zapsat?`)) return;
    setLeaves((list) => [...list, { id: crypto.randomUUID(), employeeId: e.id, from: draft.from, to: draft.to, reason: reason.trim() || "Dovolená", state: "Schváleno" }]);
    onPlanned?.([{ employeeId: e.id, from: draft.from, to: draft.to }]);
    setNotice(`${e.name}: dovolená ${dateOf(draft.from)} – ${dateOf(draft.to)} zapsána (${dnyText(draftCheck.days)}).`);
  };
  const cancel = (l: LeaveRequest) => {
    if (!window.confirm(`Zrušit dovolenou ${byId.get(l.employeeId)?.name} ${dateOf(l.from)} – ${dateOf(l.to)}?`)) return;
    // Když už běží, zkrátí se do včerejška; jinak se zruší celá.
    setLeaves((list) => list.map((x) => (x.id !== l.id ? x : l.from < day ? { ...x, to: day - 1 } : { ...x, state: "Zamítnuto" as const })));
    setNotice("Dovolená zrušena – dny se vrátily do nároku.");
  };

  // Automatické rozvržení zbytku dovolené do konce prosince (každému zbude max. KEEP dní, prodejna zůstane obsazená).
  type AutoLeave = { employeeId: string; from: number; to: number; days: number };
  const [autoPlan, setAutoPlan] = useState<{ items: AutoLeave[]; notes: string[]; end: number; keep: number } | null>(null);
  const [keep, setKeep] = useState(4);
  const realDate = (d: number) => (GAME_START_MS == null ? null : new Date(GAME_START_MS + (d - 1) * 86400000 + 43200000));
  const decEnd = () => {
    const now = realDate(day);
    if (!now) return day + 60;
    const end = new Date(now.getFullYear(), 11, 31, 12).getTime();
    return day + Math.max(0, Math.round((end - (GAME_START_MS as number) - (day - 1) * 86400000 - 43200000) / 86400000));
  };
  const isRush = (d: number) => { const dt = realDate(d); return !!dt && dt.getMonth() === 11 && dt.getDate() >= 18 && dt.getDate() <= 24; };
  const buildAutoPlan = () => {
    const end = decEnd();
    const startD = day + 1;
    const items: AutoLeave[] = [];
    const notes: string[] = [];
    const taken = leaves.filter((l) => l.state === "Schváleno" || l.state === "Čeká");
    const offOn = (d: number) => new Set([...taken.filter((x) => d >= x.from && d <= x.to).map((x) => x.employeeId), ...items.filter((x) => d >= x.from && d <= x.to).map((x) => x.employeeId)]);
    const busy = (e: Employee, d: number) => offOn(d).has(e.id) || (e.status === "Nemoc" && d <= (e.sickUntil ?? day)) || (e.resign?.state === "Podaná" && d > e.resign.lastDay);
    const okDay = (e: Employee, d: number, allowRush: boolean) => {
      if (!allowRush && isRush(d)) return false;
      if (busy(e, d)) return false;
      const off = offOn(d);
      if (off.size + 1 > rules.maxOff) return false;
      const pos = posOf(e.id);
      if (pos && [...off].filter((id) => posOf(id) === pos).length + 1 > rules.maxPerPos) return false;
      // Vedení (Matyáš, Lenka) a vedoucí úseků nikdy pryč dva najednou.
      const lead = isManagement(e.id) || !!e.role;
      if (lead && [...off].some((id) => { const o = byId.get(id); return !!o && (isManagement(o.id) || !!o.role); })) return false;
      return true;
    };
    const need = team.filter((e) => hasEntitlement(e, rules) && !(e.resign?.state === "Podaná" && e.resign.lastDay <= day))
      .map((e) => ({ e, n: leaveBalance(e, leaves, rules, year, day).left - leaveBalance(e, leaves, rules, year, day).pending - keep }))
      .filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
    for (const { e, n } of need) {
      let restN = n;
      const wd = workDaysOf(e);
      for (const allowRush of [false, true]) {
        // Začátky bloků rozprostřené po celém období: nejdřív dny s nejmenším počtem lidí pryč.
        let guard = 0;
        while (restN > 0 && guard++ < 40) {
          const starts = Array.from({ length: Math.max(0, end - startD + 1) }, (_, i) => startD + i)
            .filter((d) => wd.includes(weekdayIndex(d)) && okDay(e, d, allowRush))
            .sort((a, b) => offOn(a).size - offOn(b).size || a - b);
          let placed = false;
          for (const st of starts) {
            // Blok max. 5 pracovních dní (zbytek se rozdělí do dalších bloků).
            let d = st, got = 0, last = st;
            while (d <= end && got < Math.min(5, restN) && okDay(e, d, allowRush)) {
              if (wd.includes(weekdayIndex(d))) { got++; last = d; }
              d++;
            }
            if (got > 0) { items.push({ employeeId: e.id, from: st, to: last, days: got }); restN -= got; placed = true; break; }
          }
          if (!placed) break;
        }
      }
      if (restN > 0) notes.push(`${e.name}: ${dnyText(restN)} se nevešlo – v těch dnech už je pryč moc lidí (limit ${rules.maxOff} najednou / ${rules.maxPerPos} z pozice). Zbude mu ${dnyText(keep + restN)}.`);
    }
    items.sort((a, b) => a.from - b.from);
    setAutoPlan({ items, notes, end, keep });
  };
  const confirmAutoPlan = () => {
    if (!autoPlan || !autoPlan.items.length) return;
    setLeaves((list) => [...list, ...autoPlan.items.map((x) => ({ id: crypto.randomUUID(), employeeId: x.employeeId, from: x.from, to: x.to, reason: "Dovolená (rozvrženo do konce roku)", state: "Schváleno" as const }))]);
    onPlanned?.(autoPlan.items);
    setNotice(`Zapsáno ${autoPlan.items.length} dovolených pro ${new Set(autoPlan.items.map((x) => x.employeeId)).size} lidí do ${dateOf(autoPlan.end)}.`);
    setAutoPlan(null);
  };

  // Kalendář: 4 týdny od zvoleného pondělí
  const [offset, setOffset] = useState(0);
  const start = weekStartOf(day) + offset * 7;
  const cal = Array.from({ length: 28 }, (_, i) => start + i).filter((d) => d >= 1);
  const stateOn = (e: Employee, d: number) => {
    const l = leaves.find((x) => x.employeeId === e.id && (x.state === "Schváleno" || x.state === "Čeká") && d >= x.from && d <= x.to);
    if (l) return l.state === "Schváleno" ? "D" : "?";
    if (e.status === "Nemoc" && d >= day && d <= (e.sickUntil ?? day)) return "N";
    return "";
  };
  const calRows = team.filter((e) => cal.some((d) => stateOn(e, d)));
  const offCount = (d: number) => team.filter((e) => stateOn(e, d) === "D").length;
  const num = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));

  // Nový kalendář: pruhy místo písmen, detail po kliknutí, sbalené panely.
  const [showAuto, setShowAuto] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showAllRows, setShowAllRows] = useState(false);
  const [showAllUp, setShowAllUp] = useState(false);
  const [selLeave, setSelLeave] = useState<string | null>(null);
  const calLen = Math.max(1, cal.length);
  const cal0 = cal[0] ?? day;
  const calEnd = cal[cal.length - 1] ?? day;
  const pctOf = (n: number) => `${(n / calLen) * 100}%`;
  const colLeft = (i: number) => `calc(${LV_NAME_W}px + (100% - ${LV_NAME_W}px) * ${i} / ${calLen})`;
  const colWidth = `calc((100% - ${LV_NAME_W}px) / ${calLen})`;
  const barsOf = (e: Employee) => leaves
    .filter((l) => l.employeeId === e.id && (l.state === "Schváleno" || l.state === "Čeká") && l.to >= cal0 && l.from <= calEnd)
    .sort((a, b) => a.from - b.from);
  const sickBar = (e: Employee) => {
    if (e.status !== "Nemoc") return null;
    const a = Math.max(day, cal0), b = Math.min(e.sickUntil ?? day, calEnd);
    return b >= a ? { a, b } : null;
  };
  const workDaysText = (n: number) => (n === 0 ? "0 dní – mimo jeho pracovní dny" : `${n} ${czPlural(n, "pracovní den", "pracovní dny", "pracovních dní")}`);
  const shortenLeave = (l: LeaveRequest) => {
    if (l.to <= Math.max(l.from, day)) return;
    setLeaves((list) => list.map((x) => (x.id === l.id ? { ...x, to: x.to - 1 } : x)));
    setNotice(`Dovolená zkrácena – končí ${dateOf(l.to - 1)}.`);
  };
  const startAdd = (employeeId: string, d: number) => {
    if (d <= day || d >= day + 120) return;
    setWho(employeeId); setFrom(d); setTo(d); setShowAdd(true);
    setNotice(`Zapisuješ dovolenou od ${dateOf(d)} – doplň konec a potvrď nahoře.`);
  };
  const shownRows = showAllRows ? team : calRows;
  const overDays = cal.filter((d) => offCount(d) > rules.maxOff);
  const selected = selLeave ? leaves.find((l) => l.id === selLeave && (l.state === "Schváleno" || l.state === "Čeká")) ?? null : null;
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end", justifyContent: "space-between", borderBottom: "1px solid #d5dce5", marginTop: 22, marginBottom: 16 }}>
        <div role="tablist" aria-label="Části stránky Dovolené" style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {([
            ["cal", "Kalendář", upcoming.filter((l) => l.from <= day).length ? `${upcoming.filter((l) => l.from <= day).length} právě čerpá` : ""],
            ["req", "Žádosti", pending.length ? "" : "nic nečeká"],
            ["rules", "Pravidla a nárok", `max ${rules.maxOff} najednou`],
            ["hist", "Historie", `${history.length}`],
          ] as const).map(([k, t, sub]) => (
            <button key={k} role="tab" aria-selected={lvTab === k} onClick={() => setLvTab(k)} style={{
              display: "inline-flex", alignItems: "center", gap: 8, minHeight: 42, padding: "0 16px", cursor: "pointer", font: "inherit",
              border: 0, borderBottom: `3px solid ${lvTab === k ? "#2463eb" : "transparent"}`, background: "transparent",
              color: lvTab === k ? "#1a3a8a" : "#475467", fontWeight: lvTab === k ? 700 : 600,
            }}>
              {t}
              {sub && <span style={{ color: "#667085", fontWeight: 400, fontSize: 12 }}>· {sub}</span>}
              {k === "req" && pending.length > 0 && <span style={{ minWidth: 20, padding: "1px 7px", borderRadius: 20, background: "#b42318", color: "#fff", fontSize: 11, fontWeight: 700, textAlign: "center" }}>{pending.length}</span>}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingBottom: 8 }}>
          <button className="skip-button" onClick={() => { setLvTab("cal"); setShowAuto((v) => !v); }}>{showAuto || autoPlan ? "Skrýt rozvržení" : "Rozvrhnout zbytek dovolené"}</button>
          <button className="start-button" onClick={() => { setLvTab("cal"); setShowAdd((v) => !v); }}>{showAdd ? "Zavřít zapisování" : "+ Zapsat dovolenou"}</button>
        </div>
      </div>
      {lvTab === "cal" && (
        <>
      {showAdd && (
      <section className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Zapsat dovolenou (zadáváš ty)</h2>
            <p>Tohle není žádost – dovolenou tu zapisuješ ty jako manažer a uloží se rovnou jako schválená. Hra jen zkontroluje nárok a obsazenost. Žádosti od zaměstnanců najdeš výš v „Čekající žádosti“.</p>
          </div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
          <label style={LV_LABEL}>Zaměstnanec
            <select value={who} onChange={(e) => setWho(e.target.value)} style={{ ...LV_INPUT, minWidth: 200 }}>
              {LV_GROUPS.map((g) => team.some((e) => lvGroupOf(e) === g) && (
                <optgroup key={g} label={g}>
                  {team.filter((e) => lvGroupOf(e) === g).map((e) => {
                    const b = leaveBalance(e, leaves, rules, year, day);
                    return <option key={e.id} value={e.id}>{e.name} ({e.role ?? e.contract}{hasEntitlement(e, rules) ? ` · zbývá ${b.left} dní` : ""})</option>;
                  })}
                </optgroup>
              ))}
            </select>
          </label>
          <label style={LV_LABEL}>Od
            <select value={from} onChange={(e) => { const v = Number(e.target.value); setFrom(v); if (to < v) setTo(v); }} style={LV_INPUT}>
              {dayOptions.map((d) => <option key={d} value={d}>{weekdayOf(d)} {dateOf(d)}</option>)}
            </select>
          </label>
          <label style={LV_LABEL}>Do
            <select value={Math.max(from, to)} onChange={(e) => setTo(Number(e.target.value))} style={LV_INPUT}>
              {dayOptions.filter((d) => d >= from).map((d) => <option key={d} value={d}>{weekdayOf(d)} {dateOf(d)}</option>)}
            </select>
          </label>
          <label style={LV_LABEL}>Důvod
            <input value={reason} onChange={(e) => setReason(e.target.value)} style={{ ...LV_INPUT, width: 180 }} />
          </label>
          <button className="start-button" disabled={!who || !!draftCheck?.blocking} onClick={addLeave}>✓ Zapsat dovolenou</button>
        </div>
        {draftCheck && (
          <div style={{ marginTop: 8, fontSize: 13, color: "#344054" }}>
            {dnyText(draftCheck.days)} dovolené
            {draftCheck.days === 0 && byId.get(who) && (
              <small style={{ display: "block", color: "#667085" }}>
                V těchto dnech nemá chodit do práce (chodí {daysText(workDaysOf(byId.get(who) as Employee))}) – z nároku se nic neodečte.
              </small>
            )}
            <LeaveIssues check={draftCheck} />
          </div>
        )}
      </section>
      )}
      {(showAuto || autoPlan) && (
      <section className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Rozvrhnout zbytek dovolené do konce prosince</h2>
            <p>Navrhne každému dovolenou tak, aby mu zbylo nejvýš zadaný počet dní. Hlídá limit {rules.maxOff} lidí najednou, {rules.maxPerPos} z jedné pozice, aby nebyli pryč dva vedoucí zároveň, a týden před Vánoci (18.–24. 12.) nechává volný, dokud to jde.</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label style={{ fontSize: 13, color: "#344054" }}>Nechat max.{" "}
              <input type="number" min={0} max={20} value={keep} onChange={(e) => setKeep(Math.max(0, Math.min(20, Math.round(Number(e.target.value) || 0))))} style={{ ...LV_INPUT, width: 60 }} /> dní
            </label>
            <button className="start-button" onClick={buildAutoPlan}>Navrhnout</button>
          </div>
        </div>
        {autoPlan && (
          <div style={{ display: "grid", gap: 8 }}>
            {autoPlan.items.length === 0 && <div className="empty-employees">Nikomu nezbývá víc než {autoPlan.keep} dní – není co rozvrhovat.</div>}
            {autoPlan.items.length > 0 && (
              <table className="sch-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead><tr style={{ textAlign: "left", color: "#667085" }}><th style={{ padding: 6 }}>Zaměstnanec</th><th>Od</th><th>Do</th><th>Pracovních dní</th><th>Zbude</th></tr></thead>
                <tbody>
                  {LV_GROUPS.flatMap((g) => { const rows = autoPlan.items.filter((x) => { const e = byId.get(x.employeeId); return !!e && lvGroupOf(e) === g; }); return rows.length ? [
                    <tr key={`g-${g}`}><td colSpan={5} style={{ padding: "10px 6px 3px", fontSize: 11, fontWeight: 800, letterSpacing: ".04em", textTransform: "uppercase", color: LV_GROUP_COLOR[g], borderBottom: `2px solid ${LV_GROUP_COLOR[g]}` }}>{g}</td></tr>,
                    ...rows.map((x) => {
                    const i = autoPlan.items.indexOf(x);
                    const e = byId.get(x.employeeId);
                    const b = e ? leaveBalance(e, leaves, rules, year, day) : null;
                    const after = b ? b.left - b.pending - autoPlan.items.filter((y) => y.employeeId === x.employeeId).reduce((n, y) => n + y.days, 0) : 0;
                    return (
                      <tr key={i} style={{ borderTop: "1px solid #eaecf0" }}>
                        <td style={{ padding: 6 }}><strong>{e?.name}</strong> <small style={{ color: "#667085" }}>{e?.contract}{posOf(x.employeeId) ? ` · ${posOf(x.employeeId)}` : ""}</small></td>
                        <td>{dateOf(x.from)}</td><td>{dateOf(x.to)}</td><td>{x.days}</td><td>{after}</td>
                      </tr>
                    );
                  })] : []; })}
                </tbody>
              </table>
            )}
            {autoPlan.notes.map((t) => <small key={t} style={{ color: "#b54708", fontWeight: 600 }}>⚠ {t}</small>)}
            <div style={{ display: "flex", gap: 8 }}>
              {autoPlan.items.length > 0 && <button className="start-button" onClick={confirmAutoPlan}>Zapsat vše jako schválené</button>}
              <button className="dismiss-button" onClick={buildAutoPlan}>Navrhnout znovu</button>
              <button className="dismiss-button" onClick={() => setAutoPlan(null)}>Zavřít</button>
            </div>
          </div>
        )}
      </section>
      )}
      <section className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Kalendář dovolených <span style={{ color: "#667085", fontWeight: 400, fontSize: 14 }}>· {dateOf(cal0)} – {dateOf(calEnd)}</span></h2>
            <p>Klikni na pruh pro detail, zkrácení nebo zrušení. Kliknutím do prázdného dne v řádku začneš zapisovat novou dovolenou. U jména je, kolik dní ještě zbývá.</p>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className={`speed-button ${showAllRows ? "selected" : ""}`} onClick={() => setShowAllRows((v) => !v)} title="Ukáže i lidi, kteří v těchto týdnech dovolenou nemají">{showAllRows ? "Jen s dovolenou" : `Všichni (${team.length})`}</button>
            <button className="speed-button" onClick={() => setOffset((o) => o - 4)}>‹ Dřív</button>
            <button className={`speed-button ${offset === 0 ? "selected" : ""}`} onClick={() => setOffset(0)}>Teď</button>
            <button className="speed-button" onClick={() => setOffset((o) => o + 4)}>Později ›</button>
          </div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: 12, color: "#475467", marginBottom: 10 }}>
          {([["#dbe7ff", "1px solid #2463eb", "schválená"], ["#2463eb", "1px solid #1749bd", "právě čerpá"], ["#fff7ed", "1px dashed #c2410c", "čeká na schválení"], ["#fee4e2", "1px solid #f97066", "nemoc"], ["#fde4e1", "0", `den nad limit ${rules.maxOff}`]] as const).map(([bg, border, text]) => (
            <span key={text} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span aria-hidden="true" style={{ width: 18, height: 12, borderRadius: 3, background: bg, border }} />{text}</span>
          ))}
        </div>
        <div style={{ overflowX: "auto" }}>
          <div style={{ minWidth: 980, position: "relative" }}>
            {cal.includes(day) && <div aria-hidden="true" style={{ position: "absolute", top: 0, bottom: 0, left: colLeft(cal.indexOf(day)), width: colWidth, background: "#eef4ff" }} />}
            {overDays.map((d) => <div key={d} aria-hidden="true" style={{ position: "absolute", top: 0, bottom: 0, left: colLeft(cal.indexOf(d)), width: colWidth, background: "#fde4e1" }} />)}

            <div style={{ position: "relative", display: "grid", gridTemplateColumns: `${LV_NAME_W}px minmax(0, 1fr)`, alignItems: "end", borderBottom: "1px solid #d5dce5", paddingBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".4px", color: "#5b6676", paddingLeft: 8 }}>ZAMĚSTNANEC · ZBÝVÁ</span>
              <div style={{ display: "grid", gridTemplateColumns: `repeat(${calLen}, minmax(0, 1fr))`, textAlign: "center", fontSize: 11, lineHeight: 1.3 }}>
                {cal.map((d) => (
                  <span key={d} style={{ color: overDays.includes(d) ? "#9f1c12" : d === day ? "#1a3a8a" : weekdayIndex(d) >= 5 ? "#667085" : "#475467", fontWeight: d === day || overDays.includes(d) ? 800 : weekdayIndex(d) >= 5 ? 400 : 700 }}>
                    {DAY_SHORT[weekdayIndex(d)]}<br />{/\d+\./.test(dateOf(d)) ? dateOf(d).split(".")[0] : d}
                  </span>
                ))}
              </div>
            </div>

            {shownRows.length === 0 && <div className="empty-employees" style={{ position: "relative" }}>V těchto 4 týdnech nemá nikdo dovolenou ani žádost.</div>}
            {LV_GROUPS.flatMap((g) => {
              const rows = shownRows.filter((e) => lvGroupOf(e) === g);
              if (!rows.length) return [];
              return [
                <div key={`g-${g}`} style={{ position: "relative", padding: "9px 0 5px 8px", fontSize: 11, fontWeight: 800, letterSpacing: ".04em", textTransform: "uppercase", color: LV_GROUP_COLOR[g], borderBottom: `2px solid ${LV_GROUP_COLOR[g]}` }}>{g} · {rows.length}</div>,
                ...rows.flatMap((e) => {
                  const bal = hasEntitlement(e, rules) ? leaveBalance(e, leaves, rules, year, day) : null;
                  const bars = barsOf(e);
                  const sickSeg = sickBar(e);
                  const mine = selected && selected.employeeId === e.id ? selected : null;
                  const out = [
                    <div key={e.id} style={{ position: "relative", display: "grid", gridTemplateColumns: `${LV_NAME_W}px minmax(0, 1fr)`, alignItems: "center", borderBottom: "1px solid #edf0f4", background: mine ? "#f1f6ff" : undefined }}>
                      <div style={{ padding: "4px 8px", display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline", boxShadow: mine ? "inset 3px 0 0 #2463eb" : undefined }}>
                        <strong style={{ fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{e.name}</strong>
                        <span style={{ fontSize: 12, color: bal && bal.left < 0 ? "#b42318" : "#5b6676", whiteSpace: "nowrap" }} title={bal ? `Nárok ${bal.ent} · vyčerpáno ${bal.used} · naplánováno ${bal.planned}${bal.pending ? ` · čeká ${bal.pending}` : ""}` : "Bez nároku na dovolenou"}>
                          {e.contract}{bal ? ` · ${bal.left}` : ""}
                        </span>
                      </div>
                      <div style={{ position: "relative", height: 38, cursor: "copy", backgroundImage: "linear-gradient(to right, #edf0f4 1px, transparent 1px)", backgroundSize: `calc(100% / ${calLen}) 100%` }}
                        title="Kliknutím do volného dne začneš zapisovat dovolenou"
                        onClick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); const i = Math.min(calLen - 1, Math.max(0, Math.floor(((ev.clientX - r.left) / r.width) * calLen))); startAdd(e.id, cal[i]); }}>
                        {sickSeg && (
                          <span title={`Nemoc do ${dateOf(e.sickUntil ?? day)}`} style={{ position: "absolute", left: pctOf(sickSeg.a - cal0), width: pctOf(sickSeg.b - sickSeg.a + 1), top: 6, height: 26, boxSizing: "border-box", borderRadius: 6, border: "1px solid #f97066", background: "#fee4e2", color: "#9f1c12", fontSize: 11, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>N</span>
                        )}
                        {bars.map((l) => {
                          const a = Math.max(l.from, cal0), b = Math.min(l.to, calEnd);
                          const span = b - a + 1;
                          const wait = l.state === "Čeká";
                          const running = !wait && l.from <= day && l.to >= day;
                          const on = selLeave === l.id;
                          const days = leaveDaysOf(e, l.from, l.to);
                          const full = `${e.name}, ${dateOf(l.from)} – ${dateOf(l.to)}, ${workDaysText(days)}, ${wait ? "čeká na schválení" : running ? "právě čerpá" : "schválená"}`;
                          return (
                            <button key={l.id} aria-pressed={on} aria-label={full} title={full}
                              onClick={(ev) => { ev.stopPropagation(); if (wait) { setLvTab("req"); return; } setSelLeave(on ? null : l.id); }}
                              style={{
                                position: "absolute", left: pctOf(a - cal0), width: pctOf(span), top: on ? 4 : 6, height: on ? 30 : 26, boxSizing: "border-box", padding: "0 6px",
                                borderRadius: `${l.from < cal0 ? 0 : 6}px ${l.to > calEnd ? 0 : 6}px ${l.to > calEnd ? 0 : 6}px ${l.from < cal0 ? 0 : 6}px`,
                                border: wait ? "1px dashed #c2410c" : on ? "2px solid #1749bd" : running ? "1px solid #1749bd" : "1px solid #2463eb",
                                background: wait ? "#fff7ed" : on || running ? "#2463eb" : "#dbe7ff", color: wait ? "#9a3412" : on || running ? "#fff" : "#1a3a8a",
                                fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap", overflow: "hidden", font: "inherit",
                              }}>
                              <span style={{ fontSize: 12, fontWeight: 700 }}>{span >= 5 ? `${dateOf(l.from)} – ${dateOf(l.to)} · ${dnyText(days)}` : span >= 2 ? dnyText(days) : wait ? "?" : `${days}`}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>,
                  ];
                  if (mine) {
                    const days = leaveDaysOf(e, mine.from, mine.to);
                    const running = mine.from <= day;
                    const clash = overDays.filter((d) => d >= mine.from && d <= mine.to);
                    const res = check(mine);
                    out.push(
                      <div key={`${e.id}-detail`} style={{ position: "relative", zIndex: 2, display: "flex", flexWrap: "wrap", gap: "10px 18px", alignItems: "center", background: "#f1f6ff", borderTop: "1px solid #c7d7f7", borderBottom: "1px solid #c7d7f7", padding: "12px 14px" }}>
                        <div style={{ minWidth: 220 }}>
                          <strong style={{ display: "block", fontSize: 13, color: "#1a3a8a" }}>{e.name} · {dateOf(mine.from)} – {dateOf(mine.to)}</strong>
                          <span style={{ fontSize: 12, color: "#475467" }}>{workDaysText(days)} · {mine.reason}{running ? " · právě čerpá" : ""}</span>
                        </div>
                        <div style={{ flex: "1 1 300px", fontSize: 12 }}>
                          {clash.length > 0 && <strong style={{ display: "block", color: "#9f1c12" }}>Nad limit {rules.maxOff} lidí: {clash.map((d) => `${dateOf(d)} (pryč ${offCount(d)})`).join(", ")}</strong>}
                          <LeaveIssues check={res} />
                          {clash.length === 0 && res.issues.length === 0 && <span style={{ color: "#16743a", fontWeight: 600 }}>✓ Nárok i obsazenost v pořádku</span>}
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          {mine.to > Math.max(mine.from, day) && <button className="skip-button" onClick={() => shortenLeave(mine)}>Zkrátit o den (do {dateOf(mine.to - 1)})</button>}
                          <button className="dismiss-button" onClick={() => { cancel(mine); setSelLeave(null); }}>{running ? "Ukončit dřív" : "Zrušit dovolenou"}</button>
                          <button className="skip-button" onClick={() => setSelLeave(null)}>Zavřít</button>
                        </div>
                      </div>,
                    );
                  }
                  return out;
                }),
              ];
            })}

            <div style={{ position: "relative", display: "grid", gridTemplateColumns: `${LV_NAME_W}px minmax(0, 1fr)`, alignItems: "center", paddingTop: 8, borderTop: "1px solid #d5dce5" }}>
              <div style={{ padding: "0 8px" }}><strong style={{ fontSize: 13 }}>Pryč celkem</strong> <span style={{ fontSize: 12, color: "#5b6676" }}>· limit {rules.maxOff}</span></div>
              <div style={{ display: "grid", gridTemplateColumns: `repeat(${calLen}, minmax(0, 1fr))`, gap: 2, textAlign: "center", fontSize: 12, fontWeight: 700 }}>
                {cal.map((d) => {
                  const n = offCount(d);
                  const over = n > rules.maxOff, at = n === rules.maxOff;
                  return <span key={d} style={{ padding: "5px 0", borderRadius: 4, background: over ? "#9f1c12" : at ? "#ffedd5" : "transparent", color: over ? "#fff" : at ? "#7c2d12" : "#344054" }}>{n || ""}</span>;
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Probíhající a naplánované <span style={{ color: "#667085", fontWeight: 400 }}>({upcoming.length})</span></h2>
            <p>Schválené dovolené, které ještě neskončily. Zrušením se dny vrátí do nároku.</p>
          </div>
        </div>
        {upcoming.length === 0 && <div className="empty-employees">Nikdo nemá naplánovanou dovolenou.</div>}
        {upcoming.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <div style={{ minWidth: 720 }}>
              <div style={{ display: "grid", gridTemplateColumns: LV_LIST_COLS, gap: 12, padding: "8px 10px", background: "#f8fafc", fontSize: 11, fontWeight: 700, letterSpacing: ".4px", color: "#5b6676" }}><span>KDO</span><span>OD – DO</span><span>ČERPÁ</span><span>DŮVOD</span><span /></div>
              {(showAllUp ? upcoming : upcoming.slice(0, 5)).map((l) => {
                const e = byId.get(l.employeeId) as Employee;
                const running = l.from <= day;
                return (
                  <div key={l.id} style={{ display: "grid", gridTemplateColumns: LV_LIST_COLS, gap: 12, alignItems: "center", padding: "6px 10px", borderTop: "1px solid #edf0f4", fontSize: 13 }}>
                    <strong>{e.name}{running && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, color: "#1a3a8a", background: "#e8efff", borderRadius: 20, padding: "2px 8px" }}>právě čerpá</span>}</strong>
                    <span>{dateOf(l.from)} – {dateOf(l.to)}</span>
                    <span>{workDaysText(leaveDaysOf(e, l.from, l.to))}</span>
                    <span style={{ color: "#475467" }}>{l.reason}</span>
                    <button className={running ? "dismiss-button" : "skip-button"} onClick={() => cancel(l)}>{running ? "Ukončit dřív" : "Zrušit"}</button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {upcoming.length > 5 && <button className="text-button" style={{ marginTop: 10 }} onClick={() => setShowAllUp((v) => !v)}>{showAllUp ? "Zobrazit méně" : `Zobrazit dalších ${upcoming.length - 5}`}</button>}
      </section>
        </>
      )}
      {lvTab === "req" && (
        <>
      <section className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Čekající žádosti ({pending.length})</h2>
            <p>Červeně = nejde schválit (není nárok nebo termín proběhl). Oranžově = jde, ale provoz to oslabí.</p>
          </div>
          {pending.some((l) => !check(l).issues.length) && (
            <button className="start-button" onClick={() => pending.filter((l) => !check(l).issues.length).forEach((l) => onDecide(l.id, true))}>
              ✓ Schválit všechny bez problému ({pending.filter((l) => !check(l).issues.length).length})
            </button>
          )}
        </div>
        {pending.length === 0 && <div className="empty-employees">Žádná žádost nečeká.</div>}
        {pending.map((l) => {
          const e = byId.get(l.employeeId) as Employee;
          const c = check(l);
          const b = leaveBalance(e, leaves, rules, yearOfDay(l.from), day, l.id);
          return (
            <div className="add-row" key={l.id} style={{ alignItems: "center" }}>
              <span style={{ flex: 1, minWidth: 240, fontSize: 13, color: "#344054" }}>
                <strong>{e.name}</strong> <small style={{ color: "#667085" }}>{e.contract} · {posOf(e.id) ?? "bez pozice"}</small><br />
                {dateOf(l.from)} – {dateOf(l.to)} · {dnyText(c.days)} · {l.reason}
                {hasEntitlement(e, rules) && <small style={{ color: "#667085" }}> · nárok: zbývá {b.left} z {b.ent}</small>}
                <LeaveIssues check={c} />
              </span>
              <button className="start-button" disabled={c.blocking} title={c.blocking ? "Nejde schválit" : ""}
                onClick={() => { if (c.issues.length && !window.confirm(`${e.name}: ${c.issues.map((i) => i.text).join(" ")}\n\nPřesto schválit?`)) return; onDecide(l.id, true); }}>Schválit</button>
              <button className="dismiss-button" onClick={() => onDecide(l.id, false)}>Zamítnout</button>
            </div>
          );
        })}
      </section>

        </>
      )}
      {lvTab === "rules" && (
        <>
      <section className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Pravidla dovolených</h2>
            <p>Nárok se počítá na herní rok (360 dní). Dovolená „stojí“ jen dny, kdy by člověk normálně chodil do práce. Kmenoví (HPP) mají v plánu směn každý den.</p>
          </div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-end" }}>
          <label style={LV_LABEL}>Nárok HPP (dní / rok)
            <input type="number" min={0} max={60} value={rules.yearDays} onChange={(e) => setRules({ ...rules, yearDays: num(e.target.value, 0, 60) })} style={{ ...LV_INPUT, width: 90 }} />
          </label>
          <label style={LV_LABEL}>Nárok brigádníka (dní / rok)
            <input type="number" min={0} max={60} value={rules.brigDays} onChange={(e) => setRules({ ...rules, brigDays: num(e.target.value, 0, 60) })} style={{ ...LV_INPUT, width: 90 }} />
          </label>
          <label style={LV_LABEL}>Max. lidí pryč najednou
            <input type="number" min={1} max={20} value={rules.maxOff} onChange={(e) => setRules({ ...rules, maxOff: num(e.target.value, 1, 20) })} style={{ ...LV_INPUT, width: 90 }} />
          </label>
          <label style={LV_LABEL}>Max. ze stejné pozice
            <input type="number" min={1} max={10} value={rules.maxPerPos} onChange={(e) => setRules({ ...rules, maxPerPos: num(e.target.value, 1, 10) })} style={{ ...LV_INPUT, width: 90 }} />
          </label>
          <label style={LV_LABEL}>Žádat aspoň (dní předem)
            <input type="number" min={0} max={30} value={rules.minNotice} onChange={(e) => setRules({ ...rules, minNotice: num(e.target.value, 0, 30) })} style={{ ...LV_INPUT, width: 90 }} />
          </label>
          <label style={{ display: "inline-flex", gap: 8, alignItems: "center", fontSize: 13, color: "#344054", paddingBottom: 6 }}>
            <input type="checkbox" checked={rules.auto} onChange={(e) => setRules({ ...rules, auto: e.target.checked })} />
            <span><strong>Automatické schvalování</strong><br /><small style={{ color: "#667085" }}>žádosti bez jediného problému se schválí samy, ostatní nechá na tobě</small></span>
          </label>
        </div>
        <p style={{ fontSize: 12, color: "#667085", margin: "10px 0 0" }}>Brigádník s nárokem 0 si bere neplacené volno – nárok se u něj nehlídá, jen obsazenost. Individuální nárok nastavíš v tabulce níže.</p>
      </section>

      <section className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Nárok na dovolenou · rok {year + 1}</h2>
            <p>Vyčerpáno = už proběhlo · naplánováno = schválené do budoucna · zbývá = nárok − vyčerpáno − naplánováno.</p>
          </div>
        </div>
        <div className="employee-table roster">
          <div className="table-header"><span>ZAMĚSTNANEC</span><span>NÁROK</span><span>VYČERPÁNO</span><span>NAPLÁNOVÁNO</span><span>ČEKÁ</span><span>ZBÝVÁ</span></div>
          {LV_GROUPS.flatMap((g) => { const rows = team.filter((e) => lvGroupOf(e) === g); return rows.length ? [
            <div key={`g-${g}`} style={{ padding: "12px 12px 4px", fontSize: 11, fontWeight: 800, letterSpacing: ".04em", textTransform: "uppercase", color: LV_GROUP_COLOR[g], borderBottom: `2px solid ${LV_GROUP_COLOR[g]}` }}>{g} · {rows.length}</div>,
            ...rows.map((e) => {
            const b = leaveBalance(e, leaves, rules, year, day);
            return (
              <div className="employee-row" key={e.id}>
                <div className="employee-name"><div><strong>{e.name}</strong><span>{e.role ? `${e.role} · ` : ""}{e.contract} · {posOf(e.id) ?? "bez pozice"}</span></div></div>
                <div className="employee-pay">
                  <input type="number" min={0} max={60} value={b.ent} title="Individuální nárok – přepíše pravidlo"
                    onChange={(ev) => onUpdate(e.id, { vacationDays: num(ev.target.value, 0, 60) })} style={{ ...LV_INPUT, width: 64 }} />
                  <span>{e.vacationDays !== undefined ? <button className="skip-button" style={{ padding: "1px 6px", fontSize: 11 }} onClick={() => onUpdate(e.id, { vacationDays: undefined })}>podle pravidla</button> : "podle pravidla"}</span>
                </div>
                <div className="employee-pay"><strong>{b.used}</strong><span>dní</span></div>
                <div className="employee-pay"><strong>{b.planned}</strong><span>dní</span></div>
                <div className="employee-pay"><strong>{b.pending}</strong><span>dní</span></div>
                <div className="employee-pay">
                  <strong style={{ color: !b.ent ? "#98a2b3" : b.left <= 0 ? "#b42318" : b.left <= 3 ? "#b54708" : "#16743a" }}>{b.ent ? b.left : "—"}</strong>
                  <span>{b.ent ? "dní" : "neplacené volno"}</span>
                </div>
              </div>
            );
          })] : []; })}
        </div>
      </section>

        </>
      )}
      {lvTab === "hist" && (
        <>
      {history.length === 0 ? <section className="panel subpage-panel"><div className="empty-employees">Zatím žádná historie.</div></section> : (
        <section className="panel subpage-panel">
          <div className="panel-heading"><div><h2>Historie</h2><p>Vyřízené žádosti a proběhlé dovolené</p></div></div>
          {history.map((l) => (
            <div className="add-row" key={l.id} style={{ alignItems: "center" }}>
              <span style={{ flex: 1, fontSize: 13, color: "#344054" }}><strong>{byId.get(l.employeeId)?.name}</strong> · {dateOf(l.from)} – {dateOf(l.to)} · {l.reason}</span>
              <Chip label={l.state === "Schváleno" ? "Vyřešený" : "Urgentní"} text={l.state === "Schváleno" ? "Vyčerpáno" : l.state} />
            </div>
          ))}
        </section>
      )}        </>
      )}

    </>
  );
}

type GameEvent = { id: string; icon: string; tone: "green" | "gold" | "red"; title: string; text: string; time: string };

/* ---------- Automatika: události, které se dějí samy ---------- */

type AutoSettings = {
  mails: boolean; // e-maily od centrály, prodejen, zákazníků a dodavatelů
  leaves: boolean; // zaměstnanci sami žádají o volno
  sickness: boolean; // zaměstnanci onemocní a pošlou omluvenku
  autoRestock: boolean; // lidé na směně sami doplňují regály
  awayRestock?: boolean; // když nejsi přihlášený, lidé sami doplní, co skoro chybí (potvrdíš po přihlášení)
  autoOrder: boolean; // večer se samo objedná zboží, kterého je ve skladu málo
  candidates: boolean; // chodí nové životopisy
  resignations?: boolean; // zaměstnanci můžou sami podat výpověď
  eveningDiscount?: boolean; // večerní sleva pečiva (po 19:00 zlevní člověk na čerstvosti)
  chatIncoming?: boolean; // kolegové sami píšou na WhatsApp
  selfTraining: boolean; // školení si dělají sami během směn (bez posílání)
  homeTraining: boolean; // ve volnu si školení dělají sami doma
  lenkaTrainers?: boolean; // Lenka přiděluje trenéry nováčkům sama
  intensity: 1 | 2 | 3; // jak často se věci dějí
};
const DEFAULT_AUTO: AutoSettings = { mails: true, leaves: true, sickness: true, autoRestock: false, awayRestock: true, autoOrder: false, candidates: true, resignations: true, chatIncoming: true, eveningDiscount: true, selfTraining: false, homeTraining: true, intensity: 2 };
const INTENSITY_LABEL: Record<number, string> = { 1: "Klidný provoz", 2: "Běžný provoz", 3: "Hektický provoz" };

const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)];
const chance = (p: number) => Math.random() < p;
const OTHER_STORES = STORES.filter((s) => s !== "Centrála");
const LEAVE_REASONS = [
  "Rodinné důvody", "Svatba v rodině", "Dovolená s rodinou", "Lékař s dítětem", "Stěhování",
  "Zkouška ve škole", "Prodloužený víkend", "Návštěva rodičů", "Úřední záležitosti",
];

type AutoContext = {
  t: number; // absolutní herní hodina
  d: number;
  h: number;
  products: Product[];
  employees: Employee[];
  plan: Shift[];
  yesterday?: DayRecord;
  factor: number;
  trainings: Training[];
  results: Results;
  onlyHelp?: boolean; // vytvořit jen žádost o výpomoc z jiné prodejny
};

// Vytvoří e-mail podle toho, co se zrovna v prodejně děje.
function makeAutoMail(ctx: AutoContext): Mail | null {
  const { t, d, h, products } = ctx;
  const time = `Den ${d} · ${pad(h)}:00`;
  const due = (hours: number) => {
    const at = t + hours;
    return { dueAt: at, deadline: `Den ${Math.floor(at / 24) + 1} do ${pad(at % 24)}:00` };
  };
  const mail = (
    store: string, from: string, subject: string, category: string, priority: Priority, body: string, hours: number
  ): Mail => ({
    ...newMail(crypto.randomUUID(), store, subject, category, time, priority, "Nový", body),
    from, ...due(hours), auto: true,
  });

  const fresh = products.filter((p) => CATEGORIES.find((c) => c.name === p.category)?.fresh);
  const expired = products.filter((p) => levelOf(p, d) === "expired");
  const out = products.filter((p) => levelOf(p, d) === "out");
  const shiftNames = ctx.plan.map((s) => s.name);
  const mandatoryOpen = ctx.trainings.filter((tr) => tr.mandatory)
    .reduce((n, tr) => n + ctx.employees.filter((e) => !ctx.results[e.id]?.[tr.id]?.done).length, 0);

  // Každá šablona má váhu – čím vyšší, tím častěji přijde. Některé chodí jen za určitých okolností.
  const templates: { w: number; make: () => Mail; help?: boolean }[] = [
    {
      w: 3,
      make: () => {
        const p = pick(fresh.length ? fresh : products);
        return mail("Centrála", "Oddělení kvality", `Kontrola šarže – ${p.name}`, "Kontrola kvality", pick(["Vysoká", "Urgentní"]),
          `Dodavatel hlásí možný problém se šarží zboží „${p.name}“ (${p.category}). Zkontrolujte na prodejně i ve skladu datum spotřeby a stav balení. Výsledek kontroly zapište do poznámky a stav nastavte na Vyřešený.`, 3);
      },
    },
    {
      w: 2,
      make: () => mail("Centrála", RM, "Kontrola cenovek a akčního letáku", "Cenovky a akce", "Normální",
        "Od zítřka platí nový akční leták. Zkontrolujte, že akční zboží je vystavené, cenovky odpovídají letáku a staré akční cedulky jsou pryč.", 10),
    },
    {
      w: 0, // žádosti o výpomoc chodí samostatně (viz tick), ne v náhodném výběru mailů
      help: true,
      make: () => {
        const store = pick(OTHER_STORES);
        const count = 1 + Math.floor(Math.random() * 3);
        const forDay = h < 12 ? d : d + 1;
        const shift = shiftNames.length ? pick(shiftNames) : "Ranní";
        const when = forDay === d ? "dnes" : "zítra";
        const people = count === 1 ? "jednoho člověka" : `${count} lidi`;
        return {
          ...mail(store, `Vedoucí – ${store}`, `${store} – výpomoc: ${count} ${count === 1 ? "člověk" : "lidé"} (${when}, ${shift.toLowerCase()})`, "Personální požadavek", "Vysoká",
            `Máme lidi na nemocenské a nestíháme. Potřebovali bychom ${when} na ${shift.toLowerCase()} směnu ${people}. Pošlete, koho můžete – i méně nám pomůže.`, 4),
          // Výpomoc nemá termín ani sankci – když nepomůžeš, prodejna si poradí jinak.
          dueAt: undefined, deadline: "",
          help: { count, day: forDay, shift, store },
        };
      },
    },
    {
      w: 1,
      make: () => {
        const store = pick(OTHER_STORES);
        const c = pick(CATEGORIES);
        return mail(store, `Vedoucí – ${store}`, `${store} – přebytek zboží (${c.name})`, "Přesun zboží", "Nízká",
          `Máme přebytek zboží z kategorie ${c.name}. Mohli byste převzít jednu paletu do konce zítřka? Jinak nám propadne.`, 24);
      },
    },
    {
      w: 1,
      make: () => mail("Centrála", "Provozní oddělení", "Ohlášená hygienická kontrola", "Kontrola kvality", "Vysoká",
        "Zítra dopoledne přijde kontrola z hygieny. Zkontrolujte teploty v chladicích a mrazicích boxech, záznamy o úklidu a datum spotřeby u čerstvého zboží.", 18),
    },
    {
      w: 1,
      make: () => mail("Centrála", "Logistika", "Zpoždění ranní dodávky", "Provozní problém", "Normální",
        "Kamion s ranní dodávkou má poruchu, dorazí s cca dvouhodinovým zpožděním. Upravte prosím plán vybalování a informujte směnu.", 6),
    },
    {
      w: 1,
      make: () => mail("Centrála", RM, "Inventura – příprava", "Provozní problém", "Normální",
        "Příští týden proběhne inventura. Připravte sklad, zkontrolujte rozbité a neprodejné zboží a nahlaste počet lidí, které na inventuru vyčleníte.", 48),
    },
  ];
  if (expired.length) {
    templates.push({
      w: 4,
      make: () => {
        const p = pick(expired);
        return mail("Zákazník", "Zákazník – reklamace", `Stížnost: prošlé zboží (${p.name})`, "Stížnost zákazníka", "Vysoká",
          `Dobrý den, dnes jsem u vás koupil(a) „${p.name}“ a doma jsem zjistil(a), že je po datu spotřeby. To se snad nemůže stát! Žádám vrácení peněz a nápravu.`, 6);
      },
    });
  }
  if (out.length) {
    templates.push({
      w: 2,
      make: () => {
        const p = pick(out);
        return mail("Zákazník", "Zákazník – podněty", `Prázdný regál – ${p.name}`, "Stížnost zákazníka", "Normální",
          `Už podruhé jsem u vás nesehnal(a) „${p.name}“. Regál je prázdný. Budete to mít zase v nabídce?`, 12);
      },
    });
  }
  if (ctx.factor > 0 && ctx.factor < 0.9) {
    templates.push({
      w: 4,
      make: () => mail("Centrála", RM, "Dlouhé fronty a málo lidí na prodejně", "Personální požadavek", "Urgentní",
        "Z kamerového systému vidím dlouhé fronty a neobsazené úseky. Okamžitě doplňte lidi na směnu a otevřete druhou pokladnu. Pošlete mi, jak jste to vyřešil(a).", 2),
    });
  }
  if (ctx.yesterday && resultOf(ctx.yesterday) < 0) {
    const r = ctx.yesterday;
    templates.push({
      w: 3,
      make: () => mail("Centrála", "Finanční oddělení", `Ztráta za den ${r.day}`, "Zpráva", "Vysoká",
        `Prodejna skončila za den ${r.day} ve ztrátě ${signed(resultOf(r))}. Tržby ${money(r.revenue)}, mzdy ${money(r.wages)}. Pošlete prosím vysvětlení a plán nápravy (obsazení směn, odpisy, dostupnost zboží).`, 8),
    });
  }
  if (mandatoryOpen > 0) {
    templates.push({
      w: 1,
      make: () => mail("Centrála", "HR oddělení", "Nedokončená povinná školení", "Personální požadavek", "Normální",
        `Na prodejně je stále ${mandatoryOpen}× nedokončené povinné školení. Zajistěte prosím, aby si je zaměstnanci během směn dodělali.`, 48),
    });
  }

  // ---------- Regionální manažer, zákazníci, technika, centrála (víc úkolů k řešení) ----------
  const RM = `Regionální manažer – ${BOSS_NAME}`;
  const staffNames = ctx.employees.filter((e) => !isManagement(e.id) && !e.guestOf).map((e) => e.name);
  const anyone = () => (staffNames.length ? pick(staffNames) : "pokladní");
  const freshLow = products.filter((p) => CATEGORIES.find((c) => c.name === p.category)?.fresh && (levelOf(p, d) === "low" || levelOf(p, d) === "out"));
  const bakeLow = products.filter((p) => p.category === "Pečivo" && (levelOf(p, d) === "low" || levelOf(p, d) === "out"));
  const score = 58 + Math.floor(Math.random() * 38);
  templates.push(
    { w: 3, make: () => mail("Centrála", RM, "Návštěva prodejny – zítra dopoledne", "Kontrola vedení", "Vysoká",
      "Zítra kolem 10:00 se u vás zastavím. Chci vidět: čistý vstup a vozíky, plné ovoce a zeleninu bez nahnilých kusů, pekárnu plnou i odpoledne, správné cenovky u akcí a obsazené pokladny podle plánu. Dejte prosím vědět, že je vše připraveno.", 20) },
    { w: 2, make: () => mail("Centrála", RM, "Týdenní reporting – tržby, odpisy, personál", "Zpráva", "Normální",
      "Pošlete mi do pátku krátké shrnutí týdne: tržby proti plánu, odpisy (hlavně ovoce, zelenina, pečivo), absence a přesčasy. U odchylek prosím uveďte důvod a co s tím uděláte.", 36) },
    { w: 2, make: () => mail("Centrála", RM, `Mystery shopping – výsledek ${score} %`, "Kontrola vedení", score < 75 ? "Vysoká" : "Normální",
      `Proběhl u vás mystery shopping s výsledkem ${score} %. ${score < 75 ? "Výhrady: nikdo nepozdravil u vstupu, čekání u pokladny přes 5 minut, prázdná místa v regálu pečiva." : "Pochvala za ochotu personálu, drobné výhrady k pořádku u vratných lahví."} Proberte to prosím se směnami a pošlete mi opatření.`, 24) },
    { w: 2, make: () => mail("Centrála", RM, "Plán směn na příští týden ke schválení", "Personální požadavek", "Normální",
      "Pošlete mi prosím plán směn na příští týden. Hlídejte, ať jsou na každé směně 2 lidé z vedení, pekař a obsazená hlavní pokladna, a ať nikdo nemá méně než 11 h odpočinku mezi směnami.", 30) },
    { w: 2, make: () => mail("Centrála", RM, "Víkendová akce – posílení pokladen", "Cenovky a akce", "Vysoká",
      "O víkendu běží velká akce na maso a nápoje. Počítejte s vyšší návštěvností – posilte odpolední směny, nachystejte zboží do skladu a připravte druhou a třetí pokladnu. Kdo bude odbíhat na pokladny?", 24) },
    { w: 1, make: () => mail("Centrála", RM, "Úkoly z porady vedoucích prodejen", "Zpráva", "Normální",
      "Shrnutí z porady: 1) snížit odpisy čerstvého zboží o 10 %, 2) pekárna plná do 19:00, 3) každý nový HPP musí mít trenéra, 4) hlásit poruchy techniky do 24 h. Potvrďte prosím, že úkoly máte rozdělené.", 48) },
    { w: 1, make: () => mail("Centrála", RM, "BOZP – kontrola únikových cest a hasicích přístrojů", "Kontrola kvality", "Vysoká",
      "Při minulé kontrole byly ve skladu palety v únikové cestě. Do zítřka prosím zkontrolujte únikové cesty, hasicí přístroje (revizní štítky) a lékárničku. Pošlete fotku nebo potvrzení.", 18) },
    { w: 1, make: () => mail("Centrála", RM, "Vozíky a okolí prodejny", "Provozní problém", "Nízká",
      "Zákazníci si stěžují na rozházené vozíky na parkovišti a plné koše u vchodu. Zařaďte prosím do směny pravidelnou kontrolu okolí prodejny.", 12) },
    // Zákazníci
    { w: 3, make: () => mail("Zákazník", "Zákazník – stížnost", "Stížnost: dlouhá fronta, otevřená jen jedna pokladna", "Stížnost zákazníka", "Vysoká",
      "Dobrý den, dnes odpoledne jsem čekal(a) ve frontě přes 10 minut, otevřená byla jen jedna pokladna, i když v prodejně bylo několik zaměstnanců. Tohle se opakuje. Prosím o nápravu.", 8) },
    { w: 2, make: () => { const n = anyone(); return mail("Zákazník", "Zákazník – stížnost", `Stížnost na chování zaměstnance (${n})`, "Stížnost zákazníka", "Vysoká",
      `Dobrý den, při dotazu na zboží mi zaměstnanec/zaměstnankyně ${n} odpověděl(a) velmi nepříjemně a odešel/odešla. Takové jednání nečekám. Prosím, řešte to.`, 12); } },
    { w: 2, make: () => { const p = pick(products); return mail("Zákazník", "Zákazník – stížnost", `Jiná cena na pokladně – ${p.name}`, "Stížnost zákazníka", "Normální",
      `U regálu byla u „${p.name}“ cena ${money(p.price * 0.85)}, na pokladně mi naúčtovali ${money(p.price)}. Chci vrátit rozdíl a opravte prosím cenovku.`, 10); } },
    { w: 2, make: () => { const p = pick(fresh.length ? fresh : products); return mail("Zákazník", "Zákazník – reklamace", `Reklamace: zkažené zboží (${p.name})`, "Stížnost zákazníka", "Vysoká",
      `Koupil(a) jsem u vás „${p.name}“ a doma bylo zkažené / s plísní, přestože datum bylo v pořádku. Posílám fotku. Žádám vrácení peněz a prosím zkontrolujte celou dodávku.`, 8); } },
    { w: 1, make: () => { const n = anyone(); return mail("Zákazník", "Zákazník – pochvala", `Poděkování – ${n}`, "Zpráva", "Nízká",
      `Chtěl(a) bych poděkovat zaměstnanci/zaměstnankyni ${n}, která mi ochotně pomohla najít zboží a dokonce donesla nové ze skladu. Takový přístup se cení!`, 48); } },
    { w: 1, make: () => mail("Zákazník", "Zákazník – dotaz", "Ztracená peněženka u pokladny", "Provozní problém", "Normální",
      "Dobrý den, včera večer jsem u vás zřejmě zapomněl(a) hnědou peněženku u pokladny č. 2. Nenašel ji někdo? Děkuji.", 12) },
    // Technika a provoz (hlásí vedení / Martin Pechánek)
    { w: 2, make: () => mail("Prodejna", "Martin Pechánek", "Porucha chladicího boxu MOPRO", "Provozní problém", "Urgentní",
      "Chladicí box s MOPRem ukazuje 9 °C. Zboží jsem zatím přesunul do skladu do chladírny. Je potřeba okamžitě objednat servis a rozhodnout, co z vystaveného zboží odepíšeme.", 2) },
    { w: 1, make: () => mail("Prodejna", "Martin Pechánek", "Nefunkční pokladna č. 3", "Provozní problém", "Vysoká",
      "Pokladna č. 3 nečte karty a tiskárna účtenek se zasekává. Nahlásil jsem to na helpdesk, ale bez opravy budou o víkendu jen 2 pokladny. Prosím o urgenci.", 6) },
    { w: 1, make: () => mail("Prodejna", "Martin Pechánek", "Pec v pekárně – chyba teploty", "Provozní problém", "Vysoká",
      "Druhá pec v pekárně hlásí chybu teploty a vypíná se. Pečeme jen v jedné, takže odpoledne nemusíme stihnout doplnit pečivo. Objednáš servis?", 6) },
    // Centrála
    { w: 2, make: () => { const p = pick(products); return mail("Centrála", "Oddělení kvality", `STAŽENÍ Z PRODEJE – ${p.name}`, "Kontrola kvality", "Urgentní",
      `Okamžitě stáhněte z prodeje zboží „${p.name}“ (vybrané šarže – možná přítomnost cizího tělesa). Zboží označte, uložte odděleně a potvrďte stažení. Zákazníkům vracejte peníze i bez účtenky.`, 2); } },
    { w: 1, make: () => mail("Centrála", "HR oddělení", "Docházka – chybějící záznamy", "Personální požadavek", "Normální",
      "V docházce za minulý týden chybí u několika lidí příchody/odchody. Doplňte je prosím do konce týdne, jinak nepůjde správně spočítat mzdy.", 30) },
  );
  if (freshLow.length >= 3) {
    templates.push({ w: 3, make: () => mail("Centrála", RM, "Prázdné regály čerstvého zboží", "Kontrola vedení", "Urgentní",
      `Na kamerách vidím prázdná místa v čerstvém zboží (např. ${freshLow.slice(0, 3).map((p) => p.name).join(", ")}). Tohle je to první, co zákazník vidí. Do hodiny prosím doplňte a napište mi, proč se to stalo.`, 2) });
  }
  if (bakeLow.length >= 2) {
    templates.push({ w: 3, make: () => mail("Centrála", RM, "Pekárna není plná", "Kontrola vedení", "Vysoká",
      `Pekárna je poloprázdná (${bakeLow.slice(0, 3).map((p) => p.name).join(", ")}). Pečivo musí být čerstvé a regál plný po celý den. Kdo dnes peče a má na to zaměření?`, 3) });
  }
  if (expired.length >= 3) {
    templates.push({ w: 3, make: () => mail("Centrála", RM, `Prošlé zboží v regálech (${expired.length} položek)`, "Kontrola vedení", "Urgentní",
      `Na prodejně je ${expired.length} položek po datu spotřeby. To je riziko pokuty od inspekce. Okamžitě vyřaďte a zařaďte do každé směny kontrolu čerstvosti.`, 2) });
  }
  if (ctx.yesterday && ctx.yesterday.revenue > 0 && ctx.yesterday.writeOffs / ctx.yesterday.revenue > 0.02) {
    const r = ctx.yesterday;
    templates.push({ w: 3, make: () => mail("Centrála", RM, `Vysoké odpisy za den ${r.day}`, "Zpráva", "Vysoká",
      `Odpisy za den ${r.day} byly ${money(r.writeOffs)} (${((r.writeOffs / r.revenue) * 100).toFixed(1).replace(".", ",")} % tržeb). Cíl je pod 1,5 %. Pošlete mi rozpis důvodů (Zásoby → Odpisy → Tisk protokolu) a opatření.`, 12) });
  }
  if (ctx.yesterday && ctx.yesterday.staffFactor > 0 && ctx.yesterday.staffFactor < 0.85) {
    const r = ctx.yesterday;
    templates.push({ w: 3, make: () => mail("Centrála", RM, `Včera chyběli lidé na směnách`, "Personální požadavek", "Vysoká",
      `Za den ${r.day} jste měli obsazení jen na ${Math.round(r.staffFactor * 100)} % a přišli jste o tržby. Jak to zajistíte do budoucna? Zvažte výpomoc z okolních prodejen nebo brigádníky.`, 12) });
  }
  if (ctx.onlyHelp) return templates.find((x) => x.help)?.make() ?? null;
  const total = templates.reduce((n, x) => n + x.w, 0);
  let r = Math.random() * total;
  for (const x of templates) {
    r -= x.w;
    if (r <= 0) return x.make();
  }
  return templates[0]?.make() ?? null;
}

function SettingsPage({ settings, setSettings, onReset }: {
  settings: AutoSettings;
  setSettings: React.Dispatch<React.SetStateAction<AutoSettings>>;
  onReset: () => void;
}) {
  const toggle = (key: keyof Omit<AutoSettings, "intensity">) => setSettings((s) => ({ ...s, [key]: !({ ...DEFAULT_AUTO, ...s })[key] }));
  const items: { key: keyof Omit<AutoSettings, "intensity">; name: string; text: string }[] = [
    { key: "mails", name: "Automatické e-maily", text: "Centrála, ostatní prodejny, zákazníci a logistika posílají požadavky podle toho, co se na prodejně děje (prošlé zboží, ztráta, fronty…). Každý má termín – když ho propásneš, zapíše se to a u urgentních přijde sankce." },
    { key: "leaves", name: "Žádosti o volno", text: "Zaměstnanci sami žádají o dovolenou na příští dny. Když žádost nevyřídíš do začátku volna, propadne a člověk bude nespokojený (klesne mu výkon)." },
    { key: "sickness", name: "Nemoci a omluvenky", text: "Ráno před směnou může někdo onemocnět – pošle omluvenku a na pár dní vypadne. Musíš za něj najít náhradu." },
    { key: "homeTraining", name: "Školení doma ve volnu", text: "Zapnuto = kdo nemá směnu (volno), si přes den sám doma projde kus školení, nemusíš ho posílat. Nemocní ne." },
    { key: "selfTraining", name: "Školení si dělají sami", text: "Vypnuto = školení dělají jen ti, které pošleš do zázemí z jejich profilu. Zapnuto = během směn si je postupně dělají i sami." },
    { key: "chatIncoming", name: "Zprávy od kolegů na WhatsApp", text: "Zapnuto = Lenka, vedoucí i zaměstnanci ti sami píšou: co v jejich úseku došlo nebo končí, kdo chybí na směně, porucha, nemoc, výpověď, shrnutí směny, poděkování – a občas i jen tak: rada, nápad, postřeh od zákazníků nebo pokec. Na zprávu můžeš rovnou odpovědět (např. „jo, doplň to“) a vedoucí to udělá." },
    { key: "resignations", name: "Výpovědi zaměstnanců", text: "Zapnuto = zaměstnanci můžou sami podat výpověď – častěji po výtkách a srážkách, zamítnutém volnu nebo přetížení, občas i jen tak. Najdeš je v Zaměstnanci → Personální oddělení a v Prioritách dne, kde je můžeš zkusit přemluvit." },
    { key: "eveningDiscount", name: "Večerní sleva pečiva", text: "Zapnuto = v 19:00 zlevní člověk na čerstvosti pečivo, které ten den končí. Cena neklesne pod nákupní cenu + 2 Kč (u zboží do 10 Kč stačí, aby nebylo ve ztrátě). Když na směně nikdo čerstvost nemá, sleva neproběhne a dostaneš upozornění." },
    { key: "candidates", name: "Nové životopisy", text: "Každé dopoledne přijdou nové životopisy uchazečů. Kdo čeká déle než týden, najde si jinou práci." },
    { key: "autoRestock", name: "Samostatné doplňování regálů", text: "Lidé na směně (hlavně doplňování a sklad) sami doplňují zboží, které dochází, a vyřazují prošlé. Ty už to nemusíš posílat ručně." },
    { key: "awayRestock", name: "Doplňování, když nejsi přihlášený", text: "Zapnuto = když nejsi ve hře, lidé na směně (i na noční) sami doplní a upečou zboží, které skoro dochází, a vyřadí prošlé. Po přihlášení to najdeš v Zásobách → Doplněno bez tebe a jen to odklikneš. Když je prázdný i sklad, zapíšou, co je potřeba objednat." },
    { key: "autoOrder", name: "Automatické objednávky", text: "Každý večer ve 21:00 (před uzávěrkou) se objedná doporučené množství všeho, co dochází. Zaplatí se hned, dorazí ráno v 6:00. Vypnuto = objednáváš sama v Zásobách → Objednávka zboží." },
  ];
  return (
    <div style={{ marginTop: 22 }}>
      <div className="panel subpage-panel">
        <div className="panel-heading">
          <div><h2>Automatika</h2><p>Co se má v prodejně dít samo během herního času</p></div>
        </div>
        <div className="time-controls" style={{ marginBottom: 14 }}>
          {([1, 2, 3] as const).map((n) => (
            <button key={n} className={`speed-button ${settings.intensity === n ? "selected" : ""}`} onClick={() => setSettings((s) => ({ ...s, intensity: n }))}>
              {INTENSITY_LABEL[n]}
            </button>
          ))}
        </div>
        {items.map((it) => (
          <div className="add-row" key={it.key}>
            <span style={{ flex: 1, minWidth: 220, fontSize: 13, color: "#344054" }}>
              <strong>{it.name}</strong><br />
              <small style={{ color: "#667085" }}>{it.text}</small>
            </span>
            <button className={`speed-button ${settings[it.key] ? "selected" : ""}`} onClick={() => toggle(it.key)}>
              {settings[it.key] ? "✓ Zapnuto" : "Vypnuto"}
            </button>
          </div>
        ))}
      </div>

      <div className="panel subpage-panel">
        <div className="panel-heading">
          <div><h2>Začít znovu</h2><p>Smaže všechna data prodejny (zaměstnance, směny, finance, docházku, zásoby, zprávy i herní čas) v databázi i v prohlížeči.</p></div>
          <button className="dismiss-button" onClick={onReset}>Smazat vše a začít od nuly</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Výpomoc: žádosti od jiných prodejen a půjčování lidí k nám ---------- */

type BorrowPick = { candidate: Candidate; position: Position };

function HelpPage({ helpMails, day, dateOf, helpEmployees, planOf, onSendHelp, shifts, onBorrow, guests, onCancelGuest }: {
  helpMails: Mail[];
  day: number;
  dateOf: (d: number) => string;
  helpEmployees: (d: number) => Employee[];
  planOf: (d: number) => Shift[];
  onSendHelp: (mailId: string, ids: string[]) => void;
  shifts: Shift[];
  onBorrow: (store: string, days: number[], shiftId: string, picks: BorrowPick[]) => void;
  guests: Employee[];
  onCancelGuest: (id: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  // Půjčování lidí k nám
  const [store, setStore] = useState(OTHER_STORES[0]);
  const [days, setDays] = useState<number[]>([day]);
  const [shiftId, setShiftId] = useState(shifts[0]?.id ?? "");
  const [position, setPosition] = useState<Position>("Krabicování / doplňování");
  const [pool, setPool] = useState<Candidate[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);

  const open = helpMails.filter((m) => m.help && !m.help.sent && m.status !== "Vyřešený");
  const done = helpMails.filter((m) => !open.includes(m));
  const nextDays = Array.from({ length: 8 }, (_, i) => day + i);
  const shift = shifts.find((s) => s.id === shiftId) ?? shifts[0];

  const loadPool = (s: string) => {
    setStore(s);
    setChosen([]);
    setPool(Array.from({ length: 6 }, () => makeCandidate(day)));
  };
  const hourly = (c: Candidate) => (c.contract === "HPP" ? Math.round(c.expected / HPP_MONTH_HOURS) : c.expected);
  const borrow = () => {
    const picks = pool.filter((c) => chosen.includes(c.id)).map((candidate) => ({ candidate, position }));
    if (!picks.length || !days.length || !shift) return;
    onBorrow(store, [...days].sort((a, b) => a - b), shift.id, picks);
    setPool((list) => list.filter((c) => !chosen.includes(c.id)));
    setChosen([]);
  };

  return (
    <div style={{ marginTop: 22 }}>
      <div className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Žádosti o výpomoc od jiných prodejen</h2>
            <p>Vyber, koho pošleš. Můžeš poslat i méně lidí, než chtějí. Kdo je ten den v plánu, z naší směny se odebere.</p>
          </div>
          <span className="task-count">{open.length}</span>
        </div>
        {open.length === 0 && <div className="empty-employees">Teď nikdo o výpomoc nežádá.</div>}
        {open.map((m) => {
          const h = m.help as HelpRequest;
          const isOpen = openId === m.id;
          return (
            <div className="crew-block" key={m.id}>
              <div className="add-row">
                <span style={{ flex: 1, minWidth: 220, fontSize: 13, color: "#344054" }}>
                  <strong>{h.store}</strong> chce <strong>{h.count} {h.count === 1 ? "člověka" : "lidi"}</strong> na {h.shift.toLowerCase()} směnu · {dateOf(h.day)} ({weekdayOf(h.day)})<br />
                  <small style={{ color: "#667085" }}>{m.body}</small>
                </span>
                {m.overdue ? <Chip label="Urgentní" text="Po termínu" /> : m.deadline ? <Chip label="Čeká na odpověď" text={`Termín: ${m.deadline}`} /> : null}
                <button className="start-button" onClick={() => setOpenId(isOpen ? null : m.id)}>{isOpen ? "Zavřít" : "Vybrat lidi"}</button>
              </div>
              {isOpen && <HelpPicker key={m.id} mail={m} employees={helpEmployees} planOf={planOf} onSend={onSendHelp} dateOf={dateOf} />}
            </div>
          );
        })}
        {done.length > 0 && (
          <>
            <button className="text-button" onClick={() => setShowDone(!showDone)}>{showDone ? "Skrýt vyřízené" : `Zobrazit vyřízené (${done.length})`}</button>
            {showDone && done.slice(0, 30).map((m) => (
              <div className="add-row" key={m.id}>
                <span style={{ flex: 1, fontSize: 13, color: "#475467" }}>
                  <strong>{m.help?.store}</strong> · {m.help ? `${dateOf(m.help.day)} ${m.help.shift.toLowerCase()}` : ""} · {m.note || "vyřízeno"}
                </span>
              </div>
            ))}
          </>
        )}
      </div>

      <div className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Půjčit si lidi k nám</h2>
            <p>Když nemáš koho dát na směnu, půjč si lidi z jiné prodejny. Propíšou se do plánu na vybrané dny. Platíš jim jen odpracované hodiny.</p>
          </div>
        </div>
        <div className="time-controls" style={{ marginBottom: 10, flexWrap: "wrap" }}>
          {OTHER_STORES.map((s) => (
            <button key={s} className={`speed-button ${store === s && pool.length ? "selected" : ""}`} onClick={() => loadPool(s)}>
              {s.replace("Prodejna ", "")} · {STORE_KM[s] ?? "?"} km
            </button>
          ))}
        </div>
        <div className="add-row" style={{ flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, color: "#344054", minWidth: 60 }}><strong>Dny:</strong></span>
          {nextDays.map((d) => (
            <button key={d} className={`speed-button ${days.includes(d) ? "selected" : ""}`}
              onClick={() => setDays((list) => (list.includes(d) ? list.filter((x) => x !== d) : [...list, d]))}>
              {DAY_SHORT[weekdayIndex(d)]} {dateOf(d)}
            </button>
          ))}
        </div>
        <div className="add-row">
          <select value={shift?.id ?? ""} onChange={(e) => setShiftId(e.target.value)}>
            {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} {s.start}–{s.end}</option>)}
          </select>
          <select value={position} onChange={(e) => setPosition(e.target.value as Position)}>
            {POSITIONS.filter((p) => p.name !== "Vedení směny" && p.name !== "Bez pozice" && !INV_POS.includes(p.name)).map((p) => <option key={p.name}>{p.name}</option>)}
          </select>
          <button className="skip-button" onClick={() => loadPool(store)}>Zobrazit volné lidi – {store}</button>
        </div>

        {pool.length > 0 && (
          <>
            <span style={{ color: "#667085", fontSize: 11, fontWeight: 700, display: "block", margin: "10px 0 4px" }}>VOLNÍ LIDÉ – {store.toUpperCase()}</span>
            {pool.map((c) => {
              const on = chosen.includes(c.id);
              return (
                <label key={c.id} className="add-row" style={{ cursor: "pointer" }}>
                  <input type="checkbox" checked={on} onChange={() => setChosen((list) => (on ? list.filter((x) => x !== c.id) : [...list, c.id]))} />
                  <span style={{ flex: 1, minWidth: 220, fontSize: 13, color: "#344054" }}>
                    <strong>{c.name}</strong> <Chip label={c.contract === "HPP" ? "V řešení" : "Čeká na odpověď"} text={c.contract} /> · {c.experience}<br />
                    <small style={{ color: "#667085" }}>
                      Umí: {(Object.keys(SKILL_LABELS) as (keyof Skills)[]).filter((k) => c.skills[k] >= 4).map((k) => SKILL_LABELS[k]).join(", ") || "základy"}
                      {" · "}cca {money(hourly(c))} / hod.
                    </small>
                  </span>
                </label>
              );
            })}
            <div className="add-row">
              <span style={{ flex: 1, fontSize: 13, color: "#344054" }}>
                Vybráno <strong>{chosen.length}</strong> · {days.length} {days.length === 1 ? "den" : "dny"} · {shift?.name} · {position}
              </span>
              <button className="start-button" disabled={!chosen.length || !days.length} onClick={borrow}>Půjčit a propsat do plánu</button>
            </div>
          </>
        )}

        <span style={{ color: "#667085", fontSize: 11, fontWeight: 700, display: "block", margin: "14px 0 4px" }}>PŮJČENÍ LIDÉ</span>
        {guests.length === 0 && <div className="empty-employees">Zatím nemáš nikoho půjčeného.</div>}
        {guests.map((g) => {
          const upcoming = (g.guestDays ?? []).filter((d) => d >= day);
          return (
            <div className="add-row" key={g.id}>
              <span style={{ flex: 1, minWidth: 220, fontSize: 13, color: "#344054" }}>
                <strong>{g.name}</strong> <Chip label={g.contract === "HPP" ? "V řešení" : "Čeká na odpověď"} text={g.contract} /> · {g.guestOf} · {g.position}<br />
                <small style={{ color: "#667085" }}>Dny: {(g.guestDays ?? []).map((d) => `${DAY_SHORT[weekdayIndex(d)]} ${dateOf(d)}`).join(", ")}</small>
              </span>
              {upcoming.some((d) => d > day) && <button className="dismiss-button" onClick={() => onCancelGuest(g.id)}>Zrušit další dny</button>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Training: zaučení nových HPP zaměstnanců a trenéři ---------- */

const ONBOARDING_DAYS = 7; // týden zaučení
const TRAINER_BONUS = 1500; // Kč za každého přiděleného nováčka
type TrainerApp = { id: string; employeeId: string; day: number; motivation: string; state: "Čeká" | "Schváleno" | "Zamítnuto" };
const isTrainerApps = (x: unknown) => Array.isArray(x) && x.every((a) => a && typeof a.employeeId === "string" && typeof a.state === "string");
const SKILL_KEYS = Object.keys(SKILL_LABELS) as (keyof Skills)[];
const focusSkill = (p?: Position): keyof Skills =>
  p === "Hlavní pokladní" ? "pokladna" : p === "Specialista čerstvosti" ? "cerstvost" : p === "Pekař" ? "pekarna"
    : p === "Skladník" || p === "Krabicování / doplňování" ? "sklad" : "spolehlivost";
// Trenér: celé vedení (manažer, zástupkyně, vedoucí, zástupci) + kmenoví, kterým jsi roli schválil(a).
const isTrainer = (e: Employee) => !e.guestOf && e.terminatedDay == null && e.contract === "HPP" && (isManagement(e.id) || !!e.role || !!e.trainer);
const inOnboarding = (e: Employee) => !!e.onboarding && e.onboarding.doneDay == null && e.terminatedDay == null;
const startOnboarding = (skills: Skills | undefined, day: number): Onboarding => ({
  startDay: day,
  daysWorked: 0,
  progress: Object.fromEntries(SKILL_KEYS.map((k) => [k, Math.max(0, ((skills?.[k] ?? 2) - 1) * 12)])) as Record<keyof Skills, number>,
});
// Lenčino hodnocení podle průměrného posunu.
const lenkaVerdict = (avg: number, withTrainer: boolean) =>
  !withTrainer ? "Nemá trenéra – učí se jen sám, jde to pomalu."
    : avg >= 80 ? "Jde mu/jí to skvěle, může brzy samostatně."
    : avg >= 55 ? "Zvládá to dobře, ještě trochu praxe."
    : avg >= 35 ? "Potřebuje víc času a vedení."
    : "Zatím se rozkoukává.";
// Lenčino doporučení k žádosti o roli trenéra.
const lenkaRecommends = (e: Employee, day: number) => {
  if (e.performance < 80) return { ok: false, text: `Nedoporučuje – výkon ${e.performance} % (chce aspoň 80 %).` };
  if (day - (e.hiredDay ?? 1) < 14) return { ok: false, text: "Nedoporučuje – je ve firmě méně než 2 týdny." };
  if (inOnboarding(e)) return { ok: false, text: "Nedoporučuje – sám/sama je ještě v zaučení." };
  return { ok: true, text: `Doporučuje – výkon ${e.performance} %, ve firmě ${day - (e.hiredDay ?? 1)} dní.` };
};

function SkillBars({ progress }: { progress: Record<keyof Skills, number> }) {
  return (
    <div className="coverage">
      {SKILL_KEYS.map((k) => (
        <div key={k} className={`coverage-item ${progress[k] < 35 ? "low" : ""}`}>
          <span>{SKILL_LABELS[k]}</span>
          <strong>{Math.round(progress[k])} %</strong>
          <span className="performance" style={{ display: "block" }}>
            <span className="performance-track" style={{ display: "block" }}><span style={{ width: `${Math.round(progress[k])}%` }} /></span>
          </span>
        </div>
      ))}
    </div>
  );
}

// Styly jen pro sekci Training (prefix trn-, nic jiného v aplikaci neovlivní).
const TRN_CSS = `
.trn { margin-top: 22px; display: grid; gap: 22px; }
.trn-hero { position: relative; overflow: hidden; border-radius: 20px; padding: 26px 30px; color: #fff;
  background: linear-gradient(135deg, #172554 0%, #1e40af 45%, #2563eb 100%); box-shadow: 0 14px 34px rgba(30,64,175,.28); }
.trn-hero::before, .trn-hero::after { content: ""; position: absolute; border-radius: 50%; background: rgba(255,255,255,.07); }
.trn-hero::before { width: 320px; height: 320px; right: -80px; top: -140px; }
.trn-hero::after { width: 180px; height: 180px; right: 180px; bottom: -110px; }
.trn-hero-top { position: relative; z-index: 1; display: flex; justify-content: space-between; gap: 20px; flex-wrap: wrap; align-items: flex-start; }
.trn-eyebrow { font-size: 11px; letter-spacing: .14em; font-weight: 700; opacity: .75; text-transform: uppercase; }
.trn-hero h2 { margin: 6px 0 6px; font-size: 26px; font-weight: 800; color: #fff; }
.trn-hero p { margin: 0; max-width: 560px; font-size: 14px; line-height: 1.5; color: rgba(255,255,255,.82); }
.trn-lead { display: flex; align-items: center; gap: 12px; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.18);
  border-radius: 14px; padding: 10px 14px; backdrop-filter: blur(6px); }
.trn-lead small { display: block; font-size: 11px; opacity: .75; }
.trn-lead strong { font-size: 14px; }
.trn-kpis { position: relative; z-index: 1; display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-top: 22px; }
.trn-kpi { background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.16); border-radius: 14px; padding: 14px 16px; }
.trn-kpi span { display: block; font-size: 12px; opacity: .8; }
.trn-kpi strong { display: block; font-size: 26px; font-weight: 800; margin-top: 4px; letter-spacing: -.01em; }
.trn-kpi small { font-size: 11px; opacity: .7; }
.trn-kpi.alert { background: rgba(251,191,36,.18); border-color: rgba(251,191,36,.45); }
.trn-section { background: #fff; border: 1px solid #e7ebf2; border-radius: 18px; padding: 22px 24px; box-shadow: 0 1px 2px rgba(16,24,40,.04); }
.trn-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; }
.trn-head h3 { margin: 0; font-size: 18px; font-weight: 800; color: #101828; }
.trn-head p { margin: 4px 0 0; font-size: 13px; color: #667085; }
.trn-switch { display: inline-flex; align-items: center; gap: 10px; font-size: 13px; color: #344054; font-weight: 600; cursor: pointer; user-select: none; }
.trn-switch i { width: 38px; height: 22px; border-radius: 22px; background: #d0d5dd; position: relative; transition: background .2s; }
.trn-switch i::after { content: ""; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: left .2s; box-shadow: 0 1px 2px rgba(0,0,0,.2); }
.trn-switch.on i { background: #2563eb; }
.trn-switch.on i::after { left: 19px; }
.trn-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 16px; }
.trn-card { min-width: 0; border: 1px solid #e7ebf2; border-radius: 16px; padding: 18px; background: linear-gradient(180deg, #ffffff 0%, #fbfcff 100%);
  transition: transform .15s, box-shadow .15s; }
.trn-card:hover { transform: translateY(-2px); box-shadow: 0 10px 24px rgba(16,24,40,.08); }
.trn-card-top { display: flex; align-items: center; gap: 14px; }
.trn-avatar { width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; color: #fff; font-weight: 800; font-size: 15px; flex-shrink: 0; }
.trn-name { flex: 1; min-width: 0; }
.trn-name strong { display: block; font-size: 15px; color: #101828; }
.trn-name span { font-size: 12px; color: #667085; }
.trn-pill { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #eef4ff; color: #1e40af; margin-left: 6px; }
.trn-pill.green { background: #e8f7ed; color: #16743a; }
.trn-pill.amber { background: #fff4e0; color: #9a5b00; }
.trn-pill.gray { background: #f2f4f7; color: #475467; }
.trn-days { display: flex; gap: 6px; margin: 16px 0 4px; }
.trn-day { flex: 1; text-align: center; font-size: 10px; color: #98a2b3; font-weight: 600; }
.trn-day b { display: block; height: 8px; border-radius: 8px; background: #eef1f6; margin-bottom: 5px; }
.trn-day.done b { background: #2563eb; }
.trn-day.solo b { background: repeating-linear-gradient(135deg, #93c5fd 0 4px, #dbeafe 4px 8px); }
.trn-day.today b { background: #fff; box-shadow: inset 0 0 0 2px #2563eb; }
.trn-day.today { color: #1e40af; }
.trn-body { display: grid; grid-template-columns: 170px 1fr; gap: 14px; align-items: center; margin-top: 10px; }
.trn-skill { display: grid; grid-template-columns: 1fr 40px; gap: 2px 8px; align-items: center; margin-bottom: 7px; font-size: 12px; color: #344054; }
.trn-skill em { font-style: normal; color: #2563eb; font-weight: 800; margin-left: 4px; font-size: 10px; }
.trn-skill strong { text-align: right; font-size: 12px; color: #101828; }
.trn-bar { grid-column: 1 / -1; height: 6px; border-radius: 6px; background: #eef1f6; overflow: hidden; }
.trn-bar span { display: block; height: 100%; border-radius: 6px; background: linear-gradient(90deg, #60a5fa, #2563eb); }
.trn-trainer { display: flex; align-items: center; gap: 10px; margin-top: 14px; padding: 10px 12px; border-radius: 12px; background: #f6f8fc; }
.trn-trainer label { font-size: 11px; font-weight: 700; color: #667085; letter-spacing: .06em; }
.trn-trainer select { flex: 1; min-width: 0; width: 100%; border: 1px solid #d5dce5; border-radius: 10px; padding: 8px 10px; font-size: 13px; background: #fff; color: #101828; }
.trn-bubble { display: flex; gap: 10px; align-items: flex-start; margin-top: 12px; }
.trn-bubble .trn-text { flex: 1; font-size: 13px; line-height: 1.45; color: #344054; background: #fff; border: 1px solid #e7ebf2;
  border-left: 4px solid var(--trn-tone, #2563eb); border-radius: 4px 12px 12px 12px; padding: 9px 12px; }
.trn-mini { width: 30px; height: 30px; border-radius: 10px; font-size: 11px; }
.trn-board { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 12px; }
.trn-tcard { position: relative; border: 1px solid #e7ebf2; border-radius: 14px; padding: 14px; display: grid; gap: 10px; }
.trn-rank { position: absolute; top: 12px; right: 12px; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 800; color: #fff; }
.trn-load { display: flex; gap: 4px; }
.trn-load i { width: 18px; height: 6px; border-radius: 6px; background: #eef1f6; }
.trn-load i.on { background: #2563eb; }
.trn-tstats { display: flex; justify-content: space-between; font-size: 12px; color: #667085; }
.trn-tstats strong { display: block; font-size: 15px; color: #101828; }
.trn-tstats .money { color: #16743a; }
.trn-btn { border: 0; border-radius: 10px; padding: 8px 14px; font-weight: 700; font-size: 13px; cursor: pointer; }
.trn-btn.primary { background: #2563eb; color: #fff; }
.trn-btn.primary:disabled { background: #a4bcf5; cursor: default; }
.trn-btn.ghost { background: #f2f4f7; color: #344054; }
.trn-btn.danger { background: #fef3f2; color: #b42318; }
.trn-nominate { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 14px; padding: 12px 14px; border: 1px dashed #c7d2fe; border-radius: 14px; background: #f8faff; }
.trn-nominate select { border: 1px solid #d5dce5; border-radius: 10px; padding: 8px 10px; font-size: 13px; min-width: 240px; }
.trn-app { display: grid; grid-template-columns: auto 1fr auto; gap: 14px; align-items: center; padding: 14px; border: 1px solid #e7ebf2; border-radius: 14px; margin-bottom: 10px; }
.trn-quote { font-size: 13px; color: #475467; font-style: italic; margin: 4px 0 6px; }
.trn-grads { display: flex; flex-wrap: wrap; gap: 10px; }
.trn-grad { display: flex; align-items: center; gap: 10px; padding: 8px 12px 8px 8px; border: 1px solid #e7ebf2; border-radius: 999px; background: #fff; font-size: 13px; }
.trn-score { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; font-size: 11px; font-weight: 800; color: #fff; }
.trn-empty { text-align: center; padding: 28px 16px; color: #667085; font-size: 14px; border: 1px dashed #d5dce5; border-radius: 14px; background: #fafbfd; }
.trn-empty strong { display: block; color: #101828; font-size: 15px; margin-bottom: 4px; }
@media (max-width: 520px) { .trn-body { grid-template-columns: 1fr; } .trn-grid { grid-template-columns: 1fr; } }
`;

const TRN_GRADIENTS = [
  ["#2563eb", "#60a5fa"], ["#7c3aed", "#a78bfa"], ["#0f766e", "#2dd4bf"], ["#c2410c", "#fb923c"], ["#be185d", "#f472b6"],
];
const trnGradient = (id: string) => {
  let x = 0;
  for (const ch of id) x = (x * 31 + ch.charCodeAt(0)) % 997;
  const [a, b] = TRN_GRADIENTS[x % TRN_GRADIENTS.length];
  return `linear-gradient(135deg, ${a}, ${b})`;
};
const scoreColor = (n: number) => (n >= 75 ? "#16a34a" : n >= 50 ? "#2563eb" : n >= 35 ? "#d97706" : "#dc2626");

function Avatar({ e, size = "" }: { e: { id: string; name: string }; size?: string }) {
  return <div className={`trn-avatar ${size}`} style={{ background: trnGradient(e.id) }}>{initials(e.name)}</div>;
}

// Kruh postupu zaučení (den X z 7).
function ProgressRing({ value, max, label }: { value: number; max: number; label: string }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, value / max));
  return (
    <svg width="58" height="58" viewBox="0 0 58 58" role="img" aria-label={label}>
      <title>{label}</title>
      <circle cx="29" cy="29" r={r} fill="none" stroke="#eef1f6" strokeWidth="6" />
      <circle cx="29" cy="29" r={r} fill="none" stroke="#2563eb" strokeWidth="6" strokeLinecap="round"
        strokeDasharray={`${c * pct} ${c}`} transform="rotate(-90 29 29)" />
      <text x="29" y="27" textAnchor="middle" fontSize="13" fontWeight="800" fill="#101828">{value}/{max}</text>
      <text x="29" y="39" textAnchor="middle" fontSize="8" fill="#667085">DEN</text>
    </svg>
  );
}

// Pavoukový graf dovedností (jedna řada = bez legendy; hodnoty jsou i v seznamu vedle).
function SkillRadar({ progress, focus }: { progress: Record<keyof Skills, number>; focus: keyof Skills }) {
  const size = 170, cx = 85, cy = 88, R = 58;
  const keys = SKILL_KEYS;
  const pt = (i: number, v: number) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / keys.length;
    return [cx + Math.cos(a) * R * (v / 100), cy + Math.sin(a) * R * (v / 100)] as const;
  };
  const short: Record<keyof Skills, string> = { pokladna: "Pokladna", cerstvost: "Čerstvé", sklad: "Sklad", pekarna: "Pekárna", spolehlivost: "Spolehl." };
  const poly = keys.map((k, i) => pt(i, progress[k]).join(",")).join(" ");
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Posun v dovednostech">
      {[25, 50, 75, 100].map((ring) => (
        <polygon key={ring} points={keys.map((_, i) => pt(i, ring).join(",")).join(" ")} fill="none" stroke="#e7ebf2" strokeWidth="1" />
      ))}
      {keys.map((_, i) => {
        const [x, y] = pt(i, 100);
        return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke="#eef1f6" strokeWidth="1" />;
      })}
      <polygon points={poly} fill="rgba(37,99,235,.16)" stroke="#2563eb" strokeWidth="2" strokeLinejoin="round" />
      {keys.map((k, i) => {
        const [x, y] = pt(i, progress[k]);
        const [lx, ly] = pt(i, 128);
        return (
          <g key={k}>
            <circle cx={x} cy={y} r={k === focus ? 5 : 4} fill="#2563eb" stroke="#fff" strokeWidth="2">
              <title>{`${SKILL_LABELS[k]}: ${Math.round(progress[k])} %`}</title>
            </circle>
            <text x={lx} y={ly + 3} textAnchor="middle" fontSize="9.5" fontWeight={k === focus ? 800 : 500} fill={k === focus ? "#1e40af" : "#667085"}>{short[k]}</text>
          </g>
        );
      })}
    </svg>
  );
}

function TrainingPage({ staff, day, dateOf, apps, lenkaAssigns, setLenkaAssigns, onAssign, onDecide, onNominate, onRemoveTrainer, att, onFocus }: {
  onFocus: (employeeId: string, f: Focus, on: boolean) => void;
  staff: Employee[];
  day: number;
  dateOf: (d: number) => string;
  apps: TrainerApp[];
  lenkaAssigns: boolean;
  setLenkaAssigns: (v: boolean) => void;
  onAssign: (traineeId: string, trainerId: string) => void;
  onDecide: (appId: string, approve: boolean) => void;
  onNominate: (employeeId: string) => void;
  onRemoveTrainer: (employeeId: string) => void;
  att: AttMap;
}) {
  const [nominee, setNominee] = useState("");
  const active = staff.filter((e) => e.terminatedDay == null && !e.guestOf);
  const trainees = active.filter(inOnboarding);
  const finished = staff.filter((e) => e.onboarding?.doneDay != null).sort((a, b) => (b.onboarding?.doneDay ?? 0) - (a.onboarding?.doneDay ?? 0));
  const trainers = active.filter(isTrainer);
  const load = (id: string) => trainees.filter((t) => t.onboarding?.trainerId === id).length;
  const trainedTotal = (id: string) => staff.filter((t) => t.onboarding?.trainerId === id && t.onboarding?.doneDay != null).length;
  const monthStart = firstDayOf(monthOf(day));
  const bonusMonth = (e: Employee) => (e.bonuses ?? []).filter((b) => b.day >= monthStart && b.day <= day).reduce((n, b) => n + b.amount, 0);
  const pending = apps.filter((a) => a.state === "Čeká" && active.some((e) => e.id === a.employeeId));
  const nameOf = (id?: string) => staff.find((e) => e.id === id)?.name ?? "—";
  const nominable = active.filter((e) => e.contract === "HPP" && !isTrainer(e) && !inOnboarding(e));
  const withoutTrainer = trainees.filter((t) => !t.onboarding?.trainerId).length;
  const ranked = [...trainers].sort((a, b) => trainedTotal(b.id) + load(b.id) - (trainedTotal(a.id) + load(a.id)) || bonusMonth(b) - bonusMonth(a));
  const lenka = staff.find((e) => e.id === LENKA_ID);
  const medal = ["#d4a017", "#9aa3ad", "#b8733a"];

  return (
    <div className="trn">
      <style>{TRN_CSS}</style>

      <section className="trn-hero">
        <div className="trn-hero-top">
          <div>
            <div className="trn-eyebrow">Training · Akademie prodejny</div>
            <h2>Zaučení nových kolegů</h2>
            <p>Každý nový kmenový zaměstnanec projde {ONBOARDING_DAYS}denním zaučením s trenérem. Trenér dostane za každého nováčka {money(TRAINER_BONUS)} do výplaty.</p>
          </div>
          {lenka && (
            <div className="trn-lead">
              <Avatar e={lenka} />
              <div><small>Zaučení vede</small><strong>{lenka.name}</strong><small>zástupkyně manažera</small></div>
            </div>
          )}
        </div>
        <div className="trn-kpis">
          <div className="trn-kpi"><span>V zaučení</span><strong>{trainees.length}</strong><small>nováčků tento týden</small></div>
          <div className={`trn-kpi ${withoutTrainer ? "alert" : ""}`}><span>Bez trenéra</span><strong>{withoutTrainer}</strong><small>{lenkaAssigns ? "Lenka je přidělí sama" : "čekají na tebe"}</small></div>
          <div className="trn-kpi"><span>Trenéři</span><strong>{trainers.length}</strong><small>vedení + schválení</small></div>
          <div className="trn-kpi"><span>Bonusy tento měsíc</span><strong>{money(trainers.reduce((n, e) => n + bonusMonth(e), 0))}</strong><small>{finished.length} absolventů celkem</small></div>
        </div>
      </section>

      {/* Zaměření: kdo smí na pekárnu a kdo dělá specialistu čerstvosti. */}
      <section className="trn-section">
        <div className="trn-head">
          <div>
            <h3>Zaměření</h3>
            <p>Na pekárnu a jako specialista čerstvosti smí jen lidé s tímto zaměřením. Ostatní práci (pokladna, krabicování, attendant…) můžou dělat také.</p>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14 }}>
          {FOCUSES.map((f) => {
            const people = active.filter((e) => hasFocus(e, f.key));
            const addable = active.filter((e) => !hasFocus(e, f.key)).sort((a, b) => a.name.localeCompare(b.name, "cs"));
            const tone = f.key === "Pekárna" ? { bg: "#fff7ed", bd: "#fed7aa", fg: "#c2410c" } : { bg: "#ecfdf3", bd: "#abefc6", fg: "#067647" };
            return (
              <div key={f.key} style={{ border: `1px solid ${tone.bd}`, background: tone.bg, borderRadius: 16, padding: 14 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                  <span style={{ width: 34, height: 34, borderRadius: 10, background: "#fff", color: tone.fg, display: "grid", placeItems: "center", fontWeight: 800, fontSize: 16, border: `1px solid ${tone.bd}` }}>{f.icon}</span>
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ display: "block", color: "#101828", fontSize: 15 }}>{f.key}</strong>
                    <small style={{ color: "#667085" }}>{f.text}</small>
                  </div>
                  <span style={{ marginLeft: "auto", fontWeight: 800, color: tone.fg, background: "#fff", borderRadius: 20, padding: "2px 10px", fontSize: 12, border: `1px solid ${tone.bd}` }}>{people.length}</span>
                </div>
                {people.length === 0 && <div style={{ fontSize: 13, color: "#b42318", fontWeight: 700, margin: "4px 0 8px" }}>Nikdo nemá tohle zaměření – {f.key === "Pekárna" ? "nikdo nemůže péct ani být na pekárně." : "na směnách nebude specialista čerstvosti."}</div>}
                <div style={{ display: "grid", gap: 6 }}>
                  {people.map((e) => (
                    <div key={e.id} style={{ display: "flex", alignItems: "center", gap: 10, background: "#fff", border: "1px solid #eaecf0", borderRadius: 12, padding: "7px 10px" }}>
                      <Avatar e={e} />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <strong style={{ display: "block", fontSize: 13, color: "#101828" }}>{e.name}</strong>
                        <small style={{ color: "#667085" }}>{e.role ?? e.contract}{e.position ? ` · ${e.position}` : ""}</small>
                      </div>
                      <button className="skip-button" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => onFocus(e.id, f.key, false)}>Odebrat</button>
                    </div>
                  ))}
                </div>
                <select value="" onChange={(ev) => ev.target.value && onFocus(ev.target.value, f.key, true)}
                  style={{ marginTop: 10, width: "100%", border: `1.5px dashed ${tone.bd}`, borderRadius: 12, padding: "8px 10px", background: "#fff", font: "inherit", fontSize: 13, color: "#475467" }}>
                  <option value="">+ Přidat člověka se zaměřením {f.key.toLowerCase()}…</option>
                  {addable.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.role ?? e.contract}{e.position ? ` · ${e.position}` : ""}</option>)}
                </select>
              </div>
            );
          })}
        </div>
      </section>

      <section className="trn-section">
        <div className="trn-head">
          <div>
            <h3>Nováčci v zaučení</h3>
            <p>Učí se ve dnech, kdy jsou v práci – s trenérem na směně zhruba 2–3× rychleji. Hlavní zaměření je podle pozice (★).</p>
          </div>
          <span className={`trn-switch ${lenkaAssigns ? "on" : ""}`} onClick={() => setLenkaAssigns(!lenkaAssigns)} role="switch" aria-checked={lenkaAssigns}>
            <i /> Lenka přiděluje trenéry sama
          </span>
        </div>
        {trainees.length === 0 ? (
          <div className="trn-empty"><strong>Teď nikdo v zaučení není</strong>Zaučení začne samo, jakmile přijmeš nového člověka na HPP.</div>
        ) : (
          <div className="trn-grid">
            {trainees.map((t) => {
              const ob = t.onboarding as Onboarding;
              const dayN = Math.min(ONBOARDING_DAYS, day - ob.startDay + 1);
              const avg = SKILL_KEYS.reduce((n, k) => n + ob.progress[k], 0) / SKILL_KEYS.length;
              const focus = focusSkill(t.position);
              const tone = !ob.trainerId ? "#dc2626" : avg >= 55 ? "#16a34a" : avg >= 35 ? "#2563eb" : "#d97706";
              const trainer = staff.find((e) => e.id === ob.trainerId);
              return (
                <article className="trn-card" key={t.id}>
                  <div className="trn-card-top">
                    <Avatar e={t} />
                    <div className="trn-name">
                      <strong>{t.name}</strong>
                      <span>{t.position} · nástup {dateOf(ob.startDay)}</span>
                      <span className="trn-pill">{t.contract}</span>
                    </div>
                    <ProgressRing value={dayN} max={ONBOARDING_DAYS} label={`Den ${dayN} z ${ONBOARDING_DAYS}`} />
                  </div>

                  <div className="trn-days" aria-label="Dny zaučení">
                    {Array.from({ length: ONBOARDING_DAYS }, (_, i) => {
                      const d = ob.startDay + i;
                      const worked = (att[d]?.[t.id]?.h ?? 0) > 0;
                      const withTrainer = worked && !!ob.trainerId && (att[d]?.[ob.trainerId]?.h ?? 0) > 0;
                      const cls = d === day ? "today" : d < day && withTrainer ? "done" : d < day && worked ? "solo" : "";
                      return (
                        <div key={d} className={`trn-day ${cls}`} title={`${dateOf(d)}: ${d > day ? "teprve bude" : withTrainer ? "s trenérem" : worked ? "bez trenéra" : d === day ? "dnes" : "nebyl(a) v práci"}`}>
                          <b />{DAY_SHORT[weekdayIndex(d)]}
                        </div>
                      );
                    })}
                  </div>

                  <div className="trn-body">
                    <SkillRadar progress={ob.progress} focus={focus} />
                    <div>
                      {SKILL_KEYS.map((k) => (
                        <div className="trn-skill" key={k}>
                          <span>{SKILL_LABELS[k]}{k === focus && <em>★</em>}</span>
                          <strong>{Math.round(ob.progress[k])} %</strong>
                          <div className="trn-bar"><span style={{ width: `${Math.round(ob.progress[k])}%` }} /></div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="trn-trainer">
                    {trainer ? <Avatar e={trainer} size="trn-mini" /> : <div className="trn-avatar trn-mini" style={{ background: "#d0d5dd" }}>?</div>}
                    <label>TRENÉR</label>
                    <select value={ob.trainerId ?? ""} onChange={(e) => e.target.value && onAssign(t.id, e.target.value)}>
                      <option value="">– vyber trenéra –</option>
                      {trainers.filter((tr) => tr.id !== t.id).map((tr) => (
                        <option key={tr.id} value={tr.id}>{tr.name} · {tr.role ?? "Trenér"} · {load(tr.id)} nováčků</option>
                      ))}
                    </select>
                  </div>

                  <div className="trn-bubble" style={{ ["--trn-tone" as string]: tone } as React.CSSProperties}>
                    {lenka && <Avatar e={lenka} size="trn-mini" />}
                    <div className="trn-text"><strong>Lenka:</strong> {lenkaVerdict(avg, !!ob.trainerId)} {trainer ? `Zaučuje ${trainer.name}.` : ""}</div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="trn-section">
        <div className="trn-head">
          <div><h3>Žebříček trenérů</h3><p>Za každého přiděleného nováčka {money(TRAINER_BONUS)} do výplaty. Pořadí podle počtu zaučených.</p></div>
        </div>
        <div className="trn-board">
          {ranked.map((tr, i) => (
            <div className="trn-tcard" key={tr.id}>
              {i < 3 && trainedTotal(tr.id) + load(tr.id) > 0 && <div className="trn-rank" style={{ background: medal[i] }}>{i + 1}</div>}
              <div className="trn-card-top">
                <Avatar e={tr} />
                <div className="trn-name">
                  <strong>{tr.name}</strong>
                  <span className={`trn-pill ${tr.role ? "" : "green"}`} style={{ marginLeft: 0 }}>{tr.role ?? "Schválený trenér"}</span>
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: "#667085", fontWeight: 700, marginBottom: 4 }}>TEĎ ZAUČUJE</div>
                <div className="trn-load">{[0, 1, 2].map((n) => <i key={n} className={n < load(tr.id) ? "on" : ""} />)}<span style={{ fontSize: 12, color: "#344054", marginLeft: 6 }}>{load(tr.id)}</span></div>
              </div>
              <div className="trn-tstats">
                <div>Zaučil(a)<strong>{trainedTotal(tr.id)}</strong></div>
                <div style={{ textAlign: "right" }}>Bonus tento měsíc<strong className="money">{money(bonusMonth(tr))}</strong></div>
              </div>
              {tr.trainer && !tr.role && !isManagement(tr.id) && (
                <button className="trn-btn danger" onClick={() => onRemoveTrainer(tr.id)}>Odebrat roli trenéra</button>
              )}
            </div>
          ))}
        </div>
        <div className="trn-nominate">
          <strong style={{ fontSize: 13, color: "#1e40af" }}>＋ Jmenovat trenérem</strong>
          <select value={nominee} onChange={(e) => setNominee(e.target.value)}>
            <option value="">– vyber kmenového zaměstnance (HPP) –</option>
            {nominable.map((e) => <option key={e.id} value={e.id}>{e.name} · výkon {e.performance} %</option>)}
          </select>
          <button className="trn-btn primary" disabled={!nominee} onClick={() => { onNominate(nominee); setNominee(""); }}>Jmenovat</button>
        </div>
      </section>

      <section className="trn-section">
        <div className="trn-head">
          <div><h3>Žádosti o roli trenéra</h3><p>Kmenoví zaměstnanci si o bonusovou roli žádají sami. Lenka ke každé žádosti přidá doporučení.</p></div>
          {pending.length > 0 && <span className="trn-pill amber" style={{ fontSize: 12 }}>{pending.length} čeká</span>}
        </div>
        {pending.length === 0 ? (
          <div className="trn-empty"><strong>Žádné nové žádosti</strong>Až si někdo o roli trenéra zažádá, objeví se tady.</div>
        ) : pending.map((a) => {
          const e = active.find((x) => x.id === a.employeeId);
          if (!e) return null;
          const rec = lenkaRecommends(e, day);
          return (
            <div className="trn-app" key={a.id}>
              <Avatar e={e} />
              <div>
                <strong style={{ fontSize: 14, color: "#101828" }}>{e.name}</strong>
                <span style={{ fontSize: 12, color: "#667085" }}> · {e.position} · výkon {e.performance} % · {dateOf(a.day)}</span>
                <div className="trn-quote">„{a.motivation}“</div>
                <span className={`trn-pill ${rec.ok ? "green" : "amber"}`} style={{ marginLeft: 0 }}>Lenka: {rec.text}</span>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="trn-btn primary" onClick={() => onDecide(a.id, true)}>Schválit</button>
                <button className="trn-btn ghost" onClick={() => onDecide(a.id, false)}>Zamítnout</button>
              </div>
            </div>
          );
        })}
      </section>

      {finished.length > 0 && (
        <section className="trn-section">
          <div className="trn-head"><div><h3>Absolventi zaučení</h3><p>Průměrný výsledek po týdnu (najetím myší detail).</p></div></div>
          <div className="trn-grads">
            {finished.slice(0, 30).map((t) => {
              const ob = t.onboarding as Onboarding;
              const avg = Math.round(SKILL_KEYS.reduce((n, k) => n + ob.progress[k], 0) / SKILL_KEYS.length);
              return (
                <div className="trn-grad" key={t.id} title={SKILL_KEYS.map((k) => `${SKILL_LABELS[k]} ${Math.round(ob.progress[k])} %`).join(" · ")}>
                  <div className="trn-score" style={{ background: scoreColor(avg) }}>{avg}</div>
                  <div><strong>{t.name}</strong><div style={{ fontSize: 11, color: "#667085" }}>{dateOf(ob.doneDay as number)} · trenér {nameOf(ob.trainerId)}</div></div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

/* ---------- Nadřízený: regionální manažer Tomáš Buřič (chat) ---------- */
const BOSS_NAME = "Tomáš Buřič";
const EXT_TOMAS_ID = "ext-tomas-buric";
const BOSS_ROLE = "Regionální manažer · region Jih";
const BOSS_PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBAUEBAYFBQUGBgYHCQ4JCQgICRINDQoOFRIWFhUSFBQXGiEcFxgfGRQUHScdHyIjJSUlFhwpLCgkKyEkJST/2wBDAQYGBgkICREJCREkGBQYJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCT/wAARCADcANwDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDhI5rye/LyszMerHtV2/1W5uYI7WZi6x/dOeay31O4tLoxnG1upr1r4ZeF7eG1l8Q61bKOQtssw592CmvmcyxsMHQdaav2S3ZjGPM7Gt4MstQ8S+FtKgvkjs47N/MTBw8yjoCOw9fWtnRzZ6bqd5HLcwR38mdlukgVY0z1Na2s6rpmlWsjz3MUbtESj7gpI9BXk2nXumw65Ff3m+WNWyWcbgST1r86w3tsZKpV+GO6Xnvp3OitU9k4q56F4i8SQW9ldwaxeQ3lpIoQwQygOxPTGO1cNba1Z6lJF/ZsBiulIRYVUBB2H196xPG3iK01jxFd3tsu22RFjTcNpbAxmuo8DRaFoWiJrevStbzysTEssZAwOmK9apTdOgqtS7l07t9rHI6jq1LdEc/4h8LeIbi5SfWZoRcXEgjggWQZb6emK597h9PVpJJXAXKEbsk9sV6LrGsWmsznV440VNgSN85OPUehNcvevZW8UPm20QSEMzcZZ2PQmuzCVZtWr7rf17GU6STvFmPfz3Etp+/kQIir8znGB6VhvDb3wW682G4Dn7mfukfzrYF1DqK3SuqSRBCXQjkVhNHG1oksR2KzY4/hAr1MO24WkrE2uzO1Kdmn8lJEUsf3mOmK7L4aGWPXri1iG7zLNjkDocjFTeG/hrb66f7U1WeUQEfu4IuJH+pxwK9Jt7Ox0C0SC1sBBHGvyj+Jm9eMk/U19BDLXXhaekTaFOTdzGk8GW9/OZ7u8kjZE2uYx8uM5xn61RvrO+fzLaw1KG8EYwisSsh9iMYP1qTUtQmmuWcSXEY5AQEIADWHqF9IpTZM67fRySPxq/7Jw0aappaLzOpYVPVmVNqHiDT9Du7DVle1tvP84PjLE4xg47VzGr+Lbi+8MTaYokkcy70lY4YqDyD6jNeh2+ryajA9tqEnmKw4kcDJ9iB/OuN8TaJBb3CT2zxqhGARwDjt7U6uGSScdVHoY1MM46o5XTYJRZP5jGOeQgEgfdHoKdp9m8V2DEWBiORKwzk1chQyT+W+5QBuJA61MGLM6AnbnC4rzKtaTb8zmckhbzVPtOjw6NHHxFM05lzn5cdPzrn57+40s4tmKNMjRvxncrDBFXtVvhp8pihUGSWMI3qB7VkbDfTrMS64fAU+1b0KSgrvYtO9pMbaoI3iby9mRkgmqGrRIt2pQ8so3emau6uZobtsHaXUY/DiqTx71diwckgDmu2nde8zaKvqdFYRT6jaLBYx+ax+Ut0UH61etfB99LPLcahcwJJGmbbYcqT3DfhWP4Y8N3WtLMI7lreFeNwzy3pir2tQ2WhvDZSXhvNgAMaZGG77jXFKVqjp0pa+hELXaRpNd3cF3Y2QikXTrNgfM4Imb8OAAT0rY8TWa6hHYxTsZYhukWNeCrEDPPXBx0rO8IaFHrEt1dT3P7iBQSF4Cgn7oHY1qzyW93M9uboRtDEzRxfxvt5rhnH96ow3RMk1K/Q5kXkckwgiVcRgKo/uj1HrTbrSbm5mMi3EqjphWwKxtWsrrSdU+2RTs8cjcuw7+h9q6CHxFZLCnmrIXIydgyK7vZuFuTVEyg73gdL4Zsm1jVoH2jMJ8xgwyOOnFezWkDS3Ftfa9dIlmrFdk77cYHXHYVyXwh8Iaxpmo2Wv3ccAs7pWjVHPzMpH38dsYpvxQePXdf8AsllPtswAks7EkZzzj2AxXyuPnSx+PdDm91R3XR/5nTyKC55v5FzWofD/AIk1nUdRjeOTTrECFNrHa7gc49R9K5LV7yPaEsEkRBxvPP5VtDwmY9JaTSpoJLSAqohL7WlY98d65W/uriC6NrcJ5bxnIXtmtMLS9pUVKErqGmvl1ZzVOac7tWRv6kkNroEbWsFrLcMVka4l/wBYmPQGrOp2Wu+J4rLU5beUaTtVY3fgEdyAKl8KfD/VdevEn8QwSwaWUL4zteU9hjqBW34t8c22j3EWiW8bLa2UiKtsqjaqjBIrGtWhKsoUbSmvuV9DWVNRjzTdjCvdIn0O2jt2/ciMh44zycNyM1kaxZtLYLcT3Iijk5JI5PPatvV/FNrrF7NcygpuG5UcgFlA7CvMtW1hxcH55fs4OURmyFFduCwNV1LSe277+hmlf0Owe+0BdBgt9L06SG9Ubbm6kblz7e1dj4J8FaNdaFHqGrRySkuWRT8qsB/Mcda8y8HqPEF42nxnMszKYVIzk55r3m7tRK0Wnof3EKqjAcDC/Svcy/L4c8nK/uvTzubUoOU9diV9jxKLSCOCEDChFxx9axNXttRkU+VuAHTb1rqZVWGJQBgY4+lUJJST1wK9vEOSWjPZw9GL6HnFxo9+5YzRl+c52lW/Os6bSroylltSSOh65r1lG3cYB+opGhQ9Yk6egrhjUqLS52PDwPKrPRLm6+aeLABwFJwcVf1XwE91ZSFWId1zjsR7134tod/MSj8KsysiQH5RjGK6qScldnPUpqOi2PnzT9I+z6rFa6gj/IxKp0Enopqn4s1CLT1M3lKDu2qq8bj/AIV654r0CC/iF1GNkinO4Dv2NeJfE22nj1S3yv7loyVUZ4bvmuTEYGMqirLbqeJiaNp7aGCjtqLC4aQGaTOAB93HaryRmS2EkiGNlIHHc+tTafpsjW9u8K7UTBJ7k+lWbcY86JxhucA/SuV1FOdl0OWTtoctqO64u3VmLbQNv0qnFG7EQqjeaxwAOatvCEnKkEODg5PWuz8Bafa26XWoTorXBdYogexPpXRiMQqFNytc3T00NHQBB4b0ONr8rG6LkqPvMTz0rnYNKtNZ1+FFZnmuZDKwzwqe/wCFbnxDs0022gv4kJctslY88nofwqzovh2z8MQprV7fNcXV1DtRVUYywz8v4V5NKtFUXWi/ene3r/wDJQcX6mw9tDptmbfT4448HPkqfv8Auxry++utS0jxImo3ikTI+Sg+6UPBx6jBrrvD+vS6vr8xZPIEaH917dKi8e6X9ultxGyK21sn0HpW2CSozcJ6t7sI1GpOMjJ8S6haX2nJbWsySTblYheePr61QtfD5ECebOUYjO1QOKfp+izohEKo069T2psVlLIGNzNL5mSDsPAr0IyjBcqZcU0rRdj6M0zXptZ8O2cVvbyyfuBbxrEpOwjg4Pqa4PxdqU1i8doIxDJu+4xy2R/e9K6/UfiDp/hjwbpUENq1vd20KqYtu0s/4e/JrxLU9XluJ5b68m8yady7HOeTXzeV5bTlVlVUbRvs+/8AkVJczvJ3Ou03xrdaUG+1t5p8xHUIOAAeR+VTa/4otLzxVb6lYrFMlqFkww+V264NcIl4JVyOSfWq92xgj3+bh3/hFe0suoqfOlZ6r7wPpH4geNoB8KhdTSRWN5qSr9mggky4BPqOegOa4fS9BtINItL7U7l18xRJK7Hk59z3rzXQNJk1LUITeu7xRjIBOQB6e1eheP7HUbbwtayvC5trh12y7vlUAcAD3rxaeDhgakMNGWspXv5dkXWqOtJXWxwuu3e/W7iW0uHeFHKxkn+Go5wskEc0rB/UVTlQJApjUknqBVfZI7JANwL9BX01krMix6h8FLKK48S3d7EDtsrYsq4BG5jt7+2a9m0sKzu2c5+Xn+dee/BqODTtPvbVYAsvlIZJD1kYn+ldzp2+CVySSuTjNdOHxEZU1Jd2dWFXMm0adyxYBOu0YqqsasecCpmJYdcUwRMfunNY4itzPQ9vDwSQ9IFB4oMYxTVMqnBHFBct/DXJ7251DZIl6g81DMR5bDPGKkaJ2OSwAqGaMqNucg11UZtGVWCauULgK9r5Rzlh0rx74jWxktJ3wN9uVKv3GTj+Rr1fUbkwPsUDcVzmvOfEESz3NwJPmhlU7h+FdkZc0WkePi4XRyQR44IU5EY+VW9fU1j6jZTRO00Em9UOSM81sf2yiaTp/nRBwXJzjsTxWFrOt2iX91HacKxCgDscc187h4VOZ2R4vK3Kxj3EZNwzpkuTuxRealcQeUltM8e0iTap/iHen26NC5nk3HjAUdak+xrqE5WKSGJgMgyNtz+deldX97U6k1Y7G21SLxLo2k2d6+95Jla5Poitzn61pfFOaGLxFp2g2eEIgEmOwBPAH4CuT07SQmnyRi68tpiSzRMCQPSp725urjWV1GQpcXEECQLKw/hQYBx6156wsIT509Fey82ZxmloRadb6hpV+0ymOIuMMTgtjPTnpV/ULuSxRJb22nBmUOm4cuD0NbF5Bca9or3EvkR4XzkmRcEDH3ffvXNW9nKbmV57m4uI2YMhmHJA6f8A6q1jU6u1/wAzOpGKd2zW0wWlqJbrVpYbFJQNsTSgO3ufQe1MfxD4bgbbFbo6HkMsJIP41neHfCsOv+N0s9QUSwpGZ5Nz4BUdiR0PtXU+ILOy0i8S103TLWa2WJSrZJHOenNZVqKveTbv20RpZLc1PiD4RutTtl1aGZWhgjJaMfXkivLL1GmKRIpb3FegaV4/iTw7rdjeMVLsWtUHPDdR9K5GeQWtmJkVTnB962y1V6alTrdHo/IdrLQoWo8kMshAK+tQXKmeUSBgQvNRxsbmdmcnaTmnkCFjtyVNejazGbHh3VMa1p7sUEKzx+YHOFK7hkN7V7B+0Vq95HoWj2drJbNZSy79sYyxYDgLjjbzXBfD74ZP4ytZb1ryOxtyxUGRCd5xzjtivU7TwNpPh2z0u+8W+JReXFqPKsBKR5EPPGB37cmvlcyxuFjjYVL80oXXLZt3e1jamm4tLqcJ8HPA9n4kluL3WmnJtyPKsUjO6U9cnj7vbFeg+LdWfWtJns7zwra6PjAt5ZYgDhTyygcg1Vb4s6fZav8AYTcJcGAFVa1QhC/Zc9/rWF4t8W32oWEN5dX9vNksRbp96NR/e9MmuWs8VWxjjUTUXa2uz+QpOKhyR3F8EvPaajcgAsphzuAwAARXploDMgKDPIArhPhzYXr6c19q9xGkE+5ooUXLqCCAT6LXomm2ht9K8wnJJJB9u1fU4Gm1T5JbI6MJCVOOq32K19qNtYyCNpVZ+hGeBVM+I7JDiSZYx6k8VgeJYbueXybdZCp5YxDnPuT0FcDcaHqlzqZtJkMcaykNJ85Qp/e3ZrOVT2rbSske9GPs0lu2e12+qwXCAxSpIp7g1JJdLCuTgD1NeY+EtNbT7+Mu0pjyAeTx9fUV3PidhHpUrKxJCkDFcsZTlflOuSS0YXXirSbb5ZbyFW/u7uarReLdOnOFkjKZ65ry2bws955zDLXCqWAkDYJ/u1Ppnh29ieVmsfLSPbsZRskPqcjgge9ddKTSujnqxd7Pqd3rM8U+y4gcFCMe4rz/AMS3HkeYOPunOfSu3tbWSTTg0gw4XB+XFcJ4z0jVNTubmDTraaUiPcxReg612U6l1zo8vFxcU47nAXuqxWWm2EYjDtyAuemDxWC1uGvmmMhjLjzPpUBSUzK1yW+Ung9qlsbWbUbkRojyM5wAvU0lBU47njwSjuawgnmUSgFumMVYGlnUYRKf3T9ASvJrrrPQLew0dFupPmC4OTtC/iax5rm2hH7udWQDlkGQvtXkrEucn7PXzMJKW0TIj0CWaZIFXan8UmelXTFb6ZO1hChJaBmc5yfbNTeEtQWafUprk4WJQwB7DmorMJfX8moK5ZpTwQPunr+lW5T5nGey/Nml+XVnR6He/ZvDFlY3EcsbZZHyMEJu4zmny2VgsrLGVuVGSWVw232IHSs+61AXQTLhrh22LGeSPc1eMcOhaI6qoU7SXfoX9TXFVlJyTe76GUkpP1OM1/U7m6na3smMVrExJZMqztjGOOwFZ8Wo68kMcdrcOIY12qNucCorrxDNeTR+WEigt/ljTaOnv65rpbO5iuLaNtqDAxiNeBXstyoxS5TabUehj2FxH9k3zOvmH1rTtkTUbfaxBzwAK5h0+XJJAz2qdbtraNfKkII6c11SjfYbRsweH7u5vUtLJPMllbaiZHzGty2+FnjOeZIJNEuIldwnmsRsXJ6kg9Ky/Bttf6zrllbi8W2eaUATt0THOf0r6J8QeJYPhvpmkT6jdXeovNKEkbAHy7SdwUd+leNmOZSw9RUadnOSdl5o1p0k05PZHGa/Kvwi8EQaMmvXV9qMdwJIYAirF1ywPcr+Nea+LPFWo+NL6G+v4IbZY4wkcEBOwdycHuaq+MdYuPFmtT6tNJIEZsRo38K9qq28DLHuByFHU0YHARpRVask6r3du5MpX0RZ0DD+ItNtSSqyzAMe+K9G8ajRxNpOjQxm3t5pQ95LnnAPr6V5/wCE7Uap4rst8nlKjbtw9RXU+PbOS0vBdlt9qw8oE/wsBmscZaWNhBytozNOzPU/Bc+najo0M9mxW1gR4lLHPyo7Dr+VdXZX6XulwshJUgkZGMjJ7V5Z8IZQfB13bx4Z0u32rnGQwVsfzr0awu98WzyjFJHhHQj7pxXo4SKoNw6H1EkqmGpzW6EvI25I+uelY1xavICHuZSDnKoAM/jjNdFKokTnrWdOba0j3ORx0A706kaa95nXRcmtDJtLAiXCltg525yKtawjTQsh7EVasJ3vI2dQiIG246Ut9alUd5GCqRnJNbUI0+W66k1OZya7GBBYB2Hns7EdDuwRWhb6dDvAJdx6MxNNGoC2mjjmCSI65yB0rUtjDKA6EYz3qLU3Jx6lWny36DNQQQ2cmcEYrBhiN/p7MLho/LkwQhweOhNa+tXahSg5AHNZOkxReVL5JOJI8O2ON2adb4OWJnh4/vOaXQ8I+INhFB44vba2jG2SRSETjDMASMfU02HQNR0W8XZIYJAcO0ZzsHpWvd2ll4j8U39/eXscMZumZSpwxAbgD8BVnWp7SG4lNnDc3M0wyzknbx6muKpiXzKlHV2Pla8oty5d76FC+jjkg330skirzgsSSfpXH3Oou858lTHCp+VGGfrn3rVur+eaZPNQbFyFHQt71kXSRNeEoSFP3u+K6cNS9nH3jCndKzZp6fo2qazbSS6fGI4m4clsCTHYVc0m0/s4/YGmVrp2ZmAPCkYGK6JdfHh7wXAohiin8sx25HJYH+L2rknv5BPotm6hDGPNJK4djIecmsIyqVlK6sr6fIc1dHUakmhaL4TtLm1d5PEJvz5hKnYIgOn/AOqs7xD4lg1SJbPYQI2xMVGUcdtp9M1sa0I7GyswLVCXJIOP5muVnut8kjMkSIoOdtRQS0m1dq5lJxsrIrRWcF1chUt1iibG447e9bIs4YFEcMTKg6ZOM+9YOhXzX/iC2tmIS3klwQOreldXrGqWWn3rW7DJUA9M4q8VKopqHW1xzjJHEvE8g2quTWZcxyITuBBHavobwj4P8LafpR1C/wBNmuXeLncrNtOOeOx964TxnB4akvoWitpIkKEP7Htn3rso4yE58sNTq5GldnnunajPFIo8xl9MHGK7zWfGupeItG07Tr4iaWzYlJi2S67cAH6V59NEhn2RZ2lsLnrir97M9jBHHE4LDBJrath6dScZtarYn0LN/e+TBtZfnzk4rPPiCYoUBOzvVPzZLiRmkYnNVwvz7feuiNGKWpaib1h4gOn3UFzCGBRgxrr9e8bx+J7JLKKExoJfMLFuvFeeLbPdSLFEuTXR6UbXSAu6LzZejL6Vw4vDUeZVLXkthSgr3PVvg9efZry6t5TH9kuAgUv0Ew6fmCR+VevTFxPuIzkYzXzn4I1UQeLdPt5pdtrJKW2E4CntXY+EfFWtXXxAewutTln0xZpIoo2wQcg45xk4rk9pL2jjLtc9HBYtRh7OfyPU7yYqPlJ5rIkTfKJZySoOQuK2p4gRu7g4rnfEV4+nQLNHaz3ZBwUhxn681w1JOU7H0lGVok17BDdFWVGDKdw2sQM/hWbeJqN8whmBEB4JDcmmab4guNStTJbrZ2jAE7LuUh+P0rRuW1SESqbzQ0CRh/OErHd14A9f8a7HSk2mkSpx+0yvaww6fF5CxgLjp1NWo28lN0eQhPI9K5XVPEGq28yJFFDqLMQAYlZP1NdRp0Us1krzo0Tsw3Rk5x+NTiouMoyasVTm7NEdyzTo2T0B5puo3sGl+GWvXkjiKw7Y9xwC5GAf61ZvUSGFsHAIrxXxpqWq6pcJbXUkkdtAT5UO3C47H3J9a6adT3dTycdiVQTfVlS1hhu9RXytrxRjBIHDEVb8QTeRZiNNy5Ybtvp7+1BK+HdGhj3JLdzrvkx/yyQ1S8XalHLewx2kgeGa2RtqjJDdOa4Kd51lK2mtvkfLSjzy5jDhbz7mWd0BTGBkdPQVBNbW5ugsSMseOR6mp45nidIdjFQMtgd6sXbtPDHNBBM6DrtTOD+Fd/NLm9SrWZf8Mf8AE81UwvbmaCxQHkZVB0/nWx418ORX9kNUt8JeWwBUjjIXtUHwt0y9Z9Zn8llimhUKScbiG5x9K3tSZI9JvfOZQiKc7uh7fzrzK8pU8UuTZW/4IpqzTRzlxrEmvaZaylN7wx7D5Y4Zh3rjns7hbd1nkaDc5yHIFaS+IP7Lubc2iw3Oxg7xuMxke+KydTlOsa1PPdbLVZJDJ5SAhEH91c9K9bD0nG8non95dOHVj9NltLHVEnhZZ2jQbQOPm9a2o2ivg00sbM+cE5FZFrbiC4doogscgBi3NlgP/r07yzMS7KwOf4a2klzcw6j10PYdD8eaho5VdQgintZFPAHK1yPiG6ttWupXEARZJSUA7Cs651R2AgbkAYFVlvGaRV6BeRWtLAUKUuaMbM7bporSaBBunJBGOR7UNotuwgJySeCauWt3JMLjec81HBdySzJG2CqniuyyC0SE6Dbr9oJB6fL7URaDaNJAxTkjJq4LySaeVXxtA9OtV2vJPLUg4KnAoBOK1J7fSraBpHRMHPFTLpsP2tD5eQVyeKrJPKdPaQsd27rVq6uykEZUkMV60uRXuVeO9gksoHKvsIKtwRW1onnW+rW7W67XRw6n3HNc7BcSs0aEnDcmu0+HOjXeteJZL1iy6dpcZubuTHAUA4Qf7TdB+JqJ0uZWSBNLWx7PDcreWiTAFfMXO3+6fSovL3uwYA55xUGharJrOmLd3CpEXd8KBgIoPA/AVciYE4LDI/WvBrYVwnc93DV3yWluULnw9p9wu7yQjdcj/CqP9hWKHy/m446Yrfni3Abe/eq/2U7cZXPXgVTdS/xHZCrZFGHSrWBR5cK5H8RHNWHzGm4kYHSpfMSIZY8jisu9vd/yLyPStZU5VElLU55VeV3Mvxdd3sOh3lxY20k5iXDOq5WPP8R9hXkGq38uqQx2s8UolUgpIp+8fpXsuuW91J4L1R0eVbcSKblo+qJt6kdxXlFrfWemfabhcTycC381cEE98VxVHUjUcXHbbzPmsdXcq2uyMW9S60+cPcsZPOxkN1wBwKc+harfWdzqmnWkrWkeFndFGExzye1a+q28Op+HDfEqt5bTgM5/iz/SqHhfxRrGjX15Z2Rie31OP7PcRvGGDL6jPQ+9XCpUlSbhbmT1TOO0ebXYzdtxMkaCFhzyuM5Heug8F6jfaHqyzabNGpjU74JSNsy91we9RS3AtpCkcckbDjAbgVf1qwTRtGFxEga9mGfNA5U+3pSliJRklazewnFdy3davMlzePA8UBuCQfKG0KCckKO1UvDvhjW/E/2qW3sRf2yhpmgeTCyhDwuPrWl8LYYNUvZ4tSs1Zri2eBJbvcY1cjhyQPl9M1f17TNI8HQQWh15otZd9k1nZyEi2GMncwPI6fXNcMq8oVHTh8Xe1/N7Dp0mle55fr2svrZggl02w08225f9Hi8s9f4vXHSq1wgukgSdwzp90jkMK1tX0K/bT4dWaylis5ZCFnZTiXnqPWs9BmRB5W4jhgRggete77dzXMnqGqeorWyQQLJIeFGAT1qgZPmPbJ4Ga07iaS5YoyIAOBt9KzXjj3HaAw9adO7j7xDNqeLDlqSOEFg54BqKXVJbefZJGuXHAqCS/lVWiIA75r120d6WpetFCG4VcEdc02ygYv5gHArOtBcTpKLckN3ptjJfSTm2WTYe9IL62NeKBjJNJ2ANVvKYoOOCc1DbfannmgMxwo596iVZpI2O9gF6Urgza8gx6Yy8Ek5pLiLeIUJA4qppem3mqQlIBPNLnCRRKWZj7Ac16L4d+AHifV3gn1SRdKtDhpPObM23vhB0P1q4RcnohSlZanNeGvC2oeIdVt7DTbczTE84HyovdmPYD1r6R/4ROz8GfD680yxQM7QO80uPmnk28sf5AelbfhXw1pfhjTEtNJs0toiBkjl393bqxq7rMIns/JbkPlT+VbunywfcITvNI8e+HF/LqHhtZbgAMZnG30HHFdFco5w0RIYfrXK/DnMOm31q/DW97NGR6YbH9K60SbetfN1JSvZn0KgrXRnT6vJbj95FIh9VUkGqJ8Qb5NwLk+gU10ayRy/KwUg+1FxaWsMXmEA+gxXHO/NY0hexzX265ufuxOP9phj9KlitvLjJfJY96uuFf7qgCpI4cnHau2LcVZGXK5O7NvwIA9ze20iK8Uka7lYZBzng+tcJ41+BN4L6a98PJFc2jHelmz7ZIj3Ck8Mvp3r0TwIoZ76UHIWYRD8FH+NdlsDZHSvboUYVqS5uh4OPgvas+Mtd0fUNEmNtqFpPZy8b45lKhz+PX8Ko24+z3kc8YGVYEc9a+1L7S7LU7c21/aW93CRgpPGHH615zrn7P3hnU5/tGnzXWlMDkRxYkiz7BuR+BrneW8qajqjidPqz5r1XWjPezNEu1c5wexr0L4fp/wAJlq9hd6hCi6DpgWS9ll4Qv2H54o8V/ADXPD8lzfLOmo2AG/zLdD5g9mTqPqM1T0bZp1kUEuo22lnJmWEZjlkXG1Dnj614+cJU6aowXvbX7Lr8y3KEbaHceOviZp/9tXfhzw5LYWCTKIJtSRNwAxyFCj8M14mlhcx38t1LIJWLk7iMkkdCc9q6Xx74Xh8KXdhenUIHn1NHunhhGFt1J4Ax9awIdXsnjKRsWY8H/E1wYKjGlQU6Oql/THNt77lq+8RambC0gu7gzQRBjDCowsYJ5wKxLnUSZzM0LCR02sG9OxqPUPtZMUsEgaNMqUI6mq264mUyXTAbRjLDB47V6lKm4x0IbtqNS6EOBtld85J7YNXLDTbg24ZNNkcMSdzjr/8AWqDThbY+2XG44OI4+74/pW+51Kba8dwsakcLtzj8aVWryPlRM5JGHqjA3kDY5FPWES3RUjqvFQ36k3KewFWbdSt5H3BWvbtodyY3R/3Utyo6gVHpG5tR3N3zXV+B/h14h8X3VzJptnttRw11OdkQPoD3P0rvvDv7OF/bahFcazrFp9mBy8VoGMjewYgAfXmtIUZS6EOaUjyvQNC1LW9alttLsp7uZh92Jc7fqegH1r1Twh+zxcuVn8U3ywp1+yWjbnP+8/QfhmvaNK0bT9Cs0stMs4bO3X+CNQMn1J6k+5q6GQdTn6V1ww8VuZubb0Mzw74X0bwvbi10XTreyTGCyL87e7MeSfxrWf5j5PTdxmmq+G+VPzp1uGkugT0UE1q12Jt1LyKAoA6AYFVr9d+1fYmroXiq9wP3g+lZMqOjPFRH/Yvi/XLUDCTXRuFHb5wD/PNb4bcgIqp4+sja+KobocLcQgZ/2lOP5EUtsxKYPJr5jExcakl5n1NFqVOMl2Lf3V46VXmnlnIjYYVTknPWnLL1WgP/ALPPrXM90WluhUj+YA0+ZjFEzdwM06Ndz5H4mor9gIZDnt0q5MIxsdH8N4T/AGG8x6z3MsmfUZwP5V2o7H1rC8H6c+neH7GCRcOI9zD3Ylv61vqPlFfS4WPJBLyPmsVLnqOXmJIG2Ep94cj3piSMV+7ipwPeo3Ta3TANdBzgrg9R+OaytY8IaF4htlt9Q0+CWNSWUDKFWPUgrjmtUAYpQM1nOnCfxq4NHhfj39n/AFS9uRPoF4L+B/laG+lxJEPQN/EPyNcBqvwT8W+GQ1xHokl1GSCxtWE2z8Bz+lfWtOGTXK8BRtZKyJlG58IX8N3aXDN5IVsk7WyGU/SstbMztJPLKVCn52Y5LH0r6u+KXwXs/F039r6S0dnq3BlGPkuh7+j+/fvXzHrdgdN1W5tZ4riKSC4MZik+VgwODkVzYmDhv8iZIm03Q7iewSeKLgnBL9vpWum+NQoI44rYktJlso4baNxBGoVn28H6H+tO0uysp7NXVhIckM2c85r5aeKT96psYuCk9Tip5bBLzLO7RcfNiu7+F3ga38ca1NNIsiaXZgebJ0LseiL7nuewrjrfSr/XZLXS9PsWuLqY4RI15PufQDuTwK+l/hn4Wl8E+GvsF40El3LM00hh5VcgALnvjHWvtqEeZ6rQ7ZT00OstYIrS3itbeJYYIVCRxoMBVHapDKxOAAKWJt/OKaR85+tehzIxsNIJOSSacqgc04CnbeKL3LET71XLRAAzepqrtxTXLsu1ZpYx/sNioldK47XNYAntUMo+fPWseTThOCHnuCD6yH/GorWw/sm5E8JcxkbXUknI9fqK5/aa2aL9npe5T8Z+HpNZiha2AaaFyyKeN2RyP8+lcgEMU6RyI6MDtdTwQfevUN6TpuRgw9R2rB8XeHJb2FdQtI99zFgsidZV/wAR+tceNwftP3kdz0cDjOS1Oexy7wfI2Ouaighdz1IFTx3OXZscdwetLdXG0IFUKCcZzXiugz2VPoSsBHEdvXpWn4a0ZL+T7XcKDDE+FU/xv/gP51lfY3n2IjklyFUepNd5CkOjWMFuiltg2oo6ue5P4134HDRlLmeyOHH13CPLHdl+MHABNZd9c38140VncCKBAASqAkt35NKJby6ULIyxr3WPPP41aggWNcAdK9eUl0PEirbleG2vGwZb64b6ED+VX7eHyhy8jk93YmnKuBTjTirCk7jhxTgcUxRThTbIHU5OtNpQ2CKYDXQMSDXh3x5+Feq+ItW07xBoNg15LGhju4YyAxAOVbHfuDjnpXtk0p8xgpzVSaOaQ58wipqU1UjyyJaPGovhjr3ijwzLcajFe2M4hJhs48LubHGT6V5ZbvLpQezKeW0LlGXGcEcGvbfGmvahJqz2T3ktvpulbZJdrFRLIwyFbHUe1eTeLbqw1HWpJ7BBDFtUMtvGQhcDk8+tfF4mlFOVKLukzKtG8U1oeo/CLwxH4bsHn1C1mj1O9Zo8un+rjXHy57ZPJ9eK9HMadcVi+FptRv7GS+1MBXlfbEoXGEHf8T/KtR5dpKcYHSvtabSgjZr3rEqMEkAHQ0rfeOagRiSDnpVhhjBJ3Gne5Y5Din0xR+FOwc0XCw8KDSNEeq0gYg9aeJD6VSmyeUjDNH94VMNsg9aAyt1FJ5K9VOD9aTUWUm0NNoMlkYoT6GnCS6iI/eBlHUFeakXevUbh7U8Op6jH4Vk4tbMpOL3MDxDoC6pG1zbRrHc4zlfuy+x9D71xjK3mGKVSjqdpVuCpr1JBsPy8qeorB8YaB9vtGvLND9siXIA/5ar/AHfr6Vx4ig5K63PQwuK5XyT2KHhO2E1zJeSf6u3GFz/ePf8AAfzroAHuZjM49lHoKh0TTGsdKht3A343SY7uetaUUe0Dit6VNU4KKOfEVvaVHISOLGKmVcUoGKcBWqic7YoHFBGelKKWrIYgGKeOlNHJpwoDYOlV1kLSHuop9zJ5cRPtUMBKoOmTQxIM5diPWgnFL0BJ70xfmJ5poGeYfGW0ntLWHUYUH2V5FF0QOjjhGP5kflXlX2eRsvDJtV/mIHrX01qmkW2t6ddadepvtrmJopF9iO3v3/CvnnxD4Y1rwjqb6UtlJdwxgNFPGpIkQ9D7HqCPUV83m2Bcavt4bPc5qiad0e/k/u1z1xVWRNzZqQyhoUcHIZQQfwqEOWOK+iqS1sdMVYmRcCrO07VOetQxxtt5qdcCMEDnPNC0KQ8DpTguaUU8DiqFcYFB5pfLp4pR1oHcYEApQKfjnmnL1pARjI6U4P6ipBS4BoQDAQenFExJj24yetPwBxSr8z57ZpiCJMRcjnFKo4qdh8p+lQ1KQ7jsYpM0UoANMTYozQKBxS0AhQKWgDFIxwKBMqXh3ukY+ppM7Tj0FUry5dbjCZGeM0wXB8zYXJPGSKiTsXFGjK2MjsBk1A04hjHd26CmXNwFUjOR/OoYjlzJIct29qq9hNFqIyMfm474qaxZbpZi6j93K0YyOwx/jTYBsjaVs4xU+kIqWYcgAys0nPuabSkrMmxzEEbwhrVhxGxCn1XtVy2hTPPWpXCybZQOCOaXZxuXrTaW42wlcIu3NMjnHksDjg1RvkdnDhjkdqrfbDEp3Y561lKeupSjob8ThwCDxipxWFbaiHRCjAsowRWvBPvUVUZJkNE4GTSgYpB1pwxitBBSjjmkp2KRVwLYoDigrkUmzFIY7OalhHyg8VDg496mgH7tfx/nQBMfun6VCOlTdqhHQUEBilHegfrRnGaAFHSlHWmjninrQO4tQ3D7EJ9qmPFZ2oS4DAHFNCMy6nEYaWRtsaAux9AOTWfpF9JLCLqaNmmny0cQHKr2z6cVV8T3gZILJHANwwD84IjHLf4fjSaJeJNekAjODisKj97Q3hsbqGSQgSrhvQVoQWygZIpLa3EfzyMCx5PPQUS3YOUtxux1aqT7k2HXrkxCGP7znav1NXHPk7Y04VFAqjZRs9z50n3IQSM/3jUkl+xcmOFnXPXFWpEtGMLp7eM7UDDqBT7TU4rlthXypf7jHr9Kj/5ZVnX6DKsMhvUdRWMpuOpXLc172H93v/hPWsC9CGOQZ4INVrnWb5wbc3DbPYDNGsQhNH0qVXkDXW4S/N97FY1sRFNK25cInP6be3kOtzS287S2pYJ5R+7kDnFekWc4eJGXkEZrk9Fs4VlbC9/6V0loPKYKvA9KnDzbbCrFJGzG2QKlBzVWIkVOp6V3ox6Eg5p1MU80+mSKKKKKBhUkTbIsn1NR1JFyn/AjSKJFfcMdD3GOlRCrCKAOB1OarnqaSExc8UUUUyRV61IOBTE605ulADZH2g81hahOcnbye1a10xCGsVQJLgbucVUQuYUmijU/EGnrMNzBuRz9zIJH0ro9Y0bTNNME9pZxW8rMRujBGRirGlW0f2+5nx+8jhCqfTJ5/lU99CtxbQGXLmOQ4z7j/wCtXizqP61yHWtjOgWW4ABUqn6mtCKPauNuMU6M7V4wMUlzKyQs4PIFenFdWZNjZssot06dXIp6x7VAHAqC2OIwe55NTZPrRuJ6H//Z";
type BossMsg = { id: string; from: "me" | "boss"; text: string; stamp: string; ms: number; topic?: string };
type BossPending = { id: string; dueMs: number; text: string; topic?: string };
const isBossMsgs = (x: unknown) => Array.isArray(x) && x.every((m) => m && typeof m.id === "string" && typeof m.text === "string");
const BOSS_TOPICS: { key: string; icon: string; text: string }[] = [
  { key: "Personál", icon: "♙", text: "Ahoj Tomáši, potřebuju pomoct s personálem – na směně mi chybí lidi, protože " },
  { key: "Zboží", icon: "▣", text: "Ahoj, mám problém se zbožím / dodávkou: " },
  { key: "Technika", icon: "⚙", text: "Ahoj, hlásím poruchu: " },
  { key: "Zákazník", icon: "☺", text: "Ahoj, řešíme stížnost zákazníka: " },
  { key: "Finance", icon: "Kč", text: "Ahoj, potřebuju probrat čísla prodejny: " },
  { key: "Schválení", icon: "✓", text: "Ahoj, potřeboval bych od tebe schválit: " },
  { key: "Info", icon: "i", text: "Ahoj, jen pro info: " },
];
type BossCtx = { cash: number; expired: number; outItems: number; staffCount: number; yesterdayResult: number | null; writeOffsYesterday: number; openHelp: number; hour: number };
function bossReply(text: string, topic: string | undefined, c: BossCtx, history: { from: "me" | "boss"; text: string }[] = []): string {
  const raw = text.trim();
  const t = ` ${(topic ?? "")} ${raw} `.toLowerCase().replace(/\s+/g, " ");
  const has = (...w: string[]) => w.some((x) => t.includes(x));
  const any = (l: string[]) => l[Math.floor(Math.random() * l.length)];
  const question = raw.includes("?") || /^(\s)*(můžu|mohu|můžeš|mohl|mohla|jak|co|kdy|kde|proč|kolik|kdo|je|jsou|bude|máš|myslíš|šlo by|dá se)\b/i.test(raw);
  const lastBoss = [...history].reverse().find((m) => m.from === "boss")?.text.toLowerCase() ?? "";
  const num = (raw.match(/\d+[\d\s]*/)?.[0] ?? "").replace(/\s/g, "");
  const store = ["Vltav", "Srub", "Týn", "Trhov", "Vodňan", "Pís", "Vimperk"].find((x) => t.includes(x.toLowerCase()));
  const pro = c.yesterdayResult !== null ? (c.yesterdayResult >= 0 ? `Včera jste byli v plusu ${money(c.yesterdayResult)}, ` : `Včera jste byli v mínusu ${money(-c.yesterdayResult)}, `) : "";

  // Krátké reakce
  if (/^(ahoj|čau|dobrý den|zdravím|nazdar)[\s!,.]*$/i.test(raw)) return any(["Ahoj Matyáši, co potřebuješ?", "Čau, povídej – co se děje?"]);
  if (has("děkuj", "díky", "dík") && !question && raw.length < 80) return any(["Není zač 👍", "Rádo se stalo, kdyby něco, piš.", "V pohodě, držím palce!"]);
  if (/^(ok|okay|jasně|dobře|rozumím|beru|super|platí)[\s!.,👍]*$/i.test(raw)) return any(["👍", "Super, dej vědět, jak to dopadlo.", "Díky, počkám na výsledek."]);
  if (/^(ano|jo|jj)[\s!.]*$/i.test(raw)) return lastBoss.includes("?") ? "Dobře, tak to tak udělej a pak mi dej vědět." : "Ok 👍";
  if (/^(ne|nee|nene)[\s!.]*$/i.test(raw)) return "Dobře, a jak to tedy chceš vyřešit? Napiš mi návrh.";

  // Schvalování – konkrétní věci
  if (has("přesčas")) return question || has("schvál", "můžu", "mohu", "povol")
    ? `${c.staffCount < 8 ? "Ano, přesčasy ti na tenhle týden schvaluju – lidí máš málo. " : "Přesčasy schválím, ale jen na nejnutnější směny. "}Hlídej, ať nikdo nepřekročí 11 h odpočinku mezi směnami a ať je to vidět v docházce.`
    : "Beru na vědomí. Přesčasy ať jsou výjimka – pokud se to opakuje, potřebuješ nabrat brigádníky.";
  if (has("expres")) return `${c.cash > 50000 ? "Expres ti schvaluju" : "Na expres moc peněz nemáš, ale"} – jen na to, co opravdu chybí v regálu${c.outItems ? ` (teď je prázdných ${c.outItems} položek)` : ""}. Běžné věci objednávej do 22:00 na ranní závoz.`;
  if (has("servis", "oprav", "technik", "porucha", "porouch", "nejde", "nefung", "nefunk", "rozbit", "chlad", "pec", "kasa")) return has("chlad", "mraz", "box")
    ? "Servis ti schvaluju, objednej ho hned jako prioritu. Zboží zatím přesuň do chladírny a co nevydrží, odepiš s důvodem „Zkažené“. Pošli mi pak číslo servisního požadavku."
    : has("pec")
      ? "Objednej servis na pec. Mezitím pečte v jedné peci po menších dávkách a dejte přednost rohlíkům a chlebu – to jde nejvíc."
      : "Nahlas to na helpdesk jako prioritu a pošli mi číslo požadavku. Servis schvaluju, kdyby do zítřka nikdo nepřijel, eskaluju to.";
  if (has("dovolen", "volno")) return question ? "Dovolenou schvaluj ty podle plánu směn – jen ať v ten den máš 2 lidi z vedení a pekaře. Jestli jde o tebe, napiš mi termín a já to potvrdím." : "Dobře, hlavně ať je plán směn pokrytý.";
  if (has("zvýš", "přidat na mzd", "přidat plat", "navýš", "zvýšení", "odměn", "bonus", "prémi")) return `${num ? `${Number(num).toLocaleString("cs-CZ")} Kč` : "Navýšení"} beru jako návrh. ${c.yesterdayResult !== null && c.yesterdayResult < 0 ? "Teď ale prodejna není v plusu, takže s tím počkáme, až se čísla zlepší." : "Pošli mi k tomu krátké zdůvodnění (výkon, spolehlivost) a do konce měsíce ti dám vědět."}`;
  if (has("nábor", "nabrat", "přijmout", "inzer", "nový zaměstnan", "nové lidi")) return `Nábor schvaluju${c.staffCount < 10 ? ", lidí máš opravdu málo" : ""}. Ber hlavně brigádníky na odpoledne a víkendy a každého nového HPP dej hned k trenérovi. Inzerát spusť přes Zaměstnance → nábor.`;
  if (has("propust", "výpověď", "ukončit", "vyhodit")) return "S tím opatrně. Nejdřív s ním/ní promluv a udělej zápis. Pokud se to opakuje, pošli mi podklady a probereme to s HR – sám nic neukončuj.";

  // Problémy podle témat
  if (has("lidi", "personál", "chybí", "nemoc", "nemocn", "směn", "výpomoc", "brigád", "nestíhá", "málo lidí")) {
    return store
      ? `Ok, zavolám vedoucímu ${({ Vltav: "na ČB Vltava", Srub: "ve Srubci", Týn: "v Týně", Trhov: "v Trhových Svinech", Vodňan: "ve Vodňanech", Pís: "v Písku", Vimperk: "ve Vimperku" } as Record<string, string>)[store]} a domluvím ti tam člověka. Mrkni pak do sekce Výpomoc, ať ho máš v plánu.`
      : any([
        `Rozumím. Nejrychlejší je půjčit si lidi z okolí – sekce Výpomoc, Srubec a ČB Vltava jsou nejblíž. Na pokladnu dej kmenové, na krabicování brigádníky.`,
        `Jasně. Nejdřív ať Lenka přeskládá plán, aby byla obsazená hlavní pokladna, 2 lidi z vedení a pekař. Na zbytek si půjč brigádníky z okolních prodejen a přesčasy ti v nejhorším schválím.`,
      ]);
  }
  if (has("prošl", "datum", "expir", "čerstv", "plísň", "zkažen", "nahnil")) return `${c.expired ? `V systému vidím ${c.expired} položek po datu – ať je někdo hned vyřadí a zapíše do odpisů s důvodem. ` : ""}Do každé směny chci kontrolu čerstvosti – ať to dělá člověk se zaměřením Čerstvost. Čerstvé objednávej menší a častěji.`;
  if (has("odpis")) return `${c.writeOffsYesterday ? `Včera byly odpisy ${money(c.writeOffsYesterday)}. ` : ""}Cíl je pod 1,5 % tržeb. Pošli mi protokol (Zásoby → Odpisy → Tisk) a napiš, co s tím uděláš – nejčastěji pomůže menší objednávka čerstvého a dřív zlevnit.`;
  if (has("zboží", "dodáv", "objedn", "sklad", "palet", "došl", "prázdn", "regál")) return `${c.outItems ? `Vidím, že ti teď chybí ${c.outItems} položek v regálu. ` : ""}Objednávej do 22:00 na ranní závoz podle doporučení v Objednávce zboží, a co hoří, dej expres. Když je zpoždění dodávky, napiš, co konkrétně chybí, a zkusím to sehnat z Vltavy.`;
  if (has("pekár", "pečiv", "rohlík", "péct")) return "Pekárna musí být plná celý den, hlavně ráno a od 15:00. Ať peče jen člověk se zaměřením Pekárna, do pece dávej 4 druhy najednou a polotovary objednávej s rezervou.";
  if (has("stížn", "zákazník", "reklamac", "fronta", "nepříjem")) return has("fronta", "pokladn")
    ? "Fronty jsou pro mě priorita. Při víc než 3 lidech ve frontě musí někdo odběhnout na pokladnu 2–4 – nastav to u směny (₭ 2–4)."
    : "Zákazníkovi se omluv, vrať peníze a nabídni malou kompenzaci. Se zaměstnancem si promluv ty nebo Lenka a pošli mi krátký zápis, ať to mám, kdyby to šlo výš.";
  if (has("ztrát", "tržb", "čísl", "finan", "náklad", "mzd", "rozpočet", "výsled", "peníz", "účet")) return `${pro}na účtu máš ${money(c.cash)}. ${c.yesterdayResult !== null && c.yesterdayResult < 0 ? "Potřebuju, abys stáhl mzdy ve slabých hodinách a hlídal odpisy." : "Drž to tak – hlavně plné pokladny ve špičce a čerstvé zboží bez odpisů."}`;
  if (has("lenk", "zástup")) return "Lence klidně deleguj víc – plán směn, zaučování nováčků a kontrolu zboží zvládne. Ty se drž čísel a lidí.";
  if (has("návštěv", "přijed", "zastav", "kontrol")) return "Zastavím se během týdne dopoledne. Chci vidět čistý vstup, plné ovoce a pekárnu, správné cenovky a obsazené pokladny podle plánu.";
  if (has("školen", "zaučen", "trenér", "nováč")) return "Každý nový HPP musí mít trenéra a s ním být na směně, ať je za týden samostatný. Povinná školení ať si lidi dodělají i doma ve volnu.";

  // Obecně
  if (question) return any([
    "Dobrá otázka – napiš mi prosím víc detailů (o koho / o co jde a kdy), ať ti můžu dát konkrétní odpověď.",
    "Záleží na situaci. Pošli mi, o co přesně jde, a hned ti řeknu, jak to udělat.",
  ]);
  return any([
    "Díky za info. Co navrhuješ jako řešení?",
    "Beru na vědomí. Dej vědět, jestli s tím potřebuješ pomoct, nebo to zvládneš sám.",
    `Ok, díky. ${c.expired > 2 ? `Mimochodem – vidím ${c.expired} položek po datu, ať je někdo vyřadí.` : "Kdyby se to zhoršilo, ozvi se."}`,
  ]);
}

const BOSS_CSS = `
.boss { margin-top: 22px; display: grid; grid-template-columns: minmax(260px, 320px) minmax(0, 1fr); gap: 18px; align-items: start; }
@media (max-width: 900px) { .boss { grid-template-columns: 1fr; } }
.boss-card { background: #fff; border: 1px solid #e7ebf2; border-radius: 20px; overflow: hidden; box-shadow: 0 1px 2px rgba(16,24,40,.04); }
.boss-cover { height: 84px; background: linear-gradient(135deg, #0f172a, #1e3a8a 60%, #2563eb); }
.boss-photo { width: 104px; height: 104px; border-radius: 50%; border: 4px solid #fff; margin: -56px auto 0; display: block; object-fit: cover; box-shadow: 0 6px 18px rgba(16,24,40,.18); }
.boss-id { text-align: center; padding: 10px 18px 6px; }
.boss-id h3 { margin: 0; font-size: 19px; color: #101828; }
.boss-id span { font-size: 13px; color: #667085; }
.boss-online { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: #067647; background: #ecfdf3; border-radius: 20px; padding: 3px 10px; margin-top: 8px; }
.boss-online i { width: 7px; height: 7px; border-radius: 50%; background: #16a34a; }
.boss-online.off { color: #667085; background: #f2f4f7; } .boss-online.off i { background: #98a2b3; }
.boss-rows { padding: 12px 18px 18px; display: grid; gap: 8px; font-size: 13px; }
.boss-rows div { display: flex; justify-content: space-between; gap: 10px; border-top: 1px solid #f2f4f7; padding-top: 8px; color: #475467; }
.boss-rows b { color: #101828; text-align: right; }
.boss-chat { display: flex; flex-direction: column; height: 640px; }
.boss-chat-h { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid #eef1f6; }
.boss-chat-h img { width: 38px; height: 38px; border-radius: 50%; object-fit: cover; }
.boss-chat-h strong { display: block; color: #101828; font-size: 14px; }
.boss-chat-h small { color: #667085; font-size: 12px; }
.boss-msgs { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; background: #f8fafc; }
.boss-row { display: flex; gap: 8px; align-items: flex-end; }
.boss-row.me { justify-content: flex-end; }
.boss-row img { width: 28px; height: 28px; border-radius: 50%; object-fit: cover; flex: 0 0 28px; }
.boss-bubble { max-width: 72%; padding: 9px 12px; border-radius: 16px; font-size: 14px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; }
.boss-row.boss .boss-bubble { background: #fff; border: 1px solid #e7ebf2; color: #101828; border-bottom-left-radius: 4px; }
.boss-row.me .boss-bubble { background: #2563eb; color: #fff; border-bottom-right-radius: 4px; }
.boss-meta { font-size: 11px; color: #98a2b3; margin-top: 3px; }
.boss-row.me .boss-meta { text-align: right; }
.boss-tag { display: inline-block; font-size: 10px; font-weight: 800; border-radius: 6px; padding: 1px 6px; margin-bottom: 4px; background: rgba(255,255,255,.2); }
.boss-row.boss .boss-tag { background: #eef2ff; color: #3730a3; }
.boss-typing { font-size: 12px; color: #667085; font-style: italic; padding: 0 16px 8px; background: #f8fafc; }
.boss-topics { display: flex; gap: 6px; flex-wrap: wrap; padding: 10px 14px 0; border-top: 1px solid #eef1f6; }
.boss-topics button { font: inherit; font-size: 12px; font-weight: 700; border: 1px solid #e4e7ec; background: #fff; border-radius: 20px; padding: 4px 10px; cursor: pointer; color: #344054; }
.boss-topics button.on { background: #101828; color: #fff; border-color: #101828; }
.boss-input { display: flex; gap: 8px; padding: 10px 14px 14px; align-items: flex-end; }
.boss-input textarea { flex: 1; resize: none; min-height: 44px; max-height: 140px; font: inherit; font-size: 14px; border: 1px solid #d0d5dd; border-radius: 14px; padding: 10px 12px; }
.boss-input button { border: 0; background: #2563eb; color: #fff; font: inherit; font-weight: 800; border-radius: 12px; padding: 11px 16px; cursor: pointer; }
.boss-input button:disabled { opacity: .45; cursor: not-allowed; }
.boss-empty { margin: auto; text-align: center; color: #667085; font-size: 14px; max-width: 360px; }
.boss-empty img { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; display: block; margin: 0 auto 10px; }
`;

function BossPage({ msgs, pending, onSend, hour, stamp, stats }: {
  msgs: BossMsg[];
  pending: BossPending[];
  onSend: (text: string, topic?: string) => void;
  hour: number;
  stamp: string;
  stats: { label: string; value: string }[];
}) {
  const [text, setText] = useState("");
  const [topic, setTopic] = useState<string | undefined>(undefined);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [msgs.length, pending.length]);
  const online = true; // odpovídá vždy do minuty
  void hour;
  const send = () => {
    const v = text.trim();
    if (!v) return;
    onSend(v, topic);
    setText("");
    setTopic(undefined);
  };
  return (
    <div className="boss">
      <style>{BOSS_CSS}</style>
      <div className="boss-card">
        <div className="boss-cover" />
        <img className="boss-photo" src={BOSS_PHOTO} alt={BOSS_NAME} />
        <div className="boss-id">
          <h3>{BOSS_NAME}</h3>
          <span>{BOSS_ROLE}</span>
          <div><span className={`boss-online ${online ? "" : "off"}`}><i />{online ? "Online · odpovídá do minuty" : "Mimo pracovní dobu · odpoví později"}</span></div>
        </div>
        <div className="boss-rows">
          <div><span>Nadřízený pro</span><b>Matyáš Tibitanzl, Lenka Petráňová</b></div>
          <div><span>Prodejny v regionu</span><b>ČB Kohinoor, ČB Vltava, Srubec, Týn n. Vlt., Trhové Sviny, Vodňany, Písek, Vimperk</b></div>
          {stats.map((s) => <div key={s.label}><span>{s.label}</span><b>{s.value}</b></div>)}
        </div>
      </div>

      <div className="boss-card boss-chat">
        <div className="boss-chat-h">
          <img src={BOSS_PHOTO} alt="" />
          <div><strong>{BOSS_NAME}</strong><small>{BOSS_ROLE}</small></div>
        </div>
        <div className="boss-msgs" ref={box}>
          {msgs.length === 0 && (
            <div className="boss-empty">
              <img src={BOSS_PHOTO} alt="" />
              <strong style={{ color: "#101828" }}>Napiš Tomášovi</strong>
              <div>Hlas mu problémy na prodejně, žádej o schválení nebo pomoc s lidmi. Vyber téma dole, nebo rovnou piš.</div>
            </div>
          )}
          {msgs.map((m) => (
            <div key={m.id} className={`boss-row ${m.from}`}>
              {m.from === "boss" && <img src={BOSS_PHOTO} alt="" />}
              <div>
                <div className="boss-bubble">{m.topic && <span className="boss-tag">{m.topic}</span>}{m.topic && <br />}{m.text}</div>
                <div className="boss-meta">{m.stamp}{m.from === "me" ? " · odesláno" : ""}</div>
              </div>
            </div>
          ))}
        </div>
        {pending.length > 0 && <div className="boss-typing">{online ? `${BOSS_NAME} píše odpověď…` : `${BOSS_NAME} je mimo pracovní dobu, odpoví později…`}</div>}
        <div className="boss-topics">
          {BOSS_TOPICS.map((tp) => (
            <button key={tp.key} className={topic === tp.key ? "on" : ""} onClick={() => { setTopic(tp.key); if (!text.trim()) setText(tp.text); }}>{tp.icon} {tp.key}</button>
          ))}
        </div>
        <div className="boss-input">
          <textarea value={text} placeholder="Napiš zprávu Tomášovi…" onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
          <button onClick={send} disabled={!text.trim()}>Odeslat</button>
        </div>
        <div style={{ fontSize: 11, color: "#98a2b3", padding: "0 14px 10px" }}>Enter = odeslat · Shift+Enter = nový řádek · {stamp}</div>
      </div>
    </div>
  );
}

/* ---------- WhatsApp: chat s Tomášem, Lenkou a vedoucími (kteří podle zpráv opravdu jednají) ---------- */

type ChatMsg = { id: string; from: "me" | "them"; text: string; stamp: string; ms: number; done?: string[] };
type ChatPending = { id: string; contactId: string; text: string; dueMs: number };
type ChatContact = { id: string; name: string; role: string; about: string; personality: string; areas: Category[]; kind: "lead" | "emp"; brig?: boolean };
const isPlainObject = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
const BOSS_CHAT = "boss";
const chatContacts = (staff: Employee[]): ChatContact[] => {
  const out: ChatContact[] = [];
  const lenka = staff.find((e) => e.id === LENKA_ID && e.terminatedDay == null);
  if (lenka) out.push({ id: LENKA_ID, name: lenka.name, role: "Zástupce manažera", about: "Dohled nad chodem celé prodejny (7:00–19:00)", personality: lenka.personality ?? "Spolehlivá a věcná", areas: [], kind: "lead" });
  LEADERS.forEach((l) => {
    if (staff.some((e) => e.id === l.id && e.terminatedDay == null)) out.push({ id: l.id, name: l.name, role: l.role, about: l.areaLabel, personality: l.personality, areas: l.areas, kind: "lead" });
  });
  // Běžní zaměstnanci a brigádníci (přidávají se přes +).
  staff.filter((e) => e.terminatedDay == null && !e.guestOf && !isManagement(e.id) && !LEADERS.some((l) => l.id === e.id))
    .sort((a, b) => a.name.localeCompare(b.name, "cs"))
    .forEach((e) => out.push({
      id: e.id, name: e.name, role: e.role ?? (isBrigadnik(e) ? `Brigádník ${e.contract}` : "Zaměstnanec HPP"),
      about: e.position ? `Pozice: ${e.position}` : "Práce na prodejně", personality: e.personality ?? "Běžný kolega",
      areas: [], kind: e.role ? "lead" : "emp", brig: isBrigadnik(e),
    }));
  return out;
};
const normCz = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const CAT_WORDS: [Category, string[]][] = [
  ["MASO", ["maso", "masa", "mase", "masem", "uzenin", "kure", "vepr", "hovez", "salam", "sunk", "parek", "parky", "mlete"]],
  ["MOPRO", ["mopr", "mlecn", "mleko", "mleka", "jogurt", "syr", "maslo", "chlazen", "tvaroh", "smetan", "chladak"]],
  ["Pečivo", ["pecivo", "peciva", "pecivem", "rohlik", "chleb", "bageta", "baget", "pekarn", "kobli", "pect", "upec", "napec"]],
  ["Ovoce a zelenina", ["ovoce", "zelenin", "banan", "jablk", "rajc", "okurk", "brambor", "cibul", "papri"]],
  ["Nápoje", ["napoj", "piti", "vody", "voda", "limo", "pivo", "piva", "dzus", "kola"]],
  ["Drogerie", ["droger", "praci", "mydl", "sampon", "toalet"]],
  ["Sladké a slané", ["sladk", "slan", "cokol", "susen", "chips", "bonbon"]],
  ["Trvanlivé a koření", ["trvanliv", "koreni", "testovin", "ryze", "mouk", "konzerv"]],
  ["TIKO", ["mrazen", "tiko", "zmrzl", "mrazak"]],
];
const PRODUCT_STOP = new Set(["platky", "baleni", "cerstvy", "cerstva", "cerstve", "domaci", "klasik", "klasicky", "velky", "velka", "maly", "mala"]);
type ChatIntent = { restock: boolean; discount: boolean; writeoff: boolean; order: boolean; fix: boolean; status: boolean; pct: number | null; cats: Category[]; productIds: string[] };
// Z textu zprávy pozná, co se má udělat a čeho se to týká (konkrétní zboží, kategorie).
const parseChat = (text: string, products: Product[]): ChatIntent => {
  const t = normCz(text);
  const cats = CAT_WORDS.filter(([, ws]) => ws.some((w) => t.includes(w))).map(([c]) => c);
  const productIds = products.filter((p) => normCz(p.name).split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 5 && !PRODUCT_STOP.has(w))
    .some((w) => t.includes(w.slice(0, Math.max(5, w.length - 2))))).map((p) => p.id);
  const m = t.match(/(\d{1,2})\s*(%|procent)/);
  const discount = /zlevn|slev/.test(t);
  // „Prošlé“ samo znamená vyhodit, jen když nejde o slevu („zlevni, je skoro prošlé“).
  const writeoff = /odepi|odeps|vyhod|vyrad/.test(t) || (!discount && /prosl|zkazen|po datu/.test(t));
  const order = /objedn/.test(t);
  const fix = /oprav|nefung|porouch|rozbit|zasekl|servis|nejde (kasa|pokladn|pec|chlaz|vah|dver|tisk)/.test(t);
  const scoped = productIds.length > 0 || cats.length > 0;
  const restock = /dopln|chybi|chybej|prazdn|doslo|dosl[aoy]|dojd|nasklad|vybal|nachystej|upec|upect|napec|vyloz|dodelej/.test(t)
    || (!discount && !writeoff && !order && !fix && scoped && /koukn|podivej|vyres|zarid|postar|res to|mrkni/.test(t));
  const status = !restock && !discount && !writeoff && !order && !fix && /jak to (vypada|jde|je)|stav|vypada|co chybi|co dochazi|vse ok|vsechno ok|je to ok/.test(t);
  return { restock, discount, writeoff, order, fix, status, pct: m ? Number(m[1]) : null, cats, productIds };
};

const WA_CSS = `
.wa { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 0; margin-top: 22px; border: 1px solid #e4e7ec; border-radius: 12px; overflow: hidden; background: #fff; min-height: 620px; }
.wa-side { border-right: 1px solid #e4e7ec; display: flex; flex-direction: column; min-width: 0; background: #fff; }
.wa-side-h { display: flex; align-items: center; gap: 8px; padding: 14px; border-bottom: 1px solid #f2f4f7; }
.wa-side-h h3 { margin: 0; font-size: 17px; flex: 1; }
.wa-new { border: 0; background: #16a34a; color: #fff; border-radius: 8px; padding: 6px 10px; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.wa-pick { border-bottom: 1px solid #f2f4f7; background: #f9fafb; padding: 8px; display: grid; gap: 4px; max-height: 360px; overflow-y: auto; }
.wa-pick button { text-align: left; border: 1px solid #e4e7ec; background: #fff; border-radius: 8px; padding: 6px 10px; font: inherit; font-size: 13px; cursor: pointer; }
.wa-pick button:hover { background: #f0fdf4; border-color: #86efac; }
.wa-list { overflow-y: auto; flex: 1; }
.wa-item { position: relative; display: flex; gap: 10px; align-items: center; padding: 10px 14px; cursor: pointer; border-bottom: 1px solid #f9fafb; }
.wa-item:hover { background: #f9fafb; }
.wa-item.on { background: #f0f2f5; }
.wa-av { width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; color: #fff; flex: 0 0 42px; font-size: 14px; object-fit: cover; position: relative; }
.wa-av i { position: absolute; right: 0; bottom: 0; width: 11px; height: 11px; border-radius: 50%; border: 2px solid #fff; background: #98a2b3; }
.wa-av i.on { background: #22c55e; }
.wa-meta { flex: 1; min-width: 0; }
.wa-meta strong { display: flex; justify-content: space-between; gap: 6px; font-size: 14px; color: #101828; }
.wa-meta strong small { font-weight: 400; color: #98a2b3; font-size: 11px; }
.wa-meta span { display: block; font-size: 12px; color: #667085; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wa-badge { background: #22c55e; color: #fff; border-radius: 999px; font-size: 11px; font-weight: 700; padding: 0 7px; }
.wa-x { position: absolute; right: 8px; top: 8px; border: 0; background: #fff; color: #98a2b3; border-radius: 50%; width: 22px; height: 22px; cursor: pointer; display: none; font-size: 14px; }
.wa-item:hover .wa-x { display: block; }
.wa-x:hover { color: #b42318; background: #fef3f2; }
.wa-chat { display: flex; flex-direction: column; min-width: 0; background: #efeae2; }
.wa-chat-h { display: flex; gap: 10px; align-items: center; padding: 10px 16px; background: #f0f2f5; border-bottom: 1px solid #e4e7ec; }
.wa-chat-h strong { display: block; font-size: 15px; color: #101828; }
.wa-chat-h small { font-size: 12px; color: #667085; }
.wa-msgs { flex: 1; overflow-y: auto; padding: 16px 6%; display: flex; flex-direction: column; gap: 6px; max-height: 520px; }
.wa-b { max-width: 72%; padding: 6px 9px 4px; border-radius: 8px; font-size: 14px; line-height: 1.4; color: #111b21; white-space: pre-wrap; box-shadow: 0 1px .5px rgba(11,20,26,.13); }
.wa-b.me { align-self: flex-end; background: #d9fdd3; border-top-right-radius: 2px; }
.wa-b.them { align-self: flex-start; background: #fff; border-top-left-radius: 2px; }
.wa-b small { display: block; text-align: right; font-size: 10.5px; color: #667781; margin-top: 2px; }
.wa-done { margin-top: 5px; padding-top: 5px; border-top: 1px dashed #d0d5dd; font-size: 12px; color: #067647; }
.wa-typing { align-self: flex-start; background: #fff; border-radius: 8px; padding: 6px 10px; font-size: 13px; color: #667781; font-style: italic; }
.wa-empty { margin: auto; text-align: center; color: #667781; font-size: 14px; max-width: 360px; background: rgba(255,255,255,.7); border-radius: 10px; padding: 16px; }
.wa-in { display: flex; gap: 8px; padding: 10px 14px; background: #f0f2f5; align-items: flex-end; }
.wa-in textarea { flex: 1; resize: none; border: 0; border-radius: 8px; padding: 9px 12px; font: inherit; font-size: 14px; min-height: 40px; max-height: 120px; }
.wa-in button { border: 0; background: #16a34a; color: #fff; border-radius: 50%; width: 42px; height: 42px; font-size: 18px; cursor: pointer; }
.wa-in button:disabled { background: #98a2b3; cursor: default; }
.wa-topics { display: flex; gap: 6px; flex-wrap: wrap; padding: 6px 14px 0; background: #f0f2f5; }
.wa-topics button { border: 1px solid #d0d5dd; background: #fff; border-radius: 999px; padding: 3px 10px; font: inherit; font-size: 12px; cursor: pointer; }
.wa-topics button.on { background: #d9fdd3; border-color: #86efac; }
.wa-hint { font-size: 12px; color: #667781; padding: 6px 16px 10px; background: #f0f2f5; }
@media (max-width: 860px) { .wa { grid-template-columns: 1fr; } .wa-side { max-height: 260px; } }
`;
const WA_COLORS = ["#0f766e", "#7c3aed", "#b45309", "#1d4ed8", "#be123c", "#047857", "#4338ca"];

function WhatsAppPage({ contacts, onDutyOf, list, chats, pending, seen, bossMsgs, bossPending, bossUnread, onSendBoss, onSend, onAdd, onRemove, onOpen, stamp, aiStatus }: {
  aiStatus: string | null;
  contacts: ChatContact[];
  onDutyOf: (id: string) => boolean;
  list: string[];
  chats: Record<string, ChatMsg[]>;
  pending: ChatPending[];
  seen: Record<string, number>;
  bossMsgs: BossMsg[];
  bossPending: BossPending[];
  bossUnread: number;
  onSendBoss: (text: string, topic?: string) => void;
  onSend: (contactId: string, text: string) => void;
  onAdd: (contactId: string) => void;
  onRemove: (contactId: string) => void;
  onOpen: (contactId: string) => void;
  stamp: string;
}) {
  const [open, setOpen] = useState<string>(BOSS_CHAT);
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState("");
  const [text, setText] = useState("");
  const [topic, setTopic] = useState<string | undefined>(undefined);
  const box = useRef<HTMLDivElement | null>(null);
  const byId = new Map(contacts.map((c) => [c.id, c]));
  // Vedení (Lenka + vedoucí) je v seznamu napevno, zaměstnance a brigádníky si přidáváš přes +.
  const leads = contacts.filter((c) => c.kind === "lead");
  const shown = list.filter((id) => byId.get(id)?.kind === "emp");
  const emps = contacts.filter((c) => c.kind === "emp" && normCz(c.name).includes(normCz(q.trim())));
  const msgsOf = (id: string) => chats[id] ?? [];
  const last = (id: string) => { const m = msgsOf(id); return m[m.length - 1]; };
  const unreadOf = (id: string) => msgsOf(id).filter((m) => m.from === "them" && m.ms > (seen[id] ?? 0)).length;
  const isBoss = open === BOSS_CHAT;
  const cur = byId.get(open);
  const curMsgs = isBoss ? bossMsgs.map((m) => ({ id: m.id, from: m.from === "me" ? "me" as const : "them" as const, text: m.text, stamp: m.stamp, ms: m.ms, topic: m.topic, done: undefined as string[] | undefined })) : msgsOf(open).map((m) => ({ ...m, topic: undefined as string | undefined }));
  const typing = isBoss ? bossPending.length > 0 : pending.some((p) => p.contactId === open);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [open, curMsgs.length, typing]);
  useEffect(() => { onOpen(open); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open, curMsgs.length]);
  const colorOf = (id: string) => WA_COLORS[Math.abs([...id].reduce((n, ch) => n + ch.charCodeAt(0), 0)) % WA_COLORS.length];
  const send = () => {
    const v = text.trim();
    if (!v) return;
    if (isBoss) onSendBoss(v, topic); else onSend(open, v);
    setText("");
    setTopic(undefined);
  };
  const avatar = (id: string) => id === BOSS_CHAT
    ? <img className="wa-av" src={BOSS_PHOTO} alt="" />
    : <div className="wa-av" style={{ background: colorOf(id) }}>{initials(byId.get(id)?.name ?? "?")}<i className={onDutyOf(id) ? "on" : ""} /></div>;
  const timeOf = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" }) : "");
  const lastBoss = bossMsgs[bossMsgs.length - 1];

  return (
    <div className="wa">
      <style>{WA_CSS}</style>
      <aside className="wa-side">
        <div className="wa-side-h">
          <h3>Chaty</h3>
          <button className="wa-new" onClick={() => { setPicking(!picking); setQ(""); }}>{picking ? "Zavřít" : "+ Nová zpráva"}</button>
        </div>
        {picking && (
          <div className="wa-pick">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hledat zaměstnance…" autoFocus
              style={{ font: "inherit", fontSize: 13, border: "1px solid #d0d5dd", borderRadius: 8, padding: "6px 10px" }} />
            {[["Kmenoví zaměstnanci (HPP)", emps.filter((c) => !c.brig)], ["Brigádníci (DPP, DPČ)", emps.filter((c) => c.brig)]].map(([title, l]) => (
              <div key={title as string} style={{ display: "grid", gap: 4 }}>
                <small style={{ color: "#667085", padding: "4px 4px 0", fontWeight: 700 }}>{title as string}</small>
                {(l as ChatContact[]).length === 0 && <small style={{ color: "#98a2b3", padding: "0 4px" }}>nikdo</small>}
                {(l as ChatContact[]).map((c) => (
                  <button key={c.id} onClick={() => { onAdd(c.id); setOpen(c.id); setPicking(false); setQ(""); }}>
                    <strong>{c.name}</strong> <small style={{ color: "#667085" }}>· {c.about.replace("Pozice: ", "")}{onDutyOf(c.id) ? " · 🟢 na směně" : ""}</small>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
        <div className="wa-list">
          <div className={`wa-item ${isBoss ? "on" : ""}`} onClick={() => setOpen(BOSS_CHAT)}>
            {avatar(BOSS_CHAT)}
            <div className="wa-meta">
              <strong>{BOSS_NAME} <small>{timeOf(lastBoss?.ms)}</small></strong>
              <span>{lastBoss ? `${lastBoss.from === "me" ? "Ty: " : ""}${lastBoss.text}` : BOSS_ROLE}</span>
            </div>
            {bossUnread > 0 && <span className="wa-badge">{bossUnread}</span>}
          </div>
          <div style={{ padding: "8px 14px 4px", fontSize: 11, fontWeight: 700, color: "#667085", textTransform: "uppercase", letterSpacing: ".04em" }}>Vedení</div>
          {leads.map((c) => {
            const l = last(c.id);
            const u = unreadOf(c.id);
            return (
              <div key={c.id} className={`wa-item ${open === c.id ? "on" : ""}`} onClick={() => setOpen(c.id)}>
                {avatar(c.id)}
                <div className="wa-meta">
                  <strong>{c.name} <small>{timeOf(l?.ms)}</small></strong>
                  <span>{l ? `${l.from === "me" ? "Ty: " : ""}${l.text}` : c.role}</span>
                </div>
                {u > 0 && <span className="wa-badge">{u}</span>}
              </div>
            );
          })}
          {shown.length > 0 && <div style={{ padding: "8px 14px 4px", fontSize: 11, fontWeight: 700, color: "#667085", textTransform: "uppercase", letterSpacing: ".04em" }}>Zaměstnanci</div>}
          {shown.map((id) => {
            const c = byId.get(id) as ChatContact;
            const l = last(id);
            const u = unreadOf(id);
            return (
              <div key={id} className={`wa-item ${open === id ? "on" : ""}`} onClick={() => setOpen(id)}>
                {avatar(id)}
                <div className="wa-meta">
                  <strong>{c.name} <small>{timeOf(l?.ms)}</small></strong>
                  <span>{l ? `${l.from === "me" ? "Ty: " : ""}${l.text}` : c.role}</span>
                </div>
                {u > 0 && <span className="wa-badge">{u}</span>}
                <button className="wa-x" title="Odebrat z rychlého výběru (zpráv se nic nestane)"
                  onClick={(ev) => { ev.stopPropagation(); onRemove(id); if (open === id) setOpen(BOSS_CHAT); }}>×</button>
              </div>
            );
          })}
          {shown.length === 0 && <div style={{ padding: 14, fontSize: 13, color: "#667085" }}>Přes „+ Nová zpráva“ si přidej kteréhokoli zaměstnance nebo brigádníka.</div>}
        </div>
      </aside>

      <section className="wa-chat">
        <div className="wa-chat-h">
          {avatar(open)}
          <div>
            <strong>{isBoss ? BOSS_NAME : cur?.name}</strong>
            <small>{isBoss ? `${BOSS_ROLE} · odpovídá do minuty` : `${cur?.role} · ${onDutyOf(open) ? "🟢 na směně – hned to vyřeší" : "není v práci – odpoví později"}`}</small>
          </div>
        </div>
        {!isBoss && aiStatus && (
          <div style={{ background: "#fffaeb", borderBottom: "1px solid #fedf89", color: "#93370d", fontSize: 12, padding: "6px 16px" }}>
            ⚠ AI teď neodpovídá: {aiStatus} Úkoly (doplnit, zlevnit, vyhodit, objednat) se i tak provedou.
          </div>
        )}
        <div className="wa-msgs" ref={box}>
          {curMsgs.length === 0 && (
            <div className="wa-empty">
              {isBoss
                ? "Napiš Tomášovi – hlas problémy na prodejně, žádej o schválení nebo pomoc s lidmi."
                : cur?.kind === "emp"
                  ? `Napiš ${cur?.name.split(" ")[0]} třeba „Doplň mléko“, „Upeč rohlíky“, „Zlevni jogurty o 30 %“ nebo „Vyhoď prošlé banány“. Když je na směně, udělá to sám(a).`
                  : `Napiš ${cur?.name.split(" ")[0]} třeba „Koukám, že chybí zboží u masa“, „Zlevni jogurty o 40 %“, „Vyhoď prošlé pečivo“ nebo „Objednej mléko“. Když je na směně, sám to převezme a zařídí.`}
            </div>
          )}
          {curMsgs.map((m) => (
            <div key={m.id} className={`wa-b ${m.from}`}>
              {m.topic && <b style={{ display: "block", fontSize: 11, color: "#16a34a" }}>{m.topic}</b>}
              {m.text}
              {m.done && m.done.length > 0 && <div className="wa-done">✓ {m.done.join(" · ")}</div>}
              <small>{m.stamp ? m.stamp.split(" · ").pop() : timeOf(m.ms)}{m.from === "me" ? " ✓✓" : ""}</small>
            </div>
          ))}
          {typing && <div className="wa-typing">{isBoss ? BOSS_NAME : cur?.name.split(" ")[0]} píše…</div>}
        </div>
        {isBoss && (
          <div className="wa-topics">
            {BOSS_TOPICS.map((tp) => (
              <button key={tp.key} className={topic === tp.key ? "on" : ""} onClick={() => { setTopic(tp.key); if (!text.trim()) setText(tp.text); }}>{tp.icon} {tp.key}</button>
            ))}
          </div>
        )}
        <div className="wa-in">
          <textarea value={text} rows={1} placeholder="Napiš zprávu" onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
          <button onClick={send} disabled={!text.trim()} title="Odeslat">➤</button>
        </div>
        <div className="wa-hint">Enter = odeslat · Shift+Enter = nový řádek · {stamp}</div>
      </section>
    </div>
  );
}

/* ---------- Docházka: časová osa dne a korektury ---------- */
const TL_NAME_W = 230;
const TL_STEP = 15; // časy se posouvají po 15 minutách
const isTime = (v: string) => /^\d\d:\d\d$/.test(v);

function AttendancePage({ view, day, nowMin, employees, leaves, loans, planOf, onSetTime, fixes, onResolveFix, dateOf, onOpenPlan, onOpenMails }: {
  view: "line" | "fix";
  day: number;
  nowMin: number;
  employees: Employee[];
  leaves: LeaveRequest[];
  loans: Loan[];
  planOf: (d: number) => Shift[];
  onSetTime: (d: number, shiftId: string, employeeId: string, from: string | null, to: string | null, scope: "day" | "template") => void;
  fixes: AttFix[];
  onResolveFix: (id: string, from: string, to: string, pause: number) => void;
  dateOf: (d: number) => string;
  onOpenPlan: () => void;
  onOpenMails: () => void;
}) {
  const tab = view;
  const [sel, setSel] = useState(day);
  const [first, setFirst] = useState(day);
  const [picked, setPicked] = useState<string | null>(null); // `${shiftId}|${employeeId}`
  const [scope, setScope] = useState<"day" | "template">("day");
  const [drag, setDrag] = useState<{ key: string; from: number; to: number } | null>(null);
  const [edits, setEdits] = useState<Record<string, { from: string; to: string; pause: number }>>({});
  const dragRef = useRef<{ key: string; mode: "move" | "start" | "end"; x: number; w: number; from: number; to: number; curFrom: number; curTo: number; shiftId: string; employeeId: string; moved: boolean } | null>(null);
  const justDragged = useRef(false);

  const selDay = Math.max(sel, day);
  const firstDay = Math.max(first, day);
  const staffOf = (d: number) => (d === day ? employees : expectedForDay(employees, leaves, d, loans));
  const shifts = planOf(selDay);
  const staff = staffOf(selDay);
  const byId = new Map(staff.map((e) => [e.id, e]));
  const openFixes = fixes.filter((f) => f.state === "Čeká").sort((a, b) => a.day - b.day);
  const doneFixes = fixes.filter((f) => f.state === "Opraveno").slice(0, 12);

  // Osa: od nejdřívějšího začátku po nejpozdější konec (nejméně 5:00–22:00). Směna přes půlnoc se kreslí do 24:00.
  const endMin = (start: string, end: string) => { const a = toMin(start), b = toMin(end); return b <= a ? 1440 : b; };
  const allTimes = shifts.flatMap((s) => [{ start: s.start, end: s.end }, ...s.members.map((x) => memberTimes(s, x))]);
  const axis0 = Math.floor(Math.min(5 * 60, ...allTimes.map((t) => toMin(t.start))) / 60) * 60;
  const axis1 = Math.min(1440, Math.ceil(Math.max(22 * 60, ...allTimes.map((t) => endMin(t.start, t.end))) / 60) * 60);
  const total = Math.max(60, axis1 - axis0);
  const hours = Math.round(total / 60);
  const pct = (m: number) => `${((Math.max(axis0, Math.min(axis1, m)) - axis0) / total) * 100}%`;
  const wide = (a: number, b: number) => `${((Math.min(axis1, b) - Math.max(axis0, a)) / total) * 100}%`;
  const grid = { backgroundImage: "linear-gradient(to right, #edf0f4 1px, transparent 1px)", backgroundSize: `calc(100% / ${hours}) 100%` };

  const commit = (shiftId: string, employeeId: string, from: number, to: number) =>
    onSetTime(selDay, shiftId, employeeId, minToTime(from), minToTime(to), scope);
  const startDrag = (ev: React.PointerEvent, mode: "move" | "start" | "end", s: Shift, x: Member) => {
    const el = ev.currentTarget as HTMLElement;
    const track = el.closest("[data-track]") as HTMLElement | null;
    if (!track) return;
    if (mode !== "move") ev.stopPropagation();
    const t = memberTimes(s, x);
    const from = toMin(t.start), to = endMin(t.start, t.end);
    dragRef.current = { key: `${s.id}|${x.employeeId}`, mode, x: ev.clientX, w: Math.max(1, track.getBoundingClientRect().width), from, to, curFrom: from, curTo: to, shiftId: s.id, employeeId: x.employeeId, moved: false };
    try { el.setPointerCapture(ev.pointerId); } catch { /* starší prohlížeč */ }
  };
  const moveDrag = (ev: React.PointerEvent) => {
    const g = dragRef.current;
    if (!g) return;
    const delta = Math.round((((ev.clientX - g.x) / g.w) * total) / TL_STEP) * TL_STEP;
    if (!delta && !g.moved) return;
    g.moved = true;
    let from = g.from, to = g.to;
    if (g.mode === "move") { const dd = Math.max(-g.from, Math.min(1440 - g.to, delta)); from += dd; to += dd; }
    else if (g.mode === "start") from = Math.max(0, Math.min(g.to - 60, g.from + delta));
    else to = Math.min(1440, Math.max(g.from + 60, g.to + delta));
    g.curFrom = from; g.curTo = to;
    setDrag({ key: g.key, from, to });
  };
  const endDrag = () => {
    const g = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!g || !g.moved) return;
    justDragged.current = true;
    window.setTimeout(() => { justDragged.current = false; }, 80);
    if (g.curFrom !== g.from || g.curTo !== g.to) commit(g.shiftId, g.employeeId, g.curFrom, g.curTo);
    setPicked(g.key);
  };

  const dayStrip = Array.from({ length: 8 }, (_, i) => firstDay + i).map((d) => {
    const st = staffOf(d);
    const miss = planOf(d).reduce((n, s) => n + coverageOf(s.members, st, needsOf(s)).missing.reduce((a, m) => a + m.count, 0), 0);
    return { d, miss };
  });
  const hourCells = Array.from({ length: hours }, (_, i) => {
    const min = axis0 + i * 60 + 30;
    const on = shiftsAtMin(shifts, min);
    const c = coverageOf(on.flatMap((s) => s.members), staff, sumNeeds(on.filter((s) => shiftCovers(s, min))));
    return { h: (axis0 / 60 + i) % 24, n: c.present, short: c.missing.length > 0, need: c.totalNeed };
  });

  // Přesahy: kdo má vlastní čas mimo svou směnu, ukáže se po tu dobu i u směny, do které zasahuje.
  type Spill = { x: Member; e: Employee; home: Shift; a: number; b: number; after: boolean };
  const spills: Record<string, Spill[]> = {};
  shifts.forEach((home) => home.members.forEach((x) => {
    const e = byId.get(x.employeeId);
    if (!e || !(isPresent(e) || e.status === "Školení")) return;
    const live = drag && drag.key === `${home.id}|${x.employeeId}` ? drag : null;
    if (!hasOwnTime(x) && !live) return;
    const t = memberTimes(home, x);
    const from = live ? live.from : toMin(t.start);
    const to = live ? live.to : endMin(t.start, t.end);
    const hs = toMin(home.start), he = endMin(home.start, home.end);
    const segs: { a: number; b: number; after: boolean }[] = [];
    if (from < hs) segs.push({ a: from, b: Math.min(to, hs), after: false });
    if (to > he) segs.push({ a: Math.max(from, he), b: to, after: true });
    segs.forEach((g) => {
      // Cílová směna = ta, do které přesah zasahuje nejvíc; při shodě ta, která na domovskou směnu navazuje nejtěsněji.
      let best: { s: Shift; o: number; dist: number; a: number; b: number } | null = null;
      shifts.forEach((tg) => {
        if (tg.id === home.id || tg.members.some((m) => m.employeeId === x.employeeId)) return;
        const ts = toMin(tg.start), te = endMin(tg.start, tg.end);
        const a = Math.max(g.a, ts), b = Math.min(g.b, te);
        if (b - a <= 0) return;
        const dist = g.after ? Math.abs(ts - he) : Math.abs(te - hs);
        if (!best || b - a > best.o || (b - a === best.o && dist < best.dist)) best = { s: tg, o: b - a, dist, a, b };
      });
      const hit = best as { s: Shift; o: number; dist: number; a: number; b: number } | null;
      if (hit) (spills[hit.s.id] ??= []).push({ x, e, home, a: hit.a, b: hit.b, after: g.after });
    });
  }));

  return (
    <div>
      {tab === "line" && (
        <>
          <div className="panel subpage-panel" style={{ padding: 12, display: "flex", gap: 8, alignItems: "stretch" }}>
            <button className="speed-button" aria-label="Předchozí dny" disabled={firstDay <= day} onClick={() => setFirst(Math.max(day, firstDay - 7))}>‹</button>
            <div style={{ flex: 1, minWidth: 0, overflowX: "auto" }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(8, minmax(0, 1fr))", gap: 8, minWidth: 760 }}>
                {dayStrip.map(({ d, miss }) => (
                  <button key={d} aria-pressed={d === selDay} onClick={() => { setSel(d); setPicked(null); }} style={{
                    textAlign: "left", padding: "8px 12px", borderRadius: 8, cursor: "pointer", font: "inherit",
                    border: d === selDay ? "2px solid #2463eb" : "1px solid #e5e9ef", background: d === selDay ? "#f1f6ff" : "#fff",
                  }}>
                    <strong style={{ display: "block", fontSize: 13, color: d === selDay ? "#1a3a8a" : "#182230" }}>{d === day ? "Dnes · " : ""}{DAY_SHORT[weekdayIndex(d)].toLowerCase()} {dateOf(d)}{seasonOf(d) ? <span title={`${seasonOf(d)!.name} – ${seasonOf(d)!.closed ? "zavřeno" : pctText(seasonOf(d)!.demand)}`}> {seasonOf(d)!.icon}</span> : null}</strong>
                    <span style={{ fontSize: 12, fontWeight: miss ? 700 : 400, color: miss ? "#9a3412" : "#16743a" }}>{miss ? `chybí ${miss}` : "obsazeno"}</span>
                  </button>
                ))}
              </div>
            </div>
            <button className="speed-button" aria-label="Další dny" onClick={() => setFirst(firstDay + 7)}>›</button>
          </div>

          <section className="panel subpage-panel">
            <div className="panel-heading">
              <div>
                <h2>{weekdayOf(selDay)} {dateOf(selDay)} <span style={{ color: "#667085", fontWeight: 400, fontSize: 14 }}>· {new Set(shifts.flatMap((s) => s.members.map((x) => x.employeeId))).size} lidí na směnách</span></h2>
                <p>Pruh posuneš tažením, konce natáhneš. Čas se mění po {TL_STEP} minutách a počítá se do docházky, hodin i mezd. Čárkovaný obrys je původní čas směny. Kdo přesahuje do jiné směny, ukáže se po tu dobu i u ní (šrafovaně).</p>
              </div>
              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#344054" }}>Změna platí pro
                <select value={scope} onChange={(e) => setScope(e.target.value === "template" ? "template" : "day")} style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #d0d5dd", fontSize: 13 }}>
                  <option value="day">jen {dateOf(selDay)}</option>
                  <option value="template">šablonu a všechny další dny</option>
                </select>
              </label>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: 12, color: "#475467", marginBottom: 10 }}>
              {([["#dbe7ff", "1px solid #2463eb", "HPP"], ["#c9f0e4", "1px solid #0b7a66", "DPČ"], ["#e9e3ff", "1px solid #5b3fd1", "DPP"], ["transparent", "1px dashed #667085", "původní čas směny"], ["repeating-linear-gradient(135deg, #dbe7ff, #dbe7ff 4px, #fff 4px, #fff 7px)", "1px dashed #2463eb", "přesah z jiné směny"], ["#f2f4f7", "1px solid #98a2b3", "nepřítomen"]] as const).map(([bg, border, text]) => (
                <span key={text} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span aria-hidden="true" style={{ width: 18, height: 12, borderRadius: 3, background: bg, border }} />{text}</span>
              ))}
              {selDay === day && <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span aria-hidden="true" style={{ width: 2, height: 14, background: "#c2410c" }} />teď</span>}
            </div>

            {shifts.length === 0 && <div className="empty-employees">Na tento den není žádná směna. Nastav ji v Plánu směn.</div>}
            {shifts.length > 0 && (
              <div style={{ overflowX: "auto" }}>
                <div style={{ minWidth: 980, position: "relative" }}>
                  {selDay === day && nowMin >= axis0 && nowMin <= axis1 && (
                    <div aria-hidden="true" style={{ position: "absolute", top: 0, bottom: 0, left: `calc(${TL_NAME_W}px + (100% - ${TL_NAME_W}px) * ${(nowMin - axis0) / total})`, width: 2, background: "#c2410c", zIndex: 3 }} />
                  )}
                  <div style={{ display: "grid", gridTemplateColumns: `${TL_NAME_W}px minmax(0, 1fr)`, alignItems: "end", borderBottom: "1px solid #d5dce5", paddingBottom: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".4px", color: "#5b6676", paddingLeft: 8 }}>ZAMĚSTNANEC</span>
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(${hours}, minmax(0, 1fr))`, fontSize: 11, fontWeight: 700, color: "#5b6676" }}>
                      {hourCells.map((c, i) => <span key={i}>{c.h}{i === 0 ? ":00" : ""}</span>)}
                    </div>
                  </div>

                  {shifts.flatMap((s) => {
                    const cov = coverageOf(s.members, staff, needsOf(s));
                    const out = [
                      <div key={s.id} style={{ display: "grid", gridTemplateColumns: `${TL_NAME_W}px minmax(0, 1fr)`, alignItems: "center", background: "#f8fafc", borderBottom: "1px solid #edf0f4", padding: "8px 0 8px 8px" }}>
                        <strong style={{ fontSize: 13 }}>{s.name} <span style={{ fontWeight: 400, color: "#5b6676" }}>{s.start}–{s.end}</span></strong>
                        <span style={{ fontSize: 12, fontWeight: 700, color: cov.missing.length ? "#9a3412" : "#16743a" }}>
                          {cov.present}/{cov.totalNeed}{cov.missing.length ? ` · chybí ${missingText(cov)}` : " · obsazeno"}
                          {(spills[s.id]?.length ?? 0) > 0 && <span style={{ fontWeight: 600, color: "#475467" }}> · +{spills[s.id].length} přesah z jiné směny</span>}
                        </span>
                      </div>,
                    ];
                    if (s.members.length === 0) {
                      out.push(
                        <div key={`${s.id}-empty`} style={{ display: "grid", gridTemplateColumns: `${TL_NAME_W}px minmax(0, 1fr)`, alignItems: "center", borderBottom: "1px solid #edf0f4" }}>
                          <div style={{ padding: "6px 8px" }}><strong style={{ display: "block", fontSize: 13, color: "#9a3412" }}>Neobsazeno</strong><span style={{ fontSize: 12, color: "#5b6676" }}>nikdo není ve směně</span></div>
                          <div style={{ position: "relative", height: 44, ...grid }}>
                            <button onClick={() => onOpenPlan()} style={{ position: "absolute", left: pct(toMin(s.start)), width: wide(toMin(s.start), endMin(s.start, s.end)), top: 7, height: 30, boxSizing: "border-box", border: "1px dashed #c2410c", borderRadius: 6, background: "#fff7ed", color: "#9a3412", fontSize: 12, fontWeight: 700, cursor: "pointer", font: "inherit" }}>
                              <span style={{ fontSize: 12, fontWeight: 700 }}>+ Obsadit v plánu (Karty)</span>
                            </button>
                          </div>
                        </div>,
                      );
                    }
                    s.members.forEach((x) => {
                      const e = byId.get(x.employeeId);
                      if (!e) return;
                      const key = `${s.id}|${x.employeeId}`;
                      const t = memberTimes(s, x);
                      const live = drag && drag.key === key ? drag : null;
                      const from = live ? live.from : toMin(t.start);
                      const to = live ? live.to : endMin(t.start, t.end);
                      const own = hasOwnTime(x) || !!live;
                      const here = isPresent(e) || e.status === "Školení";
                      const rest = here ? restIssueFor(x.employeeId, selDay, s, planOf, dateOf) : null;
                      const late = rest ? lateStartFor(x.employeeId, selDay, s, planOf) : null;
                      const on = picked === key;
                      const col = e.contract === "DPČ" ? { bg: "#c9f0e4", bd: "#0b7a66", fg: "#07483c" } : e.contract === "DPP" ? { bg: "#e9e3ff", bd: "#5b3fd1", fg: "#3b2596" } : { bg: "#dbe7ff", bd: "#2463eb", fg: "#1a3a8a" };
                      const hrs = Math.round(((to - from) / 60) * 100) / 100;
                      const label = `${e.name}, ${minToTime(from)}–${minToTime(to)}, ${hrs} h${own ? ", upravený čas" : ""}`;
                      out.push(
                        <div key={key} style={{ display: "grid", gridTemplateColumns: `${TL_NAME_W}px minmax(0, 1fr)`, alignItems: "center", borderBottom: "1px solid #edf0f4", background: on ? "#f1f6ff" : undefined }}>
                          <div style={{ padding: "6px 8px", boxShadow: on ? "inset 3px 0 0 #2463eb" : undefined, opacity: here ? 1 : 0.7 }}>
                            <strong style={{ display: "block", fontSize: 13 }}>{e.name}</strong>
                            <span style={{ fontSize: 12, color: "#5b6676" }}>{e.contract} · {x.position}{here ? "" : ` · ${e.status.toLowerCase()}`}</span>
                            {rest && <small style={{ display: "block", color: "#b42318", fontWeight: 700 }} title={`Nesmí: ${rest}`}>⚠ krátký odpočinek{late ? ` – stačí příchod v ${late}` : ""}</small>}
                          </div>
                          <div data-track="1" style={{ position: "relative", height: 44, ...grid }}>
                            {own && <div aria-hidden="true" style={{ position: "absolute", left: pct(toMin(s.start)), width: wide(toMin(s.start), endMin(s.start, s.end)), top: 7, height: 30, boxSizing: "border-box", border: "1px dashed #667085", borderRadius: 6 }} />}
                            {here ? (
                              <button aria-pressed={on} aria-label={label} title={`${label} – tažením posuneš, kliknutím upravíš přesně`}
                                onPointerDown={(ev) => startDrag(ev, "move", s, x)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
                                onClick={() => { if (justDragged.current) { justDragged.current = false; return; } setPicked(on ? null : key); }}
                                style={{
                                  position: "absolute", left: pct(from), width: wide(from, to), top: on ? 5 : 7, height: on ? 34 : 30, boxSizing: "border-box", padding: 0, touchAction: "none",
                                  border: on ? "2px solid #1749bd" : `1px solid ${col.bd}`, borderRadius: 6, background: on ? "#2463eb" : col.bg, color: on ? "#fff" : col.fg,
                                  display: "flex", alignItems: "center", justifyContent: "space-between", cursor: live ? "grabbing" : "grab", overflow: "hidden", font: "inherit",
                                  boxShadow: on ? "0 3px 10px rgba(23,73,189,.3)" : undefined,
                                }}>
                                <span onPointerDown={(ev) => startDrag(ev, "start", s, x)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} title="Natáhnout začátek"
                                  style={{ alignSelf: "stretch", display: "flex", alignItems: "center", gap: 5, padding: "0 6px", cursor: "ew-resize", fontSize: 12, fontWeight: 700, touchAction: "none" }}>
                                  <i aria-hidden="true" style={{ width: 4, height: 16, borderRadius: 2, background: "currentColor", opacity: 0.6 }} />{minToTime(from)}
                                </span>
                                <span style={{ fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>{hrs} h{own ? " · upraveno" : ""}</span>
                                <span onPointerDown={(ev) => startDrag(ev, "end", s, x)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} title="Natáhnout konec"
                                  style={{ alignSelf: "stretch", display: "flex", alignItems: "center", gap: 5, padding: "0 6px", cursor: "ew-resize", fontSize: 12, fontWeight: 700, touchAction: "none" }}>
                                  {minToTime(to)}<i aria-hidden="true" style={{ width: 4, height: 16, borderRadius: 2, background: "currentColor", opacity: 0.6 }} />
                                </span>
                              </button>
                            ) : (
                              <div title={`${e.name} – ${e.status.toLowerCase()}`} style={{ position: "absolute", left: pct(from), width: wide(from, to), top: 7, height: 30, boxSizing: "border-box", border: "1px solid #98a2b3", borderRadius: 6, background: "#f2f4f7", color: "#475467", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700 }}>
                                {e.status.toLowerCase()}
                              </div>
                            )}
                          </div>
                        </div>,
                      );
                      if (on && here) {
                        const outside = from < toMin(s.start) || to > endMin(s.start, s.end);
                        const nudge = (dd: number) => { const d2 = Math.max(-from, Math.min(1440 - to, dd)); if (d2) commit(s.id, x.employeeId, from + d2, to + d2); };
                        out.push(
                          <div key={`${key}-edit`} style={{ position: "relative", zIndex: 4, display: "flex", flexWrap: "wrap", gap: "12px 18px", alignItems: "flex-end", background: "#f1f6ff", borderTop: "1px solid #c7d7f7", borderBottom: "1px solid #c7d7f7", padding: "12px 14px 14px" }}>
                            <div style={{ minWidth: 150 }}>
                              <strong style={{ display: "block", fontSize: 13, color: "#1a3a8a" }}>{e.name}</strong>
                              <span style={{ fontSize: 12, color: "#475467" }}>směna {s.name} je {s.start}–{s.end}</span>
                            </div>
                            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700, color: "#344054" }}>Od
                              <input type="time" step={TL_STEP * 60} value={minToTime(from)} onChange={(ev) => { const v = ev.target.value; if (isTime(v) && toMin(v) < to) commit(s.id, x.employeeId, toMin(v), to); }} style={{ minHeight: 38, padding: "0 10px", border: "1px solid #b6c2d2", borderRadius: 8, font: "inherit" }} />
                            </label>
                            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700, color: "#344054" }}>Do
                              <input type="time" step={TL_STEP * 60} value={minToTime(to)} onChange={(ev) => { const v = ev.target.value; if (isTime(v) && toMin(v) > from) commit(s.id, x.employeeId, from, toMin(v)); }} style={{ minHeight: 38, padding: "0 10px", border: "1px solid #b6c2d2", borderRadius: 8, font: "inherit" }} />
                            </label>
                            <div role="group" aria-label="Posunout celý čas" style={{ display: "flex", gap: 6 }}>
                              <button className="skip-button" onClick={() => nudge(-30)}>− 30 min</button>
                              <button className="skip-button" onClick={() => nudge(30)}>+ 30 min</button>
                            </div>
                            <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
                              {hasOwnTime(x) && <button className="skip-button" onClick={() => onSetTime(selDay, s.id, x.employeeId, null, null, scope)}>Vrátit na {s.start}–{s.end}</button>}
                              <button className="start-button" onClick={() => setPicked(null)}>Hotovo</button>
                            </div>
                            {rest && (
                              <p style={{ flexBasis: "100%", margin: 0, fontSize: 12, color: "#b42318", fontWeight: 700, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                                Nesmí: {rest}.
                                {late && toMin(late) < to && <button className="start-button" onClick={() => commit(s.id, x.employeeId, toMin(late), to)}>Přijde později – od {late}</button>}
                              </p>
                            )}
                            {(hrs > SHIFT_NORM || outside) && (
                              <p style={{ flexBasis: "100%", margin: 0, fontSize: 12, color: "#9a3412", fontWeight: 700 }}>
                                {hrs > SHIFT_NORM ? `Pozor: ${hrs} h je přes ${SHIFT_NORM} h – přesčas. ` : ""}
                                {outside ? `Část času je mimo směnu ${s.name} (${s.start}–${s.end}).` : ""}
                              </p>
                            )}
                          </div>,
                        );
                      }
                    });
                    (spills[s.id] ?? []).forEach((g) => {
                      const homeKey = `${g.home.id}|${g.x.employeeId}`;
                      const col = g.e.contract === "DPČ" ? { bg: "#c9f0e4", bd: "#0b7a66", fg: "#07483c" } : g.e.contract === "DPP" ? { bg: "#e9e3ff", bd: "#5b3fd1", fg: "#3b2596" } : { bg: "#dbe7ff", bd: "#2463eb", fg: "#1a3a8a" };
                      const when = g.after ? `do ${minToTime(g.b)}` : `od ${minToTime(g.a)}`;
                      const label = `${g.e.name} – přesah ze směny ${g.home.name}, ${minToTime(g.a)}–${minToTime(g.b)}`;
                      out.push(
                        <div key={`${s.id}-spill-${homeKey}-${g.after ? "b" : "a"}`} style={{ display: "grid", gridTemplateColumns: `${TL_NAME_W}px minmax(0, 1fr)`, alignItems: "center", borderBottom: "1px solid #edf0f4", background: "#fcfcfd" }}>
                          <div style={{ padding: "6px 8px" }}>
                            <strong style={{ display: "block", fontSize: 13, color: "#344054" }}>{g.e.name}</strong>
                            <span style={{ fontSize: 12, color: "#5b6676" }}>{g.e.contract} · {g.x.position} · <b style={{ color: "#9a3412" }}>z {g.home.name} {when}</b></span>
                          </div>
                          <div style={{ position: "relative", height: 44, ...grid }}>
                            <button aria-label={label} title={`${label} – čas upravíš u směny ${g.home.name}`} onClick={() => setPicked(homeKey)}
                              style={{
                                position: "absolute", left: pct(g.a), width: wide(g.a, g.b), top: 7, height: 30, boxSizing: "border-box", padding: "0 6px",
                                border: `1px dashed ${col.bd}`, borderRadius: 6, color: col.fg, cursor: "pointer", overflow: "hidden", font: "inherit",
                                background: `repeating-linear-gradient(135deg, ${col.bg}, ${col.bg} 6px, #fff 6px, #fff 10px)`,
                                display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap",
                              }}>
                              {minToTime(g.a)}–{minToTime(g.b)}
                            </button>
                          </div>
                        </div>,
                      );
                    });
                    return out;
                  })}

                  <div style={{ display: "grid", gridTemplateColumns: `${TL_NAME_W}px minmax(0, 1fr)`, alignItems: "center", paddingTop: 10, borderTop: "1px solid #d5dce5" }}>
                    <div style={{ padding: "0 8px" }}><strong style={{ display: "block", fontSize: 13 }}>Lidí v prodejně</strong><span style={{ fontSize: 12, color: "#5b6676" }}>po hodinách · oranžově, když někdo chybí</span></div>
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(${hours}, minmax(0, 1fr))`, gap: 2, textAlign: "center", fontSize: 12, fontWeight: 700 }}>
                      {hourCells.map((c, i) => (
                        <span key={i} title={`${c.h}:00–${(c.h + 1) % 24}:00 · přítomno ${c.n}${c.need ? ` z ${c.need}` : ""}`} style={{ padding: "8px 0", borderRadius: 4, background: c.n === 0 ? "transparent" : c.short ? "#ffedd5" : "#d3f0dc", color: c.short ? "#7c2d12" : "#14532d" }}>{c.n || ""}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {tab === "fix" && (
        <>
          <section className="panel subpage-panel" style={openFixes.length ? { borderColor: "#fedf89" } : undefined}>
            <div className="panel-heading">
              <div>
                <h2>Čeká na opravu <span style={{ color: openFixes.length ? "#b42318" : "#667085", fontWeight: 400 }}>({openFixes.length})</span></h2>
                <p>Kdo si zapomněl čipnout příchod, odchod nebo pauzu. Doplň správný čas a potvrď – opraví se docházka i mzda. Když na to přijde e-mail z HR, jeho položky se objeví tady a po opravě všech se e-mail sám označí jako vyřešený.</p>
              </div>
              {openFixes.some((f) => f.mailId) && <button className="skip-button" onClick={onOpenMails}>Otevřít e-maily →</button>}
            </div>
            {openFixes.length === 0 && <div className="empty-employees">Všechno je zapsané správně. Nové chyby v čipování se tu objeví samy.</div>}
            {openFixes.length > 0 && (
              <div style={{ overflowX: "auto" }}>
                <div style={{ minWidth: 980 }}>
                  <div style={{ display: "grid", gridTemplateColumns: FIX_COLS, gap: 12, padding: "8px 10px", background: "#f8fafc", fontSize: 11, fontWeight: 700, letterSpacing: ".4px", color: "#5b6676" }}>
                    <span>KDO</span><span>DEN · SMĚNA</span><span>CO JE ŠPATNĚ</span><span>ZAPSÁNO ČIPEM</span><span>OPRAVA</span><span />
                  </div>
                  {openFixes.map((f) => {
                    const e = employees.find((p) => p.id === f.employeeId);
                    const v = edits[f.id] ?? { from: f.clockIn ?? f.from, to: f.clockOut ?? f.to, pause: 30 };
                    const set = (patch: Partial<typeof v>) => setEdits((all) => ({ ...all, [f.id]: { ...v, ...patch } }));
                    const ok = isTime(v.from) && isTime(v.to) && v.from !== v.to;
                    const inp = { minHeight: 36, padding: "0 8px", border: "1px solid #b6c2d2", borderRadius: 8, font: "inherit", fontSize: 13 };
                    return (
                      <div key={f.id} style={{ display: "grid", gridTemplateColumns: FIX_COLS, gap: 12, alignItems: "center", padding: "8px 10px", borderTop: "1px solid #edf0f4", fontSize: 13 }}>
                        <div><strong style={{ display: "block" }}>{e?.name ?? "Bývalý zaměstnanec"}</strong><small style={{ color: "#667085" }}>{f.source === "E-mail HR" ? "z e-mailu HR oddělení" : "zachyceno čipem"}</small></div>
                        <div>{dateOf(f.day)}<small style={{ display: "block", color: "#667085" }}>{f.shift} · plán {f.from}–{f.to}</small></div>
                        <strong style={{ color: "#9a3412" }}>{ATT_FIX_TEXT[f.kind]}</strong>
                        <div style={{ color: "#475467" }}>
                          příchod <strong style={{ color: f.clockIn ? "#182230" : "#b42318" }}>{f.clockIn ?? "—"}</strong> · odchod <strong style={{ color: f.clockOut ? "#182230" : "#b42318" }}>{f.clockOut ?? "—"}</strong>
                          {f.kind === "pauza" && <small style={{ display: "block", color: "#b42318", fontWeight: 700 }}>pauza nezapsána</small>}
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                          <input type="time" aria-label="Příchod" value={v.from} onChange={(ev) => set({ from: ev.target.value })} style={inp} />
                          <span>–</span>
                          <input type="time" aria-label="Odchod" value={v.to} onChange={(ev) => set({ to: ev.target.value })} style={inp} />
                          {f.kind === "pauza" && (
                            <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12 }}>pauza
                              <input type="number" min={0} max={120} step={5} value={v.pause} onChange={(ev) => set({ pause: Math.max(0, Math.min(120, Math.round(Number(ev.target.value) || 0))) })} style={{ ...inp, width: 64 }} /> min
                            </label>
                          )}
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}>
                          <button className="start-button" disabled={!ok} onClick={() => onResolveFix(f.id, v.from, v.to, f.kind === "pauza" ? v.pause : 0)}>Potvrdit</button>
                          <button className="skip-button" title={`Doplní plánovaný čas ${f.from}–${f.to}`} onClick={() => onResolveFix(f.id, f.from, f.to, f.kind === "pauza" ? 30 : 0)}>Podle plánu</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {doneFixes.length > 0 && (
            <section className="panel subpage-panel">
              <div className="panel-heading"><div><h2>Opravené</h2><p>Posledních {doneFixes.length} oprav</p></div></div>
              {doneFixes.map((f) => (
                <div key={f.id} className="add-row" style={{ alignItems: "center" }}>
                  <span style={{ flex: 1, fontSize: 13, color: "#344054" }}>
                    <strong>{employees.find((p) => p.id === f.employeeId)?.name ?? "Bývalý zaměstnanec"}</strong> · {dateOf(f.day)} · {f.shift} · {ATT_FIX_TEXT[f.kind].toLowerCase()} → {f.fixedFrom}–{f.fixedTo}{f.pause ? ` · pauza ${f.pause} min` : ""}
                    {f.fixedDay != null && <small style={{ marginLeft: 6, color: "#667085" }}>opraveno {dateOf(f.fixedDay)}</small>}
                  </span>
                  <span style={{ color: "#16743a", fontWeight: 700, fontSize: 12 }}>✓ opraveno</span>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
const FIX_COLS = "1.5fr 1.3fr 1.1fr 1.6fr 2.4fr 1.5fr";

// Horní přepínač stránky Docházka: Karty a Tabulka (plán směn), Časová osa a Korektury docházky vedle sebe.
function ShiftViewBar({ view, setView, openFixes }: {
  view: "plan" | "line" | "fix";
  setView: (v: "plan" | "line" | "fix") => void;
  openFixes: number;
}) {
  const [layout, setLayout] = useState<"cards" | "rows">("cards");
  useEffect(() => {
    const sync = () => setLayout(readPlanLayout());
    sync();
    window.addEventListener(PLAN_LAYOUT_EVENT, sync);
    return () => window.removeEventListener(PLAN_LAYOUT_EVENT, sync);
  }, []);
  const pickLayout = (l: "cards" | "rows") => {
    try { localStorage.setItem("sms-plan-layout", l); } catch { /* nic */ }
    setLayout(l);
    window.dispatchEvent(new Event(PLAN_LAYOUT_EVENT));
    setView("plan");
  };
  const btn = (on: boolean, firstBtn = false) => ({
    display: "inline-flex", alignItems: "center", gap: 8, minHeight: 40, padding: "0 16px", border: 0, borderLeft: firstBtn ? 0 : "1px solid #d5dce5", cursor: "pointer", font: "inherit",
    background: on ? "#e8efff" : "#fff", color: on ? "#1a3a8a" : "#344054", fontWeight: on ? 700 : 600,
  });
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginTop: 22, marginBottom: view === "plan" ? 0 : 16 }}>
      <div role="group" aria-label="Zobrazení docházky" style={{ display: "flex", flexWrap: "wrap", border: "1px solid #d5dce5", borderRadius: 8, overflow: "hidden", background: "#fff" }}>
        <button style={btn(view === "plan" && layout === "cards", true)} aria-pressed={view === "plan" && layout === "cards"} onClick={() => pickLayout("cards")}>Karty</button>
        <button style={btn(view === "plan" && layout === "rows")} aria-pressed={view === "plan" && layout === "rows"} onClick={() => pickLayout("rows")}>Tabulka</button>
        <button style={btn(view === "line")} aria-pressed={view === "line"} onClick={() => setView("line")}>Časová osa</button>
        <button style={btn(view === "fix")} aria-pressed={view === "fix"} onClick={() => setView("fix")}>
          Korektury docházky
          {openFixes > 0 && <span style={{ minWidth: 20, padding: "1px 7px", borderRadius: 20, background: "#b42318", color: "#fff", fontSize: 11, fontWeight: 700, textAlign: "center" }}>{openFixes}</span>}
        </button>
      </div>
      {view !== "plan" && <span style={{ fontSize: 12, color: "#667085" }}>Směny a lidi do nich přidáš v zobrazení Karty nebo Tabulka.</span>}
    </div>
  );
}


type ZebraRole = "Zaměstnanec" | "Pokladní" | "Skladník" | "Zástupce vedoucího" | "Vedoucí prodejny";
type ZebraLog = { id: string; at: string; employee: string; action: string; detail: string; kind: "provedeno" | "potvrzeno" };
type ZebraState = { employeeId: string; employee: string; role: ZebraRole; logs: ZebraLog[]; tasks: { id: string; title: string; done: boolean }[]; messages: string[] };
const ZEBRA_INITIAL: ZebraState = {
  employeeId: "", employee: "Zaměstnanec", role: "Zaměstnanec", logs: [],
  tasks: [
    { id: "zt1", title: "Zkontrolovat cenovky v úseku", done: false },
    { id: "zt2", title: "Doplnit chybějící zboží", done: false },
    { id: "zt3", title: "Provést kontrolu expirací", done: false },
  ],
  messages: ["Vítejte v pracovním terminálu prodejny 014."],
};
const ZEBRA_MODULES = [
  ["scan", "Zboží", "▦"], ["prices", "Ceny", "▤"], ["replenish", "Doplnit", "＋"], ["inventory", "Inventura", "▥"],
  ["expiry", "Expirace", "◷"], ["writeoff", "Odpisy", "⌫"], ["delivery", "Příjem", "⇩"], ["bakery", "Pekárna", "♨"],
  ["clean", "Úklid", "✓"], ["store", "Kontrola", "⌕"], ["fault", "Závada", "⚠"], ["tasks", "Úkoly", "☷"],
  ["messages", "Zprávy", "✉"], ["attendance", "Směna", "◴"], ["results", "Výsledky", "▥"],
] as const;
type ZebraModule = typeof ZEBRA_MODULES[number][0];
function ZebraTerminalPage({ products, setProducts, day, stockActions, employees }: {
  products: Product[];
  setProducts: React.Dispatch<React.SetStateAction<Product[]>>;
  day: number;
  stockActions: StockActions;
  employees: Employee[];
}) {
  const [data, setData, ready] = usePersisted<ZebraState>("sms-zebra-terminal-v2", ZEBRA_INITIAL, (x) => !!x && typeof x === "object" && Array.isArray((x as ZebraState).logs) && Array.isArray((x as ZebraState).tasks));
  const [module, setModule] = useState<ZebraModule>("scan");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState<WoReason>("Prošlé");
  const [feedback, setFeedback] = useState("");
  const [photo, setPhoto] = useState("");
  const [message, setMessage] = useState("");
  const [deliveryRef, setDeliveryRef] = useState("");
  const canManage = data.role === "Vedoucí prodejny" || data.role === "Zástupce vedoucího";
  const canStock = canManage || data.role === "Skladník";
  const selectedProduct = products.find((p) => p.id === selected) ?? products[0];
  const visibleProducts = products.filter((p) => !query.trim() || p.name.toLocaleLowerCase("cs").includes(query.trim().toLocaleLowerCase("cs")) || p.category.toLocaleLowerCase("cs").includes(query.trim().toLocaleLowerCase("cs")));
  const choose = (id: string) => { setSelected(id); setFeedback(""); };
  const log = (action: string, detail: string, kind: "provedeno" | "potvrzeno" = "provedeno") => {
    setData((d) => ({ ...d, logs: [{ id: crypto.randomUUID(), at: new Date().toLocaleString("cs-CZ"), employee: d.employee, action, detail, kind }, ...d.logs].slice(0, 300) }));
    setFeedback(kind === "provedeno" ? "Provedená činnost byla uložena." : "Úkol byl potvrzen. Samotné potvrzení není důkazem provedení práce.");
  };
  const updateProduct = (id: string, patch: Partial<Product>) => setProducts((list) => list.map((p) => p.id === id ? { ...p, ...patch } : p));
  const count = Math.max(0, Math.floor(Number(quantity) || 0));
  const chooseModule = (id: ZebraModule) => { setModule(id); setFeedback(""); setQuery(""); };
  useEffect(() => {
    if (!employees.length) return;
    if (!data.employeeId || !employees.some((e) => e.id === data.employeeId)) {
      const first = employees[0];
      setData((d) => ({ ...d, employeeId: first.id, employee: first.name }));
    }
  }, [employees, data.employeeId, setData]);
  if (!ready) return <div style={{ padding: 20 }}>Načítám terminál…</div>;
  const screenCard: React.CSSProperties = { background: "#fff", border: "1px solid #d8e0da", borderRadius: 9, padding: 8, display: "grid", gap: 7 };
  const field: React.CSSProperties = { width: "100%", boxSizing: "border-box", border: "1px solid #cbd5ce", borderRadius: 7, padding: "9px 8px", fontSize: 12, background: "#fff", color: "#17251d" };
  const action: React.CSSProperties = { border: 0, borderRadius: 7, padding: "10px 8px", background: "#236b47", color: "white", fontWeight: 800, fontSize: 12, cursor: "pointer" };
  const soft: React.CSSProperties = { border: "1px solid #cbd5ce", borderRadius: 7, padding: "9px 8px", background: "#f5f8f5", color: "#244432", fontWeight: 700, fontSize: 11, cursor: "pointer" };
  const itemRow: React.CSSProperties = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, padding: "7px 0", borderBottom: "1px solid #edf0ed", fontSize: 11 };
  const productPicker = <>
    <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Hledat podle názvu zboží…" style={field} />
    <div style={{ maxHeight: 155, overflowY: "auto", border: "1px solid #e2e8e3", borderRadius: 7, padding: "0 7px" }}>
      {visibleProducts.slice(0, 60).map((p) => <button key={p.id} onClick={() => choose(p.id)} style={{ ...itemRow, width: "100%", border: 0, borderBottom: "1px solid #edf0ed", background: selected === p.id ? "#eaf4ed" : "white", textAlign: "left", cursor: "pointer", color: "#17251d" }}><span style={{ minWidth: 0 }}><b>{p.name}</b><br /><span style={{ color: "#66756b" }}>{p.category}</span></span><b>{p.price.toFixed(2).replace(".", ",")} Kč</b></button>)}
      {!visibleProducts.length && <div style={{ padding: 10, fontSize: 11, color: "#66756b" }}>Žádné zboží nenalezeno.</div>}
    </div>
  </>;
  const currentProduct = selectedProduct;
  return <div style={{ display: "grid", justifyItems: "center", gap: 12, padding: "6px 0 20px" }}>
    <div style={{ textAlign: "center", maxWidth: 480 }}><div style={{ fontSize: 11, fontWeight: 900, letterSpacing: 2, color: "#66756b" }}>PRACOVNÍ ZAŘÍZENÍ · PRODEJNA 014</div><h2 style={{ margin: "4px 0", fontSize: 22 }}>Zebra TC56</h2><p style={{ margin: 0, fontSize: 12, color: "#66756b" }}>Ovládání terminálu je přímo na displeji zařízení.</p></div>
    <div style={{ position: "relative", width: "min(100%, 520px)", aspectRatio: "2 / 3", filter: "drop-shadow(0 14px 22px #10182835)" }}>
      <img src="/zebra-tc56.png" alt="Zebra TC56 – pracovní terminál" style={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }} />
      <div style={{ position: "absolute", left: "21.7%", top: "12.6%", width: "56.5%", height: "67.3%", overflow: "hidden", background: "#f4f7f4", color: "#17251d", display: "flex", flexDirection: "column", borderRadius: 2, fontFamily: "Arial, sans-serif" }}>
        <div style={{ background: "#174d32", color: "white", padding: "5px 6px", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 8, flexShrink: 0 }}><b>SMS · PRODEJNA 014</b><span>● Wi-Fi&nbsp;  🔋</span></div>
        <div style={{ background: "#e8f0e9", padding: "5px 6px", fontSize: 8, borderBottom: "1px solid #d5dfd7", flexShrink: 0 }}>
          <b style={{ display: "block", fontSize: 10 }}>Dobrý den, {data.employee.split(" ")[0]}!</b>
          <div style={{ display: "flex", gap: 4, alignItems: "center", marginTop: 3 }}><select aria-label="Přihlášený zaměstnanec" value={data.employeeId} onChange={(e) => { const e1 = employees.find((x) => x.id === e.target.value); if (e1) setData((d) => ({ ...d, employeeId: e1.id, employee: e1.name })); }} style={{ ...field, padding: 3, fontSize: 8, flex: 1, minWidth: 0 }}>{employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select><select aria-label="Oprávnění" value={data.role} onChange={(e) => setData((d) => ({ ...d, role: e.target.value as ZebraRole }))} style={{ ...field, width: 86, padding: 3, fontSize: 8 }}>{(["Zaměstnanec", "Pokladní", "Skladník", "Zástupce vedoucího", "Vedoucí prodejny"] as ZebraRole[]).map((r) => <option key={r}>{r}</option>)}</select></div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 3, padding: 4, background: "#f4f7f4", flexShrink: 0 }}>
          {ZEBRA_MODULES.map(([id, label, icon]) => <button key={id} onClick={() => chooseModule(id)} style={{ border: module === id ? "1px solid #24734a" : "1px solid #dbe4dc", background: module === id ? "#dcefe1" : "white", borderRadius: 5, padding: "5px 1px", display: "grid", justifyItems: "center", gap: 1, color: "#174d32", fontSize: 7, fontWeight: 800, cursor: "pointer", minWidth: 0 }}><span style={{ fontSize: 14 }}>{icon}</span>{label}</button>)}
        </div>
        <div style={{ padding: 5, overflowY: "auto", minHeight: 0, flex: 1, display: "grid", alignContent: "start", gap: 6, fontSize: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><b style={{ fontSize: 11 }}>{ZEBRA_MODULES.find((x) => x[0] === module)?.[1]}</b><span style={{ color: "#738078", fontSize: 7 }}>TC56 · {day}. den</span></div>
          {module === "scan" && <div style={screenCard}><b>Vyhledat zboží</b>{productPicker}{currentProduct && <div style={{ background: "#edf6ef", borderRadius: 7, padding: 8 }}><b>{currentProduct.name}</b><div style={{ marginTop: 4 }}>Cena: <b>{czk2(currentProduct.price * (1 - discPct(currentProduct) / 100))}</b></div><div>Regál: {currentProduct.shelf} ks · Sklad: {currentProduct.warehouse} ks</div><div>Úsek: {currentProduct.category}</div></div>}</div>}
          {module === "prices" && <div style={screenCard}><b>Kontrola cenovky</b>{productPicker}{currentProduct && <><div style={{ background: "#edf6ef", padding: 8, borderRadius: 7 }}><b>{currentProduct.name}</b><div>Běžná cena: {czk2(currentProduct.price)}</div><div>Akční cena: {czk2(currentProduct.price * (1 - discPct(currentProduct) / 100))}</div><div>{currentProduct.discount ? `Aktivní sleva ${discPct(currentProduct)} %` : "Bez slevy"}</div></div><button style={soft} onClick={() => log("Kontrola cenovky", `${currentProduct.name} · cena zkontrolována`)}>Cenovka souhlasí</button><button style={soft} disabled={!canManage} onClick={() => { stockActions.discount(currentProduct.id, currentProduct.discount ? 0 : 30); log("Změna slevy", `${currentProduct.name} · ${currentProduct.discount ? "sleva zrušena" : "sleva 30 %"}`); }}> {currentProduct.discount ? "Zrušit slevu" : "Nastavit slevu 30 %"}</button></>}</div>}
          {module === "replenish" && <div style={screenCard}><b>Doplnění regálu</b>{productPicker}{currentProduct && <><div>Regál: {currentProduct.shelf} ks · sklad: {currentProduct.warehouse} ks</div><input style={field} type="number" min="1" max={currentProduct.warehouse} value={quantity} onChange={(e) => setQuantity(e.target.value)} /><button style={action} disabled={!canStock || count < 1 || count > currentProduct.warehouse} onClick={() => { updateProduct(currentProduct.id, { shelf: currentProduct.shelf + count, warehouse: currentProduct.warehouse - count }); log("Doplnění regálu", `${currentProduct.name} · ${count} ks ze skladu`); }}>Potvrdit doplnění</button><button style={soft} onClick={() => { log("Chybějící zboží", currentProduct.name); setFeedback("Chybějící zboží bylo nahlášeno vedení."); }}>Nahlásit chybějící zboží</button>{!canStock && <small>Pro změnu zásob je potřeba oprávnění skladníka nebo vedení.</small>}</>}</div>}
          {module === "inventory" && <div style={screenCard}><b>Inventurní přepočet regálu</b>{productPicker}{currentProduct && <><div>Aktuální systémový stav regálu: <b>{currentProduct.shelf} ks</b></div><input style={field} type="number" min="0" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Skutečně napočítáno"/><button style={action} disabled={!canStock || !Number.isFinite(Number(quantity)) || Number(quantity) < 0} onClick={() => { updateProduct(currentProduct.id, { shelf: Math.floor(Number(quantity)) }); log("Inventura", `${currentProduct.name} · regál ${quantity} ks (původně ${currentProduct.shelf} ks)`); }}>Uložit stav inventury</button></>}</div>}
          {module === "expiry" && <div style={screenCard}><b>Kontrola čerstvosti</b>{products.filter((p) => p.expires - day <= 2 || p.category === "Pečivo" || p.category === "MOPRO" || p.category === "MASO").slice(0, 30).map((p) => <div key={p.id} style={itemRow}><span style={{ flex: 1 }}><b>{p.name}</b><br/><span style={{ color: p.expires < day ? "#b42318" : "#66756b" }}>{p.expires < day ? "Prošlé" : p.expires === day ? "Spotřebovat dnes" : `Zbývá ${p.expires - day} dní`}</span></span><button style={soft} onClick={() => log("Kontrola expirace", p.name)}>Zkontrolováno</button></div>)}</div>}
          {module === "writeoff" && <div style={screenCard}><b>Odpis zboží</b>{productPicker}{currentProduct && <><div>Regál {currentProduct.shelf} ks · sklad {currentProduct.warehouse} ks</div><input style={field} type="number" min="1" max={currentProduct.shelf + currentProduct.warehouse} value={quantity} onChange={(e) => setQuantity(e.target.value)} /><select style={field} value={reason} onChange={(e) => setReason(e.target.value as WoReason)}>{WO_REASONS.map((r) => <option key={r}>{r}</option>)}</select><input style={field} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Poznámka (nepovinná)"/><button style={action} disabled={!canManage || count < 1 || count > currentProduct.shelf + currentProduct.warehouse} onClick={() => { stockActions.writeOffCustom(currentProduct.id, count, reason, note); log("Odpis zboží", `${currentProduct.name} · ${count} ks · ${reason}${note ? ` · ${note}` : ""}`); setNote(""); }}>Zaevidovat odpis</button></>}</div>}
          {module === "delivery" && <div style={screenCard}><b>Příjem dodávky na sklad</b>{productPicker}{currentProduct && <><div>Objednáno na cestě: {currentProduct.ordered} ks</div><input style={field} type="number" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} /><input style={field} value={deliveryRef} onChange={(e) => setDeliveryRef(e.target.value)} placeholder="Číslo dodacího listu (volitelné)"/><button style={action} disabled={!canStock || count < 1} onClick={() => { updateProduct(currentProduct.id, { warehouse: currentProduct.warehouse + count, ordered: Math.max(0, currentProduct.ordered - count) }); log("Příjem zboží", `${currentProduct.name} · přijato ${count} ks${deliveryRef ? ` · DL ${deliveryRef}` : ""}`); setDeliveryRef(""); }}>Potvrdit příjem</button></>}</div>}
          {module === "bakery" && <div style={screenCard}><b>Pečivo a pekárna</b>{products.filter((p) => p.category === "Pečivo").map((p) => <div key={p.id} style={itemRow}><span style={{ flex: 1 }}><b>{p.name}</b><br/>Regál {p.shelf} ks · sklad {p.warehouse} ks</span><button style={soft} onClick={() => { log("Kontrola pečiva", `${p.name} · zkontrolováno`); }}>Kontrola</button></div>)}<p style={{ margin: 0, color: "#66756b", fontSize: 9 }}>Pečivo se vybírá přímo z produktového katalogu hry.</p></div>}
          {module === "clean" && <div style={screenCard}><b>Úklid a hygiena</b>{["Úklid prodejní plochy", "Úklid zázemí", "Dezinfekce kontaktních ploch", "Kontrola hygienických pomůcek", "Kontrola čistoty chladicích zařízení"].map((x) => <button key={x} style={soft} onClick={() => log("Úklid a hygiena", x)}>{x} · Provedeno</button>)}</div>}
          {module === "store" && <div style={screenCard}><b>Kontrola prodejny</b><input style={field} type="file" accept="image/*" capture="environment" onChange={(e) => setPhoto(e.target.files?.[0]?.name ?? "")}/>{photo && <small>{photo}</small>}<textarea style={field} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Zjištěné závady / poznámka"/><button style={action} onClick={() => { log("Kontrola prodejny", `${note || "Kontrola provedena"}${photo ? ` · foto ${photo}` : ""}`); setNote(""); }}>Uložit kontrolu</button></div>}
          {module === "fault" && <div style={screenCard}><b>Nahlásit technickou závadu</b><textarea style={field} rows={4} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Popiš závadu a místo…"/><button style={action} disabled={!note.trim()} onClick={() => { log("Hlášení technické závady", note); setNote(""); }}>Odeslat hlášení</button></div>}
          {module === "tasks" && <div style={screenCard}><b>Moje pracovní úkoly</b>{data.tasks.map((t) => <div key={t.id} style={itemRow}><span style={{ flex: 1, textDecoration: t.done ? "line-through" : "none" }}>{t.title}</span><button style={soft} onClick={() => { setData((d) => ({ ...d, tasks: d.tasks.map((x) => x.id === t.id ? { ...x, done: !x.done } : x) })); log("Potvrzení úkolu", t.title, "potvrzeno"); }}>{t.done ? "Vrátit" : "Hotovo"}</button></div>)}<small style={{ color: "#66756b" }}>Potvrzení úkolu není automaticky důkazem provedené práce.</small></div>}
          {module === "messages" && <div style={screenCard}><b>Zprávy vedení</b><textarea style={field} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Napiš vedoucímu…"/><button style={action} disabled={!message.trim()} onClick={() => { setData((d) => ({ ...d, messages: [`${new Date().toLocaleString("cs-CZ")} · ${d.employee}: ${message}`, ...d.messages] })); log("Zpráva vedení", message); setMessage(""); }}>Odeslat zprávu</button>{data.messages.slice(0, 8).map((m, i) => <div key={i} style={itemRow}>{m}</div>)}</div>}
          {module === "attendance" && <div style={screenCard}><b>Moje směna</b><div>{data.employee}</div><div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 5 }}><button style={action} onClick={() => log("Docházka – příchod", "Příchod na směnu")}>Příchod</button><button style={soft} onClick={() => log("Docházka – odchod", "Odchod ze směny")}>Odchod</button></div><small style={{ color: "#66756b" }}>Záznam terminálu se ukládá do historie terminálu.</small></div>}
          {module === "results" && <div style={screenCard}><b>Moje výsledky</b><div style={{ fontSize: 22, fontWeight: 900 }}>{data.logs.filter((x) => x.employee === data.employee && x.kind === "provedeno").length}</div><div>zaznamenaných činností</div><div style={{ fontSize: 22, fontWeight: 900 }}>{data.logs.filter((x) => x.employee === data.employee && x.kind === "potvrzeno").length}</div><div>potvrzených úkolů</div><b>Poslední činnosti</b>{data.logs.slice(0, 6).map((l) => <div key={l.id} style={itemRow}><span>{l.action}<br/><small>{l.at}</small></span><b>{l.kind === "provedeno" ? "OK" : "ÚKOL"}</b></div>)}</div>}
          {feedback && <div style={{ background: "#eaf4ed", color: "#174d32", padding: 7, borderRadius: 7, fontSize: 9 }}>{feedback}</div>}
        </div>
        <div style={{ background: "#e8f0e9", padding: "3px 5px", fontSize: 7, color: "#64746a", display: "flex", justifyContent: "space-between", flexShrink: 0 }}><span>Pracovní terminál</span><span>{products.length} druhů zboží · online</span></div>
      </div>
    </div>
    <div style={{ maxWidth: 520, fontSize: 11, color: "#66756b", textAlign: "center" }}>Terminál používá stejný katalog, ceny a skladové zásoby jako hlavní hra. Změny doplnění, inventury, příjmu a odpisů se proto projeví i v části Zásoby a zboží.</div>
    <div style={{ width: "min(100%, 520px)", background: "#fff", border: "1px solid #e4e7ec", borderRadius: 12, padding: 12 }}><b style={{ fontSize: 13 }}>Historie terminálu</b>{data.logs.slice(0, 8).map((l) => <div key={l.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "7px 0", borderBottom: "1px solid #edf0ed", fontSize: 11 }}><span><b>{l.action}</b><br/><span style={{ color: "#66756b" }}>{l.employee} · {l.at} · {l.detail}</span></span><b style={{ color: l.kind === "provedeno" ? "#187044" : "#9a6700", whiteSpace: "nowrap" }}>{l.kind === "provedeno" ? "PROVEDENO" : "POTVRZENO"}</b></div>)}{!data.logs.length && <p style={{ fontSize: 11, color: "#66756b" }}>Zatím nejsou zaznamenané žádné činnosti.</p>}</div>
  </div>;
}

const navigation = [
  { icon: "▦", label: "Přehled" },
  { icon: "♙", label: "Zaměstnanci" },
  { icon: "◷", label: "Plán směn", text: "Docházka" },
  { icon: "☀", label: "Dovolené" },
  { icon: "⇄", label: "Výpomoc" },
  { icon: "◎", label: "Training", text: "Zaučení a trenéři" },
  { icon: "▣", label: "Zásoby a zboží" },
  { icon: "▦", label: "Pracovní terminál" },
  { icon: "♧", label: "Statistiky" },
  { icon: "✉", label: "Komunikace" },
  { icon: "✆", label: "WhatsApp" },
  { icon: "▧", label: "Reporty" },
  { icon: "⚙", label: "Nastavení" },
];

// Přehled: rychlé akce u priorit.
const OVR_CSS = `
.task-acts { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 14px 10px 36px; margin-top: -4px; }
.task-acts button { border: 1px solid #d0d5dd; background: #fff; color: #344054; border-radius: 7px; padding: 3px 9px; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.task-acts button:hover { background: #f9fafb; }
.task-acts button:disabled { color: #98a2b3; cursor: default; background: #fff; }
`;
const START_NOTICE = "Prodejna byla převzata. Začni kontrolou směny a stavu zásob.";
const PLAN_KEY = "sms-plan-v1";
const MAIL_KEY = "sms-mail-v1";
const STORAGE_KEY = "sms-employees-v5";
const CLOCK_KEY = "sms-clock-v1";

const INITIAL_EVENTS: GameEvent[] = [
  { id: "ev3", icon: "!", tone: "red", title: "Upozornění na personál", text: "Zkontroluj obsazení dnešních směn.", time: "06:55" },
  { id: "ev2", icon: "▤", tone: "gold", title: "Dodávka čeká na příjem", text: "2 palety · Čerstvé a chlazené zboží", time: "06:40" },
  { id: "ev1", icon: "✓", tone: "green", title: "Prodejna byla otevřena", text: "Pokladny jsou připravené na provoz.", time: "06:00" },
];

export default function Home() {
  const [activePage, setActivePage] = useState("Přehled");
  // Stránka Docházka: plán směn (Karty / Tabulka), časová osa dne, nebo korektury čipování.
  const [shiftView, setShiftView] = useState<"plan" | "line" | "fix">("plan");
  // Herní čas = skutečný čas (obnovuje se každých 5 s).
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    const read = () => {
      let offset = 0;
      try { offset = Number(localStorage.getItem("sms-dev-offset") || 0) || 0; } catch { /* nic */ }
      setNowMs(Date.now() + offset);
    };
    read();
    (window as unknown as { __smsTick?: () => void }).__smsTick = read;
    const id = window.setInterval(read, 5000);
    return () => window.clearInterval(id);
  }, []);
  // Všichni zaměstnanci včetně ukončených (kvůli historii); aktivní tým je bez ukončených.
  const [staff, setStaff, staffReady] = usePersisted<Employee[]>(STORAGE_KEY, () => (DEMO_DATA ? makeEmployees() : []), isEmployeeList);
  const employees = useMemo(() => staff.filter((e) => e.terminatedDay == null), [staff]);
  // Oblastní manažer Tomáš Buřič – externista, jde ho dát do směny jako vedení (není v zaměstnancích, mzdách ani dovolených).
  useEffect(() => {
    if (!staffReady || staff.some((e) => e.id === EXT_TOMAS_ID)) return;
    setStaff((list) => (list.some((e) => e.id === EXT_TOMAS_ID) ? list : [...list, {
      id: EXT_TOMAS_ID, name: BOSS_NAME, contract: "HPP" as Contract, salary: 0, status: "Aktivní" as Status, performance: 95,
      hiredDay: 1, position: "Vedení směny" as Position, role: "Oblastní manažer" as Role, guestOf: "Externista · oblastní vedení", external: true,
      skills: { pokladna: 4, cerstvost: 4, sklad: 4, pekarna: 3, spolehlivost: 5 },
      history: [{ day: 1, text: "Externista – oblastní manažer, může vést směnu" }],
    } as Employee]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffReady]);
  const former = useMemo(() => staff.filter((e) => e.terminatedDay != null), [staff]);
  const setEmployees = setStaff;
  const [plan, setPlan, planReady] = usePersisted<Shift[]>(
    PLAN_KEY, initialPlan, (x) => Array.isArray(x) && x.length > 0 && x.every(isShift)
  );
  // Skutečné datum herního dne 1 (pondělí týdne, kdy hra začala) – kvůli zobrazení dat jako 30.10.
  const [startDate, setStartDate, startReady] = usePersisted<string | null>(
    "sms-start-date-v1", null, (x) => x === null || typeof x === "string"
  );
  // Ukotvení: herní den 1 = pondělí týdne, kdy hra začala. Kdo už hrál dopředu, pokračuje svým dnem od dneška.
  const [anchored, setAnchored] = useState(false);
  useEffect(() => {
    if (!startReady || nowMs === null || anchored) return;
    storage
      .load(CLOCK_KEY)
      .then((saved) => {
        const c = (saved ?? {}) as { day?: unknown };
        const savedDay = typeof c.day === "number" ? c.day : null;
        const now = new Date(nowMs);
        const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        const back = (n: number) => new Date(todayMid.getFullYear(), todayMid.getMonth(), todayMid.getDate() - n);
        const dayFrom = (start: string) => {
          const [y, m, dd] = start.split("-").map(Number);
          return Math.round((todayMid.getTime() - new Date(y, m - 1, dd).getTime()) / 86400000) + 1;
        };
        if (!startDate) setStartDate(iso(savedDay ? back(savedDay - 1) : back((todayMid.getDay() + 6) % 7)));
        else if (savedDay && dayFrom(startDate) < savedDay) setStartDate(iso(back(savedDay - 1)));
      })
      .catch(() => { /* nic */ })
      .finally(() => setAnchored(true));
  }, [startReady, nowMs, anchored, startDate, setStartDate]);
  const startMs = useMemo(() => {
    if (!startDate) return null;
    const [y, m, dd] = startDate.split("-").map(Number);
    return new Date(y, m - 1, dd).getTime();
  }, [startDate]);
  GAME_START_MS = startMs;
  const clockReady = anchored && nowMs !== null && startMs !== null;
  const nowDate = clockReady ? new Date(nowMs as number) : null;
  const day = nowDate
    ? Math.max(1, Math.round((new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime() - (startMs as number)) / 86400000) + 1)
    : 1;
  const hour = nowDate ? nowDate.getHours() : 7;
  const minute = nowDate ? nowDate.getMinutes() : 0;
  const dateOf = (d: number) => {
    if (!startDate) return `Den ${d}`;
    const [y, m, dd] = startDate.split("-").map(Number);
    const date = new Date(y, m - 1, dd + d - 1);
    return `${date.getDate()}.${date.getMonth() + 1}.`;
  };
  const [dayPlans, setDayPlans] = usePersisted<Record<string, Shift[]>>("sms-dayplans-v1", {}, isRecord);
  const [mails, setMails] = usePersisted<Mail[]>(MAIL_KEY, initialMails, (x) => Array.isArray(x) && x.every(isMail));
  // Plán, který se vykresluje, je vždy čistý (bez duplicitních směn a lidí).
  const safePlan = useMemo(
    () => cleanPlan(dayPlans[String(day)] ?? plan, new Set(employees.map((e) => e.id))),
    [plan, dayPlans, day, employees]
  );
  // Kdo má naplánovanou směnu dnes nebo v příštích 7 dnech (pro označení lidí bez hodin).
  const plannedIds = useMemo(() => {
    // id → první naplánovaná směna (den + název) od dneška na 7 dní dopředu.
    const ids = new Map<string, { d: number; name: string }>();
    const valid = new Set(employees.map((e) => e.id));
    for (let d = day; d <= day + 7; d++) {
      cleanPlan(dayPlans[String(d)] ?? plan, valid).forEach((s) => s.members.forEach((m) => { if (!ids.has(m.employeeId)) ids.set(m.employeeId, { d, name: s.name }); }));
    }
    return ids;
  }, [plan, dayPlans, day, employees]);
  // Úprava dnešního plánu (přesuny během směny) – platí jen pro dnešek.
  const setTodayPlan = (fn: (list: Shift[]) => Shift[]) =>
    setDayPlans((dp) => ({ ...dp, [String(day)]: fn(dp[String(day)] ?? plan) }));
  // Změna, která má platit všude (šablona i plány na další dny) – např. nový člověk nebo vedení.
  const setAllPlans = (fn: (list: Shift[]) => Shift[]) => {
    setPlan(fn);
    setDayPlans((dp) => Object.fromEntries(Object.entries(dp).map(([k, v]) => [k, Number(k) >= day ? fn(v) : v])));
  };
  const [notice, setNotice] = useState(START_NOTICE);

  // Finance: zůstatek, dnešní průběžné hodnoty, uzavřené dny, výplaty, transakce, náklady, docházka.
  const [cash, setCash] = usePersisted<number>("sms-cash-v1", 184500, (x) => typeof x === "number");
  const [today, setToday] = usePersisted<DayAcc>("sms-today-v1", () => emptyAcc(1), (x) => isRecord(x) && typeof (x as DayAcc).revenue === "number");
  const [days, setDays] = usePersisted<DayRecord[]>("sms-days-v1", [], Array.isArray);
  const [payrolls, setPayrolls] = usePersisted<Payroll[]>("sms-payrolls-v1", [], Array.isArray);
  const [txs, setTxs] = usePersisted<Tx[]>("sms-transactions-v1", [], isTx);
  const [costs, setCosts] = usePersisted<CostItem[]>("sms-costs-v1", DEFAULT_COSTS, Array.isArray);
  const [att, setAtt] = usePersisted<AttMap>("sms-attendance-v1", {}, isRecord);
  const [attFixes, setAttFixes] = usePersisted<AttFix[]>("sms-att-fixes-v1", [], isAttFixes);
  // Pekárna: denní statistika pečení a plán pečení (plechy na každý den v týdnu).
  const [bakeStats, setBakeStats] = usePersisted<BakeStats>("sms-bake-stats-v1", {}, isRecord);
  const [bakePlan, setBakePlan] = usePersisted<BakePlan>("sms-bake-plan-v1", {}, isRecord);
  const [loans, setLoans] = usePersisted<Loan[]>("sms-loans-v1", [], isLoans);
  const [trainerApps, setTrainerApps] = usePersisted<TrainerApp[]>("sms-trainer-apps-v1", [], isTrainerApps);
  const [pendingReplies, setPendingReplies] = usePersisted<PendingReply[]>("sms-pending-replies-v1", [], isPendingReplies);
  const [bossMsgs, setBossMsgs] = usePersisted<BossMsg[]>("sms-boss-chat-v1", [], isBossMsgs);
  const [bossPending, setBossPending] = usePersisted<BossPending[]>("sms-boss-pending-v1", [], Array.isArray);
  const bossInflight = useRef<Set<string>>(new Set());
  const [bossSeen, setBossSeen] = usePersisted<number>("sms-boss-seen-v1", 0, (x) => typeof x === "number");
  // WhatsApp s Lenkou a vedoucími.
  const [chats, setChats] = usePersisted<Record<string, ChatMsg[]>>("sms-chats-v1", {}, isPlainObject);
  const [chatPending, setChatPending] = usePersisted<ChatPending[]>("sms-chat-pending-v1", [], Array.isArray);
  const [chatList, setChatList] = usePersisted<string[]>("sms-chat-list-v1", [], Array.isArray);
  const [chatSeen, setChatSeen] = usePersisted<Record<string, number>>("sms-chat-seen-v1", {}, isPlainObject);
  const [chatAuto, setChatAuto] = usePersisted<Record<string, number>>("sms-chat-auto-v1", {}, isPlainObject); // co už kolegové napsali sami (aby se neopakovali)
  const prevStatus = useRef<Record<string, Status>>({});
  const chatInflight = useRef<Set<string>>(new Set());
  const [aiStatus, setAiStatus] = useState<string | null>(null); // proč AI neodpovídá (null = funguje)
  const [sessions, setSessions] = usePersisted<TrainingSession[]>("sms-training-sessions-v1", [], isSessions);
  const [lenkaQueue, setLenkaQueue] = usePersisted<string[]>("sms-lenka-queue-v1", [], Array.isArray);
  const [autoSettings, setAutoSettings] = usePersisted<AutoSettings>("sms-auto-v1", DEFAULT_AUTO, isRecord);
  // Uchazeči se poprvé vytvoří až po načtení stránky (při sestavení nesmí být v kódu náhoda).
  const [storedCandidates, setStoredCandidates, candidatesReady] = usePersisted<Candidate[] | null>(
    "sms-candidates-v1", null, (x) => x === null || isCandidates(x)
  );
  const candidates = useMemo(() => storedCandidates ?? [], [storedCandidates]);
  const setCandidates = (update: Candidate[] | ((list: Candidate[]) => Candidate[])) =>
    setStoredCandidates((cur) => (typeof update === "function" ? update(cur ?? []) : update));
  useEffect(() => {
    if (candidatesReady && storedCandidates === null) setStoredCandidates(Array.from({ length: 6 }, () => makeCandidate(1)));
  }, [candidatesReady, storedCandidates, setStoredCandidates]);
  const revenue = today.revenue;
  const customers = today.customers;

  // Nové části: školení, statistiky lidí, zásoby, žádosti o volno, události.
  const [trainings, setTrainings] = usePersisted<Training[]>("sms-trainings-v1", initialTrainings, Array.isArray);
  const [results, setResults] = usePersisted<Results>("sms-training-results-v1", {}, isRecord);
  // Školení ovlivňují rychlost doplňování a pečení (restockSeconds) – předá se jim aktuální stav.
  TRAIN_REG.trainings = trainings;
  TRAIN_REG.results = results;
  const [stats, setStats] = usePersisted<StatsMap>("sms-stats-v1", {}, isRecord);
  const [products, setProducts, productsReady] = usePersisted<Product[]>(
    "sms-stock-v1", initialProducts, (x) => Array.isArray(x) && x.length > 0 && x.every(isProduct)
  );
  // Rozšířený sortiment: chybějící položky z katalogu se přidají (plné regály, zásoba ve skladu).
  useEffect(() => {
    if (!productsReady) return;
    const have = new Set(products.map((p) => p.id));
    const missing = sampleProducts().filter((p) => !have.has(p.id));
    if (missing.length) {
      setProducts((list) => {
        const ids = new Set(list.map((p) => p.id));
        return [...list, ...sampleProducts().filter((p) => !ids.has(p.id)).map(freshStart).map((p) => ({ ...p, expires: p.expires + day - 1 }))];
      });
    }
  }, [productsReady, products.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [stockTasks, setStockTasks] = usePersisted<StockTask[]>("sms-stock-tasks-v1", [], Array.isArray);
  const [awayRestocks, setAwayRestocks] = usePersisted<AwayRestock[]>("sms-away-restock-v1", [], isAwayRestocks);
  const [equipment, setEquipment] = usePersisted<Equip[]>("sms-equipment-v1", defaultEquip, isEquipList);
  const [writeoffs, setWriteoffs] = usePersisted<WriteOffRec[]>("sms-writeoffs-v1", [], isWriteOffs);
  // Akční zboží, které už centrála poslala (aby vyprodaná položka nepřišla znovu).
  const [promoSent, setPromoSent] = usePersisted<string[]>("sms-promo-sent-v1", [], (x) => Array.isArray(x) && x.every((s) => typeof s === "string"));
  const [reports, setReports] = usePersisted<ReportRec[]>("sms-reports-v1", [], isReports);
  const [reportReqs, setReportReqs] = usePersisted<ReportReq[]>("sms-report-reqs-v1", [], isReportReqs);
  const logWriteOff = (rec: WriteOffRec) => setWriteoffs((list) => [rec, ...list].slice(0, 3000));
  const [leaves, setLeaves] = usePersisted<LeaveRequest[]>("sms-leaves-v1", initialLeaves, Array.isArray);
  const [leaveRulesRaw, setLeaveRules] = usePersisted<LeaveRules>("sms-leave-rules-v1", DEFAULT_LEAVE_RULES, isLeaveRules);
  const leaveRules = { ...DEFAULT_LEAVE_RULES, ...leaveRulesRaw };
  const [tasksDone, setTasksDone] = usePersisted<Record<string, number>>("sms-tasks-done-v1", {}, isRecord);
  const [events, setEvents] = useState<GameEvent[]>(INITIAL_EVENTS);
  const [openTask, setOpenTask] = useState<"shift" | "stock" | "leave" | null>(null);
  const [shiftChecks, setShiftChecks] = useState<Record<string, CheckState>>({});
  const [stockChecked, setStockChecked] = useState<Partial<Record<Category, boolean>>>({});
  const [lastSim, setLastSim, lastSimReady] = usePersisted<number | null>("sms-last-hour-v1", null, (x) => x === null || typeof x === "number");

  // Poslední známý herní čas (pro ukotvení dnů).
  useEffect(() => {
    if (clockReady) void storage.save(CLOCK_KEY, { day, hour, minute });
  }, [day, hour, clockReady]); // eslint-disable-line react-hooks/exhaustive-deps


  // Propuštěný zaměstnanec zmizí i ze směn a plán se zbaví duplicit.
  useEffect(() => {
    // Čistí se až po načtení plánu I zaměstnanců – jinak by se lidé z plánu smazali dřív, než se načtou.
    if (!planReady || !staffReady) return;
    setPlan((list) => cleanPlan(list, new Set(employees.map((e) => e.id))));
  }, [employees, planReady, staffReady]);

  // Zaměření: kdo ho ještě nemá nastavené, dostane výchozí – vedoucí čerstvých resortů čerstvost, pekařka pekárnu,
  // lidé s pozicí Pekař pekárnu. Pak už je to jen na tobě (Training → Zaměření).
  useEffect(() => {
    if (!staffReady) return;
    if (!staff.some((e) => e.focus === undefined && e.terminatedDay == null)) return;
    const FRESH_LEADS = ["lead-peslova", "dep-drevikovska", "dep-monicova"];
    setStaff((list) => list.map((e) => {
      if (e.focus !== undefined || e.terminatedDay != null) return e;
      const f: Focus[] = [];
      if (FRESH_LEADS.includes(e.id)) f.push("Čerstvost");
      if (e.id === "lead-odvarova" || e.position === "Pekař") f.push("Pekárna");
      return { ...e, focus: f };
    }));
  }, [staff, staffReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Manažer (Matyáš) má zaměření Čerstvost – nastaví se jednou, pak jde v Trainingu odebrat.
  const [mgrFreshSet, setMgrFreshSet] = usePersisted<boolean>("sms-mgr-fresh-v1", false, (x) => typeof x === "boolean");
  useEffect(() => {
    if (!staffReady || mgrFreshSet) return;
    const m = staff.find((e) => e.id === MANAGER_ID);
    if (!m) return;
    if (!hasFocus(m, "Čerstvost")) setStaff((list) => list.map((e) => (e.id === MANAGER_ID ? { ...e, focus: [...(e.focus ?? []), "Čerstvost"] } : e)));
    setMgrFreshSet(true);
  }, [staff, staffReady, mgrFreshSet]); // eslint-disable-line react-hooks/exhaustive-deps

  // Nové pozice: staré „Skladník“, „Specialista čerstvosti“, „Dokumentace“ v profilech zaměstnanců převést.
  useEffect(() => {
    if (!staffReady) return;
    const bad = (e: Employee) => !!e.position && normEmpPos(e.position) !== e.position;
    if (staff.some(bad)) {
      setStaff((list) => list.map((e) => (bad(e) ? { ...e, position: normEmpPos(e.position as string) } : e)));
    }
  }, [staff, staffReady]); // eslint-disable-line react-hooks/exhaustive-deps



  const clock = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

  const nowMin = hour * 60 + minute;
  // Po půlnoci ještě běží noční (přespůlnoční) směna z předchozího dne.
  const prevPlan = useMemo(
    () => (day > 1 ? cleanPlan(dayPlans[String(day - 1)] ?? plan, new Set(employees.map((e) => e.id))) : []),
    [plan, dayPlans, day, employees]
  );
  const activeShifts = [
    ...safePlan.filter((s) => shiftCovers(s, nowMin) && !(isOvernight(s) && nowMin < toMin(s.end))),
    // Označí se „@prev“, aby úpravy (přesuny, náhrady) šly do plánu včerejška, kam směna patří.
    ...prevPlan.filter((s) => isOvernight(s) && nowMin < toMin(s.end)).map((s) => ({ ...s, id: `${s.id}${PREV_SHIFT}` })),
  ];
  // Kdo je teď opravdu v práci: u lidí s vlastním časem (Docházka → Časová osa) rozhoduje jejich čas, ne čas směny.
  const dutyIds = new Set(
    [
      ...activeShifts.flatMap((s) => s.members.filter((x) => !hasOwnTime(x) || memberCovers(s, x, nowMin)).map((x) => x.employeeId)),
      ...shiftsAtMin(safePlan, nowMin).filter((s) => !shiftCovers(s, nowMin)).flatMap((s) => s.members.map((x) => x.employeeId)),
    ].filter((id) => isPresent(employees.find((e) => e.id === id)))
  );
  const workingCount = dutyIds.size;
  const openFixes = attFixes.filter((x) => x.state === "Čeká").length;
  // Kdo má teď na směně čerstvost (dělá večerní slevu pečiva).
  const freshMember = activeShifts.flatMap((s) => s.members).find((m) => m.fresh && dutyIds.has(m.employeeId));
  const freshName = freshMember ? employees.find((e) => e.id === freshMember.employeeId)?.name ?? null : null;
  const unread = mails.filter((x) => !x.sent && !x.archived && !x.read && !x.help).length;
  const bossUnread = bossMsgs.filter((m) => m.from === "boss" && m.ms > bossSeen).length;
  const chatUnread = Object.entries(chats).reduce((n, [id, list]) => n + list.filter((m) => m.from === "them" && m.ms > (chatSeen[id] ?? 0)).length, 0);
  const openHelp = mails.filter((x) => x.help && !x.help.sent && x.status !== "Vyřešený").length;
  const trainingAlerts = staff.filter((e) => inOnboarding(e) && !e.onboarding?.trainerId).length + trainerApps.filter((a) => a.state === "Čeká").length;
  const stamp = `Den ${day} · ${clock}`;
  const absHour = (day - 1) * 24 + hour;
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? "Zaměstnanec";

  const addEvent = (icon: string, tone: GameEvent["tone"], title: string, text: string) =>
    setEvents((list) => [{ id: crypto.randomUUID(), icon, tone, title, text, time: clock }, ...list].slice(0, 30));
  const logFor = (id: string, change: Partial<Omit<EmpStats, "log">>, entry?: string) =>
    setStats((all) => addStats(all, id, change, entry ? `${stamp} · ${entry}` : undefined));

  // Každá změna úseku během směny se zapíše do událostí i do profilu zaměstnance.
  // Směna, která teď běží (i včerejší noční po půlnoci), jinak dnešní podle plánu.
  const findShift = (id: string) => activeShifts.find((s) => s.id === id) ?? safePlan.find((s) => s.id === id);
  // Úprava jedné směny v plánu, kam patří: dnešní, nebo včerejší u noční směny po půlnoci.
  const editShift = (id: string, fn: (s: Shift) => Shift) => {
    if (id.endsWith(PREV_SHIFT)) {
      const base = id.slice(0, -PREV_SHIFT.length);
      const key = String(day - 1);
      return setDayPlans((dp) => ({ ...dp, [key]: (dp[key] ?? plan).map((s) => (s.id === base ? fn(s) : s)) }));
    }
    setTodayPlan((list) => list.map((s) => (s.id === id ? fn(s) : s)));
  };
  // Inventura: tým během směny plní úkoly, po skončení se vyhodnotí a opraví sklad.
  const invDoneRef = useRef(new Set<string>());
  const [invReport, setInvReport] = useState<InvReport | null>(null);
  // Poslední dokončená inventura (protokol se ukládá do plánu toho dne).
  const lastInv = useMemo(() => {
    let best: InvReport | null = null;
    Object.values(dayPlans).forEach((list) => list.forEach((s) => { const rep = s.inventory?.report; if (rep && (!best || rep.day > best.day)) best = rep; }));
    return best as InvReport | null;
  }, [dayPlans]);
  // Průběh inventury po minutách: každý dělá svůj úkol vlastním tempem, volní si sami berou další.
  const invTickRef = useRef<number | null>(null);
  useEffect(() => {
    if (!clockReady) return;
    const abs = (day - 1) * 1440 + nowMin;
    const last = invTickRef.current;
    if (last == null || abs < last) { invTickRef.current = abs; return; }
    const elapsed = Math.min(180, abs - last);
    if (elapsed < 1) return;
    invTickRef.current = abs;
    activeShifts.filter((s) => s.inventory && !s.inventory.result).forEach((s) => {
      editShift(s.id, (x) => {
        if (!x.inventory) return x;
        const tasks = x.inventory.tasks.map((t) => ({ ...t }));
        const here = x.members.filter((m) => isPresent(employees.find((e) => e.id === m.employeeId)));
        let changed = false;
        here.forEach((m) => {
          const e = employees.find((q) => q.id === m.employeeId);
          const sp = invSpeed(e);
          let budget = elapsed; // minuty práce, které má člověk k dispozici
          while (budget > 0) {
            let t = tasks.find((q) => !q.done && q.who === m.employeeId);
            if (!t) {
              // Volný – vezme si další nepřidělený úkol (vedení inventury raději kontrolu, pokladny a protokol).
              const free = tasks.filter((q) => !q.done && !q.who);
              const pref = m.position === "Inventura vedení" ? free.find((q) => /Kontrolní|protokol|pokladny|Uzavřít/i.test(q.text)) : free.find((q) => !/protokol/i.test(q.text));
              t = pref ?? free[0];
              if (!t) break;
              t.who = m.employeeId; t.progress = 0; changed = true;
            }
            const need = ((100 - (t.progress ?? 0)) / 100) * invTaskMins(t.text) / sp; // minut do konce
            if (budget >= need) { t.progress = 100; t.done = true; t.by = "auto"; budget -= need; }
            else { t.progress = Math.min(99.9, (t.progress ?? 0) + (budget * sp / invTaskMins(t.text)) * 100); budget = 0; }
            changed = true;
          }
        });
        return changed ? { ...x, inventory: { ...x.inventory, tasks } } : x;
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowMin, day, clockReady]);
  useEffect(() => {
    if (!clockReady) return;
    // 2) Skončená inventura (dnešní bez přesahu přes půlnoc, nebo včerejší) – vyhodnocení.
    const ended: { s: Shift; id: string }[] = [
      ...safePlan.filter((s) => s.inventory && !s.inventory.result && !isOvernight(s) && nowMin >= toMin(s.end)).map((s) => ({ s, id: s.id })),
      ...prevPlan.filter((s) => s.inventory && !s.inventory.result && (!isOvernight(s) || nowMin >= toMin(s.end))).map((s) => ({ s, id: `${s.id}${PREV_SHIFT}` })),
    ];
    ended.forEach(({ s, id }) => {
      if (invDoneRef.current.has(id)) return;
      invDoneRef.current.add(id);
      const tasks = s.inventory!.tasks;
      const missing = tasks.filter((t) => !t.done);
      if (missing.length) {
        const result = `✕ Inventura nedokončená – nesplněno ${missing.length} z ${tasks.length} úkolů. Stav skladu nejde potvrdit.`;
        editShift(id, (x) => (x.inventory ? { ...x, inventory: { ...x.inventory, result, ok: false } } : x));
        addEvent("📋", "red", "Inventura nedokončená", `Chybí: ${missing.slice(0, 3).map((t) => t.text).join(", ")}${missing.length > 3 ? ` a další (${missing.length - 3})` : ""}`);
        return;
      }
      // Hotovo: najdou se rozdíly (manko / přebytek) a sklad se opraví na skutečný stav.
      // Každá položka: účetní stav (regál + sklad) → skutečný stav po přepočtu. Prošlé z regálu se rovnou odepíše.
      const lines: InvLine[] = products.map((p) => {
        const book = p.shelf + p.warehouse;
        const expired = p.shelf > 0 && p.expires < day ? p.shelf : 0;
        let real = book - expired;
        if (real > 0 && Math.random() < 0.18) real = Math.max(0, real + (Math.random() < 0.7 ? -1 : 1) * (1 + Math.floor(Math.random() * 3)));
        else if (real === 0 && Math.random() < 0.03) real = 1 + Math.floor(Math.random() * 2);
        return { id: p.id, name: p.name, category: p.category, price: p.price, book, real, expired };
      });
      const byLine = new Map(lines.map((l) => [l.id, l]));
      setProducts((list) => list.map((p) => {
        const l = byLine.get(p.id);
        if (!l || (l.real === l.book - l.expired && !l.expired)) return p;
        // Rozdíl se srovná nejdřív ve skladu, co tam nestačí, z regálu.
        let shelf = p.shelf - l.expired;
        let wh = p.warehouse;
        let diff = l.real - (l.book - l.expired);
        if (diff >= 0) wh += diff;
        else { const fromWh = Math.min(wh, -diff); wh -= fromWh; diff += fromWh; shelf = Math.max(0, shelf + diff); }
        return { ...p, shelf, warehouse: wh, ...(l.expired && shelf === 0 ? { discount: false, discountPct: undefined } : {}) };
      }));
      let manko = 0, plus = 0;
      lines.forEach((l) => { const d = (l.real - (l.book - l.expired)) * l.price; if (d < 0) manko -= d; else plus += d; });
      const fixed = lines.filter((l) => l.real !== l.book - l.expired).length;
      const report: InvReport = {
        day: s.id === id ? day : day - 1, date: dateOf(s.id === id ? day : day - 1), start: s.start, end: s.end,
        people: s.members.map((m) => nameOf(m.employeeId)).filter(Boolean), lines,
        tasksDone: tasks.filter((t) => t.done).length, tasksTotal: tasks.length,
      };
      const result = `✓ Inventura dokončena · rozdíl u ${fixed} položek · manko ${money(manko)} · přebytek ${money(plus)} · výsledek ${money(plus - manko)}`;
      editShift(id, (x) => (x.inventory ? { ...x, inventory: { ...x.inventory, result, ok: true, report } } : x));
      addEvent("📋", manko - plus > 2000 ? "red" : "green", "Inventura dokončena", `Rozdíl u ${fixed} položek · manko ${money(manko)} · přebytek ${money(plus)} – protokol je v Přehledu i v plánu směn`);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [absHour, clockReady]);
  const setShiftMembers = (id: string, members: Member[]) => {
    const old = findShift(id);
    old?.members.forEach((o) => {
      const n = members.find((x) => x.employeeId === o.employeeId);
      if (n && n.position !== o.position) {
        addEvent("⇄", "gold", `${nameOf(o.employeeId)} přesunut(a)`, `${o.position} → ${n.position}`);
        logFor(o.employeeId, { moves: 1 }, `Přesun: ${o.position} → ${n.position}`);
      }
      if (n && n.coversCash && !o.coversCash && n.position !== "Hlavní pokladní") {
        logFor(o.employeeId, {}, "Určen(a) na druhou pokladnu");
      }
    });
    editShift(id, (s) => ({ ...s, members }));
  };
  const moveEmployee = (shiftId: string, employeeId: string, to: Position) => {
    const s = findShift(shiftId);
    if (!s) return;
    setShiftMembers(shiftId, s.members.map((x) => (x.employeeId === employeeId ? { ...x, position: to } : x)));
    setNotice(`${nameOf(employeeId)} jde na úsek ${to}.`);
  };
  const assignCash = (shiftId: string, employeeId: string) => {
    const s = findShift(shiftId);
    if (!s) return;
    setShiftMembers(shiftId, s.members.map((x) => (x.employeeId === employeeId ? { ...x, coversCash: true } : x)));
    addEvent("Kč", "gold", "Druhá pokladna posílena", `${nameOf(employeeId)} bude odbíhat na pokladnu.`);
  };
  const replaceAbsent = (shiftId: string, absentId: string, newId: string) => {
    const s = findShift(shiftId);
    const old = s?.members.find((x) => x.employeeId === absentId);
    if (!s || !old || !newId) return;
    editShift(shiftId, (x) => ({ ...x, members: [...x.members.filter((m) => m.employeeId !== absentId), { ...old, employeeId: newId }] }));
    addEvent("♙", "green", "Náhrada povolána", `${nameOf(newId)} za ${nameOf(absentId)} (${old.position})`);
    logFor(newId, {}, `Povolán(a) jako náhrada na směnu ${s.name} (${old.position})`);
    setNotice(`${nameOf(newId)} nastupuje místo ${nameOf(absentId)}.`);
  };
  const sendToFix = (employeeId: string, what: string) => {
    addEvent("⚙", "gold", "Úkol přidělen", `${nameOf(employeeId)} napravuje: ${what}`);
    logFor(employeeId, { tasks: 1 }, `Úkol: náprava – ${what}`);
    setNotice(`${nameOf(employeeId)} jde napravit: ${what}.`);
  };
  const finishTask = (key: string, message: string) => {
    setTasksDone((d) => ({ ...d, [key]: day }));
    setOpenTask(null);
    setNotice(message);
  };

  /* --- Finance a personalistika: akce --- */
  const pushTx = (kind: Tx["kind"], category: string, amount: number, note: string, cashless = false) =>
    setTxs((list) => [{ id: crypto.randomUUID(), day, time: clock, kind, category, amount: Math.round(amount), note, cashless }, ...list].slice(0, 1500));
  const addManualTx = (kind: Tx["kind"], category: string, amount: number, note: string) => {
    pushTx(kind, category, amount, note);
    setCash((c) => c + (kind === "Příjem" ? amount : -amount));
    setToday((a) => (kind === "Příjem" ? { ...a, income: a.income + amount } : { ...a, extra: a.extra + amount }));
    addEvent("Kč", kind === "Příjem" ? "green" : "red", `${kind}: ${category}`, `${money(amount)} · ${note}`);
    setNotice(`Zapsáno: ${kind.toLowerCase()} ${money(amount)} (${category}).`);
  };

  // Nástup: zaměstnanec se rovnou zařadí do směny, kde jeho pozice chybí, a začne se počítat do mezd.
  const hireEmployee = ({ name, contract, amount, position, performance, skills, trainingQueue, workDays, role }: HireData) => {
    const id = crypto.randomUUID();
    const employee: Employee = {
      id, name, contract, position, status: "Aktivní", performance: performance ?? 70, hiredDay: day, skills, trainingQueue, workDays,
      onboarding: contract === "HPP" ? startOnboarding(skills, day) : undefined,
      salary: contract === "HPP" ? amount : 0,
      rate: contract === "HPP" ? undefined : amount,
      role,
      history: [{ day, text: `Nástup – ${contract}, ${contract === "HPP" ? `${money(amount)} měsíčně` : `${money(amount)} za hodinu`}, ${role ?? position}` }],
    };
    setStaff((list) => [...list, employee]);
    const target = safePlan.find((s) => coverageOf(s.members, employees, needsOf(s)).missing.some((m) => m.position === position));
    if (target) {
      setAllPlans((list) => list.map((s) => (s.id === target.id && !s.members.some((m) => m.employeeId === id) ? { ...s, members: [...s.members, { employeeId: id, position, coversCash: false }] } : s)));
    }
    addEvent("♙", "green", `Nástup: ${name}`, `${contract} · ${role ? `${role} · ` : ""}${position}${target ? ` · ${target.name} směna` : ""}`);
    setNotice(target
      ? `${name} nastoupil(a) a byl(a) automaticky zařazen(a) na směnu ${target.name} (${position}), kde tahle pozice chyběla.`
      : `${name} nastoupil(a). Žádné směně tahle pozice nechybí – zařaď ho/ji ručně v Plánu směn.`);
  };

  const terminateEmployee = (id: string) => {
    const e = employees.find((x) => x.id === id);
    if (!e) return;
    setStaff((list) => list.map((x) => (x.id === id
      ? { ...x, terminatedDay: day, history: [...(x.history ?? []), { day, text: "Ukončení pracovního poměru" }] }
      : x)));
    addEvent("×", "red", `Ukončen pracovní poměr`, `${e.name} · ${e.contract}`);
    setNotice(`Pracovní poměr se zaměstnancem ${e.name} byl ukončen. Mzda za odpracované dny se vyplatí s měsíční výplatou.`);
  };

  const updateEmployee = (id: string, change: Partial<Employee>, note: string) => {
    setStaff((list) => list.map((x) => (x.id === id ? { ...x, ...change, history: [...(x.history ?? []), { day, text: note }] } : x)));
    if (change.position) {
      setAllPlans((list) => list.map((s) => ({
        ...s,
        members: s.members.map((m) => (m.employeeId === id ? { ...m, position: change.position as Position } : m)),
      })));
    }
    logFor(id, {}, note);
    addEvent("✎", "gold", `Změna: ${nameOf(id)}`, note);
    setNotice(`${nameOf(id)}: ${note}.`);
  };

  // Vedení prodejny je v týmu vždy – když chybí (nový začátek), doplní se i do směn.
  useEffect(() => {
    if (!staffReady || !planReady) return;
    const missingMgmt = MANAGEMENT.filter((m) => !staff.some((e) => e.id === m.id));
    if (missingMgmt.length) setStaff((list) => [...missingMgmt, ...list.filter((e) => !missingMgmt.some((m) => m.id === e.id))]);
    const missing = LEADERS.filter((l) => !staff.some((e) => e.id === l.id));
    if (missing.length === 0) return;
    setStaff((list) => [...list.filter((e) => !missing.some((l) => l.id === e.id)), ...missing.map(leaderEmployee)]);
    setAllPlans((list) => list.map((s) => {
      const add = missing
        .filter((l) => s.name.trim().toLowerCase().startsWith(l.shiftName.toLowerCase().slice(0, 4)))
        .filter((l) => !list.some((x) => x.members.some((m) => m.employeeId === l.id)))
        .map((l) => ({ employeeId: l.id, position: "Vedení směny" as Position, coversCash: false }));
      return add.length ? { ...s, members: [...add, ...s.members] } : s;
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffReady, planReady, staff]);

  // Vedení směny smí dělat jen vedoucí, zástupce a manažeři – ostatní se automaticky přeřadí (i ve starých datech).
  useEffect(() => {
    if (!staffReady || !planReady) return;
    const byId = new Map(staff.map((e) => [e.id, e]));
    setPlan((list) => fixLeadership(list, byId));
    setDayPlans((dp) => {
      let changed = false;
      const next = Object.fromEntries(Object.entries(dp).map(([k, v]) => {
        const f = fixLeadership(v, byId);
        if (f !== v) changed = true;
        return [k, f];
      }));
      return changed ? next : dp;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffReady, planReady, staff, plan, dayPlans]);

  // Staré plány jednotlivých dnů (víc než 14 dní zpět) mažeme.
  useEffect(() => {
    if (Object.keys(dayPlans).some((k) => Number(k) < day - 14)) {
      setDayPlans((dp) => Object.fromEntries(Object.entries(dp).filter(([k]) => Number(k) >= day - 14)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

  // Půjčení lidé jsou „Aktivní“ jen ve dny výpomoci; brigádníky jde plánovat kdykoli.
  useEffect(() => {
    if (!staffReady) return;
    setStaff((list) => {
      let changed = false;
      const next = list.map((e) => {
        if (e.terminatedDay != null) return e;
        if (e.external) return e;
        if (e.guestOf) {
          const gd = e.guestDays ?? [];
          // Po posledním dni výpomoci se vrací na svou prodejnu (zůstane v historii mezd).
          if (gd.length === 0 || Math.max(...gd) < day) { changed = true; return { ...e, terminatedDay: gd.length ? Math.max(...gd) : day - 1 }; }
          const here = gd.includes(day);
          if (!here && e.status === "Aktivní") { changed = true; return { ...e, status: "Volno" as Status }; }
          if (here && e.status === "Volno") { changed = true; return { ...e, status: "Aktivní" as Status }; }
          return e;
        }
        // Domluvené dny brigádníka jsou jen doporučení – naplánovat ho jde kdykoli (dřív dostal automaticky „Volno“).
        if (isBrigadnik(e) && e.status === "Volno") { changed = true; return { ...e, status: "Aktivní" as Status }; }
        return e;
      });
      return changed ? next : list;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, staffReady, staff]);

  // Nabídka místa uchazeči: přijme, nebo odmítne podle toho, jak sedí mzda a smlouva.
  const offerCandidate = (candidateId: string, offer: Offer) => {
    const c = candidates.find((x) => x.id === candidateId);
    if (!c) return;
    const ratio = offer.amount / c.expected - (offer.contract !== c.contract ? 0.05 : 0);
    const comparable = (offer.contract === "HPP") === (c.contract === "HPP");
    if (!comparable && offer.contract === "HPP" && offer.amount < 1000) {
      return setNotice("U HPP zadej měsíční mzdu, ne hodinovou sazbu.");
    }
    const roleCut = c.wantsRole ? (!offer.role ? 0.25 : c.wantsRole === "Vedoucí směny" && offer.role === "Zástupce vedoucího" ? 0.06 : 0) : 0;
    const effective = (comparable ? ratio : offer.contract === "HPP" ? offer.amount / (c.expected * 170) : (offer.amount * 170) / c.expected) - roleCut;
    if (effective < 0.85) {
      setCandidates((list) => list.filter((x) => x.id !== candidateId));
      addEvent("×", "red", `Uchazeč odmítl: ${c.name}`, roleCut >= 0.25 ? `Hlásil(a) se na ${c.wantsRole?.toLowerCase()}, ale nabídka byla bez funkce` : `Nabídka ${Math.round(effective * 100)} % očekávání byla moc nízká`);
      return setNotice(roleCut >= 0.25 ? `${c.name} nabídku odmítl(a) – hlásil(a) se na ${c.wantsRole?.toLowerCase()}, ne na běžné místo.` : `${c.name} nabídku odmítl(a) – čekal(a) víc. Uchazeč(ka) odešel/odešla.`);
    }
    const base = 50 + skillAvg(c.skills) * 6 + (skillFor(c.skills, offer.position) - 3) * 4;
    const mood = effective < 1 ? -5 : effective >= 1.1 ? 3 : 0;
    const performance = Math.max(40, Math.min(98, Math.round(base + mood)));
    hireEmployee({
      name: c.name, contract: offer.contract, amount: offer.amount, position: offer.position,
      performance, skills: c.skills, trainingQueue: offer.trainingIds, workDays: offer.workDays, role: offer.role,
    });
    setCandidates((list) => list.filter((x) => x.id !== candidateId));
  };
  const rejectCandidate = (candidateId: string) => {
    const c = candidates.find((x) => x.id === candidateId);
    setCandidates((list) => list.filter((x) => x.id !== candidateId));
    if (c) setNotice(`Životopis uchazeče ${c.name} jsi odmítl(a).`);
  };
  const advertise = (lead = false) => {
    const cost = lead ? 3000 : 1500;
    pushTx("Výdaj", "Inzerce", cost, lead ? "Inzerát na vedoucího směny" : "Inzerát na volná místa");
    setCash((c) => c - cost);
    setToday((a) => ({ ...a, extra: a.extra + cost }));
    const n = lead ? 2 + (Math.random() < 0.5 ? 1 : 0) : 3;
    const fresh = Array.from({ length: n }, () => makeCandidate(day, lead ? true : undefined));
    setCandidates((list) => [...fresh, ...list].slice(0, 15));
    addEvent("✉", "gold", lead ? "Inzerát na vedoucího směny" : "Inzerát zveřejněn", `Přišlo ${n} nových životopisů · ${money(cost)}`);
    setNotice(lead ? `Inzerát na vedoucího směny je venku – přišlo ${n} životopisů od lidí se zkušeností s vedením.` : "Inzerát je venku – přišly 3 nové životopisy.");
  };

  /* --- Výpomoc na jiné prodejně --- */
  // Plán dne se počítá jednou a pamatuje, dokud se nezmění plán nebo lidi.
  const planDayCache = useMemo(() => new Map<number, Shift[]>(), [dayPlans, plan, employees]);
  const validIds = useMemo(() => new Set(employees.map((e) => e.id)), [employees]);
  const planOfDay = (d: number) => {
    let pl = planDayCache.get(d);
    if (!pl) { pl = cleanPlan(dayPlans[String(d)] ?? plan, validIds); planDayCache.set(d, pl); }
    return pl;
  };
  const helpEmployees = (d: number) => (d === day ? employees : expectedForDay(employees, leaves, d, loans));
  const sendHelp = (mailId: string, ids: string[]) => {
    const m = mails.find((x) => x.id === mailId);
    if (!m?.help) return;
    const h = m.help;
    const names = ids.map(nameOf);
    if (ids.length) {
      setLoans((list) => [...list.filter((l) => l.day >= day - 30), ...ids.map((id) => ({ employeeId: id, day: h.day, store: h.store }))]);
      setDayPlans((dp) => ({
        ...dp,
        [String(h.day)]: (dp[String(h.day)] ?? plan).map((s) => ({ ...s, members: s.members.filter((x) => !ids.includes(x.employeeId)) })),
      }));
      ids.forEach((id) => logFor(id, {}, `Výpomoc na prodejně ${h.store} (${dateOf(h.day)})`));
    }
    const text = ids.length ? `Posláno ${ids.length} z ${h.count}: ${names.join(", ")}` : `Nikoho jsme nemohli poslat (chtěli ${h.count})`;
    setMails((list) => list.map((x) => (x.id === mailId ? {
      ...x, help: { ...h, sent: ids }, status: "Vyřešený" as MailStatus, archived: true, read: true,
      note: `${x.note ? `${x.note}\n` : ""}${text}.`, history: [...x.history, `${stamp} · ${text}`],
    } : x)));
    addEvent(ids.length ? "♙" : "×", ids.length >= h.count ? "green" : "gold", `Výpomoc – ${h.store}`, text);
    setNotice(`${h.store}: ${text}.${ids.length && ids.length < h.count ? ` Chtěli ${h.count}, poslal(a) jsi méně – i to jim pomůže.` : ""}`);
  };
  // V den výpomoci je člověk na jiné prodejně (stav „Výpomoc“), potom se vrací.
  useEffect(() => {
    if (!staffReady) return;
    setStaff((list) => {
      let changed = false;
      const next = list.map((e) => {
        const away = loans.some((l) => l.employeeId === e.id && l.day === day);
        if (away && (e.status === "Aktivní" || e.status === "Volno")) { changed = true; return { ...e, status: "Výpomoc" as Status }; }
        if (!away && e.status === "Výpomoc") { changed = true; return { ...e, status: "Aktivní" as Status }; }
        return e;
      });
      return changed ? next : list;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, loans, staffReady, staff]);

  /* --- Odpovědi na odeslané e-maily (za 1–4 minuty reálného času) --- */
  const scheduleReply = (store: string, toName: string, subject: string, body: string) => {
    const r = makeReply(store, toName, subject, body);
    const id = crypto.randomUUID();
    const cleanSubject = subject.replace(/^(Re|Fwd): /, "");
    setPendingReplies((list) => [...list, {
      id, dueMs: Date.now() + devOffset() + (60 + Math.random() * 180) * 1000,
      store, fromName: r.fromName, subject: `Re: ${cleanSubject}`, body: r.body,
    }]);
    // Smysluplná odpověď od AI (stejně jako u Tomáše) – nahradí vestavěnou šablonu, pokud přijde včas.
    const orig = mails.find((m) => m.subject.replace(/^(Re|Fwd): /, "") === cleanSubject && !m.sent)?.body;
    const role = store === "Centrála" ? "pracuješ na centrále / v regionálním vedení řetězce"
      : store === "Zákazník" ? "jsi zákazník prodejny"
      : store === "Dodavatel" ? "jsi dodavatel zboží pro prodejnu"
      : `jsi vedoucí jiné prodejny v regionu (${store})`;
    const system = [
      `Jsi ${r.fromName} a ${role}. Odpovídáš e-mailem manažerovi prodejny ${MY_STORE} (Matyáš Tibitanzl).`,
      "Odpověz česky, smysluplně a konkrétně přímo na to, co píše nebo na co se ptá (2–5 vět). Když se ptá, odpověz na otázku; když něco žádá, řekni, jestli a jak to zařídíš. Formát e-mailu: oslovení, text, pozdrav a podpis jménem.",
      "Nevymýšlej si přesná čísla ani termíny, které z kontextu neznáš – raději řekni, že to ověříš.",
      store === "Centrála" ? `Stav jeho prodejny:\n${storeContext()}` : "",
    ].filter(Boolean).join("\n");
    askAI(system, [{ role: "user", content: `Předmět: ${cleanSubject}\n${orig ? `Původní e-mail:\n${orig}\n\n` : ""}Jeho zpráva:\n${body}` }])
      .then((t) => { if (t) setPendingReplies((list) => list.map((x) => (x.id === id ? { ...x, body: t } : x))); });
  };

  /* --- Školení v zázemí --- */
  const sendToTraining = (employeeId: string, trainingId: string) => {
    const e = employees.find((x) => x.id === employeeId);
    const tr = trainings.find((x) => x.id === trainingId);
    if (!e || !tr) return;
    if (!dutyIds.has(employeeId) || e.status !== "Aktivní") return setNotice(`${e.name} teď není na směně – na školení jde poslat jen člověka, který je v práci.`);
    if (sessions.some((x) => x.employeeId === employeeId)) return setNotice(`${e.name} už je na jiném školení.`);
    const min = trainingMinutes(tr);
    setSessions((list) => [...list, { employeeId, trainingId, startMs: Date.now() + devOffset(), durationMs: min * 60000 }]);
    setStaff((list) => list.map((x) => (x.id === employeeId ? { ...x, status: "Školení" as Status } : x)));
    addEvent("✎", "gold", `${e.name} jde do zázemí`, `Školení „${tr.name}“ · ${min} min · na úseku teď chybí`);
    logFor(employeeId, {}, `Poslán(a) na školení „${tr.name}“ (${min} min)`);
    setNotice(`${e.name} jde do zázemí na školení „${tr.name}“ na ${min} min. Na svém úseku teď chybí.`);
  };

  /* --- Training: trenéři a zaučení --- */
  const assignTrainer = (traineeId: string, trainerId: string, by = "") => {
    const trainee = staff.find((e) => e.id === traineeId);
    const trainer = staff.find((e) => e.id === trainerId);
    if (!trainee?.onboarding || !trainer || trainee.onboarding.trainerId === trainerId) return;
    const prev = trainee.onboarding.trainerId;
    setStaff((list) => list.map((e) => {
      if (e.id === traineeId && e.onboarding) return { ...e, onboarding: { ...e.onboarding, trainerId } };
      if (e.id === prev) return { ...e, bonuses: (e.bonuses ?? []).filter((b) => b.traineeId !== traineeId) };
      if (e.id === trainerId) return { ...e, bonuses: [...(e.bonuses ?? []), { day, amount: TRAINER_BONUS, note: `Trenér – ${trainee.name}`, traineeId }] };
      return e;
    }));
    logFor(trainerId, {}, `Trenér pro ${trainee.name} (+${money(TRAINER_BONUS)})`);
    logFor(traineeId, {}, `Trenér: ${trainer.name}`);
    addEvent("◎", "green", `Trenér přidělen${by ? ` (${by})` : ""}`, `${trainer.name} zaučuje ${trainee.name} · +${money(TRAINER_BONUS)}`);
    if (!by) setNotice(`${trainer.name} bude zaučovat ${trainee.name}. Do výplaty dostane +${money(TRAINER_BONUS)}.`);
  };
  // Chat s regionálním manažerem: odpověď přijde vždy do minuty.
  /* --- Výpovědi: přemluvit / přijmout / ukončit hned --- */
  const persuade = (id: string, how: "bonus" | "raise") => {
    const e = staff.find((x) => x.id === id);
    if (!e?.resign || e.resign.state !== "Podaná") return;
    if ((e.resign.tries ?? 0) >= 2) return setNotice(`${e.name} už se nechce bavit – rozhodl(a) se.`);
    const bonus = isBrigadnik(e) ? 1000 : 2000;
    const p = RESIGN_PERSUADE[e.resign.cause][how];
    const ok = Math.random() < p;
    const rec: DiscRec | null = how === "bonus" ? { id: crypto.randomUUID(), day, kind: "Bonus", reason: "aby zůstal(a)", amount: bonus, by: "Matyáš Tibitanzl" } : null;
    setStaff((list) => list.map((x) => {
      if (x.id !== id || !x.resign) return x;
      let y: Employee = { ...x, resign: { ...x.resign, tries: (x.resign.tries ?? 0) + 1, state: ok ? "Stažená" : "Podaná", day: ok ? day : x.resign.day } };
      if (rec) y = applyDisc(y, rec);
      if (how === "raise") y = isBrigadnik(y) ? { ...y, rate: Math.round((y.rate ?? rateOf(y)) * 1.1) } : { ...y, salary: Math.round(y.salary * 1.1 / 100) * 100 };
      return { ...y, history: [...(y.history ?? []), { day, text: `${how === "bonus" ? `Nabídnut bonus ${money(bonus)}` : "Přidáno 10 % na mzdě"} – ${ok ? "výpověď stáhl(a)" : "i tak odchází"}` }] };
    }));
    addEvent(ok ? "✓" : "×", ok ? "green" : "red", ok ? `${e.name} zůstává` : `${e.name} i tak odchází`, how === "bonus" ? `Bonus ${money(bonus)}` : "Přidáno 10 % na mzdě");
    setNotice(ok ? `${e.name}: „Dobře, tak to ještě zkusím.“ Výpověď stažena.` : `${e.name}: „Díky, ale už jsem rozhodnutý(á).“ ${(e.resign.tries ?? 0) + 1 >= 2 ? "Další pokus už nemá smysl." : "Můžeš to zkusit ještě jednou."}`);
  };
  const acceptResign = (id: string, now: boolean) => {
    const e = staff.find((x) => x.id === id);
    if (!e?.resign) return;
    if (now) {
      setStaff((list) => list.map((x) => (x.id === id ? { ...x, terminatedDay: day, history: [...(x.history ?? []), { day, text: "Odchod dohodou ihned (výpověď)" }] } : x)));
      addEvent("×", "red", `Odešel(a): ${e.name}`, "Dohodou ihned");
      setNotice(`${e.name} odchází hned dnes.`);
    } else {
      setStaff((list) => list.map((x) => (x.id === id && x.resign ? { ...x, resign: { ...x.resign, tries: 2 } } : x)));
      setNotice(`Výpověď přijata – ${e.name} bude chodit do ${dateOf(e.resign.lastDay)}.`);
    }
  };

  /* --- Docházka: vlastní čas člověka ve směně a korektury čipování --- */
  const setMemberTime = (d: number, shiftId: string, employeeId: string, from: string | null, to: string | null, scope: "day" | "template") => {
    const fn = (list: Shift[]) => list.map((s) => (s.id !== shiftId ? s : {
      ...s,
      members: s.members.map((x) => {
        if (x.employeeId !== employeeId) return x;
        const base: Member = { employeeId: x.employeeId, position: x.position, coversCash: x.coversCash, ...(x.fresh !== undefined ? { fresh: x.fresh } : {}) };
        return from && to && !(from === s.start && to === s.end) ? { ...base, from, to } : base;
      }),
    }));
    if (scope === "template") setAllPlans(fn);
    else setDayPlans((dp) => ({ ...dp, [String(d)]: fn(dp[String(d)] ?? plan) }));
    const who = nameOf(employeeId);
    setNotice(from && to ? `${who}: čas ${from}–${to}${scope === "template" ? " (šablona a další dny)" : ` · ${dateOf(d)}`}.` : `${who}: zpět na čas směny.`);
  };
  const resolveAttFix = (id: string, from: string, to: string, pause: number) => {
    const f = attFixes.find((x) => x.id === id);
    if (!f || f.state !== "Čeká") return;
    const next = attFixes.map((x) => (x.id === id ? { ...x, state: "Opraveno" as const, fixedFrom: from, fixedTo: to, pause, fixedDay: day } : x));
    setAttFixes(next);
    if (f.kind !== "pauza") {
      // Opravený čas přepíše odpracované hodiny toho dne (podle nich se počítá mzda).
      const h = Math.max(0, Math.round(spanHours(from, to)));
      setAtt((a) => {
        const rec = a[String(f.day)]?.[f.employeeId];
        return rec && rec.h !== h ? { ...a, [String(f.day)]: { ...a[String(f.day)], [f.employeeId]: { ...rec, h } } } : a;
      });
    }
    logFor(f.employeeId, {}, `Opravena docházka za ${dateOf(f.day)} (${ATT_FIX_TEXT[f.kind].toLowerCase()}): ${from}–${to}${pause ? `, pauza ${pause} min` : ""}`);
    if (f.mailId && !next.some((x) => x.mailId === f.mailId && x.state === "Čeká")) {
      setMails((list) => list.map((m) => (m.id === f.mailId && m.status !== "Vyřešený"
        ? { ...m, status: "Vyřešený" as MailStatus, archived: true, read: true, history: [...m.history, `${stamp} · Všechny záznamy docházky opraveny`] } : m)));
      setNotice("Všechny záznamy z e-mailu HR jsou opravené – e-mail je vyřešený.");
    } else {
      setNotice(`Docházka opravena: ${nameOf(f.employeeId)} · ${dateOf(f.day)}.`);
    }
  };

  /* --- Kázeň a odměny --- */
  const giveDiscipline = (employeeId: string, kind: DiscKind, reason: string, amount?: number, by = "Matyáš Tibitanzl") => {
    const e = staff.find((x) => x.id === employeeId);
    if (!e) return;
    const rec: DiscRec = { id: crypto.randomUUID(), day, kind, reason, amount, by };
    setStaff((list) => list.map((x) => (x.id === employeeId ? applyDisc(x, rec) : x)));
    logFor(employeeId, {}, `${kind}${amount ? ` ${money(amount)}` : ""}: ${reason}`);
    addEvent(DISC_INFO[kind].icon, PENALTIES.includes(kind) ? "red" : "green", `${kind}: ${e.name}`, `${reason}${amount ? ` · ${money(amount)}` : ""}${by !== "Matyáš Tibitanzl" ? ` · udělil(a) ${by}` : ""}`);
    if (by === "Matyáš Tibitanzl") setNotice(`${e.name}: ${kind.toLowerCase()}${amount ? ` ${money(amount)}` : ""} – ${reason}.`);
  };

  /* --- AI a WhatsApp s vedoucími --- */
  // Krátký popis stavu prodejny pro AI (jen skutečná data ze hry).
  const storeContext = () => {
    const names = (l: Product[]) => l.slice(0, 8).map((p) => p.name).join(", ") || "nic";
    const nm = (id: string) => employees.find((e) => e.id === id)?.name ?? "?";
    const cov = coverageOf(activeShifts.flatMap((sh) => sh.members), employees, sumNeeds(activeShifts));
    // Rozpis směny: kdo je na jaké pozici, kdo odbíhá na pokladnu, kdo dělá čerstvost, kdo chybí.
    const crew = (sh: Shift, staffList: Employee[]) => {
      const byIdL = new Map(staffList.map((e) => [e.id, e]));
      const byPos = new Map<string, string[]>();
      sh.members.forEach((m) => {
        const e = byIdL.get(m.employeeId);
        if (!e) return;
        const tags = [isBrigadnik(e) ? e.contract : "", m.fresh ? "specialista čerstvosti" : "", m.coversCash && m.position !== "Hlavní pokladní" ? "odbíhá na pokladny 2–4" : "",
          !isPresent(e) ? `NENÍ TU – ${e.status.toLowerCase()}` : "", stockTasks.some((t) => t.employeeId === e.id) ? `teď doplňuje ${products.find((p) => p.id === stockTasks.find((t) => t.employeeId === e.id)?.productId)?.name ?? ""}` : ""]
          .filter(Boolean).join(", ");
        byPos.set(m.position, [...(byPos.get(m.position) ?? []), `${e.name}${tags ? ` (${tags})` : ""}`]);
      });
      const c = coverageOf(sh.members, staffList, needsOf(sh));
      return `${sh.name} ${sh.start}–${sh.end}: ${[...byPos.entries()].map(([pos, l]) => `${pos}: ${l.join(", ")}`).join("; ") || "nikdo"}${c.missing.length ? ` → CHYBÍ ${missingText(c)}` : " → obsazeno"}.`;
    };
    const tmr = day + 1;
    const tmrStaff = expectedForDay(employees, leaves, tmr, loans);
    const away = employees.filter((e) => !e.guestOf && ["Dovolená", "Nemoc", "Výpomoc", "Školení"].includes(e.status));
    const lenkaE = employees.find((e) => e.id === LENKA_ID);
    const leadersOn = [LENKA_ID, ...LEADERS.map((l) => l.id)].filter((id) => chatOnDuty(id)).map(nm);
    return [
      `Den ${day} (${weekdayOf(day)} ${dateOf(day)}), ${clock}. Prodejna ${MY_STORE}.`,
      activeShifts.length
        ? `PRÁVĚ NA SMĚNĚ (celkem přítomno ${cov.present}${cov.missing.length ? `, chybí ${missingText(cov)}` : ", plně obsazeno"}):\n${activeShifts.map((sh) => `- ${crew(sh, employees)}`).join("\n")}`
        : "Teď neběží žádná směna (prodejna zavřená nebo nikdo není naplánovaný).",
      `Dnešní plán celý:\n${safePlan.map((sh) => `- ${crew(sh, employees)}`).join("\n") || "- nic"}`,
      `Zítřejší plán (${weekdayOf(tmr)} ${dateOf(tmr)}):\n${planOfDay(tmr).map((sh) => `- ${crew(sh, tmrStaff)}`).join("\n") || "- nic"}`,
      `Z vedení teď v práci: ${leadersOn.join(", ") || "nikdo"}${lenkaE ? ` (Lenka chodí 7:00–19:00)` : ""}.`,
      `Nepřítomní: ${away.map((e) => `${e.name} – ${e.status.toLowerCase()}${e.status === "Nemoc" && e.sickUntil ? ` do ${dateOf(e.sickUntil)}` : ""}`).join(", ") || "nikdo"}.`,
      `Podané výpovědi: ${employees.filter((e) => e.resign?.state === "Podaná").map((e) => `${e.name} (poslední den ${dateOf(e.resign!.lastDay)}, důvod: ${e.resign!.reason})`).join(", ") || "žádné"}.`,
      `Schválené dovolené v příštích 7 dnech: ${leaves.filter((l) => l.state === "Schváleno" && l.to >= day && l.from <= day + 7).map((l) => `${nm(l.employeeId)} ${dateOf(l.from)}–${dateOf(l.to)}`).join(", ") || "žádné"}. Čekající žádosti o volno: ${leaves.filter((l) => l.state === "Čeká").length}.`,
      `Prošlé v regálu: ${names(products.filter((p) => levelOf(p, day) === "expired"))}. Došlo: ${names(products.filter((p) => levelOf(p, day) === "out"))}. Dochází: ${names(products.filter((p) => levelOf(p, day) === "low"))}. Končí dnes/zítra: ${names(products.filter((p) => levelOf(p, day) === "soon"))}.`,
      `Zlevněné zboží: ${products.filter((p) => p.discount).map((p) => `${p.name} −${discPct(p)} %`).slice(0, 8).join(", ") || "nic"}.`,
      `Na cestě (objednáno): ${products.filter((p) => p.ordered > 0).map((p) => `${p.name} ${p.ordered} ks`).slice(0, 8).join(", ") || "nic"}.`,
      `Porouchané vybavení: ${equipment.filter((e) => e.broken).map((e) => `${e.name}${e.fixAt != null ? ` (opravuje ${e.fixBy})` : ""}`).join(", ") || "nic, vše funguje"}.`,
      `Dnes zatím: tržby ${money(today.revenue)}, zákazníků ${today.customers}, odpisy ${money(today.writeOffs)}. Zůstatek na účtu ${money(cash)}.`,
    ].join("\n");
  };
  // Zeptá se AI (src/app/api/boss/route.ts – stejný soubor jako Tomáš). Když není dostupná, vrátí null a použije se vestavěná odpověď.
  const askAI = async (system: string, messages: { role: "user" | "assistant"; content: string }[]): Promise<string | null> => {
    try {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 15000);
      const r = await fetch("/api/boss", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ system, messages }), signal: ctrl.signal });
      window.clearTimeout(timer);
      const j = (await r.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!r.ok || !j.text?.trim()) {
        // Proč AI neodpověděla – ukáže se ve WhatsAppu, ať je jasné, co opravit.
        setAiStatus(r.status === 404 ? "Soubor src/app/api/boss/route.ts na serveru chybí (404) – nahraj ho a znovu nasaď."
          : r.status === 400 ? "Na serveru je ještě starý api/boss/route.ts – nahraď ho novým a znovu nasaď."
          : r.status === 501 ? "Na serveru není nastavený klíč (GEMINI_API_KEY / GROQ_API_KEY / ANTHROPIC_API_KEY) – po přidání znovu nasaď."
          : `AI vrátila chybu ${r.status}${j.error ? ` (${j.error})` : ""} – odpovídají vestavěné odpovědi.`);
        return null;
      }
      setAiStatus(null);
      return j.text.trim();
    } catch {
      setAiStatus("AI se nepodařilo zavolat (síť / časový limit) – odpovídají vestavěné odpovědi.");
      return null;
    }
  };
  const chatOnDuty = (id: string) => {
    if (id === LENKA_ID) {
      const l = employees.find((e) => e.id === LENKA_ID);
      return !!l && isPresent(l) && hour >= 7 && hour <= 19;
    }
    return dutyIds.has(id);
  };
  const applyDiscount = (id: string, pct: number) => {
    const p = productOf(id);
    if (!p) return;
    patchProduct(id, { discount: true, discountPct: pct });
    addEvent("Kč", "gold", `Zlevněno: ${p.name} −${pct} %`, `${money2(p.price)} → ${money2(p.price * (1 - pct / 100))}`);
  };
  // Vedoucí si zprávu „převezme“: když je na směně, opravdu to v prodejně udělá.
  const runChatOrder = (cid: string, text: string) => {
    const contact = chatContacts(staff).find((c) => c.id === cid);
    const onDuty = chatOnDuty(cid);
    const it = parseChat(text, products);
    const done: string[] = [];
    const notes: string[] = [];
    const list = (l: Product[]) => `${l.slice(0, 5).map((p) => p.name).join(", ")}${l.length > 5 ? ` a dalších ${l.length - 5}` : ""}`;
    // Rozdělení práce na směně: kdo odbíhá na pokladnu, kdo dělá čerstvost, kdo jde na jakou pozici.
    const tn = normCz(text);
    const wantCash = /pokladn|kas[aeuy]\b|kasou|odbih/.test(tn) && !/hlavni pokladn/.test(tn) && !/nejde|nefung|porouch|rozbit/.test(tn);
    const wantFresh = /cerstvost|specialist/.test(tn);
    const undo = /nemus|zrus|uz ne\b|prestan|uz nebud|nebude|vrat|sundej|odeber/.test(tn);
    const posWanted: Position | null = /hlavni pokladn/.test(tn) ? "Hlavní pokladní"
      : /pekar|pekarn|pect|upec/.test(tn) && /(na|do) pekar|pekarem|pekarnu|bude pect|jde pect|at pece/.test(tn) ? "Pekař"
      : /(na|do) krabic|(na|k) doplnov|krabicovat/.test(tn) ? "Krabicování / doplňování"
      : /attendant/.test(tn) ? "Attendant"
      : /(na|do) vedeni|vest smenu|vedouci smeny/.test(tn) ? "Vedení směny" : null;
    const onShiftNow = activeShifts.flatMap((sh) => sh.members.map((m) => ({ sh, m, e: employees.find((x) => x.id === m.employeeId) })))
      .filter((x): x is { sh: Shift; m: Member; e: Employee } => !!x.e);
    // Koho se to týká: jména ve zprávě (i skloňovaná – Jakubovi, Petra…); když píšeš přímo zaměstnanci a nikoho nejmenuješ, týká se jeho.
    const stem = (w: string) => w.slice(0, Math.max(4, w.length - 2));
    let people = onShiftNow.filter(({ e }) => {
      const [first, ...rest] = normCz(e.name).split(" ");
      const last = rest.join(" ");
      return (first.length >= 3 && new RegExp(`\\b${stem(first)}`).test(tn)) || (last.length >= 4 && new RegExp(`\\b${stem(last)}`).test(tn));
    });
    // Když stejné křestní jméno má víc lidí a ve zprávě je i příjmení, vezmi jen ty s příjmením.
    if (people.length > 1) {
      const withLast = people.filter(({ e }) => { const last = normCz(e.name).split(" ").slice(1).join(" "); return last.length >= 4 && tn.includes(stem(last)); });
      if (withLast.length) people = withLast;
    }
    if (!people.length && contact?.kind === "emp" && (wantCash || wantFresh || posWanted)) people = onShiftNow.filter(({ e }) => e.id === cid);
    // Otázka („Kdo má čerstvost?“, „Má Jakub pokladnu?“) nikdy nic nemění – jen se odpoví.
    const isQuestion = /\?/.test(text) || /^(kdo|co|ma|je|jsou|kolik|kde|jak|dela|odbiha)\b/.test(tn);
    // Stejné křestní jméno u víc lidí bez příjmení → zeptat se, koho myslí.
    const firstOf = (e: Employee) => normCz(e.name).split(" ")[0];
    const ambiguous = people.length > 1 && new Set(people.map(({ e }) => firstOf(e))).size < people.length;
    const wantsAssign = !isQuestion && !ambiguous && people.length > 0 && (wantCash || wantFresh || !!posWanted);
    // Kázeň přes WhatsApp: „dej Jakubovi výtku za prošlé maso“, „pochval Evu“, „srážka 500 Kč Petrovi“.
    const discKind: DiscKind | "next" | null = /napomen/.test(tn) ? "Napomenutí" : /vytk/.test(tn) ? "Výtka" : /srazk|strhni|strhnout/.test(tn) ? "Srážka"
      : /pochval/.test(tn) ? "Pochvala" : /bonus|odmen/.test(tn) ? "Bonus" : /postih|potrestej|potrestat|trest/.test(tn) ? "next" : null;
    const discTargets = discKind ? employees.filter((e) => e.id !== MANAGER_ID && e.id !== cid && (() => {
      const [first, ...rest] = normCz(e.name).split(" ");
      const last = rest.join(" ");
      return (first.length >= 3 && new RegExp(`\\b${stem(first)}`).test(tn)) || (last.length >= 4 && new RegExp(`\\b${stem(last)}`).test(tn));
    })()) : [];
    const discOne = discTargets.length > 1 && discTargets.some((e) => normCz(e.name).split(" ").slice(1).some((l) => l.length >= 4 && tn.includes(stem(l))))
      ? discTargets.filter((e) => normCz(e.name).split(" ").slice(1).some((l) => l.length >= 4 && tn.includes(stem(l)))) : discTargets;
    const wantsDisc = !!discKind && !isQuestion && discOne.length >= 1;
    // Důvod postihu („za prošlé maso“) nemá spustit vyhazování ani doplňování – jde jen o kázeň.
    if (wantsDisc) { it.restock = false; it.discount = false; it.writeoff = false; it.order = false; it.fix = false; it.status = false; }
    const wantsAction = it.restock || it.discount || it.writeoff || it.order || it.fix || wantsAssign || wantsDisc;
    // Odpovědi na otázky „kdo…“ přímo z dat ze hry (AI je dostane jako fakt, bez AI je pošle vestavěná odpověď).
    const facts: string[] = [];
    if (isQuestion) {
      const present = onShiftNow.filter(({ e }) => isPresent(e));
      const by = (f: (x: { sh: Shift; m: Member; e: Employee }) => boolean) => {
        const l = present.filter(f);
        return l.length ? l.map(({ e, sh }) => `${e.name}${activeShifts.length > 1 ? ` (${sh.name.toLowerCase()})` : ""}`).join(", ") : "";
      };
      const plannedFresh = activeShifts.map((sh) => { const m = sh.members.find((y) => y.fresh); return m ? `${nameOf(m.employeeId)} (${sh.name.toLowerCase()})` : ""; }).filter(Boolean);
      if (!activeShifts.length && /cerstvost|pokladn|kas|pekar|smen|praci|tady|vede|krabic|attendant/.test(tn)) facts.push("teď neběží žádná směna, nikdo není v práci");
      else {
        if (/cerstvost|specialist/.test(tn)) facts.push(`specialista čerstvosti: ${by(({ m }) => !!m.fresh) || (plannedFresh.length ? `${plannedFresh.join(", ")} – ale teď tu není` : "nikdo, na směně není určený")}`);
        if (/pokladn|kas[aeuy]?\b|kasou|odbih/.test(tn)) facts.push(`hlavní pokladní: ${by(({ m }) => m.position === "Hlavní pokladní") || "nikdo"}; na pokladny 2–4 odbíhá: ${by(({ m }) => m.coversCash && m.position !== "Hlavní pokladní") || "nikdo"}`);
        if (/pekar|pekarn|pece/.test(tn)) facts.push(`na pekárně: ${by(({ m }) => m.position === "Pekař") || "nikdo"}`);
        if (/krabic|doplnuj/.test(tn)) facts.push(`na krabicování / doplňování: ${by(({ m }) => m.position === "Krabicování / doplňování") || "nikdo"}`);
        if (/attendant/.test(tn)) facts.push(`attendant: ${by(({ m }) => m.position === "Attendant") || "nikdo"}`);
        if (/vede|vedeni|vedouci/.test(tn)) facts.push(`vedení směny: ${by(({ m }) => m.position === "Vedení směny") || "nikdo"}`);
        if (/na smene|je v praci|jsou v praci|kdo je tady|kdo tu je|kdo dela|kdo pracuje/.test(tn)) facts.push(`na směně je: ${activeShifts.map((sh) => `${sh.name} – ${sh.members.filter((m) => isPresent(employees.find((e) => e.id === m.employeeId))).map((m) => `${nameOf(m.employeeId)} (${m.position})`).join(", ") || "nikdo"}`).join("; ")}`);
        if (/chybi|nemoc|nemocn|dovolen|neni tu|nikdo neprisel|kdo neni/.test(tn) && !/zbozi|regal|sklad/.test(tn)) {
          const away = employees.filter((e) => !e.guestOf && ["Nemoc", "Dovolená"].includes(e.status));
          const cov = coverageOf(activeShifts.flatMap((sh) => sh.members), employees, sumNeeds(activeShifts));
          facts.push(`nepřítomní: ${away.map((e) => `${e.name} (${e.status.toLowerCase()})`).join(", ") || "nikdo"}${cov.missing.length ? `; na směně chybí ${missingText(cov)}` : "; směna je obsazená"}`);
        }
        // Otázka na konkrétního člověka: „Má Jakub čerstvost?“, „Kde je Eva?“
        people.forEach(({ e, m, sh }) => facts.push(`${e.name}: ${sh.name.toLowerCase()} směna, pozice ${m.position}${m.fresh ? ", specialista čerstvosti" : ""}${m.coversCash && m.position !== "Hlavní pokladní" ? ", odbíhá na pokladny 2–4" : ""}${!isPresent(e) ? `, ale teď tu není (${e.status.toLowerCase()})` : ""}`));
      }
      if (facts.length) notes.push(...facts);
    }
    if (!onDuty && facts.length) {
      // Není v práci, ale na otázku podle plánu odpoví (nic přitom nemění).
      return { onDuty, done, notes, reply: `Teď nejsem v práci, ale podle systému: ${facts.join(". ")}.` };
    }
    if (!onDuty) {
      return {
        onDuty, done, notes,
        reply: wantsAction
          ? `Teď nejsem v práci, takže to hned nezařídím. Napiš to prosím někomu, kdo je na směně${cid !== LENKA_ID ? ", nebo Lence" : ""}.`
          : "Teď nejsem v práci, ozvu se, až budu na směně 🙂",
      };
    }
    if (wantsAssign) {
      people.forEach(({ sh, m, e }) => {
        const first = e.name.split(" ")[0];
        const mid = isMidShift(sh);
        if (posWanted && posWanted !== m.position) {
          if (!positionsFor(e, m.position, sh).some((p) => p.name === posWanted)) {
            notes.push(posWanted === "Pekař" ? `${first} nemůže na pekárnu – nemá zaměření pekárna` : posWanted === "Vedení směny" ? `${first} nemůže vést směnu – nemá vedoucí roli` : `${first} nemůže být na pozici ${posWanted}`);
          } else {
            editShift(sh.id, (x) => ({ ...x, members: x.members.map((y) => (y.employeeId === e.id ? { ...y, position: posWanted, coversCash: posWanted === "Hlavní pokladní" ? false : y.coversCash } : y)) }));
            logFor(e.id, { moves: 1 }, `Přesun přes WhatsApp: ${m.position} → ${posWanted}`);
            done.push(`${first} jde na ${posWanted === "Krabicování / doplňování" ? "krabicování" : posWanted.toLowerCase()}`);
          }
        }
        if (wantCash) {
          const pos = posWanted ?? m.position;
          if (mid) notes.push(`${first} je na mezisměně – tam se na pokladny 2–4 neodbíhá`);
          else if (pos === "Hlavní pokladní") notes.push(`${first} je hlavní pokladní, sedí na pokladně č. 1`);
          else if (undo ? !m.coversCash : m.coversCash) notes.push(undo ? `${first} na pokladnu neodbíhá` : `${first} už na pokladnu odbíhá`);
          else {
            editShift(sh.id, (x) => ({ ...x, members: x.members.map((y) => (y.employeeId === e.id ? { ...y, coversCash: !undo } : y)) }));
            logFor(e.id, {}, undo ? "Už neodbíhá na pokladnu (WhatsApp)" : "Určen(a) na druhou pokladnu (WhatsApp)");
            done.push(undo ? `${first} už na pokladnu neodbíhá` : `${first} bude odbíhat na pokladny 2–4`);
          }
        }
        if (wantFresh) {
          if (mid) notes.push(`${first} je na mezisměně – specialista čerstvosti je jen na ranní a odpolední`);
          else if (!undo && !hasFocus(e, "Čerstvost")) notes.push(`${first} nemá zaměření čerstvost (Training → Zaměření), čerstvost dělat nemůže`);
          else if (undo ? !m.fresh : m.fresh) notes.push(undo ? `${first} čerstvost nedělá` : `${first} už čerstvost dělá`);
          else {
            const before = sh.members.find((y) => y.fresh && y.employeeId !== e.id);
            // Specialista čerstvosti je na směně jen jeden.
            editShift(sh.id, (x) => ({ ...x, members: x.members.map((y) => ({ ...y, fresh: y.employeeId === e.id ? (!undo || undefined) : undo ? y.fresh : undefined })) }));
            logFor(e.id, {}, undo ? "Už nedělá specialistu čerstvosti (WhatsApp)" : "Specialista čerstvosti (WhatsApp)");
            done.push(undo ? `${first} už čerstvost nedělá` : `čerstvost teď dělá ${first}${before ? ` místo ${nameOf(before.employeeId).split(" ")[0]}` : ""}`);
          }
        }
      });
    } else if (!isQuestion && ambiguous && (wantCash || wantFresh || posWanted)) {
      notes.push(`koho myslíš – ${people.map(({ e }) => e.name).join(", nebo ")}?`);
    } else if ((wantCash || wantFresh || posWanted) && !people.length && !it.fix && !isQuestion) {
      notes.push("nevím, koho myslíš – napiš jméno někoho, kdo je teď na směně");
    }
    if (wantsDisc && discKind) {
      if (contact?.kind !== "lead") notes.push("napomenutí, výtky a odměny uděluje vedení – napiš to prosím vedoucímu nebo Lence");
      else if (discOne.length > 1 && new Set(discOne.map((e) => normCz(e.name).split(" ")[0])).size < discOne.length) notes.push(`koho myslíš – ${discOne.map((e) => e.name).join(", nebo ")}?`);
      else {
        const why = text.match(/\bza\s+(.+)$/i)?.[1]?.replace(/[.!?]+$/, "").trim() || "na pokyn manažera";
        const amt = Number(tn.match(/(\d[\d ]{1,6})\s*(kc|korun|,-)/)?.[1]?.replace(/\s/g, "")) || undefined;
        discOne.forEach((e) => {
          const kind = discKind === "next" ? nextPenalty(e, day) : discKind;
          const amount = kind === "Srážka" ? amt ?? DISC_SRAZKA : kind === "Bonus" ? amt ?? DISC_BONUS : undefined;
          giveDiscipline(e.id, kind, why, amount, contact?.name ?? "vedoucí");
          done.push(`${e.name.split(" ")[0]} dostal${/a$/.test(e.name.split(" ")[0]) ? "a" : ""} ${kind.toLowerCase()}${amount ? ` ${money(amount)}` : ""} (${why})`);
        });
      }
    }
    const named = it.productIds.length > 0;
    const scope = named ? products.filter((p) => it.productIds.includes(p.id))
      : it.cats.length ? products.filter((p) => it.cats.includes(p.category))
      : contact?.areas.length ? products.filter((p) => contact.areas.includes(p.category)) : products;
    if (it.writeoff) {
      const exp = scope.filter((p) => p.shelf > 0 && p.expires < day);
      exp.forEach((p) => stockActions.writeOff(p.id));
      if (exp.length) done.push(`vyřazuju prošlé: ${list(exp)}`); else notes.push("prošlého tam nic není");
    }
    if (it.discount) {
      const pct = Math.max(5, Math.min(90, it.pct ?? 30));
      const l = named ? scope.filter((p) => p.shelf > 0) : scope.filter((p) => p.shelf > 0 && p.shelfLife <= 30 && p.expires >= day && p.expires - day <= 1);
      l.forEach((p) => applyDiscount(p.id, pct));
      if (l.length) done.push(`zlevňuju o ${pct} %: ${list(l)}`); else notes.push("nic, co by brzy končilo, tam teď není – nemám co zlevnit");
    }
    const emp = contact?.kind === "emp";
    if (it.restock && emp) {
      // Běžný zaměstnanec: jde to doplnit sám (jednu věc najednou).
      const me = employees.find((e) => e.id === cid);
      const busy = stockTasks.find((t) => t.employeeId === cid);
      const need = scope.filter((p) => !stockTasks.some((t) => t.productId === p.id) && (named ? p.shelf < p.max : p.shelf === 0 || nearLow(p) || (p.shelf > 0 && p.expires < day)));
      const can = need.filter((p) => p.warehouse > 0 && (!isBake(p) || (hasFocus(me, "Pekárna") && !ovenBroken(equipment))));
      if (busy) notes.push(`teď ještě doplňuju ${productOf(busy.productId)?.name ?? "něco jiného"}, pak se na to vrhnu`);
      else if (can.length && me) {
        const p = can[0];
        const secs = restockSeconds(me, stats[cid], day, isBake(p));
        setStockTasks((l) => [...l, { id: crypto.randomUUID(), productId: p.id, employeeId: cid, doneAt: absHour + 1, startMs: Date.now() + devOffset(), durationMs: secs * 1000 }]);
        addEvent("▣", "gold", `${me.name} ${isBake(p) ? "peče" : "doplňuje"}`, `${p.name} · na tvou zprávu`);
        done.push(`jdu ${isBake(p) ? "upéct" : "doplnit"} ${p.name}${can.length > 1 ? ` (pak ještě ${can.slice(1, 4).map((x) => x.name).join(", ")})` : ""}`);
      }
      if (need.some((p) => isBake(p)) && !hasFocus(me, "Pekárna")) notes.push("péct nemůžu, nemám zaměření na pekárnu – musí pekař");
      else if (need.some((p) => isBake(p)) && ovenBroken(equipment)) notes.push("pec nefunguje, péct teď nejde");
      if (need.some((p) => p.warehouse === 0)) notes.push(`ve skladu není ${need.filter((p) => p.warehouse === 0).slice(0, 3).map((p) => p.name).join(", ")} – musí se objednat`);
      if (!need.length) notes.push("koukal jsem a je to doplněné");
    }
    if (it.restock && !emp) {
      const need = scope.filter((p) => !stockTasks.some((t) => t.productId === p.id) && (named ? p.shelf < p.max : p.shelf === 0 || nearLow(p) || (p.shelf > 0 && p.expires < day)));
      const can = need.filter((p) => p.warehouse > 0);
      const empty = need.filter((p) => p.warehouse === 0);
      if (can.length) {
        const { created, left } = restockBatch(can.slice(0, 12));
        if (created.length) done.push(`posílám doplnit: ${created.map((k) => `${productOf(k.productId)?.name} (${nameOf(k.employeeId).split(" ")[0]})`).join(", ")}`);
        if (left.length) notes.push(`na ${left.length} položek (${left.slice(0, 4).join(", ")}) teď nemám koho poslat${ovenBroken(equipment) && can.some(isBake) ? " – a pec nefunguje" : " – všichni jsou vytížení"}`);
      }
      if (empty.length) {
        empty.forEach((p) => stockActions.order(p.id));
        done.push(`ve skladu nic nebylo, objednávám na ranní závoz: ${list(empty)}`);
      }
      if (!need.length) notes.push("koukal jsem a regály jsou doplněné, nic nechybí");
    }
    if (it.order && emp) notes.push("objednávky dělá vedení – napiš to prosím Lence nebo vedoucímu");
    if (it.order && !emp) {
      const l = (named ? scope : scope.filter((p) => p.warehouse < p.min || levelOf(p, day) !== "ok")).filter((p) => whCap(p) - p.warehouse - p.ordered > 0).slice(0, 10);
      l.forEach((p) => stockActions.order(p.id));
      if (l.length) done.push(`objednávám: ${list(l)}`); else notes.push("není co objednat – sklad je plný nebo už je objednáno");
    }
    if (it.fix && emp) {
      const br = equipment.filter((e) => e.broken && e.fixAt == null && EQUIP_INFO[e.kind].martin);
      if (br.length && martinOnDuty) br.forEach((e) => { sendMartin(e.id); done.push(`řekl jsem Martinovi, jde opravit ${e.name}`); });
      else notes.push(equipment.some((e) => e.broken) ? "Martin tu teď není – asi bude potřeba zavolat servis (Přehled → Vybavení)" : "mně to přijde, že všechno funguje");
    }
    if (it.fix && !emp) {
      const br = equipment.filter((e) => e.broken && e.fixAt == null);
      if (!br.length) notes.push(equipment.some((e) => e.broken) ? "oprava už běží" : "všechno vybavení funguje");
      br.forEach((e) => {
        if (EQUIP_INFO[e.kind].martin && martinOnDuty) { sendMartin(e.id); done.push(`${cid === "lead-pechanek" ? "jdu opravit" : "posílám Martina opravit"} ${e.name}`); }
        else { callService(e.id); done.push(`volám servis na ${e.name} (${money(EQUIP_INFO[e.kind].service)})`); }
      });
    }
    let status = "";
    if (it.status && !facts.length) {
      const out = scope.filter((p) => levelOf(p, day) === "out");
      const low = scope.filter((p) => levelOf(p, day) === "low");
      const exp = scope.filter((p) => levelOf(p, day) === "expired");
      status = out.length || low.length || exp.length
        ? `${out.length ? `Došlo: ${list(out)}. ` : ""}${low.length ? `Dochází: ${list(low)}. ` : ""}${exp.length ? `Prošlé: ${list(exp)}. ` : ""}Mám to vyřešit?`
        : "U mě je všechno v pořádku, regály jsou plné 👍";
      notes.push(status);
    }
    const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
    // Bez úkolu: pozdrav / dotaz / obecná zpráva – odpověď podle toho, co se v prodejně děje.
    const tt = normCz(text);
    const outN = scope.filter((p) => levelOf(p, day) === "out").length;
    const expN = scope.filter((p) => levelOf(p, day) === "expired").length;
    const quick = outN || expN
      ? `${outN ? `došlo ${outN} druhů zboží` : ""}${outN && expN ? " a " : ""}${expN ? `${expN}× prošlé v regálu` : ""} – mám to vyřešit?`
      : "regály jsou v pořádku";
    const small = /naplanoval jsem ti dovolenou|zapsal jsem ti dovolenou/.test(tt) ? pick(["Super, díky moc! To se hodí 🙂", "Díky, beru na vědomí 👍 Aspoň si odpočinu.", "Paráda, děkuju! Už se těším.", "Ok, díky za info. Zapíšu si to do kalendáře."])
      : /^(ahoj|cau|cus|nazdar|dobry den|zdravim|hoj)\b/.test(tt) ? `Ahoj! Jsem na place, ${quick}.`
      : /dekuj|diky|dik\b/.test(tt) ? "Není zač 🙂"
      : /\?/.test(text) ? `Koukám na to – ${quick}.`
      : `Jasně, beru na vědomí. Jinak ${quick}.`;
    const reply = facts.length && !done.length
      ? `${cap(facts.join(". "))}.`
      : done.length
      ? `Jasně, ${done.join(". ")}.${notes.length ? ` ${cap(notes.join(". "))}.` : ""}`
      : notes.length ? cap(notes.join(". ")).replace(/\?\.$/, "?").replace(/([^.?!👍])$/, "$1.") : small;
    return { onDuty, done, notes, reply };
  };
  const sendChat = (cid: string, text: string) => {
    const ms = Date.now() + devOffset();
    setChats((c) => ({ ...c, [cid]: [...(c[cid] ?? []), { id: crypto.randomUUID(), from: "me" as const, text, stamp, ms }].slice(-300) }));
    setChatList((l) => (l.includes(cid) ? l : [cid, ...l]));
    const on = chatOnDuty(cid);
    setChatPending((l) => [...l, { id: crypto.randomUUID(), contactId: cid, text, dueMs: ms + (on ? 10000 + Math.random() * 20000 : 60000 + Math.random() * 120000) }]);
  };
  // Naplánovaná dovolená → Matyáš to dotyčnému napíše na WhatsApp a ten odpoví.
  const notifyLeave = (items: { employeeId: string; from: number; to: number }[]) => {
    const contacts = chatContacts(staff);
    const byEmp = new Map<string, { from: number; to: number }[]>();
    items.forEach((x) => byEmp.set(x.employeeId, [...(byEmp.get(x.employeeId) ?? []), { from: x.from, to: x.to }]));
    byEmp.forEach((ranges, id) => {
      if (id === MANAGER_ID || !contacts.some((c) => c.id === id)) return;
      const first = nameOf(id).split(" ")[0];
      const txt = ranges.sort((a, b) => a.from - b.from).map((r) => (r.from === r.to ? dateOf(r.from) : `${dateOf(r.from)}–${dateOf(r.to)}`));
      const list = txt.length > 1 ? `${txt.slice(0, -1).join(", ")} a ${txt[txt.length - 1]}` : txt[0];
      sendChat(id, `Ahoj ${first}, naplánoval jsem ti dovolenou: ${list}. Je to zapsané a schválené v systému 🙂`);
    });
  };
  // Doručení odpovědí z WhatsAppu: vedoucí nejdřív udělá, co má, pak odpoví (AI, jinak vestavěná odpověď).
  useEffect(() => {
    if (!clockReady || nowMs === null || !chatPending.length) return;
    const due = chatPending.filter((x) => x.dueMs <= nowMs && !chatInflight.current.has(x.id));
    if (!due.length) return;
    const byC = new Map<string, ChatPending[]>();
    due.forEach((x) => { chatInflight.current.add(x.id); byC.set(x.contactId, [...(byC.get(x.contactId) ?? []), x]); });
    byC.forEach((items, cid) => {
      const text = items.map((x) => x.text).join("\n");
      const res = runChatOrder(cid, text);
      const contact = chatContacts(staff).find((c) => c.id === cid);
      const finish = (reply: string) => {
        setChatPending((l) => l.filter((x) => !items.some((y) => y.id === x.id)));
        items.forEach((x) => chatInflight.current.delete(x.id));
        setChats((c) => ({ ...c, [cid]: [...(c[cid] ?? []), { id: crypto.randomUUID(), from: "them" as const, text: reply, stamp, ms: Date.now() + devOffset(), done: res.done.length ? res.done : undefined }].slice(-300) }));
        addEvent("✆", "gold", `WhatsApp: ${contact?.name ?? ""}`, reply.length > 90 ? `${reply.slice(0, 90)}…` : reply);
      };
      if (!contact) return finish(res.reply);
      const history = (chats[cid] ?? []).slice(-12).map((m) => ({ role: m.from === "me" ? "user" as const : "assistant" as const, content: m.text }));
      if (!history.length || history[history.length - 1].role !== "user") history.push({ role: "user", content: text });
      const system = [
        contact.kind === "emp"
          ? `Jsi ${contact.name}, ${contact.role} v supermarketu (prodejna ${MY_STORE}). ${contact.about}. Povaha: ${contact.personality}. Jsi řadový zaměstnanec – objednávky a rozhodování nechává na vedení.`
          : `Jsi ${contact.name}, ${contact.role.toLowerCase()} v supermarketu (prodejna ${MY_STORE}). Na starost máš: ${contact.about}. Povaha: ${contact.personality}.`,
        "Píšeš si na WhatsAppu se svým šéfem, manažerem prodejny Matyášem. Odpovídej česky, krátce (1–3 věty), přirozeně jako v chatu, tykáte si. Bez odrážek a podpisu. Na otázky odpovídej věcně podle stavu prodejny níže.",
        res.onDuty ? "Teď jsi v práci na směně." : "Teď NEJSI v práci – nic jsi udělat nemohl(a), řekni to.",
        (() => {
          // Vlastní dovolená tohohle člověka – ať ví, co má v systému schválené.
          const me = staff.find((e) => e.id === cid);
          const mine = leaves.filter((l) => l.employeeId === cid && l.to >= day && (l.state === "Schváleno" || l.state === "Čeká")).sort((a, b) => a.from - b.from);
          const bal = me && hasEntitlement(me, leaveRules) ? leaveBalance(me, leaves, leaveRules, yearOfDay(day), day) : null;
          const list = mine.map((l) => `${dateOf(l.from)}–${dateOf(l.to)} (${l.state === "Schváleno" ? "schváleno" : "čeká na schválení"})`).join(", ");
          return `Tvoje dovolená v systému: ${list || "žádná naplánovaná"}.${bal ? ` Nárok letos ${bal.ent} dní, vyčerpáno ${bal.used}, naplánováno ${bal.planned}, zbývá ${bal.left}.` : ""} `
            + "Když ti Matyáš napíše, že ti dal nebo naplánoval dovolenou, ber to tak, že je zapsaná a schválená v systému (manažer ji zapisuje rovnou jako schválenou a podle zákoníku práce může čerpání dovolené určit). Reaguj normálně a lidsky – většinou poděkuj nebo potvrď termín. Nerozčiluj se a netvrď, že nic schváleného nemáš. Když by ti termín opravdu nevyhovoval, slušně se zeptej, jestli by šel posunout.";
        })(),
        res.done.length ? `Na základě jeho zprávy jsi právě udělal(a) tohle – zmiň to konkrétně a nic dalšího si nevymýšlej: ${res.done.join("; ")}.` : "V prodejně jsi teď nic neudělal(a); když chce akci, kterou nejde udělat, vysvětli proč podle poznámek.",
        res.notes.length ? `Fakta a poznámky ze systému (odpověz přesně podle nich, jména a pozice neměň): ${res.notes.join("; ")}.` : "",
        `Aktuální stav prodejny z informačního systému (používej jen tato fakta – kdo je na směně, kdo odbíhá na pokladnu, kdo dělá čerstvost atd.; když se Matyáš ptá, odpověz podle nich):\n${storeContext()}`,
      ].filter(Boolean).join("\n");
      askAI(system, history).then((t) => finish(t || res.reply));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowMs, clockReady, chatPending.length]);

  // Kolegové píšou sami: jednou za herní hodinu se podívají, jestli se v prodejně něco nestalo, a napíšou (max. 2 zprávy za hodinu).
  useEffect(() => {
    if (!clockReady) return;
    const S2 = { ...DEFAULT_AUTO, ...autoSettings };
    // Nemoc: zapamatuj si stav, ať víme, kdo onemocněl právě teď.
    const before = prevStatus.current;
    prevStatus.current = Object.fromEntries(employees.map((e) => [e.id, e.status]));
    if (S2.chatIncoming === false || !Object.keys(before).length) return;
    const sent = { ...chatAuto };
    const out: { cid: string; text: string; key: string }[] = [];
    const add = (cid: string, key: string, text: string) => {
      if (sent[key] != null || out.some((o) => o.key === key) || out.some((o) => o.cid === cid) || out.length >= 2) return;
      out.push({ cid, text, key });
    };
    const first = (id: string) => nameOf(id).split(" ")[0];
    const list3 = (l: Product[]) => `${l.slice(0, 3).map((p) => p.name).join(", ")}${l.length > 3 ? ` a další (${l.length - 3})` : ""}`;
    const contacts = chatContacts(staff);
    // 1) Někdo právě onemocněl – napíše sám.
    employees.filter((e) => e.status === "Nemoc" && before[e.id] && before[e.id] !== "Nemoc" && !e.guestOf && e.id !== MANAGER_ID).forEach((e) => {
      add(e.id, `sick-${e.id}-${day}`, pick([`Ahoj, je mi fakt špatně, dneska nepřijdu 🤒${e.sickUntil ? ` Doktor mi dal neschopenku do ${dateOf(e.sickUntil)}.` : ""}`, `Ahoj, omlouvám se, ale jsem nemocný/á a do práce nedorazím. Snad se brzo dám dohromady.`, `Dobrý den, ležím s horečkou, dneska to nedám. Promiň 🙁`]));
    });
    // 2) Výpověď podaná dnes – napíše to osobně.
    employees.filter((e) => e.resign?.state === "Podaná" && e.resign.day === day).forEach((e) => {
      add(e.id, `resign-${e.id}-${e.resign!.day}`, `Ahoj, chtěl(a) bych ti říct osobně, že jsem podal(a) výpověď. ${e.resign!.reason} Poslední den mám ${dateOf(e.resign!.lastDay)}.`);
    });
    // 3) Poděkování za pochvalu / bonus.
    employees.forEach((e) => (e.discipline ?? []).filter((r) => r.day === day && (r.kind === "Pochvala" || r.kind === "Bonus")).forEach((r) => {
      add(e.id, `thx-${r.id}`, r.kind === "Bonus" ? `Díky moc za bonus${r.amount ? ` ${money(r.amount)}` : ""}! To mě fakt potěšilo 🙂` : "Díky za pochvalu, to je fajn slyšet 🙂");
    }));
    // 4) Porucha – napíše Martin (když je v práci), jinak Lenka.
    equipment.filter((q) => q.broken && q.since != null && absHour - q.since <= 1).forEach((q) => {
      const who = chatOnDuty("lead-pechanek") ? "lead-pechanek" : chatOnDuty(LENKA_ID) ? LENKA_ID : null;
      if (!who) return;
      add(who, `eq-${q.id}-${q.since}`, who === "lead-pechanek"
        ? `${q.name} nefunguje – ${q.fault ?? "porucha"}. ${EQUIP_INFO[q.kind].martin ? "Jdu se na to podívat." : "Tohle sám neopravím, bude potřeba servis. Mám ho zavolat?"}`
        : `Hele, ${q.name.charAt(0).toLowerCase()}${q.name.slice(1)} nefunguje (${q.fault ?? "porucha"}). Martin tu není – zavoláme servis?`);
    });
    // 5) Lenka: na běžící směně chybí lidi.
    if (chatOnDuty(LENKA_ID)) {
      activeShifts.forEach((sh) => {
        const cov = coverageOf(sh.members, employees, needsOf(sh));
        if (cov.missing.length) add(LENKA_ID, `miss-${sh.id}-${day}`, `Na ${sh.name.toLowerCase()} nám chybí ${missingText(cov)}. Nemáš někoho, koho bych tam mohla dát? Případně si půjčíme z Výpomoci.`);
      });
      // Shrnutí po ranní směně (ve 14:00).
      if (hour === 14) add(LENKA_ID, `sum-${day}`, `Ranní za námi 👍 Zatím ${money(today.revenue)} tržby, ${today.customers} zákazníků${today.writeOffs ? `, odpisy ${money(today.writeOffs)}` : ", bez odpisů"}.${products.filter((p) => levelOf(p, day) === "out").length ? ` Došlo ${products.filter((p) => levelOf(p, day) === "out").length} druhů zboží, ať to odpolední dorovná.` : ""}`);
    }
    // 6) Vedoucí úseku: co v jejich úseku došlo / je prošlé / končí.
    contacts.filter((c) => c.kind === "lead" && c.areas.length && chatOnDuty(c.id)).forEach((c) => {
      const mine = products.filter((p) => c.areas.includes(p.category) && !stockTasks.some((t) => t.productId === p.id));
      const outL = mine.filter((p) => levelOf(p, day) === "out");
      const expL = mine.filter((p) => levelOf(p, day) === "expired");
      const soonL = mine.filter((p) => levelOf(p, day) === "soon" && !p.discount);
      const slot = Math.floor(absHour / 4);
      if (expL.length && chance(0.7)) add(c.id, `exp-${c.id}-${slot}`, `V ${c.about.toLowerCase().includes("pečivo") ? "pekárně" : "mém úseku"} je prošlé: ${list3(expL)}. Mám to vyhodit?`);
      else if (outL.length && chance(0.6)) add(c.id, `out-${c.id}-${slot}`, `Hele, došlo nám ${list3(outL)}.${outL.some((p) => p.warehouse === 0) ? " Něco z toho není ani ve skladu." : ""} Mám to poslat doplnit?`);
      else if (soonL.length && hour >= 10 && hour <= 18 && chance(0.4)) add(c.id, `soon-${c.id}-${day}`, `${list3(soonL)} ${soonL.length === 1 ? "končí" : "končí"} zítra nebo dnes. Zlevníme o 30 %?`);
    });
    // 7) Jen tak: rada, nápad, postřeh od zákazníků, otázka nebo obyčejný pokec (asi jednou za pár hodin).
    let casual: { cid: string; key: string; seed: string; text: string } | null = null;
    if (!out.length && hour >= 7 && hour <= 21 && chance(0.16)) {
      const pool = contacts.filter((c) => chatOnDuty(c.id) || (c.kind === "emp" && chatList.includes(c.id) && chance(0.3)));
      const c = pool.length ? pick(pool) : null;
      if (c) {
        const mine = c.areas.length ? products.filter((p) => c.areas.includes(p.category)) : products;
        const best = [...mine].sort((x, y) => y.perHour - x.perHour)[0];
        const slow = [...mine].filter((p) => p.warehouse > p.max).sort((x, y) => y.warehouse / Math.max(1, y.perHour) - x.warehouse / Math.max(1, x.perHour))[0];
        const lowShelf = mine.filter((p) => levelOf(p, day) === "low");
        const ideas: [string, string][] = [
          ["tip-best", best ? `Hele, ${best.name} letí jak divý, prodáme ho fakt hodně. Možná bych ho dal(a) i na druhé místo, třeba k pokladnám 🙂` : ""],
          ["tip-slow", slow ? `Všiml(a) jsem si, že ${slow.name} máme ve skladu hodně a moc to nejde. Nechceš na to udělat nějakou akci?` : ""],
          ["tip-low", lowShelf.length ? `Jen pro info – ${list3(lowShelf)} začíná docházet. Zatím to nehoří, ale do večera bych to dorovnal(a).` : ""],
          ["tip-queue", today.customers > 300 ? "Dneska je tu narváno 😅 Kdyby se tvořily fronty, klidně stáhnu někoho z regálů na pokladnu." : ""],
          ["tip-clean", "Napadlo mě, že bychom mohli ráno před otevřením projít regály s čelováním, ať to vypadá hezky. Zabere to 10 minut a je to vidět."],
          ["tip-fifo", "Malá rada pro nováčky: ať dávají novější zboží dozadu a starší dopředu. Ušetříme tím dost odpisů."],
          ["tip-pekarna", "Kdybychom večer pekli trochu méně a spíš dopékali podle potřeby, bylo by míň vyhazování pečiva."],
          ["praise", "Zákaznice mi teď říkala, že je u nás vždycky hezky čisto a milá obsluha. Tak to předávám 😊"],
          ["complain", "Jeden pán si stěžoval, že nemohl najít trvanlivé mléko. Možná bychom mohli dát lepší cedulku."],
          ["idea-tasting", "Co kdybychom o víkendu udělali ochutnávku? Třeba sýrů nebo pečiva – lidi to mají rádi a víc koupí."],
          ["idea-team", "Nešlo by někdy udělat malé posezení pro tým? Lidi by to ocenili, poslední dobou toho bylo hodně."],
          ["coffee", "Kávovar ve svačinárně zase hází chyby 🙄 Kdyby šlo, koupíme nový, ten starý už dosluhuje."],
          ["small-talk", pick(["Dneska je venku hrozná zima, lidi chodí zmrzlí 🥶", "Mám dneska dobrou náladu, tak ti jen chci říct, že je fajn s tebou dělat 🙂", "Konečně pátek… teda aspoň v mé hlavě 😄", "Viděl(a) jsem, že naproti otevírají nový obchod. Snad nám nepřetáhnou zákazníky 😬"])],
          ["ask", "Můžu se zeptat, jestli bych příští měsíc mohl(a) zkusit i jinou pozici? Rád(a) bych se něco nového naučil(a)."],
        ];
        const opts = ideas.filter(([k, t]) => t && sent[`casual-${c.id}-${k}-${day}`] == null && !(c.kind === "emp" && /^tip-(slow|pekarna)$/.test(k)));
        if (opts.length) {
          const [k, t] = pick(opts);
          casual = { cid: c.id, key: `casual-${c.id}-${k}-${day}`, seed: t, text: t };
        }
      }
    }
    if (casual) {
      const cs = casual;
      const contact = contacts.find((c) => c.id === cs.cid)!;
      sent[cs.key] = day;
      setChatAuto((m) => ({ ...m, [cs.key]: day }));
      const system = [
        `Jsi ${contact.name}, ${contact.role.toLowerCase()} v supermarketu (prodejna ${MY_STORE}). ${contact.about}. Povaha: ${contact.personality}.`,
        "Píšeš SÁM OD SEBE na WhatsApp svému šéfovi, manažerovi prodejny Matyášovi. Tykáte si. Napiš jednu krátkou zprávu (1–2 věty) česky, přirozeně jako v chatu, bez podpisu a bez uvozovek.",
        `Téma zprávy (drž se ho, ale napiš to po svém): ${cs.seed}`,
        `Stav prodejny (fakta nevymýšlej, používej jen tato):\n${storeContext()}`,
      ].join("\n");
      askAI(system, [{ role: "user", content: "Napiš zprávu." }]).then((ai) => {
        const text = (ai || cs.text).trim();
        setChats((c) => ({ ...c, [cs.cid]: [...(c[cs.cid] ?? []), { id: crypto.randomUUID(), from: "them" as const, text, stamp, ms: Date.now() + devOffset() }].slice(-300) }));
        if (contact.kind === "emp") setChatList((l) => (l.includes(cs.cid) ? l : [cs.cid, ...l]));
        addEvent("✆", "gold", `WhatsApp: ${contact.name}`, text.length > 90 ? `${text.slice(0, 90)}…` : text);
      });
    }
    if (!out.length) return;
    const ms = Date.now() + devOffset();
    setChats((c) => {
      const next = { ...c };
      out.forEach((o, i) => { next[o.cid] = [...(next[o.cid] ?? []), { id: crypto.randomUUID(), from: "them" as const, text: o.text, stamp, ms: ms + i }].slice(-300); });
      return next;
    });
    // Zaměstnanci, kteří napsali, se objeví v seznamu chatů.
    setChatList((l) => [...out.map((o) => o.cid).filter((id) => contacts.find((c) => c.id === id)?.kind === "emp" && !l.includes(id)), ...l]);
    // Zapamatovat, co už napsali (staré záznamy po 3 dnech pryč).
    setChatAuto(() => {
      const n: Record<string, number> = {};
      Object.entries(sent).forEach(([k, v]) => { if (day - v <= 3) n[k] = v; });
      out.forEach((o) => { n[o.key] = day; });
      return n;
    });
    out.forEach((o) => addEvent("✆", "gold", `WhatsApp: ${nameOf(o.cid)}`, o.text.length > 90 ? `${o.text.slice(0, 90)}…` : o.text));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [absHour, clockReady]);

  const sendToBoss = (text: string, topic?: string) => {
    const now = Date.now() + devOffset();
    setBossMsgs((l) => [...l, { id: crypto.randomUUID(), from: "me" as const, text, stamp, ms: now, topic }].slice(-400));
    // Odpovídá vždy do minuty (i večer a v noci).
    const delay = (15 + Math.random() * 40) * 1000;
    setBossPending((l) => [...l, { id: crypto.randomUUID(), dueMs: now + delay, text, topic }]);
  };
  // Reporty: zadání s termínem, nebo „hned“.
  const requestReport = (leaderIds: string[], dueAbs: number, note: string) => {
    setReportReqs((l) => [{ id: crypto.randomUUID(), leaderIds, dueAbs, note, createdAbs: absHour, done: [] }, ...l].slice(0, 200));
    addEvent("✎", "gold", "Zadán report", `${leaderIds.map((id) => LEADERS.find((l) => l.id === id)?.name).join(", ")} · do ${dateOf(Math.floor(dueAbs / 24) + 1)} ${pad(dueAbs % 24)}:00`);
    setNotice(`Zadání odesláno – reporty přijdou nejpozději ${dateOf(Math.floor(dueAbs / 24) + 1)} do ${pad(dueAbs % 24)}:00.`);
  };
  const reportNow = (leaderIds: string[]) => {
    const list = leaderIds.map((id) => LEADERS.find((l) => l.id === id)).filter((l): l is Leader => !!l)
      .map((l) => buildReport(l, staff.filter((e) => e.terminatedDay == null), products, writeoffs, mails, activeShifts, stockTasks.length, day, absHour, "Na vyžádání"));
    setReports((r) => [...list, ...r].slice(0, 600));
    addEvent("▧", "green", "Report doručen", list.map((r) => `${r.author} (${r.resort})`).join(", "));
    setNotice(`Doručeno ${list.length} ${list.length === 1 ? "report" : "reporty"} – najdeš je v Doručených reportech.`);
  };
  // Zaměření (pekárna / čerstvost) – přidat nebo odebrat.
  const setFocus = (employeeId: string, f: Focus, on: boolean) => {
    const e = staff.find((x) => x.id === employeeId);
    if (!e) return;
    setStaff((list) => list.map((x) => {
      if (x.id !== employeeId) return x;
      const cur = x.focus ?? [];
      return { ...x, focus: on ? [...cur.filter((y) => y !== f), f] : cur.filter((y) => y !== f) };
    }));
    logFor(employeeId, {}, on ? `Zaměření přidáno: ${f}` : `Zaměření odebráno: ${f}`);
    addEvent(f === "Pekárna" ? "◐" : "❦", on ? "green" : "gold", on ? `Nové zaměření: ${f}` : `Zaměření odebráno: ${f}`, e.name);
    setNotice(on ? `${e.name} má teď zaměření ${f}${f === "Pekárna" ? " – může na pekárnu a péct." : " – může dělat specialistu čerstvosti."}` : `${e.name} už nemá zaměření ${f}.`);
  };
  const decideTrainerApp = (appId: string, approve: boolean) => {
    const a = trainerApps.find((x) => x.id === appId);
    if (!a) return;
    setTrainerApps((list) => list.map((x) => (x.id === appId ? { ...x, state: approve ? "Schváleno" : "Zamítnuto" } : x)));
    if (approve) setStaff((list) => list.map((e) => (e.id === a.employeeId ? { ...e, trainer: true } : e)));
    logFor(a.employeeId, {}, `Žádost o roli trenéra ${approve ? "schválena" : "zamítnuta"}`);
    addEvent("◎", approve ? "green" : "gold", `Role trenéra ${approve ? "schválena" : "zamítnuta"}`, nameOf(a.employeeId));
  };
  const nominateTrainer = (id: string) => {
    setStaff((list) => list.map((e) => (e.id === id ? { ...e, trainer: true } : e)));
    logFor(id, {}, "Jmenován(a) trenérem");
    addEvent("◎", "green", "Nový trenér", nameOf(id));
  };
  const removeTrainer = (id: string) => {
    setStaff((list) => list.map((e) => (e.id === id ? { ...e, trainer: false } : e)));
    addEvent("◎", "gold", "Role trenéra odebrána", nameOf(id));
  };

  /* --- Půjčení lidé z jiných prodejen --- */
  const guests = staff.filter((e) => e.guestOf && e.terminatedDay == null);
  const borrowPeople = (store: string, days: number[], shiftId: string, picks: BorrowPick[]) => {
    const newEmps: Employee[] = picks.map(({ candidate: c, position }) => ({
      id: `guest-${crypto.randomUUID()}`, name: c.name, contract: c.contract,
      salary: c.contract === "HPP" ? c.expected : 0, rate: c.contract === "HPP" ? undefined : c.expected,
      position, status: (days.includes(day) ? "Aktivní" : "Volno") as Status,
      performance: Math.round(50 + skillAvg(c.skills) * 6), hiredDay: Math.min(...days), skills: c.skills,
      guestOf: store, guestDays: days, history: [{ day, text: `Výpomoc – ${store}` }],
    }));
    setStaff((list) => [...list, ...newEmps]);
    setDayPlans((dp) => {
      const next = { ...dp };
      days.forEach((d) => {
        const base = next[String(d)] ?? plan;
        next[String(d)] = base.map((s) => (s.id === shiftId
          ? { ...s, members: [...s.members, ...newEmps.map((e) => ({ employeeId: e.id, position: e.position as Position, coversCash: false }))] }
          : s));
      });
      return next;
    });
    const sName = plan.find((s) => s.id === shiftId)?.name ?? "";
    addEvent("⇄", "green", `Půjčeno: ${store}`, `${newEmps.map((e) => `${e.name} (${e.contract})`).join(", ")} · ${sName} · ${days.map(dateOf).join(", ")}`);
    setNotice(`Půjčil(a) sis ${newEmps.length} ${newEmps.length === 1 ? "člověka" : "lidi"} (${store}) na ${sName.toLowerCase()} směnu (${days.map(dateOf).join(", ")}). Jsou v plánu.`);
  };
  const cancelGuest = (id: string) => {
    const g = staff.find((e) => e.id === id);
    if (!g) return;
    const keep = (g.guestDays ?? []).filter((d) => d <= day);
    const dropped = (g.guestDays ?? []).filter((d) => d > day);
    setDayPlans((dp) => {
      const next = { ...dp };
      dropped.forEach((d) => {
        if (next[String(d)]) next[String(d)] = next[String(d)].map((s) => ({ ...s, members: s.members.filter((m) => m.employeeId !== id) }));
      });
      return next;
    });
    setStaff((list) => (keep.length === 0 && (g.hiredDay ?? day) > day
      ? list.filter((e) => e.id !== id)
      : list.map((e) => (e.id === id ? { ...e, guestDays: keep } : e))));
    addEvent("×", "gold", `Výpomoc zrušena: ${g.name}`, `Vrací se zpět – ${g.guestOf}`);
  };

  /* --- Zásoby: akce --- */
  const productOf = (id: string) => products.find((p) => p.id === id);
  const patchProduct = (id: string, change: Partial<Product>) =>
    setProducts((list) => list.map((p) => (p.id === id ? { ...p, ...change } : p)));
  const FRESH = new Set(CATEGORIES.filter((c) => c.fresh).map((c) => c.name));
  // Automatický výběr (Lenka): nikdy hlavní pokladník, nikdo, kdo už doplňuje nebo je na školení.
  const pickWorker = (category: Category, extraBusy: Set<string> = new Set(), ovenExtra = 0) => {
    const isB = (t: StockTask) => isBake(productOf(t.productId) ?? { category: "MOPRO" });
    // Pekař, který už peče, může přidat další druh, dokud je v peci místo.
    const busy = new Set([
      ...stockTasks.filter((t) => category !== "Pečivo" || !isB(t)).map((t) => t.employeeId),
      ...sessions.map((x) => x.employeeId),
      ...extraBusy,
    ]);
    if (category === "Pečivo" && stockTasks.filter(isB).length + ovenExtra >= OVEN_SLOTS) return undefined;
    const order: Position[] = FRESH.has(category)
      ? ["Krabicování / doplňování", "Brigádník", "Bez pozice", "Attendant", "Pekař", "Vedení směny"]
      : ["Krabicování / doplňování", "Brigádník", "Bez pozice", "Attendant", "Pekař", "Vedení směny"];
    // U čerstvého zboží má přednost specialista čerstvosti (ten z vedení, kdo je k tomu vybraný).
    // Pekaře (zaměření Pekárna) na jiné zboží posílej až úplně nakonec – ať je volný na pečení.
    const isBaker = (x: Member) => hasFocus(employees.find((e) => e.id === x.employeeId), "Pekárna");
    const rank = (x: Member) => (category === "Pečivo" && x.position === "Pekař" ? -2
      : category !== "Pečivo" && isBaker(x) ? 100
      : FRESH.has(category) && x.fresh ? -1 : order.indexOf(x.position));
    return activeShifts
      .flatMap((s) => s.members)
      .filter((x) => dutyIds.has(x.employeeId) && !busy.has(x.employeeId) && x.position !== "Hlavní pokladní")
      .filter((x) => category !== "Pečivo" || hasFocus(employees.find((e) => e.id === x.employeeId), "Pekárna"))
      .sort((a, b) => rank(a) - rank(b))[0];
  };
  // Seznam pro ruční výběr: všichni na směně, seřazení podle rychlosti; pokladník a zaneprázdnění zamčení.
  const workersFor = (productId: string): WorkerOption[] => {
    const bake = isBake(productOf(productId) ?? { category: "MOPRO" });
    const bakeTasks = stockTasks.filter((t) => isBake(productOf(t.productId) ?? { category: "MOPRO" }));
    const ovenFull = bakeTasks.length >= OVEN_SLOTS;
    // U pečení nevadí, že už peče (pec má 4 místa) – vadí jen jiná práce nebo plná pec.
    const restocking = new Set(stockTasks.filter((t) => !bake || !bakeTasks.includes(t)).map((t) => t.employeeId));
    const baking = (id: string) => bakeTasks.filter((t) => t.employeeId === id).length;
    const training = new Set(sessions.map((x) => x.employeeId));
    return activeShifts
      .flatMap((s) => s.members.map((m) => ({ m, s })))
      .filter(({ m }) => dutyIds.has(m.employeeId))
      .map(({ m }) => {
        const e = employees.find((x) => x.id === m.employeeId);
        const seconds = restockSeconds(e, stats[m.employeeId], day, bake);
        const reason = bake && !hasFocus(e, "Pekárna") ? "nemá zaměření pekárna"
          : m.position === "Hlavní pokladní" ? "je na hlavní pokladně"
          : bake && ovenFull ? `pec je plná (${OVEN_SLOTS}/${OVEN_SLOTS})`
          : restocking.has(m.employeeId) ? "už doplňuje" : training.has(m.employeeId) ? "je na školení" : undefined;
        return {
          id: m.employeeId,
          label: `${e?.name ?? "?"} (${e?.contract ?? ""}) – ${m.position}${m.coversCash ? ", odbíhá na pokladnu" : ""}${bake && baking(m.employeeId) ? ` · už peče ${baking(m.employeeId)}` : ""}`,
          seconds, disabled: !!reason, reason,
        };
      })
      .sort((a, b) => Number(a.disabled) - Number(b.disabled) || a.seconds - b.seconds);
    void bake;
  };
  // Odeslání objednávky: zaplatí se hned, běžná přijde v 6:00 (uzávěrka 22:00), expres do 2 h za příplatek.
  const placeOrder = (lines: { id: string; qty: number }[], express: boolean) => {
    const at = express ? absHour + EXPRESS_HOURS : nextDelivery(absHour);
    const done: { p: Product; qty: number }[] = [];
    const cut: string[] = [];
    lines.forEach(({ id, qty }) => {
      const p = productOf(id);
      if (!p || qty <= 0) return;
      if (p.promo) { cut.push(`${p.name} (akční zboží nejde doobjednat)`); return; }
      const room = Math.max(0, whCap(p) - p.warehouse - p.ordered);
      const q = Math.min(qty, room);
      if (q < qty) cut.push(`${p.name} (jen ${q} ks – sklad)`);
      if (q > 0) done.push({ p, qty: q });
    });
    if (!done.length) return setNotice(cut.length ? `Nic se neobjednalo – sklad je plný: ${cut.join(", ")}.` : "Objednávka je prázdná.");
    const goods = Math.round(done.reduce((n, x) => n + orderCost(x.p, x.qty), 0));
    const fee = express ? Math.round(expressFee(goods)) : 0;
    setProducts((list) => list.map((p) => {
      const line = done.find((x) => x.p.id === p.id);
      return line ? withInbound(p, [...inboundOf(p), { qty: line.qty, at, express: express || undefined }]) : p;
    }));
    setCash((c) => c - goods - fee);
    pushTx("Výdaj", "Objednávka zboží", goods, `${express ? "Expres" : "Běžná"} objednávka · ${done.length} položek · ${done.reduce((n, x) => n + x.qty, 0)} ks · dorazí ${hourLabel(at, day)}`);
    if (fee) {
      pushTx("Výdaj", "Expresní doprava", fee, `Příplatek za expres (${Math.round(EXPRESS_SURCHARGE * 100)} %, min. ${money(EXPRESS_MIN_FEE)})`);
      setToday((a) => ({ ...a, extra: a.extra + fee }));
    }
    addEvent(express ? "⚡" : "▤", "gold", `${express ? "Expres objednávka" : "Objednávka"}: ${done.length} položek`,
      `${money(goods + fee)} · dorazí ${hourLabel(at, day)}`);
    setNotice(`Objednávka odeslána (${done.length} položek, ${money(goods + fee)}). Dorazí ${hourLabel(at, day)}.${cut.length ? ` Zkráceno kvůli místu ve skladu: ${cut.join(", ")}.` : ""}`);
  };

  /* --- Vybavení: oprava Martinem nebo servisem --- */
  const martinOnDuty = dutyIds.has("lead-pechanek");
  const callService = (id: string) => {
    const e = equipment.find((x) => x.id === id);
    if (!e || !e.broken) return;
    if (e.fixBy === "Servis") return setNotice(`Servis k ${e.name} už jede.`);
    const info = EQUIP_INFO[e.kind];
    const cost = info.service;
    setEquipment((list) => list.map((x) => (x.id === id ? { ...x, fixAt: absHour + info.hours, fixBy: "Servis" } : x)));
    pushTx("Výdaj", "Servis a opravy", cost, `${e.name} – ${e.fault ?? "porucha"}`);
    setCash((c) => c - cost);
    setToday((a) => ({ ...a, extra: a.extra + cost }));
    addEvent("⚙", "gold", `Objednán servis: ${e.name}`, `${money(cost)} · přijede a opraví do ${pad((absHour + info.hours) % 24)}:00`);
    setNotice(`Servis na ${e.name} objednán (${money(cost)}). Hotovo kolem ${pad((absHour + info.hours) % 24)}:00.`);
  };
  const sendMartin = (id: string) => {
    const e = equipment.find((x) => x.id === id);
    if (!e || !e.broken) return;
    if (!EQUIP_INFO[e.kind].martin) return setNotice(`${e.name}: tohle Martin neopraví – je potřeba zavolat servis.`);
    if (!martinOnDuty) return setNotice("Martin Pechánek teď není na směně. Počkej na něj, nebo zavolej servis.");
    setEquipment((list) => list.map((x) => (x.id === id ? { ...x, fixAt: absHour + 1, fixBy: "Martin Pechánek" } : x)));
    addEvent("⚙", "gold", `Martin opravuje: ${e.name}`, e.fault ?? "");
    setNotice(`Martin jde opravit ${e.name}. Hotovo kolem ${pad((absHour + 1) % 24)}:00.`);
  };

  // Potvrzení toho, co lidé doplnili bez tebe: úkol se jim započítá, záznam zmizí ze seznamu.
  const confirmAway = (ids: string[]) => {
    const set = new Set(ids);
    awayRestocks.filter((r) => set.has(r.id) && r.byId && r.kind !== "Chybí ve skladu").forEach((r) => {
      logFor(r.byId as string, { tasks: 1 }, `${r.kind === "Upečeno" ? "Upekl(a)" : "Doplnil(a)"} ${r.name} (${r.qty} ks), když jsi nebyl(a) přihlášen(a) – potvrzeno`);
    });
    setAwayRestocks((list) => list.filter((r) => !set.has(r.id)));
    if (ids.length > 1) setNotice(`Potvrzeno ${ids.length} záznamů.`);
  };
  // Pošle doplnit/upéct víc položek najednou (každý volný člověk dostane jednu, pec max. OVEN_SLOTS druhů).
  const restockBatch = (list: Product[]) => {
    const taken = new Set<string>();
    let oven = 0;
    const start = Date.now() + devOffset();
    const created: StockTask[] = [];
    const left: string[] = [];
    list.forEach((p) => {
      const bake = isBake(p);
      if (bake && ovenBroken(equipment)) { left.push(p.name); return; }
      const w = pickWorker(p.category, taken, oven);
      if (!w) { left.push(p.name); return; }
      if (bake) oven++;
      else taken.add(w.employeeId);
      const secs = restockSeconds(employees.find((e) => e.id === w.employeeId), stats[w.employeeId], day, bake);
      created.push({ id: crypto.randomUUID(), productId: p.id, employeeId: w.employeeId, doneAt: absHour + 1, startMs: start, durationMs: secs * 1000 });
    });
    if (created.length) {
      setStockTasks((l) => [...l, ...created]);
      addEvent("▣", "gold", `Doplňování: ${created.length} položek`, created.map((k) => productOf(k.productId)?.name).join(", "));
    }
    return { created, left };
  };
  const stockActions: StockActions = {
    writeOff: (id) => {
      const p = productOf(id);
      if (!p || p.shelf === 0) return;
      // Odpis = ztráta nákupní ceny (přepočteno na celý sortiment, stejně jako tržby).
      const loss = Math.round(p.shelf * p.price * PURCHASE_RATIO * SORTIMENT_FACTOR);
      patchProduct(id, { shelf: 0, discount: false, discountPct: undefined }); // odpis prošlého = sleva zpět na 0 %
      // Zboží je zaplacené už při objednávce – odpis je ztráta v hospodaření, z účtu nic neodchází.
      setToday((a) => ({ ...a, writeOffs: a.writeOffs + loss }));
      logWriteOff(woRecord(p, p.shelf, "Prošlé", "Matyáš Tibitanzl", day, clock));
      addEvent("!", "red", `Odepsáno: ${p.name}`, `${p.shelf} ks prošlého zboží · ztráta ${money(loss)}`);
      setNotice(`${p.name}: prošlé zboží odepsáno. Teď ho nech doplnit ze skladu nebo objednej.`);
    },
    // Pečení dávky: jeden pekař dá do pece až 4 druhy najednou (kolik je v peci místa).
    bakeBatch: (ids, workerId) => {
      const isB = (t: StockTask) => isBake(productOf(t.productId) ?? { category: "MOPRO" });
      const free = OVEN_SLOTS - stockTasks.filter(isB).length;
      if (free <= 0) return setNotice(`Pec je plná (${OVEN_SLOTS}/${OVEN_SLOTS}). Počkej, až se dopeče.`);
      const member = activeShifts.flatMap((s) => s.members).find((m) => m.employeeId === workerId);
      const e = employees.find((x) => x.id === workerId);
      if (!member || !e || !dutyIds.has(workerId)) return setNotice("Vybraný pekař teď není na směně.");
      if (!hasFocus(e, "Pekárna")) return setNotice("Péct smí jen lidé se zaměřením Pekárna (Training → Zaměření).");
      if (stockTasks.some((t) => t.employeeId === workerId && !isB(t))) return setNotice(`${e.name} teď doplňuje jiné zboží.`);
      const list = ids.map((id) => productOf(id)).filter((p): p is Product => !!p && isBake(p) && p.warehouse > 0 && !stockTasks.some((t) => t.productId === p.id)).slice(0, free);
      if (!list.length) return setNotice("Nic z vybraného nejde péct – chybí polotovar, nebo se to už peče.");
      // Plná pec peče o něco déle než jeden plech.
      const secs = Math.min(RESTOCK_MAX_S, Math.round(restockSeconds(e, stats[workerId], day, true) * (1 + 0.08 * (list.length - 1))));
      const start = Date.now() + devOffset();
      setStockTasks((tl) => [...tl, ...list.map((p) => ({ id: crypto.randomUUID(), productId: p.id, employeeId: workerId, doneAt: absHour + 1, startMs: start, durationMs: secs * 1000 }))]);
      addEvent("◐", "gold", `Pečení: ${list.length} ${list.length === 1 ? "druh" : list.length < 5 ? "druhy" : "druhů"}`, `${e.name} · ${list.map((p) => p.name).join(", ")} · ${mmss(secs * 1000)}`);
      setNotice(`${e.name} dal(a) do pece ${list.map((p) => p.name).join(", ")} – hotovo za ${mmss(secs * 1000)} min.${ids.length > list.length ? ` Víc se do pece nevešlo (${OVEN_SLOTS} místa).` : ""}`);
    },
    // Ruční odpis s důvodem (poškozené, zkažené…) – bere se z regálu, pak ze skladu.
    writeOffCustom: (id, qty, reason, note) => {
      const p = productOf(id);
      if (!p) return;
      const q = Math.max(0, Math.min(Math.round(qty), p.shelf + p.warehouse));
      if (q === 0) return setNotice(`${p.name}: není co odepsat.`);
      const fromShelf = Math.min(q, p.shelf);
      const fromWh = q - fromShelf;
      const loss = Math.round(q * p.price * PURCHASE_RATIO * SORTIMENT_FACTOR);
      // Odpis prošlého zboží (nebo prázdný regál) = sleva zpět na 0 %.
      const resetDisc = reason === "Prošlé" || p.shelf - fromShelf === 0;
      patchProduct(id, { shelf: p.shelf - fromShelf, warehouse: p.warehouse - fromWh, discount: resetDisc ? false : p.discount, discountPct: resetDisc ? undefined : p.discountPct });
      setToday((a) => ({ ...a, writeOffs: a.writeOffs + loss }));
      logWriteOff(woRecord(p, q, reason, "Matyáš Tibitanzl", day, clock, note?.trim() || undefined));
      addEvent("✕", "red", `Odpis: ${p.name}`, `${q} ks · ${reason}${note ? ` · ${note}` : ""}`);
      setNotice(`Odepsáno ${q} ks ${p.name} (${reason}). Záznam je v Zásobách → Odpisy.`);
    },
    // Rychlá objednávka jedné položky podle doporučení (běžný závoz).
    order: (id) => {
      const p = productOf(id);
      if (!p) return;
      const qty = recommendQty(p, absHour, day) || Math.min(packOf(p), Math.max(0, whCap(p) - p.warehouse - p.ordered));
      if (qty <= 0) return setNotice(`${p.name}: sklad je plný, objednat už nejde.`);
      placeOrder([{ id, qty }], false);
    },
    placeOrder: (lines, express) => placeOrder(lines, express),
    workersFor,
    restock: (id, workerId) => {
      const p = productOf(id);
      if (!p) return;
      if (p.warehouse === 0) return setNotice(isBake(p) ? `${p.name}: došel polotovar – nejdřív ho objednej.` : `${p.name}: ve skladu nic není – nejdřív objednej.`);
      if (isBake(p) && ovenBroken(equipment)) return setNotice("Pec je porouchaná – péct nejde. Zavolej servis (Přehled → Vybavení prodejny).");
      if (isBake(p) && stockTasks.filter((t) => isBake(productOf(t.productId) ?? { category: "MOPRO" })).length >= OVEN_SLOTS) {
        return setNotice(`Pec je plná – najednou se peče max. ${OVEN_SLOTS} druhy. Počkej, až se něco dopeče.`);
      }
      const chosen = workerId ? activeShifts.flatMap((s) => s.members).find((m) => m.employeeId === workerId) : undefined;
      if (chosen?.position === "Hlavní pokladní") return setNotice("Hlavního pokladníka od pokladny posílat nejde – vyber někoho jiného.");
      if (chosen && isBake(p) && !hasFocus(employees.find((e) => e.id === chosen.employeeId), "Pekárna")) return setNotice("Péct smí jen lidé se zaměřením Pekárna (Training → Zaměření).");
      const worker = chosen ?? pickWorker(p.category);
      if (!worker) return setNotice(isBake(p) ? "Na směně není nikdo volný se zaměřením Pekárna, kdo by mohl péct." : "Teď není na směně nikdo volný, kdo by mohl jít doplňovat.");
      const bake = isBake(p);
      const secs = restockSeconds(employees.find((e) => e.id === worker.employeeId), stats[worker.employeeId], day, bake);
      setStockTasks((list) => [...list, {
        id: crypto.randomUUID(), productId: id, employeeId: worker.employeeId, doneAt: absHour + 1,
        startMs: Date.now() + devOffset(), durationMs: secs * 1000,
      }]);
      if (bake) {
        addEvent("◐", "gold", `Pečení: ${p.name}`, `${nameOf(worker.employeeId)} (${worker.position}) peče z polotovaru · ${mmss(secs * 1000)}`);
        setNotice(`${nameOf(worker.employeeId)} jde péct ${p.name} z polotovaru – v troubě to bude ${mmss(secs * 1000)} min.`);
      } else {
        addEvent("▣", "gold", `Doplňování: ${p.name}`, `${nameOf(worker.employeeId)} (${worker.position}) jde doplnit regál · ${mmss(secs * 1000)}`);
        setNotice(`${nameOf(worker.employeeId)} jde doplnit ${p.name} – zabere to ${mmss(secs * 1000)} min.`);
      }
    },
    // Jedním kliknutím pošle doplnit všechno, co skoro dochází (každého člověka max. na jednu věc, pekař až 4 druhy).
    restockLow: () => {
      const list = products
        .filter((p) => p.warehouse > 0 && !stockTasks.some((t) => t.productId === p.id) && ((p.shelf > 0 && p.expires < day) || nearLow(p)))
        .filter((p) => !(isBake(p) && ovenBroken(equipment)))
        .sort((a, b) => LEVELS[levelOf(b, day)].rank - LEVELS[levelOf(a, day)].rank || a.shelf / Math.max(1, a.min) - b.shelf / Math.max(1, b.min));
      if (!list.length) return setNotice("Nic neschází – všechny regály jsou dost plné.");
      const { created, left } = restockBatch(list);
      if (!created.length) return setNotice("Teď není na směně nikdo volný, kdo by mohl jít doplňovat.");
      setNotice(`Posláno doplnit ${created.length} položek.${left.length ? ` Na ${left.length} už nezbyl volný člověk (${left.slice(0, 4).join(", ")}${left.length > 4 ? "…" : ""}).` : ""}`);
    },
    discount: (id, pct = 30) => {
      const p = productOf(id);
      if (!p) return;
      const v = Math.max(0, Math.min(90, Math.round(pct)));
      if (v === 0) {
        patchProduct(id, { discount: false, discountPct: undefined });
        addEvent("Kč", "gold", `Sleva zrušena: ${p.name}`, `Zpět na ${money2(p.price)}`);
        return setNotice(`${p.name}: sleva zrušena.`);
      }
      patchProduct(id, { discount: true, discountPct: v });
      const newPrice = p.price * (1 - v / 100);
      addEvent("Kč", "gold", `Zlevněno: ${p.name} −${v} %`, `${money2(p.price)} → ${money2(newPrice)} · prodej cca ${discBoost(v).toFixed(1)}×`);
      setNotice(`${p.name}: sleva −${v} % (${money2(newPrice)}). Lidé ho budou brát zhruba ${discBoost(v).toFixed(1)}× víc.`);
    },
  };

  /* --- Žádosti o volno --- */
  // Kontrola žádosti o volno podle pravidel dovolených (nárok, obsazenost).
  const checkLeave = (l: { id?: string; employeeId: string; from: number; to: number }, list: LeaveRequest[] = leaves) =>
    leaveCheck(l, employees.filter((e) => !e.guestOf), list, leaveRules, posOfFrom(plan, employees), day);
  const decideLeave = (id: string, approve: boolean) => {
    const l = leaves.find((x) => x.id === id);
    if (!l) return;
    if (approve) {
      const c = checkLeave(l);
      if (c.blocking) return setNotice(`Volno pro ${nameOf(l.employeeId)} nejde schválit: ${c.issues.filter((i) => i.kind === "nárok" || i.kind === "minulost").map((i) => i.text).join(" ")}`);
    }
    setLeaves((list) => list.map((x) => (x.id === id ? { ...x, state: approve ? "Schváleno" : "Zamítnuto" } : x)));
    addEvent(approve ? "✓" : "×", approve ? "green" : "red", `Volno ${approve ? "schváleno" : "zamítnuto"}`, `${nameOf(l.employeeId)} · den ${l.from}–${l.to}`);
    logFor(l.employeeId, {}, `Žádost o volno (den ${l.from}–${l.to}) ${approve ? "schválena" : "zamítnuta"}`);
  };

  // Automatické schvalování: žádost bez jediného problému (nárok, obsazenost, termín) se schválí sama.
  useEffect(() => {
    if (!leaveRules.auto) return;
    const pend = leaves.filter((l) => l.state === "Čeká" && l.to >= day).sort((a, b) => a.from - b.from);
    if (!pend.length) return;
    let list = leaves;
    const ok: LeaveRequest[] = [];
    pend.forEach((l) => {
      // Počítá i s tím, co se právě schválilo, ať se nepřekročí limit najednou.
      if (checkLeave(l, list).issues.length) return;
      list = list.map((x) => (x.id === l.id ? { ...x, state: "Schváleno" as const } : x));
      ok.push(l);
    });
    if (!ok.length) return;
    setLeaves(list);
    ok.forEach((l) => {
      addEvent("✓", "green", "Volno schváleno automaticky", `${nameOf(l.employeeId)} · ${dateOf(l.from)} – ${dateOf(l.to)}`);
      logFor(l.employeeId, {}, `Žádost o volno (${dateOf(l.from)} – ${dateOf(l.to)}) schválena automaticky`);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaves, leaveRules.auto, leaveRules.yearDays, leaveRules.brigDays, leaveRules.maxOff, leaveRules.maxPerPos, leaveRules.minNotice, day]);

  // Schválené volno: v daných dnech je člověk na dovolené, potom se vrací.
  useEffect(() => {
    const approved = leaves.filter((l) => l.state === "Schváleno");
    if (approved.length === 0) return;
    setEmployees((list) => {
      let changed = false;
      const next = list.map((e) => {
        const mine = approved.filter((l) => l.employeeId === e.id);
        if (mine.length === 0) return e;
        const onLeave = mine.some((l) => day >= l.from && day <= l.to);
        if (onLeave && e.status === "Aktivní") { changed = true; return { ...e, status: "Dovolená" as Status }; }
        if (!onLeave && e.status === "Dovolená" && mine.every((l) => day > l.to)) { changed = true; return { ...e, status: "Aktivní" as Status }; }
        return e;
      });
      return changed ? next : list;
    });
  }, [day, leaves]);

  // Nový den = nové kontroly.
  useEffect(() => {
    setShiftChecks({});
    setStockChecked({});
  }, [day]);

  /* --- Simulace po každé herní hodině --- */
  const live = useRef({ staff, safePlan, trainings, results, stats, products, stockTasks, today, cash, att, days, payrolls, txs, costs, mails, leaves, autoSettings, candidates, plan, dayPlans, sessions, pendingReplies, trainerApps, writeoffs, promoSent, reportReqs, awayRestocks, equipment, attFixes, bakeStats, bakePlan });
  live.current = { staff, safePlan, trainings, results, stats, products, stockTasks, today, cash, att, days, payrolls, txs, costs, mails, leaves, autoSettings, candidates, plan, dayPlans, sessions, pendingReplies, trainerApps, writeoffs, promoSent, reportReqs, awayRestocks, equipment, attFixes, bakeStats, bakePlan };
  const lastTick = useRef<number | null>(null);

  useEffect(() => {
    if (!clockReady || !lastSimReady) return;
    if (lastTick.current === null) lastTick.current = lastSim ?? absHour;
    if (absHour <= lastTick.current) {
      if (absHour < lastTick.current || lastSim === null) { lastTick.current = absHour; setLastSim(absHour); }
      return;
    }
    // Když nikdo nebyl přihlášen (chybí víc než 2 hodiny), čas se dožene „v klidu“: nic se neděje,
    // termíny, trvanlivost zboží a nemocenské se posunou, aby se nic nenahromadilo.
    const from = Math.max(lastTick.current, absHour - 24 * 60);
    // Hra běží dál i bez přihlášení – maily, žádosti o volno, nemoci atd. chodí normálně.
    // Jen při nepřítomnosti delší než OFFLINE_SIM_DAYS se starší hodiny přeskočí v klidu (výkon).
    const quietUntil = absHour - 24 * OFFLINE_SIM_DAYS;
    let quietHours = 0;
    let offlineHours = 0;
    // Dohání se víc než 2 h = manažer nebyl přihlášený.
    const away = absHour - from > 2;
    const awayNew: AwayRestock[] = [];
    lastTick.current = absHour;
    setLastSim(absHour);

    const cur = live.current;
    let prods = cur.products;
    let res = cur.results;
    let st = cur.stats;
    let tasks = cur.stockTasks;
    let emps = cur.staff;
    let acc = cur.today;
    let money_ = cur.cash;
    let attendance = cur.att;
    let dayList = cur.days;
    let pays = cur.payrolls;
    let txList = cur.txs;
    let mailList = cur.mails;
    let leaveList = cur.leaves;
    let candList = cur.candidates;
    let sessList = cur.sessions;
    let replyList = cur.pendingReplies;
    let appList = cur.trainerApps;
    let eqList = cur.equipment;
    let fixList = cur.attFixes;
    let bakeSt = cur.bakeStats;
    let bakePl = cur.bakePlan;
    const S = { ...DEFAULT_AUTO, ...cur.autoSettings };
    // Plán směn pro konkrétní den (vlastní plán dne, jinak šablona).
    const planFor = (dd: number) =>
      cleanPlan(cur.dayPlans[String(dd)] ?? cur.plan, new Set(emps.filter((e) => e.terminatedDay == null).map((e) => e.id)));
    const k = S.intensity;
    const news: GameEvent[] = [];
    const woNew: WriteOffRec[] = [];
    let promoSeen = cur.promoSent;
    const repNew: ReportRec[] = [];
    let reqList = cur.reportReqs;
    const ev = (icon: string, tone: GameEvent["tone"], title: string, text: string, t: number) =>
      news.unshift({ id: crypto.randomUUID(), icon, tone, title, text, time: `${pad(t % 24)}:00` });
    const tx = (d: number, kind: Tx["kind"], category: string, amount: number, note: string, time = "24:00") => {
      txList = [{ id: crypto.randomUUID(), day: d, time, kind, category, amount: Math.round(amount), note }, ...txList].slice(0, 1500);
    };

    for (let t = from + 1; t <= absHour; t++) {
      const h = t % 24;
      const d = Math.floor(t / 24) + 1; // den, ve kterém hodina končí
      const dh = Math.floor((t - 1) / 24) + 1; // den, do kterého uplynulá hodina patří
      const tStamp = `Den ${d} · ${pad(h)}:00`;
      if (acc.day !== dh) acc = emptyAcc(dh);
      const autoStamp = `Den ${d} · ${pad(h)}:00`;
      const dueLabel = (at: number) => `Den ${Math.floor(at / 24) + 1} do ${pad(at % 24)}:00`;

      if (t <= quietUntil) {
        // Klidový režim: zmrazit termíny o hodinu, o půlnoci posunout trvanlivost a dny o den.
        quietHours++;
        prods = prods.map((p) => (inboundOf(p).length ? withInbound(p, inboundOf(p).map((x) => ({ ...x, at: x.at + 1 }))) : p));
        tasks = tasks.map((x) => ({ ...x, doneAt: x.doneAt + 1, startMs: (x.startMs ?? 0) + 3600000 }));
        sessList = sessList.map((x) => ({ ...x, startMs: x.startMs + 3600000 }));
        replyList = replyList.map((x) => ({ ...x, dueMs: x.dueMs + 3600000 }));
        mailList = mailList.map((m) => (m.dueAt != null && !m.overdue && !m.sent && m.status !== "Vyřešený" ? { ...m, dueAt: m.dueAt + 1 } : m));
        if (h === 0) {
          prods = prods.map((p) => ({ ...p, expires: p.expires + 1 }));
          emps = emps.map((e) => (e.sickUntil != null ? { ...e, sickUntil: e.sickUntil + 1 } : e));
          leaveList = leaveList.map((l) => (l.state === "Čeká" ? { ...l, from: l.from + 1, to: l.to + 1 } : l));
          candList = candList.map((c) => ({ ...c, arrived: c.arrived + 1 }));
        }
      } else {
      if (absHour - from > 2) offlineHours++;
      acc = { ...acc, online: true };

      // Kdo byl uplynulou hodinu v práci → docházka + odpracované hodiny.
      const midMin = (((h - 1 + 24) % 24) * 60) + 30;
      const team = emps.filter((e) => e.terminatedDay == null);
      const byId = new Map(team.map((e) => [e.id, e]));
      // Směna přes půlnoc (např. noční 22–06): hodiny po půlnoci patří ke směně z předchozího dne.
      const shiftsNow = [
        ...shiftsAtMin(planFor(dh), midMin).filter((s) => !(isOvernight(s) && midMin < toMin(s.end))),
        ...(dh > 1 ? planFor(dh - 1).filter((s) => isOvernight(s) && midMin < toMin(s.end)) : []),
      ];
      const duty = shiftsNow.flatMap((s) =>
        s.members.filter((x) => isPresent(byId.get(x.employeeId)) || byId.get(x.employeeId)?.status === "Školení").map((x) => ({ x, shift: s.name }))
      );
      if (duty.length) {
        const dayAtt = { ...(attendance[dh] ?? {}) };
        duty.forEach(({ x, shift }) => {
          st = addStats(st, x.employeeId, { hours: 1 });
          const a = dayAtt[x.employeeId];
          dayAtt[x.employeeId] = { h: (a?.h ?? 0) + 1, s: "Práce", shift };
        });
        attendance = { ...attendance, [dh]: dayAtt };
      }

      // Prodej zboží (otevřeno 7–21). Tržby závisí na tom, jestli jsou obsazené směny.
      // Vybavení: dokončené opravy, nové poruchy, Martin sám opraví, co umí, a kažení zboží v nefunkčním chlazení.
      eqList = eqList.map((e) => {
        if (!e.broken || e.fixAt == null || e.fixAt > t) return e;
        ev("✓", "green", `Opraveno: ${e.name}`, e.fixBy ? `Opravil(a) ${e.fixBy}` : "Funguje", t);
        return { ...e, broken: false, since: undefined, fixAt: undefined, fixBy: undefined, fault: undefined };
      });
      if (h >= 7 && h <= 21) {
        eqList = eqList.map((e) => {
          if (e.broken || !chance([0, 0.0025, 0.0045, 0.007][k])) return e;
          const info = EQUIP_INFO[e.kind];
          const fault = pick(info.faults);
          ev("⚠", "red", `Porucha: ${e.name}`, `${fault} – ${info.effect}`, t);
          return { ...e, broken: true, since: t, fault };
        });
      }
      const martinOn = duty.some(({ x }) => x.employeeId === "lead-pechanek");
      if (martinOn) {
        const fixMe = eqList.find((e) => e.broken && e.fixAt == null && EQUIP_INFO[e.kind].martin);
        if (fixMe) {
          eqList = eqList.map((e) => (e.id === fixMe.id ? { ...e, fixAt: t + 1 + Math.floor(Math.random() * 2), fixBy: "Martin Pechánek" } : e));
          ev("⚙", "gold", `Martin opravuje: ${fixMe.name}`, fixMe.fault ?? "", t);
        }
      }
      eqList.filter((e) => e.broken && (e.kind === "chlazení" || e.kind === "mrazák") && e.category && e.since != null && (t - e.since) % 4 === 3).forEach((e) => {
        // Každé 4 hodiny bez chlazení se zboží v regálu zkrátí trvanlivost o den.
        prods = prods.map((p) => (p.category === e.category && p.shelf > 0 && p.shelfLife <= 30 ? { ...p, expires: p.expires - 1 } : p));
      });

      const sea = seasonOf(dh);
      if (h >= 8 && h <= 21 && seasonOpenAt(sea, h)) {
        const tb = trainSalesBoost(duty.map(({ x }) => x), cur.trainings, res);
        const factor = staffFactor(shiftsNow, team) * equipSalesFactor(eqList) * tb.all;
        // Nápor: víc zákazníků obslouží jen víc lidí. Bez posily se část poptávky ztratí ve frontách.
        const seaDemand = sea?.demand ?? 1;
        const rushCov = coverageOf(shiftsNow.flatMap((s) => s.members), team, sumNeeds(shiftsNow));
        const rushNeed = rushCov.totalNeed * (1 + Math.max(0, seaDemand - 1) * 0.5);
        const rushCap = seaDemand > 1.15 && rushNeed > 0 && rushCov.present < rushNeed ? Math.max(0.6, rushCov.present / rushNeed) : 1;
        if (rushCap < 1 && (h === 11 || h === 17)) ev("!", "gold", `Fronty u pokladen – ${sea?.name}`, `Na nápor je potřeba asi ${Math.ceil(rushNeed)} lidí, v prodejně je ${rushCov.present}. Přichází se o ${Math.round((1 - rushCap) * 100)} % tržeb navíc.`, t);
        acc = { ...acc, factorSum: acc.factorSum + factor, factorHours: acc.factorHours + 1 };
        let sold = 0;
        let hourRevenue = 0;
        let hourCost = 0;
        let promoCost = 0;
        prods = prods.map((p) => {
          if (p.shelf === 0 || p.expires < d) return p;
          const pct = discPct(p);
          const rawN = (p.perHour * (0.2 + Math.random() * 0.8) * discBoost(pct) * factor * equipCatFactor(eqList, p.category) * (CATEGORIES.find((c) => c.name === p.category)?.fresh ? tb.fresh : 1) * seasonCat(sea, p.category) * rushCap) * promoFactor(p, dh);
          // Akční zboží se prodává po kusech i při malém zájmu (náhodné zaokrouhlení místo zahození).
          const n = Math.min(p.shelf, p.promo ? Math.floor(rawN) + (Math.random() < rawN % 1 ? 1 : 0) : Math.round(rawN));
          if (n === 0) return p;
          if (p.promo) promoCost += n * p.price * PURCHASE_RATIO;
          sold += n;
          if (isBake(p)) bakeSt = addBakeSale(bakeSt, dh, p, n, pct > 0);
          hourRevenue += n * p.price * (1 - pct / 100);
          hourCost += n * p.price * PURCHASE_RATIO; // nákupní cena se platí z plné ceny – velká sleva může jít pod náklady
          const left = p.shelf - n;
          if (left === 0) ev("!", "red", `Došlo: ${p.name}`, "Regál je prázdný", t);
          return { ...p, shelf: left, discount: left === 0 ? false : p.discount };
        });
        const storeRevenue = hourRevenue * SORTIMENT_FACTOR;
        const cogs = hourCost * SORTIMENT_FACTOR;
        acc = {
          ...acc,
          revenue: acc.revenue + storeRevenue,
          purchases: acc.purchases + cogs,
          customers: acc.customers + Math.round((sold * SORTIMENT_FACTOR) / 12),
        };
        // Zboží už je zaplacené při objednávce – tržba jde celá na účet (náklad prodaného zboží se jen eviduje).
        // Akční zboží je od centrály na komisi – platí se až z prodaných kusů.
        money_ += storeRevenue - promoCost * SORTIMENT_FACTOR;
        const gone = prods.filter((p) => p.promo && p.shelf === 0 && p.warehouse === 0 && !tasks.some((k2) => k2.productId === p.id));
        if (gone.length) {
          gone.forEach((p) => ev("🎉", "green", `Vyprodáno: ${p.name}`, `Akční zboží (${p.promo?.name}) je pryč – nic nezbude na odpis`, t));
          prods = prods.filter((p) => !gone.includes(p));
        }
        if (factor < 0.6 && factor > 0) ev("!", "red", "Zákazníci odcházejí", `Kvůli chybějícím lidem jen ${Math.round(factor * 100)} % běžných tržeb`, t);
      }

      // Dodávky objednaného zboží (běžný závoz v 6:00, expres kdykoli).
      const deliveredLines: { name: string; qty: number; express: boolean }[] = [];
      prods = prods.map((p) => {
        const list = inboundOf(p);
        const due = list.filter((x) => x.at <= t);
        if (!due.length) return p;
        const qty = due.reduce((n, x) => n + x.qty, 0);
        const fits = Math.max(0, Math.min(qty, whCap(p) - p.warehouse));
        const back = qty - fits;
        deliveredLines.push({ name: p.name, qty: fits, express: due.some((x) => x.express) });
        if (back > 0) {
          // Co se nevejde, vrátí se a peníze se vrátí na účet.
          const refund = Math.round(orderCost(p, back));
          money_ += refund;
          tx(dh, "Příjem", "Vratka zboží", refund, `${p.name} – ${back} ks se nevešlo do skladu`, `${pad(h)}:00`);
          ev("!", "red", `Sklad plný: ${p.name}`, `${back} ks se nevešlo a vrátilo se dodavateli (vráceno ${money(refund)})`, t);
        }
        return withInbound({ ...p, warehouse: p.warehouse + fits }, list.filter((x) => x.at > t));
      });
      if (deliveredLines.length) {
        const exp = deliveredLines.filter((x) => x.express);
        const norm = deliveredLines.filter((x) => !x.express);
        if (norm.length) ev("▤", "green", `Závoz: ${norm.length} položek`, `${norm.reduce((n, x) => n + x.qty, 0)} ks naskladněno · ${norm.slice(0, 4).map((x) => x.name).join(", ")}${norm.length > 4 ? "…" : ""}`, t);
        if (exp.length) ev("⚡", "green", `Expres dorazil: ${exp.length} položek`, exp.map((x) => `${x.name} ${x.qty} ks`).join(", "), t);
      }

      // Hotové doplnění regálů se řeší v reálném čase (viz efekt „Doplňování v reálném čase“).

      // Když nejsi přihlášený: lidé na směně (i na noční) sami doplní, co skoro chybí – hned v té hodině,
      // bez čekání v reálném čase. Po přihlášení to odklikneš v Zásobách → Doplněno bez tebe.
      if (away && S.awayRestock !== false && duty.length) {
        const busy = new Set(tasks.map((x) => x.employeeId));
        const fillers = duty.map(({ x }) => x).filter((x) => !busy.has(x.employeeId) &&
          (["Krabicování / doplňování", "Brigádník", "Bez pozice", "Attendant"].includes(x.position) || x.fresh));
        const bakers = duty.map(({ x }) => x).filter((x) => !busy.has(x.employeeId) && hasFocus(byId.get(x.employeeId), "Pekárna") && x.position !== "Hlavní pokladní");
        const todoAway = prods
          .filter((p) => !tasks.some((x) => x.productId === p.id))
          .filter((p) => (p.shelf > 0 && p.expires < d) || nearLow(p))
          .sort((a, b) => LEVELS[levelOf(b, d)].rank - LEVELS[levelOf(a, d)].rank || a.shelf / Math.max(1, a.min) - b.shelf / Math.max(1, b.min));
        let usedFill = 0;
        let usedBake = 0;
        const hh = `${pad(h)}:00`;
        todoAway.forEach((p) => {
          const bake = isBake(p);
          if (p.warehouse === 0) {
            // Není z čeho doplnit – zapíšou to (jednou za den), ať víš, co objednat.
            if (!awayNew.concat(cur.awayRestocks).some((r) => r.productId === p.id && r.day === dh && r.kind === "Chybí ve skladu")) {
              awayNew.push({ id: crypto.randomUUID(), productId: p.id, name: p.name, category: p.category, qty: 0, by: "Směna", day: dh, time: hh, kind: "Chybí ve skladu" });
            }
            return;
          }
          let worker: Member | undefined;
          if (bake) {
            if (!bakers.length || usedBake >= OVEN_SLOTS || ovenBroken(eqList)) return;
            worker = bakers[0];
            usedBake++;
          } else {
            if (usedFill >= fillers.length * AWAY_PER_WORKER) return;
            worker = fillers[Math.floor(usedFill / AWAY_PER_WORKER)];
            usedFill++;
          }
          const expired = p.shelf > 0 && p.expires < d;
          const base = expired ? 0 : p.shelf;
          const qty = Math.min(p.warehouse, p.max - base);
          if (qty <= 0 && !expired) return;
          const who = byId.get(worker.employeeId)?.name ?? "Směna";
          if (expired) {
            const loss = Math.round(p.shelf * p.price * PURCHASE_RATIO * SORTIMENT_FACTOR);
            acc = { ...acc, writeOffs: acc.writeOffs + loss };
            woNew.push(woRecord(p, p.shelf, "Prošlé", who, dh, hh, bake ? "staré pečivo při pečení" : "vyřazeno při doplňování"));
          }
          prods = prods.map((x) => (x.id === p.id ? {
            ...x, shelf: base + qty, warehouse: x.warehouse - qty,
            expires: base === 0 ? d + x.shelfLife : x.expires, discount: base === 0 ? false : x.discount, discountPct: base === 0 ? undefined : x.discountPct,
          } : x));
          awayNew.push({
            id: crypto.randomUUID(), productId: p.id, name: p.name, category: p.category, qty, by: who, byId: worker.employeeId,
            day: dh, time: hh, kind: bake ? "Upečeno" : "Doplněno", removed: expired ? p.shelf : undefined,
          });
        });
      }

      // Školení: jeden krok pro jednoho člověka (na směně nebo doma).
      const studyStep = (e: Employee, home: boolean) => {
          const mine = { ...(res[e.id] ?? {}) };
          // Nejdřív školení, která mu nastavila vedoucí při nástupu, pak povinná, pak ostatní.
          const queue = e.trainingQueue ?? [];
          const next = cur.trainings.filter((tr) => canTake(e, tr))
            .sort((a, b) => Number(queue.includes(b.id)) - Number(queue.includes(a.id)) || Number(b.mandatory) - Number(a.mandatory))
            .find((tr) => !mine[tr.id]?.done);
          if (!next) return;
          const where = home ? " doma" : "";
          const r = mine[next.id] ?? { progress: 0, score: null, attempts: 0, done: false, completedAt: "" };
          const progress = r.progress + 10 + Math.random() * 15;
          if (progress < 100) {
            mine[next.id] = { ...r, progress };
          } else {
            const score = Math.max(30, Math.min(100, Math.round(e.performance - 20 + Math.random() * 40)));
            if (score >= PASS_SCORE) {
              mine[next.id] = { progress: 100, score, attempts: r.attempts, done: true, completedAt: tStamp };
              emps = emps.map((y) => (y.id === e.id ? { ...y, performance: Math.min(100, y.performance + 2) } : y));
              st = addStats(st, e.id, {}, `${tStamp} · Dokončil(a)${where} školení „${next.name}“ (${score} %)`);
              ev("✎", "green", home ? "Školení dokončeno doma" : "Školení dokončeno", `${e.name} · ${next.name} · ${score} %`, t);
            } else {
              mine[next.id] = { progress: 0, score, attempts: r.attempts + 1, done: false, completedAt: "" };
              st = addStats(st, e.id, {}, `${tStamp} · Neprošel(a)${where} školením „${next.name}“ (${score} %), zkusí znovu`);
              ev("✎", "red", "Školení neprošlo", `${e.name} · ${next.name} · ${score} %`, t);
            }
          }
          res = { ...res, [e.id]: mine };
      };
      // Na směně (jen když je to zapnuté v Nastavení).
      if (S.selfTraining && cur.trainings.length) {
        duty.forEach(({ x }) => { const e = byId.get(x.employeeId); if (e) studyStep(e, false); });
      }
      // Doma: kdo dnes není na směně (volno), si občas přes den sám projde kus školení.
      if (S.homeTraining && cur.trainings.length && h >= 9 && h <= 21) {
        const onDuty = new Set(duty.map(({ x }) => x.employeeId));
        const studying = new Set(sessList.map((x) => x.employeeId));
        team.filter((e) => !e.guestOf && !onDuty.has(e.id) && !studying.has(e.id) && e.status !== "Nemoc" && e.status !== "Výpomoc" && e.status !== "Školení")
          .forEach((e) => { if (chance(0.25)) studyStep(e, true); });
      }

      /* ----- Automatika ----- */

      // Pekárna: o půlnoci se uzavře statistika pečení za uplynulý den; v pondělí se podle průměru upraví plán pečení.
      if (h === 0 && d > 1) {
        const yKey = String(d - 1);
        const yWo = [...woNew, ...cur.writeoffs].filter((w) => w.day === d - 1);
        const yRec: Record<string, BakeRec> = { ...(bakeSt[yKey] ?? {}) };
        const nRec: Record<string, BakeRec> = { ...(bakeSt[String(d)] ?? {}) };
        prods.filter(isBake).forEach((p) => {
          const r = yRec[p.id] ?? { s: 0, d: 0 };
          const w = yWo.filter((x) => x.productId === p.id).reduce((n, x) => n + x.qty, 0);
          yRec[p.id] = { ...r, w, b: Math.max(0, r.start == null ? r.s + w : r.s + w + p.shelf - r.start) };
          nRec[p.id] = { ...(nRec[p.id] ?? { s: 0, d: 0 }), start: p.shelf };
        });
        bakeSt = Object.fromEntries(Object.entries({ ...bakeSt, [yKey]: yRec, [String(d)]: nRec }).filter(([key]) => Number(key) > d - 70));
        if (weekdayIndex(d) === 0) {
          const nextPlan = buildBakePlan(prods, bakeSt, d, bakePl);
          if (JSON.stringify(nextPlan) !== JSON.stringify(bakePl)) {
            bakePl = nextPlan;
            ev("◐", "gold", "Plán pečení upraven", "Podle průměru prodejů za poslední 4 týdny – Zásoby → Pekárna", t);
          }
        }
      }
      // Večerní sleva pečiva: v 19:00 zlevní člověk na čerstvosti pečivo, které dnes končí (zisk aspoň 2 Kč, levné zboží bez ztráty).
      if (h === EVENING_DISCOUNT_HOUR && S.eveningDiscount !== false) {
        const due = prods.filter((p) => isBake(p) && p.shelf > 0 && p.expires <= d && !p.discount && eveningPct(p) > 0);
        if (due.length) {
          const freshOn = duty.find(({ x }) => x.fresh);
          if (freshOn) {
            const dueIds = new Set(due.map((p) => p.id));
            prods = prods.map((p) => (dueIds.has(p.id) ? { ...p, discount: true, discountPct: eveningPct(p) } : p));
            ev("%", "green", `Večerní sleva pečiva: ${due.length} ${czPlural(due.length, "druh", "druhy", "druhů")}`, `Zlevnil(a) ${byId.get(freshOn.x.employeeId)?.name ?? "čerstvost"} – ${due.slice(0, 4).map((p) => `${p.name} −${eveningPct(p)} %`).join(", ")}${due.length > 4 ? "…" : ""}`, t);
          } else {
            ev("⚠", "red", "Večerní sleva pečiva neproběhla", `Na směně není nikdo na čerstvosti – ${due.length} ${czPlural(due.length, "druh končí", "druhy končí", "druhů končí")} dnes bez slevy`, t);
          }
        }
      }

      // Korektury docházky: o půlnoci se u pár lidí z uplynulého dne najde chybné čipnutí (příchod, odchod, pauza).
      if (h === 0 && d > 1) {
        const worked = attendance[d - 1] ?? {};
        const pFix = [0, 0.02, 0.035, 0.055][k];
        planFor(d - 1).forEach((s) => s.members.forEach((x) => {
          if (worked[x.employeeId]?.s !== "Práce" || !chance(pFix)) return;
          if (fixList.some((q) => q.employeeId === x.employeeId && q.day === d - 1)) return;
          const fx = makeAttFix(d - 1, s, x, d);
          fixList = [fx, ...fixList].slice(0, 200);
          ev("◷", "gold", `Docházka: ${emps.find((e) => e.id === x.employeeId)?.name ?? "zaměstnanec"}`, `${ATT_FIX_TEXT[fx.kind]} · ${s.name} – oprav v Docházka → Korektury`, t);
        }));
      }

      // Výpovědi: kdo má poslední den za sebou, odchází; ráno v 8:00 může někdo nový podat výpověď.
      if (h === 0) {
        emps = emps.map((e) => {
          if (e.terminatedDay != null || !e.resign || e.resign.state !== "Podaná" || d <= e.resign.lastDay) return e;
          ev("×", "red", `Odešel(a): ${e.name}`, `Skončila výpovědní lhůta · ${e.resign.reason}`, t);
          return { ...e, terminatedDay: e.resign.lastDay, history: [...(e.history ?? []), { day: d, text: `Odchod po výpovědi (${e.resign.reason})` }] };
        });
      }
      if (h === 8 && S.resignations !== false) {
        const mult = [0, 0.6, 1, 1.6][k];
        emps = emps.map((e) => {
          if (e.terminatedDay != null || e.guestOf || isManagement(e.id) || LEADERS.some((l) => l.id === e.id) || (e.resign && e.resign.state === "Podaná")) return e;
          if (e.resign && d - e.resign.day < 30) return e; // kdo se nechal přemluvit, měsíc neodchází
          const recent = (e.discipline ?? []).filter((r) => d - r.day < 30);
          const risks: [ResignCause, number][] = [
            ["postihy", recent.reduce((n, r) => n + (r.kind === "Napomenutí" ? 0.004 : r.kind === "Výtka" ? 0.009 : r.kind === "Srážka" ? 0.016 : 0), 0)],
            ["volno", leaveList.filter((l) => l.employeeId === e.id && l.state === "Zamítnuto" && l.from >= d - 14).length * 0.007],
            ["přetížení", (() => {
              let hrs = 0;
              for (let x = d - 7; x < d; x++) hrs += attendance[x]?.[e.id]?.h ?? 0;
              return (isBrigadnik(e) ? hrs > 30 : hrs > 52) ? 0.006 : 0;
            })()],
            ["peníze", e.performance < 60 ? 0.003 : 0],
            ["jen tak", 0.0008],
          ];
          let total = risks.reduce((n, [, r]) => n + r, 0) * mult;
          if (recent.some((r) => r.kind === "Pochvala" || r.kind === "Bonus")) total *= 0.5; // pochvala a bonus drží lidi
          if (!chance(total)) return e;
          const cause = [...risks].sort((a, b) => b[1] - a[1])[0][0];
          const reason = pick(RESIGN_TEXT[cause]);
          const lastDay = d + (isBrigadnik(e) ? RESIGN_NOTICE_BRIG : RESIGN_NOTICE_HPP);
          ev("✉", "red", `Výpověď: ${e.name}`, `„${reason}“ · poslední den ${lastDay}. den`, t);
          st = addStats(st, e.id, {}, `${tStamp} · Podal(a) výpověď: ${reason}`);
          return { ...e, resign: { day: d, lastDay, reason, cause, state: "Podaná" as const }, history: [...(e.history ?? []), { day: d, text: `Podal(a) výpověď: ${reason}` }] };
        });
      }

      // Ráno v 5:00: kdo se uzdravil, se vrací; někdo může onemocnět.
      if (h === 5) {
        emps = emps.map((e) => {
          if (e.status === "Nemoc" && e.sickUntil != null && e.sickUntil < d) {
            ev("✓", "green", `Zpátky v práci: ${e.name}`, "Nemocenská skončila", t);
            st = addStats(st, e.id, {}, `${autoStamp} · Návrat z nemocenské`);
            return { ...e, status: "Aktivní" as Status, sickUntil: undefined };
          }
          return e;
        });
        if (S.sickness) {
          const planned = new Set(planFor(d).flatMap((s) => s.members.map((m) => m.employeeId)));
          emps = emps.map((e) => {
            if (e.terminatedDay != null || e.guestOf || e.status !== "Aktivní" || !planned.has(e.id) || !chance(0.008 * k)) return e;
            const until = d + 1 + Math.floor(Math.random() * 4);
            const shift = planFor(d).find((s) => s.members.some((m) => m.employeeId === e.id));
            ev("!", "red", `Nemoc: ${e.name}`, `Neschopenka do dne ${until}${shift ? ` · chybí na směně ${shift.name}` : ""}`, t);
            st = addStats(st, e.id, {}, `${autoStamp} · Nemocenská do dne ${until}`);
            mailList = [{
              ...newMail(crypto.randomUUID(), "Zaměstnanec", `Omluvenka – ${e.name}`, "Personální požadavek", autoStamp, "Vysoká", "Nový",
                `Dobrý den, je mi špatně, byl(a) jsem u lékaře a mám neschopenku do dne ${until}. ${shift ? `Na směnu ${shift.name.toLowerCase()} ${shift.start}–${shift.end} nepřijdu. ` : ""}Omlouvám se.`),
              from: e.name, auto: true, dueAt: t + 3, deadline: `${dueLabel(t + 3)} najít náhradu`,
            }, ...mailList];
            return { ...e, status: "Nemoc" as Status, sickUntil: until };
          });
        }
      }

      // Ráno v 6:00: akční zboží – centrála ho rozváží v týdnu před akcí, po akci se doprodává a zbytek jde do odpisu.
      if (h === 6) {
        (seasonOf(d)?.closed ? [] : campaignRuns(d, d)).forEach((run) => {
          const prefix = `akce-${run.c.key}-${run.year}-`;
          run.c.items.forEach(([name, price, perHour, shelfCap], i) => {
            const id = promoId(run, i);
            if (d < promoArrive(run, i) || d > run.until - 2 || promoSeen.includes(id)) return;
            const sellDays = run.until - Math.max(d, run.from) + 1;
            const qty = Math.max(shelfCap, Math.ceil(perHour * 0.6 * (OPEN_TO - OPEN_FROM + 1) * sellDays * 1.05));
            if (S.mails && !promoSeen.some((x) => x.startsWith(prefix))) {
              mailList = [{
                ...newMail(crypto.randomUUID(), "Centrála", `Akční zboží: ${run.c.name} – rozpis závozů`, "Provozní problém", autoStamp, "Normální", "Nový",
                  `Dobrý den, posíláme akční zboží na akci ${run.c.name} (${dm(run.from)} – ${dm(run.until)}). Závozy: ${run.c.items.map(([n2], j) => `${n2} (${dm(Math.max(d, promoArrive(run, j)))})`).join(", ")}. Zboží najdete v Zásobách v kategorii Akční zboží. Je na komisi – platíte jen prodané kusy – a nedá se doobjednat. Po skončení akce běží ${PROMO_CLEAR_DAYS} dny doprodej se slevou 50 %, neprodaný zbytek jde k tíži prodejny jako odpis. Vystavte ho včas a hlídejte doplňování.`),
                auto: true, needsAction: false,
              }, ...mailList];
            }
            promoSeen = [...promoSeen, id];
            prods = [...prods, {
              id, name, category: "Akční zboží" as Category, price, shelf: Math.min(qty, shelfCap), min: Math.max(1, Math.round(shelfCap * 0.2)), max: shelfCap,
              warehouse: Math.max(0, qty - shelfCap), perHour, shelfLife: 365, expires: d + 365, ordered: 0, orderAt: null, discount: false,
              promo: { key: run.c.key, name: run.c.name, from: run.from, until: run.until },
            }];
            ev(run.c.icon, "gold", `Akční zboží dorazilo: ${name}`, `${qty} ks · ${run.c.name} · prodává se do ${dm(run.until)}`, t);
          });
        });
        prods.filter((p) => p.promo).forEach((p) => {
          const pr = p.promo!;
          const left = p.shelf + p.warehouse;
          if (d === pr.until + 1 && left > 0 && !p.discount) {
            prods = prods.map((x) => (x.id === p.id ? { ...x, discount: true, discountPct: 50 } : x));
            ev("🏷", "gold", `Doprodej −50 %: ${p.name}`, `Akce ${pr.name} skončila, zbývá ${left} ks. Za ${PROMO_CLEAR_DAYS} dny jde zbytek do odpisu.`, t);
          } else if (d > pr.until + PROMO_CLEAR_DAYS) {
            if (left > 0) {
              const loss = Math.round(left * p.price * PURCHASE_RATIO * SORTIMENT_FACTOR);
              acc = { ...acc, writeOffs: acc.writeOffs + loss };
              money_ -= loss; // komisní zboží se doplácí až teď
              woNew.push(woRecord(p, left, "Jiné", "Centrála", d, "06:00", `neprodané akční zboží po akci ${pr.name}`));
              ev("!", "red", `Odpis akčního zboží: ${p.name}`, `Po akci ${pr.name} zbylo ${left} ks · ztráta ${money(loss)}`, t);
            }
            prods = prods.filter((x) => x.id !== p.id);
            tasks = tasks.filter((k2) => k2.productId !== p.id);
          }
        });
      }

      // Ráno v 7:00: sezóny a svátky – co začíná dnes a na co centrála upozorňuje předem.
      if (h === 7) {
        const todayS = seasonOf(d);
        if (todayS && todayS.key !== seasonOf(d - 1)?.key) {
          ev(todayS.icon, todayS.closed ? "red" : "gold", todayS.closed ? "Dnes je zavřeno – státní svátek" : `Začíná: ${todayS.name}`, todayS.closed ? todayS.note : `${pctText(todayS.demand)} · ${todayS.note}`, t);
        }
        if (S.mails) {
          [14, 3].forEach((lead) => {
            const s = seasonOf(d + lead);
            if (!s || !s.announce || s.key === seasonOf(d + lead - 1)?.key) return;
            // Black Friday týden a samotný pátek stačí ohlásit jednou.
            if (s.key === "black-friday") return;
            const top = Object.entries(s.cats ?? {}).sort((a, b) => (b[1] as number) - (a[1] as number)).slice(0, 3).map(([c]) => c).join(", ");
            mailList = [{
              ...newMail(crypto.randomUUID(), "Centrála", `${s.name} za ${lead} ${lead === 3 ? "dny" : "dní"} – příprava prodejny`, "Provozní problém", autoStamp, lead === 3 ? "Vysoká" : "Normální", "Nový",
                `Dobrý den, za ${lead} ${lead === 3 ? "dny" : "dní"} začíná ${s.name}. Počítejte s tím, že přijde zhruba o ${Math.round((Math.max(s.demand, s.key === "black-week" ? 1.7 : 0) - 1) * 100)} % víc zákazníků než obvykle${top ? `, nejvíc půjde: ${top}` : ""}. ${lead === 14 ? "Naplánujte posílené směny (hlavně pokladny), rozhodněte žádosti o volno na ty dny a domluvte si výpomoc." : "Zkontrolujte obsazení směn a objednejte zboží, ať regály nezůstanou prázdné."} Bez posily směn se v náporu tvoří fronty a část tržeb uteče.`),
              auto: true, needsAction: false,
            }, ...mailList];
            ev("✉", "gold", `Centrála: ${s.name} za ${lead} ${lead === 3 ? "dny" : "dní"}`, "Připrav směny, volna a objednávky", t);
          });
        }
      }

      // Ráno v 7:00: zaměstnanci posílají žádosti o volno. Před svátky a v létě jich chodí víc a míří na ty dny.
      if (h === 7 && S.leaves) {
        let room = Math.max(0, 10 - leaveList.filter((l) => l.state === "Čeká").length);
        const hotDays = Array.from({ length: 19 }, (_, i) => d + 2 + i).filter((x) => leaveSeasonOf(x));
        const hot = hotDays.length ? leaveSeasonOf(hotDays[0]) : null;
        emps.filter((e) => e.terminatedDay == null && e.status === "Aktivní" && !isManagement(e.id) && !e.guestOf).forEach((e) => {
          if (room <= 0 || !chance(0.035 * k * (hot?.boost ?? 1))) return;
          if (leaveList.some((l) => l.employeeId === e.id && (l.state === "Čeká" || l.state === "Schváleno") && l.to >= d)) return;
          const seasonal = !!hot && chance(0.75);
          const from = seasonal ? pick(hotDays) : d + 2 + Math.floor(Math.random() * 4);
          const to = from + Math.floor(Math.random() * 3);
          leaveList = [...leaveList, { id: crypto.randomUUID(), employeeId: e.id, from, to, reason: seasonal && hot ? pick(hot.reasons) : pick(LEAVE_REASONS), state: "Čeká" }];
          room--;
          ev("✉", "gold", `Žádost o volno: ${e.name}`, `Den ${from}–${to} · vyřiď v Prioritách dne`, t);
        });
      }

      // Během dne chodí e-maily podle toho, co se na prodejně děje.
      if (S.mails && h >= 7 && h <= 20 && chance([0, 0.1, 0.2, 0.32][k])) {
        const open = mailList.filter((m) => m.auto && !m.sent && m.status !== "Vyřešený" && !m.archived).length;
        if (open < 18) {
          const team = emps.filter((e) => e.terminatedDay == null);
          const m = makeAutoMail({
            t, d, h, products: prods, employees: team, plan: planFor(dh),
            yesterday: dayList.find((r) => r.day === d - 1),
            factor: staffFactor(shiftsNow, team), trainings: cur.trainings, results: res,
          });
          if (m) {
            mailList = [m, ...mailList].slice(0, 300);
            // E-mail z HR o chybějících záznamech: jeho položky se objeví v Docházka → Korektury docházky.
            if (m.subject === HR_ATT_SUBJECT) {
              if (!fixList.some((q) => q.state === "Čeká" && !q.mailId)) {
                const cands: { s: Shift; x: Member; dd: number }[] = [];
                for (let dd = Math.max(1, dh - 7); dd < dh; dd++) {
                  planFor(dd).forEach((s) => s.members.forEach((x) => {
                    if (attendance[dd]?.[x.employeeId]?.s === "Práce" && !fixList.some((q) => q.employeeId === x.employeeId && q.day === dd)) cands.push({ s, x, dd });
                  }));
                }
                for (let i = 0; i < 3 && cands.length; i++) {
                  const c = cands.splice(Math.floor(Math.random() * cands.length), 1)[0];
                  fixList = [makeAttFix(c.dd, c.s, c.x, d), ...fixList].slice(0, 200);
                }
              }
              const mailId = m.id;
              fixList = fixList.map((q) => (q.state === "Čeká" && !q.mailId ? { ...q, mailId, source: "E-mail HR" as const } : q));
            }
            ev(m.help ? "⇄" : "✉", m.priority === "Urgentní" ? "red" : "gold", m.help ? "Nová žádost o výpomoc" : `Nový e-mail: ${m.from}`, m.subject, t);
          }
        }
      }

      // Žádosti o výpomoc z okolních prodejen – chodí samostatně, nezávisle na ostatních mailech.
      // Během dne (7–17 h, každé dvě hodiny) s větší šancí; najednou otevřených max. 6. Nemají termín.
      if (h === 0) {
        // Žádosti na dny, které už proběhly, tiše zmizí (prodejna si poradila jinak).
        mailList = mailList.map((m) => (m.help && !m.help.sent && m.status !== "Vyřešený" && m.help.day < d
          ? { ...m, status: "Vyřešený" as MailStatus, archived: true, history: [...m.history, `${autoStamp} · Prodejna si poradila jinak`] } : m));
      }
      if (S.mails && h >= 7 && h <= 17 && h % 2 === 1 && chance([0, 0.35, 0.55, 0.75][k])) {
        const openHelp = mailList.filter((m) => m.help && !m.help.sent && m.status !== "Vyřešený" && !m.overdue).length;
        if (openHelp < 6) {
          const team = emps.filter((e) => e.terminatedDay == null);
          const m = makeAutoMail({
            t, d, h, products: prods, employees: team, plan: planFor(dh), factor: staffFactor(shiftsNow, team),
            trainings: cur.trainings, results: res, onlyHelp: true,
          });
          if (m) {
            mailList = [m, ...mailList].slice(0, 300);
            // E-mail z HR o chybějících záznamech: jeho položky se objeví v Docházka → Korektury docházky.
            if (m.subject === HR_ATT_SUBJECT) {
              if (!fixList.some((q) => q.state === "Čeká" && !q.mailId)) {
                const cands: { s: Shift; x: Member; dd: number }[] = [];
                for (let dd = Math.max(1, dh - 7); dd < dh; dd++) {
                  planFor(dd).forEach((s) => s.members.forEach((x) => {
                    if (attendance[dd]?.[x.employeeId]?.s === "Práce" && !fixList.some((q) => q.employeeId === x.employeeId && q.day === dd)) cands.push({ s, x, dd });
                  }));
                }
                for (let i = 0; i < 3 && cands.length; i++) {
                  const c = cands.splice(Math.floor(Math.random() * cands.length), 1)[0];
                  fixList = [makeAttFix(c.dd, c.s, c.x, d), ...fixList].slice(0, 200);
                }
              }
              const mailId = m.id;
              fixList = fixList.map((q) => (q.state === "Čeká" && !q.mailId ? { ...q, mailId, source: "E-mail HR" as const } : q));
            }
            ev("⇄", "gold", "Nová žádost o výpomoc", m.subject, t);
          }
        }
      }

      // V 10:00 si občas někdo z kmenových zažádá o roli trenéra.
      if (h === 10) {
        let room = Math.max(0, 3 - appList.filter((a) => a.state === "Čeká").length);
        // Jen HPP, kdo ještě není trenér (ani vedoucí/zástupce/manažer) a není sám v zaučení.
        // Po zamítnutí to dotyčný zkusí znovu nejdřív za 14 dní.
        emps.filter((e) => e.terminatedDay == null && !e.guestOf && e.contract === "HPP" && !isTrainer(e) && !inOnboarding(e) && e.status !== "Nemoc" && e.performance >= 60)
          .forEach((e) => {
            if (room <= 0 || !chance(0.04 * k)) return;
            if (appList.some((a) => a.employeeId === e.id && (a.state === "Čeká" || (a.state === "Zamítnuto" && a.day > d - 14)))) return;
            appList = [...appList, {
              id: crypto.randomUUID(), employeeId: e.id, day: d, state: "Čeká",
              motivation: pick([
                "Rád/a bych předával/a zkušenosti novým kolegům.", "Baví mě učit lidi, s nováčky mám trpělivost.",
                "Chci se posunout a bonus by se mi hodil.", "Znám provoz dobře, můžu nováčkům ukázat, jak to tu chodí.",
              ]),
            }];
            room--;
            ev("◎", "gold", "Žádost o roli trenéra", `${e.name} · vyřiď v sekci Training`, t);
          });
      }

      // Dopoledne v 9:00 chodí nové životopisy; staří uchazeči po týdnu najdou jinou práci.
      if (h === 9 && S.candidates) {
        const gone = candList.filter((c) => c.arrived < d - 7);
        if (gone.length) ev("×", "gold", "Uchazeči odešli", `${gone.map((c) => c.name).join(", ")} – našli jinou práci`, t);
        candList = candList.filter((c) => c.arrived >= d - 7);
        const count = k === 1 ? (chance(0.5) ? 1 : 0) : k === 2 ? 1 + (chance(0.3) ? 1 : 0) : 2;
        const fresh = Array.from({ length: count }, () => makeCandidate(d));
        if (fresh.length && candList.length < 12) {
          candList = [...fresh, ...candList];
          ev("✉", "gold", `Nový životopis (${fresh.length})`, fresh.map((c) => `${c.name} – ${c.experience}`).join(" · "), t);
        }
      }

      // Vedení na směně hlídá své resorty: vyřazuje prošlé, posílá doplnit, přísní rovnou píšou.
      LEADERS.forEach((l) => {
        if (!duty.some(({ x }) => x.employeeId === l.id)) return;
        if (l.areas.length === 0) {
          // Martin řeší technické problémy z e-mailů.
          const tech = mailList.find((m) => !m.sent && m.category === "Provozní problém" && m.status !== "Vyřešený");
          if (tech && chance(0.5)) {
            mailList = mailList.map((m) => (m.id === tech.id ? {
              ...m, status: "Vyřešený" as MailStatus, archived: true, assignee: l.id,
              note: `${m.note ? `${m.note}\n` : ""}Vyřešil ${l.name}.`,
              history: [...m.history, `${autoStamp} · Vyřešil ${l.name}`],
            } : m));
            st = addStats(st, l.id, { tasks: 1 }, `${autoStamp} · Vyřešil technický problém: ${tech.subject}`);
            ev("⚙", "green", `${l.name} to vyřešil`, tech.subject, t);
          }
          return;
        }
        const mine = prods.filter((p) => l.areas.includes(p.category));
        const expired = mine.filter((p) => levelOf(p, d) === "expired");
        const problems = mine.filter((p) => levelOf(p, d) !== "ok" && levelOf(p, d) !== "soon");
        // Přísní píšou hned při prošlém zboží, ostatní až když je problémů hodně.
        const warnKey = `${l.id}-${d}`;
        const alreadyWarned = mailList.some((m) => m.auto && m.from === l.name && m.time.startsWith(`Den ${d} `));
        if (!alreadyWarned && ((l.strict && expired.length > 0) || problems.length >= 3)) {
          const angry = l.strict || problems.length >= 3;
          mailList = [{
            ...newMail(warnKey + crypto.randomUUID(), "Zaměstnanec", `${l.name}: problém v resortu ${l.areas[0]}`, "Kontrola kvality",
              autoStamp, angry ? "Vysoká" : "Normální", "Nový", l.warn(l.strict ? (expired.length ? expired : problems) : problems)),
            from: l.name, auto: true, dueAt: t + 4, deadline: dueLabel(t + 4),
          }, ...mailList];
          ev("!", "red", `${l.name} upozorňuje`, `${problems.length} problémů v resortu ${l.areas[0]}`, t);
        }
        // Jedna věc za hodinu: nejdřív vyřadit prošlé, pak poslat doplnit.
        const p = expired[0];
        if (p) {
          const loss = Math.round(p.shelf * p.price * PURCHASE_RATIO * SORTIMENT_FACTOR);
          prods = prods.map((x) => (x.id === p.id ? { ...x, shelf: 0, discount: false, discountPct: undefined } : x));
          // Zboží bylo zaplacené při objednávce – odpis je ztráta v hospodaření, z účtu už nic neodchází.
          acc = { ...acc, writeOffs: acc.writeOffs + loss };
          woNew.push(woRecord(p, p.shelf, "Prošlé", l.name, dh, `${pad(h)}:00`, `kontrola resortu ${l.areas[0]}`));
          st = addStats(st, l.id, { tasks: 1 }, `${autoStamp} · Vyřadil(a) prošlé: ${p.name}`);
          ev("!", "red", "Vyřazeno prošlé zboží", l.fix(p), t);
          return;
        }
        const low = mine.find((x) => (levelOf(x, d) === "out" || levelOf(x, d) === "low") && x.warehouse > 0 && !tasks.some((k2) => k2.productId === x.id));
        if (low && !tasks.some((k2) => k2.employeeId === l.id) && (!isBake(low) || hasFocus(byId.get(l.id), "Pekárna"))) {
          tasks = [...tasks, {
            id: crypto.randomUUID(), productId: low.id, employeeId: l.id, doneAt: t + 1,
            startMs: Date.now() + devOffset(), durationMs: restockSeconds(byId.get(l.id), st[l.id], d, isBake(low)) * 1000,
          }];
        }
      });

      // Propásnuté termíny e-mailů (u urgentních sankce od centrály).
      mailList = mailList.map((m) => {
        if (m.sent || m.overdue || m.dueAt == null || m.dueAt > t || m.status === "Vyřešený") return m;
        const fine = m.priority === "Urgentní" ? 2000 : 0;
        if (fine) {
          money_ -= fine;
          acc = { ...acc, extra: acc.extra + fine };
          tx(dh, "Výdaj", "Sankce od centrály", fine, `Nesplněno včas: ${m.subject}`, `${pad(h)}:00`);
        }
        ev("!", "red", "Propásnutý termín", `${m.subject}${fine ? ` · sankce ${money(fine)}` : ""}`, t);
        return { ...m, overdue: true, history: [...m.history, `${autoStamp} · Termín propásnut${fine ? `, sankce ${money(fine)}` : ""}`] };
      });

      // Reporty úseků: denně ve 20:00 (hodinu před zavíračkou) + zadané reporty před termínem.
      {
        const wosNow = [...woNew, ...cur.writeoffs];
        const leadersHere = LEADERS.filter((l) => emps.some((e) => e.id === l.id && e.terminatedDay == null));
        const mk = (l: Leader, kind: ReportRec["kind"], note?: string) =>
          buildReport(l, emps, prods, wosNow, mailList, shiftsNow, tasks.length, dh, t, kind, note);
        if (h === REPORT_HOUR) {
          leadersHere.forEach((l) => repNew.push(mk(l, "Denní")));
          ev("▧", "gold", "Denní reporty úseků", `${leadersHere.length} reportů od vedoucích – sekce Reporty`, t);
        }
        reqList = reqList.map((q) => {
          const missing = q.leaderIds.filter((id) => !q.done.includes(id));
          if (!missing.length || t < Math.max(q.createdAbs + 1, q.dueAbs - 1)) return q;
          missing.forEach((id) => { const l = LEADERS.find((x) => x.id === id); if (l) repNew.push(mk(l, "Na vyžádání", q.note || undefined)); });
          ev("▧", "green", "Zadané reporty doručeny", `${missing.length}× report · sekce Reporty`, t);
          return { ...q, done: [...q.done, ...missing] };
        });
      }

      // Během provozu se občas něco poškodí, zkazí nebo vrátí zákazník – zapíše se jako odpis s důvodem.
      if (h >= 8 && h <= 21 && duty.length && chance(0.05 * k)) {
        const pool = prods.filter((p) => p.shelf > 2 && p.expires >= d);
        const p = pool.length ? pick(pool) : undefined;
        if (p) {
          const fresh = ["Ovoce a zelenina", "Pečivo", "MASO", "MOPRO"].includes(p.category);
          const breakable = ["Nápoje", "Drogerie", "Trvanlivé a koření"].includes(p.category);
          const reason: WoReason = fresh && chance(0.5) ? "Zkažené / plíseň" : breakable || chance(0.6) ? "Poškozené" : "Vrácené zákazníkem";
          const notes: Record<string, string[]> = {
            "Zkažené / plíseň": ["nahnilé kusy v bedně", "plíseň na obalu", "porušené chlazení u regálu", "přezrálé, neprodejné"],
            "Poškozené": ["rozbité při vybalování", "spadlo z regálu", "protržený obal", "poškozeno vozíkem", "zmáčknuté balení"],
            "Vrácené zákazníkem": ["reklamace – vadný kus", "zákazník vrátil otevřené", "chyba v datu na obalu"],
          };
          const qty = Math.min(p.shelf, 1 + Math.floor(Math.random() * 3));
          const who = byId.get(pick(duty).x.employeeId)?.name ?? "Směna";
          const loss = Math.round(qty * p.price * PURCHASE_RATIO * SORTIMENT_FACTOR);
          prods = prods.map((x) => (x.id === p.id ? {
            ...x, shelf: x.shelf - qty,
            ...(x.shelf - qty === 0 ? { discount: false, discountPct: undefined } : {}),
          } : x));
          acc = { ...acc, writeOffs: acc.writeOffs + loss };
          woNew.push(woRecord(p, qty, reason, who, dh, `${pad(h)}:00`, pick(notes[reason])));
          ev("✕", "red", `Odpis: ${p.name}`, `${qty} ks · ${reason.toLowerCase()} · zapsal(a) ${who}`, t);
        }
      }

      // Samostatné doplňování: lidé na doplňování a ve skladu sami řeší, co dochází nebo je prošlé.
      // Doplňuje se kdykoli, když je někdo na směně – i v noci na vlastní (noční) směně.
      if (S.autoRestock && duty.length) {
        const busy = new Set(tasks.map((x) => x.employeeId));
        const workers = duty
          .map(({ x }) => x)
          .filter((x) => !busy.has(x.employeeId) && (["Krabicování / doplňování", "Brigádník", "Bez pozice"].includes(x.position) || x.fresh));
        const todo = prods
          .filter((p) => !tasks.some((x) => x.productId === p.id))
          .filter((p) => !(isBake(p) && ovenBroken(eqList)))
          .filter((p) => {
            const l = levelOf(p, d);
            return l === "expired" || ((l === "out" || l === "low") && p.warehouse > 0);
          })
          .sort((a, b) => LEVELS[levelOf(b, d)].rank - LEVELS[levelOf(a, d)].rank);
        // Pečivo peče pekař (z polotovaru), ostatní zboží doplňují lidé na krabicování.
        // Pekař dá do pece až 4 druhy najednou (kolik je volných míst v peci).
        const isBT = (k2: StockTask) => isBake(prods.find((x) => x.id === k2.productId) ?? { category: "MOPRO" });
        const nonBakeBusy = new Set(tasks.filter((k2) => !isBT(k2)).map((k2) => k2.employeeId));
        const bakers = duty.map(({ x }) => x).filter((x) => hasFocus(byId.get(x.employeeId), "Pekárna") && !nonBakeBusy.has(x.employeeId) && x.position !== "Hlavní pokladní");
        const ovenFree = Math.max(0, OVEN_SLOTS - tasks.filter(isBT).length);
        const bakeTodo = bakers.length ? todo.filter((p) => isBake(p) && levelOf(p, d) !== "expired" && p.warehouse > 0).slice(0, ovenFree) : [];
        if (bakeTodo.length) {
          const baker = bakers[0];
          const secs = Math.min(RESTOCK_MAX_S, Math.round(restockSeconds(byId.get(baker.employeeId), st[baker.employeeId], d, true) * (1 + 0.08 * (bakeTodo.length - 1))));
          const start = Date.now() + devOffset();
          bakeTodo.forEach((p) => {
            tasks = [...tasks, { id: crypto.randomUUID(), productId: p.id, employeeId: baker.employeeId, doneAt: t + 1, startMs: start, durationMs: secs * 1000 }];
          });
          ev("◐", "gold", `Pečení: ${bakeTodo.length} druhy`, `${byId.get(baker.employeeId)?.name ?? ""} · ${bakeTodo.map((p) => p.name).join(", ")}`, t);
        }
        // Pečivo bez volného pekaře nikdo jiný nepeče.
        const rest = todo.filter((p) => !bakeTodo.includes(p) && !(isBake(p) && levelOf(p, d) !== "expired"));
        rest.slice(0, Math.min(2, workers.length)).forEach((p, i) => {
          tasks = [...tasks, {
            id: crypto.randomUUID(), productId: p.id, employeeId: workers[i].employeeId, doneAt: t + 1,
            startMs: Date.now() + devOffset(), durationMs: restockSeconds(byId.get(workers[i].employeeId), st[workers[i].employeeId], d, isBake(p)) * 1000,
          }];
        });
      }

      // Ve 21:00 (před uzávěrkou ve 22:00) automatická objednávka podle doporučení – zaplatí se hned.
      if (S.autoOrder && h === 21) {
        let count = 0;
        let total = 0;
        const T = nextDelivery(t);
        prods = prods.map((p) => {
          const qty = recommendQty(p, t, d);
          if (qty <= 0) return p;
          count++;
          total += orderCost(p, qty);
          return withInbound(p, [...inboundOf(p), { qty, at: T }]);
        });
        if (count) {
          money_ -= total;
          tx(dh, "Výdaj", "Objednávka zboží", total, `Automatická objednávka · ${count} položek · závoz ${pad(DELIVERY_H)}:00`, `${pad(h)}:00`);
          ev("▤", "gold", "Automatická objednávka", `${count} položek za ${money(total)} · dorazí v ${pad(DELIVERY_H)}:00`, t);
        }
      }

      } // konec běžné (ne klidové) hodiny

      // Půlnoc: uzávěrka dne – docházka, náklady, výsledek; na konci měsíce výplata mezd.
      if (h === 0) {
        // Nevyřízené žádosti o volno, které už měly začít, propadnou – člověk je nespokojený.
        leaveList = leaveList.map((l) => {
          if (l.state !== "Čeká" || l.from > d) return l;
          const e = emps.find((x) => x.id === l.employeeId);
          if (e) {
            emps = emps.map((x) => (x.id === e.id ? { ...x, performance: Math.max(40, x.performance - 3) } : x));
            st = addStats(st, e.id, {}, `${autoStamp} · Žádost o volno propadla (nevyřízeno)`);
            ev("!", "red", `Propadlá žádost o volno`, `${e.name} · nikdo ji nevyřídil, výkon −3 %`, t);
          }
          return { ...l, state: "Propadlo" as const };
        });

        const D = dh;
        if (!acc.online) {
          // Celý den nikdo nebyl přihlášen – den se nepočítá (žádné náklady ani mzdy).
          attendance = { ...attendance, [D]: { [PAUSE_KEY]: { h: 0, s: "Mimo plán" } } };
        } else {
        const dayAtt = { ...(attendance[D] ?? {}) };
        emps.filter((e) => employedOn(e, D)).forEach((e) => {
          if (!dayAtt[e.id]) {
            dayAtt[e.id] = e.status === "Výpomoc"
              ? { h: SHIFT_NORM, s: "Práce", shift: "Výpomoc na jiné prodejně" }
              : { h: 0, s: e.status === "Nemoc" ? "Nemoc" : e.status === "Dovolená" ? "Dovolená" : "Mimo plán" };
          }
        });
        attendance = { ...attendance, [D]: dayAtt };

        // Zaučení: kdo byl v práci, se zlepšuje – s trenérem na směně mnohem rychleji.
        emps = emps.map((e) => {
          const ob = e.onboarding;
          if (!ob || ob.doneDay != null || e.terminatedDay != null || D < ob.startDay) return e;
          const worked = (dayAtt[e.id]?.h ?? 0) > 0;
          const withTrainer = !!ob.trainerId && (dayAtt[ob.trainerId]?.h ?? 0) > 0;
          const focus = focusSkill(e.position);
          const progress = { ...ob.progress };
          if (worked) SKILL_KEYS.forEach((sk) => {
            progress[sk] = Math.min(100, progress[sk] + (withTrainer ? 11 : 4) + (sk === focus ? 9 : 0) + Math.random() * 4);
          });
          const next: Onboarding = { ...ob, progress, daysWorked: ob.daysWorked + (worked ? 1 : 0) };
          if (worked && !withTrainer) ev("◎", "gold", `Zaučení bez trenéra: ${e.name}`, "Dnes se učil(a) sám/sama – jde to pomaleji", t);
          if (D < ob.startDay + ONBOARDING_DAYS - 1) return { ...e, onboarding: next };
          // Konec týdne zaučení – vyhodnocení.
          const avg = SKILL_KEYS.reduce((n, sk) => n + progress[sk], 0) / SKILL_KEYS.length;
          const skills = { ...(e.skills ?? { pokladna: 2, cerstvost: 2, sklad: 2, pekarna: 2, spolehlivost: 2 }) };
          SKILL_KEYS.forEach((sk) => { if (progress[sk] >= 80) skills[sk] = Math.min(5, skills[sk] + 1); });
          const perf = Math.max(40, Math.min(100, e.performance + Math.round((avg - 50) / 8)));
          const trainerName = emps.find((x) => x.id === ob.trainerId)?.name ?? "bez trenéra";
          mailList = [{
            ...newMail(crypto.randomUUID(), "Zaměstnanec", `Zaučení dokončeno – ${e.name}`, "Personální požadavek", autoStamp, "Normální", "Nový",
              `${e.name} dokončil(a) týden zaučení (trenér: ${trainerName}). Průměrný posun ${Math.round(avg)} %.\n` +
              SKILL_KEYS.map((sk) => `• ${SKILL_LABELS[sk]}: ${Math.round(progress[sk])} %`).join("\n") +
              `\n\n${avg >= 70 ? "Může pracovat samostatně." : "Doporučuji ještě chvíli dohled na směně."}\n\nLenka Petráňová`),
            from: "Lenka Petráňová", needsAction: false,
          }, ...mailList];
          st = addStats(st, e.id, {}, `${autoStamp} · Dokončil(a) zaučení (${Math.round(avg)} %)`);
          ev("◎", "green", `Zaučení dokončeno: ${e.name}`, `Průměr ${Math.round(avg)} % · trenér ${trainerName}`, t);
          return { ...e, onboarding: { ...next, doneDay: D }, skills, performance: perf };
        });

        // Hlídání zákonných limitů brigádníků – upozornění od HR.
        emps.filter((e) => e.terminatedDay == null && isBrigadnik(e) && !e.guestOf).forEach((e) => {
          const lim = brigLimit(e, attendance, D);
          if (lim.pct < 80) return;
          const over = lim.pct >= 100;
          const subject = `${over ? "Překročen" : "Blíží se"} limit ${lim.kind}: ${e.name}`;
          if (mailList.some((m) => m.subject === subject && m.status !== "Vyřešený" && !m.archived)) return;
          mailList = [{
            ...newMail(crypto.randomUUID(), "Centrála", subject, "Personální požadavek", autoStamp, over ? "Urgentní" : "Vysoká", "Nový",
              lim.kind === "DPP"
                ? `${e.name} má na DPP odpracováno ${lim.used} h z ročního limitu ${lim.limit} h. ${over ? "Limit je překročený – to je porušení zákoníku práce. Okamžitě ho stáhni ze směn nebo s ním uzavři DPČ či HPP." : "Hlídej mu směny, ať limit nepřekročí."}`
                : `${e.name} má na DPČ v průměru ${lim.used} h týdně, limit je ${lim.limit} h. ${over ? "To je víc, než zákon dovoluje – uber mu dny nebo mu nabídni HPP." : "Blíží se limitu, uber mu prosím směny."}`),
            from: "HR oddělení", auto: true, dueAt: t + 24, deadline: dueLabel(t + 24),
          }, ...mailList];
          ev("!", over ? "red" : "gold", `Limit ${lim.kind}: ${e.name}`, lim.text, t);
        });

        const opCosts = dailyCosts(cur.costs);
        const wages = dayWages(emps, D, attendance);
        const rec: DayRecord = {
          day: D, revenue: Math.round(acc.revenue), customers: acc.customers, income: acc.income,
          costs: Math.round(opCosts), wages: Math.round(wages), purchases: Math.round(acc.purchases), extra: acc.extra, writeOffs: Math.round(acc.writeOffs),
          hours: Object.values(dayAtt).reduce((n, a) => n + a.h, 0),
          staffFactor: acc.factorHours ? acc.factorSum / acc.factorHours : 0,
        };
        dayList = [...dayList.filter((r) => r.day !== D), rec].sort((a, b) => a.day - b.day).slice(-400);
        tx(D, "Příjem", "Tržby", rec.revenue, `Tržby za den ${D} (${rec.customers} zákazníků)`);
        cur.costs.forEach((c) => tx(D, "Výdaj", "Provozní náklady", c.monthly / MONTH_DAYS, `${c.name} (denní podíl)`));
        money_ -= opCosts;
        const result = resultOf(rec);
        ev("Kč", result >= 0 ? "green" : "red", `Uzávěrka dne ${D}`, `Tržby ${money(rec.revenue)} · výsledek ${signed(result)}`, t);
        } // konec uzávěrky běžného dne

        if (D % MONTH_DAYS === 0) {
          const m = monthOf(D);
          const rows = payrollOf(emps, m, attendance, D);
          const total = rows.reduce((n, r) => n + r.total, 0);
          pays = [...pays.filter((x) => x.month !== m), { month: m, rows, total, paidDay: D }];
          money_ -= total;
          tx(D, "Výdaj", "Mzdy", total, `Výplata mezd za ${m}. měsíc – ${rows.length} lidí vč. odvodů`);
          ev("Kč", "gold", `Výplata mezd za ${m}. měsíc`, `${rows.length} lidí · ${money(total)} vč. odvodů`, t);
        }

        // Starou docházku (víc než 120 dní) už nedržíme.
        const keep: AttMap = {};
        Object.keys(attendance).forEach((k) => { if (Number(k) > D - 120) keep[k] = attendance[k]; });
        attendance = keep;
        acc = emptyAcc(d);
      }
    }

    if (awayNew.length) {
      const done = awayNew.filter((r) => r.kind !== "Chybí ve skladu").length;
      const miss = awayNew.length - done;
      news.unshift({
        id: crypto.randomUUID(), icon: "▣", tone: miss ? "gold" : "green", title: "Lidé doplňovali bez tebe",
        text: `${done}× doplněno${miss ? ` · ${miss}× chybí ve skladu` : ""} – potvrď v Zásobách → Doplněno bez tebe`, time: `${pad(absHour % 24)}:00`,
      });
      setAwayRestocks((list) => [...awayNew.reverse(), ...list].slice(0, 500));
    }
    if (offlineHours > 0) {
      news.unshift({
        id: crypto.randomUUID(), icon: "↻", tone: "gold", title: "Mezitím se na prodejně dělo",
        text: `${offlineHours} h provozu proběhlo, když jsi nebyl(a) přihlášen(a) – zkontroluj maily, žádosti a události`, time: `${pad(absHour % 24)}:00`,
      });
    }
    if (quietHours > 0) {
      news.unshift({
        id: crypto.randomUUID(), icon: "Ⅱ", tone: "gold", title: "Prodejna stála, když jsi nebyl(a) přihlášen(a)",
        text: `${quietHours} h bez dění – termíny, trvanlivost a žádosti se posunuly, nic se nenahromadilo`, time: `${pad(absHour % 24)}:00`,
      });
    }
    setProducts(prods);
    if (eqList !== cur.equipment) setEquipment(eqList);
    setResults(res);
    setStats(st);
    setStockTasks(tasks);
    if (emps !== cur.staff) setStaff(emps);
    setToday(acc);
    setCash(Math.round(money_));
    setAtt(attendance);
    setDays(dayList);
    setPayrolls(pays);
    setTxs(txList);
    if (mailList !== cur.mails) setMails(mailList);
    if (fixList !== cur.attFixes) setAttFixes(fixList);
    if (bakeSt !== cur.bakeStats) setBakeStats(bakeSt);
    if (bakePl !== cur.bakePlan) setBakePlan(bakePl);
    if (leaveList !== cur.leaves) setLeaves(leaveList);
    if (candList !== cur.candidates) setCandidates(candList);
    if (sessList !== cur.sessions) setSessions(sessList);
    if (replyList !== cur.pendingReplies) setPendingReplies(replyList);
    if (appList !== cur.trainerApps) setTrainerApps(appList);
    if (woNew.length) setWriteoffs((list) => [...woNew.reverse(), ...list].slice(0, 3000));
    if (promoSeen !== cur.promoSent) setPromoSent(promoSeen.slice(-600));
    if (repNew.length) setReports((list) => [...repNew, ...list].slice(0, 600));
    if (reqList !== cur.reportReqs) {
      const upd = new Map(reqList.map((q) => [q.id, q]));
      setReportReqs((list) => list.map((q) => upd.get(q.id) ?? q));
    }
    if (news.length) setEvents((list) => [...news.slice(0, 12), ...list].slice(0, 30));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [absHour, clockReady]);

  // Doručení odpovědí, které už „dorazily“.
  useEffect(() => {
    if (!clockReady || nowMs === null || pendingReplies.length === 0) return;
    const due = pendingReplies.filter((r) => r.dueMs <= nowMs);
    if (due.length === 0) return;
    setPendingReplies((list) => list.filter((r) => !due.some((d) => d.id === r.id)));
    setMails((list) => [
      ...due.map((r): Mail => ({
        ...newMail(crypto.randomUUID(), r.store, r.subject, "Zpráva", stamp, "Normální", "Nový", r.body),
        from: r.fromName, needsAction: false,
      })),
      ...list,
    ]);
    due.forEach((r) => addEvent("✉", "gold", `Odpověď: ${r.fromName}`, r.subject));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowMs, clockReady]);

  // Dokončení školení v zázemí (reálný čas) – vyhodnocení a návrat na úsek.
  useEffect(() => {
    if (!clockReady || nowMs === null) return;
    // Kdo má stav „Školení“, ale žádné školení neběží, vrátí se do práce.
    if (staffReady && staff.some((e) => e.status === "Školení" && !sessions.some((x) => x.employeeId === e.id))) {
      setStaff((list) => list.map((e) => (e.status === "Školení" && !sessions.some((x) => x.employeeId === e.id) ? { ...e, status: "Aktivní" as Status } : e)));
    }
    const due = sessions.filter((x) => x.startMs + x.durationMs <= nowMs);
    if (due.length === 0) return;
    setSessions((list) => list.filter((x) => !due.some((d) => d.employeeId === x.employeeId && d.trainingId === x.trainingId)));
    due.forEach((sess) => {
      const e = staff.find((x) => x.id === sess.employeeId);
      const tr = trainings.find((x) => x.id === sess.trainingId);
      if (!e || !tr) return;
      const prev = results[e.id]?.[tr.id] ?? { progress: 0, score: null, attempts: 0, done: false, completedAt: "" };
      const score = Math.max(30, Math.min(100, Math.round(e.performance - 20 + Math.random() * 40)));
      const pass = score >= PASS_SCORE;
      setResults((all) => ({
        ...all,
        [e.id]: {
          ...(all[e.id] ?? {}),
          [tr.id]: pass
            ? { progress: 100, score, attempts: prev.attempts, done: true, completedAt: stamp }
            : { progress: 0, score, attempts: prev.attempts + 1, done: false, completedAt: "" },
        },
      }));
      setStaff((list) => list.map((x) => (x.id === e.id ? {
        ...x, status: x.status === "Školení" ? ("Aktivní" as Status) : x.status,
        performance: pass ? Math.min(100, x.performance + 2) : x.performance,
      } : x)));
      addEvent("✎", pass ? "green" : "red", pass ? "Školení dokončeno" : "Školení neprošlo", `${e.name} · ${tr.name} · ${score} % · zpátky na úseku`);
      logFor(e.id, {}, pass ? `Dokončil(a) školení „${tr.name}“ (${score} %)` : `Neprošel(a) školením „${tr.name}“ (${score} %) – může jít znovu`);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowMs, clockReady]);

  // (Musí být až za hodinovou simulací, aby ji doplnění nepřepsalo.)
  /* --- Doplňování v reálném čase --- */
  useEffect(() => {
    if (!clockReady || nowMs === null || stockTasks.length === 0) return;
    // Starší úkoly bez času dostanou start teď.
    if (stockTasks.some((x) => x.startMs == null || x.durationMs == null)) {
      setStockTasks((list) => list.map((x) => (x.startMs == null || x.durationMs == null ? {
        ...x, startMs: nowMs, durationMs: restockSeconds(employees.find((e) => e.id === x.employeeId), stats[x.employeeId], day) * 1000,
      } : x)));
      return;
    }
    const due = stockTasks.filter((x) => (x.startMs as number) + (x.durationMs as number) <= nowMs);
    if (due.length === 0) return;
    const ids = new Set(due.map((x) => x.id));
    setStockTasks((list) => list.filter((x) => !ids.has(x.id)));
    due.forEach((k) => {
      const p = products.find((x) => x.id === k.productId);
      if (!p) return;
      const expired = p.shelf > 0 && p.expires < day;
      const base = expired ? 0 : p.shelf;
      const qty = Math.min(p.warehouse, p.max - base);
      const name = nameOf(k.employeeId);
      if (expired) {
        const loss = Math.round(p.shelf * p.price * PURCHASE_RATIO * SORTIMENT_FACTOR);
        setToday((a) => ({ ...a, writeOffs: a.writeOffs + loss }));
        logWriteOff(woRecord(p, p.shelf, "Prošlé", name, day, clock, isBake(p) ? "staré pečivo při pečení" : "vyřazeno při doplňování"));
      }
      setProducts((list) => list.map((x) => {
        if (x.id !== p.id) return x;
        const xExpired = x.shelf > 0 && x.expires < day;
        const xBase = xExpired ? 0 : x.shelf;
        const xQty = Math.min(x.warehouse, x.max - xBase);
        return {
          ...x, shelf: xBase + xQty, warehouse: x.warehouse - xQty,
          expires: xBase === 0 ? day + x.shelfLife : x.expires, discount: xBase === 0 ? false : x.discount, discountPct: xBase === 0 ? undefined : x.discountPct,
        };
      }));
      if (isBake(p)) {
        addEvent("◐", "green", `Upečeno: ${p.name}`, `${name} upekl(a) ${qty} ks z polotovaru${expired ? " a vyřadil(a) staré pečivo" : ""} · ${mmss(k.durationMs ?? 0)}`);
        logFor(k.employeeId, { tasks: 1 }, `Upekl(a) ${p.name} (${qty} ks) za ${mmss(k.durationMs ?? 0)}`);
      } else {
        addEvent("▣", "green", `Doplněno: ${p.name}`, `${name} doplnil(a) ${qty} ks${expired ? " a vyřadil(a) prošlé" : ""} · ${mmss(k.durationMs ?? 0)}`);
        logFor(k.employeeId, { tasks: 1 }, `Doplnil(a) ${p.name} (${qty} ks) za ${mmss(k.durationMs ?? 0)}`);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowMs, clockReady]);

  // Odpovědi regionálního manažera (v reálném čase).
  useEffect(() => {
    if (!clockReady || nowMs === null || bossPending.length === 0) return;
    const due = bossPending.filter((x) => x.dueMs <= nowMs && !bossInflight.current.has(x.id));
    if (!due.length) return;
    due.forEach((x) => bossInflight.current.add(x.id));
    const yRec = days.find((r) => r.day === day - 1);
    const ctx: BossCtx = {
      cash, hour, staffCount: employees.length,
      expired: products.filter((p) => levelOf(p, day) === "expired").length,
      outItems: products.filter((p) => levelOf(p, day) === "out").length,
      yesterdayResult: yRec ? resultOf(yRec) : null, writeOffsYesterday: yRec?.writeOffs ?? 0,
      openHelp: mails.filter((m) => m.help && !m.help.sent).length,
    };
    // Kontext prodejny pro AI – jen skutečná data ze hry.
    const cov = coverageOf(activeShifts.flatMap((sh) => sh.members), employees, sumNeeds(activeShifts));
    const names = (l: Product[]) => l.slice(0, 8).map((p) => p.name).join(", ") || "nic";
    const context = [
      `Den ${day} (${WEEKDAYS[weekdayIndex(day)]}), ${clock}. Peníze na účtu: ${money(cash)}.`,
      `Zaměstnanců: ${employees.length} (HPP ${employees.filter((e) => !isBrigadnik(e)).length}, brigádníků ${employees.filter(isBrigadnik).length}); nemocní: ${employees.filter((e) => e.status === "Nemoc").length}, na dovolené: ${employees.filter((e) => e.status === "Dovolená").length}.`,
      activeShifts.length ? `Právě běží: ${activeShifts.map((sh) => sh.name).join(" + ")} – přítomno ${cov.present} lidí${cov.missing.length ? `, chybí ${missingText(cov)}` : ", plně obsazeno"}.` : "Teď neběží žádná směna (zavřeno).",
      `Prošlé zboží v regálu: ${names(products.filter((p) => levelOf(p, day) === "expired"))}. Došlo: ${names(products.filter((p) => levelOf(p, day) === "out"))}. Dochází: ${names(products.filter((p) => levelOf(p, day) === "low"))}.`,
      yRec ? `Včera (den ${yRec.day}): tržby ${money(yRec.revenue)}, mzdy ${money(yRec.wages)}, odpisy ${money(yRec.writeOffs)}, výsledek ${signed(resultOf(yRec))}, obsazení ${Math.round(yRec.staffFactor * 100)} %.` : "Včerejší výsledek zatím není.",
      `Dnes zatím: tržby ${money(today.revenue)}, odpisy ${money(today.writeOffs)}.`,
      `Nevyřízené maily: ${mails.filter((m) => !m.sent && !m.archived && m.status !== "Vyřešený" && !m.help).length}, žádosti o výpomoc od jiných prodejen: ${ctx.openHelp}.`,
      `Nováčci v zaučení: ${employees.filter(inOnboarding).map((e) => e.name).join(", ") || "nikdo"}.`,
      `\nPodrobně:\n${storeContext()}`,
    ].join("\n");
    const history = [...bossMsgs.map((m) => ({ from: m.from, text: m.text }))].slice(-15);
    const finish = (reply: string) => {
      const ids = new Set(due.map((x) => x.id));
      setBossPending((l) => l.filter((x) => !ids.has(x.id)));
      due.forEach((x) => bossInflight.current.delete(x.id));
      const at = Date.now() + devOffset();
      setBossMsgs((l) => [...l, { id: crypto.randomUUID(), from: "boss" as const, text: reply, stamp, ms: at }].slice(-400));
      addEvent("☎", "gold", "Odpověď od Tomáše Buřiče", reply.length > 90 ? `${reply.slice(0, 90)}…` : reply);
    };
    // Nejdřív zkusí AI (src/app/api/boss/route.ts + klíč GEMINI / GROQ / ANTHROPIC); když není nebo do 20 s neodpoví, odpoví vestavěná logika.
    const fallback = () => bossReply(due.map((x) => x.text).join(" "), due[due.length - 1].topic, ctx, history);
    fetch("/api/boss", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: history, context }), signal: AbortSignal.timeout(20000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { text?: string } | null) => finish(j?.text?.trim() || fallback()))
      .catch(() => finish(fallback()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowMs, clockReady, bossPending.length]);
  // Otevřený chat = přečteno.
  useEffect(() => {
    if (activePage !== "WhatsApp" || !bossMsgs.length) return;
    const lastMs = Math.max(...bossMsgs.map((m) => m.ms));
    if (lastMs > bossSeen) setBossSeen(lastMs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePage, bossMsgs.length]);


  const yesterdayRec = days.find((r) => r.day === day - 1);
  const wagesToday = useMemo(() => dayWages(staff, day, att), [staff, day, att]);

  const resetAll = async () => {
    if (!window.confirm("Opravdu smazat VŠECHNA data prodejny a začít od nuly? Tohle nejde vrátit.")) return;
    try {
      await storage.clearAll();
      window.location.reload();
    } catch (err) {
      setNotice(`Smazání se nepovedlo: ${err instanceof Error ? err.message : "neznámá chyba"}. Zkontroluj v Supabase oprávnění pro mazání.`);
    }
  };

  /* --- Priority dne --- */
  const shiftCov = coverageOf(activeShifts.flatMap((s) => s.members), employees, sumNeeds(activeShifts));
  const shiftIssues = shiftCov.absent + missingCount(shiftCov);
  const stockIssues = products.filter((p) => levelOf(p, day) !== "ok").length;
  const pendingLeaves = leaves.filter((l) => l.state === "Čeká" && employees.some((e) => e.id === l.employeeId)).length;
  const isDone = (key: string) => (key === "leave" ? pendingLeaves === 0 : tasksDone[key] === day);
  const priorities = [
    {
      key: "shift" as const,
      title: activeShifts.length ? `Zkontrolovat směnu (${activeShifts.map((s) => s.name.toLowerCase()).join(" + ")})` : "Zkontrolovat směnu",
      sub: `Personál · ${shiftIssues ? `${shiftIssues} problémů` : "bez problémů"}`,
      dot: shiftIssues ? "urgent" : "normal",
    },
    {
      key: "stock" as const,
      title: "Prověřit stav zásob",
      sub: `Sklad · ${stockIssues} položek k řešení`,
      dot: stockIssues ? "warning" : "normal",
    },
    {
      key: "leave" as const,
      title: "Vyřídit žádosti o volno",
      sub: `Personalistika · ${pendingLeaves} čekají`,
      dot: "normal",
    },
  ];
  const openPriorities = priorities.filter((p) => !isDone(p.key)).length;
  // Rychlé akce u priorit – dají se udělat rovnou z Přehledu.
  const brokenEq = equipment.filter((e) => e.broken);
  const nearLowCount = products.filter((p) => p.warehouse > 0 && !stockTasks.some((t) => t.productId === p.id) && ((p.shelf > 0 && p.expires < day) || nearLow(p))).length;
  const cleanLeaves = leaves.filter((l) => l.state === "Čeká" && employees.some((e) => e.id === l.employeeId) && checkLeave(l).issues.length === 0);
  type PrioAct = { label: string; run: () => void; disabled?: boolean };
  const priorityActions: Record<"shift" | "stock" | "leave", PrioAct[]> = {
    shift: [
      { label: "Plán směn", run: () => setActivePage("Plán směn") },
    ],
    stock: [
      { label: `Poslat doplnit, co dochází (${nearLowCount})`, run: () => stockActions.restockLow(), disabled: nearLowCount === 0 },
      { label: "Expiruje nejdřív", run: () => setActivePage("Zásoby a zboží") },
    ],
    leave: [
      { label: `Schválit bez problémů (${cleanLeaves.length})`, run: () => cleanLeaves.forEach((l) => decideLeave(l.id, true)), disabled: cleanLeaves.length === 0 },
      { label: "Dovolené", run: () => setActivePage("Dovolené") },
    ],
  };
  const openHelpCount = mails.filter((m) => m.help && !m.help.sent && m.status !== "Vyřešený").length;
  const redReports = reports.filter((r) => r.day === day && r.score < REPORT_RED).length;
  const openMails = mails.filter((m) => !m.sent && !m.archived && m.status !== "Vyřešený" && !m.help).length;
  const extraPriorities = [
    {
      key: "equip", count: brokenEq.length, dot: "urgent", title: "Porouchané vybavení",
      sub: `Provoz · ${brokenEq.map((e) => e.name).slice(0, 3).join(", ")}${brokenEq.length > 3 ? "…" : ""}`,
      open: () => document.getElementById("equip-panel")?.scrollIntoView({ behavior: "smooth", block: "start" }),
      acts: [{ label: "Zavolat servis na vše", run: () => brokenEq.filter((e) => e.fixAt == null).forEach((e) => callService(e.id)), disabled: !brokenEq.some((e) => e.fixAt == null) }] as PrioAct[],
    },
    {
      key: "resign", count: employees.filter((e) => e.resign?.state === "Podaná").length, dot: "urgent", title: "Výpovědi zaměstnanců",
      sub: `Personál · ${employees.filter((e) => e.resign?.state === "Podaná").map((e) => e.name).slice(0, 3).join(", ")} – zkus je přemluvit`,
      open: () => setActivePage("Zaměstnanci"), acts: [] as PrioAct[],
    },
    (() => {
      const near = employees.filter((e) => isBrigadnik(e) && !e.guestOf).map((e) => ({ e, l: brigLimit(e, att, day) })).filter((x) => x.l.pct >= LIMIT_WARN).sort((a, b) => b.l.pct - a.l.pct);
      return {
        key: "brig", count: near.length, dot: near.some((x) => x.l.pct >= LIMIT_DANGER) ? "urgent" : "warning", title: "Brigádníci u limitu hodin",
        sub: `DPP / DPČ · ${near.slice(0, 3).map((x) => `${x.e.name.split(" ")[0]} ${x.l.pct} %`).join(", ")}${near.length > 3 ? "…" : ""} – plánuj je opatrně`,
        open: () => setActivePage("Zaměstnanci"), acts: [{ label: "Plán směn", run: () => setActivePage("Plán směn") }] as PrioAct[],
      };
    })(),
    { key: "help", count: openHelpCount, dot: "warning", title: "Žádosti o výpomoc", sub: `Jiné prodejny · ${openHelpCount} čeká`, open: () => setActivePage("Výpomoc"), acts: [] as PrioAct[] },
    { key: "rep", count: redReports, dot: "urgent", title: "Reporty pod 85 %", sub: `Úseky · ${redReports} dnes v červených číslech`, open: () => setActivePage("Reporty"), acts: [] as PrioAct[] },
    { key: "mail", count: openMails, dot: "normal", title: "Nevyřízené e-maily", sub: `Komunikace · ${openMails} čeká`, open: () => setActivePage("Komunikace"), acts: [] as PrioAct[] },
  ];
  // Zítřek na první pohled: obsazení směn, kdo chybí, závoz, žádosti.
  const tomorrow = activePage !== "Přehled" ? { shifts: [] as { id: string; name: string; time: string; filled: number; need: number; missing: number; missingText: string }[], away: [] as string[], deliveryItems: 0, deliveryQty: 0, leaveReq: 0, help: 0 } : (() => {
    const t = day + 1;
    const st = expectedForDay(employees, leaves, t, loans);
    const pl = planOfDay(t);
    const shifts = pl.map((sh) => {
      const cov = coverageOf(sh.members, st, needsOf(sh));
      return { id: sh.id, name: sh.name, time: `${sh.start}–${sh.end}`, filled: filledTotal(cov), need: needTotal(cov), missing: missingCount(cov), missingText: cov.missing.length ? `Chybí ${missingText(cov)}` : "Obsazeno" };
    });
    const away = st.filter((e) => !e.guestOf && (e.status === "Dovolená" || e.status === "Nemoc")).map((e) => `${e.name.split(" ")[0]} ${e.name.split(" ")[1]?.[0] ?? ""}. (${e.status === "Dovolená" ? "dovolená" : "nemoc"})`);
    const until = day * 24 + 6;
    const inc = products.map((p) => inboundOf(p).filter((x) => x.at > absHour && x.at <= until).reduce((n, x) => n + x.qty, 0)).filter((q) => q > 0);
    return {
      shifts, away,
      deliveryItems: inc.length, deliveryQty: inc.reduce((a, b) => a + b, 0),
      leaveReq: leaves.filter((l) => l.state === "Čeká" && l.from <= t && l.to >= t).length,
      help: mails.filter((m) => m.help && !m.help.sent && m.status !== "Vyřešený" && m.help.day === t).length,
    };
  })();

  /* --- Lenka: seznam všeho, co je potřeba vyřídit, a její práce --- */
  const empById = new Map(employees.map((e) => [e.id, e]));
  const todoItems: TodoItem[] = [];
  activeShifts.forEach((s) => s.members.forEach((m) => {
    const e = empById.get(m.employeeId);
    if (e && !isPresent(e)) todoItems.push({ key: `absent:${s.id}:${m.employeeId}`, group: "Personál", title: `Náhrada za ${e.name}`, detail: `${s.name} směna · ${m.position} · ${e.status.toLowerCase()}`, urgent: true });
  }));
  shiftCov.missing.filter((m) => m.position).forEach((m) => todoItems.push({
    key: `gap:${m.position}`, group: "Personál", title: `Doplnit úsek ${m.position}`, detail: `Chybí ${m.count} · Lenka přesune někoho, kdo přebývá, nebo povolá volného`, urgent: m.position === "Hlavní pokladní",
  }));
  if (activeShifts.length && shiftCov.cash < shiftCov.cashNeed) todoItems.push({ key: "cash", group: "Personál", title: "Posílit druhou pokladnu", detail: `Odbíhá ${shiftCov.cash} z ${shiftCov.cashNeed}`, urgent: false });
  if (activeShifts.length && !isDone("shift")) todoItems.push({ key: "check:shift", group: "Kontroly", title: "Denní kontrola směny", detail: "Obchůzka prodejny, docházka, pokladny", urgent: false });
  if (!isDone("stock")) todoItems.push({ key: "check:stock", group: "Kontroly", title: "Denní kontrola zásob", detail: "Projít kategorie zboží", urgent: false });
  mails.filter((m) => !m.sent && !m.archived && m.status !== "Vyřešený" && m.needsAction).forEach((m) => todoItems.push({
    key: `mail:${m.id}`, group: m.help ? "Výpomoc" : "E-maily", title: m.subject, detail: `${m.from}${m.deadline ? ` · ${m.deadline}` : ""}${m.overdue ? " · PO TERMÍNU" : ""}`, urgent: m.priority === "Urgentní" || !!m.overdue,
  }));
  leaves.filter((l) => l.state === "Čeká").forEach((l) => {
    const e = empById.get(l.employeeId);
    if (e) todoItems.push({ key: `leave:${l.id}`, group: "Žádosti o volno", title: `Volno – ${e.name}`, detail: `Den ${l.from}–${l.to} · ${l.reason} · Lenka schválí, pokud nebude chybět moc lidí`, urgent: l.from <= day + 1 });
  });
  products.filter((p) => levelOf(p, day) !== "ok").sort((a, b) => LEVELS[levelOf(b, day)].rank - LEVELS[levelOf(a, day)].rank).forEach((p) => {
    const l = levelOf(p, day);
    const plan = l === "expired" ? "vyřadí" : l === "soon" ? "zlevní" : p.warehouse > 0 ? "pošle někoho doplnit" : "objedná";
    todoItems.push({ key: `stock:${p.id}`, group: "Zboží", title: `${p.name} – ${LEVELS[l].label.toLowerCase()}`, detail: `${p.category} · Lenka ${plan}`, urgent: l === "expired" });
  });

  const lenka = employees.find((e) => e.id === LENKA_ID);
  const lenkaSay = (text: string) => {
    addEvent("★", "green", "Lenka Petráňová", text);
    logFor(LENKA_ID, { tasks: 1 }, text);
  };
  const doLenka = (key: string) => {
    const [kind, a, b] = key.split(":");
    if (kind === "mail") {
      const m = mails.find((x) => x.id === a);
      if (!m) return;
      if (m.help && !m.help.sent) {
        const dayPlan = planOfDay(m.help.day);
        const inPlan = (id: string) => dayPlan.some((s) => s.members.some((x) => x.employeeId === id));
        const pickIds = helpEmployees(m.help.day)
          .filter((e) => e.status === "Aktivní" && !isManagement(e.id) && !e.role)
          .sort((x, y) => Number(inPlan(x.id)) - Number(inPlan(y.id)))
          .slice(0, m.help.count).map((e) => e.id);
        sendHelp(m.id, pickIds);
        return lenkaSay(`Vyřídila výpomoc pro ${m.help.store}: poslala ${pickIds.length} z ${m.help.count}`);
      }
      setMails((list) => list.map((x) => (x.id === a ? {
        ...x, status: "Vyřešený" as MailStatus, archived: true, read: true,
        note: `${x.note ? `${x.note}\n` : ""}Vyřídila Lenka Petráňová.`, history: [...x.history, `${stamp} · Vyřídila Lenka Petráňová`],
      } : x)));
      return lenkaSay(`Vyřídila e-mail „${m.subject}“`);
    }
    if (kind === "leave") {
      const l = leaves.find((x) => x.id === a);
      if (!l) return;
      // Lenka se řídí pravidly dovolených: schválí jen žádost bez problému.
      const c = checkLeave(l);
      const approve = c.issues.length === 0;
      decideLeave(l.id, approve);
      return lenkaSay(`${approve ? "Schválila" : "Zamítla"} volno – ${nameOf(l.employeeId)}${approve ? "" : ` (${c.issues[0].text.replace(/\.$/, "")})`}`);
    }
    if (kind === "stock") {
      const p = products.find((x) => x.id === a);
      if (!p) return;
      const l = levelOf(p, day);
      if (l === "expired") stockActions.writeOff(p.id);
      else if (l === "soon") stockActions.discount(p.id);
      else if (p.warehouse > 0) stockActions.restock(p.id);
      else if (!p.ordered) stockActions.order(p.id);
      return lenkaSay(`Vyřešila zboží: ${p.name}`);
    }
    if (kind === "gap") {
      const pos = a as Position;
      const people = activeShifts.flatMap((s) => s.members.filter((m) => isPresent(empById.get(m.employeeId))).map((m) => ({ s, m })));
      const surplus = people.find(({ m }) => {
        const r = shiftCov.rows.find((x) => x.name === m.position);
        return m.position !== pos && m.position !== "Vedení směny" && !!r && r.count > r.need &&
          (pos !== "Vedení směny" || canLead(empById.get(m.employeeId))) &&
          (pos !== "Pekař" || hasFocus(empById.get(m.employeeId), "Pekárna"));
      });
      if (surplus) {
        moveEmployee(surplus.s.id, surplus.m.employeeId, pos);
        return lenkaSay(`Poslala ${nameOf(surplus.m.employeeId)} na ${pos}`);
      }
      const taken = new Set(safePlan.flatMap((s) => s.members.map((m) => m.employeeId)));
      const free = employees.find((e) => isPresent(e) && !taken.has(e.id) && !isManagement(e.id) && !e.guestOf && (pos !== "Vedení směny" || canLead(e)) && (pos !== "Pekař" || hasFocus(e, "Pekárna")));
      const target = activeShifts.find((s) => needOf(needsOf(s), pos) > 0) ?? activeShifts[0];
      if (free && target) {
        editShift(target.id, (s) => ({ ...s, members: [...s.members, { employeeId: free.id, position: pos, coversCash: false }] }));
        return lenkaSay(`Povolala ${free.name} na ${pos} (${target.name} směna)`);
      }
      return lenkaSay(`Na úsek ${pos} nemá koho poslat – je potřeba přijmout lidi`);
    }
    if (kind === "cash") {
      const c = activeShifts.flatMap((s) => s.members.map((m) => ({ s, m })))
        .find(({ m }) => isPresent(empById.get(m.employeeId)) && m.position !== "Hlavní pokladní" && m.position !== "Vedení směny" && !m.coversCash);
      if (c) { assignCash(c.s.id, c.m.employeeId); return lenkaSay(`Určila ${nameOf(c.m.employeeId)} na druhou pokladnu`); }
      return lenkaSay("Na druhou pokladnu nemá koho určit");
    }
    if (kind === "absent") {
      const taken = new Set(safePlan.flatMap((s) => s.members.map((m) => m.employeeId)));
      const free = employees.find((e) => isPresent(e) && !taken.has(e.id) && !isManagement(e.id) && !e.guestOf);
      if (free) { replaceAbsent(a, b, free.id); return lenkaSay(`Za ${nameOf(b)} povolala ${free.name}`); }
      return lenkaSay(`Za ${nameOf(b)} nemá náhradu – nikdo není volný`);
    }
    if (kind === "check") {
      finishTask(a, `Kontrolu ${a === "shift" ? "směny" : "zásob"} udělala Lenka Petráňová.`);
      return lenkaSay(`Udělala denní kontrolu ${a === "shift" ? "směny" : "zásob"}`);
    }
  };

  // Každou herní hodinu (7–19) Lenka vezme první úkol ze svého seznamu a vyřídí ho.
  const lenkaTick = useRef<number | null>(null);
  useEffect(() => {
    if (!clockReady) return;
    const prev = lenkaTick.current;
    lenkaTick.current = absHour;
    if (prev === null || absHour <= prev) return;
    // Lenka šéfuje zaučení: nováčkům bez trenéra přidělí toho, kdo má nejméně nováčků (ideálně ze stejné směny).
    if (lenka && isPresent(lenka) && hour >= 7 && hour <= 19 && (autoSettings.lenkaTrainers ?? true)) {
      const trainers = employees.filter(isTrainer);
      employees.filter((e) => inOnboarding(e) && !e.onboarding?.trainerId).slice(0, 2).forEach((t) => {
        const myShift = safePlan.find((s) => s.members.some((m) => m.employeeId === t.id));
        const loadOf = (id: string) => employees.filter((x) => inOnboarding(x) && x.onboarding?.trainerId === id).length;
        const best = trainers
          .filter((tr) => tr.id !== t.id)
          .sort((a, b) => Number(!myShift?.members.some((m) => m.employeeId === a.id)) - Number(!myShift?.members.some((m) => m.employeeId === b.id))
            || loadOf(a.id) - loadOf(b.id))[0];
        if (best) assignTrainer(t.id, best.id, "Lenka");
      });
    }
    const valid = lenkaQueue.filter((k) => todoItems.some((i) => i.key === k));
    if (!lenka || !isPresent(lenka) || hour < 7 || hour > 19 || valid.length === 0) {
      if (valid.length !== lenkaQueue.length) setLenkaQueue(valid);
      return;
    }
    doLenka(valid[0]);
    setLenkaQueue(valid.slice(1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [absHour, clockReady]);
  const openTaskPanel = (key: "shift" | "stock" | "leave") => {
    setOpenTask((cur) => (cur === key ? null : key));
    window.setTimeout(() => document.getElementById("task-detail")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const noticeBar = (
    <div className="notice-bar">
      <span className="notice-symbol">i</span><span>{notice}</span>
      <button onClick={() => setNotice(START_NOTICE)}>×</button>
    </div>
  );

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">SM</div>
          <div>
            <div className="brand-name">STORE MANAGER</div>
            <div className="brand-subtitle">SIMULATOR</div>
          </div>
        </div>

        <div className="store-switcher">
          <div className="store-icon">⌂</div>
          <div className="store-info">
            <span>TVÁ PRODEJNA</span>
            <strong>{MY_STORE}</strong>
            <small>České Budějovice</small>
          </div>
          <span className="chevron">⌄</span>
        </div>

        <div className="nav-caption">HLAVNÍ MENU</div>
        <nav className="navigation">
          {navigation.map((item) => (
            <button
              key={item.label}
              className={`nav-item ${activePage === item.label ? "active" : ""}`}
              onClick={() => setActivePage(item.label)}
            >
              <span className="nav-icon">{item.icon}</span>
              <span>{item.text ?? item.label}</span>
              {item.label === "Komunikace" && unread > 0 && <span className="nav-badge">{unread}</span>}
              {item.label === "WhatsApp" && bossUnread + chatUnread > 0 && <span className="nav-badge">{bossUnread + chatUnread}</span>}
              {item.label === "Výpomoc" && openHelp > 0 && <span className="nav-badge">{openHelp}</span>}
              {item.label === "Training" && trainingAlerts > 0 && <span className="nav-badge">{trainingAlerts}</span>}
              {item.label === "Plán směn" && openFixes > 0 && <span className="nav-badge">{openFixes}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="campaign-card">
            <div className="campaign-icon">↗</div>
            <strong>První týden</strong>
            <p>Stabilizuj provoz a získej důvěru centrály.</p>
            <div className="progress-track"><div className="progress-value" /></div>
            <small>Úkol 1 ze 4</small>
          </div>
          <div className="profile">
            <div className="avatar">MT</div>
            <div className="profile-text">
              <strong>Matyáš Tibitanzl</strong>
              <span>Manažer prodejny</span>
            </div>
            <span className="profile-menu">•••</span>
          </div>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div className="breadcrumb">PROVOZ <span>/</span> {activePage.toUpperCase()}</div>
          <div className="topbar-right">
            <div className="live-indicator"><span /> ŽIVĚ · SKUTEČNÝ ČAS</div>
            <button className="icon-button" onClick={() => setNotice("Nemáš žádná nová systémová upozornění.")} aria-label="Upozornění">♧</button>
            <div className="top-date">Den {day} · {clock}</div>
          </div>
        </header>

        <div className="page-content">
          {activePage === "Přehled" ? (
            <>
              <style>{OVR_CSS}</style>
              <div className="welcome-row">
                <div>
                  <div className="eyebrow"><span className="eyebrow-line" /> TVOJE MANAŽERSKÁ KARIÉRA</div>
                  <h1>Dobré ráno, Matyáši.</h1>
                  <p className="page-description">Nový den, nová směna. Dostaň svou prodejnu zpátky do formy.</p>
                </div>
                <div className="date-card">
                  <span>HERNÍ DATUM</span>
                  <strong>{String(day).padStart(2, "0")}. den</strong>
                  <small>{clock} · {weekdayOf(day)} {startDate ? dateOf(day) : ""}</small>
                </div>
              </div>

              <div className="simulation-bar">
                <div className="simulation-label">
                  <div className="play-symbol">▶</div>
                  <div>
                    <strong>Skutečný čas</strong>
                    <span>Prodejna běží podle reálných hodin. Když nejsi přihlášen(a), stojí – nic se nehromadí.</span>
                  </div>
                </div>
                <div className="time-controls">
                  <span className="live-tag"><i /> ŽIVĚ · {weekdayOf(day)} {dateOf(day)} {clock}</span>
                </div>
              </div>

              <div className="section-heading">
                <div>
                  <h2>Provozní přehled</h2>
                  <p>Klíčové ukazatele tvé prodejny za dnešní den.</p>
                </div>
                <span className="status-pill"><span /> PROVOZ AKTIVNÍ</span>
              </div>

              <div className="stats-grid">
                <div className="stat-card">
                  <div className="stat-top"><span>Tržby dnes</span><span className="stat-icon green">↗</span></div>
                  <div className="stat-value">{money(revenue)}</div>
                  <div className={`stat-foot ${yesterdayRec && revenue < yesterdayRec.revenue ? "muted" : "positive"}`}>{yesterdayRec ? money(yesterdayRec.revenue) : "—"} <span>včera celkem</span></div>
                  <div className="mini-chart">
                    {[32, 46, 38, 62, 51, 76, 65, 90, 72, 100].map((height, i) => (<i key={i} style={{ height: `${height}%` }} />))}
                  </div>
                </div>
                <div className="stat-card">
                  <div className="stat-top"><span>Stav pokladny</span><span className="stat-icon gold">Kč</span></div>
                  <div className="stat-value">{money(cash)}</div>
                  <div className="stat-foot muted">Disponibilní prostředky</div>
                  <div className="stat-bottom-line"><span style={{ width: "72%" }} /></div>
                </div>
                <div className="stat-card">
                  <div className="stat-top"><span>Zákazníci dnes</span><span className="stat-icon blue">♙</span></div>
                  <div className="stat-value">{customers}</div>
                  <div className={`stat-foot ${yesterdayRec && customers < yesterdayRec.customers ? "muted" : "positive"}`}>{yesterdayRec ? yesterdayRec.customers : "—"} <span>včera celkem</span></div>
                  <div className="customer-bars">{Array.from({ length: 12 }, (_, i) => <i key={i} />)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-top"><span>Personální obsazení</span><span className="stat-icon orange">♧</span></div>
                  <div className="stat-value">{workingCount}<small> / {employees.length}</small></div>
                  <div className="stat-foot muted">Lidé právě na směně</div>
                  <div className="staff-dots">
                    {employees.map((e) => (
                      <span key={e.id} className={dutyIds.has(e.id) ? "on" : e.status === "Nemoc" ? "sick" : ""} title={e.name} />
                    ))}
                  </div>
                </div>
              </div>

              {(() => {
                const nowS = seasonOf(day);
                const nextS = upcomingSeasons(day, 45).filter((x, i, all) => x.season.key !== nowS?.key && all.findIndex((y) => y.season.key === x.season.key) === i).slice(0, 4);
                const promoRuns = campaignRuns(day, day + 10).map((run) => {
                  const mine = products.filter((p) => p.promo?.key === run.c.key && p.promo.from === run.from);
                  return { run, kinds: mine.length, left: mine.reduce((n, p) => n + p.shelf + p.warehouse, 0), waiting: run.c.items.filter((_, i) => !promoSent.includes(promoId(run, i)) && day <= run.until - 2).length };
                }).filter((x) => x.kinds > 0 || x.waiting > 0);
                if (!nowS && nextS.length === 0 && promoRuns.length === 0) return null;
                const topCats = (s: Season) => Object.entries(s.cats ?? {}).sort((a, b) => (b[1] as number) - (a[1] as number)).slice(0, 3).map(([c]) => c).join(", ");
                return (
                  <section className="panel" style={{ marginBottom: 16 }}>
                    <div className="panel-heading">
                      <div>
                        <h2>📅 Sezóna a svátky</h2>
                        <p>Kalendář mění počet zákazníků, co se prodává, a kdy lidé chtějí volno. V náporu potřebuješ na směnách víc lidí než obvykle.</p>
                      </div>
                      <button className="text-button" onClick={() => setActivePage("Plán směn")}>Naplánovat směny ↗</button>
                    </div>
                    {nowS && (
                      <div style={{ display: "flex", gap: 12, alignItems: "center", padding: "10px 12px", borderRadius: 10, marginBottom: nextS.length ? 10 : 0, background: nowS.closed ? "#fef3f2" : nowS.demand < 1 ? "#f2f4f7" : "#fff7ed", border: `1px solid ${nowS.closed ? "#fecdca" : nowS.demand < 1 ? "#e4e7ec" : "#fed7aa"}` }}>
                        <span aria-hidden="true" style={{ fontSize: 26 }}>{nowS.icon}</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <strong style={{ display: "block", fontSize: 14 }}>Dnes: {nowS.name}{nowS.closed ? "" : ` · ${pctText(nowS.demand)}`}{nowS.closeAt != null ? ` · otevřeno do ${nowS.closeAt}:00` : ""}</strong>
                          <span style={{ fontSize: 12.5, color: "#475467" }}>{nowS.note}{topCats(nowS) ? ` Nejvíc jde: ${topCats(nowS)}.` : ""}</span>
                        </div>
                      </div>
                    )}
                    {nextS.length > 0 && (
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8 }}>
                        {nextS.map((x) => (
                          <div key={`${x.season.key}-${x.from}`} title={x.season.note} style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid #e4e7ec", background: "#fff" }}>
                            <strong style={{ display: "block", fontSize: 13 }}>{x.season.icon} {x.season.name}</strong>
                            <span style={{ display: "block", fontSize: 12, color: "#475467" }}>{dateOf(x.from)}{x.to > x.from ? ` – ${dateOf(x.to)}` : ""} · za {x.from - day} {x.from - day === 1 ? "den" : x.from - day < 5 ? "dny" : "dní"}</span>
                            <span style={{ fontSize: 12, fontWeight: 700, color: x.season.closed ? "#b42318" : x.peak >= 1 ? "#b54708" : "#475467" }}>{x.season.closed ? "zavřeno" : pctText(x.peak)}</span>
                            {topCats(x.season) && <span style={{ display: "block", fontSize: 11.5, color: "#667085" }}>{topCats(x.season)}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                    {promoRuns.length > 0 && (
                      <div style={{ marginTop: 12 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                          <strong style={{ fontSize: 13 }}>🏷 Akční zboží z centrály</strong>
                          <button className="text-button" style={{ marginLeft: "auto" }} onClick={() => setActivePage("Zásoby a zboží")}>Zásoby a zboží ↗</button>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8 }}>
                          {promoRuns.map(({ run, kinds, left, waiting }) => (
                            <div key={`${run.c.key}-${run.year}`} style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid #e4e7ec", background: day > run.until ? "#fff7ed" : "#fff" }}>
                              <strong style={{ display: "block", fontSize: 13 }}>{run.c.icon} {run.c.name}</strong>
                              <span style={{ display: "block", fontSize: 12, color: "#475467" }}>
                                {day > run.until ? "doprodej −50 %, pak odpis" : day < run.from ? `akce od ${dateOf(run.from)} do ${dateOf(run.until)}` : `běží do ${dateOf(run.until)}`}
                              </span>
                              <span style={{ fontSize: 12, fontWeight: 700, color: "#344054" }}>
                                {kinds > 0 ? `${kinds} položek · zbývá ${left} ks` : "zatím nic nedorazilo"}{waiting > 0 ? ` · ${waiting} na cestě` : ""}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>
                );
              })()}

              <div className="main-grid">
                <div className="panel staff-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Personál na směně</h2>
                      <p>{activeShifts.length ? activeShifts.map((s) => `${s.name} ${s.start}–${s.end}`).join(" · ") : "Teď neběží žádná směna"}</p>
                    </div>
                    <button className="text-button" onClick={() => setActivePage("Plán směn")}>Plán směn ↗</button>
                  </div>
                  {activeShifts.length === 0 && <div className="empty-employees">Teď není naplánovaná žádná směna. Nastav ji v Plánu směn.</div>}
                  {activeShifts.length > 1 && (
                    <div className="crew-block">
                      <h3>Celkem v prodejně ({activeShifts.map((s) => s.name).join(" + ")})</h3>
                      <CoverageGrid cov={shiftCov} />
                      <MissingLine cov={shiftCov} />
                    </div>
                  )}
                  {lastInv && lastInv.day >= day - 14 && (() => {
                    const net = lastInv.lines.reduce((n, l) => n + (l.real - (l.book - l.expired)) * l.price, 0);
                    const exp = lastInv.lines.reduce((n, l) => n + l.expired * l.price, 0);
                    return (
                      <div className="crew-block" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <h3 style={{ margin: 0 }}>📋 Inventura {lastInv.date}</h3>
                        <span style={{ fontSize: 13, color: net < 0 ? "#b42318" : "#067647", fontWeight: 700 }}>rozdíl {money(net)}</span>
                        {exp > 0 && <span style={{ fontSize: 13, color: "#b54708" }}>· odpis prošlého {money(exp)}</span>}
                        <button className="pln-btn primary" style={{ marginLeft: "auto" }} onClick={() => setInvReport(lastInv)}>📄 Inventurní protokol</button>
                      </div>
                    );
                  })()}
                  {invReport && <InvReportView r={invReport} onClose={() => setInvReport(null)} dateOf={dateOf} />}
                  {activeShifts.map((s) => (
                    <div className="crew-block" key={s.id}>
                      <h3>{s.name} směna{isMidShift(s) ? " (výpomoc)" : s.custom ? " (vlastní)" : ""}{s.id.endsWith(PREV_SHIFT) ? " (od včera)" : ""} · {s.start}–{s.end}</h3>
                      {s.inventory && (
                        <InvChecklist inv={s.inventory} dateOf={dateOf}
                          people={s.members.map((m) => { const e = employees.find((x) => x.id === m.employeeId); return { id: m.employeeId, name: e?.name ?? "?", present: isPresent(e), speed: invSpeed(e), lead: m.position === "Inventura vedení" }; })}
                          onAssign={(tid, who) => editShift(s.id, (x) => (x.inventory ? {
                            ...x, inventory: { ...x.inventory, tasks: x.inventory.tasks.map((t) => (t.id === tid ? { ...t, who: who ?? undefined, progress: who === t.who ? t.progress : 0 } : t)) },
                          } : x))}
                          onToggle={(tid) => editShift(s.id, (x) => (x.inventory ? {
                          ...x, inventory: { ...x.inventory, tasks: x.inventory.tasks.map((t) => (t.id === tid ? { ...t, done: !t.done, by: "me" as const, progress: !t.done ? 100 : 0 } : t)) },
                        } : x))} />
                      )}
                      <ShiftCrew shift={s} employees={employees} onChange={(members) => setShiftMembers(s.id, members)}
                        restIssue={(id) => restIssueFor(id, s.id.endsWith(PREV_SHIFT) ? day - 1 : day, s, planOfDay, dateOf)}
                        pairInfo={(id) => {
                          const e = employees.find((x) => x.id === id);
                          return e ? pairingInfo(e, s, safePlan, new Map(employees.map((x) => [x.id, x])), day) : null;
                        }}
                        onBringTrainer={(trainerId) => {
                          const from = safePlan.find((x) => x.members.some((m) => m.employeeId === trainerId));
                          const tr = employees.find((x) => x.id === trainerId);
                          if (!tr || !isPresent(tr)) return setNotice(`${tr?.name ?? "Trenér"} teď nemůže.`);
                          const pos = from?.members.find((m) => m.employeeId === trainerId)?.position ?? (canLead(tr) ? "Vedení směny" : "Krabicování / doplňování");
                          if (s.id.endsWith(PREV_SHIFT)) {
                            editShift(s.id, (x) => ({ ...x, members: [...x.members.filter((m) => m.employeeId !== trainerId), { employeeId: trainerId, position: pos, coversCash: false }] }));
                            return setNotice(`${tr.name} je teď na směně ${s.name} se svým nováčkem.`);
                          }
                          setTodayPlan((list) => list.map((x) => {
                            if (x.id === s.id) return { ...x, members: [...x.members.filter((m) => m.employeeId !== trainerId), { employeeId: trainerId, position: pos, coversCash: false }] };
                            if (x.id === from?.id) return { ...x, members: x.members.filter((m) => m.employeeId !== trainerId) };
                            return x;
                          }));
                          setNotice(`${tr.name} je teď na směně ${s.name} se svým nováčkem.`);
                        }} />
                    </div>
                  ))}
                  {activeShifts.length > 0 && (
                    <div className="crew-block">
                      <h3>Přesun během směny</h3>
                      <p style={{ margin: "0 0 8px", fontSize: 13, color: "#667085" }}>Pošli člověka na jiný úsek – např. z vybalování na pekárnu. Přesun se zapíše do událostí i do jeho profilu.</p>
                      <MoveRow shifts={activeShifts} employees={employees} onMove={moveEmployee} />
                      {stockTasks.length > 0 && (
                        <>
                          <h3 style={{ marginTop: 12 }}>Právě doplňují ({stockTasks.length})</h3>
                          {stockTasks.map((k) => (
                            <div className="add-row" key={k.id}>
                              <span style={{ minWidth: 160, fontSize: 13, color: "#344054" }}><strong>{products.find((p) => p.id === k.productId)?.name}</strong></span>
                              <RestockBar task={k} name={nameOf(k.employeeId)} />
                            </div>
                          ))}
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="right-column">
                  <div className="panel tasks-panel">
                    <div className="panel-heading">
                      <div><h2>Priority dne</h2><p>Co je potřeba vyřešit</p></div>
                      <span className="task-count">{openPriorities + extraPriorities.filter((t) => t.count > 0).length}</span>
                    </div>
                    {priorities.map((t) => {
                      const done = isDone(t.key);
                      const acts = priorityActions[t.key];
                      return (
                        <div key={t.key}>
                          <button className="task-item" onClick={() => openTaskPanel(t.key)}
                            style={openTask === t.key ? { background: "#f1f6ff" } : undefined}>
                            <span className={`task-dot ${done ? "normal" : t.dot}`} />
                            <span>
                              <strong style={done ? { textDecoration: "line-through", color: "#667085" } : undefined}>{t.title}</strong>
                              <small>{done ? "✓ Hotovo pro dnešek" : t.sub}</small>
                            </span>
                            <span className="task-arrow">{openTask === t.key ? "⌄" : "›"}</span>
                          </button>
                          {acts.length > 0 && (
                            <div className="task-acts">{acts.map((a) => <button key={a.label} disabled={a.disabled} onClick={a.run}>{a.label}</button>)}</div>
                          )}
                        </div>
                      );
                    })}
                    {extraPriorities.filter((t) => t.count > 0).map((t) => (
                      <div key={t.key}>
                        <button className="task-item" onClick={t.open}>
                          <span className={`task-dot ${t.dot}`} />
                          <span><strong>{t.title}</strong><small>{t.sub}</small></span>
                          <span className="task-arrow">›</span>
                        </button>
                        {t.acts.length > 0 && <div className="task-acts">{t.acts.map((a) => <button key={a.label} disabled={a.disabled} onClick={a.run}>{a.label}</button>)}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <LenkaPanel lenka={lenka} items={todoItems} queue={lenkaQueue} setQueue={setLenkaQueue} hour={hour} />

              {openTask === "shift" && (
                <ShiftCheck
                  shifts={activeShifts}
                  plan={safePlan}
                  employees={employees}
                  checks={shiftChecks}
                  setChecks={setShiftChecks}
                  onMove={moveEmployee}
                  onCash={assignCash}
                  onReplace={replaceAbsent}
                  onSend={sendToFix}
                  onClose={() => setOpenTask(null)}
                  onOpenPlan={() => setActivePage("Plán směn")}
                  onFinish={(open) => {
                    addEvent(open ? "!" : "✓", open ? "red" : "green", "Kontrola směny dokončena", open ? `Zůstává ${open} nevyřešených bodů` : "Vše v pořádku");
                    finishTask("shift", open ? `Kontrola směny uložena. Zůstává ${open} nevyřešených bodů – vrať se k nim.` : "Kontrola směny hotová, vše je v pořádku.");
                  }}
                />
              )}
              {openTask === "stock" && (
                <StockCheck
                  products={products}
                  day={day}
                  tasks={stockTasks}
                  employees={employees}
                  actions={stockActions}
                  checked={stockChecked}
                  setChecked={setStockChecked}
                  onClose={() => setOpenTask(null)}
                  onOpenPage={() => setActivePage("Zásoby a zboží")}
                  onFinish={(open, unchecked) => {
                    addEvent(open ? "!" : "✓", open ? "red" : "green", "Kontrola zásob dokončena", open ? `${open} položek k řešení, ${unchecked} kategorií neověřeno` : "Zásoby v pořádku");
                    finishTask("stock", open || unchecked ? `Kontrola zásob uložena: ${open} položek k řešení, ${unchecked} kategorií neověřeno.` : "Zásoby jsou ověřené a v pořádku.");
                  }}
                />
              )}
              {openTask === "leave" && (
                <LeavePanel leaves={leaves} employees={employees} plan={safePlan} onDecide={decideLeave} onClose={() => setOpenTask(null)} check={(l) => checkLeave(l)} />
              )}

              <div className="bottom-grid">
                <div className="panel bottom-panel">
                  <div className="panel-heading">
                    <div><h2>Zítra · {weekdayOf(day + 1)} {dateOf(day + 1)}</h2><p>Na co se připravit</p></div>
                    <button className="text-button" onClick={() => setActivePage("Plán směn")}>Plán směn ↗</button>
                  </div>
                  {tomorrow.shifts.length === 0 && <div className="empty-employees">Na zítřek není naplánovaná žádná směna.</div>}
                  {tomorrow.shifts.map((x) => (
                    <div className="finance-line" key={x.id}>
                      <span>{x.name} <small style={{ color: "#98a2b3" }}>{x.time}</small></span>
                      <strong style={{ color: x.missing ? "#b42318" : "#067647" }} title={x.missingText}>{x.filled}/{x.need}{x.missing ? ` · chybí ${x.missing}` : " ✓"}</strong>
                    </div>
                  ))}
                  <div className="finance-line"><span>Nebude v práci</span><strong style={{ fontWeight: 500, fontSize: 13, textAlign: "right" }}>{tomorrow.away.length ? tomorrow.away.join(", ") : "všichni k dispozici"}</strong></div>
                  <div className="finance-line"><span>Ranní závoz (6:00)</span><strong style={{ fontWeight: 500, fontSize: 13 }}>{tomorrow.deliveryItems ? `${tomorrow.deliveryItems} druhů · ${tomorrow.deliveryQty} ks` : "nic objednáno"}</strong></div>
                  {tomorrow.leaveReq > 0 && <div className="finance-line"><span>Žádosti o volno na zítřek</span><strong style={{ color: "#b54708" }}>{tomorrow.leaveReq} čeká</strong></div>}
                  {tomorrow.help > 0 && <div className="finance-line"><span>Výpomoc pro jiné prodejny</span><strong style={{ color: "#b54708" }}>{tomorrow.help} žádostí</strong></div>}
                  <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                    <button className="finance-button" style={{ marginTop: 0 }} onClick={() => setActivePage("Plán směn")}>Naplánovat zítřek →</button>
                    {tomorrow.leaveReq > 0 && <button className="finance-button" style={{ marginTop: 0 }} onClick={() => setActivePage("Dovolené")}>Žádosti o volno →</button>}
                  </div>
                </div>

                <div className="panel bottom-panel" id="equip-panel">
                  <div className="panel-heading">
                    <div><h2>Vybavení prodejny</h2><p>{brokenEq.length ? `${brokenEq.length} ${brokenEq.length === 1 ? "porucha" : brokenEq.length < 5 ? "poruchy" : "poruch"} · Martin Pechánek ${martinOnDuty ? "je na směně" : "teď není na směně"}` : "Všechno funguje"}</p></div>
                    <span className="finance-symbol" style={brokenEq.length ? { background: "#fef3f2", color: "#b42318" } : undefined}>{brokenEq.length ? "⚠" : "✓"}</span>
                  </div>
                  {brokenEq.map((e) => {
                    const info = EQUIP_INFO[e.kind];
                    return (
                      <div key={e.id} className="event-row" style={{ alignItems: "flex-start" }}>
                        <span className="event-icon event-red">⚠</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <strong>{e.name} – nefunguje</strong>
                          <small>{e.fault ? `${e.fault} · ` : ""}{info.effect}</small>
                          {e.fixAt != null ? (
                            <small style={{ color: "#067647", fontWeight: 600 }}>⚙ {e.fixBy === "Servis" ? "Servis jede" : `Opravuje ${e.fixBy}`} – hotovo kolem {pad(e.fixAt % 24)}:00</small>
                          ) : (
                            <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                              {info.martin && <button className="skip-button" disabled={!martinOnDuty} title={martinOnDuty ? "" : "Martin teď není na směně"} onClick={() => sendMartin(e.id)}>Poslat Martina (zdarma, ~1 h)</button>}
                              <button className="start-button" onClick={() => callService(e.id)}>Zavolat servis ({money(info.service)}, ~{info.hours} h)</button>
                            </div>
                          )}
                        </div>
                        <time>{e.since != null ? `od ${pad(e.since % 24)}:00` : ""}</time>
                      </div>
                    );
                  })}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: brokenEq.length ? 10 : 0 }}>
                    {equipment.filter((e) => !e.broken).map((e) => (
                      <span key={e.id} style={{ fontSize: 12, color: "#475467", border: "1px solid #e4e7ec", borderRadius: 6, padding: "2px 8px" }}>✓ {e.name}</span>
                    ))}
                  </div>
                </div>
              </div>

              {noticeBar}
              <footer className="footer"><span>STORE MANAGER SIMULATOR <i>•</i> VÝVOJOVÁ VERZE 0.3</span><span>Data zaměstnanců se ukládají v tomto prohlížeči.</span></footer>
            </>
          ) : (
            <div className="subpage">
              <div className="eyebrow"><span className="eyebrow-line" /> SPRÁVA PRODEJNY</div>
              <h1>{navigation.find((n) => n.label === activePage)?.text ?? activePage}</h1>
              <p className="page-description">
                {activePage === "Zaměstnanci"
                  ? "Spravuj svůj tým, pracovní smlouvy, docházku a měsíční mzdové náklady."
                  : activePage === "Plán směn"
                  ? "Plán směn na dny dopředu (Karty, Tabulka), časová osa dne, kde posuneš časy lidí, a korektury čipování. Šablona platí pro každý den, konkrétní den si můžeš upravit zvlášť."
                  : activePage === "Dovolené"
                  ? "Nárok na dovolenou, žádosti o volno, kalendář, kdo kdy chybí, a pravidla pro schvalování."
                  : activePage === "Zásoby a zboží"
                  ? "Zboží podle kategorií – co dochází, co došlo a co je prošlé. Objednávej, odepisuj a posílej lidi doplňovat."
                  : activePage === "Nastavení"
                  ? "Nastav, co se má v prodejně dít samo – e-maily, žádosti o volno, nemoci, doplňování a objednávky."
                  : activePage === "Statistiky"
                  ? "Tržby, náklady, mzdy, docházka, týdenní výpis a zůstatek prodejny. Vše se počítá automaticky z provozu, směn a docházky."
                  : activePage === "Training"
                  ? "Zaučení nových kmenových zaměstnanců, trenéři a jejich bonusy. Šéfuje tomu Lenka Petráňová."
                  : activePage === "Výpomoc"
                  ? "Žádosti o lidi od jiných prodejen a půjčování lidí na tvoje směny."
                  : activePage === "Komunikace"
                  ? "Zprávy z jiných prodejen a od centrály. Odpovídej, přiděluj úkoly a archivuj vyřešené."
                  : activePage === "Reporty"
                  ? `Reporty od vedoucích úseků – co je dobře, co je špatně, čerstvost, odpisy a úkoly. Chodí denně ve ${REPORT_HOUR}:00 a kdykoli si je můžeš zadat.`
                  : activePage === "WhatsApp"
                  ? "Piš si s Tomášem Buřičem, Lenkou a vedoucími. Když je vedoucí na směně a napíšeš mu problém (chybí zboží, zlevnit, vyhodit prošlé, objednat, nefunguje kasa), sám to převezme a zařídí."
                  : "Tato část se bude postupně měnit na plně funkční manažerský systém."}
              </p>

              {activePage === "Pracovní terminál" ? (
                <ZebraTerminalPage products={products} setProducts={setProducts} day={day} stockActions={stockActions} employees={employees} />
              ) : activePage === "Zaměstnanci" ? (
                <EmployeesPage employees={employees.filter((e) => !e.guestOf)} former={former.filter((e) => !e.guestOf)} setEmployees={setEmployees} plan={safePlan} plannedIds={plannedIds} setNotice={setNotice}
                  trainings={trainings} setTrainings={setTrainings} results={results} stats={stats} stamp={stamp}
                  day={day} att={att} candidates={candidates} onOffer={offerCandidate} onReject={rejectCandidate} onAdvertise={advertise}
                  onDuty={dutyIds} sessions={sessions} onSendTraining={sendToTraining}
                  onTerminate={terminateEmployee} onUpdate={updateEmployee}  onDiscipline={giveDiscipline} dateOf={dateOf}  onPersuade={persuade} onAcceptResign={acceptResign} />
              ) : activePage === "Plán směn" ? (
                <>
                  <ShiftViewBar view={shiftView} setView={setShiftView} openFixes={openFixes} />
                  <div style={{ display: shiftView === "plan" ? "block" : "none" }}>
                    <PlanPage template={plan} setTemplate={setPlan} dayPlans={dayPlans} setDayPlans={setDayPlans} day={day}
                      employees={employees} leaves={leaves} setNotice={setNotice} dateOf={dateOf} loans={loans} att={att} />
                  </div>
                  {shiftView !== "plan" && (
                    <AttendancePage view={shiftView} day={day} nowMin={nowMin} employees={employees} leaves={leaves} loans={loans} planOf={planOfDay}
                      onSetTime={setMemberTime} fixes={attFixes} onResolveFix={resolveAttFix} dateOf={dateOf}
                      onOpenPlan={() => setShiftView("plan")} onOpenMails={() => setActivePage("Komunikace")} />
                  )}
                </>
              ) : activePage === "Dovolené" ? (
                <LeavePage leaves={leaves} setLeaves={setLeaves} employees={employees} plan={safePlan} rules={leaveRules} setRules={setLeaveRules}
                  day={day} dateOf={dateOf} onDecide={decideLeave} setNotice={setNotice} onPlanned={notifyLeave}
                  onUpdate={(id, patch) => setStaff((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)))} />
              ) : activePage === "Zásoby a zboží" ? (
                <StockPage products={products} day={day} tasks={stockTasks} employees={employees} actions={stockActions} writeOffs={today.writeOffs} absHour={absHour} cash={cash} woList={writeoffs} dateOf={dateOf} clock={clock}
                  away={awayRestocks} onConfirmAway={confirmAway}
                  hour={hour} bakeStats={bakeStats} bakePlan={bakePlan} freshName={freshName}
                  onApplyBakePlan={() => { setBakePlan(buildBakePlan(products, bakeStats, day, bakePlan)); setNotice("Plán pečení upraven podle průměrů na všechny dny v týdnu."); }}
                  eveningOn={autoSettings.eveningDiscount !== false} onEvening={(on) => setAutoSettings((x) => ({ ...x, eveningDiscount: on }))} />
              ) : activePage === "Nastavení" ? (
                <SettingsPage settings={{ ...DEFAULT_AUTO, ...autoSettings }} setSettings={setAutoSettings} onReset={resetAll} />
              ) : activePage === "Training" ? (
                <TrainingPage staff={staff} day={day} dateOf={dateOf} apps={trainerApps}
                  lenkaAssigns={autoSettings.lenkaTrainers ?? true} setLenkaAssigns={(v) => setAutoSettings((s) => ({ ...s, lenkaTrainers: v }))}
                  onAssign={assignTrainer} onDecide={decideTrainerApp} onNominate={nominateTrainer} onRemoveTrainer={removeTrainer} att={att} onFocus={setFocus} />
              ) : activePage === "Reporty" ? (
                <ReportsPage reports={reports} reqs={reportReqs} staff={staff} day={day} absHour={absHour} dateOf={dateOf}
                  onRequest={requestReport} onCancelReq={(id) => setReportReqs((l) => l.filter((q) => q.id !== id))} onNow={reportNow} />
              ) : activePage === "WhatsApp" ? (
                <WhatsAppPage contacts={chatContacts(staff)} onDutyOf={chatOnDuty} list={chatList} chats={chats} pending={chatPending} seen={chatSeen}
                  bossMsgs={bossMsgs} bossPending={bossPending} bossUnread={bossUnread} onSendBoss={sendToBoss} onSend={sendChat}
                  onAdd={(id) => setChatList((l) => (l.includes(id) ? l : [id, ...l]))}
                  onRemove={(id) => setChatList((l) => l.filter((x) => x !== id))}
                  onOpen={(id) => {
                    const lastMs = Math.max(0, ...(id === BOSS_CHAT ? bossMsgs.map((m) => m.ms) : (chats[id] ?? []).map((m) => m.ms)));
                    if (id === BOSS_CHAT) { if (lastMs > bossSeen) setBossSeen(lastMs); }
                    else if (lastMs > (chatSeen[id] ?? 0)) setChatSeen((x) => ({ ...x, [id]: lastMs }));
                  }}
                  stamp={stamp} aiStatus={aiStatus} />
              ) : activePage === "Výpomoc" ? (
                <HelpPage helpMails={mails.filter((m) => m.help)} day={day} dateOf={dateOf} helpEmployees={helpEmployees}
                  planOf={planOfDay} onSendHelp={sendHelp} shifts={plan} onBorrow={borrowPeople} guests={guests} onCancelGuest={cancelGuest} />
              ) : activePage === "Statistiky" ? (
                <FinancePage day={day} cash={cash} today={today} days={days} payrolls={payrolls} txs={txs} costs={costs} setCosts={setCosts}
                  staff={staff} employees={employees} att={att} activeShifts={activeShifts} plan={safePlan}
                  onAddTx={addManualTx} onUpdate={updateEmployee} writeoffs={writeoffs} dateOf={dateOf} />
              ) : activePage === "Komunikace" ? (
                <MailPage mails={mails} setMails={setMails} employees={employees} stamp={stamp} setNotice={setNotice}
                  helpEmployees={helpEmployees} planOf={planOfDay} onSendHelp={sendHelp} dateOf={dateOf} onSent={scheduleReply} />
              ) : (
                <div className="panel placeholder-panel">
                  <div className="placeholder-icon">{navigation.find((item) => item.label === activePage)?.icon || "▦"}</div>
                  <h2>Modul {activePage.toLowerCase()}</h2>
                  <p>Dalším krokem zde vytvoříme skutečné funkce, formuláře a ukládání dat.</p>
                  <button className="start-button" onClick={() => setActivePage("Přehled")}>← Zpět na přehled</button>
                </div>
              )}

              {noticeBar}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}