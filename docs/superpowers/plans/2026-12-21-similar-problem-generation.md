# 類題の自動生成と検算 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 小問の数式から型を自動判定し、数値違いの類題を答え付きで生成して検算し、小問・問題として挿入できるようにする（第1段階）。

**Architecture:** `src/domain/similar-problem/` に、外部ライブラリに頼らない計算部品を置く。中身は、LaTeX部分集合の解析器、有理数、多項式、素朴な評価器、整形、型定義7種、生成ランナーである。挿入は既存の `worksheet.commands.ts` と同じ純関数コマンドとして追加する。UIは `ProblemCard` に「類題を作る」ボタンと専用ダイアログを足す。無料版の制限は `src/application/feature-gate/` が返す。

**Tech Stack:** TypeScript、React 19、Vitest（jsdom）、Playwright、Zod（既存スキーマ）。新しい実行時依存は追加しない。

**Spec:** `docs/superpowers/specs/2026-12-21-similar-problem-generation-design.md`（実装前に必ず全文を読むこと）

## Global Constraints

- 保存形式（`worksheet.schema.ts`）、IndexedDB の version（1）、バックアップJSONは変更しない。
- 外部通信・AI・新しい実行時依存（Compute Engine、Pyodide など）を使わない。
- 計算はすべて有理数（BigInt の分子・分母）で行い、小数（`number` の浮動小数）を計算に使わない。
- 類題の `solution` は常に `null`。答えは spec 6.8 の固定形式（`x = 4`、`x = -2,\ 3`、`x = 1,\ y = -2`）で、二次方程式の解は小さい順に並べる。
- 無料版の制限は最初から効かせる。1回の挿入は3問まで、難易度は基礎のみ。有料版は1回30問まで、基礎・標準・発展を選べる。上限は挿入数で数える。
- 制限箇所の表示文言は「有料版で使えます（準備中）」。
- 有料版の開発用切り替えは `import.meta.env.DEV && import.meta.env.VITE_SUJITA_DEV_LICENSE === "paid"` のときだけ効かせる。本番ビルドでは常に無料版になる。
- `コメントルール.md` に従う。すべての関数に日本語の JSDoc を付け、すべての引数を `@param` で説明する。匿名関数は使わず、名前付き関数にする。セクションコメントは日本語にする。
- パッケージ管理は npm（既存の `package-lock.json` に合わせる）。
- コミットメッセージは日本語。ブランチは `develop/#<issue番号>` を `master` から切る。issue 番号は実行開始時に利用者へ確認する。
- 各タスクの完了条件には、そのタスクのテストに加えて `npm run typecheck`、`npm run lint`、`npm run comment:check` の合格を含む。

## Review Focus

1. **MathLive が出す LaTeX の揺れ。** `x^{2}` と `x^2`、`\left(…\right)`、`\cdot`、`{-3}`、余分な空白、`2\left(x+1\right)` のような暗黙の掛け算は、同じ式として読めること。読めない記号（`\sqrt` 以外のコマンド、`\placeholder` など）は推測せず、未対応として扱うこと。→ Task 2 のテスト `parses MathLive variants to the same tree`、`rejects unsupported commands`。
2. **文と数式が混ざった元の小問。** 「次の方程式を解きなさい。$3x+5=11$」の文は残り、最初の数式だけが差し替わること。元の答えがあっても固定形式の答えで置き換わること。→ Task 11 のテスト `keeps surrounding text and replaces only the first math`。
3. **作れない範囲の指定。** 最小値が最大値より大きい、または0除外で候補が0個になる場合でも、無限ループにならないこと。0問または一部だけ返し、理由を出すこと。→ Task 5 のテスト `stops after the attempt limit and reports shortage`。
4. **負の数の表示。** `-(-3)`、`3 \times (-2)`、先頭の `-x`、`+ -3` が出ないこと。整形の誤りは解析し直しによる検算で必ずはじかれること。→ Task 4 のテスト一式と、Task 5 のテスト `rejects a candidate whose formatted latex does not re-verify`。
5. **元に戻す（Undo）と上限付近。** 挿入は1回の操作として Undo 履歴に1つだけ積まれること。小問が98個あるグループには2問までしか挿入できず、理由が表示されること。→ Task 11 のテスト `limits count to remaining capacity`、Task 12 のテスト `inserting is one undo step`。

---

## File Structure

```
src/domain/similar-problem/
  rational.ts            有理数（BigInt）
  ast.ts                 数式の木の型
  latex-parser.ts        LaTeX部分集合 → 木（未対応は例外ではなく結果型で返す）
  evaluate.ts            木を有理数で評価する素朴な評価器（検算専用。polynomial.ts を使わない）
  polynomial.ts          2変数までの多項式（生成・判定・標準形用）
  latex-format.ts        多項式・方程式 → 日本の中学表記の LaTeX
  rng.ts                 シード付き乱数
  problem-type.ts        型定義のインターフェースと共通型
  quality.ts             不自然な形の除外・難易度判定の共通部品
  generate-variants.ts   生成ランナー（生成→整形→再解析→検算→品質→重複除去）
  detect.ts              型の判定（式の形＋語の表）
  types/integer-arithmetic.ts
  types/linear-expression.ts
  types/linear-equation.ts
  types/simultaneous-equations.ts
  types/expansion.ts
  types/factoring.ts
  types/quadratic-equation.ts
  types/index.ts         7型の登録一覧
  （各ファイルに同名の *.test.ts）
src/application/feature-gate/
  feature-gate.ts(+test)
src/domain/worksheet/
  similar-problem-commands.ts(+test)   挿入コマンド
src/application/similar-problem/
  replace-math.ts(+test)               文書中の最初の数式の差し替え
src/presentation/dialogs/
  SimilarProblemDialog.tsx(+test)
src/presentation/editor/ProblemCard.tsx（変更）
src/manual/content/（章を追加）, src/manual/manual-chapters.ts（変更）
e2e/similar-problem.spec.ts
```

---

### Task 1: 有理数

**Files:**
- Create: `src/domain/similar-problem/rational.ts`
- Test: `src/domain/similar-problem/rational.test.ts`

**Interfaces:**
- Produces: `type Rational = { readonly num: bigint; readonly den: bigint }`（常に既約、`den > 0n`）。関数 `rational(num: bigint | number, den?: bigint | number): Rational`、`add`、`sub`、`mul`、`div(a, b): Rational`（b が0なら `RangeError`）、`neg`、`equals(a, b): boolean`、`compare(a, b): -1 | 0 | 1`、`isInteger(a): boolean`、`isZero(a): boolean`、`pow(a: Rational, n: number): Rational`（n は0以上の整数）、`toKey(a): string`（例 `"-3/4"`、整数は `"5"`）。

- [ ] **Step 1: 失敗するテストを書く**

```ts
test("reduces and normalizes sign", () => {
  expect(rational(6, -8)).toEqual({ num: -3n, den: 4n });
});
test("adds exactly", () => {
  expect(toKey(add(rational(1, 3), rational(1, 6)))).toBe("1/2");
});
test("division by zero throws", () => {
  expect(() => div(rational(1), rational(0))).toThrow(RangeError);
});
test("pow and compare", () => {
  expect(toKey(pow(rational(-2, 3), 3))).toBe("-8/27");
  expect(compare(rational(-1, 2), rational(-1, 3))).toBe(-1);
});
```

- [ ] **Step 2: 実行して失敗を確認** — `npx vitest run src/domain/similar-problem/rational.test.ts`。期待: モジュールが見つからず FAIL。
- [ ] **Step 3: 実装** — BigInt の最大公約数で約分する。`number` 引数は `Number.isSafeInteger` でなければ `RangeError`。
- [ ] **Step 4: 実行して合格を確認** — 同じコマンドで PASS。
- [ ] **Step 5: コミット** — `git commit -m "類題生成用の有理数演算を追加"`

---

### Task 2: 数式の木と LaTeX 解析器

**Files:**
- Create: `src/domain/similar-problem/ast.ts`、`src/domain/similar-problem/latex-parser.ts`
- Test: `src/domain/similar-problem/latex-parser.test.ts`

**Interfaces:**
- Consumes: `Rational`（Task 1）
- Produces:
  ```ts
  type MathNode =
    | { kind: "number"; value: Rational }          // 整数・小数・\frac{数}{数}
    | { kind: "variable"; name: string }           // 1文字（a-z）
    | { kind: "add"; terms: MathNode[] }           // 減算は neg を足す形で表す
    | { kind: "neg"; operand: MathNode }
    | { kind: "mul"; factors: MathNode[]; explicit: boolean } // explicit: \times/\cdot を書いたか
    | { kind: "div"; left: MathNode; right: MathNode; style: "divsign" | "frac" }
    | { kind: "pow"; base: MathNode; exponent: number }
    | { kind: "sqrt"; operand: MathNode }
    | { kind: "paren"; inner: MathNode };          // 表示上の括弧を保持（整形・難易度用）
  type Statement =
    | { kind: "expression"; expr: MathNode }
    | { kind: "equation"; left: MathNode; right: MathNode }
    | { kind: "system"; equations: Array<{ left: MathNode; right: MathNode }> };
  type ParseResult = { ok: true; statement: Statement } | { ok: false; reason: "unsupported-command" | "syntax" | "empty"; detail: string };
  function parseLatex(latex: string): ParseResult;
  ```
  答えの読み取り用に、`parseAnswerLatex(latex: string): { ok: true; assignments: Array<{ variable: string; values: Rational[] }> } | { ok: true; expression: MathNode } | { ok: false; detail: string }` も同じファイルに置く。`x = -2,\ 3` は `[{ variable: "x", values: [-2, 3] }]` に、`x = 1,\ y = -2` は2件になる。

- [ ] **Step 1: 失敗するテストを書く**

```ts
test("parses MathLive variants to the same tree", () => {
  const a = parseLatex("2\\left(x+1\\right)^{2}");
  const b = parseLatex("2(x + 1)^2");
  expect(a).toEqual(b);
});
test("parses equation and system", () => {
  expect(parseLatex("3x+5=11")).toMatchObject({ ok: true, statement: { kind: "equation" } });
  expect(parseLatex("\\begin{cases}x+y=3\\\\x-y=1\\end{cases}"))
    .toMatchObject({ ok: true, statement: { kind: "system" } });
});
test("reads \\times, \\div, \\cdot and implicit multiplication", () => {
  expect(parseLatex("(-3)\\times4-6\\div(-2)").ok).toBe(true);
  expect(parseLatex("3x\\cdot2y").ok).toBe(true);
});
test("rejects unsupported commands", () => {
  expect(parseLatex("\\sin x")).toMatchObject({ ok: false, reason: "unsupported-command" });
  expect(parseLatex("\\placeholder{}")).toMatchObject({ ok: false, reason: "unsupported-command" });
});
test("parses answers", () => {
  expect(parseAnswerLatex("x=-2,\\ 3")).toMatchObject({ ok: true, assignments: [{ variable: "x" }] });
});
```

- [ ] **Step 2: 実行して失敗を確認** — `npx vitest run src/domain/similar-problem/latex-parser.test.ts`。
- [ ] **Step 3: 実装** — 字句解析と再帰下降で作る。`\left`・`\right`・`{}` のグループ・`\,` `\ ` `\;`・空白は読み飛ばす。全角の `＝` `－` `＋` は半角として読む。対応外の `\` コマンドは `unsupported-command` にする。`2x^2` は `mul[2, pow(x,2)]`。
- [ ] **Step 4: 実行して合格を確認**
- [ ] **Step 5: MathLive の実例を追加する** — 開発サーバーで MathLive の数式ダイアログに、spec 5.2 の各例を実際に入力する。出力された LaTeX を `latex-parser.test.ts` の `describe("MathLive の実出力")` に固定し、すべて `ok: true` になることを確かめる。
- [ ] **Step 6: コミット** — `git commit -m "中学数学範囲のLaTeX解析器を追加"`

---

### Task 3: 素朴な評価器と多項式

**Files:**
- Create: `src/domain/similar-problem/evaluate.ts`、`src/domain/similar-problem/polynomial.ts`
- Test: `evaluate.test.ts`、`polynomial.test.ts`

**Interfaces:**
- Consumes: `MathNode`、`Rational`
- Produces:
  - `evaluate(node: MathNode, env: Readonly<Record<string, Rational>>): Rational | null`。0除算、未定義の変数、`sqrt` が有理数にならない場合は `null`。**`polynomial.ts` を import しない**（検算の独立性。spec 6.6）。
  - `type Polynomial`（`Map<string, Rational>` で、キーは `"x^2y^0"` のような正規化した単項式キー）。関数 `toPolynomial(node: MathNode): Polynomial | null`（`sqrt`・変数での割り算は `null`）、`polyAdd`、`polyMul`、`polyEquals`、`degree(p): number`、`variables(p): string[]`、`coefficient(p, monomial: { x?: number; y?: number; [v: string]: number | undefined }): Rational`。

- [ ] **Step 1: 失敗するテストを書く**

```ts
test("evaluates with exact rationals", () => {
  const s = parseLatex("\\frac{1}{3}x+\\frac{1}{6}");
  expect(toKey(evaluate(exprOf(s), { x: rational(1) })!)).toBe("1/2");
});
test("returns null on division by zero", () => {
  expect(evaluate(exprOf(parseLatex("1\\div(x-2)")), { x: rational(2) })).toBeNull();
});
test("expands to polynomial", () => {
  const p = toPolynomial(exprOf(parseLatex("(x+3)(x-5)")))!;
  expect(polyEquals(p, toPolynomial(exprOf(parseLatex("x^2-2x-15")))!)).toBe(true);
  expect(degree(p)).toBe(2);
});
```
（`exprOf` はテスト内の補助関数で、`expression` の `expr` を取り出す。）

- [ ] **Step 2〜4: 失敗確認 → 実装 → 合格確認**（`npx vitest run src/domain/similar-problem/evaluate.test.ts src/domain/similar-problem/polynomial.test.ts`）
- [ ] **Step 5: コミット** — `git commit -m "検算用の評価器と多項式演算を追加"`

---

### Task 4: LaTeX への整形

**Files:**
- Create: `src/domain/similar-problem/latex-format.ts`
- Test: `latex-format.test.ts`

**Interfaces:**
- Consumes: `Polynomial`、`Rational`、`MathNode`
- Produces:
  - `formatPolynomial(p: Polynomial, order?: readonly string[]): string`。次数の降順に並べ、変数は order 順（既定 `["x","y"]`）。
  - `formatRational(r: Rational, opts?: { parenthesizeNegative?: boolean }): string`
  - `formatNode(node: MathNode): string`。正負の数の四則、括弧付きの積など、多項式にしない出題用。
  - `formatEquation(left: string, right: string): string`
  - `formatSystem(equations: string[]): string`。`\begin{cases}…\\…\end{cases}`
  - `formatAnswer(assignments: Array<{ variable: string; values: Rational[] }>): string`。値は小さい順に並べる。

- [ ] **Step 1: 失敗するテストを書く**

```ts
test.each([
  ["x^2-2x-15", "x^2-2x-15"],
  ["-x+3", "-x+3"],
  ["1x+0", "x"],
  ["\\frac{2}{3}x-\\frac{1}{2}", "\\frac{2}{3}x-\\frac{1}{2}"],
])("formats polynomial %s", (input, expected) => {
  expect(formatPolynomial(toPolynomial(exprOf(parseLatex(input)))!)).toBe(expected);
});
test("parenthesizes negative operands", () => {
  expect(formatNode(exprOf(parseLatex("3\\times(-2)")))).toBe("3\\times(-2)");
  expect(formatNode(exprOf(parseLatex("-(-3)")))).toBe("-(-3)");
});
test("never emits + -", () => {
  expect(formatPolynomial(toPolynomial(exprOf(parseLatex("x+(-3)")))!)).toBe("x-3");
});
test("formats answers in fixed style", () => {
  expect(formatAnswer([{ variable: "x", values: [rational(3), rational(-2)] }])).toBe("x=-2,\\ 3");
  expect(formatAnswer([{ variable: "x", values: [rational(1)] }, { variable: "y", values: [rational(-2)] }]))
    .toBe("x=1,\\ y=-2");
});
test("round-trips through the parser", () => {
  const latex = formatPolynomial(toPolynomial(exprOf(parseLatex("(2x-1)^2")))!);
  expect(parseLatex(latex).ok).toBe(true);
});
```

- [ ] **Step 2〜4: 失敗確認 → 実装 → 合格確認**
- [ ] **Step 5: 描画を確認** — `\frac`、`\begin{cases}`、`3\times(-2)`、`x=-2,\ 3` を開発サーバーで小問に入れ、プレビューとPDF出力で崩れないことを目で確かめる。崩れた形は整形の出力を変える（spec 9章）。
- [ ] **Step 6: コミット** — `git commit -m "日本の中学表記に合わせたLaTeX整形を追加"`

---

### Task 5: 型定義の枠組みと生成ランナー

**Files:**
- Create: `rng.ts`、`problem-type.ts`、`quality.ts`、`generate-variants.ts`（すべて `src/domain/similar-problem/`）
- Test: `rng.test.ts`、`generate-variants.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // rng.ts
  type Rng = { nextInt(min: number, max: number): number };   // 両端を含む
  function createRng(seed: number): Rng;                       // mulberry32 など。同じシードで同じ列

  // problem-type.ts
  type ProblemTypeId = "integerArithmetic" | "linearExpression" | "linearEquation"
    | "simultaneousEquations" | "expansion" | "factoring" | "quadraticEquation";
  type Difficulty = "basic" | "standard" | "advanced";
  type ParameterRange = { key: string; label: string; min: number; max: number; excludeZero: boolean };
  type AnswerCondition = "integer" | "positive" | "allowFraction";
  type SimilarTemplate = {
    typeId: ProblemTypeId;
    shape: Readonly<Record<string, string | number | boolean>>;  // 型ごとの「元の問題の形」
    parameters: ParameterRange[];
    conditions: AnswerCondition[];
  };
  type Candidate = { problemLatex: string; answerLatex: string; difficulty: Difficulty; key: string };
  type ProblemTypeDefinition = {
    id: ProblemTypeId;
    label: string;                         // 例「一次方程式」
    keywords: readonly string[];           // 例 ["解きなさい", "方程式"]
    detect(statement: Statement): SimilarTemplate | null;
    generate(template: SimilarTemplate, rng: Rng): { problemLatex: string; answerLatex: string; internalAnswer: unknown } | null;
    verify(problemLatex: string, answerLatex: string, internalAnswer: unknown): boolean;  // parser + evaluate のみ使用
    difficultyOf(problemLatex: string): Difficulty;
    canonicalKey(problemLatex: string): string;
  };

  // quality.ts
  function hasUnnaturalLatex(latex: string): boolean;   // "1x", "0x", "+-", "--", "+ -" を検出

  // generate-variants.ts
  type GenerateRequest = {
    definition: ProblemTypeDefinition; template: SimilarTemplate; difficulty: Difficulty;
    count: number; seed: number;
    excludeKeys: ReadonlySet<string>;      // 元の問題・除外済み・採用済みの key
  };
  type GenerateResult = { candidates: Candidate[]; shortage: number; rejectedByVerify: number };
  const MAX_ATTEMPTS_PER_CANDIDATE = 200;
  function generateVariants(request: GenerateRequest): GenerateResult;
  ```
  ランナーの手順（1候補ごと）: `generate` → `hasUnnaturalLatex` → `verify` → 難易度の一致 → key の重複確認。どれかで落ちたら引き直す。`MAX_ATTEMPTS_PER_CANDIDATE × count` 回で打ち切る。

- [ ] **Step 1: 失敗するテストを書く**（テスト内に偽の型定義 `fakeDefinition` を作る）

```ts
test("same seed gives same candidates", () => {
  expect(generateVariants(req({ seed: 1 }))).toEqual(generateVariants(req({ seed: 1 })));
});
test("stops after the attempt limit and reports shortage", () => {
  const r = generateVariants(req({ count: 5, template: impossibleTemplate }));   // min > max
  expect(r.candidates).toHaveLength(0);
  expect(r.shortage).toBe(5);
});
test("rejects a candidate whose formatted latex does not re-verify", () => {
  const r = generateVariants(req({ definition: alwaysWrongAnswerDefinition, count: 3 }));
  expect(r.candidates).toHaveLength(0);
  expect(r.rejectedByVerify).toBeGreaterThan(0);
});
test("excludes keys and duplicates", () => {
  const r = generateVariants(req({ count: 10 }));
  expect(new Set(r.candidates.map(keyOf)).size).toBe(r.candidates.length);
});
test("hasUnnaturalLatex", () => {
  expect(hasUnnaturalLatex("1x+3=5")).toBe(true);
  expect(hasUnnaturalLatex("x+-3")).toBe(true);
  expect(hasUnnaturalLatex("10x+3=5")).toBe(false);
});
```

- [ ] **Step 2〜4: 失敗確認 → 実装 → 合格確認**
- [ ] **Step 5: コミット** — `git commit -m "類題の生成ランナーと型定義の枠組みを追加"`

---

### Task 6: 型「正負の数の四則」「一次式の計算」

**Files:**
- Create: `types/integer-arithmetic.ts`、`types/linear-expression.ts`（+ test）

**Interfaces:**
- Consumes: Task 1〜5 のすべて
- Produces: `integerArithmetic: ProblemTypeDefinition`、`linearExpression: ProblemTypeDefinition`

各型の決めごと:
- **integerArithmetic**:
  - 判定: 変数のない `expression`。
  - shape: 演算子の並び（例 `"mul,sub,div"`）、括弧付きの負の数の位置、割り算があるか。
  - 生成: 演算子の並びは元のまま保ち、数を範囲内で選ぶ。割り算は割り切れる組だけにする（基礎・標準。発展だけ分数の答えを許す）。
  - verify: `evaluate(parse(problem))` が `parseAnswer(answer).expression` の値と一致すること。
  - 難易度: 基礎は項3つ以下・絶対値10以下。標準は項4つ、または絶対値20以下。発展は分数を含む。
- **linearExpression**:
  - 判定: 変数1種類で、`toPolynomial` が1次になる `expression`。
  - shape: 括弧の数・係数の符号。
  - 生成: 括弧付きの形（`a(bx+c)-d(ex+f)`）を保つ。
  - verify: 答えと問題を5点で `evaluate` して一致すること（次数1なので2点で足りるが、余裕をもって5点にする）。

- [ ] **Step 1: 失敗するテストを書く**

```ts
test.each(["basic", "standard", "advanced"] as const)("integerArithmetic: 1000 seeds all verify (%s)", (difficulty) => {
  const template = integerArithmetic.detect(stmt("(-3)\\times4-6\\div(-2)"))!;
  for (let seed = 0; seed < 1000; seed += 1) {
    const r = generateVariants({ definition: integerArithmetic, template, difficulty, count: 1, seed, excludeKeys: new Set() });
    expect(r.candidates).toHaveLength(1);   // どのシードでも1問は作れる
    const [c] = r.candidates;
    expect(integerArithmetic.verify(c.problemLatex, c.answerLatex, undefined)).toBe(true);
    expect(hasUnnaturalLatex(c.problemLatex)).toBe(false);
  }
});
test("integerArithmetic keeps the operator shape", () => {
  const template = integerArithmetic.detect(stmt("(-3)\\times4-6\\div(-2)"))!;
  const [c] = generateVariants({ /* 同上 */ count: 1, difficulty: "basic", seed: 1 }).candidates;
  expect(c.problemLatex).toMatch(/\\times.*-.*\\div/);
});
test("verify rejects a wrong answer", () => {
  expect(integerArithmetic.verify("2\\times(-3)", "6", undefined)).toBe(false);
  expect(linearExpression.verify("3(2x-1)-2(x+4)", "4x-10", undefined)).toBe(false);
  expect(linearExpression.verify("3(2x-1)-2(x+4)", "4x-11", undefined)).toBe(true);
});
```
（`stmt` は `parseLatex` の `statement` を取り出すテスト補助関数。Task 7・8 の「1000 seeds」も同じ形で、シード0〜999でそれぞれ1問ずつ作る。）

- [ ] **Step 2〜4: 失敗確認 → 実装 → 合格確認**
- [ ] **Step 5: コミット** — `git commit -m "正負の数と一次式の類題生成を追加"`

---

### Task 7: 型「一次方程式」「連立方程式」

**Files:**
- Create: `types/linear-equation.ts`、`types/simultaneous-equations.ts`（+ test）

**Interfaces:**
- Produces: `linearEquation`、`simultaneousEquations`（`ProblemTypeDefinition`）

決めごと:
- **linearEquation**:
  - 判定: `equation` で変数1種類、整理後1次。
  - shape: `variableOnBothSides`、`hasParentheses`、`hasFraction`。
  - 生成: 解 x₀ を先に選び、係数を選んで右辺を計算する（spec 6.5）。条件 `integer`（既定）では x₀ を整数にする。`allowFraction` は発展だけで使う。
  - verify: 答えを `parseAnswerLatex` で読み、両辺を `evaluate` して一致し、さらに `internalAnswer` とも一致すること。
- **simultaneousEquations**:
  - 判定: `system` で2式、変数2種類、各式1次。
  - 生成: (x₀, y₀) を先に選ぶ。係数の行列式が0の組は捨てる。
  - verify: 両式に代入して成り立つこと。行列式が0でないことも確かめる（解が1組だけ）。

- [ ] **Step 1: 失敗するテストを書く**

```ts
test.each(["basic", "standard", "advanced"] as const)("linearEquation: 1000 seeds all verify (%s)", /* Task 6 と同じ形 */);
test("keeps variable on both sides", () => {
  const t = linearEquation.detect(stmt("2x-3=5x+6"))!;
  expect(t.shape.variableOnBothSides).toBe(true);
  const [c] = run(linearEquation, t, 1);
  const s = parseLatex(c.problemLatex);
  // 両辺に x が残っていること
  expect(sidesContain(s, "x")).toEqual([true, true]);
});
test("simultaneous: verify rejects singular systems and wrong answers", () => {
  expect(simultaneousEquations.verify("\\begin{cases}x+y=3\\\\2x+2y=6\\end{cases}", "x=1,\\ y=2", undefined)).toBe(false);
  expect(simultaneousEquations.verify("\\begin{cases}x+y=3\\\\x-y=1\\end{cases}", "x=2,\\ y=1", undefined)).toBe(true);
});
test("integer condition yields integer answers", () => {
  for (const c of run(linearEquation, linearEquation.detect(stmt("3x+5=11"))!, 200))
    expect(c.answerLatex).toMatch(/^x=-?\d+$/);
});
```

- [ ] **Step 2〜4: 失敗確認 → 実装 → 合格確認**
- [ ] **Step 5: コミット** — `git commit -m "一次方程式と連立方程式の類題生成を追加"`

---

### Task 8: 型「展開」「因数分解」「二次方程式」

**Files:**
- Create: `types/expansion.ts`、`types/factoring.ts`、`types/quadratic-equation.ts`（+ test）、`types/index.ts`

**Interfaces:**
- Produces: `expansion`、`factoring`、`quadraticEquation`。`types/index.ts` に `PROBLEM_TYPES: readonly ProblemTypeDefinition[]` を置く（7型、spec 5.2 の表の順）。

決めごと:
- **expansion**:
  - 判定: `expression` で、括弧の積またはべき乗を含み、展開すると2次になるもの。
  - shape: 公式の種類（`sum-product`／`square`／`difference-of-squares`／`general`）。
  - verify: 答えと問題を7点で `evaluate` して一致すること。さらに、答えに括弧が残っていないこと。
- **factoring**:
  - 判定: 括弧のない2次の `expression`。
  - shape: `common-factor`／`sum-product`／`square`／`difference-of-squares`。
  - 生成: 因数を先に選んで展開する（spec 6.5）。
  - verify: 7点で一致すること。さらに「それ以上因数分解できない」こと、つまり各1次因数の係数の最大公約数が1で、共通因数が外に出ていることを確かめる。
- **quadraticEquation**:
  - 判定: 整理後2次の `equation`。
  - 生成: 2解（重解を含む）を先に選ぶ。第1段階では整数解のみにする。
  - verify: 各解を代入して0になること。さらに、解の個数（重解なら1個）が internalAnswer と一致すること。答えは小さい順。

- [ ] **Step 1: 失敗するテストを書く**

```ts
test.each(PROBLEM_TYPES.filter(isQuadraticFamily))("%s: 1000 seeds all verify", /* Task 6 と同じ形 */);
test("factoring rejects incomplete factorization", () => {
  expect(factoring.verify("2x^2-8", "2(x^2-4)", undefined)).toBe(false);
  expect(factoring.verify("2x^2-8", "2(x+2)(x-2)", undefined)).toBe(true);
});
test("expansion answer has no parentheses", () => {
  expect(expansion.verify("(x+3)(x-5)", "(x-5)(x+3)", undefined)).toBe(false);
});
test("quadratic answers are ascending and double roots appear once", () => {
  expect(quadraticEquation.verify("x^2-x-6=0", "x=-2,\\ 3", undefined)).toBe(true);
  expect(quadraticEquation.verify("x^2-x-6=0", "x=3,\\ -2", undefined)).toBe(false);
  expect(quadraticEquation.verify("x^2-6x+9=0", "x=3", undefined)).toBe(true);
});
test("PROBLEM_TYPES has 7 types in spec order", () => {
  expect(PROBLEM_TYPES.map(byId)).toEqual(["integerArithmetic", "linearExpression", "linearEquation",
    "simultaneousEquations", "expansion", "factoring", "quadraticEquation"]);
});
```

- [ ] **Step 2〜4: 失敗確認 → 実装 → 合格確認**
- [ ] **Step 5: コミット** — `git commit -m "展開・因数分解・二次方程式の類題生成を追加"`

---

### Task 9: 型の判定

**Files:**
- Create: `src/domain/similar-problem/detect.ts`（+ test）

**Interfaces:**
- Consumes: `PROBLEM_TYPES`、`parseLatex`
- Produces:
  ```ts
  type DetectResult =
    | { status: "detected"; options: Array<{ definition: ProblemTypeDefinition; template: SimilarTemplate }> } // 1件なら確定、2件以上なら先生が選ぶ
    | { status: "unsupported"; reason: "parse" | "no-matching-type"; detail: string };
  function detectProblemType(latex: string, surroundingText: string): DetectResult;
  ```
  手順: 解析 → 全型の `detect` を試す → 複数あれば `surroundingText` に含まれる `keywords` で絞る → まだ複数なら全部を `options` で返す。語の表は各型の `keywords` だけを使う（spec 6.11）。

- [ ] **Step 1: 失敗するテストを書く**

```ts
test("keyword resolves expansion vs plain expression", () => {
  const r = detectProblemType("(x+3)(x-5)", "次の式を展開しなさい。");
  expect(r).toMatchObject({ status: "detected", options: [{ definition: { id: "expansion" } }] });
});
test("keyword resolves factoring", () => {
  expect(detectProblemType("x^2-9", "因数分解しなさい")).toMatchObject({ options: [{ definition: { id: "factoring" } }] });
});
test("ambiguous without keywords returns multiple options", () => {
  const r = detectProblemType("x^2-9", "");
  expect(r.status === "detected" && r.options.length).toBeGreaterThan(1);
});
test("unsupported", () => {
  expect(detectProblemType("\\sin x", "")).toMatchObject({ status: "unsupported", reason: "parse" });
  expect(detectProblemType("x^3+1=0", "")).toMatchObject({ status: "unsupported", reason: "no-matching-type" });
});
```

- [ ] **Step 2〜4: 失敗確認 → 実装 → 合格確認**
- [ ] **Step 5: コミット** — `git commit -m "類題の型判定を追加"`

---

### Task 10: 機能ゲート

**Files:**
- Create: `src/application/feature-gate/feature-gate.ts`（+ test）

**Interfaces:**
- Produces:
  ```ts
  type LicenseState = "free" | "paid";
  type GatedFeature = "similarProblem.difficulty.standard" | "similarProblem.difficulty.advanced" | "similarProblem.abVersion";
  const FREE_SIMILAR_PROBLEM_LIMIT = 3;
  const PAID_SIMILAR_PROBLEM_LIMIT = 30;
  const PAID_FEATURE_NOTICE = "有料版で使えます（準備中）";
  function canUse(feature: GatedFeature, license: LicenseState): boolean;   // free では全部 false
  function similarProblemLimit(license: LicenseState): number;
  function currentLicenseState(env?: { DEV: boolean; VITE_SUJITA_DEV_LICENSE?: string }): LicenseState; // 既定は import.meta.env
  ```

- [ ] **Step 1: 失敗するテストを書く**

```ts
test("free limits", () => {
  expect(similarProblemLimit("free")).toBe(3);
  expect(canUse("similarProblem.difficulty.standard", "free")).toBe(false);
  expect(canUse("similarProblem.abVersion", "paid")).toBe(true);
  expect(similarProblemLimit("paid")).toBe(30);
});
test("dev switch only works in dev", () => {
  expect(currentLicenseState({ DEV: true, VITE_SUJITA_DEV_LICENSE: "paid" })).toBe("paid");
  expect(currentLicenseState({ DEV: false, VITE_SUJITA_DEV_LICENSE: "paid" })).toBe("free");
  expect(currentLicenseState({ DEV: true })).toBe("free");
});
```

- [ ] **Step 2〜4: 失敗確認 → 実装 → 合格確認**
- [ ] **Step 5: コミット** — `git commit -m "有料化に備えた機能ゲートを追加"`

---

### Task 11: 数式の差し替えと挿入コマンド

**Files:**
- Create: `src/application/similar-problem/replace-math.ts`（+ test）、`src/domain/worksheet/similar-problem-commands.ts`（+ test）

**Interfaces:**
- Consumes: `Candidate`（Task 5）、既存の `WorksheetCommandResult`・`createId`・`createSubQuestion`・`cloneWorksheetWithNewIds` の作り方（`worksheet.commands.ts`）
- Produces:
  ```ts
  // replace-math.ts
  function findFirstMath(document: BasicRichTextDocument): { latex: string; surroundingText: string } | null;
  function replaceFirstMath(document: BasicRichTextDocument, latex: string): BasicRichTextDocument; // ノード種別・textSize・answerColor は保持
  function answerDocumentFor(answerLatex: string): BasicRichTextDocument;  // 1段落・行内数式1つ

  // similar-problem-commands.ts
  function remainingSubQuestionCapacity(source: Worksheet, problemId: string, groupId: string): number;
  function remainingProblemCapacity(source: Worksheet): number;
  function insertSimilarSubQuestions(source: Worksheet, problemId: string, groupId: string,
    originSubQuestionId: string, candidates: readonly Candidate[]): WorksheetCommandResult;
  function insertSimilarProblems(source: Worksheet, originProblemId: string,
    contentId: string, candidates: readonly Candidate[]): WorksheetCommandResult;
  ```
  - `insertSimilarSubQuestions`: グループの末尾に追加する。各小問は元の小問の複製（新しい id）で、`content` は `replaceFirstMath`、`answerContent` は `answerDocumentFor`、`solution` は `null`。`width` と `answerArea` は元のまま引き継ぐ。
  - `insertSimilarProblems`: 元の問題の直後に、類題の数だけ問題を追加する。各問題は元の問題の複製で、`contentId` の本文の最初の数式だけを差し替え、`solution` は `null`。
  - 枠を超える個数が渡されたら、何も変えずに `STRUCTURE_LIMIT_EXCEEDED` を返す（UI 側が事前に個数を制限する）。

- [ ] **Step 1: 失敗するテストを書く**

```ts
test("keeps surrounding text and replaces only the first math", () => {
  const doc = docWith("次の方程式を解きなさい。", math("3x+5=11"), math("y"));
  const out = replaceFirstMath(doc, "4x-7=9");
  expect(textOf(out)).toContain("次の方程式を解きなさい。");
  expect(mathLatexes(out)).toEqual(["4x-7=9", "y"]);
});
test("inserted sub-questions have fixed answers and null solution", () => {
  const r = insertSimilarSubQuestions(ws, pid, gid, sid, [cand("4x-7=9", "x=4")]);
  const added = lastItem(r);
  expect(mathLatexes(added.answerContent)).toEqual(["x=4"]);
  expect(added.solution).toBeNull();
  expect(added.width).toBe(origin.width);
  expect(WorksheetSchema.safeParse(r.worksheet).success).toBe(true);   // 既存スキーマのまま保存できる
});
test("limits count to remaining capacity", () => {
  const full = withSubQuestions(98);
  expect(remainingSubQuestionCapacity(full, pid, gid)).toBe(2);
  expect(insertSimilarSubQuestions(full, pid, gid, sid, threeCandidates)).toMatchObject({ ok: false, code: "STRUCTURE_LIMIT_EXCEEDED" });
});
test("insertSimilarProblems adds problems right after the origin", () => { /* 順序と solution=null を確認 */ });
```

- [ ] **Step 2〜4: 失敗確認 → 実装 → 合格確認**（`npx vitest run src/application/similar-problem src/domain/worksheet/similar-problem-commands.test.ts`）
- [ ] **Step 5: コミット** — `git commit -m "類題を小問・問題として挿入するコマンドを追加"`

---

### Task 12: 類題ダイアログと編集画面への配線

**Files:**
- Create: `src/presentation/dialogs/SimilarProblemDialog.tsx`（+ `.test.tsx`）
- Modify: `src/presentation/editor/ProblemCard.tsx`（小問の操作ボタン列「小問設定」の隣に「類題を作る」。小問のない問題では、数式を含む本文ブロックの操作列に置く）、`src/presentation/editor/ProblemCard.test.tsx`

**Interfaces:**
- Consumes: `detectProblemType`、`generateVariants`、`canUse`・`similarProblemLimit`・`currentLicenseState`・`PAID_FEATURE_NOTICE`、`insertSimilarSubQuestions`・`insertSimilarProblems`・残り枠の関数、`findFirstMath`、既存の `Modal`
- Produces:
  ```ts
  type SimilarProblemOrigin =
    | { kind: "subQuestion"; problemId: string; groupId: string; subQuestionId: string }
    | { kind: "problemContent"; problemId: string; contentId: string };
  function SimilarProblemDialog(props: {
    origin: SimilarProblemOrigin;
    getWorksheet: () => Worksheet;
    onInsert: (label: string, result: WorksheetCommandResult) => void;  // ProblemCard の commit に渡す
    onClose: () => void;
    license?: LicenseState;   // テスト用。既定は currentLicenseState()
  }): JSX.Element;
  ```

画面の決めごと（spec 5.1 と 6.10〜6.12）:
- 判定結果の表示は「〇〇として認識しました」。複数候補なら型の選択欄を出す。未対応なら「この形はまだ類題を作れません」と理由を出し、生成ボタンは無効にする。
- 範囲は `template.parameters` を数値入力で表示する。条件は `conditions` をチェックボックスで表示する。
- 個数: 既定は6と上限の小さいほう。上限は `min(similarProblemLimit, 残り枠)`。超える選択肢は出さない。上限の理由（無料版か、構造の上限か）を表示する。無料版の上限に当たっている場合は `PAID_FEATURE_NOTICE` を添える。
- 難易度: 標準・発展は `canUse` が false なら無効にし、`PAID_FEATURE_NOTICE` を表示する。
- 候補一覧: 問題と答えを `MathFormula` で表示し、「除外」「作り直す」を付ける。不足時は「n問しか作れませんでした」と「追加で生成」を出す。
- シード: ダイアログを開いた時刻から作り、作り直しのたびに進める。
- 出力先: 起点が小問なら「この小問の後ろ（既定）」と「新しい問題」。起点が本文なら「新しい問題」だけ。A/B版は表示するが常に無効にし、`PAID_FEATURE_NOTICE` を添える（実装は第2段階）。
- 「挿入」は `onInsert("類題を挿入", result)` を1回だけ呼ぶ。

- [ ] **Step 1: 失敗するテストを書く**（Testing Library）

```tsx
test("shows detected type and generates answered candidates", async () => {
  renderDialog({ latex: "3x+5=11", text: "次の方程式を解きなさい。" });
  expect(screen.getByText(/一次方程式として認識しました/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "生成" }));
  expect(screen.getAllByTestId("similar-candidate")).toHaveLength(3);   // 無料版の上限
});
test("free license disables standard/advanced with notice", () => {
  renderDialog({ license: "free" });
  expect(screen.getByLabelText("標準")).toBeDisabled();
  expect(screen.getAllByText("有料版で使えます（準備中）").length).toBeGreaterThan(0);
});
test("paid license allows up to 30", () => { /* 個数の上限が30 */ });
test("unsupported expression disables generate", () => {
  renderDialog({ latex: "x^3+1=0" });
  expect(screen.getByText(/この形はまだ類題を作れません/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "生成" })).toBeDisabled();
});
test("inserting is one undo step", async () => {
  // ProblemCard.test.tsx 側: 類題を挿入 → Undo 1回で挿入前の worksheet に戻る
});
```

- [ ] **Step 2〜4: 失敗確認 → 実装 → 合格確認**（`npx vitest run src/presentation/dialogs/SimilarProblemDialog.test.tsx src/presentation/editor/ProblemCard.test.tsx`）
- [ ] **Step 5: コミット** — `git commit -m "類題ダイアログを追加し編集画面から開けるようにする"`

---

### Task 13: マニュアル・E2E・全体確認

**Files:**
- Create: `src/manual/content/` に「類題を作る」章（既存の章ファイルの形式に合わせる）、`e2e/similar-problem.spec.ts`
- Modify: `src/manual/manual-chapters.ts`（章の登録）。`ProblemCard` の「類題を作る」付近に、既存の `ManualContextLink` で章へのリンクを置く。

章に書くこと: 対応する7つの型と例、判定できないときの対処、範囲と条件の調整、無料版の上限（1回3問・基礎のみ）と「有料版は準備中」、類題には教師用解説が入らないこと。

- [ ] **Step 1: E2E を書く** — 新しいプリントを作り、小問に「次の方程式を解きなさい。」と `3x+5=11` を入れる。「類題を作る」→「生成」→「挿入」と進め、小問が3つ増えることを確かめる。「解答付き」プレビューに `x=` が表示されることと、PDF出力が成功することも確かめる。
- [ ] **Step 2: 実行** — `npx playwright test e2e/similar-problem.spec.ts`。期待: PASS。
- [ ] **Step 3: マニュアルの検査** — `npm run manual:check`。期待: PASS。
- [ ] **Step 4: 全体確認** — `npm run verify` と `npm run test:e2e`。期待: どちらも合格。
- [ ] **Step 5: コミット** — `git commit -m "類題生成のマニュアルとE2Eを追加"`
