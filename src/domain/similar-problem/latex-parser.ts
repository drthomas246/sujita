import type {
  AnswerParseResult,
  MathNode,
  ParseFailureReason,
  ParseResult,
  Statement,
} from "./ast";
import {
  add,
  div,
  isZero,
  mul,
  neg,
  pow,
  rational,
  type Rational,
} from "./rational";

// --------------------
// 定数
// --------------------

/** 指数の上限。巨大なべき乗で計算が止まるのを防ぐ */
const MAX_EXPONENT = 100;

/** 括弧や波括弧の入れ子の上限。再帰の暴走を防ぐ */
const MAX_DEPTH = 200;

/** 暗黙の掛け算で、直前の因子に続けて書ける項の先頭トークン */
const FACTOR_START_TYPES: ReadonlySet<TokenType> = new Set<TokenType>([
  "number",
  "letter",
  "lparen",
  "lbrace",
  "frac",
  "sqrt",
]);

// --------------------
// 型定義
// --------------------

/** トークンの種類 */
type TokenType =
  | "number"
  | "letter"
  | "plus"
  | "minus"
  | "times"
  | "div"
  | "eq"
  | "caret"
  | "lparen"
  | "rparen"
  | "lbrace"
  | "rbrace"
  | "frac"
  | "sqrt"
  | "comma"
  | "rowsep"
  | "begin-cases"
  | "end-cases";

/** 字句解析で得たトークン */
type Token = {
  type: TokenType;
  /** 元の表記（指数の桁数の確認などに使う） */
  text: string;
  /** number のときの値 */
  value?: Rational;
  /** `\left(` / `\right)` で書かれた括弧か */
  viaLeftRight?: boolean;
};

/** 構文解析の状態 */
type ParserState = {
  tokens: Token[];
  pos: number;
  depth: number;
};

/** 解析失敗を運ぶ内部用のエラー */
type ParseFailure = Error & { parseFailureReason: ParseFailureReason };

// --------------------
// 失敗の表現
// --------------------

/**
 * 解析失敗を表す例外を作って投げる。公開関数が結果型へ変換する。
 *
 * @param reason 失敗の種類
 * @param detail 利用者や開発者が読む日本語の説明
 * @returns 常に例外を投げるため値は返らない
 */
function fail(reason: ParseFailureReason, detail: string): never {
  const error = new Error(detail) as ParseFailure;
  error.parseFailureReason = reason;
  throw error;
}

/**
 * 捕捉した値が、このファイルの解析失敗か判定する。
 *
 * @param error catch で受けた値
 * @returns 解析失敗ならtrue
 */
function isParseFailure(error: unknown): error is ParseFailure {
  return error instanceof Error && "parseFailureReason" in error;
}

// --------------------
// 字句解析
// --------------------

/**
 * 全角の記号を半角へそろえる。
 *
 * @param latex 元の LaTeX
 * @returns 全角の＋－＝と数学用のマイナスを半角にした文字列
 */
function normalizeLatex(latex: string): string {
  return latex
    .replaceAll("＝", "=")
    .replaceAll("＋", "+")
    .replaceAll("－", "-")
    .replaceAll("−", "-");
}

/**
 * 指定位置から連続する文字を読む。
 *
 * @param source 読む文字列
 * @param start 読み始める位置
 * @param pattern 1文字が読み取り対象か判定する正規表現
 * @returns 読み取った文字列
 */
function readWhile(source: string, start: number, pattern: RegExp): string {
  let end = start;
  while (end < source.length && pattern.test(source[end] ?? "")) {
    end += 1;
  }
  return source.slice(start, end);
}

/**
 * 小数を含む数の文字列を有理数へ変換する。
 *
 * @param text 整数部と小数部を `.` でつないだ文字列
 * @returns 厳密な有理数
 */
function numberTextToRational(text: string): Rational {
  const [integerPart = "0", fractionPart = ""] = text.split(".");
  return rational(
    BigInt(`${integerPart}${fractionPart}`),
    10n ** BigInt(fractionPart.length),
  );
}

/**
 * `\left` / `\right` の直後の区切り文字を確認する。
 *
 * @param source 読む文字列
 * @param start `\left` / `\right` の直後の位置
 * @param command コマンド名（left または right）
 * @returns 区切り文字の位置と、その文字が括弧として正しいかの結果
 */
function readDelimiter(
  source: string,
  start: number,
  command: "left" | "right",
): { index: number; type: TokenType } {
  let index = start;
  while (index < source.length && /\s/u.test(source[index] ?? "")) {
    index += 1;
  }
  const expected = command === "left" ? "(" : ")";
  const actual = source[index];
  if (actual !== expected) {
    fail(
      "unsupported-command",
      `\\${command} の後ろは ${expected} のみ対応しています: ${actual ?? "（なし）"}`,
    );
  }
  return { index: index + 1, type: command === "left" ? "lparen" : "rparen" };
}

/**
 * `\begin{...}` / `\end{...}` の環境名を読む。
 *
 * @param source 読む文字列
 * @param start `\begin` / `\end` の直後の位置
 * @param command コマンド名（begin または end）
 * @returns 環境名を読み終えた位置と環境名
 */
function readEnvironmentName(
  source: string,
  start: number,
  command: "begin" | "end",
): { index: number; name: string } {
  let index = start;
  while (index < source.length && /\s/u.test(source[index] ?? "")) {
    index += 1;
  }
  if (source[index] !== "{") {
    fail("syntax", `\\${command} の後ろに環境名が必要です`);
  }
  const close = source.indexOf("}", index);
  if (close < 0) {
    fail("syntax", `\\${command}{ が閉じられていません`);
  }
  return { index: close + 1, name: source.slice(index + 1, close).trim() };
}

/**
 * バックスラッシュで始まるコマンドを1つ読み、トークンを追加する。
 *
 * @param source 読む文字列
 * @param start バックスラッシュの位置
 * @param tokens トークンの追加先
 * @returns 読み終えた次の位置
 */
function readCommand(source: string, start: number, tokens: Token[]): number {
  const next = source[start + 1];
  if (next === undefined) {
    fail("syntax", "式の末尾に \\ があります");
  }
  // 空白コマンドは読み飛ばす
  if (next === "," || next === ";" || next === " ") {
    return start + 2;
  }
  if (next === "\\") {
    tokens.push({ type: "rowsep", text: "\\\\" });
    return start + 2;
  }
  const name = readWhile(source, start + 1, /[a-zA-Z]/u);
  if (name === "") {
    fail("unsupported-command", `未対応のコマンドです: \\${next}`);
  }
  const after = start + 1 + name.length;
  switch (name) {
    case "times":
    case "cdot":
      tokens.push({ type: "times", text: `\\${name}` });
      return after;
    case "div":
      tokens.push({ type: "div", text: "\\div" });
      return after;
    case "frac":
      tokens.push({ type: "frac", text: "\\frac" });
      return after;
    case "sqrt":
      tokens.push({ type: "sqrt", text: "\\sqrt" });
      return after;
    case "left":
    case "right": {
      const delimiter = readDelimiter(source, after, name);
      tokens.push({
        type: delimiter.type,
        text: `\\${name}`,
        viaLeftRight: true,
      });
      return delimiter.index;
    }
    case "begin":
    case "end": {
      const environment = readEnvironmentName(source, after, name);
      if (environment.name !== "cases") {
        fail(
          "unsupported-command",
          `未対応の環境です: \\${name}{${environment.name}}`,
        );
      }
      tokens.push({
        type: name === "begin" ? "begin-cases" : "end-cases",
        text: `\\${name}{cases}`,
      });
      return environment.index;
    }
    default:
      fail("unsupported-command", `未対応のコマンドです: \\${name}`);
  }
}

/**
 * 1文字の記号に対応するトークンの種類を返す。
 *
 * @param char 判定する1文字
 * @returns 対応するトークンの種類。記号でなければ undefined
 */
function symbolTokenType(char: string): TokenType | undefined {
  switch (char) {
    case "+":
      return "plus";
    case "-":
      return "minus";
    case "=":
      return "eq";
    case "^":
      return "caret";
    case "(":
      return "lparen";
    case ")":
      return "rparen";
    case "{":
      return "lbrace";
    case "}":
      return "rbrace";
    case ",":
      return "comma";
    default:
      return undefined;
  }
}

/**
 * LaTeX の文字列をトークンの並びへ分解する。
 *
 * @param source 全角をそろえた後の LaTeX
 * @returns トークンの並び（空白は含まない）
 */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index] ?? "";
    if (/\s/u.test(char)) {
      index += 1;
    } else if (/[0-9]/u.test(char)) {
      let text = readWhile(source, index, /[0-9]/u);
      const afterInteger = index + text.length;
      if (
        source[afterInteger] === "." &&
        /[0-9]/u.test(source[afterInteger + 1] ?? "")
      ) {
        text += `.${readWhile(source, afterInteger + 1, /[0-9]/u)}`;
      }
      tokens.push({ type: "number", text, value: numberTextToRational(text) });
      index += text.length;
    } else if (/[a-z]/u.test(char)) {
      tokens.push({ type: "letter", text: char });
      index += 1;
    } else if (char === "\\") {
      index = readCommand(source, index, tokens);
    } else {
      const type = symbolTokenType(char);
      if (type === undefined) {
        fail("syntax", `読み取れない文字です: ${char}`);
      }
      tokens.push({ type, text: char });
      index += 1;
    }
  }
  return tokens;
}

// --------------------
// 構文解析の基本操作
// --------------------

/**
 * 次のトークンを消費せずに返す。
 *
 * @param state 構文解析の状態
 * @returns 次のトークン。末尾なら undefined
 */
function peek(state: ParserState): Token | undefined {
  return state.tokens[state.pos];
}

/**
 * 次のトークンを消費して返す。
 *
 * @param state 構文解析の状態
 * @returns 消費したトークン。末尾なら undefined
 */
function take(state: ParserState): Token | undefined {
  const token = state.tokens[state.pos];
  if (token !== undefined) {
    state.pos += 1;
  }
  return token;
}

/**
 * 次のトークンが指定の種類であることを確認して消費する。
 *
 * @param state 構文解析の状態
 * @param type 期待するトークンの種類
 * @param what 失敗時に説明する、期待する記号の名前
 * @returns 消費したトークン
 */
function expect(state: ParserState, type: TokenType, what: string): Token {
  const token = take(state);
  if (token === undefined || token.type !== type) {
    fail("syntax", `${what} が必要です`);
  }
  return token;
}

/**
 * すべてのトークンを読み終えていることを確認する。
 *
 * @param state 構文解析の状態
 */
function expectEnd(state: ParserState): void {
  const token = peek(state);
  if (token !== undefined) {
    fail("syntax", `想定外の記号です: ${token.text}`);
  }
}

/**
 * 入れ子に入るとき深さを数え、上限を超えたら失敗にする。
 *
 * @param state 構文解析の状態
 */
function enterNesting(state: ParserState): void {
  state.depth += 1;
  if (state.depth > MAX_DEPTH) {
    fail("syntax", "括弧の入れ子が深すぎます");
  }
}

// --------------------
// 式の構文解析
// --------------------

/**
 * `{ 式 }` のグループを読み、中の式を返す。
 *
 * @param state 構文解析の状態
 * @returns グループの中の式
 */
function parseBraceGroup(state: ParserState): MathNode {
  expect(state, "lbrace", "{");
  enterNesting(state);
  const inner = parseExpr(state);
  state.depth -= 1;
  expect(state, "rbrace", "}");
  return inner;
}

/**
 * 先頭の数トークンが複数桁の整数なら、1桁目だけを別のトークンに分ける。
 *
 * LaTeX は `\frac12` を「分子1・分母2」と読む（引数は1文字）。
 * 字句解析は `12` を1つの数にするため、引数を読む直前に分け直す。
 *
 * @param state 構文解析の状態
 */
function splitLeadingDigit(state: ParserState): void {
  const token = peek(state);
  if (token === undefined || token.type !== "number") {
    return;
  }
  if (!/^[0-9]+$/u.test(token.text)) {
    fail("syntax", `{ } なしの引数は1桁の数だけ対応しています: ${token.text}`);
  }
  if (token.text.length === 1) {
    return;
  }
  const first = token.text.slice(0, 1);
  const rest = token.text.slice(1);
  state.tokens.splice(
    state.pos,
    1,
    { type: "number", text: first, value: numberTextToRational(first) },
    { type: "number", text: rest, value: numberTextToRational(rest) },
  );
}

/**
 * `\frac` や `\sqrt` の引数を読む。
 *
 * `{ 式 }` のほか、MathLive が出す `\frac12`、`\sqrt3` のような
 * 1文字（1桁の数または1文字の変数）の略記を読む。
 *
 * @param state 構文解析の状態
 * @returns 引数の式
 */
function parseArgument(state: ParserState): MathNode {
  const next = peek(state);
  if (next?.type === "lbrace") {
    return parseBraceGroup(state);
  }
  if (next?.type === "number") {
    splitLeadingDigit(state);
    return parseAtom(state);
  }
  if (next?.type === "letter") {
    return parseAtom(state);
  }
  fail("syntax", "\\frac や \\sqrt の引数が必要です");
}

/**
 * `\frac{分子}{分母}` を読む。分子・分母がともに数なら有理数の数ノードにする。
 *
 * @param state 構文解析の状態（`\frac` の次の位置）
 * @returns 数ノード、または frac 形式の除算ノード
 */
function parseFraction(state: ParserState): MathNode {
  const left = parseArgument(state);
  const right = parseArgument(state);
  if (left.kind === "number" && right.kind === "number") {
    if (isZero(right.value)) {
      fail("syntax", "分母が0の分数は読めません");
    }
    return { kind: "number", value: div(left.value, right.value) };
  }
  return { kind: "div", left, right, style: "frac" };
}

/**
 * 括弧 `( 式 )` を読み、表示上の括弧を保った paren ノードにする。
 *
 * @param state 構文解析の状態
 * @param open 読み終えた開き括弧のトークン
 * @returns paren ノード
 */
function parseParen(state: ParserState, open: Token): MathNode {
  enterNesting(state);
  const inner = parseExpr(state);
  state.depth -= 1;
  const close = expect(state, "rparen", ")");
  if (Boolean(open.viaLeftRight) !== Boolean(close.viaLeftRight)) {
    fail("syntax", "\\left( と \\right) の対応が取れていません");
  }
  return { kind: "paren", inner };
}

/**
 * 項の最小単位（数・変数・括弧・分数・平方根・グループ）を読む。
 *
 * @param state 構文解析の状態
 * @returns 読んだノード
 */
function parseAtom(state: ParserState): MathNode {
  const token = take(state);
  if (token === undefined) {
    fail("syntax", "式が途中で終わっています");
  }
  switch (token.type) {
    case "number":
      return { kind: "number", value: token.value ?? rational(0) };
    case "letter":
      return { kind: "variable", name: token.text };
    case "lparen":
      return parseParen(state, token);
    case "lbrace":
      state.pos -= 1;
      return parseBraceGroup(state);
    case "frac":
      return parseFraction(state);
    case "sqrt":
      return { kind: "sqrt", operand: parseArgument(state) };
    default:
      fail("syntax", `式が必要な位置に ${token.text} があります`);
  }
}

/**
 * 指数を読む。0以上の整数だけを受け付ける。
 *
 * `x^2` は1桁、複数桁は `x^{12}` のように波括弧で囲む。
 * `x^23` のように波括弧なしで続く書き方は読み違えやすいため失敗にする。
 *
 * @param state 構文解析の状態（`^` の次の位置）
 * @returns 指数の整数
 */
function parseExponent(state: ParserState): number {
  const braced = peek(state)?.type === "lbrace";
  if (braced) {
    take(state);
  }
  const token = take(state);
  if (token === undefined || token.type !== "number") {
    fail("syntax", "指数は0以上の整数のみ対応しています");
  }
  if (!/^[0-9]+$/u.test(token.text)) {
    fail("syntax", `指数は整数のみ対応しています: ${token.text}`);
  }
  if (!braced && token.text.length > 1) {
    fail("syntax", `指数が複数桁のときは { } で囲んでください: ^${token.text}`);
  }
  if (braced) {
    expect(state, "rbrace", "}");
  }
  const exponent = Number(token.text);
  if (exponent > MAX_EXPONENT) {
    fail("syntax", `指数が大きすぎます（${MAX_EXPONENT}まで）: ${token.text}`);
  }
  return exponent;
}

/**
 * べき乗を含む最小単位を読む。`a^b^c` は読み違えやすいため失敗にする。
 *
 * @param state 構文解析の状態
 * @returns 読んだノード
 */
function parsePower(state: ParserState): MathNode {
  const base = parseAtom(state);
  if (peek(state)?.type !== "caret") {
    return base;
  }
  take(state);
  const exponent = parseExponent(state);
  if (peek(state)?.type === "caret") {
    fail("syntax", "指数の指数は対応していません");
  }
  return { kind: "pow", base, exponent };
}

/**
 * 暗黙の掛け算でつながった因子の並びを読む（例: `3x`、`2(x+1)`、`xy`）。
 *
 * 数が右側に来る形（`x2`、`2 3`、`2\frac{1}{2}`）は帯分数や桁の続きと
 * 読み違えやすいため失敗にする。
 *
 * @param state 構文解析の状態
 * @returns 因子の配列（1個以上）
 */
function parseImplicitFactors(state: ParserState): MathNode[] {
  const factors = [parsePower(state)];
  while (FACTOR_START_TYPES.has(peek(state)?.type ?? "eq")) {
    const factor = parsePower(state);
    if (factor.kind === "number") {
      fail(
        "syntax",
        "数が他の項の右側に続く書き方は読み違えやすいため対応していません",
      );
    }
    factors.push(factor);
  }
  return factors;
}

/**
 * 因子の並びを1つのノードにまとめる。
 *
 * @param factors 因子の配列（1個以上）
 * @param explicit `\times` / `\cdot` を書いたか
 * @returns 1個ならその因子、複数なら mul ノード
 */
function combineFactors(factors: MathNode[], explicit: boolean): MathNode {
  const [only] = factors;
  if (factors.length === 1 && only !== undefined) {
    return only;
  }
  return { kind: "mul", factors, explicit };
}

/**
 * 乗除でつながった項を左から順に読む。
 *
 * `\div` の右側に暗黙の掛け算が続く形（`6\div2x`）は、`(6÷2)x` と
 * `6÷(2x)` のどちらにも読めるため失敗にする。
 *
 * @param state 構文解析の状態
 * @returns 読んだノード
 */
function parseProduct(state: ParserState): MathNode {
  let current = parseImplicitFactors(state);
  let explicit = false;
  for (;;) {
    const operator = peek(state)?.type;
    if (operator === "times") {
      take(state);
      current = [...current, ...parseImplicitFactors(state)];
      explicit = true;
    } else if (operator === "div") {
      take(state);
      const right = parseImplicitFactors(state);
      const [divisor] = right;
      if (right.length !== 1 || divisor === undefined) {
        fail(
          "syntax",
          "÷ の右側に暗黙の掛け算が続く式は読み方が決まらないため対応していません（括弧で囲んでください）",
        );
      }
      current = [
        {
          kind: "div",
          left: combineFactors(current, explicit),
          right: divisor,
          style: "divsign",
        },
      ];
      explicit = false;
    } else {
      return combineFactors(current, explicit);
    }
  }
}

/**
 * 加減でつながった項を読む。先頭だけに符号を付けられる。
 *
 * @param state 構文解析の状態
 * @returns 読んだノード（減算は neg を足す形）
 */
function parseExpr(state: ParserState): MathNode {
  const leading = peek(state)?.type;
  const leadingNegative = leading === "minus";
  if (leading === "minus" || leading === "plus") {
    take(state);
  }
  const first = parseProduct(state);
  const terms: MathNode[] = [
    leadingNegative ? { kind: "neg", operand: first } : first,
  ];
  for (;;) {
    const operator = peek(state)?.type;
    if (operator !== "plus" && operator !== "minus") {
      break;
    }
    take(state);
    const next = peek(state)?.type;
    if (next === "plus" || next === "minus") {
      fail("syntax", "演算子の直後に符号が続く書き方は対応していません");
    }
    const term = parseProduct(state);
    terms.push(operator === "minus" ? { kind: "neg", operand: term } : term);
  }
  const [only] = terms;
  if (terms.length === 1 && only !== undefined) {
    return only;
  }
  return { kind: "add", terms };
}

// --------------------
// 文の構文解析
// --------------------

/**
 * `左辺 = 右辺` を1つ読む。
 *
 * @param state 構文解析の状態
 * @returns 左辺と右辺
 */
function parseEquationSides(state: ParserState): {
  left: MathNode;
  right: MathNode;
} {
  const left = parseExpr(state);
  expect(state, "eq", "=");
  const right = parseExpr(state);
  return { left, right };
}

/**
 * `\begin{cases} … \end{cases}` の連立方程式を読む。
 *
 * @param state 構文解析の状態（`\begin{cases}` の次の位置）
 * @returns 連立方程式の文
 */
function parseSystem(state: ParserState): Statement {
  const equations: Array<{ left: MathNode; right: MathNode }> = [];
  for (;;) {
    equations.push(parseEquationSides(state));
    const next = peek(state)?.type;
    if (next === "rowsep") {
      take(state);
      // 最後の行の後ろの \\ は許す
      if (peek(state)?.type === "end-cases") {
        break;
      }
    } else if (next === "end-cases") {
      break;
    } else {
      fail("syntax", "連立方程式の行の区切り \\\\ が必要です");
    }
  }
  expect(state, "end-cases", "\\end{cases}");
  return { kind: "system", equations };
}

/**
 * 式・方程式・連立方程式のいずれかを読む。
 *
 * @param state 構文解析の状態
 * @returns 読んだ文
 */
function parseStatement(state: ParserState): Statement {
  if (peek(state)?.type === "begin-cases") {
    take(state);
    const system = parseSystem(state);
    expectEnd(state);
    return system;
  }
  const left = parseExpr(state);
  if (peek(state)?.type === "eq") {
    take(state);
    const right = parseExpr(state);
    expectEnd(state);
    return { kind: "equation", left, right };
  }
  expectEnd(state);
  return { kind: "expression", expr: left };
}

// --------------------
// 公開関数
// --------------------

/**
 * 解析失敗の例外を結果型へ変換する。それ以外の例外はそのまま投げ直す。
 *
 * @param error catch で受けた値
 * @returns 解析失敗の結果
 */
function failureResult(error: unknown): {
  ok: false;
  reason: ParseFailureReason;
  detail: string;
} {
  if (isParseFailure(error)) {
    return {
      ok: false,
      reason: error.parseFailureReason,
      detail: error.message,
    };
  }
  throw error;
}

/**
 * 中学数学の範囲の LaTeX を数式の木へ解析する。
 *
 * 読めない記号は推測せず、`unsupported-command` または `syntax` で返す。
 *
 * @param latex 解析する LaTeX
 * @returns 解析した文、または失敗の理由
 */
export function parseLatex(latex: string): ParseResult {
  try {
    const tokens = tokenize(normalizeLatex(latex));
    if (tokens.length === 0) {
      return { ok: false, reason: "empty", detail: "式が空です" };
    }
    const state: ParserState = { tokens, pos: 0, depth: 0 };
    return { ok: true, statement: parseStatement(state) };
  } catch (error) {
    return failureResult(error);
  }
}

// --------------------
// 答えの読み取り
// --------------------

/**
 * 定数だけでできた木を有理数へ評価する。
 *
 * 答えの値（`-2`、`\frac{3}{4}` など）を読むための最小の評価で、
 * 変数・平方根・0での除算を含む場合は undefined を返す。
 *
 * @param node 評価する木
 * @returns 有理数。評価できなければ undefined
 */
function constantValue(node: MathNode): Rational | undefined {
  switch (node.kind) {
    case "number":
      return node.value;
    case "paren":
      return constantValue(node.inner);
    case "neg": {
      const value = constantValue(node.operand);
      return value === undefined ? undefined : neg(value);
    }
    case "add": {
      let sum = rational(0);
      for (const term of node.terms) {
        const value = constantValue(term);
        if (value === undefined) {
          return undefined;
        }
        sum = add(sum, value);
      }
      return sum;
    }
    case "mul": {
      let product = rational(1);
      for (const factor of node.factors) {
        const value = constantValue(factor);
        if (value === undefined) {
          return undefined;
        }
        product = mul(product, value);
      }
      return product;
    }
    case "div": {
      const left = constantValue(node.left);
      const right = constantValue(node.right);
      if (left === undefined || right === undefined || isZero(right)) {
        return undefined;
      }
      return div(left, right);
    }
    case "pow": {
      const base = constantValue(node.base);
      return base === undefined ? undefined : pow(base, node.exponent);
    }
    default:
      return undefined;
  }
}

/**
 * 答えの1つの値を読む。定数でなければ失敗にする。
 *
 * @param state 構文解析の状態
 * @returns 値の有理数
 */
function parseAnswerValue(state: ParserState): Rational {
  const value = constantValue(parseExpr(state));
  if (value === undefined) {
    fail("syntax", "答えの値は数でなければなりません");
  }
  return value;
}

/**
 * 代入の並びに、すでに同じ変数があるか判定する。
 *
 * @param assignments これまでに読んだ代入の並び
 * @param variable 調べる変数名
 * @returns 同じ変数があればtrue
 */
function hasVariable(
  assignments: Array<{ variable: string; values: Rational[] }>,
  variable: string,
): boolean {
  for (const entry of assignments) {
    if (entry.variable === variable) {
      return true;
    }
  }
  return false;
}

/**
 * `x = 値, 値, y = 値` の形の代入の並びを読む。
 *
 * @param state 構文解析の状態
 * @returns 変数ごとの値の並び
 */
function parseAssignments(
  state: ParserState,
): Array<{ variable: string; values: Rational[] }> {
  const assignments: Array<{ variable: string; values: Rational[] }> = [];
  for (;;) {
    const variable = expect(state, "letter", "変数").text;
    if (hasVariable(assignments, variable)) {
      fail("syntax", `同じ変数が複数回現れています: ${variable}`);
    }
    expect(state, "eq", "=");
    const values = [parseAnswerValue(state)];
    let startsNextVariable = false;
    while (!startsNextVariable && peek(state)?.type === "comma") {
      take(state);
      const isNextAssignment =
        peek(state)?.type === "letter" &&
        state.tokens[state.pos + 1]?.type === "eq";
      if (isNextAssignment) {
        startsNextVariable = true;
      } else {
        values.push(parseAnswerValue(state));
      }
    }
    assignments.push({ variable, values });
    if (!startsNextVariable) {
      break;
    }
  }
  expectEnd(state);
  return assignments;
}

/**
 * 答えの LaTeX を、代入の並び（`x = -2,\ 3`）または式として読む。
 *
 * `=` を含む場合は代入の並びとして厳密に読み、含まない場合は式として読む。
 *
 * @param latex 答えの LaTeX
 * @returns 代入の並び、式、または失敗の説明
 */
export function parseAnswerLatex(latex: string): AnswerParseResult {
  try {
    const tokens = tokenize(normalizeLatex(latex));
    if (tokens.length === 0) {
      return { ok: false, detail: "答えが空です" };
    }
    const state: ParserState = { tokens, pos: 0, depth: 0 };
    if (hasEqualsToken(tokens)) {
      return { ok: true, assignments: parseAssignments(state) };
    }
    const expression = parseExpr(state);
    expectEnd(state);
    return { ok: true, expression };
  } catch (error) {
    const result = failureResult(error);
    return { ok: false, detail: result.detail };
  }
}

/**
 * トークンの並びに等号があるか判定する。
 *
 * @param tokens 判定するトークンの並び
 * @returns 等号を含むならtrue
 */
function hasEqualsToken(tokens: Token[]): boolean {
  for (const token of tokens) {
    if (token.type === "eq") {
      return true;
    }
  }
  return false;
}
