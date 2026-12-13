// Prüft, dass das Skript die veröffentlichten Werte der Kostenkalkulation vom 13.12.2026 (Rev. 2) reproduziert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { perMinuteUsd, report, onboarding, INPUTS } from './voice-kosten.mjs';
import { budgetConfig } from '../workers/vva-onboarding-import/src/budget.js';

const r2 = (x) => Math.round(x * 100) / 100;

test('Kosten je Minute (Abschnitt 4)', () => {
  const pm = perMinuteUsd();
  assert.equal(Math.round(pm.web_grok * 1e4) / 1e4, 0.0882);
  assert.equal(Math.round(pm.phone_grok * 1e4) / 1e4, 0.1070);
  assert.equal(Math.round(pm.phone_eleven * 1e4) / 1e4, 0.1096);
});

test('Deckungsbeiträge bei 100 % Auslastung aus tarife.json (Abschnitt 1 und 6)', () => {
  const by = Object.fromEntries(report().pakete.map((p) => [p.id, p]));
  assert.deepEqual([r2(by.starter.db1_eur), r2(by.starter.db2_eur)], [62.42, 47.42]);
  assert.deepEqual([r2(by.professional.db1_eur), r2(by.professional.db2_eur)], [94.55, 79.55]);
  assert.deepEqual([r2(by.kanzlei.db1_eur), r2(by.kanzlei.db2_eur)], [218.61, 203.61]);
  assert.deepEqual([Math.round(by.starter.breakeven_minutes_db1), Math.round(by.professional.breakeven_minutes_db1), Math.round(by.kanzlei.breakeven_minutes_db1)], [1068, 1959, 3364]);
});

test('Sprach-Onboarding: 10 vs. 3 Minuten (Abschnitt 11, Dominik 13.12.)', () => {
  const o = onboarding();
  const k = o.rows.find((x) => x.leads === 1000);
  assert.deepEqual([r2(k.now_eur), r2(k.free_eur), r2(k.saving_eur)], [736.99, 221.1, 515.89]);
  assert.equal(Math.round(o.saving_share * 100), 70);
  assert.equal(r2(o.rows[0].now_eur), 73.7);
});

test('Worker und Skript rechnen das Budget gleich um', () => {
  const cfg = budgetConfig({ VOICE_BUDGET_EUR_PER_DAY: String(INPUTS.budgetEurDay.wert), VOICE_BUDGET_EUR_PER_MONTH: String(INPUTS.budgetEurMonth.wert) });
  const o = onboarding().budget;
  assert.equal(Math.floor(cfg.daySeconds / 60), Math.floor(o.day_minutes));
  assert.equal(Math.floor(cfg.monthSeconds / 60), Math.floor(o.month_minutes));
  assert.equal(cfg.usdPerMinute, INPUTS.grokVoiceUsdMin.wert);
  assert.equal(cfg.usdPerEur, INPUTS.usdPerEur.wert);
});

test('Jede Eingabe ist gekennzeichnet', () => {
  for (const [k, x] of Object.entries(INPUTS)) {
    assert.ok(['quelle', 'code', 'annahme', 'offen'].includes(x.art), k);
    assert.ok(x.beleg && Number.isFinite(x.wert), k);
  }
});
