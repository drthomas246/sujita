import type { MathNode } from "./ast";
import { add, div, equals, isZero, mul, neg, pow, rational } from "./rational";
import type { Rational } from "./rational";

// --------------------
// 型定義
// --------------------

/**
 * 多項式。単項式キーから係数への Map で、係数が 0 の項は持たない。
 *
 * 単項式キーは正規化した文字列である。指数が1以上の変数だけを
 * アルファベット順に `変数^指数` で連結する（例: `x^2y^1`、`x^1`）。
 * 定数項は変数を持たないためキーは `"1"` とする。
 * 変数の集合に依存しないので、`x` と `x`・`y` の多項式を同じ規則で足し引きできる。
 */
export type Polynomial = Map<string, Rational>;

/** 単項式の指数指定。指定しない変数の指数は 0 として扱う */
export type MonomialExponents = {
  x?: number;
  y?: number;
  [variable: string]: number | undefined;
};

// --------------------
// 定数
// --------------------

/** 定数項の単項式キー */
const CONSTANT_KEY = "1";

/** 展開を許す最大次数（巨大な展開による停止を防ぐ） */
const MAX_DEGREE = 64;

/** 展開を許す最大項数 */
const MAX_TERMS = 2000;

/** 係数の分子・分母に許す最大ビット数 */
const MAX_BITS = 4096;

// --------------------
// 単項式キー
// --------------------

/**
 * 変数名の並びと指数から `x^2y^1` 形式の文字列を組み立てる。
 *
 * @param names 指数が1以上の変数名（アルファベット順）
 * @param exponents 変数名から指数への対応
 * @returns 連結した文字列
 */
function joinFactors(names: readonly string[], exponents: ReadonlyMap<string, number>): string {
  let text = "";
  for (const name of names) {
    text += `${name}^${exponents.get(name)}`;
  }
  return text;
}

/**
 * 変数ごとの指数から正規化した単項式キーを作る。
 *
 * @param exponents 変数名から指数への対応（指数0以下は無視する）
 * @returns 単項式キー（例: `x^2y^1`。定数は `"1"`）
 */
function monomialKey(exponents: ReadonlyMap<string, number>): string {
  const names: string[] = [];
  for (const [name, exponent] of exponents) {
    if (exponent > 0) {
      names.push(name);
    }
  }
  if (names.length === 0) {
    return CONSTANT_KEY;
  }
  names.sort();
  return joinFactors(names, exponents);
}

/**
 * 単項式キーを変数ごとの指数に戻す。
 *
 * @param key 正規化した単項式キー
 * @returns 変数名から指数への対応
 */
function parseMonomialKey(key: string): Map<string, number> {
  const exponents = new Map<string, number>();
  for (const match of key.matchAll(/([a-z])\^(\d+)/g)) {
    exponents.set(match[1] ?? "", Number(match[2]));
  }
  return exponents;
}

/**
 * 単項式キーの次数（指数の合計）を求める。
 *
 * @param key 正規化した単項式キー
 * @returns 次数
 */
function monomialDegree(key: string): number {
  let total = 0;
  for (const exponent of parseMonomialKey(key).values()) {
    total += exponent;
  }
  return total;
}

/**
 * 2つの単項式キーの積（指数の和）のキーを求める。
 *
 * @param a 単項式キー
 * @param b 単項式キー
 * @returns 積の単項式キー
 */
function multiplyKeys(a: string, b: string): string {
  const exponents = parseMonomialKey(a);
  for (const [name, exponent] of parseMonomialKey(b)) {
    exponents.set(name, (exponents.get(name) ?? 0) + exponent);
  }
  return monomialKey(exponents);
}

// --------------------
// 多項式の基本演算
// --------------------

/**
 * 項を多項式へ足し込む。足した結果が0なら項を消す。
 *
 * @param target 足し込み先の多項式（書き換える）
 * @param key 単項式キー
 * @param coefficient 足す係数
 */
function addTerm(target: Polynomial, key: string, coefficient: Rational): void {
  const sum = add(target.get(key) ?? rational(0), coefficient);
  if (isZero(sum)) {
    target.delete(key);
  } else {
    target.set(key, sum);
  }
}

/**
 * 定数の多項式を作る。0 の場合は空の多項式になる。
 *
 * @param value 定数の値
 * @returns 定数の多項式
 */
function constantPoly(value: Rational): Polynomial {
  const poly: Polynomial = new Map();
  addTerm(poly, CONSTANT_KEY, value);
  return poly;
}

/**
 * 2つの多項式の和を求める。
 *
 * @param a 多項式
 * @param b 多項式
 * @returns 和の多項式
 */
export function polyAdd(a: Polynomial, b: Polynomial): Polynomial {
  const result: Polynomial = new Map(a);
  for (const [key, coefficient] of b) {
    addTerm(result, key, coefficient);
  }
  return result;
}

/**
 * 2つの多項式の積を求める。
 *
 * @param a 多項式
 * @param b 多項式
 * @returns 積の多項式
 */
export function polyMul(a: Polynomial, b: Polynomial): Polynomial {
  const result: Polynomial = new Map();
  for (const [keyA, coefficientA] of a) {
    for (const [keyB, coefficientB] of b) {
      addTerm(result, multiplyKeys(keyA, keyB), mul(coefficientA, coefficientB));
    }
  }
  return result;
}

/**
 * 2つの多項式が同じか判定する。係数0の項は持たないため、項の一致で比べる。
 *
 * @param a 比較する多項式
 * @param b 比較する多項式
 * @returns 同じ多項式なら true
 */
export function polyEquals(a: Polynomial, b: Polynomial): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const [key, coefficient] of a) {
    const other = b.get(key);
    if (other === undefined || !equals(coefficient, other)) {
      return false;
    }
  }
  return true;
}

/**
 * 多項式の次数（各項の指数の合計の最大）を求める。定数と 0 の次数は 0 とする。
 *
 * @param p 多項式
 * @returns 次数
 */
export function degree(p: Polynomial): number {
  let max = 0;
  for (const key of p.keys()) {
    max = Math.max(max, monomialDegree(key));
  }
  return max;
}

/**
 * 多項式に現れる変数をアルファベット順に返す。
 *
 * @param p 多項式
 * @returns 変数名の配列
 */
export function variables(p: Polynomial): string[] {
  const names = new Set<string>();
  for (const key of p.keys()) {
    for (const name of parseMonomialKey(key).keys()) {
      names.add(name);
    }
  }
  return [...names].sort();
}

/**
 * 指定した単項式の係数を返す。指定しない変数の指数は 0 として扱う。
 *
 * 例: `{ x: 1 }` は x だけの項（y を含む項は含まない）の係数。`{}` は定数項。
 *
 * @param p 多項式
 * @param monomial 変数名から指数への対応
 * @returns 係数。その項がなければ 0
 */
export function coefficient(p: Polynomial, monomial: MonomialExponents): Rational {
  const exponents = new Map<string, number>();
  for (const [name, exponent] of Object.entries(monomial)) {
    if (exponent !== undefined) {
      exponents.set(name, exponent);
    }
  }
  return p.get(monomialKey(exponents)) ?? rational(0);
}

// --------------------
// 木からの展開
// --------------------

/**
 * 整数のビット長を求める。符号は無視する。
 *
 * @param value 対象の整数
 * @returns 絶対値のビット長（0 は 0）
 */
function bitLength(value: bigint): number {
  const abs = value < 0n ? -value : value;
  return abs === 0n ? 0 : abs.toString(2).length;
}

/**
 * 多項式が大きすぎるか判定する（次数・項数・係数のどれかが上限超え）。
 *
 * @param p 判定する多項式
 * @returns 大きすぎる場合は true
 */
function isTooLarge(p: Polynomial): boolean {
  if (p.size > MAX_TERMS || degree(p) > MAX_DEGREE) {
    return true;
  }
  for (const coefficient of p.values()) {
    if (bitLength(coefficient.num) > MAX_BITS || bitLength(coefficient.den) > MAX_BITS) {
      return true;
    }
  }
  return false;
}

/**
 * 大きさを確かめながら2つの多項式を掛ける。
 *
 * @param a 多項式
 * @param b 多項式
 * @returns 積。大きすぎる場合は null
 */
function guardedMul(a: Polynomial, b: Polynomial): Polynomial | null {
  if (a.size * b.size > MAX_TERMS * 50 || degree(a) + degree(b) > MAX_DEGREE) {
    return null;
  }
  const result = polyMul(a, b);
  return isTooLarge(result) ? null : result;
}

/**
 * 多項式を非負整数乗する（二乗の繰り返し）。大きさを確かめながら進める。
 *
 * @param base 底の多項式
 * @param exponent 0以上の整数の指数
 * @returns べき乗の結果。大きすぎる場合は null
 */
function guardedPow(base: Polynomial, exponent: number): Polynomial | null {
  // 定数は有理数のべき乗として扱い、0・±1 以外は大きさを先に確かめる
  const constant = base.size === 0 ? rational(0) : base.size === 1 && base.has(CONSTANT_KEY) ? base.get(CONSTANT_KEY)! : null;
  if (constant !== null) {
    return guardedConstantPow(constant, exponent);
  }
  if (degree(base) * exponent > MAX_DEGREE) {
    return null;
  }
  let result = constantPoly(rational(1));
  let square: Polynomial | null = base;
  let remaining = exponent;
  while (remaining > 0 && square !== null) {
    if (remaining % 2 === 1) {
      const next = guardedMul(result, square);
      if (next === null) {
        return null;
      }
      result = next;
    }
    remaining = Math.floor(remaining / 2);
    if (remaining > 0) {
      square = guardedMul(square, square);
    }
  }
  return remaining > 0 ? null : result;
}

/**
 * 定数を非負整数乗する。結果が大きすぎる場合は null。
 *
 * @param base 底の有理数
 * @param exponent 0以上の整数の指数
 * @returns 定数の多項式。大きすぎる場合は null
 */
function guardedConstantPow(base: Rational, exponent: number): Polynomial | null {
  if (base.den === 1n && (base.num === 0n || base.num === 1n || base.num === -1n)) {
    if (base.num === 0n) {
      return constantPoly(rational(exponent === 0 ? 1 : 0));
    }
    return constantPoly(rational(base.num === -1n && exponent % 2 === 1 ? -1 : 1));
  }
  const bits = Math.max(bitLength(base.num), bitLength(base.den));
  if (bits * exponent > MAX_BITS) {
    return null;
  }
  return constantPoly(pow(base, exponent));
}

/**
 * 多項式を、0 でない定数で割る。
 *
 * @param numerator 割られる多項式
 * @param divisor 割る多項式（定数でなければならない）
 * @returns 商。除数が定数でない・0 の場合は null
 */
function divideByConstant(numerator: Polynomial, divisor: Polynomial): Polynomial | null {
  if (divisor.size !== 1 || !divisor.has(CONSTANT_KEY)) {
    return null;
  }
  const constant = divisor.get(CONSTANT_KEY)!;
  const result: Polynomial = new Map();
  for (const [key, coefficient] of numerator) {
    addTerm(result, key, div(coefficient, constant));
  }
  return isTooLarge(result) ? null : result;
}

/**
 * 子ノードをすべて多項式にする。1つでも変換できなければ null。
 *
 * @param nodes 変換するノードの並び
 * @returns 多項式の並び、または null
 */
function toPolynomials(nodes: readonly MathNode[]): Polynomial[] | null {
  const polys: Polynomial[] = [];
  for (const node of nodes) {
    const poly = toPolynomial(node);
    if (poly === null) {
      return null;
    }
    polys.push(poly);
  }
  return polys;
}

/**
 * 式の木を多項式へ展開する。
 *
 * `sqrt`、変数による割り算、0 による割り算、結果が大きすぎる場合は null を返す。
 * 定数による割り算（`\frac{x+1}{2}` など）は展開できる。
 *
 * @param node 展開する式の木
 * @returns 展開した多項式。展開できない場合は null
 */
export function toPolynomial(node: MathNode): Polynomial | null {
  switch (node.kind) {
    case "number":
      return constantPoly(node.value);
    case "variable": {
      const poly: Polynomial = new Map();
      addTerm(poly, monomialKey(new Map([[node.name, 1]])), rational(1));
      return poly;
    }
    case "paren":
      return toPolynomial(node.inner);
    case "neg": {
      const operand = toPolynomial(node.operand);
      return operand === null ? null : polyMul(operand, constantPoly(neg(rational(1))));
    }
    case "add": {
      const polys = toPolynomials(node.terms);
      if (polys === null) {
        return null;
      }
      let sum: Polynomial = new Map();
      for (const poly of polys) {
        sum = polyAdd(sum, poly);
        if (isTooLarge(sum)) {
          return null;
        }
      }
      return sum;
    }
    case "mul": {
      const polys = toPolynomials(node.factors);
      if (polys === null) {
        return null;
      }
      let product: Polynomial | null = constantPoly(rational(1));
      for (const poly of polys) {
        product = guardedMul(product, poly);
        if (product === null) {
          return null;
        }
      }
      return product;
    }
    case "div": {
      const left = toPolynomial(node.left);
      const right = toPolynomial(node.right);
      return left === null || right === null ? null : divideByConstant(left, right);
    }
    case "pow": {
      const base = toPolynomial(node.base);
      return base === null ? null : guardedPow(base, node.exponent);
    }
    case "sqrt":
      return null;
  }
}
