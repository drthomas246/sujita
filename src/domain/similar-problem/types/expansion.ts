import type { MathNode, Statement } from "../ast";
import { formatNode, formatPolynomial } from "../latex-format";
import { parseAnswerLatex, parseLatex } from "../latex-parser";
import { coefficient, toPolynomial } from "../polynomial";
import type {
  Difficulty,
  GeneratedProblem,
  ParameterRange,
  ProblemTypeDefinition,
  SimilarTemplate,
} from "../problem-type";
import type { Rng } from "../rng";
import { equals, isRationalValue } from "../rational";
import type { Rational } from "../rational";
import {
  collectVariables,
  containsParen,
  fitQuadratic,
  maxNumber,
  valuesOfNode,
} from "./equation-support";
import {
  COEFFICIENT_KEY,
  COEFFICIENT_MIN,
  coefficientAndConstantRanges,
  CONSTANT_KEY,
  drawNumber,
  findRange,
  MAX_DRAW_TRIES,
  noAnswerConditions,
  positiveInteger,
} from "./parameter-support";

// --------------------
// 型定義
// --------------------

/** 公式の種類 */
type FormulaKind = "sum-product" | "square" | "difference-of-squares" | "general";

/** 括弧の中身 `px+q` の形。数の大きさは持たず、x の係数が1か・定数項が負かだけを持つ */
type FactorSkeleton = {
  /** x の係数が1（`x` と書く）か */
  pUnit: boolean;
  /** 定数項が負か */
  qNegative: boolean;
};

/** 雛形から読み出した、生成に使う形 */
type ReadShape = {
  variable: string;
  kind: FormulaKind;
  /** 括弧の中身の形。`square` は1つ、それ以外は2つ */
  factors: FactorSkeleton[];
};

/** 生成に使う数の範囲 */
type NumberRanges = {
  coefficient: ParameterRange;
  constant: ParameterRange;
};

/** 読み取った括弧の中身（数は絶対値） */
type ReadFactor = FactorSkeleton & {
  /** x の係数の絶対値 */
  p: number;
  /** 定数項の絶対値 */
  q: number;
};

// --------------------
// 定数
// --------------------

/** 難易度ごとの、答えの係数の絶対値の上限 */
const ANSWER_LIMIT: Readonly<Record<Difficulty, number>> = {
  basic: 50,
  standard: 162,
  advanced: 450,
};

/** 定数のパラメータの表示名 */
const CONSTANT_LABEL = "定数項の絶対値";

/** 標準と判定する数の絶対値の下限 */
const STANDARD_MIN_NUMBER = 6;

/** 発展と判定する数の絶対値の下限 */
const ADVANCED_MIN_NUMBER = 10;

/** 公式の種類の一覧 */
const FORMULA_KINDS: readonly FormulaKind[] = [
  "sum-product",
  "square",
  "difference-of-squares",
  "general",
];

// --------------------
// 式の木 → 形
// --------------------

/**
 * `x`・`3x` の形から x の係数の絶対値を読む。
 *
 * @param node x の項の式の木
 * @param variable 変数名
 * @returns 係数の絶対値。その形でなければ null
 */
function readXTerm(node: MathNode, variable: string): number | null {
  if (node.kind === "variable") return node.name === variable ? 1 : null;
  if (node.kind !== "mul" || node.factors.length !== 2) return null;
  const [head, tail] = node.factors as [MathNode, MathNode];
  const value = positiveInteger(head);
  if (value === null || value < COEFFICIENT_MIN) return null;
  return tail.kind === "variable" && tail.name === variable ? value : null;
}

/**
 * 括弧の中身 `px+q`・`px-q` を読む（x の項が先で、係数は正）。
 *
 * @param node 括弧の中の式の木
 * @param variable 変数名
 * @returns 読み取った中身。対応しない形は null
 */
function readFactor(node: MathNode, variable: string): ReadFactor | null {
  if (node.kind !== "add" || node.terms.length !== 2) return null;
  const [first, second] = node.terms as [MathNode, MathNode];
  const p = readXTerm(first, variable);
  if (p === null) return null;
  const qNegative = second.kind === "neg";
  const q = positiveInteger(second.kind === "neg" ? second.operand : second);
  return q === null ? null : { p, q, pUnit: p === 1, qNegative };
}

/**
 * 括弧つきの項から、括弧の中身を読む。
 *
 * @param node 式の木（`paren` のはず）
 * @param variable 変数名
 * @returns 読み取った中身。括弧でなければ null
 */
function readParenFactor(node: MathNode, variable: string): ReadFactor | null {
  return node.kind === "paren" ? readFactor(node.inner, variable) : null;
}

/**
 * 2つの括弧の積の公式の種類を決める。
 *
 * @param first 1つ目の括弧の中身
 * @param second 2つ目の括弧の中身
 * @returns 公式の種類
 */
function kindOfProduct(first: ReadFactor, second: ReadFactor): FormulaKind {
  if (first.p === second.p && first.q === second.q && first.qNegative !== second.qNegative) {
    return "difference-of-squares";
  }
  return first.pUnit && second.pUnit ? "sum-product" : "general";
}

/**
 * 式の木から、公式の種類と括弧の中身を読む。
 *
 * @param expr 式の木
 * @param variable 変数名
 * @returns 公式の種類と括弧の中身。展開の形でなければ null
 */
function readExpansion(
  expr: MathNode,
  variable: string,
): { kind: FormulaKind; factors: ReadFactor[] } | null {
  if (expr.kind === "pow") {
    const factor = expr.exponent === 2 ? readParenFactor(expr.base, variable) : null;
    return factor === null ? null : { kind: "square", factors: [factor] };
  }
  if (expr.kind !== "mul" || expr.factors.length !== 2) return null;
  const [head, tail] = expr.factors as [MathNode, MathNode];
  const first = readParenFactor(head, variable);
  const second = readParenFactor(tail, variable);
  if (first === null || second === null) return null;
  return { kind: kindOfProduct(first, second), factors: [first, second] };
}

// --------------------
// パラメータ
// --------------------

/**
 * 雛形のパラメータから、係数・定数項の範囲を取り出す。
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

// --------------------
// 雛形の読み書き
// --------------------

/**
 * 値が括弧の中身の形かを判定する。
 *
 * @param value 調べる値
 * @returns 括弧の中身の形なら true
 */
function isFactorSkeleton(value: unknown): value is FactorSkeleton {
  const record = value as Record<string, unknown> | null;
  return (
    typeof record === "object" &&
    record !== null &&
    typeof record.pUnit === "boolean" &&
    typeof record.qNegative === "boolean"
  );
}

/**
 * 値が公式の種類かを判定する。
 *
 * @param value 調べる値
 * @returns 公式の種類なら true
 */
function isFormulaKind(value: unknown): value is FormulaKind {
  return FORMULA_KINDS.includes(value as FormulaKind);
}

/**
 * 雛形の shape を生成用の形として読み出す。
 *
 * @param template 雛形
 * @returns 読み出した形。型が違う・内容が不正なら null
 */
function readShape(template: SimilarTemplate): ReadShape | null {
  if (template.typeId !== "expansion") return null;
  const { variable, kind, skeleton } = template.shape;
  if (typeof variable !== "string" || typeof skeleton !== "string" || !isFormulaKind(kind)) {
    return null;
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(skeleton);
  } catch {
    return null;
  }
  const record = parsed as Record<string, unknown> | null;
  if (typeof record !== "object" || record === null) return null;
  const { factors } = record;
  const expected = kind === "square" ? 1 : 2;
  if (!Array.isArray(factors) || factors.length !== expected || !factors.every(isFactorSkeleton)) {
    return null;
  }
  return { variable, kind, factors };
}

// --------------------
// 生成
// --------------------

/**
 * 括弧の中身を LaTeX にする。x の係数1は書かない。
 *
 * @param skeleton 括弧の中身の形
 * @param p x の係数の絶対値
 * @param q 定数項の絶対値
 * @param variable 変数名
 * @returns `(2x-1)` の形の LaTeX
 */
function formatFactor(skeleton: FactorSkeleton, p: number, q: number, variable: string): string {
  const x = p === 1 ? variable : `${p}${variable}`;
  return `(${x}${skeleton.qNegative ? "-" : "+"}${q})`;
}

/**
 * 括弧の中身の符号つきの定数項を求める。
 *
 * @param skeleton 括弧の中身の形
 * @param q 定数項の絶対値
 * @returns 符号つきの定数項
 */
function signedConstant(skeleton: FactorSkeleton, q: number): number {
  return skeleton.qNegative ? -q : q;
}

/**
 * x の係数の絶対値を、形に従って選ぶ。係数1の形なら1、そうでなければ範囲から選ぶ。
 *
 * @param skeleton 括弧の中身の形
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns x の係数の絶対値
 */
function drawCoefficient(skeleton: FactorSkeleton, ranges: NumberRanges, rng: Rng): number {
  return skeleton.pUnit ? 1 : drawNumber(ranges.coefficient, rng);
}

/**
 * 公式の種類に従って、数を選んで問題の LaTeX を作る。
 *
 * @param shape 読み出した形
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 問題の LaTeX。使えない組になったら null
 */
function buildProblem(shape: ReadShape, ranges: NumberRanges, rng: Rng): string | null {
  const { variable, kind, factors } = shape;
  const [first, second] = factors as [FactorSkeleton, FactorSkeleton | undefined];
  if (kind === "square") {
    const p = drawCoefficient(first, ranges, rng);
    return `${formatFactor(first, p, drawNumber(ranges.constant, rng), variable)}^2`;
  }
  if (second === undefined) return null;
  if (kind === "difference-of-squares") {
    const p = drawCoefficient(first, ranges, rng);
    const q = drawNumber(ranges.constant, rng);
    return `${formatFactor(first, p, q, variable)}${formatFactor(second, p, q, variable)}`;
  }
  const p1 = drawCoefficient(first, ranges, rng);
  const p2 = drawCoefficient(second, ranges, rng);
  const q1 = drawNumber(ranges.constant, rng);
  const q2 = drawNumber(ranges.constant, rng);
  if (kind === "sum-product") {
    if (q1 === q2) return null;
  } else {
    // 一般の積は、平方の差になる組・x の項が消える組を避ける
    const d1 = signedConstant(first, q1);
    const d2 = signedConstant(second, q2);
    if (p1 === p2 && d1 === -d2) return null;
    if (p1 * d2 + p2 * d1 === 0) return null;
  }
  return `${formatFactor(first, p1, q1, variable)}${formatFactor(second, p2, q2, variable)}`;
}

/**
 * 展開した答えの係数が、難易度の上限内かを判定する。
 *
 * @param coefficients 2次・1次・定数項の係数
 * @param difficulty 難易度
 * @returns 上限内なら true
 */
function withinAnswerLimit(coefficients: readonly Rational[], difficulty: Difficulty): boolean {
  for (const value of coefficients) {
    const magnitude = value.num < 0n ? -value.num : value.num;
    if (magnitude > BigInt(ANSWER_LIMIT[difficulty])) return false;
  }
  return true;
}

/**
 * 数を1組選んで問題を作り、展開した答えを求める。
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
  const problemLatex = buildProblem(shape, ranges, rng);
  if (problemLatex === null) return null;
  const parsed = parseLatex(problemLatex);
  if (!parsed.ok || parsed.statement.kind !== "expression") return null;
  const polynomial = toPolynomial(parsed.statement.expr);
  if (polynomial === null) return null;
  const v = shape.variable;
  const coefficients = [
    coefficient(polynomial, { [v]: 2 }),
    coefficient(polynomial, { [v]: 1 }),
    coefficient(polynomial, {}),
  ];
  if (!withinAnswerLimit(coefficients, difficulty)) return null;
  return {
    problemLatex,
    answerLatex: formatPolynomial(polynomial, [v]),
    internalAnswer: coefficients,
  };
}

/**
 * 1問作る。数は雛形のパラメータの範囲から選び、条件に合う組が出るまで引き直す。
 *
 * @param template 雛形
 * @param difficulty 難易度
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
 * 項を、符号・係数・次数に分けて読む。係数1・負の数の係数・次数1の累乗など、書き方の乱れは null にする。
 *
 * @param term 和の項
 * @param variable 変数名
 * @returns 次数。整理された書き方の単項式でなければ null
 */
function readMonomialDegree(term: MathNode, variable: string): number | null {
  const body = term.kind === "neg" ? term.operand : term;
  if (body.kind === "number") {
    return body.value.num > 0n ? 0 : null;
  }
  if (body.kind === "variable") return body.name === variable ? 1 : null;
  if (body.kind === "pow") {
    const isVariable = body.base.kind === "variable" && body.base.name === variable;
    return isVariable && body.exponent >= 2 ? body.exponent : null;
  }
  if (body.kind !== "mul" || body.factors.length !== 2) return null;
  const [head, tail] = body.factors as [MathNode, MathNode];
  const isUnit = head.kind === "number" && head.value.num === 1n && head.value.den === 1n;
  if (head.kind !== "number" || head.value.num <= 0n || isUnit) return null;
  return readMonomialDegree(tail, variable);
}

/**
 * 答えが、括弧がなく、同じ次数の項を1つにまとめた多項式の書き方かを調べる。
 *
 * @param node 答えの式の木
 * @param variable 変数名
 * @returns 整理された多項式なら true
 */
function isCollectedPolynomial(node: MathNode, variable: string): boolean {
  if (containsParen(node)) return false;
  const terms = node.kind === "add" ? node.terms : [node];
  const degrees = new Set<number>();
  for (const term of terms) {
    if (term.kind === "neg" && term.operand.kind === "neg") return false;
    const degree = readMonomialDegree(term, variable);
    if (degree === null || degrees.has(degree)) return false;
    degrees.add(degree);
  }
  return true;
}

/**
 * 生成器が持つ答え（2次・1次・定数項の係数）が、あてはめた係数と一致するか調べる。
 *
 * @param internalAnswer 生成器が持つ答え
 * @param a 2次の係数
 * @param b 1次の係数
 * @param c 定数項
 * @returns 一致すれば true
 */
function matchesInternalAnswer(
  internalAnswer: unknown,
  a: Rational,
  b: Rational,
  c: Rational,
): boolean {
  if (!Array.isArray(internalAnswer) || internalAnswer.length !== 3) return false;
  const [ia, ib, ic] = internalAnswer as unknown[];
  if (!isRationalValue(ia) || !isRationalValue(ib) || !isRationalValue(ic)) return false;
  return equals(ia, a) && equals(ib, b) && equals(ic, c);
}

/**
 * 問題と答えを解析し直し、7つの点で評価して一致するか、答えに括弧がなく整理されているかを検算する。
 *
 * @param problemLatex 問題の LaTeX
 * @param answerLatex 答えの LaTeX
 * @param internalAnswer 生成器が持つ答え（なければ undefined）
 * @returns 正しければ true。解析できない場合も false
 */
function verify(problemLatex: string, answerLatex: string, internalAnswer: unknown): boolean {
  const problem = parseLatex(problemLatex);
  if (!problem.ok || problem.statement.kind !== "expression") return false;
  const expr = problem.statement.expr;
  const names = new Set<string>();
  collectVariables(expr, names);
  const [variable] = [...names];
  if (names.size !== 1 || variable === undefined || !containsParen(expr)) return false;
  const problemValues = valuesOfNode(expr, variable);
  const fit = problemValues === null ? null : fitQuadratic(problemValues);
  if (problemValues === null || fit === null || fit.a.num === 0n) return false;
  const answer = parseAnswerLatex(answerLatex);
  if (!answer.ok || !("expression" in answer)) return false;
  if (!isCollectedPolynomial(answer.expression, variable)) return false;
  const answerValues = valuesOfNode(answer.expression, variable);
  if (answerValues === null) return false;
  for (const [index, value] of answerValues.entries()) {
    const expected = problemValues[index];
    if (expected === undefined || !equals(value, expected)) return false;
  }
  if (internalAnswer === undefined) return true;
  return matchesInternalAnswer(internalAnswer, fit.a, fit.b, fit.c);
}

// --------------------
// 難易度・重複判定
// --------------------

/**
 * 問題の LaTeX から難易度を判定する。式に書かれた数の絶対値の最大で分ける。
 * 10以上 → 発展、6以上 → 標準、それ以外は基礎。
 *
 * @param problemLatex 問題の LaTeX
 * @returns 難易度。読めない形は発展
 */
function difficultyOf(problemLatex: string): Difficulty {
  const parsed = parseLatex(problemLatex);
  if (!parsed.ok || parsed.statement.kind !== "expression") return "advanced";
  const largest = maxNumber(parsed.statement.expr);
  if (largest >= ADVANCED_MIN_NUMBER) return "advanced";
  return largest >= STANDARD_MIN_NUMBER ? "standard" : "basic";
}

/**
 * 重複判定用の正準キーを作る。解析し直した式を整形した文字列で比べる。
 *
 * @param problemLatex 問題の LaTeX
 * @returns 正準キー。読めない形は LaTeX そのもの
 */
function canonicalKey(problemLatex: string): string {
  const parsed = parseLatex(problemLatex);
  if (!parsed.ok || parsed.statement.kind !== "expression") return problemLatex;
  return `expand:${formatNode(parsed.statement.expr)}`;
}

// --------------------
// 型定義の本体
// --------------------

/**
 * 符号の並びを `+-` のような文字列にする。
 *
 * @param factors 括弧の中身
 * @returns 定数項の符号の並び
 */
function signsOf(factors: readonly ReadFactor[]): string {
  let signs = "";
  for (const factor of factors) signs += factor.qNegative ? "-" : "+";
  return signs;
}

/**
 * 解析済みの文から元の問題の形を取り出す。
 * `(x+3)(x-5)`・`(2x-1)^2`・`(x+3)(x-3)` のような、x の係数が正で x の項が先の2つの1次式の積か、1次式の2乗が対象。
 *
 * @param statement 解析済みの文
 * @returns 雛形。合わなければ null
 */
function detect(statement: Statement): SimilarTemplate | null {
  if (statement.kind !== "expression") return null;
  const names = new Set<string>();
  collectVariables(statement.expr, names);
  const [variable] = [...names];
  if (names.size !== 1 || variable === undefined) return null;
  const read = readExpansion(statement.expr, variable);
  if (read === null) return null;
  const skeletons: FactorSkeleton[] = [];
  for (const factor of read.factors) {
    skeletons.push({ pUnit: factor.pUnit, qNegative: factor.qNegative });
  }
  return {
    typeId: "expansion",
    shape: {
      variable,
      kind: read.kind,
      skeleton: JSON.stringify({ factors: skeletons }),
      signs: signsOf(read.factors),
      leadingNotOne: read.factors.some(isNonUnitFactor),
    },
    parameters: coefficientAndConstantRanges("basic", CONSTANT_LABEL),
    conditions: [],
  };
}

/**
 * x の係数が1でない括弧かを判定する。
 *
 * @param factor 括弧の中身
 * @returns 係数が1でなければ true
 */
function isNonUnitFactor(factor: ReadFactor): boolean {
  return !factor.pUnit;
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

/** 展開 */
export const expansion: ProblemTypeDefinition = {
  id: "expansion",
  label: "展開",
  keywords: ["展開しなさい", "展開"],
  detect,
  defaultParameters: defaultParametersOf,
  answerConditions: noAnswerConditions,
  generate,
  verify,
  difficultyOf,
  canonicalKey,
};
