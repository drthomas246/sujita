import type { MathNode, Statement } from "../ast";
import { evaluate } from "../evaluate";
import { formatNode, formatPolynomial } from "../latex-format";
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
import { add, equals, isRationalValue, mul, rational } from "../rational";
import type { Rational } from "../rational";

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

/** 和の1つの項の形 */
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
  | { kind: "constant"; negative: boolean };

/** 雛形から読み出した、生成に使う形 */
type ReadShape = {
  variable: string;
  terms: TermSkeleton[];
};

/** 生成器が持つ答え `slope·x + intercept` */
type LinearAnswer = {
  slope: Rational;
  intercept: Rational;
};

// --------------------
// 定数
// --------------------

/** 難易度ごとの、数の絶対値の上限 */
const NUMBER_LIMIT: Readonly<Record<Difficulty, number>> = {
  basic: 5,
  standard: 9,
  advanced: 15,
};

/** 標準と判定する数の絶対値の下限 */
const STANDARD_MIN_NUMBER = 6;

/** 発展と判定する数の絶対値の下限 */
const ADVANCED_MIN_NUMBER = 10;

/** 括弧の前の数・x の係数の絶対値の下限（1は書かない形にするため2から） */
const COEFFICIENT_MIN = 2;

/** 係数のパラメータの key */
const COEFFICIENT_KEY = "coefficient";

/** 定数項のパラメータの key */
const CONSTANT_KEY = "constant";

/** 答えの係数の絶対値の上限（範囲外の大きな答えを除く） */
const MAX_ANSWER_COEFFICIENT = 200;

/** 検算で代入する点。次数1の式には2点で足りるが、余裕をもって5点使う */
const CHECK_POINTS: readonly Rational[] = [
  rational(-2),
  rational(-1, 2),
  rational(0),
  rational(1),
  rational(3),
];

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

/** 符号を除いた、1つの単純な項（x の項または定数項） */
type Atom = { kind: "x"; negative: boolean; unit: boolean } | { kind: "constant"; negative: boolean };

/**
 * `x`、`3x`、`5` のような単純な項（先頭に `-` が付いてもよい）を読む。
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
  const [coefficientNode, variableNode] = body.kind === "mul" ? body.factors : [];
  if (
    body.kind === "mul" &&
    body.factors.length === 2 &&
    coefficientNode !== undefined &&
    variableNode?.kind === "variable"
  ) {
    const value = positiveInteger(coefficientNode);
    return value === null ? null : { kind: "x", negative, unit: value === 1 };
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
 * 和の1つの項の形を読む。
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
 * 式全体を項の形の並びにする。
 *
 * @param expr 式の木
 * @returns 項の形の並び。対応しない形は null
 */
function readTerms(expr: MathNode): TermSkeleton[] | null {
  const nodes = expr.kind === "add" ? expr.terms : [expr];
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

/** 生成に使う数の範囲 */
type NumberRanges = {
  coefficient: ParameterRange;
  constant: ParameterRange;
};

/**
 * 難易度ごとの既定のパラメータ範囲。係数（括弧の前の数・x の係数）と定数項の絶対値の範囲を返す。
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
  ];
}

/**
 * 雛形のパラメータから、係数と定数項の範囲を取り出す。
 *
 * @param template 雛形
 * @returns 範囲。どちらかが欠けていれば null
 */
function readRanges(template: SimilarTemplate): NumberRanges | null {
  const coefficientRange = template.parameters.find(isCoefficientRange);
  const constantRange = template.parameters.find(isConstantRange);
  if (coefficientRange === undefined || constantRange === undefined) return null;
  return { coefficient: coefficientRange, constant: constantRange };
}

/**
 * 係数の範囲のパラメータか判定する。
 *
 * @param parameter パラメータ
 * @returns 係数の範囲なら true
 */
function isCoefficientRange(parameter: ParameterRange): boolean {
  return parameter.key === COEFFICIENT_KEY;
}

/**
 * 定数項の範囲のパラメータか判定する。
 *
 * @param parameter パラメータ
 * @returns 定数項の範囲なら true
 */
function isConstantRange(parameter: ParameterRange): boolean {
  return parameter.key === CONSTANT_KEY;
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
 * 雛形を作る。
 *
 * @param variable 変数名
 * @param terms 項の形の並び
 * @returns 雛形
 */
function templateOf(variable: string, terms: readonly TermSkeleton[]): SimilarTemplate {
  let signs = "";
  let bracketCount = 0;
  for (const term of terms) {
    signs += term.negative ? "-" : "+";
    if (term.kind === "bracket") bracketCount += 1;
  }
  return {
    typeId: "linearExpression",
    shape: {
      variable,
      skeleton: JSON.stringify(terms),
      bracketCount,
      termCount: terms.length,
      termSigns: signs,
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
  return (
    record.kind === "bracket" &&
    typeof record.kUnit === "boolean" &&
    isInnerSkeleton(record.inner)
  );
}

/**
 * 雛形の shape を生成用の形として読み出す。
 *
 * @param template 雛形
 * @returns 読み出した形。型が違う・内容が不正なら null
 */
function readShape(template: SimilarTemplate): ReadShape | null {
  if (template.typeId !== "linearExpression") return null;
  const { variable, skeleton } = template.shape;
  if (typeof variable !== "string" || typeof skeleton !== "string") return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(skeleton);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every(isTermSkeleton)) {
    return null;
  }
  return { variable, terms: parsed };
}

// --------------------
// 生成
// --------------------

/**
 * 項の絶対値を持つ数を LaTeX の文字列にする。1の係数は書かない。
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
 * 1つの項の、符号を除いた LaTeX を乱数で作る。
 *
 * @param term 項の形
 * @param variable 変数名
 * @param ranges 係数・定数項の範囲
 * @param rng 乱数
 * @returns 符号を除いた LaTeX
 */
function formatTermBody(term: TermSkeleton, variable: string, ranges: NumberRanges, rng: Rng): string {
  if (term.kind === "constant") return `${drawNumber(ranges.constant, rng)}`;
  if (term.kind === "x") {
    return formatXTerm(term.unit ? 1 : drawNumber(ranges.coefficient, rng), variable);
  }
  const k = term.kUnit ? "" : `${drawNumber(ranges.coefficient, rng)}`;
  const p = term.inner.pUnit ? 1 : drawNumber(ranges.coefficient, rng);
  const q = drawNumber(ranges.constant, rng);
  return `${k}(${formatInner(term.inner, p, q, variable)})`;
}

/**
 * 項の形の並びから、数を選んで問題の LaTeX を作る。
 *
 * @param shape 読み出した形
 * @param ranges 係数・定数項の範囲
 * @param rng 乱数
 * @returns 問題の LaTeX
 */
function buildProblem(shape: ReadShape, ranges: NumberRanges, rng: Rng): string {
  let text = "";
  for (const [index, term] of shape.terms.entries()) {
    const body = formatTermBody(term, shape.variable, ranges, rng);
    if (term.negative) {
      text += `-${body}`;
    } else {
      text += index === 0 ? body : `+${body}`;
    }
  }
  return text;
}

/**
 * 係数が範囲内かを調べる。
 *
 * @param value 係数
 * @returns 絶対値が上限以下なら true
 */
function isWithinAnswerRange(value: Rational): boolean {
  const magnitude = value.num < 0n ? -value.num : value.num;
  return magnitude <= BigInt(MAX_ANSWER_COEFFICIENT) * value.den;
}

/**
 * 1問作る。数は雛形のパラメータの範囲から選ぶ。答えは問題を展開して整理した一次式。
 *
 * @param template 雛形
 * @param _difficulty 難易度（数の範囲は雛形のパラメータが決めるため使わない）
 * @param rng 乱数
 * @returns 未検算の問題。作れなければ null
 */
function generate(
  template: SimilarTemplate,
  _difficulty: Difficulty,
  rng: Rng,
): GeneratedProblem | null {
  const shape = readShape(template);
  if (shape === null) return null;
  const ranges = readRanges(template);
  if (ranges === null) return null;
  const problemLatex = buildProblem(shape, ranges, rng);
  const parsed = parseLatex(problemLatex);
  if (!parsed.ok || parsed.statement.kind !== "expression") return null;
  const poly = toPolynomial(parsed.statement.expr);
  if (poly === null || degree(poly) !== 1) return null;
  const slope = coefficient(poly, { [shape.variable]: 1 });
  const intercept = coefficient(poly, {});
  if (!isWithinAnswerRange(slope) || !isWithinAnswerRange(intercept)) return null;
  const internalAnswer: LinearAnswer = { slope, intercept };
  return {
    problemLatex,
    answerLatex: formatPolynomial(poly, [shape.variable]),
    internalAnswer,
  };
}

// --------------------
// 検算
// --------------------

/**
 * 式の木に現れる変数名を集める。
 *
 * @param node 式の木
 * @param names 集め先
 */
function collectVariables(node: MathNode, names: Set<string>): void {
  switch (node.kind) {
    case "variable":
      names.add(node.name);
      break;
    case "number":
      break;
    case "add":
      for (const term of node.terms) collectVariables(term, names);
      break;
    case "mul":
      for (const factor of node.factors) collectVariables(factor, names);
      break;
    case "div":
      collectVariables(node.left, names);
      collectVariables(node.right, names);
      break;
    case "pow":
      collectVariables(node.base, names);
      break;
    case "neg":
      collectVariables(node.operand, names);
      break;
    case "sqrt":
      collectVariables(node.operand, names);
      break;
    case "paren":
      collectVariables(node.inner, names);
      break;
  }
}

/** 整理された一次式の1つの項 */
type SimplifiedTerm = { kind: "x" | "constant"; variable: string | null };

/**
 * 整理された一次式の項（`x`、`3x`、`-\frac{1}{2}x`、`5`）として読む。
 *
 * @param node 項の式の木
 * @returns 項の種類。括弧や割り算など整理されていない形・係数0は null
 */
function readSimplifiedTerm(node: MathNode): SimplifiedTerm | null {
  const body = node.kind === "neg" ? node.operand : node;
  if (body.kind === "variable") return { kind: "x", variable: body.name };
  if (body.kind === "number") {
    return body.value.num === 0n ? null : { kind: "constant", variable: null };
  }
  // 係数 ±1 は `x` `-x` と書くので、`1x` `-1x` は整理された形ではない
  if (body.kind !== "mul" || body.factors.length !== 2) return null;
  const [coefficientNode, variableNode] = body.factors as [MathNode, MathNode];
  if (
    coefficientNode.kind !== "number" ||
    coefficientNode.value.num === 0n ||
    (coefficientNode.value.num === 1n && coefficientNode.value.den === 1n) ||
    variableNode.kind !== "variable"
  ) {
    return null;
  }
  return { kind: "x", variable: variableNode.name };
}

/**
 * 答えが、括弧のない整理された一次式かを判定する。
 * x の項と定数項は、それぞれ多くても1つ。
 *
 * @param answer 答えの式の木
 * @param variable 問題の変数名
 * @returns 整理された形なら true
 */
function isSimplifiedLinear(answer: MathNode, variable: string): boolean {
  const nodes = answer.kind === "add" ? answer.terms : [answer];
  let xCount = 0;
  let constantCount = 0;
  for (const node of nodes) {
    const term = readSimplifiedTerm(node);
    if (term === null) return false;
    if (term.kind === "constant") {
      constantCount += 1;
    } else if (term.variable === variable) {
      xCount += 1;
    } else {
      return false;
    }
  }
  return xCount <= 1 && constantCount <= 1;
}

/**
 * 値が生成器の答え（傾きと切片）かを判定する。
 *
 * @param value 調べる値
 * @returns 答えの形なら true
 */
function isLinearAnswer(value: unknown): value is LinearAnswer {
  const record = value as Record<string, unknown> | null;
  if (typeof record !== "object" || record === null) return false;
  const { slope, intercept } = record;
  return isRationalValue(slope) && isRationalValue(intercept);
}

/**
 * 問題と答えを5点に代入して一致するか調べる。生成器の答えがあれば、それとも一致を確かめる。
 *
 * @param problem 問題の式の木
 * @param answer 答えの式の木
 * @param variable 変数名
 * @param internalAnswer 生成器が持つ答え（なければ undefined）
 * @returns すべての点で一致すれば true
 */
function agreesAtCheckPoints(
  problem: MathNode,
  answer: MathNode,
  variable: string,
  internalAnswer: unknown,
): boolean {
  if (internalAnswer !== undefined && !isLinearAnswer(internalAnswer)) return false;
  for (const point of CHECK_POINTS) {
    const env = { [variable]: point };
    const expected = evaluate(problem, env);
    const actual = evaluate(answer, env);
    if (expected === null || actual === null || !equals(expected, actual)) return false;
    if (
      internalAnswer !== undefined &&
      !equals(actual, add(mul(internalAnswer.slope, point), internalAnswer.intercept))
    ) {
      return false;
    }
  }
  return true;
}

/**
 * 問題を解析し直して独立に評価し、整理された答えと一致するか検算する。
 *
 * @param problemLatex 問題の LaTeX
 * @param answerLatex 答えの LaTeX
 * @param internalAnswer 生成器が持つ答え（なければ undefined）
 * @returns 一致すれば true。解析できない場合も false
 */
function verify(
  problemLatex: string,
  answerLatex: string,
  internalAnswer: unknown,
): boolean {
  const problem = parseLatex(problemLatex);
  const answer = parseAnswerLatex(answerLatex);
  if (!problem.ok || problem.statement.kind !== "expression") return false;
  if (!answer.ok || !("expression" in answer)) return false;
  const names = new Set<string>();
  collectVariables(problem.statement.expr, names);
  const [variable] = [...names];
  if (names.size !== 1 || variable === undefined) return false;
  if (!isSimplifiedLinear(answer.expression, variable)) return false;
  return agreesAtCheckPoints(problem.statement.expr, answer.expression, variable, internalAnswer);
}

// --------------------
// 難易度・重複判定
// --------------------

/**
 * 式の木に現れる数の絶対値の最大を求める。分数が現れたら Infinity とする。
 *
 * @param node 式の木
 * @returns 絶対値の最大
 */
function maxNumber(node: MathNode): number {
  switch (node.kind) {
    case "number":
      return node.value.den === 1n ? Number(node.value.num < 0n ? -node.value.num : node.value.num) : Infinity;
    case "variable":
      return 0;
    case "add":
      return Math.max(0, ...node.terms.map(maxNumber));
    case "mul":
      return Math.max(0, ...node.factors.map(maxNumber));
    case "div":
      return Math.max(maxNumber(node.left), maxNumber(node.right));
    case "pow":
      return maxNumber(node.base);
    case "neg":
      return maxNumber(node.operand);
    case "sqrt":
      return maxNumber(node.operand);
    case "paren":
      return maxNumber(node.inner);
  }
}

/**
 * 問題の LaTeX から難易度を判定する。式に書かれた数の絶対値の最大で分ける。
 * 10以上（2桁）または分数を含む → 発展、6以上 → 標準、それ以外は基礎。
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
  return `linexp:${formatNode(parsed.statement.expr)}`;
}

// --------------------
// 型定義の本体
// --------------------

/**
 * 解析済みの文から元の問題の形を取り出す。
 * 変数が1種類で、展開すると1次になる式のうち、括弧付きの項と単純な項の和で書かれたものが対象。
 *
 * @param statement 解析済みの文
 * @returns 雛形。合わなければ null
 */
function detect(statement: Statement): SimilarTemplate | null {
  if (statement.kind !== "expression") return null;
  const poly = toPolynomial(statement.expr);
  if (poly === null || degree(poly) !== 1) return null;
  const names = variables(poly);
  const [variable] = names;
  if (names.length !== 1 || variable === undefined) return null;
  const terms = readTerms(statement.expr);
  return terms === null ? null : templateOf(variable, terms);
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

/** 一次式の計算 */
export const linearExpression: ProblemTypeDefinition = {
  id: "linearExpression",
  label: "一次式の計算",
  keywords: ["計算", "計算しなさい", "簡単にしなさい"],
  detect,
  defaultParameters: defaultParametersOf,
  generate,
  verify,
  difficultyOf,
  canonicalKey,
};
