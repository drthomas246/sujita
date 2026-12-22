import { expect, test } from "vitest";
import {
  add,
  compare,
  div,
  equals,
  isInteger,
  isZero,
  mul,
  neg,
  pow,
  rational,
  type Rational,
  sub,
  toKey,
  isRationalValue,
} from "./rational";

// --------------------
// 生成と約分
// --------------------

/**
 * 符号を分子へ寄せ、約分されることを確認する。
 */
function reducesAndNormalizesSignTest(): void {
  expect(rational(6, -8)).toEqual({ num: -3n, den: 4n });
}

/**
 * BigInt の引数も約分されることを確認する。
 */
function acceptsBigIntArgumentsTest(): void {
  expect(rational(10n, 4n)).toEqual({ num: 5n, den: 2n });
}

/**
 * 分母を省略したとき1として扱われることを確認する。
 */
function defaultsDenominatorToOneTest(): void {
  expect(rational(7)).toEqual({ num: 7n, den: 1n });
}

/**
 * 分母0で有理数を作る（例外が投げられることを検証するために使う）。
 *
 * @returns 例外が投げられるため通常は返らない
 */
function buildWithZeroDenominator(): Rational {
  return rational(1, 0);
}

/**
 * 非整数の number で有理数を作る（例外の検証に使う）。
 *
 * @returns 例外が投げられるため通常は返らない
 */
function buildWithFractionalNumber(): Rational {
  return rational(1.5);
}

/**
 * 安全な整数の上限を超える number で有理数を作る（例外の検証に使う）。
 *
 * @returns 例外が投げられるため通常は返らない
 */
function buildWithUnsafeNumber(): Rational {
  return rational(Number.MAX_SAFE_INTEGER + 1);
}

/**
 * 分母が0の有理数を作ると例外になることを確認する。
 */
function rejectsZeroDenominatorTest(): void {
  expect(buildWithZeroDenominator).toThrow(RangeError);
}

/**
 * 安全な整数でない number を受け付けないことを確認する。
 */
function rejectsUnsafeNumberArgumentsTest(): void {
  expect(buildWithFractionalNumber).toThrow(RangeError);
  expect(buildWithUnsafeNumber).toThrow(RangeError);
}

test("reduces and normalizes sign", reducesAndNormalizesSignTest);
test("accepts bigint arguments", acceptsBigIntArgumentsTest);
test("defaults denominator to 1", defaultsDenominatorToOneTest);
test("rejects zero denominator", rejectsZeroDenominatorTest);
test("rejects unsafe number arguments", rejectsUnsafeNumberArgumentsTest);

// --------------------
// 四則演算
// --------------------

/**
 * 分数の和が正確に求まることを確認する。
 */
function addsExactlyTest(): void {
  expect(toKey(add(rational(1, 3), rational(1, 6)))).toBe("1/2");
}

/**
 * 分数の差が正確に求まることを確認する。
 */
function subtractsExactlyTest(): void {
  expect(toKey(sub(rational(1, 2), rational(3, 4)))).toBe("-1/4");
}

/**
 * 分数の積が正確に求まることを確認する。
 */
function multipliesExactlyTest(): void {
  expect(toKey(mul(rational(-2, 3), rational(9, 4)))).toBe("-3/2");
}

/**
 * 0で割る除算を行う（例外の検証に使う）。
 *
 * @returns 例外が投げられるため通常は返らない
 */
function divideByZero(): Rational {
  return div(rational(1), rational(0));
}

/**
 * 0での除算が RangeError になることを確認する。
 */
function divisionByZeroThrowsTest(): void {
  expect(divideByZero).toThrow(RangeError);
}

/**
 * 分数の商が正確に求まることを確認する。
 */
function dividesExactlyTest(): void {
  expect(toKey(div(rational(1, 2), rational(-3, 4)))).toBe("-2/3");
}

/**
 * 符号反転が正しく行われることを確認する。
 */
function negatesTest(): void {
  expect(toKey(neg(rational(3, 4)))).toBe("-3/4");
}

test("adds exactly", addsExactlyTest);
test("subtracts exactly", subtractsExactlyTest);
test("multiplies exactly", multipliesExactlyTest);
test("division by zero throws", divisionByZeroThrowsTest);
test("divides exactly", dividesExactlyTest);
test("negates", negatesTest);

// --------------------
// 比較と判定
// --------------------

/**
 * 累乗と大小比較が仕様どおりに動くことを確認する。
 */
function powAndCompareTest(): void {
  expect(toKey(pow(rational(-2, 3), 3))).toBe("-8/27");
  expect(compare(rational(-1, 2), rational(-1, 3))).toBe(-1);
}

/**
 * 指数0の累乗が1になることを確認する。
 */
function powWithZeroExponentIsOneTest(): void {
  expect(toKey(pow(rational(5, 7), 0))).toBe("1");
}

/**
 * 大小比較が等しい・大きい場合に 0 と 1 を返すことを確認する。
 */
function compareReturnsZeroAndOneTest(): void {
  expect(compare(rational(2, 3), rational(2, 3))).toBe(0);
  expect(compare(rational(3, 4), rational(2, 3))).toBe(1);
}

/**
 * 等価判定が既約形で行われることを確認する。
 */
function equalsComparesReducedValuesTest(): void {
  expect(equals(rational(2, 4), rational(1, 2))).toBe(true);
  expect(equals(rational(1, 2), rational(1, 3))).toBe(false);
}

/**
 * 整数判定と0判定が正しいことを確認する。
 */
function isIntegerAndIsZeroTest(): void {
  expect(isInteger(rational(6, 3))).toBe(true);
  expect(isInteger(rational(1, 2))).toBe(false);
  expect(isZero(rational(0, 5))).toBe(true);
  expect(isZero(rational(1, 5))).toBe(false);
}

/**
 * 文字列化で整数と分数の形式が正しいことを確認する。
 */
function toKeyFormatsIntegersAndFractionsTest(): void {
  expect(toKey(rational(5))).toBe("5");
  expect(toKey(rational(-3, 4))).toBe("-3/4");
}

test("pow and compare", powAndCompareTest);
test("pow with exponent zero is one", powWithZeroExponentIsOneTest);
test("compare returns 0 and 1 correctly", compareReturnsZeroAndOneTest);
test("equals compares reduced values", equalsComparesReducedValuesTest);
test("isInteger and isZero", isIntegerAndIsZeroTest);
test("toKey formats integers and fractions", toKeyFormatsIntegersAndFractionsTest);

/**
 * 有理数の形の値だけを isRationalValue が受け入れることを確認する。
 */
function isRationalValueTest(): void {
  expect(isRationalValue(rational(1, 2))).toBe(true);
  expect(isRationalValue({ num: 1, den: 2 })).toBe(false);
  expect(isRationalValue({ num: 1n })).toBe(false);
  expect(isRationalValue(null)).toBe(false);
  expect(isRationalValue("1/2")).toBe(false);
}

test("isRationalValue checks the shape", isRationalValueTest);
