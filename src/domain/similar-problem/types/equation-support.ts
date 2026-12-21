import type { MathNode } from "../ast";
import { evaluate } from "../evaluate";
import { sub } from "../rational";
import type { Rational } from "../rational";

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
