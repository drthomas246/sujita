import type { MathNode, Statement } from "../ast";
import { evaluate } from "../evaluate";
import { formatRational } from "../latex-format";
import { parseAnswerLatex, parseLatex } from "../latex-parser";
import type {
  Difficulty,
  GeneratedProblem,
  ParameterRange,
  ProblemTypeDefinition,
  SimilarTemplate,
} from "../problem-type";
import type { Rng } from "../rng";
import {
  add,
  div,
  equals,
  isRationalValue,
  mul,
  neg,
  rational,
  sub,
  toKey,
} from "../rational";
import type { Rational } from "../rational";
import { noAnswerConditions } from "./parameter-support";

// --------------------
// 型定義
// --------------------

/** 演算子の種類 */
type Operator = "add" | "sub" | "mul" | "div";

/**
 * 正負の数の四則を平らに並べた形。
 * 先頭の符号、数の並び、数と数の間の演算子の並び（数より1つ少ない）で表す。
 * 負の数は値が負の数として持ち、出力時に括弧で囲む。
 */
type FlatExpression = {
  /** 式の先頭に付く `-` */
  leadingMinus: boolean;
  operands: Rational[];
  operators: Operator[];
};

// --------------------
// 定数
// --------------------

/** 演算子の LaTeX 表記 */
const OPERATOR_LATEX: Readonly<Record<Operator, string>> = {
  add: "+",
  sub: "-",
  mul: "\\times",
  div: "\\div",
};

/** 難易度ごとの、数の絶対値の上限 */
const OPERAND_LIMIT: Readonly<Record<Difficulty, number>> = {
  basic: 10,
  standard: 20,
  advanced: 12,
};

/** 数の絶対値の下限（1は係数や自明な演算になるため使わない） */
const OPERAND_MIN = 2;

/** 数のパラメータの key */
const OPERAND_KEY = "operand";

/** 難易度ごとの、答えの絶対値の上限（範囲外の大きな答えを除く） */
const ANSWER_LIMIT: Readonly<Record<Difficulty, number>> = {
  basic: 100,
  standard: 400,
  advanced: 200,
};

/** 基礎で許す項（加減でつながる塊）の最大数 */
const BASIC_MAX_TERMS = 3;

/** 基礎で許す絶対値の最大 */
const BASIC_MAX_ABSOLUTE = 10;

/** 標準で許す絶対値の最大。これを超えると発展 */
const STANDARD_MAX_ABSOLUTE = 20;

/** 発展で混ぜる分数の分母の範囲 */
const FRACTION_DENOMINATOR_MIN = 2;
const FRACTION_DENOMINATOR_MAX = 6;

/** 発展で混ぜる分数の分子の最大 */
const FRACTION_NUMERATOR_MAX = 9;

// --------------------
// 式の木 → 平らな形
// --------------------

/**
 * 数または括弧付きの数を数として取り出す。括弧の中が負の数ならその符号を保つ。
 *
 * @param node 調べる式の木
 * @returns 数の値。数でなければ null
 */
function leafValue(node: MathNode): Rational | null {
  if (node.kind === "number") return node.value;
  if (node.kind !== "paren") return null;
  const inner = node.inner;
  if (inner.kind === "number") return inner.value;
  if (inner.kind === "neg" && inner.operand.kind === "number") {
    return neg(inner.operand.value);
  }
  return null;
}

/**
 * 掛け算・割り算でつながる1つの項を、左から順に平らな並びへ足す。
 *
 * @param node 項の式の木
 * @param flat 足し込み先
 * @returns 対応する形なら true。括弧つきの式や累乗など未対応の形なら false
 */
function appendProduct(node: MathNode, flat: FlatExpression): boolean {
  if (node.kind === "mul") {
    for (const [index, factor] of node.factors.entries()) {
      if (index > 0) flat.operators.push("mul");
      if (!appendProduct(factor, flat)) return false;
    }
    return node.factors.length > 0;
  }
  if (node.kind === "div" && node.style === "divsign") {
    if (!appendProduct(node.left, flat)) return false;
    const divisor = leafValue(node.right);
    if (divisor === null) return false;
    flat.operators.push("div");
    flat.operands.push(divisor);
    return true;
  }
  const value = leafValue(node);
  if (value === null) return false;
  flat.operands.push(value);
  return true;
}

/**
 * 式の木を、平らな形（数の並び・演算子の並び）にする。
 *
 * @param expr 式の木
 * @returns 平らな形。変数・累乗・平方根・入れ子の括弧を含む式は null
 */
function flatten(expr: MathNode): FlatExpression | null {
  const flat: FlatExpression = {
    leadingMinus: false,
    operands: [],
    operators: [],
  };
  const terms = expr.kind === "add" ? expr.terms : [expr];
  for (const [index, term] of terms.entries()) {
    const negative = term.kind === "neg";
    const body = term.kind === "neg" ? term.operand : term;
    if (index === 0) {
      flat.leadingMinus = negative;
    } else {
      flat.operators.push(negative ? "sub" : "add");
    }
    if (!appendProduct(body, flat)) return null;
  }
  return flat.operands.length >= 2 ? flat : null;
}

/**
 * 解析済みの文から平らな形を取り出す。
 *
 * @param statement 解析済みの文
 * @returns 平らな形。式でない・未対応の形は null
 */
function flattenStatement(statement: Statement): FlatExpression | null {
  return statement.kind === "expression" ? flatten(statement.expr) : null;
}

/**
 * LaTeX を解析して平らな形にする。
 *
 * @param latex 問題の LaTeX
 * @returns 平らな形。解析できない・未対応の形は null
 */
function flattenLatex(latex: string): FlatExpression | null {
  const parsed = parseLatex(latex);
  return parsed.ok ? flattenStatement(parsed.statement) : null;
}

/**
 * 項（加減でつながる塊）の数を数える。
 *
 * @param operators 演算子の並び
 * @returns 項の数
 */
function countTerms(operators: readonly Operator[]): number {
  let count = 1;
  for (const operator of operators) {
    if (operator === "add" || operator === "sub") count += 1;
  }
  return count;
}

// --------------------
// 平らな形 → LaTeX・値
// --------------------

/**
 * 平らな形を出題用の LaTeX にする。負の数は括弧で囲む。
 *
 * @param flat 平らな形
 * @returns LaTeX 文字列
 */
function formatFlat(flat: FlatExpression): string {
  let text = flat.leadingMinus ? "-" : "";
  for (const [index, operand] of flat.operands.entries()) {
    if (index > 0) text += OPERATOR_LATEX[flat.operators[index - 1] ?? "add"];
    text += formatRational(operand, { parenthesizeNegative: true });
  }
  return text;
}

/**
 * 平らな形を、掛け算・割り算を先に左から計算して求める（生成側の計算）。
 *
 * @param flat 平らな形
 * @returns 値。0で割る場合は null
 */
function valueOfFlat(flat: FlatExpression): Rational | null {
  let total = rational(0);
  let sign = flat.leadingMinus ? -1 : 1;
  let running = flat.operands[0] ?? rational(0);
  for (const [index, operator] of flat.operators.entries()) {
    const operand = flat.operands[index + 1] ?? rational(0);
    if (operator === "mul") {
      running = mul(running, operand);
    } else if (operator === "div") {
      if (operand.num === 0n) return null;
      running = div(running, operand);
    } else {
      total = signedAdd(total, running, sign);
      sign = operator === "sub" ? -1 : 1;
      running = operand;
    }
  }
  return signedAdd(total, running, sign);
}

/**
 * 符号付きで足す。
 *
 * @param total 現在の合計
 * @param value 足す値
 * @param sign 1 なら足し、-1 なら引く
 * @returns 新しい合計
 */
function signedAdd(total: Rational, value: Rational, sign: number): Rational {
  return sign < 0 ? sub(total, value) : add(total, value);
}

// --------------------
// パラメータ
// --------------------

/**
 * 難易度ごとの既定のパラメータ範囲。数の絶対値の範囲を返す。
 *
 * @param difficulty 難易度
 * @returns パラメータ範囲
 */
function defaultParameters(difficulty: Difficulty): ParameterRange[] {
  return [
    {
      key: OPERAND_KEY,
      label: "数の絶対値",
      min: OPERAND_MIN,
      max: OPERAND_LIMIT[difficulty],
      excludeZero: true,
    },
  ];
}

/**
 * 雛形のパラメータから数の範囲を取り出す。
 *
 * @param template 雛形
 * @returns 数の範囲。なければ null
 */
function operandRange(template: SimilarTemplate): ParameterRange | null {
  return template.parameters.find(isOperandRange) ?? null;
}

/**
 * 数の範囲のパラメータか判定する。
 *
 * @param parameter パラメータ
 * @returns 数の範囲なら true
 */
function isOperandRange(parameter: ParameterRange): boolean {
  return parameter.key === OPERAND_KEY;
}

// --------------------
// 雛形の読み書き
// --------------------

/**
 * 平らな形から雛形を作る。
 *
 * @param flat 平らな形
 * @returns 雛形
 */
function templateOf(flat: FlatExpression): SimilarTemplate {
  const negatives: number[] = [];
  for (const [index, operand] of flat.operands.entries()) {
    if (operand.num < 0n) negatives.push(index);
  }
  return {
    typeId: "integerArithmetic",
    shape: {
      operators: flat.operators.join(","),
      negatives: negatives.join(","),
      leadingMinus: flat.leadingMinus,
      hasDivision: flat.operators.includes("div"),
      termCount: countTerms(flat.operators),
    },
    parameters: defaultParameters("basic"),
    conditions: [],
  };
}

/**
 * 文字列を演算子の並びとして読む。
 *
 * @param text カンマ区切りの演算子
 * @returns 演算子の並び。不正な語を含めば null
 */
function readOperators(text: string): Operator[] | null {
  const operators: Operator[] = [];
  for (const word of text.split(",")) {
    if (word !== "add" && word !== "sub" && word !== "mul" && word !== "div") {
      return null;
    }
    operators.push(word);
  }
  return operators;
}

/** 雛形から読み出した、生成に使う形 */
type ReadShape = {
  leadingMinus: boolean;
  operators: Operator[];
  /** 負の数にする位置の集合 */
  negatives: ReadonlySet<number>;
};

/**
 * 雛形の shape を生成用の形として読み出す。
 *
 * @param template 雛形
 * @returns 読み出した形。型が違う・内容が不正なら null
 */
function readShape(template: SimilarTemplate): ReadShape | null {
  if (template.typeId !== "integerArithmetic") return null;
  const { operators: operatorText, negatives: negativeText, leadingMinus } =
    template.shape;
  if (
    typeof operatorText !== "string" ||
    typeof negativeText !== "string" ||
    typeof leadingMinus !== "boolean"
  ) {
    return null;
  }
  const operators = readOperators(operatorText);
  if (operators === null) return null;
  const negatives = new Set<number>();
  for (const word of negativeText === "" ? [] : negativeText.split(",")) {
    negatives.add(Number(word));
  }
  return { leadingMinus, operators, negatives };
}

// --------------------
// 生成
// --------------------

/**
 * 乱数で配列から1つ選ぶ。
 *
 * @param items 候補（空でない）
 * @param rng 乱数
 * @returns 選んだ要素
 */
function pick<T>(items: readonly T[], rng: Rng): T {
  return items[rng.nextInt(0, items.length - 1)] as T;
}

/**
 * 実行中の値を割り切れる、範囲内の正の整数の候補を集める。
 *
 * @param running 割られる値
 * @param range 数の範囲（0は除く）
 * @returns 割り切れる数の候補（値が整数でない場合は空）
 */
function exactDivisors(running: Rational, range: ParameterRange): number[] {
  const divisors: number[] = [];
  if (running.den !== 1n) return divisors;
  const magnitude = running.num < 0n ? -running.num : running.num;
  for (let d = Math.max(range.min, 1); d <= range.max; d += 1) {
    if (magnitude % BigInt(d) === 0n) divisors.push(d);
  }
  return divisors;
}

/**
 * 符号を付けた数を作る。
 *
 * @param magnitude 絶対値
 * @param negative 負にするか
 * @returns 有理数
 */
function signed(magnitude: number, negative: boolean): Rational {
  return rational(negative ? -magnitude : magnitude);
}

/**
 * 割り算の右側の数（除数）の絶対値を選ぶ。発展以外は割り切れる数だけを選ぶ。
 * 割られる値と同じ絶対値（`a÷a`）は、ほかに割り切れる数がないときだけ選ぶ。
 *
 * @param running 割られる値
 * @param range 数の範囲
 * @param difficulty 難易度
 * @param rng 乱数
 * @returns 除数の絶対値。割り切れる数がなければ null
 */
function pickDivisor(
  running: Rational,
  range: ParameterRange,
  difficulty: Difficulty,
  rng: Rng,
): number | null {
  if (difficulty === "advanced") {
    return rng.nextInt(Math.max(range.min, 1), range.max);
  }
  const divisors = exactDivisors(running, range);
  const magnitude = running.num < 0n ? -running.num : running.num;
  const others: number[] = [];
  for (const divisor of divisors) {
    if (BigInt(divisor) !== magnitude) others.push(divisor);
  }
  if (others.length > 0) return pick(others, rng);
  return divisors.length === 0 ? null : pick(divisors, rng);
}

/** 1つの数を1つの数で割る組（割られる数と除数の絶対値） */
type DivisionPair = { dividend: number; divisor: number };

/**
 * 1つの数を1つの数で割る組を選ぶ。商と除数を範囲から選び、割られる数＝商×除数とする（範囲を超える組は選ばない）。
 * 割られる数と除数が同じ（`a÷a`）組は、範囲にほかの組がないときだけ選ぶ。
 *
 * @param range 数の範囲
 * @param rng 乱数
 * @returns 選んだ組。範囲に組がなければ null
 */
function pickDivisionPair(range: ParameterRange, rng: Rng): DivisionPair | null {
  const low = Math.max(range.min, 1);
  const pairs: DivisionPair[] = [];
  const selfPairs: DivisionPair[] = [];
  for (let divisor = low; divisor <= range.max; divisor += 1) {
    selfPairs.push({ dividend: divisor, divisor });
    for (let quotient = Math.max(low, 2); quotient * divisor <= range.max; quotient += 1) {
      pairs.push({ dividend: quotient * divisor, divisor });
    }
  }
  if (pairs.length > 0) return pick(pairs, rng);
  return selfPairs.length === 0 ? null : pick(selfPairs, rng);
}

/**
 * 分数の数（絶対値）を作る。整数にならない既約分数にする。
 *
 * @param rng 乱数
 * @returns 絶対値が分数の有理数。作れなければ null
 */
function pickFraction(rng: Rng): Rational | null {
  const denominator = rng.nextInt(FRACTION_DENOMINATOR_MIN, FRACTION_DENOMINATOR_MAX);
  const numerator = rng.nextInt(1, FRACTION_NUMERATOR_MAX);
  const value = rational(numerator, denominator);
  return value.den === 1n ? null : value;
}

/**
 * 雛形の演算子の並びと符号の位置を保ち、雛形のパラメータの範囲から数だけを選び直した平らな形を作る。
 * 難易度は構造だけを決める。割り算は、基礎・標準では割り切れる数だけ、発展では割り切れなくてもよい。
 * 発展で割り算がない形のときは、数の1つを分数にする。
 *
 * @param shape 雛形から読み出した形
 * @param range 数の範囲（雛形のパラメータ）
 * @param difficulty 難易度
 * @param rng 乱数
 * @returns 平らな形。作れなければ null
 */
function buildFlat(
  shape: ReadShape,
  range: ParameterRange,
  difficulty: Difficulty,
  rng: Rng,
): FlatExpression | null {
  const operands: Rational[] = [];
  let running: Rational = rational(0);
  // 1つの数を割る形で、先に決めておいた除数
  let plannedDivisor: number | null = null;
  for (let index = 0; index <= shape.operators.length; index += 1) {
    const operator = index === 0 ? "add" : (shape.operators[index - 1] ?? "add");
    const negative = shape.negatives.has(index);
    let magnitude: number | null = null;
    if (operator === "div" && plannedDivisor !== null) {
      magnitude = plannedDivisor;
      plannedDivisor = null;
    } else if (operator === "div") {
      magnitude = pickDivisor(running, range, difficulty, rng);
    } else if (startsSingleDivision(shape, index, operator, difficulty)) {
      // 割られる数を先に選ぶと除数の候補が約数に偏り `a÷a` が多くなるため、商と除数から割られる数を作る
      const pair = pickDivisionPair(range, rng);
      if (pair === null) return null;
      magnitude = pair.dividend;
      plannedDivisor = pair.divisor;
    } else {
      magnitude = rng.nextInt(range.min, range.max);
    }
    if (magnitude === null || magnitude < 0) return null;
    if (magnitude === 0 && range.excludeZero) return null;
    const operand = signed(magnitude, negative);
    operands.push(operand);
    running = nextRunning(running, operator, operand);
  }
  const flat: FlatExpression = {
    leadingMinus: shape.leadingMinus,
    operands,
    operators: shape.operators,
  };
  return difficulty === "advanced" && !shape.operators.includes("div")
    ? withFraction(flat, shape, rng)
    : flat;
}

/**
 * この位置の数が、項の先頭にあって直後に割り算が続く（1つの数を1つの数で割る）かを判定する。
 * 発展は割り切れなくてよいため対象にしない。
 *
 * @param shape 雛形から読み出した形
 * @param index 数の位置
 * @param operator この数の前の演算子（先頭の数は add）
 * @param difficulty 難易度
 * @returns 1つの数を割る形の割られる数なら true
 */
function startsSingleDivision(
  shape: ReadShape,
  index: number,
  operator: Operator,
  difficulty: Difficulty,
): boolean {
  if (difficulty === "advanced") return false;
  const startsTerm = operator === "add" || operator === "sub";
  return startsTerm && shape.operators[index] === "div";
}

/**
 * 項の途中の値（掛け算・割り算を左から畳んだ値）を進める。
 *
 * @param running 直前までの項の値
 * @param operator 次の数の前の演算子（先頭の数は add）
 * @param operand 次の数
 * @returns 進めた値。項が切り替わる場合は次の数
 */
function nextRunning(
  running: Rational,
  operator: Operator,
  operand: Rational,
): Rational {
  if (operator === "mul") return mul(running, operand);
  if (operator === "div") return div(running, operand);
  return operand;
}

/**
 * 数の1つを分数に置き換える。符号は雛形のとおり保つ。
 *
 * @param flat 平らな形
 * @param shape 雛形から読み出した形
 * @param rng 乱数
 * @returns 分数を含む平らな形。分数を作れなければ null
 */
function withFraction(
  flat: FlatExpression,
  shape: ReadShape,
  rng: Rng,
): FlatExpression | null {
  const fraction = pickFraction(rng);
  if (fraction === null) return null;
  const index = rng.nextInt(0, flat.operands.length - 1);
  const operands = [...flat.operands];
  operands[index] = shape.negatives.has(index) ? neg(fraction) : fraction;
  return { ...flat, operands };
}

/**
 * 答えの絶対値が難易度ごとの上限以内かを調べる。
 *
 * @param value 答え
 * @param difficulty 難易度
 * @returns 上限以内なら true
 */
function isWithinAnswerLimit(value: Rational, difficulty: Difficulty): boolean {
  const magnitude = value.num < 0n ? -value.num : value.num;
  return magnitude <= BigInt(ANSWER_LIMIT[difficulty]) * value.den;
}

/**
 * 指定の難易度で1問作る。答えは平らな形を左から計算した値。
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
  // 項が多い形は基礎に収まらない
  if (difficulty === "basic" && countTerms(shape.operators) > BASIC_MAX_TERMS) {
    return null;
  }
  // 先頭の `-(-n)` は不自然な形なので作らない
  if (shape.leadingMinus && shape.negatives.has(0)) return null;
  const range = operandRange(template);
  if (range === null) return null;
  const flat = buildFlat(shape, range, difficulty, rng);
  if (flat === null) return null;
  const value = valueOfFlat(flat);
  if (value === null || !isWithinAnswerLimit(value, difficulty)) return null;
  return {
    problemLatex: formatFlat(flat),
    answerLatex: formatRational(value),
    internalAnswer: value,
  };
}

// --------------------
// 検算
// --------------------

/**
 * 答えの式の木が、符号付きの数だけ（`5`、`-\frac{3}{2}`）かを判定する。
 *
 * @param node 答えの式の木
 * @returns 数だけなら true
 */
function isPlainNumber(node: MathNode): boolean {
  if (node.kind === "number") return true;
  return node.kind === "neg" && node.operand.kind === "number";
}

/**
 * 問題を解析し直して独立に計算した値が、答えと一致するか検算する。
 * 答えは計算の途中式ではなく、1つの数でなければならない。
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
  if (!isPlainNumber(answer.expression)) return false;
  const expected = evaluate(problem.statement.expr, {});
  const actual = evaluate(answer.expression, {});
  if (expected === null || actual === null || !equals(expected, actual)) {
    return false;
  }
  return internalAnswer === undefined
    ? true
    : isRationalValue(internalAnswer) && equals(internalAnswer, actual);
}

// --------------------
// 難易度・重複判定
// --------------------

/**
 * 数の絶対値の最大を求める。
 *
 * @param operands 数の並び
 * @returns 絶対値の最大（分数は切り上げずに比べるため、分子÷分母で比べる）
 */
function maxAbsolute(operands: readonly Rational[]): Rational {
  let max = rational(0);
  for (const operand of operands) {
    const abs = operand.num < 0n ? neg(operand) : operand;
    if (abs.num * max.den > max.num * abs.den) max = abs;
  }
  return max;
}

/**
 * 問題の LaTeX から難易度を判定する。
 * 分数（数または答え）を含む、または絶対値が20を超える → 発展。
 * 項が4つ以上、または絶対値が10を超える → 標準。それ以外は基礎。
 *
 * @param problemLatex 問題の LaTeX
 * @returns 難易度。読めない形は発展
 */
function difficultyOf(problemLatex: string): Difficulty {
  const flat = flattenLatex(problemLatex);
  if (flat === null) return "advanced";
  const value = valueOfFlat(flat);
  const hasFraction =
    value === null ||
    value.den !== 1n ||
    flat.operands.some(isNonInteger);
  const largest = maxAbsolute(flat.operands);
  if (hasFraction || largest.num > BigInt(STANDARD_MAX_ABSOLUTE) * largest.den) {
    return "advanced";
  }
  const exceedsBasic =
    countTerms(flat.operators) > BASIC_MAX_TERMS ||
    largest.num > BigInt(BASIC_MAX_ABSOLUTE) * largest.den;
  return exceedsBasic ? "standard" : "basic";
}

/**
 * 整数でない数かを判定する。
 *
 * @param value 調べる数
 * @returns 整数でなければ true
 */
function isNonInteger(value: Rational): boolean {
  return value.den !== 1n;
}

/**
 * 重複判定用の正準キーを作る。先頭の符号・数・演算子の並びで決める。
 *
 * @param problemLatex 問題の LaTeX
 * @returns 正準キー。読めない形は LaTeX そのもの
 */
function canonicalKey(problemLatex: string): string {
  const flat = flattenLatex(problemLatex);
  if (flat === null) return problemLatex;
  const operands = flat.operands.map(toKey).join(",");
  return `int:${flat.leadingMinus ? "-" : "+"}|${flat.operators.join(",")}|${operands}`;
}

// --------------------
// 型定義の本体
// --------------------

/**
 * 解析済みの文から元の問題の形を取り出す。変数のない、四則だけの式が対象。
 *
 * @param statement 解析済みの文
 * @returns 雛形。合わなければ null
 */
function detect(statement: Statement): SimilarTemplate | null {
  const flat = flattenStatement(statement);
  return flat === null ? null : templateOf(flat);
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

/** 正負の数の四則 */
export const integerArithmetic: ProblemTypeDefinition = {
  id: "integerArithmetic",
  label: "正負の数の四則",
  keywords: ["計算", "計算しなさい"],
  detect,
  defaultParameters: defaultParametersOf,
  answerConditions: noAnswerConditions,
  generate,
  verify,
  difficultyOf,
  canonicalKey,
};
