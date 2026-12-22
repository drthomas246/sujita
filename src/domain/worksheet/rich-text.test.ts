import { describe, expect, it } from "vitest";
import { removeAnswerColoredContent } from "./rich-text";
import type { BasicRichTextDocument } from "./worksheet";
import { BasicRichTextDocumentSchema } from "./worksheet.schema";

// --------------------
// テスト本体
// --------------------

/**
 * 解答色の文字・数式・表の中身が取り除かれ、問題色の内容と元の文書は残ることを確認する。
 */
function checkRemovesAnswerColored() {
    const doc: BasicRichTextDocument = {
        type: "doc",
        content: [
            {
                type: "paragraph",
                attrs: { textAlign: "left" },
                content: [
                    { type: "text", text: "次の方程式を解きなさい。" },
                    { type: "inlineMath", attrs: { latex: "3x+5=11", textSize: "normal" } },
                    { type: "text", text: "答え", marks: [{ type: "bold" }, { type: "answerColor" }] },
                    { type: "inlineMath", attrs: { latex: "x=2", textSize: "normal", answerColor: true } },
                ],
            },
            {
                type: "paragraph",
                attrs: { textAlign: "left" },
                content: [{ type: "text", text: "解答の行", marks: [{ type: "answerColor" }] }],
            },
            { type: "paragraph", attrs: { textAlign: "left" }, content: [] },
            { type: "blockMath", attrs: { latex: "y=1", textSize: "normal", answerColor: true } },
        ],
    };
    const before = JSON.stringify(doc);
    const out = removeAnswerColoredContent(doc);
    expect(JSON.stringify(doc)).toBe(before);
    expect(out).toEqual({
        type: "doc",
        content: [
            {
                type: "paragraph",
                attrs: { textAlign: "left" },
                content: [
                    { type: "text", text: "次の方程式を解きなさい。" },
                    { type: "inlineMath", attrs: { latex: "3x+5=11", textSize: "normal" } },
                ],
            },
            { type: "paragraph", attrs: { textAlign: "left" }, content: [] },
        ],
    });
    expect(BasicRichTextDocumentSchema.safeParse(out).success).toBe(true);
}

/**
 * 解答色だけの文書は、空の段落1つの文書になることを確認する。
 */
function checkAnswerOnlyBecomesEmptyParagraph() {
    const doc: BasicRichTextDocument = {
        type: "doc",
        content: [{ type: "paragraph", attrs: { textAlign: "left" }, content: [{ type: "text", text: "x=2", marks: [{ type: "answerColor" }] }] }],
    };
    expect(removeAnswerColoredContent(doc)).toEqual({ type: "doc", content: [{ type: "paragraph", attrs: { textAlign: "left" }, content: [] }] });
}

/**
 * このファイルのテストを登録する。
 */
function defineSuite() {
    it("removes answer-colored text and math and keeps problem content", checkRemovesAnswerColored);
    it("turns an answer-only document into one empty paragraph", checkAnswerOnlyBecomesEmptyParagraph);
}

describe("removeAnswerColoredContent", defineSuite);
