"use client";

// Obchod – 3D mapa prodejny (CSS 3D, bez dalších knihoven) se stavěcím režimem.
// Rozložení (místnosti + vybavení) a stav mapy (špína, pucka, výkup lahví, samoobsluha, přejímka)
// drží page.tsx přes usePersisted a posílá je sem. Úkoly z mapy dokončuje page.tsx (mapJobsDue / mapFinishJobs).

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import Store3D from "./Store3D";
import type { Mark3D, Q3D } from "./Store3D";

/* ---------- Typy ---------- */

type Cat = string; // kategorie zboží z page.tsx (MOPRO, TIKO, …)

export type MapProduct = {
  id: string; name: string; category: Cat; price: number;
  shelf: number; min: number; max: number; warehouse: number;
  shelfLife: number; expires: number; discount: boolean;
  ordered: number; orderAt: number | null; rescue?: boolean;
  promo?: { name: string; from: number; until: number }; // akční zboží
  novinka?: number; // nové zboží po přestavbě – den, kdy se dostalo do regálu
  perHour?: number; // průměrný prodej za hodinu (taháky akce)
  discountPct?: number;
};
export type MapEquip = { id: string; name: string; kind: string; broken: boolean; fixAt?: number; fixBy?: string; fault?: string };
export type MapTask = { id: string; productId: string; employeeId: string; startMs?: number; durationMs?: number };
export type MapWorker = { id: string; name: string; position: string; cash: boolean; brk?: string };

export type RoomKind = "plocha" | "vestibul" | "sklad" | "pucko" | "rampa" | "pekarna" | "tomra" | "zazemi" | "kancelar";
export type MapRoom = { id: string; kind: RoomKind; name: string; x: number; y: number; w: number; d: number };
export type FixKind =
  | "regal" | "mopro" | "maso" | "oz" | "akce" | "mrazak" | "pec" | "pecivo" | "kasa" | "sco" | "vykup" | "dvere"
  | "vozik" | "pucka" | "mop" | "paleta" | "skladregal" | "chladbox" | "mriz" | "kamion" | "stul" | "skrinky" | "trezor" | "tiskarna" | "lis";
export type MapDil = { label: string; ids: string[] };
export type MapFixture = { id: string; kind: FixKind; name: string; x: number; y: number; w: number; d: number; dily?: MapDil[]; equipIds?: string[]; sale?: boolean }; // sale = slevový regál (zboží ze slevových kategorií)
export type StoreLayout = { v: 1; rooms: MapRoom[]; fixtures: MapFixture[] };

export type DirtKind = "rozlité" | "bláto" | "rozbité" | "obaly";
export type MapDirt = { id: string; kind: DirtKind; x: number; y: number; roomId: string; since: number };
export type ScoIssue = { id: string; text: string; since: number };
export type MapJobKind = "clean" | "empty" | "charge" | "bottles" | "sco" | "recv" | "mat" | "carts" | "bins" | "snow";
export type MapJob = { id: string; kind: MapJobKind; target: string; employeeId: string; startMs: number; durationMs: number; tool?: "pucka" | "mop"; auto?: boolean; sub?: boolean }; // sub = na samoobsluhu dobíhá náhradník (Attendant nemůže)
// Doběh na SCO: jak rychle někdo vyřeší problém na samoobslužné pokladně (od pípnutí do vyřešení).
export type ScoAgg = { n: number; ok: number; sum: number; worst: number; sub?: number }; // ok = do 30 s, sum = součet sekund, sub = kolikrát jako náhradník
export type ScoDone = { id: string; day: number; at: number; text: string; sec: number; by: string; sub?: boolean }; // by "" = nikdo nepřišel
export type MapState = {
  tick: string; // „den-hodina“ posledního hodinového kroku
  dirt: MapDirt[]; jobs: MapJob[]; sco: ScoIssue[];
  scoNext?: number; // kdy samoobsluha zapípá příště (ms)
  scoDays?: Record<string, Record<string, ScoAgg>>; // Doběh na SCO po dnech a lidech (klíč "" = nikdo nepřišel)
  scoLog?: ScoDone[]; // posledních pár vyřešených problémů
  beer?: number; // pás na prázdné lahve od piva – zaplnění v % (pekař je skládá do přepravek)
  battery: number; water: number; // pucka: baterie a špinavá voda v %
  bottles: number; // zaplnění vaku ve výkupu lahví v %
  mat: number; // rohož ve vestibulu – jak je mokrá / špinavá (0–100)
  recvDay: number; // den, kdy proběhla poslední přejímka
  island?: Island; // akční ostrov – jak je postavený
  haccp?: Record<string, HaccpRec[]>; // deník teplot (HACCP) po dnech
  v2?: boolean; // stav po jednorázovém vyčištění mapy (po zavedení limitu problémů)
  cool?: Partial<Record<DirtKind, number>>; // kdy se který druh špíny objevil naposledy (pauza mezi stejnými problémy)
  // Okolí prodejny (práce pro Attendanta): vozíky nechané na parkovišti, plné koše, sníh a led u vchodu.
  carts?: number; // kolik vozíků stojí venku na parkovišti
  bins?: number; // koše před prodejnou – zaplnění v %
  snow?: number; // sníh / led u vchodu – 0–100 (jen když sněží nebo mrzne)
};
export const OUT_LIMIT = { carts: 14, bins: 80, snow: 40 }; // od kolika je to problém

/* ---------- Konstanty a výchozí rozložení ---------- */

const CELL = 18; // 1 políčko mřížky v px
const MIN = 60000;

const ROOM_INFO: Record<RoomKind, { name: string; color: string; wall: boolean }> = {
  plocha: { name: "Prodejní plocha", color: "#f2ede3", wall: true },
  vestibul: { name: "Vestibul", color: "#e3e8ef", wall: true },
  sklad: { name: "Sklad", color: "#e5dfd2", wall: true },
  pucko: { name: "Púčko", color: "#dcd4c4", wall: true },
  rampa: { name: "Rampa", color: "#cdcdcd", wall: false },
  pekarna: { name: "Pekárna", color: "#f5e2c6", wall: true },
  tomra: { name: "Tomra", color: "#dbe7f1", wall: true },
  zazemi: { name: "Zázemí", color: "#e3eedf", wall: true },
  kancelar: { name: "Kancelář", color: "#ebe4f3", wall: true },
};

type FixDef = { name: string; w: number; d: number; h: number; color: string; cats?: Cat[]; equip?: string[]; build?: boolean };
const FIX: Record<FixKind, FixDef> = {
  regal: { name: "Regál", w: 3, d: 12, h: 34, color: "#d2bb8c", build: true },
  mopro: { name: "Chlazení MOPRO", w: 12, d: 2, h: 46, color: "#8fc3e8", cats: ["MOPRO"], equip: ["chl-mopro"], build: true },
  maso: { name: "Pult MASO", w: 10, d: 2, h: 22, color: "#e7a3a3", cats: ["MASO"], equip: ["chl-maso"], build: true },
  oz: { name: "Ovoce a zelenina", w: 5, d: 12, h: 18, color: "#a3d48d", cats: ["Ovoce a zelenina"], equip: ["chl-ovo", "vaha"], build: true },
  akce: { name: "Akční ostrov", w: 5, d: 3, h: 16, color: "#f2c94c", cats: ["Akční zboží"], build: true },
  mrazak: { name: "Mrazák TIKO", w: 5, d: 3, h: 26, color: "#acd8f2", cats: ["TIKO"], equip: ["mraz"], build: true },
  pec: { name: "Pece", w: 5, d: 2, h: 40, color: "#b4b4b4", equip: ["pec"], build: true },
  pecivo: { name: "Regál s pečivem", w: 2, d: 10, h: 30, color: "#e2b679", cats: ["Pečivo"], build: true },
  kasa: { name: "Pokladna", w: 3, d: 5, h: 14, color: "#6d7c9b", build: true },
  sco: { name: "Samoobslužné pokladny", w: 7, d: 4, h: 16, color: "#7f93bb", build: true },
  vykup: { name: "Výkup lahví", w: 2, d: 3, h: 40, color: "#3fa36b", build: true },
  dvere: { name: "Vstupní dveře", w: 5, d: 0.5, h: 40, color: "#9fb6cc", equip: ["dvere"], build: true },
  vozik: { name: "Vozíky a košíky", w: 4, d: 1.5, h: 10, color: "#aab0bd", build: true },
  pucka: { name: "Pucka", w: 2, d: 2, h: 12, color: "#2f6fd6", build: true },
  mop: { name: "Mop a úklidové prostředky", w: 1.5, d: 1.5, h: 26, color: "#d9a441", build: true },
  paleta: { name: "Paleta", w: 3, d: 3, h: 18, color: "#b8925a", build: true },
  skladregal: { name: "Skladový regál", w: 10, d: 2, h: 40, color: "#8b919b", build: true },
  chladbox: { name: "Chladicí box (MOPRO + maso)", w: 5, d: 6, h: 46, color: "#cfe6f5", cats: ["MOPRO", "MASO"], build: true },
  mriz: { name: "Mříž", w: 7, d: 0.3, h: 44, color: "#56606e", build: true },
  kamion: { name: "Kamion", w: 5, d: 6, h: 48, color: "#e6e6e6" },
  stul: { name: "Stůl", w: 3, d: 2, h: 14, color: "#c7a77b", build: true },
  skrinky: { name: "Skříňky", w: 6, d: 1, h: 34, color: "#9aa6b2", build: true },
  trezor: { name: "Trezor", w: 1, d: 1, h: 20, color: "#454b55", build: true },
  tiskarna: { name: "Tiskárna cenovek", w: 1, d: 1, h: 10, color: "#59606b", equip: ["tisk"], build: true },
  lis: { name: "Lis na karton", w: 3, d: 2.5, h: 38, color: "#7d8f6a", build: true },
};

const R = (id: string, kind: RoomKind, x: number, y: number, w: number, d: number, name?: string): MapRoom =>
  ({ id, kind, name: name ?? ROOM_INFO[kind].name, x, y, w, d });
const F = (id: string, kind: FixKind, x: number, y: number, w?: number, d?: number, extra?: Partial<MapFixture>): MapFixture =>
  ({ id, kind, name: FIX[kind].name, x, y, w: w ?? FIX[kind].w, d: d ?? FIX[kind].d, ...extra });
const dil = (label: string, ids: string[]): MapDil => ({ label, ids });

// Výchozí rozložení podle náčrtu: vlevo rampa, púčko, sklad, zázemí s kanceláří; vpravo pekárna s mrazákem, dole vestibul a vedle Tomra.
export const defaultLayout = (): StoreLayout => ({
  v: 1,
  rooms: [
    R("r-plocha", "plocha", 15, 0, 38, 36),
    R("r-pekarna", "pekarna", 46, 7, 7, 17, "Pekárna + mrazák"),
    R("r-vestibul", "vestibul", 44, 29, 9, 7),
    R("r-rampa", "rampa", 0, 0, 7, 8),
    R("r-pucko", "pucko", 7, 0, 7, 8),
    R("r-sklad", "sklad", 0, 8, 14, 20),
    R("r-zazemi", "zazemi", 0, 29, 7, 7, "Zázemí"),
    R("r-kancelar", "kancelar", 7, 29, 7, 7, "Kancelář manažera"),
    R("r-tomra", "tomra", 54, 26, 6, 7),
  ],
  fixtures: [
    F("f-mopro", "mopro", 16, 0.5, 36, 2, { name: "Chlazení MOPRO" }),
    F("f-maso", "maso", 21, 4, 22, 2),
    F("f-r1", "regal", 16, 8, 3, 12, { name: "Regál R1", dily: [dil("Trvanlivé", ["tes", "spg", "ryz", "mou", "cuk", "olj", "olv", "ovl", "mus", "med", "dzm"]), dil("Koření", ["sul", "pep", "pap2", "kec", "hor", "maj"]), dil("Konzervy", ["rajp", "tun", "faz", "kuk"])] }),
    F("f-r2", "regal", 21, 8, 3, 12, { name: "Regál R2", dily: [dil("Sladké", ["cok", "cko", "tyc", "bon", "gum", "sus", "opl"]), dil("Slané", ["chi", "chp", "tyl", "ara", "orm"]), dil("Káva a čaj", ["kav", "kvz", "caj"])] }),
    F("f-r3", "regal", 26, 8, 3, 12, { name: "Regál R3", dily: [dil("Nápoje", ["min", "vnp", "col", "lim", "ice", "ene", "dzu", "dzj"]), dil("Alkohol", ["piv", "pvn", "vnc", "vnb"]), dil("Trvanlivé mléko", ["mlt"])] }),
    F("f-r4", "regal", 31, 8, 3, 12, { name: "Regál R4", dily: [dil("Drogerie", ["sam", "spr", "zub", "dez", "myd", "plk", "kap"]), dil("Domácnost", ["toa", "kuc", "pra", "avi", "nad", "tab"]), dil("Zvířata", [])] }),
    F("f-oz", "oz", 37, 10, 5, 16),
    F("f-pecivo", "pecivo", 43.5, 9, 2, 13),
    F("f-akce", "akce", 21, 22, 6, 3),
    F("f-pec", "pec", 47, 8, 5, 2),
    F("f-mrazak", "mrazak", 47, 18, 5, 4, { name: "Mrazák TIKO + mražené pečivo" }),
    F("f-sco", "sco", 16, 30, 7, 4),
    F("f-kasa1", "kasa", 25, 29.5, 3, 5, { name: "Pokladna č. 1", equipIds: ["kasa1"] }),
    F("f-kasa2", "kasa", 29.5, 29.5, 3, 5, { name: "Pokladna č. 2", equipIds: ["kasa2"] }),
    F("f-kasa3", "kasa", 34, 29.5, 3, 5, { name: "Pokladna č. 3", equipIds: ["kasa3"] }),
    F("f-kasa4", "kasa", 38.5, 29.5, 3, 5, { name: "Pokladna č. 4", equipIds: ["kasa4"] }),
    F("f-dvere", "dvere", 46, 35.5, 5, 0.5),
    F("f-vykup", "vykup", 51, 30, 1.5, 3),
    F("f-vozik", "vozik", 45, 30.5, 4, 1.5),
    F("f-pucka", "pucka", 55, 27, 2, 2),
    F("f-mop", "mop", 58, 27, 1.5, 1.5),
    F("f-pas", "vykup", 54.5, 30.5, 4, 1.5, { name: "Pás z výkupu lahví" }),
    F("f-mriz", "mriz", 7, 7.6, 7, 0.4, { name: "Mříž (púčko)" }),
    F("f-pal1", "paleta", 9, 2, 3, 3, { name: "Palety z kamionu" }),
    F("f-sreg1", "skladregal", 1, 9, 12, 2),
    F("f-sreg2", "skladregal", 1, 14, 8, 2),
    F("f-pal2", "paleta", 1, 19, 3, 3, { name: "Paleta – vratné obaly" }),
    F("f-chlad", "chladbox", 8, 19, 5.5, 8),
    F("f-kamion", "kamion", 0.5, 1, 5.5, 6),
    F("f-skrinky", "skrinky", 0.5, 29.5, 6, 1),
    F("f-stul1", "stul", 2, 32, 3, 2, { name: "Stůl v kuchyňce" }),
    F("f-stul2", "stul", 9, 32, 3, 2, { name: "Pracovní stůl" }),
    F("f-trezor", "trezor", 12.5, 30, 1, 1),
    F("f-tisk", "tiskarna", 8, 30, 1, 1),
    F("f-lis", "lis", 10, 14, 3, 2.5),
  ],
});
// Lis na karton do už uloženého rozložení (starší hry ho nemají) – místo ve skladu vedle regálu.
export const lisFixture = (): MapFixture => F("f-lis", "lis", 10, 14, 3, 2.5);
export const emptyMapState = (): MapState => ({ tick: "", dirt: [], jobs: [], sco: [], battery: 100, water: 0, bottles: 20, mat: 10, recvDay: 0, v2: true });

export const isStoreLayout = (x: unknown): boolean => {
  const l = x as StoreLayout;
  return !!l && typeof l === "object" && l.v === 1 && Array.isArray(l.rooms) && Array.isArray(l.fixtures)
    && l.rooms.every((r) => r && typeof r.id === "string" && typeof r.x === "number" && typeof r.w === "number")
    && l.fixtures.every((f) => f && typeof f.id === "string" && typeof f.kind === "string" && f.kind in FIX && typeof f.x === "number");
};
export const isMapState = (x: unknown): boolean => {
  const s = x as MapState;
  return !!s && typeof s === "object" && Array.isArray(s.dirt) && Array.isArray(s.jobs) && Array.isArray(s.sco) && typeof s.battery === "number";
};

/* ---------- Logika (volá i page.tsx) ---------- */

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()).slice(2));
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const inside = (x: number, y: number, r: { x: number; y: number; w: number; d: number }, pad = 0) =>
  x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.d + pad;

const DIRT_INFO: Record<DirtKind, { label: string; color: string; mins: number }> = {
  "rozlité": { label: "Rozlitá tekutina", color: "#6fa8dc", mins: 3 },
  "bláto": { label: "Bláto a mokro od bot", color: "#8a6a45", mins: 4 },
  "rozbité": { label: "Rozbité zboží na zemi", color: "#c0504d", mins: 5 },
  "obaly": { label: "Obaly a papíry na zemi", color: "#b9a77a", mins: 2 },
};

function spawnDirt(layout: StoreLayout, kind: DirtKind, now: number): MapDirt | null {
  const rooms = layout.rooms.filter((r) => (kind === "bláto" ? r.kind === "vestibul" || r.kind === "plocha" : r.kind === "plocha"));
  if (!rooms.length) return null;
  const blockers = layout.rooms.filter((r) => r.kind !== "plocha" && r.kind !== "vestibul");
  for (let i = 0; i < 30; i++) {
    const room = kind === "bláto" && Math.random() < 0.6 ? rooms.find((r) => r.kind === "vestibul") ?? rooms[0] : rooms[Math.floor(Math.random() * rooms.length)];
    const x = rnd(room.x + 1, room.x + room.w - 1);
    const y = rnd(room.y + 1, room.y + room.d - 1);
    if (layout.fixtures.some((f) => inside(x, y, f, 0.8))) continue;
    if (room.kind === "plocha" && blockers.some((b) => inside(x, y, b, 0.5))) continue;
    return { id: uid(), kind, x, y, roomId: room.id, since: now };
  }
  return null;
}

const SCO_TEXTS = ["Kontrola věku – alkohol", "Kontrola věku – tabák", "Chyba v taškové zóně – neočekávaná položka", "Chyba v taškové zóně – nesedí váha", "Položka odebraná z taškové zóny",
  "Došla role na účtenky (bon)", "Zaseknutý tisk účtenky", "Storno položky – potřeba obsluha", "Zákazník neumí zvážit ovoce", "Váha nepoznala pečivo – vybrat ručně", "Zaseknutá platba kartou", "Náhodná kontrola nákupu"];
export const SCO_LIMIT = 30; // do kolika sekund od pípnutí musí být problém vyřešený
const SCO_GIVEUP = 8 * MIN; // pak to zákazník vzdá a odejde

const scoAdd = (days: MapState["scoDays"], day: number, by: string, sec: number, sub?: boolean): MapState["scoDays"] => {
  const key = String(day);
  const d = days?.[key] ?? {};
  const a = d[by] ?? { n: 0, ok: 0, sum: 0, worst: 0 };
  const next: ScoAgg = { n: a.n + 1, ok: a.ok + (sec <= SCO_LIMIT ? 1 : 0), sum: a.sum + sec, worst: Math.max(a.worst, sec), ...(a.sub || sub ? { sub: (a.sub ?? 0) + (sub ? 1 : 0) } : {}) };
  const kept = Object.fromEntries(Object.entries(days ?? {}).filter(([k]) => Number(k) > day - 31));
  return { ...kept, [key]: { ...d, [by]: next } };
};
export const scoSum = (list: ScoAgg[]): ScoAgg => list.reduce((s, a) => ({ n: s.n + a.n, ok: s.ok + a.ok, sum: s.sum + a.sum, worst: Math.max(s.worst, a.worst), sub: (s.sub ?? 0) + (a.sub ?? 0) }), { n: 0, ok: 0, sum: 0, worst: 0, sub: 0 });
// Podíl problémů, které se dnes nestihly do 30 s (0–1). Málo případů se nepočítá, ať jedna smůla nerozhodí celý den.
export const scoLateShare = (s: MapState, day: number) => { const a = scoSum(Object.values(s.scoDays?.[String(day)] ?? {})); return a.n >= 5 ? 1 - a.ok / a.n : 0; };

// Samoobsluha pípá průběžně celý den (podle provozu každých pár minut). Volá se každé 2 s z page.tsx; když se nic nemění, vrací stejný stav.
export function mapScoTick(s: MapState, layout: StoreLayout, day: number, now: number, traffic: number, intensity: 1 | 2 | 3 = 2): MapState {
  if (!layout.fixtures.some((f) => f.kind === "sco")) return s;
  if (traffic <= 0) return s.sco.length && !s.jobs.some((j) => j.kind === "sco") ? { ...s, sco: [], scoNext: undefined } : s;
  let next = s;
  const gone = s.sco.filter((x) => now - x.since > SCO_GIVEUP && !s.jobs.some((j) => j.target === x.id));
  if (gone.length) {
    let scoDays = s.scoDays;
    gone.forEach(() => { scoDays = scoAdd(scoDays, day, "", SCO_GIVEUP / 1000); });
    next = { ...next, sco: next.sco.filter((x) => !gone.includes(x)), scoDays, scoLog: [...gone.map((x): ScoDone => ({ id: x.id, day, at: now, text: x.text, sec: SCO_GIVEUP / 1000, by: "" })), ...(next.scoLog ?? [])].slice(0, 25) };
  }
  const k = (intensity === 1 ? 0.7 : intensity === 3 ? 1.4 : 1) * clamp(traffic, 0.4, 1.6);
  if (next.scoNext == null) return { ...next, scoNext: now + rnd(0.5, 3) * MIN };
  if (now < next.scoNext) return next;
  const sco = next.sco.length < 3 ? [...next.sco, { id: uid(), text: SCO_TEXTS[Math.floor(Math.random() * SCO_TEXTS.length)], since: now }] : next.sco;
  return { ...next, sco, scoNext: now + (rnd(3, 8) * MIN) / k };
}
// Hodina, kdy hra nebyla otevřená: kolikrát samoobsluha zapípala a jak rychle kdo doběhl (aby statistika neměla díry).
export function mapScoOffline(s: MapState, day: number, traffic: number, attendant: string | null, others: string[]): MapState {
  const n = Math.round(rnd(7, 12) * clamp(traffic, 0.3, 1.6));
  let scoDays = s.scoDays;
  for (let i = 0; i < n; i++) {
    const sub = !attendant || Math.random() < 0.08;
    const by = sub ? others[Math.floor(Math.random() * others.length)] : attendant;
    if (!by) scoDays = scoAdd(scoDays, day, "", SCO_GIVEUP / 1000);
    else scoDays = scoAdd(scoDays, day, by, Math.round(sub ? rnd(16, 52) : rnd(8, 34)), by !== attendant);
  }
  return { ...s, scoDays };
}

// Kolik problémů může být na mapě najednou (podle intenzity provozu v Nastavení).
export const MAP_MAX_OPEN: Record<number, number> = { 1: 3, 2: 5, 3: 6 };
// Pauza, než se stejný druh špíny může objevit znovu (minuty).
const DIRT_COOL: Record<DirtKind, number> = { "rozbité": 120, "rozlité": 60, "obaly": 60, "bláto": 45 };

// Jeden herní krok (hodina): občas přibude špína, plní se vak ve výkupu, na samoobsluze se objeví problém.
// Problémů je najednou nejvýš MAP_MAX_OPEN a stejný druh se hned neopakuje.
export function mapHourTick(s: MapState, layout: StoreLayout, day: number, hour: number, now: number, intensity: 1 | 2 | 3 = 2, traffic = 1, weather = ""): MapState {
  const key = `${day}-${hour}`;
  if (s.tick === key) return s;
  const open = hour >= 7 && hour < 21; // otevírací doba 7:00–21:00
  const month = new Date(now).getMonth(); // hra běží v reálném čase
  const winter = month >= 9 || month <= 2;
  const weekend = [0, 6].includes(new Date(now).getDay());
  // Víc zákazníků = víc špíny a víc problémů na samoobsluze.
  const k = (intensity === 1 ? 0.6 : intensity === 3 ? 1.35 : 1) * clamp(traffic, 0.5, 1.4);
  const maxOpen = MAP_MAX_OPEN[intensity] ?? 5;
  const dirt = [...s.dirt];
  const cool = { ...(s.cool ?? {}) };
  const sco = s.sco.filter((x) => now - x.since < 3 * 60 * MIN); // nové problémy přidává mapScoTick
  let { bottles, mat } = s;
  let beer = s.beer ?? 25;
  let carts = s.carts ?? 0, bins = s.bins ?? 0, snow = s.snow ?? 0;
  // Sníh a ledovka padají i v noci, ráno to musí někdo posypat.
  if (s.tick) {
    if (weather === "snih") snow = clamp(snow + rnd(8, 16), 0, 100);
    else if (weather === "ledovka") snow = clamp(snow + rnd(10, 20), 0, 100);
    else if (weather === "mraz") snow = clamp(snow + rnd(0, 3), 0, 100);
    else snow = clamp(snow - 10, 0, 100); // obleva / bez sněhu taje
  }
  if (open && s.tick) {
    carts = clamp(carts + rnd(1, 4) * k, 0, 40);
    bins = clamp(bins + rnd(3, 8) * k, 0, 100);
    if (layout.fixtures.some((f) => f.kind === "vykup")) bottles = clamp(bottles + rnd(3, weekend ? 9 : 7) * k, 0, 100);
    if (layout.fixtures.some((f) => f.kind === "vykup")) beer = clamp(beer + rnd(4, weekend ? 13 : 9) * k, 0, 100);
    mat = clamp(mat + (winter ? rnd(4, 9) : rnd(1, 4)) * k, 0, 100);
    const openNow = () => dirt.length + (bottles >= 85 ? 1 : 0) + (mat >= 70 ? 1 : 0);
    // Špína: nejvýš jedna za hodinu, nejvýš 3 na podlaze, stejný druh až po pauze.
    if (openNow() < maxOpen && dirt.length < 3 && Math.random() < (weekend ? 0.5 : 0.4) * k) {
      const r = Math.random();
      const kind: DirtKind = winter && r < 0.35 ? "bláto" : r < 0.6 ? "rozlité" : r < 0.82 ? "obaly" : "rozbité";
      const free = !dirt.some((d) => d.kind === kind) && now - (cool[kind] ?? 0) >= DIRT_COOL[kind] * MIN;
      const d = free ? spawnDirt(layout, kind, now) : null;
      if (d) { dirt.push(d); cool[kind] = now; }
    }
  }
  return { ...s, tick: key, dirt, sco, bottles, beer, mat, cool, carts: Math.round(carts), bins, snow };
}

// Automatika: volní lidé ze směny si sami vezmou problémy z mapy (po pár minutách, aby šlo zasáhnout i ručně).
// Pokladní zůstávají na pokladně (berou jen samoobsluhu), lidé na pauze se neruší, najednou běží nejvýš 2 automatické úkoly.
const AUTO_WAIT = 4 * MIN;
const AUTO_MAX = 2;
const isBakerPos = (w: MapWorker) => /pekař/i.test(w.position);
export function mapAutoJobs(s: MapState, workers: MapWorker[], busyIds: string[], now: number, nowMin: number): MapJob[] {
  const out: MapJob[] = [];
  const all = () => [...s.jobs, ...out];
  const has = (pred: (j: MapJob) => boolean) => all().some(pred);
  // Pucka: vybitou dá automaticky nabíjet (na to nikoho nepotřebuje).
  if (s.battery < 15 && !has((j) => j.kind === "charge" || j.tool === "pucka")) {
    out.push({ id: uid(), kind: "charge", target: "pucka", employeeId: "", startMs: now, durationMs: 20 * MIN, auto: true });
  }
  const busy = new Set([...busyIds, ...s.jobs.map((j) => j.employeeId)]);
  const onBreak = (w: MapWorker) => {
    if (!w.brk) return false;
    const [hh, mm] = w.brk.split(":").map(Number);
    const st = hh * 60 + mm;
    return nowMin >= st && nowMin < st + 30;
  };
  let pool = workers.filter((w) => !busy.has(w.id) && !onBreak(w));
  let slots = AUTO_MAX - s.jobs.filter((j) => j.auto && j.employeeId && j.kind !== "sco").length; // doběhy na SCO se do limitu nepočítají
  const take = (cash: boolean | "any"): MapWorker | undefined => {
    if (slots <= 0) return undefined;
    const cand = cash === "any" ? [...pool].sort((a, b) => Number(b.cash) - Number(a.cash)) : pool.filter((w) => w.cash === cash);
    const w = cand[0];
    if (w) { pool = pool.filter((x) => x.id !== w.id); slots--; }
    return w;
  };
  const add = (kind: MapJobKind, target: string, w: MapWorker, mins: number, tool?: "pucka" | "mop") =>
    out.push({ id: uid(), kind, target, employeeId: w.id, startMs: now, durationMs: mins * MIN, tool, auto: true });
  const puckaFree = () => s.battery >= 15 && s.water < 90 && !has((j) => j.kind === "charge" || j.tool === "pucka");

  // 1) samoobsluha: dobíhá Attendant – i když zrovna doplňuje nebo uklízí (práci na chvilku nechá a pak se vrátí).
  //    Když má pauzu, není na směně nebo už jednu hlášku řeší, jde kdokoli volný. Limit je 30 s od pípnutí.
  const isAtt = (w: MapWorker) => /attendant/i.test(w.position);
  const onSco = new Set(s.jobs.filter((j) => j.kind === "sco").map((j) => j.employeeId));
  const dash = (x: ScoIssue, w: MapWorker, secs: number, sub: boolean) => {
    onSco.add(w.id);
    pool = pool.filter((y) => y.id !== w.id);
    out.push({ id: uid(), kind: "sco", target: x.id, employeeId: w.id, startMs: now, durationMs: Math.round(secs * 1000), auto: true, ...(sub ? { sub: true } : {}) });
  };
  const attOn = workers.filter((w) => isAtt(w) && !onBreak(w));
  s.sco.filter((x) => !has((j) => j.target === x.id)).forEach((x) => {
    const att = attOn.find((w) => !onSco.has(w.id));
    if (att) return dash(x, att, busy.has(att.id) ? rnd(14, 42) : rnd(8, 33), false);
    if (attOn.length && now - x.since < 8000) return; // Attendant je u vedlejší pokladny – chvilku počkáme
    const free = pool.filter((w) => !onSco.has(w.id));
    const w = free.find((y) => !y.cash) ?? free[0];
    if (w) dash(x, w, rnd(18, 50), true);
  });
  // 2) rozbité a rozlité (riziko úrazu), 4) ostatní špína
  const order = [...s.dirt].sort((a, b) => Number(b.kind === "rozbité" || b.kind === "rozlité") - Number(a.kind === "rozbité" || a.kind === "rozlité") || a.since - b.since);
  //    Podlahu vytírá hlavně pekař (pucka nebo mop). Když zrovna peče nebo má pauzu, chvíli se na něj počká a pak jde kdokoli.
  //    Plasty a papíry sbírá ten, kdo má zrovna ruce volné.
  const bakerOn = workers.some((w) => isBakerPos(w));
  const takeBaker = (): MapWorker | undefined => {
    const b = slots > 0 ? pool.find((w) => isBakerPos(w)) : undefined;
    if (b) { pool = pool.filter((w) => w.id !== b.id); slots--; }
    return b;
  };
  const cleanOne = (d: MapDirt) => {
    if (now - d.since < AUTO_WAIT || has((j) => j.target === d.id)) return;
    const b = d.kind === "obaly" ? undefined : takeBaker();
    if (!b && d.kind !== "obaly" && bakerOn && now - d.since < AUTO_WAIT + 3 * MIN) return;
    const w = b ?? take(false);
    if (!w) return;
    const mins = DIRT_INFO[d.kind].mins;
    if (puckaFree()) add("clean", d.id, w, mins, "pucka"); else add("clean", d.id, w, mins * 2, "mop");
  };
  order.filter((d) => d.kind === "rozbité" || d.kind === "rozlité").forEach(cleanOne);
  // 3) plný vak ve výkupu lahví
  if (s.bottles >= 90 && !has((j) => j.kind === "bottles" && j.target !== "pas")) { const w = take(false); if (w) add("bottles", "vykup", w, 4); }
  //    plný pás na lahve od piva – pekař je poskládá do přepravek
  if ((s.beer ?? 0) >= 85 && !has((j) => j.kind === "bottles" && j.target === "pas")) { const w = takeBaker() ?? ((s.beer ?? 0) >= 95 || !bakerOn ? take(false) : undefined); if (w) add("bottles", "pas", w, 6); }
  order.filter((d) => d.kind !== "rozbité" && d.kind !== "rozlité").forEach(cleanOne);
  // 5) mokrá rohož ve vestibulu
  if (s.mat >= 70 && !has((j) => j.kind === "mat")) { const w = take(false); if (w) add("mat", "vestibul", w, 3); }
  // 5b) okolí prodejny – přednostně Attendant (kdo jiný, pak kdokoli volný mimo pokladnu)
  const outdoor = (): MapWorker | undefined => {
    const att = slots > 0 ? pool.find((w) => /attendant/i.test(w.position)) : undefined;
    if (att) { pool = pool.filter((w) => w.id !== att.id); slots--; return att; }
    return take(false);
  };
  if ((s.snow ?? 0) >= OUT_LIMIT.snow && !has((j) => j.kind === "snow")) { const w = outdoor(); if (w) add("snow", "vchod", w, 6); }
  if ((s.carts ?? 0) >= OUT_LIMIT.carts && !has((j) => j.kind === "carts")) { const w = outdoor(); if (w) add("carts", "parkoviste", w, 5); }
  if ((s.bins ?? 0) >= OUT_LIMIT.bins && !has((j) => j.kind === "bins")) { const w = outdoor(); if (w) add("bins", "kose", w, 4); }
  // 6) plná špinavá voda v pucce
  if (s.water >= 90 && !has((j) => j.kind === "empty" || j.tool === "pucka")) { const w = take(false); if (w) add("empty", "pucka", w, 2); }
  return out;
}

// Úkoly, kterým už doběhl čas (page.tsx je dokončí a zapíše lidem).
export const mapJobsDue = (s: MapState, now: number) => s.jobs.filter((j) => now >= j.startMs + j.durationMs);

export function mapFinishJobs(s: MapState, ids: string[], day = 0): MapState {
  const done = s.jobs.filter((j) => ids.includes(j.id));
  if (!done.length) return s;
  let next: MapState = { ...s, jobs: s.jobs.filter((j) => !ids.includes(j.id)) };
  done.forEach((j) => {
    if (j.kind === "clean") {
      next = { ...next, dirt: next.dirt.filter((d) => d.id !== j.target) };
      if (j.tool === "pucka") next = { ...next, battery: clamp(next.battery - 12, 0, 100), water: clamp(next.water + 15, 0, 100) };
    } else if (j.kind === "empty") next = { ...next, water: 0 };
    else if (j.kind === "charge") next = { ...next, battery: 100 };
    else if (j.kind === "bottles") next = j.target === "pas" ? { ...next, beer: 0 } : { ...next, bottles: 0 };
    else if (j.kind === "sco") {
      const x = next.sco.find((i) => i.id === j.target);
      if (x) {
        const sec = Math.max(1, Math.round((j.startMs + j.durationMs - x.since) / 1000));
        next = { ...next, sco: next.sco.filter((i) => i.id !== x.id) };
        if (day) next = { ...next, scoDays: scoAdd(next.scoDays, day, j.employeeId, sec, j.sub), scoLog: [{ id: x.id, day, at: j.startMs + j.durationMs, text: x.text, sec, by: j.employeeId, ...(j.sub ? { sub: true } : {}) }, ...(next.scoLog ?? [])].slice(0, 25) };
      }
    }
    else if (j.kind === "recv") next = { ...next, recvDay: Number(j.target) || next.recvDay };
    else if (j.kind === "mat") next = { ...next, mat: 0 };
    else if (j.kind === "carts") next = { ...next, carts: 0 };
    else if (j.kind === "bins") next = { ...next, bins: 0 };
    else if (j.kind === "snow") next = { ...next, snow: 0 };
  });
  return next;
}

// Text do událostí a do profilu zaměstnance.
// Úklid na konci odpolední: co se stihlo, zmizí z mapy, aby ranní přišla do čistého.
export type CloseKey = "podlaha" | "lahve" | "vestibul" | "pucka";
export const closeBad = (s: MapState, k: CloseKey): boolean =>
  k === "podlaha" ? s.dirt.length > 0 : k === "lahve" ? s.bottles >= 60 || (s.beer ?? 0) >= 50 : k === "vestibul" ? s.mat >= 50 || (s.bins ?? 0) >= 60 : s.water >= 40 || s.battery < 60;
export function mapCloseClean(s: MapState, keys: CloseKey[]): MapState {
  let n = s;
  if (keys.includes("podlaha")) n = { ...n, dirt: [], jobs: n.jobs.filter((j) => j.kind !== "clean") };
  if (keys.includes("lahve")) n = { ...n, bottles: 0, beer: 0, jobs: n.jobs.filter((j) => j.kind !== "bottles") };
  if (keys.includes("vestibul")) n = { ...n, mat: 0, bins: 0, carts: 0, jobs: n.jobs.filter((j) => j.kind !== "mat" && j.kind !== "bins" && j.kind !== "carts") };
  if (keys.includes("pucka")) n = { ...n, water: 0, battery: 100, jobs: n.jobs.filter((j) => j.kind !== "empty" && j.kind !== "charge") };
  return n;
}

export function mapJobText(j: MapJob, s: MapState): { title: string; text: string; icon: string } {
  switch (j.kind) {
    case "clean": {
      const d = s.dirt.find((x) => x.id === j.target);
      return { icon: "🧽", title: j.tool === "pucka" ? "Vytřeno puckou" : "Vytřeno mopem", text: d ? DIRT_INFO[d.kind].label : "Podlaha na prodejně" };
    }
    case "empty": return { icon: "🪣", title: "Pucka: vylitá špinavá voda", text: "Pucka je připravená na další úklid" };
    case "charge": return { icon: "🔋", title: "Pucka nabitá", text: "Baterie 100 %" };
    case "bottles": return j.target === "pas" ? { icon: "🍺", title: "Pás na lahve od piva uklizený", text: "Lahve poskládané do přepravek, pás zase jede" } : { icon: "♻", title: "Výkup lahví: vyměněný vak", text: "Výkup zase bere lahve" };
    case "sco": {
      const x = s.sco.find((i) => i.id === j.target);
      return { icon: "🛒", title: "Samoobsluha vyřešena", text: x?.text ?? "Problém na samoobslužné pokladně" };
    }
    case "recv": return { icon: "📦", title: "Přejímka dodávky hotová", text: "Palety v púčku zkontrolované proti objednávce" };
    case "mat": return { icon: "🧹", title: "Vestibul uklizený", text: "Rohož vyklepaná, vestibul vytřený" };
    case "carts": return { icon: "🛒", title: "Vozíky z parkoviště svezené", text: "Vozíky jsou zpátky u vchodu" };
    case "bins": return { icon: "🗑", title: "Koše před prodejnou vysypané", text: "Okolí prodejny je čisté" };
    case "snow": return { icon: "❄", title: "Vchod posypaný", text: "Sníh odhrnutý, chodník posypaný – nikdo neuklouzne" };
  }
}

const JOB_VERB: Record<MapJobKind, string> = {
  clean: "Vytírá podlahu", empty: "Vylévá vodu z pucky", charge: "Nabíjí pucku", bottles: "Uklízí výkup lahví",
  sco: "Dobíhá na samoobsluhu", recv: "Dělá přejímku v púčku", mat: "Uklízí vestibul",
  carts: "Sváží vozíky z parkoviště", bins: "Vysypává koše před prodejnou", snow: "Odhrnuje sníh a sype vchod",
};

/* ---------- Deník teplot (HACCP) ---------- */

export type HaccpSlot = "ráno" | "večer";
export type HaccpRec = { unit: string; slot: HaccpSlot; value: number; by: string; time: string };
export type HaccpUnit = { id: string; name: string; equip: string; fix: FixKind; min: number; max: number; base: number; freezer?: boolean };
export const HACCP_UNITS: HaccpUnit[] = [
  { id: "mopro", name: "Chlazení MOPRO", equip: "chl-mopro", fix: "mopro", min: 0, max: 6, base: 3.6 },
  { id: "maso", name: "Pult MASO", equip: "chl-maso", fix: "maso", min: 0, max: 4, base: 2.2 },
  { id: "ovo", name: "Chlazení ovoce a zeleniny", equip: "chl-ovo", fix: "oz", min: 2, max: 10, base: 6.5 },
  { id: "mraz", name: "Mrazák TIKO", equip: "mraz", fix: "mrazak", min: -30, max: -18, base: -21, freezer: true },
];
export const haccpSlot = (hour: number): HaccpSlot => (hour < 14 ? "ráno" : "večer");
// Aktuální teplota: v normě kolísá, při poruše vyleze nad limit.
export function haccpTemp(u: HaccpUnit, broken: boolean, now: number): number {
  const w = Math.sin(now / 600000 + u.base) * (u.freezer ? 1.2 : 0.7);
  const v = broken ? (u.freezer ? -9 + w : u.max + 3.5 + w) : u.base + w;
  return Math.round(v * 10) / 10;
}
export const haccpOk = (u: HaccpUnit, v: number) => v >= u.min && v <= u.max;
// Kolik zápisů chybí za posledních n dní (dnešek jen to, co už mělo být: ráno do 12:00, večer do 21:00).
export function haccpMissing(s: MapState, day: number, hour: number, days = 3): number {
  let miss = 0;
  // Počítá se až ode dne, kdy se deník začal vést (po nasazení se nic zpětně nechybí).
  const first = Math.min(...Object.keys(s.haccp ?? {}).map(Number).filter((n) => n > 0), Infinity);
  if (first === Infinity) return 0;
  for (let d = Math.max(1, day - days + 1, first); d <= day; d++) {
    const recs = s.haccp?.[String(d)] ?? [];
    (["ráno", "večer"] as HaccpSlot[]).forEach((sl) => {
      if (d === day && (sl === "ráno" ? hour < 12 : hour < 21)) return;
      HACCP_UNITS.forEach((u) => { if (!recs.some((r) => r.unit === u.id && r.slot === sl)) miss++; });
    });
  }
  return miss;
}
export function haccpAdd(s: MapState, day: number, recs: HaccpRec[]): MapState {
  const key = String(day);
  const cur = (s.haccp?.[key] ?? []).filter((r) => !recs.some((n) => n.unit === r.unit && n.slot === r.slot));
  const kept = Object.fromEntries(Object.entries(s.haccp ?? {}).filter(([k]) => Number(k) >= day - 30));
  return { ...s, haccp: { ...kept, [key]: [...cur, ...recs] } };
}

/* ---------- Akční ostrov: minihra se stavěním akce ---------- */

// Ostrov má dvě strany (A do hlavní uličky, B k regálům), na každé 3 patra po 4 přihrádkách.
export type IslandRow = "top" | "mid" | "bot";
export type Island = { day: number; slots: Record<string, string>; score: number; by: "me" | "staff"; notes: string[] };
export const ISLAND_SIDES = ["A", "B"] as const;
export const ISLAND_ROWS: { id: IslandRow; label: string; hint: string }[] = [
  { id: "top", label: "Horní police", hint: "lehké a drobné" },
  { id: "mid", label: "Ve výšce očí", hint: "drobné a střední – prodává se nejlíp" },
  { id: "bot", label: "Dolní koš", hint: "velké a těžké" },
];
export const ISLAND_COLS = 4;
const ISLAND_TOTAL = ISLAND_SIDES.length * ISLAND_ROWS.length * ISLAND_COLS;
export const slotKey = (side: string, row: IslandRow, col: number) => `${side}-${row}-${col}`;

export type ItemSize = "velké" | "střední" | "drobné";
export const itemSize = (p: { name: string; price: number }): ItemSize =>
  p.price >= 350 || /bunda|batoh|hrnc|gril|lehátko|substrát|uhlí|XXL|5 l|květináč|věnec|sekt|0,75 l/i.test(p.name) ? "velké"
    : p.price < 80 ? "drobné" : "střední";
const FIT: Record<ItemSize, Record<IslandRow, number>> = {
  "velké": { bot: 1, mid: 0.5, top: 0 },
  "střední": { mid: 1, bot: 0.7, top: 0.6 },
  "drobné": { mid: 1, top: 1, bot: 0.3 },
};

// Hodnocení postavené akce (0–100): rozpad na části, co by šlo líp, a problémy u jednotlivých přihrádek.
export type IslandPart = { key: string; label: string; pts: number; max: number; hint: string };
export type IslandReport = { score: number; notes: string[]; parts: IslandPart[]; slotIssues: Record<string, string>; top: string[] };
// Taháky akce: zboží, které se prodává nejrychleji (patří do výšky očí na stranu A do hlavní uličky).
export const islandTop = (products: MapProduct[]) => {
  const avail = products.filter((p) => p.shelf + p.warehouse > 0);
  if (!avail.some((p) => (p.perHour ?? 0) > 0)) return [];
  return [...avail].sort((a, b) => (b.perHour ?? 0) - (a.perHour ?? 0)).slice(0, Math.min(3, Math.ceil(avail.length / 3))).map((p) => p.id);
};
export function islandAnalyze(slots: Record<string, string>, products: MapProduct[]): IslandReport {
  const byId = new Map(products.map((p) => [p.id, p]));
  const placed = Object.entries(slots).filter(([, id]) => byId.has(id));
  const notes: string[] = [];
  const slotIssues: Record<string, string> = {};
  const top = islandTop(products);
  const mk = (fill: number, fit: number, tog: number, shown: number, best: number): IslandPart[] => [
    { key: "fill", label: "Zaplnění", pts: fill, max: 25, hint: "Prázdná přihrádka vypadá jako vyprodané zboží." },
    { key: "fit", label: "Správná výška", pts: fit, max: 25, hint: "Velké a těžké dolů, drobné nahoru a do výšky očí." },
    { key: "tog", label: "Stejné zboží pohromadě", pts: tog, max: 20, hint: "Každý druh jako jeden souvislý blok – zákazník ho najde." },
    { key: "shown", label: "Vystavené všechno", pts: shown, max: 15, hint: "Co není na ostrově, skoro se neprodá." },
    { key: "best", label: "Taháky ve výšce očí", pts: best, max: 15, hint: "Nejprodávanější zboží patří do výšky očí na stranu A (do hlavní uličky)." },
  ];
  if (!placed.length) return { score: 0, notes: ["Ostrov je prázdný – přetáhni zboží z palet do přihrádek."], parts: mk(0, 0, 0, 0, 0), slotIssues, top };
  // 1) zaplnění
  const empty = ISLAND_TOTAL - placed.length;
  const fill = Math.max(0, 25 - 2.5 * empty);
  if (empty) notes.push(`Prázdné přihrádky: ${empty} – prázdný ostrov vypadá jako vyprodaný.`);
  ISLAND_SIDES.forEach((sd) => { if (!placed.some(([k]) => k.startsWith(sd + "-"))) notes.push(`Strana ${sd} je úplně prázdná.`); });
  // 2) správná výška
  let fitSum = 0;
  const wrong: string[] = [];
  placed.forEach(([k, id]) => {
    const row = k.split("-")[1] as IslandRow, pr = byId.get(id)!, sz = itemSize(pr), f = FIT[sz][row];
    fitSum += f;
    if (f < 0.4) slotIssues[k] = sz === "velké" ? "Velké a těžké zboží patří dolů" : "Drobné zboží patří nahoru nebo do výšky očí";
    else if (f < 0.8) slotIssues[k] = sz === "velké" ? "Velké zboží je lepší dát do dolního koše" : "Tady to jde, ale líp by bylo výš";
    if (f < 0.4 && !wrong.includes(pr.name)) {
      wrong.push(pr.name);
      notes.push(sz === "velké" ? `${pr.name} je moc vysoko – velké a těžké zboží patří do dolního koše.` : `${pr.name} je dole – drobné zboží patří nahoru nebo do výšky očí.`);
    }
  });
  const fit = 25 * Math.pow(fitSum / placed.length, 2);
  // 3) stejné zboží pohromadě – na každé straně jeden souvislý blok
  const ids = [...new Set(placed.map(([, id]) => id))];
  let together = 0;
  ids.forEach((id) => {
    let ok = true;
    ISLAND_SIDES.forEach((sd) => {
      const cells = ISLAND_ROWS.flatMap((r, ri) => Array.from({ length: ISLAND_COLS }, (_, c) => ({ ri, c, k: slotKey(sd, r.id, c) }))).filter((x) => slots[x.k] === id);
      if (cells.length < 2) return;
      const seen = new Set([cells[0].k]);
      const stack = [cells[0]];
      while (stack.length) {
        const a = stack.pop()!;
        cells.forEach((b) => { if (!seen.has(b.k) && Math.abs(a.ri - b.ri) + Math.abs(a.c - b.c) === 1) { seen.add(b.k); stack.push(b); } });
      }
      if (seen.size < cells.length) {
        ok = false;
        cells.filter((x) => !seen.has(x.k)).forEach((x) => { if (!slotIssues[x.k]) slotIssues[x.k] = "Odtržené od zbytku stejného zboží"; });
      }
    });
    if (ok) together++;
    else notes.push(`${byId.get(id)!.name} je rozházené po ostrově – dej stejné zboží k sobě.`);
  });
  const tog = 20 * Math.pow(together / ids.length, 1.5);
  // 4) vystavené všechno akční zboží
  const avail = products.filter((p) => p.shelf + p.warehouse > 0);
  const missing = avail.filter((p) => !ids.includes(p.id));
  const shown = 15 * (avail.length ? (avail.length - missing.length) / avail.length : 1);
  if (missing.length) notes.push(`Chybí na ostrově: ${missing.slice(0, 3).map((p) => p.name).join(", ")}${missing.length > 3 ? "…" : ""}.`);
  // 5) taháky ve výšce očí na straně A
  const eyeA = new Set(Array.from({ length: ISLAND_COLS }, (_, c) => slots[slotKey("A", "mid", c)]).filter(Boolean));
  const topOk = top.filter((id) => eyeA.has(id) || (itemSize(byId.get(id)!) === "velké" && Array.from({ length: ISLAND_COLS }, (_, c) => slots[slotKey("A", "bot", c)]).includes(id)));
  const best = top.length ? 15 * (topOk.length / top.length) : 15;
  const lostTop = top.filter((id) => !topOk.includes(id));
  if (lostTop.length) notes.push(`Taháky akce (${lostTop.map((id) => byId.get(id)!.name).join(", ")}) dej na stranu A do výšky očí – prodávají se nejvíc.`);
  // málo kusů na moc přihrádek
  ids.forEach((id) => {
    const pr = byId.get(id)!, n = placed.filter(([, x]) => x === id).length, cap = IS_CAP[itemSize(pr)];
    if (n > 1 && pr.shelf + pr.warehouse < (n - 1) * cap) notes.push(`${pr.name}: jen ${pr.shelf + pr.warehouse} ks na ${n} přihrádek – brzy budou prázdné, dej ho míň.`);
  });
  const parts = mk(Math.round(fill), Math.round(fit), Math.round(tog), Math.round(shown), Math.round(best));
  return { score: Math.round(fill + fit + tog + shown + best), notes: notes.slice(0, 7), parts, slotIssues, top };
}
export function islandScore(slots: Record<string, string>, products: MapProduct[]): { score: number; notes: string[] } {
  const r = islandAnalyze(slots, products);
  return { score: r.score, notes: r.notes };
}
// Kolik kusů se vejde do jedné přihrádky (podle velikosti zboží).
export const IS_CAP: Record<ItemSize, number> = { "velké": 4, "střední": 10, "drobné": 24 };
// Návrh rozložení „jak by to postavil zkušený vedoucí“: každé zboží jako souvislý blok ve správné výšce,
// taháky ve výšce očí na straně A, nic prázdného. Porovná se s jednodušším rozložením a vezme se lepší.
export function islandSuggest(products: MapProduct[]): Record<string, string> {
  const avail = products.filter((p) => p.shelf + p.warehouse > 0);
  if (!avail.length) return {};
  const top = islandTop(products);
  const order = [...avail].sort((a, b) => Number(top.includes(b.id)) - Number(top.includes(a.id)) || (b.perHour ?? 0) - (a.perHour ?? 0));
  const rowsAll: { side: string; row: IslandRow }[] = ISLAND_SIDES.flatMap((sd) => ISLAND_ROWS.map((r) => ({ side: sd, row: r.id })));
  const pref = (p: MapProduct): { side: string; row: IslandRow }[] => {
    const sz = itemSize(p);
    const want: [string, IslandRow][] = top.includes(p.id) && sz !== "velké" ? [["A", "mid"], ["A", "top"], ["B", "mid"]]
      : sz === "velké" ? [["A", "bot"], ["B", "bot"], ["B", "mid"], ["A", "mid"]]
      : sz === "drobné" ? [["A", "top"], ["B", "top"], ["B", "mid"], ["A", "mid"]]
      : [["B", "mid"], ["A", "mid"], ["A", "top"], ["B", "top"], ["A", "bot"], ["B", "bot"]];
    return [...want.map(([side, row]) => ({ side, row })), ...rowsAll];
  };
  const best = { slots: {} as Record<string, string>, score: -1 };
  // zkusí víc šířek bloků (kolik přihrádek dostane jedno zboží) a vybere nejlepší výsledek
  for (const width of [1, 2, 3, 4]) {
    const slots: Record<string, string> = {};
    const used = new Map<string, number>(); // řada → obsazené sloupce zleva
    const rk = (x: { side: string; row: IslandRow }) => `${x.side}-${x.row}`;
    order.forEach((p) => {
      const w = Math.max(1, Math.min(ISLAND_COLS, width));
      for (const r of pref(p)) {
        const u = used.get(rk(r)) ?? 0;
        const fit = FIT[itemSize(p)][r.row];
        if (fit < 0.5) continue;
        const take = Math.min(w, ISLAND_COLS - u);
        if (take < 1 || (take < w && u > 0 && fit < 1)) continue;
        for (let c = u; c < u + take; c++) slots[slotKey(r.side, r.row, c)] = p.id;
        used.set(rk(r), u + take);
        return;
      }
    });
    // prázdné přihrádky protáhne zbožím zleva (bloky zůstanou souvislé)
    rowsAll.forEach((r) => {
      for (let c = 0; c < ISLAND_COLS; c++) {
        const k = slotKey(r.side, r.row, c);
        if (slots[k]) continue;
        const left = c > 0 ? slots[slotKey(r.side, r.row, c - 1)] : undefined;
        const right = Array.from({ length: ISLAND_COLS - c - 1 }, (_, j) => slots[slotKey(r.side, r.row, c + 1 + j)]).find(Boolean);
        const pick = left ?? right ?? order.find((p) => FIT[itemSize(p)][r.row] >= 0.7 && !Object.values(slots).includes(p.id))?.id
          ?? order.find((p) => FIT[itemSize(p)][r.row] >= 0.7)?.id;
        if (pick) slots[k] = pick;
      }
    });
    const sc = islandAnalyze(slots, products).score;
    if (sc > best.score) { best.slots = slots; best.score = sc; }
  }
  const base = islandAutoBuild(products, 1);
  return islandAnalyze(base, products).score > best.score ? base : best.slots;
}

// Jak se prodává akční zboží podle ostrova: nepostavený 0,85×, postavený 0,75× (špatně) až 1,25× (výborně).
export const islandSalesFactor = (island: Island | undefined, day: number) =>
  !island || day - island.day > 4 ? 0.85 : 0.75 + clamp(island.score, 0, 100) / 200;

// Jak ostrov postaví lidé ze směny: zhruba správně, ale s chybami (quality 0–1).
export function islandAutoBuild(products: MapProduct[], quality: number): Record<string, string> {
  const avail = products.filter((p) => p.shelf + p.warehouse > 0);
  const slots: Record<string, string> = {};
  if (!avail.length) return slots;
  const used = new Map<string, number>();
  const prefFor = (row: IslandRow) => {
    const want: ItemSize[][] = row === "bot" ? [["velké"], ["střední"]] : row === "top" ? [["drobné"], ["střední"]] : [["střední", "drobné"], ["velké"]];
    for (const w of want) { const l = avail.filter((p) => w.includes(itemSize(p))); if (l.length) return l; }
    return avail;
  };
  // Dobré rozložení: v každém patře 2 druhy po 2 přihrádkách, přednostně ty, které ještě na ostrově nejsou.
  ISLAND_SIDES.forEach((sd) => ISLAND_ROWS.forEach((r) => {
    const list = [...prefFor(r.id)].sort((x, y) => (used.get(x.id) ?? 0) - (used.get(y.id) ?? 0));
    const per = list.length >= 2 ? 2 : ISLAND_COLS;
    for (let c = 0; c < ISLAND_COLS; c++) {
      const pr = list[Math.floor(c / per) % list.length];
      slots[slotKey(sd, r.id, c)] = pr.id;
      used.set(pr.id, (used.get(pr.id) ?? 0) + 1);
    }
  }));
  // Chyby podle toho, jak se lidem chce: prázdné místo, zboží jinde, než patří.
  const keys = Object.keys(slots);
  const errors = Math.round((1 - quality) * 40);
  for (let i = 0; i < errors; i++) {
    const k = keys[Math.floor(Math.random() * keys.length)];
    if (Math.random() < 0.45) delete slots[k];
    else slots[k] = avail[Math.floor(Math.random() * avail.length)].id;
  }
  return slots;
}

/* ---------- Pomocné funkce zboží ---------- */

type Lvl = "expired" | "out" | "low" | "soon" | "ok";
const LVL: Record<Lvl, { label: string; bg: string; fg: string; rank: number }> = {
  expired: { label: "Prošlé", bg: "#feeceb", fg: "#b42318", rank: 4 },
  out: { label: "Došlo", bg: "#ffeadb", fg: "#c4320a", rank: 3 },
  low: { label: "Dochází", bg: "#fff6d6", fg: "#a15c07", rank: 2 },
  soon: { label: "Brzy expiruje", bg: "#e8efff", fg: "#2456b8", rank: 1 },
  ok: { label: "V pořádku", bg: "#e8f7ed", fg: "#16743a", rank: 0 },
};
const lvlOf = (p: MapProduct, day: number): Lvl =>
  p.rescue ? (p.shelf > 0 && p.expires < day ? "expired" : "ok")
    : p.shelf > 0 && p.expires < day ? "expired"
    : p.shelf === 0 ? "out"
    : p.shelf <= p.min ? "low"
    : p.shelfLife <= 30 && p.expires - day <= 1 && !p.discount ? "soon"
    : "ok";
const worst = (list: MapProduct[], day: number): Lvl =>
  list.reduce<Lvl>((w, p) => (LVL[lvlOf(p, day)].rank > LVL[w].rank ? lvlOf(p, day) : w), "ok");

const shade = (hex: string, f: number) => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => clamp(Math.round(v * f), 0, 255);
  return `rgb(${c((n >> 16) & 255)}, ${c((n >> 8) & 255)}, ${c(n & 255)})`;
};
const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const devOffset = () => {
  try { return Number(localStorage.getItem("sms-dev-offset") || 0) || 0; } catch { return 0; }
};

/* ---------- 3D kvádr ---------- */

type BoxProps = {
  x: number; y: number; w: number; d: number; h: number; z?: number; color: string;
  rot: number; tilt: number; label?: string; selected?: boolean; hover?: boolean; dim?: boolean;
  stripes?: boolean; onClick?: () => void; onPointerDown?: (e: React.PointerEvent) => void; marker?: ReactNode; top?: ReactNode;
};
function Box({ x, y, w, d, h, z = 0, color, rot, tilt, label, selected, dim, stripes, onClick, onPointerDown, marker, top }: BoxProps) {
  const face: CSSProperties = { position: "absolute", boxSizing: "border-box", border: "1px solid rgba(0,0,0,.12)", cursor: onClick ? "pointer" : "default" };
  const sel = selected ? "0 0 0 2px #2463eb inset" : undefined;
  const pattern = stripes ? `repeating-linear-gradient(90deg, ${color} 0 3px, transparent 3px 7px)` : undefined;
  const side = (f: number) => (stripes ? pattern : shade(color, f));
  return (
    <div onClick={onClick} onPointerDown={onPointerDown}
      style={{ position: "absolute", left: x, top: y, width: w, height: d, transformStyle: "preserve-3d", transform: `translateZ(${z}px)`, opacity: dim ? 0.45 : 1 }}>
      <div style={{ ...face, left: 0, top: d, width: w, height: h, transformOrigin: "top", transform: "rotateX(90deg)", background: side(0.78), boxShadow: sel }} />
      <div style={{ ...face, left: 0, top: -h, width: w, height: h, transformOrigin: "bottom", transform: "rotateX(-90deg)", background: side(0.86), boxShadow: sel }} />
      <div style={{ ...face, left: -h, top: 0, width: h, height: d, transformOrigin: "right", transform: "rotateY(90deg)", background: side(0.7), boxShadow: sel }} />
      <div style={{ ...face, left: w, top: 0, width: h, height: d, transformOrigin: "left", transform: "rotateY(-90deg)", background: side(0.92), boxShadow: sel }} />
      <div style={{ ...face, inset: 0, width: w, height: d, transform: `translateZ(${h}px)`, background: stripes ? pattern : color, boxShadow: selected ? "0 0 0 3px #2463eb inset" : undefined, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
        {top}
        {label && (
          <span style={{ transform: `rotate(${-rot}deg)`, fontSize: 10, fontWeight: 700, color: "#1d2939", whiteSpace: "nowrap", pointerEvents: "none", textShadow: "0 0 3px rgba(255,255,255,.9)" }}>{label}</span>
        )}
      </div>
      {marker && <Billboard x={w / 2} y={d / 2} z={h + 4} rot={rot} tilt={tilt}>{marker}</Billboard>}
    </div>
  );
}

// Prvek, který vždy stojí čelem k divákovi (značky problémů, jmenovky místností).
function Billboard({ x, y, z, rot, tilt, children }: { x: number; y: number; z: number; rot: number; tilt: number; children: ReactNode }) {
  return (
    <div style={{ position: "absolute", left: x, top: y, width: 0, height: 0, transformStyle: "preserve-3d", transform: `translateZ(${z}px) rotateZ(${-rot}deg) rotateX(${-tilt}deg)`, pointerEvents: "none" }}>
      <div style={{ position: "absolute", left: 0, bottom: 0, transform: "translateX(-50%)", whiteSpace: "nowrap" }}>{children}</div>
    </div>
  );
}

const Pin = ({ tone, text }: { tone: "red" | "amber" | "blue" | "green"; text: string }) => {
  const c = { red: "#d92d20", amber: "#dc8a07", blue: "#2463eb", green: "#16a34a" }[tone];
  return <span style={{ display: "inline-block", background: c, color: "#fff", fontSize: 11, fontWeight: 800, padding: "2px 7px", borderRadius: 10, boxShadow: "0 2px 6px rgba(0,0,0,.25)" }}>{text}</span>;
};

/* ---------- Hlavní komponenta ---------- */

export type StoreMapProps = {
  layout: StoreLayout; setLayout: (fn: (l: StoreLayout) => StoreLayout) => void;
  state: MapState; setState: (fn: (s: MapState) => MapState) => void;
  products: MapProduct[]; equipment: MapEquip[]; tasks: MapTask[];
  workers: MapWorker[]; // kdo je teď na směně
  day: number; hour: number; nowMin: number;
  nameOf: (id: string) => string;
  onRestock: (id: string) => void; onRestockMany: (ids: string[]) => void;
  onWriteOff: (id: string) => void;
  onService: (equipId: string) => void; onMartin: (equipId: string) => void;
  onOpenPage: (page: string) => void;
  setNotice: (text: string) => void;
  auto?: boolean; // lidé na směně sami řeší úkoly z mapy (Nastavení → Automatika)
  traffic?: number; // kolik je teď v prodejně zákazníků (1 = běžný provoz, 0 = zavřeno)
  queue?: { open: number; queue: number }; // otevřené pokladny a fronta (z Provozu)
  tags?: Record<string, string>; // zboží se špatnou nebo chybějící cenovkou (productId → co je špatně)
  onLabel?: (id: string) => void; // vytisknout a vyměnit cenovku
  promoDay?: boolean; // dnes je akční den (středa, neděle) – staví se akční ostrov
  bakeMess?: BakeMessPin[]; // nepořádek v pekárně (drobky, kleště, rozházené pečivo) – drží page.tsx
  onCleanBakery?: (ids?: string[]) => void; // poslat uklidit pekárnu (bez id = všechno)
  pallets?: PalletPins; // palety ze závozu a aptzas (drží page.tsx)
  newGoods?: MapProduct[]; // nové zboží po přestavbě, které ještě nemá místo v regálu (NOVÉ ZBOŽÍ 📦)
  waste?: { lis: number; bales: number; bio: number; vzp: number }; // lis na karton a odpad (drží page.tsx – Dokumenty)
  onBale?: () => void; // vylisovat balík kartonu
  saleIds?: string[]; // zboží ve slevovém regálu (Zboží → Slevy) – v běžném regálu se neukazuje
  saleTag?: Record<string, { text: string; bg: string; fg: string }>; // cedulka slevové kategorie u zboží
};
export type PalletPins = { cold: number; dry: number; apt: number; rack: number; moving: number }; // palety k rozvozu (kilka / sklad), aptzasy, položky v regálu aptzasu, právě se veze
export type BakeMessPin = { id: string; text: string; icon: string; tongs: boolean; hours: number };

type Sel = { type: "room" | "fixture" | "dirt"; id: string } | null;
type Drag = { kind: "pan"; sx: number; sy: number; px: number; py: number; moved: boolean }
  | { kind: "move"; what: "room" | "fixture"; id: string; gx: number; gy: number; moved: boolean } | null;

const BTN: CSSProperties = { border: "1px solid #d0d5dd", background: "#fff", color: "#344054", borderRadius: 8, padding: "6px 11px", font: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer" };
const BTN_PRI: CSSProperties = { ...BTN, background: "#2463eb", borderColor: "#2463eb", color: "#fff" };
const BTN_SM: CSSProperties = { ...BTN, padding: "3px 8px", fontSize: 12 };
const INPUT: CSSProperties = { border: "1px solid #d0d5dd", borderRadius: 7, padding: "5px 8px", font: "inherit", fontSize: 13, width: "100%", boxSizing: "border-box" };

export default function StoreMap(props: StoreMapProps) {
  const { layout, setLayout, state, setState, products, equipment, tasks, workers, day, hour } = props;
  const [build, setBuild] = useState(false);
  const [rot, setRot] = useState(-20);
  const [tilt, setTilt] = useState(55);
  const [zoom, setZoom] = useState(0.78);
  const [pan, setPan] = useState({ x: 0, y: 10 });
  const [sel, setSel] = useState<Sel>(null);
  // Realistický 3D pohled (WebGL). Stavěcí režim a počítače bez WebGL používají jednodušší pohled.
  const [real3d, setReal3d] = useState(() => { try { return localStorage.getItem("sms-map-3d") !== "0"; } catch { return true; } });
  const [gl3dFail, setGl3dFail] = useState(false);
  // Kvalita 3D: vysoká (stíny, odrazy) / rychlá (pro slabší počítače). Když vysoká nestíhá, přepne se sama.
  const [q3d, setQ3d] = useState<Q3D>(() => { try { const v = localStorage.getItem("sms-map-3d-q"); return v === "low" || v === "min" ? v : "high"; } catch { return "high"; } });
  const setQuality = (q: Q3D) => { setQ3d(q); try { localStorage.setItem("sms-map-3d-q", q); } catch { /* nic */ } };
  const show3d = real3d && !build && !gl3dFail;
  const toggle3d = () => setReal3d((v) => { try { localStorage.setItem("sms-map-3d", v ? "0" : "1"); } catch { /* nic */ } return !v; });
  const [now, setNow] = useState(() => Date.now() + devOffset());
  const viewRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(null);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now() + devOffset()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const W = Math.max(40, ...layout.rooms.map((r) => r.x + r.w), ...layout.fixtures.map((f) => f.x + f.w)) + 1;
  const D = Math.max(30, ...layout.rooms.map((r) => r.y + r.d), ...layout.fixtures.map((f) => f.y + f.d)) + 1;

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const assigned = useMemo(() => new Set(layout.fixtures.flatMap((f) => (f.dily ?? []).flatMap((x) => x.ids))), [layout]);
  const saleSet = useMemo(() => new Set(props.saleIds ?? []), [props.saleIds]);
  const productsOf = (f: MapFixture): MapProduct[] => {
    // Slevový regál: zboží ze slevových kategorií. Z běžných regálů se to zboží přesunulo, takže tam není.
    if (f.sale) return (props.saleIds ?? []).map((id) => byId.get(id)).filter((p): p is MapProduct => !!p);
    if (f.dily) return f.dily.flatMap((x) => x.ids).filter((id) => !saleSet.has(id)).map((id) => byId.get(id)).filter((p): p is MapProduct => !!p);
    const cats = FIX[f.kind].cats;
    return cats ? products.filter((p) => cats.includes(p.category) && !assigned.has(p.id) && !saleSet.has(p.id)) : [];
  };
  const equipOf = (f: MapFixture): MapEquip[] => {
    const ids = f.equipIds ?? FIX[f.kind].equip ?? [];
    return ids.map((id) => equipment.find((e) => e.id === id)).filter((e): e is MapEquip => !!e);
  };
  const busy = new Set([...tasks.map((t) => t.employeeId), ...state.jobs.map((j) => j.employeeId)]);
  const freeWorkers = workers.filter((w) => !busy.has(w.id));
  const taskOf = (pid: string) => tasks.find((t) => t.productId === pid);
  const jobOn = (target: string) => state.jobs.find((j) => j.target === target);
  const charging = state.jobs.some((j) => j.kind === "charge");
  const delivered = hour >= 6 && products.some((p) => p.warehouse > 0);
  const recvDue = delivered && state.recvDay < day && !state.jobs.some((j) => j.kind === "recv");

  /* --- souřadnice: obrazovka → podlaha (pravoúhlé promítání, takže jde přesně spočítat zpět) --- */
  const toFloor = (cx: number, cy: number) => {
    const el = viewRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    const sx = (cx - (r.left + r.width / 2 + pan.x)) / zoom;
    const sy = (cy - (r.top + r.height / 2 + pan.y)) / zoom;
    const a = (tilt * Math.PI) / 180, b = (rot * Math.PI) / 180;
    const X = sx, Y = sy / Math.cos(a);
    const lx = X * Math.cos(b) + Y * Math.sin(b);
    const ly = -X * Math.sin(b) + Y * Math.cos(b);
    return { x: (lx + (W * CELL) / 2) / CELL, y: (ly + (D * CELL) / 2) / CELL };
  };
  const snap = (v: number) => Math.round(v * 2) / 2;

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    // Zachycení ukazatele až při skutečném tažení – jinak by klik nedošel na regál, ale na celý pohled.
    if (!drag.current) drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, px: pan.x, py: pan.y, moved: false };
  };
  const startMove = (what: "room" | "fixture", id: string) => (e: React.PointerEvent) => {
    if (!build || e.button !== 0) return;
    const obj = what === "room" ? layout.rooms.find((r) => r.id === id) : layout.fixtures.find((f) => f.id === id);
    if (!obj) return;
    // Místnost jde táhnout jen když je vybraná – jinak by se při klikání na vybavení pořád posouvala podlaha.
    if (what === "room" && !(sel?.type === "room" && sel.id === id)) return;
    const p = toFloor(e.clientX, e.clientY);
    drag.current = { kind: "move", what, id, gx: p.x - obj.x, gy: p.y - obj.y, moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g) return;
    if (g.kind === "pan") {
      const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
      if (!g.moved && Math.hypot(dx, dy) < 4) return;
      if (!g.moved) viewRef.current?.setPointerCapture(e.pointerId);
      g.moved = true;
      setPan({ x: g.px + dx, y: g.py + dy });
    } else {
      const p = toFloor(e.clientX, e.clientY);
      const nx = Math.max(0, snap(p.x - g.gx)), ny = Math.max(0, snap(p.y - g.gy));
      if (!g.moved) viewRef.current?.setPointerCapture(e.pointerId);
      g.moved = true;
      setLayout((l) => g.what === "room"
        ? { ...l, rooms: l.rooms.map((r) => (r.id === g.id ? { ...r, x: nx, y: ny } : r)) }
        : { ...l, fixtures: l.fixtures.map((f) => (f.id === g.id ? { ...f, x: nx, y: ny } : f)) });
    }
  };
  const lastMoved = useRef(false);
  const onUp = () => {
    lastMoved.current = !!drag.current?.moved;
    drag.current = null;
  };
  const pick = (s: Sel) => () => { if (!lastMoved.current) setSel(s); };
  const onWheel = (e: React.WheelEvent) => setZoom((z) => clamp(z * (e.deltaY > 0 ? 0.9 : 1.1), 0.35, 2.2));

  /* --- stavění --- */
  const selFixture = sel?.type === "fixture" ? layout.fixtures.find((f) => f.id === sel.id) : undefined;
  const selRoom = sel?.type === "room" ? layout.rooms.find((r) => r.id === sel.id) : undefined;
  const patchFix = (id: string, p: Partial<MapFixture>) => setLayout((l) => ({ ...l, fixtures: l.fixtures.map((f) => (f.id === id ? { ...f, ...p } : f)) }));
  const patchRoom = (id: string, p: Partial<MapRoom>) => setLayout((l) => ({ ...l, rooms: l.rooms.map((r) => (r.id === id ? { ...r, ...p } : r)) }));
  const rotateSel = () => {
    if (selFixture) patchFix(selFixture.id, { w: selFixture.d, d: selFixture.w });
    else if (selRoom) patchRoom(selRoom.id, { w: selRoom.d, d: selRoom.w });
  };
  const deleteSel = () => {
    if (selFixture) setLayout((l) => ({ ...l, fixtures: l.fixtures.filter((f) => f.id !== selFixture.id) }));
    else if (selRoom) setLayout((l) => ({ ...l, rooms: l.rooms.filter((r) => r.id !== selRoom.id) }));
    setSel(null);
  };
  const spot = () => {
    const r = selRoom ?? layout.rooms.find((x) => x.kind === "plocha") ?? layout.rooms[0];
    return r ? { x: snap(r.x + r.w / 2 - 2), y: snap(r.y + r.d / 2 - 2) } : { x: 2, y: 2 };
  };
  const addFixture = (kind0: FixKind | "sleva") => {
    const p = spot();
    if (kind0 === "sleva") {
      const f = F(`f-sleva-${uid().slice(0, 8)}`, "regal", p.x, p.y, 4, 2, { name: "Slevový regál", sale: true, dily: [dil("Slevy", [])] });
      setLayout((l) => ({ ...l, fixtures: [...l.fixtures, f] }));
      setSel({ type: "fixture", id: f.id });
      return;
    }
    const kind = kind0;
    const n = layout.fixtures.filter((f) => f.kind === kind).length + 1;
    const f = F(`f-${uid().slice(0, 8)}`, kind, p.x, p.y, undefined, undefined,
      kind === "regal" ? { name: `Regál R${n}`, dily: [dil("Díl 1", []), dil("Díl 2", []), dil("Díl 3", [])] } : kind === "kasa" ? { name: `Pokladna č. ${n}` } : kind === "pec" ? { name: `Pec č. ${n}` } : {});
    setLayout((l) => ({ ...l, fixtures: [...l.fixtures, f] }));
    setSel({ type: "fixture", id: f.id });
  };
  const addRoom = (kind: RoomKind) => {
    const r = R(`r-${uid().slice(0, 8)}`, kind, snap(W + 1), 0, 8, 8);
    setLayout((l) => ({ ...l, rooms: [...l.rooms, r] }));
    setSel({ type: "room", id: r.id });
  };
  useEffect(() => {
    if (!build) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "r" || e.key === "R") rotateSel();
      if (e.key === "Delete") deleteSel();
      const step: Record<string, [number, number]> = { ArrowLeft: [-0.5, 0], ArrowRight: [0.5, 0], ArrowUp: [0, -0.5], ArrowDown: [0, 0.5] };
      const s = step[e.key];
      if (s && (selFixture || selRoom)) {
        e.preventDefault();
        if (selFixture) patchFix(selFixture.id, { x: Math.max(0, selFixture.x + s[0]), y: Math.max(0, selFixture.y + s[1]) });
        if (selRoom) patchRoom(selRoom.id, { x: Math.max(0, selRoom.x + s[0]), y: Math.max(0, selRoom.y + s[1]) });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* --- úkoly z mapy --- */
  const startJob = (kind: MapJobKind, target: string, employeeId: string, mins: number, tool?: "pucka" | "mop") => {
    const w = workers.find((x) => x.id === employeeId);
    setState((s) => ({ ...s, jobs: [...s.jobs, { id: uid(), kind, target, employeeId, startMs: Date.now() + devOffset(), durationMs: mins * MIN, tool, ...(kind === "sco" && w && !/attendant/i.test(w.position) ? { sub: true } : {}) }] }));
    if (w) props.setNotice(`${w.name} jde na to – hotovo za ${mins < 1 ? `${Math.round(mins * 60)} s` : `${mins} min`}.`);
  };
  const promoGoods = products.filter((p) => p.category === "Akční zboží" && p.shelf + p.warehouse > 0);
  const [islandOpen, setIslandOpen] = useState(false);
  const firstVykup = layout.fixtures.find((f) => f.kind === "vykup")?.id;
  // Pás na lahve od piva (v Tomře); když ho prodejna nemá, ukazuje se u výkupu.
  const beltId = layout.fixtures.find((f) => f.kind === "vykup" && /pás/i.test(f.name))?.id ?? firstVykup;
  const firstPaleta = layout.fixtures.find((f) => f.kind === "paleta")?.id;
  const puckaReady = layout.fixtures.some((f) => f.kind === "pucka") && state.battery >= 15 && state.water < 90 && !charging && !state.jobs.some((j) => j.tool === "pucka");

  /* --- značky nad vybavením --- */
  const markerInfo = (f: MapFixture): Mark3D | null => {
    if (f.sale) { const n = props.saleIds?.length ?? 0; return n ? ({ tone: "green", text: `% sleva ${n}` }) : null; }
    const eq = equipOf(f);
    if (eq.some((e) => e.broken)) return ({ tone: "red", text: eq.some((e) => e.broken && e.fixAt != null) ? "⚙ opravuje se" : "⚙ porucha" });
    if (f.kind === "sco" && state.sco.length) { const late = state.sco.some((x) => now - x.since > SCO_LIMIT * 1000); return ({ tone: late ? "red" : "amber", text: late ? `! ${state.sco.length} · přes 30 s` : `! ${state.sco.length}` }); }
    if (f.id === beltId && (state.beer ?? 0) >= 85) return ({ tone: (state.beer ?? 0) >= 100 ? "red" : "amber", text: "🍺 plný pás" });
    if (f.kind === "vykup" && f.id !== firstVykup) return null;
    if (f.kind === "vykup" && state.bottles >= 85) return ({ tone: state.bottles >= 100 ? "red" : "amber", text: state.bottles >= 100 ? "Plný vak" : `${Math.round(state.bottles)} %` });
    if (f.kind === "pucka") {
      if (charging) return ({ tone: "blue", text: "🔋 nabíjí" });
      if (state.battery < 15 || state.water >= 90) return ({ tone: "amber", text: state.battery < 15 ? "🔋 vybitá" : "plná voda" });
    }
    if (f.kind === "vozik" && (state.carts ?? 0) >= OUT_LIMIT.carts) return ({ tone: (state.carts ?? 0) >= 25 ? "red" : "amber", text: `🛒 venku ${state.carts}` });
    if (f.kind === "dvere" && (state.snow ?? 0) >= OUT_LIMIT.snow) return ({ tone: (state.snow ?? 0) >= 70 ? "red" : "amber", text: "❄ posypat vchod" });
    if (f.kind === "akce" && props.promoDay && state.island?.day !== day && promoGoods.length) return ({ tone: "amber", text: "🏷 postavit akci" });
    if (f.kind === "mriz" && recvDue) return ({ tone: "amber", text: "📦 přejímka" });
    if (f.kind === "lis" && props.waste) {
      const w = props.waste;
      if (w.lis >= 100) return ({ tone: "red", text: "📦 lis plný" });
      if (w.bales >= 6) return ({ tone: "amber", text: `balíky ${w.bales}` });
      return w.lis >= 75 ? ({ tone: "amber", text: `lis ${Math.round(w.lis)} %` }) : null;
    }
    const pp = props.pallets;
    if (f.kind === "chladbox") return pp && pp.cold ? ({ tone: "amber", text: `❄ ${pp.cold} ${pp.cold === 1 ? "paleta" : pp.cold < 5 ? "palety" : "palet"} k rozvozu` }) : null; // zásoby ve skladu – problémy se ukazují u chlazení na prodejně
    if (f.kind === "paleta" && pp && f.id === firstPaleta) {
      if (pp.dry) return ({ tone: hour >= 8 ? "red" : "amber", text: `📦 ${pp.dry} k rozvozu` });
      if (pp.apt) return ({ tone: "amber", text: `▣ aptzas ${pp.apt}` });
      if (pp.moving) return ({ tone: "blue", text: `↻ veze se ${pp.moving}` });
    }
    if (f.kind === "pecivo" && props.bakeMess?.length) {
      const bm = props.bakeMess;
      return { tone: bm.some((x) => x.tongs || x.hours >= 1) ? "red" : "amber", text: `🧹 ${bm.some((x) => x.tongs) ? "kleště na zemi" : "nepořádek"}${bm.length > 1 ? ` (${bm.length})` : ""}` };
    }
    // Teploty a chybějící zápisy se na mapě nehlásí – hlásí je Zebra (červená obrazovka).
    const list = productsOf(f);
    const busyHere = list.some((p) => taskOf(p.id));
    const l = worst(list, day);
    if (l === "expired" || l === "out") return ({ tone: "red", text: `! ${LVL[l].label}` });
    if (l === "low") return ({ tone: "amber", text: "Dochází" });
    if (props.tags && list.some((x) => props.tags![x.id])) return ({ tone: "amber", text: "🏷 cenovky" });
    if (busyHere) return ({ tone: "blue", text: "↻ doplňuje se" });
    return null;
  };

  const markerOf = (f: MapFixture): ReactNode => { const m = markerInfo(f); return m ? <Pin tone={m.tone} text={m.text} /> : null; };

  const roomZOf = (i: number) => i * 0.4;
  /* --- zákazníci: tečky, které chodí po prodejně, a fronty u pokladen --- */
  const walkPoints = useMemo(() => {
    const pts: { x: number; y: number; roomI: number }[] = [];
    layout.rooms.forEach((r, ri) => {
      if (r.kind !== "plocha") return;
      for (let x = r.x + 1; x < r.x + r.w - 0.5; x += 1.5) for (let y = r.y + 1; y < r.y + r.d - 0.5; y += 1.5) {
        if (layout.fixtures.some((f) => inside(x, y, f, 0.7))) continue;
        if (layout.rooms.some((o) => o.kind !== "plocha" && inside(x, y, o, 0.3))) continue;
        pts.push({ x, y, roomI: ri });
      }
    });
    return pts;
  }, [layout]);
  const shoppers = props.traffic && !build ? Math.round(clamp(props.traffic, 0, 2) * 10) : 0;
  const tills = layout.fixtures.filter((f) => f.kind === "kasa").sort((a, b) => a.x - b.x);
  const openTills = props.queue ? clamp(props.queue.open, 0, tills.length) : shoppers ? 1 : 0;
  const queueTotal = props.queue?.queue ?? 0;
  const hash = (a: number, b: number) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return Math.abs(h ^ (h >>> 16)); };
  const SHIRTS = ["#e76f51", "#2a9d8f", "#457b9d", "#e9c46a", "#8e7dbe", "#f4a261", "#6c757d", "#d62828"];
  const people: { key: string; x: number; y: number; z: number; color: string; slow: boolean }[] = [];
  if (walkPoints.length) {
    for (let i = 0; i < shoppers; i++) {
      const step = Math.floor((now / 1000 + i * 2.3) / 5);
      const pt = walkPoints[hash(i + 1, step) % walkPoints.length];
      people.push({ key: `c${i}`, x: pt.x, y: pt.y, z: roomZOf(pt.roomI), color: SHIRTS[i % SHIRTS.length], slow: false });
    }
  }
  tills.slice(0, openTills).forEach((t, ti) => {
    const n = Math.min(5, Math.floor(queueTotal / openTills) + (ti < queueTotal % openTills ? 1 : 0));
    for (let j = 0; j < n; j++) people.push({ key: `q${ti}-${j}`, x: t.x + t.w / 2, y: t.y - 0.8 - j * 1.1, z: 1, color: SHIRTS[(ti * 3 + j) % SHIRTS.length], slow: true });
  });

  /* --- vykreslení scény --- */
  const roomZ = (i: number) => i * 0.4;
  const scene = (
    <div style={{ position: "absolute", left: `calc(50% + ${pan.x}px)`, top: `calc(50% + ${pan.y}px)`, width: 0, height: 0, transform: `scale(${zoom})`, transformStyle: "preserve-3d" }}>
      <div style={{
        position: "absolute", left: (-W * CELL) / 2, top: (-D * CELL) / 2, width: W * CELL, height: D * CELL,
        transform: `rotateX(${tilt}deg) rotateZ(${rot}deg)`, transformStyle: "preserve-3d",
        background: build ? `repeating-linear-gradient(0deg, rgba(36,99,235,.10) 0 1px, transparent 1px ${CELL}px), repeating-linear-gradient(90deg, rgba(36,99,235,.10) 0 1px, transparent 1px ${CELL}px), #f7f9fc` : "#e9edf2",
        boxShadow: "0 0 0 1px #cfd6df",
      }}>
        {layout.rooms.map((r, i) => {
          const info = ROOM_INFO[r.kind];
          const selected = sel?.type === "room" && sel.id === r.id;
          const matHere = r.kind === "vestibul" && state.mat >= 70;
          return (
            <div key={r.id} onClick={pick({ type: "room", id: r.id })} onPointerDown={startMove("room", r.id)}
              style={{
                position: "absolute", left: r.x * CELL, top: r.y * CELL, width: r.w * CELL, height: r.d * CELL, transformStyle: "preserve-3d",
                transform: `translateZ(${roomZ(i)}px)`, background: info.color, cursor: build && selected ? "move" : "pointer",
                outline: selected ? "3px solid #2463eb" : info.wall ? "2px solid #8a94a3" : "1px dashed #8a94a3", outlineOffset: -1,
              }}>
              {info.wall && <Walls w={r.w * CELL} d={r.d * CELL} />}
              <Billboard x={(r.w * CELL) / 2} y={r.kind === "plocha" ? CELL * 2 : (r.d * CELL) / 2} z={r.kind === "plocha" ? 60 : 44} rot={rot} tilt={tilt}>
                <span style={{ display: "inline-flex", gap: 6, alignItems: "center", background: "rgba(255,255,255,.92)", border: "1px solid #d0d5dd", borderRadius: 6, padding: "1px 7px", fontSize: 11, fontWeight: 700, color: "#344054" }}>
                  {r.name}{matHere && <Pin tone="amber" text="mokrá rohož" />}
                </span>
              </Billboard>
            </div>
          );
        })}
        {state.dirt.map((d) => {
          const room = layout.rooms.findIndex((r) => r.id === d.roomId);
          const job = jobOn(d.id);
          const selected = sel?.type === "dirt" && sel.id === d.id;
          return (
            <div key={d.id} onClick={pick({ type: "dirt", id: d.id })}
              style={{
                position: "absolute", left: d.x * CELL - 18, top: d.y * CELL - 12, width: 36, height: 24, borderRadius: "50%", transformStyle: "preserve-3d",
                transform: `translateZ(${roomZ(Math.max(0, room)) + 1}px)`, cursor: "pointer",
              }}>
              {/* barva zvlášť – průhlednost na rodiči by „zplacatila“ 3D značku nad skvrnou */}
              <div style={{ position: "absolute", inset: 0, borderRadius: "50%", background: DIRT_INFO[d.kind].color, opacity: 0.85, outline: selected ? "3px solid #2463eb" : undefined }} />
              <Billboard x={18} y={12} z={6} rot={rot} tilt={tilt}><Pin tone={job ? "blue" : d.kind === "rozbité" || d.kind === "rozlité" ? "red" : "amber"} text={job ? `${props.nameOf(job.employeeId).split(" ")[0]} uklízí` : d.kind === "bláto" ? "bláto" : d.kind === "obaly" ? "obaly" : d.kind === "rozbité" ? "rozbité" : "rozlité"} /></Billboard>
            </div>
          );
        })}
        {people.map((c) => (
          <div key={c.key} style={{ position: "absolute", left: c.x * CELL, top: c.y * CELL, width: 0, height: 0, transformStyle: "preserve-3d", transition: c.slow ? "top 1.5s ease" : "left 4.8s linear, top 4.8s linear", pointerEvents: "none" }}>
            <Box x={-4} y={-4} w={8} d={8} h={15} z={c.z + 0.6} color={c.color} rot={rot} tilt={tilt} />
            <Box x={-3} y={-3} w={6} d={6} h={6} z={c.z + 15.6} color="#f1c9a5" rot={rot} tilt={tilt} />
          </div>
        ))}
        {layout.fixtures.map((f) => {
          const def = FIX[f.kind];
          if (f.kind === "kamion" && !build && !(hour >= 5 && hour < 8)) return null;
          const selected = sel?.type === "fixture" && sel.id === f.id;
          const roomI = layout.rooms.reduce((best, r, i) => (inside(f.x + f.w / 2, f.y + f.d / 2, r) ? i : best), 0);
          const parts = f.dily?.length ?? 0;
          return (
            <Box key={f.id} x={f.x * CELL} y={f.y * CELL} w={f.w * CELL} d={f.d * CELL} h={def.h} z={roomZ(roomI) + 0.6} color={def.color}
              rot={rot} tilt={tilt} selected={selected} stripes={f.kind === "mriz"} dim={f.kind === "kamion" && build}
              label={f.w * CELL >= 30 || f.d * CELL >= 60 ? shortName(f) : undefined}
              top={parts > 1 ? <Splits n={parts} vertical={f.d >= f.w} /> : undefined}
              onClick={pick({ type: "fixture", id: f.id })} onPointerDown={startMove("fixture", f.id)}
              marker={build ? undefined : markerOf(f)} />
          );
        })}
      </div>
    </div>
  );

  /* --- panel vpravo --- */
  const panel = build ? (
    <BuildPanel layout={layout} sel={sel} selFixture={selFixture} selRoom={selRoom} products={products} assigned={assigned} newGoods={props.newGoods ?? []} onPickFixture={(id) => setSel({ type: "fixture", id })}
      patchFix={patchFix} patchRoom={patchRoom} onRotate={rotateSel} onDelete={deleteSel} onAddFixture={addFixture} onAddRoom={addRoom}
      onReset={() => { if (window.confirm("Vrátit rozložení prodejny do výchozího stavu podle náčrtu?")) { setLayout(() => defaultLayout()); setSel(null); } }} />
  ) : (
    <InfoPanel {...props} sel={sel} setSel={setSel} productsOf={productsOf} equipOf={equipOf} freeWorkers={freeWorkers}
      now={now} taskOf={taskOf} jobOn={jobOn} startJob={startJob} puckaReady={puckaReady} charging={charging} recvDue={recvDue}
      promoGoods={promoGoods} openIsland={() => setIslandOpen(true)} />
  );

  const dirtN = state.dirt.length;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <div style={{ display: "inline-flex", border: "1px solid #d0d5dd", borderRadius: 9, overflow: "hidden" }}>
          {([["Prohlížení", false], ["Stavěcí režim", true]] as const).map(([t, b]) => (
            <button key={t} onClick={() => { setBuild(b); setSel(null); }} style={{ ...BTN, border: 0, borderRadius: 0, background: build === b ? "#2463eb" : "#fff", color: build === b ? "#fff" : "#344054" }}>{t}</button>
          ))}
        </div>
        <button style={BTN} onClick={() => setRot((r) => r - 45)} title="Otočit pohled (Q)">⟲</button>
        <button style={BTN} onClick={() => setRot((r) => r + 45)} title="Otočit pohled (E)">⟳</button>
        <button style={BTN} onClick={() => setZoom((z) => clamp(z * 1.15, 0.35, 2.2))}>＋</button>
        <button style={BTN} onClick={() => setZoom((z) => clamp(z / 1.15, 0.35, 2.2))}>－</button>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#475467" }}>
          Náklon <input type="range" min={20} max={80} value={tilt} onChange={(e) => setTilt(Number(e.target.value))} style={{ width: 90 }} />
        </label>
        <button style={BTN} onClick={() => { setRot(-20); setTilt(55); setZoom(0.78); setPan({ x: 0, y: 10 }); }}>Výchozí pohled</button>
        {!build && !gl3dFail && <button style={real3d ? BTN_PRI : BTN} onClick={toggle3d} title="Realistický 3D pohled se světly, stíny a zbožím v regálech">{real3d ? "🎥 3D realistické" : "▦ Jednoduchý pohled"}</button>}
        {show3d && <button style={BTN} onClick={() => setQuality(q3d === "high" ? "low" : q3d === "low" ? "min" : "high")} title="Vysoká = stíny a odrazy · Střední = bez stínů · Úsporná = pro slabší počítače">{q3d === "high" ? "Kvalita: vysoká" : q3d === "low" ? "Kvalita: střední" : "Kvalita: úsporná"}</button>}
        <div style={{ flex: 1 }} />
        {(props.newGoods?.length ?? 0) > 0 && (
          <button onClick={() => { setBuild(true); setSel(null); }} title="Otevře stavěcí režim – vyber regál a rozlož nové zboží do dílů"
            style={{ ...BTN, background: "#fff6d6", borderColor: "#fedf89", color: "#a15c07", fontWeight: 800 }}>📦 Nové zboží čeká na regál: {props.newGoods!.length}</button>
        )}
        <Chip tone="green" text={shoppers ? `Zákazníci: ${shoppers}${queueTotal ? ` · fronta ${queueTotal}` : ""}` : "Zavřeno – bez zákazníků"} />
        <Chip tone={props.auto ? "green" : "amber"} text={props.auto ? "Automatika: lidé řeší sami" : "Automatika vypnutá"} />
        <Chip tone={dirtN >= 4 ? "red" : dirtN ? "amber" : "green"} text={dirtN ? `Špína na podlaze: ${dirtN}` : "Podlaha čistá"} />
        {(props.bakeMess?.length ?? 0) > 0 && <Chip tone={props.bakeMess!.some((x) => x.tongs || x.hours >= 1) ? "red" : "amber"} text={`Pekárna: ${props.bakeMess!.length}× nepořádek`} />}
        <Chip tone={state.battery < 15 ? "red" : "green"} text={`Pucka ${Math.round(state.battery)} %${charging ? " ⚡" : ""}`} />
        <Chip tone={state.bottles >= 100 ? "red" : state.bottles >= 85 ? "amber" : "green"} text={`Výkup ${Math.round(state.bottles)} %`} />
        {state.sco.length > 0 && <Chip tone="amber" text={`Samoobsluha: ${state.sco.length}`} />}
        {(state.carts ?? 0) >= OUT_LIMIT.carts && <Chip tone={(state.carts ?? 0) >= 25 ? "red" : "amber"} text={`Vozíky venku: ${state.carts}`} />}
        {(state.snow ?? 0) >= OUT_LIMIT.snow && <Chip tone={(state.snow ?? 0) >= 70 ? "red" : "amber"} text="❄ Neposypaný vchod" />}
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "stretch", flexWrap: "wrap" }}>
        {show3d ? (
          <div style={{ position: "relative", flex: "1 1 560px", minWidth: 320, height: 640, overflow: "hidden", borderRadius: 12, border: "1px solid #d5dce5", background: "#cfe3f5", userSelect: "none" }}>
            <Store3D key={q3d} quality={q3d} onSlow={() => { const nq: Q3D = q3d === "high" ? "low" : "min"; setQuality(nq); props.setNotice(`3D mapa se na tomhle počítači sekala – kvalita snížena na ${nq === "low" ? "střední" : "úspornou"}. Změnit jde tlačítkem Kvalita v liště.`); }}
              pinKey={layout.fixtures.map((f) => { const m = markerInfo(f); return m ? `${m.tone}${m.text}` : ""; }).join("|")}
              layout={layout} state={state} products={products} equipment={equipment} day={day} hour={hour}
              productsOf={productsOf} markerInfo={markerInfo} sel={sel} onPick={(s2) => setSel(s2)}
              rot={rot} tilt={tilt} zoom={zoom} pan={pan} setRot={setRot} setTilt={setTilt} setZoom={setZoom} setPan={setPan}
              walkPoints={walkPoints} shoppers={shoppers} openTills={openTills} queueTotal={queueTotal}
              onFail={() => { setGl3dFail(true); props.setNotice("3D zobrazení tady nejde spustit (prohlížeč nepodporuje WebGL) – mapa jede v jednoduchém pohledu."); }} />
            <div style={{ position: "absolute", left: 10, bottom: 8, fontSize: 11, color: "#344054", background: "rgba(255,255,255,.88)", padding: "3px 8px", borderRadius: 6, pointerEvents: "none", zIndex: 4 }}>
              Táhni = otáčet · pravé tlačítko nebo Shift = posun · kolečko = zoom · klikni na regál, místnost nebo špínu
            </div>
          </div>
        ) : (
        <div ref={viewRef} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel}
          onKeyDown={(e) => { if (e.key === "q") setRot((r) => r - 45); if (e.key === "e") setRot((r) => r + 45); }} tabIndex={0}
          style={{ position: "relative", flex: "1 1 560px", minWidth: 320, height: 640, overflow: "hidden", borderRadius: 12, border: "1px solid #d5dce5",
            background: "linear-gradient(#f8fafc, #eef2f6)", cursor: drag.current?.kind === "pan" ? "grabbing" : "grab", touchAction: "none", userSelect: "none", outline: "none" }}>
          {scene}
          <div style={{ position: "absolute", left: 10, bottom: 8, fontSize: 11, color: "#667085", background: "rgba(255,255,255,.85)", padding: "3px 8px", borderRadius: 6, pointerEvents: "none" }}>
            {build ? "Táhni vybavení myší · vybranou místnost taky · R = otočit · Delete = smazat · šipky = posun" : "Klikni na část prodejny · táhni = posun pohledu · kolečko = zoom · Q/E = otočit"}
          </div>
        </div>
        )}
        <div style={{ flex: "0 0 340px", maxWidth: "100%", height: 640, overflowY: "auto", border: "1px solid #d5dce5", borderRadius: 12, background: "#fff", padding: 14, boxSizing: "border-box" }}>
          {panel}
        </div>
      </div>
      {islandOpen && (
        <IslandBuilder products={promoGoods} island={state.island} day={day}
          onClose={() => setIslandOpen(false)}
          onSave={(slots) => {
            const r = islandScore(slots, promoGoods);
            setState((s) => ({ ...s, island: { day, slots, score: r.score, by: "me", notes: r.notes } }));
            return r;
          }} />
      )}
    </div>
  );
}

const shortName = (f: MapFixture) => (f.kind === "regal" ? f.name.replace(/^Regál\s*/, "") || "Regál" : f.kind === "kasa" ? f.name.replace(/^Pokladna č\.\s*/, "P") : f.name);

function Splits({ n, vertical }: { n: number; vertical: boolean }) {
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: vertical ? "column" : "row", pointerEvents: "none" }}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} style={{ flex: 1, borderTop: vertical && i ? "2px solid rgba(0,0,0,.25)" : undefined, borderLeft: !vertical && i ? "2px solid rgba(0,0,0,.25)" : undefined }} />
      ))}
    </div>
  );
}

function Walls({ w, d }: { w: number; d: number }) {
  const h = 16;
  const wall: CSSProperties = { position: "absolute", background: "rgba(120,132,148,.35)", pointerEvents: "none" };
  return (
    <>
      <div style={{ ...wall, left: 0, top: -h, width: w, height: h, transformOrigin: "bottom", transform: "rotateX(-90deg)" }} />
      <div style={{ ...wall, left: 0, top: d, width: w, height: h, transformOrigin: "top", transform: "rotateX(90deg)" }} />
      <div style={{ ...wall, left: -h, top: 0, width: h, height: d, transformOrigin: "right", transform: "rotateY(90deg)" }} />
      <div style={{ ...wall, left: w, top: 0, width: h, height: d, transformOrigin: "left", transform: "rotateY(-90deg)" }} />
    </>
  );
}

function Chip({ tone, text }: { tone: "red" | "amber" | "green"; text: string }) {
  const c = { red: ["#feeceb", "#b42318"], amber: ["#fff6d6", "#a15c07"], green: ["#e8f7ed", "#16743a"] }[tone];
  return <span style={{ background: c[0], color: c[1], fontSize: 12, fontWeight: 700, padding: "4px 10px", borderRadius: 20, whiteSpace: "nowrap" }}>{text}</span>;
}

/* ---------- Panel: informace a úkoly ---------- */

type InfoProps = StoreMapProps & {
  sel: Sel; setSel: (s: Sel) => void;
  productsOf: (f: MapFixture) => MapProduct[]; equipOf: (f: MapFixture) => MapEquip[];
  freeWorkers: MapWorker[]; now: number;
  taskOf: (pid: string) => MapTask | undefined; jobOn: (target: string) => MapJob | undefined;
  startJob: (kind: MapJobKind, target: string, employeeId: string, mins: number, tool?: "pucka" | "mop") => void;
  puckaReady: boolean; charging: boolean; recvDue: boolean;
  promoGoods: MapProduct[]; openIsland: () => void;
};

function H({ title, sub }: { title: string; sub?: string }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <h3 style={{ margin: 0, fontSize: 17, color: "#101828" }}>{title}</h3>
      {sub && <p style={{ margin: "3px 0 0", fontSize: 12.5, color: "#667085" }}>{sub}</p>}
    </div>
  );
}
const Sect = ({ title, children }: { title: string; children: ReactNode }) => (
  <div style={{ marginTop: 12 }}>
    <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", letterSpacing: ".04em", textTransform: "uppercase", marginBottom: 6 }}>{title}</div>
    {children}
  </div>
);
const Note = ({ children }: { children: ReactNode }) => <p style={{ margin: "6px 0", fontSize: 12.5, color: "#667085" }}>{children}</p>;

function Progress({ job, now, label }: { job: MapJob | MapTask; now: number; label: string }) {
  const start = job.startMs ?? now, dur = job.durationMs ?? 1;
  const pct = clamp(((now - start) / dur) * 100, 0, 100);
  return (
    <div style={{ fontSize: 12, color: "#1a3a8a", marginTop: 4 }}>
      {label} · zbývá {mmss(start + dur - now)}
      <div style={{ height: 5, background: "#e4e7ec", borderRadius: 3, marginTop: 3 }}><div style={{ width: `${pct}%`, height: 5, background: "#2463eb", borderRadius: 3 }} /></div>
    </div>
  );
}

function WorkerPick({ workers, prefer, onGo, label }: { workers: MapWorker[]; prefer?: (w: MapWorker) => boolean; onGo: (id: string) => void; label: string }) {
  const sorted = [...workers].sort((a, b) => Number(!!prefer?.(b)) - Number(!!prefer?.(a)));
  const [id, setId] = useState("");
  const chosen = sorted.find((w) => w.id === id) ?? sorted[0];
  if (!sorted.length) return <Note>Na směně teď není nikdo volný.</Note>;
  return (
    <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
      <select value={chosen?.id ?? ""} onChange={(e) => setId(e.target.value)} style={{ ...INPUT, flex: 1 }}>
        {sorted.map((w) => <option key={w.id} value={w.id}>{w.name} – {w.position}</option>)}
      </select>
      <button style={BTN_PRI} onClick={() => chosen && onGo(chosen.id)}>{label}</button>
    </div>
  );
}

function ProductList({ list, p }: { list: MapProduct[]; p: InfoProps }) {
  if (!list.length) return <Note>Žádné zboží tu zatím není. Přiřadíš ho ve stavěcím režimu.</Note>;
  const sorted = [...list].sort((a, b) => LVL[lvlOf(b, p.day)].rank - LVL[lvlOf(a, p.day)].rank || a.name.localeCompare(b.name, "cs"));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {sorted.map((x) => {
        const l = lvlOf(x, p.day), t = p.taskOf(x.id);
        return (
          <div key={x.id} style={{ border: "1px solid #eaecf0", borderRadius: 8, padding: "6px 8px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "center" }}>
              <strong style={{ fontSize: 13, color: "#101828" }}>{x.name}{x.novinka != null && p.day - x.novinka <= 14 && <span style={{ marginLeft: 6, background: "#fef0c7", color: "#a15c07", fontSize: 10.5, fontWeight: 800, padding: "1px 6px", borderRadius: 10 }}>🆕 NOVINKA</span>}</strong>
              <span style={{ background: LVL[l].bg, color: LVL[l].fg, fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 20, whiteSpace: "nowrap" }}>{LVL[l].label}</span>
            </div>
            <div style={{ fontSize: 12, color: "#475467", marginTop: 2 }}>
              Regál {x.shelf}/{x.max} ks · sklad {x.warehouse} ks{x.ordered > 0 ? ` · na cestě ${x.ordered}` : ""}
            </div>
            {p.tags?.[x.id] && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, fontSize: 12, color: "#b42318" }}>
                🏷 {p.tags[x.id]}
                {p.onLabel && <button style={{ ...BTN_SM, padding: "1px 7px" }} onClick={() => p.onLabel!(x.id)}>Vyměnit cenovku</button>}
              </div>
            )}
            {t ? <Progress job={t} now={p.now} label={`${p.nameOf(t.employeeId)} doplňuje`} /> : (
              <div style={{ display: "flex", gap: 6, marginTop: 5, flexWrap: "wrap" }}>
                {x.shelf < x.max && x.warehouse > 0 && <button style={BTN_SM} onClick={() => p.onRestock(x.id)}>{x.category === "Pečivo" ? "Upéct" : "Doplnit"}</button>}
                {x.shelf < x.max && x.warehouse === 0 && <span style={{ fontSize: 12, color: "#b42318" }}>Ve skladu nic není – objednej v Zásobách.</span>}
                {l === "expired" && <button style={BTN_SM} onClick={() => p.onWriteOff(x.id)}>Odepsat prošlé</button>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function EquipBox({ list, p }: { list: MapEquip[]; p: InfoProps }) {
  if (!list.length) return null;
  return (
    <Sect title="Zařízení">
      {list.map((e) => (
        <div key={e.id} style={{ border: `1px solid ${e.broken ? "#fda29b" : "#eaecf0"}`, background: e.broken ? "#fff5f4" : "#fff", borderRadius: 8, padding: "6px 8px", marginBottom: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
            <strong>{e.name}</strong><span style={{ color: e.broken ? "#b42318" : "#16743a", fontWeight: 700 }}>{e.broken ? "Porucha" : "Funguje"}</span>
          </div>
          {e.broken && <div style={{ fontSize: 12, color: "#475467", marginTop: 2 }}>{e.fault ?? "Nefunguje"}{e.fixBy ? ` · opravuje ${e.fixBy}` : ""}</div>}
          {e.broken && e.fixAt == null && (
            <div style={{ display: "flex", gap: 6, marginTop: 5 }}>
              <button style={BTN_SM} onClick={() => p.onMartin(e.id)}>Poslat Martina</button>
              <button style={BTN_SM} onClick={() => p.onService(e.id)}>Zavolat servis</button>
            </div>
          )}
        </div>
      ))}
    </Sect>
  );
}

function InfoPanel(p: InfoProps) {
  const { sel, layout, state, day } = p;
  if (!sel) return <Overview p={p} />;
  const back = <button style={{ ...BTN_SM, marginBottom: 10 }} onClick={() => p.setSel(null)}>← Celá prodejna</button>;

  if (sel.type === "dirt") {
    const d = state.dirt.find((x) => x.id === sel.id);
    if (!d) return <>{back}<Note>Tohle místo už je uklizené.</Note></>;
    const info = DIRT_INFO[d.kind], job = p.jobOn(d.id);
    return (
      <>
        {back}
        <H title={info.label} sub={`Na zemi od ${new Date(d.since).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}. Mokrá nebo špinavá podlaha = riziko úrazu a problém při kontrole.`} />
        {job ? <Progress job={job} now={p.now} label={`${p.nameOf(job.employeeId)} uklízí (${job.tool === "pucka" ? "pucka" : "mop"})`} /> : (
          <>
            <Sect title="Vytřít puckou">
              {p.puckaReady
                ? <WorkerPick workers={p.freeWorkers} prefer={d.kind === "obaly" ? (w) => !w.cash : isBakerPos} label="Poslat" onGo={(id) => p.startJob("clean", d.id, id, info.mins, "pucka")} />
                : <Note>Pucka teď nejde použít ({p.charging ? "nabíjí se" : state.battery < 15 ? "vybitá baterie" : state.water >= 90 ? "plná špinavá voda" : "někdo s ní už jezdí"}). Najdeš ji v Tomře.</Note>}
            </Sect>
            <Sect title="Vytřít mopem (pomaleji)">
              <WorkerPick workers={p.freeWorkers} prefer={d.kind === "obaly" ? (w) => !w.cash : isBakerPos} label="Poslat" onGo={(id) => p.startJob("clean", d.id, id, info.mins * 2, "mop")} />
            </Sect>
          </>
        )}
      </>
    );
  }

  if (sel.type === "room") {
    const r = layout.rooms.find((x) => x.id === sel.id);
    if (!r) return back;
    return <>{back}<RoomPanel r={r} p={p} /></>;
  }

  const f = layout.fixtures.find((x) => x.id === sel.id);
  if (!f) return back;
  const eq = p.equipOf(f);
  const list = p.productsOf(f);
  const low = list.filter((x) => x.warehouse > 0 && x.shelf < x.max && (x.shelf <= Math.ceil(x.min * 1.5) || lvlOf(x, day) === "expired") && !p.taskOf(x.id));

  if (f.sale) {
    return (
      <>
        {back}
        <H title={f.name} sub="Slevový regál – zboží ze slevových kategorií (Zboží → Slevy). Přidat se dá ze seznamu nebo přes Zebru." />
        {list.length ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {list.map((x) => {
              const t = p.saleTag?.[x.id];
              return (
                <div key={x.id} style={{ border: "1px solid #eaecf0", borderRadius: 8, padding: "6px 8px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "center" }}>
                    <strong style={{ fontSize: 13 }}>{x.name}</strong>
                    {t && <span style={{ background: t.bg, color: t.fg, fontSize: 11, fontWeight: 800, padding: "2px 7px", borderRadius: 5, whiteSpace: "nowrap" }}>{t.text}</span>}
                  </div>
                  <div style={{ fontSize: 12, color: "#475467", marginTop: 2 }}>{x.shelf} ks · {kc(x.price * (1 - (x.discount ? (x.discountPct ?? 0) / 100 : 0)))} místo {kc(x.price)}</div>
                </div>
              );
            })}
          </div>
        ) : <Note>Regál je prázdný. Zboží sem dáš v Zboží → Slevy, nebo přes Zebru.</Note>}
        <button style={{ ...BTN_SM, marginTop: 10 }} onClick={() => p.onOpenPage("Slevy")}>Otevřít Slevy</button>
      </>
    );
  }

  if (f.kind === "regal" && f.dily) {
    return (
      <>
        {back}
        <H title={f.name} sub={`${f.dily.length} díly · klikni na zboží a pošli někoho doplnit`} />
        {f.dily.map((dl, i) => {
          const items = dl.ids.map((id) => list.find((x) => x.id === id)).filter((x): x is MapProduct => !!x);
          const l = worst(items, day);
          const lowHere = items.filter((x) => low.includes(x));
          return (
            <Sect key={i} title={`${i + 1}. díl – ${dl.label}`}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                <span style={{ background: LVL[l].bg, color: LVL[l].fg, fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 20 }}>{items.length ? LVL[l].label : "Prázdný díl"}</span>
                {lowHere.length > 0 && <button style={BTN_SM} onClick={() => p.onRestockMany(lowHere.map((x) => x.id))}>Doplnit, co dochází ({lowHere.length})</button>}
              </div>
              <ProductList list={items} p={p} />
            </Sect>
          );
        })}
      </>
    );
  }

  const intro: Partial<Record<FixKind, string>> = {
    mopro: "Chlazené mléčné výrobky podél stěny. Hlídej teplotu a data spotřeby.",
    maso: "Chlazený pult s masem a uzeninami.",
    oz: "Ovoce a zelenina hned za vchodem. Ráno kontrola čerstvosti, horší kusy jdou do tašek.",
    pecivo: "Regál s pečivem z pekárny – co dojde, peče se v pekárně (poslední pečení v 19:00, pak se jen doprodává). Rohlíky vozí pekař hotové.",
    mrazak: "Mrazák pro TIKO a mražené pečivo. Při poruše hrozí velký odpis.",
    chladbox: "Chladicí box ve skladu – zásoby MOPRA a masa.",
    akce: "Akční zboží ze středy a neděle. Staví se po zavíračce.",
    pec: "Pec v pekárně – 4 druhy pečiva najednou. Každá další pec přidá 4 místa; když se jedna porouchá, peče se dál v ostatních.",
    kasa: "Pokladna. Fronty a uzávěrku řešíš v Provozu.",
  };
  return (
    <>
      {back}
      <H title={f.name} sub={intro[f.kind]} />
      <EquipBox list={eq} p={p} />
      {HACCP_UNITS.some((u) => u.fix === f.kind) && <HaccpPanel unit={HACCP_UNITS.find((u) => u.fix === f.kind)!} p={p} />}
      {f.kind === "akce" && <IslandPanel p={p} />}
      {f.kind === "sco" && <ScoPanel p={p} />}
      {f.kind === "vykup" && <BottlesPanel p={p} />}
      {f.kind === "pucka" && <PuckaPanel p={p} />}
      {f.kind === "mop" && <Note>Mop, kbelík, cedule „Pozor mokrá podlaha“ a úklidové prostředky. Mopem se dá vytírat, i když je pucka vybitá – jen to trvá dvakrát déle.</Note>}
      {f.kind === "mriz" && <RecvPanel p={p} />}
      {(f.kind === "paleta" || f.kind === "chladbox") && p.pallets && (
        <Sect title="Palety a aptzas">
          <div style={{ fontSize: 13, color: "#344054" }}>
            K rozvozu: <strong>{p.pallets.cold + p.pallets.dry}</strong> ({p.pallets.cold} v kilce, {p.pallets.dry} ve skladu) · právě se veze {p.pallets.moving} · aptzas {p.pallets.apt} · regál aptzasu {p.pallets.rack} položek
          </div>
          <button style={{ ...BTN_SM, marginTop: 8 }} onClick={() => p.onOpenPage("Zásoby a zboží")}>Palety a aptzas</button>
        </Sect>
      )}
      {f.kind === "lis" && <LisPanel p={p} />}
      {f.kind === "kamion" && <Note>Kamion stojí u rampy mezi 5:00 a 8:00, když přiváží ranní závoz.</Note>}
      {f.kind === "kasa" && <button style={{ ...BTN, marginTop: 8 }} onClick={() => p.onOpenPage("Provoz")}>Otevřít Pokladny a fronty</button>}
      {f.kind === "pec" && <BakePanel p={p} />}
      {(f.kind === "pecivo" || f.kind === "pec") && <BakeMessPanel p={p} />}
      {f.kind === "dvere" && <MatPanel p={p} />}
      {(f.kind === "dvere" || f.kind === "vozik") && <OutdoorPanel p={p} />}
      {(f.kind === "trezor" || f.kind === "stul" || f.kind === "tiskarna") && layout.rooms.some((r) => r.kind === "kancelar" && inside(f.x + f.w / 2, f.y + f.d / 2, r)) && (
        <Sect title="Kancelář">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {[["Docházka", "Plán směn"], ["E-maily", "Komunikace"], ["Reporty", "Reporty"], ["Uzávěrka měsíce", "Uzávěrka měsíce"]].map(([t, pg]) => (
              <button key={pg} style={BTN_SM} onClick={() => p.onOpenPage(pg)}>{t}</button>
            ))}
          </div>
        </Sect>
      )}
      {list.length > 0 && (
        <Sect title="Zboží">
          {low.length > 0 && <button style={{ ...BTN_SM, marginBottom: 8 }} onClick={() => p.onRestockMany(low.map((x) => x.id))}>Doplnit vše, co dochází ({low.length})</button>}
          <ProductList list={list} p={p} />
        </Sect>
      )}
    </>
  );
}

function Overview({ p }: { p: InfoProps }) {
  const { state, layout, day } = p;
  const probs: { text: string; tone: "red" | "amber"; go: () => void }[] = [];
  layout.fixtures.forEach((f) => {
    if (f.kind === "chladbox") return;
    const eq = p.equipOf(f).filter((e) => e.broken);
    if (eq.length) probs.push({ text: `${f.name}: ${eq.map((e) => e.fault ?? "porucha").join(", ")}`, tone: "red", go: () => p.setSel({ type: "fixture", id: f.id }) });
    const list = p.productsOf(f);
    const bad = list.filter((x) => ["expired", "out"].includes(lvlOf(x, day)));
    const low = list.filter((x) => lvlOf(x, day) === "low");
    if (bad.length) probs.push({ text: `${f.name}: ${bad.length}× ${bad.some((x) => lvlOf(x, day) === "expired") ? "prošlé / došlo" : "došlo"} (${bad.slice(0, 2).map((x) => x.name).join(", ")}${bad.length > 2 ? "…" : ""})`, tone: "red", go: () => p.setSel({ type: "fixture", id: f.id }) });
    else if (low.length) probs.push({ text: `${f.name}: dochází ${low.length} ${low.length === 1 ? "položka" : low.length < 5 ? "položky" : "položek"}`, tone: "amber", go: () => p.setSel({ type: "fixture", id: f.id }) });
  });
  layout.fixtures.forEach((f) => {
    const bad = p.productsOf(f).filter((x) => p.tags?.[x.id]);
    if (bad.length) probs.push({ text: `${f.name}: ${bad.length} ${bad.length === 1 ? "cenovka nesedí" : "cenovek nesedí"} (${bad.slice(0, 2).map((x) => x.name).join(", ")}${bad.length > 2 ? "…" : ""})`, tone: bad.some((x) => /nižší/.test(p.tags![x.id])) ? "red" : "amber", go: () => p.setSel({ type: "fixture", id: f.id }) });
  });
  state.dirt.forEach((d) => probs.push({ text: `${DIRT_INFO[d.kind].label}`, tone: d.kind === "rozbité" || d.kind === "rozlité" ? "red" : "amber", go: () => p.setSel({ type: "dirt", id: d.id }) }));
  const pecF = layout.fixtures.find((f) => f.kind === "pecivo") ?? layout.fixtures.find((f) => f.kind === "pec");
  (p.bakeMess ?? []).forEach((x) => probs.push({ text: `Pekárna: ${x.text.charAt(0).toLowerCase()}${x.text.slice(1)}`, tone: x.tongs || x.hours >= 1 ? "red" : "amber", go: () => pecF && p.setSel({ type: "fixture", id: pecF.id }) }));
  const sco = layout.fixtures.find((f) => f.kind === "sco");
  if (sco && state.sco.length) probs.push({ text: `Samoobsluha: ${state.sco.length}× čeká na obsluhu`, tone: "amber", go: () => p.setSel({ type: "fixture", id: sco.id }) });
  const belt = layout.fixtures.find((f) => f.kind === "vykup" && /pás/i.test(f.name)) ?? layout.fixtures.find((f) => f.kind === "vykup");
  if (belt && (state.beer ?? 0) >= 85) probs.push({ text: "Plný pás na lahve od piva – poskládat do přepravek", tone: (state.beer ?? 0) >= 100 ? "red" : "amber", go: () => p.setSel({ type: "fixture", id: belt.id }) });
  const vyk = layout.fixtures.find((f) => f.kind === "vykup");
  if (vyk && state.bottles >= 85) probs.push({ text: state.bottles >= 100 ? "Výkup lahví: plný vak, nebere lahve" : "Výkup lahví: vak skoro plný", tone: state.bottles >= 100 ? "red" : "amber", go: () => p.setSel({ type: "fixture", id: vyk.id }) });
  const pp = p.pallets;
  if (pp && pp.cold + pp.dry) {
    const fx = layout.fixtures.find((f) => f.kind === (pp.cold ? "chladbox" : "paleta"));
    probs.push({ text: `Palety k rozvozu: ${pp.cold + pp.dry}${pp.cold ? ` (${pp.cold} v kilce)` : ""}`, tone: p.hour >= 8 ? "red" : "amber", go: () => fx && p.setSel({ type: "fixture", id: fx.id }) });
  }
  const lisF = layout.fixtures.find((f) => f.kind === "lis");
  if (lisF && p.waste && p.waste.lis >= 100) probs.push({ text: "Lis na karton je plný – karton se hromadí ve skladu", tone: "red", go: () => p.setSel({ type: "fixture", id: lisF.id }) });
  const voz = layout.fixtures.find((f) => f.kind === "vozik"), dv = layout.fixtures.find((f) => f.kind === "dvere");
  if ((state.snow ?? 0) >= OUT_LIMIT.snow) probs.push({ text: `Sníh a led u vchodu – je potřeba posypat${(state.snow ?? 0) >= 70 ? " (hrozí úraz!)" : ""}`, tone: (state.snow ?? 0) >= 70 ? "red" : "amber", go: () => dv && p.setSel({ type: "fixture", id: dv.id }) });
  if ((state.carts ?? 0) >= OUT_LIMIT.carts) probs.push({ text: `Na parkovišti stojí ${state.carts} vozíků – u vchodu dochází`, tone: (state.carts ?? 0) >= 25 ? "red" : "amber", go: () => voz && p.setSel({ type: "fixture", id: voz.id }) });
  if ((state.bins ?? 0) >= OUT_LIMIT.bins) probs.push({ text: "Koše před prodejnou přetékají", tone: "amber", go: () => voz && p.setSel({ type: "fixture", id: voz.id }) });
  const mriz = layout.fixtures.find((f) => f.kind === "mriz");
  if (mriz && p.recvDue) probs.push({ text: "Púčko: ranní dodávka čeká na přejímku", tone: "amber", go: () => p.setSel({ type: "fixture", id: mriz.id }) });
  probs.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "red" ? -1 : 1));
  return (
    <>
      <H title="Prodejna" sub="Klikni na regál, místnost nebo značku na mapě. Červené a oranžové značky = je potřeba něco udělat." />
      <Sect title={`Co je potřeba (${probs.length})`}>
        {probs.length ? probs.slice(0, 30).map((x, i) => (
          <button key={i} onClick={x.go} style={{ display: "block", width: "100%", textAlign: "left", border: `1px solid ${x.tone === "red" ? "#fda29b" : "#fedf89"}`, background: x.tone === "red" ? "#fff5f4" : "#fffcf0", borderRadius: 8, padding: "6px 9px", marginBottom: 6, font: "inherit", fontSize: 12.5, cursor: "pointer", color: "#344054" }}>{x.text}</button>
        )) : <Note>Všechno je v pořádku.</Note>}
      </Sect>
      <Sect title={`Na směně (${p.workers.length})`}>
        {p.workers.length ? p.workers.map((w) => {
          const job = state.jobs.find((j) => j.employeeId === w.id);
          const t = p.tasks.find((x) => x.employeeId === w.id);
          return (
            <div key={w.id} style={{ fontSize: 12.5, padding: "3px 0", borderBottom: "1px solid #f2f4f7" }}>
              <strong>{w.name}</strong> <span style={{ color: "#667085" }}>· {w.position}</span>
              <div style={{ color: job || t ? "#1a3a8a" : "#16743a" }}>{job ? JOB_VERB[job.kind] : t ? "Doplňuje zboží" : "Volný/á"}</div>
            </div>
          );
        }) : <Note>Teď nikdo nepracuje.</Note>}
      </Sect>
    </>
  );
}

function RoomPanel({ r, p }: { r: MapRoom; p: InfoProps }) {
  const { products, state, day, hour } = p;
  const inRoom = p.layout.fixtures.filter((f) => inside(f.x + f.w / 2, f.y + f.d / 2, r));
  const fixtureLinks = inRoom.length > 0 && (
    <Sect title="Vybavení">
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {inRoom.map((f) => <button key={f.id} style={BTN_SM} onClick={() => p.setSel({ type: "fixture", id: f.id })}>{f.name}</button>)}
      </div>
    </Sect>
  );
  if (r.kind === "sklad" || r.kind === "rampa") {
    const lisHere = p.layout.fixtures.some((f) => f.kind === "lis");
    const canFill = products.filter((x) => x.warehouse > 0 && x.shelf <= Math.ceil(x.min * 1.5) && !p.taskOf(x.id));
    const missing = products.filter((x) => x.warehouse === 0 && x.shelf <= x.min && !x.rescue);
    const next = products.filter((x) => x.orderAt != null).map((x) => x.orderAt as number).sort((a, b) => a - b)[0];
    const nextItems = next != null ? products.filter((x) => x.orderAt === next).length : 0;
    return (
      <>
        <H title={r.name} sub={r.kind === "rampa" ? "Tady přijíždí kamion s ranním závozem. Zboží jde přes púčko do skladu." : "Zásoby ve skladu a co jde hned doplnit na prodejnu."} />
        <Sect title="Nejbližší dodávka">
          <Note>{next != null ? `${Math.floor(next / 24) + 1 === day ? "Dnes" : `Den ${Math.floor(next / 24) + 1}`} v ${String(next % 24).padStart(2, "0")}:00 · ${nextItems} položek` : "Nic není objednané."}</Note>
        </Sect>
        {r.kind === "sklad" && lisHere && <LisPanel p={p} />}
        {r.kind === "sklad" && (
          <>
            <Sect title={`Jde doplnit ze skladu (${canFill.length})`}>
              {canFill.length > 0 && <button style={{ ...BTN_SM, marginBottom: 6 }} onClick={() => p.onRestockMany(canFill.map((x) => x.id))}>Poslat doplnit vše</button>}
              {canFill.slice(0, 12).map((x) => <div key={x.id} style={{ fontSize: 12.5 }}>{x.name} <span style={{ color: "#667085" }}>· regál {x.shelf}/{x.max}, sklad {x.warehouse}</span></div>)}
              {!canFill.length && <Note>Nic nedochází.</Note>}
            </Sect>
            <Sect title={`Chybí i ve skladu (${missing.length})`}>
              {missing.slice(0, 12).map((x) => <div key={x.id} style={{ fontSize: 12.5, color: "#b42318" }}>{x.name}{x.ordered ? <span style={{ color: "#667085" }}> · na cestě {x.ordered} ks</span> : ""}</div>)}
              {missing.length > 0 ? <button style={{ ...BTN_SM, marginTop: 6 }} onClick={() => p.onOpenPage("Zásoby a zboží")}>Objednat v Zásobách</button> : <Note>Nic nechybí.</Note>}
            </Sect>
          </>
        )}
        {fixtureLinks}
      </>
    );
  }
  if (r.kind === "zazemi") {
    const onBreak = p.workers.filter((w) => {
      if (!w.brk) return false;
      const [hh, mm] = w.brk.split(":").map(Number);
      const s = hh * 60 + mm;
      return p.nowMin >= s && p.nowMin < s + 30;
    });
    return (
      <>
        <H title={r.name} sub="Šatna a kuchyňka pro zaměstnance." />
        <Sect title="Teď na pauze">
          {onBreak.length ? onBreak.map((w) => <div key={w.id} style={{ fontSize: 13 }}>☕ {w.name} <span style={{ color: "#667085" }}>od {w.brk}</span></div>) : <Note>Nikdo není na pauze.</Note>}
        </Sect>
        <Sect title="Pauzy dnes">
          {p.workers.filter((w) => w.brk).map((w) => <div key={w.id} style={{ fontSize: 12.5 }}>{w.name} · {w.brk}</div>)}
          {!p.workers.some((w) => w.brk) && <Note>Pauzy nastavíš v Docházce → Časová osa.</Note>}
        </Sect>
        {fixtureLinks}
      </>
    );
  }
  if (r.kind === "kancelar") {
    return (
      <>
        <H title={r.name} sub="Tvoje kancelář – odsud řídíš prodejnu." />
        <Sect title="Rychlé odkazy">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {[["Přehled", "Přehled"], ["Docházka", "Plán směn"], ["Zaměstnanci", "Zaměstnanci"], ["E-maily", "Komunikace"], ["Reporty", "Reporty"], ["Statistiky", "Statistiky"], ["Uzávěrka měsíce", "Uzávěrka měsíce"]].map(([t, pg]) => (
              <button key={pg} style={BTN_SM} onClick={() => p.onOpenPage(pg)}>{t}</button>
            ))}
          </div>
        </Sect>
        {fixtureLinks}
      </>
    );
  }
  if (r.kind === "tomra") return <><H title={r.name} sub="Úklidová místnost: pucka, mop a pás z výkupu lahví." /><PuckaPanel p={p} /><BottlesPanel p={p} />{fixtureLinks}</>;
  if (r.kind === "pucko") return <><H title={r.name} sub="Část skladu za mříží – sem kamioňák vyloží palety, dál do prodejny nesmí." /><RecvPanel p={p} />{fixtureLinks}</>;
  if (r.kind === "pekarna") return <><H title={r.name} sub="Pece, plán pečení a mrazák pro TIKO a mražené pečivo." /><BakePanel p={p} /><BakeMessPanel p={p} />{fixtureLinks}</>;
  if (r.kind === "vestibul") return <><H title={r.name} sub="Vchod do prodejny, vozíky a výkup lahví." /><MatPanel p={p} /><BottlesPanel p={p} />{fixtureLinks}</>;
  const dirt = state.dirt.filter((d) => d.roomId === r.id);
  return (
    <>
      <H title={r.name} sub={`Otevřeno 7:00–21:00 · teď je ${String(hour).padStart(2, "0")}:00`} />
      <Sect title={`Špína na podlaze (${dirt.length})`}>
        {dirt.length ? dirt.map((d) => (
          <button key={d.id} style={{ ...BTN_SM, display: "block", marginBottom: 5 }} onClick={() => p.setSel({ type: "dirt", id: d.id })}>{DIRT_INFO[d.kind].label}{p.jobOn(d.id) ? " · uklízí se" : ""}</button>
        )) : <Note>Podlaha je čistá.</Note>}
      </Sect>
      {fixtureLinks}
    </>
  );
}

function PuckaPanel({ p }: { p: InfoProps }) {
  const { state } = p;
  const charge = state.jobs.find((j) => j.kind === "charge");
  const empty = state.jobs.find((j) => j.kind === "empty");
  const using = state.jobs.find((j) => j.tool === "pucka");
  return (
    <Sect title="Pucka">
      <div style={{ fontSize: 13, color: "#344054" }}>Baterie <strong>{Math.round(state.battery)} %</strong> · špinavá voda <strong>{Math.round(state.water)} %</strong></div>
      {using && <Progress job={using} now={p.now} label={`${p.nameOf(using.employeeId)} s ní vytírá`} />}
      {charge ? <Progress job={charge} now={p.now} label="Nabíjí se" /> : (
        <button style={{ ...BTN_SM, marginTop: 6 }} disabled={state.battery >= 100 || !!using} onClick={() => p.setState((s) => ({ ...s, jobs: [...s.jobs, { id: uid(), kind: "charge", target: "pucka", employeeId: "", startMs: Date.now() + devOffset(), durationMs: 20 * MIN }] }))}>
          Dát nabíjet (20 min)
        </button>
      )}
      {empty ? <Progress job={empty} now={p.now} label={`${p.nameOf(empty.employeeId)} vylévá vodu`} /> : state.water > 0 && !using && (
        <WorkerPick workers={p.freeWorkers} prefer={(w) => !w.cash} label="Vylít vodu" onGo={(id) => p.startJob("empty", "pucka", id, 2)} />
      )}
    </Sect>
  );
}

function LisPanel({ p }: { p: InfoProps }) {
  const w = p.waste;
  if (!w) return <Note>Lis na karton – stav najdeš v Dokumentech → Odpad a karton.</Note>;
  const l = Math.min(100, Math.round(w.lis));
  return (
    <Sect title="Lis na karton">
      <div style={{ fontSize: 13 }}>Plný na <strong style={{ color: l >= 100 ? "#b42318" : l >= 75 ? "#a15c07" : "#16743a" }}>{l} %</strong>{l >= 100 ? " – karton se hromadí!" : ""} · balíků u rampy: <strong>{w.bales}</strong></div>
      <div style={{ height: 6, background: "#e4e7ec", borderRadius: 3, margin: "5px 0" }}><div style={{ width: `${l}%`, height: 6, background: l >= 100 ? "#d92d20" : l >= 75 ? "#dc8a07" : "#16a34a", borderRadius: 3 }} /></div>
      {l >= 100 && p.onBale && <button style={BTN_SM} onClick={p.onBale}>Vylisovat balík</button>}
      <Note>Karton odváží výkupce v pondělí a ve čtvrtek. Bioodpad {Math.round(w.bio)} kg · maso pro kafilerii {Math.round(w.vzp)} kg.</Note>
      <button style={{ ...BTN_SM, marginTop: 4 }} onClick={() => p.onOpenPage("Dokumenty")}>Odvozní lístky v Dokumentech</button>
    </Sect>
  );
}

function BottlesPanel({ p }: { p: InfoProps }) {
  const job = p.state.jobs.find((j) => j.kind === "bottles" && j.target !== "pas");
  const beltJob = p.state.jobs.find((j) => j.kind === "bottles" && j.target === "pas");
  const b = Math.round(p.state.bottles), r = Math.round(p.state.beer ?? 0);
  return (
    <>
    <Sect title="Pás na lahve od piva">
      <div style={{ fontSize: 13 }}>Pás je plný na <strong style={{ color: r >= 100 ? "#b42318" : r >= 85 ? "#a15c07" : "#16743a" }}>{r} %</strong>{r >= 100 ? " – další lahve se nevejdou!" : ""}</div>
      <div style={{ height: 6, background: "#e4e7ec", borderRadius: 3, margin: "5px 0" }}><div style={{ width: `${r}%`, height: 6, background: r >= 85 ? "#dc8a07" : "#16a34a", borderRadius: 3 }} /></div>
      {beltJob ? <Progress job={beltJob} now={p.now} label={`${p.nameOf(beltJob.employeeId)} skládá lahve do přepravek`} /> : r > 10 && (
        <WorkerPick workers={p.freeWorkers} prefer={isBakerPos} label="Seskládat" onGo={(id) => p.startJob("bottles", "pas", id, 6)} />
      )}
      <Note>Lahve do přepravek skládá většinou pekař.</Note>
    </Sect>
    <Sect title="Výkup lahví – vak na plasty a plechovky">
      <div style={{ fontSize: 13 }}>Vak je plný na <strong style={{ color: b >= 100 ? "#b42318" : b >= 85 ? "#a15c07" : "#16743a" }}>{b} %</strong>{b >= 100 ? " – automat nebere lahve!" : ""}</div>
      <div style={{ height: 6, background: "#e4e7ec", borderRadius: 3, margin: "5px 0" }}><div style={{ width: `${b}%`, height: 6, background: b >= 85 ? "#dc8a07" : "#16a34a", borderRadius: 3 }} /></div>
      {job ? <Progress job={job} now={p.now} label={`${p.nameOf(job.employeeId)} mění vak`} /> : b > 10 && (
        <WorkerPick workers={p.freeWorkers} prefer={(w) => !w.cash} label="Vyměnit vak" onGo={(id) => p.startJob("bottles", "vykup", id, 4)} />
      )}
    </Sect>
    </>
  );
}

function ScoPanel({ p }: { p: InfoProps }) {
  const { state } = p;
  const t = scoSum(Object.values(state.scoDays?.[String(p.day)] ?? {}));
  const pct = t.n ? Math.round((t.ok / t.n) * 100) : null;
  // Na samoobsluhu smí doběhnout i Attendant, který zrovna doplňuje.
  const free = [...p.workers.filter((w) => /attendant/i.test(w.position) && !p.freeWorkers.some((f) => f.id === w.id)), ...p.freeWorkers];
  return (
    <>
    <Sect title="Doběh na SCO dnes">
      <div style={{ fontSize: 13 }}>{pct == null ? "Dnes zatím nic nepípalo." : <>Do 30 s vyřešeno <strong style={{ color: pct >= 85 ? "#16743a" : pct >= 70 ? "#a15c07" : "#b42318" }}>{pct} %</strong> z {t.n} · průměr {Math.round(t.sum / t.n)} s</>}</div>
      <button style={{ ...BTN_SM, marginTop: 6 }} onClick={() => p.onOpenPage("Doběh na SCO")}>Celá statistika</button>
    </Sect>
    <Sect title={`Čeká na obsluhu (${state.sco.length})`}>
      {state.sco.length ? state.sco.map((x) => {
        const job = p.jobOn(x.id);
        return (
          <div key={x.id} style={{ border: "1px solid #fedf89", background: "#fffcf0", borderRadius: 8, padding: "6px 8px", marginBottom: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13 }}><span>{x.text}</span><strong style={{ color: p.now - x.since > SCO_LIMIT * 1000 ? "#b42318" : "#a15c07", whiteSpace: "nowrap" }}>{Math.max(0, Math.round((p.now - x.since) / 1000))} s</strong></div>
            {job ? <Progress job={job} now={p.now} label={`${p.nameOf(job.employeeId)} jde pomoct`} />
              : <WorkerPick workers={free} prefer={(w) => /attendant/i.test(w.position)} label="Vyřešit" onGo={(id) => p.startJob("sco", x.id, id, 0.2)} />}
          </div>
        );
      }) : <Note>Samoobsluha běží bez problémů. U alkoholu a tabáku musí věk vždy ověřit člověk.</Note>}
    </Sect>
    </>
  );
}

function RecvPanel({ p }: { p: InfoProps }) {
  const job = p.state.jobs.find((j) => j.kind === "recv");
  return (
    <Sect title="Přejímka zboží">
      {job ? <Progress job={job} now={p.now} label={`${p.nameOf(job.employeeId)} dělá přejímku`} />
        : p.recvDue ? (
          <>
            <Note>Ranní dodávka stojí v púčku. Někdo ji musí zkontrolovat proti objednávce (chybí, přebývá, poškozené) a pak ji pustit do skladu.</Note>
            <WorkerPick workers={p.freeWorkers} prefer={(w) => /vedení|vedouc/i.test(w.position)} label="Udělat přejímku" onGo={(id) => p.startJob("recv", String(p.day), id, 10)} />
          </>
        ) : <Note>{p.state.recvDay === p.day ? "Dnešní přejímka je hotová." : "Dodávka ještě nepřijela (závoz chodí v 6:00)."}</Note>}
    </Sect>
  );
}

function BakeMessPanel({ p }: { p: InfoProps }) {
  const list = p.bakeMess ?? [];
  return (
    <Sect title={`Pořádek v pekárně (${list.length})`}>
      {list.length ? (
        <>
          {list.map((x) => (
            <div key={x.id} style={{ display: "flex", alignItems: "center", gap: 6, border: `1px solid ${x.tongs || x.hours >= 1 ? "#fda29b" : "#fedf89"}`, background: x.tongs || x.hours >= 1 ? "#fff5f4" : "#fffcf0", borderRadius: 8, padding: "6px 8px", marginBottom: 6 }}>
              <span style={{ flex: 1, fontSize: 12.5, color: "#344054" }}>{x.icon} {x.text}<span style={{ color: "#98a2b3" }}> · {x.hours <= 0 ? "teď" : `${x.hours} h`}</span></span>
              {p.onCleanBakery && <button style={BTN_SM} onClick={() => p.onCleanBakery!([x.id])}>Uklidit</button>}
            </div>
          ))}
          {list.length > 1 && p.onCleanBakery && <button style={BTN_SM} onClick={() => p.onCleanBakery!()}>🧹 Uklidit vše</button>}
          <Note>Uklízí člověk s pekárnou nebo čerstvostí. Co visí déle než hodinu, najde audit, hygiena i mystery shopper.</Note>
        </>
      ) : <Note>V pekárně je uklizeno – kleště na místě, pečivo srovnané.</Note>}
    </Sect>
  );
}

function BakePanel({ p }: { p: InfoProps }) {
  const baking = p.tasks.filter((t) => p.products.find((x) => x.id === t.productId)?.category === "Pečivo");
  return (
    <Sect title="V peci">
      {baking.length ? baking.map((t) => <Progress key={t.id} job={t} now={p.now} label={`${p.products.find((x) => x.id === t.productId)?.name ?? ""} · ${p.nameOf(t.employeeId)}`} />) : <Note>Teď se nic nepeče.</Note>}
      <button style={{ ...BTN_SM, marginTop: 8 }} onClick={() => p.onOpenPage("Zásoby a zboží")}>Plán pečení a pekárna</button>
    </Sect>
  );
}

// Okolí prodejny: vozíky na parkovišti, koše a sníh u vchodu – přednostně pro Attendanta.
function OutdoorPanel({ p }: { p: InfoProps }) {
  const { state } = p;
  const row = (kind: "carts" | "bins" | "snow", label: string, value: string, bad: boolean, mins: number) => {
    const job = state.jobs.find((j) => j.kind === kind);
    return (
      <div style={{ border: `1px solid ${bad ? "#fedf89" : "#eaecf0"}`, background: bad ? "#fffcf0" : "#fff", borderRadius: 8, padding: "6px 8px", marginBottom: 6 }}>
        <div style={{ fontSize: 13 }}>{label}: <strong>{value}</strong></div>
        {job ? <Progress job={job} now={p.now} label={`${p.nameOf(job.employeeId)} – ${JOB_VERB[kind].toLowerCase()}`} />
          : bad && <WorkerPick workers={p.freeWorkers} prefer={(w) => /attendant/i.test(w.position)} label="Poslat" onGo={(id) => p.startJob(kind, kind, id, mins)} />}
      </div>
    );
  };
  return (
    <Sect title="Okolí prodejny (Attendant)">
      {row("carts", "Vozíky na parkovišti", `${state.carts ?? 0}`, (state.carts ?? 0) >= OUT_LIMIT.carts, 5)}
      {row("bins", "Koše před prodejnou", `${Math.round(state.bins ?? 0)} %`, (state.bins ?? 0) >= OUT_LIMIT.bins, 4)}
      {row("snow", "Sníh a led u vchodu", (state.snow ?? 0) > 5 ? `${Math.round(state.snow ?? 0)} %` : "čisto", (state.snow ?? 0) >= OUT_LIMIT.snow, 6)}
      <Note>Venku to řeší hlavně Attendant. Když vozíky dojdou, zákazníci si stěžují; na neposypaném vchodu může někdo uklouznout (úraz = −5 XP).</Note>
    </Sect>
  );
}

function MatPanel({ p }: { p: InfoProps }) {
  const job = p.state.jobs.find((j) => j.kind === "mat");
  const m = Math.round(p.state.mat);
  return (
    <Sect title="Rohož a podlaha ve vestibulu">
      <div style={{ fontSize: 13 }}>Špinavá / mokrá na <strong style={{ color: m >= 70 ? "#a15c07" : "#16743a" }}>{m} %</strong>{m >= 70 ? " – zákazníci nosí mokro dovnitř" : ""}</div>
      {job ? <Progress job={job} now={p.now} label={`${p.nameOf(job.employeeId)} uklízí vestibul`} /> : m > 20 && (
        <WorkerPick workers={p.freeWorkers} prefer={(w) => !w.cash} label="Uklidit" onGo={(id) => p.startJob("mat", "vestibul", id, 3)} />
      )}
    </Sect>
  );
}

function HaccpPanel({ unit, p }: { unit: HaccpUnit; p: InfoProps }) {
  const broken = p.equipment.some((e) => e.id === unit.equip && e.broken);
  const v = haccpTemp(unit, broken, p.now);
  const ok = haccpOk(unit, v);
  const slot = haccpSlot(p.hour);
  const recs = p.state.haccp?.[String(p.day)] ?? [];
  const done = recs.find((r) => r.unit === unit.id && r.slot === slot);
  const fmt = (n: number) => `${n.toLocaleString("cs-CZ", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} °C`;
  const write = () => p.setState((s) => haccpAdd(s, p.day, [{ unit: unit.id, slot, value: v, by: "Matyáš Tibitanzl", time: `${String(p.hour).padStart(2, "0")}:${String(p.nowMin % 60).padStart(2, "0")}` }]));
  return (
    <Sect title="Teplota (HACCP)">
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <strong style={{ fontSize: 22, color: ok ? "#16743a" : "#b42318" }}>{fmt(v)}</strong>
        <span style={{ fontSize: 12, color: "#667085" }}>limit {unit.freezer ? `max. ${unit.max} °C` : `${unit.min} až ${unit.max} °C`}</span>
      </div>
      {!ok && <Note>⚠ Teplota mimo limit – zboží se kazí. Zavolej servis nebo Martina a zboží přesuň do chladicího boxu ve skladu.</Note>}
      <div style={{ fontSize: 12.5, color: "#475467", marginTop: 4 }}>
        Dnes: {(["ráno", "večer"] as HaccpSlot[]).map((sl) => {
          const r = recs.find((x) => x.unit === unit.id && x.slot === sl);
          return <span key={sl} style={{ marginRight: 10 }}>{sl} {r ? <b style={{ color: haccpOk(unit, r.value) ? "#16743a" : "#b42318" }}>{fmt(r.value)}</b> : <span style={{ color: "#98a2b3" }}>—</span>}{r ? <span style={{ color: "#98a2b3" }}> ({r.by.split(" ")[0]}, {r.time})</span> : null}</span>;
        })}
      </div>
      {done ? <Note>Zapsáno ({slot}).</Note> : <button style={{ ...BTN_SM, marginTop: 6 }} onClick={write}>Zapsat do deníku teplot ({slot})</button>}
    </Sect>
  );
}

function IslandPanel({ p }: { p: InfoProps }) {
  const isl = p.state.island;
  const fresh = isl && p.day - isl.day <= 4;
  const f = islandSalesFactor(isl, p.day);
  return (
    <Sect title="Akce">
      {fresh ? (
        <div style={{ fontSize: 13, color: "#344054" }}>
          Postavil{isl.by === "me" ? " jsi to ty" : "i to lidé ze směny"} ({isl.day === p.day ? "dnes" : `před ${p.day - isl.day} dny`}) · hodnocení{" "}
          <strong style={{ color: isl.score >= 80 ? "#16743a" : isl.score >= 60 ? "#a15c07" : "#b42318" }}>{isl.score} %</strong>
          <div style={{ color: "#667085", fontSize: 12, marginTop: 2 }}>Prodej akčního zboží {f >= 1 ? "+" : "−"}{Math.abs(Math.round((f - 1) * 100))} %</div>
        </div>
      ) : <Note>Ostrov není postavený – akční zboží se prodává o 15 % hůř.{p.promoDay ? " Dnes je akční den, po zavíračce ho jinak postaví lidé ze směny." : ""}</Note>}
      {p.promoGoods.length ? (
        <button style={{ ...BTN_PRI, marginTop: 8 }} onClick={p.openIsland}>{fresh && isl.day === p.day ? "🏷 Přestavět akci" : "🏷 Postavit akci"}</button>
      ) : <Note>Teď tu není žádné akční zboží. Chodí ve středu a v neděli podle akcí z centrály.</Note>}
    </Sect>
  );
}

// Barva podle zboží, aby šlo na ostrově poznat, co je pohromadě.
const hueOf = (id: string) => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360; return h; };
const tint = (id: string) => `hsl(${hueOf(id)}, 70%, 88%)`;
const packC = (id: string, l = 52) => `hsl(${hueOf(id)}, 62%, ${l}%)`;
const SIZE_ICON: Record<ItemSize, string> = { "velké": "📦", "střední": "🛍", "drobné": "🧸" };
const ROW_FACINGS: Record<ItemSize, number> = { "velké": 2, "střední": 3, "drobné": 5 };
// Jak dobře se která přihrádka prodává (teplotní mapa): strana A do hlavní uličky víc, výška očí nejvíc.
const HEAT: Record<string, Record<IslandRow, number>> = { A: { top: 0.65, mid: 1, bot: 0.55 }, B: { top: 0.45, mid: 0.75, bot: 0.4 } };
const kc = (n: number) => `${Math.round(n)} Kč`;

// Obal zboží: barevná krabička s „potiskem“ (kolik kusů je vidět vepředu podle velikosti).
function Facings({ pr, compact }: { pr: MapProduct; compact?: boolean }) {
  const sz = itemSize(pr), n = compact ? Math.min(3, ROW_FACINGS[sz]) : ROW_FACINGS[sz];
  const h = sz === "velké" ? 30 : sz === "střední" ? 24 : 17;
  return (
    <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "center", gap: 2, height: 32 }}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} style={{ width: sz === "drobné" ? 11 : sz === "střední" ? 15 : 22, height: h - (i % 2) * 2, borderRadius: 3, background: `linear-gradient(160deg, ${packC(pr.id, 64)}, ${packC(pr.id, 44)})`, boxShadow: "inset 0 -3px 0 rgba(0,0,0,.18), 0 1px 2px rgba(0,0,0,.25)", position: "relative", overflow: "hidden" }}>
          <div style={{ position: "absolute", left: 2, right: 2, top: 3, height: 4, borderRadius: 2, background: "rgba(255,255,255,.65)" }} />
        </div>
      ))}
    </div>
  );
}

function IslandBuilder({ products, island, day, onClose, onSave }: {
  products: MapProduct[]; island?: Island; day: number;
  onClose: () => void; onSave: (slots: Record<string, string>) => { score: number; notes: string[] };
}) {
  const ids = new Set(products.map((p) => p.id));
  type Hist = { cur: Record<string, string>; past: Record<string, string>[]; future: Record<string, string>[] };
  const [hist, setHist] = useState<Hist>(() => ({
    cur: island && day - island.day <= 4 ? Object.fromEntries(Object.entries(island.slots).filter(([, id]) => ids.has(id))) : {},
    past: [], future: [],
  }));
  const slots = hist.cur;
  const [saved, setSaved] = useState<{ score: number } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null); // vybrané zboží – klik do přihrádky ho tam dá
  const [q, setQ] = useState("");
  const [sizeF, setSizeF] = useState<ItemSize | "vše">("vše");
  const [heat, setHeat] = useState(false);
  const [hoverSlot, setHoverSlot] = useState<string | null>(null);
  const byId = new Map(products.map((p) => [p.id, p]));
  const rep = useMemo(() => islandAnalyze(slots, products), [slots, products]);
  const factor = islandSalesFactor({ day, slots, score: rep.score, by: "me", notes: [] }, day);
  const filled = Object.keys(slots).length;
  const campaigns = [...new Set(products.map((p) => p.promo?.name).filter(Boolean))] as string[];

  // Změna rozložení s historií (Zpět / Znovu).
  const setSlots = (fn: (s: Record<string, string>) => Record<string, string>) => {
    setHist((h) => {
      const next = fn(h.cur);
      return JSON.stringify(next) === JSON.stringify(h.cur) ? h : { cur: next, past: [...h.past.slice(-40), h.cur], future: [] };
    });
    setSaved(null);
  };
  const undo = () => { setHist((h) => (h.past.length ? { cur: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [h.cur, ...h.future] } : h)); setSaved(null); };
  const redo = () => { setHist((h) => (h.future.length ? { cur: h.future[0], past: [...h.past, h.cur], future: h.future.slice(1) } : h)); setSaved(null); };

  const place = (key: string, pid: string, from?: string) => setSlots((s) => {
    const n = { ...s };
    const prev = n[key];
    n[key] = pid;
    if (from && from !== key) { if (prev) n[from] = prev; else delete n[from]; } // přesun = prohození
    return n;
  });
  const clear = (key: string) => setSlots((s) => { const n = { ...s }; delete n[key]; return n; });
  const fillEmpty = () => setSlots((s) => {
    // prázdné přihrádky doplní sousedním zbožím (aby bloky zůstaly pohromadě), jinak zbožím, které na ostrově chybí
    const n = { ...s };
    const avail = products.filter((p) => p.shelf + p.warehouse > 0);
    ISLAND_SIDES.forEach((sd) => ISLAND_ROWS.forEach((r) => {
      for (let c = 0; c < ISLAND_COLS; c++) {
        const k = slotKey(sd, r.id, c);
        if (n[k]) continue;
        const missing = avail.filter((p) => !Object.values(n).includes(p.id));
        const fitOk = (p: MapProduct) => FIT[itemSize(p)][r.id] >= 0.7;
        const left = c > 0 ? n[slotKey(sd, r.id, c - 1)] : undefined, right = c < ISLAND_COLS - 1 ? n[slotKey(sd, r.id, c + 1)] : undefined;
        const pick = missing.find(fitOk) ?? [left, right].map((id) => (id ? byId.get(id) : undefined)).find((p): p is MapProduct => !!p && fitOk(p)) ?? avail.find(fitOk);
        if (pick) n[k] = pick.id;
      }
    }));
    return n;
  });
  const mirror = () => setSlots((s) => {
    const n = { ...s };
    ISLAND_ROWS.forEach((r) => { for (let c = 0; c < ISLAND_COLS; c++) { const a = s[slotKey("A", r.id, c)]; if (a) n[slotKey("B", r.id, c)] = a; else delete n[slotKey("B", r.id, c)]; } });
    return n;
  });

  const onDragStart = (pid: string, from?: string) => (e: React.DragEvent) => {
    e.dataTransfer.setData("text/plain", JSON.stringify({ pid, from }));
    e.dataTransfer.effectAllowed = "move";
  };
  const read = (e: React.DragEvent): { pid: string; from?: string } | null => {
    try { return JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return null; }
  };
  const dropOnSlot = (key: string) => (e: React.DragEvent) => {
    e.preventDefault();
    setOver(null);
    const d = read(e);
    if (d && byId.has(d.pid)) place(key, d.pid, d.from);
  };
  const dropOnPallet = (e: React.DragEvent) => {
    e.preventDefault();
    const d = read(e);
    if (d?.from) clear(d.from);
  };
  const clickSlot = (key: string) => {
    if (picked) { place(key, picked); return; }
    if (slots[key]) setPicked(slots[key]);
  };

  // Klávesy: Ctrl+Z / Ctrl+Y, Esc zruší výběr.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
      if (e.key === "Escape") setPicked(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const scoreColor = rep.score >= 80 ? "#16a34a" : rep.score >= 60 ? "#d97706" : "#dc2626";
  const list = products
    .filter((p) => sizeF === "vše" || itemSize(p) === sizeF)
    .filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(rep.top.includes(b.id)) - Number(rep.top.includes(a.id)) || (b.perHour ?? 0) - (a.perHour ?? 0));

  // Jedna strana ostrova – vypadá jako skutečný gondolový regál: kovový rám, police s cenovkovou lištou, krabice zboží.
  const face = (side: string) => (
    <div style={{ flex: "1 1 360px", minWidth: 330 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 6 }}>
        <span style={{ fontWeight: 800, fontSize: 14, color: "#1d2939" }}>Strana {side}</span>
        <span style={{ fontSize: 12, color: "#667085" }}>{side === "A" ? "do hlavní uličky – vidí ji každý zákazník" : "k regálům – menší provoz"}</span>
      </div>
      <div style={{ position: "relative", borderRadius: 12, padding: "34px 10px 10px", background: "linear-gradient(#e9edf2, #d5dbe3)", border: "1px solid #b9c2cd", boxShadow: "0 10px 24px rgba(16,24,40,.16), inset 0 1px 0 #fff" }}>
        {/* hlavička s cedulí akce */}
        <div style={{ position: "absolute", left: 10, right: 10, top: 6, height: 22, borderRadius: 6, background: "linear-gradient(#ffd84d, #f2b705)", color: "#7a1b1b", fontWeight: 900, fontSize: 12.5, letterSpacing: ".06em", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 2px 0 rgba(0,0,0,.15)" }}>
          AKCE {campaigns.length ? `· ${campaigns.join(" · ").toUpperCase()}` : ""}
        </div>
        {ISLAND_ROWS.map((r) => (
          <div key={r.id} style={{ marginBottom: r.id === "bot" ? 0 : 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, fontWeight: 700, color: "#475467", margin: "0 2px 3px" }}>
              <span>{r.label} <span style={{ fontWeight: 500 }}>– {r.hint}</span></span>
              {heat && <span style={{ color: "#067647" }}>prodej {Math.round(HEAT[side][r.id] * 100)} %</span>}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: `repeat(${ISLAND_COLS}, 1fr)`, gap: 4, padding: 4, borderRadius: 8, background: r.id === "bot" ? "linear-gradient(#c9a26b, #b0864f)" : "rgba(255,255,255,.55)", boxShadow: "inset 0 -2px 0 rgba(0,0,0,.08)" }}>
              {Array.from({ length: ISLAND_COLS }, (_, c) => {
                const k = slotKey(side, r.id, c), pr = slots[k] ? byId.get(slots[k]) : undefined;
                const issue = rep.slotIssues[k];
                const hard = issue && /patří dolů|patří nahoru|Odtržené/.test(issue);
                const isTop = pr && rep.top.includes(pr.id);
                const target = picked && !pr;
                return (
                  <div key={k} title={issue ?? (pr ? `${pr.name} · ${kc(pr.price)} · ${itemSize(pr)}` : picked ? "Klikni a vlož sem vybrané zboží" : "Prázdná přihrádka")}
                    onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver((o) => (o === k ? null : o))} onDrop={dropOnSlot(k)}
                    draggable={!!pr} onDragStart={pr ? onDragStart(pr.id, k) : undefined}
                    onClick={() => clickSlot(k)} onMouseEnter={() => setHoverSlot(k)} onMouseLeave={() => setHoverSlot((h) => (h === k ? null : h))}
                    style={{
                      position: "relative", height: r.id === "bot" ? 92 : 80, borderRadius: 7, padding: "4px 4px 0", boxSizing: "border-box", cursor: pr ? "grab" : picked ? "copy" : "default",
                      display: "flex", flexDirection: "column", justifyContent: "space-between", alignItems: "stretch", textAlign: "center",
                      background: heat && !pr ? `rgba(22,163,74,${HEAT[side][r.id] * 0.35})` : pr ? tint(pr.id) : "repeating-linear-gradient(45deg, rgba(255,255,255,.6) 0 6px, rgba(255,255,255,.35) 6px 12px)",
                      outline: over === k ? "3px solid #2463eb" : hard ? "2px solid #dc2626" : issue ? "2px dashed #d97706" : target ? "2px dashed #2463eb" : "1px solid rgba(0,0,0,.12)",
                      outlineOffset: -2, transition: "transform .12s, box-shadow .12s",
                      transform: hoverSlot === k && (pr || picked) ? "translateY(-2px)" : undefined, boxShadow: hoverSlot === k && (pr || picked) ? "0 6px 14px rgba(0,0,0,.18)" : undefined,
                    }}>
                    {pr ? (
                      <>
                        {isTop && <span style={{ position: "absolute", left: 3, top: 2, fontSize: 10, fontWeight: 800, color: "#b42318" }} title="Tahák akce – prodává se nejvíc">🔥</span>}
                        {issue && <span style={{ position: "absolute", left: isTop ? 16 : 3, top: 2, fontSize: 10, color: hard ? "#dc2626" : "#d97706" }}>⚠</span>}
                        <button onClick={(e) => { e.stopPropagation(); clear(k); }} title="Vyndat" style={{ position: "absolute", top: 0, right: 2, border: 0, background: "transparent", cursor: "pointer", fontSize: 13, color: "#475467" }}>×</button>
                        <Facings pr={pr} compact />
                        <div style={{ fontSize: 10.5, fontWeight: 700, color: "#1d2939", lineHeight: 1.1, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{pr.name}</div>
                        {/* akční cenovka */}
                        <div style={{ margin: "2px -4px 0", padding: "1px 4px", background: "#ffe14d", borderTop: "1px solid rgba(0,0,0,.12)", borderRadius: "0 0 6px 6px", display: "flex", justifyContent: "space-between", alignItems: "baseline", fontSize: 10.5 }}>
                          <span style={{ color: "#7a1b1b", fontWeight: 800, fontSize: 9.5 }}>AKCE</span>
                          <b style={{ color: "#b42318", fontSize: 12 }}>{kc(pr.price * (1 - (pr.discount ? (pr.discountPct ?? 30) / 100 : 0)))}</b>
                        </div>
                      </>
                    ) : <span style={{ margin: "auto", fontSize: 11, color: target ? "#2463eb" : "rgba(52,64,84,.45)", fontWeight: 600 }}>{target ? "+ vložit sem" : "prázdné"}</span>}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {/* sokl */}
        <div style={{ height: 8, margin: "8px -10px -10px", borderRadius: "0 0 12px 12px", background: "linear-gradient(#5b6573, #414a56)" }} />
      </div>
    </div>
  );

  const pctTxt = `${factor >= 1 ? "+" : "−"}${Math.abs(Math.round((factor - 1) * 100))} %`;
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(16,24,40,.6)", backdropFilter: "blur(2px)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 14 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#f8fafc", borderRadius: 16, width: "min(1380px, 100%)", maxHeight: "95vh", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 24px 60px rgba(0,0,0,.35)" }}>
        {/* záhlaví */}
        <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 18px", background: "linear-gradient(90deg, #1f3f8f, #2463eb)", color: "#fff" }}>
          <div style={{ fontSize: 30 }}>🏷</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 19, fontWeight: 800 }}>Akční ostrov{campaigns.length ? ` – ${campaigns.join(", ")}` : ""}</div>
            <div style={{ fontSize: 12.5, opacity: 0.85 }}>{products.length} druhů zboží · zaplněno {filled}/{ISLAND_TOTAL} přihrádek · {picked ? `vybráno: ${byId.get(picked)?.name} – klikni do přihrádky (Esc zruší)` : "přetahuj myší, nebo klikni na zboží a pak do přihrádky"}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 11, opacity: 0.8 }}>Prodej akčního zboží</div>
            <div style={{ fontSize: 22, fontWeight: 900, color: factor >= 1 ? "#bbf7d0" : "#fecaca" }}>{pctTxt}</div>
          </div>
          <div title="Hodnocení ostrova" style={{ width: 58, height: 58, borderRadius: "50%", background: `conic-gradient(${scoreColor} ${rep.score * 3.6}deg, rgba(255,255,255,.25) 0)`, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <div style={{ width: 46, height: 46, borderRadius: "50%", background: "#1f3f8f", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 900, fontSize: 16 }}>{rep.score}</div>
          </div>
          <button style={{ ...BTN, background: "rgba(255,255,255,.15)", color: "#fff", borderColor: "rgba(255,255,255,.4)" }} onClick={onClose}>Zavřít</button>
        </div>
        {/* nástroje */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", padding: "8px 18px", borderBottom: "1px solid #e4e7ec", background: "#fff" }}>
          <button style={BTN_SM} disabled={!hist.past.length} onClick={undo} title="Ctrl+Z">↶ Zpět</button>
          <button style={BTN_SM} disabled={!hist.future.length} onClick={redo} title="Ctrl+Y">↷ Znovu</button>
          <span style={{ width: 1, height: 20, background: "#e4e7ec", margin: "0 4px" }} />
          <button style={BTN_SM} onClick={() => setSlots(() => islandSuggest(products))} title="Rozloží zboží tak, jak by to udělal zkušený vedoucí">✨ Navrhnout rozložení</button>
          <button style={BTN_SM} disabled={filled >= ISLAND_TOTAL} onClick={fillEmpty}>Doplnit prázdné</button>
          <button style={BTN_SM} onClick={mirror} title="Strana B bude stejná jako A">Zrcadlit A → B</button>
          <button style={{ ...BTN_SM, color: "#b42318" }} disabled={!filled} onClick={() => setSlots(() => ({}))}>Vyprázdnit</button>
          <span style={{ flex: 1 }} />
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "#344054", cursor: "pointer" }}>
            <input type="checkbox" checked={heat} onChange={(e) => setHeat(e.target.checked)} /> Teplotní mapa prodeje
          </label>
        </div>
        <div style={{ display: "flex", gap: 14, padding: 14, overflow: "auto", alignItems: "flex-start", flexWrap: "wrap" }}>
          {/* palety se zbožím */}
          <div onDragOver={(e) => e.preventDefault()} onDrop={dropOnPallet}
            style={{ flex: "0 0 250px", maxHeight: "72vh", display: "flex", flexDirection: "column", background: "#fff", border: "1px solid #e4e7ec", borderRadius: 12, overflow: "hidden" }}>
            <div style={{ padding: 10, borderBottom: "1px solid #eef0f3" }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", textTransform: "uppercase", letterSpacing: ".04em", marginBottom: 6 }}>Palety s akčním zbožím</div>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hledat zboží…" style={{ ...INPUT, marginBottom: 6 }} />
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                {(["vše", "velké", "střední", "drobné"] as const).map((x) => (
                  <button key={x} onClick={() => setSizeF(x)} style={{ ...BTN_SM, padding: "2px 8px", background: sizeF === x ? "#2463eb" : "#fff", color: sizeF === x ? "#fff" : "#344054", borderColor: sizeF === x ? "#2463eb" : "#d0d5dd" }}>
                    {x === "vše" ? "Vše" : `${SIZE_ICON[x]} ${x}`}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ overflowY: "auto", padding: 8 }}>
              {list.map((pr) => {
                const n = Object.values(slots).filter((x) => x === pr.id).length;
                const stock = pr.shelf + pr.warehouse;
                const cap = n * IS_CAP[itemSize(pr)];
                const isTop = rep.top.includes(pr.id);
                const sel = picked === pr.id;
                return (
                  <div key={pr.id} draggable onDragStart={onDragStart(pr.id)} onClick={() => setPicked(sel ? null : pr.id)}
                    style={{ display: "flex", gap: 8, alignItems: "center", background: sel ? "#eef4ff" : "#fff", border: `1px solid ${sel ? "#2463eb" : n ? "#b7e4c7" : "#e4e7ec"}`, borderRadius: 10, padding: "6px 8px", marginBottom: 6, cursor: "grab", boxShadow: sel ? "0 0 0 2px rgba(36,99,235,.2)" : undefined }}>
                    <div style={{ width: 54, flex: "0 0 54px", background: tint(pr.id), borderRadius: 8, padding: "3px 0" }}><Facings pr={pr} compact /></div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: "#101828", lineHeight: 1.2 }}>{isTop && <span title="Tahák akce">🔥 </span>}{pr.name}</div>
                      <div style={{ fontSize: 11, color: "#667085" }}>{SIZE_ICON[itemSize(pr)]} {itemSize(pr)} · <b style={{ color: "#b42318" }}>{kc(pr.price)}</b></div>
                      <div style={{ fontSize: 11, color: n ? "#16743a" : "#b54708" }}>{n ? `na ostrově ${n}× (≈${Math.min(cap, stock)} ks)` : "zatím není na ostrově"} · {stock} ks</div>
                      <div style={{ height: 4, background: "#eef0f3", borderRadius: 2, marginTop: 3 }}><div style={{ width: `${clamp((cap / Math.max(1, stock)) * 100, 0, 100)}%`, height: 4, borderRadius: 2, background: n ? "#16a34a" : "#d0d5dd" }} /></div>
                    </div>
                  </div>
                );
              })}
              {!list.length && <Note>Nic neodpovídá filtru.</Note>}
              <Note>Zpátky na paletu vyndáš přetažením sem nebo křížkem v přihrádce.</Note>
            </div>
          </div>
          {/* ostrov */}
          <div style={{ flex: "1 1 700px", display: "flex", gap: 14, flexWrap: "wrap", minWidth: 0 }}>
            {ISLAND_SIDES.map((sd) => <div key={sd} style={{ display: "contents" }}>{face(sd)}</div>)}
          </div>
          {/* hodnocení */}
          <div style={{ flex: "0 0 270px", background: "#fff", border: "1px solid #e4e7ec", borderRadius: 12, padding: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", textTransform: "uppercase", letterSpacing: ".04em", marginBottom: 8 }}>Hodnocení (počítá se hned)</div>
            {rep.parts.map((pt) => (
              <div key={pt.key} title={pt.hint} style={{ marginBottom: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}><span style={{ color: "#344054" }}>{pt.label}</span><b style={{ color: pt.pts >= pt.max * 0.8 ? "#16743a" : pt.pts >= pt.max * 0.5 ? "#b54708" : "#b42318" }}>{pt.pts}/{pt.max}</b></div>
                <div style={{ height: 6, background: "#eef0f3", borderRadius: 3, marginTop: 3 }}><div style={{ width: `${(pt.pts / pt.max) * 100}%`, height: 6, borderRadius: 3, background: pt.pts >= pt.max * 0.8 ? "#16a34a" : pt.pts >= pt.max * 0.5 ? "#f59e0b" : "#ef4444", transition: "width .25s" }} /></div>
              </div>
            ))}
            <div style={{ fontSize: 11, fontWeight: 800, color: "#667085", textTransform: "uppercase", letterSpacing: ".04em", margin: "12px 0 6px" }}>Co zlepšit</div>
            {rep.notes.length ? rep.notes.map((n, i) => <div key={i} style={{ fontSize: 12.5, color: "#344054", padding: "5px 8px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, marginBottom: 5 }}>{n}</div>)
              : <div style={{ fontSize: 12.5, color: "#16743a", padding: "6px 8px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 8 }}>Výborně postavené, nic bych neměnil 👌</div>}
            <div style={{ fontSize: 11.5, color: "#667085", marginTop: 10, lineHeight: 1.45 }}>
              <div>🔥 tahák akce · <span style={{ color: "#dc2626" }}>červený rámeček</span> = špatná výška nebo rozházené · <span style={{ color: "#d97706" }}>oranžový</span> = jde to líp</div>
            </div>
            <button style={{ ...BTN_PRI, width: "100%", marginTop: 12, padding: "9px 12px", fontSize: 14 }} disabled={!filled}
              onClick={() => { const r = onSave(slots); setSaved({ score: r.score }); }}>
              {saved ? `✓ Postaveno (${saved.score} %)` : "Postavit akci"}
            </button>
            {saved && <Note>Uloženo – prodej akčního zboží {pctTxt}. Přestavět jde kdykoli.</Note>}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Panel: stavěcí režim ---------- */

function BuildPanel({ layout, sel, selFixture, selRoom, products, assigned, newGoods, onPickFixture, patchFix, patchRoom, onRotate, onDelete, onAddFixture, onAddRoom, onReset }: {
  layout: StoreLayout; sel: Sel; selFixture?: MapFixture; selRoom?: MapRoom; products: MapProduct[]; assigned: Set<string>;
  newGoods: MapProduct[]; onPickFixture: (id: string) => void;
  patchFix: (id: string, p: Partial<MapFixture>) => void; patchRoom: (id: string, p: Partial<MapRoom>) => void;
  onRotate: () => void; onDelete: () => void; onAddFixture: (k: FixKind | "sleva") => void; onAddRoom: (k: RoomKind) => void; onReset: () => void;
}) {
  const [addF, setAddF] = useState<FixKind | "sleva">("regal");
  const [addR, setAddR] = useState<RoomKind>("sklad");
  const [newOpen, setNewOpen] = useState(true);
  // Nové zboží, které ještě v žádném dílu není (po rozložení ho page.tsx převezme do sortimentu).
  const waiting = newGoods.filter((x) => !assigned.has(x.id));
  const nameOfId = (id: string) => products.find((x) => x.id === id)?.name ?? newGoods.find((x) => x.id === id)?.name ?? id;
  const num = (v: string, min = 0.5) => Math.max(min, Math.round(Number(v) * 2) / 2 || min);
  const head = (
    <>
      <H title="Stavěcí režim" sub="Přidávej místnosti a vybavení, táhni je myší po mřížce. Změny se ukládají hned." />
      <Sect title="Přidat vybavení">
        <div style={{ display: "flex", gap: 6 }}>
          <select value={addF} onChange={(e) => setAddF(e.target.value as FixKind | "sleva")} style={{ ...INPUT, flex: 1 }}>
            {(Object.keys(FIX) as FixKind[]).filter((k) => FIX[k].build).map((k) => <option key={k} value={k}>{FIX[k].name}</option>)}
            <option value="sleva">Slevový regál</option>
          </select>
          <button style={BTN_PRI} onClick={() => onAddFixture(addF)}>Přidat</button>
        </div>
      </Sect>
      <Sect title="Přidat místnost">
        <div style={{ display: "flex", gap: 6 }}>
          <select value={addR} onChange={(e) => setAddR(e.target.value as RoomKind)} style={{ ...INPUT, flex: 1 }}>
            {(Object.keys(ROOM_INFO) as RoomKind[]).map((k) => <option key={k} value={k}>{ROOM_INFO[k].name}</option>)}
          </select>
          <button style={BTN_PRI} onClick={() => onAddRoom(addR)}>Přidat</button>
        </div>
      </Sect>
    </>
  );
  const tools = (
    <div style={{ display: "flex", gap: 6, margin: "8px 0" }}>
      <button style={BTN_SM} onClick={onRotate}>⟳ Otočit (R)</button>
      <button style={{ ...BTN_SM, color: "#b42318" }} onClick={onDelete}>Smazat</button>
    </div>
  );
  const size = (w: number, d: number, set: (w: number, d: number) => void) => (
    <div style={{ display: "flex", gap: 6 }}>
      <label style={{ flex: 1, fontSize: 12, color: "#475467" }}>Šířka<input type="number" step={0.5} value={w} onChange={(e) => set(num(e.target.value), d)} style={INPUT} /></label>
      <label style={{ flex: 1, fontSize: 12, color: "#475467" }}>Hloubka<input type="number" step={0.5} value={d} onChange={(e) => set(w, num(e.target.value, 0.3))} style={INPUT} /></label>
    </div>
  );

  if (selRoom) {
    return (
      <>
        {head}
        <Sect title="Vybraná místnost">
          <label style={{ fontSize: 12, color: "#475467" }}>Název<input value={selRoom.name} onChange={(e) => patchRoom(selRoom.id, { name: e.target.value })} style={INPUT} /></label>
          <label style={{ fontSize: 12, color: "#475467", display: "block", marginTop: 6 }}>Typ
            <select value={selRoom.kind} onChange={(e) => patchRoom(selRoom.id, { kind: e.target.value as RoomKind })} style={INPUT}>
              {(Object.keys(ROOM_INFO) as RoomKind[]).map((k) => <option key={k} value={k}>{ROOM_INFO[k].name}</option>)}
            </select>
          </label>
          <div style={{ marginTop: 6 }}>{size(selRoom.w, selRoom.d, (w, d) => patchRoom(selRoom.id, { w, d }))}</div>
          {tools}
          <Note>Vybranou místnost přetáhneš myší. Vybavení uvnitř se s ní nehýbe.</Note>
        </Sect>
      </>
    );
  }
  if (selFixture) {
    const f = selFixture;
    const shelfCats = ["Trvanlivé a koření", "Sladké a slané", "Nápoje", "Drogerie", "MOPRO", "Akční zboží", "TIKO"];
    const free = products.filter((x) => shelfCats.includes(x.category) && !assigned.has(x.id) && !x.rescue);
    const setDily = (dily: MapDil[]) => patchFix(f.id, { dily });
    return (
      <>
        {head}
        <Sect title="Vybrané vybavení">
          <label style={{ fontSize: 12, color: "#475467" }}>Název<input value={f.name} onChange={(e) => patchFix(f.id, { name: e.target.value })} style={INPUT} /></label>
          <div style={{ marginTop: 6 }}>{size(f.w, f.d, (w, d) => patchFix(f.id, { w, d }))}</div>
          {tools}
        </Sect>
        {f.sale && <Note>Slevový regál – zboží do něj přidáváš v Zboží → Slevy nebo přes Zebru, ne tady.</Note>}
        {f.kind === "regal" && !f.sale && (waiting.length > 0 || newGoods.length > 0) && (
          <div style={{ marginTop: 12, border: "2px solid #fedf89", background: "#fffcf0", borderRadius: 10, padding: 8 }}>
            <button onClick={() => setNewOpen((o) => !o)} style={{ ...BTN, width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", background: "#fef0c7", borderColor: "#fedf89", color: "#7a4a03", fontWeight: 800 }}>
              <span>📦 NOVÉ ZBOŽÍ ({waiting.length})</span><span>{newOpen ? "▾" : "▸"}</span>
            </button>
            {newOpen && (waiting.length ? (
              <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                <Note>Klikni na číslo dílu a zboží se do něj založí. Dokud novinka není v regálu, leží ve skladu a neprodává se.</Note>
                {waiting.map((x) => (
                  <div key={x.id} style={{ border: "1px solid #eaecf0", background: "#fff", borderRadius: 8, padding: "6px 8px" }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#101828" }}>{x.name}</div>
                    <div style={{ fontSize: 11.5, color: "#667085" }}>{x.category} · {x.price} Kč · ve skladu {x.warehouse} ks</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 5 }}>
                      {(f.dily ?? []).map((dl, j) => (
                        <button key={j} style={BTN_SM} onClick={() => setDily((f.dily ?? []).map((d, k) => (k === j ? { ...d, ids: [...d.ids, x.id] } : d)))}>→ {j + 1}. {dl.label}</button>
                      ))}
                      {!(f.dily ?? []).length && <span style={{ fontSize: 12, color: "#b42318" }}>Regál nemá díly – přidej díl níž.</span>}
                    </div>
                  </div>
                ))}
              </div>
            ) : <Note>Všechno nové zboží je rozložené 👍</Note>)}
          </div>
        )}
        {f.kind === "regal" && !f.sale && (
          <Sect title={`Díly regálu (${f.dily?.length ?? 0})`}>
            <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
              <button style={BTN_SM} disabled={(f.dily?.length ?? 0) >= 6} onClick={() => setDily([...(f.dily ?? []), dil(`Díl ${(f.dily?.length ?? 0) + 1}`, [])])}>＋ Přidat díl</button>
              <button style={BTN_SM} disabled={(f.dily?.length ?? 0) <= 1} onClick={() => setDily((f.dily ?? []).slice(0, -1))}>－ Ubrat poslední</button>
            </div>
            {(f.dily ?? []).map((dl, i) => (
              <div key={i} style={{ border: "1px solid #eaecf0", borderRadius: 8, padding: 8, marginBottom: 8 }}>
                <label style={{ fontSize: 12, color: "#475467" }}>{i + 1}. díl – druh zboží
                  <input value={dl.label} onChange={(e) => setDily((f.dily ?? []).map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} style={INPUT} />
                </label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, margin: "6px 0" }}>
                  {dl.ids.map((id) => {
                    const pr = products.find((x) => x.id === id);
                    return (
                      <span key={id} style={{ display: "inline-flex", alignItems: "center", gap: 4, background: "#eef4ff", color: "#1a3a8a", fontSize: 11.5, padding: "2px 4px 2px 8px", borderRadius: 12 }}>
                        {pr?.name ?? nameOfId(id)}
                        <button aria-label="Odebrat" onClick={() => setDily((f.dily ?? []).map((x, j) => (j === i ? { ...x, ids: x.ids.filter((y) => y !== id) } : x)))}
                          style={{ border: 0, background: "transparent", cursor: "pointer", color: "#1a3a8a", fontSize: 13, lineHeight: 1 }}>×</button>
                      </span>
                    );
                  })}
                  {!dl.ids.length && <span style={{ fontSize: 12, color: "#98a2b3" }}>Zatím prázdný</span>}
                </div>
                <select value="" onChange={(e) => { const id = e.target.value; if (id) setDily((f.dily ?? []).map((x, j) => (j === i ? { ...x, ids: [...x.ids, id] } : x))); }} style={INPUT}>
                  <option value="">+ Přidat zboží do dílu…</option>
                  {waiting.length > 0 && <optgroup label="📦 NOVÉ ZBOŽÍ">{waiting.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
                  {shelfCats.map((c) => {
                    const items = free.filter((x) => x.category === c);
                    return items.length ? <optgroup key={c} label={c}>{items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup> : null;
                  })}
                </select>
              </div>
            ))}
            <Note>Zboží může být jen v jednom dílu. Co nepřiřadíš do regálu, zůstane v chlazení nebo na místě podle své kategorie.</Note>
          </Sect>
        )}
      </>
    );
  }
  return (
    <>
      {head}
      {waiting.length > 0 && (
        <div style={{ marginTop: 12, border: "2px solid #fedf89", background: "#fffcf0", borderRadius: 10, padding: 8 }}>
          <div style={{ fontWeight: 800, color: "#7a4a03", fontSize: 13.5 }}>📦 NOVÉ ZBOŽÍ – čeká na místo ({waiting.length})</div>
          <Note>Vyber regál a v kategorii NOVÉ ZBOŽÍ 📦 ho rozlož do dílů.</Note>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {layout.fixtures.filter((x) => x.kind === "regal" && !x.sale).map((x) => <button key={x.id} style={BTN_SM} onClick={() => onPickFixture(x.id)}>{x.name}</button>)}
          </div>
          <div style={{ fontSize: 12, color: "#475467", marginTop: 6 }}>{waiting.map((x) => x.name).join(" · ")}</div>
        </div>
      )}
      <Sect title="Rozložení">
        <Note>{layout.rooms.length} místností · {layout.fixtures.length} kusů vybavení. Klikni na cokoli na mapě a uprav to.</Note>
        <button style={{ ...BTN_SM, color: "#b42318" }} onClick={onReset}>Obnovit výchozí rozložení</button>
      </Sect>
      {sel && <Note>Vybraná věc už neexistuje.</Note>}
    </>
  );
}