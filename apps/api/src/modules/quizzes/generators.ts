/**
 * Number problems with worked solutions. Each entry makes several versions of one kind of problem for one topic, with
 * different numbers. The "random" numbers come from a fixed seed, so every start of the server makes the same questions
 * with the same ids. The answer is always worked out by code, never typed in.
 */
import type { Difficulty } from './evaluator.js';

export interface Generated {
  readonly topicId: string;
  /** Which kind of problem this is, unique within the topic. */
  readonly kind: string;
  readonly difficulty: Difficulty;
  readonly prompt: string;
  readonly options: readonly [string, string, string, string];
  readonly explanation: string;
}

class Rng {
  constructor(private state: number) {}
  private next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length - 1)] as T;
  }
}

/** A problem: the question, the answer, likely wrong answers (most tempting first) and the working. */
interface Problem {
  readonly q: string;
  readonly a: number | string;
  readonly w: ReadonlyArray<number | string>;
  readonly e: string;
  /** Written after every number, such as " cm". Written before it when it is "₦". */
  readonly u?: string;
}
type Make = (r: Rng) => Problem;
interface Kind {
  readonly topicId: string;
  readonly kind: string;
  readonly difficulty: Difficulty;
  readonly make: Make;
}

const KINDS: Kind[] = [];
const add = (topicId: string, difficulty: Difficulty, make: Make): void => {
  KINDS.push({ topicId, kind: `n${KINDS.filter((k) => k.topicId === topicId).length + 1}`, difficulty, make });
};

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
const lcm = (a: number, b: number): number => (a / gcd(a, b)) * b;
const round = (n: number, places = 2): number => Number(n.toFixed(places));
const n = (value: number): string => {
  const [whole = '', part] = String(round(value, 4)).split('.');
  const grouped = whole.replace('-', '').length > 4 ? whole.replace(/\B(?=(\d{3})+$)/g, ',') : whole;
  return part === undefined ? grouped : `${grouped}.${part}`;
};
/** A fraction in lowest terms, as maths; a whole number stays plain. */
const frac = (top: number, bottom: number): string => {
  const g = gcd(top, bottom) || 1;
  const [a, b] = bottom < 0 ? [-top / g, -bottom / g] : [top / g, bottom / g];
  return b === 1 ? `$${a}$` : `$${a < 0 ? '-' : ''}\\frac{${Math.abs(a)}}{${b}}$`;
};
/** "+ 5" or "- 5", for writing expressions. */
const plus = (value: number): string => (value < 0 ? `- ${-value}` : `+ ${value}`);
const times = (k: number, x = 'x'): string => (k === 1 ? x : k === -1 ? `-${x}` : `${k}${x}`);
const fact = (k: number): number => (k <= 1 ? 1 : k * fact(k - 1));
const choose = (a: number, b: number): number => fact(a) / (fact(b) * fact(a - b));
const inBase = (value: number, base: number): string => value.toString(base);

/* ------------------------------------------------------------------ Mathematics, junior */

add('mathematics.jss1.whole-numbers-and-place-value', 1, (r) => {
  const d = r.int(2, 9), p = r.int(1, 4), rest = [r.int(1, 9), r.int(1, 9), r.int(1, 9), r.int(1, 9)].map((x) => (x === d ? (x % 9) + 1 : x));
  const digits = [...rest];
  digits.splice(4 - p, 0, d);
  return { q: `What is the value of the digit ${d} in ${n(Number(digits.join('')))}?`, a: d * 10 ** p, w: [d * 10 ** (p - 1), d * 10 ** (p + 1), d], e: `Count places from the right: units, tens, hundreds, thousands, ten thousands. The ${d} stands for ${d} × ${n(10 ** p)} = ${n(d * 10 ** p)}.` };
});
add('mathematics.jss1.factors-multiples-hcf-and-lcm', 2, (r) => {
  const g = r.int(2, 9), [a, b] = r.pick([[2, 3], [3, 4], [2, 5], [3, 5], [4, 5], [5, 6], [3, 7]] as const);
  return { q: `Find the highest common factor (HCF) of ${a * g} and ${b * g}.`, a: g, w: [a * b * g, g * a, 1, g + 1], e: `${a * g} = ${g} × ${a} and ${b * g} = ${g} × ${b}. ${a} and ${b} share no factor except 1, so the HCF is ${g}.` };
});
add('mathematics.jss1.factors-multiples-hcf-and-lcm', 2, (r) => {
  const a = r.pick([4, 6, 8, 9, 10, 12, 15]), b = r.pick([14, 18, 20, 21, 24, 25]);
  const l = lcm(a, b);
  return { q: `Find the lowest common multiple (LCM) of ${a} and ${b}.`, a: l, w: [a * b === l ? l * 2 : a * b, gcd(a, b), l + a, l + b], e: `Multiply the numbers and divide by their HCF: ${a} × ${b} ÷ ${gcd(a, b)} = ${l}.` };
});
add('mathematics.jss1.fractions', 2, (r) => {
  const b = r.pick([3, 4, 5, 7]), d = r.pick([2, 6, 8, 9]), a = r.int(1, b - 1), c = 1;
  return { q: `Work out ${frac(a, b)} + ${frac(c, d)}.`, a: frac(a * d + c * b, b * d), w: [frac(a + c, b + d), frac(a * c, b * d), frac(a * d + c * b + 1, b * d), frac(a + c, b * d)], e: `Use ${b * d} as the common denominator: $\\frac{${a * d}}{${b * d}} + \\frac{${c * b}}{${b * d}}$ = ${frac(a * d + c * b, b * d)}.` };
});
add('mathematics.jss1.decimals-and-approximation', 1, (r) => {
  // Whole tenths and digits, so that no rounding depends on how a computer stores decimals.
  const tenths = r.int(11, 98), second = r.int(1, 9), third = r.int(1, 9), up = second >= 5 ? 1 : 0;
  const one = (t: number): string => (t / 10).toFixed(1);
  return { q: `Write ${one(tenths)}${second}${third} correct to 1 decimal place.`, a: one(tenths + up), w: [one(tenths + 1 - up), `${one(tenths)}${second}`, one(tenths + 2), one(tenths - 1)], e: `Look at the second decimal digit, ${second}. If it is 5 or more, round up; if not, leave the first digit as it is. That gives ${one(tenths + up)}.` };
});
add('mathematics.jss1.percentages', 1, (r) => {
  const p = r.pick([5, 10, 15, 20, 25, 30, 40, 60, 75]), v = r.int(2, 30) * 20;
  return { q: `Find ${p}% of ${v}.`, a: (p * v) / 100, w: [v - (p * v) / 100, (p * v) / 10, p, (p * v) / 100 + 10], e: `${p}% means ${p} out of 100: $\\frac{${p}}{100} \\times ${v}$ = ${n((p * v) / 100)}.` };
});
add('mathematics.jss1.percentages', 3, (r) => {
  const cost = r.int(4, 40) * 100, p = r.pick([10, 15, 20, 25, 30]);
  return { q: `A trader buys a bag for ₦${n(cost)} and sells it at a profit of ${p}%. What is the selling price?`, u: '₦', a: cost * (1 + p / 100), w: [(cost * p) / 100, cost * (1 - p / 100), cost + p], e: `The profit is ${p}% of ₦${n(cost)} = ₦${n((cost * p) / 100)}. Add it to the cost: ₦${n(cost)} + ₦${n((cost * p) / 100)} = ₦${n(cost * (1 + p / 100))}.` };
});
add('mathematics.jss1.ratio-rate-and-proportion', 2, (r) => {
  const a = r.int(1, 4), b = a + r.int(1, 4), k = r.int(3, 20) * 50, total = (a + b) * k;
  return { q: `Share ₦${n(total)} between Ada and Bola in the ratio ${a} : ${b}. How much does Bola get?`, u: '₦', a: b * k, w: [a * k, total / 2, k, total / b], e: `There are ${a} + ${b} = ${a + b} parts. One part is ₦${n(total)} ÷ ${a + b} = ₦${n(k)}, so Bola gets ${b} × ₦${n(k)} = ₦${n(b * k)}.` };
});
add('mathematics.jss1.directed-numbers', 1, (r) => {
  const a = r.int(2, 15), b = r.int(2, 15);
  return { q: `Work out $${a} - (${-b})$.`, a: a + b, w: [a - b === a + b ? 0 : a - b, -(a + b), b - a, a * b], e: `Taking away a negative is the same as adding: ${a} + ${b} = ${a + b}.` };
});
add('mathematics.jss1.directed-numbers', 2, (r) => {
  const a = r.int(2, 12), b = r.int(2, 9);
  return { q: `Work out $(${-a}) \\times (${-b})$.`, a: a * b, w: [-a * b, -(a + b), a + b], e: `A negative times a negative is positive: ${a} × ${b} = ${a * b}.` };
});
add('mathematics.jss1.simple-equations', 1, (r) => {
  const x = r.int(2, 12), a = r.int(2, 9), b = r.int(1, 20);
  return { q: `Solve $${a}x + ${b} = ${a * x + b}$.`, a: `$x = ${x}$`, w: [`$x = ${x + 1}$`, `$x = ${a * x}$`, `$x = ${x + b}$`, `$x = ${x - 1}$`], e: `Take ${b} from both sides: $${a}x = ${a * x}$. Divide both sides by ${a}: $x = ${x}$.` };
});
add('mathematics.jss1.algebraic-expressions', 1, (r) => {
  const a = r.int(2, 9), b = r.int(2, 9), c = r.int(2, 6), x = r.int(2, 6);
  return { q: `If $x = ${x}$, find the value of $${a}x + ${b * c} - ${b}$.`, a: a * x + b * c - b, w: [a + x + b * c - b, a * x + b * c + b, a * x, a * x + b * c - b + a], e: `Put ${x} in place of x: ${a} × ${x} + ${b * c} - ${b} = ${a * x} + ${b * c} - ${b} = ${a * x + b * c - b}.` };
});
add('mathematics.jss1.lines-angles-and-polygons', 1, (r) => {
  const a = r.int(20, 160);
  return { q: `Two angles lie on a straight line. One is ${a}°. What is the other?`, u: '°', a: 180 - a, w: [360 - a, Math.abs(90 - a) || 90, a], e: `Angles on a straight line add up to 180°: 180° - ${a}° = ${180 - a}°.` };
});
add('mathematics.jss1.perimeter-and-area-of-plane-shapes', 1, (r) => {
  const l = r.int(6, 20), b = r.int(2, 5);
  return { q: `A rectangle is ${l} cm long and ${b} cm wide. What is its area?`, u: ' cm²', a: l * b, w: [2 * (l + b), l + b, 2 * l * b], e: `Area = length × breadth = ${l} × ${b} = ${l * b} cm².` };
});
add('mathematics.jss1.perimeter-and-area-of-plane-shapes', 2, (r) => {
  const b = r.int(3, 12) * 2, h = r.int(3, 15);
  return { q: `Find the area of a triangle with base ${b} cm and height ${h} cm.`, u: ' cm²', a: (b * h) / 2, w: [b * h, b + h, 2 * b * h], e: `Area = $\\frac{1}{2}$ × base × height = $\\frac{1}{2}$ × ${b} × ${h} = ${(b * h) / 2} cm².` };
});
add('mathematics.jss1.number-bases', 2, (r) => {
  const v = r.int(9, 45);
  return { q: `Change ${inBase(v, 2)} in base two to base ten.`, a: v, w: [v + 1, v - 1, v * 2, v + 4], e: `Multiply each digit by its power of 2, starting from the right with 1, 2, 4, 8, 16, 32. The digits that are 1 add up to ${v}.` };
});
add('mathematics.jss1.simple-indices', 1, (r) => {
  const a = r.int(2, 6), p = r.int(2, 4);
  return { q: `What is the value of $${a}^{${p}}$?`, a: a ** p, w: [a * p, a + p, p ** a, a ** (p - 1)], e: `$${a}^{${p}}$ means ${Array(p).fill(a).join(' × ')} = ${a ** p}.` };
});
add('mathematics.jss1.data-collection-and-presentation', 2, (r) => {
  const total = r.pick([36, 40, 60, 72, 90, 120]), part = total / r.pick([4, 6, 3, 12].filter((k) => total % k === 0));
  return { q: `${part} out of ${total} students walk to school. What angle shows them on a pie chart?`, u: '°', a: (part / total) * 360, w: [(part / total) * 100, part, 360 - (part / total) * 360, (part / total) * 180], e: `A full pie is 360°, so the angle is $\\frac{${part}}{${total}} \\times 360$ = ${n((part / total) * 360)}°.` };
});

add('mathematics.jss2.number-bases-and-conversion', 2, (r) => {
  const v = r.int(17, 90), base = r.pick([2, 5, 8]);
  return { q: `Change ${v} in base ten to base ${base === 2 ? 'two' : base === 5 ? 'five' : 'eight'}.`, a: inBase(v, base), w: [inBase(v + 1, base), inBase(v - 1, base), inBase(v + base, base), [...inBase(v, base)].reverse().join('')], e: `Divide by ${base} again and again and write down the remainders. Read them from the last to the first: ${inBase(v, base)}.` };
});
add('mathematics.jss2.indices-and-standard-form', 1, (r) => {
  const m = r.int(11, 98) / 10, p = r.int(3, 6);
  return { q: `Write ${n(m * 10 ** p)} in standard form.`, a: `$${m} \\times 10^{${p}}$`, w: [`$${m} \\times 10^{${p - 1}}$`, `$${m} \\times 10^{${p + 1}}$`, `$${round(m * 10, 1)} \\times 10^{${p}}$`], e: `Move the decimal point until one digit is in front of it. It moves ${p} places, so the power of ten is ${p}.` };
});
add('mathematics.jss2.sets', 2, (r) => {
  const both = r.int(3, 9), a = both + r.int(4, 12), b = both + r.int(4, 12);
  return { q: `In a class, ${a} students take French, ${b} take Music and ${both} take both. Every student takes at least one. How many are in the class?`, a: a + b - both, w: [a + b, a + b + both, a + b - 2 * both], e: `Those who take both were counted twice, so take them away once: ${a} + ${b} - ${both} = ${a + b - both}.` };
});
add('mathematics.jss2.algebraic-expressions-and-factorisation', 2, (r) => {
  const a = r.int(2, 8), b = r.int(2, 9), c = r.int(2, 9);
  return { q: `Expand $${a}(${b}x - ${c})$.`, a: `$${a * b}x - ${a * c}$`, w: [`$${a * b}x - ${c}$`, `$${a + b}x - ${a + c}$`, `$${a * b}x + ${a * c}$`, `$${b}x - ${a * c}$`], e: `Multiply everything inside by ${a}: ${a} × ${b}x = ${a * b}x and ${a} × ${c} = ${a * c}.` };
});
add('mathematics.jss2.linear-equations-and-inequalities', 2, (r) => {
  const x = r.int(2, 9), c = r.int(1, 4), a = c + r.int(1, 5), b = r.int(1, 12);
  const right = (a - c) * x + b;
  return { q: `Solve $${a}x + ${b} = ${times(c)} + ${right}$.`, a: `$x = ${x}$`, w: [`$x = ${x + 1}$`, `$x = ${x + 2}$`, `$x = ${-x}$`, `$x = ${x * 2 + 1}$`], e: `Take ${times(c)} and ${b} from both sides: ${a - c === 1 ? `$x = ${x}$` : `$${times(a - c)} = ${right - b}$, so $x = ${x}$`}.` };
});
add('mathematics.jss2.simultaneous-linear-equations', 2, (r) => {
  const x = r.int(2, 12), y = r.int(1, x);
  return { q: `If $x + y = ${x + y}$ and $x - y = ${x - y}$, find $x$.`, a: x, w: [y === x ? x + 3 : y, x + y, x + 1, x - 1], e: `Add the two equations: $2x = ${2 * x}$, so $x = ${x}$. (Then $y = ${y}$.)` };
});
add('mathematics.jss2.coordinates-and-graphs-of-linear-equations', 2, (r) => {
  const m = r.int(2, 6), c = r.int(-6, 6) || 3, x = r.int(1, 6);
  return { q: `A line has equation $y = ${m}x ${plus(c)}$. What is $y$ when $x = ${x}$?`, a: m * x + c, w: [m * x - c, m + x + c, m * x], e: `Put ${x} in place of x: ${m} × ${x} ${plus(c)} = ${m * x + c}.` };
});
add('mathematics.jss2.angles-in-parallel-lines-triangles-and-polygons', 1, (r) => {
  const a = r.int(30, 80), b = r.int(30, 80);
  return { q: `Two angles of a triangle are ${a}° and ${b}°. Find the third.`, u: '°', a: 180 - a - b, w: [360 - a - b, a + b, 180 - a, 90 - Math.min(a, b)], e: `Angles in a triangle add up to 180°: 180° - ${a}° - ${b}° = ${180 - a - b}°.` };
});
add('mathematics.jss2.angles-in-parallel-lines-triangles-and-polygons', 3, (r) => {
  const k = r.pick([5, 6, 8, 9, 10, 12]);
  return { q: `What is the size of each interior angle of a regular polygon with ${k} sides?`, u: '°', a: ((k - 2) * 180) / k, w: [360 / k, (k - 2) * 180, ((k - 1) * 180) / k], e: `The interior angles add up to (${k} - 2) × 180° = ${(k - 2) * 180}°. Divide by ${k}: ${((k - 2) * 180) / k}°.` };
});
add('mathematics.jss2.pythagoras-theorem', 2, (r) => {
  const [a, b, c] = r.pick([[3, 4, 5], [5, 12, 13], [8, 15, 17], [7, 24, 25]] as const), k = r.int(1, 4);
  return { q: `The two shorter sides of a right-angled triangle are ${a * k} cm and ${b * k} cm. Find the hypotenuse.`, u: ' cm', a: c * k, w: [(a + b) * k, (b - a) * k, c * k + 1, b * k + 1], e: `Square and add: ${(a * k) ** 2} + ${(b * k) ** 2} = ${(c * k) ** 2}. The square root is ${c * k}.` };
});
add('mathematics.jss2.area-and-volume-of-solids', 2, (r) => {
  const l = r.int(5, 12), b = r.int(3, 8), h = r.int(2, 9);
  return { q: `Find the volume of a box ${l} cm by ${b} cm by ${h} cm.`, u: ' cm³', a: l * b * h, w: [2 * (l * b + b * h + l * h), l * b + h, l + b + h], e: `Volume = length × breadth × height = ${l} × ${b} × ${h} = ${l * b * h} cm³.` };
});
add('mathematics.jss2.mean-median-and-mode', 1, (r) => {
  const m = r.int(6, 20), d = [r.int(1, 5), r.int(1, 4)], list = [m - (d[0] ?? 1), m + (d[0] ?? 1), m - (d[1] ?? 1), m + (d[1] ?? 1), m];
  return { q: `Find the mean of ${list.join(', ')}.`, a: m, w: [m * 5, m + 1, m - 1, Math.max(...list)], e: `Add them: ${m * 5}. Divide by how many there are: ${m * 5} ÷ 5 = ${m}.` };
});
add('mathematics.jss2.introduction-to-probability', 2, (r) => {
  const a = r.int(2, 9), b = r.int(2, 9);
  return { q: `A bag holds ${a} red and ${b} green sweets. One is picked without looking. What is the probability that it is red?`, a: frac(a, a + b), w: [frac(b, a + b), frac(a, b), frac(1, a), frac(1, a + b)], e: `${a} of the ${a + b} sweets are red, so the probability is ${frac(a, a + b)}.` };
});

add('mathematics.jss2.profit-loss-discount-and-commission', 2, (r) => {
  const c = r.int(2, 30) * 100, p = r.pick([5, 10, 15, 20, 25, 40, 50]), loss = r.pick([true, false]);
  const s = loss ? c * (1 - p / 100) : c * (1 + p / 100);
  return { q: `A shirt bought for ₦${n(c)} is sold for ₦${n(s)}. What is the percentage ${loss ? 'loss' : 'profit'}?`, u: '%', a: p, w: [round((Math.abs(s - c) / s) * 100, 1), p + 10, 100 - p, p + 5], e: `The ${loss ? 'loss' : 'profit'} is ₦${n(Math.abs(s - c))}. Over the cost price: ${n(Math.abs(s - c))} ÷ ${n(c)} × 100 = ${p}%.` };
});
add('mathematics.jss2.profit-loss-discount-and-commission', 2, (r) => {
  const s = r.int(4, 40) * 1000, p = r.pick([2, 3, 4, 5, 8, 10]);
  return { q: `An agent earns ${p}% commission. How much does the agent get for selling goods worth ₦${n(s)}?`, u: '₦', a: (s * p) / 100, w: [(s * p) / 10, s - (s * p) / 100, s / p, (s * p) / 100 + 100], e: `${p}% of ₦${n(s)} = ${n(s)} × ${p} ÷ 100 = ₦${n((s * p) / 100)}.` };
});
add('mathematics.jss3.simple-and-compound-interest', 2, (r) => {
  const p = r.int(1, 20) * 1000, rate = r.pick([5, 10, 20]);
  const a = p * (1 + rate / 100) ** 2;
  return { q: `₦${n(p)} is saved at ${rate}% compound interest a year. How much is there after 2 years?`, u: '₦', a: round(a), w: [p * (1 + (2 * rate) / 100), p * (1 + rate / 100), round(a - p), round(a + p / 10)], e: `After 1 year: ₦${n(p * (1 + rate / 100))}. The second year's interest is ${rate}% of that, which gives ₦${n(round(a))}.` };
});
add('mathematics.jss3.simple-and-compound-interest', 2, (r) => {
  const p = r.int(2, 30) * 1000, rate = r.pick([4, 5, 6, 8, 10]), t = r.int(2, 6);
  return { q: `Find the time in years for ₦${n(p)} to earn ₦${n((p * rate * t) / 100)} simple interest at ${rate}% a year.`, u: ' years', a: t, w: [t + 1, t * 2, t - 1, rate], e: `One year earns ₦${n((p * rate) / 100)}, and ${n((p * rate * t) / 100)} ÷ ${n((p * rate) / 100)} = ${t}.` };
});
add('mathematics.ss2.approximation-and-percentage-error', 2, (r) => {
  const v = r.pick([20, 25, 40, 50, 80]), d = r.int(1, 4);
  return { q: `A rod is really ${v} cm long, but a student measures ${v + d} cm. What is the percentage error?`, u: '%', a: round((d / v) * 100), w: [round((d / (v + d)) * 100), d, round((d / v) * 100) + 2, round((v / (v + d)) * 100)], e: `The error is ${d} cm. ${d} ÷ ${v} × 100 = ${n(round((d / v) * 100))}%.` };
});
add('mathematics.ss3.compound-interest-depreciation-and-annuities', 2, (r) => {
  const p = r.int(2, 30) * 10000, rate = r.pick([10, 20]);
  const a = p * (1 - rate / 100) ** 2;
  return { q: `A car worth ₦${n(p)} loses ${rate}% of its value each year. What is it worth after 2 years?`, u: '₦', a: round(a), w: [p * (1 - (2 * rate) / 100), p * (1 - rate / 100), round(p * (1 + rate / 100) ** 2), round(p - a)], e: `Multiply by ${1 - rate / 100} each year: ₦${n(p)} × ${1 - rate / 100} × ${1 - rate / 100} = ₦${n(round(a))}.` };
});
add('mathematics.jss3.patterns-and-sequences', 2, (r) => {
  const a = r.int(1, 12), d = r.int(2, 9), k = r.int(8, 20);
  return { q: `Find term number ${k} of the sequence ${a}, ${a + d}, ${a + 2 * d}, ${a + 3 * d}, …`, a: a + (k - 1) * d, w: [a + k * d, k * d, a + (k - 2) * d], e: `Each term is ${d} more than the last. Term ${k} = ${a} + (${k} - 1) × ${d} = ${a + (k - 1) * d}.` };
});
add('mathematics.jss3.quadratic-expressions-and-factorisation', 2, (r) => {
  const a = r.int(1, 5), b = a + r.int(1, 5);
  return { q: `Factorise $x^{2} + ${a + b}x + ${a * b}$.`, a: `$(x + ${a})(x + ${b})$`, w: [`$(x - ${a})(x - ${b})$`, `$(x + ${a * b})(x + 1)$`, `$(x + ${a})(x - ${b})$`, `$(x + ${a + 1})(x + ${b + 1})$`].filter((x) => !(a === 1 && x === `$(x + ${a * b})(x + 1)$`)), e: `Find two numbers that multiply to ${a * b} and add up to ${a + b}: they are ${a} and ${b}.` };
});
add('mathematics.jss3.variation', 2, (r) => {
  const k = r.int(2, 9), x = r.int(2, 8), z = x + r.int(1, 8);
  return { q: `$y$ varies directly as $x$, and $y = ${k * x}$ when $x = ${x}$. Find $y$ when $x = ${z}$.`, a: k * z, w: [k * x + (z - x), round((k * x * x) / z), k + z, k * z + k], e: `$y = kx$, so $k = ${k * x} ÷ ${x} = ${k}$. When $x = ${z}$, $y = ${k} \\times ${z} = ${k * z}$.` };
});
add('mathematics.jss3.trigonometric-ratios-of-right-angled-triangles', 2, (r) => {
  const [o, a, h] = r.pick([[3, 4, 5], [5, 12, 13], [8, 15, 17], [4, 3, 5], [12, 5, 13], [15, 8, 17], [7, 24, 25], [24, 7, 25]] as const);
  const [name, top, bottom] = r.pick([['\\sin', o, h], ['\\cos', a, h], ['\\tan', o, a]] as const);
  return { q: `In a right-angled triangle, the side opposite angle $\\theta$ is ${o} cm, the adjacent side is ${a} cm and the hypotenuse is ${h} cm. Find $${name}\\theta$.`, a: frac(top, bottom), w: [frac(o, h), frac(a, h), frac(o, a), frac(a, o), frac(h, o)], e: `Remember SOH CAH TOA. Here $${name}\\theta$ = ${frac(top, bottom)}.` };
});
add('mathematics.jss3.similarity-and-congruence', 2, (r) => {
  const a = r.int(3, 8), k = r.int(2, 4), b = a + r.int(1, 6);
  return { q: `Two triangles are similar. A side of ${a} cm in the small one matches ${a * k} cm in the large one. Another side of the small one is ${b} cm. How long is its match?`, u: ' cm', a: b * k, w: [b + a * k - a, b * k + k, b + k, a * k], e: `The scale factor is ${a * k} ÷ ${a} = ${k}, so the matching side is ${b} × ${k} = ${b * k} cm.` };
});
add('mathematics.jss3.surface-area-and-volume-of-solids', 2, (r) => {
  const rad = r.pick([7, 14, 3.5]), h = r.int(4, 20);
  const v = (22 / 7) * rad * rad * h;
  return { q: `Find the volume of a cylinder of radius ${rad} cm and height ${h} cm. (Take $\\pi = \\frac{22}{7}$.)`, u: ' cm³', a: round(v), w: [round((2 * 22 * rad * h) / 7), round(v / 3), round(v * 2)], e: `Volume = $\\pi r^{2}h$ = $\\frac{22}{7}$ × ${rad} × ${rad} × ${h} = ${n(round(v))} cm³.` };
});
add('mathematics.jss3.probability', 2, (r) => {
  const p = r.int(12, 88) / 100;
  return { q: `The probability that a team wins is ${p}. What is the probability that it does not win?`, a: round(1 - p), w: [p === 0.5 ? 0.6 : p, round(1 + p), round(1.1 - p)], e: `The two chances add up to 1: 1 - ${p} = ${round(1 - p)}.` };
});
add('mathematics.jss3.change-of-subject-of-a-formula', 2, (r) => {
  const a = r.int(2, 9), b = r.int(1, 12);
  return { q: `Make $x$ the subject of $y = ${a}x + ${b}$.`, a: `$x = \\frac{y - ${b}}{${a}}$`, w: [`$x = \\frac{y + ${b}}{${a}}$`, `$x = \\frac{y}{${a}} - ${b}$`, `$x = ${a}(y - ${b})$`], e: `Take ${b} from both sides: $y - ${b} = ${a}x$. Then divide both sides by ${a}.` };
});
add('mathematics.jss3.grouped-data-and-histograms', 1, (r) => {
  const a = r.int(1, 8) * 10, w = r.pick([5, 10, 20]);
  return { q: `What is the class mark (midpoint) of the class ${a} to ${a + w}?`, a: a + w / 2, w: [w, a + w, a + w / 2 + 1, w / 2], e: `Add the two ends and halve: (${a} + ${a + w}) ÷ 2 = ${a + w / 2}.` };
});

/* ------------------------------------------------------------------ Mathematics, senior */

add('mathematics.ss1.number-bases', 3, (r) => {
  const a = r.int(9, 30), b = r.int(9, 30);
  return { q: `Add ${inBase(a, 2)} and ${inBase(b, 2)} in base two.`, a: inBase(a + b, 2), w: [inBase(a + b + 1, 2), inBase(a + b - 1, 2), inBase(a + b + 2, 2)], e: `In base ten these are ${a} and ${b}, which add up to ${a + b}. In base two, ${a + b} is ${inBase(a + b, 2)}.` };
});
add('mathematics.ss1.modular-arithmetic', 2, (r) => {
  const m = r.int(4, 9), a = r.int(12, 60);
  return { q: `Find ${a} (mod ${m}).`, a: a % m, w: [Math.floor(a / m), (a % m) + 1, m - (a % m) === a % m ? m : m - (a % m), m + 1], e: `${a} ÷ ${m} = ${Math.floor(a / m)} remainder ${a % m}. The remainder is the answer.` };
});
add('mathematics.ss1.indices', 2, (r) => {
  const b = r.int(2, 5), x = r.int(1, 4), c = r.int(1, 3);
  return { q: `Solve $${b}^{x + ${c}} = ${b ** (x + c)}$.`, a: `$x = ${x}$`, w: [`$x = ${x + c}$`, `$x = ${x + 1 === x + c ? x + 2 : x + 1}$`, `$x = ${x + 2 * c}$`, `$x = ${x + 7}$`], e: `${b ** (x + c)} = $${b}^{${x + c}}$. The bases match, so $x + ${c} = ${x + c}$ and $x = ${x}$.` };
});
add('mathematics.ss1.logarithms', 2, (r) => {
  const b = r.int(2, 5), p = r.int(2, 4);
  return { q: `Find $\\log_{${b}} ${b ** p}$.`, a: p, w: [p + 1, b, b ** p / b, p - 1], e: `Ask: ${b} to what power gives ${b ** p}? $${b}^{${p}} = ${b ** p}$, so the answer is ${p}.` };
});
add('mathematics.ss1.surds', 2, (r) => {
  const a = r.int(2, 7), b = r.pick([2, 3, 5, 6, 7]);
  return { q: `Simplify $\\sqrt{${a * a * b}}$.`, a: `$${a}\\sqrt{${b}}$`, w: [`$${b}\\sqrt{${a}}$`, `$${a * a}\\sqrt{${b}}$`, `$${a * b}$`, `$${a + 1}\\sqrt{${b}}$`], e: `${a * a * b} = ${a * a} × ${b}, and $\\sqrt{${a * a}} = ${a}$, so the answer is $${a}\\sqrt{${b}}$.` };
});
add('mathematics.ss1.quadratic-equations-and-graphs', 2, (r) => {
  const a = r.int(1, 5), b = a + r.int(1, 5);
  return { q: `Solve $x^{2} - ${a + b}x + ${a * b} = 0$.`, a: `$x = ${a}$ or $x = ${b}$`, w: [`$x = ${-a}$ or $x = ${-b}$`, `$x = ${a}$ or $x = ${-b}$`, `$x = ${a + b}$ or $x = ${a * b}$`], e: `It factorises to $(x - ${a})(x - ${b}) = 0$, so $x = ${a}$ or $x = ${b}$.` };
});
add('mathematics.ss1.simultaneous-equations', 3, (r) => {
  const x = r.int(1, 6), y = r.int(1, 6), a = r.int(2, 4);
  return { q: `Solve $${a}x + y = ${a * x + y}$ and $x + y = ${x + y}$.`, a: `$x = ${x}$, $y = ${y}$`, w: [`$x = ${y === x ? x + 2 : y}$, $y = ${x}$`, `$x = ${x + 1}$, $y = ${y - 1}$`, `$x = ${x - 1}$, $y = ${y + 1}$`], e: `Subtract the second from the first: $${times(a - 1)} = ${(a - 1) * x}$, so $x = ${x}$. Then $y = ${x + y} - ${x} = ${y}$.` };
});
add('mathematics.ss1.variation', 3, (r) => {
  const x = r.int(2, 6), y = r.int(3, 10), z = r.pick([2, 3]);
  return { q: `$P$ varies inversely as $Q$, and $P = ${y * z}$ when $Q = ${x}$. Find $P$ when $Q = ${x * z}$.`, a: y, w: [y * z * z, y * z + x, y + z, y * z], e: `$P = \\frac{k}{Q}$, so $k = ${y * z} \\times ${x} = ${y * z * x}$. Then $P = ${y * z * x} ÷ ${x * z} = ${y}$.` };
});
add('mathematics.ss1.inequalities', 2, (r) => {
  const x = r.int(2, 9), a = r.int(2, 6), b = r.int(1, 9);
  return { q: `Solve $${b} - ${a}x < ${b - a * x}$.`, a: `$x > ${x}$`, w: [`$x < ${x}$`, `$x > ${-x}$`, `$x < ${-x}$`], e: `Take ${b} from both sides: $-${a}x < ${-a * x}$. Dividing by a negative number turns the sign round: $x > ${x}$.` };
});
add('mathematics.ss1.angles-and-polygons', 2, (r) => {
  const k = r.pick([5, 6, 8, 9, 10, 12, 15, 18, 20]);
  return { q: `Each exterior angle of a regular polygon is ${360 / k}°. How many sides has it?`, a: k, w: [k + 2, k - 1, k * 2, k + 1], e: `The exterior angles add up to 360°: 360 ÷ ${360 / k} = ${k}.` };
});
add('mathematics.ss1.trigonometry-of-right-angled-triangles', 2, (r) => {
  const h = r.int(3, 20) * 2;
  return { q: `A ladder ${h} m long leans on a wall and makes 30° with the ground. How high up the wall does it reach? ($\\sin 30° = 0.5$)`, u: ' m', a: h / 2, w: [h, h * 2, h / 2 + 2, h / 4], e: `Height = hypotenuse × sin 30° = ${h} × 0.5 = ${h / 2} m.` };
});
add('mathematics.ss1.frequency-distributions', 2, (r) => {
  const f = [r.int(1, 4), r.int(2, 5), r.int(1, 4)], x = [1, 2, 3];
  const sf = f.reduce((a, b) => a + b, 0), sfx = f.reduce((s, v, i) => s + v * (x[i] ?? 0), 0);
  return { q: `The scores 1, 2 and 3 occur ${f[0]}, ${f[1]} and ${f[2]} times. Find the mean score, correct to 2 decimal places.`, a: (sfx / sf).toFixed(2), w: ['2.00', (sfx / 3).toFixed(2), (sf / 3).toFixed(2), (sfx / sf + 0.25).toFixed(2), (sfx / sf - 0.31).toFixed(2)], e: `Multiply each score by its frequency and add: ${sfx}. Divide by the total frequency: ${sfx} ÷ ${sf} = ${(sfx / sf).toFixed(2)}.` };
});
add('mathematics.ss1.mensuration', 2, (r) => {
  const rad = r.pick([7, 14, 21]), angle = r.pick([90, 60, 120, 180]);
  const arc = round((angle / 360) * 2 * (22 / 7) * rad);
  return { q: `Find the length of an arc that subtends ${angle}° at the centre of a circle of radius ${rad} cm. (Take $\\pi = \\frac{22}{7}$.)`, u: ' cm', a: arc, w: [round(arc / 2), round((angle / 360) * (22 / 7) * rad * rad), round(2 * (22 / 7) * rad), arc + rad], e: `Arc = $\\frac{\\theta}{360} \\times 2\\pi r$ = $\\frac{${angle}}{360}$ × 2 × $\\frac{22}{7}$ × ${rad} = ${n(arc)} cm.` };
});
add('mathematics.ss1.sets-and-venn-diagrams', 2, (r) => {
  const both = r.int(3, 10), a = both + r.int(3, 12), b = both + r.int(3, 12), none = r.int(1, 6);
  return { q: `Of ${a + b - both + none} students, ${a} like rice, ${b} like yam and ${both} like both. How many like neither?`, a: none, w: [none + both, both, none + 2, none + 5], e: `Those who like at least one: ${a} + ${b} - ${both} = ${a + b - both}. The rest: ${a + b - both + none} - ${a + b - both} = ${none}.` };
});

add('mathematics.ss2.arithmetic-and-geometric-progressions', 2, (r) => {
  const a = r.int(2, 9), d = r.int(2, 6), k = r.pick([10, 12, 15, 20]);
  const s = (k * (2 * a + (k - 1) * d)) / 2;
  return { q: `Find the sum of the first ${k} terms of the A.P. ${a}, ${a + d}, ${a + 2 * d}, …`, a: s, w: [a + (k - 1) * d, s * 2, s + d, s - a], e: `$S = \\frac{n}{2}(2a + (n - 1)d)$ = $\\frac{${k}}{2}$ × (${2 * a} + ${(k - 1) * d}) = ${n(s)}.` };
});
add('mathematics.ss2.arithmetic-and-geometric-progressions', 2, (r) => {
  const a = r.int(1, 5), q = r.int(2, 3), k = r.int(4, 6);
  return { q: `Find term number ${k} of the G.P. ${a}, ${a * q}, ${a * q * q}, …`, a: a * q ** (k - 1), w: [a * q ** k, a * q * (k - 1), a + (k - 1) * q, a * q ** (k - 2)], e: `Term = $ar^{n - 1}$ = ${a} × $${q}^{${k - 1}}$ = ${a * q ** (k - 1)}.` };
});
add('mathematics.ss2.permutation-and-combination', 2, (r) => {
  const a = r.int(5, 9), b = r.int(2, 3);
  return { q: `In how many ways can ${b} students be chosen from ${a}?`, a: choose(a, b), w: [choose(a, b) * fact(b), a * b, a + b, a ** b], e: `Order does not matter, so use a combination: $\\frac{${a}!}{${b}!\\,${a - b}!}$ = ${choose(a, b)}.` };
});
add('mathematics.ss2.permutation-and-combination', 2, (r) => {
  const a = r.int(4, 8), b = r.int(2, 3), p = fact(a) / fact(a - b);
  return { q: `In how many ways can ${b} prizes (all different) be shared among ${a} students if no one gets more than one?`, a: p, w: [choose(a, b), a * b, a ** b, fact(b)], e: `Order matters because the prizes are different: ${Array.from({ length: b }, (_, i) => a - i).join(' × ')} = ${p}.` };
});
add('mathematics.ss2.coordinate-geometry-of-straight-lines', 2, (r) => {
  const x = r.int(0, 5), y = r.int(0, 5), dx = r.int(1, 5), m = r.int(-4, 4) || 2;
  return { q: `Find the gradient of the line through (${x}, ${y}) and (${x + dx}, ${y + m * dx}).`, a: m, w: [frac(1, m), -m, m * dx === m ? m + 2 : m * dx, m + 1], e: `Gradient = change in y ÷ change in x = ${m * dx} ÷ ${dx} = ${m}.` };
});
add('mathematics.ss2.coordinate-geometry-of-straight-lines', 2, (r) => {
  const [a, b, c] = r.pick([[3, 4, 5], [6, 8, 10], [5, 12, 13], [8, 15, 17]] as const), x = r.int(-3, 4), y = r.int(-3, 4);
  return { q: `Find the distance between (${x}, ${y}) and (${x + a}, ${y + b}).`, a: c, w: [a + b, b - a, c + 1, c * c], e: `Distance = $\\sqrt{${a}^{2} + ${b}^{2}}$ = $\\sqrt{${c * c}}$ = ${c}.` };
});
add('mathematics.ss2.circle-theorems', 1, (r) => {
  const a = r.int(25, 85);
  return { q: `An angle at the circumference of a circle is ${a}°. What is the angle at the centre standing on the same arc?`, u: '°', a: 2 * a, w: [a, 180 - a, a / 2, 360 - 2 * a], e: `The angle at the centre is twice the angle at the circumference: 2 × ${a}° = ${2 * a}°.` };
});
add('mathematics.ss2.circle-theorems', 1, (r) => {
  const a = r.int(50, 130) + 0;
  return { q: `One angle of a cyclic quadrilateral is ${a}°. Find the opposite angle.`, u: '°', a: 180 - a, w: [a === 90 ? 95 : a, 360 - a, 200 - a], e: `Opposite angles of a cyclic quadrilateral add up to 180°: 180° - ${a}° = ${180 - a}°.` };
});
add('mathematics.ss2.sine-and-cosine-rules', 3, (r) => {
  const [a, b, c] = r.pick([[3, 8, 7], [5, 8, 7], [7, 15, 13], [8, 15, 13], [5, 21, 19], [16, 21, 19]] as const), k = r.int(1, 3);
  return { q: `Two sides of a triangle are ${a * k} cm and ${b * k} cm, and the angle between them is 60°. Find the third side.`, u: ' cm', a: c * k, w: [(a + b) * k, (b - a) * k, c * k + 2, c * k - 1], e: `$c^{2} = a^{2} + b^{2} - 2ab\\cos 60°$ = ${(a * k) ** 2} + ${(b * k) ** 2} - ${a * b * k * k} = ${(c * k) ** 2}, so c = ${c * k} cm.` };
});
add('mathematics.ss2.bearings-and-distances', 1, (r) => {
  const a = r.int(20, 170);
  return { q: `The bearing of B from A is ${String(a).padStart(3, '0')}°. What is the bearing of A from B?`, u: '°', a: 180 + a, w: [180 - a, 360 - a, a + 90], e: `For a bearing under 180°, add 180° to turn round: ${a}° + 180° = ${a + 180}°.` };
});
add('mathematics.ss2.matrices-and-determinants', 2, (r) => {
  const [a, b, c, d] = [r.int(1, 7), r.int(1, 6), r.int(1, 6), r.int(1, 7)];
  return { q: `Find the determinant of $\\begin{pmatrix}${a}&${b}\\\\${c}&${d}\\end{pmatrix}$.`, a: a * d - b * c, w: [a * d + b * c, b * c - a * d === a * d - b * c ? 1 : b * c - a * d, a * d, a + d], e: `Determinant = ad - bc = ${a} × ${d} - ${b} × ${c} = ${a * d - b * c}.` };
});
add('mathematics.ss2.vectors', 2, (r) => {
  const [a, b, c] = r.pick([[3, 4, 5], [6, 8, 10], [5, 12, 13], [8, 15, 17], [9, 12, 15]] as const);
  return { q: `Find the magnitude of the vector ${a}i + ${b}j.`, a: c, w: [a + b, a * b, c + 1, c * c], e: `$\\sqrt{${a}^{2} + ${b}^{2}}$ = $\\sqrt{${c * c}}$ = ${c}.` };
});
add('mathematics.ss2.mean-variance-and-standard-deviation', 3, (r) => {
  const m = r.int(5, 15), k = r.int(1, 4), list = [m - 2 * k, m - k, m, m + k, m + 2 * k];
  return { q: `Find the variance of ${list.join(', ')}.`, a: 2 * k * k, w: [m, 10 * k * k, k, 2 * k * k + 1], e: `The mean is ${m}. The squared differences add up to ${10 * k * k}. Divide by 5: ${2 * k * k}.` };
});
add('mathematics.ss2.compound-probability', 3, (r) => {
  const a = r.int(2, 5), b = r.int(2, 5), t = a + b;
  return { q: `A bag has ${a} red and ${b} blue balls. Two are picked one after the other without putting the first back. What is the probability that both are red?`, a: frac(a * (a - 1), t * (t - 1)), w: [frac(a * a, t * t), frac(2 * a, t), frac(b * (b - 1), t * (t - 1)), frac(a, t), frac(1, t)], e: `First red: ${frac(a, t)}. Then ${a - 1} red are left out of ${t - 1}: ${frac(a - 1, t - 1)}. Multiply: ${frac(a * (a - 1), t * (t - 1))}.` };
});
add('mathematics.ss2.binomial-expansion', 2, (r) => {
  const p = r.int(4, 7), k = 2;
  return { q: `What is the coefficient of $x^{${k}}$ in the expansion of $(1 + x)^{${p}}$?`, a: choose(p, k), w: [p, choose(p, k + 1) === choose(p, k) ? choose(p, k) + 5 : choose(p, k + 1), p * k, p * p], e: `It is the number of ways to choose ${k} from ${p}: ${p} × ${p - 1} ÷ 2 = ${choose(p, k)}.` };
});

add('mathematics.ss3.differentiation', 1, (r) => {
  const a = r.int(2, 9), p = r.int(2, 6);
  return { q: `Differentiate $${a}x^{${p}}$.`, a: `$${a * p}x^{${p - 1}}$`.replace('^{1}', ''), w: [`$${a * p}x^{${p}}$`, `$${a}x^{${p - 1}}$`.replace('^{1}', ''), `$${a + p}x^{${p - 1}}$`.replace('^{1}', ''), `$${a * p}x^{${p + 1}}$`], e: `Multiply by the power, then take one from the power: ${a} × ${p} = ${a * p}, and the new power is ${p - 1}.` };
});
add('mathematics.ss3.differentiation', 2, (r) => {
  const a = r.int(1, 5), b = r.int(2, 9), x = r.int(1, 5);
  return { q: `Find the gradient of $y = ${times(a, 'x^{2}')} + ${b}x$ at $x = ${x}$.`, a: 2 * a * x + b, w: [a * x * x + b * x, 2 * a * x, 2 * a + b, 2 * a * x + b + 1], e: `$\\frac{dy}{dx} = ${2 * a}x + ${b}$. At $x = ${x}$ that is ${2 * a * x} + ${b} = ${2 * a * x + b}.` };
});
add('mathematics.ss3.integration', 2, (r) => {
  const a = r.int(1, 5), b = r.int(2, 4);
  return { q: `Find the definite integral of $${2 * a}x$ from $0$ to $${b}$.`, a: a * b * b, w: [2 * a * b, 2 * a * b * b, a * b, a * b * b + 1], e: `The integral of $${2 * a}x$ is $${times(a, 'x^{2}')}$. From 0 to ${b} that is ${a} × ${b * b} = ${a * b * b}.` };
});
add('mathematics.ss3.chain-rule', 2, (r) => {
  const a = r.int(2, 5), b = r.int(1, 7), p = r.int(3, 6);
  return { q: `Differentiate $(${a}x + ${b})^{${p}}$.`, a: `$${a * p}(${a}x + ${b})^{${p - 1}}$`, w: [`$${p}(${a}x + ${b})^{${p - 1}}$`, `$${a * p}(${a}x + ${b})^{${p}}$`, `$${a}(${a}x + ${b})^{${p - 1}}$`], e: `Differentiate the outside: $${p}(${a}x + ${b})^{${p - 1}}$. Multiply by the derivative of the inside, ${a}.` };
});
add('mathematics.ss3.maxima-and-minima', 3, (r) => {
  const h = r.int(1, 8), k = r.int(1, 20);
  return { q: `At what value of $x$ does $y = x^{2} - ${2 * h}x + ${k}$ have its minimum?`, a: `$x = ${h}$`, w: [`$x = ${2 * h}$`, `$x = ${-h}$`, `$x = ${k === h ? k + 9 : k}$`, `$x = ${h + 1}$`], e: `$\\frac{dy}{dx} = 2x - ${2 * h}$. Set it to 0: $x = ${h}$. The second derivative is 2, which is positive, so it is a minimum.` };
});
add('mathematics.ss3.vectors-in-two-dimensions', 2, (r) => {
  const [a, b, c, d] = [r.int(1, 6), r.int(-5, 5), r.int(1, 6), r.int(-5, 5)];
  return { q: `If a = (${a}, ${b}) and b = (${c}, ${d}), find the scalar product a · b.`, a: a * c + b * d, w: [a * c - b * d === a * c + b * d ? a * c + 3 : a * c - b * d, (a + b) * (c + d), a * d + b * c, a + b + c + d], e: `Multiply matching parts and add: ${a} × ${c} + (${b}) × (${d}) = ${a * c + b * d}.` };
});
add('mathematics.ss3.transformation-geometry', 1, (r) => {
  const x = r.int(1, 9), y = r.int(1, 9);
  return { q: `Point (${x}, ${y}) is reflected in the x-axis. Where is its image?`, a: `(${x}, ${-y})`, w: [`(${-x}, ${y})`, `(${-x}, ${-y})`, `(${y}, ${x})`, `(${-y}, ${x})`], e: `Reflection in the x-axis keeps x and changes the sign of y.` };
});
add('mathematics.ss3.probability-distributions', 3, (r) => {
  const k = r.int(3, 5);
  return { q: `A fair coin is tossed ${k} times. What is the probability of exactly one head?`, a: frac(k, 2 ** k), w: [frac(1, 2 ** k), frac(1, 2), frac(1, k), frac(k + 1, 2 ** k)], e: `There are ${2 ** k} equally likely results, and the single head can come in any of ${k} places: ${frac(k, 2 ** k)}.` };
});
add('mathematics.ss3.revision-with-waec-and-neco-past-questions', 3, (r) => {
  const p = r.int(2, 20) * 5000, rate = r.pick([4, 5, 8, 10]), t = r.int(2, 5);
  return { q: `Find the simple interest on ₦${n(p)} for ${t} years at ${rate}% a year.`, u: '₦', a: (p * rate * t) / 100, w: [(p * rate) / 100, p + (p * rate * t) / 100, (p * rate * t) / 1000, (p * t) / 100], e: `$I = \\frac{PRT}{100}$ = ${n(p)} × ${rate} × ${t} ÷ 100 = ₦${n((p * rate * t) / 100)}.` };
});
add('mathematics.ss3.cumulative-frequency-and-quartiles', 2, (r) => {
  const q1 = r.int(20, 40), q3 = q1 + r.int(4, 20) * 2;
  return { q: `The lower quartile of some marks is ${q1} and the upper quartile is ${q3}. Find the semi-interquartile range.`, a: (q3 - q1) / 2, w: [q3 - q1, (q3 + q1) / 2, q3 + q1, (q3 - q1) / 2 + 1], e: `Half of the difference: (${q3} - ${q1}) ÷ 2 = ${(q3 - q1) / 2}.` };
});

/* ------------------------------------------------------------------ Further Mathematics */

add('furthermaths.ss1.sets-mappings-and-functions', 2, (r) => {
  const a = r.int(2, 5), b = r.int(1, 7), c = r.int(1, 6), x = r.int(1, 5);
  return { q: `If $f(x) = ${a}x + ${b}$ and $g(x) = x + ${c}$, find $f(g(${x}))$.`, a: a * (x + c) + b, w: [a * x + b + c, (a * x + b) * (x + c), a * x + b, a * (x + c)], e: `Work from the inside: $g(${x}) = ${x + c}$. Then $f(${x + c}) = ${a} × ${x + c} + ${b} = ${a * (x + c) + b}$.` };
});
add('furthermaths.ss1.polynomials', 2, (r) => {
  const a = r.int(1, 3), b = r.int(1, 6), c = r.int(1, 9);
  return { q: `Find the remainder when $x^{2} + ${b}x + ${c}$ is divided by $x - ${a}$.`, a: a * a + b * a + c, w: [a * a - b * a + c, c, a * a + b * a, a + b + c === a * a + b * a + c ? c + 20 : a + b + c], e: `By the remainder theorem put $x = ${a}$: ${a * a} + ${b * a} + ${c} = ${a * a + b * a + c}.` };
});
add('furthermaths.ss1.binary-operations', 2, (r) => {
  const a = r.int(2, 7), b = r.int(2, 7), k = r.int(1, 5);
  return { q: `An operation is defined by a * b = a + b + ${k}ab. Find ${a} * ${b}.`, a: a + b + k * a * b, w: [a + b + a * b + k, k * a * b, a + b + k, (a + b) * k], e: `Put the numbers in: ${a} + ${b} + ${k} × ${a} × ${b} = ${a + b + k * a * b}.` };
});
add('furthermaths.ss2.coordinate-geometry-of-the-circle-and-conics', 2, (r) => {
  const a = r.int(1, 7), b = r.int(1, 7), k = r.int(2, 9);
  return { q: `What are the centre and radius of $(x - ${a})^{2} + (y + ${b})^{2} = ${k * k}$?`, a: `Centre (${a}, ${-b}), radius ${k}`, w: [`Centre (${-a}, ${b}), radius ${k}`, `Centre (${a}, ${-b}), radius ${k * k}`, `Centre (${a}, ${b}), radius ${k}`], e: `Compare with $(x - a)^{2} + (y - b)^{2} = r^{2}$: a = ${a}, b = ${-b}, and r = $\\sqrt{${k * k}}$ = ${k}.` };
});
add('furthermaths.ss3.statistics-and-probability-distributions', 2, (r) => {
  const k = r.int(4, 20) * 5, p = r.pick([0.2, 0.4, 0.5, 0.6]);
  return { q: `A binomial distribution has n = ${k} and p = ${p}. Find its mean.`, a: round(k * p), w: [round(k * p * (1 - p)), round(k * (1 - p) === k * p ? k : k * (1 - p)), k + 1, round(k * p) + 3], e: `Mean = np = ${k} × ${p} = ${round(k * p)}.` };
});

/* ------------------------------------------------------------------ Physics */

add('physics.jss2.work-energy-and-power', 1, (r) => {
  const f = r.int(5, 50), d = r.int(2, 12);
  return { q: `A force of ${f} N moves a box ${d} m in its own direction. How much work is done?`, u: ' J', a: f * d, w: [f + d, round(f / d), f * d * 10, f * d + d], e: `Work = force × distance = ${f} × ${d} = ${f * d} J.` };
});
add('physics.jss2.pressure', 1, (r) => {
  const a = r.int(2, 9), p = r.int(5, 40);
  return { q: `A force of ${a * p} N acts on an area of ${a} m². What is the pressure?`, u: ' Pa', a: p, w: [a * a * p, a * p + a, p + a, a], e: `Pressure = force ÷ area = ${a * p} ÷ ${a} = ${p} Pa.` };
});
add('physics.jss3.speed-velocity-and-acceleration', 1, (r) => {
  const s = r.int(4, 30), t = r.int(3, 15);
  return { q: `A cyclist covers ${s * t} m in ${t} s. What is the speed?`, u: ' m/s', a: s, w: [s * t * t, s + t, s * t, s + 2], e: `Speed = distance ÷ time = ${s * t} ÷ ${t} = ${s} m/s.` };
});
add('physics.jss3.current-voltage-and-resistance', 2, (r) => {
  const i = r.int(2, 6), res = r.int(2, 20);
  return { q: `A current of ${i} A flows through a resistor of ${res} Ω. What is the voltage across it?`, u: ' V', a: i * res, w: [round(res / i), i + res, i * i * res], e: `V = IR = ${i} × ${res} = ${i * res} V.` };
});
add('physics.ss1.scalars-and-vectors', 2, (r) => {
  const [a, b, c] = r.pick([[3, 4, 5], [6, 8, 10], [5, 12, 13], [9, 12, 15], [8, 15, 17]] as const);
  return { q: `Forces of ${a} N and ${b} N act at right angles to each other. Find their resultant.`, u: ' N', a: c, w: [a + b, b - a, a * b, c + 1], e: `Use Pythagoras: $\\sqrt{${a * a} + ${b * b}}$ = $\\sqrt{${c * c}}$ = ${c} N.` };
});
add('physics.ss1.equations-of-motion', 2, (r) => {
  const u = r.int(0, 10), a = r.int(1, 6), t = r.int(2, 10);
  return { q: `A car starts at ${u} m/s and accelerates at ${a} m/s² for ${t} s. Find its final velocity.`, u: ' m/s', a: u + a * t, w: [u + a + t, (u + a) * t, a * t === u + a * t ? a * t + 5 : a * t, u * t + a], e: `v = u + at = ${u} + ${a} × ${t} = ${u + a * t} m/s.` };
});
add('physics.ss1.equations-of-motion', 2, (r) => {
  const t = r.int(2, 9);
  return { q: `A stone is dropped from rest and falls freely for ${t} s. How far does it fall? (Take g = 10 m/s².)`, u: ' m', a: 5 * t * t, w: [10 * t, 10 * t * t, 5 * t], e: `$s = \\frac{1}{2}gt^{2}$ = 0.5 × 10 × ${t * t} = ${5 * t * t} m.` };
});
add('physics.ss1.newtons-laws-of-motion', 2, (r) => {
  const m = r.int(2, 20), a = r.int(2, 9);
  return { q: `What force gives a ${m} kg mass an acceleration of ${a} m/s²?`, u: ' N', a: m * a, w: [round(m / a), m + a, m * a * 10], e: `F = ma = ${m} × ${a} = ${m * a} N.` };
});
add('physics.ss1.newtons-laws-of-motion', 3, (r) => {
  const m = r.int(1, 5), v = r.int(1, 3), k = r.int(1, 4);
  return { q: `A ${m} kg trolley moving at ${v * (m + k)} m/s hits and sticks to a ${k * 1} kg trolley at rest. Find their speed together.`, u: ' m/s', a: (m * v * (m + k)) / (m + k), w: [v * (m + k), round((v * (m + k)) / 2) === m * v ? m * v + 3 : round((v * (m + k)) / 2), m * v + 1, m * v + k + 1], e: `Momentum before = ${m} × ${v * (m + k)} = ${m * v * (m + k)}. The joined mass is ${m + k} kg, so the speed is ${m * v * (m + k)} ÷ ${m + k} = ${m * v} m/s.` };
});
add('physics.ss1.equilibrium-of-forces', 2, (r) => {
  const d = r.int(2, 6), k = r.int(2, 4), w = r.int(5, 20);
  return { q: `A ${w * k} N weight hangs ${d * 10} cm from the pivot of a beam. How far from the pivot must a ${w} N weight hang on the other side to balance it?`, u: ' cm', a: d * 10 * k, w: [round((d * 10) / k), d * 10, d * 10 + k, d * 10 * k + 10], e: `The moments must be equal: ${w * k} × ${d * 10} = ${w} × distance, so the distance is ${d * 10 * k} cm.` };
});
add('physics.ss1.work-energy-and-power', 2, (r) => {
  const m = r.int(1, 10) * 2, v = r.int(2, 12);
  return { q: `Find the kinetic energy of a ${m} kg body moving at ${v} m/s.`, u: ' J', a: (m * v * v) / 2, w: [m * v, m * v * v, (m * v) / 2 === (m * v * v) / 2 ? m : (m * v) / 2], e: `$\\frac{1}{2}mv^{2}$ = 0.5 × ${m} × ${v * v} = ${(m * v * v) / 2} J.` };
});
add('physics.ss1.simple-machines', 3, (r) => {
  const vr = r.pick([4, 5, 8, 10]), eff = r.pick([50, 60, 75, 80]), effort = r.int(2, 10) * 10;
  const load = (vr * eff * effort) / 100;
  return { q: `A machine of velocity ratio ${vr} is ${eff}% efficient. What load can an effort of ${effort} N lift?`, u: ' N', a: load, w: [vr * effort, round(effort / vr), (eff * effort) / 100, load + effort], e: `Mechanical advantage = ${eff}% of ${vr} = ${(vr * eff) / 100}. Load = ${(vr * eff) / 100} × ${effort} = ${n(load)} N.` };
});
add('physics.ss1.pressure-and-fluids-at-rest', 2, (r) => {
  const h = r.int(2, 30);
  return { q: `Find the pressure due to water at a depth of ${h} m. (Density of water = 1000 kg/m³, g = 10 m/s².)`, u: ' Pa', a: h * 10000, w: [h * 1000, h * 100000, h * 10], e: `$P = h\\rho g$ = ${h} × 1000 × 10 = ${n(h * 10000)} Pa.` };
});
add('physics.ss1.temperature-and-expansion', 1, (r) => {
  const c = r.int(-20, 120);
  return { q: `Change ${c}°C to kelvin.`, u: ' K', a: c + 273, w: [273 - c === c + 273 ? 100 : 273 - c, c - 273, c + 100, c + 373], e: `Add 273: ${c} + 273 = ${c + 273} K.` };
});
add('physics.ss2.gas-laws', 2, (r) => {
  const v = r.int(4, 20) * 10, k = r.pick([2, 4, 5]);
  return { q: `A gas fills ${v * k} cm³ at a pressure of 100 kPa. What is its volume at ${100 * k} kPa and the same temperature?`, u: ' cm³', a: v, w: [v * k * k, v * k, v * 2 === v * k ? v * 3 : v * 2, v + 100], e: `$P_{1}V_{1} = P_{2}V_{2}$: 100 × ${v * k} = ${100 * k} × V, so V = ${v} cm³.` };
});
add('physics.ss2.specific-heat-capacity-and-latent-heat', 2, (r) => {
  const m = r.int(1, 6), d = r.int(5, 40);
  return { q: `How much heat raises the temperature of ${m} kg of water by ${d}°C? (Specific heat capacity of water = 4200 J/kg K.)`, u: ' J', a: m * 4200 * d, w: [4200 * d === m * 4200 * d ? 4200 : 4200 * d, m * 4200, m * 420 * d], e: `$Q = mc\\Delta\\theta$ = ${m} × 4200 × ${d} = ${n(m * 4200 * d)} J.` };
});
add('physics.ss2.waves-types-and-properties', 1, (r) => {
  const f = r.int(2, 50) * 10, l = r.int(2, 9);
  return { q: `A wave has frequency ${f} Hz and wavelength ${l} m. What is its speed?`, u: ' m/s', a: f * l, w: [round(f / l), f + l, f * l * 2], e: `v = fλ = ${f} × ${l} = ${f * l} m/s.` };
});
add('physics.ss2.sound-waves', 2, (r) => {
  const t = r.int(1, 6);
  return { q: `A boy claps and hears the echo from a cliff ${t} s later. How far away is the cliff? (Speed of sound = 340 m/s.)`, u: ' m', a: 170 * t, w: [340 * t, 680 * t, 170 * t + 170], e: `The sound goes there and back, so the distance is 340 × ${t} ÷ 2 = ${170 * t} m.` };
});
add('physics.ss2.reflection-at-mirrors', 3, (r) => {
  const [f, u, v] = r.pick([[10, 15, 30], [10, 30, 15], [12, 20, 30], [20, 30, 60], [15, 20, 60], [6, 10, 15], [12, 36, 18], [8, 12, 24], [20, 60, 30], [15, 60, 20]] as const);
  return { q: `An object is ${u} cm from a concave mirror of focal length ${f} cm. How far from the mirror is the image?`, u: ' cm', a: v, w: [u + f === v ? v + 5 : u + f, Math.abs(u - f) === v ? v + 8 : Math.abs(u - f), u * 2 === v ? v + 12 : u * 2, f * 2 === v ? v + 3 : f * 2], e: `$\\frac{1}{v} = \\frac{1}{${f}} - \\frac{1}{${u}}$ = ${frac(u - f, u * f)}, so v = ${v} cm.` };
});
add('physics.ss2.refraction-and-lenses', 1, (r) => {
  const f = r.pick([10, 20, 25, 40, 50, 80, 100, 200]);
  return { q: `A converging lens has a focal length of ${f} cm. What is its power?`, u: ' D', a: 100 / f, w: [f / 100 === 100 / f ? 10 : f / 100, f, 100 / f + 1, 200 / f], e: `Change to metres: ${f / 100} m. Power = 1 ÷ ${f / 100} = ${100 / f} dioptres.` };
});
add('physics.ss2.projectile-motion', 2, (r) => {
  const u = r.int(2, 12) * 10;
  return { q: `A ball is kicked at ${u} m/s at 30° to the ground. How long is it in the air? (g = 10 m/s², sin 30° = 0.5)`, u: ' s', a: u / 10, w: [u / 20, u / 5, u / 10 + 1], e: `$T = \\frac{2u\\sin\\theta}{g}$ = 2 × ${u} × 0.5 ÷ 10 = ${u / 10} s.` };
});
add('physics.ss2.circular-motion', 2, (r) => {
  const rad = r.int(2, 10), k = r.int(1, 4), m = r.int(1, 5);
  return { q: `A ${m} kg stone moves in a circle of radius ${rad} m at ${rad * k} m/s. Find the centripetal force.`, u: ' N', a: m * rad * k * k, w: [m * rad * k === m * rad * k * k ? m * rad + 4 : m * rad * k, m * rad * rad * k * k, rad * k * k === m * rad * k * k ? m * rad * k * k + 5 : rad * k * k, m + rad * k], e: `$F = \\frac{mv^{2}}{r}$ = ${m} × ${(rad * k) ** 2} ÷ ${rad} = ${m * rad * k * k} N.` };
});
add('physics.ss2.electrostatics', 1, (r) => {
  const q = r.int(2, 30), v = r.int(2, 12);
  return { q: `A ${q} μF capacitor is connected to ${v} V. How much charge does it hold?`, u: ' μC', a: q * v, w: [round(q / v), q + v, q * v * 2], e: `Q = CV = ${q} × ${v} = ${q * v} μC.` };
});
add('physics.ss3.current-electricity-and-ohms-law', 2, (r) => {
  const [a, b, c] = r.pick([[3, 6, 2], [4, 12, 3], [6, 12, 4], [10, 15, 6], [20, 30, 12], [5, 20, 4], [8, 24, 6], [12, 36, 9], [9, 18, 6], [10, 40, 8]] as const);
  return { q: `Resistors of ${a} Ω and ${b} Ω are joined in parallel. Find the total resistance.`, u: ' Ω', a: c, w: [a + b, (a + b) / 2, a * b, b - a === c ? c + 7 : b - a], e: `$R = \\frac{${a} \\times ${b}}{${a} + ${b}}$ = ${a * b} ÷ ${a + b} = ${c} Ω.` };
});
add('physics.ss3.electrical-energy-and-power', 2, (r) => {
  const p = r.pick([500, 1000, 1500, 2000]), h = r.int(2, 10), c = r.pick([50, 60, 80, 100]);
  return { q: `A ${p} W heater runs for ${h} hours. What does it cost at ₦${c} for each kWh?`, u: '₦', a: (p / 1000) * h * c, w: [(p / 1000) * c, p * h, h * c === (p / 1000) * h * c ? h * c * 3 : h * c, (p / 1000) * h], e: `Energy = ${p / 1000} kW × ${h} h = ${(p / 1000) * h} kWh. Cost = ${(p / 1000) * h} × ₦${c} = ₦${n((p / 1000) * h * c)}.` };
});
add('physics.ss3.electromagnetic-induction', 2, (r) => {
  const k = r.pick([2, 4, 5, 10]), np = r.int(2, 12) * 100, vp = 240;
  return { q: `A transformer has ${np * k} turns on the primary and ${np} on the secondary. The primary voltage is ${vp} V. Find the secondary voltage.`, u: ' V', a: vp / k, w: [vp * k, vp, vp - k, vp / k + k], e: `$\\frac{V_{s}}{V_{p}} = \\frac{N_{s}}{N_{p}}$, so $V_{s}$ = ${vp} × ${np} ÷ ${np * k} = ${vp / k} V.` };
});
add('physics.ss3.radioactivity-and-half-life', 2, (r) => {
  const h = r.int(2, 12), k = r.int(2, 4), m = 2 ** k * r.int(2, 10);
  return { q: `A radioactive sample of ${m} g has a half-life of ${h} days. How much is left after ${h * k} days?`, u: ' g', a: m / 2 ** k, w: [m / 2 === m / 2 ** k ? m : m / 2, m / k === m / 2 ** k ? 1 : round(m / k), m - m / 2 ** k, m / 2 ** k + 1], e: `${h * k} days is ${k} half-lives. Halve ${m} g ${k} times: ${m / 2 ** k} g.` };
});
add('physics.ss3.elasticity-and-hookes-law', 2, (r) => {
  const k = r.int(2, 20), e1 = r.int(2, 6), e2 = e1 + r.int(1, 6);
  return { q: `A force of ${k * e1} N stretches a spring by ${e1} cm. What force stretches it by ${e2} cm, within the elastic limit?`, u: ' N', a: k * e2, w: [k * e1 + (e2 - e1) === k * e2 ? k * e2 + 5 : k * e1 + (e2 - e1), k + e2, k * e1 * e2 === k * e2 ? 1 : k * e1 * e2, k * e2 + k], e: `The spring constant is ${k * e1} ÷ ${e1} = ${k} N/cm. Force = ${k} × ${e2} = ${k * e2} N.` };
});

/* ------------------------------------------------------------------ Chemistry */

const ELEMENTS = [['carbon', 6, 12], ['nitrogen', 7, 14], ['oxygen', 8, 16], ['fluorine', 9, 19], ['sodium', 11, 23], ['aluminium', 13, 27], ['phosphorus', 15, 31], ['chlorine', 17, 35], ['argon', 18, 40], ['potassium', 19, 39]] as const;
const neutrons: Make = (r) => {
  const [name, z, a] = r.pick(ELEMENTS);
  return { q: `An atom of ${name} has atomic number ${z} and mass number ${a}. How many neutrons does it have?`, a: a - z, w: [z === a - z ? z + 3 : z, a, a + z, a - z + 2], e: `Neutrons = mass number - atomic number = ${a} - ${z} = ${a - z}.` };
};
add('chemistry.jss3.atomic-structure', 2, neutrons);
add('chemistry.ss1.atomic-structure', 1, neutrons);
const MASSES = [['H_{2}O', 18, '2 × 1 + 16'], ['CO_{2}', 44, '12 + 2 × 16'], ['NaOH', 40, '23 + 16 + 1'], ['CaCO_{3}', 100, '40 + 12 + 3 × 16'], ['H_{2}SO_{4}', 98, '2 × 1 + 32 + 4 × 16'], ['NaCl', 58.5, '23 + 35.5'], ['NH_{3}', 17, '14 + 3 × 1'], ['CuSO_{4}', 160, '64 + 32 + 4 × 16'], ['HNO_{3}', 63, '1 + 14 + 3 × 16'], ['MgO', 40, '24 + 16']] as const;
add('chemistry.ss2.the-mole-and-stoichiometry', 1, (r) => {
  const [f, m, how] = r.pick(MASSES);
  return { q: `Find the molar mass of $${f}$. (H = 1, C = 12, N = 14, O = 16, Na = 23, Mg = 24, S = 32, Cl = 35.5, Ca = 40, Cu = 64)`, u: ' g/mol', a: m, w: [m + 16, m - 1, m * 2, m + 1], e: `Add the masses of all the atoms: ${how} = ${m} g/mol.` };
});
add('chemistry.ss2.the-mole-and-stoichiometry', 2, (r) => {
  const [f, m] = r.pick(MASSES), k = r.pick([0.5, 2, 3, 0.25, 0.1]);
  return { q: `How many moles are in ${round(m * k, 3)} g of $${f}$? (Molar mass = ${m} g/mol)`, u: ' mol', a: k, w: [round(1 / k) === k ? 5 : round(1 / k), round(m * k * m), k + 1, k * 2], e: `Moles = mass ÷ molar mass = ${round(m * k, 3)} ÷ ${m} = ${k} mol.` };
});
add('chemistry.ss2.the-mole-and-stoichiometry', 2, (r) => {
  const k = r.pick([0.5, 2, 3, 4, 0.25, 5]);
  return { q: `What volume does ${k} mol of a gas fill at s.t.p.? (Molar volume = 22.4 dm³)`, u: ' dm³', a: round(22.4 * k), w: [round(22.4 / k) === round(22.4 * k) ? 1 : round(22.4 / k), round(22.4 + k), round(24 * k)], e: `Volume = moles × 22.4 = ${k} × 22.4 = ${round(22.4 * k)} dm³.` };
});
add('chemistry.ss2.gas-laws', 2, (r) => {
  const v = r.int(2, 12) * 30, t = r.pick([400, 500, 600, 450]);
  return { q: `A gas fills ${v} cm³ at 300 K. What volume does it fill at ${t} K and the same pressure?`, u: ' cm³', a: round((v * t) / 300), w: [round((v * 300) / t), v + t - 300, v * 2 === round((v * t) / 300) ? v * 3 : v * 2, v], e: `At constant pressure volume grows with kelvin temperature: ${v} × ${t} ÷ 300 = ${round((v * t) / 300)} cm³.` };
});
add('chemistry.ss2.electrolysis', 2, (r) => {
  const i = r.int(2, 10), t = r.int(2, 30);
  return { q: `A current of ${i} A flows for ${t} minutes. What quantity of electricity passes?`, u: ' C', a: i * t * 60, w: [i * t, round((i * 60) / t), t * 60 === i * t * 60 ? 1 : t * 60, i * t * 3600], e: `Q = It with time in seconds: ${i} × ${t * 60} = ${n(i * t * 60)} C.` };
});
add('chemistry.ss3.volumetric-analysis', 3, (r) => {
  const v = r.pick([20, 25, 12.5, 10, 24]), c = r.pick([0.1, 0.2]);
  return { q: `${v} cm³ of ${c} mol/dm³ HCl neutralises 25 cm³ of NaOH. Find the concentration of the NaOH.`, u: ' mol/dm³', a: round((v * c) / 25, 3), w: [round((25 * c) / v, 3) === round((v * c) / 25, 3) ? 0.5 : round((25 * c) / v, 3), round((v * c) / 50, 3), round(v * c, 3), round((v * c) / 25 + 0.03, 3)], e: `They react one to one, so $C_{A}V_{A} = C_{B}V_{B}$: ${c} × ${v} ÷ 25 = ${round((v * c) / 25, 3)} mol/dm³.` };
});
add('chemistry.ss3.alkanes-alkenes-and-alkynes', 1, (r) => {
  const k = r.int(2, 9), [name, h] = r.pick([['alkane', 2 * k + 2], ['alkene', 2 * k]] as const);
  const f = (x: number): string => `$C_{${k}}H_{${x}}$`;
  return { q: `What is the molecular formula of the ${name} with ${k} carbon atoms?`, a: f(h), w: [f(2 * k + 2), f(2 * k), f(2 * k + 1), f(2 * k + 4)], e: `${name === 'alkane' ? 'Alkanes follow $C_{n}H_{2n+2}$' : 'Alkenes follow $C_{n}H_{2n}$'}. With n = ${k} that is ${f(h)}.` };
});

/* ------------------------------------------------------------------ Economics, Accounting, Commerce, Geography, Biology, Computer */

add('economics.ss2.elasticity', 3, (r) => {
  const p = r.pick([5, 10, 20]), k = r.pick([0.5, 2, 3, 4, 1.5, 0.4]);
  return { q: `The price of a good falls by ${p}% and the quantity demanded rises by ${round(p * k)}%. What is its price elasticity of demand (ignoring the sign)?`, a: k, w: [round(1 / k) === k ? 9 : round(1 / k), round(p * k + p), round(p * k), k + 1], e: `Elasticity = % change in quantity ÷ % change in price = ${round(p * k)} ÷ ${p} = ${k}. That is ${k > 1 ? 'elastic' : 'inelastic'} demand.` };
});
add('economics.ss2.cost-and-revenue', 2, (r) => {
  const q = r.int(5, 30), f = r.int(2, 9) * q * 10, v = r.int(5, 40);
  return { q: `A firm has a fixed cost of ₦${n(f)} and a variable cost of ₦${v} for each unit. What is its average cost when it makes ${q} units?`, u: '₦', a: f / q + v, w: [f / q, v, f + v * q, f / q + v + 10], e: `Total cost = ${n(f)} + ${v} × ${q} = ₦${n(f + v * q)}. Divide by ${q}: ₦${n(f / q + v)}.` };
});
add('economics.ss2.national-income', 1, (r) => {
  const pop = r.int(2, 20), pc = r.int(3, 30) * 100;
  return { q: `A country's national income is ₦${n(pop * pc)} million and its population is ${pop} million. What is its income per head?`, u: '₦', a: pc, w: [pop * pc, pc + pop, pc * 10, pc / 2], e: `Divide income by population: ${n(pop * pc)} ÷ ${pop} = ₦${n(pc)}.` };
});
add('accounting.ss1.the-accounting-equation', 1, (r) => {
  const a = r.int(20, 90) * 1000, l = r.int(2, 18) * 1000;
  return { q: `A business has assets of ₦${n(a)} and liabilities of ₦${n(l)}. What is its capital?`, u: '₦', a: a - l, w: [a + l, a, l], e: `Capital = assets - liabilities = ₦${n(a)} - ₦${n(l)} = ₦${n(a - l)}.` };
});
add('accounting.ss2.trading-profit-and-loss-account', 2, (r) => {
  const o = r.int(2, 9) * 1000, p = r.int(20, 60) * 1000, c = r.int(2, 9) * 1000 + 500;
  return { q: `Opening stock is ₦${n(o)}, purchases are ₦${n(p)} and closing stock is ₦${n(c)}. Find the cost of goods sold.`, u: '₦', a: o + p - c, w: [o + p + c, p - o + c, o + p, p - o - c], e: `Opening stock + purchases - closing stock = ${n(o)} + ${n(p)} - ${n(c)} = ₦${n(o + p - c)}.` };
});
add('accounting.ss2.depreciation', 2, (r) => {
  const life = r.pick([4, 5, 8, 10]), year = r.int(2, 20) * 1000, scrap = r.int(1, 9) * 1000, cost = life * year + scrap;
  return { q: `A van costs ₦${n(cost)}, lasts ${life} years and has a scrap value of ₦${n(scrap)}. Find the yearly depreciation by the straight-line method.`, u: '₦', a: year, w: [round(cost / life), round((cost + scrap) / life), year * 2, cost - scrap], e: `(Cost - scrap value) ÷ life = (${n(cost)} - ${n(scrap)}) ÷ ${life} = ₦${n(year)}.` };
});
add('accounting.ss3.interpretation-of-accounts', 2, (r) => {
  const l = r.int(5, 30) * 1000, k = r.pick([1.5, 2, 2.5, 3]);
  return { q: `Current assets are ₦${n(l * k)} and current liabilities are ₦${n(l)}. What is the current ratio?`, a: `${k} : 1`, w: [`1 : ${k}`, `${k + 1} : 1`, `${k + 0.5} : 1`], e: `${n(l * k)} ÷ ${n(l)} = ${k}, so the ratio is ${k} : 1.` };
});
add('commerce.ss2.limited-liability-companies', 2, (r) => {
  const s = r.int(2, 20) * 100, d = r.int(2, 15);
  return { q: `Ngozi owns ${n(s)} shares and the company pays a dividend of ₦${d} a share. How much does she receive?`, u: '₦', a: s * d, w: [round(s / d), s + d, s * d + s], e: `${n(s)} × ₦${d} = ₦${n(s * d)}.` };
});
add('geography.ss1.latitude-longitude-and-time', 2, (r) => {
  const k = r.int(1, 8), east = r.pick([true, false]);
  const hour = (h: number): string => { const x = (h + 24) % 24; return `${((x + 11) % 12) + 1}:00 ${x < 12 ? 'a.m.' : 'p.m.'}`; };
  const t = east ? 12 + k : 12 - k;
  return { q: `It is 12 noon at longitude 0°. What is the local time at longitude ${15 * k}° ${east ? 'East' : 'West'}?`, a: hour(t), w: [hour(east ? 12 - k : 12 + k), hour(t + 1), hour(t - 1), hour(t + 2)], e: `15° makes one hour, so ${15 * k}° makes ${k}. Places to the east are ahead and places to the west are behind. The answer is ${hour(t)}` };
});
add('geography.ss1.map-reading', 1, (r) => {
  const c = r.int(2, 14), s = r.pick([50000, 100000]);
  return { q: `On a map with scale 1 : ${n(s)}, two towns are ${c} cm apart. How far apart are they on the ground?`, u: ' km', a: (c * s) / 100000, w: [(c * s) / 10000, c * 10 === (c * s) / 100000 ? 1 : c * 100, (c * s) / 100000 + 2, (c * s) / 50000], e: `${c} cm stands for ${c} × ${n(s)} = ${n(c * s)} cm. There are 100,000 cm in 1 km, so it is ${n((c * s) / 100000)} km.` };
});
add('biology.ss3.genetics-and-mendels-laws', 2, (r) => {
  const total = r.int(4, 40) * 4;
  return { q: `Two hybrid tall pea plants (Tt) are crossed and give ${total} seedlings. About how many would you expect to be short?`, a: total / 4, w: [(total * 3) / 4, total / 2, total], e: `The ratio of tall to short is 3 : 1, so one quarter are short: ${total} ÷ 4 = ${total / 4}.` };
});
add('computer.ss1.data-representation-and-number-systems', 2, (r) => {
  const v = r.int(17, 120);
  return { q: `Change the binary number ${inBase(v, 2)} to decimal.`, a: v, w: [v + 1, v - 1, v + 8, v * 2], e: `Add the place values (1, 2, 4, 8, 16, 32, 64) wherever there is a 1. They come to ${v}.` };
});
add('computer.ss1.data-representation-and-number-systems', 1, (r) => {
  const b = r.int(2, 20);
  return { q: `How many bits are in ${b} bytes?`, a: b * 8, w: [b * 4, b + 8 === b * 8 ? 1 : b + 8, b * 1024, b * 10], e: `One byte is 8 bits: ${b} × 8 = ${b * 8}.` };
});

/* ------------------------------------------------------------------ building */

const VERSIONS = 10;

function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

const written = (value: number | string, unit: string | undefined): string =>
  typeof value === 'string' ? value : unit === '₦' ? `₦${n(value)}` : `${n(value)}${unit ?? ''}`;

/** The answer first, then three different wrong ones. Invents near misses when a problem's own list has clashes. */
function optionsOf(p: Problem): readonly [string, string, string, string] | null {
  const right = written(p.a, p.u);
  const wrong: string[] = [];
  const plain = (s: string): string => s.replaceAll('$', '');
  const offer = (value: number | string): void => {
    if (typeof value === 'number' && !Number.isFinite(value)) return;
    // 33.3333 beside 24, 120 and 240 is plainly not the answer.
    if (typeof value === 'number' && typeof p.a === 'number' && round(p.a) === round(p.a, 6) && round(value) !== round(value, 6)) return;
    const s = written(value, p.u);
    if (wrong.length < 3 && ![right, ...wrong].some((o) => plain(o) === plain(s))) wrong.push(s);
  };
  p.w.forEach(offer);
  if (typeof p.a === 'number') for (const d of [2, 3, 5, 7]) offer(p.a + d);
  return wrong.length === 3 ? [right, wrong[0] as string, wrong[1] as string, wrong[2] as string] : null;
}

/** Every generated question. The same list every time. */
export function generated(): Generated[] {
  const out: Generated[] = [];
  for (const k of KINDS) {
    const r = new Rng(seedOf(`${k.topicId}/${k.kind}`));
    const seen = new Set<string>();
    for (let tries = 0; seen.size < VERSIONS && tries < VERSIONS * 8; tries++) {
      const p = k.make(r);
      const options = optionsOf(p);
      if (!options || seen.has(p.q)) continue;
      seen.add(p.q);
      out.push({ topicId: k.topicId, kind: k.kind, difficulty: k.difficulty, prompt: p.q, options, explanation: p.e });
    }
  }
  return out;
}
