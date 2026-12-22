import { expect, test } from "vitest";
import { parseLatex } from "../latex-parser";
import type { Difficulty, ProblemTypeDefinition } from "../problem-type";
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

// --------------------
// 答えの条件
// --------------------

/** 型ごとの、判定できる元の問題の例 */
const SAMPLE_ORIGINS: Readonly<Record<string, string>> = {
  integerArithmetic: "(-3)\\times4-6\\div(-2)",
  linearExpression: "3x+5-2x",
  linearEquation: "3x+5=11",
  simultaneousEquations: "\\begin{cases}x+y=5\\\\x-y=1\\end{cases}",
  expansion: "(x+3)(x-5)",
  factoring: "x^2+5x+6",
  quadraticEquation: "x^2+5x+6=0",
};

/** 難易度の一覧 */
const DIFFICULTIES: readonly Difficulty[] = ["basic", "standard", "advanced"];

test("conditions shown are only the ones generate reads", checkConditionsHonored);

/**
 * 一次方程式以外の型は、生成で読む答えの条件がないため、画面に出す条件も雛形の条件も空であることを確かめる。
 */
function checkConditionsHonored(): void {
  for (const definition of PROBLEM_TYPES) {
    const parsed = parseLatex(SAMPLE_ORIGINS[definition.id] ?? "");
    if (!parsed.ok) throw new Error(`解析できません: ${definition.id}`);
    const template = definition.detect(parsed.statement);
    expect(template, definition.id).not.toBeNull();
    if (definition.id === "linearEquation") continue;
    expect(template!.conditions, definition.id).toEqual([]);
    for (const difficulty of DIFFICULTIES) expect(definition.answerConditions(difficulty), definition.id).toEqual([]);
  }
}
