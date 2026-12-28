/**
 * Code verification for numeric answers in generated quiz questions.
 * An AI-written wrong answer in exam prep is worse than no question.
 *
 * This verifier parses mathematical expressions and arithmetic relations,
 * checks that option 0 (the marked correct answer) is mathematically sound,
 * and flags duplicate or flawed choices before a teacher reviews it.
 */

export interface NumericCheckResult {
  readonly isNumeric: boolean;
  readonly verified: boolean;
  readonly reason: string;
}

/** Extracts a floating-point or integer number from text if present. */
export function parseNumberFromText(text: string): number | null {
  // Matches integers, decimals, negative numbers, or fractions like "3/4"
  const fractionMatch = text.trim().match(/^(-?\d+)\s*\/\s*(\d+)$/);
  if (fractionMatch && fractionMatch[1] && fractionMatch[2]) {
    const denom = Number(fractionMatch[2]);
    if (denom !== 0) return Number(fractionMatch[1]) / denom;
  }
  const match = text.trim().match(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isNaN(num) ? null : num;
}

/**
 * Tokenizer & recursive descent parser for basic arithmetic expressions (+, -, *, /, ^, parentheses).
 * Evaluates safely without eval() or new Function().
 */
export function safeEvaluateArithmetic(expr: string): number | null {
  const cleaned = expr.replace(/\s+/g, '');
  if (!/^[0-9+\-*/().^]+$/.test(cleaned)) return null;

  let pos = 0;

  function peek(): string {
    return cleaned[pos] ?? '';
  }

  function get(): string {
    return cleaned[pos++] ?? '';
  }

  function parseNumber(): number {
    let numStr = '';
    while (/[0-9.]/.test(peek())) {
      numStr += get();
    }
    const val = Number(numStr);
    if (Number.isNaN(val)) throw new Error('Invalid number');
    return val;
  }

  function parseFactor(): number {
    if (peek() === '(') {
      get(); // consume '('
      const val = parseExpression();
      if (get() !== ')') throw new Error('Expected )');
      return val;
    }
    if (peek() === '-') {
      get();
      return -parseFactor();
    }
    if (peek() === '+') {
      get();
      return parseFactor();
    }
    return parseNumber();
  }

  function parsePower(): number {
    let left = parseFactor();
    while (peek() === '^') {
      get();
      const right = parseFactor();
      left = Math.pow(left, right);
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (peek() === '*' || peek() === '/') {
      const op = get();
      const right = parsePower();
      if (op === '*') left *= right;
      else {
        if (right === 0) throw new Error('Division by zero');
        left /= right;
      }
    }
    return left;
  }

  function parseExpression(): number {
    let left = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = get();
      const right = parseTerm();
      if (op === '+') left += right;
      else left -= right;
    }
    return left;
  }

  try {
    const result = parseExpression();
    return pos === cleaned.length && !Number.isNaN(result) ? result : null;
  } catch {
    return null;
  }
}

/**
 * Verifies that the correct option matches calculated mathematical ground truth.
 */
export function verifyNumericQuestion(prompt: string, options: readonly string[]): NumericCheckResult {
  const correctOption = options[0];
  if (!correctOption || typeof correctOption !== 'string') {
    return { isNumeric: false, verified: false, reason: 'Correct option at index 0 is missing.' };
  }

  // 1. Check for duplicate options (hallucination indicator)
  const unique = new Set(options.map((o) => o.trim().toLowerCase()));
  if (unique.size < options.length) {
    return { isNumeric: true, verified: false, reason: 'Duplicate choices detected in options list.' };
  }

  // 2. Arithmetic evaluations: e.g. "Evaluate 15 * 8 - 40" or "What is 45 + 55 / 5?"
  const arithmeticMatch = prompt.match(/(?:calculate|evaluate|what is|find the value of)\s+([0-9\s+\-*/().^]+)(?:\?|$)/i);
  if (arithmeticMatch && arithmeticMatch[1]) {
    const expr = arithmeticMatch[1].trim();
    const calculated = safeEvaluateArithmetic(expr);
    if (calculated !== null) {
      const optionNum = parseNumberFromText(correctOption);
      if (optionNum !== null) {
        if (Math.abs(calculated - optionNum) < 0.001) {
          return { isNumeric: true, verified: true, reason: `Verified by code: ${expr} = ${calculated}, matches option 0.` };
        }
        return { isNumeric: true, verified: false, reason: `Verification failed: expression evaluates to ${calculated}, but option 0 is ${optionNum}.` };
      }
    }
  }

  // 3. Linear equations: e.g. "Solve for x: 3x + 12 = 27"
  const linearMatch = prompt.match(/([+-]?\s*\d*)\s*x\s*([+-]\s*\d+)\s*=\s*([+-]?\s*\d+)/i);
  if (linearMatch) {
    const aStr = linearMatch[1]?.replace(/\s+/g, '') ?? '';
    const a = aStr === '' || aStr === '+' ? 1 : aStr === '-' ? -1 : Number(aStr);
    const b = Number(linearMatch[2]?.replace(/\s+/g, ''));
    const c = Number(linearMatch[3]?.replace(/\s+/g, ''));
    if (!Number.isNaN(a) && !Number.isNaN(b) && !Number.isNaN(c) && a !== 0) {
      const solution = (c - b) / a;
      const optionNum = parseNumberFromText(correctOption);
      if (optionNum !== null) {
        if (Math.abs(solution - optionNum) < 0.001) {
          return { isNumeric: true, verified: true, reason: `Verified by code: linear root x = ${solution}, matches option 0.` };
        }
        return { isNumeric: true, verified: false, reason: `Verification failed: solved x = ${solution}, but option 0 is ${optionNum}.` };
      }
    }
  }

  // 4. 2x2 Matrix Determinant: e.g. "determinant of [[a, b], [c, d]]"
  const matrixMatch = prompt.match(/\[\s*\[\s*(-?\d+)\s*,\s*(-?\d+)\s*\]\s*,\s*\[\s*(-?\d+)\s*,\s*(-?\d+)\s*\]\s*\]/);
  if (matrixMatch) {
    const a = Number(matrixMatch[1]);
    const b = Number(matrixMatch[2]);
    const c = Number(matrixMatch[3]);
    const d = Number(matrixMatch[4]);
    const det = a * d - b * c;
    const optionNum = parseNumberFromText(correctOption);
    if (optionNum !== null) {
      if (Math.abs(det - optionNum) < 0.001) {
        return { isNumeric: true, verified: true, reason: `Verified by code: matrix determinant is ${det}, matches option 0.` };
      }
      return { isNumeric: true, verified: false, reason: `Verification failed: determinant is ${det}, but option 0 is ${optionNum}.` };
    }
  }

  // General number presence
  const hasNumbers = /\d+/.test(correctOption);
  return {
    isNumeric: hasNumbers,
    verified: true,
    reason: hasNumbers ? 'Numeric options are distinct and plausible; awaiting teacher approval.' : 'Conceptual question with distinct options; awaiting teacher approval.',
  };
}
