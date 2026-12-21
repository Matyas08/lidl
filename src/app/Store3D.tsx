"use client";

// Realistický 3D pohled na prodejnu (WebGL přes three.js): světla, stíny, odrazy, regály se skutečným zbožím,
// chladicí vitríny se sklem, pokladny s pásy, zákazníci a fronty. Data a rozložení posílá StoreMap.tsx.
// Stavěcí režim zůstává v jednodušším pohledu (StoreMap), tady se jen prohlíží a kliká.

import { memo, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import * as BGU from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { osaPlaces } from "./osy";
import type { OsaAxis, OsaProduct, OsyState } from "./osy";
import type { StoreLayout, MapState, MapProduct, MapEquip, MapFixture, MapRoom, FixKind, RoomKind } from "./StoreMap";

export type Q3D = "high" | "low" | "min";
export type Sel3D = { type: "room" | "fixture" | "dirt"; id: string } | null;
export type Mark3D = { tone: "red" | "amber" | "blue" | "green"; text: string };

type Props = {
  layout: StoreLayout; state: MapState; products: MapProduct[]; equipment: MapEquip[];
  day: number; hour: number;
  productsOf: (f: MapFixture) => MapProduct[];
  markerInfo: (f: MapFixture) => Mark3D | null;
  sel: Sel3D; onPick: (s: Sel3D) => void;
  rot: number; tilt: number; zoom: number; pan: { x: number; y: number };
  setRot: (fn: (v: number) => number) => void; setTilt: (fn: (v: number) => number) => void;
  setZoom: (fn: (v: number) => number) => void; setPan: (fn: (v: { x: number; y: number }) => { x: number; y: number }) => void;
  walkPoints: { x: number; y: number }[]; shoppers: number; openTills: number; queueTotal: number;
  onFail: () => void;
  quality: Q3D; // high = stíny, odrazy; low = bez stínů, jednodušší materiály; min = úsporná pro slabé PC
  pinKey: string; // změna značek nad vybavením (aby se komponenta nepřekreslovala každou sekundu)
  osy?: OsyState; // akční osy (co je nové a co stará akce)
  onSlow: () => void; // vysoká kvalita se nestíhá – přepnout na rychlou
};

/* ---------- Pomocné ---------- */

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const hashStr = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; };
const rnd01 = (s: string) => (hashStr(s) % 10000) / 10000;
const PIN: Record<Mark3D["tone"], string> = { red: "#d92d20", amber: "#dc8a07", blue: "#2463eb", green: "#16a34a" };

// Výška vybavení v metrech (1 políčko mřížky ≈ 1 m).
const HEIGHT: Record<FixKind, number> = {
  regal: 2.0, mopro: 2.1, maso: 1.05, oz: 1.0, akce: 1.2, mrazak: 0.9, pec: 1.9, pecivo: 1.8, kasa: 0.95, sco: 1.35, vykup: 1.95,
  dvere: 2.5, vozik: 1.0, pucka: 1.0, mop: 1.25, paleta: 1.3, skladregal: 3.0, chladbox: 2.7, mriz: 2.6, kamion: 3.4, stul: 0.75,
  skrinky: 1.9, trezor: 1.0, tiskarna: 1.1, lis: 2.2,
};
const WALL_H = 3.0;

// Barvy obalů podle kategorie (z nich se losuje podle zboží, aby každé mělo svou barvu).
const PACK: Record<string, string[]> = {
  "MOPRO": ["#f5f7fa", "#2f6fd6", "#f2c94c", "#e8e1d0", "#d64545", "#7fb3e6", "#ffffff"],
  "TIKO": ["#cfe8f7", "#2b6cb0", "#f5f7fa", "#86c5e8", "#e53e3e"],
  "MASO": ["#c0392b", "#e57373", "#d98880", "#a93226", "#f1c6b9"],
  "Ovoce a zelenina": ["#d62828", "#f77f00", "#fcbf49", "#6a994e", "#a7c957", "#8e44ad"],
  "Pečivo": ["#c8894b", "#a86b32", "#d9a066", "#8b5a2b", "#e3b778"],
  "Trvanlivé a koření": ["#b5651d", "#f2c94c", "#d64545", "#5d8a3a", "#e8d5a9", "#2f6fd6"],
  "Sladké a slané": ["#6b2fa0", "#d64545", "#f2c94c", "#8b4513", "#e67e22", "#1f7a4d"],
  "Nápoje": ["#2e8b57", "#1e6fb8", "#e67e22", "#c0392b", "#9fd3e6", "#f1c40f"],
  "Drogerie": ["#ff8fb1", "#4aa3df", "#ffffff", "#7bc96f", "#9b59b6", "#f39c12"],
  "Akční zboží": ["#e74c3c", "#3498db", "#f1c40f", "#2ecc71", "#9b59b6", "#e67e22", "#34495e"],
};
const packColor = (p: MapProduct) => { const l = PACK[p.category] ?? PACK["Akční zboží"]; return l[hashStr(p.id) % l.length]; };

/* ---------- Textury kreslené do plátna (nic se nestahuje) ---------- */

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d") as CanvasRenderingContext2D;
  draw(g);
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; }
  (t as unknown as { colorSpace: string }).colorSpace = "srgb";
  return t;
}
const noise = (g: CanvasRenderingContext2D, w: number, h: number, n: number, a: number) => {
  for (let i = 0; i < n; i++) {
    const v = Math.floor(Math.random() * 255);
    g.fillStyle = `rgba(${v},${v},${v},${a})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
};
// Podlaha: velkoformátová dlažba, beton, dřevo, asfalt, tráva – každá místnost má svou. Jedno opakování = 4 m.
type FloorKind = RoomKind | "ground" | "grass" | "slab";
const FLOOR_M = 4;
function floorTex(kind: FloorKind): THREE.CanvasTexture {
  return canvasTex(512, 512, (g) => {
    const base: Record<string, string> = { plocha: "#dedbd3", vestibul: "#b9bec4", sklad: "#aaa8a2", pucko: "#a3a19a", rampa: "#85878a", pekarna: "#d9c7ab", tomra: "#b6c2c9", zazemi: "#c4cfbf", kancelar: "#b18a5c", ground: "#5a5d61", grass: "#5f7d45", slab: "#9b9d9e" };
    g.fillStyle = base[kind] ?? "#ddd";
    g.fillRect(0, 0, 512, 512);
    const tiles = kind === "plocha" || kind === "vestibul" || kind === "pekarna" || kind === "tomra" || kind === "zazemi";
    if (tiles) {
      // dlaždice se jemně liší odstínem, mezi nimi je tenká spára
      const n = kind === "plocha" || kind === "vestibul" ? 5 : 10, s = 512 / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const v = rnd01(`${kind}${i}-${j}`);
        g.fillStyle = v < 0.5 ? `rgba(255,255,255,${0.16 * (0.5 - v)})` : `rgba(60,50,40,${0.16 * (v - 0.5)})`;
        g.fillRect(i * s, j * s, s, s);
      }
      noise(g, 512, 512, 2600, 0.035);
      g.strokeStyle = "rgba(70,66,60,.30)"; g.lineWidth = 2;
      for (let i = 0; i <= n; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, 512); g.moveTo(0, i * s); g.lineTo(512, i * s); g.stroke(); }
    } else if (kind === "kancelar") {
      for (let y = 0; y < 16; y++) {
        const off = rnd01(`prkno${y}`) * 512;
        for (let k = 0; k < 2; k++) { const v = rnd01(`p${y}${k}`); g.fillStyle = `rgba(${v < 0.5 ? "255,230,190" : "60,30,10"},${0.05 + v * 0.12})`; g.fillRect((off + k * 256) % 512, y * 32, 256, 32); }
        g.strokeStyle = "rgba(60,35,15,.35)"; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(0, y * 32); g.lineTo(512, y * 32); g.moveTo(off % 512, y * 32); g.lineTo(off % 512, y * 32 + 32); g.stroke();
      }
    } else {
      // beton, asfalt, tráva: velké nepravidelné skvrny a jemné zrno
      for (let i = 0; i < 46; i++) {
        const x = rnd01(`${kind}x${i}`) * 512, y = rnd01(`${kind}y${i}`) * 512, rr = 30 + rnd01(`${kind}r${i}`) * 70;
        [-512, 0, 512].forEach((ox) => [-512, 0, 512].forEach((oy) => {
          const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rr);
          const c = i % 2 ? "255,255,255" : "0,0,0";
          gr.addColorStop(0, `rgba(${c},${kind === "grass" ? 0.03 : 0.07})`); gr.addColorStop(1, `rgba(${c},0)`);
          g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
        }));
      }
      noise(g, 512, 512, 9000, kind === "grass" ? 0.06 : 0.07);
      if (kind === "sklad" || kind === "pucko" || kind === "slab") { g.strokeStyle = "rgba(50,50,50,.28)"; g.lineWidth = 2; g.strokeRect(0, 0, 512, 512); }
    }
  });
}
// Textury se kreslí jen jednou a sdílí se mezi přestavbami scény (kreslení do plátna je pomalé).
const TEX_CACHE = new Map<string, THREE.CanvasTexture>();
const cachedTex = (key: string, make: () => THREE.CanvasTexture) => {
  let t = TEX_CACHE.get(key);
  if (!t) { t = make(); TEX_CACHE.set(key, t); }
  return t;
};
function signTex(lines: string[], bg = "#1f3f8f", fg = "#ffffff"): THREE.CanvasTexture {
  return canvasTex(512, 128, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
    g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(0, 118, 512, 10);
    g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle";
    if (lines.length === 1) { g.font = "bold 52px Arial, sans-serif"; g.fillText(lines[0], 256, 66, 490); }
    else { g.font = "bold 40px Arial, sans-serif"; g.fillText(lines[0], 256, 42, 490); g.font = "28px Arial, sans-serif"; g.fillText(lines[1], 256, 92, 490); }
  }, false);
}

// Měkký stín pod vybavením (tmavá skvrna s rozmazaným okrajem) – drží věci „na zemi“ i bez počítaných stínů.
const shadowTex = () => canvasTex(128, 128, (g) => {
  const im = g.createImageData(128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const dx = Math.max(0, Math.abs(x - 63.5) / 63.5 - 0.62) / 0.38, dy = Math.max(0, Math.abs(y - 63.5) / 63.5 - 0.62) / 0.38;
    const k = clamp(1 - Math.hypot(dx, dy), 0, 1);
    im.data[(y * 128 + x) * 4 + 3] = 150 * k * k * (3 - 2 * k);
  }
  g.putImageData(im, 0, 0);
}, false);
// Kruhová záře (světlo lampy na asfaltu).
const poolTex = () => canvasTex(128, 128, (g) => {
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(255,255,255,.9)"); gr.addColorStop(0.45, "rgba(255,255,255,.28)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
}, false);
// Sníh: nepravidelné bílé závěje.
const snowTex = () => canvasTex(256, 128, (g) => {
  for (let i = 0; i < 90; i++) {
    const x = 34 + rnd01(`sx${i}`) * 188, y = 30 + rnd01(`sy${i}`) * 68, rr = 10 + rnd01(`sr${i}`) * 18;
    const gr = g.createRadialGradient(x, y, 0, x, y, rr);
    gr.addColorStop(0, "rgba(255,255,255,.75)"); gr.addColorStop(0.6, "rgba(255,255,255,.4)"); gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
  }
}, false);
// Rozmazaný odraz zářivky v naleštěné podlaze.
const streakTex = () => canvasTex(64, 256, (g) => {
  const im = g.createImageData(64, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 64; x++) {
    const a = Math.exp(-(((x - 31.5) / 11) ** 2)), e = clamp(Math.min(y, 255 - y) / 40, 0, 1);
    const i = (y * 64 + x) * 4;
    im.data[i] = im.data[i + 1] = im.data[i + 2] = 255; im.data[i + 3] = 120 * a * e;
  }
  g.putImageData(im, 0, 0);
}, false);
// Jemné ztmavení kusu odshora dolů – bez něj vypadá všechno jako barevné kostky.
const gradTex = () => canvasTex(8, 64, (g) => {
  const gr = g.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, "#ffffff"); gr.addColorStop(0.55, "#f2f2f2"); gr.addColorStop(1, "#c4c4c4");
  g.fillStyle = gr; g.fillRect(0, 0, 8, 64);
}, false);
// Obal zboží: tmavší hrany a pruh (barvu dodá každý kus sám).
const packTex = () => canvasTex(64, 64, (g) => {
  g.fillStyle = "#fff"; g.fillRect(0, 0, 64, 64);
  g.fillStyle = "rgba(0,0,0,.10)"; g.fillRect(0, 44, 64, 14);
  g.strokeStyle = "rgba(0,0,0,.42)"; g.lineWidth = 5; g.strokeRect(0, 0, 64, 64);
}, false);
const cartonTex = () => canvasTex(64, 64, (g) => {
  g.fillStyle = "#fff"; g.fillRect(0, 0, 64, 64);
  g.fillStyle = "rgba(255,240,205,.9)"; g.fillRect(27, 0, 10, 64);
  g.fillStyle = "rgba(70,40,10,.5)"; g.fillRect(6, 44, 15, 9); g.fillRect(43, 47, 14, 2); g.fillRect(43, 51, 10, 2);
  g.strokeStyle = "rgba(60,35,10,.5)"; g.lineWidth = 3; g.strokeRect(0, 0, 64, 64);
}, false);
const woodTex = () => canvasTex(128, 128, (g) => {
  g.fillStyle = "#fff"; g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y++) { g.fillStyle = `rgba(70,35,10,${0.05 + rnd01(`w${y}`) * 0.2})`; g.fillRect(0, y, 128, 1); }
  g.fillStyle = "rgba(40,20,5,.45)"; for (let y = 0; y < 128; y += 32) g.fillRect(0, y, 128, 2);
}, false);

/* ---------- Stavba scény ---------- */

type Phase = "night" | "dusk" | "day";
const phaseOf = (h: number): Phase => (h < 6 || h >= 21 ? "night" : h < 8 || h >= 18 ? "dusk" : "day");

type Built = {
  root: THREE.Group;
  walls: { mesh: THREE.Mesh; nx: number; nz: number; cx: number; cz: number }[];
  pickables: THREE.Object3D[];
  anchors: { id: string; pos: THREE.Vector3 }[];
  disposables: { dispose: () => void }[];
  tillSpots: { x: number; z: number; dirX: number; dirZ: number; cashX: number; cashZ: number; face: number }[];
  bounds: { W: number; D: number };
};

function buildScene(p: Props, maxAniso: number): Built {
  const { layout, day, hour } = p;
  const root = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const pickables: THREE.Object3D[] = [];
  const anchors: { id: string; pos: THREE.Vector3 }[] = [];
  const walls: Built["walls"] = [];
  const tillSpots: Built["tillSpots"] = [];
  const W = Math.max(40, ...layout.rooms.map((r) => r.x + r.w), ...layout.fixtures.map((f) => f.x + f.w)) + 1;
  const D = Math.max(30, ...layout.rooms.map((r) => r.y + r.d), ...layout.fixtures.map((f) => f.y + f.d)) + 1;

  // Materiály se sdílí podle klíče (méně paměti a rychlejší vykreslení).
  const mats = new Map<string, THREE.Material>();
  const mat = (key: string, make: () => THREE.Material) => {
    let m = mats.get(key);
    if (!m) { m = make(); mats.set(key, m); disposables.push(m); }
    return m;
  };
  // Levnější materiály (bez odrazů) na střední a úsporné kvalitě – výrazně méně práce pro grafiku.
  const cheap = p.quality !== "high";
  type MP = { color?: string; map?: THREE.Texture; roughness?: number; metalness?: number; transparent?: boolean; opacity?: number; depthWrite?: boolean; emissive?: string; emissiveIntensity?: number; emissiveMap?: THREE.Texture; side?: number; wireframe?: boolean };
  const M = (prm: MP): THREE.Material => {
    if (!cheap) return new THREE.MeshStandardMaterial(prm as never);
    const { roughness: _r, metalness: _m, ...rest } = prm;
    void _r; void _m;
    return new THREE.MeshLambertMaterial(rest as never);
  };
  const shared = (key: string, make: () => THREE.CanvasTexture) => { const t = cachedTex(key, make); t.anisotropy = maxAniso; return t; };
  const std = (color: string, rough = 0.6, metal = 0) =>
    mat(`s-${color}-${rough}-${metal}`, () => M({ color, roughness: rough, metalness: metal, map: shared("grad", gradTex) }));
  const wood = (color: string) => mat(`wood-${color}`, () => M({ color, roughness: 0.75, map: shared("wood", woodTex) }));
  // Venku je v noci tma, uvnitř se svítí: venkovní materiály se podle denní doby ztmaví.
  const phase = phaseOf(hour);
  const extTint = new THREE.Color(phase === "night" ? "#767c8c" : phase === "dusk" ? "#b7aba6" : "#ffffff");
  const ext = (color: string, rough = 0.85, metal = 0) => mat(`ext-${color}-${rough}`, () => M({ color: `#${new THREE.Color(color).multiply(extTint).getHexString()}`, roughness: rough, metalness: metal, map: shared("grad", gradTex) }));
  const decal = (key: string, make: () => THREE.CanvasTexture, color: string, opacity: number, add = false) => mat(`decal-${key}-${color}-${opacity}`, () => new THREE.MeshBasicMaterial({ map: shared(key, make), color, transparent: true, opacity, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false }));
  const glass = () => mat("glass", () => M({ color: "#dff1ff", roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.18, depthWrite: false }));
  const steel = () => std("#c9ced4", 0.28, 0.85);
  const darkSteel = () => std("#3b4148", 0.4, 0.7);
  const glow = (color: string, intensity = 1.4) => mat(`glow-${color}-${intensity}`, () => M({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.4 }));
  const geo = <T extends THREE.BufferGeometry>(g: T): T => { disposables.push(g); return g; };
  const boxG = new Map<string, THREE.BoxGeometry>();
  const bx = (w: number, h: number, d: number) => {
    const k = `${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`;
    let g = boxG.get(k);
    if (!g) { g = geo(new THREE.BoxGeometry(w, h, d)); boxG.set(k, g); }
    return g;
  };
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, shadow = true) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = shadow; o.receiveShadow = true;
    o.userData.static = true; // statické díly se nakonec slijí do pár velkých (rychlejší vykreslení)
    return o;
  };
  // Kvádr postavený na zemi (y = spodní hrana).
  const block = (parent: THREE.Object3D, w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0, shadow = true) => {
    const o = mesh(bx(w, h, d), m, x, y + h / 2, z, shadow);
    parent.add(o);
    return o;
  };
  // Zboží a drobnosti jako instance: celý obchod se vykreslí pár desítkami kreslicích operací.
  type Item = { x: number; y: number; z: number; w: number; h: number; d: number; color: string; rotY?: number; rotX?: number };
  type Look = "pack" | "carton" | "plain" | "lit";
  const batches = new Map<string, { g: THREE.BufferGeometry; look: Look; rough: number; parts: { parent: THREE.Object3D; items: Item[] }[] }>();
  const addItems = (parent: THREE.Object3D, items: Item[], g: THREE.BufferGeometry, rough = 0.55, look: Look = "plain") => {
    if (!items.length) return;
    const k = `${g.uuid}|${look}|${rough}`;
    let b = batches.get(k);
    if (!b) { b = { g, look, rough, parts: [] }; batches.set(k, b); }
    b.parts.push({ parent, items });
  };
  const flushItems = () => {
    root.updateMatrixWorld(true);
    const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color(), eu = new THREE.Euler(0, 0, 0, "YXZ");
    batches.forEach((b, key) => {
      const map = b.look === "pack" || b.look === "lit" ? shared("pack", packTex) : b.look === "carton" ? shared("carton", cartonTex) : undefined;
      const m = mat(`inst-${key}`, () => (b.look === "lit" ? new THREE.MeshBasicMaterial({ color: "#f4f8ff", map }) : M({ color: "#ffffff", roughness: b.rough, metalness: 0.02, ...(map ? { map } : {}) })));
      const im = new THREE.InstancedMesh(b.g, m, b.parts.reduce((n, x) => n + x.items.length, 0));
      let i = 0;
      b.parts.forEach(({ parent, items }) => items.forEach((it) => {
        pos.set(it.x, it.y + it.h / 2, it.z);
        q.setFromEuler(eu.set(it.rotX ?? 0, it.rotY ?? 0, 0));
        sc.set(it.w, it.h, it.d);
        mx.compose(pos, q, sc).premultiply(parent.matrixWorld);
        im.setMatrixAt(i, mx);
        col.set(it.color).offsetHSL(0, 0, (rnd01(`${it.x}-${it.z}-${it.y}`) - 0.5) * 0.07);
        im.setColorAt(i++, col);
      }));
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = b.look !== "lit"; im.receiveShadow = true; im.frustumCulled = false;
      disposables.push(im);
      root.add(im);
    });
  };
  const unitBox = geo(new THREE.BoxGeometry(1, 1, 1));
  const unitCyl = geo(new THREE.CylinderGeometry(0.5, 0.5, 1, p.quality === "min" ? 7 : 10));
  const unitSph = geo(new THREE.SphereGeometry(0.5, p.quality === "high" ? 10 : p.quality === "low" ? 8 : 6, p.quality === "high" ? 7 : p.quality === "low" ? 5 : 4));
  // Nákupní vozík z drátů a trubek (madlo červené).
  function cartAt(parent: THREE.Object3D, x: number, z: number) {
    const c = "#aeb6be", it: Item[] = [];
    [0.5, 0.62, 0.76, 0.92].forEach((y, i) => { const k = 0.82 + i * 0.06; [-1, 1].forEach((s) => { it.push({ x, y, z: z + s * 0.25 * k, w: 0.8 * k, h: 0.022, d: 0.02, color: c }, { x: x + s * 0.4 * k, y, z, w: 0.02, h: 0.022, d: 0.5 * k, color: c }); }); });
    for (let i = -3; i <= 3; i++) [-1, 1].forEach((s) => it.push({ x: x + i * 0.12, y: 0.5, z: z + s * 0.235, w: 0.015, h: 0.44, d: 0.015, color: c }));
    it.push({ x, y: 0.49, z, w: 0.66, h: 0.015, d: 0.42, color: "#8e979f" }, { x: x - 0.46, y: 0.98, z, w: 0.04, h: 0.04, d: 0.54, color: "#c92a2a" });
    [-1, 1].forEach((a) => [-1, 1].forEach((b) => it.push({ x: x + a * 0.3, y: 0, z: z + b * 0.2, w: 0.1, h: 0.1, d: 0.04, color: "#1b1d20" }, { x: x + a * 0.3, y: 0.08, z: z + b * 0.2, w: 0.025, h: 0.42, d: 0.025, color: c })));
    addItems(parent, it, unitBox, 0.35);
  }
  const unitPlane = geo(new THREE.PlaneGeometry(1, 1));
  // Obrázek položený na zemi (stín, světlo, odraz).
  const flat = (parent: THREE.Object3D, m: THREE.Material, x: number, z: number, w: number, d: number, y: number, order = 1) => {
    const o = mesh(unitPlane, m, x, y, z, false);
    o.rotation.x = -Math.PI / 2; o.scale.set(w, d, 1);
    o.receiveShadow = false; o.userData.order = order;
    parent.add(o);
    return o;
  };
  const tex = (t: THREE.Texture) => { disposables.push(t); t.anisotropy = maxAniso; return t; };

  /* --- okolí: tráva, asfalt, parkoviště s auty, chodník, stromy a lampy --- */
  const night = phase === "night";
  const extPlane = (kind: FloorKind, x0: number, z0: number, x1: number, z1: number, y: number) => {
    const t = tex(cachedTex(`floor-${kind}`, () => floorTex(kind)).clone());
    t.repeat.set((x1 - x0) / FLOOR_M, (z1 - z0) / FLOOR_M);
    const m = M({ map: t, color: `#${extTint.getHexString()}`, roughness: 0.95 });
    disposables.push(m);
    const o = mesh(geo(new THREE.PlaneGeometry(x1 - x0, z1 - z0)), m, (x0 + x1) / 2, y, (z0 + z1) / 2, false);
    o.rotation.x = -Math.PI / 2;
    o.userData.static = false; o.renderOrder = kind === "grass" ? 9 : kind === "ground" ? 8 : 7; // zem až po budově: co je zakryté, grafika přeskočí
    root.add(o);
  };
  const rx0 = Math.min(...layout.rooms.map((r) => r.x), 0), rz0 = Math.min(...layout.rooms.map((r) => r.y), 0);
  const rx1 = Math.max(...layout.rooms.map((r) => r.x + r.w), 10), rz1 = Math.max(...layout.rooms.map((r) => r.y + r.d), 10);
  extPlane("grass", rx0 - 170, rz0 - 170, rx1 + 170, rz1 + 170, -0.2);
  extPlane("ground", rx0 - 8, rz0 - 7, rx1 + 8, rz1 + 21, -0.12);
  extPlane("slab", rx0 - 1.4, rz0 - 1.4, rx1 + 1.4, rz1 + 3, -0.04); // chodník a deska pod budovou
  const curb = ext("#c9cbcc");
  block(root, rx1 - rx0 + 2.8, 0.1, 0.18, curb, (rx0 + rx1) / 2, -0.12, rz1 + 3.05, false);
  const lineM = ext("#f2f2f2", 0.8);
  const entry = layout.fixtures.find((f) => f.kind === "dvere");
  const entryX = entry ? entry.x + entry.w / 2 : (rx0 + rx1) / 2;
  for (let i = 0; i < 7; i++) block(root, 0.45, 0.012, 3, lineM, entryX - 2.7 + i * 0.9, -0.115, rz1 + 5, false); // přechod
  // auta na parkovišti (tvar ze tří dílů, barva lak)
  const car = (x: number, z: number, color: string, flip: boolean) => {
    const c = new THREE.Group();
    c.position.set(x, -0.12, z); c.rotation.y = flip ? Math.PI : 0;
    const paint = ext(color, 0.3, 0.3), dark = ext("#1c232b", 0.15, 0.3), tyre = ext("#17181a", 0.9);
    flat(c, decal("shadow", shadowTex, "#000000", 0.8), 0, 0, 2.7, 5.2, 0.015);
    block(c, 1.75, 0.5, 4.2, paint, 0, 0.28, 0);
    block(c, 1.65, 0.16, 3.9, paint, 0, 0.78, 0.02);
    block(c, 1.46, 0.42, 2.05, dark, 0, 0.92, -0.2);
    block(c, 1.36, 0.07, 1.65, paint, 0, 1.34, -0.22);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => { const w = mesh(unitCyl, tyre, a * 0.8, 0.32, b * 1.3, false); w.scale.set(0.64, 0.2, 0.64); w.rotation.z = Math.PI / 2; c.add(w); });
    [-0.6, 0.6].forEach((a) => { block(c, 0.34, 0.12, 0.03, glow("#fff6dc", 0.5), a, 0.55, 2.1, false); block(c, 0.34, 0.12, 0.03, glow("#c81e1e", 0.4), a, 0.55, -2.1, false); });
    root.add(c);
  };
  const CARS = ["#c9ced3", "#20262d", "#8e1f25", "#2b4a78", "#e9eaea", "#5d6368", "#31533f", "#b9a888"];
  const openNow = hour >= 7 && hour < 21;
  const stalls = Math.floor((rx1 - rx0 + 6) / 2.7);
  [0, 1].forEach((row) => {
    const z = rz1 + 9.3 + row * 8.6;
    for (let i = 0; i <= stalls; i++) {
      const x = rx0 - 3 + i * 2.7;
      block(root, 0.11, 0.01, 4.9, lineM, x, -0.115, z, false);
      if (i === stalls || rnd01(`auto${row}-${i}`) > (openNow ? (row ? 0.42 : 0.62) : 0.1)) continue;
      car(x + 1.35, z + (rnd01(`a${i}${row}`) - 0.5) * 0.4, CARS[hashStr(`barva${row}${i}`) % CARS.length], rnd01(`s${row}${i}`) < 0.5);
    }
  });
  // stromy kolem pozemku
  const treeT = ext("#5a4433"), leafs = [ext("#3f6b3a"), ext("#4e7c42"), ext("#35592f")];
  const tree = (x: number, z: number, k: number) => {
    const h = 2.2 + rnd01(`strom${k}`) * 1.6;
    flat(root, decal("shadow", shadowTex, "#000000", 0.5), x + 0.5, z - 0.3, 4.6, 4.6, -0.18);
    const tr = mesh(unitCyl, treeT, x, h / 2 - 0.2, z); tr.scale.set(0.28, h, 0.28); root.add(tr);
    [[0, 0, 0, 2.7], [0.8, -0.35, 0.4, 1.9], [-0.7, -0.2, -0.5, 2.0], [0.1, 0.9, -0.1, 1.8]].forEach(([a, b, c, sz], i) => { const l = mesh(unitSph, leafs[(k + i) % 3], x + a, h + 0.5 + b, z + c); l.scale.setScalar(sz); root.add(l); });
  };
  for (let i = 0; i < 13; i++) tree(rx0 - 6 + i * ((rx1 - rx0 + 12) / 12), rz0 - 10 - rnd01(`tz${i}`) * 3, i);
  for (let i = 0; i < 7; i++) { tree(rx0 - 11 - rnd01(`tl${i}`) * 2, rz0 - 3 + i * 9, i + 20); tree(rx1 + 11 + rnd01(`tr${i}`) * 2, rz0 - 3 + i * 9, i + 40); }
  // lampy na parkovišti (v noci svítí na asfalt)
  for (let i = 0; i < 4; i++) {
    const x = rx0 + 3 + i * ((rx1 - rx0 - 6) / 3), z = rz1 + 13.6;
    block(root, 0.12, 5.2, 0.12, ext("#6d747b", 0.5), x, -0.12, z);
    block(root, 0.3, 0.1, 1.5, phase === "day" ? ext("#d8dcdf") : glow("#ffe6b8", 1.8), x, 5.05, z, false);
    if (phase !== "day") flat(root, decal("pool", poolTex, "#ffcf8a", night ? 0.5 : 0.22, true), x, z, 15, 15, -0.1, 3);
  }
  if (phase !== "day") flat(root, decal("pool", poolTex, "#fff1d6", night ? 0.6 : 0.25, true), entryX, rz1 + 1.5, 13, 9, -0.02, 3);
  // vozíky nechané venku a sníh u vchodu (podle skutečného stavu hry)
  const cartsOut = Math.min(24, Math.round(p.state.carts ?? 0));
  for (let i = 0; i < cartsOut; i++) {
    const g = new THREE.Group();
    g.position.set(rx0 + 2 + rnd01(`vx${i}`) * (rx1 - rx0 - 4), -0.12, rz1 + 12.6 + rnd01(`vz${i}`) * 2); g.rotation.y = rnd01(`vr${i}`) * 6;
    cartAt(g, 0, 0); root.add(g);
  }
  const snow = p.state.snow ?? 0;
  if (snow > 5) {
    const sm = decal("snow", snowTex, night ? "#8f9dbb" : "#ffffff", clamp(0.35 + snow / 110, 0, 1));
    const reach = 10 + snow / 8;
    flat(root, sm, entryX, rz1 + 2, reach, 5, -0.03, 2);
    for (let k = 0; k < Math.ceil(snow / 20); k++) flat(root, sm, entryX - 9 - k * 9, rz1 + 1.9 + rnd01(`zav${k}`), 11, 4, -0.03, 2);
  }

  /* --- místnosti: podlaha a stěny --- */
  const wallM = mat("wall", () => { const m = M({ color: "#efece5", roughness: 0.92, map: shared("grad", gradTex) }) as THREE.MeshLambertMaterial; m.vertexColors = true; return m; });
  const wallEdge = std("#8d949c", 0.7);
  const doorsF = layout.fixtures.filter((f) => f.kind === "dvere");
  const hall = layout.rooms.filter((r) => r.kind === "plocha");
  layout.rooms.forEach((r: MapRoom, i) => {
    const t = tex(cachedTex(`floor-${r.kind}`, () => floorTex(r.kind)).clone());
    t.repeat.set(r.w / FLOOR_M, r.d / FLOOR_M);
    const fm = M({ map: t, roughness: r.kind === "plocha" || r.kind === "vestibul" ? 0.3 : 0.85, metalness: 0 });
    disposables.push(fm);
    const fl = mesh(geo(new THREE.PlaneGeometry(r.w, r.d)), fm, r.x + r.w / 2, 0.006 * (i + 1), r.y + r.d / 2, false);
    fl.rotation.x = -Math.PI / 2;
    fl.userData.sel = { type: "room", id: r.id };
    fl.userData.static = false;
    fl.renderOrder = 5;
    root.add(fl);
    pickables.push(fl);
    if (r.kind === "rampa") {
      for (let k = 0; k < r.w / 0.8; k++) block(root, 0.4, 0.012, 0.22, std(k % 2 ? "#1f2124" : "#e9b80e", 0.8), r.x + 0.4 + k * 0.8, 0.07, r.y + r.d - 0.2, false); // žlutočerná hrana
      return;
    }
    const t2 = 0.16;
    const sides = [
      { x: r.x + r.w / 2, z: r.y, w: r.w, d: t2, nx: 0, nz: -1 },
      { x: r.x + r.w / 2, z: r.y + r.d, w: r.w, d: t2, nx: 0, nz: 1 },
      { x: r.x, z: r.y + r.d / 2, w: t2, d: r.d, nx: -1, nz: 0 },
      { x: r.x + r.w, z: r.y + r.d / 2, w: t2, d: r.d, nx: 1, nz: 0 },
    ];
    sides.forEach((s) => {
      // otvory ve zdi: kde stojí dveře a kde se z vestibulu a pekárny vchází na plochu
      const alongX = s.nz !== 0, a0 = alongX ? r.x : r.y, a1 = a0 + (alongX ? r.w : r.d), line = alongX ? s.z : s.x;
      const holes: [number, number][] = doorsF.filter((f) => Math.abs((alongX ? f.y + f.d / 2 : f.x + f.w / 2) - line) < 0.7 && (alongX ? f.w >= f.d : f.d >= f.w)).map((f) => (alongX ? [f.x, f.x + f.w] : [f.y, f.y + f.d]));
      const inHall = hall.some((h) => h.id !== r.id && (alongX ? line > h.y + 0.5 && line < h.y + h.d - 0.5 && s.x > h.x && s.x < h.x + h.w : line > h.x + 0.5 && line < h.x + h.w - 0.5 && s.z > h.y && s.z < h.y + h.d));
      if (inHall && (r.kind === "vestibul" || r.kind === "pekarna")) { const half = r.kind === "vestibul" ? Math.min(2.2, (a1 - a0) * 0.35) : 1.1; holes.push([s[alongX ? "x" : "z"] - half, s[alongX ? "x" : "z"] + half]); }
      let at = a0;
      const segs: [number, number][] = [];
      holes.filter((h) => h[1] > a0 && h[0] < a1).sort((a, b) => a[0] - b[0]).forEach((h) => { if (h[0] > at + 0.05) segs.push([at, h[0]]); at = Math.max(at, h[1]); });
      if (at < a1 - 0.05) segs.push([at, a1]);
      segs.forEach(([b0, b1]) => {
        const ln = b1 - b0, mid = (b0 + b1) / 2, w = alongX ? ln : t2, d = alongX ? t2 : ln;
        const g = new THREE.Group();
        g.position.set(alongX ? mid : s.x, 0, alongX ? s.z : mid);
        // horní hrana stěny je tmavá, aby byl půdorys čitelný (jako v architektonickém modelu)
        const wg = geo(new THREE.BoxGeometry(w, WALL_H, d)), n = wg.attributes.normal, cols = new Float32Array(n.count * 3);
        for (let k = 0; k < n.count; k++) cols.fill(n.getY(k) > 0.5 ? 0.2 : 1, k * 3, k * 3 + 3);
        wg.setAttribute("color", new THREE.BufferAttribute(cols, 3));
        const wm = mesh(wg, wallM, 0, WALL_H / 2, 0, false);
        wm.userData.static = false;
        g.add(wm);
        block(g, w + (alongX ? 0 : 0.05), 0.14, d + (alongX ? 0.05 : 0), wallEdge, 0, 0, 0, false); // sokl
        root.add(g);
        walls.push({ mesh: wm, nx: s.nx, nz: s.nz, cx: g.position.x, cz: g.position.z });
        // zešeřelý pruh podlahy u stěny
        [-1, 1].forEach((sd) => flat(root, decal("shadow", shadowTex, "#000000", 0.45), g.position.x + (alongX ? 0 : sd * 0.25), g.position.z + (alongX ? sd * 0.25 : 0), alongX ? ln : 1.1, alongX ? 1.1 : ln, 0.085));
      });
    });
  });

  /* --- vybavení --- */
  const tills = layout.fixtures.filter((f) => f.kind === "kasa").sort((a, b) => a.x - b.x);
  const brokenOf = (f: MapFixture) => {
    const ids = f.equipIds ?? [];
    return p.equipment.some((e) => e.broken && (ids.includes(e.id) || (f.kind === "mopro" && e.id === "chl-mopro") || (f.kind === "maso" && e.id === "chl-maso") || (f.kind === "mrazak" && e.id === "mraz") || (f.kind === "pec" && e.id === "pec")));
  };
  const fill = (x: MapProduct) => (x.max > 0 ? clamp(x.shelf / x.max, 0, 1) : 0);

  // Zboží na policích čelem k uličce: každý druh má souvislý úsek, police je osazená do hloubky,
  // obal má barvu zboží a světlou etiketu, na liště pod ním je cenovka.
  const dense = p.quality === "min" ? 0.3 : 0.24;
  const FRONT = ["#fffdf5", "#fff3c4", "#f4f7fb", "#ffe9dc", "#eaf6e6"];
  const shelfGoods = (parent: THREE.Object3D, list: MapProduct[], L: number, offX: number, levels: number[], frontZ: (lv: number) => number, dir: 1 | -1, o: { deep?: number; gap?: number; lit?: boolean; tags?: boolean } = {}) => {
    const { deep = p.quality === "min" ? 1 : 2, gap = 0.38, lit = false, tags = true } = o;
    const n = Math.max(1, Math.floor(L / dense)), sw = L / n, total = n * levels.length;
    const boxes: Item[] = [], cyl: Item[] = [], tag: Item[] = [];
    if (tags) levels.forEach((y, lv) => { for (let c = 0; c < n; c += 2) tag.push({ x: offX - L / 2 + (c + 0.8) * sw, y: y - 0.065, z: frontZ(lv) + dir * 0.012, w: 0.16, h: 0.06, d: 0.012, color: rnd01(`t${offX}${lv}${c}${frontZ(0)}`) < 0.16 ? "#ffd21f" : "#ffffff" }); });
    addItems(parent, tag, unitBox, 0.6);
    if (!list.length) return;
    const per = Math.max(1, Math.floor(total / list.length));
    list.forEach((x, k) => {
      const start = k * per, cnt = k === list.length - 1 ? total - start : per;
      const filled = x.shelf > 0 ? Math.max(1, Math.round(cnt * fill(x))) : 0;
      const h0 = Math.min(gap - 0.07, 0.17 + rnd01(x.id) * 0.18), color = packColor(x), front = FRONT[hashStr(x.id + "e") % FRONT.length];
      const round = x.category === "Nápoje" || ((x.category === "Drogerie" || x.category === "Trvanlivé a koření" || x.category === "MOPRO") && rnd01(x.id + "tvar") < 0.4);
      for (let s = 0; s < filled; s++) {
        const idx = start + s, lv = Math.floor(idx / n);
        if (lv >= levels.length) break;
        const cx = offX - L / 2 + ((idx % n) + 0.5) * sw, y = levels[lv];
        for (let d = 0; d < deep; d++) {
          if (d > 0 && fill(x) < 0.35) break;
          const z = frontZ(lv) - dir * (0.13 + d * 0.24);
          if (round) {
            const w = Math.min(sw * 0.82, 0.19), tall = x.category === "Nápoje" ? Math.min(gap - 0.09, 0.28) : h0 * 0.85;
            cyl.push({ x: cx, y, z, w, h: tall, d: w, color });
            if (x.category === "Nápoje") cyl.push({ x: cx, y: y + tall, z, w: w * 0.4, h: 0.055, d: w * 0.4, color: front });
            if (d === 0) cyl.push({ x: cx, y: y + tall * 0.28, z, w: w * 1.04, h: tall * 0.36, d: w * 1.04, color: front });
          } else {
            const h = h0 * (0.94 + rnd01(`${idx}`) * 0.08);
            boxes.push({ x: cx, y, z, w: sw * 0.88, h, d: 0.21, color });
            if (d === 0) boxes.push({ x: cx, y: y + h * 0.34, z: z + dir * 0.105, w: sw * 0.62, h: h * 0.36, d: 0.014, color: front });
          }
        }
      }
    });
    addItems(parent, boxes, unitBox, 0.5, lit ? "lit" : "pack");
    addItems(parent, cyl, p.quality === "min" && lit ? unitBox : unitCyl, 0.3, lit ? "lit" : "pack");
  };
  const signAt = (parent: THREE.Object3D, lines: string[], w: number, h: number, x: number, y: number, z: number, ry = 0, bg = "#1c3557", fg = "#ffffff") => {
    const t = cachedTex(`sign-${lines.join("|")}-${bg}`, () => signTex(lines, bg, fg));
    t.anisotropy = maxAniso;
    const m = mat(`sign-${lines.join("|")}-${bg}`, () => new THREE.MeshBasicMaterial({ map: t, color: "#e8e8e8" }));
    const o = mesh(unitPlane, m, x, y, z, false);
    o.scale.set(w, h, 1); o.rotation.y = ry;
    parent.add(o);
  };
  // Položky jsou počítané podél osy x – u svislých kusů (d > w) se otočí.
  const orient = (g: THREE.Group, f: MapFixture) => { if (f.d > f.w) g.rotation.y = Math.PI / 2; };
  const L = (f: MapFixture) => Math.max(f.w, f.d);
  const Wd = (f: MapFixture) => Math.min(f.w, f.d);
  // Kusy u stěny (chlazení, pekárna, skříňky…) se otočí čelem do místnosti.
  const WALLSIDE = new Set<FixKind>(["mopro", "pecivo", "pec", "skrinky", "lis", "chladbox", "vykup"]);
  const faceRoom = (g: THREE.Group, f: MapFixture) => {
    const cx = f.x + f.w / 2, cz = f.y + f.d / 2;
    const r = layout.rooms.filter((o) => cx >= o.x && cx <= o.x + o.w && cz >= o.y && cz <= o.y + o.d).sort((a, b) => a.w * a.d - b.w * b.d)[0];
    if (r && (f.d > f.w ? cx - (r.x + r.w / 2) : cz - (r.y + r.d / 2)) > 0) g.rotation.y += Math.PI;
  };

  layout.fixtures.forEach((f: MapFixture) => {
    const kind = f.kind;
    if (kind === "kamion" && !(hour >= 5 && hour < 8)) return;
    const g = new THREE.Group();
    g.position.set(f.x + f.w / 2, 0, f.y + f.d / 2);
    // Akční osa vypadá jako úsek, na jehož konci stojí: vitrína, pult, pekařský regál, nebo samostatný regál TROSO.
    const osa: OsaAxis | null = kind === "akce" ? f.osa ?? "troso" : null;
    const look: FixKind = osa ? ({ mopro: "mopro", maso: "maso", pekarna: "pecivo", troso: "regal" } as const)[osa] : kind;
    const H = HEIGHT[look];
    const len = L(f), wid = Wd(f);
    const inner = new THREE.Group(); // osa x = délka kusu
    orient(inner, f);
    if (WALLSIDE.has(look)) faceRoom(inner, f);
    if (kind !== "dvere" && kind !== "mriz") flat(inner, decal("shadow", shadowTex, "#000000", 0.85), 0, 0, len * 1.02 + 1.1, wid * 1.02 + 1.1, 0.075);
    g.add(inner);
    const list = p.productsOf(f);
    const broken = brokenOf(f);

    // Zboží podle akcí: [nejnovější, starší, …]
    const waves = osa ? osaPlaces(osa, p.osy ?? { init: false, n: 0, seen: 0, pend: {}, built: {}, plan: {}, hist: [] }, list as (MapProduct & OsaProduct)[]).map((x) => x.items as MapProduct[]) : [];
    const YEL = "#ffd21f", RED = "#b01218";
    switch (look) {
      case "regal": {
        // Gondola: hluboká spodní police, nahoru se zužuje (jako ve skutečné prodejně), takže je zboží vidět i shora.
        const shelfM = std("#f1f2f3", 0.45, 0.3), backM = std("#dfe2e5", 0.6, 0.2), frame = std("#5a626b", 0.45, 0.6), rail = std("#39424c", 0.5, 0.3);
        const half = wid / 2, levels = [0.16, 0.54, 0.92, 1.3, 1.66];
        const reach = (lv: number) => half * (1 - 0.135 * lv) - 0.04;
        block(inner, len, 0.13, wid - 0.06, frame);
        block(inner, len, H, 0.07, backM);
        levels.forEach((ly, lv) => [-1, 1].forEach((sd) => {
          const dep = reach(lv) - 0.03;
          block(inner, len, 0.03, dep, shelfM, 0, ly - 0.03, sd * (0.03 + dep / 2));
          block(inner, len, 0.07, 0.014, rail, 0, ly - 0.07, sd * reach(lv), false);
        }));
        const seasonal = osa ? list.filter((x) => !x.osa) : [];
        const dily = osa ? [...(seasonal.length ? [{ label: "Sezóna", ids: seasonal.map((x) => x.id) }] : []), ...["Nová akce", "Starší akce", "Starší akce", "Doprodej"].map((label, i) => ({ label, ids: (waves[i] ?? []).map((x) => x.id) }))] : f.dily ?? [];
        const segs = dily.length ? dily.map((dl) => dl.ids.map((id) => list.find((x) => x.id === id)).filter((x): x is MapProduct => !!x)) : [list];
        const segL = len / Math.max(1, segs.length);
        const along = f.d > f.w;
        segs.forEach((items, si) => {
          const off = -len / 2 + (si + 0.5) * segL;
          ([-1, 1] as const).forEach((sd) => {
            const half2 = items.filter((_, k) => k % 2 === (sd < 0 ? 0 : 1));
            shelfGoods(inner, half2.length ? half2 : items, segL - 0.12, off, levels, (lv) => sd * reach(lv), sd);
          });
          if (si > 0) levels.forEach((ly, lv) => block(inner, 0.03, 0.36, reach(lv) * 2, frame, -len / 2 + si * segL, ly, 0, false));
          // vlajka s názvem dílu nahoře nad regálem
          const label = dily[si]?.label;
          if (label) {
            block(inner, 0.035, 0.42, 0.035, frame, off, H, 0, false);
            [0, Math.PI].forEach((a) => signAt(inner, [label], Math.min(segL - 0.3, 2.3), 0.46, off + (along ? (a ? -0.02 : 0.02) : 0), H + 0.6, along ? 0 : a ? -0.02 : 0.02, (along ? -Math.PI / 2 : 0) + a, osa ? YEL : f.sale ? "#b42318" : "#1c3557", osa ? RED : undefined));
          }
        });
        // čela regálu: boční panel s názvem a vystavené zboží na paletce
        [-1, 1].forEach((sd) => {
          block(inner, 0.05, H + 0.05, wid * 0.62, backM, sd * (len / 2 + 0.02), 0, 0);
          signAt(inner, [f.name], Math.min(1.7, wid * 0.58), 0.4, sd * (len / 2 + 0.05), H - 0.2, 0, (sd * Math.PI) / 2, osa ? YEL : f.sale ? "#b42318" : "#2a6f4e", osa ? RED : undefined);
        });
        break;
      }
      case "mopro": case "chladbox": {
        if (kind === "chladbox") {
          // chladicí box ve skladu: bílé panely, dveře, nahoře agregát
          block(inner, len, H, wid, std("#f4f7fa", 0.5, 0.1));
          block(inner, 0.9, 2.1, 0.06, std("#dfe6ee", 0.4, 0.2), len * 0.2, 0, wid / 2);
          block(inner, 0.05, 0.3, 0.05, steel(), len * 0.2 + 0.35, 1.0, wid / 2 + 0.05);
          block(inner, 1.2, 0.5, 0.8, std("#9aa3ad", 0.5, 0.6), -len * 0.25, H, 0);
          break;
        }
        // nástěnná chladicí vitrína: svítící vnitřek, police se zbožím, skleněné dveře a osvětlený štít
        const body = std("#e9ecef", 0.35, 0.2), dark = std("#23292f", 0.4, 0.4), TOP = H + 0.12;
        block(inner, len, 0.24, wid, dark);
        block(inner, len, TOP - 0.24, 0.1, body, 0, 0.24, -wid / 2 + 0.05);
        block(inner, len, TOP - 0.7, 0.02, mat("fridge", () => new THREE.MeshBasicMaterial({ color: "#dcebf7" })), 0, 0.26, -wid / 2 + 0.12, false);
        [-1, 1].forEach((sd) => block(inner, 0.08, TOP, wid, body, sd * (len / 2 - 0.04), 0, 0));
        block(inner, len, 0.08, wid * 0.62, body, 0, TOP - 0.08, -wid * 0.19);
        block(inner, len, 0.46, 0.1, dark, 0, TOP - 0.46, wid / 2 - 0.35);
        block(inner, len - 0.2, 0.05, 0.06, glow("#f4fbff", 2.2), 0, TOP - 0.52, wid / 2 - 0.4, false);
        const levels = [0.3, 0.68, 1.06, 1.42];
        const fz = (lv: number) => wid / 2 - 0.1 - lv * Math.min(0.22, wid * 0.1);
        levels.forEach((ly, lv) => { const dep = fz(lv) + wid / 2 - 0.12; block(inner, len - 0.16, 0.025, dep, mat("fridge-shelf", () => new THREE.MeshBasicMaterial({ color: "#c3d2de" })), 0, ly - 0.025, fz(lv) - dep / 2, false); });
        // Na ose je blíž k MOPRU nová akce a na kraji stará.
        if (osa) { const a = (len - 0.2) * 0.62, c = len - 0.2 - a; shelfGoods(inner, waves[0] ?? [], a - 0.1, -(len - 0.2) / 2 + a / 2, levels, fz, 1, { lit: true, deep: 3 }); shelfGoods(inner, waves.slice(1).flat(), c - 0.1, (len - 0.2) / 2 - c / 2, levels, fz, 1, { lit: true, deep: 3 }); }
        else shelfGoods(inner, list, len - 0.2, 0, levels, fz, 1, { lit: true, deep: p.quality === "min" ? 1 : 3 });
        const doors = Math.max(1, Math.round(len / 1.3));
        block(inner, len, TOP - 0.75, 0.02, glass(), 0, 0.26, wid / 2 - 0.02, false);
        for (let i = 0; i <= doors; i++) block(inner, 0.05, TOP - 0.72, 0.06, dark, -len / 2 + (i * len) / doors, 0.24, wid / 2 - 0.03, false);
        for (let i = 0; i < doors; i++) block(inner, 0.03, 0.6, 0.05, steel(), -len / 2 + ((i + 0.86) * len) / doors, 0.8, wid / 2 + 0.03, false);
        const signs = Math.max(1, Math.round(len / 9));
        for (let i = 0; i < signs; i++) signAt(inner, [f.name], Math.min(2.6, len / signs - 0.2), 0.42, -len / 2 + ((i + 0.5) * len) / signs, TOP - 0.23, wid / 2 - 0.29, 0, osa ? YEL : "#1f6fa8", osa ? RED : undefined);
        if (broken) block(inner, len, 0.06, 0.06, glow("#ff3b30", 2.5), 0, TOP, wid / 2 - 0.3, false);
        break;
      }
      case "maso": case "mrazak": {
        // pult / truhla: korpus, vana se zbožím, sklo nahoře
        const freezer = kind === "mrazak";
        const body = std(freezer ? "#f3f6f9" : "#eef1f4", 0.4, 0.25);
        block(inner, len, 0.12, wid, std("#2f3640", 0.5, 0.5));
        block(inner, len, H - 0.12, 0.06, body, 0, 0.12, -wid / 2 + 0.03);
        block(inner, len, H - 0.12, 0.06, body, 0, 0.12, wid / 2 - 0.03);
        block(inner, 0.06, H - 0.12, wid, body, -len / 2 + 0.03, 0.12);
        block(inner, 0.06, H - 0.12, wid, body, len / 2 - 0.03, 0.12);
        block(inner, len - 0.12, 0.05, wid - 0.12, std(freezer ? "#cfe8f7" : "#e8e8e8", 0.3, 0.2), 0, H - 0.45);
        const items: Item[] = [];
        const pk = p.quality === "min" ? 0.32 : 0.26;
        const cols = Math.max(1, Math.floor((len - 0.2) / pk)), rows = Math.max(1, Math.floor((wid - 0.2) / pk));
        // Osa: vlevo nová akce, na pravém kraji stará. Jinak je zboží po celém pultu.
        const cN = osa ? Math.max(1, Math.round(cols * 0.6)) : cols;
        const zones = osa ? [{ l: waves[0] ?? [], c0: 0, cn: cN }, { l: waves.slice(1).flat(), c0: cN, cn: cols - cN }] : [{ l: list, c0: 0, cn: cols }];
        zones.forEach((zn) => zn.l.forEach((x, k) => {
          const tot = zn.cn * rows, per = Math.max(1, Math.floor(tot / zn.l.length));
          const n = Math.max(0, Math.round(per * fill(x)));
          for (let s = 0; s < n; s++) {
            const idx = k * per + s;
            if (idx >= tot) break;
            const c = zn.c0 + (idx % zn.cn), rr = Math.floor(idx / zn.cn);
            items.push({ x: -len / 2 + 0.1 + (c + 0.5) * ((len - 0.2) / cols), y: H - 0.4, z: -wid / 2 + 0.1 + (rr + 0.5) * ((wid - 0.2) / rows), w: ((len - 0.2) / cols) * 0.86, h: freezer ? 0.16 : 0.07, d: ((wid - 0.2) / rows) * 0.86, color: packColor(x) });
            // maso leží v černé vaničce, mražené má na krabici etiketu
            const it = items[items.length - 1];
            if (freezer) items.push({ ...it, y: it.y + it.h, h: 0.008, w: it.w * 0.6, d: it.d * 0.5, color: "#fdfdfd" });
            else { items.push({ ...it, y: it.y - 0.02, h: 0.045, w: it.w * 1.1, d: it.d * 1.1, color: "#20242a" }); if (s % 2) items.push({ ...it, x: it.x + it.w * 0.2, y: it.y + it.h, h: 0.006, w: it.w * 0.4, d: it.d * 0.35, color: "#ffffff" }); }
          }
        }));
        if (osa) { [-1, 1].forEach((sd) => block(inner, 0.05, 1.2, 0.05, darkSteel(), sd * Math.min(0.95, len / 2 - 0.2), H, 0, false)); [0, Math.PI].forEach((a) => signAt(inner, [f.name], Math.min(2.6, len - 0.3), 0.46, 0, H + 1.3, a ? -0.03 : 0.03, a, YEL, RED)); }
        addItems(inner, items, unitBox, freezer ? 0.35 : 0.5, freezer ? "pack" : "plain");
        // nerezový lem, svítící hrana a pás v barvě úseku
        [-1, 1].forEach((sd) => { block(inner, len, 0.05, 0.1, steel(), 0, H - 0.04, sd * (wid / 2 - 0.05), false); block(inner, len, 0.16, 0.012, std(freezer ? "#2f86c1" : "#a3262b", 0.5), 0, 0.5, sd * (wid / 2 + 0.005), false); block(inner, len - 0.2, 0.03, 0.03, glow("#eef8ff", 1.6), 0, H - 0.1, sd * (wid / 2 - 0.09), false); });
        for (let i = 1; i < Math.round(len / 2.4); i++) block(inner, 0.04, 0.05, wid - 0.1, steel(), -len / 2 + (i * len) / Math.round(len / 2.4), H - 0.02, 0, false);
        block(inner, len, 0.02, wid, glass(), 0, H, 0, false);
        if (!freezer) block(inner, len, 0.4, 0.02, glass(), 0, H, wid / 2 - 0.02, false); // přední sklo pultu
        if (broken) block(inner, len, 0.04, 0.04, glow("#ff3b30", 2.5), 0, H + 0.02, -wid / 2, false);
        break;
      }
      case "oz": {
        // dřevěný pult s bedýnkami: dvoustranný, uprostřed nejvyšší
        const nz = Math.max(2, Math.round(wid / 0.85)), nx = Math.max(1, Math.round(len / 0.72)), cw = len / nx, cd = wid / nz;
        const woodM = wood("#9c6b3f"), crate = wood("#c99a62");
        block(inner, len, 0.42, wid, woodM);
        const fruit: Item[] = [], tag: Item[] = [], rims: Item[] = [];
        for (let rz = 0; rz < nz; rz++) {
          const edge = Math.min(rz, nz - 1 - rz), y = 0.42 + edge * 0.2, z = -wid / 2 + (rz + 0.5) * cd, dir = rz < nz / 2 ? -1 : 1;
          if (edge) block(inner, len, edge * 0.2, cd, woodM, 0, 0.42, z);
          block(inner, len - 0.04, 0.04, cd * 0.92, crate, 0, y, z, false);
          for (let c = 0; c < nx; c++) {
            const cx = -len / 2 + (c + 0.5) * cw;
            [-1, 1].forEach((a) => { rims.push({ x: cx, y, z: z + a * cd * 0.45, w: cw * 0.94, h: 0.2, d: 0.025, color: "#c08d55" }); rims.push({ x: cx + a * cw * 0.46, y, z, w: 0.025, h: 0.2, d: cd * 0.9, color: "#b17f49" }); });
            const x = list.length ? list[(Math.floor(c / 2) + rz * 4) % list.length] : undefined;
            if (!x) continue;
            tag.push({ x: cx, y: y + 0.2, z: z + dir * cd * 0.46, w: 0.2, h: 0.12, d: 0.01, color: rnd01(`oz${c}${rz}`) < 0.2 ? "#ffd21f" : "#20372a" });
            const color = packColor(x), sz = 0.13 + rnd01(x.id + "v") * 0.07;
            const amount = Math.round(fill(x) * (p.quality === "min" ? 11 : 22));
            for (let s = 0; s < amount; s++) {
              const top = s >= (p.quality === "min" ? 8 : 14);
              fruit.push({ x: cx + (rnd01(`${f.id}${c}${rz}${s}a`) - 0.5) * cw * (top ? 0.5 : 0.76), y: y + (top ? 0.17 : 0.09), z: z + (rnd01(`${f.id}${c}${rz}${s}b`) - 0.5) * cd * (top ? 0.46 : 0.72), w: sz, h: sz * 0.92, d: sz, color });
            }
          }
        }
        addItems(inner, rims, unitBox, 0.8); addItems(inner, tag, unitBox, 0.6); addItems(inner, fruit, unitSph, 0.45);
        break;
      }
      case "pecivo": {
        // pekařský regál: dřevo, teplé světlo, pečivo v koších na odstupňovaných policích
        const oak = wood("#b07a45"), deepW = wood("#7d5230"), dep0 = Math.min(wid, 1.9);
        block(inner, len, H + 0.25, 0.08, deepW, 0, 0, -wid / 2 + 0.04);
        block(inner, len, 0.42, dep0, oak, 0, 0, -wid / 2 + dep0 / 2);
        [-1, 1].forEach((sd) => block(inner, 0.07, H, dep0 * 0.8, deepW, sd * (len / 2 - 0.035), 0, -wid / 2 + dep0 * 0.4));
        block(inner, len, 0.12, 0.5, deepW, 0, H + 0.13, -wid / 2 + 0.28);
        block(inner, len - 0.3, 0.03, 0.12, glow("#ffd9a0", 2), 0, H + 0.09, -wid / 2 + 0.4, false);
        const levels = [0.44, 0.82, 1.2, 1.56];
        const bread: Item[] = [], loaf: Item[] = [], basket: Item[] = [];
        levels.forEach((ly, li) => {
          const dep = dep0 * (1 - li * 0.17), bz = -wid / 2 + dep, n = Math.max(1, Math.round(len / 0.62)), bw = len / n;
          if (li) block(inner, len - 0.1, 0.035, dep - 0.1, oak, 0, ly - 0.035, -wid / 2 + dep / 2);
          for (let s = 0; s < n; s++) {
            const cx = -len / 2 + (s + 0.5) * bw, rowL = osa ? waves[levels.length - 1 - li] ?? [] : list, x = rowL.length ? rowL[osa ? s % rowL.length : (s + li * 3) % rowL.length] : undefined; // osa: nahoře nová akce, dole nejstarší
            basket.push({ x: cx, y: ly, z: bz - 0.26, w: bw * 0.9, h: 0.035, d: 0.46, color: "#8f6236" }, { x: cx, y: ly, z: bz - 0.03, w: bw * 0.9, h: 0.1, d: 0.025, color: "#a87742" }, { x: cx + bw * 0.44, y: ly, z: bz - 0.26, w: 0.025, h: 0.1, d: 0.46, color: "#a87742" }, { x: cx, y: ly - 0.075, z: bz + 0.01, w: 0.18, h: 0.07, d: 0.012, color: "#fff7df" });
            if (!x) continue;
            const kind = Math.floor(rnd01(x.id + "druh") * 3), cnt = Math.round(fill(x) * (kind === 0 ? 4 : 10));
            for (let k = 0; k < cnt; k++) {
              const a = rnd01(`${f.id}${li}${s}${k}a`), b = rnd01(`${f.id}${li}${s}${k}b`);
              if (kind === 0) loaf.push({ x: cx + ((k % 2) - 0.5) * bw * 0.4, y: ly + 0.04 + Math.floor(k / 2) * 0.1, z: bz - 0.26, w: 0.22, h: 0.15, d: 0.36, color: packColor(x), rotY: (a - 0.5) * 0.3 });
              else bread.push({ x: cx + (a - 0.5) * bw * 0.62, y: ly + 0.04 + (k > 5 ? 0.07 : 0), z: bz - 0.26 + (b - 0.5) * 0.3, w: kind === 1 ? 0.15 : 0.23, h: 0.09, d: kind === 1 ? 0.14 : 0.09, color: packColor(x), rotY: a * 3 });
            }
          }
        });
        addItems(inner, basket, unitBox, 0.8); addItems(inner, loaf, unitSph, 0.8); addItems(inner, bread, unitSph, 0.75);
        for (let i = 0; i < Math.max(1, Math.round(len / 6)); i++) signAt(inner, [osa ? f.name : "Čerstvé pečivo"], osa ? Math.min(2.4, len - 0.2) : 1.9, 0.44, -len / 2 + ((i + 0.5) * len) / Math.max(1, Math.round(len / 6)), H + 0.5, -wid / 2 + 0.1, 0, osa ? YEL : "#6b4423", osa ? RED : "#ffe9c4");
        break;
      }
      case "pec": {
        // pekařské pece z nerezu s prosklenými dvířky (při pečení svítí)
        const n = Math.max(1, Math.round(len / 1.1));
        const baking = hour >= 6 && hour < 19;
        for (let i = 0; i < n; i++) {
          const x = -len / 2 + (i + 0.5) * (len / n);
          block(inner, len / n - 0.06, H, wid, steel(), x, 0);
          [0.3, 1.0].forEach((y) => {
            block(inner, len / n - 0.3, 0.5, 0.02, baking ? glow("#ff9a3c", 0.9) : std("#1d2025", 0.2, 0.3), x, y, wid / 2 + 0.01, false);
            block(inner, len / n - 0.3, 0.04, 0.05, darkSteel(), x, y + 0.55, wid / 2 + 0.03, false);
          });
          block(inner, 0.25, 0.12, 0.02, glow("#4ade80", 1), x + len / n / 2 - 0.25, H - 0.25, wid / 2 + 0.01, false);
        }
        break;
      }
      case "kasa": {
        // pokladna: úzký pult s pásem (zboží jede od fronty k pokladní), skener, displej, židle; vedle ulička pro zákazníky
        const cw = Math.min(1.2, wid * 0.4), cz = -wid / 2 + 0.15 + cw / 2, laneZ = Math.min(wid / 2 - 0.45, cz + cw / 2 + 0.55);
        block(inner, len, H - 0.05, cw, std("#e4e6ea", 0.5, 0.2), 0, 0, cz);
        block(inner, len * 0.6, 0.03, cw * 0.7, std("#1b1d21", 0.9), len * 0.17, H - 0.05, cz);
        block(inner, 0.35, 0.05, cw * 0.7, std("#30343a", 0.3, 0.4), -len * 0.2, H - 0.05, cz);
        block(inner, 0.22, 0.03, 0.22, glow("#ff3b30", 0.6), -len * 0.2, H, cz, false);
        block(inner, 0.04, 0.35, 0.04, darkSteel(), -len * 0.36, H, cz - cw * 0.3);
        block(inner, 0.32, 0.22, 0.03, broken ? glow("#ff3b30", 1.2) : glow("#7fb7ff", 0.8), -len * 0.36, H + 0.35, cz - cw * 0.3, false);
        block(inner, 0.3, 0.05, 0.3, std("#2b2f36", 0.4, 0.6), -len * 0.38, H - 0.05, cz + cw * 0.25);
        block(inner, 0.45, 0.45, 0.45, std("#3b4a63", 0.7), -len * 0.3, 0, cz - cw / 2 - 0.35); // židle pokladní
        block(inner, len * 0.35, 0.7, 0.04, std("#cfd4da", 0.5, 0.5), -len * 0.32, 0, laneZ + 0.45, false); // zábradlí uličky
        block(inner, 0.05, 1.9, 0.05, darkSteel(), len / 2 - 0.05, 0, cz - cw / 2, false);
        block(inner, len, 0.1, 0.012, std("#2a6f4e", 0.5), 0, 0.62, cz + cw / 2 + 0.005, false);
        block(inner, len, 0.1, cw + 0.04, std("#33393f", 0.6), 0, 0, cz, false);
        block(inner, len * 0.62, 0.05, 0.04, steel(), len * 0.17, H - 0.03, cz + cw * 0.38, false);
        const idx = tills.findIndex((t) => t.id === f.id);
        const onBelt: Item[] = [];
        if (idx < p.openTills) for (let k = 0; k < 9; k++) onBelt.push({ x: len * 0.17 + (rnd01(`${f.id}p${k}`) - 0.5) * len * 0.5, y: H - 0.02, z: cz + (rnd01(`${f.id}q${k}`) - 0.5) * cw * 0.45, w: 0.12 + rnd01(`${k}w`) * 0.1, h: 0.08 + rnd01(`${k}h`) * 0.18, d: 0.12, color: PACK["Akční zboží"][k % 7], rotY: k });
        addItems(inner, onBelt, unitBox, 0.5, "pack");
        block(inner, 0.5, 1.15, 0.3, std("#454d56", 0.5, 0.3), len * 0.3, 0, cz - cw / 2 - 0.2);
        const gum: Item[] = [];
        [0.35, 0.62, 0.89].forEach((y, l) => { for (let k = 0; k < 4; k++) gum.push({ x: len * 0.3 - 0.18 + k * 0.12, y, z: cz - cw / 2 - 0.36, w: 0.1, h: 0.14, d: 0.05, color: PACK["Sladké a slané"][(k + l * 2) % 6] }); });
        addItems(inner, gum, unitBox, 0.5, "pack");
        const numT = cachedTex(`till-${idx}-${idx < p.openTills}`, () => signTex([String(idx + 1)], idx < p.openTills ? "#16a34a" : "#6b7280"));
        const nm = M({ map: numT, emissive: "#ffffff", emissiveIntensity: 0.15, emissiveMap: numT, side: THREE.DoubleSide });
        disposables.push(nm);
        const ns = mesh(geo(new THREE.PlaneGeometry(0.5, 0.25)), nm, len / 2 - 0.05, 2.0, cz - cw / 2, false);
        ns.rotation.y = Math.PI / 2;
        inner.add(ns);
        // místní souřadnice kusu → souřadnice mapy (kus může být otočený)
        const rotd = f.d > f.w;
        const cx0 = f.x + f.w / 2, cz0 = f.y + f.d / 2;
        const toW = (lx: number, lz: number) => (rotd ? { x: cx0 + lz, z: cz0 - lx } : { x: cx0 + lx, z: cz0 + lz });
        const q0 = toW(len / 2 + 0.45, laneZ), q1 = toW(len / 2 + 1.2, laneZ), cs = toW(-len * 0.3, cz - cw / 2 - 0.35);
        tillSpots[idx] = { x: q0.x, z: q0.z, dirX: q1.x - q0.x, dirZ: q1.z - q0.z, cashX: cs.x, cashZ: cs.z, face: rotd ? 0 : Math.PI / 2 };
        break;
      }
      case "sco": {
        const n = Math.max(1, Math.round(len / 1.5)), two = wid >= 2.6;
        (two ? [-1, 1] : [0]).forEach((side) => {
        const row = new THREE.Group();
        row.position.z = side * (wid / 2 - 0.45); row.rotation.y = side < 0 ? Math.PI : 0;
        inner.add(row);
        for (let i = 0; i < n; i++) {
          const inner = row;
          const x = -len / 2 + (i + 0.5) * (len / n);
          block(inner, 0.62, 0.1, 0.57, std("#2a6f4e", 0.5), x, 0.72, 0, false);
          block(inner, 0.6, 0.9, 0.55, std("#e9ecf0", 0.4, 0.3), x, 0, 0);
          block(inner, 0.05, 0.45, 0.05, darkSteel(), x, 0.9, -0.15);
          const scr = block(inner, 0.42, 0.3, 0.03, glow("#7fb7ff", 0.9), x, 1.25, -0.1, false);
          scr.rotation.x = -0.35;
          block(inner, 0.5, 0.04, 0.4, std("#30343a", 0.3, 0.5), x + 0.55, 0.85, 0);
          block(inner, 0.08, 0.12, 0.08, glow(p.state.sco.length && i === 0 && side >= 0 ? "#f59e0b" : "#22c55e", 1.5), x, 1.5, -0.2, false);
        }
        });
        break;
      }
      case "vykup": {
        block(inner, len, H, wid, std("#2e9c5f", 0.45, 0.2));
        block(inner, len * 0.8, 0.35, 0.02, std("#0d1b12", 0.2, 0.3), 0, 0.9, wid / 2 + 0.01, false);
        block(inner, len * 0.3, 0.12, 0.02, glow("#a7f3d0", 1.2), 0, 1.45, wid / 2 + 0.01, false);
        block(inner, len * 0.6, 0.2, 0.02, glow("#e6fffa", 0.5), 0, 1.65, wid / 2 + 0.01, false);
        break;
      }
      case "dvere": {
        block(inner, len, 0.12, wid + 0.1, darkSteel(), 0, H - 0.12);
        block(inner, 0.1, H, wid + 0.1, darkSteel(), -len / 2, 0);
        block(inner, 0.1, H, wid + 0.1, darkSteel(), len / 2, 0);
        block(inner, len / 2 - 0.15, H - 0.15, 0.03, glass(), -len / 4 - 0.25, 0, 0, false);
        block(inner, len / 2 - 0.15, H - 0.15, 0.03, glass(), len / 4 + 0.25, 0, 0, false);
        block(inner, len * 0.6, 0.3, 0.02, glow(broken ? "#ff3b30" : "#22c55e", 0.6), 0, H + 0.05, 0, false);
        break;
      }
      case "vozik": {
        // nákupní vozíky zasunuté do sebe
        const n = Math.max(1, Math.floor((len - 0.5) / 0.3)), lanes = Math.max(1, Math.floor(wid / 0.7));
        for (let k = 0; k < lanes; k++) for (let i = 0; i < n; i++) cartAt(inner, -len / 2 + 0.5 + i * 0.3, (k - (lanes - 1) / 2) * 0.7);
        break;
      }
      case "pucka": {
        block(inner, 0.9, 0.6, 0.6, std("#2f6fd6", 0.4, 0.2), 0, 0.08, 0);
        block(inner, 0.5, 0.08, 0.4, std("#1d2025", 0.6), -0.1, 0.68, 0);
        block(inner, 0.04, 0.5, 0.04, darkSteel(), 0.35, 0.68, 0);
        block(inner, 0.3, 0.04, 0.04, darkSteel(), 0.35, 1.15, 0);
        block(inner, 0.95, 0.08, 0.7, std("#1d2025", 0.8), 0, 0, 0);
        const lvl = p.state.battery;
        block(inner, 0.12, 0.05, 0.02, glow(lvl < 15 ? "#ef4444" : "#22c55e", 1.5), 0.2, 0.55, 0.31, false);
        break;
      }
      case "mop": {
        const bucket = mesh(unitCyl, std("#f2c94c", 0.5), 0, 0.17, 0);
        bucket.scale.set(0.38, 0.34, 0.38);
        inner.add(bucket);
        block(inner, 0.03, 1.25, 0.03, std("#a0a0a0", 0.4, 0.7), 0.05, 0, 0.05, false);
        // cedule „Pozor mokrá podlaha“
        const s1 = block(inner, 0.3, 0.6, 0.02, std("#f5c518", 0.5), -0.4, 0, 0.1);
        s1.rotation.x = 0.2;
        break;
      }
      case "paleta": case "skladregal": {
        const palet = (parent: THREE.Object3D, x: number, y: number, z: number, w: number, d: number, load: number, seed: string) => {
          block(parent, w, 0.04, d, wood("#b8925a"), x, y + 0.1, z);
          [-1, 0, 1].forEach((a) => block(parent, 0.1, 0.1, d, wood("#96723f"), x + a * (w / 2 - 0.06), y, z, false));
          const stack: Item[] = [];
          const cols = 2, rows = 2;
          for (let s = 0; s < load; s++) for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
            if (rnd01(`${seed}${s}${c}${r}`) < 0.12 && s === load - 1) continue;
            stack.push({ x: x - w / 4 + c * (w / 2), y: y + 0.14 + s * 0.3, z: z - d / 4 + r * (d / 2), w: w / 2 * 0.94, h: 0.29, d: d / 2 * 0.94, color: ["#c49a6c", "#b8875a", "#d2a679", "#e6e1d6"][hashStr(`${seed}${s}`) % 4] });
          }
          addItems(parent, stack, unitBox, 0.85, "carton");
          if (load) block(parent, w * 1.01, load * 0.3, d * 1.01, mat("film", () => M({ color: "#ffffff", transparent: true, opacity: 0.12, roughness: 0.15, depthWrite: false })), x, y + 0.14, z, false);
        };
        if (kind === "paleta") {
          const n = Math.max(1, Math.round((f.w * f.d) / 2.2));
          for (let i = 0; i < n; i++) palet(inner, -len / 2 + (i + 0.5) * (len / n), 0, 0, Math.min(1.1, len / n - 0.1), Math.min(1.1, wid - 0.1), 2 + (hashStr(f.id + i) % 3), f.id + i);
        } else {
          // regálový systém: modré stojny, oranžové nosníky, palety ve třech patrech
          const bays = Math.max(1, Math.round(len / 2.7));
          const bayL = len / bays;
          for (let b = 0; b <= bays; b++) {
            const x = -len / 2 + b * bayL;
            [-1, 1].forEach((s) => block(inner, 0.08, H, 0.08, std("#1f4fa8", 0.5, 0.4), x, 0, s * (wid / 2 - 0.05)));
          }
          [0.0, 1.0, 2.0].forEach((ly, li) => {
            if (ly > 0) [-1, 1].forEach((s) => block(inner, len, 0.1, 0.06, std("#f07f13", 0.5, 0.3), 0, ly, s * (wid / 2 - 0.05), false));
            for (let b = 0; b < bays; b++) {
              const x = -len / 2 + (b + 0.5) * bayL;
              [-1, 1].forEach((h2) => {
                if (rnd01(`${f.id}-${li}-${b}-${h2}`) < 0.2) return;
                palet(inner, x + h2 * bayL / 4, ly + 0.1, 0, bayL / 2 - 0.15, wid - 0.25, 2, `${f.id}${li}${b}${h2}`);
              });
            }
          });
        }
        break;
      }
      case "mriz": {
        block(inner, len, 0.06, 0.06, darkSteel(), 0, H - 0.06, 0, false);
        block(inner, len, 0.06, 0.06, darkSteel(), 0, 0, 0, false);
        const n = Math.max(2, Math.round(len / 0.12));
        const bars: Item[] = [];
        for (let i = 0; i <= n; i++) bars.push({ x: -len / 2 + (i * len) / n, y: 0, z: 0, w: 0.02, h: H, d: 0.02, color: "#565e69" });
        for (let i = 1; i < 6; i++) bars.push({ x: 0, y: (i * H) / 6, z: 0, w: len, h: 0.02, d: 0.02, color: "#565e69" });
        addItems(inner, bars, unitBox, 0.4);
        break;
      }
      case "kamion": {
        const wid = Math.min(Wd(f), 2.6);
        // kamion s návěsem (stojí u rampy při ranním závozu)
        const tl = len * 0.78;
        block(inner, tl, 2.6, wid * 0.95, std("#f5f5f5", 0.5, 0.2), -len / 2 + tl / 2, 0.8);
        block(inner, len - tl - 0.1, 2.0, wid * 0.9, std("#1f4fa8", 0.35, 0.4), len / 2 - (len - tl) / 2, 0.7);
        block(inner, 0.02, 0.8, wid * 0.7, glass(), len / 2 + 0.01, 1.7, 0, false);
        [-len / 2 + 0.8, -len / 2 + 1.8, len / 2 - 0.6].forEach((x) => [-1, 1].forEach((s) => {
          const w = mesh(unitCyl, std("#151515", 0.9), x, 0.45, s * wid * 0.45);
          w.scale.set(0.9, 0.3, 0.9);
          w.rotation.x = Math.PI / 2;
          inner.add(w);
        }));
        break;
      }
      case "stul": {
        block(inner, len, 0.04, wid, std("#c7a77b", 0.6), 0, H - 0.04);
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => block(inner, 0.05, H - 0.04, 0.05, darkSteel(), a * (len / 2 - 0.08), 0, b * (wid / 2 - 0.08), false));
        if (layout.rooms.some((r) => r.kind === "kancelar" && f.x + f.w / 2 >= r.x && f.x + f.w / 2 <= r.x + r.w && f.y + f.d / 2 >= r.y && f.y + f.d / 2 <= r.y + r.d)) {
          block(inner, 0.5, 0.32, 0.03, glow("#9cc8ff", 0.5), 0, H + 0.05, -wid / 4, false); // monitor
          block(inner, 0.45, 0.02, 0.15, std("#2b2f36", 0.5), 0, H, wid / 6, false);
        }
        break;
      }
      case "skrinky": {
        const n = Math.max(1, Math.round(len / 0.4));
        for (let i = 0; i < n; i++) {
          const x = -len / 2 + (i + 0.5) * (len / n);
          block(inner, len / n - 0.02, H, wid, std(i % 2 ? "#8f9ba7" : "#9aa6b2", 0.5, 0.5), x, 0);
          block(inner, 0.03, 0.1, 0.02, steel(), x + len / n / 4, H / 2, wid / 2 + 0.01, false);
        }
        break;
      }
      case "trezor": {
        block(inner, len, H, wid, std("#3a3f47", 0.35, 0.8));
        block(inner, 0.12, 0.12, 0.03, steel(), 0, H * 0.6, wid / 2 + 0.01, false);
        break;
      }
      case "tiskarna": {
        block(inner, len, 0.75, wid, std("#c7a77b", 0.6));
        block(inner, 0.35, 0.2, 0.3, std("#59606b", 0.5, 0.3), 0, 0.75);
        break;
      }
      case "lis": {
        block(inner, len, H, wid, std("#7d8f6a", 0.5, 0.3));
        block(inner, len * 0.7, 0.8, 0.02, std("#1d2025", 0.4), 0, 0.9, wid / 2 + 0.01, false);
        block(inner, 0.15, 0.15, 0.03, glow("#ef4444", 1), len / 2 - 0.25, H - 0.35, wid / 2 + 0.01, false);
        break;
      }
      default:
        block(inner, len, H, wid, std("#bbb", 0.6));
    }
    // Neviditelný „obal“ na klikání (celý kus vybavení jako jeden cíl).
    const hit = mesh(bx(f.w, H + 0.2, f.d), mat("hit", () => new THREE.MeshBasicMaterial({ visible: false })), 0, (H + 0.2) / 2, 0, false);
    hit.castShadow = false;
    hit.userData.static = false;
    hit.userData.sel = { type: "fixture", id: f.id };
    g.add(hit);
    pickables.push(hit);
    root.add(g);
    anchors.push({ id: f.id, pos: new THREE.Vector3(f.x + f.w / 2, H + (kind === "regal" ? 0.95 : 0.35), f.y + f.d / 2) });
  });

  /* --- špína na podlaze --- */
  const dirtCol: Record<string, string> = { "rozlité": "#7fb3e6", "bláto": "#6f5333", "rozbité": "#b53a36", "obaly": "#cdbb8a" };
  p.state.dirt.forEach((d) => {
    const m = M({ color: dirtCol[d.kind] ?? "#888", transparent: true, opacity: d.kind === "rozlité" ? 0.55 : 0.85, roughness: d.kind === "rozlité" ? 0.05 : 0.9, depthWrite: false });
    disposables.push(m);
    const s = mesh(geo(new THREE.CircleGeometry(0.55, 20)), m, d.x, 0.1, d.y, false);
    s.renderOrder = 4;
    s.rotation.x = -Math.PI / 2;
    s.scale.set(1 + rnd01(d.id) * 0.6, 0.7 + rnd01(d.id + "y") * 0.5, 1);
    s.userData.sel = { type: "dirt", id: d.id };
    s.userData.static = false;
    root.add(s);
    pickables.push(s);
    if (d.kind === "rozlité" || d.kind === "rozbité") {
      // žlutá cedule „Pozor mokrá podlaha“
      const sg = new THREE.Group();
      sg.position.set(d.x + 0.7, 0, d.y);
      const a = block(sg, 0.32, 0.62, 0.02, std("#f5c518", 0.5), 0, 0, 0.1);
      a.rotation.x = -0.25;
      const b = block(sg, 0.32, 0.62, 0.02, std("#f5c518", 0.5), 0, 0, -0.1);
      b.rotation.x = 0.25;
      root.add(sg);
    }
    if (d.kind === "obaly" || d.kind === "rozbité") {
      const bits: Item[] = [];
      for (let i = 0; i < 6; i++) bits.push({ x: d.x + (rnd01(d.id + i) - 0.5) * 0.8, y: 0.04, z: d.y + (rnd01(d.id + "z" + i) - 0.5) * 0.6, w: 0.12, h: 0.03, d: 0.09, color: d.kind === "obaly" ? "#e8dcc0" : "#7a2a2a", rotY: rnd01(d.id + "r" + i) * 3 });
      addItems(root, bits, unitBox, 0.8);
    }
  });

  /* --- stropní světla: zářivky jsou vidět jen zespodu, na podlaze dělají měkký odraz --- */
  const lampM = mat("lamp", () => new THREE.MeshBasicMaterial({ color: "#fffaf0" }));
  layout.rooms.filter((r) => r.kind === "plocha" || r.kind === "vestibul" || r.kind === "pekarna").forEach((r) => {
    const step = r.kind === "plocha" ? 5 : r.w / 2;
    for (let x = r.x + step / 2; x < r.x + r.w; x += step) {
      const o = mesh(unitPlane, lampM, x, WALL_H, r.y + r.d / 2, false);
      o.rotation.x = Math.PI / 2; o.scale.set(0.2, r.d - 2, 1); o.receiveShadow = false;
      root.add(o);
      flat(root, decal("streak", streakTex, r.kind === "pekarna" ? "#ffe2b0" : "#ffffff", r.kind === "plocha" ? 0.34 : 0.22, true), x, r.y + r.d / 2, 1.9, r.d - 1.4, 0.08, 2);
    }
  });

  void day;
  flushItems();
  // Slití statických dílů podle materiálu: z ~1500 samostatných kusů je pár desítek (hlavní zrychlení).
  const merge = (BGU as unknown as { mergeGeometries?: (g: THREE.BufferGeometry[]) => THREE.BufferGeometry | null; mergeBufferGeometries?: (g: THREE.BufferGeometry[]) => THREE.BufferGeometry | null });
  const mergeFn = merge.mergeGeometries ?? merge.mergeBufferGeometries;
  if (mergeFn) {
    root.updateMatrixWorld(true);
    const groups = new Map<THREE.Material, THREE.Mesh[]>();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.userData.static || (m as unknown as { isInstancedMesh?: boolean }).isInstancedMesh || Array.isArray(m.material)) return;
      const k = m.material as THREE.Material;
      const l = groups.get(k);
      if (l) l.push(m); else groups.set(k, [m]);
    });
    groups.forEach((list, material) => {
      if (list.length < 2) return;
      const parts = list.map((m) => { const g2 = m.geometry.clone(); g2.applyMatrix4(m.matrixWorld); return g2; });
      let merged: THREE.BufferGeometry | null = null;
      try { merged = mergeFn(parts); } catch { merged = null; }
      parts.forEach((g2) => g2.dispose());
      if (!merged) return;
      disposables.push(merged);
      list.forEach((m) => m.parent?.remove(m));
      const big = new THREE.Mesh(merged, material);
      big.castShadow = list.some((m) => m.castShadow);
      big.receiveShadow = list.some((m) => m.receiveShadow);
      big.renderOrder = list[0].userData.order ?? 0;
      root.add(big);
    });
  }
  return { root, walls, pickables, anchors, disposables, tillSpots, bounds: { W, D } };
}

/* ---------- Komponenta ---------- */

function Store3D(p: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null); // sem se vloží plátno WebGL (React do něj nesahá)
  const pinRefs = useRef(new Map<string, HTMLDivElement>());
  const tipRef = useRef<HTMLDivElement>(null);
  const live = useRef(p);
  live.current = p;
  const three = useRef<{
    renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight;
    built: Built | null; people: THREE.Group; selBox: THREE.BoxHelper | null; envTex: THREE.Texture | null;
  } | null>(null);
  const [ready, setReady] = useState(false);
  const [hoverName, setHoverName] = useState<string | null>(null);
  const [buildTick, setBuildTick] = useState(0); // po přestavbě znovu navázat zvýraznění výběru
  const camLocal = useRef<{ rot: number; tilt: number; zoom: number; pan: { x: number; y: number } } | null>(null);
  const needRender = useRef(true);
  const fpsRef = useRef<HTMLDivElement>(null);
  // Tlačítka v liště (otočit, zoom, výchozí pohled) se propíšou do kamery.
  useEffect(() => {
    const c = camLocal.current;
    if (!c) return;
    c.rot = p.rot; c.tilt = p.tilt; c.zoom = p.zoom; c.pan = { ...p.pan };
  }, [p.rot, p.tilt, p.zoom, p.pan]);

  // Klíč, při jehož změně se scéna postaví znovu (rozložení, zaplnění regálů, poruchy, denní doba, špína).
  const sceneKey = useMemo(() => JSON.stringify({
    l: p.layout,
    s: p.products.map((x) => `${x.id}:${x.max > 0 ? Math.round((10 * x.shelf) / x.max) : 0}:${x.warehouse > 0 ? 1 : 0}`).join(","),
    e: p.equipment.filter((x) => x.broken).map((x) => x.id).join(","),
    h: p.hour >= 5 && p.hour < 8 ? "k" : "",
    b: p.hour >= 6 && p.hour < 19 ? "b" : "", ph: phaseOf(p.hour), op: p.hour >= 7 && p.hour < 21 ? 1 : 0,
    out: `${Math.min(24, p.state.carts ?? 0)}|${Math.round((p.state.snow ?? 0) / 10)}`,
    d: p.state.dirt.map((x) => x.id).join(","),
    o: p.openTills, sc: p.state.sco.length, bat: p.state.battery < 15,
  }), [p.layout, p.products, p.equipment, p.hour, p.state.dirt, p.openTills, p.state.sco.length, p.state.battery, p.state.carts, p.state.snow]);

  // Založení rendereru, kamery a světel (jednou).
  useEffect(() => {
    const wrap = wrapRef.current, host = hostRef.current;
    if (!wrap || !host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: live.current.quality !== "min", powerPreference: "high-performance" });
    } catch {
      live.current.onFail();
      return;
    }
    const hi = live.current.quality === "high";
    const qual = live.current.quality;
    // Ostrost podle toho, co se děje: při otáčení nižší rozlišení (plynulost), když mapa stojí, plné a vyhlazené.
    const dpr = window.devicePixelRatio || 1;
    const RES = hi ? { drag: Math.min(dpr, 1.25), live: Math.min(dpr, 1.5), still: Math.min(Math.max(dpr, 1.5), 2) }
      : qual === "low" ? { drag: 1, live: Math.min(dpr, 1.25), still: Math.min(Math.max(dpr, 1.5), 2) }
      : { drag: 0.65, live: 0.75, still: 2 };
    let res = RES.live;
    renderer.setPixelRatio(res);
    renderer.shadowMap.enabled = hi;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false; // stíny se spočítají jen po přestavbě scény, ne v každém snímku
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    let envTex: THREE.Texture | null = null;
    if (hi) try {
      const pm = new THREE.PMREMGenerator(renderer);
      envTex = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      (scene as unknown as { environmentIntensity?: number }).environmentIntensity = 0.5;
      pm.dispose();
    } catch { /* bez odrazů */ }
    const camera = new THREE.PerspectiveCamera(38, 1, 1, 420);
    const hemi = new THREE.HemisphereLight("#eaf2ff", "#8a8577", hi ? 0.7 : 1.6);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight("#fff4e0", 1.6);
    sun.castShadow = hi;
    sun.shadow.mapSize.set(1536, 1536);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);
    scene.add(sun.target);
    const people = new THREE.Group();
    scene.add(people);
    three.current = { renderer, scene, camera, sun, hemi, built: null, people, selBox: null, envTex };
    const resize = () => {
      const w = wrap.clientWidth, h = wrap.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    setReady(true);

    // Zákazníci a pokladní: jednoduché postavičky, chodí mezi body na prodejně.
    const bodyG = new THREE.CapsuleGeometry(0.2, 0.75, hi ? 4 : 2, hi ? 10 : 6);
    const PM = (color: string): THREE.Material => (hi ? new THREE.MeshStandardMaterial({ color, roughness: 0.75 }) : new THREE.MeshLambertMaterial({ color }));
    const SHIRTS = ["#e76f51", "#2a9d8f", "#457b9d", "#e9c46a", "#8e7dbe", "#f4a261", "#6c757d", "#d62828", "#264653", "#bc6c25"];
    const shirtM = SHIRTS.map((c) => PM(c));
    const staffM = PM("#1d4ed8");
    // Postava je jeden slitý kus s barvami ve vrcholech (nohy, tělo, ruce, hlava, vlasy) – jedna kreslicí operace na člověka.
    const merge2 = (BGU as unknown as { mergeGeometries?: (g: THREE.BufferGeometry[]) => THREE.BufferGeometry | null; mergeBufferGeometries?: (g: THREE.BufferGeometry[]) => THREE.BufferGeometry | null });
    const mergeP = merge2.mergeGeometries ?? merge2.mergeBufferGeometries;
    const personM = PM("#ffffff") as THREE.MeshLambertMaterial; personM.vertexColors = true;
    const personGeos = new Map<string, THREE.BufferGeometry>();
    const personGeo = (shirt: string, k: number, cart: boolean) => {
      const key = `${shirt}-${k}-${cart}`;
      const old = personGeos.get(key);
      if (old) return old;
      const parts: THREE.BufferGeometry[] = [];
      const add = (g: THREE.BufferGeometry, color: string, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0) => {
        g.scale(sx, sy, sz); g.rotateX(rx); g.translate(x, y, z);
        const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
        g.setAttribute("color", new THREE.BufferAttribute(a, 3));
        parts.push(g);
      };
      const skinC = ["#f1c9a5", "#e3b48c", "#f6d7bd"][k % 3], hair = ["#3a2618", "#1d1a18", "#b98d4f", "#7a4a2a", "#9b9b9b"][k % 5], trousers = ["#2b3442", "#3f4a5a", "#57503f", "#22262c"][k % 4];
      const cyl = () => new THREE.CylinderGeometry(0.5, 0.42, 1, 7);
      [-1, 1].forEach((s) => {
        add(cyl(), trousers, s * 0.09, 0.42, s * 0.05, 0.16, 0.8, 0.17);
        add(new THREE.BoxGeometry(1, 1, 1), "#1b1b1d", s * 0.09, 0.04, s * 0.05 + 0.04, 0.12, 0.08, 0.25);
        add(cyl(), shirt, s * 0.25, 1.1, cart ? 0.14 : 0, 0.11, 0.52, 0.12, cart ? -0.9 : 0);
        add(new THREE.SphereGeometry(0.5, 6, 4), skinC, s * 0.25, cart ? 0.95 : 0.82, cart ? 0.36 : 0, 0.1, 0.1, 0.1);
      });
      add(new THREE.SphereGeometry(0.5, 10, 7), shirt, 0, 1.1, 0, 0.44, 0.72, 0.29);
      add(new THREE.SphereGeometry(0.5, 9, 7), skinC, 0, 1.6, 0, 0.21, 0.26, 0.23);
      add(new THREE.SphereGeometry(0.5, 9, 6), hair, 0, 1.665, -0.025, 0.235, 0.2, 0.24);
      if (cart) {
        const bar = (x: number, y: number, z: number, w: number, h: number, d: number, c = "#aab2ba") => add(new THREE.BoxGeometry(1, 1, 1), c, x, y, z, w, h, d);
        bar(0, 0.98, 0.42, 0.5, 0.04, 0.04, "#c92a2a"); bar(0, 0.5, 0.86, 0.44, 0.02, 0.72);
        [0.62, 0.76, 0.9].forEach((y) => { [-1, 1].forEach((s) => bar(s * 0.24, y, 0.86, 0.02, 0.025, 0.8)); [0.46, 1.26].forEach((z) => bar(0, y, z, 0.5, 0.025, 0.02)); });
        [-1, 1].forEach((a) => [0.54, 1.18].forEach((z) => bar(a * 0.2, 0.27, z, 0.025, 0.46, 0.025)));
        ["#d64545", "#f2c94c", "#2f6fd6", "#6a994e"].forEach((c, i) => bar((i % 2 ? 1 : -1) * 0.1, 0.6, 0.68 + Math.floor(i / 2) * 0.32, 0.17, 0.18, 0.22, c));
      }
      const g = (mergeP && mergeP(parts)) || bodyG.clone();
      parts.forEach((x) => x.dispose());
      personGeos.set(key, g);
      return g;
    };
    const blobM = new THREE.MeshBasicMaterial({ map: cachedTex("shadow", shadowTex), color: "#000000", transparent: true, opacity: 0.8, depthWrite: false });
    const blobG = new THREE.PlaneGeometry(0.95, 0.85); blobG.rotateX(-Math.PI / 2);
    let personN = 0;
    const makePerson = (m: THREE.Material, cart = false) => {
      const g = new THREE.Group(), i = shirtM.indexOf(m);
      g.add(new THREE.Mesh(personGeo(i < 0 ? "#1d4ed8" : SHIRTS[i], personN++ % 7, cart), personM));
      const sh = new THREE.Mesh(blobG, blobM); sh.position.y = 0.09; g.add(sh);
      return g;
    };
    const crowd: { g: THREE.Group; tx: number; tz: number }[] = [];
    const queueG: THREE.Group[] = [];
    const cashiers: THREE.Group[] = [];

    // Kamera se při tažení mění jen tady (bez překreslování celé stránky); do lišty se uloží po puštění myši.
    const cam = { rot: live.current.rot, tilt: live.current.tilt, zoom: live.current.zoom, pan: { ...live.current.pan } };
    camLocal.current = cam;
    let commitT = 0;
    const commit = () => {
      window.clearTimeout(commitT);
      commitT = window.setTimeout(() => {
        const L = live.current;
        L.setRot(() => cam.rot); L.setTilt(() => cam.tilt); L.setZoom(() => cam.zoom); L.setPan(() => ({ ...cam.pan }));
      }, 150);
    };
    let lastFrame = 0, lastKey = "", slowSum = 0, slowN = 0, slowDone = false, pinsKey = "", lastCam = "", camAt = 0, moveAt = 0;
    const startedAt = performance.now();
    let hoverEv: PointerEvent | null = null, lastHover = 0;
    const ray = new THREE.Raycaster();
    const v2 = new THREE.Vector2();
    const tmp = new THREE.Vector3();
    let raf = 0;
    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick);
      const L = live.current;
      const t3 = three.current;
      if (!t3 || !t3.built || document.hidden) return;
      // nejvýš ~30 snímků za sekundu (úsporná kvalita 20) – víc hra nepotřebuje
      if (ts - lastFrame < (L.quality === "min" ? 48 : 32)) return;
      const dt = lastFrame ? ts - lastFrame : 33;
      lastFrame = ts;
      // měření plynulosti: když to průběžně nestíhá (pod ~22 snímků/s), kvalita se sníží o stupeň
      // (jednorázové zaseknutí stránky nad 250 ms se nepočítá, za to mapa nemůže)
      if (ts - startedAt > 2000 && dt < 250) { slowSum += dt; slowN++; }
      if (slowN >= 45) {
        const avg = slowSum / slowN;
        slowSum = 0; slowN = 0;
        if (fpsRef.current) fpsRef.current.textContent = `${Math.round(1000 / avg)} FPS`;
        if (avg > 45 && L.quality !== "min" && !slowDone) { slowDone = true; L.onSlow(); }
        // ani úsporná kvalita nestačí: v pohybu ještě ubere rozlišení (stojící obraz zůstane ostrý)
        if (avg > 90 && L.quality === "min" && RES.live > 0.5) { RES.drag = Math.max(0.45, RES.drag - 0.15); RES.live = Math.max(0.5, RES.live - 0.15); }
      }
      // hover (název pod myší) – nejvýš 8× za sekundu
      if (hoverEv && ts - lastHover > 120) { lastHover = ts; doHover(hoverEv); hoverEv = null; }
      const { W, D } = t3.built.bounds;
      // kamera podle otočení, náklonu a přiblížení
      const C = camLocal.current ?? cam;
      const az = (-C.rot * Math.PI) / 180, pol = (clamp(C.tilt, 15, 85) * Math.PI) / 180;
      const dist = (Math.max(W, D) * 1.17) / clamp(C.zoom, 0.3, 2.5);
      const rx = Math.cos(az), rz = -Math.sin(az); // vpravo na obrazovce
      const fx = Math.sin(az), fz = Math.cos(az); // k divákovi
      const k = 1 / (18 * C.zoom);
      const tx = W / 2 - rx * C.pan.x * k - fx * (C.pan.y - 10) * k;
      const tz = D / 2 - rz * C.pan.x * k - fz * (C.pan.y - 10) * k;
      camera.position.set(tx + dist * Math.sin(pol) * fx, dist * Math.cos(pol), tz + dist * Math.sin(pol) * fz);
      camera.lookAt(tx, 0, tz);
      camera.updateMatrixWorld(); // značky nad vybavením se počítají hned, musí sedět na nový pohled
      // stěny otočené k divákovi se sklopí (jako v The Sims), ať je vidět dovnitř
      let moving = false;
      t3.built.walls.forEach((w) => {
        const dot = (camera.position.x - w.cx) * w.nx + (camera.position.z - w.cz) * w.nz;
        const target = dot > 0 ? 0.08 : 1;
        if (Math.abs(target - w.mesh.scale.y) < 0.002) return;
        moving = true;
        w.mesh.scale.y += (target - w.mesh.scale.y) * 0.3;
        w.mesh.position.y = (WALL_H * w.mesh.scale.y) / 2;
      });
      // zákazníci
      const now = Date.now();
      const pts = L.walkPoints;
      const want = pts.length ? (L.quality === "min" ? Math.min(6, L.shoppers) : L.shoppers) : 0;
      while (crowd.length < want) { const g = makePerson(shirtM[crowd.length % shirtM.length], crowd.length % 5 < 3); people.add(g); const pt = pts[hashStr(`start${crowd.length}`) % pts.length]; g.position.set(pt.x, 0, pt.y); crowd.push({ g, tx: pt.x, tz: pt.y }); }
      while (crowd.length > want) { const c = crowd.pop(); if (c) people.remove(c.g); }
      crowd.forEach((c, i) => {
        const step = Math.floor((now / 1000 + i * 2.3) / 6);
        const pt = pts[(hashStr(`${i}-${step}`)) % pts.length];
        c.tx = pt.x; c.tz = pt.y;
        const dx = c.tx - c.g.position.x, dz = c.tz - c.g.position.z;
        const dd = Math.hypot(dx, dz);
        if (dd > 0.05) {
          const sp = Math.min(dd, 0.025);
          c.g.position.x += (dx / dd) * sp; c.g.position.z += (dz / dd) * sp;
          c.g.rotation.y = Math.atan2(dx, dz);
          c.g.position.y = Math.abs(Math.sin(now / 160 + i)) * 0.03;
          moving = true;
        }
      });
      // fronty a pokladní u otevřených pokladen
      const spots = t3.built.tillSpots.filter(Boolean);
      const open = Math.min(L.openTills, spots.length);
      const qNeed: { x: number; z: number }[] = [];
      for (let ti = 0; ti < open; ti++) {
        const n = Math.min(5, Math.floor(L.queueTotal / Math.max(1, open)) + (ti < L.queueTotal % Math.max(1, open) ? 1 : 0));
        for (let j = 0; j < n; j++) qNeed.push({ x: spots[ti].x + spots[ti].dirX * j, z: spots[ti].z + spots[ti].dirZ * j });
      }
      while (queueG.length < qNeed.length) { const g = makePerson(shirtM[(queueG.length * 3 + 1) % shirtM.length]); people.add(g); queueG.push(g); }
      while (queueG.length > qNeed.length) { const g = queueG.pop(); if (g) people.remove(g); }
      if (queueG.length) moving = true;
      queueG.forEach((g, i) => { g.position.x += (qNeed[i].x - g.position.x) * 0.08; g.position.z += (qNeed[i].z - g.position.z) * 0.08; g.rotation.y = Math.atan2(-spots[0].dirX, -spots[0].dirZ); });
      while (cashiers.length < open) { const g = makePerson(staffM); people.add(g); cashiers.push(g); }
      while (cashiers.length > open) { const g = cashiers.pop(); if (g) people.remove(g); }
      cashiers.forEach((g, i) => { g.position.set(spots[i].cashX, -0.25, spots[i].cashZ); g.rotation.y = spots[i].face; });
      // značky nad vybavením (HTML nad 3D)
      const cw = renderer.domElement.clientWidth, ch = renderer.domElement.clientHeight;
      const pk = `${camera.position.x.toFixed(2)}|${camera.position.y.toFixed(2)}|${camera.position.z.toFixed(2)}|${cw}|${ch}|${pinRefs.current.size}|${t3.built.root.uuid}`;
      if (pk !== pinsKey) { pinsKey = pk; t3.built.anchors.forEach((a) => {
        const el = pinRefs.current.get(a.id);
        if (!el) return;
        tmp.copy(a.pos).project(camera);
        if (tmp.z > 1 || tmp.x < -1.1 || tmp.x > 1.1 || tmp.y < -1.1 || tmp.y > 1.1) { el.style.display = "none"; return; }
        el.style.display = "block";
        el.style.transform = `translate(-50%, -100%) translate(${((tmp.x + 1) / 2) * cw}px, ${((1 - tmp.y) / 2) * ch}px)`;
      }); }
      // překreslit jen když se něco mění (kamera, lidé, stěny, přestavba)
      const camKey = `${C.rot.toFixed(2)}|${C.tilt.toFixed(2)}|${C.zoom.toFixed(3)}|${C.pan.x}|${C.pan.y}|${cw}|${ch}`;
      if (camKey !== lastCam) { lastCam = camKey; camAt = ts; }
      if (moving) moveAt = ts;
      const wantRes = ts - camAt < 220 ? RES.drag : ts - moveAt < 600 ? RES.live : RES.still;
      if (wantRes !== res) { res = wantRes; renderer.setPixelRatio(res); needRender.current = true; }
      const key = `${C.rot.toFixed(2)}|${C.tilt.toFixed(2)}|${C.zoom.toFixed(3)}|${C.pan.x}|${C.pan.y}|${cw}|${ch}|${t3.built.root.uuid}|${t3.selBox?.uuid ?? ""}`;
      if (!moving && key === lastKey && !needRender.current) return;
      lastKey = key; needRender.current = false;
      if (t3.selBox) t3.selBox.update();
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(tick);

    // Ovládání myší: táhnout = otáčet, pravé tlačítko / Shift = posun, kolečko = zoom, klik = výběr.
    let down: { x: number; y: number; btn: number; shift: boolean; moved: boolean } | null = null;
    const pickAt = (cx: number, cy: number) => {
      const t3 = three.current;
      if (!t3 || !t3.built) return null;
      const r = renderer.domElement.getBoundingClientRect();
      v2.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(v2, camera);
      const hits = ray.intersectObjects(t3.built.pickables, false);
      const order = (s: Sel3D) => (s?.type === "dirt" ? 0 : s?.type === "fixture" ? 1 : 2);
      const sels = hits.map((h) => h.object.userData.sel as Sel3D).filter(Boolean);
      return sels.sort((a, b) => order(a) - order(b))[0] ?? null;
    };
    const el = renderer.domElement;
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, btn: e.button, shift: e.shiftKey, moved: false }; };
    const onMove = (e: PointerEvent) => {
      if (down) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (!down.moved && Math.hypot(dx, dy) < 4) return;
        if (!down.moved) el.setPointerCapture(e.pointerId);
        down.moved = true;
        down.x = e.clientX; down.y = e.clientY;
        if (down.btn === 2 || down.shift) cam.pan = { x: cam.pan.x + dx, y: cam.pan.y + dy };
        else { cam.rot -= dx * 0.35; cam.tilt = clamp(cam.tilt - dy * 0.25, 15, 85); }
        return;
      }
      hoverEv = e;
    };
    const doHover = (e: PointerEvent) => {
      const s = pickAt(e.clientX, e.clientY);
      el.style.cursor = s && s.type !== "room" ? "pointer" : "grab";
      const L = live.current;
      const name = !s ? null : s.type === "fixture" ? L.layout.fixtures.find((f) => f.id === s.id)?.name ?? null
        : s.type === "room" ? L.layout.rooms.find((r) => r.id === s.id)?.name ?? null : "Špína na podlaze";
      setHoverName(name);
      if (tipRef.current) { const r = el.getBoundingClientRect(); tipRef.current.style.transform = `translate(${e.clientX - r.left + 14}px, ${e.clientY - r.top + 12}px)`; }
    };
    const onUp = (e: PointerEvent) => {
      if (down && !down.moved && down.btn === 0) live.current.onPick(pickAt(e.clientX, e.clientY));
      if (down?.moved) commit();
      down = null;
    };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); cam.zoom = clamp(cam.zoom * (e.deltaY > 0 ? 0.9 : 1.1), 0.35, 2.4); commit(); };
    const onCtx = (e: MouseEvent) => e.preventDefault();
    const onLeave = () => { hoverEv = null; setHoverName(null); };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("contextmenu", onCtx);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(commitT);
      ro.disconnect();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("contextmenu", onCtx);
      const t3 = three.current;
      if (t3?.built) t3.built.disposables.forEach((d) => d.dispose());
      [bodyG, staffM, personM, blobM, blobG, ...shirtM, ...personGeos.values()].forEach((d) => d.dispose());
      envTex?.dispose();
      camLocal.current = null;
      renderer.dispose();
      el.remove();
      three.current = null;
    };
  }, []);

  // Postavení (a přestavění) scény při změně dat.
  useEffect(() => {
    const t3 = three.current;
    if (!ready || !t3) return;
    // Přestavba je náročná – když se data mění rychle za sebou (doplňování, prodej), udělá se jednou za chvíli.
    const first = !t3.built;
    const run = () => {
      const t3 = three.current;
      if (!t3) return;
      let built: Built;
      try {
        built = buildScene(live.current, t3.renderer.capabilities.getMaxAnisotropy());
      } catch (err) {
        console.error("3D mapa:", err);
        live.current.onFail();
        return;
      }
      if (t3.built) { t3.scene.remove(t3.built.root); t3.built.disposables.forEach((d) => d.dispose()); }
      t3.scene.add(built.root);
      t3.built = built;
      t3.renderer.shadowMap.needsUpdate = true;
      needRender.current = true;
      // světlo a obloha podle denní doby (hra běží v reálném čase)
      // Uvnitř se svítí pořád stejně, venkovní materiály si tmu nesou samy (viz ext v buildScene).
      const ph = phaseOf(live.current.hour), hiQ = live.current.quality === "high";
      const sky = ph === "night" ? "#111a2b" : ph === "dusk" ? "#c9a794" : "#c3d9ea";
      t3.scene.background = new THREE.Color(sky);
      t3.scene.fog = new THREE.Fog(sky, 95, 230);
      const k = Number.parseInt(THREE.REVISION, 10) >= 155 ? 1 : 1 / Math.PI; // starší three.js má jiné jednotky světla
      t3.sun.intensity = (ph === "day" ? 2.1 : ph === "dusk" ? 1.9 : 1.6) * k * (hiQ ? 0.72 : 1);
      t3.sun.color.set(ph === "day" ? "#fff3df" : ph === "dusk" ? "#ffe9d0" : "#fdf6ea");
      t3.hemi.intensity = (hiQ ? 0.12 : 1.75) * k;
      const { W, D } = built.bounds;
      t3.sun.position.set(W / 2 - 18, 40, D / 2 + 22);
      t3.sun.target.position.set(W / 2, 0, D / 2);
      const s = Math.max(W, D) * 0.75;
      const cam = t3.sun.shadow.camera as THREE.OrthographicCamera;
      cam.left = -s; cam.right = s; cam.top = s; cam.bottom = -s; cam.near = 1; cam.far = 120;
      cam.updateProjectionMatrix();
      setBuildTick((n) => n + 1);
    };
    if (first) { run(); return; }
    const tm = window.setTimeout(run, 2500);
    return () => window.clearTimeout(tm);
  }, [ready, sceneKey]);

  // Zvýraznění vybraného kusu vybavení.
  useEffect(() => {
    const t3 = three.current;
    if (!ready || !t3 || !t3.built) return;
    if (t3.selBox) { t3.scene.remove(t3.selBox); t3.selBox.geometry.dispose(); (t3.selBox.material as THREE.Material).dispose(); t3.selBox = null; needRender.current = true; }
    const s = p.sel;
    if (s?.type !== "fixture") return;
    const hit = t3.built.pickables.find((o) => (o.userData.sel as Sel3D)?.id === s.id);
    if (!hit || !hit.parent) return;
    const bh = new THREE.BoxHelper(hit, 0x2463eb);
    t3.scene.add(bh);
    t3.selBox = bh;
    needRender.current = true;
  }, [ready, p.sel, buildTick]);

  const pins = p.layout.fixtures.map((f) => ({ f, m: p.markerInfo(f) })).filter((x): x is { f: MapFixture; m: Mark3D } => !!x.m);
  return (
    <div ref={wrapRef} style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <div ref={hostRef} style={{ position: "absolute", inset: 0 }} />
      {pins.map(({ f, m }) => (
        <div key={f.id} ref={(el) => { if (el) pinRefs.current.set(f.id, el); else pinRefs.current.delete(f.id); }}
          onClick={() => p.onPick({ type: "fixture", id: f.id })}
          style={{ position: "absolute", left: 0, top: 0, display: "none", cursor: "pointer", pointerEvents: "auto", zIndex: 2 }}>
          <span style={{ display: "inline-block", background: PIN[m.tone], color: "#fff", fontSize: 11, fontWeight: 800, padding: "2px 8px", borderRadius: 10, boxShadow: "0 2px 8px rgba(0,0,0,.35)", whiteSpace: "nowrap" }}>{m.text}</span>
          <div style={{ width: 2, height: 10, background: PIN[m.tone], margin: "0 auto" }} />
        </div>
      ))}
      <div ref={fpsRef} style={{ position: "absolute", right: 8, bottom: 8, zIndex: 4, fontSize: 10.5, color: "#344054", background: "rgba(255,255,255,.8)", padding: "2px 6px", borderRadius: 5, pointerEvents: "none" }}>…</div>
      <div ref={tipRef} style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none", zIndex: 3, display: hoverName ? "block" : "none", background: "rgba(16,24,40,.85)", color: "#fff", fontSize: 12, fontWeight: 600, padding: "3px 8px", borderRadius: 6, whiteSpace: "nowrap" }}>{hoverName}</div>
    </div>
  );
}

// Stránka se překresluje každou sekundu (hodiny) – 3D mapa jen když se změní něco, co je v ní vidět.
const SAME: (keyof Props)[] = ["layout", "state", "products", "equipment", "day", "hour", "sel", "rot", "tilt", "zoom", "pan", "walkPoints", "shoppers", "openTills", "queueTotal", "quality", "pinKey"];
export default memo(Store3D, (a, b) => SAME.every((k) => a[k] === b[k]));