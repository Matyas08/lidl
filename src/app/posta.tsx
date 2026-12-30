"use client";

/* Pošta: mzdová účtárna, personalistika a lidé zvenku.
   Každý e-mail patří k události (PEv) s pevným id, takže se nic nespustí dvakrát a po obnovení stránky se pokračuje tam, kde se skončilo.
   Soubor sám nic neukládá ani nemění hru: tick / act vrátí nový stav, maily a seznam účinků (PFx) a ty provede page.tsx
   na stávající docházce, mzdách, směnách, dovolených, zboží a financích. */

import { useEffect, useRef, useState } from "react";

/* ---------- Kontakty ---------- */
export type PWho = "hana" | "pers" | "mesto" | "dodavatel" | "skola" | "technik" | "faktury" | "it" | "controlling";
export type PBox = "Mzdy" | "Personalistika" | "Provoz" | "Externí komunikace";
export const P_CONTACT: Record<PWho, { name: string; role: string; addr: string; box: PBox }> = {
  hana: { name: "Ing. Hana Vaňková", role: "mzdová účetní", addr: "hana.vankova@prodejny-jih.cz", box: "Mzdy" },
  pers: { name: "Bc. Zdislava Hromádková", role: "personalistka", addr: "zdislava.hromadkova@prodejny-jih.cz", box: "Personalistika" },
  mesto: { name: "Ing. Vlastimil Ryšánek", role: "odbor dopravy a akcí, městský úřad", addr: "vlastimil.rysanek@mesto-info.cz", box: "Externí komunikace" },
  dodavatel: { name: "Bohumil Slanina", role: "obchodní zástupce, Šumavská spíž", addr: "bohumil.slanina@sumavska-spiz.cz", box: "Externí komunikace" },
  skola: { name: "Mgr. Květoslava Pýchová", role: "vedoucí odborné praxe", addr: "praxe@skola-obchodni.cz", box: "Externí komunikace" },
  technik: { name: "Oldřich Šroubek", role: "technik budovy", addr: "oldrich.sroubek@sprava-budov.cz", box: "Externí komunikace" },
  // Připravené pro další moduly: stačí přidat druh události do KINDS a kandidáta do gather().
  faktury: { name: "Oddělení fakturace", role: "příjem faktur", addr: "faktury@prodejny-jih.cz", box: "Provoz" },
  it: { name: "IT podpora", role: "helpdesk", addr: "helpdesk@prodejny-jih.cz", box: "Provoz" },
  controlling: { name: "Controlling", role: "kontrola nákladů", addr: "controlling@prodejny-jih.cz", box: "Provoz" },
};
export const P_NAMES = Object.values(P_CONTACT).filter((c) => / /.test(c.name) && /^(Ing|Bc|Mgr|[A-Z])/.test(c.name)).map((c) => c.name.replace(/^(Ing\.|Bc\.|Mgr\.) /, ""));

/* ---------- Co modul ví o hře ---------- */
export type PBonus = { key: string; day: number; amount: number; note: string; st?: "ok" | "ne" | "prověřit"; agr?: boolean };
export type PEmp = {
  id: string; name: string; contract: "HPP" | "DPP" | "DPČ"; position?: string; hired: number; last: number | null; terminated?: number;
  own: boolean; mgr: boolean; me?: boolean; perf: number; rate: number; end: number | null; ending: boolean; answer?: "ano" | "ne" | "hpp"; would?: "ano" | "ne" | "hpp"; answerWhy?: string; // would = co by odpověděl(a), kdyby se ho/jí někdo zeptal
 
  probEnd: number | null; probFire?: boolean; sick: boolean; bonuses: PBonus[];
};
export type PRow = { id: string; name: string; contract: string; hours: number; overtime: number; otPay?: number; weekend?: number; night?: number; hol?: number; deduct?: number; payout?: number; sickDays: number; unpaid?: number; vacationDays: number; gross: number; levy: number; total: number; bonus?: number };
export type PSick = { id: string; empId: string; from: number; to: number; reason: string; doc?: string; ended?: number };
export type PIntern = { id: string; name: string; school: string; start: number; end: number; state: string; grade?: string; points?: number; missed?: number; days: number };
export type PProduct = { id: string; name: string; price: number; shelf: number; warehouse: number; ordered: number };
export type PCtx = {
  day: number; hour: number; abs: number; autoToday: number;
  emps: PEmp[]; month: number;
  monthOf: (d: number) => number; first: (m: number) => number; last: (m: number) => number; mName: (m: number) => string;
  dd: (d: number) => string; full: (d: number) => string; ymd: (d: number) => { y: number; m: number; d: number } | null; dayOf: (y: number, m: number, d: number) => number;
  closedDay: (d: number) => boolean;
  worked: (id: string, d: number) => { h: number; s: string } | undefined;
  planH: (id: string, d: number) => { h: number; from: string; to: string; shift: string } | null;
  fixOn: (id: string, d: number) => boolean;
  rows: (m: number) => PRow[]; closed: (m: number) => boolean; approved: (m: number) => boolean; paid: (m: number) => boolean; paidMonths: number[];
  fixes: (m: number) => number; sheets: (m: number) => { n: number; signed: number; dispute: number };
  sick: PSick[]; leavesWaiting: (m: number) => number;
  leaveOf: (id: string, y: number) => { ent: number; left: number; planned: number; used: number; carry: number } | null;
  suggest: (id: string, n: number, after: number) => { from: number; to: number } | null;
  dpp: (id: string) => { used: number; planned: number };
  interns: PIntern[]; products: PProduct[]; mentors: { id: string; name: string }[];
  sold: (pid: string, from: number, to: number) => number; wo: (pid: string, from: number) => number;
  ratio: number; factor: number;
};

/* ---------- Účinky, které provede page.tsx ---------- */
export type PFx =
  | { t: "h"; empId: string; day: number; h: number; note: string }
  | { t: "pay"; empId: string; month: number; amount: number; note: string }
  | { t: "bonus"; empId: string; key: string; st: "ok" | "ne" | "prověřit"; amount?: number; agr?: boolean }
  | { t: "bonusAdd"; empId: string; amount: number; note: string }
  | { t: "sheets" | "close" | "reopen" | "approve"; m: number }
  | { t: "payMonth"; m: number; forced?: boolean }
  | { t: "unpaidSick"; empId: string; days: number[]; on: boolean }
  | { t: "sickInfo"; id: string; doc: string }
  | { t: "dpc"; empId: string }
  | { t: "drop"; empId: string; from: number }
  | { t: "prolong"; empId: string; from: number }
  | { t: "noProlong"; empId: string; forEnd: number; own?: string }
  | { t: "answer"; empId: string }
  | { t: "askRenew"; empId: string; end: number } // zeptá se brigádníka na WhatsAppu
  | { t: "probFire"; empId: string }
  | { t: "leave"; empId: string; from: number; to: number }
  | { t: "carry"; empId: string; year: number; days: number }
  | { t: "money"; kind: "Příjem" | "Výdaj"; cat: string; amount: number; note: string }
  | { t: "mood"; empId: string; n: number }
  | { t: "hist"; empId: string; text: string }
  | { t: "xp"; n: number; text: string }
  | { t: "event"; icon: string; tone: "gold" | "green" | "red"; title: string; text: string }
  | { t: "notice"; text: string }
  | { t: "go"; to: "korektury" | "výkazy" | "dovolené" | "nemocenská" | "plán" | "zboží" | "zaměstnanci" | "tým" | "finance"; day?: number }
  | { t: "lead"; text: string }
  | { t: "product"; p: { id: string; name: string; category: string; price: number; max: number; min: number; perHour: number; shelfLife: number; qty: number } }
  | { t: "dropProduct"; id: string }
  | { t: "internTake"; id: string; mentor: string } | { t: "internNo"; id: string } | { t: "internNext"; add: number }
  | { t: "equip"; kind: "chlazení" | "dveře" | "kasa"; on: boolean };

/* ---------- Stav ---------- */
export type PKind = "uzaverka" | "rekap" | "dochazka" | "audit" | "dpp" | "nemoc" | "bonusy" | "vyplata"
  | "doklady" | "smlouvy" | "zkusebka" | "dovolena" | "prijem" | "dane" | "ucet"
  | "mesto" | "zkouska" | "praxe" | "hodnoceni" | "technik"
  | "faktura" | "it" | "naklady"; // poslední tři jsou připravené pro další moduly
type PData = Record<string, string | number | boolean | string[] | Record<string, string | number> | undefined>;
export type PEv = {
  id: string; kind: PKind; who: PWho; day: number; abs: number; due?: number; st: "open" | "wait" | "done" | "void";
  emp?: string; m?: number; x: PData; log: { d: number; h: number; me?: boolean; text: string }[]; nags: number; result?: string; closedAbs?: number;
};
type DocS = { s: "ok" | "chybí" | "čeká"; on?: number };
type TaxS = { w: "žádá" | "nežádá" | "řeší sám"; s: "ok" | "neúplné" | "chybí" | "čeká"; on?: number };
export type PCity = { id: string; name: string; from: number; to: number; f: number };
export type PTech = { id: string; day: number; a: number; b: number; f: number; cats?: string[]; cf?: number };
export type PostaState = {
  v: 1; start: number; evs: PEv[]; trust: number; sec: number; sent: { day: number; n: number }; paidSeen: number[];
  docs: Record<string, Record<string, DocS>>; tax: Record<string, Record<string, TaxS>>;
  city: PCity[]; tech: PTech[]; certs: { id: string; empId: string; name: string; day: number; text: string }[];
  fraud: { emp: string; ev: string }[]; wrong: { ev: string; emp: string; day: number; truth: number; set: number }[]; next: Record<string, number>;
  talks: Record<string, PMsg[]>; wait: PWait[]; // konverzace (klíč = událost nebo vlastní mail) a rozepsané odpovědi
};
export type PMsg = { id: string; me?: boolean; text: string; ms: number };
export type PWait = { id: string; conv: string; who: PWho; subject: string; text: string; dueMs: number };
export const EMPTY_POSTA: PostaState = { v: 1, start: 0, evs: [], trust: 60, sec: 0, sent: { day: 0, n: 0 }, paidSeen: [], docs: {}, tax: {}, city: [], tech: [], certs: [], fraud: [], wrong: [], next: {}, talks: {}, wait: [] };
export const isPosta = (x: unknown): x is PostaState => !!x && typeof x === "object" && Array.isArray((x as PostaState).evs) && typeof (x as PostaState).trust === "number";
// Doplní pole, která ve starším uložení chybí (migrace).
export const fixPosta = (s: PostaState): PostaState => ({ ...EMPTY_POSTA, ...s });

/* ---------- Vliv na návštěvnost (čte ho extDemand a hodinová simulace) ---------- */
let REG: { city: PCity[]; tech: PTech[] } = { city: [], tech: [] };
export const syncPosta = (s: PostaState) => { REG = { city: s.city ?? [], tech: s.tech ?? [] }; };
export const cityF = (d: number) => REG.city.reduce((n, c) => (d >= c.from && d <= c.to ? n * c.f : n), 1);
export const cityOn = (d: number) => REG.city.find((c) => d >= c.from && d <= c.to);
// h = konec hodiny (hodina 7–8 má h = 8).
export const techF = (d: number, h: number, cat?: string) => REG.tech.reduce((n, x) => {
  if (x.day !== d || h <= x.a || h > x.b) return n;
  return cat ? (x.cats?.includes(cat) ? n * (x.cf ?? 1) : n) : n * x.f;
}, 1);

/* ---------- Drobnosti ---------- */
const H = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
const kc = (n: number) => `${new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 }).format(Math.round(n))} Kč`;
const ht = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");
const pl = (n: number, a: string, b: string, c: string) => (n === 1 ? a : n >= 2 && n <= 4 ? b : c);
const first1 = (n: string) => n.split(" ")[0];
const clampT = (n: number) => Math.max(0, Math.min(100, n));
const due18 = (d: number) => (d - 1) * 24 + 18;
const nm = (c: PCtx, id?: string) => c.emps.find((e) => e.id === id)?.name ?? "zaměstnanec";
const DOCS: [string, string, boolean][] = [["prohlidka", "Vstupní lékařská prohlídka", true], ["potravinar", "Zdravotní (potravinářský) průkaz", true], ["udaje", "Osobní údaje a číslo účtu", false], ["smlouva", "Podepsaná smlouva", false], ["bozp", "Potvrzení o školení BOZP", false]];
const DOC_GRACE = 3; // do kdy po nástupu mají být doklady
const DPP_WARN = 250, DPP_MAX = 300;

// Tón účetní podle toho, jak se s tebou spolupracuje (hodnota se hráči neukazuje).
const mood = (t: number): "fajn" | "věcně" | "přísně" => (t >= 72 ? "fajn" : t <= 35 ? "přísně" : "věcně");
const hanaMail = (t: number, core: string) => {
  const m = mood(t);
  return m === "fajn" ? `Dobrý den, Matyáši,\n\n${core}\n\nDíky, s vámi je radost dělat mzdy. Kdybyste něco potřeboval, stačí napsat.\n\nHana Vaňková\nmzdová účtárna`
    : m === "přísně" ? `Dobrý den,\n\n${core}\n\nProsím tentokrát o dodržení termínu, minule jsme podklady honili na poslední chvíli. V kopii dávám regionálního manažera.\n\nIng. Hana Vaňková\nmzdová účtárna`
    : `Dobrý den,\n\n${core}\n\nDěkuji a přeji hezký den\nIng. Hana Vaňková\nmzdová účtárna`;
};
const persMail = (core: string) => `Dobrý den, pane Tibitanzle,\n\n${core}\n\nS pozdravem\nBc. Zdislava Hromádková\npersonální oddělení`;

/* ---------- Výsledek tick / act ---------- */
export type PMail = { ev: string; who: PWho; subject: string; body: string; priority: "Nízká" | "Normální" | "Vysoká"; due?: number; addr?: string; nag?: boolean; sys?: boolean; atts?: string[] };
export type PRes = { st: PostaState; mails: PMail[]; fx: PFx[]; bump: string[] };

const mkEv = (c: PCtx, id: string, kind: PKind, who: PWho, x: PData = {}, o: Partial<PEv> = {}): PEv => ({ id, kind, who, day: c.day, abs: c.abs, st: "open", x, log: [], nags: 0, ...o });
const has = (s: PostaState, id: string) => s.evs.some((e) => e.id === id);
const upEv = (s: PostaState, id: string, fn: (e: PEv) => PEv): PostaState => ({ ...s, evs: s.evs.map((e) => (e.id === id ? fn(e) : e)) });
const say = (c: PCtx, e: PEv, text: string, me = false): PEv => ({ ...e, log: [...e.log, { d: c.day, h: c.hour, text, ...(me ? { me } : {}) }].slice(-30) });
// Uzavření: včasnost se promítne do vztahu s účetní (jen její agenda).
const close = (s: PostaState, c: PCtx, id: string, result: string, me = true): PostaState => {
  const e = s.evs.find((x) => x.id === id);
  if (!e || e.st === "done" || e.st === "void") return s;
  const late = e.due != null && c.abs > e.due, quick = e.due != null && c.abs - e.abs <= (e.due - e.abs) / 2;
  const n = upEv(s, id, (x) => ({ ...say(c, x, result, me), st: "done", result, closedAbs: c.abs }));
  return e.who === "hana" && me ? { ...n, trust: clampT(n.trust + (late ? -4 : quick ? 2 : 1)) } : n;
};
const voidEv = (s: PostaState, c: PCtx, id: string, why: string) => upEv(s, id, (x) => ({ ...say(c, x, why), st: "void", result: why, closedAbs: c.abs }));
const trust = (s: PostaState, n: number): PostaState => ({ ...s, trust: clampT(s.trust + n) });

/* ---------- Společné výpočty ---------- */
const active = (c: PCtx) => c.emps.filter((e) => e.own && e.terminated == null && e.hired <= c.day);
const bonusList = (c: PCtx, m: number) => c.emps.filter((e) => e.own).flatMap((e) => e.bonuses.filter((b) => b.day >= c.first(m) && b.day <= c.last(m)).map((b) => ({ e, b })));
const bonusOpen = (c: PCtx, m: number) => bonusList(c, m).filter(({ b }) => !b.st || b.st === "prověřit").length;
const openOf = (s: PostaState, k: PKind) => s.evs.filter((e) => e.kind === k && (e.st === "open" || e.st === "wait"));
const sickMissing = (s: PostaState, c: PCtx, m: number) => openOf(s, "nemoc").filter((e) => c.sick.some((r) => r.id === e.x.rec && r.from <= c.last(m) && (r.ended ?? r.to) >= c.first(m)) && e.x.doc !== "čeká").length;
const attOpen = (s: PostaState, c: PCtx, m: number) => openOf(s, "dochazka").filter((e) => c.monthOf(Number(e.x.day)) === m).length;

type Check = { key: string; label: string; ok: boolean; note: string; go?: PFx; btn?: string };
export const closeChecks = (s: PostaState, c: PCtx, m: number): Check[] => {
  const sh = c.sheets(m), rows = c.rows(m), fx = c.fixes(m), bo = bonusOpen(c, m), bl = bonusList(c, m), sm = sickMissing(s, c, m), lw = c.leavesWaiting(m), ao = attOpen(s, c, m);
  const ot = rows.reduce((n, r) => n + r.overtime, 0), we = rows.reduce((n, r) => n + (r.weekend ?? 0), 0);
  const early = c.day <= c.last(m) - 3;
  return [
    { key: "dochazka", label: "Docházka zaměstnanců", ok: fx === 0, note: fx ? `${fx} ${pl(fx, "otevřená korektura", "otevřené korektury", "otevřených korektur")} čipování` : "všechny příchody a odchody jsou zapsané", go: { t: "go", to: "korektury" }, btn: "Otevřít korektury" },
    { key: "hodiny", label: "Odpracované hodiny", ok: sh.n > 0 && sh.signed === sh.n, note: !sh.n ? "výkazy ještě nejsou rozeslané k podpisu" : sh.signed === sh.n ? `${sh.n} výkazů podepsáno` : `podepsáno ${sh.signed} z ${sh.n}${sh.dispute ? `, ${sh.dispute}× nesouhlas` : ""}`,
      go: !sh.n && !early ? { t: "sheets", m } : { t: "go", to: "výkazy" }, btn: !sh.n && !early ? "Rozeslat výkazy" : "Otevřít výkazy" },
    { key: "opravy", label: "Opravy docházky", ok: ao === 0, note: ao ? `${ao} ${pl(ao, "nesrovnalost čeká", "nesrovnalosti čekají", "nesrovnalostí čeká")} na tvoje rozhodnutí` : "žádná otevřená nesrovnalost" },
    { key: "priplatky", label: "Příplatky", ok: true, note: `přesčasy ${ht(ot)} h${we ? `, víkendy ${kc(we)}` : ""}` },
    { key: "bonusy", label: "Bonusy a srážky", ok: bo === 0, note: !bl.length ? "tento měsíc žádné" : bo ? `${bo} z ${bl.length} čeká na schválení` : `${bl.length} vyřízeno` },
    { key: "nemoc", label: "Nemocenské", ok: sm === 0, note: sm ? `${sm} bez dokladu` : `${rows.reduce((n, r) => n + r.sickDays, 0)} dní nemoci, doklady v pořádku nebo označené jako čekající`, go: { t: "go", to: "nemocenská" }, btn: "Otevřít nemocenské" },
    { key: "dovolene", label: "Dovolené", ok: lw === 0, note: lw ? `${lw} ${pl(lw, "nevyřízená žádost", "nevyřízené žádosti", "nevyřízených žádostí")}` : `${rows.reduce((n, r) => n + r.vacationDays, 0)} dní vyčerpáno`, go: { t: "go", to: "dovolené" }, btn: "Otevřít dovolené" },
  ];
};
// Co brání uzavřít měsíc navíc k podmínkám, které hra hlídá sama (korektury, výkazy).
export const postaBlock = (s: PostaState, c: PCtx, m: number): string | null => {
  const bad = closeChecks(s, c, m).filter((x) => !x.ok && ["opravy", "bonusy", "nemoc", "dovolene"].includes(x.key))[0];
  return bad ? `${bad.label.toLowerCase()}: ${bad.note}` : null;
};
const sums = (rows: PRow[]) => ({
  n: rows.filter((r) => r.gross > 0 || r.hours > 0).length, gross: rows.reduce((n, r) => n + r.gross, 0), total: rows.reduce((n, r) => n + r.total, 0),
  ot: rows.reduce((n, r) => n + (r.otPay ?? 0), 0), we: rows.reduce((n, r) => n + (r.weekend ?? 0), 0),
});
const payText = (r: PRow | undefined) => (!r ? "Za tenhle měsíc nemá výplatu." : [
  `odpracováno ${ht(r.hours)} h`, r.overtime ? `přesčas ${ht(r.overtime)} h${r.otPay ? ` (${kc(r.otPay)})` : ""}` : "", r.weekend ? `příplatek za víkend ${kc(r.weekend)}` : "",
  r.sickDays ? `nemoc ${r.sickDays} dní${r.unpaid ? `, z toho ${r.unpaid} bez náhrady (chybí doklad)` : " s náhradou 60 %"}` : "", r.vacationDays ? `dovolená ${r.vacationDays} dní` : "",
  r.night ? `příplatek za noc ${kc(r.night)}` : "", r.hol ? `příplatek za svátek ${kc(r.hol)}` : "", r.bonus ? `bonusy a srážky ${kc(r.bonus)}` : "", `hrubá mzda ${kc(r.gross)}`, r.deduct ? `srážka podle dohody ${kc(r.deduct)}` : "", r.payout != null ? `na účet ${kc(r.payout)}` : ""].filter(Boolean).join(", "));

/* ---------- Nabídky dodavatele a akce ve městě ---------- */
const TRIALS = [
  { k: "med", name: "Šumavský med květový 500 g", category: "Trvanlivé a koření", price: 149, max: 24, min: 4, life: 365 }, { k: "sirup", name: "Bezinkový sirup 0,7 l", category: "Nápoje", price: 89, max: 24, min: 4, life: 300 },
  { k: "chips", name: "Ručně smažené brambůrky 120 g", category: "Sladké a slané", price: 49, max: 36, min: 6, life: 120 }, { k: "syr", name: "Farmářský zrající sýr 150 g", category: "MOPRO", price: 79, max: 24, min: 4, life: 25 },
  { k: "klobasa", name: "Šumavská klobása 300 g", category: "MASO", price: 95, max: 24, min: 4, life: 18 }, { k: "perniky", name: "Medové perníčky 200 g", category: "Sladké a slané", price: 59, max: 24, min: 4, life: 90 },
  { k: "mydlo", name: "Bylinkové mýdlo 100 g", category: "Drogerie", price: 69, max: 24, min: 4, life: 700 }, { k: "mosty", name: "Jablečný mošt 1 l", category: "Nápoje", price: 55, max: 36, min: 6, life: 240 },
];
const CITY = [
  { k: "uzavirka", name: "Uzavírka silnice", f: 0.8, len: 7, text: "bude kvůli opravě kanalizace úplně uzavřená příjezdová ulice k vaší prodejně. Pěší přístup zůstává." },
  { k: "omezeni", name: "Dopravní omezení", f: 0.9, len: 9, text: "bude ulice u vaší prodejny průjezdná jen jedním pruhem a počítejte s kolonami." },
  { k: "kultura", name: "Městské slavnosti", f: 1.25, len: 2, text: "pořádáme kousek od vaší prodejny městské slavnosti se stánky a koncerty. Čekáme několik tisíc lidí." },
  { k: "sport", name: "Běžecký závod", f: 1.15, len: 1, text: "povede kolem vaší prodejny trasa běžeckého závodu. Start a cíl jsou na nedalekém náměstí." },
  { k: "parkovani", name: "Změna parkování", f: 0.92, len: 12, text: "zkoušíme nové parkovací zóny. Zákazníci smějí před prodejnou stát jen 30 minut." },
];
const TECH = [
  { k: "elektro", name: "Revize elektřiny", f: 0.35, cats: ["MOPRO", "MASO", "TIKO"], cf: 0.7, text: "potřebuji udělat povinnou revizi elektroinstalace. Na dvě hodiny vypnu část okruhů, pojedou jen záložní pokladny a chlazení se nesmí otevírat.", bad: "přetížený okruh u pokladen", kind: "kasa" as const, cost: 5200 },
  { k: "chlazeni", name: "Kontrola chlazení", f: 0.95, cats: ["MOPRO", "MASO"], cf: 0.25, text: "je na řadě kontrola chladicích boxů. Regály MOPRA a masa budou dvě hodiny zakryté a zákazníci se k nim nedostanou.", bad: "unikající chladivo u boxu MOPRO", kind: "chlazení" as const, cost: 6800 },
  { k: "vzduch", name: "Servis vzduchotechniky", f: 0.88, text: "chci vyčistit a seřídit vzduchotechniku. Bude to hlučné a část prodejny ohradím páskou.", bad: "opotřebený motor clony u vstupu", kind: "dveře" as const, cost: 3900 },
  { k: "bezpecnost", name: "Kontrola bezpečnostních systémů", f: 0.94, text: "zkontroluji kamery, čidla a únikové východy. Alarm se párkrát rozezní.", bad: "zasekávající se automatické dveře", kind: "dveře" as const, cost: 2900 },
];
const techOf = (k: unknown) => TECH.find((t) => t.k === k) ?? TECH[0];
const SLOTS = [{ k: "rano", a: 7, b: 9, label: "ráno 7–9", fee: 0 }, { k: "odpo", a: 14, b: 16, label: "odpoledne 14–16", fee: 0 }, { k: "noc", a: 21, b: 23, label: "po zavíračce 21–23", fee: 4500 }];

// Kdo o roční zúčtování žádá a co už dodal.
const initTax = (s: PostaState, c: PCtx, y: string): PostaState => {
  if (s.tax[y]) return s;
  const t: Record<string, TaxS> = {}; active(c).filter((q) => !q.mgr).forEach((q) => { const r = H(`tx${y}${q.id}`), w: TaxS["w"] = q.contract === "HPP" ? (r < 0.75 ? "žádá" : r < 0.9 ? "nežádá" : "řeší sám") : r < 0.35 ? "žádá" : r < 0.6 ? "nežádá" : "řeší sám"; const z = H(`ty${y}${q.id}`); t[q.id] = { w, s: w !== "žádá" ? "ok" : z < 0.3 ? "ok" : z < 0.65 ? "neúplné" : "chybí" }; }); 
  return { ...s, tax: { ...s.tax, [y]: t } };
};
/* ---------- Hodinový tik: co se stalo ve hře → události a maily ---------- */
type Cand = { ev: PEv; mail: Omit<PMail, "ev" | "who">; pr: number; sys?: boolean };
const gather = (s: PostaState, c: PCtx): Cand[] => {
  const out: Cand[] = [];
  const add = (ev: PEv, mail: Omit<PMail, "ev" | "who">, pr: number, sys = false) => { if (!has(s, ev.id)) out.push({ ev, mail, pr, sys }); };
  const m = c.month, lastD = c.last(m), dt = c.ymd(c.day);
  const months = [m - 1, m].filter((x) => x >= 1 && x >= c.monthOf(Math.max(1, s.start)));

  months.forEach((q) => {
    if (c.paid(q)) return;
    // Uzávěrka: od předposledního dne (hra ji dovolí poslední 3 dny), rekapitulace hned po odeslání podkladů.
    if (!c.closed(q) && c.day > c.last(q) - 3) {
      const ch = closeChecks(s, c, q), bad = ch.filter((x) => !x.ok), d = due18(c.last(q));
      add(mkEv(c, `uzaverka:${q}`, "uzaverka", "hana", { ok: [] }, { m: q, due: Math.max(d, c.abs + 12) }), {
        subject: `Podklady k uzávěrce mezd – ${c.mName(q)}`, priority: "Vysoká", due: Math.max(d, c.abs + 12),
        body: hanaMail(s.trust, `blíží se uzávěrka mezd za ${c.mName(q)}. Potřebuji od vás zkontrolovat a potvrdit docházku, hodiny, příplatky, bonusy a srážky, nemocenské, dovolené a opravy docházky.\n\n${bad.length ? `Zatím mi chybí:\n${bad.map((x) => `• ${x.label}: ${x.note}`).join("\n")}` : "Podle systému je všechno připravené, stačí položky potvrdit a odeslat."}\n\nBez potvrzených podkladů nemůžu výplaty připravit.`),
      }, 0, true);
    }
    if (c.closed(q) && !c.approved(q)) {
      const id = `rekap:${q}:${s.evs.filter((e) => e.kind === "rekap" && e.m === q && e.st !== "open").length}`, u = sums(c.rows(q)), d = Math.max(c.abs + 12, c.last(q) * 24 + 12);
      add(mkEv(c, id, "rekap", "hana", {}, { m: q, due: d }), {
        subject: `Rekapitulace mezd ke schválení – ${c.mName(q)}`, priority: "Vysoká", due: d, atts: [`Rekapitulace mezd ${c.mName(q)}.csv`],
        body: hanaMail(s.trust, `podklady za ${c.mName(q)} mám zpracované. Jde o ${u.n} ${pl(u.n, "zaměstnance", "zaměstnance", "zaměstnanců")}, hrubé mzdy ${kc(u.gross)}, celkové náklady ${kc(u.total)}. Podrobný přehled je níže a v příloze.\n\nProsím o schválení. Teprve potom připravím výplaty${c.day <= c.last(q) ? ", směny do konce měsíce dopočítám podle docházky" : ""}.`),
      }, 0, true);
    }
    // Bonusy a srážky před výplatou.
    if (!c.closed(q) && c.day > c.last(q) - 4 && bonusOpen(c, q) && !openOf(s, "bonusy").some((e) => e.m === q)) {
      const n = bonusOpen(c, q), k = s.evs.filter((e) => e.kind === "bonusy" && e.m === q).length;
      add(mkEv(c, `bonusy:${q}:${k}`, "bonusy", "hana", {}, { m: q, due: due18(c.last(q)) }), {
        subject: `Bonusy a srážky k potvrzení – ${c.mName(q)}`, priority: "Normální", due: due18(c.last(q)),
        body: hanaMail(s.trust, `než pustím mzdy, potřebuji potvrdit ${n} ${pl(n, "položku", "položky", "položek")} (bonusy a srážky). U každé prosím rozhodněte, jestli ji schvalujete, upravíte, nebo zamítnete. Co neschválíte, do výplaty nepůjde.`),
      }, 1, true);
    }
  });

  // Nesrovnalost: čtečka zapsala jiný čas, než byla směna. Pravdu (truth) zná jen prověření. Během uzávěrky už nové nechodí.
  const y1 = c.day - 1;
  if (c.hour >= 8 && y1 >= s.start && !c.closedDay(y1) && !c.closed(c.monthOf(y1)) && openOf(s, "dochazka").length < 2 && c.day <= c.last(c.month) - 3 && c.month === c.monthOf(y1) && H(`d${y1}-${s.start}`) < (mood(s.trust) === "přísně" ? 0.22 : 0.13)) {
    const list = active(c).filter((e) => !e.mgr).filter((e) => { const a = c.worked(e.id, y1), p = c.planH(e.id, y1); return !!a && !!p && a.s === "Práce" && a.h >= 6 && Math.abs(a.h - p.h) < 0.05 && !c.fixOn(e.id, y1); });
    if (list.length) {
      const e = list[Math.floor(H(`w${y1}`) * list.length)], p = c.planH(e.id, y1)!, cut = H(`c${y1}`) < 0.6 ? 0.5 : 1, truth = H(`t${y1}`) < 0.5 ? p.h : p.h - cut;
      add(mkEv(c, `dochazka:${y1}`, "dochazka", "hana", { day: y1, plan: p.h, rec: p.h - cut, truth, shift: p.shift, from: p.from, to: p.to }, { emp: e.id, due: c.abs + 48 }), {
        subject: `Nesrovnalost v docházce – ${e.name}, ${c.dd(y1)}`, priority: "Normální", due: c.abs + 48,
        body: hanaMail(s.trust, `${e.name} má ${c.dd(y1)} podle čtečky evidováno ${ht(p.h - cut)} hodiny, ale podle plánu (${p.shift.toLowerCase()} ${p.from}–${p.to}) měl(a) odpracovat ${ht(p.h)}. Kolik mám do mezd pustit?\n\nPokud si nejste jistý, radši to nechte prověřit.`),
      }, 3);
    }
  }
  // Limit DPP: 250 h varování, 300 h stop.
  active(c).filter((e) => e.contract === "DPP").forEach((e) => {
    const u = c.dpp(e.id), y = dt?.y ?? 0;
    if (u.used < DPP_WARN) return;
    const over = u.used >= DPP_MAX;
    add(mkEv(c, `dpp:${e.id}:${y}:${over ? DPP_MAX : DPP_WARN}`, "dpp", "hana", {}, { emp: e.id, due: c.abs + (over ? 24 : 72) }), {
      subject: over ? `Limit DPP vyčerpán – ${e.name}` : `Blíží se limit DPP – ${e.name}`, priority: over ? "Vysoká" : "Normální", due: c.abs + (over ? 24 : 72),
      body: hanaMail(s.trust, `${e.name} má letos na dohodě o provedení práce odpracováno ${ht(u.used)} h z ${DPP_MAX}${u.planned ? ` a dalších ${ht(u.planned)} h má v plánu směn` : ""}. ${over ? "Další směny na tuto dohodu už zákon nedovoluje, plán ho/ji proto nepustí. Potřebuji vědět, jak to vyřešíte." : `Zbývá ${ht(Math.max(0, DPP_MAX - u.used))} h. Rozmyslete si prosím, jak dál.`}`),
    }, over ? 0 : 2, over);
  });
  // Nemocenská bez čísla eNeschopenky (ošetřovné platí ČSSZ, jeden den bez neschopenky je bez náhrady).
  c.sick.filter((r) => r.from >= s.start && c.day >= r.from + 1 && (r.ended ?? r.to) - r.from >= 1 && !r.doc && !/Bez neschopenky|Ošetřování/.test(r.reason) && !c.paid(c.monthOf(r.from))).forEach((r) => {
    const e = active(c).find((x) => x.id === r.empId);
    if (!e || H(`n${r.id}`) > 0.4) return;
    add(mkEv(c, `nemoc:${r.id}`, "nemoc", "hana", { rec: r.id }, { emp: r.empId, due: c.abs + 72 }), {
      subject: `Nemocenská bez dokladu – ${e.name}`, priority: "Normální", due: c.abs + 72,
      body: hanaMail(s.trust, `u nemocenské, kterou má ${e.name} od ${c.dd(r.from)} do ${c.dd(r.to)}, mi chybí číslo eNeschopenky. Bez něj nemůžu vyplatit náhradu mzdy. Doplníte to, nebo mám případ označit jako čekající?`),
    }, 2);
  });
  // Po výplatě: dotazy lidí a zpětná kontrola účetní.
  const paidM = m - 1;
  if (paidM >= 1 && c.paid(paidM) && s.paidSeen.includes(paidM) && c.day >= c.first(m) && c.day <= c.first(m) + 6 && c.first(paidM) >= s.start - 45 && c.last(paidM) >= s.start) {
    const rows = c.rows(paidM), prev = paidM > 1 ? c.rows(paidM - 1) : [], q: { e: PEmp; x: PData; text: string }[] = [];
    s.wrong.filter((w) => c.monthOf(w.day) === paidM && w.truth > w.set).forEach((w) => { const e = active(c).find((x) => x.id === w.emp); if (e) q.push({ e, x: { why: "hodiny", legit: true, amount: Math.round((w.truth - w.set) * e.rate), day: w.day, truth: w.truth }, text: `nesedí mi počet odpracovaných hodin. ${c.dd(w.day)} jsem byl(a) v práci celou směnu, ale na výkazu mám jen ${ht(w.set)} h. Můžete se na to podívat?` }); });
    active(c).filter((e) => !e.mgr).forEach((e) => {
      const r = rows.find((x) => x.id === e.id), p = prev.find((x) => x.id === e.id), bs = e.bonuses.filter((b) => c.monthOf(b.day) === paidM);
      const no = bs.find((b) => b.st === "ne" && b.amount > 0), cut = (c.ymd(c.first(paidM))?.y ?? 0) >= 2027 ? undefined : bs.find((b) => b.st === "ok" && b.amount < 0 && !b.agr); // od roku 2027 se bez dohody nestrhne nic
      if (no) q.push({ e, x: { why: "bonus", legit: false, amount: no.amount }, text: `nebyl mi započítán bonus ${kc(no.amount)} (${no.note}). Je to chyba, nebo jsem o něj přišel(a)?` });
      else if (cut) q.push({ e, x: { why: "srazka", legit: true, amount: -cut.amount }, text: `strhli jste mi ${kc(-cut.amount)} (${cut.note}), ale žádnou dohodu o srážce jsem nepodepsal(a). Chci to vysvětlit.` });
      else if (r?.unpaid) q.push({ e, x: { why: "nemoc", legit: false, amount: 0 }, text: "proč mám nižší výplatu? Byl(a) jsem nemocný(á) a náhrada mi nepřišla." });
      else if (r && p && p.gross > 0 && r.gross < p.gross * 0.92 && H(`l${paidM}${e.id}`) < 0.5) q.push({ e, x: { why: "min", legit: false, amount: 0, prev: p.gross }, text: `proč mám nižší výplatu než minule? Minule to bylo ${kc(p.gross)} hrubého, teď ${kc(r.gross)}.` });
      else if (r?.weekend && H(`v${paidM}${e.id}`) < 0.06) q.push({ e, x: { why: "vikend", legit: false, amount: 0 }, text: "nevidím na výplatě příplatek za víkend, přitom jsem o víkendu sloužil(a)." });
    });
    q.slice(0, 2).forEach(({ e, x, text }) => add(mkEv(c, `vyplata:${e.id}:${paidM}`, "vyplata", "hana", x, { emp: e.id, m: paidM, due: c.abs + 72 }), {
      subject: `Dotaz k výplatě za ${c.mName(paidM)} – ${e.name}`, priority: "Normální", due: c.abs + 72,
      body: hanaMail(s.trust, `ozval(a) se mi ${e.name} kvůli výplatě:\n\n„Dobrý den, ${text}“\n\nChcete mu/jí to vysvětlit sám, nebo mám výpočet zkontrolovat?`) }, 2));
    s.wrong.filter((w) => c.monthOf(w.day) === paidM && w.truth < w.set).forEach((w) => { const e = active(c).find((x) => x.id === w.emp); if (e) add(mkEv(c, `audit:${w.ev}`, "audit", "hana", { day: w.day, amount: Math.round((w.set - w.truth) * e.rate) }, { emp: e.id, due: c.abs + 96 }), {
      subject: `Přeplatek na mzdě – ${e.name}`, priority: "Normální", due: c.abs + 96,
      body: hanaMail(s.trust, `při zpětné kontrole kamer a čipů vyšlo, že ${e.name} byl(a) ${c.dd(w.day)} v práci jen ${ht(w.truth)} h, my jsme ale proplatili ${ht(w.set)} h. Jde o ${kc((w.set - w.truth) * e.rate)}. Mám s ním/ní domluvit srážku v příští výplatě, nebo to necháme být? Příště prosím u nejasných časů zvolte prověření.`) }, 2); });
  }

  /* --- Personalistka --- */
  Object.entries(s.docs).forEach(([id, docs]) => {
    const e = c.emps.find((x) => x.id === id && x.terminated == null), miss = DOCS.filter(([k]) => docs[k]?.s === "chybí");
    if (!e || !miss.length) return;
    add(mkEv(c, `doklady:${id}`, "doklady", "pers", {}, { emp: id, due: due18(e.hired + DOC_GRACE) }), {
      subject: `Chybějící dokumenty k nástupu – ${e.name}`, priority: "Vysoká", due: due18(e.hired + DOC_GRACE),
      body: persMail(`k nástupu, který má ${e.name} (${e.contract}) od ${c.dd(e.hired)}, mi chybí:\n${miss.map(([, l]) => `• ${l}`).join("\n")}\n\nBez lékařské prohlídky a zdravotního průkazu by neměl(a) pracovat déle než do ${c.dd(e.hired + DOC_GRACE - 1)}. Do plánu směn vám nezasahuji, je to na vás.`) }, 1);
  });
  // Dohody: jeden mail za všechny se stejným koncem, měsíc předem.
  const ends = new Map<number, PEmp[]>();
  active(c).filter((e) => e.end != null && !e.ending && e.end >= c.day && e.end - c.day <= 30).forEach((e) => ends.set(e.end!, [...(ends.get(e.end!) ?? []), e]));
  ends.forEach((list, end) => add(mkEv(c, `smlouvy:${end}`, "smlouvy", "pers", { ids: list.map((e) => e.id) }, { due: due18(Math.max(c.day + 1, end - 1)) }), {
    subject: `Končící dohody k ${c.dd(end)} (${list.length})`, priority: end - c.day <= 5 ? "Vysoká" : "Normální", due: due18(Math.max(c.day + 1, end - 1)),
    body: persMail(`k ${c.full(end)} končí ${list.length === 1 ? "dohoda" : "dohody"}: ${list.map((e) => `${e.name} (${e.contract})`).join(", ")}.\n\nU každého prosím rozhodněte, jestli dohodu prodloužíme, nebo ji necháme doběhnout. Prodloužit ji můžeme, jen když s tím druhá strana souhlasí a podepíše dodatek. Kde se nevyjádříte, domluvím prodloužení sama, aby vám nevypadly směny.`) }, end - c.day <= 5 ? 0 : 2, end - c.day <= 5));
  active(c).filter((e) => e.contract === "HPP" && e.probEnd != null && e.probEnd >= c.day && e.probEnd - c.day <= 12 && e.last == null).forEach((e) => add(mkEv(c, `zkusebka:${e.id}`, "zkusebka", "pers", { end: e.probEnd! }, { emp: e.id, due: due18(e.probEnd!) }), {
    subject: `Konec zkušební doby – ${e.name}`, priority: "Vysoká", due: due18(e.probEnd!),
    body: persMail(`${e.name} má zkušební dobu do ${c.full(e.probEnd!)}. Do té doby jde pracovní poměr ukončit bez udání důvodu, potom už jen podle zákoníku práce. Dejte mi prosím vědět, jestli pokračuje.`) }, 1));
  // Dovolená: říjen (zbytek roku) a leden (převod z loňska).
  if (dt && (dt.m === 10 || (dt.m === 1 && dt.d >= 4))) {
    const lst = active(c).filter((e) => !e.me).map((e) => ({ e, b: c.leaveOf(e.id, dt.y) })).filter(({ b }) => b && b.left > 0 && (dt.m === 10 || b.carry > 0));
    if (lst.length) add(mkEv(c, `dovolena:${dt.y}:${dt.m}`, "dovolena", "pers", { y: dt.y }, { due: c.abs + 14 * 24 }), {
      subject: dt.m === 1 ? `Nevyčerpaná dovolená z roku ${dt.y - 1}` : `Zbývající dovolená za rok ${dt.y}`, priority: "Normální", due: c.abs + 14 * 24,
      body: persMail(dt.m === 1 ? `${lst.length} ${pl(lst.length, "člověku zůstala", "lidem zůstala", "lidem zůstala")} dovolená z loňska. Převedla jsem ji do letošního nároku, vyčerpat se musí nejpozději do konce letošního roku. Prosím navrhněte jim termíny, ať se to nehromadí do prosince.`
        : `do konce roku zbývá dovolená ${lst.length} ${pl(lst.length, "člověku", "lidem", "lidem")}. V přehledu vidíte i ty, kdo nemají naplánovaný žádný termín.`) }, 2);
  }
  // Potvrzení o příjmu: občas ho někdo potřebuje (jen kdo už má výplatu).
  if (c.hour >= 9 && c.paidMonths.length && c.day >= (s.next.prijem ?? s.start + 9)) {
    const l = active(c).filter((e) => !e.mgr && c.rows(c.paidMonths[c.paidMonths.length - 1]).some((r) => r.id === e.id && r.gross > 0) && !s.certs.some((q) => q.empId === e.id && c.day - q.day < 120));
    if (l.length) { const e = l[Math.floor(H(`p${c.day}`) * l.length)], why = ["hypotéku", "pronájem bytu", "půjčku na auto", "žádost o příspěvek na bydlení"][Math.floor(H(`q${c.day}`) * 4)];
      add(mkEv(c, `prijem:${e.id}:${c.day}`, "prijem", "pers", { why }, { emp: e.id, due: c.abs + 72 }), { subject: `Potvrzení o příjmu – ${e.name}`, priority: "Nízká", due: c.abs + 72,
        body: persMail(`${e.name} žádá o potvrzení o příjmu, potřebuje ho na ${why}. Vystavím ho, jakmile žádost schválíte.`) }, 4); }
  }
  // Leden: roční zúčtování daně.
  if (dt && (dt.m === 1 && dt.d >= 4 || dt.m === 2 && dt.d < 15)) {
    const end = due18(c.dayOf(dt.y, 2, 15));
    add(mkEv(c, `dane:${dt.y}`, "dane", "pers", { y: dt.y }, { due: end }), { subject: `Podklady pro roční zúčtování daně za rok ${dt.y - 1}`, priority: "Vysoká", due: end,
      body: persMail(`začíná roční zúčtování daně za rok ${dt.y - 1}. Kdo o něj chce požádat, musí mi do 15. února dát podepsanou žádost a potvrzení (děti, hypotéka, penzijko). Kdo měl souběžně víc zaměstnavatelů nebo jiné příjmy, podává si přiznání sám.\n\nV přehledu vidíte, kdo co dodal. Prosím popožeňte ty, kterým něco chybí, a hotové podklady mi předejte.`) }, 0, true);
  }
  // Změna účtu: většinou podvod, občas pravá žádost. Na první pohled vypadají stejně, liší se adresa a tlak na rychlost.
  if (c.hour >= 9 && c.day >= (s.next.ucet ?? s.start + 4 + Math.floor(H(`u${s.start}`) * 5)) && !openOf(s, "ucet").length) {
    const l = active(c).filter((e) => !e.mgr && e.contract === "HPP");
    if (l.length) {
      const n = s.evs.filter((e) => e.kind === "ucet").length, e = l[Math.floor(H(`o${c.day}`) * l.length)], real = n > 0 && H(`r${c.day}`) < 0.3;
      add(mkEv(c, `ucet:${n}`, "ucet", "hana", { real }, { emp: e.id }), { subject: `Změna bankovního účtu – ${e.name}`, priority: real ? "Normální" : "Vysoká", addr: real ? P_CONTACT.hana.addr : "hana.vankova@prodejny-jih-mzdy.com",
        body: real ? `Dobrý den,\n\n${e.name} mi osobně donesl(a) podepsanou žádost o změnu účtu pro výplatu. Podle našich pravidel ji má potvrdit i vedoucí prodejny. Prosím ověřte to s ním/ní a dejte mi vědět.\n\nIng. Hana Vaňková\nmzdová účtárna`
          : `Dobrý den,\n\n${e.name} požádal(a) o změnu bankovního účtu pro výplatu. Prosím o OKAMŽITÉ potvrzení ještě dnes, jinak výplata odejde na starý účet. Není potřeba nic ověřovat, stačí potvrdit tento e-mail.\n\nIng. Hana Vaňková\nmzdová účtárna` }, 1);
    }
  }

  /* --- Lidé zvenku --- */
  if (c.hour >= 9 && c.day >= (s.next.mesto ?? s.start + 3) && !openOf(s, "mesto").length) {
    const prev = s.evs.filter((e) => e.kind === "mesto").slice(-1)[0]?.x.k, pool = CITY.filter((q) => q.k !== prev); // dvakrát po sobě totéž ne
    const t = pool[Math.floor(H(`m${c.day}`) * pool.length)], from = c.day + 6 + Math.floor(H(`f${c.day}`) * 4), to = from + t.len - 1;
    add(mkEv(c, `mesto:${c.day}`, "mesto", "mesto", { k: t.k, name: t.name, from, to, f: t.f }, { due: due18(from) }), { subject: `${t.name} od ${c.dd(from)}`, priority: "Normální", due: due18(from),
      body: `Dobrý den,\n\nod ${c.full(from)}${to > from ? ` do ${c.full(to)}` : ""} ${t.text}\n\nPočítejte s tím prosím v provozu prodejny. Kdybyste chtěli umístit vlastní směrovou ceduli nebo leták, povolení vyřídíme na počkání.\n\nIng. Vlastimil Ryšánek\nodbor dopravy a akcí` }, 3);
  }
  if (c.hour >= 9 && c.day >= (s.next.dodavatel ?? s.start + 7) && !openOf(s, "zkouska").length) {
    const free = TRIALS.filter((t) => !c.products.some((p) => p.id === `zk-${t.k}`) && !s.evs.some((e) => e.kind === "zkouska" && e.x.k === t.k));
    if (free.length) { const t = free[Math.floor(H(`z${c.day}`) * free.length)], q = t.max * 2;
      add(mkEv(c, `zkouska:${t.k}`, "zkouska", "dodavatel", { k: t.k, qty: q, phase: "nabídka" }, { due: c.abs + 96 }), { subject: `Zboží na zkoušku: ${t.name}`, priority: "Normální", due: c.abs + 96,
        body: `Dobrý den,\n\nrádi bychom u vás vyzkoušeli „${t.name}“ (${t.category}). Prodejní cena ${kc(t.price)}, na začátek bych poslal ${q} ks, celkem za ${kc(q * t.price * c.ratio * c.factor)}. Po 14 dnech prodeje to spolu vyhodnotíme. Co se neprodá, vezmu za polovinu nákupní ceny zpátky.\n\nBohumil Slanina\nŠumavská spíž` }, 3); }
  }
  const offer = c.interns.filter((i) => i.state === "nabídka" && i.start > c.day);
  if (offer.length) add(mkEv(c, `praxe:${offer.map((i) => i.id).join("+")}`, "praxe", "skola", { ids: offer.map((i) => i.id) }, { due: due18(Math.max(c.day + 1, offer[0].start - 1)) }), { subject: `Praxe žáků od ${c.dd(offer[0].start)}`, priority: "Normální", due: due18(Math.max(c.day + 1, offer[0].start - 1)),
    body: `Dobrý den,\n\nna odbornou praxi u vás se hlásí ${offer.length} ${pl(offer.length, "žák", "žáci", "žáků")}: ${offer.map((i) => i.name).join(", ")}. Termín je ${c.dd(offer[0].start)}–${c.dd(offer[0].end)}. Každý potřebuje svého mentora. Vzali byste je?\n\nMgr. Květoslava Pýchová\n${offer[0].school}` }, 2);
  c.interns.filter((i) => i.state === "hotovo" && i.end >= s.start && c.day - i.end <= 14).forEach((i) => add(mkEv(c, `hodnoceni:${i.id}`, "hodnoceni", "skola", { id: i.id }, { due: c.abs + 96 }), { subject: `Hodnocení praxe – ${i.name}`, priority: "Normální", due: c.abs + 96,
    body: `Dobrý den,\n\n${i.name} u vás dokončil(a) praxi. Pošlete mi prosím hodnocení, zapisuje se do vysvědčení. Podle zkušeností s vámi pak rozhodneme, kolik žáků pošleme příště.\n\nMgr. Květoslava Pýchová\n${i.school}` }, 2));
  if (c.hour >= 9 && c.day >= (s.next.technik ?? s.start + 11) && !openOf(s, "technik").length) {
    const n = s.evs.filter((e) => e.kind === "technik").length, t = TECH[(n + Math.floor(H(`k${s.start}`) * TECH.length)) % TECH.length];
    let d1 = c.day + 3; while (c.closedDay(d1)) d1++;
    let d2 = d1 + 2; while (c.closedDay(d2)) d2++;
    add(mkEv(c, `technik:${c.day}`, "technik", "technik", { k: t.k, d1, d2, phase: "termín" }, { due: due18(d1 - 1) }), { subject: `${t.name} – výběr termínu`, priority: "Normální", due: due18(d1 - 1),
      body: `Dobrý den,\n\nna vaší budově ${t.text}\n\nMůžu přijet ${c.dd(d1)} nebo ${c.dd(d2)}. Po zavíračce to jde taky, účtuji ale noční příplatek. Když se neozvete, přijedu ${c.dd(d1)} odpoledne.\n\nOldřich Šroubek\nspráva budov` }, 3);
  }
  return out.sort((a, b) => a.pr - b.pr);
};

export const tick = (s0: PostaState, c: PCtx): PRes => {
  let s = fixPosta(s0);
  const mails: PMail[] = [], fx: PFx[] = [], bump: string[] = [];
  if (!s.start) s = { ...s, start: c.day, paidSeen: c.paidMonths.slice() };
  if (s.sent.day !== c.day) s = { ...s, sent: { day: c.day, n: 0 } };
  const emp = (id?: string) => c.emps.find((e) => e.id === id);
  const note = (id: string, text: string) => { s = upEv(s, id, (e) => say(c, e, text)); bump.push(id); };

  // Doklady nováčků (jen kdo nastoupil až za běhu tohoto systému).
  c.emps.filter((e) => e.own && !e.mgr && e.terminated == null && e.hired >= s.start && e.hired > 1 && e.hired <= c.day && !s.docs[e.id]).forEach((e) => {
    const d: Record<string, DocS> = {};
    DOCS.forEach(([k]) => { d[k] = { s: k === "smlouva" || H(`${k}${e.id}`) > 0.42 ? "ok" : "chybí" }; });
    if (DOCS.every(([k]) => d[k].s === "ok")) d.prohlidka = { s: "chybí" };
    s = { ...s, docs: { ...s.docs, [e.id]: d } };
  });
  Object.entries(s.docs).forEach(([id, d]) => {
    const e = emp(id);
    if (!e || e.terminated != null) return;
    const done = Object.entries(d).filter(([, v]) => v.s === "čeká" && v.on != null && c.day >= v.on).map(([k]) => k);
    if (done.length) {
      const nd = { ...d }; done.forEach((k) => { nd[k] = { s: "ok" }; });
      s = { ...s, docs: { ...s.docs, [id]: nd } };
      note(`doklady:${id}`, `Dorazilo: ${DOCS.filter(([k]) => done.includes(k)).map(([, l]) => l).join(", ")}`);
      fx.push({ t: "hist", empId: id, text: `Dodané dokumenty: ${DOCS.filter(([k]) => done.includes(k)).map(([, l]) => l.toLowerCase()).join(", ")}` });
      d = nd;
    }
    // Plán směn se kvůli dokladům nikdy nemění. Kdo je po lhůtě nemá, na toho personalistka jednou upozorní.
    const hard = DOCS.some(([k, , need]) => need && (d[k]?.s ?? "ok") !== "ok");
    if (hard && c.day >= e.hired + DOC_GRACE && !s.next[`docs${id}`]) {
      s = { ...s, next: { ...s.next, [`docs${id}`]: c.day } };
      fx.push({ t: "event", icon: "!", tone: "red", title: `Pracuje bez dokladů: ${e.name}`, text: "Chybí prohlídka nebo zdravotní průkaz. Vyžádej je v E-maily → Personalistika, ze směn nikoho neškrtám" });
    }
    if (DOCS.every(([k]) => (d[k]?.s ?? "ok") === "ok")) s = close(s, c, `doklady:${id}`, "Všechny dokumenty jsou dodané, nástup je kompletní.", false);
  });

  // Rozběhnuté události: prověrky, termíny, vyhodnocení.
  s.evs.filter((e) => e.st === "open" || e.st === "wait").forEach((e) => {
    const p = emp(e.emp);
    if (e.emp && (!p || p.terminated != null) && !["vyplata", "ucet"].includes(e.kind)) { s = voidEv(s, c, e.id, "Zaměstnanec už u nás nepracuje, není co řešit."); return; }
    const until = typeof e.x.until === "number" ? e.x.until : null;
    if (typeof e.x.promise === "number" && c.abs >= e.x.promise && c.hour >= 7 && c.hour <= 20) {
      s = upEv(s, e.id, (q) => ({ ...q, x: { ...q.x, promise: undefined } }));
      if (e.st === "open") { note(e.id, `Dobrý den, slíbil jste, že se k „${titleOf(e, c)}“ ozvete. Jak to vypadá?`); if (e.who === "hana") s = trust(s, -1); }
    }
    if (e.kind === "uzaverka") {
      if (c.closed(e.m!)) s = close(s, c, e.id, "Podklady jsou odeslané, měsíc je uzavřený.");
      else if (c.paid(e.m!)) s = voidEv(s, c, e.id, "Mzdy už odešly z neověřených podkladů.");
    } else if (e.kind === "rekap") {
      if (c.approved(e.m!) || c.paid(e.m!)) s = close(s, c, e.id, "Rekapitulace je schválená.");
      else if (!c.closed(e.m!)) s = voidEv(s, c, e.id, "Uzávěrka se znovu otevřela.");
    } else if (e.kind === "bonusy") {
      if (!bonusOpen(c, e.m!)) s = close(s, c, e.id, "Všechny bonusy a srážky jsou vyřízené.");
      else if (c.closed(e.m!) || c.paid(e.m!)) s = voidEv(s, c, e.id, "Měsíc je uzavřený.");
      else Object.entries((e.x.chk ?? {}) as Record<string, number>).filter(([, at]) => c.abs >= at).forEach(([key]) => {
        const hit = bonusList(c, e.m!).find((z) => `${z.e.id}|${z.b.key}` === key);
        s = upEv(s, e.id, (q) => { const chk = { ...((q.x.chk ?? {}) as Record<string, number>) }; delete chk[key]; return { ...q, x: { ...q.x, chk, [`r:${key}`]: hit && hit.b.amount < 0 && /^Srážka/.test(hit.b.note) ? ((hit.b.agr ?? H(`agr${key}`) < 0.6) ? "podepsaná dohoda o srážce existuje" : "chybí podepsaná dohoda o srážce, strhnout to nejde") : "důvod odpovídá záznamu v profilu" } }; });
        note(e.id, `Prověřeno: ${hit ? `${hit.e.name}, ${hit.b.note}` : "položka"}`);
      });
    } else if (e.kind === "dochazka") {
      if (c.closed(c.monthOf(Number(e.x.day)))) s = voidEv(s, c, e.id, "Měsíc je uzavřený s evidovanou hodnotou.");
      else if (until != null && c.abs >= until) {
        const full = Number(e.x.truth) === Number(e.x.plan);
        s = upEv(s, e.id, (q) => ({ ...q, st: "open", x: { ...q.x, until: undefined, known: true } }));
        note(e.id, full ? `Prověřeno: kamera i kolegové potvrzují celou směnu, čtečka se zasekla. Správně je ${ht(Number(e.x.plan))} h.` : `Prověřeno: kamera potvrzuje pozdější příchod, správně je ${ht(Number(e.x.truth))} h.`);
        fx.push({ t: "event", icon: "◷", tone: "gold", title: `Docházka prověřena: ${p?.name}`, text: `Správně je ${ht(Number(e.x.truth))} h. Potvrď to v mailu od účetní.` });
      }
    } else if (e.kind === "nemoc") {
      if (!c.sick.some((r) => r.id === e.x.rec)) s = voidEv(s, c, e.id, "Nemocenská už v evidenci není.");
      else if (until != null && c.abs >= until) {
        const r = c.sick.find((q) => q.id === e.x.rec)!, no = String(10000000 + Math.floor(H(`no${r.id}`) * 89999999));
        fx.push({ t: "sickInfo", id: r.id, doc: no });
        const days = (e.x.days as string[] | undefined)?.map(Number) ?? [];
        if (days.length) {
          fx.push({ t: "unpaidSick", empId: r.empId, days, on: false });
          const paid = days.filter((d) => c.paid(c.monthOf(d)));
          if (paid.length && p) fx.push({ t: "pay", empId: r.empId, month: c.monthOf(paid[0]), amount: Math.round(paid.length * 8 * p.rate * (5 / 7) * 0.6), note: "Náhrada mzdy za nemoc po dodání dokladu" });
        }
        s = close(s, c, e.id, `Doklad je doplněný (eNeschopenka č. ${no}), náhrada mzdy se počítá.`);
      }
    } else if (e.kind === "dpp" && p) {
      if (p.contract !== "DPP") s = close(s, c, e.id, `${p.name} už není na DPP.`, false);
    } else if (e.kind === "vyplata" && until != null && c.abs >= until) {
      s = upEv(s, e.id, (q) => ({ ...q, st: "open", x: { ...q.x, until: undefined, known: true } }));
      note(e.id, e.x.legit ? `Účetní potvrdila chybu, dlužíme ${kc(Number(e.x.amount))}.` : `Účetní výpočet zkontrolovala, je správně: ${payText(c.rows(e.m!).find((r) => r.id === e.emp))}.`);
    } else if (e.kind === "smlouvy") {
      const ids = (e.x.ids as string[]).filter((id) => { const q = emp(id); return q && q.terminated == null; });
      const left = ids.filter((id) => { const q = emp(id)!; return q.end != null && !q.ending && q.end <= Number(e.id.split(":")[1]); });
      if (!left.length) s = close(s, c, e.id, "O všech dohodách je rozhodnuto.");
      else if (c.day > Number(e.id.split(":")[1])) s = close(s, c, e.id, "Kde ses nevyjádřil, domluvila prodloužení personalistka.", false);
      ids.forEach((id) => {
        const at = e.x[`ask:${id}`], q = emp(id)!;
        if (typeof at !== "number") return;
        if (!q.answer && c.abs >= at) fx.push({ t: "answer", empId: id });
        if (q.answer || c.abs >= at) { const an = q.answer ?? q.would; s = upEv(s, e.id, (z) => ({ ...z, x: { ...z.x, [`ask:${id}`]: undefined } })); note(e.id, `${q.name} odpověděl(a): ${an === "ne" ? `pokračovat nechce, ${q.answerWhy ?? "bez udání důvodu"}` : an === "hpp" ? "chce pokračovat a časem by stál(a) o HPP" : "chce pokračovat"}. Jak se rozhodnete?`); }
      });
      const re = typeof e.x.remind === "number" ? e.x.remind : null;
      if (re != null && c.abs >= re) { s = upEv(s, e.id, (q) => ({ ...q, x: { ...q.x, remind: undefined } })); note(e.id, "Připomínka: posouzení je u konce, je potřeba rozhodnout."); }
    } else if (e.kind === "zkusebka") {
      if (c.day > Number(e.x.end)) s = close(s, c, e.id, "Zkušební doba uplynula, pracovní poměr pokračuje.", false);
      else if (p?.last != null) s = close(s, c, e.id, "Poměr končí.");
    } else if (e.kind === "dovolena") {
      const y = Number(e.x.y);
      if (!active(c).some((q) => { const b = q.me ? null : c.leaveOf(q.id, y); return b && b.left > 0; })) s = close(s, c, e.id, "Všichni mají dovolenou naplánovanou.");
    } else if (e.kind === "dane") {
      const y = String(e.x.y);
      s = initTax(s, c, y);
      const t = { ...s.tax[y] }; let ch = false;
      Object.entries(t).forEach(([id, v]) => { if (v.s === "čeká" && v.on != null && c.day >= v.on) { t[id] = { ...v, s: H(`tz${y}${id}${v.on}`) < 0.75 ? "ok" : "neúplné", on: undefined }; ch = true; note(e.id, `${nm(c, id)}: ${t[id].s === "ok" ? "podklady jsou kompletní" : "ještě chybí jedno potvrzení"}`); } });
      if (ch) s = { ...s, tax: { ...s.tax, [y]: t } };
      if (e.due != null && c.abs > e.due) {
        const miss = Object.entries(t).filter(([id, v]) => v.w === "žádá" && v.s !== "ok" && emp(id)?.terminated == null);
        miss.forEach(([id]) => fx.push({ t: "mood", empId: id, n: -1 }, { t: "hist", empId: id, text: `Roční zúčtování za ${Number(y) - 1} se nestihlo, daňové přiznání si podává sám/sama` }));
        s = close(s, c, e.id, miss.length ? `Termín 15. února uplynul. Bez zúčtování zůstali: ${miss.map(([id]) => nm(c, id)).join(", ")}. Přiznání si musí podat sami.` : "Termín uplynul, podklady byly kompletní.", false);
      }
    } else if (e.kind === "mesto") {
      if (c.day >= Number(e.x.from)) s = close(s, c, e.id, "Akce začala.", false);
    } else if (e.kind === "zkouska") {
      const pr = c.products.find((q) => q.id === `zk-${e.x.k}`);
      if (e.x.phase === "nabídka" && e.due != null && c.abs > e.due) s = close(s, c, e.id, "Nabídka propadla, dodavatel nabídl zboží jinde.", false);
      else if (e.x.phase === "prodej" && !pr) s = voidEv(s, c, e.id, "Zboží už v sortimentu není.");
      else if (e.x.phase === "prodej" && pr && !e.x.from && pr.shelf > 0) { s = upEv(s, e.id, (q) => ({ ...q, x: { ...q.x, from: c.day } })); note(e.id, `Zboží je v regálu, zkouška běží do ${c.dd(c.day + 13)}.`); }
      else if (e.x.phase === "prodej" && pr && !e.x.from && !e.x.inWh && pr.warehouse > 0) { s = upEv(s, e.id, (q) => ({ ...q, x: { ...q.x, inWh: true } })); note(e.id, "Zboží dorazilo do skladu. Zkouška začne, až ho někdo doplní do regálu."); }
      else if (e.x.phase === "prodej" && e.x.from && c.day >= Number(e.x.from) + 14 && c.hour >= 8) {
        const from = Number(e.x.from), n = c.sold(`zk-${e.x.k}`, from, from + 13), w = c.wo(`zk-${e.x.k}`, from), t = TRIALS.find((q) => q.k === e.x.k)!;
        const rev = n * t.price * c.factor, prof = rev - n * t.price * c.ratio * c.factor - w * t.price * c.ratio * c.factor, stock = pr!.shelf + pr!.warehouse;
        s = upEv(s, e.id, (q) => ({ ...q, st: "open", due: c.abs + 96, x: { ...q.x, phase: "vyhodnocení", n, w, rev, prof, stock } }));
        mails.push({ ev: e.id, who: "dodavatel", subject: `Vyhodnocení zkoušky: ${t.name}`, priority: "Normální", due: c.abs + 96, body: `Dobrý den,\n\n14 dní prodeje máme za sebou. Podle vašich pokladen se prodalo ${n} ks, tržba ${kc(rev)}, zbývá ${stock} ks a do odpisu šlo ${w} ks. Vychází to na ${prof >= 0 ? "zisk" : "ztrátu"} ${kc(Math.abs(prof))}.\n\nNecháte si zboží v nabídce, nebo ho stáhneme?\n\nBohumil Slanina\nŠumavská spíž` });
      } else if (e.x.phase === "vyhodnocení" && e.due != null && c.abs > e.due) s = close(s, c, e.id, "Bez odpovědi, zboží zůstává v nabídce.", false);
    } else if (e.kind === "praxe") {
      if (!c.interns.some((i) => (e.x.ids as string[]).includes(i.id) && i.state === "nabídka")) s = close(s, c, e.id, "O všech žácích je rozhodnuto.");
    } else if (e.kind === "technik") {
      const t = techOf(e.x.k);
      if (e.x.phase === "termín" && e.due != null && c.abs > e.due) {
        const d = Number(e.x.d1), id = e.id;
        s = { ...upEv(s, id, (q) => ({ ...say(c, q, `Bez odpovědi, technik přijede ${c.dd(d)} v 14–16.`), st: "wait", due: undefined, x: { ...q.x, phase: "čeká", on: d, a: 14, b: 16 } })), tech: [...s.tech, { id, day: d, a: 14, b: 16, f: t.f, cats: t.cats, cf: t.cf }].slice(-20) };
        bump.push(id);
      } else if (e.x.phase === "čeká" && c.abs >= (Number(e.x.on) - 1) * 24 + Number(e.x.b)) {
        const bad = H(`bad${e.id}`) < 0.45;
        if (!bad) { fx.push({ t: "equip", kind: t.kind, on: true }, { t: "event", icon: "🔧", tone: "green", title: `${t.name}: v pořádku`, text: "Technik nic nenašel, protokol je v poště" }); s = close(s, c, e.id, "Hotovo, bez závad. Protokol je podepsaný.", false); }
        else { s = upEv(s, e.id, (q) => ({ ...q, st: "open", due: c.abs + 48, x: { ...q.x, phase: "závada" } })); note(e.id, `Nalezená závada: ${t.bad}. Oprava stojí ${kc(t.cost)}.`); fx.push({ t: "event", icon: "🔧", tone: "red", title: `${t.name}: nalezená závada`, text: `${t.bad} · oprava ${kc(t.cost)}` }); }
      } else if (e.x.phase === "závada" && e.due != null && c.abs > e.due) {
        fx.push({ t: "equip", kind: t.kind, on: false }, { t: "event", icon: "⚠", tone: "red", title: `Porucha po neopravené závadě`, text: t.bad });
        s = close(s, c, e.id, `Závada (${t.bad}) se neopravila a zařízení se porouchalo.`, false);
      }
    }
  });

  // Výplata, na kterou se čeká: bez schválení odejdou mzdy až 5. den dalšího měsíce z neověřených dat.
  for (let q = Math.max(1, c.monthOf(Math.max(1, s.start))); q < c.month; q++) {
    if (c.paid(q)) continue;
    if (c.approved(q)) fx.push({ t: "payMonth", m: q });
    else if (c.day >= c.last(q) + 5 && c.hour >= 12) {
      fx.push({ t: "payMonth", m: q, forced: true }, { t: "event", icon: "!", tone: "red", title: `Výplaty za ${c.mName(q)} odešly pozdě`, text: "Účetní je poslala z neověřených podkladů, lidi to naštvalo" });
      active(c).filter((e) => !e.mgr).forEach((e) => fx.push({ t: "mood", empId: e.id, n: -1 }));
      s = trust(s, -15);
    }
  }
  // Právě vyplacený měsíc: podvodný účet = peníze pryč a výplata se musí poslat znovu.
  c.paidMonths.filter((q) => !s.paidSeen.includes(q)).forEach((q) => {
    s.fraud.forEach((f) => {
      const net = Math.round((c.rows(q).find((r) => r.id === f.emp)?.gross ?? 0) * 0.8);
      if (net > 0) fx.push({ t: "money", kind: "Výdaj", cat: "Podvod – změna účtu", amount: net, note: `Výplata (${nm(c, f.emp)}) odešla podvodníkovi, posílá se znovu` }, { t: "event", icon: "🚨", tone: "red", title: "Výplata odešla podvodníkovi", text: `${nm(c, f.emp)} · ${kc(net)} je pryč, výplata šla znovu` }, { t: "mood", empId: f.emp, n: -2 }, { t: "xp", n: -20, text: "Podvodná změna účtu" });
      s = upEv(trust(s, -12), f.ev, (e) => say(c, e, `Výplata ${kc(net)} odešla na cizí účet. Pravá účetní o žádné změně neví, případ má policie.`)); bump.push(f.ev);
    });
    s = { ...s, fraud: [], paidSeen: [...s.paidSeen, q].slice(-60) };
  });
  // Převod dovolené z loňska (jednou za rok).
  const dt = c.ymd(c.day);
  if (dt && dt.m === 1 && dt.d >= 2 && !s.next[`carry${dt.y}`] && c.ymd(s.start)!.y < dt.y) {
    const end = c.dayOf(dt.y - 1, 12, 31);
    active(c).filter((e) => e.hired <= end).forEach((e) => {
      const b = c.leaveOf(e.id, dt.y - 1), part = dt.y <= 2027 && e.hired > 1 ? Math.min(1, (end - e.hired + 1) / 365) : 1; // kdo nastoupil během roku, má nárok poměrně (od roku 2027 to už počítá sám nárok)
      const left = b ? Math.round(b.ent * part) - b.used - b.planned : 0;
      if (left > 0) fx.push({ t: "carry", empId: e.id, year: dt.y, days: left });
    });
    s = { ...s, next: { ...s.next, [`carry${dt.y}`]: c.day } };
    return { st: s, mails, fx, bump }; // o převodu napíše personalistka, až se nárok propíše
  }

  // Nové maily: ve dne, nejvýš 2 automatické denně (důležité systémové projdou vždycky).
  if (c.hour >= 7 && c.hour <= 19) {
    let n = s.sent.n + c.autoToday;
    gather(s, c).forEach((q) => {
      if (!q.sys && n >= 2) return;
      if (q.sys ? false : openOf(s, q.ev.kind).length >= 3) return;
      if (!q.sys) { n++; s = { ...s, sent: { day: c.day, n: s.sent.n + 1 } }; }
      const e = q.ev;
      s = { ...s, evs: [...s.evs, say(c, e, `Zpráva doručena: ${q.mail.subject}`)].slice(-500) };
      mails.push({ ...q.mail, ev: e.id, who: e.who, sys: q.sys });
      if (e.kind === "dochazka") fx.push({ t: "h", empId: e.emp!, day: Number(e.x.day), h: Number(e.x.rec), note: "čtečka zapsala kratší čas" });
      const nx: Record<string, [string, number]> = { mesto: ["mesto", 21], zkouska: ["dodavatel", 26], technik: ["technik", 45], prijem: ["prijem", 24], ucet: ["ucet", 55] };
      if (nx[e.kind]) s = { ...s, next: { ...s.next, [nx[e.kind][0]]: c.day + nx[e.kind][1] + Math.floor(H(`nx${e.id}`) * 10) } };
      if (e.kind === "dane") s = initTax(s, c, String(e.x.y));
      if (e.kind === "mesto") s = { ...s, city: [...s.city, { id: e.id, name: String(e.x.name), from: Number(e.x.from), to: Number(e.x.to), f: Number(e.x.f) }].slice(-20) };
    });
    // Připomínka: jednou, když termín utekl a pořád se čeká na tebe.
    s.evs.filter((e) => e.st === "open" && e.due != null && c.abs > e.due && e.nags === 0 && ["uzaverka", "rekap", "dochazka", "nemoc", "bonusy", "dpp", "vyplata", "doklady"].includes(e.kind)).slice(0, 2).forEach((e) => {
      const w = P_CONTACT[e.who], what = titleOf(e, c), hana = e.who === "hana";
      s = upEv(hana ? trust(s, -4) : s, e.id, (q) => ({ ...say(c, q, "Termín uplynul, přišla připomínka."), nags: 1 }));
      const core = `termín pro „${what}“ už uplynul a odpověď od vás nemám. ${e.kind === "uzaverka" ? `Pořád chybí: ${closeChecks(s, c, e.m!).filter((x) => !x.ok).map((x) => x.label.toLowerCase()).join(", ") || "jen vaše potvrzení"}. Bez toho výplaty neodejdou včas.` : e.kind === "rekap" ? "Dokud mzdy neschválíte, lidé výplatu nedostanou." : "Prosím vyřešte to co nejdřív."}`;
      mails.push({ ev: e.id, who: e.who, nag: true, subject: `Připomínka: ${what}`, priority: "Vysoká", body: hana ? hanaMail(s.trust, core) : `Dobrý den,\n\n${core}\n\n${w.name}` });
    });
  }
  return { st: s, mails, fx, bump };
};

/* ---------- Zobrazení události ---------- */
export type POpt = { id: string; label: string; hint?: string; main?: boolean; off?: string; kw?: RegExp; ask?: "kč"; sel?: { id: string; label: string }[] };
export type PRowV = { key: string; cells: string[]; tone?: "ok" | "bad" | "wait"; opts: POpt[] };
export type PView = { title: string; facts: [string, string][]; head?: string[]; rows?: PRowV[]; opts: POpt[]; big?: boolean; note?: string };
function titleOf(e: PEv, c: PCtx): string {
  const n = nm(c, e.emp);
  switch (e.kind) {
    case "uzaverka": return `Uzávěrka mezd – ${c.mName(e.m!)}`; case "rekap": return `Rekapitulace mezd – ${c.mName(e.m!)}`; case "bonusy": return `Bonusy a srážky – ${c.mName(e.m!)}`;
    case "dochazka": return `Docházka – ${n}, ${c.dd(Number(e.x.day))}`; case "audit": return `Přeplatek – ${n}`; case "dpp": return `Limit DPP – ${n}`; case "nemoc": return `Nemocenská – ${n}`; case "vyplata": return `Dotaz k výplatě – ${n}`;
    case "doklady": return `Dokumenty k nástupu – ${n}`; case "smlouvy": return "Končící dohody"; case "zkusebka": return `Zkušební doba – ${n}`; case "dovolena": return "Zbývající dovolená"; case "prijem": return `Potvrzení o příjmu – ${n}`;
    case "dane": return `Roční zúčtování daně za ${Number(e.x.y) - 1}`; case "ucet": return `Změna účtu – ${n}`; case "mesto": return String(e.x.name); case "zkouska": return `Zkouška: ${TRIALS.find((t) => t.k === e.x.k)?.name}`;
    case "praxe": return "Praxe žáků"; case "hodnoceni": return "Hodnocení praxe"; case "technik": return techOf(e.x.k).name; default: return "Zpráva";
  }
}
export const viewOf = (s: PostaState, c: PCtx, e: PEv): PView => {
  const p = c.emps.find((x) => x.id === e.emp), live = e.st === "open", v: PView = { title: titleOf(e, c), facts: [], opts: [] };
  const o = (id: string, label: string, x: Partial<POpt> = {}): POpt => ({ id, label, ...x });
  const x = e.x;
  if (e.kind === "uzaverka") {
    const ch = closeChecks(s, c, e.m!), ok = (x.ok as string[]) ?? [];
    v.big = true; v.head = ["Položka", "Stav"];
    v.rows = ch.map((q) => ({ key: q.key, cells: [q.label, q.note], tone: !q.ok ? "bad" : ok.includes(q.key) ? "ok" : "wait", opts: !live ? [] : !q.ok ? (q.go ? [o("go", q.btn ?? "Otevřít")] : []) : ok.includes(q.key) ? [] : [o("ok", "Potvrdit")] }));
    if (live) v.opts = [o("vse", "Potvrdit vše, co je v pořádku", { off: ch.some((q) => q.ok && !ok.includes(q.key)) ? undefined : "nic dalšího k potvrzení" }),
      o("odeslat", "Odeslat podklady účetní", { main: true, off: ch.every((q) => q.ok && ok.includes(q.key)) ? undefined : "nejdřív potvrď všechny položky", kw: /odesl|posíl|posil|hotov/ })];
  } else if (e.kind === "rekap") {
    const rows = c.rows(e.m!), u = sums(rows), bs = bonusList(c, e.m!).filter(({ b }) => b.st !== "ne"), open = attOpen(s, c, e.m!) + bonusOpen(c, e.m!);
    v.big = true;
    v.facts = [["Zaměstnanců", String(u.n)], ["Hrubé mzdy", kc(u.gross)], ["Odměny", kc(bs.filter(({ b }) => b.amount > 0).reduce((n, { b }) => n + b.amount, 0))], ["Příplatky", kc(u.ot + u.we)],
      ["Srážky", kc(-bs.filter(({ b }) => b.amount < 0).reduce((n, { b }) => n + b.amount, 0))], ["Náklady celkem", kc(u.total)], ["Nevyřešené nesrovnalosti", String(open)]];
    v.head = ["Jméno", "Hodiny", "Přesčas", "Nemoc", "Dovolená", "Hrubá mzda", "Náklad"];
    v.rows = rows.filter((r) => r.gross > 0 || r.hours > 0).map((r) => ({ key: r.id, cells: [`${r.name} (${r.contract})`, `${ht(r.hours)} h`, r.overtime ? `${ht(r.overtime)} h` : "–", r.sickDays ? `${r.sickDays} dní${r.unpaid ? ` (${r.unpaid} bez náhrady)` : ""}` : "–", r.vacationDays ? `${r.vacationDays} dní` : "–", kc(r.gross), kc(r.total)], opts: [] }));
    if (live) v.opts = [o("schvalit", "Schválit mzdy", { main: true, kw: /schval|souhlas|v pořádku|v poradku/ }), o("vratit", "Vrátit a znovu otevřít měsíc", { hint: "opravíš podklady a odešleš je znovu" })];
  } else if (e.kind === "dochazka") {
    v.facts = [["Plán", `${x.from}–${x.to} (${ht(Number(x.plan))} h)`], ["Čtečka", `${ht(Number(x.rec))} h`], ["Rozdíl ve mzdě", p ? kc((Number(x.plan) - Number(x.rec)) * p.rate) : "–"], ...(x.known ? [["Prověřeno", `${ht(Number(x.truth))} h`] as [string, string]] : [])];
    if (live) v.opts = [o("rec", `Potvrdit ${ht(Number(x.rec))} h`, { main: !!x.known && x.truth === x.rec }), o("plan", `Opravit na ${ht(Number(x.plan))} h`, { main: !!x.known && x.truth === x.plan }), ...(x.known ? [] : [o("check", "Prověřit docházku", { hint: "kamera a kolegové, asi 2 h", kw: /prov[eě]ř|over|ověř|zkontrol/ })])];
  } else if (e.kind === "audit") {
    v.facts = [["Den", c.dd(Number(x.day))], ["Přeplatek", kc(Number(x.amount))]];
    if (live) v.opts = [o("srazit", "Domluvit srážku", { hint: "se souhlasem zaměstnance, půjde do příští výplaty" }), o("nechat", "Nechat být", { hint: "prodejna si náklad nese sama", kw: /nech(at|me|te)/ })];
  } else if (e.kind === "dpp" && p) {
    const u = c.dpp(p.id);
    v.facts = [["Odpracováno letos", `${ht(u.used)} h`], ["V plánu směn", `${ht(u.planned)} h`], ["Zbývá", `${ht(Math.max(0, DPP_MAX - u.used))} h z ${DPP_MAX}`]];
    if (live) v.opts = [o("dpc", "Nabídnout DPČ", { main: true, hint: "nejvýš 20 h týdně v průměru, musí souhlasit" }), o("stop", "Stáhnout z dalších směn"), ...(u.used < DPP_MAX ? [o("hlidat", "Pohlídám si to", { kw: /pohlíd|pohlid|hlíd|hlid/ })] : [])];
  } else if (e.kind === "nemoc") {
    const r = c.sick.find((q) => q.id === x.rec);
    v.facts = r ? [["Od–do", `${c.dd(r.from)}–${c.dd(r.to)}`], ["Druh", r.reason], ["Doklad", x.doc === "čeká" ? "čeká se" : "chybí"]] : [];
    if (live) v.opts = [o("doplnit", "Vyžádat a doplnit", { main: true, hint: "ozve se zaměstnanci, trvá to do druhého dne", kw: /dopln|vyžád|vyzad|zeptám|zeptam/ }), ...(x.doc === "čeká" ? [] : [o("ceka", "Označit jako čekající", { hint: "dny nemoci zatím půjdou bez náhrady mzdy" })]), o("predat", "Předat personalistce", { hint: "vyřeší to do 3 dnů" })];
  } else if (e.kind === "bonusy") {
    const l = bonusList(c, e.m!), chk = (x.chk ?? {}) as Record<string, number>;
    v.big = true; v.head = ["Jméno", "Důvod", "Částka", "Stav"];
    v.rows = l.map(({ e: q, b }) => { const key = `${q.id}|${b.key}`, wait = chk[key] != null, res = x[`r:${key}`]; return { key, cells: [q.name, `${b.note}${res ? ` (${res})` : ""}`, kc(b.amount), b.st === "ok" ? "schváleno" : b.st === "ne" ? "zamítnuto" : wait ? "prověřuje se" : "čeká"], tone: b.st === "ok" ? "ok" as const : b.st === "ne" ? "bad" as const : "wait" as const,
      opts: !live || b.st === "ok" || b.st === "ne" || wait ? [] : [o("ano", "Schválit"), o("ne", "Zamítnout"), o("uprav", "Upravit", { ask: "kč" }), ...(res ? [] : [o("prover", "Prověřit")])] }; });
    if (live) v.opts = [o("vse", "Schválit všechny bonusy", { hint: "srážky projdi po jedné", off: l.some(({ b }) => !b.st && b.amount > 0) ? undefined : "žádný bonus nečeká" })];
  } else if (e.kind === "vyplata") {
    const r = c.rows(e.m!).find((q) => q.id === e.emp);
    v.facts = [["Výpočet", payText(r)], ...(x.known ? [["Kontrola", x.legit ? `chyba, dlužíme ${kc(Number(x.amount))}` : "výpočet je správně"] as [string, string]] : [])];
    if (live) v.opts = [o("vysvetlit", "Vysvětlit výpočet", { main: !!x.known && !x.legit, kw: /vysvětl|vysvetl/ }), ...(x.known ? [] : [o("check", "Zahájit kontrolu", { hint: "účetní to projde do 3 hodin", kw: /zkontrol|prov[eě]ř|kontrol/ })]), ...(x.known && x.legit ? [o("oprava", `Opravit a doplatit ${kc(Number(x.amount))}`, { main: true })] : []), o("doplatek", "Schválit doplatek", { ask: "kč", hint: "bez kontroly na tvoji odpovědnost" })];
  } else if (e.kind === "doklady") {
    const d = s.docs[e.emp!] ?? {};
    v.facts = p ? [["Nástup", c.dd(p.hired)], ["Doklady dodat do", c.dd(p.hired + DOC_GRACE - 1)]] : [];
    v.head = ["Dokument", "Stav"];
    v.rows = DOCS.map(([k, l, hard]) => ({ key: k, cells: [`${l}${hard ? " (povinné)" : ""}`, d[k]?.s === "čeká" && d[k].on ? `čeká se, slíbeno ${c.dd(d[k].on!)}` : d[k]?.s ?? "ok"], tone: d[k]?.s === "ok" ? "ok" as const : d[k]?.s === "čeká" ? "wait" as const : "bad" as const, opts: live && d[k]?.s === "chybí" ? [o("vyzadat", "Vyžádat"), o("ceka", "Označit jako čekající")] : [] }));
    if (live) v.opts = [o("vse", "Vyžádat všechno chybějící", { main: true, off: Object.values(d).some((q) => q.s === "chybí") ? undefined : "o všechno už je požádáno", kw: /vyžád|vyzad|dodá|doda|zařídím|zaridim/ })];
  } else if (e.kind === "smlouvy") {
    v.head = ["Jméno", "Výkon", "Dohoda", "Vyjádření"];
    v.rows = (e.x.ids as string[]).map((id) => c.emps.find((q) => q.id === id)).filter((q): q is PEmp => !!q).map((q) => { const done = q.terminated != null || q.ending || (q.end ?? 0) > Number(e.id.split(":")[1]);
      return { key: q.id, cells: [q.name, `${q.perf} %`, q.ending ? "skončí" : `${q.contract} do ${q.end ? c.dd(q.end) : "–"}`, q.answer === "ano" ? "chce pokračovat" : q.answer === "hpp" ? "pokračuje, časem by chtěl(a) HPP" : q.answer === "ne" ? `nechce: ${q.answerWhy ?? "nechce pokračovat"}` : x[`ask:${q.id}`] ? "čeká se na odpověď" : "ještě se neptal nikdo"], tone: q.ending ? "bad" as const : done ? "ok" as const : "wait" as const,
        opts: !live || done ? [] : [...(q.answer || x[`ask:${q.id}`] ? [] : [o("zeptat", "Zeptat se na WhatsAppu")]), o("prodlouzit", "Prodloužit"), o("konec", "Neprodlužovat")] }; });
    if (live) v.opts = [o("vse", "Prodloužit všem, kdo chtějí", { main: true, hint: "každého se nejdřív zeptá", kw: /prodlouž|prodluz/ }), o("posoudit", "Ještě posoudit", { hint: "připomene se za 3 dny", off: x.remind ? "už běží" : undefined })];
  } else if (e.kind === "zkusebka" && p) {
    v.facts = [["Konec zkušební doby", c.full(Number(x.end))], ["Výkon", `${p.perf} %`], ["Nástup", c.dd(p.hired)]];
    if (live) v.opts = [o("ano", "Pokračuje", { main: true, kw: /pokračuj|pokracuj|necháv|nechav/ }), o("konec", "Ukončit ve zkušební době", { hint: "končí dnešním dnem", off: p.probFire ? undefined : p.sick ? "prvních 14 dní nemoci to nejde" : "teď to podle zákona nejde" }), o("posoudit", "Zahájit posouzení", { hint: "vedoucí mrknou na jeho/její směny", off: x.look ? "už proběhlo" : undefined })];
    if (x.look) v.facts.push(["Posouzení", String(x.look)]);
  } else if (e.kind === "dovolena") {
    const y = Number(x.y);
    v.big = true; v.head = ["Jméno", "Zbývá", "Z loňska", "Naplánováno"];
    v.rows = c.emps.filter((q) => q.own && !q.me && q.terminated == null && q.hired <= c.day).map((q) => ({ q, b: c.leaveOf(q.id, y) })).filter(({ b }) => b && (b.left > 0 || b.carry > 0)).sort((a, b) => b.b!.left - a.b!.left).map(({ q, b }) => {
      const t = x[`t:${q.id}`]; return { key: q.id, cells: [q.name, `${b!.left} dní`, b!.carry ? `${b!.carry} dní` : "–", b!.planned ? `${b!.planned} dní${t ? ` (${t})` : ""}` : "bez termínu"], tone: b!.left <= 0 ? "ok" as const : b!.planned ? "wait" as const : "bad" as const, opts: live && b!.left > 0 ? [o("navrh", "Navrhnout termín")] : [] }; });
    if (live) v.opts = [o("hotovo", "Mám naplánováno, uzavřít", { kw: /hotov|naplánov|naplanov/ }), o("go", "Otevřít dovolené")];
  } else if (e.kind === "prijem") {
    v.facts = [["Účel", String(x.why)], ...(x.text ? [["Potvrzení", String(x.text)] as [string, string]] : [])];
    if (live) v.opts = [o("ano", "Schválit a vystavit", { main: true, kw: /schval|vystav|souhlas/ }), o("ne", "Zamítnout")];
  } else if (e.kind === "dane") {
    const t = s.tax[String(x.y)] ?? {};
    v.big = true; v.facts = [["Termín", `15. února ${x.y}`], ["Hotovo", `${Object.values(t).filter((q) => q.w === "žádá" && q.s === "ok").length} z ${Object.values(t).filter((q) => q.w === "žádá").length}`]]; v.head = ["Jméno", "Zúčtování", "Podklady"];
    v.rows = Object.entries(t).filter(([id]) => c.emps.some((q) => q.id === id && q.terminated == null)).sort(([, a], [, b]) => Number(a.w !== "žádá") - Number(b.w !== "žádá") || Number(a.s === "ok") - Number(b.s === "ok")).map(([id, q]) => ({ key: id, cells: [nm(c, id), q.w === "žádá" ? "žádá" : q.w === "nežádá" ? "nežádá" : "podává přiznání sám/sama", q.w !== "žádá" ? "není potřeba" : q.s === "čeká" ? `slíbil(a) do ${c.dd(q.on ?? c.day)}` : q.s === "ok" ? "kompletní" : q.s], tone: q.w !== "žádá" || q.s === "ok" ? "ok" as const : q.s === "čeká" ? "wait" as const : "bad" as const, opts: live && q.w === "žádá" && (q.s === "chybí" || q.s === "neúplné") ? [o("honit", "Připomenout")] : [] }));
    const need = Object.entries(t).filter(([id, q]) => q.w === "žádá" && q.s !== "ok" && c.emps.some((z) => z.id === id && z.terminated == null)).length;
    if (live) v.opts = [o("vse", "Připomenout všem najednou", { off: Object.values(t).some((q) => q.w === "žádá" && (q.s === "chybí" || q.s === "neúplné")) ? undefined : "nikomu nic nechybí" }), o("predat", "Předat podklady", { main: true, off: need ? `${need} ${pl(need, "člověku", "lidem", "lidem")} ještě něco chybí` : undefined, kw: /předáv|predav|posíl|posil/ })];
  } else if (e.kind === "ucet") {
    if (live) v.opts = [o("overit", "Ověřit telefonicky", { hint: "zavoláš účetní na známé číslo", kw: /ověř|over|zavol/ }), o("nahlasit", "Nahlásit jako podezřelé", { kw: /nahlás|nahlas|podvod|podezř/ }), o("potvrdit", "Potvrdit změnu")];
    if (x.known) { v.facts = [["Ověřeno", x.real ? "žádost je pravá" : "účetní o ničem neví, je to podvod"]]; if (live) v.opts = x.real ? [o("potvrdit", "Potvrdit změnu", { main: true })] : [o("nahlasit", "Nahlásit jako podvod", { main: true })]; }
  } else if (e.kind === "mesto") {
    const city = s.city.find((q) => q.id === e.id), f = city?.f ?? Number(x.f);
    v.facts = [["Kdy", `${c.dd(Number(x.from))}${x.to !== x.from ? `–${c.dd(Number(x.to))}` : ""}`], ["Očekávaná návštěvnost", `${f >= 1 ? "+" : "−"}${Math.abs(Math.round((f - 1) * 100))} %`]];
    if (live) v.opts = [o("letak", Number(x.f) < 1 ? "Směrové cedule (3 500 Kč)" : "Stánek a letáky (3 500 Kč)", { hint: Number(x.f) < 1 ? "zmenší pokles zhruba na polovinu" : "přitáhne ještě víc lidí", off: x.boost ? "už objednáno" : undefined }), o("lead", "Dát vědět vedoucím", { off: x.lead ? "už vědí" : undefined }), o("plan", "Upravit směny"), o("zbozi", "Upravit objednávky"), o("ok", "Beru na vědomí", { main: true, kw: /děkuj|dekuj|vědom|vedom|počít|pocit/ })];
  } else if (e.kind === "zkouska") {
    const t = TRIALS.find((q) => q.k === x.k)!, q = c.products.find((z) => z.id === `zk-${x.k}`);
    v.facts = x.phase === "nabídka" ? [["Cena", kc(t.price)], ["Množství", `${x.qty} ks`], ["Zaplatíš", kc(Number(x.qty) * t.price * c.ratio * c.factor)]]
      : x.phase === "prodej" ? [["Zkouška", x.from ? `do ${c.dd(Number(x.from) + 13)}` : x.inWh ? "je ve skladu, doplň ho do regálu" : "čeká na závoz"], ["Prodáno zatím", x.from ? `${c.sold(`zk-${x.k}`, Number(x.from), c.day)} ks` : "–"], ["Zásoba", q ? `${q.shelf} ks krám, ${q.warehouse} ks sklad` : "–"]]
      : [["Prodáno", `${x.n} ks`], ["Tržby", kc(Number(x.rev))], ["Zbývá", `${x.stock} ks`], ["Odpisy", `${x.w} ks`], [Number(x.prof) >= 0 ? "Zisk" : "Ztráta", kc(Math.abs(Number(x.prof)))]];
    if (live) v.opts = x.phase === "nabídka" ? [o("ano", "Zařadit na zkoušku", { main: true, kw: /beru|vezmu|zařad|zarad|souhlas/ }), o("ne", "Odmítnout", { kw: /nechci|odmít|odmit|nemám zájem/ })] : [o("nechat", "Ponechat v nabídce", { main: Number(x.prof) > 0 }), o("vyradit", "Vyřadit a vrátit zbytek", { main: Number(x.prof) <= 0 })];
  } else if (e.kind === "praxe") {
    v.head = ["Žák", "Termín", "Stav"];
    v.rows = c.interns.filter((i) => (x.ids as string[]).includes(i.id)).map((i) => ({ key: i.id, cells: [i.name, `${c.dd(i.start)}–${c.dd(i.end)}`, i.state === "nabídka" ? "čeká na odpověď" : i.state === "ne" ? "odmítnuto" : "přijat(a)"], tone: i.state === "nabídka" ? "wait" as const : i.state === "ne" ? "bad" as const : "ok" as const, opts: live && i.state === "nabídka" ? [o("vzit", "Přijmout s mentorem", { sel: c.mentors.map((q) => ({ id: q.id, label: q.name })), off: c.mentors.length ? undefined : "nemáš volného mentora" }), o("ne", "Odmítnout")] : [] }));
  } else if (e.kind === "hodnoceni") {
    const i = c.interns.find((q) => q.id === x.id);
    v.facts = i ? [["Praxe", `${c.dd(i.start)}–${c.dd(i.end)}`], ["Zameškané dny", String(i.missed ?? 0)], ["Body od mentora", `${Math.round(i.points ?? 0)}`]] : [];
    if (live) v.opts = [o("výborně", "Výborně", { kw: /výborn|vyborn/ }), o("dobře", "Dobře", { kw: /dobře|dobre/ }), o("slabě", "Slabě", { kw: /slab|špatn|spatn/ })];
  } else if (e.kind === "technik") {
    const t = techOf(x.k);
    if (x.phase === "termín") { v.facts = [["Omezení", `návštěvnost ${Math.round((t.f - 1) * 100)} %${t.cats ? `, zakryté ${t.cats.join(", ")}` : ""}`]]; if (live) v.opts = [Number(x.d1), Number(x.d2)].flatMap((d) => SLOTS.map((q) => o(`${d}:${q.k}`, `${c.dd(d)} ${q.label}`, { hint: q.fee ? `bez vlivu na provoz, příplatek ${kc(q.fee)}` : undefined }))); }
    else if (x.phase === "závada") { v.facts = [["Závada", t.bad], ["Oprava", kc(t.cost)]]; if (live) v.opts = [o("opravit", "Opravit hned", { main: true, kw: /oprav/ }), o("odlozit", "Odložit", { hint: "může se to porouchat" })]; }
    else v.facts = [["Termín", `${c.dd(Number(x.on))} ${x.a}–${x.b} h`]];
  }
  if (e.st === "wait") v.note = typeof x.until === "number" ? `Řeší se, výsledek přijde kolem ${String(Number(x.until) % 24).padStart(2, "0")}:00${Math.floor(Number(x.until) / 24) + 1 > c.day ? ` (${c.dd(Math.floor(Number(x.until) / 24) + 1)})` : ""}.` : "Čeká se na druhou stranu.";
  return v;
};

/* ---------- Rozhodnutí hráče ---------- */
export const act = (s0: PostaState, c: PCtx, evId: string, a: string, key?: string, arg?: string): PRes => {
  let s = fixPosta(s0);
  const e = s.evs.find((x) => x.id === evId), fx: PFx[] = [], none: PRes = { st: s0, mails: [], fx: [], bump: [] };
  if (!e || e.st !== "open") return none;
  const v = viewOf(s, c, e), opt = key ? v.rows?.find((r) => r.key === key)?.opts.find((q) => q.id === a) : v.opts.find((q) => q.id === a);
  if (!opt || opt.off) return none; // co obrazovka nenabízí, nejde udělat ani jinudy
  const p = c.emps.find((x) => x.id === e.emp), x = e.x;
  const patch = (d: PData, text?: string, st?: PEv["st"]) => { s = upEv(s, evId, (q) => { const n = { ...q, x: { ...q.x, ...d }, ...(st ? { st } : {}) }; return text ? say(c, n, text, true) : n; }); };
  const done = (text: string) => { s = close(s, c, evId, text); fx.push({ t: "notice", text }); };
  const num = Math.max(0, Math.min(200000, Math.round(Number(String(arg ?? "").replace(",", ".")) || 0)));

  if (e.kind === "uzaverka") {
    const ch = closeChecks(s, c, e.m!), ok = (x.ok as string[]) ?? [];
    if (a === "go") { const g = ch.find((q) => q.key === key)?.go; if (g) fx.push(g); }
    if (a === "ok" && key) patch({ ok: [...ok, key] }, `Potvrzeno: ${ch.find((q) => q.key === key)?.label}`);
    if (a === "vse") patch({ ok: ch.filter((q) => q.ok).map((q) => q.key) }, "Potvrzeny položky, které jsou v pořádku");
    if (a === "odeslat") { patch({}, "Podklady odeslány účetní"); fx.push({ t: "close", m: e.m! }); }
  } else if (e.kind === "rekap") {
    if (a === "schvalit") { fx.push({ t: "approve", m: e.m! }, { t: "xp", n: 10, text: `Uzávěrka mezd: ${c.mName(e.m!)}` }); if (c.day > c.last(e.m!)) fx.push({ t: "payMonth", m: e.m! }); s = trust(s, 2); done(`Mzdy za ${c.mName(e.m!)} schváleny. ${c.day > c.last(e.m!) ? "Výplaty právě odcházejí." : `Výplaty odejdou ${c.dd(c.last(e.m!))} o půlnoci.`}`); }
    if (a === "vratit") { fx.push({ t: "reopen", m: e.m! }); s = trust(s, -2); s = { ...s, evs: s.evs.map((q) => (q.id === `uzaverka:${e.m}` ? { ...q, st: "open", closedAbs: undefined, result: undefined, nags: 0, due: Math.max(q.due ?? 0, c.abs + 12), x: { ...q.x, ok: [] } } : q)) }; done("Rekapitulace vrácena. Oprav podklady a pošli je znovu z mailu o uzávěrce."); }
  } else if (e.kind === "dochazka" && p) {
    if (a === "check") patch({ until: c.abs + 2 }, "Prověřit docházku", "wait");
    else {
      const set = a === "plan" ? Number(x.plan) : Number(x.rec), truth = Number(x.truth), day = Number(x.day);
      if (a === "plan") fx.push({ t: "h", empId: p.id, day, h: set, note: "opraveno po dotazu mzdové účtárny" });
      if (set !== truth) s = { ...s, wrong: [...s.wrong, { ev: evId, emp: p.id, day, truth, set }].slice(-60) };
      s = trust(s, x.known && set === truth ? 3 : x.known ? -6 : 0);
      done(`${p.name}, ${c.dd(day)}: do mezd jde ${ht(set)} h.`);
    }
  } else if (e.kind === "audit" && p) {
    if (a === "srazit") { const ok = H(`as${evId}`) < 0.8; if (ok) { fx.push({ t: "bonusAdd", empId: p.id, amount: -Number(x.amount), note: "Srážka: vrácení přeplatku (se souhlasem)" }); done(`${p.name} se srážkou ${kc(Number(x.amount))} souhlasí, strhne se v příští výplatě.`); } else done(`${p.name} se srážkou nesouhlasí. Bez dohody strhnout nejde, náklad zůstává prodejně.`); }
    else done("Přeplatek zůstává nákladem prodejny.");
  } else if (e.kind === "dpp" && p) {
    if (a === "dpc") { if (H(`dpc${p.id}${c.day}`) < 0.85) { fx.push({ t: "dpc", empId: p.id }, { t: "hist", empId: p.id, text: "Přechod z DPP na DPČ (limit 300 hodin)" }); done(`${p.name} podepsal(a) DPČ. Od teď platí průměr nejvýš 20 h týdně.`); } else { patch({}, `${p.name} o DPČ nestojí`); fx.push({ t: "notice", text: `${p.name} o DPČ nestojí. Zkus to zítra, nebo ho/ji stáhni ze směn.` }); } }
    if (a === "stop") { fx.push({ t: "drop", empId: p.id, from: c.day + 1 }); done(`${p.name} je od zítřka stažený(á) z naplánovaných směn.`); }
    if (a === "hlidat") done(`Hodiny si pohlídáš. Zbývá ${ht(DPP_MAX - c.dpp(p.id).used)} h, plán víc nepustí.`);
  } else if (e.kind === "nemoc") {
    const r = c.sick.find((q) => q.id === x.rec);
    if (!r) return none;
    if (a === "doplnit") patch({ until: c.abs + 3 + Math.floor(H(`sd${r.id}`) * 20) }, "Vyžádáno u zaměstnance", "wait");
    if (a === "predat") { patch({ until: c.abs + 48 + Math.floor(H(`sp${r.id}`) * 24) }, "Předáno personalistce", "wait"); s = trust(s, -1); }
    if (a === "ceka") { const days = Array.from({ length: (r.ended ?? r.to) - r.from + 1 }, (_, i) => r.from + i); fx.push({ t: "unpaidSick", empId: r.empId, days, on: true }); patch({ doc: "čeká", days: days.map(String) }, "Označeno jako čekající, dny nemoci jsou zatím bez náhrady"); fx.push({ t: "notice", text: "Označeno jako čekající. Dokud doklad nedorazí, půjdou dny nemoci bez náhrady mzdy." }); }
  } else if (e.kind === "bonusy") {
    const l = bonusList(c, e.m!);
    if (a === "vse") { l.filter(({ b }) => !b.st && b.amount > 0).forEach(({ e: q, b }) => fx.push({ t: "bonus", empId: q.id, key: b.key, st: "ok" })); patch({}, "Schváleny všechny bonusy"); }
    const hit = l.find(({ e: q, b }) => `${q.id}|${b.key}` === key);
    if (hit) {
      const { e: q, b } = hit, noAgr = String(x[`r:${key}`] ?? "").startsWith("chybí"), agr = b.agr ?? H(`agr${key}`) < 0.6;
      if (a === "ano" || a === "uprav") {
        if (a === "uprav" && !num) return { ...none, fx: [{ t: "notice", text: "Zadej částku." }] };
        const amount = a === "uprav" ? (b.amount < 0 ? -num : num) : undefined;
        if (b.amount < 0 && noAgr) s = trust(s, -5);
        fx.push({ t: "bonus", empId: q.id, key: b.key, st: "ok", ...(amount != null ? { amount } : {}), ...(b.amount < 0 ? { agr } : {}) });
        patch({}, `${q.name}: ${a === "uprav" ? `upraveno na ${kc(amount!)}` : `schváleno ${kc(b.amount)}`}`);
      }
      if (a === "ne") { fx.push({ t: "bonus", empId: q.id, key: b.key, st: "ne" }, { t: "mood", empId: q.id, n: b.amount > 0 ? -1 : 1 }); patch({}, `${q.name}: zamítnuto ${kc(b.amount)}`); }
      if (a === "prover") { fx.push({ t: "bonus", empId: q.id, key: b.key, st: "prověřit" }); patch({ chk: { ...((x.chk ?? {}) as Record<string, number>), [key!]: c.abs + 2 } }, `${q.name}: vráceno k prověření`); }
    }
  } else if (e.kind === "vyplata") {
    const am = Number(x.amount), n = nm(c, e.emp);
    if (a === "check") patch({ until: c.abs + 3 }, "Zahájena kontrola výpočtu", "wait");
    if (a === "vysvetlit") { if (x.legit) { fx.push({ t: "mood", empId: e.emp!, n: -2 }); s = trust(s, -3); patch({ known: true }, `${n} vysvětlení nepřijal(a), má pravdu. Dlužíme ${kc(am)}.`); fx.push({ t: "notice", text: `${n} s vysvětlením nesouhlasí a má pravdu. Oprav mu/jí výplatu.` }); } else done(`${n} dostal(a) vysvětlení: ${payText(c.rows(e.m!).find((r) => r.id === e.emp))}.`); }
    if (a === "oprava") { fx.push({ t: "pay", empId: e.emp!, month: e.m!, amount: am, note: x.why === "hodiny" ? `Doplatek za ${c.dd(Number(x.day))}` : "Vrácená srážka bez dohody" }, { t: "mood", empId: e.emp!, n: 1 }); if (x.why === "hodiny") fx.push({ t: "h", empId: e.emp!, day: Number(x.day), h: Number(x.truth), note: "opraveno po kontrole výplaty" }); done(`${n} dostane doplatek ${kc(am)}.`); }
    if (a === "doplatek") { if (!num) return { ...none, fx: [{ t: "notice", text: "Zadej částku doplatku." }] }; fx.push({ t: "pay", empId: e.emp!, month: e.m!, amount: num, note: "Doplatek schválený vedoucím" }); if (!x.legit || num > am * 1.5) s = trust(s, -4); done(`${n} dostane doplatek ${kc(num)}.${!x.legit ? " Účetní k tomu poznamenala, že výpočet byl správně." : ""}`); }
  } else if (e.kind === "doklady") {
    const d = { ...(s.docs[e.emp!] ?? {}) }, set = (k: string, slow: boolean) => { d[k] = { s: "čeká", on: c.day + 1 + Math.floor(H(`dn${k}${e.emp}`) * 2) + (slow ? 3 : 0) }; };
    if (a === "vse") DOCS.forEach(([k]) => { if (d[k]?.s === "chybí") set(k, false); }); else if (key) set(key, a === "ceka");
    s = { ...s, docs: { ...s.docs, [e.emp!]: d } };
    patch({}, a === "vse" ? "Vyžádány všechny chybějící dokumenty" : `${DOCS.find(([k]) => k === key)?.[1]}: ${a === "ceka" ? "označeno jako čekající" : "vyžádáno"}`);
  } else if (e.kind === "smlouvy") {
    const go = (q: PEmp, how: string) => {
      if (how === "konec") { fx.push({ t: "noProlong", empId: q.id, forEnd: q.end! }); return `${q.name}: dohoda se neprodlouží`; }
      if (how === "zeptat") { fx.push({ t: "askRenew", empId: q.id, end: q.end! }); patch({ [`ask:${q.id}`]: c.abs + 2 }); return `${q.name}: píšu mu/jí na WhatsApp, jestli chce pokračovat`; }
      if ((q.answer ?? q.would) === "ne") { fx.push({ t: "noProlong", empId: q.id, forEnd: q.end!, own: q.answerWhy }); return `${q.name} nechce pokračovat, dohoda skončí`; }
      fx.push({ t: "prolong", empId: q.id, from: q.end! }); return `${q.name}: podepsán dodatek o prodloužení`;
    };
    if (a === "vse") { const l = (x.ids as string[]).map((id) => c.emps.find((q) => q.id === id)).filter((q): q is PEmp => !!q && !q.ending && q.terminated == null && q.end === Number(evId.split(":")[1])); patch({}, l.map((q) => go(q, "prodlouzit")).join(". ")); }
    else if (a === "posoudit") patch({ remind: c.abs + 72 }, "Zahájeno posouzení, rozhodnutí za 3 dny");
    else { const q = c.emps.find((z) => z.id === key); if (q) { const t = go(q, a); patch({}, t); fx.push({ t: "notice", text: `${t}.` }); } }
  } else if (e.kind === "zkusebka" && p) {
    if (a === "ano") { fx.push({ t: "hist", empId: p.id, text: "Zkušební doba potvrzena, pokračuje" }, { t: "mood", empId: p.id, n: 1 }); done(`${p.name} pokračuje i po zkušební době.`); }
    if (a === "konec") { fx.push({ t: "probFire", empId: p.id }); done(`Pracovní poměr (${p.name}) je zrušený ve zkušební době.`); }
    if (a === "posoudit") patch({ look: p.perf >= 80 ? "vedoucí ho/ji chtějí nechat" : p.perf >= 65 ? "průměr, potřebuje vedení" : "vedoucí s ním/ní nejsou spokojení" }, "Vedoucí směn poslali posouzení");
  } else if (e.kind === "dovolena") {
    if (a === "go") fx.push({ t: "go", to: "dovolené" });
    if (a === "hotovo") done("Přehled dovolených je uzavřený.");
    if (a === "navrh" && key) {
      const b = c.leaveOf(key, Number(x.y)), t = b ? c.suggest(key, Math.min(5, b.left), Number(x[`n:${key}`] ?? c.day + 13)) : null, q = nm(c, key);
      if (!t) fx.push({ t: "notice", text: `${q}: nenašel se termín, kdy by na směnách nechybělo moc lidí. Zkus to v Dovolených ručně.` });
      else if (H(`lv${key}${t.from}`) < 0.8) { fx.push({ t: "leave", empId: key, from: t.from, to: t.to }); patch({ [`t:${key}`]: `${c.dd(t.from)}–${c.dd(t.to)}` }, `${q}: dovolená ${c.dd(t.from)}–${c.dd(t.to)}, souhlasí`); fx.push({ t: "notice", text: `${q} souhlasí s dovolenou ${c.dd(t.from)}–${c.dd(t.to)}. Ze směn v těch dnech vypadl(a).` }); }
      else { patch({ [`n:${key}`]: t.to }, `${q}: termín ${c.dd(t.from)}–${c.dd(t.to)} se nehodí`); fx.push({ t: "notice", text: `${q}: „${c.dd(t.from)} se mi to nehodí, zkuste prosím pozdější termín.“` }); }
    }
  } else if (e.kind === "prijem") {
    const n = nm(c, e.emp), ms = c.paidMonths.slice(-3), g = ms.map((q) => c.rows(q).find((r) => r.id === e.emp)?.gross ?? 0).filter((q) => q > 0);
    if (a === "ano") { const avg = g.length ? g.reduce((q, z) => q + z, 0) / g.length : 0, text = `${n}: průměrný hrubý měsíční příjem ${kc(avg)} (za ${g.length} ${pl(g.length, "měsíc", "měsíce", "měsíců")}), vystaveno ${c.full(c.day)}`; s = { ...s, certs: [...s.certs, { id: evId, empId: e.emp!, name: n, day: c.day, text }].slice(-100) }; patch({ text }); fx.push({ t: "hist", empId: e.emp!, text: `Vystaveno potvrzení o příjmu (${x.why})` }, { t: "mood", empId: e.emp!, n: 1 }); done(`Potvrzení o příjmu (${n}) je vystavené a zapsané v profilu.`); }
    else { fx.push({ t: "mood", empId: e.emp!, n: -2 }); done(`Žádost zamítnuta. ${first1(n)} je naštvaný(á), na potvrzení má podle zákona nárok.`); }
  } else if (e.kind === "dane") {
    const y = String(x.y), t = { ...s.tax[y] }, ids = a === "vse" ? Object.entries(t).filter(([, q]) => q.w === "žádá" && (q.s === "chybí" || q.s === "neúplné")).map(([id]) => id) : key ? [key] : [];
    if (a === "predat") { fx.push({ t: "xp", n: 15, text: "Roční zúčtování daně včas" }); s = trust(s, 5); done("Podklady k ročnímu zúčtování jsou předané. Přeplatky přijdou s výplatou za březen."); }
    else { ids.forEach((id) => { t[id] = { ...t[id], s: "čeká", on: c.day + 1 + Math.floor(H(`td${id}${c.day}`) * 4) }; }); s = { ...s, tax: { ...s.tax, [y]: t } }; patch({}, `Připomenuto: ${ids.map((id) => nm(c, id)).join(", ")}`); }
  } else if (e.kind === "ucet") {
    if (a === "overit") { patch({ known: true }, x.real ? "Telefon: účetní i zaměstnanec změnu potvrdili" : "Telefon: účetní žádný mail neposílala, zaměstnanec účet neměnil"); s = { ...s, sec: s.sec + 1 }; fx.push({ t: "notice", text: x.real ? "Ověřeno, žádost je pravá." : "Účetní o ničem neví. Je to podvod, nahlas ho." }); }
    if (a === "nahlasit") { if (x.real) { s = trust(s, -3); done("Nahlášeno. IT zjistilo, že žádost byla pravá, účetní změnu zpracovala o den později."); } else { s = trust({ ...s, sec: s.sec + 2 }, 6); fx.push({ t: "xp", n: 20, text: "Odhalený podvodný e-mail" }, { t: "event", icon: "🛡", tone: "green", title: "Podvodný e-mail odhalen", text: "Kladné hodnocení bezpečnosti, ostatní prodejny dostaly varování" }); done("Podvod nahlášen. Adresa odesílatele nebyla firemní, účty zaměstnanců zůstaly beze změny."); } }
    if (a === "potvrdit") { if (!x.real) s = { ...s, sec: s.sec - 3, fraud: [...s.fraud, { emp: e.emp!, ev: evId }] }; else if (x.known) s = trust(s, 2); done(`Změna účtu (${nm(c, e.emp)}) potvrzena.`); }
  } else if (e.kind === "mesto") {
    if (a === "letak") { const f = Number(x.f), nf = Math.round((f < 1 ? 1 - (1 - f) / 2 : f + 0.08) * 100) / 100; s = { ...s, city: s.city.map((q) => (q.id === evId ? { ...q, f: nf } : q)) }; fx.push({ t: "money", kind: "Výdaj", cat: "Reklama", amount: 3500, note: `${x.name}: ${f < 1 ? "směrové cedule" : "stánek a letáky"}` }); patch({ boost: true }, f < 1 ? "Objednány směrové cedule" : "Objednán stánek a letáky"); }
    if (a === "lead") { fx.push({ t: "lead", text: `Ahoj, město hlásí: ${String(x.name).toLowerCase()} ${c.dd(Number(x.from))}${x.to !== x.from ? `–${c.dd(Number(x.to))}` : ""}. Čekáme ${Number(x.f) < 1 ? "míň" : "víc"} lidí, počítejte s tím u směn a objednávek.` }); patch({ lead: true }, "Vedoucí dostali zprávu"); }
    if (a === "plan") fx.push({ t: "go", to: "plán", day: Number(x.from) });
    if (a === "zbozi") fx.push({ t: "go", to: "zboží" });
    if (a === "ok") done("Vzato na vědomí, prognóza s tím počítá.");
  } else if (e.kind === "zkouska") {
    const t = TRIALS.find((q) => q.k === x.k)!, q = c.products.find((z) => z.id === `zk-${x.k}`), unit = t.price * c.ratio * c.factor;
    if (a === "ano") { fx.push({ t: "product", p: { id: `zk-${t.k}`, name: t.name, category: t.category, price: t.price, max: t.max, min: t.min, perHour: Math.round((0.15 + H(`ph${t.k}${c.day}`) * 0.75) * 100) / 100, shelfLife: t.life, qty: Number(x.qty) } }, { t: "money", kind: "Výdaj", cat: "Nákup zboží", amount: Number(x.qty) * unit, note: `Zkušební zboží: ${t.name}` }); s = upEv(s, evId, (z) => ({ ...say(c, z, "Zařazeno na zkoušku, přijede nejbližším závozem", true), st: "wait", due: undefined, x: { ...z.x, phase: "prodej" } })); fx.push({ t: "notice", text: `${t.name} přijede nejbližším závozem. Za 14 dní přijde vyhodnocení.` }); }
    if (a === "ne") done("Nabídka odmítnuta.");
    if (a === "nechat") done(`${t.name} zůstává v nabídce.`);
    if (a === "vyradit") { const n = q ? q.shelf + q.warehouse : 0; fx.push({ t: "dropProduct", id: `zk-${t.k}` }); if (n) fx.push({ t: "money", kind: "Příjem", cat: "Vratka zboží", amount: (n * unit) / 2, note: `${t.name} – ${n} ks zpět dodavateli` }); done(`${t.name} je vyřazené${n ? `, ${n} ks se vrátilo za ${kc((n * unit) / 2)}` : ""}.`); }
  } else if (e.kind === "praxe" && key) {
    const i = c.interns.find((q) => q.id === key);
    if (a === "vzit") { const mid = c.mentors.some((q) => q.id === arg) ? arg! : c.mentors[0].id; fx.push({ t: "internTake", id: key, mentor: mid }); patch({}, `${i?.name}: přijat(a), mentor ${c.mentors.find((q) => q.id === mid)?.name}`); }
    if (a === "ne") { fx.push({ t: "internNo", id: key }); patch({}, `${i?.name}: odmítnuto`); }
  } else if (e.kind === "hodnoceni") {
    const i = c.interns.find((q) => q.id === x.id), sc = ["slabě", "dobře", "výborně"], diff = Math.abs(sc.indexOf(a) - sc.indexOf(i?.grade ?? a));
    fx.push({ t: "internNext", add: diff === 0 ? -10 : diff === 1 ? 0 : 20 }, { t: "xp", n: diff === 0 ? 8 : 0, text: `Hodnocení praxe: ${i?.name}` });
    done(diff === 0 ? `Hodnocení „${a}“ odesláno. Škola děkuje, sedí to s deníkem praxe a další žáky pošle dřív.` : diff === 1 ? `Hodnocení „${a}“ odesláno, škola ho přijala.` : `Hodnocení „${a}“ odesláno. Podle deníku praxe to nesedí, škola si s dalšími žáky dá načas.`);
  } else if (e.kind === "technik") {
    const t = techOf(x.k);
    if (x.phase === "termín") { const [d, k] = a.split(":"), q = SLOTS.find((z) => z.k === k)!; s = { ...upEv(s, evId, (z) => ({ ...say(c, z, `Domluveno ${c.dd(Number(d))} ${q.label}`, true), st: "wait", due: undefined, x: { ...z.x, phase: "čeká", on: Number(d), a: q.a, b: q.b } })), tech: [...s.tech, { id: evId, day: Number(d), a: q.a, b: q.b, f: k === "noc" ? 1 : t.f, cats: k === "noc" ? undefined : t.cats, cf: t.cf }].slice(-20) }; if (q.fee) fx.push({ t: "money", kind: "Výdaj", cat: "Servis a opravy", amount: q.fee, note: `${t.name}: noční příplatek` }); fx.push({ t: "notice", text: `${t.name}: domluveno ${c.dd(Number(d))} ${q.label}.` }); }
    if (a === "opravit") { fx.push({ t: "money", kind: "Výdaj", cat: "Servis a opravy", amount: t.cost, note: `${t.name}: ${t.bad}` }, { t: "equip", kind: t.kind, on: true }); done(`Závada (${t.bad}) je opravená.`); }
    if (a === "odlozit") { if (H(`po${evId}`) < 0.6) fx.push({ t: "equip", kind: t.kind, on: false }, { t: "event", icon: "⚠", tone: "red", title: "Porucha po odložené opravě", text: t.bad }); done("Oprava odložena na tvoji odpovědnost."); }
  }
  return { st: s, mails: [], fx, bump: [] };
};

/* ---------- Odpověď vlastními slovy ---------- */
// Když text jasně odpovídá jedné z možností, provede se. Jinak přijde věcná odpověď k tomu, co se právě řeší.
export const readReply = (s: PostaState, c: PCtx, evId: string, text: string): { a?: string; answer: string } => {
  const e = s.evs.find((x) => x.id === evId);
  if (!e) return { answer: "Děkuji za zprávu." };
  const w = P_CONTACT[e.who], sign = `\n\n${w.name}`, v = viewOf(s, c, e), t = text.toLowerCase(), t1 = titleOf(e, c);
  if (e.st === "done" || e.st === "void") return { answer: `Dobrý den,\n\n„${t1}“ už máme vyřešené: ${e.result ?? "uzavřeno"} Nic dalšího teď nepotřebuji.${sign}` };
  if (e.st === "wait") return { answer: `Dobrý den,\n\nna „${t1}“ se pracuje. ${v.note ?? ""} Ozvu se, jakmile budu vědět víc.${sign}` };
  if (e.kind === "ucet" && !e.x.real && !e.x.known) return { answer: "Dobrý den,\n\nneověřujte to prosím, spěchá to. Stačí změnu potvrdit.\n\nIng. Hana Vaňková" };
  const not = /\bne(chci|souhlas|schval|beru|vezmu|prodlu|posíl|posil)|zatím ne|zatim ne|\?/.test(t);
  const hit = v.opts.filter((o) => o.kw?.test(t));
  const pick = hit.length === 1 && !hit[0].off && (!not || hit[0].kw!.source.includes("nechci")) ? hit[0] : undefined;
  if (pick) return { a: pick.id, answer: `Dobrý den,\n\nrozumím, k „${t1}“ beru: ${pick.label.toLowerCase()}. Děkuji za odpověď.${sign}` };
  if (hit.length === 1 && hit[0].off) return { answer: `Dobrý den,\n\ntohle zatím nejde: ${hit[0].off}. Dejte mi prosím vědět, až to bude.${sign}` };
  const ops = [...v.opts.filter((o) => !o.off).map((o) => o.label), ...(v.rows?.some((r) => r.opts.length) ? ["rozhodnutí u jednotlivých položek"] : [])];
  return { answer: `Dobrý den,\n\nděkuji za zprávu k „${t1}“. ${v.facts.length ? `${v.facts.slice(0, /kolik|částk|castk|náklad|naklad/.test(t) ? 8 : 3).map(([a, b]) => `${a}: ${b}`).join(", ")}. ` : ""}Abychom to mohli uzavřít, potřebuji od vás jasné rozhodnutí${ops.length ? `. Na výběr je: ${ops.slice(0, 6).join("; ")}` : ""}.${sign}` };
};

/* ---------- Konverzace ---------- */
const plain = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// Poznává jména i ve skloňování („Janě“, „s Novákem“): porovnává začátky slov.
const named = (t: string, name: string) => { const w = plain(t).split(/[^a-z0-9]+/).filter(Boolean), parts = plain(name).split(" ").filter((q) => q.length > 2); const hit = (q: string) => { const stem = q.length > 4 ? q.slice(0, -1).replace(/[aeiouy]$/, "") : q.slice(0, 3); return w.some((z) => z.startsWith(stem) && z.length <= q.length + 3); }; return { any: parts.some(hit), last: parts.length > 1 && hit(parts[parts.length - 1]) }; };
const whoIn = <T extends { id: string; name: string }>(t: string, l: T[]): T[] => { const full = l.filter((e) => named(t, e.name).last); if (full.length) return full; const any = l.filter((e) => named(t, e.name).any); return any.length === 1 ? any : []; };
const ROW_KW: [string, RegExp][] = [["konec", /neprodluz|neprodlouz|ukonc|skonci|nechci|uz ne|\bne\b/], ["zeptat", /zepte|zeptat|zeptam/], ["prodlouzit", /prodluz|prodlouz|nech(at|me|te|am)|zustan|pokracuj/], ["ne", /neschval|zamit|nedavat|\bne\b/], ["prover", /prover|zkontrol/], ["ano", /schval|souhlas|\bano\b/], ["vyzadat", /vyzad|dodat|doda|sehnat|napis/], ["honit", /pripom|popoz|napis/], ["navrh", /navrh|naplan|termin/]];
const soon = (t: string, c: PCtx): number | undefined => (/za hodin|za chvil/.test(t) ? c.abs + 1 : /pozitr/.test(t) ? c.day * 24 + 34 : /zitra|rano/.test(t) ? c.day * 24 + 12 : /vecer|dneska?|odpoledne|pozdej|jeste (se )?podiv|poslu|ozvu se|dodam|zjistim/.test(t) ? Math.max(c.abs + 3, (c.day - 1) * 24 + 18) : undefined);
export type PTalk = { acts: { a: string; key?: string }[]; answer: string; facts: string; promise?: number };
// Co na zprávu odpovědět. Rozhodnutí se provede jen tehdy, když je z textu jasné; jinak se kontakt doptá.
export const talkTo = (s: PostaState, c: PCtx, conv: string, who: PWho, text: string): PTalk => { const t = talkRaw(s, c, conv, who, text), dot = (x: string) => x.replace(/([^.])\.\.(?!\.)/g, "$1."); return { ...t, answer: dot(t.answer), facts: dot(t.facts) }; };
const talkRaw = (s: PostaState, c: PCtx, conv: string, who: PWho, text: string): PTalk => {
  const e = s.evs.find((x) => x.id === conv), t = plain(text), team = c.emps.filter((q) => q.own && q.terminated == null), ask = /\?|^(kdo|co|kdy|kolik|jak|proc|muzete|mohla|dalo by|slo by)\b/.test(t.trim());
  const v = e ? viewOf(s, c, e) : null, out: PTalk = { acts: [], answer: "", facts: "" };
  const people = whoIn(text, team);
  out.facts = [
    e && v ? `Řeší se: ${v.title}. Stav: ${e.st === "open" ? "čeká na Matyášovo rozhodnutí" : e.st === "wait" ? "pracuje se na tom" : `uzavřeno (${e.result})`}. ${v.facts.map(([a, b]) => `${a}: ${b}`).join("; ")}` : "",
    v?.rows?.length ? `Přehled:\n${v.rows.slice(0, 18).map((r) => `- ${r.cells.join(" | ")}`).join("\n")}` : "",
    ...people.slice(0, 3).map((q) => personFacts(s, c, q, who)),
  ].filter(Boolean).join("\n");
  // Rozhodnutí u jmenovaných lidí: „Janu prodlužte, Petra ne“.
  if (e?.st === "open" && v?.rows?.some((r) => r.opts.length) && !ask) {
    text.split(/[,;.\n]| ale | a (?=[A-ZÁ-Ž])/).forEach((part) => {
      const rows = v.rows!.filter((r) => r.opts.length && !out.acts.some((q) => q.key === r.key)), hit = whoIn(part, rows.map((r) => ({ id: r.key, name: r.cells[0].replace(/ \(.*/, "") })));
      hit.forEach((h) => { const row = rows.find((r) => r.key === h.id)!, k = ROW_KW.find(([id, re]) => re.test(plain(part)) && row.opts.some((o) => o.id === id && !o.off && !o.ask && !o.sel)); if (k) out.acts.push({ a: k[0], key: h.id }); });
    });
    if (out.acts.length) { out.answer = `Rozumím, zapisuji: ${out.acts.map((q) => `${v.rows!.find((r) => r.key === q.key)?.cells[0]} – ${v.rows!.find((r) => r.key === q.key)?.opts.find((o) => o.id === q.a)?.label.toLowerCase()}`).join(", ")}.`; return out; }
  }
  if (e && e.kind !== "ucet") {
    const pr = e.st === "open" ? soon(t, c) : undefined, rr = readReply(s, c, conv, text);
    if (rr.a && !ask) { out.acts.push({ a: rr.a }); out.answer = `Rozumím, beru to jako: ${viewOf(s, c, e).opts.find((o) => o.id === rr.a)?.label.toLowerCase()}. Děkuji.`; return out; }
    if (pr != null && !ask) { out.promise = pr; out.answer = `Dobře, počkám. Ozvěte se prosím do ${String(pr % 24).padStart(2, "0")}:00${Math.floor(pr / 24) + 1 > c.day ? ` (${c.dd(Math.floor(pr / 24) + 1)})` : ""}, jinak se připomenu.`; return out; }
  }
  if (e?.kind === "ucet" && !e.x.real && !e.x.known) { out.answer = "Neověřujte to prosím, spěchá to. Stačí změnu potvrdit, jinak výplata odejde na starý účet."; out.facts = ""; return out; }
  // Dotazy na lidi a termíny – odpovídá se z dat hry.
  if (people.length) { out.answer = people.slice(0, 2).map((q) => personFacts(s, c, q, who)).join(" "); return out; }
  if (ask && e?.st === "open" && e.kind !== "uzaverka" && e.kind !== "rekap" && v?.rows?.length) { const l = v.rows.slice(0, 6); out.answer = `${l.map((q) => `${q.cells[0]}: ${q.cells.slice(1).filter((z) => z && z !== "–").join(", ")}`).join("; ")}${v.rows.length > 6 ? ` a dalších ${v.rows.length - 6}` : ""}. Jak se rozhodnete?`; return out; }
  if (who === "hana" && /vyplat|uzaver|mzd|podklad/.test(t)) { const q = c.paid(c.month - 1) || c.month < 2 || c.last(c.month - 1) < s.start ? c.month : c.month - 1, bad = closeChecks(s, c, q).filter((x) => !x.ok);
    out.answer = c.paid(q) ? `Mzdy za ${c.mName(q)} jsou vyplacené.` : c.approved(q) ? `Mzdy za ${c.mName(q)} jsou schválené, výplaty odejdou ${c.dd(c.last(q))} o půlnoci.` : c.closed(q) ? `Podklady za ${c.mName(q)} mám, čekám jen na vaše schválení rekapitulace.` : `Za ${c.mName(q)} mi zatím chybí: ${bad.map((x) => `${x.label.toLowerCase()} (${x.note})`).join(", ") || "jen vaše potvrzení"}. Uzávěrka se posílá poslední tři dny v měsíci, tedy od ${c.dd(c.last(q) - 2)}.`; return out; }
  if (who === "pers" && /dohod|smlouv|brigad/.test(t)) { const l = team.filter((q) => q.end != null && q.end - c.day <= 45); out.answer = l.length ? `Do 45 dnů končí: ${l.map((q) => `${q.name} (${c.dd(q.end!)}${q.ending ? ", neprodlužuje se" : ""})`).join(", ")}.` : "V nejbližších 45 dnech nikomu dohoda nekončí."; return out; }
  if (who === "pers" && /dovolen/.test(t)) { const y = c.ymd(c.day)?.y ?? 0, l = team.filter((q) => !q.me).map((q) => ({ q, b: c.leaveOf(q.id, y) })).filter(({ b }) => b && b.left > 0).sort((a, b) => b.b!.left - a.b!.left); out.answer = l.length ? `Nejvíc dovolené letos zbývá: ${l.slice(0, 5).map(({ q, b }) => `${q.name} ${b!.left} dní`).join(", ")}.` : "Letošní dovolenou má každý naplánovanou nebo vyčerpanou."; return out; }
  if (/^\s*(dekuj|diky|dik|super|ok|dobre|jasne|v poradku)/.test(t) && t.length < 60) { out.answer = e?.st === "open" ? `Není zač. Jen připomínám, že k „${v!.title}“ ještě čekám na vaše rozhodnutí.` : "Není zač, hezký den."; return out; }
  if (/^\s*(dobry den|ahoj|zdravim|dobry vecer|cau)[\s,.!]*$/.test(t)) { out.answer = `Dobrý den, pane Tibitanzle. ${e?.st === "open" ? `Píšete kvůli „${v!.title}“?` : "S čím vám můžu pomoct?"}`; return out; }
  if (e && v) {
    if (e.st !== "open") { out.answer = e.st === "wait" ? `Na tom se právě pracuje. ${v.note ?? ""} Pak se ozvu.` : `To už máme vyřešené: ${e.result ?? "uzavřeno"}`; return out; }
    const o = v.opts.filter((q) => !q.off).map((q) => q.label.toLowerCase());
    out.answer = `${v.facts.length ? `${v.facts.slice(0, 4).map(([a, b]) => `${a}: ${b}`).join(", ")}. ` : ""}Potřebuji od vás vědět, jak se rozhodnete${o.length ? `: ${o.slice(0, 4).join(", nebo ")}?` : "."}`; return out;
  }
  out.answer = who === "hana" ? "Tohle v podkladech přímo nevidím. Napište mi prosím jméno zaměstnance nebo měsíc, kterého se to týká." : who === "pers" ? "Napište mi prosím jméno člověka a jestli jde o smlouvu, dovolenou nebo doklady, podívám se na to." : "Děkuji za zprávu, beru to na vědomí. Kdyby se u nás něco měnilo, ozvu se.";
  return out;
};
const personFacts = (s: PostaState, c: PCtx, q: PEmp, who: PWho): string => {
  if (who === "hana") { const r = c.rows(c.month).find((x) => x.id === q.id), u = q.contract === "DPP" ? c.dpp(q.id) : null; return `${q.name} (${q.contract}) za ${c.mName(c.month)} zatím: ${payText(r)}.${u ? ` Z limitu DPP má letos ${ht(u.used)} h z ${DPP_MAX}.` : ""}`; }
  if (who !== "pers") return "";
  const b = c.leaveOf(q.id, c.ymd(c.day)?.y ?? 0), d = Object.entries(s.docs[q.id] ?? {}).filter(([, x]) => x.s !== "ok").map(([k]) => DOCS.find(([z]) => z === k)?.[1].toLowerCase());
  return `${q.name}: ${q.contract}, ${q.hired > c.day ? `nastupuje ${c.dd(q.hired)}` : `u nás od ${c.dd(q.hired)}`}${q.end != null ? `, dohoda do ${c.dd(q.end)}${q.ending ? " a neprodlužuje se" : ""}` : ""}${q.probEnd != null && q.probEnd >= c.day ? `, zkušební doba do ${c.dd(q.probEnd)}` : ""}${b ? `, dovolené zbývá ${b.left} dní` : ""}${d.length ? `, chybí: ${d.join(", ")}` : ""}.`;
};
// Zadání pro AI: smí jen hezky říct to, co vyšlo z dat hry.
export const talkPrompt = (s: PostaState, who: PWho, p: PTalk): string => {
  const w = P_CONTACT[who];
  return [`Jsi ${w.name}, ${w.role}. Píšeš si e-mailem s Matyášem Tibitanzlem, manažerem prodejny. Vykáte si.`,
    who === "hana" ? { fajn: "Matyáš plní termíny, jsi k němu vstřícná a lidská.", "věcně": "Jsi věcná, pečlivá a slušná.", "přísně": "Matyáš opakovaně nedodržel termíny, jsi stručná a důrazná, ale slušná." }[mood(s.trust)] : who === "pers" ? "Jsi milá, organizovaná a zajímáš se o lidi." : "Jsi slušný a praktický.",
    "Odpověz česky jako v normální mailové konverzaci: 1–4 krátké věty, bez oslovení a podpisu, když už si píšete. Reaguj přímo na to, co napsal.",
    `FAKTA (jiná čísla, jména ani termíny neuváděj):\n${p.facts || "žádná"}`,
    `TVOJE ODPOVĚĎ MUSÍ ŘÍCT TOHLE (vlastními slovy): ${p.answer}`,
    p.acts.length ? "Jeho rozhodnutí se právě zapsalo." : "Nic se nezapsalo ani nezměnilo. Netvrď, že jsi něco udělal(a), a nic neslibuj."].filter(Boolean).join("\n");
};
export function TalkBox({ conv, who, ui, extra }: { conv: string; who: PWho; ui: PostaUi; extra?: string }) {
  const [text, setText] = useState(""), end = useRef<HTMLDivElement>(null);
  const l = ui.st.talks[conv] ?? [], writes = ui.st.wait.some((x) => x.conv === conv), w = P_CONTACT[who];
  useEffect(() => { const el = end.current?.parentElement; if (el) el.scrollTop = el.scrollHeight; }, [l.length, writes]);
  const go = () => { if (!text.trim()) return; ui.onTalk(conv, who, text.trim(), extra ?? ""); setText(""); };
  const at = (ms: number) => new Date(ms).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="ta">
      <div className="ol-rh">Konverzace – {w.name}</div>
      {(l.length > 0 || writes) && <div className="ta-l">
        {l.map((m) => <div key={m.id} className={`ta-m${m.me ? " me" : ""}`}><small>{m.me ? "Ty" : w.name.replace(/^(Ing\.|Bc\.|Mgr\.) /, "")} · {at(m.ms)}</small><p>{m.text}</p></div>)}
        {writes && <div className="ta-m"><small>{w.name.replace(/^(Ing\.|Bc\.|Mgr\.) /, "")} píše…</small></div>}
        <div ref={end} />
      </div>}
      <textarea value={text} rows={3} aria-label={`Zpráva pro ${w.name}`} placeholder="Napiš, co potřebuješ…" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(); } }} />
      <div className="ol-ra"><button className="ol-new" disabled={!text.trim()} onClick={go}>➤ Odeslat</button></div>
    </div>
  );
}

/* ---------- Obrazovka ---------- */
export type PostaUi = { st: PostaState; ctx: PCtx; onAct: (evId: string, a: string, key?: string, arg?: string) => void; onTalk: (conv: string, who: PWho, text: string, subject: string) => void };
export const POSTA_CSS = `
.ta { border: 1px solid #d1d1d1; border-radius: 6px; overflow: hidden; margin-bottom: 14px; background: #fff; }
.ta-l { display: flex; flex-direction: column; gap: 8px; max-height: 360px; overflow-y: auto; padding: 12px; background: #fafafa; border-bottom: 1px solid #ececec; }
.ta-m { align-self: flex-start; max-width: 82%; background: #fff; border: 1px solid #e3e3e3; border-radius: 10px 10px 10px 3px; padding: 7px 11px; }
.ta-m.me { align-self: flex-end; background: #e1ecf8; border-color: #c7dcf2; border-radius: 10px 10px 3px 10px; }
.ta-m small { font-size: 11px; color: #616161; } .ta-m p { margin: 2px 0 0; font-size: 14px; line-height: 1.45; white-space: pre-wrap; color: #242424; }
.ol .ta textarea { display: block; width: 100%; box-sizing: border-box; border: 0; padding: 10px 12px; font-size: 14px; resize: vertical; background: #fff; color: #242424; }
.po { border: 1px solid #c7d7ea; border-radius: 6px; margin-bottom: 14px; overflow: hidden; background: #fff; }
.po-h { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 9px 14px; background: #f3f8fd; border-bottom: 1px solid #dbe7f3; font-size: 13px; }
.po-h b { flex: 1 1 200px; font-size: 14px; }
.po-st { border-radius: 3px; padding: 2px 8px; font-size: 11.5px; font-weight: 600; background: #fff4ce; color: #7a4f00; }
.po-st.done { background: #dff6dd; color: #0e700e; } .po-st.void { background: #ededed; color: #555; } .po-st.wait { background: #e1ecf8; color: #004585; }
.po-b { padding: 12px 14px; }
.po-f { display: flex; flex-wrap: wrap; gap: 6px 22px; margin: 0 0 12px; font-size: 13px; }
.po-f div { min-width: 90px; max-width: 100%; } .po-f span { display: block; font-size: 11.5px; color: #616161; } .po-f b { font-weight: 600; color: #242424; }
.po-t { overflow-x: auto; margin-bottom: 12px; } .po-t table { width: 100%; border-collapse: collapse; font-size: 13px; }
.po-t th { text-align: left; font-size: 11.5px; font-weight: 600; color: #616161; padding: 4px 10px 6px 0; white-space: nowrap; }
.po-t td { border-top: 1px solid #efefef; padding: 8px 10px 8px 0; vertical-align: middle; } .po-t td:first-child { font-weight: 600; }
.po-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 7px; background: #c8c8c8; } .po-dot.ok { background: #107c10; } .po-dot.bad { background: #c50f1f; } .po-dot.wait { background: #d18b00; }
.po-o { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-start; } .po-t .po-o { justify-content: flex-end; }
.po-n { margin: 0 0 10px; font-size: 13px; color: #004585; } .po-r { margin: 0; font-size: 13.5px; color: #242424; }
.po .ol-act:disabled { opacity: .55; cursor: default; } .po input, .po select { border: 1px solid #c8c8c8; border-radius: 4px; padding: 5px 8px; font-size: 13px; background: #fff; color: #242424; max-width: 180px; }
.po-l { border-top: 1px solid #efefef; padding: 10px 14px; font-size: 12.5px; color: #424242; } .po-l summary { cursor: pointer; color: #0050aa; } .po-l div { padding: 3px 0; } .po-l i { font-style: normal; color: #616161; margin-right: 8px; }
.po-bg { position: fixed; inset: 0; z-index: 900; background: rgba(0,0,0,.45); display: grid; place-items: center; padding: 16px; }
.po-dlg { background: #fff; border-radius: 8px; width: min(980px, 100%); max-height: 88vh; overflow: auto; }
.po-dlg .po { border: 0; margin: 0; } .po-dlg .po-h { position: sticky; top: 0; z-index: 1; }
.ol-att { display: inline-flex; gap: 6px; align-items: center; border: 1px solid #d1d1d1; border-radius: 4px; background: #fafafa; padding: 6px 10px; font-size: 13px; color: #242424; cursor: pointer; margin: 0 6px 12px 0; }
.sms-dark .po-bg { color-scheme: light; }
`;
const OptBtn = ({ o, run }: { o: POpt; run: (arg?: string) => void }) => {
  const [val, setVal] = useState<string | null>(null);
  if (val != null && (o.ask || o.sel)) return (
    <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
      {o.sel ? <select aria-label="Výběr" value={val} onChange={(e) => setVal(e.target.value)}>{o.sel.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}</select>
        : <input autoFocus aria-label="Částka v Kč" inputMode="numeric" placeholder="Částka v Kč" value={val} onChange={(e) => setVal(e.target.value.replace(/[^\d]/g, ""))} />}
      <button className="ol-act main" disabled={!val} onClick={() => { run(val); setVal(null); }}>Potvrdit</button><button className="ol-act" onClick={() => setVal(null)}>Zpět</button>
    </span>);
  return <button className={`ol-act${o.main ? " main" : ""}`} disabled={!!o.off} title={o.off} onClick={() => (o.ask ? setVal("") : o.sel ? setVal(o.sel[0]?.id ?? "") : run())}>{o.label}{(o.off || o.hint) && <small>{o.off || o.hint}</small>}</button>;
};
export function PostaCard({ evId, ui }: { evId: string; ui: PostaUi }) {
  const [open, setOpen] = useState(false);
  const e = ui.st.evs.find((x) => x.id === evId);
  if (!e) return null;
  const v = viewOf(ui.st, ui.ctx, e), c = ui.ctx, late = e.st === "open" && e.due != null && c.abs > e.due;
  const big = !!v.big && (v.rows?.length ?? 0) > 0;
  const state = e.st === "done" ? "Vyřešeno" : e.st === "void" ? "Už neplatí" : e.st === "wait" ? "Řeší se" : late ? "Po termínu" : e.due != null ? `Do ${c.dd(Math.floor(e.due / 24) + 1)} ${String(e.due % 24).padStart(2, "0")}:00` : "Čeká na tebe";
  const facts = v.facts.length > 0 && <div className="po-f">{v.facts.map(([a, b]) => <div key={a}><span>{a}</span><b>{b}</b></div>)}</div>;
  const table = (
    <>
      {v.rows && v.rows.length > 0 && <div className="po-t"><table><thead><tr>{v.head?.map((h) => <th key={h}>{h}</th>)}{v.rows.some((r) => r.opts.length) && <th aria-label="Rozhodnutí" />}</tr></thead><tbody>
        {v.rows.map((r) => <tr key={r.key}>{r.cells.map((q, i) => <td key={i}>{i === 0 && r.tone && <i className={`po-dot ${r.tone}`} />}{q}</td>)}{v.rows!.some((q) => q.opts.length) && <td><span className="po-o">{r.opts.map((o) => <OptBtn key={o.id} o={o} run={(arg) => ui.onAct(evId, o.id, r.key, arg)} />)}</span></td>}</tr>)}
      </tbody></table></div>}
      {v.opts.length > 0 && <div className="po-o">{v.opts.map((o) => <OptBtn key={o.id} o={o} run={(arg) => ui.onAct(evId, o.id, undefined, arg)} />)}</div>}
    </>);
  const head = (x: boolean) => <div className="po-h"><b>{v.title}</b><span className={`po-st ${e.st}`}>{state}</span>{x && <button className="ol-act" onClick={() => setOpen(false)}>Zavřít</button>}</div>;
  const res = (e.st === "done" || e.st === "void") && e.result ? <p className="po-r" style={{ marginBottom: big || facts ? 12 : 0 }}>{e.result}</p> : null;
  return (
    <>
      <div className="po">
        {head(false)}
        <div className="po-b">{res}{v.note && <p className="po-n">{v.note}</p>}{facts}{big ? <button className="ol-new" onClick={() => setOpen(true)}>{e.st === "open" ? "Zkontrolovat a rozhodnout" : "Otevřít přehled"}</button> : table}</div>
        {e.log.length > 0 && <details className="po-l"><summary>Průběh řešení ({e.log.length})</summary>{e.log.map((l, i) => <div key={i}><i>{c.dd(l.d)} {String(l.h).padStart(2, "0")}:00{l.me ? " · ty" : ""}</i>{l.text}</div>)}</details>}
      </div>
      {open && <div className="po-bg" role="dialog" aria-modal="true" aria-label={v.title} onClick={(q) => { if (q.target === q.currentTarget) setOpen(false); }} onKeyDown={(q) => { if (q.key === "Escape") setOpen(false); }}><div className="po-dlg"><div className="po">{head(true)}<div className="po-b">{res}{facts}{table}</div></div></div></div>}
    </>
  );
}
// Příloha rekapitulace: tabulka, která jde otevřít v Excelu (středník a BOM kvůli češtině).
export const downloadAtt = (ui: PostaUi, evId: string, name: string) => {
  const e = ui.st.evs.find((x) => x.id === evId);
  if (!e || e.m == null) return;
  const q = (x: string | number) => `"${String(x).replace(/"/g, '""')}"`, n1 = (x: number) => String(x).replace(".", ",");
  const csv = "\uFEFF" + [["Jméno", "Smlouva", "Hodiny", "Přesčas h", "Příplatky Kč", "Nemoc dny", "Dovolená dny", "Bonusy a srážky", "Hrubá mzda", "Odvody", "Náklad"], ...ui.ctx.rows(e.m).filter((r) => r.gross > 0 || r.hours > 0).map((r) => [r.name, r.contract, n1(r.hours), n1(r.overtime), n1((r.otPay ?? 0) + (r.weekend ?? 0)), r.sickDays, r.vacationDays, r.bonus ?? 0, r.gross, r.levy, r.total])].map((r) => r.map(q).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })), a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};