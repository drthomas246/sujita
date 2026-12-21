import { expect, test } from "vitest";
import type { Statement } from "../ast";
import { generateVariants } from "../generate-variants";
import { formatAnswer } from "../latex-format";
import { parseLatex } from "../latex-parser";
import type { Difficulty, SimilarTemplate } from "../problem-type";
import { hasUnnaturalLatex } from "../quality";
import { rational } from "../rational";
import { quadraticEquation } from "./quadratic-equation";

// --------------------
// 補助関数
// --------------------

/** 起点にする問題（解の個数・形の違う6種類） */
const ORIGINS: readonly string[] = [
  "x^2-x-6=0",
  "x^2-6x+9=0",
  "x^2-9=0",
  "x^2-3x=0",
  "2x^2-2x-12=0",
  "-x^2+x+6=0",
];

/** 難易度の一覧 */
const DIFFICULTIES: readonly Difficulty[] = ["basic", "standard", "advanced"];

/** 難易度ごとの、解の絶対値の上限 */
const ROOT_LIMIT: Readonly<Record<Difficulty, number>> = { basic: 5, standard: 9, advanced: 15 };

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
  const template = quadraticEquation.detect(stmt(latex));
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
    definition: quadraticEquation,
    template: { ...template, parameters: quadraticEquation.defaultParameters(template, difficulty) },
    difficulty,
    count,
    seed,
    excludeKeys: new Set(),
  });
}

/**
 * 答えの LaTeX から解の値を取り出す。
 *
 * @param answerLatex `x=-2,\ 3` の形の答え
 * @returns 解の並び
 */
function rootsOf(answerLatex: string): number[] {
  return answerLatex
    .slice(2)
    .split(",\\ ")
    .map(Number);
}

// --------------------
// 判定
// --------------------

test("detect reads the kind of the origin", checkDetectShape);

/**
 * 解の形の種類・先頭の係数・符号の並びを取り出せることを確かめる。
 */
function checkDetectShape(): void {
  expect(templateOf("x^2-x-6=0")).toMatchObject({
    typeId: "quadraticEquation",
    conditions: ["integer"],
    shape: { variable: "x", kind: "general", leadingNotOne: false, signs: "+--" },
  });
  expect(templateOf("x^2-6x+9=0").shape).toMatchObject({ kind: "double-root", signs: "+-+" });
  expect(templateOf("x^2-9=0").shape).toMatchObject({ kind: "difference-of-squares", signs: "+-" });
  expect(templateOf("x^2-3x=0").shape).toMatchObject({ kind: "no-constant", signs: "+-" });
  expect(templateOf("2x^2-2x-12=0").shape).toMatchObject({ kind: "general", leadingNotOne: true });
  expect(templateOf("-x^2+x+6=0").shape).toMatchObject({ kind: "general", signs: "-++" });
  expect(templateOf("t^2-t-6=0").shape).toMatchObject({ variable: "t" });
}

test("detect uses the basic default parameters", checkDetectParameters);

/**
 * 判定した雛形のパラメータが基礎の既定の範囲であることを確かめる。
 */
function checkDetectParameters(): void {
  const template = templateOf("x^2-x-6=0");
  expect(template.parameters).toEqual(quadraticEquation.defaultParameters(template, "basic"));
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
 * 整数解にならない・右辺が0でない・括弧つき・2次でない・複数変数などを判定しないことを確かめる。
 */
function checkDetectRejects(): void {
  const rejected = [
    "x^2-2=0",
    "x^2+1=0",
    "2x^2+x-1=0",
    "x^2=4",
    "x^2-x=6",
    "x^2-x-6",
    "3x+5=11",
    "(x-3)(x+2)=0",
    "x^2=0",
    "x^3-x=0",
    "x^2+y=0",
    "\\frac{1}{2}x^2-2=0",
    "\\begin{cases}x+y=3\\\\x-y=1\\end{cases}",
  ];
  for (const latex of rejected) {
    expect(quadraticEquation.detect(stmt(latex)), latex).toBeNull();
  }
}

// --------------------
// 生成
// --------------------

/** 1000シードの生成テストの対象（起点・難易度・シード数） */
const SEED_CASES: ReadonlyArray<readonly [string, Difficulty, number]> = ORIGINS.flatMap(expandOrigin);

/**
 * 起点を、難易度ごとの生成テストの対象に広げる。
 * 解が小さい数に限られる形（`x^2-3x=0`）は、基礎だけを対象にする。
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
  const difficulties = origin === "x^2-3x=0" ? DIFFICULTIES.slice(0, 1) : DIFFICULTIES;
  const cases: Array<readonly [string, Difficulty, number]> = [];
  for (const difficulty of difficulties) cases.push([origin, difficulty, seeds]);
  return cases;
}

test.each(SEED_CASES)("seeds all verify: %s (%s, %i seeds)", checkSeeds);

/**
 * どのシードでも1問作れ、検算を通り、不自然な形がなく、指定の難易度と一致し、
 * 答えが小さい順の整数で上限内、形が起点と同じ（重解は1つだけ）であることを確かめる。
 *
 * @param origin 起点の問題
 * @param difficulty 難易度
 * @param seeds 試すシードの数
 */
function checkSeeds(origin: string, difficulty: Difficulty, seeds: number): void {
  const template = templateOf(origin);
  const expectedCount = template.shape.kind === "double-root" ? 1 : 2;
  for (let seed = 0; seed < seeds; seed += 1) {
    const result = run(template, difficulty, seed);
    expect(result.candidates, `${origin} seed ${seed}`).toHaveLength(1);
    const [candidate] = result.candidates;
    const { problemLatex, answerLatex } = candidate!;
    expect(quadraticEquation.verify(problemLatex, answerLatex, undefined)).toBe(true);
    expect(hasUnnaturalLatex(problemLatex)).toBe(false);
    expect(hasUnnaturalLatex(answerLatex)).toBe(false);
    expect(quadraticEquation.difficultyOf(problemLatex)).toBe(difficulty);
    expect(answerLatex).toMatch(/^x=-?\d+(,\\ -?\d+)?$/);
    const roots = rootsOf(answerLatex);
    expect(roots).toHaveLength(expectedCount);
    expect(roots).toEqual([...roots].sort(compareNumbers));
    expect(new Set(roots).size).toBe(roots.length);
    for (const root of roots) expect(Math.abs(root)).toBeLessThanOrEqual(ROOT_LIMIT[difficulty]);
    expect(quadraticEquation.detect(stmt(problemLatex))?.shape).toEqual(template.shape);
  }
}

/**
 * 数を小さい順に並べる比較関数。
 *
 * @param left 数
 * @param right 数
 * @returns left が小さければ負
 */
function compareNumbers(left: number, right: number): number {
  return left - right;
}

test("keeps the form, the sign pattern and the leading coefficient", checkForms);

/**
 * 問題の書き方（項の並び・符号・先頭の係数）が起点どおりになることを確かめる。
 */
function checkForms(): void {
  for (const candidate of run(templateOf("x^2-x-6=0"), "standard", 1, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^x\^2-\d*x-\d+=0$/);
  }
  for (const candidate of run(templateOf("x^2-6x+9=0"), "standard", 2, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^x\^2-\d+x\+\d+=0$/);
  }
  for (const candidate of run(templateOf("x^2-9=0"), "standard", 3, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^x\^2-\d+=0$/);
  }
  for (const candidate of run(templateOf("x^2-3x=0"), "basic", 4, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^x\^2-\d*x=0$/);
  }
  for (const candidate of run(templateOf("2x^2-2x-12=0"), "standard", 5, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^\d+x\^2-\d+x-\d+=0$/);
  }
  for (const candidate of run(templateOf("-x^2+x+6=0"), "standard", 6, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^-x\^2\+\d*x\+\d+=0$/);
  }
  for (const candidate of run(templateOf("t^2-t-6=0"), "basic", 7, 4).candidates) {
    expect(candidate.problemLatex).toMatch(/^t\^2/);
    expect(candidate.answerLatex).toMatch(/^t=/);
  }
}

test("a double root appears once in the answer", checkDoubleRootAnswer);

/**
 * 重解は答えに1回だけ現れ、整形でも同じ値を2回書かないことを確かめる。
 */
function checkDoubleRootAnswer(): void {
  for (const candidate of run(templateOf("x^2-6x+9=0"), "basic", 1, 4).candidates) {
    expect(candidate.answerLatex).toMatch(/^x=-?\d+$/);
  }
  expect(formatAnswer([{ variable: "x", values: [rational(3)] }])).toBe("x=3");
}

test("generate draws numbers from the customized ranges", checkCustomRange);

/**
 * 調整した範囲（係数2〜3、解の絶対値1〜3）だけから数が選ばれることを確かめる。
 */
function checkCustomRange(): void {
  const template: SimilarTemplate = {
    ...templateOf("2x^2-2x-12=0"),
    parameters: [
      { key: "coefficient", label: "係数", min: 2, max: 3, excludeZero: true },
      { key: "constant", label: "解", min: 1, max: 3, excludeZero: true },
    ],
  };
  let produced = 0;
  for (let seed = 0; seed < 100; seed += 1) {
    const result = generateVariants({
      definition: quadraticEquation,
      template,
      difficulty: "advanced",
      count: 1,
      seed,
      excludeKeys: new Set(),
    });
    for (const candidate of result.candidates) {
      produced += 1;
      for (const root of rootsOf(candidate.answerLatex)) {
        expect(Math.abs(root)).toBeLessThanOrEqual(3);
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
    ...templateOf("x^2-x-6=0"),
    parameters: [
      { key: "coefficient", label: "係数", min: 2, max: 3, excludeZero: true },
      { key: "constant", label: "解", min: 9, max: 3, excludeZero: true },
    ],
  };
  const result = generateVariants({
    definition: quadraticEquation,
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
  const template = templateOf("x^2-x-6=0");
  const rng = { nextInt: fixedInt };
  expect(quadraticEquation.generate({ ...template, typeId: "linearEquation" }, "basic", rng)).toBeNull();
  expect(
    quadraticEquation.generate(
      { ...template, shape: { ...template.shape, skeleton: "not json" } },
      "basic",
      rng,
    ),
  ).toBeNull();
  expect(
    quadraticEquation.generate({ ...template, shape: { ...template.shape, kind: "unknown" } }, "basic", rng),
  ).toBeNull();
  expect(quadraticEquation.generate({ ...template, parameters: [] }, "basic", rng)).toBeNull();
}

// --------------------
// 検算
// --------------------

test("quadratic answers are ascending and double roots appear once", checkVerifyAccepts);

/**
 * 小さい順の答えと、重解を1回だけ書いた答えを受け入れ、順序違いを受け入れないことを確かめる。
 */
function checkVerifyAccepts(): void {
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ 3", undefined)).toBe(true);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=3,\\ -2", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-6x+9=0", "x=3", undefined)).toBe(true);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ 3", [rational(-2), rational(3)])).toBe(true);
  expect(quadraticEquation.verify("x^2-6x+9=0", "x=3", [rational(3)])).toBe(true);
  expect(quadraticEquation.verify("x^2-3x=0", "x=0,\\ 3", undefined)).toBe(true);
  expect(quadraticEquation.verify("x^2-9=0", "x=-3,\\ 3", undefined)).toBe(true);
  expect(quadraticEquation.verify("2x^2=x+1", "x=-\\frac{1}{2},\\ 1", undefined)).toBe(true);
  expect(quadraticEquation.verify("t^2-t-6=0", "t=-2,\\ 3", undefined)).toBe(true);
}

test("verify checks the number of roots", checkVerifyCount);

/**
 * 解の個数が、判別式から決まる個数と違う答えを受け入れないことを確かめる。
 */
function checkVerifyCount(): void {
  expect(quadraticEquation.verify("x^2-x-6=0", "x=3", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-6x+9=0", "x=3,\\ 3", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-6x+9=0", "x=3,\\ 4", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2+1=0", "x=1", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ 3,\\ 4", undefined)).toBe(false);
}

test("verify rejects wrong, ill-formed and degenerate input", checkVerifyRejects);

/**
 * 解でない値・形の違う答え・2次でない方程式・変数が違う答え・解析できない入力を false にすることを確かめる。
 */
function checkVerifyRejects(): void {
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ 4", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "y=-2,\\ 3", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ y=3", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "-2,\\ 3", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=", undefined)).toBe(false);
  expect(quadraticEquation.verify("3x+5=11", "x=2", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2=x^2+3", "x=1", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^3-x=0", "x=0,\\ 1", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2+y=0", "x=0", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6", "x=-2,\\ 3", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-x-=0", "x=-2,\\ 3", undefined)).toBe(false);
  expect(
    quadraticEquation.verify("\\begin{cases}x+y=3\\\\x-y=1\\end{cases}", "x=2", undefined),
  ).toBe(false);
}

test("verify rejects a mismatching internal answer", checkVerifyInternal);

/**
 * 内部の答えと食い違う・個数や型が違う場合を受け入れないことを確かめる。
 */
function checkVerifyInternal(): void {
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ 3", [rational(-2), rational(4)])).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ 3", [rational(3), rational(-2)])).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ 3", [rational(-2)])).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ 3", "x=-2,\\ 3")).toBe(false);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ 3", [-2, 3])).toBe(false);
}

// --------------------
// 難易度・重複判定
// --------------------

test("difficultyOf follows the largest number", checkDifficultyRules);

/**
 * 式に書かれた数の絶対値の最大による難易度の分け方を確かめる。
 */
function checkDifficultyRules(): void {
  expect(quadraticEquation.difficultyOf("x^2-x-6=0")).toBe("basic");
  expect(quadraticEquation.difficultyOf("x^2-6x+9=0")).toBe("basic");
  expect(quadraticEquation.difficultyOf("x^2-x-20=0")).toBe("basic");
  expect(quadraticEquation.difficultyOf("x^2-x-21=0")).toBe("standard");
  expect(quadraticEquation.difficultyOf("x^2-60=0")).toBe("standard");
  expect(quadraticEquation.difficultyOf("x^2-61=0")).toBe("advanced");
  expect(quadraticEquation.difficultyOf("x^2-")).toBe("advanced");
}

test("canonicalKey identifies the same equation", checkCanonicalKey);

/**
 * 同じ方程式は同じキー、違う方程式は違うキーになることを確かめる。
 */
function checkCanonicalKey(): void {
  const a = quadraticEquation.canonicalKey("x^2-x-6=0");
  expect(quadraticEquation.canonicalKey("x ^ 2 - x - 6 = 0")).toBe(a);
  expect(quadraticEquation.canonicalKey("x^2-x-7=0")).not.toBe(a);
  expect(quadraticEquation.canonicalKey("x^2-")).toBe("x^2-");
}
