import { compileFastEvaluator, parseExpression } from '../engines/parser/Parser';
import { computeRREF } from '../engines/symbolic/LinearAlgebra';
import { BigRational } from '../engines/symbolic/Simplify';

/* ---------------- 1. Linear & Nonlinear Systems Solver ---------------- */

export interface LinearSystemSolution {
  status: 'unique' | 'infinite' | 'inconsistent';
  variables: string[];
  values: string[];
  rref: string[][];
}

export function solveLinearSystem(matrix: number[][], rhs: number[], varNames?: string[]): LinearSystemSolution {
  const rows = matrix.length;
  const cols = matrix[0]?.length ?? 0;
  const variables = varNames ?? Array.from({ length: cols }, (_, i) => ['x', 'y', 'z', 'w', 'u', 'v'][i] ?? `x_${i + 1}`);

  const aug: BigRational[][] = matrix.map((row, i) => [
    ...row.map((v) => BigRational.fromDecimalString(v.toString()) ?? BigRational.ZERO),
    BigRational.fromDecimalString((rhs[i] ?? 0).toString()) ?? BigRational.ZERO,
  ]);

  const rrefMat = computeRREF(aug);
  const rref = rrefMat.map((r) => r.map((c) => c.toString()));

  // Check for [0 ... 0 | nonZero]
  for (let i = 0; i < rows; i++) {
    const allZeroLeft = rrefMat[i].slice(0, cols).every((c) => c.isZero());
    if (allZeroLeft && !rrefMat[i][cols].isZero()) {
      return { status: 'inconsistent', variables, values: [], rref };
    }
  }

  let rank = 0;
  for (let i = 0; i < rows; i++) {
    if (rrefMat[i].slice(0, cols).some((c) => !c.isZero())) rank++;
  }
  if (rank < cols) {
    return { status: 'infinite', variables, values: [], rref };
  }

  const values = Array.from({ length: cols }, (_, i) => rrefMat[i][cols].toString());
  return { status: 'unique', variables, values, rref };
}

export interface NonlinearSystemSolution {
  converged: boolean;
  iterations: number;
  values: Record<string, number>;
  residuals: number[];
}

export function solveNonlinearSystem(
  equations: string[],
  variables: string[],
  initialGuess: Record<string, number>,
): NonlinearSystemSolution {
  const compiled = equations.map((eq) => {
    const ast = parseExpression(eq);
    return compileFastEvaluator(ast, 'rad');
  });

  const n = variables.length;
  const x = variables.map((v) => initialGuess[v] ?? 1);
  const evalF = (vec: number[]): number[] => {
    const env: Record<string, number> = {};
    variables.forEach((v, i) => (env[v] = vec[i]));
    return compiled.map((fn) => fn(env));
  };

  let iter = 0;
  for (; iter < 60; iter++) {
    const fx = evalF(x);
    const maxRes = Math.max(...fx.map((v) => Math.abs(v)));
    if (maxRes < 1e-11) {
      const values: Record<string, number> = {};
      variables.forEach((v, i) => (values[v] = Number(x[i].toPrecision(12))));
      return { converged: true, iterations: iter, values, residuals: fx };
    }

    // Numerical Jacobian
    const J: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const h = 1e-6;
    for (let j = 0; j < n; j++) {
      const xPlus = [...x];
      xPlus[j] += h;
      const fp = evalF(xPlus);
      for (let i = 0; i < n; i++) {
        J[i][j] = (fp[i] - fx[i]) / h;
      }
    }

    const delta = solveFloatLinear(J, fx.map((v) => -v));
    if (!delta) break;
    for (let i = 0; i < n; i++) x[i] += delta[i];
    if (Math.max(...delta.map((d) => Math.abs(d))) < 1e-12) {
      const finalRes = evalF(x);
      const values: Record<string, number> = {};
      variables.forEach((v, i) => (values[v] = Number(x[i].toPrecision(12))));
      return {
        converged: Math.max(...finalRes.map((r) => Math.abs(r))) < 1e-7,
        iterations: iter + 1,
        values,
        residuals: finalRes,
      };
    }
  }

  const finalRes = evalF(x);
  const values: Record<string, number> = {};
  variables.forEach((v, i) => (values[v] = Number(x[i].toPrecision(12))));
  return { converged: false, iterations: iter, values, residuals: finalRes };
}

function solveFloatLinear(A: number[][], b: number[]): number[] | null {
  const n = A.length;
  const m = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(m[r][i]) > Math.abs(m[pivot][i])) pivot = r;
    }
    if (Math.abs(m[pivot][i]) < 1e-14) return null;
    [m[i], m[pivot]] = [m[pivot], m[i]];
    const diag = m[i][i];
    for (let j = i; j <= n; j++) m[i][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r !== i) {
        const f = m[r][i];
        for (let j = i; j <= n; j++) m[r][j] -= f * m[i][j];
      }
    }
  }
  return m.map((r) => r[n]);
}

/* ---------------- 2. Polynomial Root Finder (Aberth-Ehrlich) ---------------- */

export interface PolyRoot {
  re: number;
  im: number;
  isReal: boolean;
  formatted: string;
}

/**
 * Finds all real and complex roots of a polynomial a_n x^n + ... + a_0 = 0
 * (input array ordered highest degree first: [a_n, ..., a_0]).
 */
export function findPolynomialRoots(coeffsHighToLow: number[]): PolyRoot[] {
  const c = [...coeffsHighToLow];
  while (c.length > 1 && Math.abs(c[0]) < 1e-14) c.shift();
  const deg = c.length - 1;
  if (deg <= 0) return [];

  if (deg === 1) {
    const r = -c[1] / c[0];
    return [{ re: r, im: 0, isReal: true, formatted: fmtComplex(r, 0) }];
  }
  if (deg === 2) {
    const [a, b, k] = c;
    const disc = b * b - 4 * a * k;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      const r1 = (-b + s) / (2 * a);
      const r2 = (-b - s) / (2 * a);
      return [
        { re: r1, im: 0, isReal: true, formatted: fmtComplex(r1, 0) },
        { re: r2, im: 0, isReal: true, formatted: fmtComplex(r2, 0) },
      ];
    }
    const re = -b / (2 * a);
    const im = Math.sqrt(-disc) / (2 * a);
    return [
      { re, im, isReal: false, formatted: fmtComplex(re, im) },
      { re, im: -im, isReal: false, formatted: fmtComplex(re, -im) },
    ];
  }

  // Normalize monic
  const lead = c[0];
  const monic = c.map((v) => v / lead);

  // Cauchy bound for root radius
  const radius = 1 + Math.max(...monic.slice(1).map((v) => Math.abs(v)));
  const z = Array.from({ length: deg }, (_, k) => {
    const angle = (2 * Math.PI * k) / deg + 0.13;
    return { re: radius * 0.6 * Math.cos(angle), im: radius * 0.6 * Math.sin(angle) };
  });

  // Aberth-Ehrlich iteration
  for (let iter = 0; iter < 150; iter++) {
    let maxStep = 0;
    for (let i = 0; i < deg; i++) {
      // Evaluate P(z_i) and P'(z_i) via Horner
      let pRe = monic[0];
      let pIm = 0;
      let dpRe = 0;
      let dpIm = 0;
      for (let j = 1; j <= deg; j++) {
        const nextDpRe = dpRe * z[i].re - dpIm * z[i].im + pRe;
        const nextDpIm = dpRe * z[i].im + dpIm * z[i].re + pIm;
        dpRe = nextDpRe;
        dpIm = nextDpIm;

        const nextPRe = pRe * z[i].re - pIm * z[i].im + monic[j];
        const nextPIm = pRe * z[i].im + pIm * z[i].re;
        pRe = nextPRe;
        pIm = nextPIm;
      }

      const dpMag = dpRe * dpRe + dpIm * dpIm;
      if (dpMag < 1e-24) continue;
      // w = P(z_i) / P'(z_i)
      const wRe = (pRe * dpRe + pIm * dpIm) / dpMag;
      const wIm = (pIm * dpRe - pRe * dpIm) / dpMag;

      let sumRe = 0;
      let sumIm = 0;
      for (let j = 0; j < deg; j++) {
        if (i === j) continue;
        const dx = z[i].re - z[j].re;
        const dy = z[i].im - z[j].im;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1e-24) {
          sumRe += dx / d2;
          sumIm -= dy / d2;
        }
      }

      // delta = w / (1 - w * sum)
      const denRe = 1 - (wRe * sumRe - wIm * sumIm);
      const denIm = -(wRe * sumIm + wIm * sumRe);
      const denMag = denRe * denRe + denIm * denIm;
      if (denMag < 1e-24) continue;
      const dRe = (wRe * denRe + wIm * denIm) / denMag;
      const dIm = (wIm * denRe - wRe * denIm) / denMag;

      z[i].re -= dRe;
      z[i].im -= dIm;
      maxStep = Math.max(maxStep, Math.hypot(dRe, dIm));
    }
    if (maxStep < 1e-13) break;
  }

  return z
    .map((r) => {
      const imClean = Math.abs(r.im) < 1e-8 ? 0 : r.im;
      const reClean = Math.abs(r.re) < 1e-12 ? 0 : r.re;
      return {
        re: reClean,
        im: imClean,
        isReal: imClean === 0,
        formatted: fmtComplex(reClean, imClean),
      };
    })
    .sort((a, b) => (a.isReal === b.isReal ? a.re - b.re : a.isReal ? -1 : 1));
}

function fmtComplex(re: number, im: number): string {
  const r = Math.abs(re) < 1e-10 ? 0 : Number(re.toPrecision(10));
  const i = Math.abs(im) < 1e-8 ? 0 : Number(im.toPrecision(10));
  if (i === 0) return `${r}`;
  if (r === 0) return `${i}i`;
  return `${r} ${i > 0 ? '+' : '-'} ${Math.abs(i)}i`;
}

/* ---------------- 3. Triangle & Trigonometry Solver ---------------- */

export interface TriangleSolution {
  a: number;
  b: number;
  c: number;
  A: number; // degrees
  B: number;
  C: number;
  area: number;
  perimeter: number;
  inradius: number;
  circumradius: number;
  classification: string;
}

export function solveTriangle(input: {
  a?: number;
  b?: number;
  c?: number;
  A?: number;
  B?: number;
  C?: number;
}): TriangleSolution[] {
  const { a, b, c, A, B, C } = input;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;

  const solutions: Array<{ a: number; b: number; c: number; A: number; B: number; C: number }> = [];

  if (a && b && c) {
    // SSS
    if (a + b <= c || a + c <= b || b + c <= a) throw new Error('Triangle inequality violated');
    const angA = toDeg(Math.acos(clamp1((b * b + c * c - a * a) / (2 * b * c))));
    const angB = toDeg(Math.acos(clamp1((a * a + c * c - b * b) / (2 * a * c))));
    const angC = 180 - angA - angB;
    solutions.push({ a, b, c, A: angA, B: angB, C: angC });
  } else if (a && b && C) {
    // SAS (C between a and b)
    const sideC = Math.sqrt(a * a + b * b - 2 * a * b * Math.cos(toRad(C)));
    const angA = toDeg(Math.acos(clamp1((b * b + sideC * sideC - a * a) / (2 * b * sideC))));
    solutions.push({ a, b, c: sideC, A: angA, B: 180 - angA - C, C });
  } else if (b && c && A) {
    const sideA = Math.sqrt(b * b + c * c - 2 * b * c * Math.cos(toRad(A)));
    const angB = toDeg(Math.acos(clamp1((sideA * sideA + c * c - b * b) / (2 * sideA * c))));
    solutions.push({ a: sideA, b, c, A, B: angB, C: 180 - A - angB });
  } else if (a && c && B) {
    const sideB = Math.sqrt(a * a + c * c - 2 * a * c * Math.cos(toRad(B)));
    const angA = toDeg(Math.acos(clamp1((sideB * sideB + c * c - a * a) / (2 * sideB * c))));
    solutions.push({ a, b: sideB, c, A: angA, B, C: 180 - angA - B });
  } else if ((A && B) || (B && C) || (A && C)) {
    // ASA or AAS
    const angA = A ?? 180 - (B! + C!);
    const angB = B ?? 180 - (A! + C!);
    const angC = C ?? 180 - (A! + B!);
    if (angA <= 0 || angB <= 0 || angC <= 0) throw new Error('Triangle angles must sum to less than 180°');
    const ratio = a ? a / Math.sin(toRad(angA)) : b ? b / Math.sin(toRad(angB)) : c! / Math.sin(toRad(angC));
    solutions.push({
      a: ratio * Math.sin(toRad(angA)),
      b: ratio * Math.sin(toRad(angB)),
      c: ratio * Math.sin(toRad(angC)),
      A: angA,
      B: angB,
      C: angC,
    });
  } else if (a && b && A) {
    // SSA ambiguous case
    const sinB = (b * Math.sin(toRad(A))) / a;
    if (sinB > 1 + 1e-9) throw new Error('No triangle exists for given SSA dimensions');
    const B1 = toDeg(Math.asin(clamp1(sinB)));
    if (A + B1 < 180) {
      const C1 = 180 - A - B1;
      const c1 = (a * Math.sin(toRad(C1))) / Math.sin(toRad(A));
      solutions.push({ a, b, c: c1, A, B: B1, C: C1 });
    }
    const B2 = 180 - B1;
    if (Math.abs(B2 - B1) > 1e-6 && A + B2 < 180) {
      const C2 = 180 - A - B2;
      const c2 = (a * Math.sin(toRad(C2))) / Math.sin(toRad(A));
      solutions.push({ a, b, c: c2, A, B: B2, C: C2 });
    }
  } else {
    throw new Error('Provide 3 valid parameters (e.g. a,b,c or a,b,C or A,B,a)');
  }

  return solutions.map((t) => {
    const s = (t.a + t.b + t.c) / 2;
    const area = Math.sqrt(Math.max(0, s * (s - t.a) * (s - t.b) * (s - t.c)));
    const perimeter = t.a + t.b + t.c;
    const inradius = area / s;
    const circumradius = (t.a * t.b * t.c) / (4 * area);
    const maxAngle = Math.max(t.A, t.B, t.C);
    const angType = Math.abs(maxAngle - 90) < 1e-4 ? 'Right' : maxAngle > 90 ? 'Obtuse' : 'Acute';
    const sideType =
      Math.abs(t.a - t.b) < 1e-4 && Math.abs(t.b - t.c) < 1e-4
        ? 'Equilateral'
        : Math.abs(t.a - t.b) < 1e-4 || Math.abs(t.b - t.c) < 1e-4 || Math.abs(t.a - t.c) < 1e-4
          ? 'Isosceles'
          : 'Scalene';
    return {
      ...t,
      area,
      perimeter,
      inradius,
      circumradius,
      classification: `${angType} ${sideType}`,
    };
  });
}

function clamp1(x: number): number {
  return Math.max(-1, Math.min(1, x));
}

/* ---------------- 4. Unit Converter ---------------- */

export interface UnitCategory {
  id: string;
  label: string;
  units: Array<{ id: string; label: string; toBase: (v: number) => number; fromBase: (v: number) => number }>;
}

const lin = (factor: number) => ({
  toBase: (v: number) => v * factor,
  fromBase: (v: number) => v / factor,
});

export const UNIT_CATEGORIES: UnitCategory[] = [
  {
    id: 'length',
    label: 'Length',
    units: [
      { id: 'm', label: 'Meters (m)', ...lin(1) },
      { id: 'km', label: 'Kilometers (km)', ...lin(1000) },
      { id: 'cm', label: 'Centimeters (cm)', ...lin(0.01) },
      { id: 'mm', label: 'Millimeters (mm)', ...lin(0.001) },
      { id: 'um', label: 'Micrometers (µm)', ...lin(1e-6) },
      { id: 'nm', label: 'Nanometers (nm)', ...lin(1e-9) },
      { id: 'mi', label: 'Miles (mi)', ...lin(1609.344) },
      { id: 'ft', label: 'Feet (ft)', ...lin(0.3048) },
      { id: 'in', label: 'Inches (in)', ...lin(0.0254) },
      { id: 'au', label: 'Astronomical Units (AU)', ...lin(1.495978707e11) },
      { id: 'ly', label: 'Light Years (ly)', ...lin(9.4607304725808e15) },
    ],
  },
  {
    id: 'mass',
    label: 'Mass',
    units: [
      { id: 'kg', label: 'Kilograms (kg)', ...lin(1) },
      { id: 'g', label: 'Grams (g)', ...lin(0.001) },
      { id: 'mg', label: 'Milligrams (mg)', ...lin(1e-6) },
      { id: 'lb', label: 'Pounds (lb)', ...lin(0.45359237) },
      { id: 'oz', label: 'Ounces (oz)', ...lin(0.028349523125) },
      { id: 'u', label: 'Atomic Mass Units (u)', ...lin(1.66053906892e-27) },
    ],
  },
  {
    id: 'temperature',
    label: 'Temperature',
    units: [
      { id: 'K', label: 'Kelvin (K)', toBase: (v) => v, fromBase: (v) => v },
      { id: 'C', label: 'Celsius (°C)', toBase: (v) => v + 273.15, fromBase: (v) => v - 273.15 },
      { id: 'F', label: 'Fahrenheit (°F)', toBase: (v) => (v - 32) * (5 / 9) + 273.15, fromBase: (v) => (v - 273.15) * (9 / 5) + 32 },
    ],
  },
  {
    id: 'energy',
    label: 'Energy',
    units: [
      { id: 'J', label: 'Joules (J)', ...lin(1) },
      { id: 'kJ', label: 'Kilojoules (kJ)', ...lin(1000) },
      { id: 'cal', label: 'Calories (cal)', ...lin(4.184) },
      { id: 'kcal', label: 'Kilocalories (kcal)', ...lin(4184) },
      { id: 'kWh', label: 'Kilowatt-hours (kWh)', ...lin(3.6e6) },
      { id: 'eV', label: 'Electronvolts (eV)', ...lin(1.602176634e-19) },
    ],
  },
  {
    id: 'pressure',
    label: 'Pressure',
    units: [
      { id: 'Pa', label: 'Pascals (Pa)', ...lin(1) },
      { id: 'kPa', label: 'Kilopascals (kPa)', ...lin(1000) },
      { id: 'bar', label: 'Bar (bar)', ...lin(1e5) },
      { id: 'atm', label: 'Atmospheres (atm)', ...lin(101325) },
      { id: 'psi', label: 'PSI (lbf/in²)', ...lin(6894.757293168) },
      { id: 'mmHg', label: 'Torr / mmHg', ...lin(133.322368421) },
    ],
  },
  {
    id: 'angle',
    label: 'Angle',
    units: [
      { id: 'rad', label: 'Radians (rad)', ...lin(1) },
      { id: 'deg', label: 'Degrees (°)', ...lin(Math.PI / 180) },
      { id: 'grad', label: 'Gradians (gon)', ...lin(Math.PI / 200) },
      { id: 'arcmin', label: 'Arcminutes (′)', ...lin(Math.PI / 10800) },
      { id: 'arcsec', label: 'Arcseconds (″)', ...lin(Math.PI / 648000) },
      { id: 'rev', label: 'Revolutions (rev)', ...lin(Math.PI * 2) },
    ],
  },
];

export function convertUnit(categoryId: string, fromId: string, toId: string, value: number): number {
  const cat = UNIT_CATEGORIES.find((c) => c.id === categoryId);
  if (!cat) throw new Error('Unknown unit category');
  const from = cat.units.find((u) => u.id === fromId);
  const to = cat.units.find((u) => u.id === toId);
  if (!from || !to) throw new Error('Unknown unit');
  return to.fromBase(from.toBase(value));
}

/* ---------------- 5. Statistics & Regression Suite ---------------- */

export interface StatsSummary {
  count: number;
  sum: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  q1: number;
  q3: number;
  iqr: number;
  varianceSample: number;
  stdDevSample: number;
  stdDevPop: number;
}

export function computeDescriptiveStats(data: number[]): StatsSummary {
  if (data.length === 0) throw new Error('Dataset cannot be empty');
  const sorted = [...data].sort((a, b) => a - b);
  const n = sorted.length;
  const sum = sorted.reduce((a, b) => a + b, 0);
  const mean = sum / n;

  const median = percentile(sorted, 0.5);
  const q1 = percentile(sorted, 0.25);
  const q3 = percentile(sorted, 0.75);
  const sqDiff = sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0);
  const varianceSample = n > 1 ? sqDiff / (n - 1) : 0;

  return {
    count: n,
    sum,
    mean,
    median,
    min: sorted[0],
    max: sorted[n - 1],
    q1,
    q3,
    iqr: q3 - q1,
    varianceSample,
    stdDevSample: Math.sqrt(varianceSample),
    stdDevPop: Math.sqrt(sqDiff / n),
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 1) return sorted[0];
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export interface RegressionResult {
  model: 'linear' | 'quadratic' | 'exponential' | 'logarithmic' | 'power';
  equation: string;
  latex: string;
  rSquared: number;
  rmse: number;
  predict: (x: number) => number;
}

export function computeRegression(
  points: Array<{ x: number; y: number }>,
  model: RegressionResult['model'],
): RegressionResult {
  if (points.length < 2) throw new Error('At least 2 (x, y) data points are required');

  const computeMetrics = (predict: (x: number) => number) => {
    const meanY = points.reduce((s, p) => s + p.y, 0) / points.length;
    let ssTot = 0;
    let ssRes = 0;
    for (const p of points) {
      const yHat = predict(p.x);
      ssTot += (p.y - meanY) ** 2;
      ssRes += (p.y - yHat) ** 2;
    }
    const rSquared = ssTot < 1e-14 ? 1 : Math.max(0, 1 - ssRes / ssTot);
    const rmse = Math.sqrt(ssRes / points.length);
    return { rSquared, rmse };
  };

  if (model === 'linear') {
    const { m, b } = fitLinear(points);
    const predict = (x: number) => m * x + b;
    const { rSquared, rmse } = computeMetrics(predict);
    const bStr = b >= 0 ? `+ ${b.toPrecision(6)}` : `- ${Math.abs(b).toPrecision(6)}`;
    return {
      model,
      equation: `${m.toPrecision(6)}*x ${bStr}`,
      latex: `y = ${m.toPrecision(6)}x ${bStr}`,
      rSquared,
      rmse,
      predict,
    };
  }

  if (model === 'quadratic') {
    if (points.length < 3) throw new Error('Quadratic regression requires at least 3 points');
    // Normal equations for a*x^2 + b*x + c
    let s0 = points.length;
    let s1 = 0, s2 = 0, s3 = 0, s4 = 0, sy = 0, sxy = 0, sx2y = 0;
    for (const { x, y } of points) {
      const x2 = x * x;
      s1 += x;
      s2 += x2;
      s3 += x2 * x;
      s4 += x2 * x2;
      sy += y;
      sxy += x * y;
      sx2y += x2 * y;
    }
    const sol = solveFloatLinear(
      [
        [s4, s3, s2],
        [s3, s2, s1],
        [s2, s1, s0],
      ],
      [sx2y, sxy, sy],
    );
    if (!sol) throw new Error('Singular design matrix for quadratic regression');
    const [a, b, c] = sol;
    const predict = (x: number) => a * x * x + b * x + c;
    const { rSquared, rmse } = computeMetrics(predict);
    return {
      model,
      equation: `${a.toPrecision(5)}*x^2 + ${b.toPrecision(5)}*x + ${c.toPrecision(5)}`,
      latex: `y = ${a.toPrecision(5)}x^2 ${b >= 0 ? '+' : '-'} ${Math.abs(b).toPrecision(5)}x ${c >= 0 ? '+' : '-'} ${Math.abs(c).toPrecision(5)}`,
      rSquared,
      rmse,
      predict,
    };
  }

  if (model === 'exponential') {
    const pos = points.filter((p) => p.y > 0);
    if (pos.length < 2) throw new Error('Exponential regression requires y > 0');
    const { m: b, b: lnA } = fitLinear(pos.map((p) => ({ x: p.x, y: Math.log(p.y) })));
    const a = Math.exp(lnA);
    const predict = (x: number) => a * Math.exp(b * x);
    const { rSquared, rmse } = computeMetrics(predict);
    return {
      model,
      equation: `${a.toPrecision(6)}*exp(${b.toPrecision(6)}*x)`,
      latex: `y = ${a.toPrecision(6)} e^{${b.toPrecision(6)}x}`,
      rSquared,
      rmse,
      predict,
    };
  }

  if (model === 'logarithmic') {
    const pos = points.filter((p) => p.x > 0);
    if (pos.length < 2) throw new Error('Logarithmic regression requires x > 0');
    const { m: b, b: a } = fitLinear(pos.map((p) => ({ x: Math.log(p.x), y: p.y })));
    const predict = (x: number) => a + b * Math.log(x);
    const { rSquared, rmse } = computeMetrics(predict);
    return {
      model,
      equation: `${a.toPrecision(6)} + ${b.toPrecision(6)}*ln(x)`,
      latex: `y = ${a.toPrecision(6)} ${b >= 0 ? '+' : '-'} ${Math.abs(b).toPrecision(6)}\\ln(x)`,
      rSquared,
      rmse,
      predict,
    };
  }

  // Power: y = a * x^b
  const pos = points.filter((p) => p.x > 0 && p.y > 0);
  if (pos.length < 2) throw new Error('Power regression requires x > 0 and y > 0');
  const { m: b, b: lnA } = fitLinear(pos.map((p) => ({ x: Math.log(p.x), y: Math.log(p.y) })));
  const a = Math.exp(lnA);
  const predict = (x: number) => a * Math.pow(x, b);
  const { rSquared, rmse } = computeMetrics(predict);
  return {
    model,
    equation: `${a.toPrecision(6)}*x^(${b.toPrecision(6)})`,
    latex: `y = ${a.toPrecision(6)}x^{${b.toPrecision(6)}}`,
    rSquared,
    rmse,
    predict,
  };
}

function fitLinear(pts: Array<{ x: number; y: number }>): { m: number; b: number } {
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of pts) {
    num += (p.x - mx) * (p.y - my);
    den += (p.x - mx) ** 2;
  }
  const m = den === 0 ? 0 : num / den;
  return { m, b: my - m * mx };
}
