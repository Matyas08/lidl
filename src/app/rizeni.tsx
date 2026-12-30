"use client";
/* Řízení prodejny: manažerské úkoly, vnitřní kontroly, technické závady, oznámení s potvrzením přečtení, reporty,
 * cvičné situace, plán obratu s KPI a doplňky profilu zaměstnance.
 * Modul nemá vlastní simulaci prodejny – počítá ze stejných dat jako zbytek hry (page.tsx mu je předá).
 * Ukládá se přes usePersisted do klíčů sms-rizeni-v1 (data) a sms-rizeni-foto-v1 (fotky), stejně jako ostatní stránky. */
import { Fragment, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { DataTable, askConfirm } from "./design";

/* ---------- Typy ---------- */
export type RzTab = "Úkoly" | "Kontroly prodejny" | "Závady" | "Oznámení" | "Reporty nadřízeným" | "Cvičné situace";
type Log = { at: string; text: string };
export type RzPrio = "Nízká" | "Normální" | "Vysoká" | "Urgentní";
export const RZ_PRIOS: RzPrio[] = ["Nízká", "Normální", "Vysoká", "Urgentní"];
const PRIO_RANK: Record<RzPrio, number> = { "Urgentní": 0, "Vysoká": 1, "Normální": 2, "Nízká": 3 };
export type RzTaskState = "Nový" | "Probíhá" | "Čeká na kontrolu" | "Dokončeno";
const TASK_STATES: RzTaskState[] = ["Nový", "Probíhá", "Čeká na kontrolu", "Dokončeno"];
const TASK_CATS = ["Zboží", "Pekárna", "Čistota", "Pokladny", "Sklad", "Technika", "Lidé", "Administrativa", "Kontrola"];
export type RzTask = {
  id: string; title: string; text: string; cat: string; prio: RzPrio; who: string; due: number; est: number; done: number;
  state: RzTaskState; created: number; closed?: number; log: Log[]; area?: string; poor?: boolean; // area = úkol provést kontrolu; poor = odbytá práce
};
type CheckItem = { t: string; ok: boolean | null };
export type RzCheck = { id: string; area: string; day: number; time: string; who: string; items: CheckItem[]; note: string; photos: string[]; score: number };
export type RzFaultState = "Nahlášeno" | "V řešení" | "Čeká na kontrolu" | "Vyřešeno";
export type RzFault = {
  id: string; title: string; text: string; type: string; place: string; prio: RzPrio; day: number; time: string; by: string; who: string;
  state: RzFaultState; log: Log[]; equip?: string; done: number; service?: number; closed?: number; // equip = vybavení z hry, service = hodina, kdy bude servis hotový
};
export type RzNotice = {
  id: string; title: string; text: string; kind: "Oznámení" | "Pokyn od vedení" | "Provozní upozornění" | "Zpráva"; level: "Běžná" | "Důležitá" | "Kritická";
  day: number; time: string; to: string[]; aud: string; read: Record<string, string>; nudged?: string; archived?: boolean;
};
type RepSection = { h: string; text: string; head?: string[]; rows?: (string | number)[][]; off?: boolean };
export type RzReport = { id: string; type: string; title: string; period: string; day: number; time: string; state: "Koncept" | "Hotový"; sections: RepSection[]; sent?: string };
type Drill = { id: string; kind: string; day: number; time: string; who: string; state: "Otevřená" | "Řeší se" | "Uzavřená"; pickIdx?: number; note: string; log: Log[] };
export type RzPerson = { no?: string; notes?: { id: string; day: number; text: string }[] };
export type RzState = {
  tasks: RzTask[]; checks: RzCheck[]; faults: RzFault[]; notices: RzNotice[]; reports: RzReport[]; drills: Drill[];
  plans: Record<string, number>; people: Record<string, RzPerson>; last?: number;
};
export const EMPTY_RZ: RzState = { tasks: [], checks: [], faults: [], notices: [], reports: [], drills: [], plans: {}, people: {} };
export const isRz = (x: unknown): boolean => {
  const r = x as RzState | null;
  return !!r && typeof r === "object" && [r.tasks, r.checks, r.faults, r.notices, r.reports, r.drills].every(Array.isArray) && !!r.plans && !!r.people;
};
export type RzPhotos = Record<string, string>;
export type RzMan = { id: string; name: string; role: string; contract: string; perf: number; duty: boolean; present: boolean; tech?: boolean };
export type RzRec = { day: number; revenue: number; customers: number; costs: number; wages: number; purchases: number; extra: number; income: number; writeOffs: number; hours: number };
export type RzHint = { area: string; item: number; text: string };
export type RzCtx = {
  day: number; hour: number; absHour: number; clock: string; me: string; store: string;
  people: RzMan[]; dateOf: (d: number) => string; money: (n: number) => string;
  monthOf: (d: number) => number; firstDayOf: (m: number) => number; lastDayOf: (m: number) => number; monthName: (m: number) => string;
  weekday: (d: number) => number; closed: (d: number) => boolean; weight: (d: number) => number;
  recs: RzRec[]; // uzavřené dny + dnešek (průběžně)
  losses: { day: number; value: number; reason: string; own: boolean }[];
  hints: RzHint[]; // co hra právě vidí špatně (kontroly z toho vycházejí)
  issues: { text: string; tone: "bad" | "warn"; go?: string }[];
  closings: { day: number; by: string; open: string[]; expected: number; handed: number; stored: number }[]; safe: number; // večerní uzávěrky a hotovost v trezoru
  planned: number; // kolik lidí má být teď na směně
  staffRows: { name: string; role: string; contract: string; hours: number; perf: number; status: string }[];
  print: (title: string, sub: string, bodyHtml: string) => void;
  go: (page: string) => void; notice: (t: string) => void; event: (icon: string, tone: "green" | "gold" | "red", title: string, text: string) => void;
};
export type RzSet = (fn: (s: RzState) => RzState) => void;

/* ---------- Drobné pomocné ---------- */
const uid = () => crypto.randomUUID();
const at = (c: { day: number; clock: string; dateOf: (d: number) => string }) => `${c.dateOf(c.day)} ${c.clock}`;
const nameOf = (c: RzCtx, id: string) => (id === c.me ? "Matyáš Tibitanzl" : c.people.find((p) => p.id === id)?.name ?? (id ? "Bývalý zaměstnanec" : "Nepřiřazeno"));
const esc = (s: string | number) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pl = (n: number, a: string, b: string, c: string) => `${n} ${n === 1 ? a : n >= 2 && n <= 4 ? b : c}`;
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const pct = (n: number) => `${Math.round(n)} %`;
// Fotka se před uložením zmenší, ať nezabírá místo v databázi.
const shrink = (file: File, max: number, square = false): Promise<string> => new Promise((ok, bad) => {
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    const side = Math.min(img.width, img.height), sw = square ? side : img.width, sh = square ? side : img.height;
    const k = Math.min(1, max / Math.max(sw, sh)), cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(sw * k)); cv.height = Math.max(1, Math.round(sh * k));
    const g = cv.getContext("2d");
    if (!g) return bad(new Error("canvas"));
    g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, cv.width, cv.height);
    ok(cv.toDataURL("image/jpeg", 0.7));
  };
  img.onerror = () => { URL.revokeObjectURL(url); bad(new Error("img")); };
  img.src = url;
});

/* ---------- Vzhled ---------- */
export const RZ_CSS = `
.rz { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; margin-top: 16px; font-size: 13px; color: #344054; }
.rz .panel { margin: 0; }
.rz-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.rz-bar .sp { flex: 1; }
.rz input:not([type=checkbox]):not([type=file]), .rz select, .rz textarea, .rz-modal input:not([type=checkbox]):not([type=file]), .rz-modal select, .rz-modal textarea { border: 1px solid #d0d5dd; border-radius: 8px; padding: 8px 10px; font: inherit; font-size: 13px; font-weight: 400; background: #fff; color: #17202b; max-width: 100%; box-sizing: border-box; }
.rz textarea, .rz-modal textarea { width: 100%; min-height: 74px; resize: vertical; }
.rz :is(input,select,textarea,button):focus-visible, .rz-modal :is(input,select,textarea,button):focus-visible { outline: 2px solid #0050aa; outline-offset: 1px; }
.rz-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
.rz-form label { display: grid; gap: 4px; font-size: 12px; font-weight: 600; color: #475467; align-content: start; }
.rz-form label > :is(input:not([type=checkbox]), select, textarea) { width: 100%; min-width: 0; }
.rz-form .w { grid-column: 1 / -1; }
.rz-list { display: grid; gap: 8px; }
.rz-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; width: 100%; text-align: left; font: inherit; color: inherit; border: 1px solid #e4e7ec; border-radius: 9px; background: #fff; padding: 11px 13px; transition: border-color .15s, box-shadow .15s; }
button.rz-row { cursor: pointer; }
button.rz-row:hover { border-color: #b2ccff; box-shadow: 0 2px 8px rgba(16,24,40,.06); }
.rz-row strong { color: #101828; font-size: 13.5px; }
.rz-row small { display: block; color: #667085; font-size: 12px; margin-top: 2px; }
.rz-tags { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.rz-tag { display: inline-block; font-size: 11px; font-weight: 700; border-radius: 20px; padding: 2px 9px; white-space: nowrap; }
.rz-board { display: grid; grid-template-columns: repeat(4, minmax(220px, 1fr)); gap: 10px; overflow-x: auto; padding-bottom: 4px; }
.rz-col { background: #f8fafc; border: 1px solid #eaecf0; border-radius: 12px; padding: 10px; display: grid; gap: 8px; align-content: start; min-height: 120px; }
.rz-col h4 { margin: 0; font-size: 12px; color: #475467; display: flex; justify-content: space-between; }
.rz-col .rz-row { grid-template-columns: 1fr; }
.rz-col .rz-tags { justify-content: flex-start; }
.rz-prog { height: 5px; border-radius: 4px; background: #e4e7ec; overflow: hidden; margin-top: 7px; }
.rz-prog i { display: block; height: 100%; background: #0050aa; transition: width .3s; }
.rz-areas { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 10px; }
.rz-empty { padding: 22px 12px; text-align: center; color: #667085; border: 1px dashed #d0d5dd; border-radius: 12px; }
.rz-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.rz-kpi { border: 1px solid #e4e7ec; border-radius: 10px; background: #fff; padding: 13px 15px; }
.rz-kpi > span { font-size: 12px; color: #667085; font-weight: 600; }
.rz-kpi > b { display: block; font-size: 22px; color: #101828; margin: 3px 0 2px; letter-spacing: -.01em; }
.rz-kpi > small { color: #667085; font-size: 12px; display: block; }
.rz-up { color: #067647; font-weight: 700; } .rz-down { color: #b42318; font-weight: 700; }
.rz-tw { overflow-x: auto; } .rz-tw table { width: 100%; border-collapse: collapse; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.rz-tw th { text-align: right; font-size: 11px; color: #667085; padding: 7px 9px; border-bottom: 1px solid #d0d5dd; white-space: nowrap; }
.rz-tw td { text-align: right; padding: 7px 9px; border-bottom: 1px solid #f0f2f5; white-space: nowrap; }
.rz-tw th:first-child, .rz-tw td:first-child { text-align: left; } .rz-tw.l td, .rz-tw.l th { text-align: left; white-space: normal; }
.rz-chart { position: relative; } .rz-chart svg { display: block; width: 100%; height: auto; }
.rz-leg { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: #475467; margin-bottom: 4px; }
.rz-leg i { display: inline-block; width: 12px; height: 10px; border-radius: 3px; background: #0050aa; margin-right: 6px; } .rz-leg i.ln { height: 0; border-radius: 0; background: none; border-top: 2px solid #475467; vertical-align: middle; width: 16px; }
.rz-tip { position: absolute; top: 0; pointer-events: none; background: #101828; color: #fff; border-radius: 8px; padding: 7px 10px; font-size: 12px; line-height: 1.5; white-space: nowrap; transform: translateX(-50%); z-index: 2; }
.rz-item { display: flex; gap: 10px; align-items: center; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #f0f2f5; }
.rz-seg { display: inline-flex; border: 1px solid #d0d5dd; border-radius: 8px; overflow: hidden; flex-shrink: 0; }
.rz-seg button { border: 0; background: #fff; padding: 7px 11px; font: inherit; font-size: 12px; font-weight: 600; color: #475467; cursor: pointer; }
.rz-seg button + button { border-left: 1px solid #d0d5dd; } .rz-seg .ok { background: #dcfae6; color: #067647; } .rz-seg .no { background: #fee4e2; color: #b42318; } .rz-seg .on { background: #eff4ff; color: #003e85; }
.rz-ph { display: flex; flex-wrap: wrap; gap: 8px; } .rz-ph img { width: 92px; height: 92px; object-fit: cover; border-radius: 10px; border: 1px solid #e4e7ec; display: block; }
.rz-log { border-left: 2px solid #e4e7ec; margin-left: 5px; padding-left: 13px; display: grid; gap: 7px; font-size: 12.5px; } .rz-log small { color: #667085; }
.rz-hint { background: #fffaeb; border: 1px solid #fedf89; border-radius: 10px; padding: 9px 12px; color: #7a2e0e; font-size: 12.5px; }
.rz-sim { background: #f9f5ff; border: 1.5px dashed #9e77ed; border-radius: 12px; padding: 11px 14px; color: #53389e; font-size: 13px; }
.rz-ov { position: fixed; inset: 0; background: rgba(16,24,40,.5); display: grid; place-items: center; padding: 14px; z-index: 900; animation: rzin .16s ease-out; }
.rz-modal { background: #fff; border-radius: 16px; width: min(720px, 100%); max-height: 92vh; overflow: auto; padding: 18px 20px; display: grid; gap: 14px; font-size: 13px; color: #344054; font-family: inherit; }
.rz-modal h2 { margin: 0; font-size: 18px; color: #101828; } .rz-modal h3, .rz h3 { margin: 0; font-size: 13.5px; color: #101828; }
.rz-dark { filter: invert(.9) hue-rotate(180deg); }
.rz-ov.out { opacity: 0; transition: opacity .13s; }
.rz-x { width: 34px; height: 34px; border: 0; border-radius: 8px; background: none; font-size: 21px; color: #626f7e; cursor: pointer; } .rz-x:hover { background: #f2f4f6; }
.rz-modal { font-family: "IBM Plex Sans", "Segoe UI", system-ui, sans-serif; }
.rz-modal :is(.start-button, .skip-button, .dismiss-button, .text-button) { min-height: 36px; padding: 7px 14px; border-radius: 7px; border: 1px solid #c9d1da; background: #fff; color: #17202b; font: inherit; font-weight: 500; cursor: pointer; } .rz-modal .start-button { background: #0050aa; border-color: #0050aa; color: #fff; } .rz-modal .start-button:hover { background: #003e85; } .rz-modal .dismiss-button { color: #c8102e; border-color: #e6a9b4; } .rz-modal button:disabled { opacity: .5; cursor: not-allowed; }
@keyframes rzin { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .rz-ov { animation: none; } }
.rz-prof { display: flex; flex-wrap: wrap; gap: 14px; align-items: center; } .rz-pic { width: 108px; height: 108px; border-radius: 14px; background: #e4ebf3; color: #003e85; display: grid; place-items: center; font-size: 32px; font-weight: 600; overflow: hidden; flex-shrink: 0; } .rz-pic img { width: 100%; height: 100%; object-fit: cover; }
.rz-up-btn { display: inline-block; cursor: pointer; color: #003e85; font-weight: 600; font-size: 12px; } .rz-up-btn input { position: absolute; width: 1px; height: 1px; opacity: 0; } .rz-up-btn:focus-within { outline: 2px solid #0050aa; border-radius: 6px; }
@media (min-width: 1000px) { .rz-kpis { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (max-width: 640px) { .rz-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } .rz-kpi > b { font-size: 18px; } .rz-chart { overflow-x: auto; } .rz-chart svg { min-width: 600px; } .rz-row { grid-template-columns: 1fr; } .rz-tags { justify-content: flex-start; } .rz-item { flex-wrap: wrap; } .rz-board { grid-template-columns: 1fr; } .rz-col { min-height: 0; } }
`;
const TONES: Record<string, [string, string]> = {
  "Nízká": ["#f2f4f7", "#475467"], "Normální": ["#eff4ff", "#003e85"], "Vysoká": ["#fef0c7", "#93370d"], "Urgentní": ["#fee4e2", "#b42318"],
  "Nový": ["#f2f4f7", "#344054"], "Nahlášeno": ["#fee4e2", "#b42318"], "Probíhá": ["#eff4ff", "#003e85"], "V řešení": ["#eff4ff", "#003e85"], "Řeší se": ["#eff4ff", "#003e85"], "Otevřená": ["#fef0c7", "#93370d"],
  "Čeká na kontrolu": ["#fef0c7", "#93370d"], "Dokončeno": ["#dcfae6", "#067647"], "Vyřešeno": ["#dcfae6", "#067647"], "Uzavřená": ["#dcfae6", "#067647"], "Hotový": ["#dcfae6", "#067647"], "Koncept": ["#f2f4f7", "#475467"],
  "Běžná": ["#f2f4f7", "#475467"], "Důležitá": ["#fef0c7", "#93370d"], "Kritická": ["#fee4e2", "#b42318"],
};
function Tag({ t, k }: { t: string; k?: string }) {
  const [bg, fg] = TONES[k ?? t] ?? ["#f2f4f7", "#475467"];
  return <span className="rz-tag" style={{ background: bg, color: fg }}>{t}</span>;
}
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const [out, setOut] = useState(false);
  if (typeof document === "undefined") return null;
  const dark = !!document.querySelector(".sms-dark");
  const close = () => { setOut(true); window.setTimeout(onClose, 130); };
  return createPortal(
    <div className={`rz-ov${dark ? " rz-dark" : ""}${out ? " out" : ""}`} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <div className="rz-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="rz-bar"><h2>{title}</h2><span className="sp" /><button className="rz-x" autoFocus onClick={close} aria-label="Zavřít">×</button></div>
        {children}
      </div>
    </div>, document.body);
}
function Panel({ title, sub, right, children }: { title: string; sub?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return <div className="panel subpage-panel"><div className="panel-heading"><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>{right}</div>{children}</div>;
}
const LogList = ({ log }: { log: Log[] }) => <div className="rz-log">{[...log].reverse().map((l, i) => <div key={i}><small>{l.at}</small><br />{l.text}</div>)}</div>;
function WhoSelect({ c, value, onChange, empty }: { c: RzCtx; value: string; onChange: (id: string) => void; empty?: string }) {
  const opt = (p: RzMan) => <option key={p.id} value={p.id}>{p.name}{p.role ? ` · ${p.role}` : ""}{p.present ? "" : " (nepřítomný)"}</option>;
  const rest = c.people.filter((p) => p.id !== c.me);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {empty != null && <option value="">{empty}</option>}
      <option value={c.me}>Já (Matyáš Tibitanzl)</option>
      <optgroup label="Teď na směně">{rest.filter((p) => p.duty).map(opt)}</optgroup>
      <optgroup label="Ostatní">{rest.filter((p) => !p.duty).map(opt)}</optgroup>
    </select>
  );
}
function DaySelect({ c, value, onChange }: { c: RzCtx; value: number; onChange: (d: number) => void }) {
  const from = Math.min(value, c.day);
  return <select value={value} onChange={(e) => onChange(Number(e.target.value))}>{Array.from({ length: c.day + 30 - from + 1 }, (_, i) => from + i).map((d) => <option key={d} value={d}>{d === c.day ? "dnes" : d === c.day + 1 ? "zítra" : c.dateOf(d)}</option>)}</select>;
}

/* ---------- Kontroly: oblasti a seznamy ---------- */
export const RZ_AREAS: { name: string; icon: string; items: string[] }[] = [
  { name: "Pekárna", icon: "◐", items: ["Regály s pečivem jsou plné, bez prázdných míst", "Podlaha a boxy bez drobků, kleště na místě", "Pec funguje a je čistá", "Není v prodeji staré pečivo", "Cenovky a alergeny sedí"] },
  { name: "Čerstvé zboží", icon: "❦", items: ["V regálu není nic po datu spotřeby", "Zboží s blížícím se datem je zlevněné", "Zboží je zválcované (starší vpředu)", "Regály s čerstvým zbožím jsou doplněné", "Obaly jsou nepoškozené"] },
  { name: "Ovoce a zelenina", icon: "✿", items: ["Není vidět nahnilé ani plesnivé zboží", "Bedny jsou plné a srovnané", "Váha funguje", "Cenovky a země původu sedí", "Podlaha kolem je čistá a suchá"] },
  { name: "Chlazené zboží", icon: "❄", items: ["Chladicí regály fungují", "Teploty jsou dnes zapsané", "Regály MOPRO a maso jsou doplněné", "Kilcka je uklizená, palety nestojí v uličce", "Dvířka a těsnění jsou v pořádku"] },
  { name: "Mrazicí boxy", icon: "✱", items: ["Mrazáky fungují", "Boxy nejsou namrzlé", "Mražené zboží je doplněné", "Zboží nepřesahuje čáru naplnění", "Skla jsou čistá"] },
  { name: "Hygiena", icon: "✚", items: ["Umyvadla mají mýdlo a ručníky", "Lidé mají čisté oblečení a jmenovku", "Pracovní plochy jsou vydezinfikované", "Odpad je vynesený", "Sanitační záznam je vyplněný"] },
  { name: "Čistota prodejny", icon: "✧", items: ["Podlaha je čistá", "Vestibul a rohož jsou uklizené", "Výkup lahví je čistý, vak není plný", "Uličky jsou průchozí", "Vozíky a košíky jsou srovnané"] },
  { name: "Sklad", icon: "▣", items: ["Palety jsou rozvezené", "Regál aptzasu sedí se systémem", "Únikové cesty jsou volné", "Paleťáky jsou v pořádku a na místě", "Karton je slisovaný"] },
  { name: "Pokladny", icon: "₭", items: ["Otevřených pokladen je dost", "Všechny pokladny fungují", "Samoobslužné pokladny mají obsluhu", "Pásy a okolí jsou čisté", "Zboží u pokladen je doplněné"] },
  { name: "Zázemí zaměstnanců", icon: "⌂", items: ["Kuchyňka je uklizená", "Šatny a skříňky jsou zamčené", "Rozpis směn visí na nástěnce", "Lékárnička je kompletní", "Toalety jsou čisté a doplněné"] },
];
const CHECK_EVERY = 7; // po kolika dnech je kontrola po termínu
const lastCheck = (s: RzState, area: string) => s.checks.filter((x) => x.area === area).sort((a, b) => b.day - a.day || (b.time > a.time ? 1 : -1))[0];
const scoreOf = (items: CheckItem[]) => { const n = items.filter((x) => x.ok != null); return n.length ? Math.round((n.filter((x) => x.ok).length / n.length) * 100) : 0; };
const gradeOf = (score: number): [string, string] => (score >= 90 ? ["Výborné", "Dokončeno"] : score >= 75 ? ["Dobré", "Normální"] : score >= 50 ? ["S nedostatky", "Vysoká"] : ["Nevyhovující", "Urgentní"]);

/* ---------- Závady ---------- */
export const FAULT_TYPES: { t: string; place: string; cost: number }[] = [
  { t: "Porucha pokladny", place: "Pokladny", cost: 1800 }, { t: "Porucha tiskárny cenovek", place: "Kancelář", cost: 900 },
  { t: "Nefunkční chladicí zařízení", place: "Chlazené zboží", cost: 4500 }, { t: "Porucha osvětlení", place: "Prodejní plocha", cost: 1200 },
  { t: "Problém se skenerem", place: "Pokladny", cost: 700 }, { t: "Porucha pekárenského zařízení", place: "Pekárna", cost: 3800 },
  { t: "Porucha dveří", place: "Vestibul", cost: 2500 }, { t: "Jiná závada", place: "Prodejna", cost: 1500 },
];
const PLACES = ["Prodejní plocha", "Pokladny", "Pekárna", "Chlazené zboží", "Mrazicí boxy", "Ovoce a zelenina", "Sklad", "Rampa", "Vestibul", "Kancelář", "Zázemí", "Prodejna"];
const KIND_TYPE: Record<string, number> = { kasa: 0, "tiskárna": 1, "chlazení": 2, "mrazák": 2, pec: 5, "dveře": 6, "váha": 7 };
export type RzEquip = { id: string; name: string; kind: string; broken: boolean; fault?: string; fixAt?: number; fixBy?: string };
// Poruchy vybavení ze hry se do evidence propisují samy (nahlášení, kdo opravuje, vyřešení).
export function rzSyncFaults(s: RzState, eq: RzEquip[], c: { day: number; clock: string; dateOf: (d: number) => string }, by: string): RzState {
  let ch = false;
  const stamp = at(c);
  let list = s.faults.map((f) => {
    if (!f.equip || f.state === "Vyřešeno") return f;
    const e = eq.find((x) => x.id === f.equip);
    if (!e || !e.broken) { ch = true; return { ...f, state: "Vyřešeno" as const, closed: c.day, log: [...f.log, { at: stamp, text: "Zařízení zase funguje, závada vyřešena" }] }; }
    if (e.fixBy && f.state === "Nahlášeno") { ch = true; return { ...f, state: "V řešení" as const, log: [...f.log, { at: stamp, text: e.fixBy === "Servis" ? "Objednán servis" : `Opravuje ${e.fixBy}` }] }; }
    return f;
  });
  eq.filter((e) => e.broken && !list.some((f) => f.equip === e.id && f.state !== "Vyřešeno")).forEach((e) => {
    ch = true;
    const ty = FAULT_TYPES[KIND_TYPE[e.kind] ?? 7];
    list = [{ id: uid(), title: e.name, text: e.fault ?? "nefunguje", type: ty.t, place: e.kind === "mrazák" ? "Mrazicí boxy" : e.kind === "váha" ? "Ovoce a zelenina" : ty.place, prio: (["kasa", "chlazení", "mrazák", "pec"].includes(e.kind) ? "Vysoká" : "Normální") as RzPrio,
      day: c.day, time: c.clock, by, who: "", state: (e.fixBy ? "V řešení" : "Nahlášeno") as RzFaultState, equip: e.id, done: 0,
      log: [{ at: stamp, text: `Nahlášeno: ${e.fault ?? "nefunguje"}` }, ...(e.fixBy ? [{ at: stamp, text: e.fixBy === "Servis" ? "Objednán servis" : `Opravuje ${e.fixBy}` }] : [])] }, ...list];
  });
  return ch ? { ...s, faults: list.slice(0, 200) } : s;
}

/* ---------- Hodinový krok: lidé na směně pracují na úkolech, opravují a čtou oznámení ---------- */
export type RzTick = { from: number; to: number; me: string; dateOf: (d: number) => string; workedAt: (t: number) => Set<string>; perf: (id: string) => number; tech: (id: string) => boolean; nameOf: (id: string) => string; hints: RzHint[] };
export function rzTick(s0: RzState, k: RzTick): { s: RzState; done: { who: string; text: string }[]; news: string[] } {
  const done: { who: string; text: string }[] = [], news: string[] = [];
  let s = s0;
  for (let t = Math.max(k.from, k.to - 72) + 1; t <= k.to; t++) {
    const crew = k.workedAt(t), h = t % 24, d = Math.floor((t - 1) / 24) + 1;
    const stamp = `${k.dateOf(d)} ${String(h).padStart(2, "0")}:00`;
    const busy = new Set<string>();
    const newChecks: RzCheck[] = [];
    // Nejdřív závady, pak úkoly podle priority a termínu. Každý dělá za hodinu na jedné věci.
    const faults = s.faults.map((f) => {
      if (f.equip || f.state === "Vyřešeno" || f.state === "Čeká na kontrolu") return f;
      if (f.service != null) {
        if (t < f.service) return f;
        news.push(`Servis opravil: ${f.title}`);
        return { ...f, state: "Čeká na kontrolu" as const, service: undefined, log: [...f.log, { at: stamp, text: "Servis hotový, čeká na tvoji kontrolu" }] };
      }
      if (!f.who || f.who === k.me || !crew.has(f.who) || busy.has(f.who)) return f;
      busy.add(f.who);
      if (f.done < 1) return { ...f, done: f.done + 1, state: "V řešení" as const, log: [...f.log, { at: stamp, text: `${k.nameOf(f.who)} začal(a) opravovat` }] };
      if (k.tech(f.who) || Math.random() < 0.3 + k.perf(f.who) / 250) {
        done.push({ who: f.who, text: `Opravil(a): ${f.title}` });
        return { ...f, done: f.done + 1, state: "Čeká na kontrolu" as const, log: [...f.log, { at: stamp, text: `${k.nameOf(f.who)} opravil(a), čeká na tvoji kontrolu` }] };
      }
      news.push(`${k.nameOf(f.who)} si se závadou neporadil(a): ${f.title}`);
      return { ...f, done: 0, who: "", state: "Nahlášeno" as const, log: [...f.log, { at: stamp, text: `${k.nameOf(f.who)} si s tím neporadil(a), chce to technika nebo servis` }] };
    });
    const order = s.tasks.filter((x) => (x.state === "Nový" || x.state === "Probíhá") && x.who && x.who !== k.me)
      .sort((a, b) => PRIO_RANK[a.prio] - PRIO_RANK[b.prio] || a.due - b.due);
    const patch = new Map<string, RzTask>();
    order.forEach((x) => {
      if (!crew.has(x.who) || busy.has(x.who)) return;
      busy.add(x.who);
      const n = x.done + 1, log = x.state === "Nový" ? [...x.log, { at: stamp, text: `${k.nameOf(x.who)} začal(a) pracovat` }] : x.log;
      if (n < x.est) { patch.set(x.id, { ...x, done: n, state: "Probíhá", log }); return; }
      const poor = !x.area && Math.random() > 0.35 + k.perf(x.who) / 130;
      if (x.area) {
        const area = RZ_AREAS.find((a) => a.name === x.area);
        const items = (area?.items ?? []).map((q, i) => ({ t: q, ok: !k.hints.some((y) => y.area === x.area && y.item === i && Math.random() < 0.4 + k.perf(x.who) / 160) }));
        newChecks.push({ id: uid(), area: x.area, day: d, time: `${String(h).padStart(2, "0")}:00`, who: x.who, items, note: "", photos: [], score: scoreOf(items) });
      }
      patch.set(x.id, { ...x, done: n, state: "Čeká na kontrolu", poor, log: [...log, { at: stamp, text: `${k.nameOf(x.who)} hlásí hotovo` }] });
      done.push({ who: x.who, text: `Splnil(a) úkol: ${x.title}` });
    });
    const notices = s.notices.map((n) => {
      if (n.archived) return n;
      const read = { ...n.read };
      n.to.forEach((id) => {
        if (read[id]) return;
        const p = crew.has(id) ? (n.level === "Běžná" ? 0.6 : 0.9) : h >= 8 && h <= 21 ? (n.nudged ? 0.35 : 0.06) : 0;
        if (Math.random() < p) read[id] = stamp;
      });
      return Object.keys(read).length === Object.keys(n.read).length ? n : { ...n, read };
    });
    s = { ...s, faults, notices, tasks: patch.size ? s.tasks.map((x) => patch.get(x.id) ?? x) : s.tasks, checks: newChecks.length ? [...newChecks, ...s.checks].slice(0, 150) : s.checks };
  }
  return { s: { ...s, last: k.to }, done, news };
}

/* ---------- Úkoly ---------- */
export const newTask = (c: { day: number; clock: string; dateOf: (d: number) => string }, x: Partial<RzTask> & { title: string }): RzTask => ({
  id: uid(), text: "", cat: "Zboží", prio: "Normální", who: "", due: c.day + 1, est: 1, done: 0, state: "Nový", created: c.day, ...x, log: x.log ?? [{ at: at(c), text: "Úkol vytvořen" }],
});
function TaskForm({ c, init, onSave, onClose }: { c: RzCtx; init?: Partial<RzTask>; onSave: (t: RzTask) => void; onClose: () => void }) {
  const [f, setF] = useState({ title: init?.title ?? "", text: init?.text ?? "", cat: init?.cat ?? "Zboží", prio: init?.prio ?? ("Normální" as RzPrio), who: init?.who ?? "", due: init?.due ?? c.day + 1, est: init?.est ?? 1 });
  return (
    <Modal title={init?.id ? "Upravit úkol" : "Nový úkol"} onClose={onClose}>
      <form className="rz-form" onSubmit={(e) => {
        e.preventDefault();
        if (!f.title.trim()) return;
        const title = f.title.trim();
        if (!init?.id) return onSave(newTask(c, { ...f, title, area: init?.area }));
        const old = init as RzTask, ch: string[] = [];
        if (old.title !== title || old.text !== f.text) ch.push("zadání");
        if (old.who !== f.who) ch.push(`přiděleno: ${nameOf(c, f.who)}`);
        if (old.prio !== f.prio) ch.push(`priorita ${f.prio}`);
        if (old.due !== f.due) ch.push(`termín ${c.dateOf(f.due)}`);
        if (old.cat !== f.cat) ch.push(`kategorie ${f.cat}`);
        if (old.est !== f.est) ch.push(`rozsah ${f.est} h`);
        onSave({ ...old, ...f, title, ...(old.who !== f.who ? { done: 0, state: "Nový" as const } : {}), log: ch.length ? [...old.log, { at: at(c), text: `Změna: ${ch.join(", ")}` }] : old.log });
      }}>
        <label className="w">Název úkolu<input required value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="např. Přerovnat regál s nápoji" /></label>
        <label className="w">Popis<textarea value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder="Co přesně udělat a jak to má vypadat" /></label>
        <label>Přidělit<WhoSelect c={c} value={f.who} onChange={(who) => setF({ ...f, who })} empty="Zatím nikomu" /></label>
        <label>Priorita<select value={f.prio} onChange={(e) => setF({ ...f, prio: e.target.value as RzPrio })}>{RZ_PRIOS.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Termín<DaySelect c={c} value={f.due} onChange={(due) => setF({ ...f, due })} /></label>
        <label>Kategorie<select value={f.cat} onChange={(e) => setF({ ...f, cat: e.target.value })}>{TASK_CATS.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Kolik práce<select value={f.est} onChange={(e) => setF({ ...f, est: Number(e.target.value) })}>{[1, 2, 4, 8].map((n) => <option key={n} value={n}>asi {n} h</option>)}</select></label>
        <div className="w rz-bar"><button className="start-button" type="submit">{init?.id ? "Uložit změny" : "Vytvořit úkol"}</button></div>
      </form>
    </Modal>
  );
}
function TasksPage({ c, st, set, onPraise, newFor, onNewUsed }: { c: RzCtx; st: RzState; set: RzSet; onPraise: (who: string, title: string) => void; newFor?: string; onNewUsed: () => void }) {
  const [form, setFormRaw] = useState<Partial<RzTask> | null>(newFor ? { who: newFor } : null); // z profilu zaměstnance rovnou nový úkol pro něj
  const setForm = (v: Partial<RzTask> | null) => { setFormRaw(v); if (!v) onNewUsed(); };
  const [openId, setOpenId] = useState<string | null>(null);
  const [q, setQ] = useState(""), [who, setWho] = useState(""), [prio, setPrio] = useState(""), [cat, setCat] = useState("");
  const open = st.tasks.find((x) => x.id === openId);
  const upd = (id: string, p: Partial<RzTask>, text: string) => set((s) => ({ ...s, tasks: s.tasks.map((x) => (x.id === id ? { ...x, ...p, log: [...x.log, { at: at(c), text }] } : x)) }));
  const list = st.tasks.filter((x) => (!q || norm(`${x.title} ${x.text} ${nameOf(c, x.who)}`).includes(norm(q))) && (!who || x.who === who) && (!prio || x.prio === prio) && (!cat || x.cat === cat));
  const late = (x: RzTask) => x.state !== "Dokončeno" && x.due < c.day;
  const card = (x: RzTask) => (
    <button key={x.id} className="rz-row" onClick={() => setOpenId(x.id)}>
      <span><strong>{x.title}</strong><small>{nameOf(c, x.who)} · {x.state === "Dokončeno" ? `hotovo ${c.dateOf(x.closed ?? x.due)}` : `do ${c.dateOf(x.due)}`}</small>
        {x.state === "Probíhá" && <span className="rz-prog" style={{ display: "block" }}><i style={{ width: pct(Math.min(100, (x.done / x.est) * 100)) }} /></span>}</span>
      <span className="rz-tags">{late(x) && <Tag t="Po termínu" k="Urgentní" />}<Tag t={x.prio} /><Tag t={x.cat} k="Nízká" /></span>
    </button>
  );
  return (
    <div className="rz">
      <Panel title="Manažerské úkoly" sub="Komu úkol dáš, ten ho na směně opravdu udělá. Hotové věci ti přijdou ke kontrole a uzavřeš je ty." right={<button className="start-button" onClick={() => setForm({})}>＋ Nový úkol</button>}>
        <div className="rz-bar" style={{ marginBottom: 12 }}>
          <input style={{ flex: "1 1 180px" }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hledat úkol nebo člověka…" aria-label="Hledat úkol" />
          <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Filtr podle člověka"><option value="">Všichni lidé</option>{[...new Set(st.tasks.map((x) => x.who).filter(Boolean))].map((id) => <option key={id} value={id}>{nameOf(c, id)}</option>)}</select>
          <select value={prio} onChange={(e) => setPrio(e.target.value)} aria-label="Filtr podle priority"><option value="">Všechny priority</option>{RZ_PRIOS.map((x) => <option key={x}>{x}</option>)}</select>
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Filtr podle kategorie"><option value="">Všechny kategorie</option>{TASK_CATS.map((x) => <option key={x}>{x}</option>)}</select>
        </div>
        {!st.tasks.length ? <div className="rz-empty">Zatím žádné úkoly. Vytvoř první a přiděl ho někomu ze směny.</div> : (
          <div className="rz-board">{TASK_STATES.map((k) => {
            const l = list.filter((x) => x.state === k).sort((a, b) => (k === "Dokončeno" ? (b.closed ?? 0) - (a.closed ?? 0) : PRIO_RANK[a.prio] - PRIO_RANK[b.prio] || a.due - b.due));
            return <div key={k} className="rz-col"><h4><span>{k}</span><span>{l.length}</span></h4>{(k === "Dokončeno" ? l.slice(0, 12) : l).map(card)}</div>;
          })}</div>
        )}
      </Panel>
      {open && (
        <Modal title={open.title} onClose={() => setOpenId(null)}>
          <div className="rz-bar"><Tag t={open.state} /><Tag t={open.prio} /><Tag t={open.cat} k="Nízká" />{late(open) && <Tag t="Po termínu" k="Urgentní" />}</div>
          {open.text && <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{open.text}</p>}
          <div>Dělá: <b>{nameOf(c, open.who)}</b> · termín <b>{c.dateOf(open.due)}</b> · práce asi {open.est} h{open.done > 0 ? `, hotovo ${Math.min(open.done, open.est)} h` : ""}</div>
          {!open.who && open.state !== "Dokončeno" && <div className="rz-hint">Úkol nikomu nepatří, takže na něm nikdo nepracuje. Přiděl ho v úpravě.</div>}
          {open.state === "Čeká na kontrolu" && <div className="rz-hint">{open.area ? "Kontrola je zapsaná v Kontrolách prodejny." : open.poor ? "Při kontrole jsi našel nedodělky – práce je odbytá." : "Při kontrole vypadá práce v pořádku."}</div>}
          <div className="rz-bar">
            {open.state === "Čeká na kontrolu" && <>
              <button className="start-button" onClick={() => { upd(open.id, { state: "Dokončeno", closed: c.day }, "Manažer potvrdil dokončení"); if (open.who && open.who !== c.me && !open.poor) onPraise(open.who, open.title); setOpenId(null); }}>✓ Potvrdit dokončení</button>
              <button className="skip-button" onClick={() => upd(open.id, { state: "Probíhá", done: Math.max(0, open.est - 1), poor: undefined }, "Vráceno k dodělání")}>↶ Vrátit k dodělání</button></>}
            {open.who === c.me && open.state === "Nový" && <button className="start-button" onClick={() => upd(open.id, { state: "Probíhá" }, "Začal jsem pracovat")}>Začít</button>}
            {open.who === c.me && open.state === "Probíhá" && <button className="start-button" onClick={() => upd(open.id, { state: "Dokončeno", closed: c.day, done: open.est }, "Dokončeno manažerem")}>✓ Hotovo</button>}
            {open.state === "Dokončeno" ? <button className="skip-button" onClick={() => upd(open.id, { state: "Nový", done: 0, closed: undefined, poor: undefined }, "Úkol znovu otevřen")}>Znovu otevřít</button>
              : <button className="skip-button" onClick={() => { setForm(open); setOpenId(null); }}>Upravit</button>}
            <span className="sp" />
            <button className="dismiss-button" onClick={async () => { if (await askConfirm("Smazat úkol i s historií?")) { set((s) => ({ ...s, tasks: s.tasks.filter((x) => x.id !== open.id) })); setOpenId(null); } }}>Smazat</button>
          </div>
          <h3>Historie změn</h3><LogList log={open.log} />
        </Modal>
      )}
      {form && <TaskForm c={c} init={form} onClose={() => setForm(null)} onSave={(t) => { set((s) => ({ ...s, tasks: form.id ? s.tasks.map((x) => (x.id === t.id ? t : x)) : [t, ...s.tasks].slice(0, 300) })); if (!form.id) c.event("☑", "gold", `Nový úkol: ${t.title}`, nameOf(c, t.who)); setForm(null); }} />}
    </div>
  );
}

/* ---------- Kontroly prodejny ---------- */
function ChecksPage({ c, st, set, photos, setPhotos }: { c: RzCtx; st: RzState; set: RzSet; photos: RzPhotos; setPhotos: (fn: (p: RzPhotos) => RzPhotos) => void }) {
  const [area, setArea] = useState<string | null>(null);
  const [items, setItems] = useState<CheckItem[]>([]), [note, setNote] = useState(""), [by, setBy] = useState(c.me), [pics, setPics] = useState<string[]>([]);
  const [mk, setMk] = useState(true), [fixer, setFixer] = useState(""), [openId, setOpenId] = useState<string | null>(null), [filter, setFilter] = useState("");
  const [send, setSend] = useState<string | null>(null), [sendTo, setSendTo] = useState("");
  const start = (a: string) => { setArea(a); setItems(RZ_AREAS.find((x) => x.name === a)!.items.map((t) => ({ t, ok: null }))); setNote(""); setBy(c.me); setPics([]); setMk(true); setFixer(""); };
  const hints = c.hints.filter((h) => h.area === area);
  const left = items.filter((x) => x.ok == null).length, bad = items.filter((x) => x.ok === false);
  const save = () => {
    if (!area || left) return;
    const ids = pics.map(() => `k:${uid()}`), score = scoreOf(items);
    const rec: RzCheck = { id: uid(), area, day: c.day, time: c.clock, who: by, items, note: note.trim(), photos: ids, score };
    const tasks = mk ? bad.map((x) => newTask(c, { title: `Napravit: ${x.t}`, text: `Nedostatek z kontroly „${area}“ ${c.dateOf(c.day)}: má platit „${x.t}“, teď to nesedí.`, cat: TASK_CATS.includes(area) ? area : "Kontrola", prio: "Vysoká", who: fixer, due: c.day + (c.hour >= 18 ? 1 : 0) })) : [];
    // Fotky se drží jen u posledních 20 kontrol s fotkou, ať databáze neroste.
    const keep = new Set([rec, ...st.checks].filter((x) => x.photos.length).slice(0, 20).flatMap((x) => x.photos));
    if (ids.length) setPhotos((p) => { const n: RzPhotos = {}; Object.entries(p).forEach(([k, v]) => { if (!k.startsWith("k:") || keep.has(k)) n[k] = v; }); ids.forEach((id, i) => { n[id] = pics[i]; }); return n; });
    set((s) => ({ ...s, checks: [rec, ...s.checks].slice(0, 150), tasks: [...tasks, ...s.tasks].slice(0, 300) }));
    c.event("☑", score >= 75 ? "green" : "red", `Kontrola: ${area}`, `${score} % · ${gradeOf(score)[0]}${tasks.length ? ` · ${pl(tasks.length, "úkol", "úkoly", "úkolů")} k nápravě` : ""}`);
    c.notice(`Kontrola „${area}“ uložena: ${score} %.${tasks.length ? ` Nedostatky jsou v Úkolech (${tasks.length}).` : ""}`);
    setArea(null);
  };
  const open = st.checks.find((x) => x.id === openId);
  const hist = st.checks.filter((x) => !filter || x.area === filter);
  return (
    <div className="rz">
      <Panel title="Vnitřní kontroly" sub={`Každou oblast projdi aspoň jednou za ${CHECK_EVERY} dní. Kontrolu uděláš sám, nebo ji zadáš někomu ze směny.`}>
        <div className="rz-areas">{RZ_AREAS.map((a) => {
          const l = lastCheck(st, a.name), old = !l || c.day - l.day >= CHECK_EVERY, sent = st.tasks.find((t) => t.area === a.name && (t.state === "Nový" || t.state === "Probíhá"));
          return (
            <div key={a.name} className="rz-kpi">
              <div className="rz-bar"><strong style={{ color: "#101828" }}>{a.icon} {a.name}</strong><span className="sp" />{l ? <Tag t={`${l.score} %`} k={gradeOf(l.score)[1]} /> : null}</div>
              <small style={{ margin: "6px 0 10px", color: old ? "#b54708" : undefined }}>{l ? `Naposledy ${c.dateOf(l.day)}${old ? " · po termínu" : ""}` : "Ještě nekontrolováno"}{sent ? ` · zadáno: ${nameOf(c, sent.who)}` : ""}</small>
              <div className="rz-bar"><button className="start-button" onClick={() => start(a.name)}>Zkontrolovat</button>{!sent && <button className="skip-button" onClick={() => { setSend(a.name); setSendTo(""); }}>Zadat</button>}</div>
            </div>);
        })}</div>
      </Panel>
      <Panel title="Historie kontrol" right={<select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtr oblasti"><option value="">Všechny oblasti</option>{RZ_AREAS.map((a) => <option key={a.name}>{a.name}</option>)}</select>}>
        {!hist.length ? <div className="rz-empty">Zatím žádná kontrola.</div> : <DataTable rows={hist} id={(x) => x.id} search="Hledat v kontrolách…" size={10} word="kontrol" sort={{ key: "d", desc: true }} onRow={(x) => setOpenId(x.id)} cols={[
          { key: "a", label: "Oblast", val: (x) => x.area, show: (x) => <strong>{x.area}</strong> }, { key: "d", label: "Čas kontroly", val: (x) => x.day * 10000 + Number(x.time.replace(":", "")), show: (x) => `${c.dateOf(x.day)} ${x.time}` },
          { key: "w", label: "Provedl(a)", val: (x) => nameOf(c, x.who) }, { key: "b", label: "Nedostatky", num: true, val: (x) => x.items.filter((i) => i.ok === false).length }, { key: "f", label: "Fotky", num: true, val: (x) => x.photos.length },
          { key: "s", label: "Výsledek", val: (x) => x.score, show: (x) => <Tag t={`${x.score} % · ${gradeOf(x.score)[0]}`} k={gradeOf(x.score)[1]} /> }]} />}
      </Panel>
      {area && (
        <Modal title={`Kontrola: ${area}`} onClose={() => setArea(null)}>
          {hints.length > 0 && <div className="rz-hint"><b>Co je teď na prodejně vidět:</b> {hints.map((h) => h.text).join(" · ")}</div>}
          <div>{items.map((x, i) => (
            <div key={x.t} className="rz-item"><span>{x.t}</span><span className="rz-seg">
              <button type="button" className={x.ok === true ? "ok" : ""} aria-pressed={x.ok === true} onClick={() => setItems((l) => l.map((y, j) => (j === i ? { ...y, ok: true } : y)))}>✓ Splněno</button>
              <button type="button" className={x.ok === false ? "no" : ""} aria-pressed={x.ok === false} onClick={() => setItems((l) => l.map((y, j) => (j === i ? { ...y, ok: false } : y)))}>✕ Nesplněno</button></span></div>))}</div>
          <div className="rz-form">
            <label>Kontrolu provedl<WhoSelect c={c} value={by} onChange={setBy} /></label>
            <label>Čas kontroly<input value={at(c)} readOnly /></label>
            <label className="w">Poznámka<textarea value={note} onChange={(e) => setNote(e.target.value)} /></label>
          </div>
          <div className="rz-ph">{pics.map((p, i) => <button key={i} type="button" title="Odebrat fotku" aria-label="Odebrat fotku" style={{ border: 0, padding: 0, background: "none", cursor: "pointer" }} onClick={() => setPics((l) => l.filter((_, j) => j !== i))}><img src={p} alt={`Fotka ${i + 1}`} /></button>)}</div>
          {pics.length < 3 && <label className="rz-up-btn">📷 Přidat fotku ({pics.length}/3)<input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) shrink(f, 720).then((u) => setPics((l) => [...l, u].slice(0, 3))).catch(() => c.notice("Fotku se nepodařilo načíst.")); }} /></label>}
          {bad.length > 0 && <div className="rz-bar"><label><input type="checkbox" checked={mk} onChange={(e) => setMk(e.target.checked)} /> Z nedostatků vytvořit úkoly ({bad.length})</label>{mk && <WhoSelect c={c} value={fixer} onChange={setFixer} empty="Komu? (zatím nikomu)" />}</div>}
          <div className="rz-bar"><b>{left ? `Zbývá ${pl(left, "bod", "body", "bodů")}` : `Výsledek ${scoreOf(items)} % · ${gradeOf(scoreOf(items))[0]}`}</b><span className="sp" /><button className="start-button" disabled={left > 0} style={left ? { opacity: 0.5 } : undefined} onClick={save}>Uložit kontrolu</button></div>
        </Modal>
      )}
      {send && <Modal title={`Zadat kontrolu: ${send}`} onClose={() => setSend(null)}>
        <p style={{ margin: 0 }}>Vybraný člověk ji udělá na své směně, výsledek se zapíše do historie. Pečlivější lidé najdou víc nedostatků.</p>
        <div className="rz-bar"><WhoSelect c={c} value={sendTo} onChange={setSendTo} empty="Vyber člověka" /><button className="start-button" disabled={!sendTo || sendTo === c.me} onClick={() => { set((s) => ({ ...s, tasks: [newTask(c, { title: `Kontrola: ${send}`, text: "Projít kontrolní seznam a zapsat výsledek.", cat: "Kontrola", who: sendTo, area: send }), ...s.tasks] })); c.notice(`Kontrolu „${send}“ udělá ${nameOf(c, sendTo)}.`); setSend(null); }}>Zadat</button></div>
        {sendTo === c.me && <small>Sám ji uděláš tlačítkem Zkontrolovat.</small>}
      </Modal>}
      {open && <Modal title={`${open.area} · ${c.dateOf(open.day)} ${open.time}`} onClose={() => setOpenId(null)}>
        <div className="rz-bar"><Tag t={`${open.score} % · ${gradeOf(open.score)[0]}`} k={gradeOf(open.score)[1]} /><span>Provedl(a): <b>{nameOf(c, open.who)}</b></span></div>
        <div>{open.items.map((x) => <div key={x.t} className="rz-item"><span>{x.t}</span><Tag t={x.ok ? "✓ Splněno" : "✕ Nesplněno"} k={x.ok ? "Dokončeno" : "Urgentní"} /></div>)}</div>
        {open.note && <p style={{ margin: 0, whiteSpace: "pre-wrap" }}><b>Poznámka:</b> {open.note}</p>}
        {open.photos.length > 0 && <div className="rz-ph">{open.photos.map((id) => photos[id] ? <img key={id} src={photos[id]} alt="Fotka z kontroly" style={{ width: 200, height: 150 }} /> : <small key={id}>Starší fotka už je smazaná.</small>)}</div>}
        <div className="rz-bar"><button className="skip-button" onClick={() => c.print(`Kontrola prodejny – ${open.area}`, `${c.store} · ${c.dateOf(open.day)} ${open.time} · provedl(a) ${esc(nameOf(c, open.who))}`, `<p>Výsledek: <b>${open.score} % (${gradeOf(open.score)[0]})</b></p>${table(["Bod", "Výsledek"], open.items.map((x) => [x.t, x.ok ? "Splněno" : "Nesplněno"]))}${open.note ? `<p>Poznámka: ${esc(open.note)}</p>` : ""}`)}>🖨 Tisk / PDF</button></div>
      </Modal>}
    </div>
  );
}
const table = (head: string[], rows: (string | number)[][]) => (rows.length ? `<table><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((x) => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</table>` : `<p class="n">Žádné záznamy.</p>`);

/* ---------- Technické závady ---------- */
function FaultsPage({ c, st, set, equip, techOnDuty, techName, onService, onTech, onPay }: {
  c: RzCtx; st: RzState; set: RzSet; equip: (RzEquip & { cost: number; tech: boolean })[]; techOnDuty: boolean; techName: string; onService: (id: string) => void; onTech: (id: string) => void; onPay: (n: number, text: string) => void;
}) {
  const blank = { type: 0, title: "", text: "", place: FAULT_TYPES[0].place, prio: "Normální" as RzPrio, by: c.me, who: "" };
  const [f, setF] = useState<typeof blank | null>(null), [openId, setOpenId] = useState<string | null>(null), [q, setQ] = useState(""), [show, setShow] = useState("Otevřené");
  const upd = (id: string, p: Partial<RzFault>, text: string) => set((s) => ({ ...s, faults: s.faults.map((x) => (x.id === id ? { ...x, ...p, log: [...x.log, { at: at(c), text }] } : x)) }));
  const list = st.faults.filter((x) => (show === "Všechny" || (show === "Vyřešené") === (x.state === "Vyřešeno")) && (!q || norm(`${x.title} ${x.text} ${x.type} ${x.place}`).includes(norm(q))))
    .sort((a, b) => Number(a.state === "Vyřešeno") - Number(b.state === "Vyřešeno") || PRIO_RANK[a.prio] - PRIO_RANK[b.prio] || b.day - a.day);
  const open = st.faults.find((x) => x.id === openId), eq = open?.equip ? equip.find((e) => e.id === open.equip) : undefined;
  const cost = open ? eq?.cost ?? FAULT_TYPES.find((x) => x.t === open.type)?.cost ?? 1500 : 0;
  return (
    <div className="rz">
      <Panel title="Technické závady" sub="Poruchy vybavení se sem zapisují samy. Ostatní nahlas ručně a přiděl člověku nebo zavolej servis." right={<button className="start-button" onClick={() => setF(blank)}>＋ Nahlásit závadu</button>}>
        <div className="rz-bar" style={{ marginBottom: 12 }}>
          <span className="rz-seg">{["Otevřené", "Vyřešené", "Všechny"].map((x) => <button key={x} className={show === x ? "on" : ""} onClick={() => setShow(x)}>{x}</button>)}</span>
          <input style={{ flex: "1 1 180px" }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hledat závadu nebo místo…" aria-label="Hledat závadu" />
        </div>
        {!list.length ? <div className="rz-empty">{show === "Otevřené" ? "✓ Žádná otevřená závada." : "Nic tu není."}</div> : <DataTable rows={list} id={(x) => x.id} onRow={(x) => setOpenId(x.id)} word="závad" cols={[
          { key: "n", label: "Závada", val: (x) => x.title, show: (x) => <><strong>{x.title}</strong><small>{x.type}</small></> }, { key: "p", label: "Místo", val: (x) => x.place },
          { key: "d", label: "Nahlášeno", val: (x) => x.day * 10000 + Number(x.time.replace(":", "")), show: (x) => `${c.dateOf(x.day)} ${x.time}` }, { key: "w", label: "Řeší", val: (x) => nameOf(c, x.who) },
          { key: "r", label: "Priorita", val: (x) => PRIO_RANK[x.prio], show: (x) => <Tag t={x.prio} /> }, { key: "s", label: "Stav", val: (x) => x.state, show: (x) => <Tag t={x.state} /> }]}
          menu={(x) => [{ label: "Otevřít detail", run: () => setOpenId(x.id) }, { label: "Převzít na sebe", off: x.state === "Vyřešeno", run: () => upd(x.id, { who: c.me }, `Odpovědný pracovník: ${nameOf(c, c.me)}`) }, { label: "Nastavit jako urgentní", off: x.prio === "Urgentní" || x.state === "Vyřešeno", run: () => upd(x.id, { prio: "Urgentní" }, "Priorita: Urgentní") }]} />}
      </Panel>
      {f && <Modal title="Nahlásit závadu" onClose={() => setF(null)}>
        <form className="rz-form" onSubmit={(e) => {
          e.preventDefault();
          const ty = FAULT_TYPES[f.type];
          const rec: RzFault = { id: uid(), title: f.title.trim() || ty.t, text: f.text.trim(), type: ty.t, place: f.place, prio: f.prio, day: c.day, time: c.clock, by: nameOf(c, f.by), who: f.who, state: "Nahlášeno", done: 0, log: [{ at: at(c), text: `Nahlásil(a) ${nameOf(c, f.by)}${f.who ? `, přiděleno: ${nameOf(c, f.who)}` : ""}` }] };
          set((s) => ({ ...s, faults: [rec, ...s.faults].slice(0, 200) })); c.event("⚠", "red", `Nahlášena závada: ${rec.title}`, rec.place); setF(null);
        }}>
          <label>Druh závady<select value={f.type} onChange={(e) => { const n = Number(e.target.value); setF({ ...f, type: n, place: FAULT_TYPES[n].place }); }}>{FAULT_TYPES.map((x, i) => <option key={x.t} value={i}>{x.t}</option>)}</select></label>
          <label>Místo<select value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })}>{PLACES.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className="w">Název<input value={f.title} maxLength={100} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={FAULT_TYPES[f.type].t} /></label>
          <label className="w">Popis<textarea required value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder="Co přesně nefunguje" /></label>
          <label>Priorita<select value={f.prio} onChange={(e) => setF({ ...f, prio: e.target.value as RzPrio })}>{RZ_PRIOS.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>Nahlásil<WhoSelect c={c} value={f.by} onChange={(by) => setF({ ...f, by })} /></label>
          <label>Odpovědný pracovník<WhoSelect c={c} value={f.who} onChange={(who) => setF({ ...f, who })} empty="Zatím nikdo" /></label>
          <div className="w"><button className="start-button" type="submit">Nahlásit</button></div>
        </form></Modal>}
      {open && <Modal title={open.title} onClose={() => setOpenId(null)}>
        <div className="rz-bar"><Tag t={open.state} /><Tag t={open.prio} />{open.equip && <Tag t="Vybavení prodejny" k="Nízká" />}</div>
        <p style={{ margin: 0 }}>{open.text || "Bez popisu"}</p>
        <div>{open.type} · <b>{open.place}</b> · nahlásil(a) <b>{open.by}</b> {c.dateOf(open.day)} {open.time}</div>
        {open.state !== "Vyřešeno" && <div className="rz-form">
          <label>Odpovědný pracovník<WhoSelect c={c} value={open.who} onChange={(who) => upd(open.id, { who, done: 0 }, `Odpovědný pracovník: ${nameOf(c, who)}`)} empty="Zatím nikdo" /></label>
          <label>Priorita<select value={open.prio} onChange={(e) => upd(open.id, { prio: e.target.value as RzPrio }, `Priorita: ${e.target.value}`)}>{RZ_PRIOS.map((x) => <option key={x}>{x}</option>)}</select></label></div>}
        {eq && open.state !== "Vyřešeno" && (eq.fixBy ? <div className="rz-hint">{eq.fixBy === "Servis" ? "Servis je na cestě" : `Opravuje ${eq.fixBy}`}{eq.fixAt != null ? `, hotovo kolem ${String(eq.fixAt % 24).padStart(2, "0")}:00` : ""}.</div> : <small>Tohle vybavení opraví jen {eq.tech ? `${techName} nebo ` : ""}servis.</small>)}
        <div className="rz-bar">
          {eq && !eq.fixBy && open.state !== "Vyřešeno" && <>{eq.tech && <button className="start-button" disabled={!techOnDuty} title={techOnDuty ? "" : "Teď není na směně"} onClick={() => onTech(eq.id)}>Opraví {techName}{techOnDuty ? "" : " (není na směně)"}</button>}<button className="start-button" onClick={() => onService(eq.id)}>Zavolat servis ({c.money(cost)})</button></>}
          {!open.equip && (open.state === "Nahlášeno" || open.state === "V řešení") && <>
            {open.service == null ? <button className="start-button" onClick={() => { onPay(cost, open.title); upd(open.id, { state: "V řešení", service: c.absHour + 3 }, `Objednán servis za ${c.money(cost)}`); }}>Zavolat servis ({c.money(cost)})</button> : <span>Servis bude hotový kolem {String(open.service % 24).padStart(2, "0")}:00.</span>}
            {open.who === c.me && open.service == null && <button className="skip-button" onClick={() => upd(open.id, { state: "Vyřešeno", closed: c.day }, "Vyřešil manažer")}>Vyřešil jsem to sám</button>}</>}
          {open.state === "Čeká na kontrolu" && <><button className="start-button" onClick={() => { upd(open.id, { state: "Vyřešeno", closed: c.day }, "Manažer opravu zkontroloval a uzavřel"); setOpenId(null); }}>✓ Zkontrolováno, uzavřít</button><button className="skip-button" onClick={() => upd(open.id, { state: "Nahlášeno", done: 0 }, "Závada se vrátila, řeší se znovu")}>Pořád nefunguje</button></>}
        </div>
        <h3>Historie řešení</h3><LogList log={open.log} />
      </Modal>}
    </div>
  );
}

/* ---------- Oznámení s potvrzením přečtení ---------- */
function NoticesPage({ c, st, set }: { c: RzCtx; st: RzState; set: RzSet }) {
  const blank = { title: "", text: "", kind: "Oznámení" as RzNotice["kind"], level: "Běžná" as RzNotice["level"], aud: "Celá prodejna", pick: [] as string[] };
  const [f, setF] = useState<typeof blank | null>(null), [openId, setOpenId] = useState<string | null>(null), [q, setQ] = useState(""), [lv, setLv] = useState(""), [arch, setArch] = useState(false);
  const all = c.people.filter((p) => p.id !== c.me);
  const audOf = (a: string, ids: string[]) => (a === "Vedení" ? all.filter((p) => p.role) : a === "Brigádníci" ? all.filter((p) => p.contract !== "HPP") : a === "Teď na směně" ? all.filter((p) => p.duty) : a === "Vybraní lidé" ? all.filter((p) => ids.includes(p.id)) : all).map((p) => p.id);
  const list = st.notices.filter((n) => !!n.archived === arch && (!lv || n.level === lv) && (!q || norm(`${n.title} ${n.text}`).includes(norm(q))));
  const open = st.notices.find((n) => n.id === openId);
  const cnt = (n: RzNotice) => n.to.filter((id) => n.read[id]).length;
  return (
    <div className="rz">
      <Panel title="Oznámení a pokyny" sub="Kdo je na směně, přečte si je tam. Uvidíš, kdo je potvrdil a kdo ještě ne. Osobní dopisování zůstává ve WhatsAppu." right={<button className="start-button" onClick={() => setF(blank)}>＋ Nové oznámení</button>}>
        <div className="rz-bar" style={{ marginBottom: 12 }}>
          <span className="rz-seg"><button className={!arch ? "on" : ""} onClick={() => setArch(false)}>Aktuální</button><button className={arch ? "on" : ""} onClick={() => setArch(true)}>Historie</button></span>
          <input style={{ flex: "1 1 180px" }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hledat v oznámeních…" aria-label="Hledat v oznámeních" />
          <select value={lv} onChange={(e) => setLv(e.target.value)} aria-label="Filtr důležitosti"><option value="">Každá důležitost</option>{["Běžná", "Důležitá", "Kritická"].map((x) => <option key={x}>{x}</option>)}</select>
        </div>
        {!list.length ? <div className="rz-empty">{arch ? "V historii nic není." : "Žádná aktuální oznámení."}</div> : <div className="rz-list">{list.map((n) => (
          <button key={n.id} className="rz-row" onClick={() => setOpenId(n.id)}><span><strong>{n.title}</strong><small>{n.kind} · {n.aud} · {c.dateOf(n.day)} {n.time}</small><span className="rz-prog" style={{ display: "block" }}><i style={{ width: pct(n.to.length ? (cnt(n) / n.to.length) * 100 : 0) }} /></span></span>
            <span className="rz-tags"><Tag t={n.level} /><Tag t={`Přečetlo ${cnt(n)} z ${n.to.length}`} k={cnt(n) === n.to.length ? "Dokončeno" : "Nízká"} /></span></button>))}</div>}
      </Panel>
      {f && <Modal title="Nové oznámení" onClose={() => setF(null)}>
        <form className="rz-form" onSubmit={(e) => {
          e.preventDefault();
          const to = audOf(f.aud, f.pick);
          if (!to.length) { c.notice("Vyber aspoň jednoho člověka."); return; }
          set((s) => ({ ...s, notices: [{ id: uid(), title: f.title.trim(), text: f.text.trim(), kind: f.kind, level: f.level, day: c.day, time: c.clock, to, aud: f.aud === "Vybraní lidé" ? pl(to.length, "vybraný člověk", "vybraní lidé", "vybraných lidí") : f.aud, read: {} }, ...s.notices].slice(0, 120) }));
          c.event("📣", f.level === "Kritická" ? "red" : "gold", `${f.kind}: ${f.title.trim()}`, `pro ${pl(to.length, "člověka", "lidi", "lidí")}`); setF(null);
        }}>
          <label className="w">Nadpis<input required maxLength={100} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          <label className="w">Text<textarea required value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></label>
          <label>Druh<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as RzNotice["kind"] })}>{["Oznámení", "Pokyn od vedení", "Provozní upozornění", "Zpráva"].map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>Důležitost<select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value as RzNotice["level"] })}>{["Běžná", "Důležitá", "Kritická"].map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>Komu<select value={f.aud} onChange={(e) => setF({ ...f, aud: e.target.value })}>{["Celá prodejna", "Vedení", "Brigádníci", "Teď na směně", "Vybraní lidé"].map((x) => <option key={x}>{x}</option>)}</select></label>
          {f.aud === "Vybraní lidé" && <div className="w" style={{ maxHeight: 190, overflow: "auto", border: "1px solid #e4e7ec", borderRadius: 8, padding: 8 }}>{all.map((p) => <label key={p.id} style={{ display: "flex", gap: 8, padding: "3px 0" }}><input type="checkbox" checked={f.pick.includes(p.id)} onChange={() => setF({ ...f, pick: f.pick.includes(p.id) ? f.pick.filter((x) => x !== p.id) : [...f.pick, p.id] })} />{p.name}</label>)}</div>}
          <div className="w rz-bar"><button className="start-button" type="submit">Odeslat</button><span>Dostane {pl(audOf(f.aud, f.pick).length, "člověk", "lidé", "lidí")}</span></div>
        </form></Modal>}
      {open && <Modal title={open.title} onClose={() => setOpenId(null)}>
        <div className="rz-bar"><Tag t={open.level} /><Tag t={open.kind} k="Nízká" /><span>{open.aud} · {c.dateOf(open.day)} {open.time}</span></div>
        <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{open.text}</p>
        <div className="rz-bar">
          {!open.archived && cnt(open) < open.to.length && <button className="start-button" disabled={open.nudged === c.dateOf(c.day)} onClick={() => { set((s) => ({ ...s, notices: s.notices.map((n) => (n.id === open.id ? { ...n, nudged: c.dateOf(c.day) } : n)) })); c.notice("Připomenuto. Kdo to nečetl, uvidí to i mimo směnu."); }}>{open.nudged === c.dateOf(c.day) ? "Dnes připomenuto" : "Připomenout nepřečteným"}</button>}
          <button className="skip-button" onClick={() => { set((s) => ({ ...s, notices: s.notices.map((n) => (n.id === open.id ? { ...n, archived: !n.archived } : n)) })); setOpenId(null); }}>{open.archived ? "Vrátit mezi aktuální" : "Přesunout do historie"}</button></div>
        <h3>Potvrzení přečtení: {cnt(open)} z {open.to.length}</h3>
        <div>{[...open.to].sort((a, b) => Number(!!open.read[a]) - Number(!!open.read[b])).map((id) => <div key={id} className="rz-item"><span>{nameOf(c, id)}</span>{open.read[id] ? <Tag t={`✓ ${open.read[id]}`} k="Dokončeno" /> : <Tag t="Nepřečteno" k="Vysoká" />}</div>)}</div>
      </Modal>}
    </div>
  );
}

/* ---------- Plán obratu a výpočty ---------- */
type Sum = { rev: number; cust: number; wages: number; hours: number; wo: number; result: number; n: number };
const sumOf = (c: RzCtx, a: number, b: number): Sum => c.recs.filter((r) => r.day >= a && r.day <= b).reduce((s, r) => ({
  rev: s.rev + r.revenue, cust: s.cust + r.customers, wages: s.wages + r.wages, hours: s.hours + r.hours, wo: s.wo + r.writeOffs, result: s.result + r.revenue + r.income - r.costs - r.wages - r.purchases - r.extra - r.writeOffs, n: s.n + 1,
}), { rev: 0, cust: 0, wages: 0, hours: 0, wo: 0, result: 0, n: 0 });
const lossOf = (c: RzCtx, a: number, b: number) => c.losses.filter((l) => l.day >= a && l.day <= b && l.own && /manko|krádež|poškoz/i.test(l.reason)).reduce((n, l) => n + l.value, 0);
const weightSum = (c: RzCtx, a: number, b: number) => { let n = 0; for (let d = a; d <= b; d++) n += c.weight(d); return n; };
// Měsíční plán se na dny dělí podle síly dne (svátky, otevírací doba, sezóna).
const planDay = (c: RzCtx, st: RzState, d: number): number | null => {
  const m = c.monthOf(d), p = st.plans[String(m)];
  if (!p) return null;
  const w = weightSum(c, c.firstDayOf(m), c.lastDayOf(m));
  return w ? (p * c.weight(d)) / w : 0;
};
const planSum = (c: RzCtx, st: RzState, a: number, b: number): number | null => { let n = 0; for (let d = a; d <= b; d++) { const x = planDay(c, st, d); if (x == null) return null; n += x; } return n; };
const suggestPlan = (c: RzCtx, m: number): number | null => {
  const l = c.recs.filter((r) => r.day < c.day && r.day >= c.day - 28 && r.revenue > 0);
  if (l.length < 3) return null;
  const w = l.reduce((n, r) => n + c.weight(r.day), 0);
  return w ? Math.round((l.reduce((n, r) => n + r.revenue, 0) / w) * weightSum(c, c.firstDayOf(m), c.lastDayOf(m)) / 1000) * 1000 : null;
};
type Per = "Den" | "Týden" | "Měsíc";
const range = (c: RzCtx, p: Per): { a: number; b: number; end: number; pa: number; pb: number; label: string; prev: string } => {
  if (p === "Den") return { a: c.day, b: c.day, end: c.day, pa: c.day - 1, pb: c.day - 1, label: "dnes zatím", prev: "včera celý den" };
  if (p === "Týden") { const a = c.day - c.weekday(c.day); return { a, b: c.day, end: a + 6, pa: a - 7, pb: c.day - 7, label: "tento týden", prev: "minulý týden ke stejnému dni" }; }
  const m = c.monthOf(c.day), a = c.firstDayOf(m), pa = m > 1 ? c.firstDayOf(m - 1) : a;
  return { a, b: c.day, end: c.lastDayOf(m), pa: m > 1 ? pa : 0, pb: m > 1 ? Math.min(c.lastDayOf(m - 1), pa + (c.day - a)) : -1, label: c.monthName(m), prev: "minulý měsíc ke stejnému dni" };
};
function Delta({ now, prev, text, flip }: { now: number; prev: number; text: string; flip?: boolean }) {
  if (!prev) return <small>Srovnání zatím není z čeho udělat</small>;
  const d = ((now - prev) / prev) * 100, good = flip ? d <= 0 : d >= 0;
  return <small><span className={good ? "rz-up" : "rz-down"}>{d >= 0 ? "▲" : "▼"} {Math.abs(d).toFixed(1).replace(".", ",")} %</span> proti: {text}</small>;
}
// Sloupce = skutečnost, čára = plán. Jedna osa, hodnoty po najetí nebo z klávesnice.
type Bar = { key: string; label: string; v: number; plan?: number | null; tip: string[] };
export function BarChart({ data, money, name, planName, color = "#0050aa" }: { data: Bar[]; money: (n: number) => string; name: string; planName?: string; color?: string }) {
  const [hi, setHi] = useState<number | null>(null);
  const W = 760, H = 210, L = 58, B = 26, T = 10, n = Math.max(1, data.length);
  const raw = Math.max(1, ...data.map((d) => Math.max(d.v, d.plan ?? 0)));
  const mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map((k) => (k * mag) / 2).find((k) => k * 4 >= raw) ?? mag * 5, top = step * 4;
  const bw = (W - L - 8) / n, y = (v: number) => T + (H - T - B) * (1 - Math.max(0, v) / top), w = Math.min(26, Math.max(3, bw - 4));
  const x = (i: number) => L + bw * (i + 0.5), short = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1).replace(".", ",")} mil.` : v >= 1000 ? `${Math.round(v / 1000)} tis.` : String(Math.round(v)));
  const plan = data.some((d) => d.plan != null), every = Math.ceil(n / 12);
  if (!data.length) return <div className="rz-empty">Zatím nejsou data.</div>;
  return (
    <div className="rz-chart" onMouseLeave={() => setHi(null)}>
      {plan && <div className="rz-leg"><span><i style={{ background: color }} />{name}</span><span><i className="ln" />{planName ?? "Plán"}</span></div>}
      {hi != null && data[hi] && <div className="rz-tip" style={{ left: `${Math.min(84, Math.max(16, (x(hi) / W) * 100))}%` }}><b>{data[hi].label}</b>{data[hi].tip.map((t) => <div key={t}>{t}</div>)}</div>}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name}: ${data.map((d) => `${d.label} ${money(d.v)}`).slice(-7).join(", ")}`}>
        {[0, 1, 2, 3, 4].map((i) => <Fragment key={i}><line x1={L} x2={W} y1={y(step * i)} y2={y(step * i)} stroke={i ? "#eef1f5" : "#cfd5de"} /><text x={L - 8} y={y(step * i) + 4} textAnchor="end" fontSize="11" fill="#667085">{short(step * i)}</text></Fragment>)}
        {data.map((d, i) => { const h = y(0) - y(d.v), r = Math.min(4, w / 2, h); return h > 0 ? <path key={d.key} d={`M${x(i) - w / 2} ${y(0)}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`} fill={color} opacity={hi == null || hi === i ? 1 : 0.55} /> : null; })}
        {plan && <polyline fill="none" stroke="#475467" strokeWidth="2" strokeLinejoin="round" points={data.map((d, i) => (d.plan == null ? "" : `${x(i)},${y(d.plan)}`)).filter(Boolean).join(" ")} />}
        {data.map((d, i) => <Fragment key={d.key}>{(n - 1 - i) % every === 0 && <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#667085">{d.label}</text>}<rect x={L + bw * i} y={0} width={bw} height={H - B} fill="transparent" onMouseEnter={() => setHi(i)} onClick={() => setHi(i)} /></Fragment>)}
      </svg>
    </div>
  );
}
const dayBars = (c: RzCtx, st: RzState, n: number): Bar[] => c.recs.filter((r) => r.day > c.day - n && r.day <= c.day).map((r) => {
  const p = planDay(c, st, r.day);
  return { key: String(r.day), label: c.dateOf(r.day), v: r.revenue, plan: p, tip: [`Tržby ${c.money(r.revenue)}${r.day === c.day ? " (zatím)" : ""}`, ...(p != null ? [`Plán ${c.money(p)}`] : []), `Zákazníků ${r.customers}`] };
});
function PlanSetter({ c, st, set }: { c: RzCtx; st: RzState; set: RzSet }) {
  const m = c.monthOf(c.day);
  const [mm, setMm] = useState(m), cur = st.plans[String(mm)], sug = suggestPlan(c, mm);
  const [v, setV] = useState<string | null>(null);
  const save = (n: number) => { set((s) => ({ ...s, plans: { ...s.plans, [String(mm)]: Math.round(n) } })); setV(null); c.notice(`Plán obratu na ${c.monthName(mm)}: ${c.money(n)}.`); };
  return (
    <form className="rz-bar" onSubmit={(e) => { e.preventDefault(); const n = Number(v ?? cur); if (n > 0) save(n); }}>
      <select value={mm} aria-label="Měsíc plánu" onChange={(e) => { setMm(Number(e.target.value)); setV(null); }}>{[m, m + 1].map((x) => <option key={x} value={x}>{c.monthName(x)}</option>)}</select>
      <input type="number" min={1} step="any" aria-label="Plán obratu v Kč" style={{ width: 150 }} value={v ?? cur ?? ""} onChange={(e) => setV(e.target.value)} placeholder="Plán v Kč" />
      <button className="start-button" type="submit" disabled={v == null || !(Number(v) > 0)}>Uložit plán</button>
      {sug != null && sug !== cur && <button className="skip-button" type="button" onClick={() => save(sug)} title="Průměr posledních 4 týdnů přepočtený na dny měsíce">Použít návrh {c.money(sug)}</button>}
    </form>
  );
}

/* ---------- Manažerský přehled (stránka Přehled) ---------- */
export type DashShift = { id: string; name: string; time: string; crew: { id: string; name: string; pos: string; here: boolean }[] };
const face = (photos: RzPhotos, id: string, name: string) => <span className="ds-av">{photos[`e:${id}`] ? <img src={photos[`e:${id}`]} alt="" /> : name.split(" ").map((x) => x[0]).slice(0, 2).join("")}</span>;
export function ManagerOverview({ c, st, set, onTab, cash, greet, today, photos, shifts, missing, nextShift, sales, top, activity, onPerson }: {
  c: RzCtx; st: RzState; set: RzSet; onTab: (t: RzTab) => void; cash: number; greet: string; today: string; photos: RzPhotos; shifts: DashShift[]; missing: string; nextShift: string;
  sales: { day: number; qty: number }[]; top: { name: string; qty: number }[]; activity: { id: string; time: string; title: string; text: string }[]; onPerson: (id: string) => void;
}) {
  const [per, setPer] = useState<Per>("Den"), [plan0, setPlan0] = useState(false), [allCrew, setAllCrew] = useState(false);
  const r = range(c, per), s = sumOf(c, r.a, r.b), p = sumOf(c, r.pa, r.pb), plan = planSum(c, st, r.a, r.end), soFar = planSum(c, st, r.a, r.b);
  const duty = c.people.filter((x) => x.duty).length;
  const todo = st.tasks.filter((x) => x.state !== "Dokončeno").sort((a, b) => Number(b.state === "Čeká na kontrolu") - Number(a.state === "Čeká na kontrolu") || PRIO_RANK[a.prio] - PRIO_RANK[b.prio] || a.due - b.due);
  const faults = st.faults.filter((x) => x.state !== "Vyřešeno");
  const crew = shifts.flatMap((x) => x.crew.map((y) => ({ ...y, shift: x.name })));
  const states = [
    { l: "Na směně", n: duty, col: "#0050aa" }, { l: "Mimo směnu", n: c.staffRows.filter((x) => x.status === "Aktivní").length - c.people.filter((x) => x.duty && c.staffRows.some((y) => y.name === x.name)).length, col: "#a9c3df" },
    { l: "Dovolená a volno", n: c.staffRows.filter((x) => x.status === "Dovolená" || x.status === "Volno").length, col: "#e0a800" }, { l: "Nemoc", n: c.staffRows.filter((x) => x.status === "Nemoc").length, col: "#c8102e" },
    { l: "Školení a výpomoc jinde", n: c.staffRows.filter((x) => x.status === "Školení" || x.status === "Výpomoc").length, col: "#626f7e" },
  ].map((x) => ({ ...x, n: Math.max(0, x.n) }));
  const kpi = (label: string, val: string, foot: React.ReactNode, bar?: number) => <div className="stat-card"><div className="stat-top"><span>{label}</span></div><div className="stat-value">{val}</div><div className="stat-foot">{foot}</div>{bar != null && <div className="rz-prog"><i style={{ width: pct(Math.min(100, bar)) }} /></div>}</div>;
  return (
    <div style={{ display: "grid", gap: 14, gridTemplateColumns: "minmax(0, 1fr)" }}>
      <style>{RZ_CSS}</style>
      <div className="db-h"><div><h2>{greet}, Matyáši</h2><p>{today} · {c.closed(c.day) ? "dnes je zavřeno" : duty ? `na směně ${pl(duty, "člověk", "lidé", "lidí")}` : "teď není nikdo na směně"}{todo.length ? ` · ${pl(todo.length, "otevřený úkol", "otevřené úkoly", "otevřených úkolů")}` : ""}</p></div>
        <span className="rz-seg" role="group" aria-label="Období">{(["Den", "Týden", "Měsíc"] as Per[]).map((x) => <button key={x} aria-pressed={per === x} className={per === x ? "on" : ""} onClick={() => setPer(x)}>{x}</button>)}</span></div>
      <div className="stats-grid k6">
        {kpi(`Obrat · ${r.label}`, c.money(s.rev), per === "Den" ? (p.n ? `včera celkem ${c.money(p.rev)}` : "první den") : <Delta now={s.rev} prev={p.rev} text={r.prev} />)}
        {kpi("Plnění plánu", plan ? pct((s.rev / plan) * 100) : "–", plan ? <>z {c.money(plan)}{per !== "Den" && soFar ? `, k dnešku ${c.money(soFar)}` : ""}</> : <button className="text-button" style={{ padding: 0 }} onClick={() => setPlan0(true)}>Nastavit plán obratu</button>, plan ? (s.rev / plan) * 100 : undefined)}
        {kpi("Náklady na zaměstnance", c.money(s.wages), s.rev ? `${((s.wages / s.rev) * 100).toFixed(1).replace(".", ",")} % z obratu` : "zatím bez tržeb")}
        {kpi("Lidé na směně", c.planned ? `${duty} / ${c.planned}` : String(duty), missing ? <span className="rz-down">chybí {missing}</span> : c.planned ? "obsazeno podle plánu" : "teď neběží žádná směna")}
        {kpi("Zákazníci", s.cust.toLocaleString("cs-CZ"), per === "Den" ? (p.n ? `včera celkem ${p.cust.toLocaleString("cs-CZ")}` : "") : <Delta now={s.cust} prev={p.cust} text={r.prev} />)}
        {kpi("Zůstatek prodejny", c.money(cash), "aktuální peníze na účtu")}
      </div>
      <div className="db">
        <div className="c8 db-col">
        <div className="panel"><div className="panel-heading"><div><h2>Obrat</h2><p>Posledních 14 dní{plan ? " a denní plán" : ""}</p></div><div className="rz-bar"><button className="text-button" onClick={() => setPlan0(!plan0)}>{plan0 ? "Skrýt plán" : "Upravit plán"}</button><button className="text-button" onClick={() => c.go("Statistiky")}>Finance</button></div></div>
          <BarChart data={dayBars(c, st, 14)} money={c.money} name="Obrat" planName="Denní plán" />{plan0 && <div style={{ marginTop: 12 }}><PlanSetter c={c} st={st} set={set} /></div>}</div>
        <div className="panel"><div className="panel-heading"><div><h2>Vývoj prodeje</h2><p>Prodané kusy za den</p></div></div><LineChart data={sales.map((x) => ({ key: String(x.day), label: c.dateOf(x.day), v: x.qty }))} />
          {top.length > 0 && <p style={{ margin: "10px 0 0", fontSize: 13, color: "#626f7e" }}>Nejprodávanější za 7 dní: {top.map((x) => `${x.name} (${x.qty} ks)`).join(", ")}</p>}</div>
        </div>
        <div className="c4 db-col">
        <div className="panel"><div className="panel-heading"><div><h2>Aktuální směna</h2><p>{shifts.length ? shifts.map((x) => `${x.name} ${x.time}`).join(" · ") : nextShift ? `Další: ${nextShift}` : "Dnes už žádná směna nezačíná"}</p></div><button className="text-button" onClick={() => c.go("Plán směn")}>Plán směn</button></div>
          {!crew.length ? <div className="empty-employees">Teď není nikdo na směně.</div> : <div className="db-crew">{(allCrew ? crew : crew.slice(0, 5)).map((x) => <div key={x.id} className="db-p">{face(photos, x.id, x.name)}<div><button className="text-button" style={{ padding: 0, color: "inherit" }} onClick={() => onPerson(x.id)}>{x.name}</button><small style={{ display: "block" }}>{x.pos}</small></div>{x.here ? <Tag t="V práci" k="Dokončeno" /> : <Tag t="Není tu" k="Urgentní" />}</div>)}{crew.length > 5 && <button className="text-button" onClick={() => setAllCrew(!allCrew)}>{allCrew ? "Zobrazit méně" : `Zobrazit dalších ${crew.length - 5}`}</button>}</div>}</div>
        <div className="panel"><div className="panel-heading"><div><h2>Stav zaměstnanců</h2><p>Celkem {pl(c.staffRows.length, "člověk", "lidé", "lidí")}</p></div></div>
          <div className="db-bar" aria-hidden="true">{states.filter((x) => x.n).map((x) => <span key={x.l} style={{ flex: x.n, background: x.col }} />)}</div>
          <div className="db-leg">{states.map((x) => <button key={x.l} onClick={() => c.go(x.l === "Nemoc" ? "Nemocenská" : x.l.startsWith("Dovolená") ? "Dovolené" : "Zaměstnanci")}><i style={{ background: x.col }} />{x.l}<b>{x.n}</b></button>)}</div></div>
        </div>
        <div className="panel c4"><div className="panel-heading"><div><h2>Provozní upozornění</h2><p>{c.issues.length || faults.length ? "Co teď na prodejně nesedí" : "Všechno v pořádku"}</p></div></div>
          {!c.issues.length && !faults.length ? <div className="empty-employees">Nic nevyžaduje pozornost.</div> : <>
            {faults.slice(0, 3).map((f) => <button key={f.id} className="task-item" onClick={() => onTab("Závady")}><span className="task-dot" /><span><strong>{f.title}</strong><small>{f.text}</small></span><Tag t={f.state} /></button>)}
            {c.issues.slice(0, 6).map((x) => <button key={x.text} className="task-item" onClick={() => x.go && c.go(x.go)}><span className={`task-dot ${x.tone === "bad" ? "" : "warn"}`} /><span><strong>{x.text}</strong></span>{x.go && <span className="task-arrow" aria-hidden="true">›</span>}</button>)}</>}</div>
        <div className="panel c4"><div className="panel-heading"><div><h2>Úkoly</h2><p>{todo.length ? `${todo.length} otevřených, ke kontrole ${todo.filter((x) => x.state === "Čeká na kontrolu").length}` : "Nic otevřeného"}</p></div><button className="text-button" onClick={() => onTab("Úkoly")}>Všechny</button></div>
          {!todo.length ? <div className="empty-employees">Žádné otevřené úkoly.</div> : todo.slice(0, 6).map((t) => <button key={t.id} className="task-item" onClick={() => onTab("Úkoly")}><span className={`task-dot ${t.due < c.day || t.prio === "Urgentní" ? "" : t.prio === "Vysoká" ? "warn" : "normal"}`} /><span><strong>{t.title}</strong><small>{nameOf(c, t.who)} · do {c.dateOf(t.due)}</small></span><Tag t={t.due < c.day ? "Po termínu" : t.state} k={t.due < c.day ? "Urgentní" : t.state} /></button>)}</div>
        <div className="panel c4"><div className="panel-heading"><div><h2>Poslední aktivity</h2><p>Co se na prodejně stalo</p></div></div>
          {!activity.length ? <div className="empty-employees">Zatím žádné události.</div> : activity.slice(0, 6).map((x) => <div key={x.id} className="db-act"><time>{x.time}</time><div><b>{x.title}</b><small>{x.text}</small></div></div>)}</div>
      </div>
    </div>
  );
}
// Vývoj v čase: jedna čára, hodnota po najetí myší nebo klepnutí.
function LineChart({ data }: { data: { key: string; label: string; v: number }[] }) {
  const [hi, setHi] = useState<number | null>(null);
  const W = 760, H = 180, L = 58, B = 26, T = 12, n = data.length;
  if (n < 2 || !data.some((d) => d.v)) return <div className="rz-empty">Graf se ukáže, až budou prodeje aspoň za dva dny.</div>;
  const raw = Math.max(1, ...data.map((d) => d.v)), mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map((k) => (k * mag) / 2).find((k) => k * 3 >= raw) ?? mag * 5, topV = step * 3;
  const x = (i: number) => L + 14 + ((W - L - 28) * i) / (n - 1), y = (v: number) => T + (H - T - B) * (1 - v / topV), pts = data.map((d, i) => `${x(i)},${y(d.v)}`).join(" "), every = Math.ceil(n / 8);
  return (
    <div className="rz-chart" onMouseLeave={() => setHi(null)}>
      {hi != null && <div className="rz-tip" style={{ left: `${Math.min(88, Math.max(12, (x(hi) / W) * 100))}%` }}><b>{data[hi].label}</b><div>{data[hi].v.toLocaleString("cs-CZ")} ks</div></div>}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Prodané kusy: ${data.slice(-7).map((d) => `${d.label} ${d.v}`).join(", ")}`}>
        {[0, 1, 2, 3].map((i) => <Fragment key={i}><line x1={L} x2={W} y1={y(step * i)} y2={y(step * i)} stroke={i ? "#eef1f5" : "#cfd5de"} /><text x={L - 8} y={y(step * i) + 4} textAnchor="end" fontSize="11" fill="#626f7e">{Math.round(step * i).toLocaleString("cs-CZ")}</text></Fragment>)}
        <polygon points={`${x(0)},${y(0)} ${pts} ${x(n - 1)},${y(0)}`} fill="#0050aa" opacity=".07" /><polyline points={pts} fill="none" stroke="#0050aa" strokeWidth="2" strokeLinejoin="round" />
        {hi != null && <><line x1={x(hi)} x2={x(hi)} y1={T} y2={y(0)} stroke="#9aa7b5" /><circle cx={x(hi)} cy={y(data[hi].v)} r="5" fill="#0050aa" stroke="#fff" strokeWidth="2" /></>}
        {data.map((d, i) => <Fragment key={d.key}>{(n - 1 - i) % every === 0 && <text x={x(i)} y={H - 7} textAnchor="middle" fontSize="11" fill="#626f7e">{d.label}</text>}<rect x={x(i) - (W - L) / n / 2} y={0} width={(W - L) / n} height={H - B} fill="transparent" onMouseEnter={() => setHi(i)} onClick={() => setHi(i)} /></Fragment>)}
      </svg></div>
  );
}

/* ---------- Finance a KPI (stránka Statistiky a finance) ---------- */
export function KpiPanel({ c, st, set }: { c: RzCtx; st: RzState; set: RzSet }) {
  const [per, setPer] = useState<"Dny" | "Týdny" | "Měsíce">("Dny");
  const rows = useMemo(() => {
    const out: { key: string; label: string; a: number; b: number; end: number }[] = [];
    if (per === "Dny") for (let d = c.day; d > Math.max(0, c.day - 14); d--) out.push({ key: `d${d}`, label: c.dateOf(d), a: d, b: d, end: d });
    else if (per === "Týdny") for (let i = 0, a = c.day - c.weekday(c.day); i < 8 && a + 6 >= 1; i++, a -= 7) out.push({ key: `t${a}`, label: `${c.dateOf(Math.max(1, a))} – ${c.dateOf(a + 6)}`, a, b: Math.min(c.day, a + 6), end: a + 6 });
    else for (let m = c.monthOf(c.day), i = 0; m >= 1 && i < 12; m--, i++) out.push({ key: `m${m}`, label: c.monthName(m), a: c.firstDayOf(m), b: Math.min(c.day, c.lastDayOf(m)), end: c.lastDayOf(m) });
    return out.map((x) => ({ ...x, s: sumOf(c, x.a, x.b), plan: planSum(c, st, Math.max(1, x.a), x.b), loss: lossOf(c, x.a, x.b) })).filter((x) => x.s.n > 0);
  }, [c, st, per]);
  const m = range(c, "Měsíc"), s = sumOf(c, m.a, m.b), prev = sumOf(c, m.pa, m.pb), plan = planSum(c, st, m.a, m.end), soFar = planSum(c, st, m.a, m.b), prod = s.hours ? s.rev / s.hours : 0, prodP = prev.hours ? prev.rev / prev.hours : 0;
  const bars = [...rows].reverse().map((r): Bar => ({ key: r.key, label: per === "Týdny" ? c.dateOf(Math.max(1, r.a)) : r.label, v: r.s.rev, plan: r.plan, tip: [`Obrat ${c.money(r.s.rev)}`, ...(r.plan != null ? [`Plán ${c.money(r.plan)}`] : [])] }));
  return (
    <div className="rz">
      <style>{RZ_CSS}</style>
      <Panel title="KPI prodejny" sub={`${m.label}, průběžně včetně dneška`} right={<PlanSetter c={c} st={st} set={set} />}>
        <div className="rz-kpis">
          <div className="rz-kpi"><span>Obrat</span><b>{c.money(s.rev)}</b><Delta now={s.rev} prev={prev.rev} text={m.prev} /></div>
          <div className="rz-kpi"><span>Plánovaný obrat</span><b>{plan ? c.money(plan) : "–"}</b><small>{plan ? `splněno ${pct((s.rev / plan) * 100)}` : "zadej plán vpravo nahoře"}</small></div>
          <div className="rz-kpi"><span>Rozdíl proti plánu k dnešku</span><b className={soFar != null ? (s.rev >= soFar ? "rz-up" : "rz-down") : ""}>{soFar != null ? `${s.rev >= soFar ? "+" : "−"} ${c.money(Math.abs(s.rev - soFar))}` : "–"}</b><small>{soFar != null ? `mělo by být ${c.money(soFar)}` : "bez plánu nejde spočítat"}</small></div>
          <div className="rz-kpi"><span>Náklady na zaměstnance</span><b>{c.money(s.wages)}</b><small>{s.rev ? `${((s.wages / s.rev) * 100).toFixed(1).replace(".", ",")} % z obratu` : ""}</small></div>
          <div className="rz-kpi"><span>Produktivita práce</span><b>{c.money(prod)}</b><Delta now={prod} prev={prodP} text={`obrat na hodinu, ${m.prev}`} /></div>
          <div className="rz-kpi"><span>Odpisy zboží</span><b>{c.money(s.wo)}</b><small>{s.rev ? `${((s.wo / s.rev) * 100).toFixed(2).replace(".", ",")} % z obratu · cíl do 2 %` : ""}</small></div>
          <div className="rz-kpi"><span>Ztráty (krádeže, poškození)</span><b>{c.money(lossOf(c, m.a, m.b))}</b><small>část odpisů výš</small></div>
          <div className="rz-kpi"><span>Provozní výsledek</span><b className={s.result >= 0 ? "" : "rz-down"}>{c.money(s.result)}</b><small>po mzdách, zboží a nákladech</small></div>
        </div>
      </Panel>
      <Panel title="Výsledky po obdobích" right={<span className="rz-seg">{(["Dny", "Týdny", "Měsíce"] as const).map((x) => <button key={x} aria-pressed={per === x} className={per === x ? "on" : ""} onClick={() => setPer(x)}>{x}</button>)}</span>}>
        <BarChart data={bars} money={c.money} name="Obrat" planName="Plán" />
        <div style={{ marginTop: 12 }}><DataTable key={per} rows={rows} id={(r) => r.key} size={31} cols={[
          { key: "o", label: "Období", val: (r) => r.a, show: (r) => `${r.label}${r.b === c.day ? " (běží)" : ""}` }, { key: "r", label: "Obrat", num: true, val: (r) => r.s.rev, show: (r) => <strong>{c.money(r.s.rev)}</strong> }, { key: "p", label: "Plán", num: true, val: (r) => r.plan ?? 0, show: (r) => (r.plan != null ? c.money(r.plan) : "–") },
          { key: "d", label: "Rozdíl", num: true, val: (r) => (r.plan != null ? r.s.rev - r.plan : 0), show: (r) => (r.plan == null ? "–" : <span className={r.s.rev >= r.plan ? "rz-up" : "rz-down"}>{r.s.rev >= r.plan ? "+" : "−"} {c.money(Math.abs(r.s.rev - r.plan))}</span>) },
          { key: "m", label: "Mzdy", num: true, val: (r) => r.s.wages, show: (r) => c.money(r.s.wages) }, { key: "mp", label: "Mzdy %", num: true, val: (r) => (r.s.rev ? (r.s.wages / r.s.rev) * 100 : 0), show: (r) => (r.s.rev ? pct((r.s.wages / r.s.rev) * 100) : "–") },
          { key: "w", label: "Odpisy", num: true, val: (r) => r.s.wo, show: (r) => c.money(r.s.wo) }, { key: "l", label: "Ztráty", num: true, val: (r) => r.loss, show: (r) => c.money(r.loss) }, { key: "h", label: "Kč / hod.", num: true, val: (r) => (r.s.hours ? r.s.rev / r.s.hours : 0), show: (r) => (r.s.hours ? c.money(r.s.rev / r.s.hours) : "–") },
          { key: "v", label: "Výsledek", num: true, val: (r) => r.s.result, show: (r) => <span className={r.s.result < 0 ? "rz-down" : ""}>{c.money(r.s.result)}</span> }]} /></div>
      </Panel>
    </div>
  );
}

/* ---------- Reporty pro nadřízené ---------- */
const REP_TYPES = ["Denní report", "Týdenní report", "Měsíční report", "Report výsledků prodejny", "Report zaměstnanců", "Report provozních problémů"];
export function buildRzReport(c: RzCtx, st: RzState, type: string): RzReport {
  const per: Per = type === "Denní report" ? "Den" : type === "Týdenní report" ? "Týden" : "Měsíc";
  const r = range(c, per), s = sumOf(c, r.a, r.b), p = sumOf(c, r.pa, r.pb), plan = planSum(c, st, r.a, r.b), M = c.money, sec: RepSection[] = [];
  const diff = (a: number, b: number) => (b ? `${a >= b ? "+" : "−"} ${Math.abs(((a - b) / b) * 100).toFixed(1).replace(".", ",")} %` : "–");
  const results = (): RepSection => ({ h: "Výsledky", text: s.rev ? `Obrat ${M(s.rev)}${p.rev ? `, ${diff(s.rev, p.rev)} proti: ${r.prev}` : ""}.${plan ? ` Plán je splněný na ${pct((s.rev / plan) * 100)}.` : ""}` : "V tomto období zatím nejsou žádné tržby.",
    head: ["Ukazatel", "Skutečnost", "Srovnání", "Rozdíl"], rows: [["Obrat", M(s.rev), p.rev ? M(p.rev) : "–", diff(s.rev, p.rev)], ["Plán obratu", plan ? M(plan) : "nenastaven", "–", plan ? diff(s.rev, plan) : "–"], ["Zákazníků", s.cust, p.cust || "–", diff(s.cust, p.cust)], ["Náklady na zaměstnance", M(s.wages), p.wages ? M(p.wages) : "–", diff(s.wages, p.wages)], ["Obrat na odpracovanou hodinu", s.hours ? M(s.rev / s.hours) : "–", p.hours ? M(p.rev / p.hours) : "–", s.hours && p.hours ? diff(s.rev / s.hours, p.rev / p.hours) : "–"], ["Odpisy", M(s.wo), p.wo ? M(p.wo) : "–", diff(s.wo, p.wo)], ["Provozní výsledek", M(s.result), p.n ? M(p.result) : "–", "–"]] });
  const days = (): RepSection => ({ h: "Přehled po dnech", text: "", head: ["Den", "Obrat", "Zákazníků", "Mzdy", "Odpisy"], rows: c.recs.filter((x) => x.day >= r.a && x.day <= r.b).map((x) => [c.dateOf(x.day), M(x.revenue), x.customers, M(x.wages), M(x.writeOffs)]) });
  const people = (full: boolean): RepSection => ({ h: "Zaměstnanci", text: `Na směně je teď ${pl(c.people.filter((x) => x.duty).length, "člověk", "lidé", "lidí")}. Nepřítomných je ${c.staffRows.filter((x) => x.status !== "Aktivní").length}.`, ...(full ? { head: ["Jméno", "Zařazení", "Poměr", "Hodin tento měsíc", "Výkon", "Stav"], rows: c.staffRows.map((x) => [x.name, x.role, x.contract, Math.round(x.hours), pct(x.perf), x.status]) } : {}) });
  const faults = (): RepSection => { const l = st.faults.filter((x) => x.state !== "Vyřešeno" || (x.closed ?? 0) >= r.a); return { h: "Technické závady", text: l.length ? `Otevřených závad: ${l.filter((x) => x.state !== "Vyřešeno").length}.` : "Žádné závady.", ...(l.length ? { head: ["Závada", "Místo", "Priorita", "Nahlášeno", "Stav"], rows: l.map((x) => [x.title, x.place, x.prio, c.dateOf(x.day), x.state]) } : {}) }; };
  const checks = (): RepSection => { const l = st.checks.filter((x) => x.day >= r.a); return { h: "Kontroly prodejny", text: l.length ? `Průměrný výsledek ${pct(l.reduce((n, x) => n + x.score, 0) / l.length)}.` : "V tomto období neproběhla žádná vnitřní kontrola.", ...(l.length ? { head: ["Oblast", "Datum", "Provedl(a)", "Výsledek", "Nedostatky"], rows: l.map((x) => [x.area, c.dateOf(x.day), nameOf(c, x.who), `${x.score} %`, x.items.filter((i) => i.ok === false).map((i) => i.t).join("; ") || "–"]) } : {}) }; };
  const tasks = (): RepSection => { const l = st.tasks.filter((x) => x.state !== "Dokončeno" || (x.closed ?? 0) >= r.a); return { h: "Úkoly", text: l.length ? `Dokončeno ${l.filter((x) => x.state === "Dokončeno").length}, otevřeno ${l.filter((x) => x.state !== "Dokončeno").length}, po termínu ${l.filter((x) => x.state !== "Dokončeno" && x.due < c.day).length}.` : "Žádné úkoly.", ...(l.length ? { head: ["Úkol", "Odpovědný", "Termín", "Stav"], rows: l.slice(0, 40).map((x) => [x.title, nameOf(c, x.who), c.dateOf(x.due), x.state]) } : {}) }; };
  const closing = (): RepSection => { const l = c.closings.filter((x) => x.day >= r.a && x.day <= r.b); return { h: "Večerní uzávěrky a trezor", text: `V trezoru je ${M(c.safe)}. ${l.length ? `Uzávěrek: ${l.length}, bez otevřených věcí ${l.filter((x) => !x.open.length).length}, rozdíl pokladen celkem ${M(l.reduce((n, x) => n + x.handed - x.expected, 0))}.` : "V tomto období zatím žádná uzávěrka."}`, ...(l.length ? { head: ["Den", "Potvrdil(a)", "Mělo být", "Předáno", "V trezoru", "Otevřené věci"], rows: l.map((x) => [c.dateOf(x.day), x.by || "nepotvrzeno", M(x.expected), M(x.handed), M(x.stored), x.open.join("; ") || "–"]) } : {}) }; };
  const ops = (): RepSection => ({ h: "Aktuální provozní problémy", text: c.issues.length ? c.issues.map((x) => `– ${x.text}`).join("\n") : "V tuto chvíli bez problémů." });
  if (type === "Report zaměstnanců") sec.push(people(true)); else if (type === "Report provozních problémů") sec.push(ops(), closing(), faults(), checks(), tasks());
  else if (type === "Report výsledků prodejny") sec.push(results(), days());
  else { sec.push(results()); if (per !== "Den") sec.push(days()); sec.push(people(false), ops(), closing(), faults(), checks(), tasks()); }
  sec.push({ h: "Komentář manažera", text: "" });
  return { id: uid(), type, title: type, period: per === "Den" ? c.dateOf(c.day) : `${c.dateOf(Math.max(1, r.a))} – ${c.dateOf(r.b)}`, day: c.day, time: c.clock, state: "Koncept", sections: sec };
}
const reportHtml = (r: RzReport) => r.sections.filter((s) => !s.off && (s.text.trim() || s.rows?.length)).map((s) => `<h2>${esc(s.h)}</h2>${s.text.trim() ? `<p>${esc(s.text).replace(/\n/g, "<br>")}</p>` : ""}${s.head && s.rows ? table(s.head, s.rows) : ""}`).join("");
function ReportsPageRz({ c, st, set, onBoss }: { c: RzCtx; st: RzState; set: RzSet; onBoss: (text: string) => void }) {
  const [id, setId] = useState<string | null>(null), [prev, setPrev] = useState(false), [ty, setTy] = useState("");
  const r = st.reports.find((x) => x.id === id);
  const upd = (p: Partial<RzReport>) => set((s) => ({ ...s, reports: s.reports.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
  const sec = (i: number, p: Partial<RepSection>) => r && upd({ sections: r.sections.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const list = st.reports.filter((x) => !ty || x.type === ty);
  if (r) return (
    <div className="rz"><Panel title={r.title} sub={`${r.period} · vytvořeno ${c.dateOf(r.day)} ${r.time}`} right={<button className="skip-button" onClick={() => setId(null)}>← Zpět na seznam</button>}>
      <div className="rz-bar" style={{ marginBottom: 14 }}>
        <span className="rz-seg"><button className={!prev ? "on" : ""} onClick={() => setPrev(false)}>Úpravy</button><button className={prev ? "on" : ""} onClick={() => setPrev(true)}>Náhled</button></span>
        <Tag t={r.state} /><span className="sp" />
        <button className="skip-button" onClick={() => upd({ state: r.state === "Hotový" ? "Koncept" : "Hotový" })}>{r.state === "Hotový" ? "Vrátit do konceptu" : "Označit jako hotový"}</button>
        <button className="skip-button" onClick={() => c.print(esc(r.title), `${esc(c.store)} · ${esc(r.period)}`, reportHtml(r))}>🖨 Tisk / uložit do PDF</button>
        <button className="start-button" disabled={!!r.sent} onClick={() => { onBoss(`${r.title} (${r.period}):\n${r.sections.filter((x) => !x.off && x.text.trim()).map((x) => `${x.h}: ${x.text.trim()}`).join("\n")}`.slice(0, 1800)); upd({ sent: at(c), state: "Hotový" }); c.notice("Report je poslaný Tomášovi na WhatsApp."); }}>{r.sent ? `Posláno ${r.sent}` : "Poslat Tomášovi"}</button>
      </div>
      {prev ? <div style={{ border: "1px solid #e4e7ec", borderRadius: 10, padding: "26px 28px", maxWidth: 820, margin: "0 auto", background: "#fff" }}>
        <h2 style={{ margin: 0, fontSize: 21, color: "#101828" }}>{r.title}</h2><p style={{ color: "#667085", margin: "4px 0 16px" }}>{c.store} · {r.period}</p>
        {r.sections.filter((s) => !s.off && (s.text.trim() || s.rows?.length)).map((s, i) => <section key={i} style={{ marginBottom: 18 }}><h3 style={{ fontSize: 15, marginBottom: 6 }}>{s.h}</h3>{s.text.trim() && <p style={{ whiteSpace: "pre-wrap", margin: "0 0 8px" }}>{s.text}</p>}{s.head && s.rows && <div className="rz-tw l"><table><thead><tr>{s.head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{s.rows.map((x, j) => <tr key={j}>{x.map((y, k) => <td key={k}>{y}</td>)}</tr>)}</tbody></table></div>}</section>)}
      </div> : <div className="rz-form">
        <label className="w">Název reportu<input value={r.title} onChange={(e) => upd({ title: e.target.value })} /></label>
        {r.sections.map((s, i) => <div key={i} className="w" style={{ opacity: s.off ? 0.55 : 1, display: "grid", gap: 6 }}>
          <div className="rz-bar"><input aria-label="Nadpis části" style={{ flex: 1, fontWeight: 700 }} value={s.h} onChange={(e) => sec(i, { h: e.target.value })} /><label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={!s.off} onChange={(e) => sec(i, { off: !e.target.checked })} />v reportu</label></div>
          <textarea aria-label={`Text: ${s.h}`} value={s.text} onChange={(e) => sec(i, { text: e.target.value })} placeholder={s.h === "Komentář manažera" ? "Tvoje shrnutí pro nadřízeného…" : ""} />
          {s.rows && <small>K téhle části patří tabulka z dat hry ({pl(s.rows.length, "řádek", "řádky", "řádků")}), uvidíš ji v náhledu.</small>}</div>)}
        <div className="w"><button className="skip-button" onClick={() => upd({ sections: [...r.sections, { h: "Nová část", text: "" }] })}>＋ Přidat část</button></div>
      </div>}
    </Panel></div>);
  return (
    <div className="rz">
      <Panel title="Vytvořit report" sub="Čísla se vyplní ze skutečných dat hry. Texty pak upravíš, zkontroluješ v náhledu a uložíš do PDF.">
        <div className="rz-bar">{REP_TYPES.map((t) => <button key={t} className="skip-button" onClick={() => { const n = buildRzReport(c, st, t); set((s) => ({ ...s, reports: [n, ...s.reports].slice(0, 60) })); setPrev(false); setId(n.id); }}>＋ {t}</button>)}</div>
      </Panel>
      <Panel title="Uložené reporty" right={<select value={ty} onChange={(e) => setTy(e.target.value)} aria-label="Filtr typu"><option value="">Všechny typy</option>{REP_TYPES.map((x) => <option key={x}>{x}</option>)}</select>}>
        {!list.length ? <div className="rz-empty">Zatím žádný report.</div> : <DataTable rows={list} id={(x) => x.id} search="Hledat report…" word="reportů" onRow={(x) => { setPrev(x.state === "Hotový"); setId(x.id); }} cols={[
          { key: "n", label: "Report", val: (x) => x.title, show: (x) => <strong>{x.title}</strong> }, { key: "p", label: "Období", val: (x) => x.period, noSort: true }, { key: "d", label: "Vytvořeno", val: (x) => x.day * 10000 + Number(x.time.replace(":", "")), show: (x) => `${c.dateOf(x.day)} ${x.time}` },
          { key: "o", label: "Tomášovi", val: (x) => x.sent ?? "", show: (x) => x.sent ?? "neposláno" }, { key: "s", label: "Stav", val: (x) => x.state, show: (x) => <Tag t={x.state} /> }]}
          menu={(x) => [{ label: "Otevřít", run: () => { setPrev(false); setId(x.id); } }, { label: "Tisk / uložit do PDF", run: () => c.print(esc(x.title), `${esc(c.store)} · ${esc(x.period)}`, reportHtml(x)) }, { label: "Smazat", bad: true, run: async () => { if (await askConfirm("Smazat report?")) set((s) => ({ ...s, reports: s.reports.filter((y) => y.id !== x.id) })); } }]} />}
      </Panel>
    </div>
  );
}

/* ---------- Cvičné situace ---------- */
// Trénink rozhodování. Nemění tržby, lidi ani zboží – od skutečných záznamů je oddělený fialovým rámečkem a štítkem.
const DRILLS: { k: string; icon: string; text: string; opts: { t: string; pts: number; why: string }[] }[] = [
  { k: "Nečekaná absence zaměstnance", icon: "♙", text: "V 5:40 volá pekař, že má horečku a na ranní nedorazí. Za 20 minut má jít do pece první vlna.", opts: [{ t: "Zavolat člověka se zaučenou pekárnou, který má dnes volno a splní odpočinek 11 hodin", pts: 3, why: "Pekárna pojede a dodržíš zákoník práce." }, { t: "K peci postavit pokladního bez zaučení", pts: 0, why: "Riziko popálení i spáleného zboží a navíc ti chybí pokladna." }, { t: "Pustit jen poloviční vlnu s vedoucím směny a dál shánět náhradu", pts: 2, why: "Regál nebude prázdný, ale vedoucí ti chybí jinde." }] },
  { k: "Nedostatek personálu na pokladnách", icon: "₭", text: "Pátek 16:30, otevřené dvě pokladny, ve frontě dvanáct lidí a na samoobsluze svítí tři kontrolky.", opts: [{ t: "Stáhnout z doplňování lidi, kteří umí na pokladnu, a jednoho poslat na samoobsluhu", pts: 3, why: "Fronta zmizí nejrychleji, regály počkají." }, { t: "Počkat, špička za hodinu opadne", pts: 0, why: "Zákazníci nechají košíky stát a odejdou." }, { t: "Sednout si na pokladnu sám", pts: 2, why: "Pomůže to, ale chvíli nikdo neřídí směnu." }] },
  { k: "Zpožděná dodávka", icon: "🚚", text: "Řidič hlásí nehodu na D3, ranní závoz přijede až ve 13:00 místo v 6:00.", opts: [{ t: "Doplnit z aptzasu, přesunout lidi na odpoledne a říct to vedoucím", pts: 3, why: "Krám bude vypadat slušně a na palety budeš mít lidi." }, { t: "Nechat ranní směnu čekat na rampě", pts: 0, why: "Zaplatíš hodiny za nic a odpoledne bude chybět síla." }, { t: "Půjčit si nejnutnější čerstvé z vedlejší prodejny", pts: 2, why: "Dobré na MOPRO, ale samo o sobě to den nezachrání." }] },
  { k: "Nedostatek zboží", icon: "▣", text: "Máslo z letáku je v 10:00 vyprodané, další závoz je až zítra ráno.", opts: [{ t: "Dát cedulku s omluvou a termínem, nabídnout náhradu a zkusit převod od okolní prodejny", pts: 3, why: "Zákazník ví, na čem je, a ty něco opravdu děláš." }, { t: "Nechat prázdné místo bez vysvětlení", pts: 0, why: "Prázdné místo s letákovou cenou = stížnosti." }, { t: "Místo zakrýt jiným zbožím", pts: 1, why: "Vypadá to líp, ale zákazníci hledají dál a cenovka nesedí." }] },
  { k: "Zvýšený nápor zákazníků", icon: "↗", text: "Den před svátkem v 9:00 je v prodejně dvojnásobek lidí, dochází vozíky i pečivo.", opts: [{ t: "Všechny pokladny otevřít, jednoho člověka na vozíky a pekaři přidat vlnu", pts: 3, why: "Řešíš všechna tři úzká místa zároveň." }, { t: "Zavřít na chvíli vchod", pts: 0, why: "Přijdeš o tržby a naštveš lidi venku." }, { t: "Jen otevřít další pokladny", pts: 2, why: "Fronta zmizí, ale pečivo dojde." }] },
  { k: "Technická závada", icon: "⚠", text: "Chladicí pult s masem hlásí 9 °C, zboží je v něm podle záznamu necelou hodinu.", opts: [{ t: "Maso hned přesunout do kilcky, změřit teplotu, zapsat ji a volat servis", pts: 3, why: "Zboží je v bezpečí a máš doklad pro SZPI." }, { t: "Počkat, jestli se teplota srovná sama", pts: 0, why: "Maso se zkazí a prodej by byl nebezpečný." }, { t: "Všechno rovnou odepsat", pts: 1, why: "Bezpečné, ale zbytečná ztráta. Nejdřív změř teplotu zboží." }] },
  { k: "Neúspěšná kontrola prodejny", icon: "✚", text: "Inspektorka SZPI našla dva jogurty po datu a chybějící zápis teplot. Protokol je na stole.", opts: [{ t: "Prošlé hned stáhnout, projít celý úsek, zapsat teploty a zadat úkoly s termínem", pts: 3, why: "Náprava na místě a prevence, ať se to neopakuje." }, { t: "Svalit to na směnu a protokol nepodepsat", pts: 0, why: "Za prodejnu odpovídáš ty a spor nález nezmění." }, { t: "Stáhnout jen ty dva jogurty", pts: 1, why: "Příčina zůstala. Příště jich bude víc." }] },
];
function DrillsPage({ c, st, set }: { c: RzCtx; st: RzState; set: RzSet }) {
  const [id, setId] = useState<string | null>(null);
  const x = st.drills.find((d) => d.id === id), def = x ? DRILLS.find((d) => d.k === x.kind) : undefined;
  const upd = (p: Partial<Drill>, text?: string) => set((s) => ({ ...s, drills: s.drills.map((d) => (d.id === id ? { ...d, ...p, log: text ? [...d.log, { at: at(c), text }] : d.log } : d)) }));
  const gen = (k?: string) => {
    const pool = DRILLS.filter((d) => !st.drills.slice(0, 3).some((y) => y.kind === d.k)), d = k ? DRILLS.find((y) => y.k === k)! : pool[Math.floor(Math.random() * pool.length)];
    const n: Drill = { id: uid(), kind: d.k, day: c.day, time: c.clock, who: "", state: "Otevřená", note: "", log: [{ at: at(c), text: "Cvičná situace vygenerována" }] };
    set((s) => ({ ...s, drills: [n, ...s.drills].slice(0, 60) })); setId(n.id);
  };
  const closed = st.drills.filter((d) => d.state === "Uzavřená"), pts = closed.reduce((n, d) => n + (DRILLS.find((y) => y.k === d.kind)?.opts[d.pickIdx ?? 0]?.pts ?? 0), 0);
  return (
    <div className="rz">
      <div className="rz-sim"><b>SIMULACE.</b> Tyhle situace jsou jen cvičení. Nemění tržby, zboží ani lidi a nepočítají se do reportů. Skutečné události prodejny najdeš v Přehledu, Případech a Závadách.</div>
      <Panel title="Cvičné situace" sub={closed.length ? `Vyřešeno ${closed.length}, získáno ${pts} z ${closed.length * 3} bodů` : "Zkus si rozhodnutí nanečisto"} right={<button className="start-button" onClick={() => gen()}>⚄ Náhodná situace</button>}>
        <div className="rz-bar" style={{ marginBottom: 14 }}>{DRILLS.map((d) => <button key={d.k} className="skip-button" onClick={() => gen(d.k)}>{d.icon} {d.k}</button>)}</div>
        {!st.drills.length ? <div className="rz-empty">Zatím žádná. Vyber situaci nahoře, nebo si nech vygenerovat náhodnou.</div> : <div className="rz-list">{st.drills.map((d) => (
          <button key={d.id} className="rz-row" style={{ borderStyle: "dashed", borderColor: "#b692f6" }} onClick={() => setId(d.id)}><span><strong>{d.kind}</strong><small>{c.dateOf(d.day)} {d.time}{d.who ? ` · odpovídá ${nameOf(c, d.who)}` : ""}</small></span><span className="rz-tags"><span className="rz-tag" style={{ background: "#ebe9fe", color: "#53389e" }}>SIMULACE</span><Tag t={d.state} /></span></button>))}</div>}
      </Panel>
      {x && def && <Modal title={`${def.icon} ${def.k}`} onClose={() => setId(null)}>
        <div className="rz-sim"><b>SIMULACE</b> · cvičná situace</div><p style={{ margin: 0, fontSize: 14 }}>{def.text}</p>
        <div className="rz-form"><label>Kdo za řešení odpovídá{x.state === "Uzavřená" ? <b>{nameOf(c, x.who)}</b> : <WhoSelect c={c} value={x.who} empty="Vyber člověka" onChange={(who) => upd({ who }, `Odpovídá: ${nameOf(c, who)}`)} />}</label></div>
        <div className="rz-list">{def.opts.map((o, i) => { const on = x.pickIdx === i; return <button key={i} className="rz-row" disabled={x.state !== "Otevřená"} style={on ? { borderColor: "#7f56d9", background: "#f9f5ff" } : undefined} onClick={() => upd({ pickIdx: i, state: "Řeší se" }, `Zvolené řešení: ${o.t}`)}><span><strong>{o.t}</strong>{x.state !== "Otevřená" && <small>{o.why}</small>}</span>{x.state !== "Otevřená" ? <Tag t={`${o.pts} / 3`} k={o.pts === 3 ? "Dokončeno" : o.pts ? "Vysoká" : "Urgentní"} /> : <span />}</button>; })}</div>
        {x.state !== "Otevřená" && <label style={{ display: "grid", gap: 4 }}>Co si z toho odnést<textarea value={x.note} readOnly={x.state === "Uzavřená"} onChange={(e) => upd({ note: e.target.value })} /></label>}
        <div className="rz-bar">{x.state === "Řeší se" && <button className="start-button" disabled={!x.who} title={x.who ? "" : "Nejdřív vyber, kdo odpovídá"} onClick={() => { upd({ state: "Uzavřená" }, "Situace uzavřena"); setId(null); }}>✓ Uzavřít situaci</button>}{x.state === "Řeší se" && !x.who && <small>Ještě vyber, kdo za řešení odpovídá.</small>}<span className="sp" /><button className="skip-button" onClick={() => { set((s) => ({ ...s, drills: s.drills.filter((d) => d.id !== x.id) })); setId(null); }}>Smazat</button></div>
        <LogList log={x.log} />
      </Modal>}
    </div>
  );
}

/* ---------- Profil zaměstnance: hlavička, směny a poznámky ---------- */
export type RzProfileUi = { c: RzCtx; st: RzState; set: RzSet; photos: RzPhotos; setPhotos: (fn: (p: RzPhotos) => RzPhotos) => void; onTask: (id: string) => void; leaves: { employeeId: string; from: number; to: number; state: string; reason: string }[] };
const autoNo = (id: string) => { let h = 7; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return `14${String(h % 100000).padStart(5, "0")}`; };
export const PROFILE_TABS = ["Přehled", "Směny a absence", "Smlouva a mzda", "Školení", "Hodnocení", "Poznámky a historie"] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];
export function ProfileHead({ ui, id, name, hired, ids, go, tab, setTab }: { ui: RzProfileUi; id: string; name: string; hired: number; ids: { id: string; name: string }[]; go: (id: string) => void; tab: ProfileTab; setTab: (t: ProfileTab) => void }) {
  const { c, st, set, photos, setPhotos } = ui, pic = photos[`e:${id}`], i = ids.findIndex((x) => x.id === id);
  const [no, setNo] = useState<string | null>(null);
  const me = c.people.find((x) => x.id === id), row = c.staffRows.find((x) => x.name === name);
  const cur = st.people[id]?.no ?? autoNo(id), openT = st.tasks.filter((t) => t.who === id && t.state !== "Dokončeno").length;
  const save = () => { if (no != null && no.trim()) set((s) => ({ ...s, people: { ...s.people, [id]: { ...s.people[id], no: no.trim().slice(0, 12) } } })); setNo(null); };
  return (
    <div className="rz" style={{ marginTop: 22 }}><style>{RZ_CSS}</style>
      <div className="panel subpage-panel">
        <div className="rz-bar" style={{ marginBottom: 14 }}>
          <button className="skip-button" disabled={i <= 0} onClick={() => go(ids[i - 1].id)}>← Předchozí</button>
          <select value={id} aria-label="Přepnout zaměstnance" style={{ flex: "0 1 260px" }} onChange={(e) => go(e.target.value)}>{ids.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <button className="skip-button" disabled={i < 0 || i >= ids.length - 1} onClick={() => go(ids[i + 1].id)}>Další →</button><span className="sp" /><button className="skip-button" onClick={() => ui.onTask(id)}>☑ Zadat úkol</button></div>
        <div className="pf">
          <div className="rz-pic">{pic ? <img src={pic} alt={name} /> : name.split(" ").map((x) => x[0]).slice(0, 2).join("")}</div>
          <div><h2>{name}</h2>
            <div className="rz-bar" style={{ marginTop: 5 }}><Tag t={me?.duty ? "Na směně" : me?.present ? "Mimo směnu" : row?.status ?? "Nepřítomný"} k={me?.duty ? "Dokončeno" : me?.present ? "Nízká" : "Vysoká"} />{openT > 0 && <Tag t={pl(openT, "otevřený úkol", "otevřené úkoly", "otevřených úkolů")} k="Normální" />}</div>
            <dl>
              <div><dt>Pozice</dt><dd>{row?.role ?? "bez zařazení"}</dd></div><div><dt>Pracovní poměr</dt><dd>{row?.contract ?? "–"}</dd></div><div><dt>Nástup</dt><dd>{c.dateOf(hired)}</dd></div>
              <div><dt>Osobní číslo</dt><dd>{no == null ? <>{cur} <button className="text-button" style={{ padding: 0 }} onClick={() => setNo(cur)}>Upravit</button></> : <><input autoFocus aria-label="Osobní číslo" style={{ width: 110 }} value={no} onChange={(e) => setNo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); }} /> <button className="text-button" onClick={save}>Uložit</button></>}</dd></div>
              <div><dt>Hodin tento měsíc</dt><dd>{Math.round(row?.hours ?? 0)}</dd></div><div><dt>Výkon</dt><dd>{row ? pct(row.perf) : "–"}</dd></div></dl></div>
          <div className="rz-bar"><label className="rz-up-btn">{pic ? "Změnit fotku" : "Přidat fotku"}<input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) shrink(f, 200, true).then((u) => setPhotos((p) => ({ ...p, [`e:${id}`]: u }))).catch(() => c.notice("Fotku se nepodařilo načíst.")); }} /></label>{pic && <button className="text-button" onClick={() => setPhotos((p) => { const n = { ...p }; delete n[`e:${id}`]; return n; })}>Odebrat</button>}</div>
        </div>
        <div className="seg-tabs" role="tablist" style={{ margin: "18px 0 -16px" }}>{PROFILE_TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} className={`seg-tab${tab === t ? " on" : ""}`} onClick={() => setTab(t)}>{t}</button>)}</div>
      </div></div>
  );
}
export function ProfileShifts({ ui, id, att }: { ui: RzProfileUi; id: string; att: Record<string, Record<string, { h: number; s: string; shift?: string }>> }) {
  const { c } = ui, [kind, setKind] = useState("Vše");
  const all = Object.entries(att).map(([d, m]) => ({ d: Number(d), a: m[id] })).filter((x) => x.a && (x.a.h > 0 || !/^Mimo|^Volno/.test(x.a.s))).sort((a, b) => b.d - a.d);
  const rows = all.filter((x) => kind === "Vše" || (kind === "Směny") === (x.a.h > 0)), ls = ui.leaves.filter((l) => l.employeeId === id).sort((a, b) => b.from - a.from);
  return (
    <div className="rz"><Panel title="Historie směn a docházka" sub={`${all.filter((x) => x.a.h > 0).length} směn, ${all.filter((x) => !x.a.h).length} dní nepřítomnosti`} right={<span className="rz-seg">{["Vše", "Směny", "Absence"].map((x) => <button key={x} className={kind === x ? "on" : ""} onClick={() => setKind(x)}>{x}</button>)}</span>}>
      {!rows.length ? <div className="rz-empty">Žádné záznamy.</div> : <DataTable rows={rows} id={(x) => String(x.d)} word="záznamů" sort={{ key: "d", desc: true }} cols={[{ key: "d", label: "Den", val: (x) => x.d, show: (x) => c.dateOf(x.d) }, { key: "s", label: "Směna", val: (x) => x.a.shift ?? "–" }, { key: "h", label: "Hodin", num: true, val: (x) => x.a.h }, { key: "t", label: "Stav", val: (x) => x.a.s }]} />}</Panel>
      <Panel title="Dovolená a volno">{!ls.length ? <div className="rz-empty">Žádné žádosti.</div> : <div className="rz-tw l"><table><thead><tr><th>Od</th><th>Do</th><th>Důvod</th><th>Stav</th></tr></thead><tbody>{ls.slice(0, 30).map((l, i) => <tr key={i}><td>{c.dateOf(l.from)}</td><td>{c.dateOf(l.to)}</td><td>{l.reason}</td><td>{l.state}</td></tr>)}</tbody></table></div>}</Panel></div>
  );
}
export function ProfileNotes({ ui, id }: { ui: RzProfileUi; id: string }) {
  const { c, st, set } = ui, [t, setT] = useState(""), notes = st.people[id]?.notes ?? [];
  const put = (n: NonNullable<RzPerson["notes"]>) => set((s) => ({ ...s, people: { ...s.people, [id]: { ...s.people[id], notes: n } } }));
  return (
    <div className="rz"><Panel title="Interní poznámky" sub="Vidíš je jen ty, zaměstnanec ne.">
      <form className="rz-bar" onSubmit={(e) => { e.preventDefault(); if (!t.trim()) return; put([{ id: uid(), day: c.day, text: t.trim() }, ...notes].slice(0, 50)); setT(""); }}><input style={{ flex: "1 1 220px" }} value={t} onChange={(e) => setT(e.target.value)} placeholder="Nová poznámka…" aria-label="Nová poznámka" /><button className="start-button" type="submit" disabled={!t.trim()}>Přidat</button></form>
      {notes.map((n) => <div key={n.id} className="rz-item"><span style={{ whiteSpace: "pre-wrap" }}><small style={{ color: "#667085" }}>{c.dateOf(n.day)}</small><br />{n.text}</span><button className="text-button" onClick={() => put(notes.filter((x) => x.id !== n.id))}>Smazat</button></div>)}</Panel></div>
  );
}

/* ---------- Odznaky v menu a hlavní stránka ---------- */
export const rzBadge = (s: RzState, t: RzTab, day: number): number =>
  t === "Úkoly" ? s.tasks.filter((x) => x.state === "Čeká na kontrolu" || (x.state !== "Dokončeno" && x.due < day)).length
    : t === "Závady" ? s.faults.filter((x) => x.state === "Čeká na kontrolu" || (x.state === "Nahlášeno" && !x.who)).length : 0;
export function RizeniPage(p: {
  tab: RzTab; c: RzCtx; st: RzState; set: RzSet; photos: RzPhotos; setPhotos: (fn: (x: RzPhotos) => RzPhotos) => void;
  equip: (RzEquip & { cost: number; tech: boolean })[]; techOnDuty: boolean; techName: string; onService: (id: string) => void; onTech: (id: string) => void; onPay: (n: number, text: string) => void;
  onBoss: (text: string) => void; onPraise: (who: string, title: string) => void; newFor?: string; onNewUsed: () => void;
}) {
  const { c, st, set } = p;
  return (<><style>{RZ_CSS}</style>
    {p.tab === "Úkoly" ? <TasksPage key={p.newFor ?? ""} c={c} st={st} set={set} onPraise={p.onPraise} newFor={p.newFor} onNewUsed={p.onNewUsed} />
      : p.tab === "Kontroly prodejny" ? <ChecksPage c={c} st={st} set={set} photos={p.photos} setPhotos={p.setPhotos} />
      : p.tab === "Závady" ? <FaultsPage c={c} st={st} set={set} equip={p.equip} techOnDuty={p.techOnDuty} techName={p.techName} onService={p.onService} onTech={p.onTech} onPay={p.onPay} />
      : p.tab === "Oznámení" ? <NoticesPage c={c} st={st} set={set} />
      : p.tab === "Reporty nadřízeným" ? <ReportsPageRz c={c} st={st} set={set} onBoss={p.onBoss} />
      : <DrillsPage c={c} st={st} set={set} />}</>);
}
