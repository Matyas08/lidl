"use client";
/* Oblast: práce zástupce oblastního manažera. Kontroly okolních prodejen a zastupování Tomáše.
 * Vlastní prodejna hráči zůstává – tady se nemění nic z jejích dat. */
import { useState } from "react";

type Sev = 0 | 1 | 2; // v pořádku / drobnost / závada
type Find = { area: string; text: string; sev: Sev; my?: Sev };
type Visit = { id: string; store: string; at: number; ahead: boolean; state: "Naplánováno" | "Probíhá" | "Náprava" | "Hotovo" | "Propadlo"; finds: Find[]; due?: number; acc?: number; xp?: number; tone?: Tone; fixed?: number };
type Tone = "pochvala" | "naprava" | "znovu";
type Cover = { id: string; from: number; to: number; why: string; state: "Nabídka" | "Přijato" | "Probíhá" | "Hotovo" | "Odmítnuto"; good: number; bad: number };
type OCase = { id: string; k: string; store: string; at: number; due: number; pick?: number; late?: boolean };
export type Obl = { q: Record<string, number>; visits: Visit[]; covers: Cover[]; cases: OCase[]; last?: number; ask?: number; drift?: number };
export const EMPTY_OBL: Obl = { q: {}, visits: [], covers: [], cases: [] };
export const isObl = (x: unknown): boolean => { const o = x as Obl | null; return !!o && typeof o === "object" && !!o.q && [o.visits, o.covers, o.cases].every(Array.isArray); };
export type OblCtx = {
  day: number; hour: number; absHour: number; stores: string[]; km: (s: string) => number; mgr: (s: string) => string; dateOf: (d: number) => string; dayName: (d: number) => string;
  closed: (d: number) => boolean; mine: string; deputy: string; row: (s: string) => { plneni: number; wo: number; wait: number; sick: number } | undefined;
};
export type OblNews = { text: string; from: "tomas" | "event"; tone: "green" | "gold" | "red"; title: string; xp?: number };

const uid = () => crypto.randomUUID();
const short = (s: string) => s.replace("Prodejna ", "");
const START_Q: Record<string, number> = { Srubec: 78, "Trhové Sviny": 62, Vodňany: 70, "Týn nad Vltavou": 74, Písek: 80, Vimperk: 58 };
const qOf = (s: Obl, store: string) => s.q[store] ?? START_Q[short(store)] ?? 76;
const cap = (n: number) => Math.max(20, Math.min(98, Math.round(n)));
const pick = <T,>(l: T[]): T => l[Math.floor(Math.random() * l.length)];

const AREAS: { name: string; ok: string[]; low: string[]; bad: string[] }[] = [
  { name: "Vstup a ovoce a zelenina", ok: ["Bedny jsou plné, čisté a srovnané, vážní cenovky sedí.", "Banány čerstvé, saláty orosené, na zemi čisto."], low: ["U rajčat chybí jedna cenovka.", "Dvě prázdné přepravky od jablek stojí v uličce."], bad: ["V bedně s hroznovým vínem je plíseň a zákazníci z ní berou.", "U vchodu je rozlitá voda, nikde výstražná cedule."] },
  { name: "Pekárna", ok: ["Pečivo voní, kleště na místě, drobky uklizené.", "Pečou podle plánu, na regálu je plno."], low: ["Na zemi u pece jsou drobky.", "Kleště na koblihy leží mimo stojánek."], bad: ["Ve vitríně jsou bagety ze včerejška za plnou cenu.", "Pekař sahá na pečivo bez rukavic."] },
  { name: "Chlazené zboží", ok: ["Teploměr ukazuje 4 °C a deník teplot je vyplněný.", "Jogurty jsou srovnané podle data."], low: ["Novější jogurty stojí před staršími.", "Večerní teplota ze včerejška je dopsaná až ráno."], bad: ["Teploměr v chlazení ukazuje 11 °C a nikdo o tom neví.", "V regálu je šest prošlých smetan."] },
  { name: "Maso a uzeniny", ok: ["Všechno má datum aspoň dva dny dopředu.", "Zboží s krátkým datem je zlevněné."], low: ["Jeden balíček kuřete je přehozený k vepřovému.", "Slevová samolepka se odlepuje."], bad: ["Mleté maso má včerejší datum.", "Pult je zakrvácený od protrženého obalu."] },
  { name: "Trvanlivé regály", ok: ["Regály plné a srovnané dopředu.", "Ceny na regálu sedí s pokladnou."], low: ["Čtyři druhy sušenek nejsou srovnané dopředu.", "Na čele regálu chybí jeden kus akčního zboží."], bad: ["Celý metr regálu s nápoji je prázdný, a palety stojí ve skladu.", "Na pokladně vychází olej o 20 Kč dráž než na cenovce."] },
  { name: "Pokladny", ok: ["Tři pokladny otevřené, u každé dva lidi.", "Samoobsluha jede, zaměstnanec stojí poblíž."], low: ["Jedna samoobslužná pokladna čeká na papír.", "U pokladny chybí sáčky."], bad: ["Fronta má čtrnáct lidí a otevřená je jedna pokladna.", "Pokladní odešla a nechala pokladnu odemčenou."] },
  { name: "Sklad a zázemí", ok: ["Palety srovnané, únikový východ volný.", "Úklidový plán podepsaný za celý týden."], low: ["Lis na karton je plný.", "Na nástěnce visí rozpis z minulého týdne."], bad: ["Únikový východ je zastavěný paletami.", "Čisticí prostředky stojí na paletě s potravinami."] },
];
const SEV: { t: string; c: string }[] = [{ t: "V pořádku", c: "ok" }, { t: "Drobnost", c: "low" }, { t: "Závada", c: "bad" }];

// Co řeší manažeři prodejen, když Tomáš není. q = co to udělá s prodejnou, xp = jak dobré to bylo rozhodnutí.
const CASES: Record<string, { title: string; text: string; opts: { t: string; q: number; xp: number; r: string }[] }> = {
  lide: { title: "Chybí mu lidi na zítřek", text: "Onemocněli mi tři lidi a na zítřejší odpolední nemám pokladní. Můžu si někoho půjčit?", opts: [
    { t: "Domluvím mu výpomoc ze sousední prodejny", q: 4, xp: 10, r: "Přišly dvě pokladní a směna proběhla v klidu." }, { t: "Ať zavře v 18:00", q: -6, xp: -6, r: "Zákazníci stáli před zavřenými dveřmi a psali stížnosti." }, { t: "Ať si poradí sám", q: -3, xp: -3, r: "Manažer seděl na pokladně celý večer, regály zůstaly prázdné." }] },
  chlad: { title: "Přestalo chladit", text: "Nejde mi chladicí regál s mléčnými výrobky a servis slibuje až zítra ráno. Co s tím zbožím?", opts: [
    { t: "Hned přesunout do skladové lednice a měřit teplotu", q: 3, xp: 12, r: "Zachránilo se skoro všechno, odepsali jen pár kusů." }, { t: "Všechno zlevnit o 50 % a doprodat", q: -8, xp: -10, r: "Zboží bylo teplé celé hodiny. Prodávat se nemělo, přišla stížnost na hygienu." }, { t: "Počkat na servis", q: -10, xp: -12, r: "Ráno šlo do odpisu všechno." }] },
  pridani: { title: "Žádost o přidání", text: "Moje nejlepší vedoucí má nabídku od konkurence. Chci jí dát 3 000 Kč měsíčně navíc, schválíš to?", opts: [
    { t: "Schválit a domluvit s ní plán rozvoje", q: 4, xp: 8, r: "Zůstala a začala zaučovat nového zástupce." }, { t: "Nabídnout polovinu a vrátit se k tomu s Tomášem", q: 1, xp: 6, r: "Vzala to jako dobrou vůli a počkala na Tomáše." }, { t: "Zamítnout", q: -7, xp: -5, r: "Za týden podala výpověď." }] },
  stiznost: { title: "Zákazník chce mluvit s vedením oblasti", text: "Paní uklouzla na mokré podlaze a chce to řešit s někým nade mnou. Je hodně naštvaná.", opts: [
    { t: "Zavolat jí, omluvit se a nechat sepsat záznam o úrazu", q: 3, xp: 12, r: "Uklidnila se a ocenila, že se někdo ozval hned." }, { t: "Poslat jí poukázku na 500 Kč", q: 0, xp: 1, r: "Poukázku vzala, ale záznam chybí a pojišťovna se ptá." }, { t: "Ať napíše na centrálu", q: -4, xp: -8, r: "Napsala, a taky do místních novin." }] },
  objednavka: { title: "Přehnaná objednávka", text: "Omylem jsem objednal desetkrát víc jogurtů. Zítra přijedou tři palety. Zruším to ještě?", opts: [
    { t: "Volat na sklad a rozdělit je mezi prodejny v oblasti", q: 3, xp: 12, r: "Každá prodejna vzala kousek a nic se nevyhodilo." }, { t: "Nechat přijet a udělat velkou akci", q: -2, xp: 0, r: "Půlka se prodala, půlka šla do odpisu." }, { t: "Odmítnout závoz na rampě", q: -4, xp: -6, r: "Sklad naúčtoval dopravu tam i zpátky." }] },
  kradez: { title: "Podezření na krádež", text: "Myslím, že mi jeden kluk bere zboží ze skladu. Viděla ho kolegyně. Mám ho hned vyhodit?", opts: [
    { t: "Nejdřív záznam z kamer a rozhovor za přítomnosti svědka", q: 3, xp: 12, r: "Kamery ukázaly, že zboží vracel do skladu. Šlo o omyl." }, { t: "Hned ukončit poměr", q: -8, xp: -12, r: "Ukázalo se, že nic nevzal, a teď se soudí." }, { t: "Nechat to být", q: -4, xp: -5, r: "Zboží mizelo dál a tým znejistěl." }] },
  hygiena: { title: "Přišla hygiena", text: "Stojí mi tu kontrola z hygieny a chce deník teplot. Tři dny v něm chybí. Co mám říct?", opts: [
    { t: "Pravdu a hned ukázat, jak to napraví", q: 2, xp: 10, r: "Dostali napomenutí bez pokuty." }, { t: "Ať teploty rychle dopíše", q: -9, xp: -15, r: "Kontrola si toho všimla a dala pokutu za falšování." }, { t: "Ať kontrolu požádá, ať přijde jindy", q: -6, xp: -8, r: "Kontrolu odmítnout nešlo, zapsali i to." }] },
  spor: { title: "Hádka na směně", text: "Dva vedoucí se přede všemi pohádali kvůli rozpisu a teď spolu nemluví. Zítra mají společnou směnu.", opts: [
    { t: "Promluvit s každým zvlášť a pak je svést dohromady", q: 4, xp: 10, r: "Vyříkali si to a rozpis dělají spolu." }, { t: "Rozdělit je na různé směny", q: 0, xp: 3, r: "Klid je, ale problém zůstal." }, { t: "Dát oběma výtku", q: -5, xp: -6, r: "Tým to vzal jako nespravedlnost." }] },
  akce: { title: "Akční zboží nedorazilo", text: "Leták platí od zítřka a kávu z titulky mi nepřivezli. Lidi pro ni přijdou hned ráno.", opts: [
    { t: "Nechat přivézt část z jiné prodejny a dát omluvnou ceduli", q: 4, xp: 10, r: "Káva byla od sedmi a nikdo si nestěžoval." }, { t: "Prodat za stejnou cenu jinou značku", q: 0, xp: 3, r: "Většina zákazníků to vzala, pokladny měly víc práce." }, { t: "Nedělat nic", q: -5, xp: -7, r: "Ráno bylo u informací deset naštvaných lidí." }] },
};
const COVER_WHY = ["jede na poradu do Prahy", "má školení na centrále", "má dovolenou", "jede na audit do vedlejší oblasti"];

/* ---------- Hodinový krok ---------- */
export function oblTick(s0: Obl, c: OblCtx): { s: Obl; news: OblNews[] } {
  let s = s0;
  const news: OblNews[] = [], from = Math.max(s0.last ?? c.absHour, c.absHour - 72);
  if (s0.last == null) s = { ...s, ask: (c.day + 3) * 24, drift: c.day };
  const q = (store: string, by: number) => { s = { ...s, q: { ...s.q, [store]: cap(qOf(s, store) + by) } }; };
  for (let t = from + 1; t <= c.absHour; t++) {
    const d = Math.floor(t / 24) + 1, h = t % 24;
    // Jednou týdně se každá prodejna o kousek posune, bez dohledu spíš dolů.
    if (d - (s.drift ?? d) >= 7) { c.stores.forEach((x) => q(x, Math.round(Math.random() * 7 - 4))); s = { ...s, drift: d }; }
    s.visits.forEach((v) => {
      const put = (x: Partial<Visit>) => { s = { ...s, visits: s.visits.map((y) => (y.id === v.id ? { ...y, ...x } : y)) }; };
      if (v.state === "Naplánováno" && t >= v.at) {
        const bad = (100 - qOf(s, v.store) + (v.ahead ? -8 : 6)) / 100;
        put({ state: "Probíhá", finds: AREAS.map((a) => { const r = Math.random(), sev: Sev = r < bad * 0.55 ? 2 : r < bad * 1.5 ? 1 : 0; return { area: a.name, sev, text: pick(sev === 2 ? a.bad : sev === 1 ? a.low : a.ok) }; }) });
        news.push({ from: "event", tone: "gold", title: `Jsi na kontrole: ${short(v.store)}`, text: `Projdi prodejnu v Oblast. ${c.mine} zatím vede ${c.deputy}.` });
      } else if (v.state === "Probíhá" && t >= v.at + 12) { put({ state: "Propadlo", xp: -5 }); news.push({ from: "event", tone: "red", title: `Nedokončená kontrola: ${short(v.store)}`, text: "Prodejnu jsi neprošel do konce dne", xp: -5 }); }
      else if (v.state === "Náprava" && v.due != null && t >= v.due) {
        const n = v.finds.filter((f) => f.my).length, ok = v.finds.filter((f) => f.my && Math.random() < (v.tone === "znovu" ? 0.92 : 0.55 + qOf(s, v.store) / 250)).length;
        put({ state: "Hotovo", fixed: ok }); q(v.store, ok * 3 - (n - ok));
        news.push({ from: "event", tone: ok === n ? "green" : "gold", title: `${short(v.store)}: náprava po kontrole`, text: `${c.mgr(v.store)} hlásí opraveno ${ok} z ${n}` });
      }
    });
    // Zastupování Tomáše.
    const busy = s.covers.some((x) => ["Nabídka", "Přijato", "Probíhá"].includes(x.state));
    if (!busy && h === 9 && s.ask != null && t >= s.ask && !c.closed(d)) {
      let a = d + 2; while (c.closed(a)) a++;
      const cv: Cover = { id: uid(), from: a, to: a + (Math.random() < 0.4 ? 1 : 0), why: pick(COVER_WHY), state: "Nabídka", good: 0, bad: 0 };
      s = { ...s, covers: [...s.covers, cv].slice(-20) };
      news.push({ from: "tomas", tone: "gold", title: "Zastoupíš Tomáše?", text: `Matyáši, ${c.dayName(cv.from)} ${c.dateOf(cv.from)}${cv.to > cv.from ? ` a ${c.dayName(cv.to)} ${c.dateOf(cv.to)}` : ""} nejsem k zastižení. Vezmeš za mě oblast? Potvrď mi to v Kariéra → Oblast. Tvoji prodejnu ti nikdo nebere.` });
    }
    s.covers.forEach((v) => {
      const put = (x: Partial<Cover>) => { s = { ...s, covers: s.covers.map((y) => (y.id === v.id ? { ...y, ...x } : y)) }; };
      if (v.state === "Nabídka" && d >= v.from) { put({ state: "Odmítnuto" }); s = { ...s, ask: t + 24 * 12 }; news.push({ from: "tomas", tone: "gold", title: "Zástup si vzal někdo jiný", text: "Neozval ses, tak jsem zástup domluvil s kolegou z vedlejší oblasti. Příště dej vědět." }); }
      if (v.state === "Přijato" && d >= v.from && h >= 7) { put({ state: "Probíhá" }); news.push({ from: "event", tone: "green", title: "Zastupuješ Tomáše", text: "Manažeři prodejen se teď s rozhodnutími obrací na tebe (Kariéra → Oblast)" }); }
      const now = s.covers.find((y) => y.id === v.id)!;
      if (now.state === "Probíhá" && d <= now.to && h >= 8 && h <= 17 && !c.closed(d)) {
        const today = s.cases.filter((x) => Math.floor(x.at / 24) + 1 === d).length;
        if (today < 4 && (Math.random() < 0.38 || (h >= 14 && today === 0))) {
          const used = new Set(s.cases.slice(-6).map((x) => x.k)), k = pick(Object.keys(CASES).filter((x) => !used.has(x))), store = pick(c.stores);
          s = { ...s, cases: [...s.cases, { id: uid(), k, store, at: t, due: t + 5 }].slice(-60) };
          news.push({ from: "event", tone: "gold", title: `${short(store)}: ${CASES[k].title.toLowerCase()}`, text: `${c.mgr(store)} čeká na tvoje rozhodnutí do ${(t + 5) % 24}:00` });
        }
      }
      s.cases.filter((x) => x.pick == null && !x.late && t >= x.due).forEach((x) => {
        s = { ...s, cases: s.cases.map((y) => (y.id === x.id ? { ...y, late: true } : y)), covers: s.covers.map((y) => (y.id === v.id ? { ...y, bad: y.bad + 1 } : y)) }; q(x.store, -4);
        news.push({ from: "event", tone: "red", title: `${short(x.store)}: nedočkali se`, text: `${CASES[x.k]?.title}: rozhodnutí nepřišlo včas`, xp: -6 });
      });
      const end = s.covers.find((y) => y.id === v.id)!;
      if (end.state === "Probíhá" && (d > end.to || (d === end.to && h >= 20)) && !s.cases.some((x) => x.pick == null && !x.late)) {
        s = { ...s, covers: s.covers.map((y) => (y.id === v.id ? { ...y, state: "Hotovo" as const } : y)), ask: t + 24 * (10 + Math.floor(Math.random() * 8)) };
        const good = end.good >= end.bad * 2;
        news.push({ from: "tomas", tone: good ? "green" : "gold", title: "Konec zástupu", xp: good ? 25 : 5, text: good ? `Díky za zástup. Prošel jsem si, co jsi rozhodl (${end.good} dobře${end.bad ? `, ${end.bad} hůř` : ""}), a jsem spokojený.` : `Díky, že jsi to vzal. Pár věcí bych rozhodl jinak (${end.bad}), probereme to, až se uvidíme.` });
      }
    });
  }
  return { s: { ...s, last: c.absHour }, news };
}

/* ---------- Stránka ---------- */
const CSS = `
.ob-row { display: grid; grid-template-columns: minmax(150px, 1.3fr) repeat(4, minmax(74px, .6fr)) auto; gap: 10px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line2); font-size: 13.5px; color: var(--ink2); }
.ob-row:first-of-type { border-top: 0; } .ob-row strong { display: block; color: var(--ink); font-weight: 600; font-size: 14px; } .ob-row small { color: var(--mut); font-size: 12.5px; } .ob-row b { font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; } .ob-row b.w { color: var(--warn); }
.ob-act { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; } .ob-act select { font: inherit; font-size: 13.5px; padding: 7px 9px; border: 1px solid var(--line); border-radius: var(--rs); background: var(--card); color: var(--ink); }
.ob-find { padding: 11px 0; border-top: 1px solid var(--line2); } .ob-find p { margin: 3px 0 8px; font-size: 14px; color: var(--ink); } .ob-find > span { font-size: 12.5px; color: var(--mut); }
.ob-sev { display: flex; gap: 6px; flex-wrap: wrap; } .ob-sev button { font: inherit; font-size: 13px; padding: 7px 12px; min-height: 36px; border: 1px solid var(--line); border-radius: var(--rs); background: var(--card); color: var(--ink); cursor: pointer; } .ob-sev button.on { border-color: var(--blue); background: var(--blue-l); color: var(--blue); font-weight: 600; }
.ob-opt { display: grid; gap: 7px; margin-top: 9px; } .ob-opt button { text-align: left; font: inherit; font-size: 13.5px; padding: 10px 12px; min-height: 42px; border: 1px solid var(--line); border-radius: var(--rs); background: var(--card); color: var(--ink); cursor: pointer; } .ob-opt button:hover { border-color: var(--blue); }
.ob-log { display: flex; gap: 12px; padding: 8px 0; border-top: 1px solid var(--line2); font-size: 13.5px; color: var(--ink2); } .ob-log:first-of-type { border-top: 0; } .ob-log time { flex: 0 0 52px; color: var(--mut); } .ob-log strong { color: var(--ink); font-weight: 600; }
@media (max-width: 760px) { .ob-row { grid-template-columns: 1fr 1fr; } .ob-row > :first-child, .ob-row > :last-child { grid-column: 1 / -1; } }`;

export function OblastPage({ st, set, c, onXp, onOpen, near }: { st: Obl; set: (fn: (s: Obl) => Obl) => void; c: OblCtx; onXp: (n: number, text: string) => void; onOpen?: () => void; near: string }) {
  const [plan, setPlan] = useState<string | null>(null);
  const [when, setWhen] = useState(""), [ahead, setAhead] = useState(true);
  const num = (n: number, u = "") => `${n.toFixed(1).replace(".", ",")}${u}`;
  const cover = st.covers.find((x) => ["Nabídka", "Přijato", "Probíhá"].includes(x.state)), cur = st.visits.find((v) => v.state === "Probíhá");
  const open = st.cases.filter((x) => x.pick == null && !x.late), slots: { v: string; t: string }[] = [];
  for (let d = c.day; d < c.day + 8 && slots.length < 14; d++) if (!c.closed(d)) [9, 13].forEach((h) => { const a = (d - 1) * 24 + h; if (a > c.absHour) slots.push({ v: String(a), t: `${d === c.day ? "dnes" : d === c.day + 1 ? "zítra" : c.dayName(d)} ${c.dateOf(d)} v ${h}:00` }); });
  const patchV = (id: string, x: Partial<Visit>) => set((s) => ({ ...s, visits: s.visits.map((v) => (v.id === id ? { ...v, ...x } : v)) }));
  const finish = (v: Visit, tone: Tone) => {
    const acc = Math.round((v.finds.reduce((n, f) => n + (f.my === f.sev ? 1 : Math.abs((f.my ?? 0) - f.sev) === 1 ? 0.5 : 0), 0) / v.finds.length) * 100);
    const found = v.finds.filter((f) => f.my).length, real = v.finds.filter((f) => f.sev === 2).length;
    const fit = tone === "pochvala" ? real === 0 : real > 0 || found > 0, xp = Math.round(acc / 4) - 5 + (fit ? 5 : -5);
    set((s) => ({ ...s, visits: s.visits.map((x) => (x.id === v.id ? { ...x, acc, xp, tone, state: found && tone !== "pochvala" ? "Náprava" as const : "Hotovo" as const, due: c.absHour + (tone === "znovu" ? 48 : 72) } : x)), q: tone === "pochvala" ? { ...s.q, [v.store]: cap(qOf(s, v.store) + (real ? -3 : 2)) } : s.q }));
    onXp(xp, `Kontrola ${short(v.store)}: odhad ${acc} %`);
  };
  const decide = (x: OCase, i: number) => {
    const o = CASES[x.k].opts[i];
    set((s) => ({ ...s, cases: s.cases.map((y) => (y.id === x.id ? { ...y, pick: i } : y)), q: { ...s.q, [x.store]: cap(qOf(s, x.store) + o.q) }, covers: s.covers.map((v) => (v.state === "Probíhá" ? { ...v, good: v.good + (o.xp > 0 ? 1 : 0), bad: v.bad + (o.xp > 0 ? 0 : 1) } : v)) }));
    onXp(o.xp, `Zástup za Tomáše – ${short(x.store)}: ${CASES[x.k].title.toLowerCase()}`);
  };
  const past = [...st.visits.filter((v) => !["Naplánováno", "Probíhá"].includes(v.state)).map((v) => ({ at: v.at, k: v.id, who: short(v.store), text: v.state === "Propadlo" ? "kontrola nedokončená" : `kontrola, odhad ${v.acc} %${v.finds.some((f) => f.my !== f.sev) ? `. Minul ses u: ${v.finds.filter((f) => f.my !== f.sev).map((f) => `${f.area.toLowerCase()} (${SEV[f.sev].t.toLowerCase()})`).join(", ")}` : ", všechno správně"}${v.state === "Náprava" ? `. Náprava běží do ${c.dateOf(Math.floor((v.due ?? 0) / 24) + 1)}` : v.fixed != null ? `. Opraveno ${v.fixed} z ${v.finds.filter((f) => f.my).length}` : ""}` })),
    ...st.cases.filter((x) => x.pick != null || x.late).map((x) => ({ at: x.at, k: x.id, who: short(x.store), text: `${CASES[x.k]?.title.toLowerCase()}: ${x.late ? "nerozhodl jsi včas" : CASES[x.k]?.opts[x.pick ?? 0].r}` }))].sort((a, b) => b.at - a.at).slice(0, 20);
  return (
    <>
      <style>{CSS}</style>
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Zástupce oblastního manažera</h2><p>Prodejna {c.mine} je pořád tvoje. Navíc můžeš kontrolovat okolní prodejny a zaskakovat za Tomáše. Když jsi pryč, vede ji {c.deputy}.</p></div></div>
        {!cover ? <div className="ob-act"><span className="muted-text">Tomáš zatím zástup nepotřebuje. Ozve se ti, až bude pryč.</span></div>
          : cover.state === "Nabídka" ? <>
              <p style={{ margin: "0 0 10px", fontSize: 14 }}>Tomáš {cover.why} ({c.dayName(cover.from)} {c.dateOf(cover.from)}{cover.to > cover.from ? ` až ${c.dateOf(cover.to)}` : ""}) a chce, abys ho zastoupil.</p>
              <div className="ob-act"><button className="start-button" onClick={() => set((s) => ({ ...s, covers: s.covers.map((x) => (x.id === cover.id ? { ...x, state: "Přijato" as const } : x)) }))}>Vezmu to za něj</button>
                <button className="skip-button" onClick={() => set((s) => ({ ...s, ask: c.absHour + 24 * 12, covers: s.covers.map((x) => (x.id === cover.id ? { ...x, state: "Odmítnuto" as const } : x)) }))}>Teď nemůžu</button></div>
            </>
          : cover.state === "Přijato" ? <p style={{ margin: 0, fontSize: 14 }}>Zastupuješ od {c.dateOf(cover.from)}. Ten den se manažeři prodejen začnou obracet na tebe.</p>
          : <p style={{ margin: 0, fontSize: 14 }}>Právě zastupuješ Tomáše do {c.dateOf(cover.to)}. {open.length ? `Na rozhodnutí čeká: ${open.length}.` : "Teď nic nečeká."}</p>}
      </section>
      {open.map((x) => <section key={x.id} className="panel subpage-panel">
        <div className="panel-heading"><div><h2>{CASES[x.k].title}</h2><p>{c.mgr(x.store)}, {short(x.store)} · rozhodni do {x.due % 24}:00</p></div></div>
        <p style={{ margin: 0, fontSize: 14 }}>„{CASES[x.k].text}“</p>
        <div className="ob-opt">{CASES[x.k].opts.map((o, i) => <button key={i} onClick={() => decide(x, i)}>{o.t}</button>)}</div>
      </section>)}
      {cur && <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Kontrola: {short(cur.store)}</h2><p>Provází tě {c.mgr(cur.store)}. U každého místa rozhodni, jak vážné to je. Pak vyber, jak kontrolu uzavřeš.</p></div></div>
        {cur.finds.map((f, i) => <div key={i} className="ob-find"><span>{f.area}</span><p>{f.text}</p>
          <div className="ob-sev">{SEV.map((x, k) => <button key={x.t} className={f.my === k ? "on" : ""} aria-pressed={f.my === k} onClick={() => patchV(cur.id, { finds: cur.finds.map((y, j) => (j === i ? { ...y, my: k as Sev } : y)) })}>{x.t}</button>)}</div></div>)}
        <div className="ob-act" style={{ marginTop: 14 }}>
          {([["pochvala", "Pochválit a odjet"], ["naprava", "Zadat nápravu do 3 dnů"], ["znovu", "Zadat nápravu do 2 dnů s kontrolou"]] as [Tone, string][]).map(([k, t], i) => <button key={k} className={i === 1 ? "start-button" : "skip-button"} disabled={cur.finds.some((f) => f.my == null)} onClick={() => finish(cur, k)}>{t}</button>)}
          {cur.finds.some((f) => f.my == null) && <span className="muted-text">Zbývá posoudit: {cur.finds.filter((f) => f.my == null).length}</span>}
        </div>
      </section>}
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Prodejny v oblasti</h2><p>Čísla za minulý týden. Nejvíc kontrolu potřebují ty, které mají vysoké odpisy a málo tržeb.</p></div></div>
        {c.stores.map((s) => { const r = c.row(s), v = st.visits.find((x) => x.store === s && x.state === "Naplánováno"); return (
          <div key={s} className="ob-row">
            <span><strong>{short(s)}</strong><small>{c.mgr(s)} · {c.km(s)} km</small></span>
            <span><small>Plnění plánu</small><br /><b className={r && r.plneni < 97 ? "w" : ""}>{r ? num(r.plneni, " %") : "–"}</b></span>
            <span><small>Odpisy</small><br /><b className={r && r.wo > 2 ? "w" : ""}>{r ? num(r.wo, " %") : "–"}</b></span>
            <span><small>Fronty</small><br /><b className={r && r.wait > 4 ? "w" : ""}>{r ? num(r.wait, " min") : "–"}</b></span>
            <span><small>Nemocnost</small><br /><b className={r && r.sick > 6 ? "w" : ""}>{r ? num(r.sick, " %") : "–"}</b></span>
            <span className="ob-act">
              {v ? <><small>Kontrola {c.dateOf(Math.floor(v.at / 24) + 1)} v {v.at % 24}:00</small><button className="skip-button" onClick={() => set((o) => ({ ...o, visits: o.visits.filter((x) => x.id !== v.id) }))}>Zrušit</button></>
                : plan === s ? <>
                    <select value={when || slots[0]?.v} onChange={(e) => setWhen(e.target.value)} aria-label="Kdy">{slots.map((x) => <option key={x.v} value={x.v}>{x.t}</option>)}</select>
                    <select value={ahead ? "a" : "n"} onChange={(e) => setAhead(e.target.value === "a")} aria-label="Ohlášení"><option value="a">ohlášeně</option><option value="n">bez ohlášení</option></select>
                    <button className="start-button" onClick={() => { const at = Number(when || slots[0]?.v); if (at > c.absHour) set((o) => ({ ...o, visits: [...o.visits, { id: uid(), store: s, at, ahead, state: "Naplánováno" as const, finds: [] }].slice(-40) })); setPlan(null); setWhen(""); }}>Potvrdit</button>
                  </>
                : <button className="skip-button" onClick={() => setPlan(s)}>Naplánovat kontrolu</button>}
              {s === near && onOpen && <button className="skip-button" onClick={onOpen}>Otevřít prodejnu</button>}
            </span>
          </div>); })}
      </section>
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Co jsi v oblasti vyřešil</h2></div></div>
        {past.length ? past.map((x) => <div key={x.k} className="ob-log"><time>{c.dateOf(Math.floor(x.at / 24) + 1)}</time><span><strong>{x.who}:</strong> {x.text}</span></div>) : <div className="empty-employees">Zatím nic. Začni třeba kontrolou prodejny, která má nejhorší čísla.</div>}
      </section>
    </>
  );
}
