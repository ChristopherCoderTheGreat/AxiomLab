import { BigRational } from './Simplify';

export interface MatrixAnalysis {
  rows: number;
  cols: number;
  determinant: string | null;
  trace: string | null;
  transpose: string[][];
  rref: string[][];
  inverse: string[][] | null;
  eigenvalues: string[];
}

/**
 * Exact Rational Matrix Engine (Determinant, Trace, Transpose, RREF, Inverse, Eigenvalues)
 */
export function analyzeMatrix(raw: number[][]): MatrixAnalysis {
  const rows = raw.length;
  const cols = rows > 0 ? raw[0].length : 0;
  if (rows === 0 || cols === 0) {
    throw new Error('Matrix cannot be empty');
  }

  const mat: BigRational[][] = raw.map((row) =>
    row.map((v) => BigRational.fromDecimalString(v.toString()) ?? BigRational.ZERO),
  );

  const transpose = Array.from({ length: cols }, (_, j) =>
    Array.from({ length: rows }, (_, i) => mat[i][j].toString()),
  );

  const trace =
    rows === cols
      ? mat
          .reduce((acc, row, i) => acc.add(row[i]), BigRational.ZERO)
          .toString()
      : null;

  const rrefMat = computeRREF(mat);
  const rref = rrefMat.map((row) => row.map((c) => c.toString()));

  let determinant: string | null = null;
  let inverse: string[][] | null = null;
  let eigenvalues: string[] = [];

  if (rows === cols) {
    determinant = computeDeterminant(mat).toString();
    const invMat = computeInverse(mat);
    if (invMat) {
      inverse = invMat.map((row) => row.map((c) => c.toString()));
    }
    eigenvalues = computeEigenvalues(raw);
  }

  return { rows, cols, determinant, trace, transpose, rref, inverse, eigenvalues };
}

export function computeRREF(input: BigRational[][]): BigRational[][] {
  const m = input.map((r) => [...r]);
  const rows = m.length;
  const cols = m[0].length;
  let lead = 0;

  for (let r = 0; r < rows; r++) {
    if (lead >= cols) break;
    let i = r;
    while (m[i][lead].isZero()) {
      i++;
      if (i === rows) {
        i = r;
        lead++;
        if (lead === cols) return m;
      }
    }
    [m[i], m[r]] = [m[r], m[i]];
    const lv = m[r][lead];
    for (let j = 0; j < cols; j++) m[r][j] = m[r][j].div(lv);
    for (let k = 0; k < rows; k++) {
      if (k !== r) {
        const factor = m[k][lead];
        for (let j = 0; j < cols; j++) {
          m[k][j] = m[k][j].sub(factor.mul(m[r][j]));
        }
      }
    }
    lead++;
  }
  return m;
}

export function computeDeterminant(input: BigRational[][]): BigRational {
  const n = input.length;
  const m = input.map((r) => [...r]);
  let det = BigRational.ONE;

  for (let i = 0; i < n; i++) {
    let pivot = i;
    while (pivot < n && m[pivot][i].isZero()) pivot++;
    if (pivot === n) return BigRational.ZERO;
    if (pivot !== i) {
      [m[i], m[pivot]] = [m[pivot], m[i]];
      det = det.neg();
    }
    const diag = m[i][i];
    det = det.mul(diag);
    for (let r = i + 1; r < n; r++) {
      const factor = m[r][i].div(diag);
      for (let c = i; c < n; c++) {
        m[r][c] = m[r][c].sub(factor.mul(m[i][c]));
      }
    }
  }
  return det;
}

export function computeInverse(input: BigRational[][]): BigRational[][] | null {
  const n = input.length;
  const aug = input.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? BigRational.ONE : BigRational.ZERO)),
  ]);

  const rref = computeRREF(aug);
  // Check left half is identity
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const expected = i === j ? BigRational.ONE : BigRational.ZERO;
      if (!rref[i][j].sub(expected).isZero()) return null;
    }
  }
  return rref.map((row) => row.slice(n));
}

function computeEigenvalues(raw: number[][]): string[] {
  const n = raw.length;
  if (n === 1) return [Number(raw[0][0].toPrecision(8)).toString()];
  if (n === 2) {
    const tr = raw[0][0] + raw[1][1];
    const det = raw[0][0] * raw[1][1] - raw[0][1] * raw[1][0];
    const disc = tr * tr - 4 * det;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      return [
        Number(((tr + s) / 2).toPrecision(8)).toString(),
        Number(((tr - s) / 2).toPrecision(8)).toString(),
      ];
    }
    const re = Number((tr / 2).toPrecision(6));
    const im = Number((Math.sqrt(-disc) / 2).toPrecision(6));
    return [`${re} + ${im}i`, `${re} - ${im}i`];
  }

  // Real symmetric or general QR iteration (Francis-free shifted QR on Hessenberg / direct) for small matrices
  let a = raw.map((r) => [...r]);
  for (let iter = 0; iter < 120; iter++) {
    const { Q, R } = qrDecompose(a);
    a = matMulFloat(R, Q);
  }
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(Number(a[i][i].toPrecision(7)).toString());
  }
  return out;
}

function qrDecompose(A: number[][]): { Q: number[][]; R: number[][] } {
  const n = A.length;
  const Q = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const R = Array.from({ length: n }, () => new Array<number>(n).fill(0));

  for (let j = 0; j < n; j++) {
    const v = A.map((row) => row[j]);
    for (let i = 0; i < j; i++) {
      let dot = 0;
      for (let k = 0; k < n; k++) dot += Q[k][i] * A[k][j];
      R[i][j] = dot;
      for (let k = 0; k < n; k++) v[k] -= dot * Q[k][i];
    }
    let norm = 0;
    for (let k = 0; k < n; k++) norm += v[k] * v[k];
    norm = Math.sqrt(norm);
    R[j][j] = norm;
    if (norm > 1e-14) {
      for (let k = 0; k < n; k++) Q[k][j] = v[k] / norm;
    } else {
      Q[j][j] = 1;
    }
  }
  return { Q, R };
}

function matMulFloat(A: number[][], B: number[][]): number[][] {
  const n = A.length;
  const C = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) {
      for (let j = 0; j < n; j++) {
        C[i][j] += A[i][k] * B[k][j];
      }
    }
  }
  return C;
}
