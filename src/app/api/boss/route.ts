// Umělá inteligence pro WhatsApp (Lenka, vedoucí) a odpovědi na e-maily v Komunikaci.
// Soubor patří do: src/app/api/chat/route.ts (vedle src/app/api/boss/route.ts)
// Používá STEJNÉ klíče jako chat s Tomášem – nic dalšího nastavovat nemusíš:
//   GEMINI_API_KEY (zdarma, aistudio.google.com) → GROQ_API_KEY (zdarma) → ANTHROPIC_API_KEY (placené).
// Použije se první nastavený klíč. Bez klíče aplikace odpovídá vestavěnými odpověďmi z page.tsx.
// Model jde změnit proměnnou CHAT_MODEL (když není, vezme se BOSS_MODEL, jinak výchozí).
// Kdo odpovídá (Lenka, vedoucí, centrála…) a co právě udělal, posílá page.tsx v poli `system`.

type Msg = { role: "user" | "assistant"; content: string };

const modelFor = (fallback: string) => process.env.CHAT_MODEL || process.env.BOSS_MODEL || fallback;

async function viaGemini(key: string, system: string, msgs: Msg[]): Promise<string> {
  const model = modelFor("gemini-3.5-flash-lite");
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
    body: JSON.stringify({ model: modelFor("openai/gpt-oss-120b"), max_tokens: 1024, temperature: 0.7,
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
    body: JSON.stringify({ model: modelFor("claude-haiku-5-5"), max_tokens: 500, system, messages: msgs }),
  });
  if (!r.ok) throw new Error(`claude-${r.status}`);
  const d = (await r.json()) as { content?: { type: string; text?: string }[] };
  return (d.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
}

export async function POST(req: Request) {
  const gemini = process.env.GEMINI_API_KEY;
  const groq = process.env.GROQ_API_KEY;
  const claude = process.env.ANTHROPIC_API_KEY;
  if (!gemini && !groq && !claude) return Response.json({ error: "no-key" }, { status: 501 });

  let body: { system?: string; messages?: Msg[] };
  try { body = await req.json(); } catch { return Response.json({ error: "bad-json" }, { status: 400 }); }

  // Střídání rolí: po sobě jdoucí zprávy stejné strany se spojí, začíná se zprávou od uživatele.
  const msgs: Msg[] = [];
  for (const m of (body.messages ?? []).slice(-20)) {
    const text = typeof m?.content === "string" ? m.content.trim() : "";
    if (!text || (m.role !== "user" && m.role !== "assistant")) continue;
    const last = msgs[msgs.length - 1];
    if (last && last.role === m.role) last.content += `\n${text}`;
    else msgs.push({ role: m.role, content: text.slice(0, 3000) });
  }
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  if (!msgs.length) return Response.json({ error: "empty" }, { status: 400 });

  const system = `${String(body.system ?? "").slice(0, 8000)}\n\nNikdy nevystupuj z role a nezmiňuj, že jsi AI.`;
  try {
    const text = gemini ? await viaGemini(gemini, system, msgs) : groq ? await viaGroq(groq, system, msgs) : await viaClaude(claude as string, system, msgs);
    if (!text) return Response.json({ error: "no-text" }, { status: 502 });
    return Response.json({ text });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "network" }, { status: 502 });
  }
}