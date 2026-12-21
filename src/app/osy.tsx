"use client";

/* Akční osy – náhrada akčního ostrova.
 * Čtyři místa na prodejně: konec chlazení MOPRO, konec pultu MASO, spodek regálu s pečivem a samostatný regál TROSO.
 * Každý akční den (středa, neděle) přijede nová akce. Po zavíračce se stará posune dál (na kraj / o patro níž / o pole dál)
 * a na její místo přijde nová – prodává se tedy nová i stará. Co se už nevejde, stáhne se z osy.
 * Stav drží page.tsx (klíč sms-osy-v1), tady je sortiment, pravidla a stránka Obchod → Akční osy. */

import { useState } from "react";
import type { CSSProperties } from "react";

export type OsaAxis = "mopro" | "maso" | "pekarna" | "troso";
export const OSA_AXES: OsaAxis[] = ["mopro", "maso", "pekarna", "troso"];

// Značka u akčního zboží: na které ose je, z které akce (den závozu), běžná cena, štítek z letáku, police a pevná trvanlivost.
export type OsaTag = { axis: OsaAxis; wave: number; reg: number; tag?: string; lv: 0 | 1 | 2; exp: number };
export type OsaProduct = {
  id: string; name: string; price: number; shelf: number; min: number; max: number; warehouse: number; perHour: number;
  shelfLife: number; expires: number; ordered: number; orderAt: number | null; discount: boolean; discountPct?: number;
  promo?: { key: string; name: string; from: number; until: number }; osa?: OsaTag;
};
export type OsaItem = { id: string; name: string; price: number; reg: number; tag?: string; perHour: number; life: number; qty: number };
export type OsaPend = { wave: number; from: number; until: number; items: OsaItem[] };
export type OsaBuilt = { wave: number; day: number; by: "me" | "staff" | "night"; score: number };
export type OsaHist = { axis: OsaAxis; wave: number; delivered: number; written: number; returned: number };
export type OsyState = {
  init: boolean;
  n: number; // pořadí akce (kolikátý závoz) – podle něj se točí sortiment
  seen: number; // poslední akční den, ze kterého už závoz přijel
  pend: Partial<Record<OsaAxis, OsaPend>>; // nová akce na paletě ve skladu, čeká na postavení
  built: Partial<Record<OsaAxis, OsaBuilt>>;
  plan: Partial<Record<OsaAxis, number>>; // kolik zboží chceš na příští akci (1 = podle centrály)
  hist: OsaHist[];
  night?: number; // den, kdy akci staví noční parta
  map?: boolean; // osy už jsou na mapě prodejny
};
export const EMPTY_OSY: OsyState = { init: false, n: 0, seen: 0, pend: {}, built: {}, plan: {}, hist: [] };
export const isOsy = (x: unknown): boolean => {
  const s = x as OsyState | null;
  return !!s && typeof s === "object" && typeof s.init === "boolean" && !!s.pend && !!s.built && !!s.plan && Array.isArray(s.hist);
};

export const OSA_INFO: Record<OsaAxis, { name: string; icon: string; cat: "MOPRO" | "MASO" | "Pečivo" | "Trvanlivé a koření"; places: string[]; count: number; where: string }> = {
  mopro: { name: "MOPRO", icon: "🥛", cat: "MOPRO", places: ["Nová akce", "Kraj – stará akce"], count: 4, where: "na konci chlazení MOPRO" },
  maso: { name: "MASO", icon: "🥩", cat: "MASO", places: ["Nová akce", "Kraj – stará akce"], count: 4, where: "na konci pultu s masem" },
  pekarna: { name: "Pekárna", icon: "🥐", cat: "Pečivo", places: ["Horní patro – nová akce", "2. patro", "3. patro", "Dolní patro"], count: 3, where: "na konci regálu s pečivem" },
  troso: { name: "TROSO", icon: "🛒", cat: "Trvanlivé a koření", places: ["1. pole – nová akce", "2. pole", "3. pole", "4. pole – poslední"], count: 8, where: "samostatný regál" },
};
export const osaCatOf = (p: { osa?: OsaTag }) => (p.osa ? OSA_INFO[p.osa.axis].cat : null);

/* ---------- Sortiment ---------- */

// [název, běžná cena, prodej za hodinu, trvanlivost ve dnech, štítek, měsíce (jen sezónní zboží)]
type Row = [name: string, reg: number, perHour: number, life: number, tag?: string, months?: number[]];
const XXL = "XXL", DUO = "DUOPACK", PLUS = "2+1 ZDARMA";
const POOL: Record<OsaAxis, Row[]> = {
  mopro: [
    ["Máslo 250 g", 59.9, 1.3, 30], ["Eidam 30 % plátky XXL 500 g", 119.9, 0.8, 28, XXL], ["Gouda blok XXL 1 kg", 219.9, 0.5, 35, XXL],
    ["Ovocný dezert z kysané smetany 150 g", 14.9, 1.3, 18], ["Řecký jogurt XXL 1 kg", 99.9, 0.7, 20, XXL], ["Bílý jogurt smetanový 400 g", 32.9, 0.8, 18],
    ["Zakysaná smetana XXL 400 g", 34.9, 0.8, 21, XXL], ["Smetana ke šlehání 33 % 2× 250 ml", 69.9, 0.8, 14, DUO], ["Mozzarella 3× 125 g", 74.9, 0.7, 20, PLUS],
    ["Čerstvý sýr pomazánkový 2× 200 g", 59.9, 0.7, 28, DUO], ["Tvaroh polotučný 3× 250 g", 77.7, 0.7, 16, PLUS], ["Hermelín 4× 100 g", 109.9, 0.5, 24, XXL],
    ["Vajíčková pomazánka 150 g", 27.5, 0.8, 12], ["Pařížský salát XXL 400 g", 59.9, 0.6, 12, XXL], ["Čerstvé mléko 1,5 l", 36.9, 1.2, 9],
    ["Čokoládový puding 4× 125 g", 44.9, 0.8, 24, DUO], ["Parenica uzená 200 g", 64.9, 0.6, 30], ["Balkánský sýr XXL 400 g", 89.9, 0.5, 40, XXL],
    ["Raclette plátky 400 g", 139.9, 0.6, 35, XXL, [11, 12, 1]], ["Fondue směs sýrů 400 g", 149.9, 0.4, 35, undefined, [12, 1]],
    ["Grilovací sýr 2× 200 g", 99.9, 0.7, 40, DUO, [5, 6, 7, 8]], ["Ledová káva s mlékem 4× 250 ml", 99.6, 0.7, 40, DUO, [6, 7, 8]],
  ],
  maso: [
    ["Kuřecí prsní řízky XXL 1 kg", 199.9, 1.0, 6, XXL], ["Vepřová pečeně bez kosti 1 kg", 129.9, 0.9, 9], ["Mleté maso mix XXL 1 kg", 169.9, 1.0, 5, XXL],
    ["Vepřová krkovice bez kosti 1 kg", 159.9, 0.9, 8], ["Kuřecí stehna XXL 1,5 kg", 129.9, 0.9, 6, XXL], ["Hovězí zadní 600 g", 209.9, 0.5, 9],
    ["Vídeňské párky XXL 400 g", 109.9, 0.9, 16, XXL], ["Moravská klobása 500 g", 119.9, 0.7, 18], ["Šunka nejvyšší jakosti 2× 150 g", 99.9, 0.8, 16, DUO],
    ["Anglická slanina 2× 150 g", 89.9, 0.7, 20, DUO], ["Kuřecí křídla marinovaná 800 g", 109.9, 0.6, 7], ["Krůtí prsa 500 g", 149.9, 0.5, 6],
    ["Vysočina krájená XXL 300 g", 84.9, 0.7, 30, XXL], ["Paštika 3× 100 g", 59.7, 0.6, 40, PLUS], ["Vepřová žebra 1 kg", 139.9, 0.6, 8],
    ["Losos filet 2× 125 g", 219.9, 0.5, 7, DUO],
    ["Filety z kapra 500 g", 199.9, 0.9, 5, undefined, [12]], ["Bílá klobása vinná 600 g", 129.9, 0.9, 12, undefined, [12]], ["Kachna celá 2,2 kg", 249.9, 0.4, 9, undefined, [11, 12]],
    ["Grilovací klobásky mix XXL 800 g", 169.9, 1.0, 14, XXL, [5, 6, 7, 8]], ["Marinovaná krkovice na gril 1 kg", 189.9, 0.9, 8, undefined, [5, 6, 7, 8]], ["Jehněčí kýta 1 kg", 379.9, 0.3, 9, undefined, [3, 4]],
  ],
  pekarna: [
    ["Toustový chléb XXL 750 g", 36.9, 0.9, 10, XXL], ["Koblihy s marmeládou 6 ks", 54.9, 0.9, 5, PLUS], ["Croissanty máslové 5 ks", 59.9, 0.8, 12],
    ["Kváskový chléb krájený 800 g", 49.9, 0.8, 6], ["Muffiny čokoládové 4 ks", 49.9, 0.7, 16], ["Donuty s polevou 4 ks", 59.9, 0.7, 6],
    ["Hamburgerové housky XXL 6 ks", 39.9, 0.6, 14, XXL], ["Tortilly pšeničné 2× 6 ks", 69.9, 0.6, 30, DUO], ["Bábovka mramorová 400 g", 64.9, 0.6, 18],
    ["Celozrnné bagety k dopečení 2× 300 g", 44.9, 0.7, 25, DUO], ["Závin jablečný 350 g", 59.9, 0.6, 8], ["Šáteček s tvarohem 4 ks", 49.9, 0.8, 4, PLUS],
    ["Brioška máslová 400 g", 54.9, 0.6, 12], ["Pita chléb 5 ks", 34.9, 0.5, 14],
    ["Máslová vánočka s mandlemi 350 g", 49.9, 1.3, 9, undefined, [11, 12]], ["Štola s rozinkami 500 g", 99.9, 0.8, 40, undefined, [11, 12]], ["Mazanec máslový 400 g", 59.9, 1.2, 9, undefined, [3, 4]],
  ],
  troso: [
    // sladké
    ["Mléčná čokoláda XXL 300 g", 99.9, 1.0, 200, XXL], ["Gumoví medvídci XXL 1 kg", 119.9, 0.7, 250, XXL], ["Bonbony ovocné mix XXL 750 g", 89.9, 0.7, 300, XXL],
    ["Čokoládové tyčinky 10 ks", 109.9, 0.8, 180, XXL], ["Oplatky s náplní 5× 50 g", 59.9, 0.8, 180, PLUS], ["Sušenky máslové 2× 200 g", 69.9, 0.6, 180, DUO],
    // slané
    ["Brambůrky solené XXL 300 g", 59.9, 1.0, 120, XXL], ["Arašídy pražené XXL 500 g", 79.9, 0.7, 200, XXL], ["Tyčinky slané 3× 200 g", 47.7, 0.8, 180, PLUS], ["Popcorn do mikrovlnky 6× 100 g", 74.9, 0.5, 250, XXL],
    // pečení a trvanlivé
    ["Hladká mouka 5× 1 kg", 99.5, 0.6, 200, XXL], ["Cukr krupice XXL 5 kg", 119.9, 0.6, 700, XXL], ["Řepkový olej 2 l", 99.9, 0.7, 300, XXL], ["Těstoviny vřetena XXL 1 kg", 44.9, 0.8, 500, XXL],
    ["Rýže dlouhozrnná XXL 5 kg", 199.9, 0.4, 500, XXL], ["Rajčatové pyré 3× 500 g", 74.7, 0.6, 500, PLUS], ["Tuňák ve vlastní šťávě 4× 160 g", 139.6, 0.6, 700, XXL], ["Kečup jemný XXL 1 kg", 64.9, 0.5, 300, XXL],
    // káva, nápoje
    ["Zrnková káva 2× 1 kg", 749.9, 0.4, 300, DUO], ["Mletá káva XXL 500 g", 179.9, 0.6, 300, XXL], ["Pomerančová šťáva 100 % 4× 1 l", 179.6, 0.6, 200, XXL], ["Světlý ležák 8× 0,5 l", 159.9, 0.9, 150, XXL],
    // drogerie a domácnost
    ["Prací gel XXL 100 dávek", 499.9, 0.4, 900, XXL], ["Kapsle do myčky XXL 80 ks", 349.9, 0.4, 900, XXL], ["Toaletní papír XXL 24 rolí", 219.9, 0.9, 900, XXL], ["Kuchyňské utěrky XXL 8 rolí", 149.9, 0.6, 900, XXL],
    ["Sprchový gel 2× 500 ml", 99.9, 0.5, 900, DUO], ["Zubní pasta 3× 75 ml", 119.7, 0.5, 900, PLUS], ["Aviváž XXL 3 l", 129.9, 0.4, 900, XXL],
    // zvířata
    ["Granule pro psy XXL 10 kg", 399.9, 0.3, 400, XXL], ["Kapsičky pro kočky 24× 100 g", 219.9, 0.5, 500, XXL], ["Konzervy pro psy 6× 400 g", 149.9, 0.4, 700, XXL], ["Granule pro kočky XXL 4 kg", 249.9, 0.3, 400, XXL], ["Podestýlka pro kočky 10 l", 119.9, 0.4, 900],
    // podle období
    ["Čokoládová kolekce XXL 1 kg", 299.9, 0.8, 120, XXL, [11, 12]], ["Mletý cukr a vanilkový cukr – sada na cukroví", 59.9, 0.8, 400, undefined, [11, 12]], ["Mandle a ořechy na pečení XXL 500 g", 189.9, 0.7, 200, XXL, [11, 12]], ["Kompot broskvový 3× 820 g", 149.7, 0.7, 700, PLUS, [12, 1]],
    ["Vitamin C a čaje proti nachlazení", 129.9, 0.6, 500, undefined, [1, 2, 3]], ["Müsli a ovesné vločky XXL 1 kg", 84.9, 0.6, 250, XXL, [1, 2]],
    ["Úklidová sada na jarní úklid", 179.9, 0.6, 900, undefined, [3, 4]], ["Čokoládová vajíčka XXL 500 g", 129.9, 0.9, 120, XXL, [3, 4]],
    ["Omáčky na gril 3× 250 ml", 119.7, 0.8, 250, PLUS, [5, 6, 7, 8]], ["Dřevěné uhlí XXL 5 kg", 149.9, 0.7, 900, XXL, [5, 6, 7, 8]], ["Minerální voda 12× 1,5 l", 143.9, 0.8, 300, XXL, [6, 7, 8]],
    ["Zavařovací sklenice 10 ks", 129.9, 0.7, 900, undefined, [6, 7, 8, 9]], ["Želírovací cukr 3× 500 g", 119.7, 0.7, 500, PLUS, [6, 7, 8, 9]], ["Ocet a nálev na okurky 3× 1 l", 74.7, 0.7, 700, PLUS, [7, 8, 9]],
    ["Svačinky do školy – mix tyčinek 20 ks", 129.9, 0.7, 200, XXL, [8, 9]], ["Čaj ovocný XXL 60 sáčků", 69.9, 0.6, 500, XXL, [9, 10, 11]],
  ],
};
const SPEED = 0.8; // celkový prodej os, aby akce přidaly k tržbám rozumně

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; h ^= h >>> 15; return Math.imul(h, 2246822507) >>> 0; };
const rnd01 = (s: string) => (hash(s) % 10007) / 10007;

export type OsyCal = {
  isPromo: (d: number) => boolean; isClosed: (d: number) => boolean; month: (d: number) => number;
  openDays: (from: number, to: number) => number; hours: number;
};
export const nextPromo = (d: number, cal: OsyCal) => { let x = d + 1; for (let i = 0; i < 14 && !cal.isPromo(x); i++) x++; return x; };
export const lastPromo = (d: number, cal: OsyCal) => { let x = d; for (let i = 0; i < 14 && !cal.isPromo(x); i++) x--; return x; };

// Co přijede v daný akční den (pevné podle dne a pořadí, takže jde ukázat dopředu).
export function osaWave(axis: OsaAxis, wave: number, n: number, factor: number, cal: OsyCal): OsaPend {
  const from = wave + 1, until = nextPromo(wave, cal);
  const m = cal.month(from);
  const sorted = [...POOL[axis]].sort((a, b) => rnd01(a[0]) - rnd01(b[0]));
  const sea = sorted.filter((r) => r[5]?.includes(m)), year = sorted.filter((r) => !r[5]);
  const info0 = OSA_INFO[axis], cnt = info0.count, // sezónního jen tolik, aby na sousedních místech neleželo to samé
    nSea = sea.length ? Math.max(1, Math.floor(sea.length / info0.places.length)) : 0, nYear = cnt - nSea;
  const rows = [
    ...Array.from({ length: nSea }, (_, i) => sea[(n * nSea + i) % sea.length]),
    ...Array.from({ length: nYear }, (_, i) => year[(n * nYear + i) % year.length]),
  ];
  const days = Math.max(1, cal.openDays(from, until));
  const items = rows.map((r, i): OsaItem => {
    const [name, reg, ph, life, tag] = r, key = `${axis}${wave}${name}`;
    const pct = 0.2 + rnd01(`${key}p`) * 0.22;
    const price = Math.max(4.9, Math.floor(reg * (1 - pct)) + 0.9);
    const perHour = Math.round(ph * SPEED * (0.85 + rnd01(`${key}h`) * 0.3) * 100) / 100;
    const qty = Math.max(6, Math.ceil(perHour * 0.6 * cal.hours * days * (1.15 + rnd01(`${key}q`) * 0.7) * factor));
    return { id: `osa-${axis}-${wave}-${i}`, name, price, reg, tag: tag ?? (pct >= 0.36 ? "SUPER CENA" : undefined), perHour, life, qty };
  });
  return { wave, from, until, items };
}

/* ---------- Místa na ose ---------- */

// Které akce teď na ose jsou, od nejnovější po nejstarší (index = místo).
export function osaPlaces<T extends OsaProduct>(axis: OsaAxis, st: OsyState, products: T[]): { wave: number; items: T[] }[] {
  const by = new Map<number, T[]>();
  products.forEach((p) => { if (p.osa?.axis === axis) by.set(p.osa.wave, [...(by.get(p.osa.wave) ?? []), p]); });
  const top = st.built[axis]?.wave;
  if (top != null && !by.has(top)) by.set(top, []);
  return [...by.entries()].sort((a, b) => b[0] - a[0]).map(([wave, items]) => ({ wave, items }));
}

// Jak se zboží na ose prodává: nové nejvíc (podle toho, jak je osa postavená), staré na kraji už míň.
const PLACE_F = [1, 0.55, 0.4, 0.3];
const scoreF = (score: number) => 0.8 + Math.max(0, Math.min(100, score)) / 250;
export function osaSales(p: OsaProduct, st: OsyState, d: number, places: Map<string, number>): number {
  if (!p.osa) return 1;
  const i = places.get(`${p.osa.axis}${p.osa.wave}`) ?? 0;
  if (i > 0) return PLACE_F[Math.min(i, PLACE_F.length - 1)];
  return (p.promo && d < p.promo.from ? 0.6 : 1) * scoreF(st.built[p.osa.axis]?.score ?? 60);
}
export const osaPlaceMap = (st: OsyState, products: OsaProduct[]) => {
  const m = new Map<string, number>();
  OSA_AXES.forEach((a) => osaPlaces(a, st, products).forEach((x, i) => m.set(`${a}${x.wave}`, i)));
  return m;
};
// Sezónní zboží z centrály (Vánoce, Silvestr…) stojí na regálu TROSO – prodává se podle toho, jestli je regál postavený.
export const trosoFactor = (st: OsyState, d: number) => { const b = st.built.troso; return !b || d - b.day > 5 ? 0.85 : 0.75 + b.score / 200; };

/* ---------- Postavení osy ---------- */

export type OsaLevels = Record<string, 0 | 1 | 2>; // 0 = dole, 1 = ve výšce očí, 2 = nahoře
const bigItem = (x: { tag?: string }) => x.tag === XXL;
const topItems = (items: OsaItem[]) => [...items].filter((x) => !bigItem(x)).sort((a, b) => b.perHour * b.price - a.perHour * a.price).slice(0, Math.max(1, Math.round(items.length / 4))).map((x) => x.id);
// Rozložení, jaké by udělal zkušený vedoucí: velké dolů, taháky do výšky očí, zbytek tam, kde je místo.
export function osaSuggest(items: OsaItem[]): OsaLevels {
  const out: OsaLevels = {}, n = [0, 0, 0], cap = Math.ceil(items.length / 3);
  const top = new Set(topItems(items));
  const put = (id: string, l: 0 | 1 | 2) => { out[id] = l; n[l]++; };
  items.filter(bigItem).forEach((x) => put(x.id, 0));
  items.filter((x) => top.has(x.id)).forEach((x) => put(x.id, 1));
  items.filter((x) => out[x.id] == null).forEach((x) => put(x.id, n[2] < cap ? 2 : 1));
  // Prázdná police nesmí zůstat – vezme se z té nejplnější (taháky zůstávají ve výšce očí).
  if (items.length >= 3) ([0, 1, 2] as const).forEach((l) => {
    if (n[l]) return;
    const from = ([0, 1, 2] as const).reduce((a, b) => (n[b] > n[a] ? b : a));
    const x = items.find((y) => out[y.id] === from && !top.has(y.id)) ?? items.find((y) => out[y.id] === from);
    if (x) { out[x.id] = l; n[from]--; n[l]++; }
  });
  return out;
}
export function osaScore(axis: OsaAxis, items: OsaItem[], lv: OsaLevels): { score: number; notes: string[] } {
  if (axis === "pekarna") return { score: 100, notes: [] };
  const notes: string[] = [];
  let score = 100;
  const n = [0, 1, 2].map((l) => items.filter((x) => (lv[x.id] ?? 1) === l).length);
  const need = Math.min(3, items.length), empty = need === 3 ? n.filter((x) => !x).length : 0;
  if (empty) { score -= empty * 18; notes.push(empty === 1 ? "Jedna police je prázdná." : `Prázdné police: ${empty}.`); }
  const spare = need === 3 ? Math.max(0, 3 - items.filter((x) => !bigItem(x)).length) : 0; // když jsou skoro samé XXL, někde být musí
  const high = items.filter((x) => bigItem(x) && (lv[x.id] ?? 1) !== 0);
  if (high.length > spare) { score -= Math.round(((high.length - spare) / items.length) * 90); notes.push(`XXL balení patří dolů: ${high.slice(0, 2).map((x) => x.name).join(", ")}${high.length > 2 ? "…" : ""}.`); }
  const lost = topItems(items).filter((id) => (lv[id] ?? 1) !== 1);
  if (lost.length) { score -= Math.min(30, lost.length * 15); notes.push(`Tahák dej do výšky očí: ${items.find((x) => x.id === lost[0])!.name}.`); }
  return { score: Math.max(20, score), notes };
}

export type OsaOut<T> = { p: T; qty: number; how: "odpis" | "vrácení"; note: string };
export const OSA_RETURN = 5; // vrácení centrále: doprava za kus

// Stará akce se posune o místo dál, co už nemá místo, stáhne se, a na první místo přijde nová.
export function osaBuild<T extends OsaProduct>(st0: OsyState, prods0: T[], axis: OsaAxis, day: number, by: OsaBuilt["by"], lv: OsaLevels, score: number): { st: OsyState; prods: T[]; out: OsaOut<T>[]; moved: number } {
  const pend = st0.pend[axis];
  if (!pend) return { st: st0, prods: prods0, out: [], moved: 0 };
  const info = OSA_INFO[axis];
  const out: OsaOut<T>[] = [];
  let hist = st0.hist;
  const old = osaPlaces(axis, st0, prods0).filter((x) => x.items.length);
  const drop = new Set<number>(old.slice(info.places.length - 1).map((x) => x.wave));
  let moved = 0;
  let prods = prods0.flatMap((p): T[] => {
    if (p.osa?.axis !== axis) return [p];
    const left = p.shelf + p.warehouse;
    if (drop.has(p.osa.wave)) {
      if (left > 0) {
        const how = axis === "troso" ? "vrácení" : "odpis";
        out.push({ p, qty: left, how, note: `stažené z akční osy ${info.name}` });
        hist = histAdd(hist, axis, p.osa.wave, how === "odpis" ? { written: left } : { returned: left });
      }
      return [];
    }
    moved += left;
    // Na kraji je míň místa – co se nevejde, čeká ve skladu a doplní se, jak se vyprodává.
    const max = Math.max(4, Math.ceil(p.max * 0.7)), shelf = Math.min(left, max);
    return [{ ...p, max, min: 0, shelf, warehouse: left - shelf }];
  });
  const fresh = pend.items.map((x) => {
    const max = Math.max(8, Math.ceil(x.qty * 0.6)), shelf = Math.min(x.qty, max);
    return {
      id: x.id, name: x.name, category: "Akční zboží", price: x.price, shelf, min: x.qty > shelf ? Math.max(1, Math.round(max * 0.2)) : 0, max, warehouse: x.qty - shelf,
      perHour: x.perHour, shelfLife: x.life, expires: pend.wave + x.life, ordered: 0, orderAt: null, discount: false,
      promo: { key: `osa-${axis}`, name: `Akční osa ${info.name}`, from: pend.from, until: pend.until },
      osa: { axis, wave: pend.wave, reg: x.reg, ...(x.tag ? { tag: x.tag } : {}), lv: lv[x.id] ?? 1, exp: pend.wave + x.life },
    } as unknown as T;
  });
  const ids = new Set(fresh.map((x) => x.id));
  prods = [...prods.filter((p) => !ids.has(p.id)), ...fresh];
  hist = histAdd(hist, axis, pend.wave, { delivered: pend.items.reduce((n, x) => n + x.qty, 0) });
  const pendNext = { ...st0.pend };
  delete pendNext[axis];
  return { st: { ...st0, pend: pendNext, built: { ...st0.built, [axis]: { wave: pend.wave, day, by, score } }, hist }, prods, out, moved };
}
function histAdd(hist: OsaHist[], axis: OsaAxis, wave: number, add: Partial<Pick<OsaHist, "delivered" | "written" | "returned">>): OsaHist[] {
  const i = hist.findIndex((x) => x.axis === axis && x.wave === wave);
  const cur = i >= 0 ? hist[i] : { axis, wave, delivered: 0, written: 0, returned: 0 };
  const next = { ...cur, delivered: cur.delivered + (add.delivered ?? 0), written: cur.written + (add.written ?? 0), returned: cur.returned + (add.returned ?? 0) };
  return (i >= 0 ? hist.map((x, k) => (k === i ? next : x)) : [...hist, next]).slice(-80);
}
// Lidé ze směny: postaví to zhruba správně, ale s pár chybami.
export const osaStaff = (axis: OsaAxis, items: OsaItem[], errors: number): { lv: OsaLevels; score: number } => {
  const lv = osaSuggest(items);
  for (let i = 0; i < errors && items.length; i++) lv[items[Math.floor(Math.random() * items.length)].id] = Math.floor(Math.random() * 3) as 0 | 1 | 2;
  return { lv, score: axis === "pekarna" ? Math.max(60, 95 - errors * 12) : Math.max(45, osaScore(axis, items, lv).score - errors * 4) };
};

/* ---------- Ráno v 6:00 ---------- */

export type OsaMorning<T> = { st: OsyState; prods: T[]; out: OsaOut<T>[]; arrived: OsaPend[]; cut: string[] };
// Prošlé zboží z os jde do odpisu, zboží před koncem se zlevní a v akční den přijede nová akce na paletě.
export function osyMorning<T extends OsaProduct>(st0: OsyState, prods0: T[], d: number, cal: OsyCal): OsaMorning<T> {
  let st = st0;
  const out: OsaOut<T>[] = [], cut: string[] = [], arrived: OsaPend[] = [];
  const promoToday = cal.isPromo(d) && !cal.isClosed(d);
  const lastWave = new Map<OsaAxis, number>();
  OSA_AXES.forEach((a) => { const pl = osaPlaces(a, st, prods0); if (pl.length >= OSA_INFO[a].places.length) lastWave.set(a, pl[OSA_INFO[a].places.length - 1].wave); });
  let prods = prods0.flatMap((p): T[] => {
    const o = p.osa;
    if (!o) return [p];
    // Doplnění ze skladu trvanlivost neprodlouží – kus na paletě je stejně starý.
    let x: T = p.expires > o.exp ? { ...p, expires: o.exp } : p;
    const left = x.shelf + x.warehouse;
    if (x.expires < d) {
      if (left > 0) { out.push({ p: x, qty: left, how: "odpis", note: `prošlé na akční ose ${OSA_INFO[o.axis].name}` }); st = { ...st, hist: histAdd(st.hist, o.axis, o.wave, { written: left }) }; }
      return [];
    }
    const want = x.expires === d ? 50 : x.shelfLife <= 60 && x.expires === d + 1 ? 30 : promoToday && lastWave.get(o.axis) === o.wave ? 50 : 0;
    if (left > 0 && want > (x.discount ? x.discountPct ?? 30 : 0)) { x = { ...x, discount: true, discountPct: want }; cut.push(`${x.name} −${want} %`); }
    return [x];
  });
  // Závoz: poslední akční den, který ještě nepřijel (když bylo zavřeno, přijede nejbližší otevřený den).
  const w = lastPromo(d, cal);
  if (w > st.seen && !cal.isClosed(d)) {
    const pend = { ...st.pend };
    OSA_AXES.forEach((a) => {
      const nw = osaWave(a, w, st.n, st.plan[a] ?? 1, cal);
      const left = pend[a];
      // Minulou akci nikdo nepostavil – zůstane na paletě a přidá se k nové.
      pend[a] = left ? { ...nw, items: [...nw.items, ...left.items.filter((x) => left.wave + x.life > w + 2)] } : nw;
      arrived.push(nw);
    });
    st = { ...st, pend, seen: w, n: st.n + 1 };
  }
  return { st, prods, out, arrived, cut };
}

// První spuštění: na osách už běží aktuální akce a na kraji zbytky těch starších, ať není prodejna prázdná.
export function osySeed<T extends OsaProduct>(d: number, hour: number, cal: OsyCal): { st: OsyState; prods: T[] } {
  let st: OsyState = { ...EMPTY_OSY, init: true };
  let prods: T[] = [];
  const waves: number[] = [];
  let w = lastPromo(d - 1, cal);
  for (let i = 0; i < 4 && w > d - 20; i++) { waves.unshift(w); w = lastPromo(w - 1, cal); }
  waves.forEach((wave) => {
    OSA_AXES.forEach((a) => {
      const pd = osaWave(a, wave, st.n, 1, cal);
      const r = osaBuild<T>({ ...st, pend: { ...st.pend, [a]: pd } }, prods, a, wave, "staff", osaSuggest(pd.items), 75);
      st = r.st; prods = r.prods;
    });
    st = { ...st, n: st.n + 1, seen: wave };
  });
  // Kolik toho ze starších akcí zbylo.
  const LEFT = [0.75, 0.25, 0.12, 0.06], pm = osaPlaceMap(st, prods);
  prods = prods.flatMap((p): T[] => {
    const i = pm.get(`${p.osa!.axis}${p.osa!.wave}`) ?? 0;
    const q = Math.round((p.shelf + p.warehouse) * LEFT[Math.min(i, 3)] * (0.5 + rnd01(p.id) * 0.9));
    if (q <= 0 || p.expires <= d) return [];
    const shelf = Math.min(q, p.max);
    return [{ ...p, shelf, warehouse: q - shelf, min: Math.min(p.min, Math.floor(q * 0.2)) }];
  });
  st = { ...st, hist: [] };
  prods.forEach((p) => { st = { ...st, hist: histAdd(st.hist, p.osa!.axis, p.osa!.wave, { delivered: p.shelf + p.warehouse }) }; });
  if (cal.isPromo(d) && !cal.isClosed(d) && hour >= 6) { const m = osyMorning(st, prods, d, cal); st = m.st; prods = m.prods; }
  return { st, prods };
}

/* ---------- Stránka Obchod → Akční osy ---------- */

const CSS = `
.osy { display: grid; gap: 16px; margin-top: 22px; }
.osy-top { display: flex; flex-wrap: wrap; gap: 14px; align-items: center; padding: 16px 18px; border-radius: 14px; background: #0f2f5c; color: #fff; }
.osy-top h2 { margin: 0; font-size: 19px; color: #fff; }
.osy-top p { margin: 4px 0 0; font-size: 13px; color: #cfe0f7; max-width: 640px; line-height: 1.45; }
.osy-next { margin-left: auto; background: #ffd21f; color: #7a0c10; border-radius: 10px; padding: 9px 14px; font-size: 13px; font-weight: 700; }
.osy-next b { display: block; font-size: 17px; }
.osy-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 430px), 1fr)); gap: 16px; }
.osy-card { border: 1px solid #dfe3e8; border-radius: 14px; background: #fff; overflow: hidden; min-width: 0; }
.osy-h { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 12px 14px; }
.osy-h h3 { margin: 0; font-size: 16px; color: #101828; }
.osy-h small { color: #667085; font-size: 12.5px; }
.osy-pill { margin-left: auto; font-size: 12px; font-weight: 700; padding: 3px 10px; border-radius: 20px; }
.osy-shelf { display: flex; gap: 0; padding: 0 12px 12px; }
.osy-shelf.down { flex-direction: column; }
.osy-place { flex: 1 1 0; min-width: 0; padding: 9px; border: 1px solid; border-right-width: 0; }
.osy-place:first-child { border-radius: 10px 0 0 10px; }
.osy-place:last-child { border-radius: 0 10px 10px 0; border-right-width: 1px; }
.osy-shelf.two .osy-place:first-child { flex-grow: 1.7; }
.osy-shelf.down .osy-place { border-right-width: 1px; border-bottom-width: 0; }
.osy-shelf.down .osy-place:first-child { border-radius: 10px 10px 0 0; }
.osy-shelf.down .osy-place:last-child { border-radius: 0 0 10px 10px; border-bottom-width: 1px; }
.osy-pl { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 8px; font-size: 12px; font-weight: 700; margin-bottom: 7px; color: #101828; }
.osy-pl span { font-weight: 500; color: #475467; }
.osy-items { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 7px; }
.osy-it { position: relative; background: #fff; border: 1px solid #e4e7ec; border-radius: 9px; padding: 8px; font-size: 12px; min-width: 0; color: #101828; }
.osy-it.low { border-color: #fda29b; }
.osy-it .nm { font-weight: 600; line-height: 1.25; min-height: 30px; overflow-wrap: anywhere; }
.osy-tag { display: inline-block; font-size: 10.5px; font-weight: 800; padding: 1px 6px; border-radius: 4px; margin-bottom: 4px; background: #e30613; color: #fff; }
.osy-tag.xxl { background: #ffd21f; color: #7a0c10; }
.osy-pr { white-space: nowrap; display: flex; align-items: baseline; gap: 6px; margin-top: 4px; }
.osy-pr b { font-size: 15.5px; color: #c8102e; letter-spacing: -.02em; }
.osy-pr s { color: #667085; font-size: 11.5px; }
.osy-bar { height: 5px; border-radius: 3px; background: #eaecf0; margin-top: 6px; overflow: hidden; }
.osy-bar i { display: block; height: 100%; border-radius: 3px; }
.osy-q { flex-wrap: wrap; gap: 0 6px; display: flex; justify-content: space-between; font-size: 11.5px; color: #475467; margin-top: 3px; }
.osy-act { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.osy-act button, .osy-lv button { border: 1px solid #d0d5dd; background: #fff; color: #344054; border-radius: 6px; font: inherit; font-size: 11.5px; font-weight: 600; padding: 3px 7px; cursor: pointer; }
.osy-act button:hover, .osy-lv button:hover { background: #f2f4f7; }
.osy-lv button.on { background: #0f2f5c; border-color: #0f2f5c; color: #fff; }
.osy-empty { font-size: 12.5px; color: #475467; padding: 6px 0; }
.osy-pend { margin: 0 12px 12px; border: 1px solid #f5c518; background: #fffbeb; border-radius: 10px; padding: 12px; }
.osy-pend h4 { margin: 0 0 3px; font-size: 14px; color: #101828; }
.osy-pend p { margin: 0 0 9px; font-size: 12.5px; color: #475467; line-height: 1.45; }
.osy-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; align-items: center; padding: 7px 0; border-top: 1px solid #f3e3a5; font-size: 12.5px; color: #101828; }
.osy-row small { color: #475467; }
.osy-lv { display: inline-flex; gap: 3px; }
.osy-go { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 10px; }
.osy-note { font-size: 12.5px; color: #93370d; margin-top: 8px; }
.osy-table { width: 100%; border-collapse: collapse; font-size: 13px; color: #344054; }
.osy-table th { text-align: left; font-size: 12px; color: #667085; font-weight: 600; padding: 6px 8px; border-bottom: 1px solid #e4e7ec; }
.osy-table td { padding: 7px 8px; border-bottom: 1px solid #f2f4f7; }
.osy-scroll { overflow-x: auto; }
@media (max-width: 720px) {
  .osy-next { margin-left: 0; }
  .osy-shelf, .osy-shelf.two { flex-direction: column; }
  .osy-place { border-right-width: 1px; border-bottom-width: 0; }
  .osy-place:first-child { border-radius: 10px 10px 0 0; }
  .osy-place:last-child { border-radius: 0 0 10px 10px; border-bottom-width: 1px; }
  .osy-row { grid-template-columns: minmax(0, 1fr); }
}
`;
const LOOK: Record<OsaAxis, { bg: string[]; line: string }> = {
  mopro: { bg: ["#dceefb", "#eef5fa"], line: "#a9cde6" },
  maso: { bg: ["#fbe3e3", "#faf1f1"], line: "#e5b5b5" },
  pekarna: { bg: ["#f6e2c3", "#f8ead4", "#faf1e2", "#fbf6ee"], line: "#dcbd90" },
  troso: { bg: ["#e2e8f0", "#eaeef4", "#f1f4f8", "#f6f8fa"], line: "#bcc6d3" },
};
const kc = (n: number) => `${n.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kč`;
const kusu = (n: number) => `${n} ks`;
const druhu = (n: number) => `${n} ${n === 1 ? "druh" : n >= 2 && n <= 4 ? "druhy" : "druhů"}`;
const disc = (p: OsaProduct) => (p.discount ? p.discountPct ?? 30 : 0);

export function OsyPage({ osy, products, day, cal, dayText, busy, onBuild, onDiscount, onRestock, onPlan }: {
  osy: OsyState; products: OsaProduct[]; day: number; cal: OsyCal;
  dayText: (d: number) => string; // „čt 24. 12.“
  busy: Set<string>; // zboží, které teď někdo doplňuje
  onBuild: (axis: OsaAxis, lv: OsaLevels, score: number) => void;
  onDiscount: (id: string, pct: number | null) => void;
  onRestock: (id: string) => void;
  onPlan: (axis: OsaAxis, f: number) => void;
}) {
  const [lvs, setLvs] = useState<OsaLevels>({});
  const next = lastPromo(day, cal) > osy.seen ? lastPromo(day, cal) : nextPromo(day, cal);
  const pendN = OSA_AXES.filter((a) => osy.pend[a]).length;
  const seasonal = products.filter((p) => p.promo && !p.osa && p.shelf + p.warehouse > 0);

  const item = (p: OsaProduct, i: number, last: boolean) => {
    const q = p.shelf + p.warehouse, pc = disc(p), fill = Math.min(1, p.shelf / Math.max(1, p.max));
    const now = p.price * (1 - pc / 100), left = p.expires - day, reg = p.osa?.reg ?? p.price;
    return (
      <div key={p.id} className={`osy-it${p.shelf === 0 ? " low" : ""}`}>
        <span className={`osy-tag${p.osa?.tag ? " xxl" : ""}`}>{p.osa?.tag ?? `−${Math.round((1 - p.price / reg) * 100)} %`}</span>
        {pc > 0 && <span className="osy-tag" style={{ marginLeft: 4, background: "#16743a" }}>doprodej −{pc} %</span>}
        <div className="nm">{p.name}</div>
        <div className="osy-pr"><b>{kc(now)}</b><s>{kc(reg).replace(" Kč", "")}</s></div>
        <div className="osy-bar"><i style={{ width: `${Math.round(fill * 100)}%`, background: fill > 0.5 ? "#16a34a" : fill > 0.2 ? "#dc8a07" : "#d92d20" }} /></div>
        <div className="osy-q"><span>{p.shelf === 0 ? "prázdné" : `na ose ${kusu(p.shelf)}`}</span>{p.warehouse > 0 && <span>sklad {p.warehouse}</span>}</div>
        {p.shelfLife <= 60 && <div className="osy-q"><span style={left <= 1 ? { color: "#b42318", fontWeight: 700 } : undefined}>{left <= 0 ? "poslední den" : `spotřeba ${dayText(p.expires)}`}</span></div>}
        <div className="osy-act">
          {p.warehouse > 0 && p.shelf < p.max && (busy.has(p.id) ? <span style={{ fontSize: 11.5, color: "#2456b8" }}>doplňuje se…</span> : <button onClick={() => onRestock(p.id)}>Doplnit</button>)}
          {i > 0 && q > 0 && [30, 50].filter((x) => x > pc).map((x) => <button key={x} onClick={() => onDiscount(p.id, x)}>−{x} %</button>)}
          {i > 0 && pc > 0 && !last && <button onClick={() => onDiscount(p.id, null)}>bez slevy</button>}
        </div>
      </div>
    );
  };

  const card = (axis: OsaAxis) => {
    const info = OSA_INFO[axis], look = LOOK[axis], places = osaPlaces(axis, osy, products), pend = osy.pend[axis], b = osy.built[axis];
    const f = Math.round((scoreF(b?.score ?? 60) - 1) * 100);
    const lv: OsaLevels = pend ? { ...Object.fromEntries(pend.items.map((x) => [x.id, 1 as const])), ...Object.fromEntries(Object.entries(lvs).filter(([id]) => pend.items.some((x) => x.id === id))) } : {};
    const sc = pend ? osaScore(axis, pend.items, lv) : null;
    const cur = places.filter((x) => x.items.length), goes = cur.slice(info.places.length - 1).flatMap((x) => x.items), stay = cur.slice(0, info.places.length - 1).flatMap((x) => x.items);
    const sum = (l: OsaProduct[]) => l.reduce((n, p) => n + p.shelf + p.warehouse, 0);
    return (
      <section key={axis} className="osy-card">
        <div className="osy-h">
          <h3>{info.icon} Akční osa {info.name}</h3><small>{info.where}</small>
          {pend ? <span className="osy-pill" style={{ background: "#fef0c7", color: "#93370d" }}>Čeká nová akce</span>
            : b ? <span className="osy-pill" style={{ background: b.score >= 75 ? "#e8f7ed" : "#fff6d6", color: b.score >= 75 ? "#16743a" : "#93370d" }} title="Podle toho, jak je osa postavená">Postaveno na {b.score} % · prodej {f >= 0 ? "+" : "−"}{Math.abs(f)} %</span> : null}
        </div>
        {pend && sc && (
          <div className="osy-pend">
            <h4>📦 Nová akce na paletě – platí od {dayText(pend.from)}</h4>
            <p>
              {stay.length ? (axis === "pekarna" ? `Starší akce (${druhu(stay.length)}, ${kusu(sum(stay))}) se posunou o patro níž. ` : axis === "troso" ? `Starší akce (${druhu(stay.length)}, ${kusu(sum(stay))}) se posunou o pole dál. ` : `Stará akce (${druhu(stay.length)}, ${kusu(sum(stay))}) se posune na kraj a prodává se dál. `) : ""}
              {goes.length ? `Z osy se stáhne ${druhu(goes.length)}, ${kusu(sum(goes))} – ${axis === "troso" ? `vrátí se centrále (${sum(goes) * OSA_RETURN} Kč doprava)` : "jde do odpisu"}. ` : ""}
              Když ji nepostavíš, udělají to po zavíračce lidé ze směny.
            </p>
            {pend.items.map((x) => (
              <div key={x.id} className="osy-row">
                <span><span className={`osy-tag${x.tag ? " xxl" : ""}`} style={{ marginBottom: 0, marginRight: 6 }}>{x.tag ?? `−${Math.round((1 - x.price / x.reg) * 100)} %`}</span><b>{x.name}</b> <small>{kc(x.price)} · {kusu(x.qty)}</small></span>
                {axis !== "pekarna" && (
                  <span className="osy-lv" role="group" aria-label={`Police pro ${x.name}`}>
                    {([[2, "Nahoru"], [1, "Do očí"], [0, "Dolů"]] as const).map(([l, t]) => <button key={l} className={lv[x.id] === l ? "on" : ""} aria-pressed={lv[x.id] === l} onClick={() => setLvs((m) => ({ ...m, [x.id]: l }))}>{t}</button>)}
                  </span>
                )}
              </div>
            ))}
            <div className="osy-go">
              <button className="start-button" onClick={() => onBuild(axis, lv, sc.score)}>{axis === "pekarna" ? "Dát novou akci nahoru" : axis === "troso" ? "Posunout pole a naplnit novou akci" : "Posunout starou na kraj a dát novou"}</button>
              {axis !== "pekarna" && <button className="skip-button" onClick={() => setLvs((m) => ({ ...m, ...osaSuggest(pend.items) }))}>Navrhnout rozložení</button>}
              {axis !== "pekarna" && <b style={{ fontSize: 13, color: sc.score >= 75 ? "#16743a" : "#93370d" }}>{sc.score} %</b>}
            </div>
            {sc.notes.length > 0 && <div className="osy-note">{sc.notes.join(" ")}</div>}
          </div>
        )}
        <div className={`osy-shelf${axis === "pekarna" ? " down" : axis === "troso" ? "" : " two"}`}>
          {info.places.map((name, i) => {
            const pl = places[i];
            return (
              <div key={name} className="osy-place" style={{ background: look.bg[Math.min(i, look.bg.length - 1)], borderColor: look.line }}>
                <div className="osy-pl">{name}{pl && <span>od {dayText(pl.wave + 1)}</span>}</div>
                {pl?.items.length ? <div className="osy-items">{[...pl.items].sort((x, y) => (y.osa?.lv ?? 1) - (x.osa?.lv ?? 1)).map((p) => item(p, i, i === info.places.length - 1))}</div>
                  : <div className="osy-empty">{pl ? "Vyprodáno" : "Prázdné"}</div>}
              </div>
            );
          })}
        </div>
        {axis === "troso" && seasonal.length > 0 && (
          <div style={{ padding: "0 14px 14px", fontSize: 12.5, color: "#475467" }}>
            <b style={{ color: "#101828" }}>Sezónní zboží na čele regálu:</b> {seasonal.slice(0, 10).map((p) => `${p.name} (${p.shelf + p.warehouse})`).join(", ")}{seasonal.length > 10 ? ` a další ${seasonal.length - 10}` : ""}. Množství a zbytky řešíš v Zboží → Akce z letáku.
          </div>
        )}
      </section>
    );
  };

  const hist = [...osy.hist].sort((a, b) => b.wave - a.wave || OSA_AXES.indexOf(a.axis) - OSA_AXES.indexOf(b.axis)).slice(0, 16);
  const stockOf = (h: OsaHist) => products.filter((p) => p.osa?.axis === h.axis && p.osa.wave === h.wave).reduce((n, p) => n + p.shelf + p.warehouse, 0);
  const td: CSSProperties = { whiteSpace: "nowrap" };
  return (
    <div className="osy">
      <style>{CSS}</style>
      <div className="osy-top">
        <div>
          <h2>Akční osy</h2>
          <p>Každou středu a neděli přijede nová akce. Stará se posune dál a na její místo dáš novou, takže se prodávají obě. Co se nevejde, stáhne se z osy.</p>
        </div>
        <div className="osy-next">{pendN ? `Čeká na postavení: ${pendN}` : "Příští akce"}<b>{pendN ? "Dnes po zavíračce" : dayText(next)}</b></div>
      </div>
      <div className="osy-pair">{card("mopro")}{card("maso")}</div>
      {card("troso")}
      {card("pekarna")}

      <section className="osy-card">
        <div className="osy-h"><h3>Co přijede příště</h3><small>závoz {dayText(next)}, platí od {dayText(next + 1)} · množství můžeš upravit, dokud nepřijede</small></div>
        <div style={{ padding: "0 14px 12px" }}>
          {OSA_AXES.map((a) => {
            const f = osy.plan[a] ?? 1, w = osaWave(a, next, osy.n, f, cal);
            return (
              <div key={a} className="osy-row" style={{ borderTopColor: "#f2f4f7" }}>
                <span><b>{OSA_INFO[a].icon} {OSA_INFO[a].name}</b> <small>{w.items.map((x) => `${x.name} (${x.qty})`).join(", ")}</small></span>
                <span className="osy-lv" role="group" aria-label={`Množství ${OSA_INFO[a].name}`}>
                  {([[0.7, "Míň"], [1, "Normálně"], [1.3, "Víc"]] as const).map(([v, t]) => <button key={v} className={f === v ? "on" : ""} aria-pressed={f === v} onClick={() => onPlan(a, v)}>{t}</button>)}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {hist.length > 0 && (
        <section className="osy-card">
          <div className="osy-h"><h3>Jak se akce prodaly</h3></div>
          <div className="osy-scroll" style={{ padding: "0 14px 14px" }}>
            <table className="osy-table">
              <thead><tr><th>Akce od</th><th>Osa</th><th>Přišlo</th><th>Prodáno</th><th>Zbývá</th><th>Odpis</th><th>Vráceno</th></tr></thead>
              <tbody>
                {hist.map((h) => {
                  const left = stockOf(h), sold = Math.max(0, h.delivered - left - h.written - h.returned);
                  return <tr key={`${h.axis}${h.wave}`}><td style={td}>{dayText(h.wave + 1)}</td><td>{OSA_INFO[h.axis].name}</td><td>{h.delivered}</td><td><b>{h.delivered ? Math.round((sold / h.delivered) * 100) : 0} %</b> ({sold})</td><td>{left}</td><td style={h.written ? { color: "#b42318" } : undefined}>{h.written || "–"}</td><td>{h.returned || "–"}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
