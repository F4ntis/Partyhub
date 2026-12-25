/**
 * Pełny słownik (ok. 3 mln form) jako jeden posortowany bufor — 1 bajt na literę.
 * Zbiór JS zająłby kilkaset MB; tu wystarcza ok. 45 MB i wyszukiwanie binarne.
 */
const POLISH = 'ąćęłńóśźż';
/** Litery „bez ogonków” i ich polskie warianty. */
const VARIANTS: Record<string, string> = { a: 'aą', c: 'cć', e: 'eę', l: 'lł', n: 'nń', o: 'oó', s: 'sś', z: 'zźż' };

const code = (ch: string): number => {
  const i = POLISH.indexOf(ch);
  return i >= 0 ? 128 + i : ch >= 'a' && ch <= 'z' ? ch.charCodeAt(0) : 0;
};

export interface Dictionary {
  size: number;
  /** Zwraca pasujące słowo ze słownika (w trybie bez ogonków — z ogonkami) albo null. */
  find(word: string, loose: boolean): string | null;
}

/** `packed` = rozpakowany plik: cyfra wspólnego przedrostka + reszta słowa, po jednym w linii. */
export function createDictionary(packed: Uint8Array): Dictionary {
  let bytes = 0;
  let count = 0;
  for (let i = 0, start = 0; i < packed.length; i++) {
    if (packed[i] !== 10) continue;
    bytes += packed[start] - 48 + (i - start - 1);
    count++;
    start = i + 1;
  }
  const data = new Uint8Array(bytes);
  const offsets = new Uint32Array(count + 1);
  for (let i = 0, start = 0, n = 0, at = 0; i < packed.length; i++) {
    if (packed[i] !== 10) continue;
    const shared = packed[start] - 48;
    if (shared) data.copyWithin(at, offsets[n - 1], offsets[n - 1] + shared);
    data.set(packed.subarray(start + 1, i), at + shared);
    at += shared + (i - start - 1);
    offsets[++n] = at;
    start = i + 1;
  }

  /** Porównuje słowo nr `n` z `key`, patrząc tylko na pierwsze key.length bajtów. */
  function comparePrefix(n: number, key: number[]): number {
    const from = offsets[n];
    const len = offsets[n + 1] - from;
    for (let i = 0; i < key.length; i++) {
      if (i >= len) return -1;
      const d = data[from + i] - key[i];
      if (d) return d;
    }
    return 0;
  }
  /** Indeks pierwszego słowa >= key (przedrostek). */
  function lowerBound(key: number[]): number {
    let lo = 0;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (comparePrefix(mid, key) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  return {
    size: count,
    find(word, loose) {
      const chars = Array.from(word);
      if (chars.length < 2 || chars.length > 24) return null;
      const key: number[] = [];
      // Przeszukiwanie w głąb z obcinaniem gałęzi, których nie ma w słowniku.
      const walk = (i: number): string | null => {
        if (i === chars.length) {
          const n = lowerBound(key);
          if (n >= count || offsets[n + 1] - offsets[n] !== key.length || comparePrefix(n, key) !== 0) return null;
          return key.map((b) => (b >= 128 ? POLISH[b - 128] : String.fromCharCode(b))).join('');
        }
        for (const ch of loose ? (VARIANTS[chars[i]] ?? chars[i]) : chars[i]) {
          const byte = code(ch);
          if (!byte) return null;
          key.push(byte);
          const n = lowerBound(key);
          const found = n < count && comparePrefix(n, key) === 0 ? walk(i + 1) : null;
          key.pop();
          if (found) return found;
        }
        return null;
      };
      return walk(0);
    }
  };
}
