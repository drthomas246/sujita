import { fireEvent, render, within } from "@testing-library/react";
import { produce } from "immer";
import { describe, expect, it, vi } from "vitest";
import { createAnswerAreaBlock, createBoxBlock, createRichTextBlock, createSubQuestion, createSubQuestionGroup, createWorksheet } from "../../domain/worksheet/worksheet.defaults";
import "../../styles.css";
import { useEditorStore } from "./editor-store";
import { ProblemCard } from "./ProblemCard";
describe("ProblemCard", (/**
 * 「ProblemCard」に関するテスト条件と検証例をまとめる。
 */
function defineTestSuite1() {
    it("静的な内容と教師用の解説をキーボードで選択でき、装飾グリップを操作要素にしない", (/**
     * 「静的な内容と教師用の解説をキーボードで選択でき、装飾グリップを操作要素にしない」という仕様を操作結果から検証する。
     */
    function runTestCase2() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const secondContent = createRichTextBlock();
        problem.contents.push(secondContent);
        const onSelect = vi.fn();
        const onSelectContent = vi.fn();
        const view = render(<ProblemCard worksheet={worksheet} problem={problem} index={0} displayNumber="1." selected selectedContentId={problem.contents[0]!.id} onSelect={onSelect} onSelectContent={onSelectContent} onCommit={vi.fn()} onMutate={vi.fn()} onAddImage={vi.fn()} onUpdateImage={vi.fn()} assetUrls={new Map()} onToast={vi.fn()}/>);
        const staticContent = view.getByRole("button", { name: "内容を編集" });
        fireEvent.keyDown(staticContent, { key: "Enter" });
        expect(onSelectContent).toHaveBeenLastCalledWith(secondContent.id);
        fireEvent.click(view.getByRole("button", { name: /教師用の解説/u }));
        onSelect.mockClear();
        onSelectContent.mockClear();
        const staticSolution = view.getByRole("button", { name: "教師用の解説を編集" });
        fireEvent.keyDown(staticSolution, { key: " " });
        expect(onSelect).toHaveBeenCalledOnce();
        expect(onSelectContent).toHaveBeenCalledWith(null);
        expect(view.queryByRole("button", { name: "問題を並べ替え" })).not.toBeInTheDocument();
        expect(view.container.querySelector(".drag-handle")).toHaveAttribute("aria-hidden", "true");
    }));
    it("選択中の内容または教師用解説だけにTipTapエディターを生成する", (/**
     * 「選択中の内容または教師用解説だけにTipTapエディターを生成する」という仕様を操作結果から検証する。
     */
    function runTestCase3() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const secondContent = createRichTextBlock();
        problem.contents.push(secondContent);
        const onSelect = vi.fn();
        const onSelectContent = vi.fn();
        const commonProps = {
            worksheet,
            problem,
            index: 0,
            displayNumber: "1.",
            onSelect,
            onSelectContent,
            onCommit: vi.fn(),
            onMutate: vi.fn(),
            onAddImage: vi.fn(),
            onUpdateImage: vi.fn(),
            assetUrls: new Map(),
            onToast: vi.fn(),
        };
        const view = render(<ProblemCard {...commonProps} selected selectedContentId={problem.contents[0]!.id}/>);
        expect(view.container.querySelectorAll(".ProseMirror")).toHaveLength(1);
        expect(view.container.querySelectorAll(".content-card-static")).toHaveLength(1);
        fireEvent.click(view.getByRole("button", { name: /教師用の解説/u }));
        expect(onSelect).toHaveBeenCalledOnce();
        expect(onSelectContent).toHaveBeenLastCalledWith(null);
        expect(view.container.querySelectorAll(".ProseMirror")).toHaveLength(1);
        expect(view.container.querySelector(".solution-editor-static")).toBeInTheDocument();
        view.rerender(<ProblemCard {...commonProps} selected selectedContentId={null}/>);
        expect(view.container.querySelectorAll(".ProseMirror")).toHaveLength(1);
        expect(view.container.querySelectorAll(".content-card-static")).toHaveLength(2);
        expect(view.container.querySelector(".solution-editor-static")).not.toBeInTheDocument();
        view.rerender(<ProblemCard {...commonProps} selected={false} selectedContentId={null}/>);
        expect(view.container.querySelectorAll(".ProseMirror")).toHaveLength(0);
        expect(view.container.querySelectorAll(".content-card-static")).toHaveLength(2);
        expect(view.container.querySelector(".solution-editor-static")).toBeInTheDocument();
    }));
    it("文字入力をWorksheet全体Commandではなく部分Immer更新へ渡す", (/**
     * 「文字入力をWorksheet全体Commandではなく部分Immer更新へ渡す」という仕様を操作結果から検証する。
     */
    function runTestCase4() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const box = createBoxBlock();
        problem.contents = [box];
        const onMutate = vi.fn();
        const view = render(<ProblemCard worksheet={worksheet} problem={problem} index={0} displayNumber="1." selected selectedContentId={box.id} onSelect={vi.fn()} onSelectContent={vi.fn()} onCommit={vi.fn()} onMutate={onMutate} onAddImage={vi.fn()} onUpdateImage={vi.fn()} assetUrls={new Map()} onToast={vi.fn()}/>);
        fireEvent.change(view.getByPlaceholderText("題名（空欄可）"), { target: { value: "重要" } });
        expect(onMutate).toHaveBeenCalledWith("囲み枠の題名", expect.any(Function), { historyGroup: `text:${problem.id}:content:${box.id}:title` });
        const mutation = onMutate.mock.calls.find((/**
         * 画面表示やテスト識別に使う名称が「囲み枠の題名」と一致する最初の要素を検索する。
         *
         * @param callbackInput コールバックの呼び出し元から渡される入力情報
         * @returns 画面表示やテスト識別に使う名称が「囲み枠の題名」と一致する場合はtrue
         */
        function findItem5(callbackInput) {
            let [label] = callbackInput;
            return label === "囲み枠の題名";
        }))?.[1];
        const updated = produce(worksheet, mutation);
        expect(updated.problems[0]?.contents[0]).toMatchObject({ type: "box", title: "重要" });
        expect(updated.problems[0]).not.toBe(worksheet.problems[0]);
    }));
    it("カード見出しで問題から例題へ変更する", (/**
     * 「カード見出しで問題から例題へ変更する」という仕様を操作結果から検証する。
     */
    function runTestCase6() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const onCommit = vi.fn();
        const view = render(<ProblemCard worksheet={worksheet} problem={problem} index={0} displayNumber="1." selected selectedContentId={problem.contents[0]!.id} onSelect={vi.fn()} onSelectContent={vi.fn()} onCommit={onCommit} onMutate={vi.fn()} onAddImage={vi.fn()} onUpdateImage={vi.fn()} assetUrls={new Map()} onToast={vi.fn()}/>);
        fireEvent.change(view.getByRole("combobox", { name: "問題の種類" }), { target: { value: "example" } });
        expect(onCommit).toHaveBeenCalledWith("問題の種類を変更", expect.objectContaining({ problems: [expect.objectContaining({ kind: "example" })] }));
    }));
    it("内容の追加から画像と表を除き、選択中の内容のツールバーには残す", (/**
     * 「内容の追加から画像と表を除き、選択中の内容のツールバーには残す」という仕様を操作結果から検証する。
     */
    function runTestCase7() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const group = createSubQuestionGroup();
        group.items = [group.items[0]!];
        group.items[0]!.answerArea = null;
        problem.contents.push(group);
        const view = render(<ProblemCard worksheet={worksheet} problem={problem} index={0} displayNumber="1." selected selectedContentId={problem.contents[0]!.id} onSelect={vi.fn()} onSelectContent={vi.fn()} onCommit={vi.fn()} onMutate={vi.fn()} onAddImage={vi.fn()} onUpdateImage={vi.fn()} assetUrls={new Map()} onToast={vi.fn()}/>);
        fireEvent.click(view.getByRole("button", { name: "内容を追加" }));
        const addContentMenu = view.container.querySelector<HTMLElement>(".add-content-popover");
        expect(addContentMenu).not.toBeNull();
        expect(within(addContentMenu!).queryByRole("button", { name: "画像" })).not.toBeInTheDocument();
        expect(within(addContentMenu!).queryByRole("button", { name: "表" })).not.toBeInTheDocument();
        expect(within(addContentMenu!).getByRole("button", { name: "めあて" })).toBeInTheDocument();
        expect(view.getAllByRole("button", { name: "画像" })).toHaveLength(1);
        expect(view.getAllByRole("button", { name: "表" })).toHaveLength(1);
        expect(view.container.querySelectorAll(".content-card-static")).toHaveLength(1);
    }));
    it("問題メニューと内容追加メニューを外側の操作で閉じる", (/**
     * 「問題メニューと内容追加メニューを外側の操作で閉じる」という仕様を操作結果から検証する。
     */
    function runTestCase8() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const view = render(<ProblemCard worksheet={worksheet} problem={problem} index={0} displayNumber="1." selected selectedContentId={problem.contents[0]!.id} onSelect={vi.fn()} onSelectContent={vi.fn()} onCommit={vi.fn()} onMutate={vi.fn()} onAddImage={vi.fn()} onUpdateImage={vi.fn()} assetUrls={new Map()} onToast={vi.fn()}/>);
        fireEvent.click(view.getByRole("button", { name: "問題設定" }));
        expect(view.getByRole("button", { name: "問題を複製" })).toBeInTheDocument();
        fireEvent.pointerDown(document.body);
        expect(view.queryByRole("button", { name: "問題を複製" })).not.toBeInTheDocument();
        fireEvent.click(view.getByRole("button", { name: "内容を追加" }));
        expect(view.container.querySelector(".add-content-popover")).toBeInTheDocument();
        fireEvent.pointerDown(document.body);
        expect(view.container.querySelector(".add-content-popover")).not.toBeInTheDocument();
    }));
    it("生徒用解答欄の1つの文章欄で問題色・解答色を選んで数式と表を入力できる", (/**
     * 「生徒用解答欄の1つの文章欄で問題色・解答色を選んで数式と表を入力できる」という仕様を操作結果から検証する。
     */
    function runTestCase9() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const answerArea = createAnswerAreaBlock();
        problem.contents = [answerArea];
        const onCommit = vi.fn();
        const view = render(<ProblemCard worksheet={worksheet} problem={problem} index={0} displayNumber="1." selected selectedContentId={answerArea.id} onSelect={vi.fn()} onSelectContent={vi.fn()} onCommit={onCommit} onMutate={vi.fn()} onAddImage={vi.fn()} onUpdateImage={vi.fn()} assetUrls={new Map()} onToast={vi.fn()}/>);
        const areaEditor = view.container.querySelector<HTMLElement>(".answer-area-editor");
        expect(areaEditor).not.toBeNull();
        const colorSelector = within(areaEditor!).getByRole("combobox", { name: "入力色" });
        expect(colorSelector).toHaveValue("problem");
        fireEvent.change(colorSelector, { target: { value: "answer" } });
        expect(colorSelector).toHaveValue("answer");
        fireEvent.click(within(areaEditor!).getByRole("button", { name: "数式" }));
        expect(view.getByRole("dialog", { name: "数式を入力" })).toBeInTheDocument();
        fireEvent.click(view.getByRole("button", { name: "キャンセル" }));
        fireEvent.click(within(areaEditor!).getByRole("button", { name: "表" }));
        const tableDialog = view.getByRole("dialog", { name: "表を挿入" });
        fireEvent.click(within(tableDialog).getByRole("button", { name: "挿入" }));
        const insertedWorksheet = onCommit.mock.calls.find((/**
         * 画面表示やテスト識別に使う名称が「表を挿入」と一致する最初の要素を検索する。
         *
         * @param callbackInput コールバックの呼び出し元から渡される入力情報
         * @returns 画面表示やテスト識別に使う名称が「表を挿入」と一致する場合はtrue
         */
        function findItem10(callbackInput) {
            let [label] = callbackInput;
            return label === "表を挿入";
        }))?.[1];
        const insertedArea = insertedWorksheet?.problems[0]?.contents[0];
        expect(insertedArea?.type === "answerArea" ? insertedArea.answerArea.document.content.at(-1) : null).toMatchObject({
            type: "richTable",
            attrs: { answerColor: true },
        });
    }));
    it("教師用の解説に数式、画像、表の挿入操作を表示する", (/**
     * 「教師用の解説に数式、画像、表の挿入操作を表示する」という仕様を操作結果から検証する。
     */
    function runTestCase11() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const onCommit = vi.fn();
        const commonProps = {
            worksheet,
            problem,
            index: 0,
            displayNumber: "1.",
            selected: true,
            onSelect: vi.fn(),
            onSelectContent: vi.fn(),
            onCommit,
            onMutate: vi.fn(),
            onAddImage: vi.fn(),
            onUpdateImage: vi.fn(),
            assetUrls: new Map(),
            onToast: vi.fn(),
        };
        const view = render(<ProblemCard {...commonProps} selectedContentId={problem.contents[0]!.id}/>);
        fireEvent.click(view.getByRole("button", { name: /教師用の解説/u }));
        view.rerender(<ProblemCard {...commonProps} selectedContentId={null}/>);
        const solutionEditor = view.container.querySelector<HTMLElement>(".solution-editor");
        expect(solutionEditor).not.toBeNull();
        expect(within(solutionEditor!).getByRole("button", { name: "数式" })).toBeInTheDocument();
        expect(within(solutionEditor!).getByRole("button", { name: "画像" })).toBeInTheDocument();
        expect(within(solutionEditor!).getByRole("button", { name: "表" })).toBeInTheDocument();
        fireEvent.click(within(solutionEditor!).getByRole("button", { name: "数式" }));
        expect(view.getByRole("dialog", { name: "数式を入力" })).toBeInTheDocument();
        fireEvent.click(view.getByRole("button", { name: "キャンセル" }));
        fireEvent.click(within(solutionEditor!).getByRole("button", { name: "画像" }));
        expect(view.getByRole("dialog", { name: "画像を挿入" })).toBeInTheDocument();
        fireEvent.click(view.getByRole("button", { name: "キャンセル" }));
        fireEvent.click(within(solutionEditor!).getByRole("button", { name: "表" }));
        const tableDialog = view.getByRole("dialog", { name: "表を挿入" });
        fireEvent.click(within(tableDialog).getByRole("button", { name: "挿入" }));
        const insertedWorksheet = onCommit.mock.calls.find((/**
         * 画面表示やテスト識別に使う名称が「表を挿入」と一致する最初の要素を検索する。
         *
         * @param callbackInput コールバックの呼び出し元から渡される入力情報
         * @returns 画面表示やテスト識別に使う名称が「表を挿入」と一致する場合はtrue
         */
        function findItem12(callbackInput) {
            let [label] = callbackInput;
            return label === "表を挿入";
        }))?.[1];
        expect(insertedWorksheet?.problems[0]?.solution?.content.at(-1)?.type).toBe("richTable");
    }));
}));

// --------------------
// 類題を作る
// --------------------

/**
 * 文と数式1つを持つ文書を作る。
 *
 * @param latex 数式のLaTeX
 * @returns 文書
 */
function similarMathDoc(latex: string) {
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

describe("ProblemCard 類題を作る", /**
     * 「ProblemCard 類題を作る」に関するテスト条件と検証例をまとめる。
     */
    function defineSimilarSuite() {
    it("類題を挿入すると元に戻す操作1回で挿入前のプリントへ戻る", /**
         * 「類題を挿入すると元に戻す操作1回で挿入前のプリントへ戻る」という仕様を操作結果から検証する。
         */
        function testInsertIsOneUndoStep() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const group = createSubQuestionGroup();
        group.items = [createSubQuestion(), createSubQuestion()];
        group.items[0]!.content = similarMathDoc("3x+5=11");
        problem.contents = [group];
        useEditorStore.getState().clear();
        useEditorStore.getState().initialize(worksheet);
        const before = structuredClone(useEditorStore.getState().worksheet!);
        const view = render(<ProblemCard worksheet={worksheet} problem={problem} index={0} displayNumber="1." selected selectedContentId={group.id} onSelect={vi.fn()} onSelectContent={vi.fn()} onCommit={useEditorStore.getState().commit} onMutate={vi.fn()} onAddImage={vi.fn()} onUpdateImage={vi.fn()} assetUrls={new Map()} onToast={vi.fn()}/>);
        fireEvent.click(view.getAllByRole("button", { name: "類題を作る" })[0]!);
        expect(view.getByText(/一次方程式として認識しました/)).toBeInTheDocument();
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        fireEvent.click(view.getByRole("button", { name: "挿入" }));
        const inserted = useEditorStore.getState().worksheet!.problems[0]!.contents[0]!;
        expect(inserted.type === "subQuestionGroup" && inserted.items.length).toBe(5);
        expect(view.queryByRole("dialog")).not.toBeInTheDocument();
        useEditorStore.getState().undo();
        expect(useEditorStore.getState().worksheet!.problems).toEqual(before.problems);
    });

    it("小問のない問題では数式を含む本文ブロックにだけ類題ボタンを出す", /**
         * 「小問のない問題では数式を含む本文ブロックにだけ類題ボタンを出す」という仕様を操作結果から検証する。
         */
        function testContentButton() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const withMath = createRichTextBlock();
        withMath.document = similarMathDoc("3x+5=11");
        problem.contents = [withMath];
        const view = render(<ProblemCard worksheet={worksheet} problem={problem} index={0} displayNumber="1." selected selectedContentId={withMath.id} onSelect={vi.fn()} onSelectContent={vi.fn()} onCommit={vi.fn()} onMutate={vi.fn()} onAddImage={vi.fn()} onUpdateImage={vi.fn()} assetUrls={new Map()} onToast={vi.fn()}/>);
        expect(view.getByRole("button", { name: "類題を作る" })).toBeInTheDocument();
        view.unmount();
        const plain = createRichTextBlock();
        problem.contents = [plain];
        const plainView = render(<ProblemCard worksheet={worksheet} problem={problem} index={0} displayNumber="1." selected selectedContentId={plain.id} onSelect={vi.fn()} onSelectContent={vi.fn()} onCommit={vi.fn()} onMutate={vi.fn()} onAddImage={vi.fn()} onUpdateImage={vi.fn()} assetUrls={new Map()} onToast={vi.fn()}/>);
        expect(plainView.queryByRole("button", { name: "類題を作る" })).not.toBeInTheDocument();
    });

    it("本文ブロックの類題は新しい問題として元の問題の直後に追加される", /**
         * 「本文ブロックの類題は新しい問題として元の問題の直後に追加される」という仕様を操作結果から検証する。
         */
        function testContentInsert() {
        const worksheet = createWorksheet();
        const problem = worksheet.problems[0]!;
        const block = createRichTextBlock();
        block.document = similarMathDoc("3x+5=11");
        problem.contents = [block];
        useEditorStore.getState().clear();
        useEditorStore.getState().initialize(worksheet);
        const view = render(<ProblemCard worksheet={worksheet} problem={problem} index={0} displayNumber="1." selected selectedContentId={block.id} onSelect={vi.fn()} onSelectContent={vi.fn()} onCommit={useEditorStore.getState().commit} onMutate={vi.fn()} onAddImage={vi.fn()} onUpdateImage={vi.fn()} assetUrls={new Map()} onToast={vi.fn()}/>);
        fireEvent.click(view.getByRole("button", { name: "類題を作る" }));
        fireEvent.click(view.getByRole("button", { name: "生成" }));
        fireEvent.click(view.getByRole("button", { name: "挿入" }));
        expect(useEditorStore.getState().worksheet!.problems).toHaveLength(4);
        useEditorStore.getState().undo();
        expect(useEditorStore.getState().worksheet!.problems).toHaveLength(1);
    });
});
