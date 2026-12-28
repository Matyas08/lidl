"use client";
// Mapa prodejny: 2D plán a stavěcí režim (StoreMap) + 3D pohled (Store3D).
// Vzniklo spojením souborů: StoreMap, Store3D.
import { OSA_INFO, osaPlaces } from "./zbozi";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { OsaAxis, OsaProduct, OsaTag, OsyState } from "./zbozi";
import type { CSSProperties, ReactNode } from "react";
import * as THREE from "three";
import { askConfirm } from "./design";
import * as BGU from "three/examples/jsm/utils/BufferGeometryUtils.js";

/* ======================= StoreMap ======================= */
// Obchod – 3D mapa prodejny (CSS 3D, bez dalších knihoven) se stavěcím režimem.
// Rozložení (místnosti + vybavení) a stav mapy (špína, pucka, výkup lahví, samoobsluha, přejímka)
// drží page.tsx přes usePersisted a posílá je sem. Úkoly z mapy dokončuje page.tsx (mapJobsDue / mapFinishJobs).







/* ---------- Typy ---------- */

type Cat = string; // kategorie zboží z page.tsx (MOPRO, TIKO, …)

export type MapProduct = {
  id: string; name: string; category: Cat; price: number;
  shelf: number; min: number; max: number; warehouse: number;
  shelfLife: number; expires: number; discount: boolean;
  ordered: number; orderAt: number | null; rescue?: boolean;
  promo?: { name: string; from: number; until: number }; // akční zboží
  osa?: OsaTag; // zboží na akční ose
  novinka?: number; // nové zboží po přestavbě – den, kdy se dostalo do regálu
  discountPct?: number;
};
export type MapEquip = { id: string; name: string; kind: string; broken: boolean; fixAt?: number; fixBy?: string; fault?: string };
export type MapTask = { id: string; productId: string; employeeId: string; startMs?: number; durationMs?: number };
export type MapWorker = { id: string; name: string; position: string; cash: boolean; brk?: string };

// Člověk na směně pro mapu: co právě dělá a mezi čím chodí. to = druh vybavení, "p:zboží" (jeho regál), "dirt:špína" nebo "room:místnost".
export type StaffPin = { id: string; name: string; role: "lead" | "sklad" | "pekar" | "fresh" | "zam"; act: string; to: string[]; tool?: "paletak" | "prepravka" };
export type RoomKind = "plocha" | "vestibul" | "sklad" | "pucko" | "rampa" | "pekarna" | "tomra" | "zazemi" | "kancelar";
export type MapRoom = { id: string; kind: RoomKind; name: string; x: number; y: number; w: number; d: number };
export type FixKind =
  | "regal" | "mopro" | "maso" | "oz" | "akce" | "mrazak" | "pec" | "pecivo" | "kasa" | "sco" | "vykup" | "dvere"
  | "vozik" | "pucka" | "mop" | "paleta" | "skladregal" | "chladbox" | "mriz" | "kamion" | "stul" | "skrinky" | "trezor" | "tiskarna" | "lis";
export type MapDil = { label: string; ids: string[] };
export type MapFixture = { id: string; kind: FixKind; name: string; x: number; y: number; w: number; d: number; dily?: MapDil[]; equipIds?: string[]; sale?: boolean; osa?: OsaAxis }; // sale = slevový regál (zboží ze slevových kategorií)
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
  pucky?: number; // kolik pucek je na prodejně a funguje (Zboží → Vybavení); bez údaje 1, 0 = jen mop
  battery: number; water: number; // pucka: baterie a špinavá voda v %
  bottles: number; // zaplnění vaku ve výkupu lahví v %
  mat: number; // rohož ve vestibulu – jak je mokrá / špinavá (0–100)
  recvDay: number; // den, kdy proběhla poslední přejímka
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
  akce: { name: "TROSO – akční osa", w: 8, d: 3, h: 30, color: "#f2c94c", cats: ["Akční zboží"], build: true },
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
export const defaultLayout = (): StoreLayout => osyLayout({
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
// Pucka jde použít: je tu, je nabitá, má čistou vodu a není na ní víc lidí, než kolik je pucek.
const puckaCan = (s: MapState, jobs: MapJob[]) =>
  s.battery >= 15 && s.water < 90 && !jobs.some((j) => j.kind === "charge") && jobs.filter((j) => j.tool === "pucka").length < (s.pucky ?? 1);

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
  if (s.battery < 15 && s.pucky !== 0 && !has((j) => j.kind === "charge" || j.tool === "pucka")) {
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
  const puckaFree = () => puckaCan(s, all());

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
  if (s.water >= 90 && s.pucky !== 0 && !has((j) => j.kind === "empty" || j.tool === "pucka")) { const w = take(false); if (w) add("empty", "pucka", w, 2); }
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
      if (j.tool === "pucka") next = { ...next, battery: clamp(next.battery - 12 / Math.max(1, next.pucky ?? 1), 0, 100), water: clamp(next.water + 15 / Math.max(1, next.pucky ?? 1), 0, 100) };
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

/* ---------- Akční osy: rozložení ---------- */

export const osaOf = (f: { kind: string; osa?: OsaAxis }): OsaAxis | null => (f.kind === "akce" ? f.osa ?? "troso" : null);
const OSA_NAME: Record<OsaAxis, string> = { mopro: "Akční osa MOPRO", maso: "Akční osa MASO", pekarna: "Akční osa pekárna", troso: "TROSO – akční osa" };
// Konec MOPRA, masa a pečiva se oddělí na akční osu a z akčního ostrova se stane samostatný regál TROSO.
// Kde už osa je, nic se nemění. Osa je vždycky na pravém / dolním konci, jako v náčrtu.
export function osyLayout(l: StoreLayout): StoreLayout {
  let fx = l.fixtures.map((f) => (f.kind === "akce" && !f.osa ? { ...f, osa: "troso" as OsaAxis, name: /ostrov/i.test(f.name) ? f.name.replace(/Akční ostrov/i, OSA_NAME.troso) : f.name } : f));
  const has = (a: OsaAxis) => fx.some((f) => f.osa === a);
  ([["mopro", "mopro", 0.25, 9], ["maso", "maso", 0.45, 9], ["pecivo", "pekarna", 0.33, 5]] as const).forEach(([kind, axis, part, maxL]) => {
    if (has(axis)) return;
    const src = fx.filter((f) => f.kind === kind).sort((a, b) => Math.max(b.w, b.d) - Math.max(a.w, a.d))[0];
    if (!src) return;
    const along = src.w >= src.d, len = along ? src.w : src.d;
    if (len < 4) return;
    const cut = Math.round(clamp(len * part, 1.5, maxL) * 2) / 2, rest = len - cut;
    fx = fx.map((f) => (f.id === src.id ? (along ? { ...f, w: rest } : { ...f, d: rest }) : f));
    fx.push({ id: `f-osa-${axis}`, kind: "akce", osa: axis, name: OSA_NAME[axis], x: along ? src.x + rest : src.x, y: along ? src.y : src.y + rest, w: along ? cut : src.w, d: along ? src.d : cut });
  });
  // TROSO: dlouhý regál. Prodlouží se, jen když vedle něj nic nestojí.
  const plocha = l.rooms.find((r) => r.kind === "plocha");
  if (!has("troso")) fx.push({ id: "f-akce", kind: "akce", osa: "troso", name: OSA_NAME.troso, x: 21, y: 22, w: 6, d: 3 });
  const tr = fx.find((f) => f.osa === "troso")!;
  if (tr.w >= tr.d && tr.w < 12) {
    const free = (x: number, w: number) => (!plocha || (x >= plocha.x + 0.5 && x + w <= plocha.x + plocha.w - 0.5))
      && !fx.some((f) => f.id !== tr.id && x < f.x + f.w + 1.2 && x + w + 1.2 > f.x && tr.y < f.y + f.d + 0.8 && tr.y + tr.d + 0.8 > f.y)
      && !l.rooms.some((r) => r.kind !== "plocha" && x < r.x + r.w && x + w > r.x && tr.y < r.y + r.d && tr.y + tr.d > r.y);
    find: for (let w = 14; w > tr.w; w -= 1) for (let s = 0; s <= w - tr.w; s += 0.5) if (free(tr.x - s, w)) { fx = fx.map((f) => (f.id === tr.id ? { ...f, x: tr.x - s, w } : f)); break find; }
  }
  return { ...l, fixtures: fx };
}

const kc = (n: number) => `${Math.round(n)} Kč`;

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
      <div style={{ ...face, inset: 0, width: w, height: d, transform: `translateZ(${h}px)`, background: stripes ? pattern : color, boxShadow: selected ? "0 0 0 3px #0050aa inset" : undefined, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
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
  const c = { red: "#d92d20", amber: "#dc8a07", blue: "#0050aa", green: "#16a34a" }[tone];
  return <span style={{ display: "inline-block", background: c, color: "#fff", fontSize: 11, fontWeight: 800, padding: "2px 7px", borderRadius: 10, boxShadow: "0 2px 6px rgba(0,0,0,.25)" }}>{text}</span>;
};

/* ---------- Hlavní komponenta ---------- */

export type StoreMapProps = {
  layout: StoreLayout; setLayout: (fn: (l: StoreLayout) => StoreLayout) => void;
  state: MapState; setState: (fn: (s: MapState) => MapState) => void;
  products: MapProduct[]; equipment: MapEquip[]; tasks: MapTask[];
  workers: MapWorker[]; // kdo je teď na směně
  staff?: StaffPin[]; // co kdo právě dělá (postavičky na mapě)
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
  osy?: OsyState; // akční osy – co čeká na postavení a co na nich stojí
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
const BTN_PRI: CSSProperties = { ...BTN, background: "#0050aa", borderColor: "#0050aa", color: "#fff" };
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
    // Akční osa: jen zboží z té osy. Na regálu TROSO stojí i sezónní zboží z centrály (Vánoce, Silvestr…).
    const osa = osaOf(f);
    if (osa) return products.filter((p) => (p.osa ? p.osa.axis === osa : osa === "troso" && p.category === "Akční zboží") && !assigned.has(p.id) && !saleSet.has(p.id));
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
  const firstVykup = layout.fixtures.find((f) => f.kind === "vykup")?.id;
  // Pás na lahve od piva (v Tomře); když ho prodejna nemá, ukazuje se u výkupu.
  const beltId = layout.fixtures.find((f) => f.kind === "vykup" && /pás/i.test(f.name))?.id ?? firstVykup;
  const firstPaleta = layout.fixtures.find((f) => f.kind === "paleta")?.id;
  const puckaReady = layout.fixtures.some((f) => f.kind === "pucka") && puckaCan(state, state.jobs);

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
      if (state.pucky === 0) return ({ tone: "red", text: "🔧 pucka není" });
      if (charging) return ({ tone: "blue", text: "🔋 nabíjí" });
      if (state.battery < 15 || state.water >= 90) return ({ tone: "amber", text: state.battery < 15 ? "🔋 vybitá" : "plná voda" });
    }
    if (f.kind === "vozik" && (state.carts ?? 0) >= OUT_LIMIT.carts) return ({ tone: (state.carts ?? 0) >= 25 ? "red" : "amber", text: `🛒 venku ${state.carts}` });
    if (f.kind === "dvere" && (state.snow ?? 0) >= OUT_LIMIT.snow) return ({ tone: (state.snow ?? 0) >= 70 ? "red" : "amber", text: "❄ posypat vchod" });
    const osaF = osaOf(f);
    if (osaF && props.osy?.pend[osaF]) return ({ tone: "amber", text: "🏷 nová akce" });
    if (osaF) { // vyprodaná akce není problém – hlásí se jen prošlé a zboží, které jde doplnit ze skladu
      const here = productsOf(f);
      if (worst(here, day) === "expired") return ({ tone: "red", text: "! Prošlé" });
      if (here.some((x) => taskOf(x.id))) return ({ tone: "blue", text: "↻ doplňuje se" });
      return here.some((x) => x.shelf === 0 && x.warehouse > 0) ? ({ tone: "amber", text: "Doplnit akci" }) : null;
    }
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
  /* --- lidé ze směny: skutečná práce → místa, mezi kterými chodí --- */
  const staffKey = (props.staff ?? []).map((x) => `${x.id}|${x.act}|${x.to.join(",")}|${x.tool ?? ""}`).join(";");
  const staff3d = useMemo((): Staff3D[] => {
    const open = staffGrid(layout);
    return (props.staff ?? []).map((w) => {
      const seed = [...w.id].reduce((n, c) => n + c.charCodeAt(0), 0);
      const spots = w.to.flatMap((t, i): { x: number; y: number }[] => {
        if (t.startsWith("dirt:")) { const d = state.dirt.find((q) => q.id === t.slice(5)); return d ? [{ x: d.x, y: d.y }] : []; }
        if (t.startsWith("room:")) {
          const rm = layout.rooms.find((q) => q.kind === t.slice(5));
          const c = rm ? open.cells.filter((q) => inside(q.x, q.y, rm, -0.4)) : [];
          return c.length ? [c[(seed * 7) % c.length]] : [];
        }
        const all = t.startsWith("p:") ? layout.fixtures.filter((f) => productsOf(f).some((q) => q.id === t.slice(2))) : layout.fixtures.filter((f) => f.kind === t);
        if (!all.length) return [];
        const f = all[(seed + i) % all.length];
        const near = open.cells.filter((q) => inside(q.x, q.y, f, 1.1));
        return near.length ? [near[(seed * 13 + i * 5) % near.length]] : [];
      });
      return { id: w.id, name: w.name, act: w.act, role: w.role, tool: w.tool, spots };
    }).filter((w) => w.spots.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffKey, layout]);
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

  if (!build) staff3d.forEach((w, i) => { const p0 = w.spots[Math.floor(now / 9000 + i) % w.spots.length]; people.push({ key: `s${w.id}`, x: p0.x, y: p0.y, z: 1, color: STAFF_COLOR[w.role], slow: false }); });

  /* --- vykreslení scény --- */
  const roomZ = (i: number) => i * 0.4;
  const scene = (
    <div style={{ position: "absolute", left: `calc(50% + ${pan.x}px)`, top: `calc(50% + ${pan.y}px)`, width: 0, height: 0, transform: `scale(${zoom})`, transformStyle: "preserve-3d" }}>
      <div style={{
        position: "absolute", left: (-W * CELL) / 2, top: (-D * CELL) / 2, width: W * CELL, height: D * CELL,
        transform: `rotateX(${tilt}deg) rotateZ(${rot}deg)`, transformStyle: "preserve-3d",
        background: build ? `repeating-linear-gradient(0deg, rgba(0,80,170,.10) 0 1px, transparent 1px ${CELL}px), repeating-linear-gradient(90deg, rgba(0,80,170,.10) 0 1px, transparent 1px ${CELL}px), #f7f9fc` : "#e9edf2",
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
                outline: selected ? "3px solid #0050aa" : info.wall ? "2px solid #8a94a3" : "1px dashed #8a94a3", outlineOffset: -1,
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
              <div style={{ position: "absolute", inset: 0, borderRadius: "50%", background: DIRT_INFO[d.kind].color, opacity: 0.85, outline: selected ? "3px solid #0050aa" : undefined }} />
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
      onReset={async () => { if (await askConfirm("Vrátit rozložení prodejny do výchozího stavu podle náčrtu?")) { setLayout(() => defaultLayout()); setSel(null); } }} />
  ) : (
    <InfoPanel {...props} sel={sel} setSel={setSel} productsOf={productsOf} equipOf={equipOf} freeWorkers={freeWorkers}
      now={now} taskOf={taskOf} jobOn={jobOn} startJob={startJob} puckaReady={puckaReady} charging={charging} recvDue={recvDue} />
  );

  const dirtN = state.dirt.length;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <div style={{ display: "inline-flex", border: "1px solid #d0d5dd", borderRadius: 9, overflow: "hidden" }}>
          {([["Prohlížení", false], ["Stavěcí režim", true]] as const).map(([t, b]) => (
            <button key={t} onClick={() => { setBuild(b); setSel(null); }} style={{ ...BTN, border: 0, borderRadius: 0, background: build === b ? "#0050aa" : "#fff", color: build === b ? "#fff" : "#344054" }}>{t}</button>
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
        <Chip tone={state.battery < 15 || state.pucky === 0 ? "red" : "green"} text={state.pucky === 0 ? "Pucka není – jen mop" : `Pucka ${(state.pucky ?? 1) > 1 ? `${state.pucky}× ` : ""}${Math.round(state.battery)} %${charging ? " ⚡" : ""}`} />
        <Chip tone={state.bottles >= 100 ? "red" : state.bottles >= 85 ? "amber" : "green"} text={`Výkup ${Math.round(state.bottles)} %`} />
        {state.sco.length > 0 && <Chip tone="amber" text={`Samoobsluha: ${state.sco.length}`} />}
        {(state.carts ?? 0) >= OUT_LIMIT.carts && <Chip tone={(state.carts ?? 0) >= 25 ? "red" : "amber"} text={`Vozíky venku: ${state.carts}`} />}
        {(state.snow ?? 0) >= OUT_LIMIT.snow && <Chip tone={(state.snow ?? 0) >= 70 ? "red" : "amber"} text="❄ Neposypaný vchod" />}
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "stretch", flexWrap: "wrap" }}>
        {show3d ? (
          <div style={{ position: "relative", flex: "1 1 560px", minWidth: 320, height: 640, overflow: "hidden", borderRadius: 12, border: "1px solid #d5dce5", background: "#cfe3f5", userSelect: "none" }}>
            <Store3DMemo staff={staff3d} key={q3d} quality={q3d} osy={props.osy} onSlow={() => { const nq: Q3D = q3d === "high" ? "low" : "min"; setQuality(nq); props.setNotice(`3D mapa se na tomhle počítači sekala – kvalita snížena na ${nq === "low" ? "střední" : "úspornou"}. Změnit jde tlačítkem Kvalita v liště.`); }}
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
      <div style={{ height: 5, background: "#e4e7ec", borderRadius: 3, marginTop: 3 }}><div style={{ width: `${pct}%`, height: 5, background: "#0050aa", borderRadius: 3 }} /></div>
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
                {x.shelf < x.max && x.warehouse === 0 && <span style={{ fontSize: 12, color: x.promo ? "#667085" : "#b42318" }}>{x.promo ? "Víc už není – akční zboží se nedoobjednává." : "Ve skladu nic není – objednej v Zásobách."}</span>}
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
                : <Note>Pucka teď nejde použít ({state.pucky === 0 ? "je rozbitá nebo v opravě – půjč si náhradu ve Zboží → Vybavení" : p.charging ? "nabíjí se" : state.battery < 15 ? "vybitá baterie" : state.water >= 90 ? "plná špinavá voda" : "někdo s ní už jezdí"}). Najdeš ji v Tomře.</Note>}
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
    akce: "Akce ze středy a neděle. Nová přijde dopředu, stará se posune dál a prodávají se obě.",
    pec: "Pec v pekárně – 4 druhy pečiva najednou. Každá další pec přidá 4 místa; když se jedna porouchá, peče se dál v ostatních.",
    kasa: "Pokladna. Fronty a uzávěrku řešíš v Provozu.",
  };
  return (
    <>
      {back}
      <H title={f.name} sub={intro[f.kind]} />
      <EquipBox list={eq} p={p} />
      {HACCP_UNITS.some((u) => u.fix === f.kind) && <HaccpPanel unit={HACCP_UNITS.find((u) => u.fix === f.kind)!} p={p} />}
      {f.kind === "akce" && <OsaPanel f={f} p={p} />}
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
            {[["Docházka", "Plán směn"], ["E-maily", "Komunikace"], ["Reporty", "Reporty"], ["Trezor a uzávěrky", "Trezor"], ["Uzávěrka měsíce", "Uzávěrka měsíce"]].map(([t, pg]) => (
              <button key={pg} style={BTN_SM} onClick={() => p.onOpenPage(pg)}>{t}</button>
            ))}
          </div>
        </Sect>
      )}
      {list.length > 0 && (f.kind !== "akce" || list.some((x) => !x.osa)) && (
        <Sect title={f.kind === "akce" ? "Sezónní zboží" : "Zboží"}>
          {low.length > 0 && <button style={{ ...BTN_SM, marginBottom: 8 }} onClick={() => p.onRestockMany(low.map((x) => x.id))}>Doplnit vše, co dochází ({low.length})</button>}
          <ProductList list={f.kind === "akce" ? list.filter((x) => !x.osa) : list} p={p} />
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
    const list = p.productsOf(f).filter((x) => !x.osa || lvlOf(x, day) === "expired" || (x.warehouse > 0 && x.shelf <= x.min));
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
              <div style={{ color: job || t ? "#1a3a8a" : "#16743a" }}>{(p.staff ?? []).find((x) => x.id === w.id)?.act ?? (job ? JOB_VERB[job.kind] : t ? "Doplňuje zboží" : "Na pokladně")}</div>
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
            {[["Přehled", "Přehled"], ["Docházka", "Plán směn"], ["Zaměstnanci", "Zaměstnanci"], ["E-maily", "Komunikace"], ["Reporty", "Reporty"], ["Statistiky", "Statistiky"], ["Trezor a uzávěrky", "Trezor"], ["Uzávěrka měsíce", "Uzávěrka měsíce"]].map(([t, pg]) => (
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
  if (state.pucky === 0) return <Sect title="Pucka"><Note>Pucka je rozbitá nebo v opravě, vytírá se jen mopem. Opravu a půjčení náhrady najdeš ve Zboží → Vybavení.</Note></Sect>;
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

function OsaPanel({ f, p }: { f: MapFixture; p: InfoProps }) {
  const axis = osaOf(f)!, info = OSA_INFO[axis], osy = p.osy;
  if (!osy) return null;
  const pend = osy.pend[axis], b = osy.built[axis], places = osaPlaces(axis, osy, p.products as (MapProduct & OsaProduct)[]);
  return (
    <>
      {pend && (
        <div style={{ border: "1px solid #f5c518", background: "#fffbeb", borderRadius: 8, padding: "8px 10px", marginBottom: 10, fontSize: 13, color: "#344054" }}>
          <strong>📦 Nová akce čeká na paletě</strong>
          <div style={{ fontSize: 12.5, marginTop: 2 }}>{pend.items.map((x) => x.name).join(", ")}</div>
        </div>
      )}
      <button style={{ ...(pend ? BTN_PRI : BTN), marginBottom: 6 }} onClick={() => p.onOpenPage("Akční osy")}>{pend ? "Postavit novou akci" : "Otevřít Akční osy"}</button>
      {b && !pend && <Note>Osa je postavená na {b.score} %.</Note>}
      {info.places.map((name, i) => {
        const pl = places[i];
        return pl ? (
          <Sect key={name} title={name}>
            {pl.items.length ? <ProductList list={pl.items} p={p} /> : <Note>Vyprodáno.</Note>}
          </Sect>
        ) : null;
      })}
    </>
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
                      <span key={id} style={{ display: "inline-flex", alignItems: "center", gap: 4, background: "#e8f0f9", color: "#1a3a8a", fontSize: 11.5, padding: "2px 4px 2px 8px", borderRadius: 12 }}>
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

/* ======================= Store3D ======================= */
// Realistický 3D pohled na prodejnu (WebGL přes three.js): světla, stíny, odrazy, regály se skutečným zbožím,
// chladicí vitríny se sklem, pokladny s pásy, zákazníci a fronty. Data a rozložení posílá StoreMap.tsx.
// Stavěcí režim zůstává v jednodušším pohledu (StoreMap), tady se jen prohlíží a kliká.








export type Q3D = "high" | "low" | "min";
export type Sel3D = { type: "room" | "fixture" | "dirt"; id: string } | null;
export type Mark3D = { tone: "red" | "amber" | "blue" | "green"; text: string };

/* ---------- Lidé ze směny na mapě ---------- */
type Staff3D = { id: string; name: string; act: string; role: StaffPin["role"]; tool?: StaffPin["tool"]; spots: { x: number; y: number }[] };
const STAFF_COLOR: Record<StaffPin["role"], string> = { lead: "#0b2e6b", sklad: "#e8730c", pekar: "#f4f1ea", fresh: "#2e8b3d", zam: "#1d4ed8" };
// Mřížka 1 × 1 m: kudy se dá chodit (v místnostech a ne přes vybavení).
type Grid = { W: number; D: number; ok: Uint8Array; cells: { x: number; y: number }[] };
function staffGrid(l: StoreLayout): Grid {
  const W = Math.ceil(Math.max(1, ...l.rooms.map((r) => r.x + r.w))) + 1, D = Math.ceil(Math.max(1, ...l.rooms.map((r) => r.y + r.d))) + 1;
  const ok = new Uint8Array(W * D), cells: { x: number; y: number }[] = [];
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) {
    const x = i + 0.5, y = j + 0.5;
    if (l.fixtures.some((f) => f.kind !== "mriz" && inside(x, y, f, -0.05))) continue;
    const room = l.rooms.some((r) => inside(x, y, r));
    ok[j * W + i] = room ? 1 : 2; // 2 = mezera mezi místnostmi, jde projít, ale nerado
    if (room) cells.push({ x, y });
  }
  return { W, D, ok, cells };
}
// Nejkratší cesta kolem regálů (Dijkstra na mřížce). Když cesta není, jde se rovně.
function staffPath(g: Grid, a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number }[] {
  const { W, D, ok } = g, idx = (p: { x: number; y: number }) => clamp3(Math.floor(p.y), 0, D - 1) * W + clamp3(Math.floor(p.x), 0, W - 1);
  const from = idx(a), to = idx(b);
  if (from === to) return [b];
  const dist = new Float32Array(W * D).fill(1e9), prev = new Int32Array(W * D).fill(-1), buckets: number[][] = [[from]];
  dist[from] = 0;
  // cena kroku: rovně 2, šikmo 3, mimo místnost 5× víc – celá čísla, takže stačí přihrádky místo haldy
  for (let c = 0; c < buckets.length; c++) {
    const q = buckets[c];
    if (!q) continue;
    for (const n of q) {
      if (dist[n] !== c) continue;
      if (n === to) { c = buckets.length; break; }
      const x = n % W, y = Math.floor(n / W);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= D) continue;
        const m = ny * W + nx;
        if (!ok[m] && m !== to) continue;
        if (dx && dy && (!ok[y * W + nx] || !ok[ny * W + x])) continue; // ne přes roh regálu
        const v = c + (dx && dy ? 3 : 2) * (ok[m] === 2 ? 5 : 1);
        if (v < dist[m]) { dist[m] = v; prev[m] = n; (buckets[v] ??= []).push(m); }
      }
    }
  }
  if (prev[to] < 0) return [b];
  const path: { x: number; y: number }[] = [b];
  for (let n = prev[to]; n >= 0 && n !== from; n = prev[n]) path.unshift({ x: (n % W) + 0.5, y: Math.floor(n / W) + 0.5 });
  return path.filter((p, i) => { const q = path[i - 1], z = path[i + 1]; return !q || !z || Math.abs((p.x - q.x) * (z.y - p.y) - (p.y - q.y) * (z.x - p.x)) > 0.01; });
}

type Props = {
  layout: StoreLayout; state: MapState; products: MapProduct[]; equipment: MapEquip[];
  day: number; hour: number;
  productsOf: (f: MapFixture) => MapProduct[];
  markerInfo: (f: MapFixture) => Mark3D | null;
  sel: Sel3D; onPick: (s: Sel3D) => void;
  rot: number; tilt: number; zoom: number; pan: { x: number; y: number };
  setRot: (fn: (v: number) => number) => void; setTilt: (fn: (v: number) => number) => void;
  setZoom: (fn: (v: number) => number) => void; setPan: (fn: (v: { x: number; y: number }) => { x: number; y: number }) => void;
  walkPoints: { x: number; y: number }[]; shoppers: number; openTills: number; queueTotal: number;
  staff: Staff3D[]; // lidé ze směny
  onFail: () => void;
  quality: Q3D; // high = stíny, odrazy; low = bez stínů, jednodušší materiály; min = úsporná pro slabé PC
  pinKey: string; // změna značek nad vybavením (aby se komponenta nepřekreslovala každou sekundu)
  osy?: OsyState; // akční osy (co je nové a co stará akce)
  onSlow: () => void; // vysoká kvalita se nestíhá – přepnout na rychlou
};

/* ---------- Pomocné ---------- */

const clamp3 = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const hashStr = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; };
const rnd01 = (s: string) => (hashStr(s) % 10000) / 10000;
const PIN: Record<Mark3D["tone"], string> = { red: "#d92d20", amber: "#dc8a07", blue: "#2463eb", green: "#16a34a" };

// Výška vybavení v metrech (1 políčko mřížky ≈ 1 m).
const HEIGHT: Record<FixKind, number> = {
  regal: 2.0, mopro: 2.1, maso: 1.05, oz: 1.0, akce: 1.2, mrazak: 0.9, pec: 1.9, pecivo: 1.8, kasa: 0.95, sco: 1.35, vykup: 1.95,
  dvere: 2.5, vozik: 1.0, pucka: 1.0, mop: 1.25, paleta: 1.3, skladregal: 3.0, chladbox: 2.7, mriz: 2.6, kamion: 3.4, stul: 0.75,
  skrinky: 1.9, trezor: 1.0, tiskarna: 1.1, lis: 2.2,
};
const WALL_H = 3.0;

// Barvy obalů podle kategorie (z nich se losuje podle zboží, aby každé mělo svou barvu).
const PACK: Record<string, string[]> = {
  "MOPRO": ["#f5f7fa", "#2f6fd6", "#f2c94c", "#e8e1d0", "#d64545", "#7fb3e6", "#ffffff"],
  "TIKO": ["#cfe8f7", "#2b6cb0", "#f5f7fa", "#86c5e8", "#e53e3e"],
  "MASO": ["#c0392b", "#e57373", "#d98880", "#a93226", "#f1c6b9"],
  "Ovoce a zelenina": ["#d62828", "#f77f00", "#fcbf49", "#6a994e", "#a7c957", "#8e44ad"],
  "Pečivo": ["#c8894b", "#a86b32", "#d9a066", "#8b5a2b", "#e3b778"],
  "Trvanlivé a koření": ["#b5651d", "#f2c94c", "#d64545", "#5d8a3a", "#e8d5a9", "#2f6fd6"],
  "Sladké a slané": ["#6b2fa0", "#d64545", "#f2c94c", "#8b4513", "#e67e22", "#1f7a4d"],
  "Nápoje": ["#2e8b57", "#1e6fb8", "#e67e22", "#c0392b", "#9fd3e6", "#f1c40f"],
  "Drogerie": ["#ff8fb1", "#4aa3df", "#ffffff", "#7bc96f", "#9b59b6", "#f39c12"],
  "Akční zboží": ["#e74c3c", "#3498db", "#f1c40f", "#2ecc71", "#9b59b6", "#e67e22", "#34495e"],
};
const packColor = (p: MapProduct) => { const l = PACK[p.category] ?? PACK["Akční zboží"]; return l[hashStr(p.id) % l.length]; };

/* ---------- Textury kreslené do plátna (nic se nestahuje) ---------- */

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d") as CanvasRenderingContext2D;
  draw(g);
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; }
  (t as unknown as { colorSpace: string }).colorSpace = "srgb";
  return t;
}
const noise = (g: CanvasRenderingContext2D, w: number, h: number, n: number, a: number) => {
  for (let i = 0; i < n; i++) {
    const v = Math.floor(Math.random() * 255);
    g.fillStyle = `rgba(${v},${v},${v},${a})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
};
// Podlaha: velkoformátová dlažba, beton, dřevo, asfalt, tráva – každá místnost má svou. Jedno opakování = 4 m.
type FloorKind = RoomKind | "ground" | "grass" | "slab";
const FLOOR_M = 4;
function floorTex(kind: FloorKind): THREE.CanvasTexture {
  return canvasTex(512, 512, (g) => {
    const base: Record<string, string> = { plocha: "#dedbd3", vestibul: "#b9bec4", sklad: "#aaa8a2", pucko: "#a3a19a", rampa: "#85878a", pekarna: "#d9c7ab", tomra: "#b6c2c9", zazemi: "#c4cfbf", kancelar: "#b18a5c", ground: "#5a5d61", grass: "#5f7d45", slab: "#9b9d9e" };
    g.fillStyle = base[kind] ?? "#ddd";
    g.fillRect(0, 0, 512, 512);
    const tiles = kind === "plocha" || kind === "vestibul" || kind === "pekarna" || kind === "tomra" || kind === "zazemi";
    if (tiles) {
      // dlaždice se jemně liší odstínem, mezi nimi je tenká spára
      const n = kind === "plocha" || kind === "vestibul" ? 5 : 10, s = 512 / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const v = rnd01(`${kind}${i}-${j}`);
        g.fillStyle = v < 0.5 ? `rgba(255,255,255,${0.16 * (0.5 - v)})` : `rgba(60,50,40,${0.16 * (v - 0.5)})`;
        g.fillRect(i * s, j * s, s, s);
      }
      noise(g, 512, 512, 2600, 0.035);
      g.strokeStyle = "rgba(70,66,60,.30)"; g.lineWidth = 2;
      for (let i = 0; i <= n; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, 512); g.moveTo(0, i * s); g.lineTo(512, i * s); g.stroke(); }
    } else if (kind === "kancelar") {
      for (let y = 0; y < 16; y++) {
        const off = rnd01(`prkno${y}`) * 512;
        for (let k = 0; k < 2; k++) { const v = rnd01(`p${y}${k}`); g.fillStyle = `rgba(${v < 0.5 ? "255,230,190" : "60,30,10"},${0.05 + v * 0.12})`; g.fillRect((off + k * 256) % 512, y * 32, 256, 32); }
        g.strokeStyle = "rgba(60,35,15,.35)"; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(0, y * 32); g.lineTo(512, y * 32); g.moveTo(off % 512, y * 32); g.lineTo(off % 512, y * 32 + 32); g.stroke();
      }
    } else {
      // beton, asfalt, tráva: velké nepravidelné skvrny a jemné zrno
      for (let i = 0; i < 46; i++) {
        const x = rnd01(`${kind}x${i}`) * 512, y = rnd01(`${kind}y${i}`) * 512, rr = 30 + rnd01(`${kind}r${i}`) * 70;
        [-512, 0, 512].forEach((ox) => [-512, 0, 512].forEach((oy) => {
          const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rr);
          const c = i % 2 ? "255,255,255" : "0,0,0";
          gr.addColorStop(0, `rgba(${c},${kind === "grass" ? 0.03 : 0.07})`); gr.addColorStop(1, `rgba(${c},0)`);
          g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
        }));
      }
      noise(g, 512, 512, 9000, kind === "grass" ? 0.06 : 0.07);
      if (kind === "sklad" || kind === "pucko" || kind === "slab") { g.strokeStyle = "rgba(50,50,50,.28)"; g.lineWidth = 2; g.strokeRect(0, 0, 512, 512); }
    }
  });
}
// Textury se kreslí jen jednou a sdílí se mezi přestavbami scény (kreslení do plátna je pomalé).
const TEX_CACHE = new Map<string, THREE.CanvasTexture>();
const cachedTex = (key: string, make: () => THREE.CanvasTexture) => {
  let t = TEX_CACHE.get(key);
  if (!t) { t = make(); TEX_CACHE.set(key, t); }
  return t;
};
function signTex(lines: string[], bg = "#1f3f8f", fg = "#ffffff"): THREE.CanvasTexture {
  return canvasTex(512, 128, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
    g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(0, 118, 512, 10);
    g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle";
    if (lines.length === 1) { g.font = "bold 52px Arial, sans-serif"; g.fillText(lines[0], 256, 66, 490); }
    else { g.font = "bold 40px Arial, sans-serif"; g.fillText(lines[0], 256, 42, 490); g.font = "28px Arial, sans-serif"; g.fillText(lines[1], 256, 92, 490); }
  }, false);
}

// Měkký stín pod vybavením (tmavá skvrna s rozmazaným okrajem) – drží věci „na zemi“ i bez počítaných stínů.
const shadowTex = () => canvasTex(128, 128, (g) => {
  const im = g.createImageData(128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const dx = Math.max(0, Math.abs(x - 63.5) / 63.5 - 0.62) / 0.38, dy = Math.max(0, Math.abs(y - 63.5) / 63.5 - 0.62) / 0.38;
    const k = clamp3(1 - Math.hypot(dx, dy), 0, 1);
    im.data[(y * 128 + x) * 4 + 3] = 150 * k * k * (3 - 2 * k);
  }
  g.putImageData(im, 0, 0);
}, false);
// Kruhová záře (světlo lampy na asfaltu).
const poolTex = () => canvasTex(128, 128, (g) => {
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(255,255,255,.9)"); gr.addColorStop(0.45, "rgba(255,255,255,.28)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
}, false);
// Sníh: nepravidelné bílé závěje.
const snowTex = () => canvasTex(256, 128, (g) => {
  for (let i = 0; i < 90; i++) {
    const x = 34 + rnd01(`sx${i}`) * 188, y = 30 + rnd01(`sy${i}`) * 68, rr = 10 + rnd01(`sr${i}`) * 18;
    const gr = g.createRadialGradient(x, y, 0, x, y, rr);
    gr.addColorStop(0, "rgba(255,255,255,.75)"); gr.addColorStop(0.6, "rgba(255,255,255,.4)"); gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
  }
}, false);
// Rozmazaný odraz zářivky v naleštěné podlaze.
const streakTex = () => canvasTex(64, 256, (g) => {
  const im = g.createImageData(64, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 64; x++) {
    const a = Math.exp(-(((x - 31.5) / 11) ** 2)), e = clamp3(Math.min(y, 255 - y) / 40, 0, 1);
    const i = (y * 64 + x) * 4;
    im.data[i] = im.data[i + 1] = im.data[i + 2] = 255; im.data[i + 3] = 120 * a * e;
  }
  g.putImageData(im, 0, 0);
}, false);
// Jemné ztmavení kusu odshora dolů – bez něj vypadá všechno jako barevné kostky.
const gradTex = () => canvasTex(8, 64, (g) => {
  const gr = g.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, "#ffffff"); gr.addColorStop(0.55, "#f2f2f2"); gr.addColorStop(1, "#c4c4c4");
  g.fillStyle = gr; g.fillRect(0, 0, 8, 64);
}, false);
// Obal zboží: tmavší hrany a pruh (barvu dodá každý kus sám).
const packTex = () => canvasTex(64, 64, (g) => {
  g.fillStyle = "#fff"; g.fillRect(0, 0, 64, 64);
  g.fillStyle = "rgba(0,0,0,.10)"; g.fillRect(0, 44, 64, 14);
  g.strokeStyle = "rgba(0,0,0,.42)"; g.lineWidth = 5; g.strokeRect(0, 0, 64, 64);
}, false);
const cartonTex = () => canvasTex(64, 64, (g) => {
  g.fillStyle = "#fff"; g.fillRect(0, 0, 64, 64);
  g.fillStyle = "rgba(255,240,205,.9)"; g.fillRect(27, 0, 10, 64);
  g.fillStyle = "rgba(70,40,10,.5)"; g.fillRect(6, 44, 15, 9); g.fillRect(43, 47, 14, 2); g.fillRect(43, 51, 10, 2);
  g.strokeStyle = "rgba(60,35,10,.5)"; g.lineWidth = 3; g.strokeRect(0, 0, 64, 64);
}, false);
const woodTex = () => canvasTex(128, 128, (g) => {
  g.fillStyle = "#fff"; g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y++) { g.fillStyle = `rgba(70,35,10,${0.05 + rnd01(`w${y}`) * 0.2})`; g.fillRect(0, y, 128, 1); }
  g.fillStyle = "rgba(40,20,5,.45)"; for (let y = 0; y < 128; y += 32) g.fillRect(0, y, 128, 2);
}, false);

/* ---------- Stavba scény ---------- */

type Phase = "night" | "dusk" | "day";
const phaseOf = (h: number): Phase => (h < 6 || h >= 21 ? "night" : h < 8 || h >= 18 ? "dusk" : "day");

type Built = {
  root: THREE.Group;
  walls: { mesh: THREE.Mesh; nx: number; nz: number; cx: number; cz: number }[];
  pickables: THREE.Object3D[];
  anchors: { id: string; pos: THREE.Vector3 }[];
  disposables: { dispose: () => void }[];
  tillSpots: { x: number; z: number; dirX: number; dirZ: number; cashX: number; cashZ: number; face: number }[];
  bounds: { W: number; D: number };
};

function buildScene(p: Props, maxAniso: number): Built {
  const { layout, day, hour } = p;
  const root = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const pickables: THREE.Object3D[] = [];
  const anchors: { id: string; pos: THREE.Vector3 }[] = [];
  const walls: Built["walls"] = [];
  const tillSpots: Built["tillSpots"] = [];
  const W = Math.max(40, ...layout.rooms.map((r) => r.x + r.w), ...layout.fixtures.map((f) => f.x + f.w)) + 1;
  const D = Math.max(30, ...layout.rooms.map((r) => r.y + r.d), ...layout.fixtures.map((f) => f.y + f.d)) + 1;

  // Materiály se sdílí podle klíče (méně paměti a rychlejší vykreslení).
  const mats = new Map<string, THREE.Material>();
  const mat = (key: string, make: () => THREE.Material) => {
    let m = mats.get(key);
    if (!m) { m = make(); mats.set(key, m); disposables.push(m); }
    return m;
  };
  // Levnější materiály (bez odrazů) na střední a úsporné kvalitě – výrazně méně práce pro grafiku.
  const cheap = p.quality !== "high";
  type MP = { color?: string; map?: THREE.Texture; roughness?: number; metalness?: number; transparent?: boolean; opacity?: number; depthWrite?: boolean; emissive?: string; emissiveIntensity?: number; emissiveMap?: THREE.Texture; side?: number; wireframe?: boolean };
  const M = (prm: MP): THREE.Material => {
    if (!cheap) return new THREE.MeshStandardMaterial(prm as never);
    const { roughness: _r, metalness: _m, ...rest } = prm;
    void _r; void _m;
    return new THREE.MeshLambertMaterial(rest as never);
  };
  const shared = (key: string, make: () => THREE.CanvasTexture) => { const t = cachedTex(key, make); t.anisotropy = maxAniso; return t; };
  const std = (color: string, rough = 0.6, metal = 0) =>
    mat(`s-${color}-${rough}-${metal}`, () => M({ color, roughness: rough, metalness: metal, map: shared("grad", gradTex) }));
  const wood = (color: string) => mat(`wood-${color}`, () => M({ color, roughness: 0.75, map: shared("wood", woodTex) }));
  // Venku je v noci tma, uvnitř se svítí: venkovní materiály se podle denní doby ztmaví.
  const phase = phaseOf(hour);
  const extTint = new THREE.Color(phase === "night" ? "#767c8c" : phase === "dusk" ? "#b7aba6" : "#ffffff");
  const ext = (color: string, rough = 0.85, metal = 0) => mat(`ext-${color}-${rough}`, () => M({ color: `#${new THREE.Color(color).multiply(extTint).getHexString()}`, roughness: rough, metalness: metal, map: shared("grad", gradTex) }));
  const decal = (key: string, make: () => THREE.CanvasTexture, color: string, opacity: number, add = false) => mat(`decal-${key}-${color}-${opacity}`, () => new THREE.MeshBasicMaterial({ map: shared(key, make), color, transparent: true, opacity, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false }));
  const glass = () => mat("glass", () => M({ color: "#dff1ff", roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.18, depthWrite: false }));
  const steel = () => std("#c9ced4", 0.28, 0.85);
  const darkSteel = () => std("#3b4148", 0.4, 0.7);
  const glow = (color: string, intensity = 1.4) => mat(`glow-${color}-${intensity}`, () => M({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.4 }));
  const geo = <T extends THREE.BufferGeometry>(g: T): T => { disposables.push(g); return g; };
  const boxG = new Map<string, THREE.BoxGeometry>();
  const bx = (w: number, h: number, d: number) => {
    const k = `${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`;
    let g = boxG.get(k);
    if (!g) { g = geo(new THREE.BoxGeometry(w, h, d)); boxG.set(k, g); }
    return g;
  };
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, shadow = true) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = shadow; o.receiveShadow = true;
    o.userData.static = true; // statické díly se nakonec slijí do pár velkých (rychlejší vykreslení)
    return o;
  };
  // Kvádr postavený na zemi (y = spodní hrana).
  const block = (parent: THREE.Object3D, w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0, shadow = true) => {
    const o = mesh(bx(w, h, d), m, x, y + h / 2, z, shadow);
    parent.add(o);
    return o;
  };
  // Zboží a drobnosti jako instance: celý obchod se vykreslí pár desítkami kreslicích operací.
  type Item = { x: number; y: number; z: number; w: number; h: number; d: number; color: string; rotY?: number; rotX?: number };
  type Look = "pack" | "carton" | "plain" | "lit";
  const batches = new Map<string, { g: THREE.BufferGeometry; look: Look; rough: number; parts: { parent: THREE.Object3D; items: Item[] }[] }>();
  const addItems = (parent: THREE.Object3D, items: Item[], g: THREE.BufferGeometry, rough = 0.55, look: Look = "plain") => {
    if (!items.length) return;
    const k = `${g.uuid}|${look}|${rough}`;
    let b = batches.get(k);
    if (!b) { b = { g, look, rough, parts: [] }; batches.set(k, b); }
    b.parts.push({ parent, items });
  };
  const flushItems = () => {
    root.updateMatrixWorld(true);
    const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color(), eu = new THREE.Euler(0, 0, 0, "YXZ");
    batches.forEach((b, key) => {
      const map = b.look === "pack" || b.look === "lit" ? shared("pack", packTex) : b.look === "carton" ? shared("carton", cartonTex) : undefined;
      const m = mat(`inst-${key}`, () => (b.look === "lit" ? new THREE.MeshBasicMaterial({ color: "#f4f8ff", map }) : M({ color: "#ffffff", roughness: b.rough, metalness: 0.02, ...(map ? { map } : {}) })));
      const im = new THREE.InstancedMesh(b.g, m, b.parts.reduce((n, x) => n + x.items.length, 0));
      let i = 0;
      b.parts.forEach(({ parent, items }) => items.forEach((it) => {
        pos.set(it.x, it.y + it.h / 2, it.z);
        q.setFromEuler(eu.set(it.rotX ?? 0, it.rotY ?? 0, 0));
        sc.set(it.w, it.h, it.d);
        mx.compose(pos, q, sc).premultiply(parent.matrixWorld);
        im.setMatrixAt(i, mx);
        col.set(it.color).offsetHSL(0, 0, (rnd01(`${it.x}-${it.z}-${it.y}`) - 0.5) * 0.07);
        im.setColorAt(i++, col);
      }));
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = b.look !== "lit"; im.receiveShadow = true; im.frustumCulled = false;
      disposables.push(im);
      root.add(im);
    });
  };
  const unitBox = geo(new THREE.BoxGeometry(1, 1, 1));
  const unitCyl = geo(new THREE.CylinderGeometry(0.5, 0.5, 1, p.quality === "min" ? 7 : 10));
  const unitSph = geo(new THREE.SphereGeometry(0.5, p.quality === "high" ? 10 : p.quality === "low" ? 8 : 6, p.quality === "high" ? 7 : p.quality === "low" ? 5 : 4));
  // Nákupní vozík z drátů a trubek (madlo červené).
  function cartAt(parent: THREE.Object3D, x: number, z: number) {
    const c = "#aeb6be", it: Item[] = [];
    [0.5, 0.62, 0.76, 0.92].forEach((y, i) => { const k = 0.82 + i * 0.06; [-1, 1].forEach((s) => { it.push({ x, y, z: z + s * 0.25 * k, w: 0.8 * k, h: 0.022, d: 0.02, color: c }, { x: x + s * 0.4 * k, y, z, w: 0.02, h: 0.022, d: 0.5 * k, color: c }); }); });
    for (let i = -3; i <= 3; i++) [-1, 1].forEach((s) => it.push({ x: x + i * 0.12, y: 0.5, z: z + s * 0.235, w: 0.015, h: 0.44, d: 0.015, color: c }));
    it.push({ x, y: 0.49, z, w: 0.66, h: 0.015, d: 0.42, color: "#8e979f" }, { x: x - 0.46, y: 0.98, z, w: 0.04, h: 0.04, d: 0.54, color: "#c92a2a" });
    [-1, 1].forEach((a) => [-1, 1].forEach((b) => it.push({ x: x + a * 0.3, y: 0, z: z + b * 0.2, w: 0.1, h: 0.1, d: 0.04, color: "#1b1d20" }, { x: x + a * 0.3, y: 0.08, z: z + b * 0.2, w: 0.025, h: 0.42, d: 0.025, color: c })));
    addItems(parent, it, unitBox, 0.35);
  }
  const unitPlane = geo(new THREE.PlaneGeometry(1, 1));
  // Obrázek položený na zemi (stín, světlo, odraz).
  const flat = (parent: THREE.Object3D, m: THREE.Material, x: number, z: number, w: number, d: number, y: number, order = 1) => {
    const o = mesh(unitPlane, m, x, y, z, false);
    o.rotation.x = -Math.PI / 2; o.scale.set(w, d, 1);
    o.receiveShadow = false; o.userData.order = order;
    parent.add(o);
    return o;
  };
  const tex = (t: THREE.Texture) => { disposables.push(t); t.anisotropy = maxAniso; return t; };

  /* --- okolí: tráva, asfalt, parkoviště s auty, chodník, stromy a lampy --- */
  const night = phase === "night";
  const extPlane = (kind: FloorKind, x0: number, z0: number, x1: number, z1: number, y: number) => {
    const t = tex(cachedTex(`floor-${kind}`, () => floorTex(kind)).clone());
    t.repeat.set((x1 - x0) / FLOOR_M, (z1 - z0) / FLOOR_M);
    const m = M({ map: t, color: `#${extTint.getHexString()}`, roughness: 0.95 });
    disposables.push(m);
    const o = mesh(geo(new THREE.PlaneGeometry(x1 - x0, z1 - z0)), m, (x0 + x1) / 2, y, (z0 + z1) / 2, false);
    o.rotation.x = -Math.PI / 2;
    o.userData.static = false; o.renderOrder = kind === "grass" ? 9 : kind === "ground" ? 8 : 7; // zem až po budově: co je zakryté, grafika přeskočí
    root.add(o);
  };
  const rx0 = Math.min(...layout.rooms.map((r) => r.x), 0), rz0 = Math.min(...layout.rooms.map((r) => r.y), 0);
  const rx1 = Math.max(...layout.rooms.map((r) => r.x + r.w), 10), rz1 = Math.max(...layout.rooms.map((r) => r.y + r.d), 10);
  extPlane("grass", rx0 - 170, rz0 - 170, rx1 + 170, rz1 + 170, -0.2);
  extPlane("ground", rx0 - 8, rz0 - 7, rx1 + 8, rz1 + 21, -0.12);
  extPlane("slab", rx0 - 1.4, rz0 - 1.4, rx1 + 1.4, rz1 + 3, -0.04); // chodník a deska pod budovou
  const curb = ext("#c9cbcc");
  block(root, rx1 - rx0 + 2.8, 0.1, 0.18, curb, (rx0 + rx1) / 2, -0.12, rz1 + 3.05, false);
  const lineM = ext("#f2f2f2", 0.8);
  const entry = layout.fixtures.find((f) => f.kind === "dvere");
  const entryX = entry ? entry.x + entry.w / 2 : (rx0 + rx1) / 2;
  for (let i = 0; i < 7; i++) block(root, 0.45, 0.012, 3, lineM, entryX - 2.7 + i * 0.9, -0.115, rz1 + 5, false); // přechod
  // auta na parkovišti (tvar ze tří dílů, barva lak)
  const car = (x: number, z: number, color: string, flip: boolean) => {
    const c = new THREE.Group();
    c.position.set(x, -0.12, z); c.rotation.y = flip ? Math.PI : 0;
    const paint = ext(color, 0.3, 0.3), dark = ext("#1c232b", 0.15, 0.3), tyre = ext("#17181a", 0.9);
    flat(c, decal("shadow", shadowTex, "#000000", 0.8), 0, 0, 2.7, 5.2, 0.015);
    block(c, 1.75, 0.5, 4.2, paint, 0, 0.28, 0);
    block(c, 1.65, 0.16, 3.9, paint, 0, 0.78, 0.02);
    block(c, 1.46, 0.42, 2.05, dark, 0, 0.92, -0.2);
    block(c, 1.36, 0.07, 1.65, paint, 0, 1.34, -0.22);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => { const w = mesh(unitCyl, tyre, a * 0.8, 0.32, b * 1.3, false); w.scale.set(0.64, 0.2, 0.64); w.rotation.z = Math.PI / 2; c.add(w); });
    [-0.6, 0.6].forEach((a) => { block(c, 0.34, 0.12, 0.03, glow("#fff6dc", 0.5), a, 0.55, 2.1, false); block(c, 0.34, 0.12, 0.03, glow("#c81e1e", 0.4), a, 0.55, -2.1, false); });
    root.add(c);
  };
  const CARS = ["#c9ced3", "#20262d", "#8e1f25", "#2b4a78", "#e9eaea", "#5d6368", "#31533f", "#b9a888"];
  const openNow = hour >= 7 && hour < 21;
  const stalls = Math.floor((rx1 - rx0 + 6) / 2.7);
  [0, 1].forEach((row) => {
    const z = rz1 + 9.3 + row * 8.6;
    for (let i = 0; i <= stalls; i++) {
      const x = rx0 - 3 + i * 2.7;
      block(root, 0.11, 0.01, 4.9, lineM, x, -0.115, z, false);
      if (i === stalls || rnd01(`auto${row}-${i}`) > (openNow ? (row ? 0.42 : 0.62) : 0.1)) continue;
      car(x + 1.35, z + (rnd01(`a${i}${row}`) - 0.5) * 0.4, CARS[hashStr(`barva${row}${i}`) % CARS.length], rnd01(`s${row}${i}`) < 0.5);
    }
  });
  // stromy kolem pozemku
  const treeT = ext("#5a4433"), leafs = [ext("#3f6b3a"), ext("#4e7c42"), ext("#35592f")];
  const tree = (x: number, z: number, k: number) => {
    const h = 2.2 + rnd01(`strom${k}`) * 1.6;
    flat(root, decal("shadow", shadowTex, "#000000", 0.5), x + 0.5, z - 0.3, 4.6, 4.6, -0.18);
    const tr = mesh(unitCyl, treeT, x, h / 2 - 0.2, z); tr.scale.set(0.28, h, 0.28); root.add(tr);
    [[0, 0, 0, 2.7], [0.8, -0.35, 0.4, 1.9], [-0.7, -0.2, -0.5, 2.0], [0.1, 0.9, -0.1, 1.8]].forEach(([a, b, c, sz], i) => { const l = mesh(unitSph, leafs[(k + i) % 3], x + a, h + 0.5 + b, z + c); l.scale.setScalar(sz); root.add(l); });
  };
  for (let i = 0; i < 13; i++) tree(rx0 - 6 + i * ((rx1 - rx0 + 12) / 12), rz0 - 10 - rnd01(`tz${i}`) * 3, i);
  for (let i = 0; i < 7; i++) { tree(rx0 - 11 - rnd01(`tl${i}`) * 2, rz0 - 3 + i * 9, i + 20); tree(rx1 + 11 + rnd01(`tr${i}`) * 2, rz0 - 3 + i * 9, i + 40); }
  // lampy na parkovišti (v noci svítí na asfalt)
  for (let i = 0; i < 4; i++) {
    const x = rx0 + 3 + i * ((rx1 - rx0 - 6) / 3), z = rz1 + 13.6;
    block(root, 0.12, 5.2, 0.12, ext("#6d747b", 0.5), x, -0.12, z);
    block(root, 0.3, 0.1, 1.5, phase === "day" ? ext("#d8dcdf") : glow("#ffe6b8", 1.8), x, 5.05, z, false);
    if (phase !== "day") flat(root, decal("pool", poolTex, "#ffcf8a", night ? 0.5 : 0.22, true), x, z, 15, 15, -0.1, 3);
  }
  if (phase !== "day") flat(root, decal("pool", poolTex, "#fff1d6", night ? 0.6 : 0.25, true), entryX, rz1 + 1.5, 13, 9, -0.02, 3);
  // vozíky nechané venku a sníh u vchodu (podle skutečného stavu hry)
  const cartsOut = Math.min(24, Math.round(p.state.carts ?? 0));
  for (let i = 0; i < cartsOut; i++) {
    const g = new THREE.Group();
    g.position.set(rx0 + 2 + rnd01(`vx${i}`) * (rx1 - rx0 - 4), -0.12, rz1 + 12.6 + rnd01(`vz${i}`) * 2); g.rotation.y = rnd01(`vr${i}`) * 6;
    cartAt(g, 0, 0); root.add(g);
  }
  const snow = p.state.snow ?? 0;
  if (snow > 5) {
    const sm = decal("snow", snowTex, night ? "#8f9dbb" : "#ffffff", clamp3(0.35 + snow / 110, 0, 1));
    const reach = 10 + snow / 8;
    flat(root, sm, entryX, rz1 + 2, reach, 5, -0.03, 2);
    for (let k = 0; k < Math.ceil(snow / 20); k++) flat(root, sm, entryX - 9 - k * 9, rz1 + 1.9 + rnd01(`zav${k}`), 11, 4, -0.03, 2);
  }

  /* --- místnosti: podlaha a stěny --- */
  const wallM = mat("wall", () => { const m = M({ color: "#efece5", roughness: 0.92, map: shared("grad", gradTex) }) as THREE.MeshLambertMaterial; m.vertexColors = true; return m; });
  const wallEdge = std("#8d949c", 0.7);
  const doorsF = layout.fixtures.filter((f) => f.kind === "dvere");
  const hall = layout.rooms.filter((r) => r.kind === "plocha");
  layout.rooms.forEach((r: MapRoom, i) => {
    const t = tex(cachedTex(`floor-${r.kind}`, () => floorTex(r.kind)).clone());
    t.repeat.set(r.w / FLOOR_M, r.d / FLOOR_M);
    const fm = M({ map: t, roughness: r.kind === "plocha" || r.kind === "vestibul" ? 0.3 : 0.85, metalness: 0 });
    disposables.push(fm);
    const fl = mesh(geo(new THREE.PlaneGeometry(r.w, r.d)), fm, r.x + r.w / 2, 0.006 * (i + 1), r.y + r.d / 2, false);
    fl.rotation.x = -Math.PI / 2;
    fl.userData.sel = { type: "room", id: r.id };
    fl.userData.static = false;
    fl.renderOrder = 5;
    root.add(fl);
    pickables.push(fl);
    if (r.kind === "rampa") {
      for (let k = 0; k < r.w / 0.8; k++) block(root, 0.4, 0.012, 0.22, std(k % 2 ? "#1f2124" : "#e9b80e", 0.8), r.x + 0.4 + k * 0.8, 0.07, r.y + r.d - 0.2, false); // žlutočerná hrana
      return;
    }
    const t2 = 0.16;
    const sides = [
      { x: r.x + r.w / 2, z: r.y, w: r.w, d: t2, nx: 0, nz: -1 },
      { x: r.x + r.w / 2, z: r.y + r.d, w: r.w, d: t2, nx: 0, nz: 1 },
      { x: r.x, z: r.y + r.d / 2, w: t2, d: r.d, nx: -1, nz: 0 },
      { x: r.x + r.w, z: r.y + r.d / 2, w: t2, d: r.d, nx: 1, nz: 0 },
    ];
    sides.forEach((s) => {
      // otvory ve zdi: kde stojí dveře a kde se z vestibulu a pekárny vchází na plochu
      const alongX = s.nz !== 0, a0 = alongX ? r.x : r.y, a1 = a0 + (alongX ? r.w : r.d), line = alongX ? s.z : s.x;
      const holes: [number, number][] = doorsF.filter((f) => Math.abs((alongX ? f.y + f.d / 2 : f.x + f.w / 2) - line) < 0.7 && (alongX ? f.w >= f.d : f.d >= f.w)).map((f) => (alongX ? [f.x, f.x + f.w] : [f.y, f.y + f.d]));
      const inHall = hall.some((h) => h.id !== r.id && (alongX ? line > h.y + 0.5 && line < h.y + h.d - 0.5 && s.x > h.x && s.x < h.x + h.w : line > h.x + 0.5 && line < h.x + h.w - 0.5 && s.z > h.y && s.z < h.y + h.d));
      if (inHall && (r.kind === "vestibul" || r.kind === "pekarna")) { const half = r.kind === "vestibul" ? Math.min(2.2, (a1 - a0) * 0.35) : 1.1; holes.push([s[alongX ? "x" : "z"] - half, s[alongX ? "x" : "z"] + half]); }
      let at = a0;
      const segs: [number, number][] = [];
      holes.filter((h) => h[1] > a0 && h[0] < a1).sort((a, b) => a[0] - b[0]).forEach((h) => { if (h[0] > at + 0.05) segs.push([at, h[0]]); at = Math.max(at, h[1]); });
      if (at < a1 - 0.05) segs.push([at, a1]);
      segs.forEach(([b0, b1]) => {
        const ln = b1 - b0, mid = (b0 + b1) / 2, w = alongX ? ln : t2, d = alongX ? t2 : ln;
        const g = new THREE.Group();
        g.position.set(alongX ? mid : s.x, 0, alongX ? s.z : mid);
        // horní hrana stěny je tmavá, aby byl půdorys čitelný (jako v architektonickém modelu)
        const wg = geo(new THREE.BoxGeometry(w, WALL_H, d)), n = wg.attributes.normal, cols = new Float32Array(n.count * 3);
        for (let k = 0; k < n.count; k++) cols.fill(n.getY(k) > 0.5 ? 0.2 : 1, k * 3, k * 3 + 3);
        wg.setAttribute("color", new THREE.BufferAttribute(cols, 3));
        const wm = mesh(wg, wallM, 0, WALL_H / 2, 0, false);
        wm.userData.static = false;
        g.add(wm);
        block(g, w + (alongX ? 0 : 0.05), 0.14, d + (alongX ? 0.05 : 0), wallEdge, 0, 0, 0, false); // sokl
        root.add(g);
        walls.push({ mesh: wm, nx: s.nx, nz: s.nz, cx: g.position.x, cz: g.position.z });
        // zešeřelý pruh podlahy u stěny
        [-1, 1].forEach((sd) => flat(root, decal("shadow", shadowTex, "#000000", 0.45), g.position.x + (alongX ? 0 : sd * 0.25), g.position.z + (alongX ? sd * 0.25 : 0), alongX ? ln : 1.1, alongX ? 1.1 : ln, 0.085));
      });
    });
  });

  /* --- vybavení --- */
  const tills = layout.fixtures.filter((f) => f.kind === "kasa").sort((a, b) => a.x - b.x);
  const brokenOf = (f: MapFixture) => {
    const ids = f.equipIds ?? [];
    return p.equipment.some((e) => e.broken && (ids.includes(e.id) || (f.kind === "mopro" && e.id === "chl-mopro") || (f.kind === "maso" && e.id === "chl-maso") || (f.kind === "mrazak" && e.id === "mraz") || (f.kind === "pec" && e.id === "pec")));
  };
  const fill = (x: MapProduct) => (x.max > 0 ? clamp3(x.shelf / x.max, 0, 1) : 0);

  // Zboží na policích čelem k uličce: každý druh má souvislý úsek, police je osazená do hloubky,
  // obal má barvu zboží a světlou etiketu, na liště pod ním je cenovka.
  const dense = p.quality === "min" ? 0.3 : 0.24;
  const FRONT = ["#fffdf5", "#fff3c4", "#f4f7fb", "#ffe9dc", "#eaf6e6"];
  const shelfGoods = (parent: THREE.Object3D, list: MapProduct[], L: number, offX: number, levels: number[], frontZ: (lv: number) => number, dir: 1 | -1, o: { deep?: number; gap?: number; lit?: boolean; tags?: boolean } = {}) => {
    const { deep = p.quality === "min" ? 1 : 2, gap = 0.38, lit = false, tags = true } = o;
    const n = Math.max(1, Math.floor(L / dense)), sw = L / n, total = n * levels.length;
    const boxes: Item[] = [], cyl: Item[] = [], tag: Item[] = [];
    if (tags) levels.forEach((y, lv) => { for (let c = 0; c < n; c += 2) tag.push({ x: offX - L / 2 + (c + 0.8) * sw, y: y - 0.065, z: frontZ(lv) + dir * 0.012, w: 0.16, h: 0.06, d: 0.012, color: rnd01(`t${offX}${lv}${c}${frontZ(0)}`) < 0.16 ? "#ffd21f" : "#ffffff" }); });
    addItems(parent, tag, unitBox, 0.6);
    if (!list.length) return;
    const per = Math.max(1, Math.floor(total / list.length));
    list.forEach((x, k) => {
      const start = k * per, cnt = k === list.length - 1 ? total - start : per;
      const filled = x.shelf > 0 ? Math.max(1, Math.round(cnt * fill(x))) : 0;
      const h0 = Math.min(gap - 0.07, 0.17 + rnd01(x.id) * 0.18), color = packColor(x), front = FRONT[hashStr(x.id + "e") % FRONT.length];
      const round = x.category === "Nápoje" || ((x.category === "Drogerie" || x.category === "Trvanlivé a koření" || x.category === "MOPRO") && rnd01(x.id + "tvar") < 0.4);
      for (let s = 0; s < filled; s++) {
        const idx = start + s, lv = Math.floor(idx / n);
        if (lv >= levels.length) break;
        const cx = offX - L / 2 + ((idx % n) + 0.5) * sw, y = levels[lv];
        for (let d = 0; d < deep; d++) {
          if (d > 0 && fill(x) < 0.35) break;
          const z = frontZ(lv) - dir * (0.13 + d * 0.24);
          if (round) {
            const w = Math.min(sw * 0.82, 0.19), tall = x.category === "Nápoje" ? Math.min(gap - 0.09, 0.28) : h0 * 0.85;
            cyl.push({ x: cx, y, z, w, h: tall, d: w, color });
            if (x.category === "Nápoje") cyl.push({ x: cx, y: y + tall, z, w: w * 0.4, h: 0.055, d: w * 0.4, color: front });
            if (d === 0) cyl.push({ x: cx, y: y + tall * 0.28, z, w: w * 1.04, h: tall * 0.36, d: w * 1.04, color: front });
          } else {
            const h = h0 * (0.94 + rnd01(`${idx}`) * 0.08);
            boxes.push({ x: cx, y, z, w: sw * 0.88, h, d: 0.21, color });
            if (d === 0) boxes.push({ x: cx, y: y + h * 0.34, z: z + dir * 0.105, w: sw * 0.62, h: h * 0.36, d: 0.014, color: front });
          }
        }
      }
    });
    addItems(parent, boxes, unitBox, 0.5, lit ? "lit" : "pack");
    addItems(parent, cyl, p.quality === "min" && lit ? unitBox : unitCyl, 0.3, lit ? "lit" : "pack");
  };
  const signAt = (parent: THREE.Object3D, lines: string[], w: number, h: number, x: number, y: number, z: number, ry = 0, bg = "#1c3557", fg = "#ffffff") => {
    const t = cachedTex(`sign-${lines.join("|")}-${bg}`, () => signTex(lines, bg, fg));
    t.anisotropy = maxAniso;
    const m = mat(`sign-${lines.join("|")}-${bg}`, () => new THREE.MeshBasicMaterial({ map: t, color: "#e8e8e8" }));
    const o = mesh(unitPlane, m, x, y, z, false);
    o.scale.set(w, h, 1); o.rotation.y = ry;
    parent.add(o);
  };
  // Položky jsou počítané podél osy x – u svislých kusů (d > w) se otočí.
  const orient = (g: THREE.Group, f: MapFixture) => { if (f.d > f.w) g.rotation.y = Math.PI / 2; };
  const L = (f: MapFixture) => Math.max(f.w, f.d);
  const Wd = (f: MapFixture) => Math.min(f.w, f.d);
  // Kusy u stěny (chlazení, pekárna, skříňky…) se otočí čelem do místnosti.
  const WALLSIDE = new Set<FixKind>(["mopro", "pecivo", "pec", "skrinky", "lis", "chladbox", "vykup"]);
  const faceRoom = (g: THREE.Group, f: MapFixture) => {
    const cx = f.x + f.w / 2, cz = f.y + f.d / 2;
    const r = layout.rooms.filter((o) => cx >= o.x && cx <= o.x + o.w && cz >= o.y && cz <= o.y + o.d).sort((a, b) => a.w * a.d - b.w * b.d)[0];
    if (r && (f.d > f.w ? cx - (r.x + r.w / 2) : cz - (r.y + r.d / 2)) > 0) g.rotation.y += Math.PI;
  };

  layout.fixtures.forEach((f: MapFixture) => {
    const kind = f.kind;
    if (kind === "kamion" && !(hour >= 5 && hour < 8)) return;
    const g = new THREE.Group();
    g.position.set(f.x + f.w / 2, 0, f.y + f.d / 2);
    // Akční osa vypadá jako úsek, na jehož konci stojí: vitrína, pult, pekařský regál, nebo samostatný regál TROSO.
    const osa: OsaAxis | null = kind === "akce" ? f.osa ?? "troso" : null;
    const look: FixKind = osa ? ({ mopro: "mopro", maso: "maso", pekarna: "pecivo", troso: "regal" } as const)[osa] : kind;
    const H = HEIGHT[look];
    const len = L(f), wid = Wd(f);
    const inner = new THREE.Group(); // osa x = délka kusu
    orient(inner, f);
    if (WALLSIDE.has(look)) faceRoom(inner, f);
    if (kind !== "dvere" && kind !== "mriz") flat(inner, decal("shadow", shadowTex, "#000000", 0.85), 0, 0, len * 1.02 + 1.1, wid * 1.02 + 1.1, 0.075);
    g.add(inner);
    const list = p.productsOf(f);
    const broken = brokenOf(f);

    // Zboží podle akcí: [nejnovější, starší, …]
    const waves = osa ? osaPlaces(osa, p.osy ?? { init: false, n: 0, seen: 0, pend: {}, built: {}, plan: {}, hist: [] }, list as (MapProduct & OsaProduct)[]).map((x) => x.items as MapProduct[]) : [];
    const YEL = "#ffd21f", RED = "#b01218";
    switch (look) {
      case "regal": {
        // Gondola: hluboká spodní police, nahoru se zužuje (jako ve skutečné prodejně), takže je zboží vidět i shora.
        const shelfM = std("#f1f2f3", 0.45, 0.3), backM = std("#dfe2e5", 0.6, 0.2), frame = std("#5a626b", 0.45, 0.6), rail = std("#39424c", 0.5, 0.3);
        const half = wid / 2, levels = [0.16, 0.54, 0.92, 1.3, 1.66];
        const reach = (lv: number) => half * (1 - 0.135 * lv) - 0.04;
        block(inner, len, 0.13, wid - 0.06, frame);
        block(inner, len, H, 0.07, backM);
        levels.forEach((ly, lv) => [-1, 1].forEach((sd) => {
          const dep = reach(lv) - 0.03;
          block(inner, len, 0.03, dep, shelfM, 0, ly - 0.03, sd * (0.03 + dep / 2));
          block(inner, len, 0.07, 0.014, rail, 0, ly - 0.07, sd * reach(lv), false);
        }));
        const seasonal = osa ? list.filter((x) => !x.osa) : [];
        const dily = osa ? [...(seasonal.length ? [{ label: "Sezóna", ids: seasonal.map((x) => x.id) }] : []), ...["Nová akce", "Starší akce", "Starší akce", "Doprodej"].map((label, i) => ({ label, ids: (waves[i] ?? []).map((x) => x.id) }))] : f.dily ?? [];
        const segs = dily.length ? dily.map((dl) => dl.ids.map((id) => list.find((x) => x.id === id)).filter((x): x is MapProduct => !!x)) : [list];
        const segL = len / Math.max(1, segs.length);
        const along = f.d > f.w;
        segs.forEach((items, si) => {
          const off = -len / 2 + (si + 0.5) * segL;
          ([-1, 1] as const).forEach((sd) => {
            const half2 = items.filter((_, k) => k % 2 === (sd < 0 ? 0 : 1));
            shelfGoods(inner, half2.length ? half2 : items, segL - 0.12, off, levels, (lv) => sd * reach(lv), sd);
          });
          if (si > 0) levels.forEach((ly, lv) => block(inner, 0.03, 0.36, reach(lv) * 2, frame, -len / 2 + si * segL, ly, 0, false));
          // vlajka s názvem dílu nahoře nad regálem
          const label = dily[si]?.label;
          if (label) {
            block(inner, 0.035, 0.42, 0.035, frame, off, H, 0, false);
            [0, Math.PI].forEach((a) => signAt(inner, [label], Math.min(segL - 0.3, 2.3), 0.46, off + (along ? (a ? -0.02 : 0.02) : 0), H + 0.6, along ? 0 : a ? -0.02 : 0.02, (along ? -Math.PI / 2 : 0) + a, osa ? YEL : f.sale ? "#b42318" : "#1c3557", osa ? RED : undefined));
          }
        });
        // čela regálu: boční panel s názvem a vystavené zboží na paletce
        [-1, 1].forEach((sd) => {
          block(inner, 0.05, H + 0.05, wid * 0.62, backM, sd * (len / 2 + 0.02), 0, 0);
          signAt(inner, [f.name], Math.min(1.7, wid * 0.58), 0.4, sd * (len / 2 + 0.05), H - 0.2, 0, (sd * Math.PI) / 2, osa ? YEL : f.sale ? "#b42318" : "#2a6f4e", osa ? RED : undefined);
        });
        break;
      }
      case "mopro": case "chladbox": {
        if (kind === "chladbox") {
          // chladicí box ve skladu: bílé panely, dveře, nahoře agregát
          block(inner, len, H, wid, std("#f4f7fa", 0.5, 0.1));
          block(inner, 0.9, 2.1, 0.06, std("#dfe6ee", 0.4, 0.2), len * 0.2, 0, wid / 2);
          block(inner, 0.05, 0.3, 0.05, steel(), len * 0.2 + 0.35, 1.0, wid / 2 + 0.05);
          block(inner, 1.2, 0.5, 0.8, std("#9aa3ad", 0.5, 0.6), -len * 0.25, H, 0);
          break;
        }
        // nástěnná chladicí vitrína: svítící vnitřek, police se zbožím, skleněné dveře a osvětlený štít
        const body = std("#e9ecef", 0.35, 0.2), dark = std("#23292f", 0.4, 0.4), TOP = H + 0.12;
        block(inner, len, 0.24, wid, dark);
        block(inner, len, TOP - 0.24, 0.1, body, 0, 0.24, -wid / 2 + 0.05);
        block(inner, len, TOP - 0.7, 0.02, mat("fridge", () => new THREE.MeshBasicMaterial({ color: "#dcebf7" })), 0, 0.26, -wid / 2 + 0.12, false);
        [-1, 1].forEach((sd) => block(inner, 0.08, TOP, wid, body, sd * (len / 2 - 0.04), 0, 0));
        block(inner, len, 0.08, wid * 0.62, body, 0, TOP - 0.08, -wid * 0.19);
        block(inner, len, 0.46, 0.1, dark, 0, TOP - 0.46, wid / 2 - 0.35);
        block(inner, len - 0.2, 0.05, 0.06, glow("#f4fbff", 2.2), 0, TOP - 0.52, wid / 2 - 0.4, false);
        const levels = [0.3, 0.68, 1.06, 1.42];
        const fz = (lv: number) => wid / 2 - 0.1 - lv * Math.min(0.22, wid * 0.1);
        levels.forEach((ly, lv) => { const dep = fz(lv) + wid / 2 - 0.12; block(inner, len - 0.16, 0.025, dep, mat("fridge-shelf", () => new THREE.MeshBasicMaterial({ color: "#c3d2de" })), 0, ly - 0.025, fz(lv) - dep / 2, false); });
        // Na ose je blíž k MOPRU nová akce a na kraji stará.
        if (osa) { const a = (len - 0.2) * 0.62, c = len - 0.2 - a; shelfGoods(inner, waves[0] ?? [], a - 0.1, -(len - 0.2) / 2 + a / 2, levels, fz, 1, { lit: true, deep: 3 }); shelfGoods(inner, waves.slice(1).flat(), c - 0.1, (len - 0.2) / 2 - c / 2, levels, fz, 1, { lit: true, deep: 3 }); }
        else shelfGoods(inner, list, len - 0.2, 0, levels, fz, 1, { lit: true, deep: p.quality === "min" ? 1 : 3 });
        const doors = Math.max(1, Math.round(len / 1.3));
        block(inner, len, TOP - 0.75, 0.02, glass(), 0, 0.26, wid / 2 - 0.02, false);
        for (let i = 0; i <= doors; i++) block(inner, 0.05, TOP - 0.72, 0.06, dark, -len / 2 + (i * len) / doors, 0.24, wid / 2 - 0.03, false);
        for (let i = 0; i < doors; i++) block(inner, 0.03, 0.6, 0.05, steel(), -len / 2 + ((i + 0.86) * len) / doors, 0.8, wid / 2 + 0.03, false);
        const signs = Math.max(1, Math.round(len / 9));
        for (let i = 0; i < signs; i++) signAt(inner, [f.name], Math.min(2.6, len / signs - 0.2), 0.42, -len / 2 + ((i + 0.5) * len) / signs, TOP - 0.23, wid / 2 - 0.29, 0, osa ? YEL : "#1f6fa8", osa ? RED : undefined);
        if (broken) block(inner, len, 0.06, 0.06, glow("#ff3b30", 2.5), 0, TOP, wid / 2 - 0.3, false);
        break;
      }
      case "maso": case "mrazak": {
        // pult / truhla: korpus, vana se zbožím, sklo nahoře
        const freezer = kind === "mrazak";
        const body = std(freezer ? "#f3f6f9" : "#eef1f4", 0.4, 0.25);
        block(inner, len, 0.12, wid, std("#2f3640", 0.5, 0.5));
        block(inner, len, H - 0.12, 0.06, body, 0, 0.12, -wid / 2 + 0.03);
        block(inner, len, H - 0.12, 0.06, body, 0, 0.12, wid / 2 - 0.03);
        block(inner, 0.06, H - 0.12, wid, body, -len / 2 + 0.03, 0.12);
        block(inner, 0.06, H - 0.12, wid, body, len / 2 - 0.03, 0.12);
        block(inner, len - 0.12, 0.05, wid - 0.12, std(freezer ? "#cfe8f7" : "#e8e8e8", 0.3, 0.2), 0, H - 0.45);
        const items: Item[] = [];
        const pk = p.quality === "min" ? 0.32 : 0.26;
        const cols = Math.max(1, Math.floor((len - 0.2) / pk)), rows = Math.max(1, Math.floor((wid - 0.2) / pk));
        // Osa: vlevo nová akce, na pravém kraji stará. Jinak je zboží po celém pultu.
        const cN = osa ? Math.max(1, Math.round(cols * 0.6)) : cols;
        const zones = osa ? [{ l: waves[0] ?? [], c0: 0, cn: cN }, { l: waves.slice(1).flat(), c0: cN, cn: cols - cN }] : [{ l: list, c0: 0, cn: cols }];
        zones.forEach((zn) => zn.l.forEach((x, k) => {
          const tot = zn.cn * rows, per = Math.max(1, Math.floor(tot / zn.l.length));
          const n = Math.max(0, Math.round(per * fill(x)));
          for (let s = 0; s < n; s++) {
            const idx = k * per + s;
            if (idx >= tot) break;
            const c = zn.c0 + (idx % zn.cn), rr = Math.floor(idx / zn.cn);
            items.push({ x: -len / 2 + 0.1 + (c + 0.5) * ((len - 0.2) / cols), y: H - 0.4, z: -wid / 2 + 0.1 + (rr + 0.5) * ((wid - 0.2) / rows), w: ((len - 0.2) / cols) * 0.86, h: freezer ? 0.16 : 0.07, d: ((wid - 0.2) / rows) * 0.86, color: packColor(x) });
            // maso leží v černé vaničce, mražené má na krabici etiketu
            const it = items[items.length - 1];
            if (freezer) items.push({ ...it, y: it.y + it.h, h: 0.008, w: it.w * 0.6, d: it.d * 0.5, color: "#fdfdfd" });
            else { items.push({ ...it, y: it.y - 0.02, h: 0.045, w: it.w * 1.1, d: it.d * 1.1, color: "#20242a" }); if (s % 2) items.push({ ...it, x: it.x + it.w * 0.2, y: it.y + it.h, h: 0.006, w: it.w * 0.4, d: it.d * 0.35, color: "#ffffff" }); }
          }
        }));
        if (osa) { [-1, 1].forEach((sd) => block(inner, 0.05, 1.2, 0.05, darkSteel(), sd * Math.min(0.95, len / 2 - 0.2), H, 0, false)); [0, Math.PI].forEach((a) => signAt(inner, [f.name], Math.min(2.6, len - 0.3), 0.46, 0, H + 1.3, a ? -0.03 : 0.03, a, YEL, RED)); }
        addItems(inner, items, unitBox, freezer ? 0.35 : 0.5, freezer ? "pack" : "plain");
        // nerezový lem, svítící hrana a pás v barvě úseku
        [-1, 1].forEach((sd) => { block(inner, len, 0.05, 0.1, steel(), 0, H - 0.04, sd * (wid / 2 - 0.05), false); block(inner, len, 0.16, 0.012, std(freezer ? "#2f86c1" : "#a3262b", 0.5), 0, 0.5, sd * (wid / 2 + 0.005), false); block(inner, len - 0.2, 0.03, 0.03, glow("#eef8ff", 1.6), 0, H - 0.1, sd * (wid / 2 - 0.09), false); });
        for (let i = 1; i < Math.round(len / 2.4); i++) block(inner, 0.04, 0.05, wid - 0.1, steel(), -len / 2 + (i * len) / Math.round(len / 2.4), H - 0.02, 0, false);
        block(inner, len, 0.02, wid, glass(), 0, H, 0, false);
        if (!freezer) block(inner, len, 0.4, 0.02, glass(), 0, H, wid / 2 - 0.02, false); // přední sklo pultu
        if (broken) block(inner, len, 0.04, 0.04, glow("#ff3b30", 2.5), 0, H + 0.02, -wid / 2, false);
        break;
      }
      case "oz": {
        // dřevěný pult s bedýnkami: dvoustranný, uprostřed nejvyšší
        const nz = Math.max(2, Math.round(wid / 0.85)), nx = Math.max(1, Math.round(len / 0.72)), cw = len / nx, cd = wid / nz;
        const woodM = wood("#9c6b3f"), crate = wood("#c99a62");
        block(inner, len, 0.42, wid, woodM);
        const fruit: Item[] = [], tag: Item[] = [], rims: Item[] = [];
        for (let rz = 0; rz < nz; rz++) {
          const edge = Math.min(rz, nz - 1 - rz), y = 0.42 + edge * 0.2, z = -wid / 2 + (rz + 0.5) * cd, dir = rz < nz / 2 ? -1 : 1;
          if (edge) block(inner, len, edge * 0.2, cd, woodM, 0, 0.42, z);
          block(inner, len - 0.04, 0.04, cd * 0.92, crate, 0, y, z, false);
          for (let c = 0; c < nx; c++) {
            const cx = -len / 2 + (c + 0.5) * cw;
            [-1, 1].forEach((a) => { rims.push({ x: cx, y, z: z + a * cd * 0.45, w: cw * 0.94, h: 0.2, d: 0.025, color: "#c08d55" }); rims.push({ x: cx + a * cw * 0.46, y, z, w: 0.025, h: 0.2, d: cd * 0.9, color: "#b17f49" }); });
            const x = list.length ? list[(Math.floor(c / 2) + rz * 4) % list.length] : undefined;
            if (!x) continue;
            tag.push({ x: cx, y: y + 0.2, z: z + dir * cd * 0.46, w: 0.2, h: 0.12, d: 0.01, color: rnd01(`oz${c}${rz}`) < 0.2 ? "#ffd21f" : "#20372a" });
            const color = packColor(x), sz = 0.13 + rnd01(x.id + "v") * 0.07;
            const amount = Math.round(fill(x) * (p.quality === "min" ? 11 : 22));
            for (let s = 0; s < amount; s++) {
              const top = s >= (p.quality === "min" ? 8 : 14);
              fruit.push({ x: cx + (rnd01(`${f.id}${c}${rz}${s}a`) - 0.5) * cw * (top ? 0.5 : 0.76), y: y + (top ? 0.17 : 0.09), z: z + (rnd01(`${f.id}${c}${rz}${s}b`) - 0.5) * cd * (top ? 0.46 : 0.72), w: sz, h: sz * 0.92, d: sz, color });
            }
          }
        }
        addItems(inner, rims, unitBox, 0.8); addItems(inner, tag, unitBox, 0.6); addItems(inner, fruit, unitSph, 0.45);
        break;
      }
      case "pecivo": {
        // pekařský regál: dřevo, teplé světlo, pečivo v koších na odstupňovaných policích
        const oak = wood("#b07a45"), deepW = wood("#7d5230"), dep0 = Math.min(wid, 1.9);
        block(inner, len, H + 0.25, 0.08, deepW, 0, 0, -wid / 2 + 0.04);
        block(inner, len, 0.42, dep0, oak, 0, 0, -wid / 2 + dep0 / 2);
        [-1, 1].forEach((sd) => block(inner, 0.07, H, dep0 * 0.8, deepW, sd * (len / 2 - 0.035), 0, -wid / 2 + dep0 * 0.4));
        block(inner, len, 0.12, 0.5, deepW, 0, H + 0.13, -wid / 2 + 0.28);
        block(inner, len - 0.3, 0.03, 0.12, glow("#ffd9a0", 2), 0, H + 0.09, -wid / 2 + 0.4, false);
        const levels = [0.44, 0.82, 1.2, 1.56];
        const bread: Item[] = [], loaf: Item[] = [], basket: Item[] = [];
        levels.forEach((ly, li) => {
          const dep = dep0 * (1 - li * 0.17), bz = -wid / 2 + dep, n = Math.max(1, Math.round(len / 0.62)), bw = len / n;
          if (li) block(inner, len - 0.1, 0.035, dep - 0.1, oak, 0, ly - 0.035, -wid / 2 + dep / 2);
          for (let s = 0; s < n; s++) {
            const cx = -len / 2 + (s + 0.5) * bw, rowL = osa ? waves[levels.length - 1 - li] ?? [] : list, x = rowL.length ? rowL[osa ? s % rowL.length : (s + li * 3) % rowL.length] : undefined; // osa: nahoře nová akce, dole nejstarší
            basket.push({ x: cx, y: ly, z: bz - 0.26, w: bw * 0.9, h: 0.035, d: 0.46, color: "#8f6236" }, { x: cx, y: ly, z: bz - 0.03, w: bw * 0.9, h: 0.1, d: 0.025, color: "#a87742" }, { x: cx + bw * 0.44, y: ly, z: bz - 0.26, w: 0.025, h: 0.1, d: 0.46, color: "#a87742" }, { x: cx, y: ly - 0.075, z: bz + 0.01, w: 0.18, h: 0.07, d: 0.012, color: "#fff7df" });
            if (!x) continue;
            const kind = Math.floor(rnd01(x.id + "druh") * 3), cnt = Math.round(fill(x) * (kind === 0 ? 4 : 10));
            for (let k = 0; k < cnt; k++) {
              const a = rnd01(`${f.id}${li}${s}${k}a`), b = rnd01(`${f.id}${li}${s}${k}b`);
              if (kind === 0) loaf.push({ x: cx + ((k % 2) - 0.5) * bw * 0.4, y: ly + 0.04 + Math.floor(k / 2) * 0.1, z: bz - 0.26, w: 0.22, h: 0.15, d: 0.36, color: packColor(x), rotY: (a - 0.5) * 0.3 });
              else bread.push({ x: cx + (a - 0.5) * bw * 0.62, y: ly + 0.04 + (k > 5 ? 0.07 : 0), z: bz - 0.26 + (b - 0.5) * 0.3, w: kind === 1 ? 0.15 : 0.23, h: 0.09, d: kind === 1 ? 0.14 : 0.09, color: packColor(x), rotY: a * 3 });
            }
          }
        });
        addItems(inner, basket, unitBox, 0.8); addItems(inner, loaf, unitSph, 0.8); addItems(inner, bread, unitSph, 0.75);
        for (let i = 0; i < Math.max(1, Math.round(len / 6)); i++) signAt(inner, [osa ? f.name : "Čerstvé pečivo"], osa ? Math.min(2.4, len - 0.2) : 1.9, 0.44, -len / 2 + ((i + 0.5) * len) / Math.max(1, Math.round(len / 6)), H + 0.5, -wid / 2 + 0.1, 0, osa ? YEL : "#6b4423", osa ? RED : "#ffe9c4");
        break;
      }
      case "pec": {
        // pekařské pece z nerezu s prosklenými dvířky (při pečení svítí)
        const n = Math.max(1, Math.round(len / 1.1));
        const baking = hour >= 6 && hour < 19;
        for (let i = 0; i < n; i++) {
          const x = -len / 2 + (i + 0.5) * (len / n);
          block(inner, len / n - 0.06, H, wid, steel(), x, 0);
          [0.3, 1.0].forEach((y) => {
            block(inner, len / n - 0.3, 0.5, 0.02, baking ? glow("#ff9a3c", 0.9) : std("#1d2025", 0.2, 0.3), x, y, wid / 2 + 0.01, false);
            block(inner, len / n - 0.3, 0.04, 0.05, darkSteel(), x, y + 0.55, wid / 2 + 0.03, false);
          });
          block(inner, 0.25, 0.12, 0.02, glow("#4ade80", 1), x + len / n / 2 - 0.25, H - 0.25, wid / 2 + 0.01, false);
        }
        break;
      }
      case "kasa": {
        // pokladna: úzký pult s pásem (zboží jede od fronty k pokladní), skener, displej, židle; vedle ulička pro zákazníky
        const cw = Math.min(1.2, wid * 0.4), cz = -wid / 2 + 0.15 + cw / 2, laneZ = Math.min(wid / 2 - 0.45, cz + cw / 2 + 0.55);
        block(inner, len, H - 0.05, cw, std("#e4e6ea", 0.5, 0.2), 0, 0, cz);
        block(inner, len * 0.6, 0.03, cw * 0.7, std("#1b1d21", 0.9), len * 0.17, H - 0.05, cz);
        block(inner, 0.35, 0.05, cw * 0.7, std("#30343a", 0.3, 0.4), -len * 0.2, H - 0.05, cz);
        block(inner, 0.22, 0.03, 0.22, glow("#ff3b30", 0.6), -len * 0.2, H, cz, false);
        block(inner, 0.04, 0.35, 0.04, darkSteel(), -len * 0.36, H, cz - cw * 0.3);
        block(inner, 0.32, 0.22, 0.03, broken ? glow("#ff3b30", 1.2) : glow("#7fb7ff", 0.8), -len * 0.36, H + 0.35, cz - cw * 0.3, false);
        block(inner, 0.3, 0.05, 0.3, std("#2b2f36", 0.4, 0.6), -len * 0.38, H - 0.05, cz + cw * 0.25);
        block(inner, 0.45, 0.45, 0.45, std("#3b4a63", 0.7), -len * 0.3, 0, cz - cw / 2 - 0.35); // židle pokladní
        block(inner, len * 0.35, 0.7, 0.04, std("#cfd4da", 0.5, 0.5), -len * 0.32, 0, laneZ + 0.45, false); // zábradlí uličky
        block(inner, 0.05, 1.9, 0.05, darkSteel(), len / 2 - 0.05, 0, cz - cw / 2, false);
        block(inner, len, 0.1, 0.012, std("#2a6f4e", 0.5), 0, 0.62, cz + cw / 2 + 0.005, false);
        block(inner, len, 0.1, cw + 0.04, std("#33393f", 0.6), 0, 0, cz, false);
        block(inner, len * 0.62, 0.05, 0.04, steel(), len * 0.17, H - 0.03, cz + cw * 0.38, false);
        const idx = tills.findIndex((t) => t.id === f.id);
        const onBelt: Item[] = [];
        if (idx < p.openTills) for (let k = 0; k < 9; k++) onBelt.push({ x: len * 0.17 + (rnd01(`${f.id}p${k}`) - 0.5) * len * 0.5, y: H - 0.02, z: cz + (rnd01(`${f.id}q${k}`) - 0.5) * cw * 0.45, w: 0.12 + rnd01(`${k}w`) * 0.1, h: 0.08 + rnd01(`${k}h`) * 0.18, d: 0.12, color: PACK["Akční zboží"][k % 7], rotY: k });
        addItems(inner, onBelt, unitBox, 0.5, "pack");
        block(inner, 0.5, 1.15, 0.3, std("#454d56", 0.5, 0.3), len * 0.3, 0, cz - cw / 2 - 0.2);
        const gum: Item[] = [];
        [0.35, 0.62, 0.89].forEach((y, l) => { for (let k = 0; k < 4; k++) gum.push({ x: len * 0.3 - 0.18 + k * 0.12, y, z: cz - cw / 2 - 0.36, w: 0.1, h: 0.14, d: 0.05, color: PACK["Sladké a slané"][(k + l * 2) % 6] }); });
        addItems(inner, gum, unitBox, 0.5, "pack");
        const numT = cachedTex(`till-${idx}-${idx < p.openTills}`, () => signTex([String(idx + 1)], idx < p.openTills ? "#16a34a" : "#6b7280"));
        const nm = M({ map: numT, emissive: "#ffffff", emissiveIntensity: 0.15, emissiveMap: numT, side: THREE.DoubleSide });
        disposables.push(nm);
        const ns = mesh(geo(new THREE.PlaneGeometry(0.5, 0.25)), nm, len / 2 - 0.05, 2.0, cz - cw / 2, false);
        ns.rotation.y = Math.PI / 2;
        inner.add(ns);
        // místní souřadnice kusu → souřadnice mapy (kus může být otočený)
        const rotd = f.d > f.w;
        const cx0 = f.x + f.w / 2, cz0 = f.y + f.d / 2;
        const toW = (lx: number, lz: number) => (rotd ? { x: cx0 + lz, z: cz0 - lx } : { x: cx0 + lx, z: cz0 + lz });
        const q0 = toW(len / 2 + 0.45, laneZ), q1 = toW(len / 2 + 1.2, laneZ), cs = toW(-len * 0.3, cz - cw / 2 - 0.35);
        tillSpots[idx] = { x: q0.x, z: q0.z, dirX: q1.x - q0.x, dirZ: q1.z - q0.z, cashX: cs.x, cashZ: cs.z, face: rotd ? 0 : Math.PI / 2 };
        break;
      }
      case "sco": {
        const n = Math.max(1, Math.round(len / 1.5)), two = wid >= 2.6;
        (two ? [-1, 1] : [0]).forEach((side) => {
        const row = new THREE.Group();
        row.position.z = side * (wid / 2 - 0.45); row.rotation.y = side < 0 ? Math.PI : 0;
        inner.add(row);
        for (let i = 0; i < n; i++) {
          const inner = row;
          const x = -len / 2 + (i + 0.5) * (len / n);
          block(inner, 0.62, 0.1, 0.57, std("#2a6f4e", 0.5), x, 0.72, 0, false);
          block(inner, 0.6, 0.9, 0.55, std("#e9ecf0", 0.4, 0.3), x, 0, 0);
          block(inner, 0.05, 0.45, 0.05, darkSteel(), x, 0.9, -0.15);
          const scr = block(inner, 0.42, 0.3, 0.03, glow("#7fb7ff", 0.9), x, 1.25, -0.1, false);
          scr.rotation.x = -0.35;
          block(inner, 0.5, 0.04, 0.4, std("#30343a", 0.3, 0.5), x + 0.55, 0.85, 0);
          block(inner, 0.08, 0.12, 0.08, glow(p.state.sco.length && i === 0 && side >= 0 ? "#f59e0b" : "#22c55e", 1.5), x, 1.5, -0.2, false);
        }
        });
        break;
      }
      case "vykup": {
        block(inner, len, H, wid, std("#2e9c5f", 0.45, 0.2));
        block(inner, len * 0.8, 0.35, 0.02, std("#0d1b12", 0.2, 0.3), 0, 0.9, wid / 2 + 0.01, false);
        block(inner, len * 0.3, 0.12, 0.02, glow("#a7f3d0", 1.2), 0, 1.45, wid / 2 + 0.01, false);
        block(inner, len * 0.6, 0.2, 0.02, glow("#e6fffa", 0.5), 0, 1.65, wid / 2 + 0.01, false);
        break;
      }
      case "dvere": {
        block(inner, len, 0.12, wid + 0.1, darkSteel(), 0, H - 0.12);
        block(inner, 0.1, H, wid + 0.1, darkSteel(), -len / 2, 0);
        block(inner, 0.1, H, wid + 0.1, darkSteel(), len / 2, 0);
        block(inner, len / 2 - 0.15, H - 0.15, 0.03, glass(), -len / 4 - 0.25, 0, 0, false);
        block(inner, len / 2 - 0.15, H - 0.15, 0.03, glass(), len / 4 + 0.25, 0, 0, false);
        block(inner, len * 0.6, 0.3, 0.02, glow(broken ? "#ff3b30" : "#22c55e", 0.6), 0, H + 0.05, 0, false);
        break;
      }
      case "vozik": {
        // nákupní vozíky zasunuté do sebe
        const n = Math.max(1, Math.floor((len - 0.5) / 0.3)), lanes = Math.max(1, Math.floor(wid / 0.7));
        for (let k = 0; k < lanes; k++) for (let i = 0; i < n; i++) cartAt(inner, -len / 2 + 0.5 + i * 0.3, (k - (lanes - 1) / 2) * 0.7);
        break;
      }
      case "pucka": {
        block(inner, 0.9, 0.6, 0.6, std("#2f6fd6", 0.4, 0.2), 0, 0.08, 0);
        block(inner, 0.5, 0.08, 0.4, std("#1d2025", 0.6), -0.1, 0.68, 0);
        block(inner, 0.04, 0.5, 0.04, darkSteel(), 0.35, 0.68, 0);
        block(inner, 0.3, 0.04, 0.04, darkSteel(), 0.35, 1.15, 0);
        block(inner, 0.95, 0.08, 0.7, std("#1d2025", 0.8), 0, 0, 0);
        const lvl = p.state.battery;
        block(inner, 0.12, 0.05, 0.02, glow(lvl < 15 ? "#ef4444" : "#22c55e", 1.5), 0.2, 0.55, 0.31, false);
        break;
      }
      case "mop": {
        const bucket = mesh(unitCyl, std("#f2c94c", 0.5), 0, 0.17, 0);
        bucket.scale.set(0.38, 0.34, 0.38);
        inner.add(bucket);
        block(inner, 0.03, 1.25, 0.03, std("#a0a0a0", 0.4, 0.7), 0.05, 0, 0.05, false);
        // cedule „Pozor mokrá podlaha“
        const s1 = block(inner, 0.3, 0.6, 0.02, std("#f5c518", 0.5), -0.4, 0, 0.1);
        s1.rotation.x = 0.2;
        break;
      }
      case "paleta": case "skladregal": {
        const palet = (parent: THREE.Object3D, x: number, y: number, z: number, w: number, d: number, load: number, seed: string) => {
          block(parent, w, 0.04, d, wood("#b8925a"), x, y + 0.1, z);
          [-1, 0, 1].forEach((a) => block(parent, 0.1, 0.1, d, wood("#96723f"), x + a * (w / 2 - 0.06), y, z, false));
          const stack: Item[] = [];
          const cols = 2, rows = 2;
          for (let s = 0; s < load; s++) for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
            if (rnd01(`${seed}${s}${c}${r}`) < 0.12 && s === load - 1) continue;
            stack.push({ x: x - w / 4 + c * (w / 2), y: y + 0.14 + s * 0.3, z: z - d / 4 + r * (d / 2), w: w / 2 * 0.94, h: 0.29, d: d / 2 * 0.94, color: ["#c49a6c", "#b8875a", "#d2a679", "#e6e1d6"][hashStr(`${seed}${s}`) % 4] });
          }
          addItems(parent, stack, unitBox, 0.85, "carton");
          if (load) block(parent, w * 1.01, load * 0.3, d * 1.01, mat("film", () => M({ color: "#ffffff", transparent: true, opacity: 0.12, roughness: 0.15, depthWrite: false })), x, y + 0.14, z, false);
        };
        if (kind === "paleta") {
          const n = Math.max(1, Math.round((f.w * f.d) / 2.2));
          for (let i = 0; i < n; i++) palet(inner, -len / 2 + (i + 0.5) * (len / n), 0, 0, Math.min(1.1, len / n - 0.1), Math.min(1.1, wid - 0.1), 2 + (hashStr(f.id + i) % 3), f.id + i);
        } else {
          // regálový systém: modré stojny, oranžové nosníky, palety ve třech patrech
          const bays = Math.max(1, Math.round(len / 2.7));
          const bayL = len / bays;
          for (let b = 0; b <= bays; b++) {
            const x = -len / 2 + b * bayL;
            [-1, 1].forEach((s) => block(inner, 0.08, H, 0.08, std("#1f4fa8", 0.5, 0.4), x, 0, s * (wid / 2 - 0.05)));
          }
          [0.0, 1.0, 2.0].forEach((ly, li) => {
            if (ly > 0) [-1, 1].forEach((s) => block(inner, len, 0.1, 0.06, std("#f07f13", 0.5, 0.3), 0, ly, s * (wid / 2 - 0.05), false));
            for (let b = 0; b < bays; b++) {
              const x = -len / 2 + (b + 0.5) * bayL;
              [-1, 1].forEach((h2) => {
                if (rnd01(`${f.id}-${li}-${b}-${h2}`) < 0.2) return;
                palet(inner, x + h2 * bayL / 4, ly + 0.1, 0, bayL / 2 - 0.15, wid - 0.25, 2, `${f.id}${li}${b}${h2}`);
              });
            }
          });
        }
        break;
      }
      case "mriz": {
        block(inner, len, 0.06, 0.06, darkSteel(), 0, H - 0.06, 0, false);
        block(inner, len, 0.06, 0.06, darkSteel(), 0, 0, 0, false);
        const n = Math.max(2, Math.round(len / 0.12));
        const bars: Item[] = [];
        for (let i = 0; i <= n; i++) bars.push({ x: -len / 2 + (i * len) / n, y: 0, z: 0, w: 0.02, h: H, d: 0.02, color: "#565e69" });
        for (let i = 1; i < 6; i++) bars.push({ x: 0, y: (i * H) / 6, z: 0, w: len, h: 0.02, d: 0.02, color: "#565e69" });
        addItems(inner, bars, unitBox, 0.4);
        break;
      }
      case "kamion": {
        const wid = Math.min(Wd(f), 2.6);
        // kamion s návěsem (stojí u rampy při ranním závozu)
        const tl = len * 0.78;
        block(inner, tl, 2.6, wid * 0.95, std("#f5f5f5", 0.5, 0.2), -len / 2 + tl / 2, 0.8);
        block(inner, len - tl - 0.1, 2.0, wid * 0.9, std("#1f4fa8", 0.35, 0.4), len / 2 - (len - tl) / 2, 0.7);
        block(inner, 0.02, 0.8, wid * 0.7, glass(), len / 2 + 0.01, 1.7, 0, false);
        [-len / 2 + 0.8, -len / 2 + 1.8, len / 2 - 0.6].forEach((x) => [-1, 1].forEach((s) => {
          const w = mesh(unitCyl, std("#151515", 0.9), x, 0.45, s * wid * 0.45);
          w.scale.set(0.9, 0.3, 0.9);
          w.rotation.x = Math.PI / 2;
          inner.add(w);
        }));
        break;
      }
      case "stul": {
        block(inner, len, 0.04, wid, std("#c7a77b", 0.6), 0, H - 0.04);
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => block(inner, 0.05, H - 0.04, 0.05, darkSteel(), a * (len / 2 - 0.08), 0, b * (wid / 2 - 0.08), false));
        if (layout.rooms.some((r) => r.kind === "kancelar" && f.x + f.w / 2 >= r.x && f.x + f.w / 2 <= r.x + r.w && f.y + f.d / 2 >= r.y && f.y + f.d / 2 <= r.y + r.d)) {
          block(inner, 0.5, 0.32, 0.03, glow("#9cc8ff", 0.5), 0, H + 0.05, -wid / 4, false); // monitor
          block(inner, 0.45, 0.02, 0.15, std("#2b2f36", 0.5), 0, H, wid / 6, false);
        }
        break;
      }
      case "skrinky": {
        const n = Math.max(1, Math.round(len / 0.4));
        for (let i = 0; i < n; i++) {
          const x = -len / 2 + (i + 0.5) * (len / n);
          block(inner, len / n - 0.02, H, wid, std(i % 2 ? "#8f9ba7" : "#9aa6b2", 0.5, 0.5), x, 0);
          block(inner, 0.03, 0.1, 0.02, steel(), x + len / n / 4, H / 2, wid / 2 + 0.01, false);
        }
        break;
      }
      case "trezor": {
        block(inner, len, H, wid, std("#3a3f47", 0.35, 0.8));
        block(inner, 0.12, 0.12, 0.03, steel(), 0, H * 0.6, wid / 2 + 0.01, false);
        break;
      }
      case "tiskarna": {
        block(inner, len, 0.75, wid, std("#c7a77b", 0.6));
        block(inner, 0.35, 0.2, 0.3, std("#59606b", 0.5, 0.3), 0, 0.75);
        break;
      }
      case "lis": {
        block(inner, len, H, wid, std("#7d8f6a", 0.5, 0.3));
        block(inner, len * 0.7, 0.8, 0.02, std("#1d2025", 0.4), 0, 0.9, wid / 2 + 0.01, false);
        block(inner, 0.15, 0.15, 0.03, glow("#ef4444", 1), len / 2 - 0.25, H - 0.35, wid / 2 + 0.01, false);
        break;
      }
      default:
        block(inner, len, H, wid, std("#bbb", 0.6));
    }
    // Neviditelný „obal“ na klikání (celý kus vybavení jako jeden cíl).
    const hit = mesh(bx(f.w, H + 0.2, f.d), mat("hit", () => new THREE.MeshBasicMaterial({ visible: false })), 0, (H + 0.2) / 2, 0, false);
    hit.castShadow = false;
    hit.userData.static = false;
    hit.userData.sel = { type: "fixture", id: f.id };
    g.add(hit);
    pickables.push(hit);
    root.add(g);
    anchors.push({ id: f.id, pos: new THREE.Vector3(f.x + f.w / 2, H + (kind === "regal" ? 0.95 : 0.35), f.y + f.d / 2) });
  });

  /* --- špína na podlaze --- */
  const dirtCol: Record<string, string> = { "rozlité": "#7fb3e6", "bláto": "#6f5333", "rozbité": "#b53a36", "obaly": "#cdbb8a" };
  p.state.dirt.forEach((d) => {
    const m = M({ color: dirtCol[d.kind] ?? "#888", transparent: true, opacity: d.kind === "rozlité" ? 0.55 : 0.85, roughness: d.kind === "rozlité" ? 0.05 : 0.9, depthWrite: false });
    disposables.push(m);
    const s = mesh(geo(new THREE.CircleGeometry(0.55, 20)), m, d.x, 0.1, d.y, false);
    s.renderOrder = 4;
    s.rotation.x = -Math.PI / 2;
    s.scale.set(1 + rnd01(d.id) * 0.6, 0.7 + rnd01(d.id + "y") * 0.5, 1);
    s.userData.sel = { type: "dirt", id: d.id };
    s.userData.static = false;
    root.add(s);
    pickables.push(s);
    if (d.kind === "rozlité" || d.kind === "rozbité") {
      // žlutá cedule „Pozor mokrá podlaha“
      const sg = new THREE.Group();
      sg.position.set(d.x + 0.7, 0, d.y);
      const a = block(sg, 0.32, 0.62, 0.02, std("#f5c518", 0.5), 0, 0, 0.1);
      a.rotation.x = -0.25;
      const b = block(sg, 0.32, 0.62, 0.02, std("#f5c518", 0.5), 0, 0, -0.1);
      b.rotation.x = 0.25;
      root.add(sg);
    }
    if (d.kind === "obaly" || d.kind === "rozbité") {
      const bits: Item[] = [];
      for (let i = 0; i < 6; i++) bits.push({ x: d.x + (rnd01(d.id + i) - 0.5) * 0.8, y: 0.04, z: d.y + (rnd01(d.id + "z" + i) - 0.5) * 0.6, w: 0.12, h: 0.03, d: 0.09, color: d.kind === "obaly" ? "#e8dcc0" : "#7a2a2a", rotY: rnd01(d.id + "r" + i) * 3 });
      addItems(root, bits, unitBox, 0.8);
    }
  });

  /* --- stropní světla: zářivky jsou vidět jen zespodu, na podlaze dělají měkký odraz --- */
  const lampM = mat("lamp", () => new THREE.MeshBasicMaterial({ color: "#fffaf0" }));
  layout.rooms.filter((r) => r.kind === "plocha" || r.kind === "vestibul" || r.kind === "pekarna").forEach((r) => {
    const step = r.kind === "plocha" ? 5 : r.w / 2;
    for (let x = r.x + step / 2; x < r.x + r.w; x += step) {
      const o = mesh(unitPlane, lampM, x, WALL_H, r.y + r.d / 2, false);
      o.rotation.x = Math.PI / 2; o.scale.set(0.2, r.d - 2, 1); o.receiveShadow = false;
      root.add(o);
      flat(root, decal("streak", streakTex, r.kind === "pekarna" ? "#ffe2b0" : "#ffffff", r.kind === "plocha" ? 0.34 : 0.22, true), x, r.y + r.d / 2, 1.9, r.d - 1.4, 0.08, 2);
    }
  });

  void day;
  flushItems();
  // Slití statických dílů podle materiálu: z ~1500 samostatných kusů je pár desítek (hlavní zrychlení).
  const merge = (BGU as unknown as { mergeGeometries?: (g: THREE.BufferGeometry[]) => THREE.BufferGeometry | null; mergeBufferGeometries?: (g: THREE.BufferGeometry[]) => THREE.BufferGeometry | null });
  const mergeFn = merge.mergeGeometries ?? merge.mergeBufferGeometries;
  if (mergeFn) {
    root.updateMatrixWorld(true);
    const groups = new Map<THREE.Material, THREE.Mesh[]>();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.userData.static || (m as unknown as { isInstancedMesh?: boolean }).isInstancedMesh || Array.isArray(m.material)) return;
      const k = m.material as THREE.Material;
      const l = groups.get(k);
      if (l) l.push(m); else groups.set(k, [m]);
    });
    groups.forEach((list, material) => {
      if (list.length < 2) return;
      const parts = list.map((m) => { const g2 = m.geometry.clone(); g2.applyMatrix4(m.matrixWorld); return g2; });
      let merged: THREE.BufferGeometry | null = null;
      try { merged = mergeFn(parts); } catch { merged = null; }
      parts.forEach((g2) => g2.dispose());
      if (!merged) return;
      disposables.push(merged);
      list.forEach((m) => m.parent?.remove(m));
      const big = new THREE.Mesh(merged, material);
      big.castShadow = list.some((m) => m.castShadow);
      big.receiveShadow = list.some((m) => m.receiveShadow);
      big.renderOrder = list[0].userData.order ?? 0;
      root.add(big);
    });
  }
  return { root, walls, pickables, anchors, disposables, tillSpots, bounds: { W, D } };
}

/* ---------- Komponenta ---------- */

function Store3D(p: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null); // sem se vloží plátno WebGL (React do něj nesahá)
  const pinRefs = useRef(new Map<string, HTMLDivElement>());
  const tagRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const tipRef = useRef<HTMLDivElement>(null);
  const live = useRef(p);
  live.current = p;
  const three = useRef<{
    renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight;
    built: Built | null; people: THREE.Group; selBox: THREE.BoxHelper | null; envTex: THREE.Texture | null;
  } | null>(null);
  const [ready, setReady] = useState(false);
  const [hoverName, setHoverName] = useState<string | null>(null);
  const [buildTick, setBuildTick] = useState(0); // po přestavbě znovu navázat zvýraznění výběru
  const camLocal = useRef<{ rot: number; tilt: number; zoom: number; pan: { x: number; y: number } } | null>(null);
  const needRender = useRef(true);
  const fpsRef = useRef<HTMLDivElement>(null);
  // Tlačítka v liště (otočit, zoom, výchozí pohled) se propíšou do kamery.
  useEffect(() => {
    const c = camLocal.current;
    if (!c) return;
    c.rot = p.rot; c.tilt = p.tilt; c.zoom = p.zoom; c.pan = { ...p.pan };
  }, [p.rot, p.tilt, p.zoom, p.pan]);

  // Klíč, při jehož změně se scéna postaví znovu (rozložení, zaplnění regálů, poruchy, denní doba, špína).
  const sceneKey = useMemo(() => JSON.stringify({
    l: p.layout,
    s: p.products.map((x) => `${x.id}:${x.max > 0 ? Math.round((10 * x.shelf) / x.max) : 0}:${x.warehouse > 0 ? 1 : 0}`).join(","),
    e: p.equipment.filter((x) => x.broken).map((x) => x.id).join(","),
    h: p.hour >= 5 && p.hour < 8 ? "k" : "",
    b: p.hour >= 6 && p.hour < 19 ? "b" : "", ph: phaseOf(p.hour), op: p.hour >= 7 && p.hour < 21 ? 1 : 0,
    out: `${Math.min(24, p.state.carts ?? 0)}|${Math.round((p.state.snow ?? 0) / 10)}`,
    d: p.state.dirt.map((x) => x.id).join(","),
    o: p.openTills, sc: p.state.sco.length, bat: p.state.battery < 15,
  }), [p.layout, p.products, p.equipment, p.hour, p.state.dirt, p.openTills, p.state.sco.length, p.state.battery, p.state.carts, p.state.snow]);

  // Založení rendereru, kamery a světel (jednou).
  useEffect(() => {
    const wrap = wrapRef.current, host = hostRef.current;
    if (!wrap || !host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: live.current.quality !== "min", powerPreference: "high-performance" });
    } catch {
      live.current.onFail();
      return;
    }
    const hi = live.current.quality === "high";
    const qual = live.current.quality;
    // Ostrost podle toho, co se děje: při otáčení nižší rozlišení (plynulost), když mapa stojí, plné a vyhlazené.
    const dpr = window.devicePixelRatio || 1;
    const RES = hi ? { drag: Math.min(dpr, 1.25), live: Math.min(dpr, 1.5), still: Math.min(Math.max(dpr, 1.5), 2) }
      : qual === "low" ? { drag: 1, live: Math.min(dpr, 1.25), still: Math.min(Math.max(dpr, 1.5), 2) }
      : { drag: 0.65, live: 0.75, still: 2 };
    let res = RES.live;
    renderer.setPixelRatio(res);
    renderer.shadowMap.enabled = hi;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false; // stíny se spočítají jen po přestavbě scény, ne v každém snímku
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    let envTex: THREE.Texture | null = null;
    if (hi) try {
      const pm = new THREE.PMREMGenerator(renderer);
      envTex = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      (scene as unknown as { environmentIntensity?: number }).environmentIntensity = 0.5;
      pm.dispose();
    } catch { /* bez odrazů */ }
    const camera = new THREE.PerspectiveCamera(38, 1, 1, 420);
    const hemi = new THREE.HemisphereLight("#eaf2ff", "#8a8577", hi ? 0.7 : 1.6);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight("#fff4e0", 1.6);
    sun.castShadow = hi;
    sun.shadow.mapSize.set(1536, 1536);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);
    scene.add(sun.target);
    const people = new THREE.Group();
    scene.add(people);
    three.current = { renderer, scene, camera, sun, hemi, built: null, people, selBox: null, envTex };
    const resize = () => {
      const w = wrap.clientWidth, h = wrap.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    setReady(true);

    // Zákazníci a pokladní: jednoduché postavičky, chodí mezi body na prodejně.
    const bodyG = new THREE.CapsuleGeometry(0.2, 0.75, hi ? 4 : 2, hi ? 10 : 6);
    const PM = (color: string): THREE.Material => (hi ? new THREE.MeshStandardMaterial({ color, roughness: 0.75 }) : new THREE.MeshLambertMaterial({ color }));
    const SHIRTS = ["#e76f51", "#2a9d8f", "#457b9d", "#e9c46a", "#8e7dbe", "#f4a261", "#6c757d", "#d62828", "#264653", "#bc6c25"];
    const shirtM = SHIRTS.map((c) => PM(c));
    const staffM = PM("#1d4ed8");
    // Postava je jeden slitý kus s barvami ve vrcholech (nohy, tělo, ruce, hlava, vlasy) – jedna kreslicí operace na člověka.
    const merge2 = (BGU as unknown as { mergeGeometries?: (g: THREE.BufferGeometry[]) => THREE.BufferGeometry | null; mergeBufferGeometries?: (g: THREE.BufferGeometry[]) => THREE.BufferGeometry | null });
    const mergeP = merge2.mergeGeometries ?? merge2.mergeBufferGeometries;
    const personM = PM("#ffffff") as THREE.MeshLambertMaterial; personM.vertexColors = true;
    const personGeos = new Map<string, THREE.BufferGeometry>();
    const personGeo = (shirt: string, k: number, cart: boolean) => {
      const key = `${shirt}-${k}-${cart}`;
      const old = personGeos.get(key);
      if (old) return old;
      const parts: THREE.BufferGeometry[] = [];
      const add = (g: THREE.BufferGeometry, color: string, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0) => {
        g.scale(sx, sy, sz); g.rotateX(rx); g.translate(x, y, z);
        const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
        g.setAttribute("color", new THREE.BufferAttribute(a, 3));
        parts.push(g);
      };
      const skinC = ["#f1c9a5", "#e3b48c", "#f6d7bd"][k % 3], hair = ["#3a2618", "#1d1a18", "#b98d4f", "#7a4a2a", "#9b9b9b"][k % 5], trousers = ["#2b3442", "#3f4a5a", "#57503f", "#22262c"][k % 4];
      const cyl = () => new THREE.CylinderGeometry(0.5, 0.42, 1, 7);
      [-1, 1].forEach((s) => {
        add(cyl(), trousers, s * 0.09, 0.42, s * 0.05, 0.16, 0.8, 0.17);
        add(new THREE.BoxGeometry(1, 1, 1), "#1b1b1d", s * 0.09, 0.04, s * 0.05 + 0.04, 0.12, 0.08, 0.25);
        add(cyl(), shirt, s * 0.25, 1.1, cart ? 0.14 : 0, 0.11, 0.52, 0.12, cart ? -0.9 : 0);
        add(new THREE.SphereGeometry(0.5, 6, 4), skinC, s * 0.25, cart ? 0.95 : 0.82, cart ? 0.36 : 0, 0.1, 0.1, 0.1);
      });
      add(new THREE.SphereGeometry(0.5, 10, 7), shirt, 0, 1.1, 0, 0.44, 0.72, 0.29);
      add(new THREE.SphereGeometry(0.5, 9, 7), skinC, 0, 1.6, 0, 0.21, 0.26, 0.23);
      add(new THREE.SphereGeometry(0.5, 9, 6), hair, 0, 1.665, -0.025, 0.235, 0.2, 0.24);
      if (cart) {
        const bar = (x: number, y: number, z: number, w: number, h: number, d: number, c = "#aab2ba") => add(new THREE.BoxGeometry(1, 1, 1), c, x, y, z, w, h, d);
        bar(0, 0.98, 0.42, 0.5, 0.04, 0.04, "#c92a2a"); bar(0, 0.5, 0.86, 0.44, 0.02, 0.72);
        [0.62, 0.76, 0.9].forEach((y) => { [-1, 1].forEach((s) => bar(s * 0.24, y, 0.86, 0.02, 0.025, 0.8)); [0.46, 1.26].forEach((z) => bar(0, y, z, 0.5, 0.025, 0.02)); });
        [-1, 1].forEach((a) => [0.54, 1.18].forEach((z) => bar(a * 0.2, 0.27, z, 0.025, 0.46, 0.025)));
        ["#d64545", "#f2c94c", "#2f6fd6", "#6a994e"].forEach((c, i) => bar((i % 2 ? 1 : -1) * 0.1, 0.6, 0.68 + Math.floor(i / 2) * 0.32, 0.17, 0.18, 0.22, c));
      }
      const g = (mergeP && mergeP(parts)) || bodyG.clone();
      parts.forEach((x) => x.dispose());
      personGeos.set(key, g);
      return g;
    };
    const blobM = new THREE.MeshBasicMaterial({ map: cachedTex("shadow", shadowTex), color: "#000000", transparent: true, opacity: 0.8, depthWrite: false });
    const blobG = new THREE.PlaneGeometry(0.95, 0.85); blobG.rotateX(-Math.PI / 2);
    let personN = 0;
    const makePerson = (m: THREE.Material, cart = false) => {
      const g = new THREE.Group(), i = shirtM.indexOf(m);
      g.add(new THREE.Mesh(personGeo(i < 0 ? "#1d4ed8" : SHIRTS[i], personN++ % 7, cart), personM));
      const sh = new THREE.Mesh(blobG, blobM); sh.position.y = 0.09; g.add(sh);
      return g;
    };
    const crowd: { g: THREE.Group; tx: number; tz: number }[] = [];
    const queueG: THREE.Group[] = [];
    // Lidé ze směny: chodí mezi místy, kde mají práci, a vezou k tomu paleťák nebo přepravku.
    type Walker = { g: THREE.Group; look: string; key: string; leg: number; path: { x: number; y: number }[]; wait: number };
    const crew = new Map<string, Walker>();
    const toolGeos = new Map<string, THREE.BufferGeometry>();
    const toolGeo = (kind: "paletak" | "prepravka") => {
      const old = toolGeos.get(kind);
      if (old) return old;
      const parts: THREE.BufferGeometry[] = [];
      const bar = (color: string, x: number, y: number, z: number, w: number, h: number, d: number) => {
        const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z);
        const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
        g.setAttribute("color", new THREE.BufferAttribute(a, 3)); parts.push(g);
      };
      if (kind === "paletak") {
        bar("#c81e1e", 0, 0.85, 0.42, 0.42, 0.05, 0.05); bar("#c81e1e", 0, 0.5, 0.5, 0.06, 0.75, 0.06); bar("#c81e1e", 0, 0.2, 0.6, 0.5, 0.25, 0.2);
        [-1, 1].forEach((k) => bar("#c81e1e", k * 0.2, 0.1, 1.2, 0.15, 0.06, 1.1));
        bar("#b58652", 0, 0.2, 1.25, 0.82, 0.12, 1.15);
        ["#c99a62", "#b9854a", "#d6ab74", "#c08f55"].forEach((c, i) => bar(c, (i % 2 ? 1 : -1) * 0.2, 0.48, 1.25 + (i < 2 ? -1 : 1) * 0.28, 0.38, 0.44, 0.54));
        ["#d0a068", "#bd8a4e"].forEach((c, i) => bar(c, 0, 0.86, 1.25 + (i ? 1 : -1) * 0.28, 0.72, 0.3, 0.52));
      } else {
        bar("#1f7a4d", 0, 0.98, 0.42, 0.5, 0.2, 0.34);
        ["#d62828", "#f77f00", "#a7c957", "#fcbf49"].forEach((c, i) => bar(c, (i % 2 ? 1 : -1) * 0.11, 1.1, 0.35 + Math.floor(i / 2) * 0.14, 0.15, 0.1, 0.11));
      }
      const g = (mergeP && mergeP(parts)) || new THREE.BoxGeometry(0.4, 0.2, 0.3);
      parts.forEach((x) => x.dispose());
      toolGeos.set(kind, g);
      return g;
    };
    let gridOf: StoreLayout | null = null, grid: Grid | null = null;
    const cashiers: THREE.Group[] = [];

    // Kamera se při tažení mění jen tady (bez překreslování celé stránky); do lišty se uloží po puštění myši.
    const cam = { rot: live.current.rot, tilt: live.current.tilt, zoom: live.current.zoom, pan: { ...live.current.pan } };
    camLocal.current = cam;
    let commitT = 0;
    const commit = () => {
      window.clearTimeout(commitT);
      commitT = window.setTimeout(() => {
        const L = live.current;
        L.setRot(() => cam.rot); L.setTilt(() => cam.tilt); L.setZoom(() => cam.zoom); L.setPan(() => ({ ...cam.pan }));
      }, 150);
    };
    let lastFrame = 0, lastKey = "", slowSum = 0, slowN = 0, slowDone = false, pinsKey = "", lastCam = "", camAt = 0, moveAt = 0;
    const startedAt = performance.now();
    let hoverEv: PointerEvent | null = null, lastHover = 0;
    const ray = new THREE.Raycaster();
    const v2 = new THREE.Vector2();
    const tmp = new THREE.Vector3();
    let raf = 0;
    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick);
      const L = live.current;
      const t3 = three.current;
      if (!t3 || !t3.built || document.hidden) return;
      // nejvýš ~30 snímků za sekundu (úsporná kvalita 20) – víc hra nepotřebuje
      if (ts - lastFrame < (L.quality === "min" ? 48 : 32)) return;
      const dt = lastFrame ? ts - lastFrame : 33;
      lastFrame = ts;
      // měření plynulosti: když to průběžně nestíhá (pod ~22 snímků/s), kvalita se sníží o stupeň
      // (jednorázové zaseknutí stránky nad 250 ms se nepočítá, za to mapa nemůže)
      if (ts - startedAt > 2000 && dt < 250) { slowSum += dt; slowN++; }
      if (slowN >= 45) {
        const avg = slowSum / slowN;
        slowSum = 0; slowN = 0;
        if (fpsRef.current) fpsRef.current.textContent = `${Math.round(1000 / avg)} FPS`;
        if (avg > 45 && L.quality !== "min" && !slowDone) { slowDone = true; L.onSlow(); }
        // ani úsporná kvalita nestačí: v pohybu ještě ubere rozlišení (stojící obraz zůstane ostrý)
        if (avg > 90 && L.quality === "min" && RES.live > 0.5) { RES.drag = Math.max(0.45, RES.drag - 0.15); RES.live = Math.max(0.5, RES.live - 0.15); }
      }
      // hover (název pod myší) – nejvýš 8× za sekundu
      if (hoverEv && ts - lastHover > 120) { lastHover = ts; doHover(hoverEv); hoverEv = null; }
      const { W, D } = t3.built.bounds;
      // kamera podle otočení, náklonu a přiblížení
      const C = camLocal.current ?? cam;
      const az = (-C.rot * Math.PI) / 180, pol = (clamp3(C.tilt, 15, 85) * Math.PI) / 180;
      const dist = (Math.max(W, D) * 1.17) / clamp3(C.zoom, 0.3, 2.5);
      const rx = Math.cos(az), rz = -Math.sin(az); // vpravo na obrazovce
      const fx = Math.sin(az), fz = Math.cos(az); // k divákovi
      const k = 1 / (18 * C.zoom);
      const tx = W / 2 - rx * C.pan.x * k - fx * (C.pan.y - 10) * k;
      const tz = D / 2 - rz * C.pan.x * k - fz * (C.pan.y - 10) * k;
      camera.position.set(tx + dist * Math.sin(pol) * fx, dist * Math.cos(pol), tz + dist * Math.sin(pol) * fz);
      camera.lookAt(tx, 0, tz);
      camera.updateMatrixWorld(); // značky nad vybavením se počítají hned, musí sedět na nový pohled
      // stěny otočené k divákovi se sklopí (jako v The Sims), ať je vidět dovnitř
      let moving = false;
      t3.built.walls.forEach((w) => {
        const dot = (camera.position.x - w.cx) * w.nx + (camera.position.z - w.cz) * w.nz;
        const target = dot > 0 ? 0.08 : 1;
        if (Math.abs(target - w.mesh.scale.y) < 0.002) return;
        moving = true;
        w.mesh.scale.y += (target - w.mesh.scale.y) * 0.3;
        w.mesh.position.y = (WALL_H * w.mesh.scale.y) / 2;
      });
      // zákazníci
      const now = Date.now();
      const pts = L.walkPoints;
      const want = pts.length ? (L.quality === "min" ? Math.min(6, L.shoppers) : L.shoppers) : 0;
      while (crowd.length < want) { const g = makePerson(shirtM[crowd.length % shirtM.length], crowd.length % 5 < 3); people.add(g); const pt = pts[hashStr(`start${crowd.length}`) % pts.length]; g.position.set(pt.x, 0, pt.y); crowd.push({ g, tx: pt.x, tz: pt.y }); }
      while (crowd.length > want) { const c = crowd.pop(); if (c) people.remove(c.g); }
      crowd.forEach((c, i) => {
        const step = Math.floor((now / 1000 + i * 2.3) / 6);
        const pt = pts[(hashStr(`${i}-${step}`)) % pts.length];
        c.tx = pt.x; c.tz = pt.y;
        const dx = c.tx - c.g.position.x, dz = c.tz - c.g.position.z;
        const dd = Math.hypot(dx, dz);
        if (dd > 0.05) {
          const sp = Math.min(dd, 0.025);
          c.g.position.x += (dx / dd) * sp; c.g.position.z += (dz / dd) * sp;
          c.g.rotation.y = Math.atan2(dx, dz);
          c.g.position.y = Math.abs(Math.sin(now / 160 + i)) * 0.03;
          moving = true;
        }
      });
      // fronty a pokladní u otevřených pokladen
      const spots = t3.built.tillSpots.filter(Boolean);
      const open = Math.min(L.openTills, spots.length);
      const qNeed: { x: number; z: number }[] = [];
      for (let ti = 0; ti < open; ti++) {
        const n = Math.min(5, Math.floor(L.queueTotal / Math.max(1, open)) + (ti < L.queueTotal % Math.max(1, open) ? 1 : 0));
        for (let j = 0; j < n; j++) qNeed.push({ x: spots[ti].x + spots[ti].dirX * j, z: spots[ti].z + spots[ti].dirZ * j });
      }
      while (queueG.length < qNeed.length) { const g = makePerson(shirtM[(queueG.length * 3 + 1) % shirtM.length]); people.add(g); queueG.push(g); }
      while (queueG.length > qNeed.length) { const g = queueG.pop(); if (g) people.remove(g); }
      if (queueG.length) moving = true;
      queueG.forEach((g, i) => { g.position.x += (qNeed[i].x - g.position.x) * 0.08; g.position.z += (qNeed[i].z - g.position.z) * 0.08; g.rotation.y = Math.atan2(-spots[0].dirX, -spots[0].dirZ); });
      while (cashiers.length < open) { const g = makePerson(staffM); people.add(g); cashiers.push(g); }
      while (cashiers.length > open) { const g = cashiers.pop(); if (g) people.remove(g); }
      cashiers.forEach((g, i) => { g.position.set(spots[i].cashX, -0.25, spots[i].cashZ); g.rotation.y = spots[i].face; });
      // lidé ze směny
      if (gridOf !== L.layout) { gridOf = L.layout; grid = staffGrid(L.layout); }
      const here = new Set(L.staff.map((w) => w.id));
      crew.forEach((c, id) => { if (!here.has(id)) { people.remove(c.g); crew.delete(id); needRender.current = true; } });
      L.staff.forEach((w, i) => {
        const look = `${w.role}${w.tool ?? ""}`, key = `${w.act}${w.spots.map((q) => `${q.x},${q.y}`).join(";")}`;
        let c = crew.get(w.id);
        if (!c) {
          const s0 = w.spots[i % w.spots.length];
          c = { g: new THREE.Group(), look: "", key, leg: i % w.spots.length, path: [], wait: now + 1500 + (hashStr(w.id) % 5000) };
          c.g.position.set(s0.x, 0, s0.y);
          people.add(c.g); crew.set(w.id, c);
        }
        if (c.look !== look) {
          c.look = look;
          c.g.clear();
          c.g.add(new THREE.Mesh(personGeo(STAFF_COLOR[w.role], hashStr(w.id) % 7, false), personM));
          const sh = new THREE.Mesh(blobG, blobM); sh.position.y = 0.09; c.g.add(sh);
          if (w.tool) c.g.add(new THREE.Mesh(toolGeo(w.tool), personM));
          needRender.current = true;
        }
        if (c.key !== key) { c.key = key; c.leg = 0; c.wait = 0; c.path = grid ? staffPath(grid, { x: c.g.position.x, y: c.g.position.z }, w.spots[0]) : [w.spots[0]]; }
        if (!c.path.length) {
          if (now < c.wait || w.spots.length < 2) return;
          c.leg = (c.leg + 1) % w.spots.length;
          c.path = grid ? staffPath(grid, { x: c.g.position.x, y: c.g.position.z }, w.spots[c.leg]) : [w.spots[c.leg]];
        }
        let go = (w.tool === "paletak" ? 1.0 : 1.35) * Math.min(0.2, dt / 1000);
        while (go > 0 && c.path.length) {
          const q = c.path[0], dx = q.x - c.g.position.x, dz = q.y - c.g.position.z, dd = Math.hypot(dx, dz);
          if (dd > 0.02) c.g.rotation.y = Math.atan2(dx, dz);
          if (dd <= go) { c.g.position.x = q.x; c.g.position.z = q.y; go -= dd; c.path.shift(); } else { c.g.position.x += (dx / dd) * go; c.g.position.z += (dz / dd) * go; go = 0; }
        }
        if (!c.path.length) c.wait = now + 5000 + (hashStr(`${w.id}${c.leg}`) % 6000); // na místě chvíli pracuje
        c.g.position.y = c.path.length ? Math.abs(Math.sin(now / 150 + i)) * 0.03 : 0;
        moving = true;
      });
      // značky nad vybavením (HTML nad 3D)
      const cw = renderer.domElement.clientWidth, ch = renderer.domElement.clientHeight;
      const pk = `${camera.position.x.toFixed(2)}|${camera.position.y.toFixed(2)}|${camera.position.z.toFixed(2)}|${cw}|${ch}|${pinRefs.current.size}|${t3.built.root.uuid}`;
      if (pk !== pinsKey) { pinsKey = pk; t3.built.anchors.forEach((a) => {
        const el = pinRefs.current.get(a.id);
        if (!el) return;
        tmp.copy(a.pos).project(camera);
        if (tmp.z > 1 || tmp.x < -1.1 || tmp.x > 1.1 || tmp.y < -1.1 || tmp.y > 1.1) { el.style.display = "none"; return; }
        el.style.display = "block";
        el.style.transform = `translate(-50%, -100%) translate(${((tmp.x + 1) / 2) * cw}px, ${((1 - tmp.y) / 2) * ch}px)`;
      }); }
      // jmenovky nad lidmi
      crew.forEach((c, id) => {
        const el = tagRefs.current.get(id);
        if (!el) return;
        tmp.set(c.g.position.x, 2.05, c.g.position.z).project(camera);
        const off = tmp.z > 1 || Math.abs(tmp.x) > 1.02 || Math.abs(tmp.y) > 1.02;
        el.style.display = off ? "none" : "block";
        if (!off) el.style.transform = `translate(-50%, -100%) translate(${((tmp.x + 1) / 2) * cw}px, ${((1 - tmp.y) / 2) * ch}px)`;
      });
      // překreslit jen když se něco mění (kamera, lidé, stěny, přestavba)
      const camKey = `${C.rot.toFixed(2)}|${C.tilt.toFixed(2)}|${C.zoom.toFixed(3)}|${C.pan.x}|${C.pan.y}|${cw}|${ch}`;
      if (camKey !== lastCam) { lastCam = camKey; camAt = ts; }
      if (moving) moveAt = ts;
      const wantRes = ts - camAt < 220 ? RES.drag : ts - moveAt < 600 ? RES.live : RES.still;
      if (wantRes !== res) { res = wantRes; renderer.setPixelRatio(res); needRender.current = true; }
      const key = `${C.rot.toFixed(2)}|${C.tilt.toFixed(2)}|${C.zoom.toFixed(3)}|${C.pan.x}|${C.pan.y}|${cw}|${ch}|${t3.built.root.uuid}|${t3.selBox?.uuid ?? ""}`;
      if (!moving && key === lastKey && !needRender.current) return;
      lastKey = key; needRender.current = false;
      if (t3.selBox) t3.selBox.update();
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(tick);

    // Ovládání myší: táhnout = otáčet, pravé tlačítko / Shift = posun, kolečko = zoom, klik = výběr.
    let down: { x: number; y: number; btn: number; shift: boolean; moved: boolean } | null = null;
    const pickAt = (cx: number, cy: number) => {
      const t3 = three.current;
      if (!t3 || !t3.built) return null;
      const r = renderer.domElement.getBoundingClientRect();
      v2.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(v2, camera);
      const hits = ray.intersectObjects(t3.built.pickables, false);
      const order = (s: Sel3D) => (s?.type === "dirt" ? 0 : s?.type === "fixture" ? 1 : 2);
      const sels = hits.map((h) => h.object.userData.sel as Sel3D).filter(Boolean);
      return sels.sort((a, b) => order(a) - order(b))[0] ?? null;
    };
    const el = renderer.domElement;
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, btn: e.button, shift: e.shiftKey, moved: false }; };
    const onMove = (e: PointerEvent) => {
      if (down) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (!down.moved && Math.hypot(dx, dy) < 4) return;
        if (!down.moved) el.setPointerCapture(e.pointerId);
        down.moved = true;
        down.x = e.clientX; down.y = e.clientY;
        if (down.btn === 2 || down.shift) cam.pan = { x: cam.pan.x + dx, y: cam.pan.y + dy };
        else { cam.rot -= dx * 0.35; cam.tilt = clamp3(cam.tilt - dy * 0.25, 15, 85); }
        return;
      }
      hoverEv = e;
    };
    const doHover = (e: PointerEvent) => {
      const s = pickAt(e.clientX, e.clientY);
      el.style.cursor = s && s.type !== "room" ? "pointer" : "grab";
      const L = live.current;
      const name = !s ? null : s.type === "fixture" ? L.layout.fixtures.find((f) => f.id === s.id)?.name ?? null
        : s.type === "room" ? L.layout.rooms.find((r) => r.id === s.id)?.name ?? null : "Špína na podlaze";
      setHoverName(name);
      if (tipRef.current) { const r = el.getBoundingClientRect(); tipRef.current.style.transform = `translate(${e.clientX - r.left + 14}px, ${e.clientY - r.top + 12}px)`; }
    };
    const onUp = (e: PointerEvent) => {
      if (down && !down.moved && down.btn === 0) live.current.onPick(pickAt(e.clientX, e.clientY));
      if (down?.moved) commit();
      down = null;
    };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); cam.zoom = clamp3(cam.zoom * (e.deltaY > 0 ? 0.9 : 1.1), 0.35, 2.4); commit(); };
    const onCtx = (e: MouseEvent) => e.preventDefault();
    const onLeave = () => { hoverEv = null; setHoverName(null); };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("contextmenu", onCtx);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(commitT);
      ro.disconnect();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("contextmenu", onCtx);
      const t3 = three.current;
      if (t3?.built) t3.built.disposables.forEach((d) => d.dispose());
      [bodyG, staffM, personM, blobM, blobG, ...shirtM, ...personGeos.values(), ...toolGeos.values()].forEach((d) => d.dispose());
      envTex?.dispose();
      camLocal.current = null;
      renderer.dispose();
      el.remove();
      three.current = null;
    };
  }, []);

  // Postavení (a přestavění) scény při změně dat.
  useEffect(() => {
    const t3 = three.current;
    if (!ready || !t3) return;
    // Přestavba je náročná – když se data mění rychle za sebou (doplňování, prodej), udělá se jednou za chvíli.
    const first = !t3.built;
    const run = () => {
      const t3 = three.current;
      if (!t3) return;
      let built: Built;
      try {
        built = buildScene(live.current, t3.renderer.capabilities.getMaxAnisotropy());
      } catch (err) {
        console.error("3D mapa:", err);
        live.current.onFail();
        return;
      }
      if (t3.built) { t3.scene.remove(t3.built.root); t3.built.disposables.forEach((d) => d.dispose()); }
      t3.scene.add(built.root);
      t3.built = built;
      t3.renderer.shadowMap.needsUpdate = true;
      needRender.current = true;
      // světlo a obloha podle denní doby (hra běží v reálném čase)
      // Uvnitř se svítí pořád stejně, venkovní materiály si tmu nesou samy (viz ext v buildScene).
      const ph = phaseOf(live.current.hour), hiQ = live.current.quality === "high";
      const sky = ph === "night" ? "#111a2b" : ph === "dusk" ? "#c9a794" : "#c3d9ea";
      t3.scene.background = new THREE.Color(sky);
      t3.scene.fog = new THREE.Fog(sky, 95, 230);
      const k = Number.parseInt(THREE.REVISION, 10) >= 155 ? 1 : 1 / Math.PI; // starší three.js má jiné jednotky světla
      t3.sun.intensity = (ph === "day" ? 2.1 : ph === "dusk" ? 1.9 : 1.6) * k * (hiQ ? 0.72 : 1);
      t3.sun.color.set(ph === "day" ? "#fff3df" : ph === "dusk" ? "#ffe9d0" : "#fdf6ea");
      t3.hemi.intensity = (hiQ ? 0.12 : 1.75) * k;
      const { W, D } = built.bounds;
      t3.sun.position.set(W / 2 - 18, 40, D / 2 + 22);
      t3.sun.target.position.set(W / 2, 0, D / 2);
      const s = Math.max(W, D) * 0.75;
      const cam = t3.sun.shadow.camera as THREE.OrthographicCamera;
      cam.left = -s; cam.right = s; cam.top = s; cam.bottom = -s; cam.near = 1; cam.far = 120;
      cam.updateProjectionMatrix();
      setBuildTick((n) => n + 1);
    };
    if (first) { run(); return; }
    const tm = window.setTimeout(run, 2500);
    return () => window.clearTimeout(tm);
  }, [ready, sceneKey]);

  // Zvýraznění vybraného kusu vybavení.
  useEffect(() => {
    const t3 = three.current;
    if (!ready || !t3 || !t3.built) return;
    if (t3.selBox) { t3.scene.remove(t3.selBox); t3.selBox.geometry.dispose(); (t3.selBox.material as THREE.Material).dispose(); t3.selBox = null; needRender.current = true; }
    const s = p.sel;
    if (s?.type !== "fixture") return;
    const hit = t3.built.pickables.find((o) => (o.userData.sel as Sel3D)?.id === s.id);
    if (!hit || !hit.parent) return;
    const bh = new THREE.BoxHelper(hit, 0x2463eb);
    t3.scene.add(bh);
    t3.selBox = bh;
    needRender.current = true;
  }, [ready, p.sel, buildTick]);

  const pins = p.layout.fixtures.map((f) => ({ f, m: p.markerInfo(f) })).filter((x): x is { f: MapFixture; m: Mark3D } => !!x.m);
  return (
    <div ref={wrapRef} style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <div ref={hostRef} style={{ position: "absolute", inset: 0 }} />
      {pins.map(({ f, m }) => (
        <div key={f.id} ref={(el) => { if (el) pinRefs.current.set(f.id, el); else pinRefs.current.delete(f.id); }}
          onClick={() => p.onPick({ type: "fixture", id: f.id })}
          style={{ position: "absolute", left: 0, top: 0, display: "none", cursor: "pointer", pointerEvents: "auto", zIndex: 2 }}>
          <span style={{ display: "inline-block", background: PIN[m.tone], color: "#fff", fontSize: 11, fontWeight: 800, padding: "2px 8px", borderRadius: 10, boxShadow: "0 2px 8px rgba(0,0,0,.35)", whiteSpace: "nowrap" }}>{m.text}</span>
          <div style={{ width: 2, height: 10, background: PIN[m.tone], margin: "0 auto" }} />
        </div>
      ))}
      {p.staff.map((w) => (
        <div key={w.id} ref={(el) => { if (el) tagRefs.current.set(w.id, el); else tagRefs.current.delete(w.id); }} title={`${w.name} · ${w.act}`}
          style={{ position: "absolute", left: 0, top: 0, display: "none", pointerEvents: "none", zIndex: 1, textAlign: "center", lineHeight: 1.2, fontSize: 10.5, color: "#fff", background: w.role === "pekar" ? "rgba(120,53,15,.86)" : `${STAFF_COLOR[w.role]}dd`, borderRadius: 5, padding: "2px 6px", whiteSpace: "nowrap", maxWidth: 170, overflow: "hidden", textOverflow: "ellipsis" }}>
          <strong>{w.name.split(" ")[0]}</strong> {w.act}
        </div>
      ))}
      <div ref={fpsRef} style={{ position: "absolute", right: 8, bottom: 8, zIndex: 4, fontSize: 10.5, color: "#344054", background: "rgba(255,255,255,.8)", padding: "2px 6px", borderRadius: 5, pointerEvents: "none" }}>…</div>
      <div ref={tipRef} style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none", zIndex: 3, display: hoverName ? "block" : "none", background: "rgba(16,24,40,.85)", color: "#fff", fontSize: 12, fontWeight: 600, padding: "3px 8px", borderRadius: 6, whiteSpace: "nowrap" }}>{hoverName}</div>
    </div>
  );
}

// Stránka se překresluje každou sekundu (hodiny) – 3D mapa jen když se změní něco, co je v ní vidět.
const SAME: (keyof Props)[] = ["layout", "state", "products", "equipment", "day", "hour", "sel", "rot", "tilt", "zoom", "pan", "walkPoints", "shoppers", "openTills", "queueTotal", "quality", "pinKey", "staff"];
// 3D pohled používá StoreMap výš jako <Store3DMemo>.
const Store3DMemo = memo(Store3D, (a, b) => SAME.every((k) => a[k] === b[k]));
