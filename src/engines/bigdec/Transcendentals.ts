import { BigDec, DEFAULT_WORK_DIGITS, pow10 } from './BigDec';

/**
 * Engine A Transcendental & Special Functions (up to 1,050+ guard digits)
 * Uses Chudnovsky for Pi, binary splitting / argument reduction + Taylor for exp/ln/trig/atan,
 * Newton-Raphson for nthRoot, and Stirling-shifted asymptotics for Gamma.
 */

const PI_CACHE = new Map<number, BigDec>();
const LN2_CACHE = new Map<number, BigDec>();
const LN10_CACHE = new Map<number, BigDec>();
const E_CACHE = new Map<number, BigDec>();
const PHI_CACHE = new Map<number, BigDec>();

/**
 * Computes Pi to `workDigits` decimal digits using the Chudnovsky series:
 * 1 / pi = 12 * sum_{k=0}^N (-1)^k (6k)! (13591409 + 545140134 k) / ((3k)! (k!)^3 640320^(3k + 3/2))
 * Gains ~14.1816 digits per term.
 */
export function getPi(workDigits = DEFAULT_WORK_DIGITS): BigDec {
  const target = Math.max(40, workDigits);
  for (const [k, v] of PI_CACHE.entries()) {
    if (k >= target) return v.roundDigits(target);
  }

  const guard = target + 24;
  const terms = Math.ceil(guard / 14.18) + 2;
  const C3_OVER_24 = 640320n ** 3n / 24n;

  // Binary splitting for exact rational P(a,b), Q(a,b), T(a,b)
  function bs(a: number, b: number): { P: bigint; Q: bigint; T: bigint } {
    if (b - a === 1) {
      if (a === 0) {
        return { P: 1n, Q: 1n, T: 13591409n };
      }
      const k = BigInt(a);
      const P = (6n * k - 5n) * (2n * k - 1n) * (6n * k - 1n);
      const Q = k * k * k * C3_OVER_24;
      let T = P * (13591409n + 545140134n * k);
      if (a % 2 === 1) T = -T;
      return { P, Q, T };
    }
    const m = (a + b) >> 1;
    const left = bs(a, m);
    const right = bs(m, b);
    const P = left.P * right.P;
    const Q = left.Q * right.Q;
    const T = right.Q * left.T + left.P * right.T;
    return { P, Q, T };
  }

  const { Q, T } = bs(0, terms);
  const sqrt10005 = bigSqrt(new BigDec(10005n, 0), guard);
  const numerator = new BigDec(Q * 426880n, 0).mul(sqrt10005, guard);
  const pi = numerator.div(new BigDec(T, 0), guard).roundDigits(target);

  PI_CACHE.set(target, pi);
  return pi;
}

export function getTau(workDigits = DEFAULT_WORK_DIGITS): BigDec {
  return getPi(workDigits + 6).mul(BigDec.TWO, workDigits);
}

export function getE(workDigits = DEFAULT_WORK_DIGITS): BigDec {
  const target = Math.max(40, workDigits);
  for (const [k, v] of E_CACHE.entries()) {
    if (k >= target) return v.roundDigits(target);
  }
  const res = bigExp(BigDec.ONE, target + 16).roundDigits(target);
  E_CACHE.set(target, res);
  return res;
}

export function getPhi(workDigits = DEFAULT_WORK_DIGITS): BigDec {
  const target = Math.max(40, workDigits);
  for (const [k, v] of PHI_CACHE.entries()) {
    if (k >= target) return v.roundDigits(target);
  }
  const guard = target + 16;
  const sqrt5 = bigSqrt(new BigDec(5n, 0), guard);
  const phi = BigDec.ONE.add(sqrt5, guard).div(BigDec.TWO, guard).roundDigits(target);
  PHI_CACHE.set(target, phi);
  return phi;
}

export function getLn2(workDigits = DEFAULT_WORK_DIGITS): BigDec {
  const target = Math.max(40, workDigits);
  for (const [k, v] of LN2_CACHE.entries()) {
    if (k >= target) return v.roundDigits(target);
  }
  const guard = target + 20;
  // ln(2) = 2 * atanh(1/3) = 2 * sum_{k=0} (1/3)^(2k+1) / (2k+1)
  // Even faster: ln(2) = 18*atanh(1/26) - 2*atanh(1/4801) + 8*atanh(1/8749) or 2*(atanh(1/3))
  // Wait: atanh(1/7) + 2*atanh(1/5) = ln(2)! Wait: (1+1/7)/(1-1/7) = 8/6 = 4/3, (1+1/5)/(1-1/5) = 6/4 = 3/2 -> (4/3)*(3/2) = 2!
  // Actually 2 * (atanh(1/5) + atanh(1/7))? No: 2*atanh(1/3) = ln(2). Even faster:
  // ln(2) = 2 * (atanh(1/7) + atanh(1/5))? Let's check: ln((1+1/7)/(1-1/7)) = ln(8/6)=ln(4/3); ln((1+1/5)/(1-1/5))=ln(6/4)=ln(3/2); sum = ln(4/3 * 3/2) = ln(2)!
  // And 2 * atanh(u) = ln((1+u)/(1-u)), so ln(2) = 2*atanh(1/5) + 2*atanh(1/7) = 2*atanh(1/7) + 2*atanh(1/5).
  // Even faster: 2 = (16/15)^7 * ... or Machin-like for ln(2): ln(2) = 14*atanh(1/31) + 10*atanh(1/49) + 6*atanh(1/161)
  // Let's check Machin-like: (32/30)^7 * (50/48)^5 * (162/160)^3 = (16/15)^7 * (25/24)^5 * (81/80)^3:
  // 2^(28 - 15 - 12) * 3^(-7 - 5 + 12) * 5^(-7 + 10 - 3) = 2^1 * 3^0 * 5^0 = 2! Exact!!
  const t1 = atanhReciprocal(31, guard).mul(new BigDec(14n, 0), guard);
  const t2 = atanhReciprocal(49, guard).mul(new BigDec(10n, 0), guard);
  const t3 = atanhReciprocal(161, guard).mul(new BigDec(6n, 0), guard);
  const ln2 = t1.add(t2, guard).add(t3, guard).roundDigits(target);
  LN2_CACHE.set(target, ln2);
  return ln2;
}

export function getLn10(workDigits = DEFAULT_WORK_DIGITS): BigDec {
  const target = Math.max(40, workDigits);
  for (const [k, v] of LN10_CACHE.entries()) {
    if (k >= target) return v.roundDigits(target);
  }
  const guard = target + 20;
  // Machin-like for ln(10): 10 = (16/15)^23 * (25/24)^16 * (81/80)^10? Let's check:
  // ln(10) = 46*atanh(1/31) + 34*atanh(1/49) + 20*atanh(1/161)
  // Check powers:
  // (16/15)^23 * (25/24)^17 * (81/80)^10:
  // 2: 4*23 - 3*17 - 4*10 = 92 - 51 - 40 = 1
  // 3: -23 - 17 + 4*10 = -40 + 40 = 0
  // 5: -23 + 2*17 - 10 = -23 + 34 - 10 = 1
  // 2^1 * 5^1 = 10! Exact!!
  const t1 = atanhReciprocal(31, guard).mul(new BigDec(46n, 0), guard);
  const t2 = atanhReciprocal(49, guard).mul(new BigDec(34n, 0), guard);
  const t3 = atanhReciprocal(161, guard).mul(new BigDec(20n, 0), guard);
  const ln10 = t1.add(t2, guard).add(t3, guard).roundDigits(target);
  LN10_CACHE.set(target, ln10);
  return ln10;
}

/**
 * Computes atanh(1/m) = sum_{k=0} 1 / ((2k+1) * m^(2k+1)) using BigInt fixed-point for blazing speed.
 */
function atanhReciprocal(m: number, guard: number): BigDec {
  const scale = pow10(guard + 8);
  const mBig = BigInt(m);
  const m2 = mBig * mBig;
  let term = scale / mBig;
  let sum = term;
  let k = 1n;
  while (term > 0n) {
    term = term / m2;
    if (term === 0n) break;
    const addend = term / (2n * k + 1n);
    if (addend === 0n) break;
    sum += addend;
    k++;
  }
  return BigDec.normalize(sum, -(guard + 8), guard);
}

/**
 * High-precision sqrt via adaptive-precision Newton-Raphson seeded from Math.sqrt.
 */
export function bigSqrt(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.isZero()) return BigDec.ZERO;
  if (x.isNegative()) throw new Error('Square root of negative real number');

  const guard = workDigits + 16;
  // Normalize x to mantissa * 10^(2k) so mantissa is in [1, 100)
  const ord = x.orderOfMagnitude();
  const evenOrd = ord % 2 === 0 ? ord : ord - 1;
  const shifted = new BigDec(x.coeff, x.exp - evenOrd);
  const seed = Math.sqrt(shifted.toNumber());
  let y = BigDec.fromNumber(seed);

  // Adaptive precision doubling: 20 -> 40 -> 80 -> ... -> guard
  let curPrec = 24;
  while (true) {
    const p = Math.min(guard, curPrec);
    const next = y.add(shifted.div(y, p), p).mul(BigDec.HALF, p);
    y = next;
    if (p >= guard) {
      // One extra polish step at full guard precision
      y = y.add(shifted.div(y, guard), guard).mul(BigDec.HALF, guard);
      break;
    }
    curPrec *= 2;
  }

  return new BigDec(y.coeff, y.exp + evenOrd / 2).roundDigits(workDigits);
}

/**
 * High-precision nth root via Newton-Raphson with overflow-proof base-10 log seeding.
 */
export function bigNthRoot(x: BigDec, n: number, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (!Number.isInteger(n) || n === 0) throw new Error('Root index must be a non-zero integer');
  if (n < 0) {
    const pos = bigNthRoot(x, -n, workDigits + 16);
    if (pos.isZero()) throw new Error('Division by zero in negative root');
    return BigDec.ONE.div(pos, workDigits);
  }
  if (n === 1) return x.roundDigits(workDigits);
  if (n === 2) return bigSqrt(x, workDigits);
  if (x.isZero()) return BigDec.ZERO;
  if (x.isNegative() && n % 2 === 0) {
    throw new Error('Even root of a negative real number');
  }

  const sign = x.isNegative() ? -1 : 1;
  const absX = x.abs();
  const guard = workDigits + 24;

  // Overflow-proof initial seed: absX ≈ m * 10^ord with m in [1, 10)
  const ord = absX.orderOfMagnitude();
  const coeffStr = absX.coeff.toString().slice(0, 15);
  const mantissa = Number(coeffStr) / Math.pow(10, coeffStr.length - 1);
  const log10Root = (Math.log10(mantissa) + ord) / n;
  const rootExp = Math.floor(log10Root);
  const rootMant = Math.pow(10, log10Root - rootExp);
  let y = BigDec.fromNumber(rootMant).mul(new BigDec(1n, rootExp), 24);

  const nDec = new BigDec(BigInt(n), 0);
  const nMinus1 = new BigDec(BigInt(n - 1), 0);

  let curPrec = 24;
  while (true) {
    const p = Math.min(guard, curPrec);
    const yn1 = bigPowInt(y, n - 1, p);
    const num = nMinus1.mul(y, p).add(absX.div(yn1, p), p);
    y = num.div(nDec, p);
    if (p >= guard) {
      const yn1Full = bigPowInt(y, n - 1, guard);
      y = nMinus1.mul(y, guard).add(absX.div(yn1Full, guard), guard).div(nDec, guard);
      break;
    }
    curPrec *= 2;
  }

  const res = y.roundDigits(workDigits);
  return sign < 0 ? res.neg() : res;
}

export function bigNthRootAny(x: BigDec, index: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (index.isZero()) throw new Error('Zero-th root is undefined');
  if (index.isInteger()) {
    const absIdx = index.abs();
    if (absIdx.orderOfMagnitude() <= 6) {
      return bigNthRoot(x, Number(index.toBigInt()), workDigits);
    }
  }
  if (x.isZero()) return BigDec.ZERO;
  if (x.isNegative()) throw new Error('Non-integer root of a negative number requires complex evaluation');
  const guard = workDigits + 24;
  return bigExp(bigLn(x, guard).div(index, guard), workDigits);
}

export function bigPowInt(base: BigDec, exp: number, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (!Number.isInteger(exp)) throw new Error('Expected integer exponent');
  if (exp === 0) return BigDec.ONE;
  if (base.isZero()) {
    if (exp < 0) throw new Error('Zero raised to negative power');
    return BigDec.ZERO;
  }
  const guard = workDigits + 16;
  let result = BigDec.ONE;
  let b = exp < 0 ? BigDec.ONE.div(base, guard) : base;
  let e = Math.abs(exp);

  while (e > 0) {
    if ((e & 1) === 1) result = result.mul(b, guard);
    e >>= 1;
    if (e > 0) b = b.mul(b, guard);
  }
  return result.roundDigits(workDigits);
}

/**
 * Exponential e^x via ln(2) reduction + halving s=10 times + Taylor + squaring.
 */
export function bigExp(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.isZero()) return BigDec.ONE;
  if (x.abs().orderOfMagnitude() > 6) {
    throw new Error('Exponent overflow: |x| exceeds 10^6');
  }

  const guard = workDigits + 28;
  const ln2 = getLn2(guard);
  const kDec = x.div(ln2, 40).roundToInteger();
  const k = Number(kDec.toBigInt());
  const r = x.sub(kDec.mul(ln2, guard), guard);

  // Halve r s times so |t| < 2^-10
  const s = 10;
  const pow2s = new BigDec(1024n, 0);
  const t = r.div(pow2s, guard);

  // Fixed-point Taylor series for exp(t): sum t^j / j!
  const tOrder = t.orderOfMagnitude();
  let sum = BigDec.ONE;
  if (tOrder > -(guard + 4)) {
    let term = BigDec.ONE;
    for (let j = 1; j < guard + 50; j++) {
      term = term.mul(t, guard).div(new BigDec(BigInt(j), 0), guard);
      if (term.isZero() || term.orderOfMagnitude() < -guard) break;
      sum = sum.add(term, guard);
    }
  }

  // Square s times
  for (let i = 0; i < s; i++) {
    sum = sum.mul(sum, guard);
  }

  // Multiply by 2^k
  if (k !== 0) {
    const twoPowK = bigPowInt(BigDec.TWO, k, guard);
    sum = sum.mul(twoPowK, guard);
  }

  return sum.roundDigits(workDigits);
}

/**
 * Natural logarithm ln(x) via base-10 scaling + repeated sqrt reduction (s=8) + atanh series.
 */
export function bigLn(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.lte(BigDec.ZERO)) {
    throw new Error('Logarithm undefined for non-positive numbers');
  }
  if (x.eq(BigDec.ONE)) return BigDec.ZERO;

  const guard = workDigits + 32;
  // Scale x = m * 10^k where m is in [1, 10)
  const k = x.orderOfMagnitude();
  const m = new BigDec(x.coeff, x.exp - k);

  // Further scale m by powers of 2 to [0.75, 1.5]
  let mNum = m.toNumber();
  let p2 = 0;
  while (mNum > 1.45) {
    mNum /= 2;
    p2++;
  }
  while (mNum < 0.72) {
    mNum *= 2;
    p2--;
  }
  let reduced = p2 === 0 ? m : m.div(bigPowInt(BigDec.TWO, p2, guard), guard);

  // Take sqrt s=8 times so |reduced - 1| < 0.002
  const s = 8;
  for (let i = 0; i < s; i++) {
    reduced = bigSqrt(reduced, guard);
  }

  // u = (reduced - 1) / (reduced + 1)
  const u = reduced.sub(BigDec.ONE, guard).div(reduced.add(BigDec.ONE, guard), guard);
  const u2 = u.mul(u, guard);

  let term = u;
  let sum = u;
  for (let j = 1; j < guard + 100; j++) {
    term = term.mul(u2, guard);
    const addend = term.div(new BigDec(BigInt(2 * j + 1), 0), guard);
    if (addend.isZero() || addend.orderOfMagnitude() < sum.orderOfMagnitude() - guard) break;
    sum = sum.add(addend, guard);
  }

  // ln(reduced^(2^s)) = 2^(s+1) * sum
  let lnReduced = sum.mul(new BigDec(BigInt(1 << (s + 1)), 0), guard);
  if (p2 !== 0) {
    lnReduced = lnReduced.add(new BigDec(BigInt(p2), 0).mul(getLn2(guard), guard), guard);
  }
  if (k !== 0) {
    lnReduced = lnReduced.add(new BigDec(BigInt(k), 0).mul(getLn10(guard), guard), guard);
  }

  return lnReduced.roundDigits(workDigits);
}

export function bigLog10(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  const guard = workDigits + 20;
  return bigLn(x, guard).div(getLn10(guard), guard).roundDigits(workDigits);
}

export function bigLog2(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  const guard = workDigits + 20;
  return bigLn(x, guard).div(getLn2(guard), guard).roundDigits(workDigits);
}

export function bigPow(base: BigDec, exp: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (exp.isZero()) return BigDec.ONE;
  if (base.eq(BigDec.ONE)) return BigDec.ONE;
  if (exp.isInteger() && exp.abs().lt(new BigDec(100000n, 0))) {
    return bigPowInt(base, Number(exp.toBigInt()), workDigits);
  }
  if (base.isZero()) {
    if (exp.isNegative()) throw new Error('Zero raised to negative power');
    return BigDec.ZERO;
  }
  if (base.isNegative()) {
    throw new Error('Negative base raised to non-integer real exponent');
  }
  const guard = workDigits + 24;
  return bigExp(exp.mul(bigLn(base, guard), guard), guard).roundDigits(workDigits);
}

/**
 * Computes sin(x) and cos(x) simultaneously using Chudnovsky Pi reduction + double-angle scaling.
 */
export function bigSinCos(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): { sin: BigDec; cos: BigDec } {
  if (x.isZero()) {
    return { sin: BigDec.ZERO, cos: BigDec.ONE };
  }

  // Extra guard digits when |x| is large so argument reduction mod 2pi retains full precision
  const xMag = Math.max(0, x.orderOfMagnitude());
  const guard = workDigits + 32 + xMag;
  const pi = getPi(guard);
  const twoPi = pi.mul(BigDec.TWO, guard);
  const halfPi = pi.mul(BigDec.HALF, guard);

  // Reduce x to [-pi, pi]
  const kTurns = x.div(twoPi, Math.max(40, xMag + 20)).roundToInteger();
  let r = x.sub(kTurns.mul(twoPi, guard), guard);

  let sinSign = 1;
  let cosSign = 1;
  if (r.isNegative()) {
    r = r.neg();
    sinSign = -1;
  }
  if (r.gt(halfPi)) {
    r = pi.sub(r, guard);
    cosSign = -cosSign;
  }

  // Halve r s=10 times so |t| < 0.0016
  const s = 10;
  const t = r.div(new BigDec(1024n, 0), guard);
  const t2 = t.mul(t, guard);

  // Taylor series for sin(t) and cos(t)
  let sinTerm = t;
  let sinSum = t;
  for (let k = 1; k < guard + 50; k++) {
    const denom = BigInt(2 * k) * BigInt(2 * k + 1);
    sinTerm = sinTerm.mul(t2, guard).neg().div(new BigDec(denom, 0), guard);
    if (sinTerm.isZero() || sinTerm.orderOfMagnitude() < -guard) break;
    sinSum = sinSum.add(sinTerm, guard);
  }

  let cosTerm = BigDec.ONE;
  let cosSum = BigDec.ONE;
  for (let k = 1; k < guard + 50; k++) {
    const denom = BigInt(2 * k - 1) * BigInt(2 * k);
    cosTerm = cosTerm.mul(t2, guard).neg().div(new BigDec(denom, 0), guard);
    if (cosTerm.isZero() || cosTerm.orderOfMagnitude() < -guard) break;
    cosSum = cosSum.add(cosTerm, guard);
  }

  // Double-angle s times
  let sv = sinSum;
  let cv = cosSum;
  for (let i = 0; i < s; i++) {
    const nextSin = BigDec.TWO.mul(sv, guard).mul(cv, guard);
    const nextCos = cv.mul(cv, guard).sub(sv.mul(sv, guard), guard);
    sv = nextSin;
    cv = nextCos;
  }

  const finalSin = (sinSign < 0 ? sv.neg() : sv).roundDigits(workDigits);
  const finalCos = (cosSign < 0 ? cv.neg() : cv).roundDigits(workDigits);
  return { sin: finalSin, cos: finalCos };
}

export function bigSin(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  return bigSinCos(x, workDigits).sin;
}

export function bigCos(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  return bigSinCos(x, workDigits).cos;
}

export function bigTan(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  const guard = workDigits + 20;
  const { sin, cos } = bigSinCos(x, guard);
  if (cos.abs().orderOfMagnitude() < -(workDigits - 4)) {
    throw new Error('Tangent pole: cos(x) is zero');
  }
  return sin.div(cos, guard).roundDigits(workDigits);
}

/**
 * Inverse tangent atan(x) via reciprocal identity + repeated half-angle reduction + Taylor.
 */
export function bigAtan(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.isZero()) return BigDec.ZERO;
  const sign = x.isNegative() ? -1 : 1;
  let a = x.abs();
  const guard = workDigits + 28;

  let complement = false;
  if (a.gt(BigDec.ONE)) {
    a = BigDec.ONE.div(a, guard);
    complement = true;
  }

  // Halve angle s=8 times: atan(u) = 2 * atan(u / (1 + sqrt(1 + u^2)))
  const s = 8;
  for (let i = 0; i < s; i++) {
    const root = bigSqrt(BigDec.ONE.add(a.mul(a, guard), guard), guard);
    a = a.div(BigDec.ONE.add(root, guard), guard);
  }

  const a2 = a.mul(a, guard);
  let term = a;
  let sum = a;
  for (let k = 1; k < guard + 80; k++) {
    term = term.mul(a2, guard).neg();
    const addend = term.div(new BigDec(BigInt(2 * k + 1), 0), guard);
    if (addend.isZero() || addend.orderOfMagnitude() < sum.orderOfMagnitude() - guard) break;
    sum = sum.add(addend, guard);
  }

  let res = sum.mul(new BigDec(BigInt(1 << s), 0), guard);
  if (complement) {
    const halfPi = getPi(guard).mul(BigDec.HALF, guard);
    res = halfPi.sub(res, guard);
  }
  return (sign < 0 ? res.neg() : res).roundDigits(workDigits);
}

export function bigAsin(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.abs().gt(BigDec.ONE)) throw new Error('arcsin domain error: |x| > 1');
  if (x.isZero()) return BigDec.ZERO;
  const guard = workDigits + 24;
  if (x.abs().eq(BigDec.ONE)) {
    const halfPi = getPi(guard).mul(BigDec.HALF, guard).roundDigits(workDigits);
    return x.isNegative() ? halfPi.neg() : halfPi;
  }
  const denom = bigSqrt(BigDec.ONE.sub(x.mul(x, guard), guard), guard);
  return bigAtan(x.div(denom, guard), guard).roundDigits(workDigits);
}

export function bigAcos(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.abs().gt(BigDec.ONE)) throw new Error('arccos domain error: |x| > 1');
  const guard = workDigits + 24;
  const halfPi = getPi(guard).mul(BigDec.HALF, guard);
  return halfPi.sub(bigAsin(x, guard), guard).roundDigits(workDigits);
}

export function bigSinh(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.isZero()) return BigDec.ZERO;
  const guard = workDigits + 24;
  const ex = bigExp(x, guard);
  const emx = BigDec.ONE.div(ex, guard);
  return ex.sub(emx, guard).mul(BigDec.HALF, guard).roundDigits(workDigits);
}

export function bigCosh(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.isZero()) return BigDec.ONE;
  const guard = workDigits + 24;
  const ex = bigExp(x, guard);
  const emx = BigDec.ONE.div(ex, guard);
  return ex.add(emx, guard).mul(BigDec.HALF, guard).roundDigits(workDigits);
}

export function bigTanh(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.isZero()) return BigDec.ZERO;
  const guard = workDigits + 24;
  const ex = bigExp(x, guard);
  const emx = BigDec.ONE.div(ex, guard);
  return ex.sub(emx, guard).div(ex.add(emx, guard), guard).roundDigits(workDigits);
}

export function bigAsinh(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  const guard = workDigits + 24;
  const root = bigSqrt(x.mul(x, guard).add(BigDec.ONE, guard), guard);
  return bigLn(x.add(root, guard), guard).roundDigits(workDigits);
}

export function bigAcosh(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.lt(BigDec.ONE)) throw new Error('arccosh domain error: x < 1');
  const guard = workDigits + 24;
  const root = bigSqrt(x.mul(x, guard).sub(BigDec.ONE, guard), guard);
  return bigLn(x.add(root, guard), guard).roundDigits(workDigits);
}

export function bigAtanh(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.abs().gte(BigDec.ONE)) throw new Error('arctanh domain error: |x| >= 1');
  const guard = workDigits + 24;
  const num = BigDec.ONE.add(x, guard);
  const den = BigDec.ONE.sub(x, guard);
  return bigLn(num.div(den, guard), guard).mul(BigDec.HALF, guard).roundDigits(workDigits);
}

export function bigFactorial(nVal: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (!nVal.isInteger() || nVal.isNegative()) {
    // Generalize factorial(x) = Gamma(x + 1)
    return bigGamma(nVal.add(BigDec.ONE, workDigits + 16), workDigits);
  }
  const n = Number(nVal.toBigInt());
  if (n > 5000) throw new Error('Factorial argument too large (max 5000)');
  let acc = 1n;
  for (let i = 2; i <= n; i++) {
    acc *= BigInt(i);
  }
  return BigDec.normalize(acc, 0, Math.max(workDigits, digitLengthSafe(acc)));
}

function digitLengthSafe(n: bigint): number {
  return n.toString().length;
}

export function bigNcr(nVal: BigDec, rVal: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (!nVal.isInteger() || !rVal.isInteger() || nVal.isNegative() || rVal.isNegative()) {
    throw new Error('nCr requires non-negative integers');
  }
  const n = Number(nVal.toBigInt());
  let r = Number(rVal.toBigInt());
  if (r > n) return BigDec.ZERO;
  if (r > n - r) r = n - r;
  let res = 1n;
  for (let i = 1; i <= r; i++) {
    res = (res * BigInt(n - r + i)) / BigInt(i);
  }
  return BigDec.normalize(res, 0, Math.max(workDigits, res.toString().length));
}

export function bigNpr(nVal: BigDec, rVal: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (!nVal.isInteger() || !rVal.isInteger() || nVal.isNegative() || rVal.isNegative()) {
    throw new Error('nPr requires non-negative integers');
  }
  const n = Number(nVal.toBigInt());
  const r = Number(rVal.toBigInt());
  if (r > n) return BigDec.ZERO;
  let res = 1n;
  for (let i = 0; i < r; i++) {
    res *= BigInt(n - i);
  }
  return BigDec.normalize(res, 0, Math.max(workDigits, res.toString().length));
}

/**
 * High-precision Gamma(x) using integer shortcut, reflection formula for x < 0.5,
 * and Spouge's approximation scaled dynamically to `workDigits`.
 */
export function bigGamma(x: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
  if (x.isZero() || (x.isNegative() && x.isInteger())) {
    throw new Error('Gamma pole at non-positive integer');
  }

  // Exact positive integer shortcut
  if (x.isPositive() && x.isInteger() && x.lte(new BigDec(5001n, 0))) {
    return bigFactorial(x.sub(BigDec.ONE), workDigits);
  }

  if (x.lt(BigDec.HALF)) {
    const guard = workDigits + 32;
    const pi = getPi(guard);
    const sinPiX = bigSin(pi.mul(x, guard), guard);
    if (sinPiX.isZero()) throw new Error('Gamma pole');
    const g1mx = bigGamma(BigDec.ONE.sub(x, guard), guard);
    return pi.div(sinPiX.mul(g1mx, guard), guard).roundDigits(workDigits);
  }

  // Shift x into [1, ...) via Gamma(x) = Gamma(x + 1) / x if x < 1
  if (x.lt(BigDec.ONE)) {
    const gPlus1 = bigGamma(x.add(BigDec.ONE, workDigits + 24), workDigits + 16);
    return gPlus1.div(x, workDigits + 16).roundDigits(workDigits);
  }

  // Spouge's formula: Gamma(z + 1) = (z + a)^(z + 1/2) * e^(-(z + a)) * (c_0 + sum_{k=1}^{a-1} c_k / (z + k))
  // Guard digits account for intermediate term cancellation (~0.7 * workDigits)
  const a = Math.max(12, Math.ceil(workDigits * 1.26) + 8);
  const guard = Math.ceil(workDigits * 1.9) + 32;
  const z = x.sub(BigDec.ONE, guard);

  const pi = getPi(guard);
  const e = getE(guard);
  let sum = bigSqrt(BigDec.TWO.mul(pi, guard), guard);

  // c_k = (-1)^(k-1) / (k-1)! * (a - k)^(k - 1/2) * e^(a - k)
  let ePow = bigExp(new BigDec(BigInt(a - 1), 0), guard);
  let signedFact = 1n;

  for (let k = 1; k < a; k++) {
    const ak = new BigDec(BigInt(a - k), 0);
    const akPow = bigPowInt(ak, k, guard).div(bigSqrt(ak, guard), guard);
    const ck = akPow.mul(ePow, guard).div(new BigDec(signedFact, 0), guard);
    const term = ck.div(z.add(new BigDec(BigInt(k), 0), guard), guard);
    sum = sum.add(term, guard);

    if (k + 1 < a) {
      ePow = ePow.div(e, guard);
      signedFact = signedFact * BigInt(-k);
    }
  }

  const za = z.add(new BigDec(BigInt(a), 0), guard);
  const half = BigDec.HALF;
  const front = bigPow(za, z.add(half, guard), guard).mul(bigExp(za.neg(), guard), guard);
  return front.mul(sum, guard).roundDigits(workDigits);
}
