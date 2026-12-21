import { nodeUsesAnswerColor } from "../../domain/worksheet/rich-text";
import type { BasicRichTextDocument } from "../../domain/worksheet/worksheet";

// --------------------
// 内部の型
// --------------------

/** 数式ノードとして扱う値の最小の形 */
type MathLikeNode = {
    type: "inlineMath" | "blockMath";
    attrs: { latex: string };
};

// --------------------
// 内部の補助関数
// --------------------

/**
 * 値が数式ノード（行内・ブロック）かどうかを判定する。
 *
 * @param value 調べる値
 * @returns 数式ノードならtrue
 */
function isMathNode(value: unknown): value is MathLikeNode {
    if (!value || typeof value !== "object") return false;
    const node = value as { type?: unknown; attrs?: { latex?: unknown } };
    return (node.type === "inlineMath" || node.type === "blockMath") && typeof node.attrs?.latex === "string";
}

/**
 * 文書を文書順にたどり、解答色ではない最初の数式ノードを返す。
 * 解答色のノードは答えなので、その中身も含めて問題の数式としては扱わない。
 *
 * @param value たどる値（配列・ノード・文書）
 * @returns 最初の数式ノード。なければnull
 */
function findMathNode(value: unknown): MathLikeNode | null {
    if (Array.isArray(value)) {
        for (const item of value) {
            const found = findMathNode(item);
            if (found) return found;
        }
        return null;
    }
    if (!value || typeof value !== "object") return null;
    if (nodeUsesAnswerColor(value)) return null;
    if (isMathNode(value)) return value;
    for (const child of Object.values(value as Record<string, unknown>)) {
        const found = findMathNode(child);
        if (found) return found;
    }
    return null;
}

/**
 * 文書中の解答色ではない文字ノードの文字を文書順につなぐ。
 *
 * @param value たどる値
 * @param parts 見つけた文字の入れ先
 */
function collectText(value: unknown, parts: string[]): void {
    if (Array.isArray(value)) {
        for (const item of value) collectText(item, parts);
        return;
    }
    if (!value || typeof value !== "object") return;
    if (nodeUsesAnswerColor(value)) return;
    const node = value as { type?: unknown; text?: unknown };
    if (node.type === "text" && typeof node.text === "string") parts.push(node.text);
    for (const child of Object.values(value as Record<string, unknown>)) {
        if (child && typeof child === "object") collectText(child, parts);
    }
}

// --------------------
// 公開関数
// --------------------

/**
 * 文書の解答色ではない最初の数式（行内・ブロックのどちらでも）のLaTeXと、解答色ではない文字を返す。
 *
 * @param document 調べる文書
 * @returns 最初の数式のLaTeXと、型の判定に使う周りの文字。数式がなければnull
 */
export function findFirstMath(document: BasicRichTextDocument): { latex: string; surroundingText: string } | null {
    const node = findMathNode(document);
    if (!node) return null;
    const parts: string[] = [];
    collectText(document, parts);
    return { latex: node.attrs.latex, surroundingText: parts.join("") };
}

/**
 * 文書の解答色ではない最初の数式だけを差し替えた新しい文書を返す。ノード種別・文字サイズ・answerColor は元のまま保つ。
 *
 * @param document 元の文書（変更しない）
 * @param latex 差し替える数式のLaTeX
 * @returns 差し替え後の文書。数式がなければ元と同じ内容の文書
 */
export function replaceFirstMath(document: BasicRichTextDocument, latex: string): BasicRichTextDocument {
    const copy = structuredClone(document);
    const node = findMathNode(copy);
    if (node) node.attrs.latex = latex;
    return copy;
}

/**
 * 答えのLaTeXから、1段落・行内数式1つの答え用文書を作る。
 *
 * @param answerLatex 答えのLaTeX（例: x=4）
 * @returns 答えの文書
 */
export function answerDocumentFor(answerLatex: string): BasicRichTextDocument {
    return {
        type: "doc",
        content: [
            {
                type: "paragraph",
                attrs: { textAlign: "left" },
                content: [{ type: "inlineMath", attrs: { latex: answerLatex, textSize: "normal", answerColor: true } }],
            },
        ],
    };
}
