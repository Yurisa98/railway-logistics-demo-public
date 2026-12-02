// Model tests for the railway logistics simulator.
// The app is a single browser script with no exports, so the tests load it with a
// minimal DOM and use the window.__railwayModel hook it publishes.
//
// Run from the repository root:  node --test tests/

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '..', 'app.js'), 'utf8');

function fakeElement() {
  const node = {
    classList: { add() {}, remove() {}, toggle() { return false; }, contains() { return false; } },
    dataset: {}, style: {}, children: [],
    addEventListener() {}, appendChild(c) { node.children.push(c); return c; },
    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
    querySelector() { return fakeElement(); }, querySelectorAll() { return []; },
    textContent: '', innerHTML: '', value: '', checked: false, disabled: false, open: false,
    focus() {}, click() {}, closest() { return fakeElement(); },
    getBoundingClientRect() { return { width: 1200, height: 400, top: 0, left: 0 }; },
    insertBefore() {}, remove() {}, scrollIntoView() {}
  };
  return node;
}

const documentStub = () => ({
  getElementById: fakeElement,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: fakeElement,
  createElementNS: fakeElement,
  addEventListener() {},
  body: fakeElement(),
  documentElement: fakeElement()
});

function loadModel() {
  globalThis.document = documentStub();
  globalThis.window = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), requestAnimationFrame: (f) => f(0) };
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.requestAnimationFrame = (f) => f(0);
  new Function(source)();
  const model = globalThis.window.__railwayModel;
  assert.ok(model, 'window.__railwayModel should be published by app.js');
  return model;
}

const model = loadModel();
const base = () => ({ ...model.defaultState, processes: model.processDefaults() });

const scenarios = {
  'default (nothing transferred yet)': base(),
  'flowing network': {
    ...base(), nacTransferCapacity: 400, nacTransferMinutes: 60, payaDealerRate: 137,
    payaCapacity: 400, vesselTripsPerWeek: 2, sabahShare: 40, sabahDealerRate: 60, sarawakDealerRate: 90,
    processes: { ...model.processDefaults(), rail1: { elapsed: 480 }, rail2: { elapsed: 480 }, voyage: { elapsed: 2880 } }
  },
  'no voyage time': {
    ...base(), nacTransferCapacity: 400, nacTransferMinutes: 60, payaDealerRate: 137,
    vesselTripsPerWeek: 2, sabahShare: 40, sabahDealerRate: 60, sarawakDealerRate: 90,
    processes: { ...model.processDefaults(), rail1: { elapsed: 480 }, rail2: { elapsed: 480 }, voyage: { elapsed: null } }
  },
  'tight rail capacity': {
    ...base(), nacTransferCapacity: 1000, nacTransferMinutes: 120, payaDealerRate: 300,
    vesselTripsPerWeek: 1, sabahShare: 50, sabahDealerRate: 200, sarawakDealerRate: 200, horizonDays: 60,
    processes: { ...model.processDefaults(), rail1: { elapsed: 700 }, rail2: { elapsed: 700 }, voyage: { elapsed: 5000 } }
  }
};

test('every scenario conserves vehicles', () => {
  for (const [name, state] of Object.entries(scenarios)) {
    const sim = model.simulate(state);
    assert.ok(sim.audit, `${name}: audit block missing`);
    assert.equal(sim.audit.balance, 0, `${name}: ${sim.audit.balance} CBU unaccounted for`);
    assert.equal(sim.audit.balanced, true, `${name}: audit should report balanced`);
  }
});

test('no scenario plans negative stock at a location', () => {
  for (const [name, state] of Object.entries(scenarios)) {
    const sim = model.simulate(state);
    sim.rows.forEach((row) => {
      for (const [location, value] of Object.entries(row.closing)) {
        assert.ok(value >= 0, `${name}: day ${row.day} ${location} closed at ${value}`);
      }
    });
  }
});

test('one ledger row per simulated day, with integer figures', () => {
  for (const [name, state] of Object.entries(scenarios)) {
    const sim = model.simulate(state);
    assert.equal(sim.rows.length, sim.horizon, `${name}: row count`);
    sim.rows.forEach((row) => {
      for (const [field, value] of Object.entries(row)) {
        if (typeof value === 'number') assert.equal(Number.isInteger(value), true, `${name}: day ${row.day} ${field} not integer`);
      }
    });
  }
});

test('a train never loads more than its capacity or the available stock', () => {
  const state = { ...base(), wagonCount: 22, wagonTypical: 8, wagonMaximum: 10, tripCapacity: 230 };
  const capacity = model.getEffectiveCapacity(state);
  const plan = model.packTrain(500, 500, state);
  assert.ok(plan.total <= capacity, `loaded ${plan.total} above capacity ${capacity}`);
  assert.ok(plan.loaded.ec <= 500 && plan.loaded.em <= 500, 'loaded more than offered');
  assert.equal(plan.wagons.ec + plan.wagons.em <= state.wagonCount, true, 'used more wagons than configured');

  const thin = model.packTrain(3, 0, state);
  assert.equal(thin.loaded.ec, 3, 'should load the only three available vehicles');
});

test('the same inputs always produce the same result', () => {
  const state = scenarios['flowing network'];
  const first = model.simulate(state);
  const second = model.simulate(state);
  assert.deepEqual(second.rows, first.rows);
  assert.equal(second.trainTrips, first.trainTrips);
  assert.equal(second.audit.balance, first.audit.balance);
});

test('input changes between runs are reported', () => {
  const before = { ...base(), ecVolume: 137 };
  const after = { ...base(), ecVolume: 200 };
  const changes = model.collectChanges(before, after);
  assert.equal(changes.length, 1, `expected one change, got ${changes.length}`);
  assert.match(changes[0], /137 to 200/);
  assert.deepEqual(model.collectChanges(before, { ...before }), []);
});
