// --------------------
// 型定義
// --------------------

/**
 * シード付き乱数。同じシードなら同じ列を返す。
 */
export type Rng = {
  /** min 以上 max 以下（両端を含む）の整数を返す。min が max より大きいと RangeError */
  nextInt(min: number, max: number): number;
};

// --------------------
// 生成
// --------------------

/**
 * mulberry32 による乱数を作る。
 *
 * @param seed 乱数のシード
 * @returns 同じシードで同じ列を返す乱数
 */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;

  /**
   * 0以上1未満の次の値を返す。
   *
   * @returns 0以上1未満の数
   */
  function next(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * 両端を含む整数を返す。
   *
   * @param min 最小値
   * @param max 最大値
   * @returns min 以上 max 以下の整数
   */
  function nextInt(min: number, max: number): number {
    if (!Number.isInteger(min) || !Number.isInteger(max) || min > max) {
      throw new RangeError(`範囲が不正です: ${min}〜${max}`);
    }
    return min + Math.floor(next() * (max - min + 1));
  }

  return { nextInt };
}
