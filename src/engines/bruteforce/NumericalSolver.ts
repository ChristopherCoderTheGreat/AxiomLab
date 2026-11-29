import { AngleMode, BruteForceResult, BruteForceRoot, ComplexRoot, MathNode } from '../../types/math';
import { BigDec } from '../bigdec/BigDec';
import { evaluateAstBigDec } from '../bigdec/BigDecEvaluator';
import { compileFastEvaluator } from '../parser/Parser';
import { differentiateAst } from '../symbolic/Calculus';

export interface BruteForceOptions {
  min: number;
  max: number;
  samples?: number;
  precisionDigits?: number;
  angleMode?: AngleMode;
  variable?: string;
  timeoutMs?: number;
  shouldCancel?: () => boolean;
  onProgress?: (progress: number, stage: string) => void;
}

/**
 * Adaptive Multi-Resolution Brute-Force & High-Precision Numerical Solver.
 * Stage 1: Adaptive Float64 interval grid scan + discontinuity filter + Brent's method.
 * Stage 2: Local extrema (sign changes of f'(x)) & inflection points (sign changes of f''(x)).
 * Stage 3: Complex root probing (Muller's method seeded on concentric circles).
 * Stage 4: Newton-Halley polishing in 1,000-digit BigDec arithmetic.
 */
export function solveBruteForce(
  node: MathNode,
  opts: BruteForceOptions,
): BruteForceResult {
  const startTime = performance.now();
  const variable = opts.variable ?? 'x';
  const angleMode = opts.angleMode ?? 'rad';
  const precisionDigits = Math.max(15, Math.min(1000, opts.precisionDigits ?? 50));
  const min = Math.min(opts.min, opts.max);
  const max = Math.max(opts.min, opts.max);
  const samples = Math.max(200, Math.min(20000, opts.samples ?? 2400));
  const timeoutMs = opts.timeoutMs ?? 8000;

  // Normalize equation lhs = rhs -> lhs - rhs
  const targetAst: MathNode =
    node.type === 'binary' && node.op === '='
      ? { type: 'binary', op: '-', left: node.left, right: node.right }
      : node;

  const f = compileFastEvaluator(targetAst, angleMode);
  const evalX = (x: number): number => {
    try {
      return f({ [variable]: x });
    } catch {
      return NaN;
    }
  };

  let dfAst: MathNode | null = null;
  let d2fAst: MathNode | null = null;
  try {
    dfAst = differentiateAst(targetAst, variable);
    d2fAst = differentiateAst(dfAst, variable);
  } catch {
    dfAst = null;
    d2fAst = null;
  }

  const df = dfAst ? compileFastEvaluator(dfAst, angleMode) : null;
  const d2f = d2fAst ? compileFastEvaluator(d2fAst, angleMode) : null;

  const evalDf = (x: number): number => {
    if (df) {
      try {
        const v = df({ [variable]: x });
        if (Number.isFinite(v)) return v;
      } catch {
        // Fallback to central difference
      }
    }
    const h = 1e-6 * Math.max(1, Math.abs(x));
    return (evalX(x + h) - evalX(x - h)) / (2 * h);
  };

  const evalD2f = (x: number): number => {
    if (d2f) {
      try {
        const v = d2f({ [variable]: x });
        if (Number.isFinite(v)) return v;
      } catch {
        // Fallback
      }
    }
    const h = 1e-5 * Math.max(1, Math.abs(x));
    return (evalX(x + h) - 2 * evalX(x) + evalX(x - h)) / (h * h);
  };

  const checkCancelled = (): boolean => {
    if (opts.shouldCancel?.()) return true;
    if (performance.now() - startTime > timeoutMs) return true;
    return false;
  };

  opts.onProgress?.(0.1, 'Scanning adaptive interval grid');

  const step = (max - min) / samples;
  const rawRoots: number[] = [];
  const rawExtrema: Array<{ x: number; kind: 'extrema_min' | 'extrema_max' }> = [];
  const rawInflections: number[] = [];

  let prevX = min;
  let prevY = evalX(prevX);
  let prevDy = evalDf(prevX);
  let prevD2y = evalD2f(prevX);

  for (let i = 1; i <= samples; i++) {
    if (i % 400 === 0) {
      if (checkCancelled()) {
        return {
          roots: [],
          complexRoots: [],
          extrema: [],
          inflections: [],
          scannedIntervals: i,
          elapsedMs: performance.now() - startTime,
          cancelled: true,
        };
      }
      opts.onProgress?.(0.1 + 0.45 * (i / samples), 'Sweeping intervals & derivatives');
    }

    const x = min + i * step;
    const y = evalX(x);
    const dy = evalDf(x);
    const d2y = evalD2f(x);

    // Root check: exact zero, sign change without pole jump, or near-zero local minimum (even-multiplicity root)
    if (Number.isFinite(y) && Math.abs(y) < 1e-12) {
      rawRoots.push(x);
    } else if (Number.isFinite(prevY) && Number.isFinite(y) && prevY * y < 0) {
      // Guard against vertical asymptote pole (e.g. tan(x), 1/x)
      const slopeJump = Math.abs(y - prevY) / step;
      if (slopeJump < 1e7) {
        const root = brentRoot(evalX, prevX, x, 1e-14, 80);
        if (root !== null && Math.abs(evalX(root)) < 1e-5) {
          rawRoots.push(root);
        }
      }
    } else if (
      Number.isFinite(prevDy) &&
      Number.isFinite(dy) &&
      prevDy * dy < 0 &&
      Number.isFinite(y) &&
      Math.abs(y) < 0.05
    ) {
      // Tangent root (even multiplicity) candidate via derivative sign flip
      const cand = brentRoot(evalDf, prevX, x, 1e-12, 60);
      if (cand !== null && Math.abs(evalX(cand)) < 1e-6) {
        rawRoots.push(cand);
      }
    }

    // Extrema check: sign change in f'(x)
    if (Number.isFinite(prevDy) && Number.isFinite(dy) && prevDy * dy < 0) {
      if (Math.abs(dy - prevDy) / step < 1e7) {
        const ex = brentRoot(evalDf, prevX, x, 1e-12, 60);
        if (ex !== null && Math.abs(evalDf(ex)) < 1e-4) {
          const second = evalD2f(ex);
          if (Number.isFinite(second) && Math.abs(second) > 1e-8) {
            rawExtrema.push({ x: ex, kind: second > 0 ? 'extrema_min' : 'extrema_max' });
          }
        }
      }
    }

    // Inflection check: sign change in f''(x)
    if (Number.isFinite(prevD2y) && Number.isFinite(d2y) && prevD2y * d2y < 0) {
      if (Math.abs(d2y - prevD2y) / step < 1e7) {
        const inf = brentRoot(evalD2f, prevX, x, 1e-11, 50);
        if (inf !== null && Math.abs(evalD2f(inf)) < 1e-3) {
          rawInflections.push(inf);
        }
      }
    }

    prevX = x;
    prevY = y;
    prevDy = dy;
    prevD2y = d2y;
  }

  // Deduplicate roots & polish to requested BigDec precision (up to 1,000 digits!)
  const dedupedRoots = deduplicateNumbers(rawRoots, Math.max(1e-7, step * 0.1));
  opts.onProgress?.(0.65, `Polishing ${dedupedRoots.length} root(s) to ${precisionDigits} digits`);

  const polishedRoots: BruteForceRoot[] = [];
  const workDigits = Math.min(1050, Math.max(60, precisionDigits + 40));

  for (const r of dedupedRoots.slice(0, 40)) {
    if (checkCancelled()) break;
    const polished = polishRootBigDec(targetAst, dfAst, d2fAst, variable, r, precisionDigits, workDigits, angleMode);
    polishedRoots.push(polished);
  }

  const dedupedExtrema = deduplicateTagged(rawExtrema, Math.max(1e-6, step * 0.1));
  const extrema: BruteForceRoot[] = dedupedExtrema.slice(0, 30).map((e) => ({
    x: Number(e.x.toPrecision(12)).toString(),
    xNumeric: e.x,
    y: evalX(e.x),
    residual: Math.abs(evalDf(e.x)).toExponential(2),
    multiplicityHint: 1,
    kind: e.kind,
  }));

  const dedupedInflections = deduplicateNumbers(rawInflections, Math.max(1e-6, step * 0.1));
  const inflections: BruteForceRoot[] = dedupedInflections.slice(0, 30).map((ix) => ({
    x: Number(ix.toPrecision(12)).toString(),
    xNumeric: ix,
    y: evalX(ix),
    residual: Math.abs(evalD2f(ix)).toExponential(2),
    multiplicityHint: 1,
    kind: 'inflection',
  }));

  // Complex root scan via Muller's method (useful for polynomials / analytic equations)
  opts.onProgress?.(0.88, 'Probing complex plane via Muller’s method');
  const complexRoots = findComplexRoots(targetAst, variable, angleMode, polishedRoots.map((r) => r.xNumeric));

  opts.onProgress?.(1, 'Completed');
  return {
    roots: polishedRoots,
    complexRoots,
    extrema,
    inflections,
    scannedIntervals: samples,
    elapsedMs: performance.now() - startTime,
    cancelled: false,
  };
}

/**
 * Brent's root-finding method combining bisection, secant, and inverse quadratic interpolation.
 */
export function brentRoot(
  fn: (x: number) => number,
  aInit: number,
  bInit: number,
  tol = 1e-14,
  maxIter = 80,
): number | null {
  let a = aInit;
  let b = bInit;
  let fa = fn(a);
  let fb = fn(b);
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) return null;
  if (fa === 0) return a;
  if (fb === 0) return b;
  if (fa * fb > 0) return null;

  if (Math.abs(fa) < Math.abs(fb)) {
    [a, b] = [b, a];
    [fa, fb] = [fb, fa];
  }

  let c = a;
  let fc = fa;
  let mflag = true;
  let d = 0;

  for (let iter = 0; iter < maxIter; iter++) {
    if (Math.abs(fb) < tol || Math.abs(b - a) < tol) return b;

    let s: number;
    if (fa !== fc && fb !== fc) {
      s =
        (a * fb * fc) / ((fa - fb) * (fa - fc)) +
        (b * fa * fc) / ((fb - fa) * (fb - fc)) +
        (c * fa * fb) / ((fc - fa) * (fc - fb));
    } else {
      s = b - (fb * (b - a)) / (fb - fa);
    }

    const cond1 = s < (3 * a + b) / 4 || s > b;
    const cond2 = mflag && Math.abs(s - b) >= Math.abs(b - c) / 2;
    const cond3 = !mflag && Math.abs(s - b) >= Math.abs(c - d) / 2;
    const cond4 = mflag && Math.abs(b - c) < tol;
    const cond5 = !mflag && Math.abs(c - d) < tol;

    if ((b > a ? cond1 : s > (3 * a + b) / 4 || s < b) || cond2 || cond3 || cond4 || cond5) {
      s = (a + b) / 2;
      mflag = true;
    } else {
      mflag = false;
    }

    const fs = fn(s);
    if (!Number.isFinite(fs)) return b;
    d = c;
    c = b;
    fc = fb;

    if (fa * fs < 0) {
      b = s;
      fb = fs;
    } else {
      a = s;
      fa = fs;
    }

    if (Math.abs(fa) < Math.abs(fb)) {
      [a, b] = [b, a];
      [fa, fb] = [fb, fa];
    }
  }
  return b;
}

/**
 * Newton-Halley root polishing in arbitrary-precision BigDec up to 1,000 digits.
 */
function polishRootBigDec(
  fAst: MathNode,
  dfAst: MathNode | null,
  d2fAst: MathNode | null,
  variable: string,
  seed: number,
  displayDigits: number,
  workDigits: number,
  angleMode: AngleMode,
): BruteForceRoot {
  // Snap ultra-close zero to exact 0
  const cleanSeed = Math.abs(seed) < 1e-13 ? 0 : seed;
  let x = BigDec.fromNumber(cleanSeed);
  let lastResidual = BigDec.ZERO;

  if (dfAst) {
    // Adaptive precision doubling from 30 digits -> workDigits (quadratic/cubic convergence)
    let curPrec = 32;
    for (let step = 0; step < 12; step++) {
      const p = Math.min(workDigits, curPrec);
      try {
        const fx = evaluateAstBigDec(fAst, { [variable]: x }, p, angleMode);
        lastResidual = fx;
        if (fx.isZero() || fx.abs().orderOfMagnitude() < -(p - 8)) {
          if (p >= workDigits) break;
          curPrec *= 2;
          continue;
        }
        const dfx = evaluateAstBigDec(dfAst, { [variable]: x }, p, angleMode);
        if (dfx.isZero()) break;

        let delta: BigDec;
        if (d2fAst) {
          const d2fx = evaluateAstBigDec(d2fAst, { [variable]: x }, p, angleMode);
          // Halley's method: 2 f f' / (2 (f')^2 - f f'')
          const num = BigDec.TWO.mul(fx, p).mul(dfx, p);
          const den = BigDec.TWO.mul(dfx, p).mul(dfx, p).sub(fx.mul(d2fx, p), p);
          delta = den.isZero() ? fx.div(dfx, p) : num.div(den, p);
        } else {
          delta = fx.div(dfx, p);
        }

        // Guard against wild jump
        if (delta.abs().gt(BigDec.ONE)) break;
        x = x.sub(delta, p);
        if (delta.abs().orderOfMagnitude() < -(workDigits - 10) && p >= workDigits) break;
      } catch {
        break;
      }
      if (p < workDigits) curPrec = Math.min(workDigits, curPrec * 2);
    }
  }

  try {
    lastResidual = evaluateAstBigDec(fAst, { [variable]: x }, Math.min(workDigits, 80), angleMode);
  } catch {
    // Keep last residual
  }

  const formatted = x.abs().orderOfMagnitude() < -(displayDigits - 4) ? '0' : x.format(displayDigits).formatted;
  return {
    x: formatted,
    xNumeric: x.toNumber(),
    residual: lastResidual.abs().format(6).formatted,
    multiplicityHint: 1,
    kind: 'root',
  };
}

function findComplexRoots(
  ast: MathNode,
  variable: string,
  angleMode: AngleMode,
  knownRealRoots: number[],
): ComplexRoot[] {
  // Complex evaluator over (re, im) for arithmetic, powers, trig, exp
  const evalComplex = compileComplexEvaluator(ast, angleMode, variable);
  if (!evalComplex) return [];

  const found: ComplexRoot[] = [];
  const seeds: Array<[number, number]> = [
    [0.5, 1.1],
    [-0.5, 1.1],
    [1.7, 2.3],
    [-1.7, 2.3],
    [3.2, 0.9],
    [-3.2, 0.9],
    [0.1, 4.5],
  ];

  for (const [sr, si] of seeds) {
    // Muller's method in complex plane
    let z0 = { re: sr - 0.1, im: si - 0.1 };
    let z1 = { re: sr + 0.1, im: si + 0.05 };
    let z2 = { re: sr, im: si };

    let converged = false;
    for (let iter = 0; iter < 50; iter++) {
      const f0 = evalComplex(z0);
      const f1 = evalComplex(z1);
      const f2 = evalComplex(z2);
      if (!isFiniteC(f0) || !isFiniteC(f1) || !isFiniteC(f2)) break;
      if (cAbs(f2) < 1e-11) {
        converged = true;
        break;
      }

      const h1 = cSub(z1, z0);
      const h2 = cSub(z2, z1);
      if (cAbs(h1) < 1e-14 || cAbs(h2) < 1e-14) break;
      const d1 = cDiv(cSub(f1, f0), h1);
      const d2 = cDiv(cSub(f2, f1), h2);
      const hSum = cAdd(h2, h1);
      const a = cDiv(cSub(d2, d1), hSum);
      const b = cAdd(cMul(a, h2), d2);
      const c = f2;

      const disc = cSqrt(cSub(cMul(b, b), cScale(cMul(a, c), 4)));
      const den1 = cAdd(b, disc);
      const den2 = cSub(b, disc);
      const den = cAbs(den1) > cAbs(den2) ? den1 : den2;
      if (cAbs(den) < 1e-15) break;

      const dz = cDiv(cScale(c, -2), den);
      const z3 = cAdd(z2, dz);
      z0 = z1;
      z1 = z2;
      z2 = z3;
      if (cAbs(dz) < 1e-12 && cAbs(evalComplex(z2)) < 1e-9) {
        converged = true;
        break;
      }
    }

    if (converged && Math.abs(z2.im) > 1e-6) {
      const res = cAbs(evalComplex(z2));
      if (res < 1e-7) {
        const isDup =
          knownRealRoots.some((r) => Math.hypot(r - z2.re, z2.im) < 1e-4) ||
          found.some((f) => Math.hypot(f.re - z2.re, f.im - z2.im) < 1e-4);
        if (!isDup) {
          found.push({
            re: Number(z2.re.toPrecision(10)),
            im: Number(Math.abs(z2.im).toPrecision(10)),
            residual: res,
          });
          found.push({
            re: Number(z2.re.toPrecision(10)),
            im: -Number(Math.abs(z2.im).toPrecision(10)),
            residual: res,
          });
        }
      }
    }
  }

  return found.slice(0, 12);
}

interface CNum {
  re: number;
  im: number;
}

const cAdd = (a: CNum, b: CNum): CNum => ({ re: a.re + b.re, im: a.im + b.im });
const cSub = (a: CNum, b: CNum): CNum => ({ re: a.re - b.re, im: a.im - b.im });
const cScale = (a: CNum, s: number): CNum => ({ re: a.re * s, im: a.im * s });
const cMul = (a: CNum, b: CNum): CNum => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});
const cDiv = (a: CNum, b: CNum): CNum => {
  const d = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
};
const cAbs = (a: CNum): number => Math.hypot(a.re, a.im);
const isFiniteC = (a: CNum): boolean => Number.isFinite(a.re) && Number.isFinite(a.im);
const cSqrt = (a: CNum): CNum => {
  const r = cAbs(a);
  if (r === 0) return { re: 0, im: 0 };
  const re = Math.sqrt((r + a.re) / 2);
  const im = Math.sign(a.im || 1) * Math.sqrt(Math.max(0, (r - a.re) / 2));
  return { re, im };
};
const cExp = (a: CNum): CNum => {
  const e = Math.exp(a.re);
  return { re: e * Math.cos(a.im), im: e * Math.sin(a.im) };
};
const cSin = (a: CNum): CNum => ({
  re: Math.sin(a.re) * Math.cosh(a.im),
  im: Math.cos(a.re) * Math.sinh(a.im),
});
const cCos = (a: CNum): CNum => ({
  re: Math.cos(a.re) * Math.cosh(a.im),
  im: -Math.sin(a.re) * Math.sinh(a.im),
});
const cPowInt = (a: CNum, n: number): CNum => {
  let res: CNum = { re: 1, im: 0 };
  let base = n < 0 ? cDiv(res, a) : a;
  let k = Math.abs(n);
  while (k > 0) {
    if (k & 1) res = cMul(res, base);
    k >>= 1;
    if (k > 0) base = cMul(base, base);
  }
  return res;
};

function compileComplexEvaluator(
  node: MathNode,
  angleMode: AngleMode,
  variable: string,
): ((z: CNum) => CNum) | null {
  const toRad = angleMode === 'deg' ? Math.PI / 180 : angleMode === 'grad' ? Math.PI / 200 : 1;

  function build(n: MathNode): ((z: CNum) => CNum) | null {
    switch (n.type) {
      case 'number': {
        const v = Number(n.value);
        return () => ({ re: v, im: 0 });
      }
      case 'constant': {
        const map: Record<string, number> = { pi: Math.PI, tau: 2 * Math.PI, e: Math.E, phi: (1 + Math.sqrt(5)) / 2 };
        const v = map[n.name] ?? 1;
        return () => ({ re: v, im: 0 });
      }
      case 'imaginary':
        return () => ({ re: 0, im: 1 });
      case 'symbol':
        return n.name === variable ? (z) => z : () => ({ re: NaN, im: NaN });
      case 'unary': {
        const inner = build(n.arg);
        if (!inner) return null;
        return n.op === '-' ? (z) => cScale(inner(z), -1) : inner;
      }
      case 'binary': {
        const l = build(n.left);
        const r = build(n.right);
        if (!l || !r) return null;
        if (n.op === '+') return (z) => cAdd(l(z), r(z));
        if (n.op === '-' || n.op === '=') return (z) => cSub(l(z), r(z));
        if (n.op === '*') return (z) => cMul(l(z), r(z));
        if (n.op === '/') return (z) => cDiv(l(z), r(z));
        if (n.op === '^') {
          if (n.right.type === 'number' && Number.isInteger(Number(n.right.value))) {
            const p = Number(n.right.value);
            return (z) => cPowInt(l(z), p);
          }
          return (z) => {
            const base = l(z);
            const exp = r(z);
            const rMag = cAbs(base);
            if (rMag === 0) return { re: 0, im: 0 };
            const lnZ = { re: Math.log(rMag), im: Math.atan2(base.im, base.re) };
            return cExp(cMul(exp, lnZ));
          };
        }
        return null;
      }
      case 'call': {
        const a0 = n.args[0] ? build(n.args[0]) : null;
        if (!a0) return null;
        if (n.name === 'sin') return (z) => cSin(cScale(a0(z), toRad));
        if (n.name === 'cos') return (z) => cCos(cScale(a0(z), toRad));
        if (n.name === 'exp') return (z) => cExp(a0(z));
        if (n.name === 'sqrt') return (z) => cSqrt(a0(z));
        if (n.name === 'cbrt') {
          return (z) => {
            const base = a0(z);
            const rMag = cAbs(base);
            if (rMag === 0) return { re: 0, im: 0 };
            const ang = Math.atan2(base.im, base.re) / 3;
            const rad = Math.cbrt(rMag);
            return { re: rad * Math.cos(ang), im: rad * Math.sin(ang) };
          };
        }
        if (n.name === 'root' && n.args[1]) {
          const a1 = build(n.args[1]);
          if (!a1) return null;
          return (z) => {
            const base = a0(z);
            const idx = a1(z);
            const rMag = cAbs(base);
            if (rMag === 0) return { re: 0, im: 0 };
            const lnZ = { re: Math.log(rMag), im: Math.atan2(base.im, base.re) };
            return cExp(cDiv(lnZ, idx));
          };
        }
        return null;
      }
    }
  }

  return build(node);
}

function deduplicateNumbers(arr: number[], eps: number): number[] {
  const sorted = [...arr].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    if (out.length === 0 || Math.abs(v - out[out.length - 1]) > eps) {
      out.push(v);
    }
  }
  return out;
}

function deduplicateTagged<T extends { x: number }>(arr: T[], eps: number): T[] {
  const sorted = [...arr].sort((a, b) => a.x - b.x);
  const out: T[] = [];
  for (const v of sorted) {
    if (out.length === 0 || Math.abs(v.x - out[out.length - 1].x) > eps) {
      out.push(v);
    }
  }
  return out;
}
