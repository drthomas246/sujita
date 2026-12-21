import { expect, test } from "vitest";
import type { Statement } from "./ast";
import { detectProblemType } from "./detect";
import type {
  Difficulty,
  ParameterRange,
  ProblemTypeDefinition,
  SimilarTemplate,
} from "./problem-type";
import { noAnswerConditions } from "./types/parameter-support";

// --------------------
// 補助関数
// --------------------

/** 偽の型が返す、固定の元の問題の形 */
const FAKE_TEMPLATE: SimilarTemplate = {
  typeId: "expansion",
  shape: {},
  parameters: [],
  conditions: [],
};

/**
 * 範囲を持たない既定のパラメータ。
 *
 * @returns 空の配列
 */
function noParameters(): ParameterRange[] {
  return [];
}

/**
 * 何も作らない生成関数。
 *
 * @returns 常に null
 */
function generateNothing(): null {
  return null;
}

/**
 * 常に不合格とする検算関数。
 *
 * @returns 常に false
 */
function verifyNothing(): boolean {
  return false;
}

/**
 * 常に基礎と判定する関数。
 *
 * @returns 常に "basic"
 */
function basicOnly(): Difficulty {
  return "basic";
}

/**
 * 入力をそのまま正準キーにする関数。
 *
 * @param problemLatex 問題の LaTeX
 * @returns 同じ文字列
 */
function sameKey(problemLatex: string): string {
  return problemLatex;
}

/**
 * 常に一致する偽の型定義を作る。
 *
 * @param id 型の識別子（実在の識別子から借りる）
 * @param keywords 絞り込みに使う語
 * @returns 偽の型定義
 */
function fakeDefinition(
  id: "expansion" | "factoring",
  keywords: readonly string[],
): ProblemTypeDefinition {
  return {
    id,
    label: "偽の型",
    keywords,
    detect: matchAlways,
    defaultParameters: noParameters,
    answerConditions: noAnswerConditions,
    generate: generateNothing,
    verify: verifyNothing,
    difficultyOf: basicOnly,
    canonicalKey: sameKey,
  };
}

/**
 * どの文にも一致する判定関数。
 *
 * @param _statement 解析済みの文（使わない）
 * @returns 固定の元の問題の形
 */
function matchAlways(_statement: Statement): SimilarTemplate {
  return FAKE_TEMPLATE;
}

/**
 * 判定中に例外を投げる判定関数。
 *
 * @param _statement 解析済みの文（使わない）
 * @returns 返らない
 */
function throwAlways(_statement: Statement): SimilarTemplate {
  throw new Error("判定に失敗");
}

/**
 * 結果から、見つかった型の識別子の並びを取り出す。
 *
 * @param result 判定結果
 * @returns 識別子の並び。未対応なら空
 */
function idsOf(result: ReturnType<typeof detectProblemType>): string[] {
  return result.status === "detected" ? result.options.map(pickId) : [];
}

/**
 * 選択肢から型の識別子を取り出す。
 *
 * @param option 選択肢
 * @returns 識別子
 */
function pickId(option: { definition: ProblemTypeDefinition }): string {
  return option.definition.id;
}

// --------------------
// 本物の7型
// --------------------

test("keyword resolves expansion vs plain expression", checkExpansionKeyword);

/** 「展開」の語で展開に絞られることを確かめる。 */
function checkExpansionKeyword(): void {
  const r = detectProblemType("(x+3)(x-5)", "次の式を展開しなさい。");
  expect(r).toMatchObject({
    status: "detected",
    options: [{ definition: { id: "expansion" } }],
  });
  expect(idsOf(r)).toHaveLength(1);
}

test("keyword resolves factoring", checkFactoringKeyword);

/** 「因数分解」の語で因数分解に絞られることを確かめる。 */
function checkFactoringKeyword(): void {
  expect(detectProblemType("x^2-9", "因数分解しなさい")).toMatchObject({
    options: [{ definition: { id: "factoring" } }],
  });
}

test(
  "x^2-9 without keywords is a single factoring option",
  checkNoKeywordFactoring,
);

/** 語がなくても、実際の7型では因数分解の1件になることを確かめる。 */
function checkNoKeywordFactoring(): void {
  expect(idsOf(detectProblemType("x^2-9", ""))).toEqual(["factoring"]);
}

test("detected option carries the template", checkTemplate);

/** 選択肢に元の問題の形が付くことを確かめる。 */
function checkTemplate(): void {
  const r = detectProblemType("3x+5=11", "");
  expect(r.status).toBe("detected");
  if (r.status === "detected") {
    const first = r.options[0];
    expect(first?.template.typeId).toBe(first?.definition.id);
  }
}

test("unsupported", checkUnsupported);

/** 解析できない式と、どの型にも合わない式が未対応になることを確かめる。 */
function checkUnsupported(): void {
  expect(detectProblemType("\\sin x", "")).toMatchObject({
    status: "unsupported",
    reason: "parse",
  });
  expect(detectProblemType("x^3+1=0", "")).toMatchObject({
    status: "unsupported",
    reason: "no-matching-type",
  });
}

test("unsupported results carry a Japanese detail", checkDetail);

/** 未対応の結果に空でない説明が付くことを確かめる。 */
function checkDetail(): void {
  const r = detectProblemType("x^3+1=0", "");
  expect(r.status === "unsupported" && r.detail.length).toBeGreaterThan(0);
}

// --------------------
// 注入した偽の型
// --------------------

test("ambiguous without keywords returns multiple options", checkAmbiguous);

/** 語がなく同じ式に複数の型が合うと、すべて返ることを確かめる。 */
function checkAmbiguous(): void {
  const defs = [
    fakeDefinition("expansion", ["展開"]),
    fakeDefinition("factoring", ["因数分解"]),
  ];
  const r = detectProblemType("x^2-9", "", defs);
  expect(idsOf(r)).toEqual(["expansion", "factoring"]);
}

test("keyword in surrounding text narrows to one", checkNarrow);

/** 周りの文の語で1件に絞られることを確かめる。 */
function checkNarrow(): void {
  const defs = [
    fakeDefinition("expansion", ["展開"]),
    fakeDefinition("factoring", ["因数分解"]),
  ];
  const r = detectProblemType("x^2-9", "次の式を因数分解しなさい", defs);
  expect(idsOf(r)).toEqual(["factoring"]);
}

test("keywords matching nothing keep all detected", checkNoNarrowing);

/** どの語にも当たらないときは絞らず全件を返すことを確かめる。 */
function checkNoNarrowing(): void {
  const defs = [
    fakeDefinition("expansion", ["展開"]),
    fakeDefinition("factoring", ["因数分解"]),
  ];
  const r = detectProblemType("x^2-9", "次の式を考えなさい", defs);
  expect(idsOf(r)).toEqual(["expansion", "factoring"]);
}

test("a definition whose detect throws is treated as not matching", checkThrow);

/** 判定が例外を投げる型は、一致しない扱いになることを確かめる。 */
function checkThrow(): void {
  const thrower: ProblemTypeDefinition = {
    ...fakeDefinition("expansion", ["展開"]),
    detect: throwAlways,
  };
  const ok = fakeDefinition("factoring", ["因数分解"]);
  expect(idsOf(detectProblemType("x^2-9", "", [thrower, ok]))).toEqual([
    "factoring",
  ]);
  expect(detectProblemType("x^2-9", "", [thrower])).toMatchObject({
    status: "unsupported",
    reason: "no-matching-type",
  });
}
