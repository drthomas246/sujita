import type { MathNode, Statement } from "../ast";
import { evaluate } from "../evaluate";
import { formatAnswer, formatEquation, formatNode, formatSystem } from "../latex-format";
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
  compare,
  div,
  equals,
  isRationalValue,
  mul,
  neg,
  rational,
  sub,
} from "../rational";
import type { Rational } from "../rational";
import { collectVariables, sideDifference } from "./equation-support";

// --------------------
// 型定義
// --------------------

/** 左辺の1つの項 `±kv` の形。数の大きさは持たず、変数と符号と係数1かどうかだけを持つ */
type VariableTerm = {
  variable: string;
  negative: boolean;
  /** 係数の絶対値が1（`x` と書く）か */
  unit: boolean;
};

/** 1つの式 `項(+項)=整数` の左辺の形（項は1つか2つ） */
type EquationSkeleton = VariableTerm[];

/** 生成に使う数の範囲 */
type NumberRanges = {
  coefficient: ParameterRange;
  solution: ParameterRange;
};

/** 式を `a·v1 + b·v2 = c` の形にしたときの係数と右辺 */
type LinearForm = {
  a: Rational;
  b: Rational;
  c: Rational;
};

/** 解析済みの連立方程式の2つの式 */
type SystemEquations = Array<{ left: MathNode; right: MathNode }>;

// --------------------
// 定数
// --------------------

/** 難易度ごとの、係数・解の絶対値の上限 */
const NUMBER_LIMIT: Readonly<Record<Difficulty, number>> = {
  basic: 5,
  standard: 9,
  advanced: 12,
};

/** 標準と判定する数の絶対値の下限 */
const STANDARD_MIN_NUMBER = 6;

/** 発展と判定する数の絶対値の下限 */
const ADVANCED_MIN_NUMBER = 10;

/** 係数の下限（係数1は書かない形にするため2から） */
const COEFFICIENT_MIN = 2;

/** 係数のパラメータの key */
const COEFFICIENT_KEY = "coefficient";

/** 解の絶対値のパラメータの key */
const SOLUTION_KEY = "solution";

/** 1回の生成で、使える組が出るまで数を引き直す回数の上限 */
const MAX_DRAW_TRIES = 60;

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
 * `x`、`3x`、`-y` のような変数の項（先頭に `-` が付いてもよい）を読む。
 *
 * @param node 項の式の木
 * @returns 変数の項。それ以外は null
 */
function readVariableTerm(node: MathNode): VariableTerm | null {
  const negative = node.kind === "neg";
  const body = node.kind === "neg" ? node.operand : node;
  if (body.kind === "variable") return { variable: body.name, negative, unit: true };
  if (body.kind !== "mul" || body.factors.length !== 2) return null;
  const [head, tail] = body.factors as [MathNode, MathNode];
  const value = positiveInteger(head);
  if (value === null || tail.kind !== "variable") return null;
  return { variable: tail.name, negative, unit: value === 1 };
}

/**
 * 右辺が整数（負でもよい）かを判定する。
 *
 * @param node 右辺の式の木
 * @returns 整数なら true
 */
function isIntegerNode(node: MathNode): boolean {
  const body = node.kind === "neg" ? node.operand : node;
  return body.kind === "number" && body.value.den === 1n;
}

/**
 * 式の左辺を、変数の項の並び（1つか2つ、変数は重複しない）として読む。
 *
 * @param equation 式（左辺と右辺）
 * @returns 左辺の形。対応しない形は null
 */
function readEquation(equation: { left: MathNode; right: MathNode }): EquationSkeleton | null {
  if (!isIntegerNode(equation.right)) return null;
  const nodes = equation.left.kind === "add" ? equation.left.terms : [equation.left];
  if (nodes.length < 1 || nodes.length > 2) return null;
  const terms: VariableTerm[] = [];
  for (const node of nodes) {
    const term = readVariableTerm(node);
    if (term === null) return null;
    terms.push(term);
  }
  const [first, second] = terms;
  if (first !== undefined && second !== undefined && first.variable === second.variable) {
    return null;
  }
  return terms;
}

/**
 * 連立方程式の2つの式の形から、変数名を名前順に集める。
 *
 * @param skeletons 2つの式の形
 * @returns 変数名の並び（名前順・重複なし）
 */
function variableNamesOf(skeletons: readonly EquationSkeleton[]): string[] {
  const names = new Set<string>();
  for (const skeleton of skeletons) {
    for (const term of skeleton) names.add(term.variable);
  }
  return [...names].sort();
}

// --------------------
// パラメータ
// --------------------

/**
 * 難易度ごとの既定のパラメータ範囲。係数と解の絶対値の範囲を返す。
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
      key: SOLUTION_KEY,
      label: "解の絶対値",
      min: 1,
      max: NUMBER_LIMIT[difficulty],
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
 * 雛形のパラメータから、係数と解の範囲を取り出す。
 *
 * @param template 雛形
 * @returns 範囲。どちらかが欠けていれば null
 */
function readRanges(template: SimilarTemplate): NumberRanges | null {
  const coefficientRange = findRange(template, COEFFICIENT_KEY);
  const solutionRange = findRange(template, SOLUTION_KEY);
  if (coefficientRange === null || solutionRange === null) return null;
  return { coefficient: coefficientRange, solution: solutionRange };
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
 * @param skeletons 2つの式の形
 * @returns 雛形
 */
function templateOf(skeletons: readonly EquationSkeleton[]): SimilarTemplate {
  let unitCoefficients = 0;
  let hasNegativeCoefficient = false;
  let termSigns = "";
  for (const skeleton of skeletons) {
    for (const term of skeleton) {
      if (term.unit) unitCoefficients += 1;
      if (term.negative) hasNegativeCoefficient = true;
      termSigns += term.negative ? "-" : "+";
    }
    termSigns += "|";
  }
  return {
    typeId: "simultaneousEquations",
    shape: {
      variables: variableNamesOf(skeletons).join(","),
      skeleton: JSON.stringify(skeletons),
      unitCoefficients,
      hasNegativeCoefficient,
      termSigns,
    },
    parameters: defaultParameters("basic"),
    conditions: ["integer"],
  };
}

/**
 * 値が変数の項の形かを判定する。
 *
 * @param value 調べる値
 * @returns 変数の項の形なら true
 */
function isVariableTerm(value: unknown): value is VariableTerm {
  const record = value as Record<string, unknown> | null;
  return (
    typeof record === "object" &&
    record !== null &&
    typeof record.variable === "string" &&
    typeof record.negative === "boolean" &&
    typeof record.unit === "boolean"
  );
}

/**
 * 値が1つか2つの変数の項の並び（変数は重複しない）かを判定する。
 *
 * @param value 調べる値
 * @returns 式の形なら true
 */
function isEquationSkeleton(value: unknown): value is EquationSkeleton {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) return false;
  if (!value.every(isVariableTerm)) return false;
  const [first, second] = value as VariableTerm[];
  return second === undefined || first?.variable !== second.variable;
}

/**
 * 雛形の shape を生成用の形（2つの式の形）として読み出す。
 *
 * @param template 雛形
 * @returns 読み出した形。型が違う・内容が不正なら null
 */
function readShape(template: SimilarTemplate): EquationSkeleton[] | null {
  if (template.typeId !== "simultaneousEquations") return null;
  const { skeleton } = template.shape;
  if (typeof skeleton !== "string") return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(skeleton);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return null;
  if (!parsed.every(isEquationSkeleton)) return null;
  const skeletons = parsed as EquationSkeleton[];
  return variableNamesOf(skeletons).length === 2 ? skeletons : null;
}

// --------------------
// 生成
// --------------------

/** 生成中の1つの式の、数を選び終えた項 */
type DrawnTerm = {
  variable: string;
  /** 符号つきの係数 */
  value: number;
};

/**
 * 1つの式の項の数を選ぶ。
 *
 * @param skeleton 式の形
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 数を選び終えた項の並び
 */
function drawTerms(
  skeleton: EquationSkeleton,
  ranges: NumberRanges,
  rng: Rng,
): DrawnTerm[] {
  const drawn: DrawnTerm[] = [];
  for (const term of skeleton) {
    const magnitude = term.unit ? 1 : drawNumber(ranges.coefficient, rng);
    drawn.push({ variable: term.variable, value: term.negative ? -magnitude : magnitude });
  }
  return drawn;
}

/**
 * 数を選び終えた項の並びを、左辺の LaTeX にする。
 *
 * @param terms 数を選び終えた項の並び
 * @returns 左辺の LaTeX
 */
function formatLeft(terms: readonly DrawnTerm[]): string {
  let text = "";
  for (const [index, term] of terms.entries()) {
    const magnitude = Math.abs(term.value);
    const body = magnitude === 1 ? term.variable : `${magnitude}${term.variable}`;
    if (term.value < 0) {
      text += `-${body}`;
    } else {
      text += index === 0 ? body : `+${body}`;
    }
  }
  return text;
}

/**
 * 変数に対応する係数を取り出す（その式にない変数は0）。
 *
 * @param terms 数を選び終えた項の並び
 * @param variable 変数名
 * @returns 係数
 */
function coefficientOf(terms: readonly DrawnTerm[], variable: string): number {
  for (const term of terms) {
    if (term.variable === variable) return term.value;
  }
  return 0;
}

/**
 * 解の値を、符号をランダムに付けて選ぶ。
 *
 * @param range 解の絶対値の範囲
 * @param rng 乱数
 * @returns 符号つきの値
 */
function drawSolution(range: ParameterRange, rng: Rng): number {
  const magnitude = drawNumber(range, rng);
  return rng.nextInt(0, 1) === 0 ? magnitude : -magnitude;
}

/**
 * 数を1組選んで問題を作る。解を先に選び、右辺は解から計算する。
 *
 * @param skeletons 2つの式の形
 * @param names 変数名（名前順で2つ）
 * @param ranges 数の範囲
 * @param rng 乱数
 * @returns 未検算の問題。この組が使えなければ null
 */
function tryOnce(
  skeletons: readonly EquationSkeleton[],
  names: readonly [string, string],
  ranges: NumberRanges,
  rng: Rng,
): GeneratedProblem | null {
  const [first, second] = names;
  const x = drawSolution(ranges.solution, rng);
  const y = drawSolution(ranges.solution, rng);
  const drawn: DrawnTerm[][] = [];
  for (const skeleton of skeletons) drawn.push(drawTerms(skeleton, ranges, rng));
  const [one, other] = drawn as [DrawnTerm[], DrawnTerm[]];
  const determinant =
    coefficientOf(one, first) * coefficientOf(other, second) -
    coefficientOf(other, first) * coefficientOf(one, second);
  if (determinant === 0) return null;
  const equations: string[] = [];
  for (const terms of drawn) {
    const right = coefficientOf(terms, first) * x + coefficientOf(terms, second) * y;
    if (right === 0) return null;
    equations.push(formatEquation(formatLeft(terms), `${right}`));
  }
  const solution: Record<string, Rational> = {
    [first]: rational(x),
    [second]: rational(y),
  };
  return {
    problemLatex: formatSystem(equations),
    answerLatex: formatAnswer([
      { variable: first, values: [rational(x)] },
      { variable: second, values: [rational(y)] },
    ]),
    internalAnswer: solution,
  };
}

/**
 * 1問作る。解を先に選び、係数は雛形のパラメータの範囲から選んで、右辺を計算する。
 * 係数の行列式が0の組などは引き直す。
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
  const skeletons = readShape(template);
  if (skeletons === null) return null;
  const ranges = readRanges(template);
  if (ranges === null) return null;
  const [first, second] = variableNamesOf(skeletons);
  if (first === undefined || second === undefined) return null;
  for (let tries = 0; tries < MAX_DRAW_TRIES; tries += 1) {
    const generated = tryOnce(skeletons, [first, second], ranges, rng);
    if (generated !== null) return generated;
  }
  return null;
}

// --------------------
// 検算
// --------------------

/**
 * 式の `左辺 − 右辺` を、2つの変数に整数を代入して評価する。
 *
 * @param equation 式（左辺と右辺）
 * @param names 変数名（2つ）
 * @param x 1つ目の変数に代入する値
 * @param y 2つ目の変数に代入する値
 * @returns 左辺 − 右辺。評価できなければ null
 */
function differenceAt(
  equation: { left: MathNode; right: MathNode },
  names: readonly [string, string],
  x: number,
  y: number,
): Rational | null {
  const [first, second] = names;
  return sideDifference(equation.left, equation.right, {
    [first]: rational(x),
    [second]: rational(y),
  });
}

/**
 * 2変数の式を `a·v1 + b·v2 = c` の形に読む。`左辺 − 右辺` を (0,0)・(1,0)・(0,1) で評価して係数を求め、
 * さらに他の3点で1次であることを確かめる。
 *
 * @param equation 式（左辺と右辺）
 * @param names 変数名（2つ）
 * @returns 係数と右辺。1次でない・評価できないときは null
 */
function readLinearForm(
  equation: { left: MathNode; right: MathNode },
  names: readonly [string, string],
): LinearForm | null {
  const origin = differenceAt(equation, names, 0, 0);
  const alongFirst = differenceAt(equation, names, 1, 0);
  const alongSecond = differenceAt(equation, names, 0, 1);
  const both = differenceAt(equation, names, 1, 1);
  const doubleFirst = differenceAt(equation, names, 2, 0);
  const doubleSecond = differenceAt(equation, names, 0, 2);
  if (
    origin === null ||
    alongFirst === null ||
    alongSecond === null ||
    both === null ||
    doubleFirst === null ||
    doubleSecond === null
  ) {
    return null;
  }
  const a = sub(alongFirst, origin);
  const b = sub(alongSecond, origin);
  const isLinear =
    equals(both, add(add(origin, a), b)) &&
    equals(doubleFirst, add(origin, mul(a, rational(2)))) &&
    equals(doubleSecond, add(origin, mul(b, rational(2))));
  return isLinear ? { a, b, c: neg(origin) } : null;
}

/**
 * 連立方程式の係数の行列式を求める。
 *
 * @param one 1つ目の式の形
 * @param other 2つ目の式の形
 * @returns 行列式 `a1·b2 − a2·b1`
 */
function determinantOf(one: LinearForm, other: LinearForm): Rational {
  return sub(mul(one.a, other.b), mul(other.a, one.b));
}

/**
 * 連立方程式の2つの式と変数名を取り出す。
 *
 * @param statement 解析した文
 * @returns 2つの式と名前順の変数名。連立方程式でない・式が2つでない・変数が2種類でないときは null
 */
function readSystem(
  statement: Statement,
): { equations: SystemEquations; names: [string, string] } | null {
  if (statement.kind !== "system" || statement.equations.length !== 2) return null;
  const set = new Set<string>();
  for (const equation of statement.equations) {
    collectVariables(equation.left, set);
    collectVariables(equation.right, set);
  }
  const [first, second] = [...set].sort();
  if (set.size !== 2 || first === undefined || second === undefined) return null;
  return { equations: statement.equations, names: [first, second] };
}

/**
 * 答えを、2変数への代入 `x=値,\ y=値` として読む。
 *
 * @param answerLatex 答えの LaTeX
 * @param names 変数名（2つ）
 * @returns 変数名から値への対応。形が違えば null
 */
function readAssignments(
  answerLatex: string,
  names: readonly [string, string],
): Record<string, Rational> | null {
  const answer = parseAnswerLatex(answerLatex);
  if (!answer.ok || !("assignments" in answer) || answer.assignments.length !== 2) {
    return null;
  }
  const values: Record<string, Rational> = {};
  for (const assignment of answer.assignments) {
    const [value] = assignment.values;
    if (assignment.values.length !== 1 || value === undefined) return null;
    if (!names.includes(assignment.variable) || assignment.variable in values) return null;
    values[assignment.variable] = value;
  }
  return values;
}

/**
 * 生成器の答え（変数名から値への対応）が、答えと一致するかを判定する。
 *
 * @param internalAnswer 生成器が持つ答え
 * @param values 答えとして読んだ値
 * @param names 変数名（2つ）
 * @returns 変数名の組が同じで、値がすべて一致すれば true
 */
function matchesInternalAnswer(
  internalAnswer: unknown,
  values: Readonly<Record<string, Rational>>,
  names: readonly [string, string],
): boolean {
  const record = internalAnswer as Record<string, unknown> | null;
  if (typeof record !== "object" || record === null) return false;
  if (Object.keys(record).length !== names.length) return false;
  for (const name of names) {
    const expected = record[name];
    const actual = values[name];
    if (!isRationalValue(expected) || actual === undefined || !equals(expected, actual)) {
      return false;
    }
  }
  return true;
}

/**
 * 問題を解析し直して独立に評価し、両式に代入して成り立つか、解が1組に決まるか、生成器の答えとも一致するか検算する。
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
  if (!problem.ok) return false;
  const system = readSystem(problem.statement);
  if (system === null) return false;
  const [one, other] = system.equations as [SystemEquations[number], SystemEquations[number]];
  const oneForm = readLinearForm(one, system.names);
  const otherForm = readLinearForm(other, system.names);
  if (oneForm === null || otherForm === null) return false;
  if (determinantOf(oneForm, otherForm).num === 0n) return false;
  const values = readAssignments(answerLatex, system.names);
  if (values === null) return false;
  for (const equation of system.equations) {
    const left = evaluate(equation.left, values);
    const right = evaluate(equation.right, values);
    if (left === null || right === null || !equals(left, right)) return false;
  }
  return (
    internalAnswer === undefined ||
    matchesInternalAnswer(internalAnswer, values, system.names)
  );
}

// --------------------
// 難易度・重複判定
// --------------------

/**
 * 有理数の絶対値を返す。
 *
 * @param value 有理数
 * @returns 絶対値
 */
function absolute(value: Rational): Rational {
  return value.num < 0n ? neg(value) : value;
}

/**
 * 数のうち最大のものを返す。
 *
 * @param values 有理数の並び
 * @returns 最大の有理数
 */
function largestOf(values: readonly Rational[]): Rational {
  let largest = rational(0);
  for (const value of values) {
    if (compare(value, largest) > 0) largest = value;
  }
  return largest;
}

/**
 * 問題の LaTeX から難易度を判定する。係数と解の絶対値の最大で分ける。
 * 解が整数でない・解が1組に決まらない・読めない形 → 発展、10以上 → 発展、6以上 → 標準、それ以外は基礎。
 *
 * @param problemLatex 問題の LaTeX
 * @returns 難易度
 */
function difficultyOf(problemLatex: string): Difficulty {
  const problem = parseLatex(problemLatex);
  if (!problem.ok) return "advanced";
  const system = readSystem(problem.statement);
  if (system === null) return "advanced";
  const [one, other] = system.equations as [SystemEquations[number], SystemEquations[number]];
  const oneForm = readLinearForm(one, system.names);
  const otherForm = readLinearForm(other, system.names);
  if (oneForm === null || otherForm === null) return "advanced";
  const determinant = determinantOf(oneForm, otherForm);
  if (determinant.num === 0n) return "advanced";
  const x = div(sub(mul(oneForm.c, otherForm.b), mul(otherForm.c, oneForm.b)), determinant);
  const y = div(sub(mul(oneForm.a, otherForm.c), mul(otherForm.a, oneForm.c)), determinant);
  if (x.den !== 1n || y.den !== 1n) return "advanced";
  const largest = largestOf(
    [oneForm.a, oneForm.b, otherForm.a, otherForm.b, x, y].map(absolute),
  );
  if (compare(largest, rational(ADVANCED_MIN_NUMBER)) >= 0) return "advanced";
  return compare(largest, rational(STANDARD_MIN_NUMBER)) >= 0 ? "standard" : "basic";
}

/**
 * 重複判定用の正準キーを作る。解析し直した式を整形した文字列で比べる。
 *
 * @param problemLatex 問題の LaTeX
 * @returns 正準キー。読めない形は LaTeX そのもの
 */
function canonicalKey(problemLatex: string): string {
  const parsed = parseLatex(problemLatex);
  if (!parsed.ok || parsed.statement.kind !== "system") return problemLatex;
  const parts: string[] = [];
  for (const equation of parsed.statement.equations) {
    parts.push(`${formatNode(equation.left)}=${formatNode(equation.right)}`);
  }
  return `simul:${parts.join("|")}`;
}

// --------------------
// 型定義の本体
// --------------------

/**
 * 解析済みの文から元の問題の形を取り出す。
 * 2式の連立方程式で、変数が2種類、各式が「変数の項（1つか2つ）＝整数」で書かれたものが対象。
 *
 * @param statement 解析済みの文
 * @returns 雛形。合わなければ null
 */
function detect(statement: Statement): SimilarTemplate | null {
  if (statement.kind !== "system" || statement.equations.length !== 2) return null;
  const skeletons: EquationSkeleton[] = [];
  for (const equation of statement.equations) {
    const skeleton = readEquation(equation);
    if (skeleton === null) return null;
    skeletons.push(skeleton);
  }
  return variableNamesOf(skeletons).length === 2 ? templateOf(skeletons) : null;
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

/** 連立方程式 */
export const simultaneousEquations: ProblemTypeDefinition = {
  id: "simultaneousEquations",
  label: "連立方程式",
  keywords: ["連立方程式", "解きなさい"],
  detect,
  defaultParameters: defaultParametersOf,
  generate,
  verify,
  difficultyOf,
  canonicalKey,
};
