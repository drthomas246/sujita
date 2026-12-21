import { expect, test } from "vitest";
import type { Statement } from "../ast";
import { generateVariants } from "../generate-variants";
import { parseLatex } from "../latex-parser";
import type { Difficulty, SimilarTemplate } from "../problem-type";
import { hasUnnaturalLatex } from "../quality";
import { rational } from "../rational";
import { simultaneousEquations } from "./simultaneous-equations";

// --------------------
// 補助関数
// --------------------

/** 起点にする問題（基礎・標準・発展のすべてが作れる形） */
const ORIGINS: readonly string[] = [
  "\\begin{cases}x+y=3\\\\x-y=1\\end{cases}",
  "\\begin{cases}2x+3y=12\\\\x-y=1\\end{cases}",
  "\\begin{cases}-x+2y=4\\\\3x-y=-1\\end{cases}",
  "\\begin{cases}a+b=5\\\\2a-3b=0\\end{cases}",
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
  const template = simultaneousEquations.detect(stmt(latex));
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
    definition: simultaneousEquations,
    template: {
      ...template,
      parameters: simultaneousEquations.defaultParameters(template, difficulty),
    },
    difficulty,
    count,
    seed,
    excludeKeys: new Set(),
  });
}

// --------------------
// 判定
// --------------------

test("detect reads the shape of the origin", checkDetectShape);

/**
 * 起点の問題の形（変数名・係数1の変数・負の係数）を取り出せることを確かめる。
 */
function checkDetectShape(): void {
  const first = templateOf(ORIGINS[0] as string);
  expect(first).toMatchObject({
    typeId: "simultaneousEquations",
    conditions: ["integer"],
    shape: { variables: "x,y", unitCoefficients: 4, hasNegativeCoefficient: true },
  });
  expect(templateOf(ORIGINS[1] as string).shape).toMatchObject({
    unitCoefficients: 2,
    hasNegativeCoefficient: true,
  });
  expect(templateOf("\\begin{cases}x+y=3\\\\2x+3y=8\\end{cases}").shape).toMatchObject({
    hasNegativeCoefficient: false,
  });
  expect(templateOf(ORIGINS[3] as string).shape).toMatchObject({ variables: "a,b" });
}

test("detect uses the basic default parameters", checkDetectParameters);

/**
 * 判定した雛形のパラメータが基礎の既定の範囲であることを確かめる。
 */
function checkDetectParameters(): void {
  const template = templateOf(ORIGINS[0] as string);
  expect(template.parameters).toEqual(
    simultaneousEquations.defaultParameters(template, "basic"),
  );
  expect(template.parameters.map(keyOfParameter)).toEqual(["coefficient", "solution"]);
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
 * 式・方程式・3式・変数が3つ・1次でない式・未対応の形は判定しないことを確かめる。
 */
function checkDetectRejects(): void {
  const rejected = [
    "x+y",
    "x+y=3",
    "\\begin{cases}x+y=3\\end{cases}",
    "\\begin{cases}x+y=3\\\\x-y=1\\\\x=2\\end{cases}",
    "\\begin{cases}x+y=3\\\\x+z=1\\end{cases}",
    "\\begin{cases}x=3\\\\2x=6\\end{cases}",
    "\\begin{cases}x^2+y=3\\\\x-y=1\\end{cases}",
    "\\begin{cases}xy=3\\\\x-y=1\\end{cases}",
    "\\begin{cases}y=2x+1\\\\x+y=4\\end{cases}",
    "\\begin{cases}x+y-3=0\\\\x-y=1\\end{cases}",
    "\\begin{cases}x+y=3.5\\\\x-y=1\\end{cases}",
  ];
  for (const latex of rejected) {
    expect(simultaneousEquations.detect(stmt(latex)), latex).toBeNull();
  }
}

// --------------------
// 生成
// --------------------

/** 1000シードの生成テストの対象（起点・難易度・シード数） */
const SEED_CASES: ReadonlyArray<readonly [string, Difficulty, number]> =
  ORIGINS.flatMap(expandOrigin);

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
  const seeds = index < 2 ? 1000 : 300;
  const cases: Array<readonly [string, Difficulty, number]> = [];
  for (const difficulty of DIFFICULTIES) cases.push([origin, difficulty, seeds]);
  return cases;
}

test.each(SEED_CASES)("seeds all verify: %s (%s, %i seeds)", checkSeeds);

/**
 * どのシードでも1問作れ、検算を通り、不自然な形がなく、指定の難易度と一致し、
 * 答えが難易度の上限内の整数で、形が起点と同じであることを確かめる。
 *
 * @param origin 起点の問題
 * @param difficulty 難易度
 * @param seeds 試すシードの数
 */
function checkSeeds(origin: string, difficulty: Difficulty, seeds: number): void {
  const template = templateOf(origin);
  const limit = { basic: 5, standard: 9, advanced: 12 }[difficulty];
  const [first, second] = String(template.shape.variables).split(",") as [string, string];
  const answerPattern = new RegExp(`^${first}=(-?\\d+),\\\\ ${second}=(-?\\d+)$`);
  for (let seed = 0; seed < seeds; seed += 1) {
    const result = run(template, difficulty, seed);
    expect(result.candidates, `${origin} seed ${seed}`).toHaveLength(1);
    const [candidate] = result.candidates;
    const { problemLatex, answerLatex } = candidate!;
    expect(simultaneousEquations.verify(problemLatex, answerLatex, undefined)).toBe(true);
    expect(hasUnnaturalLatex(problemLatex)).toBe(false);
    expect(problemLatex).not.toMatch(/\+-|[^0-9.]0[a-z]|[=+-]1[a-z]/);
    expect(simultaneousEquations.difficultyOf(problemLatex)).toBe(difficulty);
    const match = answerPattern.exec(answerLatex);
    expect(match, answerLatex).not.toBeNull();
    for (const text of [match![1], match![2]]) {
      expect(Math.abs(Number(text))).toBeLessThanOrEqual(limit);
      expect(Number(text)).not.toBe(0);
    }
    expect(simultaneousEquations.detect(stmt(problemLatex))?.shape).toEqual(template.shape);
  }
}

test("keeps the unit coefficients and signs", checkKeepsShape);

/**
 * 係数1の変数と負の係数の位置が起点どおりになることを確かめる。
 */
function checkKeepsShape(): void {
  const origin = "\\begin{cases}2x+3y=12\\\\x-y=1\\end{cases}";
  for (const candidate of run(templateOf(origin), "standard", 1, 20).candidates) {
    expect(candidate.problemLatex).toMatch(
      /^\\begin\{cases\}\d+x\+\d+y=-?\d+\\\\x-y=-?\d+\\end\{cases\}$/,
    );
  }
  const negative = "\\begin{cases}-x+2y=4\\\\3x-y=-1\\end{cases}";
  for (const candidate of run(templateOf(negative), "basic", 2, 20).candidates) {
    expect(candidate.problemLatex).toMatch(
      /^\\begin\{cases\}-x\+\d+y=-?\d+\\\\\d+x-y=-?\d+\\end\{cases\}$/,
    );
  }
}

test("keeps the variable names", checkVariableNames);

/**
 * 変数名が起点どおり（x, y 以外も）になることを確かめる。
 */
function checkVariableNames(): void {
  for (const candidate of run(templateOf(ORIGINS[3] as string), "basic", 3, 20).candidates) {
    expect(candidate.problemLatex).toMatch(/^\\begin\{cases\}a\+b=-?\d+\\\\\d+a-\d+b=-?\d+\\end\{cases\}$/);
    expect(candidate.answerLatex).toMatch(/^a=-?\d+,\\ b=-?\d+$/);
  }
}

test("generate draws numbers from the customized ranges", checkCustomRange);

/**
 * 調整した範囲（係数2〜3、解1〜2）だけから数が選ばれることを確かめる。
 */
function checkCustomRange(): void {
  const template: SimilarTemplate = {
    ...templateOf(ORIGINS[1] as string),
    parameters: [
      { key: "coefficient", label: "係数", min: 2, max: 3, excludeZero: true },
      { key: "solution", label: "解", min: 1, max: 2, excludeZero: true },
    ],
  };
  let produced = 0;
  for (let seed = 0; seed < 100; seed += 1) {
    const result = generateVariants({
      definition: simultaneousEquations,
      template,
      difficulty: "advanced",
      count: 1,
      seed,
      excludeKeys: new Set(),
    });
    for (const candidate of result.candidates) {
      produced += 1;
      const answers = candidate.answerLatex.match(/-?\d+/g) ?? [];
      expect(answers).toHaveLength(2);
      for (const text of answers) {
        expect(Math.abs(Number(text))).toBeGreaterThanOrEqual(1);
        expect(Math.abs(Number(text))).toBeLessThanOrEqual(2);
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
    ...templateOf(ORIGINS[1] as string),
    parameters: [
      { key: "coefficient", label: "係数", min: 9, max: 3, excludeZero: true },
      { key: "solution", label: "解", min: 1, max: 2, excludeZero: true },
    ],
  };
  const result = generateVariants({
    definition: simultaneousEquations,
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
  const template = templateOf(ORIGINS[0] as string);
  const rng = { nextInt: fixedInt };
  expect(
    simultaneousEquations.generate({ ...template, typeId: "linearEquation" }, "basic", rng),
  ).toBeNull();
  expect(
    simultaneousEquations.generate(
      { ...template, shape: { ...template.shape, skeleton: "not json" } },
      "basic",
      rng,
    ),
  ).toBeNull();
  expect(
    simultaneousEquations.generate(
      { ...template, shape: { ...template.shape, skeleton: "[[{\"variable\":\"x\"}],[]]" } },
      "basic",
      rng,
    ),
  ).toBeNull();
  expect(
    simultaneousEquations.generate({ ...template, parameters: [] }, "basic", rng),
  ).toBeNull();
}

// --------------------
// 検算
// --------------------

/** 連立方程式の例（解は x=2, y=1） */
const SYSTEM = "\\begin{cases}x+y=3\\\\x-y=1\\end{cases}";

test("verify accepts correct answers", checkVerifyAccepts);

/**
 * 正しい答えを受け入れることを確かめる。
 */
function checkVerifyAccepts(): void {
  expect(simultaneousEquations.verify(SYSTEM, "x=2,\\ y=1", undefined)).toBe(true);
  expect(
    simultaneousEquations.verify(SYSTEM, "x=2,\\ y=1", { x: rational(2), y: rational(1) }),
  ).toBe(true);
  expect(
    simultaneousEquations.verify(
      "\\begin{cases}2x+3y=12\\\\x-y=1\\end{cases}",
      "x=3,\\ y=2",
      undefined,
    ),
  ).toBe(true);
  expect(
    simultaneousEquations.verify(
      "\\begin{cases}2x+y=1\\\\x-2y=\\frac{1}{2}\\end{cases}",
      "x=\\frac{1}{2},\\ y=0",
      undefined,
    ),
  ).toBe(true);
}

test("verify rejects wrong, ill-formed and singular input", checkVerifyRejects);

/**
 * 誤った答え・形の違う答え・内部の答えとの不一致・解が1組に決まらない連立・解析できない入力を false にすることを確かめる。
 */
function checkVerifyRejects(): void {
  // 解が1組に決まらない
  expect(
    simultaneousEquations.verify(
      "\\begin{cases}x+y=3\\\\2x+2y=6\\end{cases}",
      "x=1,\\ y=2",
      undefined,
    ),
  ).toBe(false);
  expect(
    simultaneousEquations.verify(
      "\\begin{cases}x+y=3\\\\2x+2y=7\\end{cases}",
      "x=1,\\ y=2",
      undefined,
    ),
  ).toBe(false);
  // 誤った答え
  expect(simultaneousEquations.verify(SYSTEM, "x=1,\\ y=2", undefined)).toBe(false);
  expect(simultaneousEquations.verify(SYSTEM, "x=2,\\ y=2", undefined)).toBe(false);
  // 内部の答えとの不一致・型違い
  expect(
    simultaneousEquations.verify(SYSTEM, "x=2,\\ y=1", { x: rational(2), y: rational(2) }),
  ).toBe(false);
  expect(simultaneousEquations.verify(SYSTEM, "x=2,\\ y=1", { x: rational(2) })).toBe(false);
  expect(simultaneousEquations.verify(SYSTEM, "x=2,\\ y=1", "x=2")).toBe(false);
  // 答えの形
  expect(simultaneousEquations.verify(SYSTEM, "x=2", undefined)).toBe(false);
  expect(simultaneousEquations.verify(SYSTEM, "y=1,\\ z=2", undefined)).toBe(false);
  expect(simultaneousEquations.verify(SYSTEM, "x=2,\\ x=2", undefined)).toBe(false);
  expect(simultaneousEquations.verify(SYSTEM, "x=2,\\ y=1,\\ 3", undefined)).toBe(false);
  expect(simultaneousEquations.verify(SYSTEM, "x=2,\\ 3,\\ y=1", undefined)).toBe(false);
  expect(simultaneousEquations.verify(SYSTEM, "2,\\ 1", undefined)).toBe(false);
  expect(simultaneousEquations.verify(SYSTEM, "", undefined)).toBe(false);
  // 問題の形
  expect(simultaneousEquations.verify("x+y=3", "x=2,\\ y=1", undefined)).toBe(false);
  expect(simultaneousEquations.verify("x+y", "x=2,\\ y=1", undefined)).toBe(false);
  expect(
    simultaneousEquations.verify(
      "\\begin{cases}x+y=3\\\\x-y=1\\\\x=2\\end{cases}",
      "x=2,\\ y=1",
      undefined,
    ),
  ).toBe(false);
  expect(
    simultaneousEquations.verify(
      "\\begin{cases}x+y=3\\\\x-z=1\\end{cases}",
      "x=2,\\ y=1",
      undefined,
    ),
  ).toBe(false);
  expect(
    simultaneousEquations.verify(
      "\\begin{cases}xy=2\\\\x-y=1\\end{cases}",
      "x=2,\\ y=1",
      undefined,
    ),
  ).toBe(false);
  expect(
    simultaneousEquations.verify(
      "\\begin{cases}x+y=3\\\\x-=1\\end{cases}",
      "x=2,\\ y=1",
      undefined,
    ),
  ).toBe(false);
}

// --------------------
// 難易度・重複判定
// --------------------

test("difficultyOf follows the largest coefficient or answer", checkDifficultyRules);

/**
 * 係数と解の絶対値の最大による難易度の分け方を確かめる。
 */
function checkDifficultyRules(): void {
  expect(simultaneousEquations.difficultyOf(SYSTEM)).toBe("basic");
  expect(
    simultaneousEquations.difficultyOf("\\begin{cases}2x+3y=12\\\\x-y=1\\end{cases}"),
  ).toBe("basic");
  // 係数が6以上
  expect(
    simultaneousEquations.difficultyOf("\\begin{cases}6x+y=7\\\\x-y=0\\end{cases}"),
  ).toBe("standard");
  // 解が10（x=10, y=1）
  expect(
    simultaneousEquations.difficultyOf("\\begin{cases}x+y=11\\\\x-y=9\\end{cases}"),
  ).toBe("advanced");
  // 解が分数・解が1組に決まらない・読めない形は発展
  expect(
    simultaneousEquations.difficultyOf("\\begin{cases}2x+y=1\\\\x-2y=2\\end{cases}"),
  ).toBe("advanced");
  expect(
    simultaneousEquations.difficultyOf("\\begin{cases}x+y=3\\\\2x+2y=6\\end{cases}"),
  ).toBe("advanced");
  expect(simultaneousEquations.difficultyOf("\\begin{cases}x+")).toBe("advanced");
}

test("canonicalKey identifies the same system", checkCanonicalKey);

/**
 * 同じ連立方程式は同じキー、違うものは違うキーになることを確かめる。
 */
function checkCanonicalKey(): void {
  const a = simultaneousEquations.canonicalKey(SYSTEM);
  expect(
    simultaneousEquations.canonicalKey("\\begin{cases} x + y = 3 \\\\ x - y = 1 \\end{cases}"),
  ).toBe(a);
  expect(
    simultaneousEquations.canonicalKey("\\begin{cases}x+y=3\\\\x-y=2\\end{cases}"),
  ).not.toBe(a);
  expect(
    simultaneousEquations.canonicalKey("\\begin{cases}x-y=1\\\\x+y=3\\end{cases}"),
  ).not.toBe(a);
  expect(simultaneousEquations.canonicalKey("x+")).toBe("x+");
}
