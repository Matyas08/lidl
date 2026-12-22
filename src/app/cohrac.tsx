"use client";
/* ======================================================================
 *  Spoluhráč: zástupkyni manažera (na Vltavě Lucie Pilařová) hraje skutečný člověk
 *  na svém mobilu přes adresu /lucie.
 *
 *  Jak to funguje (stejně jako terminál Zebra):
 *  - hra (manažer) zapisuje „sms-cohrac-snap-v1“ = co Lucie vidí (směna, tým, chaty, úkoly, díry ve směnách),
 *  - Lucie zapisuje „sms-cohrac-actions-v1“ = co udělala (zpráva, splněný úkol, zápis do směny),
 *  - hra úkony zpracuje a jejich id dá do „applied“ ve snímku.
 *  Na dvou různých zařízeních to funguje jen s databází Supabase (NEXT_PUBLIC_SUPABASE_URL a …_ANON_KEY).
 *  Bez ní jde /lucie vyzkoušet jen ve stejném prohlížeči, kde běží hra.
 * ====================================================================== */
import { useState } from "react";

export const CO_STATE_KEY = "sms-cohrac-v1";
export const CO_SNAP_KEY = "sms-cohrac-snap-v1";
export const CO_ACT_KEY = "sms-cohrac-actions-v1";

export type CoTaskState = "Nový" | "Hotovo" | "Nejde";
export type CoTask = { id: string; text: string; day: number; ms: number; due?: number; state: CoTaskState; note?: string; doneMs?: number };
export type PMember = { employeeId: string; [k: string]: unknown };
export type PShift = { id: string; name: string; start: string; end: string; members: PMember[]; [k: string]: unknown };
// Změna jedné směny: d = herní den (−1 = šablona týdne), remove = kdo z ní vypadne, upsert = kdo se přidá / změní.
export type CoPlanItem = { d: number; shiftId: string; shift?: PShift; remove: string[]; upsert: PMember[] };
export type CoProposal = { id: string; ms: number; via: "app" | "hra"; lines: string[]; items: CoPlanItem[]; patches?: CoKeyPatch[]; state: "Čeká" | "Schváleno" | "Zamítnuto"; doneMs?: number };
export type CoState = { on: boolean; pin: string; tasks: CoTask[]; applied: string[]; points: number; lastSeen?: number; log?: { ms: number; text: string }[]; proposals?: CoProposal[] };

// Rozdíl mezi plánem, ze kterého zástupkyně vycházela (base), a jejím upraveným plánem (cur).
export function coDiffPlans(baseDays: Record<string, PShift[]>, curDays: Record<string, PShift[]>, baseTpl: PShift[], curTpl: PShift[]): CoPlanItem[] {
  const out: CoPlanItem[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const diffList = (d: number, bl: PShift[], cl: PShift[]) => {
    if (same(bl, cl)) return;
    cl.forEach((cs) => {
      const bs = bl.find((x) => x.id === cs.id);
      if (!bs) { if (cs.members.length) out.push({ d, shiftId: cs.id, shift: cs, remove: [], upsert: cs.members }); return; }
      const remove = bs.members.filter((m) => !cs.members.some((x) => x.employeeId === m.employeeId)).map((m) => m.employeeId);
      const upsert = cs.members.filter((m) => !bs.members.some((x) => same(x, m)));
      if (remove.length || upsert.length) out.push({ d, shiftId: cs.id, remove, upsert });
    });
  };
  const keys = new Set([...Object.keys(baseDays), ...Object.keys(curDays)]);
  keys.forEach((k) => { const d = Number(k); if (Number.isFinite(d)) diffList(d, baseDays[k] ?? baseTpl, curDays[k] ?? curTpl); });
  diffList(-1, baseTpl, curTpl);
  return out;
}
// Použije schválenou změnu na aktuální plán (mezitím se mohl změnit – bere se jen to, co zástupkyně opravdu změnila).
export function coApplyItem<S extends PShift>(list: S[], it: CoPlanItem): S[] {
  if (!list.some((s) => s.id === it.shiftId)) return it.shift ? [...list, it.shift as S] : list;
  const ids = new Set([...it.remove, ...it.upsert.map((m) => m.employeeId)]);
  return list.map((s) => (s.id === it.shiftId ? { ...s, members: [...s.members.filter((m) => !ids.has(m.employeeId)), ...it.upsert] } : s));
}
export const CO_DEFAULT: CoState = { on: false, pin: "", tasks: [], applied: [], points: 0 };

export type CoMsg = { id: string; from: "boss" | "me" | "other" | "sys"; who: string; text: string; ms: number; time: string };
export type CoCand = { id: string; name: string; as: string; note: string };
export type CoHole = { d: number; dayLabel: string; shiftId: string; shift: string; time: string; missing: string[]; cands: CoCand[] };
export type CoSnap = {
  v: 1; at: number; on: boolean; pin: string;
  store: string; date: string; day: number; clock: string; open: boolean;
  me: { name: string; first: string; role: string; onDuty: boolean; shiftToday: string | null };
  boss: string; // jméno manažera (hráče)
  myShifts: { label: string; time: string; shift: string }[];
  team: { name: string; pos: string; shift: string; here: boolean }[];
  stats: { out: number; low: number; expired: number; queue: number; revenueYesterday: number | null; customersToday: number; revenueToday: number };
  chats: { dm: CoMsg[]; lead: CoMsg[]; mgr: CoMsg[] };
  tasks: CoTask[]; holes: CoHole[]; applied: string[]; points: number; proposals?: { id: string; lines: string[]; state: string; ms: number }[];
  news: { ms: number; text: string }[];
};
export type CoAction =
  | { id: string; at: number; type: "msg"; to: "dm" | "lead" | "mgr"; text: string }
  | { id: string; at: number; type: "task"; taskId: string; state: "Hotovo" | "Nejde"; note?: string }
  | { id: string; at: number; type: "fill"; d: number; shiftId: string; empId: string; as: string }
  | { id: string; at: number; type: "plan"; items: CoPlanItem[]; lines: string[]; patches?: CoKeyPatch[] }
  | { id: string; at: number; type: "ping" };

export const isCoAction = (x: unknown): x is CoAction => {
  if (!x || typeof x !== "object") return false;
  const a = x as Record<string, unknown>;
  return typeof a.id === "string" && typeof a.at === "number" && ["msg", "task", "fill", "plan", "ping"].includes(String(a.type));
};

/* ---------------- Panel pro manažera (ve hře: Lidé → Spoluhráč) ---------------- */
export function CoPanel(p: {
  st: CoState; name: string; first: string; dbOn: boolean; day: number; dateOf: (d: number) => string;
  onToggle: (on: boolean) => void; onPin: (pin: string) => void; onAdd: (text: string, due?: number) => void; onRemove: (id: string) => void;
  onDecide: (id: string, ok: boolean) => void;
}) {
  const { st } = p;
  const [text, setText] = useState("");
  const [due, setDue] = useState<number>(p.day);
  const [pin, setPin] = useState(st.pin);
  const [copied, setCopied] = useState(false);
  const url = typeof window !== "undefined" ? `${window.location.origin}/lucie` : "/lucie";
  const online = st.lastSeen != null && Date.now() - st.lastSeen < 3 * 60000;
  const open = st.tasks.filter((t) => t.state === "Nový");
  const closed = st.tasks.filter((t) => t.state !== "Nový").slice(-12).reverse();
  return (
    <div className="co-wrap">
      <style>{CO_CSS}</style>
      <section className="co-card co-hero">
        <div className="co-av">{p.first.charAt(0)}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3>{p.name} – hraje skutečný člověk</h3>
          <p>Zapni to a {p.first} přestane být řízená hrou: nebude sama doplňovat směny ani psát přes AI. Všechno dělá člověk na adrese <b>/lucie</b> (mobil i PC) – píše ti a do skupin, plní úkoly a v <b>celé hře</b> vidí prodejnu stejně jako ty. Změny ve směnách ti posílá ke schválení.</p>
          <div className="co-row">
            <label className="co-switch"><input type="checkbox" checked={st.on} onChange={(e) => p.onToggle(e.target.checked)} /><span /> {st.on ? "Zapnuto" : "Vypnuto"}</label>
            <span className={`co-dot ${online ? "on" : ""}`}>{online ? `${p.first} je teď online` : st.lastSeen ? `naposledy ${new Date(st.lastSeen).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}` : "ještě se nepřipojila"}</span>
            <span className="co-pts">★ {st.points} bodů</span>
          </div>
        </div>
      </section>

      {!p.dbOn && (
        <div className="co-warn">⚠ Hra teď ukládá jen do tohoto prohlížeče. Aby {p.first} hrála na svém mobilu, je potřeba připojit databázi Supabase (Vercel → proměnné NEXT_PUBLIC_SUPABASE_URL a NEXT_PUBLIC_SUPABASE_ANON_KEY). Do té doby jde /lucie vyzkoušet jen tady v dalším okně.</div>
      )}

      {(() => {
        const wait = (st.proposals ?? []).filter((x) => x.state === "Čeká");
        const old = (st.proposals ?? []).filter((x) => x.state !== "Čeká").slice(-6).reverse();
        return (
          <section className={`co-card ${wait.length ? "co-ask" : ""}`}>
            <h4>Ke schválení {wait.length > 0 && <span className="co-badge">{wait.length}</span>}</h4>
            {wait.length === 0 && <p className="co-mute">Nic nečeká. Když {p.first} upraví směny (v aplikaci nebo v celé hře), objeví se to tady a schválíš to jedním klikem.</p>}
            {wait.map((x) => (
              <div key={x.id} className="co-prop">
                <div className="grow">
                  <small className="co-time">{new Date(x.ms).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })} · {x.via === "hra" ? "z plánu směn" : "z aplikace"}</small>
                  <ul>{x.lines.slice(0, 12).map((l, i) => <li key={i}>{l}</li>)}{x.lines.length > 12 && <li>… a další ({x.lines.length - 12})</li>}</ul>
                </div>
                <div className="co-col">
                  <button className="co-btn" onClick={() => p.onDecide(x.id, true)}>✓ Schválit</button>
                  <button className="co-btn ghost red" onClick={() => p.onDecide(x.id, false)}>Zamítnout</button>
                </div>
              </div>
            ))}
            {old.length > 0 && <>
              <h5>Vyřízené</h5>
              <ul className="co-list">{old.map((x) => <li key={x.id}><span className={`co-tag ${x.state === "Schváleno" ? "ok" : "bad"}`}>{x.state === "Schváleno" ? "✓ schváleno" : "✕ zamítnuto"}</span><span className="grow">{x.lines.slice(0, 2).join(" · ")}{x.lines.length > 2 ? " …" : ""}</span></li>)}</ul>
            </>}
          </section>
        );
      })()}

      <section className="co-card">
        <h4>Přístup</h4>
        <div className="co-row">
          <input className="co-in" value={url} readOnly onFocus={(e) => e.target.select()} />
          <button className="co-btn" onClick={() => { void navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>{copied ? "Zkopírováno ✓" : "Kopírovat odkaz"}</button>
          <a className="co-btn ghost" href="/lucie" target="_blank" rel="noreferrer">Otevřít hru</a>
          <a className="co-btn ghost" href="/lucie/app" target="_blank" rel="noreferrer">Zprávy a úkoly</a>
        </div>
        <div className="co-row">
          <span>PIN pro přihlášení:</span>
          <input className="co-in pin" inputMode="numeric" maxLength={6} value={pin} placeholder="např. 4821" onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} />
          <button className="co-btn" disabled={pin.length < 4 || pin === st.pin} onClick={() => p.onPin(pin)}>Uložit PIN</button>
          <small>{st.pin ? "PIN je nastavený." : "Bez PINu se může přihlásit kdokoli s odkazem."}</small>
        </div>
      </section>

      <section className="co-card">
        <h4>Zadat úkol pro {p.first.endsWith("e") ? p.first.replace(/e$/, "i") : p.first}</h4>
        <form className="co-row" onSubmit={(e) => { e.preventDefault(); if (text.trim().length < 3) return; p.onAdd(text.trim(), due); setText(""); }}>
          <input className="co-in grow" value={text} placeholder="např. Projdi MOPRO a vyřaď prošlé, udělej rozpis na příští týden…" onChange={(e) => setText(e.target.value)} />
          <select className="co-in" value={due} onChange={(e) => setDue(Number(e.target.value))}>
            {[0, 1, 2, 3, 6].map((k) => <option key={k} value={p.day + k}>{k === 0 ? "dnes" : k === 1 ? "zítra" : `do ${p.dateOf(p.day + k)}`}</option>)}
          </select>
          <button className="co-btn" type="submit" disabled={text.trim().length < 3}>Zadat</button>
        </form>
        {open.length === 0 ? <p className="co-mute">Žádné otevřené úkoly.</p> : (
          <ul className="co-list">
            {open.map((t) => (
              <li key={t.id}><span className="co-tag">otevřený</span><span className="grow">{t.text}{t.due != null && <small> · termín {t.due === p.day ? "dnes" : p.dateOf(t.due)}</small>}</span>
                <button className="co-x" title="Zrušit úkol" onClick={() => p.onRemove(t.id)}>×</button></li>
            ))}
          </ul>
        )}
        {closed.length > 0 && <>
          <h5>Hotové a vrácené</h5>
          <ul className="co-list">
            {closed.map((t) => (
              <li key={t.id}><span className={`co-tag ${t.state === "Hotovo" ? "ok" : "bad"}`}>{t.state === "Hotovo" ? "✓ hotovo" : "✕ nejde"}</span>
                <span className="grow">{t.text}{t.note && <small> – „{t.note}“</small>}</span></li>
            ))}
          </ul>
        </>}
      </section>

      {(st.log ?? []).length > 0 && (
        <section className="co-card">
          <h4>Co {p.first} udělala</h4>
          <ul className="co-list">
            {(st.log ?? []).slice(-10).reverse().map((l, i) => <li key={i}><small className="co-time">{new Date(l.ms).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}</small><span className="grow">{l.text}</span></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

export const CO_CSS = `
.co-wrap{display:grid;gap:14px;max-width:900px}
.co-card{background:#fff;border:1px solid #e4e7ec;border-radius:14px;padding:16px 18px}
.co-card h4{margin:0 0 10px;font-size:15px}.co-card h5{margin:14px 0 6px;font-size:13px;color:#667085}
.co-hero{display:flex;gap:16px;align-items:flex-start;background:linear-gradient(135deg,#ecfdf8,#fff)}
.co-hero h3{margin:0 0 6px;font-size:18px}.co-hero p{margin:0 0 10px;color:#475467;font-size:14px;line-height:1.5}
.co-av{width:52px;height:52px;border-radius:50%;background:#0f766e;color:#fff;display:grid;place-items:center;font-weight:700;font-size:22px;flex:none}
.co-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px;font-size:14px}
.co-in{border:1px solid #d0d5dd;border-radius:9px;padding:8px 10px;font:inherit;min-width:0;background:#fff}
.co-in.grow,.grow{flex:1}.co-in.pin{width:110px;letter-spacing:3px}
.co-btn{background:#0f766e;color:#fff;border:0;border-radius:9px;padding:8px 14px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
.co-btn:disabled{opacity:.45;cursor:default}.co-btn.ghost{background:#fff;color:#0f766e;border:1px solid #99d5cc}
.co-switch{display:inline-flex;align-items:center;gap:8px;font-weight:600;cursor:pointer}
.co-switch input{display:none}.co-switch span{width:40px;height:22px;border-radius:20px;background:#d0d5dd;position:relative;transition:.2s}
.co-switch span:after{content:"";position:absolute;left:3px;top:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:.2s}
.co-switch input:checked+span{background:#0f766e}.co-switch input:checked+span:after{left:21px}
.co-dot{font-size:13px;color:#667085}.co-dot:before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:#98a2b3;margin-right:6px}
.co-dot.on{color:#067647}.co-dot.on:before{background:#17b26a}
.co-pts{margin-left:auto;font-weight:700;color:#b54708}
.co-warn{background:#fffaeb;border:1px solid #fedf89;color:#93370d;border-radius:12px;padding:12px 14px;font-size:14px}
.co-list{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.co-list li{display:flex;gap:10px;align-items:center;padding:8px 10px;border:1px solid #eaecf0;border-radius:10px;font-size:14px}
.co-tag{font-size:12px;font-weight:600;padding:2px 8px;border-radius:20px;background:#eff8ff;color:#175cd3;white-space:nowrap}
.co-tag.ok{background:#ecfdf3;color:#067647}.co-tag.bad{background:#fef3f2;color:#b42318}
.co-x{border:0;background:none;font-size:18px;color:#98a2b3;cursor:pointer}.co-mute{color:#98a2b3;font-size:14px;margin:4px 0}
.co-time{color:#98a2b3;white-space:nowrap}
.co-ask{border-color:#fdb022;box-shadow:0 0 0 3px #fef0c7}.co-badge{background:#d92d20;color:#fff;border-radius:20px;font-size:12px;padding:1px 8px;margin-left:6px}
.co-prop{display:flex;gap:14px;align-items:flex-start;border:1px solid #eaecf0;border-radius:12px;padding:10px 12px;margin-top:8px}
.co-prop ul{margin:4px 0 0;padding-left:18px;font-size:14px;line-height:1.55}.co-col{display:flex;flex-direction:column;gap:6px}
.co-btn.ghost.red{color:#b42318;border-color:#fda29b}
`;

/* ---------- Obecné změny (zboží, zaměstnanci, dovolené, objednávka…) ---------- *
 * Zástupkyně neposílá celý stav, jen co změnila oproti tomu, z čeho vycházela. U manažera se to použije
 * na jeho aktuální stav – položky seznamů se párují podle id (u členů směny podle employeeId). */
export type CoPatch =
  | { t: "set"; v: unknown }
  | { t: "arr"; f: string; del: string[]; up: Record<string, unknown>[] }
  | { t: "obj"; del: string[]; sub: Record<string, CoPatch> };
export type CoKeyPatch = { key: string; label: string; patch: CoPatch };
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const idField = (l: unknown[]): string | null => {
  if (!l.length || !l.every(isObj)) return null;
  for (const f of ["id", "employeeId", "key"]) if (l.every((x) => typeof (x as Record<string, unknown>)[f] === "string")) return f;
  return null;
};
export function coPatchOf(base: unknown, mine: unknown): CoPatch | null {
  if (JSON.stringify(base) === JSON.stringify(mine)) return null;
  if (Array.isArray(base) && Array.isArray(mine)) {
    const f = idField([...base, ...mine]);
    if (f) {
      const bm = new Map((base as Record<string, unknown>[]).map((x) => [String(x[f]), x]));
      const mm = new Set((mine as Record<string, unknown>[]).map((x) => String(x[f])));
      const del = Array.from(bm.keys()).filter((k) => !mm.has(k));
      const up = (mine as Record<string, unknown>[]).filter((x) => { const b = bm.get(String(x[f])); return !b || JSON.stringify(b) !== JSON.stringify(x); });
      return { t: "arr", f, del, up };
    }
  }
  if (isObj(base) && isObj(mine)) {
    const del = Object.keys(base).filter((k) => !(k in mine));
    const sub: Record<string, CoPatch> = {};
    Object.keys(mine).forEach((k) => { const p = coPatchOf(base[k], mine[k]); if (p) sub[k] = p; });
    return { t: "obj", del, sub };
  }
  return { t: "set", v: mine };
}
export function coPatchApply(cur: unknown, p: CoPatch): unknown {
  if (p.t === "set") return p.v;
  if (p.t === "arr") {
    const list = Array.isArray(cur) ? (cur as Record<string, unknown>[]) : [];
    const dels = new Set(p.del);
    const out = list.filter((x) => !dels.has(String(x?.[p.f])));
    p.up.forEach((it) => {
      const i = out.findIndex((x) => String(x?.[p.f]) === String(it[p.f]));
      if (i >= 0) out[i] = it; else out.push(it);
    });
    return out;
  }
  const o: Record<string, unknown> = isObj(cur) ? { ...cur } : {};
  p.del.forEach((k) => { delete o[k]; });
  Object.entries(p.sub).forEach(([k, sp]) => { o[k] = coPatchApply(o[k], sp); });
  return o;
}
// Krátký popis změny pro manažera: „Zboží: změněno Banány, Rohlík (+2)“.
export function coPatchText(label: string, p: CoPatch): string {
  const nm = (x: Record<string, unknown>) => String(x.name ?? x.title ?? x.text ?? x.subject ?? x.id ?? "položka").slice(0, 40);
  if (p.t === "arr") {
    const parts: string[] = [];
    if (p.up.length) parts.push(`${p.up.slice(0, 3).map(nm).join(", ")}${p.up.length > 3 ? ` (+${p.up.length - 3})` : ""}`);
    if (p.del.length) parts.push(`odebráno ${p.del.length}`);
    return `${label}: ${parts.join(" · ")}`;
  }
  if (p.t === "obj") { const n = Object.keys(p.sub).length + p.del.length; return `${label}: ${n} ${n === 1 ? "změna" : n < 5 ? "změny" : "změn"}`; }
  return `${label}: změněno`;
}
// Co se ke schválení neposílá: chaty, simulace, statistiky, interní fronty (to vše počítá hra manažera).
export const CO_SKIP = /(store-map|chats|chat-|boss-|days-v|stats-v|last-hour|today-v|migrations|pending|lenka-queue|terminal-|clock|cash-v|transactions|attendance|shift-log|deputy-v|cohrac|start-date|dayplans|plan-v1|mgr-fresh|brief-day|promo-sent|events|unsynced|idb-keys)/;
export const CO_LABELS: Record<string, string> = {
  "employees-v5": "Zaměstnanci", "stock-v1": "Zboží", "leaves-v1": "Dovolené", "leave-rules-v1": "Pravidla dovolených", "candidates-v1": "Nábor a uchazeči",
  "trainings-v1": "Školení", "training-sessions-v1": "Školení", "equipment-v1": "Vybavení a servis", "order-draft-v1": "Objednávka zboží", "order-props-v1": "Návrhy objednávek",
  "mail-v1": "E-maily", "office-v1": "Kancelář", "mgmt-v1": "Řízení", "ops-v1": "Provoz", "papers-v1": "Dokumenty", "store-layout-v1": "Rozložení prodejny",
  "store-map-v1": "Mapa prodejny", "auto-v1": "Nastavení", "loans-v1": "Výpomoc", "tym-v1": "Dění v týmu", "att-fixes-v1": "Korektury docházky", "payrolls-v1": "Výplaty",
  "interviews-v1": "Pohovory", "people-v1": "Rozhovory", "shop-v1": "Prodejna", "fun-v1": "Výzvy", "minigames-v1": "Minihry", "remodel-v1": "Přestavba",
  "bake-plan-v1": "Plán pečení", "writeoffs-v1": "Odpisy", "career-v1": "Kariéra", "reports-v1": "Reporty", "costs-v1": "Náklady", "stock-tasks-v1": "Úkoly ke zboží",
  "restock-pal-v1": "Palety", "new-goods-v1": "Nové zboží", "trainer-apps-v1": "Trenéři", "training-results-v1": "Výsledky školení", "report-reqs-v1": "Reporty",
};
