import { MathNode } from '../../types/math';
import { evaluateAstBigDec } from '../bigdec/BigDecEvaluator';
import { astToLatex, astToText, compileFastEvaluator } from '../parser/Parser';
import {
  BigRational,
  expandAst,
  extractUnivariatePoly,
  nodeToRational,
  polyToAst,
  polynomialDivision,
  simplifyAst,
} from './Simplify';

/**
 * Symbolic Differentiation with full Chain Rule, Product Rule, Quotient Rule, and Power Rule.
 */
export function differentiateAst(node: MathNode, variable = 'x'): MathNode {
  const diff = rawDiff(node, variable);
  return simplifyAst(diff);
}

export function rawDiff(node: MathNode, v: string): MathNode {
  switch (node.type) {
    case 'number':
    case 'constant':
    case 'imaginary':
      return { type: 'number', value: '0' };
    case 'symbol':
      return { type: 'number', value: node.name === v ? '1' : '0' };
    case 'unary':
      if (node.op === '-') return { type: 'unary', op: '-', arg: rawDiff(node.arg, v) };
      if (node.op === '+') return rawDiff(node.arg, v);
      return { type: 'number', value: '0' };
    case 'binary': {
      const f = node.left;
      const g = node.right;
      const df = rawDiff(f, v);
      const dg = rawDiff(g, v);

      if (node.op === '+' || node.op === '-') {
        return { type: 'binary', op: node.op, left: df, right: dg };
      }
      if (node.op === '*') {
        return {
          type: 'binary',
          op: '+',
          left: { type: 'binary', op: '*', left: df, right: g },
          right: { type: 'binary', op: '*', left: f, right: dg },
        };
      }
      if (node.op === '/') {
        return {
          type: 'binary',
          op: '/',
          left: {
            type: 'binary',
            op: '-',
            left: { type: 'binary', op: '*', left: df, right: g },
            right: { type: 'binary', op: '*', left: f, right: dg },
          },
          right: { type: 'binary', op: '^', left: g, right: { type: 'number', value: '2' } },
        };
      }
      if (node.op === '^') {
        const gConst = !dependsOn(g, v);
        const fConst = !dependsOn(f, v);
        if (gConst) {
          return {
            type: 'binary',
            op: '*',
            left: {
              type: 'binary',
              op: '*',
              left: g,
              right: {
                type: 'binary',
                op: '^',
                left: f,
                right: { type: 'binary', op: '-', left: g, right: { type: 'number', value: '1' } },
              },
            },
            right: df,
          };
        }
        if (fConst) {
          return {
            type: 'binary',
            op: '*',
            left: {
              type: 'binary',
              op: '*',
              left: node,
              right: { type: 'call', name: 'ln', args: [f] },
            },
            right: dg,
          };
        }
        // Generalized power rule: d/dx (f^g) = f^g * (g' ln(f) + g * f'/f)
        return {
          type: 'binary',
          op: '*',
          left: node,
          right: {
            type: 'binary',
            op: '+',
            left: { type: 'binary', op: '*', left: dg, right: { type: 'call', name: 'ln', args: [f] } },
            right: {
              type: 'binary',
              op: '*',
              left: g,
              right: { type: 'binary', op: '/', left: df, right: f },
            },
          },
        };
      }
      return { type: 'number', value: '0' };
    }
    case 'call': {
      const u = node.args[0];
      if (!u) return { type: 'number', value: '0' };
      const du = rawDiff(u, v);
      let outer: MathNode;

      switch (node.name) {
        case 'sin':
          outer = { type: 'call', name: 'cos', args: [u] };
          break;
        case 'cos':
          outer = { type: 'unary', op: '-', arg: { type: 'call', name: 'sin', args: [u] } };
          break;
        case 'tan':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: { type: 'binary', op: '^', left: { type: 'call', name: 'cos', args: [u] }, right: { type: 'number', value: '2' } },
          };
          break;
        case 'cot':
          outer = {
            type: 'unary',
            op: '-',
            arg: {
              type: 'binary',
              op: '/',
              left: { type: 'number', value: '1' },
              right: { type: 'binary', op: '^', left: { type: 'call', name: 'sin', args: [u] }, right: { type: 'number', value: '2' } },
            },
          };
          break;
        case 'sec':
          outer = {
            type: 'binary',
            op: '*',
            left: { type: 'call', name: 'sec', args: [u] },
            right: { type: 'call', name: 'tan', args: [u] },
          };
          break;
        case 'csc':
          outer = {
            type: 'unary',
            op: '-',
            arg: {
              type: 'binary',
              op: '*',
              left: { type: 'call', name: 'csc', args: [u] },
              right: { type: 'call', name: 'cot', args: [u] },
            },
          };
          break;
        case 'asin':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: {
              type: 'call',
              name: 'sqrt',
              args: [{ type: 'binary', op: '-', left: { type: 'number', value: '1' }, right: { type: 'binary', op: '^', left: u, right: { type: 'number', value: '2' } } }],
            },
          };
          break;
        case 'acos':
          outer = {
            type: 'unary',
            op: '-',
            arg: {
              type: 'binary',
              op: '/',
              left: { type: 'number', value: '1' },
              right: {
                type: 'call',
                name: 'sqrt',
                args: [{ type: 'binary', op: '-', left: { type: 'number', value: '1' }, right: { type: 'binary', op: '^', left: u, right: { type: 'number', value: '2' } } }],
              },
            },
          };
          break;
        case 'atan':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: { type: 'binary', op: '+', left: { type: 'number', value: '1' }, right: { type: 'binary', op: '^', left: u, right: { type: 'number', value: '2' } } },
          };
          break;
        case 'sinh':
          outer = { type: 'call', name: 'cosh', args: [u] };
          break;
        case 'cosh':
          outer = { type: 'call', name: 'sinh', args: [u] };
          break;
        case 'tanh':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: { type: 'binary', op: '^', left: { type: 'call', name: 'cosh', args: [u] }, right: { type: 'number', value: '2' } },
          };
          break;
        case 'asinh':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: {
              type: 'call',
              name: 'sqrt',
              args: [{ type: 'binary', op: '+', left: { type: 'binary', op: '^', left: u, right: { type: 'number', value: '2' } }, right: { type: 'number', value: '1' } }],
            },
          };
          break;
        case 'acosh':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: {
              type: 'call',
              name: 'sqrt',
              args: [{ type: 'binary', op: '-', left: { type: 'binary', op: '^', left: u, right: { type: 'number', value: '2' } }, right: { type: 'number', value: '1' } }],
            },
          };
          break;
        case 'atanh':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: { type: 'binary', op: '-', left: { type: 'number', value: '1' }, right: { type: 'binary', op: '^', left: u, right: { type: 'number', value: '2' } } },
          };
          break;
        case 'exp':
          outer = { type: 'call', name: 'exp', args: [u] };
          break;
        case 'ln':
          outer = { type: 'binary', op: '/', left: { type: 'number', value: '1' }, right: u };
          break;
        case 'log':
        case 'log10':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: { type: 'binary', op: '*', left: u, right: { type: 'call', name: 'ln', args: [{ type: 'number', value: '10' }] } },
          };
          break;
        case 'log2':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: { type: 'binary', op: '*', left: u, right: { type: 'call', name: 'ln', args: [{ type: 'number', value: '2' }] } },
          };
          break;
        case 'sqrt':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: { type: 'binary', op: '*', left: { type: 'number', value: '2' }, right: { type: 'call', name: 'sqrt', args: [u] } },
          };
          break;
        case 'cbrt':
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: {
              type: 'binary',
              op: '*',
              left: { type: 'number', value: '3' },
              right: { type: 'binary', op: '^', left: { type: 'call', name: 'cbrt', args: [u] }, right: { type: 'number', value: '2' } },
            },
          };
          break;
        case 'root': {
          const n = node.args[1];
          if (!n) return { type: 'call', name: 'diff', args: [node, { type: 'symbol', name: v }] };
          if (dependsOn(n, v)) {
            return rawDiff(
              {
                type: 'binary',
                op: '^',
                left: u,
                right: { type: 'binary', op: '/', left: { type: 'number', value: '1' }, right: n },
              },
              v,
            );
          }
          const nMinus1 = simplifyAst({ type: 'binary', op: '-', left: n, right: { type: 'number', value: '1' } });
          outer = {
            type: 'binary',
            op: '/',
            left: { type: 'number', value: '1' },
            right: {
              type: 'binary',
              op: '*',
              left: n,
              right: { type: 'binary', op: '^', left: { type: 'call', name: 'root', args: [u, n] }, right: nMinus1 },
            },
          };
          break;
        }
        case 'abs':
          outer = { type: 'binary', op: '/', left: u, right: { type: 'call', name: 'abs', args: [u] } };
          break;
        default:
          return { type: 'call', name: 'diff', args: [node, { type: 'symbol', name: v }] };
      }

      return { type: 'binary', op: '*', left: outer, right: du };
    }
  }
}

export function dependsOn(node: MathNode, v: string): boolean {
  switch (node.type) {
    case 'symbol':
      return node.name === v;
    case 'unary':
      return dependsOn(node.arg, v);
    case 'binary':
      return dependsOn(node.left, v) || dependsOn(node.right, v);
    case 'call':
      return node.args.some((a) => dependsOn(a, v));
    default:
      return false;
  }
}

export interface USubstitutionMatch {
  uNode: MathNode;
  duNode: MathNode;
  integrandInU: MathNode;
  antiInU: MathNode;
  result: MathNode;
}

export interface IntegrationByPartsMatch {
  uNode: MathNode;
  dvNode: MathNode;
  duNode: MathNode;
  vNode: MathNode;
  stages: Array<{ u: MathNode; du: MathNode; dv: MathNode; v: MathNode }>;
  result: MathNode;
}

export interface PartialFractionsMatch {
  quotientAst: MathNode | null;
  terms: Array<{ coeff: BigRational; root: BigRational; termAst: MathNode }>;
  result: MathNode;
}

/**
 * Symbolic Antiderivative Engine: handles polynomials, rational x^-1, linear substitutions,
 * trig, hyperbolic, inverse trig, exponential, logarithmic, general u-substitution,
 * multi-step LIATE integration by parts, and quadratic partial fractions.
 */
export function integrateAst(node: MathNode, variable = 'x'): MathNode | null {
  const s = simplifyAst(node);
  const res = rawIntegrate(s, variable, 0);
  return res ? simplifyAst(res) : null;
}

function rawIntegrate(node: MathNode, v: string, depth = 0): MathNode | null {
  if (depth > 6) return null;

  if (!dependsOn(node, v)) {
    return { type: 'binary', op: '*', left: node, right: { type: 'symbol', name: v } };
  }

  // Try polynomial integration directly
  const poly = extractUnivariatePoly(node, v);
  if (poly) {
    const intCoeffs: BigRational[] = [BigRational.ZERO];
    for (let d = 0; d < poly.length; d++) {
      intCoeffs.push(poly[d].div(new BigRational(BigInt(d + 1), 1n)));
    }
    return polyToAst(intCoeffs, v);
  }

  if (node.type === 'unary' && node.op === '-') {
    const inner = rawIntegrate(node.arg, v, depth + 1);
    return inner ? { type: 'unary', op: '-', arg: inner } : null;
  }

  if (node.type === 'binary' && (node.op === '+' || node.op === '-')) {
    const l = rawIntegrate(node.left, v, depth + 1);
    const r = rawIntegrate(node.right, v, depth + 1);
    if (!l || !r) return null;
    return { type: 'binary', op: node.op, left: l, right: r };
  }

  // Constant multiple c * f(x) or product rules
  if (node.type === 'binary' && node.op === '*') {
    if (!dependsOn(node.left, v)) {
      const r = rawIntegrate(node.right, v, depth + 1);
      return r ? { type: 'binary', op: '*', left: node.left, right: r } : null;
    }
    if (!dependsOn(node.right, v)) {
      const l = rawIntegrate(node.left, v, depth + 1);
      return l ? { type: 'binary', op: '*', left: node.right, right: l } : null;
    }

    // Try u-substitution on products like x*exp(x^2), x*cos(x^2), sin(x)*cos(x)
    const uSub = tryUSubstitution(node, v, depth);
    if (uSub) return uSub.result;

    // Integration by parts: P(x) * exp(a*x+b), P(x) * sin/cos(a*x+b), P(x) * ln(x)
    const byParts = tryIntegrationByParts(node, v);
    if (byParts) return byParts.result;
  }

  // Division P(x)/Q(x), c/f(x), or u-substitution fractions like ln(x)/x, exp(x)/(1+exp(x))
  if (node.type === 'binary' && node.op === '/') {
    if (!dependsOn(node.right, v)) {
      const l = rawIntegrate(node.left, v, depth + 1);
      return l ? { type: 'binary', op: '/', left: l, right: node.right } : null;
    }

    // Check 1 / cos(a*x+b)^2 = sec(a*x+b)^2 and 1 / sin(a*x+b)^2 = csc(a*x+b)^2
    if (!dependsOn(node.left, v) && node.right.type === 'binary' && node.right.op === '^') {
      const base = node.right.left;
      const expRat = nodeToRational(node.right.right);
      if (expRat && expRat.num === 2n && expRat.den === 1n && base.type === 'call' && base.args.length === 1) {
        const lin = extractLinearCoeff(base.args[0], v);
        if (lin && !lin.a.isZero()) {
          const coeff = { type: 'binary' as const, op: '/' as const, left: node.left, right: lin.a.toNode() };
          if (base.name === 'cos') {
            return { type: 'binary', op: '*', left: coeff, right: { type: 'call', name: 'tan', args: [base.args[0]] } };
          }
          if (base.name === 'sin') {
            return {
              type: 'unary',
              op: '-',
              arg: { type: 'binary', op: '*', left: coeff, right: { type: 'call', name: 'cot', args: [base.args[0]] } },
            };
          }
        }
      }
    }

    // c / sqrt(a^2 - x^2) -> c * asin(x / a)
    if (!dependsOn(node.left, v) && node.right.type === 'call' && node.right.name === 'sqrt' && node.right.args.length === 1) {
      const radPoly = extractUnivariatePoly(node.right.args[0], v);
      if (radPoly && radPoly.length === 3 && radPoly[1].isZero() && radPoly[0].num > 0n && radPoly[2].num < 0n) {
        const k2 = radPoly[0];
        const m2 = radPoly[2].neg();
        if (m2.isOne()) {
          const aRat = rationalSqrt(k2);
          const inner: MathNode = aRat
            ? { type: 'binary', op: '/', left: { type: 'symbol', name: v }, right: aRat.toNode() }
            : { type: 'binary', op: '/', left: { type: 'symbol', name: v }, right: { type: 'call', name: 'sqrt', args: [k2.toNode()] } };
          return { type: 'binary', op: '*', left: node.left, right: { type: 'call', name: 'asin', args: [inner] } };
        }
      }
    }

    // Rational functions P(x) / Q(x)
    const pf = tryPartialFractions(node, v);
    if (pf) return pf.result;

    if (!dependsOn(node.left, v)) {
      const c = node.left;
      // c / x -> c * ln|x|
      if (node.right.type === 'symbol' && node.right.name === v) {
        return { type: 'binary', op: '*', left: c, right: { type: 'call', name: 'ln', args: [{ type: 'call', name: 'abs', args: [node.right] }] } };
      }
      // c / (a*x + b)
      const lin = extractLinearCoeff(node.right, v);
      if (lin && !lin.a.isZero()) {
        return {
          type: 'binary',
          op: '*',
          left: { type: 'binary', op: '/', left: c, right: lin.a.toNode() },
          right: { type: 'call', name: 'ln', args: [{ type: 'call', name: 'abs', args: [node.right] }] },
        };
      }
      // c / x^n -> (c/(1-n)) * x^(1-n)
      if (node.right.type === 'binary' && node.right.op === '^' && node.right.left.type === 'symbol' && node.right.left.name === v) {
        const expRat = nodeToRational(node.right.right);
        if (expRat && !expRat.isOne()) {
          const newExp = BigRational.ONE.sub(expRat);
          return {
            type: 'binary',
            op: '*',
            left: { type: 'binary', op: '/', left: c, right: newExp.toNode() },
            right: { type: 'binary', op: '^', left: { type: 'symbol', name: v }, right: newExp.toNode() },
          };
        }
      }
      // c / (a*x^2 + k) with a > 0, k > 0 -> (c / sqrt(a*k)) * atan(x * sqrt(a/k))
      const denPoly = extractUnivariatePoly(node.right, v);
      if (denPoly && denPoly.length === 3 && denPoly[1].isZero() && denPoly[0].num > 0n && denPoly[2].num > 0n) {
        const k = denPoly[0];
        const a = denPoly[2];
        const ak = a.mul(k);
        const aOverK = a.div(k);
        const akSqrt = rationalSqrt(ak);
        const ratioSqrt = rationalSqrt(aOverK);
        const scaleNode: MathNode = akSqrt
          ? { type: 'binary', op: '/', left: c, right: akSqrt.toNode() }
          : { type: 'binary', op: '/', left: c, right: { type: 'call', name: 'sqrt', args: [ak.toNode()] } };
        const argNode: MathNode = ratioSqrt
          ? simplifyAst({ type: 'binary', op: '*', left: ratioSqrt.toNode(), right: { type: 'symbol', name: v } })
          : {
              type: 'binary',
              op: '*',
              left: { type: 'call', name: 'sqrt', args: [aOverK.toNode()] },
              right: { type: 'symbol', name: v },
            };
        return {
          type: 'binary',
          op: '*',
          left: scaleNode,
          right: { type: 'call', name: 'atan', args: [argNode] },
        };
      }
    }

    // General u-substitution on fractions (e.g., sin(x)/cos(x), ln(x)/x, exp(x)/(1+exp(x)), x/(x^2+1))
    const uSubFrac = tryUSubstitution(node, v, depth);
    if (uSubFrac) return uSubFrac.result;
  }

  // Powers: x^n, (ax+b)^n, e^(ax+b), c^(ax+b), sec(ax+b)^2, csc(ax+b)^2
  if (node.type === 'binary' && node.op === '^') {
    if (node.left.type === 'symbol' && node.left.name === v && !dependsOn(node.right, v)) {
      const nRat = nodeToRational(node.right);
      if (nRat && nRat.num === -1n && nRat.den === 1n) {
        return { type: 'call', name: 'ln', args: [{ type: 'call', name: 'abs', args: [{ type: 'symbol', name: v }] }] };
      }
      const nPlus1 = simplifyAst({ type: 'binary', op: '+', left: node.right, right: { type: 'number', value: '1' } });
      return {
        type: 'binary',
        op: '/',
        left: { type: 'binary', op: '^', left: { type: 'symbol', name: v }, right: nPlus1 },
        right: nPlus1,
      };
    }

    // (a*x + b)^n for rational/constant n != -1
    if (!dependsOn(node.right, v)) {
      const lin = extractLinearCoeff(node.left, v);
      if (lin && !lin.a.isZero()) {
        const nRat = nodeToRational(node.right);
        if (nRat && nRat.num === -1n && nRat.den === 1n) {
          return {
            type: 'binary',
            op: '/',
            left: { type: 'call', name: 'ln', args: [{ type: 'call', name: 'abs', args: [node.left] }] },
            right: lin.a.toNode(),
          };
        }
        const nPlus1 = simplifyAst({ type: 'binary', op: '+', left: node.right, right: { type: 'number', value: '1' } });
        return {
          type: 'binary',
          op: '/',
          left: { type: 'binary', op: '^', left: node.left, right: nPlus1 },
          right: { type: 'binary', op: '*', left: lin.a.toNode(), right: nPlus1 },
        };
      }
    }

    // sec(a*x+b)^2 or csc(a*x+b)^2
    const expRat = nodeToRational(node.right);
    if (expRat && expRat.num === 2n && expRat.den === 1n && node.left.type === 'call' && node.left.args.length === 1) {
      const lin = extractLinearCoeff(node.left.args[0], v);
      if (lin && !lin.a.isZero()) {
        const invA = BigRational.ONE.div(lin.a).toNode();
        if (node.left.name === 'sec') {
          return { type: 'binary', op: '*', left: invA, right: { type: 'call', name: 'tan', args: [node.left.args[0]] } };
        }
        if (node.left.name === 'csc') {
          return {
            type: 'unary',
            op: '-',
            arg: { type: 'binary', op: '*', left: invA, right: { type: 'call', name: 'cot', args: [node.left.args[0]] } },
          };
        }
      }
    }

    // e^(a*x + b)
    if (node.left.type === 'constant' && node.left.name === 'e') {
      const lin = extractLinearCoeff(node.right, v);
      if (lin && !lin.a.isZero()) {
        return { type: 'binary', op: '/', left: node, right: lin.a.toNode() };
      }
    }

    // c^(a*x + b)
    if (!dependsOn(node.left, v)) {
      const lin = extractLinearCoeff(node.right, v);
      if (lin && !lin.a.isZero()) {
        return {
          type: 'binary',
          op: '/',
          left: node,
          right: { type: 'binary', op: '*', left: lin.a.toNode(), right: { type: 'call', name: 'ln', args: [node.left] } },
        };
      }
    }
  }

  // Radical antiderivatives: root(a*x + b, n), sqrt(a*x + b), cbrt(a*x + b)
  if (
    node.type === 'call' &&
    ((node.name === 'root' && node.args.length === 2 && !dependsOn(node.args[1], v)) ||
      ((node.name === 'sqrt' || node.name === 'cbrt') && node.args.length === 1))
  ) {
    const arg = node.args[0];
    const nNode: MathNode =
      node.name === 'sqrt'
        ? { type: 'number', value: '2' }
        : node.name === 'cbrt'
          ? { type: 'number', value: '3' }
          : node.args[1];
    const lin = extractLinearCoeff(arg, v);
    if (lin && !lin.a.isZero()) {
      const invA = BigRational.ONE.div(lin.a).toNode();
      const nRat = nodeToRational(nNode);
      if (nRat && nRat.num === -1n && nRat.den === 1n) {
        return {
          type: 'binary',
          op: '*',
          left: invA,
          right: { type: 'call', name: 'ln', args: [{ type: 'call', name: 'abs', args: [arg] }] },
        };
      }
      const nPlus1 = simplifyAst({ type: 'binary', op: '+', left: nNode, right: { type: 'number', value: '1' } });
      const coeff: MathNode = {
        type: 'binary',
        op: '*',
        left: invA,
        right: { type: 'binary', op: '/', left: nNode, right: nPlus1 },
      };
      return {
        type: 'binary',
        op: '*',
        left: coeff,
        right: { type: 'binary', op: '*', left: arg, right: node },
      };
    }
  }

  // Elementary function calls with linear inner argument (a*x + b)
  if (node.type === 'call' && node.args.length === 1) {
    const arg = node.args[0];
    const lin = extractLinearCoeff(arg, v);
    if (lin && !lin.a.isZero()) {
      const invA = BigRational.ONE.div(lin.a).toNode();
      let baseAnti: MathNode | null = null;
      switch (node.name) {
        case 'sin':
          baseAnti = { type: 'unary', op: '-', arg: { type: 'call', name: 'cos', args: [arg] } };
          break;
        case 'cos':
          baseAnti = { type: 'call', name: 'sin', args: [arg] };
          break;
        case 'tan':
          baseAnti = { type: 'unary', op: '-', arg: { type: 'call', name: 'ln', args: [{ type: 'call', name: 'abs', args: [{ type: 'call', name: 'cos', args: [arg] }] }] } };
          break;
        case 'cot':
          baseAnti = { type: 'call', name: 'ln', args: [{ type: 'call', name: 'abs', args: [{ type: 'call', name: 'sin', args: [arg] }] }] };
          break;
        case 'sec':
          baseAnti = {
            type: 'call',
            name: 'ln',
            args: [
              {
                type: 'call',
                name: 'abs',
                args: [{ type: 'binary', op: '+', left: { type: 'call', name: 'sec', args: [arg] }, right: { type: 'call', name: 'tan', args: [arg] } }],
              },
            ],
          };
          break;
        case 'csc':
          baseAnti = {
            type: 'unary',
            op: '-',
            arg: {
              type: 'call',
              name: 'ln',
              args: [
                {
                  type: 'call',
                  name: 'abs',
                  args: [{ type: 'binary', op: '+', left: { type: 'call', name: 'csc', args: [arg] }, right: { type: 'call', name: 'cot', args: [arg] } }],
                },
              ],
            },
          };
          break;
        case 'exp':
          baseAnti = { type: 'call', name: 'exp', args: [arg] };
          break;
        case 'sinh':
          baseAnti = { type: 'call', name: 'cosh', args: [arg] };
          break;
        case 'cosh':
          baseAnti = { type: 'call', name: 'sinh', args: [arg] };
          break;
        case 'tanh':
          baseAnti = { type: 'call', name: 'ln', args: [{ type: 'call', name: 'cosh', args: [arg] }] };
          break;
        case 'ln':
          // int ln(a*x+b) dx = (1/a)*((a*x+b)*ln(a*x+b) - (a*x+b))
          baseAnti = {
            type: 'binary',
            op: '-',
            left: { type: 'binary', op: '*', left: arg, right: { type: 'call', name: 'ln', args: [arg] } },
            right: arg,
          };
          break;
        case 'atan':
          // int atan(u) du = u*atan(u) - 0.5*ln(1+u^2)
          baseAnti = {
            type: 'binary',
            op: '-',
            left: { type: 'binary', op: '*', left: arg, right: { type: 'call', name: 'atan', args: [arg] } },
            right: {
              type: 'binary',
              op: '/',
              left: { type: 'call', name: 'ln', args: [{ type: 'binary', op: '+', left: { type: 'number', value: '1' }, right: { type: 'binary', op: '^', left: arg, right: { type: 'number', value: '2' } } }] },
              right: { type: 'number', value: '2' },
            },
          };
          break;
        case 'asin':
          baseAnti = {
            type: 'binary',
            op: '+',
            left: { type: 'binary', op: '*', left: arg, right: { type: 'call', name: 'asin', args: [arg] } },
            right: { type: 'call', name: 'sqrt', args: [{ type: 'binary', op: '-', left: { type: 'number', value: '1' }, right: { type: 'binary', op: '^', left: arg, right: { type: 'number', value: '2' } } }] },
          };
          break;
        case 'acos':
          baseAnti = {
            type: 'binary',
            op: '-',
            left: { type: 'binary', op: '*', left: arg, right: { type: 'call', name: 'acos', args: [arg] } },
            right: { type: 'call', name: 'sqrt', args: [{ type: 'binary', op: '-', left: { type: 'number', value: '1' }, right: { type: 'binary', op: '^', left: arg, right: { type: 'number', value: '2' } } }] },
          };
          break;
      }
      if (baseAnti) {
        return { type: 'binary', op: '*', left: invA, right: baseAnti };
      }
    }
  }

  // Try expanding product first (e.g. (x+1)^2)
  const exp = expandAst(node);
  if (astToText(exp) !== astToText(node)) {
    return rawIntegrate(exp, v, depth + 1);
  }

  return null;
}

function rationalSqrt(r: BigRational): BigRational | null {
  if (r.num < 0n) return null;
  if (r.isZero()) return BigRational.ZERO;
  const sn = intSqrtExact(r.num);
  const sd = intSqrtExact(r.den);
  if (sn !== null && sd !== null) return new BigRational(sn, sd);
  return null;
}

function intSqrtExact(n: bigint): bigint | null {
  if (n === 0n || n === 1n) return n;
  let hi = 1n;
  while (hi * hi < n) hi <<= 1n;
  if (hi * hi === n) return hi;
  let lo = hi >> 1n;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1n;
    const sq = mid * mid;
    if (sq === n) return mid;
    if (sq < n) lo = mid + 1n;
    else hi = mid - 1n;
  }
  return null;
}

function replaceSubtree(node: MathNode, target: MathNode, replacement: MathNode): MathNode {
  if (astToText(node) === astToText(target)) return replacement;
  switch (node.type) {
    case 'unary':
      return { ...node, arg: replaceSubtree(node.arg, target, replacement) };
    case 'binary':
      return {
        ...node,
        left: replaceSubtree(node.left, target, replacement),
        right: replaceSubtree(node.right, target, replacement),
      };
    case 'call':
      return { ...node, args: node.args.map((a) => replaceSubtree(a, target, replacement)) };
    default:
      return node;
  }
}

function collectUCandidates(node: MathNode, v: string, out: MathNode[] = [], seen = new Set<string>()): MathNode[] {
  if (!dependsOn(node, v)) return out;
  const add = (cand: MathNode) => {
    const s = simplifyAst(cand);
    if (s.type === 'symbol' && s.name === v) return;
    if (!dependsOn(s, v)) return;
    const key = astToText(s);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(s);
    }
  };

  if (node.type === 'call') {
    if (node.args[0]) {
      collectUCandidates(node.args[0], v, out, seen);
      add(node.args[0]);
    }
    add(node);
  } else if (node.type === 'binary') {
    collectUCandidates(node.left, v, out, seen);
    collectUCandidates(node.right, v, out, seen);
    if (node.op === '^') {
      add(node.left);
      if (dependsOn(node.right, v)) add(node.right);
      add(node);
    }
    if (node.op === '/') {
      add(node.right);
    }
  } else if (node.type === 'unary') {
    collectUCandidates(node.arg, v, out, seen);
  }
  return out;
}

function flattenProduct(node: MathNode): MathNode[] {
  if (node.type === 'binary' && node.op === '*') {
    return [...flattenProduct(node.left), ...flattenProduct(node.right)];
  }
  return [node];
}

function buildProduct(factors: MathNode[]): MathNode {
  if (factors.length === 0) return { type: 'number', value: '1' };
  let acc = factors[0];
  for (let i = 1; i < factors.length; i++) {
    acc = { type: 'binary', op: '*', left: acc, right: factors[i] };
  }
  return simplifyAst(acc);
}

function cancelQuotient(numNode: MathNode, denNode: MathNode, v: string): MathNode {
  let num = numNode;
  let den = denNode;
  if (num.type === 'binary' && num.op === '/') {
    den = { type: 'binary', op: '*', left: den, right: num.right };
    num = num.left;
  }
  if (den.type === 'binary' && den.op === '/') {
    num = { type: 'binary', op: '*', left: num, right: den.right };
    den = den.left;
  }

  const numFactors = flattenProduct(simplifyAst(num));
  const denFactors = flattenProduct(simplifyAst(den));
  const usedDen = new Array<boolean>(denFactors.length).fill(false);
  const keptNum: MathNode[] = [];

  for (const nf of numFactors) {
    const nfTxt = astToText(nf);
    const matchIdx = denFactors.findIndex((df, idx) => !usedDen[idx] && astToText(df) === nfTxt);
    if (matchIdx >= 0) {
      usedDen[matchIdx] = true;
    } else {
      keptNum.push(nf);
    }
  }
  const keptDen = denFactors.filter((_, idx) => !usedDen[idx]);

  const rawRatio = simplifyAst({
    type: 'binary',
    op: '/',
    left: buildProduct(keptNum),
    right: buildProduct(keptDen),
  });
  if (!dependsOn(rawRatio, v)) return rawRatio;

  // Handle polynomial or rational factor multiples like x / (2*x)
  const numPoly = extractUnivariatePoly(buildProduct(keptNum), v);
  const denPoly = extractUnivariatePoly(buildProduct(keptDen), v);
  if (numPoly && denPoly && denPoly.length > 0) {
    try {
      const div = polynomialDivision(numPoly, denPoly);
      if (div.remainder.length === 1 && div.remainder[0].isZero()) {
        return polyToAst(div.quotient, v);
      }
    } catch {
      // Ignore
    }
  }
  return rawRatio;
}

export function tryUSubstitution(node: MathNode, v: string, depth = 0): USubstitutionMatch | null {
  if (depth > 3) return null;
  const candidates = collectUCandidates(node, v);
  const uVarName = '__u_sub__';
  const uVar: MathNode = { type: 'symbol', name: uVarName };

  for (const uNode of candidates) {
    const duNode = differentiateAst(uNode, v);
    const duRat = nodeToRational(duNode);
    if (duRat && duRat.isZero()) continue;

    // Quotient node / du
    const quotient = cancelQuotient(node, duNode, v);
    const rewritten = simplifyAst(replaceSubtree(quotient, uNode, uVar));
    if (dependsOn(rewritten, v)) continue;

    // Avoid circular rewrite if integrandInU is identical in complexity to original
    if (astToText(rewritten) === astToText(uVar) && uNode.type !== 'call' && uNode.type !== 'binary') {
      continue;
    }

    const antiInU = rawIntegrate(rewritten, uVarName, depth + 2);
    if (!antiInU) continue;
    const simpAntiU = simplifyAst(antiInU);
    const result = simplifyAst(replaceSubtree(simpAntiU, uVar, uNode));
    return {
      uNode,
      duNode,
      integrandInU: rewritten,
      antiInU: simpAntiU,
      result,
    };
  }
  return null;
}

export function tryIntegrationByParts(node: MathNode, v: string): IntegrationByPartsMatch | null {
  if (node.type !== 'binary' || node.op !== '*') return null;
  const pairs: Array<[MathNode, MathNode]> = [
    [node.left, node.right],
    [node.right, node.left],
  ];

  for (const [candU, candDv] of pairs) {
    const poly = extractUnivariatePoly(candU, v);
    // Case 1: Polynomial * ln(a*x)
    if (poly && candDv.type === 'call' && candDv.name === 'ln' && candDv.args.length === 1) {
      const innerLin = extractLinearCoeff(candDv.args[0], v);
      if (innerLin && !innerLin.a.isZero() && innerLin.b.isZero()) {
        // u = ln(a*x), dv = P(x)
        const duNode = differentiateAst(candDv, v); // 1/x
        const vNode = rawIntegrate(candU, v, 2);
        if (!vNode) continue;
        const vDu = simplifyAst({ type: 'binary', op: '*', left: simplifyAst(vNode), right: duNode });
        const intVDu = rawIntegrate(vDu, v, 2);
        if (!intVDu) continue;
        const result = simplifyAst({
          type: 'binary',
          op: '-',
          left: { type: 'binary', op: '*', left: candDv, right: simplifyAst(vNode) },
          right: intVDu,
        });
        return {
          uNode: candDv,
          dvNode: candU,
          duNode,
          vNode: simplifyAst(vNode),
          stages: [{ u: candDv, dv: candU, du: duNode, v: simplifyAst(vNode) }],
          result,
        };
      }
    }

    // Case 2: Tabular LIATE for P(x) * exp/sin/cos/sinh/cosh(a*x+b)
    if (poly && poly.length >= 2 && poly.length <= 5) {
      const firstV = rawIntegrate(candDv, v, 2);
      if (!firstV) continue;

      const stages: Array<{ u: MathNode; du: MathNode; dv: MathNode; v: MathNode }> = [];
      let currU: MathNode = simplifyAst(candU);
      let currDv: MathNode = candDv;
      let acc: MathNode | null = null;

      let ok = true;
      for (let step = 0; step < poly.length - 1; step++) {
        const nextV = rawIntegrate(currDv, v, 3);
        if (!nextV) {
          ok = false;
          break;
        }
        const simpV = simplifyAst(nextV);
        const du = differentiateAst(currU, v);
        stages.push({ u: currU, du, dv: currDv, v: simpV });
        const term: MathNode = { type: 'binary', op: '*', left: currU, right: simpV };
        const signedTerm: MathNode = step % 2 === 0 ? term : { type: 'unary', op: '-', arg: term };
        acc = acc ? { type: 'binary', op: '+', left: acc, right: signedTerm } : signedTerm;
        currU = du;
        currDv = simpV;
      }
      if (!ok || !acc) continue;

      // Remaining integral (-1)^(deg) * int(currU * currDv) where currU is constant
      const remProd = simplifyAst({ type: 'binary', op: '*', left: currU, right: currDv });
      const remInt = rawIntegrate(remProd, v, 3);
      if (!remInt) continue;
      const sign = (poly.length - 1) % 2 === 1 ? -1 : 1;
      const signedRem: MathNode = sign < 0 ? { type: 'unary', op: '-', arg: simplifyAst(remInt) } : simplifyAst(remInt);
      const result = simplifyAst({ type: 'binary', op: '+', left: acc, right: signedRem });
      return {
        uNode: candU,
        dvNode: candDv,
        duNode: stages[0].du,
        vNode: stages[0].v,
        stages,
        result,
      };
    }
  }
  return null;
}

export function tryPartialFractions(node: MathNode, v: string): PartialFractionsMatch | null {
  if (node.type !== 'binary' || node.op !== '/') return null;
  const numPoly = extractUnivariatePoly(node.left, v);
  const denPoly = extractUnivariatePoly(node.right, v);
  if (!numPoly || !denPoly || denPoly.length !== 3) return null;

  const a = denPoly[2];
  const b = denPoly[1];
  const c = denPoly[0];
  if (a.isZero()) return null;

  // Discriminant b^2 - 4ac
  const disc = b.mul(b).sub(new BigRational(4n, 1n).mul(a).mul(c));
  if (disc.num <= 0n) return null;
  const sDisc = rationalSqrt(disc);
  if (!sDisc || sDisc.isZero()) return null;

  const twoA = new BigRational(2n, 1n).mul(a);
  const r1 = b.neg().add(sDisc).div(twoA);
  const r2 = b.neg().sub(sDisc).div(twoA);
  if (r1.sub(r2).isZero()) return null;

  // Polynomial long division if deg(num) >= 2
  const div = polynomialDivision(numPoly, denPoly);
  const hasQuotient = !(div.quotient.length === 1 && div.quotient[0].isZero());
  const quotientAst = hasQuotient ? polyToAst(div.quotient, v) : null;
  const rem = div.remainder;

  const p = rem[1] ?? BigRational.ZERO;
  const q = rem[0] ?? BigRational.ZERO;
  // (p*x + q) / (a*(x - r1)*(x - r2)) = A/(x - r1) + B/(x - r2)
  const A = p.mul(r1).add(q).div(a.mul(r1.sub(r2)));
  const B = p.mul(r2).add(q).div(a.mul(r2.sub(r1)));

  const buildLogTerm = (coeff: BigRational, root: BigRational): MathNode => {
    const lin = simplifyAst({ type: 'binary', op: '-', left: { type: 'symbol', name: v }, right: root.toNode() });
    return simplifyAst({
      type: 'binary',
      op: '*',
      left: coeff.toNode(),
      right: { type: 'call', name: 'ln', args: [{ type: 'call', name: 'abs', args: [lin] }] },
    });
  };

  const terms: Array<{ coeff: BigRational; root: BigRational; termAst: MathNode }> = [];
  if (!A.isZero()) terms.push({ coeff: A, root: r1, termAst: buildLogTerm(A, r1) });
  if (!B.isZero()) terms.push({ coeff: B, root: r2, termAst: buildLogTerm(B, r2) });

  let acc: MathNode | null = quotientAst ? rawIntegrate(quotientAst, v, 3) : null;
  for (const t of terms) {
    acc = acc ? { type: 'binary', op: '+', left: acc, right: t.termAst } : t.termAst;
  }
  if (!acc) return null;

  return {
    quotientAst,
    terms,
    result: simplifyAst(acc),
  };
}

function extractLinearCoeff(node: MathNode, v: string): { a: BigRational; b: BigRational } | null {
  const poly = extractUnivariatePoly(node, v);
  if (!poly || poly.length > 2) return null;
  return {
    b: poly[0] ?? BigRational.ZERO,
    a: poly[1] ?? BigRational.ZERO,
  };
}

/**
 * Symbolic Taylor / Maclaurin series expansion around `center` up to `order`.
 */
export function taylorSeriesAst(node: MathNode, variable = 'x', center = 0, order = 5): MathNode {
  let current = node;
  let fact = 1n;
  const terms: MathNode[] = [];
  const fnCenter = compileFastEvaluator(current, 'rad')({ [variable]: center });

  const cNode: MathNode = { type: 'number', value: center.toString() };
  const xMinusC: MathNode =
    center === 0
      ? { type: 'symbol', name: variable }
      : { type: 'binary', op: '-', left: { type: 'symbol', name: variable }, right: cNode };

  for (let k = 0; k <= order; k++) {
    if (k > 0) {
      fact *= BigInt(k);
      current = differentiateAst(current, variable);
    }
    let valAtCenter: MathNode | null = null;
    try {
      const replaced = substituteSymbol(current, variable, cNode);
      const simp = simplifyAst(replaced);
      const rat = nodeToRational(simp);
      if (rat) {
        if (rat.isZero()) continue;
        valAtCenter = rat.div(new BigRational(fact, 1n)).toNode();
      } else {
        const bigVal = evaluateAstBigDec(simp, {}, 40, 'rad').div(evaluateAstBigDec({ type: 'number', value: fact.toString() }, {}, 40), 40);
        if (!bigVal.isZero()) {
          valAtCenter = { type: 'number', value: bigVal.format(12).formatted };
        }
      }
    } catch {
      const f = compileFastEvaluator(current, 'rad')({ [variable]: center });
      if (Number.isFinite(f) && Math.abs(f) > 1e-12) {
        valAtCenter = { type: 'number', value: Number((f / Number(fact)).toPrecision(10)).toString() };
      }
    }

    if (!valAtCenter && k === 0 && Number.isFinite(fnCenter) && Math.abs(fnCenter) > 1e-12) {
      valAtCenter = { type: 'number', value: fnCenter.toString() };
    }

    if (valAtCenter) {
      if (k === 0) terms.push(valAtCenter);
      else if (k === 1) terms.push({ type: 'binary', op: '*', left: valAtCenter, right: xMinusC });
      else
        terms.push({
          type: 'binary',
          op: '*',
          left: valAtCenter,
          right: { type: 'binary', op: '^', left: xMinusC, right: { type: 'number', value: k.toString() } },
        });
    }
  }

  if (terms.length === 0) return { type: 'number', value: '0' };
  let sum = terms[0];
  for (let i = 1; i < terms.length; i++) {
    sum = { type: 'binary', op: '+', left: sum, right: terms[i] };
  }
  return simplifyAst(sum);
}

export function substituteSymbol(node: MathNode, variable: string, replacement: MathNode): MathNode {
  switch (node.type) {
    case 'symbol':
      return node.name === variable ? replacement : node;
    case 'unary':
      return { ...node, arg: substituteSymbol(node.arg, variable, replacement) };
    case 'binary':
      return {
        ...node,
        left: substituteSymbol(node.left, variable, replacement),
        right: substituteSymbol(node.right, variable, replacement),
      };
    case 'call':
      return { ...node, args: node.args.map((a) => substituteSymbol(a, variable, replacement)) };
    default:
      return node;
  }
}

/**
 * Symbolic Limit with Direct Substitution + Exponential Indeterminate Transform + L'Hopital's Rule.
 */
export function computeLimit(
  node: MathNode,
  variable: string,
  approach: number,
): { value: string; latex: string; method: string } {
  const evalAt = (expr: MathNode, valNum: number): number => {
    try {
      return compileFastEvaluator(expr, 'rad')({ [variable]: valNum });
    } catch {
      return NaN;
    }
  };

  if (!Number.isFinite(approach)) {
    const sign = approach > 0 ? 1 : -1;
    // Handle (f(x))^g(x) exponential forms as x -> +-inf (e.g. (1 + 1/n)^n -> e)
    if (node.type === 'binary' && node.op === '^') {
      const b1 = evalAt(node.left, sign * 1e4);
      const b2 = evalAt(node.left, sign * 1e6);
      const e2 = evalAt(node.right, sign * 1e6);
      if (Math.abs(b2 - 1) < 1e-2 && Math.abs(b2 - 1) < Math.abs(b1 - 1) && Math.abs(e2) > 1e3) {
        const logProd: MathNode = {
          type: 'binary',
          op: '*',
          left: node.right,
          right: { type: 'call', name: 'ln', args: [node.left] },
        };
        try {
          const bigX = evaluateAstBigDec({ type: 'number', value: (sign * 1e14).toString() }, {}, 45, 'rad');
          const bigVal = evaluateAstBigDec(logProd, { [variable]: bigX }, 45, 'rad');
          const expLim = Number(bigVal.format(14).formatted);
          if (Number.isFinite(expLim)) {
            if (Math.abs(expLim - 1) < 1e-6) {
              return { value: 'e', latex: 'e', method: "Exponential indeterminate form 1^∞ (ln-transform)" };
            }
            const val = Math.exp(expLim);
            const clean = Math.abs(val) < 1e-12 ? '0' : Number(val.toPrecision(10)).toString();
            const expLatex = Math.abs(expLim - Math.round(expLim)) < 1e-6 && Math.round(expLim) !== 0
              ? `e^{${Math.round(expLim)}}`
              : clean;
            return {
              value: clean,
              latex: expLatex,
              method: "Exponential indeterminate form 1^∞ (ln-transform)",
            };
          }
        } catch {
          // Fallback below
        }
      }
    }

    const v1 = evalAt(node, sign * 1e4);
    const v2 = evalAt(node, sign * 1e6);
    if (Math.abs(v1 - v2) < 1e-4 && Number.isFinite(v2)) {
      const rounded = Math.abs(v2) < 1e-9 ? '0' : Number(v2.toPrecision(10)).toString();
      return { value: rounded, latex: rounded, method: 'Asymptotic evaluation' };
    }
    if (!Number.isFinite(v2) || Math.abs(v2) > 1e12) {
      const inf = v2 > 0 ? '∞' : '-∞';
      return { value: inf, latex: v2 > 0 ? '\\infty' : '-\\infty', method: 'Divergent growth' };
    }
  }

  const evalDirect = (expr: MathNode): number => evalAt(expr, approach);

  const val = evalDirect(node);
  if (Number.isFinite(val)) {
    const clean = Math.abs(val) < 1e-12 ? '0' : Number(val.toPrecision(12)).toString();
    return { value: clean, latex: clean, method: 'Direct substitution' };
  }

  // Handle finite approach exponential indeterminate forms 1^inf, 0^0, inf^0
  if (node.type === 'binary' && node.op === '^') {
    const logProd: MathNode = {
      type: 'binary',
      op: '/',
      left: { type: 'call', name: 'ln', args: [node.left] },
      right: { type: 'binary', op: '/', left: { type: 'number', value: '1' }, right: node.right },
    };
    const innerLim = computeLimit(logProd, variable, approach);
    const innerNum = Number(innerLim.value);
    if (Number.isFinite(innerNum)) {
      if (Math.abs(innerNum - 1) < 1e-6) {
        return { value: 'e', latex: 'e', method: "Logarithmic transformation & L'Hôpital's rule" };
      }
      const res = Math.exp(innerNum);
      const clean = Math.abs(res) < 1e-12 ? '0' : Number(res.toPrecision(10)).toString();
      return {
        value: clean,
        latex: clean,
        method: "Logarithmic transformation & L'Hôpital's rule",
      };
    }
  }

  // L'Hopital's rule if node is num / den
  if (node.type === 'binary' && node.op === '/') {
    let num = node.left;
    let den = node.right;
    for (let step = 1; step <= 4; step++) {
      const nVal = evalDirect(num);
      const dVal = evalDirect(den);
      if (Math.abs(nVal) < 1e-10 && Math.abs(dVal) < 1e-10) {
        num = differentiateAst(num, variable);
        den = differentiateAst(den, variable);
        const ratio = evalDirect({ type: 'binary', op: '/', left: num, right: den });
        if (Number.isFinite(ratio)) {
          const clean = Math.abs(ratio) < 1e-12 ? '0' : Number(ratio.toPrecision(12)).toString();
          return {
            value: clean,
            latex: clean,
            method: `L'Hôpital's rule (${step} step${step > 1 ? 's' : ''}): ${astToLatex(num)} / ${astToLatex(den)}`,
          };
        }
      }
    }
  }

  // Symmetric numerical limit probe
  const left = evalAt(node, approach - 1e-7);
  const right = evalAt(node, approach + 1e-7);
  if (Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) < 1e-4) {
    const avg = (left + right) / 2;
    const clean = Math.abs(avg) < 1e-9 ? '0' : Number(avg.toPrecision(8)).toString();
    return { value: clean, latex: clean, method: `Symmetric two-sided probe at ${variable} → ${approach}` };
  }

  return { value: 'undefined', latex: '\\text{undefined}', method: 'Limit diverges or left ≠ right' };
}

export function formatCalculusBundle(node: MathNode, variable = 'x'): {
  derivativeText: string;
  derivativeLatex: string;
  integralText: string;
  integralLatex: string;
} {
  const deriv = differentiateAst(node, variable);
  const anti = integrateAst(node, variable);
  return {
    derivativeText: astToText(deriv),
    derivativeLatex: astToLatex(deriv),
    integralText: anti ? `${astToText(anti)} + C` : 'Non-elementary antiderivative',
    integralLatex: anti ? `${astToLatex(anti)} + C` : '\\text{Non-elementary}',
  };
}
