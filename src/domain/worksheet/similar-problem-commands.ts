import { answerDocumentFor, findFirstMath, replaceFirstMath } from "../../application/similar-problem/replace-math";
import type { Candidate } from "../similar-problem/problem-type";
import { STRUCTURE_LIMITS } from "./structure-limits";
import type { ContentBlock, ProblemBlock, SubQuestion, SubQuestionGroupBlock, Worksheet } from "./worksheet";
import { emptyDocument } from "./worksheet.defaults";
import { replaceEntityIds, type WorksheetCommandResult } from "./worksheet.commands";

// --------------------
// 内部の補助関数
// --------------------

/**
 * idが一致するかを調べる判定関数を作る。
 *
 * @param id 探すid
 * @returns 要素のidが一致すればtrueを返す判定関数
 */
function hasId(id: string): (item: { id: string }) => boolean {
    /**
     * 要素のidが探しているidと一致するかを判定する。
     *
     * @param item 調べる要素
     * @returns 一致すればtrue
     */
    function matches(item: { id: string }): boolean {
        return item.id === id;
    }
    return matches;
}

/**
 * 問題と小問グループを探す。
 *
 * @param worksheet 探す対象のプリント
 * @param problemId 問題のid
 * @param groupId 小問グループのid
 * @returns 見つかった小問グループ。なければnull
 */
function findGroup(worksheet: Worksheet, problemId: string, groupId: string): SubQuestionGroupBlock | null {
    const problem = worksheet.problems.find(hasId(problemId));
    const group = problem?.contents.find(hasId(groupId));
    return group && group.type === "subQuestionGroup" ? group : null;
}

/**
 * 元の小問の複製から、類題の小問を1つ作る。id・番号の振り直し・解説・古い答えは引き継がない。
 *
 * @param origin 元の小問
 * @param candidate 差し込む候補
 * @returns 類題の小問
 */
function buildSubQuestion(origin: SubQuestion, candidate: Candidate): SubQuestion {
    const copy = structuredClone(origin);
    replaceEntityIds(copy);
    copy.content = replaceFirstMath(origin.content, candidate.problemLatex);
    copy.answerContent = answerDocumentFor(candidate.answerLatex);
    copy.solution = null;
    // 元の小問の「番号を振り直す」設定は、複製に引き継ぐと番号が飛ぶため外す
    copy.numbering = { restartAt: null };
    // 解答欄の答え文書に元の答えが残ると誤った答えが印刷されるため空にする
    if (copy.answerArea) copy.answerArea.answerDocument = emptyDocument();
    return copy;
}

/**
 * 本文ブロックが数式の差し替え対象かどうかを判定する。
 *
 * @param content 判定する内容ブロック
 * @returns 本文（document）を持ち、数式を含むならtrue
 */
function hasMathDocument(content: ContentBlock | undefined): content is Extract<ContentBlock, { type: "richText" | "box" | "goal" }> {
    if (!content) return false;
    if (content.type !== "richText" && content.type !== "box" && content.type !== "goal") return false;
    return findFirstMath(content.document) !== null;
}

/**
 * 元の問題の複製から、類題の問題を1つ作る。id・解説・古い答えは引き継がない。
 *
 * @param origin 元の問題
 * @param contentId 数式を差し替える本文ブロックのid
 * @param candidate 差し込む候補
 * @returns 類題の問題
 */
function buildProblem(origin: ProblemBlock, contentId: string, candidate: Candidate): ProblemBlock {
    const copy = structuredClone(origin);
    const originIndex = origin.contents.findIndex(hasId(contentId));
    replaceEntityIds(copy);
    const target = copy.contents[originIndex];
    if (hasMathDocument(target)) {
        target.document = replaceFirstMath(target.document, candidate.problemLatex);
        if (target.type !== "goal") target.answerDocument = answerDocumentFor(candidate.answerLatex);
    }
    copy.solution = null;
    // 元の問題の「番号を振り直す」設定は、複製に引き継ぐと番号が飛ぶため外す
    copy.numbering = { ...copy.numbering, restartAt: null };
    return copy;
}

/**
 * 更新日時を現在時刻にして返す。
 *
 * @param worksheet 更新するプリント
 * @returns 更新日時を書き換えたプリント
 */
function touch(worksheet: Worksheet): Worksheet {
    worksheet.updatedAt = new Date().toISOString();
    return worksheet;
}

// --------------------
// 公開関数
// --------------------

/**
 * 小問グループにあと何問入れられるかを返す。
 *
 * @param source 対象のプリント
 * @param problemId 問題のid
 * @param groupId 小問グループのid
 * @returns 残り枠。グループが見つからなければ0
 */
export function remainingSubQuestionCapacity(source: Worksheet, problemId: string, groupId: string): number {
    const group = findGroup(source, problemId, groupId);
    if (!group) return 0;
    return Math.max(0, STRUCTURE_LIMITS.subQuestionsPerGroup - group.items.length);
}

/**
 * プリントにあと何問の問題を足せるかを返す。
 *
 * @param source 対象のプリント
 * @returns 残り枠
 */
export function remainingProblemCapacity(source: Worksheet): number {
    return Math.max(0, STRUCTURE_LIMITS.problemsPerWorksheet - source.problems.length);
}

/**
 * 類題を小問として、小問グループの末尾へ追加する。候補が空なら何も変えず成功として返す。
 *
 * @param source 元のプリント（変更しない）
 * @param problemId 問題のid
 * @param groupId 小問グループのid
 * @param originSubQuestionId 複製元の小問のid
 * @param candidates 追加する候補（先頭から順に追加する）
 * @returns 成功したか・結果のプリント・失敗の理由
 */
export function insertSimilarSubQuestions(
    source: Worksheet,
    problemId: string,
    groupId: string,
    originSubQuestionId: string,
    candidates: readonly Candidate[],
): WorksheetCommandResult {
    const sourceGroup = findGroup(source, problemId, groupId);
    const origin = sourceGroup?.items.find(hasId(originSubQuestionId));
    if (!sourceGroup || !origin) return { ok: false, worksheet: source, code: "NOT_FOUND" };
    if (candidates.length === 0) return { ok: true, worksheet: source };
    if (sourceGroup.items.length + candidates.length > STRUCTURE_LIMITS.subQuestionsPerGroup) {
        return { ok: false, worksheet: source, code: "STRUCTURE_LIMIT_EXCEEDED" };
    }
    const worksheet = structuredClone(source);
    const group = findGroup(worksheet, problemId, groupId)!;
    for (const candidate of candidates) group.items.push(buildSubQuestion(origin, candidate));
    return { ok: true, worksheet: touch(worksheet) };
}

/**
 * 類題を新しい問題として、元の問題の直後へ候補の順に追加する。
 * 指定した本文に数式がない場合は NOT_FOUND を返す。候補が空なら何も変えず成功として返す。
 *
 * @param source 元のプリント（変更しない）
 * @param originProblemId 複製元の問題のid
 * @param contentId 最初の数式を差し替える本文ブロックのid
 * @param candidates 追加する候補
 * @returns 成功したか・結果のプリント・失敗の理由
 */
export function insertSimilarProblems(
    source: Worksheet,
    originProblemId: string,
    contentId: string,
    candidates: readonly Candidate[],
): WorksheetCommandResult {
    const originIndex = source.problems.findIndex(hasId(originProblemId));
    const origin = source.problems[originIndex];
    const target = origin?.contents.find(hasId(contentId));
    if (!origin || !hasMathDocument(target)) return { ok: false, worksheet: source, code: "NOT_FOUND" };
    if (candidates.length === 0) return { ok: true, worksheet: source };
    if (source.problems.length + candidates.length > STRUCTURE_LIMITS.problemsPerWorksheet) {
        return { ok: false, worksheet: source, code: "STRUCTURE_LIMIT_EXCEEDED" };
    }
    const worksheet = structuredClone(source);
    const added: ProblemBlock[] = [];
    for (const candidate of candidates) added.push(buildProblem(origin, contentId, candidate));
    worksheet.problems.splice(originIndex + 1, 0, ...added);
    return { ok: true, worksheet: touch(worksheet) };
}
