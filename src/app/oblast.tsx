"use client";
/* Oblastní manažer: kontroly prodejen s body, manažeři prodejen (chat, porady, lidi) a střídání služby s Tomášem.
 * Vlastní prodejna hráči zůstává. Z jejích dat se tu mění jen výpomoc, kterou sám pošle jinam. */
import { useEffect, useRef, useState } from "react";
import { readMessage, say, isSocial, norm } from "./chat";
import type { Man, Read } from "./chat";

type Sev = 0 | 1 | 2; // v pořádku / drobnost / závada
type Obs = { t: string; sev: Sev };
type Find = { area: string; text: string; sev: Sev; my?: Sev; obs?: Obs[]; pts?: number }; // obs = co je vidět, pts = tvoje body 0–10
type Visit = { id: string; store: string; at: number; ahead: boolean; state: "Naplánováno" | "Probíhá" | "Náprava" | "Hotovo" | "Propadlo"; finds: Find[]; due?: number; acc?: number; xp?: number; tone?: string; fixed?: number; score?: number; note?: string };
type OCase = { id: string; k: string; store: string; at: number; due: number; pick?: number; late?: boolean; by?: "tomas" };
export type OMsg = { id: string; me: boolean; text: string; ms: number; done?: string };
type OOut = { id: string; store: string; src: string; read: Read; dueMs: number };
type OTask = { id: string; store: string; text: string; from: string; made: number; due: number; state: "Zadáno" | "Hotovo" | "Nesplněno" };
type Need = { id: string; store: string; day: number; n: number; why: string; got: { from: string; n: number; names?: string }[]; state: "Hledá se" | "Vyřešeno" | "Nikdo nepřišel" };
type Meet = { id: string; at: number; topics: string[]; state: "Naplánováno" | "Probíhá" | "Hotovo" | "Propadlo"; picks: Record<string, number> };
export type Obl = {
  q: Record<string, number>; visits: Visit[]; covers: unknown[]; cases: OCase[]; last?: number; drift?: number;
  duty?: Record<string, "ja" | "tomas">; tried?: Record<string, string>; week?: number;
  msgs?: Record<string, OMsg[]>; seen?: Record<string, number>; out?: OOut[]; tasks?: OTask[]; needs?: Need[]; meets?: Meet[];
};
export const EMPTY_OBL: Obl = { q: {}, visits: [], covers: [], cases: [] };
export const isObl = (x: unknown): boolean => { const o = x as Obl | null; return !!o && typeof o === "object" && !!o.q && [o.visits, o.covers, o.cases].every(Array.isArray); };
type Row = { plneni: number; wo: number; wait: number; sick: number };
export type OblCtx = {
  day: number; hour: number; absHour: number; nowMs: number; stores: string[]; km: (s: string) => number; mgr: (s: string) => string; mood: (s: string) => string; dateOf: (d: number) => string; dayName: (d: number) => string; wd: (d: number) => number;
  closed: (d: number) => boolean; mine: string; deputy: string; row: (s: string) => Row | undefined;
  people: (d: number) => { id: string; name: string; note: string }[]; lend: (ids: string[], d: number, store: string) => string; // vlastní lidé na výpomoc
  print: (title: string, sub: string, html: string) => void; boss: (me: string, reply: string) => void;
  ai: (man: Man, read: Read, hist: string, must: string, facts: string, used: string[]) => Promise<string | null>;
};
export type OblNews = { text: string; from: "tomas" | "event"; tone: "green" | "gold" | "red"; title: string; xp?: number };
export type OblTab = "prodejny" | "manazeri" | "zastup";

const uid = () => crypto.randomUUID();
const short = (s: string) => s.replace("Prodejna ", "");
const START_Q: Record<string, number> = { Srubec: 78, "Trhové Sviny": 62, Vodňany: 70, "Týn nad Vltavou": 74, Písek: 80, Vimperk: 58 };
const qOf = (s: Obl, store: string) => s.q[store] ?? START_Q[short(store)] ?? 76;
const cap = (n: number) => Math.max(20, Math.min(98, Math.round(n)));
const pick = <T,>(l: T[]): T => l[Math.floor(Math.random() * l.length)];
const hash = (t: string) => { let x = 7; for (const c of t) x = (x * 31 + c.charCodeAt(0)) % 100003; return x; };
const dayOf = (abs: number) => Math.floor(abs / 24) + 1;
const people = (n: number) => `${n} ${n === 1 ? "člověk" : n < 5 ? "lidi" : "lidí"}`;
const people4 = (n: number) => (n === 1 ? "jednoho člověka" : people(n));
const she = (name: string) => /á$|ová$/.test(name);

/* ---------- Kontroly: co je na prodejně vidět a kolik bodů to má mít ---------- */
const AREAS: { name: string; ok: string[]; low: string[]; bad: string[] }[] = [
  { name: "Vstup a ovoce a zelenina", ok: ["Bedny jsou plné, čisté a srovnané, vážní cenovky sedí.", "Banány čerstvé, saláty orosené, na zemi čisto."], low: ["U rajčat chybí jedna cenovka.", "Dvě prázdné přepravky od jablek stojí v uličce."], bad: ["V bedně s hroznovým vínem je plíseň a zákazníci z ní berou.", "U vchodu je rozlitá voda, nikde výstražná cedule."] },
  { name: "Pekárna", ok: ["Pečivo voní, kleště na místě, drobky uklizené.", "Pečou podle plánu, na regálu je plno."], low: ["Na zemi u pece jsou drobky.", "Kleště na koblihy leží mimo stojánek."], bad: ["Ve vitríně jsou bagety ze včerejška za plnou cenu.", "Pekař sahá na pečivo bez rukavic."] },
  { name: "Chlazené zboží", ok: ["Teploměr ukazuje 4 °C a deník teplot je vyplněný.", "Jogurty jsou srovnané podle data."], low: ["Novější jogurty stojí před staršími.", "Večerní teplota ze včerejška je dopsaná až ráno."], bad: ["Teploměr v chlazení ukazuje 11 °C a nikdo o tom neví.", "V regálu je šest prošlých smetan."] },
  { name: "Maso a uzeniny", ok: ["Všechno má datum aspoň dva dny dopředu.", "Zboží s krátkým datem je zlevněné."], low: ["Jeden balíček kuřete je přehozený k vepřovému.", "Slevová samolepka se odlepuje."], bad: ["Mleté maso má včerejší datum.", "Pult je zakrvácený od protrženého obalu."] },
  { name: "Trvanlivé regály", ok: ["Regály plné a srovnané dopředu.", "Ceny na regálu sedí s pokladnou."], low: ["Čtyři druhy sušenek nejsou srovnané dopředu.", "Na čele regálu chybí jeden kus akčního zboží."], bad: ["Celý metr regálu s nápoji je prázdný, a palety stojí ve skladu.", "Na pokladně vychází olej o 20 Kč dráž než na cenovce."] },
  { name: "Pokladny", ok: ["Tři pokladny otevřené, u každé dva lidi.", "Samoobsluha jede, zaměstnanec stojí poblíž."], low: ["Jedna samoobslužná pokladna čeká na papír.", "U pokladny chybí sáčky."], bad: ["Fronta má čtrnáct lidí a otevřená je jedna pokladna.", "Pokladní odešla a nechala pokladnu odemčenou."] },
  { name: "Sklad a zázemí", ok: ["Palety srovnané, únikový východ volný.", "Úklidový plán podepsaný za celý týden."], low: ["Lis na karton je plný.", "Na nástěnce visí rozpis z minulého týdne."], bad: ["Únikový východ je zastavěný paletami.", "Čisticí prostředky stojí na paletě s potravinami."] },
];
// Co řeší manažeři prodejen, když Tomáš není. q = co to udělá s prodejnou, xp = jak dobré to bylo rozhodnutí.
const CASES: Record<string, { title: string; text: string; opts: { t: string; q: number; xp: number; r: string }[] }> = {
  lide: { title: "Chybí lidi na zítřek", text: "Onemocněli mi tři lidi a na zítřejší odpolední nemám pokladní. Můžu si někoho půjčit?", opts: [
    { t: "Domluvit výpomoc ze sousední prodejny", q: 4, xp: 10, r: "Přišly dvě pokladní a směna proběhla v klidu." }, { t: "Ať zavře v 18:00", q: -6, xp: -6, r: "Zákazníci stáli před zavřenými dveřmi a psali stížnosti." }, { t: "Ať to vyřeší bez pomoci", q: -3, xp: -3, r: "Vedení sedělo na pokladně celý večer, regály zůstaly prázdné." }] },
  chlad: { title: "Přestalo chladit", text: "Nejde mi chladicí regál s mléčnými výrobky a servis slibuje až zítra ráno. Co s tím zbožím?", opts: [
    { t: "Hned přesunout do skladové lednice a měřit teplotu", q: 3, xp: 12, r: "Zachránilo se skoro všechno, odepsali jen pár kusů." }, { t: "Všechno zlevnit o 50 % a doprodat", q: -8, xp: -10, r: "Zboží bylo teplé celé hodiny. Prodávat se nemělo, přišla stížnost na hygienu." }, { t: "Počkat na servis", q: -10, xp: -12, r: "Ráno šlo do odpisu všechno." }] },
  pridani: { title: "Žádost o přidání", text: "Moje nejlepší vedoucí má nabídku od konkurence. Chci jí dát 3 000 Kč měsíčně navíc, schválíš to?", opts: [
    { t: "Schválit a domluvit s ní plán rozvoje", q: 4, xp: 8, r: "Zůstala a začala zaučovat nového zástupce." }, { t: "Nabídnout polovinu a vrátit se k tomu s Tomášem", q: 1, xp: 6, r: "Vzala to jako dobrou vůli a počkala na Tomáše." }, { t: "Zamítnout", q: -7, xp: -5, r: "Za týden podala výpověď." }] },
  stiznost: { title: "Zákazník chce mluvit s vedením oblasti", text: "Paní uklouzla na mokré podlaze a chce to řešit s někým nade mnou. Je hodně naštvaná.", opts: [
    { t: "Zavolat jí, omluvit se a nechat sepsat záznam o úrazu", q: 3, xp: 12, r: "Uklidnila se a ocenila, že se někdo ozval hned." }, { t: "Poslat jí poukázku na 500 Kč", q: 0, xp: 1, r: "Poukázku vzala, ale záznam chybí a pojišťovna se ptá." }, { t: "Ať napíše na centrálu", q: -4, xp: -8, r: "Napsala, a taky do místních novin." }] },
  objednavka: { title: "Přehnaná objednávka", text: "Omylem nám odešla desetkrát větší objednávka jogurtů. Zítra přijedou tři palety. Zruším to ještě?", opts: [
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

const obsOf = (f: Find): Obs[] => f.obs ?? [{ t: f.text, sev: f.sev }];
const rightPts = (f: Find) => Math.max(0, 10 - obsOf(f).reduce((n, o) => n + (o.sev === 2 ? 5 : o.sev === 1 ? 2 : 0), 0));
const gradeOf = (n: number) => (n >= 90 ? "A" : n >= 75 ? "B" : n >= 60 ? "C" : "D");
const GRADE: Record<string, string> = { A: "výborně", B: "dobře", C: "s výhradami", D: "nevyhovuje" };
const PTS = [0, 2, 4, 6, 8, 10];
const lastScore = (s: Obl, store: string) => [...s.visits].reverse().find((v) => v.store === store && v.score != null);

/* ---------- Porady oblasti ---------- */
type Topic = { name: string; key: keyof Row; high: boolean; good: string; bad: string; opts: { t: string; q: number; xp: number; r: string; task?: string }[] };
const TOPICS: Record<string, Topic> = {
  odpisy: { name: "Odpisy", key: "wo", high: true, good: "Zlevňujeme už den předem a večer pečeme podle toho, co se prodá.", bad: "Čerstvé objednáváme radši víc, ať nemáme prázdno. Pak to letí do koše.", opts: [
    { t: "Kdo má odpisy nejnižší, ukáže ostatním svůj postup", q: 4, xp: 8, r: "Domluvili si návštěvu a zapsali si postup.", task: "Zavést zlevňování den předem podle vzoru nejlepší prodejny" }, { t: "Objednávky čerstvého snížit všem o pětinu", q: -1, xp: -1, r: "Odpisy klesnou, ale někde bude prázdno." }, { t: "Každý si to pohlídá sám", q: -2, xp: -4, r: "Nic se nezměnilo." }] },
  fronty: { name: "Fronty u pokladen", key: "wait", high: true, good: "Jakmile stojí pět lidí, zvoníme a otevře se další pokladna.", bad: "Odpoledne mám na pokladny jen dva lidi, zbytek vybaluje.", opts: [
    { t: "Pravidlo pro všechny: pět lidí ve frontě, otevírá se další pokladna", q: 4, xp: 8, r: "Všichni to berou, pravidlo visí u pokladen.", task: "Zavést pravidlo pěti lidí a zaučit dva další na pokladnu" }, { t: "Přidat víc samoobslužných pokladen", q: 1, xp: 2, r: "Zapsáno do požadavků, potrvá to měsíce." }, { t: "Zákazníci si počkají", q: -4, xp: -7, r: "Manažeři si vyměnili pohledy." }] },
  trzby: { name: "Tržby a plnění plánu", key: "plneni", high: false, good: "Akční zboží máme hned u vchodu a doplňujeme ho třikrát denně.", bad: "Akce se nám odpoledne vyprodají a do večera zeje prázdná plocha.", opts: [
    { t: "Doplňovat akce třikrát denně a hlídat to v poledne", q: 4, xp: 8, r: "Dohodnuto, polední kontrola bude v denním plánu.", task: "Zavést polední kontrolu akčního zboží" }, { t: "Objednat akčního zboží dvojnásobek", q: -1, xp: 0, r: "Prodá se víc, ale část zbyde." }, { t: "Zvýšit plán, ať se snaží", q: -4, xp: -6, r: "Nálada klesla." }] },
  nemoc: { name: "Nemocnost a lidi", key: "sick", high: true, good: "Rozpis píšu tři týdny dopředu a lidi si můžou směny prohodit.", bad: "Rozpis dávám v pátek na další týden a lidi mi pak odpadají.", opts: [
    { t: "Rozpis aspoň tři týdny dopředu u všech", q: 4, xp: 8, r: "Domluveno, první rozpis pošlou do konce týdne.", task: "Poslat rozpis na tři týdny dopředu" }, { t: "Společný seznam brigádníků pro celou oblast", q: 3, xp: 7, r: "Seznam vznikne a výpomoc se bude shánět snáz.", task: "Doplnit kontakty na brigádníky do společného seznamu" }, { t: "Kdo je často nemocný, ať si hledá jinou práci", q: -6, xp: -10, r: "Tohle na poradě nemělo zaznít." }] },
};

/* ---------- Hodinový krok ---------- */
const bestOpt = (k: string) => CASES[k].opts.reduce((b, o, i, l) => (o.xp > l[b].xp ? i : b), 0);
export function oblTick(s0: Obl, c: OblCtx): { s: Obl; news: OblNews[] } {
  let s: Obl = { ...s0, duty: { ...(s0.duty ?? {}) }, needs: s0.needs ?? [], tasks: s0.tasks ?? [], meets: s0.meets ?? [] };
  const news: OblNews[] = [], from = Math.max(s0.last ?? c.absHour, c.absHour - 72), first = !s0.duty;
  if (s0.drift == null) s = { ...s, drift: c.day };
  const q = (store: string, by: number) => { s = { ...s, q: { ...s.q, [store]: cap(qOf(s, store) + by) } }; };
  // Služba nad oblastí: s Tomášem se střídáte po dnech, další týden si dny prohodíte.
  for (let d = Math.min(dayOf(from), c.day); d < c.day + 14; d++) if (!s.duty![String(d)] && !c.closed(d)) s.duty![String(d)] = first && d <= c.day ? "tomas" : (c.wd(d) + Math.floor((d - c.wd(d) + 7) / 7)) % 2 === 0 ? "ja" : "tomas";
  s.duty = Object.fromEntries(Object.entries(s.duty!).filter(([k]) => Number(k) >= c.day - 21));
  if (first) news.push({ from: "tomas", tone: "green", title: "Oblast si budete střídat", text: "Matyáši, oblast si budeme střídat, den ty a den já. Rozpis služeb máš v Zástup za Tomáše. Když se ti nějaký den nehodí, prohodíme to. Kohinoor vedeš dál ty." });
  for (let t = from + 1; t <= c.absHour; t++) {
    const d = dayOf(t), h = t % 24, mine = s.duty?.[String(d)] === "ja";
    if (d - (s.drift ?? d) >= 7) { c.stores.forEach((x) => q(x, Math.round(Math.random() * 7 - 4))); s = { ...s, drift: d }; }
    s.visits.forEach((v) => {
      const put = (x: Partial<Visit>) => { s = { ...s, visits: s.visits.map((y) => (y.id === v.id ? { ...y, ...x } : y)) }; };
      if (v.state === "Naplánováno" && t >= v.at) {
        const bad = (100 - qOf(s, v.store) + (v.ahead ? -8 : 6)) / 100;
        put({ state: "Probíhá", finds: AREAS.map((a) => {
          const pool: Obs[] = [...a.ok.map((x) => ({ t: x, sev: 0 as Sev })), ...a.low.map((x) => ({ t: x, sev: 1 as Sev })), ...a.bad.map((x) => ({ t: x, sev: 2 as Sev }))], obs: Obs[] = [];
          for (let i = 0; i < 2; i++) { const r = Math.random(), sev: Sev = r < bad * 0.4 ? 2 : r < bad * 1.2 ? 1 : 0, l = pool.filter((x) => x.sev === sev && !obs.includes(x)); obs.push(pick(l)); }
          return { area: a.name, text: obs[0].t, sev: Math.max(obs[0].sev, obs[1].sev) as Sev, obs };
        }) });
        news.push({ from: "event", tone: "gold", title: `Jsi na kontrole: ${short(v.store)}`, text: `Projdi prodejnu a uděl body (Prodejny a kontroly). ${c.mine} zatím vede ${c.deputy}.` });
      } else if (v.state === "Probíhá" && t >= v.at + 12) { put({ state: "Propadlo", xp: -5 }); news.push({ from: "event", tone: "red", title: `Nedokončená kontrola: ${short(v.store)}`, text: "Protokol jsi do konce dne neuzavřel", xp: -5 }); }
      else if (v.state === "Náprava" && v.due != null && t >= v.due) {
        const todo = v.finds.filter((f) => (f.pts != null ? f.pts < 8 : !!f.my)).length; let ok = 0;
        for (let i = 0; i < todo; i++) if (Math.random() < (v.tone === "znovu" ? 0.92 : 0.55 + qOf(s, v.store) / 250)) ok++;
        put({ state: "Hotovo", fixed: ok }); q(v.store, ok * 3 - (todo - ok));
        news.push({ from: "event", tone: ok === todo ? "green" : "gold", title: `${short(v.store)}: náprava po kontrole`, text: `${c.mgr(v.store)} hlásí opraveno ${ok} z ${todo}` });
      }
    });
    // Rozhodnutí za oblast: v tvůj den chodí tobě, v Tomášův je vyřídí on.
    if (!c.closed(d) && h >= 8 && h <= 17) {
      const today = s.cases.filter((x) => dayOf(x.at) === d), used = new Set(s.cases.slice(-6).map((x) => x.k)), k = pick(Object.keys(CASES).filter((x) => !used.has(x))), store = pick(c.stores);
      if (mine && today.length < 3 && (Math.random() < 0.25 || (h >= 14 && !today.length))) {
        s = { ...s, cases: [...s.cases, { id: uid(), k, store, at: t, due: t + 5 }].slice(-60) };
        news.push({ from: "event", tone: "gold", title: `${short(store)}: ${CASES[k].title.toLowerCase()}`, text: `${c.mgr(store)} čeká na tvoje rozhodnutí do ${(t + 5) % 24}:00` });
      } else if (!mine && h === 13 && !today.length && Math.random() < 0.6) { s = { ...s, cases: [...s.cases, { id: uid(), k, store, at: t, due: t + 5, pick: bestOpt(k), by: "tomas" as const }].slice(-60) }; q(store, 1); }
    }
    s.cases.filter((x) => x.pick == null && !x.late && t >= x.due).forEach((x) => {
      s = { ...s, cases: s.cases.map((y) => (y.id === x.id ? { ...y, late: true } : y)) }; q(x.store, -4);
      news.push({ from: "event", tone: "red", title: `${short(x.store)}: nedočkali se`, text: `${CASES[x.k]?.title}: rozhodnutí nepřišlo včas`, xp: -6 });
    });
    if (h === 7 && mine) news.push({ from: "event", tone: "green", title: "Dnes máš oblast ty", text: "Manažeři prodejen se s rozhodnutími obrací na tebe (Zástup za Tomáše)" });
    if (h === 9 && c.wd(d) === 0 && s.week !== d) {
      const l = s.cases.filter((x) => !x.by && x.at >= t - 168), good = l.filter((x) => x.pick != null && CASES[x.k].opts[x.pick].xp > 0).length, bad = l.length - good;
      s = { ...s, week: d };
      if (l.length) news.push({ from: "tomas", tone: good >= bad * 2 ? "green" : "gold", title: "Tomáš hodnotí tvoje služby", xp: good >= bad * 2 ? 20 : 3, text: good >= bad * 2 ? `Koukal jsem na tvoje služby za minulý týden: ${good} dobrých rozhodnutí${bad ? `, ${bad} by šlo líp` : ""}. Díky, takhle se mi střídá dobře.` : `Prošel jsem tvoje služby za minulý týden. ${bad} z ${l.length} věcí bych řešil jinak. Zavolej mi, probereme to.` });
    }
    // Chybějící lidi na prodejnách.
    if (h === 8 && !c.closed(d) && s.needs!.filter((n) => n.state === "Hledá se").length < 3 && Math.random() < 0.4) {
      let a = d + 1 + Math.floor(Math.random() * 3); while (c.closed(a)) a++;
      const store = pick(c.stores.filter((x) => !s.needs!.some((n) => n.store === x && n.state === "Hledá se"))), n = 1 + Math.floor(Math.random() * 2);
      s = { ...s, needs: [...s.needs!, { id: uid(), store, day: a, n, why: pick(["nemocní na odpolední", "dovolené se sešly najednou", "stěhují akční plochu", "pokladní dala výpověď"]), got: [], state: "Hledá se" as const }].slice(-40) };
      news.push({ from: "event", tone: "gold", title: `${short(store)} shání výpomoc`, text: `${c.dateOf(a)} potřebuje ${people4(n)} (Manažeři prodejen)` });
    }
    s.needs!.filter((n) => n.state === "Hledá se" && d >= n.day).forEach((n) => {
      const got = n.got.reduce((x, y) => x + y.n, 0); s = { ...s, needs: s.needs!.map((y) => (y.id === n.id ? { ...y, state: "Nikdo nepřišel" as const } : y)) }; q(n.store, got ? 0 : -4);
      if (!got) news.push({ from: "event", tone: "red", title: `${short(n.store)}: výpomoc nepřišla`, text: `Chybělo jim: ${people(n.n)}` });
    });
    s.tasks!.filter((k) => k.state === "Zadáno" && d > k.due).forEach((k) => {
      const ok = Math.random() < 0.45 + qOf(s, k.store) / 180; s = { ...s, tasks: s.tasks!.map((y) => (y.id === k.id ? { ...y, state: ok ? "Hotovo" as const : "Nesplněno" as const } : y)) }; q(k.store, ok ? 3 : -2);
      news.push({ from: "event", tone: ok ? "green" : "red", title: `${short(k.store)}: úkol ${ok ? "splněn" : "nesplněn"}`, text: k.text });
    });
    s.meets!.forEach((m) => {
      const put = (state: Meet["state"]) => { s = { ...s, meets: s.meets!.map((y) => (y.id === m.id ? { ...y, state } : y)) }; };
      if (m.state === "Naplánováno" && t >= m.at) { put("Probíhá"); news.push({ from: "event", tone: "gold", title: "Začíná porada oblasti", text: "Manažeři jsou připojení (Manažeři prodejen)" }); }
      else if (m.state === "Probíhá" && t >= m.at + 6) { put("Propadlo"); news.push({ from: "event", tone: "red", title: "Porada oblasti bez závěru", text: "Manažeři se odpojili, nic se nedohodlo", xp: -6 }); }
    });
  }
  return { s: { ...s, tasks: s.tasks!.slice(-80), last: c.absHour }, news };
}
export const oblBadge = (s: Obl, tab: OblTab): number => tab === "prodejny" ? s.visits.filter((v) => v.state === "Probíhá").length
  : tab === "zastup" ? s.cases.filter((x) => x.pick == null && !x.late).length
  : (s.needs ?? []).filter((n) => n.state === "Hledá se").length + (s.meets ?? []).filter((m) => m.state === "Probíhá").length + Object.entries(s.msgs ?? {}).filter(([k, l]) => l.some((m) => !m.me && m.ms > (s.seen?.[k] ?? 0))).length;

/* ---------- Co odpoví manažer prodejny ---------- */
const manOfStore = (c: OblCtx, store: string): Man => ({ id: store, name: c.mgr(store), role: `Manažer prodejny ${short(store)}`, brig: false, lead: true, boss: true, baker: false, contract: "HPP", personality: c.mood(store), onDuty: c.hour >= 7 && c.hour < 18, days: 900 });
const spare = (s: Obl, store: string, d: number) => { const out = (s.needs ?? []).filter((n) => n.day === d).flatMap((n) => n.got).filter((g) => g.from === store).reduce((n, g) => n + g.n, 0); return Math.max(0, (qOf(s, store) < 55 || (s.needs ?? []).some((n) => n.store === store && n.day === d) ? 0 : hash(`${store}${d}`) % 3) - out); };
const num = (n: number, u = "") => `${n.toFixed(1).replace(".", ",")}${u}`;
function mgrDeal(s: Obl, c: OblCtx, store: string, r: Read): { text: string; task?: string; due?: number } {
  const t = norm(r.src), w = c.row(store), v = lastScore(s, store), need = (s.needs ?? []).find((n) => n.store === store && n.state === "Hledá se"), g = she(c.mgr(store)) ? "a" : "";
  if (isSocial(r.act) || r.act === "ano" || r.act === "ne") return { text: "" };
  if (/(pujc|poslat|posli|uvoln|pust)\w*.{0,30}(lid|clovek|nekoho|vypomoc)|(lid|clovek|nekoho).{0,30}(pujc|poslat|uvoln)/.test(t)) {
    let d = c.day + (/dnes/.test(t) ? 0 : /pozitri/.test(t) ? 2 : 1); while (c.closed(d)) d++;
    const n = spare(s, store, d); return { text: n ? `${c.dateOf(d)} můžu uvolnit ${people4(n)}. Napiš komu, nebo to zadej u výpomoci.` : `${c.dateOf(d)} bohužel nikoho postrádat nemůžu.` };
  }
  if (r.act === "ukol") {
    const text = r.src.replace(/^\s*(ahoj|čau|dobrý den)[ ,!]*/i, "").replace(/^(prosím( tě)?|můžeš|potřebuj[iu],? aby)[ ,]*/i, "").replace(/[.!?]+$/, "").trim();
    let d = c.day + (/dnes/.test(t) ? 0 : /zitra/.test(t) ? 1 : 3); while (c.closed(d)) d++;
    return { text: `Rozumím, bude to do ${c.dateOf(d)}`.replace(/\.?$/, "."), task: text.charAt(0).toUpperCase() + text.slice(1), due: d };
  }
  if (r.act === "dotaz" || r.act === "dostupnost") {
    if (/lid[ie]|chybi|nemoc|vypomoc/.test(t)) return { text: need ? `${c.dateOf(need.day)} mi chybí ${people(need.n)}, ${need.why}. Když to pomůžeš sehnat, budu rád${g}.` : `Lidi teď mám. Nemocnost byla minulý týden ${num(w?.sick ?? 0, " %")}.` };
    if (/odpis|vyhaz/.test(t)) return { text: `Odpisy byly minulý týden ${num(w?.wo ?? 0, " %")}.${(w?.wo ?? 0) > 2 ? " Vím, že je to moc, nejvíc dělá čerstvé." : ""}` };
    if (/front|pokladn/.test(t)) return { text: `U pokladen se čekalo průměrně ${num(w?.wait ?? 0, " minuty")}.` };
    if (/trzb|plan|plnen|prodej/.test(t)) return { text: `Plán jsme minulý týden splnili na ${num(w?.plneni ?? 0, " %")}.` };
    if (/kontrol|bod/.test(t)) return { text: v ? `Z poslední kontroly máme ${v.score} bodů ze 100.${v.state === "Náprava" ? " Na nápravě děláme." : ""}` : "U nás jsi na kontrole ještě nebyl." };
    if (/jak to (jde|vypada|je)|jak se (vede|dari)|jak jste na tom|co (je|mas) noveho/.test(t)) return { text: `Plán na ${num(w?.plneni ?? 0, " %")}, odpisy ${num(w?.wo ?? 0, " %")}.${need ? ` ${c.dateOf(need.day)} mi ale chybí ${people(need.n)}.` : qOf(s, store) > 74 ? " Jinak klid." : " Není to ideální, pracujeme na tom."}` };
    return { text: "To z hlavy nevím, musel" + g + " bych to zjistit." };
  }
  return { text: "" };
}

/* ---------- Stránky ---------- */
const CSS = `
.ob-row { display: grid; grid-template-columns: minmax(150px, 1.3fr) repeat(5, minmax(70px, .6fr)) auto; gap: 10px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line2); font-size: 13.5px; color: var(--ink2); }
.ob-row:first-of-type { border-top: 0; } .ob-row strong { display: block; color: var(--ink); font-weight: 600; font-size: 14px; } .ob-row small { color: var(--mut); font-size: 12.5px; } .ob-row b { font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; } .ob-row b.w { color: var(--warn); }
.ob-act { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; } .ob-act select, .ob-note { font: inherit; font-size: 13.5px; padding: 7px 9px; border: 1px solid var(--line); border-radius: var(--rs); background: var(--card); color: var(--ink); } .ob-note { width: 100%; box-sizing: border-box; margin: 12px 0 0; min-height: 62px; resize: vertical; }
.ob-find { padding: 12px 0; border-top: 1px solid var(--line2); } .ob-find h3 { margin: 0; font-size: 14px; font-weight: 600; color: var(--ink); } .ob-find ul { margin: 5px 0 9px; padding-left: 18px; list-style: disc; font-size: 14px; color: var(--ink2); } .ob-find li { margin: 2px 0; }
.ob-pts { display: flex; gap: 6px; flex-wrap: wrap; } .ob-pts button { font: inherit; font-size: 13.5px; font-variant-numeric: tabular-nums; min-width: 44px; min-height: 38px; border: 1px solid var(--line); border-radius: var(--rs); background: var(--card); color: var(--ink); cursor: pointer; } .ob-pts button.on, .ob-day.on { border-color: var(--blue); background: var(--blue-l); color: var(--blue); font-weight: 600; }
.ob-opt { display: grid; gap: 7px; margin-top: 9px; } .ob-opt button { text-align: left; font: inherit; font-size: 13.5px; padding: 10px 12px; min-height: 42px; border: 1px solid var(--line); border-radius: var(--rs); background: var(--card); color: var(--ink); cursor: pointer; } .ob-opt button:hover { border-color: var(--blue); }
.ob-log { display: flex; gap: 12px; padding: 8px 0; border-top: 1px solid var(--line2); font-size: 13.5px; color: var(--ink2); } .ob-log:first-of-type { border-top: 0; } .ob-log time { flex: 0 0 52px; color: var(--mut); } .ob-log strong { color: var(--ink); font-weight: 600; } .ob-log > span { flex: 1; min-width: 0; }
.ob-days { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 8px; } .ob-day { border: 1px solid var(--line); border-radius: var(--rs); padding: 9px 11px; background: var(--card); color: var(--ink); font: inherit; font-size: 13px; text-align: left; cursor: pointer; min-height: 58px; } .ob-day:disabled { cursor: default; } .ob-day.off { opacity: .55; } .ob-day b { display: block; font-size: 14px; font-weight: 600; margin-top: 2px; }
.ob-chat { display: grid; grid-template-columns: 230px minmax(0, 1fr); border: 1px solid var(--line); border-radius: var(--rs); overflow: hidden; min-height: 380px; } .ob-side { border-right: 1px solid var(--line); } .ob-side button { display: block; width: 100%; text-align: left; font: inherit; font-size: 13.5px; padding: 10px 13px; border: 0; border-bottom: 1px solid var(--line2); background: var(--card); color: var(--ink); cursor: pointer; } .ob-side button.on { background: var(--blue-l); } .ob-side small { display: block; color: var(--mut); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .ob-side i { float: right; font-style: normal; background: var(--red); color: #fff; border-radius: 9px; font-size: 11.5px; padding: 1px 7px; }
.ob-talk { display: flex; flex-direction: column; min-width: 0; } .ob-msgs { flex: 1; max-height: 400px; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 7px; background: var(--bg); } .ob-m { max-width: 76%; padding: 8px 11px; border-radius: 10px; font-size: 14px; line-height: 1.4; background: var(--card); color: var(--ink); border: 1px solid var(--line); align-self: flex-start; } .ob-m.me { align-self: flex-end; background: var(--blue-l); } .ob-m small { display: block; font-size: 12px; color: var(--ok); margin-top: 3px; } .ob-in { display: flex; gap: 8px; padding: 10px; border-top: 1px solid var(--line); } .ob-in input { flex: 1; min-width: 0; }
.ob-say { margin: 6px 0; font-size: 14px; color: var(--ink2); } .ob-say strong { color: var(--ink); font-weight: 600; } .ob-tag { display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; padding: 7px 11px; border: 1px solid var(--line); border-radius: var(--rs); cursor: pointer; color: var(--ink); }
@media (max-width: 760px) { .ob-row { grid-template-columns: 1fr 1fr 1fr; } .ob-row > :first-child, .ob-row > :last-child { grid-column: 1 / -1; } .ob-chat { grid-template-columns: 1fr; } .ob-side { border-right: 0; max-height: 190px; overflow-y: auto; border-bottom: 1px solid var(--line); } }`;
const slotsOf = (c: OblCtx, hours: number[]) => { const l: { v: string; t: string }[] = []; for (let d = c.day; d < c.day + 9 && l.length < 14; d++) if (!c.closed(d)) hours.forEach((h) => { const a = (d - 1) * 24 + h; if (a > c.absHour) l.push({ v: String(a), t: `${d === c.day ? "dnes" : d === c.day + 1 ? "zítra" : c.dayName(d)} ${c.dateOf(d)} v ${h}:00` }); }); return l; };
type PageProps = { tab: OblTab; st: Obl; set: (fn: (s: Obl) => Obl) => void; c: OblCtx; onXp: (n: number, text: string) => void; onOpen?: () => void; near: string };
export function OblastPage(p: PageProps) {
  return <><style>{CSS}</style>{p.tab === "prodejny" ? <Stores {...p} /> : p.tab === "manazeri" ? <Managers {...p} /> : <Duty {...p} />}</>;
}

function Stores({ st, set, c, onXp, onOpen, near }: PageProps) {
  const [plan, setPlan] = useState<string | null>(null), [when, setWhen] = useState(""), [ahead, setAhead] = useState(true), [openId, setOpenId] = useState<string | null>(null);
  const cur = st.visits.find((v) => v.state === "Probíhá"), slots = slotsOf(c, [9, 13]);
  const patchV = (id: string, x: Partial<Visit>) => set((s) => ({ ...s, visits: s.visits.map((v) => (v.id === id ? { ...v, ...x } : v)) }));
  const total = (v: Visit) => Math.round((v.finds.reduce((n, f) => n + (f.pts ?? 0), 0) / Math.max(1, v.finds.length * 10)) * 100);
  const finish = (v: Visit, tone: "pochvala" | "naprava" | "znovu") => {
    const score = total(v), acc = Math.round((v.finds.reduce((n, f) => n + 1 - Math.abs((f.pts ?? 0) - rightPts(f)) / 10, 0) / v.finds.length) * 100), weak = v.finds.filter((f) => (f.pts ?? 0) < 8).length, bad = v.finds.some((f) => f.sev === 2);
    const fit = tone === "pochvala" ? !bad : weak > 0, xp = Math.round((acc - 60) / 2) + (fit ? 5 : -5);
    set((s) => ({ ...s, visits: s.visits.map((x) => (x.id === v.id ? { ...x, score, acc, xp, tone, state: weak && tone !== "pochvala" ? "Náprava" as const : "Hotovo" as const, due: c.absHour + (tone === "znovu" ? 48 : 72) } : x)), q: tone === "pochvala" ? { ...s.q, [v.store]: cap(qOf(s, v.store) + (bad ? -3 : 2)) } : s.q }));
    onXp(xp, `Kontrola ${short(v.store)}: ${score} bodů`); setOpenId(v.id);
  };
  const print = (v: Visit) => c.print(`Protokol z kontroly – ${v.store}`, `${c.dateOf(dayOf(v.at))} · ${v.ahead ? "ohlášená" : "neohlášená"} · ${c.mgr(v.store)}`,
    `<p><b>Výsledek: ${v.score} bodů ze 100, stupeň ${gradeOf(v.score ?? 0)} (${GRADE[gradeOf(v.score ?? 0)]})</b></p><table><thead><tr><th>Úsek</th><th>Zjištění</th><th>Body</th></tr></thead><tbody>${v.finds.map((f) => `<tr><td>${f.area}</td><td>${obsOf(f).map((o) => o.t).join("<br>")}</td><td>${f.pts} / 10</td></tr>`).join("")}</tbody></table>${v.note ? `<p>Poznámka: ${v.note.replace(/[<>&]/g, "")}</p>` : ""}<p>${v.tone === "pochvala" ? "Bez nápravy." : `Náprava do ${c.dateOf(dayOf(v.due ?? 0))}`}</p>`);
  const done = [...st.visits].reverse().filter((v) => v.score != null), rank = [...c.stores].sort((a, b) => (lastScore(st, b)?.score ?? -1) - (lastScore(st, a)?.score ?? -1));
  return (
    <>
      {cur && <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Kontrola: {short(cur.store)}</h2><p>Provází tě {c.mgr(cur.store)}. Každý úsek má 10 bodů. Drobnost stojí asi 2 body, závada 5.</p></div></div>
        {cur.finds.map((f, i) => <div key={i} className="ob-find"><h3>{f.area}</h3><ul>{obsOf(f).map((o, k) => <li key={k}>{o.t}</li>)}</ul>
          <div className="ob-pts" role="group" aria-label={`Body: ${f.area}`}>{PTS.map((n) => <button key={n} className={f.pts === n ? "on" : ""} aria-pressed={f.pts === n} onClick={() => patchV(cur.id, { finds: cur.finds.map((y, j) => (j === i ? { ...y, pts: n } : y)) })}>{n}</button>)}</div></div>)}
        <textarea className="ob-note" maxLength={400} aria-label="Poznámka do protokolu" placeholder="Poznámka do protokolu, třeba co pochválit nebo na co dát pozor" value={cur.note ?? ""} onChange={(e) => patchV(cur.id, { note: e.target.value })} />
        <div className="ob-act" style={{ marginTop: 12 }}>
          {([["naprava", "Uzavřít a dát 3 dny na nápravu"], ["znovu", "Uzavřít a dát 2 dny, pak kontrola znovu"], ["pochvala", "Uzavřít s pochvalou"]] as const).map(([k, t], i) => <button key={k} className={i ? "skip-button" : "start-button"} disabled={cur.finds.some((f) => f.pts == null)} onClick={() => finish(cur, k)}>{t}</button>)}
          <span className="muted-text">{cur.finds.some((f) => f.pts == null) ? `Zbývá ohodnotit: ${cur.finds.filter((f) => f.pts == null).length}` : `Celkem ${total(cur)} bodů ze 100, stupeň ${gradeOf(total(cur))}`}</span>
        </div>
      </section>}
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Prodejny v oblasti</h2><p>Seřazené podle bodů z poslední kontroly, ostatní čísla jsou za minulý týden. {c.mine} je dál tvoje, a když jsi na cestách, vede ji {c.deputy}.</p></div></div>
        {rank.map((s) => { const r = c.row(s), v = st.visits.find((x) => x.store === s && x.state === "Naplánováno"), l = lastScore(st, s); return (
          <div key={s} className="ob-row">
            <span><strong>{short(s)}</strong><small>{c.mgr(s)} · {c.km(s)} km</small></span>
            <span><small>Kontrola</small><br /><b className={l && (l.score ?? 0) < 75 ? "w" : ""}>{l ? `${l.score} b. (${gradeOf(l.score ?? 0)})` : "–"}</b></span>
            <span><small>Plnění plánu</small><br /><b className={r && r.plneni < 97 ? "w" : ""}>{r ? num(r.plneni, " %") : "–"}</b></span>
            <span><small>Odpisy</small><br /><b className={r && r.wo > 2 ? "w" : ""}>{r ? num(r.wo, " %") : "–"}</b></span>
            <span><small>Fronty</small><br /><b className={r && r.wait > 4 ? "w" : ""}>{r ? num(r.wait, " min") : "–"}</b></span>
            <span><small>Nemocnost</small><br /><b className={r && r.sick > 6 ? "w" : ""}>{r ? num(r.sick, " %") : "–"}</b></span>
            <span className="ob-act">
              {v ? <><small>Kontrola {c.dateOf(dayOf(v.at))} v {v.at % 24}:00</small><button className="skip-button" onClick={() => set((o) => ({ ...o, visits: o.visits.filter((x) => x.id !== v.id) }))}>Zrušit</button></>
                : plan === s ? <>
                    <select value={when || slots[0]?.v} onChange={(e) => setWhen(e.target.value)} aria-label="Kdy">{slots.map((x) => <option key={x.v} value={x.v}>{x.t}</option>)}</select>
                    <select value={ahead ? "a" : "n"} onChange={(e) => setAhead(e.target.value === "a")} aria-label="Ohlášení"><option value="a">ohlášeně</option><option value="n">bez ohlášení</option></select>
                    <button className="start-button" onClick={() => { const at = Number(when || slots[0]?.v); if (at > c.absHour) set((o) => ({ ...o, visits: [...o.visits, { id: uid(), store: s, at, ahead, state: "Naplánováno" as const, finds: [] }].slice(-60) })); setPlan(null); setWhen(""); }}>Potvrdit</button>
                  </>
                : <button className="skip-button" onClick={() => setPlan(s)}>Naplánovat kontrolu</button>}
              {s === near && onOpen && <button className="skip-button" onClick={onOpen}>Otevřít prodejnu</button>}
            </span>
          </div>); })}
      </section>
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Protokoly z kontrol</h2></div></div>
        {done.length ? done.slice(0, 15).map((v) => <div key={v.id} className="ob-log"><time>{c.dateOf(dayOf(v.at))}</time><span><strong>{short(v.store)}: {v.score} bodů, stupeň {gradeOf(v.score ?? 0)}</strong>{" "}({GRADE[gradeOf(v.score ?? 0)]}){v.state === "Náprava" ? `. Náprava běží do ${c.dateOf(dayOf(v.due ?? 0))}` : v.fixed != null ? `. Opraveno ${v.fixed} z ${v.finds.filter((f) => (f.pts ?? 0) < 8).length}` : ""}
          {openId === v.id && <><br />{v.finds.map((f) => { const x = (f.pts ?? 0) - rightPts(f); return <span key={f.area} style={{ display: "block", marginTop: 3 }}>{f.area}: {f.pts} bodů{Math.abs(x) >= 3 ? `. Tomáš by dal ${rightPts(f)}, byl jsi ${x > 0 ? "moc mírný" : "moc přísný"}` : ""}</span>; })}{v.note && <span style={{ display: "block", marginTop: 5 }}>Poznámka: {v.note}</span>}</>}</span>
          <span className="ob-act" style={{ flex: "0 0 auto" }}><button className="skip-button" onClick={() => setOpenId(openId === v.id ? null : v.id)}>{openId === v.id ? "Skrýt" : "Detail"}</button><button className="skip-button" onClick={() => print(v)}>Vytisknout</button></span></div>)
          : <div className="empty-employees">Zatím žádný protokol. Začni prodejnou, která má nejvyšší odpisy.</div>}
      </section>
    </>
  );
}

function Managers({ st, set, c, onXp }: PageProps) {
  const [who, setWho] = useState(c.stores[0]), [text, setText] = useState(""), [when, setWhen] = useState(""), [top, setTop] = useState<string[]>(["odpisy"]), [src, setSrc] = useState<Record<string, string>>({}), [mine, setMine] = useState<Record<string, string>>({});
  const box = useRef<HTMLDivElement | null>(null), msgs = st.msgs?.[who] ?? [], lastMs = msgs[msgs.length - 1]?.ms ?? 0, slots = slotsOf(c, [10, 14]);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; if (lastMs > (st.seen?.[who] ?? 0)) set((s) => ({ ...s, seen: { ...(s.seen ?? {}), [who]: lastMs } })); }, [who, lastMs]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = () => {
    const v = text.trim(); if (!v) return;
    const m = manOfStore(c, who), read = readMessage(v, "dm", [m], msgs.map((x) => ({ me: x.me, who, text: x.text, ms: x.ms })), c.nowMs);
    set((s) => ({ ...s, msgs: { ...(s.msgs ?? {}), [who]: [...(s.msgs?.[who] ?? []), { id: uid(), me: true, text: v, ms: c.nowMs }].slice(-80) }, out: read.closed ? s.out : [...(s.out ?? []), { id: uid(), store: who, src: v, read, dueMs: c.nowMs + (m.onDuty ? 12000 + Math.random() * 30000 : 60000 + Math.random() * 120000) }] }));
    setText("");
  };
  const meet = (st.meets ?? []).find((m) => m.state === "Probíhá" || m.state === "Naplánováno"), open = (st.needs ?? []).filter((n) => n.state === "Hledá se"), tasks = [...(st.tasks ?? [])].reverse().slice(0, 14);
  const by = (k: string) => { const t = TOPICS[k], l = c.stores.filter((s) => c.row(s)).sort((a, b) => ((c.row(a) as Row)[t.key] - (c.row(b) as Row)[t.key]) * (t.high ? 1 : -1)); return { best: l[0], worst: l[l.length - 1] }; };
  const choose = (m: Meet, k: string, i: number) => {
    const t = TOPICS[k], o = t.opts[i], { best, worst } = by(k); let due = c.day + 5; while (c.closed(due)) due++;
    const last = m.topics.every((x) => x === k || m.picks[x] != null);
    set((s) => ({ ...s, q: Object.fromEntries(c.stores.map((x) => [x, cap(qOf(s, x) + (x === worst ? o.q : x === best ? 0 : Math.sign(o.q)))])), tasks: o.task ? [...(s.tasks ?? []), { id: uid(), store: worst, text: o.task, from: "porada", made: c.day, due, state: "Zadáno" as const }] : s.tasks,
      meets: (s.meets ?? []).map((x) => (x.id === m.id ? { ...x, picks: { ...x.picks, [k]: i }, state: last ? "Hotovo" as const : x.state } : x)) }));
    onXp(o.xp, `Porada oblasti: ${t.name.toLowerCase()}`);
  };
  const move = (n: Need) => {
    const left = n.n - n.got.reduce((x, y) => x + y.n, 0), from = src[n.id] ?? options(n)[0]?.v; if (!from) return;
    let got: Need["got"][number];
    if (from === "moje") { const id = mine[n.id] ?? c.people(n.day)[0]?.id; if (!id) return; got = { from: c.mine, n: 1, names: c.lend([id], n.day, n.store) }; }
    else got = { from, n: Math.min(left, spare(st, from, n.day)) };
    const full = got.n >= left;
    set((s) => ({ ...s, needs: (s.needs ?? []).map((x) => (x.id === n.id ? { ...x, got: [...x.got, got], state: full ? "Vyřešeno" as const : x.state } : x)), q: { ...s.q, [n.store]: cap(qOf(s, n.store) + (full ? 4 : 1)), ...(from === "moje" ? {} : { [from]: cap(qOf(s, from) - 1) }) } }));
    if (full) onXp(6, `Výpomoc pro ${short(n.store)} sehnaná`);
    setMine((x) => { const y = { ...x }; delete y[n.id]; return y; }); setSrc((x) => { const y = { ...x }; delete y[n.id]; return y; });
  };
  const options = (n: Need) => [...c.stores.filter((s) => s !== n.store && spare(st, s, n.day) > 0).map((s) => ({ v: s, t: `${short(s)}: může poslat ${people4(spare(st, s, n.day))}` })), ...(c.people(n.day).length ? [{ v: "moje", t: `${c.mine}: někdo od tebe` }] : [])];
  return (
    <>
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Zprávy s manažery</h2><p>Ptej se na lidi, odpisy, fronty nebo tržby, nebo zadej úkol. Úkol se uloží níž a manažer ho splní do termínu, nebo taky ne.</p></div></div>
        <div className="ob-chat">
          <div className="ob-side">{c.stores.map((s) => { const l = st.msgs?.[s] ?? [], n = l.filter((m) => !m.me && m.ms > (st.seen?.[s] ?? 0)).length; return <button key={s} className={who === s ? "on" : ""} onClick={() => setWho(s)}>{n > 0 && who !== s && <i>{n}</i>}{c.mgr(s)}<small>{l.length ? l[l.length - 1].text : short(s)}</small></button>; })}</div>
          <div className="ob-talk">
            <div className="ob-msgs" ref={box}>{msgs.length ? msgs.map((m) => <div key={m.id} className={`ob-m${m.me ? " me" : ""}`}>{m.text}{m.done && <small>✓ {m.done}</small>}</div>) : <div className="empty-employees">{c.mgr(who)} vede prodejnu {short(who)}. Napiš třeba „Jak to jde?“ nebo „Kolik ti chybí lidí?“</div>}
              {(st.out ?? []).some((x) => x.store === who && x.dueMs - c.nowMs < 9000) && <div className="ob-m">píše…</div>}</div>
            <div className="ob-in"><input value={text} maxLength={400} aria-label={`Zpráva pro: ${c.mgr(who)}`} placeholder={`Zpráva pro: ${c.mgr(who)}`} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") send(); }} /><button className="start-button" disabled={!text.trim()} onClick={send}>Odeslat</button></div>
          </div>
        </div>
      </section>
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Lidi mezi prodejnami</h2><p>Komu chybí lidi a kdo může někoho poslat. Když pošleš někoho svého, vypadne u tebe ze směny a zapíše se mu výpomoc.</p></div></div>
        {open.length ? open.map((n) => { const left = n.n - n.got.reduce((x, y) => x + y.n, 0), o = options(n), v = src[n.id] ?? o[0]?.v; return (
          <div key={n.id} className="ob-log"><time>{c.dateOf(n.day)}</time><span><strong>{short(n.store)}</strong> potřebuje ještě {people4(left)}: {n.why}{n.got.length ? `. Zatím: ${n.got.map((g) => g.names ?? `${short(g.from)} ${g.n}`).join(", ")}` : ""}
            <span className="ob-act" style={{ marginTop: 7 }}>{o.length ? <>
              <select value={v} aria-label="Odkud" onChange={(e) => setSrc((x) => ({ ...x, [n.id]: e.target.value }))}>{o.map((x) => <option key={x.v} value={x.v}>{x.t}</option>)}</select>
              {v === "moje" && <select value={mine[n.id] ?? c.people(n.day)[0]?.id} aria-label="Koho" onChange={(e) => setMine((x) => ({ ...x, [n.id]: e.target.value }))}>{c.people(n.day).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.note})</option>)}</select>}
              <button className="start-button" onClick={() => move(n)}>Poslat</button></> : <span className="muted-text">Ten den nikdo nikoho postrádat nemůže.</span>}</span></span></div>); })
          : <div className="empty-employees">Teď nikomu lidi nechybí.</div>}
      </section>
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Porada oblasti</h2><p>Svolej manažery, vyber témata a na poradě rozhodni, co dál. Úkol dostane prodejna, která je na tom nejhůř.</p></div></div>
        {meet?.state === "Probíhá" ? meet.topics.map((k) => { const t = TOPICS[k], { best, worst } = by(k), done = meet.picks[k]; return <div key={k} className="ob-find"><h3>{t.name}</h3>
            <p className="ob-say"><strong>{c.mgr(best)}, {short(best)}:</strong> „{t.good}“</p><p className="ob-say"><strong>{c.mgr(worst)}, {short(worst)}:</strong> „{t.bad}“</p>
            {done != null ? <p className="ob-say">Rozhodl jsi: {t.opts[done].t}. {t.opts[done].r}</p> : <div className="ob-opt">{t.opts.map((o, i) => <button key={i} onClick={() => choose(meet, k, i)}>{o.t}</button>)}</div>}</div>; })
          : meet ? <div className="ob-act"><span style={{ fontSize: 14 }}>Porada je {c.dateOf(dayOf(meet.at))} v {meet.at % 24}:00. Témata: {meet.topics.map((k) => TOPICS[k].name.toLowerCase()).join(", ")}.</span><button className="skip-button" onClick={() => set((s) => ({ ...s, meets: (s.meets ?? []).filter((x) => x.id !== meet.id) }))}>Zrušit poradu</button></div>
          : <div className="ob-act">{Object.entries(TOPICS).map(([k, t]) => <label key={k} className="ob-tag"><input type="checkbox" checked={top.includes(k)} onChange={() => setTop((l) => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]))} />{t.name}</label>)}
              <select value={when || slots[0]?.v} aria-label="Kdy" onChange={(e) => setWhen(e.target.value)}>{slots.map((x) => <option key={x.v} value={x.v}>{x.t}</option>)}</select>
              <button className="start-button" disabled={!top.length} onClick={() => { const at = Number(when || slots[0]?.v); if (at > c.absHour) set((s) => ({ ...s, meets: [...(s.meets ?? []), { id: uid(), at, topics: top, state: "Naplánováno" as const, picks: {} }].slice(-20) })); setWhen(""); }}>Svolat poradu</button></div>}
      </section>
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Úkoly pro manažery</h2></div></div>
        {tasks.length ? tasks.map((k) => <div key={k.id} className="ob-log"><time>{c.dateOf(k.due)}</time><span><strong>{short(k.store)}:</strong> {k.text}</span><span style={{ flex: "0 0 auto" }}>{k.state}</span></div>) : <div className="empty-employees">Zatím jsi nic nezadal.</div>}
      </section>
    </>
  );
}

function Duty({ st, set, c, onXp }: PageProps) {
  const open = st.cases.filter((x) => x.pick == null && !x.late), today = st.duty?.[String(c.day)];
  const decide = (x: OCase, i: number) => {
    const o = CASES[x.k].opts[i];
    set((s) => ({ ...s, cases: s.cases.map((y) => (y.id === x.id ? { ...y, pick: i } : y)), q: { ...s.q, [x.store]: cap(qOf(s, x.store) + o.q) } }));
    onXp(o.xp, `Služba nad oblastí, ${short(x.store)}: ${CASES[x.k].title.toLowerCase()}`);
  };
  // Prohození dne: Tomáš většinou souhlasí. Na jeden den se ho jde zeptat jednou.
  const swap = (d: number) => {
    const me = st.duty?.[String(d)] === "ja", ask = `${c.dayName(d)} ${c.dateOf(d)}`, ok = hash(`${d}${me}`) % 10 < (me ? 7 : 8);
    const answer = me ? (ok ? "Jasně, ten den vezmu já." : "Ten den bohužel nemůžu, jsem v Praze. Musíš to vzít ty.") : ok ? "Budu rád, díky. Ten den je tvůj." : "Ten den mám domluvené schůzky na prodejnách, nech ho prosím mně.";
    set((s) => ({ ...s, duty: ok ? { ...(s.duty ?? {}), [String(d)]: me ? "tomas" as const : "ja" as const } : s.duty, tried: { ...(s.tried ?? {}), [String(d)]: answer } }));
    c.boss(me ? `Tomáši, vezmeš za mě oblast, ${ask}?` : `Tomáši, můžu si vzít oblast za tebe, ${ask}?`, answer);
  };
  const days = Array.from({ length: 14 }, (_, i) => c.day + i), said = Object.entries(st.tried ?? {}).filter(([k]) => Number(k) >= c.day).slice(-3);
  const past = st.cases.filter((x) => CASES[x.k] && (x.pick != null || x.late)).reverse().slice(0, 20);
  return (
    <>
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>{c.closed(c.day) ? "Dnes je zavřeno" : today === "ja" ? "Dnes máš oblast ty" : "Dnes má oblast Tomáš"}</h2><p>S Tomášem se střídáte. V tvůj den chodí rozhodnutí tobě, v jeho den je vyřídí on. {c.mine} vedeš pořád ty.</p></div></div>
        <div className="ob-days">{days.map((d) => { const w = st.duty?.[String(d)], shut = c.closed(d), no = shut || d === c.day || !!st.tried?.[String(d)]; return (
          <button key={d} className={`ob-day${shut ? " off" : w === "ja" ? " on" : ""}`} disabled={no} title={no ? undefined : w === "ja" ? "Požádat Tomáše, ať to vezme" : "Nabídnout Tomášovi, že to vezmeš"} onClick={() => swap(d)}>{c.dayName(d)} {c.dateOf(d)}<b>{shut ? "Zavřeno" : w === "ja" ? "Ty" : "Tomáš"}</b></button>); })}</div>
        <p className="muted-text" style={{ margin: "10px 0 0" }}>Klikni na den a Tomáš řekne, jestli ho prohodíte.</p>
        {said.map(([k, t]) => <p key={k} className="ob-say"><strong>Tomáš k {c.dateOf(Number(k))}</strong> „{t}“</p>)}
      </section>
      {open.map((x) => <section key={x.id} className="panel subpage-panel">
        <div className="panel-heading"><div><h2>{CASES[x.k].title}</h2><p>{c.mgr(x.store)}, {short(x.store)} · rozhodni do {x.due % 24}:00</p></div></div>
        <p style={{ margin: 0, fontSize: 14 }}>„{CASES[x.k].text}“</p>
        <div className="ob-opt">{CASES[x.k].opts.map((o, i) => <button key={i} onClick={() => decide(x, i)}>{o.t}</button>)}</div>
      </section>)}
      <section className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Co se rozhodlo</h2></div></div>
        {past.length ? past.map((x) => <div key={x.id} className="ob-log"><time>{c.dateOf(dayOf(x.at))}</time><span><strong>{x.by === "tomas" ? "Tomáš" : "Ty"}, {short(x.store)}:</strong> {CASES[x.k].title.toLowerCase()}. {x.late ? "Rozhodnutí nepřišlo včas." : `${CASES[x.k].opts[x.pick ?? 0].t}. ${CASES[x.k].opts[x.pick ?? 0].r}`}</span></div>) : <div className="empty-employees">Zatím se nic neřešilo.</div>}
      </section>
    </>
  );
}

/* ---------- Doručení odpovědí manažerů ---------- */
export function oblReplies(s: Obl, c: OblCtx, busy: Set<string>, post: (fn: (s: Obl) => Obl) => void) {
  (s.out ?? []).filter((x) => x.dueMs <= c.nowMs && !busy.has(x.id)).forEach((x) => {
    busy.add(x.id);
    const m = manOfStore(c, x.store), l = s.msgs?.[x.store] ?? [], used = l.filter((y) => !y.me).slice(-15).map((y) => y.text), deal = mgrDeal(s, c, x.store, x.read), plain = deal.text || say(m, x.read, { used });
    const put = (text: string) => { const id = uid(); post((o) => ({ ...o, out: (o.out ?? []).filter((y) => y.id !== x.id), msgs: { ...(o.msgs ?? {}), [x.store]: [...(o.msgs?.[x.store] ?? []), { id, me: false, text, ms: c.nowMs, done: deal.task ? "Uloženo v úkolech pro manažery" : undefined }].slice(-80) },
      tasks: deal.task ? [...(o.tasks ?? []), { id: `t${id}`, store: x.store, text: deal.task, from: "zpráva", made: c.day, due: deal.due ?? c.day + 3, state: "Zadáno" as const }] : o.tasks })); };
    if (deal.task) return put(plain);
    const hist = l.slice(-8).map((y) => `${y.me ? "Matyáš" : m.name}: ${y.text}`).join("\n");
    c.ai(m, x.read, hist, deal.text, "", used).then((t) => put(t ?? plain)).catch(() => put(plain));
  });
}
