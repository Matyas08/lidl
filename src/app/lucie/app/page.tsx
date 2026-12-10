"use client";
/* ======================================================================
 *  /lucie – aplikace pro skutečnou zástupkyni manažera (spoluhráče).
 *  Čte snímek, který zapisuje hra („sms-cohrac-snap-v1“), a posílá úkony („sms-cohrac-actions-v1“).
 *  Na jiném zařízení funguje jen s databází Supabase – stejně jako terminál Zebra.
 *  Prodejna: výchozí ČB – Vltava, jinou jde zvolit adresou /lucie?prodejna=kohinoor.
 * ====================================================================== */
import { useEffect, useMemo, useRef, useState } from "react";
import { coDb, coChan, coReadKey, coWriteKey, CO_AUTH_KEY } from "../sync";
import { STORES, keyFor } from "../../stores";
import type { StoreId } from "../../stores";
import { CO_SNAP_KEY, CO_ACT_KEY } from "../../cohrac";
import type { CoSnap, CoAction, CoMsg, CoHole } from "../../cohrac";

const db = coDb;
const AUTH_KEY = CO_AUTH_KEY;
const SYNC_MS = 5000;
const syncChan = coChan;
const readKey = coReadKey;
const writeKey = coWriteKey;
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const money = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")} Kč`;

type Tab = "domu" | "zpravy" | "ukoly" | "smeny";
type ChatKey = "dm" | "lead" | "mgr";

export default function LuciePage() {
  const [mounted, setMounted] = useState(false);
  const [storeId, setStoreId] = useState<StoreId>("vltava");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("prodejna");
    if (q === "kohinoor" || q === "vltava") { setStoreId(q); setMounted(true); return; }
    void Promise.all([coReadKey(keyFor(CO_SNAP_KEY, STORES.kohinoor)), coReadKey(keyFor(CO_SNAP_KEY, STORES.vltava))]).then(([k, v]) => {
      const ks = k as CoSnap | null, vs = v as CoSnap | null;
      if (ks?.on && (!vs?.on || (ks.at ?? 0) >= (vs.at ?? 0))) setStoreId("kohinoor");
      setMounted(true);
    });
  }, []);
  if (!mounted) return <div style={{ padding: 40, fontFamily: "system-ui" }}>Načítám…</div>;
  return <App storeId={storeId} />;
}

function App({ storeId }: { storeId: StoreId }) {
  const storeHref = (path: string) => (storeId === "kohinoor" ? `${path}?prodejna=kohinoor` : path);
  const profile = STORES[storeId];
  const K = useMemo(() => ({ snap: keyFor(CO_SNAP_KEY, profile), acts: keyFor(CO_ACT_KEY, profile) }), [profile]);
  const [snap, setSnap] = useState<CoSnap | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [acts, setActs] = useState<CoAction[]>([]);
  const [auth, setAuth] = useState<string>(() => { try { return localStorage.getItem(AUTH_KEY) ?? ""; } catch { return ""; } });
  const [tab, setTab] = useState<Tab>("domu");
  const [chat, setChat] = useState<ChatKey>("dm");
  const [err, setErr] = useState("");
  const actsRef = useRef<CoAction[]>([]);

  // Načtení: snímek ze hry + moje vlastní úkony (kdyby se stránka otevřela znovu).
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const v = await readKey(K.snap);
      if (!alive) return;
      setLoaded(true);
      if (v && typeof v === "object" && (v as CoSnap).v === 1) setSnap((cur) => (cur && cur.at === (v as CoSnap).at ? cur : (v as CoSnap)));
    };
    void (async () => {
      const a = await readKey(K.acts);
      if (alive && Array.isArray(a)) { actsRef.current = a as CoAction[]; setActs(a as CoAction[]); }
    })();
    void read();
    const id = window.setInterval(() => { void read(); }, SYNC_MS);
    const onChan = (e: MessageEvent) => { if (e.data?.key === K.snap) void read(); };
    const onStorage = (e: StorageEvent) => { if (e.key === K.snap) void read(); };
    syncChan?.addEventListener("message", onChan);
    window.addEventListener("storage", onStorage);
    return () => { alive = false; window.clearInterval(id); syncChan?.removeEventListener("message", onChan); window.removeEventListener("storage", onStorage); };
  }, [K]);

  const send = async (a: Omit<CoAction, "id" | "at">) => {
    const full = { ...a, id: uid(), at: Date.now() } as CoAction;
    // Ping drží jen poslední, ať seznam neroste.
    const base = full.type === "ping" ? actsRef.current.filter((x) => x.type !== "ping") : actsRef.current;
    const applied = new Set(snap?.applied ?? []);
    // Zpracované úkony (kromě posledních) se zahodí – hra si je pamatuje v „applied“.
    const keep = base.filter((x, i) => !applied.has(x.id) || i >= base.length - 40);
    const next = [...keep, full].slice(-200);
    actsRef.current = next;
    setActs(next);
    const ok = await writeKey(K.acts, next);
    setErr(ok ? "" : "Nepodařilo se odeslat – zkus to za chvilku znovu.");
  };
  // Jsem online (každou minutu).
  const authed = !!snap && snap.on && (!snap.pin || auth === snap.pin);
  useEffect(() => {
    if (!authed) return;
    void send({ type: "ping" } as Omit<CoAction, "id" | "at">);
    const id = window.setInterval(() => { void send({ type: "ping" } as Omit<CoAction, "id" | "at">); }, 60000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed]);

  const pending = acts.filter((a) => a.type !== "ping" && !(snap?.applied ?? []).includes(a.id));

  if (!loaded) return <Shell><div className="lu-center"><div className="lu-spin" />Načítám prodejnu…</div></Shell>;
  if (!snap || !snap.on) return (
    <Shell>
      <div className="lu-center lu-gate">
        <div className="lu-logo">{profile.name.replace("ČB – ", "")}</div>
        <h2>Zatím zavřeno 🔒</h2>
        <p>Manažer ještě nezapnul hraní za zástupkyni. Ve hře: <b>Lidé → Spoluhráč</b> → zapnout.</p>
        {!db && <p className="lu-mute">Hra teď neběží s online databází, takže tahle stránka funguje jen ve stejném prohlížeči, kde běží hra.</p>}
      </div>
    </Shell>
  );
  if (!authed) return <Shell><Pin name={snap.me.first} store={snap.store} onOk={(p) => { if (p === snap.pin) { setAuth(p); try { localStorage.setItem(AUTH_KEY, p); } catch { /* nic */ } } else setErr("Špatný PIN"); }} err={err} /></Shell>;

  const openTasks = snap.tasks.filter((t) => t.state === "Nový" && !pending.some((a) => a.type === "task" && a.taskId === t.id));
  const unread = (k: ChatKey) => {
    const list = snap.chats[k];
    let seen = 0; try { seen = Number(localStorage.getItem(`sms-cohrac-seen-${k}`) || 0); } catch { /* nic */ }
    return list.filter((m) => m.from !== "me" && m.from !== "sys" && m.ms > seen).length;
  };
  const unreadAll = unread("dm") + unread("lead") + unread("mgr");

  return (
    <Shell>
      <header className="lu-top">
        <div className="lu-av">{snap.me.first.charAt(0)}</div>
        <div className="lu-who"><strong>{snap.me.name}</strong><span>{snap.me.role} · {snap.store}</span></div>
        <div className="lu-crumb">{snap.me.first.toUpperCase()} <span>/</span> {({ domu: "PŘEHLED", zpravy: "ZPRÁVY", ukoly: "ÚKOLY", smeny: "SMĚNY" } as Record<Tab, string>)[tab]}</div>
        <span className="lu-live">● ŽIVĚ · SKUTEČNÝ ČAS</span>
        <div className="lu-clock"><strong>{snap.clock}</strong><span>{snap.date}</span></div>
      </header>
      {err && <div className="lu-err" onClick={() => setErr("")}>{err}</div>}
      <main className="lu-main">
        <div className="lu-head"><small>{snap.store.toUpperCase()} · ZÁSTUPKYNĚ MANAŽERA</small><h1>{({ domu: "Přehled", zpravy: "Zprávy", ukoly: "Úkoly", smeny: "Směny" } as Record<Tab, string>)[tab]}</h1></div>
        {tab === "domu" && <Home snap={snap} open={openTasks.length} goTasks={() => setTab("ukoly")} goShifts={() => setTab("smeny")} />}
        {tab === "zpravy" && <Chats snap={snap} chat={chat} setChat={setChat} unread={unread} pending={pending}
          onSend={(to, text) => send({ type: "msg", to, text } as Omit<CoAction, "id" | "at">)} />}
        {tab === "ukoly" && <Tasks snap={snap} pending={pending} onDone={(taskId, state, note) => send({ type: "task", taskId, state, note } as Omit<CoAction, "id" | "at">)} />}
        {tab === "smeny" && <Shifts snap={snap} pending={pending} onFill={(h, empId, as) => send({ type: "fill", d: h.d, shiftId: h.shiftId, empId, as } as Omit<CoAction, "id" | "at">)} />}
      </main>
      <nav className="lu-nav">
        <div className="lu-brand"><span className="mk">SM</span><div><b>STORE MANAGER</b><small>SIMULATOR</small></div></div>
        <div className="lu-me"><span className="lu-av sm">{snap.me.first.charAt(0)}</span><div><small>ZÁSTUPKYNĚ MANAŽERA</small><b>{snap.me.name}</b><span>{snap.store}</span></div></div>
        <div className="lu-cap">HLAVNÍ MENU</div>
        {([["domu", "⌂", "Přehled", 0], ["zpravy", "✆", "Zprávy", unreadAll], ["ukoly", "☑", "Úkoly", openTasks.length], ["smeny", "◷", "Směny", snap.holes.length]] as [Tab, string, string, number][]).map(([k, ic, lab, n]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}><span className="ic">{ic}</span>{lab}{n > 0 && <i>{n > 9 ? "9+" : n}</i>}</button>
        ))}
        <a href={storeHref("/lucie")} className="full"><span className="ic">▦</span>Celá hra</a>
        <a href="/terminal" className="zebra"><span className="ic">▤</span>Zebra</a>
      </nav>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="lu"><style>{CSS}</style>{children}</div>;
}

function Pin({ name, store, onOk, err }: { name: string; store: string; onOk: (p: string) => void; err: string }) {
  const [p, setP] = useState("");
  const press = (d: string) => { const n = (p + d).slice(0, 6); setP(n); };
  return (
    <div className="lu-center lu-gate">
      <div className="lu-av big">{name.charAt(0)}</div>
      <h2>Ahoj, {name} 👋</h2>
      <p className="lu-mute">{store} · zadej PIN od manažera</p>
      <div className="lu-dots">{Array.from({ length: Math.max(4, p.length) }, (_, i) => <span key={i} className={i < p.length ? "on" : ""} />)}</div>
      {err && <p className="lu-bad">{err}</p>}
      <div className="lu-pad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"].map((k) => (
          <button key={k} className={k === "OK" ? "ok" : ""} onClick={() => (k === "⌫" ? setP(p.slice(0, -1)) : k === "OK" ? (onOk(p), setP("")) : press(k))}>{k}</button>
        ))}
      </div>
    </div>
  );
}

function Home({ snap, open, goTasks, goShifts }: { snap: CoSnap; open: number; goTasks: () => void; goShifts: () => void }) {
  const here = snap.team.filter((t) => t.here);
  return (
    <div className="lu-stack">
      <section className="lu-card hero">
        <div>
          <span className="lu-chip">{snap.me.onDuty ? "🟢 Jsi na směně" : snap.me.shiftToday ? `Dnes: ${snap.me.shiftToday}` : "Dnes máš volno"}</span>
          <h2>{snap.open ? "Prodejna je otevřená" : "Prodejna je zavřená"}</h2>
          <p>Dnes {money(snap.stats.revenueToday)} · {snap.stats.customersToday} zákazníků{snap.stats.revenueYesterday != null ? ` · včera ${money(snap.stats.revenueYesterday)}` : ""}</p>
        </div>
        <div className="lu-pts">★ {snap.points}<small>bodů</small></div>
      </section>
      <div className="lu-grid">
        <button className="lu-tile" onClick={goTasks}><b>{open}</b><span>úkolů od Matyáše</span></button>
        <button className="lu-tile" onClick={goShifts}><b>{snap.holes.length}</b><span>děr ve směnách</span></button>
        <div className={`lu-tile ${snap.stats.out ? "warn" : ""}`}><b>{snap.stats.out}</b><span>prázdných regálů</span></div>
        <div className={`lu-tile ${snap.stats.expired ? "warn" : ""}`}><b>{snap.stats.expired}</b><span>položek po datu</span></div>
      </div>
      {snap.stats.queue > 0 && <div className="lu-card warn">⚠ U pokladen chybí {snap.stats.queue} {snap.stats.queue === 1 ? "pokladní" : "pokladních"} – tvoří se fronta.</div>}
      <section className="lu-card">
        <h3>Teď v práci ({here.length})</h3>
        {snap.team.length === 0 ? <p className="lu-mute">Teď neběží žádná směna.</p> : (
          <ul className="lu-list">
            {snap.team.map((t, i) => <li key={i}><span className={`dot ${t.here ? "on" : ""}`} /><span className="grow">{t.name}</span><small>{t.pos} · {t.shift}</small></li>)}
          </ul>
        )}
      </section>
      <section className="lu-card">
        <h3>Moje směny</h3>
        {snap.myShifts.length === 0 ? <p className="lu-mute">Na příští týden nemáš zapsanou žádnou směnu.</p> : (
          <ul className="lu-list">{snap.myShifts.map((s, i) => <li key={i}><span className="grow">{s.label}</span><small>{s.shift} · {s.time}</small></li>)}</ul>
        )}
      </section>
      {snap.news.length > 0 && (
        <section className="lu-card">
          <h3>Co se stalo</h3>
          <ul className="lu-list">{[...snap.news].reverse().map((n, i) => <li key={i}><small className="t">{new Date(n.ms).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}</small><span className="grow">{n.text}</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}

function Chats({ snap, chat, setChat, unread, pending, onSend }: {
  snap: CoSnap; chat: ChatKey; setChat: (k: ChatKey) => void; unread: (k: ChatKey) => number; pending: CoAction[]; onSend: (to: ChatKey, text: string) => void;
}) {
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const list: CoMsg[] = snap.chats[chat];
  const mine = pending.filter((a): a is Extract<CoAction, { type: "msg" }> => a.type === "msg" && a.to === chat);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
    const last = list[list.length - 1]?.ms ?? 0;
    try { localStorage.setItem(`sms-cohrac-seen-${chat}`, String(last)); } catch { /* nic */ }
  }, [chat, list.length, mine.length, list]);
  const names: Record<ChatKey, string> = { dm: "Matyáš", lead: "Vedení", mgr: "Manažeři" };
  return (
    <div className="lu-chat">
      <div className="lu-seg">
        {(["dm", "lead", "mgr"] as ChatKey[]).map((k) => {
          const n = chat === k ? 0 : unread(k);
          return <button key={k} className={chat === k ? "on" : ""} onClick={() => setChat(k)}>{names[k]}{n > 0 && <i>{n}</i>}</button>;
        })}
      </div>
      <div className="lu-msgs">
        {list.length === 0 && mine.length === 0 && <p className="lu-mute center">Zatím žádné zprávy.</p>}
        {list.map((m) => m.from === "sys"
          ? <div key={m.id} className="lu-sys">{m.text}</div>
          : <div key={m.id} className={`lu-msg ${m.from === "me" ? "me" : ""}`}>
            {chat !== "dm" && m.from !== "me" && <b>{m.who}</b>}
            <span>{m.text}</span><small>{m.time}</small>
          </div>)}
        {mine.map((a) => <div key={a.id} className="lu-msg me pend"><span>{a.text}</span><small>odesílá se…</small></div>)}
        <div ref={endRef} />
      </div>
      <form className="lu-input" onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; onSend(chat, text.trim()); setText(""); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={chat === "dm" ? "Napiš Matyášovi…" : `Napiš do skupiny ${names[chat]}…`} />
        <button type="submit" disabled={!text.trim()}>➤</button>
      </form>
      {chat === "lead" && <p className="lu-hint">Ve skupině Vedení můžeš rozdávat úkoly („doplň banány“, „zlevni rohlíky“) – vedoucí na směně je opravdu udělají.</p>}
    </div>
  );
}

function Tasks({ snap, pending, onDone }: { snap: CoSnap; pending: CoAction[]; onDone: (id: string, state: "Hotovo" | "Nejde", note?: string) => void }) {
  const [note, setNote] = useState<Record<string, string>>({});
  const sent = new Set(pending.filter((a) => a.type === "task").map((a) => (a as Extract<CoAction, { type: "task" }>).taskId));
  const open = snap.tasks.filter((t) => t.state === "Nový");
  const done = snap.tasks.filter((t) => t.state !== "Nový").slice(-10).reverse();
  return (
    <div className="lu-stack">
      <section className="lu-card">
        <h3>Úkoly od Matyáše</h3>
        {open.length === 0 && <p className="lu-mute">Nic nečeká 🎉 Nové úkoly ti Matyáš zadá ve hře.</p>}
        {open.map((t) => (
          <div key={t.id} className="lu-task">
            <p>{t.text}</p>
            {t.due != null && <small className={t.due < snap.day ? "lu-bad" : "lu-mute"}>termín: {t.due === snap.day ? "dnes" : t.due === snap.day + 1 ? "zítra" : t.due < snap.day ? "už po termínu" : `za ${t.due - snap.day} dny`}</small>}
            {sent.has(t.id) ? <span className="lu-chip">odesílá se…</span> : <>
              <input placeholder="Poznámka (nepovinné)" value={note[t.id] ?? ""} onChange={(e) => setNote({ ...note, [t.id]: e.target.value })} />
              <div className="lu-row">
                <button className="lu-btn" onClick={() => onDone(t.id, "Hotovo", note[t.id]?.trim() || undefined)}>✓ Hotovo</button>
                <button className="lu-btn ghost" onClick={() => onDone(t.id, "Nejde", note[t.id]?.trim() || undefined)}>Nejde to</button>
              </div>
            </>}
          </div>
        ))}
      </section>
      {done.length > 0 && <section className="lu-card">
        <h3>Hotové</h3>
        <ul className="lu-list">{done.map((t) => <li key={t.id}><span>{t.state === "Hotovo" ? "✅" : "⚠"}</span><span className="grow">{t.text}</span></li>)}</ul>
      </section>}
    </div>
  );
}

function Shifts({ snap, pending, onFill }: { snap: CoSnap; pending: CoAction[]; onFill: (h: CoHole, empId: string, as: string) => void }) {
  const [openH, setOpenH] = useState<string | null>(null);
  const sent = pending.filter((a): a is Extract<CoAction, { type: "fill" }> => a.type === "fill");
  if (!snap.holes.length) return <div className="lu-stack"><Props snap={snap} /><section className="lu-card"><h3>Směny</h3><p className="lu-mute">Na týden dopředu jsou všechny směny obsazené 👍</p></section></div>;
  return (
    <div className="lu-stack">
      <p className="lu-hint">Kde chybí lidi na příštích 7 dní. Klikni na směnu a navrhni, koho tam dát – Matyáš to jedním klikem schválí. Hra hlídá odpočinek 11 h, limity brigádníků i dovolené. Celý plán směn můžeš upravovat i v <a href="/lucie">celé hře</a>.</p>
      <Props snap={snap} />
      {snap.holes.map((h) => {
        const k = `${h.d}-${h.shiftId}`;
        const mine = sent.filter((a) => a.d === h.d && a.shiftId === h.shiftId);
        return (
          <section key={k} className="lu-card hole">
            <button className="lu-holehead" onClick={() => setOpenH(openH === k ? null : k)}>
              <div><strong>{h.dayLabel}</strong><span>{h.shift} · {h.time}</span></div>
              <small className="lu-bad">chybí {h.missing.join(", ")}</small>
            </button>
            {openH === k && (h.cands.length === 0 ? <p className="lu-mute">Nikdo volný nemůže. Zkus napsat do skupiny Brigádníci přes Matyáše.</p> : (
              <ul className="lu-list">
                {h.cands.map((c) => {
                  const going = mine.some((a) => a.empId === c.id);
                  return <li key={c.id}><span className="grow"><b>{c.name}</b><small className="sub">{c.as} · {c.note}</small></span>
                    <button className="lu-btn sm" disabled={going} onClick={() => onFill(h, c.id, c.as)}>{going ? "…" : "Navrhnout"}</button></li>;
                })}
              </ul>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function Props({ snap }: { snap: CoSnap }) {
  const list = [...(snap.proposals ?? [])].reverse().slice(0, 6);
  if (!list.length) return null;
  return (
    <section className="lu-card">
      <h3>Moje návrhy směn</h3>
      <ul className="lu-list">
        {list.map((x) => <li key={x.id}><span>{x.state === "Schváleno" ? "✅" : x.state === "Zamítnuto" ? "❌" : "⏳"}</span><span className="grow">{x.lines.slice(0, 2).join(" · ")}{x.lines.length > 2 ? " …" : ""}</span><small>{x.state === "Čeká" ? "čeká na Matyáše" : x.state.toLowerCase()}</small></li>)}
      </ul>
    </section>
  );
}

const CSS = `
*{box-sizing:border-box}body{margin:0;background:#eef3f2}
.lu{min-height:100dvh;max-width:560px;margin:0 auto;background:#f6f8f8;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#101828;display:flex;flex-direction:column}
.lu-top{display:flex;align-items:center;gap:12px;padding:14px 16px;background:linear-gradient(135deg,#0f766e,#115e59);color:#fff;position:sticky;top:0;z-index:5}
.lu-av{width:42px;height:42px;border-radius:50%;background:#fff;color:#0f766e;display:grid;place-items:center;font-weight:800;font-size:18px;flex:none}
.lu-av.big{width:76px;height:76px;font-size:34px;background:#0f766e;color:#fff;margin-bottom:8px}
.lu-who{flex:1;min-width:0;display:flex;flex-direction:column}.lu-who span{font-size:12px;opacity:.85}
.lu-clock{text-align:right;display:flex;flex-direction:column}.lu-clock strong{font-size:20px}.lu-clock span{font-size:11px;opacity:.85}
.lu-main{flex:1;padding:14px 14px 90px}
.lu-stack{display:grid;gap:12px}
.lu-card{background:#fff;border-radius:16px;padding:14px 16px;box-shadow:0 1px 2px rgba(16,24,40,.06)}
.lu-card h3{margin:0 0 10px;font-size:15px}.lu-card.warn{background:#fffaeb;color:#93370d}
.lu-card.hero{display:flex;gap:12px;align-items:center;background:linear-gradient(135deg,#ecfdf8,#fff)}
.lu-card.hero h2{margin:8px 0 4px;font-size:19px}.lu-card.hero p{margin:0;color:#475467;font-size:13px}
.lu-pts{margin-left:auto;text-align:center;font-weight:800;font-size:22px;color:#b54708;display:flex;flex-direction:column}.lu-pts small{font-size:11px;font-weight:500;color:#667085}
.lu-chip{display:inline-block;font-size:12px;font-weight:600;background:#ccfbef;color:#0f766e;border-radius:20px;padding:3px 10px}
.lu-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.lu-tile{background:#fff;border:0;border-radius:16px;padding:14px;text-align:left;font:inherit;box-shadow:0 1px 2px rgba(16,24,40,.06);display:flex;flex-direction:column;gap:2px;cursor:pointer;color:inherit}
.lu-tile b{font-size:26px;color:#0f766e}.lu-tile span{font-size:12px;color:#667085}.lu-tile.warn b{color:#d92d20}
.lu-list{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.lu-list li{display:flex;align-items:center;gap:10px;padding:8px 2px;border-bottom:1px solid #f2f4f7;font-size:14px}
.lu-list li:last-child{border-bottom:0}.lu-list small{color:#667085;font-size:12px}.lu-list .t{white-space:nowrap}
.lu-list .sub{display:block;margin-top:1px}
.grow{flex:1;min-width:0}.dot{width:8px;height:8px;border-radius:50%;background:#d0d5dd;flex:none}.dot.on{background:#17b26a}
.lu-mute{color:#98a2b3;font-size:13px}.lu-mute.center{text-align:center;margin-top:30px}.lu-bad{color:#d92d20}
.lu-hint{font-size:12px;color:#667085;margin:6px 4px}
.lu-nav{position:fixed;bottom:0;left:50%;transform:translateX(-50%);width:100%;max-width:560px;background:#fff;border-top:1px solid #eaecf0;display:flex;padding:6px 4px calc(6px + env(safe-area-inset-bottom));z-index:6}
.lu-nav button,.lu-nav a{flex:1;border:0;background:none;font:inherit;font-size:11px;color:#667085;display:flex;flex-direction:column;align-items:center;gap:2px;padding:4px;text-decoration:none;cursor:pointer}
.lu-nav .ic{font-size:20px;position:relative;line-height:1.1}.lu-nav .on{color:#0f766e;font-weight:700}
.lu-nav button{position:relative}.lu-nav i{position:absolute;top:0;left:calc(50% + 4px);background:#d92d20;color:#fff;font-style:normal;font-size:10px;font-weight:700;border-radius:10px;padding:1px 5px}
.lu-seg i{position:absolute;top:-4px;right:-12px;background:#d92d20;color:#fff;font-style:normal;font-size:10px;font-weight:700;border-radius:10px;padding:1px 5px}
.lu-seg{display:flex;background:#e4ebea;border-radius:12px;padding:3px;gap:3px;margin-bottom:10px}
.lu-seg button{flex:1;border:0;background:none;border-radius:9px;padding:8px;font:inherit;font-size:13px;font-weight:600;color:#475467;position:relative;cursor:pointer}
.lu-seg button.on{background:#fff;color:#0f766e;box-shadow:0 1px 2px rgba(16,24,40,.1)}.lu-seg i{top:2px;right:6px}
.lu-chat{display:flex;flex-direction:column;height:calc(100dvh - 160px)}
.lu-msgs{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:6px;padding:4px 2px}
.lu-msg{align-self:flex-start;max-width:82%;background:#fff;border-radius:14px 14px 14px 4px;padding:7px 11px;font-size:14px;box-shadow:0 1px 1px rgba(16,24,40,.06);display:flex;flex-direction:column;white-space:pre-wrap}
.lu-msg b{font-size:12px;color:#0f766e}.lu-msg small{font-size:10px;color:#98a2b3;align-self:flex-end;margin-top:2px}
.lu-msg.me{align-self:flex-end;background:#d1fadf;border-radius:14px 14px 4px 14px}.lu-msg.pend{opacity:.6}
.lu-sys{align-self:center;font-size:11px;color:#667085;background:#e4ebea;border-radius:10px;padding:3px 10px}
.lu-input{display:flex;gap:8px;padding-top:8px}
.lu-input input{flex:1;border:1px solid #d0d5dd;border-radius:22px;padding:11px 16px;font:inherit;font-size:15px;background:#fff}
.lu-input button{width:46px;border:0;border-radius:50%;background:#0f766e;color:#fff;font-size:18px;cursor:pointer}.lu-input button:disabled{opacity:.4}
.lu-task{border:1px solid #eaecf0;border-radius:12px;padding:12px;margin-top:8px;display:grid;gap:8px}
.lu-task p{margin:0;font-size:15px}.lu-task input{border:1px solid #d0d5dd;border-radius:10px;padding:9px 11px;font:inherit}
.lu-row{display:flex;gap:8px}
.lu-btn{flex:1;background:#0f766e;color:#fff;border:0;border-radius:10px;padding:10px 14px;font:inherit;font-weight:600;cursor:pointer}
.lu-btn.ghost{background:#fff;color:#b42318;border:1px solid #fda29b}.lu-btn.sm{flex:none;padding:7px 12px;font-size:13px}.lu-btn:disabled{opacity:.5}
.lu-card.hole{padding:0;overflow:hidden}.lu-card.hole .lu-list,.lu-card.hole .lu-mute{padding:0 16px 12px}
.lu-holehead{width:100%;border:0;background:none;font:inherit;text-align:left;padding:13px 16px;display:flex;justify-content:space-between;align-items:center;gap:10px;cursor:pointer;color:inherit}
.lu-holehead div{display:flex;flex-direction:column}.lu-holehead span{font-size:12px;color:#667085}.lu-holehead small{font-size:12px;text-align:right}
.lu-err{background:#fef3f2;color:#b42318;padding:9px 16px;font-size:13px}
.lu-center{min-height:80dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;gap:6px}
.lu-gate h2{margin:6px 0}.lu-gate p{max-width:340px;color:#475467;margin:4px 0}
.lu-logo{font-weight:800;font-size:13px;letter-spacing:2px;color:#0f766e;text-transform:uppercase}
.lu-spin{width:28px;height:28px;border:3px solid #ccfbef;border-top-color:#0f766e;border-radius:50%;animation:lus 1s linear infinite;margin-bottom:10px}
@keyframes lus{to{transform:rotate(360deg)}}
.lu-dots{display:flex;gap:12px;margin:16px 0}.lu-dots span{width:14px;height:14px;border-radius:50%;border:2px solid #0f766e}.lu-dots span.on{background:#0f766e}
.lu-pad{display:grid;grid-template-columns:repeat(3,72px);gap:12px}
.lu-pad button{height:64px;border-radius:50%;border:0;background:#fff;font:inherit;font-size:22px;font-weight:600;box-shadow:0 1px 3px rgba(16,24,40,.1);cursor:pointer}
.lu-pad button.ok{background:#0f766e;color:#fff;font-size:16px}
.lu-brand,.lu-me,.lu-cap,.lu-head,.lu-crumb,.lu-live{display:none}
/* ---------- PC: stejné rozložení jako hra (tmavé menu vlevo, nahoře lišta, široký obsah) ---------- */
@media (min-width:900px){
  body{background:#f4f6f8}
  .lu{max-width:none;display:grid;grid-template-columns:255px 1fr;grid-template-rows:auto 1fr;grid-template-areas:"nav top" "nav main";background:#f4f6f8;min-height:100vh}
  .lu-top{grid-area:top;background:#fff;color:#101828;border-bottom:1px solid #eaecf0;padding:16px 30px;position:sticky;top:0}
  .lu-top .lu-av,.lu-top .lu-who{display:none}
  .lu-crumb{display:block;flex:1;font-size:13px;font-weight:600;letter-spacing:.06em;color:#475467}.lu-crumb span{color:#98a2b3;margin:0 6px}
  .lu-live{display:inline-block;font-size:12px;font-weight:700;letter-spacing:.04em;color:#067647;background:#ecfdf3;border-radius:20px;padding:6px 12px}
  .lu-clock{flex-direction:row;gap:8px;align-items:baseline;margin-left:16px}.lu-clock strong{font-size:16px}.lu-clock span{font-size:13px;color:#475467;opacity:1;order:-1}
  .lu-main{grid-area:main;padding:26px 30px 40px;max-width:1240px;width:100%}
  .lu-head{display:block;margin-bottom:18px}.lu-head small{font-size:12px;font-weight:700;letter-spacing:.08em;color:#0f766e}
  .lu-head h1{margin:4px 0 0;font-size:34px;letter-spacing:-.02em}
  .lu-nav{grid-area:nav;position:sticky;top:0;left:auto;transform:none;height:100vh;width:255px;max-width:none;flex-direction:column;justify-content:flex-start;gap:4px;padding:24px 16px;border:0;
    background:linear-gradient(180deg,#111a2b 0%,#0c121d 100%);border-right:1px solid rgb(255 255 255 / 4%)}
  .lu-brand{display:flex;align-items:center;gap:12px;color:#fff;margin:0 6px 18px}
  .lu-brand .mk{width:42px;height:42px;border-radius:12px;background:linear-gradient(135deg,#0f766e,#1e3a8a);display:grid;place-items:center;font-weight:800}
  .lu-brand b{display:block;font-size:14px;letter-spacing:.08em}.lu-brand small{font-size:11px;letter-spacing:.18em;color:#98a2b3}
  .lu-me{display:flex;gap:10px;align-items:center;border:1px solid rgb(255 255 255 / 8%);background:rgb(255 255 255 / 4%);border-radius:12px;padding:12px;margin-bottom:18px;color:#fff}
  .lu-me small{display:block;font-size:10px;letter-spacing:.08em;color:#98a2b3}.lu-me b{display:block;font-size:14px}.lu-me span:not(.lu-av){font-size:12px;color:#98a2b3}
  .lu-av.sm{width:36px;height:36px;font-size:15px;background:#0f766e;color:#fff}
  .lu-cap{display:block;font-size:11px;font-weight:700;letter-spacing:.1em;color:#6b778a;margin:0 10px 6px}
  .lu-nav button,.lu-nav a{flex:none;flex-direction:row;justify-content:flex-start;gap:14px;font-size:15px;color:#cbd2dc;padding:11px 14px;border-radius:10px;width:100%;text-align:left}
  .lu-nav button:hover,.lu-nav a:hover{background:rgb(255 255 255 / 6%)}
  .lu-nav .on{background:rgb(15 118 110 / 35%);color:#fff;font-weight:600}
  .lu-nav .ic{font-size:17px;width:20px;text-align:center}
  .lu-nav i{position:static;margin-left:auto;background:#0f766e;font-size:11px;padding:2px 8px}
  .lu-nav a.full{margin-top:auto}
  .lu-nav a.zebra{border-top:1px solid rgb(255 255 255 / 8%);border-radius:0;padding-top:16px}
  .lu-stack{grid-template-columns:1fr 1fr;gap:16px;align-items:start}
  .lu-stack>.hero,.lu-stack>.lu-grid,.lu-stack>.warn,.lu-stack>.lu-hint,.lu-stack>.hole{grid-column:1/-1}
  .lu-grid{grid-template-columns:repeat(4,1fr);gap:16px}
  .lu-card{border:1px solid #eaecf0;padding:18px 20px}
  .lu-tile{border:1px solid #eaecf0;padding:18px}
  .lu-chat{height:calc(100vh - 210px);max-width:900px;background:#fff;border:1px solid #eaecf0;border-radius:16px;padding:14px}
  .lu-msgs{background:#f6f8f8;border-radius:12px;padding:12px}
  .lu-msg{max-width:65%}
  .lu-center{min-height:100vh;grid-column:1/-1}
}
`;
