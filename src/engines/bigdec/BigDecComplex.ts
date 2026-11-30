import { AngleMode, ComplexBigDecInfo, ComplexCircleRoot } from '../../types/math';
import { BigDec } from './BigDec';
import {
  bigAtan,
  bigCos,
  bigCosh,
  bigExp,
  bigLn,
  bigNthRoot,
  bigPow,
  bigSin,
  bigSinh,
  bigSqrt,
  getPi,
} from './Transcendentals';

export interface ComplexBigDec {
  re: BigDec;
  im: BigDec;
}

export const C_ZERO: ComplexBigDec = { re: BigDec.ZERO, im: BigDec.ZERO };
export const C_ONE: ComplexBigDec = { re: BigDec.ONE, im: BigDec.ZERO };
export const C_I: ComplexBigDec = { re: BigDec.ZERO, im: BigDec.ONE };

export function cFromReal(re: BigDec): ComplexBigDec {
  return { re, im: BigDec.ZERO };
}

export function cIsReal(z: ComplexBigDec, tolOrder = -20): boolean {
  if (z.im.isZero()) return true;
  if (z.re.isZero()) return false;
  return z.im.orderOfMagnitude() < z.re.orderOfMagnitude() + tolOrder;
}

export function cAdd(a: ComplexBigDec, b: ComplexBigDec, guard: number): ComplexBigDec {
  return { re: a.re.add(b.re, guard), im: a.im.add(b.im, guard) };
}

export function cSub(a: ComplexBigDec, b: ComplexBigDec, guard: number): ComplexBigDec {
  return { re: a.re.sub(b.re, guard), im: a.im.sub(b.im, guard) };
}

export function cNeg(a: ComplexBigDec): ComplexBigDec {
  return { re: a.re.neg(), im: a.im.neg() };
}

export function cMul(a: ComplexBigDec, b: ComplexBigDec, guard: number): ComplexBigDec {
  if (a.im.isZero() && b.im.isZero()) {
    return { re: a.re.mul(b.re, guard), im: BigDec.ZERO };
  }
  const ac = a.re.mul(b.re, guard);
  const bd = a.im.mul(b.im, guard);
  const ad = a.re.mul(b.im, guard);
  const bc = a.im.mul(b.re, guard);
  return { re: ac.sub(bd, guard), im: ad.add(bc, guard) };
}

export function cDiv(a: ComplexBigDec, b: ComplexBigDec, guard: number): ComplexBigDec {
  if (b.re.isZero() && b.im.isZero()) {
    throw new Error('Division by zero in complex arithmetic');
  }
  if (a.im.isZero() && b.im.isZero()) {
    return { re: a.re.div(b.re, guard), im: BigDec.ZERO };
  }
  const denom = b.re.mul(b.re, guard).add(b.im.mul(b.im, guard), guard);
  const reNum = a.re.mul(b.re, guard).add(a.im.mul(b.im, guard), guard);
  const imNum = a.im.mul(b.re, guard).sub(a.re.mul(b.im, guard), guard);
  return { re: reNum.div(denom, guard), im: imNum.div(denom, guard) };
}

export function cAbs(z: ComplexBigDec, guard: number): BigDec {
  if (z.im.isZero()) return z.re.abs();
  if (z.re.isZero()) return z.im.abs();
  return bigSqrt(z.re.mul(z.re, guard + 12).add(z.im.mul(z.im, guard + 12), guard + 12), guard);
}

export function cArg(z: ComplexBigDec, guard: number): BigDec {
  if (z.im.isZero()) {
    return z.re.isNegative() ? getPi(guard) : BigDec.ZERO;
  }
  const pi = getPi(guard + 12);
  if (z.re.isZero()) {
    const halfPi = pi.mul(BigDec.HALF, guard);
    return z.im.isNegative() ? halfPi.neg() : halfPi;
  }
  const ratio = z.im.div(z.re, guard + 12);
  const base = bigAtan(ratio, guard + 8);
  if (z.re.gt(BigDec.ZERO)) return base.roundDigits(guard);
  if (z.im.gte(BigDec.ZERO)) return base.add(pi, guard);
  return base.sub(pi, guard);
}

export function cPowInt(z: ComplexBigDec, exp: number, guard: number): ComplexBigDec {
  if (exp === 0) return C_ONE;
  if (exp < 0) return cDiv(C_ONE, cPowInt(z, -exp, guard), guard);
  let res = C_ONE;
  let base = z;
  let e = exp;
  while (e > 0) {
    if ((e & 1) === 1) res = cMul(res, base, guard);
    e >>= 1;
    if (e > 0) base = cMul(base, base, guard);
  }
  return res;
}

export function cExp(z: ComplexBigDec, guard: number): ComplexBigDec {
  if (z.im.isZero()) return cFromReal(bigExp(z.re, guard));
  const r = bigExp(z.re, guard + 12);
  const c = bigCos(z.im, guard + 12);
  const s = bigSin(z.im, guard + 12);
  return { re: r.mul(c, guard), im: r.mul(s, guard) };
}

export function cLn(z: ComplexBigDec, guard: number): ComplexBigDec {
  if (z.re.isZero() && z.im.isZero()) throw new Error('Logarithm of zero');
  if (z.im.isZero() && z.re.gt(BigDec.ZERO)) {
    return cFromReal(bigLn(z.re, guard));
  }
  const r = cAbs(z, guard + 12);
  const theta = cArg(z, guard + 12);
  return { re: bigLn(r, guard), im: theta };
}

export function cPow(base: ComplexBigDec, exp: ComplexBigDec, guard: number): ComplexBigDec {
  if (base.im.isZero() && exp.im.isZero()) {
    if (base.re.gte(BigDec.ZERO) || exp.re.isInteger()) {
      return cFromReal(bigPow(base.re, exp.re, guard));
    }
  }
  if (exp.im.isZero() && exp.re.isInteger() && exp.re.abs().orderOfMagnitude() <= 5) {
    return cPowInt(base, Number(exp.re.toBigInt()), guard);
  }
  if (base.re.isZero() && base.im.isZero()) {
    if (exp.re.gt(BigDec.ZERO)) return C_ZERO;
    throw new Error('Zero raised to non-positive power');
  }
  // e^(exp * ln(base))
  const lnB = cLn(base, guard + 16);
  return cExp(cMul(exp, lnB, guard + 16), guard);
}

export function cSqrt(z: ComplexBigDec, guard: number): ComplexBigDec {
  if (z.im.isZero()) {
    if (z.re.gte(BigDec.ZERO)) return cFromReal(bigSqrt(z.re, guard));
    return { re: BigDec.ZERO, im: bigSqrt(z.re.abs(), guard) };
  }
  const r = cAbs(z, guard + 12);
  const re = bigSqrt(r.add(z.re, guard + 12).mul(BigDec.HALF, guard + 12), guard);
  const imMag = bigSqrt(r.sub(z.re, guard + 12).mul(BigDec.HALF, guard + 12), guard);
  return { re, im: z.im.isNegative() ? imMag.neg() : imMag };
}

export function cSin(z: ComplexBigDec, guard: number): ComplexBigDec {
  if (z.im.isZero()) return cFromReal(bigSin(z.re, guard));
  return {
    re: bigSin(z.re, guard + 10).mul(bigCosh(z.im, guard + 10), guard),
    im: bigCos(z.re, guard + 10).mul(bigSinh(z.im, guard + 10), guard),
  };
}

export function cCos(z: ComplexBigDec, guard: number): ComplexBigDec {
  if (z.im.isZero()) return cFromReal(bigCos(z.re, guard));
  return {
    re: bigCos(z.re, guard + 10).mul(bigCosh(z.im, guard + 10), guard),
    im: bigSin(z.re, guard + 10).mul(bigSinh(z.im, guard + 10), guard).neg(),
  };
}

export function cTan(z: ComplexBigDec, guard: number): ComplexBigDec {
  return cDiv(cSin(z, guard + 12), cCos(z, guard + 12), guard);
}

/**
 * Computes principal complex nth root (and preserves real root info when negative & odd).
 */
export function cNthRoot(z: ComplexBigDec, nVal: ComplexBigDec, guard: number): {
  principal: ComplexBigDec;
  realRoot?: BigDec;
  intIndex?: number;
  wasNegativeOdd?: boolean;
  wasNegativeEven?: boolean;
} {
  if (!nVal.im.isZero()) {
    const inv = cDiv(C_ONE, nVal, guard + 16);
    return { principal: cPow(z, inv, guard) };
  }

  const nDec = nVal.re;
  if (nDec.isZero()) throw new Error('Zero-th root is undefined');

  if (nDec.isInteger() && nDec.abs().orderOfMagnitude() <= 6) {
    const n = Number(nDec.toBigInt());
    if (n < 0) {
      const inner = cNthRoot(z, cFromReal(nDec.neg()), guard + 16);
      return {
        principal: cDiv(C_ONE, inner.principal, guard),
        realRoot: inner.realRoot ? BigDec.ONE.div(inner.realRoot, guard) : undefined,
        intIndex: n,
      };
    }
    if (n === 1) return { principal: z, intIndex: 1 };
    if (n === 2) {
      const s = cSqrt(z, guard);
      return {
        principal: s,
        intIndex: 2,
        wasNegativeEven: z.im.isZero() && z.re.isNegative(),
      };
    }
    if (z.im.isZero() && z.re.isZero()) {
      return { principal: C_ZERO, realRoot: BigDec.ZERO, intIndex: n };
    }
    if (z.im.isZero() && z.re.gt(BigDec.ZERO)) {
      const rr = bigNthRoot(z.re, n, guard);
      return { principal: cFromReal(rr), realRoot: rr, intIndex: n };
    }

    // Negative real radicand with integer n >= 3
    if (z.im.isZero() && z.re.isNegative()) {
      const mag = bigNthRoot(z.re.abs(), n, guard + 16);
      const angle = getPi(guard + 16).div(new BigDec(BigInt(n), 0), guard + 16);
      const principal: ComplexBigDec = {
        re: mag.mul(bigCos(angle, guard + 16), guard),
        im: mag.mul(bigSin(angle, guard + 16), guard),
      };
      if (Math.abs(n % 2) === 1) {
        return {
          principal,
          realRoot: mag.neg().roundDigits(guard),
          intIndex: n,
          wasNegativeOdd: true,
        };
      }
      return {
        principal,
        intIndex: n,
        wasNegativeEven: true,
      };
    }
  }

  // General complex or non-integer root index: z^(1/n)
  const invN = BigDec.ONE.div(nDec, guard + 16);
  return { principal: cPow(z, cFromReal(invN), guard) };
}

export function formatSignedComplex(
  re: BigDec,
  im: BigDec,
  digits: number,
  group: boolean,
): string {
  const rFmt = re.format(digits, group);
  const iAbsFmt = im.abs().format(digits, group);
  const rText = group ? rFmt.grouped : rFmt.formatted;
  const iText = group ? iAbsFmt.grouped : iAbsFmt.formatted;

  const imZero = im.isZero() || (!re.isZero() && im.orderOfMagnitude() < re.orderOfMagnitude() - digits - 4);
  if (imZero) return rText;

  const reZero = re.isZero() || im.orderOfMagnitude() > re.orderOfMagnitude() + digits + 4;
  if (reZero) {
    if (iText === '1') return im.isNegative() ? '-i' : 'i';
    return `${im.isNegative() ? '-' : ''}${iText}i`;
  }

  const sign = im.isNegative() ? ' - ' : ' + ';
  const coeff = iText === '1' ? '' : iText;
  return `${rText}${sign}${coeff}i`;
}

export function buildComplexMetadata(
  value: ComplexBigDec,
  digits: number,
  guard: number,
  angleMode: AngleMode = 'rad',
  opts?: {
    radicand?: ComplexBigDec;
    intIndex?: number;
    realRoot?: BigDec;
    wasNegativeOdd?: boolean;
    wasNegativeEven?: boolean;
  },
): ComplexBigDecInfo {
  const reClean = value.re.roundDigits(digits);
  const imClean = value.im.roundDigits(digits);

  const reFmt = reClean.format(digits, false);
  const reGrp = reClean.format(digits, true);
  const imFmt = imClean.format(digits, false);
  const imGrp = imClean.format(digits, true);

  const mag = cAbs(value, guard).roundDigits(digits);
  const angRad = cArg(value, guard).roundDigits(digits);
  const pi = getPi(guard);
  const angDeg = angRad.mul(new BigDec(180n, 0), guard).div(pi, guard).roundDigits(Math.min(digits, 30));
  const angGrad = angRad.mul(new BigDec(200n, 0), guard).div(pi, guard).roundDigits(Math.min(digits, 30));

  const isPureImaginary =
    reClean.isZero() ||
    (!imClean.isZero() && reClean.orderOfMagnitude() < imClean.orderOfMagnitude() - digits);

  const info: ComplexBigDecInfo = {
    isPureImaginary,
    realFormatted: reFmt.formatted,
    imagFormatted: imFmt.formatted,
    realGrouped: reGrp.grouped,
    imagGrouped: imGrp.grouped,
    rectangularFormatted: formatSignedComplex(reClean, imClean, digits, false),
    rectangularGrouped: formatSignedComplex(reClean, imClean, digits, true),
    polarMagnitude: mag.format(digits, false).formatted,
    polarAngleRad: angRad.format(Math.min(digits, 40), false).formatted,
    polarAngleDeg: angDeg.format(Math.min(digits, 16), false).formatted,
    polarAngleGrad: angGrad.format(Math.min(digits, 16), false).formatted,
    rootKind: opts?.wasNegativeOdd
      ? 'real_and_complex'
      : opts?.wasNegativeEven
        ? 'principal_complex'
        : 'complex_arithmetic',
  };

  if (opts?.realRoot) {
    info.realRoot = opts.realRoot.roundDigits(digits).format(digits, false).formatted;
  }

  // Generate complex circle roots summary + power verification when root metadata exists
  if (opts?.intIndex && opts.intIndex >= 2 && opts.radicand) {
    const n = opts.intIndex;
    const baseAngle = cArg(opts.radicand, guard);
    const twoPi = pi.mul(BigDec.TWO, guard);
    const nDec = new BigDec(BigInt(n), 0);
    const circle: ComplexCircleRoot[] = [];
    const maxSample = n <= 8 ? n : 4;
    const circleDigits = Math.min(digits, 18);

    for (let k = 0; k < maxSample; k++) {
      const kTwoPi = twoPi.mul(new BigDec(BigInt(k), 0), guard);
      const ang = baseAngle.add(kTwoPi, guard).div(nDec, guard);
      const rk = mag.mul(bigCos(ang, guard), guard).roundDigits(circleDigits);
      const ik = mag.mul(bigSin(ang, guard), guard).roundDigits(circleDigits);
      const deg = ang.mul(new BigDec(180n, 0), guard).div(pi, guard).roundDigits(10);
      const grad = ang.mul(new BigDec(200n, 0), guard).div(pi, guard).roundDigits(10);
      circle.push({
        k,
        real: rk.format(circleDigits, false).formatted,
        imag: ik.format(circleDigits, false).formatted,
        angleDeg: deg.format(10, false).formatted,
        angleGrad: grad.format(10, false).formatted,
        angleRad: ang.format(10, false).formatted,
        formatted: formatSignedComplex(rk, ik, circleDigits, false),
      });
    }

    info.sampleCircleRoots = circle;
    info.totalRootCount = n;
    const stepFull = angleMode === 'deg' ? 360n : angleMode === 'grad' ? 400n : null;
    info.angularStepDeg = stepFull
      ? new BigDec(stepFull, 0).div(nDec, 20).format(10, false).formatted
      : twoPi.div(nDec, 20).format(10, false).formatted;

    if (n <= 1000) {
      const checkPow = cPowInt(value, n, guard);
      info.verificationPowered = formatSignedComplex(
        checkPow.re.roundDigits(Math.min(digits, 24)),
        checkPow.im.roundDigits(Math.min(digits, 24)),
        Math.min(digits, 24),
        false,
      );
    }
  }

  return info;
}
