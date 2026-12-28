/**
 * A small calculator for checking numeric answers: numbers, + - * / ^, brackets, pi, e and a few functions.
 * Written as a parser on purpose: expressions come from an AI model, so they are never passed to eval or Function.
 * Angles are in radians. Implicit multiplication ("2x", "3(4+1)") is not supported: write 2*x.
 */

const FUNCTIONS: Readonly<Record<string, (x: number) => number>> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  ln: Math.log,
  log: Math.log10,
  exp: Math.exp,
};
const CONSTANTS: Readonly<Record<string, number>> = { pi: Math.PI, e: Math.E };
const MAX_LENGTH = 200;
const MAX_DEPTH = 40;

type Token = { readonly kind: 'num'; readonly value: number } | { readonly kind: 'id'; readonly name: string } | { readonly kind: 'op'; readonly op: string };

export class ExpressionError extends Error {}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source.charAt(i);
    if (/\s/.test(ch)) {
      i += 1;
    } else if (/[0-9.]/.test(ch)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(i));
      if (!m) throw new ExpressionError(`bad number at ${i}`);
      tokens.push({ kind: 'num', value: Number(m[0]) });
      i += m[0].length;
    } else if (/[a-z]/i.test(ch)) {
      const m = /^[a-z]+/i.exec(source.slice(i));
      if (!m) throw new ExpressionError(`bad name at ${i}`);
      tokens.push({ kind: 'id', name: m[0].toLowerCase() });
      i += m[0].length;
    } else if ('+-*/^()'.includes(ch)) {
      tokens.push({ kind: 'op', op: ch });
      i += 1;
    } else {
      throw new ExpressionError(`unexpected "${ch}"`);
    }
  }
  return tokens;
}

/** Evaluates `source`. Throws ExpressionError for anything it does not understand or that is not a finite number. */
export function evaluate(source: string): number {
  if (source.length > MAX_LENGTH) throw new ExpressionError('expression is too long');
  const tokens = tokenize(source);
  let pos = 0;
  let depth = 0;

  const peek = (): Token | undefined => tokens[pos];
  const isOp = (op: string): boolean => {
    const t = peek();
    return t?.kind === 'op' && t.op === op;
  };
  const expect = (op: string): void => {
    if (!isOp(op)) throw new ExpressionError(`expected "${op}"`);
    pos += 1;
  };
  const nest = <T>(run: () => T): T => {
    if (++depth > MAX_DEPTH) throw new ExpressionError('expression is nested too deeply');
    try {
      return run();
    } finally {
      depth -= 1;
    }
  };

  const sum = (): number => {
    let value = product();
    for (;;) {
      if (isOp('+')) {
        pos += 1;
        value += product();
      } else if (isOp('-')) {
        pos += 1;
        value -= product();
      } else return value;
    }
  };
  const product = (): number => {
    let value = unary();
    for (;;) {
      if (isOp('*')) {
        pos += 1;
        value *= unary();
      } else if (isOp('/')) {
        pos += 1;
        const divisor = unary();
        if (divisor === 0) throw new ExpressionError('division by zero');
        value /= divisor;
      } else return value;
    }
  };
  const unary = (): number => {
    if (isOp('-')) {
      pos += 1;
      return -nest(unary);
    }
    if (isOp('+')) {
      pos += 1;
      return nest(unary);
    }
    return power();
  };
  const power = (): number => {
    const base = primary();
    if (isOp('^')) {
      pos += 1;
      return base ** nest(unary); // right-associative; -2^2 is -(2^2) because unary wraps power
    }
    return base;
  };
  const primary = (): number => {
    const t = peek();
    if (!t) throw new ExpressionError('expression ends too soon');
    pos += 1;
    if (t.kind === 'num') return t.value;
    if (t.kind === 'op' && t.op === '(') {
      const inner = nest(sum);
      expect(')');
      return inner;
    }
    if (t.kind === 'id') {
      const constant = CONSTANTS[t.name];
      if (constant !== undefined) return constant;
      const fn = FUNCTIONS[t.name];
      if (!fn) throw new ExpressionError(`unknown name "${t.name}"`);
      expect('(');
      const arg = nest(sum);
      expect(')');
      return fn(arg);
    }
    throw new ExpressionError('unexpected symbol');
  };

  const value = sum();
  if (pos !== tokens.length) throw new ExpressionError('unexpected text after the expression');
  if (!Number.isFinite(value)) throw new ExpressionError('the result is not a finite number');
  return value;
}
