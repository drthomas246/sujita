import { expect, test } from "vitest";
import type { Statement } from "../ast";
import { generateVariants } from "../generate-variants";
import { parseLatex } from "../latex-parser";
import type { Difficulty, SimilarTemplate } from "../problem-type";
import { hasUnnaturalLatex } from "../quality";
import { rational } from "../rational";
import { linearExpression } from "./linear-expression";

// --------------------
// 補助関数
// --------------------

/** 起点にする問題（基礎・標準・発展のすべてが作れる形） */
const ORIGIN = "3(2x-1)-2(x+4)";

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
  const template = linearExpression.detect(stmt(latex));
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
    parameters: linearExpression.defaultParameters(template, difficulty),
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
    definition: linearExpression,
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
 * 起点の問題の形（括弧の数・項の符号）を取り出せることを確かめる。
 */
function checkDetectShape(): void {
  const template = templateOf(ORIGIN);
  expect(template.typeId).toBe("linearExpression");
  expect(template.shape).toMatchObject({
    variable: "x",
    bracketCount: 2,
    termCount: 2,
    termSigns: "+-",
  });
}

test("detect accepts plain linear sums and other variables", checkDetectPlain);

/**
 * 括弧のない一次式や、x以外の変数も判定できることを確かめる。
 */
function checkDetectPlain(): void {
  expect(templateOf("3x+5-2x").shape).toMatchObject({ bracketCount: 0, termCount: 3 });
  expect(templateOf("-(a+4)+2a").shape).toMatchObject({ variable: "a", bracketCount: 1 });
}

test("detect rejects other statements", checkDetectRejects);

/**
 * 方程式・2次式・変数のない式・複数変数・展開すると1次でない式は判定しないことを確かめる。
 */
function checkDetectRejects(): void {
  const rejected = ["3x+5=11", "x^2+1", "3+4", "2x+3y", "3(x+1)-3x", "\\frac{x+1}{2}", "2(x+1)(x-1)"];
  for (const latex of rejected) {
    expect(linearExpression.detect(stmt(latex)), latex).toBeNull();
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
      linearExpression.verify(candidate!.problemLatex, candidate!.answerLatex, undefined),
    ).toBe(true);
    expect(hasUnnaturalLatex(candidate!.problemLatex)).toBe(false);
    expect(linearExpression.difficultyOf(candidate!.problemLatex)).toBe(difficulty);
  }
}

test("keeps the bracket shape", checkKeepsShape);

/**
 * `a(bx+c)-d(ex+f)` の括弧付きの形と符号の並びが保たれることを確かめる。
 */
function checkKeepsShape(): void {
  const template = templateOf(ORIGIN);
  for (const difficulty of DIFFICULTIES) {
    for (let seed = 0; seed < 20; seed += 1) {
      const [candidate] = generateOne(template, difficulty, seed).candidates;
      expect(candidate!.problemLatex).toMatch(/^\d+\(\d*x-\d+\)-\d+\(x\+\d+\)$/);
      expect(linearExpression.detect(stmt(candidate!.problemLatex))?.shape).toEqual(template.shape);
    }
  }
}

test("answer is a simplified polynomial", checkAnswerSimplified);

/**
 * 答えが整理された一次式（括弧なし・x の項と定数項が1つずつ以下）になることを確かめる。
 */
function checkAnswerSimplified(): void {
  const template = templateOf(ORIGIN);
  for (let seed = 0; seed < 50; seed += 1) {
    const [candidate] = generateOne(template, "standard", seed).candidates;
    expect(candidate!.answerLatex).toMatch(/^-?\d*x([+-]\d+)?$/);
  }
}

test("detect uses the basic default parameters", checkDetectParameters);

/**
 * 判定した雛形のパラメータが基礎の既定の範囲であることを確かめる。
 */
function checkDetectParameters(): void {
  const template = templateOf(ORIGIN);
  expect(template.parameters).toEqual(linearExpression.defaultParameters(template, "basic"));
  expect(template.parameters.map(keyOfParameter)).toEqual(["coefficient", "constant"]);
}

/**
 * パラメータの key を取り出す。
 *
 * @param parameter パラメータ
 * @returns key
 */
function keyOfParameter(parameter: { key: string }): string {
  return parameter.key;
}

test("generate draws numbers from the customized ranges", checkCustomRange);

/**
 * 調整した範囲（係数2〜3、定数1〜2）だけから数が選ばれることを確かめる。
 */
function checkCustomRange(): void {
  const template: SimilarTemplate = {
    ...templateOf(ORIGIN),
    parameters: [
      { key: "coefficient", label: "係数", min: 2, max: 3, excludeZero: true },
      { key: "constant", label: "定数", min: 1, max: 2, excludeZero: true },
    ],
  };
  for (let seed = 0; seed < 50; seed += 1) {
    const result = generateVariants({
      definition: linearExpression,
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
        expect(Number(text)).toBeGreaterThanOrEqual(1);
        expect(Number(text)).toBeLessThanOrEqual(3);
      }
      expect(candidate.difficulty).toBe("basic");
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
    parameters: [
      { key: "coefficient", label: "係数", min: 9, max: 3, excludeZero: true },
      { key: "constant", label: "定数", min: 1, max: 2, excludeZero: true },
    ],
  };
  const result = generateVariants({
    definition: linearExpression,
    template,
    difficulty: "basic",
    count: 3,
    seed: 1,
    excludeKeys: new Set(),
  });
  expect(result.candidates).toHaveLength(0);
  expect(result.shortage).toBe(3);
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
  expect(linearExpression.generate({ ...template, typeId: "linearEquation" }, "basic", rng)).toBeNull();
  expect(
    linearExpression.generate({ ...template, shape: { ...template.shape, skeleton: "not json" } }, "basic", rng),
  ).toBeNull();
  expect(
    linearExpression.generate({ ...template, shape: { ...template.shape, skeleton: "[{\"kind\":\"x\"}]" } }, "basic", rng),
  ).toBeNull();
}

// --------------------
// 検算
// --------------------

test("verify accepts the simplified answer", checkVerifyAccepts);

/**
 * 正しい整理された答えを受け入れることを確かめる。
 */
function checkVerifyAccepts(): void {
  expect(linearExpression.verify(ORIGIN, "4x-11", undefined)).toBe(true);
  expect(
    linearExpression.verify(ORIGIN, "4x-11", { slope: rational(4), intercept: rational(-11) }),
  ).toBe(true);
  expect(linearExpression.verify("2(x+1)-2x+x", "x+2", undefined)).toBe(true);
  expect(linearExpression.verify("\\frac{1}{2}(4x+2)", "x+1", undefined)).toBe(false);
  expect(linearExpression.verify("2(x+3)-(x+6)", "x", undefined)).toBe(true);
  expect(linearExpression.verify("3(2x-1)-3(2x-1)+2x", "2x", undefined)).toBe(true);
}

test("verify rejects a wrong answer", checkVerifyRejects);

/**
 * 誤った答え・整理されていない答え・生成器の答えとの不一致・解析できない入力を false にすることを確かめる。
 */
function checkVerifyRejects(): void {
  expect(linearExpression.verify(ORIGIN, "4x-10", undefined)).toBe(false);
  // 係数 ±1 を明示した答えは整理された形ではない
  expect(linearExpression.verify("2(x+3)-(x+6)", "1x", undefined)).toBe(false);
  expect(linearExpression.verify("3x-2(x-1)-2", "-1x+0", undefined)).toBe(false);
  expect(linearExpression.verify("-(x+1)+1", "-1x", undefined)).toBe(false);
  expect(linearExpression.verify("-(x+1)+1", "-x", undefined)).toBe(true);
  // 問題の式そのものや括弧の残る式は答えにならない
  expect(linearExpression.verify(ORIGIN, ORIGIN, undefined)).toBe(false);
  expect(linearExpression.verify(ORIGIN, "4x-11+0", undefined)).toBe(false);
  expect(linearExpression.verify(ORIGIN, "2(2x)-11", undefined)).toBe(false);
  expect(linearExpression.verify(ORIGIN, "6x-3-2x-11+3", undefined)).toBe(false);
  expect(linearExpression.verify(ORIGIN, "4x-11x0", undefined)).toBe(false);
  // 生成器の答えと食い違う
  expect(
    linearExpression.verify(ORIGIN, "4x-11", { slope: rational(4), intercept: rational(-10) }),
  ).toBe(false);
  expect(linearExpression.verify(ORIGIN, "4x-11", "4x-11")).toBe(false);
  // 解析できない・変数が合わない・方程式や代入の形
  expect(linearExpression.verify("3(", "x", undefined)).toBe(false);
  expect(linearExpression.verify("3+4", "7", undefined)).toBe(false);
  expect(linearExpression.verify("2(x+1)", "2y+2", undefined)).toBe(false);
  expect(linearExpression.verify("2x+3y", "2x+3y", undefined)).toBe(false);
  expect(linearExpression.verify("x+1=2", "x=1", undefined)).toBe(false);
  expect(linearExpression.verify("2(x+1)", "x=1", undefined)).toBe(false);
  expect(linearExpression.verify("2(x+1)", "", undefined)).toBe(false);
}

// --------------------
// 難易度・重複判定
// --------------------

test("difficultyOf follows the largest number", checkDifficultyRules);

/**
 * 式に書かれた数の絶対値の最大による難易度の分け方を確かめる。
 */
function checkDifficultyRules(): void {
  expect(linearExpression.difficultyOf("3(2x-1)-2(x+4)")).toBe("basic");
  expect(linearExpression.difficultyOf("3(2x-1)-6(x+4)")).toBe("standard");
  expect(linearExpression.difficultyOf("3(2x-1)-2(x+10)")).toBe("advanced");
  expect(linearExpression.difficultyOf("\\frac{1}{2}(4x-2)")).toBe("advanced");
  expect(linearExpression.difficultyOf("3(")).toBe("advanced");
}

test("canonicalKey identifies the same expression", checkCanonicalKey);

/**
 * 同じ式は同じキー、違う式は違うキーになることを確かめる。
 */
function checkCanonicalKey(): void {
  const a = linearExpression.canonicalKey("3(2x-1)-2(x+4)");
  expect(linearExpression.canonicalKey("3 ( 2x - 1 ) - 2 ( x + 4 )")).toBe(a);
  expect(linearExpression.canonicalKey("3(2x-1)-2(x+5)")).not.toBe(a);
  expect(linearExpression.canonicalKey("3(2x-1)+2(x+4)")).not.toBe(a);
}
