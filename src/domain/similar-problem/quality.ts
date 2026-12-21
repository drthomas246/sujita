// --------------------
// 定数
// --------------------

/** 不自然な形の正規表現（係数1・係数0・符号の連続・単独の±0の項・指数1・1や-1での乗除） */
const UNNATURAL_PATTERNS: readonly RegExp[] = [
  // 文字の前の係数1（`10x` `2.1x` は除く）
  /(?<![0-9.])1(?=[a-z])/,
  // 括弧の前の係数1（`1(x+2)` `-1(x+2)`。`21(` `\frac{1}{2}(` は除く）
  /(?<![0-9.])1(?=\()/,
  // 式の先頭・`(`・`=`・演算子の直後の `-(-`（`-(-3)`。`3-(-2)` の引き算は除く）
  /(?:^|[(=]|\\left\(|\\(?:times|div|cdot))\s*-\s*(?:\(|\\left\()\s*-/,
  // 係数0
  /(?<![0-9.])0(?=[a-z])/,
  // 符号の連続（`+-` `--` `+ -` `- -`）
  /[+-]\s*-/,
  // 単独の `+0` `-0` の項（`x+0=5` `-0+x`。`x+10` `x+0.5` `x=0` は除く）
  /[+-]\s*0(?![0-9.])/,
  // 指数1（`x^1` `x^{1}`。`x^{10}` は除く）
  /\^\s*1(?![0-9])/,
  /\^\s*\{\s*1\s*\}/,
  // 1や-1で掛ける・割る（`\times1` `\div(-1)`。`\times10` `\div12` `\times1.5` は除く）
  /\\(?:times|div)\s*(?:1(?![0-9.])|(?:\(|\\left\()\s*-\s*1\s*(?:\)|\\right\)))/,
];

// --------------------
// 判定
// --------------------

/**
 * 1つの正規表現が一致するか調べる。
 *
 * @param pattern 調べる正規表現
 * @param latex 調べる LaTeX
 * @returns 一致すれば true
 */
function matchesPattern(pattern: RegExp, latex: string): boolean {
  return pattern.test(latex);
}

/**
 * 不自然な形（`1x`、`0x`、`+-`、`--`、`+ -`、`+0`、`^1`、`\times1`、`\div(-1)` など）を含むか調べる。
 *
 * @param latex 調べる LaTeX
 * @returns 不自然な形があれば true
 */
export function hasUnnaturalLatex(latex: string): boolean {
  for (const pattern of UNNATURAL_PATTERNS) {
    if (matchesPattern(pattern, latex)) return true;
  }
  return false;
}
