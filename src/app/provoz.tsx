"use client";
/* Denní provoz: ranní a večerní práce, skladník, samostatný vedoucí směny, ovoce a zelenina, trezor a večerní uzávěrka.
 * Modul nemá vlastní simulaci – počítá ho hodinový krok v page.tsx ze stejných dat jako zbytek hry (zboží, směny, pokladny, mapa).
 * Ukládá se do provozu (klíč sms-ops-v1 → den), takže se mění vždy najednou s pokladnami a paletami. */
import { useState } from "react";

/* ---------- Typy ---------- */
export type DenWhen = "ráno" | "večer";
export type DenKey =
  | "kontrola" | "regaly" | "pekarna" | "oz" | "chlazeni" | "pokladny" | "sklad" | "akce"
  | "v-regaly" | "v-uklid" | "v-oz" | "v-pekarna" | "v-sklad" | "v-priprava" | "v-pokladny" | "v-zaver";
export type DenTaskState = "čeká" | "probíhá" | "hotovo" | "nesplněno";
export type DenTask = {
  id: string; day: number; when: DenWhen; key: DenKey; need: number; done: number; state: DenTaskState; // need / done = minuty práce
  who?: string; at?: string; note?: string; stuck?: string; // stuck = proč to stojí
};
export type LeadAct = { id: string; day: number; time: string; who: string; icon: string; text: string; prio: 1 | 2 | 3 };
export type SafeOp = {
  id: string; day: number; time: string; kind: "vklad" | "výběr" | "drobné" | "kontrola"; amount: number; who: string; note: string;
  till?: { name: string; expected: number; handed: number }; // vklad z pokladny: kolik mělo být a kolik se opravdu předalo
};
export type SafeState = { base: number; ops: SafeOp[]; auto?: boolean }; // base = součet starých operací, které už nejsou v historii
export type DrawerWait = { id: string; day: number; name: string; expected: number; handed: number }; // spočítaná zásuvka, která ještě není v trezoru
export type ClosingItem = { label: string; ok: boolean; note?: string };
export type Closing = { day: number; time: string; by: string; items: ClosingItem[]; expected: number; handed: number; stored: number; confirmed?: string };
export type OzRound = { day: number; h: number; who: string; filled: number; off: number; names: string[]; miss: string[] };
export type SklLog = { day: number; h: number; who: string; text: string };
export type DenState = {
  tasks: DenTask[]; pins: Partial<Record<DenKey, string>>; ready: Record<string, { score: number; miss: string[] }>;
  acts: LeadAct[]; safe: SafeState; wait: DrawerWait[]; closings: Closing[];
  order: number; prep: string[]; skl: SklLog[]; oz: OzRound[]; sent: string[]; // order = pořádek ve skladu 0–100, prep = zboží nachystané skladníkem
};

export const SAFE_FLOAT = 2000; // drobné do jedné pokladny
export const SAFE_TILLS = 3;
const SAFE_START = 12000;
export const SAFE_KEEP = 15000; // tolik v trezoru zůstává po odvodu do banky
export const SAFE_LIMIT = 800000; // pojistný limit
export const CASH_SHARE = 0.38; // kolik tržby zaplatí lidi hotově (zbytek karty a stravenky)
export const ORDER_BAD = 40;

export const newDen = (day: number): DenState => ({
  tasks: [], pins: {}, ready: {}, acts: [], wait: [], closings: [], order: 75, prep: [], skl: [], oz: [], sent: [],
  safe: { base: 0, auto: true, ops: [{ id: "start", day, time: "00:00", kind: "drobné", amount: SAFE_START, who: "Systém", note: "Počáteční stav – drobné na rozměnění" }] },
});
export const denOf = (o: { den?: DenState }, day: number): DenState => o.den ?? newDen(day);

/* ---------- Trezor ---------- */
export const safeBalance = (s: SafeState) => s.base + s.ops.reduce((n, x) => n + x.amount, 0);
// Stejná operace (stejné id) se nikdy nezapíše dvakrát – hotovost z jedné zásuvky jde do trezoru jen jednou.
export const safeAdd = (s: SafeState, op: SafeOp): SafeState => {
  if (s.ops.some((x) => x.id === op.id)) return s;
  const ops = [op, ...s.ops], old = ops.slice(400);
  return { ...s, ops: ops.slice(0, 400), base: s.base + old.reduce((n, x) => n + x.amount, 0) };
};
export const drawerId = (day: number, empId: string) => `vklad-${day}-${empId}`;
export const safeStore = (d: DenState, w: DrawerWait, day: number, time: string, who: string, stored = w.handed, note = ""): DenState => ({
  ...d,
  safe: safeAdd(d.safe, { id: w.id, day, time, kind: "vklad", amount: stored, who, note: note || `Zásuvka: ${w.name}`, till: { name: w.name, expected: w.expected, handed: w.handed } }),
  wait: d.wait.filter((x) => x.id !== w.id),
  closings: d.closings.map((c) => (c.day === w.day && d.wait.some((x) => x.id === w.id) ? { ...c, stored: c.stored + stored } : c)),
});

/* ---------- Úkoly dne ---------- */
type Info = { title: string; icon: string; cat: string; to: string[]; act: string };
export const DEN_INFO: Record<DenKey, Info> = {
  kontrola: { title: "Kontrola připravenosti prodejny", icon: "✓", cat: "Kontrola", to: ["dvere", "kasa", "oz", "regal", "mopro"], act: "Obchází prodejnu" },
  regaly: { title: "Doplnění regálů", icon: "▤", cat: "Zboží", to: ["skladregal", "regal"], act: "Doplňuje regály" },
  pekarna: { title: "Příprava pekárny", icon: "🥐", cat: "Pekárna", to: ["mrazak", "pec", "pecivo"], act: "Chystá pekárnu" },
  oz: { title: "Kontrola ovoce a zeleniny", icon: "🥕", cat: "Zboží", to: ["oz"], act: "Kontroluje ovoce a zeleninu" },
  chlazeni: { title: "Kontrola chladicích zařízení", icon: "❄", cat: "Technika", to: ["mopro", "maso", "mrazak", "chladbox"], act: "Měří chlazení" },
  pokladny: { title: "Příprava pokladen", icon: "₭", cat: "Pokladny", to: ["trezor", "kasa"], act: "Chystá pokladny" },
  sklad: { title: "Kontrola skladu", icon: "📦", cat: "Sklad", to: ["paleta", "skladregal", "chladbox"], act: "Srovnává sklad" },
  akce: { title: "Příprava akčního zboží", icon: "🏷", cat: "Zboží", to: ["skladregal", "akce"], act: "Chystá akci" },
  "v-regaly": { title: "Doplnění zboží před koncem provozu", icon: "▤", cat: "Zboží", to: ["skladregal", "regal"], act: "Doplňuje regály" },
  "v-uklid": { title: "Úklid prodejny a oddělení", icon: "🧹", cat: "Čistota", to: ["pucka", "regal", "vozik", "mopro"], act: "Uklízí prodejnu" },
  "v-oz": { title: "Večerní kontrola ovoce a zeleniny", icon: "🥕", cat: "Zboží", to: ["oz"], act: "Srovnává ovoce a zeleninu" },
  "v-pekarna": { title: "Úklid pekárny", icon: "🥐", cat: "Pekárna", to: ["pec", "pecivo"], act: "Uklízí pekárnu" },
  "v-sklad": { title: "Kontrola skladu", icon: "📦", cat: "Sklad", to: ["paleta", "skladregal"], act: "Srovnává sklad" },
  "v-priprava": { title: "Příprava prodejny na další den", icon: "🌙", cat: "Pekárna", to: ["mrazak", "pec", "akce"], act: "Chystá zítřek" },
  "v-pokladny": { title: "Kontrola pokladen a uzávěrka hotovosti", icon: "₭", cat: "Pokladny", to: ["kasa", "trezor"], act: "Počítá pokladny" },
  "v-zaver": { title: "Závěrečná kontrola prodejny", icon: "🔒", cat: "Kontrola", to: ["mopro", "regal", "skladregal", "dvere"], act: "Dělá závěrečnou kontrolu" },
};
// V jakém pořadí je vedoucí rozdává (nejdřív to, bez čeho se nedá otevřít / zavřít).
const DEN_ORDER: DenKey[] = ["pokladny", "pekarna", "oz", "chlazeni", "regaly", "akce", "sklad", "kontrola", "v-pekarna", "v-oz", "v-regaly", "v-uklid", "v-priprava", "v-sklad", "v-zaver"];

// Co je v prodejně právě teď – z toho vychází, kolik práce každý úkol dá.
export type DenSnap = {
  low: number; dirt: number; order: number; pallets: number; coolBroken: string[]; mess: number; ozLow: number; ozOld: number;
  promoWait: boolean; promoLow: number; promoTomorrow: boolean; left: DenKey[]; // left = co včera večer zůstalo
};
const mk = (day: number, when: DenWhen, key: DenKey, need: number, note?: string): DenTask => ({ id: `${day}-${key}`, day, when, key, need: Math.round(need), done: 0, state: "čeká", ...(note ? { note } : {}) });
const pcs = (n: number, a: string, b: string, c: string) => `${n} ${n === 1 ? a : n >= 2 && n <= 4 ? b : c}`;
export const makeMorning = (day: number, s: DenSnap): DenTask[] => {
  const left = (k: DenKey) => s.left.includes(k);
  const why = (...t: (string | false)[]) => t.filter(Boolean).join(", ") || undefined;
  return [
    mk(day, "ráno", "kontrola", 20 + s.dirt * 6 + (left("v-uklid") ? 15 : 0), why(left("v-uklid") && "večer se neuklidilo", s.dirt > 0 && !left("v-uklid") && `na úklid: ${s.dirt}`)),
    ...(s.low ? [mk(day, "ráno", "regaly", Math.min(180, 10 + s.low * 5), why(`prázdná místa: ${s.low}`, left("v-regaly") && "zbylo z večera"))] : []),
    mk(day, "ráno", "pekarna", 50 + s.mess * 5 + (left("v-priprava") ? 15 : 0) + (left("v-pekarna") ? 10 : 0), why(left("v-priprava") && "včera se nenachystal rozmraz", left("v-pekarna") && "pekárna zůstala neuklizená")),
    mk(day, "ráno", "oz", 25 + s.ozOld * 3 + s.ozLow * 2 + (left("v-oz") ? 8 : 0), why(s.ozOld > 0 && `končí ${pcs(s.ozOld, "druh", "druhy", "druhů")}`, s.ozLow > 0 && `doplnit: ${s.ozLow}`)),
    mk(day, "ráno", "chlazeni", 15 + s.coolBroken.length * 10, why(s.coolBroken.length > 0 && `nefunguje: ${s.coolBroken.join(", ")}`)),
    mk(day, "ráno", "pokladny", 25),
    mk(day, "ráno", "sklad", 25 + (100 - s.order) / 4 + (left("v-sklad") ? 8 : 0), why(s.pallets > 0 && `nerozvezené palety: ${s.pallets}`, s.order < ORDER_BAD && "ve skladu je nepořádek")),
    ...(s.promoWait || s.promoLow ? [mk(day, "ráno", "akce", 15 + s.promoLow * 4 + (s.promoWait ? 15 : 0), why(s.promoWait && "čeká nová akce", s.promoLow > 0 && `dochází akce: ${s.promoLow}`))] : []),
  ];
};
export const makeEvening = (day: number, s: DenSnap): DenTask[] => [
  ...(s.low ? [mk(day, "večer", "v-regaly", Math.min(140, 8 + s.low * 5), `prázdná místa: ${s.low}`)] : []),
  mk(day, "večer", "v-uklid", 45 + s.dirt * 10, s.dirt ? `na úklid: ${s.dirt}` : undefined),
  mk(day, "večer", "v-oz", 20 + s.ozOld * 2, s.ozOld ? `končí ${pcs(s.ozOld, "druh", "druhy", "druhů")}` : undefined),
  mk(day, "večer", "v-pekarna", 30 + s.mess * 6, s.mess ? `nepořádek: ${s.mess}×` : undefined),
  mk(day, "večer", "v-sklad", 20 + (100 - s.order) / 4, s.pallets ? `palety a aptzasy: ${s.pallets}` : undefined),
  mk(day, "večer", "v-priprava", 25 + (s.promoTomorrow ? 15 : 0), s.promoTomorrow ? "rozmraz, chleby a místo na akci" : "rozmraz a chleby na ráno"),
  mk(day, "večer", "v-pokladny", 20, "po zavíračce: spočítat zásuvky a uložit do trezoru"),
  mk(day, "večer", "v-zaver", 10),
];

export type DenWorker = { id: string; name: string; pos: string; from: number; mins: number; speed: number; fresh: boolean; baker: boolean; lead: boolean; cash: boolean };
// Jak se na úkol člověk hodí: 3 = jeho práce, 1 = zaskočí, 0 = nesmí / neumí.
const fit = (k: DenKey, w: DenWorker): number => {
  const fill = w.pos === "Krabicování / doplňování", brig = w.pos === "Brigádník" || w.pos === "Bez pozice", skl = w.pos === "Skladník", att = w.pos === "Attendant";
  switch (k) {
    case "kontrola": case "v-zaver": return w.lead ? 3 : att ? 1 : 0;
    case "regaly": case "v-regaly": return fill || brig ? 3 : att || skl ? 1 : 0;
    case "pekarna": return w.pos === "Pekař" ? 3 : w.baker ? 2 : 0;
    case "v-pekarna": return w.pos === "Pekař" ? 3 : w.baker ? 2 : 1;
    case "oz": return w.fresh ? 3 : 0;
    case "v-oz": return w.fresh ? 3 : 1;
    case "chlazeni": return w.lead ? 3 : att ? 2 : 1;
    case "pokladny": return w.pos === "Hlavní pokladní" ? 3 : w.cash ? 2 : w.lead ? 1 : 0;
    case "sklad": case "v-sklad": return skl ? 3 : fill ? 2 : brig ? 1 : 0;
    case "akce": return fill || att ? 3 : brig || skl ? 2 : 0;
    case "v-uklid": return att || brig ? 3 : fill || w.pos === "Pekař" ? 2 : 1;
    case "v-priprava": return w.pos === "Pekař" ? 3 : fill ? 2 : 1;
    default: return 0;
  }
};
const STUCK: Partial<Record<DenKey, string>> = {
  oz: "na směně nikdo nemá čerstvost (❦)", pekarna: "na směně není pekař", kontrola: "na směně není vedoucí", "v-zaver": "na směně není vedoucí", pokladny: "není tu nikdo na pokladnu",
};
export type DenWorkDone = { key: DenKey; id: string; mins: number };
// Hodina práce: vedoucí rozdá úkoly podle důležitosti a schopností. Koho sis k úkolu vybral ty, má přednost.
export function denWork(all: DenTask[], day: number, workers: DenWorker[], pins: DenState["pins"], o: { lead: boolean; last: boolean; final: boolean }): { tasks: DenTask[]; work: DenWorkDone[]; finished: DenTask[]; moved: { key: DenKey; id: string }[] } {
  const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(Math.floor(m) % 60).padStart(2, "0")}`;
  const left = new Map(workers.map((w) => [w.id, w.mins])), work: DenWorkDone[] = [], finished: DenTask[] = [], moved: { key: DenKey; id: string }[] = [];
  const patch = new Map<string, DenTask>(), taken = new Set<string>();
  const rank = (k: DenKey, w: DenWorker) => (pins[k] === w.id ? 10 : 0) + fit(k, w) + (left.get(w.id) ?? 0) / 200 + w.speed / 10;
  const canDo = (k: DenKey, w: DenWorker) => fit(k, w) > 0 || (pins[k] === w.id && !STUCK[k]);
  const list = all.filter((x) => x.day === day && (x.state === "čeká" || x.state === "probíhá") && x.key !== "v-pokladny").sort((a, b) => DEN_ORDER.indexOf(a.key) - DEN_ORDER.indexOf(b.key));
  list.forEach((x) => {
    const able = workers.filter((w) => canDo(x.key, w)).sort((a, b) => rank(x.key, b) - rank(x.key, a));
    if (!able.length) { patch.set(x.id, { ...x, stuck: STUCK[x.key] ?? "nikdo volný", who: undefined }); return; }
    // Celková kontrola prodejny se dělá až nakonec: ráno před otevřením, večer po zavíračce.
    if ((x.key === "v-zaver" && !o.final) || (x.key === "kontrola" && !o.last)) { patch.set(x.id, { ...x, who: able[0].id, stuck: undefined }); return; }
    let done = x.done, end = 0, first: string | undefined;
    for (const w of able) {
      const m = left.get(w.id) ?? 0;
      if (m < 3 || done >= x.need) continue;
      const v = w.speed * (fit(x.key, w) <= 1 ? 0.75 : 1) * (o.lead ? 1 : 0.8); // bez vedoucího se práce rozdává hůř
      const use = Math.min(m, (x.need - done) / v);
      left.set(w.id, m - use); done += use * v;
      end = Math.max(end, w.from + w.mins - (m - use));
      work.push({ key: x.key, id: w.id, mins: use * v });
      if (!first) first = w.id; else moved.push({ key: x.key, id: w.id });
    }
    const ok = done >= x.need - 0.5;
    const nx: DenTask = { ...x, done: Math.min(x.need, Math.round(done)), state: ok ? "hotovo" : first || x.done ? "probíhá" : "čeká", who: first ?? x.who, stuck: undefined, ...(ok ? { at: clock(end) } : {}) };
    patch.set(x.id, nx);
    if (ok) finished.push(nx);
  });
  // Kdo si vezme, co zbylo (každý jen jednu věc) – podle toho se lidi pohybují na mapě.
  list.forEach((x) => {
    const c = patch.get(x.id) ?? x;
    if (c.state === "hotovo" || c.stuck) return;
    const w = workers.filter((y) => canDo(x.key, y) && !taken.has(y.id)).sort((a, b) => rank(x.key, b) - rank(x.key, a))[0];
    if (w) taken.add(w.id);
    patch.set(x.id, { ...c, who: w?.id ?? c.who });
  });
  return { tasks: patch.size ? all.map((x) => patch.get(x.id) ?? x) : all, work, finished, moved };
}
export const denOpen = (x: DenTask) => x.state === "čeká" || x.state === "probíhá";

/* ---------- Vzhled ---------- */
const S = {
  row: { display: "grid", gap: 10, alignItems: "center", padding: "9px 10px", borderTop: "1px solid #edf0f4", fontSize: 13 } as const,
  head: { display: "grid", gap: 10, padding: "8px 10px", background: "#f8fafc", fontSize: 11, fontWeight: 700, letterSpacing: ".4px", color: "#5b6676" } as const,
  small: { fontSize: 12, color: "#5b6676" } as const,
  scroll: { overflowX: "auto" } as const,
};
const TONE: Record<DenTaskState, [string, string]> = { "hotovo": ["#e8f7ed", "#16743a"], "probíhá": ["#e8efff", "#003e85"], "čeká": ["#f2f4f7", "#475467"], "nesplněno": ["#feeceb", "#b42318"] };
const Pill = ({ s, text }: { s: DenTaskState; text?: string }) => <span style={{ background: TONE[s][0], color: TONE[s][1], borderRadius: 20, padding: "2px 9px", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>{text ?? s}</span>;

/* ---------- Úkoly → Ranní a večerní provoz ---------- */
export function DenPanel({ den, day, hour, dateOf, people, auto, onAuto, onPin }: {
  den: DenState; day: number; hour: number; dateOf: (d: number) => string;
  people: { id: string; name: string; duty: boolean }[]; auto: boolean; onAuto: (v: boolean) => void; onPin: (key: DenKey, id: string) => void;
}) {
  const [tab, setTab] = useState<DenWhen | null>(null);
  const [more, setMore] = useState(false);
  const when: DenWhen = tab ?? (hour >= 14 ? "večer" : "ráno");
  const nm = (id?: string) => people.find((p) => p.id === id)?.name ?? "";
  const list = den.tasks.filter((x) => x.day === day && x.when === when);
  const done = list.filter((x) => x.state === "hotovo").length;
  const seven = Object.entries(den.ready).map(([d, r]) => ({ d: Number(d), ...r })).sort((a, b) => a.d - b.d).slice(-7);
  const acts = den.acts.slice(0, more ? 40 : 6);
  const opts = [...people].sort((a, b) => Number(b.duty) - Number(a.duty) || a.name.localeCompare(b.name, "cs"));
  const grid = { gridTemplateColumns: "minmax(210px, 2fr) 110px minmax(120px, 1.2fr) minmax(170px, 1.2fr)" };
  const keys = Object.keys(DEN_INFO).filter((k) => (when === "večer") === k.startsWith("v-")) as DenKey[];
  const pinSel = (k: DenKey) => k === "v-pokladny" ? <span style={S.small}>vedoucí zavírací směny</span> : (
    <select aria-label={`Kdo dělá: ${DEN_INFO[k].title}`} value={den.pins[k] ?? ""} onChange={(e) => onPin(k, e.target.value)} style={{ width: "100%", minHeight: 32, border: "1px solid #d0d5dd", borderRadius: 7, background: "#fff", font: "inherit", fontSize: 13, padding: "0 6px" }}>
      <option value="">Rozdá vedoucí</option>
      {opts.map((p) => <option key={p.id} value={p.id}>{p.name}{p.duty ? " · na směně" : ""}</option>)}
    </select>
  );
  return (
    <>
      <div className="panel subpage-panel">
        <div className="panel-heading" style={{ flexWrap: "wrap", gap: 10 }}>
          <div><h2>Ranní a večerní provoz</h2><p>Úkoly vznikají samy podle toho, jak prodejna právě vypadá. Vedoucí je rozdá lidem na směně, nebo k nim někoho natrvalo vybereš ty.</p></div>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, fontWeight: 600 }}><input type="checkbox" checked={auto} onChange={(e) => onAuto(e.target.checked)} />Vedoucí řídí směnu sám</label>
        </div>
        <div role="group" aria-label="Část dne" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
          {(["ráno", "večer"] as DenWhen[]).map((w) => <button key={w} aria-pressed={when === w} className={when === w ? "start-button" : "skip-button"} style={{ minHeight: 34 }} onClick={() => setTab(w)}>{w === "ráno" ? "Ráno do 7:00" : "Večer po zavíračce"}</button>)}
          {list.length > 0 && <strong style={{ fontSize: 13, color: done === list.length ? "#16743a" : "#344054" }}>Hotovo {done} z {list.length}</strong>}
        </div>
        {!list.length && <p style={{ ...S.small, margin: "0 0 10px" }}>{!auto ? "Vypnuto – úkoly se teď nevytváří." : when === "ráno" ? "Dnešní ranní úkoly nevznikly. Další vzniknou zítra, jak přijde ranní směna." : "Večerní úkoly vzniknou hodinu před zavíračkou. Lidi si k nim můžeš vybrat už teď."}</p>}
        <div style={S.scroll}><div style={{ minWidth: 640 }}>
          <div style={{ ...S.head, ...grid }}><span>ÚKOL</span><span>STAV</span><span>DĚLÁ</span><span>VŽDY DĚLÁ (KDYŽ JE NA SMĚNĚ)</span></div>
          {keys.filter((k) => !list.length || list.some((x) => x.key === k)).map((k) => {
            const x = list.find((y) => y.key === k), I = DEN_INFO[k];
            return (
              <div key={k} style={{ ...S.row, ...grid }}>
                <span><strong>{I.icon} {I.title}</strong>{(x?.stuck || x?.note) && <span style={{ display: "block", fontSize: 12, color: x.stuck ? "#b42318" : "#5b6676" }}>{x.stuck ?? x.note}</span>}
                  {x?.state === "probíhá" && <span style={{ display: "block", height: 5, borderRadius: 4, background: "#e4e7ec", marginTop: 5 }}><i style={{ display: "block", height: 5, borderRadius: 4, background: "#0050aa", width: `${Math.round((100 * x.done) / Math.max(1, x.need))}%` }} /></span>}</span>
                <span>{x ? <Pill s={x.state} text={x.state === "hotovo" && x.at ? `hotovo ${x.at}` : undefined} /> : "–"}</span>
                <span>{x ? nm(x.who) || "–" : "–"}</span>
                {pinSel(k)}
              </div>
            );
          })}
        </div></div>
        {seven.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12, alignItems: "center" }}>
          <span style={S.small}>Připraveno při otevření:</span>
          {seven.map((r) => <span key={r.d} title={r.miss.length ? `Nestihlo se: ${r.miss.join(", ")}` : "Všechno připravené"} style={{ fontSize: 12, fontWeight: 700, padding: "3px 9px", borderRadius: 20, background: r.score >= 0.99 ? "#e8f7ed" : r.score >= 0.7 ? "#fff4e0" : "#feeceb", color: r.score >= 0.99 ? "#16743a" : r.score >= 0.7 ? "#a15c07" : "#b42318" }}>{dateOf(r.d)} {Math.round(r.score * 100)} %</span>)}
        </div>}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0 16px", alignItems: "flex-start" }}>
        <div className="panel subpage-panel" style={{ flex: "2 1 420px", minWidth: 0 }}>
          <div className="panel-heading"><div><h2>Co vedoucí sám rozhodl</h2><p>Nejdřív fronty u pokladen, pak prázdné regály, nakonec zbytek práce.</p></div></div>
          {!acts.length && <div className="empty-employees">Zatím nic. Zápisy přibývají každou hodinu, kdy je na směně vedoucí.</div>}
          {acts.map((a) => (
            <div key={a.id} style={{ ...S.row, gridTemplateColumns: "26px minmax(0, 1fr) auto" }}>
              <span aria-hidden="true">{a.icon}</span>
              <span>{a.text}<span style={{ display: "block", ...S.small }}>{a.who}</span></span>
              <span style={{ ...S.small, whiteSpace: "nowrap" }}>{a.day === day ? "" : `${dateOf(a.day)} `}{a.time}</span>
            </div>
          ))}
          {den.acts.length > 6 && <button className="skip-button" style={{ marginTop: 10 }} onClick={() => setMore(!more)}>{more ? "Zobrazit méně" : `Zobrazit víc (${Math.min(40, den.acts.length)})`}</button>}
        </div>
        <div style={{ flex: "1 1 300px", minWidth: 0 }}>
          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2>Sklad</h2><p>Skladníka zapíšeš v Plánu směn jako pozici. Bez něj sklad srovnávají lidé z doplňování.</p></div></div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}><span>Pořádek ve skladu</span><strong style={{ color: den.order < ORDER_BAD ? "#b42318" : den.order < 70 ? "#a15c07" : "#16743a" }}>{Math.round(den.order)} %</strong></div>
            <div style={{ height: 8, borderRadius: 5, background: "#e4e7ec", margin: "6px 0 8px" }}><i style={{ display: "block", height: 8, borderRadius: 5, width: `${den.order}%`, background: den.order < ORDER_BAD ? "#d92d20" : den.order < 70 ? "#dc8a07" : "#16a34a" }} /></div>
            <p style={{ ...S.small, margin: 0 }}>Nachystáno k doplnění: <strong>{den.prep.length}</strong> druhů (doplní se o třetinu rychleji)</p>
            {den.order < ORDER_BAD && <p style={{ margin: "6px 0 0", fontSize: 13, color: "#b42318", fontWeight: 600 }}>V nepořádku se zboží hledá déle a doplňuje se pomaleji.</p>}
            {den.skl.slice(0, 4).map((x, i) => <div key={i} style={{ borderTop: "1px solid #edf0f4", marginTop: 8, paddingTop: 7, fontSize: 13 }}>{x.text}<span style={{ display: "block", ...S.small }}>{x.who} · {x.day === day ? "" : `${dateOf(x.day)} `}{x.h}:00</span></div>)}
          </div>
          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2>Ovoce a zelenina</h2><p>Obchůzky dělá přes den člověk s čerstvostí (❦).</p></div></div>
            {!den.oz.length && <div className="empty-employees">Zatím žádná obchůzka.</div>}
            {den.oz.slice(0, 4).map((x, i) => <div key={i} style={{ borderTop: i ? "1px solid #edf0f4" : 0, padding: "7px 0", fontSize: 13 }}>
              {x.filled ? `Doplněno: ${x.names.join(", ")}` : "Plné, doplňovat nebylo co"}{x.off ? ` · vyřazeno ${x.off} ks` : ""}
              {x.miss.length > 0 && <span style={{ display: "block", color: "#b42318" }}>Není ve skladu: {x.miss.join(", ")}</span>}
              <span style={{ display: "block", ...S.small }}>{x.who} · {x.day === day ? "" : `${dateOf(x.day)} `}{x.h}:00</span></div>)}
          </div>
        </div>
      </div>
    </>
  );
}

/* ---------- Finance → Trezor a uzávěrky ---------- */
export type SafeMove = "banka" | "drobne" | "vydaj";
export function SafePage({ den, day, dateOf, money, cash, onStore, onMove, onAuto, onConfirm }: {
  den: DenState; day: number; dateOf: (d: number) => string; money: (n: number) => string; cash: number;
  onStore: (ids: string[]) => void; onMove: (k: SafeMove, amount: number, note: string) => string | null; onAuto: (v: boolean) => void; onConfirm: (day: number) => void;
}) {
  const bal = safeBalance(den.safe);
  const [kind, setKind] = useState<SafeMove>("banka"), [amount, setAmount] = useState(""), [note, setNote] = useState(""), [err, setErr] = useState("");
  const [n, setN] = useState(15), [open, setOpen] = useState<number | null>(den.closings[0]?.day ?? null);
  const tone = (v: number) => (v < 0 ? "#b42318" : v > 0 ? "#a15c07" : "#16743a");
  const diff = (v: number) => (v === 0 ? "sedí" : `${v > 0 ? "+" : "−"} ${money(Math.abs(v))}`);
  const field = { minHeight: 38, border: "1px solid #d0d5dd", borderRadius: 8, padding: "0 10px", font: "inherit", fontSize: 14, background: "#fff", width: "100%", boxSizing: "border-box" } as const;
  const grid = { gridTemplateColumns: "110px 80px minmax(160px, 1.6fr) 110px 110px 110px minmax(120px, 1fr)" };
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0 16px", alignItems: "stretch" }}>
        <div className="panel subpage-panel" style={{ flex: "1 1 320px", minWidth: 0 }}>
          <div className="panel-heading"><div><h2>Hotovost v trezoru</h2></div></div>
          <strong style={{ display: "block", fontSize: 32, color: bal > SAFE_LIMIT ? "#b42318" : "#101828" }}>{money(bal)}</strong>
          {bal > SAFE_LIMIT && <p style={{ margin: "4px 0", color: "#b42318", fontWeight: 600, fontSize: 13 }}>Nad pojistným limitem {money(SAFE_LIMIT)} – odvez peníze do banky.</p>}
          <p style={{ ...S.small, margin: "6px 0 12px" }}>Peníze prodejny celkem jsou {money(cash)}. Hotovost v trezoru je jejich část, podruhé se nikam nepřičítá.</p>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}><input type="checkbox" checked={den.safe.auto !== false} onChange={(e) => onAuto(e.target.checked)} />Odvod do banky dělá vedoucí sám (Po, St, Pá v 10:00, v trezoru nechá {money(SAFE_KEEP)})</label>
        </div>
        <form className="panel subpage-panel" style={{ flex: "1 1 320px", minWidth: 0, display: "grid", gap: 10, alignContent: "start" }} onSubmit={(e) => {
          e.preventDefault();
          const v = Math.round(Number(amount.replace(/\s/g, "").replace(",", ".")));
          if (!Number.isFinite(v) || v <= 0) return setErr("Napiš částku větší než 0.");
          const r = onMove(kind, v, note.trim());
          setErr(r ?? ""); if (!r) { setAmount(""); setNote(""); }
        }}>
          <div className="panel-heading" style={{ marginBottom: 0 }}><div><h2>Výběr a doplnění</h2></div></div>
          <select aria-label="Druh operace" style={field} value={kind} onChange={(e) => setKind(e.target.value as SafeMove)}><option value="banka">Odvod do banky</option><option value="vydaj">Provozní výdaj v hotovosti</option><option value="drobne">Doplnit drobné z banky</option></select>
          <input aria-label="Částka v Kč" style={field} inputMode="numeric" placeholder="Částka v Kč" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <input aria-label="Poznámka" style={field} placeholder={kind === "vydaj" ? "Za co (třeba posypová sůl)" : "Poznámka"} value={note} onChange={(e) => setNote(e.target.value)} />
          {err && <span role="alert" style={{ color: "#b42318", fontSize: 13, fontWeight: 600 }}>{err}</span>}
          <button className="start-button" type="submit">Zapsat</button>
          <span style={S.small}>{kind === "vydaj" ? "Výdaj se odečte z peněz prodejny a zapíše do financí." : "Peníze se jen přesunou mezi trezorem a účtem."}</span>
        </form>
      </div>

      {den.wait.length > 0 && <div className="panel subpage-panel" style={{ background: "#fff7ed", borderColor: "#fdba74" }}>
        <div className="panel-heading" style={{ flexWrap: "wrap", gap: 10 }}><div><h2>Zásuvky čekají na uložení</h2><p>Jsou spočítané, ale do trezoru je večer nikdo neuložil. Ráno v 8:00 to udělá vedoucí, nebo je ulož hned.</p></div><button className="start-button" onClick={() => onStore(den.wait.map((x) => x.id))}>Uložit všechny</button></div>
        {den.wait.map((x) => <div key={x.id} style={{ ...S.row, gridTemplateColumns: "minmax(0, 1fr) auto auto" }}><span><strong>{x.name}</strong> · {dateOf(x.day)}</span><strong>{money(x.handed)}</strong><button className="skip-button" style={{ minHeight: 32 }} onClick={() => onStore([x.id])}>Uložit</button></div>)}
      </div>}

      <div className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Večerní uzávěrky</h2><p>Závěrečná kontrola, spočítané pokladny a hotovost v trezoru. Co zůstalo otevřené, přejde do ranních úkolů.</p></div></div>
        {!den.closings.length && <div className="empty-employees">První uzávěrka proběhne dnes po zavíračce.</div>}
        {den.closings.slice(0, 30).map((c) => {
          const bad = c.items.filter((x) => !x.ok), on = open === c.day, d = c.handed - c.expected, s = c.stored - c.handed;
          return (
            <div key={c.day} style={{ borderTop: "1px solid #edf0f4" }}>
              <button aria-expanded={on} onClick={() => setOpen(on ? null : c.day)} style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", width: "100%", textAlign: "left", padding: "11px 8px", border: 0, background: on ? "#f8fafc" : "#fff", font: "inherit", fontSize: 13, cursor: "pointer", alignItems: "center" }}>
                <strong style={{ flex: "1 1 180px", fontSize: 14 }}>{dateOf(c.day)} · {c.time}<span style={{ display: "block", fontWeight: 400, ...S.small }}>{c.confirmed ? `potvrdil(a) ${c.confirmed}` : "nikdo ji nepotvrdil"}</span></strong>
                <span>Do trezoru <strong>{money(c.stored)}</strong></span>
                <strong style={{ color: tone(d) }}>{d === 0 ? "pokladny sedí" : diff(d)}</strong>
                <strong style={{ color: bad.length ? "#b42318" : "#16743a" }}>{bad.length ? `otevřené věci: ${bad.length}` : "✓ vše hotové"}</strong>
              </button>
              {on && <div style={{ padding: "4px 8px 14px" }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{c.items.map((x) => <span key={x.label} style={{ fontSize: 12, fontWeight: 600, padding: "3px 9px", borderRadius: 20, background: x.ok ? "#e8f7ed" : "#feeceb", color: x.ok ? "#16743a" : "#b42318" }}>{x.ok ? "✓" : "✕"} {x.label}</span>)}</div>
                {bad.length > 0 && <ul style={{ margin: "10px 0 0", paddingLeft: 20, fontSize: 13 }}>{bad.map((x) => <li key={x.label}>{x.note ?? x.label}</li>)}</ul>}
                <p style={{ fontSize: 13, margin: "10px 0 0" }}>Mělo být {money(c.expected)} · předáno {money(c.handed)} · v trezoru {money(c.stored)}{s !== 0 && c.stored > 0 ? <strong style={{ color: "#b42318" }}> · mezi předáním a uložením rozdíl {diff(s)}</strong> : null}</p>
                {!c.confirmed && <button className="start-button" style={{ marginTop: 10 }} onClick={() => onConfirm(c.day)}>Potvrdit uzávěrku</button>}
              </div>}
            </div>
          );
        })}
      </div>

      <div className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Historie trezoru</h2><p>Do trezoru se připisuje částka, která se opravdu předala. Rozdíl proti pokladně zůstává vidět.</p></div></div>
        <div style={S.scroll}><div style={{ minWidth: 820 }}>
          <div style={{ ...S.head, ...grid }}><span>DEN</span><span>ČAS</span><span>OPERACE</span><span>MĚLO BÝT</span><span>PŘEDÁNO</span><span>TREZOR</span><span>KDO</span></div>
          {den.safe.ops.slice(0, n).map((x) => (
            <div key={x.id} style={{ ...S.row, ...grid }}>
              <span>{x.day === day ? "dnes" : dateOf(x.day)}</span><span>{x.time}</span><span>{x.note}</span>
              <span>{x.till ? money(x.till.expected) : "–"}</span>
              <span>{x.till ? <>{money(x.till.handed)}{x.till.handed !== x.till.expected && <strong style={{ display: "block", fontSize: 12, color: tone(x.till.handed - x.till.expected) }}>{diff(x.till.handed - x.till.expected)}</strong>}</> : "–"}</span>
              <strong style={{ color: x.amount < 0 ? "#b42318" : "#16743a" }}>{x.amount < 0 ? "−" : "+"} {money(Math.abs(x.amount))}{x.till && x.till.handed !== x.amount && <span style={{ display: "block", fontSize: 12, color: "#b42318" }}>nesouhlasí</span>}</strong>
              <span>{x.who}</span>
            </div>
          ))}
        </div></div>
        {den.safe.ops.length > n && <button className="skip-button" style={{ marginTop: 10 }} onClick={() => setN(n + 40)}>Zobrazit starší</button>}
      </div>
    </>
  );
}
