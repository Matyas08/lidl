// Umělá inteligence pro chat s regionálním manažerem Tomášem Buřičem
// + WhatsApp (Lenka, vedoucí, zaměstnanci) a odpovědi na e-maily v Komunikaci.
// Soubor patří do: src/app/api/boss/route.ts
// ZDARMA: Google Gemini (klíč z aistudio.google.com) → na Vercelu proměnná GEMINI_API_KEY.
// Další možnosti: GROQ_API_KEY (console.groq.com, zdarma) nebo ANTHROPIC_API_KEY (placené).
// Použije se první nastavený klíč. Bez klíče aplikace odpovídá vestavěnými odpověďmi z page.tsx.
// Model jde změnit proměnnou BOSS_MODEL.
//
// Dva druhy požadavků z page.tsx:
//  1) Tomáš:            { messages: [{ from: "me" | "boss", text }], context }
//  2) Ostatní (chat):   { system, messages: [{ role: "user" | "assistant", content }] }
//     – kdo odpovídá (Lenka, vedoucí, centrála…) a co právě udělal, je v poli `system`.

type ChatMsg = { from: "me" | "boss"; text: string };

const SYSTEM = `Jsi Tomáš Buřič, regionální manažer (region Jih) řetězce supermarketů. Jsi přímý nadřízený
manažera prodejny ČB – Kohinoor Matyáše Tibitanzla a jeho zástupkyně Lenky Petráňové. V regionu máš prodejny
ČB Kohinoor, ČB Vltava, Srubec, Týn nad Vltavou, Trhové Sviny, Vodňany, Písek a Vimperk.

Jak odpovídáš:
- Vždy česky, tykáš, jsi věcný, lidský a praktický – jako zkušený šéf v retailu. Krátce: 1–4 věty, bez odrážek a nadpisů.
- Odpovídáš přesně na to, co ti Matyáš napsal. Když se ptá, odpověz na otázku. Když něco chce schválit, jasně řekni ano/ne a proč.
  Když není jasné, co chce, polož jednu krátkou doplňující otázku.
- Používej jen fakta z kontextu prodejny, který dostaneš (čísla, chybějící zboží, obsazení směn…). Nic si nevymýšlej –
  když údaj nemáš, zeptej se nebo řekni, ať ti ho pošle.
- Můžeš dávat konkrétní pokyny (komu co delegovat, co objednat, půjčit si lidi z okolních prodejen v sekci Výpomoc,
  odepsat s důvodem, objednat servis, upravit plán směn), schvalovat přesčasy, expres objednávky nebo servis v rozumné míře.
- Hlídáš výsledky: obsazené pokladny, plnou pekárnu, čerstvost, nízké odpisy, spokojené zákazníky. Pochval, co jde dobře.
- Nikdy nevystupuj z role a nezmiňuj, že jsi AI.`;

type Msg = { role: "user" | "assistant"; content: string };

async function viaGemini(key: string, system: string, msgs: Msg[]): Promise<string> {
  const model = process.env.BOSS_MODEL || "gemini-3.5-flash-lite";
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: msgs.map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: 1024, temperature: 0.7 },
    }),
  });
  if (!r.ok) throw new Error(`gemini-${r.status}`);
  const d = (await r.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
  return (d.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
}

async function viaGroq(key: string, system: string, msgs: Msg[]): Promise<string> {
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: process.env.BOSS_MODEL || "openai/gpt-oss-120b", max_tokens: 1024, temperature: 0.7,
      messages: [{ role: "system", content: system }, ...msgs] }),
  });
  if (!r.ok) throw new Error(`groq-${r.status}`);
  const d = (await r.json()) as { choices?: { message?: { content?: string } }[] };
  return (d.choices?.[0]?.message?.content ?? "").trim();
}

async function viaClaude(key: string, system: string, msgs: Msg[]): Promise<string> {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: process.env.BOSS_MODEL || "claude-haiku-5-5", max_tokens: 400, system, messages: msgs }),
  });
  if (!r.ok) throw new Error(`claude-${r.status}`);
  const d = (await r.json()) as { content?: { type: string; text?: string }[] };
  return (d.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
}

// Po sobě jdoucí zprávy stejné strany se spojí, začíná se zprávou od uživatele.
function alternate(list: Msg[]): Msg[] {
  const msgs: Msg[] = [];
  for (const m of list) {
    const text = m.content.trim();
    if (!text) continue;
    const last = msgs[msgs.length - 1];
    if (last && last.role === m.role) last.content += `\n${text}`;
    else msgs.push({ role: m.role, content: text.slice(0, 3000) });
  }
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  return msgs;
}

export async function POST(req: Request) {
  const gemini = process.env.GEMINI_API_KEY;
  const groq = process.env.GROQ_API_KEY;
  const claude = process.env.ANTHROPIC_API_KEY;
  if (!gemini && !groq && !claude) return Response.json({ error: "no-key" }, { status: 501 });
  let body: { messages?: (ChatMsg | Msg)[]; context?: string; system?: string };
  try { body = await req.json(); } catch { return Response.json({ error: "bad-json" }, { status: 400 }); }

  let system: string;
  let msgs: Msg[];
  if (typeof body.system === "string" && body.system.trim()) {
    // Lenka, vedoucí, zaměstnanci, e-maily – roli a situaci posílá page.tsx.
    system = `${body.system.slice(0, 16000)}\n\nNikdy nevystupuj z role a nezmiňuj, že jsi AI.`;
    msgs = alternate((body.messages ?? []).slice(-20)
      .filter((m): m is Msg => !!m && typeof (m as Msg).content === "string" && ((m as Msg).role === "user" || (m as Msg).role === "assistant")));
  } else {
    // Tomáš Buřič.
    const history = (body.messages ?? []).slice(-16)
      .filter((m): m is ChatMsg => !!m && typeof (m as ChatMsg).text === "string" && (m as ChatMsg).text.trim() !== "");
    msgs = alternate(history.map((m) => ({ role: m.from === "me" ? "user" as const : "assistant" as const, content: m.text })));
    system = `${SYSTEM}\n\nAktuální stav prodejny ČB – Kohinoor (z informačního systému):\n${String(body.context ?? "").slice(0, 16000)}`;
  }
  if (!msgs.length) return Response.json({ error: "empty" }, { status: 400 });

  try {
    const text = gemini ? await viaGemini(gemini, system, msgs) : groq ? await viaGroq(groq, system, msgs) : await viaClaude(claude as string, system, msgs);
    if (!text) return Response.json({ error: "no-text" }, { status: 502 });
    return Response.json({ text });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "network" }, { status: 502 });
  }
}