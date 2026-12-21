import type { Statement } from "./ast";
import { parseLatex } from "./latex-parser";
import type { ProblemTypeDefinition, SimilarTemplate } from "./problem-type";
import { PROBLEM_TYPES } from "./types";

// --------------------
// 型定義
// --------------------

/** 判定できた型と、その元の問題の形 */
export type DetectOption = {
  definition: ProblemTypeDefinition;
  template: SimilarTemplate;
};

/** 型の判定結果。detected は1件なら確定、2件以上なら先生が選ぶ */
export type DetectResult =
  | { status: "detected"; options: DetectOption[] }
  | {
      status: "unsupported";
      reason: "parse" | "no-matching-type";
      detail: string;
    };

// --------------------
// 内部関数
// --------------------

/**
 * 型の判定を試す。判定が例外を投げても一致しない扱いにして、落とさない。
 *
 * @param definition 型定義
 * @param statement 解析済みの文
 * @returns 元の問題の形。合わない・失敗したときは null
 */
function tryDetect(
  definition: ProblemTypeDefinition,
  statement: Statement,
): SimilarTemplate | null {
  try {
    return definition.detect(statement);
  } catch {
    return null;
  }
}

/**
 * 型の語のどれかが周りの文に含まれるかを調べる。
 *
 * @param definition 型定義
 * @param surroundingText 小問・問題本文の文
 * @returns 含まれれば true
 */
function mentionsKeyword(
  definition: ProblemTypeDefinition,
  surroundingText: string,
): boolean {
  for (const keyword of definition.keywords) {
    if (surroundingText.includes(keyword)) {
      return true;
    }
  }
  return false;
}

/**
 * 周りの文に語が含まれる型だけに絞る。1件も残らなければ絞らず全件を返す。
 *
 * @param options 判定できた選択肢（定義の並び順）
 * @param surroundingText 小問・問題本文の文
 * @returns 絞り込み後の選択肢
 */
function narrowByKeywords(
  options: DetectOption[],
  surroundingText: string,
): DetectOption[] {
  const matched: DetectOption[] = [];
  for (const option of options) {
    if (mentionsKeyword(option.definition, surroundingText)) {
      matched.push(option);
    }
  }
  return matched.length > 0 ? matched : options;
}

// --------------------
// 公開関数
// --------------------

/**
 * 小問の最初の数式から類題の型を判定する。
 * 全型の判定を試し、複数残れば周りの文の語で絞る。まだ複数なら全部を返す。
 *
 * @param latex 小問の最初の数式の LaTeX
 * @param surroundingText 数式の周りの文（語での絞り込みに使う）
 * @param definitions 判定する型の一覧（既定は第1段階の7型）
 * @returns 判定結果
 */
export function detectProblemType(
  latex: string,
  surroundingText: string,
  definitions: readonly ProblemTypeDefinition[] = PROBLEM_TYPES,
): DetectResult {
  const parsed = parseLatex(latex);
  if (!parsed.ok) {
    return { status: "unsupported", reason: "parse", detail: parsed.detail };
  }
  const options: DetectOption[] = [];
  for (const definition of definitions) {
    const template = tryDetect(definition, parsed.statement);
    if (template !== null) {
      options.push({ definition, template });
    }
  }
  if (options.length === 0) {
    return {
      status: "unsupported",
      reason: "no-matching-type",
      detail: "この形はまだ類題を作れません",
    };
  }
  return {
    status: "detected",
    options: narrowByKeywords(options, surroundingText),
  };
}
