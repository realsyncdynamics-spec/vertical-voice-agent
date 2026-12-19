/**
 * Anrufergebnisse ins Dashboard (Voice-Schicht, SUPABASE_SYNC_RESULTS=true).
 *
 * D1 bleibt die Erstablage (Werkzeug antwortet sofort, auch wenn Supabase hängt).
 * Danach werden Rückrufbitten, Terminwünsche und Rückrufe nach gescheiterter Übergabe
 * in die Tabellen gespiegelt, die das Dashboard schon liest (src/features/bots/operationsApi.ts):
 *   bot_conversations (channel 'voice', external_ref 'vva:<call_id>', status 'open')
 *   bot_messages      (role 'system', Zusammenfassung, metadata.vva_task_id)
 *   bot_appointments  (status 'requested', requested_at NULL – nie bestätigt)
 *
 * Mandant und Bot kommen NUR aus calls.authority (bei der Zulassung aus Supabase gelesen),
 * nie aus Werkzeug-Argumenten. Aufgaben ohne Autorität (D1-Modus) werden nicht gespiegelt.
 * Idempotent über external_ref bzw. metadata.vva_task_id; Wiederholung per Cron, höchstens
 * MAX_ATTEMPTS Versuche.
 */
import { supabaseSourceState } from "./supabase-tenant.js";

export const SYNC_TIMEOUT_MS = 2500;
export const MAX_ATTEMPTS = 5;
export const SYNC_KINDS = ["lead", "terminwunsch", "rueckruf_nach_uebergabe"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TASK_ID = /^[a-z_]+-[0-9a-f-]{36}$/;

/** Spiegeln nur, wenn der Schalter an ist UND die Supabase-Quelle vollständig konfiguriert ist. */
export function syncEnabled(env) {
  return env.SUPABASE_SYNC_RESULTS === "true" && supabaseSourceState(env) === "on";
}

const clip = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n) : "");
/** Rufnummer für Anzeigen kürzen: nur die letzten drei Ziffern. */
export function maskNumber(n) {
  const d = String(n || "").replace(/[^\d+]/g, "");
  return d.length > 3 ? "…" + d.slice(-3) : "unbekannt";
}

/** Reine Abbildung D1-Aufgabe → Supabase-Zeilen (ohne IDs, die erst beim Schreiben entstehen). */
export function buildRecords(task, auth, call) {
  const p = (() => { try { return JSON.parse(task.payload); } catch { return {}; } })();
  const base = { source: "vva-sip", vva_task_id: task.id, call_id: task.call_id, kind: task.kind };
  const name = clip(p.name, 120);
  const nummer = clip(p.rueckrufnummer, 40) || clip(call?.from_number, 40);
  const conversation = {
    tenant_id: auth.tenant_id, bot_id: auth.bot_id, channel: "voice", external_ref: `vva:${task.call_id}`,
    contact_label: name || `Anrufer ${maskNumber(call?.from_number)}`, status: "open",
    metadata: { source: "vva-sip", call_id: task.call_id },
  };
  let content; let appointment = null;
  if (task.kind === "lead") {
    content = `Rückrufbitte (Telefon-Assistent): ${clip(p.anliegen, 500)}. Rückruf an ${nummer || "unbekannt"}${p.bestaetigt === true ? " (Name und Nummer vom Anrufer bestätigt)" : ""}. Dringlichkeit: ${clip(p.dringlichkeit, 10) || "normal"}.`
      + (p.wunschzeit ? ` Gewünschte Rückrufzeit: ${clip(p.wunschzeit, 200)} (Wunsch, keine Zusage).` : "")
      + (p.adresse ? ` Einsatzort: ${clip(p.adresse, 200)}.` : "");
  } else if (task.kind === "terminwunsch") {
    content = `Terminwunsch (Telefon-Assistent, NICHT bestätigt): ${clip(p.wunschzeitraum, 200)}.` + (p.anliegen ? ` Anliegen: ${clip(p.anliegen, 500)}.` : "") + ` Rückruf an ${nummer || "unbekannt"}.`;
    appointment = {
      tenant_id: auth.tenant_id, bot_id: auth.bot_id, customer_name: name || "Unbekannt", contact: nummer || null,
      service: clip(p.anliegen, 200) || null, requested_at: null, status: "requested",
      notes: `Wunschzeitraum: ${clip(p.wunschzeitraum, 200)}`, metadata: { ...base, wunschzeitraum: clip(p.wunschzeitraum, 200) },
    };
  } else {
    content = `Übergabe an einen Menschen fehlgeschlagen, Rückruf erbeten: ${clip(p.grund, 200)}. ${clip(p.zusammenfassung, 800)} Rückruf an ${nummer || "unbekannt"}.`;
  }
  const message = { tenant_id: auth.tenant_id, bot_id: auth.bot_id, role: "system", content, metadata: { ...base, rueckrufnummer: nummer || null, rueckruf_bestaetigt: p.bestaetigt === true, wunschzeit: clip(p.wunschzeit, 200) || null } };
  return { conversation, message, appointment };
}

function rest(env, fetchImpl) {
  const base = String(env.SUPABASE_URL).replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  return async (path, init = {}) => {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), SYNC_TIMEOUT_MS);
    try {
      const r = await fetchImpl(`${base}${path}`, { ...init, signal: ctl.signal, headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json", "Content-Type": "application/json", ...(init.headers || {}) } });
      if (!r.ok) throw new Error(`supabase ${r.status}`);
      const txt = await r.text(); return txt ? JSON.parse(txt) : null;
    } finally { clearTimeout(timer); }
  };
}

/** Schreibt eine Aufgabe idempotent nach Supabase. Wirft bei Fehlern (Aufrufer zählt Versuche). */
export async function syncTask(env, task, auth, call, fetchImpl = fetch) {
  const call_ = rest(env, fetchImpl);
  const R = buildRecords(task, auth, call);
  const T = `tenant_id=eq.${auth.tenant_id}&bot_id=eq.${auth.bot_id}`;
  const ret = { headers: { Prefer: "return=representation" } };
  let conv = (await call_(`/rest/v1/bot_conversations?select=id&${T}&channel=eq.voice&external_ref=eq.${encodeURIComponent(R.conversation.external_ref)}&limit=1`))?.[0];
  if (!conv) conv = (await call_(`/rest/v1/bot_conversations`, { method: "POST", body: JSON.stringify(R.conversation), ...ret }))?.[0];
  if (!conv?.id || !UUID.test(conv.id)) throw new Error("conversation missing");
  const byTask = `metadata->>vva_task_id=eq.${encodeURIComponent(task.id)}`;
  const msg = await call_(`/rest/v1/bot_messages?select=id&${T}&conversation_id=eq.${conv.id}&${byTask}&limit=1`);
  // Beim Schreiben die gespeicherte Zeile zurücklesen: nur wenn sie dem Mandanten und Bot der Zulassung gehört, gilt sie als gespeichert.
  const owned = (row) => { if (!row || row.tenant_id !== auth.tenant_id || row.bot_id !== auth.bot_id) throw new Error("tenant mismatch"); };
  if (!msg?.length) owned((await call_(`/rest/v1/bot_messages`, { method: "POST", body: JSON.stringify({ ...R.message, conversation_id: conv.id }), ...ret }))?.[0]);
  if (R.appointment) {
    const ap = await call_(`/rest/v1/bot_appointments?select=id&${T}&${byTask}&limit=1`);
    if (!ap?.length) owned((await call_(`/rest/v1/bot_appointments`, { method: "POST", body: JSON.stringify({ ...R.appointment, conversation_id: conv.id }), ...ret }))?.[0]);
  }
  await call_(`/rest/v1/bot_conversations?id=eq.${conv.id}&${T}`, { method: "PATCH", body: JSON.stringify({ last_message_at: new Date().toISOString(), status: "open" }) });
  return conv.id;
}

/** Serialisiert Arbeit je Schlüssel (hier: je Anruf) innerhalb dieser Instanz. Je Anruf läuft genau ein Durable Object. */
const chains = new Map();
async function serialized(key, fn) {
  const run = (chains.get(key) || Promise.resolve()).catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  chains.set(key, tail);
  try { return await run; } finally { if (chains.get(key) === tail) chains.delete(key); }
}

/**
 * Spiegelt offene Aufgaben. Mit call_id: nur dieses Gespräch (direkt nach dem Werkzeug).
 * Ohne: Cron-Nachlauf für Aufgaben, die älter als minAgeSec sind (vermeidet Doppelarbeit).
 */
export async function syncPending(env, { call_id = null, limit = 20, minAgeSec = 120, fetchImpl = fetch } = {}) {
  if (!syncEnabled(env)) return { synced: 0, failed: 0, skipped: "disabled" };
  const kinds = SYNC_KINDS.map(() => "?").join(",");
  const where = call_id ? "t.call_id = ?" : "t.created_at <= ?";
  const arg = call_id ? call_id : new Date(Date.now() - minAgeSec * 1000).toISOString();
  const rows = (await env.DB.prepare(
    `SELECT t.id, t.agent_id, t.call_id, t.kind, t.payload, t.sync_attempts, c.authority, c.from_number
       FROM tasks t JOIN calls c ON c.call_id = t.call_id
      WHERE t.synced_at IS NULL AND t.sync_attempts < ? AND c.authority IS NOT NULL AND t.kind IN (${kinds}) AND ${where}
      ORDER BY t.created_at LIMIT ?`).bind(MAX_ATTEMPTS, ...SYNC_KINDS, arg, limit).all()).results || [];
  let synced = 0, failed = 0;
  for (const r of rows) {
    // Gleichzeitige Aufrufe (Modell-Retry, zwei Werkzeuge parallel) laufen nacheinander je Anruf;
    // danach wird neu gelesen, damit Gespräch und Nachricht nicht doppelt entstehen.
    await serialized(r.call_id, async () => {
      try {
        const cur = await env.DB.prepare("SELECT synced_at FROM tasks WHERE id=?").bind(r.id).first();
        if (cur?.synced_at) return;
        const auth = JSON.parse(r.authority);
        if (!UUID.test(String(auth?.tenant_id)) || !UUID.test(String(auth?.bot_id))) throw new Error("authority invalid");
        // Aufgabe muss zum Bot der Zulassung gehören (agent_id = bot_id im Supabase-Modus).
        if (r.agent_id !== auth.bot_id) throw new Error("task/bot mismatch");
        if (!TASK_ID.test(r.id)) throw new Error("task id invalid");
        await syncTask(env, r, auth, { from_number: r.from_number }, fetchImpl);
        await env.DB.prepare("UPDATE tasks SET synced_at=?, sync_error=NULL WHERE id=?").bind(new Date().toISOString(), r.id).run();
        synced++;
      } catch (e) {
        // Kein Detail mit Daten oder Key, nur der Fehlertyp.
        await env.DB.prepare("UPDATE tasks SET sync_attempts=sync_attempts+1, sync_error=? WHERE id=?").bind(String(e?.message || "error").slice(0, 80), r.id).run();
        failed++;
      }
    });
  }
  return { synced, failed };
}
