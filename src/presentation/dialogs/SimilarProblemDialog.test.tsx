import { fireEvent, render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PAID_FEATURE_NOTICE, type LicenseState } from "../../application/feature-gate/feature-gate";
import { STRUCTURE_LIMITS } from "../../domain/worksheet/structure-limits";
import type { SubQuestionGroupBlock, Worksheet } from "../../domain/worksheet/worksheet";
import type { WorksheetCommandResult } from "../../domain/worksheet/worksheet.commands";
import { createSubQuestion, createSubQuestionGroup, createWorksheet } from "../../domain/worksheet/worksheet.defaults";
import { SimilarProblemDialog, type SimilarProblemOrigin } from "./SimilarProblemDialog";

// --------------------
// 型の判定を差し替える仕組み
// --------------------

const detectFlags = vi.hoisted(/**
 * 判定の差し替えフラグを作る。
 *
 * @returns フラグ
 */
function createDetectFlags() {
    return { ambiguous: false };
});

vi.mock("../../domain/similar-problem/detect", /**
 * 型の判定を、必要なテストだけ「複数候補」に差し替える。
 *
 * @param importOriginal 元のモジュールを読む関数
 * @returns 差し替え後のモジュール
 */
async function mockDetect(importOriginal: () => Promise<typeof import("../../domain/similar-problem/detect")>) {
    const actual = await importOriginal();
    return {
        ...actual,
        detectProblemType: /**
         * 通常は元の判定を返し、フラグが立っているときは因数分解の候補を足して複数候補にする。
         *
         * @param latex 判定する数式
         * @param text 周りの文
         * @returns 判定結果
         */
        function detectWithFlag(latex: string, text: string) {
            const result = actual.detectProblemType(latex, text);
            const extra = actual.detectProblemType("x^2-9", "");
            if (!detectFlags.ambiguous || result.status !== "detected" || extra.status !== "detected") return result;
            return { status: "detected" as const, options: [...result.options, ...extra.options] };
        },
    };
});

// --------------------
// テスト用の部品
// --------------------

/**
 * 文と数式1つを持つ文書を作る。
 *
 * @param latex 数式のLaTeX
 * @param text 数式の前に置く文
 * @returns 文書
 */
function mathDoc(latex: string, text: string) {
    return {
        type: "doc" as const,
        content: [
            {
                type: "paragraph" as const,
                attrs: { textAlign: "left" as const },
                content: [
                    { type: "text" as const, text },
                    { type: "inlineMath" as const, attrs: { latex, textSize: "large" as const } },
                ],
            },
        ],
    };
}

/**
 * 小問を1つ持つプリントを作る。
 *
 * @param latex 小問の数式
 * @param text 小問の文
 * @param extraItems 同じグループに足す空の小問の数
 * @returns プリントと起点
 */
function makeWorksheet(latex: string, text: string, extraItems = 0): { worksheet: Worksheet; origin: SimilarProblemOrigin } {
    const worksheet = createWorksheet();
    const problem = worksheet.problems[0]!;
    const group: SubQuestionGroupBlock = createSubQuestionGroup();
    group.items = [createSubQuestion()];
    group.items[0]!.content = mathDoc(latex, text);
    for (let index = 0; index < extraItems; index += 1) group.items.push(createSubQuestion());
    problem.contents = [group];
    return { worksheet, origin: { kind: "subQuestion", problemId: problem.id, groupId: group.id, subQuestionId: group.items[0]!.id } };
}

/**
 * ダイアログを描画する。
 *
 * @param options 数式・文・ライセンスなど
 * @returns 描画結果と、各操作の関数
 */
function renderDialog(options: { latex?: string; text?: string; license?: LicenseState; extraItems?: number } = {}) {
    const { worksheet, origin } = makeWorksheet(options.latex ?? "3x+5=11", options.text ?? "次の方程式を解きなさい。", options.extraItems);
    const onInsert = vi.fn<(label: string, result: WorksheetCommandResult) => void>();
    const onClose = vi.fn();
    /**
     * テスト用のプリントを返す。
     *
     * @returns プリント
     */
    function getWorksheet(): Worksheet {
        return worksheet;
    }
    const view = render(<SimilarProblemDialog origin={origin} getWorksheet={getWorksheet} onInsert={onInsert} onClose={onClose} license={options.license ?? "free"} initialSeed={1000}/>);
    return { view, worksheet, origin, onInsert, onClose };
}

/**
 * 候補の行の文字を取り出す。
 *
 * @param rows 候補の行
 * @returns 各行の文字
 */
function candidateTexts(rows: HTMLElement[]): Array<string | null> {
    const texts: Array<string | null> = [];
    for (const row of rows) texts.push(row.textContent);
    return texts;
}

/**
 * 挿入結果の小問グループから、各小問の答えのLaTeXを取り出す。
 *
 * @param result onInsert に渡された挿入結果
 * @returns 答えのLaTeXの並び（元の小問は除く）
 */
function insertedAnswers(result: WorksheetCommandResult): string[] {
    const group = result.worksheet.problems[0]!.contents[0] as SubQuestionGroupBlock;
    const answers: string[] = [];
    for (const item of group.items.slice(1)) {
        const paragraph = item.answerContent.content[0] as { content?: Array<{ attrs?: { latex?: string } }> } | undefined;
        answers.push(paragraph?.content?.[0]?.attrs?.latex ?? "");
    }
    return answers;
}

/**
 * 答えのLaTeXが分数を含むかを調べる。
 *
 * @param answer 答えのLaTeX
 * @returns 分数を含めばtrue
 */
function hasFraction(answer: string): boolean {
    return answer.includes("\\frac");
}

// --------------------
// テスト
// --------------------

describe("SimilarProblemDialog", /**
     * 「SimilarProblemDialog」に関するテスト条件と検証例をまとめる。
     */
    function defineSuite() {
    it("判定した型を表示し、答え付きの候補を無料版の上限まで生成する", /**
         * 「判定した型を表示し、答え付きの候補を無料版の上限まで生成する」という仕様を操作結果から検証する。
         */
        function testGenerate() {
        const { view } = renderDialog();
        expect(view.getByText(/一次方程式として認識しました/)).toBeInTheDocument();
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        expect(view.getAllByTestId("similar-candidate")).toHaveLength(3);
        expect(view.getByRole("combobox", { name: "個数" })).toHaveValue("3");
    });

    it("無料版では標準・発展を無効にし、有料版の案内を出す", /**
         * 「無料版では標準・発展を無効にし、有料版の案内を出す」という仕様を操作結果から検証する。
         */
        function testFreeDifficulty() {
        const { view } = renderDialog({ license: "free" });
        expect(view.getByLabelText("基礎")).toBeEnabled();
        expect(view.getByLabelText("標準")).toBeDisabled();
        expect(view.getByLabelText("発展")).toBeDisabled();
        expect(view.getAllByText(PAID_FEATURE_NOTICE).length).toBeGreaterThan(0);
    });

    it("無料版では数の範囲と答えの条件を変えられず、有料版の案内を添える", /**
         * 「無料版では数の範囲と答えの条件を変えられず、有料版の案内を添える」という仕様を操作結果から検証する。
         */
        function testFreeAdjustLocked() {
        const { view } = renderDialog({ license: "free" });
        for (const name of ["係数の絶対値", "定数項の絶対値"]) {
            expect(view.getByLabelText(`${name}の最小`)).toBeDisabled();
            expect(view.getByLabelText(`${name}の最大`)).toBeDisabled();
        }
        expect(view.getByLabelText("答えを正の数にする")).toBeDisabled();
        expect(view.getByText(/数の範囲と答えの条件の調整は/)).toHaveTextContent(PAID_FEATURE_NOTICE);
        // 既定の範囲のままなら無料版でも生成できる
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        expect(view.getAllByTestId("similar-candidate")).toHaveLength(3);
    });

    it("有料版では数の範囲と答えの条件を変えられ、調整の案内を出さない", /**
         * 「有料版では数の範囲と答えの条件を変えられ、調整の案内を出さない」という仕様を操作結果から検証する。
         */
        function testPaidAdjustEnabled() {
        const { view } = renderDialog({ license: "paid" });
        expect(view.getByLabelText("係数の絶対値の最小")).toBeEnabled();
        expect(view.getByLabelText("係数の絶対値の最大")).toBeEnabled();
        expect(view.getByLabelText("答えを正の数にする")).toBeEnabled();
        expect(view.queryByText(/数の範囲と答えの条件の調整は/)).not.toBeInTheDocument();
    });

    it("無料版で作れる数が足りないときは、変えられない範囲の見直しを勧めない", /**
         * 「無料版で作れる数が足りないときは、変えられない範囲の見直しを勧めない」という仕様を操作結果から検証する。
         */
        function testFreeShortageMessage() {
        const { view } = renderDialog({ latex: "x+x=2", license: "free" });
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        const shortage = view.getByText(/問しか作れませんでした/);
        expect(shortage).not.toHaveTextContent(/範囲/);
    });

    it("A/B版を表示するが常に無効にし、有料版でも案内を添える", /**
         * 「A/B版を表示するが常に無効にし、有料版でも案内を添える」という仕様を操作結果から検証する。
         */
        function testAbVersion() {
        const { view } = renderDialog({ license: "paid" });
        expect(view.getByLabelText("A/B版")).toBeDisabled();
        expect(view.getAllByText(PAID_FEATURE_NOTICE).length).toBeGreaterThan(0);
        expect(view.getByLabelText("標準")).toBeEnabled();
    });

    it("有料版では個数を30まで選べる", /**
         * 「有料版では個数を30まで選べる」という仕様を操作結果から検証する。
         */
        function testPaidCount() {
        const { view } = renderDialog({ license: "paid" });
        const options = within(view.getByRole("combobox", { name: "個数" })).getAllByRole("option");
        expect(options).toHaveLength(30);
        expect(view.getByRole("combobox", { name: "個数" })).toHaveValue("6");
    });

    it("無料版の個数は3までで、理由と有料版の案内を表示する", /**
         * 「無料版の個数は3までで、理由と有料版の案内を表示する」という仕様を操作結果から検証する。
         */
        function testFreeCount() {
        const { view } = renderDialog({ license: "free" });
        expect(within(view.getByRole("combobox", { name: "個数" })).getAllByRole("option")).toHaveLength(3);
        expect(view.getByText(/無料版の上限は3問です/)).toBeInTheDocument();
    });

    it("未対応の式では理由を出し、生成を無効にする", /**
         * 「未対応の式では理由を出し、生成を無効にする」という仕様を操作結果から検証する。
         */
        function testUnsupported() {
        const { view } = renderDialog({ latex: "x^3+1=0" });
        expect(view.getByText(/この形はまだ類題を作れません/)).toBeInTheDocument();
        expect(view.getByRole("button", { name: "生成" })).toBeDisabled();
    });

    it("小問グループの残り枠が小さいと個数を制限し、理由を表示する", /**
         * 「小問グループの残り枠が小さいと個数を制限し、理由を表示する」という仕様を操作結果から検証する。
         */
        function testCapacity() {
        const { view } = renderDialog({ license: "paid", extraItems: STRUCTURE_LIMITS.subQuestionsPerGroup - 3 });
        expect(within(view.getByRole("combobox", { name: "個数" })).getAllByRole("option")).toHaveLength(2);
        expect(view.getByText(/プリントの上限のため、あと2問まで/)).toBeInTheDocument();
    });

    it("残り枠が0なら挿入を無効にして理由を表示する", /**
         * 「残り枠が0なら挿入を無効にして理由を表示する」という仕様を操作結果から検証する。
         */
        function testNoCapacity() {
        const { view } = renderDialog({ license: "paid", extraItems: STRUCTURE_LIMITS.subQuestionsPerGroup - 1 });
        expect(view.getByText(/これ以上追加できません/)).toBeInTheDocument();
        expect(view.getByRole("button", { name: "挿入" })).toBeDisabled();
        expect(view.getByRole("button", { name: "生成" })).toBeDisabled();
    });

    it("難易度を変えると範囲が既定へ戻り、範囲の矛盾は理由を出して生成を無効にする", /**
         * 「難易度を変えると範囲が既定へ戻り、範囲の矛盾は理由を出して生成を無効にする」という仕様を操作結果から検証する。
         */
        function testRanges() {
        const { view } = renderDialog({ license: "paid" });
        fireEvent.change(view.getByLabelText("係数の絶対値の最大"), { target: { value: "2" } });
        fireEvent.change(view.getByLabelText("係数の絶対値の最小"), { target: { value: "5" } });
        expect(view.getByText(/最小値が最大値以下/)).toBeInTheDocument();
        expect(view.getByRole("button", { name: "生成" })).toBeDisabled();
        fireEvent.click(view.getByLabelText("標準"));
        expect(view.queryByText(/最小値が最大値以下/)).not.toBeInTheDocument();
        expect((view.getByLabelText("係数の絶対値の最大") as HTMLInputElement).value).not.toBe("2");
        expect(view.getByRole("button", { name: "生成" })).toBeEnabled();
    });

    it("作れる数が足りないときは件数と追加生成を表示し、0件でも空の一覧にしない", /**
         * 「作れる数が足りないときは件数と追加生成を表示し、0件でも空の一覧にしない」という仕様を操作結果から検証する。
         */
        function testShortage() {
        const { view } = renderDialog({ license: "paid" });
        // 係数・定数の範囲を1だけにして、重複除去で3問に届かないようにする
        for (const name of ["係数の絶対値", "定数項の絶対値"]) {
            fireEvent.change(view.getByLabelText(`${name}の最小`), { target: { value: "1" } });
            fireEvent.change(view.getByLabelText(`${name}の最大`), { target: { value: "1" } });
        }
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        expect(view.getByText(/問しか作れませんでした/)).toBeInTheDocument();
        expect(view.getByText(/難易度や範囲が/)).toBeInTheDocument();
        expect(view.getByRole("button", { name: "追加で生成" })).toBeInTheDocument();
    });

    it("除外した候補は一覧から消え、作り直しは同じ問題を出さない", /**
         * 「除外した候補は一覧から消え、作り直しは同じ問題を出さない」という仕様を操作結果から検証する。
         */
        function testExcludeRegenerate() {
        const { view } = renderDialog({ license: "free" });
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        const before = candidateTexts(view.getAllByTestId("similar-candidate"));
        fireEvent.click(within(view.getAllByTestId("similar-candidate")[0]!).getByRole("button", { name: "作り直す" }));
        const after = candidateTexts(view.getAllByTestId("similar-candidate"));
        expect(after).toHaveLength(3);
        expect(after[0]).not.toBe(before[0]);
        expect(after.slice(1)).toEqual(before.slice(1));
        fireEvent.click(within(view.getAllByTestId("similar-candidate")[1]!).getByRole("button", { name: "除外" }));
        expect(view.getAllByTestId("similar-candidate")).toHaveLength(2);
    });

    it("挿入は onInsert を1回だけ呼び、除外していない候補だけを入れる", /**
         * 「挿入は onInsert を1回だけ呼び、除外していない候補だけを入れる」という仕様を操作結果から検証する。
         */
        function testInsert() {
        const { view, onInsert, onClose } = renderDialog({ license: "free" });
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        fireEvent.click(within(view.getAllByTestId("similar-candidate")[0]!).getByRole("button", { name: "除外" }));
        fireEvent.click(view.getByRole("button", { name: "挿入" }));
        expect(onInsert).toHaveBeenCalledTimes(1);
        const [label, result] = onInsert.mock.calls[0]!;
        expect(label).toBe("類題を挿入");
        expect(result.ok).toBe(true);
        const group = result.worksheet.problems[0]!.contents[0] as SubQuestionGroupBlock;
        expect(group.items).toHaveLength(3);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("挿入に失敗したら理由を表示し、閉じない", /**
         * 「挿入に失敗したら理由を表示し、閉じない」という仕様を操作結果から検証する。
         */
        function testInsertFailure() {
        const { view, worksheet, onInsert, onClose } = renderDialog({ license: "free" });
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        // 生成後にプリントの小問が消えた状況を作る
        (worksheet.problems[0]!.contents[0] as SubQuestionGroupBlock).items.shift();
        fireEvent.click(view.getByRole("button", { name: "挿入" }));
        expect(onInsert).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        expect(view.getByRole("alert")).toHaveTextContent(/挿入できませんでした/);
    });
    it("新しい問題を選ぶと、小問の類題を入れた問題を1つ、元の問題の直後へ挿入する", /**
         * 「新しい問題を選ぶと、小問の類題を入れた問題を1つ、元の問題の直後へ挿入する」という仕様を操作結果から検証する。
         */
        function testInsertAsProblem() {
        const { view, onInsert } = renderDialog({ license: "free" });
        fireEvent.click(view.getByLabelText("新しい問題"));
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        fireEvent.click(view.getByRole("button", { name: "挿入" }));
        expect(onInsert).toHaveBeenCalledTimes(1);
        const [label, result] = onInsert.mock.calls[0]!;
        expect(label).toBe("類題を挿入");
        expect(result.ok).toBe(true);
        expect(result.worksheet.problems).toHaveLength(2);
    });

    it("出力先を変えると個数の選択肢が変わる", /**
         * 「出力先を変えると個数の選択肢が変わる」という仕様を操作結果から検証する。
         */
        function testDestinationChangesCount() {
        const { view } = renderDialog({ license: "paid", extraItems: STRUCTURE_LIMITS.subQuestionsPerGroup - 3 });
        expect(within(view.getByRole("combobox", { name: "個数" })).getAllByRole("option")).toHaveLength(2);
        fireEvent.click(view.getByLabelText("新しい問題"));
        expect(within(view.getByRole("combobox", { name: "個数" })).getAllByRole("option")).toHaveLength(30);
    });

    it("追加で生成を押すと、足りない分が補われて不足の表示が消える", /**
         * 「追加で生成を押すと、足りない分が補われて不足の表示が消える」という仕様を操作結果から検証する。
         */
        function testGenerateMore() {
        const { view } = renderDialog({ license: "paid" });
        fireEvent.change(view.getByRole("combobox", { name: "個数" }), { target: { value: "3" } });
        const narrow = ["係数の絶対値", "定数項の絶対値"];
        for (const name of narrow) {
            fireEvent.change(view.getByLabelText(`${name}の最小`), { target: { value: "1" } });
            fireEvent.change(view.getByLabelText(`${name}の最大`), { target: { value: "1" } });
        }
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        expect(view.queryAllByTestId("similar-candidate").length).toBeLessThan(3);
        expect(view.getByText(/問しか作れませんでした/)).toBeInTheDocument();
        // 範囲を広げると不足の表示は消え、追加生成で個数まで埋まる
        for (const name of narrow) fireEvent.change(view.getByLabelText(`${name}の最大`), { target: { value: "9" } });
        expect(view.queryByText(/問しか作れませんでした/)).not.toBeInTheDocument();
        fireEvent.click(view.getByRole("button", { name: "追加で生成" }));
        expect(view.getAllByTestId("similar-candidate")).toHaveLength(3);
        expect(view.queryByRole("button", { name: "追加で生成" })).not.toBeInTheDocument();
    });

    it("1問も作れないときは「0問しか作れませんでした」と追加で生成を出す", /**
         * 「1問も作れないときは「0問しか作れませんでした」と追加で生成を出す」という仕様を操作結果から検証する。
         */
        function testZeroCandidates() {
        const { view } = renderDialog({ license: "paid" });
        for (const name of ["係数の絶対値", "定数項の絶対値"]) {
            fireEvent.change(view.getByLabelText(`${name}の最小`), { target: { value: "99999" } });
            fireEvent.change(view.getByLabelText(`${name}の最大`), { target: { value: "99999" } });
        }
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        expect(view.queryAllByTestId("similar-candidate")).toHaveLength(0);
        expect(view.getByText(/0問しか作れませんでした/)).toBeInTheDocument();
        expect(view.getByRole("button", { name: "追加で生成" })).toBeInTheDocument();
    });

    it("個数を変えると不足の表示を消す", /**
         * 「個数を変えると不足の表示を消す」という仕様を操作結果から検証する。
         */
        function testShortageResetOnCountChange() {
        const { view } = renderDialog({ license: "paid" });
        for (const name of ["係数の絶対値", "定数項の絶対値"]) {
            fireEvent.change(view.getByLabelText(`${name}の最小`), { target: { value: "99999" } });
            fireEvent.change(view.getByLabelText(`${name}の最大`), { target: { value: "99999" } });
        }
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        expect(view.getByText(/0問しか作れませんでした/)).toBeInTheDocument();
        fireEvent.change(view.getByRole("combobox", { name: "個数" }), { target: { value: "2" } });
        expect(view.queryByText(/問しか作れませんでした/)).not.toBeInTheDocument();
    });

    it("型の選択を切り替えると候補を破棄し、範囲をその型の既定へ戻す", /**
         * 「型の選択を切り替えると候補を破棄し、範囲をその型の既定へ戻す」という仕様を操作結果から検証する。
         */
        function testTypePickerReset() {
        detectFlags.ambiguous = true;
        try {
            const { view } = renderDialog({ license: "free" });
            fireEvent.click(view.getByRole("button", { name: "生成" }));
            expect(view.getAllByTestId("similar-candidate")).toHaveLength(3);
            fireEvent.change(view.getByRole("combobox", { name: "型を選ぶ" }), { target: { value: "1" } });
            expect(view.queryAllByTestId("similar-candidate")).toHaveLength(0);
            expect(view.getByText(/因数分解として認識しました/)).toBeInTheDocument();
        } finally {
            detectFlags.ambiguous = false;
        }
    });

    it("答えの条件は生成で効くものだけを出し、正の数を選ぶと答えが正になる", /**
         * 「答えの条件は生成で効くものだけを出し、正の数を選ぶと答えが正になる」という仕様を操作結果から検証する。
         */
        function testConditions() {
        const { view, onInsert } = renderDialog({ license: "paid" });
        fireEvent.change(view.getByRole("combobox", { name: "個数" }), { target: { value: "3" } });
        expect(view.queryByLabelText("答えを整数にする")).not.toBeInTheDocument();
        expect(view.queryByLabelText("答えに分数を許す")).not.toBeInTheDocument();
        const positive = view.getByLabelText("答えを正の数にする");
        expect(positive).not.toBeChecked();
        fireEvent.click(positive);
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        fireEvent.click(view.getByRole("button", { name: "挿入" }));
        const answers = insertedAnswers(onInsert.mock.calls[0]![1]);
        expect(answers).toHaveLength(3);
        for (const answer of answers) expect(answer).toMatch(/^x=\d+$/u);
    });

    it("発展では分数の答えを既定で許し、外すと整数だけになる", /**
         * 「発展では分数の答えを既定で許し、外すと整数だけになる」という仕様を操作結果から検証する。
         */
        function testAdvancedFraction() {
        const first = renderDialog({ license: "paid" });
        fireEvent.click(first.view.getByLabelText("発展"));
        const allowFraction = first.view.getByLabelText("答えに分数を許す");
        expect(allowFraction).toBeChecked();
        fireEvent.change(first.view.getByRole("combobox", { name: "個数" }), { target: { value: "10" } });
        fireEvent.click(first.view.getByRole("button", { name: "生成" }));
        fireEvent.click(first.view.getByRole("button", { name: "挿入" }));
        expect(insertedAnswers(first.onInsert.mock.calls[0]![1]).some(hasFraction)).toBe(true);
        first.view.unmount();

        const second = renderDialog({ license: "paid" });
        fireEvent.click(second.view.getByLabelText("発展"));
        fireEvent.click(second.view.getByLabelText("答えに分数を許す"));
        fireEvent.change(second.view.getByRole("combobox", { name: "個数" }), { target: { value: "10" } });
        fireEvent.click(second.view.getByRole("button", { name: "生成" }));
        fireEvent.click(second.view.getByRole("button", { name: "挿入" }));
        const answers = insertedAnswers(second.onInsert.mock.calls[0]![1]);
        expect(answers.length).toBeGreaterThan(0);
        expect(answers.some(hasFraction)).toBe(false);
    });

    it("答えの条件を読まない型では条件の欄を出さない", /**
         * 「答えの条件を読まない型では条件の欄を出さない」という仕様を操作結果から検証する。
         */
        function testNoConditions() {
        const { view } = renderDialog({ latex: "(-3)\\times4-6\\div(-2)", text: "次の計算をしなさい。" });
        expect(view.getByText(/正負の数の四則として認識しました/)).toBeInTheDocument();
        expect(view.queryByText("条件")).not.toBeInTheDocument();
        expect(view.queryByRole("checkbox")).not.toBeInTheDocument();
    });
});
