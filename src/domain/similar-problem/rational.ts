// --------------------
// 型定義
// --------------------

/**
 * 有理数。分子と分母を BigInt で持ち、常に既約・分母は正に保つ。
 *
 * 類題生成では小数の誤差を避けるため、すべての計算をこの型で行う。
 */
export type Rational = {
  readonly num: bigint;
  readonly den: bigint;
};

// --------------------
// 補助関数
// --------------------

/**
 * 整数引数を BigInt へ変換する。number は安全な整数だけを受け付ける。
 *
 * JavaScript の number は 2^53 を超えると丸められるため、
 * 丸めが起きうる値は計算に入れず例外にする。
 *
 * @param value 変換する整数（bigint または number）
 * @returns 変換後の BigInt 値
 */
function toBigInt(value: bigint | number): bigint {
  if (typeof value === "bigint") {
    return value;
  }
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`安全な整数ではありません: ${value}`);
  }
  return BigInt(value);
}

/**
 * 2つの整数の最大公約数を求める（ユークリッドの互除法）。
 *
 * 符号は無視し、結果は常に0以上とする。
 *
 * @param a 対象の整数
 * @param b 対象の整数
 * @returns 最大公約数（0以上）
 */
function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const remainder = x % y;
    x = y;
    y = remainder;
  }
  return x;
}

/**
 * 分子と分母から既約で分母が正の有理数を作る。
 *
 * 分母が0の場合は数学的に値が定まらないため例外にする。
 *
 * @param num 分子（符号を含む）
 * @param den 分母（0以外）
 * @returns 既約で分母が正の有理数
 */
function reduce(num: bigint, den: bigint): Rational {
  if (den === 0n) {
    throw new RangeError("分母が0の有理数は作れません");
  }
  const sign = den < 0n ? -1n : 1n;
  const divisor = gcd(num, den);
  // 0 の場合は gcd が分母になり、結果は 0/1 になる
  return {
    num: (sign * num) / divisor,
    den: (sign * den) / divisor,
  };
}

// --------------------
// 生成
// --------------------

/**
 * 分子と分母から既約な有理数を作る。分母を省略すると1になる。
 *
 * @param num 分子（bigint または安全な整数の number）
 * @param den 分母（省略時は1。0は不可）
 * @returns 既約で分母が正の有理数
 */
export function rational(
  num: bigint | number,
  den: bigint | number = 1n,
): Rational {
  return reduce(toBigInt(num), toBigInt(den));
}

// --------------------
// 四則演算
// --------------------

/**
 * 2つの有理数の和を求める。
 *
 * @param a 被加数
 * @param b 加数
 * @returns 和（既約）
 */
export function add(a: Rational, b: Rational): Rational {
  return reduce(a.num * b.den + b.num * a.den, a.den * b.den);
}

/**
 * 2つの有理数の差（a - b）を求める。
 *
 * @param a 被減数
 * @param b 減数
 * @returns 差（既約）
 */
export function sub(a: Rational, b: Rational): Rational {
  return reduce(a.num * b.den - b.num * a.den, a.den * b.den);
}

/**
 * 2つの有理数の積を求める。
 *
 * @param a 被乗数
 * @param b 乗数
 * @returns 積（既約）
 */
export function mul(a: Rational, b: Rational): Rational {
  return reduce(a.num * b.num, a.den * b.den);
}

/**
 * 有理数の除算（a ÷ b）を求める。
 *
 * 除数が0の場合は RangeError を投げる。
 *
 * @param a 被除数
 * @param b 除数（0以外）
 * @returns 商（既約）
 */
export function div(a: Rational, b: Rational): Rational {
  if (b.num === 0n) {
    throw new RangeError("0で割ることはできません");
  }
  return reduce(a.num * b.den, a.den * b.num);
}

/**
 * 有理数の符号を反転する。
 *
 * @param a 反転する有理数
 * @returns 符号を反転した有理数
 */
export function neg(a: Rational): Rational {
  return reduce(-a.num, a.den);
}

/**
 * 有理数を非負整数乗する。n = 0 のときは1を返す。
 *
 * @param a 底の有理数
 * @param n 指数（0以上の整数）
 * @returns a の n 乗（既約）
 */
export function pow(a: Rational, n: number): Rational {
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError(`指数は0以上の整数である必要があります: ${n}`);
  }
  const exponent = BigInt(n);
  return reduce(a.num ** exponent, a.den ** exponent);
}

// --------------------
// 比較と判定
// --------------------

/**
 * 2つの有理数が等しいか判定する。既約形で比べるため、表記の違いは無視される。
 *
 * @param a 比較する有理数
 * @param b 比較する有理数
 * @returns 値が等しい場合はtrue
 */
export function equals(a: Rational, b: Rational): boolean {
  return a.num === b.num && a.den === b.den;
}

/**
 * 2つの有理数の大小を比べる。分母が正のため交差乗算で比較できる。
 *
 * @param a 比較する有理数
 * @param b 比較する有理数
 * @returns aが小さければ-1、等しければ0、大きければ1
 */
export function compare(a: Rational, b: Rational): -1 | 0 | 1 {
  const left = a.num * b.den;
  const right = b.num * a.den;
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

/**
 * 有理数が整数か判定する。既約形の分母が1なら整数である。
 *
 * @param a 判定する有理数
 * @returns 整数の場合はtrue
 */
export function isInteger(a: Rational): boolean {
  return a.den === 1n;
}

/**
 * 有理数が0か判定する。
 *
 * @param a 判定する有理数
 * @returns 0の場合はtrue
 */
export function isZero(a: Rational): boolean {
  return a.num === 0n;
}

/**
 * 有理数を比較・索引に使える文字列へ変換する。
 *
 * 整数は "5"、分数は "-3/4" の形にする。
 *
 * @param a 変換する有理数
 * @returns 既約形の文字列表現
 */
export function toKey(a: Rational): string {
  if (isInteger(a)) {
    return a.num.toString();
  }
  return `${a.num.toString()}/${a.den.toString()}`;
}

/**
 * 値が有理数（BigInt の分子・分母を持つ形）かを判定する。
 *
 * @param value 調べる値
 * @returns 有理数の形なら true
 */
export function isRationalValue(value: unknown): value is Rational {
  const record = value as Record<string, unknown> | null;
  return (
    typeof record === "object" &&
    record !== null &&
    typeof record.num === "bigint" &&
    typeof record.den === "bigint"
  );
}
