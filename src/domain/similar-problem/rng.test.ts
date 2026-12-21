import { expect, test } from "vitest";
import { createRng } from "./rng";

// --------------------
// シード付き乱数
// --------------------

/**
 * 指定シードの乱数から20個取り出す。
 *
 * @param seed シード
 * @returns 取り出した数列
 */
function takeSequence(seed: number): number[] {
  const rng = createRng(seed);
  const list: number[] = [];
  for (let i = 0; i < 20; i += 1) list.push(rng.nextInt(-9, 9));
  return list;
}

/**
 * 同じシードなら同じ列になることを確認する。
 */
function sameSeedGivesSameSequenceTest(): void {
  expect(takeSequence(42)).toEqual(takeSequence(42));
}

/**
 * 数値の昇順比較。
 *
 * @param a 左
 * @param b 右
 * @returns 差
 */
function compareNumbers(a: number, b: number): number {
  return a - b;
}

/**
 * 値が両端を含む範囲に収まり、両端が出ることを確認する。
 */
function staysInclusiveRangeTest(): void {
  const rng = createRng(7);
  const seen = new Set<number>();
  for (let i = 0; i < 500; i += 1) {
    const value = rng.nextInt(-2, 2);
    expect(Number.isInteger(value)).toBe(true);
    seen.add(value);
  }
  expect([...seen].sort(compareNumbers)).toEqual([-2, -1, 0, 1, 2]);
}

/**
 * min と max が同じなら常にその値を返すことを確認する。
 */
function returnsSingleValueTest(): void {
  expect(createRng(1).nextInt(3, 3)).toBe(3);
}

/**
 * min が max より大きいと RangeError になることを確認する。
 */
function throwsWhenMinExceedsMaxTest(): void {
  /**
   * 範囲が逆の呼び出し。
   */
  function callReversed(): void {
    createRng(1).nextInt(5, 1);
  }
  expect(callReversed).toThrow(RangeError);
}

test("same seed gives same sequence", sameSeedGivesSameSequenceTest);
test("stays in inclusive range", staysInclusiveRangeTest);
test("returns single value when min equals max", returnsSingleValueTest);
test("throws RangeError when min > max", throwsWhenMinExceedsMaxTest);
