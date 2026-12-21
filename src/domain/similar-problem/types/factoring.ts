import type { MathNode, Statement } from "../ast";
import { formatNode } from "../latex-format";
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
import { equals, isRationalValue, rational } from "../rational";
import {
  collectVariables,
  containsParen,
  exactIntegerSqrt,
  fitQuadratic,
  formatQuadratic,
  integerOf,
  maxNumber,
  sameQuadratic,
  valuesOfNode,
} from "./equation-support";
import type { IntegerQuadratic, QuadraticFit } from "./equation-support";
import {
  COEFFICIENT_KEY,
  coefficientAndConstantRanges,
  CONSTANT_KEY,
  drawNumber,
  FACTORED_ADVANCED_MIN,
  FACTORED_STANDARD_MIN,
  findRange,
  gcd,
  MAX_DRAW_TRIES,
  noAnswerConditions,
  NUMBER_LIMIT,
} from "./parameter-support";

// --------------------
// 型定義
// --------------------

/** 公式の種類 */
type FactoringKind = "common-factor" | "sum-product" | "square" | "difference-of-squares";

/** 雛形に持たせる、生成に使う形。数の大きさは持たず、有無と符号だけを持つ */
type Skeleton = {
  /** 共通因数の数がない（1）か */
  gUnit: boolean;
  /** 括弧の中の先頭の係数がない（1）か。平方・平方の差では `mx` の m が1か */
  leadUnit: boolean;
  /** x の項が負か */
  bNegative: boolean;
  /** 定数項が負か（和と積の形だけで使う） */
  cNegative: boolean;
};

/** 雛形から読み出した、生成に使う形 */
type ReadShape = {
  variable: string;
  kind: FactoringKind;
  skeleton: Skeleton;
};

/** 生成に使う数の範囲 */
type NumberRanges = {
  coefficient: ParameterRange;
  constant: ParameterRange;
};

/** 答えの1項（1次式 `ux+p`）の数 */
type LinearFactor = { u: number; p: number };

/** 生成した因数分解の答え。問題の係数と、答えの LaTeX を持つ */
type Factorization = IntegerQuadratic & { answerLatex: string };

/** 答えの積の1つの因数を読んだ結果 */
type FactorItem =
  | { kind: "number" }
  | { kind: "linear"; count: number }
  | { kind: "quadratic" };

// --------------------
// 定数
// --------------------

/** 定数のパラメータの表示名 */
const CONSTANT_LABEL = "因数の定数の絶対値";

/** 公式の種類の一覧 */
const FACTORING_KINDS: readonly FactoringKind[] = [
  "common-factor",
  "sum-product",
  "square",
  "difference-of-squares",
];

// --------------------
// パラメータ
// --------------------

/**
 * 雛形のパラメータから、係数・定数の範囲を取り出す。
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
    typeof record.gUnit === "boolean" &&
    typeof record.leadUnit === "boolean" &&
    typeof record.bNegative === "boolean" &&
    typeof record.cNegative === "boolean"
  );
}

/**
 * 値が公式の種類かを判定する。
 *
 * @param value 調べる値
 * @returns 公式の種類なら true
 */
function isFactoringKind(value: unknown): value is FactoringKind {
  return FACTORING_KINDS.includes(value as FactoringKind);
}

/**
 * 雛形の shape を生成用の形として読み出す。
 *
 * @param template 雛形
 * @returns 読み出した形。型が違う・内容が不正なら null
 */
function readShape(template: SimilarTemplate): ReadShape | null {
  if (template.typeId !== "factoring") return null;
  const { variable, kind, skeleton } = template.shape;
  if (typeof variable !== "string" || typeof skeleton !== "string" || !isFactoringKind(kind)) {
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
 * 1次式 `ux+p` を LaTeX にする。x の係数1は書かない。
 *
 * @param factor 1次式の数
 * @param variable 変数名
 * @returns `2x-1` のような LaTeX
 */
function formatLinear(factor: LinearFactor, variable: string): string {
  const x = factor.u === 1 ? variable : `${factor.u}${variable}`;
  return `${x}${factor.p < 0 ? "-" : "+"}${Math.abs(factor.p)}`;
}

/**
 * 1次式を、順序が決まるように比べる（x の係数、次に定数の小さい順）。
 *
 * @param left 1次式
 * @param right 1次式
 * @returns left が先なら負、right が先なら正
 */
function compareLinear(left: LinearFactor, right: LinearFactor): number {
  return left.u === right.u ? left.p - right.p : left.u - right.u;
}

/**
 * 共通因数の数を LaTeX の先頭に付ける形にする。1は書かない。
 *
 * @param g 共通因数
 * @returns `` または `3`
 */
function prefixOf(g: number): string {
  return g === 1 ? "" : `${g}`;
}

/**
 * 共通因数と x の係数を、形に従って選ぶ。1の形なら1、そうでなければ範囲から選ぶ。
 *
 * @param unit 1の形か
 * @param range 範囲
 * @param rng 乱数
 * @returns 選んだ数
 */
function drawOrOne(unit: boolean, range: ParameterRange, rng: Rng): number {
  return unit ? 1 : drawNumber(range, rng);
}

/**
 * 共通因数をくくり出す形 `g x (ux+m)` の問題と答えを作る。
 *
 * @param shape 読み出した形
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 因数分解の組。使えない組になったら null
 */
function buildCommonFactor(shape: ReadShape, ranges: NumberRanges, rng: Rng): Factorization | null {
  const { skeleton, variable } = shape;
  const g = drawOrOne(skeleton.gUnit, ranges.coefficient, rng);
  const u = drawOrOne(skeleton.leadUnit, ranges.coefficient, rng);
  const magnitude = drawNumber(ranges.constant, rng);
  if (gcd(u, magnitude) !== 1) return null;
  const m = skeleton.bNegative ? -magnitude : magnitude;
  return {
    a: g * u,
    b: g * m,
    c: 0,
    answerLatex: `${prefixOf(g)}${variable}(${formatLinear({ u, p: m }, variable)})`,
  };
}

/**
 * 完全平方の形 `g (mx±n)^2` の問題と答えを作る。
 *
 * @param shape 読み出した形
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 因数分解の組。使えない組になったら null
 */
function buildSquare(shape: ReadShape, ranges: NumberRanges, rng: Rng): Factorization | null {
  const { skeleton, variable } = shape;
  const g = drawOrOne(skeleton.gUnit, ranges.coefficient, rng);
  const m = drawOrOne(skeleton.leadUnit, ranges.coefficient, rng);
  const magnitude = drawNumber(ranges.constant, rng);
  if (gcd(m, magnitude) !== 1) return null;
  const n = skeleton.bNegative ? -magnitude : magnitude;
  return {
    a: g * m * m,
    b: 2 * g * m * n,
    c: g * n * n,
    answerLatex: `${prefixOf(g)}(${formatLinear({ u: m, p: n }, variable)})^2`,
  };
}

/**
 * 平方の差の形 `g (mx+n)(mx-n)` の問題と答えを作る。
 *
 * @param shape 読み出した形
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 因数分解の組。使えない組になったら null
 */
function buildDifference(shape: ReadShape, ranges: NumberRanges, rng: Rng): Factorization | null {
  const { skeleton, variable } = shape;
  const g = drawOrOne(skeleton.gUnit, ranges.coefficient, rng);
  const m = drawOrOne(skeleton.leadUnit, ranges.coefficient, rng);
  const n = drawNumber(ranges.constant, rng);
  if (gcd(m, n) !== 1) return null;
  const plus = formatLinear({ u: m, p: n }, variable);
  const minus = formatLinear({ u: m, p: -n }, variable);
  return {
    a: g * m * m,
    b: 0,
    c: -g * n * n,
    answerLatex: `${prefixOf(g)}(${plus})(${minus})`,
  };
}

/**
 * 和と積の形 `g (ux+p)(vx+q)` の問題と答えを作る。x の項・定数項の符号は雛形に合わせる。
 *
 * @param shape 読み出した形
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 因数分解の組。使えない組になったら null
 */
function buildSumProduct(shape: ReadShape, ranges: NumberRanges, rng: Rng): Factorization | null {
  const { skeleton, variable } = shape;
  const g = drawOrOne(skeleton.gUnit, ranges.coefficient, rng);
  const u = drawOrOne(skeleton.leadUnit, ranges.coefficient, rng);
  const v = skeleton.leadUnit || rng.nextInt(0, 1) === 1 ? 1 : drawNumber(ranges.coefficient, rng);
  const first = drawNumber(ranges.constant, rng);
  const second = drawNumber(ranges.constant, rng);
  // 定数項が正なら同じ符号（x の項の符号）、負なら片方だけを負にする
  const firstNegative = skeleton.cNegative ? rng.nextInt(0, 1) === 1 : skeleton.bNegative;
  const secondNegative = skeleton.cNegative ? !firstNegative : skeleton.bNegative;
  const p = firstNegative ? -first : first;
  const q = secondNegative ? -second : second;
  if (gcd(u, first) !== 1 || gcd(v, second) !== 1) return null;
  if (u * q === v * p) return null;
  const middle = u * q + v * p;
  if (middle === 0 || middle < 0 !== skeleton.bNegative) return null;
  const ordered = [
    { u, p },
    { u: v, p: q },
  ].sort(compareLinear);
  const [low, high] = ordered as [LinearFactor, LinearFactor];
  return {
    a: g * u * v,
    b: g * middle,
    c: g * p * q,
    answerLatex: `${prefixOf(g)}(${formatLinear(low, variable)})(${formatLinear(high, variable)})`,
  };
}

/**
 * 公式の種類に従って、因数を選んで問題と答えを作る。
 *
 * @param shape 読み出した形
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 因数分解の組。使えない組になったら null
 */
function buildFactorization(shape: ReadShape, ranges: NumberRanges, rng: Rng): Factorization | null {
  switch (shape.kind) {
    case "common-factor":
      return buildCommonFactor(shape, ranges, rng);
    case "square":
      return buildSquare(shape, ranges, rng);
    case "difference-of-squares":
      return buildDifference(shape, ranges, rng);
    case "sum-product":
      return buildSumProduct(shape, ranges, rng);
  }
}

/**
 * 答えの LaTeX に現れる数（共通因数・因数の数。指数は含まない）が、難易度の上限内かを判定する。
 *
 * @param answerLatex 答えの LaTeX
 * @param difficulty 難易度
 * @returns 上限内なら true
 */
function withinAnswerLimit(answerLatex: string, difficulty: Difficulty): boolean {
  const withoutExponent = answerLatex.replace(/\^2/g, "");
  for (const text of withoutExponent.match(/\d+/g) ?? []) {
    if (Number(text) > NUMBER_LIMIT[difficulty]) return false;
  }
  return true;
}

/**
 * 因数を1組選び、展開して問題にする。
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
  const built = buildFactorization(shape, ranges, rng);
  if (built === null || !withinAnswerLimit(built.answerLatex, difficulty)) return null;
  return {
    problemLatex: formatQuadratic(built, shape.variable),
    answerLatex: built.answerLatex,
    internalAnswer: [rational(built.a), rational(built.b), rational(built.c)],
  };
}

/**
 * 1問作る。因数を先に選んで展開し、数は雛形のパラメータの範囲から選ぶ。条件に合う組が出るまで引き直す。
 * 答えに現れる数（共通因数・因数の数）は範囲の上限に収まる。
 *
 * @param template 雛形
 * @param difficulty 難易度（答えに現れる数の上限に使う）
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
 * 係数が整数の2次式で、判別式が平方数になる（整数の範囲でさらに因数分解できる）かを判定する。
 *
 * @param a 2次の係数
 * @param b 1次の係数
 * @param c 定数項
 * @returns 因数分解できれば true
 */
function isReducible(a: number, b: number, c: number): boolean {
  return exactIntegerSqrt(b * b - 4 * a * c) !== null;
}

/**
 * 係数が正の整数で互いに素な1次式 `ux+p` かを判定する（`p` が 0 のときは `x` だけ）。
 *
 * @param fit あてはめた係数
 * @returns 条件に合えば true
 */
function isPrimitiveLinear(fit: QuadraticFit): boolean {
  const u = integerOf(fit.b);
  const p = integerOf(fit.c);
  if (fit.a.num !== 0n || u === null || p === null || u < 1) return false;
  return gcd(u, p) === 1;
}

/**
 * 係数が整数で、先頭が正、互いに素、さらに因数分解できない2次式かを判定する。
 *
 * @param fit あてはめた係数
 * @returns 条件に合えば true
 */
function isIrreducibleQuadratic(fit: QuadraticFit): boolean {
  const a = integerOf(fit.a);
  const b = integerOf(fit.b);
  const c = integerOf(fit.c);
  if (a === null || b === null || c === null || a < 1) return false;
  if (gcd(gcd(a, b), c) !== 1) return false;
  return !isReducible(a, b, c);
}

/**
 * 括弧の中身を評価して、1次式か、それ以上分解できない2次式かを判定する。
 *
 * @param inner 括弧の中の式の木
 * @param variable 変数名
 * @returns 1次式なら linear、2次式なら quadratic。条件に合わなければ null
 */
function readParenItem(inner: MathNode, variable: string): FactorItem | null {
  const values = valuesOfNode(inner, variable);
  const fit = values === null ? null : fitQuadratic(values);
  if (fit === null) return null;
  if (fit.a.num === 0n) return isPrimitiveLinear(fit) ? { kind: "linear", count: 1 } : null;
  return isIrreducibleQuadratic(fit) ? { kind: "quadratic" } : null;
}

/**
 * 積の1つの因数を読む。
 *
 * @param item 因数の式の木
 * @param variable 変数名
 * @returns 因数の種類。答えの因数として認められない形は null
 */
function readFactorItem(item: MathNode, variable: string): FactorItem | null {
  if (item.kind === "number") {
    const isCommon = item.value.den === 1n && item.value.num >= 2n;
    return isCommon ? { kind: "number" } : null;
  }
  if (item.kind === "variable") {
    return item.name === variable ? { kind: "linear", count: 1 } : null;
  }
  if (item.kind === "paren") return readParenItem(item.inner, variable);
  if (item.kind !== "pow" || item.exponent !== 2) return null;
  if (item.base.kind === "variable") {
    return item.base.name === variable ? { kind: "linear", count: 2 } : null;
  }
  const base = item.base.kind === "paren" ? readParenItem(item.base.inner, variable) : null;
  return base !== null && base.kind === "linear" ? { kind: "linear", count: 2 } : null;
}

/**
 * 答えが、積の形で、共通因数が外に出ていて、それ以上因数分解できない形かを判定する。
 * 共通因数は2以上の整数が1つだけ、1次式は係数が正で互いに素、2次式が残るならそれは因数分解できないもの。
 *
 * @param node 答えの式の木
 * @param variable 変数名
 * @returns 完全に因数分解された積の形なら true
 */
function isFullyFactored(node: MathNode, variable: string): boolean {
  if (node.kind !== "mul" && node.kind !== "pow") return false;
  const items = node.kind === "mul" ? node.factors : [node];
  let numbers = 0;
  for (const item of items) {
    const read = readFactorItem(item, variable);
    if (read === null) return false;
    if (read.kind === "number") numbers += 1;
  }
  return numbers <= 1;
}

/**
 * 生成器が持つ答え（2次・1次・定数項の係数）が、あてはめた係数と一致するか調べる。
 *
 * @param internalAnswer 生成器が持つ答え
 * @param fit あてはめた係数
 * @returns 一致すれば true
 */
function matchesInternalAnswer(internalAnswer: unknown, fit: QuadraticFit): boolean {
  if (!Array.isArray(internalAnswer) || internalAnswer.length !== 3) return false;
  const [a, b, c] = internalAnswer as unknown[];
  if (!isRationalValue(a) || !isRationalValue(b) || !isRationalValue(c)) return false;
  return sameQuadratic({ a, b, c }, fit);
}

/**
 * 問題と答えを解析し直し、7つの点で評価して一致するか、答えが完全に因数分解された積の形かを検算する。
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
  if (names.size !== 1 || variable === undefined || containsParen(expr)) return false;
  const problemValues = valuesOfNode(expr, variable);
  const fit = problemValues === null ? null : fitQuadratic(problemValues);
  if (problemValues === null || fit === null || fit.a.num === 0n) return false;
  const answer = parseAnswerLatex(answerLatex);
  if (!answer.ok || !("expression" in answer)) return false;
  const answerValues = valuesOfNode(answer.expression, variable);
  if (answerValues === null) return false;
  for (const [index, value] of answerValues.entries()) {
    const expected = problemValues[index];
    if (expected === undefined || !equals(value, expected)) return false;
  }
  if (!isFullyFactored(answer.expression, variable)) return false;
  return internalAnswer === undefined || matchesInternalAnswer(internalAnswer, fit);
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
  if (!parsed.ok || parsed.statement.kind !== "expression") return "advanced";
  const largest = maxNumber(parsed.statement.expr);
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
  if (!parsed.ok || parsed.statement.kind !== "expression") return problemLatex;
  return `factor:${formatNode(parsed.statement.expr)}`;
}

// --------------------
// 型の判定
// --------------------

/**
 * 整数係数の2次式から、公式の種類と生成用の形を決める。
 * 先頭が正で、整数の範囲で因数分解できるものだけを対象にする。
 *
 * @param quadratic 係数
 * @returns 公式の種類と形、共通因数。因数分解できない・対応しない形は null
 */
function classify(quadratic: IntegerQuadratic): { kind: FactoringKind; skeleton: Skeleton; g: number } | null {
  const { a, b, c } = quadratic;
  const g = gcd(gcd(a, b), c);
  const inner = { a: a / g, b: b / g, c: c / g };
  const bNegative = b < 0;
  const cNegative = c < 0;
  const leadUnit = inner.a === 1;
  const gUnit = g === 1;
  if (c === 0) {
    if (b === 0) return null;
    return { kind: "common-factor", skeleton: { gUnit, leadUnit, bNegative, cNegative: false }, g };
  }
  if (b === 0) {
    const isDifference =
      c < 0 && exactIntegerSqrt(inner.a) !== null && exactIntegerSqrt(-inner.c) !== null;
    if (!isDifference) return null;
    return {
      kind: "difference-of-squares",
      skeleton: { gUnit, leadUnit, bNegative: false, cNegative: false },
      g,
    };
  }
  const discriminant = inner.b * inner.b - 4 * inner.a * inner.c;
  if (exactIntegerSqrt(discriminant) === null) return null;
  if (discriminant === 0) {
    return { kind: "square", skeleton: { gUnit, leadUnit, bNegative, cNegative: false }, g };
  }
  return { kind: "sum-product", skeleton: { gUnit, leadUnit, bNegative, cNegative }, g };
}

/**
 * 符号の並び（x の項、定数項の順。0の項は除く）を文字列にする。
 *
 * @param quadratic 係数
 * @returns `--` のような符号の並び
 */
function signsOf(quadratic: IntegerQuadratic): string {
  let signs = "";
  if (quadratic.b !== 0) signs += quadratic.b < 0 ? "-" : "+";
  if (quadratic.c !== 0) signs += quadratic.c < 0 ? "-" : "+";
  return signs;
}

/**
 * 解析済みの式から、括弧がなく、整数係数で、先頭が正の、1変数の2次式の係数を取り出す。
 *
 * @param statement 解析済みの文
 * @returns 変数名と係数。対応しない形は null
 */
function readIntegerQuadratic(
  statement: Statement,
): { variable: string; quadratic: IntegerQuadratic } | null {
  if (statement.kind !== "expression" || containsParen(statement.expr)) return null;
  const polynomial = toPolynomial(statement.expr);
  if (polynomial === null || degree(polynomial) !== 2) return null;
  const [variable] = variables(polynomial);
  if (variables(polynomial).length !== 1 || variable === undefined) return null;
  const a = integerOf(coefficient(polynomial, { [variable]: 2 }));
  const b = integerOf(coefficient(polynomial, { [variable]: 1 }));
  const c = integerOf(coefficient(polynomial, {}));
  if (a === null || b === null || c === null || a < 1) return null;
  return { variable, quadratic: { a, b, c } };
}

/**
 * 解析済みの文から元の問題の形を取り出す。
 * 括弧のない、先頭の係数が正の整数の2次式で、整数の範囲で因数分解できるものが対象
 * （共通因数をくくり出すもの・和と積・完全平方・平方の差）。
 *
 * @param statement 解析済みの文
 * @returns 雛形。合わなければ null
 */
function detect(statement: Statement): SimilarTemplate | null {
  const read = readIntegerQuadratic(statement);
  if (read === null) return null;
  const classified = classify(read.quadratic);
  if (classified === null) return null;
  return {
    typeId: "factoring",
    shape: {
      variable: read.variable,
      kind: classified.kind,
      skeleton: JSON.stringify(classified.skeleton),
      hasCommonFactor: classified.g > 1,
      leadingNotOne: read.quadratic.a !== 1,
      signs: signsOf(read.quadratic),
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

/** 因数分解 */
export const factoring: ProblemTypeDefinition = {
  id: "factoring",
  label: "因数分解",
  keywords: ["因数分解しなさい", "因数分解"],
  detect,
  defaultParameters: defaultParametersOf,
  answerConditions: noAnswerConditions,
  generate,
  verify,
  difficultyOf,
  canonicalKey,
};
