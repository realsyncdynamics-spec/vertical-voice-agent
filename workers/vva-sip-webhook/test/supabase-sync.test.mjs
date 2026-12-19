// Anrufergebnisse ins Dashboard: D1-Aufgaben → bot_conversations / bot_messages / bot_appointments.
// Ohne Abhängigkeiten: node test/supabase-sync.test.mjs (D1 = node:sqlite, Supabase = Fake-fetch).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { admit, runTool, handoffResult } from "../src/core.js";
import { buildRecords, maskNumber, syncEnabled, syncPending, MAX_ATTEMPTS } from "../src/supabase-sync.js";

const TENANT_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_TENANT = "99999999-2222-4333-8444-555555555555";
const BOT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const NUMBER = "+4936791234";
const KEY = "service-role-test-value";
let n = 0; const fails = [];
const t = async (name, fn) => { try { await fn(); n++; console.log("ok -", name); } catch (e) { fails.push(name); console.log("FAIL -", name, "\n   ", e.message); } };

function d1() {
  const db = new DatabaseSync(":memory:");
  for (const f of ["0001_init.sql", "0002_seed.sql", "0003_call_authority.sql", "0004_task_sync.sql"]) db.exec(readFileSync(new URL("../migrations/" + f, import.meta.url), "utf8"));
  const wrap = (sql) => { let args = []; const st = db.prepare(sql); const api = {
    bind: (...a) => { args = a; return api; },
    run: async () => ({ meta: { changes: Number(st.run(...args).changes) } }),
    first: async () => st.get(...args) ?? null,
    all: async () => ({ results: st.all(...args) }) }; return api; };
  return { prepare: wrap, raw: db };
}
const PROFILE = { tenant_name: "Elektro Muster", template: "trades", effective_status: "active", valid: true, package: "professional", voice_id: "castor",
  enabled_tools: ["create_ticket", "schedule_appointment", "handoff_human"], handoff_number: "+4936790000",
  compliance_flags: { ai_disclosure_enabled: true, telephony_approved: true }, telephony: { max_parallel_calls: 2, monthly_minute_budget: 9999, max_call_minutes: 10 } };

/** Fake-Supabase: Tabellen im Speicher, versteht eq-Filter und metadata->>vva_task_id. */
function fakeSupabase() {
  const db = { bot_conversations: [], bot_messages: [], bot_appointments: [] };
  const state = { db, calls: [], fail: null, down: false, wrongTenant: false, delay: false };
  const meta = { bindings: [{ tenant_id: TENANT_ID, bot_id: BOT_ID }],
    configs: [{ provider: "grok", model: "m", voice: "eve", language: "de-DE", offered_tools: ["lead_erfassen", "terminwunsch_aufnehmen", "an_mensch_uebergeben"], status: "active" }],
    bots: [{ enabled: true }], ents: [{ key: "bots.voice", value: 1 }, { key: "limit.bot_voice_minutes_monthly", value: 300 }] };
  const match = (row, u) => { for (const [k, v] of u.searchParams) {
    if (["select", "limit"].includes(k)) continue;
    const want = v.replace(/^eq\./, "");
    const got = k.startsWith("metadata->>") ? row.metadata?.[k.slice(11)] : row[k];
    if (String(got) !== want) return false; } return true; };
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url); const tbl = u.pathname.split("/").pop(); const m = init.method || "GET";
    if (state.delay) await new Promise((r) => setTimeout(r, Math.random() * 8));   // erzwingt echte Überlappung
    state.calls.push({ url: String(url), m, init });
    if (tbl === "voice_number_bindings") return new Response(JSON.stringify(meta.bindings));
    if (tbl === "voice_bot_configs") return new Response(JSON.stringify(meta.configs));
    if (tbl === "bots") return new Response(JSON.stringify(meta.bots));
    if (tbl === "tenant_entitlements") return new Response(JSON.stringify(meta.ents));
    if (state.down) return new Response("{}", { status: 503 });
    if (state.fail && state.fail(tbl, m)) return new Response("{}", { status: 500 });
    const rows = db[tbl]; if (!rows) return new Response("null", { status: 404 });
    if (m === "GET") return new Response(JSON.stringify(rows.filter((r) => match(r, u)).map((r) => ({ id: r.id }))));
    if (m === "POST") { const r = { id: crypto.randomUUID(), ...JSON.parse(init.body) }; rows.push(r); const out = state.wrongTenant && tbl !== "bot_conversations" ? { ...r, tenant_id: OTHER_TENANT } : r; return new Response(JSON.stringify([out]), { status: 201 }); }
    if (m === "PATCH") { for (const r of rows.filter((r) => match(r, u))) Object.assign(r, JSON.parse(init.body)); return new Response(null, { status: 204 }); }
    return new Response("null", { status: 405 });
  };
  return state;
}
function env(over = {}) {
  const DB = d1();
  DB.raw.prepare("INSERT INTO tenants VALUES (?,?,?,?,?)").run(BOT_ID, "trades", null, JSON.stringify(PROFILE), "x");
  const sb = fakeSupabase();
  return { env: { DB, TELEPHONY_ENABLED: "true", XAI_API_KEY: "dummy", TENANT_SOURCE: "supabase", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SERVICE_ROLE_KEY: KEY, SUPABASE_SYNC_RESULTS: "true", ...over }, sb };
}
const LEAD = { name: "Anna Beispiel", rueckrufnummer: "+491701234567", anliegen: "Steckdose defekt", dringlichkeit: "hoch", bestaetigt: true };
const WUNSCH = { name: "Bernd Test", rueckrufnummer: "+491709876543", wunschzeitraum: "Dienstag vormittag", anliegen: "Zählertausch", bestaetigt: true };

await t("Schalter: nur mit SUPABASE_SYNC_RESULTS=true UND vollständiger Supabase-Quelle", () => {
  assert.equal(syncEnabled({}), false);
  assert.equal(syncEnabled({ SUPABASE_SYNC_RESULTS: "true", TENANT_SOURCE: "d1" }), false);
  assert.equal(syncEnabled({ SUPABASE_SYNC_RESULTS: "true", TENANT_SOURCE: "supabase", SUPABASE_URL: "x" }), false);
  assert.equal(syncEnabled({ SUPABASE_SYNC_RESULTS: "true", TENANT_SOURCE: "supabase", SUPABASE_URL: "x", SUPABASE_SERVICE_ROLE_KEY: "k" }), true);
});

await t("Schalter aus: nichts gespiegelt, keine Supabase-Schreibzugriffe", async () => {
  const { env: e, sb } = env({ SUPABASE_SYNC_RESULTS: "false" });
  await admit(e, { call_id: "c-off", from: "+491701111111", to: NUMBER });
  await runTool(e, "c-off", "lead_erfassen", LEAD);
  assert.deepEqual(await syncPending(e, { call_id: "c-off" }), { synced: 0, failed: 0, skipped: "disabled" });
  assert.equal(sb.calls.filter((c) => c.m !== "GET" && !c.url.includes("rpc")).length, 0);
});

await t("Rückrufbitte → offenes Gespräch + Systemnachricht, mandantengebunden", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-lead", from: "+491701111111", to: NUMBER });
  const r = await runTool(e, "c-lead", "lead_erfassen", LEAD);
  assert.equal(r.status, "erfasst"); assert.equal(r.dashboard, "bestaetigt", "Werkzeug hat synchron gespiegelt");
  const [c] = sb.db.bot_conversations; const [m] = sb.db.bot_messages;
  assert.equal(c.tenant_id, TENANT_ID); assert.equal(c.bot_id, BOT_ID);
  assert.equal(c.channel, "voice"); assert.equal(c.status, "open"); assert.equal(c.external_ref, "vva:c-lead");
  assert.equal(c.contact_label, "Anna Beispiel"); assert.ok(c.last_message_at);
  assert.equal(m.conversation_id, c.id); assert.equal(m.role, "system");
  assert.ok(m.content.includes("Steckdose defekt") && m.content.includes("+491701234567") && m.content.includes("hoch"));
  assert.equal(m.metadata.vva_task_id, r.lead_id);
  assert.equal(sb.db.bot_appointments.length, 0);
  assert.ok(e.DB.raw.prepare("SELECT synced_at FROM tasks WHERE id=?").get(r.lead_id).synced_at);
  assert.ok(sb.calls.filter((x) => x.m === "GET" && /bot_(conversations|messages)/.test(x.url)).every((x) => x.url.includes(`tenant_id=eq.${TENANT_ID}`)));
  assert.ok(sb.calls.every((x) => !x.url.includes(KEY)), "Key nie in der URL");
});

await t("Terminwunsch → Terminanfrage 'requested' ohne Zeitpunkt, nie bestätigt", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-t", from: null, to: NUMBER });
  const r = await runTool(e, "c-t", "terminwunsch_aufnehmen", WUNSCH);
  await syncPending(e, { call_id: "c-t" });
  const [a] = sb.db.bot_appointments;
  assert.equal(a.status, "requested"); assert.equal(a.requested_at, null);
  assert.equal(a.customer_name, "Bernd Test"); assert.equal(a.contact, "+491709876543");
  assert.equal(a.notes, "Wunschzeitraum: Dienstag vormittag"); assert.equal(a.metadata.vva_task_id, r.wunsch_id);
  assert.equal(a.conversation_id, sb.db.bot_conversations[0].id);
  assert.ok(sb.db.bot_messages[0].content.includes("NICHT bestätigt"));
});

await t("Zwei Ergebnisse im selben Anruf → ein Gespräch, zwei Nachrichten", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-2", from: null, to: NUMBER });
  await runTool(e, "c-2", "lead_erfassen", LEAD); await syncPending(e, { call_id: "c-2" });
  await runTool(e, "c-2", "terminwunsch_aufnehmen", WUNSCH); await syncPending(e, { call_id: "c-2" });
  assert.equal(sb.db.bot_conversations.length, 1); assert.equal(sb.db.bot_messages.length, 2); assert.equal(sb.db.bot_appointments.length, 1);
});

await t("Idempotent: abgebrochener Lauf wird ohne Doppelungen wiederholt", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-i", from: null, to: NUMBER });
  sb.fail = (tbl, m) => tbl === "bot_appointments" && m === "POST";   // Gespräch + Nachricht werden noch geschrieben
  const r = await runTool(e, "c-i", "terminwunsch_aufnehmen", WUNSCH);
  assert.equal(r.status, "vorgemerkt"); assert.equal(r.dashboard, "ausstehend");
  sb.fail = null;
  assert.deepEqual(await syncPending(e, { call_id: "c-i" }), { synced: 1, failed: 0 });
  assert.equal(sb.db.bot_conversations.length, 1); assert.equal(sb.db.bot_messages.length, 1); assert.equal(sb.db.bot_appointments.length, 1);
  assert.deepEqual(await syncPending(e, { call_id: "c-i" }), { synced: 0, failed: 0 }, "bereits gespiegelt");
});

await t(`Supabase weg: Werkzeug antwortet trotzdem, höchstens ${MAX_ATTEMPTS} Versuche, Fehler ohne Daten`, async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-down", from: null, to: NUMBER });
  sb.down = true;
  const r = await runTool(e, "c-down", "lead_erfassen", LEAD);
  assert.equal(r.status, "vorgemerkt", "ohne bestätigte Speicherung kein 'erfasst'"); assert.ok(!/Team meldet sich/.test(r.sage)); assert.ok(r.lead_id, "D1 bleibt Erstablage, Cron holt nach");
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await syncPending(e, { call_id: "c-down" });
  const row = e.DB.raw.prepare("SELECT synced_at, sync_attempts, sync_error FROM tasks WHERE id=?").get(r.lead_id);
  assert.equal(row.synced_at, null); assert.equal(row.sync_attempts, MAX_ATTEMPTS);
  assert.equal(row.sync_error, "supabase 503"); assert.ok(!row.sync_error.includes("Anna"));
});

await t("Cron-Nachlauf: nur Aufgaben älter als 2 Minuten", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-cron", from: null, to: NUMBER });
  sb.down = true;
  const r = await runTool(e, "c-cron", "lead_erfassen", LEAD);   // Direkt-Sync scheitert
  assert.equal(r.status, "vorgemerkt");
  assert.deepEqual(await syncPending(e), { synced: 0, failed: 0 }, "frisch → Cron fasst noch nichts an");
  sb.down = false;
  e.DB.raw.prepare("UPDATE tasks SET created_at=? WHERE id=?").run(new Date(Date.now() - 300000).toISOString(), r.lead_id);
  assert.deepEqual(await syncPending(e), { synced: 1, failed: 0 });
  assert.equal(sb.db.bot_messages.length, 1);
});

await t("Gescheiterte Übergabe → Rückruf mit Anrufernummer im Dashboard", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-h", from: "+491705550123", to: NUMBER });
  const res = await handoffResult(e, "c-h", { grund: "Beschwerde", zusammenfassung: "Kunde verärgert" }, 503, "x");
  assert.ok(res.rueckruf_id);
  await syncPending(e, { call_id: "c-h" });
  const [c] = sb.db.bot_conversations; const [m] = sb.db.bot_messages;
  assert.equal(c.contact_label, "Anrufer …123", "Nummer im Anzeigenamen gekürzt");
  assert.ok(m.content.includes("Übergabe an einen Menschen fehlgeschlagen") && m.content.includes("+491705550123"));
});

await t("D1-Modus: Aufgaben ohne Autorität werden nie gespiegelt", async () => {
  const { env: e, sb } = env({ TENANT_SOURCE: "d1" });
  e.DB.raw.prepare("INSERT INTO calls (call_id, agent_id, status, started_at, month) VALUES ('c-d1', ?, 'active', ?, '2026-12')").run(BOT_ID, new Date().toISOString());
  e.DB.raw.prepare("INSERT INTO tasks (id, agent_id, call_id, kind, payload, status, created_at) VALUES (?,?,?,?,?,'offen',?)").run("lead-" + crypto.randomUUID(), BOT_ID, "c-d1", "lead", JSON.stringify(LEAD), "2020-01-01T00:00:00Z");
  e.TENANT_SOURCE = "supabase";   // selbst wenn der Schalter später umgelegt wird
  assert.deepEqual(await syncPending(e), { synced: 0, failed: 0 });
  assert.equal(sb.db.bot_messages.length, 0);
});

await t("Manipulierte Autorität oder fremder Bot → nicht gespiegelt", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-x", from: null, to: NUMBER });
  e.DB.raw.prepare("UPDATE calls SET authority=? WHERE call_id='c-x'").run(JSON.stringify({ tenant_id: OTHER_TENANT, bot_id: "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee" }));
  const rx = await runTool(e, "c-x", "lead_erfassen", LEAD);
  assert.equal(rx.status, "vorgemerkt", "fremde Autorität gilt nicht als gespeichert");
  assert.deepEqual(await syncPending(e, { call_id: "c-x" }), { synced: 0, failed: 1 });
  e.DB.raw.prepare("UPDATE calls SET authority='{kaputt' WHERE call_id='c-x'").run();
  assert.deepEqual(await syncPending(e, { call_id: "c-x" }), { synced: 0, failed: 1 });
  assert.equal(sb.db.bot_conversations.length, 0);
});

// ---- Rückrufpfad: Bestätigung, Wunschzeit, stabiler Schlüssel, "erfasst" erst nach bestätigter Speicherung ----

await t("Fall 1: Rückruf mit Wunschzeit → bestätigt gespeichert, im Dashboard des richtigen Mandanten, keine feste Zusage", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-w", from: null, to: NUMBER });
  const r = await runTool(e, "c-w", "lead_erfassen", { ...LEAD, wunschzeit: "morgen nach 16 Uhr" });
  assert.equal(r.status, "erfasst"); assert.equal(r.dashboard, "bestaetigt");
  assert.ok(r.sage.includes("morgen nach 16 Uhr") && r.sage.includes("nicht zusagen"), r.sage);
  const [m] = sb.db.bot_messages;
  assert.equal(m.tenant_id, TENANT_ID); assert.equal(m.bot_id, BOT_ID);
  assert.ok(m.content.includes("morgen nach 16 Uhr") && m.content.includes("Wunsch, keine Zusage") && m.content.includes("bestätigt"));
  assert.equal(m.metadata.rueckruf_bestaetigt, true);
  assert.ok(e.DB.raw.prepare("SELECT synced_at FROM tasks WHERE id=?").get(r.lead_id).synced_at);
});

await t("Fall 2: Supabase nicht erreichbar → 'vorgemerkt', nie 'erfasst'; Cron holt genau einen Eintrag nach", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-p", from: null, to: NUMBER });
  sb.down = true;
  const r = await runTool(e, "c-p", "lead_erfassen", LEAD);
  assert.equal(r.status, "vorgemerkt"); assert.equal(r.dashboard, "ausstehend");
  assert.ok(/nicht bestätigen/.test(r.sage) && !/Das Team meldet sich/.test(r.sage), r.sage);
  assert.equal(sb.db.bot_messages.length, 0);
  sb.down = false;
  e.DB.raw.prepare("UPDATE tasks SET created_at=? WHERE id=?").run(new Date(Date.now() - 300000).toISOString(), r.lead_id);
  assert.deepEqual(await syncPending(e), { synced: 1, failed: 0 });
  assert.equal(sb.db.bot_messages.length, 1);
});

await t("Fall 3: Wiederholung desselben Aufrufs (Modell-Retry) → eine Aufgabe, ein Eintrag; Retry nach Ausfall bestätigt nach", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-r", from: null, to: NUMBER });
  const a = await runTool(e, "c-r", "lead_erfassen", LEAD);
  const b = await runTool(e, "c-r", "lead_erfassen", { ...LEAD, name: "  anna  BEISPIEL ", rueckrufnummer: "+49 170 1234567" });
  assert.equal(b.lead_id, a.lead_id, "gleicher stabiler Schlüssel trotz anderer Schreibweise");
  assert.equal(b.duplicate, true); assert.equal(a.duplicate, undefined);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM tasks WHERE call_id='c-r'").get().n, 1);
  assert.equal(sb.db.bot_conversations.length, 1); assert.equal(sb.db.bot_messages.length, 1);
  // anderer Anruf, gleiche Angaben → eigene Aufgabe
  await admit(e, { call_id: "c-r2", from: null, to: NUMBER });
  const c = await runTool(e, "c-r2", "lead_erfassen", LEAD);
  assert.notEqual(c.lead_id, a.lead_id);
  e.DB.raw.prepare("UPDATE calls SET status='ended' WHERE call_id IN ('c-r','c-r2')").run();   // Testprofil erlaubt nur 2 parallele Anrufe
  // Ausfall, dann Retry im selben Gespräch: weiterhin eine Aufgabe, danach bestätigt
  await admit(e, { call_id: "c-r3", from: null, to: NUMBER });
  sb.down = true; const d1_ = await runTool(e, "c-r3", "lead_erfassen", LEAD); sb.down = false;
  assert.equal(d1_.status, "vorgemerkt");
  const d2 = await runTool(e, "c-r3", "lead_erfassen", LEAD);
  assert.equal(d2.status, "erfasst"); assert.equal(d2.lead_id, d1_.lead_id);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM tasks WHERE call_id='c-r3'").get().n, 1);
  assert.equal(sb.db.bot_messages.filter((m) => m.metadata.call_id === "c-r3").length, 1);
});

await t("Fall 4: ohne ausdrückliche Bestätigung nichts geschrieben (weder D1 noch Supabase)", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-b", from: null, to: NUMBER });
  for (const bad of [undefined, false, "ja", 1]) {
    const r = await runTool(e, "c-b", "lead_erfassen", { ...LEAD, bestaetigt: bad });
    assert.equal(r.status, "abgelehnt"); assert.ok(r.grund.startsWith("BESTAETIGUNG_FEHLT"), r.grund);
  }
  const w = await runTool(e, "c-b", "terminwunsch_aufnehmen", { ...WUNSCH, bestaetigt: undefined });
  assert.equal(w.status, "abgelehnt");
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM tasks").get().n, 0);
  assert.equal(sb.db.bot_messages.length, 0); assert.equal(sb.db.bot_conversations.length, 0);
  // Ohne Spiegelung (D1-Modus) bleibt das Verhalten unverändert: keine Bestätigungspflicht
  const { env: d, } = env({ SUPABASE_SYNC_RESULTS: "false" });
  await admit(d, { call_id: "c-d", from: null, to: NUMBER });
  const r2 = await runTool(d, "c-d", "lead_erfassen", { ...LEAD, bestaetigt: undefined });
  assert.equal(r2.status, "erfasst"); assert.equal(r2.dashboard, undefined);
});

await t("Fall 5: Zeile landet nicht beim Mandanten der Zulassung → nicht bestätigt, nicht 'erfasst'", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-m", from: null, to: NUMBER });
  sb.wrongTenant = true;
  const r = await runTool(e, "c-m", "lead_erfassen", LEAD);
  assert.equal(r.status, "vorgemerkt"); assert.equal(r.dashboard, "ausstehend");
  assert.equal(e.DB.raw.prepare("SELECT sync_error FROM tasks WHERE id=?").get(r.lead_id).sync_error, "tenant mismatch");
  assert.equal(e.DB.raw.prepare("SELECT synced_at FROM tasks WHERE id=?").get(r.lead_id).synced_at, null);
});

await t("Übergabe scheitert + Supabase weg → Rückruf nur vorgemerkt; höchstens ein Rückruf je Anruf", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-hd", from: "+491705550123", to: NUMBER });
  sb.down = true;
  const h1 = await handoffResult(e, "c-hd", { grund: "Beschwerde", zusammenfassung: "x" }, 503, "x");
  const h2 = await handoffResult(e, "c-hd", { grund: "Beschwerde", zusammenfassung: "x" }, 503, "x");
  assert.equal(h1.dashboard, "ausstehend"); assert.ok(/nicht bestätigen/.test(h1.sage));
  assert.equal(h2.rueckruf_id, h1.rueckruf_id);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM tasks WHERE call_id='c-hd'").get().n, 1);
});

await t("Paralleler Retry (gleichzeitig) → eine Aufgabe, ein Gespräch, eine Nachricht", async () => {
  const { env: e, sb } = env();
  await admit(e, { call_id: "c-par", from: null, to: NUMBER });
  sb.delay = true;
  const rs = await Promise.all([1, 2, 3].map(() => runTool(e, "c-par", "lead_erfassen", LEAD)));
  assert.equal(new Set(rs.map((r) => r.lead_id)).size, 1);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM tasks WHERE call_id='c-par'").get().n, 1);
  assert.equal(sb.db.bot_conversations.length, 1, "Gespräche: " + sb.db.bot_conversations.length);
  assert.equal(sb.db.bot_messages.length, 1, "Nachrichten: " + sb.db.bot_messages.length);
  assert.ok(rs.every((r) => r.status === "erfasst"));
  assert.equal(sb.db.bot_conversations[0].status, "open"); assert.equal(sb.db.bot_conversations[0].tenant_id, TENANT_ID);
  // zwei verschiedene Werkzeuge gleichzeitig im selben Anruf → weiterhin ein Gespräch
  await admit(e, { call_id: "c-par2", from: null, to: NUMBER });
  await Promise.all([runTool(e, "c-par2", "lead_erfassen", LEAD), runTool(e, "c-par2", "terminwunsch_aufnehmen", WUNSCH)]);
  assert.equal(sb.db.bot_conversations.filter((c) => c.external_ref === "vva:c-par2").length, 1);
  assert.equal(sb.db.bot_messages.filter((m) => m.metadata.call_id === "c-par2").length, 2);
});

await t("Abbildung: Steuerzeichen raus, Längen begrenzt, Nummernmaske", () => {
  const R = buildRecords({ id: "lead-x", call_id: "c", kind: "lead", payload: JSON.stringify({ name: "A\nB", anliegen: "x".repeat(900), rueckrufnummer: "1" }) }, { tenant_id: TENANT_ID, bot_id: BOT_ID }, {});
  assert.equal(R.conversation.contact_label, "A B");
  assert.ok(R.message.content.length < 700);
  assert.equal(maskNumber("+49 170 1234567"), "…567"); assert.equal(maskNumber(""), "unbekannt");
});

console.log(`\n${n} ok, ${fails.length} fehlgeschlagen`);
process.exitCode = fails.length ? 1 : 0;
