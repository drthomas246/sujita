import type { MathNode, Statement } from "../ast";
import { formatAnswer, formatEquation, formatNode } from "../latex-format";
import { parseAnswerLatex, parseLatex } from "../latex-parser";
import { coefficient, degree, toPolynomial, variables } from "../polynomial";
import type {
  Difficulty,
  GeneratedProblem,
  ParameterRange,
  ProblemTypeDefinition,
  SimilarTemplate,
} from "../problem-type";
import type { Rng } from "../rng";
import { compare, equals, isRationalValue, rational } from "../rational";
import type { Rational } from "../rational";
import {
  collectVariables,
  containsParen,
  discriminantSign,
  exactIntegerSqrt,
  fitQuadratic,
  formatQuadratic,
  integerOf,
  maxNumber,
  sideDifference,
  valuesOfEquation,
} from "./equation-support";
import {
  COEFFICIENT_KEY,
  coefficientAndConstantRanges,
  CONSTANT_KEY,
  drawNumber,
  FACTORED_ADVANCED_MIN,
  FACTORED_STANDARD_MIN,
  findRange,
  MAX_DRAW_TRIES,
  noAnswerConditions,
  NUMBER_LIMIT,
} from "./parameter-support";

// --------------------
// 型定義
// --------------------

/** 解の形の種類 */
type EquationKind = "general" | "double-root" | "difference-of-squares" | "no-constant";

/** 雛形に持たせる、生成に使う形。数の大きさは持たず、有無と符号だけを持つ */
type Skeleton = {
  /** x^2 の係数の絶対値が1（書かない）か */
  leadUnit: boolean;
  /** x^2 の係数が負か */
  aNegative: boolean;
  /** x の項が負か */
  bNegative: boolean;
  /** 定数項が負か */
  cNegative: boolean;
};

/** 雛形から読み出した、生成に使う形 */
type ReadShape = {
  variable: string;
  kind: EquationKind;
  skeleton: Skeleton;
};

/** 生成に使う数の範囲 */
type NumberRanges = {
  coefficient: ParameterRange;
  constant: ParameterRange;
};

// --------------------
// 定数
// --------------------

/** 定数のパラメータの表示名 */
const CONSTANT_LABEL = "解の絶対値";

/** 解の形の種類の一覧 */
const EQUATION_KINDS: readonly EquationKind[] = [
  "general",
  "double-root",
  "difference-of-squares",
  "no-constant",
];

// --------------------
// パラメータ・雛形の読み書き
// --------------------

/**
 * 雛形のパラメータから、係数・解の絶対値の範囲を取り出す。
 *
 * @param template 雛形
 * @returns 範囲。どちらかが欠けていれば null
 */
function readRanges(template: SimilarTemplate): NumberRanges | null {
  const coefficientRange = findRange(template, COEFFICIENT_KEY);
  const constantRange = findRange(template, CONSTANT_KEY);
  if (coefficientRange === null || constantRange === null) return null;
  return { coefficient: coefficientRange, constant: constantRange };
}

/**
 * 値が生成用の形かを判定する。
 *
 * @param value 調べる値
 * @returns 生成用の形なら true
 */
function isSkeleton(value: unknown): value is Skeleton {
  const record = value as Record<string, unknown> | null;
  return (
    typeof record === "object" &&
    record !== null &&
    typeof record.leadUnit === "boolean" &&
    typeof record.aNegative === "boolean" &&
    typeof record.bNegative === "boolean" &&
    typeof record.cNegative === "boolean"
  );
}

/**
 * 値が解の形の種類かを判定する。
 *
 * @param value 調べる値
 * @returns 解の形の種類なら true
 */
function isEquationKind(value: unknown): value is EquationKind {
  return EQUATION_KINDS.includes(value as EquationKind);
}

/**
 * 雛形の shape を生成用の形として読み出す。
 *
 * @param template 雛形
 * @returns 読み出した形。型が違う・内容が不正なら null
 */
function readShape(template: SimilarTemplate): ReadShape | null {
  if (template.typeId !== "quadraticEquation") return null;
  const { variable, kind, skeleton } = template.shape;
  if (typeof variable !== "string" || typeof skeleton !== "string" || !isEquationKind(kind)) {
    return null;
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(skeleton);
  } catch {
    return null;
  }
  return isSkeleton(parsed) ? { variable, kind, skeleton: parsed } : null;
}

// --------------------
// 生成
// --------------------

/**
 * 解の形の種類に従って、符号つきの解を選ぶ。解の和・積の符号が、雛形の x の項・定数項の符号に合うようにする。
 *
 * @param shape 読み出した形
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 重なりのない解の並び（重解は1つ）。使えない組になったら null
 */
function drawRoots(shape: ReadShape, ranges: NumberRanges, rng: Rng): number[] | null {
  const { skeleton } = shape;
  const lead = skeleton.aNegative ? -1 : 1;
  // 解の和の符号 = -(a の符号) × (x の項の符号)、積の符号 = (a の符号) × (定数項の符号)
  const sumSign = skeleton.bNegative ? lead : -lead;
  const productSign = skeleton.cNegative ? -lead : lead;
  const u = drawNumber(ranges.constant, rng);
  switch (shape.kind) {
    case "double-root":
      return [sumSign * u];
    case "difference-of-squares":
      return [-u, u];
    case "no-constant":
      return [0, sumSign * u];
    case "general": {
      const v = drawNumber(ranges.constant, rng);
      if (u === v) return null;
      if (productSign > 0) return [sumSign * u, sumSign * v];
      // 異符号: 絶対値の大きいほうが和の符号を持つ
      return [sumSign * Math.max(u, v), -sumSign * Math.min(u, v)];
    }
  }
}

/**
 * 解の絶対値が、難易度の上限内かを判定する。
 *
 * @param roots 解の並び
 * @param difficulty 難易度
 * @returns 上限内なら true
 */
function withinRootLimit(roots: readonly number[], difficulty: Difficulty): boolean {
  for (const root of roots) {
    if (Math.abs(root) > NUMBER_LIMIT[difficulty]) return false;
  }
  return true;
}

/**
 * 解を1組選び、`a(x-r1)(x-r2)=0` を展開して問題にする。
 *
 * @param shape 読み出した形
 * @param ranges 数の範囲
 * @param difficulty 難易度
 * @param rng 乱数
 * @returns 未検算の問題。この組が使えなければ null
 */
function tryOnce(
  shape: ReadShape,
  ranges: NumberRanges,
  difficulty: Difficulty,
  rng: Rng,
): GeneratedProblem | null {
  const roots = drawRoots(shape, ranges, rng);
  if (roots === null || !withinRootLimit(roots, difficulty)) return null;
  const k = shape.skeleton.leadUnit ? 1 : drawNumber(ranges.coefficient, rng);
  const a = shape.skeleton.aNegative ? -k : k;
  const [first, second] = roots as [number, number | undefined];
  const sum = first + (second ?? first);
  const product = first * (second ?? first);
  const quadratic = { a, b: -a * sum, c: a * product };
  const values = [...roots].sort(compareNumbers).map(toRational);
  return {
    problemLatex: formatEquation(formatQuadratic(quadratic, shape.variable), "0"),
    answerLatex: formatAnswer([{ variable: shape.variable, values }]),
    internalAnswer: values,
  };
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

/**
 * 整数を有理数にする。
 *
 * @param value 整数
 * @returns 有理数
 */
function toRational(value: number): Rational {
  return rational(value);
}

/**
 * 1問作る。解を先に選び、数は雛形のパラメータの範囲から選ぶ。第1段階では整数解だけを作る。
 * 条件に合う組が出るまで引き直す。
 *
 * @param template 雛形
 * @param difficulty 難易度（解の絶対値の上限に使う）
 * @param rng 乱数
 * @returns 未検算の問題。作れなければ null
 */
function generate(
  template: SimilarTemplate,
  difficulty: Difficulty,
  rng: Rng,
): GeneratedProblem | null {
  const shape = readShape(template);
  if (shape === null) return null;
  const ranges = readRanges(template);
  if (ranges === null) return null;
  for (let tries = 0; tries < MAX_DRAW_TRIES; tries += 1) {
    const generated = tryOnce(shape, ranges, difficulty, rng);
    if (generated !== null) return generated;
  }
  return null;
}

// --------------------
// 検算
// --------------------

/**
 * 答えを、変数1つへの代入の並び `x=r1,\ r2` として読む。
 *
 * @param answerLatex 答えの LaTeX
 * @param variable 問題の変数名
 * @returns 値の並び。形が違えば null
 */
function readRoots(answerLatex: string, variable: string): Rational[] | null {
  const answer = parseAnswerLatex(answerLatex);
  if (!answer.ok || !("assignments" in answer)) return null;
  const [only] = answer.assignments;
  if (answer.assignments.length !== 1 || only === undefined || only.variable !== variable) {
    return null;
  }
  return only.values;
}

/**
 * 値が、小さい順に並んで重なりがないか判定する。
 *
 * @param values 値の並び
 * @returns 厳密に増えていれば true
 */
function isStrictlyAscending(values: readonly Rational[]): boolean {
  for (let index = 1; index < values.length; index += 1) {
    const previous = values[index - 1];
    const current = values[index];
    if (previous === undefined || current === undefined || compare(previous, current) >= 0) {
      return false;
    }
  }
  return true;
}

/**
 * 答えの各値が方程式を満たすか（`左辺 − 右辺` が0か）判定する。
 *
 * @param left 左辺の式の木
 * @param right 右辺の式の木
 * @param variable 変数名
 * @param values 答えの値
 * @returns すべて満たせば true
 */
function everyRootSatisfies(
  left: MathNode,
  right: MathNode,
  variable: string,
  values: readonly Rational[],
): boolean {
  for (const value of values) {
    const difference = sideDifference(left, right, { [variable]: value });
    if (difference === null || difference.num !== 0n) return false;
  }
  return true;
}

/**
 * 生成器が持つ答え（小さい順の解の並び）が、答えの値と一致するか調べる。
 *
 * @param internalAnswer 生成器が持つ答え
 * @param values 答えの値
 * @returns 一致すれば true
 */
function matchesInternalAnswer(internalAnswer: unknown, values: readonly Rational[]): boolean {
  if (!Array.isArray(internalAnswer) || internalAnswer.length !== values.length) return false;
  for (const [index, expected] of (internalAnswer as unknown[]).entries()) {
    const actual = values[index];
    if (!isRationalValue(expected) || actual === undefined || !equals(expected, actual)) {
      return false;
    }
  }
  return true;
}

/**
 * 問題を解析し直して独立に評価し、各解を代入して成り立つか、解の個数（重解は1個）が判別式と一致するか、
 * 答えが小さい順で重なりがないかを検算する。
 *
 * @param problemLatex 問題の LaTeX
 * @param answerLatex 答えの LaTeX
 * @param internalAnswer 生成器が持つ答え（なければ undefined）
 * @returns 正しければ true。解析できない場合も false
 */
function verify(problemLatex: string, answerLatex: string, internalAnswer: unknown): boolean {
  const problem = parseLatex(problemLatex);
  if (!problem.ok || problem.statement.kind !== "equation") return false;
  const { left, right } = problem.statement;
  const names = new Set<string>();
  collectVariables(left, names);
  collectVariables(right, names);
  const [variable] = [...names];
  if (names.size !== 1 || variable === undefined) return false;
  const differences = valuesOfEquation(left, right, variable);
  const fit = differences === null ? null : fitQuadratic(differences);
  if (fit === null || fit.a.num === 0n) return false;
  const values = readRoots(answerLatex, variable);
  if (values === null || values.length < 1 || values.length > 2 || !isStrictlyAscending(values)) {
    return false;
  }
  const sign = discriminantSign(fit);
  if (sign < 0 || values.length !== (sign > 0 ? 2 : 1)) return false;
  if (!everyRootSatisfies(left, right, variable, values)) return false;
  return internalAnswer === undefined || matchesInternalAnswer(internalAnswer, values);
}

// --------------------
// 難易度・重複判定
// --------------------

/**
 * 問題の LaTeX から難易度を判定する。式に書かれた数の絶対値の最大（展開した係数）で分ける。
 * 61以上 → 発展、21以上 → 標準、それ以外は基礎。
 *
 * @param problemLatex 問題の LaTeX
 * @returns 難易度。読めない形は発展
 */
function difficultyOf(problemLatex: string): Difficulty {
  const parsed = parseLatex(problemLatex);
  if (!parsed.ok || parsed.statement.kind !== "equation") return "advanced";
  const largest = Math.max(maxNumber(parsed.statement.left), maxNumber(parsed.statement.right));
  if (largest >= FACTORED_ADVANCED_MIN) return "advanced";
  return largest >= FACTORED_STANDARD_MIN ? "standard" : "basic";
}

/**
 * 重複判定用の正準キーを作る。解析し直した式を整形した文字列で比べる。
 *
 * @param problemLatex 問題の LaTeX
 * @returns 正準キー。読めない形は LaTeX そのもの
 */
function canonicalKey(problemLatex: string): string {
  const parsed = parseLatex(problemLatex);
  if (!parsed.ok || parsed.statement.kind !== "equation") return problemLatex;
  return `quad:${formatNode(parsed.statement.left)}=${formatNode(parsed.statement.right)}`;
}

// --------------------
// 型の判定
// --------------------

/**
 * 2次方程式の解が、ともに整数かを判定する。
 *
 * @param a 2次の係数
 * @param b 1次の係数
 * @param c 定数項
 * @returns 判別式が平方数で解がともに整数なら true
 */
function hasIntegerRoots(a: number, b: number, c: number): boolean {
  const root = exactIntegerSqrt(b * b - 4 * a * c);
  if (root === null) return false;
  return (-b + root) % (2 * a) === 0 && (-b - root) % (2 * a) === 0;
}

/**
 * 係数から解の形の種類を決める。
 *
 * @param a 2次の係数
 * @param b 1次の係数
 * @param c 定数項
 * @returns 種類。解が1つに潰れる `ax^2=0` の形は null
 */
function kindOf(a: number, b: number, c: number): EquationKind | null {
  if (b === 0) return c === 0 ? null : "difference-of-squares";
  if (c === 0) return "no-constant";
  return b * b - 4 * a * c === 0 ? "double-root" : "general";
}

/**
 * 符号の並び（x^2・x・定数の順。0の項は除く）を文字列にする。
 *
 * @param a 2次の係数
 * @param b 1次の係数
 * @param c 定数項
 * @returns `+--` のような符号の並び
 */
function signsOf(a: number, b: number, c: number): string {
  let signs = a < 0 ? "-" : "+";
  if (b !== 0) signs += b < 0 ? "-" : "+";
  if (c !== 0) signs += c < 0 ? "-" : "+";
  return signs;
}

/**
 * 解析済みの文から元の問題の形を取り出す。
 * 右辺が 0 で、左辺が括弧のない1変数の2次式（整数係数）、解がともに整数のものが対象
 * （第1段階は整数解のみ。重解・x の項や定数項がない形を含む）。
 *
 * @param statement 解析済みの文
 * @returns 雛形。合わなければ null
 */
function detect(statement: Statement): SimilarTemplate | null {
  if (statement.kind !== "equation" || containsParen(statement.left)) return null;
  const { left, right } = statement;
  if (right.kind !== "number" || right.value.num !== 0n) return null;
  const polynomial = toPolynomial(left);
  if (polynomial === null || degree(polynomial) !== 2) return null;
  const [variable] = variables(polynomial);
  if (variables(polynomial).length !== 1 || variable === undefined) return null;
  const a = integerOf(coefficient(polynomial, { [variable]: 2 }));
  const b = integerOf(coefficient(polynomial, { [variable]: 1 }));
  const c = integerOf(coefficient(polynomial, {}));
  if (a === null || b === null || c === null || a === 0 || !hasIntegerRoots(a, b, c)) return null;
  const kind = kindOf(a, b, c);
  if (kind === null) return null;
  const skeleton: Skeleton = {
    leadUnit: Math.abs(a) === 1,
    aNegative: a < 0,
    bNegative: b < 0,
    cNegative: c < 0,
  };
  return {
    typeId: "quadraticEquation",
    shape: {
      variable,
      kind,
      skeleton: JSON.stringify(skeleton),
      leadingNotOne: Math.abs(a) !== 1,
      signs: signsOf(a, b, c),
    },
    parameters: coefficientAndConstantRanges("basic", CONSTANT_LABEL),
    conditions: [],
  };
}

/**
 * 難易度ごとの既定のパラメータ範囲（型定義用）。
 *
 * @param _template 雛形（範囲は難易度だけで決まるため使わない）
 * @param difficulty 難易度
 * @returns パラメータ範囲
 */
function defaultParametersOf(
  _template: SimilarTemplate,
  difficulty: Difficulty,
): ParameterRange[] {
  return coefficientAndConstantRanges(difficulty, CONSTANT_LABEL);
}

/** 二次方程式 */
export const quadraticEquation: ProblemTypeDefinition = {
  id: "quadraticEquation",
  label: "二次方程式",
  keywords: ["解きなさい", "二次方程式", "2次方程式"],
  detect,
  defaultParameters: defaultParametersOf,
  answerConditions: noAnswerConditions,
  generate,
  verify,
  difficultyOf,
  canonicalKey,
};
