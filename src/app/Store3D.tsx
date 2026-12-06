"use client";

// Realistický 3D pohled na prodejnu (WebGL přes three.js): světla, stíny, odrazy, regály se skutečným zbožím,
// chladicí vitríny se sklem, pokladny s pásy, zákazníci a fronty. Data a rozložení posílá StoreMap.tsx.
// Stavěcí režim zůstává v jednodušším pohledu (StoreMap), tady se jen prohlíží a kliká.

import { memo, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import * as BGU from "three/examples/jsm/utils/BufferGeometryUtils.js";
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
// Podlaha: dlažba, beton, linoleum, asfalt – každá místnost má svou.
function floorTex(kind: RoomKind | "ground"): THREE.CanvasTexture {
  return canvasTex(256, 256, (g) => {
    const base: Record<string, string> = { plocha: "#e9e6df", vestibul: "#d7dbe0", sklad: "#bdb9b1", pucko: "#b2aea5", rampa: "#6f7276", pekarna: "#efe3cf", tomra: "#cfd8df", zazemi: "#d8e3d3", kancelar: "#c9b79c", ground: "#5d6166" };
    g.fillStyle = base[kind] ?? "#ddd";
    g.fillRect(0, 0, 256, 256);
    noise(g, 256, 256, kind === "ground" || kind === "rampa" || kind === "sklad" || kind === "pucko" ? 1600 : 700, 0.07);
    if (kind === "plocha" || kind === "vestibul" || kind === "pekarna" || kind === "tomra" || kind === "zazemi") {
      // dlaždice 2×2 v textuře (jedno opakování = 1 m), spáry
      g.strokeStyle = "rgba(90,90,90,.22)"; g.lineWidth = 2;
      for (let i = 0; i <= 2; i++) { g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, 256); g.stroke(); g.beginPath(); g.moveTo(0, i * 128); g.lineTo(256, i * 128); g.stroke(); }
      for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(120,110,100,${Math.random() * 0.06})`; g.beginPath(); g.arc(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 6, 0, 7); g.fill(); }
    } else if (kind === "kancelar") {
      g.strokeStyle = "rgba(80,55,30,.25)"; g.lineWidth = 2;
      for (let y = 0; y < 256; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); const off = (y / 32) % 2 ? 90 : 170; g.beginPath(); g.moveTo(off, y); g.lineTo(off, y + 32); g.stroke(); }
    } else if (kind === "sklad" || kind === "pucko") {
      g.strokeStyle = "rgba(60,60,60,.18)"; g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, 255); g.lineTo(256, 255); g.moveTo(255, 0); g.lineTo(255, 256); g.stroke();
      g.fillStyle = "rgba(230,190,40,.55)"; g.fillRect(0, 120, 256, 8); // žlutá čára (koridor)
    } else if (kind === "rampa") {
      g.fillStyle = "rgba(240,240,240,.6)"; g.fillRect(124, 0, 8, 256);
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
    g.fillStyle = "rgba(255,255,255,.12)"; g.fillRect(0, 0, 512, 10);
    g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle";
    if (lines.length === 1) { g.font = "bold 52px Arial, sans-serif"; g.fillText(lines[0], 256, 66, 490); }
    else { g.font = "bold 40px Arial, sans-serif"; g.fillText(lines[0], 256, 42, 490); g.font = "28px Arial, sans-serif"; g.fillText(lines[1], 256, 92, 490); }
  }, false);
}

/* ---------- Stavba scény ---------- */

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
  const std = (color: string, rough = 0.6, metal = 0) =>
    mat(`s-${color}-${rough}-${metal}`, () => M({ color, roughness: rough, metalness: metal }));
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
  const tex = (t: THREE.Texture) => { disposables.push(t); t.anisotropy = maxAniso; return t; };

  /* --- okolí: parkoviště a tráva --- */
  const groundT = tex(cachedTex("floor-ground", () => floorTex("ground")).clone());
  groundT.repeat.set((W + 60) / 3, (D + 60) / 3);
  const ground = mesh(geo(new THREE.PlaneGeometry(W + 60, D + 60)), M({ map: groundT, roughness: 0.95 }), W / 2, -0.02, D / 2, false);
  disposables.push(ground.material as THREE.Material);
  ground.rotation.x = -Math.PI / 2;
  root.add(ground);
  // parkovací čáry před vchodem
  const lineM = std("#f2f2f2", 0.8);
  for (let i = 0; i < 14; i++) block(root, 0.12, 0.01, 4.5, lineM, 16 + i * 2.6, -0.01, D + 6, false);

  /* --- místnosti: podlaha a stěny --- */
  const wallM = std("#f1f0ec", 0.9);
  const wallEdge = std("#c7cbd1", 0.7);
  layout.rooms.forEach((r: MapRoom, i) => {
    const t = tex(cachedTex(`floor-${r.kind}`, () => floorTex(r.kind)).clone());
    t.repeat.set(r.w / 2, r.d / 2);
    const fm = M({ map: t, roughness: r.kind === "plocha" || r.kind === "vestibul" ? 0.32 : 0.85, metalness: 0 });
    disposables.push(fm);
    const fl = mesh(geo(new THREE.PlaneGeometry(r.w, r.d)), fm, r.x + r.w / 2, 0.003 * (i + 1), r.y + r.d / 2, false);
    fl.rotation.x = -Math.PI / 2;
    fl.userData.sel = { type: "room", id: r.id };
    fl.userData.static = false;
    root.add(fl);
    pickables.push(fl);
    if (r.kind === "rampa") return;
    const t2 = 0.14;
    const sides = [
      { x: r.x + r.w / 2, z: r.y, w: r.w, d: t2, nx: 0, nz: -1 },
      { x: r.x + r.w / 2, z: r.y + r.d, w: r.w, d: t2, nx: 0, nz: 1 },
      { x: r.x, z: r.y + r.d / 2, w: t2, d: r.d, nx: -1, nz: 0 },
      { x: r.x + r.w, z: r.y + r.d / 2, w: t2, d: r.d, nx: 1, nz: 0 },
    ];
    sides.forEach((s) => {
      const g = new THREE.Group();
      g.position.set(s.x, 0, s.z);
      const wm = block(g, s.w, WALL_H, s.d, wallM, 0, 0, 0, false);
      wm.userData.static = false;
      block(g, s.w + 0.01, 0.12, s.d + 0.04, wallEdge, 0, 0, 0, false); // sokl
      root.add(g);
      walls.push({ mesh: wm, nx: s.nx, nz: s.nz, cx: s.x, cz: s.z });
    });
  });

  /* --- vybavení --- */
  const tills = layout.fixtures.filter((f) => f.kind === "kasa").sort((a, b) => a.x - b.x);
  const brokenOf = (f: MapFixture) => {
    const ids = f.equipIds ?? [];
    return p.equipment.some((e) => e.broken && (ids.includes(e.id) || (f.kind === "mopro" && e.id === "chl-mopro") || (f.kind === "maso" && e.id === "chl-maso") || (f.kind === "mrazak" && e.id === "mraz") || (f.kind === "pec" && e.id === "pec")));
  };
  const fill = (x: MapProduct) => (x.max > 0 ? clamp(x.shelf / x.max, 0, 1) : 0);

  // Zboží jako instance (jedna kreslicí operace na celý regál).
  type Item = { x: number; y: number; z: number; w: number; h: number; d: number; color: string; rotY?: number };
  const addItems = (parent: THREE.Object3D, items: Item[], g: THREE.BufferGeometry, rough = 0.55, metal = 0.05) => {
    if (!items.length) return;
    const m = mat(`inst-${rough}-${metal}`, () => M({ color: "#ffffff", roughness: rough, metalness: metal }));
    const im = new THREE.InstancedMesh(g, m, items.length);
    const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
    items.forEach((it, i) => {
      pos.set(it.x, it.y + it.h / 2, it.z);
      q.setFromAxisAngle(up, it.rotY ?? 0);
      sc.set(it.w, it.h, it.d);
      mx.compose(pos, q, sc);
      im.setMatrixAt(i, mx);
      col.set(it.color);
      col.offsetHSL(0, 0, (rnd01(`${it.x}-${it.z}-${it.y}`) - 0.5) * 0.08);
      im.setColorAt(i, col);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = true; im.receiveShadow = true;
    parent.add(im);
  };
  const unitBox = geo(new THREE.BoxGeometry(1, 1, 1));
  const unitCyl = geo(new THREE.CylinderGeometry(0.5, 0.5, 1, 10));
  const unitSph = geo(new THREE.SphereGeometry(0.5, 10, 8));

  // Rozdělí zboží do řad polic: vrací položky (krabičky) po délce L, hloubce dep a výškách levels.
  const stockRows = (list: MapProduct[], L: number, levels: number[], dep: number, across: number, slotW: number, shape: "box" | "bottle" | "auto" = "auto") => {
    const boxes: Item[] = [], bottles: Item[] = [];
    if (!list.length) return { boxes, bottles };
    const slotsPerRow = Math.max(1, Math.floor(L / slotW));
    // každé zboží dostane souvislý úsek – po řadách odspodu, aby to vypadalo jako planogram
    const total = slotsPerRow * levels.length;
    const per = Math.max(1, Math.floor(total / list.length));
    list.forEach((x, k) => {
      const start = k * per;
      const n = k === list.length - 1 ? total - start : per;
      const filled = x.shelf > 0 ? Math.max(1, Math.round(n * fill(x))) : 0;
      const hgt = 0.16 + rnd01(x.id) * 0.2;
      const bottle = shape === "bottle" || (shape === "auto" && x.category === "Nápoje");
      for (let s = 0; s < filled; s++) {
        const idx = start + s;
        const lv = Math.floor(idx / slotsPerRow);
        if (lv >= levels.length) break;
        const col = idx % slotsPerRow;
        const along = -L / 2 + (col + 0.5) * (L / slotsPerRow);
        const it: Item = { x: along, y: levels[lv], z: across, w: (L / slotsPerRow) * 0.86, h: bottle ? hgt + 0.1 : hgt, d: dep, color: packColor(x) };
        (bottle ? bottles : boxes).push(it);
      }
    });
    return { boxes, bottles };
  };
  // Položky jsou počítané podél osy x – u svislých kusů (d > w) se otočí.
  const orient = (g: THREE.Group, f: MapFixture) => { if (f.d > f.w) g.rotation.y = Math.PI / 2; };
  const L = (f: MapFixture) => Math.max(f.w, f.d);
  const Wd = (f: MapFixture) => Math.min(f.w, f.d);
  const bottleRows = (parent: THREE.Object3D, items: Item[]) => {
    // lahve: sloupky vedle sebe místo jedné krabice
    const out: Item[] = [];
    items.forEach((it) => {
      const n = Math.max(1, Math.round(it.w / 0.09));
      for (let i = 0; i < n; i++) out.push({ ...it, x: it.x - it.w / 2 + (i + 0.5) * (it.w / n), w: it.w / n * 0.8, d: Math.min(it.d, 0.09) });
    });
    addItems(parent, out, p.quality === "min" ? unitBox : unitCyl, 0.15, 0.0);
  };

  layout.fixtures.forEach((f: MapFixture) => {
    const kind = f.kind;
    if (kind === "kamion" && !(hour >= 5 && hour < 8)) return;
    const g = new THREE.Group();
    g.position.set(f.x + f.w / 2, 0, f.y + f.d / 2);
    const H = HEIGHT[kind];
    const len = L(f), wid = Wd(f);
    const inner = new THREE.Group(); // osa x = délka kusu
    orient(inner, f);
    g.add(inner);
    const list = p.productsOf(f);
    const broken = brokenOf(f);

    switch (kind) {
      case "regal": {
        // Gondola: sokl, středová stěna s perforací, 5 polic na obou stranách, cenovkové lišty, hlavička s cedulí.
        const shelfM = std("#e8e9eb", 0.5, 0.35);
        const backM = std("#d4d7db", 0.6, 0.3);
        block(inner, len, 0.12, wid, std("#9aa0a8", 0.5, 0.4));
        block(inner, len, H, 0.05, backM);
        const levels = [0.12, 0.5, 0.88, 1.26, 1.64];
        const dep = wid / 2 - 0.08;
        levels.forEach((ly) => [-1, 1].forEach((sd) => {
          block(inner, len, 0.025, dep, shelfM, 0, ly - 0.025, sd * (0.03 + dep / 2), false);
          block(inner, len, 0.035, 0.012, std("#ffffff", 0.6), 0, ly - 0.035, sd * (0.03 + dep), false); // cenovková lišta
        }));
        // díly regálu: každý díl má svůj úsek délky, zboží na obou stranách
        const dily = f.dily ?? [];
        const segs = dily.length ? dily.map((dl) => dl.ids.map((id) => list.find((x) => x.id === id)).filter((x): x is MapProduct => !!x)) : [list];
        const segL = len / Math.max(1, segs.length);
        const boxes: Item[] = [], bottles: Item[] = [];
        segs.forEach((items, si) => {
          [-1, 1].forEach((sd) => {
            const half = sd < 0 ? items.filter((_, k) => k % 2 === 0) : items.filter((_, k) => k % 2 === 1);
            const use = half.length ? half : items;
            const r = stockRows(use, segL - 0.04, levels, dep * 0.85, sd * (0.03 + dep / 2), 0.32);
            const off = -len / 2 + (si + 0.5) * segL;
            r.boxes.forEach((b) => boxes.push({ ...b, x: b.x + off }));
            r.bottles.forEach((b) => bottles.push({ ...b, x: b.x + off }));
          });
          if (si > 0) block(inner, 0.04, H, wid - 0.02, backM, -len / 2 + si * segL, 0, 0, false); // přepážka mezi díly
        });
        addItems(inner, boxes, unitBox);
        bottleRows(inner, bottles);
        // hlavička (čelo regálu) s cedulí
        const names = dily.map((d) => d.label).filter(Boolean).slice(0, 3).join(" · ");
        const st = cachedTex(`sign-${f.name}|${names}`, () => signTex([f.name, names || "Sortiment"]));
        const sm = M({ map: st, roughness: 0.6 });
        disposables.push(sm);
        const sign = mesh(geo(new THREE.PlaneGeometry(1.6, 0.4)), sm, 0, H + 0.55, 0, false);
        const holder = new THREE.Group();
        holder.add(sign);
        const back = sign.clone();
        back.rotation.y = Math.PI;
        holder.add(back);
        holder.rotation.y = f.d > f.w ? 0 : Math.PI / 2;
        g.add(holder);
        block(g, 0.02, 0.5, 0.02, darkSteel(), 0, H, 0, false);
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
        // nástěnná chladicí vitrína se skleněnými dveřmi a osvětlením
        const body = std("#f5f6f8", 0.35, 0.2);
        block(inner, len, 0.25, wid, std("#2f3640", 0.5, 0.5));
        block(inner, len, H - 0.25, 0.08, body, 0, 0.25, -wid / 2 + 0.04);
        block(inner, len, 0.3, wid, body, 0, H - 0.3, 0);
        block(inner, len, 0.06, 0.05, glow("#e9f6ff", 2.2), 0, H - 0.34, wid / 2 - 0.1, false);
        const levels = [0.3, 0.68, 1.06, 1.44];
        levels.forEach((ly) => block(inner, len, 0.02, wid - 0.25, std("#cfd6de", 0.3, 0.6), 0, ly - 0.02, -0.05, false));
        const r = stockRows(list, len - 0.1, levels, wid * 0.5, -0.05, 0.28);
        addItems(inner, r.boxes, unitBox);
        bottleRows(inner, r.bottles);
        // dveře: sklo + rámy každých 1,2 m
        const doors = Math.max(1, Math.round(len / 1.2));
        block(inner, len, H - 0.6, 0.02, glass(), 0, 0.28, wid / 2 - 0.02, false);
        for (let i = 0; i <= doors; i++) block(inner, 0.04, H - 0.6, 0.05, darkSteel(), -len / 2 + (i * len) / doors, 0.28, wid / 2 - 0.02, false);
        for (let i = 0; i < doors; i++) block(inner, 0.025, 0.5, 0.04, steel(), -len / 2 + ((i + 0.85) * len) / doors, 0.9, wid / 2 + 0.03, false);
        if (broken) block(inner, len, 0.04, 0.04, glow("#ff3b30", 2.5), 0, H - 0.05, wid / 2, false);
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
        const cols = Math.max(1, Math.floor((len - 0.2) / 0.22)), rows = Math.max(1, Math.floor((wid - 0.2) / 0.22));
        const total = cols * rows;
        const per = list.length ? Math.max(1, Math.floor(total / list.length)) : 0;
        list.forEach((x, k) => {
          const n = Math.max(0, Math.round(per * fill(x)));
          for (let s = 0; s < n; s++) {
            const idx = k * per + s;
            if (idx >= total) break;
            const c = idx % cols, rr = Math.floor(idx / cols);
            items.push({ x: -len / 2 + 0.1 + (c + 0.5) * ((len - 0.2) / cols), y: H - 0.4, z: -wid / 2 + 0.1 + (rr + 0.5) * ((wid - 0.2) / rows), w: 0.19, h: freezer ? 0.14 : 0.06, d: 0.19, color: packColor(x) });
          }
        });
        addItems(inner, items, unitBox, freezer ? 0.35 : 0.5);
        block(inner, len, 0.02, wid, glass(), 0, H, 0, false);
        if (!freezer) block(inner, len, 0.4, 0.02, glass(), 0, H, wid / 2 - 0.02, false); // přední sklo pultu
        if (broken) block(inner, len, 0.04, 0.04, glow("#ff3b30", 2.5), 0, H + 0.02, -wid / 2, false);
        break;
      }
      case "oz": {
        // stupňovitý stůl s bednami ovoce a zeleniny
        const wood = std("#a77b4f", 0.8);
        const crate = std("#c49a6c", 0.85);
        block(inner, len, 0.55, wid, std("#5b4636", 0.8));
        const tiers = [{ y: 0.55, z: wid / 2 - wid / 6, h: 0.0 }, { y: 0.72, z: 0, h: 0.17 }, { y: 0.9, z: -wid / 2 + wid / 6, h: 0.35 }];
        tiers.forEach((t) => block(inner, len, t.h + 0.02, wid / 3, wood, 0, 0.55, t.z, false));
        const fruit: Item[] = [];
        const nCr = Math.max(1, Math.floor(len / 0.6));
        const cw = len / nCr;
        tiers.forEach((t, ti) => {
          for (let c = 0; c < nCr; c++) {
            const x = list.length ? list[(c + ti * nCr) % list.length] : undefined;
            const cx = -len / 2 + (c + 0.5) * cw;
            block(inner, cw * 0.92, 0.14, wid / 3 * 0.9, crate, cx, t.y + 0.02, t.z, false);
            if (!x) continue;
            const amount = Math.round(fill(x) * 9);
            for (let s = 0; s < amount; s++) {
              const fx = cx - cw * 0.35 + (s % 3) * cw * 0.35, fz = t.z - wid / 9 + Math.floor(s / 3) * (wid / 9);
              fruit.push({ x: fx, y: t.y + 0.12, z: fz, w: 0.13, h: 0.12, d: 0.13, color: packColor(x) });
            }
          }
        });
        addItems(inner, fruit, unitSph, 0.5);
        block(inner, len, 0.03, 0.02, std("#ffffff", 0.6), 0, 0.58, wid / 2 + 0.01, false);
        break;
      }
      case "pecivo": {
        // pekařský regál se šikmými přihrádkami a pečivem
        block(inner, len, H, 0.05, std("#b5835a", 0.7), 0, 0, -wid / 2 + 0.03);
        const levels = [0.35, 0.7, 1.05, 1.4];
        const bread: Item[] = [];
        levels.forEach((ly, li) => {
          block(inner, len, 0.03, wid - 0.1, std("#d9b48a", 0.6), 0, ly, 0, false);
          block(inner, len, 0.12, 0.01, glass(), 0, ly, wid / 2 - 0.05, false);
          const n = Math.max(1, Math.floor(len / 0.18));
          for (let s = 0; s < n; s++) {
            const x = list.length ? list[(s + li * 3) % list.length] : undefined;
            if (!x || rnd01(`${f.id}-${li}-${s}`) > fill(x) + 0.05) continue;
            bread.push({ x: -len / 2 + (s + 0.5) * (len / n), y: ly + 0.03, z: (rnd01(`${s}-${li}`) - 0.5) * (wid * 0.4), w: 0.15, h: 0.07, d: 0.09, color: packColor(x), rotY: rnd01(`r${s}${li}`) * 3 });
          }
        });
        addItems(inner, bread, unitSph, 0.75);
        block(inner, len, 0.25, 0.04, std("#8b5a2b", 0.7), 0, H - 0.25, -wid / 2 + 0.06);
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
      case "akce": {
        // akční ostrov: palety s krabicemi, vyskládané zboží a žlutá cedule AKCE
        block(inner, len, 0.14, wid, std("#b8925a", 0.9));
        const boxes: Item[] = [];
        const cols = Math.max(1, Math.floor(len / 0.4)), rows = Math.max(1, Math.floor(wid / 0.4));
        let k = 0;
        for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
          const x = list.length ? list[k++ % list.length] : undefined;
          if (!x) continue;
          const stack = Math.max(0, Math.round(fill(x) * 3 + (x.warehouse > 0 ? 0.5 : 0)));
          for (let s = 0; s < stack; s++) boxes.push({ x: -len / 2 + (c + 0.5) * (len / cols), y: 0.14 + s * 0.3, z: -wid / 2 + (r + 0.5) * (wid / rows), w: len / cols * 0.9, h: 0.28, d: wid / rows * 0.9, color: s === stack - 1 ? packColor(x) : "#c49a6c" });
        }
        addItems(inner, boxes, unitBox, 0.8);
        const st = cachedTex("sign-akce", () => signTex(["AKCE", "Akční zboží z letáku"], "#f2c94c", "#7a1b1b"));
        const sm = M({ map: st, roughness: 0.6, side: THREE.DoubleSide });
        disposables.push(sm);
        const sign = mesh(geo(new THREE.PlaneGeometry(1.4, 0.35)), sm, 0, 1.75, 0, false);
        g.add(sign);
        block(g, 0.04, 1.6, 0.04, darkSteel(), 0, 0, 0, false);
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
        const idx = tills.findIndex((t) => t.id === f.id);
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
        const n = Math.max(1, Math.round(len / 1.5));
        for (let i = 0; i < n; i++) {
          const x = -len / 2 + (i + 0.5) * (len / n);
          block(inner, 0.6, 0.9, 0.55, std("#e9ecf0", 0.4, 0.3), x, 0, 0);
          block(inner, 0.05, 0.45, 0.05, darkSteel(), x, 0.9, -0.15);
          const scr = block(inner, 0.42, 0.3, 0.03, glow("#7fb7ff", 0.9), x, 1.25, -0.1, false);
          scr.rotation.x = -0.35;
          block(inner, 0.5, 0.04, 0.4, std("#30343a", 0.3, 0.5), x + 0.55, 0.85, 0);
          block(inner, 0.08, 0.12, 0.08, glow(p.state.sco.length && i === 0 ? "#f59e0b" : "#22c55e", 1.5), x, 1.5, -0.2, false);
        }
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
        const n = Math.max(1, Math.floor(len / 0.35));
        const wire = mat("wire", () => M({ color: "#c3c8ce", metalness: 0.9, roughness: 0.3, wireframe: true }));
        for (let i = 0; i < n; i++) {
          const x = -len / 2 + 0.3 + i * 0.3;
          block(inner, 0.55, 0.45, wid * 0.8, wire, x, 0.45, 0, false);
          block(inner, 0.04, 0.04, wid * 0.8, std("#d32f2f", 0.5), x - 0.3, 1.0, 0, false);
          [-1, 1].forEach((s) => block(inner, 0.06, 0.06, 0.06, std("#222", 0.8), x, 0, s * wid * 0.35, false));
        }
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
          block(parent, w, 0.14, d, std("#b8925a", 0.9), x, y, z);
          const stack: Item[] = [];
          const cols = 2, rows = 2;
          for (let s = 0; s < load; s++) for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
            if (rnd01(`${seed}${s}${c}${r}`) < 0.12 && s === load - 1) continue;
            stack.push({ x: x - w / 4 + c * (w / 2), y: y + 0.14 + s * 0.3, z: z - d / 4 + r * (d / 2), w: w / 2 * 0.94, h: 0.29, d: d / 2 * 0.94, color: ["#c49a6c", "#b8875a", "#d2a679"][(s + c + r) % 3] });
          }
          addItems(parent, stack, unitBox, 0.85);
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
        addItems(inner, bars, unitBox, 0.4, 0.7);
        break;
      }
      case "kamion": {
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
    const s = mesh(geo(new THREE.CircleGeometry(0.55, 20)), m, d.x, 0.04, d.y, false);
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

  /* --- stropní světla nad prodejnou (svítící pásy) --- */
  const lampM = glow("#fffaf0", 1.6);
  layout.rooms.filter((r) => r.kind === "plocha").forEach((r) => {
    for (let x = r.x + 3; x < r.x + r.w - 1; x += 5) block(root, 0.18, 0.05, r.d - 3, lampM, x, WALL_H - 0.1, r.y + r.d / 2, false);
  });

  void day;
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
      big.receiveShadow = true;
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
    b: p.hour >= 6 && p.hour < 19 ? "b" : "",
    d: p.state.dirt.map((x) => x.id).join(","),
    o: p.openTills, sc: p.state.sco.length, bat: p.state.battery < 15,
  }), [p.layout, p.products, p.equipment, p.hour, p.state.dirt, p.openTills, p.state.sco.length, p.state.battery]);

  // Založení rendereru, kamery a světel (jednou).
  useEffect(() => {
    const wrap = wrapRef.current, host = hostRef.current;
    if (!wrap || !host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: live.current.quality === "high", powerPreference: "high-performance" });
    } catch {
      live.current.onFail();
      return;
    }
    const hi = live.current.quality === "high";
    const qual = live.current.quality;
    renderer.setPixelRatio(hi ? Math.min(window.devicePixelRatio || 1, 1.5) : qual === "min" ? 0.75 : 1);
    renderer.shadowMap.enabled = hi;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false; // stíny se spočítají jen po přestavbě scény, ne v každém snímku
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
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
      pm.dispose();
    } catch { /* bez odrazů */ }
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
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
    const headG = new THREE.SphereGeometry(0.13, hi ? 14 : 8, hi ? 10 : 6);
    const PM = (color: string): THREE.Material => (hi ? new THREE.MeshStandardMaterial({ color, roughness: 0.75 }) : new THREE.MeshLambertMaterial({ color }));
    const skin = PM("#f1c9a5");
    const SHIRTS = ["#e76f51", "#2a9d8f", "#457b9d", "#e9c46a", "#8e7dbe", "#f4a261", "#6c757d", "#d62828", "#264653", "#bc6c25"];
    const shirtM = SHIRTS.map((c) => PM(c));
    const staffM = PM("#1d4ed8");
    const makePerson = (m: THREE.Material) => {
      const g = new THREE.Group();
      const b = new THREE.Mesh(bodyG, m); b.position.y = 0.6; g.add(b);
      const h = new THREE.Mesh(headG, skin); h.position.y = 1.32; g.add(h);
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
    let lastFrame = 0, lastKey = "", slowSum = 0, slowN = 0, slowDone = false, pinsKey = "";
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
      if (ts - startedAt > 2000) { slowSum += dt; slowN++; }
      if (slowN >= 45) {
        const avg = slowSum / slowN;
        slowSum = 0; slowN = 0;
        if (fpsRef.current) fpsRef.current.textContent = `${Math.round(1000 / avg)} FPS`;
        if (avg > 45 && L.quality !== "min" && !slowDone) { slowDone = true; L.onSlow(); }
      }
      // hover (název pod myší) – nejvýš 8× za sekundu
      if (hoverEv && ts - lastHover > 120) { lastHover = ts; doHover(hoverEv); hoverEv = null; }
      const { W, D } = t3.built.bounds;
      // kamera podle otočení, náklonu a přiblížení
      const C = camLocal.current ?? cam;
      const az = (-C.rot * Math.PI) / 180, pol = (clamp(C.tilt, 15, 85) * Math.PI) / 180;
      const dist = (Math.max(W, D) * 1.05) / clamp(C.zoom, 0.3, 2.5);
      const rx = Math.cos(az), rz = -Math.sin(az); // vpravo na obrazovce
      const fx = Math.sin(az), fz = Math.cos(az); // k divákovi
      const k = 1 / (18 * C.zoom);
      const tx = W / 2 - rx * C.pan.x * k - fx * (C.pan.y - 10) * k;
      const tz = D / 2 - rz * C.pan.x * k - fz * (C.pan.y - 10) * k;
      camera.position.set(tx + dist * Math.sin(pol) * fx, dist * Math.cos(pol), tz + dist * Math.sin(pol) * fz);
      camera.lookAt(tx, 0, tz);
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
      while (crowd.length < want) { const g = makePerson(shirtM[crowd.length % shirtM.length]); people.add(g); const pt = pts[crowd.length % pts.length]; g.position.set(pt.x, 0, pt.y); crowd.push({ g, tx: pt.x, tz: pt.y }); }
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
      [bodyG, headG, skin, staffM, ...shirtM].forEach((d) => d.dispose());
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
      const h = live.current.hour;
      const night = h < 6 || h >= 21;
      const dusk = !night && (h < 8 || h >= 18);
      t3.scene.background = new THREE.Color(night ? "#0e1726" : dusk ? "#f3c9a0" : "#cfe3f5");
      t3.scene.fog = new THREE.Fog(night ? "#0e1726" : dusk ? "#f3c9a0" : "#cfe3f5", 60, 160);
      t3.sun.intensity = night ? 0.25 : dusk ? 1.0 : 1.7;
      t3.sun.color.set(night ? "#9db4ff" : dusk ? "#ffc58f" : "#fff4e0");
      t3.hemi.intensity = (night ? 0.45 : 0.75) * (live.current.quality === "high" ? 1 : 2.1); // bez odrazů je potřeba víc světla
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