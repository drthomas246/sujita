import { describe, expect, test } from "vitest";
import type { MathNode, Statement } from "./ast";
import { parseAnswerLatex, parseLatex } from "./latex-parser";
import { rational } from "./rational";

// --------------------
// 補助関数
// --------------------

/**
 * 整数の数ノードを作る。
 *
 * @param value 整数値
 * @param den 分母（省略時は1）
 * @returns 数ノード
 */
function num(value: number, den = 1): MathNode {
  return { kind: "number", value: rational(value, den) };
}

/**
 * 変数ノードを作る。
 *
 * @param name 1文字の変数名
 * @returns 変数ノード
 */
function v(name: string): MathNode {
  return { kind: "variable", name };
}

/**
 * 解析に成功した結果から文を取り出す。失敗していたらテストを失敗させる。
 *
 * @param latex 解析する LaTeX
 * @returns 解析した文
 */
function statementOf(latex: string): Statement {
  const result = parseLatex(latex);
  if (!result.ok) {
    throw new Error(`解析に失敗: ${latex} → ${result.reason} ${result.detail}`);
  }
  return result.statement;
}

/**
 * 解析に成功した結果から式ノードを取り出す。式でなければテストを失敗させる。
 *
 * @param latex 解析する LaTeX
 * @returns 式ノード
 */
function exprOf(latex: string): MathNode {
  const statement = statementOf(latex);
  if (statement.kind !== "expression") {
    throw new Error(`式ではありません: ${latex}`);
  }
  return statement.expr;
}

// --------------------
// MathLive の揺れと基本の木
// --------------------

/**
 * 書き方の揺れがあっても同じ木になることを確認する。
 */
function parsesMathLiveVariantsToSameTreeTest(): void {
  const a = parseLatex("2\\left(x+1\\right)^{2}");
  const b = parseLatex("2(x + 1)^2");
  expect(a.ok).toBe(true);
  expect(a).toEqual(b);
  expect(parseLatex("x^{2}")).toEqual(parseLatex("x^2"));
  expect(parseLatex("3\\cdot x")).toEqual(parseLatex("3\\cdot  x"));
  expect(parseLatex("{3}x")).toEqual(parseLatex("3x"));
  expect(parseLatex("3x\\,+\\;5")).toEqual(parseLatex("3x+5"));
}

/**
 * 全角の記号を半角として読むことを確認する。
 */
function readsFullWidthSymbolsTest(): void {
  expect(parseLatex("3x＋5＝11")).toEqual(parseLatex("3x+5=11"));
  expect(parseLatex("3x－5")).toEqual(parseLatex("3x-5"));
}

/**
 * 方程式と連立方程式を読めることを確認する。
 */
function parsesEquationAndSystemTest(): void {
  expect(parseLatex("3x+5=11")).toMatchObject({
    ok: true,
    statement: { kind: "equation" },
  });
  expect(
    parseLatex("\\begin{cases}x+y=3\\\\x-y=1\\end{cases}"),
  ).toMatchObject({ ok: true, statement: { kind: "system" } });
  const statement = statementOf(
    "\\begin{cases} x+y=3 \\\\ x-y=1 \\\\ \\end{cases}",
  );
  expect(statement.kind === "system" && statement.equations.length).toBe(2);
}

/**
 * 一次方程式の木が期待どおりの形になることを確認する。
 */
function buildsEquationTreeTest(): void {
  expect(statementOf("3x+5=11")).toEqual({
    kind: "equation",
    left: {
      kind: "add",
      terms: [
        { kind: "mul", factors: [num(3), v("x")], explicit: false },
        num(5),
      ],
    },
    right: num(11),
  });
}

/**
 * 減算は neg を足す形、先頭の符号は neg になることを確認する。
 */
function representsSubtractionAndLeadingSignTest(): void {
  expect(exprOf("x-3")).toEqual({
    kind: "add",
    terms: [v("x"), { kind: "neg", operand: num(3) }],
  });
  expect(exprOf("-x^2")).toEqual({
    kind: "neg",
    operand: { kind: "pow", base: v("x"), exponent: 2 },
  });
  expect(exprOf("-3x+2")).toEqual({
    kind: "add",
    terms: [
      {
        kind: "neg",
        operand: { kind: "mul", factors: [num(3), v("x")], explicit: false },
      },
      num(2),
    ],
  });
  expect(exprOf("+3")).toEqual(num(3));
}

/**
 * 2x^2 は mul[2, pow(x,2)]、括弧は paren として残ることを確認する。
 */
function buildsPowerAndParenTreeTest(): void {
  expect(exprOf("2x^2")).toEqual({
    kind: "mul",
    factors: [num(2), { kind: "pow", base: v("x"), exponent: 2 }],
    explicit: false,
  });
  expect(exprOf("(-3)^2")).toEqual({
    kind: "pow",
    base: { kind: "paren", inner: { kind: "neg", operand: num(3) } },
    exponent: 2,
  });
}

/**
 * 掛け算・割り算の記号と暗黙の掛け算を読めることを確認する。
 */
function readsMultiplicationAndDivisionTest(): void {
  expect(parseLatex("(-3)\\times4-6\\div(-2)").ok).toBe(true);
  expect(parseLatex("3x\\cdot2y").ok).toBe(true);
  expect(exprOf("3x\\cdot2y")).toEqual({
    kind: "mul",
    factors: [num(3), v("x"), num(2), v("y")],
    explicit: true,
  });
  expect(exprOf("6\\div3")).toEqual({
    kind: "div",
    left: num(6),
    right: num(3),
    style: "divsign",
  });
  expect(exprOf("xy")).toEqual({
    kind: "mul",
    factors: [v("x"), v("y")],
    explicit: false,
  });
}

/**
 * 乗除は左から順に結合することを確認する。
 */
function associatesMultiplicationAndDivisionLeftToRightTest(): void {
  expect(exprOf("8\\div2\\times3")).toEqual({
    kind: "mul",
    factors: [
      { kind: "div", left: num(8), right: num(2), style: "divsign" },
      num(3),
    ],
    explicit: true,
  });
  expect(exprOf("8\\times2\\div4")).toEqual({
    kind: "div",
    left: { kind: "mul", factors: [num(8), num(2)], explicit: true },
    right: num(4),
    style: "divsign",
  });
  expect(exprOf("8\\div2\\div2")).toEqual({
    kind: "div",
    left: { kind: "div", left: num(8), right: num(2), style: "divsign" },
    right: num(2),
    style: "divsign",
  });
}

/**
 * 小数・分数・平方根の木を確認する。
 */
function readsDecimalFractionAndSqrtTest(): void {
  expect(exprOf("0.25")).toEqual(num(1, 4));
  expect(exprOf("\\frac{1}{2}")).toEqual(num(1, 2));
  expect(exprOf("\\frac{6}{4}")).toEqual(num(3, 2));
  expect(exprOf("\\frac{x+1}{2}")).toEqual({
    kind: "div",
    left: { kind: "add", terms: [v("x"), num(1)] },
    right: num(2),
    style: "frac",
  });
  expect(exprOf("\\frac{-1}{2}")).toMatchObject({ kind: "div", style: "frac" });
  expect(exprOf("\\frac12")).toEqual(num(1, 2));
  expect(exprOf("\\frac34x")).toEqual({
    kind: "mul",
    factors: [num(3, 4), v("x")],
    explicit: false,
  });
  expect(exprOf("\\frac1{23}")).toEqual(num(1, 23));
  expect(exprOf("\\frac x2")).toEqual({
    kind: "div",
    left: v("x"),
    right: num(2),
    style: "frac",
  });
  expect(exprOf("\\sqrt3")).toEqual({ kind: "sqrt", operand: num(3) });
  expect(exprOf("\\sqrt{x+1}")).toEqual({
    kind: "sqrt",
    operand: { kind: "add", terms: [v("x"), num(1)] },
  });
}

// --------------------
// 未対応・不正な入力
// --------------------

/**
 * 対応外のコマンドを未対応として返すことを確認する。
 */
function rejectsUnsupportedCommandsTest(): void {
  expect(parseLatex("\\sin x")).toMatchObject({
    ok: false,
    reason: "unsupported-command",
  });
  expect(parseLatex("\\placeholder{}")).toMatchObject({
    ok: false,
    reason: "unsupported-command",
  });
  expect(parseLatex("x \\ne 3")).toMatchObject({
    ok: false,
    reason: "unsupported-command",
  });
  expect(parseLatex("\\pi")).toMatchObject({
    ok: false,
    reason: "unsupported-command",
  });
  expect(parseLatex("\\begin{aligned}x=1\\end{aligned}")).toMatchObject({
    ok: false,
    reason: "unsupported-command",
  });
  expect(parseLatex("\\{x\\}")).toMatchObject({
    ok: false,
    reason: "unsupported-command",
  });
}

/**
 * 空の入力を empty として返すことを確認する。
 */
function rejectsEmptyInputTest(): void {
  expect(parseLatex("")).toMatchObject({ ok: false, reason: "empty" });
  expect(parseLatex("  \\, ")).toMatchObject({ ok: false, reason: "empty" });
}

/**
 * 読み違えやすい書き方を推測せず構文エラーにすることを確認する。
 */
function rejectsAmbiguousOrMalformedInputTest(): void {
  const inputs = [
    "2 3",
    "x2",
    "2\\frac{1}{2}",
    "x^23",
    "x^{-1}",
    "x^{x}",
    "x^{101}",
    "x^2^3",
    "1=2=3",
    "3+",
    "3x=",
    "(x+1",
    "x+1)",
    "()",
    "\\left(x+1)",
    "(x+1\\right)",
    "6\\div2x",
    "6\\div(2)(3)",
    "x+-3",
    "3\\times-2",
    "1.",
    "A+1",
    "x,y",
    "\\frac{1}{0}",
    "\\frac1",
    "\\frac1.5{2}",
    "\\sqrt",
    "\\sqrt+1",
    "\\sqrt1.5",
    "x\\\\y",
    "\\begin{cases}x+y\\end{cases}",
    "\\begin{cases}x=1\\end{cases}x",
    "\\begin{cases}x=1 y=2\\end{cases}",
    "\\begin{cases}x=1",
  ];
  for (const input of inputs) {
    const result = parseLatex(input);
    expect(result, input).toMatchObject({ ok: false, reason: "syntax" });
  }
}

/**
 * 深すぎる入れ子でも例外にならず構文エラーを返すことを確認する。
 */
function rejectsTooDeepNestingTest(): void {
  const input = `${"(".repeat(5000)}1${")".repeat(5000)}`;
  expect(parseLatex(input)).toMatchObject({ ok: false, reason: "syntax" });
}

// --------------------
// 答えの読み取り
// --------------------

/**
 * 代入の並びを読めることを確認する。
 */
function parsesAnswersTest(): void {
  expect(parseAnswerLatex("x=-2,\\ 3")).toMatchObject({
    ok: true,
    assignments: [{ variable: "x" }],
  });
  expect(parseAnswerLatex("x=-2,\\ 3")).toEqual({
    ok: true,
    assignments: [{ variable: "x", values: [rational(-2), rational(3)] }],
  });
  expect(parseAnswerLatex("x = 4")).toEqual({
    ok: true,
    assignments: [{ variable: "x", values: [rational(4)] }],
  });
  expect(parseAnswerLatex("x=-2,3")).toEqual(parseAnswerLatex("x=-2,\\ 3"));
}

/**
 * 複数の変数の代入と分数の値を読めることを確認する。
 */
function parsesMultipleAssignmentsAndFractionsTest(): void {
  expect(parseAnswerLatex("x = 1,\\ y = -2")).toEqual({
    ok: true,
    assignments: [
      { variable: "x", values: [rational(1)] },
      { variable: "y", values: [rational(-2)] },
    ],
  });
  expect(parseAnswerLatex("x=-\\frac{3}{4}")).toEqual({
    ok: true,
    assignments: [{ variable: "x", values: [rational(-3, 4)] }],
  });
  expect(parseAnswerLatex("x=\\frac{-3}{4},\\ \\frac{1}{2}")).toEqual({
    ok: true,
    assignments: [
      { variable: "x", values: [rational(-3, 4), rational(1, 2)] },
    ],
  });
  expect(parseAnswerLatex("x=0.5")).toEqual({
    ok: true,
    assignments: [{ variable: "x", values: [rational(1, 2)] }],
  });
}

/**
 * 代入でない答えは式として読むことを確認する。
 */
function parsesExpressionAnswersTest(): void {
  expect(parseAnswerLatex("(x+3)(x-5)")).toMatchObject({
    ok: true,
    expression: { kind: "mul" },
  });
  expect(parseAnswerLatex("x^2-2x-15")).toMatchObject({
    ok: true,
    expression: { kind: "add" },
  });
}

/**
 * 答えとして読めない入力を失敗にすることを確認する。
 */
function rejectsInvalidAnswersTest(): void {
  const inputs = [
    "",
    "x=",
    "x=1,",
    "x=1,\\ x=2",
    "x=y+1",
    "x=\\sqrt{2}",
    "x=\\sin 1",
    "3x+5=11",
    "x=1,\\ y",
    "x=\\frac{1}{0}",
    "x=1\\div0",
  ];
  for (const input of inputs) {
    expect(parseAnswerLatex(input), input).toMatchObject({ ok: false });
  }
}

// --------------------
// MathLive の実出力
// --------------------

/**
 * MathLive の数式欄（`math-field`）へ Playwright で実際にキー入力して得た LaTeX。
 *
 * 数式ダイアログを開き、設計書 5.2 の各型の例をキー入力（記号は
 * 「かけ算」「わり算」「平方根」ボタン）して `mathfield.value` を読んだ値。
 * 連立方程式だけは入力手段がないため `insert` で挿入した値を読んでいる。
 */
const MATHLIVE_REAL_OUTPUTS: string[] = [
  // 正負の数の四則
  "\\left(-3\\right)\\times4-6\\div\\left(-2\\right)",
  "\\left(-3\\right)\\cdot4-6",
  "\\left(-8\\right)+\\left(-2\\right)\\cdot3",
  "12-\\left(-4\\right)",
  "3\\times\\left(-2\\right)",
  "6\\div\\left(-2\\right)",
  "-\\left(-3\\right)",
  // 一次式の加減・乗除
  "3\\left(2x-1\\right)-2\\left(x+4\\right)",
  "\\left(6x-4\\right)\\div2",
  "-x+3",
  // 一次方程式
  "3x+5=11",
  "2x-3=5x+6",
  // 連立方程式
  "\\begin{cases}x+y=3\\\\x-y=1\\end{cases}",
  "\\begin{cases}x+y=3\\\\ x-y=1\\end{cases}",
  // 展開
  "\\left(x+3\\right)\\left(x-5\\right)",
  "\\left(2x-1\\right)^2",
  "\\left(x+2\\right)\\left(x-2\\right)",
  "2\\left(x-3\\right)\\left(x+1\\right)",
  // 因数分解
  "x^2-2x-15",
  "x^2-9",
  "3x^2-12x",
  // 二次方程式
  "x^2-x-6=0",
  "\\left(x-2\\right)\\left(x+3\\right)=0",
  // 分数・平方根・小数・暗黙の掛け算
  "\\frac12",
  "\\frac34x+1",
  "x+\\frac12-3",
  "x-\\frac34=1",
  "-\\frac34",
  "\\frac{12}{35}",
  "\\frac{x}{2}",
  "\\frac{2x}{3}",
  "\\frac{\\left(x+1\\right)}{2}",
  "\\frac{\\left(3x-1\\right)}{2}",
  "\\sqrt3",
  "2\\sqrt3",
  "\\sqrt{x+1}+2",
  "0.5x+1.25",
  "2x\\cdot3y",
  "x+y=3",
];

/**
 * MathLive が出すが読み取りを対応外とする実出力と、その失敗理由。
 *
 * 空の分数欄、不等号、波括弧の区切り、複数桁の指数の波括弧なし表記（`x^23` は
 * TeX では `x^2` の後ろに `3` が続く意味）は、推測せず拒否する。
 */
const MATHLIVE_REJECTED_OUTPUTS: Array<[string, string]> = [
  ["\\frac{\\placeholder{}}{\\placeholder{}}", "unsupported-command"],
  ["x\\ne3", "unsupported-command"],
  ["x^{\\left\\lbrace2\\right\\rbrace}", "unsupported-command"],
  ["x^23", "syntax"],
];

/**
 * MathLive の実出力を固定した例が、すべて解析できることを確認する。
 */
function parsesMathLiveRealOutputsTest(): void {
  for (const latex of MATHLIVE_REAL_OUTPUTS) {
    const result = parseLatex(latex);
    expect(result, latex).toMatchObject({ ok: true });
  }
}

/**
 * 実出力が手書きの標準的な書き方と同じ木になることを確認する。
 */
function realOutputsMatchPlainNotationTest(): void {
  expect(parseLatex("\\left(x+3\\right)\\left(x-5\\right)")).toEqual(
    parseLatex("(x+3)(x-5)"),
  );
  expect(
    parseLatex("\\left(-3\\right)\\times4-6\\div\\left(-2\\right)"),
  ).toEqual(parseLatex("(-3)\\times4-6\\div(-2)"));
  expect(parseLatex("\\frac34x+1")).toEqual(parseLatex("\\frac{3}{4}x+1"));
  expect(parseLatex("\\begin{cases}x+y=3\\\\ x-y=1\\end{cases}")).toEqual(
    parseLatex("\\begin{cases}x+y=3\\\\x-y=1\\end{cases}"),
  );
  expect(parseLatex("\\sqrt3")).toEqual(parseLatex("\\sqrt{3}"));
}

/**
 * 対応外の実出力が、推測されず期待どおりの理由で拒否されることを確認する。
 */
function rejectsUnsupportedRealOutputsTest(): void {
  for (const [latex, reason] of MATHLIVE_REJECTED_OUTPUTS) {
    expect(parseLatex(latex), latex).toMatchObject({ ok: false, reason });
  }
}

/**
 * テストを登録する。
 */
function registerTests(): void {
  test("parses MathLive variants to the same tree", parsesMathLiveVariantsToSameTreeTest);
  test("reads full width symbols", readsFullWidthSymbolsTest);
  test("parses equation and system", parsesEquationAndSystemTest);
  test("builds equation tree", buildsEquationTreeTest);
  test("represents subtraction and leading sign", representsSubtractionAndLeadingSignTest);
  test("builds power and paren tree", buildsPowerAndParenTreeTest);
  test("reads \\times, \\div, \\cdot and implicit multiplication", readsMultiplicationAndDivisionTest);
  test("associates multiplication and division left to right", associatesMultiplicationAndDivisionLeftToRightTest);
  test("reads decimal, fraction and sqrt", readsDecimalFractionAndSqrtTest);
  test("rejects unsupported commands", rejectsUnsupportedCommandsTest);
  test("rejects empty input", rejectsEmptyInputTest);
  test("rejects ambiguous or malformed input", rejectsAmbiguousOrMalformedInputTest);
  test("rejects too deep nesting", rejectsTooDeepNestingTest);
  test("parses answers", parsesAnswersTest);
  test("parses multiple assignments and fractions", parsesMultipleAssignmentsAndFractionsTest);
  test("parses expression answers", parsesExpressionAnswersTest);
  test("rejects invalid answers", rejectsInvalidAnswersTest);
}

registerTests();

/**
 * MathLive の実出力のテストを登録する。
 */
function registerRealOutputTests(): void {
  test("parses every fixed real output", parsesMathLiveRealOutputsTest);
  test("real outputs match plain notation", realOutputsMatchPlainNotationTest);
  test("rejects unsupported real outputs", rejectsUnsupportedRealOutputsTest);
}

describe("MathLive の実出力", registerRealOutputTests);
