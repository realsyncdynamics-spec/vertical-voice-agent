import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { PROFILE } = require("../branchen/profile.js");
const legal = require("../branchen/rechtscheck.js");
for (const p of Object.values(PROFILE)) {
  test(p.key + ": vollständige, eindeutige Checkliste; keine Vorabfreigabe", () => {
    const required = legal.items(p.template);
    assert.ok(required.length >= 6);
    assert.equal(new Set(required.map(x => x.id)).size, required.length);
    assert.ok(required.every(x => x.sources.length && x.detail.length > 10));
    assert.equal(legal.evaluate(p.template, "DE", [], "").complete, false);
    const ids = required.map(x => x.id);
    assert.equal(legal.evaluate(p.template, "DE", ids, "TEST").complete, true);
    assert.equal(legal.evaluate(p.template, "DE", ids, "TEST").live_release, false);
    assert.equal(legal.evaluate(p.template, "AT", ids, "TEST").complete, false);
    assert.equal(legal.evaluate(p.template, "CH", ids, "TEST").complete, false);
    assert.equal(legal.evaluate(p.template, "DE", ids.slice(1), "TEST").complete, false);
    assert.equal(legal.evaluate(p.template, "DE", ids, "").complete, false);
  });
}
test("Unbekannte Vorlage blockiert", () => {
  assert.equal(legal.evaluate("unknown", "DE", [], "TEST").complete, false);
});
