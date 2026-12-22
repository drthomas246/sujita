import { expect, test } from "vitest";
import type { MathNode, Statement } from "../ast";
import { generateVariants } from "../generate-variants";
import { parseLatex } from "../latex-parser";
import type { Difficulty, SimilarTemplate } from "../problem-type";
import { hasUnnaturalLatex } from "../quality";
import { rational } from "../rational";
import { collectVariables } from "./equation-support";
import { linearEquation } from "./linear-equation";

// --------------------
// 補助関数
// --------------------

/** 起点にする問題（基礎・標準・発展のすべてが作れる形） */
const ORIGINS: readonly string[] = [
  "3x+5=11",
  "2x-3=5x+6",
  "2(x-1)=3x+4",
  "\\frac{x}{2}+1=3",
  "\\frac{3}{4}x-2=x+1",
  "6-2x=-4",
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
  const template = linearEquation.detect(stmt(latex));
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
    parameters: linearEquation.defaultParameters(template, difficulty),
  };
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
    definition: linearEquation,
    template: withDefaults(template, difficulty),
    difficulty,
    count,
    seed,
    excludeKeys: new Set(),
  });
}

/**
 * 辺の式に変数が現れるかを調べる。
 *
 * @param node 辺の式の木
 * @param variable 変数名
 * @returns 現れれば true
 */
function containsVariable(node: MathNode, variable: string): boolean {
  const names = new Set<string>();
  collectVariables(node, names);
  return names.has(variable);
}

/**
 * 方程式の両辺それぞれに変数が現れるかを調べる。
 *
 * @param latex 方程式の LaTeX
 * @param variable 変数名
 * @returns [左辺, 右辺] に変数が現れるか
 */
function sidesContain(latex: string, variable: string): [boolean, boolean] {
  const statement = stmt(latex);
  if (statement.kind !== "equation") {
    throw new Error(`方程式ではありません: ${latex}`);
  }
  return [
    containsVariable(statement.left, variable),
    containsVariable(statement.right, variable),
  ];
}

// --------------------
// 判定
// --------------------

test("detect reads the shape of the origin", checkDetectShape);

/**
 * 起点の問題の形（両辺の変数・括弧・分数）を取り出せることを確かめる。
 */
function checkDetectShape(): void {
  expect(templateOf("3x+5=11")).toMatchObject({
    typeId: "linearEquation",
    conditions: ["allowFraction"],
    shape: {
      variable: "x",
      variableOnBothSides: false,
      hasParentheses: false,
      hasFraction: false,
    },
  });
  expect(templateOf("2x-3=5x+6").shape).toMatchObject({
    variableOnBothSides: true,
    hasParentheses: false,
    hasFraction: false,
  });
  expect(templateOf("2(x-1)=3x+4").shape).toMatchObject({
    variableOnBothSides: true,
    hasParentheses: true,
  });
  expect(templateOf("\\frac{x}{2}+1=3").shape).toMatchObject({ hasFraction: true });
  expect(templateOf("\\frac{3}{4}x-2=x+1").shape).toMatchObject({
    hasFraction: true,
    variableOnBothSides: true,
  });
  expect(templateOf("y+3=-2y").shape).toMatchObject({ variable: "y" });
}

test("detect uses the basic default parameters", checkDetectParameters);

/**
 * 判定した雛形のパラメータが基礎の既定の範囲であることを確かめる。
 */
function checkDetectParameters(): void {
  const template = templateOf("3x+5=11");
  expect(template.parameters).toEqual(linearEquation.defaultParameters(template, "basic"));
  expect(template.parameters.map(keyOfParameter)).toEqual(["coefficient", "constant", "denominator"]);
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
 * 式・2次方程式・複数変数・変数が消える方程式・連立方程式・未対応の分数は判定しないことを確かめる。
 */
function checkDetectRejects(): void {
  const rejected = [
    "3x+5",
    "x^2=4",
    "3=5",
    "x+y=3",
    "x+1=x+2",
    "3(x+1)-3x=3",
    "\\frac{x+1}{2}=3",
    "x^2-x=x^2+3",
    "\\begin{cases}x+y=3\\\\x-y=1\\end{cases}",
  ];
  for (const latex of rejected) {
    expect(linearEquation.detect(stmt(latex)), latex).toBeNull();
  }
}

// --------------------
// 生成
// --------------------

/** 1000シードの生成テストの対象（起点・難易度・シード数） */
const SEED_CASES: ReadonlyArray<readonly [string, Difficulty, number]> = ORIGINS.flatMap(
  expandOrigin,
);

/**
 * 起点を、難易度ごとの生成テストの対象に広げる。
 *
 * @param origin 起点の問題
 * @param index 起点の位置
 * @returns 難易度ごとの対象
 */
function expandOrigin(origin: string, index: number): ReadonlyArray<readonly [string, Difficulty, number]> {
  const seeds = index < 3 ? 1000 : 200;
  const cases: Array<readonly [string, Difficulty, number]> = [];
  for (const difficulty of DIFFICULTIES) cases.push([origin, difficulty, seeds]);
  return cases;
}

test.each(SEED_CASES)("seeds all verify: %s (%s, %i seeds)", checkSeeds);

/**
 * どのシードでも1問作れ、検算を通り、不自然な形がなく、指定の難易度と一致し、
 * 答えが難易度の上限内（基礎・標準は整数、発展は分母12以下の分数も可）で、形が起点と同じであることを確かめる。
 *
 * @param origin 起点の問題
 * @param difficulty 難易度
 * @param seeds 試すシードの数
 */
function checkSeeds(origin: string, difficulty: Difficulty, seeds: number): void {
  const template = templateOf(origin);
  const limit = { basic: 5, standard: 9, advanced: 15 }[difficulty];
  for (let seed = 0; seed < seeds; seed += 1) {
    const result = run(template, difficulty, seed);
    expect(result.candidates, `${origin} seed ${seed}`).toHaveLength(1);
    const [candidate] = result.candidates;
    const { problemLatex, answerLatex } = candidate!;
    expect(linearEquation.verify(problemLatex, answerLatex, undefined)).toBe(true);
    expect(hasUnnaturalLatex(problemLatex)).toBe(false);
    expect(problemLatex).not.toMatch(/\+-|[^0-9.]0[a-z]/);
    expect(linearEquation.difficultyOf(problemLatex)).toBe(difficulty);
    const value = answerValue(answerLatex, difficulty);
    expect(Math.abs(value)).toBeLessThanOrEqual(limit);
    expect(value).not.toBe(0);
    expect(linearEquation.detect(stmt(problemLatex))?.shape).toEqual(template.shape);
  }
}

/**
 * 答え `x=…` の値を読む。基礎・標準は整数だけ、発展は分母12以下の分数も受け付ける。
 *
 * @param answerLatex 答えの LaTeX
 * @param difficulty 難易度
 * @returns 答えの値（比較用の近似値）
 */
function answerValue(answerLatex: string, difficulty: Difficulty): number {
  const pattern = difficulty === "advanced" ? /^x=(-?)(?:(\d+)|\\frac\{(\d+)\}\{(\d+)\})$/u : /^x=(-?)(\d+)$/u;
  const match = pattern.exec(answerLatex);
  expect(match, answerLatex).not.toBeNull();
  const [, sign, whole, numerator, denominator] = match!;
  if (denominator !== undefined) expect(Number(denominator)).toBeLessThanOrEqual(12);
  const magnitude = whole !== undefined ? Number(whole) : Number(numerator) / Number(denominator);
  return sign === "-" ? -magnitude : magnitude;
}

test("keeps variable on both sides", checkBothSides);

/**
 * 両辺に変数がある起点からは、両辺に変数が残った問題だけができることを確かめる。
 */
function checkBothSides(): void {
  const template = templateOf("2x-3=5x+6");
  expect(template.shape.variableOnBothSides).toBe(true);
  for (const difficulty of DIFFICULTIES) {
    for (const candidate of run(template, difficulty, 1, 20).candidates) {
      expect(sidesContain(candidate.problemLatex, "x")).toEqual([true, true]);
    }
  }
}

test("keeps variable on one side", checkOneSide);

/**
 * 片側にだけ変数がある起点からは、右辺に変数のない問題ができることを確かめる。
 */
function checkOneSide(): void {
  for (const candidate of run(templateOf("3x+5=11"), "standard", 2, 20).candidates) {
    expect(sidesContain(candidate.problemLatex, "x")).toEqual([true, false]);
    expect(candidate.problemLatex).toMatch(/^\d*x\+\d+=\d+$/);
  }
}

test("keeps parentheses and fractions", checkParenthesesAndFractions);

/**
 * 括弧・分数を持つ起点の形が、生成した問題にも残ることを確かめる。
 */
function checkParenthesesAndFractions(): void {
  for (const candidate of run(templateOf("2(x-1)=3x+4"), "basic", 3, 20).candidates) {
    expect(candidate.problemLatex).toMatch(/^\d+\(x-\d+\)=\d+x\+\d+$/);
  }
  for (const candidate of run(templateOf("\\frac{x}{2}+1=3"), "basic", 4, 20).candidates) {
    expect(candidate.problemLatex).toMatch(/^\\frac\{x\}\{\d+\}\+\d+=\d+$/);
  }
  for (const candidate of run(templateOf("\\frac{3}{4}x-2=x+1"), "advanced", 5, 20).candidates) {
    expect(candidate.problemLatex).toMatch(/^\\frac\{\d+\}\{\d+\}x-\d+=x\+\d+$/);
  }
}

test("keeps the sign pattern and the variable name", checkSignsAndVariable);

/**
 * 符号の並びと変数名が起点どおりになることを確かめる。
 */
function checkSignsAndVariable(): void {
  for (const candidate of run(templateOf("6-2x=-4"), "standard", 6, 20).candidates) {
    expect(candidate.problemLatex).toMatch(/^\d+-\d*x=-\d+$/);
  }
  for (const candidate of run(templateOf("y+3=-2y"), "basic", 7, 20).candidates) {
    expect(candidate.problemLatex).toMatch(/^\d*y\+\d+=-\d*y$/);
    expect(candidate.answerLatex).toMatch(/^y=/);
  }
}

test("without allowFraction the answers stay integers", checkIntegerAnswers);

/**
 * allowFraction を外すと、発展でも答えが整数になることを確かめる。
 */
function checkIntegerAnswers(): void {
  const template: SimilarTemplate = { ...templateOf("3x+5=11"), conditions: [] };
  for (const candidate of run(template, "advanced", 8, 200).candidates) {
    expect(candidate.answerLatex).toMatch(/^x=-?\d+$/);
  }
}

test("allowFraction yields fraction answers only in advanced", checkAllowFraction);

/**
 * allowFraction は発展でだけ効き、分数の答えが現れて検算を通ることを確かめる。
 */
function checkAllowFraction(): void {
  const template: SimilarTemplate = {
    ...templateOf("3x+5=11"),
    conditions: ["allowFraction"],
  };
  const advanced = run(template, "advanced", 9, 40).candidates;
  expect(advanced.some(hasFractionAnswer)).toBe(true);
  for (const candidate of advanced) {
    expect(linearEquation.verify(candidate.problemLatex, candidate.answerLatex, undefined)).toBe(true);
  }
  for (const candidate of run(template, "standard", 9, 30).candidates) {
    expect(candidate.answerLatex).toMatch(/^x=-?\d+$/);
  }
}

/**
 * 答えが分数かを調べる。
 *
 * @param candidate 候補
 * @returns 分数なら true
 */
function hasFractionAnswer(candidate: { answerLatex: string }): boolean {
  return candidate.answerLatex.includes("\\frac");
}

test("positive condition yields positive answers", checkPositive);

/**
 * 条件 positive の問題の答えが正になることを確かめる。
 */
function checkPositive(): void {
  const template: SimilarTemplate = { ...templateOf("2x-3=5x+6"), conditions: ["positive"] };
  const candidates = run(template, "standard", 10, 50).candidates;
  expect(candidates.length).toBeGreaterThan(0);
  for (const candidate of candidates) {
    expect(candidate.answerLatex).toMatch(/^x=\d+$/);
  }
}

test("generate draws numbers from the customized ranges", checkCustomRange);

/**
 * 調整した範囲（係数2〜3、定数1〜3）だけから数が選ばれることを確かめる。
 */
function checkCustomRange(): void {
  const template: SimilarTemplate = {
    ...templateOf("3x+5=11"),
    parameters: [
      { key: "coefficient", label: "係数", min: 2, max: 3, excludeZero: true },
      { key: "constant", label: "定数", min: 1, max: 3, excludeZero: true },
      { key: "denominator", label: "分母", min: 2, max: 3, excludeZero: true },
    ],
  };
  let produced = 0;
  for (let seed = 0; seed < 100; seed += 1) {
    const result = generateVariants({
      definition: linearEquation,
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
    ...templateOf("3x+5=11"),
    parameters: [
      { key: "coefficient", label: "係数", min: 9, max: 3, excludeZero: true },
      { key: "constant", label: "定数", min: 1, max: 2, excludeZero: true },
      { key: "denominator", label: "分母", min: 2, max: 3, excludeZero: true },
    ],
  };
  const result = generateVariants({
    definition: linearEquation,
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
  const template = templateOf("3x+5=11");
  const rng = { nextInt: fixedInt };
  expect(linearEquation.generate({ ...template, typeId: "linearExpression" }, "basic", rng)).toBeNull();
  expect(
    linearEquation.generate({ ...template, shape: { ...template.shape, skeleton: "not json" } }, "basic", rng),
  ).toBeNull();
  expect(
    linearEquation.generate({ ...template, shape: { ...template.shape, skeleton: "{\"left\":[]}" } }, "basic", rng),
  ).toBeNull();
  expect(linearEquation.generate({ ...template, parameters: [] }, "basic", rng)).toBeNull();
}

// --------------------
// 検算
// --------------------

test("verify accepts correct answers", checkVerifyAccepts);

/**
 * 正しい答えを受け入れることを確かめる。
 */
function checkVerifyAccepts(): void {
  expect(linearEquation.verify("3x+5=11", "x=2", undefined)).toBe(true);
  expect(linearEquation.verify("3x+5=11", "x=2", rational(2))).toBe(true);
  expect(linearEquation.verify("2x-3=5x+6", "x=-3", undefined)).toBe(true);
  expect(linearEquation.verify("2(x-1)=3x+4", "x=-6", undefined)).toBe(true);
  expect(linearEquation.verify("\\frac{x}{2}+1=3", "x=4", undefined)).toBe(true);
  expect(linearEquation.verify("2x=1", "x=\\frac{1}{2}", rational(1, 2))).toBe(true);
  expect(linearEquation.verify("y+3=-2y", "y=-1", undefined)).toBe(true);
}

test("verify rejects wrong, ill-formed and degenerate input", checkVerifyRejects);

/**
 * 誤った答え・形の違う答え・内部の答えとの不一致・恒等式や解なし・解析できない入力を false にすることを確かめる。
 */
function checkVerifyRejects(): void {
  // 誤った答え
  expect(linearEquation.verify("3x+5=11", "x=3", undefined)).toBe(false);
  // 内部の答えとの不一致・型違い
  expect(linearEquation.verify("3x+5=11", "x=2", rational(3))).toBe(false);
  expect(linearEquation.verify("3x+5=11", "x=2", "x=2")).toBe(false);
  // 答えの形
  expect(linearEquation.verify("3x+5=11", "y=2", undefined)).toBe(false);
  expect(linearEquation.verify("3x+5=11", "x=2,\\ y=1", undefined)).toBe(false);
  expect(linearEquation.verify("3x+5=11", "x=2,\\ 3", undefined)).toBe(false);
  expect(linearEquation.verify("3x+5=11", "2", undefined)).toBe(false);
  expect(linearEquation.verify("3x+5=11", "", undefined)).toBe(false);
  expect(linearEquation.verify("3x+5=11", "x=", undefined)).toBe(false);
  // 恒等式・解なし
  expect(linearEquation.verify("x+1=x+1", "x=1", undefined)).toBe(false);
  expect(linearEquation.verify("2x+2=2(x+1)", "x=5", undefined)).toBe(false);
  expect(linearEquation.verify("x+1=x+2", "x=1", undefined)).toBe(false);
  // 1次でない・変数が違う・方程式でない・解析できない
  expect(linearEquation.verify("x^2=4", "x=2", undefined)).toBe(false);
  expect(linearEquation.verify("x+y=3", "x=1", undefined)).toBe(false);
  expect(linearEquation.verify("3x+5", "x=2", undefined)).toBe(false);
  expect(linearEquation.verify("\\begin{cases}x+y=3\\\\x-y=1\\end{cases}", "x=2", undefined)).toBe(false);
  expect(linearEquation.verify("3x+=11", "x=2", undefined)).toBe(false);
  expect(linearEquation.verify("3=5", "x=2", undefined)).toBe(false);
}

// --------------------
// 難易度・重複判定
// --------------------

test("difficultyOf follows the largest number", checkDifficultyRules);

/**
 * 式に書かれた数の絶対値の最大による難易度の分け方を確かめる。
 */
function checkDifficultyRules(): void {
  expect(linearEquation.difficultyOf("3x+5=4")).toBe("basic");
  expect(linearEquation.difficultyOf("3x+5=6")).toBe("standard");
  expect(linearEquation.difficultyOf("3x+5=-10")).toBe("advanced");
  expect(linearEquation.difficultyOf("\\frac{x}{4}+5=3")).toBe("basic");
  expect(linearEquation.difficultyOf("3x+")).toBe("advanced");
}

test("canonicalKey identifies the same equation", checkCanonicalKey);

/**
 * 同じ方程式は同じキー、違う方程式は違うキーになることを確かめる。
 */
function checkCanonicalKey(): void {
  const a = linearEquation.canonicalKey("3x+5=11");
  expect(linearEquation.canonicalKey("3 x + 5 = 11")).toBe(a);
  expect(linearEquation.canonicalKey("3x+5=12")).not.toBe(a);
  expect(linearEquation.canonicalKey("11=3x+5")).not.toBe(a);
  expect(linearEquation.canonicalKey("3x+")).toBe("3x+");
}

test("advanced yields fraction answers with the detected conditions", checkDefaultFraction);

/**
 * 判定した雛形の条件のまま発展を選ぶと、分数の答えが現れることを確かめる（仕様5.2「発展で分数」）。
 */
function checkDefaultFraction(): void {
  const advanced = run(templateOf("3x+5=11"), "advanced", 9, 40).candidates;
  expect(advanced.some(hasFractionAnswer)).toBe(true);
}

test("answerConditions lists only the conditions generate reads", checkAnswerConditions);

/**
 * 画面に出す条件が、生成で効くものだけ（分数は発展だけ）であることを確かめる。
 */
function checkAnswerConditions(): void {
  expect(linearEquation.answerConditions("basic")).toEqual(["positive"]);
  expect(linearEquation.answerConditions("standard")).toEqual(["positive"]);
  expect(linearEquation.answerConditions("advanced")).toEqual(["positive", "allowFraction"]);
}
