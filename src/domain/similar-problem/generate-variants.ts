import { createRng } from "./rng";
import type {
  Candidate,
  Difficulty,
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
// 生成ランナー
// --------------------

/**
 * 類題を生成する。生成→不自然な形の除外→検算→難易度の一致→重複除去の順に通し、
 * どれかで落ちたら引き直す。試行は `MAX_ATTEMPTS_PER_CANDIDATE × count` 回で打ち切る。
 *
 * @param request 生成の依頼
 * @returns 採用した候補、不足数、検算で落ちた数
 */
export function generateVariants(request: GenerateRequest): GenerateResult {
  const { definition, template, difficulty, count, seed, excludeKeys } =
    request;
  const rng = createRng(seed);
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
      if (hasUnnaturalLatex(problemLatex)) continue;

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

      if (definition.difficultyOf(problemLatex) !== difficulty) continue;

      const key = definition.canonicalKey(problemLatex);
      if (excludeKeys.has(key) || usedKeys.has(key)) continue;

      usedKeys.add(key);
      candidates.push({ problemLatex, answerLatex, difficulty, key });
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
