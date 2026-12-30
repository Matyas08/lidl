// Prodejny, mezi kterými se hráč může přesouvat (kariéra manažera), a jména lidí.
// Každá prodejna má vlastní uložená data: klíče „sms-…“ dostanou pro jinou než výchozí prodejnu předponu
// (např. sms-employees-v5 → sms-@vltava/employees-v5). Kohinoor zůstává bez předpony, takže stará data platí dál.
// Kariéra (hodnost, XP) je společná pro všechny prodejny.

export type StoreId = "kohinoor" | "vltava";

// Jméno v pádech, které hra používá v textech (1. pád celé jméno, křestní a 3., 4., 7. pád křestního).
export type PersonNames = { full: string; first: string; dat: string; acc: string; ins: string; female: boolean };

export type StoreProfile = {
  id: StoreId;
  name: string; // „ČB – Kohinoor“
  city: string;
  prefix: string; // předpona uložených klíčů ("" = výchozí prodejna)
  dep1: PersonNames; // zástupce manažera – ranní (id mgr-petranova)
  dep2: PersonNames; // zástupce manažera – odpolední (id lead-odvarova)
  tech: PersonNames; // vedoucí přes techniku (id lead-pechanek)
  km: Record<string, number>; // vzdálenost k okolním prodejnám (výpomoc)
};

const P = (full: string, dat: string, acc: string, ins: string): PersonNames => {
  const first = full.split(" ")[0];
  return { full, first, dat, acc, ins, female: /[ae]$/.test(first) };
};

export const STORES: Record<StoreId, StoreProfile> = {
  kohinoor: {
    id: "kohinoor", name: "ČB – Kohinoor", city: "České Budějovice", prefix: "",
    dep1: P("Lenka Petráňová", "Lence", "Lenku", "Lenkou"),
    dep2: P("Markéta Odvárová", "Markétě", "Markétu", "Markétou"),
    tech: P("Martin Pechánek", "Martinovi", "Martina", "Martinem"),
    km: { "ČB – Vltava": 4, "Srubec": 6, "Týn nad Vltavou": 33, "Trhové Sviny": 24, "Vodňany": 30, "Písek": 52, "Vimperk": 70 },
  },
  vltava: {
    id: "vltava", name: "ČB – Vltava", city: "České Budějovice", prefix: "@vltava/",
    dep1: P("Šárka Linhartová", "Šárce", "Šárku", "Šárkou"),
    dep2: P("Lucie Pilařová", "Lucii", "Lucii", "Lucií"), // od 10. 12. 2026 místo Kamily Lhotákové (ta je vedoucí směny)
    tech: P("Radek Koubek", "Radkovi", "Radka", "Radkem"),
    km: { "ČB – Kohinoor": 4, "Srubec": 8, "Týn nad Vltavou": 30, "Trhové Sviny": 27, "Vodňany": 27, "Písek": 49, "Vimperk": 67 },
  },
};

export const ACTIVE_STORE_KEY = "sms-active-store";

// Aktivní prodejna se čte jednou při načtení stránky (přepnutí = uložit a obnovit stránku).
export function readActiveStore(): StoreId {
  if (typeof window === "undefined") return "kohinoor";
  // Zástupkyně (/lucie/hra) hraje Vltavu – nemá v prohlížeči uloženou aktivní prodejnu. Jinou jde zvolit ?prodejna=kohinoor.
  if (window.location.pathname.startsWith("/lucie")) return new URLSearchParams(window.location.search).get("prodejna") === "kohinoor" ? "kohinoor" : "vltava";
  try {
    const v = localStorage.getItem(ACTIVE_STORE_KEY);
    return v === "vltava" ? "vltava" : "kohinoor";
  } catch {
    return "kohinoor";
  }
}
export const STORE: StoreProfile = STORES[readActiveStore()];

// Klíče společné pro všechny prodejny (kariéra, vzhled, nastavení prohlížeče).
const GLOBAL_KEYS = new Set([ACTIVE_STORE_KEY, "sms-career-v1", "sms-idb-keys", "sms-unsynced", "sms-dev-offset", "sms-plan-layout", "sms-theme", "sms-terminal-user", "sms-holiday-lock", "sms-seen-update"]);

export const isGlobalKey = (key: string) => GLOBAL_KEYS.has(key);
// Patří uložený klíč aktivní prodejně? (Kohinoor = bez předpony, ostatní „sms-@…/“.)
export const isActiveStoreKey = (key: string, store: StoreProfile = STORE) =>
  !key.startsWith("sms-") || GLOBAL_KEYS.has(key) ? true : store.prefix ? key.startsWith(`sms-${store.prefix}`) : !key.startsWith("sms-@");

export function keyFor(key: string, store: StoreProfile = STORE): string {
  if (!store.prefix || !key.startsWith("sms-") || GLOBAL_KEYS.has(key) || key.startsWith("sms-@")) return key;
  return `sms-${store.prefix}${key.slice(4)}`;
}

/* ---------- Jména ----------
 * Dřív se jména brala z 8 křestních a 10 příjmení, takže se opakovala (Hana Horáková dvakrát, samí Novákové).
 * Teď je zásoba velká a nový člověk nikdy nedostane jméno, které už na prodejně někdo má. */
export const WOMEN = [
  "Adéla", "Alena", "Aneta", "Barbora", "Blanka", "Dagmar", "Denisa", "Dominika", "Eliška", "Gabriela", "Helena", "Ilona",
  "Ivana", "Jitka", "Jolana", "Kamila", "Karolína", "Klára", "Kristýna", "Libuše", "Magdaléna", "Marcela", "Michaela",
  "Miroslava", "Monika", "Nela", "Pavla", "Radka", "Renata", "Romana", "Sára", "Silvie", "Simona", "Šárka", "Vanda",
  "Vendula", "Viktorie", "Zdeňka", "Zuzana", "Žaneta", "Petra", "Lucie", "Anna", "Eva", "Jana", "Tereza", "Hana", "Veronika",
];
export const MEN = [
  "Adam", "Aleš", "Antonín", "Bohumil", "Daniel", "David", "Dominik", "Erik", "Filip", "František", "Hynek", "Igor", "Jaroslav",
  "Jiří", "Josef", "Kamil", "Karel", "Kryštof", "Libor", "Luboš", "Marek", "Matěj", "Milan", "Miroslav", "Oldřich", "Patrik",
  "Radek", "René", "Richard", "Robert", "Roman", "Stanislav", "Šimon", "Štěpán", "Václav", "Vít", "Vladimír", "Vojtěch", "Zdeněk",
  "Martin", "Tomáš", "Jan", "Pavel", "Jakub", "Michal", "Ondřej", "Lukáš",
];
// [ženský tvar, mužský tvar]
export const SURNAMES: [string, string][] = [
  ["Šindelářová", "Šindelář"], ["Kratochvílová", "Kratochvíl"], ["Vondrášková", "Vondrášek"], ["Hrubešová", "Hrubeš"],
  ["Zachová", "Zach"], ["Bartůňková", "Bartůněk"], ["Koubková", "Koubek"], ["Lhotáková", "Lhoták"], ["Matoušková", "Matoušek"],
  ["Skořepová", "Skořepa"], ["Brabcová", "Brabec"], ["Kadlecová", "Kadlec"], ["Fiedlerová", "Fiedler"], ["Holubová", "Holub"],
  ["Jirásková", "Jirásek"], ["Kořínková", "Kořínek"], ["Linhartová", "Linhart"], ["Maříková", "Mařík"], ["Nedomová", "Nedoma"],
  ["Pazderová", "Pazdera"], ["Říhová", "Říha"], ["Sedláčková", "Sedláček"], ["Tůmová", "Tůma"], ["Urbanová", "Urban"],
  ["Vlčková", "Vlček"], ["Žáková", "Žák"], ["Bláhová", "Bláha"], ["Cibulková", "Cibulka"], ["Doubravová", "Doubrava"],
  ["Fialová", "Fiala"], ["Hanzlíková", "Hanzlík"], ["Chalupová", "Chalupa"], ["Janoušková", "Janoušek"], ["Klímová", "Klíma"],
  ["Lukešová", "Lukeš"], ["Mikešová", "Mikeš"], ["Nosková", "Nosek"], ["Pešková", "Pešek"], ["Rybářová", "Rybář"],
  ["Stejskalová", "Stejskal"], ["Šimková", "Šimek"], ["Trnková", "Trnka"], ["Valentová", "Valenta"], ["Zemanová", "Zeman"],
  ["Boháčová", "Boháč"], ["Dolejšová", "Dolejš"], ["Kalašová", "Kalaš"], ["Mrázková", "Mrázek"], ["Pavlíková", "Pavlík"],
  ["Šebestová", "Šebesta"], ["Vodičková", "Vodička"], ["Kopecká", "Kopecký"], ["Hájková", "Hájek"], ["Chvojková", "Chvojka"],
  ["Křížová", "Kříž"], ["Bednářová", "Bednář"], ["Havlíková", "Havlík"], ["Jelínková", "Jelínek"], ["Kolářová", "Kolář"],
  ["Tesařová", "Tesař"], ["Šafránková", "Šafránek"], ["Vojtíšková", "Vojtíšek"], ["Kubátová", "Kubát"], ["Švecová", "Švec"],
  ["Pospíšilová", "Pospíšil"], ["Dušková", "Dušek"], ["Kotrbová", "Kotrba"], ["Štěpánková", "Štěpánek"], ["Musilová", "Musil"],
  ["Rambousková", "Rambousek"], ["Zíková", "Zíka"], ["Čermáková", "Čermák"], ["Tomanová", "Toman"], ["Kalinová", "Kalina"],
  ["Ševčíková", "Ševčík"], ["Bürgerová", "Bürger"], ["Hronková", "Hronek"], ["Lexová", "Lexa"], ["Petrášková", "Petrášek"],
  ["Mašková", "Mašek"], ["Vaňková", "Vaněk"], ["Hladíková", "Hladík"], ["Pivoňková", "Pivoňka"], ["Šustrová", "Šustr"],
  ["Novotná", "Novotný"], ["Dvořáková", "Dvořák"], ["Svobodová", "Svoboda"], ["Černá", "Černý"], ["Procházková", "Procházka"],
  ["Kučerová", "Kučera"], ["Veselá", "Veselý"], ["Horáková", "Horák"], ["Němcová", "Němec"], ["Marešová", "Mareš"],
];

// Jména, která už na prodejně někdo má (hra je sem průběžně zapisuje) – nový uchazeč je nedostane.
export const TAKEN_NAMES = new Set<string>();
const norm = (s: string) => s.trim().toLowerCase();
export function syncTakenNames(names: string[]) {
  TAKEN_NAMES.clear();
  names.forEach((n) => TAKEN_NAMES.add(norm(n)));
}
const rnd = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
// Náhodné jméno, které na prodejně ještě nikdo nemá, a pokud to jde, ani stejné příjmení.
export function freshName(female: boolean): string {
  const takenSurnames = new Set(Array.from(TAKEN_NAMES).map((n) => n.split(" ").slice(1).join(" ")));
  for (let i = 0; i < 400; i++) {
    const [f, m] = rnd(SURNAMES);
    const sur = female ? f : m;
    const name = `${rnd(female ? WOMEN : MEN)} ${sur}`;
    if (TAKEN_NAMES.has(norm(name))) continue;
    if (i < 300 && takenSurnames.has(norm(sur))) continue;
    TAKEN_NAMES.add(norm(name));
    return name;
  }
  return `${rnd(female ? WOMEN : MEN)} ${rnd(SURNAMES)[female ? 0 : 1]}`;
}

/* ---------- Začátky ranní směny podle pozice (společné pro hru i Zebru) ---------- */
// Směna, která začíná v MORNING_START: kdo je v POS_START, chodí dřív, ostatní od začátku směny. Časy se mění tady.
export const MORNING_START = "05:00";
const POS_START: Record<string, string> = { "Manažer prodejny": "04:30", "Vedení směny": "04:30", "Pekař": "04:40" };
export const posStart = (start: string, position?: string) => (start === MORNING_START && position ? POS_START[position] ?? start : start);

/* ---------- Akční dny (středa, neděle): odpolední do 22:00, vedení do 22:30 ---------- */
// Prodlouží se jen běžná směna, která ten den končí poslední. Do plánu se to neukládá – dopočítá se podle dne,
// takže zkopírovaný plán na jiný den má zase běžný konec (promoEnd).
const PROMO_END = "22:00";
const PROMO_END_LEAD = "22:30";
export const posEnd = (s: { end: string; promoEnd?: string }, position?: string) =>
  s.promoEnd && s.end === PROMO_END && (position === "Vedení směny" || position === "Manažer prodejny") ? PROMO_END_LEAD : s.end;
type PromoShift = { id: string; name: string; start: string; end: string; custom?: boolean; needs?: unknown; inventory?: unknown; adj?: unknown; promoEnd?: string; endOwn?: boolean };
export function promoEndPlan<T extends PromoShift>(raw: T[], active: boolean): T[] {
  const list = raw.some((s) => s.promoEnd) ? raw.map((s) => {
    if (!s.promoEnd) return s;
    const c = { ...s, end: s.endOwn || s.adj || s.end !== PROMO_END ? s.end : s.promoEnd };
    delete c.promoEnd;
    return c;
  }) : raw;
  if (!active) return list;
  const last = list
    .filter((s) => !s.needs && !s.inventory && !s.custom && !/^mezi/i.test(s.name.trim()) && s.end > s.start && s.end >= "20:00")
    .sort((a, b) => b.end.localeCompare(a.end))[0];
  if (!last || last.adj || last.endOwn) return list;
  return list.map((s) => (s.id === last.id ? { ...s, end: PROMO_END, promoEnd: s.end } : s));
}
// Pro Zebru: je datum akční den s delší odpolední? (platí od 18. 1. 2027, ne na Štědrý den)
export const isLongPromoDate = (dt: Date) =>
  (dt.getDay() === 3 || dt.getDay() === 0) && dt.getTime() >= new Date(2027, 0, 18).getTime() && !(dt.getMonth() === 11 && dt.getDate() === 24);
