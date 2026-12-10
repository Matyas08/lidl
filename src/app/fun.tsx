"use client";

// Etapa 5 – aby to víc bavilo: denní výzvy, odznaky, známka za den a „šichta“ (15 minut naplno).
// Vyhodnocení drží page.tsx (zná stav prodejny); tady jsou typy, seznamy a obrazovky.

import { useEffect, useState } from "react";

export type ChallengeId = "pekarna18" | "noExpired" | "woUnder" | "minigame2" | "talks" | "haccp" | "clean20" | "fixes" | "phone" | "shelves";
export const CHALLENGES: Record<ChallengeId, { text: string; icon: string; when: string }> = {
  pekarna18: { text: "V 18:00 není v pekárně žádné prázdné místo", icon: "🥐", when: "18:00" },
  noExpired: { text: "Večer není v regálech nic prošlého", icon: "📅", when: "21:00" },
  woUnder: { text: "Odpisy prodejny dnes pod 600 Kč", icon: "🗑", when: "21:00" },
  minigame2: { text: "Odehraj aspoň 2 minihry", icon: "🎮", when: "do 21:00" },
  talks: { text: "Nikdo nečeká na rozhovor (aspoň jeden vyřeš)", icon: "💬", when: "21:00" },
  haccp: { text: "Deník teplot vyplněný ráno i večer", icon: "🌡", when: "21:00" },
  clean20: { text: "Ve 20:00 je podlaha čistá", icon: "🧽", when: "20:00" },
  fixes: { text: "Žádná korektura docházky nečeká", icon: "🕒", when: "21:00" },
  phone: { text: "Žádný zmeškaný hovor", icon: "📞", when: "21:00" },
  shelves: { text: "V 15:00 je prázdných nejvýš 5 položek", icon: "🛒", when: "15:00" },
};
export type Grade = { day: number; grade: string; score: number; notes: string[] };
export type FunState = {
  ch: Record<string, { ids: ChallengeId[]; res: Partial<Record<ChallengeId, boolean>> }>;
  grades: Grade[]; badges: Record<string, number>; shifts: { day: number; score: number; done: number; total: number }[]; seen: string[];
};
export const EMPTY_FUN: FunState = { ch: {}, grades: [], badges: {}, shifts: [], seen: [] };
export const isFun = (x: unknown) => !!x && typeof x === "object" && !!(x as FunState).ch && Array.isArray((x as FunState).grades);

export const FUN_BADGES: { id: string; name: string; icon: string; text: string; xp: number }[] = [
  { id: "vyzvy3", name: "Hattrick", icon: "🎯", text: "Všechny 3 denní výzvy za jeden den", xp: 15 },
  { id: "vyzvy-tyden", name: "Týden ve formě", icon: "🔥", text: "7 dní po sobě aspoň 2 splněné výzvy", xp: 40 },
  { id: "znamka-a", name: "Jednička", icon: "🅰", text: "Den se známkou A", xp: 15 },
  { id: "znamka-5a", name: "Premiant", icon: "🏆", text: "Pětkrát známka A", xp: 50 },
  { id: "sichta", name: "Šichta jak má být", icon: "⚡", text: "Šichta – všechny úkoly za 15 minut", xp: 25 },
  { id: "minihry-10", name: "Sám za všechny", icon: "🎮", text: "Odehraných 10 miniher", xp: 20 },
];

// Výzvy na den – vždy 3, vybrané podle dne (každý den jiné).
export function challengesFor(day: number): ChallengeId[] {
  const all = Object.keys(CHALLENGES) as ChallengeId[];
  let h = day * 2654435761 >>> 0;
  const out: ChallengeId[] = [];
  while (out.length < 3) {
    h = (Math.imul(h ^ (h >>> 15), 2246822519) + 7) >>> 0;
    const c = all[h % all.length];
    if (!out.includes(c)) out.push(c);
  }
  return out;
}
export const gradeOf = (score: number) => (score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 45 ? "D" : score >= 30 ? "E" : "F");
const GRADE_COLOR: Record<string, string> = { A: "#067647", B: "#2e7d32", C: "#b54708", D: "#c4320a", E: "#b42318", F: "#7a271a" };

export function GradeBadge({ g, big }: { g: string; big?: boolean }) {
  return <span aria-label={`Známka ${g}`} style={{ display: "inline-grid", placeItems: "center", width: big ? 72 : 34, height: big ? 72 : 34, borderRadius: big ? 20 : 10, background: GRADE_COLOR[g] ?? "#344054", color: "#fff", fontWeight: 900, fontSize: big ? 40 : 18, boxShadow: "inset 0 -4px 0 rgb(0 0 0 / 15%)" }}>{g}</span>;
}

export type ShiftTask = { id: string; text: string; icon: string; done: boolean; go: () => void; goLabel: string };

export function FunPage({ st, day, nameDay, onStartShift, shiftRunning, mgPlays }: {
  st: FunState; day: number; nameDay: (d: number) => string; onStartShift: () => void; shiftRunning: boolean; mgPlays: number;
}) {
  const today = st.ch[String(day)];
  const last = [...st.grades].sort((a, b) => b.day - a.day);
  const sec = (title: string, sub: string, body: React.ReactNode) => (
    <section className="panel" style={{ marginBottom: 16 }}><div className="panel-heading"><div><h2>{title}</h2><p>{sub}</p></div></div>{body}</section>
  );
  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16, marginBottom: 16 }}>
        <section className="panel">
          <div className="panel-heading"><div><h2>Dnešní výzvy</h2><p>Každá splněná výzva +10 XP, všechny tři +10 navíc.</p></div></div>
          {(today?.ids ?? challengesFor(day)).map((id) => {
            const r = today?.res[id];
            return (
              <div key={id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "10px 0", borderTop: "1px solid #f2f4f7" }}>
                <span style={{ fontSize: 24 }} aria-hidden="true">{CHALLENGES[id].icon}</span>
                <span style={{ flex: 1 }}><b>{CHALLENGES[id].text}</b><br /><small style={{ color: "#667085" }}>vyhodnotí se {CHALLENGES[id].when}</small></span>
                <span style={{ fontWeight: 800, fontSize: 13, color: r === true ? "#067647" : r === false ? "#b42318" : "#667085" }}>{r === true ? "✓ splněno" : r === false ? "✗ nevyšlo" : "běží"}</span>
              </div>);
          })}
        </section>
        <section className="panel" style={{ background: "linear-gradient(135deg, #0f172a, #1e3a8a)", color: "#fff", border: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: ".08em", opacity: 0.8 }}>ŠICHTA</div>
          <h2 style={{ color: "#fff", margin: "4px 0" }}>15 minut naplno</h2>
          <p style={{ color: "rgb(255 255 255 / 80%)" }}>Dostaneš seznam toho, co teď na prodejně hoří – prázdné regály, fronta, ovoce, palety, lidi, telefon. Stihni co nejvíc, než doběhne čas. Na konci známka a XP.</p>
          <button className="start-button" style={{ background: "#fff", color: "#1d4ed8" }} disabled={shiftRunning} onClick={onStartShift}>{shiftRunning ? "Šichta běží…" : "Začít šichtu"}</button>
          {st.shifts.length > 0 && <div style={{ marginTop: 10, fontSize: 13, opacity: 0.85 }}>Nejlepší šichta: {Math.max(...st.shifts.map((s) => s.score))} b. · odehráno {st.shifts.length}×</div>}
        </section>
      </div>
      {sec("Známky za dny", "Každý večer ve 21:00 dostaneš vysvědčení: výzvy, obsazení směn, prázdné regály, odpisy a lidi.",
        last.length ? <div style={{ display: "grid", gap: 8 }}>{last.slice(0, 10).map((g) => (
          <div key={g.day} style={{ display: "flex", gap: 12, alignItems: "center", padding: "6px 0", borderTop: "1px solid #f2f4f7" }}>
            <GradeBadge g={g.grade} /><span style={{ width: 90, fontWeight: 700 }}>{nameDay(g.day)}</span><span style={{ width: 60, color: "#667085" }}>{g.score} b.</span>
            <span style={{ flex: 1, fontSize: 13, color: "#475467" }}>{g.notes.join(" · ")}</span>
          </div>))}</div> : <div className="empty-employees">První známku dostaneš dnes ve 21:00.</div>)}
      {sec("Odznaky", `Získáno ${FUN_BADGES.filter((b) => st.badges[b.id]).length} z ${FUN_BADGES.length} · odehráno miniher: ${mgPlays}`,
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>{FUN_BADGES.map((b) => {
          const got = st.badges[b.id];
          return (
            <div key={b.id} style={{ border: "1px solid #e4e8ef", borderRadius: 12, padding: 12, background: got ? "#fffaeb" : "#f9fafb", opacity: got ? 1 : 0.6 }}>
              <div style={{ fontSize: 28, filter: got ? undefined : "grayscale(1)" }} aria-hidden="true">{b.icon}</div>
              <b>{b.name}</b><div style={{ fontSize: 12.5, color: "#475467" }}>{b.text}</div>
              <div style={{ fontSize: 12, marginTop: 4, color: got ? "#067647" : "#667085", fontWeight: 700 }}>{got ? `získáno ${nameDay(got)}` : `+${b.xp} XP`}</div>
            </div>);
        })}</div>)}
    </div>
  );
}

// Lišta šichty: odpočet a úkoly (hotové se odškrtávají samy podle stavu prodejny).
export function ShiftBar({ startedAt, tasks, onEnd }: { startedAt: number; tasks: ShiftTask[]; onEnd: (done: number, total: number) => void }) {
  const [, tick] = useState(0);
  const [open, setOpen] = useState(true);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t); }, []);
  const left = Math.max(0, 15 * 60 - Math.floor((Date.now() - startedAt) / 1000));
  const done = tasks.filter((t) => t.done).length;
  useEffect(() => { if (left <= 0 || (tasks.length && done === tasks.length)) onEnd(done, tasks.length); }, [left, done, tasks.length, onEnd]);
  return (
    <div className="shift-bar" role="region" aria-label="Šichta">
      <div className="shift-head" onClick={() => setOpen((v) => !v)}>
        <b>⚡ Šichta</b><span className="shift-clock">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
        <span>{done}/{tasks.length}</span><span aria-hidden="true">{open ? "▾" : "▴"}</span>
      </div>
      {open && (
        <div className="shift-list">
          {tasks.map((t) => (
            <div key={t.id} className={`shift-task${t.done ? " done" : ""}`}>
              <span aria-hidden="true">{t.done ? "✅" : t.icon}</span><span style={{ flex: 1 }}>{t.text}</span>
              {!t.done && <button onClick={t.go}>{t.goLabel}</button>}
            </div>
          ))}
          <button className="shift-stop" onClick={() => onEnd(done, tasks.length)}>Ukončit šichtu</button>
        </div>
      )}
    </div>
  );
}

export const FUN_CSS = `
.shift-bar{position:fixed;right:96px;bottom:18px;z-index:2300;width:min(360px,calc(100vw - 24px));border-radius:16px;overflow:hidden;background:#0f172a;color:#fff;box-shadow:0 16px 40px rgb(0 0 0/.35)}
.shift-head{display:flex;gap:10px;align-items:center;padding:12px 14px;cursor:pointer;background:linear-gradient(90deg,#1d4ed8,#7c3aed)}
.shift-head b{flex:1}.shift-clock{font-variant-numeric:tabular-nums;font-weight:900;font-size:18px}
.shift-list{display:flex;flex-direction:column;gap:6px;padding:10px;max-height:50vh;overflow:auto}
.shift-task{display:flex;gap:8px;align-items:center;font-size:13px;padding:8px;border-radius:10px;background:rgb(255 255 255/.06)}
.shift-task.done{opacity:.55;text-decoration:line-through}
.shift-task button{border:0;border-radius:8px;padding:6px 10px;font:inherit;font-weight:700;background:#fff;color:#1d4ed8;cursor:pointer;min-height:36px}
.shift-stop{margin-top:4px;border:1px solid rgb(255 255 255/.3);background:transparent;color:#fff;border-radius:10px;padding:8px;font:inherit;cursor:pointer}
`;
