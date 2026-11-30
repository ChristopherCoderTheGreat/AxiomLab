import test from 'node:test';
import assert from 'node:assert/strict';
import { BigDec } from './BigDec';
import {
  bigCos,
  bigExp,
  bigGamma,
  bigLn,
  bigSin,
  bigSqrt,
  getE,
  getPhi,
  getPi,
} from './Transcendentals';
import { evaluateDualEngine } from '../orchestrator';

test('Chudnovsky Pi matches known digits up to 1,000 decimal places', () => {
  const pi = getPi(1030);
  const str = pi.format(1001).formatted;
  assert.ok(str.startsWith('3.1415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679'));
  // Known digits 991..1000 after decimal point of Pi: 2164201989
  const afterDot = str.split('.')[1];
  assert.ok(afterDot.length >= 1000);
  assert.equal(afterDot.slice(990, 1000), '2164201989');
});

test('BigDec sqrt, exp, ln, sin, cos, phi, and gamma agree to high precision', () => {
  const s2 = bigSqrt(new BigDec(2n, 0), 120).format(80).formatted;
  assert.ok(s2.startsWith('1.41421356237309504880168872420969807856967187537694'));

  const phi = getPhi(100).format(60).formatted;
  assert.ok(phi.startsWith('1.61803398874989484820458683436563811772030917980576'));

  const e = getE(100).format(60).formatted;
  assert.ok(e.startsWith('2.71828182845904523536028747135266249775724709369995'));

  // exp(ln(7)) == 7 to 80 digits
  const seven = new BigDec(7n, 0);
  const roundTrip = bigExp(bigLn(seven, 100), 100).sub(seven, 100).abs();
  assert.ok(roundTrip.orderOfMagnitude() < -80);

  // sin(pi/6) == 0.5 to 90 digits
  const piOver6 = getPi(110).div(new BigDec(6n, 0), 110);
  const sin30 = bigSin(piOver6, 100);
  assert.ok(sin30.sub(BigDec.HALF, 100).abs().orderOfMagnitude() < -85);

  // sin^2(1) + cos^2(1) == 1
  const s1 = bigSin(BigDec.ONE, 90);
  const c1 = bigCos(BigDec.ONE, 90);
  const id = s1.mul(s1, 90).add(c1.mul(c1, 90), 90).sub(BigDec.ONE, 90).abs();
  assert.ok(id.orderOfMagnitude() < -80);

  // Gamma(0.5) == sqrt(pi)
  const gHalf = bigGamma(BigDec.HALF, 65);
  const sqrtPi = bigSqrt(getPi(75), 65);
  assert.ok(gHalf.sub(sqrtPi, 65).abs().orderOfMagnitude() < -55);
});

test('Dual-Engine Orchestrator cross-verifies sin(pi/6) + sqrt(2) and 2^100', () => {
  const res = evaluateDualEngine('t1', {
    input: 'sin(pi/6) + sqrt(2)',
    precisionDigits: 60,
    angleMode: 'rad',
  });
  assert.equal(res.error, undefined);
  assert.equal(res.verification.status, 'verified');
  assert.ok(res.verification.agreementDigits >= 58);
  assert.ok(res.bigDec!.formatted.startsWith('1.914213562373095048801688724209'));
  assert.ok(res.symbolic!.simplifiedText.includes('1/2'));

  const powRes = evaluateDualEngine('t2', {
    input: '2^100',
    precisionDigits: 50,
    angleMode: 'rad',
  });
  assert.equal(powRes.bigDec!.formatted, '1267650600228229401496703205376');
});

test('100th root evaluates 2^100, 1000 (100+ digits), and huge 10^1000 without overflow', () => {
  const r2pow = evaluateDualEngine('nth1', {
    input: '¹⁰⁰√(2^100)',
    precisionDigits: 80,
    angleMode: 'rad',
  });
  assert.equal(r2pow.error, undefined);
  assert.equal(r2pow.bigDec!.formatted, '2');
  assert.equal(r2pow.symbolic!.simplifiedText, '2');
  assert.equal(r2pow.verification.status, 'verified');

  // Overflow-proof seeding for radicands exceeding Float64 MAX_VALUE (~1e308)
  const huge = evaluateDualEngine('nth2', {
    input: '¹⁰⁰√(10^1000)',
    precisionDigits: 60,
    angleMode: 'rad',
  });
  assert.equal(huge.error, undefined);
  assert.equal(huge.bigDec!.formatted, '10000000000');
  assert.equal(huge.symbolic!.simplifiedText, '10000000000');

  // 1000^(1/100) = 10^(3/100) ≈ 1.0715193052376064... checked to 100+ digits
  const r1000 = evaluateDualEngine('nth3', {
    input: '¹⁰⁰√1000',
    precisionDigits: 120,
    angleMode: 'rad',
  });
  assert.equal(r1000.error, undefined);
  assert.equal(r1000.verification.status, 'verified');
  assert.ok(r1000.bigDec!.formatted.startsWith('1.0715193052376064'));
  assert.ok(r1000.bigDec!.formatted.replace('.', '').length >= 110);

  // LaTeX \sqrt[100]{2^100} parity
  const rTex = evaluateDualEngine('nth4', {
    input: '\\sqrt[100]{2^100}',
    precisionDigits: 50,
    angleMode: 'rad',
  });
  assert.equal(rTex.bigDec!.formatted, '2');
});

test('Negative radicands return Real Root (odd) and Complex a + bi (even) with verification', () => {
  const negEven = evaluateDualEngine('neg_even', {
    input: '¹⁰⁰√(-16)',
    precisionDigits: 60,
    angleMode: 'rad',
  });
  assert.equal(negEven.error, undefined);
  assert.equal(negEven.verification.status, 'verified');
  assert.ok(negEven.bigDec!.complex);
  assert.equal(negEven.bigDec!.complex!.rootKind, 'principal_complex');
  assert.ok(negEven.bigDec!.formatted.includes('i'));
  assert.ok(negEven.bigDec!.complex!.verificationPowered?.includes('-16'));
  assert.equal(negEven.bigDec!.complex!.totalRootCount, 100);

  const negOdd = evaluateDualEngine('neg_odd', {
    input: '³√(-8)',
    precisionDigits: 50,
    angleMode: 'rad',
  });
  assert.equal(negOdd.error, undefined);
  assert.equal(negOdd.bigDec!.formatted, '-2');
  assert.ok(negOdd.bigDec!.complex);
  assert.equal(negOdd.bigDec!.complex!.rootKind, 'real_and_complex');
  assert.equal(negOdd.bigDec!.complex!.realRoot, '-2');
  assert.equal(negOdd.symbolic!.simplifiedText, '-2');

  const bare = evaluateDualEngine('bare_nth', {
    input: '¹⁰⁰√',
    precisionDigits: 50,
    angleMode: 'rad',
  });
  assert.equal(bare.error, undefined);
  assert.ok(bare.bareRootNotice);
  assert.ok(bare.symbolic?.derivativeText?.includes('root(x, 100)'));
});

test('Grad, Deg, and Rad modes evaluate exact quadrant angles accurately without residual drift', () => {
  const sin200Grad = evaluateDualEngine('grad_sin200', {
    input: 'sin(200)',
    precisionDigits: 50,
    angleMode: 'grad',
  });
  assert.equal(sin200Grad.bigDec?.formatted, '0');
  assert.equal(sin200Grad.symbolic?.simplifiedText, '0');
  assert.equal(sin200Grad.verification.status, 'verified');

  const cos100Grad = evaluateDualEngine('grad_cos100', {
    input: 'cos(100)',
    precisionDigits: 50,
    angleMode: 'grad',
  });
  assert.equal(cos100Grad.bigDec?.formatted, '0');
  assert.equal(cos100Grad.symbolic?.simplifiedText, '0');

  const sin600Grad = evaluateDualEngine('grad_sin600', {
    input: 'sin(600)',
    precisionDigits: 50,
    angleMode: 'grad',
  });
  assert.equal(sin600Grad.bigDec?.formatted, '0');

  const sin180Deg = evaluateDualEngine('deg_sin180', {
    input: 'sin(180)',
    precisionDigits: 50,
    angleMode: 'deg',
  });
  assert.equal(sin180Deg.bigDec?.formatted, '0');
  assert.equal(sin180Deg.symbolic?.simplifiedText, '0');

  const cos90Deg = evaluateDualEngine('deg_cos90', {
    input: 'cos(90)',
    precisionDigits: 50,
    angleMode: 'deg',
  });
  assert.equal(cos90Deg.bigDec?.formatted, '0');

  const sinPiRad = evaluateDualEngine('rad_sinpi', {
    input: 'sin(pi)',
    precisionDigits: 50,
    angleMode: 'rad',
  });
  assert.equal(sinPiRad.bigDec?.formatted, '0');
  assert.equal(sinPiRad.verification.status, 'verified');
});
