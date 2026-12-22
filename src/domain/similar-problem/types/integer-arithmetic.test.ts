import { expect, test } from "vitest";
import type { Statement } from "../ast";
import { generateVariants } from "../generate-variants";
import { parseLatex } from "../latex-parser";
import type { Difficulty, SimilarTemplate } from "../problem-type";
import { hasUnnaturalLatex } from "../quality";
import { rational } from "../rational";
import { integerArithmetic } from "./integer-arithmetic";

// --------------------
// 補助関数
// --------------------

/** 起点にする問題（基礎・標準・発展のすべてが作れる形） */
const ORIGIN = "(-3)\\times4-6\\div(-2)";

/** 難易度の一覧 */
const DIFFICULTIES: readonly Difficulty[] = ["basic", "standard", "advanced"];

/**
 * LaTeX を解析して文を取り出す。解析できなければテストを失敗させる。
 *
 * @param latex 解析する LaTeX
 * @returns 解析済みの文
 */
function stmt(latex: string): Statement {
  const result = parseLatex(latex);
  if (!result.ok) {
    throw new Error(`解析できません: ${latex}`);
  }
  return result.statement;
}

/**
 * 起点の問題から雛形を取り出す。取り出せなければテストを失敗させる。
 *
 * @param latex 元の問題の LaTeX
 * @returns 雛形
 */
function templateOf(latex: string): SimilarTemplate {
  const template = integerArithmetic.detect(stmt(latex));
  if (template === null) {
    throw new Error(`型を判定できません: ${latex}`);
  }
  return template;
}

/**
 * 雛形のパラメータを、その難易度の既定の範囲にする。
 *
 * @param template 雛形
 * @param difficulty 難易度
 * @returns パラメータを差し替えた雛形
 */
function withDefaults(
  template: SimilarTemplate,
  difficulty: Difficulty,
): SimilarTemplate {
  return {
    ...template,
    parameters: integerArithmetic.defaultParameters(template, difficulty),
  };
}

/**
 * 1問だけ生成する。
 *
 * @param template 雛形
 * @param difficulty 難易度
 * @param seed 乱数のシード
 * @returns 生成の結果
 */
function generateOne(
  template: SimilarTemplate,
  difficulty: Difficulty,
  seed: number,
): ReturnType<typeof generateVariants> {
  return generateVariants({
    definition: integerArithmetic,
    template: withDefaults(template, difficulty),
    difficulty,
    count: 1,
    seed,
    excludeKeys: new Set(),
  });
}

// --------------------
// 判定
// --------------------

test("detect reads the shape of the origin", checkDetectShape);

/**
 * 起点の問題の形（演算子の並び・負の数の位置・割り算）を取り出せることを確かめる。
 */
function checkDetectShape(): void {
  const template = templateOf(ORIGIN);
  expect(template.typeId).toBe("integerArithmetic");
  expect(template.shape).toEqual({
    operators: "mul,sub,div",
    negatives: "0,3",
    leadingMinus: false,
    hasDivision: true,
    termCount: 2,
  });
}

test("detect accepts a leading minus and adds", checkDetectLeadingMinus);

/**
 * 先頭の `-` と足し算も形として読めることを確かめる。
 */
function checkDetectLeadingMinus(): void {
  const template = templateOf("-3+4\\times(-2)");
  expect(template.shape).toMatchObject({
    operators: "add,mul",
    negatives: "2",
    leadingMinus: true,
    hasDivision: false,
    termCount: 2,
  });
}

test("detect rejects other shapes", checkDetectRejects);

/**
 * 変数・方程式・累乗・入れ子の括弧・数が1つだけの式は判定しないことを確かめる。
 */
function checkDetectRejects(): void {
  const rejected = ["3x+1", "3x+5=11", "2^2+1", "(3+4)\\times2", "-3", "5"];
  for (const latex of rejected) {
    expect(integerArithmetic.detect(stmt(latex)), latex).toBeNull();
  }
}

// --------------------
// 生成
// --------------------

test.each(DIFFICULTIES)("1000 seeds all verify (%s)", checkThousandSeeds);

/**
 * シード0〜999のどれでも1問作れ、検算を通り、不自然な形がなく、
 * 指定の難易度と一致することを確かめる。
 *
 * @param difficulty 難易度
 */
function checkThousandSeeds(difficulty: Difficulty): void {
  const template = withDefaults(templateOf(ORIGIN), difficulty);
  for (let seed = 0; seed < 1000; seed += 1) {
    const result = generateOne(template, difficulty, seed);
    expect(result.candidates, `seed ${seed}`).toHaveLength(1);
    const [candidate] = result.candidates;
    expect(
      integerArithmetic.verify(candidate!.problemLatex, candidate!.answerLatex, undefined),
    ).toBe(true);
    expect(hasUnnaturalLatex(candidate!.problemLatex)).toBe(false);
    expect(integerArithmetic.difficultyOf(candidate!.problemLatex)).toBe(difficulty);
  }
}

test("keeps the operator shape", checkKeepsShape);

/**
 * 演算子の並びと負の数の位置が元のまま保たれることを確かめる。
 */
function checkKeepsShape(): void {
  const template = templateOf(ORIGIN);
  for (const difficulty of DIFFICULTIES) {
    const [candidate] = generateOne(template, difficulty, 1).candidates;
    expect(candidate!.problemLatex).toMatch(/^\(-[^)]+\)\\times[^-]+-[^\\]+\\div\(-[^)]+\)$/);
    expect(templateOf(candidate!.problemLatex).shape).toEqual(template.shape);
  }
}

test("advanced makes a fraction answer or operand", checkAdvancedFraction);

/**
 * 発展では、割り算のある形は答えが分数になり、ない形は数に分数が入ることを確かめる。
 */
function checkAdvancedFraction(): void {
  const withDivision = generateOne(templateOf(ORIGIN), "advanced", 3).candidates[0];
  expect(withDivision!.answerLatex).toContain("\\frac");
  const withoutDivision = generateOne(templateOf("3\\times4-5"), "advanced", 3).candidates[0];
  expect(withoutDivision!.problemLatex).toContain("\\frac");
}

test("basic and standard divide exactly", checkExactDivision);

/**
 * 基礎・標準の答えは整数であることを確かめる。
 */
function checkExactDivision(): void {
  const template = templateOf(ORIGIN);
  for (const difficulty of ["basic", "standard"] as const) {
    for (let seed = 0; seed < 100; seed += 1) {
      const [candidate] = generateOne(template, difficulty, seed).candidates;
      expect(candidate!.answerLatex).toMatch(/^-?\d+$/);
    }
  }
}

test("basic is unavailable for a shape with four terms", checkBasicShortage);

/**
 * 項が4つの形は基礎に収まらないため、基礎では作れないことを確かめる。
 */
function checkBasicShortage(): void {
  const template = templateOf("1+2-3+4");
  expect(generateOne(template, "basic", 0).shortage).toBe(1);
  expect(generateOne(template, "standard", 0).shortage).toBe(0);
}

test("detect uses the basic default parameters", checkDetectParameters);

/**
 * 判定した雛形のパラメータが基礎の既定の範囲であることを確かめる。
 */
function checkDetectParameters(): void {
  const template = templateOf(ORIGIN);
  expect(template.parameters).toEqual(integerArithmetic.defaultParameters(template, "basic"));
  expect(template.parameters).toEqual([
    { key: "operand", label: "数の絶対値", min: 2, max: 10, excludeZero: true },
  ]);
}

test("generate draws numbers from the customized range", checkCustomRange);

/**
 * 調整した範囲（2〜3）だけから数が選ばれ、難易度は問題から判定し直されることを確かめる。
 */
function checkCustomRange(): void {
  const template: SimilarTemplate = {
    ...templateOf(ORIGIN),
    parameters: [{ key: "operand", label: "数", min: 2, max: 3, excludeZero: true }],
  };
  for (let seed = 0; seed < 50; seed += 1) {
    const result = generateVariants({
      definition: integerArithmetic,
      template,
      difficulty: "advanced",
      count: 1,
      seed,
      excludeKeys: new Set(),
    });
    for (const candidate of result.candidates) {
      const numbers = candidate.problemLatex.match(/\d+/g) ?? [];
      expect(numbers.length).toBeGreaterThan(0);
      for (const text of numbers) {
        expect(Number(text)).toBeGreaterThanOrEqual(2);
        expect(Number(text)).toBeLessThanOrEqual(3);
      }
      expect(candidate.difficulty).toBe(integerArithmetic.difficultyOf(candidate.problemLatex));
    }
  }
}

test("an impossible custom range reports shortage", checkImpossibleRange);

/**
 * 最小が最大より大きい範囲では、止まって不足を報告することを確かめる。
 */
function checkImpossibleRange(): void {
  const template: SimilarTemplate = {
    ...templateOf(ORIGIN),
    parameters: [{ key: "operand", label: "数", min: 9, max: 3, excludeZero: true }],
  };
  const result = generateVariants({
    definition: integerArithmetic,
    template,
    difficulty: "basic",
    count: 3,
    seed: 1,
    excludeKeys: new Set(),
  });
  expect(result.candidates).toHaveLength(0);
  expect(result.shortage).toBe(3);
}

test("generate needs the operand parameter", checkMissingParameter);

/**
 * 数の範囲のパラメータがない雛形からは作らないことを確かめる。
 */
function checkMissingParameter(): void {
  const template = { ...templateOf(ORIGIN), parameters: [] };
  expect(integerArithmetic.generate(template, "basic", { nextInt: fixedInt })).toBeNull();
}

test("answers stay within the limit for a long product", checkAnswerLimit);

/**
 * 掛け算が長い形でも、答えが難易度ごとの上限を超えないことを確かめる。
 */
function checkAnswerLimit(): void {
  const template = templateOf("2\\times3\\times4\\times5");
  const limits = { basic: 100, standard: 400 } as const;
  for (const difficulty of ["basic", "standard"] as const) {
    let produced = 0;
    for (let seed = 0; seed < 200; seed += 1) {
      for (const candidate of generateOne(template, difficulty, seed).candidates) {
        produced += 1;
        expect(Math.abs(Number(candidate.answerLatex))).toBeLessThanOrEqual(limits[difficulty]);
      }
    }
    expect(produced, difficulty).toBeGreaterThan(0);
  }
}

test("generate refuses a leading minus before a negative number", checkLeadingDoubleMinus);

/**
 * 先頭が `-(-n)` になる元の問題からは、不自然な形を作らないことを確かめる。
 */
function checkLeadingDoubleMinus(): void {
  const template = templateOf("-(-3)+4");
  expect(template.shape).toMatchObject({ leadingMinus: true, negatives: "0" });
  const result = generateOne(template, "basic", 1);
  expect(result.candidates).toHaveLength(0);
  expect(result.shortage).toBe(1);
}

test("generate returns null for a foreign template", checkForeignTemplate);

/**
 * 常に2を返す乱数の代わり。
 *
 * @returns 固定値の2
 */
function fixedInt(): number {
  return 2;
}

/**
 * 他の型の雛形や壊れた雛形からは作らないことを確かめる。
 */
function checkForeignTemplate(): void {
  const template = templateOf(ORIGIN);
  const rng = { nextInt: fixedInt };
  expect(integerArithmetic.generate({ ...template, typeId: "linearEquation" }, "basic", rng)).toBeNull();
  expect(
    integerArithmetic.generate({ ...template, shape: { ...template.shape, operators: "mul,pow" } }, "basic", rng),
  ).toBeNull();
}

// --------------------
// 検算
// --------------------

test("verify accepts the right answer", checkVerifyAccepts);

/**
 * 正しい答えと、生成器の答えとの一致を受け入れることを確かめる。
 */
function checkVerifyAccepts(): void {
  expect(integerArithmetic.verify(ORIGIN, "-9", undefined)).toBe(true);
  expect(integerArithmetic.verify(ORIGIN, "-9", rational(-9))).toBe(true);
  expect(integerArithmetic.verify("\\frac{1}{2}\\times3", "\\frac{3}{2}", undefined)).toBe(true);
  expect(integerArithmetic.verify("3\\div(-2)", "-\\frac{3}{2}", undefined)).toBe(true);
}

test("verify rejects a wrong answer", checkVerifyRejects);

/**
 * 誤った答え・式のままの答え・生成器の答えとの不一致・解析できない入力を false にすることを確かめる。
 */
function checkVerifyRejects(): void {
  expect(integerArithmetic.verify("2\\times(-3)", "6", undefined)).toBe(false);
  expect(integerArithmetic.verify("2\\times(-3)", "-6", undefined)).toBe(true);
  // 計算の途中式は答えにならない
  expect(integerArithmetic.verify("2\\times(-3)", "2\\times(-3)", undefined)).toBe(false);
  expect(integerArithmetic.verify("2+4", "3+3", undefined)).toBe(false);
  // 生成器の答えと食い違う
  expect(integerArithmetic.verify("2+4", "6", rational(7))).toBe(false);
  expect(integerArithmetic.verify("2+4", "6", "6")).toBe(false);
  // 解析できない・0で割る・変数を含む・代入の形の答え
  expect(integerArithmetic.verify("2+", "2", undefined)).toBe(false);
  expect(integerArithmetic.verify("2\\unknown3", "2", undefined)).toBe(false);
  expect(integerArithmetic.verify("2\\div0", "2", undefined)).toBe(false);
  expect(integerArithmetic.verify("2+x", "2", undefined)).toBe(false);
  expect(integerArithmetic.verify("2+4", "x=6", undefined)).toBe(false);
  expect(integerArithmetic.verify("x=6", "6", undefined)).toBe(false);
  expect(integerArithmetic.verify("2+4", "", undefined)).toBe(false);
}

// --------------------
// 難易度・重複判定
// --------------------

test("difficultyOf follows the rules", checkDifficultyRules);

/**
 * 項の数・絶対値・分数による難易度の分け方を確かめる。
 */
function checkDifficultyRules(): void {
  expect(integerArithmetic.difficultyOf("(-3)\\times4-6\\div(-2)")).toBe("basic");
  expect(integerArithmetic.difficultyOf("(-13)\\times4-6\\div(-2)")).toBe("standard");
  expect(integerArithmetic.difficultyOf("3-4+5-6")).toBe("standard");
  expect(integerArithmetic.difficultyOf("21\\times2")).toBe("advanced");
  expect(integerArithmetic.difficultyOf("3\\div4")).toBe("advanced");
  expect(integerArithmetic.difficultyOf("\\frac{1}{2}\\times4")).toBe("advanced");
  expect(integerArithmetic.difficultyOf("not math (")).toBe("advanced");
}

test("canonicalKey identifies the same expression", checkCanonicalKey);

/**
 * 同じ式は同じキー、違う式は違うキーになることを確かめる。
 */
function checkCanonicalKey(): void {
  const a = integerArithmetic.canonicalKey("2\\times3-4");
  expect(integerArithmetic.canonicalKey("2 \\times 3 - 4")).toBe(a);
  expect(integerArithmetic.canonicalKey("2\\times3-5")).not.toBe(a);
  expect(integerArithmetic.canonicalKey("2\\times3+4")).not.toBe(a);
  expect(integerArithmetic.canonicalKey("(-2)\\times3-4")).not.toBe(a);
}

test("basic division rarely becomes a÷a", checkDivisionVariety);

/**
 * 問題の LaTeX が、同じ絶対値どうしの割り算（`a÷a`・`a÷(-a)`）を含むかを調べる。
 *
 * @param latex 問題の LaTeX
 * @returns 同じ絶対値どうしの割り算を含めば true
 */
function hasSelfDivision(latex: string): boolean {
  const match = /\(?-?(\d+)\)?\\div\(?-?(\d+)\)?/u.exec(latex);
  return match !== null && match[1] === match[2];
}

/**
 * `12÷(-4)×3` の基礎で、200通りのシード×3問のうち `a÷a` の形が1割未満であることを確かめる。
 */
function checkDivisionVariety(): void {
  const template = withDefaults(templateOf("12\\div(-4)\\times3"), "basic");
  let total = 0;
  let selfDivisions = 0;
  for (let seed = 0; seed < 200; seed += 1) {
    const result = generateVariants({
      definition: integerArithmetic,
      template,
      difficulty: "basic",
      count: 3,
      seed,
      excludeKeys: new Set(),
    });
    for (const candidate of result.candidates) {
      total += 1;
      if (hasSelfDivision(candidate.problemLatex)) selfDivisions += 1;
    }
  }
  expect(total).toBeGreaterThan(300);
  expect(selfDivisions / total).toBeLessThan(0.1);
}

test("a narrow range still allows a÷a when nothing else fits", checkNarrowRangeDivision);

/**
 * 範囲が2〜3で割り切れる組がほかにないときは、`a÷a` の形で作れることを確かめる。
 */
function checkNarrowRangeDivision(): void {
  const template: SimilarTemplate = {
    ...templateOf("12\\div(-4)\\times3"),
    parameters: [{ key: "operand", label: "数", min: 2, max: 3, excludeZero: true }],
  };
  const result = generateVariants({
    definition: integerArithmetic,
    template,
    difficulty: "basic",
    count: 2,
    seed: 1,
    excludeKeys: new Set(),
  });
  expect(result.candidates.length).toBeGreaterThan(0);
  for (const candidate of result.candidates) expect(hasSelfDivision(candidate.problemLatex)).toBe(true);
}
