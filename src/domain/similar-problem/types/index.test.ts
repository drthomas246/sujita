import { expect, test } from "vitest";
import type { ProblemTypeDefinition } from "../problem-type";
import { PROBLEM_TYPES } from "./index";

// --------------------
// 補助関数
// --------------------

/**
 * 型定義の識別子を取り出す。
 *
 * @param definition 型定義
 * @returns 識別子
 */
function byId(definition: ProblemTypeDefinition): string {
  return definition.id;
}

/**
 * 型定義の表示名を取り出す。
 *
 * @param definition 型定義
 * @returns 表示名
 */
function byLabel(definition: ProblemTypeDefinition): string {
  return definition.label;
}

// --------------------
// 登録一覧
// --------------------

test("PROBLEM_TYPES has 7 types in spec order", checkOrder);

/**
 * 7つの型が、設計書 5.2 の表の順に並ぶことを確かめる。
 */
function checkOrder(): void {
  expect(PROBLEM_TYPES.map(byId)).toEqual([
    "integerArithmetic",
    "linearExpression",
    "linearEquation",
    "simultaneousEquations",
    "expansion",
    "factoring",
    "quadraticEquation",
  ]);
}

test("PROBLEM_TYPES has unique ids and labels", checkUnique);

/**
 * 識別子・表示名に重複がなく、表示名が空でないことを確かめる。
 */
function checkUnique(): void {
  expect(new Set(PROBLEM_TYPES.map(byId)).size).toBe(PROBLEM_TYPES.length);
  expect(new Set(PROBLEM_TYPES.map(byLabel)).size).toBe(PROBLEM_TYPES.length);
  for (const definition of PROBLEM_TYPES) {
    expect(definition.label.length).toBeGreaterThan(0);
  }
}
