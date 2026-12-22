"use client";
// Zboží → Vybavení: nákup paleťáků, pucky a další techniky, posílání na opravu a půjčování.
// Všechno jezdí ranním závozem v 6:00 (objednat do 22:00 den předem, ve svátek závoz nejede).
// Stav je uložený u palet (ops.pal.gear), takže rozvoz palet hned ví, které paleťáky jsou na prodejně.
import { useState } from "react";

/* ---------- Typy ---------- */
export type TruckKind = "velký" | "malý" | "elektrický";
export type GearKind = "pal-velky" | "pal-maly" | "pal-el" | "pucka" | "kasa" | "tiskarna" | "chladbox" | "privess" | "kontejner" | "nabijecka";
export type GearUnit = {
  id: string; name: string; kind: GearKind;
  cond: number; // stav v % – používáním klesá, pod 60 % se může rozbít
  broken?: boolean; fault?: string; since?: number;
  fixes?: number; // kolikrát už byl v opravě (po každé opravě je o něco horší)
  repair?: { pickAt: number; backAt: number; cost: number; out?: boolean }; // out = už odjel do dílny
  loan?: { from: string; backAt: number; perDay: number };
  lent?: { to: string; pickAt: number; backAt: number; out?: boolean }; // půjčené okolní prodejně
};
export type GearOrder = { id: string; type: "nákup" | "půjčka"; kind: GearKind; at: number; cost: number; from?: string; days?: number };
// Okolní prodejna si chce půjčit od nás (odpovědět jde do 22:00).
export type GearAsk = { id: string; store: string; kind: GearKind; days: number; until: number };
export type GearState = { asks?: GearAsk[]; trust?: Record<string, number>;  units: GearUnit[]; orders: GearOrder[]; log: { at: number; text: string }[]; auto?: boolean; seq?: number };
// Pevné vybavení prodejny (pokladny, chlazení…) – vede ho page.tsx, tady jen náhrady a levnější oprava v dílně.
type FixedEq = { id: string; name: string; kind: string; category?: string; broken: boolean; fixAt?: number; fixBy?: string; fault?: string; since?: number };

type Info = {
  name: string; icon: string; group: "Palety" | "Úklid" | "Náhrady za porouchané" | "Místo navíc" ; what: string;
  buy?: number; loan?: number; fix?: number; fixDays?: number; stores?: boolean; faults?: string[]; max?: number;
};
export const GEAR_INFO: Record<GearKind, Info> = {
  "pal-velky": { name: "Paleťák velký", icon: "🛒", group: "Palety", what: "Uveze každou paletu. Víc paleťáků = víc lidí rozváží najednou.", buy: 8900, loan: 150, fix: 1400, fixDays: 2, stores: true, faults: ["netěsní hydraulika, nezvedne paletu", "zaseklé kolečko"] },
  "pal-maly": { name: "Paleťák malý", icon: "🛒", group: "Palety", what: "Na menší a lehké palety do 24 kartonů, ne na vody.", buy: 6900, loan: 120, fix: 1100, fixDays: 2, stores: true, faults: ["ohnutá vidlice", "zaseklé kolečko"] },
  "pal-el": { name: "Elektrický paleťák", icon: "⚡", group: "Palety", what: "Nejrychlejší, hlavně na vody a velké palety. Musí se nabíjet.", buy: 64000, loan: 650, fix: 6800, fixDays: 3, stores: true, faults: ["nejde pojezd", "vadná řídicí páka", "nedrží baterie"] },
  nabijecka: { name: "Rychlonabíječka", icon: "🔌", group: "Palety", what: "Elektrické paleťáky se nabíjí dvakrát rychleji.", buy: 12500, max: 1 },
  pucka: { name: "Pucka", icon: "🧽", group: "Úklid", what: "Vytírá dvakrát rychleji než mop. Dvě pucky = můžou vytírat dva lidi naráz.", buy: 89000, loan: 900, fix: 7500, fixDays: 3, stores: true, faults: ["nesaje vodu", "nejde kartáč", "teče nádrž"] },
  kasa: { name: "Náhradní pokladna", icon: "💳", group: "Náhrady za porouchané", what: "Zastoupí jednu porouchanou pokladnu, takže nepřijdeš o tržby.", buy: 32000, loan: 700, stores: true },
  tiskarna: { name: "Náhradní tiskárna cenovek", icon: "🏷", group: "Náhrady za porouchané", what: "Zastoupí porouchanou tiskárnu cenovek.", buy: 7500, loan: 120, stores: true },
  chladbox: { name: "Mobilní chladicí box", icon: "❄", group: "Náhrady za porouchané", what: "Zastoupí jedno porouchané chlazení nebo mrazák – zboží se nekazí a dál se prodává.", buy: 58000, loan: 1100 },
  privess: { name: "Chladicí přívěs", icon: "🚛", group: "Místo navíc", what: "Stojí u rampy. Do skladu se vejde o polovinu víc čerstvého zboží (MOPRO, maso, O+Z) – hodí se před svátky.", loan: 1900, max: 1 },
  kontejner: { name: "Skladový kontejner", icon: "📦", group: "Místo navíc", what: "Stojí na dvoře. Do skladu se vejde o třetinu víc trvanlivého zboží a pití.", loan: 600, max: 1 },
};
const KINDS = Object.keys(GEAR_INFO) as GearKind[];
const GROUPS = ["Palety", "Úklid", "Náhrady za porouchané", "Místo navíc"] as const;
const TRUCK_OF: Partial<Record<GearKind, TruckKind>> = { "pal-velky": "velký", "pal-maly": "malý", "pal-el": "elektrický" };
export const GEAR_CENTRAL = "Centrální sklad";
const CUTOFF = 8; // hodin před závozem (22:00 → 6:00), do kdy jde objednávka zrušit

/* ---------- Výchozí stav (stejné paleťáky a pucka, jaké prodejna měla dřív) ---------- */
const START: GearUnit[] = [
  { id: "pt1", name: "Paleťák velký 1", kind: "pal-velky", cond: 88 },
  { id: "pt2", name: "Paleťák velký 2", kind: "pal-velky", cond: 74 },
  { id: "pt3", name: "Paleťák velký 3", kind: "pal-velky", cond: 58 },
  { id: "pt4", name: "Paleťák malý", kind: "pal-maly", cond: 80 },
  { id: "pe1", name: "Elektrický paleťák 1", kind: "pal-el", cond: 76 },
  { id: "pe2", name: "Elektrický paleťák 2", kind: "pal-el", cond: 62 },
  { id: "pucka1", name: "Pucka", kind: "pucka", cond: 52 },
];
const GEAR_START: GearState = { units: START, orders: [], log: [] };
export const gearOf = (o: { gear?: GearState }): GearState => o.gear ?? GEAR_START;

/* ---------- Co z toho plyne pro prodejnu ---------- */
const isHere = (u: GearUnit) => !u.broken && !u.repair?.out && !u.lent?.out;
export const gearCount = (g: GearState, k: GearKind) => g.units.filter((u) => u.kind === k && isHere(u)).length;
export type Truck = { id: string; name: string; kind: TruckKind; ready: boolean };
// Všechny paleťáky; ready = je na prodejně a funguje.
export const gearTrucks = (g: GearState): Truck[] =>
  g.units.flatMap((u) => { const kind = TRUCK_OF[u.kind]; return kind ? [{ id: u.id, name: u.name, kind, ready: isHere(u) }] : []; });
export const gearWear = (g: GearState, id: string, n: number): GearState => ({ ...g, units: g.units.map((u) => (u.id === id ? { ...u, cond: Math.max(5, u.cond - n) } : u)) });
export const gearCharge = (g: GearState, base: number) => base * (gearCount(g, "nabijecka") ? 2 : 1);
// Místo ve skladu navíc: chlazené (čerstvé) a suché.
export const gearRoom = (g: GearState) => ({ cold: gearCount(g, "privess") ? 1.5 : 1, dry: gearCount(g, "kontejner") ? 4 / 3 : 1 });
// Porouchané vybavení, které zastoupí náhrada (nejdřív to, co prodejně vadí nejvíc). Vrací id zastoupených.
export const gearCovered = (g: GearState, eq: FixedEq[]): Set<string> => {
  const out = new Set<string>();
  const cover = (k: GearKind, kinds: string[]) => eq.filter((e) => e.broken && kinds.includes(e.kind)).sort((a, b) => Number(b.id === "kasa1") - Number(a.id === "kasa1"))
    .slice(0, gearCount(g, k)).forEach((e) => out.add(e.id));
  cover("kasa", ["kasa"]);
  cover("tiskarna", ["tiskárna"]);
  cover("chladbox", ["chlazení", "mrazák"]);
  return out;
};
// Vybavení tak, jak se projeví v prodeji: co je zastoupené náhradou, se počítá jako funkční.
export const gearEffective = <T extends FixedEq>(g: GearState, eq: T[]): T[] => {
  if (!eq.some((e) => e.broken)) return eq;
  const c = gearCovered(g, eq);
  return c.size ? eq.map((e) => (c.has(e.id) ? { ...e, broken: false } : e)) : eq;
};
export const gearBroken = (g: GearState) => g.units.filter((u) => u.broken && !u.repair);

/* ---------- Závozy a akce ---------- */
// next = nejbližší závoz pro objednávku v hodině abs; open = posun na první otevřený den, když je zavřeno.
export type GearCal = { next: (abs: number) => number; open: (at: number) => number };
export const fixCost = (u: GearUnit) => Math.round(((GEAR_INFO[u.kind].fix ?? 0) * (u.broken ? 1 : 0.6)) / 50) * 50;
const gid = () => crypto.randomUUID();
const note = (g: GearState, at: number, text: string): GearState => ({ ...g, log: [{ at, text }, ...g.log].slice(0, 40) });

export const gearSendFix = (g: GearState, id: string, abs: number, cal: GearCal): GearState => {
  const u = g.units.find((x) => x.id === id);
  if (!u || u.repair || u.loan || u.lent || !GEAR_INFO[u.kind].fix) return g;
  const pickAt = cal.next(abs);
  const repair = { pickAt, backAt: cal.open(pickAt + (GEAR_INFO[u.kind].fixDays ?? 2) * 24), cost: fixCost(u) };
  return { ...g, units: g.units.map((x) => (x.id === id ? { ...x, repair } : x)) };
};
// Půjčit sousedům: ráno to odveze závoz a za domluvené dny zase přiveze. Kdo pomůže, tomu pak spíš půjčí i oni.
export const gearLend = (g: GearState, askId: string, unitId: string, abs: number, cal: GearCal): GearState => {
  const a = (g.asks ?? []).find((x) => x.id === askId);
  if (!a) return g;
  const pickAt = cal.next(abs);
  return { ...g, asks: g.asks?.filter((x) => x.id !== askId), units: g.units.map((u) => (u.id === unitId ? { ...u, lent: { to: a.store, pickAt, backAt: cal.open(pickAt + a.days * 24) } } : u)) };
};
export const lendable = (g: GearState, k: GearKind) => g.units.filter((u) => u.kind === k && isHere(u) && !u.loan && !u.repair && !u.lent);
const sName = (s: string) => s.replace("Prodejna ", "");
export const gearOrder = (g: GearState, o: Omit<GearOrder, "id" | "at">, abs: number, cal: GearCal): GearState =>
  ({ ...g, orders: [...g.orders, { ...o, id: gid(), at: cal.next(abs) }] });

export type GearEv = { icon: string; tone: "green" | "red" | "gold"; title: string; text: string };
export type GearPay = { category: string; amount: number; note: string };
// Jedna herní hodina: co přivezl a odvezl závoz, co se porouchalo a co v 18:00 vyřeší vedoucí za tebe.
export const gearTick = (g0: GearState, t: number, x: { cal: GearCal; inUse: Set<string>; lead?: string; closed?: boolean; stores?: string[] }): { g: GearState; ev: GearEv[]; pay: GearPay[] } => {
  let g = g0;
  const ev: GearEv[] = [], pay: GearPay[] = [];
  const h = t % 24;
  // 1) přijelo ranním závozem
  g.orders.filter((o) => o.at <= t).forEach((o) => {
    const info = GEAR_INFO[o.kind];
    const n = (g.seq ?? 0) + 1;
    const same = g.units.filter((u) => u.kind === o.kind && !u.loan).length;
    const u: GearUnit = o.type === "půjčka"
      ? { id: `gl${n}`, name: `${info.name} (půjčené – ${o.from})`, kind: o.kind, cond: 85, loan: { from: o.from ?? GEAR_CENTRAL, backAt: x.cal.open(o.at + (o.days ?? 1) * 24), perDay: Math.round(o.cost / Math.max(1, o.days ?? 1)) } }
      : { id: `gn${n}`, name: same ? `${info.name} ${same + 1}` : info.name, kind: o.kind, cond: 100 };
    while (g.units.some((y) => y.name === u.name)) u.name = `${u.name} ·`;
    g = note({ ...g, seq: n, units: [...g.units, u], orders: g.orders.filter((y) => y.id !== o.id) }, t, `Přijelo závozem: ${u.name}`);
    ev.push({ icon: info.icon, tone: "green", title: `Závoz přivezl: ${u.name}`, text: o.type === "půjčka" ? `Půjčeno na ${daysText(o.days ?? 1)}, pak to ranní závoz odveze zpátky` : "Nové vybavení je připravené k použití" });
  });
  // 2) z dílny zpátky, 3) do dílny, 4) půjčené zpátky (když s tím někdo zrovna jede, řidič počká)
  [...g.units].forEach((u) => {
    const info = GEAR_INFO[u.kind];
    if (u.repair?.out && u.repair.backAt <= t) {
      const fixes = (u.fixes ?? 0) + 1;
      pay.push({ category: "Servis a opravy", amount: u.repair.cost, note: `Oprava v dílně: ${u.name}` });
      g = note({ ...g, units: g.units.map((y) => (y.id === u.id ? { id: u.id, name: u.name, kind: u.kind, cond: Math.max(65, 100 - fixes * 5), fixes } : y)) }, t, `Zpátky z opravy: ${u.name}`);
      ev.push({ icon: "🔧", tone: "green", title: `Zpátky z opravy: ${u.name}`, text: `Přivezl ranní závoz · oprava ${kc(u.repair.cost)}` });
    } else if (u.repair && !u.repair.out && u.repair.pickAt <= t && !x.inUse.has(u.id)) {
      const r = { ...u.repair, out: true };
      g = note({ ...g, units: g.units.map((y) => (y.id === u.id ? { ...y, repair: r } : y)) }, t, `Odjelo na opravu: ${u.name}`);
      ev.push({ icon: "🔧", tone: "gold", title: `Odjelo na opravu: ${u.name}`, text: "Vzal to ranní závoz do dílny" });
    } else if (u.lent && !u.lent.out && u.lent.pickAt <= t && !x.inUse.has(u.id)) {
      const to = u.lent.to;
      if (u.broken) { // mezitím se rozbilo – nikam nejede
        g = { ...g, units: g.units.map((y) => (y.id === u.id ? { ...y, lent: undefined } : y)) };
        ev.push({ icon: "⚠", tone: "red", title: `${sName(to)} nic nedostane: ${u.name}`, text: "Mezitím se to rozbilo, závoz to neodvezl" });
      } else {
        const lent = { ...u.lent, out: true };
        g = note({ ...g, trust: { ...(g.trust ?? {}), [to]: Math.min(4, (g.trust?.[to] ?? 0) + 1) }, units: g.units.map((y) => (y.id === u.id ? { ...y, lent } : y)) }, t, `Půjčeno (${sName(to)}): ${u.name}`);
        ev.push({ icon: "↗", tone: "gold", title: `Odjelo půjčené: ${u.name}`, text: `${sName(to)} ti to nezapomene, příště spíš půjčí i oni` });
      }
    } else if (u.lent?.out && u.lent.backAt <= t) {
      const to = u.lent.to, bad = Math.random() < (u.cond < 50 ? 0.3 : 0.12), honest = Math.random() < 0.7;
      const cond = Math.max(5, u.cond - 4), fix = fixCost({ ...u, broken: true });
      g = note({ ...g, units: g.units.map((y) => (y.id === u.id ? { ...y, lent: undefined, cond, ...(bad ? { broken: true, fault: info.faults?.[0] ?? "nefunguje", since: t } : {}) } : y)) }, t, `Zpátky od prodejny ${sName(to)}: ${u.name}${bad ? " (rozbité)" : ""}`);
      if (bad && honest) pay.push({ category: "Servis a opravy", amount: -fix, note: `${sName(to)} zaplatili opravu: ${u.name}` });
      ev.push(bad ? { icon: "⚠", tone: "red", title: `Vrátilo se rozbité: ${u.name}`, text: honest ? `${sName(to)} se omluvili a opravu zaplatili (${kc(fix)}). Pošli to do dílny.` : `${sName(to)} tvrdí, že jim to takhle přijelo. Opravu platíš ty.` }
        : { icon: "↩", tone: "green", title: `Zpátky od prodejny ${sName(to)}: ${u.name}`, text: "Vrátilo se v pořádku" });
    } else if (u.loan && u.loan.backAt <= t && !x.inUse.has(u.id)) {
      if (u.broken && info.fix) pay.push({ category: "Servis a opravy", amount: info.fix, note: `Rozbité půjčené vybavení: ${u.name}` });
      g = note({ ...g, units: g.units.filter((y) => y.id !== u.id) }, t, `Vráceno: ${u.name}`);
      ev.push({ icon: "↩", tone: u.broken ? "red" : "gold", title: `Vráceno: ${u.name}`, text: u.broken ? `Vrátilo se rozbité – opravu platíš ty (${kc(info.fix ?? 0)})` : "Odvezl to ranní závoz" });
    }
  });
  if (x.closed) return { g, ev, pay };
  // Sousedé: nabídka propadne ve 22:00, nová přijde jednou za pár dní.
  if (g.asks?.some((a) => a.until <= t)) g = { ...g, asks: g.asks.filter((a) => a.until > t) };
  if (h >= 8 && h <= 17 && x.stores?.length && !g.asks?.length && !g.units.some((u) => u.lent) && Math.random() < 0.035) {
    const kinds = KINDS.filter((k) => GEAR_INFO[k].stores && lendable(g, k).length);
    if (kinds.length) {
      const kind = kinds[Math.floor(Math.random() * kinds.length)], store = x.stores[Math.floor(Math.random() * x.stores.length)], days = 1 + Math.floor(Math.random() * 3);
      g = { ...g, asks: [{ id: gid(), store, kind, days, until: t - h + 22 }] };
      ev.push({ icon: "✉", tone: "gold", title: `${sName(store)} si chce půjčit: ${GEAR_INFO[kind].name}`, text: `Na ${daysText(days)}. Odpověz do 22:00 (Zboží → Vybavení)` });
    }
  }
  // 5) opotřebení pucky a poruchy (jen když se zrovna nepoužívá)
  if (h >= 7 && h <= 21) {
    g = { ...g, units: g.units.map((u) => {
      if (!isHere(u)) return u;
      const cond = u.kind === "pucka" ? Math.max(5, u.cond - 0.1) : u.cond;
      const faults = GEAR_INFO[u.kind].faults;
      if (!faults || cond >= 60 || x.inUse.has(u.id) || Math.random() > ((60 - cond) / 60) * 0.03) return { ...u, cond };
      const fault = faults[Math.floor(Math.random() * faults.length)];
      ev.push({ icon: "⚠", tone: "red", title: `Porucha: ${u.name}`, text: `${fault} – pošli na opravu nebo si půjč náhradu (Zboží → Vybavení)` });
      return { ...u, cond, broken: true, fault, since: t };
    }) };
  }
  // 6) v 18:00 vedoucí vyřeší, co nikdo neřeší – stihne se to do uzávěrky ve 22:00
  if (h === 18 && x.lead && g.auto !== false) {
    gearBroken(g).filter((u) => !u.loan && t - (u.since ?? 0) >= 2).forEach((u) => {
      g = gearSendFix(g, u.id, t, x.cal);
      const lend = u.kind === "pucka" && !gearCount(g, "pucka") && !g.orders.some((o) => o.kind === "pucka");
      if (lend) {
        const days = GEAR_INFO.pucka.fixDays ?? 3, cost = days * (GEAR_INFO.pucka.loan ?? 0);
        g = gearOrder(g, { type: "půjčka", kind: "pucka", cost, from: GEAR_CENTRAL, days }, t, x.cal);
        pay.push({ category: "Půjčení vybavení", amount: cost, note: `Pucka z centrálního skladu na ${daysText(days)}` });
      }
      ev.push({ icon: "🔧", tone: "gold", title: `${x.lead} posílá na opravu: ${u.name}`, text: `Ráno to vezme závoz${lend ? " a přiveze půjčenou pucku" : ""}` });
    });
  }
  return { g, ev, pay };
};
// Klidový režim (zmrazené termíny): všechno se posune o hodinu.
export const gearShift = (g: GearState): GearState => ({
  ...g, orders: g.orders.map((o) => ({ ...o, at: o.at + 1 })),
  units: g.units.map((u) => ({ ...u, ...(u.repair ? { repair: { ...u.repair, pickAt: u.repair.pickAt + 1, backAt: u.repair.backAt + 1 } } : {}), ...(u.loan ? { loan: { ...u.loan, backAt: u.loan.backAt + 1 } } : {}), ...(u.lent ? { lent: { ...u.lent, pickAt: u.lent.pickAt + 1, backAt: u.lent.backAt + 1 } } : {}) })),
  ...(g.asks ? { asks: g.asks.map((a) => ({ ...a, until: a.until + 1 })) } : {}),
});
// Krátký přehled do reportů a pro kolegy na WhatsAppu.
export const gearSummary = (g: GearState): string[] => [
  ...g.units.filter((u) => u.broken && !u.repair?.out).map((u) => `${u.name} – ${u.fault ?? "nefunguje"}${u.repair ? " (ráno jede na opravu)" : ""}`),
  ...g.units.filter((u) => u.lent?.out).map((u) => `${u.name} je půjčený (${sName(u.lent?.to ?? "")})`),
  ...g.units.filter((u) => u.repair?.out).map((u) => `${u.name} je v opravě`),
];

/* ---------- Půjčení od okolní prodejny ---------- */
// Odpověď je pro daný den pevná (nejde klikat dokola, dokud neřeknou ano).
const hash = (s: string) => { let n = 2166136261; for (let i = 0; i < s.length; i++) n = Math.imul(n ^ s.charCodeAt(i), 16777619); n ^= n >>> 13; n = Math.imul(n, 1540483477); return (n ^ (n >>> 15)) >>> 0; };
const NO_TEXT = ["Bohužel, máme to zrovna v opravě.", "Teď ne, zítra nám jede velký závoz a potřebujeme to sami.", "Máme jen jeden kus a bez něj bychom to nedali, promiň.", "Už jsme to půjčili jinam, zkus to zítra."];
export const storeAnswer = (store: string, kind: GearKind, day: number, trust = 0) => {
  const n = hash(`${store}|${kind}|${day}`);
  return n % 100 < Math.min(95, 55 + trust * 12) ? { ok: true as const, days: 1 + (Math.floor(n / 100) % 3) + (trust >= 2 ? 2 : 0) } : { ok: false as const, text: NO_TEXT[Math.floor(n / 100) % NO_TEXT.length] };
};

/* ---------- Obrazovka ---------- */
const kc = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")} Kč`;
const daysText = (n: number) => `${n} ${n === 1 ? "den" : n < 5 ? "dny" : "dní"}`;
const small = { fontSize: 12.5, color: "#667085" } as const;
const pill = (bg: string, color: string) => ({ background: bg, color, borderRadius: 999, padding: "3px 9px", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }) as const;
const box = { border: "1px solid #e4e7ec", borderRadius: 12, padding: "11px 13px", background: "#fff", minWidth: 0 } as const;
const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 290px), 1fr))", gap: 10 } as const;
const row = { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 9 } as const;
const field = { padding: "7px 8px", borderRadius: 8, border: "1px solid #d0d5dd", background: "#fff", maxWidth: "100%" } as const;

export type GearUi = {
  gear: GearState; inUse: Set<string>; stores: { id: string; who: string }[]; equipment: FixedEq[];
  change: (fn: (g: GearState) => GearState) => void;
  pay: (amount: number, category: string, note: string) => void; // záporná částka = vrácení peněz
  say: (icon: string, title: string, text: string) => void;
  cal: GearCal; when: (abs: number) => string;
  onWorkshop: (id: string) => void; onService: (id: string) => void;
};
export function GearPage({ ui, day, absHour, cash }: { ui: GearUi; day: number; absHour: number; cash: number }) {
  const { gear } = ui;
  const [tab, setTab] = useState<"mame" | "nakup" | "pujcit">("mame");
  const [sure, setSure] = useState("");
  const [kind, setKind] = useState<GearKind>("pucka");
  const [from, setFrom] = useState(GEAR_CENTRAL);
  const [days, setDays] = useState(1);
  const [asked, setAsked] = useState("");
  const T = ui.cal.next(absHour);
  const covered = gearCovered(gear, ui.equipment);
  const fixed = ui.equipment.filter((e) => e.broken);
  const tooMany = (k: GearKind) => { const m = GEAR_INFO[k].max; return m != null && gear.units.filter((u) => u.kind === k).length + gear.orders.filter((o) => o.kind === k).length >= m; };
  const openLoan = (k: GearKind) => { setKind(k); setFrom(GEAR_CENTRAL); setDays(GEAR_INFO[k].fixDays ?? 1); setAsked(""); setTab("pujcit"); };

  const buy = (k: GearKind) => {
    const info = GEAR_INFO[k], cost = info.buy ?? 0;
    if (sure !== k) return setSure(k);
    setSure("");
    ui.change((g) => gearOrder(g, { type: "nákup", kind: k, cost }, absHour, ui.cal));
    ui.pay(cost, "Nákup vybavení", info.name);
    ui.say(info.icon, `Objednáno: ${info.name}`, `${kc(cost)} · přiveze závoz ${ui.when(T)}`);
  };
  const lend = (k: GearKind, who: string, n: number, per: number) => {
    const info = GEAR_INFO[k], cost = per * n;
    ui.change((g) => gearOrder(g, { type: "půjčka", kind: k, cost, from: who, days: n }, absHour, ui.cal));
    if (cost) ui.pay(cost, "Půjčení vybavení", `${info.name} – ${who}, ${daysText(n)}`);
    ui.say(info.icon, `Půjčeno: ${info.name}`, `${who} · přijede ${ui.when(T)}, zpátky odjede ${ui.when(ui.cal.open(T + n * 24))}${cost ? ` · ${kc(cost)}` : " · zdarma"}`);
    setAsked("");
    setTab("mame");
  };
  const cancel = (o: GearOrder) => {
    ui.change((g) => ({ ...g, orders: g.orders.filter((x) => x.id !== o.id) }));
    if (o.cost) ui.pay(-o.cost, o.type === "nákup" ? "Nákup vybavení" : "Půjčení vybavení", `Zrušeno: ${GEAR_INFO[o.kind].name}`);
    ui.say("✕", `Zrušeno: ${GEAR_INFO[o.kind].name}`, o.cost ? `Vráceno ${kc(o.cost)}` : "Nic se neplatilo");
  };

  const unit = (u: GearUnit) => {
    const info = GEAR_INFO[u.kind], r = u.repair, c = Math.round(u.cond);
    const st = u.lent?.out ? pillOf("Půjčené pryč", "#fff4e5", "#b54708") : r?.out ? pillOf("V opravě", "#eff4ff", "#1d4ed8") : u.broken ? pillOf("Nefunguje", "#fef3f2", "#b42318") : ui.inUse.has(u.id) ? pillOf("Používá se", "#eff4ff", "#1d4ed8") : pillOf("V pořádku", "#ecfdf3", "#067647");
    return (
      <div key={u.id} style={{ ...box, borderColor: u.broken && !r ? "#fda29b" : u.loan ? "#fedf89" : "#e4e7ec" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <span aria-hidden="true" style={{ fontSize: 18 }}>{info.icon}</span>
          <strong style={{ flex: 1, minWidth: 0, fontSize: 14, color: "#101828" }}>{u.name}</strong>{st}
        </div>
        {info.fix != null && !r?.out && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }} title="Používáním klesá. Pod 60 % se může porouchat.">
            <div style={{ flex: 1, height: 6, borderRadius: 6, background: "#eaecf0" }}><div style={{ width: `${c}%`, height: 6, borderRadius: 6, background: c >= 60 ? "#16a34a" : c >= 35 ? "#dc8a07" : "#d92d20" }} /></div>
            <span style={small}>stav {c} %</span>
          </div>
        )}
        {u.broken && u.fault && !r?.out && <div style={{ fontSize: 13, color: "#b42318", marginTop: 6 }}>{u.fault}</div>}
        {r && <div style={{ ...small, marginTop: 6 }}>{r.out ? `Vrátí se závozem ${ui.when(r.backAt)}` : `Odveze závoz ${ui.when(r.pickAt)}, zpátky ${ui.when(r.backAt)}${u.broken ? "" : " · do té doby jde používat"}`} · {kc(r.cost)}</div>}
        {u.lent && <div style={{ ...small, marginTop: 6 }}>{sName(u.lent.to)} · {u.lent.out ? "" : `odveze závoz ${ui.when(u.lent.pickAt)}, `}zpátky {ui.when(u.lent.backAt)}</div>}
        {u.lent && !u.lent.out && <div style={row}><button className="speed-button" onClick={() => ui.change((g) => ({ ...g, units: g.units.map((x) => (x.id === u.id ? { ...x, lent: undefined } : x)) }))}>Rozmyslel jsem si to</button></div>}
        {u.loan && <div style={{ ...small, marginTop: 6 }}>Zpátky odjede závozem <strong>{ui.when(u.loan.backAt)}</strong></div>}
        <div style={row}>
          {info.fix != null && !u.loan && !u.lent && !r && (u.broken || u.cond < 90) && (
            <button className={u.broken ? "start-button" : "speed-button"} onClick={() => {
              ui.change((g) => gearSendFix(g, u.id, absHour, ui.cal));
              ui.say("🔧", `Na opravu: ${u.name}`, `Odveze závoz ${ui.when(T)} · ${kc(fixCost(u))} se platí po opravě`);
            }}>🔧 Poslat na opravu · {kc(fixCost(u))}</button>
          )}
          {r && !r.out && <button className="speed-button" onClick={() => ui.change((g) => ({ ...g, units: g.units.map((x) => (x.id === u.id ? { ...x, repair: undefined } : x)) }))}>Nechat tady</button>}
          {r && info.loan != null && <button className="speed-button" onClick={() => openLoan(u.kind)}>Půjčit náhradu</button>}
          {u.loan && (() => {
            const back = u.loan.backAt, per = u.loan.perDay;
            return <>
              <button className="speed-button" onClick={() => {
                const to = ui.cal.open(back + 24);
                ui.change((g) => ({ ...g, units: g.units.map((x) => (x.id === u.id && x.loan ? { ...x, loan: { ...x.loan, backAt: to } } : x)) }));
                if (per) ui.pay(per, "Půjčení vybavení", `${u.name} – o den déle`);
                ui.say("◷", `Prodlouženo: ${u.name}`, `Zpátky ${ui.when(to)}${per ? ` · ${kc(per)}` : ""}`);
              }}>+ 1 den{per ? ` · ${kc(per)}` : ""}</button>
              {back > T && <button className="speed-button" onClick={() => {
                ui.change((g) => ({ ...g, units: g.units.map((x) => (x.id === u.id && x.loan ? { ...x, loan: { ...x.loan, backAt: T } } : x)) }));
                ui.say("↩", `Vrací se dřív: ${u.name}`, `Odveze závoz ${ui.when(T)}`);
              }}>Vrátit už {ui.when(T)}</button>}
            </>;
          })()}
        </div>
      </div>
    );
  };
  const tabs = [["mame", `Co máme (${gear.units.length})`], ["nakup", "Koupit nové"], ["pujcit", "Půjčit si"]] as const;
  const info = GEAR_INFO[kind];
  const central = from === GEAR_CENTRAL;
  const store = ui.stores.find((s) => s.id === from);
  const ask = `${from}|${kind}|${day}`;
  const ans = !central && asked === ask ? storeAnswer(from, kind, day, gear.trust?.[from] ?? 0) : null;
  const lendDays = ans?.ok ? Math.min(days, ans.days) : days;
  const cost = (info.loan ?? 0) * days;

  return (
    <div style={{ marginTop: 14, display: "grid", gap: 14 }}>
      <div className="panel subpage-panel">
        <div className="panel-heading"><div>
          <h2>🔧 Vybavení</h2>
          <p>Nové věci, opravy i půjčky jezdí ranním závozem. Co zadáš teď, pojede <strong>{ui.when(T)}</strong> (uzávěrka je ve 22:00 den předem).</p>
        </div></div>
        <div className="time-controls" style={{ margin: 0, flexWrap: "wrap" }}>
          {tabs.map(([k, l]) => <button key={k} className={`speed-button ${tab === k ? "selected" : ""}`} aria-pressed={tab === k} onClick={() => { setTab(k); setSure(""); }}>{l}</button>)}
        </div>
      </div>

      {tab === "mame" && <>
        {(gear.asks ?? []).map((a) => {
          const list = [...lendable(gear, a.kind)].sort((x, y) => y.cond - x.cond), it = GEAR_INFO[a.kind];
          return (
            <div key={a.id} className="panel subpage-panel">
              <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>✉ {ui.stores.find((s) => s.id === a.store)?.who ?? sName(a.store)} si chce půjčit: {it.name.toLowerCase()}</h2>
                <p>„Ahoj, nemáte to na {daysText(a.days)} volné? Nám to vypadlo.“ Odvezl by to závoz {ui.when(T)}, zpátky {ui.when(ui.cal.open(T + a.days * 24))}. Odpověz do 22:00. Když pomůžeš, příště spíš půjčí i oni.</p></div></div>
              {list.length < 2 && <p style={{ fontSize: 13, color: "#b54708", margin: "0 0 8px" }}>{list.length ? "Máš to jen jednou, na tu dobu budeš bez toho." : "Teď nemáš žádný volný kus."}</p>}
              <div style={{ ...row, marginTop: 0 }}>
                {list.map((u) => <button key={u.id} className="start-button" onClick={() => { ui.change((g) => gearLend(g, a.id, u.id, absHour, ui.cal)); ui.say("↗", `Půjčíš: ${u.name}`, `${sName(a.store)} · odveze závoz ${ui.when(T)}`); }}>Půjčit {u.name} ({Math.round(u.cond)} %)</button>)}
                <button className="skip-button" onClick={() => ui.change((g) => ({ ...g, asks: g.asks?.filter((x) => x.id !== a.id) }))}>Teď ne</button>
              </div>
            </div>
          );
        })}
        {gear.orders.length > 0 && (
          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>🚚 Na cestě</h2></div></div>
            <div style={grid}>{gear.orders.map((o) => (
              <div key={o.id} style={box}>
                <strong style={{ fontSize: 14 }}>{GEAR_INFO[o.kind].icon} {GEAR_INFO[o.kind].name}</strong>
                <div style={small}>{o.type === "nákup" ? "Nové" : `Půjčka na ${daysText(o.days ?? 1)} – ${o.from}`} · přijede {ui.when(o.at)}</div>
                {absHour < o.at - CUTOFF && <div style={row}><button className="speed-button" onClick={() => cancel(o)}>Zrušit{o.cost ? ` a vrátit ${kc(o.cost)}` : ""}</button></div>}
              </div>
            ))}</div>
          </div>
        )}
        {fixed.length > 0 && (
          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Porouchané na prodejně</h2><p>Servis přijede za pár hodin. Menší věci jde poslat do dílny za polovinu, ale vrátí se až dalším závozem.</p></div></div>
            <div style={grid}>{fixed.map((e) => {
              const sub: GearKind | null = e.kind === "kasa" ? "kasa" : e.kind === "tiskárna" ? "tiskarna" : e.kind === "chlazení" || e.kind === "mrazák" ? "chladbox" : null;
              const movable = ["kasa", "tiskárna", "váha"].includes(e.kind);
              return (
                <div key={e.id} style={{ ...box, borderColor: e.fixAt == null ? "#fda29b" : "#e4e7ec" }}>
                  <strong style={{ fontSize: 14 }}>{e.name}</strong>
                  <div style={{ fontSize: 13, color: "#b42318" }}>{e.fault ?? "porucha"}</div>
                  <div style={small}>{e.fixAt != null ? `Opravuje ${e.fixBy ?? "servis"}, hotovo ${ui.when(e.fixAt)}` : "Zatím to nikdo neřeší"}{covered.has(e.id) ? " · zastupuje to náhrada ✓" : ""}</div>
                  <div style={row}>
                    {e.fixAt == null && <button className="start-button" onClick={() => ui.onService(e.id)}>Zavolat servis</button>}
                    {e.fixAt == null && movable && <button className="speed-button" onClick={() => ui.onWorkshop(e.id)}>Poslat do dílny</button>}
                    {sub && !covered.has(e.id) && <button className="speed-button" onClick={() => openLoan(sub)}>Půjčit náhradu</button>}
                  </div>
                </div>
              );
            })}</div>
          </div>
        )}
        <div className="panel subpage-panel">
          <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Na prodejně</h2><p>Stav používáním klesá. Pod 60 % se to může porouchat, oprava předem je o 40 % levnější.</p></div></div>
          <div style={grid}>{[...gear.units].sort((a, b) => Number(!!b.broken && !b.repair) - Number(!!a.broken && !a.repair) || Number(!!b.loan) - Number(!!a.loan)).map(unit)}</div>
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 14, fontSize: 13.5, color: "#344054" }}>
            <input type="checkbox" checked={gear.auto !== false} onChange={(e) => { const on = e.target.checked; ui.change((g) => ({ ...g, auto: on })); }} />
            <span>Když rozbité vybavení nevyřeším do 18:00, pošle ho na opravu vedoucí směny.</span>
          </label>
        </div>
        {gear.log.length > 0 && (
          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Co závoz přivezl a odvezl</h2></div></div>
            {gear.log.slice(0, 12).map((l, i) => <div key={i} style={{ display: "flex", gap: 12, padding: "6px 0", borderTop: i ? "1px solid #edf0f4" : 0, fontSize: 13 }}><span style={{ ...small, minWidth: 100 }}>{ui.when(l.at)}</span><span>{l.text}</span></div>)}
          </div>
        )}
      </>}

      {tab === "nakup" && GROUPS.map((gr) => {
        const list = KINDS.filter((k) => GEAR_INFO[k].group === gr && GEAR_INFO[k].buy != null);
        if (!list.length) return null;
        return (
          <div key={gr} className="panel subpage-panel">
            <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>{gr}</h2></div></div>
            <div style={grid}>{list.map((k) => {
              const it = GEAR_INFO[k], price = it.buy ?? 0, full = tooMany(k), poor = price > cash;
              const have = gear.units.filter((u) => u.kind === k && !u.loan).length;
              return (
                <div key={k} style={{ ...box, display: "flex", flexDirection: "column" }}>
                  <strong style={{ fontSize: 14 }}>{it.icon} {it.name}</strong>
                  <div style={{ ...small, flex: 1, marginTop: 3 }}>{it.what}</div>
                  <div style={{ ...row, justifyContent: "space-between" }}>
                    <span><strong style={{ fontSize: 16 }}>{kc(price)}</strong> <span style={small}>· máme {have}</span></span>
                    <span style={{ display: "flex", gap: 6 }}>
                      {sure === k && <button className="speed-button" onClick={() => setSure("")}>Ne</button>}
                      <button className="start-button" disabled={full || poor} onClick={() => buy(k)}>{full ? "Už máme" : poor ? "Málo peněz" : sure === k ? "Ano, objednat" : "Koupit"}</button>
                    </span>
                  </div>
                </div>
              );
            })}</div>
          </div>
        );
      })}

      {tab === "pujcit" && (
        <div className="panel subpage-panel">
          <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Půjčit si</h2><p>Centrální sklad má všechno, ale platí se za den. Okolní prodejna půjčí zdarma, když to zrovna nepotřebuje.</p></div></div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: 10 }}>
            <label style={{ display: "grid", gap: 4, fontSize: 13 }}>Co potřebuješ
              <select style={field} value={kind} onChange={(e) => { const k = e.target.value as GearKind; setKind(k); setAsked(""); if (!GEAR_INFO[k].stores) setFrom(GEAR_CENTRAL); }}>
                {KINDS.filter((k) => GEAR_INFO[k].loan != null).map((k) => <option key={k} value={k}>{GEAR_INFO[k].name}</option>)}
              </select></label>
            <label style={{ display: "grid", gap: 4, fontSize: 13 }}>Odkud
              <select style={field} value={from} onChange={(e) => { setFrom(e.target.value); setAsked(""); }}>
                <option value={GEAR_CENTRAL}>{GEAR_CENTRAL} – {kc(info.loan ?? 0)} za den</option>
                {info.stores && ui.stores.map((s) => <option key={s.id} value={s.id}>{s.who} – zdarma</option>)}
              </select></label>
            <label style={{ display: "grid", gap: 4, fontSize: 13 }}>Na jak dlouho
              <select style={field} value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{daysText(n)}</option>)}
              </select></label>
          </div>
          <p style={{ ...small, margin: "12px 0 0" }}>{info.icon} {info.what}</p>
          <p style={{ fontSize: 13.5, color: "#344054", margin: "8px 0 0" }}>Přijede <strong>{ui.when(T)}</strong>, zpátky odjede ranním závozem <strong>{ui.when(ui.cal.open(T + lendDays * 24))}</strong>.</p>
          {ans && (
            <div style={{ marginTop: 12, display: "grid", gap: 6, maxWidth: 520 }}>
              <div style={{ justifySelf: "end", background: "#2463eb", color: "#fff", borderRadius: "14px 14px 4px 14px", padding: "8px 12px", fontSize: 13.5 }}>Ahoj, měli byste na půjčení: {info.name.toLowerCase()}? Potřebuju to na {daysText(days)}.</div>
              <div style={{ justifySelf: "start", background: "#f2f4f7", color: "#101828", borderRadius: "14px 14px 14px 4px", padding: "8px 12px", fontSize: 13.5 }}>
                <strong style={{ display: "block", fontSize: 12 }}>{store?.who}</strong>
                {!ans.ok ? ans.text : ans.days >= days ? "Jo, máme. Dám ti to na ranní závoz, vrať to pak stejně." : `Máme, ale můžu ti to dát jen na ${daysText(ans.days)}, pak to potřebujeme zpátky.`}
              </div>
            </div>
          )}
          <div style={{ ...row, marginTop: 14 }}>
            {tooMany(kind) ? <span style={small}>Tohle už máš půjčené nebo na cestě.</span>
              : central ? <button className="start-button" disabled={cost > cash} onClick={() => lend(kind, GEAR_CENTRAL, days, info.loan ?? 0)}>{cost > cash ? "Málo peněz" : `Půjčit za ${kc(cost)}`}</button>
              : !ans ? <button className="start-button" onClick={() => setAsked(ask)}>Zeptat se</button>
              : ans.ok ? <button className="start-button" onClick={() => lend(kind, from.replace("Prodejna ", ""), lendDays, 0)}>Beru na {daysText(lendDays)}</button>
              : <button className="speed-button" onClick={() => { setFrom(GEAR_CENTRAL); setAsked(""); }}>Vzít z centrálního skladu</button>}
          </div>
        </div>
      )}
    </div>
  );
}
const pillOf = (text: string, bg: string, color: string) => <span style={pill(bg, color)}>{text}</span>;
