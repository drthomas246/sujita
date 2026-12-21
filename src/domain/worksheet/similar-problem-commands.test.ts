import { describe, expect, it } from "vitest";
import type { Candidate } from "../similar-problem/problem-type";
import { STRUCTURE_LIMITS } from "./structure-limits";
import type { ProblemBlock, SubQuestion, SubQuestionGroupBlock, Worksheet } from "./worksheet";
import { WorksheetSchema } from "./worksheet.schema";
import { createAnswerAreaBlock, createId, createProblem, createSubQuestion, createSubQuestionGroup, createWorksheet } from "./worksheet.defaults";
import {
    insertSimilarProblems,
    insertSimilarSubQuestions,
    insertSimilarSubQuestionsAsProblem,
    remainingProblemCapacity,
    remainingSubQuestionCapacity,
} from "./similar-problem-commands";

// --------------------
// テスト用の部品
// --------------------

/**
 * 候補を作る。
 *
 * @param problemLatex 問題のLaTeX
 * @param answerLatex 答えのLaTeX
 * @returns 候補
 */
function cand(problemLatex: string, answerLatex: string): Candidate {
    return { problemLatex, answerLatex, difficulty: "basic", key: problemLatex };
}

/**
 * 候補を指定個数作る。
 *
 * @param count 個数
 * @returns 候補の配列
 */
function manyCandidates(count: number): Candidate[] {
    const list: Candidate[] = [];
    for (let index = 0; index < count; index += 1) list.push(cand(`${index + 2}x+1=${index + 5}`, `x=${index}`));
    return list;
}

/**
 * 数式入りの文書を作る。
 *
 * @param latex 数式のLaTeX
 * @returns 「次の方程式を解きなさい。」と数式1つの文書
 */
function mathDoc(latex: string) {
    return {
        type: "doc" as const,
        content: [
            {
                type: "paragraph" as const,
                attrs: { textAlign: "left" as const },
                content: [
                    { type: "text" as const, text: "次の方程式を解きなさい。" },
                    { type: "inlineMath" as const, attrs: { latex, textSize: "large" as const } },
                ],
            },
        ],
    };
}

/**
 * 小問をn個持つ問題入りのプリントを作る。
 *
 * @param count 小問の個数
 * @returns プリントと各idの組
 */
function withSubQuestions(count: number) {
    const worksheet = createWorksheet();
    const problem = worksheet.problems[0]!;
    const group: SubQuestionGroupBlock = createSubQuestionGroup();
    group.items = [];
    for (let index = 0; index < count; index += 1) {
        const item: SubQuestion = createSubQuestion();
        item.content = mathDoc("3x+5=11");
        item.width = index === 0 ? "full" : "column";
        item.numbering = { restartAt: index === 0 ? 3 : null };
        item.solution = { type: "doc", content: [{ type: "paragraph", attrs: { textAlign: "left" }, content: [{ type: "text", text: "古い解説" }] }] };
        item.answerArea = { style: "box", rows: 3, document: item.content, answerDocument: mathDoc("x=2") };
        group.items.push(item);
    }
    problem.contents.push(group);
    return { worksheet, problemId: problem.id, groupId: group.id, originId: group.items[0]!.id };
}

/**
 * 数式を持つ本文ブロック入りの問題を含むプリントを作る。
 *
 * @param extraProblems 後ろへ足す問題の数
 * @returns プリントと各idの組
 */
function withMathProblem(extraProblems = 0) {
    const worksheet = createWorksheet();
    const problem = worksheet.problems[0]!;
    const block = problem.contents[0]!;
    if (block.type !== "richText") throw new Error("richText ではありません");
    block.document = mathDoc("3x+5=11");
    problem.solution = { type: "doc", content: [{ type: "paragraph", attrs: { textAlign: "left" }, content: [{ type: "text", text: "古い解説" }] }] };
    for (let i = 0; i < extraProblems; i += 1) worksheet.problems.push(createProblem());
    return { worksheet, problemId: problem.id, contentId: block.id };
}

/**
 * 値の中のすべての id を集める。
 *
 * @param value たどる値
 * @param ids 集めた id の入れ先
 */
function collectIds(value: unknown, ids: string[]): void {
    if (Array.isArray(value)) {
        for (const item of value) collectIds(item, ids);
        return;
    }
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
        if (key === "id" && typeof child === "string") ids.push(child);
        else collectIds(child, ids);
    }
}

/**
 * 文書中の数式のLaTeXを文書順に集める。
 *
 * @param value たどる値
 * @returns LaTeXの配列
 */
function mathLatexes(value: unknown): string[] {
    const found: string[] = [];
    collectLatex(value, found);
    return found;
}

/**
 * 値を再帰的にたどり、数式のLaTeXを集める。
 *
 * @param value たどる値
 * @param found 見つけたLaTeXの入れ先
 */
function collectLatex(value: unknown, found: string[]): void {
    if (Array.isArray(value)) {
        for (const item of value) collectLatex(item, found);
        return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as { type?: string; attrs?: { latex?: string } };
    if ((node.type === "inlineMath" || node.type === "blockMath") && node.attrs?.latex) found.push(node.attrs.latex);
    for (const child of Object.values(value)) collectLatex(child, found);
}

/**
 * 結果から小問グループの小問を取り出す。
 *
 * @param worksheet プリント
 * @param groupId グループid
 * @returns 小問の配列
 */
function itemsOf(worksheet: Worksheet, groupId: string): SubQuestion[] {
    for (const problem of worksheet.problems) {
        for (const content of problem.contents) {
            if (content.type === "subQuestionGroup" && content.id === groupId) return content.items;
        }
    }
    throw new Error("グループが見つかりません");
}

// --------------------
// 小問の挿入
// --------------------

/**
 * 挿入した小問が固定形式の答え・solution null・元の width を持ち、スキーマに合うことを確認する。
 */
function checkInsertedSubQuestion() {
    const { worksheet, problemId, groupId, originId } = withSubQuestions(2);
    const r = insertSimilarSubQuestions(worksheet, problemId, groupId, originId, [cand("4x-7=9", "x=4")]);
    expect(r.ok).toBe(true);
    const items = itemsOf(r.worksheet, groupId);
    const added = items[items.length - 1]!;
    expect(items).toHaveLength(3);
    expect(mathLatexes(added.content)).toEqual(["4x-7=9"]);
    expect(JSON.stringify(added.content)).toContain("次の方程式を解きなさい。");
    expect(mathLatexes(added.answerContent)).toEqual(["x=4"]);
    expect(added.solution).toBeNull();
    expect(added.width).toBe("full");
    expect(added.answerArea).toMatchObject({ style: "box", rows: 3 });
    expect(added.numbering.restartAt).toBeNull();
    expect(mathLatexes(added.answerArea?.answerDocument)).toEqual([]);
    expect(WorksheetSchema.safeParse(r.worksheet).success).toBe(true);
}

/**
 * 元のプリントを変えず、挿入後の id がすべて一意であることを確認する。
 */
function checkSubQuestionIdsUnique() {
    const { worksheet, problemId, groupId, originId } = withSubQuestions(2);
    const before = JSON.stringify(worksheet);
    const r = insertSimilarSubQuestions(worksheet, problemId, groupId, originId, manyCandidates(3));
    const ids: string[] = [];
    collectIds(r.worksheet, ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(JSON.stringify(worksheet)).toBe(before);
}

/**
 * 残り枠を超える個数は何も変えずに拒否され、枠いっぱいなら通ることを確認する。
 */
function checkSubQuestionCapacity() {
    const { worksheet, problemId, groupId, originId } = withSubQuestions(STRUCTURE_LIMITS.subQuestionsPerGroup - 2);
    expect(remainingSubQuestionCapacity(worksheet, problemId, groupId)).toBe(2);
    const over = insertSimilarSubQuestions(worksheet, problemId, groupId, originId, manyCandidates(3));
    expect(over).toMatchObject({ ok: false, code: "STRUCTURE_LIMIT_EXCEEDED" });
    expect(over.worksheet).toBe(worksheet);
    const fit = insertSimilarSubQuestions(worksheet, problemId, groupId, originId, manyCandidates(2));
    expect(fit.ok).toBe(true);
    expect(remainingSubQuestionCapacity(fit.worksheet, problemId, groupId)).toBe(0);
}

/**
 * 見つからない id は NOT_FOUND になり、候補が空なら何も変えないことを確認する。
 */
function checkSubQuestionNotFoundAndEmpty() {
    const { worksheet, problemId, groupId, originId } = withSubQuestions(2);
    expect(insertSimilarSubQuestions(worksheet, "x", groupId, originId, manyCandidates(1))).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(insertSimilarSubQuestions(worksheet, problemId, "x", originId, manyCandidates(1))).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(insertSimilarSubQuestions(worksheet, problemId, groupId, "x", manyCandidates(1))).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(remainingSubQuestionCapacity(worksheet, problemId, "x")).toBe(0);
    const empty = insertSimilarSubQuestions(worksheet, problemId, groupId, originId, []);
    expect(empty).toEqual({ ok: true, worksheet });
}

// --------------------
// 問題の挿入
// --------------------

/**
 * 問題が元の直後に候補順で入り、solution が null でスキーマに合うことを確認する。
 */
function checkInsertProblemsAfterOrigin() {
    const { worksheet, problemId, contentId } = withMathProblem(1);
    const r = insertSimilarProblems(worksheet, problemId, contentId, [cand("a", "x=1"), cand("b", "x=2")]);
    expect(r.ok).toBe(true);
    const problems: ProblemBlock[] = r.worksheet.problems;
    expect(problems).toHaveLength(4);
    expect(problems[0]!.id).toBe(problemId);
    expect(problems[3]!.id).toBe(worksheet.problems[1]!.id);
    expect(mathLatexes(problems[1]!.contents)).toEqual(["a", "x=1"]);
    expect(mathLatexes(problems[2]!.contents)).toEqual(["b", "x=2"]);
    expect(problems[1]!.solution).toBeNull();
    expect(problems[2]!.solution).toBeNull();
    expect(problems[0]!.solution).not.toBeNull();
    expect(JSON.stringify(problems[1]!.contents)).toContain("次の方程式を解きなさい。");
    expect(problems[1]!.numbering.restartAt).toBeNull();
    const ids: string[] = [];
    collectIds(r.worksheet, ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(WorksheetSchema.safeParse(r.worksheet).success).toBe(true);
}

/**
 * 問題数の上限・見つからない id・数式のない本文・空の候補の扱いを確認する。
 */
function checkProblemEdges() {
    const { worksheet, problemId, contentId } = withMathProblem(STRUCTURE_LIMITS.problemsPerWorksheet - 3);
    expect(worksheet.problems).toHaveLength(STRUCTURE_LIMITS.problemsPerWorksheet - 2);
    expect(remainingProblemCapacity(worksheet)).toBe(2);
    const over = insertSimilarProblems(worksheet, problemId, contentId, manyCandidates(3));
    expect(over).toMatchObject({ ok: false, code: "STRUCTURE_LIMIT_EXCEEDED" });
    expect(over.worksheet).toBe(worksheet);
    expect(insertSimilarProblems(worksheet, "x", contentId, manyCandidates(1))).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(insertSimilarProblems(worksheet, problemId, "x", manyCandidates(1))).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(insertSimilarProblems(worksheet, problemId, contentId, [])).toEqual({ ok: true, worksheet });
    const other = createWorksheet();
    other.problems[0]!.id = createId();
    expect(insertSimilarProblems(other, other.problems[0]!.id, other.problems[0]!.contents[0]!.id, manyCandidates(1))).toMatchObject({ ok: false, code: "NOT_FOUND" });
}

/**
 * 対象以外の本文・解答欄に残る元の答えが、挿入した問題すべてで空になることを確認する。
 */
function checkProblemClearsSiblingAnswers() {
    const { worksheet, problemId, contentId } = withMathProblem();
    const problem = worksheet.problems[0]!;
    const sibling = createRichTextSibling();
    const area = createAnswerAreaBlock();
    area.answerArea.answerDocument = mathDoc("x=9");
    problem.contents.push(sibling, area);
    const r = insertSimilarProblems(worksheet, problemId, contentId, [cand("a", "x=1"), cand("b", "x=2")]);
    expect(r.ok).toBe(true);
    for (const copy of [r.worksheet.problems[1]!, r.worksheet.problems[2]!]) {
        expect(mathLatexes([copy.contents[1], copy.contents[2]].map(answerPartsOf))).toEqual([]);
        expect(mathLatexes(copy.contents[1] && "document" in copy.contents[1] ? copy.contents[1].document : null)).toEqual(["7+1"]);
    }
    expect(WorksheetSchema.safeParse(r.worksheet).success).toBe(true);
}

/**
 * 小問グループを持つ問題は何も変えずに拒否されることを確認する。
 */
function checkProblemWithSubQuestionsRejected() {
    const { worksheet, problemId, contentId } = withMathProblem();
    worksheet.problems[0]!.contents.push(createSubQuestionGroup());
    const r = insertSimilarProblems(worksheet, problemId, contentId, manyCandidates(1));
    expect(r).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(r.worksheet).toBe(worksheet);
}

/**
 * 元の小問に数式がなければ NOT_FOUND で何も変えないことを確認する。
 */
function checkSubQuestionWithoutMathRejected() {
    const { worksheet, problemId, groupId, originId } = withSubQuestions(2);
    const items = itemsOf(worksheet, groupId);
    items[0]!.content = { type: "doc", content: [{ type: "paragraph", attrs: { textAlign: "left" }, content: [{ type: "text", text: "文だけ" }] }] };
    const r = insertSimilarSubQuestions(worksheet, problemId, groupId, originId, manyCandidates(1));
    expect(r).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(r.worksheet).toBe(worksheet);
}

/**
 * 答えの文書を持つ兄弟の本文ブロックを作る。
 *
 * @returns 本文に数式、答えにも数式を持つ richText ブロック
 */
function createRichTextSibling() {
    const block = createProblem().contents[0]!;
    if (block.type !== "richText") throw new Error("richText ではありません");
    block.document = mathDoc("7+1");
    block.answerDocument = mathDoc("8");
    return block;
}

/**
 * 内容ブロックの答え側の文書だけを取り出す。
 *
 * @param block 内容ブロック
 * @returns 答え側の文書。持たなければnull
 */
function answerPartsOf(block: unknown) {
    const value = block as { answerDocument?: unknown; answerArea?: { answerDocument?: unknown } } | undefined;
    return value?.answerDocument ?? value?.answerArea?.answerDocument ?? null;
}

// --------------------
// 小問の類題を新しい問題として挿入
// --------------------

/**
 * 小問を持つ問題へ、他のグループ・兄弟ブロックを足したプリントを作る。
 *
 * @returns プリントと各idの組。問題の contents は [本文, 元のグループ, 別のグループ, 解答欄] の順
 */
function withMixedProblem() {
    const base = withSubQuestions(2);
    const problem = base.worksheet.problems[0]!;
    const sibling = createRichTextSibling();
    const other = createSubQuestionGroup();
    other.items[0]!.content = mathDoc("9+9");
    const area = createAnswerAreaBlock();
    area.answerArea.answerDocument = mathDoc("x=9");
    problem.contents = [sibling, problem.contents[problem.contents.length - 1]!, other, area];
    problem.solution = { type: "doc", content: [{ type: "paragraph", attrs: { textAlign: "left" }, content: [{ type: "text", text: "古い解説" }] }] };
    base.worksheet.problems.push(createProblem());
    return base;
}

/**
 * 新しい問題が元の直後に入り、他のグループが消え、古い答え・解説が残らず、スキーマに合うことを確認する。
 */
function checkAsProblemInsert() {
    const { worksheet, problemId, groupId, originId } = withMixedProblem();
    const before = JSON.stringify(worksheet);
    const r = insertSimilarSubQuestionsAsProblem(worksheet, problemId, groupId, originId, [cand("4x-7=9", "x=4"), cand("2x+1=5", "x=2")]);
    expect(r.ok).toBe(true);
    expect(JSON.stringify(worksheet)).toBe(before);
    expect(r.worksheet.problems).toHaveLength(3);
    expect(r.worksheet.problems[0]!.id).toBe(problemId);
    expect(r.worksheet.problems[2]!.id).toBe(worksheet.problems[1]!.id);
    const added = r.worksheet.problems[1]!;
    expect(added.solution).toBeNull();
    expect(added.numbering.restartAt).toBeNull();
    expect(added.contents.map(/**
     * 内容ブロックの種類を返す。
     *
     * @param block 内容ブロック
     * @returns 種類
     */
    function typeOf(block) { return block.type; })).toEqual(["richText", "subQuestionGroup", "answerArea"]);
    const group = added.contents[1]!;
    if (group.type !== "subQuestionGroup") throw new Error("小問グループではありません");
    expect(group.id).not.toBe(groupId);
    expect(group.numbering).toEqual(itemsOfGroup(worksheet, groupId).numbering);
    expect(group.columns).toBe(itemsOfGroup(worksheet, groupId).columns);
    expect(group.items).toHaveLength(2);
    expect(mathLatexes(group.items[0]!.content)).toEqual(["4x-7=9"]);
    expect(mathLatexes(group.items[1]!.answerContent)).toEqual(["x=2"]);
    expect(group.items[0]!.solution).toBeNull();
    expect(group.items[0]!.width).toBe("full");
    expect(mathLatexes(group.items[0]!.answerArea?.answerDocument)).toEqual([]);
    expect(mathLatexes([added.contents[0], added.contents[2]].map(answerPartsOf))).toEqual([]);
    expect(mathLatexes(added.contents)).not.toContain("9+9");
    const ids: string[] = [];
    collectIds(r.worksheet, ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(WorksheetSchema.safeParse(r.worksheet).success).toBe(true);
}

/**
 * 小問グループを id で探して返す。
 *
 * @param worksheet プリント
 * @param groupId グループid
 * @returns 小問グループ
 */
function itemsOfGroup(worksheet: Worksheet, groupId: string): SubQuestionGroupBlock {
    for (const problem of worksheet.problems) {
        for (const content of problem.contents) {
            if (content.type === "subQuestionGroup" && content.id === groupId) return content;
        }
    }
    throw new Error("グループが見つかりません");
}

/**
 * 問題数・小問数の上限、見つからない id、数式なし、空の候補の扱いを確認する。
 */
function checkAsProblemEdges() {
    const full = withSubQuestions(2);
    while (full.worksheet.problems.length < STRUCTURE_LIMITS.problemsPerWorksheet) full.worksheet.problems.push(createProblem());
    expect(remainingProblemCapacity(full.worksheet)).toBe(0);
    const noRoom = insertSimilarSubQuestionsAsProblem(full.worksheet, full.problemId, full.groupId, full.originId, manyCandidates(1));
    expect(noRoom).toMatchObject({ ok: false, code: "STRUCTURE_LIMIT_EXCEEDED" });
    expect(noRoom.worksheet).toBe(full.worksheet);
    const { worksheet, problemId, groupId, originId } = withSubQuestions(2);
    const tooMany = insertSimilarSubQuestionsAsProblem(worksheet, problemId, groupId, originId, manyCandidates(STRUCTURE_LIMITS.subQuestionsPerGroup + 1));
    expect(tooMany).toMatchObject({ ok: false, code: "STRUCTURE_LIMIT_EXCEEDED" });
    expect(insertSimilarSubQuestionsAsProblem(worksheet, "x", groupId, originId, manyCandidates(1))).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(insertSimilarSubQuestionsAsProblem(worksheet, problemId, "x", originId, manyCandidates(1))).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(insertSimilarSubQuestionsAsProblem(worksheet, problemId, groupId, "x", manyCandidates(1))).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(insertSimilarSubQuestionsAsProblem(worksheet, problemId, groupId, originId, [])).toEqual({ ok: true, worksheet });
    itemsOf(worksheet, groupId)[0]!.content = { type: "doc", content: [{ type: "paragraph", attrs: { textAlign: "left" }, content: [{ type: "text", text: "文だけ" }] }] };
    expect(insertSimilarSubQuestionsAsProblem(worksheet, problemId, groupId, originId, manyCandidates(1))).toMatchObject({ ok: false, code: "NOT_FOUND" });
}

// --------------------
// 本文に混ざった解答色の答え・改ページ
// --------------------

/**
 * 問題文・数式の後ろに、解答色の文字と数式で古い答えが入った文書を作る（編集画面が作る形）。
 *
 * @param latex 問題の数式のLaTeX
 * @returns 「次の方程式を解きなさい。」・数式・解答色の「答え」と x=2 の文書
 */
function mathDocWithAnswer(latex: string) {
    const doc = mathDoc(latex);
    const paragraph = doc.content[0]!;
    return {
        type: "doc" as const,
        content: [
            {
                ...paragraph,
                content: [
                    ...paragraph.content,
                    { type: "text" as const, text: "答え", marks: [{ type: "answerColor" as const }] },
                    { type: "inlineMath" as const, attrs: { latex: "x=2", textSize: "normal" as const, answerColor: true } },
                ],
            },
        ],
    };
}

/**
 * 値の中に解答色の文字・ノードが残っているかを調べる。
 *
 * @param value たどる値
 * @returns 解答色のものが1つでもあればtrue
 */
function containsAnswerColor(value: unknown): boolean {
    if (Array.isArray(value)) return value.some(containsAnswerColor);
    if (!value || typeof value !== "object") return false;
    const node = value as { type?: unknown; attrs?: { answerColor?: unknown }; marks?: Array<{ type?: unknown }> };
    if (node.attrs?.answerColor === true) return true;
    if (node.type === "text" && node.marks?.some(isAnswerColorMark)) return true;
    return Object.values(value).some(containsAnswerColor);
}

/**
 * 文字装飾が解答色かを判定する。
 *
 * @param mark 文字装飾
 * @returns 解答色ならtrue
 */
function isAnswerColorMark(mark: { type?: unknown }): boolean {
    return mark.type === "answerColor";
}

/**
 * 類題の答え以外（本文・解答欄の文書・兄弟ブロック）に解答色の内容が残らないことを確かめる。
 *
 * @param problem 確かめる問題
 */
function expectNoAnswerColorOutsideAnswers(problem: ProblemBlock) {
    for (const block of problem.contents) {
        if (block.type === "subQuestionGroup") {
            for (const item of block.items) {
                expect(containsAnswerColor(item.content)).toBe(false);
                expect(containsAnswerColor(item.answerArea?.document)).toBe(false);
            }
        } else {
            const value = block as { document?: unknown; answerArea?: { document?: unknown } };
            expect(containsAnswerColor(value.document)).toBe(false);
            expect(containsAnswerColor(value.answerArea?.document)).toBe(false);
        }
    }
}

/**
 * 小問の本文・解答欄に解答色の古い答えがあっても、類題の小問に残らず、新しい答えだけが付くことを確認する。
 */
function checkSubQuestionDropsAnswerColored() {
    const { worksheet, problemId, groupId, originId } = withSubQuestions(1);
    const origin = itemsOf(worksheet, groupId)[0]!;
    origin.content = mathDocWithAnswer("3x+5=11");
    origin.answerArea = { style: "box", rows: 3, document: mathDocWithAnswer("3x+5=11"), answerDocument: mathDoc("x=2") };
    const r = insertSimilarSubQuestions(worksheet, problemId, groupId, originId, [cand("4x-7=9", "x=4")]);
    expect(r.ok).toBe(true);
    const added = itemsOf(r.worksheet, groupId)[1]!;
    expect(mathLatexes(added.content)).toEqual(["4x-7=9"]);
    expect(JSON.stringify(added.content)).not.toContain("答え");
    expect(containsAnswerColor(added.content)).toBe(false);
    expect(containsAnswerColor(added.answerArea?.document)).toBe(false);
    expect(mathLatexes(added.answerContent)).toEqual(["x=4"]);
    expect(WorksheetSchema.safeParse(r.worksheet).success).toBe(true);
}

/**
 * 問題の本文・兄弟ブロック・解答欄ブロックに解答色の古い答えがあっても、類題の問題に残らないことを確認する。
 */
function checkProblemDropsAnswerColored() {
    const { worksheet, problemId, contentId } = withMathProblem();
    const problem = worksheet.problems[0]!;
    const block = problem.contents[0]!;
    if (block.type !== "richText") throw new Error("richText ではありません");
    block.document = mathDocWithAnswer("3x+5=11");
    const sibling = createRichTextSibling();
    sibling.document = mathDocWithAnswer("7+1");
    const area = createAnswerAreaBlock();
    area.answerArea.document = mathDocWithAnswer("2x=4");
    problem.contents.push(sibling, area);
    const r = insertSimilarProblems(worksheet, problemId, contentId, [cand("4x-7=9", "x=4")]);
    expect(r.ok).toBe(true);
    const added = r.worksheet.problems[1]!;
    expectNoAnswerColorOutsideAnswers(added);
    const target = added.contents[0]!;
    if (target.type !== "richText") throw new Error("richText ではありません");
    expect(mathLatexes(target.document)).toEqual(["4x-7=9"]);
    expect(mathLatexes(target.answerDocument)).toEqual(["x=4"]);
    expect(WorksheetSchema.safeParse(r.worksheet).success).toBe(true);
}

/**
 * 小問の類題を新しい問題にするときも、本文・兄弟ブロックの解答色の古い答えが残らないことを確認する。
 */
function checkAsProblemDropsAnswerColored() {
    const { worksheet, problemId, groupId, originId } = withMixedProblem();
    const problem = worksheet.problems[0]!;
    const origin = itemsOf(worksheet, groupId)[0]!;
    origin.content = mathDocWithAnswer("3x+5=11");
    for (const block of problem.contents) {
        if (block.type === "richText") block.document = mathDocWithAnswer("7+1");
        if (block.type === "answerArea") block.answerArea.document = mathDocWithAnswer("2x=4");
    }
    const r = insertSimilarSubQuestionsAsProblem(worksheet, problemId, groupId, originId, [cand("4x-7=9", "x=4")]);
    expect(r.ok).toBe(true);
    const added = r.worksheet.problems[1]!;
    expectNoAnswerColorOutsideAnswers(added);
    const group = added.contents.find(isGroupBlock);
    expect(mathLatexes(group?.items[0]?.answerContent)).toEqual(["x=4"]);
    expect(WorksheetSchema.safeParse(r.worksheet).success).toBe(true);
}

/**
 * 内容ブロックが小問グループかを判定する。
 *
 * @param block 内容ブロック
 * @returns 小問グループならtrue
 */
function isGroupBlock(block: ProblemBlock["contents"][number]): block is SubQuestionGroupBlock {
    return block.type === "subQuestionGroup";
}

/**
 * 内容ブロックが改ページかを判定する。
 *
 * @param block 内容ブロック
 * @returns 改ページならtrue
 */
function isPageBreakBlock(block: ProblemBlock["contents"][number]): boolean {
    return block.type === "pageBreak";
}

/**
 * 改ページ付きの元の問題を複製しても、類題の問題に改ページが重ならないことを確認する。
 */
function checkCopiesDropPageBreaks() {
    const single = withMathProblem();
    const problem = single.worksheet.problems[0]!;
    problem.pageBreakBefore = true;
    problem.pageBreakAfter = true;
    problem.contents.push({ id: createId(), type: "pageBreak" });
    const r = insertSimilarProblems(single.worksheet, single.problemId, single.contentId, [cand("4x-7=9", "x=4"), cand("2x+1=5", "x=2")]);
    expect(r.ok).toBe(true);
    for (const added of r.worksheet.problems.slice(1, 3)) {
        expect(added.pageBreakBefore).toBe(false);
        expect(added.pageBreakAfter).toBe(false);
        expect(added.contents.some(isPageBreakBlock)).toBe(false);
    }
    expect(r.worksheet.problems[0]!.pageBreakAfter).toBe(true);

    const mixed = withMixedProblem();
    const origin = mixed.worksheet.problems[0]!;
    origin.pageBreakBefore = true;
    origin.pageBreakAfter = true;
    origin.contents.push({ id: createId(), type: "pageBreak" });
    const asProblem = insertSimilarSubQuestionsAsProblem(mixed.worksheet, mixed.problemId, mixed.groupId, mixed.originId, [cand("4x-7=9", "x=4")]);
    expect(asProblem.ok).toBe(true);
    const copy = asProblem.worksheet.problems[1]!;
    expect(copy.pageBreakBefore).toBe(false);
    expect(copy.pageBreakAfter).toBe(false);
    expect(copy.contents.some(isPageBreakBlock)).toBe(false);
}

/**
 * このファイルのテストを登録する。
 */
function defineSuite() {
    it("inserted sub-questions have fixed answers and null solution", checkInsertedSubQuestion);
    it("inserted sub-questions get unique ids and the source is untouched", checkSubQuestionIdsUnique);
    it("limits count to remaining capacity", checkSubQuestionCapacity);
    it("returns NOT_FOUND for unknown ids and no-op for empty candidates", checkSubQuestionNotFoundAndEmpty);
    it("insertSimilarProblems adds problems right after the origin", checkInsertProblemsAfterOrigin);
    it("insertSimilarProblems clears answers of sibling blocks", checkProblemClearsSiblingAnswers);
    it("insertSimilarProblems rejects problems that contain sub-questions", checkProblemWithSubQuestionsRejected);
    it("insertSimilarSubQuestions rejects an origin without math", checkSubQuestionWithoutMathRejected);
    it("insertSimilarSubQuestionsAsProblem adds one problem with the variants", checkAsProblemInsert);
    it("insertSimilarSubQuestionsAsProblem handles capacity, unknown ids, no math and empty candidates", checkAsProblemEdges);
    it("insertSimilarProblems handles capacity, unknown ids, no math and empty candidates", checkProblemEdges);
    it("inserted sub-questions drop answer-colored old answers", checkSubQuestionDropsAnswerColored);
    it("inserted problems drop answer-colored old answers in every block", checkProblemDropsAnswerColored);
    it("sub-questions inserted as a problem drop answer-colored old answers", checkAsProblemDropsAnswerColored);
    it("copied problems do not duplicate page breaks", checkCopiesDropPageBreaks);
}

describe("similar-problem-commands", defineSuite);
