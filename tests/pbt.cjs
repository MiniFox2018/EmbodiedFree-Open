/**
 * Zero-dependency deterministic Property-Based Testing (PBT) engine with automatic shrinking.
 * Uses Mulberry32 seeded PRNG so every property test run is 100% reproducible.
 */

function createRng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function intRange(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function shrinkInt(n, min = 0) {
  const out = [];
  if (n === min) return out;
  out.push(min);
  let cur = n;
  while (Math.abs(cur - min) > 1) {
    cur = min + Math.trunc((cur - min) / 2);
    if (cur !== n && !out.includes(cur)) out.push(cur);
  }
  return out;
}

function shrinkString(s) {
  const out = [];
  if (s.length === 0) return out;
  out.push('');
  if (s.length > 1) {
    out.push(s.slice(0, Math.floor(s.length / 2)));
    out.push(s.slice(Math.floor(s.length / 2)));
    for (let i = 0; i < Math.min(s.length, 8); i++) {
      out.push(s.slice(0, i) + s.slice(i + 1));
    }
  }
  return out;
}

function shrinkArray(arr, elemShrink) {
  const out = [];
  if (arr.length === 0) return out;
  out.push([]);
  if (arr.length > 1) {
    out.push(arr.slice(0, Math.floor(arr.length / 2)));
    out.push(arr.slice(Math.floor(arr.length / 2)));
    for (let i = 0; i < Math.min(arr.length, 6); i++) {
      out.push([...arr.slice(0, i), ...arr.slice(i + 1)]);
    }
  }
  if (elemShrink) {
    for (let i = 0; i < Math.min(arr.length, 4); i++) {
      for (const s of elemShrink(arr[i]).slice(0, 3)) {
        const copy = arr.slice();
        copy[i] = s;
        out.push(copy);
      }
    }
  }
  return out;
}

const gen = {
  int(min, max) {
    return {
      sample: (rng) => intRange(rng, min, max),
      shrink: (v) => shrinkInt(v, min <= 0 && max >= 0 ? 0 : min),
    };
  },
  bool() {
    return {
      sample: (rng) => rng() < 0.5,
      shrink: (v) => (v ? [false] : []),
    };
  },
  oneOf(items) {
    return {
      sample: (rng) => items[intRange(rng, 0, items.length - 1)],
      shrink: () => [],
    };
  },
  choose(gens) {
    return {
      sample: (rng) => gens[intRange(rng, 0, gens.length - 1)].sample(rng),
      shrink: () => [],
    };
  },
  stringFrom(alphabet, minLen = 0, maxLen = 24) {
    const chars = Array.from(alphabet);
    return {
      sample: (rng) => {
        const len = intRange(rng, minLen, maxLen);
        let out = '';
        for (let i = 0; i < len; i++) out += chars[intRange(rng, 0, chars.length - 1)];
        return out;
      },
      shrink: (s) => shrinkString(s).filter((c) => c.length >= minLen),
    };
  },
  array(elemGen, minLen = 0, maxLen = 12) {
    return {
      sample: (rng) => {
        const len = intRange(rng, minLen, maxLen);
        const arr = new Array(len);
        for (let i = 0; i < len; i++) arr[i] = elemGen.sample(rng);
        return arr;
      },
      shrink: (arr) =>
        shrinkArray(arr, elemGen.shrink).filter((c) => c.length >= minLen),
    };
  },
  tuple(...gens) {
    return {
      sample: (rng) => gens.map((g) => g.sample(rng)),
      shrink: (tup) => {
        const out = [];
        for (let i = 0; i < gens.length; i++) {
          if (!gens[i].shrink) continue;
          for (const s of gens[i].shrink(tup[i]).slice(0, 4)) {
            const copy = tup.slice();
            copy[i] = s;
            out.push(copy);
          }
        }
        return out;
      },
    };
  },
  record(spec) {
    const keys = Object.keys(spec);
    return {
      sample: (rng) => {
        const obj = {};
        for (const k of keys) obj[k] = spec[k].sample(rng);
        return obj;
      },
      shrink: (obj) => {
        const out = [];
        for (const k of keys) {
          if (!spec[k].shrink) continue;
          for (const s of spec[k].shrink(obj[k]).slice(0, 3)) {
            out.push({ ...obj, [k]: s });
          }
        }
        return out;
      },
    };
  },
  map(baseGen, fn) {
    return {
      sample: (rng) => fn(baseGen.sample(rng)),
      shrink: () => [],
    };
  },
};

function formatValue(v) {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function checkProperty(generator, predicate, options = {}) {
  const runs = options.runs ?? 250;
  const seed = options.seed ?? 0x20261130;
  const rng = createRng(seed);

  for (let i = 0; i < runs; i++) {
    const value = generator.sample(rng);
    let failure = null;
    try {
      const ok = predicate(value);
      if (ok === false) failure = new Error('Property predicate returned false');
    } catch (err) {
      failure = err instanceof Error ? err : new Error(String(err));
    }

    if (failure) {
      let best = value;
      let bestErr = failure;
      let shrinkSteps = 0;
      if (generator.shrink) {
        let improved = true;
        while (improved && shrinkSteps < 60) {
          improved = false;
          for (const cand of generator.shrink(best)) {
            shrinkSteps++;
            try {
              const ok = predicate(cand);
              if (ok === false) {
                best = cand;
                bestErr = new Error('Property predicate returned false');
                improved = true;
                break;
              }
            } catch (err) {
              best = cand;
              bestErr = err instanceof Error ? err : new Error(String(err));
              improved = true;
              break;
            }
          }
        }
      }
      const msg =
        `Property failed after ${i + 1} run(s) (seed=${seed}, shrinks=${shrinkSteps})\n` +
        `Minimal counterexample: ${formatValue(best)}\n` +
        `Cause: ${bestErr.message}`;
      const wrapped = new Error(msg);
      wrapped.cause = bestErr;
      throw wrapped;
    }
  }
}

async function checkPropertyAsync(generator, predicate, options = {}) {
  const runs = options.runs ?? 120;
  const seed = options.seed ?? 0x20261130;
  const rng = createRng(seed);

  for (let i = 0; i < runs; i++) {
    const value = generator.sample(rng);
    let failure = null;
    try {
      const ok = await predicate(value);
      if (ok === false) failure = new Error('Async property predicate returned false');
    } catch (err) {
      failure = err instanceof Error ? err : new Error(String(err));
    }

    if (failure) {
      let best = value;
      let bestErr = failure;
      let shrinkSteps = 0;
      if (generator.shrink) {
        let improved = true;
        while (improved && shrinkSteps < 30) {
          improved = false;
          for (const cand of generator.shrink(best)) {
            shrinkSteps++;
            try {
              const ok = await predicate(cand);
              if (ok === false) {
                best = cand;
                bestErr = new Error('Async property predicate returned false');
                improved = true;
                break;
              }
            } catch (err) {
              best = cand;
              bestErr = err instanceof Error ? err : new Error(String(err));
              improved = true;
              break;
            }
          }
        }
      }
      const msg =
        `Async property failed after ${i + 1} run(s) (seed=${seed}, shrinks=${shrinkSteps})\n` +
        `Minimal counterexample: ${formatValue(best)}\n` +
        `Cause: ${bestErr.message}`;
      const wrapped = new Error(msg);
      wrapped.cause = bestErr;
      throw wrapped;
    }
  }
}

module.exports = { gen, checkProperty, checkPropertyAsync };
