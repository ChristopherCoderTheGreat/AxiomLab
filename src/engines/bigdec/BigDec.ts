/**
 * Engine A: 1,000-Digit Arbitrary-Precision Floating-Decimal Core
 * Represents values exactly as coeff * 10^exp using BigInt with configurable guard digits.
 */

export const DEFAULT_WORK_DIGITS = 1060;

const POW10_CACHE = new Map<number, bigint>();

export function pow10(n: number): bigint {
  if (n <= 0) return 1n;
  const cached = POW10_CACHE.get(n);
  if (cached !== undefined) return cached;
  const val = 10n ** BigInt(n);
  if (n <= 3000) {
    POW10_CACHE.set(n, val);
  }
  return val;
}

export function absBigInt(n: bigint): bigint {
  return n < 0n ? -n : n;
}

export function digitLength(n: bigint): number {
  const a = absBigInt(n);
  if (a === 0n) return 1;
  return a.toString().length;
}

export class BigDec {
  public readonly coeff: bigint;
  public readonly exp: number;

  public static readonly ZERO = new BigDec(0n, 0);
  public static readonly ONE = new BigDec(1n, 0);
  public static readonly TWO = new BigDec(2n, 0);
  public static readonly HALF = new BigDec(5n, -1);
  public static readonly NEG_ONE = new BigDec(-1n, 0);

  constructor(coeff: bigint, exp = 0) {
    if (coeff === 0n) {
      this.coeff = 0n;
      this.exp = 0;
    } else {
      this.coeff = coeff;
      this.exp = exp;
    }
  }

  public isZero(): boolean {
    return this.coeff === 0n;
  }

  public isNegative(): boolean {
    return this.coeff < 0n;
  }

  public isPositive(): boolean {
    return this.coeff > 0n;
  }

  public isInteger(): boolean {
    if (this.coeff === 0n) return true;
    return this.exp >= 0;
  }

  public sign(): -1 | 0 | 1 {
    if (this.coeff > 0n) return 1;
    if (this.coeff < 0n) return -1;
    return 0;
  }

  public abs(): BigDec {
    return this.coeff < 0n ? new BigDec(-this.coeff, this.exp) : this;
  }

  public neg(): BigDec {
    return this.coeff === 0n ? BigDec.ZERO : new BigDec(-this.coeff, this.exp);
  }

  /**
   * Magnitude order floor(log10(|this|)). Undefined for 0 (returns -Infinity).
   */
  public orderOfMagnitude(): number {
    if (this.coeff === 0n) return -Infinity;
    return digitLength(this.coeff) - 1 + this.exp;
  }

  public static fromNumber(num: number): BigDec {
    if (!Number.isFinite(num)) {
      throw new Error(`Cannot convert non-finite number ${num} to BigDec`);
    }
    if (num === 0) return BigDec.ZERO;
    return BigDec.parse(num.toString());
  }

  public static fromBigInt(n: bigint): BigDec {
    return BigDec.normalize(n, 0, DEFAULT_WORK_DIGITS);
  }

  public static parse(raw: string, workDigits = DEFAULT_WORK_DIGITS): BigDec {
    const s = raw.trim().replace(/_/g, '');
    if (!s) throw new Error('Empty numeric string');
    const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
    if (!match) {
      throw new Error(`Invalid numeric literal: "${raw}"`);
    }
    const [, signStr, intPart = '', fracPart = '', expStr] = match;
    if (!intPart && !fracPart) {
      throw new Error(`Invalid numeric literal: "${raw}"`);
    }
    const digits = `${intPart}${fracPart}`;
    if (/^0+$/.test(digits)) {
      return BigDec.ZERO;
    }
    const exponent = (expStr ? parseInt(expStr, 10) : 0) - fracPart.length;
    let coeff = BigInt(digits);
    if (signStr === '-') coeff = -coeff;
    return BigDec.normalize(coeff, exponent, workDigits);
  }

  public static normalize(coeff: bigint, exp: number, maxDigits = DEFAULT_WORK_DIGITS): BigDec {
    if (coeff === 0n) return BigDec.ZERO;
    const sign = coeff < 0n ? -1n : 1n;
    let absC = coeff < 0n ? -coeff : coeff;
    let str = absC.toString();
    let newExp = exp;

    if (str.length > maxDigits) {
      const cut = str.length - maxDigits;
      const divisor = pow10(cut);
      const q = absC / divisor;
      const rem = absC % divisor;
      const half = divisor / 2n;
      absC = rem >= half ? q + 1n : q;
      newExp += cut;
      str = absC.toString();
    }

    // Strip trailing zeros for canonical form
    let trailing = 0;
    for (let i = str.length - 1; i > 0; i--) {
      if (str.charCodeAt(i) === 48) trailing++;
      else break;
    }
    if (trailing > 0) {
      absC = absC / pow10(trailing);
      newExp += trailing;
    }

    return new BigDec(sign * absC, newExp);
  }

  public cmp(other: BigDec): -1 | 0 | 1 {
    if (this.coeff === 0n && other.coeff === 0n) return 0;
    if (this.coeff <= 0n && other.coeff > 0n) return -1;
    if (this.coeff >= 0n && other.coeff < 0n) return 1;
    if (this.coeff < 0n && other.coeff === 0n) return -1;
    if (this.coeff > 0n && other.coeff === 0n) return 1;

    // Both same non-zero sign
    const sign = this.coeff > 0n ? 1 : -1;
    const ordA = this.orderOfMagnitude();
    const ordB = other.orderOfMagnitude();
    if (ordA !== ordB) {
      return ordA > ordB ? (sign as 1 | -1) : (-sign as 1 | -1);
    }

    const minExp = Math.min(this.exp, other.exp);
    const aScaled = absBigInt(this.coeff) * pow10(this.exp - minExp);
    const bScaled = absBigInt(other.coeff) * pow10(other.exp - minExp);
    if (aScaled === bScaled) return 0;
    return aScaled > bScaled ? (sign as 1 | -1) : (-sign as 1 | -1);
  }

  public eq(other: BigDec): boolean {
    return this.cmp(other) === 0;
  }

  public lt(other: BigDec): boolean {
    return this.cmp(other) < 0;
  }

  public lte(other: BigDec): boolean {
    return this.cmp(other) <= 0;
  }

  public gt(other: BigDec): boolean {
    return this.cmp(other) > 0;
  }

  public gte(other: BigDec): boolean {
    return this.cmp(other) >= 0;
  }

  public add(other: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
    if (this.coeff === 0n) return other.roundDigits(workDigits);
    if (other.coeff === 0n) return this.roundDigits(workDigits);

    const ordA = this.orderOfMagnitude();
    const ordB = other.orderOfMagnitude();
    if (ordA - ordB > workDigits + 4) return this.roundDigits(workDigits);
    if (ordB - ordA > workDigits + 4) return other.roundDigits(workDigits);

    const minExp = Math.min(this.exp, other.exp);
    const aScaled = this.coeff * pow10(this.exp - minExp);
    const bScaled = other.coeff * pow10(other.exp - minExp);
    return BigDec.normalize(aScaled + bScaled, minExp, workDigits);
  }

  public sub(other: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
    return this.add(other.neg(), workDigits);
  }

  public mul(other: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
    if (this.coeff === 0n || other.coeff === 0n) return BigDec.ZERO;
    return BigDec.normalize(this.coeff * other.coeff, this.exp + other.exp, workDigits);
  }

  public div(other: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
    if (other.coeff === 0n) {
      throw new Error('Division by zero');
    }
    if (this.coeff === 0n) return BigDec.ZERO;

    const sign = (this.coeff < 0n) !== (other.coeff < 0n) ? -1n : 1n;
    const absA = absBigInt(this.coeff);
    const absB = absBigInt(other.coeff);
    const aLen = digitLength(absA);
    const bLen = digitLength(absB);

    const shift = Math.max(0, workDigits + 4 + bLen - aLen);
    const numerator = absA * pow10(shift);
    const q = numerator / absB;
    const rem = numerator % absB;
    const rounded = rem * 2n >= absB ? q + 1n : q;
    const newExp = this.exp - other.exp - shift;
    return BigDec.normalize(sign * rounded, newExp, workDigits);
  }

  public mod(other: BigDec, workDigits = DEFAULT_WORK_DIGITS): BigDec {
    if (other.coeff === 0n) throw new Error('Modulo by zero');
    const q = this.div(other, workDigits + 10).floor();
    return this.sub(q.mul(other, workDigits + 10), workDigits);
  }

  public roundDigits(maxDigits: number): BigDec {
    return BigDec.normalize(this.coeff, this.exp, maxDigits);
  }

  public floor(): BigDec {
    if (this.coeff === 0n || this.exp >= 0) return this;
    const scale = pow10(-this.exp);
    const absC = absBigInt(this.coeff);
    const q = absC / scale;
    const rem = absC % scale;
    if (this.coeff > 0n) {
      return new BigDec(q, 0);
    }
    return new BigDec(rem === 0n ? -q : -(q + 1n), 0);
  }

  public ceil(): BigDec {
    if (this.coeff === 0n || this.exp >= 0) return this;
    const scale = pow10(-this.exp);
    const absC = absBigInt(this.coeff);
    const q = absC / scale;
    const rem = absC % scale;
    if (this.coeff > 0n) {
      return new BigDec(rem === 0n ? q : q + 1n, 0);
    }
    return new BigDec(-q, 0);
  }

  public trunc(): BigDec {
    if (this.coeff === 0n || this.exp >= 0) return this;
    const scale = pow10(-this.exp);
    return new BigDec(this.coeff / scale, 0);
  }

  public roundToInteger(): BigDec {
    if (this.coeff === 0n || this.exp >= 0) return this;
    const scale = pow10(-this.exp);
    const absC = absBigInt(this.coeff);
    const q = absC / scale;
    const rem = absC % scale;
    const rounded = rem * 2n >= scale ? q + 1n : q;
    return new BigDec(this.coeff < 0n ? -rounded : rounded, 0);
  }

  public toNumber(): number {
    if (this.coeff === 0n) return 0;
    const sign = this.coeff < 0n ? '-' : '';
    const absStr = absBigInt(this.coeff).toString();
    const lead = absStr.slice(0, 18);
    const adjustedExp = this.exp + (absStr.length - lead.length);
    return Number(`${sign}${lead}e${adjustedExp}`);
  }

  public toBigInt(): bigint {
    if (this.exp < 0) {
      return this.trunc().toBigInt();
    }
    return this.coeff * pow10(this.exp);
  }

  /**
   * Formats the value to up to `displayDigits` significant digits, supporting fixed & scientific modes.
   */
  public format(displayDigits = 50, groupDigits = false): {
    formatted: string;
    grouped: string;
    significand: string;
    exponent: number;
  } {
    if (this.coeff === 0n) {
      return { formatted: '0', grouped: '0', significand: '0', exponent: 0 };
    }

    const rounded = this.roundDigits(displayDigits);
    const sign = rounded.coeff < 0n ? '-' : '';
    const digits = absBigInt(rounded.coeff).toString();
    const order = digits.length - 1 + rounded.exp;

    // Integer or reasonably sized fixed-point representation
    const useScientific = order >= displayDigits || order < -8;

    let formatted: string;
    if (!useScientific) {
      if (rounded.exp >= 0) {
        formatted = `${sign}${digits}${'0'.repeat(rounded.exp)}`;
      } else {
        const fracLen = -rounded.exp;
        if (digits.length <= fracLen) {
          formatted = `${sign}0.${'0'.repeat(fracLen - digits.length)}${digits}`;
        } else {
          const split = digits.length - fracLen;
          formatted = `${sign}${digits.slice(0, split)}.${digits.slice(split)}`;
        }
      }
    } else {
      const mantissa = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
      formatted = `${sign}${mantissa}e${order >= 0 ? '+' : ''}${order}`;
    }

    const grouped = groupDigits ? applyDigitGrouping(formatted) : formatted;
    return {
      formatted,
      grouped,
      significand: `${sign}${digits}`,
      exponent: order,
    };
  }

  public formatNotations(displayDigits = 50): {
    scientificFormatted: string;
    scientificGrouped: string;
    scientificE: string;
    scientificLatex: string;
    engineeringFormatted: string;
    engineeringLatex: string;
    standardFormatted: string;
    standardGrouped: string;
    mantissa: string;
    exponent: number;
  } {
    if (this.coeff === 0n) {
      return {
        scientificFormatted: '0',
        scientificGrouped: '0',
        scientificE: '0',
        scientificLatex: '0',
        engineeringFormatted: '0',
        engineeringLatex: '0',
        standardFormatted: '0',
        standardGrouped: '0',
        mantissa: '0',
        exponent: 0,
      };
    }

    const rounded = this.roundDigits(displayDigits);
    const sign = rounded.coeff < 0n ? '-' : '';
    const digits = absBigInt(rounded.coeff).toString();
    const order = digits.length - 1 + rounded.exp;

    const mantissaUnsigned = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    const mantissa = `${sign}${mantissaUnsigned}`;
    const scientificE = `${mantissa}e${order >= 0 ? '+' : ''}${order}`;
    const scientificFormatted = `${mantissa} × 10^${order}`;
    const scientificGrouped = `${applyDigitGrouping(mantissa)} × 10^${order}`;
    const scientificLatex = `${mantissa} \\times 10^{${order}}`;

    // Engineering notation (exponent multiple of 3)
    const engExp = Math.floor(order / 3) * 3;
    const shift = order - engExp; // 0, 1, or 2
    let engMantissaUnsigned: string;
    if (digits.length <= shift + 1) {
      engMantissaUnsigned = digits + '0'.repeat(shift + 1 - digits.length);
    } else {
      engMantissaUnsigned = `${digits.slice(0, shift + 1)}.${digits.slice(shift + 1)}`;
    }
    const engMantissa = `${sign}${engMantissaUnsigned}`;
    const engineeringFormatted = `${engMantissa} × 10^${engExp}`;
    const engineeringLatex = `${engMantissa} \\times 10^{${engExp}}`;

    // Standard expanded decimal (guarded against astronomical digit strings)
    let standardFormatted: string;
    if (order < 1500 && order > -1000) {
      if (rounded.exp >= 0) {
        standardFormatted = `${sign}${digits}${'0'.repeat(rounded.exp)}`;
      } else {
        const fracLen = -rounded.exp;
        if (digits.length <= fracLen) {
          standardFormatted = `${sign}0.${'0'.repeat(fracLen - digits.length)}${digits}`;
        } else {
          const split = digits.length - fracLen;
          standardFormatted = `${sign}${digits.slice(0, split)}.${digits.slice(split)}`;
        }
      }
    } else {
      standardFormatted = scientificFormatted;
    }

    const standardGrouped = standardFormatted.includes('×')
      ? standardFormatted
      : applyDigitGrouping(standardFormatted);

    return {
      scientificFormatted,
      scientificGrouped,
      scientificE,
      scientificLatex,
      engineeringFormatted,
      engineeringLatex,
      standardFormatted,
      standardGrouped,
      mantissa,
      exponent: order,
    };
  }

  public toString(): string {
    return this.format(DEFAULT_WORK_DIGITS, false).formatted;
  }
}

export function applyDigitGrouping(numStr: string): string {
  const [mantissaPart, expPart] = numStr.split('e');
  const sign = mantissaPart.startsWith('-') ? '-' : '';
  const unsigned = sign ? mantissaPart.slice(1) : mantissaPart;
  const [intPart, fracPart] = unsigned.split('.');

  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  let groupedFrac = '';
  if (fracPart !== undefined) {
    const chunks: string[] = [];
    for (let i = 0; i < fracPart.length; i += 5) {
      chunks.push(fracPart.slice(i, i + 5));
    }
    groupedFrac = `.${chunks.join(' ')}`;
  }

  return `${sign}${groupedInt}${groupedFrac}${expPart !== undefined ? `e${expPart}` : ''}`;
}
