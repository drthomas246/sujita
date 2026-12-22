import type { MathNode } from "../ast";
import type { AnswerCondition, Difficulty, ParameterRange, SimilarTemplate } from "../problem-type";
import type { Rng } from "../rng";

// --------------------
// 定数
// --------------------

/** 難易度ごとの、数の絶対値の上限（展開・因数分解・二次方程式で、パラメータの既定の上限に使う） */
export const NUMBER_LIMIT: Readonly<Record<Difficulty, number>> = {
  basic: 5,
  standard: 9,
  advanced: 15,
};

/** 係数の下限（係数1は書かない形にするため2から） */
export const COEFFICIENT_MIN = 2;

/** 係数のパラメータの key */
export const COEFFICIENT_KEY = "coefficient";

/** 定数項・因数の定数・解の絶対値のパラメータの key */
export const CONSTANT_KEY = "constant";

/** 因数分解・二次方程式で、標準と判定する数の絶対値の下限（展開した係数は因数の積で大きくなるため） */
export const FACTORED_STANDARD_MIN = 21;

/** 因数分解・二次方程式で、発展と判定する数の絶対値の下限 */
export const FACTORED_ADVANCED_MIN = 61;

/** 1回の生成で、条件に合う組が出るまで数を引き直す回数の上限 */
export const MAX_DRAW_TRIES = 60;

// --------------------
// 式の木
// --------------------

/**
 * 1以上の整数の数ノードから値を取り出す。
 *
 * @param node 調べる式の木
 * @returns 値。1以上の整数でなければ null
 */
export function positiveInteger(node: MathNode): number | null {
  if (node.kind !== "number" || node.value.den !== 1n || node.value.num < 1n) {
    return null;
  }
  return Number(node.value.num);
}

// --------------------
// パラメータ
// --------------------

/**
 * key の一致するパラメータを探す。
 *
 * @param template 雛形
 * @param key 探す key
 * @returns パラメータ。なければ null
 */
export function findRange(template: SimilarTemplate, key: string): ParameterRange | null {
  for (const parameter of template.parameters) {
    if (parameter.key === key) return parameter;
  }
  return null;
}

/**
 * 範囲から数の絶対値を1つ選ぶ。範囲が成り立たない・負の数・除外すべき0なら例外にする。
 * 例外は生成ランナーが失敗した試行として数える。
 *
 * @param range 範囲
 * @param rng 乱数
 * @returns 絶対値
 */
export function drawNumber(range: ParameterRange, rng: Rng): number {
  const value = rng.nextInt(range.min, range.max);
  if (value < 0 || (value === 0 && range.excludeZero)) {
    throw new RangeError(`範囲から使えない数が選ばれました: ${value}`);
  }
  return value;
}

// --------------------
// 整数
// --------------------

/**
 * 2つの整数の最大公約数（0以上）を求める。
 *
 * @param a 1つ目の数
 * @param b 2つ目の数
 * @returns 最大公約数
 */
export function gcd(a: number, b: number): number {
  const x = Math.abs(a);
  const y = Math.abs(b);
  return y === 0 ? x : gcd(y, x % y);
}

/**
 * 難易度ごとの既定のパラメータ範囲（係数と定数の2つ）。展開・因数分解・二次方程式で共通に使う。
 *
 * @param difficulty 難易度
 * @param constantLabel 定数のパラメータの表示名
 * @returns 係数と定数のパラメータ範囲
 */
export function coefficientAndConstantRanges(
  difficulty: Difficulty,
  constantLabel: string,
): ParameterRange[] {
  return [
    {
      key: COEFFICIENT_KEY,
      label: "係数の絶対値",
      min: COEFFICIENT_MIN,
      max: NUMBER_LIMIT[difficulty],
      excludeZero: true,
    },
    {
      key: CONSTANT_KEY,
      label: constantLabel,
      min: 1,
      max: NUMBER_LIMIT[difficulty],
      excludeZero: true,
    },
  ];
}

/**
 * 答えの条件を読まない型の、画面に出す条件（常に空）。
 *
 * @param _difficulty 難易度（条件がないため使わない）
 * @returns 空の並び
 */
export function noAnswerConditions(_difficulty: Difficulty): readonly AnswerCondition[] {
  return [];
}
