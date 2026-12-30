"use client";
// Zboží a prodejna: štamgasti a prognóza, přehled prodeje, vybavení (paleťáky, pucka) a akční osy.
// Vzniklo spojením souborů: prodejna, prodej, vybaveni, osy.
import { useState } from "react";
import type { CSSProperties } from "react";

/* ======================= prodejna ======================= */
// Etapa 4 – prodejna: štamgasti, předpověď tržeb (počasí, výplaty, svátky), modernizace od centrály a noční příjem.
// Data a efekty v simulaci drží page.tsx; tady jsou typy, seznamy a obrazovka „Prodejna a zákazníci“.

export type Regular = { id: string; name: string; who: string; cats: string[]; days: number[]; from: number; to: number; likes: string };
export type RegState = { sat: number; miss: number; streak: number; last?: number; lostDay?: number; note?: string };
export type ModId = "chlazeni" | "sco" | "led" | "pec";
export type ModState = { id: ModId; state: "nabídka" | "objednáno" | "hotovo" | "odmítnuto"; offerDay: number; installDay?: number };
export type ShopState = { reg: Record<string, RegState>; mods: ModState[]; nights: Record<string, "přidáno" | "hotovo">; seen: string[] };
export const EMPTY_SHOP: ShopState = { reg: {}, mods: [], nights: {}, seen: [] };
export const isShop = (x: unknown) => !!x && typeof x === "object" && !!(x as ShopState).reg && Array.isArray((x as ShopState).mods);

// Stálí zákazníci – každá prodejna má své. days: 0 = pondělí … 6 = neděle; from–to = hodina, kdy chodí.
const R = (id: string, name: string, who: string, cats: string[], days: number[], from: number, to: number, likes: string): Regular => ({ id, name, who, cats, days, from, to, likes });
export const REGULARS: Record<string, Regular[]> = {
  kohinoor: [
    R("r1", "Paní Jarmila", "důchodkyně ze sídliště", ["Pečivo"], [0, 1, 2, 3, 4, 5], 7, 8, "tašku s pečivem a rohlíky hned po otevření"),
    R("r2", "Pan Zdeněk", "řidič autobusu", ["Nápoje"], [0, 1, 2, 3, 4], 15, 16, "dvě piva a minerálku po šichtě"),
    R("r3", "Maminka s kočárkem", "chodí po školce", ["MOPRO", "Ovoce a zelenina"], [0, 1, 2, 3, 4], 16, 17, "jogurty a banány pro malou"),
    R("r4", "Student Kuba", "z gymnázia naproti", ["Sladké a slané"], [0, 1, 2, 3, 4], 12, 13, "bagetu a energiťák o velké přestávce"),
    R("r5", "Paní Věra", "vaří pro celou rodinu", ["MASO", "Ovoce a zelenina"], [4, 5], 9, 11, "maso na neděli a zeleninu"),
    R("r6", "Pan Ladislav", "chalupář", ["Drogerie", "Trvanlivé a koření"], [4], 17, 19, "velký nákup na chalupu"),
    R("r7", "Sestřička z nemocnice", "po noční", ["Pečivo", "MOPRO"], [0, 2, 4, 6], 7, 8, "croissant a kávu s mlékem"),
    R("r8", "Pan Novák z domu", "hlídá akce z letáku", ["Akční zboží"], [2, 6], 7, 9, "co je ve středu a v neděli v akci"),
  ],
  vltava: [
    R("v1", "Paní Božena", "nejstarší zákaznice na Vltavě", ["Pečivo"], [0, 1, 2, 3, 4, 5, 6], 7, 8, "tašku s pečivem za 60 % hned v sedm"),
    R("v2", "Pan Miloš", "zedník z vedlejší stavby", ["Nápoje", "MASO"], [0, 1, 2, 3, 4], 6, 7, "svačinu – párky a limonádu"),
    R("v3", "Rodina Šafránkových", "velký týdenní nákup", ["MOPRO", "MASO", "Ovoce a zelenina"], [5], 9, 11, "plný vozík na celý týden"),
    R("v4", "Paní učitelka", "z vltavské základky", ["Ovoce a zelenina", "MOPRO"], [0, 1, 2, 3, 4], 15, 16, "jablka a tvaroh"),
    R("v5", "Pan Rudolf", "rybář a pejskař", ["Drogerie", "Trvanlivé a koření"], [3], 17, 18, "granule a něco na zub"),
    R("v6", "Dvojčata od tramvaje", "po škole", ["Sladké a slané"], [0, 1, 2, 3, 4], 14, 15, "chipsy a gumové medvídky"),
    R("v7", "Paní Hedvika", "hlídá cenovky", ["Akční zboží"], [2, 6], 7, 9, "co je v akci – a jestli sedí cena"),
    R("v8", "Pan Arnošt", "noční vrátný", ["Pečivo", "Nápoje"], [0, 1, 2, 3, 4, 5, 6], 20, 21, "rohlíky a minerálku před noční"),
  ],
};

export const MODS: Record<ModId, { name: string; icon: string; text: string; effect: string }> = {
  chlazeni: { name: "Nové chladicí regály", icon: "❄", text: "Centrála vyměňuje staré chlazení MOPRO a masa za úsporné s dveřmi.", effect: "Chlazení se kazí o 60 % méně a energie je o 3 000 Kč měsíčně levnější." },
  sco: { name: "Další samoobslužné pokladny", icon: "🛒", text: "Přibude blok samoobslužných pokladen vedle stávajících.", effect: "Kratší fronty, ale víc hlášek na samoobsluze pro Attendanta." },
  led: { name: "LED osvětlení", icon: "💡", text: "Výměna zářivek za LED na celé prodejní ploše.", effect: "Energie o 5 000 Kč měsíčně levnější." },
  pec: { name: "Nová pec v pekárně", icon: "🔥", text: "Nová pec s programy – rovnoměrnější pečení.", effect: "Pec se kazí o 70 % méně." },
};

export type ForecastDay = { d: number; label: string; icon: string; weather: string; f: number; tags: string[] };
export type NightRow = { d: number; label: string; why: string; added: boolean; staffed: number };

const card: React.CSSProperties = { background: "#fff", border: "1px solid #e4e8ef", borderRadius: 14, padding: 14 };
const pct = (f: number) => (Math.abs(f - 1) < 0.005 ? "běžně" : `${f > 1 ? "+" : "−"}${Math.abs(Math.round((f - 1) * 100))} %`);

export function ShopPage({ regulars, st, day, forecast, nights, mods, onAddNight, onAcceptMod, onRejectMod, nameDay }: {
  regulars: Regular[]; st: ShopState; day: number; forecast: ForecastDay[]; nights: NightRow[]; mods: ModState[];
  onAddNight: (d: number) => void; onAcceptMod: (id: ModId) => void; onRejectMod: (id: ModId) => void; nameDay: (d: number) => string;
}) {
  const sec = (title: string, sub: string, body: React.ReactNode) => (
    <section className="panel" style={{ marginBottom: 16 }}><div className="panel-heading"><div><h2>{title}</h2><p>{sub}</p></div></div>{body}</section>
  );
  const DAYS = ["po", "út", "st", "čt", "pá", "so", "ne"];
  const offers = mods.filter((m) => m.state === "nabídka");
  return (
    <div>
      {sec("Předpověď na týden", "Počasí, výplaty a svátky hýbou tržbou. Podle toho plánuj lidi i objednávky.",
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(118px, 1fr))", gap: 8 }}>
          {forecast.map((f) => (
            <div key={f.d} style={{ ...card, padding: 10, textAlign: "center", borderColor: f.f >= 1.1 ? "#fdb022" : f.f <= 0.92 ? "#b2ddff" : "#e4e8ef", background: f.d === day ? "#f5f8fc" : "#fff" }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: "#667085" }}>{f.d === day ? "DNES" : f.label}</div>
              <div style={{ fontSize: 30 }} aria-hidden="true">{f.icon}</div>
              <div style={{ fontSize: 12.5 }}>{f.weather}</div>
              <div style={{ fontSize: 15, fontWeight: 800, color: f.f >= 1.05 ? "#b54708" : f.f <= 0.95 ? "#0050aa" : "#344054" }}>{pct(f.f)}</div>
              {f.tags.map((t) => <div key={t} style={{ fontSize: 11, color: "#475467" }}>{t}</div>)}
            </div>
          ))}
        </div>)}
      {offers.length > 0 && sec("Modernizace od centrály", "Centrála nabízí vylepšení prodejny. Montáž proběhne přes noc, platí centrála.",
        <div style={{ display: "grid", gap: 10 }}>{offers.map((m) => (
          <div key={m.id} style={{ ...card, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", borderColor: "#b3cbe4", background: "#f5f8fc" }}>
            <span style={{ fontSize: 30 }} aria-hidden="true">{MODS[m.id].icon}</span>
            <div style={{ flex: "1 1 300px" }}><b>{MODS[m.id].name}</b><div style={{ fontSize: 13, color: "#475467" }}>{MODS[m.id].text}</div><div style={{ fontSize: 12.5, color: "#067647", fontWeight: 600 }}>{MODS[m.id].effect}</div></div>
            <button className="start-button" onClick={() => onAcceptMod(m.id)}>Objednat montáž (dnes v noci)</button>
            <button className="skip-button" onClick={() => onRejectMod(m.id)}>Teď ne</button>
          </div>))}</div>)}
      {sec("Noční příjem", "Ve 22:00 přijede závoz s trvanlivým zbožím. Noční parta ho rozveze (zbytek dá do aptzasu), doplní, co na krámě chybí, uklidí a dá novou akci na akční osy. Vedoucí ti ráno napíše, co se udělalo. Zboží se platí jako běžná objednávka.",
        nights.length ? <div style={{ display: "grid", gap: 8 }}>{nights.map((n) => (
          <div key={n.d} style={{ ...card, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 24 }} aria-hidden="true">🌙</span>
            <div style={{ flex: "1 1 260px" }}><b>{n.label} · 22:00–04:00</b><div style={{ fontSize: 13, color: "#475467" }}>{n.why}{n.added ? ` · zapsáno ${n.staffed} ${n.staffed === 1 ? "člověk" : n.staffed < 5 ? "lidé" : "lidí"} (potřeba 4)` : ""}</div></div>
            {n.added ? <span style={{ fontSize: 13, fontWeight: 700, color: n.staffed >= 3 ? "#067647" : "#b54708" }}>{n.staffed >= 3 ? "✓ v plánu" : "v plánu – doplň lidi v Docházce"}</span>
              : <button className="start-button" onClick={() => onAddNight(n.d)}>Přidat do plánu</button>}
          </div>))}</div> : <div className="empty-employees">V příštích 10 dnech není potřeba noční příjem.</div>)}
      {sec(`Štamgasti (${regulars.length})`, "Stálí zákazníci chodí pro své. Když tři dny po sobě nenajdou, pro co přišli, přestanou chodit.",
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10 }}>{regulars.map((r) => {
          const s = st.reg[r.id] ?? { sat: 0, miss: 0, streak: 0 };
          const lost = s.lostDay != null;
          const tone = lost ? "#b42318" : s.miss >= 2 ? "#b54708" : "#067647";
          return (
            <div key={r.id} style={{ ...card, opacity: lost ? 0.75 : 1 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}><b>{r.name}</b><span style={{ fontSize: 12, fontWeight: 800, color: tone }}>{lost ? "přestal(a) chodit" : s.miss >= 2 ? "nespokojen(á)" : s.sat ? "spokojen(á)" : "zatím nebyl(a)"}</span></div>
              <div style={{ fontSize: 12.5, color: "#667085" }}>{r.who}</div>
              <div style={{ fontSize: 13, marginTop: 6 }}>Chodí {r.days.length === 7 ? "každý den" : r.days.map((d) => DAYS[d]).join(", ")} {r.from}:00–{r.to}:00 pro <b>{r.likes}</b></div>
              <div style={{ fontSize: 12, color: "#475467", marginTop: 4 }}>Spokojen(á) {s.sat}× · odešel(a) s prázdnou {s.miss}×{s.last ? ` · naposledy ${nameDay(s.last)}` : ""}</div>
              {s.note && <div style={{ fontSize: 12.5, marginTop: 6, padding: "6px 8px", borderRadius: 8, background: "#f9fafb", fontStyle: "italic" }}>„{s.note}“</div>}
            </div>);
        })}</div>)}
      {mods.some((m) => m.state !== "nabídka") && sec("Vylepšení prodejny", "",
        <div style={{ display: "grid", gap: 6 }}>{mods.filter((m) => m.state !== "nabídka").map((m) => (
          <div key={m.id} style={{ fontSize: 13.5 }}>{MODS[m.id].icon} <b>{MODS[m.id].name}</b> – {m.state === "hotovo" ? `hotovo (${nameDay(m.installDay ?? day)}) · ${MODS[m.id].effect}` : m.state === "objednáno" ? "montáž dnes v noci" : "odmítnuto"}</div>))}</div>)}
    </div>
  );
}

/* ======================= prodej ======================= */
// Zboží → Prodej: kolik se čeho prodalo (z pokladen, po dnech). Data vede page.tsx (sms-product-sales-v1), tady se jen počítají a kreslí.

export type SaleProd = { id: string; name: string; category: string; price: number; stock: number; fresh: boolean; way: number };
type Hist = Record<string, Record<string, number>>;
type Metric = "ks" | "kc";
const BLUE = "#0050aa", SOFT = "#a9c3e0";
const nf = (n: number) => Math.round(n).toLocaleString("cs-CZ");
const smallP = { fontSize: 12.5, color: "#667085" } as const;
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
      <div style={smallP}>{label}</div><div style={{ fontSize: 21, fontWeight: 700, color: "#101828" }}>{value}</div>{note && <div style={smallP}>{note}</div>}
    </div>
  );
  const link = (p: SaleProd) => <button onClick={() => pick(p.id)} style={{ border: 0, background: "none", padding: 0, font: "inherit", fontWeight: 600, color: "#0050aa", cursor: "pointer", textAlign: "left" }}>{p.name}</button>;
  const label = (d: number) => dateOf(d).replace(/\s*\d{4}$/, "");
  const every = Math.ceil(bars.length / 10);
  const list = (title: string, text: string, items: typeof rows, note: (r: (typeof rows)[number]) => string) => (
    <div className="panel subpage-panel" style={{ margin: 0 }}>
      <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>{title}</h2><p>{text}</p></div></div>
      {!items.length ? <div style={smallP}>Nic takového tu teď není.</div> : items.map((r, i) => (
        <div key={r.p.id} style={{ display: "flex", gap: 10, justifyContent: "space-between", padding: "7px 0", borderTop: i ? "1px solid #edf0f4" : 0, fontSize: 13.5 }}>{link(r.p)}<span style={{ ...smallP, textAlign: "right" }}>{note(r)}</span></div>
      ))}
    </div>
  );

  if (!Object.keys(hist).length) return <div className="panel subpage-panel" style={{ marginTop: 14 }}><div className="empty-employees">Zatím se nic neprodalo. Přehled se naplní, jakmile prodejna otevře.</div></div>;
  return (
    <div style={{ marginTop: 14, display: "grid", gap: 14 }}>
      <div className="panel subpage-panel" style={{ margin: 0 }}>
        <div className="panel-heading"><div><h2>Prodej {sel ? `– ${sel.name}` : cat !== "Vše" ? `– ${cat}` : "zboží"}</h2><p>{label(days[0])} – {label(day)}{days.length < len ? ` · data jsou zatím jen za ${days.length} dní` : ""}</p></div></div>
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
            <div style={{ minHeight: 20, fontSize: 13, color: "#344054" }} aria-live="polite">{tip != null && bars[tip] ? <><strong>{label(bars[tip].d)}{bars[tip].d === day ? " (dnes zatím)" : ""}</strong>: {closed(bars[tip].d) ? "zavřeno" : fmt(bars[tip].v)}</> : <span style={smallP}>Najeď nebo ťukni na sloupec. Světlý sloupec je dnešek, ještě není celý.</span>}</div>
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
        {list("Brzy dojde", "Při tomhle prodeji vydrží míň než 2 dny (bez čerstvého).", soon, (r) => `${nf(r.p.stock)} ks · ${r.p.stock ? `vydrží ${days1(r.cover)}` : "vyprodáno"}${r.p.way ? ` · ${nf(r.p.way)} ks na cestě` : ""}`)}
        {list("Leží", openDays.length < 3 ? "Ukáže se, až budou data aspoň za 3 celé dny (zkus delší období)." : "Zásoba vydrží 14 dní a víc. Neobjednávej, spíš zlevni.", slow, (r) => `${nf(r.p.stock)} ks · ${r.perDay > 0 ? `vydrží ${days1(r.cover)}` : "neprodává se"}`)}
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
            <tr key={r.p.id} style={{ borderTop: "1px solid #edf0f4", textAlign: "right", background: one === r.p.id ? "#e8f0f9" : undefined }}>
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

/* ======================= vybaveni ======================= */
// Zboží → Vybavení: nákup paleťáků, pucky a další techniky, posílání na opravu a půjčování.
// Všechno jezdí ranním závozem v 6:00 (objednat do 22:00 den předem, ve svátek závoz nejede).
// Stav je uložený u palet (ops.pal.gear), takže rozvoz palet hned ví, které paleťáky jsou na prodejně.

/* ---------- Typy ---------- */
export type TruckKind = "velký" | "malý" | "elektrický";
export type GearKind = "pal-velky" | "pal-maly" | "pal-el" | "pucka" | "kasa" | "tiskarna" | "chladbox" | "privess" | "kontejner" | "nabijecka";
export type GearUnit = {
  id: string; name: string; kind: GearKind;
  cond: number; // stav v % – používáním klesá, pod 60 % se může rozbít
  broken?: boolean; fault?: string; since?: number;
  fixes?: number; // kolikrát už byl v opravě (po každé opravě je o něco horší)
  repair?: { pickAt: number; backAt: number; cost: number; out?: boolean }; // out = už odjel do dílny
  loan?: { from: string; backAt: number; perDay: number };
  lent?: { to: string; pickAt: number; backAt: number; out?: boolean }; // půjčené okolní prodejně
};
export type GearOrder = { id: string; type: "nákup" | "půjčka"; kind: GearKind; at: number; cost: number; from?: string; days?: number };
// Okolní prodejna si chce půjčit od nás (odpovědět jde do 22:00).
export type GearAsk = { id: string; store: string; kind: GearKind; days: number; until: number };
export type GearState = { asks?: GearAsk[]; trust?: Record<string, number>;  units: GearUnit[]; orders: GearOrder[]; log: { at: number; text: string }[]; auto?: boolean; seq?: number };
// Pevné vybavení prodejny (pokladny, chlazení…) – vede ho page.tsx, tady jen náhrady a levnější oprava v dílně.
type FixedEq = { id: string; name: string; kind: string; category?: string; broken: boolean; fixAt?: number; fixBy?: string; fault?: string; since?: number };

type Info = {
  name: string; icon: string; group: "Palety" | "Úklid" | "Náhrady za porouchané" | "Místo navíc" ; what: string;
  buy?: number; loan?: number; fix?: number; fixDays?: number; stores?: boolean; faults?: string[]; max?: number;
};
export const GEAR_INFO: Record<GearKind, Info> = {
  "pal-velky": { name: "Paleťák velký", icon: "🛒", group: "Palety", what: "Uveze každou paletu. Víc paleťáků = víc lidí rozváží najednou.", buy: 8900, loan: 150, fix: 1400, fixDays: 2, stores: true, faults: ["netěsní hydraulika, nezvedne paletu", "zaseklé kolečko"] },
  "pal-maly": { name: "Paleťák malý", icon: "🛒", group: "Palety", what: "Na menší a lehké palety do 24 kartonů, ne na vody.", buy: 6900, loan: 120, fix: 1100, fixDays: 2, stores: true, faults: ["ohnutá vidlice", "zaseklé kolečko"] },
  "pal-el": { name: "Elektrický paleťák", icon: "⚡", group: "Palety", what: "Nejrychlejší, hlavně na vody a velké palety. Musí se nabíjet.", buy: 64000, loan: 650, fix: 6800, fixDays: 3, stores: true, faults: ["nejde pojezd", "vadná řídicí páka", "nedrží baterie"] },
  nabijecka: { name: "Rychlonabíječka", icon: "🔌", group: "Palety", what: "Elektrické paleťáky se nabíjí dvakrát rychleji.", buy: 12500, max: 1 },
  pucka: { name: "Pucka", icon: "🧽", group: "Úklid", what: "Vytírá dvakrát rychleji než mop. Dvě pucky = můžou vytírat dva lidi naráz.", buy: 89000, loan: 900, fix: 7500, fixDays: 3, stores: true, faults: ["nesaje vodu", "nejde kartáč", "teče nádrž"] },
  kasa: { name: "Náhradní pokladna", icon: "💳", group: "Náhrady za porouchané", what: "Zastoupí jednu porouchanou pokladnu, takže nepřijdeš o tržby.", buy: 32000, loan: 700, stores: true },
  tiskarna: { name: "Náhradní tiskárna cenovek", icon: "🏷", group: "Náhrady za porouchané", what: "Zastoupí porouchanou tiskárnu cenovek.", buy: 7500, loan: 120, stores: true },
  chladbox: { name: "Mobilní chladicí box", icon: "❄", group: "Náhrady za porouchané", what: "Zastoupí jedno porouchané chlazení nebo mrazák – zboží se nekazí a dál se prodává.", buy: 58000, loan: 1100 },
  privess: { name: "Chladicí přívěs", icon: "🚛", group: "Místo navíc", what: "Stojí u rampy. Do skladu se vejde o polovinu víc čerstvého zboží (MOPRO, maso, O+Z) – hodí se před svátky.", loan: 1900, max: 1 },
  kontejner: { name: "Skladový kontejner", icon: "📦", group: "Místo navíc", what: "Stojí na dvoře. Do skladu se vejde o třetinu víc trvanlivého zboží a pití.", loan: 600, max: 1 },
};
const KINDS = Object.keys(GEAR_INFO) as GearKind[];
const GROUPS = ["Palety", "Úklid", "Náhrady za porouchané", "Místo navíc"] as const;
const TRUCK_OF: Partial<Record<GearKind, TruckKind>> = { "pal-velky": "velký", "pal-maly": "malý", "pal-el": "elektrický" };
export const GEAR_CENTRAL = "Centrální sklad";
const CUTOFF = 8; // hodin před závozem (22:00 → 6:00), do kdy jde objednávka zrušit

/* ---------- Výchozí stav (stejné paleťáky a pucka, jaké prodejna měla dřív) ---------- */
const START: GearUnit[] = [
  { id: "pt1", name: "Paleťák velký 1", kind: "pal-velky", cond: 88 },
  { id: "pt2", name: "Paleťák velký 2", kind: "pal-velky", cond: 74 },
  { id: "pt3", name: "Paleťák velký 3", kind: "pal-velky", cond: 58 },
  { id: "pt4", name: "Paleťák malý", kind: "pal-maly", cond: 80 },
  { id: "pe1", name: "Elektrický paleťák 1", kind: "pal-el", cond: 76 },
  { id: "pe2", name: "Elektrický paleťák 2", kind: "pal-el", cond: 62 },
  { id: "pucka1", name: "Pucka", kind: "pucka", cond: 52 },
];
const GEAR_START: GearState = { units: START, orders: [], log: [] };
export const gearOf = (o: { gear?: GearState }): GearState => o.gear ?? GEAR_START;

/* ---------- Co z toho plyne pro prodejnu ---------- */
const isHere = (u: GearUnit) => !u.broken && !u.repair?.out && !u.lent?.out;
export const gearCount = (g: GearState, k: GearKind) => g.units.filter((u) => u.kind === k && isHere(u)).length;
export type Truck = { id: string; name: string; kind: TruckKind; ready: boolean };
// Všechny paleťáky; ready = je na prodejně a funguje.
export const gearTrucks = (g: GearState): Truck[] =>
  g.units.flatMap((u) => { const kind = TRUCK_OF[u.kind]; return kind ? [{ id: u.id, name: u.name, kind, ready: isHere(u) }] : []; });
export const gearWear = (g: GearState, id: string, n: number): GearState => ({ ...g, units: g.units.map((u) => (u.id === id ? { ...u, cond: Math.max(5, u.cond - n) } : u)) });
export const gearCharge = (g: GearState, base: number) => base * (gearCount(g, "nabijecka") ? 2 : 1);
// Místo ve skladu navíc: chlazené (čerstvé) a suché.
export const gearRoom = (g: GearState) => ({ cold: gearCount(g, "privess") ? 1.5 : 1, dry: gearCount(g, "kontejner") ? 4 / 3 : 1 });
// Porouchané vybavení, které zastoupí náhrada (nejdřív to, co prodejně vadí nejvíc). Vrací id zastoupených.
export const gearCovered = (g: GearState, eq: FixedEq[]): Set<string> => {
  const out = new Set<string>();
  const cover = (k: GearKind, kinds: string[]) => eq.filter((e) => e.broken && kinds.includes(e.kind)).sort((a, b) => Number(b.id === "kasa1") - Number(a.id === "kasa1"))
    .slice(0, gearCount(g, k)).forEach((e) => out.add(e.id));
  cover("kasa", ["kasa"]);
  cover("tiskarna", ["tiskárna"]);
  cover("chladbox", ["chlazení", "mrazák"]);
  return out;
};
// Vybavení tak, jak se projeví v prodeji: co je zastoupené náhradou, se počítá jako funkční.
export const gearEffective = <T extends FixedEq>(g: GearState, eq: T[]): T[] => {
  if (!eq.some((e) => e.broken)) return eq;
  const c = gearCovered(g, eq);
  return c.size ? eq.map((e) => (c.has(e.id) ? { ...e, broken: false } : e)) : eq;
};
export const gearBroken = (g: GearState) => g.units.filter((u) => u.broken && !u.repair);

/* ---------- Závozy a akce ---------- */
// next = nejbližší závoz pro objednávku v hodině abs; open = posun na první otevřený den, když je zavřeno.
export type GearCal = { next: (abs: number) => number; open: (at: number) => number };
export const fixCost = (u: GearUnit) => Math.round(((GEAR_INFO[u.kind].fix ?? 0) * (u.broken ? 1 : 0.6)) / 50) * 50;
const gid = () => crypto.randomUUID();
const note = (g: GearState, at: number, text: string): GearState => ({ ...g, log: [{ at, text }, ...g.log].slice(0, 40) });

export const gearSendFix = (g: GearState, id: string, abs: number, cal: GearCal): GearState => {
  const u = g.units.find((x) => x.id === id);
  if (!u || u.repair || u.loan || u.lent || !GEAR_INFO[u.kind].fix) return g;
  const pickAt = cal.next(abs);
  const repair = { pickAt, backAt: cal.open(pickAt + (GEAR_INFO[u.kind].fixDays ?? 2) * 24), cost: fixCost(u) };
  return { ...g, units: g.units.map((x) => (x.id === id ? { ...x, repair } : x)) };
};
// Půjčit sousedům: ráno to odveze závoz a za domluvené dny zase přiveze. Kdo pomůže, tomu pak spíš půjčí i oni.
export const gearLend = (g: GearState, askId: string, unitId: string, abs: number, cal: GearCal): GearState => {
  const a = (g.asks ?? []).find((x) => x.id === askId);
  if (!a) return g;
  const pickAt = cal.next(abs);
  return { ...g, asks: g.asks?.filter((x) => x.id !== askId), units: g.units.map((u) => (u.id === unitId ? { ...u, lent: { to: a.store, pickAt, backAt: cal.open(pickAt + a.days * 24) } } : u)) };
};
export const lendable = (g: GearState, k: GearKind) => g.units.filter((u) => u.kind === k && isHere(u) && !u.loan && !u.repair && !u.lent);
const sName = (s: string) => s.replace("Prodejna ", "");
export const gearOrder = (g: GearState, o: Omit<GearOrder, "id" | "at">, abs: number, cal: GearCal): GearState =>
  ({ ...g, orders: [...g.orders, { ...o, id: gid(), at: cal.next(abs) }] });

export type GearEv = { icon: string; tone: "green" | "red" | "gold"; title: string; text: string };
export type GearPay = { category: string; amount: number; note: string };
// Jedna herní hodina: co přivezl a odvezl závoz, co se porouchalo a co v 18:00 vyřeší vedoucí za tebe.
export const gearTick = (g0: GearState, t: number, x: { cal: GearCal; inUse: Set<string>; lead?: string; closed?: boolean; stores?: string[] }): { g: GearState; ev: GearEv[]; pay: GearPay[] } => {
  let g = g0;
  const ev: GearEv[] = [], pay: GearPay[] = [];
  const h = t % 24;
  // 1) přijelo ranním závozem
  g.orders.filter((o) => o.at <= t).forEach((o) => {
    const info = GEAR_INFO[o.kind];
    const n = (g.seq ?? 0) + 1;
    const same = g.units.filter((u) => u.kind === o.kind && !u.loan).length;
    const u: GearUnit = o.type === "půjčka"
      ? { id: `gl${n}`, name: `${info.name} (půjčené – ${o.from})`, kind: o.kind, cond: 85, loan: { from: o.from ?? GEAR_CENTRAL, backAt: x.cal.open(o.at + (o.days ?? 1) * 24), perDay: Math.round(o.cost / Math.max(1, o.days ?? 1)) } }
      : { id: `gn${n}`, name: same ? `${info.name} ${same + 1}` : info.name, kind: o.kind, cond: 100 };
    while (g.units.some((y) => y.name === u.name)) u.name = `${u.name} ·`;
    g = note({ ...g, seq: n, units: [...g.units, u], orders: g.orders.filter((y) => y.id !== o.id) }, t, `Přijelo závozem: ${u.name}`);
    ev.push({ icon: info.icon, tone: "green", title: `Závoz přivezl: ${u.name}`, text: o.type === "půjčka" ? `Půjčeno na ${daysText(o.days ?? 1)}, pak to ranní závoz odveze zpátky` : "Nové vybavení je připravené k použití" });
  });
  // 2) z dílny zpátky, 3) do dílny, 4) půjčené zpátky (když s tím někdo zrovna jede, řidič počká)
  [...g.units].forEach((u) => {
    const info = GEAR_INFO[u.kind];
    if (u.repair?.out && u.repair.backAt <= t) {
      const fixes = (u.fixes ?? 0) + 1;
      pay.push({ category: "Servis a opravy", amount: u.repair.cost, note: `Oprava v dílně: ${u.name}` });
      g = note({ ...g, units: g.units.map((y) => (y.id === u.id ? { id: u.id, name: u.name, kind: u.kind, cond: Math.max(65, 100 - fixes * 5), fixes } : y)) }, t, `Zpátky z opravy: ${u.name}`);
      ev.push({ icon: "🔧", tone: "green", title: `Zpátky z opravy: ${u.name}`, text: `Přivezl ranní závoz · oprava ${kc(u.repair.cost)}` });
    } else if (u.repair && !u.repair.out && u.repair.pickAt <= t && !x.inUse.has(u.id)) {
      const r = { ...u.repair, out: true };
      g = note({ ...g, units: g.units.map((y) => (y.id === u.id ? { ...y, repair: r } : y)) }, t, `Odjelo na opravu: ${u.name}`);
      ev.push({ icon: "🔧", tone: "gold", title: `Odjelo na opravu: ${u.name}`, text: "Vzal to ranní závoz do dílny" });
    } else if (u.lent && !u.lent.out && u.lent.pickAt <= t && !x.inUse.has(u.id)) {
      const to = u.lent.to;
      if (u.broken) { // mezitím se rozbilo – nikam nejede
        g = { ...g, units: g.units.map((y) => (y.id === u.id ? { ...y, lent: undefined } : y)) };
        ev.push({ icon: "⚠", tone: "red", title: `${sName(to)} nic nedostane: ${u.name}`, text: "Mezitím se to rozbilo, závoz to neodvezl" });
      } else {
        const lent = { ...u.lent, out: true };
        g = note({ ...g, trust: { ...(g.trust ?? {}), [to]: Math.min(4, (g.trust?.[to] ?? 0) + 1) }, units: g.units.map((y) => (y.id === u.id ? { ...y, lent } : y)) }, t, `Půjčeno (${sName(to)}): ${u.name}`);
        ev.push({ icon: "↗", tone: "gold", title: `Odjelo půjčené: ${u.name}`, text: `${sName(to)} ti to nezapomene, příště spíš půjčí i oni` });
      }
    } else if (u.lent?.out && u.lent.backAt <= t) {
      const to = u.lent.to, bad = Math.random() < (u.cond < 50 ? 0.3 : 0.12), honest = Math.random() < 0.7;
      const cond = Math.max(5, u.cond - 4), fix = fixCost({ ...u, broken: true });
      g = note({ ...g, units: g.units.map((y) => (y.id === u.id ? { ...y, lent: undefined, cond, ...(bad ? { broken: true, fault: info.faults?.[0] ?? "nefunguje", since: t } : {}) } : y)) }, t, `Zpátky od prodejny ${sName(to)}: ${u.name}${bad ? " (rozbité)" : ""}`);
      if (bad && honest) pay.push({ category: "Servis a opravy", amount: -fix, note: `${sName(to)} zaplatili opravu: ${u.name}` });
      ev.push(bad ? { icon: "⚠", tone: "red", title: `Vrátilo se rozbité: ${u.name}`, text: honest ? `${sName(to)} se omluvili a opravu zaplatili (${kc(fix)}). Pošli to do dílny.` : `${sName(to)} tvrdí, že jim to takhle přijelo. Opravu platíš ty.` }
        : { icon: "↩", tone: "green", title: `Zpátky od prodejny ${sName(to)}: ${u.name}`, text: "Vrátilo se v pořádku" });
    } else if (u.loan && u.loan.backAt <= t && !x.inUse.has(u.id)) {
      if (u.broken && info.fix) pay.push({ category: "Servis a opravy", amount: info.fix, note: `Rozbité půjčené vybavení: ${u.name}` });
      g = note({ ...g, units: g.units.filter((y) => y.id !== u.id) }, t, `Vráceno: ${u.name}`);
      ev.push({ icon: "↩", tone: u.broken ? "red" : "gold", title: `Vráceno: ${u.name}`, text: u.broken ? `Vrátilo se rozbité – opravu platíš ty (${kc(info.fix ?? 0)})` : "Odvezl to ranní závoz" });
    }
  });
  if (x.closed) return { g, ev, pay };
  // Sousedé: nabídka propadne ve 22:00, nová přijde jednou za pár dní.
  if (g.asks?.some((a) => a.until <= t)) g = { ...g, asks: g.asks.filter((a) => a.until > t) };
  if (h >= 8 && h <= 17 && x.stores?.length && !g.asks?.length && !g.units.some((u) => u.lent) && Math.random() < 0.035) {
    const kinds = KINDS.filter((k) => GEAR_INFO[k].stores && lendable(g, k).length);
    if (kinds.length) {
      const kind = kinds[Math.floor(Math.random() * kinds.length)], store = x.stores[Math.floor(Math.random() * x.stores.length)], days = 1 + Math.floor(Math.random() * 3);
      g = { ...g, asks: [{ id: gid(), store, kind, days, until: t - h + 22 }] };
      ev.push({ icon: "✉", tone: "gold", title: `${sName(store)} si chce půjčit: ${GEAR_INFO[kind].name}`, text: `Na ${daysText(days)}. Odpověz do 22:00 (Zboží → Vybavení)` });
    }
  }
  // 5) opotřebení pucky a poruchy (jen když se zrovna nepoužívá)
  if (h >= 7 && h <= 21) {
    g = { ...g, units: g.units.map((u) => {
      if (!isHere(u)) return u;
      const cond = u.kind === "pucka" ? Math.max(5, u.cond - 0.1) : u.cond;
      const faults = GEAR_INFO[u.kind].faults;
      if (!faults || cond >= 60 || x.inUse.has(u.id) || Math.random() > ((60 - cond) / 60) * 0.03) return { ...u, cond };
      const fault = faults[Math.floor(Math.random() * faults.length)];
      ev.push({ icon: "⚠", tone: "red", title: `Porucha: ${u.name}`, text: `${fault} – pošli na opravu nebo si půjč náhradu (Zboží → Vybavení)` });
      return { ...u, cond, broken: true, fault, since: t };
    }) };
  }
  // 6) v 18:00 vedoucí vyřeší, co nikdo neřeší – stihne se to do uzávěrky ve 22:00
  if (h === 18 && x.lead && g.auto !== false) {
    gearBroken(g).filter((u) => !u.loan && t - (u.since ?? 0) >= 2).forEach((u) => {
      g = gearSendFix(g, u.id, t, x.cal);
      const lend = u.kind === "pucka" && !gearCount(g, "pucka") && !g.orders.some((o) => o.kind === "pucka");
      if (lend) {
        const days = GEAR_INFO.pucka.fixDays ?? 3, cost = days * (GEAR_INFO.pucka.loan ?? 0);
        g = gearOrder(g, { type: "půjčka", kind: "pucka", cost, from: GEAR_CENTRAL, days }, t, x.cal);
        pay.push({ category: "Půjčení vybavení", amount: cost, note: `Pucka z centrálního skladu na ${daysText(days)}` });
      }
      ev.push({ icon: "🔧", tone: "gold", title: `${x.lead} posílá na opravu: ${u.name}`, text: `Ráno to vezme závoz${lend ? " a přiveze půjčenou pucku" : ""}` });
    });
  }
  return { g, ev, pay };
};
// Klidový režim (zmrazené termíny): všechno se posune o hodinu.
export const gearShift = (g: GearState): GearState => ({
  ...g, orders: g.orders.map((o) => ({ ...o, at: o.at + 1 })),
  units: g.units.map((u) => ({ ...u, ...(u.repair ? { repair: { ...u.repair, pickAt: u.repair.pickAt + 1, backAt: u.repair.backAt + 1 } } : {}), ...(u.loan ? { loan: { ...u.loan, backAt: u.loan.backAt + 1 } } : {}), ...(u.lent ? { lent: { ...u.lent, pickAt: u.lent.pickAt + 1, backAt: u.lent.backAt + 1 } } : {}) })),
  ...(g.asks ? { asks: g.asks.map((a) => ({ ...a, until: a.until + 1 })) } : {}),
});
// Krátký přehled do reportů a pro kolegy na WhatsAppu.
export const gearSummary = (g: GearState): string[] => [
  ...g.units.filter((u) => u.broken && !u.repair?.out).map((u) => `${u.name} – ${u.fault ?? "nefunguje"}${u.repair ? " (ráno jede na opravu)" : ""}`),
  ...g.units.filter((u) => u.lent?.out).map((u) => `${u.name} je půjčený (${sName(u.lent?.to ?? "")})`),
  ...g.units.filter((u) => u.repair?.out).map((u) => `${u.name} je v opravě`),
];

/* ---------- Půjčení od okolní prodejny ---------- */
// Odpověď je pro daný den pevná (nejde klikat dokola, dokud neřeknou ano).
const hash = (s: string) => { let n = 2166136261; for (let i = 0; i < s.length; i++) n = Math.imul(n ^ s.charCodeAt(i), 16777619); n ^= n >>> 13; n = Math.imul(n, 1540483477); return (n ^ (n >>> 15)) >>> 0; };
const NO_TEXT = ["Bohužel, máme to zrovna v opravě.", "Teď ne, zítra nám jede velký závoz a potřebujeme to sami.", "Máme jen jeden kus a bez něj bychom to nedali, promiň.", "Už jsme to půjčili jinam, zkus to zítra."];
export const storeAnswer = (store: string, kind: GearKind, day: number, trust = 0) => {
  const n = hash(`${store}|${kind}|${day}`);
  return n % 100 < Math.min(95, 55 + trust * 12) ? { ok: true as const, days: 1 + (Math.floor(n / 100) % 3) + (trust >= 2 ? 2 : 0) } : { ok: false as const, text: NO_TEXT[Math.floor(n / 100) % NO_TEXT.length] };
};

/* ---------- Obrazovka ---------- */
const kc = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")} Kč`;
const daysText = (n: number) => `${n} ${n === 1 ? "den" : n < 5 ? "dny" : "dní"}`;
const small = { fontSize: 12.5, color: "#667085" } as const;
const pill = (bg: string, color: string) => ({ background: bg, color, borderRadius: 999, padding: "3px 9px", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }) as const;
const box = { border: "1px solid #e4e7ec", borderRadius: 12, padding: "11px 13px", background: "#fff", minWidth: 0 } as const;
const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 290px), 1fr))", gap: 10 } as const;
const row = { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 9 } as const;
const field = { padding: "7px 8px", borderRadius: 8, border: "1px solid #d0d5dd", background: "#fff", maxWidth: "100%" } as const;

export type GearUi = {
  gear: GearState; inUse: Set<string>; stores: { id: string; who: string }[]; equipment: FixedEq[];
  change: (fn: (g: GearState) => GearState) => void;
  pay: (amount: number, category: string, note: string) => void; // záporná částka = vrácení peněz
  say: (icon: string, title: string, text: string) => void;
  cal: GearCal; when: (abs: number) => string;
  onWorkshop: (id: string) => void; onService: (id: string) => void;
};
export function GearPage({ ui, day, absHour, cash }: { ui: GearUi; day: number; absHour: number; cash: number }) {
  const { gear } = ui;
  const [tab, setTab] = useState<"mame" | "nakup" | "pujcit">("mame");
  const [sure, setSure] = useState("");
  const [kind, setKind] = useState<GearKind>("pucka");
  const [from, setFrom] = useState(GEAR_CENTRAL);
  const [days, setDays] = useState(1);
  const [asked, setAsked] = useState("");
  const T = ui.cal.next(absHour);
  const covered = gearCovered(gear, ui.equipment);
  const fixed = ui.equipment.filter((e) => e.broken);
  const tooMany = (k: GearKind) => { const m = GEAR_INFO[k].max; return m != null && gear.units.filter((u) => u.kind === k).length + gear.orders.filter((o) => o.kind === k).length >= m; };
  const openLoan = (k: GearKind) => { setKind(k); setFrom(GEAR_CENTRAL); setDays(GEAR_INFO[k].fixDays ?? 1); setAsked(""); setTab("pujcit"); };

  const buy = (k: GearKind) => {
    const info = GEAR_INFO[k], cost = info.buy ?? 0;
    if (sure !== k) return setSure(k);
    setSure("");
    ui.change((g) => gearOrder(g, { type: "nákup", kind: k, cost }, absHour, ui.cal));
    ui.pay(cost, "Nákup vybavení", info.name);
    ui.say(info.icon, `Objednáno: ${info.name}`, `${kc(cost)} · přiveze závoz ${ui.when(T)}`);
  };
  const lend = (k: GearKind, who: string, n: number, per: number) => {
    const info = GEAR_INFO[k], cost = per * n;
    ui.change((g) => gearOrder(g, { type: "půjčka", kind: k, cost, from: who, days: n }, absHour, ui.cal));
    if (cost) ui.pay(cost, "Půjčení vybavení", `${info.name} – ${who}, ${daysText(n)}`);
    ui.say(info.icon, `Půjčeno: ${info.name}`, `${who} · přijede ${ui.when(T)}, zpátky odjede ${ui.when(ui.cal.open(T + n * 24))}${cost ? ` · ${kc(cost)}` : " · zdarma"}`);
    setAsked("");
    setTab("mame");
  };
  const cancel = (o: GearOrder) => {
    ui.change((g) => ({ ...g, orders: g.orders.filter((x) => x.id !== o.id) }));
    if (o.cost) ui.pay(-o.cost, o.type === "nákup" ? "Nákup vybavení" : "Půjčení vybavení", `Zrušeno: ${GEAR_INFO[o.kind].name}`);
    ui.say("✕", `Zrušeno: ${GEAR_INFO[o.kind].name}`, o.cost ? `Vráceno ${kc(o.cost)}` : "Nic se neplatilo");
  };

  const unit = (u: GearUnit) => {
    const info = GEAR_INFO[u.kind], r = u.repair, c = Math.round(u.cond);
    const st = u.lent?.out ? pillOf("Půjčené pryč", "#fff4e5", "#b54708") : r?.out ? pillOf("V opravě", "#e8f0f9", "#0050aa") : u.broken ? pillOf("Nefunguje", "#fef3f2", "#b42318") : ui.inUse.has(u.id) ? pillOf("Používá se", "#e8f0f9", "#0050aa") : pillOf("V pořádku", "#ecfdf3", "#067647");
    return (
      <div key={u.id} style={{ ...box, borderColor: u.broken && !r ? "#fda29b" : u.loan ? "#fedf89" : "#e4e7ec" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <span aria-hidden="true" style={{ fontSize: 18 }}>{info.icon}</span>
          <strong style={{ flex: 1, minWidth: 0, fontSize: 14, color: "#101828" }}>{u.name}</strong>{st}
        </div>
        {info.fix != null && !r?.out && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }} title="Používáním klesá. Pod 60 % se může porouchat.">
            <div style={{ flex: 1, height: 6, borderRadius: 6, background: "#eaecf0" }}><div style={{ width: `${c}%`, height: 6, borderRadius: 6, background: c >= 60 ? "#16a34a" : c >= 35 ? "#dc8a07" : "#d92d20" }} /></div>
            <span style={small}>stav {c} %</span>
          </div>
        )}
        {u.broken && u.fault && !r?.out && <div style={{ fontSize: 13, color: "#b42318", marginTop: 6 }}>{u.fault}</div>}
        {r && <div style={{ ...small, marginTop: 6 }}>{r.out ? `Vrátí se závozem ${ui.when(r.backAt)}` : `Odveze závoz ${ui.when(r.pickAt)}, zpátky ${ui.when(r.backAt)}${u.broken ? "" : " · do té doby jde používat"}`} · {kc(r.cost)}</div>}
        {u.lent && <div style={{ ...small, marginTop: 6 }}>{sName(u.lent.to)} · {u.lent.out ? "" : `odveze závoz ${ui.when(u.lent.pickAt)}, `}zpátky {ui.when(u.lent.backAt)}</div>}
        {u.lent && !u.lent.out && <div style={row}><button className="speed-button" onClick={() => ui.change((g) => ({ ...g, units: g.units.map((x) => (x.id === u.id ? { ...x, lent: undefined } : x)) }))}>Rozmyslel jsem si to</button></div>}
        {u.loan && <div style={{ ...small, marginTop: 6 }}>Zpátky odjede závozem <strong>{ui.when(u.loan.backAt)}</strong></div>}
        <div style={row}>
          {info.fix != null && !u.loan && !u.lent && !r && (u.broken || u.cond < 90) && (
            <button className={u.broken ? "start-button" : "speed-button"} onClick={() => {
              ui.change((g) => gearSendFix(g, u.id, absHour, ui.cal));
              ui.say("🔧", `Na opravu: ${u.name}`, `Odveze závoz ${ui.when(T)} · ${kc(fixCost(u))} se platí po opravě`);
            }}>🔧 Poslat na opravu · {kc(fixCost(u))}</button>
          )}
          {r && !r.out && <button className="speed-button" onClick={() => ui.change((g) => ({ ...g, units: g.units.map((x) => (x.id === u.id ? { ...x, repair: undefined } : x)) }))}>Nechat tady</button>}
          {r && info.loan != null && <button className="speed-button" onClick={() => openLoan(u.kind)}>Půjčit náhradu</button>}
          {u.loan && (() => {
            const back = u.loan.backAt, per = u.loan.perDay;
            return <>
              <button className="speed-button" onClick={() => {
                const to = ui.cal.open(back + 24);
                ui.change((g) => ({ ...g, units: g.units.map((x) => (x.id === u.id && x.loan ? { ...x, loan: { ...x.loan, backAt: to } } : x)) }));
                if (per) ui.pay(per, "Půjčení vybavení", `${u.name} – o den déle`);
                ui.say("◷", `Prodlouženo: ${u.name}`, `Zpátky ${ui.when(to)}${per ? ` · ${kc(per)}` : ""}`);
              }}>+ 1 den{per ? ` · ${kc(per)}` : ""}</button>
              {back > T && <button className="speed-button" onClick={() => {
                ui.change((g) => ({ ...g, units: g.units.map((x) => (x.id === u.id && x.loan ? { ...x, loan: { ...x.loan, backAt: T } } : x)) }));
                ui.say("↩", `Vrací se dřív: ${u.name}`, `Odveze závoz ${ui.when(T)}`);
              }}>Vrátit už {ui.when(T)}</button>}
            </>;
          })()}
        </div>
      </div>
    );
  };
  const tabs = [["mame", `Co máme (${gear.units.length})`], ["nakup", "Koupit nové"], ["pujcit", "Půjčit si"]] as const;
  const info = GEAR_INFO[kind];
  const central = from === GEAR_CENTRAL;
  const store = ui.stores.find((s) => s.id === from);
  const ask = `${from}|${kind}|${day}`;
  const ans = !central && asked === ask ? storeAnswer(from, kind, day, gear.trust?.[from] ?? 0) : null;
  const lendDays = ans?.ok ? Math.min(days, ans.days) : days;
  const cost = (info.loan ?? 0) * days;

  return (
    <div style={{ marginTop: 14, display: "grid", gap: 14 }}>
      <div className="panel subpage-panel">
        <div className="panel-heading"><div>
          <h2>Vybavení</h2>
          <p>Nové věci, opravy i půjčky jezdí ranním závozem. Co zadáš teď, pojede <strong>{ui.when(T)}</strong> (uzávěrka je ve 22:00 den předem).</p>
        </div></div>
        <div className="time-controls" style={{ margin: 0, flexWrap: "wrap" }}>
          {tabs.map(([k, l]) => <button key={k} className={`speed-button ${tab === k ? "selected" : ""}`} aria-pressed={tab === k} onClick={() => { setTab(k); setSure(""); }}>{l}</button>)}
        </div>
      </div>

      {tab === "mame" && <>
        {(gear.asks ?? []).map((a) => {
          const list = [...lendable(gear, a.kind)].sort((x, y) => y.cond - x.cond), it = GEAR_INFO[a.kind];
          return (
            <div key={a.id} className="panel subpage-panel">
              <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>{ui.stores.find((s) => s.id === a.store)?.who ?? sName(a.store)} si chce půjčit: {it.name.toLowerCase()}</h2>
                <p>„Ahoj, nemáte to na {daysText(a.days)} volné? Nám to vypadlo.“ Odvezl by to závoz {ui.when(T)}, zpátky {ui.when(ui.cal.open(T + a.days * 24))}. Odpověz do 22:00. Když pomůžeš, příště spíš půjčí i oni.</p></div></div>
              {list.length < 2 && <p style={{ fontSize: 13, color: "#b54708", margin: "0 0 8px" }}>{list.length ? "Máš to jen jednou, na tu dobu budeš bez toho." : "Teď nemáš žádný volný kus."}</p>}
              <div style={{ ...row, marginTop: 0 }}>
                {list.map((u) => <button key={u.id} className="start-button" onClick={() => { ui.change((g) => gearLend(g, a.id, u.id, absHour, ui.cal)); ui.say("↗", `Půjčíš: ${u.name}`, `${sName(a.store)} · odveze závoz ${ui.when(T)}`); }}>Půjčit {u.name} ({Math.round(u.cond)} %)</button>)}
                <button className="skip-button" onClick={() => ui.change((g) => ({ ...g, asks: g.asks?.filter((x) => x.id !== a.id) }))}>Teď ne</button>
              </div>
            </div>
          );
        })}
        {gear.orders.length > 0 && (
          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Na cestě</h2></div></div>
            <div style={grid}>{gear.orders.map((o) => (
              <div key={o.id} style={box}>
                <strong style={{ fontSize: 14 }}>{GEAR_INFO[o.kind].icon} {GEAR_INFO[o.kind].name}</strong>
                <div style={small}>{o.type === "nákup" ? "Nové" : `Půjčka na ${daysText(o.days ?? 1)} – ${o.from}`} · přijede {ui.when(o.at)}</div>
                {absHour < o.at - CUTOFF && <div style={row}><button className="speed-button" onClick={() => cancel(o)}>Zrušit{o.cost ? ` a vrátit ${kc(o.cost)}` : ""}</button></div>}
              </div>
            ))}</div>
          </div>
        )}
        {fixed.length > 0 && (
          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Porouchané na prodejně</h2><p>Servis přijede za pár hodin. Menší věci jde poslat do dílny za polovinu, ale vrátí se až dalším závozem.</p></div></div>
            <div style={grid}>{fixed.map((e) => {
              const sub: GearKind | null = e.kind === "kasa" ? "kasa" : e.kind === "tiskárna" ? "tiskarna" : e.kind === "chlazení" || e.kind === "mrazák" ? "chladbox" : null;
              const movable = ["kasa", "tiskárna", "váha"].includes(e.kind);
              return (
                <div key={e.id} style={{ ...box, borderColor: e.fixAt == null ? "#fda29b" : "#e4e7ec" }}>
                  <strong style={{ fontSize: 14 }}>{e.name}</strong>
                  <div style={{ fontSize: 13, color: "#b42318" }}>{e.fault ?? "porucha"}</div>
                  <div style={small}>{e.fixAt != null ? `Opravuje ${e.fixBy ?? "servis"}, hotovo ${ui.when(e.fixAt)}` : "Zatím to nikdo neřeší"}{covered.has(e.id) ? " · zastupuje to náhrada ✓" : ""}</div>
                  <div style={row}>
                    {e.fixAt == null && <button className="start-button" onClick={() => ui.onService(e.id)}>Zavolat servis</button>}
                    {e.fixAt == null && movable && <button className="speed-button" onClick={() => ui.onWorkshop(e.id)}>Poslat do dílny</button>}
                    {sub && !covered.has(e.id) && <button className="speed-button" onClick={() => openLoan(sub)}>Půjčit náhradu</button>}
                  </div>
                </div>
              );
            })}</div>
          </div>
        )}
        <div className="panel subpage-panel">
          <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Na prodejně</h2><p>Stav používáním klesá. Pod 60 % se to může porouchat, oprava předem je o 40 % levnější.</p></div></div>
          <div style={grid}>{[...gear.units].sort((a, b) => Number(!!b.broken && !b.repair) - Number(!!a.broken && !a.repair) || Number(!!b.loan) - Number(!!a.loan)).map(unit)}</div>
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 14, fontSize: 13.5, color: "#344054" }}>
            <input type="checkbox" checked={gear.auto !== false} onChange={(e) => { const on = e.target.checked; ui.change((g) => ({ ...g, auto: on })); }} />
            <span>Když rozbité vybavení nevyřeším do 18:00, pošle ho na opravu vedoucí směny.</span>
          </label>
        </div>
        {gear.log.length > 0 && (
          <div className="panel subpage-panel">
            <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Co závoz přivezl a odvezl</h2></div></div>
            {gear.log.slice(0, 12).map((l, i) => <div key={i} style={{ display: "flex", gap: 12, padding: "6px 0", borderTop: i ? "1px solid #edf0f4" : 0, fontSize: 13 }}><span style={{ ...small, minWidth: 100 }}>{ui.when(l.at)}</span><span>{l.text}</span></div>)}
          </div>
        )}
      </>}

      {tab === "nakup" && GROUPS.map((gr) => {
        const list = KINDS.filter((k) => GEAR_INFO[k].group === gr && GEAR_INFO[k].buy != null);
        if (!list.length) return null;
        return (
          <div key={gr} className="panel subpage-panel">
            <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>{gr}</h2></div></div>
            <div style={grid}>{list.map((k) => {
              const it = GEAR_INFO[k], price = it.buy ?? 0, full = tooMany(k), poor = price > cash;
              const have = gear.units.filter((u) => u.kind === k && !u.loan).length;
              return (
                <div key={k} style={{ ...box, display: "flex", flexDirection: "column" }}>
                  <strong style={{ fontSize: 14 }}>{it.icon} {it.name}</strong>
                  <div style={{ ...small, flex: 1, marginTop: 3 }}>{it.what}</div>
                  <div style={{ ...row, justifyContent: "space-between" }}>
                    <span><strong style={{ fontSize: 16 }}>{kc(price)}</strong> <span style={small}>· máme {have}</span></span>
                    <span style={{ display: "flex", gap: 6 }}>
                      {sure === k && <button className="speed-button" onClick={() => setSure("")}>Ne</button>}
                      <button className="start-button" disabled={full || poor} onClick={() => buy(k)}>{full ? "Už máme" : poor ? "Málo peněz" : sure === k ? "Ano, objednat" : "Koupit"}</button>
                    </span>
                  </div>
                </div>
              );
            })}</div>
          </div>
        );
      })}

      {tab === "pujcit" && (
        <div className="panel subpage-panel">
          <div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>Půjčit si</h2><p>Centrální sklad má všechno, ale platí se za den. Okolní prodejna půjčí zdarma, když to zrovna nepotřebuje.</p></div></div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: 10 }}>
            <label style={{ display: "grid", gap: 4, fontSize: 13 }}>Co potřebuješ
              <select style={field} value={kind} onChange={(e) => { const k = e.target.value as GearKind; setKind(k); setAsked(""); if (!GEAR_INFO[k].stores) setFrom(GEAR_CENTRAL); }}>
                {KINDS.filter((k) => GEAR_INFO[k].loan != null).map((k) => <option key={k} value={k}>{GEAR_INFO[k].name}</option>)}
              </select></label>
            <label style={{ display: "grid", gap: 4, fontSize: 13 }}>Odkud
              <select style={field} value={from} onChange={(e) => { setFrom(e.target.value); setAsked(""); }}>
                <option value={GEAR_CENTRAL}>{GEAR_CENTRAL} – {kc(info.loan ?? 0)} za den</option>
                {info.stores && ui.stores.map((s) => <option key={s.id} value={s.id}>{s.who} – zdarma</option>)}
              </select></label>
            <label style={{ display: "grid", gap: 4, fontSize: 13 }}>Na jak dlouho
              <select style={field} value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{daysText(n)}</option>)}
              </select></label>
          </div>
          <p style={{ ...small, margin: "12px 0 0" }}>{info.icon} {info.what}</p>
          <p style={{ fontSize: 13.5, color: "#344054", margin: "8px 0 0" }}>Přijede <strong>{ui.when(T)}</strong>, zpátky odjede ranním závozem <strong>{ui.when(ui.cal.open(T + lendDays * 24))}</strong>.</p>
          {ans && (
            <div style={{ marginTop: 12, display: "grid", gap: 6, maxWidth: 520 }}>
              <div style={{ justifySelf: "end", background: "#0050aa", color: "#fff", borderRadius: "14px 14px 4px 14px", padding: "8px 12px", fontSize: 13.5 }}>Ahoj, měli byste na půjčení: {info.name.toLowerCase()}? Potřebuju to na {daysText(days)}.</div>
              <div style={{ justifySelf: "start", background: "#f2f4f7", color: "#101828", borderRadius: "14px 14px 14px 4px", padding: "8px 12px", fontSize: 13.5 }}>
                <strong style={{ display: "block", fontSize: 12 }}>{store?.who}</strong>
                {!ans.ok ? ans.text : ans.days >= days ? "Jo, máme. Dám ti to na ranní závoz, vrať to pak stejně." : `Máme, ale můžu ti to dát jen na ${daysText(ans.days)}, pak to potřebujeme zpátky.`}
              </div>
            </div>
          )}
          <div style={{ ...row, marginTop: 14 }}>
            {tooMany(kind) ? <span style={small}>Tohle už máš půjčené nebo na cestě.</span>
              : central ? <button className="start-button" disabled={cost > cash} onClick={() => lend(kind, GEAR_CENTRAL, days, info.loan ?? 0)}>{cost > cash ? "Málo peněz" : `Půjčit za ${kc(cost)}`}</button>
              : !ans ? <button className="start-button" onClick={() => setAsked(ask)}>Zeptat se</button>
              : ans.ok ? <button className="start-button" onClick={() => lend(kind, from.replace("Prodejna ", ""), lendDays, 0)}>Beru na {daysText(lendDays)}</button>
              : <button className="speed-button" onClick={() => { setFrom(GEAR_CENTRAL); setAsked(""); }}>Vzít z centrálního skladu</button>}
          </div>
        </div>
      )}
    </div>
  );
}
const pillOf = (text: string, bg: string, color: string) => <span style={pill(bg, color)}>{text}</span>;

/* ======================= osy ======================= */
/* Akční osy – náhrada akčního ostrova.
 * Čtyři místa na prodejně: konec chlazení MOPRO, konec pultu MASO, spodek regálu s pečivem a samostatný regál TROSO.
 * Každý akční den (středa, neděle) přijede nová akce. Po zavíračce se stará posune dál (na kraj / o patro níž / o pole dál)
 * a na její místo přijde nová – prodává se tedy nová i stará. Co se už nevejde, stáhne se z osy.
 * Stav drží page.tsx (klíč sms-osy-v1), tady je sortiment, pravidla a stránka Obchod → Akční osy. */



export type OsaAxis = "mopro" | "maso" | "pekarna" | "troso";
export const OSA_AXES: OsaAxis[] = ["mopro", "maso", "pekarna", "troso"];

// Značka u akčního zboží: na které ose je, z které akce (den závozu), běžná cena, štítek z letáku, police a pevná trvanlivost.
export type OsaTag = { axis: OsaAxis; wave: number; reg: number; tag?: string; lv: 0 | 1 | 2; exp: number };
export type OsaProduct = {
  id: string; name: string; price: number; shelf: number; min: number; max: number; warehouse: number; perHour: number;
  shelfLife: number; expires: number; ordered: number; orderAt: number | null; discount: boolean; discountPct?: number;
  promo?: { key: string; name: string; from: number; until: number }; osa?: OsaTag;
};
export type OsaItem = { id: string; name: string; price: number; reg: number; tag?: string; perHour: number; life: number; qty: number };
export type OsaPend = { wave: number; from: number; until: number; items: OsaItem[] };
export type OsaBuilt = { wave: number; day: number; by: "me" | "staff" | "night"; score: number };
export type OsaHist = { axis: OsaAxis; wave: number; delivered: number; written: number; returned: number };
export type OsyState = {
  init: boolean;
  n: number; // pořadí akce (kolikátý závoz) – podle něj se točí sortiment
  seen: number; // poslední akční den, ze kterého už závoz přijel
  pend: Partial<Record<OsaAxis, OsaPend>>; // nová akce na paletě ve skladu, čeká na postavení
  built: Partial<Record<OsaAxis, OsaBuilt>>;
  plan: Partial<Record<OsaAxis, number>>; // kolik zboží chceš na příští akci (1 = podle centrály)
  hist: OsaHist[];
  night?: number; // den, kdy akci staví noční parta
  map?: boolean; // osy už jsou na mapě prodejny
};
export const EMPTY_OSY: OsyState = { init: false, n: 0, seen: 0, pend: {}, built: {}, plan: {}, hist: [] };
export const isOsy = (x: unknown): boolean => {
  const s = x as OsyState | null;
  return !!s && typeof s === "object" && typeof s.init === "boolean" && !!s.pend && !!s.built && !!s.plan && Array.isArray(s.hist);
};

export const OSA_INFO: Record<OsaAxis, { name: string; icon: string; cat: "MOPRO" | "MASO" | "Pečivo" | "Trvanlivé a koření"; places: string[]; count: number; where: string }> = {
  mopro: { name: "MOPRO", icon: "🥛", cat: "MOPRO", places: ["Nová akce", "Kraj – stará akce"], count: 4, where: "na konci chlazení MOPRO" },
  maso: { name: "MASO", icon: "🥩", cat: "MASO", places: ["Nová akce", "Kraj – stará akce"], count: 4, where: "na konci pultu s masem" },
  pekarna: { name: "Pekárna", icon: "🥐", cat: "Pečivo", places: ["Horní patro – nová akce", "2. patro", "3. patro", "Dolní patro"], count: 3, where: "na konci regálu s pečivem" },
  troso: { name: "TROSO", icon: "🛒", cat: "Trvanlivé a koření", places: ["1. pole – nová akce", "2. pole", "3. pole", "4. pole – poslední"], count: 8, where: "samostatný regál" },
};
export const osaCatOf = (p: { osa?: OsaTag }) => (p.osa ? OSA_INFO[p.osa.axis].cat : null);

/* ---------- Sortiment ---------- */

// [název, běžná cena, prodej za hodinu, trvanlivost ve dnech, štítek, měsíce (jen sezónní zboží)]
type Row = [name: string, reg: number, perHour: number, life: number, tag?: string, months?: number[]];
const XXL = "XXL", DUO = "DUOPACK", PLUS = "2+1 ZDARMA";
const POOL: Record<OsaAxis, Row[]> = {
  mopro: [
    ["Máslo 250 g", 59.9, 1.3, 30], ["Eidam 30 % plátky XXL 500 g", 119.9, 0.8, 28, XXL], ["Gouda blok XXL 1 kg", 219.9, 0.5, 35, XXL],
    ["Ovocný dezert z kysané smetany 150 g", 14.9, 1.3, 18], ["Řecký jogurt XXL 1 kg", 99.9, 0.7, 20, XXL], ["Bílý jogurt smetanový 400 g", 32.9, 0.8, 18],
    ["Zakysaná smetana XXL 400 g", 34.9, 0.8, 21, XXL], ["Smetana ke šlehání 33 % 2× 250 ml", 69.9, 0.8, 14, DUO], ["Mozzarella 3× 125 g", 74.9, 0.7, 20, PLUS],
    ["Čerstvý sýr pomazánkový 2× 200 g", 59.9, 0.7, 28, DUO], ["Tvaroh polotučný 3× 250 g", 77.7, 0.7, 16, PLUS], ["Hermelín 4× 100 g", 109.9, 0.5, 24, XXL],
    ["Vajíčková pomazánka 150 g", 27.5, 0.8, 12], ["Pařížský salát XXL 400 g", 59.9, 0.6, 12, XXL], ["Čerstvé mléko 1,5 l", 36.9, 1.2, 9],
    ["Čokoládový puding 4× 125 g", 44.9, 0.8, 24, DUO], ["Parenica uzená 200 g", 64.9, 0.6, 30], ["Balkánský sýr XXL 400 g", 89.9, 0.5, 40, XXL],
    ["Raclette plátky 400 g", 139.9, 0.6, 35, XXL, [11, 12, 1]], ["Fondue směs sýrů 400 g", 149.9, 0.4, 35, undefined, [12, 1]],
    ["Grilovací sýr 2× 200 g", 99.9, 0.7, 40, DUO, [5, 6, 7, 8]], ["Ledová káva s mlékem 4× 250 ml", 99.6, 0.7, 40, DUO, [6, 7, 8]],
  ],
  maso: [
    ["Kuřecí prsní řízky XXL 1 kg", 199.9, 1.0, 6, XXL], ["Vepřová pečeně bez kosti 1 kg", 129.9, 0.9, 9], ["Mleté maso mix XXL 1 kg", 169.9, 1.0, 5, XXL],
    ["Vepřová krkovice bez kosti 1 kg", 159.9, 0.9, 8], ["Kuřecí stehna XXL 1,5 kg", 129.9, 0.9, 6, XXL], ["Hovězí zadní 600 g", 209.9, 0.5, 9],
    ["Vídeňské párky XXL 400 g", 109.9, 0.9, 16, XXL], ["Moravská klobása 500 g", 119.9, 0.7, 18], ["Šunka nejvyšší jakosti 2× 150 g", 99.9, 0.8, 16, DUO],
    ["Anglická slanina 2× 150 g", 89.9, 0.7, 20, DUO], ["Kuřecí křídla marinovaná 800 g", 109.9, 0.6, 7], ["Krůtí prsa 500 g", 149.9, 0.5, 6],
    ["Vysočina krájená XXL 300 g", 84.9, 0.7, 30, XXL], ["Paštika 3× 100 g", 59.7, 0.6, 40, PLUS], ["Vepřová žebra 1 kg", 139.9, 0.6, 8],
    ["Losos filet 2× 125 g", 219.9, 0.5, 7, DUO],
    ["Filety z kapra 500 g", 199.9, 0.9, 5, undefined, [12]], ["Bílá klobása vinná 600 g", 129.9, 0.9, 12, undefined, [12]], ["Kachna celá 2,2 kg", 249.9, 0.4, 9, undefined, [11, 12]],
    ["Grilovací klobásky mix XXL 800 g", 169.9, 1.0, 14, XXL, [5, 6, 7, 8]], ["Marinovaná krkovice na gril 1 kg", 189.9, 0.9, 8, undefined, [5, 6, 7, 8]], ["Jehněčí kýta 1 kg", 379.9, 0.3, 9, undefined, [3, 4]],
  ],
  pekarna: [
    ["Toustový chléb XXL 750 g", 36.9, 0.9, 10, XXL], ["Koblihy s marmeládou 6 ks", 54.9, 0.9, 5, PLUS], ["Croissanty máslové 5 ks", 59.9, 0.8, 12],
    ["Kváskový chléb krájený 800 g", 49.9, 0.8, 6], ["Muffiny čokoládové 4 ks", 49.9, 0.7, 16], ["Donuty s polevou 4 ks", 59.9, 0.7, 6],
    ["Hamburgerové housky XXL 6 ks", 39.9, 0.6, 14, XXL], ["Tortilly pšeničné 2× 6 ks", 69.9, 0.6, 30, DUO], ["Bábovka mramorová 400 g", 64.9, 0.6, 18],
    ["Celozrnné bagety k dopečení 2× 300 g", 44.9, 0.7, 25, DUO], ["Závin jablečný 350 g", 59.9, 0.6, 8], ["Šáteček s tvarohem 4 ks", 49.9, 0.8, 4, PLUS],
    ["Brioška máslová 400 g", 54.9, 0.6, 12], ["Pita chléb 5 ks", 34.9, 0.5, 14],
    ["Máslová vánočka s mandlemi 350 g", 49.9, 1.3, 9, undefined, [11, 12]], ["Štola s rozinkami 500 g", 99.9, 0.8, 40, undefined, [11, 12]], ["Mazanec máslový 400 g", 59.9, 1.2, 9, undefined, [3, 4]],
  ],
  troso: [
    // sladké
    ["Mléčná čokoláda XXL 300 g", 99.9, 1.0, 200, XXL], ["Gumoví medvídci XXL 1 kg", 119.9, 0.7, 250, XXL], ["Bonbony ovocné mix XXL 750 g", 89.9, 0.7, 300, XXL],
    ["Čokoládové tyčinky 10 ks", 109.9, 0.8, 180, XXL], ["Oplatky s náplní 5× 50 g", 59.9, 0.8, 180, PLUS], ["Sušenky máslové 2× 200 g", 69.9, 0.6, 180, DUO],
    // slané
    ["Brambůrky solené XXL 300 g", 59.9, 1.0, 120, XXL], ["Arašídy pražené XXL 500 g", 79.9, 0.7, 200, XXL], ["Tyčinky slané 3× 200 g", 47.7, 0.8, 180, PLUS], ["Popcorn do mikrovlnky 6× 100 g", 74.9, 0.5, 250, XXL],
    // pečení a trvanlivé
    ["Hladká mouka 5× 1 kg", 99.5, 0.6, 200, XXL], ["Cukr krupice XXL 5 kg", 119.9, 0.6, 700, XXL], ["Řepkový olej 2 l", 99.9, 0.7, 300, XXL], ["Těstoviny vřetena XXL 1 kg", 44.9, 0.8, 500, XXL],
    ["Rýže dlouhozrnná XXL 5 kg", 199.9, 0.4, 500, XXL], ["Rajčatové pyré 3× 500 g", 74.7, 0.6, 500, PLUS], ["Tuňák ve vlastní šťávě 4× 160 g", 139.6, 0.6, 700, XXL], ["Kečup jemný XXL 1 kg", 64.9, 0.5, 300, XXL],
    // káva, nápoje
    ["Zrnková káva 2× 1 kg", 749.9, 0.4, 300, DUO], ["Mletá káva XXL 500 g", 179.9, 0.6, 300, XXL], ["Pomerančová šťáva 100 % 4× 1 l", 179.6, 0.6, 200, XXL], ["Světlý ležák 8× 0,5 l", 159.9, 0.9, 150, XXL],
    // drogerie a domácnost
    ["Prací gel XXL 100 dávek", 499.9, 0.4, 900, XXL], ["Kapsle do myčky XXL 80 ks", 349.9, 0.4, 900, XXL], ["Toaletní papír XXL 24 rolí", 219.9, 0.9, 900, XXL], ["Kuchyňské utěrky XXL 8 rolí", 149.9, 0.6, 900, XXL],
    ["Sprchový gel 2× 500 ml", 99.9, 0.5, 900, DUO], ["Zubní pasta 3× 75 ml", 119.7, 0.5, 900, PLUS], ["Aviváž XXL 3 l", 129.9, 0.4, 900, XXL],
    // zvířata
    ["Granule pro psy XXL 10 kg", 399.9, 0.3, 400, XXL], ["Kapsičky pro kočky 24× 100 g", 219.9, 0.5, 500, XXL], ["Konzervy pro psy 6× 400 g", 149.9, 0.4, 700, XXL], ["Granule pro kočky XXL 4 kg", 249.9, 0.3, 400, XXL], ["Podestýlka pro kočky 10 l", 119.9, 0.4, 900],
    // podle období
    ["Čokoládová kolekce XXL 1 kg", 299.9, 0.8, 120, XXL, [11, 12]], ["Mletý cukr a vanilkový cukr – sada na cukroví", 59.9, 0.8, 400, undefined, [11, 12]], ["Mandle a ořechy na pečení XXL 500 g", 189.9, 0.7, 200, XXL, [11, 12]], ["Kompot broskvový 3× 820 g", 149.7, 0.7, 700, PLUS, [12, 1]],
    ["Vitamin C a čaje proti nachlazení", 129.9, 0.6, 500, undefined, [1, 2, 3]], ["Müsli a ovesné vločky XXL 1 kg", 84.9, 0.6, 250, XXL, [1, 2]],
    ["Úklidová sada na jarní úklid", 179.9, 0.6, 900, undefined, [3, 4]], ["Čokoládová vajíčka XXL 500 g", 129.9, 0.9, 120, XXL, [3, 4]],
    ["Omáčky na gril 3× 250 ml", 119.7, 0.8, 250, PLUS, [5, 6, 7, 8]], ["Dřevěné uhlí XXL 5 kg", 149.9, 0.7, 900, XXL, [5, 6, 7, 8]], ["Minerální voda 12× 1,5 l", 143.9, 0.8, 300, XXL, [6, 7, 8]],
    ["Zavařovací sklenice 10 ks", 129.9, 0.7, 900, undefined, [6, 7, 8, 9]], ["Želírovací cukr 3× 500 g", 119.7, 0.7, 500, PLUS, [6, 7, 8, 9]], ["Ocet a nálev na okurky 3× 1 l", 74.7, 0.7, 700, PLUS, [7, 8, 9]],
    ["Svačinky do školy – mix tyčinek 20 ks", 129.9, 0.7, 200, XXL, [8, 9]], ["Čaj ovocný XXL 60 sáčků", 69.9, 0.6, 500, XXL, [9, 10, 11]],
  ],
};
const SPEED = 0.8; // celkový prodej os, aby akce přidaly k tržbám rozumně

const hashO = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; h ^= h >>> 15; return Math.imul(h, 2246822507) >>> 0; };
const rnd01 = (s: string) => (hashO(s) % 10007) / 10007;

export type OsyCal = {
  isPromo: (d: number) => boolean; isClosed: (d: number) => boolean; month: (d: number) => number;
  openDays: (from: number, to: number) => number; hours: number;
};
export const nextPromo = (d: number, cal: OsyCal) => { let x = d + 1; for (let i = 0; i < 14 && !cal.isPromo(x); i++) x++; return x; };
export const lastPromo = (d: number, cal: OsyCal) => { let x = d; for (let i = 0; i < 14 && !cal.isPromo(x); i++) x--; return x; };

// Co přijede v daný akční den (pevné podle dne a pořadí, takže jde ukázat dopředu).
export function osaWave(axis: OsaAxis, wave: number, n: number, factor: number, cal: OsyCal): OsaPend {
  const from = wave + 1, until = nextPromo(wave, cal);
  const m = cal.month(from);
  const sorted = [...POOL[axis]].sort((a, b) => rnd01(a[0]) - rnd01(b[0]));
  const sea = sorted.filter((r) => r[5]?.includes(m)), year = sorted.filter((r) => !r[5]);
  const info0 = OSA_INFO[axis], cnt = info0.count, // sezónního jen tolik, aby na sousedních místech neleželo to samé
    nSea = sea.length ? Math.max(1, Math.floor(sea.length / info0.places.length)) : 0, nYear = cnt - nSea;
  const rows = [
    ...Array.from({ length: nSea }, (_, i) => sea[(n * nSea + i) % sea.length]),
    ...Array.from({ length: nYear }, (_, i) => year[(n * nYear + i) % year.length]),
  ];
  const days = Math.max(1, cal.openDays(from, until));
  const items = rows.map((r, i): OsaItem => {
    const [name, reg, ph, life, tag] = r, key = `${axis}${wave}${name}`;
    const pct = 0.2 + rnd01(`${key}p`) * 0.22;
    const price = Math.max(4.9, Math.floor(reg * (1 - pct)) + 0.9);
    const perHour = Math.round(ph * SPEED * (0.85 + rnd01(`${key}h`) * 0.3) * 100) / 100;
    const qty = Math.max(6, Math.ceil(perHour * 0.6 * cal.hours * days * (1.15 + rnd01(`${key}q`) * 0.7) * factor));
    return { id: `osa-${axis}-${wave}-${i}`, name, price, reg, tag: tag ?? (pct >= 0.36 ? "SUPER CENA" : undefined), perHour, life, qty };
  });
  return { wave, from, until, items };
}

/* ---------- Místa na ose ---------- */

// Které akce teď na ose jsou, od nejnovější po nejstarší (index = místo).
export function osaPlaces<T extends OsaProduct>(axis: OsaAxis, st: OsyState, products: T[]): { wave: number; items: T[] }[] {
  const by = new Map<number, T[]>();
  products.forEach((p) => { if (p.osa?.axis === axis) by.set(p.osa.wave, [...(by.get(p.osa.wave) ?? []), p]); });
  const top = st.built[axis]?.wave;
  if (top != null && !by.has(top)) by.set(top, []);
  return [...by.entries()].sort((a, b) => b[0] - a[0]).map(([wave, items]) => ({ wave, items }));
}

// Jak se zboží na ose prodává: nové nejvíc (podle toho, jak je osa postavená), staré na kraji už míň.
const PLACE_F = [1, 0.55, 0.4, 0.3];
const scoreF = (score: number) => 0.8 + Math.max(0, Math.min(100, score)) / 250;
export function osaSales(p: OsaProduct, st: OsyState, d: number, places: Map<string, number>): number {
  if (!p.osa) return 1;
  const i = places.get(`${p.osa.axis}${p.osa.wave}`) ?? 0;
  if (i > 0) return PLACE_F[Math.min(i, PLACE_F.length - 1)];
  return (p.promo && d < p.promo.from ? 0.6 : 1) * scoreF(st.built[p.osa.axis]?.score ?? 60);
}
export const osaPlaceMap = (st: OsyState, products: OsaProduct[]) => {
  const m = new Map<string, number>();
  OSA_AXES.forEach((a) => osaPlaces(a, st, products).forEach((x, i) => m.set(`${a}${x.wave}`, i)));
  return m;
};
// Sezónní zboží z centrály (Vánoce, Silvestr…) stojí na regálu TROSO – prodává se podle toho, jestli je regál postavený.
export const trosoFactor = (st: OsyState, d: number) => { const b = st.built.troso; return !b || d - b.day > 5 ? 0.85 : 0.75 + b.score / 200; };

/* ---------- Postavení osy ---------- */

export type OsaLevels = Record<string, 0 | 1 | 2>; // 0 = dole, 1 = ve výšce očí, 2 = nahoře
const bigItem = (x: { tag?: string }) => x.tag === XXL;
const topItems = (items: OsaItem[]) => [...items].filter((x) => !bigItem(x)).sort((a, b) => b.perHour * b.price - a.perHour * a.price).slice(0, Math.max(1, Math.round(items.length / 4))).map((x) => x.id);
// Rozložení, jaké by udělal zkušený vedoucí: velké dolů, taháky do výšky očí, zbytek tam, kde je místo.
export function osaSuggest(items: OsaItem[]): OsaLevels {
  const out: OsaLevels = {}, n = [0, 0, 0], cap = Math.ceil(items.length / 3);
  const top = new Set(topItems(items));
  const put = (id: string, l: 0 | 1 | 2) => { out[id] = l; n[l]++; };
  items.filter(bigItem).forEach((x) => put(x.id, 0));
  items.filter((x) => top.has(x.id)).forEach((x) => put(x.id, 1));
  items.filter((x) => out[x.id] == null).forEach((x) => put(x.id, n[2] < cap ? 2 : 1));
  // Prázdná police nesmí zůstat – vezme se z té nejplnější (taháky zůstávají ve výšce očí).
  if (items.length >= 3) ([0, 1, 2] as const).forEach((l) => {
    if (n[l]) return;
    const from = ([0, 1, 2] as const).reduce((a, b) => (n[b] > n[a] ? b : a));
    const x = items.find((y) => out[y.id] === from && !top.has(y.id)) ?? items.find((y) => out[y.id] === from);
    if (x) { out[x.id] = l; n[from]--; n[l]++; }
  });
  return out;
}
export function osaScore(axis: OsaAxis, items: OsaItem[], lv: OsaLevels): { score: number; notes: string[] } {
  if (axis === "pekarna") return { score: 100, notes: [] };
  const notes: string[] = [];
  let score = 100;
  const n = [0, 1, 2].map((l) => items.filter((x) => (lv[x.id] ?? 1) === l).length);
  const need = Math.min(3, items.length), empty = need === 3 ? n.filter((x) => !x).length : 0;
  if (empty) { score -= empty * 18; notes.push(empty === 1 ? "Jedna police je prázdná." : `Prázdné police: ${empty}.`); }
  const spare = need === 3 ? Math.max(0, 3 - items.filter((x) => !bigItem(x)).length) : 0; // když jsou skoro samé XXL, někde být musí
  const high = items.filter((x) => bigItem(x) && (lv[x.id] ?? 1) !== 0);
  if (high.length > spare) { score -= Math.round(((high.length - spare) / items.length) * 90); notes.push(`XXL balení patří dolů: ${high.slice(0, 2).map((x) => x.name).join(", ")}${high.length > 2 ? "…" : ""}.`); }
  const lost = topItems(items).filter((id) => (lv[id] ?? 1) !== 1);
  if (lost.length) { score -= Math.min(30, lost.length * 15); notes.push(`Tahák dej do výšky očí: ${items.find((x) => x.id === lost[0])!.name}.`); }
  return { score: Math.max(20, score), notes };
}

export type OsaOut<T> = { p: T; qty: number; how: "odpis" | "vrácení"; note: string };
export const OSA_RETURN = 5; // vrácení centrále: doprava za kus

// Stará akce se posune o místo dál, co už nemá místo, stáhne se, a na první místo přijde nová.
export function osaBuild<T extends OsaProduct>(st0: OsyState, prods0: T[], axis: OsaAxis, day: number, by: OsaBuilt["by"], lv: OsaLevels, score: number): { st: OsyState; prods: T[]; out: OsaOut<T>[]; moved: number } {
  const pend = st0.pend[axis];
  if (!pend) return { st: st0, prods: prods0, out: [], moved: 0 };
  const info = OSA_INFO[axis];
  const out: OsaOut<T>[] = [];
  let hist = st0.hist;
  const old = osaPlaces(axis, st0, prods0).filter((x) => x.items.length);
  const drop = new Set<number>(old.slice(info.places.length - 1).map((x) => x.wave));
  let moved = 0;
  let prods = prods0.flatMap((p): T[] => {
    if (p.osa?.axis !== axis) return [p];
    const left = p.shelf + p.warehouse;
    if (drop.has(p.osa.wave)) {
      if (left > 0) {
        const how = axis === "troso" ? "vrácení" : "odpis";
        out.push({ p, qty: left, how, note: `stažené z akční osy ${info.name}` });
        hist = histAdd(hist, axis, p.osa.wave, how === "odpis" ? { written: left } : { returned: left });
      }
      return [];
    }
    moved += left;
    // Na kraji je míň místa – co se nevejde, čeká ve skladu a doplní se, jak se vyprodává.
    const max = Math.max(4, Math.ceil(p.max * 0.7)), shelf = Math.min(left, max);
    return [{ ...p, max, min: 0, shelf, warehouse: left - shelf }];
  });
  const fresh = pend.items.map((x) => {
    const max = Math.max(8, Math.ceil(x.qty * 0.6)), shelf = Math.min(x.qty, max);
    return {
      id: x.id, name: x.name, category: "Akční zboží", price: x.price, shelf, min: x.qty > shelf ? Math.max(1, Math.round(max * 0.2)) : 0, max, warehouse: x.qty - shelf,
      perHour: x.perHour, shelfLife: x.life, expires: pend.wave + x.life, ordered: 0, orderAt: null, discount: false,
      promo: { key: `osa-${axis}`, name: `Akční osa ${info.name}`, from: pend.from, until: pend.until },
      osa: { axis, wave: pend.wave, reg: x.reg, ...(x.tag ? { tag: x.tag } : {}), lv: lv[x.id] ?? 1, exp: pend.wave + x.life },
    } as unknown as T;
  });
  const ids = new Set(fresh.map((x) => x.id));
  prods = [...prods.filter((p) => !ids.has(p.id)), ...fresh];
  hist = histAdd(hist, axis, pend.wave, { delivered: pend.items.reduce((n, x) => n + x.qty, 0) });
  const pendNext = { ...st0.pend };
  delete pendNext[axis];
  return { st: { ...st0, pend: pendNext, built: { ...st0.built, [axis]: { wave: pend.wave, day, by, score } }, hist }, prods, out, moved };
}
function histAdd(hist: OsaHist[], axis: OsaAxis, wave: number, add: Partial<Pick<OsaHist, "delivered" | "written" | "returned">>): OsaHist[] {
  const i = hist.findIndex((x) => x.axis === axis && x.wave === wave);
  const cur = i >= 0 ? hist[i] : { axis, wave, delivered: 0, written: 0, returned: 0 };
  const next = { ...cur, delivered: cur.delivered + (add.delivered ?? 0), written: cur.written + (add.written ?? 0), returned: cur.returned + (add.returned ?? 0) };
  return (i >= 0 ? hist.map((x, k) => (k === i ? next : x)) : [...hist, next]).slice(-80);
}
// Lidé ze směny: postaví to zhruba správně, ale s pár chybami.
export const osaStaff = (axis: OsaAxis, items: OsaItem[], errors: number): { lv: OsaLevels; score: number } => {
  const lv = osaSuggest(items);
  for (let i = 0; i < errors && items.length; i++) lv[items[Math.floor(Math.random() * items.length)].id] = Math.floor(Math.random() * 3) as 0 | 1 | 2;
  return { lv, score: axis === "pekarna" ? Math.max(60, 95 - errors * 12) : Math.max(45, osaScore(axis, items, lv).score - errors * 4) };
};

/* ---------- Ráno v 6:00 ---------- */

export type OsaMorning<T> = { st: OsyState; prods: T[]; out: OsaOut<T>[]; arrived: OsaPend[]; cut: string[] };
// Prošlé zboží z os jde do odpisu, zboží před koncem se zlevní a v akční den přijede nová akce na paletě.
export function osyMorning<T extends OsaProduct>(st0: OsyState, prods0: T[], d: number, cal: OsyCal): OsaMorning<T> {
  let st = st0;
  const out: OsaOut<T>[] = [], cut: string[] = [], arrived: OsaPend[] = [];
  const promoToday = cal.isPromo(d) && !cal.isClosed(d);
  const lastWave = new Map<OsaAxis, number>();
  OSA_AXES.forEach((a) => { const pl = osaPlaces(a, st, prods0); if (pl.length >= OSA_INFO[a].places.length) lastWave.set(a, pl[OSA_INFO[a].places.length - 1].wave); });
  let prods = prods0.flatMap((p): T[] => {
    const o = p.osa;
    if (!o) return [p];
    // Doplnění ze skladu trvanlivost neprodlouží – kus na paletě je stejně starý.
    let x: T = p.expires > o.exp ? { ...p, expires: o.exp } : p;
    const left = x.shelf + x.warehouse;
    if (x.expires < d) {
      if (left > 0) { out.push({ p: x, qty: left, how: "odpis", note: `prošlé na akční ose ${OSA_INFO[o.axis].name}` }); st = { ...st, hist: histAdd(st.hist, o.axis, o.wave, { written: left }) }; }
      return [];
    }
    const want = x.expires === d ? 50 : x.shelfLife <= 60 && x.expires === d + 1 ? 30 : promoToday && lastWave.get(o.axis) === o.wave ? 50 : 0;
    if (left > 0 && want > (x.discount ? x.discountPct ?? 30 : 0)) { x = { ...x, discount: true, discountPct: want }; cut.push(`${x.name} −${want} %`); }
    return [x];
  });
  // Závoz: poslední akční den, který ještě nepřijel (když bylo zavřeno, přijede nejbližší otevřený den).
  const w = lastPromo(d, cal);
  if (w > st.seen && !cal.isClosed(d)) {
    const pend = { ...st.pend };
    OSA_AXES.forEach((a) => {
      const nw = osaWave(a, w, st.n, st.plan[a] ?? 1, cal);
      const left = pend[a];
      // Minulou akci nikdo nepostavil – zůstane na paletě a přidá se k nové.
      pend[a] = left ? { ...nw, items: [...nw.items, ...left.items.filter((x) => left.wave + x.life > w + 2)] } : nw;
      arrived.push(nw);
    });
    st = { ...st, pend, seen: w, n: st.n + 1 };
  }
  return { st, prods, out, arrived, cut };
}

// První spuštění: na osách už běží aktuální akce a na kraji zbytky těch starších, ať není prodejna prázdná.
export function osySeed<T extends OsaProduct>(d: number, hour: number, cal: OsyCal): { st: OsyState; prods: T[] } {
  let st: OsyState = { ...EMPTY_OSY, init: true };
  let prods: T[] = [];
  const waves: number[] = [];
  let w = lastPromo(d - 1, cal);
  for (let i = 0; i < 4 && w > d - 20; i++) { waves.unshift(w); w = lastPromo(w - 1, cal); }
  waves.forEach((wave) => {
    OSA_AXES.forEach((a) => {
      const pd = osaWave(a, wave, st.n, 1, cal);
      const r = osaBuild<T>({ ...st, pend: { ...st.pend, [a]: pd } }, prods, a, wave, "staff", osaSuggest(pd.items), 75);
      st = r.st; prods = r.prods;
    });
    st = { ...st, n: st.n + 1, seen: wave };
  });
  // Kolik toho ze starších akcí zbylo.
  const LEFT = [0.75, 0.25, 0.12, 0.06], pm = osaPlaceMap(st, prods);
  prods = prods.flatMap((p): T[] => {
    const i = pm.get(`${p.osa!.axis}${p.osa!.wave}`) ?? 0;
    const q = Math.round((p.shelf + p.warehouse) * LEFT[Math.min(i, 3)] * (0.5 + rnd01(p.id) * 0.9));
    if (q <= 0 || p.expires <= d) return [];
    const shelf = Math.min(q, p.max);
    return [{ ...p, shelf, warehouse: q - shelf, min: Math.min(p.min, Math.floor(q * 0.2)) }];
  });
  st = { ...st, hist: [] };
  prods.forEach((p) => { st = { ...st, hist: histAdd(st.hist, p.osa!.axis, p.osa!.wave, { delivered: p.shelf + p.warehouse }) }; });
  if (cal.isPromo(d) && !cal.isClosed(d) && hour >= 6) { const m = osyMorning(st, prods, d, cal); st = m.st; prods = m.prods; }
  return { st, prods };
}

/* ---------- Stránka Obchod → Akční osy ---------- */

const CSS = `
.osy { display: grid; gap: 16px; margin-top: 22px; }
.osy-top { display: flex; flex-wrap: wrap; gap: 14px; align-items: center; padding: 16px 18px; border-radius: 10px; background: #fff; border: 1px solid #dfe4ea; }
.osy-top h2 { margin: 0; font-size: 16px; font-weight: 600; }
.osy-top p { margin: 4px 0 0; font-size: 13px; color: #626f7e; max-width: 640px; line-height: 1.45; }
.osy-next { margin-left: auto; background: #ffd800; color: #17202b; border-radius: 8px; padding: 9px 14px; font-size: 13px; font-weight: 700; }
.osy-next b { display: block; font-size: 17px; }
.osy-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 430px), 1fr)); gap: 16px; }
.osy-card { border: 1px solid #dfe4ea; border-radius: 10px; background: #fff; overflow: hidden; min-width: 0; }
.osy-h { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 12px 14px; }
.osy-h h3 { margin: 0; font-size: 15px; font-weight: 600; color: #17202b; }
.osy-h small { color: #667085; font-size: 12.5px; }
.osy-pill { margin-left: auto; font-size: 12px; font-weight: 700; padding: 3px 10px; border-radius: 20px; }
.osy-shelf { display: flex; gap: 0; padding: 0 12px 12px; }
.osy-shelf.down { flex-direction: column; }
.osy-place { flex: 1 1 0; min-width: 0; padding: 9px; border: 1px solid; border-right-width: 0; }
.osy-place:first-child { border-radius: 10px 0 0 10px; }
.osy-place:last-child { border-radius: 0 10px 10px 0; border-right-width: 1px; }
.osy-shelf.two .osy-place:first-child { flex-grow: 1.7; }
.osy-shelf.down .osy-place { border-right-width: 1px; border-bottom-width: 0; }
.osy-shelf.down .osy-place:first-child { border-radius: 10px 10px 0 0; }
.osy-shelf.down .osy-place:last-child { border-radius: 0 0 10px 10px; border-bottom-width: 1px; }
.osy-pl { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 8px; font-size: 12px; font-weight: 700; margin-bottom: 7px; color: #101828; }
.osy-pl span { font-weight: 500; color: #475467; }
.osy-items { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 7px; }
.osy-it { position: relative; background: #fff; border: 1px solid #e4e7ec; border-radius: 9px; padding: 8px; font-size: 12px; min-width: 0; color: #101828; }
.osy-it.low { border-color: #fda29b; }
.osy-it .nm { font-weight: 600; line-height: 1.25; min-height: 30px; overflow-wrap: anywhere; }
.osy-tag { display: inline-block; font-size: 10.5px; font-weight: 800; padding: 1px 6px; border-radius: 4px; margin-bottom: 4px; background: #c8102e; color: #fff; }
.osy-tag.xxl { background: #ffd800; color: #17202b; }
.osy-pr { white-space: nowrap; display: flex; align-items: baseline; gap: 6px; margin-top: 4px; }
.osy-pr b { font-size: 15.5px; color: #c8102e; letter-spacing: -.02em; }
.osy-pr s { color: #667085; font-size: 11.5px; }
.osy-bar { height: 5px; border-radius: 3px; background: #eaecf0; margin-top: 6px; overflow: hidden; }
.osy-bar i { display: block; height: 100%; border-radius: 3px; }
.osy-q { flex-wrap: wrap; gap: 0 6px; display: flex; justify-content: space-between; font-size: 11.5px; color: #475467; margin-top: 3px; }
.osy-act { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.osy-act button, .osy-lv button { border: 1px solid #d0d5dd; background: #fff; color: #344054; border-radius: 6px; font: inherit; font-size: 11.5px; font-weight: 600; padding: 3px 7px; cursor: pointer; }
.osy-act button:hover, .osy-lv button:hover { background: #f2f4f7; }
.osy-lv button.on { background: #0050aa; border-color: #0050aa; color: #fff; }
.osy-empty { font-size: 12.5px; color: #475467; padding: 6px 0; }
.osy-pend { margin: 0 12px 12px; border: 1px solid #ecd68a; background: #fffcf0; border-radius: 8px; padding: 12px; }
.osy-pend h4 { margin: 0 0 3px; font-size: 14px; color: #101828; }
.osy-pend p { margin: 0 0 9px; font-size: 12.5px; color: #475467; line-height: 1.45; }
.osy-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; align-items: center; padding: 7px 0; border-top: 1px solid #f3e3a5; font-size: 12.5px; color: #101828; }
.osy-row small { color: #475467; }
.osy-lv { display: inline-flex; gap: 3px; }
.osy-go { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 10px; }
.osy-note { font-size: 12.5px; color: #93370d; margin-top: 8px; }
.osy-table { width: 100%; border-collapse: collapse; font-size: 13px; color: #344054; }
.osy-table th { text-align: left; font-size: 12px; color: #667085; font-weight: 600; padding: 6px 8px; border-bottom: 1px solid #e4e7ec; }
.osy-table td { padding: 7px 8px; border-bottom: 1px solid #f2f4f7; }
.osy-scroll { overflow-x: auto; }
@media (max-width: 720px) {
  .osy-next { margin-left: 0; }
  .osy-shelf, .osy-shelf.two { flex-direction: column; }
  .osy-place { border-right-width: 1px; border-bottom-width: 0; }
  .osy-place:first-child { border-radius: 10px 10px 0 0; }
  .osy-place:last-child { border-radius: 0 0 10px 10px; border-bottom-width: 1px; }
  .osy-row { grid-template-columns: minmax(0, 1fr); }
}
`;
const LOOK: Record<OsaAxis, { bg: string[]; line: string }> = {
  mopro: { bg: ["#eef4fa", "#f7f9fb"], line: "#d5e0ea" },
  maso: { bg: ["#eef4fa", "#f7f9fb"], line: "#d5e0ea" },
  pekarna: { bg: ["#eef4fa", "#f2f6fa", "#f7f9fb", "#fafbfc"], line: "#d5e0ea" },
  troso: { bg: ["#eef4fa", "#f2f6fa", "#f7f9fb", "#fafbfc"], line: "#d5e0ea" },
};
const kc2 = (n: number) => `${n.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kč`;
const kusu = (n: number) => `${n} ks`;
const druhu = (n: number) => `${n} ${n === 1 ? "druh" : n >= 2 && n <= 4 ? "druhy" : "druhů"}`;
const disc = (p: OsaProduct) => (p.discount ? p.discountPct ?? 30 : 0);

export function OsyPage({ osy, products, day, cal, dayText, busy, onBuild, onDiscount, onRestock, onPlan }: {
  osy: OsyState; products: OsaProduct[]; day: number; cal: OsyCal;
  dayText: (d: number) => string; // „čt 24. 12.“
  busy: Set<string>; // zboží, které teď někdo doplňuje
  onBuild: (axis: OsaAxis, lv: OsaLevels, score: number) => void;
  onDiscount: (id: string, pct: number | null) => void;
  onRestock: (id: string) => void;
  onPlan: (axis: OsaAxis, f: number) => void;
}) {
  const [lvs, setLvs] = useState<OsaLevels>({});
  const next = lastPromo(day, cal) > osy.seen ? lastPromo(day, cal) : nextPromo(day, cal);
  const pendN = OSA_AXES.filter((a) => osy.pend[a]).length;
  const seasonal = products.filter((p) => p.promo && !p.osa && p.shelf + p.warehouse > 0);

  const item = (p: OsaProduct, i: number, last: boolean) => {
    const q = p.shelf + p.warehouse, pc = disc(p), fill = Math.min(1, p.shelf / Math.max(1, p.max));
    const now = p.price * (1 - pc / 100), left = p.expires - day, reg = p.osa?.reg ?? p.price;
    return (
      <div key={p.id} className={`osy-it${p.shelf === 0 ? " low" : ""}`}>
        <span className={`osy-tag${p.osa?.tag ? " xxl" : ""}`}>{p.osa?.tag ?? `−${Math.round((1 - p.price / reg) * 100)} %`}</span>
        {pc > 0 && <span className="osy-tag" style={{ marginLeft: 4, background: "#16743a" }}>doprodej −{pc} %</span>}
        <div className="nm">{p.name}</div>
        <div className="osy-pr"><b>{kc2(now)}</b><s>{kc2(reg).replace(" Kč", "")}</s></div>
        {p.shelfLife > 30 && reg > now && <div className="osy-q"><span>nejnižší za 30 dní {kc2(reg)}</span></div>}
        <div className="osy-bar"><i style={{ width: `${Math.round(fill * 100)}%`, background: fill > 0.5 ? "#16a34a" : fill > 0.2 ? "#dc8a07" : "#d92d20" }} /></div>
        <div className="osy-q"><span>{p.shelf === 0 ? "prázdné" : `na ose ${kusu(p.shelf)}`}</span>{p.warehouse > 0 && <span>sklad {p.warehouse}</span>}</div>
        {p.shelfLife <= 60 && <div className="osy-q"><span style={left <= 1 ? { color: "#b42318", fontWeight: 700 } : undefined}>{left <= 0 ? "poslední den" : `spotřebujte do ${dayText(p.expires)}`}</span></div>}
        <div className="osy-act">
          {p.warehouse > 0 && p.shelf < p.max && (busy.has(p.id) ? <span style={{ fontSize: 11.5, color: "#0050aa" }}>doplňuje se…</span> : <button onClick={() => onRestock(p.id)}>Doplnit</button>)}
          {i > 0 && q > 0 && [30, 50].filter((x) => x > pc).map((x) => <button key={x} onClick={() => onDiscount(p.id, x)}>−{x} %</button>)}
          {i > 0 && pc > 0 && !last && <button onClick={() => onDiscount(p.id, null)}>bez slevy</button>}
        </div>
      </div>
    );
  };

  const card = (axis: OsaAxis) => {
    const info = OSA_INFO[axis], look = LOOK[axis], places = osaPlaces(axis, osy, products), pend = osy.pend[axis], b = osy.built[axis];
    const f = Math.round((scoreF(b?.score ?? 60) - 1) * 100);
    const lv: OsaLevels = pend ? { ...Object.fromEntries(pend.items.map((x) => [x.id, 1 as const])), ...Object.fromEntries(Object.entries(lvs).filter(([id]) => pend.items.some((x) => x.id === id))) } : {};
    const sc = pend ? osaScore(axis, pend.items, lv) : null;
    const cur = places.filter((x) => x.items.length), goes = cur.slice(info.places.length - 1).flatMap((x) => x.items), stay = cur.slice(0, info.places.length - 1).flatMap((x) => x.items);
    const sum = (l: OsaProduct[]) => l.reduce((n, p) => n + p.shelf + p.warehouse, 0);
    return (
      <section key={axis} className="osy-card">
        <div className="osy-h">
          <h3>Akční osa {info.name}</h3><small>{info.where}</small>
          {pend ? <span className="osy-pill" style={{ background: "#fef0c7", color: "#93370d" }}>Čeká nová akce</span>
            : b ? <span className="osy-pill" style={{ background: b.score >= 75 ? "#e8f7ed" : "#fff6d6", color: b.score >= 75 ? "#16743a" : "#93370d" }} title="Podle toho, jak je osa postavená">Postaveno na {b.score} % · prodej {f >= 0 ? "+" : "−"}{Math.abs(f)} %</span> : null}
        </div>
        {pend && sc && (
          <div className="osy-pend">
            <h4>Nová akce na paletě – platí od {dayText(pend.from)}</h4>
            <p>
              {stay.length ? (axis === "pekarna" ? `Starší akce (${druhu(stay.length)}, ${kusu(sum(stay))}) se posunou o patro níž. ` : axis === "troso" ? `Starší akce (${druhu(stay.length)}, ${kusu(sum(stay))}) se posunou o pole dál. ` : `Stará akce (${druhu(stay.length)}, ${kusu(sum(stay))}) se posune na kraj a prodává se dál. `) : ""}
              {goes.length ? `Z osy se stáhne ${druhu(goes.length)}, ${kusu(sum(goes))} – ${axis === "troso" ? `vrátí se centrále (${sum(goes) * OSA_RETURN} Kč doprava)` : "jde do odpisu"}. ` : ""}
              Když ji nepostavíš, udělají to po zavíračce lidé ze směny.
            </p>
            {pend.items.map((x) => (
              <div key={x.id} className="osy-row">
                <span><span className={`osy-tag${x.tag ? " xxl" : ""}`} style={{ marginBottom: 0, marginRight: 6 }}>{x.tag ?? `−${Math.round((1 - x.price / x.reg) * 100)} %`}</span><b>{x.name}</b> <small>{kc2(x.price)} · {kusu(x.qty)}</small></span>
                {axis !== "pekarna" && (
                  <span className="osy-lv" role="group" aria-label={`Police pro ${x.name}`}>
                    {([[2, "Nahoru"], [1, "Do očí"], [0, "Dolů"]] as const).map(([l, t]) => <button key={l} className={lv[x.id] === l ? "on" : ""} aria-pressed={lv[x.id] === l} onClick={() => setLvs((m) => ({ ...m, [x.id]: l }))}>{t}</button>)}
                  </span>
                )}
              </div>
            ))}
            <div className="osy-go">
              <button className="start-button" onClick={() => onBuild(axis, lv, sc.score)}>{axis === "pekarna" ? "Dát novou akci nahoru" : axis === "troso" ? "Posunout pole a naplnit novou akci" : "Posunout starou na kraj a dát novou"}</button>
              {axis !== "pekarna" && <button className="skip-button" onClick={() => setLvs((m) => ({ ...m, ...osaSuggest(pend.items) }))}>Navrhnout rozložení</button>}
              {axis !== "pekarna" && <b style={{ fontSize: 13, color: sc.score >= 75 ? "#16743a" : "#93370d" }}>{sc.score} %</b>}
            </div>
            {sc.notes.length > 0 && <div className="osy-note">{sc.notes.join(" ")}</div>}
          </div>
        )}
        <div className={`osy-shelf${axis === "pekarna" ? " down" : axis === "troso" ? "" : " two"}`}>
          {info.places.map((name, i) => {
            const pl = places[i];
            return (
              <div key={name} className="osy-place" style={{ background: look.bg[Math.min(i, look.bg.length - 1)], borderColor: look.line }}>
                <div className="osy-pl">{name}{pl && <span>od {dayText(pl.wave + 1)}</span>}</div>
                {pl?.items.length ? <div className="osy-items">{[...pl.items].sort((x, y) => (y.osa?.lv ?? 1) - (x.osa?.lv ?? 1)).map((p) => item(p, i, i === info.places.length - 1))}</div>
                  : <div className="osy-empty">{pl ? "Vyprodáno" : "Prázdné"}</div>}
              </div>
            );
          })}
        </div>
        {axis === "troso" && seasonal.length > 0 && (
          <div style={{ padding: "0 14px 14px", fontSize: 12.5, color: "#475467" }}>
            <b style={{ color: "#101828" }}>Sezónní zboží na čele regálu:</b> {seasonal.slice(0, 10).map((p) => `${p.name} (${p.shelf + p.warehouse})`).join(", ")}{seasonal.length > 10 ? ` a další ${seasonal.length - 10}` : ""}. Množství a zbytky řešíš v Zboží → Akce z letáku.
          </div>
        )}
      </section>
    );
  };

  const hist = [...osy.hist].sort((a, b) => b.wave - a.wave || OSA_AXES.indexOf(a.axis) - OSA_AXES.indexOf(b.axis)).slice(0, 16);
  const stockOf = (h: OsaHist) => products.filter((p) => p.osa?.axis === h.axis && p.osa.wave === h.wave).reduce((n, p) => n + p.shelf + p.warehouse, 0);
  const td: CSSProperties = { whiteSpace: "nowrap" };
  return (
    <div className="osy">
      <style>{CSS}</style>
      <div className="osy-top">
        <div>
          <h2>Akční osy</h2>
          <p>Každou středu a neděli přijede nová akce. Stará se posune dál a na její místo dáš novou, takže se prodávají obě. Co se nevejde, stáhne se z osy.</p>
        </div>
        <div className="osy-next">{pendN ? `Čeká na postavení: ${pendN}` : "Příští akce"}<b>{pendN ? "Dnes po zavíračce" : dayText(next)}</b></div>
      </div>
      <div className="osy-pair">{card("mopro")}{card("maso")}</div>
      {card("troso")}
      {card("pekarna")}

      <section className="osy-card">
        <div className="osy-h"><h3>Co přijede příště</h3><small>závoz {dayText(next)}, platí od {dayText(next + 1)} · množství můžeš upravit, dokud nepřijede</small></div>
        <div style={{ padding: "0 14px 12px" }}>
          {OSA_AXES.map((a) => {
            const f = osy.plan[a] ?? 1, w = osaWave(a, next, osy.n, f, cal);
            return (
              <div key={a} className="osy-row" style={{ borderTopColor: "#f2f4f7" }}>
                <span><b>{OSA_INFO[a].icon} {OSA_INFO[a].name}</b> <small>{w.items.map((x) => `${x.name} (${x.qty})`).join(", ")}</small></span>
                <span className="osy-lv" role="group" aria-label={`Množství ${OSA_INFO[a].name}`}>
                  {([[0.7, "Míň"], [1, "Normálně"], [1.3, "Víc"]] as const).map(([v, t]) => <button key={v} className={f === v ? "on" : ""} aria-pressed={f === v} onClick={() => onPlan(a, v)}>{t}</button>)}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {hist.length > 0 && (
        <section className="osy-card">
          <div className="osy-h"><h3>Jak se akce prodaly</h3></div>
          <div className="osy-scroll" style={{ padding: "0 14px 14px" }}>
            <table className="osy-table">
              <thead><tr><th>Akce od</th><th>Osa</th><th>Přišlo</th><th>Prodáno</th><th>Zbývá</th><th>Odpis</th><th>Vráceno</th></tr></thead>
              <tbody>
                {hist.map((h) => {
                  const left = stockOf(h), sold = Math.max(0, h.delivered - left - h.written - h.returned);
                  return <tr key={`${h.axis}${h.wave}`}><td style={td}>{dayText(h.wave + 1)}</td><td>{OSA_INFO[h.axis].name}</td><td>{h.delivered}</td><td><b>{h.delivered ? Math.round((sold / h.delivered) * 100) : 0} %</b> ({sold})</td><td>{left}</td><td style={h.written ? { color: "#b42318" } : undefined}>{h.written || "–"}</td><td>{h.returned || "–"}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

/* ======================= mimoradne-udalosti ======================= */
// Mimořádné události na prodejně (výpadek proudu, planý poplach…). Když jsi ve hře, řešíš je sám.
// Když ne, do dvou hodin je za tebe vyřeší vedoucí směny – podle předpisu, tedy bezpečně, ale dráž.
export type CrisisKind = "proud" | "pozar" | "voda" | "karty";
export type CrisisDone = { by: string; pick: string; text: string; cost: number; self: boolean };
export type Crisis = { id: string; kind: CrisisKind; at: number; day: number; done?: CrisisDone };
type CrisisOpt = { key: string; label: string; text: string; cost: number; xp: number; lead?: boolean };
type CrisisInfo = { icon: string; name: string; text: string; opts: CrisisOpt[] };

export const CRISIS_INFO: Record<CrisisKind, CrisisInfo> = {
  proud: {
    icon: "🔌", name: "Výpadek elektrického proudu",
    text: "V celé prodejně zhaslo. Nejdou pokladny, pece ani chlazení a lidi stojí u kas s plnými vozíky. Co uděláš?",
    opts: [
      { key: "zavrit", label: "Zavřít prodejnu a jen dotočit lidi u kas", lead: true,
        text: "Prodejna se zavřela, lidi u kas se odbavili na papír. Přišlo se o tržbu, ale nic se nezkazilo a nikdo nic neodnesl.", cost: 14000, xp: 6 },
      { key: "hotovost", label: "Nechat otevřeno a prodávat jen za hotové",
        text: "Prodávalo se potmě za hotové. Tržba se zachránila, ale v tom zmatku se dost zboží ztratilo a pár lidí odešlo naštvaných.", cost: 9000, xp: 2 },
      { key: "elektrikar", label: "Hned volat elektrikáře a čekat se zavřenou prodejnou",
        text: "Elektrikář přijel za hodinu a nahodil to. Zaplatil se výjezd mimo smlouvu, zato chlazení stálo jen chvíli.", cost: 19000, xp: 9 },
    ],
  },
  pozar: {
    icon: "🚨", name: "Planý požární poplach",
    text: "Spustila se požární siréna. Nikde nehoří, nejspíš to naskočilo od páry z pekárny. Houká to na celou prodejnu.",
    opts: [
      { key: "evakuace", label: "Evakuovat podle předpisu a počkat na hasiče", lead: true,
        text: "Evakuovalo se podle předpisu, hasiči to zkontrolovali a odjeli. Půl hodiny se neprodávalo, ale všechno proběhlo správně.", cost: 8000, xp: 10 },
      { key: "vypnout", label: "Vypnout sirénu a prodávat dál",
        text: "Siréna se vypnula a prodávalo se dál. Ušetřila se tržba, jenže zásah nikdo neohlásil – kdyby přišla kontrola, bude to problém.", cost: 0, xp: -8 },
      { key: "zjistit", label: "Poslat vedoucího zjistit, co to spustilo",
        text: "Vedoucí našel čidlo nad pecí zanesené párou, vyčistil ho a poplach vypnul. Zdrželo to jen pár minut.", cost: 2500, xp: 5 },
    ],
  },
  voda: {
    icon: "💧", name: "Prasklá voda ve skladu",
    text: "Ve skladu praskla hadice u výlevky. Voda teče pod paletu s trvanlivým zbožím a rozlévá se k regálům.",
    opts: [
      { key: "odtahnout", label: "Zastavit přívod a všechno hned odtáhnout", lead: true,
        text: "Voda se zastavila a zboží se odtáhlo včas. Promočilo se jen pár kartonů a podlaha se vytřela puckou.", cost: 6500, xp: 8 },
      { key: "instalater", label: "Volat instalatéra, zboží neřešit",
        text: "Instalatér to spravil, ale než dorazil, stihla voda nasáknout do spodní řady. Papírové obaly šly do odpisu.", cost: 16000, xp: 1 },
      { key: "rano", label: "Dát pod to hadry a nechat to na ráno",
        text: "Do rána se voda rozlezla po celém skladu. Odpis byl velký a ráno se místo práce uklízelo.", cost: 27000, xp: -6 },
    ],
  },
  karty: {
    icon: "💳", name: "Nejdou platby kartou",
    text: "Terminály se nespojí s bankou. U kas stojí fronta a většina lidí nemá hotovost.",
    opts: [
      { key: "cedule", label: "Vyvěsit ceduli „jen hotovost“ a poslat lidi k bankomatu", lead: true,
        text: "Na dveřích visela cedule a kdo měl hotovost, nakoupil. Část lidí nechala vozíky stát a odešla.", cost: 11000, xp: 5 },
      { key: "podpora", label: "Volat na podporu a držet fronty",
        text: "Podpora to spravila za dvacet minut. Fronty byly dlouhé a pár lidí to vzdalo, ale většina dokoupila.", cost: 5000, xp: 8 },
      { key: "zavrit", label: "Zavřít kasy a počkat, až to naskočí",
        text: "Kasy se zavřely a čekalo se. Nikdo se nehádal, zato se dvě hodiny neprodávalo.", cost: 21000, xp: 2 },
    ],
  },
};
const CRISIS_KINDS = Object.keys(CRISIS_INFO) as CrisisKind[];
export const CRISIS_DEADLINE = 2; // za kolik hodin to vedoucí vyřeší za tebe

// Nová událost: jen v otevírací době, když je na směně vedoucí, a ne víc než jednou za pár dní.
export const crisisStart = (t: number, day: number): Crisis =>
  ({ id: crypto.randomUUID(), kind: CRISIS_KINDS[Math.floor(Math.random() * CRISIS_KINDS.length)], at: t, day });
export const crisisOpt = (c: Crisis, key: string) => CRISIS_INFO[c.kind].opts.find((o) => o.key === key);
// Co vybere vedoucí, když to neřešíš ty: vždycky to podle předpisu.
export const crisisLeadOpt = (c: Crisis) => CRISIS_INFO[c.kind].opts.find((o) => o.lead) ?? CRISIS_INFO[c.kind].opts[0];

export function CrisisModal({ crisis, when, onPick, onLater }: { crisis: Crisis; when: string; onPick: (key: string) => void; onLater: () => void }) {
  const info = CRISIS_INFO[crisis.kind];
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 2600, background: "rgb(8 12 20 / 62%)", display: "flex", alignItems: "center", justifyContent: "center", padding: 14 }}>
      <div role="alertdialog" aria-label={info.name} style={{ ...card, width: "min(560px, 100%)", padding: 20, borderRadius: 18, boxShadow: "0 30px 70px rgb(0 0 0 / 35%)", maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 10 }}>
          <span aria-hidden="true" style={{ fontSize: 30 }}>{info.icon}</span>
          <div>
            <div style={{ fontSize: 12, fontWeight: 800, color: "#b42318", letterSpacing: ".06em" }}>MIMOŘÁDNÁ UDÁLOST · {when}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: "#101828" }}>{info.name}</div>
          </div>
        </div>
        <p style={{ fontSize: 15, lineHeight: 1.55, color: "#101828", margin: "0 0 14px" }}>{info.text}</p>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {info.opts.map((o) => (
            <button key={o.key} onClick={() => onPick(o.key)} style={{ textAlign: "left", font: "inherit", fontSize: 14.5, fontWeight: 600, color: "#101828", background: "#fff", border: "1px solid #d0d5dd", borderRadius: 12, padding: "11px 13px", cursor: "pointer" }}>{o.label}</button>
          ))}
          <button onClick={onLater} style={{ textAlign: "center", font: "inherit", fontSize: 13.5, color: "#667085", background: "none", border: 0, padding: "8px 0", cursor: "pointer" }}>
            Nechat to na vedoucího směny (vyřeší to do {CRISIS_DEADLINE} hodin podle předpisu)
          </button>
        </div>
      </div>
    </div>
  );
}
