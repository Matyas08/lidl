"use client";

// Minihry (30 s – 2 min), ovládání myší i dotykem. Používá je hra (stránka Minihry) i terminál Zebra.
// Komponenty jen hrají a vrátí výsledek – co výsledek udělá se zbožím, lidmi a kariérou, řeší ten, kdo je spustil.

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

export type MgProduct = { id: string; name: string; price: number; category: string };
export type MgKind = "regal" | "paleta" | "pokladna" | "ovoce";

export const MG_INFO: Record<MgKind, { title: string; icon: string; text: string; time: string }> = {
  regal: { title: "Doplň regál", icon: "🧃", text: "Vybal karton do regálu a nezapomeň válcovat – staré kusy dopředu, nové dozadu.", time: "~1 min" },
  paleta: { title: "Poskládej paletu", icon: "📦", text: "Naskládej krabice z kamionu na paletu. Těžké dolů, lehké nahoru, ať to cestou nespadne.", time: "~1 min" },
  pokladna: { title: "Na pokladnu!", icon: "🛒", text: "Fronta roste. Markuj nákupy, ovoce zadávej kódem, u alkoholu kontroluj věk a vracej správně.", time: "90 s" },
  ovoce: { title: "Ranní kontrola ovoce", icon: "🍎", text: "Roztřiď ovoce a zeleninu: pěkné do regálu, otlačené do tašek, zkažené do odpisu.", time: "45 s" },
};

/* ---------- společné ---------- */

const C = {
  ink: "#101828", muted: "#667085", line: "#e4e8ef", blue: "#2563eb", green: "#16a34a", amber: "#d97706", red: "#dc2626",
};
const btn = (primary = false, extra?: CSSProperties): CSSProperties => ({
  border: `1px solid ${primary ? C.blue : "#d0d5dd"}`, background: primary ? C.blue : "#fff", color: primary ? "#fff" : "#344054",
  borderRadius: 10, padding: "10px 16px", font: "inherit", fontSize: 14, fontWeight: 700, cursor: "pointer", minHeight: 44, touchAction: "manipulation", ...extra,
});
const shuffle = <T,>(a: T[]) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const rnd = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const kc = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")} Kč`;

function useStopwatch(running: boolean) {
  const [ms, setMs] = useState(0);
  const start = useRef(Date.now());
  useEffect(() => {
    if (!running) return;
    start.current = Date.now() - ms;
    const t = window.setInterval(() => setMs(Date.now() - start.current), 200);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  return ms;
}
function useCountdown(seconds: number, running: boolean, onEnd: () => void) {
  const [left, setLeft] = useState(seconds);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    if (!running) return;
    const t0 = Date.now(), base = left;
    const t = window.setInterval(() => {
      const l = Math.max(0, base - Math.floor((Date.now() - t0) / 1000));
      setLeft(l);
      if (l <= 0) { window.clearInterval(t); end.current(); }
    }, 250);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  return left;
}
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// Okno minihry: záhlaví s časem a skóre, obsah, výsledek.
export function MgFrame({ kind, clock, warn, extra, onClose, children }: { kind: MgKind; clock: string; warn?: boolean; extra?: ReactNode; onClose: () => void; children: ReactNode }) {
  const info = MG_INFO[kind];
  return (
    <div className="mg-backdrop" onClick={onClose}>
      <div className="mg-window" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={info.title}>
        <div className="mg-head">
          <span className="mg-icon" aria-hidden="true">{info.icon}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="mg-title">{info.title}</div>
            <div className="mg-sub">{info.text}</div>
          </div>
          {extra}
          <div className={`mg-clock${warn ? " warn" : ""}`} aria-label="Čas">{clock}</div>
          <button className="mg-x" onClick={onClose} aria-label="Zavřít minihru">×</button>
        </div>
        <div className="mg-body">{children}</div>
      </div>
    </div>
  );
}

function Stars({ score }: { score: number }) {
  const n = score >= 90 ? 3 : score >= 65 ? 2 : score >= 35 ? 1 : 0;
  return <div className="mg-stars" aria-label={`${n} ze 3 hvězd`}>{[0, 1, 2].map((i) => <span key={i} className={i < n ? "on" : ""}>★</span>)}</div>;
}
function ResultBox({ score, lines, onSave, saveLabel = "Uložit a zavřít" }: { score: number; lines: { text: string; tone?: "good" | "bad" }[]; onSave: () => void; saveLabel?: string }) {
  return (
    <div className="mg-result">
      <Stars score={score} />
      <div className="mg-score">{score} bodů</div>
      <div className="mg-lines">
        {lines.map((l, i) => <div key={i} className={`mg-line ${l.tone ?? ""}`}>{l.tone === "bad" ? "✗" : l.tone === "good" ? "✓" : "•"} {l.text}</div>)}
      </div>
      <button style={btn(true, { minWidth: 220 })} onClick={onSave}>{saveLabel}</button>
    </div>
  );
}

/* ---------- 1) Doplň regál (válcování) ---------- */

export type RestockResult = { placed: number; oldBehind: number; seconds: number; score: number };
type Item = { kind: "old" | "new"; id: number };
const COLS = 4, DEPTH = 3; // hloubka 0 = vpředu u zákazníka

export function RestockGame({ product, warehouse, freeSpace, onDone, onClose }: {
  product: MgProduct; warehouse: number; freeSpace: number; onDone: (r: RestockResult) => void; onClose: () => void;
}) {
  const init = useMemo(() => {
    const cells: (Item | null)[] = Array(COLS * DEPTH).fill(null);
    const oldN = Math.max(2, Math.min(6, COLS * DEPTH - Math.max(3, Math.min(freeSpace, 8))));
    // staré kusy schválně i vzadu – musíš je přesunout dopředu
    const spots = shuffle(Array.from({ length: COLS * DEPTH }, (_, i) => i)).slice(0, oldN);
    spots.forEach((s, k) => { cells[s] = { kind: "old", id: k }; });
    const newN = Math.max(1, Math.min(warehouse, COLS * DEPTH - oldN, 8));
    return { cells, carton: Array.from({ length: newN }, (_, k) => ({ kind: "new" as const, id: 100 + k })) };
  }, [warehouse, freeSpace]);
  const [cells, setCells] = useState(init.cells);
  const [carton, setCarton] = useState<Item[]>(init.carton);
  const [sel, setSel] = useState<{ cell: number } | { carton: number } | null>(null);
  const [done, setDone] = useState<RestockResult | null>(null);
  const ms = useStopwatch(!done);

  const clickCarton = (k: number) => setSel((s) => (s && "carton" in s && s.carton === k ? null : { carton: k }));
  const clickCell = (i: number) => {
    if (done) return;
    if (!sel) { if (cells[i]) setSel({ cell: i }); return; }
    if ("carton" in sel) {
      if (cells[i]) { setSel({ cell: i }); return; }
      const it = carton[sel.carton];
      if (!it) return;
      setCells((c) => c.map((x, j) => (j === i ? it : x)));
      setCarton((c) => c.filter((_, j) => j !== sel.carton));
      setSel(null);
      return;
    }
    if (sel.cell === i) { setSel(null); return; }
    setCells((c) => { const n = [...c]; [n[i], n[sel.cell]] = [n[sel.cell], n[i]]; return n; });
    setSel(null);
  };
  const finish = () => {
    let oldBehind = 0;
    for (let col = 0; col < COLS; col++) {
      const at = (d: number) => cells[d * COLS + col];
      for (let d = 0; d < DEPTH; d++) {
        const x = at(d);
        if (x?.kind === "old" && Array.from({ length: d }, (_, k) => at(k)).some((y) => y?.kind === "new")) oldBehind++;
      }
    }
    const placed = init.carton.length - carton.length;
    const secs = Math.round(ms / 1000);
    const score = Math.max(0, Math.min(100, Math.round(100 - oldBehind * 18 - carton.length * 8 - Math.max(0, secs - 45) * 0.6)));
    setDone({ placed, oldBehind, seconds: secs, score });
  };
  const rowLabel = ["Vpředu – zákazník", "Uprostřed", "Vzadu"];
  if (done) {
    return (
      <MgFrame kind="regal" clock={mmss(done.seconds)} onClose={onClose}>
        <ResultBox score={done.score} onSave={() => onDone(done)} lines={[
          { text: `Doplněno ${done.placed} ks zboží ${product.name}`, tone: "good" },
          done.oldBehind ? { text: `${done.oldBehind} ${done.oldBehind === 1 ? "starý kus zůstal" : "staré kusy zůstaly"} vzadu za novými – projdou a půjdou do odpisu`, tone: "bad" } : { text: "Válcování správně – staré kusy jsou vpředu", tone: "good" },
          { text: `Čas ${mmss(done.seconds)}` },
        ]} />
      </MgFrame>
    );
  }
  return (
    <MgFrame kind="regal" clock={mmss(ms / 1000)} onClose={onClose}>
      <div className="mg-restock">
        <div className="mg-shelf" aria-label={`Regál – ${product.name}`}>
          <div className="mg-shelf-name">{product.name}</div>
          {[2, 1, 0].map((d) => (
            <div key={d} className="mg-shelf-row">
              <span className="mg-row-label">{rowLabel[d]}</span>
              <div className="mg-row-cells">
                {Array.from({ length: COLS }, (_, col) => {
                  const i = d * COLS + col, x = cells[i];
                  const selected = !!sel && "cell" in sel && sel.cell === i;
                  return (
                    <button key={i} className={`mg-cell${x ? ` ${x.kind}` : ""}${selected ? " sel" : ""}`} onClick={() => clickCell(i)}
                      aria-label={x ? `${x.kind === "old" ? "Starší kus" : "Nový kus"}, ${rowLabel[d]}` : `Prázdné místo, ${rowLabel[d]}`}>
                      {x ? <><span className="mg-pack" /><small>{x.kind === "old" ? "do 3 dnů" : "do 14 dnů"}</small></> : <small>volno</small>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="mg-aisle">ulička ▼ zákazník bere zepředu</div>
        </div>
        <div className="mg-side">
          <div className="mg-card-title">Karton ({carton.length} ks)</div>
          <div className="mg-carton">
            {carton.map((it, k) => (
              <button key={it.id} className={`mg-cell new${sel && "carton" in sel && sel.carton === k ? " sel" : ""}`} onClick={() => clickCarton(k)} aria-label="Nový kus z kartonu">
                <span className="mg-pack" /><small>do 14 dnů</small>
              </button>
            ))}
            {!carton.length && <div className="mg-hint">Karton je prázdný 👍</div>}
          </div>
          <div className="mg-hint">Klikni na kus a pak na místo v regálu. Klik na dva kusy v regálu je prohodí. <b>Staré (oranžové) dopředu, nové (zelené) dozadu.</b></div>
          <button style={btn(true, { width: "100%" })} onClick={finish}>{carton.length ? `Hotovo (v kartonu zbývá ${carton.length})` : "Hotovo"}</button>
        </div>
      </div>
    </MgFrame>
  );
}

/* ---------- 2) Poskládej paletu ---------- */

export type PalletResult = { placed: number; heavyOnLight: number; fell: boolean; seconds: number; score: number };
type Box = { id: number; label: string; w: 1 | 2 | 3 }; // w = váha: 3 těžké, 2 střední, 1 lehké
const BOX_POOL: [string, Box["w"]][] = [["Voda 6× 1,5 l", 3], ["Mouka 10× 1 kg", 3], ["Konzervy rajčat", 3], ["Prací prášek", 3], ["Cukr 10× 1 kg", 3],
  ["Mléko trvanlivé 12×", 2], ["Těstoviny", 2], ["Rýže 10×", 2], ["Káva mletá", 2], ["Sušenky", 1], ["Chipsy", 1], ["Toaletní papír", 1], ["Kukuřičné lupínky", 1], ["Papírové ubrousky", 1]];
const PCOLS = 4, PROWS = 4;

export function PalletGame({ title, onDone, onClose }: { title?: string; onDone: (r: PalletResult) => void; onClose: () => void }) {
  const boxes = useMemo<Box[]>(() => shuffle(Array.from({ length: 12 }, (_, i) => { const [label, w] = BOX_POOL[(i * 5 + Math.floor(Math.random() * 3)) % BOX_POOL.length]; return { id: i, label, w }; })), []);
  const [queue, setQueue] = useState(boxes);
  const [stack, setStack] = useState<Box[][]>(Array.from({ length: PCOLS }, () => []));
  const [pick, setPick] = useState(0);
  const [bad, setBad] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);
  const [done, setDone] = useState<PalletResult | null>(null);
  const ms = useStopwatch(!done);
  const visible = queue.slice(0, 4);
  const drop = (col: number) => {
    const b = visible[pick];
    if (!b || stack[col].length >= PROWS) return;
    const under = stack[col][stack[col].length - 1];
    if (under && under.w < b.w) { setBad((n) => n + 1); setFlash(`${b.label} (těžké) na ${under.label} (lehčí) – zmačká se!`); window.setTimeout(() => setFlash(null), 1800); }
    const next = stack.map((s, i) => (i === col ? [...s, b] : s));
    setStack(next);
    const q = queue.filter((x) => x.id !== b.id);
    setQueue(q);
    setPick(0);
    if (!q.length || next.every((s) => s.length >= PROWS)) end(next, bad + (under && under.w < b.w ? 1 : 0), q.length);
  };
  const end = (st: Box[][], badN: number, left: number) => {
    const hs = st.map((s) => s.length);
    const uneven = Math.max(...hs) - Math.min(...hs);
    const fell = badN >= 3 || uneven >= 3;
    const secs = Math.round(ms / 1000);
    const score = Math.max(0, Math.min(100, Math.round(100 - badN * 20 - Math.max(0, uneven - 1) * 12 - left * 6 - (fell ? 25 : 0) - Math.max(0, secs - 50) * 0.5)));
    setDone({ placed: st.reduce((n, s) => n + s.length, 0), heavyOnLight: badN, fell, seconds: secs, score });
  };
  const wName = (w: number) => (w === 3 ? "těžké" : w === 2 ? "střední" : "lehké");
  if (done) {
    return (
      <MgFrame kind="paleta" clock={mmss(done.seconds)} onClose={onClose}>
        <ResultBox score={done.score} onSave={() => onDone(done)} lines={[
          { text: `Naskládáno ${done.placed} krabic`, tone: "good" },
          done.heavyOnLight ? { text: `${done.heavyOnLight}× těžké na lehčím`, tone: "bad" } : { text: "Těžké dole, lehké nahoře", tone: "good" },
          done.fell ? { text: "Paleta se cestou naklonila a pár kusů spadlo – půjdou do odpisu", tone: "bad" } : { text: "Paleta drží, jede se rozvážet", tone: "good" },
        ]} />
      </MgFrame>
    );
  }
  return (
    <MgFrame kind="paleta" clock={mmss(ms / 1000)} onClose={onClose} extra={title ? <span className="mg-tag">{title}</span> : undefined}>
      <div className="mg-pallet">
        <div className="mg-truck">
          <div className="mg-card-title">Z kamionu ({queue.length})</div>
          {visible.map((b, k) => (
            <button key={b.id} className={`mg-box w${b.w}${k === pick ? " sel" : ""}`} onClick={() => setPick(k)} aria-label={`${b.label}, ${wName(b.w)}`}>
              <b>{b.label}</b><small>{wName(b.w)}</small>
            </button>
          ))}
          <div className="mg-hint">Vyber krabici a klikni na sloupec palety, kam ji položit.</div>
        </div>
        <div className="mg-pal-area">
          {flash && <div className="mg-flash" role="alert">{flash}</div>}
          <div className="mg-pal-cols">
            {stack.map((s, col) => (
              <button key={col} className="mg-pal-col" onClick={() => drop(col)} disabled={s.length >= PROWS} aria-label={`Sloupec ${col + 1}, ${s.length} z ${PROWS}`}>
                {Array.from({ length: PROWS }, (_, r) => PROWS - 1 - r).map((r) => {
                  const b = s[r];
                  return <div key={r} className={`mg-slot${b ? ` w${b.w}` : ""}`}>{b ? b.label : ""}</div>;
                })}
              </button>
            ))}
          </div>
          <div className="mg-pallet-base" aria-hidden="true" />
        </div>
      </div>
    </MgFrame>
  );
}

/* ---------- 3) Pokladna ---------- */

export type TillResult = { customers: number; revenue: number; sold: { id: string; qty: number }[]; mistakes: number; underage: number; score: number };
type Line = { p: MgProduct; qty: number; scanned: boolean; fruit: boolean; adult: boolean };
const ADULT = /pivo|víno|vino|vodka|rum|slivovice|tabák|cigaret|alkohol|sekt|likér|whisk/i;
const isFruit = (p: MgProduct) => p.category === "Ovoce a zelenina";

export function TillGame({ products, onDone, onClose }: { products: MgProduct[]; onDone: (r: TillResult) => void; onClose: () => void }) {
  const fruit = useMemo(() => products.filter(isFruit).slice(0, 12), [products]);
  const plu = useMemo(() => Object.fromEntries(fruit.map((p, i) => [p.id, String(11 + i * 3)])), [fruit]);
  const pool = useMemo(() => products.filter((p) => p.price > 0 && p.price < 600), [products]);
  const makeBasket = (): Line[] => {
    const n = 3 + Math.floor(Math.random() * 4);
    const pickL: MgProduct[] = [];
    if (fruit.length && Math.random() < 0.7) pickL.push(rnd(fruit));
    const adult = pool.filter((p) => ADULT.test(p.name));
    if (adult.length && Math.random() < 0.35) pickL.push(rnd(adult));
    while (pickL.length < n && pool.length) { const p = rnd(pool); if (!pickL.includes(p)) pickL.push(p); }
    return shuffle(pickL).map((p) => ({ p, qty: isFruit(p) ? 1 : Math.random() < 0.25 ? 2 : 1, scanned: false, fruit: isFruit(p), adult: ADULT.test(p.name) }));
  };
  const [basket, setBasket] = useState<Line[]>(makeBasket);
  const [queue, setQueue] = useState(4);
  const [stage, setStage] = useState<"scan" | "age" | "pay">("scan");
  const [age, setAge] = useState<{ years: number; birth: string; line: number } | null>(null);
  const [code, setCode] = useState("");
  const [codeFor, setCodeFor] = useState<number | null>(null);
  const [cheat, setCheat] = useState(false);
  const [pay, setPay] = useState<{ cash: boolean; given: number } | null>(null);
  const [change, setChange] = useState("");
  const [stats, setStats] = useState({ customers: 0, revenue: 0, mistakes: 0, underage: 0, sold: {} as Record<string, number> });
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [over, setOver] = useState(false);
  const left = useCountdown(90, !over, () => setOver(true));
  useEffect(() => {
    if (over) return;
    const t = window.setInterval(() => setQueue((q) => Math.min(12, q + 1)), 9000);
    return () => window.clearInterval(t);
  }, [over]);
  const say = (text: string, ok: boolean) => { setMsg({ text, ok }); window.setTimeout(() => setMsg(null), 1600); };
  const total = basket.filter((l) => l.scanned).reduce((n, l) => n + l.p.price * l.qty, 0);
  const allScanned = basket.every((l) => l.scanned);

  const scan = (i: number) => {
    const l = basket[i];
    if (l.scanned || stage !== "scan") return;
    if (l.fruit) { setCodeFor(i); setCode(""); return; }
    if (l.adult) {
      const minor = Math.random() < 0.3;
      const years = minor ? 16 + Math.floor(Math.random() * 2) : 19 + Math.floor(Math.random() * 40);
      const now = new Date();
      const birth = `${1 + Math.floor(Math.random() * 28)}. ${1 + Math.floor(Math.random() * 12)}. ${now.getFullYear() - years - (minor ? 0 : 0)}`;
      setAge({ years, birth, line: i });
      setStage("age");
      return;
    }
    setBasket((b) => b.map((x, j) => (j === i ? { ...x, scanned: true } : x)));
  };
  const enterCode = () => {
    if (codeFor == null) return;
    const l = basket[codeFor];
    if (code.trim() === plu[l.p.id]) { setBasket((b) => b.map((x, j) => (j === codeFor ? { ...x, scanned: true } : x))); setCodeFor(null); say("Píp ✓", true); }
    else { setStats((s) => ({ ...s, mistakes: s.mistakes + 1 })); say("Špatný kód – zkus to znovu", false); setCode(""); }
  };
  const ageDecide = (sell: boolean) => {
    if (!age) return;
    const ok = age.years >= 18;
    if (sell && !ok) { setStats((s) => ({ ...s, underage: s.underage + 1, mistakes: s.mistakes + 1 })); say("Prodal(a) jsi alkohol nezletilému!", false); }
    if (sell) setBasket((b) => b.map((x, j) => (j === age.line ? { ...x, scanned: true } : x)));
    else { setBasket((b) => b.filter((_, j) => j !== age.line)); say(ok ? "Zákazník byl plnoletý – zbytečně jsi odmítl(a)" : "Správně – nezletilým se nic neprodá", !ok); if (ok) setStats((s) => ({ ...s, mistakes: s.mistakes + 1 })); }
    setAge(null);
    setStage("scan");
  };
  const toPay = () => {
    const cash = Math.random() < 0.55;
    const notes = [100, 200, 500, 1000, 2000];
    const given = cash ? notes.find((n) => n >= total) ?? Math.ceil(total / 100) * 100 : total;
    setPay({ cash, given });
    setChange("");
    setStage("pay");
  };
  const next = (ok: boolean) => {
    setStats((s) => {
      const sold = { ...s.sold };
      basket.forEach((l) => { sold[l.p.id] = (sold[l.p.id] ?? 0) + l.qty; });
      return { ...s, customers: s.customers + 1, revenue: s.revenue + total, mistakes: s.mistakes + (ok ? 0 : 1), sold };
    });
    setQueue((q) => Math.max(0, q - 1));
    setBasket(makeBasket());
    setPay(null);
    setStage("scan");
  };
  const finishPay = () => {
    if (!pay) return;
    if (!pay.cash) { say("Karta – zaplaceno ✓", true); next(true); return; }
    const want = Math.round(pay.given - total);
    const ok = Math.abs(Number(change.replace(",", ".")) - want) < 1;
    say(ok ? "Vráceno správně ✓" : `Mělo se vrátit ${kc(want)}`, ok);
    next(ok);
  };
  if (over) {
    const score = Math.max(0, Math.min(100, Math.round(stats.customers * 16 - stats.mistakes * 8 - stats.underage * 25 + 10)));
    return (
      <MgFrame kind="pokladna" clock="0:00" onClose={onClose}>
        <ResultBox score={score} onSave={() => onDone({ customers: stats.customers, revenue: Math.round(stats.revenue), sold: Object.entries(stats.sold).map(([id, qty]) => ({ id, qty })), mistakes: stats.mistakes, underage: stats.underage, score })} lines={[
          { text: `Obslouženo ${stats.customers} zákazníků · ${kc(stats.revenue)}`, tone: stats.customers ? "good" : undefined },
          stats.mistakes ? { text: `${stats.mistakes}× chyba (kód, vracení, zbytečné odmítnutí)`, tone: "bad" } : { text: "Bez chyby", tone: "good" },
          ...(stats.underage ? [{ text: `${stats.underage}× alkohol nezletilému – při kontrole za to hrozí pokuta`, tone: "bad" as const }] : []),
        ]} />
      </MgFrame>
    );
  }
  return (
    <MgFrame kind="pokladna" clock={mmss(left)} warn={left <= 15} onClose={onClose}
      extra={<span className={`mg-tag${queue >= 8 ? " red" : ""}`}>Fronta: {queue}</span>}>
      <div className="mg-till">
        <div className="mg-belt">
          <div className="mg-card-title">Pás – zákazník č. {stats.customers + 1}</div>
          {basket.map((l, i) => (
            <button key={i} className={`mg-item${l.scanned ? " done" : ""}`} onClick={() => scan(i)} disabled={l.scanned || stage !== "scan"}>
              <span>{l.fruit ? "🍏" : l.adult ? "🍺" : "🛍"} {l.p.name}{l.qty > 1 ? ` ×${l.qty}` : ""}</span>
              <b>{l.scanned ? kc(l.p.price * l.qty) : l.fruit ? "zadat kód" : "skenovat"}</b>
            </button>
          ))}
          <div className="mg-total">Celkem <b>{kc(total)}</b></div>
          {stage === "scan" && <button style={btn(true, { width: "100%" })} disabled={!allScanned || !basket.length} onClick={toPay}>Mezisoučet → platba</button>}
        </div>
        <div className="mg-desk">
          {msg && <div className={`mg-flash${msg.ok ? " ok" : ""}`} role="status">{msg.text}</div>}
          {codeFor != null && stage === "scan" && (
            <div className="mg-panel">
              <div className="mg-card-title">Kód zboží: {basket[codeFor]?.p.name}</div>
              <div className="mg-code">{code || "—"}</div>
              <div className="mg-keypad">
                {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"].map((k) => (
                  <button key={k} style={btn(k === "OK")} onClick={() => (k === "OK" ? enterCode() : k === "⌫" ? setCode((c) => c.slice(0, -1)) : setCode((c) => (c + k).slice(0, 4)))}>{k}</button>
                ))}
              </div>
              <button style={btn(false, { width: "100%", marginTop: 6 })} onClick={() => setCheat((v) => !v)}>{cheat ? "Schovat tahák" : "Tahák s kódy"}</button>
              {cheat && <div className="mg-cheat">{fruit.map((p) => <span key={p.id}><b>{plu[p.id]}</b> {p.name}</span>)}</div>}
            </div>
          )}
          {stage === "age" && age && (
            <div className="mg-panel">
              <div className="mg-card-title">Alkohol – kontrola věku</div>
              <div className="mg-id">🪪 Občanský průkaz<br /><b>Datum narození: {age.birth}</b></div>
              <div style={{ display: "flex", gap: 8 }}>
                <button style={btn(true, { flex: 1 })} onClick={() => ageDecide(true)}>Prodat</button>
                <button style={btn(false, { flex: 1 })} onClick={() => ageDecide(false)}>Odmítnout</button>
              </div>
            </div>
          )}
          {stage === "pay" && pay && (
            <div className="mg-panel">
              <div className="mg-card-title">{pay.cash ? "Platba hotově" : "Platba kartou"}</div>
              {pay.cash ? (
                <>
                  <div className="mg-id">Zákazník dává <b>{kc(pay.given)}</b> · nákup <b>{kc(total)}</b></div>
                  <label className="mg-label">Kolik vrátíš?
                    <input inputMode="numeric" value={change} onChange={(e) => setChange(e.target.value.replace(/[^\d,.]/g, ""))} onKeyDown={(e) => { if (e.key === "Enter") finishPay(); }} autoFocus />
                  </label>
                  <button style={btn(true, { width: "100%" })} onClick={finishPay}>Vrátit a další zákazník</button>
                </>
              ) : <button style={btn(true, { width: "100%" })} onClick={finishPay}>Terminál pípl – další zákazník</button>}
            </div>
          )}
          {codeFor == null && stage === "scan" && <div className="mg-hint">Klikni na zboží na pásu. Ovoce a zelenina se zadává kódem, u alkoholu zkontroluj občanku. Kdo je mladší 18 let, tomu se alkohol neprodá.</div>}
        </div>
      </div>
    </MgFrame>
  );
}

/* ---------- 4) Ranní kontrola ovoce a zeleniny ---------- */

export type SortResult = { toShelf: number; bag: { id: string; qty: number }[]; waste: { id: string; qty: number }[]; mistakes: number; rottenOnShelf: number; score: number };
type Piece = { id: number; p: MgProduct; q: "good" | "bag" | "rot"; look: string };
const LOOK: Record<Piece["q"], string[]> = {
  good: ["pěkné, pevné", "čerstvé, bez vady", "krásně vybarvené"],
  bag: ["trochu otlačené", "měkčí, ale v pořádku", "drobná skvrnka", "mírně povadlé"],
  rot: ["plesnivé", "nahnilé, teče", "zkažené, zapáchá"],
};
const EMO: Record<string, string> = { ban: "🍌", jabl: "🍎", hrušk: "🍐", pomer: "🍊", mandar: "🍊", citr: "🍋", hrozn: "🍇", jahod: "🍓", rajč: "🍅", okurk: "🥒", paprik: "🫑", mrkev: "🥕", brambor: "🥔", cibul: "🧅", salát: "🥬", brokol: "🥦", kiwi: "🥝", avok: "🥑", melo: "🍉", česn: "🧄" };
const emoOf = (name: string) => { const n = name.toLowerCase(); const k = Object.keys(EMO).find((x) => n.includes(x)); return k ? EMO[k] : "🥗"; };

export function SortGame({ products, onDone, onClose }: { products: MgProduct[]; onDone: (r: SortResult) => void; onClose: () => void }) {
  const pieces = useMemo<Piece[]>(() => {
    const list = products.length ? products : [];
    return Array.from({ length: 16 }, (_, i) => {
      const r = Math.random();
      const q: Piece["q"] = r < 0.55 ? "good" : r < 0.83 ? "bag" : "rot";
      return { id: i, p: list[i % Math.max(1, list.length)], q, look: rnd(LOOK[q]) };
    }).filter((x) => !!x.p);
  }, [products]);
  const [idx, setIdx] = useState(0);
  const [res, setRes] = useState<{ q: Piece["q"]; to: Piece["q"]; p: MgProduct }[]>([]);
  const [drag, setDrag] = useState<{ x: number; y: number; sx: number; sy: number } | null>(null);
  const [anim, setAnim] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const left = useCountdown(45, !over, () => setOver(true));
  const cur = pieces[idx];
  const place = (to: Piece["q"]) => {
    if (!cur || over) return;
    setRes((r) => [...r, { q: cur.q, to, p: cur.p }]);
    setAnim(to);
    window.setTimeout(() => setAnim(null), 180);
    if (idx + 1 >= pieces.length) setOver(true);
    setIdx((i) => i + 1);
  };
  const onDown = (e: React.PointerEvent) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); setDrag({ x: 0, y: 0, sx: e.clientX, sy: e.clientY }); };
  const onMove = (e: React.PointerEvent) => { if (drag) setDrag({ ...drag, x: e.clientX - drag.sx, y: e.clientY - drag.sy }); };
  const onUp = () => {
    if (!drag) return;
    const { x, y } = drag;
    setDrag(null);
    if (y > 70 && Math.abs(y) > Math.abs(x)) place("bag");
    else if (x > 80) place("good");
    else if (x < -80) place("rot");
  };
  if (over) {
    const mistakes = res.filter((r) => r.q !== r.to).length;
    const rottenOnShelf = res.filter((r) => r.q === "rot" && r.to === "good").length;
    const sum = (to: Piece["q"]) => {
      const m: Record<string, number> = {};
      res.filter((r) => r.to === to).forEach((r) => { m[r.p.id] = (m[r.p.id] ?? 0) + 1; });
      return Object.entries(m).map(([id, qty]) => ({ id, qty }));
    };
    const score = Math.max(0, Math.min(100, Math.round((res.length / Math.max(1, pieces.length)) * 100 - mistakes * 9 - rottenOnShelf * 10)));
    const out: SortResult = { toShelf: res.filter((r) => r.to === "good").length, bag: sum("bag"), waste: sum("rot"), mistakes, rottenOnShelf, score };
    return (
      <MgFrame kind="ovoce" clock="0:00" onClose={onClose}>
        <ResultBox score={score} onSave={() => onDone(out)} lines={[
          { text: `Roztříděno ${res.length} z ${pieces.length} kusů`, tone: res.length === pieces.length ? "good" : undefined },
          { text: `Do tašek ${out.bag.reduce((n, x) => n + x.qty, 0)} ks · do odpisu ${out.waste.reduce((n, x) => n + x.qty, 0)} ks` },
          rottenOnShelf ? { text: `${rottenOnShelf}× zkažené zůstalo v regálu – zákazníci to uvidí`, tone: "bad" } : { text: "V regálu nic zkaženého", tone: "good" },
          ...(mistakes - rottenOnShelf > 0 ? [{ text: `${mistakes - rottenOnShelf}× jinam, než patří`, tone: "bad" as const }] : []),
        ]} />
      </MgFrame>
    );
  }
  return (
    <MgFrame kind="ovoce" clock={mmss(left)} warn={left <= 10} onClose={onClose} extra={<span className="mg-tag">{idx + 1} / {pieces.length}</span>}>
      <div className="mg-sort">
        <div className="mg-sort-stage">
          {cur && (
            <div className={`mg-fruit${anim ? ` fly-${anim}` : ""}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)}
              style={{ transform: drag ? `translate(${drag.x}px, ${drag.y}px) rotate(${drag.x / 18}deg)` : undefined, touchAction: "none" }}>
              <div className="mg-fruit-emo" aria-hidden="true" style={{ filter: cur.q === "rot" ? "grayscale(.7) brightness(.7)" : cur.q === "bag" ? "saturate(.7)" : undefined }}>{emoOf(cur.p.name)}</div>
              <b>{cur.p.name}</b>
              <span className={`mg-look ${cur.q}`}>{cur.look}</span>
              <small>táhni: ← odpis · ↓ taška · regál →</small>
            </div>
          )}
        </div>
        <div className="mg-sort-btns">
          <button style={btn(false, { flex: 1, borderColor: "#fda29b", color: C.red })} onClick={() => place("rot")}>← Odpis</button>
          <button style={btn(false, { flex: 1, borderColor: "#fedf89", color: C.amber })} onClick={() => place("bag")}>↓ Do tašky</button>
          <button style={btn(false, { flex: 1, borderColor: "#abefc6", color: C.green })} onClick={() => place("good")}>Regál →</button>
        </div>
      </div>
    </MgFrame>
  );
}

// Styly miniher (přidá se jednou do stránky, ať fungují i v terminálu bez globals.css).
export const MG_CSS = `
.mg-backdrop{position:fixed;inset:0;z-index:3000;display:flex;align-items:center;justify-content:center;padding:12px;background:rgb(8 12 20/.62);backdrop-filter:blur(3px)}
.mg-window{width:min(980px,100%);max-height:94vh;display:flex;flex-direction:column;overflow:hidden;border-radius:18px;background:#f8fafc;box-shadow:0 30px 70px rgb(0 0 0/.35);font-family:inherit;color:#101828}
.mg-head{display:flex;align-items:center;gap:12px;padding:14px 16px;background:linear-gradient(120deg,#0f2a5c,#2563eb);color:#fff}
.mg-icon{font-size:30px}.mg-title{font-size:18px;font-weight:800}.mg-sub{font-size:12.5px;opacity:.85}
.mg-clock{font-variant-numeric:tabular-nums;font-size:22px;font-weight:800;background:rgb(255 255 255/.15);padding:4px 12px;border-radius:10px}
.mg-clock.warn{background:#dc2626;animation:mgpulse 1s infinite}
@keyframes mgpulse{50%{opacity:.6}}
.mg-x{border:0;background:rgb(255 255 255/.15);color:#fff;width:40px;height:40px;border-radius:10px;font-size:22px;cursor:pointer}
.mg-tag{background:rgb(255 255 255/.18);padding:4px 10px;border-radius:20px;font-size:12.5px;font-weight:700;white-space:nowrap}.mg-tag.red{background:#dc2626}
.mg-body{padding:16px;overflow:auto}
.mg-card-title{font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#667085;margin-bottom:8px}
.mg-hint{font-size:12.5px;color:#667085;margin:8px 0}
.mg-flash{padding:8px 12px;border-radius:10px;background:#fee4e2;color:#b42318;font-weight:700;font-size:13px;margin-bottom:8px}.mg-flash.ok{background:#dcfae6;color:#067647}
.mg-result{display:flex;flex-direction:column;align-items:center;gap:10px;padding:18px 8px}
.mg-stars{font-size:46px;letter-spacing:6px;color:#d0d5dd}.mg-stars .on{color:#f5b301;text-shadow:0 2px 8px rgb(245 179 1/.4)}
.mg-score{font-size:22px;font-weight:800}
.mg-lines{display:flex;flex-direction:column;gap:6px;width:min(520px,100%)}
.mg-line{padding:8px 12px;border-radius:10px;background:#fff;border:1px solid #e4e8ef;font-size:13.5px}.mg-line.good{border-color:#abefc6;background:#f6fef9}.mg-line.bad{border-color:#fda29b;background:#fff6f5}
/* regál */
.mg-restock{display:flex;gap:16px;flex-wrap:wrap}
.mg-shelf{flex:1 1 460px;background:linear-gradient(#e9edf2,#d5dbe3);border:1px solid #b9c2cd;border-radius:14px;padding:12px}
.mg-shelf-name{font-weight:800;margin-bottom:8px}
.mg-shelf-row{display:flex;align-items:center;gap:8px;margin-bottom:8px;padding-bottom:8px;border-bottom:4px solid #9aa4b2}
.mg-row-label{width:88px;font-size:11px;font-weight:700;color:#475467}
.mg-row-cells{flex:1;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.mg-cell{min-height:64px;border-radius:10px;border:2px dashed #b9c2cd;background:rgb(255 255 255/.5);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;cursor:pointer;font:inherit;touch-action:manipulation}
.mg-cell small{font-size:10.5px;color:#475467;font-weight:600}
.mg-cell.old{border:2px solid #f79009;background:#fff6e6}.mg-cell.new{border:2px solid #17b26a;background:#ecfdf3}
.mg-cell.sel{outline:3px solid #2563eb;outline-offset:1px;transform:translateY(-2px)}
.mg-pack{width:26px;height:30px;border-radius:5px;background:linear-gradient(160deg,#60a5fa,#1d4ed8);box-shadow:inset 0 -4px 0 rgb(0 0 0/.18)}
.mg-cell.old .mg-pack{background:linear-gradient(160deg,#fdba74,#ea580c)}.mg-cell.new .mg-pack{background:linear-gradient(160deg,#6ee7b7,#059669)}
.mg-aisle{text-align:center;font-size:11.5px;color:#475467;font-weight:700}
.mg-side{flex:0 1 280px;min-width:240px;background:#fff;border:1px solid #e4e8ef;border-radius:14px;padding:12px}
.mg-carton{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;padding:8px;border-radius:10px;background:#d9b48a}
/* paleta */
.mg-pallet{display:flex;gap:16px;flex-wrap:wrap}
.mg-truck{flex:0 1 260px;min-width:220px;background:#fff;border:1px solid #e4e8ef;border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:6px}
.mg-box{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px;border-radius:10px;border:2px solid transparent;font:inherit;cursor:pointer;text-align:left;min-height:44px}
.mg-box small{font-size:11px;font-weight:700;opacity:.8}
.w3{background:#c08552;color:#fff}.w2{background:#d9b48a;color:#3b2a14}.w1{background:#f3e2c7;color:#5b4423}
.mg-box.sel{border-color:#2563eb;box-shadow:0 0 0 3px rgb(37 99 235/.25)}
.mg-pal-area{flex:1 1 420px}
.mg-pal-cols{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.mg-pal-col{display:flex;flex-direction:column;gap:4px;padding:6px;border-radius:10px;border:2px dashed #b9c2cd;background:#fff;cursor:pointer;font:inherit}
.mg-pal-col:hover:not(:disabled){border-color:#2563eb;background:#eff4ff}
.mg-slot{height:58px;border-radius:7px;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;text-align:center;padding:2px;background:#f2f4f7}
.mg-pallet-base{height:16px;margin-top:4px;border-radius:4px;background:repeating-linear-gradient(90deg,#b8925a 0 40px,#8b6a3e 40px 52px)}
/* pokladna */
.mg-till{display:flex;gap:16px;flex-wrap:wrap}
.mg-belt{flex:1 1 380px;background:#1f2937;color:#fff;border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:6px}
.mg-belt .mg-card-title{color:#9ca3af}
.mg-item{display:flex;justify-content:space-between;gap:8px;align-items:center;padding:10px 12px;border-radius:10px;border:0;background:#374151;color:#fff;font:inherit;cursor:pointer;min-height:44px;text-align:left}
.mg-item b{font-size:12.5px;color:#93c5fd}.mg-item.done{background:#14532d;opacity:.75}.mg-item.done b{color:#bbf7d0}
.mg-total{display:flex;justify-content:space-between;font-size:18px;padding:8px 2px;border-top:1px solid #4b5563}
.mg-desk{flex:1 1 300px;display:flex;flex-direction:column}
.mg-panel{background:#fff;border:1px solid #e4e8ef;border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:8px}
.mg-code{font-size:28px;font-weight:800;text-align:center;letter-spacing:.2em;padding:6px;border-radius:10px;background:#f2f4f7}
.mg-keypad{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.mg-cheat{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;font-size:12px;color:#475467}
.mg-id{padding:12px;border-radius:10px;background:#eef4ff;font-size:14px;line-height:1.5}
.mg-label{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:600}
.mg-label input{font:inherit;font-size:20px;padding:8px 10px;border:1px solid #d0d5dd;border-radius:10px}
/* ovoce */
.mg-sort{display:flex;flex-direction:column;gap:14px;align-items:center}
.mg-sort-stage{height:300px;width:100%;display:flex;align-items:center;justify-content:center;background:linear-gradient(#ecfdf3,#d1fadf);border-radius:16px}
.mg-fruit{width:230px;padding:18px;border-radius:18px;background:#fff;box-shadow:0 10px 30px rgb(16 24 40/.18);display:flex;flex-direction:column;align-items:center;gap:6px;cursor:grab;user-select:none;transition:transform .05s}
.mg-fruit-emo{font-size:84px;line-height:1}
.mg-fruit small{color:#98a2b3;font-size:11px}
.mg-look{font-size:13px;font-weight:700;padding:2px 10px;border-radius:20px;background:#f2f4f7;color:#344054}
.fly-good{transform:translateX(160px) rotate(12deg)!important;opacity:0;transition:all .18s}.fly-rot{transform:translateX(-160px) rotate(-12deg)!important;opacity:0;transition:all .18s}.fly-bag{transform:translateY(140px)!important;opacity:0;transition:all .18s}
.mg-sort-btns{display:flex;gap:8px;width:min(560px,100%)}
@media (max-width:640px){.mg-sub{display:none}.mg-row-label{width:56px;font-size:10px}.mg-cell{min-height:54px}.mg-slot{height:46px;font-size:10px}}
`;
