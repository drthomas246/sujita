import type { MathNode, Statement } from "../ast";
import { evaluate } from "../evaluate";
import { formatAnswer, formatEquation, formatNode } from "../latex-format";
import { parseAnswerLatex, parseLatex } from "../latex-parser";
import { coefficient, degree, toPolynomial, variables } from "../polynomial";
import type {
  AnswerCondition,
  Difficulty,
  GeneratedProblem,
  ParameterRange,
  ProblemTypeDefinition,
  SimilarTemplate,
} from "../problem-type";
import type { Rng } from "../rng";
import { compare, div, equals, isRationalValue, neg, rational, sub } from "../rational";
import type { Rational } from "../rational";
import { collectVariables, maxNumber, sideDifference } from "./equation-support";

// --------------------
// 型定義
// --------------------

/** 括弧の中身 `px+q`（または `q+px`）の形。数の大きさは持たず、並びと符号だけを持つ */
type InnerSkeleton = {
  /** x の項が先か */
  xFirst: boolean;
  /** x の項が負か */
  pNegative: boolean;
  /** x の係数の絶対値が1（`x` と書く）か */
  pUnit: boolean;
  /** 定数項が負か */
  qNegative: boolean;
};

/** 辺の1つの項の形 */
type TermSkeleton =
  | {
      kind: "bracket";
      /** 項全体に付く `-` */
      negative: boolean;
      /** 括弧の前の数がない（絶対値1で書かない）か */
      kUnit: boolean;
      inner: InnerSkeleton;
    }
  | {
      kind: "x";
      negative: boolean;
      /** 係数の絶対値が1（`x` と書く）か */
      unit: boolean;
    }
  | {
      kind: "fraction";
      negative: boolean;
      /** `over` は `\frac{px}{d}`、`coef` は `\frac{n}{d}x` */
      form: "over" | "coef";
      /** 分子の数がない（`\frac{x}{d}`、`\frac{1}{d}x`）か */
      numeratorUnit: boolean;
    }
  | { kind: "constant"; negative: boolean };

/** 雛形から読み出した、生成に使う形 */
type ReadShape = {
  variable: string;
  left: TermSkeleton[];
  right: TermSkeleton[];
};

/** 符号を除いた、1つの単純な項（x の項・分数の項・定数項） */
type Atom = Exclude<TermSkeleton, { kind: "bracket" }>;

/** 生成に使う数の範囲 */
type NumberRanges = {
  coefficient: ParameterRange;
  constant: ParameterRange;
  denominator: ParameterRange;
};

// --------------------
// 定数
// --------------------

/** 難易度ごとの、数の絶対値の上限（答えの絶対値の上限にも使う） */
const NUMBER_LIMIT: Readonly<Record<Difficulty, number>> = {
  basic: 5,
  standard: 9,
  advanced: 15,
};

/** 難易度ごとの、分数の分母の上限 */
const DENOMINATOR_LIMIT: Readonly<Record<Difficulty, number>> = {
  basic: 3,
  standard: 5,
  advanced: 9,
};

/** 標準と判定する数の絶対値の下限 */
const STANDARD_MIN_NUMBER = 6;

/** 発展と判定する数の絶対値の下限 */
const ADVANCED_MIN_NUMBER = 10;

/** 係数・分母の下限（係数1は書かない形にするため2から） */
const COEFFICIENT_MIN = 2;

/** 係数のパラメータの key（x の係数・括弧の前の数・分数の分子） */
const COEFFICIENT_KEY = "coefficient";

/** 定数項のパラメータの key */
const CONSTANT_KEY = "constant";

/** 分母のパラメータの key */
const DENOMINATOR_KEY = "denominator";

/** 1回の生成で、解が条件を満たす組が出るまで数を引き直す回数の上限 */
const MAX_DRAW_TRIES = 60;

/** 分数の答えを許すときの、分母の上限 */
const MAX_ANSWER_DENOMINATOR = 12;

// --------------------
// 式の木 → 形
// --------------------

/**
 * 1以上の整数の数ノードから値を取り出す。
 *
 * @param node 調べる式の木
 * @returns 値。1以上の整数でなければ null
 */
function positiveInteger(node: MathNode): number | null {
  if (node.kind !== "number" || node.value.den !== 1n || node.value.num < 1n) {
    return null;
  }
  return Number(node.value.num);
}

/**
 * `\frac{x}{d}`・`\frac{px}{d}` の形を読む。
 *
 * @param node 符号を除いた項の式の木
 * @param negative 項に付く `-`
 * @returns 分数の項。その形でなければ null
 */
function readOverFraction(node: MathNode, negative: boolean): Atom | null {
  if (node.kind !== "div" || node.style !== "frac") return null;
  const denominator = positiveInteger(node.right);
  if (denominator === null || denominator < 2) return null;
  if (node.left.kind === "variable") {
    return { kind: "fraction", negative, form: "over", numeratorUnit: true };
  }
  if (node.left.kind !== "mul" || node.left.factors.length !== 2) return null;
  const [head, tail] = node.left.factors as [MathNode, MathNode];
  const numerator = positiveInteger(head);
  if (numerator === null || numerator < 2 || tail.kind !== "variable") return null;
  return { kind: "fraction", negative, form: "over", numeratorUnit: false };
}

/**
 * `\frac{n}{d}x` の形を読む。
 *
 * @param node 符号を除いた項の式の木
 * @param negative 項に付く `-`
 * @returns 分数の項。その形でなければ null
 */
function readCoefFraction(node: MathNode, negative: boolean): Atom | null {
  if (node.kind !== "mul" || node.factors.length !== 2) return null;
  const [head, tail] = node.factors as [MathNode, MathNode];
  if (head.kind !== "number" || head.value.den === 1n || head.value.num < 1n) return null;
  if (tail.kind !== "variable") return null;
  return { kind: "fraction", negative, form: "coef", numeratorUnit: head.value.num === 1n };
}

/**
 * `x`、`3x`、`5`、`\frac{x}{2}`、`\frac{3}{4}x` のような単純な項（先頭に `-` が付いてもよい）を読む。
 *
 * @param node 項の式の木
 * @returns 単純な項。それ以外は null
 */
function readAtom(node: MathNode): Atom | null {
  const negative = node.kind === "neg";
  const body = node.kind === "neg" ? node.operand : node;
  if (body.kind === "variable") return { kind: "x", negative, unit: true };
  if (body.kind === "number") {
    return positiveInteger(body) === null ? null : { kind: "constant", negative };
  }
  const fraction = readOverFraction(body, negative) ?? readCoefFraction(body, negative);
  if (fraction !== null) return fraction;
  if (body.kind === "mul" && body.factors.length === 2) {
    const [coefficientNode, variableNode] = body.factors as [MathNode, MathNode];
    const value = positiveInteger(coefficientNode);
    if (value !== null && variableNode.kind === "variable") {
      return { kind: "x", negative, unit: value === 1 };
    }
  }
  return null;
}

/**
 * 括弧の中身（x の項と定数項が1つずつ）を読む。
 *
 * @param node 括弧の中の式の木
 * @returns 形。対応しない中身は null
 */
function readInner(node: MathNode): InnerSkeleton | null {
  if (node.kind !== "add" || node.terms.length !== 2) return null;
  const first = readAtom(node.terms[0] as MathNode);
  const second = readAtom(node.terms[1] as MathNode);
  if (first === null || second === null) return null;
  if (first.kind === "x" && second.kind === "constant") {
    return { xFirst: true, pNegative: first.negative, pUnit: first.unit, qNegative: second.negative };
  }
  if (first.kind === "constant" && second.kind === "x") {
    return { xFirst: false, pNegative: second.negative, pUnit: second.unit, qNegative: first.negative };
  }
  return null;
}

/**
 * 括弧付きの項 `k(...)` または `(...)` の形を読む。
 *
 * @param body 符号を除いた項の式の木
 * @param negative 項全体に付く `-`
 * @returns 括弧付きの項の形。括弧付きの項でなければ null
 */
function readBracket(body: MathNode, negative: boolean): TermSkeleton | null {
  if (body.kind === "paren") {
    const inner = readInner(body.inner);
    return inner === null ? null : { kind: "bracket", negative, kUnit: true, inner };
  }
  if (body.kind !== "mul" || body.factors.length !== 2) return null;
  const [head, tail] = body.factors as [MathNode, MathNode];
  const k = positiveInteger(head);
  if (k === null || tail.kind !== "paren") return null;
  const inner = readInner(tail.inner);
  return inner === null ? null : { kind: "bracket", negative, kUnit: k === 1, inner };
}

/**
 * 辺の1つの項の形を読む。
 *
 * @param term 項の式の木
 * @returns 項の形。対応しない形は null
 */
function readTerm(term: MathNode): TermSkeleton | null {
  const atom = readAtom(term);
  if (atom !== null) return atom;
  const negative = term.kind === "neg";
  return readBracket(term.kind === "neg" ? term.operand : term, negative);
}

/**
 * 辺全体を項の形の並びにする。
 *
 * @param side 辺の式の木
 * @returns 項の形の並び。対応しない形は null
 */
function readSide(side: MathNode): TermSkeleton[] | null {
  const nodes = side.kind === "add" ? side.terms : [side];
  const terms: TermSkeleton[] = [];
  for (const node of nodes) {
    const term = readTerm(node);
    if (term === null) return null;
    terms.push(term);
  }
  return terms;
}

// --------------------
// パラメータ
// --------------------

/**
 * 難易度ごとの既定のパラメータ範囲。係数・定数項・分母の絶対値の範囲を返す。
 *
 * @param difficulty 難易度
 * @returns パラメータ範囲
 */
function defaultParameters(difficulty: Difficulty): ParameterRange[] {
  return [
    {
      key: COEFFICIENT_KEY,
      label: "係数の絶対値",
      min: COEFFICIENT_MIN,
      max: NUMBER_LIMIT[difficulty],
      excludeZero: true,
    },
    {
      key: CONSTANT_KEY,
      label: "定数項の絶対値",
      min: 1,
      max: NUMBER_LIMIT[difficulty],
      excludeZero: true,
    },
    {
      key: DENOMINATOR_KEY,
      label: "分母",
      min: COEFFICIENT_MIN,
      max: DENOMINATOR_LIMIT[difficulty],
      excludeZero: true,
    },
  ];
}

/**
 * key の一致するパラメータを探す。
 *
 * @param template 雛形
 * @param key 探す key
 * @returns パラメータ。なければ null
 */
function findRange(template: SimilarTemplate, key: string): ParameterRange | null {
  for (const parameter of template.parameters) {
    if (parameter.key === key) return parameter;
  }
  return null;
}

/**
 * 雛形のパラメータから、係数・定数項・分母の範囲を取り出す。
 *
 * @param template 雛形
 * @returns 範囲。どれかが欠けていれば null
 */
function readRanges(template: SimilarTemplate): NumberRanges | null {
  const coefficientRange = findRange(template, COEFFICIENT_KEY);
  const constantRange = findRange(template, CONSTANT_KEY);
  const denominatorRange = findRange(template, DENOMINATOR_KEY);
  if (coefficientRange === null || constantRange === null || denominatorRange === null) {
    return null;
  }
  return { coefficient: coefficientRange, constant: constantRange, denominator: denominatorRange };
}

/**
 * 範囲から数の絶対値を1つ選ぶ。範囲が成り立たない・負の数・除外すべき0なら例外にする。
 * 例外は生成ランナーが失敗した試行として数える。
 *
 * @param range 範囲
 * @param rng 乱数
 * @returns 絶対値
 */
function drawNumber(range: ParameterRange, rng: Rng): number {
  const value = rng.nextInt(range.min, range.max);
  if (value < 0 || (value === 0 && range.excludeZero)) {
    throw new RangeError(`範囲から使えない数が選ばれました: ${value}`);
  }
  return value;
}

// --------------------
// 雛形の読み書き
// --------------------

/**
 * 辺の符号の並びを `+-+` のような文字列にする。
 *
 * @param terms 項の形の並び
 * @returns 符号の並び
 */
function signsOf(terms: readonly TermSkeleton[]): string {
  let signs = "";
  for (const term of terms) signs += term.negative ? "-" : "+";
  return signs;
}

/**
 * 辺に変数を含む項があるかを判定する。
 *
 * @param terms 項の形の並び
 * @returns 変数を含む項があれば true
 */
function hasVariableTerm(terms: readonly TermSkeleton[]): boolean {
  for (const term of terms) {
    if (term.kind !== "constant") return true;
  }
  return false;
}

/**
 * 辺に、指定の種類の項があるかを判定する。
 *
 * @param terms 項の形の並び
 * @param kind 項の種類
 * @returns あれば true
 */
function hasKind(terms: readonly TermSkeleton[], kind: TermSkeleton["kind"]): boolean {
  for (const term of terms) {
    if (term.kind === kind) return true;
  }
  return false;
}

/**
 * 雛形を作る。
 *
 * @param variable 変数名
 * @param left 左辺の項の形の並び
 * @param right 右辺の項の形の並び
 * @returns 雛形
 */
function templateOf(
  variable: string,
  left: readonly TermSkeleton[],
  right: readonly TermSkeleton[],
): SimilarTemplate {
  return {
    typeId: "linearEquation",
    shape: {
      variable,
      skeleton: JSON.stringify({ left, right }),
      variableOnBothSides: hasVariableTerm(left) && hasVariableTerm(right),
      hasParentheses: hasKind(left, "bracket") || hasKind(right, "bracket"),
      hasFraction: hasKind(left, "fraction") || hasKind(right, "fraction"),
      termSigns: `${signsOf(left)}=${signsOf(right)}`,
    },
    parameters: defaultParameters("basic"),
    conditions: ["integer"],
  };
}

/**
 * 値が真偽値の項目をすべて持つ括弧の中身の形かを判定する。
 *
 * @param value 調べる値
 * @returns 括弧の中身の形なら true
 */
function isInnerSkeleton(value: unknown): value is InnerSkeleton {
  const record = value as Record<string, unknown> | null;
  return (
    typeof record === "object" &&
    record !== null &&
    typeof record.xFirst === "boolean" &&
    typeof record.pNegative === "boolean" &&
    typeof record.pUnit === "boolean" &&
    typeof record.qNegative === "boolean"
  );
}

/**
 * 値が項の形かを判定する。
 *
 * @param value 調べる値
 * @returns 項の形なら true
 */
function isTermSkeleton(value: unknown): value is TermSkeleton {
  const record = value as Record<string, unknown> | null;
  if (typeof record !== "object" || record === null) return false;
  if (typeof record.negative !== "boolean") return false;
  if (record.kind === "constant") return true;
  if (record.kind === "x") return typeof record.unit === "boolean";
  if (record.kind === "fraction") {
    return (
      (record.form === "over" || record.form === "coef") &&
      typeof record.numeratorUnit === "boolean"
    );
  }
  return (
    record.kind === "bracket" &&
    typeof record.kUnit === "boolean" &&
    isInnerSkeleton(record.inner)
  );
}

/**
 * 値が1つ以上の項の形の並びかを判定する。
 *
 * @param value 調べる値
 * @returns 項の形の並びなら true
 */
function isTermList(value: unknown): value is TermSkeleton[] {
  return Array.isArray(value) && value.length > 0 && value.every(isTermSkeleton);
}

/**
 * 雛形の shape を生成用の形として読み出す。
 *
 * @param template 雛形
 * @returns 読み出した形。型が違う・内容が不正なら null
 */
function readShape(template: SimilarTemplate): ReadShape | null {
  if (template.typeId !== "linearEquation") return null;
  const { variable, skeleton } = template.shape;
  if (typeof variable !== "string" || typeof skeleton !== "string") return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(skeleton);
  } catch {
    return null;
  }
  const record = parsed as Record<string, unknown> | null;
  if (typeof record !== "object" || record === null) return null;
  const { left, right } = record;
  if (!isTermList(left) || !isTermList(right)) return null;
  return { variable, left, right };
}

// --------------------
// 生成
// --------------------

/**
 * 2つの正の整数の最大公約数を求める。
 *
 * @param a 1つ目の数
 * @param b 2つ目の数
 * @returns 最大公約数
 */
function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/**
 * x の項（係数の絶対値つき）を LaTeX にする。1の係数は書かない。
 *
 * @param magnitude 係数の絶対値
 * @param variable 変数名
 * @returns `x` や `3x`
 */
function formatXTerm(magnitude: number, variable: string): string {
  return magnitude === 1 ? variable : `${magnitude}${variable}`;
}

/**
 * 括弧の中身を LaTeX にする。
 *
 * @param inner 括弧の中身の形
 * @param p x の係数の絶対値
 * @param q 定数項の絶対値
 * @param variable 変数名
 * @returns 括弧の中の LaTeX
 */
function formatInner(inner: InnerSkeleton, p: number, q: number, variable: string): string {
  const x = `${inner.pNegative ? "-" : ""}${formatXTerm(p, variable)}`;
  const constant = `${inner.qNegative ? "-" : ""}${q}`;
  if (inner.xFirst) {
    return inner.qNegative ? `${x}${constant}` : `${x}+${constant}`;
  }
  return inner.pNegative ? `${constant}${x}` : `${constant}+${x}`;
}

/**
 * 分数の項の、符号を除いた LaTeX を乱数で作る。約分できる分数になったら null にする。
 *
 * @param term 分数の項の形
 * @param variable 変数名
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 符号を除いた LaTeX。約分できる組になったら null
 */
function formatFractionBody(
  term: Extract<TermSkeleton, { kind: "fraction" }>,
  variable: string,
  ranges: NumberRanges,
  rng: Rng,
): string | null {
  const numerator = term.numeratorUnit ? 1 : drawNumber(ranges.coefficient, rng);
  const denominator = drawNumber(ranges.denominator, rng);
  if (denominator < 2 || gcd(numerator, denominator) !== 1) return null;
  if (term.form === "over") {
    return `\\frac{${formatXTerm(numerator, variable)}}{${denominator}}`;
  }
  return `\\frac{${numerator}}{${denominator}}${variable}`;
}

/**
 * 1つの項の、符号を除いた LaTeX を乱数で作る。
 *
 * @param term 項の形
 * @param variable 変数名
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 符号を除いた LaTeX。作れない組になったら null
 */
function formatTermBody(
  term: TermSkeleton,
  variable: string,
  ranges: NumberRanges,
  rng: Rng,
): string | null {
  if (term.kind === "constant") return `${drawNumber(ranges.constant, rng)}`;
  if (term.kind === "x") {
    return formatXTerm(term.unit ? 1 : drawNumber(ranges.coefficient, rng), variable);
  }
  if (term.kind === "fraction") return formatFractionBody(term, variable, ranges, rng);
  const k = term.kUnit ? "" : `${drawNumber(ranges.coefficient, rng)}`;
  const p = term.inner.pUnit ? 1 : drawNumber(ranges.coefficient, rng);
  const q = drawNumber(ranges.constant, rng);
  return `${k}(${formatInner(term.inner, p, q, variable)})`;
}

/**
 * 辺を、数を選んで LaTeX にする。
 *
 * @param terms 項の形の並び
 * @param variable 変数名
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 辺の LaTeX。作れない組になったら null
 */
function buildSide(
  terms: readonly TermSkeleton[],
  variable: string,
  ranges: NumberRanges,
  rng: Rng,
): string | null {
  let text = "";
  for (const [index, term] of terms.entries()) {
    const body = formatTermBody(term, variable, ranges, rng);
    if (body === null) return null;
    if (term.negative) {
      text += `-${body}`;
    } else {
      text += index === 0 ? body : `+${body}`;
    }
  }
  return text;
}

/**
 * 方程式の解を、`左辺 − 右辺` の値を2点で評価して求める。
 *
 * @param statement 解析した文（方程式）
 * @param variable 変数名
 * @returns 解。1次でない・解が1つに決まらない・評価できないときは null
 */
function solveByEvaluation(
  statement: Extract<Statement, { kind: "equation" }>,
  variable: string,
): Rational | null {
  const atZero = sideDifference(statement.left, statement.right, { [variable]: rational(0) });
  const atOne = sideDifference(statement.left, statement.right, { [variable]: rational(1) });
  if (atZero === null || atOne === null) return null;
  const slope = sub(atOne, atZero);
  return slope.num === 0n ? null : neg(div(atZero, slope));
}

/**
 * 解が、難易度と条件に合うかを判定する。0・上限を超える大きさ・条件に合わない形は除く。
 *
 * @param solution 解
 * @param difficulty 難易度
 * @param conditions 答えの条件
 * @returns 使える解なら true
 */
function isAcceptableSolution(
  solution: Rational,
  difficulty: Difficulty,
  conditions: readonly AnswerCondition[],
): boolean {
  if (solution.num === 0n) return false;
  const limit = rational(NUMBER_LIMIT[difficulty]);
  if (compare(solution, limit) > 0 || compare(solution, neg(limit)) < 0) return false;
  if (conditions.includes("positive") && solution.num < 0n) return false;
  if (solution.den === 1n) return true;
  return (
    difficulty === "advanced" &&
    conditions.includes("allowFraction") &&
    solution.den <= BigInt(MAX_ANSWER_DENOMINATOR)
  );
}

/**
 * 数を1組選んで問題を作り、解が条件に合えば返す。
 *
 * @param shape 読み出した形
 * @param ranges 数の範囲
 * @param template 雛形（条件を読む）
 * @param difficulty 難易度
 * @param rng 乱数
 * @returns 未検算の問題。この組が使えなければ null
 */
function tryOnce(
  shape: ReadShape,
  ranges: NumberRanges,
  template: SimilarTemplate,
  difficulty: Difficulty,
  rng: Rng,
): GeneratedProblem | null {
  const left = buildSide(shape.left, shape.variable, ranges, rng);
  const right = buildSide(shape.right, shape.variable, ranges, rng);
  if (left === null || right === null) return null;
  const problemLatex = formatEquation(left, right);
  const parsed = parseLatex(problemLatex);
  if (!parsed.ok || parsed.statement.kind !== "equation") return null;
  const solution = solveByEvaluation(parsed.statement, shape.variable);
  if (solution === null || !isAcceptableSolution(solution, difficulty, template.conditions)) {
    return null;
  }
  return {
    problemLatex,
    answerLatex: formatAnswer([{ variable: shape.variable, values: [solution] }]),
    internalAnswer: solution,
  };
}

/**
 * 1問作る。数は雛形のパラメータの範囲から選び、解が条件に合う組が出るまで引き直す。
 * 難易度は答えの上限（と分数の答えの可否）に使う。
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
    const generated = tryOnce(shape, ranges, template, difficulty, rng);
    if (generated !== null) return generated;
  }
  return null;
}

// --------------------
// 検算
// --------------------

/**
 * 答えを、変数1つへの代入 `x=値` として読む。
 *
 * @param answerLatex 答えの LaTeX
 * @param variable 問題の変数名
 * @returns 値。形が違えば null
 */
function readSingleAssignment(answerLatex: string, variable: string): Rational | null {
  const answer = parseAnswerLatex(answerLatex);
  if (!answer.ok || !("assignments" in answer)) return null;
  const [only] = answer.assignments;
  if (answer.assignments.length !== 1 || only === undefined) return null;
  const [value] = only.values;
  if (only.variable !== variable || only.values.length !== 1 || value === undefined) {
    return null;
  }
  return value;
}

/**
 * 方程式が、変数に関して1次で、解がちょうど1つ（恒等式でも解なしでもない）かを調べる。
 * `左辺 − 右辺` を3点で評価し、値の増え方が一定で0でないことを確かめる。
 *
 * @param statement 解析した文（方程式）
 * @param variable 変数名
 * @returns 1次で解が1つなら true
 */
function hasUniqueLinearSolution(
  statement: Extract<Statement, { kind: "equation" }>,
  variable: string,
): boolean {
  const values: Rational[] = [];
  for (const point of [0, 1, 2]) {
    const value = sideDifference(statement.left, statement.right, { [variable]: rational(point) });
    if (value === null) return false;
    values.push(value);
  }
  const [first, second, third] = values as [Rational, Rational, Rational];
  const step = sub(second, first);
  return step.num !== 0n && equals(step, sub(third, second));
}

/**
 * 問題を解析し直して独立に評価し、答えを代入して両辺が等しいか、生成器の答えとも一致するか検算する。
 *
 * @param problemLatex 問題の LaTeX
 * @param answerLatex 答えの LaTeX
 * @param internalAnswer 生成器が持つ答え（なければ undefined）
 * @returns 正しければ true。解析できない場合も false
 */
function verify(
  problemLatex: string,
  answerLatex: string,
  internalAnswer: unknown,
): boolean {
  const problem = parseLatex(problemLatex);
  if (!problem.ok || problem.statement.kind !== "equation") return false;
  const { left, right } = problem.statement;
  const names = new Set<string>();
  collectVariables(left, names);
  collectVariables(right, names);
  const [variable] = [...names];
  if (names.size !== 1 || variable === undefined) return false;
  if (!hasUniqueLinearSolution(problem.statement, variable)) return false;
  const value = readSingleAssignment(answerLatex, variable);
  if (value === null) return false;
  const leftValue = evaluate(left, { [variable]: value });
  const rightValue = evaluate(right, { [variable]: value });
  if (leftValue === null || rightValue === null || !equals(leftValue, rightValue)) {
    return false;
  }
  if (internalAnswer === undefined) return true;
  return isRationalValue(internalAnswer) && equals(internalAnswer, value);
}

// --------------------
// 難易度・重複判定
// --------------------

/**
 * 問題の LaTeX から難易度を判定する。式に書かれた数の絶対値の最大（分数は分子・分母の大きいほう）で分ける。
 * 10以上 → 発展、6以上 → 標準、それ以外は基礎。
 *
 * @param problemLatex 問題の LaTeX
 * @returns 難易度。読めない形は発展
 */
function difficultyOf(problemLatex: string): Difficulty {
  const parsed = parseLatex(problemLatex);
  if (!parsed.ok || parsed.statement.kind !== "equation") return "advanced";
  const largest = Math.max(maxNumber(parsed.statement.left), maxNumber(parsed.statement.right));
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
  if (!parsed.ok || parsed.statement.kind !== "equation") return problemLatex;
  return `lineq:${formatNode(parsed.statement.left)}=${formatNode(parsed.statement.right)}`;
}

// --------------------
// 型定義の本体
// --------------------

/**
 * 解析済みの文から元の問題の形を取り出す。
 * 変数が1種類で、整理すると1次になる方程式のうち、各辺が単純な項・括弧付きの項・分数の項の和で書かれたものが対象。
 *
 * @param statement 解析済みの文
 * @returns 雛形。合わなければ null
 */
function detect(statement: Statement): SimilarTemplate | null {
  if (statement.kind !== "equation") return null;
  const leftPoly = toPolynomial(statement.left);
  const rightPoly = toPolynomial(statement.right);
  if (leftPoly === null || rightPoly === null) return null;
  if (degree(leftPoly) > 1 || degree(rightPoly) > 1) return null;
  const names = [...new Set([...variables(leftPoly), ...variables(rightPoly)])];
  const [variable] = names;
  if (names.length !== 1 || variable === undefined) return null;
  const monomial = { [variable]: 1 };
  const slope = sub(coefficient(leftPoly, monomial), coefficient(rightPoly, monomial));
  if (slope.num === 0n) return null;
  const left = readSide(statement.left);
  const right = readSide(statement.right);
  return left === null || right === null ? null : templateOf(variable, left, right);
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
  return defaultParameters(difficulty);
}

/** 一次方程式 */
export const linearEquation: ProblemTypeDefinition = {
  id: "linearEquation",
  label: "一次方程式",
  keywords: ["解きなさい", "方程式", "xを求めなさい"],
  detect,
  defaultParameters: defaultParametersOf,
  generate,
  verify,
  difficultyOf,
  canonicalKey,
};
