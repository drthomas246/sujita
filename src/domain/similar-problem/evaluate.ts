import type { MathNode } from "./ast";
import { add, div, mul, neg, pow, rational } from "./rational";
import type { Rational } from "./rational";

// --------------------
// 定数
// --------------------

/** 途中結果として許す分子・分母の最大ビット数（巨大な値による停止を防ぐ） */
const MAX_BITS = 4096;

// --------------------
// 補助関数
// --------------------

/**
 * 整数のビット長を求める。符号は無視する。
 *
 * @param value 対象の整数
 * @returns 絶対値のビット長（0 は 0）
 */
function bitLength(value: bigint): number {
  const abs = value < 0n ? -value : value;
  if (abs === 0n) {
    return 0;
  }
  return abs.toString(2).length;
}

/**
 * 有理数が大きすぎるか判定する。分子か分母が上限ビット数を超えたら true。
 *
 * @param value 判定する有理数
 * @returns 大きすぎる場合は true
 */
function isTooLarge(value: Rational): boolean {
  return bitLength(value.num) > MAX_BITS || bitLength(value.den) > MAX_BITS;
}

/**
 * 非負整数の整数平方根（切り捨て）をニュートン法で求める。
 *
 * @param n 0以上の整数
 * @returns n の整数平方根（切り捨て）
 */
function integerSqrt(n: bigint): bigint {
  if (n < 2n) {
    return n;
  }
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const next = (x + n / x) >> 1n;
    if (next >= x) {
      return x;
    }
    x = next;
  }
}

/**
 * 非負の有理数が完全平方なら正確な平方根を返す。
 *
 * @param value 平方根を取る有理数
 * @returns 有理数の平方根。負の数や無理数になる場合は null
 */
function exactSqrt(value: Rational): Rational | null {
  if (value.num < 0n) {
    return null;
  }
  const numRoot = integerSqrt(value.num);
  const denRoot = integerSqrt(value.den);
  if (numRoot * numRoot !== value.num || denRoot * denRoot !== value.den) {
    return null;
  }
  return rational(numRoot, denRoot);
}

/**
 * 有理数のべき乗を、巨大化しないことを確かめてから計算する。
 *
 * @param base 底
 * @param exponent 0以上の整数の指数
 * @returns 結果。大きすぎる場合は null
 */
function safePow(base: Rational, exponent: number): Rational | null {
  // 0・1・-1 は何乗しても大きくならないため、指数が巨大でも直接決める
  if (base.num === 0n && base.den === 1n) {
    return rational(exponent === 0 ? 1 : 0);
  }
  if (base.den === 1n && (base.num === 1n || base.num === -1n)) {
    return rational(base.num === -1n && exponent % 2 === 1 ? -1 : 1);
  }
  const bits = Math.max(bitLength(base.num), bitLength(base.den));
  if (bits * exponent > MAX_BITS) {
    return null;
  }
  return pow(base, exponent);
}

/**
 * 子ノードをすべて評価する。1つでも評価できなければ null。
 *
 * @param nodes 評価するノードの並び
 * @param env 変数への代入
 * @returns 評価結果の並び、または null
 */
function evaluateAll(
  nodes: readonly MathNode[],
  env: Readonly<Record<string, Rational>>,
): Rational[] | null {
  const values: Rational[] = [];
  for (const node of nodes) {
    const value = evaluate(node, env);
    if (value === null) {
      return null;
    }
    values.push(value);
  }
  return values;
}

/**
 * 和・積を、途中結果が大きくなりすぎないよう確かめながら畳み込む。
 *
 * @param values 評価済みの値の並び
 * @param unit 単位元（和は 0、積は 1）
 * @param combine 2つの値を結合する関数
 * @returns 結合結果。大きすぎる場合は null
 */
function foldGuarded(
  values: readonly Rational[],
  unit: Rational,
  combine: (a: Rational, b: Rational) => Rational,
): Rational | null {
  let acc = unit;
  for (const value of values) {
    acc = combine(acc, value);
    if (isTooLarge(acc)) {
      return null;
    }
  }
  return acc;
}

// --------------------
// 評価
// --------------------

/**
 * 式の木を有理数で素朴に評価する。検算専用で、多項式の処理には依存しない。
 *
 * 0除算、未定義の変数、有理数にならない平方根、値が大きすぎる場合は例外を投げず null を返す。
 *
 * @param node 評価する式の木
 * @param env 変数名から値への対応
 * @returns 評価結果の有理数。評価できない場合は null
 */
export function evaluate(
  node: MathNode,
  env: Readonly<Record<string, Rational>>,
): Rational | null {
  let result: Rational | null = null;
  switch (node.kind) {
    case "number":
      result = node.value;
      break;
    case "variable":
      result = Object.prototype.hasOwnProperty.call(env, node.name)
        ? (env[node.name] ?? null)
        : null;
      break;
    case "paren":
      result = evaluate(node.inner, env);
      break;
    case "neg": {
      const operand = evaluate(node.operand, env);
      result = operand === null ? null : neg(operand);
      break;
    }
    case "add": {
      const values = evaluateAll(node.terms, env);
      result = values === null ? null : foldGuarded(values, rational(0), add);
      break;
    }
    case "mul": {
      const values = evaluateAll(node.factors, env);
      result = values === null ? null : foldGuarded(values, rational(1), mul);
      break;
    }
    case "div": {
      const left = evaluate(node.left, env);
      const right = evaluate(node.right, env);
      result =
        left === null || right === null || right.num === 0n
          ? null
          : div(left, right);
      break;
    }
    case "pow": {
      const base = evaluate(node.base, env);
      result = base === null ? null : safePow(base, node.exponent);
      break;
    }
    case "sqrt": {
      const operand = evaluate(node.operand, env);
      result = operand === null ? null : exactSqrt(operand);
      break;
    }
  }
  return result === null || isTooLarge(result) ? null : result;
}
