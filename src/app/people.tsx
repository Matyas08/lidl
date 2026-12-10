"use client";

// Lidé, etapa 3: rozhovory s volbami, kdo s kým může, učení prací, životní situace, příběhové linky a telefon.
// Tady jsou typy, generování situací a obrazovky. Co volba udělá s lidmi, směnami a penězi, provádí page.tsx (resolveTalk).

import { useEffect, useState } from "react";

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
  border: `1px solid ${tone === "good" ? "#16a34a" : tone === "bad" ? "#fda29b" : "#d0d5dd"}`, background: tone === "good" ? "#16a34a" : "#fff",
  color: tone === "good" ? "#fff" : tone === "bad" ? "#b42318" : "#344054", borderRadius: 10, padding: "10px 14px", font: "inherit", fontSize: 14, fontWeight: 700, cursor: "pointer", minHeight: 44, textAlign: "left", ...extra,
});
const Avatar = ({ t, big }: { t: Talk; big?: boolean }) => (
  <span aria-hidden="true" style={{ display: "grid", placeItems: "center", width: big ? 56 : 40, height: big ? 56 : 40, flex: `0 0 ${big ? 56 : 40}px`, borderRadius: "50%", background: t.channel === "phone" ? "#e0f2fe" : "#eef2ff", color: "#1e3a8a", fontWeight: 800, fontSize: big ? 20 : 14 }}>{t.avatar}</span>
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
          <div key={s.id} style={{ ...card({ borderColor: s.kind === "manko" ? "#fecdca" : "#c7d7fe", background: s.kind === "manko" ? "#fffbfa" : "#f5f8ff" }) }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <b style={{ fontSize: 16 }}>{s.kind === "manko" ? "🕵 Případ: manko na kase č. 3" : `⭐ Cesta nahoru: ${nameOf(s.empId ?? "")}`}</b>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: s.state === "běží" ? "#b54708" : s.state === "vyřešeno" ? "#067647" : "#b42318" }}>{s.state === "běží" ? `běží ${day - s.start + 1}. den` : s.state}{s.kind === "manko" && s.lost ? ` · ztráta ${s.lost.toLocaleString("cs-CZ")} Kč` : ""}</span>
            </div>
            <div style={{ margin: "8px 0", display: "grid", gap: 4 }}>{s.log.slice(-6).map((l, i) => <div key={i} style={{ fontSize: 13 }}><span style={{ color: "#98a2b3" }}>{dateOf(l.day)}</span> {l.text}</div>)}</div>
            {s.kind === "manko" && s.state === "běží" && (
              <div><div style={{ fontSize: 12, fontWeight: 800, color: "#667085", margin: "6px 0" }}>PODEZŘELÍ – KDO TO JE?</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{(s.suspects ?? []).map((id) => (
                  <button key={id} style={btn((s.accused ?? []).includes(id) ? undefined : "bad", { opacity: (s.accused ?? []).includes(id) ? 0.5 : 1 })} disabled={(s.accused ?? []).includes(id)}
                    onClick={() => { if (window.confirm(`Opravdu obvinit ${nameOf(id)}? Když to nebude on/ona, hodně to naštve.`)) onAccuse(s.id, id); }}>Obvinit: {nameOf(id)}</button>))}</div>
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
.phone-ring{position:fixed;left:276px;bottom:18px;z-index:2400;display:flex;align-items:center;gap:10px;width:min(380px,calc(100vw - 24px));padding:12px 14px;border-radius:16px;background:#0f172a;color:#fff;box-shadow:0 16px 40px rgb(0 0 0/.35);animation:ringin .3s ease}
.phone-ring-icon{font-size:26px;animation:ringshake 1s infinite}
@keyframes ringshake{0%,100%{transform:rotate(0)}10%,30%{transform:rotate(-14deg)}20%,40%{transform:rotate(14deg)}50%{transform:rotate(0)}}
@keyframes ringin{from{transform:translateY(30px);opacity:0}}
.phone-btn{border:0;border-radius:10px;padding:10px 12px;font:inherit;font-weight:800;cursor:pointer;min-height:44px}
.phone-btn.ok{background:#16a34a;color:#fff}.phone-btn.no{background:#dc2626;color:#fff;min-width:44px}
@media (max-width:900px){.phone-ring{left:12px}}
`;
