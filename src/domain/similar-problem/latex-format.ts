import type { MathNode } from "./ast";
import type { Polynomial } from "./polynomial";
import { compare, isInteger, rational } from "./rational";
import type { Rational } from "./rational";

// --------------------
// 型定義
// --------------------

/**
 * 有理数の整形オプション。
 */
export type FormatRationalOptions = {
  /** 負の数を `(-3)` のように括弧で囲むか */
  parenthesizeNegative?: boolean;
};

// --------------------
// 定数
// --------------------

/** 掛け算の記号 */
const COMMAND_TIMES = "\\times";

/** 多項式の変数の既定の並び順 */
const DEFAULT_ORDER: readonly string[] = ["x", "y"];

// --------------------
// 有理数
// --------------------

/**
 * 0以上の有理数を LaTeX にする。整数は `3`、分数は `\frac{a}{b}` になる。
 *
 * @param r 整形する有理数（0以上）
 * @returns 符号を含まない LaTeX
 */
function formatAbsolute(r: Rational): string {
  if (isInteger(r)) {
    return r.num.toString();
  }
  return `\\frac{${r.num.toString()}}{${r.den.toString()}}`;
}

/**
 * 有理数を日本の中学表記の LaTeX にする。
 *
 * 分数は `\frac{a}{b}`、負の分数は `-\frac{a}{b}` とする。
 *
 * @param r 整形する有理数
 * @param opts parenthesizeNegative が true なら、負の数を `(-3)` のように括弧で囲む
 * @returns LaTeX 文字列
 */
export function formatRational(r: Rational, opts: FormatRationalOptions = {}): string {
  if (r.num >= 0n) {
    return formatAbsolute(r);
  }
  const text = `-${formatAbsolute(rational(-r.num, r.den))}`;
  return opts.parenthesizeNegative ? `(${text})` : text;
}

// --------------------
// 多項式
// --------------------

/**
 * 単項式キー（`x^2y^1`）を変数ごとの指数に戻す。
 *
 * @param key 単項式キー
 * @returns 変数名から指数への対応
 */
function parseKey(key: string): Map<string, number> {
  const exponents = new Map<string, number>();
  for (const match of key.matchAll(/([a-z])\^(\d+)/g)) {
    exponents.set(match[1] ?? "", Number(match[2]));
  }
  return exponents;
}

/**
 * 指数を LaTeX にする。2桁以上は波括弧で囲む。
 *
 * @param exponent 指数（2以上）
 * @returns `^2` や `^{10}` の形の文字列
 */
function formatExponent(exponent: number): string {
  return exponent >= 10 ? `^{${exponent}}` : `^${exponent}`;
}

/**
 * 多項式に現れる変数を、order の順、続けて order にない変数のアルファベット順に並べる。
 *
 * @param p 多項式
 * @param order 変数の優先順
 * @returns 並べた変数名
 */
function orderedVariables(p: Polynomial, order: readonly string[]): string[] {
  const present = new Set<string>();
  for (const key of p.keys()) {
    for (const name of parseKey(key).keys()) {
      present.add(name);
    }
  }
  const first = order.filter(isPresentIn(present));
  const rest = [...present].filter(isNotIn(first)).sort();
  return [...first, ...rest];
}

/**
 * 集合に含まれるかを判定する関数を作る。
 *
 * @param set 判定先の集合
 * @returns 要素が集合に含まれるか判定する関数
 */
function isPresentIn(set: ReadonlySet<string>): (name: string) => boolean {
  /**
   * 変数名が集合に含まれるか判定する。
   *
   * @param name 変数名
   * @returns 含まれる場合は true
   */
  function check(name: string): boolean {
    return set.has(name);
  }
  return check;
}

/**
 * 配列に含まれないかを判定する関数を作る。
 *
 * @param list 判定先の配列
 * @returns 要素が配列に含まれないか判定する関数
 */
function isNotIn(list: readonly string[]): (name: string) => boolean {
  /**
   * 変数名が配列に含まれないか判定する。
   *
   * @param name 変数名
   * @returns 含まれない場合は true
   */
  function check(name: string): boolean {
    return !list.includes(name);
  }
  return check;
}

/**
 * 単項式キーの次数（指数の合計）を求める。
 *
 * @param exponents 変数ごとの指数
 * @returns 次数
 */
function totalDegree(exponents: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const exponent of exponents.values()) {
    total += exponent;
  }
  return total;
}

/**
 * 変数部分（係数を除く単項式）を LaTeX にする。定数項は空文字になる。
 *
 * @param exponents 変数ごとの指数
 * @param names 並べる変数名
 * @returns `x^2y` のような文字列
 */
function formatMonomial(exponents: ReadonlyMap<string, number>, names: readonly string[]): string {
  let text = "";
  for (const name of names) {
    const exponent = exponents.get(name) ?? 0;
    if (exponent === 1) {
      text += name;
    } else if (exponent > 1) {
      text += `${name}${formatExponent(exponent)}`;
    }
  }
  return text;
}

/**
 * 多項式を次数の降順の LaTeX にする。
 *
 * 係数の1は省き、`+ -3` は `-3` にする。零多項式は `0`。
 *
 * @param p 整形する多項式
 * @param order 変数の優先順（既定は x、y）
 * @returns LaTeX 文字列
 */
export function formatPolynomial(p: Polynomial, order: readonly string[] = DEFAULT_ORDER): string {
  if (p.size === 0) {
    return "0";
  }
  const names = orderedVariables(p, order);
  const terms = [...p.entries()].map(toTerm);
  terms.sort(compareTerms(names));
  let text = "";
  for (const term of terms) {
    const negative = term.coefficient.num < 0n;
    const magnitude = negative ? rational(-term.coefficient.num, term.coefficient.den) : term.coefficient;
    const monomial = formatMonomial(term.exponents, names);
    const isOne = magnitude.num === 1n && magnitude.den === 1n;
    const body = monomial === "" ? formatAbsolute(magnitude) : isOne ? monomial : `${formatAbsolute(magnitude)}${monomial}`;
    if (text === "") {
      text = negative ? `-${body}` : body;
    } else {
      text += negative ? `-${body}` : `+${body}`;
    }
  }
  return text;
}

/** 整形前の項 */
type Term = {
  exponents: Map<string, number>;
  coefficient: Rational;
};

/**
 * 多項式のエントリを項へ変換する。
 *
 * @param entry 単項式キーと係数
 * @returns 項
 */
function toTerm(entry: [string, Rational]): Term {
  return { exponents: parseKey(entry[0]), coefficient: entry[1] };
}

/**
 * 項を次数の降順、次に変数の優先順に並べる比較関数を作る。
 *
 * @param names 変数名の並び
 * @returns 並べ替え用の比較関数
 */
function compareTerms(names: readonly string[]): (a: Term, b: Term) => number {
  /**
   * 2つの項の並び順を比べる。
   *
   * @param a 項
   * @param b 項
   * @returns aが先なら負、bが先なら正、同じなら0
   */
  function compareTwo(a: Term, b: Term): number {
    const byDegree = totalDegree(b.exponents) - totalDegree(a.exponents);
    if (byDegree !== 0) {
      return byDegree;
    }
    for (const name of names) {
      const diff = (b.exponents.get(name) ?? 0) - (a.exponents.get(name) ?? 0);
      if (diff !== 0) {
        return diff;
      }
    }
    return 0;
  }
  return compareTwo;
}

// --------------------
// 式の木
// --------------------

/**
 * 文字列が `-` で始まるか判定する。
 *
 * @param text 判定する文字列
 * @returns `-` で始まる場合は true
 */
function startsWithMinus(text: string): boolean {
  return text.startsWith("-");
}

/**
 * 括弧で囲む。
 *
 * @param text 囲む文字列
 * @returns 括弧で囲んだ文字列
 */
function wrap(text: string): string {
  return `(${text})`;
}

/**
 * 項の符号と大きさ（符号を除いた部分）に分ける。
 *
 * @param term 和の項
 * @returns 負なら negative が true、magnitude は符号を除いた部分の LaTeX
 */
function splitSign(term: MathNode): { negative: boolean; magnitude: string } {
  if (term.kind === "add") {
    // 入れ子の和は符号を外せないため、括弧で囲んで足す
    return { negative: false, magnitude: wrap(formatNode(term)) };
  }
  if (term.kind === "neg") {
    return { negative: true, magnitude: formatOperandOfNeg(term.operand) };
  }
  if (term.kind === "number" && term.value.num < 0n) {
    return { negative: true, magnitude: formatAbsolute(rational(-term.value.num, term.value.den)) };
  }
  if (term.kind === "mul" && term.factors.length > 0) {
    const [head, ...tail] = term.factors;
    if (head?.kind === "number" && head.value.num < 0n) {
      const magnitudeHead: MathNode = { kind: "number", value: rational(-head.value.num, head.value.den) };
      return { negative: true, magnitude: formatNode({ ...term, factors: [magnitudeHead, ...tail] }) };
    }
  }
  const text = formatNode(term);
  // 負の数で始まる商などは、先頭の符号を項全体の符号として取り出す
  if (startsWithMinus(text)) {
    return { negative: true, magnitude: text.slice(1) };
  }
  return { negative: false, magnitude: text };
}

/**
 * `\times` や `\div` の直後に置く文字列の前に、必要なら空白を返す。
 * コマンド名の直後に文字が続くと別のコマンドに読まれるため、文字で始まる場合だけ空白を入れる。
 *
 * @param next コマンドの直後に置く文字列
 * @returns 空白または空文字
 */
function spaceBefore(next: string): string {
  return /^[A-Za-z]/.test(next) ? " " : "";
}

/**
 * 符号反転の対象を LaTeX にする。`-` で始まる場合や和の場合は括弧で囲む。
 *
 * @param operand 反転される式
 * @returns LaTeX 文字列
 */
function formatOperandOfNeg(operand: MathNode): string {
  const text = formatNode(operand);
  if (operand.kind === "add" || startsWithMinus(text)) {
    return wrap(text);
  }
  return text;
}

/**
 * 和を LaTeX にする。`+ -3` は出さず、負の項は `-` でつなぐ。
 *
 * @param terms 和の項
 * @returns LaTeX 文字列
 */
function formatSum(terms: readonly MathNode[]): string {
  let text = "";
  for (const term of terms) {
    const { negative, magnitude } = splitSign(term);
    if (text === "") {
      text = negative ? `-${magnitude}` : magnitude;
    } else {
      text += negative ? `-${magnitude}` : `+${magnitude}`;
    }
  }
  return text;
}

/**
 * 符号の反転を外した先が商（÷）かを判定する。`-a\div b` は積の因数にすると読み方が変わるため。
 *
 * @param node 判定する式
 * @returns 符号反転の先が商の場合は true
 */
function isNegatedDivision(node: MathNode): boolean {
  let current = node;
  while (current.kind === "neg") {
    current = current.operand;
  }
  return current.kind === "div" && node.kind === "neg";
}

/**
 * `\div` で書かれた商かを判定する。
 *
 * @param node 判定する式
 * @returns `\div` の商なら true
 */
function isDivisionSign(node: MathNode): boolean {
  return node.kind === "div" && node.style === "divsign";
}

/**
 * 先頭の係数1・-1を省いたときの接頭辞を返す。暗黙の掛け算で、直後の因数が文字か括弧で始まる場合だけ省ける。
 *
 * @param factors 因数
 * @param explicit `\times` を書くか
 * @returns 係数1なら空文字、係数-1なら `-`、省けないなら null
 */
function leadingUnitPrefix(factors: readonly MathNode[], explicit: boolean): string | null {
  const [head, second] = factors;
  if (explicit || head?.kind !== "number" || second === undefined || head.value.den !== 1n) {
    return null;
  }
  if (head.value.num !== 1n && head.value.num !== -1n) {
    return null;
  }
  if (!canJuxtapose(formatFactor(second, 1))) {
    return null;
  }
  return head.value.num === 1n ? "" : "-";
}

/**
 * 積の因数を LaTeX にする。
 *
 * @param factor 因数
 * @param index 因数の位置
 * @returns LaTeX 文字列
 */
function formatFactor(factor: MathNode, index: number): string {
  const text = formatNode(factor);
  // `\frac` は括弧なしで読めるため、`\div` の商だけ囲む
  if (factor.kind === "add" || isDivisionSign(factor) || isNegatedDivision(factor)) {
    return wrap(text);
  }
  if (index > 0 && startsWithMinus(text)) {
    return wrap(text);
  }
  return text;
}

/**
 * 2つの因数を暗黙の掛け算でつなげられるか判定する。
 * 右の因数が文字または括弧で始まるときだけ、並べて書ける。
 *
 * @param right 右の因数の LaTeX
 * @returns 並べて書ける場合は true
 */
function canJuxtapose(right: string): boolean {
  return /^[a-z(]/.test(right);
}

/**
 * 積を LaTeX にする。
 *
 * @param factors 因数
 * @param explicit `\times` を書くか
 * @returns LaTeX 文字列
 */
function formatProduct(factors: readonly MathNode[], explicit: boolean): string {
  let text = "";
  const prefix = leadingUnitPrefix(factors, explicit);
  for (const [index, factor] of factors.entries()) {
    if (index === 0 && prefix !== null) continue;
    const part = formatFactor(factor, index);
    if (index === 0) {
      text = part;
    } else if (index === 1 && prefix !== null) {
      text = `${prefix}${part}`;
    } else if (explicit || !canJuxtapose(part)) {
      text += `${COMMAND_TIMES}${spaceBefore(part)}${part}`;
    } else {
      text += part;
    }
  }
  return text;
}

/**
 * べき乗の底を LaTeX にする。変数・非負の整数・括弧以外は括弧で囲む。
 *
 * @param base 底
 * @returns LaTeX 文字列
 */
function formatBase(base: MathNode): string {
  const text = formatNode(base);
  const isPlain =
    base.kind === "variable" ||
    base.kind === "paren" ||
    (base.kind === "number" && base.value.num >= 0n && isInteger(base.value));
  return isPlain ? text : wrap(text);
}

/**
 * 割り算（÷）の右辺を LaTeX にする。曖昧になる形は括弧で囲む。
 *
 * @param right 除数
 * @returns LaTeX 文字列
 */
function formatDivisor(right: MathNode): string {
  const text = formatNode(right);
  const needsParen =
    right.kind === "add" ||
    right.kind === "mul" ||
    right.kind === "div" ||
    right.kind === "neg" ||
    startsWithMinus(text);
  return needsParen ? wrap(text) : text;
}

/**
 * 商を LaTeX にする。`\frac` 形式と `\div` 形式を元の書き方のまま保つ。
 *
 * @param node 商のノード
 * @returns LaTeX 文字列
 */
function formatQuotient(node: Extract<MathNode, { kind: "div" }>): string {
  if (node.style === "frac") {
    return `\\frac{${formatNode(node.left)}}{${formatNode(node.right)}}`;
  }
  const left = node.left.kind === "add" ? wrap(formatNode(node.left)) : formatNode(node.left);
  const right = formatDivisor(node.right);
  return `${left}\\div${spaceBefore(right)}${right}`;
}

/**
 * 式の木を、出題用の LaTeX にする。多項式へは展開せず、元の構造を保つ。
 *
 * 負の数は必要な場所で括弧に入れ、`+ -3` や `--3` は出さない。
 *
 * @param node 整形する式の木
 * @returns LaTeX 文字列
 */
export function formatNode(node: MathNode): string {
  switch (node.kind) {
    case "number":
      return formatRational(node.value);
    case "variable":
      return node.name;
    case "paren":
      return wrap(formatNode(node.inner));
    case "neg":
      return `-${formatOperandOfNeg(node.operand)}`;
    case "add":
      return formatSum(node.terms);
    case "mul":
      return formatProduct(node.factors, node.explicit);
    case "div":
      return formatQuotient(node);
    case "pow":
      return `${formatBase(node.base)}${formatExponent(node.exponent)}`;
    case "sqrt":
      return `\\sqrt{${formatNode(node.operand)}}`;
  }
}

// --------------------
// 方程式・答え
// --------------------

/**
 * 方程式を LaTeX にする。
 *
 * @param left 左辺の LaTeX
 * @param right 右辺の LaTeX
 * @returns `左辺=右辺`
 */
export function formatEquation(left: string, right: string): string {
  return `${left}=${right}`;
}

/**
 * 連立方程式を `\begin{cases}…\\…\end{cases}` にする。
 *
 * @param equations 各式の LaTeX
 * @returns LaTeX 文字列
 */
export function formatSystem(equations: readonly string[]): string {
  return `\\begin{cases}${equations.join("\\\\")}\\end{cases}`;
}

/**
 * 答えを固定形式（`x=4`、`x=-2,\ 3`、`x=1,\ y=-2`）にする。複数の値は小さい順に並べる。
 * 値の重複は取り除かない。重解のように同じ値が重なる場合は、呼び出し側が重複のない値を渡すこと
 * （渡すと `x=3,\ 3` のように同じ値が2回出る）。
 *
 * @param assignments 変数と、重複のない解の並び
 * @returns LaTeX 文字列
 */
export function formatAnswer(
  assignments: ReadonlyArray<{ variable: string; values: readonly Rational[] }>,
): string {
  const parts: string[] = [];
  for (const { variable, values } of assignments) {
    const sorted = [...values].sort(compare);
    parts.push(`${variable}=${sorted.map(formatPlainRational).join(",\\ ")}`);
  }
  return parts.join(",\\ ");
}

/**
 * 有理数を括弧なしで整形する（`formatAnswer` の map 用）。
 *
 * @param value 有理数
 * @returns LaTeX 文字列
 */
function formatPlainRational(value: Rational): string {
  return formatRational(value);
}
