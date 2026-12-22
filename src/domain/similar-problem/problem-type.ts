import type { Statement } from "./ast";
import type { Rng } from "./rng";

// --------------------
// 型定義
// --------------------

/** 類題の型の識別子 */
export type ProblemTypeId =
  | "integerArithmetic"
  | "linearExpression"
  | "linearEquation"
  | "simultaneousEquations"
  | "expansion"
  | "factoring"
  | "quadraticEquation";

/** 難易度 */
export type Difficulty = "basic" | "standard" | "advanced";

/** 数値パラメータの範囲。数の絶対値の範囲として使い、符号は元の問題の形が決める */
export type ParameterRange = {
  key: string;
  label: string;
  min: number;
  max: number;
  excludeZero: boolean;
};

/** 答えの条件（整数の答えは既定なので条件にしない） */
export type AnswerCondition = "positive" | "allowFraction";

/** 元の問題の形と、生成に使う範囲・条件 */
export type SimilarTemplate = {
  typeId: ProblemTypeId;
  /** 型ごとの「元の問題の形」 */
  shape: Readonly<Record<string, string | number | boolean>>;
  parameters: ParameterRange[];
  conditions: AnswerCondition[];
};

/** 検算を通った類題の候補 */
export type Candidate = {
  problemLatex: string;
  answerLatex: string;
  difficulty: Difficulty;
  /** 重複判定用の正準キー */
  key: string;
};

/** 生成関数が返す未検算の問題 */
export type GeneratedProblem = {
  problemLatex: string;
  answerLatex: string;
  /** 型ごとの内部の答え。verify への入力 */
  internalAnswer: unknown;
};

/** 型ごとの定義。7種類がこのインターフェースを実装する */
export type ProblemTypeDefinition = {
  id: ProblemTypeId;
  /** 例「一次方程式」 */
  label: string;
  /** 例 ["解きなさい", "方程式"] */
  keywords: readonly string[];
  /** 解析済みの文から元の問題の形を取り出す。合わなければ null */
  detect(statement: Statement): SimilarTemplate | null;
  /**
   * 難易度ごとの既定のパラメータ範囲。生成はこの範囲（または先生が調整した範囲）から数を選ぶ。
   * 元の問題の形によらず難易度だけで決まる範囲を返してよい
   */
  defaultParameters(
    template: SimilarTemplate,
    difficulty: Difficulty,
  ): ParameterRange[];
  /**
   * 指定の難易度で、先生が切り替えられる答えの条件（generate が template.conditions から実際に読むものだけ）。
   * 画面はこの並びのチェックだけを出す。読む条件がない型は空を返す
   */
  answerConditions(difficulty: Difficulty): readonly AnswerCondition[];
  /**
   * 指定の難易度で1問作る。数は template.parameters の範囲から選び、
   * 難易度は構造（分数の混入など）だけを決める。作れなければ null
   */
  generate(
    template: SimilarTemplate,
    difficulty: Difficulty,
    rng: Rng,
  ): GeneratedProblem | null;
  /** parser と evaluate だけで検算する */
  verify(
    problemLatex: string,
    answerLatex: string,
    internalAnswer: unknown,
  ): boolean;
  /** 問題の LaTeX から難易度を判定する */
  difficultyOf(problemLatex: string): Difficulty;
  /** 重複判定用の正準キー */
  canonicalKey(problemLatex: string): string;
};
