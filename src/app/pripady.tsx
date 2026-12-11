"use client";
/* ---------- Případy: žádosti lidí, stížnosti zákazníků, špatné zboží a akční dny ----------
 * Každý případ vzniká z toho, co se ve hře opravdu stalo (rozpis, docházka, pečení, fronty, sklad, akce),
 * má stopy, podle kterých se dá dohledat příčina, a volby se skutečným dopadem.
 * Některé volby jsou „vyšetřovací“ (🔍) – přidají stopu a případ zůstane otevřený.
 * Opravy, které se projeví až později, se sledují (např. příští stejný den v týdnu) a vyhodnotí podle dat. */
import { useState } from "react";

export type CaseKind = "lide" | "zakaznik" | "zbozi" | "akce";
export type CaseState = "open" | "watch" | "solved" | "failed";
export type CaseClue = { icon: string; text: string; tone?: "bad" | "good" | "info" };
export type CaseChoice = { key: string; label: string; hint?: string; off?: string; step?: boolean };
export type CaseVal = string | number | boolean | undefined;
export type Case = {
  id: string;
  kind: CaseKind;
  type: string; // druh případu (volno, vymena, pecivo, fronta…)
  day: number;
  h: number;
  from: string; // kdo s tím přišel
  title: string;
  text: string; // co říká / píše
  clues: CaseClue[];
  choices: CaseChoice[];
  state: CaseState;
  dueAbs?: number; // do kdy je potřeba rozhodnout (herní hodina) – pak se rozhodne samo
  dueText?: string;
  picked?: string[];
  result?: string;
  good?: boolean;
  watch?: { abs: number; text: string };
  data: Record<string, CaseVal>;
  repeat?: number; // kolikátý návrat stejného problému
  xp?: number;
  closedDay?: number;
};
export type CasesState = { list: Case[]; seen: string[]; last?: number }; // last = poslední zpracovaná herní hodina
export const EMPTY_CASES: CasesState = { list: [], seen: [] };
export const isCases = (x: unknown): boolean => {
  const s = x as Partial<CasesState> | null;
  return !!s && typeof s === "object" && Array.isArray(s.list) && Array.isArray(s.seen);
};

export const KIND_META: Record<CaseKind, { icon: string; label: string; color: string; bg: string }> = {
  lide: { icon: "♙", label: "Lidé", color: "#3538cd", bg: "#eef4ff" },
  zakaznik: { icon: "☹", label: "Zákazníci", color: "#b42318", bg: "#fef3f2" },
  zbozi: { icon: "▣", label: "Zboží", color: "#b54708", bg: "#fffaeb" },
  akce: { icon: "🏷", label: "Akční dny", color: "#067647", bg: "#ecfdf3" },
};

export const CASES_CSS = `
.cs-top { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.cs-stat { border: 1px solid #eaecf0; border-radius: 10px; padding: 8px 12px; background: #fff; min-width: 110px; }
.cs-stat b { display: block; font-size: 20px; }
.cs-stat span { font-size: 12px; color: #667085; }
.cs-filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.cs-filters button { border: 1px solid #d0d5dd; background: #fff; border-radius: 999px; padding: 4px 12px; font: inherit; font-size: 13px; cursor: pointer; color: #344054; }
.cs-filters button.on { background: #101828; color: #fff; border-color: #101828; }
.cs-card { border: 1px solid #eaecf0; border-radius: 12px; background: #fff; padding: 14px; margin-bottom: 12px; }
.cs-card.urgent { border-color: #fda29b; box-shadow: 0 0 0 3px #fef3f2; }
.cs-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 6px; }
.cs-kind { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; }
.cs-title { font-weight: 700; font-size: 15px; }
.cs-meta { color: #667085; font-size: 12px; }
.cs-due { margin-left: auto; font-size: 12px; font-weight: 700; color: #b42318; background: #fef3f2; border-radius: 999px; padding: 2px 8px; }
.cs-text { background: #f8fafc; border-left: 3px solid #d0d5dd; border-radius: 6px; padding: 8px 10px; font-size: 13.5px; margin: 6px 0 10px; white-space: pre-line; }
.cs-clues { margin: 0 0 10px; padding: 0; list-style: none; }
.cs-clues li { display: flex; gap: 8px; font-size: 13px; padding: 4px 0; border-top: 1px dashed #edf0f4; }
.cs-clues li:first-child { border-top: 0; }
.cs-clues li.bad { color: #b42318; }
.cs-clues li.good { color: #067647; }
.cs-clues .ic { width: 18px; text-align: center; flex: none; }
.cs-sub { font-size: 11px; font-weight: 700; letter-spacing: .3px; color: #667085; text-transform: uppercase; margin: 8px 0 4px; }
.cs-choices { display: grid; gap: 6px; }
.cs-choice { text-align: left; border: 1px solid #d0d5dd; background: #fff; border-radius: 9px; padding: 8px 10px; font: inherit; cursor: pointer; }
.cs-choice:hover:not(:disabled) { background: #f9fafb; border-color: #98a2b3; }
.cs-choice:disabled { color: #98a2b3; cursor: default; background: #f9fafb; }
.cs-choice b { display: block; font-size: 13.5px; }
.cs-choice span { display: block; font-size: 12px; color: #667085; margin-top: 2px; }
.cs-choice.step { border-style: dashed; }
.cs-row { display: grid; grid-template-columns: 26px minmax(0, 1fr) auto; gap: 8px; align-items: start; padding: 8px 0; border-top: 1px solid #edf0f4; font-size: 13px; }
.cs-row:first-child { border-top: 0; }
.cs-res-good { color: #067647; font-weight: 700; }
.cs-res-bad { color: #b42318; font-weight: 700; }
.cs-empty { color: #667085; font-size: 13px; padding: 10px 0; }
`;

const FILTERS: { key: "all" | CaseKind; label: string }[] = [
  { key: "all", label: "Vše" },
  { key: "lide", label: "♙ Lidé" },
  { key: "zakaznik", label: "☹ Zákazníci" },
  { key: "zbozi", label: "▣ Zboží" },
  { key: "akce", label: "🏷 Akční dny" },
];

export function CasesPage(props: {
  st: CasesState; day: number; absHour: number; dateOf: (d: number) => string;
  onChoose: (id: string, key: string) => void; onGo: (page: string) => void;
}) {
  const { st, day, absHour, dateOf } = props;
  const [filter, setFilter] = useState<"all" | CaseKind>("all");
  const pass = (c: Case) => filter === "all" || c.kind === filter;
  const open = st.list.filter((c) => c.state === "open" && pass(c)).sort((a, b) => (a.dueAbs ?? 1e9) - (b.dueAbs ?? 1e9) || b.day * 24 + b.h - (a.day * 24 + a.h));
  const watch = st.list.filter((c) => c.state === "watch" && pass(c)).sort((a, b) => (a.watch?.abs ?? 0) - (b.watch?.abs ?? 0));
  const closed = st.list.filter((c) => (c.state === "solved" || c.state === "failed") && pass(c)).sort((a, b) => (b.closedDay ?? b.day) - (a.closedDay ?? a.day)).slice(0, 25);
  const week = st.list.filter((c) => (c.state === "solved" || c.state === "failed") && (c.closedDay ?? c.day) > day - 7);
  const good = week.filter((c) => c.good).length;
  const xpWeek = week.reduce((n, c) => n + (c.xp ?? 0), 0);
  const left = (abs: number) => {
    const h = abs - absHour;
    return h <= 0 ? "teď" : h < 24 ? `zbývá ${h} h` : `zbývá ${Math.round(h / 24)} ${Math.round(h / 24) === 1 ? "den" : Math.round(h / 24) < 5 ? "dny" : "dní"}`;
  };
  const meta = (c: Case) => `${c.from} · ${c.day === day ? "dnes" : c.day === day - 1 ? "včera" : dateOf(c.day)} ${String(c.h).padStart(2, "0")}:00${c.repeat ? ` · vrátilo se ${c.repeat}×` : ""}`;
  const kindPill = (k: CaseKind) => <span className="cs-kind" style={{ background: KIND_META[k].bg, color: KIND_META[k].color }}>{KIND_META[k].icon} {KIND_META[k].label}</span>;

  return (
    <>
      <div className="cs-top">
        <div className="cs-stat"><b>{st.list.filter((c) => c.state === "open").length}</b><span>čeká na tebe</span></div>
        <div className="cs-stat"><b>{st.list.filter((c) => c.state === "watch").length}</b><span>sleduje se</span></div>
        <div className="cs-stat"><b>{week.length ? `${good}/${week.length}` : "–"}</b><span>vyřešeno dobře (7 dní)</span></div>
        <div className="cs-stat"><b style={{ color: xpWeek >= 0 ? "#067647" : "#b42318" }}>{xpWeek > 0 ? "+" : ""}{xpWeek}</b><span>XP z případů (7 dní)</span></div>
      </div>
      <div className="cs-filters">
        {FILTERS.map((f) => (
          <button key={f.key} className={filter === f.key ? "on" : ""} onClick={() => setFilter(f.key)}>
            {f.label}{f.key !== "all" ? ` (${st.list.filter((c) => c.kind === f.key && c.state === "open").length})` : ""}
          </button>
        ))}
      </div>

      {open.length === 0 && <div className="panel subpage-panel"><div className="cs-empty">Teď nic nečeká. Nové případy přicházejí během dne – z rozpisu, pečení, front, závozu a akcí.</div></div>}
      {open.map((c) => (
        <div key={c.id} className={`cs-card${c.dueAbs != null && c.dueAbs - absHour <= 2 ? " urgent" : ""}`}>
          <div className="cs-head">
            {kindPill(c.kind)}
            <span className="cs-title">{c.title}</span>
            {c.dueAbs != null && <span className="cs-due">⏱ {c.dueText ?? ""} · {left(c.dueAbs)}</span>}
          </div>
          <div className="cs-meta">{meta(c)}</div>
          <div className="cs-text">„{c.text}“</div>
          {c.clues.length > 0 && <>
            <div className="cs-sub">Stopy – co víš</div>
            <ul className="cs-clues">
              {c.clues.map((k, i) => <li key={i} className={k.tone === "bad" ? "bad" : k.tone === "good" ? "good" : ""}><span className="ic">{k.icon}</span><span>{k.text}</span></li>)}
            </ul>
          </>}
          <div className="cs-sub">Co uděláš?</div>
          <div className="cs-choices">
            {c.choices.map((ch) => {
              const used = !!c.picked?.includes(ch.key);
              return (
                <button key={ch.key} className={`cs-choice${ch.step ? " step" : ""}`} disabled={!!ch.off || used} onClick={() => props.onChoose(c.id, ch.key)}>
                  <b>{ch.step ? "🔍 " : ""}{ch.label}{used ? " ✓" : ""}</b>
                  {(ch.off || ch.hint) && <span>{ch.off ?? ch.hint}</span>}
                </button>
              );
            })}
          </div>
          {c.data.go && <div style={{ marginTop: 8 }}><button className="skip-button" onClick={() => props.onGo(String(c.data.go))}>Otevřít {String(c.data.goLabel ?? c.data.go)} →</button></div>}
        </div>
      ))}

      {watch.length > 0 && (
        <div className="panel subpage-panel">
          <div className="panel-heading"><div><h2>Sleduje se</h2><p>Opravu jsi udělal(a) – jestli zabrala, ukáže se podle skutečných dat.</p></div></div>
          {watch.map((c) => (
            <div key={c.id} className="cs-row">
              <span>{KIND_META[c.kind].icon}</span>
              <span><b>{c.title}</b><br /><span className="cs-meta">{c.result}</span><br /><span style={{ fontSize: 12 }}>👀 {c.watch?.text}</span></span>
              <span className="cs-meta">{c.watch ? left(c.watch.abs) : ""}</span>
            </div>
          ))}
        </div>
      )}

      <div className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Uzavřené případy</h2></div></div>
        {closed.length === 0 && <div className="cs-empty">Zatím nic uzavřeného.</div>}
        {closed.map((c) => (
          <div key={c.id} className="cs-row">
            <span>{c.good ? "✅" : "❌"}</span>
            <span><b>{c.title}</b> <span className="cs-meta">· {dateOf(c.closedDay ?? c.day)}</span><br /><span className={c.good ? "cs-res-good" : "cs-res-bad"} style={{ fontWeight: 400 }}>{c.result}</span></span>
            <span className="cs-meta" style={{ color: (c.xp ?? 0) >= 0 ? "#067647" : "#b42318", fontWeight: 700 }}>{c.xp ? `${c.xp > 0 ? "+" : ""}${c.xp} XP` : ""}</span>
          </div>
        ))}
      </div>
    </>
  );
}
