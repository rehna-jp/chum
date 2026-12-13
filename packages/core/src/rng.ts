/**
 * Seeded random number generator.
 *
 * Spec 6.4 requires storms (and anything else random) to be reproducible: a
 * replay of the same seed must produce the same sequence on every machine, so
 * "why did that storm hit then?" always has an answer. This is a small
 * mulberry32 generator — integer-only arithmetic, no platform-specific
 * behaviour, no dependency, and a 32-bit state that can be logged.
 *
 * The seed is hashed with FNV-1a so callers can use readable seeds such as
 * `"room-42:round-7"` instead of picking numbers.
 */

/** FNV-1a, 32-bit. Maps a string or number onto the generator's state space. */
export function hashSeed(seed: string | number): number {
  const text = typeof seed === "number" ? `n:${seed}` : `s:${seed}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const UINT32_RANGE = 0x1_0000_0000;

export class SeededRng {
  #state: number;

  constructor(seed: string | number) {
    this.#state = hashSeed(seed);
  }

  /** Current 32-bit state, unsigned. Log it with the seed if a run needs to be reproduced. */
  get state(): number {
    return this.#state >>> 0;
  }

  /** Next raw 32-bit unsigned integer. */
  nextUint32(): number {
    this.#state = (this.#state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.#state ^ (this.#state >>> 15), 1 | this.#state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    return this.nextUint32() / UINT32_RANGE;
  }

  /** Uniform float in [min, max). */
  nextFloat(min: number, max: number): number {
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
      throw new RangeError(`Invalid float range: [${min}, ${max}]`);
    }
    return min + this.next() * (max - min);
  }

  /**
   * Uniform integer in [minInclusive, maxInclusive].
   *
   * Rejection sampling rather than a plain modulo, so small ranges are not
   * biased towards the low end.
   */
  nextInt(minInclusive: number, maxInclusive: number): number {
    if (!Number.isInteger(minInclusive) || !Number.isInteger(maxInclusive)) {
      throw new TypeError("nextInt bounds must be integers");
    }
    if (maxInclusive < minInclusive) {
      throw new RangeError(`Invalid integer range: [${minInclusive}, ${maxInclusive}]`);
    }

    const range = maxInclusive - minInclusive + 1;
    if (range > UINT32_RANGE) {
      return minInclusive + Math.floor(this.next() * range);
    }
    // Largest multiple of `range` that fits in 32 bits; anything above is
    // discarded so every value in the range is equally likely.
    const limit = Math.floor(UINT32_RANGE / range) * range;
    let draw = this.nextUint32();
    while (draw >= limit) draw = this.nextUint32();
    return minInclusive + (draw % range);
  }

  /** True with probability `probability` (0 returns false, 1 returns true). */
  chance(probability: number): boolean {
    if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
      throw new RangeError(`Probability must be within [0, 1]: ${probability}`);
    }
    if (probability === 0) return false;
    if (probability === 1) return true;
    return this.next() < probability;
  }

  /** One element, uniformly. */
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError("Cannot pick from an empty list");
    // nextInt is in range by construction; the assertion only satisfies
    // noUncheckedIndexedAccess.
    return items[this.nextInt(0, items.length - 1)] as T;
  }

  /** Fisher-Yates on a copy. The input array is never touched. */
  shuffle<T>(items: readonly T[]): T[] {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = this.nextInt(0, i);
      const a = result[i] as T;
      result[i] = result[j] as T;
      result[j] = a;
    }
    return result;
  }
}

/** Create a generator from any string or number seed. Same seed, same sequence. */
export function createRng(seed: string | number): SeededRng {
  return new SeededRng(seed);
}
