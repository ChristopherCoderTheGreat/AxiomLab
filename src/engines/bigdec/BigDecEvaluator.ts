import { AngleMode, BigDecResult, ConstantId, MathNode } from '../../types/math';
import { BigDec } from './BigDec';
import {
  buildComplexMetadata,
  C_I,
  C_ONE,
  cAdd,
  cCos,
  cDiv,
  cExp,
  cFromReal,
  cIsReal,
  cLn,
  cMul,
  cNeg,
  cNthRoot,
  cAbs,
  ComplexBigDec,
  cPow,
  cSin,
  cSqrt,
  cSub,
  cTan,
} from './BigDecComplex';
import {
  bigAcos,
  bigAcosh,
  bigAsin,
  bigAsinh,
  bigAtan,
  bigAtanh,
  bigCos,
  bigCosh,
  bigExp,
  bigFactorial,
  bigGamma,
  bigLn,
  bigLog10,
  bigLog2,
  bigNcr,
  bigNpr,
  bigNthRoot,
  bigNthRootAny,
  bigPow,
  bigSin,
  bigSinh,
  bigSqrt,
  bigTan,
  bigTanh,
  getE,
  getPhi,
  getPi,
  getTau,
} from './Transcendentals';

export function resolveConstantBigDec(id: ConstantId, workDigits: number): BigDec {
  switch (id) {
    case 'pi':
      return getPi(workDigits);
    case 'tau':
      return getTau(workDigits);
    case 'e':
      return getE(workDigits);
    case 'phi':
      return getPhi(workDigits);
    case 'g':
      return BigDec.parse('9.80665', workDigits);
    case 'c':
      return BigDec.parse('299792458', workDigits);
    case 'h':
      return BigDec.parse('6.62607015e-34', workDigits);
    case 'hbar': {
      const h = BigDec.parse('6.62607015e-34', workDigits + 16);
      const twoPi = getTau(workDigits + 16);
      return h.div(twoPi, workDigits);
    }
    case 'k_B':
      return BigDec.parse('1.380649e-23', workDigits);
    case 'N_A':
      return BigDec.parse('6.02214076e23', workDigits);
    case 'G':
      return BigDec.parse('6.67430e-11', workDigits);
    case 'mu_0':
      return BigDec.parse('1.25663706127e-6', workDigits);
    case 'eps_0': {
      const mu0 = BigDec.parse('1.25663706127e-6', workDigits + 16);
      const c = BigDec.parse('299792458', workDigits + 16);
      const c2 = c.mul(c, workDigits + 16);
      return BigDec.ONE.div(mu0.mul(c2, workDigits + 16), workDigits);
    }
    case 'q_e':
      return BigDec.parse('1.602176634e-19', workDigits);
    case 'm_e':
      return BigDec.parse('9.1093837139e-31', workDigits);
    case 'R_gas': {
      const na = BigDec.parse('6.02214076e23', workDigits + 16);
      const kb = BigDec.parse('1.380649e-23', workDigits + 16);
      return na.mul(kb, workDigits);
    }
  }
}

function makeAngleHelpers(guard: number, angleMode: AngleMode) {
  function toRadians(angle: BigDec): BigDec {
    if (angleMode === 'rad') return angle;
    const pi = getPi(guard + 16);
    if (angleMode === 'deg') {
      return angle.mul(pi, guard + 16).div(new BigDec(180n, 0), guard + 16);
    }
    return angle.mul(pi, guard + 16).div(new BigDec(200n, 0), guard + 16);
  }

  function fromRadians(rad: BigDec): BigDec {
    if (angleMode === 'rad') return rad;
    const pi = getPi(guard + 16);
    if (angleMode === 'deg') {
      return rad.mul(new BigDec(180n, 0), guard + 16).div(pi, guard + 16);
    }
    return rad.mul(new BigDec(200n, 0), guard + 16).div(pi, guard + 16);
  }

  return { toRadians, fromRadians };
}

export function evaluateAstBigDec(
  node: MathNode,
  vars: Record<string, BigDec> = {},
  workDigits = 1060,
  angleMode: AngleMode = 'rad',
): BigDec {
  const guard = workDigits;
  const { toRadians, fromRadians } = makeAngleHelpers(guard, angleMode);

  function evalNode(n: MathNode): BigDec {
    switch (n.type) {
      case 'number':
        return BigDec.parse(n.value, guard);
      case 'constant':
        return resolveConstantBigDec(n.name, guard);
      case 'imaginary':
        throw new Error('Complex imaginary unit i encountered in real-only evaluator');
      case 'symbol': {
        const v = vars[n.name];
        if (!v) throw new Error(`Undefined symbol "${n.name}" in numeric evaluation`);
        return v;
      }
      case 'unary': {
        const v = evalNode(n.arg);
        if (n.op === '-') return v.neg();
        if (n.op === '+') return v;
        return bigFactorial(v, guard);
      }
      case 'binary': {
        const l = evalNode(n.left);
        const r = evalNode(n.right);
        switch (n.op) {
          case '+':
            return l.add(r, guard);
          case '-':
          case '=':
            return l.sub(r, guard);
          case '*':
            return l.mul(r, guard);
          case '/':
            return l.div(r, guard);
          case 'mod':
            return l.mod(r, guard);
          case '^':
            return bigPow(l, r, guard);
        }
      }
      case 'call': {
        const args = n.args.map(evalNode);
        const x = args[0];
        switch (n.name) {
          case 'sin':
            return bigSin(toRadians(x), guard);
          case 'cos':
            return bigCos(toRadians(x), guard);
          case 'tan':
            return bigTan(toRadians(x), guard);
          case 'csc':
            return BigDec.ONE.div(bigSin(toRadians(x), guard + 10), guard);
          case 'sec':
            return BigDec.ONE.div(bigCos(toRadians(x), guard + 10), guard);
          case 'cot': {
            const s = bigSin(toRadians(x), guard + 10);
            const c = bigCos(toRadians(x), guard + 10);
            return c.div(s, guard);
          }
          case 'asin':
            return fromRadians(bigAsin(x, guard)).roundDigits(guard);
          case 'acos':
            return fromRadians(bigAcos(x, guard)).roundDigits(guard);
          case 'atan':
            return fromRadians(bigAtan(x, guard)).roundDigits(guard);
          case 'atan2': {
            const yVal = args[0];
            const xVal = args[1];
            const pi = getPi(guard + 16);
            if (xVal.gt(BigDec.ZERO)) return fromRadians(bigAtan(yVal.div(xVal, guard + 16), guard));
            if (xVal.lt(BigDec.ZERO) && yVal.gte(BigDec.ZERO))
              return fromRadians(bigAtan(yVal.div(xVal, guard + 16), guard).add(pi, guard));
            if (xVal.lt(BigDec.ZERO) && yVal.lt(BigDec.ZERO))
              return fromRadians(bigAtan(yVal.div(xVal, guard + 16), guard).sub(pi, guard));
            if (xVal.isZero() && yVal.gt(BigDec.ZERO)) return fromRadians(pi.mul(BigDec.HALF, guard));
            if (xVal.isZero() && yVal.lt(BigDec.ZERO)) return fromRadians(pi.mul(BigDec.HALF, guard).neg());
            return BigDec.ZERO;
          }
          case 'sinh':
            return bigSinh(x, guard);
          case 'cosh':
            return bigCosh(x, guard);
          case 'tanh':
            return bigTanh(x, guard);
          case 'asinh':
            return bigAsinh(x, guard);
          case 'acosh':
            return bigAcosh(x, guard);
          case 'atanh':
            return bigAtanh(x, guard);
          case 'ln':
            return bigLn(x, guard);
          case 'log':
          case 'log10':
            return bigLog10(x, guard);
          case 'log2':
            return bigLog2(x, guard);
          case 'exp':
            return bigExp(x, guard);
          case 'sqrt':
            return bigSqrt(x, guard);
          case 'cbrt':
            return bigNthRoot(x, 3, guard);
          case 'root': {
            const idx = args[1];
            return bigNthRootAny(x, idx, guard);
          }
          case 'abs':
            return x.abs();
          case 'floor':
            return x.floor();
          case 'ceil':
            return x.ceil();
          case 'round':
            return x.roundToInteger();
          case 'sign':
            return new BigDec(BigInt(x.sign()), 0);
          case 'min':
            return args.reduce((a, b) => (a.lte(b) ? a : b));
          case 'max':
            return args.reduce((a, b) => (a.gte(b) ? a : b));
          case 'gamma':
            return bigGamma(x, guard);
          case 'factorial':
            return bigFactorial(x, guard);
          case 'nCr':
            return bigNcr(args[0], args[1], guard);
          case 'nPr':
            return bigNpr(args[0], args[1], guard);
          default:
            throw new Error(`Unknown function "${n.name}" in BigDec evaluator`);
        }
      }
    }
  }

  return evalNode(node);
}

export interface ComplexEvalOutcome {
  value: ComplexBigDec;
  rootMeta?: {
    radicand: ComplexBigDec;
    intIndex?: number;
    realRoot?: BigDec;
    principalComplex?: ComplexBigDec;
    wasNegativeOdd?: boolean;
    wasNegativeEven?: boolean;
  };
}

export function evaluateAstComplexBigDec(
  node: MathNode,
  vars: Record<string, ComplexBigDec | BigDec> = {},
  workDigits = 1060,
  angleMode: AngleMode = 'rad',
): ComplexEvalOutcome {
  const guard = workDigits;
  const { toRadians } = makeAngleHelpers(guard, angleMode);
  let topRootMeta: {
    radicand: ComplexBigDec;
    intIndex?: number;
    realRoot?: BigDec;
    principalComplex?: ComplexBigDec;
    wasNegativeOdd?: boolean;
    wasNegativeEven?: boolean;
  } | undefined;

  function toComplexAngle(z: ComplexBigDec): ComplexBigDec {
    if (angleMode === 'rad') return z;
    if (z.im.isZero()) return cFromReal(toRadians(z.re));
    const pi = getPi(guard + 16);
    const scale = angleMode === 'deg' ? pi.div(new BigDec(180n, 0), guard + 16) : pi.div(new BigDec(200n, 0), guard + 16);
    return { re: z.re.mul(scale, guard), im: z.im.mul(scale, guard) };
  }

  function evalC(n: MathNode, isTopLevel: boolean): ComplexBigDec {
    switch (n.type) {
      case 'number':
        return cFromReal(BigDec.parse(n.value, guard));
      case 'constant':
        return cFromReal(resolveConstantBigDec(n.name, guard));
      case 'imaginary':
        return C_I;
      case 'symbol': {
        const v = vars[n.name];
        if (!v) throw new Error(`Undefined symbol "${n.name}" in numeric evaluation`);
        return 're' in v ? v : cFromReal(v);
      }
      case 'unary': {
        const v = evalC(n.arg, false);
        if (n.op === '-') return cNeg(v);
        if (n.op === '+') return v;
        if (!v.im.isZero()) throw new Error('Factorial of complex numbers requires Gamma function');
        return cFromReal(bigFactorial(v.re, guard));
      }
      case 'binary': {
        const l = evalC(n.left, false);
        const r = evalC(n.right, false);
        switch (n.op) {
          case '+':
            return cAdd(l, r, guard);
          case '-':
          case '=':
            return cSub(l, r, guard);
          case '*':
            return cMul(l, r, guard);
          case '/':
            return cDiv(l, r, guard);
          case 'mod':
            if (!l.im.isZero() || !r.im.isZero()) throw new Error('Modulo is only defined for real numbers');
            return cFromReal(l.re.mod(r.re, guard));
          case '^':
            return cPow(l, r, guard);
        }
      }
      case 'call': {
        const args = n.args.map((a) => evalC(a, false));
        const x = args[0];
        switch (n.name) {
          case 'sqrt': {
            const res = cNthRoot(x, cFromReal(BigDec.TWO), guard);
            if (isTopLevel && x.im.isZero() && x.re.isNegative()) {
              topRootMeta = {
                radicand: x,
                intIndex: 2,
                principalComplex: res.principal,
                wasNegativeEven: true,
              };
            }
            return res.principal;
          }
          case 'cbrt': {
            const res = cNthRoot(x, cFromReal(new BigDec(3n, 0)), guard);
            if (isTopLevel && (res.wasNegativeOdd || res.wasNegativeEven)) {
              topRootMeta = {
                radicand: x,
                intIndex: res.intIndex,
                realRoot: res.realRoot,
                principalComplex: res.principal,
                wasNegativeOdd: res.wasNegativeOdd,
                wasNegativeEven: res.wasNegativeEven,
              };
            }
            if (res.wasNegativeOdd && res.realRoot) {
              return cFromReal(res.realRoot);
            }
            return res.principal;
          }
          case 'root': {
            const idx = args[1];
            const res = cNthRoot(x, idx, guard);
            if (isTopLevel && (!cIsReal(res.principal) || res.wasNegativeOdd || res.wasNegativeEven)) {
              topRootMeta = {
                radicand: x,
                intIndex: res.intIndex,
                realRoot: res.realRoot,
                principalComplex: res.principal,
                wasNegativeOdd: res.wasNegativeOdd,
                wasNegativeEven: res.wasNegativeEven,
              };
            }
            if (res.wasNegativeOdd && res.realRoot) {
              return cFromReal(res.realRoot);
            }
            return res.principal;
          }
          case 'sin':
            return cSin(toComplexAngle(x), guard);
          case 'cos':
            return cCos(toComplexAngle(x), guard);
          case 'tan':
            return cTan(toComplexAngle(x), guard);
          case 'csc':
            return cDiv(C_ONE, cSin(toComplexAngle(x), guard + 10), guard);
          case 'sec':
            return cDiv(C_ONE, cCos(toComplexAngle(x), guard + 10), guard);
          case 'cot':
            return cDiv(cCos(toComplexAngle(x), guard + 10), cSin(toComplexAngle(x), guard + 10), guard);
          case 'exp':
            return cExp(x, guard);
          case 'ln':
            return cLn(x, guard);
          case 'log':
          case 'log10':
            return cDiv(cLn(x, guard + 12), cFromReal(bigLn(new BigDec(10n, 0), guard + 12)), guard);
          case 'log2':
            return cDiv(cLn(x, guard + 12), cFromReal(bigLn(BigDec.TWO, guard + 12)), guard);
          case 'abs':
            return cFromReal(cAbs(x, guard));
          default:
            if (args.every((a) => a.im.isZero())) {
              const realVal = evaluateAstBigDec(n, {}, guard, angleMode);
              return cFromReal(realVal);
            }
            throw new Error(`Complex evaluation is not supported for "${n.name}"`);
        }
      }
    }
  }

  const value = evalC(node, true);
  return { value, rootMeta: topRootMeta };
}

export function runBigDecEvaluation(
  node: MathNode,
  precisionDigits: number,
  angleMode: AngleMode,
): BigDecResult {
  const start = performance.now();
  const clampedDigits = Math.max(15, Math.min(1000, precisionDigits));
  // Allocate generous guard digits (minimum 80 for fast short checks, up to 1060 for 1000-digit checks)
  const workDigits = Math.min(1060, Math.max(80, clampedDigits + 60));

  const outcome = evaluateAstComplexBigDec(node, {}, workDigits, angleMode);
  const { value, rootMeta } = outcome;
  const elapsedMs = Math.max(0.1, performance.now() - start);

  // Case 1: Negative-odd root (e.g. ³√(-8) = -2): return exact Real Root as primary AND attach complex principal metadata
  if (rootMeta?.wasNegativeOdd && rootMeta.realRoot) {
    const realVal = rootMeta.realRoot;
    const full = realVal.format(clampedDigits, false);
    const grouped = realVal.format(clampedDigits, true);
    const notations = realVal.formatNotations(clampedDigits);
    const complexInfo = buildComplexMetadata(
      rootMeta.principalComplex ?? value,
      clampedDigits,
      workDigits,
      rootMeta,
    );
    return {
      formatted: full.formatted,
      fullDigits: full.formatted,
      grouped: grouped.grouped,
      significand: full.significand,
      exponent: full.exponent,
      isExactInteger: realVal.isInteger(),
      precisionDigits: clampedDigits,
      elapsedMs,
      scientificFormatted: notations.scientificFormatted,
      scientificGrouped: notations.scientificGrouped,
      scientificE: notations.scientificE,
      scientificLatex: notations.scientificLatex,
      engineeringFormatted: notations.engineeringFormatted,
      engineeringLatex: notations.engineeringLatex,
      standardFormatted: notations.standardFormatted,
      standardGrouped: notations.standardGrouped,
      complex: complexInfo,
    };
  }

  // Case 2: Non-real complex value (e.g. ¹⁰⁰√(-16), √(-4), 3 + 4i)
  if (!cIsReal(value, -clampedDigits)) {
    const complexInfo = buildComplexMetadata(value, clampedDigits, workDigits, rootMeta);
    const rePrimary = value.re.format(clampedDigits, false);
    return {
      formatted: complexInfo.rectangularFormatted,
      fullDigits: complexInfo.rectangularFormatted,
      grouped: complexInfo.rectangularGrouped,
      significand: rePrimary.significand,
      exponent: rePrimary.exponent,
      isExactInteger: false,
      precisionDigits: clampedDigits,
      elapsedMs,
      complex: complexInfo,
    };
  }

  // Case 3: Standard pure real value
  const val = value.re;
  const full = val.format(clampedDigits, false);
  const grouped = val.format(clampedDigits, true);
  const notations = val.formatNotations(clampedDigits);

  return {
    formatted: full.formatted,
    fullDigits: full.formatted,
    grouped: grouped.grouped,
    significand: full.significand,
    exponent: full.exponent,
    isExactInteger: val.isInteger(),
    precisionDigits: clampedDigits,
    elapsedMs,
    scientificFormatted: notations.scientificFormatted,
    scientificGrouped: notations.scientificGrouped,
    scientificE: notations.scientificE,
    scientificLatex: notations.scientificLatex,
    engineeringFormatted: notations.engineeringFormatted,
    engineeringLatex: notations.engineeringLatex,
    standardFormatted: notations.standardFormatted,
    standardGrouped: notations.standardGrouped,
  };
}
