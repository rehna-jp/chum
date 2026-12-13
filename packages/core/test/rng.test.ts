import assert from "node:assert/strict";
import { test } from "node:test";
import { SeededRng, createRng, hashSeed } from "../src/rng.js";

test("the same seed produces the same sequence, every time", () => {
  const a = createRng("room-42:round-7");
  const b = createRng("room-42:round-7");
  const first = Array.from({ length: 25 }, () => a.next());
  const second = Array.from({ length: 25 }, () => b.next());
  assert.deepEqual(first, second);
  assert.ok(new Set(first).size > 1, "a generator that returns one value is not random");
});

test("different seeds diverge", () => {
  const a = createRng("room-42");
  const b = createRng("room-43");
  assert.notDeepEqual(
    Array.from({ length: 5 }, () => a.next()),
    Array.from({ length: 5 }, () => b.next()),
  );
});

test("the sequence is pinned, so a recorded replay stays replayable", () => {
  const rng = createRng("chum");
  // Pinned values from mulberry32 seeded with hashSeed("chum") = 1332677797.
  // If these change, every stored replay seed changes with them: this test is
  // the contract that stops that happening by accident.
  assert.deepEqual(
    Array.from({ length: 5 }, () => rng.next()),
    [
      0.21553795272484422, 0.8586996539961547, 0.21539398469030857, 0.84800646873191,
      0.9801406525075436,
    ],
  );

  const ints = createRng("chum");
  assert.deepEqual(Array.from({ length: 8 }, () => ints.nextInt(1, 6)), [3, 2, 1, 1, 1, 1, 4, 3]);
});

test("hashSeed is stable, 32-bit, and namespaces strings apart from numbers", () => {
  assert.equal(hashSeed("chum"), 1_332_677_797);
  assert.equal(hashSeed("chum"), hashSeed("chum"));
  assert.notEqual(hashSeed("chum"), hashSeed("chum "));
  assert.notEqual(hashSeed(7), hashSeed("7"));

  for (const seed of ["", "a", "room-42:round-7", 0, 7, -1, 2 ** 40]) {
    const hash = hashSeed(seed);
    assert.ok(Number.isInteger(hash) && hash >= 0 && hash < 2 ** 32, `bad hash for ${seed}`);
  }
});

test("next() stays in [0, 1)", () => {
  const rng = createRng("ranges");
  for (let i = 0; i < 5_000; i += 1) {
    const value = rng.next();
    assert.ok(value >= 0 && value < 1, `out of range: ${value}`);
  }
});

test("nextFloat respects its bounds and rejects a backwards range", () => {
  const rng = createRng("floats");
  for (let i = 0; i < 500; i += 1) {
    const value = rng.nextFloat(-2.5, 3.5);
    assert.ok(value >= -2.5 && value < 3.5, `out of range: ${value}`);
  }
  assert.equal(rng.nextFloat(4, 4), 4);
  assert.throws(() => rng.nextFloat(5, 1), RangeError);
  assert.throws(() => rng.nextFloat(Number.NaN, 1), RangeError);
});

test("nextInt includes both bounds and covers the whole range", () => {
  const rng = createRng("ints");
  const seen = new Set<number>();
  for (let i = 0; i < 2_000; i += 1) {
    const value = rng.nextInt(1, 6);
    assert.ok(Number.isInteger(value) && value >= 1 && value <= 6, `out of range: ${value}`);
    seen.add(value);
  }
  assert.deepEqual([...seen].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);

  const single = createRng("single");
  assert.equal(single.nextInt(9, 9), 9);
  assert.throws(() => single.nextInt(1.5, 2), TypeError);
  assert.throws(() => single.nextInt(3, 2), RangeError);
});

test("chance handles the ends and rejects impossible probabilities", () => {
  const rng = createRng("chance");
  assert.equal(rng.chance(0), false);
  assert.equal(rng.chance(1), true);
  assert.throws(() => rng.chance(-0.01), RangeError);
  assert.throws(() => rng.chance(1.01), RangeError);
  assert.throws(() => rng.chance(Number.NaN), RangeError);

  let hits = 0;
  for (let i = 0; i < 2_000; i += 1) if (createRng(`chance-${i}`).chance(0.25)) hits += 1;
  assert.ok(hits > 300 && hits < 700, `0.25 chance over 2000 draws gave ${hits} hits`);
});

test("pick is deterministic and refuses an empty list", () => {
  const values = ["a", "b", "c", "d"] as const;
  assert.equal(createRng("pick").pick(values), createRng("pick").pick(values));
  assert.ok(values.includes(createRng("pick").pick(values)));
  assert.throws(() => createRng("pick").pick([]), RangeError);
});

test("shuffle is a deterministic permutation that leaves the input alone", () => {
  const source = [1, 2, 3, 4, 5, 6, 7, 8];
  const snapshot = [...source];
  const first = createRng("shuffle").shuffle(source);
  const second = createRng("shuffle").shuffle(source);

  assert.deepEqual(source, snapshot, "the input array must not be mutated");
  assert.deepEqual(first, second);
  assert.deepEqual([...first].sort((a, b) => a - b), snapshot);

  assert.deepEqual(createRng("shuffle").shuffle([]), []);
  assert.deepEqual(createRng("shuffle").shuffle(["only"]), ["only"]);
});

test("state identifies where a generator is, and can be logged with the seed", () => {
  const rng = new SeededRng("chum");
  assert.equal(rng.state, hashSeed("chum"));
  const afterFirst = (() => {
    const other = createRng("chum");
    other.next();
    return other.state;
  })();
  rng.next();
  assert.equal(rng.state, afterFirst);
  assert.notEqual(rng.state, hashSeed("chum"));
});

test("independent instances do not share state", () => {
  const a = createRng("shared");
  const b = createRng("shared");
  a.next();
  a.next();
  const b1 = b.next();
  assert.equal(b1, createRng("shared").next());
});
