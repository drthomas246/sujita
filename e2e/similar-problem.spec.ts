import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

// 類題の元にする小問へ入れる文と数式
const ORIGIN_TEXT = "次の方程式を解きなさい。";
const ORIGIN_LATEX = "3x+5=11";
// 元の小問の本文に解答色で書き込む古い答え（編集画面は答えを本文の解答色の文字として保存する）
const ORIGIN_ANSWER = "答えx=2";

/**
 * 一覧から新規プリントを作成し、編集画面が操作可能になるまで待機する。
 *
 * @param page ブラウザー操作に使うPlaywrightページ
 * @returns 編集画面が操作可能になったときに解決するPromise
 */
async function openNewWorksheet(page: Page): Promise<void> {
    await page.goto("/");
    await page.getByRole("button", { name: "新しいプリント" }).first().click();
    await expect(page).toHaveURL(/\/worksheets\/[^/]+$/u);
    await expect(page.getByRole("textbox", { name: "プリント題名" })).toBeVisible();
}

/**
 * 最初の問題へ小問グループを追加し、最初の小問に文と数式、解答色の古い答えを入力する。
 *
 * @param page ブラウザー操作に使うPlaywrightページ
 * @returns 小問の入力が終わったときに解決するPromise
 */
async function prepareOriginSubQuestion(page: Page): Promise<void> {
    await page.getByRole("button", { name: "内容を追加" }).first().click();
    await page.locator(".add-content-popover").getByRole("button", { name: "小問" }).click();
    const editor = page.locator(".subquestion-card .ProseMirror").first();
    await editor.click();
    await page.keyboard.type(ORIGIN_TEXT);
    await page.getByRole("button", { name: "数式", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "数式を入力" });
    await expect(dialog).toBeVisible();
    await dialog.locator("math-field").evaluate(setMathFieldValue, ORIGIN_LATEX);
    await dialog.getByRole("button", { name: "挿入", exact: true }).click();
    await expect(dialog).toBeHidden();
    // 古い答えを打ち込み、その文字だけを選んで解答色にする
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(ORIGIN_ANSWER);
    await expect(editor).toContainText(ORIGIN_ANSWER);
    // キー操作が速すぎると選択が取りこぼされるため、1文字ずつ選択が伸びたのを確かめて進む
    for (let length = 1; length <= ORIGIN_ANSWER.length; length += 1) {
        await page.keyboard.press("Shift+ArrowLeft");
        await page.waitForFunction(isSelectedText, ORIGIN_ANSWER.slice(-length));
    }
    await page.locator(".subquestion-card").first().getByLabel("入力色").first().selectOption("answer");
    await expect(editor.locator("span.answer-color").first()).toContainText(ORIGIN_ANSWER);
}

/**
 * ブラウザー上で選択中の文字が、期待した文字と一致するかを調べる。
 *
 * @param expected 期待する選択中の文字
 * @returns 一致すればtrue
 */
function isSelectedText(expected: string): boolean {
    return window.getSelection()?.toString() === expected;
}

/**
 * MathLive の入力欄へ LaTeX を直接設定し、アプリが入力として受け取れるよう input を発火する。
 *
 * @param element math-field 要素
 * @param latex 設定する LaTeX
 */
function setMathFieldValue(element: Element, latex: string): void {
    const field = element as HTMLElement & { value: string };
    field.value = latex;
    field.dispatchEvent(new Event("input", { bubbles: true }));
}

test("小問から類題を3問挿入し、解答付きプレビューとPDF出力まで通る", (/**
 * 小問から類題を3問挿入し、解答付きプレビューとPDF出力まで通ることを実ブラウザーで検証する。
 *
 * @param page Playwrightが提供するブラウザーページ
 * @returns テスト内の操作と検証が完了したときに解決するPromise
 */
async function similarProblemFlow({ page }) {
    test.setTimeout(90000);
    await openNewWorksheet(page);
    await prepareOriginSubQuestion(page);

    const countBefore = await page.locator(".subquestion-card").count();
    await page.getByRole("button", { name: "類題を作る" }).first().click();
    const similar = page.getByRole("dialog", { name: "類題を作る" });
    await expect(similar).toBeVisible();
    await expect(similar.getByText("一次方程式として認識しました")).toBeVisible();

    // 無料版は1回3問まで
    await similar.getByLabel("個数").selectOption("3");
    await similar.getByRole("button", { name: "生成" }).click();
    await expect(similar.getByTestId("similar-candidate")).toHaveCount(3);
    await similar.getByRole("button", { name: "挿入" }).click();
    await expect(similar).toBeHidden();

    // 小問が3つ増える
    await expect(page.locator(".subquestion-card")).toHaveCount(countBefore + 3);

    // 類題の小問の本文に、元の解答色の答えが残らない
    const cards = page.locator(".subquestion-card");
    for (let index = 1; index <= 3; index += 1) await expect(cards.nth(index)).not.toContainText("答え");

    // 解答付きプレビューに答えが出て、古い答えは元の小問の1か所だけに出る
    await page.getByLabel("プレビューモード").selectOption("withAnswers");
    const previewPages = page.locator(".preview-pane .preview-pages");
    await expect(previewPages).toContainText(/x\s*=\s*-?\d+/u);
    await expect(previewPages).toContainText("答え");
    const previewText = await previewPages.innerText();
    expect(previewText.split("答え").length - 1).toBe(1);

    // PDF出力が成功する
    await page.getByRole("button", { name: "PDF出力" }).click();
    const pdfDialog = page.getByRole("dialog", { name: "PDF出力" });
    await expect(pdfDialog).toBeVisible();
    const downloadButton = pdfDialog.getByRole("button", { name: "PDFをダウンロード" });
    await expect(downloadButton).toBeEnabled({ timeout: 30000 });
    const downloadPromise = page.waitForEvent("download", { timeout: 45000 });
    await downloadButton.click();
    const download = await downloadPromise;
    const downloadPath = await download.path();
    if (!downloadPath) throw new Error("生成したPDFの一時ファイルを取得できませんでした");
    const pdfBytes = await readFile(downloadPath);
    expect(download.suggestedFilename()).toMatch(/\.pdf$/u);
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
}));
