/* ---------- Logika konverzací ----------
 * Jedno místo, které rozhoduje: co zpráva znamená, komu patří, kdo na ni odpoví, kdo jen dá palec a kdo mlčí.
 * AI (když je zapnutá) dostane hotové rozhodnutí a jen ho řekne po svém. Když odpoví mimo, použije se text odsud.
 * Žádná funkce tady nemění data hry. */

export type Act =
  | "prani" | "pozdrav" | "diky" | "pochvala" | "omluva" | "soucit" | "uzavreni" | "pokec" // společenské
  | "dostupnost" | "nabidka" | "ukol" | "dotaz" | "oznameni" | "ano" | "ne"; // pracovní
export type Grp = "dm" | "brig" | "vedeni" | "manazeri" | "pekarna" | "vsichni";
export type Topic = "svatky" | "osobni" | "smeny" | "dovolena" | "pekarna" | "technika" | "uklid" | "pokladna" | "objednavky" | "zbozi" | "penize" | "nabor" | "jine";
export type Man = {
  id: string; name: string; role: string; brig: boolean; lead: boolean; baker: boolean; tech?: boolean; boss?: boolean; deputy?: boolean;
  contract: string; personality: string; onDuty: boolean; away?: string; // away = dovolená / nemoc
  days: number; // kolik dní na prodejně pracuje
  next?: string; // kdy má další směnu („zítra odpolední 13:30–21:30“)
  buddy?: string; chief?: string; // s kým si rozumí, kdo je jeho vedoucí
};
export type Line = { me: boolean; who?: string; text: string; ms: number };
export type Read = {
  act: Act; topic: Topic; to: string[]; about: string[]; // to = koho oslovuje, about = o kom se mluví
  question: boolean; closed: boolean; // closed = konverzace už je uzavřená, není na co odpovídat
  answers?: Line; // na kterou nezodpovězenou otázku kolegy zpráva odpovídá
  turned: boolean; // změna tématu proti předchozí zprávě
  occasion?: "vanoce" | "novyrok" | "velikonoce" | "narozeniny" | "svatek" | "vikend" | "den" | "noc" | "dovolena";
  time?: string; src: string;
};
export type Plan = { who: string; mode: "text" | "emoji"; emoji?: string; after: number }; // after = za kolik vteřin

export const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const words = (t: string) => norm(t).split(/[^a-z0-9]+/).filter(Boolean);
export const SOCIAL: Act[] = ["prani", "pozdrav", "diky", "pochvala", "omluva", "soucit", "uzavreni", "pokec"];
export const isSocial = (a: Act) => SOCIAL.includes(a);

/* ---------- Jména ---------- */
const NICK: Record<string, string> = { lucko: "lucie", luci: "lucie", marky: "marketa", makyno: "marketa", honzo: "jan", honza: "jan", pepo: "josef", jirko: "jiri", kubo: "jakub", tome: "tomas", ondro: "ondrej", ondra: "ondrej", vaso: "vaclav", mato: "matej", niko: "nikola", niki: "nikola", kaco: "katerina", verco: "veronika", terko: "tereza", danco: "dana", misko: "michal", miso: "michaela", evco: "eva", anco: "anna", stando: "stanislav", zdenko: "zdenek" };
// Kmeny jména: David → david(e), Pavel → pavl(e), Marek → mark(u), Petra → petr(o).
const stems = (first: string): string[] => {
  const f = norm(first);
  if (f.length <= 3) return [f.replace(/[aeiouy]$/, "") || f];
  const base = f.replace(/(ie|[aeiouy])$/, "");
  const out = [base];
  if (/(e)[lk]$/.test(f)) out.push(f.replace(/e([lk])$/, "$1"));
  return out;
};
const ENDS = new Set(["", "a", "e", "o", "u", "i", "y", "ovi", "em", "ou", "ie", "ii", "i", "emu", "im", "iho", "imu", "eho"]);
const hits = (w: string, first: string) => {
  if (NICK[w] === norm(first)) return true;
  if (w === norm(first)) return true;
  return stems(first).some((s) => s.length >= 2 && w.startsWith(s) && ENDS.has(w.slice(s.length)) && (s.length >= 3 || w.length <= 4));
};
const PREP = new Set(["za", "misto", "od", "s", "se", "pro", "k", "ke", "o", "u", "na", "bez", "po", "kvuli", "jako"]);
// Slova, která vypadají jako jméno, ale jménem skoro nikdy nejsou.
const NOT_NAME = new Set(["dan", "den", "dana", "dani", "mile", "mila", "rada", "rad", "radi", "ruze", "viky", "ale", "ales"]);
export function findPeople(text: string, men: Man[], hist: Line[] = []): { to: string[]; about: string[] } {
  const ws = words(text), to = new Set<string>(), about = new Set<string>();
  const byFirst = new Map<string, Man[]>();
  men.forEach((m) => { const f = norm(m.name.split(" ")[0]); byFirst.set(f, [...(byFirst.get(f) ?? []), m]); });
  const lastSpeaker = [...hist].reverse().find((h) => !h.me && h.who)?.who;
  byFirst.forEach((list, f) => ws.forEach((w, i) => {
    if (!hits(w, f) || (NOT_NAME.has(w) && w !== f)) return;
    if (w === "ales" && !/Aleš/.test(text)) return;
    // Příjmení vedle jména rozhodne, o koho jde; jinak ten, s kým se zrovna mluví, a kdo je v práci.
    const next = ws[i + 1] ?? "";
    const bySur = list.filter((m) => { const s = norm(m.name.split(" ").slice(1).join(" ")); return s.length >= 3 && next.startsWith(s.slice(0, Math.max(3, s.length - 2))); });
    const one = bySur[0] ?? list.find((m) => m.id === lastSpeaker) ?? list.find((m) => m.onDuty) ?? list[0];
    (PREP.has(ws[i - 1] ?? "") ? about : to).add(one.id);
  }));
  // Jméno uprostřed věty („řekni Petrovi“, „ať Jakub doplní“) není oslovení, když je ve zprávě oslovený někdo jiný na začátku.
  const start = men.filter((m) => ws.slice(0, 3).some((w) => hits(w, m.name.split(" ")[0])) && to.has(m.id));
  if (start.length) [...to].forEach((id) => { if (!start.some((m) => m.id === id) && !new RegExp(`(,|\\ba\\b)\\s*${norm(men.find((m) => m.id === id)?.name.split(" ")[0] ?? "").slice(0, 3)}`).test(norm(text))) { to.delete(id); about.add(id); } });
  about.forEach((id) => to.delete(id));
  return { to: [...to], about: [...about] };
}

/* ---------- Co zpráva znamená ---------- */
const TOPICS: [Topic, RegExp][] = [
  ["svatky", /vanoc|vanoci|svatk|novy rok|noveho roku|silvestr|velikonoc|narozenin/],
  ["dovolena", /dovolen|\bvolno\b|\bvolna\b(?! smen)/],
  ["smeny", /\bsmen|rozpis|zaskoc|zaskok|prijit|prijdes|prisel|prisla|dorazi|odpoledni|\branni\b|\bnocni\b|zavira|\bdriv|\bdyl|\bdele\b|zustat|vymenit s|prohod/],
  ["pekarna", /pekar|pecivo|peciva|pecen|\bpec\b|\bpece\b|rohlik|chleb|baget|upec|napec|kobli|rozmraz/],
  ["technika", /oprav|nefung|porouch|rozbit|servis|zavad|technik|zebra|tiskarn|nejde (kas|pokl|pec|chlad|vah|dver)|\blednic|chladak|mrazak nejde/],
  ["uklid", /uklid|uklizen|uklizej|vytri|umyj|spina|spinav|poradek|bordel|zamet|kos[eu]\b/],
  ["pokladna", /pokladn|\bkas[auey]\b|kasou|fronta|front[ye]\b|samoobsluh|\bsco\b/],
  ["objednavky", /objedn|zavoz|dodavk/],
  ["penize", /trzb|obrat|naklad|vyplat|mzd|\bplat(u|y|em)?\b|bonus|odmen/],
  ["nabor", /pohovor|nabor|uchazec|novacek|nastup/],
  ["zbozi", /dopln|zbozi|regal|sklad|prosl|zlevn|slev|odepis|odpis|aptzas|palet|cenovk|mlek|maso|masa|ovoce|zelenin|napoj|jogurt|banan|leto|akcni/],
];
export const topicOf = (n: string): Topic => TOPICS.find(([, r]) => r.test(n))?.[0] ?? "jine";

const WISH = /preji|preju|prejeme|popra|vesel[eya]|stastn|krasn[eya]|hezk[eya]|prijemn|pohodov|klidn[eya] (svat|vanoc)|uzij|uzijte|vsechno nejlepsi|vse nejlepsi|dobrou/;
const occasionOf = (n: string): Read["occasion"] | undefined =>
  /vanoc|svatk[yu]|stedry|stedreho/.test(n) ? "vanoce" : /novy rok|noveho roku|noveho roku|silvestr|roku 20|do noveho/.test(n) ? "novyrok" : /velikonoc/.test(n) ? "velikonoce"
  : /narozenin|vsechno nejlepsi|vse nejlepsi/.test(n) ? "narozeniny" : /\bsvatek\b|jmenin/.test(n) ? "svatek" : /vikend/.test(n) ? "vikend" : /dobrou noc|\bdobrou\b/.test(n) ? "noc"
  : /dovolen/.test(n) ? "dovolena" : /(hezk|krasn|pekn|prijemn|pohodov)\w* (den|vecer|odpoledne|dopoledne|zbytek)/.test(n) ? "den" : undefined;
const VERB = "(dopln|uklid|uklizej|vytri|umyj|priprav|nachystej|zkontroluj|prover|proveri|udelej|dodelej|vyhod|vyrad|odepis|zlevni|objednej|vymen(te)? cenovk|spocitej|prepocitej|zavolej|posli|napis|sezen|napec|upec|dohlidn|zajisti|zarid|postarej|pohlidej|otevri|zavri|prines|odnes|vyvez|rozvez|vybal|zapis|nezapomen|mrkni|koukni|podivej|projdi|vezmi|dej|hod|presun|umist|vyres|oprav|sundej|vyndej|vyloz|naskladn|uprav|rekni|vyrid|pripomen|zauc|vysvetli)(te|ej|ejte|i|ite|im|e)?";
const TASK = new RegExp(`(^|[,.!;:] ?|\\bprosim( te| vas)?,? |\\ba |\\bat |\\bpak |\\bjeste |\\bhned )${VERB}\\b`);
const NEED = /potrebuj[iu][ ,]+(aby|at|mit|to|od|udelat|doplnit|uklidit|pripravit)|je (potreba|treba|nutne)|musi (byt|se)|musite|musis|at je (to )?(hotov|priprav|uklizen|dopln)|prosim (o|dopln|uklid|priprav)|chci,? (aby|at)|ukol( pro|:)/;
const ASKDO = /(muzes|muzete|mohl bys|mohla bys|mohli byste|zvladnes|zvladnete|slo by|stihnes|dokazes)/;
const COME = /prij[idt]|prijdes|prisel|prisla|dorazi|zaskoc|zastoup|zustat|zustan|nastoup|vzit (si )?(smen|ranni|odpoledni|nocni|to za|za)|vezmes (si )?(smen|ranni|odpoledni|nocni|to za|za)|\bdriv|\bdyl|\bdele\b|pozdeji|prohodi|vymenit s/;
const OFFER = /((kdo|nekdo|komu|nekomu).{0,50}(smen|prijit|prijde|zaskoc|vezme|vzit|\branni|odpoledni|\bnocni|muze (v|zitra|dnes|na|pristi)))|((voln[aou]+|shanim|hledam|potrebuj[iu]|chybi).{0,40}(smen|lidi|cloveka|brigadnik|nekoho|zaskok|\branni|odpoledni|\bnocni))/;
const QWORD = /^(kdo|co|kdy|kde|kam|kolik|jak|proc|ktery|ktera|ktere|jaky|jaka|jake|ma|mas|mate|je|jsou|bude|budes|dela|vi|vite|vis|muzu|chces|chybi)\b/;
const YES = /^(jo+|ano|jasne|jasny|ok|okej|oukej|dobre|dobra|souhlas|souhlasim|klidne|urcite|muzes|jdi do toho|udelej to|tak jo|plati|domluveno|schvaluj[iu]|schvaleno|zavolej( ho)?|vyhod to|zlevni to|posli( to)?|presne|prosim)\b/;
const NO = /^(ne+|nene|nech to|nechej|radsi ne|zatim ne|neni treba|neni potreba|nemusis|nevolej|nedelej|teď ne|ted ne|zamitam|nejde to|nemuzes)\b/;
const THX = /\b(dik|diky|dikes|dekuj[iu]|dekuju|dekujeme|dikec|dekovat|podekovat)\b/;
const GOOD = /\b(vyborne|super|parada|skvele|perfektni|perfektne|bezva|fajn|spica|nadhera|bomba)\b/;
const PRAISE = /(dobra|skvela|super|vyborna|parad\w*|perfektni|krasna|uzasna) prace|dobre jste|skvele jste|zvladl[iay]? (jste|jsi)|(jste|jsi) (super|skvel|nejlepsi|borc|zlat|hvezd|jednicka)|klobouk dolu|smekam|pochval|jsem na vas (hrdy|pysny)|makal[iay]?/;
const CHAT = /jak se (mas|mate|dari|citis|vede)|co (delas|delate|podnikas)|jak (bylo|bylo o vikendu|jde zivot|ses vyspal)|co doma|uz mas (stromecek|darky|nabaleno|napeceno)|co (jste |jsi )?(dostal|darek|jezisek)|videl[ai]? jsi|zapas|film|serial|pocasi|kafe|kavu|na pivo|haha|😂|😄/;

const stripName = (n: string, men: Man[]) => n.replace(/^\s*(ahoj|cau|cus|nazdar|dobry den|dobre rano|dobry vecer|zdravim|hoj|hej|hele|tak|no)[ ,!.]*/, "").replace(/^([a-z]+)[ ,!]+/, (all, w: string) => (men.some((m) => hits(w, m.name.split(" ")[0])) || ["lidi", "vsem", "vsichni", "tyme", "kolegove", "holky", "kluci"].includes(w) ? "" : all)).replace(/^(prosim te|prosim vas|prosim)[ ,]+/, "");
const hours = (ms: number) => ms / 3600000;

export function readMessage(text: string, grp: Grp, men: Man[], hist: Line[], now: number): Read {
  const n = norm(text).replace(/\s+/g, " ").trim(), body = stripName(n, men);
  const { to, about } = findPeople(text, men, hist);
  const occasion = occasionOf(n), question = /\?/.test(text) || (QWORD.test(body) && !/^je (potreba|treba|nutne)/.test(body));
  const time = n.match(/\b(\d{1,2})[:.](\d{2})\b(?!\d*\.)/)?.slice(1, 3).join(":") ?? n.match(/\b(?:v|na|od|do) (\d{1,2})\b(?! ?(ks|kus|%|lid|dn|\.))/)?.[1];
  // Poslední nezodpovězená otázka kolegy (nejvýš 12 hodin stará, po ní už jsem nic nepsal).
  const lastMe = hist.map((h) => h.me).lastIndexOf(true);
  const after = hist.slice(lastMe + 1).filter((h) => !h.me);
  const answers = [...after].reverse().find((h) => /\?/.test(h.text) && hours(now - h.ms) < 12);
  const prev = hist[hist.length - 1];
  const wish = !!occasion && (WISH.test(n) || occasion === "narozeniny" || /^(krasne|vesele|hezke|stastne)/.test(body)) && !/kdo |kdy |muzes|potrebuj/.test(body);
  const thanks = THX.test(n), praise = PRAISE.test(n), short = body.split(" ").length <= 5;
  const task = TASK.test(` ${body}`.trimStart()) || new RegExp(`^([a-z]+ )?${VERB}\\b`).test(body) || NEED.test(n) || (ASKDO.test(n) && !COME.test(n) && !/^muzes$/.test(body));
  let act: Act;
  if (grp !== "dm" && !to.length && OFFER.test(n) && !wish) act = "nabidka";
  else if (!wish && COME.test(n) && (ASKDO.test(n) || /prijdes|prijdete|zaskocis|zustanes|potrebuj|vezmes|prijd\b|prisel bys|prisla bys/.test(n))) act = "dostupnost";
  else if (wish) act = task && !/uzij|odpoc/.test(body) && TASK.test(body) ? "ukol" : "prani";
  else if (/\b(uzdrav|brzy se uzdrav|at je ti (brzy )?lip|drz se|lez a|uprimnou soustrast|je mi (to )?lito|to me mrzi)/.test(n)) act = "soucit";
  else if (answers && YES.test(body) && short) act = "ano";
  else if (answers && NO.test(body)) act = "ne";
  else if (thanks && !task && !(question && !short)) act = "diky";
  else if (praise && !question) act = "pochvala";
  else if (/^(promin|sorry|omlouvam|pardon|moje chyba)/.test(body) || /omlouvam se/.test(n)) act = "omluva";
  else if (CHAT.test(n) && !task) act = "pokec";
  else if (task && !(question && QWORD.test(body))) act = "ukol";
  else if (question) act = "dotaz";
  else if (!body || /^(ahoj|cau|dobry den|dobre rano|dobry vecer|zdravim|hoj|nazdar)[ !.,]*$/.test(n)) act = "pozdrav";
  else if (short && (YES.test(body) || GOOD.test(body) || NO.test(body) || !/[a-z]/.test(body))) act = "uzavreni";
  else act = "oznameni";
  const topic: Topic = act === "prani" ? "svatky" : isSocial(act) ? "osobni" : topicOf(n);
  const prevTopic = prev ? topicOf(norm(prev.text)) : null;
  // Uzavřená konverzace: na poděkování už jednou odpověděl, nebo zpráva sama nic nečeká.
  const said = [...hist].reverse().find((h) => !h.me);
  const bye = !!said && hist[hist.length - 1] === said && /neni zac|nemas zac|rado se stalo|v pohode, rad|za malo/.test(norm(said.text)) && hours(now - said.ms) < 12;
  return { act, topic, to, about, question, answers: act === "ano" || act === "ne" ? answers : answers && !question && !isSocial(act) ? answers : undefined, closed: act === "uzavreni" || (bye && (act === "diky" || act === "pochvala")),
    turned: !!prevTopic && prevTopic !== topic && prevTopic !== "jine" && topic !== "jine", occasion, time, src: text };
}

/* ---------- Povaha: jak kdo píše ---------- */
const hash = (s: string) => { let x = 11; for (const c of s) x = (x * 33 + c.charCodeAt(0)) % 100003; return x; };
export type Voice = { tone: "formal" | "vecny" | "volny" | "suchy"; talk: number; emoji: number; short: boolean; woman: boolean };
export function voiceOf(m: Man): Voice {
  const p = norm(m.personality), woman = /(ova|a|e)$/.test(norm(m.name)) && !/(jiri|ota|honza|vasa|rene|kuba)\b/.test(norm(m.name));
  let talk = m.boss ? 0.55 : m.lead ? 0.5 : m.brig ? 0.45 : 0.35;
  let emoji = m.brig ? 0.7 : m.boss ? 0.15 : m.lead ? 0.35 : 0.4;
  let tone: Voice["tone"] = m.boss ? "formal" : m.lead ? "vecny" : m.brig ? "volny" : hash(m.id) % 3 ? "volny" : "vecny";
  if (/upovidan|ukecan|vtipal|pozitivn|energick|pohodar/.test(p)) { talk += 0.3; emoji += 0.2; if (!m.boss) tone = "volny"; }
  if (/tich|mluvi malo|klidn/.test(p)) { talk -= 0.2; emoji -= 0.15; }
  if (/bruco|mluvi malo/.test(p)) { tone = "suchy"; emoji = 0; }
  if (/prisn|puntick|preciz|systemat|pecliv/.test(p) && tone === "volny" && !m.brig) tone = "vecny";
  return { tone, talk: Math.max(0.1, Math.min(0.95, talk)), emoji: Math.max(0, Math.min(1, emoji)), short: /tich|mluvi malo|bruco/.test(p) || hash(m.id) % 4 === 0, woman };
}
export function profileText(m: Man): string {
  const v = voiceOf(m);
  return [
    `Jsi ${m.name}, ${m.role.toLowerCase()} v supermarketu (${m.contract}). Povaha: ${m.personality}.`,
    m.days < 30 ? "Pracuješ tu krátce, ještě se zaučuješ." : m.days > 200 ? "Pracuješ tu dlouho a máš zkušenosti." : "",
    `Styl psaní: ${v.tone === "formal" ? "profesionální a organizační, celé věty" : v.tone === "vecny" ? "věcný, k věci, bez omáčky" : v.tone === "suchy" ? "stručný a suchý, bez emoji" : "uvolněný a přátelský"}${v.short ? ", píšeš hodně krátce" : ""}${v.emoji > 0.5 ? ", občas emoji" : v.emoji < 0.2 ? ", emoji nepoužíváš" : ""}.`,
    m.boss ? "Zodpovídáš za celou prodejnu." : m.deputy ? "Zodpovídáš za chod směny, rozpis a lidi." : m.baker && m.lead ? "Zodpovídáš za pekárnu." : m.lead ? "Zodpovídáš za provoz na své směně." : m.baker ? "Děláš v pekárně, jiné věci neřídíš." : "O směnách, objednávkách ani lidech nerozhoduješ, to dělá vedení.",
    m.chief ? `Tvůj vedoucí: ${m.chief}.` : "", m.buddy ? `Nejlíp si rozumíš s: ${m.buddy}.` : "",
    `Piš v ${v.woman ? "ženském" : "mužském"} rodě.`,
  ].filter(Boolean).join(" ");
}

/* ---------- Kdo odpoví a kdo mlčí ---------- */
export const GROUP_INFO: Record<Exclude<Grp, "dm">, { name: string; aim: string; topics: Topic[] }> = {
  brig: { name: "Brigádníci", aim: "směny brigádníků, kdy kdo může, výměny směn a společná oznámení", topics: ["smeny", "dovolena"] },
  vedeni: { name: "Vedení", aim: "provoz a organizace, lidi, výsledky a pokyny manažera", topics: ["zbozi", "smeny", "technika", "uklid", "pokladna", "objednavky", "nabor", "pekarna"] },
  manazeri: { name: "Manažeři", aim: "řízení prodejny mezi manažerem a zástupkyněmi", topics: ["smeny", "penize", "nabor", "objednavky"] },
  pekarna: { name: "Pekárna", aim: "příprava pekárny, výrobky, časy pečení a problémy s provozem pekárny", topics: ["pekarna", "technika"] },
  vsichni: { name: "Všichni zaměstnanci", aim: "důležitá oznámení, společné informace a akce pro celý tým", topics: ["svatky"] },
};
// Umí na to tenhle člověk odpovědět? (co nezná nebo nemá na starosti, na to neodpovídá jako odborník)
export function knows(m: Man, t: Topic): boolean {
  if (m.boss || m.deputy) return true;
  if (t === "pekarna") return m.baker || m.lead;
  if (t === "technika") return !!m.tech || m.lead;
  if (t === "objednavky" || t === "nabor") return m.lead;
  if (t === "penize") return false;
  return true;
}
const REACT: Partial<Record<Act, string[]>> = { prani: ["❤️", "🎄", "🥰", "🙏"], diky: ["❤️", "👍", "🙏"], pochvala: ["❤️", "💪", "😊"], oznameni: ["👍", "👌", "✅"], ukol: ["👍", "👌"], omluva: ["👍", "❤️"], pokec: ["😄", "👍"], uzavreni: ["👍"], soucit: ["❤️"], pozdrav: ["👋"] };
export function reactFor(r: Read, i = 0): string {
  const l = r.act === "prani" ? (r.occasion === "vanoce" ? ["❤️", "🎄", "🥰", "🙏"] : r.occasion === "novyrok" ? ["🥂", "❤️", "🎉"] : r.occasion === "narozeniny" || r.occasion === "svatek" ? ["🎉", "❤️"] : ["❤️", "👍", "🙏"]) : REACT[r.act] ?? ["👍"];
  return l[i % l.length];
}
export function planReplies(r: Read, grp: Grp, men: Man[], rnd: () => number = Math.random): Plan[] {
  const pool = men.filter((m) => m.away !== "Nemoc" || grp === "dm");
  if (!pool.length) return [];
  const wait = (m: Man, i = 0) => Math.round((m.onDuty ? 10 + rnd() * 35 : m.away ? 240 + rnd() * 600 : 70 + rnd() * 240) + i * (18 + rnd() * 40));
  const text = (m: Man, i = 0): Plan => ({ who: m.id, mode: "text", after: wait(m, i) });
  const emo = (m: Man, i: number): Plan => ({ who: m.id, mode: "emoji", emoji: reactFor(r, i), after: Math.round(8 + rnd() * 160 + i * 15) });
  if (grp === "dm") {
    const m = pool[0];
    if (r.closed) return r.act === "uzavreni" ? [] : rnd() < 0.5 ? [{ ...emo(m, 0), emoji: "👍" }] : [];
    if (r.act === "oznameni" && voiceOf(m).short && rnd() < 0.5) return [{ ...emo(m, 0), emoji: "👍" }];
    return [text(m)];
  }
  const shuffled = pool.map((m) => ({ m, k: rnd() * 0.6 + voiceOf(m).talk + (m.onDuty ? 0.15 : 0) })).sort((a, b) => b.k - a.k).map((x) => x.m);
  const emos = (skip: string[], max: number) => shuffled.filter((m) => !skip.includes(m.id)).slice(0, max).map((m, i) => emo(m, i));
  // Oslovení lidé odpovídají sami, ostatní do toho nemluví.
  const named = r.to.map((id) => pool.find((m) => m.id === id)).filter((m): m is Man => !!m);
  if (named.length) return r.closed ? named.slice(0, 1).map((m) => emo(m, 0)) : named.map((m, i) => text(m, i));
  if (r.closed) return emos([], 1);
  const n = pool.length;
  switch (r.act) {
    case "prani": {
      const w = shuffled.slice(0, Math.min(n, n <= 3 ? n : n <= 8 ? 2 + Math.round(rnd()) : 3 + Math.round(rnd() * 2)));
      return [...w.map((m, i) => text(m, i)), ...emos(w.map((m) => m.id), Math.min(5, Math.round(n * 0.4)))];
    }
    case "pochvala": case "diky": {
      const w = rnd() < 0.6 ? shuffled.slice(0, 1) : [];
      return [...w.map((m) => text(m)), ...emos(w.map((m) => m.id), Math.min(4, Math.max(1, Math.round(n * 0.4))))];
    }
    case "pozdrav": case "pokec": return shuffled.slice(0, Math.min(2, n)).map((m, i) => text(m, i));
    case "omluva": case "soucit": case "uzavreni": return emos([], 2);
    case "oznameni": {
      const w = rnd() < 0.3 ? shuffled.slice(0, 1) : [];
      return [...w.map((m) => text(m)), ...emos(w.map((m) => m.id), Math.min(5, Math.max(1, Math.round(n * 0.45))))];
    }
    case "ano": case "ne": { const m = pool.find((x) => x.id === r.answers?.who) ?? shuffled[0]; return [text(m)]; }
    default: {
      // Úkol nebo dotaz: jeden odpovědný člověk (podle oboru, přednost má ten, kdo je na směně).
      const fit = pool.filter((m) => knows(m, r.topic));
      const score = (m: Man) => (m.onDuty ? 4 : 0) + (r.topic === "pekarna" && m.baker ? 3 + (m.lead ? 2 : 0) : 0) + (r.topic === "technika" && m.tech ? 4 : 0)
        + (["smeny", "penize", "nabor"].includes(r.topic) ? (m.boss ? 3 : m.deputy ? 2.5 : 0) : 0) + (m.boss && grp === "manazeri" ? 5 : 0) + (m.lead ? 1 : 0) + rnd();
      const m = [...(fit.length ? fit : pool)].sort((a, b) => score(b) - score(a))[0];
      return [text(m), ...(r.act === "ukol" ? emos([m.id], Math.min(2, n - 1)) : [])];
    }
  }
}
// V noci (23–6) lidi, kteří nejsou v práci, spí – odpověď přijde ráno.
export const wakeDelay = (hour: number, minute: number, onDuty: boolean, rnd: () => number = Math.random) => {
  if (onDuty || (hour >= 6 && hour < 23)) return 0;
  return (((hour >= 23 ? 24 - hour : -hour) + 6) * 60 - minute + 20 + Math.round(rnd() * 70)) * 60;
};

/* ---------- Co řekne, když není AI ---------- */
export type SayCtx = { used: string[]; redirect?: string; asker?: string; rnd?: () => number };
const occText = (o: Read["occasion"]): string[] => o === "vanoce" ? ["krásné Vánoce", "krásné svátky", "veselé Vánoce", "pohodové svátky"] : o === "novyrok" ? ["všechno nejlepší do nového roku", "šťastný nový rok"] : o === "velikonoce" ? ["hezké Velikonoce"]
  : o === "vikend" ? ["hezký víkend"] : o === "noc" ? ["dobrou noc"] : o === "dovolena" ? ["hezkou dovolenou"] : ["hezký den"];
export function say(m: Man, r: Read, c: SayCtx): string {
  const rnd = c.rnd ?? Math.random, v = voiceOf(m), g = (he: string, she: string) => (v.woman ? she : he);
  const used = new Set(c.used.map((t) => norm(t).replace(/[^a-z0-9 ]/g, "").trim()));
  const heads = new Set([...used].map((t) => t.slice(0, 11)));
  const pickNew = (l: string[]) => { const clean = (t: string) => norm(t).replace(/[^a-z0-9 ]/g, "").trim(), diff = l.filter((t) => !heads.has(clean(t).slice(0, 11))), free = diff.length ? diff : l.filter((t) => !used.has(clean(t))); const a = free.length ? free : l; return a[Math.floor(rnd() * a.length)]; };
  const e = (s: string) => (rnd() < v.emoji ? ` ${s}` : "");
  const me = m.lead || m.boss;
  switch (r.act) {
    case "prani": {
      if (r.occasion === "narozeniny" || r.occasion === "svatek") return pickNew([`Moc děkuju, to potěší!${e("🥰")}`, `Díky, že sis vzpomněl!${e("🙂")}`, `Děkuju moc!${e("❤️")}`]);
      if (r.occasion === "dovolena") return pickNew([`Díky, budu odpočívat.${e("😎")}`, `Děkuju, těším se.${e("🙂")}`]);
      const w = occText(r.occasion);
      const l = w.flatMap((x) => [`Děkuju, i tobě ${x}!${e("🙂")}`, `Díky, tobě taky ${x}!${e(r.occasion === "vanoce" ? "🎄" : "🙂")}`, `Moc děkuju, ${x} i tobě.`, ...(r.occasion === "vanoce" ? [`Díky, i tobě a rodině ${x}!${e("❤️")}`, `Děkujeme, i tobě ${x}!`] : [])]);
      if (v.tone === "volny") l.push(`${g("Rád", "Ráda")} bych popřál${g("", "a")} totéž, užij si to s rodinou.${e("❤️")}`, ...w.map((x) => `Díky moc! Tobě taky ${x} a hlavně odpočívej${e("😊")}`), `Tobě taky, užij si to!${e("🎄")}`);
      if (v.tone === "suchy") return pickNew([...w.map((x) => `Díky, tobě taky ${x}.`), "Díky, tobě taky.", "Nápodobně."]);
      if (v.tone === "formal") return pickNew(w.flatMap((x) => [`Děkuji, i tobě a tvé rodině přeji ${x}.`, `Děkuji za přání. I tobě ${x}.`]));
      return pickNew(l);
    }
    case "pozdrav": return pickNew(v.tone === "volny" ? [`Čau!${e("👋")}`, `Ahoj!${e("🙂")}`, "Ahojky, co potřebuješ?"] : v.tone === "suchy" ? ["Ahoj.", "Zdar."] : ["Ahoj, copak potřebuješ?", "Ahoj."]);
    case "diky": return pickNew(v.tone === "formal" ? ["Není zač.", "Není zač, od toho tu jsme."] : v.tone === "suchy" ? ["Není zač.", "Za málo."] : [`Není zač.${e("🙂")}`, `Nemáš zač!${e("😊")}`, "Za málo.", `Není zač, ${g("rád", "ráda")} pomůžu.`]);
    case "pochvala": return pickNew(v.tone === "suchy" ? ["Díky.", "Dík, to se cení."] : [`Díky, to potěší.${e("🙂")}`, `Děkuju, to ${g("jsem rád", "jsem ráda")}!${e("😊")}`, `Díky moc! Ale je to práce celé party.${e("💪")}`, "Díky, vážím si toho."]);
    case "omluva": return pickNew(["V pohodě, nic se neděje.", "To je dobrý, stane se.", `V klidu.${e("🙂")}`]);
    case "soucit": return pickNew(["Díky, to je od tebe hezké.", `Děkuju, snad bude brzy líp.${e("🙏")}`, "Díky, vážím si toho."]);
    case "pokec":
      if (/jak se|jak je|dari|citis|vede/.test(norm(r.src))) return pickNew([m.onDuty ? "Dobrý, jen je co dělat. Co ty?" : "Dobrý, zrovna odpočívám. Co ty?", `Fajn, díky za optání.${e("🙂")} A ty?`, "Ujde to, díky. Jak se máš ty?"]);
      return pickNew([`Haha, to jo.${e("😄")}`, `To určitě.${e("🙂")}`, "Uvidíme."]);
    case "uzavreni": return "👍";
    case "ano": return pickNew(["Dobře, zařídím to.", `Ok, jdu na to.${e("👍")}`, "Jasně, postarám se o to."]);
    case "ne": return pickNew(["Dobře, nechám to být.", "Ok, jak myslíš.", "Rozumím, nic dělat nebudu."]);
    case "oznameni": return pickNew(v.tone === "formal" ? ["Děkuji za informaci.", "Rozumím, beru na vědomí."] : [`Díky za info.${e("👍")}`, "Ok, vím o tom.", "Jasně, beru na vědomí.", "Dobře, díky."]);
    case "ukol":
      if (c.redirect) return pickNew([`To nemám na starosti já, řeší to ${c.redirect}.`, `S tím bohužel nepomůžu, to dělá ${c.redirect}.`]);
      if (r.topic === "pekarna" && r.time) return pickNew([`Rozumím, zajistím, aby byla pekárna v ${r.time.includes(":") ? r.time : `${r.time}:00`} připravená.`, `Počítám s tím, pekárna bude v ${r.time.includes(":") ? r.time : `${r.time}:00`} nachystaná.`]);
      return pickNew(v.tone === "formal" || me ? ["Rozumím, zajistím to.", "Dobře, postarám se o to.", "Beru si to na starost."] : [`Jasně, udělám to.${e("👍")}`, "Ok, vezmu si to.", "Dobře, jdu na to."]);
    case "dotaz":
      if (c.redirect) return pickNew([`To nevím, ale určitě to ví ${c.redirect}.`, `Do toho nevidím, ví to ${c.redirect}.`]);
      return pickNew(["To takhle z hlavy nevím.", "To přesně nevím, nechci ti říct blbost."]);
    case "dostupnost": return "A na kdy to potřebuješ?";
    default: return "Ok.";
  }
}

/* ---------- Pokyny pro AI a kontrola její odpovědi ---------- */
const ACT_TEXT: Record<Act, string> = {
  prani: "je to přání. Poděkuj a popřej totéž, nic jiného. Žádná práce, směny, dovolené ani otázky.",
  pozdrav: "je to jen pozdrav. Pozdrav stejně krátce.", diky: "poděkoval ti. Odpověz krátce ve stylu „není zač“ a konverzaci tím uzavři. Na nic se neptej.",
  pochvala: "chválí. Krátce poděkuj, nic nepřidávej.", omluva: "omlouvá se. Řekni, že se nic neděje.", soucit: "projevuje účast. Lidsky poděkuj.",
  uzavreni: "jen uzavírá konverzaci.", pokec: "je to osobní povídání. Odpověz lidsky a osobně, práci do toho netahej.",
  dostupnost: "ptá se, jestli můžeš přijít do práce.", nabidka: "nabízí volnou směnu.", ukol: "zadává práci. Potvrď, co uděláš, nebo řekni, proč to nejde.",
  dotaz: "ptá se. Odpověz přímo na otázku. Když odpověď není v údajích níže, řekni, že to nevíš.", oznameni: "něco oznamuje. Stačí krátce potvrdit. Neotvírej jiné téma.",
  ano: "souhlasí s tím, na co ses ptal(a).", ne: "odmítá to, na co ses ptal(a). Přijmi to.",
};
export function promptFor(m: Man, r: Read, grp: Grp, boss: string, hist: string, decision: string, facts: string): string {
  const group = grp === "dm" ? `Píšeš si soukromě na WhatsAppu. Druhá strana je ${boss}, tvůj nadřízený. Tykáte si.` : `Jste ve WhatsApp skupině „${GROUP_INFO[grp].name}“, která je na: ${GROUP_INFO[grp].aim}. Píše do ní i ${boss}, nadřízený všech. Tykáte si. Piš jen za sebe.`;
  return [profileText(m), group, m.onDuty ? "Právě jsi v práci." : m.away ? `Právě nejsi v práci (${m.away.toLowerCase()}).` : "Právě nejsi v práci, píšeš z volna.",
    `Zpráva, na kterou odpovídáš: „${r.src}“. Význam: ${ACT_TEXT[r.act]}`,
    r.answers ? `Odpovídá tím na tuhle otázku: „${r.answers.text}“.` : "", r.turned ? "Změnilo se téma, ke starému se nevracej." : "",
    decision ? `Tohle ve zprávě musí zaznít a nesmíš to změnit: ${decision}` : "", facts ? `Údaje, které znáš (jiné si nevymýšlej):\n${facts}` : "",
    hist ? `Předchozí zprávy (od nejstarší):\n${hist}\nNeopakuj, co už někdo napsal.` : "",
    "Napiš jednu zprávu česky, 1–2 krátké věty, přirozeně jako v chatu. Bez uvozovek, bez podpisu, bez jména na začátku. Nepřidávej nic, co se zprávou nesouvisí."].filter(Boolean).join("\n");
}
const WORK = /smen|rozpis|dovolen|regal|dopln|prosl|objedn|trzb|sklad|pokladn|pekarn|palet|zavoz|servis|limit|dohod|smlouv|uklid/g;
// Odpověď AI projde, jen když se týká toho, o čem je řeč, a nepopírá rozhodnutí.
export function replyFits(ai: string | null, r: Read, used: string[], decided?: "ano" | "ne"): boolean {
  if (!ai) return false;
  const t = ai.trim(), n = norm(t);
  if (t.length < 2 || t.length > 420 || /jazykovy model|jako ai\b|umela inteligence|asistent/.test(n)) return false;
  if (used.some((u) => norm(u) === n)) return false;
  if (isSocial(r.act)) {
    const src = norm(r.src);
    if ((n.match(WORK) ?? []).some((w) => !src.includes(w))) return false;
    if (/\?/.test(t) && !["pokec", "pozdrav"].includes(r.act)) return false;
    if (t.length > 200) return false;
    if (r.act === "prani" && !/dik|dek|taky|tobe|napodobne|krasn|vesel|hezk/.test(n)) return false;
  }
  const no = /nemuzu|nemohu|nejde|nepujde|bohuzel|nestihnu|nezvladnu/.test(n);
  if (decided === "ano" && no) return false;
  if (decided === "ne" && !no && !/\bne\b|nemam|mam uz|jsem nemoc|dovolen|limit|odpocin/.test(n)) return false;
  return true;
}
