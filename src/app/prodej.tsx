"use client";
// Zboží → Prodej: kolik se čeho prodalo (z pokladen, po dnech). Data vede page.tsx (sms-product-sales-v1), tady se jen počítají a kreslí.
import { useState } from "react";

export type SaleProd = { id: string; name: string; category: string; price: number; stock: number; fresh: boolean; way: number };
type Hist = Record<string, Record<string, number>>;
type Metric = "ks" | "kc";
const BLUE = "#2463eb", SOFT = "#a9c3f8";
const nf = (n: number) => Math.round(n).toLocaleString("cs-CZ");
const small = { fontSize: 12.5, color: "#667085" } as const;
const days1 = (n: number) => {
  if (n >= 60) return "60+ dní";
  const r = n < 10 ? Math.round(n * 10) / 10 : Math.round(n);
  return `${r.toLocaleString("cs-CZ")} ${r % 1 ? "dne" : r === 1 ? "den" : r >= 2 && r <= 4 ? "dny" : "dní"}`;
};

export function GoodsSales({ hist, products, day, dateOf, closed, factor }: {
  hist: Hist; products: SaleProd[]; day: number; dateOf: (d: number) => string; closed: (d: number) => boolean; factor: number;
}) {
  const [len, setLen] = useState(7);
  const [metric, setMetric] = useState<Metric>("ks");
  const [cat, setCat] = useState("Vše");
  const [one, setOne] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"top" | "low" | "name">("top");
  const [all, setAll] = useState(false);
  const [tip, setTip] = useState<number | null>(null);

  const byId = new Map(products.map((p) => [p.id, p]));
  const val = (id: string, n: number) => (metric === "ks" ? n : n * (byId.get(id)?.price ?? 0) * factor);
  const fmt = (n: number) => (metric === "ks" ? `${nf(n)} ks` : `${nf(n)} Kč`);
  const firstDay = Object.keys(hist).length ? Math.min(...Object.keys(hist).map(Number)) : day;
  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  const days = range(Math.max(firstDay, day - len + 1), day);
  const before = range(day - 2 * len + 1, day - len).filter((d) => d >= firstDay);
  const inScope = (id: string) => (one ? id === one : cat === "Vše" || byId.get(id)?.category === cat);
  const sumDay = (d: number, ok = inScope) => Object.entries(hist[String(d)] ?? {}).reduce((n, [id, k]) => n + (ok(id) ? val(id, k) : 0), 0);
  const qty = (id: string) => days.reduce((n, d) => n + (hist[String(d)]?.[id] ?? 0), 0);

  const bars = days.map((d) => ({ d, v: sumDay(d) }));
  const total = bars.reduce((n, b) => n + b.v, 0);
  const full = bars.filter((b) => b.d < day && !closed(b.d) && hist[String(b.d)]); // celé dny, dnešek ještě běží
  const avg = full.length ? full.reduce((n, b) => n + b.v, 0) / full.length : 0;
  const best = [...full].sort((a, b) => b.v - a.v)[0];
  const openBefore = before.filter((d) => !closed(d) && hist[String(d)]);
  const avgBefore = openBefore.length ? openBefore.reduce((n, d) => n + sumDay(d), 0) / openBefore.length : 0;
  const diff = len > 1 && before.length === len && avgBefore > 0 && full.length ? Math.round((avg / avgBefore - 1) * 100) : null;
  const max = Math.max(1, ...bars.map((b) => b.v));

  // Denní průměr v kusech z celých dnů; na jak dlouho vydrží zásoba.
  const openDays = days.filter((d) => d < day && !closed(d) && hist[String(d)]);
  const rows = products.filter((p) => cat === "Vše" || p.category === cat).map((p) => {
    const perDay = openDays.length ? openDays.reduce((n, d) => n + (hist[String(d)]?.[p.id] ?? 0), 0) / openDays.length : 0;
    const n = qty(p.id);
    return { p, n, v: val(p.id, n), perDay, cover: perDay > 0 ? p.stock / perDay : p.stock > 0 ? Infinity : 0 };
  });
  const cats = Array.from(new Set(products.map((p) => p.category)));
  const catRows = cats.map((c) => ({ c, v: products.filter((p) => p.category === c).reduce((n, p) => n + val(p.id, qty(p.id)), 0) })).sort((a, b) => b.v - a.v);
  const catMax = Math.max(1, ...catRows.map((x) => x.v));
  const found = rows.filter((r) => r.p.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (sort === "name" ? a.p.name.localeCompare(b.p.name, "cs") : sort === "low" ? a.n - b.n || b.p.stock - a.p.stock : b.v - a.v));
  const shown = all ? found : found.slice(0, 15);
  const soon = rows.filter((r) => !r.p.fresh && r.perDay > 0 && r.cover < 2).sort((a, b) => a.cover - b.cover).slice(0, 6);
  const slow = openDays.length >= 3 ? rows.filter((r) => r.p.stock > 0 && r.cover >= 14).sort((a, b) => b.p.stock * b.p.price - a.p.stock * a.p.price).slice(0, 6) : [];
  const sel = one ? byId.get(one) : undefined;
  const pick = (id: string | null) => { setOne(id); setTip(null); };
  const chip = (on: boolean, text: string, go: () => void) => <button key={text} className={`speed-button ${on ? "selected" : ""}`} aria-pressed={on} onClick={go}>{text}</button>;
  const kpi = (label: string, value: string, note?: string) => (
    <div key={label} style={{ border: "1px solid #e4e7ec", borderRadius: 12, padding: "11px 14px", minWidth: 0 }}>
      <div style={small}>{label}</div><div style={{ fontSize: 21, fontWeight: 700, color: "#101828" }}>{value}</div>{note && <div style={small}>{note}</div>}
    </div>
  );
  const link = (p: SaleProd) => <button onClick={() => pick(p.id)} style={{ border: 0, background: "none", padding: 0, font: "inherit", fontWeight: 600, color: "#1d4ed8", cursor: "pointer", textAlign: "left" }}>{p.name}</button>;
  const label = (d: number) => dateOf(d).replace(/\s*\d{4}$/, "");
  const every = Math.ceil(bars.length / 10);
  const list = (title: string, text: string, items: typeof rows, note: (r: (typeof rows)[number]) => string) => (
    <div className="panel subpage-panel" style={{ margin: 0 }}>
      <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>{title}</h2><p>{text}</p></div></div>
      {!items.length ? <div style={small}>Nic takového tu teď není.</div> : items.map((r, i) => (
        <div key={r.p.id} style={{ display: "flex", gap: 10, justifyContent: "space-between", padding: "7px 0", borderTop: i ? "1px solid #edf0f4" : 0, fontSize: 13.5 }}>{link(r.p)}<span style={{ ...small, textAlign: "right" }}>{note(r)}</span></div>
      ))}
    </div>
  );

  if (!Object.keys(hist).length) return <div className="panel subpage-panel" style={{ marginTop: 14 }}><div className="empty-employees">Zatím se nic neprodalo. Přehled se naplní, jakmile prodejna otevře.</div></div>;
  return (
    <div style={{ marginTop: 14, display: "grid", gap: 14 }}>
      <div className="panel subpage-panel" style={{ margin: 0 }}>
        <div className="panel-heading"><div><h2>📈 Prodej {sel ? `– ${sel.name}` : cat !== "Vše" ? `– ${cat}` : "zboží"}</h2><p>{label(days[0])} – {label(day)}{days.length < len ? ` · data jsou zatím jen za ${days.length} dní` : ""}</p></div></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {[[1, "Dnes"], [7, "7 dní"], [14, "14 dní"], [30, "30 dní"]].map(([n, t]) => chip(len === n, String(t), () => { setLen(Number(n)); setTip(null); }))}
          <span style={{ width: 8 }} />
          {chip(metric === "ks", "Kusy", () => setMetric("ks"))}{chip(metric === "kc", "Tržby", () => setMetric("kc"))}
          <select aria-label="Kategorie" value={cat} onChange={(e) => { setCat(e.target.value); pick(null); }} style={{ padding: "8px 9px", borderRadius: 8, border: "1px solid #d0d5dd", background: "#fff" }}>
            <option value="Vše">Všechny kategorie</option>{cats.map((c) => <option key={c}>{c}</option>)}
          </select>
          {sel && <button className="skip-button" onClick={() => pick(null)}>✕ Zpět na všechno</button>}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginTop: 14 }}>
          {kpi("Prodáno celkem", fmt(total), metric === "kc" ? "podle dnešních cen" : undefined)}
          {len > 1 && kpi("Průměr za den", full.length ? fmt(avg) : "–", diff != null ? `${diff > 0 ? "▲ +" : diff < 0 ? "▼ −" : ""}${Math.abs(diff)} % proti minulým ${len} dnům` : full.length ? "jen celé dny, bez dneška" : "první celý den bude zítra")}
          {len > 1 && best && kpi("Nejsilnější den", label(best.d), fmt(best.v))}
          {sel ? kpi("Zásoba", `${nf(sel.stock)} ks`, sel.way ? `+ ${nf(sel.way)} ks na cestě` : undefined) : kpi("Dnes zatím", fmt(sumDay(day)))}
        </div>
        {len > 1 && (
          <div style={{ marginTop: 18, position: "relative" }}>
            <div style={{ minHeight: 20, fontSize: 13, color: "#344054" }} aria-live="polite">{tip != null && bars[tip] ? <><strong>{label(bars[tip].d)}{bars[tip].d === day ? " (dnes zatím)" : ""}</strong>: {closed(bars[tip].d) ? "zavřeno" : fmt(bars[tip].v)}</> : <span style={small}>Najeď nebo ťukni na sloupec. Světlý sloupec je dnešek, ještě není celý.</span>}</div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 170, borderBottom: "1px solid #d0d5dd", marginTop: 6 }} onMouseLeave={() => setTip(null)}>
              {bars.map((b, i) => (
                <button key={b.d} aria-label={`${label(b.d)}: ${closed(b.d) ? "zavřeno" : fmt(b.v)}`} onMouseEnter={() => setTip(i)} onFocus={() => setTip(i)} onClick={() => setTip(i)}
                  style={{ flex: 1, minWidth: 0, height: "100%", border: 0, padding: 0, background: tip === i ? "#f2f4f7" : "transparent", display: "flex", flexDirection: "column", justifyContent: "flex-end", alignItems: "center", cursor: "pointer" }}>
                  {(best?.d === b.d || bars.length <= 7) && b.v > 0 && <span style={{ fontSize: 11, color: "#475467", whiteSpace: "nowrap" }}>{metric === "kc" && b.v >= 10000 ? `${nf(b.v / 1000)} tis.` : nf(b.v)}</span>}
                  <span style={{ width: "100%", maxWidth: 44, height: `${(b.v / max) * 86}%`, minHeight: b.v > 0 ? 2 : 0, background: b.d === day ? SOFT : BLUE, borderRadius: "4px 4px 0 0" }} />
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 2, marginTop: 4 }}>{bars.map((b, i) => <span key={b.d} style={{ flex: 1, minWidth: 0, textAlign: "center", fontSize: 11, color: "#667085", whiteSpace: "nowrap" }}>{(bars.length - 1 - i) % every === 0 ? (closed(b.d) ? "zavř." : label(b.d)) : ""}</span>)}</div>
          </div>
        )}
      </div>

      {!sel && cat === "Vše" && (
        <div className="panel subpage-panel" style={{ margin: 0 }}>
          <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Podle kategorií</h2><p>Klikni na kategorii a uvidíš jen ji.</p></div></div>
          {catRows.map((x) => (
            <button key={x.c} onClick={() => setCat(x.c)} style={{ display: "grid", gridTemplateColumns: "minmax(96px, 170px) 1fr minmax(76px, auto)", gap: 10, alignItems: "center", width: "100%", border: 0, background: "none", padding: "6px 0", font: "inherit", fontSize: 13.5, color: "#101828", textAlign: "left", cursor: "pointer" }}>
              <span>{x.c}</span><span style={{ height: 14 }}><span style={{ display: "block", height: 14, width: `${(x.v / catMax) * 100}%`, minWidth: x.v > 0 ? 2 : 0, background: BLUE, borderRadius: "0 4px 4px 0" }} /></span><span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{fmt(x.v)}</span>
            </button>
          ))}
        </div>
      )}

      {!sel && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: 14 }}>
        {list("⚡ Brzy dojde", "Při tomhle prodeji vydrží míň než 2 dny (bez čerstvého).", soon, (r) => `${nf(r.p.stock)} ks · ${r.p.stock ? `vydrží ${days1(r.cover)}` : "vyprodáno"}${r.p.way ? ` · ${nf(r.p.way)} ks na cestě` : ""}`)}
        {list("🐌 Leží", openDays.length < 3 ? "Ukáže se, až budou data aspoň za 3 celé dny (zkus delší období)." : "Zásoba vydrží 14 dní a víc. Neobjednávej, spíš zlevni.", slow, (r) => `${nf(r.p.stock)} ks · ${r.perDay > 0 ? `vydrží ${days1(r.cover)}` : "neprodává se"}`)}
      </div>}

      <div className="panel subpage-panel" style={{ margin: 0 }}>
        <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Zboží</h2><p>Klikni na název a uvidíš graf jen pro něj.</p></div></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hledat zboží…" aria-label="Hledat zboží" style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #d0d5dd", flex: "1 1 160px", minWidth: 0 }} />
          {chip(sort === "top", "Nejprodávanější", () => setSort("top"))}{chip(sort === "low", "Nejhorší", () => setSort("low"))}{chip(sort === "name", "A–Z", () => setSort("name"))}
        </div>
        <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>
          <thead><tr style={{ textAlign: "right", color: "#667085", fontSize: 12.5 }}><th style={{ textAlign: "left", padding: "6px 8px 6px 0" }}>Zboží</th><th style={{ padding: 6 }}>Prodáno</th><th style={{ padding: 6 }}>Za den</th><th style={{ padding: 6 }}>Zásoba</th><th style={{ padding: "6px 0 6px 6px" }}>Vydrží</th></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.p.id} style={{ borderTop: "1px solid #edf0f4", textAlign: "right", background: one === r.p.id ? "#eff4ff" : undefined }}>
              <td style={{ textAlign: "left", padding: "7px 8px 7px 0" }}>{link(r.p)}<div style={{ fontSize: 12, color: "#667085" }}>{r.p.category}</div></td>
              <td style={{ padding: 6, whiteSpace: "nowrap" }}>{fmt(r.v)}</td><td style={{ padding: 6, whiteSpace: "nowrap" }}>{openDays.length ? `${r.perDay.toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} ks` : "–"}</td>
              <td style={{ padding: 6, whiteSpace: "nowrap" }}>{nf(r.p.stock)} ks</td><td style={{ padding: "6px 0 6px 6px", whiteSpace: "nowrap" }}>{!r.p.stock ? "vyprodáno" : !openDays.length ? "–" : r.perDay ? days1(r.cover) : "neprodává se"}</td>
            </tr>
          ))}</tbody>
        </table></div>
        {!found.length && <div className="empty-employees">Nic se nenašlo.</div>}
        {found.length > 15 && <button className="speed-button" style={{ marginTop: 10 }} onClick={() => setAll(!all)}>{all ? "Ukázat méně" : `Ukázat všech ${found.length}`}</button>}
      </div>
    </div>
  );
}
