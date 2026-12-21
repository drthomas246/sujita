import { describe, expect, test } from "vitest";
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
  sub,
  toKey,
} from "./rational";

// --------------------
// 生成と約分
// --------------------
describe("rational の生成", () => {
  test("reduces and normalizes sign", () => {
    expect(rational(6, -8)).toEqual({ num: -3n, den: 4n });
  });

  test("accepts bigint arguments", () => {
    expect(rational(10n, 4n)).toEqual({ num: 5n, den: 2n });
  });

  test("defaults denominator to 1", () => {
    expect(rational(7)).toEqual({ num: 7n, den: 1n });
  });

  test("rejects zero denominator", () => {
    expect(() => rational(1, 0)).toThrow(RangeError);
  });

  test("rejects unsafe number arguments", () => {
    expect(() => rational(1.5)).toThrow(RangeError);
    expect(() => rational(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });
});

// --------------------
// 四則演算
// --------------------
describe("四則演算", () => {
  test("adds exactly", () => {
    expect(toKey(add(rational(1, 3), rational(1, 6)))).toBe("1/2");
  });

  test("subtracts exactly", () => {
    expect(toKey(sub(rational(1, 2), rational(3, 4)))).toBe("-1/4");
  });

  test("multiplies exactly", () => {
    expect(toKey(mul(rational(-2, 3), rational(9, 4)))).toBe("-3/2");
  });

  test("division by zero throws", () => {
    expect(() => div(rational(1), rational(0))).toThrow(RangeError);
  });

  test("divides exactly", () => {
    expect(toKey(div(rational(1, 2), rational(-3, 4)))).toBe("-2/3");
  });

  test("negates", () => {
    expect(toKey(neg(rational(3, 4)))).toBe("-3/4");
  });
});

// --------------------
// 比較と判定
// --------------------
describe("比較と判定", () => {
  test("pow and compare", () => {
    expect(toKey(pow(rational(-2, 3), 3))).toBe("-8/27");
    expect(compare(rational(-1, 2), rational(-1, 3))).toBe(-1);
  });

  test("pow with exponent zero is one", () => {
    expect(toKey(pow(rational(5, 7), 0))).toBe("1");
  });

  test("compare returns 0 and 1 correctly", () => {
    expect(compare(rational(2, 3), rational(2, 3))).toBe(0);
    expect(compare(rational(3, 4), rational(2, 3))).toBe(1);
  });

  test("equals compares reduced values", () => {
    expect(equals(rational(2, 4), rational(1, 2))).toBe(true);
    expect(equals(rational(1, 2), rational(1, 3))).toBe(false);
  });

  test("isInteger and isZero", () => {
    expect(isInteger(rational(6, 3))).toBe(true);
    expect(isInteger(rational(1, 2))).toBe(false);
    expect(isZero(rational(0, 5))).toBe(true);
    expect(isZero(rational(1, 5))).toBe(false);
  });

  test("toKey formats integers and fractions", () => {
    expect(toKey(rational(5))).toBe("5");
    expect(toKey(rational(-3, 4))).toBe("-3/4");
  });
});
