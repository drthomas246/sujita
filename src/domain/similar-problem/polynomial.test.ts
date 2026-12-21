import { expect, test } from "vitest";
import type { MathNode } from "./ast";
import { parseLatex } from "./latex-parser";
import {
  coefficient,
  degree,
  polyAdd,
  polyEquals,
  polyMul,
  toPolynomial,
  variables,
} from "./polynomial";
import type { Polynomial } from "./polynomial";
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
 * LaTeX を多項式にする。展開できなければテストを失敗させる。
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

// --------------------
// 多項式
// --------------------

/**
 * 積が正しく多項式へ展開されることを確認する。
 */
function expandsToPolynomialTest(): void {
  const p = toPolynomial(exprOf("(x+3)(x-5)"))!;
  expect(polyEquals(p, toPolynomial(exprOf("x^2-2x-15"))!)).toBe(true);
  expect(degree(p)).toBe(2);
}


/**
 * 2変数の展開と、変数のアルファベット順の取得を確認する。
 */
function expandsTwoVariablesAndReportsVariablesSortedTest(): void {
  const p = polyOf("(y+x)^2");
  expect(polyEquals(p, polyOf("x^2+2xy+y^2"))).toBe(true);
  expect(variables(p)).toEqual(["x", "y"]);
  expect(degree(p)).toBe(2);
}


/**
 * 打ち消し合う項が消え、係数0の項を持たないことを確認する。
 */
function cancelsTermsAndDropsZeroCoefficientsTest(): void {
  const p = polyOf("(x+1)(x-1)-x^2+1");
  expect(degree(p)).toBe(0);
  expect(variables(p)).toEqual([]);
  expect(polyEquals(p, polyOf("0"))).toBe(true);
}


/**
 * 0でない定数での割り算が展開できることを確認する。
 */
function dividesByANonZeroConstantTest(): void {
  expect(polyEquals(polyOf("\\frac{x+1}{2}"), polyOf("\\frac{1}{2}x+\\frac{1}{2}"))).toBe(true);
  expect(polyEquals(polyOf("(2x+4)\\div2"), polyOf("x+2"))).toBe(true);
  expect(polyEquals(polyOf("\\frac{x+1}{\\frac{1}{3}}"), polyOf("3x+3"))).toBe(true);
}


/**
 * 変数・0での割り算と平方根では null を返すことを確認する。
 */
function returnsNullForVariableDivisorsZeroDivisorsAndSqrtTest(): void {
  expect(toPolynomial(exprOf("\\frac{1}{x}"))).toBeNull();
  expect(toPolynomial(exprOf("1\\div(x-x)"))).toBeNull();
  expect(toPolynomial(exprOf("\\sqrt{x}"))).toBeNull();
}


/**
 * 展開結果が巨大になる場合に、すばやく null を返すことを確認する。
 */
function returnsNullQuicklyWhenTheResultWouldBlowUpTest(): void {
  const started = Date.now();
  expect(toPolynomial(exprOf("((2^{100})^{100})^{100}"))).toBeNull();
  expect(toPolynomial(exprOf("((x^{100})^{100})^{100}"))).toBeNull();
  expect(toPolynomial(exprOf("(x+y+1)^{100}"))).toBeNull();
  expect(Date.now() - started).toBeLessThan(2000);
}


/**
 * 多項式の和と積が正しく求まることを確認する。
 */
function polyaddAndPolymulWorkOnPolynomialsTest(): void {
  expect(polyEquals(polyAdd(polyOf("x+1"), polyOf("x-1")), polyOf("2x"))).toBe(true);
  expect(polyEquals(polyMul(polyOf("x+1"), polyOf("x-1")), polyOf("x^2-1"))).toBe(true);
}


/**
 * 異なる多項式を等しいと判定しないことを確認する。
 */
function polyequalsDistinguishesDifferentPolynomialsTest(): void {
  expect(polyEquals(polyOf("x+1"), polyOf("x+2"))).toBe(false);
  expect(polyEquals(polyOf("x"), polyOf("y"))).toBe(false);
}


/**
 * 係数の取得が、指定しない変数の指数を0として扱い、無い項は0を返すことを確認する。
 */
function coefficientIgnoresOtherVariablesAndDefaultsToZeroTest(): void {
  const p = polyOf("3x^2y-2x+5");
  expect(toKey(coefficient(p, { x: 2, y: 1 }))).toBe("3");
  expect(toKey(coefficient(p, { x: 1 }))).toBe("-2");
  expect(toKey(coefficient(p, {}))).toBe("5");
  expect(toKey(coefficient(p, { y: 1 }))).toBe("0");
  expect(toKey(coefficient(p, { x: 1, y: 0 }))).toBe("-2");
}


/**
 * 分数の係数が既約な有理数のまま保たれることを確認する。
 */
function polynomialsWithTheSameValueHaveTheSameCoefficientsTest(): void {
  const p = polyOf("\\frac{1}{2}x");
  expect(coefficient(p, { x: 1 })).toEqual(rational(1, 2));
}

test("expands to polynomial", expandsToPolynomialTest);
test("expands two variables and reports variables sorted", expandsTwoVariablesAndReportsVariablesSortedTest);
test("cancels terms and drops zero coefficients", cancelsTermsAndDropsZeroCoefficientsTest);
test("divides by a non-zero constant", dividesByANonZeroConstantTest);
test("returns null for variable divisors, zero divisors and sqrt", returnsNullForVariableDivisorsZeroDivisorsAndSqrtTest);
test("returns null quickly when the result would blow up", returnsNullQuicklyWhenTheResultWouldBlowUpTest);
test("polyAdd and polyMul work on polynomials", polyaddAndPolymulWorkOnPolynomialsTest);
test("polyEquals distinguishes different polynomials", polyequalsDistinguishesDifferentPolynomialsTest);
test("coefficient ignores other variables and defaults to zero", coefficientIgnoresOtherVariablesAndDefaultsToZeroTest);
test("polynomials with the same value have the same coefficients", polynomialsWithTheSameValueHaveTheSameCoefficientsTest);
