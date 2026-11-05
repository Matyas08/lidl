// Umělá inteligence pro chat s regionálním manažerem Tomášem Buřičem.
// Soubor patří do: src/app/api/boss/route.ts
// Na Vercelu nastav proměnnou prostředí ANTHROPIC_API_KEY (Settings → Environment Variables).
// Bez klíče aplikace použije jednodušší odpovědi zabudované přímo v page.tsx.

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

export async function POST(req: Request) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return Response.json({ error: "no-key" }, { status: 501 });
  let body: { messages?: ChatMsg[]; context?: string };
  try { body = await req.json(); } catch { return Response.json({ error: "bad-json" }, { status: 400 }); }
  const history = (body.messages ?? []).slice(-16).filter((m) => m && typeof m.text === "string" && m.text.trim());
  if (!history.length) return Response.json({ error: "empty" }, { status: 400 });

  // Střídání rolí: po sobě jdoucí zprávy stejné strany se spojí.
  const msgs: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of history) {
    const role = m.from === "me" ? "user" : "assistant";
    const last = msgs[msgs.length - 1];
    if (last && last.role === role) last.content += `\n${m.text}`;
    else msgs.push({ role, content: m.text.slice(0, 2000) });
  }
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  if (!msgs.length) return Response.json({ error: "empty" }, { status: 400 });

  const system = `${SYSTEM}\n\nAktuální stav prodejny ČB – Kohinoor (z informačního systému):\n${String(body.context ?? "").slice(0, 4000)}`;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: process.env.BOSS_MODEL || "claude-haiku-5-5", max_tokens: 400, system, messages: msgs }),
    });
    if (!r.ok) return Response.json({ error: `api-${r.status}` }, { status: 502 });
    const data = (await r.json()) as { content?: { type: string; text?: string }[] };
    const text = (data.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
    if (!text) return Response.json({ error: "no-text" }, { status: 502 });
    return Response.json({ text });
  } catch {
    return Response.json({ error: "network" }, { status: 502 });
  }
}
