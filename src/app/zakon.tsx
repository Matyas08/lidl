"use client";

/* Zákon a mzdy: čísla a pravidla platná od 1. 1. 2027 na jednom místě, výpočet mzdy, pracovněprávní dokumenty,
   evidence tržeb (EET 2.0), nejnižší cena za 30 dní a regál po minimální trvanlivosti.
   Soubor sám nic neukládá – data a účinky drží page.tsx. Až se zákon změní, stačí upravit čísla v LAW. */

import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";

/* ======================= Čísla ze zákona (rok 2027) ======================= */
export const LAW = {
  minMonth: 24900, minHour: 148.3, // minimální mzda při 40 h týdně
  dppLimit: 12500, dpcLimit: 5000, // od kolika se z dohody platí pojistné
  socEmp: 0.071, healthAll: 0.135, levy: 0.338, // zaměstnanec soc., celé zdravotní, odvody zaměstnavatele
  tax: 0.15, taxHigh: 0.23, taxFrom: 154989, credit: 2570, student: 335,
  red: [301.53, 452.2, 904.23], // hodinové redukční hranice náhrady mzdy při nemoci
  sickDays: 14, sickRate: 0.6,
  keep: 14778, keepFull: 32840, // nezabavitelná částka a hranice, nad kterou se sráží bez omezení
  weekFull: 40, otWeek: 8, otYear: 150, shiftMax: 12, restDay: 11, restWeek: 35,
  ot: 0.25, night: 0.1, weekend: 0.1, holiday: 1,
  dohodaWeek: 20, dohodaMinH: 80, dohodaMinDays: 28, leaveWeeks: 4,
  eetHours: 48, info: 7, rosterDays: 14,
  internShare: 0.3, // žák na praxi: odměna aspoň 30 % minimální mzdy
} as const;
export const LAW_YEAR = 2027;

const r2 = (n: number) => Math.round(n * 100) / 100;
const kc = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")} Kč`;
const kc2 = (n: number) => `${n.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kč`;
const ht = (n: number) => r2(n).toLocaleString("cs-CZ");
const esc = (s: string | number) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pl = (n: number, a: string, b: string, c: string) => `${n} ${n === 1 ? a : n >= 2 && n <= 4 ? b : c}`;

// Odpracovaný čas bez pauzy: kdo je v práci déle než 6 h (mladiství 4,5 h), má 30 min pauzu, která se neplatí.
export const netHours = (span: number, minor = false) => (span > (minor ? 4.5 : 6) ? r2(span - 0.5) : span);
export const minMonthFor = (uv: number) => Math.ceil((LAW.minMonth * uv) / LAW.weekFull);
export const underMin = (e: { contract: string; uv: number; salary: number; rate: number }) => (e.contract === "HPP" ? e.salary < minMonthFor(e.uv) : e.rate < LAW.minHour);
// Dovolená z dohody v hodinách: celé násobky 20 h / 52 × 20 h × 4 týdny, aspoň 80 h práce a 28 dní trvání.
export const dohodaLeaveH = (hours: number, days: number) =>
  hours < LAW.dohodaMinH || days < LAW.dohodaMinDays ? 0 : Math.ceil((Math.min(52, Math.floor(hours / LAW.dohodaWeek)) / 52) * LAW.dohodaWeek * LAW.leaveWeeks);
// Redukovaný hodinový výdělek pro náhradu mzdy při nemoci.
export const redHour = (h: number) => {
  const [a, b, c] = LAW.red;
  return Math.min(h, a) * 0.9 + Math.max(0, Math.min(h, b) - a) * 0.6 + Math.max(0, Math.min(h, c) - b) * 0.3;
};
// Kolik jde na základě dohody nejvýš strhnout z čisté mzdy (jedna třetina nad nezabavitelnou částkou).
export const maxDeduct = (net: number) => {
  const rest = net - LAW.keep;
  return rest <= 0 ? 0 : Math.floor(Math.min(rest, LAW.keepFull) / 3) + Math.max(0, Math.floor(rest - LAW.keepFull));
};
// Čistá mzda z hrubé. insured = platí se pojistné, decl = podepsané prohlášení k dani.
export const netOf = (taxable: number, o: { insured: boolean; decl: boolean; student?: boolean }) => {
  const g = Math.max(0, taxable);
  const soc = o.insured ? Math.ceil(r2(g * LAW.socEmp)) : 0, health = o.insured ? Math.ceil(r2(Math.ceil(r2(g * LAW.healthAll)) / 3)) : 0;
  let tax: number;
  if (!o.decl && !o.insured) tax = Math.ceil(r2(Math.ceil(g) * LAW.tax)); // malá dohoda bez prohlášení: záloha 15 % ze samostatného základu
  else {
    const base = g > 100 ? Math.ceil(g / 100) * 100 : Math.ceil(g);
    tax = Math.ceil(r2(Math.min(base, LAW.taxFrom) * LAW.tax + Math.max(0, base - LAW.taxFrom) * LAW.taxHigh));
    if (o.decl) tax = Math.max(0, tax - LAW.credit - (o.student ? LAW.student : 0));
  }
  return { soc, health, tax, net: Math.round(g) - soc - health - tax };
};

/* ======================= Výpočet mzdy ======================= */
export type PayDay = { h: number; s: string; nt?: number; n?: number } | undefined;
export type PayIn = {
  kind: "HPP" | "DPP" | "DPČ" | "praxe";
  uv: number; salary: number; rate: number; // rate = průměrný hodinový výdělek
  base: number; first: number; last: number; // na kolik dní se dělí měsíční mzda, první a poslední den
  at: (d: number) => PayDay; weekday: (d: number) => number; holiday: (d: number) => boolean;
  employed: (d: number) => boolean; paused: (d: number) => boolean; vacOk: (d: number) => boolean; unpaid: (d: number) => boolean;
  plus: number; minus: number; deduct: number; // bonusy, odebrané ohodnocení, srážky podle podepsané dohody
  leaveH: number; vacOutH: number; // kolik hodin dovolené má brigádník k proplacení, nevyčerpaná dovolená při odchodu
  decl: boolean; student?: boolean;
};
export type PayOut = {
  hours: number; workDays: number; overtime: number; sickDays: number; vacationDays: number; unpaid: number;
  otPay: number; extraH: number; extraPay: number; nightH: number; night: number; weekend: number; holH: number; hol: number;
  basePay: number; sickPay: number; sickHours: number; stateSick: number; vacPay: number; vacOut: number; topup: number; bonus: number;
  taxable: number; gross: number; insured: boolean; levy: number; soc: number; health: number; tax: number; net: number;
  deduct: number; dedLeft: number; payout: number; total: number; avg: number;
};
export function calcPay(p: PayIn): PayOut {
  const HPP = p.kind === "HPP";
  let hours = 0, workDays = 0, employed = 0, ot = 0, extra = 0, night = 0, we = 0, hol = 0, sick = 0, unpaid = 0, vac = 0, sickCal = 0, sickH = 0, missedH = 0, stateSick = 0;
  const h = (d: number) => (d < 1 || !p.employed(d) ? 0 : p.at(d)?.h ?? 0);
  const quota = new Map<number, number>(); // kolik dní nemoci v týdnu ještě připadá na směny (nejvýš 5 pracovních dní)
  for (let d = p.first; d <= p.last; d++) {
    if (!p.employed(d) || p.paused(d)) continue;
    employed++;
    const a = p.at(d);
    if (!a) continue;
    hours += a.h;
    if (a.h - (a.n ?? 0) > 0) workDays++;
    night += a.nt ?? 0;
    if (p.weekday(d) >= 5) we += a.h;
    if (p.holiday(d)) hol += a.h;
    if (HPP && a.h > 0) {
      const mon = d - p.weekday(d);
      let run = 0;
      for (let x = mon; x < d; x++) run += h(x);
      ot += Math.max(0, run + a.h - LAW.weekFull) - Math.max(0, run - LAW.weekFull);
      const over = (n: number) => Math.max(0, Math.min(n, LAW.weekFull) - p.uv);
      extra += over(run + a.h) - over(run);
    }
    if (a.s === "Dovolená" && p.vacOk(d)) vac++;
    if (a.s === "Nemoc") {
      sick++;
      let i = 1;
      for (let x = d - 1; x >= 1 && i <= 400; x--) { if (p.paused(x)) continue; if (p.at(x)?.s !== "Nemoc") break; i++; }
      const no = p.unpaid(d), own = i <= LAW.sickDays;
      if (no) unpaid++;
      if (own && !no) sickCal++; else if (!own) stateSick++;
      if (HPP) {
        const mon = d - p.weekday(d);
        if (!quota.has(mon)) { let n = 5; for (let x = mon; x < mon + 7; x++) { const q = p.at(x); if (q && (q.h > 0 || q.s === "Dovolená")) n--; } for (let x = mon; x < p.first; x++) if (p.at(x)?.s === "Nemoc") n--; quota.set(mon, Math.max(0, n)); }
        const left = quota.get(mon)!;
        if (left > 0) { quota.set(mon, left - 1); missedH += p.uv / 5; if (own && !no) sickH += p.uv / 5; }
      }
    }
  }
  const rate = p.rate;
  let basePay: number, extraPay = 0, otPay = 0, vacPay = 0, floor: number;
  if (HPP) {
    const full = (p.salary / p.base) * employed;
    basePay = full - Math.min(full, missedH * rate);
    extraPay = extra * rate;
    otPay = ot * rate * (1 + LAW.ot);
    floor = Math.max(0, (minMonthFor(p.uv) / p.base) * employed - missedH * LAW.minHour);
  } else if (p.kind === "praxe") {
    basePay = hours * LAW.minHour * LAW.internShare;
    floor = 0;
  } else {
    basePay = hours * rate;
    vacPay = Math.min(vac * 8, p.leaveH) * rate;
    floor = hours * LAW.minHour;
  }
  const intern = p.kind === "praxe";
  const nightPay = intern ? 0 : night * rate * LAW.night, wePay = intern ? 0 : we * rate * LAW.weekend, holPay = intern ? 0 : hol * rate * LAW.holiday;
  const topup = Math.max(0, floor - (basePay - p.minus)); // doplatek do minimální mzdy (příplatky se do ní nepočítají)
  const vacOut = p.vacOutH * rate;
  const taxable = Math.max(0, basePay + extraPay + otPay + nightPay + wePay + holPay + vacPay + vacOut + p.plus - p.minus + topup);
  // Nemoc brigádníka: náhrada jen když je z dohody pojištěný. Hodiny podle průměru za 28 dní před nemocí.
  let sickPay = 0;
  const limit = p.kind === "DPP" ? LAW.dppLimit : LAW.dpcLimit;
  if (HPP) sickPay = sickH * redHour(rate) * LAW.sickRate;
  else if (!intern && sickCal > 0) {
    let s0 = p.last;
    for (let d = p.first; d <= p.last; d++) if (p.at(d)?.s === "Nemoc") { s0 = d; break; }
    while (s0 > 1 && p.at(s0 - 1)?.s === "Nemoc") s0--;
    let sum = 0, n = 0;
    for (let d = s0 - 28; d < s0; d++) if (d >= 1 && p.employed(d)) { sum += h(d); n++; }
    const avgH = n ? sum / n : 0;
    if (taxable >= limit || avgH * 30 * rate >= limit) { sickH = avgH * sickCal; sickPay = sickH * redHour(rate) * LAW.sickRate; }
  }
  const insured = HPP || (!intern && taxable >= limit);
  const n = intern ? { soc: 0, health: 0, tax: 0, net: Math.round(taxable) } : netOf(taxable, { insured, decl: p.decl, student: p.student });
  const net = n.net + Math.round(sickPay), ded = Math.min(p.deduct, maxDeduct(net)), levy = insured ? taxable * LAW.levy : 0;
  const R = Math.round;
  return {
    hours: r2(hours), workDays, overtime: r2(ot), sickDays: sick, vacationDays: vac, unpaid, otPay: R(otPay), extraH: r2(extra), extraPay: R(extraPay), nightH: r2(night), night: R(nightPay), weekend: R(wePay),
    holH: r2(hol), hol: R(holPay), basePay: R(basePay), sickPay: R(sickPay), sickHours: r2(sickH), stateSick, vacPay: R(vacPay), vacOut: R(vacOut), topup: R(topup), bonus: R(p.plus - p.minus),
    taxable: R(taxable), gross: R(taxable + sickPay), insured, levy: R(levy), soc: n.soc, health: n.health, tax: n.tax, net, deduct: R(ded), dedLeft: R(p.deduct - ded), payout: net - R(ded),
    total: R(taxable + sickPay + levy - ded), avg: r2(rate),
  };
}
// Přesčasy člověka od začátku roku (hodiny nad 40 v týdnu Po–Ne).
export const overtimeYear = (from: number, to: number, weekday: (d: number) => number, hours: (d: number) => number) => {
  let n = 0, run = 0;
  for (let d = Math.max(1, from - weekday(from)); d <= to; d++) {
    if (weekday(d) === 0) run = 0;
    const h = hours(d), o = Math.max(0, run + h - LAW.weekFull) - Math.max(0, run - LAW.weekFull);
    run += h;
    if (d >= from) n += o;
  }
  return r2(n);
};
// Nejdelší souvislé volno v týdnu (h): mezery mezi směnami, které do týdne zasahují. spans = [začátek, konec] v minutách.
export const longestRest = (spans: [number, number][], weekStart: number): number => {
  const a = weekStart, b = weekStart + 7 * 1440, l = [...spans].sort((x, y) => x[0] - y[0]);
  if (!l.some(([s]) => s >= a && s < b)) return 168;
  let best = 0, end = a - 7 * 1440;
  for (const [s, e] of [...l, [b + 7 * 1440, b + 7 * 1440] as [number, number]]) { if (s > a && end < b) best = Math.max(best, s - end); end = Math.max(end, e); }
  return Math.floor(best / 60);
};

/* ======================= Evidence tržeb – EET 2.0 ======================= */
export type EetDay = { n: number; sum: number; sent: number; late?: number };
export type EetState = { days: Record<string, EetDay>; queue: { abs: number; n: number; sum: number }[]; off?: { at: number; until: number; stuck?: boolean }; log: { abs: number; text: string }[] };
export const EMPTY_EET: EetState = { days: {}, queue: [], log: [] };
export type EetEv = { icon: string; tone: "green" | "red" | "gold"; title: string; text: string };
const eetNote = (s: EetState, abs: number, text: string): EetState => ({ ...s, log: [{ abs, text }, ...s.log].slice(0, 40) });
// Odešle všechno, co čeká. Co je starší než 48 hodin, je po lhůtě.
export const eetSend = (s: EetState, abs: number, who: string): EetState => {
  if (!s.queue.length) return { ...s, off: undefined };
  const days = { ...s.days };
  let n = 0, sum = 0;
  s.queue.forEach((q) => {
    const k = String(Math.floor((q.abs - 1) / 24) + 1), d = days[k] ?? { n: 0, sum: 0, sent: 0 }, late = abs - q.abs > LAW.eetHours;
    days[k] = { ...d, sent: d.sent + q.n, ...(late ? { late: (d.late ?? 0) + q.n } : {}) };
    n += q.n; sum += q.sum;
  });
  return eetNote({ ...s, days, queue: [], off: undefined }, abs, `Doodesláno ${pl(n, "tržba", "tržby", "tržeb")} za ${kc(sum)} (${who})`);
};
// Jedna hodina prodeje: tržby se odešlou hned, při výpadku čekají ve frontě.
export function eetTick(s0: EetState | undefined, x: { abs: number; day: number; n: number; sum: number; netDown?: boolean; lead?: string }): { s: EetState; ev: EetEv[] } {
  let s = s0 ?? EMPTY_EET;
  const ev: EetEv[] = [];
  if (s.off && !s.off.stuck && x.abs >= s.off.until) {
    if (Math.random() < 0.25) {
      s = eetNote({ ...s, off: { ...s.off, stuck: true } }, x.abs, "Spojení se vrátilo, ale fronta se neodeslala sama");
      ev.push({ icon: "⇪", tone: "red", title: "EET: tržby se samy neodeslaly", text: `Čeká ${pl(s.queue.reduce((n, q) => n + q.n, 0), "tržba", "tržby", "tržeb")}. Odešli je do 48 hodin (Dokumenty → Evidence tržeb)` });
    } else {
      const c = s.queue.reduce((n, q) => n + q.n, 0);
      s = eetSend(s, x.abs, "pokladna sama");
      ev.push({ icon: "✓", tone: "green", title: "EET: spojení zase funguje", text: `Pokladny doodeslaly ${pl(c, "tržbu", "tržby", "tržeb")}` });
    }
  }
  if (s.off?.stuck && x.lead && s.queue.length && x.abs - s.queue[0].abs >= 24) {
    s = eetSend(s, x.abs, x.lead);
    ev.push({ icon: "✓", tone: "gold", title: "EET: tržby doodeslal vedoucí", text: x.lead });
  }
  if (x.n > 0) {
    if (!s.off && (x.netDown || Math.random() < 0.004)) {
      s = eetNote({ ...s, off: { at: x.abs, until: x.abs + 1 + Math.floor(Math.random() * 5) } }, x.abs, "Výpadek spojení s finanční správou");
      ev.push({ icon: "⇪", tone: "red", title: "EET: výpadek spojení", text: "Prodávat můžeš dál, tržby se uloží a odešlou se po obnovení (nejpozději do 48 h)" });
    }
    const k = String(x.day), d = s.days[k] ?? { n: 0, sum: 0, sent: 0 }, sum = Math.round(x.sum);
    s = { ...s, days: { ...s.days, [k]: { ...d, n: d.n + x.n, sum: d.sum + sum, sent: d.sent + (s.off ? 0 : x.n) } }, queue: s.off ? [...s.queue, { abs: x.abs, n: x.n, sum }] : s.queue };
    const keys = Object.keys(s.days);
    if (keys.length > 62) s = { ...s, days: Object.fromEntries(keys.map(Number).sort((a, b) => b - a).slice(0, 60).map((q) => [String(q), s.days[String(q)]])) };
  }
  return { s, ev };
}
/* ======================= Trvanlivost a nejnižší cena ======================= */
// „Spotřebujte do“ = po datu se prodávat nesmí. „Minimální trvanlivost do“ = po datu jen odděleně a označené.
const DMT_CATS = ["Trvanlivé a koření", "Sladké a slané", "Nápoje", "TIKO"];
export const isDmt = (p: { category: string; shelfLife: number; rescue?: unknown }) => !p.rescue && DMT_CATS.includes(p.category) && p.shelfLife > 30;
export const dateWord = (p: { category: string; shelfLife: number }) => (p.category === "Drogerie" ? "" : p.category === "Ovoce a zelenina" || p.category === "Pečivo" ? "Prodat do" : isDmt(p) ? "Min. trvanlivost do" : "Spotřebujte do");
export type DmtItem = { id: string; pid: string; name: string; qty: number; price: number; from: number; sold: number };
export const DMT_PCT = 60, DMT_DAYS = 21;
// Rychle kazivé zboží informaci o nejnižší ceně mít nemusí.
export const lowExempt = (p: { category: string; shelfLife: number; rescue?: unknown }) => !!p.rescue || p.shelfLife <= 30 || ["Pečivo", "Ovoce a zelenina", "MASO", "MOPRO"].includes(p.category);
export type PriceLog = Record<string, [number, number][]>; // zboží → [den, cena], jen když se cena změnila
export const logPrices = (log: PriceLog, prods: { id: string; price: number }[], day: number): PriceLog | null => {
  let ch = false;
  const out: PriceLog = {};
  prods.forEach((p) => {
    const l = log[p.id] ?? [], last = l[l.length - 1];
    if (last && Math.abs(last[1] - p.price) < 0.005) { out[p.id] = l; return; }
    ch = true;
    const n: [number, number][] = [...l, [day, p.price]];
    // Starší úseky než 60 dní nejsou potřeba, poslední před hranicí ale zůstává.
    let i = 0; while (i < n.length - 1 && n[i + 1][0] <= day - 60) i++;
    out[p.id] = n.slice(i);
  });
  return ch || Object.keys(log).length !== Object.keys(out).length ? out : null;
};
// Nejnižší cena za 30 dní před začátkem slevy (při postupném zlevňování před první slevou).
export const low30 = (l: [number, number][] | undefined, full: number): number => {
  if (!l?.length) return full;
  let i = l.length - 1;
  while (i > 0 && l[i][1] < l[i - 1][1]) i--;
  if (i === l.length - 1) return full; // teď se nezlevňuje, nebo ještě není s čím srovnat
  const start = l[i + 1][0];
  let low = l[i][1];
  for (let k = i; k >= 0; k--) { low = Math.min(low, l[k][1]); if (l[k][0] <= start - 30) break; }
  return low;
};

/* ======================= Dokumenty ======================= */
export type DocEnv = { firm: string; ico: string; seat: string; boss: string; store: string; city: string; place: string; today: string }; // city = v kom, čem („V Českých Budějovicích dne“), place = 1. pád
export type DocEmp = {
  id: string; name: string; contract: "HPP" | "DPP" | "DPČ"; job: string; lead: boolean; uv: number; salary: number; rate: number;
  from: string; fromDay: number; until: string | null; probation: string | null; respDay?: number; respNo?: boolean; decl: boolean; student: boolean; intern?: { school: string; from: string; to: string };
  leaveText: string; under: boolean; deals: Deal[];
};
export type Deal = { id: string; day: number; date?: string; reason: string; damage: number; parts: number; per: number; ok: boolean };
const CSS_DOC = "body{font-family:Arial,sans-serif;margin:30px 36px;color:#101828;font-size:12.5px;line-height:1.5}h1{text-align:center;font-size:20px;margin:0 0 2px}h2{font-size:13px;margin:13px 0 3px}.n{color:#475467;text-align:center;margin:0 0 14px}p{margin:0 0 5px}ul{margin:3px 0 6px;padding-left:18px}table{width:100%;border-collapse:collapse;margin:6px 0 10px}th,td{border:1px solid #d0d5dd;padding:4px 7px;text-align:left}th{background:#f2f4f7}td.r,th.r{text-align:right}.pt{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:10px}.pt div{border:1px solid #98a2b3;padding:7px 10px}.sg{display:flex;justify-content:space-between;gap:60px;margin-top:46px}.sg span{flex:1;border-top:1px solid #344054;padding-top:4px;text-align:center;font-size:11.5px}.pg{page-break-after:always}@media print{body{margin:0}@page{size:A4;margin:14mm}}";
const page = (title: string, lead: string, body: string, left: string, right: string) => `<h1>${esc(title)}</h1><p class="n">${lead}</p>${body}<div class="sg"><span>${esc(left)}</span><span>${esc(right)}</span></div>`;
export const wrapDocs = (title: string, pages: string[]) => `<!DOCTYPE html><html lang="cs"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS_DOC}</style></head><body>${pages.map((p, i) => `<section class="${i < pages.length - 1 ? "pg" : ""}">${p}</section>`).join("")}</body></html>`;
const parties = (v: DocEnv, e: DocEmp) => `<div class="pt"><div><b>${esc(v.firm)}</b><br>IČO ${v.ico}, ${esc(v.seat)}<br>zastoupený: ${esc(v.boss)}, manažer prodejny ${esc(v.store)}</div><div><b>${esc(e.name)}</b><br>datum narození: ____________<br>bydliště: ________________________</div></div>`;
const tb = (rows: [string, string][]) => `<table>${rows.map(([a, b]) => `<tr><th style="width:34%">${esc(a)}</th><td>${b}</td></tr>`).join("")}</table>`;
const signL = (v: DocEnv) => `za zaměstnavatele – ${v.boss}`;

// Písemná informace (§ 37 u pracovního poměru, § 77a u dohod) – předává se do 7 dnů od nástupu.
export const infoDoc = (v: DocEnv, e: DocEmp) => {
  const H = e.contract === "HPP";
  return page(H ? "Informace o obsahu pracovního poměru" : "Informace o obsahu právního vztahu z dohody", `podle ${H ? "§ 37" : "§ 77a"} zákoníku práce · předává se nejpozději do ${LAW.info} dnů od nástupu`, parties(v, e) + tb([
    ["Druh a místo práce", `${esc(e.job)}, prodejna ${esc(v.store)}, ${esc(v.place)}. Totéž místo je pravidelným pracovištěm pro cestovní náhrady.`],
    ["Den nástupu a trvání", `${e.from}${e.until ? `, na dobu určitou do ${e.until}` : ", na dobu neurčitou"}`],
    ...(H ? [["Zkušební doba", e.probation ? `do ${e.probation}. Prodlužuje se o celé neodpracované směny.` : "už uplynula"] as [string, string]] : []),
    ["Pracovní doba", H ? `${e.uv} hodin týdně, rozvržená do směn (i o víkendu a večer). Rozpis směn je nejpozději ${LAW.rosterDays} dní předem.` : `podle rozpisu směn, nejvýš ${e.contract === "DPP" ? "300 hodin v kalendářním roce" : "20 hodin týdně v průměru"}. Rozpis nejpozději 3 dny předem, obvykle ${LAW.rosterDays} dní.`],
    ["Přestávky a odpočinek", `Po nejvýš 6 hodinách práce přestávka 30 minut, která se nepočítá do pracovní doby. Mezi směnami aspoň ${LAW.restDay} hodin, jednou týdně aspoň ${LAW.restWeek} hodin v kuse. Směna má nejvýš ${LAW.shiftMax} hodin.`],
    ...(H ? [["Přesčas", `Nařídit jde nejvýš ${LAW.otWeek} hodin týdně a ${LAW.otYear} hodin ročně. Příplatek ${LAW.ot * 100} % průměrného výdělku.`] as [string, string]] : []),
    ["Mzda nebo odměna", `${H ? `${kc(e.salary)} hrubého měsíčně` : `${kc2(e.rate)} hrubého za hodinu`}, splatná do 15. dne dalšího měsíce převodem na účet. Příplatky: noc ${LAW.night * 100} %, sobota a neděle ${LAW.weekend * 100} %, svátek ${LAW.holiday * 100} % průměrného výdělku.`],
    ["Dovolená", H ? `${LAW.leaveWeeks} týdny za rok, počítá se v hodinách podle odpracované doby.` : `Vzniká po ${LAW.dohodaMinDays} dnech trvání dohody a ${LAW.dohodaMinH} odpracovaných hodinách v roce.`],
    ["Skončení", H ? "Dohodou, výpovědí, okamžitým zrušením nebo ve zkušební době, vždy písemně. Výpovědní doba je 2 měsíce, u výpovědi podle § 52 písm. f) až h) 1 měsíc, a začíná dnem doručení. O neplatnost jde žalovat do 2 měsíců." : "Dohodou, nebo výpovědí i bez důvodu s 15denní výpovědní dobou, vždy písemně."],
    ["Odborný rozvoj", "Vstupní zaučení a povinná školení probíhají v pracovní době a platí je zaměstnavatel."],
    ["Pojištění a dohled", "Pojistné se odvádí České správě sociálního zabezpečení a zdravotní pojišťovně zaměstnance. Kolektivní smlouva uzavřená není."],
  ]) + `<p>V ${esc(v.city)} dne ${v.today}</p>`, signL(v), `převzal(a) – ${e.name}`);
};
// Mzdový výměr (§ 113 odst. 4) – předává se nejpozději v den, od kterého nová mzda platí.
export const wageDoc = (v: DocEnv, e: DocEmp) => page(e.contract === "HPP" ? "Mzdový výměr" : "Potvrzení výše odměny z dohody", e.contract === "HPP" ? "podle § 113 odst. 4 zákoníku práce" : "podle § 138 zákoníku práce", parties(v, e) + tb([
  ["Pozice", esc(e.job)], [e.contract === "HPP" ? "Základní mzda" : "Odměna", e.contract === "HPP" ? `${kc(e.salary)} hrubého měsíčně při ${e.uv} hodinách týdně` : `${kc2(e.rate)} hrubého za hodinu`],
  ["Zákonné minimum", e.contract === "HPP" ? `${kc(minMonthFor(e.uv))} měsíčně – ${e.under ? "<b>nesplněno, nutné zvýšit</b>" : "splněno"}` : `${kc2(LAW.minHour)} za hodinu – ${e.under ? "<b>nesplněno, nutné zvýšit</b>" : "splněno"}`],
  ...(e.contract === "HPP" ? [["Práce přesčas", `dosažená mzda a příplatek ${LAW.ot * 100} % průměrného výdělku`] as [string, string]] : []),
  ["Noční práce (22–6)", `příplatek ${LAW.night * 100} % průměrného výdělku`], ["Sobota a neděle", `příplatek ${LAW.weekend * 100} % průměrného výdělku`],
  ["Svátek", `dohodnutý příplatek ${LAW.holiday * 100} % průměrného výdělku místo náhradního volna`], ["Osobní ohodnocení a bonusy", "nenároková složka, přiznává ji manažer prodejny"], ["Splatnost", "do 15. dne následujícího měsíce, převodem na účet"],
]) + `<p>V ${esc(v.city)} dne ${v.today}</p>`, signL(v), `převzal(a) – ${e.name}`);
// Dohoda o odpovědnosti za svěřené hodnoty (§ 252).
export const respDoc = (v: DocEnv, e: DocEmp, date: string) => page("Dohoda o odpovědnosti za svěřené hodnoty", "podle § 252 a násl. zákoníku práce", parties(v, e) + `
<h2>1. Co je svěřeno</h2><p>Zaměstnanec přebírá k vyúčtování hotovost v pokladní zásuvce, ceniny a poukázky, které má během směny na pokladně. Přesnou částku potvrzuje při převzetí a odevzdání zásuvky.</p>
<h2>2. Odpovědnost</h2><p>Za schodek na svěřených hodnotách zaměstnanec odpovídá v plné výši. Odpovědnosti se zprostí úplně nebo zčásti, když prokáže, že schodek vznikl úplně nebo zčásti bez jeho zavinění.</p>
<h2>3. Povinnosti zaměstnavatele</h2><p>Zaměstnavatel zajistí uzamykatelnou zásuvku, vlastní přihlášení k pokladně, počítání hotovosti za přítomnosti zaměstnance a opravu závad, které brání řádnému hospodaření.</p>
<h2>4. Odstoupení</h2><p>Zaměstnanec může od dohody písemně odstoupit při převedení na jinou práci nebo na jiné pracoviště, při přeložení, nebo když zaměstnavatel do 15 dnů od písemného upozornění neodstraní závady v pracovních podmínkách.</p>
<h2>5. Náhrada schodku</h2><p>Srážet náhradu ze mzdy jde jen na základě samostatné písemné dohody uzavřené až po vzniku schodku.</p><p>V ${esc(v.city)} dne ${date}</p>`, signL(v), e.name);
// Dohoda o srážkách ze mzdy (§ 146 písm. b) – až po vzniku škody, s konkrétní částkou.
export const dealDoc = (v: DocEnv, e: DocEmp, d: Deal, date: string) => page("Dohoda o srážkách ze mzdy", "podle § 146 písm. b) zákoníku práce a § 2045 občanského zákoníku", parties(v, e) + tb([
  ["Důvod", esc(d.reason)], ["Výše škody", kc(d.damage)], ["Srážky", d.parts > 1 ? `${d.parts} měsíčních srážek, nejvýš ${kc(d.per)} měsíčně` : `jednorázově ${kc(d.damage)}`],
]) + `<p>Zaměstnanec škodu uznává co do důvodu i výše a souhlasí s tím, aby ji zaměstnavatel srážel z jeho čisté mzdy.</p><p>Zaměstnanci musí po srážce zůstat nezabavitelná částka (${kc(LAW.keep)} měsíčně u člověka bez vyživovaných osob) a ze zbytku jde srazit nejvýš jednu třetinu. Co se do limitu nevejde, přesouvá se na další měsíc.</p><p>Dohoda je vyhotovena ve dvou stejnopisech. V ${esc(v.city)} dne ${date}</p>`, signL(v), e.name);
// Oznámení výše škody (§ 263 odst. 3) – předává se do 1 měsíce od zjištění.
export const damageDoc = (v: DocEnv, e: DocEmp, x: { reason: string; amount: number; date: string }) => page("Oznámení o výši požadované náhrady škody", "podle § 263 odst. 3 zákoníku práce", parties(v, e) + `<p>Dne ${x.date} zjistil zaměstnavatel tuto škodu: <b>${esc(x.reason)}</b>.</p><p>Výše škody: <b>${kc(x.amount)}</b>.</p><p>${e.respDay != null ? "Zaměstnanec má uzavřenou dohodu o odpovědnosti za svěřené hodnoty, za schodek odpovídá v plné výši, pokud neprokáže, že ho nezavinil." : `Zaměstnanec nemá dohodu o odpovědnosti za svěřené hodnoty. Zavinění musí prokázat zaměstnavatel a u nedbalosti jde požadovat nejvýš 4,5násobek průměrného měsíčního výdělku (${kc((e.contract === "HPP" ? e.salary : e.rate * 80) * 4.5)}).`}</p><p>Zaměstnanec se může ke škodě písemně vyjádřit.</p><p>V ${esc(v.city)} dne ${v.today}</p>`, signL(v), `převzal(a) – ${e.name}`);
// Potvrzení o zaměstnání (§ 313).
export const leaveJobDoc = (v: DocEnv, e: DocEmp, x: { to: string; hours: number; how: string; deduct: string }) => page("Potvrzení o zaměstnání", "podle § 313 odst. 1 zákoníku práce", parties(v, e) + tb([
  ["Druh vztahu", e.contract === "HPP" ? "pracovní poměr" : e.contract === "DPP" ? "dohoda o provedení práce" : "dohoda o pracovní činnosti"], ["Trvání", `od ${e.from} do ${x.to}`], ["Druh konaných prací", esc(e.job)],
  ["Dosažená kvalifikace", "__________________________"], ["Odpracovaná doba", `${ht(x.hours)} hodin (evidovaná část)`], ["Srážky ze mzdy", esc(x.deduct)], ["Práce v I. a II. pracovní kategorii", "ne"],
]) + `<p>Průměrný výdělek a důvod skončení se uvádějí jen na žádost zaměstnance v odděleném potvrzení podle § 313 odst. 2.</p><p>V ${esc(v.city)} dne ${v.today}</p>`, signL(v), `převzal(a) – ${e.name}`)
  + `<div style="page-break-before:always"></div>` + page("Oddělené potvrzení pro Úřad práce", "podle § 313 odst. 2 zákoníku práce – vydává se na žádost zaměstnance", parties(v, e) + tb([
    ["Průměrný hodinový výdělek", kc2(e.contract === "HPP" ? e.salary / ((174 * e.uv) / 40) : e.rate)], ["Způsob skončení", esc(x.how)],
  ]), signL(v), `převzal(a) – ${e.name}`);
// Výpověď daná zaměstnancem (§ 50 a § 51, u dohody § 77).
export const resignDoc = (v: DocEnv, e: DocEmp, x: { day: string; last: string; probation?: boolean }) => page(x.probation ? "Zrušení pracovního poměru ve zkušební době" : e.contract === "HPP" ? "Výpověď z pracovního poměru" : `Výpověď dohody (${e.contract})`, x.probation ? "podle § 66 zákoníku práce" : e.contract === "HPP" ? "daná zaměstnancem podle § 50 zákoníku práce" : "daná zaměstnancem podle § 77 zákoníku práce",
  parties(v, e) + `<p>${x.probation ? `Tímto ruším pracovní poměr ve zkušební době ke dni <b>${x.last}</b>.` : `Tímto dávám výpověď. Výpovědní doba ${e.contract === "HPP" ? "2 měsíce" : "15 dnů"} začíná dnem doručení a končí dne <b>${x.last}</b>.`} Důvod se uvádět nemusí.</p><p>Doručeno zaměstnavateli dne <b>${x.day}</b>.</p>`, `převzal – ${v.boss}`, e.name);
// Smlouva o praxi žáka (§ 65 školského zákona).
export const internDoc = (v: DocEnv, e: DocEmp) => page("Smlouva o obsahu a rozsahu praktického vyučování", "podle § 65 odst. 2 zákona č. 561/2004 Sb., školský zákon", `<div class="pt"><div><b>${esc(v.firm)}</b><br>IČO ${v.ico}, ${esc(v.seat)}<br>pracoviště: prodejna ${esc(v.store)}</div><div><b>${esc(e.intern?.school ?? "škola")}</b><br>IČO ____________<br>zástupce: ____________________</div></div>` + tb([
  ["Žák", esc(e.name)], ["Termín", `${e.intern?.from ?? e.from} – ${e.intern?.to ?? e.until ?? ""}`], ["Činnosti", "doplňování zboží, péče o čerstvé zboží, práce v pekárně a obsluha zákazníků pod dohledem instruktora"],
  ["Rozsah", "nejvýš 8 hodin denně a 40 hodin týdně, ne mezi 22:00 a 6:00, bez přesčasů"], ["Přestávka a odpočinek", "30 minut nejdéle po 4,5 hodinách, mezi směnami aspoň 12 hodin"],
  ["Odměna za produktivní činnost", `${kc2(LAW.minHour * LAW.internShare)} za hodinu (nejméně 30 % minimální mzdy)`], ["Bezpečnost", "Žák je před začátkem proškolen o BOZP a požární ochraně. Nesmí sám obsluhovat pec, lis na karton ani elektrický paleťák a neprodává alkohol a tabák bez dohledu."],
]) + `<p>Nejde o pracovní poměr ani o dohodu, na žáka se přiměřeně použijí pravidla zákoníku práce o pracovní době, bezpečnosti a péči o mladistvé.</p><p>V ${esc(v.city)} dne ${v.today}</p>`, signL(v), "za školu");

// Papíry k nástupu (nástupní list): informace, mzdový výměr a dohoda o odpovědnosti.
export const hireDocs = (v: DocEnv, e: DocEmp) => [
  { label: "Informace a mzdový výměr", html: wrapDocs(`Nástup – ${e.name}`, [infoDoc(v, e), wageDoc(v, e)]) },
  ...(e.respNo ? [] : [{ label: "Odpovědnost za pokladnu", html: wrapDocs(`Odpovědnost – ${e.name}`, [respDoc(v, e, v.today)]) }]),
];
export type SlipRow = Partial<PayOut> & { id: string; name: string; contract: string; hours: number; gross: number; total: number; levy: number; workDays: number };
const slipLines = (r: SlipRow): [string, string, number][] => ([
  [r.contract === "HPP" ? "Základní mzda" : r.contract === "praxe" ? "Odměna žáka" : "Odměna za hodiny", r.contract === "HPP" ? "" : `${ht(r.hours)} h`, r.basePay ?? 0],
  ["Hodiny nad kratší úvazek", `${ht(r.extraH ?? 0)} h`, r.extraPay ?? 0], ["Přesčas (mzda + 25 %)", `${ht(r.overtime ?? 0)} h`, r.otPay ?? 0], ["Příplatek za noc 10 %", `${ht(r.nightH ?? 0)} h`, r.night ?? 0],
  ["Příplatek za víkend 10 %", "", r.weekend ?? 0], ["Příplatek za svátek 100 %", `${ht(r.holH ?? 0)} h`, r.hol ?? 0], ["Dovolená z dohody", `${r.vacationDays ?? 0} d`, r.vacPay ?? 0], ["Proplacená nevyčerpaná dovolená", "", r.vacOut ?? 0],
  ["Bonusy a ohodnocení", "", r.bonus ?? 0], ["Doplatek do minimální mzdy", "", r.topup ?? 0], ["Náhrada mzdy při nemoci (nedaní se)", `${ht(r.sickHours ?? 0)} h`, r.sickPay ?? 0],
] as [string, string, number][]).filter(([, , n], i) => i === 0 || Math.abs(n) >= 1);
// Výplatní páska (§ 142 odst. 5).
export const slipDoc = (v: DocEnv, r: SlipRow, month: string) => page("Výplatní páska", `${esc(month)} · ${esc(v.firm)} · prodejna ${esc(v.store)}`, `<p><b>${esc(r.name)}</b> · ${r.contract} · odpracováno ${ht(r.hours)} h v ${r.workDays} směnách${r.vacationDays ? ` · dovolená ${r.vacationDays} dní` : ""}${r.sickDays ? ` · nemoc ${r.sickDays} dní` : ""} · průměrný výdělek ${kc2(r.avg ?? 0)}/h</p>
<table><tr><th>Složka</th><th>Hodiny</th><th class="r">Částka</th></tr>${slipLines(r).map(([a, b, n]) => `<tr><td>${a}</td><td>${b}</td><td class="r">${kc(n)}</td></tr>`).join("")}<tr><th>Hrubá mzda</th><th></th><th class="r">${kc(r.gross)}</th></tr>
<tr><td>Sociální pojištění 7,1 %</td><td></td><td class="r">${r.soc ? "−" : ""}${kc(r.soc ?? 0)}</td></tr><tr><td>Zdravotní pojištění 4,5 %</td><td></td><td class="r">${r.health ? "−" : ""}${kc(r.health ?? 0)}</td></tr><tr><td>Záloha na daň po slevách</td><td></td><td class="r">${r.tax ? "−" : ""}${kc(r.tax ?? 0)}</td></tr><tr><th>Čistá mzda</th><th></th><th class="r">${kc(r.net ?? 0)}</th></tr>
${r.deduct ? `<tr><td>Srážka podle dohody</td><td></td><td class="r">−${kc(r.deduct)}</td></tr>` : ""}<tr><th>K výplatě na účet</th><th></th><th class="r">${kc(r.payout ?? r.net ?? 0)}</th></tr></table>
<p>Odvody zaměstnavatele: ${kc(r.levy)}. ${r.stateSick ? `Za ${pl(r.stateSick, "den", "dny", "dní")} nemoci od 15. dne vyplácí nemocenské ČSSZ. ` : ""}${r.insured === false && r.contract !== "praxe" ? "Z dohody se tento měsíc pojistné neplatí." : ""}</p>`, "mzdová účtárna", r.name);
// Evidence pracovní doby (§ 96).
export type EvRow = { date: string; from: string; to: string; h: number; night: number; note: string };
export const evidenceDoc = (v: DocEnv, name: string, contract: string, month: string, rows: EvRow[]) => page("Evidence pracovní doby", `podle § 96 zákoníku práce · ${esc(month)} · prodejna ${esc(v.store)}`, `<p><b>${esc(name)}</b> · ${contract}</p><table><tr><th>Den</th><th>Začátek</th><th>Konec</th><th class="r">Odpracováno</th><th class="r">Noc</th><th>Poznámka</th></tr>${rows.map((r) => `<tr><td>${r.date}</td><td>${r.from}</td><td>${r.to}</td><td class="r">${r.h ? `${ht(r.h)} h` : ""}</td><td class="r">${r.night ? `${ht(r.night)} h` : ""}</td><td>${esc(r.note)}</td></tr>`).join("")}<tr><th colspan="3">Celkem</th><th class="r">${ht(rows.reduce((n, r) => n + r.h, 0))} h</th><th class="r">${ht(rows.reduce((n, r) => n + r.night, 0))} h</th><th></th></tr></table><p>Přestávky 30 minut na jídlo a oddech nejsou započítané.</p>`, "za zaměstnavatele", name);

/* ======================= Obrazovky (Dokumenty) ======================= */
const box: CSSProperties = { border: "1px solid #e4e7ec", borderRadius: 12, padding: "11px 14px", background: "#fff", display: "grid", gap: 7 };
const small: CSSProperties = { color: "#667085", fontSize: 12.5 };
const rowS: CSSProperties = { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" };
const btn = (main = false): CSSProperties => ({ border: main ? 0 : "1px solid #d0d5dd", background: main ? "#003e85" : "#fff", color: main ? "#fff" : "#344054", borderRadius: 8, padding: "6px 10px", font: "inherit", fontSize: 12.5, fontWeight: 600, cursor: "pointer" });
const tag = (t: string, c: string) => <span style={{ fontSize: 11.5, fontWeight: 700, color: c, background: `${c}14`, border: `1px solid ${c}40`, borderRadius: 999, padding: "1px 8px", whiteSpace: "nowrap" }}>{t}</span>;
const OK = "#067647", BAD = "#b42318", WARN = "#b54708";
const sel: CSSProperties = { border: "1px solid #d0d5dd", borderRadius: 8, padding: "7px 9px", font: "inherit", fontSize: 13, background: "#fff", color: "#101828", maxWidth: "100%" };

export type LawItem = { label: string; ok: boolean; note: string; law: string; act?: { label: string; run: () => void } };
export type LawUi = {
  env: DocEnv; people: DocEmp[]; items: LawItem[]; print: (html: string) => void; date: (d: number) => string;
  onResp: (ids: string[]) => void; onDecl: (id: string, k: "decl" | "student", on: boolean) => void; onRaise: (id: string) => void;
  months: { id: number; name: string }[]; rows: (m: number) => SlipRow[]; evidence: (id: string, m: number) => EvRow[]; lawMonth: (m: number) => boolean;
  eet?: EetState; abs: number; absText: (abs: number) => string; onEet: () => void; started: boolean;
  dmt: DmtItem[];
};
export type LawFolder = "law" | "contracts" | "slips" | "eet";
export const LAW_FOLDERS: { id: LawFolder; name: string; note: string }[] = [
  { id: "law", name: "Zákonné povinnosti", note: "Co prodejna musí splnit a jestli to teď sedí – stejně to kontroluje inspektorát práce" },
  { id: "contracts", name: "Smlouvy a dohody", note: "Osobní spis každého člověka: informace, mzdový výměr, odpovědnost za pokladnu, srážky, praxe" },
  { id: "slips", name: "Výplatní pásky a evidence", note: "Výplatní pásky s čistou mzdou a evidence pracovní doby" },
  { id: "eet", name: "Evidence tržeb (EET)", note: "Odesílání tržeb finanční správě a výpadky – platí od 1. 1. 2027" },
];
export const lawBadge = (u: LawUi): Record<LawFolder, number> => ({
  law: u.items.filter((x) => !x.ok).length, contracts: u.people.filter((e) => e.under).length, slips: 0, eet: u.eet?.off?.stuck ? 1 : 0,
});
export const lawLive = (u: LawUi, f: LawFolder): { text: string; tone: "red" | "amber" | "ok" | "idle" } => {
  if (f === "law") { const bad = u.items.filter((x) => !x.ok); return bad.length ? { tone: "red", text: `${pl(bad.length, "věc nesedí", "věci nesedí", "věcí nesedí")}: ${bad[0].label}` } : { tone: "ok", text: "Všechno podle zákona ✓" }; }
  if (f === "contracts") { const n = u.people.filter((e) => !e.intern && e.respDay == null && !e.respNo).length; return n ? { tone: "amber", text: `${pl(n, "člověk nemá", "lidé nemají", "lidí nemá")} dohodu o odpovědnosti za pokladnu` } : { tone: "idle", text: `${pl(u.people.length, "osobní spis", "osobní spisy", "osobních spisů")}` }; }
  if (f === "slips") return { tone: "idle", text: "Pásky a evidence k tisku za každý měsíc" };
  if (!u.started) return { tone: "idle", text: "Začíná 1. 1. 2027" };
  if (u.eet?.off) { const n = u.eet.queue.reduce((a, q) => a + q.n, 0); return { tone: u.eet.off.stuck ? "red" : "amber", text: `${u.eet.off.stuck ? "Neodesláno" : "Výpadek"}, čeká ${pl(n, "tržba", "tržby", "tržeb")}` }; }
  return { tone: "ok", text: "Tržby se odesílají ✓" };
};
export function LawFolderView({ id, u }: { id: LawFolder; u: LawUi }) {
  return id === "law" ? <Duties u={u} /> : id === "contracts" ? <Files u={u} /> : id === "slips" ? <Slips u={u} /> : <Eet u={u} />;
}
function Duties({ u }: { u: LawUi }) {
  const P: [string, string][] = [
    ["Minimální mzda", `${kc(LAW.minMonth)} měsíčně, ${kc2(LAW.minHour)} za hodinu`], ["Pojistné z dohod", `DPP od ${kc(LAW.dppLimit)}, DPČ od ${kc(LAW.dpcLimit)} měsíčně`], ["Přesčas", `nad ${LAW.weekFull} h týdně, příplatek 25 %, nejvýš ${LAW.otWeek} h týdně a ${LAW.otYear} h ročně`],
    ["Příplatky", "noc 10 %, víkend 10 %, svátek 100 %"], ["Pauza", "30 min po nejvýš 6 h, neplatí se"], ["Odpočinek", `${LAW.restDay} h mezi směnami, ${LAW.restWeek} h v kuse týdně, směna nejvýš ${LAW.shiftMax} h`],
    ["Nemoc", `prvních ${LAW.sickDays} dní platí prodejna 60 % redukovaného výdělku, potom ČSSZ`], ["Brigádníci", `DPP 300 h ročně, DPČ průměr ${LAW.dohodaWeek} h týdně, dovolená po ${LAW.dohodaMinH} h a ${LAW.dohodaMinDays} dnech`], ["Výpovědní doba", "HPP 2 měsíce (z viny zaměstnance 1 měsíc), dohody 15 dní"], ["Srážka ze mzdy", `jen podle podepsané dohody, zaměstnanci zůstane aspoň ${kc(LAW.keep)}`],
  ];
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {u.items.map((x) => (
        <div key={x.label} style={{ ...box, borderColor: x.ok ? "#e4e7ec" : "#fda29b" }}>
          <div style={rowS}><b style={{ color: x.ok ? OK : BAD }}>{x.ok ? "✓" : "✕"}</b><strong style={{ flex: 1, minWidth: 180 }}>{x.label}</strong><span style={small}>{x.law}</span>{x.act && <button style={btn(!x.ok)} onClick={x.act.run}>{x.act.label}</button>}</div>
          <span style={{ fontSize: 13, color: x.ok ? "#475467" : BAD }}>{x.note}</span>
        </div>
      ))}
      <div style={box}><strong>Čísla, podle kterých hra počítá (2027)</strong>{P.map(([a, b]) => <div key={a} style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px", fontSize: 13, borderTop: "1px solid #f2f4f7", paddingTop: 5 }}><b style={{ minWidth: 130 }}>{a}</b><span style={{ color: "#475467" }}>{b}</span></div>)}</div>
    </div>
  );
}
function Files({ u }: { u: LawUi }) {
  const [q, setQ] = useState(""), [open, setOpen] = useState<string | null>(null);
  const no = u.people.filter((e) => !e.intern && e.respDay == null && !e.respNo);
  const list = u.people.filter((e) => e.name.toLowerCase().includes(q.trim().toLowerCase()));
  const P = (title: string, body: string) => u.print(wrapDocs(title, [body]));
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {no.length > 0 && <div style={{ ...box, background: "#fffaeb", borderColor: "#fedf89" }}><div style={rowS}><span style={{ flex: 1, minWidth: 220, fontSize: 13 }}><strong>{pl(no.length, "člověk ještě nemá", "lidé ještě nemají", "lidí ještě nemá")} dohodu o odpovědnosti za pokladnu.</strong> Bez ní musíš u manka prokázat, že za něj pokladní může.</span><button style={btn(true)} onClick={() => u.onResp(no.map((e) => e.id))}>Nabídnout všem k podpisu</button></div></div>}
      <input style={sel} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hledat člověka…" aria-label="Hledat člověka" />
      {list.map((e) => (
        <div key={e.id} style={box}>
          <div style={rowS}><strong style={{ flex: 1, minWidth: 160 }}>{e.name} <span style={{ ...small, fontWeight: 400 }}>{e.intern ? "praxe" : e.contract} · {e.job}</span></strong>
            {e.under && tag("pod minimální mzdou", BAD)}{e.intern ? tag("žák", WARN) : e.respDay != null ? tag("odpovědnost podepsaná", OK) : e.respNo ? tag("odpovědnost odmítl(a)", BAD) : tag("bez odpovědnosti", WARN)}
            <button style={btn()} aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>{open === e.id ? "Zavřít spis" : "Otevřít spis"}</button></div>
          {open === e.id && <EmpDocs e={e} u={u} P={P} />}
        </div>
      ))}
      {!list.length && <div className="empty-employees">Nikdo takový tu není.</div>}
    </div>
  );
}
function EmpDocs({ e, u, P }: { e: DocEmp; u: LawUi; P: (t: string, b: string) => void }) {
  if (e.intern) return <div style={rowS}><button style={btn(true)} onClick={() => P(`Praxe – ${e.name}`, internDoc(u.env, e))}>🖨 Smlouva o praxi se školou</button><span style={small}>Nejde o DPP. Žák nesmí na noční ani na přesčas.</span></div>;
  return (
    <>
      <div style={rowS}>
        <button style={btn()} onClick={() => P(`Informace – ${e.name}`, infoDoc(u.env, e))}>🖨 Informace {e.contract === "HPP" ? "o pracovním poměru" : "o dohodě"}</button>
        <button style={btn()} onClick={() => P(`Mzdový výměr – ${e.name}`, wageDoc(u.env, e))}>🖨 {e.contract === "HPP" ? "Mzdový výměr" : "Výše odměny"}</button>
        {e.respDay != null ? <button style={btn()} onClick={() => P(`Odpovědnost – ${e.name}`, respDoc(u.env, e, u.date(e.respDay!)))}>🖨 Dohoda o odpovědnosti</button> : <button style={btn(true)} onClick={() => u.onResp([e.id])}>{e.respNo ? "Nabídnout znovu odpovědnost" : "Podepsat odpovědnost za pokladnu"}</button>}
        {e.deals.filter((d) => d.ok).map((d) => <button key={d.id} style={btn()} onClick={() => P(`Srážky – ${e.name}`, dealDoc(u.env, e, d, u.date(d.day)))}>🖨 Srážky {kc(d.damage)}</button>)}
        {e.under && <button style={btn(true)} onClick={() => u.onRaise(e.id)}>Zvednout na minimální mzdu</button>}
      </div>
      <div style={{ ...rowS, gap: 14, fontSize: 13 }}>
        <label style={rowS}><input type="checkbox" checked={e.decl} onChange={(x) => u.onDecl(e.id, "decl", x.target.checked)} /> podepsané prohlášení k dani (sleva {kc(LAW.credit)})</label>
        <label style={rowS}><input type="checkbox" checked={e.student} disabled={!e.decl} onChange={(x) => u.onDecl(e.id, "student", x.target.checked)} /> student do 26 let (sleva {kc(LAW.student)})</label>
      </div>
      <span style={small}>Pracovní smlouva je v profilu člověka (📄 Smlouva). {e.leaveText}</span>
    </>
  );
}
function Slips({ u }: { u: LawUi }) {
  const [m, setM] = useState(u.months[0]?.id ?? 1), [open, setOpen] = useState<string | null>(null);
  const law = u.lawMonth(m), name = u.months.find((x) => x.id === m)?.name ?? "";
  const rows = u.rows(m).filter((r) => r.gross > 0 || r.hours > 0);
  const ev = (r: SlipRow) => evidenceDoc(u.env, r.name, r.contract, name, u.evidence(r.id, m));
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={rowS}><select style={sel} value={m} onChange={(e) => setM(Number(e.target.value))} aria-label="Měsíc">{u.months.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        {law && <button style={btn(true)} disabled={!rows.length} onClick={() => u.print(wrapDocs(`Výplatní pásky ${name}`, rows.map((r) => slipDoc(u.env, r, name))))}>🖨 Všechny pásky</button>}
        <button style={btn()} disabled={!rows.length} onClick={() => u.print(wrapDocs(`Evidence ${name}`, rows.map(ev)))}>🖨 Evidence všech</button></div>
      {!law && <span style={small}>Čistá mzda a výplatní pásky se počítají od ledna 2027. Starší měsíce zůstávají tak, jak se vyplatily.</span>}
      {!rows.length && <div className="empty-employees">Za tenhle měsíc zatím nikdo neodpracoval ani hodinu.</div>}
      {rows.map((r) => (
        <div key={r.id} style={box}>
          <div style={rowS}><strong style={{ flex: 1, minWidth: 160 }}>{r.name} <span style={{ ...small, fontWeight: 400 }}>{r.contract} · {ht(r.hours)} h</span></strong><span style={{ fontSize: 13 }}>hrubá {kc(r.gross)}{law ? <> · <b>na účet {kc(r.payout ?? 0)}</b></> : null}</span>
            {law && <button style={btn()} aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? "Skrýt" : "Rozpis"}</button>}{law && <button style={btn()} onClick={() => u.print(wrapDocs(`Páska ${r.name}`, [slipDoc(u.env, r, name)]))}>🖨 Páska</button>}<button style={btn()} onClick={() => u.print(wrapDocs(`Evidence ${r.name}`, [ev(r)]))}>🖨 Evidence</button></div>
          {open === r.id && law && <SlipTable r={r} />}
        </div>
      ))}
    </div>
  );
}
export function SlipTable({ r }: { r: SlipRow }) {
  const L = ({ a, b, c, s }: { a: string; b?: string; c: string; s?: boolean }) => <div style={{ display: "flex", gap: 10, justifyContent: "space-between", padding: "4px 0", borderTop: "1px solid #f2f4f7", fontWeight: s ? 700 : 400 }}><span>{a}{b ? <span style={small}> · {b}</span> : null}</span><span style={{ whiteSpace: "nowrap" }}>{c}</span></div>;
  return (
    <div style={{ fontSize: 13, color: "#344054" }}>
      {slipLines(r).map(([a, b, n]) => <L key={a} a={a} b={b} c={kc(n)} />)}<L a="Hrubá mzda" c={kc(r.gross)} s />
      <L a="Sociální pojištění" b="7,1 %" c={`${r.soc ? "−" : ""}${kc(r.soc ?? 0)}`} /><L a="Zdravotní pojištění" b="4,5 %" c={`${r.health ? "−" : ""}${kc(r.health ?? 0)}`} /><L a="Záloha na daň po slevách" c={`${r.tax ? "−" : ""}${kc(r.tax ?? 0)}`} />
      {!!r.deduct && <L a="Srážka podle dohody" c={`−${kc(r.deduct)}`} />}<L a="Na účet" c={kc(r.payout ?? r.net ?? 0)} s /><L a="Odvody zaměstnavatele" c={kc(r.levy)} />
      {!!r.stateSick && <span style={small}>Od 15. dne nemoci platí nemocenské ČSSZ ({pl(r.stateSick, "den", "dny", "dní")}).</span>}
    </div>
  );
}
function Eet({ u }: { u: LawUi }) {
  const s = u.eet ?? EMPTY_EET, wait = s.queue.reduce((n, q) => n + q.n, 0), first = s.queue[0];
  const days = Object.entries(s.days).map(([d, x]) => ({ d: Number(d), ...x })).sort((a, b) => b.d - a.d).slice(0, 31);
  if (!u.started) return <div className="empty-employees">Evidence tržeb začíná 1. ledna 2027. Od té doby se každá platba v prodejně (hotově i kartou) hned ohlásí finanční správě. Účtenka kvůli EET povinná není.</div>;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ ...box, borderColor: s.off ? "#fda29b" : "#a6f4c5", background: s.off ? "#fff5f4" : "#f6fef9" }}>
        <div style={rowS}><strong style={{ flex: 1, minWidth: 200 }}>{!s.off ? "✓ Spojení funguje, tržby odcházejí hned" : s.off.stuck ? "Spojení jede, ale tržby se neodeslaly" : "Výpadek spojení s finanční správou"}</strong>{wait > 0 && <button style={btn(true)} disabled={!s.off?.stuck} title={s.off?.stuck ? "" : "Jde to, až se obnoví spojení"} onClick={u.onEet}>Odeslat dávku ({wait})</button>}</div>
        {first && <span style={{ fontSize: 13 }}>Čeká {pl(wait, "tržba", "tržby", "tržeb")} za {kc(s.queue.reduce((n, q) => n + q.sum, 0))}. Nejstarší se musí odeslat do {u.absText(first.abs + LAW.eetHours)}.</span>}
        <span style={small}>Prodávat jde i při výpadku. Tržby se uloží a musí odejít nejpozději do 48 hodin od platby. Leden je pilotní měsíc.</span>
      </div>
      <div style={{ ...box, overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}><thead><tr>{["Den", "Tržeb", "Částka", "Odesláno", "Stav"].map((h) => <th key={h} style={{ textAlign: "left", padding: "5px 8px", borderBottom: "1px solid #d0d5dd", color: "#667085", fontSize: 12 }}>{h}</th>)}</tr></thead><tbody>
        {days.map((x) => <tr key={x.d}>{([u.date(x.d), x.n, kc(x.sum), x.sent, x.late ? tag(`${x.late} po lhůtě`, BAD) : x.sent < x.n ? tag("čeká", WARN) : tag("vše odesláno", OK)] as ReactNode[]).map((c, i) => <td key={i} style={{ padding: "5px 8px", borderBottom: "1px solid #f2f4f7" }}>{c}</td>)}</tr>)}
      </tbody></table>{!days.length && <span style={small}>Zatím žádná tržba.</span>}</div>
      {s.log.length > 0 && <div style={box}><strong>Co se dělo</strong>{s.log.slice(0, 10).map((l, i) => <div key={i} style={{ fontSize: 13 }}><span style={small}>{u.absText(l.abs)}</span> {l.text}</div>)}</div>}
    </div>
  );
}
export function DmtPanel({ items, date, onEnd }: { items: DmtItem[]; date: (d: number) => string; onEnd: (id: string) => void }) {
  return (
    <div className="panel subpage-panel" style={{ marginTop: 14 }}>
      <div className="panel-heading"><div><h2>Regál po minimální trvanlivosti</h2><p>Trvanlivé zboží, sladkosti, nápoje a mražené po datu minimální trvanlivosti jde dál prodávat, ale odděleně, označené a jen když je v pořádku. Ráno ho sem přesune směna, prodává se se slevou {DMT_PCT} % a po {DMT_DAYS} dnech jde zbytek potravinové bance. Zboží s datem „spotřebujte do“ (maso, mléčné) sem nesmí nikdy.</p></div></div>
      {!items.length ? <div className="empty-employees">Teď tu nic není.</div> : items.map((x) => (
        <div key={x.id} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid #edf0f4", fontSize: 13.5 }}><span style={{ flex: 1, minWidth: 200 }}><strong>{x.name}</strong><br /><small style={small}>PO MINIMÁLNÍ TRVANLIVOSTI · v regálu od {date(x.from)} · prodáno {x.sold} ks</small></span><span>{x.qty} ks · <b>{kc2(r2(x.price * (1 - DMT_PCT / 100)))}</b></span><button style={btn()} onClick={() => onEnd(x.id)}>Dát potravinové bance</button></div>
      ))}
    </div>
  );
}
