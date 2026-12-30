"use client";

/* ======================================================================
   EXCEL – Docházka → záložka „Excel“
   1) XlGrid: tabulka směn, která se ovládá jako Excel (šipky, psaní do buňky, kopírování, vkládání, zpět)
   2) parseCell: převod napsaného textu („6-14:30“, „R“, „D“, „N“) na směnu, dovolenou nebo nemoc
   3) saveXlsx / makeWorkbook: opravdový soubor .xlsx s pěti listy – bez další knihovny, package.json se nemění
   Pravidla (odpočinek 11 h, limity, dovolené) hlídá page.tsx, tenhle soubor o hře nic neví.
   ====================================================================== */

import { useEffect, useRef, useState } from "react";

/* ---------- Co je v buňce napsané ---------- */
export type XlParsed =
  | { k: "clear" } | { k: "leave" } | { k: "sick" }
  | { k: "time"; from: string; to: string }
  | { k: "shift"; name: string }
  | { k: "lc"; from: string; to: string; base?: { k: "time"; from: string; to: string } | { k: "shift"; name: string } } // školení na logistickém centru, base = směna k němu
  | { k: "err"; t: string };

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const two = (n: number) => String(n).padStart(2, "0");
const XL_LC = /^(?:(.+?)\s*[+,&;]?\s*)?(?:\bs(?=$|[\s\d])|\bskol[a-z]*|\blc\b)\s*(?:na )?(?:lc\b)?\s*(.*)$/; // „š“, „š 8-12“, „6-14:30 + š 8-12“, „školení 8-12“
const XL_LC_DAY = 360; // od 6 hodin je školení na celý den (stejně jako v Dovolených)
const XL_MAX_MIN = 12.5 * 60; // 12 h práce + pauza; delší čas je skoro vždy překlep

export function parseCell(text: string, names: string[]): XlParsed {
  const s = plain(text).replace(/\s+/g, " ");
  if (!s || /^[-–—.]$/.test(s) || s === "volno") return { k: "clear" };
  const lc = s.match(XL_LC);
  if (lc) {
    const time: XlParsed = lc[2] ? parseCell(lc[2], []) : { k: "time", from: "08:00", to: "16:00" };
    if (time.k !== "time") return { k: "err", t: `u školení „${text.trim()}“ nerozumím času, napiš třeba Š 8-12` };
    const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const len = min(time.to) - min(time.from);
    if (len <= 0) return { k: "err", t: "školení musí skončit ten samý den" };
    if (!lc[1]) return { k: "lc", from: time.from, to: time.to };
    const base = parseCell(lc[1], names);
    if (base.k !== "time" && base.k !== "shift") return base.k === "err" ? base : { k: "err", t: "ke školení jde připsat jen směna" };
    if (len >= XL_LC_DAY) return { k: "err", t: "školení na 6 hodin a víc je na celý den, směnu k němu nepiš" };
    return { k: "lc", from: time.from, to: time.to, base };
  }
  if (s === "d" || s.startsWith("dov")) return { k: "leave" };
  if (s === "n" || s.startsWith("nem")) return { k: "sick" };
  const m = s.match(/^(\d{1,2})(?:[:.]?(\d{2}))?(?: ?h)?(?: ?[-–—] ?| do | )(\d{1,2})(?:[:.]?(\d{2}))?(?: ?h)?$/);
  if (m) {
    const h1 = Number(m[1]), m1 = Number(m[2] ?? 0), h2 = Number(m[3]) === 24 ? 0 : Number(m[3]), m2 = Number(m[4] ?? 0);
    if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) return { k: "err", t: `„${text.trim()}“ není platný čas` };
    const len = (h2 * 60 + m2 - h1 * 60 - m1 + 1440) % 1440;
    if (!len) return { k: "err", t: "začátek a konec jsou stejné" };
    if (len > XL_MAX_MIN) return { k: "err", t: `${two(h1)}:${two(m1)}–${two(h2)}:${two(m2)} je ${String(Math.round(len / 6) / 10).replace(".", ",")} h, směna může mít nejvíc 12 h` };
    return { k: "time", from: `${two(h1)}:${two(m1)}`, to: `${two(h2)}:${two(m2)}` };
  }
  const hits = /^[a-z]/.test(s) ? names.filter((n) => plain(n).startsWith(s)) : [];
  if (hits.length === 1) return { k: "shift", name: hits[0] };
  if (hits.length > 1) return { k: "err", t: `„${text.trim()}“ sedí na víc směn (${hits.join(", ")}), napiš víc písmen` };
  return { k: "err", t: `„${text.trim()}“ neznám. Napiš čas (6-14:30), ${names.slice(0, 3).map((n) => n.charAt(0).toUpperCase()).join(", ") || "název směny"}, D, N nebo Š 8-12` };
}

/* ---------- Tabulka ---------- */
export type XlCell = { t: string[]; raw: string; cls: string; title: string; warn?: boolean; lock?: boolean };
export type XlCol = { d: number; top: string; sub: string; we: boolean; today: boolean };
export type XlRow = { id: string; name: string; sub: string; cls: string; cells: XlCell[]; sums: { t: string; bad?: boolean }[] };
export type XlGroup = { t: string; rows: XlRow[] };
export type XlOp = { id: string; d: number; text: string };
export type XlFoot = { t: string; sub: string; cells: { t: string; bad: boolean; title: string }[] };

export const XL_CSS = `
.xl-bar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; border: 1px solid #d0d5dd; border-bottom: 0; background: #f9fafb; padding: 8px 10px; border-radius: 8px 8px 0 0; min-height: 52px; box-sizing: border-box; }
.xl-who { font-size: 13px; font-weight: 700; color: #101828; min-width: 190px; }
.xl-who small { display: block; font-weight: 500; color: #475467; font-size: 12px; }
.xl-bar input { font: inherit; font-size: 16px; width: 150px; border: 1px solid #98a2b3; border-radius: 6px; padding: 5px 8px; background: #fff; color: #101828; }
.xl-bar button { font: inherit; font-size: 13px; font-weight: 600; min-height: 34px; padding: 0 11px; border: 1px solid #d0d5dd; border-radius: 6px; background: #fff; color: #344054; cursor: pointer; }
.xl-bar button:hover:not(:disabled) { background: #eef4ff; } .xl-bar button:disabled, .xl-bar input:disabled { opacity: .5; cursor: not-allowed; }
.xl-wrap { overflow: auto; max-height: 72vh; border: 1px solid #d0d5dd; background: #fff; outline: none; }
.xl-wrap:focus-visible { box-shadow: 0 0 0 2px #1d6f42; }
.xl-t { border-collapse: separate; border-spacing: 0; font-size: 12px; color: #101828; font-variant-numeric: tabular-nums; width: max-content; min-width: 100%; user-select: none; -webkit-user-select: none; }
.xl-t th, .xl-t td { border-right: 1px solid #e4e7ec; border-bottom: 1px solid #e4e7ec; padding: 0 6px; height: 34px; box-sizing: border-box; background: #fff; text-align: center; white-space: nowrap; }
.xl-t thead th { position: sticky; top: 0; z-index: 3; background: #f2f4f7; color: #344054; font-weight: 700; font-size: 12px; }
.xl-t thead th small { display: block; font-weight: 500; font-size: 11px; color: #475467; }
.xl-t thead th.we { background: #e4e7ec; } .xl-t thead th.today { background: #1d6f42; color: #fff; } .xl-t thead th.today small { color: #fff; }
.xl-t .xl-n { position: sticky; left: 0; z-index: 2; text-align: left; width: 172px; min-width: 172px; max-width: 172px; overflow: hidden; text-overflow: ellipsis; font-weight: 600; border-right: 1px solid #98a2b3; }
.xl-t thead .xl-n { z-index: 4; }
.xl-n small { display: block; font-size: 11px; font-weight: 500; color: #475467; overflow: hidden; text-overflow: ellipsis; }
.xl-t .xl-n.k-dpp { background: #f4f0ff; } .xl-t .xl-n.k-dpc { background: #e8f8f7; } .xl-t .xl-n.k-ext { background: #fff1e3; }
.xl-t .xl-g td { height: 26px; text-align: left; background: #eaecf0; font-weight: 700; color: #344054; }
.xl-t .xl-g td span { position: sticky; left: 6px; }
.xl-c { cursor: cell; position: relative; min-width: 92px; } .xl-t.m .xl-c { min-width: 50px; padding: 0 3px; font-size: 11px; line-height: 1.2; }
.xl-c.we { background: #f9fafb; }
.xl-c.R { background: #fef0c7; color: #7a2e0e; } .xl-c.O { background: #dbeafe; color: #003e85; } .xl-c.X { background: #ede9fe; color: #4c1d95; } .xl-c.off { background: #fee4e2; color: #912018; font-weight: 700; }
.xl-c.lock { cursor: default; } .xl-c.past { opacity: .72; }
.xl-c.warn::after { content: ""; position: absolute; top: 0; right: 0; border: 5px solid; border-color: #b42318 #b42318 transparent transparent; }
.xl-c.in { box-shadow: inset 0 0 0 100px rgba(29,111,66,.13); } .xl-c.at { box-shadow: inset 0 0 0 2px #1d6f42; }
.xl-c input { position: absolute; inset: 0; width: 100%; height: 100%; min-width: 92px; box-sizing: border-box; border: 2px solid #1d6f42; font: inherit; font-size: 13px; padding: 0 5px; background: #fff; color: #101828; outline: none; z-index: 2; }
.xl-t .xl-s { font-weight: 700; background: #f9fafb; } .xl-t .xl-s.bad { color: #b42318; }
.xl-t tfoot td { background: #f9fafb; color: #344054; } .xl-t tfoot td.bad { background: #fee4e2; color: #912018; font-weight: 700; }
.xl-msg { margin: 8px 0 0; padding: 0; list-style: none; font-size: 13px; display: grid; gap: 3px; }
.xl-msg .bad { color: #b42318; } .xl-msg .warn { color: #93370d; } .xl-msg .ok { color: #067647; }
.xl-link { border: 1px solid #a6d5b9; background: #f3fbf6; border-radius: 8px; padding: 12px 14px; margin-bottom: 12px; display: grid; gap: 10px; font-size: 13px; line-height: 1.5; color: #344054; }
.xl-link p { margin: 0; max-width: 820px; } .xl-link p.ok { color: #067647; font-weight: 700; } .xl-link p.bad { color: #b42318; font-weight: 700; } .xl-link p.wait { font-weight: 700; } .xl-link p.warn { color: #93370d; font-weight: 700; }
.xl-link ul { margin: 0; padding: 0; list-style: none; display: grid; gap: 6px; } .xl-link li { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; } .xl-link li span { flex: 0 1 380px; min-width: 200px; } .xl-link small { color: #475467; font-size: 12px; }
.xl-link button { font: inherit; font-weight: 600; min-height: 34px; padding: 0 12px; margin-right: 8px; border: 1px solid #d0d5dd; border-radius: 6px; background: #fff; color: #344054; cursor: pointer; } .xl-link li button { margin: 0; min-width: 142px; } .xl-link button.go { background: #1d6f42; border-color: #1d6f42; color: #fff; }
@media (max-width: 600px) { .xl-t .xl-n { width: 116px; min-width: 116px; max-width: 116px; } .xl-who { flex-basis: 100%; } }
`;

function EditBox({ start, label, onDone, onCancel }: { start: string; label: string; onDone: (text: string, move: "down" | "right" | "left" | null) => void; onCancel: () => void }) {
  const [text, setText] = useState(start);
  const done = useRef(false);
  const end = (move: "down" | "right" | "left" | null) => { if (!done.current) { done.current = true; onDone(text, move); } };
  return (
    <input autoFocus aria-label={label} value={text} autoComplete="off" onChange={(e) => setText(e.target.value)}
      onMouseDown={(e) => e.stopPropagation()} onCopy={(e) => e.stopPropagation()} onPaste={(e) => e.stopPropagation()}
      onBlur={() => end(null)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") { e.preventDefault(); end("down"); }
        else if (e.key === "Tab") { e.preventDefault(); end(e.shiftKey ? "left" : "right"); }
        else if (e.key === "Escape") { done.current = true; onCancel(); }
      }} />
  );
}

export function XlGrid({ cols, groups, foot, sumHeads, month, quick, onApply, onUndo, canUndo, msgs }: {
  cols: XlCol[]; groups: XlGroup[]; foot: XlFoot[]; sumHeads: string[]; month: boolean;
  quick: { t: string; v: string; title: string }[];
  onApply: (ops: XlOp[]) => void; onUndo: () => void; canUndo: boolean;
  msgs: { k: "ok" | "warn" | "bad"; t: string }[];
}) {
  const rows = groups.flatMap((g) => g.rows);
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ id: string; c: number } | null>(null); // aktivní buňka
  const [to, setTo] = useState<{ id: string; c: number } | null>(null); // druhý roh výběru
  const [edit, setEdit] = useState<string | null>(null); // null = needituje se, jinak počáteční text
  const drag = useRef(false);
  const [bar, setBar] = useState<string | null>(null);
  useEffect(() => { const up = () => { drag.current = false; }; window.addEventListener("mouseup", up); return () => window.removeEventListener("mouseup", up); }, []);

  // Měsíc se otevře rovnou u dneška, ne na začátku.
  useEffect(() => {
    const w = box.current, th = w?.querySelector<HTMLElement>("th.today");
    if (w && th) w.scrollLeft = Math.max(0, th.offsetLeft - 172 - th.offsetWidth * 2);
  }, []);

  const ri = (id: string) => rows.findIndex((r) => r.id === id);
  const aR = at ? ri(at.id) : -1;
  const cur = at && aR >= 0 && at.c < cols.length ? { r: aR, c: at.c } : null;
  const tR = to ? ri(to.id) : -1;
  const far = cur && to && tR >= 0 && to.c < cols.length ? { r: tR, c: to.c } : cur;
  const rng = cur && far ? { r0: Math.min(cur.r, far.r), r1: Math.max(cur.r, far.r), c0: Math.min(cur.c, far.c), c1: Math.max(cur.c, far.c) } : null;
  const cell = cur ? rows[cur.r].cells[cur.c] : null;
  const count = rng ? (rng.r1 - rng.r0 + 1) * (rng.c1 - rng.c0 + 1) : 0;

  const focus = () => box.current?.focus({ preventScroll: true });
  const show = (r: number, c: number) => requestAnimationFrame(() => box.current?.querySelector(`[data-k="${r}-${c}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }));
  const go = (r: number, c: number, extend = false) => {
    const R = Math.max(0, Math.min(rows.length - 1, r)), C = Math.max(0, Math.min(cols.length - 1, c));
    if (!rows[R]) return;
    if (extend) setTo({ id: rows[R].id, c: C }); else { setAt({ id: rows[R].id, c: C }); setTo(null); }
    setBar(null);
    show(R, C);
  };
  const each = (fn: (row: XlRow, c: number, r: number) => void) => { if (rng) for (let r = rng.r0; r <= rng.r1; r++) for (let c = rng.c0; c <= rng.c1; c++) fn(rows[r], c, r); };
  const fill = (text: string) => { const ops: XlOp[] = []; each((row, c) => ops.push({ id: row.id, d: cols[c].d, text })); if (ops.length) onApply(ops); };
  const startEdit = (text: string) => { if (cell && !cell.lock) { setTo(null); setEdit(text); } };

  const onKey = (e: React.KeyboardEvent) => {
    if (edit !== null) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (canUndo) onUndo(); return; }
    if (mod && e.key.toLowerCase() === "a") { e.preventDefault(); if (rows.length) { setAt({ id: rows[0].id, c: 0 }); setTo({ id: rows[rows.length - 1].id, c: cols.length - 1 }); } return; }
    const step: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (step[e.key]) {
      e.preventDefault();
      const from = e.shiftKey ? far : cur;
      if (!from) go(0, 0); else go(from.r + step[e.key][0], from.c + step[e.key][1], e.shiftKey);
      return;
    }
    if (!cur || mod || e.altKey) return;
    if (e.key === "Enter") { e.preventDefault(); go(cur.r + (e.shiftKey ? -1 : 1), cur.c); }
    else if (e.key === "Home") { e.preventDefault(); go(cur.r, 0); }
    else if (e.key === "End") { e.preventDefault(); go(cur.r, cols.length - 1); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); fill(""); }
    else if (e.key === "F2") { e.preventDefault(); startEdit(cell?.raw ?? ""); }
    else if (e.key.length === 1 && e.key !== " ") { e.preventDefault(); startEdit(e.key); }
  };
  const onCopy = (e: React.ClipboardEvent) => {
    if (!rng || edit !== null) return;
    e.preventDefault();
    const lines: string[] = [];
    for (let r = rng.r0; r <= rng.r1; r++) lines.push(rows[r].cells.slice(rng.c0, rng.c1 + 1).map((x) => x.raw).join("\t"));
    e.clipboardData.setData("text/plain", lines.join("\n"));
  };
  const onPaste = (e: React.ClipboardEvent) => {
    if (!rng || edit !== null) return;
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain").replace(/\r/g, "").replace(/\n$/, "");
    const mx = text.split("\n").map((l) => l.split("\t"));
    if (mx.length === 1 && mx[0].length === 1) return fill(mx[0][0]);
    const ops: XlOp[] = [];
    mx.forEach((line, i) => line.forEach((v, j) => {
      const row = rows[rng.r0 + i], col = cols[rng.c0 + j];
      if (row && col) ops.push({ id: row.id, d: col.d, text: v });
    }));
    setAt({ id: rows[rng.r0].id, c: rng.c0 });
    setTo({ id: rows[Math.min(rows.length - 1, rng.r0 + mx.length - 1)].id, c: Math.min(cols.length - 1, rng.c0 + Math.max(...mx.map((l) => l.length)) - 1) });
    if (ops.length) onApply(ops);
  };
  const sendBar = () => { if (bar !== null) { fill(bar); setBar(null); } };

  let r = -1;
  return (
    <div>
      <style>{XL_CSS}</style>
      <div className="xl-bar">
        <span className="xl-who">{cur ? <>{count > 1 ? `Vybráno ${count} buněk` : rows[cur.r].name}<small>{count > 1 ? "hodnota se zapíše do všech" : cell?.title || `${cols[cur.c].top} ${cols[cur.c].sub}`}</small></> : <>Klikni do buňky<small>a piš jako v Excelu</small></>}</span>
        <input aria-label="Obsah vybrané buňky" placeholder="6:00-14:30" disabled={!cur || (count === 1 && !!cell?.lock)} value={bar ?? (count > 1 ? "" : cell?.raw ?? "")}
          onChange={(e) => setBar(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { sendBar(); focus(); } else if (e.key === "Escape") { setBar(null); focus(); } }} />
        <button disabled={bar === null} onClick={sendBar}>Zapsat</button>
        {quick.map((q) => <button key={q.t} title={q.title} disabled={!cur || (count === 1 && !!cell?.lock)} onClick={() => { fill(q.v); focus(); }}>{q.t}</button>)}
        <button disabled={!canUndo} title="Ctrl+Z" onClick={() => { onUndo(); focus(); }}>↶ Zpět</button>
      </div>
      <div ref={box} className="xl-wrap" tabIndex={0} role="grid" aria-label="Tabulka směn" onKeyDown={onKey} onCopy={onCopy} onPaste={onPaste}>
        <table className={`xl-t ${month ? "m" : ""}`}>
          <thead><tr>
            <th className="xl-n">Zaměstnanec</th>
            {cols.map((c) => <th key={c.d} className={c.today ? "today" : c.we ? "we" : ""}>{c.top}<small>{c.sub}</small></th>)}
            {sumHeads.map((h) => <th key={h}>{h}</th>)}
          </tr></thead>
          {groups.map((g) => (
            <tbody key={g.t}>
              <tr className="xl-g"><td colSpan={cols.length + 1 + sumHeads.length}><span>{g.t}</span></td></tr>
              {g.rows.map((row) => {
                r++;
                const R = r;
                return (
                  <tr key={row.id}>
                    <td className={`xl-n ${row.cls}`} title={`${row.name} · ${row.sub}`}>{row.name}<small>{row.sub}</small></td>
                    {row.cells.map((x, c) => {
                      const on = !!cur && cur.r === R && cur.c === c;
                      const inside = !!rng && count > 1 && R >= rng.r0 && R <= rng.r1 && c >= rng.c0 && c <= rng.c1;
                      return (
                        <td key={cols[c].d} data-k={`${R}-${c}`} title={x.title} aria-selected={on || inside}
                          className={`xl-c ${x.cls} ${cols[c].we ? "we" : ""} ${x.lock ? "lock" : ""} ${x.warn ? "warn" : ""} ${on ? "at" : inside ? "in" : ""}`}
                          onMouseDown={(e) => {
                            if (e.button !== 0) return;
                            e.preventDefault();
                            if (on && !e.shiftKey && count === 1 && !x.lock && edit === null && window.matchMedia("(pointer: coarse)").matches) return startEdit(x.raw); // mobil: druhé ťuknutí = psaní
                            if (document.activeElement instanceof HTMLElement && document.activeElement !== box.current) document.activeElement.blur();
                            focus();
                            drag.current = true;
                            go(R, c, e.shiftKey && !!cur);
                          }}
                          onMouseEnter={() => { if (drag.current && cur) setTo({ id: row.id, c }); }}
                          onDoubleClick={() => startEdit(x.raw)}>
                          {on && edit !== null
                            ? <EditBox start={edit} label={`${row.name}, ${cols[c].top} ${cols[c].sub}`} onCancel={() => { setEdit(null); focus(); }}
                                onDone={(text, move) => {
                                  setEdit(null);
                                  if (text.trim() !== x.raw) onApply([{ id: row.id, d: cols[c].d, text }]);
                                  if (move) { focus(); go(R + (move === "down" ? 1 : 0), c + (move === "right" ? 1 : move === "left" ? -1 : 0)); }
                                }} />
                            : x.t.map((l, i) => <div key={i}>{l}</div>)}
                        </td>
                      );
                    })}
                    {row.sums.map((s, i) => <td key={i} className={`xl-s ${s.bad ? "bad" : ""}`}>{s.t}</td>)}
                  </tr>
                );
              })}
            </tbody>
          ))}
          <tfoot>
            {foot.map((f) => (
              <tr key={f.t}>
                <td className="xl-n">{f.t}<small>{f.sub}</small></td>
                {f.cells.map((x, i) => <td key={i} className={x.bad ? "bad" : ""} title={x.title}>{x.t}</td>)}
                {sumHeads.map((h) => <td key={h} />)}
              </tr>
            ))}
          </tfoot>
        </table>
      </div>
      <ul className="xl-msg" aria-live="polite">{msgs.map((m, i) => <li key={i} className={m.k}>{m.k === "bad" ? "✕" : m.k === "warn" ? "!" : "✓"} {m.t}</li>)}</ul>
    </div>
  );
}

/* ======================================================================
   PROPOJENÍ: hra ukládá tabulky do Supabase, /api/excel je vydává na tajném odkazu.
   Excel (Data → Z webu) nebo Google Tabulky (IMPORTDATA) si je pak samy aktualizují.
   ====================================================================== */
export const XL_LISTS = [
  { k: "smeny", t: "Směny", hint: "tento týden a další 4" },
  { k: "hodiny", t: "Hodiny lidí", hint: "týden, měsíc, limity" },
  { k: "dovolene", t: "Dovolené a nemoci", hint: "od kdy do kdy" },
  { k: "zamestnanci", t: "Zaměstnanci", hint: "dovednosti, školení, zbytek dovolené" },
  { k: "zbozi", t: "Zboží", hint: "krám, aptzas, trvanlivost, odpisy" },
] as const;
// Názvy sloupců (první řádek) se nesmějí měnit podle dne: Excel si je při prvním napojení zapamatuje.
export type XlFeed = { lists: XlLists; file: XlFile };
export type XlLists = Record<(typeof XL_LISTS)[number]["k"], string[][]>;
export type XlLink = {
  db: boolean; on: boolean; token: string; state: { k: "wait" | "ok" | "bad"; t: string };
  onStart: () => void; onStop: () => void | Promise<void>; onRenew: () => void | Promise<void>; onSend: () => void;
};

// Předá tabulky hře hned po vykreslení (skrytá kopie záložky Excel, kterou hra na chvilku otevře).
export function XlFeedOut({ make, onLists }: { make: () => XlFeed; onLists: (l: XlFeed | null) => void }) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    let lists: XlFeed | null = null;
    try { lists = make(); } catch (e) { console.warn("Excel: tabulky se nepovedlo spočítat", e); } // chyba v tabulkách nesmí shodit hru
    onLists(lists);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

// Jednou po vykreslení spustí práci (zápis změn načtených ze souboru).
export function XlRunOnce({ run }: { run: () => void }) {
  const done = useRef(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!done.current) { done.current = true; run(); } }, []);
  return null;
}

export function XlFilePanel({ f }: { f: XlFileUi }) {
  const pick = useRef<HTMLInputElement>(null);
  return (
    <div className="xl-link">
      <p><b>Soubor v počítači – opravuješ v Excelu, hra si to načte</b></p>
      {f.can ? (
        <>
          {f.on && <p className={f.state.k} aria-live="polite">{f.state.t} <small>({f.name})</small></p>}
          {!f.on && f.state.k === "bad" && <p className="bad">{f.state.t}</p>}
          {f.ask && <p className="warn">Chrome chce po novém otevření hry znovu povolit přístup k souboru {f.name}. Vyber „Povolit při každé návštěvě“, ať se příště neptá.</p>}
          {!f.on && !f.ask && <p>Založíš soubor (třeba na Ploše), otevřeš ho v Excelu, přepíšeš směny a dáš Ctrl+S. Hra musí být přitom otevřená v prohlížeči, změny si načte sama.</p>}
          <div>
            {f.ask && <button className="go" onClick={f.onResume}>Obnovit propojení</button>}
            {!f.on && !f.ask && <button className="go" onClick={f.onCreate}>Založit propojený soubor</button>}
            {(f.on || f.ask) && <button onClick={f.onStop}>Vypnout</button>}
          </div>
        </>
      ) : (
        <>
          <p>Automaticky to umí Chrome nebo Edge na počítači. Tady soubor stáhni, uprav, ulož a nahraj zpátky. Načtou se jen buňky, které jsi změnil.</p>
          <div>
            <button className="go" onClick={f.onDownload}>Stáhnout k úpravám</button>
            <button onClick={() => pick.current?.click()}>Nahrát upravený</button>
            <input ref={pick} type="file" accept=".xlsx" hidden aria-label="Upravený soubor Excelu" onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ""; if (x) f.onUpload(x); }} />
          </div>
        </>
      )}
      {f.msgs.length > 0 && <ul className="xl-msg" aria-live="polite" style={{ gap: 3 }}>{f.msgs.map((m, i) => <li key={i} className={m.k} style={{ display: "block" }}>{m.k === "bad" ? "✕" : m.k === "warn" ? "!" : "✓"} {m.t}</li>)}</ul>}
      {f.onUndo && <div><button onClick={f.onUndo}>↶ Vrátit poslední změny z Excelu</button></div>}
    </div>
  );
}

export function XlLinkPanel({ link }: { link: XlLink }) {
  const [copied, setCopied] = useState("");
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const local = /localhost|127\.0\.0\.1/.test(origin);
  const url = (k: string) => `${origin}/api/excel?k=${link.token}&list=${k}`;
  const copy = async (id: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(id); window.setTimeout(() => setCopied((c) => (c === id ? "" : c)), 2000); }
    catch { window.prompt("Zkopíruj odkaz:", text); }
  };
  if (!link.db) return <div className="xl-link"><b>Odkaz jen pro čtení</b>Hra není připojená k Supabase, bez ní Excel nemá odkud brát data.</div>;
  if (!link.on) return (
    <div className="xl-link">
      <p><b>Odkaz jen pro čtení – Excel nebo Google Tabulky, i v mobilu</b></p>
      <p>Hra bude tabulky sama ukládat na tajný odkaz a Excel nebo Google Tabulky si je z něj budou načítat. Změny směn děláš dál tady, v Excelu se jen ukážou.</p>
      <p>Kdo má odkaz, uvidí jména, směny i nemoci. Neposílej ho dál, kdykoliv ho můžeš vyměnit.</p>
      <div><button className="go" onClick={link.onStart}>Zapnout odkaz</button></div>
    </div>
  );
  return (
    <div className="xl-link">
      <p><b>Odkaz jen pro čtení – Excel nebo Google Tabulky, i v mobilu</b></p>
      <p className={link.state.k} aria-live="polite">{link.state.t}</p>
      {local && <p className="bad">Hra teď běží jen v tomhle počítači. Odkazy zkopíruj až na webu na Vercelu.</p>}
      <ul>
        {XL_LISTS.map((l) => (
          <li key={l.k}>
            <span><b>{l.t}</b> <small>{l.hint}</small></span>
            <button onClick={() => { void copy(l.k, url(l.k)); }}>{copied === l.k ? "✓ Zkopírováno" : "Odkaz pro Excel"}</button>
            <button onClick={() => { void copy(`g-${l.k}`, `=IMPORTDATA("${url(l.k)}")`); }}>{copied === `g-${l.k}` ? "✓ Zkopírováno" : "Vzorec pro Google"}</button>
          </li>
        ))}
      </ul>
      <p><b>Excel v počítači:</b> Data → Z webu → vlož odkaz → Anonymně → Načíst. Potom klikni do tabulky, Dotaz → Vlastnosti a zaškrtni „Aktualizovat data při otevření souboru“ a „Aktualizovat každých 5 minut“. Pro každý list zvlášť.</p>
      <p><b>Google Tabulky (i v mobilu):</b> vlož vzorec do buňky A1 na prázdném listu. Načítají se samy zhruba jednou za hodinu.</p>
      <div>
        <button onClick={link.onSend}>Poslat data hned</button>
        <button onClick={() => { void link.onRenew(); }}>Vyměnit odkaz</button>
        <button onClick={() => { void link.onStop(); }}>Vypnout</button>
      </div>
    </div>
  );
}

/* ======================================================================
   Soubor .xlsx (ZIP s XML) – malý vlastní zápis
   ====================================================================== */
type XStyle = { b?: boolean; bg?: string; fg?: string; al?: "center" | "left" | "right"; nf?: string; wrap?: boolean; sz?: number; line?: boolean; open?: boolean }; // open = jde přepsat i na zamčeném listu
type XVal = string | number | null | undefined;
type XCell = XVal | { v?: XVal; f?: string; s?: XStyle }; // f = vzorec, v = jeho spočítaná hodnota
export type XSheet = { name: string; cols: number[]; rows: XCell[][]; freeze?: [number, number]; filter?: string; merges?: string[]; heights?: Record<number, number>; titleRow?: number; hidden?: boolean; protect?: boolean; hiddenRows?: number[]; hiddenCols?: number[]; scales?: string[]; redIf?: { ref: string; f: string }[] }; // scales = škála žlutá → červená, redIf = červený text podle vzorce

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files: [string, string][]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: Uint8Array[] = [], dir: Uint8Array[] = [];
  let off = 0;
  files.forEach(([name, text]) => {
    const n = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const common = (v: DataView, o: number) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 4, 0, true); v.setUint16(o + 6, time, true); v.setUint16(o + 8, date, true); v.setUint32(o + 10, crc, true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, n.length, true); };
    const h = new Uint8Array(30 + n.length), hv = new DataView(h.buffer);
    hv.setUint32(0, 0x04034b50, true); common(hv, 4); h.set(n, 30);
    const c = new Uint8Array(46 + n.length), cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); common(cv, 6); cv.setUint32(42, off, true); c.set(n, 46);
    parts.push(h, data); dir.push(c); off += h.length + data.length;
  });
  const size = dir.reduce((s, x) => s + x.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, size, true); ev.setUint32(16, off, true);
  const out = new Uint8Array(off + size + 22);
  let p = 0;
  [...parts, ...dir, end].forEach((x) => { out.set(x, p); p += x.length; });
  return out;
}
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

export function buildXlsx(sheets: XSheet[]): Uint8Array<ArrayBuffer> {
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PK = "http://schemas.openxmlformats.org/package/2006";
  const fonts = ['<font><sz val="10"/><color rgb="FF101828"/><name val="Calibri"/><family val="2"/></font>'];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const nfs: string[] = [];
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const seen = new Map<string, number>();
  const idx = (list: string[], x: string) => { const i = list.indexOf(x); return i >= 0 ? i : list.push(x) - 1; };
  const styleId = (s?: XStyle) => {
    if (!s) return 0;
    const key = JSON.stringify(s);
    const hit = seen.get(key);
    if (hit !== undefined) return hit;
    const f = idx(fonts, `<font>${s.b ? "<b/>" : ""}<sz val="${s.sz ?? 10}"/><color rgb="FF${s.fg ?? "101828"}"/><name val="Calibri"/><family val="2"/></font>`);
    const l = s.bg ? idx(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.bg}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const n = s.nf ? 164 + idx(nfs, s.nf) : 0;
    const id = xfs.push(`<xf numFmtId="${n}" fontId="${f}" fillId="${l}" borderId="${s.line ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"${s.open ? ' applyProtection="1"' : ""}><alignment vertical="center"${s.al ? ` horizontal="${s.al}"` : ""}${s.wrap ? ' wrapText="1"' : ""}/>${s.open ? '<protection locked="0"/>' : ""}</xf>`) - 1;
    seen.set(key, id);
    return id;
  };
  const xml = sheets.map((sh, si) => {
    const data = sh.rows.map((row, r) => {
      const cells = row.map((c, i) => {
        const o = c !== null && typeof c === "object" ? c : { v: c };
        const ref = `${colName(i)}${r + 1}`, st = styleId(o.s), at = `r="${ref}"${st ? ` s="${st}"` : ""}`;
        if (o.f) return `<c ${at}${typeof o.v === "string" ? ' t="str"' : ""}><f>${esc(o.f)}</f>${o.v != null ? `<v>${typeof o.v === "string" ? esc(o.v) : o.v}</v>` : ""}</c>`;
        if (o.v == null || o.v === "") return st ? `<c ${at}/>` : "";
        if (typeof o.v === "number") return Number.isFinite(o.v) ? `<c ${at}><v>${o.v}</v></c>` : "";
        return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(o.v)}</t></is></c>`;
      }).join("");
      const h = sh.heights?.[r];
      return `<row r="${r + 1}"${h ? ` ht="${h}" customHeight="1"` : ""}${sh.hiddenRows?.includes(r) ? ' hidden="1"' : ""}>${cells}</row>`;
    }).join("");
    const [fr, fc] = sh.freeze ?? [0, 0];
    const pane = fr || fc ? `<pane${fc ? ` xSplit="${fc}"` : ""}${fr ? ` ySplit="${fr}"` : ""} topLeftCell="${colName(fc)}${fr + 1}" activePane="${fr && fc ? "bottomRight" : fr ? "bottomLeft" : "topRight"}" state="frozen"/>` : "";
    return `${HEAD}<worksheet xmlns="${NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0"${si === 0 ? ' tabSelected="1"' : ""} workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/>`
      + `<cols>${sh.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${sh.hiddenCols?.includes(i) ? ' hidden="1"' : ""}/>`).join("")}</cols><sheetData>${data}</sheetData>`
      + (sh.protect ? '<sheetProtection sheet="1" objects="1" scenarios="1" formatCells="0" formatColumns="0" formatRows="0"/>' : "") // bez hesla: chrání jen před překlepem mimo směny
      + (sh.filter ? `<autoFilter ref="${sh.filter}"/>` : "")
      + (sh.merges?.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((x) => `<mergeCell ref="${x}"/>`).join("")}</mergeCells>` : "")
      + (sh.scales ?? []).map((ref, i) => `<conditionalFormatting sqref="${ref}"><cfRule type="colorScale" priority="${i + 1}"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FFFFEB84"/><color rgb="FFF8696B"/></colorScale></cfRule></conditionalFormatting>`).join("")
      + (sh.redIf ?? []).map((x, i) => `<conditionalFormatting sqref="${x.ref}"><cfRule type="expression" dxfId="0" priority="${(sh.scales?.length ?? 0) + i + 1}"><formula>${esc(x.f)}</formula></cfRule></conditionalFormatting>`).join("")
      + `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  });
  const side = (n: string) => `<${n} style="thin"><color rgb="FFD0D5DD"/></${n}>`;
  const styles = `${HEAD}<styleSheet xmlns="${NS}">${nfs.length ? `<numFmts count="${nfs.length}">${nfs.map((n, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(n)}"/>`).join("")}</numFmts>` : ""}`
    + `<fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills>`
    + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${["left", "right", "top", "bottom"].map(side).join("")}<diagonal/></border></borders>`
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="1"><dxf><font><b/><color rgb="FFC00000"/></font></dxf></dxfs></styleSheet>`;
  const q = (n: string) => `'${n.replace(/'/g, "''")}'`;
  const abs = (ref: string) => ref.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2");
  const names = sheets.flatMap((s, i) => [
    ...(s.filter ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc(q(s.name))}!${abs(s.filter)}</definedName>`] : []),
    ...(s.titleRow ? [`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${esc(q(s.name))}!$${s.titleRow}:$${s.titleRow}</definedName>`] : []),
  ]);
  return zip([
    ["[Content_Types].xml", `${HEAD}<Types xmlns="${PK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${HEAD}<Relationships xmlns="${PK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("")}</sheets>${names.length ? `<definedNames>${names.join("")}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${HEAD}<Relationships xmlns="${PK}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", styles],
    ...xml.map((x, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, x]),
  ]);
}

export function saveXlsx(name: string, sheets: XSheet[]) {
  const url = URL.createObjectURL(new Blob([buildXlsx(sheets)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/* ---------- Obsah sešitu ---------- */
export type XlBook = {
  store: string; label: string; made: string;
  days: { wd: string; date: string; we: boolean }[];
  groups: { t: string; rows: { name: string; sub: string; contract: string; cells: { t: string; cls: string; h: number }[]; target: number | null; limit: string; left: number | null; we: number }[] }[];
  foot: XlFoot[];
  balance: { name: string; contract: string; ent: number; used: number; planned: number; pending: number; left: number }[];
  terms: { name: string; kind: string; from: Date | string; to: Date | string; note: string; state: string }[];
  staff: { name: string; contract: string; hours: number | null; role: string; position: string; focus: string; perf: number; skills: (number | null)[]; done: number; total: number; todo: string; since: Date | string; until: Date | string }[];
  skillNames: string[];
  goods: { name: string; cat: string; price: number; disc: number; shelf: number; max: number; wh: number; apt: number; way: number; exp: Date | string; state: string; bad: boolean; sold7: number; wo30: number; woVal: number }[];
};
const HEADS: XStyle = { b: true, bg: "1D6F42", fg: "FFFFFF", al: "center", line: true, wrap: true };
const HEADL: XStyle = { ...HEADS, al: "left" };
const T: XStyle = { line: true }, C: XStyle = { line: true, al: "center" }, B: XStyle = { line: true, b: true };
const H1: XStyle = { line: true, al: "center" };
const DATE: XStyle = { line: true, al: "center", nf: "d.m.yyyy" };
const KC: XStyle = { line: true, nf: '#,##0.00 "Kč"' };
const GROUP: XStyle = { b: true, bg: "EAECF0", line: true };
const CELL: Record<string, XStyle> = { R: { bg: "FEF0C7", fg: "7A2E0E" }, O: { bg: "DBEAFE", fg: "003E85" }, X: { bg: "EDE9FE", fg: "4C1D95" }, off: { bg: "FEE4E2", fg: "912018", b: true } };
const NAME_BG: Record<string, string> = { DPP: "F4F0FF", "DPČ": "E8F8F7" };
// Datum jako číslo Excelu (dny od 30. 12. 1899), ať jde řadit a filtrovat.
const xDate = (d: Date | string): XCell => (d instanceof Date ? { v: Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000), s: DATE } : { v: d, s: C });

// Úvazek a rozdíl vedle hodin. Úvazek = hodiny za zobrazené období bez omluvené dovolené a nemoci; kdo ho nemá, má tam druh dohody (půjčení a externisté „–“).
// Rozdíl je pořád číslo (jde řadit a sčítat), slova „chybí / přebývá / sedí“ dělá jen formát buňky. Do půl hodiny „sedí“, stejně jako ve hře.
const DIFF: XStyle = { ...H1, b: true, nf: '[Blue]"přebývá "General;[Red]"chybí "General;"sedí"' };
const uvCells = (h: number, target: number | null | undefined, contract: string, sub: string, hRef: string, uvRef: string): XCell[] => {
  if (target == null) return [{ v: contract === "HPP" || sub === "půjčený" || sub === "externista" ? "–" : contract, s: H1 }, { s: H1 }];
  const x = Math.round((h - target) * 10) / 10;
  return [{ v: target, s: H1 }, { f: `IF(ABS(${hRef}-${uvRef})<0.5,0,ROUND(${hRef}-${uvRef},1))`, v: Math.abs(h - target) < 0.5 ? 0 : x, s: DIFF }];
};
const UV_NOTE = "Úvazek = kolik hodin má člověk v tomhle období mít, omluvená dovolená a nemoc jsou odečtené. Rozdíl = kolik do úvazku chybí nebo přebývá.";

// Směna i školení v jedné buňce = dva řádky textu.
const tallRows = (rows: XCell[][]): Record<number, number> => Object.fromEntries(rows.flatMap((r, i) => (i > 3 && r.some((c) => c !== null && typeof c === "object" && typeof c?.v === "string" && c.v.includes(" + Š")) ? [[i, 30]] : [])));
export function makeWorkbook(b: XlBook): XSheet[] {
  const top = (t: string, when = `${b.label} · staženo ${b.made}`): XCell[][] => [[{ v: t, s: { b: true, sz: 15 } }], [{ v: `Prodejna ${b.store} · ${when}`, s: { fg: "475467" } }]];
  const n = b.days.length;
  const first = colName(2), last = colName(1 + n), sum = colName(2 + n), tgt = colName(3 + n);
  const wide = n > 7;

  // Směny a Hodiny lidí mají stejné řádky, takže se součet v prvním listu odkazuje na druhý.
  const plan = top("Směny"), hours = top("Hodiny lidí");
  plan.push([{ v: "Zaměstnanec", s: HEADL }, { v: "Smlouva", s: HEADS }, ...b.days.map((d) => ({ v: `${d.wd}\n${d.date}`, s: d.we ? { ...HEADS, bg: "14532D" } : HEADS })), ...["Hodin", "Úvazek", "Rozdíl"].map((v) => ({ v, s: HEADS }))]);
  hours.push([{ v: "Zaměstnanec", s: HEADL }, { v: "Smlouva", s: HEADS }, ...b.days.map((d) => ({ v: `${d.wd}\n${d.date}`, s: d.we ? { ...HEADS, bg: "14532D" } : HEADS })),
    ...["Celkem hodin", "Úvazek za období", "Rozdíl", "Směn", "Z toho víkend", "Limit brigádníka", "Do limitu zbývá"].map((v) => ({ v, s: HEADS }))]);
  const groupRow = (t: string, k: number): XCell[] => [{ v: t, s: GROUP }, ...Array.from({ length: k }, () => ({ s: GROUP }))];
  const r1 = (x: number) => Math.round(x * 100) / 100;
  let firstData = 0;
  b.groups.forEach((g) => {
    plan.push(groupRow(g.t, n + 4));
    hours.push(groupRow(g.t, n + 8));
    g.rows.forEach((x) => {
      const r = plan.length + 1, total = r1(x.cells.reduce((s, c) => s + c.h, 0));
      if (!firstData) firstData = r;
      const name: XStyle = { ...B, ...(NAME_BG[x.contract] ? { bg: NAME_BG[x.contract] } : {}) };
      plan.push([{ v: x.name, s: name }, { v: x.sub, s: C }, ...x.cells.map((c) => ({ v: c.t, s: { ...C, wrap: true, ...(CELL[c.cls] ?? {}) } })), { f: `'Hodiny lidí'!${sum}${r}`, v: total, s: { ...H1, b: true } }, ...uvCells(total, x.target, x.contract, x.sub, `${sum}${r}`, `${tgt}${r}`)]);
      hours.push([{ v: x.name, s: name }, { v: x.sub, s: C }, ...x.cells.map((c) => ({ v: c.h ? r1(c.h) : null, s: { ...H1, ...(c.h ? CELL[c.cls] ?? {} : {}) } })),
        { f: `SUM(${first}${r}:${last}${r})`, v: total, s: { ...H1, b: true } },
        { v: x.target, s: H1 },
        x.target != null ? { f: `${sum}${r}-${tgt}${r}`, v: r1(total - x.target), s: { ...H1, nf: "+General;[Red]-General;0" } } : { s: C },
        { f: `COUNTIF(${first}${r}:${last}${r},">0")`, v: x.cells.filter((c) => c.h > 0).length, s: C },
        { v: x.we, s: C }, { v: x.limit, s: C }, { v: x.left, s: { ...H1, ...(x.left != null && x.left < 0 ? { fg: "B42318", b: true } : {}) } }]);
    });
  });
  if (firstData) {
    const r = hours.length + 1, all = b.groups.flatMap((g) => g.rows), end = hours.length;
    hours.push([{ v: "Celkem", s: GROUP }, { s: GROUP }, ...b.days.map((_, i) => ({ f: `SUM(${colName(2 + i)}${firstData}:${colName(2 + i)}${end})`, v: r1(all.reduce((s, x) => s + x.cells[i].h, 0)), s: { ...GROUP, al: "center" as const } })),
      { f: `SUM(${first}${r}:${last}${r})`, v: r1(all.reduce((s, x) => s + x.cells.reduce((k, c) => k + c.h, 0), 0)), s: { ...GROUP, al: "center" } }, ...Array.from({ length: 6 }, () => ({ s: GROUP }))]);
  }
  plan.push([]);
  plan.push(groupRow("Kolik lidí je na směně (v závorce kolik chybí)", n + 4));
  b.foot.forEach((f) => plan.push([{ v: f.t, s: B }, { v: f.sub, s: C }, ...f.cells.map((c) => ({ v: c.t, s: c.bad ? { ...C, bg: "FEE4E2", fg: "912018", b: true } : C })), { s: C }, { s: C }, { s: C }]));
  plan.push([], [{ v: UV_NOTE, s: { fg: "475467" } }], [{ v: "R/O v minulých dnech = odpracovaná směna podle docházky · D = dovolená · N = nemoc · V = výpomoc jinde · Š = školení na logistickém centru (LC)", s: { fg: "475467" } }]);

  const away = top("Dovolené a nemoci", `stav k ${b.made}`);
  away.push([{ v: "Zaměstnanec", s: HEADL }, ...["Smlouva", "Nárok (dny)", "Vyčerpáno", "Naplánováno", "Čeká na schválení", "Zbývá"].map((v) => ({ v, s: HEADS }))]);
  b.balance.forEach((x) => { const r = away.length + 1; away.push([{ v: x.name, s: B }, { v: x.contract, s: C }, { v: x.ent, s: C }, { v: x.used, s: C }, { v: x.planned, s: C }, { v: x.pending, s: C }, { f: `C${r}-D${r}-E${r}`, v: x.left, s: { ...C, b: true, ...(x.left < 0 ? { fg: "B42318" } : {}) } }]); });
  away.push([], [{ v: "Zaměstnanec", s: HEADL }, ...["Druh", "Od", "Do", "Stav"].map((v) => ({ v, s: HEADS })), { v: "Poznámka", s: HEADL }, { s: HEADL }]);
  const awayMerge = [`F${away.length}:G${away.length}`];
  b.terms.forEach((x) => { away.push([{ v: x.name, s: B }, { v: x.kind, s: C }, xDate(x.from), xDate(x.to), { v: x.state, s: C }, { v: x.note, s: { ...T, wrap: true } }, { s: T }]); awayMerge.push(`F${away.length}:G${away.length}`); });
  if (!b.terms.length) away.push([{ v: "Nic zapsaného.", s: { fg: "475467" } }]);

  const staff = top("Zaměstnanci", `stav k ${b.made}`);
  staff.push([{ v: "Jméno", s: HEADL }, ...["Smlouva", "Úvazek h/týden", "Funkce", "Hlavní pozice", "Zaměření", "Výkon %", ...b.skillNames.map((s) => `${s} (0–5)`), "Školení hotovo", "Školení celkem"].map((v) => ({ v, s: HEADS })), { v: "Chybí školení", s: HEADL }, { v: "Nástup", s: HEADS }, { v: "Končí", s: HEADS }]);
  b.staff.forEach((x) => staff.push([{ v: x.name, s: B }, { v: x.contract, s: C }, { v: x.hours, s: C }, { v: x.role, s: C }, { v: x.position, s: C }, { v: x.focus, s: C }, { v: x.perf, s: C },
    ...x.skills.map((v) => ({ v, s: C })), { v: x.done, s: C }, { v: x.total, s: C }, { v: x.todo, s: { ...T, wrap: true } }, xDate(x.since), xDate(x.until)]));
  const staffW = 12 + b.skillNames.length;

  const goods = top("Zboží", `stav k ${b.made}`);
  goods.push([{ v: "Zboží", s: HEADL }, { v: "Kategorie", s: HEADL }, ...["Cena", "Sleva %", "Na krámě ks", "Kapacita regálu", "Sklad ks", "Z toho aptzas ks", "Celkem ks", "Na cestě ks", "Trvanlivost do", "Stav", "Prodáno za 7 dní ks", "Odpisy za 30 dní ks", "Odpisy za 30 dní"].map((v) => ({ v, s: HEADS }))]);
  b.goods.forEach((x) => { const r = goods.length + 1; goods.push([{ v: x.name, s: B }, { v: x.cat, s: T }, { v: x.price, s: KC }, { v: x.disc || null, s: C }, { v: x.shelf, s: C }, { v: x.max, s: C }, { v: x.wh, s: C }, { v: x.apt || null, s: C },
    { f: `E${r}+G${r}`, v: x.shelf + x.wh, s: { ...C, b: true } }, { v: x.way || null, s: C }, xDate(x.exp), { v: x.state, s: x.bad ? { ...C, bg: "FEE4E2", fg: "912018", b: true } : C }, { v: x.sold7, s: C }, { v: x.wo30 || null, s: C }, { v: x.woVal || null, s: KC }]); });

  return [
    { name: "Směny", cols: [25, 14, ...b.days.map(() => (wide ? 7 : 14)), 9, 9, 14], rows: plan, freeze: [3, 1], titleRow: 3, heights: { 2: 32, ...(wide ? Object.fromEntries(plan.flatMap((r, i) => (i > 2 && r.length > n && r.some((c) => c !== null && typeof c === "object" && typeof c?.v === "string" && c.v.includes("\n")) ? [[i, r.some((c) => c !== null && typeof c === "object" && typeof c?.v === "string" && c.v.includes("+")) ? 54 : 28]] : []))) : tallRows(plan)) } },
    { name: "Hodiny lidí", cols: [25, 14, ...b.days.map(() => (wide ? 6 : 8)), 10, 12, 9, 7, 10, 26, 11], rows: hours, freeze: [3, 1], titleRow: 3, heights: { 2: 32 } },
    { name: "Dovolené a nemoci", cols: [25, 14, 12, 12, 16, 18, 14], rows: away, freeze: [3, 1], merges: awayMerge, heights: { 2: 32 } },
    { name: "Zaměstnanci", cols: [25, 10, 10, 20, 24, 18, 9, ...b.skillNames.map(() => 12), 9, 9, 42, 12, 12], rows: staff, freeze: [3, 1], titleRow: 3, filter: `A3:${colName(staffW - 1)}${Math.max(3, staff.length)}`, heights: { 2: 46 } },
    { name: "Zboží", cols: [34, 20, 11, 8, 10, 10, 9, 10, 9, 9, 13, 14, 12, 12, 13], rows: goods, freeze: [3, 1], titleRow: 3, filter: `A3:O${Math.max(3, goods.length)}`, heights: { 2: 32 },
      // Odpisy: čím víc kusů / korun, tím červenější. Trvanlivost do 2 dnů (i prošlá) červeně – podle dnešního data, takže platí i ve starším souboru.
      ...(goods.length > 3 ? { scales: [`N4:N${goods.length}`, `O4:O${goods.length}`], redIf: [{ ref: `K4:K${goods.length}`, f: "AND(ISNUMBER(K4),K4<=TODAY()+2)" }] } : {}) },
  ];
}

/* ======================================================================
   SOUBOR V POČÍTAČI: hra (Chrome, Edge) a opravdový Excel pracují s jedním souborem .xlsx.
   Hra ho hlídá; po uložení v Excelu (Ctrl+S) si načte jen buňky, které se změnily, a sama ho přepisuje, když není otevřený.
   V souboru je skrytý list „_hra“ s původním obsahem buněk, takže starý otevřený soubor nevrátí změny udělané mezitím ve hře.
   ====================================================================== */
export type XlFileWeek = { name: string; label: string; days: { d: number; wd: string; date: string; we: boolean }[]; groups: { t: string; rows: { id: string; name: string; sub: string; contract: string; cells: { t: string; cls: string; lock: boolean }[]; h: number; target?: number | null }[] }[]; foot: XlFoot[] };
export type XlFile = { store: string; made: string; hint: string; weeks: XlFileWeek[]; info: XSheet[] };
export const XL_CLOCK = "@@CAS@@"; // místo pro čas zápisu
const HRA = "_hra", HRA_V = "sms-excel-1";
const xlNorm = (s: string) => s.trim().replace(/\s*[-–—]\s*/g, "–").replace(/\s+/g, " ").replace(/^0(\d)/, "$1").replace(/–0(\d)/, "–$1").toUpperCase();
export const sameCell = (a: string, b: string) => xlNorm(a) === xlNorm(b);
const cellKey = (id: string, d: number | string) => `${d}|${id}`;

export function fileSheets(f: XlFile, rev: string): XSheet[] {
  const base: XCell[][] = [[HRA_V, rev, f.store]];
  const weeks = f.weeks.map((w): XSheet => {
    const rows: XCell[][] = [
      [{ v: `Směny ${w.label}`, s: { b: true, sz: 15 } }],
      [{ v: `Stav ze hry ${f.made}. ${f.hint}`, s: { fg: "475467" } }],
      [null, null, ...w.days.map((d) => d.d), null, null, null, "#den"], // Hodin, Úvazek, Rozdíl bez značky dne, takže se zpátky do hry nenačítají
      [{ v: "Zaměstnanec", s: HEADL }, { v: "Smlouva", s: HEADS }, ...w.days.map((d) => ({ v: `${d.wd}\n${d.date}`, s: d.we ? { ...HEADS, bg: "14532D" } : HEADS })), ...["Hodin podle hry", "Úvazek", "Rozdíl"].map((v) => ({ v, s: HEADS })), null],
    ];
    w.groups.forEach((g) => {
      rows.push([{ v: g.t, s: GROUP }, ...Array.from({ length: w.days.length + 4 }, () => ({ s: GROUP }))]);
      g.rows.forEach((r) => {
        const at = rows.length + 1, h = Math.round(r.h * 100) / 100;
        rows.push([{ v: r.name, s: { ...B, ...(NAME_BG[r.contract] ? { bg: NAME_BG[r.contract] } : {}) } }, { v: r.sub, s: C },
          ...r.cells.map((c) => ({ v: c.t, s: { ...C, nf: "@", wrap: true, ...(c.lock ? { bg: "F2F4F7", fg: "475467" } : { open: true, ...(CELL[c.cls] ?? {}) }) } })),
          { v: h, s: { ...H1, b: true } }, ...uvCells(h, r.target, r.contract, r.sub, `${colName(2 + w.days.length)}${at}`, `${colName(3 + w.days.length)}${at}`), r.id]);
        r.cells.forEach((c, i) => { if (!c.lock) base.push([r.id, w.days[i].d, c.t]); });
      });
    });
    rows.push([], [{ v: "Kolik lidí je na směně (v závorce kolik chybí)", s: GROUP }, ...Array.from({ length: w.days.length + 4 }, () => ({ s: GROUP }))]);
    w.foot.forEach((x) => rows.push([{ v: x.t, s: B }, { v: x.sub, s: C }, ...x.cells.map((c) => ({ v: c.t, s: c.bad ? { ...C, bg: "FEE4E2", fg: "912018", b: true } : C })), { s: C }, { s: C }, { s: C }]));
    rows.push([], [{ v: `${UV_NOTE} Oboje se přepočítá, až hra soubor znovu uloží.`, s: { fg: "475467" } }]);
    return { name: w.name, cols: [25, 14, ...w.days.map(() => 14), 10, 9, 14, 4], rows, freeze: [4, 1], heights: { 3: 32, ...tallRows(rows) }, hiddenRows: [2], hiddenCols: [w.days.length + 5], protect: true };
  });
  const info = f.info.map((s) => ({ ...s, rows: s.rows.map((r, i): XCell[] => (i > 1 ? r : r.map((c) => (c !== null && typeof c === "object" && typeof c.v === "string" ? { ...c, v: c.v.replace(XL_CLOCK, f.made) } : c)))) }));
  return [...weeks, ...info, { name: HRA, cols: [30, 38, 14], rows: base, hidden: true, protect: true }];
}

/* ---------- Čtení .xlsx (uloženého Excelem) ---------- */
async function unzip(buf: ArrayBuffer): Promise<Map<string, () => Promise<string>>> {
  const v = new DataView(buf), u = new Uint8Array(buf), dec = new TextDecoder();
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("soubor není sešit Excelu (.xlsx)");
  const out = new Map<string, () => Promise<string>>();
  let p = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("soubor je poškozený");
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), off = v.getUint32(p + 42, true);
    const name = dec.decode(u.subarray(p + 46, p + 46 + nl));
    out.set(name.replace(/^\//, ""), async () => {
      const at = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true), raw = u.slice(at, at + size);
      return method === 0 ? dec.decode(raw) : new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    });
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}
const tags = (n: Document | Element, t: string) => Array.from(n.getElementsByTagNameNS("*", t));
const colIdx = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
async function readBook(buf: ArrayBuffer): Promise<{ name: string; rows: Map<number, string>[] }[]> {
  const z = await unzip(buf);
  const xml = async (p: string) => { const f = z.get(p); return f ? new DOMParser().parseFromString(await f(), "application/xml") : null; };
  const textOf = (n: Element) => tags(n, "t").filter((t) => t.parentElement?.localName !== "rPh").map((t) => t.textContent ?? "").join("");
  const wb = await xml("xl/workbook.xml"), rels = await xml("xl/_rels/workbook.xml.rels");
  if (!wb || !rels) throw new Error("soubor není sešit Excelu (.xlsx)");
  const target = new Map(tags(rels, "Relationship").map((r) => [r.getAttribute("Id"), r.getAttribute("Target") ?? ""]));
  const sst = await xml("xl/sharedStrings.xml"), strs = sst ? tags(sst, "si").map(textOf) : [];
  const out: { name: string; rows: Map<number, string>[] }[] = [];
  for (const s of tags(wb, "sheet")) {
    const rid = Array.from(s.attributes).find((a) => a.localName === "id" && a.name !== "sheetId")?.value ?? "";
    const path = target.get(rid) ?? "", doc = await xml(path.startsWith("/") ? path.slice(1) : `xl/${path}`);
    if (!doc) continue;
    out.push({ name: s.getAttribute("name") ?? "", rows: tags(doc, "row").map((r) => new Map(tags(r, "c").map((c): [number, string] => {
      const v = tags(c, "v")[0]?.textContent ?? "", t = c.getAttribute("t");
      return [colIdx(c.getAttribute("r") ?? "A1"), t === "s" ? strs[Number(v)] ?? "" : t === "inlineStr" ? textOf(c) : v];
    }))) });
  }
  return out;
}
export type XlRead = { rev: string; store: string; base: Record<string, string>; cells: Record<string, string> };
// Přečte buňky směn podle skrytých značek (id člověka, číslo dne), takže nevadí přesunuté řádky ani sloupce.
export async function readFileCells(buf: ArrayBuffer): Promise<XlRead> {
  const book = await readBook(buf);
  const hra = book.find((s) => s.name === HRA), head = hra?.rows[0];
  if (!hra || !head || head.get(0) !== HRA_V) throw new Error("tenhle soubor není z propojení se hrou");
  const base: Record<string, string> = {}, cells: Record<string, string> = {};
  hra.rows.slice(1).forEach((r) => { const id = r.get(0); if (id) base[cellKey(id, r.get(1) ?? "")] = r.get(2) ?? ""; });
  book.filter((s) => s !== hra).forEach((s) => {
    const dr = s.rows.find((r) => [...r.values()].includes("#den"));
    if (!dr) return;
    const idCol = [...dr].find(([, v]) => v === "#den")?.[0] ?? -1;
    const days = [...dr].filter(([c, v]) => c !== idCol && /^\d+$/.test(v));
    s.rows.forEach((r) => {
      const id = r.get(idCol);
      if (!id || id === "#den") return;
      days.forEach(([c, d]) => { const k = cellKey(id, d); if (k in base) cells[k] = r.get(c) ?? ""; });
    });
  });
  return { rev: head.get(1) ?? "", store: head.get(2) ?? "", base, cells };
}
// Co člověk v Excelu změnil: proti minulému čtení stejné verze souboru, jinak proti obsahu, se kterým soubor ze hry odešel.
export const fileEdits = (r: XlRead, last: { rev: string; cells: Record<string, string> } | null): XlOp[] => {
  const from = last && last.rev === r.rev ? { ...r.base, ...last.cells } : r.base;
  return Object.entries(r.cells).filter(([k, v]) => !sameCell(v, from[k] ?? "")).map(([k, v]) => { const i = k.indexOf("|"); return { d: Number(k.slice(0, i)), id: k.slice(i + 1), text: v }; });
};

type FsHandle = FileSystemFileHandle & { queryPermission?: (o: { mode: string }) => Promise<string>; requestPermission?: (o: { mode: string }) => Promise<string> };
type FsWindow = Window & { showSaveFilePicker?: (o: unknown) => Promise<FsHandle>; FileSystemObserver?: new (cb: () => void) => { observe: (h: unknown) => Promise<void>; disconnect: () => void } };
type FileMem = { handle: FsHandle; last: { rev: string; cells: Record<string, string> } | null; seen: number; wrote?: string }; // wrote = z kdy jsou čísla v souboru
export type XlFileUi = {
  can: boolean; on: boolean; ask: boolean; name: string; state: { k: "wait" | "ok" | "bad" | "warn"; t: string };
  onCreate: () => void; onResume: () => void; onStop: () => void; onUpload: (f: File) => void; onDownload: () => void;
  msgs: { k: "ok" | "warn" | "bad"; t: string }[]; onUndo?: () => void;
};
const hhmm = () => new Date().toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
const errText = (e: unknown) => (e instanceof Error ? e.message : "neznámá chyba");

// busy = hra právě zapisuje načtené změny; onEdits = nové změny z Excelu; onWant = hra má spočítat čerstvé tabulky a zavolat write().
export function useXlFile({ store, ready, busy, idb, onEdits, onWant }: {
  store: string; ready: boolean; busy: boolean;
  idb: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<boolean>; del: (k: string) => Promise<void> };
  onEdits: (ops: XlOp[]) => void; onWant: () => void;
}) {
  const KEY = `sms-excel-file-${store}`;
  const mem = useRef<FileMem | null>(null);
  const lock = useRef(false), sig = useRef(""), next = useRef<XlFile | null>(null), tried = useRef(0), shown = useRef("");
  const live = useRef({ busy, onEdits, onWant, ready });
  live.current = { busy, onEdits, onWant, ready };
  const [on, setOn] = useState(false), [ask, setAsk] = useState(false), [name, setName] = useState("");
  const [state, setState] = useState<XlFileUi["state"]>({ k: "wait", t: "" });
  const say = (k: XlFileUi["state"]["k"], t: string) => { if (shown.current !== k + t) { shown.current = k + t; setState({ k, t }); } };
  const save = () => { if (mem.current) void idb.set(KEY, mem.current); };
  const can = typeof window !== "undefined" && !!(window as FsWindow).showSaveFilePicker;

  // Čtení: když se soubor na disku změnil, vezme z něj změněné buňky.
  const poll = async () => {
    const m = mem.current;
    if (!m || lock.current || live.current.busy || !live.current.ready) return;
    lock.current = true;
    try {
      const f = await m.handle.getFile();
      if (f.size === 0 || f.lastModified === m.seen) return;
      let r: XlRead;
      try { r = await readFileCells(await f.arrayBuffer()); }
      catch (e) { if (Date.now() - f.lastModified > 15000) { m.seen = f.lastModified; save(); say("bad", `Soubor nejde přečíst: ${errText(e)}.`); } return; } // čerstvě uložený se zkusí znovu
      const ops = r.store === store ? fileEdits(r, m.last) : [];
      m.last = { rev: r.rev, cells: r.cells };
      m.seen = f.lastModified;
      sig.current = "";
      save();
      say("ok", `Propojeno. Z Excelu naposledy načteno v ${hhmm()}.`);
      if (ops.length) live.current.onEdits(ops); else live.current.onWant();
    } catch (e) {
      if (e instanceof DOMException && e.name === "NotFoundError") say("bad", "Soubor na disku není (smazaný nebo přesunutý). Vypni propojení a založ ho znovu.");
      else if (e instanceof DOMException && e.name === "NotAllowedError") { setOn(false); setAsk(true); }
    } finally { lock.current = false; }
  };
  // Zápis: jen když se něco změnilo a v souboru nejsou nepřečtené změny. Otevřený soubor Windows přepsat nedovolí, zkusí se později.
  const flush = async () => {
    const m = mem.current, file = next.current;
    if (!m || !file || lock.current || live.current.busy) return;
    const js = JSON.stringify({ ...file, made: "" });
    if (js === sig.current) { next.current = null; return; }
    lock.current = true;
    tried.current = Date.now();
    let w: FileSystemWritableFileStream | null = null;
    try {
      const f = await m.handle.getFile();
      if (f.size > 0 && f.lastModified !== m.seen) return;
      w = await m.handle.createWritable();
      await w.write(buildXlsx(fileSheets(file, crypto.randomUUID())));
      await w.close();
      w = null;
      m.seen = (await m.handle.getFile()).lastModified;
      m.wrote = file.made;
      sig.current = js;
      if (next.current === file) next.current = null;
      save();
      say("ok", `Propojeno. Soubor má čerstvá data ze hry (${hhmm()}).`);
    } catch (e) {
      if (w) await w.abort().catch(() => undefined);
      if (e instanceof DOMException && e.name === "NotAllowedError") { setOn(false); setAsk(true); }
      else say("warn", `Soubor máš otevřený v Excelu${m.wrote ? `, čísla v něm jsou z ${m.wrote}` : ""}. Tvoje změny se po uložení načtou, novinky ze hry (i kusy zboží) v něm uvidíš, až ho zavřeš, chvíli počkáš a znovu otevřeš.`);
    } finally { lock.current = false; }
  };
  const fns = useRef({ poll, flush });
  fns.current = { poll, flush };

  const start = (m: FileMem) => { mem.current = m; setName(m.handle.name); setAsk(false); setOn(true); say("wait", "Připravuju soubor…"); live.current.onWant(); };
  useEffect(() => {
    if (!can) return;
    let alive = true;
    void (async () => {
      const m = (await idb.get(KEY)) as FileMem | null;
      if (!alive || !m?.handle) return;
      mem.current = m;
      setName(m.handle.name);
      const p = (await m.handle.queryPermission?.({ mode: "readwrite" })) ?? "granted";
      if (alive) { if (p === "granted") start(m); else setAsk(true); }
    })().catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [KEY]);
  useEffect(() => {
    if (!on || !ready) return;
    const run = () => { void fns.current.poll().then(() => { if (next.current && Date.now() - tried.current > 60000) return fns.current.flush(); }); };
    run();
    const t = window.setInterval(run, 3000);
    // Novější Chrome umí změnu souboru ohlásit sám, i když je hra na pozadí.
    const Obs = (window as FsWindow).FileSystemObserver;
    let obs: { observe: (h: unknown) => Promise<void>; disconnect: () => void } | null = null;
    try { if (Obs && mem.current) { obs = new Obs(() => window.setTimeout(run, 700)); obs.observe(mem.current.handle).catch(() => undefined); } } catch { /* stačí kontrola po 3 s */ }
    return () => { window.clearInterval(t); try { obs?.disconnect(); } catch { /* nic */ } };
  }, [on, ready]);

  return {
    on,
    write: (f: XlFile) => { if (!on) return; next.current = f; void fns.current.poll().then(() => fns.current.flush()); },
    ui: {
      can, on, ask, name, state,
      onCreate: async () => {
        try {
          const handle = await (window as FsWindow).showSaveFilePicker!({ suggestedName: "Smeny.xlsx", types: [{ description: "Excel", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }] });
          sig.current = "";
          const m = { handle, last: null, seen: 0 };
          m.seen = (await handle.getFile()).lastModified; // vybraný soubor se přepíše
          start(m);
        } catch (e) { if (!(e instanceof DOMException && e.name === "AbortError")) say("bad", `Soubor se nepovedlo založit: ${errText(e)}.`); }
      },
      onResume: async () => {
        const m = mem.current;
        if (!m) return;
        try { if (((await m.handle.requestPermission?.({ mode: "readwrite" })) ?? "granted") === "granted") start(m); } catch (e) { say("bad", `Povolení se nepovedlo získat: ${errText(e)}.`); }
      },
      onStop: () => { mem.current = null; next.current = null; sig.current = ""; setOn(false); setAsk(false); setName(""); void idb.del(KEY); },
    },
  };
}
