"use client";

// Etapa 4 – prodejna: štamgasti, předpověď tržeb (počasí, výplaty, svátky), modernizace od centrály a noční příjem.
// Data a efekty v simulaci drží page.tsx; tady jsou typy, seznamy a obrazovka „Prodejna a zákazníci“.

export type Regular = { id: string; name: string; who: string; cats: string[]; days: number[]; from: number; to: number; likes: string };
export type RegState = { sat: number; miss: number; streak: number; last?: number; lostDay?: number; note?: string };
export type ModId = "chlazeni" | "sco" | "led" | "pec";
export type ModState = { id: ModId; state: "nabídka" | "objednáno" | "hotovo" | "odmítnuto"; offerDay: number; installDay?: number };
export type ShopState = { reg: Record<string, RegState>; mods: ModState[]; nights: Record<string, "přidáno" | "hotovo">; seen: string[] };
export const EMPTY_SHOP: ShopState = { reg: {}, mods: [], nights: {}, seen: [] };
export const isShop = (x: unknown) => !!x && typeof x === "object" && !!(x as ShopState).reg && Array.isArray((x as ShopState).mods);

// Stálí zákazníci – každá prodejna má své. days: 0 = pondělí … 6 = neděle; from–to = hodina, kdy chodí.
const R = (id: string, name: string, who: string, cats: string[], days: number[], from: number, to: number, likes: string): Regular => ({ id, name, who, cats, days, from, to, likes });
export const REGULARS: Record<string, Regular[]> = {
  kohinoor: [
    R("r1", "Paní Jarmila", "důchodkyně ze sídliště", ["Pečivo"], [0, 1, 2, 3, 4, 5], 7, 8, "tašku s pečivem a rohlíky hned po otevření"),
    R("r2", "Pan Zdeněk", "řidič autobusu", ["Nápoje"], [0, 1, 2, 3, 4], 15, 16, "dvě piva a minerálku po šichtě"),
    R("r3", "Maminka s kočárkem", "chodí po školce", ["MOPRO", "Ovoce a zelenina"], [0, 1, 2, 3, 4], 16, 17, "jogurty a banány pro malou"),
    R("r4", "Student Kuba", "z gymnázia naproti", ["Sladké a slané"], [0, 1, 2, 3, 4], 12, 13, "bagetu a energiťák o velké přestávce"),
    R("r5", "Paní Věra", "vaří pro celou rodinu", ["MASO", "Ovoce a zelenina"], [4, 5], 9, 11, "maso na neděli a zeleninu"),
    R("r6", "Pan Ladislav", "chalupář", ["Drogerie", "Trvanlivé a koření"], [4], 17, 19, "velký nákup na chalupu"),
    R("r7", "Sestřička z nemocnice", "po noční", ["Pečivo", "MOPRO"], [0, 2, 4, 6], 7, 8, "croissant a kávu s mlékem"),
    R("r8", "Pan Novák z domu", "hlídá akce z letáku", ["Akční zboží"], [2, 6], 7, 9, "co je ve středu a v neděli v akci"),
  ],
  vltava: [
    R("v1", "Paní Božena", "nejstarší zákaznice na Vltavě", ["Pečivo"], [0, 1, 2, 3, 4, 5, 6], 7, 8, "tašku s pečivem za 60 % hned v sedm"),
    R("v2", "Pan Miloš", "zedník z vedlejší stavby", ["Nápoje", "MASO"], [0, 1, 2, 3, 4], 6, 7, "svačinu – párky a limonádu"),
    R("v3", "Rodina Šafránkových", "velký týdenní nákup", ["MOPRO", "MASO", "Ovoce a zelenina"], [5], 9, 11, "plný vozík na celý týden"),
    R("v4", "Paní učitelka", "z vltavské základky", ["Ovoce a zelenina", "MOPRO"], [0, 1, 2, 3, 4], 15, 16, "jablka a tvaroh"),
    R("v5", "Pan Rudolf", "rybář a pejskař", ["Drogerie", "Trvanlivé a koření"], [3], 17, 18, "granule a něco na zub"),
    R("v6", "Dvojčata od tramvaje", "po škole", ["Sladké a slané"], [0, 1, 2, 3, 4], 14, 15, "chipsy a gumové medvídky"),
    R("v7", "Paní Hedvika", "hlídá cenovky", ["Akční zboží"], [2, 6], 7, 9, "co je v akci – a jestli sedí cena"),
    R("v8", "Pan Arnošt", "noční vrátný", ["Pečivo", "Nápoje"], [0, 1, 2, 3, 4, 5, 6], 20, 21, "rohlíky a minerálku před noční"),
  ],
};

export const MODS: Record<ModId, { name: string; icon: string; text: string; effect: string }> = {
  chlazeni: { name: "Nové chladicí regály", icon: "❄", text: "Centrála vyměňuje staré chlazení MOPRO a masa za úsporné s dveřmi.", effect: "Chlazení se kazí o 60 % méně a energie je o 3 000 Kč měsíčně levnější." },
  sco: { name: "Další samoobslužné pokladny", icon: "🛒", text: "Přibude blok samoobslužných pokladen vedle stávajících.", effect: "Kratší fronty, ale víc hlášek na samoobsluze pro Attendanta." },
  led: { name: "LED osvětlení", icon: "💡", text: "Výměna zářivek za LED na celé prodejní ploše.", effect: "Energie o 5 000 Kč měsíčně levnější." },
  pec: { name: "Nová pec v pekárně", icon: "🔥", text: "Nová pec s programy – rovnoměrnější pečení.", effect: "Pec se kazí o 70 % méně." },
};

export type ForecastDay = { d: number; label: string; icon: string; weather: string; f: number; tags: string[] };
export type NightRow = { d: number; label: string; why: string; added: boolean; staffed: number };

const card: React.CSSProperties = { background: "#fff", border: "1px solid #e4e8ef", borderRadius: 14, padding: 14 };
const pct = (f: number) => (Math.abs(f - 1) < 0.005 ? "běžně" : `${f > 1 ? "+" : "−"}${Math.abs(Math.round((f - 1) * 100))} %`);

export function ShopPage({ regulars, st, day, forecast, nights, mods, onAddNight, onAcceptMod, onRejectMod, nameDay }: {
  regulars: Regular[]; st: ShopState; day: number; forecast: ForecastDay[]; nights: NightRow[]; mods: ModState[];
  onAddNight: (d: number) => void; onAcceptMod: (id: ModId) => void; onRejectMod: (id: ModId) => void; nameDay: (d: number) => string;
}) {
  const sec = (title: string, sub: string, body: React.ReactNode) => (
    <section className="panel" style={{ marginBottom: 16 }}><div className="panel-heading"><div><h2>{title}</h2><p>{sub}</p></div></div>{body}</section>
  );
  const DAYS = ["po", "út", "st", "čt", "pá", "so", "ne"];
  const offers = mods.filter((m) => m.state === "nabídka");
  return (
    <div>
      {sec("Předpověď na týden", "Počasí, výplaty a svátky hýbou tržbou. Podle toho plánuj lidi i objednávky.",
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(118px, 1fr))", gap: 8 }}>
          {forecast.map((f) => (
            <div key={f.d} style={{ ...card, padding: 10, textAlign: "center", borderColor: f.f >= 1.1 ? "#fdb022" : f.f <= 0.92 ? "#b2ddff" : "#e4e8ef", background: f.d === day ? "#f5f8ff" : "#fff" }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: "#667085" }}>{f.d === day ? "DNES" : f.label}</div>
              <div style={{ fontSize: 30 }} aria-hidden="true">{f.icon}</div>
              <div style={{ fontSize: 12.5 }}>{f.weather}</div>
              <div style={{ fontSize: 15, fontWeight: 800, color: f.f >= 1.05 ? "#b54708" : f.f <= 0.95 ? "#175cd3" : "#344054" }}>{pct(f.f)}</div>
              {f.tags.map((t) => <div key={t} style={{ fontSize: 11, color: "#475467" }}>{t}</div>)}
            </div>
          ))}
        </div>)}
      {offers.length > 0 && sec("Modernizace od centrály", "Centrála nabízí vylepšení prodejny. Montáž proběhne přes noc, platí centrála.",
        <div style={{ display: "grid", gap: 10 }}>{offers.map((m) => (
          <div key={m.id} style={{ ...card, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", borderColor: "#c7d7fe", background: "#f5f8ff" }}>
            <span style={{ fontSize: 30 }} aria-hidden="true">{MODS[m.id].icon}</span>
            <div style={{ flex: "1 1 300px" }}><b>{MODS[m.id].name}</b><div style={{ fontSize: 13, color: "#475467" }}>{MODS[m.id].text}</div><div style={{ fontSize: 12.5, color: "#067647", fontWeight: 600 }}>{MODS[m.id].effect}</div></div>
            <button className="start-button" onClick={() => onAcceptMod(m.id)}>Objednat montáž (dnes v noci)</button>
            <button className="skip-button" onClick={() => onRejectMod(m.id)}>Teď ne</button>
          </div>))}</div>)}
      {sec("Noční příjem", "Ve 22:00 přijede závoz s trvanlivým zbožím. Noční parta ho rozveze (zbytek dá do aptzasu), doplní, co na krámě chybí, uklidí a dá novou akci na akční osy. Vedoucí ti ráno napíše, co se udělalo. Zboží se platí jako běžná objednávka.",
        nights.length ? <div style={{ display: "grid", gap: 8 }}>{nights.map((n) => (
          <div key={n.d} style={{ ...card, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 24 }} aria-hidden="true">🌙</span>
            <div style={{ flex: "1 1 260px" }}><b>{n.label} · 22:00–04:00</b><div style={{ fontSize: 13, color: "#475467" }}>{n.why}{n.added ? ` · zapsáno ${n.staffed} ${n.staffed === 1 ? "člověk" : n.staffed < 5 ? "lidé" : "lidí"} (potřeba 4)` : ""}</div></div>
            {n.added ? <span style={{ fontSize: 13, fontWeight: 700, color: n.staffed >= 3 ? "#067647" : "#b54708" }}>{n.staffed >= 3 ? "✓ v plánu" : "v plánu – doplň lidi v Docházce"}</span>
              : <button className="start-button" onClick={() => onAddNight(n.d)}>Přidat do plánu</button>}
          </div>))}</div> : <div className="empty-employees">V příštích 10 dnech není potřeba noční příjem.</div>)}
      {sec(`Štamgasti (${regulars.length})`, "Stálí zákazníci chodí pro své. Když tři dny po sobě nenajdou, pro co přišli, přestanou chodit.",
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10 }}>{regulars.map((r) => {
          const s = st.reg[r.id] ?? { sat: 0, miss: 0, streak: 0 };
          const lost = s.lostDay != null;
          const tone = lost ? "#b42318" : s.miss >= 2 ? "#b54708" : "#067647";
          return (
            <div key={r.id} style={{ ...card, opacity: lost ? 0.75 : 1 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}><b>{r.name}</b><span style={{ fontSize: 12, fontWeight: 800, color: tone }}>{lost ? "přestal(a) chodit" : s.miss >= 2 ? "nespokojen(á)" : s.sat ? "spokojen(á)" : "zatím nebyl(a)"}</span></div>
              <div style={{ fontSize: 12.5, color: "#667085" }}>{r.who}</div>
              <div style={{ fontSize: 13, marginTop: 6 }}>Chodí {r.days.length === 7 ? "každý den" : r.days.map((d) => DAYS[d]).join(", ")} {r.from}:00–{r.to}:00 pro <b>{r.likes}</b></div>
              <div style={{ fontSize: 12, color: "#475467", marginTop: 4 }}>Spokojen(á) {s.sat}× · odešel(a) s prázdnou {s.miss}×{s.last ? ` · naposledy ${nameDay(s.last)}` : ""}</div>
              {s.note && <div style={{ fontSize: 12.5, marginTop: 6, padding: "6px 8px", borderRadius: 8, background: "#f9fafb", fontStyle: "italic" }}>„{s.note}“</div>}
            </div>);
        })}</div>)}
      {mods.some((m) => m.state !== "nabídka") && sec("Vylepšení prodejny", "",
        <div style={{ display: "grid", gap: 6 }}>{mods.filter((m) => m.state !== "nabídka").map((m) => (
          <div key={m.id} style={{ fontSize: 13.5 }}>{MODS[m.id].icon} <b>{MODS[m.id].name}</b> – {m.state === "hotovo" ? `hotovo (${nameDay(m.installDay ?? day)}) · ${MODS[m.id].effect}` : m.state === "objednáno" ? "montáž dnes v noci" : "odmítnuto"}</div>))}</div>)}
    </div>
  );
}
