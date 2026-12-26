// Tabulky ze hry pro Excel (Data → Z webu) a Google Tabulky (IMPORTDATA) jako CSV.
// Data sem ukládá hra (Docházka → Excel → Propojit s Excelem). Odkaz jen čte, měnit přes něj nejde nic.
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const text = (body: string, status: number, type = "text/plain") =>
  new Response(body, { status, headers: { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const token = q.get("k") ?? "", list = q.get("list") ?? "smeny";
  if (!/^[0-9a-f]{32}$/.test(token)) return text("Neplatný odkaz. Zkopíruj ho znovu ve hře: Docházka → Excel → Propojit s Excelem.", 404);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return text("Web nemá nastavenou databázi Supabase.", 503);
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await db.from("app_state").select("value").eq("store_id", `${process.env.NEXT_PUBLIC_STORE_ID || "prodejna-014"}:excel`).eq("key", token).limit(1);
  if (error) return text("Databáze teď neodpovídá, zkus to za chvíli.", 502);
  const value = data?.[0]?.value as { at?: string; lists?: Record<string, string[][]> } | undefined;
  const rows = value?.lists && Object.hasOwn(value.lists, list) ? value.lists[list] : undefined;
  if (!rows?.length) return text("Odkaz už neplatí nebo hra ještě data neposlala. Otevři hru a zkus to za minutu.", 404);
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const out = rows.map((r, i) => [...r, i === 0 ? "Aktualizováno" : i === 1 ? value?.at ?? "" : ""].map((v) => cell(String(v ?? ""))).join(","));
  return text(`\ufeff${out.join("\r\n")}\r\n`, 200, "text/csv");
}
