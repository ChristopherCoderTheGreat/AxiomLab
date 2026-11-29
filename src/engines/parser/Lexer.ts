export type TokenType =
  | 'number'
  | 'ident'
  | 'op'
  | 'root_prefix'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'eq'
  | 'eof';

export interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

const SUPERSCRIPT_MAP: Record<string, string> = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
  '⁺': '+',
  '⁻': '-',
  'ˣ': 'x',
  'ⁿ': 'n',
};

export function decodeSuperscripts(sup: string): string {
  let out = '';
  for (const ch of sup) {
    out += SUPERSCRIPT_MAP[ch] ?? ch;
  }
  return out;
}

/**
 * Detects bare radical prefixes such as "¹⁰⁰√", "∛", or "√" with no radicand following it,
 * expanding them gracefully to root(x, 100) / sqrt(x) so users can inspect & plot immediately.
 */
export function detectBareNthRoot(raw: string): { index: string; expanded: string } | null {
  const s = raw.trim();
  const supMatch = s.match(/^([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)\s*√$/);
  if (supMatch) {
    const idx = decodeSuperscripts(supMatch[1]);
    return { index: idx, expanded: `root(x, ${idx})` };
  }
  if (s === '∛') return { index: '3', expanded: 'root(x, 3)' };
  if (s === '∜') return { index: '4', expanded: 'root(x, 4)' };
  if (s === '√') return { index: '2', expanded: 'sqrt(x)' };
  return null;
}

/**
 * Normalizes LaTeX commands and Unicode math operators into a clean expression stream
 * before lexical tokenization, while preserving exact multi-character constants (k_B, N_A, eps_0, mu_0)
 * and Unicode superscript radical indices (e.g. ¹⁰⁰√x).
 */
export function preprocessMathInput(raw: string): string {
  let s = raw.trim();
  if (!s) return '';

  // Replace Unicode arithmetic operators & constants (keep √, ∛, ∜, and superscripts for root-prefix handling)
  s = s
    .replace(/×/g, '*')
    .replace(/·/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/–/g, '-')
    .replace(/π/g, 'pi')
    .replace(/τ/g, 'tau')
    .replace(/φ/g, 'phi')
    .replace(/ℏ/g, 'hbar')
    .replace(/ε₀|ε_0|\\varepsilon_0|\\epsilon_0/g, 'eps_0')
    .replace(/μ₀|μ_0|\\mu_0/g, 'mu_0');

  // Remove \left and \right sizing directives
  s = s.replace(/\\left\s*/g, '').replace(/\\right\s*/g, '');
  s = s.replace(/\\cdot/g, '*').replace(/\\times/g, '*').replace(/\\div/g, '/');

  // Convert \frac{a}{b}, \sqrt[n]{a}, and \sqrt{a} iteratively for nested forms
  let prev = '';
  let safety = 0;
  while (s !== prev && safety < 20) {
    prev = s;
    safety++;
    s = convertLatexCommand(s, '\\frac', 2, (args) => `((${args[0]})/(${args[1]}))`);
    s = convertLatexSqrtWithOptionalIndex(s);
  }

  // Convert LaTeX superscripts ^{...}
  s = s.replace(/\^\{([^{}]+)\}/g, '^($1)');

  // Convert trailing Unicode superscripts NOT followed by √ into explicit ^(exp)
  s = s.replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ˣⁿ]+)(\s*√)?/g, (full, grp: string, rad?: string) =>
    rad ? full : `^(${decodeSuperscripts(grp)})`,
  );

  // Convert common LaTeX functions & constants
  const latexFuncs = [
    'arcsin',
    'arccos',
    'arctan',
    'asinh',
    'acosh',
    'atanh',
    'sinh',
    'cosh',
    'tanh',
    'sin',
    'cos',
    'tan',
    'asin',
    'acos',
    'atan',
    'ln',
    'log',
    'exp',
    'abs',
    'sqrt',
    'cbrt',
    'root',
    'nthroot',
    'gamma',
    'floor',
    'ceil',
    'round',
  ];
  for (const fn of latexFuncs) {
    s = s.replace(new RegExp(`\\\\${fn}\\b`, 'g'), fn);
  }

  s = s
    .replace(/\\pi\b/g, 'pi')
    .replace(/\\tau\b/g, 'tau')
    .replace(/\\varphi\b/g, 'phi')
    .replace(/\\phi\b/g, 'phi')
    .replace(/\\hbar\b/g, 'hbar')
    .replace(/\\theta\b/g, 'theta')
    .replace(/\\alpha\b/g, 'alpha')
    .replace(/\\beta\b/g, 'beta')
    .replace(/\\Gamma\b/g, 'gamma');

  // Replace remaining curly braces used for grouping with parentheses
  s = s.replace(/\{/g, '(').replace(/\}/g, ')');

  // Handle |x| absolute value bars if paired cleanly
  if (s.includes('|')) {
    let out = '';
    let open = false;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '|') {
        out += open ? ')' : 'abs(';
        open = !open;
      } else {
        out += s[i];
      }
    }
    s = out;
  }

  return s;
}

function convertLatexSqrtWithOptionalIndex(input: string): string {
  const idx = input.indexOf('\\sqrt');
  if (idx === -1) return input;

  let cursor = idx + 5;
  while (cursor < input.length && /\s/.test(input[cursor])) cursor++;

  let rootIndex: string | null = null;
  if (cursor < input.length && input[cursor] === '[') {
    let depth = 0;
    const start = cursor + 1;
    while (cursor < input.length) {
      if (input[cursor] === '[') depth++;
      else if (input[cursor] === ']') {
        depth--;
        if (depth === 0) {
          rootIndex = input.slice(start, cursor);
          cursor++;
          break;
        }
      }
      cursor++;
    }
    if (depth !== 0) return input;
    while (cursor < input.length && /\s/.test(input[cursor])) cursor++;
  }

  let radicand: string | null = null;
  if (cursor < input.length && input[cursor] === '{') {
    let depth = 0;
    const start = cursor + 1;
    while (cursor < input.length) {
      if (input[cursor] === '{') depth++;
      else if (input[cursor] === '}') {
        depth--;
        if (depth === 0) {
          radicand = input.slice(start, cursor);
          cursor++;
          break;
        }
      }
      cursor++;
    }
    if (depth !== 0) return input;
  } else if (cursor < input.length) {
    radicand = input[cursor];
    cursor++;
  }

  if (radicand === null) return input;
  const replacement = rootIndex !== null ? `root((${radicand}), (${rootIndex}))` : `sqrt(${radicand})`;
  return input.slice(0, idx) + replacement + input.slice(cursor);
}

function convertLatexCommand(
  input: string,
  cmd: string,
  argCount: number,
  replacer: (args: string[]) => string,
): string {
  const idx = input.indexOf(cmd);
  if (idx === -1) return input;

  let cursor = idx + cmd.length;
  const args: string[] = [];

  for (let a = 0; a < argCount; a++) {
    while (cursor < input.length && /\s/.test(input[cursor])) cursor++;
    if (cursor >= input.length) return input;
    if (input[cursor] === '{') {
      let depth = 0;
      const start = cursor + 1;
      while (cursor < input.length) {
        if (input[cursor] === '{') depth++;
        else if (input[cursor] === '}') {
          depth--;
          if (depth === 0) {
            args.push(input.slice(start, cursor));
            cursor++;
            break;
          }
        }
        cursor++;
      }
      if (depth !== 0) return input;
    } else {
      args.push(input[cursor]);
      cursor++;
    }
  }

  if (args.length !== argCount) return input;
  return input.slice(0, idx) + replacer(args) + input.slice(cursor);
}

const KNOWN_FUNCTIONS = new Set([
  'sin',
  'cos',
  'tan',
  'csc',
  'sec',
  'cot',
  'asin',
  'acos',
  'atan',
  'atan2',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'asinh',
  'acosh',
  'atanh',
  'ln',
  'log',
  'log10',
  'log2',
  'exp',
  'sqrt',
  'cbrt',
  'root',
  'nthroot',
  'abs',
  'floor',
  'ceil',
  'round',
  'sign',
  'min',
  'max',
  'mod',
  'gamma',
  'fact',
  'factorial',
  'ncr',
  'npr',
  'nCr',
  'nPr',
  'diff',
  'integrate',
  'simplify',
  'expand',
  'factor',
  'taylor',
  'limit',
]);

export function tokenize(rawInput: string): Token[] {
  const input = preprocessMathInput(rawInput);
  const rawTokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Unicode superscript prefix before radical sign: ¹⁰⁰√, ³√, ⁻²√
    if (ch in SUPERSCRIPT_MAP) {
      const start = i;
      while (i < input.length && input[i] in SUPERSCRIPT_MAP) i++;
      let j = i;
      while (j < input.length && /\s/.test(input[j])) j++;
      if (j < input.length && input[j] === '√') {
        const indexStr = decodeSuperscripts(input.slice(start, i));
        rawTokens.push({ type: 'root_prefix', value: indexStr, pos: start });
        i = j + 1;
        continue;
      }
      throw new Error(`Unexpected superscript "${input.slice(start, i)}" at position ${start}`);
    }

    if (ch === '√') {
      rawTokens.push({ type: 'root_prefix', value: '2', pos: i });
      i++;
      continue;
    }
    if (ch === '∛') {
      rawTokens.push({ type: 'root_prefix', value: '3', pos: i });
      i++;
      continue;
    }
    if (ch === '∜') {
      rawTokens.push({ type: 'root_prefix', value: '4', pos: i });
      i++;
      continue;
    }

    // Numbers: integer, decimal, scientific notation (1.23e-4, .5)
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < input.length && /[0-9]/.test(input[i + 1]))) {
      const start = i;
      while (i < input.length && /[0-9_]/.test(input[i])) i++;
      if (i < input.length && input[i] === '.') {
        i++;
        while (i < input.length && /[0-9_]/.test(input[i])) i++;
      }
      if (i < input.length && (input[i] === 'e' || input[i] === 'E')) {
        const next = input[i + 1];
        const next2 = input[i + 2];
        if (
          (next && /[0-9]/.test(next)) ||
          ((next === '+' || next === '-') && next2 && /[0-9]/.test(next2))
        ) {
          i++;
          if (input[i] === '+' || input[i] === '-') i++;
          while (i < input.length && /[0-9]/.test(input[i])) i++;
        }
      }
      rawTokens.push({ type: 'number', value: input.slice(start, i).replace(/_/g, ''), pos: start });
      continue;
    }

    // Identifiers (including underscores for k_B, N_A, eps_0, mu_0, q_e, m_e, R_gas)
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      while (i < input.length && /[a-zA-Z0-9_]/.test(input[i])) i++;
      const ident = input.slice(start, i);
      rawTokens.push({ type: 'ident', value: ident, pos: start });
      continue;
    }

    if (ch === '(') {
      rawTokens.push({ type: 'lparen', value: '(', pos: i });
      i++;
      continue;
    }
    if (ch === ')') {
      rawTokens.push({ type: 'rparen', value: ')', pos: i });
      i++;
      continue;
    }
    if (ch === ',') {
      rawTokens.push({ type: 'comma', value: ',', pos: i });
      i++;
      continue;
    }
    if (ch === '=') {
      rawTokens.push({ type: 'eq', value: '=', pos: i });
      i++;
      continue;
    }
    if ('+-*/^!%'.includes(ch)) {
      rawTokens.push({ type: 'op', value: ch === '%' ? 'mod' : ch, pos: i });
      i++;
      continue;
    }

    throw new Error(`Unexpected character "${ch}" at position ${i}`);
  }

  // Insert implicit multiplication tokens where appropriate:
  // number | rparen | '!' | non-fn-ident  ->  lparen | ident | number | root_prefix
  const out: Token[] = [];
  for (let idx = 0; idx < rawTokens.length; idx++) {
    const cur = rawTokens[idx];
    out.push(cur);
    if (idx + 1 >= rawTokens.length) break;
    const next = rawTokens[idx + 1];

    const curIsValue =
      cur.type === 'number' ||
      cur.type === 'rparen' ||
      (cur.type === 'op' && cur.value === '!') ||
      (cur.type === 'ident' && !KNOWN_FUNCTIONS.has(cur.value) && !KNOWN_FUNCTIONS.has(cur.value.toLowerCase()));

    const nextStartsValue =
      next.type === 'lparen' ||
      next.type === 'ident' ||
      next.type === 'number' ||
      next.type === 'root_prefix';

    if (curIsValue && nextStartsValue) {
      out.push({ type: 'op', value: '*', pos: next.pos });
    }
  }

  out.push({ type: 'eof', value: '', pos: input.length });
  return out;
}

export function isKnownFunctionName(name: string): boolean {
  return KNOWN_FUNCTIONS.has(name) || KNOWN_FUNCTIONS.has(name.toLowerCase());
}
