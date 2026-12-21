import { createRng } from "./rng";
import type {
  Candidate,
  Difficulty,
  ParameterRange,
  ProblemTypeDefinition,
  SimilarTemplate,
} from "./problem-type";
import { hasUnnaturalLatex } from "./quality";

// --------------------
// 型定義
// --------------------

/** 生成の依頼 */
export type GenerateRequest = {
  definition: ProblemTypeDefinition;
  template: SimilarTemplate;
  difficulty: Difficulty;
  count: number;
  seed: number;
  /** 元の問題・除外済み・採用済みの key */
  excludeKeys: ReadonlySet<string>;
};

/** 生成の結果 */
export type GenerateResult = {
  candidates: Candidate[];
  /** 依頼数に足りなかった数 */
  shortage: number;
  /** 検算で落ちた数（検算が例外を出した場合を含む） */
  rejectedByVerify: number;
};

// --------------------
// 定数
// --------------------

/** 1候補あたりの試行回数の上限 */
export const MAX_ATTEMPTS_PER_CANDIDATE = 200;

// --------------------
// 補助関数
// --------------------

/**
 * 2つのパラメータ範囲の並びが同じか判定する。
 *
 * @param a 比べる範囲の並び
 * @param b 比べる範囲の並び
 * @returns 同じなら true
 */
function sameParameters(
  a: readonly ParameterRange[],
  b: readonly ParameterRange[],
): boolean {
  if (a.length !== b.length) return false;
  for (const [index, left] of a.entries()) {
    const right = b[index];
    if (
      right === undefined ||
      left.key !== right.key ||
      left.min !== right.min ||
      left.max !== right.max ||
      left.excludeZero !== right.excludeZero
    ) {
      return false;
    }
  }
  return true;
}

/**
 * 雛形のパラメータが、その難易度の既定から調整されているか判定する。
 *
 * @param definition 型の定義
 * @param template 雛形
 * @param difficulty 難易度
 * @returns 調整されていれば true
 */
function isCustomized(
  definition: ProblemTypeDefinition,
  template: SimilarTemplate,
  difficulty: Difficulty,
): boolean {
  try {
    return !sameParameters(
      template.parameters,
      definition.defaultParameters(template, difficulty),
    );
  } catch {
    return true;
  }
}

// --------------------
// 生成ランナー
// --------------------

/**
 * 類題を生成する。生成→不自然な形（問題・答え）の除外→検算→難易度の一致→重複除去の順に通し、
 * どれかで落ちたら引き直す。ただし雛形のパラメータが難易度の既定から調整されている場合は、
 * 難易度の一致を求めず、候補の難易度は問題から判定し直す。試行は `MAX_ATTEMPTS_PER_CANDIDATE × count` 回で打ち切る。
 *
 * @param request 生成の依頼
 * @returns 採用した候補、不足数、検算で落ちた数
 */
export function generateVariants(request: GenerateRequest): GenerateResult {
  const { definition, template, difficulty, count, seed, excludeKeys } =
    request;
  const rng = createRng(seed);
  const customized = isCustomized(definition, template, difficulty);
  const candidates: Candidate[] = [];
  const usedKeys = new Set<string>();
  let rejectedByVerify = 0;
  const maxAttempts = MAX_ATTEMPTS_PER_CANDIDATE * Math.max(0, count);

  for (
    let attempt = 0;
    attempt < maxAttempts && candidates.length < count;
    attempt += 1
  ) {
    try {
      const generated = definition.generate(template, difficulty, rng);
      if (generated === null) continue;
      const { problemLatex, answerLatex, internalAnswer } = generated;
      // 答えに不自然な形（`1x` など）が出る候補も、問題と同じく除く
      if (hasUnnaturalLatex(problemLatex) || hasUnnaturalLatex(answerLatex)) continue;

      let verified = false;
      try {
        verified = definition.verify(problemLatex, answerLatex, internalAnswer);
      } catch {
        verified = false;
      }
      if (!verified) {
        rejectedByVerify += 1;
        continue;
      }

      const actualDifficulty = definition.difficultyOf(problemLatex);
      if (!customized && actualDifficulty !== difficulty) continue;

      const key = definition.canonicalKey(problemLatex);
      if (excludeKeys.has(key) || usedKeys.has(key)) continue;

      usedKeys.add(key);
      candidates.push({
        problemLatex,
        answerLatex,
        difficulty: customized ? actualDifficulty : difficulty,
        key,
      });
    } catch {
      // 定義側の例外（範囲不正の RangeError を含む）は失敗した試行として数える
      continue;
    }
  }

  return {
    candidates,
    shortage: Math.max(0, count - candidates.length),
    rejectedByVerify,
  };
}
