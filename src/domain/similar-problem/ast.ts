import type { Rational } from "./rational";

// --------------------
// 型定義
// --------------------

/**
 * 数式の木のノード。LaTeX 解析器が作り、検算用の評価器や整形が読む。
 *
 * 減算は `neg` を足す形で表し、表示上の括弧は `paren` として残す。
 */
export type MathNode =
  /** 整数・小数・分子分母がともに数の `\frac{数}{数}`（既約の有理数にする） */
  | { kind: "number"; value: Rational }
  /** 1文字（a-z）の変数。複数文字は暗黙の掛け算の `mul` として表す */
  | { kind: "variable"; name: string }
  /** 和。減算は `neg` を足す形で表す */
  | { kind: "add"; terms: MathNode[] }
  /** 符号の反転 */
  | { kind: "neg"; operand: MathNode }
  /** 積。explicit は `\times` / `\cdot` を書いたか（暗黙の掛け算だけなら false） */
  | { kind: "mul"; factors: MathNode[]; explicit: boolean }
  /** 商。style は `\div` で書いたか（divsign）、`\frac` で書いたか（frac） */
  | {
      kind: "div";
      left: MathNode;
      right: MathNode;
      style: "divsign" | "frac";
    }
  /** べき乗。指数は 0 以上の整数 */
  | { kind: "pow"; base: MathNode; exponent: number }
  /** 平方根 */
  | { kind: "sqrt"; operand: MathNode }
  /** 表示上の括弧を保持するノード（整形・難易度判定用） */
  | { kind: "paren"; inner: MathNode };

/**
 * 解析した文全体。式、方程式、連立方程式のいずれか。
 */
export type Statement =
  | { kind: "expression"; expr: MathNode }
  | { kind: "equation"; left: MathNode; right: MathNode }
  | { kind: "system"; equations: Array<{ left: MathNode; right: MathNode }> };

/**
 * 解析の失敗理由。未対応の記号は推測せず、この理由で返す。
 */
export type ParseFailureReason = "unsupported-command" | "syntax" | "empty";

/**
 * `parseLatex` の結果。失敗は例外ではなくこの型で返す。
 */
export type ParseResult =
  | { ok: true; statement: Statement }
  | { ok: false; reason: ParseFailureReason; detail: string };

/**
 * `parseAnswerLatex` の結果。代入の並び（`x = 1,\ y = -2`）か、式のどちらか。
 */
export type AnswerParseResult =
  | {
      ok: true;
      assignments: Array<{ variable: string; values: Rational[] }>;
    }
  | { ok: true; expression: MathNode }
  | { ok: false; detail: string };
