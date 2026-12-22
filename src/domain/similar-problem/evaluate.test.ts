import { expect, test } from "vitest";
import type { MathNode } from "./ast";
import { evaluate } from "./evaluate";
import { parseLatex } from "./latex-parser";
import { rational, toKey } from "./rational";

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
 * 式を評価して結果を文字列キーにする。評価できなければ null。
 *
 * @param latex 評価する LaTeX
 * @param env 変数への代入
 * @returns 既約形のキー文字列または null
 */
function keyOf(latex: string, env: Record<string, ReturnType<typeof rational>> = {}): string | null {
  const value = evaluate(exprOf(latex), env);
  return value === null ? null : toKey(value);
}

// --------------------
// 評価
// --------------------

/**
 * 分数を含む式が正確な有理数で評価されることを確認する。
 */
function evaluatesWithExactRationalsTest(): void {
  expect(toKey(evaluate(exprOf("\\frac{1}{3}x+\\frac{1}{6}"), { x: rational(1) })!)).toBe("1/2");
}


/**
 * 演算の優先順位と括弧どおりに評価されることを確認する。
 */
function evaluatesArithmeticWithPrecedenceAndParenthesesTest(): void {
  expect(keyOf("3+4\\times(-2)")).toBe("-5");
  expect(keyOf("(2+3)^2-10\\div4")).toBe("45/2");
  expect(keyOf("-3^2")).toBe("-9");
}


/**
 * 変数を含む分数が評価されることを確認する。
 */
function evaluatesFractionsWithVariablesTest(): void {
  expect(keyOf("\\frac{x+1}{x-1}", { x: rational(3) })).toBe("2");
}


/**
 * 0除算では例外でなく null を返すことを確認する。
 */
function returnsNullOnDivisionByZeroTest(): void {
  expect(evaluate(exprOf("1\\div(x-2)"), { x: rational(2) })).toBeNull();
}


/**
 * 未定義の変数では null を返すことを確認する。
 */
function returnsNullForAnUndefinedVariableTest(): void {
  expect(keyOf("x+1")).toBeNull();
}


/**
 * 完全平方の有理数では正確な平方根を返すことを確認する。
 */
function returnsExactRootsForPerfectSquareRationalsTest(): void {
  expect(keyOf("\\sqrt{16}")).toBe("4");
  expect(keyOf("\\sqrt{\\frac{9}{4}}")).toBe("3/2");
}


/**
 * 無理数や負の数の平方根では null を返すことを確認する。
 */
function returnsNullForIrrationalOrNegativeSqrtTest(): void {
  expect(keyOf("\\sqrt{2}")).toBeNull();
  expect(keyOf("\\sqrt{-4}")).toBeNull();
  expect(keyOf("\\sqrt{\\frac{1}{2}}")).toBeNull();
}


/**
 * 巨大になる入れ子のべき乗で、すばやく null を返すことを確認する。
 */
function returnsNullQuicklyForNestedPowersThatBlowUpTest(): void {
  const started = Date.now();
  expect(keyOf("((2^{100})^{100})^{100}")).toBeNull();
  expect(keyOf("(3^{100})^{100}")).toBeNull();
  expect(Date.now() - started).toBeLessThan(1000);
}


/**
 * 上限内の大きなべき乗は評価できることを確認する。
 */
function stillEvaluatesModeratelyLargePowersTest(): void {
  expect(keyOf("2^{100}")).toBe("1267650600228229401496703205376");
}

test("evaluates with exact rationals", evaluatesWithExactRationalsTest);
test("evaluates arithmetic with precedence and parentheses", evaluatesArithmeticWithPrecedenceAndParenthesesTest);
test("evaluates fractions with variables", evaluatesFractionsWithVariablesTest);
test("returns null on division by zero", returnsNullOnDivisionByZeroTest);
test("returns null for an undefined variable", returnsNullForAnUndefinedVariableTest);
test("returns exact roots for perfect square rationals", returnsExactRootsForPerfectSquareRationalsTest);
test("returns null for irrational or negative sqrt", returnsNullForIrrationalOrNegativeSqrtTest);
test("returns null quickly for nested powers that blow up", returnsNullQuicklyForNestedPowersThatBlowUpTest);
test("still evaluates moderately large powers", stillEvaluatesModeratelyLargePowersTest);
