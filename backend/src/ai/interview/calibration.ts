/** Agreement statistics for comparing the AI's scores with human interviewers' scores. */

function assertSameLength(a: number[], b: number[]) {
  if (a.length !== b.length || a.length === 0) throw new Error("Rating arrays must be the same non-zero length");
}

export function meanAbsoluteError(a: number[], b: number[]): number {
  assertSameLength(a, b);
  return a.reduce((s, x, i) => s + Math.abs(x - b[i]!), 0) / a.length;
}

/** Mean of (a - b). Positive means `a` (the AI) scores higher than `b` (humans): score inflation. */
export function meanSignedError(a: number[], b: number[]): number {
  assertSameLength(a, b);
  return a.reduce((s, x, i) => s + (x - b[i]!), 0) / a.length;
}

/** Share of items where the two ratings differ by at most one point. */
export function withinOneAgreement(a: number[], b: number[]): number {
  assertSameLength(a, b);
  return a.filter((x, i) => Math.abs(x - b[i]!) <= 1).length / a.length;
}

export function median(xs: number[]): number {
  if (xs.length === 0) throw new Error("median of empty array");
  const s = [...xs].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Quadratic weighted kappa for integer ratings in [min, max]. 1 = perfect, 0 = chance, <0 = worse than chance. */
export function quadraticWeightedKappa(a: number[], b: number[], min = 1, max = 5): number {
  assertSameLength(a, b);
  const n = max - min + 1;
  const O: number[][] = Array.from({ length: n }, () => Array<number>(n).fill(0));
  const rows: number[] = Array<number>(n).fill(0);
  const cols: number[] = Array<number>(n).fill(0);
  for (let k = 0; k < a.length; k++) {
    const x = a[k]!;
    const y = b[k]!;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < min || x > max || y < min || y > max) throw new Error(`Ratings must be integers in [${min}, ${max}]`);
    const i = x - min;
    const j = y - min;
    O[i]![j]! += 1;
    rows[i]! += 1;
    cols[j]! += 1;
  }
  const N = a.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const w = ((i - j) ** 2) / ((n - 1) ** 2);
      num += w * O[i]![j]!;
      den += (w * rows[i]! * cols[j]!) / N;
    }
  }
  return den === 0 ? 1 : 1 - num / den;
}
