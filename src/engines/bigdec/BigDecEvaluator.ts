import { AngleMode, BigDecResult, ConstantId, MathNode } from '../../types/math';
import { BigDec } from './BigDec';
import {
  buildComplexMetadata,
  C_I,
  C_ONE,
  cAbs,
  cAdd,
  cDiv,
  cExp,
  cFromReal,
  cIsReal,
  cLn,
  cMul,
  cNeg,
  cNthRoot,
  ComplexBigDec,
  cPow,
  cSub,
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
  bigSinCos,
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
    const pi = getPi(guard + 32);
    if (angleMode === 'deg') {
      return angle.mul(pi, guard + 32).div(new BigDec(180n, 0), guard + 32);
    }
    return angle.mul(pi, guard + 32).div(new BigDec(200n, 0), guard + 32);
  }

  function fromRadians(rad: BigDec): BigDec {
    if (angleMode === 'rad') return rad;
    const pi = getPi(guard + 32);
    if (angleMode === 'deg') {
      return rad.mul(new BigDec(180n, 0), guard + 32).div(pi, guard + 32);
    }
    return rad.mul(new BigDec(200n, 0), guard + 32).div(pi, guard + 32);
  }

  return { toRadians, fromRadians };
}

function evalTrigSinCosBigDec(
  angle: BigDec,
  guard: number,
  angleMode: AngleMode,
): { sin: BigDec; cos: BigDec } {
  if (angleMode === 'rad') {
    return bigSinCos(angle, guard);
  }

  const turnVal = angleMode === 'deg' ? 360n : 400n;
  const halfVal = turnVal / 2n; // 180 or 200
  const quarterVal = turnVal / 4n; // 90 or 100
  const threeQuarterVal = quarterVal * 3n; // 270 or 300

  const turnBD = new BigDec(turnVal, 0);
  const halfBD = new BigDec(halfVal, 0);
  const quarterBD = new BigDec(quarterVal, 0);
  const halfQuarterBD = new BigDec(quarterVal / 2n, 0); // 45 or 50
  const threeQuarterBD = new BigDec(threeQuarterVal, 0);

  const xMag = Math.max(0, angle.orderOfMagnitude());
  const redGuard = guard + 32 + xMag;
  const q = angle.div(turnBD, redGuard).floor();
  let r = angle.sub(q.mul(turnBD, redGuard), redGuard);
  if (r.isNegative()) r = r.add(turnBD, redGuard);
  if (r.gte(turnBD)) r = r.sub(turnBD, redGuard);

  // Exact quadrant axis values (0, 90, 180, 270 deg | 0, 100, 200, 300 grad)
  if (r.isZero()) return { sin: BigDec.ZERO, cos: BigDec.ONE };
  if (r.eq(quarterBD)) return { sin: BigDec.ONE, cos: BigDec.ZERO };
  if (r.eq(halfBD)) return { sin: BigDec.ZERO, cos: BigDec.NEG_ONE };
  if (r.eq(threeQuarterBD)) return { sin: BigDec.NEG_ONE, cos: BigDec.ZERO };

  let rFolded: BigDec;
  let sinSign = 1;
  let cosSign = 1;
  if (r.lt(quarterBD)) {
    rFolded = r;
  } else if (r.lt(halfBD)) {
    rFolded = halfBD.sub(r, redGuard);
    cosSign = -1;
  } else if (r.lt(threeQuarterBD)) {
    rFolded = r.sub(halfBD, redGuard);
    sinSign = -1;
    cosSign = -1;
  } else {
    rFolded = turnBD.sub(r, redGuard);
    sinSign = -1;
  }

  const trigGuard = guard + 32;
  const pi = getPi(trigGuard + 16);
  let sinAbs: BigDec;
  let cosAbs: BigDec;

  if (rFolded.gt(halfQuarterBD)) {
    const delta = quarterBD.sub(rFolded, redGuard);
    const rad = delta.mul(pi, trigGuard + 16).div(halfBD, trigGuard + 16);
    const sc = bigSinCos(rad, trigGuard);
    sinAbs = sc.cos;
    cosAbs = sc.sin;
  } else {
    const rad = rFolded.mul(pi, trigGuard + 16).div(halfBD, trigGuard + 16);
    const sc = bigSinCos(rad, trigGuard);
    sinAbs = sc.sin;
    cosAbs = sc.cos;
  }

  return {
    sin: (sinSign < 0 ? sinAbs.neg() : sinAbs).roundDigits(guard),
    cos: (cosSign < 0 ? cosAbs.neg() : cosAbs).roundDigits(guard),
  };
}

function evalRealTrigBigDec(
  fnName: 'sin' | 'cos' | 'tan' | 'csc' | 'sec' | 'cot',
  angle: BigDec,
  guard: number,
  angleMode: AngleMode,
): BigDec {
  if (fnName === 'sin') {
    return evalTrigSinCosBigDec(angle, guard, angleMode).sin;
  }
  if (fnName === 'cos') {
    return evalTrigSinCosBigDec(angle, guard, angleMode).cos;
  }
  const { sin, cos } = evalTrigSinCosBigDec(angle, guard + 16, angleMode);
  if (fnName === 'tan') {
    if (cos.isZero() || cos.abs().orderOfMagnitude() < -(guard - 4)) {
      throw new Error('Tangent pole: cos(x) is zero');
    }
    return sin.div(cos, guard + 16).roundDigits(guard);
  }
  if (fnName === 'csc') {
    if (sin.isZero() || sin.abs().orderOfMagnitude() < -(guard - 4)) {
      throw new Error('Cosecant pole: sin(x) is zero');
    }
    return BigDec.ONE.div(sin, guard + 16).roundDigits(guard);
  }
  if (fnName === 'sec') {
    if (cos.isZero() || cos.abs().orderOfMagnitude() < -(guard - 4)) {
      throw new Error('Secant pole: cos(x) is zero');
    }
    return BigDec.ONE.div(cos, guard + 16).roundDigits(guard);
  }
  // cot
  if (sin.isZero() || sin.abs().orderOfMagnitude() < -(guard - 4)) {
    throw new Error('Cotangent pole: sin(x) is zero');
  }
  return cos.div(sin, guard + 16).roundDigits(guard);
}

function parseExactRationalNode(node: MathNode): { num: bigint; den: bigint } | null {
  if (node.type === 'number' && /^-?\d+$/.test(node.value)) {
    return { num: BigInt(node.value), den: 1n };
  }
  if (node.type === 'unary' && node.op === '-') {
    const inner = parseExactRationalNode(node.arg);
    return inner ? { num: -inner.num, den: inner.den } : null;
  }
  if (node.type === 'binary' && node.op === '/') {
    const l = parseExactRationalNode(node.left);
    const r = parseExactRationalNode(node.right);
    if (l && r && r.num !== 0n) {
      return { num: l.num * r.den, den: l.den * r.num };
    }
  }
  return null;
}

function extractPiRationalMultiple(node: MathNode): { num: bigint; den: bigint } | null {
  if (node.type === 'number' && node.value === '0') return { num: 0n, den: 1n };
  if (node.type === 'constant' && node.name === 'pi') return { num: 1n, den: 1n };
  if (node.type === 'constant' && node.name === 'tau') return { num: 2n, den: 1n };
  if (node.type === 'unary' && node.op === '-') {
    const inner = extractPiRationalMultiple(node.arg);
    return inner ? { num: -inner.num, den: inner.den } : null;
  }
  if (node.type === 'binary') {
    if (node.op === '+' || node.op === '-') {
      const l = extractPiRationalMultiple(node.left);
      const r = extractPiRationalMultiple(node.right);
      if (l && r) {
        const num = node.op === '+' ? l.num * r.den + r.num * l.den : l.num * r.den - r.num * l.den;
        return { num, den: l.den * r.den };
      }
    }
    if (node.op === '*') {
      const lr = parseExactRationalNode(node.left);
      const rm = extractPiRationalMultiple(node.right);
      if (lr && rm) return { num: lr.num * rm.num, den: lr.den * rm.den };
      const rr = parseExactRationalNode(node.right);
      const lm = extractPiRationalMultiple(node.left);
      if (rr && lm) return { num: rr.num * lm.num, den: rr.den * lm.den };
    }
    if (node.op === '/') {
      const lm = extractPiRationalMultiple(node.left);
      const rr = parseExactRationalNode(node.right);
      if (lm && rr && rr.num !== 0n) {
        return { num: lm.num * rr.den, den: lm.den * rr.num };
      }
    }
  }
  return null;
}

function evalExactRadPiAxis(
  fnName: 'sin' | 'cos' | 'tan' | 'csc' | 'sec' | 'cot',
  argNode: MathNode,
): BigDec | null {
  const mult = extractPiRationalMultiple(argNode);
  if (!mult || mult.den === 0n) return null;
  const twoNum = mult.num * 2n;
  if (twoNum % mult.den !== 0n) return null;
  let q = (twoNum / mult.den) % 4n;
  if (q < 0n) q += 4n;
  if (q === 0n) {
    if (fnName === 'sin' || fnName === 'tan') return BigDec.ZERO;
    if (fnName === 'cos' || fnName === 'sec') return BigDec.ONE;
    throw new Error(`${fnName === 'csc' ? 'Cosecant' : 'Cotangent'} pole: sin(x) is zero`);
  }
  if (q === 1n) {
    if (fnName === 'sin' || fnName === 'csc') return BigDec.ONE;
    if (fnName === 'cos' || fnName === 'cot') return BigDec.ZERO;
    throw new Error(`${fnName === 'tan' ? 'Tangent' : 'Secant'} pole: cos(x) is zero`);
  }
  if (q === 2n) {
    if (fnName === 'sin' || fnName === 'tan') return BigDec.ZERO;
    if (fnName === 'cos' || fnName === 'sec') return BigDec.NEG_ONE;
    throw new Error(`${fnName === 'csc' ? 'Cosecant' : 'Cotangent'} pole: sin(x) is zero`);
  }
  // q === 3n
  if (fnName === 'sin' || fnName === 'csc') return BigDec.NEG_ONE;
  if (fnName === 'cos' || fnName === 'cot') return BigDec.ZERO;
  throw new Error(`${fnName === 'tan' ? 'Tangent' : 'Secant'} pole: cos(x) is zero`);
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
          case 'cos':
          case 'tan':
          case 'csc':
          case 'sec':
          case 'cot': {
            if (angleMode === 'rad' && n.args.length === 1) {
              const exactPi = evalExactRadPiAxis(n.name, n.args[0]);
              if (exactPi !== null) return exactPi;
            }
            return evalRealTrigBigDec(n.name, x, guard, angleMode);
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
          case 'cos':
          case 'tan':
          case 'csc':
          case 'sec':
          case 'cot': {
            if (x.im.isZero()) {
              if (angleMode === 'rad' && n.args.length === 1) {
                const exactPi = evalExactRadPiAxis(n.name, n.args[0]);
                if (exactPi !== null) return cFromReal(exactPi);
              }
              return cFromReal(evalRealTrigBigDec(n.name, x.re, guard, angleMode));
            }
            const sc = evalTrigSinCosBigDec(x.re, guard + 16, angleMode);
            const imRad = toRadians(x.im);
            const ch = bigCosh(imRad, guard + 16);
            const sh = bigSinh(imRad, guard + 16);
            const sinZ: ComplexBigDec = {
              re: sc.sin.mul(ch, guard + 16).roundDigits(guard),
              im: sc.cos.mul(sh, guard + 16).roundDigits(guard),
            };
            const cosZ: ComplexBigDec = {
              re: sc.cos.mul(ch, guard + 16).roundDigits(guard),
              im: sc.sin.mul(sh, guard + 16).neg().roundDigits(guard),
            };
            if (n.name === 'sin') return sinZ;
            if (n.name === 'cos') return cosZ;
            if (n.name === 'tan') return cDiv(sinZ, cosZ, guard);
            if (n.name === 'csc') return cDiv(C_ONE, sinZ, guard);
            if (n.name === 'sec') return cDiv(C_ONE, cosZ, guard);
            return cDiv(cosZ, sinZ, guard);
          }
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
      angleMode,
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
    const complexInfo = buildComplexMetadata(value, clampedDigits, workDigits, angleMode, rootMeta);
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
