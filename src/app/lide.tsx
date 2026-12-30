"use client";
// Lidé a zábava: zaměstnanci a rozhovory (people), případy, výzvy, spoluhráčka, minihry a dění v týmu.
// Vzniklo spojením souborů: people, pripady, fun, cohrac, minigames, tym.
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { askConfirm } from "./design";

/* ======================= people ======================= */
// Lidé, etapa 3: rozhovory s volbami, kdo s kým může, učení prací, životní situace, příběhové linky a telefon.
// Tady jsou typy, generování situací a obrazovky. Co volba udělá s lidmi, směnami a penězi, provádí page.tsx (resolveTalk).


export type SkillKey = "pokladna" | "cerstvost" | "sklad" | "pekarna" | "spolehlivost";
export type Person = {
  id: string; name: string; contract: "HPP" | "DPP" | "DPČ"; status: string; position?: string; role?: string;
  performance: number; skills?: Partial<Record<SkillKey, number>>; salary: number; rate?: number;
};
export type Opt = { label: string; key: string; tone?: "good" | "bad" };
export type Talk = {
  id: string; day: number; at: number; channel: "talk" | "phone"; who: string; empId?: string; avatar: string;
  title: string; text: string; options: Opt[]; state: "open" | "ringing" | "missed" | "done"; result?: string;
  story?: string; data?: Record<string, string | number>;
};
export type Rel = { a: string; b: string; kind: "friends" | "conflict"; since: number; solved?: boolean; split?: boolean };
export type Story = {
  id: string; kind: "manko" | "kariera"; start: number; empId?: string; culprit?: string; suspects?: string[];
  step: number; next?: number; state: "běží" | "vyřešeno" | "neúspěch"; lost: number; log: { day: number; text: string }[]; accused?: string[];
};
export type PeopleState = {
  rel: Rel[]; mood: Record<string, number>; learn: Record<string, Partial<Record<SkillKey, number>>>;
  talks: Talk[]; stories: Story[]; seen: string[]; relSeeded?: boolean;
};
export const EMPTY_PEOPLE: PeopleState = { rel: [], mood: {}, learn: {}, talks: [], stories: [], seen: [] };
export const isPeople = (x: unknown) => !!x && typeof x === "object" && Array.isArray((x as PeopleState).talks) && Array.isArray((x as PeopleState).rel);

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()).slice(2));
const rnd = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const first = (name: string) => name.split(" ")[0];
const fem = (name: string) => /á$/.test(name.trim()) || /a$/.test(first(name));
const g = (name: string, m: string, f: string) => (fem(name) ? f : m); // rod: g(e.name, "byl", "byla")
const initials = (name: string) => name.split(" ").map((x) => x[0]).slice(0, 2).join("");
export const SKILL_NAME: Record<SkillKey, string> = { pokladna: "pokladna", cerstvost: "čerstvost", sklad: "sklad a doplňování", pekarna: "pekárna", spolehlivost: "spolehlivost" };

/* ---------- vztahy ---------- */

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; };
// Kdo s kým: pár dvojic kamarádů (pracují rychleji, ale víc kecají) a pár dvojic, které se nesnáší.
export function seedRelations(people: Person[], day: number, salt: string): Rel[] {
  const list = [...people].sort((a, b) => hash(salt + a.id) - hash(salt + b.id));
  const out: Rel[] = [];
  const used = new Set<string>();
  const take = (kind: Rel["kind"], n: number) => {
    for (let i = 0; i < list.length && n > 0; i++) for (let j = i + 1; j < list.length && n > 0; j++) {
      const a = list[i], b = list[j];
      if (used.has(a.id) || used.has(b.id)) continue;
      if (hash(`${salt}${kind}${a.id}${b.id}`) % 7 !== 0) continue;
      used.add(a.id); used.add(b.id);
      out.push({ a: a.id, b: b.id, kind, since: day });
      n--;
    }
  };
  take("friends", Math.max(2, Math.round(people.length / 7)));
  take("conflict", Math.max(1, Math.round(people.length / 10)));
  return out;
}

/* ---------- životní situace a rozhovory ---------- */

export function makeLifeTalk(e: Person, day: number, at: number, mood: number): Talk | null {
  const brig = e.contract !== "HPP";
  const base = { id: uid(), day, at, channel: "talk" as const, who: e.name, empId: e.id, avatar: initials(e.name), state: "open" as const };
  const pool: (() => Talk)[] = [];
  if (e.performance < 80) pool.push(() => ({ ...base, title: "Pozdní příchody", data: { kind: "late" },
    text: `${first(e.name)} ${g(e.name, "přišel", "přišla")} tento týden potřetí pozdě. Sedí u tebe v kanceláři a čeká, co řekneš.`,
    options: [{ label: "Udělit napomenutí", key: "late:warn", tone: "bad" }, { label: "Domluvit se po dobrém, ať se to nestává", key: "late:talk", tone: "good" }, { label: "Mávnout nad tím rukou", key: "late:ignore" }] }));
  if (brig) pool.push(() => ({ ...base, title: "Zkouškové", data: { kind: "exam" },
    text: `„Ahoj, začíná mi zkouškové. Mohl${g(e.name, "", "a")} bych na tři týdny chodit jen o víkendech? Jinak to nedám.“`,
    options: [{ label: "Jasně, jen víkendy", key: "exam:yes", tone: "good" }, { label: "Kompromis: středa + víkend", key: "exam:half" }, { label: "Ne, potřebuju tě i přes týden", key: "exam:no", tone: "bad" }] }));
  pool.push(() => ({ ...base, title: "Stěhování", data: { kind: "move" },
    text: `„Zítra se stěhuju, potřeboval${g(e.name, "", "a")} bych volno. Vím, že je to na poslední chvíli…“`,
    options: [{ label: "Dát volno (dovolená na zítřek)", key: "move:yes", tone: "good" }, { label: "Nejde to, potřebuju tě tu", key: "move:no", tone: "bad" }] }));
  if (!brig) pool.push(() => ({ ...base, title: "Nemocné dítě", data: { kind: "kid" },
    text: `„Malý má horečky, zítra s ním musím zůstat doma na OČR. Promiň.“`,
    options: [{ label: "V pořádku, uzdravte se", key: "kid:ok", tone: "good" }, { label: "Nejde zařídit hlídání?", key: "kid:no", tone: "bad" }] }));
  if (!brig && e.performance >= 80) pool.push(() => ({ ...base, title: "Chce přidat", data: { kind: "raise" },
    text: `„Dělám tu poctivě a ceny jdou nahoru. Šlo by přidat aspoň tisícovku?“`,
    options: [{ label: "Přidat 1 000 Kč měsíčně", key: "raise:yes", tone: "good" }, { label: "Slíbit to probrat u hodnocení", key: "raise:later" }, { label: "Teď to nejde", key: "raise:no", tone: "bad" }] }));
  if (mood >= 2) pool.push(() => ({ ...base, title: "Poděkování", data: { kind: "thanks" },
    text: `„Chtěl${g(e.name, "", "a")} jsem jen říct, že se tu teď pracuje fakt dobře. Díky.“`,
    options: [{ label: "To je hlavně vaše zásluha 🙂", key: "thanks:ok", tone: "good" }] }));
  return pool.length ? rnd(pool)() : null;
}

export function makeConflictTalk(a: Person, b: Person, day: number, at: number): Talk {
  return {
    id: uid(), day, at, channel: "talk", who: `${first(a.name)} a ${first(b.name)}`, empId: a.id, avatar: "⚡", state: "open", title: "Hádka na směně",
    data: { kind: "conflict", a: a.id, b: b.id },
    text: `${a.name} a ${b.name} se dnes na směně pohádali před zákazníky. Každý tvrdí, že za to může ten druhý. Spolu to prostě neumí.`,
    options: [{ label: "Promluvit si s oběma najednou", key: "conflict:talk", tone: "good" }, { label: "Dávat je na různé směny", key: "conflict:split" }, { label: "Ať si to vyřeší sami", key: "conflict:ignore", tone: "bad" }],
  };
}

/* ---------- telefon ---------- */

export function makeCall(opts: { day: number; at: number; tech: string; boss: string; staff: Person[]; tomorrowIds: string[] }): Talk {
  const base = { id: uid(), day: opts.day, at: opts.at, channel: "phone" as const, state: "ringing" as const };
  const sick = opts.staff.filter((e) => opts.tomorrowIds.includes(e.id));
  const kinds: (() => Talk)[] = [
    () => ({ ...base, who: "Centrála – cenotvorba", avatar: "🏢", title: "Přecenění", data: { kind: "centrala" },
      text: "„Dobrý den, jen avízo: v noci přijde přecenění drogerie, ráno prosím zkontrolujte cenovky.“",
      options: [{ label: "Rozumím, zařídíme", key: "call:ok", tone: "good" }] }),
    () => ({ ...base, who: "Servis chlazení", avatar: "🔧", title: "Pravidelná revize", data: { kind: "tech" },
      text: `„Dobrý den, zítra v osm bych přijel na revizi chlazení. Bude tam někdo, kdo mi otevře?“`,
      options: [{ label: "Ano, bude tam vedoucí", key: "call:ok", tone: "good" }, { label: "Zítra se to nehodí", key: "call:later" }] }),
    () => ({ ...base, who: opts.boss, avatar: "TB", title: "Tomáš volá", data: { kind: "boss" },
      text: "„Ahoj, jen rychle – jak to dneska vypadá s lidma? Chci vědět, jestli nebudeš potřebovat výpomoc na víkend.“",
      options: [{ label: "Zvládáme to, díky", key: "call:boss", tone: "good" }, { label: "Výpomoc by se hodila", key: "call:boss" }] }),
    () => ({ ...base, who: "Dopravce", avatar: "🚚", title: "Zpoždění kamionu", data: { kind: "truck" },
      text: "„Dobrý den, ranní kamion bude mít asi hodinu zpoždění, zavřená dálnice. Omlouvám se.“",
      options: [{ label: "Díky za info", key: "call:ok", tone: "good" }] }),
  ];
  if (sick.length) {
    const e = rnd(sick);
    kinds.push(() => ({ ...base, who: e.name, empId: e.id, avatar: initials(e.name), title: "Zítra nepřijdu", data: { kind: "sick" },
      text: `„Ahoj, je mi fakt zle, zítra asi nepřijdu. Hlásím to radši teď, ať to stihneš zařídit.“`,
      options: [{ label: "Dobře, uzdrav se", key: "call:sick:ok", tone: "good" }, { label: "Nešlo by to aspoň na půl dne?", key: "call:sick:ask", tone: "bad" }] }));
    kinds.push(kinds[kinds.length - 1]); // nemocní volají častěji
  }
  return rnd(kinds)();
}

/* ---------- příběhy ---------- */

export function startManko(cashiers: Person[], day: number): Story | null {
  if (cashiers.length < 2) return null;
  const suspects = [...cashiers].sort(() => Math.random() - 0.5).slice(0, 3);
  return { id: uid(), kind: "manko", start: day, culprit: rnd(suspects).id, suspects: suspects.map((s) => s.id), step: 0, state: "běží", lost: 0,
    log: [{ day, text: "Večerní uzávěrka: na pokladně č. 3 chybí peníze. Zatím to vypadá na chybu při vracení." }] };
}
// Stopa pro daný den vyšetřování (step = kolikátý den případu).
export function mankoClue(s: Story, nameOf: (id: string) => string): string | null {
  const c = s.culprit ?? "", others = (s.suspects ?? []).filter((x) => x !== c);
  const decoy = others[0] ?? c;
  switch (s.step) {
    case 1: return "Manko je pokaždé jen na pokladně č. 3 – ostatní pokladny sedí na korunu.";
    case 2: return `Storna za poslední dny: ${nameOf(c)} má třikrát víc storen než ostatní, ${nameOf(decoy)} pár navíc taky.`;
    case 3: return `Kamera: pokladnu č. 3 po 19:00 zavírají ${nameOf(c)} a ${nameOf(decoy)}.`;
    case 4: return `Den, kdy ${nameOf(c)} ${fem(nameOf(c)) ? "měla" : "měl"} volno, kasa č. 3 seděla.`;
    default: return null;
  }
}
export function startCareer(brig: Person, day: number): Story {
  return { id: uid(), kind: "kariera", start: day, empId: brig.id, step: 0, next: day, state: "běží", lost: 0,
    log: [{ day, text: `${brig.name} je šikovn${fem(brig.name) ? "á" : "ý"} a chce víc. Uvidíme, kam to dotáhne.` }] };
}
export function careerTalk(s: Story, e: Person, day: number, at: number): Talk | null {
  const base = { id: uid(), day, at, channel: "talk" as const, who: e.name, empId: e.id, avatar: initials(e.name), state: "open" as const, story: s.id };
  switch (s.step) {
    case 0: return { ...base, title: "Chce víc směn", data: { kind: "career", step: 0 },
      text: `„Hele, mě to tu fakt baví. Mohl${g(e.name, "", "a")} bych chodit víc? Klidně i ranní.“`,
      options: [{ label: "Jasně, dám ti víc směn", key: "career:more", tone: "good" }, { label: "Teď ne, je nás dost", key: "career:end", tone: "bad" }] };
    case 1: return { ...base, title: "Chce umět pokladnu", data: { kind: "career", step: 1 },
      text: `„Minulý týden jsem zaučil${g(e.name, "", "a")} nového brigádníka. Chtěl${g(e.name, "", "a")} bych umět i pokladnu – naučíš mě to?“`,
      options: [{ label: "Pošlu tě na školení pokladny", key: "career:till", tone: "good" }, { label: "Na to je ještě brzo", key: "career:end", tone: "bad" }] };
    case 2: return { ...base, title: "Na hlavní pracovní poměr?", data: { kind: "career", step: 2 },
      text: `„Končím školu a chtěl${g(e.name, "", "a")} bych tu zůstat napořád. Šlo by to na HPP?“`,
      options: [{ label: `Nabídnout ${fem(e.name) ? "jí" : "mu"} HPP (27 000 Kč)`, key: "career:hpp", tone: "good" }, { label: "Zatím zůstaň na dohodu", key: "career:end", tone: "bad" }] };
    case 3: return { ...base, title: "Chce vést lidi", data: { kind: "career", step: 3 },
      text: `„Myslím, že bych zvládl${g(e.name, "", "a")} vést směnu. Dáš mi šanci jako zástupce vedoucího?“`,
      options: [{ label: "Povýšit na zástupce vedoucího", key: "career:lead", tone: "good" }, { label: "Ještě ne, zkus to za pár týdnů", key: "career:wait" }] };
    default: return null;
  }
}

/* ---------- obrazovky ---------- */

const card = (extra?: React.CSSProperties): React.CSSProperties => ({ background: "#fff", border: "1px solid #e4e8ef", borderRadius: 14, padding: 14, ...extra });
const btn = (tone?: "good" | "bad", extra?: React.CSSProperties): React.CSSProperties => ({
  border: `1px solid ${tone === "good" ? "#0050aa" : tone === "bad" ? "#fda29b" : "#d0d5dd"}`, background: tone === "good" ? "#0050aa" : "#fff",
  color: tone === "good" ? "#fff" : tone === "bad" ? "#b42318" : "#344054", borderRadius: 10, padding: "10px 14px", font: "inherit", fontSize: 14, fontWeight: 700, cursor: "pointer", minHeight: 44, textAlign: "left", ...extra,
});
const Avatar = ({ t, big }: { t: Talk; big?: boolean }) => (
  <span aria-hidden="true" style={{ display: "grid", placeItems: "center", width: big ? 56 : 40, height: big ? 56 : 40, flex: `0 0 ${big ? 56 : 40}px`, borderRadius: "50%", background: t.channel === "phone" ? "#e8f0f9" : "#e8f0f9", color: "#0050aa", fontWeight: 800, fontSize: big ? 20 : 14 }}>{t.avatar}</span>
);

// Rozhovor / hovor: text a volby.
export function TalkModal({ talk, onPick, onClose }: { talk: Talk; onPick: (key: string) => void; onClose: () => void }) {
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 2500, background: "rgb(8 12 20 / 55%)", display: "flex", alignItems: "center", justifyContent: "center", padding: 14 }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-label={talk.title} style={{ ...card({ width: "min(520px, 100%)", padding: 20, borderRadius: 18, boxShadow: "0 30px 70px rgb(0 0 0 / 30%)" }) }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 12 }}>
          <Avatar t={talk} big />
          <div><div style={{ fontSize: 12, fontWeight: 800, color: "#667085", letterSpacing: ".06em" }}>{talk.channel === "phone" ? "📞 TELEFON" : "ROZHOVOR"}</div><div style={{ fontSize: 18, fontWeight: 800 }}>{talk.who}</div><div style={{ fontSize: 13, color: "#475467" }}>{talk.title}</div></div>
        </div>
        <p style={{ fontSize: 15, lineHeight: 1.55, color: "#101828", margin: "0 0 14px" }}>{talk.text}</p>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {talk.options.map((o) => <button key={o.key + o.label} style={btn(o.tone)} onClick={() => onPick(o.key)}>{o.label}</button>)}
          <button style={{ ...btn(undefined, { textAlign: "center", color: "#667085" }) }} onClick={onClose}>{talk.channel === "phone" ? "Zavěsit (vyřídím později)" : "Promluvit si později"}</button>
        </div>
      </div>
    </div>
  );
}

// Zvonící telefon vpravo dole. Když ho nezvedneš do 2 minut, je to zmeškaný hovor (zavolat jde zpátky).
export function PhoneRing({ call, onAnswer, onMiss }: { call: Talk; onAnswer: () => void; onMiss: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  const left = Math.max(0, 120 - Math.floor((Date.now() - call.at) / 1000));
  useEffect(() => { if (left <= 0) onMiss(); }, [left, onMiss]);
  return (
    <div className="phone-ring" role="alert">
      <span className="phone-ring-icon" aria-hidden="true">📞</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 800, opacity: 0.8, letterSpacing: ".06em" }}>ZVONÍ TELEFON · {left} s</div>
        <div style={{ fontWeight: 800 }}>{call.who}</div>
      </div>
      <button className="phone-btn ok" onClick={onAnswer} aria-label="Zvednout telefon">Zvednout</button>
      <button className="phone-btn no" onClick={onMiss} aria-label="Nechat zvonit">✕</button>
    </div>
  );
}

export type PeoplePageProps = {
  st: PeopleState; staff: Person[]; nameOf: (id: string) => string; day: number; dateOf: (d: number) => string;
  together: { a: string; b: string; kind: Rel["kind"]; when: string }[];
  onOpen: (id: string) => void; onCallBack: (id: string) => void; onAccuse: (storyId: string, empId: string) => void;
};
export function PeoplePage({ st, staff, nameOf, day, dateOf, together, onOpen, onCallBack, onAccuse }: PeoplePageProps) {
  const open = st.talks.filter((t) => t.state === "open");
  const missed = st.talks.filter((t) => t.state === "missed");
  const done = st.talks.filter((t) => t.state === "done").slice(-8).reverse();
  const stories = st.stories.filter((s) => s.state === "běží" || s.start > day - 14);
  const sec = (title: string, sub: string, body: React.ReactNode) => (
    <section className="panel" style={{ marginBottom: 16 }}><div className="panel-heading"><div><h2>{title}</h2><p>{sub}</p></div></div>{body}</section>
  );
  const moodOf = (id: string) => st.mood[id] ?? 0;
  const moodTxt = (m: number) => (m >= 2 ? "😊 spokojen/a" : m <= -3 ? "😠 naštvaný/á – hrozí výpověď" : m < 0 ? "😕 nespokojen/a" : "😐 v pohodě");
  const learning = staff.map((e) => ({ e, l: st.learn[e.id] ?? {} })).flatMap(({ e, l }) => (Object.keys(l) as SkillKey[]).map((k) => ({ e, k, v: l[k] ?? 0 })))
    .filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 8);
  return (
    <div>
      {sec(`Chtějí s tebou mluvit (${open.length})`, "Rozhodnutí mají následky: spokojenost lidí, výkon, směny, a když to přeženeš, i výpověď.",
        open.length ? <div style={{ display: "grid", gap: 8 }}>{open.map((t) => (
          <button key={t.id} onClick={() => onOpen(t.id)} style={{ ...card({ display: "flex", gap: 12, alignItems: "center", textAlign: "left", cursor: "pointer", font: "inherit" }) }}>
            <Avatar t={t} /><span style={{ flex: 1 }}><b>{t.who}</b> · {t.title}<br /><span style={{ fontSize: 12.5, color: "#667085" }}>{t.text.slice(0, 110)}{t.text.length > 110 ? "…" : ""}</span></span><span className="start-button" style={{ pointerEvents: "none" }}>Promluvit</span>
          </button>))}</div> : <div className="empty-employees">Nikdo teď nic nepotřebuje.</div>)}
      {missed.length > 0 && sec(`Zmeškané hovory (${missed.length})`, "Zavolej zpátky – vyřídíš to stejně, jen o chvíli později.",
        <div style={{ display: "grid", gap: 8 }}>{missed.map((t) => (
          <div key={t.id} style={{ ...card({ display: "flex", gap: 12, alignItems: "center" }) }}><Avatar t={t} /><span style={{ flex: 1 }}><b>{t.who}</b> · {t.title}<br /><span style={{ fontSize: 12, color: "#667085" }}>{dateOf(t.day)} {new Date(t.at).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}</span></span><button className="start-button" onClick={() => onCallBack(t.id)}>📞 Zavolat zpět</button></div>))}</div>)}
      {sec("Příběhy", "Delší linky na několik dní – sleduj stopy a rozhoduj.",
        stories.length ? <div style={{ display: "grid", gap: 12 }}>{stories.map((s) => (
          <div key={s.id} style={{ ...card({ borderColor: s.kind === "manko" ? "#fecdca" : "#b3cbe4", background: s.kind === "manko" ? "#fffbfa" : "#f5f8fc" }) }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <b style={{ fontSize: 16 }}>{s.kind === "manko" ? "🕵 Případ: manko na kase č. 3" : `⭐ Cesta nahoru: ${nameOf(s.empId ?? "")}`}</b>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: s.state === "běží" ? "#b54708" : s.state === "vyřešeno" ? "#067647" : "#b42318" }}>{s.state === "běží" ? `běží ${day - s.start + 1}. den` : s.state}{s.kind === "manko" && s.lost ? ` · ztráta ${s.lost.toLocaleString("cs-CZ")} Kč` : ""}</span>
            </div>
            <div style={{ margin: "8px 0", display: "grid", gap: 4 }}>{s.log.slice(-6).map((l, i) => <div key={i} style={{ fontSize: 13 }}><span style={{ color: "#98a2b3" }}>{dateOf(l.day)}</span> {l.text}</div>)}</div>
            {s.kind === "manko" && s.state === "běží" && (
              <div><div style={{ fontSize: 12, fontWeight: 800, color: "#667085", margin: "6px 0" }}>PODEZŘELÍ – KDO TO JE?</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{(s.suspects ?? []).map((id) => (
                  <button key={id} style={btn((s.accused ?? []).includes(id) ? undefined : "bad", { opacity: (s.accused ?? []).includes(id) ? 0.5 : 1 })} disabled={(s.accused ?? []).includes(id)}
                    onClick={async () => { if (await askConfirm(`Opravdu obvinit ${nameOf(id)}? Když to nebude on/ona, hodně to naštve.`)) onAccuse(s.id, id); }}>Obvinit: {nameOf(id)}</button>))}</div>
                <div style={{ fontSize: 12, color: "#667085", marginTop: 6 }}>Každý den přibude stopa. Čím dřív to vyřešíš, tím míň peněz zmizí – ale špatné obvinění poškodí vztahy.</div>
              </div>)}
          </div>))}</div> : <div className="empty-employees">Zatím se nic neděje. Příběhy přicházejí samy, zhruba jednou za pár týdnů.</div>)}
      {sec("Kdo s kým (ne)může", "Kamarádi spolu pracují rychleji, ale víc kecají. Lidé, kteří se nesnáší, se na směně hádají.",
        <div style={{ display: "grid", gap: 6 }}>
          {st.rel.map((r, i) => (
            <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 13.5, padding: "6px 0", borderTop: i ? "1px solid #f2f4f7" : undefined }}>
              <span style={{ fontSize: 18 }}>{r.kind === "friends" ? "🤝" : r.solved ? "🕊" : "⚡"}</span>
              <span style={{ flex: 1 }}><b>{nameOf(r.a)}</b> a <b>{nameOf(r.b)}</b> – {r.kind === "friends" ? "kamarádi" : r.solved ? "usmířeni" : r.split ? "nesnáší se (dávej je na jiné směny)" : "nesnáší se"}</span>
            </div>))}
          {together.length > 0 && <div style={{ marginTop: 8, padding: 10, borderRadius: 10, background: "#fffaeb", border: "1px solid #fedf89", fontSize: 13 }}>
            <b>Tento týden spolu na směně:</b>{together.map((t, i) => <div key={i}>{t.kind === "conflict" ? "⚡" : "🤝"} {nameOf(t.a)} + {nameOf(t.b)} – {t.when}</div>)}
          </div>}
        </div>)}
      {sec("Učí se prací", "Kdo dělá pořád stejnou práci, zlepšuje se v ní. Plný pruh = o úroveň lepší.",
        learning.length ? <div style={{ display: "grid", gap: 8 }}>{learning.map((x, i) => (
          <div key={i} style={{ display: "grid", gridTemplateColumns: "minmax(140px, 1fr) 140px 2fr", gap: 10, alignItems: "center", fontSize: 13 }}>
            <b>{x.e.name}</b><span style={{ color: "#667085" }}>{SKILL_NAME[x.k]} {x.e.skills?.[x.k] ?? "?"}/5</span>
            <div style={{ height: 8, borderRadius: 4, background: "#eef0f3" }}><div style={{ width: `${Math.round(x.v * 100)}%`, height: 8, borderRadius: 4, background: "#16a34a" }} /></div>
          </div>))}</div> : <div className="empty-employees">Učení se ukáže po prvních odpracovaných směnách.</div>)}
      {sec("Nálada lidí", "Mění se podle tvých rozhodnutí. Kdo je dlouho naštvaný, může dát výpověď.",
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{staff.filter((e) => moodOf(e.id) !== 0).sort((a, b) => moodOf(a.id) - moodOf(b.id)).map((e) => (
          <span key={e.id} style={{ fontSize: 12.5, padding: "4px 10px", borderRadius: 20, background: moodOf(e.id) < 0 ? "#fef3f2" : "#ecfdf3", color: moodOf(e.id) < 0 ? "#b42318" : "#067647", fontWeight: 600 }}>{first(e.name)} {e.name.split(" ")[1]?.[0]}. {moodTxt(moodOf(e.id))}</span>))}
          {staff.every((e) => moodOf(e.id) === 0) && <div className="empty-employees">Všichni jsou v pohodě.</div>}
        </div>)}
      {done.length > 0 && sec("Poslední rozhodnutí", "", <div style={{ display: "grid", gap: 4 }}>{done.map((t) => <div key={t.id} style={{ fontSize: 13 }}><b>{t.who}</b> ({t.title}): {t.result}</div>)}</div>)}
    </div>
  );
}

export const PEOPLE_CSS = `
.phone-ring{position:fixed;left:256px;bottom:92px;z-index:2400;display:flex;align-items:center;gap:10px;width:min(380px,calc(100vw - 24px));padding:12px 14px;border-radius:16px;background:#1d232b;color:#fff;box-shadow:0 16px 40px rgb(0 0 0/.35);animation:ringin .3s ease}
.phone-ring-icon{font-size:26px;animation:ringshake 1s infinite}
@keyframes ringshake{0%,100%{transform:rotate(0)}10%,30%{transform:rotate(-14deg)}20%,40%{transform:rotate(14deg)}50%{transform:rotate(0)}}
@keyframes ringin{from{transform:translateY(30px);opacity:0}}
.phone-btn{border:0;border-radius:10px;padding:10px 12px;font:inherit;font-weight:800;cursor:pointer;min-height:44px}
.phone-btn.ok{background:#1c7a46;color:#fff}.phone-btn.no{background:#c8102e;color:#fff;min-width:44px}
@media (max-width:900px){.phone-ring{left:12px;top:70px;bottom:auto}}
`;

/* ======================= pripady ======================= */
/* ---------- Případy: žádosti lidí, stížnosti zákazníků, špatné zboží a akční dny ----------
 * Každý případ vzniká z toho, co se ve hře opravdu stalo (rozpis, docházka, pečení, fronty, sklad, akce),
 * má stopy, podle kterých se dá dohledat příčina, a volby se skutečným dopadem.
 * Některé volby jsou „vyšetřovací“ (🔍) – přidají stopu a případ zůstane otevřený.
 * Opravy, které se projeví až později, se sledují (např. příští stejný den v týdnu) a vyhodnotí podle dat. */

export type CaseKind = "lide" | "zakaznik" | "zbozi" | "akce";
export type CaseState = "open" | "watch" | "solved" | "failed";
export type CaseClue = { icon: string; text: string; tone?: "bad" | "good" | "info" };
export type CaseChoice = { key: string; label: string; hint?: string; off?: string; step?: boolean };
export type CaseVal = string | number | boolean | undefined;
export type Case = {
  id: string;
  kind: CaseKind;
  type: string; // druh případu (volno, vymena, pecivo, fronta…)
  day: number;
  h: number;
  from: string; // kdo s tím přišel
  title: string;
  text: string; // co říká / píše
  clues: CaseClue[];
  choices: CaseChoice[];
  state: CaseState;
  dueAbs?: number; // do kdy je potřeba rozhodnout (herní hodina) – pak se rozhodne samo
  dueText?: string;
  picked?: string[];
  result?: string;
  good?: boolean;
  watch?: { abs: number; text: string };
  data: Record<string, CaseVal>;
  repeat?: number; // kolikátý návrat stejného problému
  xp?: number;
  closedDay?: number;
};
export type CasesState = { list: Case[]; seen: string[]; last?: number }; // last = poslední zpracovaná herní hodina
export const EMPTY_CASES: CasesState = { list: [], seen: [] };
export const isCases = (x: unknown): boolean => {
  const s = x as Partial<CasesState> | null;
  return !!s && typeof s === "object" && Array.isArray(s.list) && Array.isArray(s.seen);
};

export const KIND_META: Record<CaseKind, { icon: string; label: string; color: string; bg: string }> = {
  lide: { icon: "♙", label: "Lidé", color: "#0050aa", bg: "#e8f0f9" },
  zakaznik: { icon: "☹", label: "Zákazníci", color: "#b42318", bg: "#fef3f2" },
  zbozi: { icon: "▣", label: "Zboží", color: "#b54708", bg: "#fffaeb" },
  akce: { icon: "🏷", label: "Akční dny", color: "#067647", bg: "#ecfdf3" },
};

export const CASES_CSS = `
.cs-top { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.cs-stat { border: 1px solid #eaecf0; border-radius: 10px; padding: 8px 12px; background: #fff; min-width: 110px; }
.cs-stat b { display: block; font-size: 20px; }
.cs-stat span { font-size: 12px; color: #667085; }
.cs-filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.cs-filters button { border: 1px solid #c9d1da; background: #fff; border-radius: 7px; padding: 4px 12px; font: inherit; font-size: 13px; cursor: pointer; color: #344054; }
.cs-filters button.on { background: #e8f0f9; color: #0050aa; border-color: #0050aa; font-weight: 600; }
.cs-card { border: 1px solid #eaecf0; border-radius: 12px; background: #fff; padding: 14px; margin-bottom: 12px; }
.cs-card.urgent { border-color: #fda29b; box-shadow: 0 0 0 3px #fef3f2; }
.cs-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 6px; }
.cs-kind { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; }
.cs-title { font-weight: 700; font-size: 15px; }
.cs-meta { color: #667085; font-size: 12px; }
.cs-due { margin-left: auto; font-size: 12px; font-weight: 700; color: #b42318; background: #fef3f2; border-radius: 999px; padding: 2px 8px; }
.cs-text { background: #f8fafc; border-left: 3px solid #d0d5dd; border-radius: 6px; padding: 8px 10px; font-size: 13.5px; margin: 6px 0 10px; white-space: pre-line; }
.cs-clues { margin: 0 0 10px; padding: 0; list-style: none; }
.cs-clues li { display: flex; gap: 8px; font-size: 13px; padding: 4px 0; border-top: 1px dashed #edf0f4; }
.cs-clues li:first-child { border-top: 0; }
.cs-clues li.bad { color: #b42318; }
.cs-clues li.good { color: #067647; }
.cs-clues .ic { width: 18px; text-align: center; flex: none; }
.cs-sub { font-size: 11px; font-weight: 700; letter-spacing: .3px; color: #667085; text-transform: uppercase; margin: 8px 0 4px; }
.cs-choices { display: grid; gap: 6px; }
.cs-choice { text-align: left; border: 1px solid #d0d5dd; background: #fff; border-radius: 9px; padding: 8px 10px; font: inherit; cursor: pointer; }
.cs-choice:hover:not(:disabled) { background: #f9fafb; border-color: #98a2b3; }
.cs-choice:disabled { color: #98a2b3; cursor: default; background: #f9fafb; }
.cs-choice b { display: block; font-size: 13.5px; }
.cs-choice span { display: block; font-size: 12px; color: #667085; margin-top: 2px; }
.cs-choice.step { border-style: dashed; }
.cs-row { display: grid; grid-template-columns: 26px minmax(0, 1fr) auto; gap: 8px; align-items: start; padding: 8px 0; border-top: 1px solid #edf0f4; font-size: 13px; }
.cs-row:first-child { border-top: 0; }
.cs-res-good { color: #067647; font-weight: 700; }
.cs-res-bad { color: #b42318; font-weight: 700; }
.cs-empty { color: #667085; font-size: 13px; padding: 10px 0; }
`;

const FILTERS: { key: "all" | CaseKind; label: string }[] = [
  { key: "all", label: "Vše" },
  { key: "lide", label: "♙ Lidé" },
  { key: "zakaznik", label: "☹ Zákazníci" },
  { key: "zbozi", label: "▣ Zboží" },
  { key: "akce", label: "🏷 Akční dny" },
];

export function CasesPage(props: {
  st: CasesState; day: number; absHour: number; dateOf: (d: number) => string;
  onChoose: (id: string, key: string) => void; onGo: (page: string) => void;
}) {
  const { st, day, absHour, dateOf } = props;
  const [filter, setFilter] = useState<"all" | CaseKind>("all");
  const pass = (c: Case) => filter === "all" || c.kind === filter;
  const open = st.list.filter((c) => c.state === "open" && pass(c)).sort((a, b) => (a.dueAbs ?? 1e9) - (b.dueAbs ?? 1e9) || b.day * 24 + b.h - (a.day * 24 + a.h));
  const watch = st.list.filter((c) => c.state === "watch" && pass(c)).sort((a, b) => (a.watch?.abs ?? 0) - (b.watch?.abs ?? 0));
  const closed = st.list.filter((c) => (c.state === "solved" || c.state === "failed") && pass(c)).sort((a, b) => (b.closedDay ?? b.day) - (a.closedDay ?? a.day)).slice(0, 25);
  const week = st.list.filter((c) => (c.state === "solved" || c.state === "failed") && (c.closedDay ?? c.day) > day - 7);
  const good = week.filter((c) => c.good).length;
  const xpWeek = week.reduce((n, c) => n + (c.xp ?? 0), 0);
  const left = (abs: number) => {
    const h = abs - absHour;
    return h <= 0 ? "teď" : h < 24 ? `zbývá ${h} h` : `zbývá ${Math.round(h / 24)} ${Math.round(h / 24) === 1 ? "den" : Math.round(h / 24) < 5 ? "dny" : "dní"}`;
  };
  const meta = (c: Case) => `${c.from} · ${c.day === day ? "dnes" : c.day === day - 1 ? "včera" : dateOf(c.day)} ${String(c.h).padStart(2, "0")}:00${c.repeat ? ` · vrátilo se ${c.repeat}×` : ""}`;
  const kindPill = (k: CaseKind) => <span className="cs-kind" style={{ background: KIND_META[k].bg, color: KIND_META[k].color }}>{KIND_META[k].icon} {KIND_META[k].label}</span>;

  return (
    <>
      <div className="cs-top">
        <div className="cs-stat"><b>{st.list.filter((c) => c.state === "open").length}</b><span>čeká na tebe</span></div>
        <div className="cs-stat"><b>{st.list.filter((c) => c.state === "watch").length}</b><span>sleduje se</span></div>
        <div className="cs-stat"><b>{week.length ? `${good}/${week.length}` : "–"}</b><span>vyřešeno dobře (7 dní)</span></div>
        <div className="cs-stat"><b style={{ color: xpWeek >= 0 ? "#067647" : "#b42318" }}>{xpWeek > 0 ? "+" : ""}{xpWeek}</b><span>XP z případů (7 dní)</span></div>
      </div>
      <div className="cs-filters">
        {FILTERS.map((f) => (
          <button key={f.key} className={filter === f.key ? "on" : ""} onClick={() => setFilter(f.key)}>
            {f.label}{f.key !== "all" ? ` (${st.list.filter((c) => c.kind === f.key && c.state === "open").length})` : ""}
          </button>
        ))}
      </div>

      {open.length === 0 && <div className="panel subpage-panel"><div className="cs-empty">Teď nic nečeká. Nové případy přicházejí během dne – z rozpisu, pečení, front, závozu a akcí.</div></div>}
      {open.map((c) => (
        <div key={c.id} className={`cs-card${c.dueAbs != null && c.dueAbs - absHour <= 2 ? " urgent" : ""}`}>
          <div className="cs-head">
            {kindPill(c.kind)}
            <span className="cs-title">{c.title}</span>
            {c.dueAbs != null && <span className="cs-due">⏱ {c.dueText ?? ""} · {left(c.dueAbs)}</span>}
          </div>
          <div className="cs-meta">{meta(c)}</div>
          <div className="cs-text">{/^[„"]/.test(c.text) ? c.text : `„${c.text}“`}</div>
          {c.clues.length > 0 && <>
            <div className="cs-sub">Stopy – co víš</div>
            <ul className="cs-clues">
              {c.clues.map((k, i) => <li key={i} className={k.tone === "bad" ? "bad" : k.tone === "good" ? "good" : ""}><span className="ic">{k.icon}</span><span>{k.text}</span></li>)}
            </ul>
          </>}
          <div className="cs-sub">Co uděláš?</div>
          <div className="cs-choices">
            {c.choices.map((ch) => {
              const used = !!c.picked?.includes(ch.key);
              return (
                <button key={ch.key} className={`cs-choice${ch.step ? " step" : ""}`} disabled={!!ch.off || used} onClick={() => props.onChoose(c.id, ch.key)}>
                  <b>{ch.step ? "🔍 " : ""}{ch.label}{used ? " ✓" : ""}</b>
                  {(ch.off || ch.hint) && <span>{ch.off ?? ch.hint}</span>}
                </button>
              );
            })}
          </div>
          {c.data.go && <div style={{ marginTop: 8 }}><button className="skip-button" onClick={() => props.onGo(String(c.data.go))}>Otevřít {String(c.data.goLabel ?? c.data.go)} →</button></div>}
        </div>
      ))}

      {watch.length > 0 && (
        <div className="panel subpage-panel">
          <div className="panel-heading"><div><h2>Sleduje se</h2><p>Opravu jsi udělal(a) – jestli zabrala, ukáže se podle skutečných dat.</p></div></div>
          {watch.map((c) => (
            <div key={c.id} className="cs-row">
              <span>{KIND_META[c.kind].icon}</span>
              <span><b>{c.title}</b><br /><span className="cs-meta">{c.result}</span><br /><span style={{ fontSize: 12 }}>👀 {c.watch?.text}</span></span>
              <span className="cs-meta">{c.watch ? left(c.watch.abs) : ""}</span>
            </div>
          ))}
        </div>
      )}

      <div className="panel subpage-panel">
        <div className="panel-heading"><div><h2>Uzavřené případy</h2></div></div>
        {closed.length === 0 && <div className="cs-empty">Zatím nic uzavřeného.</div>}
        {closed.map((c) => (
          <div key={c.id} className="cs-row">
            <span>{c.good ? "✅" : "❌"}</span>
            <span><b>{c.title}</b> <span className="cs-meta">· {dateOf(c.closedDay ?? c.day)}</span><br /><span className={c.good ? "cs-res-good" : "cs-res-bad"} style={{ fontWeight: 400 }}>{c.result}</span></span>
            <span className="cs-meta" style={{ color: (c.xp ?? 0) >= 0 ? "#067647" : "#b42318", fontWeight: 700 }}>{c.xp ? `${c.xp > 0 ? "+" : ""}${c.xp} XP` : ""}</span>
          </div>
        ))}
      </div>
    </>
  );
}

/* ======================= fun ======================= */
// Etapa 5 – aby to víc bavilo: denní výzvy, odznaky, známka za den a „šichta“ (15 minut naplno).
// Vyhodnocení drží page.tsx (zná stav prodejny); tady jsou typy, seznamy a obrazovky.


export type ChallengeId = "pekarna18" | "noExpired" | "woUnder" | "minigame2" | "talks" | "haccp" | "clean20" | "fixes" | "phone" | "shelves";
export const CHALLENGES: Record<ChallengeId, { text: string; icon: string; when: string }> = {
  pekarna18: { text: "V 18:00 není v pekárně žádné prázdné místo", icon: "🥐", when: "18:00" },
  noExpired: { text: "Večer není v regálech nic prošlého", icon: "📅", when: "21:00" },
  woUnder: { text: "Odpisy prodejny dnes pod 600 Kč", icon: "🗑", when: "21:00" },
  minigame2: { text: "Odehraj aspoň 2 minihry", icon: "🎮", when: "do 21:00" },
  talks: { text: "Nikdo nečeká na rozhovor (aspoň jeden vyřeš)", icon: "💬", when: "21:00" },
  haccp: { text: "Deník teplot vyplněný ráno i večer", icon: "🌡", when: "21:00" },
  clean20: { text: "Ve 20:00 je podlaha čistá", icon: "🧽", when: "20:00" },
  fixes: { text: "Žádná korektura docházky nečeká", icon: "🕒", when: "21:00" },
  phone: { text: "Žádný zmeškaný hovor", icon: "📞", when: "21:00" },
  shelves: { text: "V 15:00 je prázdných nejvýš 5 položek", icon: "🛒", when: "15:00" },
};
export type Grade = { day: number; grade: string; score: number; notes: string[] };
export type FunState = {
  ch: Record<string, { ids: ChallengeId[]; res: Partial<Record<ChallengeId, boolean>> }>;
  grades: Grade[]; badges: Record<string, number>; shifts: { day: number; score: number; done: number; total: number }[]; seen: string[];
};
export const EMPTY_FUN: FunState = { ch: {}, grades: [], badges: {}, shifts: [], seen: [] };
export const isFun = (x: unknown) => !!x && typeof x === "object" && !!(x as FunState).ch && Array.isArray((x as FunState).grades);

export const FUN_BADGES: { id: string; name: string; icon: string; text: string; xp: number }[] = [
  { id: "vyzvy3", name: "Hattrick", icon: "🎯", text: "Všechny 3 denní výzvy za jeden den", xp: 15 },
  { id: "vyzvy-tyden", name: "Týden ve formě", icon: "🔥", text: "7 dní po sobě aspoň 2 splněné výzvy", xp: 40 },
  { id: "znamka-a", name: "Jednička", icon: "🅰", text: "Den se známkou A", xp: 15 },
  { id: "znamka-5a", name: "Premiant", icon: "🏆", text: "Pětkrát známka A", xp: 50 },
  { id: "sichta", name: "Šichta jak má být", icon: "⚡", text: "Šichta – všechny úkoly za 15 minut", xp: 25 },
  { id: "minihry-10", name: "Sám za všechny", icon: "🎮", text: "Odehraných 10 miniher", xp: 20 },
];

// Výzvy na den – vždy 3, vybrané podle dne (každý den jiné).
export function challengesFor(day: number): ChallengeId[] {
  const all = Object.keys(CHALLENGES) as ChallengeId[];
  let h = day * 2654435761 >>> 0;
  const out: ChallengeId[] = [];
  while (out.length < 3) {
    h = (Math.imul(h ^ (h >>> 15), 2246822519) + 7) >>> 0;
    const c = all[h % all.length];
    if (!out.includes(c)) out.push(c);
  }
  return out;
}
export const gradeOf = (score: number) => (score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 45 ? "D" : score >= 30 ? "E" : "F");
const GRADE_COLOR: Record<string, string> = { A: "#067647", B: "#2e7d32", C: "#b54708", D: "#c4320a", E: "#b42318", F: "#7a271a" };

export function GradeBadge({ g, big }: { g: string; big?: boolean }) {
  return <span aria-label={`Známka ${g}`} style={{ display: "inline-grid", placeItems: "center", width: big ? 72 : 34, height: big ? 72 : 34, borderRadius: big ? 20 : 10, background: GRADE_COLOR[g] ?? "#344054", color: "#fff", fontWeight: 900, fontSize: big ? 40 : 18, boxShadow: "inset 0 -4px 0 rgb(0 0 0 / 15%)" }}>{g}</span>;
}

export type ShiftTask = { id: string; text: string; icon: string; done: boolean; go: () => void; goLabel: string };

export function FunPage({ st, day, nameDay, onStartShift, shiftRunning, mgPlays }: {
  st: FunState; day: number; nameDay: (d: number) => string; onStartShift: () => void; shiftRunning: boolean; mgPlays: number;
}) {
  const today = st.ch[String(day)];
  const last = [...st.grades].sort((a, b) => b.day - a.day);
  const sec = (title: string, sub: string, body: React.ReactNode) => (
    <section className="panel" style={{ marginBottom: 16 }}><div className="panel-heading"><div><h2>{title}</h2><p>{sub}</p></div></div>{body}</section>
  );
  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16, marginBottom: 16 }}>
        <section className="panel">
          <div className="panel-heading"><div><h2>Dnešní výzvy</h2><p>Každá splněná výzva +10 XP, všechny tři +10 navíc.</p></div></div>
          {(today?.ids ?? challengesFor(day)).map((id) => {
            const r = today?.res[id];
            return (
              <div key={id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "10px 0", borderTop: "1px solid #f2f4f7" }}>
                <span style={{ fontSize: 24 }} aria-hidden="true">{CHALLENGES[id].icon}</span>
                <span style={{ flex: 1 }}><b>{CHALLENGES[id].text}</b><br /><small style={{ color: "#667085" }}>vyhodnotí se {CHALLENGES[id].when}</small></span>
                <span style={{ fontWeight: 800, fontSize: 13, color: r === true ? "#067647" : r === false ? "#b42318" : "#667085" }}>{r === true ? "✓ splněno" : r === false ? "✗ nevyšlo" : "běží"}</span>
              </div>);
          })}
        </section>
        <section className="panel" style={{ background: "#1d232b", color: "#fff", border: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: ".08em", opacity: 0.8 }}>ŠICHTA</div>
          <h2 style={{ color: "#fff", margin: "4px 0" }}>15 minut naplno</h2>
          <p style={{ color: "rgb(255 255 255 / 80%)" }}>Dostaneš seznam toho, co teď na prodejně hoří – prázdné regály, fronta, ovoce, palety, lidi, telefon. Stihni co nejvíc, než doběhne čas. Na konci známka a XP.</p>
          <button className="start-button" style={{ background: "#fff", color: "#0050aa" }} disabled={shiftRunning} onClick={onStartShift}>{shiftRunning ? "Šichta běží…" : "Začít šichtu"}</button>
          {st.shifts.length > 0 && <div style={{ marginTop: 10, fontSize: 13, opacity: 0.85 }}>Nejlepší šichta: {Math.max(...st.shifts.map((s) => s.score))} b. · odehráno {st.shifts.length}×</div>}
        </section>
      </div>
      {sec("Známky za dny", "Každý večer ve 21:00 dostaneš vysvědčení: výzvy, obsazení směn, prázdné regály, odpisy a lidi.",
        last.length ? <div style={{ display: "grid", gap: 8 }}>{last.slice(0, 10).map((g) => (
          <div key={g.day} style={{ display: "flex", gap: 12, alignItems: "center", padding: "6px 0", borderTop: "1px solid #f2f4f7" }}>
            <GradeBadge g={g.grade} /><span style={{ width: 90, fontWeight: 700 }}>{nameDay(g.day)}</span><span style={{ width: 60, color: "#667085" }}>{g.score} b.</span>
            <span style={{ flex: 1, fontSize: 13, color: "#475467" }}>{g.notes.join(" · ")}</span>
          </div>))}</div> : <div className="empty-employees">První známku dostaneš dnes ve 21:00.</div>)}
      {sec("Odznaky", `Získáno ${FUN_BADGES.filter((b) => st.badges[b.id]).length} z ${FUN_BADGES.length} · odehráno miniher: ${mgPlays}`,
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>{FUN_BADGES.map((b) => {
          const got = st.badges[b.id];
          return (
            <div key={b.id} style={{ border: "1px solid #e4e8ef", borderRadius: 12, padding: 12, background: got ? "#fffaeb" : "#f9fafb", opacity: got ? 1 : 0.6 }}>
              <div style={{ fontSize: 28, filter: got ? undefined : "grayscale(1)" }} aria-hidden="true">{b.icon}</div>
              <b>{b.name}</b><div style={{ fontSize: 12.5, color: "#475467" }}>{b.text}</div>
              <div style={{ fontSize: 12, marginTop: 4, color: got ? "#067647" : "#667085", fontWeight: 700 }}>{got ? `získáno ${nameDay(got)}` : `+${b.xp} XP`}</div>
            </div>);
        })}</div>)}
    </div>
  );
}

// Lišta šichty: odpočet a úkoly (hotové se odškrtávají samy podle stavu prodejny).
export function ShiftBar({ startedAt, tasks, onEnd }: { startedAt: number; tasks: ShiftTask[]; onEnd: (done: number, total: number) => void }) {
  const [, tick] = useState(0);
  const [open, setOpen] = useState(true);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t); }, []);
  const left = Math.max(0, 15 * 60 - Math.floor((Date.now() - startedAt) / 1000));
  const done = tasks.filter((t) => t.done).length;
  useEffect(() => { if (left <= 0 || (tasks.length && done === tasks.length)) onEnd(done, tasks.length); }, [left, done, tasks.length, onEnd]);
  return (
    <div className="shift-bar" role="region" aria-label="Šichta">
      <div className="shift-head" onClick={() => setOpen((v) => !v)}>
        <b>⚡ Šichta</b><span className="shift-clock">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
        <span>{done}/{tasks.length}</span><span aria-hidden="true">{open ? "▾" : "▴"}</span>
      </div>
      {open && (
        <div className="shift-list">
          {tasks.map((t) => (
            <div key={t.id} className={`shift-task${t.done ? " done" : ""}`}>
              <span aria-hidden="true">{t.done ? "✅" : t.icon}</span><span style={{ flex: 1 }}>{t.text}</span>
              {!t.done && <button onClick={t.go}>{t.goLabel}</button>}
            </div>
          ))}
          <button className="shift-stop" onClick={() => onEnd(done, tasks.length)}>Ukončit šichtu</button>
        </div>
      )}
    </div>
  );
}

export const FUN_CSS = `
.shift-bar{position:fixed;right:96px;bottom:18px;z-index:2300;width:min(360px,calc(100vw - 24px));border-radius:16px;overflow:hidden;background:#1d232b;color:#fff;box-shadow:0 16px 40px rgb(0 0 0/.35)}
.shift-head{display:flex;gap:10px;align-items:center;padding:12px 14px;cursor:pointer;background:#0050aa}
.shift-head b{flex:1}.shift-clock{font-variant-numeric:tabular-nums;font-weight:900;font-size:18px}
.shift-list{display:flex;flex-direction:column;gap:6px;padding:10px;max-height:50vh;overflow:auto}
.shift-task{display:flex;gap:8px;align-items:center;font-size:13px;padding:8px;border-radius:10px;background:rgb(255 255 255/.06)}
.shift-task.done{opacity:.55;text-decoration:line-through}
.shift-task button{border:0;border-radius:8px;padding:6px 10px;font:inherit;font-weight:700;background:#fff;color:#0050aa;cursor:pointer;min-height:36px}
.shift-stop{margin-top:4px;border:1px solid rgb(255 255 255/.3);background:transparent;color:#fff;border-radius:10px;padding:8px;font:inherit;cursor:pointer}
`;

/* ======================= cohrac ======================= */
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
        <h4>Zadat úkol pro {p.first.replace(/e$/, "i").replace(/a$/, "u")}</h4>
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
.co-hero{display:flex;gap:16px;align-items:flex-start;background:#fff}
.co-hero h3{margin:0 0 6px;font-size:18px}.co-hero p{margin:0 0 10px;color:#475467;font-size:14px;line-height:1.5}
.co-av{width:52px;height:52px;border-radius:50%;background:#0050aa;color:#fff;display:grid;place-items:center;font-weight:700;font-size:22px;flex:none}
.co-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px;font-size:14px}
.co-in{border:1px solid #d0d5dd;border-radius:9px;padding:8px 10px;font:inherit;min-width:0;background:#fff}
.co-in.grow,.grow{flex:1}.co-in.pin{width:110px;letter-spacing:3px}
.co-btn{background:#0050aa;color:#fff;border:0;border-radius:9px;padding:8px 14px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
.co-btn:disabled{opacity:.45;cursor:default}.co-btn.ghost{background:#fff;color:#0050aa;border:1px solid #b3cbe4}
.co-switch{display:inline-flex;align-items:center;gap:8px;font-weight:600;cursor:pointer}
.co-switch input{display:none}.co-switch span{width:40px;height:22px;border-radius:20px;background:#d0d5dd;position:relative;transition:.2s}
.co-switch span:after{content:"";position:absolute;left:3px;top:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:.2s}
.co-switch input:checked+span{background:#0050aa}.co-switch input:checked+span:after{left:21px}
.co-dot{font-size:13px;color:#667085}.co-dot:before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:#98a2b3;margin-right:6px}
.co-dot.on{color:#067647}.co-dot.on:before{background:#17b26a}
.co-pts{margin-left:auto;font-weight:600;color:#8a5a00}
.co-warn{background:#fffaeb;border:1px solid #fedf89;color:#93370d;border-radius:12px;padding:12px 14px;font-size:14px}
.co-list{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.co-list li{display:flex;gap:10px;align-items:center;padding:8px 10px;border:1px solid #eaecf0;border-radius:10px;font-size:14px}
.co-tag{font-size:12px;font-weight:600;padding:2px 8px;border-radius:20px;background:#e8f0f9;color:#0050aa;white-space:nowrap}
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

/* ======================= minigames ======================= */
// Minihry (30 s – 2 min), ovládání myší i dotykem. Používá je hra (stránka Minihry) i terminál Zebra.
// Komponenty jen hrají a vrátí výsledek – co výsledek udělá se zbožím, lidmi a kariérou, řeší ten, kdo je spustil.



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
  ink: "#101828", muted: "#667085", line: "#e4e8ef", blue: "#0050aa", green: "#16a34a", amber: "#d97706", red: "#dc2626",
};
const mgBtn = (primary = false, extra?: CSSProperties): CSSProperties => ({
  border: `1px solid ${primary ? C.blue : "#d0d5dd"}`, background: primary ? C.blue : "#fff", color: primary ? "#fff" : "#344054",
  borderRadius: 10, padding: "10px 16px", font: "inherit", fontSize: 14, fontWeight: 700, cursor: "pointer", minHeight: 44, touchAction: "manipulation", ...extra,
});
const shuffle = <T,>(a: T[]) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const mgRnd = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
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
      <button style={mgBtn(true, { minWidth: 220 })} onClick={onSave}>{saveLabel}</button>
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
          <button style={mgBtn(true, { width: "100%" })} onClick={finish}>{carton.length ? `Hotovo (v kartonu zbývá ${carton.length})` : "Hotovo"}</button>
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
    if (fruit.length && Math.random() < 0.7) pickL.push(mgRnd(fruit));
    const adult = pool.filter((p) => ADULT.test(p.name));
    if (adult.length && Math.random() < 0.35) pickL.push(mgRnd(adult));
    while (pickL.length < n && pool.length) { const p = mgRnd(pool); if (!pickL.includes(p)) pickL.push(p); }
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
          {stage === "scan" && <button style={mgBtn(true, { width: "100%" })} disabled={!allScanned || !basket.length} onClick={toPay}>Mezisoučet → platba</button>}
        </div>
        <div className="mg-desk">
          {msg && <div className={`mg-flash${msg.ok ? " ok" : ""}`} role="status">{msg.text}</div>}
          {codeFor != null && stage === "scan" && (
            <div className="mg-panel">
              <div className="mg-card-title">Kód zboží: {basket[codeFor]?.p.name}</div>
              <div className="mg-code">{code || "—"}</div>
              <div className="mg-keypad">
                {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"].map((k) => (
                  <button key={k} style={mgBtn(k === "OK")} onClick={() => (k === "OK" ? enterCode() : k === "⌫" ? setCode((c) => c.slice(0, -1)) : setCode((c) => (c + k).slice(0, 4)))}>{k}</button>
                ))}
              </div>
              <button style={mgBtn(false, { width: "100%", marginTop: 6 })} onClick={() => setCheat((v) => !v)}>{cheat ? "Schovat tahák" : "Tahák s kódy"}</button>
              {cheat && <div className="mg-cheat">{fruit.map((p) => <span key={p.id}><b>{plu[p.id]}</b> {p.name}</span>)}</div>}
            </div>
          )}
          {stage === "age" && age && (
            <div className="mg-panel">
              <div className="mg-card-title">Alkohol – kontrola věku</div>
              <div className="mg-id">🪪 Občanský průkaz<br /><b>Datum narození: {age.birth}</b></div>
              <div style={{ display: "flex", gap: 8 }}>
                <button style={mgBtn(true, { flex: 1 })} onClick={() => ageDecide(true)}>Prodat</button>
                <button style={mgBtn(false, { flex: 1 })} onClick={() => ageDecide(false)}>Odmítnout</button>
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
                  <button style={mgBtn(true, { width: "100%" })} onClick={finishPay}>Vrátit a další zákazník</button>
                </>
              ) : <button style={mgBtn(true, { width: "100%" })} onClick={finishPay}>Terminál pípl – další zákazník</button>}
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
      return { id: i, p: list[i % Math.max(1, list.length)], q, look: mgRnd(LOOK[q]) };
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
          <button style={mgBtn(false, { flex: 1, borderColor: "#fda29b", color: C.red })} onClick={() => place("rot")}>← Odpis</button>
          <button style={mgBtn(false, { flex: 1, borderColor: "#fedf89", color: C.amber })} onClick={() => place("bag")}>↓ Do tašky</button>
          <button style={mgBtn(false, { flex: 1, borderColor: "#abefc6", color: C.green })} onClick={() => place("good")}>Regál →</button>
        </div>
      </div>
    </MgFrame>
  );
}

// Styly miniher (přidá se jednou do stránky, ať fungují i v terminálu bez globals.css).
export const MG_CSS = `
.mg-backdrop{position:fixed;inset:0;z-index:3000;display:flex;align-items:center;justify-content:center;padding:12px;background:rgb(8 12 20/.62);backdrop-filter:blur(3px)}
.mg-window{width:min(980px,100%);max-height:94vh;display:flex;flex-direction:column;overflow:hidden;border-radius:18px;background:#f8fafc;box-shadow:0 30px 70px rgb(0 0 0/.35);font-family:inherit;color:#101828}
.mg-head{display:flex;align-items:center;gap:12px;padding:14px 16px;background:#1d232b;color:#fff}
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
.mg-cell.sel{outline:3px solid #0050aa;outline-offset:1px;transform:translateY(-2px)}
.mg-pack{width:26px;height:30px;border-radius:5px;background:linear-gradient(160deg,#60a5fa,#0050aa);box-shadow:inset 0 -4px 0 rgb(0 0 0/.18)}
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
.mg-box.sel{border-color:#0050aa;box-shadow:0 0 0 3px rgb(37 99 235/.25)}
.mg-pal-area{flex:1 1 420px}
.mg-pal-cols{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.mg-pal-col{display:flex;flex-direction:column;gap:4px;padding:6px;border-radius:10px;border:2px dashed #b9c2cd;background:#fff;cursor:pointer;font:inherit}
.mg-pal-col:hover:not(:disabled){border-color:#0050aa;background:#e8f0f9}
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
.mg-id{padding:12px;border-radius:10px;background:#e8f0f9;font-size:14px;line-height:1.5}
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
@media (max-width:640px){.mg-sub{display:none}.mg-head{gap:8px;padding:10px 12px}.mg-icon{font-size:22px}.mg-title{font-size:15px;line-height:1.2}.mg-clock{font-size:17px;padding:4px 8px}.mg-tag{padding:3px 8px;font-size:11.5px}.mg-x{width:36px;height:36px;flex-shrink:0}.mg-row-label{width:56px;font-size:10px}.mg-cell{min-height:54px}.mg-slot{height:46px;font-size:10px}}
`;

/* ======================= tym ======================= */
// Lidé → Dění v týmu: náborový den, praktikanti ze školy, akce pro tým a otevření nové prodejny.
// Tady jsou typy, pravidla a obrazovka. Lidi, směny, peníze a zprávy mění page.tsx (teamUi a hodinový krok).

/* ---------- Typy ---------- */
export type TSkills = Record<SkillKey, number>;
// Uchazeč z náboru (Candidate v page.tsx má polí víc, tady stačí tohle).
export type FairCand = { id: string; name: string; age: number; experience: string; contract: string; expected: number; position: string; skills: TSkills; workDays?: number[] };
export type FairQ = "proc" | "praxe" | "kdy" | "stres";
export type FairApp<C extends FairCand = FairCand> = {
  c: C; real: TSkills; weekend: boolean; temper: 1 | 2 | 3; // skutečnost, kterou ukážou až odpovědi
  asked: FairQ[]; state: "čeká" | "přijat" | "zásobník" | "ne";
};
export type Fair<C extends FairCand = FairCand> = { id: string; day: number; ad: FairAd; state: "plán" | "běží" | "hotovo"; apps: FairApp<C>[]; short?: boolean }; // short = naplánováno den předem, přijde jich míň
export type FairAd = "letaky" | "site";
export type Intern = {
  id: string; name: string; school: string; likes: SkillKey; eager: number; start: number; end: number; days: number[];
  state: "nabídka" | "tady" | "hotovo" | "ne"; mentorId?: string; empId?: string; points: number; seen: number; missed: number;
  log: { day: number; text: string }[]; doneDay?: number; hired?: boolean;
};
type PartyKind = "pizza" | "bowling" | "vecere";
export type Party = { id: string; kind: PartyKind; day: number; late: boolean; comp: boolean; state: "plán" | "hotovo"; came?: number; cost?: number; result?: string };
export type Opening = {
  id: string; town: string; days: number[]; need: number; picks: string[]; state: "nabídka" | "jede" | "hotovo" | "ne";
  want?: { id: string; name: string; done?: string }; result?: string; half?: boolean;
};
export type TeamState<C extends FairCand = FairCand> = {
  fair?: Fair<C>; interns: Intern[]; party?: Party; opening?: Opening;
  nextIntern?: number; nextOpening?: number; partyFrom?: number; log: { day: number; icon: string; text: string }[];
};
export const EMPTY_TEAM: TeamState<never> = { interns: [], log: [] };
export const isTeam = (x: unknown) => !!x && typeof x === "object" && Array.isArray((x as TeamState).interns) && Array.isArray((x as TeamState).log);
export const isInternId = (id?: string) => !!id && id.startsWith("prakt-"); // praktikant: sám nesmí na pokladnu, k peci ani vést směnu

/* ---------- Pomocné ---------- */
const uidT = () => crypto.randomUUID();
const rndN = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));
const pick = <T,>(l: readonly T[]): T => l[Math.floor(Math.random() * l.length)];
const femT = (n: string) => /á$/.test(n.trim()) || /[ae]$/.test(n.split(" ")[0]);
const rod = (n: string, m: string, f: string) => (femT(n) ? f : m);
const pl = (n: number, a: string, b: string, c: string) => `${n} ${n === 1 ? a : n >= 2 && n <= 4 ? b : c}`;
const kcT = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")} Kč`;
const SKILL: Record<SkillKey, string> = { pokladna: "pokladna", cerstvost: "ovoce a zelenina", sklad: "doplňování a sklad", pekarna: "pekárna", spolehlivost: "spolehlivost" };
const hashT = (s: string) => { let n = 2166136261; for (let i = 0; i < s.length; i++) n = Math.imul(n ^ s.charCodeAt(i), 16777619); n ^= n >>> 13; n = Math.imul(n, 1540483477); return (n ^ (n >>> 15)) >>> 0; };
export const teamLog = <S extends TeamState>(s: S, day: number, icon: string, text: string): S => ({ ...s, log: [{ day, icon, text }, ...s.log].slice(0, 40) });
// cal: closed = zavřeno, wd = den v týdnu (0 = pondělí), skip = svátky a prázdniny (praxe ani otevření nezačíná)
export type TeamCal = { closed: (d: number) => boolean; wd: (d: number) => number; skip: (d: number) => boolean };
const nextMonday = (from: number, cal: TeamCal) => { let d = from; for (let i = 0; i < 60 && (cal.wd(d) !== 0 || cal.skip(d)); i++) d++; return d; };
const twoWeeks = (start: number, cal: TeamCal) => Array.from({ length: 12 }, (_, i) => start + i).filter((d) => cal.wd(d) < 5 && !cal.closed(d));

/* ---------- Náborový den ---------- */
export const FAIR_FROM = 14; // začátek ve 14:00, rozhodnout se jde do 12:00 druhého dne
export const FAIR_AD: Record<FairAd, { name: string; cost: number; n: [number, number] }> = {
  letaky: { name: "Letáky a plakát ve výloze", cost: 2500, n: [5, 7] },
  site: { name: "Letáky a sociální sítě", cost: 6000, n: [9, 12] },
};
export const fairEnd = (f: Fair) => f.day * 24 + 12;
export const makeFairApps = <C extends FairCand>(ad: FairAd, short: boolean, make: () => C): FairApp<C>[] =>
  Array.from({ length: Math.ceil(rndN(...FAIR_AD[ad].n) * (short ? 0.6 : 1)) }, () => {
    const c = make();
    // Co o sobě kdo napíše, nemusí být pravda: skutečnost je o kousek jinde a ukážou ji odpovědi.
    const real = Object.fromEntries((Object.keys(c.skills) as SkillKey[]).map((k) => [k, Math.max(1, Math.min(5, c.skills[k] + pick([-2, -1, 0, 0, 0, 1])))])) as TSkills;
    return { c, real, weekend: Math.random() < 0.7, temper: pick([1, 2, 2, 3, 3] as const), asked: [], state: "čeká" as const };
  });
const MAX_Q = 3;
const QS: { k: FairQ; q: string }[] = [
  { k: "proc", q: "Proč jste skončili v minulé práci?" },
  { k: "praxe", q: "Co z práce v obchodě už umíte?" },
  { k: "kdy", q: "Můžete i o víkendech?" },
  { k: "stres", q: "Co uděláte, když na vás zákazník křičí?" },
];
const mainSkill = (pos: string): SkillKey => (/pokladní/i.test(pos) ? "pokladna" : /pekař/i.test(pos) ? "pekarna" : /čerstv/i.test(pos) ? "cerstvost" : /krabic|sklad/i.test(pos) ? "sklad" : "spolehlivost");
type Ans = { text: string; good: -1 | 0 | 1 };
const answer = (a: FairApp, k: FairQ): Ans => {
  const n = a.c.name, h = hashT(`${a.c.id}${k}`), of = (l: string[]) => l[h % l.length];
  if (k === "proc") return a.real.spolehlivost >= 4 ? { good: 1, text: of(["Končila mi smlouva na dobu určitou. Klidně tam zavolejte, rádi mě doporučí.", `Přestěhoval${rod(n, "", "a")} jsem se sem. Tam jsem nechyběl${rod(n, "", "a")} ani den.`]) }
    : a.real.spolehlivost === 3 ? { good: 0, text: of(["Už mě to tam nebavilo, chci zkusit něco jiného.", "Měli jsme dlouhé směny a málo lidí."]) }
      : { good: -1, text: of(["Nesedli jsme si s vedoucím. Pořád řešil, že chodím o pár minut později.", `Prostě jsem jednou nepřiš${rod(n, "el", "la")} a pak už to nemělo cenu.`]) };
  if (k === "praxe") {
    const s = mainSkill(a.c.position), v = a.real[s];
    return v >= 4 ? { good: 1, text: `${SKILL[s].charAt(0).toUpperCase()}${SKILL[s].slice(1)}? To zvládnu hned od prvního dne. Vysvětlím vám klidně i postup.` }
      : v === 3 ? { good: 0, text: `${SKILL[s].charAt(0).toUpperCase()}${SKILL[s].slice(1)} mi nějak jde, chvíli ale budu potřebovat pomoct.` }
        : { good: -1, text: "No, v životopise je to trochu nadnesené. Musel by mi to někdo ukázat od začátku." };
  }
  if (k === "kdy") return a.weekend ? { good: 1, text: of(["Jasně, s víkendy počítám.", "Víkendy mi nevadí, aspoň mám volno přes týden."]) } : { good: -1, text: of(["Víkendy bych radši ne. Tak jednou do měsíce.", "O víkendu mám zápasy, to by nešlo."]) };
  return a.temper === 3 ? { good: 1, text: "Nechám ho domluvit, omluvím se a zkusím to vyřešit. Když to nejde, zavolám vedoucí směny." }
    : a.temper === 2 ? { good: 0, text: `Asi bych pro někoho doš${rod(n, "el", "la")}. Nevím, co bych mu měl${rod(n, "", "a")} říct.` }
      : { good: -1, text: `Tak bych mu to vrátil${rod(n, "", "a")}, ne? Nenechám na sebe řvát.` };
};
// Jak se rozhovor promítne do výkonu po nástupu (reálné dovednosti se předávají zvlášť).
export const fairPerf = (a: FairApp) => (a.temper - 2) * 4 - (a.c.contract === "HPP" && !a.weekend ? 4 : 0);
export const fairBest = <C extends FairCand>(apps: FairApp<C>[], n: number) =>
  [...apps].filter((a) => a.state === "čeká").sort((a, b) => sum(b.real) - sum(a.real)).slice(0, n);
const sum = (s: TSkills) => s.pokladna + s.cerstvost + s.sklad + s.pekarna + s.spolehlivost;

/* ---------- Praktikanti ---------- */
const SCHOOLS = ["SOU obchodní", "Střední škola obchodu a služeb", "SOU potravinářské"];
export const makeInterns = (day: number, cal: TeamCal, name: (female: boolean) => string): Intern[] => {
  const start = nextMonday(day + 3, cal), days = twoWeeks(start, cal), school = pick(SCHOOLS);
  return Array.from({ length: Math.random() < 0.6 ? 2 : 1 }, () => ({
    id: uidT(), name: name(Math.random() < 0.5), school, likes: pick(["pokladna", "cerstvost", "sklad", "pekarna"] as const), eager: rndN(1, 5),
    start, end: days[days.length - 1], days, state: "nabídka" as const, points: 0, seen: start - 1, missed: 0, log: [],
  }));
};
// Jeden den praxe: s mentorem na směně se naučí nejvíc, bez něj míň, a když není ve směně, nic.
export const internDay = (i: Intern, d: number, how: "mentor" | "sám" | "nic", mentorSkill: number, mentorName: string): Intern => {
  const add = how === "mentor" ? Math.round(5 + mentorSkill + i.eager) : how === "sám" ? 3 + Math.round(i.eager / 2) : 0;
  const text = how === "mentor" ? `S mentorem (${mentorName}): ${pick(["válcování MOPRA", "příprava akce", "doplňování trvanlivého", "přebírání ovoce a zeleniny", "markování pod dohledem"])}`
    : how === "sám" ? "Mentor na směně nebyl, celý den jen rovnání regálů" : `V plánu směn ${rod(i.name, "nebyl", "nebyla")}, nic se ${rod(i.name, "nenaučil", "nenaučila")}`;
  return { ...i, seen: d, points: Math.min(100, i.points + add), missed: i.missed + (how === "nic" ? 1 : 0), log: [{ day: d, text: `${text}${add ? ` (+${add})` : ""}` }, ...i.log].slice(0, 12) };
};
export const internGrade = (i: Intern) => (i.points >= 75 ? "výborně" : i.points >= 45 ? "dobře" : "slabě");
export const internSkills = (i: Intern): TSkills => {
  const lv = i.points >= 75 ? 4 : i.points >= 45 ? 3 : 2;
  return { pokladna: 2, cerstvost: 2, sklad: 3, pekarna: 1, spolehlivost: Math.max(2, Math.min(5, i.eager)), [i.likes]: lv } as TSkills;
};
const HIRE_DAYS = 7;

/* ---------- Akce pro tým ---------- */
const PARTY: Record<PartyKind, { name: string; icon: string; per: number; mood: number; perf: number; text: string }> = {
  pizza: { name: "Pizza v zázemí", icon: "🍕", per: 150, mood: 1, perf: 1, text: "Levné a rychlé. Lidi si popovídají." },
  bowling: { name: "Bowling", icon: "🎳", per: 380, mood: 2, perf: 2, text: "Dvě hodiny drah a pití. Většinu lidí to baví." },
  vecere: { name: "Večeře v restauraci", icon: "🍽", per: 650, mood: 3, perf: 2, text: "Nejdražší, ale lidi si řeknou, že si jich vážíš." },
};
const COMP = 200; // poukázka pro toho, kdo musí zůstat na směně
export const PARTY_GAP = 21; // dní, než další akce zase něco přinese
export const partyInfo = (k: PartyKind) => PARTY[k];
export const partyAt = (p: { late: boolean }) => (p.late ? 21 * 60 + 30 : 19 * 60);
export const partyEnd = (p: Party) => (p.day - 1) * 24 + (p.late ? 24 : 22);
// Kdo je na akci: lidé na směně nemůžou, kdo ráno vstává, na pozdní akci většinou nejde.
export type PartyMan = { id: string; name: string; onShift: boolean; early: boolean };
export const partyGoes = (p: { id: string; late: boolean }, m: PartyMan) => !m.onShift && hashT(`${p.id}${m.id}`) % 100 < (p.late ? (m.early ? 30 : 78) : 88);
export const partyCost = (p: { kind: PartyKind; comp: boolean }, came: number, onShift: number) => came * PARTY[p.kind].per + (p.comp ? onShift * COMP : 0);
export const partyStory = () => pick(["Nejdýl zůstali ti z ranní, kdo by to řekl.", "Došlo i na zpívání.", "Příště prý chtějí odvetu.", "Poprvé se pořádně seznámili i noví s těmi, co jsou tu roky.", "Všichni se shodli, že o práci se mluvit nebude. Vydrželo to deset minut."]);

/* ---------- Otevření nové prodejny ---------- */
const TOWNS = ["Třeboň", "Kaplice", "Prachatice", "Strakonice", "Český Krumlov", "Milevsko", "Jindřichův Hradec"];
export const makeOpening = (day: number, cal: TeamCal): Opening => {
  const start = nextMonday(day + 6, cal);
  return { id: uidT(), town: pick(TOWNS), days: twoWeeks(start, cal), need: rndN(2, 3), picks: [], state: "nabídka" };
};

/* ---------- Obrazovka ---------- */
type Man = { id: string; name: string; contract: string; position: string; performance: number; lead: boolean; avg: number; shifts: number };
export type TeamUi = {
  st: TeamState; day: number; absHour: number; cash: number; cal: TeamCal;
  when: (d: number) => string; // „po 4. 1.“
  men: Man[]; // vlastní lidé bez vedení prodejny
  mentors: { id: string; name: string }[];
  partyMen: (d: number, late: boolean) => PartyMan[];
  planned: (empId: string, days: number[]) => number; // v kolika z těch dnů je ve směně
  planFair: (day: number, ad: FairAd) => void; cancelFair: () => void;
  ask: (cid: string, q: FairQ) => void; decide: (cid: string, how: "přijat" | "zásobník" | "ne", start?: number) => void;
  takeIntern: (id: string, mentorId: string) => void; refuseIntern: (id: string) => void; setMentor: (id: string, mentorId: string) => void;
  planIntern: (id: string) => void; hireIntern: (id: string) => void;
  planParty: (p: Omit<Party, "id" | "state">) => void; cancelParty: () => void;
  sendOpening: (ids: string[]) => void; refuseOpening: () => void; recall: (id: string) => void; want: (how: "pustit" | "premluvit" | "nechat") => void;
};
// Kolik věcí čeká na rozhodnutí (odznak v menu).
export const teamBadge = (s: TeamState, day: number) =>
  (s.fair?.state === "běží" && s.fair.apps.some((a) => a.state === "čeká") ? 1 : 0)
  + (s.interns.some((i) => i.state === "nabídka") ? 1 : 0)
  + s.interns.filter((i) => canHire(i, day)).length
  + (s.opening?.state === "nabídka" || (s.opening?.want && !s.opening.want.done) ? 1 : 0);
const canHire = (i: Intern, day: number) => i.state === "hotovo" && !i.hired && i.points >= 45 && day <= (i.doneDay ?? 0) + HIRE_DAYS;

const small = { fontSize: 12.5, color: "#667085" } as const;
const box = { border: "1px solid #e4e7ec", borderRadius: 12, padding: "11px 13px", background: "#fff", minWidth: 0 } as const;
const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 310px), 1fr))", gap: 10 } as const;
const row = { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 10 } as const;
const field = { padding: "7px 8px", borderRadius: 8, border: "1px solid #d0d5dd", background: "#fff", maxWidth: "100%" } as const;
const lab = { display: "grid", gap: 4, fontSize: 13 } as const;
const pill = (text: string, bg = "#f2f4f7", color = "#344054") => <span style={{ background: bg, color, borderRadius: 999, padding: "3px 9px", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>{text}</span>;
const Panel = ({ title, text, children }: { title: string; text?: string; children?: React.ReactNode }) => (
  <div className="panel subpage-panel"><div className="panel-heading"><div><h2 style={{ fontSize: 16 }}>{title}</h2>{text && <p>{text}</p>}</div></div>{children}</div>
);
const Bar = ({ v }: { v: number }) => <div style={{ height: 6, borderRadius: 6, background: "#eaecf0", marginTop: 8 }}><div style={{ width: `${v}%`, height: 6, borderRadius: 6, background: v >= 75 ? "#16a34a" : v >= 45 ? "#dc8a07" : "#98a2b3" }} /></div>;
const TABS = [["fair", "Náborový den"], ["intern", "Praktikanti"], ["party", "Akce pro tým"], ["open", "Nová prodejna"]] as const;
type Tab = (typeof TABS)[number][0];

export function TeamPage({ ui }: { ui: TeamUi }) {
  const { st, day } = ui;
  const alert: Record<Tab, boolean> = {
    fair: st.fair?.state === "běží" && st.fair.apps.some((a) => a.state === "čeká"),
    intern: st.interns.some((i) => i.state === "nabídka" || canHire(i, day)),
    party: false, open: st.opening?.state === "nabídka" || (!!st.opening?.want && !st.opening.want.done),
  };
  const [tab, setTab] = useState<Tab>(() => TABS.find(([k]) => alert[k])?.[0] ?? "fair");
  return (
    <div style={{ marginTop: 18, display: "grid", gap: 14 }}>
      <div className="time-controls" style={{ margin: 0, flexWrap: "wrap" }}>
        {TABS.map(([k, l]) => <button key={k} className={`speed-button ${tab === k ? "selected" : ""}`} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}{alert[k] ? " · !" : ""}</button>)}
      </div>
      {tab === "fair" ? <FairView ui={ui} /> : tab === "intern" ? <InternView ui={ui} /> : tab === "party" ? <PartyView ui={ui} /> : <OpenView ui={ui} />}
      {st.log.length > 0 && <Panel title="Co se dělo">{st.log.slice(0, 10).map((l, i) => <div key={i} style={{ display: "flex", gap: 12, padding: "6px 0", borderTop: i ? "1px solid #edf0f4" : 0, fontSize: 13 }}><span style={{ ...small, minWidth: 76 }}>{ui.when(l.day)}</span><span>{l.icon} {l.text}</span></div>)}</Panel>}
    </div>
  );
}

function DaySelect({ ui, from, to, value, onChange }: { ui: TeamUi; from: number; to: number; value: number; onChange: (d: number) => void }) {
  const list = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((d) => !ui.cal.closed(d));
  return <select style={field} value={list.includes(value) ? value : list[0]} onChange={(e) => onChange(Number(e.target.value))}>{list.map((d) => <option key={d} value={d}>{ui.when(d)}</option>)}</select>;
}
const okDay = (ui: TeamUi, d: number) => { let x = Math.max(d, ui.day + 1); while (ui.cal.closed(x)) x++; return x; };

function FairView({ ui }: { ui: TeamUi }) {
  const f = ui.st.fair;
  const [d0, setD] = useState(ui.day + 3);
  const [ad, setAd] = useState<FairAd>("letaky");
  const [start, setStart] = useState<Record<string, number>>({});
  const d = okDay(ui, d0);
  if (f?.state === "plán") return (
    <Panel title="Náborový den" text={`${ui.when(f.day)} ve 14:00 v zázemí prodejny · ${FAIR_AD[f.ad].name.toLowerCase()}`}>
      <p style={{ fontSize: 13.5, margin: 0 }}>Uchazeči přijdou ve 14:00. Na rozhovory a rozhodnutí máš čas do druhého dne do 12:00. Koho nestihneš, ten nejlepší se uloží do běžného náboru.</p>
      <div style={row}><button className="speed-button" onClick={ui.cancelFair}>Zrušit{ui.day < f.day - 1 ? " a vrátit polovinu" : " (reklama už běží, nic se nevrací)"}</button></div>
    </Panel>
  );
  if (f?.state === "běží") {
    const wait = f.apps.filter((a) => a.state === "čeká");
    return (
      <Panel title={`Náborový den – ${wait.length ? `čeká ${pl(wait.length, "člověk", "lidé", "lidí")}` : "všichni vyřízení"}`} text={`Každému můžeš dát nejvýš ${MAX_Q} otázky. V životopise nemusí být všechno pravda, odpovědi to ukážou. Rozhodni se nejpozději ${ui.when(f.day + 1)} ve 12:00.`}>
        <div style={grid}>{[...wait, ...f.apps.filter((a) => a.state !== "čeká")].map((a) => {
          const c = a.c, hpp = c.contract === "HPP", s = start[c.id] ?? okDay(ui, ui.day + 1);
          if (a.state !== "čeká") return <div key={c.id} style={{ ...box, background: "#f9fafb" }}><strong>{c.name}</strong> <span style={small}>· {a.state === "přijat" ? "✓ přijat(a)" : a.state === "zásobník" ? "uloženo v náboru" : "odmítnuto"}</span></div>;
          return (
            <div key={c.id} style={box}>
              <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><strong style={{ flex: 1, fontSize: 14 }}>{c.name}, {c.age} let</strong>{pill(c.contract)}</div>
              <div style={small}>{c.experience}</div>
              <div style={{ fontSize: 13, marginTop: 4 }}>{c.position} · chce {kcT(c.expected)} {hpp ? "měsíčně" : "za hodinu"}</div>
              <div style={{ ...small, marginTop: 2 }}>V životopise vyzdvihuje: {(Object.keys(SKILL) as SkillKey[]).filter((k) => c.skills[k] >= 4).map((k) => SKILL[k]).join(", ") || "nic zvláštního"}</div>
              {a.asked.map((k) => { const r = answer(a, k); return (
                <div key={k} style={{ marginTop: 8, fontSize: 13 }}>
                  <div style={{ color: "#667085" }}>{QS.find((q) => q.k === k)?.q}</div>
                  <div style={{ background: r.good > 0 ? "#ecfdf3" : r.good < 0 ? "#fef3f2" : "#f2f4f7", borderRadius: 10, padding: "6px 10px", marginTop: 3 }}>„{r.text}“</div>
                </div>); })}
              {a.asked.length < MAX_Q && <div style={{ display: "grid", gap: 5, marginTop: 9 }}>{QS.filter((q) => !a.asked.includes(q.k)).map((q) => <button key={q.k} className="speed-button" style={{ textAlign: "left", whiteSpace: "normal", height: "auto" }} onClick={() => ui.ask(c.id, q.k)}>{q.q}</button>)}</div>}
              <div style={row}>
                <label style={{ fontSize: 13 }}>Nástup <DaySelect ui={ui} from={ui.day + 1} to={ui.day + 21} value={s} onChange={(x) => setStart((m) => ({ ...m, [c.id]: x }))} /></label>
              </div>
              <div style={{ ...row, marginTop: 6 }}>
                <button className="start-button" onClick={() => ui.decide(c.id, "přijat", s)}>Vzít</button>
                <button className="speed-button" onClick={() => ui.decide(c.id, "zásobník")}>Rozmyslet si</button>
                <button className="skip-button" onClick={() => ui.decide(c.id, "ne")}>Odmítnout</button>
              </div>
            </div>
          );
        })}</div>
      </Panel>
    );
  }
  const a = FAIR_AD[ad];
  return (
    <Panel title="Uspořádat náborový den" text="Pozveš víc lidí naráz, každému dáš pár otázek a hned se rozhodneš.">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: 10 }}>
        <label style={lab}>Kdy<DaySelect ui={ui} from={ui.day + 1} to={ui.day + 21} value={d} onChange={setD} /></label>
        <label style={lab}>Reklama<select style={field} value={ad} onChange={(e) => setAd(e.target.value as FairAd)}>{(Object.keys(FAIR_AD) as FairAd[]).map((k) => <option key={k} value={k}>{FAIR_AD[k].name} – {kcT(FAIR_AD[k].cost)}</option>)}</select></label>
      </div>
      <p style={{ ...small, margin: "10px 0 0" }}>Přijde asi {a.n[0]}–{a.n[1]} lidí.{d - ui.day < 2 ? " Zítra je brzo, lidé se to nestihnou dozvědět a přijde jich míň." : ""} Začátek ve 14:00.</p>
      <div style={row}><button className="start-button" disabled={a.cost > ui.cash} onClick={() => ui.planFair(d, ad)}>{a.cost > ui.cash ? "Málo peněz" : `Naplánovat za ${kcT(a.cost)}`}</button></div>
    </Panel>
  );
}

function InternView({ ui }: { ui: TeamUi }) {
  const [ment, setMent] = useState<Record<string, string>>({});
  const offer = ui.st.interns.filter((i) => i.state === "nabídka"), here = ui.st.interns.filter((i) => i.state === "tady"), done = ui.st.interns.filter((i) => i.state === "hotovo").slice(0, 6);
  const sel = (i: Intern, on: (id: string) => void, v?: string) => (
    <select style={field} aria-label={`Mentor pro ${i.name}`} value={v ?? ""} onChange={(e) => on(e.target.value)}><option value="">Vyber mentora…</option>{ui.mentors.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
  );
  return <>
    {offer.length > 0 && <Panel title={`${offer[0].school} se ptá na praxi`} text={`${ui.when(offer[0].start)} – ${ui.when(offer[0].end)}, od pondělí do pátku. Uzavře se smlouva se školou (ne DPP) a žák dostane odměnu aspoň 30 % minimální mzdy, asi 45 Kč za hodinu. Nesmí na noční ani na přesčas. Odpověz do začátku praxe.`}>
      <div style={grid}>{offer.map((i) => (
        <div key={i.id} style={box}>
          <strong style={{ fontSize: 14 }}>{i.name}</strong>
          <div style={small}>Nejvíc {rod(i.name, "ho", "ji")} láká: {SKILL[i.likes]}</div>
          <div style={row}>{sel(i, (id) => setMent((m) => ({ ...m, [i.id]: id })), ment[i.id])}</div>
          <div style={{ ...row, marginTop: 6 }}><button className="start-button" disabled={!ment[i.id]} onClick={() => ui.takeIntern(i.id, ment[i.id])}>Vzít na praxi</button><button className="skip-button" onClick={() => ui.refuseIntern(i.id)}>Odmítnout</button></div>
        </div>
      ))}</div>
    </Panel>}
    <Panel title="Na praxi u nás" text="Nejvíc se naučí, když je na směně se svým mentorem. Na pokladnu, k peci ani na vedení směny sami nesmí.">
      {!here.length && <div className="empty-employees">Teď tu žádný praktikant není.{!offer.length && " Škola se zase ozve."}</div>}
      <div style={grid}>{here.map((i) => {
        const n = i.empId ? ui.planned(i.empId, i.days) : 0;
        return (
          <div key={i.id} style={box}>
            <div style={{ display: "flex", gap: 8 }}><strong style={{ flex: 1, fontSize: 14 }}>{i.name}</strong>{pill(ui.day < i.start ? `začíná ${ui.when(i.start)}` : `do ${ui.when(i.end)}`, "#e8f0f9", "#0050aa")}</div>
            <Bar v={i.points} /><div style={{ ...small, marginTop: 4 }}>Naučeno {i.points} ze 100 · ve směnách {n} z {i.days.length} dnů</div>
            <div style={row}>{sel(i, (id) => id && ui.setMentor(i.id, id), i.mentorId)}<button className={n < 3 ? "start-button" : "speed-button"} onClick={() => ui.planIntern(i.id)}>Zapsat do směn s mentorem</button></div>
            {i.log.slice(0, 3).map((l, k) => <div key={k} style={{ ...small, marginTop: 6 }}>{ui.when(l.day)}: {l.text}</div>)}
          </div>
        );
      })}</div>
    </Panel>
    {done.length > 0 && <Panel title="Po praxi"><div style={grid}>{done.map((i) => (
      <div key={i.id} style={box}>
        <strong style={{ fontSize: 14 }}>{i.name}</strong><div style={small}>Praxi {rod(i.name, "zvládl", "zvládla")} {internGrade(i)} ({i.points} ze 100)</div>
        <div style={row}>{i.hired ? pill("✓ je u nás na brigádě", "#ecfdf3", "#067647") : canHire(i, ui.day) ? <button className="start-button" onClick={() => ui.hireIntern(i.id)}>Nabídnout brigádu (DPP, 150 Kč/h)</button> : <span style={small}>{i.points < 45 ? "Na brigádu to zatím není." : "Nabídka brigády už propadla."}</span>}</div>
      </div>))}</div></Panel>}
  </>;
}

function PartyView({ ui }: { ui: TeamUi }) {
  const p = ui.st.party;
  const [kind, setKind] = useState<PartyKind>("bowling");
  const [d0, setD] = useState(ui.day + 4);
  const [late, setLate] = useState(false);
  const [comp, setComp] = useState(true);
  const d = okDay(ui, d0);
  const plan = p?.state === "plán" ? p : { id: "x", kind, day: d, late, comp };
  const men = ui.partyMen(plan.day, plan.late), on = men.filter((m) => m.onShift), go = men.filter((m) => partyGoes(plan, m));
  const cost = partyCost(plan, go.length, on.length), from = ui.st.partyFrom ?? 0;
  const who = (
    <div style={{ marginTop: 10, fontSize: 13.5, display: "grid", gap: 4 }}>
      <div>Přijde asi <strong>{go.length} z {men.length}</strong> lidí, dohromady to vyjde asi na <strong>{kcT(cost)}</strong>. Platí se podle toho, kdo opravdu přijde.</div>
      {on.length > 0 ? <div>Na směně musí zůstat: {on.slice(0, 8).map((m) => m.name).join(", ")}{on.length > 8 ? ` a další (${on.length - 8})` : ""}. {plan.comp ? `Každý dostane poukázku za ${COMP} Kč, takže je to mrzet nebude.` : <strong style={{ color: "#b42318" }}>Bez poukázky je to bude mrzet.</strong>}</div>
        : <div style={small}>Na ten čas nikdo nemá směnu. Jestli jsi ji ještě neplánoval, počty se změní.</div>}
    </div>
  );
  if (p?.state === "plán") return (
    <Panel title={`${PARTY[p.kind].icon} ${PARTY[p.kind].name} – ${ui.when(p.day)} v ${p.late ? "21:30" : "19:00"}`} text="Když změníš směny, změní se i to, kdo přijde.">
      {who}<div style={row}><button className="speed-button" onClick={ui.cancelParty}>Zrušit akci</button></div>
    </Panel>
  );
  return <>
    {p?.state === "hotovo" && <Panel title={`Naposledy: ${PARTY[p.kind].name}, ${ui.when(p.day)}`} text={p.result} />}
    <Panel title="Naplánovat akci pro tým" text="Spokojenější lidé pracují líp a méně podávají výpověď.">
      <div style={grid}>{(Object.keys(PARTY) as PartyKind[]).map((k) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)} style={{ ...box, textAlign: "left", cursor: "pointer", font: "inherit", color: "#101828", borderColor: kind === k ? "#0050aa" : "#e4e7ec", background: kind === k ? "#e8f0f9" : "#fff" }}>
        <strong style={{ fontSize: 14 }}>{PARTY[k].icon} {PARTY[k].name} · {kcT(PARTY[k].per)} na osobu</strong><div style={small}>{PARTY[k].text}</div></button>)}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: 10, marginTop: 12 }}>
        <label style={lab}>Kdy<DaySelect ui={ui} from={ui.day + 1} to={ui.day + 28} value={d} onChange={setD} /></label>
        <label style={lab}>Začátek<select style={field} value={late ? "1" : "0"} onChange={(e) => setLate(e.target.value === "1")}><option value="0">19:00 – odpolední směna nemůže</option><option value="1">21:30 – po zavíračce, míň lidí z ranní</option></select></label>
      </div>
      <label style={{ display: "flex", gap: 8, marginTop: 10, fontSize: 13.5 }}><input type="checkbox" checked={comp} onChange={(e) => setComp(e.target.checked)} />Kdo zůstane na směně, dostane poukázku za {COMP} Kč</label>
      {who}
      {plan.day < from && <p style={{ fontSize: 13, color: "#b54708", margin: "8px 0 0" }}>Poslední akce byla nedávno. Další něco přinese, až když bude nejdřív {ui.when(from)}</p>}
      <div style={row}><button className="start-button" disabled={cost > ui.cash} onClick={() => ui.planParty({ kind, day: d, late, comp })}>{cost > ui.cash ? "Málo peněz" : "Naplánovat"}</button></div>
    </Panel>
  </>;
}

function OpenView({ ui }: { ui: TeamUi }) {
  const o = ui.st.opening;
  const [sel, setSel] = useState<string[]>([]);
  const w = o?.want && !o.want.done ? o.want : undefined;
  if (!o || o.state === "ne" || (o.state === "hotovo" && !w)) return (
    <Panel title="Nová prodejna v regionu" text={o?.state === "hotovo" ? `Naposledy ${o.town}. ${o.result ?? ""}` : undefined}><div className="empty-employees">Teď se nic neotevírá. Když Tomáš bude potřebovat lidi, ozve se.</div></Panel>
  );
  if (w) return (
    <Panel title={`${w.name} chce zůstat v nové prodejně (${o.town})`} text={`„Hele, líbilo se mi tam a mám to blíž. Vadilo by, kdybych tam ${rod(w.name, "přešel", "přešla")} natrvalo?“`}>
      <div style={row}>
        <button className="start-button" onClick={() => ui.want("pustit")}>Pustit (Tomáš to ocení)</button>
        <button className="speed-button" disabled={ui.cash < 3000} onClick={() => ui.want("premluvit")}>Přemluvit odměnou 3 000 Kč</button>
        <button className="skip-button" onClick={() => ui.want("nechat")}>Říct ne</button>
      </div>
    </Panel>
  );
  const range = `${ui.when(o.days[0])} – ${ui.when(o.days[o.days.length - 1])}`;
  if (o.state === "jede") return (
    <Panel title={`Pomáhají v nové prodejně: ${o.town}`} text={`${range}, od pondělí do pátku. V ty dny je nejde dát do směn.`}>
      <div style={grid}>{o.picks.map((id) => { const m = ui.men.find((x) => x.id === id); return m && <div key={id} style={{ ...box, display: "flex", gap: 8, alignItems: "center" }}><strong style={{ flex: 1, fontSize: 14 }}>{m.name}</strong><button className="speed-button" onClick={() => ui.recall(id)}>Vzít zpátky</button></div>; })}</div>
    </Panel>
  );
  const ids = sel.filter((id) => ui.men.some((m) => m.id === id)), leads = ui.men.filter((m) => m.lead).length;
  return (
    <Panel title={`Tomáš: otevíráme ${o.town}`} text={`„Potřeboval bych od tebe ${pl(o.need, "člověka", "lidi", "lidí")} na rozjezd (${range}). Radši někoho, kdo už to umí.“`}>
      <p style={{ fontSize: 13.5, margin: "0 0 10px" }}>Dva týdny budou od pondělí do pátku pryč a ze směn vypadnou samy, díry musíš doplnit. Vrátí se zkušenější a ty dostaneš XP. Můžeš poslat i míň lidí. Odpověz nejpozději {ui.when(o.days[0] - 1)}</p>
      <div style={{ ...grid, maxHeight: 420, overflowY: "auto" }}>{ui.men.map((m) => {
        const on = ids.includes(m.id);
        return (
          <label key={m.id} style={{ ...box, display: "flex", gap: 9, alignItems: "flex-start", cursor: "pointer", borderColor: on ? "#0050aa" : "#e4e7ec", background: on ? "#e8f0f9" : "#fff" }}>
            <input type="checkbox" checked={on} disabled={!on && ids.length >= o.need} onChange={() => setSel((l) => (on ? l.filter((x) => x !== m.id) : [...ids, m.id]))} />
            <span style={{ minWidth: 0 }}><strong style={{ fontSize: 13.5 }}>{m.name}{m.lead ? " ★" : ""}</strong><span style={{ ...small, display: "block" }}>{m.contract} · {m.position} · výkon {m.performance} %<br />v těch dnech má {pl(m.shifts, "směnu", "směny", "směn")}</span></span>
          </label>
        );
      })}</div>
      {ids.filter((id) => ui.men.find((m) => m.id === id)?.lead).length > 1 && <p style={{ fontSize: 13, color: "#b42318", margin: "8px 0 0" }}>Posíláš víc vedoucích naráz, doma jich zbude {leads - ids.filter((id) => ui.men.find((m) => m.id === id)?.lead).length}.</p>}
      <div style={row}><button className="start-button" disabled={!ids.length} onClick={() => { ui.sendOpening(ids); setSel([]); }}>{ids.length ? `Poslat ${pl(ids.length, "člověka", "lidi", "lidí")}` : "Vyber, koho pošleš"}</button><button className="skip-button" onClick={ui.refuseOpening}>Teď to nejde</button></div>
    </Panel>
  );
}