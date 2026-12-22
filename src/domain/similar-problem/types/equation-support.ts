import type { MathNode } from "../ast";
import { evaluate } from "../evaluate";
import { add, equals, mul, rational, sub } from "../rational";
import type { Rational } from "../rational";

// --------------------
// 型定義
// --------------------

/** 2次式 `ax^2+bx+c` の係数。a が 0 なら2次未満 */
export type QuadraticFit = { a: Rational; b: Rational; c: Rational };

// --------------------
// 定数
// --------------------

/** 係数が整数の2次式 `ax^2+bx+c` */
export type IntegerQuadratic = { a: number; b: number; c: number };

/** 検算で式を評価する7つの有理数の点。負の数・分数を含む。先頭の3点で係数を求め、残りで確かめる */
export const CHECK_POINTS: readonly Rational[] = [
  rational(0),
  rational(1),
  rational(-1),
  rational(2),
  rational(1, 2),
  rational(-3, 2),
  rational(3),
];

// --------------------
// 式の木の走査
// --------------------

/**
 * 式の木に現れる変数名を集める。
 *
 * @param node 式の木
 * @param names 集め先
 */
export function collectVariables(node: MathNode, names: Set<string>): void {
  switch (node.kind) {
    case "variable":
      names.add(node.name);
      break;
    case "number":
      break;
    case "add":
      for (const term of node.terms) collectVariables(term, names);
      break;
    case "mul":
      for (const factor of node.factors) collectVariables(factor, names);
      break;
    case "div":
      collectVariables(node.left, names);
      collectVariables(node.right, names);
      break;
    case "pow":
      collectVariables(node.base, names);
      break;
    case "neg":
      collectVariables(node.operand, names);
      break;
    case "sqrt":
      collectVariables(node.operand, names);
      break;
    case "paren":
      collectVariables(node.inner, names);
      break;
  }
}

/**
 * 式の木に、表示上の括弧（`paren`）が含まれるか調べる。
 *
 * @param node 式の木
 * @returns 括弧があれば true
 */
export function containsParen(node: MathNode): boolean {
  switch (node.kind) {
    case "paren":
      return true;
    case "number":
    case "variable":
      return false;
    case "add":
      return node.terms.some(containsParen);
    case "mul":
      return node.factors.some(containsParen);
    case "div":
      return containsParen(node.left) || containsParen(node.right);
    case "pow":
      return containsParen(node.base);
    case "neg":
      return containsParen(node.operand);
    case "sqrt":
      return containsParen(node.operand);
  }
}

/**
 * 式の木に書かれた数の絶対値の最大を求める。分数 `a/b` は分子と分母の大きいほうで数える。
 *
 * @param node 式の木
 * @returns 絶対値の最大
 */
export function maxNumber(node: MathNode): number {
  switch (node.kind) {
    case "number": {
      const numerator = node.value.num < 0n ? -node.value.num : node.value.num;
      return Number(numerator > node.value.den ? numerator : node.value.den);
    }
    case "variable":
      return 0;
    case "add":
      return Math.max(0, ...node.terms.map(maxNumber));
    case "mul":
      return Math.max(0, ...node.factors.map(maxNumber));
    case "div":
      return Math.max(maxNumber(node.left), maxNumber(node.right));
    case "pow":
      return maxNumber(node.base);
    case "neg":
      return maxNumber(node.operand);
    case "sqrt":
      return maxNumber(node.operand);
    case "paren":
      return maxNumber(node.inner);
  }
}

// --------------------
// 評価
// --------------------

/**
 * 方程式の `左辺 − 右辺` を、変数に値を代入して評価する。
 *
 * @param left 左辺の式の木
 * @param right 右辺の式の木
 * @param env 変数名から値への対応
 * @returns 左辺 − 右辺。評価できなければ null
 */
export function sideDifference(
  left: MathNode,
  right: MathNode,
  env: Readonly<Record<string, Rational>>,
): Rational | null {
  const l = evaluate(left, env);
  const r = evaluate(right, env);
  return l === null || r === null ? null : sub(l, r);
}

// --------------------
// 2次式へのあてはめ
// --------------------

/**
 * 式の木を、変数に7つの点を代入して評価する。
 *
 * @param node 式の木
 * @param variable 変数名
 * @returns 7点での値。1点でも評価できなければ null
 */
export function valuesOfNode(node: MathNode, variable: string): Rational[] | null {
  const values: Rational[] = [];
  for (const point of CHECK_POINTS) {
    const value = evaluate(node, { [variable]: point });
    if (value === null) return null;
    values.push(value);
  }
  return values;
}

/**
 * 方程式の `左辺 − 右辺` を、変数に7つの点を代入して評価する。
 *
 * @param left 左辺の式の木
 * @param right 右辺の式の木
 * @param variable 変数名
 * @returns 7点での値。1点でも評価できなければ null
 */
export function valuesOfEquation(
  left: MathNode,
  right: MathNode,
  variable: string,
): Rational[] | null {
  const values: Rational[] = [];
  for (const point of CHECK_POINTS) {
    const value = sideDifference(left, right, { [variable]: point });
    if (value === null) return null;
    values.push(value);
  }
  return values;
}

/**
 * 7点での値から、2次以下の多項式の係数を求める。先頭の3点（0・1・-1）で係数を決め、
 * 残りの4点が一致しなければ（3次以上などの）2次以下ではないとして null を返す。
 *
 * @param values CHECK_POINTS の各点での値
 * @returns 係数。2次以下でなければ null
 */
export function fitQuadratic(values: readonly Rational[]): QuadraticFit | null {
  if (values.length !== CHECK_POINTS.length) return null;
  const [atZero, atOne, atMinusOne] = values as [Rational, Rational, Rational];
  const half = rational(1, 2);
  const c = atZero;
  const a = sub(mul(add(atOne, atMinusOne), half), c);
  const b = mul(sub(atOne, atMinusOne), half);
  for (const [index, point] of CHECK_POINTS.entries()) {
    if (index < 3) continue;
    const expected = add(add(mul(a, mul(point, point)), mul(b, point)), c);
    const actual = values[index];
    if (actual === undefined || !equals(expected, actual)) return null;
  }
  return { a, b, c };
}

/**
 * 2つの2次式の係数が一致するか判定する。
 *
 * @param left 係数
 * @param right 係数
 * @returns すべて一致すれば true
 */
export function sameQuadratic(left: QuadraticFit, right: QuadraticFit): boolean {
  return equals(left.a, right.a) && equals(left.b, right.b) && equals(left.c, right.c);
}

/**
 * 係数が整数の2次式の判別式 `b^2-4ac` の符号を求める。
 *
 * @param fit 係数
 * @returns 正なら 1、0 なら 0、負なら -1
 */
export function discriminantSign(fit: QuadraticFit): -1 | 0 | 1 {
  const four = rational(4);
  const value = sub(mul(fit.b, fit.b), mul(four, mul(fit.a, fit.c)));
  if (value.num === 0n) return 0;
  return value.num > 0n ? 1 : -1;
}

/**
 * 整数が平方数なら平方根を返す。
 *
 * @param value 調べる数
 * @returns 非負の平方根。平方数でない・負の数・整数でなければ null
 */
export function exactIntegerSqrt(value: number): number | null {
  if (!Number.isInteger(value) || value < 0) return null;
  const root = Math.round(Math.sqrt(value));
  return root * root === value ? root : null;
}

/**
 * 有理数が整数なら number にして返す（絶対値が小さい数だけを扱う）。
 *
 * @param value 有理数
 * @returns 整数値。整数でなければ null
 */
export function integerOf(value: Rational): number | null {
  return value.den === 1n ? Number(value.num) : null;
}

// --------------------
// 2次式の整形
// --------------------

/**
 * 係数つきの1項を LaTeX にする。符号は前の項との間に付け、係数1は書かない。
 *
 * @param value 係数（0以外）
 * @param monomial 変数部分（定数項は空文字）
 * @param first 先頭の項か
 * @returns 項の LaTeX
 */
function formatTerm(value: number, monomial: string, first: boolean): string {
  const magnitude = Math.abs(value);
  const body = monomial === "" || magnitude !== 1 ? `${magnitude}${monomial}` : monomial;
  if (value < 0) return `-${body}`;
  return first ? body : `+${body}`;
}

/**
 * 2次式 `ax^2+bx+c` を、LaTeX にする。0の項は書かない。
 *
 * @param quadratic 係数（a は0以外）
 * @param variable 変数名
 * @returns 2次式の LaTeX
 */
export function formatQuadratic(quadratic: IntegerQuadratic, variable: string): string {
  let text = formatTerm(quadratic.a, `${variable}^2`, true);
  if (quadratic.b !== 0) text += formatTerm(quadratic.b, variable, false);
  if (quadratic.c !== 0) text += formatTerm(quadratic.c, "", false);
  return text;
}
