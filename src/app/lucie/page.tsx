"use client";
/* /lucie – celá hra očima zástupkyně (stejné menu a stránky jako má manažer).
 * Simulace tu neběží a nic se rovnou neukládá: co změní, pošle manažerovi ke schválení (CO_MODE v ../page.tsx).
 * Zprávy, úkoly a rychlé doplnění směn jsou v /lucie/app. */
import { useEffect, useState } from "react";
import Home from "../page";
import { STORES, keyFor } from "../stores";
import { CO_SNAP_KEY } from "../cohrac";
import type { CoSnap } from "../cohrac";
import { coReadKey, CO_AUTH_KEY } from "./sync";

export default function LucieGame() {
  const [snap, setSnap] = useState<CoSnap | null | "load">("load");
  const [auth, setAuth] = useState("");
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    try { setAuth(localStorage.getItem(CO_AUTH_KEY) ?? ""); } catch { /* nic */ }
    // Která prodejna: ta, kde má manažer spoluhráče zapnutého (když jsou obě, novější).
    const q = new URLSearchParams(window.location.search).get("prodejna");
    void Promise.all([coReadKey(keyFor(CO_SNAP_KEY, STORES.kohinoor)), coReadKey(keyFor(CO_SNAP_KEY, STORES.vltava))]).then(([k, v]) => {
      const ks = k as CoSnap | null, vs = v as CoSnap | null;
      const pickK = q ? q === "kohinoor" : !!ks?.on && (!vs?.on || (ks.at ?? 0) >= (vs.at ?? 0));
      if (pickK && q !== "kohinoor") { window.location.replace("/lucie?prodejna=kohinoor"); return; }
      setSnap((pickK ? ks : vs) ?? null);
    });
  }, []);
  if (snap === "load") return <Box><p>Načítám prodejnu…</p></Box>;
  if (!snap || !snap.on) return <Box><h2>Zatím zavřeno 🔒</h2><p>Matyáš ještě nezapnul hraní za zástupkyni (ve hře: Lidé → Spoluhráč).</p></Box>;
  if (snap.pin && auth !== snap.pin) {
    const ok = () => { if (pin === snap.pin) { try { localStorage.setItem(CO_AUTH_KEY, pin); } catch { /* nic */ } setAuth(pin); } else { setErr("Špatný PIN"); setPin(""); } };
    return (
      <Box>
        <div className="av">{snap.me.first.charAt(0)}</div>
        <h2>Ahoj, {snap.me.first} 👋</h2>
        <p>{snap.store} · zadej PIN od Matyáše</p>
        <form onSubmit={(e) => { e.preventDefault(); ok(); }}>
          <input autoFocus inputMode="numeric" type="password" value={pin} onChange={(e) => { setErr(""); setPin(e.target.value.replace(/\D/g, "").slice(0, 6)); }} placeholder="PIN" />
          <button type="submit">Přihlásit</button>
        </form>
        {err && <p className="bad">{err}</p>}
      </Box>
    );
  }
  return <Home />;
}

function Box({ children }: { children: React.ReactNode }) {
  return (
    <div className="lg">
      <style>{`
        .lg{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;font-family:Inter,system-ui,sans-serif;
          background:linear-gradient(180deg,#111a2b,#0c121d);color:#fff;text-align:center;padding:24px}
        .lg p{color:#98a2b3;margin:0}.lg h2{margin:6px 0}.lg .bad{color:#fda29b}
        .lg .av{width:76px;height:76px;border-radius:50%;background:#0f766e;display:grid;place-items:center;font-size:34px;font-weight:800}
        .lg form{display:flex;gap:8px;margin-top:14px}
        .lg input{width:160px;border:1px solid #334155;background:#0f172a;color:#fff;border-radius:10px;padding:11px 14px;font:inherit;font-size:18px;letter-spacing:6px;text-align:center}
        .lg button{border:0;border-radius:10px;background:#14b8a6;color:#042f2e;font:inherit;font-weight:700;padding:0 18px;cursor:pointer}
      `}</style>
      {children}
    </div>
  );
}
