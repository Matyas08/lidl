"use client";
/* /lucie/hra – celá hra očima zástupkyně (stejné menu a stránky jako má manažer).
 * Nic se tu neukládá a simulace neběží; změny ve směnách jdou manažerovi ke schválení (viz CO_MODE v ../../page.tsx). */
import { useEffect, useState } from "react";
import Home from "../../page";
import { STORES, keyFor } from "../../stores";
import { CO_SNAP_KEY } from "../../cohrac";
import type { CoSnap } from "../../cohrac";
import { coReadKey, CO_AUTH_KEY } from "../sync";

export default function LucieGame() {
  const [state, setState] = useState<"load" | "ok" | "no">("load");
  useEffect(() => {
    // Lucie je natrvalo na ČB – Kohinoor (Vltava jen ručně ?prodejna=vltava).
    const q = new URLSearchParams(window.location.search).get("prodejna");
    if (q !== "kohinoor" && q !== "vltava") { window.location.replace("/lucie/hra?prodejna=kohinoor"); return; }
    const store = q === "vltava" ? STORES.vltava : STORES.kohinoor;
    void coReadKey(keyFor(CO_SNAP_KEY, store)).then((v) => {
      const s = v as CoSnap | null;
      let auth = ""; try { auth = localStorage.getItem(CO_AUTH_KEY) ?? ""; } catch { /* nic */ }
      setState(s && s.on && (!s.pin || s.pin === auth) ? "ok" : "no");
    });
  }, []);
  useEffect(() => { if (state === "no") window.location.replace("/lucie?prodejna=kohinoor"); }, [state]);
  if (state !== "ok") return <div style={{ padding: 40, fontFamily: "system-ui", color: "#667085" }}>Načítám prodejnu…</div>;
  return <Home />;
}