"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";

type Status = "Aktivní" | "Dovolená" | "Nemoc";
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
  history?: { day: number; text: string }[];
};

// Ukázkoví lidé, plán, školení a žádosti o volno. Vypnuto – prodejna začíná prázdná
// lokálně i na hostingu. Pro testování to jde zapnout přepsáním na true.
const DEMO_DATA = false;

const STATUSES: Status[] = ["Aktivní", "Dovolená", "Nemoc"];

type Position =
  | "Hlavní pokladník"
  | "Pekař"
  | "Skladník"
  | "Krabicování / doplňování"
  | "Specialista čerstvosti"
  | "Dokumentace";

// Kolik lidí je na dané pozici na jedné směně potřeba.
const POSITIONS: { name: Position; need: number }[] = [
  { name: "Hlavní pokladník", need: 1 },
  { name: "Pekař", need: 1 },
  { name: "Skladník", need: 1 },
  { name: "Krabicování / doplňování", need: 2 },
  { name: "Specialista čerstvosti", need: 1 },
  { name: "Dokumentace", need: 1 }, // odpisy, kontrola prodejny, urgování
];

// Ostatní pokladny obsluhují lidé, kteří odbíhají od své hlavní práce.
const CASH_BACKUP_NEED = 2;

type Member = { employeeId: string; position: Position; coversCash: boolean };
type Shift = { id: string; name: string; start: string; end: string; members: Member[] };

// Potřeba lidí se liší podle směny – mezisměna je jen výpomoc ve špičce.
type Needs = { pos: Record<Position, number>; cash: number };
const FULL_NEEDS: Needs = {
  pos: Object.fromEntries(POSITIONS.map((p) => [p.name, p.need])) as Record<Position, number>,
  cash: CASH_BACKUP_NEED,
};
const MID_NEEDS: Needs = {
  pos: { "Hlavní pokladník": 0, "Pekař": 1, "Skladník": 0, "Krabicování / doplňování": 1, "Specialista čerstvosti": 0, "Dokumentace": 0 },
  cash: 1,
};
const isMidShift = (s: { name: string }) => s.name.trim().toLowerCase().startsWith("mezi");
const needsOf = (s: Shift): Needs => (isMidShift(s) ? MID_NEEDS : FULL_NEEDS);
// Když běží víc směn najednou (např. ranní + mezisměna), potřeby se sčítají.
const sumNeeds = (list: Shift[]): Needs => ({
  pos: Object.fromEntries(
    POSITIONS.map((p) => [p.name, list.reduce((n, s) => n + needsOf(s).pos[p.name], 0)])
  ) as Record<Position, number>,
  cash: list.reduce((n, s) => n + needsOf(s).cash, 0),
});

type Coverage = {
  rows: { name: Position; count: number; need: number }[];
  cash: number;
  cashNeed: number;
  present: number;
  absent: number;
  total: number;
  missing: { label: string; position?: Position; count: number }[];
};

const coverageOf = (members: Member[], employees: Employee[], needs: Needs): Coverage => {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const present = members.filter((x) => isPresent(byId.get(x.employeeId)));
  const rows = POSITIONS.map(({ name }) => ({
    name,
    count: present.filter((x) => x.position === name).length,
    need: needs.pos[name],
  }));
  const cash = present.filter((x) => x.position !== "Hlavní pokladník" && x.coversCash).length;
  const missing: Coverage["missing"] = rows
    .filter((r) => r.count < r.need)
    .map((r) => ({ label: r.name, position: r.name, count: r.need - r.count }));
  if (cash < needs.cash) missing.push({ label: "druhá pokladna", count: needs.cash - cash });
  return { rows, cash, cashNeed: needs.cash, present: present.length, absent: members.length - present.length, total: members.length, missing };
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
      m(1, "Hlavní pokladník"), m(2, "Pekař"), m(3, "Skladník"),
      m(5, "Krabicování / doplňování", true), m(6, "Krabicování / doplňování", true),
      m(7, "Specialista čerstvosti"), m(9, "Dokumentace"),
    ],
  },
  { id: "s2", name: "Mezisměna", start: "09:00", end: "17:00", members: [m(10, "Krabicování / doplňování", true), m(11, "Pekař")] },
  {
    id: "s3", name: "Odpolední", start: "13:30", end: "21:30",
    members: [
      m(12, "Hlavní pokladník"), m(13, "Skladník"), m(14, "Krabicování / doplňování", true),
      m(15, "Specialista čerstvosti"), m(16, "Dokumentace"),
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
const supabase = SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const pendingSaves = new Map<string, unknown>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

// Změny se do databáze posílají dávkově (max. jednou za 1,5 s), ať se nezahltí.
async function flushSaves() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!supabase || pendingSaves.size === 0) return;
  const rows = Array.from(pendingSaves.entries()).map(([key, value]) => ({
    store_id: STORE_ID, key, value, updated_at: new Date().toISOString(),
  }));
  pendingSaves.clear();
  const { error } = await supabase.from("app_state").upsert(rows, { onConflict: "store_id,key" });
  if (error) console.warn("Supabase: uložení se nepovedlo", error.message);
}
if (typeof window !== "undefined") {
  // Při zavření nebo přepnutí karty se rozpracované změny hned odešlou.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void flushSaves(); });
}

const storage = {
  async load(key: string): Promise<unknown> {
    if (supabase) {
      const { data, error } = await supabase
        .from("app_state").select("value").eq("store_id", STORE_ID).eq("key", key).maybeSingle();
      // Databáze je hlavní zdroj: když v ní záznam není, začíná se od nuly (ne ze zálohy v prohlížeči).
      if (!error) return data ? (data as { value: unknown }).value : null;
      console.warn("Supabase: načtení se nepovedlo, použije se záloha v prohlížeči", error.message);
    }
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) : null;
  },
  async save(key: string, value: unknown): Promise<void> {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* plné úložiště */ }
    if (!supabase) return;
    pendingSaves.set(key, value);
    if (!saveTimer) saveTimer = setTimeout(() => { void flushSaves(); }, 1500);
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
  useEffect(() => {
    if (!ready) return;
    storage.save(key, value).catch(() => { /* plné úložiště */ });
  }, [key, value, ready]);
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

type Training = { id: string; name: string; description: string; mandatory: boolean; created: string };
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
      {(cov.cashNeed > 0 || cov.cash > 0) && (
        <div className={`coverage-item ${cov.cash < cov.cashNeed ? "low" : ""}`}>
          <span>Odbíhají na pokladnu</span><strong>{cov.cash} / {cov.cashNeed}</strong>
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
          <option key={x.employeeId} value={x.employeeId}>{byId.get(x.employeeId)?.name} – teď: {x.position}</option>
        ))}
      </select>
      <select value={to} onChange={(e) => setTo(e.target.value as Position)}>
        {POSITIONS.map((p) => <option key={p.name}>{p.name}</option>)}
      </select>
      <button
        className="start-button"
        disabled={!current || current.x.position === to}
        onClick={() => current && onMove(current.shiftId, current.x.employeeId, to)}
      >
        ⇄ Přesunout
      </button>
    </div>
  );
}

function ShiftCrew({ shift, employees, onChange }: {
  shift: Shift;
  employees: Employee[];
  onChange: (members: Member[]) => void;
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
          <span>ZAMĚSTNANEC</span><span>ÚKOL NA SMĚNĚ</span><span>DRUHÁ POKLADNA</span><span>DOCHÁZKA</span><span>AKCE</span>
        </div>
        {shift.members.length === 0 && <div className="empty-employees">Na směně zatím nikdo není.</div>}
        {sorted.map((x, index) => {
          const e = byId.get(x.employeeId);
          if (!e) return null;
          return (
            <div className="employee-row" key={x.employeeId}>
              <div className="employee-name">
                <div className={`employee-avatar avatar-${index % 5}`}>{initials(e.name)}</div>
                <div><strong>{e.name}</strong><span>{e.contract}</span></div>
              </div>
              <div>
                <select className="assign-select" value={x.position} onChange={(ev) => update(x.employeeId, { position: ev.target.value as Position })}>
                  {POSITIONS.map((p) => <option key={p.name}>{p.name}</option>)}
                </select>
              </div>
              <div>
                {x.position === "Hlavní pokladník" ? (
                  <span className="muted-text">Hlavní pokladna</span>
                ) : (
                  <label className="check">
                    <input type="checkbox" checked={x.coversCash} onChange={(ev) => update(x.employeeId, { coversCash: ev.target.checked })} />
                    Odbíhá na pokladnu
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

/* ---------- Plán směn ---------- */

function PlanPage({ plan, setPlan, employees, setNotice }: {
  plan: Shift[];
  setPlan: React.Dispatch<React.SetStateAction<Shift[]>>;
  employees: Employee[];
  setNotice: (text: string) => void;
}) {
  const [picked, setPicked] = useState<Partial<Record<string, string>>>({});
  const [position, setPosition] = useState<Partial<Record<string, Position>>>({});

  const taken = new Set(plan.flatMap((s) => s.members.map((x) => x.employeeId)));
  const free = employees.filter((e) => e.status === "Aktivní" && !taken.has(e.id));
  const patch = (id: string, change: Partial<Shift>) =>
    setPlan((list) => list.map((s) => (s.id === id ? { ...s, ...change } : s)));
  const covOf = (s: Shift) => coverageOf(s.members, employees, needsOf(s));
  // Mzdový náklad směny za den: HPP podílem z měsíční mzdy, DPP/DPČ podle hodin směny (+ odvody).
  const shiftCost = (s: Shift) =>
    s.members.reduce((n, x) => {
      const e = employees.find((y) => y.id === x.employeeId);
      if (!e) return n;
      const hours = shiftHours(s);
      const over = Math.max(0, hours - SHIFT_NORM);
      const gross = e.contract === "HPP"
        ? e.salary / MONTH_DAYS + over * rateOf(e) * (1 + OVERTIME_BONUS)
        : hours * rateOf(e) + over * rateOf(e) * OVERTIME_BONUS;
      return n + gross * (e.contract === "DPP" ? 1 : 1 + LEVY);
    }, 0);
  // Nabídne rovnou první pozici, která na směně chybí.
  const defaultPosition = (s: Shift) => covOf(s).missing.find((x) => x.position)?.position ?? POSITIONS[0].name;

  const add = (s: Shift) => {
    const employeeId = picked[s.id] ?? free[0]?.id;
    if (!employeeId) return;
    patch(s.id, { members: [...s.members, { employeeId, position: position[s.id] ?? defaultPosition(s), coversCash: false }] });
    setPicked((p) => ({ ...p, [s.id]: undefined }));
    setPosition((p) => ({ ...p, [s.id]: undefined }));
  };

  const confirmPlan = () => {
    const gaps = plan.map((s) => ({ s, cov: covOf(s) })).filter(({ cov }) => cov.missing.length > 0);
    if (gaps.length === 0) return setNotice("Plán směn je potvrzený a všechny směny jsou plně obsazené.");
    const list = gaps.map(({ s, cov }) => `• ${s.name}: chybí ${missingText(cov)}`).join("\n");
    if (!window.confirm(`Některé směny nejsou plně obsazené:\n\n${list}\n\nChceš plán přesto potvrdit a pokračovat?`)) return;
    setNotice(`Plán potvrzen s nedostatky (${gaps.map(({ s }) => s.name).join(", ")}). Během směny můžeš lidi přesouvat na Přehledu.`);
  };

  return (
    <div style={{ marginTop: 22 }}>
      {employees.length === 0 && <div className="empty-employees">Zatím nemáš žádné zaměstnance. Nejdřív je přijmi na stránce Zaměstnanci.</div>}

      <div className="panel">
        <div className="panel-heading">
          <div>
            <h2>Souhrn plánu</h2>
            <p>Každý člověk může být v plánu jen na jedné směně. Volných zaměstnanců: <strong>{free.length}</strong>.</p>
          </div>
          <button className="start-button" onClick={confirmPlan}>✓ Potvrdit plán</button>
        </div>
        <div className="coverage">
          {plan.map((s) => {
            const cov = covOf(s);
            return (
              <div key={s.id} className={`coverage-item ${cov.missing.length ? "low" : ""}`}>
                <span>{s.name} · {s.start}–{s.end}</span>
                <strong>{cov.present} lidí · {money(shiftCost(s))}</strong>
                <span>{cov.missing.length ? `Chybí: ${missingText(cov)}` : "✓ Plně obsazeno"}</span>
              </div>
            );
          })}
        </div>
      </div>

      {plan.map((s) => (
        <div className="panel shift-panel" key={s.id}>
          <div className="panel-heading">
            <div>
              <h2>{s.name} směna</h2>
              <p>
                {s.members.length} lidí na směně
                {isMidShift(s) ? " · výpomoc ve špičce (pekárna, doplňování, druhá pokladna)" : ""}
                {covOf(s).missing.length ? ` · chybí ${missingCount(covOf(s))} míst` : " · obsazeno"}
                {` · mzdy ≈ ${money(shiftCost(s))} / den`}
                {shiftHours(s) > SHIFT_NORM ? ` · směna má ${shiftHours(s)} h → přesčasy` : ""}
              </p>
            </div>
            <div className="time-range">
              <input type="time" value={s.start} onChange={(e) => patch(s.id, { start: e.target.value })} />
              <span>–</span>
              <input type="time" value={s.end} onChange={(e) => patch(s.id, { end: e.target.value })} />
            </div>
          </div>
          <ShiftCrew shift={s} employees={employees} onChange={(members) => patch(s.id, { members })} />
          <div className="add-row">
            <select value={picked[s.id] ?? free[0]?.id ?? ""} onChange={(e) => setPicked((p) => ({ ...p, [s.id]: e.target.value }))}>
              {free.length === 0 && <option value="">Nikdo volný</option>}
              {free.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
            <select value={position[s.id] ?? defaultPosition(s)} onChange={(e) => setPosition((p) => ({ ...p, [s.id]: e.target.value as Position }))}>
              {POSITIONS.map((p) => <option key={p.name}>{p.name}</option>)}
            </select>
            <button className="start-button" onClick={() => add(s)} disabled={free.length === 0}>+ Přidat na směnu</button>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------- Zaměstnanci ---------- */

type HireData = { name: string; contract: Contract; amount: number; position: Position };

function EmployeesPage({ employees, former, setEmployees, plan, setNotice, trainings, setTrainings, results, stats, stamp, day, att, onHire, onTerminate, onUpdate }: {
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
  onHire: (data: HireData) => void;
  onTerminate: (id: string) => void;
  onUpdate: (id: string, change: Partial<Employee>, note: string) => void;
}) {
  const [profileId, setProfileId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("Vše");
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [contract, setContract] = useState<Contract>("HPP");
  const [salary, setSalary] = useState("28000");
  const [hirePosition, setHirePosition] = useState<Position>("Krabicování / doplňování");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return employees.filter((e) => (statusFilter === "Vše" || e.status === statusFilter) && e.name.toLowerCase().includes(q));
  }, [employees, query, statusFilter]);

  const active = employees.filter((e) => e.status === "Aktivní").length;
  const payroll = employees.filter((e) => e.contract === "HPP").reduce((sum, e) => sum + e.salary, 0);
  const hourly = employees.filter((e) => e.contract !== "HPP").length;
  const shiftOf = (id: string) => plan.find((s) => s.members.some((x) => x.employeeId === id))?.name ?? "—";
  const setStatus = (id: string, status: Status) =>
    setEmployees((list) => list.map((e) => (e.id === id ? { ...e, status } : e)));

  const hire = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    const amount = Number(salary);
    if (!trimmed) return setNotice("Vyplň jméno zaměstnance.");
    if (contract === "HPP" && (!Number.isFinite(amount) || amount < 1 || amount > 1000000)) return setNotice("Zadej platnou měsíční mzdu.");
    if (contract !== "HPP" && (!Number.isFinite(amount) || amount < 1 || amount > 5000)) return setNotice("Zadej platnou hodinovou sazbu.");
    onHire({ name: trimmed, contract, amount: Math.round(amount), position: hirePosition });
    setName("");
    setShowForm(false);
  };

  const changeContract = (c: Contract) => {
    setContract(c);
    setSalary(c === "HPP" ? "28000" : String(DEFAULT_RATE));
  };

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
      />
    );
  }

  return (
    <div style={{ marginTop: 22 }}>
      <div className="stats-grid">
        <div className="stat-card"><div className="stat-top"><span>Celkem zaměstnanců</span><span className="stat-icon blue">♙</span></div><div className="stat-value">{employees.length}</div><div className="stat-foot muted">Cíl prodejny: 35–45 lidí</div></div>
        <div className="stat-card"><div className="stat-top"><span>Aktivní</span><span className="stat-icon green">✓</span></div><div className="stat-value">{active}</div><div className="stat-foot muted">Mohou chodit na směny</div></div>
        <div className="stat-card"><div className="stat-top"><span>Dovolená a nemoc</span><span className="stat-icon orange">!</span></div><div className="stat-value">{employees.length - active}</div><div className="stat-foot muted">Nelze naplánovat</div></div>
        <div className="stat-card"><div className="stat-top"><span>Fixní mzdy HPP</span><span className="stat-icon gold">Kč</span></div><div className="stat-value">{money(payroll)}</div><div className="stat-foot muted">+ {hourly} lidí na DPP/DPČ podle hodin</div></div>
      </div>

      <div className="panel subpage-panel">
        <div className="panel-heading">
          <div><h2>Personální evidence</h2><p>Zobrazeno {visible.length} z {employees.length} zaměstnanců</p></div>
          <button className="start-button" onClick={() => setShowForm(!showForm)}>{showForm ? "Zrušit" : "+ Přijmout zaměstnance"}</button>
        </div>

        {showForm && (
          <form className="employee-form" onSubmit={hire}>
            <h3>Nový zaměstnanec</h3>
            <label>Jméno a příjmení
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Např. Jan Novák" maxLength={80} required />
            </label>
            <label>Typ smlouvy
              <select value={contract} onChange={(e) => changeContract(e.target.value as Contract)}>
                <option>HPP</option><option>DPP</option><option>DPČ</option>
              </select>
            </label>
            <label>{contract === "HPP" ? "Měsíční mzda v Kč" : "Hodinová sazba v Kč"}
              <input type="number" value={salary} onChange={(e) => setSalary(e.target.value)} min="1" max={contract === "HPP" ? "1000000" : "5000"} required />
            </label>
            <label>Pracovní pozice
              <select value={hirePosition} onChange={(e) => setHirePosition(e.target.value as Position)}>
                {POSITIONS.map((p) => <option key={p.name}>{p.name}</option>)}
              </select>
            </label>
            <button className="start-button" type="submit">Přijmout zaměstnance</button>
          </form>
        )}

        <div className="toolbar">
          <input placeholder="Hledat podle jména…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option>Vše</option>
            {STATUSES.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>

        <div className="employee-table roster">
          <div className="table-header">
            <span>ZAMĚSTNANEC</span><span>SMĚNA</span><span>SMLOUVA A MZDA</span><span>DOCHÁZKA</span><span>VÝKON</span><span>AKCE</span>
          </div>
          {visible.length === 0 && (
            <div className="empty-employees">
              {employees.length === 0 ? "Zatím nemáš žádné zaměstnance. Klikni na „Přijmout zaměstnance“ a sestav si tým." : "Žádný zaměstnanec neodpovídá filtru."}
            </div>
          )}
          {visible.map((e, index) => {
            const t = trainingSummary(e.id, trainings, results);
            return (
            <div className="employee-row" key={e.id}>
              <div className="employee-name">
                <div className={`employee-avatar avatar-${index % 5}`}>{initials(e.name)}</div>
                <div>
                  <strong>{e.name}</strong>
                  <span>
                    {t.total ? `Školení ${t.done}/${t.total}${t.avg !== null ? ` · ⌀ ${t.avg} %` : ""}` : "Bez školení"}
                    {` · ${(stats[e.id] ?? EMPTY_STATS).hours} h`}
                  </span>
                </div>
              </div>
              <div className="employee-role">{shiftOf(e.id)}</div>
              <div className="employee-pay"><strong>{e.contract}</strong><span>{wageLabel(e)}</span></div>
              <div>
                <select className={`status-select ${tone(e.status)}`} value={e.status} onChange={(ev) => setStatus(e.id, ev.target.value as Status)}>
                  {STATUSES.map((s) => <option key={s}>{s}</option>)}
                </select>
              </div>
              <div className="performance">
                <div className="performance-track"><span style={{ width: `${e.performance}%` }} /></div>
                <small>{e.performance}%</small>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="skip-button" onClick={() => setProfileId(e.id)}>Profil</button>
                <button className="dismiss-button" onClick={() => dismiss(e)}>Propustit</button>
              </div>
            </div>
            );
          })}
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

      <TrainingsPanel trainings={trainings} setTrainings={setTrainings} employees={employees} results={results} stamp={stamp} setNotice={setNotice} />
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

  const create = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) return setNotice("Vyplň název školení.");
    setTrainings((list) => [
      ...list,
      { id: crypto.randomUUID(), name: name.trim(), description: description.trim(), mandatory: mandatory === "Ano", created: stamp },
    ]);
    setNotice(`Školení „${name.trim()}“ bylo vytvořeno. Zaměstnanci si ho projdou sami během svých směn.`);
    setName("");
    setDescription("");
    setShowForm(false);
  };

  const remove = (t: Training) => {
    if (!window.confirm(`Opravdu smazat školení „${t.name}“? Výsledky zaměstnanců se skryjí.`)) return;
    setTrainings((list) => list.filter((x) => x.id !== t.id));
  };

  return (
    <div className="panel subpage-panel">
      <div className="panel-heading">
        <div>
          <h2>Školení</h2>
          <p>Vytvoř školení – zaměstnanci si ho projdou sami během směn. Výsledek uvidíš u jejich jména a v profilu.</p>
        </div>
        <button className="start-button" onClick={() => setShowForm(!showForm)}>{showForm ? "Zrušit" : "+ Nové školení"}</button>
      </div>

      {showForm && (
        <form className="employee-form" onSubmit={create}>
          <h3>Nové školení</h3>
          <label>Název školení
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Např. Práce s čerstvým zbožím" maxLength={80} required />
          </label>
          <label>Povinné
            <select value={mandatory} onChange={(e) => setMandatory(e.target.value)}><option>Ano</option><option>Ne</option></select>
          </label>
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
          <span>ŠKOLENÍ</span><span>TYP</span><span>DOKONČILO</span><span>PRŮMĚR</span><span>PRŮBĚH</span><span>AKCE</span>
        </div>
        {trainings.length === 0 && <div className="empty-employees">Zatím nemáš žádné školení. Vytvoř první přes „Nové školení“.</div>}
        {trainings.map((t, index) => {
          const done = employees.filter((e) => results[e.id]?.[t.id]?.done);
          const scores = done.map((e) => results[e.id]?.[t.id]?.score ?? 0);
          const failed = employees.filter((e) => (results[e.id]?.[t.id]?.attempts ?? 0) > 0 && !results[e.id]?.[t.id]?.done).length;
          const pct = employees.length ? Math.round((done.length / employees.length) * 100) : 0;
          return (
            <div className="employee-row" key={t.id}>
              <div className="employee-name">
                <div className={`employee-avatar avatar-${index % 5}`}>✎</div>
                <div><strong>{t.name}</strong><span>{t.description || "Bez popisu"}</span></div>
              </div>
              <div className="employee-role">{t.mandatory ? "Povinné" : "Dobrovolné"}</div>
              <div className="employee-pay"><strong>{done.length} / {employees.length}</strong><span>{failed ? `${failed} neprošlo, zkouší znovu` : `vytvořeno ${t.created}`}</span></div>
              <div className="employee-role">{scores.length ? `⌀ ${Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)} %` : "—"}</div>
              <div className="performance">
                <div className="performance-track"><span style={{ width: `${pct}%` }} /></div>
                <small>{pct}%</small>
              </div>
              <button className="dismiss-button" onClick={() => remove(t)}>Smazat</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Osobní profil zaměstnance ---------- */

function EmployeeProfile({ employee, plan, trainings, results, stats, onBack, onDismiss, onStatus, onUpdate, day, att }: {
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

  const saveJob = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const amount = Math.round(Number(editAmount));
    if (!Number.isFinite(amount) || amount <= 0) return;
    const change: Partial<Employee> = { contract: editContract, position: editPosition };
    const notes: string[] = [];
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
          <div className="coverage-item"><span>Úkol na směně</span><strong>{member?.position ?? "—"}</strong><span>{member?.coversCash && member.position !== "Hlavní pokladník" ? "Odbíhá na pokladnu" : ""}</span></div>
          <div className="coverage-item"><span>Smlouva</span><strong>{employee.contract}</strong><span>{wageLabel(employee)}</span></div>
        </div>
      </div>

      <div className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Mzda a docházka – {monthOf(day)}. měsíc</h2><p>Počítá se automaticky ze skutečně odpracovaných směn</p></div></div>
        <div className="coverage">
          <div className="coverage-item"><span>Odpracováno</span><strong>{pay.hours} h</strong><span>{pay.workDays} směn</span></div>
          <div className={`coverage-item ${pay.overtime ? "low" : ""}`}><span>Přesčasy</span><strong>{pay.overtime} h</strong><span>Nad {SHIFT_NORM} h denně</span></div>
          <div className={`coverage-item ${pay.sickDays ? "low" : ""}`}><span>Nemoc</span><strong>{pay.sickDays} dní</strong></div>
          <div className="coverage-item"><span>Dovolená</span><strong>{pay.vacationDays} dní</strong></div>
          <div className="coverage-item"><span>Hrubá mzda zatím</span><strong>{money(pay.gross)}</strong><span>Náklad vč. odvodů {money(pay.total)}</span></div>
        </div>

        <form className="employee-form" onSubmit={saveJob}>
          <h3>Pracovní zařazení a mzda</h3>
          <label>Pozice
            <select value={editPosition} onChange={(e) => setEditPosition(e.target.value as Position)}>
              {POSITIONS.map((p) => <option key={p.name}>{p.name}</option>)}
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

      <div className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Školení</h2><p>Jak si vede ve školeních, která jsi vytvořil(a)</p></div></div>
        <div className="employee-table crew">
          <div className="table-header"><span>ŠKOLENÍ</span><span>STAV</span><span>PRŮBĚH</span><span>VÝSLEDEK</span><span>POKUSY</span></div>
          {trainings.length === 0 && <div className="empty-employees">Zatím neexistuje žádné školení.</div>}
          {trainings.map((tr) => {
            const r = mine[tr.id];
            const state = r?.done ? "Vyřešený" : r && r.attempts > 0 ? "Urgentní" : r && r.progress > 0 ? "V řešení" : "Nový";
            const text = r?.done ? "Dokončeno" : r && r.attempts > 0 ? "Neprošel(a), zkouší znovu" : r && r.progress > 0 ? "Probíhá" : "Nezahájeno";
            return (
              <div className="employee-row" key={tr.id}>
                <div className="employee-name"><div><strong>{tr.name}</strong><span>{tr.mandatory ? "Povinné" : "Dobrovolné"}</span></div></div>
                <div><Chip label={state} text={text} /></div>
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

/* ---------- Mapa prodejny (izometrický pohled) ---------- */

type Rect = { x: number; y: number; w: number; h: number };
type Zone = {
  key: string;
  label: string;
  position?: Position;
  rect: Rect; // podlaha zóny (v dlaždicích)
  walk: Rect; // kde stojí lidé
  color: string;
  anchor: [number, number, number]; // kde visí popisek
};
type Box = Rect & { z: number; color: string };

const ZONES: Zone[] = [
  { key: "sklad", label: "Sklad", position: "Skladník", rect: { x: 0, y: 0, w: 4, h: 4 }, walk: { x: 1, y: 2, w: 3, h: 1 }, color: "#efe6d6", anchor: [2, 3.4, 0] },
  { key: "pekarna", label: "Pekárna", position: "Pekař", rect: { x: 4, y: 0, w: 4, h: 3 }, walk: { x: 4, y: 1, w: 4, h: 1 }, color: "#f7e6c8", anchor: [6, 2.5, 0] },
  { key: "kancelar", label: "Dokumentace", position: "Dokumentace", rect: { x: 8, y: 0, w: 4, h: 3 }, walk: { x: 8, y: 1, w: 4, h: 1 }, color: "#dfe7f6", anchor: [10, 2.75, 0] },
  { key: "cerstve", label: "Čerstvé zboží", position: "Specialista čerstvosti", rect: { x: 8, y: 3, w: 4, h: 3 }, walk: { x: 8, y: 4, w: 4, h: 1 }, color: "#dcefe3", anchor: [10, 5.4, 0] },
  { key: "regaly", label: "Regály", position: "Krabicování / doplňování", rect: { x: 0, y: 4, w: 8, h: 3 }, walk: { x: 0, y: 5, w: 8, h: 1 }, color: "#e6e9f0", anchor: [4, 6.4, 0] },
  { key: "pokladny", label: "Pokladny", position: "Hlavní pokladník", rect: { x: 0, y: 7, w: 8, h: 2 }, walk: { x: 1, y: 8, w: 7, h: 1 }, color: "#e6e1f5", anchor: [4, 9.3, 0] },
  { key: "vstup", label: "Vstup", rect: { x: 8, y: 6, w: 4, h: 3 }, walk: { x: 8, y: 6, w: 4, h: 3 }, color: "#f3f4f7", anchor: [10, 8, 0] },
];

// Vybavení prodejny: palety, pec, stoly, chladicí pulty, regály, pokladny.
const BOXES: Box[] = [
  { x: 0.4, y: 0.4, w: 3.2, h: 0.4, z: 16, color: "#b08a5a" },
  { x: 0.4, y: 1.2, w: 3.2, h: 0.4, z: 16, color: "#b08a5a" },
  { x: 4.4, y: 0.3, w: 3.2, h: 0.5, z: 14, color: "#c9733d" },
  { x: 8.5, y: 0.4, w: 1.2, h: 0.5, z: 6, color: "#7d93c7" },
  { x: 10.2, y: 0.4, w: 1.2, h: 0.5, z: 6, color: "#7d93c7" },
  { x: 8.4, y: 3.3, w: 3.2, h: 0.4, z: 10, color: "#5fae86" },
  { x: 0.4, y: 4.3, w: 7.2, h: 0.4, z: 12, color: "#8d96ab" },
  { x: 0.4, y: 5.7, w: 7.2, h: 0.4, z: 12, color: "#8d96ab" },
  { x: 0.8, y: 7.2, w: 1.4, h: 0.5, z: 8, color: "#6b5bd1" },
  { x: 3, y: 7.2, w: 1.4, h: 0.5, z: 8, color: "#9a90e0" },
  { x: 5, y: 7.2, w: 1.4, h: 0.5, z: 8, color: "#9a90e0" },
  { x: 7, y: 7.2, w: 0.9, h: 0.5, z: 8, color: "#9a90e0" },
];

const iso = (x: number, y: number, z = 0): [number, number] => [(x - y) * 32, (x + y) * 16 - z];
const pts = (list: [number, number][]) => list.map(([a, b]) => `${a},${b}`).join(" ");
const floorOf = (r: Rect, z = 0) =>
  pts([iso(r.x, r.y, z), iso(r.x + r.w, r.y, z), iso(r.x + r.w, r.y + r.h, z), iso(r.x, r.y + r.h, z)]);
const shade = (hex: string, f: number) => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.round(v * f);
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
};
const slotsOf = (r: Rect): [number, number][] =>
  Array.from({ length: r.w * r.h }, (_, i) => [r.x + (i % r.w) + 0.5, r.y + Math.floor(i / r.w) + 0.5]);

const AVATAR_COLORS = ["#2463eb", "#16803d", "#b54708", "#7a3fc4", "#b42318"];

function StoreMap({ plan, employees, activeShifts }: { plan: Shift[]; employees: Employee[]; activeShifts: Shift[] }) {
  const [view, setView] = useState("now");

  const byId = new Map(employees.map((e) => [e.id, e]));
  const shifts = view === "now" ? activeShifts : plan.filter((s) => s.id === view);
  const all = shifts.flatMap((s) => s.members);
  const present = all.filter((x) => isPresent(byId.get(x.employeeId)));
  const absent = all.length - present.length;
  const cashBackup = present.filter((x) => x.position !== "Hlavní pokladník" && x.coversCash);
  const needs = sumNeeds(shifts);
  const cashNeed = needs.cash;

  const zoneInfo = (z: Zone) => {
    const members = present.filter((x) => x.position === z.position);
    const need = z.position ? needs.pos[z.position] : 0;
    const backupLow = z.key === "pokladny" && cashBackup.length < cashNeed;
    return { members, need, low: !!z.position && (members.length < need || backupLow) };
  };

  let counter = 0;
  const people = ZONES.flatMap((z) => {
    const slots = slotsOf(z.walk);
    return zoneInfo(z).members.map((x, i) => {
      const slot = slots[i % slots.length];
      const shift = Math.floor(i / slots.length) * 0.3;
      return { x, tx: slot[0] + shift, ty: slot[1] + shift, color: AVATAR_COLORS[counter++ % 5] };
    });
  }).sort((a, b) => a.tx + a.ty - (b.tx + b.ty));

  return (
    <div style={{ marginTop: 22 }}>
      <div className="panel">
        <div className="panel-heading">
          <div>
            <h2>Půdorys prodejny</h2>
            <p>
              {shifts.length ? shifts.map((s) => `${s.name} ${s.start}–${s.end}`).join(" · ") : "Teď neběží žádná směna"}
              {absent > 0 ? ` · nepřítomných: ${absent}` : ""}
            </p>
          </div>
          <div className="toolbar" style={{ margin: 0 }}>
            <select value={view} onChange={(e) => setView(e.target.value)}>
              <option value="now">Právě běžící směny</option>
              {plan.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.start}–{s.end})</option>)}
            </select>
          </div>
        </div>

        <svg viewBox="-300 -55 700 415" style={{ width: "100%", height: "auto", display: "block" }} role="img" aria-label="Izometrická mapa prodejny">
          <polygon points={floorOf({ x: 0, y: 0, w: 12, h: 9 })} fill="#eef0f4" stroke="#cfd5de" strokeWidth="1.5" />
          {Array.from({ length: 13 }, (_, i) => (
            <line key={`v${i}`} x1={iso(i, 0)[0]} y1={iso(i, 0)[1]} x2={iso(i, 9)[0]} y2={iso(i, 9)[1]} stroke="rgba(0,0,0,0.05)" />
          ))}
          {Array.from({ length: 10 }, (_, i) => (
            <line key={`h${i}`} x1={iso(0, i)[0]} y1={iso(0, i)[1]} x2={iso(12, i)[0]} y2={iso(12, i)[1]} stroke="rgba(0,0,0,0.05)" />
          ))}

          <polygon points={pts([iso(0, 0), iso(0, 9), iso(0, 9, 40), iso(0, 0, 40)])} fill="#d9dee8" />
          <polygon points={pts([iso(0, 0), iso(12, 0), iso(12, 0, 40), iso(0, 0, 40)])} fill="#c9d0dd" />

          {ZONES.map((z) => {
            const { low } = zoneInfo(z);
            return (
              <polygon key={z.key} points={floorOf(z.rect)} fill={z.color} stroke={low ? "#b42318" : "#ffffff"} strokeWidth={low ? 3 : 2} />
            );
          })}

          {[...BOXES].sort((a, b) => a.x + a.w + a.y + a.h - (b.x + b.w + b.y + b.h)).map((b, i) => (
            <g key={i}>
              <polygon points={pts([iso(b.x, b.y + b.h), iso(b.x + b.w, b.y + b.h), iso(b.x + b.w, b.y + b.h, b.z), iso(b.x, b.y + b.h, b.z)])} fill={shade(b.color, 0.78)} />
              <polygon points={pts([iso(b.x + b.w, b.y + b.h), iso(b.x + b.w, b.y), iso(b.x + b.w, b.y, b.z), iso(b.x + b.w, b.y + b.h, b.z)])} fill={shade(b.color, 0.6)} />
              <polygon points={floorOf(b, b.z)} fill={b.color} />
            </g>
          ))}

          {ZONES.map((z) => {
            const { members, need, low } = zoneInfo(z);
            let text = z.label;
            if (z.position) text += `  ${members.length}/${need}`;
            if (z.key === "pokladny") text += ` · druhé ${cashBackup.length}/${cashNeed}`;
            const width = text.length * 6.4 + 18;
            const [lx, ly] = iso(...z.anchor);
            return (
              <g key={`l${z.key}`} transform={`translate(${lx},${ly})`}>
                <rect x={-width / 2} y={-11} width={width} height={22} rx={11} fill="#ffffff" stroke={low ? "#b42318" : "#d5dce5"} strokeWidth="1.5" />
                <text x="0" y="4" textAnchor="middle" fontSize="11" fontWeight="700" fill={low ? "#b42318" : "#344054"}>{text}</text>
              </g>
            );
          })}

          {people.map(({ x, tx, ty, color }) => {
            const e = byId.get(x.employeeId);
            if (!e) return null;
            const [px, py] = iso(tx, ty);
            return (
              <g key={x.employeeId} transform={`translate(${px},${py})`}>
                <ellipse cx="0" cy="2" rx="10" ry="4.5" fill="rgba(0,0,0,0.2)" />
                <circle cx="0" cy="-12" r="12" fill={color} stroke="#ffffff" strokeWidth="2" />
                <text x="0" y="-8.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff">{initials(e.name)}</text>
                {x.coversCash && x.position !== "Hlavní pokladník" && (
                  <g>
                    <circle cx="11" cy="-23" r="7" fill="#d9a521" stroke="#ffffff" strokeWidth="1.5" />
                    <text x="11" y="-20.5" textAnchor="middle" fontSize="7" fontWeight="700" fill="#ffffff">Kč</text>
                  </g>
                )}
                <title>{`${e.name} – ${x.position}${x.coversCash && x.position !== "Hlavní pokladník" ? " (odbíhá na pokladnu)" : ""}`}</title>
              </g>
            );
          })}
        </svg>
        {present.length === 0 && (
          <div className="empty-employees">Na vybrané směně zatím nikdo není. Přidej lidi v Plánu směn.</div>
        )}
      </div>

      <div className="panel">
        <div className="panel-heading">
          <div><h2>Kdo co dělá</h2><p>Červeně jsou zóny, kde chybí lidé. Zlaté „Kč“ znamená, že člověk odbíhá na druhou pokladnu.</p></div>
        </div>
        <div className="coverage">
          {ZONES.filter((z) => z.position).map((z) => {
            const { members, need, low } = zoneInfo(z);
            return (
              <div key={z.key} className={`coverage-item ${low ? "low" : ""}`}>
                <span>{z.label}</span>
                <strong>{members.length} / {need}</strong>
                <span>{members.map((x) => byId.get(x.employeeId)?.name).join(", ") || "nikdo"}</span>
              </div>
            );
          })}
          <div className={`coverage-item ${cashBackup.length < cashNeed ? "low" : ""}`}>
            <span>Druhé pokladny (odbíhají)</span>
            <strong>{cashBackup.length} / {cashNeed}</strong>
            <span>{cashBackup.map((x) => byId.get(x.employeeId)?.name).join(", ") || "nikdo"}</span>
          </div>
        </div>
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
};

const MAIL_STATUSES: MailStatus[] = ["Nový", "V řešení", "Čeká na odpověď", "Vyřešený"];
const PRIORITIES: Priority[] = ["Nízká", "Normální", "Vysoká", "Urgentní"];
const FOLDERS = ["Doručené", "Nepřečtené", "Odeslané", "Archivované", "Vyžadují řešení"] as const;
type Folder = (typeof FOLDERS)[number];
const STORES = ["Centrála", "Prodejna Brno", "Prodejna Praha", "Prodejna Ostrava"];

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

const initialMails = (): Mail[] => [
  newMail("m1", "Prodejna Brno", "Prodejna Brno – žádost o výpomoc", "Personální požadavek", "Dnes 09:15", "Vysoká", "Nový",
    "Potřebujeme posilu na odpolední směnu kvůli pracovní neschopnosti dvou zaměstnanců. Dokážete uvolnit alespoň jednoho člověka od 13:30?"),
  newMail("m2", "Centrála", "Centrála – kontrola zboží", "Kontrola kvality", "Dnes 08:40", "Urgentní", "Nový",
    "Zkontrolujte šarži určeného výrobku, ověřte datum spotřeby a zašlete výsledek včetně fotografie."),
  newMail("m3", "Prodejna Praha", "Prodejna Praha – závada chladicího boxu", "Provozní problém", "Včera 16:20", "Normální", "V řešení",
    "Prosíme o kontrolu závady a potvrzení dalšího postupu."),
  newMail("m4", "Centrála", "Centrála – kontrola cenovek a akčních nabídek", "Cenovky a akce", "Včera 14:05", "Normální", "Nový",
    "Do konce týdne projděte cenovky u akčního zboží a ověřte, že odpovídají letáku. Poznamenejte případné rozdíly.", true),
  newMail("m5", "Prodejna Ostrava", "Prodejna Ostrava – přesun zboží", "Přesun zboží", "Pondělí 11:30", "Nízká", "Čeká na odpověď",
    "Máme přebytek mléčných výrobků. Mohli byste dvě palety převzít do konce týdne?", true),
];

const isMail = (x: unknown): x is Mail => {
  const s = x as Partial<Mail> | null;
  return !!s && typeof s.id === "string" && typeof s.subject === "string" &&
    typeof s.store === "string" && typeof s.body === "string" && Array.isArray(s.history);
};

function MailPage({ mails, setMails, employees, stamp, setNotice }: {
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

  const inbox = (x: Mail) => !x.sent && !x.archived;
  const inFolder: Record<Folder, (x: Mail) => boolean> = {
    "Doručené": inbox,
    "Nepřečtené": (x) => inbox(x) && !x.read,
    "Odeslané": (x) => x.sent,
    "Archivované": (x) => x.archived && !x.sent,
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

  const sendMail = (store: string, mailSubject: string, mailBody: string) =>
    setMails((list) => [
      {
        id: crypto.randomUUID(), from: "Vedoucí prodejny č. 014", store, subject: mailSubject,
        category: "Zpráva", body: mailBody, time: stamp, priority: "Normální", status: "Nový",
        read: true, archived: false, sent: true, needsAction: false, deadline: "", assignee: "", note: "",
        history: [`${stamp} · Odesláno`],
      },
      ...list,
    ]);

  const sendReply = (x: Mail) => {
    if (!reply.trim()) return setNotice("Napiš nejdřív text odpovědi.");
    sendMail(x.store, `Re: ${x.subject}`, reply.trim());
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
                          {team.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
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
  | "Trvanlivé a koření" | "Sladké a slané" | "Nápoje" | "Drogerie";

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
  ordered: number;
  orderAt: number | null; // herní hodina, kdy dorazí objednávka
  discount: boolean;
};

const P = (
  id: string, name: string, category: Category, price: number, shelf: number, min: number, max: number,
  warehouse: number, perHour: number, shelfLife: number, expiresIn: number
): Product => ({
  id, name, category, price, shelf, min, max, warehouse, perHour, shelfLife,
  expires: 1 + expiresIn, ordered: 0, orderAt: null, discount: false,
});

const initialProducts = (): Product[] => [
  P("mlk", "Mléko polotučné 1 l", "MOPRO", 24.9, 30, 12, 60, 80, 4, 10, 0),
  P("jog", "Jogurt bílý 150 g", "MOPRO", 12.9, 14, 10, 40, 30, 2, 14, -1),
  P("mas", "Máslo 250 g", "MOPRO", 54.9, 25, 8, 40, 30, 2, 30, 12),
  P("eid", "Eidam 30 % plátky", "MOPRO", 32.9, 6, 8, 30, 20, 1.5, 21, 9),
  P("tva", "Tvaroh měkký", "MOPRO", 19.9, 18, 6, 25, 15, 1, 14, 6),
  P("sme", "Smetana ke šlehání", "MOPRO", 29.9, 15, 6, 25, 20, 1, 21, 10),
  P("piz", "Pizza Margherita mražená", "TIKO", 59.9, 12, 5, 20, 20, 0.6, 180, 120),
  P("hra", "Hranolky 750 g", "TIKO", 39.9, 4, 5, 20, 0, 0.6, 365, 200),
  P("zmr", "Zmrzlina vanilková 1 l", "TIKO", 69.9, 10, 4, 16, 10, 0.4, 365, 150),
  P("zel", "Mražená zeleninová směs", "TIKO", 34.9, 14, 5, 20, 15, 0.5, 365, 200),
  P("ryb", "Rybí prsty 15 ks", "TIKO", 64.9, 9, 4, 16, 10, 0.4, 365, 180),
  P("kur", "Kuřecí prsní řízky 500 g", "MASO", 99.9, 0, 6, 20, 15, 1.2, 6, 3),
  P("mle", "Mleté maso vepřové 500 g", "MASO", 79.9, 10, 5, 18, 10, 1, 4, 0),
  P("krk", "Vepřová krkovice", "MASO", 139.9, 8, 4, 14, 8, 0.6, 6, 3),
  P("sun", "Šunka nejvyšší jakosti", "MASO", 39.9, 12, 6, 24, 15, 1, 14, 5),
  P("par", "Párky jemné", "MASO", 44.9, 16, 6, 24, 15, 1, 21, 8),
  P("ban", "Banány 1 kg", "Ovoce a zelenina", 29.9, 40, 15, 70, 60, 4, 6, 3),
  P("jab", "Jablka 1 kg", "Ovoce a zelenina", 34.9, 35, 12, 60, 50, 3, 20, 10),
  P("raj", "Rajčata keříková", "Ovoce a zelenina", 59.9, 8, 10, 35, 30, 2, 6, 2),
  P("oku", "Okurka salátová", "Ovoce a zelenina", 19.9, 20, 8, 35, 25, 2, 7, 4),
  P("bra", "Brambory 2 kg", "Ovoce a zelenina", 44.9, 18, 6, 30, 40, 1, 30, 20),
  P("sal", "Ledový salát", "Ovoce a zelenina", 29.9, 6, 4, 18, 10, 1, 4, -1),
  P("roh", "Rohlík", "Pečivo", 2.9, 25, 40, 200, 300, 25, 1, 0),
  P("chl", "Chléb kmínový", "Pečivo", 39.9, 12, 6, 25, 20, 1.5, 3, 1),
  P("cro", "Croissant máslový", "Pečivo", 14.9, 18, 8, 40, 40, 2, 1, 0),
  P("tes", "Těstoviny vřetena 500 g", "Trvanlivé a koření", 24.9, 30, 10, 50, 60, 1, 540, 400),
  P("ryz", "Rýže dlouhozrnná 1 kg", "Trvanlivé a koření", 39.9, 25, 8, 40, 40, 0.8, 540, 400),
  P("mou", "Mouka hladká 1 kg", "Trvanlivé a koření", 19.9, 20, 8, 40, 50, 0.8, 365, 250),
  P("sul", "Sůl jodidovaná", "Trvanlivé a koření", 9.9, 20, 6, 30, 30, 0.3, 999, 900),
  P("pep", "Pepř černý mletý", "Trvanlivé a koření", 24.9, 3, 5, 20, 20, 0.2, 720, 500),
  P("kec", "Kečup jemný", "Trvanlivé a koření", 34.9, 15, 5, 25, 20, 0.5, 270, 200),
  P("cok", "Čokoláda mléčná 100 g", "Sladké a slané", 29.9, 30, 10, 50, 40, 1.5, 270, 200),
  P("sus", "Sušenky máslové", "Sladké a slané", 24.9, 22, 8, 40, 30, 1, 180, 150),
  P("chi", "Chipsy solené", "Sladké a slané", 34.9, 5, 8, 35, 0, 1.2, 120, 90),
  P("min", "Minerální voda 1,5 l", "Nápoje", 12.9, 48, 20, 90, 120, 3, 365, 300),
  P("col", "Cola 1,5 l", "Nápoje", 39.9, 30, 12, 60, 60, 2, 180, 150),
  P("piv", "Pivo světlé 0,5 l", "Nápoje", 19.9, 60, 24, 120, 150, 4, 180, 120),
  P("dzu", "Pomerančový džus 1 l", "Nápoje", 39.9, 0, 6, 24, 0, 0.8, 120, 90),
  P("toa", "Toaletní papír 8 rolí", "Drogerie", 89.9, 14, 6, 24, 30, 0.5, 999, 900),
  P("pra", "Prací gel 1,5 l", "Drogerie", 149.9, 8, 4, 14, 10, 0.2, 720, 500),
  P("myd", "Tekuté mýdlo", "Drogerie", 39.9, 12, 4, 18, 15, 0.3, 720, 500),
];

const isProduct = (x: unknown): x is Product => {
  const p = x as Partial<Product> | null;
  return !!p && typeof p.id === "string" && typeof p.shelf === "number" && typeof p.expires === "number" &&
    CATEGORIES.some((c) => c.name === p.category);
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

type StockTask = { id: string; productId: string; employeeId: string; doneAt: number };

type StockActions = {
  writeOff: (id: string) => void;
  order: (id: string) => void;
  restock: (id: string) => void;
  discount: (id: string) => void;
};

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
  const canOrder = !p.ordered && p.shelf + p.warehouse < p.max * 2;
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      {level === "expired" && <button className="dismiss-button" onClick={() => actions.writeOff(p.id)}>Odepsat</button>}
      {(level === "out" || level === "low") && p.warehouse > 0 && !task && (
        <button className="start-button" onClick={() => actions.restock(p.id)}>Poslat doplnit</button>
      )}
      {level === "soon" && <button className="skip-button" onClick={() => actions.discount(p.id)}>Zlevnit −30 %</button>}
      {canOrder && (level !== "ok" || p.warehouse < p.min) && (
        <button className="skip-button" onClick={() => actions.order(p.id)}>Objednat</button>
      )}
      {task && <span className="muted-text">Doplňuje: {worker}</span>}
      {p.ordered > 0 && <span className="muted-text">Objednáno {p.ordered} ks</span>}
    </div>
  );
}

function StockPage({ products, day, tasks, employees, actions, writeOffs }: {
  products: Product[];
  day: number;
  tasks: StockTask[];
  employees: Employee[];
  actions: StockActions;
  writeOffs: number;
}) {
  const [cat, setCat] = useState<Category | "Vše">("Vše");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"Vše" | "Problémy" | Level>("Vše");

  const count = (l: Level) => products.filter((p) => levelOf(p, day) === l).length;
  const q = query.trim().toLowerCase();
  const visible = products
    .filter((p) => cat === "Vše" || p.category === cat)
    .filter((p) => !q || p.name.toLowerCase().includes(q))
    .filter((p) => filter === "Vše" || (filter === "Problémy" ? levelOf(p, day) !== "ok" : levelOf(p, day) === filter))
    .sort((a, b) => LEVELS[levelOf(b, day)].rank - LEVELS[levelOf(a, day)].rank);
  const value = products.reduce((sum, p) => sum + (p.shelf + p.warehouse) * p.price, 0);

  return (
    <div style={{ marginTop: 22 }}>
      <div className="stats-grid">
        <div className="stat-card"><div className="stat-top"><span>Dochází</span><span className="stat-icon gold">!</span></div><div className="stat-value">{count("low")}</div><div className="stat-foot muted">Pod minimem na prodejně</div></div>
        <div className="stat-card"><div className="stat-top"><span>Došlo</span><span className="stat-icon orange">!</span></div><div className="stat-value">{count("out")}</div><div className="stat-foot muted">Prázdné místo v regálu</div></div>
        <div className="stat-card"><div className="stat-top"><span>Prošlé</span><span className="stat-icon orange" style={{ background: "#feeceb", color: "#b42318" }}>!</span></div><div className="stat-value">{count("expired")}</div><div className="stat-foot muted">Musí se hned odepsat</div></div>
        <div className="stat-card"><div className="stat-top"><span>Hodnota zboží</span><span className="stat-icon green">Kč</span></div><div className="stat-value">{money(value)}</div><div className="stat-foot muted">Odpisy dnes: {money(writeOffs)}</div></div>
      </div>

      <div className="panel subpage-panel">
        <div className="panel-heading">
          <div>
            <h2>Zboží podle kategorií</h2>
            <p>Žlutý vykřičník = dochází, oranžový = došlo, červený = prošlé, modrý = brzy expiruje.</p>
          </div>
        </div>

        <div className="time-controls" style={{ marginBottom: 12, flexWrap: "wrap" }}>
          <button className={`speed-button ${cat === "Vše" ? "selected" : ""}`} onClick={() => setCat("Vše")}>Vše ({products.length})</button>
          {CATEGORIES.map((c) => {
            const items = products.filter((p) => p.category === c.name);
            const worst = worstLevel(items, day);
            return (
              <button key={c.name} className={`speed-button ${cat === c.name ? "selected" : ""}`} onClick={() => setCat(c.name)}>
                {c.icon} {c.name}
                {worst !== "ok" && (
                  <i style={{ display: "inline-flex", marginLeft: 6, width: 16, height: 16, borderRadius: "50%", background: LEVELS[worst].fg, color: "#ffffff", fontStyle: "normal", fontSize: 10, alignItems: "center", justifyContent: "center" }}>
                    {LEVELS[worst].icon}
                  </i>
                )}
              </button>
            );
          })}
        </div>

        {cat === "Vše" && (
          <div className="coverage">
            {CATEGORIES.map((c) => {
              const items = products.filter((p) => p.category === c.name);
              const problems = items.filter((p) => levelOf(p, day) !== "ok");
              return (
                <div key={c.name} className={`coverage-item ${problems.some((p) => ["expired", "out"].includes(levelOf(p, day))) ? "low" : ""}`}
                  style={{ cursor: "pointer" }} onClick={() => setCat(c.name)}>
                  <span>{c.icon} {c.name}</span>
                  <strong>{problems.length ? `${problems.length} k řešení` : "✓ OK"}</strong>
                  <span>{c.note}</span>
                </div>
              );
            })}
          </div>
        )}

        <div className="toolbar">
          <input placeholder="Hledat zboží…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
            <option value="Vše">Vše</option>
            <option value="Problémy">Jen problémy</option>
            {(["expired", "out", "low", "soon", "ok"] as Level[]).map((l) => <option key={l} value={l}>{LEVELS[l].label}</option>)}
          </select>
        </div>

        <div className="employee-table roster">
          <div className="table-header">
            <span>ZBOŽÍ</span><span>NA PRODEJNĚ</span><span>SKLAD</span><span>TRVANLIVOST</span><span>STAV</span><span>AKCE</span>
          </div>
          {visible.length === 0 && <div className="empty-employees">Žádné zboží neodpovídá filtru.</div>}
          {visible.map((p) => {
            const level = levelOf(p, day);
            const left = p.expires - day;
            return (
              <div className="employee-row" key={p.id}>
                <div className="employee-name">
                  <div><strong>{p.name}</strong><span>{p.category} · {money(p.price)}</span></div>
                </div>
                <div className="performance">
                  <div className="performance-track"><span style={{ width: `${Math.min(100, Math.round((p.shelf / p.max) * 100))}%` }} /></div>
                  <small>{p.shelf} / {p.max} ks</small>
                </div>
                <div className="employee-pay"><strong>{p.warehouse} ks</strong><span>{p.ordered ? `+ ${p.ordered} ks na cestě` : `min. na prodejně ${p.min}`}</span></div>
                <div className="employee-role">
                  {p.shelf === 0 ? "—" : p.shelfLife > 60 ? "Trvanlivé" : left < 0 ? `Prošlo před ${-left} d` : left === 0 ? "Končí dnes" : `Ještě ${left} d`}
                </div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  <LevelBadge level={level} />
                  {p.discount && <Chip label="Vysoká" text="−30 %" />}
                </div>
                <StockButtons p={p} day={day} tasks={tasks} employees={employees} actions={actions} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ---------- Finance, mzdy a docházka ---------- */

const MONTH_DAYS = 30; // herní měsíc = 30 dní
const monthOf = (day: number) => Math.ceil(day / MONTH_DAYS);
const firstDayOf = (month: number) => (month - 1) * MONTH_DAYS + 1;
const WEEKDAYS = ["Pondělí", "Úterý", "Středa", "Čtvrtek", "Pátek", "Sobota", "Neděle"];
const weekdayOf = (day: number) => WEEKDAYS[(day - 1) % 7];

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
// 41 položek v Zásobách je jen vzorek sortimentu – tržby celé prodejny jsou zhruba 35× vyšší.
const SORTIMENT_FACTOR = 35;

type AttStatus = "Práce" | "Dovolená" | "Nemoc" | "Mimo plán";
type Att = { h: number; s: AttStatus; shift?: string };
type AttMap = Record<string, Record<string, Att>>; // den -> zaměstnanec -> docházka

type Tx = { id: string; day: number; time: string; kind: "Příjem" | "Výdaj"; category: string; amount: number; note: string; cashless?: boolean };
type CostItem = { id: string; name: string; monthly: number };
type DayAcc = { day: number; revenue: number; customers: number; purchases: number; extra: number; income: number; writeOffs: number; factorSum: number; factorHours: number };
type DayRecord = { day: number; revenue: number; customers: number; income: number; costs: number; wages: number; purchases: number; extra: number; writeOffs: number; hours: number; staffFactor: number };
type PayRow = { id: string; name: string; contract: Contract; hours: number; overtime: number; sickDays: number; vacationDays: number; workDays: number; gross: number; levy: number; total: number };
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
  if (e.contract === "HPP") {
    // Fixní měsíční mzda (poměrně za dny v pracovním poměru), nemoc s náhradou, přesčasy navíc.
    const daily = e.salary / MONTH_DAYS;
    gross = daily * (employed - sick) + daily * SICK_RATE * sick + overtime * rate * (1 + OVERTIME_BONUS);
  } else {
    // DPP a DPČ: jen odpracované hodiny + příplatek za přesčas.
    gross = hours * rate + overtime * rate * OVERTIME_BONUS;
  }
  const levyApplies =
    e.contract === "HPP" || (e.contract === "DPČ" && gross >= DPC_LEVY_LIMIT) || (e.contract === "DPP" && gross >= DPP_LEVY_LIMIT);
  const levy = levyApplies ? gross * LEVY : 0;
  return {
    id: e.id, name: e.name, contract: e.contract, hours, overtime, sickDays: sick, vacationDays: vacation, workDays,
    gross: Math.round(gross), levy: Math.round(levy), total: Math.round(gross + levy),
  };
}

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
  cov.missing.forEach((m) => { f *= Math.pow(m.position === "Hlavní pokladník" ? 0.5 : 0.93, m.count); });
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

const FIN_TABS = ["Přehled", "Tržby", "Náklady", "Mzdy", "Docházka", "Transakce"] as const;
type FinTab = (typeof FIN_TABS)[number];

function FinancePage({ day, cash, today, days, payrolls, txs, costs, setCosts, staff, employees, att, activeShifts, plan, onAddTx, onUpdate }: {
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
                    <div className="employee-pay"><strong>{money(r.gross)}</strong><span>{e.contract === "HPP" ? "fixní + přesčasy" : "podle hodin"}</span></div>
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
  const free = employees.filter((e) => e.status === "Aktivní" && !taken.has(e.id));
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
                {free.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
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
          <p style={okText}>✓ Na druhé pokladny odbíhá dost lidí ({cov.cash} / {cov.cashNeed}).</p>
        ) : (() => {
          const candidates = present.filter(({ x }) => x.position !== "Hlavní pokladník" && !x.coversCash);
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

type LeaveRequest = { id: string; employeeId: string; from: number; to: number; reason: string; state: "Čeká" | "Schváleno" | "Zamítnuto" };

const initialLeaves = (): LeaveRequest[] =>
  DEMO_DATA
    ? [
        { id: "l1", employeeId: "e4", from: 2, to: 3, reason: "Rodinné důvody", state: "Čeká" },
        { id: "l2", employeeId: "e8", from: 3, to: 5, reason: "Dovolená u moře", state: "Čeká" },
      ]
    : [];

function LeavePanel({ leaves, employees, plan, onDecide, onClose }: {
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

type GameEvent = { id: string; icon: string; tone: "green" | "gold" | "red"; title: string; text: string; time: string };

const navigation = [
  { icon: "▦", label: "Přehled" },
  { icon: "♙", label: "Zaměstnanci" },
  { icon: "▤", label: "Plán směn" },
  { icon: "◫", label: "Mapa prodejny" },
  { icon: "▣", label: "Zásoby a zboží" },
  { icon: "♧", label: "Finance" },
  { icon: "✉", label: "Komunikace" },
  { icon: "⚙", label: "Nastavení" },
];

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
  const [day, setDay] = useState(1);
  const [hour, setHour] = useState(7);
  const [minute, setMinute] = useState(0);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1);
  // Všichni zaměstnanci včetně ukončených (kvůli historii); aktivní tým je bez ukončených.
  const [staff, setStaff] = usePersisted<Employee[]>(STORAGE_KEY, () => (DEMO_DATA ? makeEmployees() : []), isEmployeeList);
  const employees = useMemo(() => staff.filter((e) => e.terminatedDay == null), [staff]);
  const former = useMemo(() => staff.filter((e) => e.terminatedDay != null), [staff]);
  const setEmployees = setStaff;
  const [plan, setPlan, planReady] = usePersisted<Shift[]>(
    PLAN_KEY, initialPlan, (x) => Array.isArray(x) && x.length > 0 && x.every(isShift)
  );
  const [mails, setMails] = usePersisted<Mail[]>(MAIL_KEY, initialMails, (x) => Array.isArray(x) && x.every(isMail));
  // Plán, který se vykresluje, je vždy čistý (bez duplicitních směn a lidí).
  const safePlan = useMemo(() => cleanPlan(plan, new Set(employees.map((e) => e.id))), [plan, employees]);
  const [notice, setNotice] = useState(START_NOTICE);

  // Finance: zůstatek, dnešní průběžné hodnoty, uzavřené dny, výplaty, transakce, náklady, docházka.
  const [cash, setCash] = usePersisted<number>("sms-cash-v1", 184500, (x) => typeof x === "number");
  const [today, setToday] = usePersisted<DayAcc>("sms-today-v1", () => emptyAcc(1), (x) => isRecord(x) && typeof (x as DayAcc).revenue === "number");
  const [days, setDays] = usePersisted<DayRecord[]>("sms-days-v1", [], Array.isArray);
  const [payrolls, setPayrolls] = usePersisted<Payroll[]>("sms-payrolls-v1", [], Array.isArray);
  const [txs, setTxs] = usePersisted<Tx[]>("sms-transactions-v1", [], isTx);
  const [costs, setCosts] = usePersisted<CostItem[]>("sms-costs-v1", DEFAULT_COSTS, Array.isArray);
  const [att, setAtt] = usePersisted<AttMap>("sms-attendance-v1", {}, isRecord);
  const revenue = today.revenue;
  const customers = today.customers;

  // Nové části: školení, statistiky lidí, zásoby, žádosti o volno, události.
  const [trainings, setTrainings] = usePersisted<Training[]>("sms-trainings-v1", initialTrainings, Array.isArray);
  const [results, setResults] = usePersisted<Results>("sms-training-results-v1", {}, isRecord);
  const [stats, setStats] = usePersisted<StatsMap>("sms-stats-v1", {}, isRecord);
  const [products, setProducts] = usePersisted<Product[]>(
    "sms-stock-v1", initialProducts, (x) => Array.isArray(x) && x.length > 0 && x.every(isProduct)
  );
  const [stockTasks, setStockTasks] = usePersisted<StockTask[]>("sms-stock-tasks-v1", [], Array.isArray);
  const [leaves, setLeaves] = usePersisted<LeaveRequest[]>("sms-leaves-v1", initialLeaves, Array.isArray);
  const [tasksDone, setTasksDone] = usePersisted<Record<string, number>>("sms-tasks-done-v1", {}, isRecord);
  const [events, setEvents] = useState<GameEvent[]>(INITIAL_EVENTS);
  const [openTask, setOpenTask] = useState<"shift" | "stock" | "leave" | null>(null);
  const [shiftChecks, setShiftChecks] = useState<Record<string, CheckState>>({});
  const [stockChecked, setStockChecked] = useState<Partial<Record<Category, boolean>>>({});
  const [clockReady, setClockReady] = useState(false);

  // Herní čas se ukládá, aby seděly termíny objednávek, trvanlivost a volna.
  useEffect(() => {
    storage
      .load(CLOCK_KEY)
      .then((saved) => {
        const c = (saved ?? {}) as { day?: unknown; hour?: unknown; minute?: unknown };
        if (typeof c.day === "number" && typeof c.hour === "number" && typeof c.minute === "number") {
          setDay(c.day);
          setHour(c.hour);
          setMinute(c.minute);
        }
      })
      .catch(() => { /* ignorujeme */ })
      .finally(() => setClockReady(true));
  }, []);
  useEffect(() => {
    if (clockReady) void storage.save(CLOCK_KEY, { day, hour, minute });
  }, [day, hour, minute, clockReady]);


  // Propuštěný zaměstnanec zmizí i ze směn a plán se zbaví duplicit.
  useEffect(() => {
    if (!planReady) return;
    setPlan((list) => cleanPlan(list, new Set(employees.map((e) => e.id))));
  }, [employees, planReady]);


  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setMinute((previous) => {
        if (previous + speed >= 60) {
          setHour((h) => {
            if (h + 1 >= 24) {
              setDay((d) => d + 1);
              return 0;
            }
            return h + 1;
          });
          return (previous + speed) % 60;
        }
        return previous + speed;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, speed]);

  const advanceTime = (minutes: number) => {
    const total = hour * 60 + minute + minutes;
    setDay((d) => d + Math.floor(total / 1440));
    setHour(Math.floor((total % 1440) / 60));
    setMinute(total % 60);
  };

  const clock = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

  const nowMin = hour * 60 + minute;
  const activeShifts = safePlan.filter((s) => shiftCovers(s, nowMin));
  const dutyIds = new Set(
    activeShifts.flatMap((s) => s.members.map((x) => x.employeeId)).filter((id) => isPresent(employees.find((e) => e.id === id)))
  );
  const workingCount = dutyIds.size;
  const unread = mails.filter((x) => !x.sent && !x.archived && !x.read).length;
  const stamp = `Den ${day} · ${clock}`;
  const absHour = (day - 1) * 24 + hour;
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? "Zaměstnanec";

  const addEvent = (icon: string, tone: GameEvent["tone"], title: string, text: string) =>
    setEvents((list) => [{ id: crypto.randomUUID(), icon, tone, title, text, time: clock }, ...list].slice(0, 30));
  const logFor = (id: string, change: Partial<Omit<EmpStats, "log">>, entry?: string) =>
    setStats((all) => addStats(all, id, change, entry ? `${stamp} · ${entry}` : undefined));

  // Každá změna úseku během směny se zapíše do událostí i do profilu zaměstnance.
  const setShiftMembers = (id: string, members: Member[]) => {
    const old = safePlan.find((s) => s.id === id);
    old?.members.forEach((o) => {
      const n = members.find((x) => x.employeeId === o.employeeId);
      if (n && n.position !== o.position) {
        addEvent("⇄", "gold", `${nameOf(o.employeeId)} přesunut(a)`, `${o.position} → ${n.position}`);
        logFor(o.employeeId, { moves: 1 }, `Přesun: ${o.position} → ${n.position}`);
      }
      if (n && n.coversCash && !o.coversCash && n.position !== "Hlavní pokladník") {
        logFor(o.employeeId, {}, "Určen(a) na druhou pokladnu");
      }
    });
    setPlan((list) => list.map((s) => (s.id === id ? { ...s, members } : s)));
  };
  const moveEmployee = (shiftId: string, employeeId: string, to: Position) => {
    const s = safePlan.find((x) => x.id === shiftId);
    if (!s) return;
    setShiftMembers(shiftId, s.members.map((x) => (x.employeeId === employeeId ? { ...x, position: to } : x)));
    setNotice(`${nameOf(employeeId)} jde na úsek ${to}.`);
  };
  const assignCash = (shiftId: string, employeeId: string) => {
    const s = safePlan.find((x) => x.id === shiftId);
    if (!s) return;
    setShiftMembers(shiftId, s.members.map((x) => (x.employeeId === employeeId ? { ...x, coversCash: true } : x)));
    addEvent("Kč", "gold", "Druhá pokladna posílena", `${nameOf(employeeId)} bude odbíhat na pokladnu.`);
  };
  const replaceAbsent = (shiftId: string, absentId: string, newId: string) => {
    const s = safePlan.find((x) => x.id === shiftId);
    const old = s?.members.find((x) => x.employeeId === absentId);
    if (!s || !old || !newId) return;
    setPlan((list) => list.map((x) => (x.id === shiftId
      ? { ...x, members: [...x.members.filter((m) => m.employeeId !== absentId), { ...old, employeeId: newId }] }
      : x)));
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
  const hireEmployee = ({ name, contract, amount, position }: HireData) => {
    const id = crypto.randomUUID();
    const employee: Employee = {
      id, name, contract, position, status: "Aktivní", performance: 70, hiredDay: day,
      salary: contract === "HPP" ? amount : 0,
      rate: contract === "HPP" ? undefined : amount,
      history: [{ day, text: `Nástup – ${contract}, ${contract === "HPP" ? `${money(amount)} měsíčně` : `${money(amount)} za hodinu`}, ${position}` }],
    };
    setStaff((list) => [...list, employee]);
    const target = safePlan.find((s) => coverageOf(s.members, employees, needsOf(s)).missing.some((m) => m.position === position));
    if (target) {
      setPlan((list) => list.map((s) => (s.id === target.id ? { ...s, members: [...s.members, { employeeId: id, position, coversCash: false }] } : s)));
    }
    addEvent("♙", "green", `Nástup: ${name}`, `${contract} · ${position}${target ? ` · ${target.name} směna` : ""}`);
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
      setPlan((list) => list.map((s) => ({
        ...s,
        members: s.members.map((m) => (m.employeeId === id ? { ...m, position: change.position as Position } : m)),
      })));
    }
    logFor(id, {}, note);
    addEvent("✎", "gold", `Změna: ${nameOf(id)}`, note);
    setNotice(`${nameOf(id)}: ${note}.`);
  };

  /* --- Zásoby: akce --- */
  const productOf = (id: string) => products.find((p) => p.id === id);
  const patchProduct = (id: string, change: Partial<Product>) =>
    setProducts((list) => list.map((p) => (p.id === id ? { ...p, ...change } : p)));
  const FRESH = new Set(CATEGORIES.filter((c) => c.fresh).map((c) => c.name));
  const pickWorker = (category: Category) => {
    const busy = new Set(stockTasks.map((t) => t.employeeId));
    const order: Position[] = FRESH.has(category)
      ? ["Specialista čerstvosti", "Krabicování / doplňování", "Skladník", "Dokumentace", "Pekař", "Hlavní pokladník"]
      : ["Krabicování / doplňování", "Skladník", "Specialista čerstvosti", "Dokumentace", "Pekař", "Hlavní pokladník"];
    return activeShifts
      .flatMap((s) => s.members)
      .filter((x) => dutyIds.has(x.employeeId) && !busy.has(x.employeeId))
      .sort((a, b) => order.indexOf(a.position) - order.indexOf(b.position))[0];
  };
  const stockActions: StockActions = {
    writeOff: (id) => {
      const p = productOf(id);
      if (!p || p.shelf === 0) return;
      // Odpis = ztráta nákupní ceny (přepočteno na celý sortiment, stejně jako tržby).
      const loss = Math.round(p.shelf * p.price * PURCHASE_RATIO * SORTIMENT_FACTOR);
      patchProduct(id, { shelf: 0, discount: false });
      setToday((a) => ({ ...a, writeOffs: a.writeOffs + loss }));
      setCash((c) => c - loss);
      pushTx("Výdaj", "Odpis zboží", loss, `${p.name} – prošlé zboží (nákupní cena)`);
      addEvent("!", "red", `Odepsáno: ${p.name}`, `${p.shelf} ks prošlého zboží · ztráta ${money(loss)}`);
      setNotice(`${p.name}: prošlé zboží odepsáno. Teď ho nech doplnit ze skladu nebo objednej.`);
    },
    order: (id) => {
      const p = productOf(id);
      if (!p) return;
      const qty = Math.max(p.max * 2 - p.shelf - p.warehouse, p.min);
      patchProduct(id, { ordered: qty, orderAt: absHour + 3 });
      addEvent("▤", "gold", `Objednávka: ${p.name}`, `${qty} ks · dorazí do 3 hodin`);
      setNotice(`Objednáno ${qty} ks zboží ${p.name}. Dodávka dorazí za 3 herní hodiny, zaplatí se centrále až podle prodeje.`);
    },
    restock: (id) => {
      const p = productOf(id);
      if (!p) return;
      if (p.warehouse === 0) return setNotice(`${p.name}: ve skladu nic není – nejdřív objednej.`);
      const worker = pickWorker(p.category);
      if (!worker) return setNotice("Teď není na směně nikdo volný, kdo by mohl jít doplňovat.");
      setStockTasks((list) => [...list, { id: crypto.randomUUID(), productId: id, employeeId: worker.employeeId, doneAt: absHour + 1 }]);
      addEvent("▣", "gold", `Doplňování: ${p.name}`, `${nameOf(worker.employeeId)} (${worker.position}) jde doplnit regál`);
      setNotice(`${nameOf(worker.employeeId)} jde doplnit ${p.name}. Hotovo bude do hodiny (posuň čas).`);
    },
    discount: (id) => {
      const p = productOf(id);
      if (!p) return;
      patchProduct(id, { discount: true });
      addEvent("Kč", "gold", `Zlevněno: ${p.name}`, "−30 % kvůli blížící se expiraci");
    },
  };

  /* --- Žádosti o volno --- */
  const decideLeave = (id: string, approve: boolean) => {
    const l = leaves.find((x) => x.id === id);
    if (!l) return;
    setLeaves((list) => list.map((x) => (x.id === id ? { ...x, state: approve ? "Schváleno" : "Zamítnuto" } : x)));
    addEvent(approve ? "✓" : "×", approve ? "green" : "red", `Volno ${approve ? "schváleno" : "zamítnuto"}`, `${nameOf(l.employeeId)} · den ${l.from}–${l.to}`);
    logFor(l.employeeId, {}, `Žádost o volno (den ${l.from}–${l.to}) ${approve ? "schválena" : "zamítnuta"}`);
  };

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
  const live = useRef({ staff, safePlan, trainings, results, stats, products, stockTasks, today, cash, att, days, payrolls, txs, costs });
  live.current = { staff, safePlan, trainings, results, stats, products, stockTasks, today, cash, att, days, payrolls, txs, costs };
  const lastTick = useRef<number | null>(null);

  useEffect(() => {
    if (!clockReady) return;
    if (lastTick.current === null || absHour <= lastTick.current) {
      lastTick.current = absHour;
      return;
    }
    const from = Math.max(lastTick.current, absHour - 24);
    lastTick.current = absHour;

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
    const news: GameEvent[] = [];
    const ev = (icon: string, tone: GameEvent["tone"], title: string, text: string, t: number) =>
      news.unshift({ id: crypto.randomUUID(), icon, tone, title, text, time: `${pad(t % 24)}:00` });
    const tx = (d: number, kind: Tx["kind"], category: string, amount: number, note: string) => {
      txList = [{ id: crypto.randomUUID(), day: d, time: "24:00", kind, category, amount: Math.round(amount), note }, ...txList].slice(0, 1500);
    };

    for (let t = from + 1; t <= absHour; t++) {
      const h = t % 24;
      const d = Math.floor(t / 24) + 1; // den, ve kterém hodina končí
      const dh = Math.floor((t - 1) / 24) + 1; // den, do kterého uplynulá hodina patří
      const tStamp = `Den ${d} · ${pad(h)}:00`;
      if (acc.day !== dh) acc = emptyAcc(dh);

      // Kdo byl uplynulou hodinu v práci → docházka + odpracované hodiny.
      const midMin = (((h - 1 + 24) % 24) * 60) + 30;
      const team = emps.filter((e) => e.terminatedDay == null);
      const byId = new Map(team.map((e) => [e.id, e]));
      const shiftsNow = cur.safePlan.filter((s) => shiftCovers(s, midMin));
      const duty = shiftsNow.flatMap((s) =>
        s.members.filter((x) => isPresent(byId.get(x.employeeId))).map((x) => ({ x, shift: s.name }))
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
      if (h >= 8 && h <= 21) {
        const factor = staffFactor(shiftsNow, team);
        acc = { ...acc, factorSum: acc.factorSum + factor, factorHours: acc.factorHours + 1 };
        let sold = 0;
        let hourRevenue = 0;
        prods = prods.map((p) => {
          if (p.shelf === 0 || p.expires < d) return p;
          const n = Math.min(p.shelf, Math.round(p.perHour * (0.2 + Math.random() * 0.8) * (p.discount ? 1.8 : 1) * factor));
          if (n === 0) return p;
          sold += n;
          hourRevenue += n * p.price * (p.discount ? 0.7 : 1);
          const left = p.shelf - n;
          if (left === 0) ev("!", "red", `Došlo: ${p.name}`, "Regál je prázdný", t);
          return { ...p, shelf: left, discount: left === 0 ? false : p.discount };
        });
        const storeRevenue = hourRevenue * SORTIMENT_FACTOR;
        const cogs = storeRevenue * PURCHASE_RATIO;
        acc = {
          ...acc,
          revenue: acc.revenue + storeRevenue,
          purchases: acc.purchases + cogs,
          customers: acc.customers + Math.round((sold * SORTIMENT_FACTOR) / 12),
        };
        money_ += storeRevenue - cogs;
        if (factor < 0.6 && factor > 0) ev("!", "red", "Zákazníci odcházejí", `Kvůli chybějícím lidem jen ${Math.round(factor * 100)} % běžných tržeb`, t);
      }

      // Dodávky objednaného zboží.
      prods = prods.map((p) => {
        if (p.orderAt === null || p.orderAt > t) return p;
        ev("✓", "green", `Dodávka: ${p.name}`, `${p.ordered} ks naskladněno`, t);
        return { ...p, warehouse: p.warehouse + p.ordered, ordered: 0, orderAt: null };
      });

      // Hotové doplnění regálů.
      const doneTasks = tasks.filter((k) => k.doneAt <= t);
      tasks = tasks.filter((k) => k.doneAt > t);
      doneTasks.forEach((k) => {
        prods = prods.map((p) => {
          if (p.id !== k.productId) return p;
          const expired = p.shelf > 0 && p.expires < d;
          const base = expired ? 0 : p.shelf;
          const qty = Math.min(p.warehouse, p.max - base);
          const name = byId.get(k.employeeId)?.name ?? "Zaměstnanec";
          ev("▣", "green", `Doplněno: ${p.name}`, `${name} doplnil(a) ${qty} ks${expired ? " a vyřadil(a) prošlé" : ""}`, t);
          st = addStats(st, k.employeeId, { tasks: 1 }, `${tStamp} · Doplnil(a) ${p.name} (${qty} ks)`);
          return {
            ...p,
            shelf: base + qty,
            warehouse: p.warehouse - qty,
            expires: base === 0 ? d + p.shelfLife : p.expires,
            discount: base === 0 ? false : p.discount,
          };
        });
      });

      // Školení: lidé na směně si ho postupně procházejí sami.
      if (cur.trainings.length) {
        duty.forEach(({ x }) => {
          const e = byId.get(x.employeeId);
          if (!e) return;
          const mine = { ...(res[e.id] ?? {}) };
          // Jedno školení za hodinu, povinná mají přednost.
          const next = [...cur.trainings]
            .sort((a, b) => Number(b.mandatory) - Number(a.mandatory))
            .find((tr) => !mine[tr.id]?.done);
          if (!next) return;
          const r = mine[next.id] ?? { progress: 0, score: null, attempts: 0, done: false, completedAt: "" };
          const progress = r.progress + 10 + Math.random() * 15;
          if (progress < 100) {
            mine[next.id] = { ...r, progress };
          } else {
            const score = Math.max(30, Math.min(100, Math.round(e.performance - 20 + Math.random() * 40)));
            if (score >= PASS_SCORE) {
              mine[next.id] = { progress: 100, score, attempts: r.attempts, done: true, completedAt: tStamp };
              emps = emps.map((y) => (y.id === e.id ? { ...y, performance: Math.min(100, y.performance + 2) } : y));
              st = addStats(st, e.id, {}, `${tStamp} · Dokončil(a) školení „${next.name}“ (${score} %)`);
              ev("✎", "green", `Školení dokončeno`, `${e.name} · ${next.name} · ${score} %`, t);
            } else {
              mine[next.id] = { progress: 0, score, attempts: r.attempts + 1, done: false, completedAt: "" };
              st = addStats(st, e.id, {}, `${tStamp} · Neprošel(a) školením „${next.name}“ (${score} %), zkusí znovu`);
              ev("✎", "red", `Školení neprošlo`, `${e.name} · ${next.name} · ${score} %`, t);
            }
          }
          res = { ...res, [e.id]: mine };
        });
      }

      // Půlnoc: uzávěrka dne – docházka, náklady, výsledek; na konci měsíce výplata mezd.
      if (h === 0) {
        const D = dh;
        const dayAtt = { ...(attendance[D] ?? {}) };
        emps.filter((e) => employedOn(e, D)).forEach((e) => {
          if (!dayAtt[e.id]) dayAtt[e.id] = { h: 0, s: e.status === "Nemoc" ? "Nemoc" : e.status === "Dovolená" ? "Dovolená" : "Mimo plán" };
        });
        attendance = { ...attendance, [D]: dayAtt };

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
        tx(D, "Výdaj", "Nákup zboží", rec.purchases, `Platba centrále za prodané zboží (${Math.round(PURCHASE_RATIO * 100)} % tržeb)`);
        cur.costs.forEach((c) => tx(D, "Výdaj", "Provozní náklady", c.monthly / MONTH_DAYS, `${c.name} (denní podíl)`));
        money_ -= opCosts;
        const result = resultOf(rec);
        ev("Kč", result >= 0 ? "green" : "red", `Uzávěrka dne ${D}`, `Tržby ${money(rec.revenue)} · výsledek ${signed(result)}`, t);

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

    setProducts(prods);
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
    if (news.length) setEvents((list) => [...news.slice(0, 12), ...list].slice(0, 30));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [absHour, clockReady]);

  const yesterdayRec = days.find((r) => r.day === day - 1);
  const wagesToday = useMemo(() => dayWages(staff, day, att), [staff, day, att]);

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
            <strong>Prodejna č. 014</strong>
            <small>Česká republika</small>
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
              <span>{item.label}</span>
              {item.label === "Komunikace" && unread > 0 && <span className="nav-badge">{unread}</span>}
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
            <div className="avatar">VM</div>
            <div className="profile-text">
              <strong>Vedoucí prodejny</strong>
              <span>Nový manažer</span>
            </div>
            <span className="profile-menu">•••</span>
          </div>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div className="breadcrumb">PROVOZ <span>/</span> {activePage.toUpperCase()}</div>
          <div className="topbar-right">
            <div className="live-indicator"><span /> SIMULACE {running ? "BĚŽÍ" : "POZASTAVENA"}</div>
            <button className="icon-button" onClick={() => setNotice("Nemáš žádná nová systémová upozornění.")} aria-label="Upozornění">♧</button>
            <div className="top-date">Den {day} · {clock}</div>
          </div>
        </header>

        <div className="page-content">
          {activePage === "Přehled" ? (
            <>
              <div className="welcome-row">
                <div>
                  <div className="eyebrow"><span className="eyebrow-line" /> TVOJE MANAŽERSKÁ KARIÉRA</div>
                  <h1>Dobré ráno, vedoucí.</h1>
                  <p className="page-description">Nový den, nová směna. Dostaň svou prodejnu zpátky do formy.</p>
                </div>
                <div className="date-card">
                  <span>HERNÍ DATUM</span>
                  <strong>{String(day).padStart(2, "0")}. den</strong>
                  <small>{clock} · {weekdayOf(day)}</small>
                </div>
              </div>

              <div className="simulation-bar">
                <div className="simulation-label">
                  <div className="play-symbol">{running ? "▶" : "Ⅱ"}</div>
                  <div>
                    <strong>Časová simulace</strong>
                    <span>Čas se posouvá podle zvolené rychlosti.</span>
                  </div>
                </div>
                <div className="time-controls">
                  {[1, 2, 5].map((value) => (
                    <button key={value} className={`speed-button ${speed === value ? "selected" : ""}`} onClick={() => setSpeed(value)}>{value}×</button>
                  ))}
                  <button className="skip-button" onClick={() => advanceTime(60)}>+1 hod.</button>
                  <button className={`start-button ${running ? "stop" : ""}`} onClick={() => setRunning(!running)}>
                    {running ? "Ⅱ Pozastavit" : "▶ Spustit čas"}
                  </button>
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
                  {activeShifts.map((s) => (
                    <div className="crew-block" key={s.id}>
                      <h3>{s.name} směna{isMidShift(s) ? " (výpomoc)" : ""} · {s.start}–{s.end}</h3>
                      <ShiftCrew shift={s} employees={employees} onChange={(members) => setShiftMembers(s.id, members)} />
                    </div>
                  ))}
                  {activeShifts.length > 0 && (
                    <div className="crew-block">
                      <h3>Přesun během směny</h3>
                      <p style={{ margin: "0 0 8px", fontSize: 13, color: "#667085" }}>Pošli člověka na jiný úsek – např. z vybalování na pekárnu. Přesun se zapíše do událostí i do jeho profilu.</p>
                      <MoveRow shifts={activeShifts} employees={employees} onMove={moveEmployee} />
                    </div>
                  )}
                </div>

                <div className="right-column">
                  <div className="panel tasks-panel">
                    <div className="panel-heading">
                      <div><h2>Priority dne</h2><p>Co je potřeba vyřešit</p></div>
                      <span className="task-count">{openPriorities}</span>
                    </div>
                    {priorities.map((t) => {
                      const done = isDone(t.key);
                      return (
                        <button key={t.key} className="task-item" onClick={() => openTaskPanel(t.key)}
                          style={openTask === t.key ? { background: "#f1f6ff" } : undefined}>
                          <span className={`task-dot ${done ? "normal" : t.dot}`} />
                          <span>
                            <strong style={done ? { textDecoration: "line-through", color: "#667085" } : undefined}>{t.title}</strong>
                            <small>{done ? "✓ Hotovo pro dnešek" : t.sub}</small>
                          </span>
                          <span className="task-arrow">{openTask === t.key ? "⌄" : "›"}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="panel message-panel">
                    <div className="message-top">
                      <div className="message-icon">✉</div>
                      <div><span>ZPRÁVA Z CENTRÁLY</span><strong>Oblastní manažer</strong></div>
                      <span className="message-time">07:05</span>
                    </div>
                    <p>Vítej na nové prodejně. Tento týden se zaměř na stabilizaci směn, dostupnost zboží a zákaznický servis.</p>
                    <button onClick={() => setActivePage("Komunikace")}>Otevřít komunikaci <span>→</span></button>
                  </div>
                </div>
              </div>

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
                <LeavePanel leaves={leaves} employees={employees} plan={safePlan} onDecide={decideLeave} onClose={() => setOpenTask(null)} />
              )}

              <div className="bottom-grid">
                <div className="panel bottom-panel">
                  <div className="panel-heading">
                    <div><h2>Poslední události</h2><p>Co se v prodejně právě děje</p></div>
                    <span className="live-tag"><i /> ŽIVĚ</span>
                  </div>
                  {events.slice(0, 6).map((ev) => (
                    <div className="event-row" key={ev.id}>
                      <span className={`event-icon event-${ev.tone}`}>{ev.icon}</span>
                      <div><strong>{ev.title}</strong><small>{ev.text}</small></div>
                      <time>{ev.time}</time>
                    </div>
                  ))}
                </div>

                <div className="panel bottom-panel financial-panel">
                  <div className="panel-heading">
                    <div><h2>Finanční výsledek</h2><p>Dnešní den průběžně · zůstatek {money(cash)}</p></div>
                    <span className="finance-symbol">Kč</span>
                  </div>
                  <div className="finance-line"><span>Tržby</span><strong>{money(revenue + today.income)}</strong></div>
                  <div className="finance-line"><span>Provoz, zboží a ostatní</span><strong className="expense">− {money(dailyCosts(costs) + today.purchases + today.extra + today.writeOffs)}</strong></div>
                  <div className="finance-line"><span>Mzdy vč. odvodů</span><strong className="expense">− {money(wagesToday)}</strong></div>
                  <div className="finance-line total"><span>Výsledek dne</span><strong>{signed(revenue + today.income - dailyCosts(costs) - today.purchases - today.extra - today.writeOffs - wagesToday)}</strong></div>
                  <button className="finance-button" onClick={() => setActivePage("Finance")}>Detail financí →</button>
                </div>
              </div>

              {noticeBar}
              <footer className="footer"><span>STORE MANAGER SIMULATOR <i>•</i> VÝVOJOVÁ VERZE 0.3</span><span>Data zaměstnanců se ukládají v tomto prohlížeči.</span></footer>
            </>
          ) : (
            <div className="subpage">
              <div className="eyebrow"><span className="eyebrow-line" /> SPRÁVA PRODEJNY</div>
              <h1>{activePage}</h1>
              <p className="page-description">
                {activePage === "Zaměstnanci"
                  ? "Spravuj svůj tým, pracovní smlouvy, docházku a měsíční mzdové náklady."
                  : activePage === "Plán směn"
                  ? "Nastav časy směn a rozděl lidem úkoly. Během směny je můžeš přehazovat na Přehledu."
                  : activePage === "Mapa prodejny"
                  ? "Podívej se, kdo kde v prodejně právě pracuje a kde chybí lidé."
                  : activePage === "Zásoby a zboží"
                  ? "Zboží podle kategorií – co dochází, co došlo a co je prošlé. Objednávej, odepisuj a posílej lidi doplňovat."
                  : activePage === "Finance"
                  ? "Tržby, náklady, mzdy, docházka a zůstatek prodejny. Vše se počítá automaticky z provozu, směn a docházky."
                  : activePage === "Komunikace"
                  ? "Zprávy z jiných prodejen a od centrály. Odpovídej, přiděluj úkoly a archivuj vyřešené."
                  : "Tato část se bude postupně měnit na plně funkční manažerský systém."}
              </p>

              {activePage === "Zaměstnanci" ? (
                <EmployeesPage employees={employees} former={former} setEmployees={setEmployees} plan={safePlan} setNotice={setNotice}
                  trainings={trainings} setTrainings={setTrainings} results={results} stats={stats} stamp={stamp}
                  day={day} att={att} onHire={hireEmployee} onTerminate={terminateEmployee} onUpdate={updateEmployee} />
              ) : activePage === "Plán směn" ? (
                <PlanPage plan={safePlan} setPlan={setPlan} employees={employees} setNotice={setNotice} />
              ) : activePage === "Mapa prodejny" ? (
                <StoreMap plan={safePlan} employees={employees} activeShifts={activeShifts} />
              ) : activePage === "Zásoby a zboží" ? (
                <StockPage products={products} day={day} tasks={stockTasks} employees={employees} actions={stockActions} writeOffs={today.writeOffs} />
              ) : activePage === "Finance" ? (
                <FinancePage day={day} cash={cash} today={today} days={days} payrolls={payrolls} txs={txs} costs={costs} setCosts={setCosts}
                  staff={staff} employees={employees} att={att} activeShifts={activeShifts} plan={safePlan}
                  onAddTx={addManualTx} onUpdate={updateEmployee} />
              ) : activePage === "Komunikace" ? (
                <MailPage mails={mails} setMails={setMails} employees={employees} stamp={stamp} setNotice={setNotice} />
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