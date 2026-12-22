import { expect, test } from "vitest";
import {
  generateVariants,
  MAX_ATTEMPTS_PER_CANDIDATE,
  type GenerateRequest,
} from "./generate-variants";
import type {
  Candidate,
  Difficulty,
  ProblemTypeDefinition,
  SimilarTemplate,
} from "./problem-type";
import type { Rng } from "./rng";
import { noAnswerConditions } from "./types/parameter-support";

// --------------------
// テスト用の部品
// --------------------

/** 範囲が正しい雛形 */
const okTemplate: SimilarTemplate = {
  typeId: "linearEquation",
  shape: {},
  parameters: [{ key: "a", label: "a", min: 2, max: 40, excludeZero: true }],
  conditions: [],
};

/** min > max の雛形 */
const impossibleTemplate: SimilarTemplate = {
  ...okTemplate,
  parameters: [{ key: "a", label: "a", min: 5, max: 1, excludeZero: true }],
};

/**
 * 偽の型定義を作る。何も指定しなければ正しい問題を作る。
 *
 * @param overrides 差し替える項目
 * @returns 偽の型定義
 */
function makeDefinition(
  overrides: Partial<ProblemTypeDefinition> = {},
): ProblemTypeDefinition {
  /**
   * 検出は使わないので常に null。
   *
   * @returns 常に null
   */
  function detect(): null {
    return null;
  }

  /**
   * パラメータ範囲から乱数で `ax+3=5` 形式の問題を作る。
   *
   * @param template 雛形
   * @param _difficulty 難易度（使わない）
   * @param rng 乱数
   * @returns 生成した問題
   */
  function generate(
    template: SimilarTemplate,
    _difficulty: Difficulty,
    rng: Rng,
  ) {
    const range = template.parameters[0] ?? { min: 0, max: 0 };
    const a = rng.nextInt(range.min, range.max);
    return {
      problemLatex: `${a}x+3=5`,
      answerLatex: `x=${a}`,
      internalAnswer: a,
    };
  }

  /**
   * 既定の範囲は okTemplate と同じとする。
   *
   * @returns okTemplate のパラメータ
   */
  function defaultParameters(): SimilarTemplate["parameters"] {
    return okTemplate.parameters;
  }

  /**
   * 常に合格とする。
   *
   * @returns 常に true
   */
  function verify(): boolean {
    return true;
  }

  /**
   * 常に基礎とする。
   *
   * @returns 常に基礎
   */
  function difficultyOf(): Difficulty {
    return "basic";
  }

  /**
   * LaTeX そのものを key とする。
   *
   * @param problemLatex 問題の LaTeX
   * @returns 重複判定用の key
   */
  function canonicalKey(problemLatex: string): string {
    return problemLatex;
  }

  return {
    id: "linearEquation",
    label: "偽",
    keywords: [],
    detect,
    defaultParameters,
    answerConditions: noAnswerConditions,
    generate,
    verify,
    difficultyOf,
    canonicalKey,
    ...overrides,
  };
}

/**
 * 既定の依頼に上書きを重ねる。
 *
 * @param overrides 上書きする項目
 * @returns 生成の依頼
 */
function req(overrides: Partial<GenerateRequest> = {}): GenerateRequest {
  return {
    definition: makeDefinition(),
    template: okTemplate,
    difficulty: "basic",
    count: 3,
    seed: 1,
    excludeKeys: new Set<string>(),
    ...overrides,
  };
}

/**
 * 候補から key を取り出す。
 *
 * @param candidate 候補
 * @returns 重複判定用の key
 */
function keyOf(candidate: Candidate): string {
  return candidate.key;
}

// --------------------
// 生成ランナー
// --------------------

/**
 * 同じシードで同じ結果になることを確認する。
 */
function sameSeedTest(): void {
  expect(generateVariants(req({ seed: 1 }))).toEqual(
    generateVariants(req({ seed: 1 })),
  );
}

/**
 * 範囲が作れないとき、打ち切って不足を報告することを確認する。
 */
function shortageTest(): void {
  const r = generateVariants(req({ count: 5, template: impossibleTemplate }));
  expect(r.candidates).toHaveLength(0);
  expect(r.shortage).toBe(5);
}

/**
 * 試行回数が上限で止まることを確認する（generate が null を返し続ける場合）。
 */
function attemptLimitTest(): void {
  let calls = 0;

  /**
   * 呼び出し回数を数えて null を返す。
   *
   * @returns 常に null
   */
  function generateNull(): null {
    calls += 1;
    return null;
  }

  const r = generateVariants(
    req({ count: 4, definition: makeDefinition({ generate: generateNull }) }),
  );
  expect(calls).toBe(MAX_ATTEMPTS_PER_CANDIDATE * 4);
  expect(r.shortage).toBe(4);
}

/**
 * 答えが常に誤りの定義は、検算で全部落ちることを確認する。
 */
function rejectsWrongAnswerTest(): void {
  /**
   * 常に不合格とする。
   *
   * @returns 常に false
   */
  function verifyFalse(): boolean {
    return false;
  }

  const r = generateVariants(
    req({ definition: makeDefinition({ verify: verifyFalse }), count: 3 }),
  );
  expect(r.candidates).toHaveLength(0);
  expect(r.rejectedByVerify).toBeGreaterThan(0);
  expect(r.shortage).toBe(3);
}

/**
 * 検算が例外を出しても落ちずに、検算の不合格として数えることを確認する。
 */
function throwingVerifyTest(): void {
  /**
   * 必ず例外を出す。
   */
  function verifyThrows(): boolean {
    throw new Error("検算が壊れた");
  }

  const r = generateVariants(
    req({ definition: makeDefinition({ verify: verifyThrows }), count: 2 }),
  );
  expect(r.candidates).toHaveLength(0);
  expect(r.rejectedByVerify).toBe(MAX_ATTEMPTS_PER_CANDIDATE * 2);
}

/**
 * generate・difficultyOf・canonicalKey の例外も失敗した試行として扱うことを確認する。
 */
function throwingOthersTest(): void {
  /**
   * 必ず例外を出す。
   */
  function boom(): never {
    throw new Error("壊れた");
  }

  const names = ["generate", "difficultyOf", "canonicalKey"] as const;
  for (const name of names) {
    const r = generateVariants(
      req({ definition: makeDefinition({ [name]: boom }), count: 2 }),
    );
    expect(r.candidates, name).toHaveLength(0);
    expect(r.shortage, name).toBe(2);
  }
}

/**
 * 不自然な形の問題は採用されないことを確認する。
 */
function rejectsUnnaturalTest(): void {
  /**
   * 係数1の問題を返す。
   *
   * @returns 不自然な問題
   */
  function generateUnnatural() {
    return { problemLatex: "1x+3=5", answerLatex: "x=2", internalAnswer: 2 };
  }

  const r = generateVariants(
    req({ definition: makeDefinition({ generate: generateUnnatural }) }),
  );
  expect(r.candidates).toHaveLength(0);
  expect(r.rejectedByVerify).toBe(0);
}

/**
 * 答えに不自然な形がある候補は、検算の前に除かれることを確認する。
 */
function rejectsUnnaturalAnswerTest(): void {
  /**
   * 問題は自然だが、答えに係数1が出る問題を返す。
   *
   * @returns 答えが不自然な問題
   */
  function generateUnnaturalAnswer() {
    return { problemLatex: "2x+3=5", answerLatex: "1x=1", internalAnswer: 1 };
  }

  const r = generateVariants(
    req({ definition: makeDefinition({ generate: generateUnnaturalAnswer }) }),
  );
  expect(r.candidates).toHaveLength(0);
  expect(r.rejectedByVerify).toBe(0);
}

/**
 * 要求した難易度と合わない問題は採用されないことを確認する。
 */
function rejectsDifficultyMismatchTest(): void {
  const r = generateVariants(req({ difficulty: "advanced" }));
  expect(r.candidates).toHaveLength(0);
  expect(r.shortage).toBe(3);
}

/**
 * generate に要求した難易度が渡されることを確認する。
 */
function passesDifficultyTest(): void {
  const seen: Difficulty[] = [];

  /**
   * 渡された難易度を記録して null を返す。
   *
   * @param _template 雛形（使わない）
   * @param difficulty 難易度
   * @returns 常に null
   */
  function generateRecord(
    _template: SimilarTemplate,
    difficulty: Difficulty,
  ): null {
    seen.push(difficulty);
    return null;
  }

  generateVariants(
    req({
      difficulty: "standard",
      count: 1,
      definition: makeDefinition({ generate: generateRecord }),
    }),
  );
  expect(new Set(seen)).toEqual(new Set(["standard"]));
}

/**
 * 候補の key が重複せず、excludeKeys の key が除かれることを確認する。
 */
function excludesKeysAndDuplicatesTest(): void {
  const excluded = new Set(["2x+3=5", "3x+3=5"]);
  const r = generateVariants(req({ count: 10, excludeKeys: excluded }));
  const keys = r.candidates.map(keyOf);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys.some(excluded.has.bind(excluded))).toBe(false);
  expect(r.candidates.length + r.shortage).toBe(10);
}

/**
 * 空きが足りないとき、取れた分だけ返し不足を報告することを確認する。
 */
function partialShortageTest(): void {
  const narrow: SimilarTemplate = {
    ...okTemplate,
    parameters: [{ key: "a", label: "a", min: 2, max: 4, excludeZero: true }],
  };
  const r = generateVariants(req({ template: narrow, count: 5 }));
  expect(r.candidates).toHaveLength(3);
  expect(r.shortage).toBe(2);
}

/**
 * count が 0 のとき何も作らないことを確認する。
 */
function zeroCountTest(): void {
  expect(generateVariants(req({ count: 0 }))).toEqual({
    candidates: [],
    shortage: 0,
    rejectedByVerify: 0,
  });
}

test("same seed gives same candidates", sameSeedTest);
test("stops after the attempt limit and reports shortage", shortageTest);
test("counts null generates as attempts", attemptLimitTest);
test(
  "rejects a candidate whose formatted latex does not re-verify",
  rejectsWrongAnswerTest,
);
test("a throwing verify counts as rejectedByVerify", throwingVerifyTest);
test("throwing definition functions never crash the run", throwingOthersTest);
test("rejects unnatural latex", rejectsUnnaturalTest);
test("rejects unnatural answer latex", rejectsUnnaturalAnswerTest);
test("rejects difficulty mismatch", rejectsDifficultyMismatchTest);
test("passes the requested difficulty to generate", passesDifficultyTest);
test("excludes keys and duplicates", excludesKeysAndDuplicatesTest);
test("returns partial results with shortage", partialShortageTest);
test("count 0 returns empty", zeroCountTest);
test("skips the difficulty guard for customized parameters", customizedAcceptsTest);
test("customized impossible range reports shortage", customizedShortageTest);

/**
 * パラメータが既定から調整されているとき、難易度の不一致で捨てず、
 * 候補の難易度を問題から判定し直すことを確認する。
 */
function customizedAcceptsTest(): void {
  const narrow: SimilarTemplate = {
    ...okTemplate,
    parameters: [{ key: "a", label: "a", min: 2, max: 4, excludeZero: true }],
  };
  const r = generateVariants(
    req({ template: narrow, difficulty: "advanced", count: 3 }),
  );
  expect(r.candidates).toHaveLength(3);
  expect(r.candidates.every(isBasic)).toBe(true);
}

/**
 * 候補の難易度が基礎か判定する。
 *
 * @param candidate 候補
 * @returns 基礎なら true
 */
function isBasic(candidate: Candidate): boolean {
  return candidate.difficulty === "basic";
}

/**
 * 調整された範囲が成り立たない（最小が最大より大きい）とき、止まって不足を報告することを確認する。
 */
function customizedShortageTest(): void {
  const r = generateVariants(
    req({ template: impossibleTemplate, difficulty: "standard", count: 4 }),
  );
  expect(r.candidates).toHaveLength(0);
  expect(r.shortage).toBe(4);
}
