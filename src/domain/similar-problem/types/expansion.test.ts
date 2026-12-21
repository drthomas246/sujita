import { expect, test } from "vitest";
import type { Statement } from "../ast";
import { generateVariants } from "../generate-variants";
import { parseLatex } from "../latex-parser";
import type { Difficulty, SimilarTemplate } from "../problem-type";
import { hasUnnaturalLatex } from "../quality";
import { rational } from "../rational";
import { expansion } from "./expansion";

// --------------------
// 補助関数
// --------------------

/** 起点にする問題（4つの公式の種類） */
const ORIGINS: readonly string[] = [
  "(x+3)(x-5)",
  "(2x-1)^2",
  "(x+3)(x-3)",
  "(2x+1)(x-4)",
];

/** 難易度の一覧 */
const DIFFICULTIES: readonly Difficulty[] = ["basic", "standard", "advanced"];

/** 難易度ごとの、答えの係数の絶対値の上限 */
const ANSWER_LIMIT: Readonly<Record<Difficulty, number>> = {
  basic: 50,
  standard: 162,
  advanced: 450,
};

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
  const template = expansion.detect(stmt(latex));
  if (template === null) {
    throw new Error(`型を判定できません: ${latex}`);
  }
  return template;
}

/**
 * 難易度の既定の範囲で類題を作る。
 *
 * @param template 雛形
 * @param difficulty 難易度
 * @param seed 乱数のシード
 * @param count 作る数
 * @returns 生成の結果
 */
function run(
  template: SimilarTemplate,
  difficulty: Difficulty,
  seed: number,
  count = 1,
): ReturnType<typeof generateVariants> {
  return generateVariants({
    definition: expansion,
    template: { ...template, parameters: expansion.defaultParameters(template, difficulty) },
    difficulty,
    count,
    seed,
    excludeKeys: new Set(),
  });
}

/**
 * 答えの LaTeX に現れる数の絶対値の最大を求める。
 *
 * @param answerLatex 答えの LaTeX
 * @returns 数の絶対値の最大
 */
function largestNumber(answerLatex: string): number {
  return Math.max(0, ...(answerLatex.match(/\d+/g) ?? []).map(Number));
}

// --------------------
// 判定
// --------------------

test("detect reads the formula kind of the origin", checkDetectShape);

/**
 * 公式の種類・符号の並び・係数1でない先頭の係数を取り出せることを確かめる。
 */
function checkDetectShape(): void {
  expect(templateOf("(x+3)(x-5)")).toMatchObject({
    typeId: "expansion",
    conditions: ["integer"],
    shape: { variable: "x", kind: "sum-product", signs: "+-", leadingNotOne: false },
  });
  expect(templateOf("(2x-1)^2").shape).toMatchObject({
    kind: "square",
    signs: "-",
    leadingNotOne: true,
  });
  expect(templateOf("(x+3)(x-3)").shape).toMatchObject({
    kind: "difference-of-squares",
    signs: "+-",
    leadingNotOne: false,
  });
  expect(templateOf("(2x+1)(2x-1)").shape).toMatchObject({
    kind: "difference-of-squares",
    leadingNotOne: true,
  });
  expect(templateOf("(2x+1)(x-4)").shape).toMatchObject({ kind: "general", leadingNotOne: true });
  expect(templateOf("(3x-1)(2x+5)").shape).toMatchObject({ kind: "general", signs: "-+" });
  expect(templateOf("(t+1)(t-2)").shape).toMatchObject({ variable: "t" });
}

test("detect uses the basic default parameters", checkDetectParameters);

/**
 * 判定した雛形のパラメータが基礎の既定の範囲であることを確かめる。
 */
function checkDetectParameters(): void {
  const template = templateOf("(x+3)(x-5)");
  expect(template.parameters).toEqual(expansion.defaultParameters(template, "basic"));
  expect(template.parameters.map(keyOfParameter)).toEqual(["coefficient", "constant"]);
}

/**
 * パラメータの key を取り出す。
 *
 * @param parameter パラメータ
 * @returns キー名
 */
function keyOfParameter(parameter: { key: string }): string {
  return parameter.key;
}

test("detect rejects other statements", checkDetectRejects);

/**
 * 展開の形でない式・方程式・複数変数・3つ以上の積・3乗を判定しないことを確かめる。
 */
function checkDetectRejects(): void {
  const rejected = [
    "x^2-9",
    "3x+5",
    "x^2-x-6=0",
    "(x+1)(x+2)(x+3)",
    "2(x+1)",
    "(x+1)^3",
    "(x+1)(y+2)",
    "(x+3)(5-x)",
    "(x+0)(x-2)",
    "3(x+1)(x-2)",
    "\\begin{cases}x+y=3\\\\x-y=1\\end{cases}",
  ];
  for (const latex of rejected) {
    expect(expansion.detect(stmt(latex)), latex).toBeNull();
  }
}

// --------------------
// 生成
// --------------------

/** 1000シードの生成テストの対象（起点・難易度・シード数） */
const SEED_CASES: ReadonlyArray<readonly [string, Difficulty, number]> = ORIGINS.flatMap(expandOrigin);

/**
 * 起点を、難易度ごとの生成テストの対象に広げる。
 *
 * @param origin 起点の問題
 * @param index 起点の位置
 * @returns 難易度ごとの対象
 */
function expandOrigin(
  origin: string,
  index: number,
): ReadonlyArray<readonly [string, Difficulty, number]> {
  const seeds = index < 2 ? 1000 : 200;
  const cases: Array<readonly [string, Difficulty, number]> = [];
  for (const difficulty of DIFFICULTIES) cases.push([origin, difficulty, seeds]);
  return cases;
}

test.each(SEED_CASES)("seeds all verify: %s (%s, %i seeds)", checkSeeds);

/**
 * どのシードでも1問作れ、検算を通り、不自然な形がなく、指定の難易度と一致し、
 * 答えに括弧がなく係数が上限内で、形が起点と同じであることを確かめる。
 *
 * @param origin 起点の問題
 * @param difficulty 難易度
 * @param seeds 試すシードの数
 */
function checkSeeds(origin: string, difficulty: Difficulty, seeds: number): void {
  const template = templateOf(origin);
  for (let seed = 0; seed < seeds; seed += 1) {
    const result = run(template, difficulty, seed);
    expect(result.candidates, `${origin} seed ${seed}`).toHaveLength(1);
    const [candidate] = result.candidates;
    const { problemLatex, answerLatex } = candidate!;
    expect(expansion.verify(problemLatex, answerLatex, undefined)).toBe(true);
    expect(hasUnnaturalLatex(problemLatex)).toBe(false);
    expect(hasUnnaturalLatex(answerLatex)).toBe(false);
    expect(expansion.difficultyOf(problemLatex)).toBe(difficulty);
    expect(answerLatex).not.toContain("(");
    expect(largestNumber(answerLatex)).toBeLessThanOrEqual(ANSWER_LIMIT[difficulty]);
    expect(expansion.detect(stmt(problemLatex))?.shape).toEqual(template.shape);
  }
}

test("keeps the formula kind and the sign pattern", checkKindAndSigns);

/**
 * 起点の公式の種類・符号の並び・変数名が、生成した問題にも残ることを確かめる。
 */
function checkKindAndSigns(): void {
  for (const candidate of run(templateOf("(x+3)(x-5)"), "standard", 1, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^\(x\+\d+\)\(x-\d+\)$/);
  }
  for (const candidate of run(templateOf("(2x-1)^2"), "standard", 2, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^\(\d+x-\d+\)\^2$/);
  }
  for (const candidate of run(templateOf("(x-3)(x+3)"), "standard", 3, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^\(x-(\d+)\)\(x\+\1\)$/);
  }
  for (const candidate of run(templateOf("(2x+1)(x-4)"), "standard", 4, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^\(\d+x\+\d+\)\(x-\d+\)$/);
  }
  for (const candidate of run(templateOf("(t+1)^2"), "basic", 5, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^\(t\+\d+\)\^2$/);
    expect(candidate.answerLatex).toMatch(/^t\^2\+/);
  }
}

test("keeps the leading coefficient not one when the origin has it", checkLeadingCoefficient);

/**
 * 先頭の係数が1でない起点からは、係数が2以上の問題だけができ、1の起点からは係数が付かないことを確かめる。
 */
function checkLeadingCoefficient(): void {
  for (const candidate of run(templateOf("(2x+1)(2x-1)"), "advanced", 1, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^\((\d+)x\+(\d+)\)\(\1x-\2\)$/);
  }
  for (const candidate of run(templateOf("(x+3)^2"), "advanced", 2, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^\(x\+\d+\)\^2$/);
  }
}

test("generate draws numbers from the customized ranges", checkCustomRange);

/**
 * 調整した範囲（係数2〜3、定数1〜3）だけから数が選ばれることを確かめる。
 */
function checkCustomRange(): void {
  const template: SimilarTemplate = {
    ...templateOf("(2x+1)(x-4)"),
    parameters: [
      { key: "coefficient", label: "係数", min: 2, max: 3, excludeZero: true },
      { key: "constant", label: "定数", min: 1, max: 3, excludeZero: true },
    ],
  };
  let produced = 0;
  for (let seed = 0; seed < 100; seed += 1) {
    const result = generateVariants({
      definition: expansion,
      template,
      difficulty: "advanced",
      count: 1,
      seed,
      excludeKeys: new Set(),
    });
    for (const candidate of result.candidates) {
      produced += 1;
      for (const text of candidate.problemLatex.match(/\d+/g) ?? []) {
        expect(Number(text)).toBeGreaterThanOrEqual(1);
        expect(Number(text)).toBeLessThanOrEqual(3);
      }
      expect(candidate.difficulty).toBe("basic");
    }
  }
  expect(produced).toBeGreaterThan(0);
}

test("an impossible custom range reports shortage", checkImpossibleRange);

/**
 * 最小が最大より大きい範囲では、止まって不足を報告することを確かめる。
 */
function checkImpossibleRange(): void {
  const template: SimilarTemplate = {
    ...templateOf("(x+3)(x-5)"),
    parameters: [
      { key: "coefficient", label: "係数", min: 2, max: 3, excludeZero: true },
      { key: "constant", label: "定数", min: 9, max: 3, excludeZero: true },
    ],
  };
  const result = generateVariants({
    definition: expansion,
    template,
    difficulty: "basic",
    count: 3,
    seed: 1,
    excludeKeys: new Set(),
  });
  expect(result.candidates).toHaveLength(0);
  expect(result.shortage).toBe(3);
}

test("generate returns null for a foreign or broken template", checkForeignTemplate);

/**
 * 常に2を返す乱数の代わり。
 *
 * @returns 固定値の2
 */
function fixedInt(): number {
  return 2;
}

/**
 * 他の型の雛形や壊れた雛形、範囲が欠けた雛形からは作らないことを確かめる。
 */
function checkForeignTemplate(): void {
  const template = templateOf("(x+3)(x-5)");
  const rng = { nextInt: fixedInt };
  expect(expansion.generate({ ...template, typeId: "factoring" }, "basic", rng)).toBeNull();
  expect(
    expansion.generate({ ...template, shape: { ...template.shape, skeleton: "not json" } }, "basic", rng),
  ).toBeNull();
  expect(
    expansion.generate({ ...template, shape: { ...template.shape, kind: "unknown" } }, "basic", rng),
  ).toBeNull();
  expect(expansion.generate({ ...template, parameters: [] }, "basic", rng)).toBeNull();
}

// --------------------
// 検算
// --------------------

test("verify accepts correct answers", checkVerifyAccepts);

/**
 * 正しい答えと、生成器の内部の答えと一致する場合を受け入れることを確かめる。
 */
function checkVerifyAccepts(): void {
  expect(expansion.verify("(x+3)(x-5)", "x^2-2x-15", undefined)).toBe(true);
  expect(expansion.verify("(2x-1)^2", "4x^2-4x+1", undefined)).toBe(true);
  expect(expansion.verify("(x+3)(x-3)", "x^2-9", undefined)).toBe(true);
  expect(expansion.verify("(2x+1)(x-4)", "2x^2-7x-4", undefined)).toBe(true);
  expect(expansion.verify("(t+1)^2", "t^2+2t+1", undefined)).toBe(true);
  expect(
    expansion.verify("(x+3)(x-5)", "x^2-2x-15", [rational(1), rational(-2), rational(-15)]),
  ).toBe(true);
}

test("expansion answer has no parentheses", checkNoParentheses);

/**
 * 括弧が残った答えは、式として等しくても受け入れないことを確かめる。
 */
function checkNoParentheses(): void {
  expect(expansion.verify("(x+3)(x-5)", "(x-5)(x+3)", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "(x+3)(x-5)", undefined)).toBe(false);
  expect(expansion.verify("(2x-1)^2", "(2x-1)(2x-1)", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^2-(2x+15)", undefined)).toBe(false);
}

test("verify rejects wrong or uncollected answers", checkVerifyRejectsAnswers);

/**
 * 値が違う答え・整理されていない答え・係数1や0を書いた答えを受け入れないことを確かめる。
 */
function checkVerifyRejectsAnswers(): void {
  expect(expansion.verify("(x+3)(x-5)", "x^2-2x-14", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^2+2x-15", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^2-x-x-15", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^2-2x-10-5", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "1x^2-2x-15", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^2-2x-15+0", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^2-2x-15+0x", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^1-2x-15", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^2+-2x-15", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x=3", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "", undefined)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "y^2-2y-15", undefined)).toBe(false);
}

test("verify rejects a mismatching internal answer", checkVerifyInternal);

/**
 * 内部の答えと係数が食い違う・形が違う場合を受け入れないことを確かめる。
 */
function checkVerifyInternal(): void {
  const wrong = [rational(1), rational(-2), rational(-14)];
  expect(expansion.verify("(x+3)(x-5)", "x^2-2x-15", wrong)).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^2-2x-15", [rational(1), rational(-2)])).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^2-2x-15", "x^2-2x-15")).toBe(false);
  expect(expansion.verify("(x+3)(x-5)", "x^2-2x-15", [1, -2, -15])).toBe(false);
}

test("verify rejects problems that are not an expansion of degree two", checkVerifyRejectsProblems);

/**
 * 括弧がない問題・2次でない問題・複数変数・式でない問題・解析できない問題を受け入れないことを確かめる。
 */
function checkVerifyRejectsProblems(): void {
  expect(expansion.verify("x^2-2x-15", "x^2-2x-15", undefined)).toBe(false);
  expect(expansion.verify("(x+1)^3", "x^3+3x^2+3x+1", undefined)).toBe(false);
  expect(expansion.verify("2(x+1)", "2x+2", undefined)).toBe(false);
  expect(expansion.verify("(x+1)(y+2)", "xy+2x+y+2", undefined)).toBe(false);
  expect(expansion.verify("(x+1)(x+2)=0", "x^2+3x+2", undefined)).toBe(false);
  expect(expansion.verify("(x+", "x^2", undefined)).toBe(false);
  expect(expansion.verify("(x+1)(x-1)(x+2)(x-2)", "x^4-5x^2+4", undefined)).toBe(false);
}

// --------------------
// 難易度・重複判定
// --------------------

test("difficultyOf follows the largest number", checkDifficultyRules);

/**
 * 式に書かれた数の絶対値の最大による難易度の分け方を確かめる。
 */
function checkDifficultyRules(): void {
  expect(expansion.difficultyOf("(x+3)(x-5)")).toBe("basic");
  expect(expansion.difficultyOf("(x+3)(x-6)")).toBe("standard");
  expect(expansion.difficultyOf("(2x-1)^2")).toBe("basic");
  expect(expansion.difficultyOf("(9x-1)^2")).toBe("standard");
  expect(expansion.difficultyOf("(x+10)(x-3)")).toBe("advanced");
  expect(expansion.difficultyOf("(x+")).toBe("advanced");
}

test("canonicalKey identifies the same expression", checkCanonicalKey);

/**
 * 同じ式は同じキー、違う式は違うキーになることを確かめる。
 */
function checkCanonicalKey(): void {
  const a = expansion.canonicalKey("(x+3)(x-5)");
  expect(expansion.canonicalKey("( x + 3 )( x - 5 )")).toBe(a);
  expect(expansion.canonicalKey("(x-5)(x+3)")).not.toBe(a);
  expect(expansion.canonicalKey("(x+3)(x-4)")).not.toBe(a);
  expect(expansion.canonicalKey("(x+")).toBe("(x+");
}
