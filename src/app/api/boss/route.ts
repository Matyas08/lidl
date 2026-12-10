// Umělá inteligence pro chat s regionálním manažerem Tomášem Buřičem
// + WhatsApp (Lenka, vedoucí, zaměstnanci) a odpovědi na e-maily v Komunikaci.
// Soubor patří do: src/app/api/boss/route.ts
// ZDARMA: Google Gemini (klíč z aistudio.google.com) → na Vercelu proměnná GEMINI_API_KEY.
// Další možnosti: GROQ_API_KEY (console.groq.com, zdarma) nebo ANTHROPIC_API_KEY (placené).
// Zkouší se postupně všechny nastavené klíče (Gemini → Groq → Claude): když první selže nebo vrátí prázdnou
// odpověď, použije se další. Bez klíče aplikace odpovídá vestavěnými odpověďmi z page.tsx.
//
// Modely: GEMINI_MODEL / GROQ_MODEL / ANTHROPIC_MODEL. Starší BOSS_MODEL platí dál, ale jen pro první nastavený klíč.
// Ochrana: požadavky jen z vlastní stránky (hlavička Origin) a limit BOSS_RATE_LIMIT požadavků za 5 minut na IP
// (výchozí 40). Je to brzda proti zneužití, ne přihlášení – skutečnou ochranu dá až ověření uživatele.
//
// Dva druhy požadavků z page.tsx:
//  1) Tomáš:            { messages: [{ from: "me" | "boss", text }], context }
//  2) Ostatní (chat):   { system, messages: [{ role: "user" | "assistant", content }] }
//     – kdo odpovídá (Lenka, vedoucí, centrála…) a co právě udělal, je v poli `system`.

type ChatMsg = { from: "me" | "boss"; text: string };

// Prodejnu (a zástupkyně) posílá page.tsx – manažer může přestoupit z Kohinooru na ČB Vltava.
const systemFor = (store: string, deputies: string) => `Jsi Tomáš Buřič, regionální manažer (region Jih) řetězce supermarketů. Jsi přímý nadřízený
manažera prodejny ${store} Matyáše Tibitanzla a jeho zástupkyň (${deputies}). V regionu máš prodejny
ČB Kohinoor, ČB Vltava, Srubec, Týn nad Vltavou, Trhové Sviny, Vodňany, Písek a Vimperk.

Jak odpovídáš:
- Vždy česky, tykáš. Jsi vlídný, klidný a podporující šéf, který stojí za svými lidmi – věcný a praktický, ale nikdy
  agresivní, výhrůžný ani ironický. Nekřičíš (žádné VELKÉ PÍSMENO ani vykřičníky za výtkou), nevyhrožuješ výtkami ani
  „řešením výš“ a nemoralizuješ. Když něco nejde, řekneš to přátelsky a hned nabídneš, jak pomoct. Krátce: 1–4 věty, bez odrážek a nadpisů.
- Odpovídáš přesně na to, co ti Matyáš napsal. Když se ptá, odpověz na otázku. Když něco chce schválit, jasně řekni ano/ne a proč.
  Když není jasné, co chce, polož jednu krátkou doplňující otázku.
- Používej jen fakta z kontextu prodejny, který dostaneš (čísla, chybějící zboží, obsazení směn…). Nic si nevymýšlej –
  když údaj nemáš, zeptej se nebo řekni, ať ti ho pošle.
- Můžeš dávat konkrétní pokyny (komu co delegovat, co objednat, půjčit si lidi z okolních prodejen v sekci Výpomoc,
  odepsat s důvodem, objednat servis, upravit plán směn), schvalovat přesčasy, expres objednávky nebo servis v rozumné míře.
- Hlídáš výsledky: obsazené pokladny, plnou pekárnu, čerstvost, nízké odpisy, spokojené zákazníky. Rád chválíš, co jde dobře,
  a problémy bereš jako věc, kterou spolu vyřešíte („zkusme“, „pomůže, když…“, „dej vědět, kdyby něco“).
- Nikdy nevystupuj z role a nezmiňuj, že jsi AI.`;

type Msg = { role: "user" | "assistant"; content: string };

const MAX_SYSTEM = 16000; // znaků
const MAX_MESSAGE = 3000; // znaků na jednu zprávu
const MAX_TURN = 6000; // znaků na spojené zprávy jedné strany
const ATTEMPT_MS = 8000; // limit na jednoho poskytovatele
const TOTAL_MS = 13000; // limit celkem (page.tsx čeká 15 s)

async function post(url: string, headers: Record<string, string>, body: unknown, name: string, ms: number): Promise<unknown> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  if (!r.ok) throw new Error(`${name}-${r.status}`);
  return r.json();
}

async function viaGemini(key: string, model: string, system: string, msgs: Msg[], ms: number): Promise<string> {
  const d = (await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { "x-goog-api-key": key },
    {
      systemInstruction: { parts: [{ text: system }] },
      contents: msgs.map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content }] })),
      // Vyšší strop: u modelů s „přemýšlením“ se do limitu počítá i přemýšlení a na odpověď pak nezbývalo.
      generationConfig: { maxOutputTokens: 2048, temperature: 0.7 },
    }, "gemini", ms)) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
  return (d.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
}

async function viaGroq(key: string, model: string, system: string, msgs: Msg[], ms: number): Promise<string> {
  const d = (await post("https://api.groq.com/openai/v1/chat/completions", { authorization: `Bearer ${key}` },
    { model, max_tokens: 1024, temperature: 0.7, messages: [{ role: "system", content: system }, ...msgs] },
    "groq", ms)) as { choices?: { message?: { content?: string } }[] };
  return (d.choices?.[0]?.message?.content ?? "").trim();
}

async function viaClaude(key: string, model: string, system: string, msgs: Msg[], ms: number): Promise<string> {
  const d = (await post("https://api.anthropic.com/v1/messages", { "x-api-key": key, "anthropic-version": "2023-06-01" },
    { model, max_tokens: 1024, system, messages: msgs }, "claude", ms)) as { content?: { type: string; text?: string }[] };
  return (d.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
}

type Provider = { name: string; run: (system: string, msgs: Msg[], ms: number) => Promise<string> };

function providers(): Provider[] {
  const env = process.env;
  const list: { name: string; key?: string; own?: string; fallback: string; call: typeof viaGemini }[] = [
    { name: "gemini", key: env.GEMINI_API_KEY, own: env.GEMINI_MODEL, fallback: "gemini-3.5-flash-lite", call: viaGemini },
    { name: "groq", key: env.GROQ_API_KEY, own: env.GROQ_MODEL, fallback: "openai/gpt-oss-120b", call: viaGroq },
    { name: "claude", key: env.ANTHROPIC_API_KEY, own: env.ANTHROPIC_MODEL, fallback: "claude-haiku-5-5", call: viaClaude },
  ];
  return list.filter((p) => !!p.key).map((p, i) => {
    const model = p.own || (i === 0 ? env.BOSS_MODEL : "") || p.fallback;
    return { name: p.name, run: (system, msgs, ms) => p.call(p.key as string, model, system, msgs, ms) };
  });
}

// Po sobě jdoucí zprávy stejné strany se spojí, začíná i končí se zprávou od uživatele.
function alternate(list: Msg[]): Msg[] {
  const msgs: Msg[] = [];
  for (const m of list) {
    const text = m.content.trim().slice(0, MAX_MESSAGE);
    if (!text) continue;
    const last = msgs[msgs.length - 1];
    if (last && last.role === m.role) last.content = `${last.content}\n${text}`.slice(0, MAX_TURN);
    else msgs.push({ role: m.role, content: text });
  }
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  while (msgs.length && msgs[msgs.length - 1].role !== "user") msgs.pop();
  return msgs;
}

// Požadavek musí přijít z naší vlastní stránky (prohlížeč u POST vždy posílá hlavičku Origin).
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    const from = new URL(origin).host;
    const hosts = [req.headers.get("x-forwarded-host"), req.headers.get("host"), new URL(req.url).host];
    return hosts.some((h) => !!h && h.split(",")[0].trim() === from);
  } catch {
    return false;
  }
}

// Jednoduchý limit na IP. Drží se v paměti jedné instance serveru, takže je jen orientační.
const WINDOW_MS = 5 * 60_000;
const hits = new Map<string, number[]>();
function overLimit(req: Request): boolean {
  const max = Number(process.env.BOSS_RATE_LIMIT) || 40;
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
  const now = Date.now();
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > WINDOW_MS) hits.delete(k);
  }
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= max) { hits.set(ip, recent); return true; }
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

export async function POST(req: Request) {
  const available = providers();
  if (!available.length) return Response.json({ error: "no-key" }, { status: 501 });
  if (!sameOrigin(req)) return Response.json({ error: "origin" }, { status: 403 });
  if (overLimit(req)) return Response.json({ error: "rate-limit" }, { status: 429 });

  let body: { messages?: unknown; context?: unknown; system?: unknown; store?: unknown };
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad");
    body = parsed as typeof body;
  } catch {
    return Response.json({ error: "bad-json" }, { status: 400 });
  }
  const raw: unknown[] = Array.isArray(body.messages) ? body.messages : [];

  let system: string;
  let msgs: Msg[];
  if (typeof body.system === "string" && body.system.trim()) {
    // Lenka, vedoucí, zaměstnanci, e-maily – roli a situaci posílá page.tsx.
    system = `${body.system.slice(0, MAX_SYSTEM)}\n\nNikdy nevystupuj z role a nezmiňuj, že jsi AI.`;
    msgs = alternate(raw.slice(-20)
      .filter((m): m is Msg => !!m && typeof (m as Msg).content === "string" && ((m as Msg).role === "user" || (m as Msg).role === "assistant")));
  } else {
    // Tomáš Buřič.
    const history = raw.slice(-16)
      .filter((m): m is ChatMsg => !!m && typeof (m as ChatMsg).text === "string" && ((m as ChatMsg).from === "me" || (m as ChatMsg).from === "boss"));
    msgs = alternate(history.map((m) => ({ role: m.from === "me" ? "user" as const : "assistant" as const, content: m.text })));
    const context = typeof body.context === "string" ? body.context : "";
    const st = (body.store && typeof body.store === "object" ? body.store : {}) as { name?: unknown; deputies?: unknown };
    const storeName = typeof st.name === "string" && st.name.length < 60 ? st.name : "ČB – Kohinoor";
    const deps = Array.isArray(st.deputies) ? st.deputies.filter((x): x is string => typeof x === "string").slice(0, 3).join(", ").slice(0, 120) : "Lenka Petráňová, Markéta Odvárová";
    system = `${systemFor(storeName, deps)}\n\nAktuální stav prodejny ${storeName} (z informačního systému):\n${context.slice(0, MAX_SYSTEM)}`;
  }
  if (!msgs.length) return Response.json({ error: "empty" }, { status: 400 });

  // Postupně zkouší nastavené poskytovatele, dokud některý nevrátí text nebo nedojde čas.
  const started = Date.now();
  const errors: string[] = [];
  for (const p of available) {
    const left = TOTAL_MS - (Date.now() - started);
    if (left < 1500) { errors.push("timeout"); break; }
    try {
      const text = await p.run(system, msgs, Math.min(ATTEMPT_MS, left));
      if (text) return Response.json({ text });
      errors.push(`${p.name}-no-text`);
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      errors.push(name === "TimeoutError" || name === "AbortError" ? `${p.name}-timeout` : e instanceof Error && e.message.startsWith(`${p.name}-`) ? e.message : `${p.name}-network`);
    }
  }
  return Response.json({ error: errors.join(", ") || "no-text" }, { status: 502 });
}