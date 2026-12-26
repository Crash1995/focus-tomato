const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const modulePath = path.join(__dirname, '../src/renderer/layout.js');

test('layout supports validated sizes, ordering and non-overlapping stacked panels', () => {
  assert.ok(fs.existsSync(modulePath), 'layout module exists');
  const { normalizeLayout, packLayout, reorderLayout, resizeLayout } = require(modulePath);
  const defaults = normalizeLayout(null);
  assert.deepEqual(defaults.map(p => p.id), ['timer', 'tasks', 'stats', 'quote', 'daily']);
  const invalid = normalizeLayout([{id: 'tasks', w: -100, h: Infinity}, {id: 'tasks'}, {id: 'unknown'}]);
  assert.equal(new Set(invalid.map(p => p.id)).size, 5);
  assert.ok(invalid.every(p => p.w >= 3 && p.w <= 12 && p.h >= (p.id === 'daily' ? 2 : 3) && p.h <= 16));
  let layout = reorderLayout(defaults, 'tasks', 'timer');
  assert.equal(layout[0].id, 'tasks');
  layout = resizeLayout(layout, 'tasks', 8, 10);
  layout = resizeLayout(layout, 'timer', 4, 5);
  layout = resizeLayout(layout, 'stats', 4, 5);
  const packed = packLayout(layout);
  assert.equal(packed.find(p => p.id === 'timer').x, 8);
  assert.equal(packed.find(p => p.id === 'stats').y, 5);
  for (const a of packed) for (const b of packed) {
    if (a === b) continue;
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
  }
  assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(layout))), layout);
  assert.deepEqual(reorderLayout(layout, 'missing', 'tasks'), layout);
});

test('default quote shares the right column below compact stats', () => {
  const { normalizeLayout, packLayout } = require(modulePath);
  const layout = normalizeLayout(null);
  const stats = packLayout(layout).find(p => p.id === 'stats');
  const quote = packLayout(layout).find(p => p.id === 'quote');
  assert.ok(quote, 'quote panel exists');
  assert.equal(stats.h, 4);
  assert.equal(quote.x, stats.x);
  assert.equal(quote.y, stats.y + stats.h);
});

test('legacy layout splits stats once, preserves other panel sizes and never mutates input', () => {
  const { normalizeLayout } = require(modulePath);
  const legacy = [{id:'tasks',w:8,h:10},{id:'timer',w:4,h:5},{id:'stats',w:4,h:8}];
  const snapshot = structuredClone(legacy);
  const next = normalizeLayout(legacy);
  assert.deepEqual(next.slice(0, 2), legacy.slice(0, 2));
  assert.deepEqual(next.slice(2, 4), [{id:'stats',w:4,h:4},{id:'quote',w:4,h:4}]);
  assert.deepEqual(normalizeLayout(next), next);
  assert.deepEqual(legacy, snapshot);
});

test('Daily has a compact two-row default and minimum height', () => {
  const { normalizeLayout, resizeLayout } = require(modulePath);
  assert.equal(normalizeLayout(null).find(p => p.id === 'daily').h, 2);
  assert.equal(resizeLayout(null, 'daily', 3, 1).find(p => p.id === 'daily').h, 2);
});

test('hidden modules keep size and order but consume no grid space', () => {
  const { normalizeLayout, packLayout, resizeLayout, reorderLayout } = require(modulePath);
  const layout = normalizeLayout([{id:'timer',w:4,h:8,hidden:true},{id:'daily',w:5,h:2}]);
  assert.equal(layout[0].hidden, true);
  assert.equal(packLayout(layout).some(p => p.id === 'timer'), false);
  assert.equal(packLayout(layout)[0].x, 0);
  assert.equal(resizeLayout(layout,'timer',6,9).find(p => p.id === 'timer').hidden, true);
  assert.equal(reorderLayout(layout,'daily','timer').find(p => p.id === 'timer').hidden, true);
  assert.deepEqual(normalizeLayout(JSON.parse(JSON.stringify(layout))), layout);
  assert.deepEqual(packLayout(layout.map(p => ({...p,hidden:true}))), []);
});
