/**
 * Słownik z odmianą: hasła podstawowe + reguły końcówek (format hunspell).
 * Zamiast generować miliony form, cofamy regułę i szukamy hasła — mieści się w pamięci telefonu.
 */
interface Rule {
  flag: string;
  strip: string;
  add: string;
  condition: RegExp | null;
}
interface Stem {
  word: string;
  flags: string;
}

export interface Dictionary {
  has(word: string): boolean;
}

export function createDictionary(words: string, rules: string, norm: (s: string) => string): Dictionary {
  const stems = new Map<string, Stem[]>();
  for (const line of words.split('\n')) {
    if (!line) continue;
    const [word, flags = ''] = line.trim().split('/');
    const key = norm(word);
    const list = stems.get(key);
    if (list) list.push({ word, flags });
    else stems.set(key, [{ word, flags }]);
  }

  const suffixes = new Map<string, Rule[]>();
  const prefixes: { flag: string; add: string }[] = [];
  let longest = 0;
  for (const line of rules.split('\n')) {
    const [type, flag, strip, add, condition] = line.trim().split(' ');
    if (type === 'P') prefixes.push({ flag, add: add === '0' ? '' : add });
    if (type !== 'S') continue;
    const rule: Rule = {
      flag,
      strip: strip === '0' ? '' : strip,
      add: add === '0' ? '' : add,
      condition: !condition || condition === '.' ? null : new RegExp(`${condition}$`)
    };
    const key = norm(rule.add);
    longest = Math.max(longest, key.length);
    const list = suffixes.get(key);
    if (list) list.push(rule);
    else suffixes.set(key, [rule]);
  }

  /** `required` = flaga przedrostka, którą hasło musi mieć (np. „nie”). */
  function find(word: string, required: string): boolean {
    const exact = stems.get(word);
    if (exact?.some((s) => s.flags.includes(required))) return true;
    for (let len = 0; len <= Math.min(longest, word.length); len++) {
      const list = suffixes.get(word.slice(word.length - len));
      if (!list) continue;
      for (const rule of list) {
        const candidates = stems.get(word.slice(0, word.length - len) + norm(rule.strip));
        if (!candidates) continue;
        for (const stem of candidates) {
          if (!stem.flags.includes(rule.flag) || !stem.flags.includes(required)) continue;
          if (!stem.word.endsWith(rule.strip) || (rule.condition && !rule.condition.test(stem.word))) continue;
          if (norm(stem.word.slice(0, stem.word.length - rule.strip.length) + rule.add) === word) return true;
        }
      }
    }
    return false;
  }

  return {
    has(input) {
      const word = norm(input);
      if (word.length < 2) return false;
      if (find(word, '')) return true;
      return prefixes.some((p) => word.startsWith(norm(p.add)) && find(word.slice(norm(p.add).length), p.flag));
    }
  };
}
