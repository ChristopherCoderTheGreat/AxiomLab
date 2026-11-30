import { AngleMode, MathNode } from '../../types/math';
import { astToLatex, astToText } from '../parser/Parser';

/**
 * Exact Arbitrary-Precision Rational Arithmetic for Symbolic CAS
 */
export class BigRational {
  public readonly num: bigint;
  public readonly den: bigint;

  public static readonly ZERO = new BigRational(0n, 1n);
  public static readonly ONE = new BigRational(1n, 1n);
  public static readonly NEG_ONE = new BigRational(-1n, 1n);

  constructor(num: bigint, den: bigint = 1n) {
    if (den === 0n) throw new Error('Rational division by zero');
    if (num === 0n) {
      this.num = 0n;
      this.den = 1n;
    } else {
      const sign = den < 0n ? -1n : 1n;
      const g = gcdBigInt(num < 0n ? -num : num, den < 0n ? -den : den);
      this.num = (sign * num) / g;
      this.den = (sign * den) / g;
    }
  }

  public static fromDecimalString(s: string): BigRational | null {
    const clean = s.trim();
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(clean)) return null;
    const [intP, fracP = ''] = clean.split('.');
    const den = 10n ** BigInt(fracP.length);
    const num = BigInt(`${intP}${fracP}`);
    return new BigRational(num, den);
  }

  public isZero(): boolean {
    return this.num === 0n;
  }

  public isOne(): boolean {
    return this.num === 1n && this.den === 1n;
  }

  public isInteger(): boolean {
    return this.den === 1n;
  }

  public add(o: BigRational): BigRational {
    return new BigRational(this.num * o.den + o.num * this.den, this.den * o.den);
  }

  public sub(o: BigRational): BigRational {
    return new BigRational(this.num * o.den - o.num * this.den, this.den * o.den);
  }

  public mul(o: BigRational): BigRational {
    return new BigRational(this.num * o.num, this.den * o.den);
  }

  public div(o: BigRational): BigRational {
    return new BigRational(this.num * o.den, this.den * o.num);
  }

  public neg(): BigRational {
    return new BigRational(-this.num, this.den);
  }

  public toNode(): MathNode {
    if (this.den === 1n) {
      if (this.num < 0n) {
        return { type: 'unary', op: '-', arg: { type: 'number', value: (-this.num).toString() } };
      }
      return { type: 'number', value: this.num.toString() };
    }
    const absN = this.num < 0n ? -this.num : this.num;
    const frac: MathNode = {
      type: 'binary',
      op: '/',
      left: { type: 'number', value: absN.toString() },
      right: { type: 'number', value: this.den.toString() },
    };
    return this.num < 0n ? { type: 'unary', op: '-', arg: frac } : frac;
  }

  public toNumber(): number {
    return Number(this.num) / Number(this.den);
  }

  public toString(): string {
    return this.den === 1n ? this.num.toString() : `${this.num}/${this.den}`;
  }
}

export function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function nodeToRational(node: MathNode): BigRational | null {
  if (node.type === 'number') {
    return BigRational.fromDecimalString(node.value);
  }
  if (node.type === 'unary' && node.op === '-') {
    const r = nodeToRational(node.arg);
    return r ? r.neg() : null;
  }
  if (node.type === 'binary' && node.op === '/') {
    const l = nodeToRational(node.left);
    const r = nodeToRational(node.right);
    if (l && r && !r.isZero()) return l.div(r);
  }
  return null;
}

export function nodesEqual(a: MathNode, b: MathNode): boolean {
  return astToText(a) === astToText(b);
}

/**
 * Simplifies exact radicals: sqrt(n) = k * sqrt(m) for square-free m.
 */
export function simplifyIntegerSqrt(n: bigint): { outside: bigint; inside: bigint } {
  if (n <= 1n) return { outside: n, inside: 1n };
  let outside = 1n;
  let rem = n;
  // Trial division up to 10,000 for speed
  for (let d = 2n; d * d <= rem && d <= 10000n; d += d === 2n ? 1n : 2n) {
    const d2 = d * d;
    while (rem % d2 === 0n) {
      outside *= d;
      rem /= d2;
    }
  }
  if (rem > 1n && rem.toString().length <= 400) {
    const exact = exactIntegerNthRoot(rem, 2n);
    if (exact !== null) {
      outside *= exact;
      rem = 1n;
    }
  }
  return { outside, inside: rem };
}

function exactIntegerNthRoot(val: bigint, n: bigint): bigint | null {
  if (val === 0n || val === 1n) return val;
  if (n === 1n) return val;
  if (n <= 0n || n > 500n) return null;
  let hi = 1n;
  while (hi ** n < val) {
    hi <<= 1n;
  }
  if (hi ** n === val) return hi;
  let lo = hi >> 1n;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1n;
    const p = mid ** n;
    if (p === val) return mid;
    if (p < val) lo = mid + 1n;
    else hi = mid - 1n;
  }
  return null;
}

export function simplifyIntegerNthRoot(val: bigint, n: bigint): { outside: bigint; inside: bigint } {
  if (val <= 1n) return { outside: val, inside: 1n };
  if (n === 1n) return { outside: val, inside: 1n };
  if (n === 2n) return simplifyIntegerSqrt(val);
  if (n < 2n) return { outside: 1n, inside: val };

  let outside = 1n;
  let rem = val;

  const tryPrime = (d: bigint) => {
    let count = 0n;
    while (rem % d === 0n) {
      rem /= d;
      count++;
    }
    if (count > 0n) {
      const q = count / n;
      const r = count % n;
      if (q > 0n) outside *= d ** q;
      if (r > 0n) rem *= d ** r;
    }
  };

  tryPrime(2n);
  for (let d = 3n; d <= 1000n && rem >= 1n << 1n; d += 2n) {
    if (rem % d === 0n) tryPrime(d);
    if (d ** n > rem) break;
  }

  if (rem > 1n) {
    const exact = exactIntegerNthRoot(rem, n);
    if (exact !== null) {
      outside *= exact;
      rem = 1n;
    }
  }
  return { outside, inside: rem };
}

/**
 * Exact unit-circle trigonometric values for rational multiples of pi.
 */
function exactTrigOfPiMultiple(fn: 'sin' | 'cos' | 'tan', mult: BigRational): MathNode | null {
  // Normalize mult modulo 2
  const two = new BigRational(2n, 1n);
  let m = mult;
  while (m.num < 0n) m = m.add(two);
  const k = m.num / (m.den * 2n);
  m = m.sub(new BigRational(k * 2n, 1n));

  const key = `${m.num}/${m.den}`;
  const tableSin: Record<string, MathNode> = {
    '0/1': { type: 'number', value: '0' },
    '1/6': { type: 'binary', op: '/', left: { type: 'number', value: '1' }, right: { type: 'number', value: '2' } },
    '1/4': { type: 'binary', op: '/', left: { type: 'call', name: 'sqrt', args: [{ type: 'number', value: '2' }] }, right: { type: 'number', value: '2' } },
    '1/3': { type: 'binary', op: '/', left: { type: 'call', name: 'sqrt', args: [{ type: 'number', value: '3' }] }, right: { type: 'number', value: '2' } },
    '1/2': { type: 'number', value: '1' },
    '2/3': { type: 'binary', op: '/', left: { type: 'call', name: 'sqrt', args: [{ type: 'number', value: '3' }] }, right: { type: 'number', value: '2' } },
    '3/4': { type: 'binary', op: '/', left: { type: 'call', name: 'sqrt', args: [{ type: 'number', value: '2' }] }, right: { type: 'number', value: '2' } },
    '5/6': { type: 'binary', op: '/', left: { type: 'number', value: '1' }, right: { type: 'number', value: '2' } },
    '1/1': { type: 'number', value: '0' },
    '7/6': { type: 'unary', op: '-', arg: { type: 'binary', op: '/', left: { type: 'number', value: '1' }, right: { type: 'number', value: '2' } } },
    '5/4': { type: 'unary', op: '-', arg: { type: 'binary', op: '/', left: { type: 'call', name: 'sqrt', args: [{ type: 'number', value: '2' }] }, right: { type: 'number', value: '2' } } },
    '4/3': { type: 'unary', op: '-', arg: { type: 'binary', op: '/', left: { type: 'call', name: 'sqrt', args: [{ type: 'number', value: '3' }] }, right: { type: 'number', value: '2' } } },
    '3/2': { type: 'unary', op: '-', arg: { type: 'number', value: '1' } },
    '5/3': { type: 'unary', op: '-', arg: { type: 'binary', op: '/', left: { type: 'call', name: 'sqrt', args: [{ type: 'number', value: '3' }] }, right: { type: 'number', value: '2' } } },
    '7/4': { type: 'unary', op: '-', arg: { type: 'binary', op: '/', left: { type: 'call', name: 'sqrt', args: [{ type: 'number', value: '2' }] }, right: { type: 'number', value: '2' } } },
    '11/6': { type: 'unary', op: '-', arg: { type: 'binary', op: '/', left: { type: 'number', value: '1' }, right: { type: 'number', value: '2' } } },
  };

  if (fn === 'sin') return tableSin[key] ?? null;
  if (fn === 'cos') {
    const shifted = m.add(new BigRational(1n, 2n));
    return exactTrigOfPiMultiple('sin', shifted);
  }
  if (fn === 'tan') {
    const s = exactTrigOfPiMultiple('sin', m);
    const c = exactTrigOfPiMultiple('cos', m);
    if (!s || !c) return null;
    const cRat = nodeToRational(c);
    if (cRat && cRat.isZero()) return null;
    return simplifyAst({ type: 'binary', op: '/', left: s, right: c });
  }
  return null;
}

function extractPiMultiple(node: MathNode): BigRational | null {
  if (node.type === 'number' && node.value === '0') return BigRational.ZERO;
  if (node.type === 'constant' && node.name === 'pi') return BigRational.ONE;
  if (node.type === 'unary' && node.op === '-') {
    const inner = extractPiMultiple(node.arg);
    return inner ? inner.neg() : null;
  }
  if (node.type === 'binary' && node.op === '*') {
    const lr = nodeToRational(node.left);
    const rm = extractPiMultiple(node.right);
    if (lr && rm) return lr.mul(rm);
    const rr = nodeToRational(node.right);
    const lm = extractPiMultiple(node.left);
    if (rr && lm) return rr.mul(lm);
  }
  if (node.type === 'binary' && node.op === '/') {
    const lm = extractPiMultiple(node.left);
    const rr = nodeToRational(node.right);
    if (lm && rr && !rr.isZero()) return lm.div(rr);
  }
  return null;
}

/**
 * Canonical algebraic simplifier: constant folding, rational arithmetic, like-term collection,
 * power rules, exact trig/log identities.
 */
export function simplifyAst(node: MathNode, depth = 0, angleMode: AngleMode = 'rad'): MathNode {
  if (depth > 40) return node;

  switch (node.type) {
    case 'number':
    case 'constant':
    case 'imaginary':
    case 'symbol':
      return node;

    case 'unary': {
      const arg = simplifyAst(node.arg, depth + 1, angleMode);
      if (node.op === '+') return arg;
      if (node.op === '-') {
        const rat = nodeToRational(arg);
        if (rat) return rat.neg().toNode();
        if (arg.type === 'unary' && arg.op === '-') return arg.arg;
        return { type: 'unary', op: '-', arg };
      }
      if (node.op === '!') {
        const rat = nodeToRational(arg);
        if (rat && rat.isInteger() && rat.num >= 0n && rat.num <= 50n) {
          let acc = 1n;
          for (let i = 2n; i <= rat.num; i++) acc *= i;
          return { type: 'number', value: acc.toString() };
        }
        return { type: 'unary', op: '!', arg };
      }
      return { type: 'unary', op: node.op, arg };
    }

    case 'call': {
      const args = node.args.map((a) => simplifyAst(a, depth + 1, angleMode));
      const x = args[0];

      if (node.name === 'sqrt' && args.length === 1) {
        const r = nodeToRational(x);
        if (r) {
          if (r.num < 0n) {
            const posSqrt = simplifyAst({ type: 'call', name: 'sqrt', args: [r.neg().toNode()] }, depth + 1);
            return simplifyAst({ type: 'binary', op: '*', left: { type: 'imaginary' }, right: posSqrt }, depth + 1);
          }
          if (r.isZero()) return { type: 'number', value: '0' };
          if (r.isOne()) return { type: 'number', value: '1' };
          const sn = simplifyIntegerSqrt(r.num);
          const sd = simplifyIntegerSqrt(r.den);
          if (sn.inside === 1n && sd.inside === 1n) {
            return new BigRational(sn.outside, sd.outside).toNode();
          }
          // Rationalize fractional radicands: sqrt(p/q) -> (sn.outside / (sd.outside * sd.inside)) * sqrt(sn.inside * sd.inside)
          const radInt = sn.inside * sd.inside;
          const outRat = new BigRational(sn.outside, sd.outside * sd.inside);
          const sqrtTerm: MathNode = { type: 'call', name: 'sqrt', args: [{ type: 'number', value: radInt.toString() }] };
          if (outRat.isOne()) return sqrtTerm;
          return simplifyAst({ type: 'binary', op: '*', left: outRat.toNode(), right: sqrtTerm }, depth + 1);
        }

        // Extract rational square factor from symbolic product sqrt(12 * x) -> 2 * sqrt(3 * x)
        if (x.type === 'binary' && x.op === '*') {
          const pFactors = flattenProduct(x);
          let ratFactor = BigRational.ONE;
          const nonRat: MathNode[] = [];
          for (const pf of pFactors) {
            const pr = nodeToRational(pf);
            if (pr) ratFactor = ratFactor.mul(pr);
            else nonRat.push(pf);
          }
          if (nonRat.length > 0 && ratFactor.num > 0n && !ratFactor.isOne()) {
            const sn = simplifyIntegerSqrt(ratFactor.num);
            const sd = simplifyIntegerSqrt(ratFactor.den);
            if (sn.outside > 1n || sd.outside > 1n || sd.inside > 1n) {
              const outRat = new BigRational(sn.outside, sd.outside * sd.inside);
              const inInt = sn.inside * sd.inside;
              const innerBody =
                inInt === 1n
                  ? rebuildProduct(nonRat)
                  : { type: 'binary' as const, op: '*' as const, left: { type: 'number' as const, value: inInt.toString() }, right: rebuildProduct(nonRat) };
              return simplifyAst(
                { type: 'binary', op: '*', left: outRat.toNode(), right: { type: 'call', name: 'sqrt', args: [innerBody] } },
                depth + 1,
              );
            }
          }
        }
      }

      if ((node.name === 'cbrt' && args.length === 1) || (node.name === 'root' && args.length === 2)) {
        const idxNode: MathNode = node.name === 'cbrt' ? { type: 'number', value: '3' } : args[1];
        const nRat = nodeToRational(idxNode);

        if (nRat?.isOne()) return x;
        if (nRat && nRat.isInteger() && nRat.num === 2n) {
          return simplifyAst({ type: 'call', name: 'sqrt', args: [x] }, depth + 1);
        }
        if (nRat && nRat.isInteger() && nRat.num < 0n) {
          const posRoot = simplifyAst(
            { type: 'call', name: 'root', args: [x, { type: 'number', value: (-nRat.num).toString() }] },
            depth + 1,
          );
          return simplifyAst({ type: 'binary', op: '/', left: { type: 'number', value: '1' }, right: posRoot }, depth + 1);
        }

        // Simplify root(a^k, n) for exact powers (e.g. root(2^100, 100) = 2, root(10^1000, 100) = 10^10)
        if (x.type === 'binary' && x.op === '^' && nRat && nRat.isInteger() && nRat.num >= 2n) {
          const kRat = nodeToRational(x.right);
          const baseRat = nodeToRational(x.left);
          if (nodesEqual(x.right, idxNode) && baseRat) {
            if (baseRat.num >= 0n || nRat.num % 2n === 1n) return x.left;
            return baseRat.neg().toNode();
          }
          if (kRat && kRat.isInteger() && kRat.num > 0n && baseRat && (baseRat.num >= 0n || nRat.num % 2n === 1n)) {
            const q = kRat.num / nRat.num;
            const rem = kRat.num % nRat.num;
            if (q > 0n) {
              const outTerm: MathNode =
                q === 1n
                  ? x.left
                  : simplifyAst({ type: 'binary', op: '^', left: x.left, right: { type: 'number', value: q.toString() } }, depth + 1);
              if (rem === 0n) return outTerm;
              const remPow: MathNode =
                rem === 1n
                  ? x.left
                  : { type: 'binary', op: '^', left: x.left, right: { type: 'number', value: rem.toString() } };
              return simplifyAst(
                { type: 'binary', op: '*', left: outTerm, right: { type: 'call', name: 'root', args: [remPow, idxNode] } },
                depth + 1,
              );
            }
          }
        }

        const r = nodeToRational(x);
        if (r && nRat && nRat.isInteger() && nRat.num >= 2n) {
          const nInt = nRat.num;
          if (r.isZero()) return { type: 'number', value: '0' };
          if (r.isOne()) return { type: 'number', value: '1' };
          if (r.num < 0n && nInt % 2n === 1n) {
            const posNode = simplifyAst(
              { type: 'call', name: node.name, args: node.name === 'cbrt' ? [r.neg().toNode()] : [r.neg().toNode(), idxNode] },
              depth + 1,
            );
            return simplifyAst({ type: 'unary', op: '-', arg: posNode }, depth + 1);
          }
          if (r.num > 0n) {
            const sn = simplifyIntegerNthRoot(r.num, nInt);
            const sd = simplifyIntegerNthRoot(r.den, nInt);
            if (sn.inside === 1n && sd.inside === 1n) {
              return new BigRational(sn.outside, sd.outside).toNode();
            }
            if (sd.inside === 1n && sn.outside > 1n) {
              const rootTerm: MathNode =
                node.name === 'cbrt'
                  ? { type: 'call', name: 'cbrt', args: [{ type: 'number', value: sn.inside.toString() }] }
                  : { type: 'call', name: 'root', args: [{ type: 'number', value: sn.inside.toString() }, idxNode] };
              return simplifyAst(
                { type: 'binary', op: '*', left: new BigRational(sn.outside, sd.outside).toNode(), right: rootTerm },
                depth + 1,
              );
            }
            if (sd.inside > 1n && nInt <= 12n && sd.inside <= 10000n) {
              const mult = sd.inside ** (nInt - 1n);
              const sn2 = simplifyIntegerNthRoot(sn.inside * mult, nInt);
              const outRat = new BigRational(sn.outside * sn2.outside, sd.outside * sd.inside);
              if (sn2.inside === 1n) return outRat.toNode();
              const rootTerm: MathNode =
                node.name === 'cbrt'
                  ? { type: 'call', name: 'cbrt', args: [{ type: 'number', value: sn2.inside.toString() }] }
                  : { type: 'call', name: 'root', args: [{ type: 'number', value: sn2.inside.toString() }, idxNode] };
              return simplifyAst({ type: 'binary', op: '*', left: outRat.toNode(), right: rootTerm }, depth + 1);
            }
          }
        }
      }

      if (node.name === 'ln' && args.length === 1) {
        if (x.type === 'number' && x.value === '1') return { type: 'number', value: '0' };
        if (x.type === 'constant' && x.name === 'e') return { type: 'number', value: '1' };
        if (x.type === 'binary' && x.op === '^' && x.left.type === 'constant' && x.left.name === 'e') {
          return x.right;
        }
      }

      if (node.name === 'exp' && args.length === 1) {
        if (x.type === 'number' && x.value === '0') return { type: 'number', value: '1' };
        if (x.type === 'number' && x.value === '1') return { type: 'constant', name: 'e' };
        if (x.type === 'call' && x.name === 'ln' && x.args.length === 1) return x.args[0];
      }

      if ((node.name === 'sin' || node.name === 'cos' || node.name === 'tan') && args.length === 1) {
        if (angleMode === 'rad') {
          const piMult = extractPiMultiple(x);
          if (piMult) {
            const exact = exactTrigOfPiMultiple(node.name, piMult);
            if (exact) return exact;
          }
        } else {
          const rat = nodeToRational(x);
          if (rat) {
            const halfTurn = angleMode === 'deg' ? 180n : 200n;
            const piMult = rat.div(new BigRational(halfTurn, 1n));
            const exact = exactTrigOfPiMultiple(node.name, piMult);
            if (exact) return exact;
          }
        }
      }

      return { type: 'call', name: node.name, args };
    }

    case 'binary': {
      const left = simplifyAst(node.left, depth + 1, angleMode);
      const right = simplifyAst(node.right, depth + 1, angleMode);

      if (node.op === '=') {
        return { type: 'binary', op: '=', left, right };
      }

      // Rational constant folding
      const lRat = nodeToRational(left);
      const rRat = nodeToRational(right);
      if (lRat && rRat) {
        if (node.op === '+') return lRat.add(rRat).toNode();
        if (node.op === '-') return lRat.sub(rRat).toNode();
        if (node.op === '*') return lRat.mul(rRat).toNode();
        if (node.op === '/' && !rRat.isZero()) return lRat.div(rRat).toNode();
        if (node.op === '^' && rRat.isInteger() && rRat.num >= -50n && rRat.num <= 50n) {
          const exp = Number(rRat.num);
          if (exp === 0) return { type: 'number', value: '1' };
          if (exp > 0) {
            return new BigRational(lRat.num ** BigInt(exp), lRat.den ** BigInt(exp)).toNode();
          }
          if (!lRat.isZero()) {
            const p = BigInt(-exp);
            return new BigRational(lRat.den ** p, lRat.num ** p).toNode();
          }
        }
      }

      // Identity rules
      if (node.op === '+') {
        if (lRat?.isZero()) return right;
        if (rRat?.isZero()) return left;
        return combineSumTerms(flattenSum({ type: 'binary', op: '+', left, right }));
      }

      if (node.op === '-') {
        if (rRat?.isZero()) return left;
        if (lRat?.isZero()) return simplifyAst({ type: 'unary', op: '-', arg: right }, depth + 1);
        if (nodesEqual(left, right)) return { type: 'number', value: '0' };
        return combineSumTerms(
          flattenSum({
            type: 'binary',
            op: '+',
            left,
            right: { type: 'unary', op: '-', arg: right },
          }),
        );
      }

      if (node.op === '*') {
        if (lRat?.isZero() || rRat?.isZero()) return { type: 'number', value: '0' };
        if (lRat?.isOne()) return right;
        if (rRat?.isOne()) return left;
        if (lRat && lRat.num === -1n && lRat.den === 1n) {
          return simplifyAst({ type: 'unary', op: '-', arg: right }, depth + 1);
        }
        if (rRat && rRat.num === -1n && rRat.den === 1n) {
          return simplifyAst({ type: 'unary', op: '-', arg: left }, depth + 1);
        }
        return combineProductTerms(flattenProduct({ type: 'binary', op: '*', left, right }));
      }

      if (node.op === '/') {
        if (lRat?.isZero()) return { type: 'number', value: '0' };
        if (rRat?.isOne()) return left;
        if (rRat && rRat.num === -1n && rRat.den === 1n) {
          return simplifyAst({ type: 'unary', op: '-', arg: left }, depth + 1);
        }
        if (nodesEqual(left, right)) return { type: 'number', value: '1' };
        // Divide rational by rational inside product: (a*x)/b -> (a/b)*x
        if (rRat) {
          return combineProductTerms(flattenProduct({ type: 'binary', op: '*', left, right: new BigRational(rRat.den, rRat.num).toNode() }));
        }
        const rationalized = rationalizeRadicalDenominator(left, right, depth);
        if (rationalized) return rationalized;
        return { type: 'binary', op: '/', left, right };
      }

      if (node.op === '^') {
        if (rRat?.isZero()) return { type: 'number', value: '1' };
        if (rRat?.isOne()) return left;
        if (lRat?.isZero()) return { type: 'number', value: '0' };
        if (lRat?.isOne()) return { type: 'number', value: '1' };
        if (left.type === 'imaginary' && rRat?.isInteger()) {
          const mod4 = ((Number(rRat.num % 4n) + 4) % 4);
          if (mod4 === 0) return { type: 'number', value: '1' };
          if (mod4 === 1) return { type: 'imaginary' };
          if (mod4 === 2) return { type: 'unary', op: '-', arg: { type: 'number', value: '1' } };
          return { type: 'unary', op: '-', arg: { type: 'imaginary' } };
        }
        if (left.type === 'call' && left.name === 'sqrt' && left.args.length === 1 && rRat?.isInteger() && rRat.num === 2n) {
          return left.args[0];
        }
        if (left.type === 'call' && left.name === 'cbrt' && left.args.length === 1 && rRat?.isInteger() && rRat.num === 3n) {
          return left.args[0];
        }
        if (left.type === 'call' && left.name === 'root' && left.args.length === 2 && nodesEqual(left.args[1], right)) {
          return left.args[0];
        }
        // (a^b)^c -> a^(b*c) for integer c
        if (left.type === 'binary' && left.op === '^' && rRat?.isInteger()) {
          const newExp = simplifyAst({ type: 'binary', op: '*', left: left.right, right }, depth + 1);
          return simplifyAst({ type: 'binary', op: '^', left: left.left, right: newExp }, depth + 1);
        }
        return { type: 'binary', op: '^', left, right };
      }

      return { type: 'binary', op: node.op, left, right };
    }
  }
}

function flattenSum(node: MathNode, sign = 1): Array<{ coeff: BigRational; term: MathNode | null }> {
  if (node.type === 'binary' && node.op === '+') {
    return [...flattenSum(node.left, sign), ...flattenSum(node.right, sign)];
  }
  if (node.type === 'binary' && node.op === '-') {
    return [...flattenSum(node.left, sign), ...flattenSum(node.right, -sign)];
  }
  if (node.type === 'unary' && node.op === '-') {
    return flattenSum(node.arg, -sign);
  }
  const rat = nodeToRational(node);
  if (rat) {
    return [{ coeff: sign < 0 ? rat.neg() : rat, term: null }];
  }
  // Extract leading rational factor from product
  const factors = flattenProduct(node);
  let coeff = sign < 0 ? BigRational.NEG_ONE : BigRational.ONE;
  const nonConst: MathNode[] = [];
  for (const f of factors) {
    const fr = nodeToRational(f);
    if (fr) coeff = coeff.mul(fr);
    else nonConst.push(f);
  }
  if (nonConst.length === 0) {
    return [{ coeff, term: null }];
  }
  return [{ coeff, term: rebuildProduct(nonConst) }];
}

function combineSumTerms(items: Array<{ coeff: BigRational; term: MathNode | null }>): MathNode {
  let constantSum = BigRational.ZERO;
  const map = new Map<string, { coeff: BigRational; term: MathNode }>();

  for (const item of items) {
    if (!item.term) {
      constantSum = constantSum.add(item.coeff);
    } else {
      const key = astToText(item.term);
      const existing = map.get(key);
      if (existing) {
        existing.coeff = existing.coeff.add(item.coeff);
      } else {
        map.set(key, { coeff: item.coeff, term: item.term });
      }
    }
  }

  const parts: MathNode[] = [];
  for (const { coeff, term } of map.values()) {
    if (coeff.isZero()) continue;
    if (coeff.isOne()) parts.push(term);
    else if (coeff.num === -1n && coeff.den === 1n) parts.push({ type: 'unary', op: '-', arg: term });
    else parts.push({ type: 'binary', op: '*', left: coeff.toNode(), right: term });
  }
  if (!constantSum.isZero()) {
    parts.push(constantSum.toNode());
  }
  if (parts.length === 0) return { type: 'number', value: '0' };
  let acc = parts[0];
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === 'unary' && p.op === '-') {
      acc = { type: 'binary', op: '-', left: acc, right: p.arg };
    } else if (p.type === 'binary' && p.op === '*' && p.left.type === 'unary' && p.left.op === '-') {
      const posLeft = p.left.arg;
      const rhs: MathNode = posLeft.type === 'number' && posLeft.value === '1' ? p.right : { type: 'binary', op: '*', left: posLeft, right: p.right };
      acc = { type: 'binary', op: '-', left: acc, right: rhs };
    } else {
      acc = { type: 'binary', op: '+', left: acc, right: p };
    }
  }
  return acc;
}

function flattenProduct(node: MathNode): MathNode[] {
  if (node.type === 'binary' && node.op === '*') {
    return [...flattenProduct(node.left), ...flattenProduct(node.right)];
  }
  return [node];
}

function rebuildProduct(factors: MathNode[]): MathNode {
  if (factors.length === 0) return { type: 'number', value: '1' };
  const sorted = [...factors].sort((a, b) => astToText(a).localeCompare(astToText(b)));
  let acc = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    acc = { type: 'binary', op: '*', left: acc, right: sorted[i] };
  }
  return acc;
}

function combineProductTerms(factors: MathNode[]): MathNode {
  let numCoeff = BigRational.ONE;
  const bases = new Map<string, { base: MathNode; exp: MathNode }>();

  for (const f of factors) {
    const r = nodeToRational(f);
    if (r) {
      numCoeff = numCoeff.mul(r);
      continue;
    }
    let base = f;
    let exp: MathNode = { type: 'number', value: '1' };
    if (f.type === 'binary' && f.op === '^') {
      base = f.left;
      exp = f.right;
    }
    const key = astToText(base);
    const existing = bases.get(key);
    if (existing) {
      existing.exp = simplifyAst({ type: 'binary', op: '+', left: existing.exp, right: exp });
    } else {
      bases.set(key, { base, exp });
    }
  }

  if (numCoeff.isZero()) return { type: 'number', value: '0' };

  const outFactors: MathNode[] = [];
  let mergedSqrtRat = BigRational.ONE;
  let hasSqrtRat = false;
  const nthRootRats = new Map<string, { idx: bigint; rad: BigRational; origName: 'cbrt' | 'root' }>();

  for (const { base, exp } of bases.values()) {
    const er = nodeToRational(exp);
    if (er?.isZero()) continue;

    // Simplify (sqrt(r))^k or (root(r, n))^k for positive integer powers
    if (er?.isInteger() && er.num >= 2n) {
      if (base.type === 'call' && base.name === 'sqrt' && base.args.length === 1) {
        const q = er.num / 2n;
        const rem = er.num % 2n;
        const argRat = nodeToRational(base.args[0]);
        if (argRat && argRat.num >= 0n) {
          if (q <= 20n) {
            numCoeff = numCoeff.mul(new BigRational(argRat.num ** q, argRat.den ** q));
          } else {
            outFactors.push({ type: 'binary', op: '^', left: base.args[0], right: { type: 'number', value: q.toString() } });
          }
          if (rem === 1n) {
            mergedSqrtRat = mergedSqrtRat.mul(argRat);
            hasSqrtRat = true;
          }
          continue;
        }
      }
      if (
        base.type === 'call' &&
        ((base.name === 'cbrt' && base.args.length === 1) || (base.name === 'root' && base.args.length === 2))
      ) {
        const idxNode: MathNode = base.name === 'cbrt' ? { type: 'number', value: '3' } : base.args[1];
        const nRat = nodeToRational(idxNode);
        if (nRat && nRat.isInteger() && nRat.num >= 2n && er.num >= nRat.num) {
          const q = er.num / nRat.num;
          const rem = er.num % nRat.num;
          const baseArgRat = nodeToRational(base.args[0]);
          if (baseArgRat && (baseArgRat.num >= 0n || nRat.num % 2n === 1n)) {
            if (q <= 20n) {
              numCoeff = numCoeff.mul(new BigRational(baseArgRat.num ** q, baseArgRat.den ** q));
            } else {
              outFactors.push({ type: 'binary', op: '^', left: base.args[0], right: { type: 'number', value: q.toString() } });
            }
            if (rem > 0n) {
              const remNode = rem === 1n ? base : { type: 'binary' as const, op: '^' as const, left: base, right: { type: 'number' as const, value: rem.toString() } };
              outFactors.push(remNode);
            }
            continue;
          }
        }
      }
    }

    if (er?.isOne()) {
      // Combine positive rational square roots: sqrt(2) * sqrt(3) -> sqrt(6), sqrt(2) * sqrt(8) -> 4
      if (base.type === 'call' && base.name === 'sqrt' && base.args.length === 1) {
        const r = nodeToRational(base.args[0]);
        if (r && r.num > 0n) {
          mergedSqrtRat = mergedSqrtRat.mul(r);
          hasSqrtRat = true;
          continue;
        }
      }
      // Combine positive rational nth roots with matching index
      if (
        base.type === 'call' &&
        ((base.name === 'cbrt' && base.args.length === 1) || (base.name === 'root' && base.args.length === 2))
      ) {
        const r = nodeToRational(base.args[0]);
        const idxNode: MathNode = base.name === 'cbrt' ? { type: 'number', value: '3' } : base.args[1];
        const nRat = nodeToRational(idxNode);
        if (r && r.num > 0n && nRat && nRat.isInteger() && nRat.num >= 2n) {
          const nKey = nRat.num.toString();
          const prev = nthRootRats.get(nKey);
          if (prev) {
            prev.rad = prev.rad.mul(r);
          } else {
            nthRootRats.set(nKey, { idx: nRat.num, rad: r, origName: base.name as 'cbrt' | 'root' });
          }
          continue;
        }
      }
      outFactors.push(base);
    } else if (base.type === 'imaginary' && er?.isInteger()) {
      const reduced = simplifyAst({ type: 'binary', op: '^', left: base, right: exp });
      const rr = nodeToRational(reduced);
      if (rr) {
        numCoeff = numCoeff.mul(rr);
      } else if (reduced.type === 'unary' && reduced.op === '-' && reduced.arg.type === 'imaginary') {
        numCoeff = numCoeff.neg();
        outFactors.push(reduced.arg);
      } else {
        outFactors.push(reduced);
      }
    } else {
      outFactors.push({ type: 'binary', op: '^', left: base, right: exp });
    }
  }

  if (hasSqrtRat) {
    const simplifiedSqrt = simplifyAst({ type: 'call', name: 'sqrt', args: [mergedSqrtRat.toNode()] });
    for (const sf of flattenProduct(simplifiedSqrt)) {
      const r = nodeToRational(sf);
      if (r) numCoeff = numCoeff.mul(r);
      else outFactors.push(sf);
    }
  }

  for (const entry of nthRootRats.values()) {
    const callNode: MathNode =
      entry.origName === 'cbrt' && entry.idx === 3n
        ? { type: 'call', name: 'cbrt', args: [entry.rad.toNode()] }
        : { type: 'call', name: 'root', args: [entry.rad.toNode(), { type: 'number', value: entry.idx.toString() }] };
    const simplifiedRoot = simplifyAst(callNode);
    for (const sf of flattenProduct(simplifiedRoot)) {
      const r = nodeToRational(sf);
      if (r) numCoeff = numCoeff.mul(r);
      else outFactors.push(sf);
    }
  }

  if (outFactors.length === 0) return numCoeff.toNode();
  const body = rebuildProduct(outFactors);
  if (numCoeff.isOne()) return body;
  if (numCoeff.num === -1n && numCoeff.den === 1n) return { type: 'unary', op: '-', arg: body };
  return { type: 'binary', op: '*', left: numCoeff.toNode(), right: body };
}

function parseQuadraticSurdTerm(node: MathNode): { coeff: BigRational; rad: BigRational } | null {
  const rat = nodeToRational(node);
  if (rat) return { coeff: rat, rad: BigRational.ONE };

  if (node.type === 'unary' && node.op === '-') {
    const inner = parseQuadraticSurdTerm(node.arg);
    return inner ? { coeff: inner.coeff.neg(), rad: inner.rad } : null;
  }

  const factors = flattenProduct(node);
  let coeff = BigRational.ONE;
  let rad: BigRational | null = null;
  for (const f of factors) {
    const r = nodeToRational(f);
    if (r) {
      coeff = coeff.mul(r);
      continue;
    }
    if (f.type === 'call' && f.name === 'sqrt' && f.args.length === 1) {
      const rr = nodeToRational(f.args[0]);
      if (rr && rr.num > 0n && rad === null) {
        rad = rr;
        continue;
      }
    }
    return null;
  }
  return rad ? { coeff, rad } : null;
}

function rationalizeRadicalDenominator(left: MathNode, right: MathNode, depth: number): MathNode | null {
  if (depth > 30) return null;

  // 1. Monomial radical denominator: c * sqrt(d) or c * root(d, n)
  const rFactors = flattenProduct(right);
  let denCoeff = BigRational.ONE;
  let radCall: MathNode | null = null;
  let onlyMonomialRadical = true;
  for (const f of rFactors) {
    const fr = nodeToRational(f);
    if (fr) {
      denCoeff = denCoeff.mul(fr);
      continue;
    }
    if (
      !radCall &&
      f.type === 'call' &&
      ((f.name === 'sqrt' && f.args.length === 1) ||
        (f.name === 'cbrt' && f.args.length === 1) ||
        (f.name === 'root' && f.args.length === 2))
    ) {
      radCall = f;
      continue;
    }
    onlyMonomialRadical = false;
    break;
  }

  if (onlyMonomialRadical && radCall && radCall.type === 'call') {
    const radArg = nodeToRational(radCall.args[0]);
    if (radArg && radArg.num > 0n) {
      if (radCall.name === 'sqrt') {
        const newDen = denCoeff.mul(radArg);
        if (!newDen.isZero()) {
          return simplifyAst(
            {
              type: 'binary',
              op: '/',
              left: { type: 'binary', op: '*', left, right: radCall },
              right: newDen.toNode(),
            },
            depth + 1,
          );
        }
      } else {
        const idxNode = radCall.name === 'cbrt' ? ({ type: 'number', value: '3' } as MathNode) : radCall.args[1];
        const nRat = nodeToRational(idxNode);
        if (nRat && nRat.isInteger() && nRat.num >= 2n && nRat.num <= 12n && radArg.num <= 10000n && radArg.den <= 10000n) {
          const nMinus1 = nRat.num - 1n;
          const conjArg = new BigRational(radArg.num ** nMinus1, radArg.den ** nMinus1);
          const conjCall: MathNode =
            radCall.name === 'cbrt'
              ? { type: 'call', name: 'cbrt', args: [conjArg.toNode()] }
              : { type: 'call', name: 'root', args: [conjArg.toNode(), idxNode] };
          const newDen = denCoeff.mul(radArg);
          if (!newDen.isZero()) {
            return simplifyAst(
              {
                type: 'binary',
                op: '/',
                left: { type: 'binary', op: '*', left, right: conjCall },
                right: newDen.toNode(),
              },
              depth + 1,
            );
          }
        }
      }
    }
  }

  // 2. Binomial quadratic surd denominator: T1 + T2 or T1 - T2 where T1, T2 are rational or c*sqrt(r)
  if (right.type === 'binary' && (right.op === '+' || right.op === '-')) {
    const t1 = parseQuadraticSurdTerm(right.left);
    const t2Raw = parseQuadraticSurdTerm(right.right);
    if (t1 && t2Raw) {
      const t2 = right.op === '-' ? { coeff: t2Raw.coeff.neg(), rad: t2Raw.rad } : t2Raw;
      if (!t1.rad.isOne() || !t2.rad.isOne()) {
        const sq1 = t1.coeff.mul(t1.coeff).mul(t1.rad);
        const sq2 = t2.coeff.mul(t2.coeff).mul(t2.rad);
        const denomRat = sq1.sub(sq2);
        if (!denomRat.isZero()) {
          const conjOp: '+' | '-' = right.op === '+' ? '-' : '+';
          const conjugate: MathNode = { type: 'binary', op: conjOp, left: right.left, right: right.right };
          const numExpanded = expandAst({ type: 'binary', op: '*', left, right: conjugate });
          return simplifyAst({ type: 'binary', op: '/', left: numExpanded, right: denomRat.toNode() }, depth + 1);
        }
      }
    }
  }

  return null;
}

function multiplyExpandedSums(l: MathNode, r: MathNode): MathNode {
  const lTerms = flattenSum(l);
  const rTerms = flattenSum(r);
  const sumTerms: Array<{ coeff: BigRational; term: MathNode | null }> = [];
  for (const lt of lTerms) {
    for (const rt of rTerms) {
      const coeff = lt.coeff.mul(rt.coeff);
      const prod =
        lt.term && rt.term
          ? simplifyAst({ type: 'binary', op: '*', left: lt.term, right: rt.term })
          : lt.term ?? rt.term;
      sumTerms.push({ coeff, term: prod });
    }
  }
  return simplifyAst(combineSumTerms(sumTerms));
}

/**
 * Expands products over sums and small integer powers of sums.
 */
export function expandAst(node: MathNode): MathNode {
  const s = simplifyAst(node);
  if (s.type === 'unary' && s.op === '-') {
    return simplifyAst({ type: 'unary', op: '-', arg: expandAst(s.arg) });
  }
  if (s.type === 'binary') {
    const l = expandAst(s.left);
    const r = expandAst(s.right);
    if (s.op === '+' || s.op === '-') {
      return simplifyAst({ type: 'binary', op: s.op, left: l, right: r });
    }
    if (s.op === '*') {
      return multiplyExpandedSums(l, r);
    }
    if (s.op === '^') {
      const expRat = nodeToRational(r);
      const isCompoundBase =
        l.type === 'binary' && (l.op === '+' || l.op === '-' || l.op === '*');
      if (isCompoundBase && expRat && expRat.isInteger() && expRat.num >= 2n && expRat.num <= 10n) {
        let acc: MathNode = l;
        for (let i = 1; i < Number(expRat.num); i++) {
          acc = multiplyExpandedSums(acc, l);
        }
        return simplifyAst(acc);
      }
      return simplifyAst({ type: 'binary', op: '^', left: l, right: r });
    }
  }
  return s;
}

/**
 * Univariate polynomial helper over BigRational for factoring & polynomial division.
 * Coefficients ordered by degree: coeffs[k] is coeff of x^k.
 */
export function extractUnivariatePoly(node: MathNode, variable: string): BigRational[] | null {
  const expanded = expandAst(node);
  const terms = flattenSum(expanded);
  const coeffs: BigRational[] = [];

  function setCoeff(deg: number, val: BigRational) {
    while (coeffs.length <= deg) coeffs.push(BigRational.ZERO);
    coeffs[deg] = coeffs[deg].add(val);
  }

  for (const { coeff, term } of terms) {
    if (!term) {
      setCoeff(0, coeff);
      continue;
    }
    const factors = flattenProduct(term);
    let deg = 0;
    let extraCoeff = coeff;
    for (const f of factors) {
      if (f.type === 'symbol' && f.name === variable) {
        deg += 1;
      } else if (f.type === 'binary' && f.op === '^' && f.left.type === 'symbol' && f.left.name === variable) {
        const er = nodeToRational(f.right);
        if (!er || !er.isInteger() || er.num < 0n || er.num > 40n) return null;
        deg += Number(er.num);
      } else {
        const fr = nodeToRational(f);
        if (!fr) return null;
        extraCoeff = extraCoeff.mul(fr);
      }
    }
    setCoeff(deg, extraCoeff);
  }

  while (coeffs.length > 1 && coeffs[coeffs.length - 1].isZero()) {
    coeffs.pop();
  }
  return coeffs;
}

export function polyToAst(coeffs: BigRational[], variable: string): MathNode {
  let acc: MathNode = { type: 'number', value: '0' };
  for (let d = coeffs.length - 1; d >= 0; d--) {
    const c = coeffs[d];
    if (c.isZero()) continue;
    let term: MathNode;
    if (d === 0) term = c.toNode();
    else {
      const xPow: MathNode =
        d === 1
          ? { type: 'symbol', name: variable }
          : { type: 'binary', op: '^', left: { type: 'symbol', name: variable }, right: { type: 'number', value: d.toString() } };
      term = c.isOne() ? xPow : { type: 'binary', op: '*', left: c.toNode(), right: xPow };
    }
    acc = acc.type === 'number' && acc.value === '0' ? term : { type: 'binary', op: '+', left: acc, right: term };
  }
  return simplifyAst(acc);
}

/**
 * Factors univariate polynomials (common factor, difference of squares, rational root theorem).
 */
export function factorAst(node: MathNode, variable = 'x'): MathNode {
  const poly = extractUnivariatePoly(node, variable);
  if (!poly || poly.length <= 1) return simplifyAst(node);

  // Convert to integer polynomial by clearing denominators
  let commonDen = 1n;
  for (const c of poly) {
    commonDen = (commonDen * c.den) / gcdBigInt(commonDen, c.den);
  }
  const intCoeffs = poly.map((c) => c.mul(new BigRational(commonDen, 1n)).num);

  // Content GCD
  let content = 0n;
  for (const c of intCoeffs) {
    content = content === 0n ? (c < 0n ? -c : c) : gcdBigInt(content, c);
  }
  if (content === 0n) return { type: 'number', value: '0' };
  const prim = intCoeffs.map((c) => c / content);
  let leadingScalar = new BigRational(content, commonDen);
  if (prim[prim.length - 1] < 0n) {
    for (let i = 0; i < prim.length; i++) prim[i] = -prim[i];
    leadingScalar = leadingScalar.neg();
  }

  const factors: MathNode[] = [];
  // Factor out x^k
  let xPow = 0;
  while (xPow < prim.length && prim[xPow] === 0n) xPow++;
  if (xPow > 0) {
    factors.push(
      xPow === 1
        ? { type: 'symbol', name: variable }
        : { type: 'binary', op: '^', left: { type: 'symbol', name: variable }, right: { type: 'number', value: xPow.toString() } },
    );
  }

  let rem = prim.slice(xPow);
  // Rational root search for linear factors (px - q)
  const findLinearFactor = (p: bigint[]): { q: bigint; d: bigint; quotient: bigint[] } | null => {
    if (p.length <= 1) return null;
    const a0 = p[0] < 0n ? -p[0] : p[0];
    const an = p[p.length - 1] < 0n ? -p[p.length - 1] : p[p.length - 1];
    const pDivs = smallDivisors(a0);
    const qDivs = smallDivisors(an);
    for (const num of pDivs) {
      for (const den of qDivs) {
        if (gcdBigInt(num, den) !== 1n) continue;
        for (const sign of [1n, -1n]) {
          const rNum = sign * num;
          // Synthetic division check at r = rNum / den
          const qPoly = dividePolyByLinear(p, rNum, den);
          if (qPoly) return { q: rNum, d: den, quotient: qPoly };
        }
      }
    }
    return null;
  };

  while (rem.length > 2) {
    const hit = findLinearFactor(rem);
    if (!hit) break;
    // Factor is (d*x - q)
    const linNode = simplifyAst({
      type: 'binary',
      op: '-',
      left: { type: 'binary', op: '*', left: { type: 'number', value: hit.d.toString() }, right: { type: 'symbol', name: variable } },
      right: new BigRational(hit.q, 1n).toNode(),
    });
    factors.push(linNode);
    rem = hit.quotient;
  }

  if (rem.length > 1 || (rem.length === 1 && rem[0] !== 1n)) {
    factors.push(polyToAst(rem.map((v) => new BigRational(v, 1n)), variable));
  }

  if (factors.length === 0) return leadingScalar.toNode();
  let acc = factors[0];
  for (let i = 1; i < factors.length; i++) {
    acc = { type: 'binary', op: '*', left: acc, right: factors[i] };
  }
  if (!leadingScalar.isOne()) {
    acc = { type: 'binary', op: '*', left: leadingScalar.toNode(), right: acc };
  }
  return acc;
}

function smallDivisors(n: bigint): bigint[] {
  const absN = n < 0n ? -n : n;
  if (absN === 0n) return [1n];
  if (absN > 1000000n) return [1n, absN];
  const num = Number(absN);
  const divs: bigint[] = [];
  for (let i = 1; i * i <= num; i++) {
    if (num % i === 0) {
      divs.push(BigInt(i));
      if (i * i !== num) divs.push(BigInt(num / i));
    }
  }
  return divs;
}

function dividePolyByLinear(p: bigint[], q: bigint, d: bigint): bigint[] | null {
  // Check if p(q/d) == 0 and compute p(x) / (d*x - q)
  const n = p.length - 1;
  const quotient = new Array<bigint>(n).fill(0n);
  let carry = p[n];
  for (let i = n - 1; i >= 0; i--) {
    if (carry % d !== 0n) return null;
    const term = carry / d;
    quotient[i] = term;
    carry = p[i] + term * q;
  }
  return carry === 0n ? quotient : null;
}

export function polynomialDivision(
  dividend: BigRational[],
  divisor: BigRational[],
): { quotient: BigRational[]; remainder: BigRational[] } {
  const rem = [...dividend];
  const degDiv = divisor.length - 1;
  if (degDiv < 0 || divisor[degDiv].isZero()) {
    throw new Error('Polynomial division by zero');
  }
  if (rem.length - 1 < degDiv) {
    return { quotient: [BigRational.ZERO], remainder: rem };
  }
  const quotient = new Array<BigRational>(rem.length - degDiv).fill(BigRational.ZERO);
  for (let k = rem.length - 1; k >= degDiv; k--) {
    const factor = rem[k].div(divisor[degDiv]);
    quotient[k - degDiv] = factor;
    for (let j = 0; j <= degDiv; j++) {
      rem[k - degDiv + j] = rem[k - degDiv + j].sub(factor.mul(divisor[j]));
    }
  }
  while (rem.length > 1 && rem[rem.length - 1].isZero()) rem.pop();
  return { quotient, remainder: rem };
}

export function formatAstPair(node: MathNode): { text: string; latex: string } {
  return { text: astToText(node), latex: astToLatex(node) };
}
