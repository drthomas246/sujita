import { expect, test } from "vitest";
import type { Statement } from "../ast";
import { generateVariants } from "../generate-variants";
import { parseLatex } from "../latex-parser";
import type { Difficulty, SimilarTemplate } from "../problem-type";
import { hasUnnaturalLatex } from "../quality";
import { rational } from "../rational";
import { factoring } from "./factoring";

// --------------------
// 補助関数
// --------------------

/** 起点にする問題（公式の4種類と、共通因数・係数1でない先頭の係数を持つ形） */
const ORIGINS: readonly string[] = [
  "x^2-2x-15",
  "x^2-9",
  "3x^2-12x",
  "x^2+6x+9",
  "2x^2+5x-3",
  "2x^2-8",
];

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
  const template = factoring.detect(stmt(latex));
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
    definition: factoring,
    template: { ...template, parameters: factoring.defaultParameters(template, difficulty) },
    difficulty,
    count,
    seed,
    excludeKeys: new Set(),
  });
}

// --------------------
// 判定
// --------------------

test("detect reads the kind of the origin", checkDetectShape);

/**
 * 公式の種類・共通因数の有無・先頭の係数・符号の並びを取り出せることを確かめる。
 */
function checkDetectShape(): void {
  expect(templateOf("x^2-2x-15")).toMatchObject({
    typeId: "factoring",
    conditions: ["integer"],
    shape: {
      variable: "x",
      kind: "sum-product",
      hasCommonFactor: false,
      leadingNotOne: false,
      signs: "--",
    },
  });
  expect(templateOf("x^2-9").shape).toMatchObject({
    kind: "difference-of-squares",
    hasCommonFactor: false,
    leadingNotOne: false,
    signs: "-",
  });
  expect(templateOf("3x^2-12x").shape).toMatchObject({
    kind: "common-factor",
    hasCommonFactor: true,
    leadingNotOne: true,
    signs: "-",
  });
  expect(templateOf("x^2-3x").shape).toMatchObject({
    kind: "common-factor",
    hasCommonFactor: false,
    leadingNotOne: false,
  });
  expect(templateOf("x^2+6x+9").shape).toMatchObject({ kind: "square", signs: "++" });
  expect(templateOf("4x^2-12x+9").shape).toMatchObject({
    kind: "square",
    leadingNotOne: true,
    signs: "-+",
  });
  expect(templateOf("2x^2+5x-3").shape).toMatchObject({
    kind: "sum-product",
    leadingNotOne: true,
    signs: "+-",
  });
  expect(templateOf("2x^2-8").shape).toMatchObject({
    kind: "difference-of-squares",
    hasCommonFactor: true,
  });
  expect(templateOf("2x^2+4x-6").shape).toMatchObject({
    kind: "sum-product",
    hasCommonFactor: true,
  });
  expect(templateOf("t^2-4").shape).toMatchObject({ variable: "t" });
  expect(templateOf("4x^2-9").shape).toMatchObject({
    kind: "difference-of-squares",
    leadingNotOne: true,
  });
}

test("detect uses the basic default parameters", checkDetectParameters);

/**
 * 判定した雛形のパラメータが基礎の既定の範囲であることを確かめる。
 */
function checkDetectParameters(): void {
  const template = templateOf("x^2-2x-15");
  expect(template.parameters).toEqual(factoring.defaultParameters(template, "basic"));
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
 * 括弧つきの式・因数分解できない2次式・2次でない式・方程式・先頭が負の式などを判定しないことを確かめる。
 */
function checkDetectRejects(): void {
  const rejected = [
    "(x+3)(x-5)",
    "x^2+9",
    "x^2+x+1",
    "2x^2+3",
    "x^2-2",
    "3x^2-4",
    "x^2",
    "3x",
    "x^3-x",
    "x^2+y",
    "x^2-x-6=0",
    "-x^2+4",
    "\\frac{1}{2}x^2-2",
    "x^2+2x+3",
    "\\begin{cases}x+y=3\\\\x-y=1\\end{cases}",
  ];
  for (const latex of rejected) {
    expect(factoring.detect(stmt(latex)), latex).toBeNull();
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
  const seeds = index < 3 ? 1000 : 200;
  const cases: Array<readonly [string, Difficulty, number]> = [];
  for (const difficulty of DIFFICULTIES) cases.push([origin, difficulty, seeds]);
  return cases;
}

test.each(SEED_CASES)("seeds all verify: %s (%s, %i seeds)", checkSeeds);

/**
 * どのシードでも1問作れ、検算を通り、不自然な形がなく、指定の難易度と一致し、
 * 形が起点と同じであることを確かめる。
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
    expect(factoring.verify(problemLatex, answerLatex, undefined)).toBe(true);
    expect(hasUnnaturalLatex(problemLatex)).toBe(false);
    expect(hasUnnaturalLatex(answerLatex)).toBe(false);
    expect(problemLatex).not.toContain("(");
    expect(answerLatex).toContain("(");
    expect(factoring.difficultyOf(problemLatex)).toBe(difficulty);
    expect(factoring.detect(stmt(problemLatex))?.shape).toEqual(template.shape);
  }
}

test("keeps the kind of the origin in the answer", checkAnswerForms);

/**
 * 答えの積の形が、起点の公式の種類に合うことを確かめる。
 */
function checkAnswerForms(): void {
  for (const candidate of run(templateOf("x^2-2x-15"), "standard", 1, 4).candidates) {
    expect(candidate.answerLatex).toMatch(/^\(x[+-]\d+\)\(x[+-]\d+\)$/);
  }
  for (const candidate of run(templateOf("x^2-9"), "standard", 2, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^x\^2-\d+$/);
    expect(candidate.answerLatex).toMatch(/^\(x\+(\d+)\)\(x-\1\)$/);
  }
  for (const candidate of run(templateOf("3x^2-12x"), "standard", 3, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^\d+x\^2-\d+x$/);
    expect(candidate.answerLatex).toMatch(/^\d+x\(x-\d+\)$/);
  }
  for (const candidate of run(templateOf("x^2+6x+9"), "standard", 4, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^x\^2\+\d*x\+\d+$/);
    expect(candidate.answerLatex).toMatch(/^\(x\+\d+\)\^2$/);
  }
  for (const candidate of run(templateOf("2x^2-8"), "standard", 5, 4).candidates) {
    expect(candidate.answerLatex).toMatch(/^\d+\((\d*)x\+(\d+)\)\(\1x-\2\)$/);
  }
  for (const candidate of run(templateOf("t^2-9"), "basic", 6, 4).candidates) {
    expect(candidate.answerLatex).toMatch(/^\(t\+\d+\)\(t-\d+\)$/);
  }
}

test("keeps the sign pattern and the leading coefficient", checkSignsAndLeading);

/**
 * 符号の並びが起点どおりになり、先頭の係数が1でない起点からは係数が2以上の問題ができることを確かめる。
 */
function checkSignsAndLeading(): void {
  for (const candidate of run(templateOf("x^2+6x+9"), "advanced", 1, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^x\^2\+\d*x\+\d+$/);
  }
  for (const candidate of run(templateOf("2x^2+5x-3"), "advanced", 2, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^\d+x\^2\+\d*x-\d+$/);
    expect(candidate.problemLatex).not.toMatch(/^x\^2/);
  }
  for (const candidate of run(templateOf("x^2-2x-15"), "advanced", 3, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^x\^2-\d*x-\d+$/);
  }
}

test("generate draws numbers from the customized ranges", checkCustomRange);

/**
 * 調整した範囲（係数2〜3、定数1〜3）だけから因数の数が選ばれることを確かめる。
 */
function checkCustomRange(): void {
  const template: SimilarTemplate = {
    ...templateOf("2x^2+5x-3"),
    parameters: [
      { key: "coefficient", label: "係数", min: 2, max: 3, excludeZero: true },
      { key: "constant", label: "定数", min: 1, max: 3, excludeZero: true },
    ],
  };
  let produced = 0;
  for (let seed = 0; seed < 100; seed += 1) {
    const result = generateVariants({
      definition: factoring,
      template,
      difficulty: "advanced",
      count: 1,
      seed,
      excludeKeys: new Set(),
    });
    for (const candidate of result.candidates) {
      produced += 1;
      for (const text of candidate.answerLatex.match(/\d+/g) ?? []) {
        expect(Number(text)).toBeGreaterThanOrEqual(1);
        expect(Number(text)).toBeLessThanOrEqual(3);
      }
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
    ...templateOf("x^2-2x-15"),
    parameters: [
      { key: "coefficient", label: "係数", min: 2, max: 3, excludeZero: true },
      { key: "constant", label: "定数", min: 9, max: 3, excludeZero: true },
    ],
  };
  const result = generateVariants({
    definition: factoring,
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
  const template = templateOf("x^2-2x-15");
  const rng = { nextInt: fixedInt };
  expect(factoring.generate({ ...template, typeId: "expansion" }, "basic", rng)).toBeNull();
  expect(
    factoring.generate({ ...template, shape: { ...template.shape, skeleton: "not json" } }, "basic", rng),
  ).toBeNull();
  expect(
    factoring.generate({ ...template, shape: { ...template.shape, kind: "unknown" } }, "basic", rng),
  ).toBeNull();
  expect(factoring.generate({ ...template, parameters: [] }, "basic", rng)).toBeNull();
}

// --------------------
// 検算
// --------------------

test("verify accepts complete factorizations", checkVerifyAccepts);

/**
 * それ以上因数分解できない正しい答えを、並びや共通因数の有無によらず受け入れることを確かめる。
 */
function checkVerifyAccepts(): void {
  expect(factoring.verify("2x^2-8", "2(x+2)(x-2)", undefined)).toBe(true);
  expect(factoring.verify("x^2-2x-15", "(x+3)(x-5)", undefined)).toBe(true);
  expect(factoring.verify("x^2-2x-15", "(x-5)(x+3)", undefined)).toBe(true);
  expect(factoring.verify("x^2-9", "(x+3)(x-3)", undefined)).toBe(true);
  expect(factoring.verify("3x^2-12x", "3x(x-4)", undefined)).toBe(true);
  expect(factoring.verify("x^2-3x", "x(x-3)", undefined)).toBe(true);
  expect(factoring.verify("x^2+6x+9", "(x+3)^2", undefined)).toBe(true);
  expect(factoring.verify("2x^2+12x+18", "2(x+3)^2", undefined)).toBe(true);
  expect(factoring.verify("2x^2+5x-3", "(2x-1)(x+3)", undefined)).toBe(true);
  expect(factoring.verify("2x^2+2", "2(x^2+1)", undefined)).toBe(true);
  expect(factoring.verify("t^2-9", "(t+3)(t-3)", undefined)).toBe(true);
  expect(
    factoring.verify("x^2-2x-15", "(x+3)(x-5)", [rational(1), rational(-2), rational(-15)]),
  ).toBe(true);
}

test("factoring rejects incomplete factorization", checkIncomplete);

/**
 * 共通因数が外に出ていない答え・さらに分解できる2次式が残った答えを受け入れないことを確かめる。
 */
function checkIncomplete(): void {
  expect(factoring.verify("2x^2-8", "2(x^2-4)", undefined)).toBe(false);
  expect(factoring.verify("2x^2-8", "(2x+4)(x-2)", undefined)).toBe(false);
  expect(factoring.verify("2x^2-8", "(x+2)(2x-4)", undefined)).toBe(false);
  expect(factoring.verify("3x^2-12x", "3(x^2-4x)", undefined)).toBe(false);
  expect(factoring.verify("3x^2-12x", "(3x)(x-4)", undefined)).toBe(false);
  expect(factoring.verify("2x^2-8", "2x^2-8", undefined)).toBe(false);
  expect(factoring.verify("x^2-9", "x^2-9", undefined)).toBe(false);
  expect(factoring.verify("x^2-2x-15", "(x^2-2x-15)", undefined)).toBe(false);
}

test("verify rejects wrong or ill-formed answers", checkVerifyRejectsAnswers);

/**
 * 値が違う答え・係数1や負の数を書いた答え・式でない答え・別の変数の答えを受け入れないことを確かめる。
 */
function checkVerifyRejectsAnswers(): void {
  expect(factoring.verify("x^2-9", "(x+3)(x-2)", undefined)).toBe(false);
  expect(factoring.verify("x^2-9", "(x+3)(x-3)x", undefined)).toBe(false);
  expect(factoring.verify("x^2-9", "1(x+3)(x-3)", undefined)).toBe(false);
  expect(factoring.verify("x^2-9", "-(3-x)(x+3)", undefined)).toBe(false);
  expect(factoring.verify("x^2-9", "(-x+3)(-x-3)", undefined)).toBe(false);
  expect(factoring.verify("x^2-9", "(3+x)(x-3)", undefined)).toBe(true);
  expect(factoring.verify("x^2-9", "x=3", undefined)).toBe(false);
  expect(factoring.verify("x^2-9", "", undefined)).toBe(false);
  expect(factoring.verify("x^2-9", "(y+3)(y-3)", undefined)).toBe(false);
  expect(factoring.verify("x^2-9", "(x+3", undefined)).toBe(false);
}

test("verify rejects a mismatching internal answer", checkVerifyInternal);

/**
 * 内部の答えと係数が食い違う・形が違う場合を受け入れないことを確かめる。
 */
function checkVerifyInternal(): void {
  const wrong = [rational(1), rational(-2), rational(-14)];
  expect(factoring.verify("x^2-2x-15", "(x+3)(x-5)", wrong)).toBe(false);
  expect(factoring.verify("x^2-2x-15", "(x+3)(x-5)", [rational(1), rational(-2)])).toBe(false);
  expect(factoring.verify("x^2-2x-15", "(x+3)(x-5)", "(x+3)(x-5)")).toBe(false);
  expect(factoring.verify("x^2-2x-15", "(x+3)(x-5)", [1, -2, -15])).toBe(false);
}

test("verify rejects problems that are not an expanded quadratic", checkVerifyRejectsProblems);

/**
 * 括弧つきの問題・2次でない問題・複数変数・式でない問題・解析できない問題を受け入れないことを確かめる。
 */
function checkVerifyRejectsProblems(): void {
  expect(factoring.verify("(x+3)(x-3)", "(x+3)(x-3)", undefined)).toBe(false);
  expect(factoring.verify("x^3-x", "x(x+1)(x-1)", undefined)).toBe(false);
  expect(factoring.verify("3x+6", "3(x+2)", undefined)).toBe(false);
  expect(factoring.verify("x^2-y^2", "(x+y)(x-y)", undefined)).toBe(false);
  expect(factoring.verify("x^2-9=0", "(x+3)(x-3)", undefined)).toBe(false);
  expect(factoring.verify("x^2-", "(x+3)(x-3)", undefined)).toBe(false);
}

// --------------------
// 難易度・重複判定
// --------------------

test("difficultyOf follows the largest coefficient", checkDifficultyRules);

/**
 * 式に書かれた数の絶対値の最大による難易度の分け方を確かめる。
 */
function checkDifficultyRules(): void {
  expect(factoring.difficultyOf("x^2-2x-15")).toBe("basic");
  expect(factoring.difficultyOf("x^2-9")).toBe("basic");
  expect(factoring.difficultyOf("3x^2-12x")).toBe("basic");
  expect(factoring.difficultyOf("x^2-2x-20")).toBe("basic");
  expect(factoring.difficultyOf("x^2-2x-21")).toBe("standard");
  expect(factoring.difficultyOf("x^2-60")).toBe("standard");
  expect(factoring.difficultyOf("x^2-61")).toBe("advanced");
  expect(factoring.difficultyOf("x^2-")).toBe("advanced");
}

test("canonicalKey identifies the same expression", checkCanonicalKey);

/**
 * 同じ式は同じキー、違う式は違うキーになることを確かめる。
 */
function checkCanonicalKey(): void {
  const a = factoring.canonicalKey("x^2-2x-15");
  expect(factoring.canonicalKey("x ^ 2 - 2 x - 15")).toBe(a);
  expect(factoring.canonicalKey("x^2-2x-14")).not.toBe(a);
  expect(factoring.canonicalKey("x^2-")).toBe("x^2-");
}
