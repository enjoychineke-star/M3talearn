import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { safeEvaluateArithmetic, verifyNumericQuestion } from '../src/modules/quizzes/verifier.ts';

describe('numeric verifier for generated quiz questions', () => {
  it('safely evaluates arithmetic expressions without eval()', () => {
    assert.equal(safeEvaluateArithmetic('15 * 8 - 40'), 80);
    assert.equal(safeEvaluateArithmetic('45 + 55 / 5'), 56);
    assert.equal(safeEvaluateArithmetic('(8 + 4) * 2'), 24);
    assert.equal(safeEvaluateArithmetic('2 ^ 3 + 5'), 13);
    assert.equal(safeEvaluateArithmetic('10 / 0'), null);
    assert.equal(safeEvaluateArithmetic('invalid + syntax'), null);
  });

  it('verifies correct arithmetic questions against option 0', () => {
    const res = verifyNumericQuestion('What is 15 * 8 - 40?', ['80', '60', '100', '120']);
    assert.equal(res.isNumeric, true);
    assert.equal(res.verified, true);
  });

  it('rejects incorrect arithmetic questions where option 0 fails calculation', () => {
    const res = verifyNumericQuestion('What is 15 * 8 - 40?', ['75', '60', '100', '120']);
    assert.equal(res.isNumeric, true);
    assert.equal(res.verified, false);
    assert.match(res.reason, /evaluates to 80/);
  });

  it('verifies linear equations (solve for x)', () => {
    const correct = verifyNumericQuestion('Solve for x: 3x + 12 = 27', ['5', '4', '6', '3']);
    assert.equal(correct.isNumeric, true);
    assert.equal(correct.verified, true);

    const wrong = verifyNumericQuestion('Solve for x: 3x + 12 = 27', ['9', '4', '6', '3']);
    assert.equal(wrong.isNumeric, true);
    assert.equal(wrong.verified, false);
  });

  it('verifies 2x2 matrix determinants', () => {
    const correct = verifyNumericQuestion('Find the determinant of [[2, 3], [1, 4]]', ['5', '8', '11', '2']);
    assert.equal(correct.isNumeric, true);
    assert.equal(correct.verified, true);

    const wrong = verifyNumericQuestion('Find the determinant of [[2, 3], [1, 4]]', ['6', '8', '11', '2']);
    assert.equal(wrong.isNumeric, true);
    assert.equal(wrong.verified, false);
  });

  it('detects duplicate choices in options', () => {
    const res = verifyNumericQuestion('What is 2 + 2?', ['4', '4', '5', '6']);
    assert.equal(res.verified, false);
    assert.match(res.reason, /Duplicate choices/);
  });
});
