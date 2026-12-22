import { expect, test } from "vitest";
import type { MathNode } from "./ast";
import { evaluate } from "./evaluate";
import {
  formatAnswer,
  formatEquation,
  formatNode,
  formatPolynomial,
  formatRational,
  formatSystem,
} from "./latex-format";
import { parseAnswerLatex, parseLatex } from "./latex-parser";
import { toPolynomial } from "./polynomial";
import type { Polynomial } from "./polynomial";
import { add, equals, mul, pow, rational } from "./rational";
import type { Rational } from "./rational";

// --------------------
// 補助関数
// --------------------

/**
 * 解析に成功した式の木を取り出す。失敗や式以外ならテストを失敗させる。
 *
 * @param latex 解析する LaTeX
 * @returns 式の木
 */
function exprOf(latex: string): MathNode {
  const result = parseLatex(latex);
  if (!result.ok || result.statement.kind !== "expression") {
    throw new Error(`式として解析できません: ${latex}`);
  }
  return result.statement.expr;
}

/**
 * LaTeX を展開した多項式にする。展開できなければテストを失敗させる。
 *
 * @param latex 展開する LaTeX
 * @returns 多項式
 */
function polyOf(latex: string): Polynomial {
  const poly = toPolynomial(exprOf(latex));
  if (poly === null) {
    throw new Error(`多項式にできません: ${latex}`);
  }
  return poly;
}

/**
 * 入力の LaTeX を多項式に直して整形する。
 *
 * @param latex 入力の LaTeX
 * @returns 整形結果
 */
function formatPolyOf(latex: string): string {
  return formatPolynomial(polyOf(latex));
}

/**
 * 多項式を代入して値を求める。
 *
 * @param p 多項式
 * @param env 変数への代入
 * @returns 値
 */
function evalPoly(p: Polynomial, env: Record<string, Rational>): Rational {
  let total = rational(0);
  for (const [key, coeff] of p) {
    let term = coeff;
    for (const match of key.matchAll(/([a-z])\^(\d+)/g)) {
      term = mul(term, pow(env[match[1] ?? ""] ?? rational(0), Number(match[2])));
    }
    total = add(total, term);
  }
  return total;
}

/**
 * シード付きの簡易乱数（線形合同法）を作る。
 *
 * @param seed 初期値
 * @returns 0以上 max 未満の整数を返す関数
 */
function makeRandom(seed: number): (max: number) => number {
  let state = seed >>> 0;
  /**
   * 次の乱数を返す。
   *
   * @param max 上限（含まない）
   * @returns 0以上 max 未満の整数
   */
  function next(max: number): number {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * max);
  }
  return next;
}

/** 検算に使う代入の組 */
const SAMPLE_POINTS: Array<Record<string, Rational>> = [
  { x: rational(2), y: rational(-3) },
  { x: rational(-1, 2), y: rational(5, 3) },
  { x: rational(0), y: rational(1) },
];

// --------------------
// 多項式の整形
// --------------------

test.each([
  ["x^2-2x-15", "x^2-2x-15"],
  ["-x+3", "-x+3"],
  ["1x+0", "x"],
  ["\\frac{2}{3}x-\\frac{1}{2}", "\\frac{2}{3}x-\\frac{1}{2}"],
  ["3+x^2+2x", "x^2+2x+3"],
  ["y+x", "x+y"],
  ["x^2y+xy^2+x^2", "x^2y+xy^2+x^2"],
  ["x-x", "0"],
  ["-\\frac{1}{2}x+1", "-\\frac{1}{2}x+1"],
  ["x^{12}-1", "x^{12}-1"],
])("formats polynomial %s", formatPolynomialCase);

/**
 * 多項式の整形結果を確かめる。
 *
 * @param input 入力の LaTeX
 * @param expected 期待する整形結果
 */
function formatPolynomialCase(input: string, expected: string): void {
  expect(formatPolyOf(input)).toBe(expected);
}

test("respects the variable order", checkVariableOrder);

/**
 * 変数の並び順の指定が効くことを確かめる。
 */
function checkVariableOrder(): void {
  expect(formatPolynomial(polyOf("x+y"), ["y", "x"])).toBe("y+x");
}

test("never emits + -", checkNoPlusMinus);

/**
 * `+ -` が出ないことを確かめる。
 */
function checkNoPlusMinus(): void {
  expect(formatPolyOf("x+(-3)")).toBe("x-3");
  expect(formatNode(exprOf("x+(-3)"))).not.toContain("+-");
}

// --------------------
// 有理数の整形
// --------------------

test("formats rationals", checkFormatRational);

/**
 * 有理数の整形を確かめる。
 */
function checkFormatRational(): void {
  expect(formatRational(rational(3))).toBe("3");
  expect(formatRational(rational(-3))).toBe("-3");
  expect(formatRational(rational(-3), { parenthesizeNegative: true })).toBe("(-3)");
  expect(formatRational(rational(3), { parenthesizeNegative: true })).toBe("3");
  expect(formatRational(rational(1, 2))).toBe("\\frac{1}{2}");
  expect(formatRational(rational(-1, 2))).toBe("-\\frac{1}{2}");
  expect(formatRational(rational(-1, 2), { parenthesizeNegative: true })).toBe("(-\\frac{1}{2})");
}

// --------------------
// 式の木の整形
// --------------------

test("parenthesizes negative operands", checkParenthesizedNegatives);

/**
 * 負の数が括弧に入ることを確かめる。
 */
function checkParenthesizedNegatives(): void {
  expect(formatNode(exprOf("3\\times(-2)"))).toBe("3\\times(-2)");
  expect(formatNode(exprOf("-(-3)"))).toBe("-(-3)");
}

test("parenthesizes negative numbers that lost their parentheses", checkBareNegatives);

/**
 * 括弧を持たない木の負の数にも括弧が付くことを確かめる。
 */
function checkBareNegatives(): void {
  const three: MathNode = { kind: "number", value: rational(3) };
  const minusTwo: MathNode = { kind: "number", value: rational(-2) };
  const product: MathNode = { kind: "mul", factors: [three, minusTwo], explicit: true };
  expect(formatNode(product)).toBe("3\\times(-2)");
  const doubleNegative: MathNode = { kind: "neg", operand: { kind: "neg", operand: three } };
  expect(formatNode(doubleNegative)).toBe("-(-3)");
  const sum: MathNode = { kind: "add", terms: [three, minusTwo] };
  expect(formatNode(sum)).toBe("3-2");
}

test("keeps \\div and explicit multiplication", checkOperators);

/**
 * 割り算と明示の掛け算の記号が保たれることを確かめる。
 */
function checkOperators(): void {
  expect(formatNode(exprOf("6\\div(-2)"))).toBe("6\\div(-2)");
  expect(formatNode(exprOf("6\\div(2x)"))).toBe("6\\div(2x)");
  expect(formatNode(exprOf("2\\times x"))).toBe("2\\times x");
  expect(formatNode(exprOf("2x"))).toBe("2x");
  expect(formatNode(exprOf("\\frac{x+1}{2}"))).toBe("\\frac{x+1}{2}");
}

// --------------------
// 方程式・答え
// --------------------

test("formats equations and systems", checkEquations);

/**
 * 方程式と連立方程式の整形を確かめる。
 */
function checkEquations(): void {
  expect(formatEquation("3x+5", "11")).toBe("3x+5=11");
  const system = formatSystem(["x+y=3", "x-y=1"]);
  expect(system).toBe("\\begin{cases}x+y=3\\\\x-y=1\\end{cases}");
  expect(parseLatex(system).ok).toBe(true);
}

test("formats answers in fixed style", checkAnswers);

/**
 * 答えの固定形式を確かめる。
 */
function checkAnswers(): void {
  expect(formatAnswer([{ variable: "x", values: [rational(3), rational(-2)] }])).toBe("x=-2,\\ 3");
  expect(
    formatAnswer([
      { variable: "x", values: [rational(1)] },
      { variable: "y", values: [rational(-2)] },
    ]),
  ).toBe("x=1,\\ y=-2");
  expect(formatAnswer([{ variable: "x", values: [rational(1, 2), rational(-3, 4)] }])).toBe(
    "x=-\\frac{3}{4},\\ \\frac{1}{2}",
  );
}

test("answers re-parse into the same assignments", checkAnswerRoundTrip);

/**
 * 答えが解析し直しで同じ値に戻ることを確かめる。
 */
function checkAnswerRoundTrip(): void {
  const latex = formatAnswer([
    { variable: "x", values: [rational(1, 2), rational(-3)] },
    { variable: "y", values: [rational(-5, 7)] },
  ]);
  const parsed = parseAnswerLatex(latex);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok || !("assignments" in parsed)) {
    throw new Error(`代入として読めません: ${latex}`);
  }
  expect(parsed.assignments.map(variableOf)).toEqual(["x", "y"]);
  const first = parsed.assignments[0]?.values ?? [];
  expect(equals(first[0] ?? rational(0), rational(-3))).toBe(true);
  expect(equals(first[1] ?? rational(0), rational(1, 2))).toBe(true);
}

/**
 * 代入の変数名を取り出す。
 *
 * @param assignment 代入
 * @returns 変数名
 */
function variableOf(assignment: { variable: string }): string {
  return assignment.variable;
}

// --------------------
// 解析し直し
// --------------------

test("round-trips through the parser", checkRoundTrip);

/**
 * 整形結果が解析できることを確かめる。
 */
function checkRoundTrip(): void {
  const latex = formatPolyOf("(2x-1)^2");
  expect(latex).toBe("4x^2-4x+1");
  expect(parseLatex(latex).ok).toBe(true);
}

// --------------------
// 商の括弧と係数1
// --------------------

test("wraps only divsign quotients in a product", checkQuotientFactor);

/**
 * 積の因数になる商は、`\div` だけ括弧で囲み、`\frac` は囲まないことを確かめる。
 */
function checkQuotientFactor(): void {
  expect(formatNode(exprOf("\\frac{x+1}{2}\\times3"))).toBe("\\frac{x+1}{2}\\times3");
  expect(formatNode(exprOf("2\\times\\frac{1}{x+1}"))).toBe("2\\times\\frac{1}{x+1}");
  expect(formatNode(exprOf("(6\\div2)\\times3"))).toBe("(6\\div2)\\times3");
}

test("drops a leading coefficient 1 and prints -x for -1", checkLeadingOne);

/**
 * 積の先頭の係数1を省き、係数-1は `-x` と書くことを確かめる。
 */
function checkLeadingOne(): void {
  const one: MathNode = { kind: "number", value: rational(1) };
  const minusOne: MathNode = { kind: "number", value: rational(-1) };
  const x: MathNode = { kind: "variable", name: "x" };
  const paren: MathNode = {
    kind: "paren",
    inner: { kind: "add", terms: [x, { kind: "number", value: rational(2) }] },
  };
  expect(formatNode({ kind: "mul", factors: [one, x], explicit: false })).toBe("x");
  expect(formatNode({ kind: "mul", factors: [minusOne, x], explicit: false })).toBe("-x");
  expect(formatNode({ kind: "mul", factors: [one, paren], explicit: false })).toBe("(x+2)");
  expect(formatNode({ kind: "mul", factors: [minusOne, paren], explicit: false })).toBe("-(x+2)");
  expect(
    formatNode({
      kind: "add",
      terms: [{ kind: "number", value: rational(3) }, { kind: "mul", factors: [minusOne, x], explicit: false }],
    }),
  ).toBe("3-x");
  // 数どうしの積の先頭の1は省かない
  expect(formatNode({ kind: "mul", factors: [one, { kind: "number", value: rational(3) }], explicit: true })).toBe(
    "1\\times3",
  );
}

// --------------------
// ランダムな往復検査
// --------------------

/**
 * ランダムな多項式を作る。
 *
 * @param random 乱数
 * @returns 多項式
 */
function randomPolynomial(random: (max: number) => number): Polynomial {
  const terms = 1 + random(4);
  let source = "";
  for (let i = 0; i < terms; i += 1) {
    const sign = random(2) === 0 ? "+" : "-";
    const num = 1 + random(7);
    const den = random(3) === 0 ? 1 + random(4) : 1;
    const coeff = den === 1 ? `${num}` : `\\frac{${num}}{${den}}`;
    const variable = ["", "x", "y", "xy", "x^2", "x^2y", "y^3", "x^{10}"][random(8)] ?? "";
    source += `${sign}${coeff}${variable}`;
  }
  return polyOf(source);
}

/**
 * ランダムな商を作る。`\frac` は分母が 0 の数だと解析器が拒否するため、分母は0でない数か変数にする。
 *
 * @param random 乱数
 * @param depth 残りの深さ
 * @returns 商のノード
 */
function randomQuotient(random: (max: number) => number, depth: number): MathNode {
  if (random(2) === 0) {
    return {
      kind: "div",
      left: randomNode(random, depth - 1),
      right: randomNode(random, depth - 1),
      style: "divsign",
    };
  }
  const denominator: MathNode =
    random(2) === 0
      ? { kind: "number", value: rational(1 + random(4)) }
      : { kind: "variable", name: "x" };
  return { kind: "div", left: randomNode(random, depth - 1), right: denominator, style: "frac" };
}

/**
 * ランダムな式の木を作る。
 *
 * @param random 乱数
 * @param depth 残りの深さ
 * @returns 式の木
 */
function randomNode(random: (max: number) => number, depth: number): MathNode {
  const choice = depth <= 0 ? random(3) : random(11);
  switch (choice) {
    case 0:
      return { kind: "number", value: rational(random(6)) };
    case 1:
      return { kind: "number", value: rational(1 + random(5), 1 + random(4)) };
    case 2:
      return { kind: "variable", name: random(2) === 0 ? "x" : "y" };
    case 3:
      return { kind: "number", value: rational(-(1 + random(5)), 1 + random(2)) };
    case 4:
      return { kind: "neg", operand: randomNode(random, depth - 1) };
    case 5:
      return { kind: "paren", inner: randomNode(random, depth - 1) };
    case 6:
    case 7:
      return {
        kind: "add",
        terms: [randomNode(random, depth - 1), randomNode(random, depth - 1), randomNode(random, depth - 1)].slice(0, 2 + random(2)),
      };
    case 8:
      return {
        kind: "mul",
        factors: [randomNode(random, depth - 1), randomNode(random, depth - 1)].concat(random(2) === 0 ? [] : [randomNode(random, depth - 1)]),
        explicit: random(2) === 0,
      };
    case 9:
      return randomQuotient(random, depth);
    default:
      return { kind: "pow", base: randomNode(random, depth - 1), exponent: random(4) };
  }
}

/**
 * 評価結果が等しいか（両方評価不能も等しいとみなす）を判定する。
 *
 * @param a 一方の結果
 * @param b もう一方の結果
 * @returns 等しい場合は true
 */
function sameValue(a: Rational | null, b: Rational | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return equals(a, b);
}

/**
 * 失敗時に読めるよう、式の木を文字列にする（BigInt は文字列へ変換する）。
 *
 * @param node 式の木
 * @returns JSON 文字列
 */
function describeNode(node: MathNode): string {
  return JSON.stringify(node, stringifyBigInt);
}

/**
 * JSON 化で BigInt を文字列へ変換する。
 *
 * @param _key キー名（未使用）
 * @param value 値
 * @returns 変換後の値
 */
function stringifyBigInt(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

test("formatPolynomial output re-parses to an equal polynomial", checkPolynomialProperty);

/**
 * ランダムな多項式の整形結果が、解析し直しても同じ値になることを確かめる。
 */
function checkPolynomialProperty(): void {
  const random = makeRandom(20261221);
  for (let i = 0; i < 400; i += 1) {
    const poly = randomPolynomial(random);
    const latex = formatPolynomial(poly);
    expect(latex, latex).not.toMatch(/\+-|--|\+\+/);
    const reparsed = parseLatex(latex);
    if (!reparsed.ok || reparsed.statement.kind !== "expression") {
      throw new Error(`解析し直せません: ${latex}`);
    }
    for (const env of SAMPLE_POINTS) {
      const value = evaluate(reparsed.statement.expr, env);
      expect(value === null ? false : equals(value, evalPoly(poly, env)), latex).toBe(true);
    }
  }
}

test("formatNode output re-parses to an equal value", checkNodeProperty);

/**
 * ランダムな式の木の整形結果が、解析し直しても同じ値になることを確かめる。
 */
function checkNodeProperty(): void {
  const random = makeRandom(48);
  let checked = 0;
  for (let i = 0; i < 1000; i += 1) {
    const node = randomNode(random, 4);
    const latex = formatNode(node);
    expect(latex, latex).not.toMatch(/\+-|--|\+\+|\\times-|\\div-/);
    const reparsed = parseLatex(latex);
    if (!reparsed.ok || reparsed.statement.kind !== "expression") {
      throw new Error(`解析し直せません: ${latex} (${JSON.stringify(reparsed)})`);
    }
    for (const env of SAMPLE_POINTS) {
      const original = evaluate(node, env);
      const after = evaluate(reparsed.statement.expr, env);
      expect(sameValue(original, after), `${latex} ← ${describeNode(node)}`).toBe(true);
      checked += original === null ? 0 : 1;
    }
  }
  expect(checked).toBeGreaterThan(500);
}
