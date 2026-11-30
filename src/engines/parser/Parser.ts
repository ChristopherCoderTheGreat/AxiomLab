import { CONSTANT_ALIASES, PHYSICAL_CONSTANTS } from '../../constants/physicalConstants';
import { AngleMode, ConstantId, MathNode } from '../../types/math';
import { isKnownFunctionName, Token, tokenize } from './Lexer';

const FUNCTION_CANONICAL: Record<string, string> = {
  arcsin: 'asin',
  arccos: 'acos',
  arctan: 'atan',
  fact: 'factorial',
  ncr: 'nCr',
  npr: 'nPr',
  nthroot: 'root',
};

function canonicalFunction(name: string): string {
  const lower = name.toLowerCase();
  return FUNCTION_CANONICAL[lower] ?? (name === 'nCr' || name === 'nPr' ? name : lower);
}

export function parseExpression(input: string): MathNode {
  const tokens = tokenize(input);
  let pos = 0;

  function peek(): Token {
    return tokens[pos];
  }

  function consume(): Token {
    const t = tokens[pos];
    pos++;
    return t;
  }

  function expect(type: Token['type'], msg: string): Token {
    const t = peek();
    if (t.type !== type) {
      throw new Error(`${msg} (found "${t.value || 'EOF'}" at position ${t.pos})`);
    }
    return consume();
  }

  function parseEquation(): MathNode {
    const left = parseAddSub();
    if (peek().type === 'eq') {
      consume();
      const right = parseAddSub();
      if (peek().type === 'eq') {
        throw new Error('Multiple "=" operators in a single equation');
      }
      return { type: 'binary', op: '=', left, right };
    }
    return left;
  }

  function parseAddSub(): MathNode {
    let node = parseMulDiv();
    while (peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value as '+' | '-';
      const right = parseMulDiv();
      node = { type: 'binary', op, left: node, right };
    }
    return node;
  }

  function parseMulDiv(): MathNode {
    let node = parseUnary();
    while (
      peek().type === 'op' &&
      (peek().value === '*' || peek().value === '/' || peek().value === 'mod')
    ) {
      const op = consume().value as '*' | '/' | 'mod';
      const right = parseUnary();
      node = { type: 'binary', op, left: node, right };
    }
    return node;
  }

  function parseUnary(): MathNode {
    if (peek().type === 'op' && (peek().value === '-' || peek().value === '+')) {
      const op = consume().value as '-' | '+';
      const arg = parseUnary();
      if (op === '+') return arg;
      return { type: 'unary', op: '-', arg };
    }
    return parsePower();
  }

  function parsePower(): MathNode {
    const base = parsePostfix();
    if (peek().type === 'op' && peek().value === '^') {
      consume();
      const exponent = parseUnary(); // Right-associative: 2^3^2 = 2^(3^2), 2^-1 = 2^(-1)
      return { type: 'binary', op: '^', left: base, right: exponent };
    }
    return base;
  }

  function parsePostfix(): MathNode {
    let node = parsePrimary();
    while (peek().type === 'op' && peek().value === '!') {
      consume();
      node = { type: 'unary', op: '!', arg: node };
    }
    return node;
  }

  function parsePrimary(): MathNode {
    const t = peek();
    if (t.type === 'number') {
      consume();
      return { type: 'number', value: t.value };
    }

    if (t.type === 'lparen') {
      consume();
      const inner = parseAddSub();
      expect('rparen', 'Missing closing parenthesis ")"');
      return inner;
    }

    if (t.type === 'root_prefix') {
      consume();
      const nextTok = peek();
      let radicand: MathNode;
      if (nextTok.type === 'lparen') {
        consume();
        radicand = parseAddSub();
        expect('rparen', 'Missing closing parenthesis ")" in radical');
      } else if (
        nextTok.type === 'eof' ||
        nextTok.type === 'rparen' ||
        nextTok.type === 'comma' ||
        nextTok.type === 'eq'
      ) {
        // Bare radical prefix (e.g. "¹⁰⁰√"): gracefully bind x as the symbolic radicand
        radicand = { type: 'symbol', name: 'x' };
      } else {
        radicand = parseUnary();
      }

      const rawIdx = t.value.trim() || '2';
      if (rawIdx === '2') {
        return { type: 'call', name: 'sqrt', args: [radicand] };
      }
      const indexNode = parseExpression(rawIdx);
      return { type: 'call', name: 'root', args: [radicand, indexNode] };
    }

    if (t.type === 'ident') {
      consume();
      const name = t.value;

      if (peek().type === 'lparen' && isKnownFunctionName(name)) {
        consume();
        const args: MathNode[] = [];
        if (peek().type !== 'rparen') {
          args.push(parseAddSub());
          while (peek().type === 'comma') {
            consume();
            args.push(parseAddSub());
          }
        }
        expect('rparen', `Expected ")" after arguments of ${name}`);
        return { type: 'call', name: canonicalFunction(name), args };
      }

      if (name === 'i') {
        return { type: 'imaginary' };
      }

      const constId = CONSTANT_ALIASES[name] ?? CONSTANT_ALIASES[name.toLowerCase()];
      // Treat single-letter variables x, y, z, t, n, u, v, r, a, b, k, s, w, m, p, q as symbols unless exact constant match
      if (constId && !['x', 'y', 'z', 't', 'n', 'u', 'v', 'r', 'a', 'b', 'k', 's', 'w', 'm', 'p', 'q'].includes(name)) {
        // Distinguish 'e' (Euler) and physical constants 'c', 'h', 'g', 'G', 'R'
        // Keep exact case sensitivity for 'G' vs 'g' vs 'R'
        if (name === 'G' || name === 'g' || name === 'R' || name === 'R_gas' || name in CONSTANT_ALIASES) {
          const exactId = CONSTANT_ALIASES[name] ?? constId;
          return { type: 'constant', name: exactId };
        }
      }

      return { type: 'symbol', name };
    }

    throw new Error(`Unexpected token "${t.value || 'EOF'}" at position ${t.pos}`);
  }

  const ast = parseEquation();
  if (peek().type !== 'eof') {
    throw new Error(`Unexpected trailing token "${peek().value}" at position ${peek().pos}`);
  }
  return ast;
}

export function collectVariables(node: MathNode, out = new Set<string>()): Set<string> {
  switch (node.type) {
    case 'symbol':
      out.add(node.name);
      break;
    case 'unary':
      collectVariables(node.arg, out);
      break;
    case 'binary':
      collectVariables(node.left, out);
      collectVariables(node.right, out);
      break;
    case 'call':
      for (const a of node.args) collectVariables(a, out);
      break;
    default:
      break;
  }
  return out;
}

function precedence(node: MathNode): number {
  switch (node.type) {
    case 'number':
    case 'constant':
    case 'imaginary':
    case 'symbol':
    case 'call':
      return 100;
    case 'unary':
      return node.op === '!' ? 90 : 75;
    case 'binary':
      switch (node.op) {
        case '=':
          return 10;
        case '+':
        case '-':
          return 20;
        case '*':
        case '/':
        case 'mod':
          return 40;
        case '^':
          return 80;
      }
  }
}

export function astToText(node: MathNode): string {
  switch (node.type) {
    case 'number':
      return node.value;
    case 'constant':
      return node.name;
    case 'imaginary':
      return 'i';
    case 'symbol':
      return node.name;
    case 'unary':
      if (node.op === '!') {
        const inner = astToText(node.arg);
        return precedence(node.arg) < 90 ? `(${inner})!` : `${inner}!`;
      }
      if (node.op === '-') {
        const inner = astToText(node.arg);
        return precedence(node.arg) < 75 ? `-(${inner})` : `-${inner}`;
      }
      return astToText(node.arg);
    case 'binary': {
      const p = precedence(node);
      const leftNeed = precedence(node.left) < p;
      const rightNeed =
        node.op === '^'
          ? precedence(node.right) < p
          : precedence(node.right) < p || (node.op === '-' && precedence(node.right) === p) || (node.op === '/' && precedence(node.right) === p);

      const l = leftNeed ? `(${astToText(node.left)})` : astToText(node.left);
      const r = rightNeed ? `(${astToText(node.right)})` : astToText(node.right);
      if (node.op === '=') return `${l} = ${r}`;
      if (node.op === '+' || node.op === '-') return `${l} ${node.op} ${r}`;
      if (node.op === 'mod') return `${l} mod ${r}`;
      return `${l}${node.op}${r}`;
    }
    case 'call':
      return `${node.name}(${node.args.map(astToText).join(', ')})`;
  }
}

export function astToLatex(node: MathNode): string {
  switch (node.type) {
    case 'number':
      return node.value;
    case 'constant':
      return PHYSICAL_CONSTANTS[node.name as ConstantId]?.latex ?? node.name;
    case 'imaginary':
      return 'i';
    case 'symbol':
      if (node.name === 'theta') return '\\theta';
      if (node.name === 'alpha') return '\\alpha';
      if (node.name === 'beta') return '\\beta';
      return node.name;
    case 'unary':
      if (node.op === '!') {
        const inner = astToLatex(node.arg);
        return precedence(node.arg) < 90 ? `\\left(${inner}\\right)!` : `${inner}!`;
      }
      if (node.op === '-') {
        const inner = astToLatex(node.arg);
        return precedence(node.arg) < 40 ? `-\\left(${inner}\\right)` : `-${inner}`;
      }
      return astToLatex(node.arg);
    case 'binary': {
      if (node.op === '/') {
        return `\\frac{${astToLatex(node.left)}}{${astToLatex(node.right)}}`;
      }
      if (node.op === '^') {
        const baseStr =
          precedence(node.left) < 80 || node.left.type === 'unary'
            ? `\\left(${astToLatex(node.left)}\\right)`
            : astToLatex(node.left);
        return `${baseStr}^{${astToLatex(node.right)}}`;
      }
      const p = precedence(node);
      const l = precedence(node.left) < p ? `\\left(${astToLatex(node.left)}\\right)` : astToLatex(node.left);
      const r =
        precedence(node.right) < p || (node.op === '-' && precedence(node.right) === p)
          ? `\\left(${astToLatex(node.right)}\\right)`
          : astToLatex(node.right);
      if (node.op === '*') {
        const isPosFrac =
          node.left.type === 'binary' &&
          node.left.op === '/' &&
          node.left.left.type === 'number' &&
          node.left.right.type === 'number';
        const isNegFrac =
          node.left.type === 'unary' &&
          node.left.op === '-' &&
          node.left.arg.type === 'binary' &&
          node.left.arg.op === '/' &&
          node.left.arg.left.type === 'number' &&
          node.left.arg.right.type === 'number';
        const rightIsRad =
          node.right.type === 'call' &&
          (node.right.name === 'sqrt' || node.right.name === 'cbrt' || node.right.name === 'root');
        if ((isPosFrac || isNegFrac) && rightIsRad) {
          const frac = isNegFrac
            ? (node.left as Extract<MathNode, { type: 'unary' }>).arg as Extract<MathNode, { type: 'binary' }>
            : (node.left as Extract<MathNode, { type: 'binary' }>);
          const numVal = (frac.left as Extract<MathNode, { type: 'number' }>).value;
          const denVal = (frac.right as Extract<MathNode, { type: 'number' }>).value;
          const numStr = numVal === '1' ? '' : numVal;
          return `${isNegFrac ? '-' : ''}\\frac{${numStr}${astToLatex(node.right)}}{${denVal}}`;
        }

        // Omit explicit \cdot for clean number * symbol or symbol * ( ... )
        const omitDot =
          (node.left.type === 'number' &&
            (node.right.type === 'symbol' ||
              node.right.type === 'constant' ||
              node.right.type === 'imaginary' ||
              node.right.type === 'call')) ||
          (node.left.type === 'number' && node.right.type === 'binary' && node.right.op === '^');
        return omitDot ? `${l}${r}` : `${l} \\cdot ${r}`;
      }
      if (node.op === 'mod') return `${l} \\bmod ${r}`;
      return `${l} ${node.op} ${r}`;
    }
    case 'call': {
      const args = node.args.map(astToLatex);
      if (node.name === 'sqrt') return `\\sqrt{${args[0] ?? ''}}`;
      if (node.name === 'cbrt') return `\\sqrt[3]{${args[0] ?? ''}}`;
      if (node.name === 'root' && args.length === 2) return `\\sqrt[${args[1]}]{${args[0]}}`;
      if (node.name === 'abs') return `\\left|${args[0] ?? ''}\\right|`;
      if (node.name === 'exp') return `e^{${args[0] ?? ''}}`;
      if (node.name === 'floor') return `\\lfloor ${args[0] ?? ''} \\rfloor`;
      if (node.name === 'ceil') return `\\lceil ${args[0] ?? ''} \\rceil`;
      const texFn = new Set(['sin', 'cos', 'tan', 'csc', 'sec', 'cot', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'ln', 'log', 'exp', 'min', 'max']);
      const fnLabel = texFn.has(node.name) ? `\\${node.name}` : `\\operatorname{${node.name}}`;
      return `${fnLabel}\\left(${args.join(', ')}\\right)`;
    }
  }
}

const FAST_CONSTANTS: Record<ConstantId, number> = {
  pi: Math.PI,
  tau: Math.PI * 2,
  e: Math.E,
  phi: (1 + Math.sqrt(5)) / 2,
  g: 9.80665,
  c: 299792458,
  h: 6.62607015e-34,
  hbar: 6.62607015e-34 / (2 * Math.PI),
  k_B: 1.380649e-23,
  N_A: 6.02214076e23,
  G: 6.6743e-11,
  eps_0: 8.8541878188e-12,
  mu_0: 1.25663706127e-6,
  q_e: 1.602176634e-19,
  m_e: 9.1093837139e-31,
  R_gas: 8.31446261815324,
};

/**
 * Compiles an AST into a zero-allocation Float64 evaluator for 60fps 2D/3D graphing and initial root sweeps.
 * If node is an equation `lhs = rhs`, evaluates `lhs - rhs` so roots correspond to solutions!
 */
export function compileFastEvaluator(
  node: MathNode,
  angleMode: AngleMode = 'rad',
): (vars: Record<string, number>) => number {
  const toRad = angleMode === 'deg' ? Math.PI / 180 : angleMode === 'grad' ? Math.PI / 200 : 1;
  const fromRad = angleMode === 'deg' ? 180 / Math.PI : angleMode === 'grad' ? 200 / Math.PI : 1;

  function build(n: MathNode): (vars: Record<string, number>) => number {
    switch (n.type) {
      case 'number': {
        const v = Number(n.value);
        return () => v;
      }
      case 'constant': {
        const v = FAST_CONSTANTS[n.name];
        return () => v;
      }
      case 'imaginary':
        return () => NaN;
      case 'symbol': {
        const name = n.name;
        return (vars) => vars[name] ?? NaN;
      }
      case 'unary': {
        const fn = build(n.arg);
        if (n.op === '-') return (v) => -fn(v);
        if (n.op === '+') return fn;
        return (v) => fastGamma(fn(v) + 1);
      }
      case 'binary': {
        const l = build(n.left);
        const r = build(n.right);
        switch (n.op) {
          case '+':
            return (v) => l(v) + r(v);
          case '-':
          case '=':
            return (v) => l(v) - r(v);
          case '*':
            return (v) => l(v) * r(v);
          case '/':
            return (v) => l(v) / r(v);
          case 'mod':
            return (v) => ((l(v) % r(v)) + r(v)) % r(v);
          case '^':
            return (v) => {
              const base = l(v);
              const exp = r(v);
              if (base < 0 && Number.isInteger(exp)) {
                return Math.pow(base, exp);
              }
              return Math.pow(base, exp);
            };
        }
      }
      case 'call': {
        const args = n.args.map(build);
        const evalFastDegGrad = (
          fnName: 'sin' | 'cos' | 'tan' | 'csc' | 'sec' | 'cot',
          arg: number,
        ): number => {
          if (angleMode === 'deg' || angleMode === 'grad') {
            const turn = angleMode === 'deg' ? 360 : 400;
            const quarter = turn / 4;
            if (Number.isFinite(arg)) {
              const r = ((arg % turn) + turn) % turn;
              if (r === 0) {
                if (fnName === 'sin' || fnName === 'tan') return 0;
                if (fnName === 'cos' || fnName === 'sec') return 1;
                return fnName === 'csc' || fnName === 'cot' ? Infinity : 0;
              }
              if (r === quarter) {
                if (fnName === 'sin' || fnName === 'csc') return 1;
                if (fnName === 'cos' || fnName === 'cot') return 0;
                return Infinity;
              }
              if (r === quarter * 2) {
                if (fnName === 'sin' || fnName === 'tan') return 0;
                if (fnName === 'cos' || fnName === 'sec') return -1;
                return -Infinity;
              }
              if (r === quarter * 3) {
                if (fnName === 'sin' || fnName === 'csc') return -1;
                if (fnName === 'cos' || fnName === 'cot') return 0;
                return -Infinity;
              }
              const rad = r * toRad;
              if (fnName === 'sin') return Math.sin(rad);
              if (fnName === 'cos') return Math.cos(rad);
              if (fnName === 'tan') return Math.tan(rad);
              if (fnName === 'csc') return 1 / Math.sin(rad);
              if (fnName === 'sec') return 1 / Math.cos(rad);
              return 1 / Math.tan(rad);
            }
          }
          const rad = arg * toRad;
          if (fnName === 'sin') return Math.sin(rad);
          if (fnName === 'cos') return Math.cos(rad);
          if (fnName === 'tan') return Math.tan(rad);
          if (fnName === 'csc') return 1 / Math.sin(rad);
          if (fnName === 'sec') return 1 / Math.cos(rad);
          return 1 / Math.tan(rad);
        };
        switch (n.name) {
          case 'sin':
            return (v) => evalFastDegGrad('sin', args[0](v));
          case 'cos':
            return (v) => evalFastDegGrad('cos', args[0](v));
          case 'tan':
            return (v) => evalFastDegGrad('tan', args[0](v));
          case 'csc':
            return (v) => evalFastDegGrad('csc', args[0](v));
          case 'sec':
            return (v) => evalFastDegGrad('sec', args[0](v));
          case 'cot':
            return (v) => evalFastDegGrad('cot', args[0](v));
          case 'asin':
            return (v) => Math.asin(args[0](v)) * fromRad;
          case 'acos':
            return (v) => Math.acos(args[0](v)) * fromRad;
          case 'atan':
            return (v) => Math.atan(args[0](v)) * fromRad;
          case 'atan2':
            return (v) => Math.atan2(args[0](v), args[1](v)) * fromRad;
          case 'sinh':
            return (v) => Math.sinh(args[0](v));
          case 'cosh':
            return (v) => Math.cosh(args[0](v));
          case 'tanh':
            return (v) => Math.tanh(args[0](v));
          case 'asinh':
            return (v) => Math.asinh(args[0](v));
          case 'acosh':
            return (v) => Math.acosh(args[0](v));
          case 'atanh':
            return (v) => Math.atanh(args[0](v));
          case 'ln':
            return (v) => Math.log(args[0](v));
          case 'log':
          case 'log10':
            return (v) => Math.log10(args[0](v));
          case 'log2':
            return (v) => Math.log2(args[0](v));
          case 'exp':
            return (v) => Math.exp(args[0](v));
          case 'sqrt':
            return (v) => Math.sqrt(args[0](v));
          case 'cbrt':
            return (v) => Math.cbrt(args[0](v));
          case 'root':
            return (v) => {
              const val = args[0](v);
              const idx = args[1](v);
              if (val < 0 && Math.abs(idx % 2) === 1) return -Math.pow(-val, 1 / idx);
              return Math.pow(val, 1 / idx);
            };
          case 'abs':
            return (v) => Math.abs(args[0](v));
          case 'floor':
            return (v) => Math.floor(args[0](v));
          case 'ceil':
            return (v) => Math.ceil(args[0](v));
          case 'round':
            return (v) => Math.round(args[0](v));
          case 'sign':
            return (v) => Math.sign(args[0](v));
          case 'min':
            return (v) => Math.min(...args.map((a) => a(v)));
          case 'max':
            return (v) => Math.max(...args.map((a) => a(v)));
          case 'gamma':
            return (v) => fastGamma(args[0](v));
          case 'factorial':
            return (v) => fastGamma(args[0](v) + 1);
          default:
            return () => NaN;
        }
      }
    }
  }

  return build(node);
}

/**
 * Compiles an AST into a Float64 evaluator that returns the imaginary component Im(f(x))
 * for complex branches of roots/logs (returns NaN where imaginary part is ~0 or undefined).
 */
export function compileImaginaryComponentEvaluator(
  node: MathNode,
  angleMode: AngleMode = 'rad',
): (vars: Record<string, number>) => number {
  const toRad = angleMode === 'deg' ? Math.PI / 180 : angleMode === 'grad' ? Math.PI / 200 : 1;
  type C = { re: number; im: number };
  const cAdd = (a: C, b: C): C => ({ re: a.re + b.re, im: a.im + b.im });
  const cSub = (a: C, b: C): C => ({ re: a.re - b.re, im: a.im - b.im });
  const cMul = (a: C, b: C): C => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
  const cDiv = (a: C, b: C): C => {
    const d = b.re * b.re + b.im * b.im;
    return d === 0 ? { re: NaN, im: NaN } : { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
  };
  const cExp = (a: C): C => {
    const e = Math.exp(a.re);
    return { re: e * Math.cos(a.im), im: e * Math.sin(a.im) };
  };
  const cLn = (a: C): C => {
    const r = Math.hypot(a.re, a.im);
    return r === 0 ? { re: NaN, im: NaN } : { re: Math.log(r), im: Math.atan2(a.im, a.re) };
  };
  const cPow = (base: C, exp: C): C => {
    const r = Math.hypot(base.re, base.im);
    if (r === 0) return exp.re > 0 ? { re: 0, im: 0 } : { re: NaN, im: NaN };
    return cExp(cMul(exp, cLn(base)));
  };

  function build(n: MathNode): (vars: Record<string, number>) => C {
    switch (n.type) {
      case 'number': {
        const v = Number(n.value);
        return () => ({ re: v, im: 0 });
      }
      case 'constant': {
        const v = FAST_CONSTANTS[n.name];
        return () => ({ re: v, im: 0 });
      }
      case 'imaginary':
        return () => ({ re: 0, im: 1 });
      case 'symbol': {
        const name = n.name;
        return (vars) => ({ re: vars[name] ?? NaN, im: 0 });
      }
      case 'unary': {
        const fn = build(n.arg);
        if (n.op === '-') return (v) => { const c = fn(v); return { re: -c.re, im: -c.im }; };
        if (n.op === '+') return fn;
        return (v) => ({ re: fastGamma(fn(v).re + 1), im: 0 });
      }
      case 'binary': {
        const l = build(n.left);
        const r = build(n.right);
        switch (n.op) {
          case '+': return (v) => cAdd(l(v), r(v));
          case '-':
          case '=': return (v) => cSub(l(v), r(v));
          case '*': return (v) => cMul(l(v), r(v));
          case '/': return (v) => cDiv(l(v), r(v));
          case 'mod': return (v) => ({ re: l(v).re % r(v).re, im: 0 });
          case '^': return (v) => cPow(l(v), r(v));
        }
      }
      case 'call': {
        const args = n.args.map(build);
        switch (n.name) {
          case 'sqrt':
            return (v) => {
              const a = args[0](v);
              if (a.im === 0) {
                return a.re >= 0 ? { re: Math.sqrt(a.re), im: 0 } : { re: 0, im: Math.sqrt(-a.re) };
              }
              return cPow(a, { re: 0.5, im: 0 });
            };
          case 'cbrt':
            return (v) => {
              const a = args[0](v);
              if (a.im === 0 && a.re >= 0) return { re: Math.cbrt(a.re), im: 0 };
              return cPow(a, { re: 1 / 3, im: 0 });
            };
          case 'root':
            return (v) => {
              const val = args[0](v);
              const idx = args[1](v);
              return cPow(val, cDiv({ re: 1, im: 0 }, idx));
            };
          case 'sin':
            return (v) => {
              const z = args[0](v);
              const re = z.re * toRad;
              const im = z.im * toRad;
              return { re: Math.sin(re) * Math.cosh(im), im: Math.cos(re) * Math.sinh(im) };
            };
          case 'cos':
            return (v) => {
              const z = args[0](v);
              const re = z.re * toRad;
              const im = z.im * toRad;
              return { re: Math.cos(re) * Math.cosh(im), im: -Math.sin(re) * Math.sinh(im) };
            };
          case 'exp':
            return (v) => cExp(args[0](v));
          case 'ln':
            return (v) => cLn(args[0](v));
          default: {
            const realFn = compileFastEvaluator(n, angleMode);
            return (v) => ({ re: realFn(v), im: 0 });
          }
        }
      }
    }
  }

  const evalC = build(node);
  return (vars) => {
    const res = evalC(vars);
    if (!Number.isFinite(res.im) || Math.abs(res.im) < 1e-12) return NaN;
    return res.im;
  };
}

function fastGamma(z: number): number {
  if (!Number.isFinite(z)) return NaN;
  if (z < 0.5) {
    return Math.PI / (Math.sin(Math.PI * z) * fastGamma(1 - z));
  }
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  z -= 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) {
    x += p[i] / (z + i);
  }
  const t = z + g + 0.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
}
