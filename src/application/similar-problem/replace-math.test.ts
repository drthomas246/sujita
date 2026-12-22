import { describe, expect, it } from "vitest";
import type { BasicRichTextDocument } from "../../domain/worksheet/worksheet";
import { BasicRichTextDocumentSchema } from "../../domain/worksheet/worksheet.schema";
import { answerDocumentFor, findFirstMath, replaceFirstMath } from "./replace-math";

// --------------------
// テスト用の部品
// --------------------

/**
 * 行内数式ノードを作る。
 *
 * @param latex 数式のLaTeX
 * @param textSize 文字サイズ
 * @param answerColor 解答色にするか
 * @returns 行内数式ノード
 */
function math(latex: string, textSize: "small" | "normal" | "large" | "xLarge" = "normal", answerColor = false) {
    return { type: "inlineMath" as const, attrs: { latex, textSize, answerColor } };
}

/**
 * 文字と数式を1段落に並べた文書を作る。
 *
 * @param text 先頭の文
 * @param nodes 文の後ろへ並べる数式ノード
 * @returns 文書
 */
function docWith(text: string, ...nodes: ReturnType<typeof math>[]): BasicRichTextDocument {
    const content: BasicRichTextDocument["content"] = [
        {
            type: "paragraph",
            attrs: { textAlign: "left" },
            content: [...(text ? [{ type: "text" as const, text }] : []), ...nodes],
        },
    ];
    return { type: "doc", content };
}

/**
 * 文書中の数式のLaTeXを文書順に集める。
 *
 * @param document 調べる文書
 * @returns LaTeXの配列
 */
function mathLatexes(document: BasicRichTextDocument): string[] {
    const found: string[] = [];
    collectMath(document, found);
    return found;
}

/**
 * 値を再帰的にたどり、数式のLaTeXを集める。
 *
 * @param value たどる値
 * @param found 見つけたLaTeXの入れ先
 */
function collectMath(value: unknown, found: string[]): void {
    if (Array.isArray(value)) {
        for (const item of value) collectMath(item, found);
        return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as { type?: string; attrs?: { latex?: string }; content?: unknown };
    if ((node.type === "inlineMath" || node.type === "blockMath") && node.attrs?.latex) {
        found.push(node.attrs.latex);
        return;
    }
    collectMath(node.content, found);
}

// --------------------
// テスト本体
// --------------------

/**
 * 文は残り、最初の数式だけが差し替わることを確認する。
 */
function checkKeepsSurroundingText() {
    const doc = docWith("次の方程式を解きなさい。", math("3x+5=11"), math("y"));
    const out = replaceFirstMath(doc, "4x-7=9");
    expect(JSON.stringify(out)).toContain("次の方程式を解きなさい。");
    expect(mathLatexes(out)).toEqual(["4x-7=9", "y"]);
}

/**
 * 種別・文字サイズ・answerColor が保たれ、元の文書は変わらないことを確認する。
 */
function checkKeepsNodeAttrs() {
    const doc: BasicRichTextDocument = {
        type: "doc",
        content: [{ type: "blockMath", attrs: { latex: "a", textSize: "large", answerColor: false } }],
    };
    const out = replaceFirstMath(doc, "b");
    expect(out.content[0]).toEqual({ type: "blockMath", attrs: { latex: "b", textSize: "large", answerColor: false } });
    expect(mathLatexes(doc)).toEqual(["a"]);
}

/**
 * 解答色の数式・文字は問題の数式として扱わず、差し替えにも周りの文字にも使わないことを確認する。
 */
function checkSkipsAnswerColored() {
    const doc: BasicRichTextDocument = {
        type: "doc",
        content: [
            {
                type: "paragraph",
                attrs: { textAlign: "left" },
                content: [
                    math("x=2", "normal", true),
                    { type: "text", text: "次の方程式を解きなさい。" },
                    { type: "text", text: "答え", marks: [{ type: "answerColor" }] },
                    math("3x+5=11"),
                ],
            },
        ],
    };
    expect(findFirstMath(doc)).toEqual({ latex: "3x+5=11", surroundingText: "次の方程式を解きなさい。" });
    expect(mathLatexes(replaceFirstMath(doc, "4x-7=9"))).toEqual(["x=2", "4x-7=9"]);
    const answerOnly = docWith("答えだけ", math("x=2", "normal", true));
    expect(findFirstMath(answerOnly)).toBeNull();
}

/**
 * 数式がなければ文書をそのまま返し、findFirstMath は null を返すことを確認する。
 */
function checkNoMath() {
    const doc = docWith("文だけ");
    expect(replaceFirstMath(doc, "x")).toEqual(doc);
    expect(findFirstMath(doc)).toBeNull();
}

/**
 * findFirstMath が最初の数式と文書全体の文字を返すことを確認する。
 */
function checkFindFirstMath() {
    const doc = docWith("次を解きなさい。", math("x+1=2"), math("y"));
    expect(findFirstMath(doc)).toEqual({ latex: "x+1=2", surroundingText: "次を解きなさい。" });
}

/**
 * 答えの文書が1段落・行内数式1つで、スキーマに合うことを確認する。
 */
function checkAnswerDocument() {
    const doc = answerDocumentFor("x=4");
    expect(BasicRichTextDocumentSchema.safeParse(doc).success).toBe(true);
    expect(doc.content).toHaveLength(1);
    expect(doc.content[0]?.type).toBe("paragraph");
    expect(mathLatexes(doc)).toEqual(["x=4"]);
}

/**
 * このファイルのテストを登録する。
 */
function defineSuite() {
    it("keeps surrounding text and replaces only the first math", checkKeepsSurroundingText);
    it("keeps node type and attrs and does not mutate the input", checkKeepsNodeAttrs);
    it("returns the document unchanged when there is no math", checkNoMath);
    it("skips answer-colored math and text", checkSkipsAnswerColored);
    it("findFirstMath returns the first latex and the plain text", checkFindFirstMath);
    it("answerDocumentFor builds one paragraph with one inline math", checkAnswerDocument);
}

describe("replace-math", defineSuite);
