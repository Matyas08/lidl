/* Sdílené čtení a zápis pro /lucie a /lucie/hra – stejná tabulka app_state jako hra a Zebra. */
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const CO_STORE_ID = process.env.NEXT_PUBLIC_STORE_ID || "prodejna-014";
export const coDb = SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;
export const CO_AUTH_KEY = "sms-cohrac-auth";

const IDB_KEYS = "sms-idb-keys";
const idbKeySet = (): string[] => { try { const r = JSON.parse(localStorage.getItem(IDB_KEYS) || "[]"); return Array.isArray(r) ? r : []; } catch { return []; } };
const idbGet = (key: string): Promise<unknown> => new Promise((ok) => {
  try {
    const r = indexedDB.open("sms-store", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("kv"); };
    r.onsuccess = () => { try { const q = r.result.transaction("kv").objectStore("kv").get(key); q.onsuccess = () => ok(q.result ?? null); q.onerror = () => ok(null); } catch { ok(null); } };
    r.onerror = () => ok(null);
  } catch { ok(null); }
});
export const coChan: BroadcastChannel | null = typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("sms-sync") : null;
export const coReadLocal = async (key: string): Promise<unknown> => {
  try {
    if (idbKeySet().includes(key)) return await idbGet(key);
    const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null;
  } catch { return null; }
};
export async function coReadKey(key: string): Promise<unknown> {
  if (coDb) {
    try {
      const { data, error } = await coDb.from("app_state").select("value").eq("store_id", CO_STORE_ID).eq("key", key).limit(1);
      if (!error) return ((data ?? []) as { value: unknown }[])[0]?.value ?? null;
    } catch { /* záloha níž */ }
  }
  return coReadLocal(key);
}
// Všechny klíče najednou (živé obnovení hry v režimu zástupkyně).
export async function coReadMany(keys: string[]): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  if (coDb) {
    try {
      const { data, error } = await coDb.from("app_state").select("key,value").eq("store_id", CO_STORE_ID).in("key", keys);
      if (!error) { ((data ?? []) as { key: string; value: unknown }[]).forEach((r) => out.set(r.key, r.value)); return out; }
    } catch { /* záloha níž */ }
  }
  for (const k of keys) { const v = await coReadLocal(k); if (v != null) out.set(k, v); }
  return out;
}
export async function coWriteKey(key: string, value: unknown): Promise<boolean> {
  try { localStorage.setItem(key, JSON.stringify(value)); coChan?.postMessage({ key }); } catch { /* plné */ }
  if (!coDb) return true;
  try {
    const { error } = await coDb.from("app_state").upsert([{ store_id: CO_STORE_ID, key, value, updated_at: new Date().toISOString() }], { onConflict: "store_id,key" });
    return !error;
  } catch { return false; }
}
// Přidá úkon na konec seznamu úkonů (čte aktuální stav, ať se nepřepíšou úkony z druhého okna).
export async function coAppendAction(key: string, action: { id: string; type: string }, applied: string[] = []): Promise<boolean> {
  const cur = await coReadKey(key);
  const list = Array.isArray(cur) ? (cur as { id: string; type: string }[]) : [];
  const done = new Set(applied);
  const keep = list.filter((x, i) => !done.has(x.id) || i >= list.length - 40);
  return coWriteKey(key, [...keep, action].slice(-200));
}
