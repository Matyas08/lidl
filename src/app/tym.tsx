"use client";
// Lidé → Dění v týmu: náborový den, praktikanti ze školy, akce pro tým a otevření nové prodejny.
// Tady jsou typy, pravidla a obrazovka. Lidi, směny, peníze a zprávy mění page.tsx (teamUi a hodinový krok).
import { useState } from "react";

/* ---------- Typy ---------- */
type SkillKey = "pokladna" | "cerstvost" | "sklad" | "pekarna" | "spolehlivost";
export type TSkills = Record<SkillKey, number>;
// Uchazeč z náboru (Candidate v page.tsx má polí víc, tady stačí tohle).
export type FairCand = { id: string; name: string; age: number; experience: string; contract: string; expected: number; position: string; skills: TSkills; workDays?: number[] };
export type FairQ = "proc" | "praxe" | "kdy" | "stres";
export type FairApp<C extends FairCand = FairCand> = {
  c: C; real: TSkills; weekend: boolean; temper: 1 | 2 | 3; // skutečnost, kterou ukážou až odpovědi
  asked: FairQ[]; state: "čeká" | "přijat" | "zásobník" | "ne";
};
export type Fair<C extends FairCand = FairCand> = { id: string; day: number; ad: FairAd; state: "plán" | "běží" | "hotovo"; apps: FairApp<C>[]; short?: boolean }; // short = naplánováno den předem, přijde jich míň
export type FairAd = "letaky" | "site";
export type Intern = {
  id: string; name: string; school: string; likes: SkillKey; eager: number; start: number; end: number; days: number[];
  state: "nabídka" | "tady" | "hotovo" | "ne"; mentorId?: string; empId?: string; points: number; seen: number; missed: number;
  log: { day: number; text: string }[]; doneDay?: number; hired?: boolean;
};
type PartyKind = "pizza" | "bowling" | "vecere";
export type Party = { id: string; kind: PartyKind; day: number; late: boolean; comp: boolean; state: "plán" | "hotovo"; came?: number; cost?: number; result?: string };
export type Opening = {
  id: string; town: string; days: number[]; need: number; picks: string[]; state: "nabídka" | "jede" | "hotovo" | "ne";
  want?: { id: string; name: string; done?: string }; result?: string; half?: boolean;
};
export type TeamState<C extends FairCand = FairCand> = {
  fair?: Fair<C>; interns: Intern[]; party?: Party; opening?: Opening;
  nextIntern?: number; nextOpening?: number; partyFrom?: number; log: { day: number; icon: string; text: string }[];
};
export const EMPTY_TEAM: TeamState<never> = { interns: [], log: [] };
export const isTeam = (x: unknown) => !!x && typeof x === "object" && Array.isArray((x as TeamState).interns) && Array.isArray((x as TeamState).log);
export const isInternId = (id?: string) => !!id && id.startsWith("prakt-"); // praktikant: sám nesmí na pokladnu, k peci ani vést směnu

/* ---------- Pomocné ---------- */
const uid = () => crypto.randomUUID();
const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));
const pick = <T,>(l: readonly T[]): T => l[Math.floor(Math.random() * l.length)];
const fem = (n: string) => /á$/.test(n.trim()) || /[ae]$/.test(n.split(" ")[0]);
const g = (n: string, m: string, f: string) => (fem(n) ? f : m);
const pl = (n: number, a: string, b: string, c: string) => `${n} ${n === 1 ? a : n >= 2 && n <= 4 ? b : c}`;
const kc = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")} Kč`;
const SKILL: Record<SkillKey, string> = { pokladna: "pokladna", cerstvost: "ovoce a zelenina", sklad: "doplňování a sklad", pekarna: "pekárna", spolehlivost: "spolehlivost" };
const hash = (s: string) => { let n = 2166136261; for (let i = 0; i < s.length; i++) n = Math.imul(n ^ s.charCodeAt(i), 16777619); n ^= n >>> 13; n = Math.imul(n, 1540483477); return (n ^ (n >>> 15)) >>> 0; };
export const teamLog = <S extends TeamState>(s: S, day: number, icon: string, text: string): S => ({ ...s, log: [{ day, icon, text }, ...s.log].slice(0, 40) });
// cal: closed = zavřeno, wd = den v týdnu (0 = pondělí), skip = svátky a prázdniny (praxe ani otevření nezačíná)
export type TeamCal = { closed: (d: number) => boolean; wd: (d: number) => number; skip: (d: number) => boolean };
const nextMonday = (from: number, cal: TeamCal) => { let d = from; for (let i = 0; i < 60 && (cal.wd(d) !== 0 || cal.skip(d)); i++) d++; return d; };
const twoWeeks = (start: number, cal: TeamCal) => Array.from({ length: 12 }, (_, i) => start + i).filter((d) => cal.wd(d) < 5 && !cal.closed(d));

/* ---------- Náborový den ---------- */
export const FAIR_FROM = 14; // začátek ve 14:00, rozhodnout se jde do 12:00 druhého dne
export const FAIR_AD: Record<FairAd, { name: string; cost: number; n: [number, number] }> = {
  letaky: { name: "Letáky a plakát ve výloze", cost: 2500, n: [5, 7] },
  site: { name: "Letáky a sociální sítě", cost: 6000, n: [9, 12] },
};
export const fairEnd = (f: Fair) => f.day * 24 + 12;
export const makeFairApps = <C extends FairCand>(ad: FairAd, short: boolean, make: () => C): FairApp<C>[] =>
  Array.from({ length: Math.ceil(rnd(...FAIR_AD[ad].n) * (short ? 0.6 : 1)) }, () => {
    const c = make();
    // Co o sobě kdo napíše, nemusí být pravda: skutečnost je o kousek jinde a ukážou ji odpovědi.
    const real = Object.fromEntries((Object.keys(c.skills) as SkillKey[]).map((k) => [k, Math.max(1, Math.min(5, c.skills[k] + pick([-2, -1, 0, 0, 0, 1])))])) as TSkills;
    return { c, real, weekend: Math.random() < 0.7, temper: pick([1, 2, 2, 3, 3] as const), asked: [], state: "čeká" as const };
  });
const MAX_Q = 3;
const QS: { k: FairQ; q: string }[] = [
  { k: "proc", q: "Proč jste skončili v minulé práci?" },
  { k: "praxe", q: "Co z práce v obchodě už umíte?" },
  { k: "kdy", q: "Můžete i o víkendech?" },
  { k: "stres", q: "Co uděláte, když na vás zákazník křičí?" },
];
const mainSkill = (pos: string): SkillKey => (/pokladní/i.test(pos) ? "pokladna" : /pekař/i.test(pos) ? "pekarna" : /čerstv/i.test(pos) ? "cerstvost" : /krabic|sklad/i.test(pos) ? "sklad" : "spolehlivost");
type Ans = { text: string; good: -1 | 0 | 1 };
const answer = (a: FairApp, k: FairQ): Ans => {
  const n = a.c.name, h = hash(`${a.c.id}${k}`), of = (l: string[]) => l[h % l.length];
  if (k === "proc") return a.real.spolehlivost >= 4 ? { good: 1, text: of(["Končila mi smlouva na dobu určitou. Klidně tam zavolejte, rádi mě doporučí.", `Přestěhoval${g(n, "", "a")} jsem se sem. Tam jsem nechyběl${g(n, "", "a")} ani den.`]) }
    : a.real.spolehlivost === 3 ? { good: 0, text: of(["Už mě to tam nebavilo, chci zkusit něco jiného.", "Měli jsme dlouhé směny a málo lidí."]) }
      : { good: -1, text: of(["Nesedli jsme si s vedoucím. Pořád řešil, že chodím o pár minut později.", `Prostě jsem jednou nepřiš${g(n, "el", "la")} a pak už to nemělo cenu.`]) };
  if (k === "praxe") {
    const s = mainSkill(a.c.position), v = a.real[s];
    return v >= 4 ? { good: 1, text: `${SKILL[s].charAt(0).toUpperCase()}${SKILL[s].slice(1)}? To zvládnu hned od prvního dne. Vysvětlím vám klidně i postup.` }
      : v === 3 ? { good: 0, text: `${SKILL[s].charAt(0).toUpperCase()}${SKILL[s].slice(1)} mi nějak jde, chvíli ale budu potřebovat pomoct.` }
        : { good: -1, text: "No, v životopise je to trochu nadnesené. Musel by mi to někdo ukázat od začátku." };
  }
  if (k === "kdy") return a.weekend ? { good: 1, text: of(["Jasně, s víkendy počítám.", "Víkendy mi nevadí, aspoň mám volno přes týden."]) } : { good: -1, text: of(["Víkendy bych radši ne. Tak jednou do měsíce.", "O víkendu mám zápasy, to by nešlo."]) };
  return a.temper === 3 ? { good: 1, text: "Nechám ho domluvit, omluvím se a zkusím to vyřešit. Když to nejde, zavolám vedoucí směny." }
    : a.temper === 2 ? { good: 0, text: `Asi bych pro někoho doš${g(n, "el", "la")}. Nevím, co bych mu měl${g(n, "", "a")} říct.` }
      : { good: -1, text: `Tak bych mu to vrátil${g(n, "", "a")}, ne? Nenechám na sebe řvát.` };
};
// Jak se rozhovor promítne do výkonu po nástupu (reálné dovednosti se předávají zvlášť).
export const fairPerf = (a: FairApp) => (a.temper - 2) * 4 - (a.c.contract === "HPP" && !a.weekend ? 4 : 0);
export const fairBest = <C extends FairCand>(apps: FairApp<C>[], n: number) =>
  [...apps].filter((a) => a.state === "čeká").sort((a, b) => sum(b.real) - sum(a.real)).slice(0, n);
const sum = (s: TSkills) => s.pokladna + s.cerstvost + s.sklad + s.pekarna + s.spolehlivost;

/* ---------- Praktikanti ---------- */
const SCHOOLS = ["SOU obchodní", "Střední škola obchodu a služeb", "SOU potravinářské"];
export const makeInterns = (day: number, cal: TeamCal, name: (female: boolean) => string): Intern[] => {
  const start = nextMonday(day + 3, cal), days = twoWeeks(start, cal), school = pick(SCHOOLS);
  return Array.from({ length: Math.random() < 0.6 ? 2 : 1 }, () => ({
    id: uid(), name: name(Math.random() < 0.5), school, likes: pick(["pokladna", "cerstvost", "sklad", "pekarna"] as const), eager: rnd(1, 5),
    start, end: days[days.length - 1], days, state: "nabídka" as const, points: 0, seen: start - 1, missed: 0, log: [],
  }));
};
// Jeden den praxe: s mentorem na směně se naučí nejvíc, bez něj míň, a když není ve směně, nic.
export const internDay = (i: Intern, d: number, how: "mentor" | "sám" | "nic", mentorSkill: number, mentorName: string): Intern => {
  const add = how === "mentor" ? Math.round(5 + mentorSkill + i.eager) : how === "sám" ? 3 + Math.round(i.eager / 2) : 0;
  const text = how === "mentor" ? `S mentorem (${mentorName}): ${pick(["válcování MOPRA", "příprava akce", "doplňování trvanlivého", "přebírání ovoce a zeleniny", "markování pod dohledem"])}`
    : how === "sám" ? "Mentor na směně nebyl, celý den jen rovnání regálů" : `V plánu směn ${g(i.name, "nebyl", "nebyla")}, nic se ${g(i.name, "nenaučil", "nenaučila")}`;
  return { ...i, seen: d, points: Math.min(100, i.points + add), missed: i.missed + (how === "nic" ? 1 : 0), log: [{ day: d, text: `${text}${add ? ` (+${add})` : ""}` }, ...i.log].slice(0, 12) };
};
export const internGrade = (i: Intern) => (i.points >= 75 ? "výborně" : i.points >= 45 ? "dobře" : "slabě");
export const internSkills = (i: Intern): TSkills => {
  const lv = i.points >= 75 ? 4 : i.points >= 45 ? 3 : 2;
  return { pokladna: 2, cerstvost: 2, sklad: 3, pekarna: 1, spolehlivost: Math.max(2, Math.min(5, i.eager)), [i.likes]: lv } as TSkills;
};
const HIRE_DAYS = 7;

/* ---------- Akce pro tým ---------- */
const PARTY: Record<PartyKind, { name: string; icon: string; per: number; mood: number; perf: number; text: string }> = {
  pizza: { name: "Pizza v zázemí", icon: "🍕", per: 150, mood: 1, perf: 1, text: "Levné a rychlé. Lidi si popovídají." },
  bowling: { name: "Bowling", icon: "🎳", per: 380, mood: 2, perf: 2, text: "Dvě hodiny drah a pití. Většinu lidí to baví." },
  vecere: { name: "Večeře v restauraci", icon: "🍽", per: 650, mood: 3, perf: 2, text: "Nejdražší, ale lidi si řeknou, že si jich vážíš." },
};
const COMP = 200; // poukázka pro toho, kdo musí zůstat na směně
export const PARTY_GAP = 21; // dní, než další akce zase něco přinese
export const partyInfo = (k: PartyKind) => PARTY[k];
export const partyAt = (p: { late: boolean }) => (p.late ? 21 * 60 + 30 : 19 * 60);
export const partyEnd = (p: Party) => (p.day - 1) * 24 + (p.late ? 24 : 22);
// Kdo je na akci: lidé na směně nemůžou, kdo ráno vstává, na pozdní akci většinou nejde.
export type PartyMan = { id: string; name: string; onShift: boolean; early: boolean };
export const partyGoes = (p: { id: string; late: boolean }, m: PartyMan) => !m.onShift && hash(`${p.id}${m.id}`) % 100 < (p.late ? (m.early ? 30 : 78) : 88);
export const partyCost = (p: { kind: PartyKind; comp: boolean }, came: number, onShift: number) => came * PARTY[p.kind].per + (p.comp ? onShift * COMP : 0);
export const partyStory = () => pick(["Nejdýl zůstali ti z ranní, kdo by to řekl.", "Došlo i na zpívání.", "Příště prý chtějí odvetu.", "Poprvé se pořádně seznámili i noví s těmi, co jsou tu roky.", "Všichni se shodli, že o práci se mluvit nebude. Vydrželo to deset minut."]);

/* ---------- Otevření nové prodejny ---------- */
const TOWNS = ["Třeboň", "Kaplice", "Prachatice", "Strakonice", "Český Krumlov", "Milevsko", "Jindřichův Hradec"];
export const makeOpening = (day: number, cal: TeamCal): Opening => {
  const start = nextMonday(day + 6, cal);
  return { id: uid(), town: pick(TOWNS), days: twoWeeks(start, cal), need: rnd(2, 3), picks: [], state: "nabídka" };
};

/* ---------- Obrazovka ---------- */
type Man = { id: string; name: string; contract: string; position: string; performance: number; lead: boolean; avg: number; shifts: number };
export type TeamUi = {
  st: TeamState; day: number; absHour: number; cash: number; cal: TeamCal;
  when: (d: number) => string; // „po 4. 1.“
  men: Man[]; // vlastní lidé bez vedení prodejny
  mentors: { id: string; name: string }[];
  partyMen: (d: number, late: boolean) => PartyMan[];
  planned: (empId: string, days: number[]) => number; // v kolika z těch dnů je ve směně
  planFair: (day: number, ad: FairAd) => void; cancelFair: () => void;
  ask: (cid: string, q: FairQ) => void; decide: (cid: string, how: "přijat" | "zásobník" | "ne", start?: number) => void;
  takeIntern: (id: string, mentorId: string) => void; refuseIntern: (id: string) => void; setMentor: (id: string, mentorId: string) => void;
  planIntern: (id: string) => void; hireIntern: (id: string) => void;
  planParty: (p: Omit<Party, "id" | "state">) => void; cancelParty: () => void;
  sendOpening: (ids: string[]) => void; refuseOpening: () => void; recall: (id: string) => void; want: (how: "pustit" | "premluvit" | "nechat") => void;
};
// Kolik věcí čeká na rozhodnutí (odznak v menu).
export const teamBadge = (s: TeamState, day: number) =>
  (s.fair?.state === "běží" && s.fair.apps.some((a) => a.state === "čeká") ? 1 : 0)
  + (s.interns.some((i) => i.state === "nabídka") ? 1 : 0)
  + s.interns.filter((i) => canHire(i, day)).length
  + (s.opening?.state === "nabídka" || (s.opening?.want && !s.opening.want.done) ? 1 : 0);
const canHire = (i: Intern, day: number) => i.state === "hotovo" && !i.hired && i.points >= 45 && day <= (i.doneDay ?? 0) + HIRE_DAYS;

const small = { fontSize: 12.5, color: "#667085" } as const;
const box = { border: "1px solid #e4e7ec", borderRadius: 12, padding: "11px 13px", background: "#fff", minWidth: 0 } as const;
const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 310px), 1fr))", gap: 10 } as const;
const row = { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 10 } as const;
const field = { padding: "7px 8px", borderRadius: 8, border: "1px solid #d0d5dd", background: "#fff", maxWidth: "100%" } as const;
const lab = { display: "grid", gap: 4, fontSize: 13 } as const;
const pill = (text: string, bg = "#f2f4f7", color = "#344054") => <span style={{ background: bg, color, borderRadius: 999, padding: "3px 9px", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>{text}</span>;
const Panel = ({ title, text, children }: { title: string; text?: string; children?: React.ReactNode }) => (
  <div className="panel subpage-panel"><div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>{title}</h2>{text && <p>{text}</p>}</div></div>{children}</div>
);
const Bar = ({ v }: { v: number }) => <div style={{ height: 6, borderRadius: 6, background: "#eaecf0", marginTop: 8 }}><div style={{ width: `${v}%`, height: 6, borderRadius: 6, background: v >= 75 ? "#16a34a" : v >= 45 ? "#dc8a07" : "#98a2b3" }} /></div>;
const TABS = [["fair", "Náborový den"], ["intern", "Praktikanti"], ["party", "Akce pro tým"], ["open", "Nová prodejna"]] as const;
type Tab = (typeof TABS)[number][0];

export function TeamPage({ ui }: { ui: TeamUi }) {
  const { st, day } = ui;
  const alert: Record<Tab, boolean> = {
    fair: st.fair?.state === "běží" && st.fair.apps.some((a) => a.state === "čeká"),
    intern: st.interns.some((i) => i.state === "nabídka" || canHire(i, day)),
    party: false, open: st.opening?.state === "nabídka" || (!!st.opening?.want && !st.opening.want.done),
  };
  const [tab, setTab] = useState<Tab>(() => TABS.find(([k]) => alert[k])?.[0] ?? "fair");
  return (
    <div style={{ marginTop: 18, display: "grid", gap: 14 }}>
      <div className="time-controls" style={{ margin: 0, flexWrap: "wrap" }}>
        {TABS.map(([k, l]) => <button key={k} className={`speed-button ${tab === k ? "selected" : ""}`} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}{alert[k] ? " · !" : ""}</button>)}
      </div>
      {tab === "fair" ? <FairView ui={ui} /> : tab === "intern" ? <InternView ui={ui} /> : tab === "party" ? <PartyView ui={ui} /> : <OpenView ui={ui} />}
      {st.log.length > 0 && <Panel title="Co se dělo">{st.log.slice(0, 10).map((l, i) => <div key={i} style={{ display: "flex", gap: 12, padding: "6px 0", borderTop: i ? "1px solid #edf0f4" : 0, fontSize: 13 }}><span style={{ ...small, minWidth: 76 }}>{ui.when(l.day)}</span><span>{l.icon} {l.text}</span></div>)}</Panel>}
    </div>
  );
}

function DaySelect({ ui, from, to, value, onChange }: { ui: TeamUi; from: number; to: number; value: number; onChange: (d: number) => void }) {
  const list = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((d) => !ui.cal.closed(d));
  return <select style={field} value={list.includes(value) ? value : list[0]} onChange={(e) => onChange(Number(e.target.value))}>{list.map((d) => <option key={d} value={d}>{ui.when(d)}</option>)}</select>;
}
const okDay = (ui: TeamUi, d: number) => { let x = Math.max(d, ui.day + 1); while (ui.cal.closed(x)) x++; return x; };

function FairView({ ui }: { ui: TeamUi }) {
  const f = ui.st.fair;
  const [d0, setD] = useState(ui.day + 3);
  const [ad, setAd] = useState<FairAd>("letaky");
  const [start, setStart] = useState<Record<string, number>>({});
  const d = okDay(ui, d0);
  if (f?.state === "plán") return (
    <Panel title="Náborový den" text={`${ui.when(f.day)} ve 14:00 v zázemí prodejny · ${FAIR_AD[f.ad].name.toLowerCase()}`}>
      <p style={{ fontSize: 13.5, margin: 0 }}>Uchazeči přijdou ve 14:00. Na rozhovory a rozhodnutí máš čas do druhého dne do 12:00. Koho nestihneš, ten nejlepší se uloží do běžného náboru.</p>
      <div style={row}><button className="speed-button" onClick={ui.cancelFair}>Zrušit{ui.day < f.day - 1 ? " a vrátit polovinu" : " (reklama už běží, nic se nevrací)"}</button></div>
    </Panel>
  );
  if (f?.state === "běží") {
    const wait = f.apps.filter((a) => a.state === "čeká");
    return (
      <Panel title={`Náborový den – ${wait.length ? `čeká ${pl(wait.length, "člověk", "lidé", "lidí")}` : "všichni vyřízení"}`} text={`Každému můžeš dát nejvýš ${MAX_Q} otázky. V životopise nemusí být všechno pravda, odpovědi to ukážou. Rozhodni se nejpozději ${ui.when(f.day + 1)} ve 12:00.`}>
        <div style={grid}>{[...wait, ...f.apps.filter((a) => a.state !== "čeká")].map((a) => {
          const c = a.c, hpp = c.contract === "HPP", s = start[c.id] ?? okDay(ui, ui.day + 1);
          if (a.state !== "čeká") return <div key={c.id} style={{ ...box, background: "#f9fafb" }}><strong>{c.name}</strong> <span style={small}>· {a.state === "přijat" ? "✓ přijat(a)" : a.state === "zásobník" ? "uloženo v náboru" : "odmítnuto"}</span></div>;
          return (
            <div key={c.id} style={box}>
              <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><strong style={{ flex: 1, fontSize: 14 }}>{c.name}, {c.age} let</strong>{pill(c.contract)}</div>
              <div style={small}>{c.experience}</div>
              <div style={{ fontSize: 13, marginTop: 4 }}>{c.position} · chce {kc(c.expected)} {hpp ? "měsíčně" : "za hodinu"}</div>
              <div style={{ ...small, marginTop: 2 }}>V životopise vyzdvihuje: {(Object.keys(SKILL) as SkillKey[]).filter((k) => c.skills[k] >= 4).map((k) => SKILL[k]).join(", ") || "nic zvláštního"}</div>
              {a.asked.map((k) => { const r = answer(a, k); return (
                <div key={k} style={{ marginTop: 8, fontSize: 13 }}>
                  <div style={{ color: "#667085" }}>{QS.find((q) => q.k === k)?.q}</div>
                  <div style={{ background: r.good > 0 ? "#ecfdf3" : r.good < 0 ? "#fef3f2" : "#f2f4f7", borderRadius: 10, padding: "6px 10px", marginTop: 3 }}>„{r.text}“</div>
                </div>); })}
              {a.asked.length < MAX_Q && <div style={{ display: "grid", gap: 5, marginTop: 9 }}>{QS.filter((q) => !a.asked.includes(q.k)).map((q) => <button key={q.k} className="speed-button" style={{ textAlign: "left", whiteSpace: "normal", height: "auto" }} onClick={() => ui.ask(c.id, q.k)}>{q.q}</button>)}</div>}
              <div style={row}>
                <label style={{ fontSize: 13 }}>Nástup <DaySelect ui={ui} from={ui.day + 1} to={ui.day + 21} value={s} onChange={(x) => setStart((m) => ({ ...m, [c.id]: x }))} /></label>
              </div>
              <div style={{ ...row, marginTop: 6 }}>
                <button className="start-button" onClick={() => ui.decide(c.id, "přijat", s)}>Vzít</button>
                <button className="speed-button" onClick={() => ui.decide(c.id, "zásobník")}>Rozmyslet si</button>
                <button className="skip-button" onClick={() => ui.decide(c.id, "ne")}>Odmítnout</button>
              </div>
            </div>
          );
        })}</div>
      </Panel>
    );
  }
  const a = FAIR_AD[ad];
  return (
    <Panel title="Uspořádat náborový den" text="Pozveš víc lidí naráz, každému dáš pár otázek a hned se rozhodneš.">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: 10 }}>
        <label style={lab}>Kdy<DaySelect ui={ui} from={ui.day + 1} to={ui.day + 21} value={d} onChange={setD} /></label>
        <label style={lab}>Reklama<select style={field} value={ad} onChange={(e) => setAd(e.target.value as FairAd)}>{(Object.keys(FAIR_AD) as FairAd[]).map((k) => <option key={k} value={k}>{FAIR_AD[k].name} – {kc(FAIR_AD[k].cost)}</option>)}</select></label>
      </div>
      <p style={{ ...small, margin: "10px 0 0" }}>Přijde asi {a.n[0]}–{a.n[1]} lidí.{d - ui.day < 2 ? " Zítra je brzo, lidé se to nestihnou dozvědět a přijde jich míň." : ""} Začátek ve 14:00.</p>
      <div style={row}><button className="start-button" disabled={a.cost > ui.cash} onClick={() => ui.planFair(d, ad)}>{a.cost > ui.cash ? "Málo peněz" : `Naplánovat za ${kc(a.cost)}`}</button></div>
    </Panel>
  );
}

function InternView({ ui }: { ui: TeamUi }) {
  const [ment, setMent] = useState<Record<string, string>>({});
  const offer = ui.st.interns.filter((i) => i.state === "nabídka"), here = ui.st.interns.filter((i) => i.state === "tady"), done = ui.st.interns.filter((i) => i.state === "hotovo").slice(0, 6);
  const sel = (i: Intern, on: (id: string) => void, v?: string) => (
    <select style={field} aria-label={`Mentor pro ${i.name}`} value={v ?? ""} onChange={(e) => on(e.target.value)}><option value="">Vyber mentora…</option>{ui.mentors.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
  );
  return <>
    {offer.length > 0 && <Panel title={`${offer[0].school} se ptá na praxi`} text={`${ui.when(offer[0].start)} – ${ui.when(offer[0].end)}, od pondělí do pátku. Mzda se neplatí. Odpověz do začátku praxe.`}>
      <div style={grid}>{offer.map((i) => (
        <div key={i.id} style={box}>
          <strong style={{ fontSize: 14 }}>{i.name}</strong>
          <div style={small}>Nejvíc {g(i.name, "ho", "ji")} láká: {SKILL[i.likes]}</div>
          <div style={row}>{sel(i, (id) => setMent((m) => ({ ...m, [i.id]: id })), ment[i.id])}</div>
          <div style={{ ...row, marginTop: 6 }}><button className="start-button" disabled={!ment[i.id]} onClick={() => ui.takeIntern(i.id, ment[i.id])}>Vzít na praxi</button><button className="skip-button" onClick={() => ui.refuseIntern(i.id)}>Odmítnout</button></div>
        </div>
      ))}</div>
    </Panel>}
    <Panel title="Na praxi u nás" text="Nejvíc se naučí, když je na směně se svým mentorem. Na pokladnu, k peci ani na vedení směny sami nesmí.">
      {!here.length && <div className="empty-employees">Teď tu žádný praktikant není.{!offer.length && " Škola se zase ozve."}</div>}
      <div style={grid}>{here.map((i) => {
        const n = i.empId ? ui.planned(i.empId, i.days) : 0;
        return (
          <div key={i.id} style={box}>
            <div style={{ display: "flex", gap: 8 }}><strong style={{ flex: 1, fontSize: 14 }}>{i.name}</strong>{pill(ui.day < i.start ? `začíná ${ui.when(i.start)}` : `do ${ui.when(i.end)}`, "#eff4ff", "#1d4ed8")}</div>
            <Bar v={i.points} /><div style={{ ...small, marginTop: 4 }}>Naučeno {i.points} ze 100 · ve směnách {n} z {i.days.length} dnů</div>
            <div style={row}>{sel(i, (id) => id && ui.setMentor(i.id, id), i.mentorId)}<button className={n < 3 ? "start-button" : "speed-button"} onClick={() => ui.planIntern(i.id)}>Zapsat do směn s mentorem</button></div>
            {i.log.slice(0, 3).map((l, k) => <div key={k} style={{ ...small, marginTop: 6 }}>{ui.when(l.day)}: {l.text}</div>)}
          </div>
        );
      })}</div>
    </Panel>
    {done.length > 0 && <Panel title="Po praxi"><div style={grid}>{done.map((i) => (
      <div key={i.id} style={box}>
        <strong style={{ fontSize: 14 }}>{i.name}</strong><div style={small}>Praxi {g(i.name, "zvládl", "zvládla")} {internGrade(i)} ({i.points} ze 100)</div>
        <div style={row}>{i.hired ? pill("✓ je u nás na brigádě", "#ecfdf3", "#067647") : canHire(i, ui.day) ? <button className="start-button" onClick={() => ui.hireIntern(i.id)}>Nabídnout brigádu (DPP, 150 Kč/h)</button> : <span style={small}>{i.points < 45 ? "Na brigádu to zatím není." : "Nabídka brigády už propadla."}</span>}</div>
      </div>))}</div></Panel>}
  </>;
}

function PartyView({ ui }: { ui: TeamUi }) {
  const p = ui.st.party;
  const [kind, setKind] = useState<PartyKind>("bowling");
  const [d0, setD] = useState(ui.day + 4);
  const [late, setLate] = useState(false);
  const [comp, setComp] = useState(true);
  const d = okDay(ui, d0);
  const plan = p?.state === "plán" ? p : { id: "x", kind, day: d, late, comp };
  const men = ui.partyMen(plan.day, plan.late), on = men.filter((m) => m.onShift), go = men.filter((m) => partyGoes(plan, m));
  const cost = partyCost(plan, go.length, on.length), from = ui.st.partyFrom ?? 0;
  const who = (
    <div style={{ marginTop: 10, fontSize: 13.5, display: "grid", gap: 4 }}>
      <div>Přijde asi <strong>{go.length} z {men.length}</strong> lidí, dohromady to vyjde asi na <strong>{kc(cost)}</strong>. Platí se podle toho, kdo opravdu přijde.</div>
      {on.length > 0 ? <div>Na směně musí zůstat: {on.slice(0, 8).map((m) => m.name).join(", ")}{on.length > 8 ? ` a další (${on.length - 8})` : ""}. {plan.comp ? `Každý dostane poukázku za ${COMP} Kč, takže je to mrzet nebude.` : <strong style={{ color: "#b42318" }}>Bez poukázky je to bude mrzet.</strong>}</div>
        : <div style={small}>Na ten čas nikdo nemá směnu. Jestli jsi ji ještě neplánoval, počty se změní.</div>}
    </div>
  );
  if (p?.state === "plán") return (
    <Panel title={`${PARTY[p.kind].icon} ${PARTY[p.kind].name} – ${ui.when(p.day)} v ${p.late ? "21:30" : "19:00"}`} text="Když změníš směny, změní se i to, kdo přijde.">
      {who}<div style={row}><button className="speed-button" onClick={ui.cancelParty}>Zrušit akci</button></div>
    </Panel>
  );
  return <>
    {p?.state === "hotovo" && <Panel title={`Naposledy: ${PARTY[p.kind].name}, ${ui.when(p.day)}`} text={p.result} />}
    <Panel title="Naplánovat akci pro tým" text="Spokojenější lidé pracují líp a méně podávají výpověď.">
      <div style={grid}>{(Object.keys(PARTY) as PartyKind[]).map((k) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)} style={{ ...box, textAlign: "left", cursor: "pointer", font: "inherit", color: "#101828", borderColor: kind === k ? "#2463eb" : "#e4e7ec", background: kind === k ? "#eff4ff" : "#fff" }}>
        <strong style={{ fontSize: 14 }}>{PARTY[k].icon} {PARTY[k].name} · {kc(PARTY[k].per)} na osobu</strong><div style={small}>{PARTY[k].text}</div></button>)}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: 10, marginTop: 12 }}>
        <label style={lab}>Kdy<DaySelect ui={ui} from={ui.day + 1} to={ui.day + 28} value={d} onChange={setD} /></label>
        <label style={lab}>Začátek<select style={field} value={late ? "1" : "0"} onChange={(e) => setLate(e.target.value === "1")}><option value="0">19:00 – odpolední směna nemůže</option><option value="1">21:30 – po zavíračce, míň lidí z ranní</option></select></label>
      </div>
      <label style={{ display: "flex", gap: 8, marginTop: 10, fontSize: 13.5 }}><input type="checkbox" checked={comp} onChange={(e) => setComp(e.target.checked)} />Kdo zůstane na směně, dostane poukázku za {COMP} Kč</label>
      {who}
      {plan.day < from && <p style={{ fontSize: 13, color: "#b54708", margin: "8px 0 0" }}>Poslední akce byla nedávno. Další něco přinese, až když bude nejdřív {ui.when(from)}</p>}
      <div style={row}><button className="start-button" disabled={cost > ui.cash} onClick={() => ui.planParty({ kind, day: d, late, comp })}>{cost > ui.cash ? "Málo peněz" : "Naplánovat"}</button></div>
    </Panel>
  </>;
}

function OpenView({ ui }: { ui: TeamUi }) {
  const o = ui.st.opening;
  const [sel, setSel] = useState<string[]>([]);
  const w = o?.want && !o.want.done ? o.want : undefined;
  if (!o || o.state === "ne" || (o.state === "hotovo" && !w)) return (
    <Panel title="Nová prodejna v regionu" text={o?.state === "hotovo" ? `Naposledy ${o.town}. ${o.result ?? ""}` : undefined}><div className="empty-employees">Teď se nic neotevírá. Když Tomáš bude potřebovat lidi, ozve se.</div></Panel>
  );
  if (w) return (
    <Panel title={`${w.name} chce zůstat v nové prodejně (${o.town})`} text={`„Hele, líbilo se mi tam a mám to blíž. Vadilo by, kdybych tam ${g(w.name, "přešel", "přešla")} natrvalo?“`}>
      <div style={row}>
        <button className="start-button" onClick={() => ui.want("pustit")}>Pustit (Tomáš to ocení)</button>
        <button className="speed-button" disabled={ui.cash < 3000} onClick={() => ui.want("premluvit")}>Přemluvit odměnou 3 000 Kč</button>
        <button className="skip-button" onClick={() => ui.want("nechat")}>Říct ne</button>
      </div>
    </Panel>
  );
  const range = `${ui.when(o.days[0])} – ${ui.when(o.days[o.days.length - 1])}`;
  if (o.state === "jede") return (
    <Panel title={`Pomáhají v nové prodejně: ${o.town}`} text={`${range}, od pondělí do pátku. V ty dny je nejde dát do směn.`}>
      <div style={grid}>{o.picks.map((id) => { const m = ui.men.find((x) => x.id === id); return m && <div key={id} style={{ ...box, display: "flex", gap: 8, alignItems: "center" }}><strong style={{ flex: 1, fontSize: 14 }}>{m.name}</strong><button className="speed-button" onClick={() => ui.recall(id)}>Vzít zpátky</button></div>; })}</div>
    </Panel>
  );
  const ids = sel.filter((id) => ui.men.some((m) => m.id === id)), leads = ui.men.filter((m) => m.lead).length;
  return (
    <Panel title={`Tomáš: otevíráme ${o.town}`} text={`„Potřeboval bych od tebe ${pl(o.need, "člověka", "lidi", "lidí")} na rozjezd (${range}). Radši někoho, kdo už to umí.“`}>
      <p style={{ fontSize: 13.5, margin: "0 0 10px" }}>Dva týdny budou od pondělí do pátku pryč a ze směn vypadnou samy, díry musíš doplnit. Vrátí se zkušenější a ty dostaneš XP. Můžeš poslat i míň lidí. Odpověz nejpozději {ui.when(o.days[0] - 1)}</p>
      <div style={{ ...grid, maxHeight: 420, overflowY: "auto" }}>{ui.men.map((m) => {
        const on = ids.includes(m.id);
        return (
          <label key={m.id} style={{ ...box, display: "flex", gap: 9, alignItems: "flex-start", cursor: "pointer", borderColor: on ? "#2463eb" : "#e4e7ec", background: on ? "#eff4ff" : "#fff" }}>
            <input type="checkbox" checked={on} disabled={!on && ids.length >= o.need} onChange={() => setSel((l) => (on ? l.filter((x) => x !== m.id) : [...ids, m.id]))} />
            <span style={{ minWidth: 0 }}><strong style={{ fontSize: 13.5 }}>{m.name}{m.lead ? " ★" : ""}</strong><span style={{ ...small, display: "block" }}>{m.contract} · {m.position} · výkon {m.performance} %<br />v těch dnech má {pl(m.shifts, "směnu", "směny", "směn")}</span></span>
          </label>
        );
      })}</div>
      {ids.filter((id) => ui.men.find((m) => m.id === id)?.lead).length > 1 && <p style={{ fontSize: 13, color: "#b42318", margin: "8px 0 0" }}>Posíláš víc vedoucích naráz, doma jich zbude {leads - ids.filter((id) => ui.men.find((m) => m.id === id)?.lead).length}.</p>}
      <div style={row}><button className="start-button" disabled={!ids.length} onClick={() => { ui.sendOpening(ids); setSel([]); }}>{ids.length ? `Poslat ${pl(ids.length, "člověka", "lidi", "lidí")}` : "Vyber, koho pošleš"}</button><button className="skip-button" onClick={ui.refuseOpening}>Teď to nejde</button></div>
    </Panel>
  );
}
