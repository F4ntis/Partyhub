export function normalizePL(input: string, stripDiacritics = false): string {
  let s = input.trim().toLocaleLowerCase('pl-PL').replace(/\s+/g, ' ');
  if (stripDiacritics) {
    // UWAGA: NFD nie zamienia 'ł' na 'l', trzeba zrobić to jawnie!
    s = s.replace(/ł/g, 'l').normalize('NFD').replace(/\p{Diacritic}/gu, '');
  }
  return s;
}

export function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}
