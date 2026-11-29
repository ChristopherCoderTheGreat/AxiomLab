import { BigDec } from '../engines/bigdec/BigDec';
import { runBigDecEvaluation } from '../engines/bigdec/BigDecEvaluator';
import { astToLatex, astToText, collectVariables, parseExpression } from '../engines/parser/Parser';
import {
  BigRational,
  expandAst,
  gcdBigInt,
  nodeToRational,
  simplifyAst,
  simplifyIntegerNthRoot,
  simplifyIntegerSqrt,
} from '../engines/symbolic/Simplify';
import { MathNode } from '../types/math';

export interface SolverStep {
  title: string;
  latex: string;
  explanation: string;
}

export interface RadicalSimplificationResult {
  input: string;
  inputLatex: string;
  simplifiedText: string;
  simplifiedLatex: string;
  numericValue?: string;
  scientificNotation?: string;
  isExactRational: boolean;
  steps: SolverStep[];
}

export interface FractionSimplificationResult {
  input: string;
  inputLatex: string;
  numerator: string;
  denominator: string;
  simplifiedText: string;
  simplifiedLatex: string;
  mixedNumberText?: string;
  mixedNumberLatex?: string;
  decimalText: string;
  repeatingDecimalText?: string;
  percentageText: string;
  scientificText: string;
  scientificLatex: string;
  reciprocalText?: string;
  reciprocalLatex?: string;
  gcdUsed?: string;
  isInteger: boolean;
  steps: SolverStep[];
}

export interface ScientificNotationResult {
  input: string;
  mantissa: string;
  exponent: number;
  scientificText: string;
  scientificLatex: string;
  eNotation: string;
  engineeringText: string;
  engineeringLatex: string;
  standardDecimal: string;
  standardGrouped: string;
  significantDigits: number;
  orderOfMagnitude: number;
  steps: SolverStep[];
}

function primeFactorization(n: bigint): Array<{ prime: bigint; power: number }> {
  if (n <= 1n) return [];
  const factors: Array<{ prime: bigint; power: number }> = [];
  let rem = n;
  const tryDiv = (p: bigint) => {
    let count = 0;
    while (rem % p === 0n) {
      rem /= p;
      count++;
    }
    if (count > 0) factors.push({ prime: p, power: count });
  };
  tryDiv(2n);
  for (let d = 3n; d * d <= rem && d <= 100000n; d += 2n) {
    if (rem % d === 0n) tryDiv(d);
  }
  if (rem > 1n) factors.push({ prime: rem, power: 1 });
  return factors;
}

function collectRadicalCalls(node: MathNode, out: Array<{ name: string; radicand: MathNode; index: bigint }> = []) {
  if (node.type === 'call') {
    if (node.name === 'sqrt' && node.args.length === 1) {
      out.push({ name: 'sqrt', radicand: node.args[0], index: 2n });
    } else if (node.name === 'cbrt' && node.args.length === 1) {
      out.push({ name: 'cbrt', radicand: node.args[0], index: 3n });
    } else if (node.name === 'root' && node.args.length === 2) {
      const idxRat = nodeToRational(node.args[1]);
      if (idxRat && idxRat.isInteger() && idxRat.num >= 2n) {
        out.push({ name: 'root', radicand: node.args[0], index: idxRat.num });
      }
    }
    for (const a of node.args) collectRadicalCalls(a, out);
  } else if (node.type === 'unary') {
    collectRadicalCalls(node.arg, out);
  } else if (node.type === 'binary') {
    collectRadicalCalls(node.left, out);
    collectRadicalCalls(node.right, out);
  }
  return out;
}

/**
 * Auto Radical Simplifier with prime-power extraction and denominator rationalization steps.
 */
export function solveRadicalSimplification(rawInput: string, precisionDigits = 30): RadicalSimplificationResult {
  const input = rawInput.trim();
  if (!input) throw new Error('Enter a radical expression such as √72 or 1/(1 + √2)');

  const parsed = parseExpression(input);
  const inputLatex = astToLatex(parsed);
  const simplifiedAst = simplifyAst(parsed);
  const expanded = expandAst(simplifiedAst);
  const finalAst = astToText(expanded).length < astToText(simplifiedAst).length ? expanded : simplifiedAst;

  const simplifiedText = astToText(finalAst);
  const simplifiedLatex = astToLatex(finalAst);
  const steps: SolverStep[] = [];

  steps.push({
    title: 'Parsed Radical Expression',
    latex: inputLatex,
    explanation: 'Normalize Unicode radicals (√, ∛, ⁿ√) and LaTeX syntax into an exact symbolic tree.',
  });

  const radicals = collectRadicalCalls(parsed);
  for (const rad of radicals.slice(0, 4)) {
    const r = nodeToRational(rad.radicand);
    if (r && r.num > 0n && r.isInteger()) {
      const n = rad.index;
      const decomp = n === 2n ? simplifyIntegerSqrt(r.num) : simplifyIntegerNthRoot(r.num, n);
      const factors = r.num <= 10n ** 15n ? primeFactorization(r.num) : [];
      const factorTex =
        factors.length > 0
          ? factors.map((f) => (f.power === 1 ? `${f.prime}` : `${f.prime}^{${f.power}}`)).join(' \\cdot ')
          : r.num.toString();
      const rootTex = n === 2n ? `\\sqrt{${r.num}}` : `\\sqrt[${n}]{${r.num}}`;
      const outPow = decomp.outside ** n;
      if (decomp.outside > 1n) {
        const rhsTex =
          decomp.inside === 1n
            ? `${decomp.outside}`
            : n === 2n
              ? `${decomp.outside}\\sqrt{${decomp.inside}}`
              : `${decomp.outside}\\sqrt[${n}]{${decomp.inside}}`;
        steps.push({
          title: `Extract Perfect ${n === 2n ? 'Square' : `${n}-th Power`} Factor from ${r.num}`,
          latex: `${rootTex} = ${n === 2n ? '\\sqrt' : `\\sqrt[${n}]`}{${factorTex}} = ${n === 2n ? '\\sqrt' : `\\sqrt[${n}]`}{${outPow} \\cdot ${decomp.inside}} = ${rhsTex}`,
          explanation: `Factor out ${decomp.outside}^${n} = ${outPow}, leaving ${decomp.inside === 1n ? 'an exact integer' : `${decomp.inside} under the radical`}.`,
        });
      }
    } else if (r && !r.isInteger() && r.num > 0n) {
      const n = rad.index;
      const rootTex = n === 2n ? `\\sqrt{\\frac{${r.num}}{${r.den}}}` : `\\sqrt[${n}]{\\frac{${r.num}}{${r.den}}}`;
      const resTex = astToLatex(simplifyAst({ type: 'call', name: 'root', args: [rad.radicand, { type: 'number', value: n.toString() }] }));
      steps.push({
        title: 'Rationalize Fractional Radicand',
        latex: `${rootTex} = ${resTex}`,
        explanation: 'Split numerator and denominator radicals and rationalize the denominator.',
      });
    }
  }

  if (parsed.type === 'binary' && parsed.op === '/' && collectRadicalCalls(parsed.right).length > 0) {
    steps.push({
      title: 'Rationalize Radical Denominator',
      latex: `${inputLatex} = ${simplifiedLatex}`,
      explanation: 'Multiply numerator and denominator by the radical complement or quadratic conjugate to clear radicals from the denominator.',
    });
  }

  if (simplifiedText !== astToText(parsed) && steps.length === 1) {
    steps.push({
      title: 'Combine Like Radicals & Simplify Powers',
      latex: `${inputLatex} = ${simplifiedLatex}`,
      explanation: 'Merge like radical coefficients and cancel matching indices and powers.',
    });
  } else if (steps[steps.length - 1]?.latex !== simplifiedLatex) {
    steps.push({
      title: 'Final Simplified Form',
      latex: simplifiedLatex,
      explanation: 'All perfect powers extracted, like radical terms combined, and denominators rationalized.',
    });
  }

  let numericValue: string | undefined;
  let scientificNotation: string | undefined;
  const vars = collectVariables(finalAst);
  if (vars.size === 0) {
    try {
      const evalRes = runBigDecEvaluation(finalAst, precisionDigits, 'rad');
      numericValue = evalRes.formatted;
      scientificNotation = evalRes.scientificFormatted;
    } catch {
      // Ignore numeric errors for symbolic expressions
    }
  }

  return {
    input,
    inputLatex,
    simplifiedText,
    simplifiedLatex,
    numericValue,
    scientificNotation,
    isExactRational: nodeToRational(finalAst) !== null,
    steps,
  };
}

/**
 * Parses mixed numbers (e.g. "2 3/4"), repeating decimals ("0.(3)", "0.1(6)", "0.333..."),
 * terminating decimals ("0.375"), or full rational expressions ("(3/4 + 5/6) / (7/8)").
 */
function parseToExactRational(rawInput: string): {
  rational: BigRational;
  inputLatex: string;
  rawFraction?: { num: bigint; den: bigint };
  note?: string;
} {
  const s = rawInput.trim();

  // 1. Mixed number like "2 3/4" or "-1 5/8"
  const mixedMatch = /^([+-]?\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (mixedMatch) {
    const whole = BigInt(mixedMatch[1]);
    const num = BigInt(mixedMatch[2]);
    const den = BigInt(mixedMatch[3]);
    if (den === 0n) throw new Error('Denominator cannot be zero');
    const sign = whole < 0n || mixedMatch[1].startsWith('-') ? -1n : 1n;
    const absWhole = whole < 0n ? -whole : whole;
    const rawNum = sign * (absWhole * den + num);
    return {
      rational: new BigRational(rawNum, den),
      inputLatex: `${whole}\\frac{${num}}{${den}}`,
      rawFraction: { num: rawNum, den },
      note: 'Converted mixed number to improper fraction.',
    };
  }

  // 2. Repeating decimal with parentheses: "0.(3)", "-1.2(34)"
  const repParenMatch = /^([+-]?)(\d+)\.(\d*)\((\d+)\)$/.exec(s);
  if (repParenMatch) {
    const sign = repParenMatch[1] === '-' ? -1n : 1n;
    const intPart = repParenMatch[2];
    const nonRep = repParenMatch[3];
    const rep = repParenMatch[4];
    const k = BigInt(nonRep.length);
    const m = BigInt(rep.length);
    const allDigits = BigInt(`${intPart}${nonRep}${rep}`);
    const prefixDigits = BigInt(`${intPart}${nonRep || ''}` || '0');
    const rawNum = sign * (allDigits - prefixDigits);
    const rawDen = 10n ** (k + m) - 10n ** k;
    return {
      rational: new BigRational(rawNum, rawDen),
      inputLatex: `${repParenMatch[1]}${intPart}.${nonRep}\\overline{${rep}}`,
      rawFraction: { num: rawNum, den: rawDen },
      note: `Converted repeating decimal (period ${m}) via 10^${k + m}x - 10^${k}x.`,
    };
  }

  // 3. Direct simple fraction "a/b" (captures raw unreduced numerator & denominator for GCD step)
  const simpleFracMatch = /^([+-]?\d+)\s*\/\s*([+-]?\d+)$/.exec(s);
  if (simpleFracMatch) {
    const rawNum = BigInt(simpleFracMatch[1]);
    const rawDen = BigInt(simpleFracMatch[2]);
    if (rawDen === 0n) throw new Error('Denominator cannot be zero');
    return {
      rational: new BigRational(rawNum, rawDen),
      inputLatex: `\\frac{${rawNum}}{${rawDen}}`,
      rawFraction: { num: rawNum, den: rawDen },
    };
  }

  // 4. Terminating decimal string (e.g. "0.375", "-2.125")
  const directDec = BigRational.fromDecimalString(s);
  if (directDec) {
    const clean = s.replace(/^[+-]/, '');
    const fracLen = clean.includes('.') ? clean.split('.')[1].length : 0;
    const rawDen = 10n ** BigInt(fracLen);
    const rawNum = BigInt(s.replace('.', ''));
    return {
      rational: directDec,
      inputLatex: s,
      rawFraction: fracLen > 0 ? { num: rawNum, den: rawDen } : undefined,
      note: fracLen > 0 ? `Expressed terminating decimal over 10^${fracLen} = ${rawDen}.` : undefined,
    };
  }

  // 5. General arithmetic expression evaluated symbolically as BigRational
  // Replace mixed numbers inside expression? Keep standard arithmetic
  const ast = parseExpression(s);
  const simplified = simplifyAst(ast);
  const rat = nodeToRational(simplified);
  if (!rat) {
    throw new Error('Expression does not simplify to an exact rational fraction');
  }
  return {
    rational: rat,
    inputLatex: astToLatex(ast),
  };
}

function detectRepeatingDecimal(num: bigint, den: bigint, maxDigits = 32): { decimal: string; repeating?: string } {
  const sign = num < 0n ? '-' : '';
  const absN = num < 0n ? -num : num;
  const intPart = absN / den;
  let rem = absN % den;
  if (rem === 0n) {
    return { decimal: `${sign}${intPart}` };
  }

  const seen = new Map<bigint, number>();
  const digits: string[] = [];
  let repeatStart = -1;

  while (rem !== 0n && digits.length < maxDigits) {
    const prevIdx = seen.get(rem);
    if (prevIdx !== undefined) {
      repeatStart = prevIdx;
      break;
    }
    seen.set(rem, digits.length);
    rem *= 10n;
    const q = rem / den;
    digits.push(q.toString());
    rem = rem % den;
  }

  if (rem === 0n) {
    return { decimal: `${sign}${intPart}.${digits.join('')}` };
  }
  if (repeatStart >= 0) {
    const nonRep = digits.slice(0, repeatStart).join('');
    const rep = digits.slice(repeatStart).join('');
    return {
      decimal: `${sign}${intPart}.${nonRep}${rep}...`,
      repeating: `${sign}${intPart}.${nonRep}(${rep})`,
    };
  }
  return { decimal: `${sign}${intPart}.${digits.join('')}...` };
}

/**
 * Fraction Simplifier: GCD reduction, decimal/repeating conversion, mixed number, percentage, and scientific notation.
 */
export function solveFractionSimplification(rawInput: string): FractionSimplificationResult {
  const input = rawInput.trim();
  if (!input) throw new Error('Enter a fraction, mixed number (2 3/4), decimal (0.375), or rational expression');

  const parsed = parseToExactRational(input);
  const { rational, inputLatex, rawFraction, note } = parsed;
  const steps: SolverStep[] = [];

  if (rawFraction) {
    const signFix = rawFraction.den < 0n ? -1n : 1n;
    const normNum = rawFraction.num * signFix;
    const normDen = rawFraction.den * signFix;
    const g = gcdBigInt(normNum, normDen);
    if (note) {
      steps.push({
        title: 'Convert Input to Fraction',
        latex: `${inputLatex} = \\frac{${normNum}}{${normDen}}`,
        explanation: note,
      });
    }
    if (g > 1n) {
      steps.push({
        title: 'Compute Greatest Common Divisor (GCD)',
        latex: `\\gcd(${normNum < 0n ? -normNum : normNum}, ${normDen}) = ${g}`,
        explanation: `Divide both numerator and denominator by their GCD (${g}).`,
      });
      steps.push({
        title: 'Reduce to Lowest Terms',
        latex: `\\frac{${normNum} \\div ${g}}{${normDen} \\div ${g}} = ${rational.den === 1n ? rational.num.toString() : `\\frac{${rational.num}}{${rational.den}}`}`,
        explanation: 'Numerator and denominator are now coprime.',
      });
    } else {
      steps.push({
        title: 'Check Coprimality',
        latex: `\\gcd(${normNum < 0n ? -normNum : normNum}, ${normDen}) = 1`,
        explanation: 'Fraction is already in lowest terms.',
      });
    }
  } else {
    steps.push({
      title: 'Combine Rational Terms',
      latex: `${inputLatex} = ${rational.den === 1n ? rational.num.toString() : `\\frac{${rational.num}}{${rational.den}}`}`,
      explanation: 'Evaluated exact rational arithmetic with common denominators and GCD reduction.',
    });
  }

  const simplifiedText = rational.toString();
  const simplifiedLatex =
    rational.den === 1n
      ? rational.num.toString()
      : rational.num < 0n
        ? `-\\frac{${-rational.num}}{${rational.den}}`
        : `\\frac{${rational.num}}{${rational.den}}`;

  // Mixed number when improper fraction (|num| > den > 1)
  let mixedNumberText: string | undefined;
  let mixedNumberLatex: string | undefined;
  const absNum = rational.num < 0n ? -rational.num : rational.num;
  if (rational.den > 1n && absNum > rational.den) {
    const whole = absNum / rational.den;
    const rem = absNum % rational.den;
    const signStr = rational.num < 0n ? '-' : '';
    mixedNumberText = `${signStr}${whole} ${rem}/${rational.den}`;
    mixedNumberLatex = `${signStr}${whole}\\frac{${rem}}{${rational.den}}`;
    steps.push({
      title: 'Mixed Number Form',
      latex: `${simplifiedLatex} = ${mixedNumberLatex}`,
      explanation: `${absNum} ÷ ${rational.den} = ${whole} remainder ${rem}.`,
    });
  }

  const decInfo = detectRepeatingDecimal(rational.num, rational.den, 32);
  const decBig = new BigDec(rational.num, 0).div(new BigDec(rational.den, 0), 40);
  const sci = decBig.formatNotations(16);
  const pctBig = decBig.mul(new BigDec(100n, 0), 20).format(12);

  let reciprocalText: string | undefined;
  let reciprocalLatex: string | undefined;
  if (!rational.isZero()) {
    const recip = new BigRational(rational.den, rational.num);
    reciprocalText = recip.toString();
    reciprocalLatex =
      recip.den === 1n
        ? recip.num.toString()
        : recip.num < 0n
          ? `-\\frac{${-recip.num}}{${recip.den}}`
          : `\\frac{${recip.num}}{${recip.den}}`;
  }

  const gcdUsed = rawFraction ? gcdBigInt(rawFraction.num, rawFraction.den).toString() : undefined;

  return {
    input,
    inputLatex,
    numerator: rational.num.toString(),
    denominator: rational.den.toString(),
    simplifiedText,
    simplifiedLatex,
    mixedNumberText,
    mixedNumberLatex,
    decimalText: decInfo.decimal,
    repeatingDecimalText: decInfo.repeating,
    percentageText: `${pctBig.formatted}%`,
    scientificText: sci.scientificFormatted,
    scientificLatex: sci.scientificLatex,
    reciprocalText,
    reciprocalLatex,
    gcdUsed,
    isInteger: rational.isInteger(),
    steps,
  };
}

/**
 * Converts numbers, E-notation, or constant expressions into Scientific & Engineering Notation.
 */
export function convertScientificNotation(rawInput: string, precisionDigits = 30): ScientificNotationResult {
  const input = rawInput.trim();
  if (!input) throw new Error('Enter a number or expression such as 0.0000452, 6.022e23, or 2^100');

  let decVal: BigDec;
  // Try fast BigDec.parse first if pure numeric literal
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(input.replace(/_/g, ''))) {
    decVal = BigDec.parse(input, Math.max(80, precisionDigits + 40));
  } else {
    const ast = parseExpression(input);
    const evalRes = runBigDecEvaluation(ast, precisionDigits, 'rad');
    if (evalRes.complex && evalRes.complex.rootKind !== 'real_and_complex') {
      throw new Error('Scientific notation converter requires a real-valued number or expression');
    }
    decVal = BigDec.parse(evalRes.fullDigits, Math.max(80, precisionDigits + 40));
  }

  const notations = decVal.formatNotations(precisionDigits);
  const rounded = decVal.roundDigits(precisionDigits);
  const sigDigits = rounded.isZero() ? 1 : (rounded.coeff < 0n ? -rounded.coeff : rounded.coeff).toString().length;

  const steps: SolverStep[] = [];
  if (decVal.isZero()) {
    steps.push({
      title: 'Zero Value',
      latex: '0 = 0 \\times 10^{0}',
      explanation: 'Zero has mantissa 0 and exponent 0.',
    });
  } else {
    const dir =
      notations.exponent > 0
        ? `Move the decimal point ${notations.exponent} place${notations.exponent === 1 ? '' : 's'} left so 1 ≤ |a| < 10`
        : notations.exponent < 0
          ? `Move the decimal point ${-notations.exponent} place${notations.exponent === -1 ? '' : 's'} right so 1 ≤ |a| < 10`
          : 'Decimal point is already after the leading non-zero digit (1 ≤ |a| < 10)';

    steps.push({
      title: 'Normalize Mantissa (1 ≤ |a| < 10)',
      latex: `a = ${notations.mantissa}, \\quad b = ${notations.exponent}`,
      explanation: `${dir}.`,
    });
    steps.push({
      title: 'Normalized Scientific Notation',
      latex: notations.scientificLatex,
      explanation: `Express as a × 10^b (${notations.scientificE} in E-notation).`,
    });
    steps.push({
      title: 'Engineering Notation (Exponent Multiple of 3)',
      latex: notations.engineeringLatex,
      explanation: 'Shift the decimal point so the power of 10 aligns with SI prefixes (10^3, 10^6, 10^-3, ...).',
    });
  }

  return {
    input,
    mantissa: notations.mantissa,
    exponent: notations.exponent,
    scientificText: notations.scientificFormatted,
    scientificLatex: notations.scientificLatex,
    eNotation: notations.scientificE,
    engineeringText: notations.engineeringFormatted,
    engineeringLatex: notations.engineeringLatex,
    standardDecimal: notations.standardFormatted,
    standardGrouped: notations.standardGrouped,
    significantDigits: sigDigits,
    orderOfMagnitude: notations.exponent,
    steps,
  };
}
