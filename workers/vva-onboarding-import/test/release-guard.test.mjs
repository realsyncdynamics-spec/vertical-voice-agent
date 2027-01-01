import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../../../.github/workflows/sync-voice-web.yml', import.meta.url), 'utf8');
const config = readFileSync(new URL('../wrangler.web.toml', import.meta.url), 'utf8');

test('SYNC Voice Web workflow remains local-test-only; no secrets or deploy', () => {
  const active = workflow.split('\n').filter(line => !line.trimStart().startsWith('#')).join('\n');
  assert.match(active, /^on: workflow_dispatch$/m);
  assert.match(active, /^  contents: read$/m);
  assert.doesNotMatch(active, /wrangler|secrets\.|web-smoke|\bdeploy\b|\bcurl\b|\bfetch\b|\bXAI_API_KEY\b|\bCLOUDFLARE_API_TOKEN\b/);
  const runs = active.match(/^\s*- run: .+$/gm);
  assert.deepEqual(runs?.map(line => line.trim()), ['- run: node --test test/import.test.mjs test/voice.test.mjs test/release-guard.test.mjs']);
});

test('Web worker remains publicly disabled; IP and time caps unchanged', () => {
  assert.match(config, /^workers_dev = false\b/m);
  assert.match(config, /^VOICE_ENABLED = "false"/m);
  assert.match(config, /^VOICE_VERIFIED = "false"/m);
  assert.match(config, /^VOICE_SESSIONS_PER_DAY = "3"/m);
  assert.match(config, /^VOICE_MAX_SECONDS = "600"/m);
  assert.match(config, /^IMPORT_ENABLED = "false"/m);
});
