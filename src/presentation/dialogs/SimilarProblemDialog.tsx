import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { canUse, currentLicenseState, PAID_FEATURE_NOTICE, similarProblemLimit, type LicenseState } from "../../application/feature-gate/feature-gate";
import { findFirstMath } from "../../application/similar-problem/replace-math";
import { detectProblemType, type DetectOption } from "../../domain/similar-problem/detect";
import { generateVariants } from "../../domain/similar-problem/generate-variants";
import type { AnswerCondition, Candidate, Difficulty, ParameterRange } from "../../domain/similar-problem/problem-type";
import { STRUCTURE_LIMITS } from "../../domain/worksheet/structure-limits";
import { insertSimilarProblems, insertSimilarSubQuestions, insertSimilarSubQuestionsAsProblem, remainingProblemCapacity, remainingSubQuestionCapacity } from "../../domain/worksheet/similar-problem-commands";
import type { Worksheet } from "../../domain/worksheet/worksheet";
import type { WorksheetCommandResult } from "../../domain/worksheet/worksheet.commands";
import { ManualContextLink } from "../components/ManualContextLink";
import { MathFormula } from "../components/MathFormula";
import { Modal } from "../components/Modal";

// --------------------
// 型定義
// --------------------

/** 類題の元になる場所。小問か、小問を持たない問題の本文ブロック */
export type SimilarProblemOrigin =
    | { kind: "subQuestion"; problemId: string; groupId: string; subQuestionId: string }
    | { kind: "problemContent"; problemId: string; contentId: string };

/** 挿入先の種類 */
type Destination = "afterSubQuestion" | "newProblem";

/** 範囲の入力欄の値。入力途中を許すため文字列で持つ */
type RangeDraft = { min: string; max: string };

/** 範囲の入力の検証結果 */
type RangeValidation = { ok: true; parameters: ParameterRange[] } | { ok: false; message: string };

/** 小問・問題として挿入する前の候補。一覧での識別に key を使う */
type ListedCandidate = Candidate;

// --------------------
// 定数
// --------------------

/** 個数の既定値の上限 */
const DEFAULT_COUNT = 6;

/** 難易度の選択肢 */
const DIFFICULTY_OPTIONS: ReadonlyArray<{ value: Difficulty; label: string }> = [
    { value: "basic", label: "基礎" },
    { value: "standard", label: "標準" },
    { value: "advanced", label: "発展" },
];

/** 答えの条件の表示名 */
const CONDITION_LABELS: Readonly<Record<AnswerCondition, string>> = {
    positive: "答えを正の数にする",
    allowFraction: "答えに分数を許す",
};

/** 挿入に失敗した理由の表示文 */
const INSERT_FAILURE_MESSAGES: Readonly<Record<string, string>> = {
    STRUCTURE_LIMIT_EXCEEDED: "プリントの上限を超えるため挿入できませんでした。個数を減らしてください。",
    NOT_FOUND: "元の小問または問題が見つからないか、数式が含まれていないため挿入できませんでした。",
};

// --------------------
// 内部の補助関数
// --------------------

/**
 * パラメータ範囲の並びを、入力欄用の文字列の値へ変換する。
 *
 * @param parameters 変換するパラメータ範囲
 * @returns キーごとの入力欄の値
 */
function toDrafts(parameters: readonly ParameterRange[]): Record<string, RangeDraft> {
    const drafts: Record<string, RangeDraft> = {};
    for (const parameter of parameters) drafts[parameter.key] = { min: String(parameter.min), max: String(parameter.max) };
    return drafts;
}

/**
 * 範囲の入力欄の値を検証し、パラメータ範囲へ戻す。最小値は1以上（符号は元の問題が決める）、最小値は最大値以下とする。
 *
 * @param base 範囲の項目名・0除外などの元になるパラメータ範囲
 * @param drafts 入力欄の値
 * @returns 検証に通ったパラメータ範囲、または短い理由
 */
function validateRanges(base: readonly ParameterRange[], drafts: Readonly<Record<string, RangeDraft>>): RangeValidation {
    const parameters: ParameterRange[] = [];
    for (const parameter of base) {
        const draft = drafts[parameter.key];
        const min = Number(draft?.min ?? "");
        const max = Number(draft?.max ?? "");
        if (!draft || draft.min.trim() === "" || draft.max.trim() === "" || !Number.isInteger(min) || !Number.isInteger(max)) {
            return { ok: false, message: `${parameter.label}は整数で入力してください。` };
        }
        if (min < 1) return { ok: false, message: `${parameter.label}の最小値は1以上にしてください。` };
        if (min > max) return { ok: false, message: `${parameter.label}は最小値が最大値以下になるようにしてください。` };
        parameters.push({ ...parameter, min, max });
    }
    return { ok: true, parameters };
}

/**
 * 起点の数式とその周りの文を、現在のプリントから取り出す。
 *
 * @param worksheet 現在のプリント
 * @param origin 起点
 * @returns 最初の数式と周りの文。見つからなければnull
 */
function readOriginMath(worksheet: Worksheet, origin: SimilarProblemOrigin): { latex: string; surroundingText: string } | null {
    const problem = worksheet.problems.find(/**
         * id が一致する問題かを判定する。
         *
         * @param item 調べる問題
         * @returns 起点の問題ならtrue
         */
        function matchesProblem(item) {
        return item.id === origin.problemId;
    });
    if (!problem) return null;
    if (origin.kind === "subQuestion") {
        const group = problem.contents.find(/**
             * id が一致する内容ブロックかを判定する。
             *
             * @param item 調べる内容ブロック
             * @returns 起点の小問グループならtrue
             */
            function matchesGroup(item) {
            return item.id === origin.groupId;
        });
        if (group?.type !== "subQuestionGroup") return null;
        const item = group.items.find(/**
             * id が一致する小問かを判定する。
             *
             * @param entry 調べる小問
             * @returns 起点の小問ならtrue
             */
            function matchesSubQuestion(entry) {
            return entry.id === origin.subQuestionId;
        });
        return item ? findFirstMath(item.content) : null;
    }
    const content = problem.contents.find(/**
         * id が一致する内容ブロックかを判定する。
         *
         * @param item 調べる内容ブロック
         * @returns 起点の本文ブロックならtrue
         */
        function matchesContent(item) {
        return item.id === origin.contentId;
    });
    if (content?.type !== "richText" && content?.type !== "box" && content?.type !== "goal") return null;
    return findFirstMath(content.document);
}

/**
 * 候補の重複判定に使うキーを、元の問題と除外済みの分も含めて集める。
 *
 * @param keys 集めるキーの並び
 * @returns キーの集合
 */
function toKeySet(keys: Iterable<string>): ReadonlySet<string> {
    return new Set(keys);
}

/**
 * 候補一覧の各候補のキーを取り出す。
 *
 * @param candidate 候補
 * @returns 候補のキー
 */
function keyOf(candidate: ListedCandidate): string {
    return candidate.key;
}

/**
 * 数値の入力欄の文字列から整数の選択肢を作る。
 *
 * @param max 選択肢の最大値
 * @returns 1からmaxまでの整数
 */
function countChoices(max: number): number[] {
    const choices: number[] = [];
    for (let value = 1; value <= max; value += 1) choices.push(value);
    return choices;
}

/**
 * 起点の問題の標準形キーを求める。求められなければ空文字を返し、重複除去の対象にしない。
 *
 * @param option 選択中の型
 * @param latex 起点の数式
 * @returns 標準形のキー
 */
function originKeyOf(option: DetectOption, latex: string): string {
    try {
        return option.definition.canonicalKey(latex);
    } catch {
        return "";
    }
}

/**
 * 出力先ごとの、あと何問入れられるかを返す。
 * 小問を新しい問題にする場合は、問題の枠が1つ空いていれば、1つの小問グループに入る上限まで入れられる。
 *
 * @param worksheet 現在のプリント
 * @param origin 起点
 * @param destination 出力先
 * @returns 残り枠
 */
function readCapacity(worksheet: Worksheet, origin: SimilarProblemOrigin, destination: Destination): number {
    if (destination === "afterSubQuestion" && origin.kind === "subQuestion") {
        return remainingSubQuestionCapacity(worksheet, origin.problemId, origin.groupId);
    }
    const problemCapacity = remainingProblemCapacity(worksheet);
    if (origin.kind === "subQuestion") return problemCapacity >= 1 ? STRUCTURE_LIMITS.subQuestionsPerGroup : 0;
    return problemCapacity;
}

/**
 * 乱数のシードの初期値を、ダイアログを開いた時刻から作る。
 *
 * @returns 現在時刻のミリ秒
 */
function nowSeed(): number {
    return Date.now();
}

// --------------------
// 画面
// --------------------

/**
 * 小問・本文の数式から類題を作り、候補を確認して1回の操作として挿入するダイアログを表示する。
 *
 * @param props 起点・プリントの取得・挿入と閉じる操作・テスト用のライセンスとシード
 * @returns 類題ダイアログのReact要素
 */
export function SimilarProblemDialog(props: {
    origin: SimilarProblemOrigin;
    getWorksheet: () => Worksheet;
    onInsert: (label: string, result: WorksheetCommandResult) => void;
    onClose: () => void;
    license?: LicenseState;
    initialSeed?: number;
}) {
    const { origin, getWorksheet, onInsert, onClose } = props;
    const license = props.license ?? currentLicenseState();
    const [openedSeed] = useState(props.initialSeed ?? nowSeed());
    const seedStep = useRef(0);
    const originMath = useMemo(/**
         * 起点の数式と周りの文を現在のプリントから読む。
         *
         * @returns 最初の数式と周りの文。なければnull
         */
        function readOrigin() {
        return readOriginMath(getWorksheet(), origin);
    }, [getWorksheet, origin]);
    const detection = useMemo(/**
         * 起点の数式から型を判定する。
         *
         * @returns 判定結果。数式がなければnull
         */
        function detect() {
        return originMath ? detectProblemType(originMath.latex, originMath.surroundingText) : null;
    }, [originMath]);
    const options: DetectOption[] = detection?.status === "detected" ? detection.options : [];
    const [optionIndex, setOptionIndex] = useState(0);
    const option: DetectOption | null = options[optionIndex] ?? options[0] ?? null;

    const [difficulty, setDifficulty] = useState<Difficulty>("basic");
    const [drafts, setDrafts] = useState<Record<string, RangeDraft>>(/**
         * 範囲の入力欄の初期値を、選択中の型の基礎の既定から作る。
         *
         * @returns キーごとの入力欄の値
         */
        function initialDrafts() {
        return option ? toDrafts(option.definition.defaultParameters(option.template, "basic")) : {};
    });
    const [conditions, setConditions] = useState<AnswerCondition[]>(/**
         * 答えの条件の初期値を、選択中の型の雛形から作る。
         *
         * @returns 条件の並び
         */
        function initialConditions() {
        return option ? [...option.template.conditions] : [];
    });
    const [destination, setDestination] = useState<Destination>(origin.kind === "subQuestion" ? "afterSubQuestion" : "newProblem");
    const [requestedCount, setRequestedCount] = useState(DEFAULT_COUNT);
    const [candidates, setCandidates] = useState<ListedCandidate[]>([]);
    const [excludedKeys, setExcludedKeys] = useState<string[]>([]);
    const [generated, setGenerated] = useState(false);
    const [fellShort, setFellShort] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    const [failure, setFailure] = useState<string | null>(null);

    // --------------------
    // 個数と上限
    // --------------------

    const worksheet = getWorksheet();
    const capacity = readCapacity(worksheet, origin, destination);
    const licenseLimit = similarProblemLimit(license);
    // 数の範囲と答えの条件の調整は有料版だけの機能。無料版では既定の値を見せるだけにする
    const canAdjust = canUse("similarProblem.adjustment", license);
    const maxCount = Math.min(licenseLimit, capacity);
    const count = Math.min(requestedCount, maxCount);
    const capByStructure = capacity < licenseLimit;
    const validation = option ? validateRanges(option.template.parameters, drafts) : null;
    const canGenerate = option !== null && validation?.ok === true && count > 0;
    const activeCandidates = candidates.slice(0, count);
    // 画面に出す答えの条件は、選んだ難易度で生成に効くものだけにする
    const shownConditions = option ? option.definition.answerConditions(difficulty) : [];

    /**
     * 選択中の型の元の問題の形に、入力した範囲と条件を反映した雛形を作る。
     *
     * @param parameters 検証済みのパラメータ範囲
     * @returns 生成に渡す雛形
     */
    function buildTemplate(parameters: ParameterRange[]) {
        return { ...option!.template, parameters, conditions };
    }

    /**
     * 乱数のシードを1つ進めて返す。生成・作り直しのたびに呼ぶ。
     *
     * @returns 次に使うシード
     */
    function nextSeed(): number {
        seedStep.current += 1;
        return openedSeed + seedStep.current;
    }

    /**
     * 現在の候補と除外済みの候補、元の問題を除く対象に加えた重複除外のキー集合を作る。
     *
     * @param currentCandidates 一覧にある候補
     * @param excluded 除外済みの候補のキー
     * @returns 重複除外のキー集合
     */
    function buildExcludeKeys(currentCandidates: readonly ListedCandidate[], excluded: readonly string[]): ReadonlySet<string> {
        const originKey = option && originMath ? originKeyOf(option, originMath.latex) : "";
        return toKeySet([originKey, ...currentCandidates.map(keyOf), ...excluded].filter(Boolean));
    }

    // --------------------
    // 操作
    // --------------------

    /**
     * 生成された候補・過去の生成結果をすべて破棄する。型や難易度が変わったときに使う。
     */
    function resetGenerated() {
        setCandidates([]);
        setExcludedKeys([]);
        setGenerated(false);
        setFellShort(false);
        setNotice(null);
        setFailure(null);
    }

    /**
     * 型の選択を変え、範囲と条件をその型の既定へ戻す。
     *
     * @param event 型の選択欄の変更イベント
     */
    function handleOptionChange(event: ChangeEvent<HTMLSelectElement>) {
        const nextIndex = Number(event.target.value);
        const next = options[nextIndex];
        if (!next) return;
        setOptionIndex(nextIndex);
        setDrafts(toDrafts(next.definition.defaultParameters(next.template, difficulty)));
        setConditions([...next.template.conditions]);
        resetGenerated();
    }

    /**
     * 難易度を変え、範囲をその難易度の既定へ戻す（先生が調整した値は破棄する）。
     *
     * @param next 選んだ難易度
     */
    function handleDifficultyChange(next: Difficulty) {
        if (!option) return;
        setDifficulty(next);
        setDrafts(toDrafts(option.definition.defaultParameters(option.template, next)));
        resetGenerated();
    }

    /**
     * 範囲の最小値または最大値の入力を反映する。
     *
     * @param key パラメータのキー
     * @param side 変更する側
     * @param value 入力された文字列
     */
    function handleRangeChange(key: string, side: "min" | "max", value: string) {
        setFellShort(false);
        setDrafts({ ...drafts, [key]: { ...(drafts[key] ?? { min: "", max: "" }), [side]: value } });
    }

    /**
     * 答えの条件のチェックの切り替えを反映する。
     *
     * @param condition 切り替える条件
     * @param checked 新しいチェック状態
     */
    function handleConditionChange(condition: AnswerCondition, checked: boolean) {
        const others = conditions.filter(/**
         * 切り替える条件以外の条件だけを残す。
         *
         * @param item 調べる条件
         * @returns 切り替える条件でなければtrue
         */
        function isOther(item) {
            return item !== condition;
        });
        setConditions(checked ? [...others, condition] : others);
        setFellShort(false);
    }

    /**
     * 挿入先を変える。上限と個数の選択肢は挿入先ごとに変わる。
     *
     * @param next 選んだ挿入先
     */
    function handleDestinationChange(next: Destination) {
        setDestination(next);
        setFellShort(false);
        setFailure(null);
    }

    /**
     * 個数の選択を反映する。
     *
     * @param event 個数の選択欄の変更イベント
     */
    function handleCountChange(event: ChangeEvent<HTMLSelectElement>) {
        setRequestedCount(Number(event.target.value));
        setFellShort(false);
    }

    /**
     * 候補を最初から作り直す。除外済みの候補は重複除去の対象に残す。
     */
    function handleGenerate() {
        if (!option || validation?.ok !== true) return;
        const result = generateVariants({
            definition: option.definition,
            template: buildTemplate(validation.parameters),
            difficulty,
            count,
            seed: nextSeed(),
            excludeKeys: buildExcludeKeys([], excludedKeys),
        });
        setCandidates(result.candidates);
        setGenerated(true);
        setFellShort(result.shortage > 0);
        setNotice(null);
        setFailure(null);
    }

    /**
     * 足りない分だけ追加で生成し、一覧の末尾へ足す。
     */
    function handleGenerateMore() {
        if (!option || validation?.ok !== true) return;
        const missing = count - activeCandidates.length;
        if (missing <= 0) return;
        const result = generateVariants({
            definition: option.definition,
            template: buildTemplate(validation.parameters),
            difficulty,
            count: missing,
            seed: nextSeed(),
            excludeKeys: buildExcludeKeys(candidates, excludedKeys),
        });
        setCandidates([...candidates, ...result.candidates]);
        setFellShort(result.shortage > 0);
        setNotice(null);
        setFailure(null);
    }

    /**
     * 候補を一覧から外し、同じ問題を再び出さないようキーを覚える。
     *
     * @param key 外す候補のキー
     */
    function handleExclude(key: string) {
        setCandidates(candidates.filter(/**
         * 除外する候補以外だけを残す。
         *
         * @param item 調べる候補
         * @returns 除外する候補でなければtrue
         */
        function isOther(item) {
            return item.key !== key;
        }));
        setExcludedKeys([...excludedKeys, key]);
        setNotice(null);
    }

    /**
     * 1つの候補だけを新しい乱数で作り直す。
     *
     * @param key 作り直す候補のキー
     */
    function handleRegenerate(key: string) {
        if (!option || validation?.ok !== true) return;
        const result = generateVariants({
            definition: option.definition,
            template: buildTemplate(validation.parameters),
            difficulty,
            count: 1,
            seed: nextSeed(),
            excludeKeys: buildExcludeKeys(candidates, excludedKeys),
        });
        const replacement = result.candidates[0];
        if (!replacement) {
            setNotice(canAdjust ? "別の問題を作れませんでした。範囲や難易度を見直してください。" : "別の問題を作れませんでした。");
            return;
        }
        setCandidates(candidates.map(/**
             * 作り直す対象の候補だけを新しい候補へ置き換える。
             *
             * @param item 一覧の候補
             * @returns 置き換え後の候補
             */
            function replaceTarget(item) {
            return item.key === key ? replacement : item;
        }));
        setNotice(null);
    }

    /**
     * 除外していない候補を、選んだ個数まで1回の操作として挿入する。失敗したら理由を表示して閉じない。
     */
    function handleInsert() {
        const current = getWorksheet();
        const chosen = activeCandidates;
        const result = origin.kind === "subQuestion"
            ? (destination === "afterSubQuestion"
                ? insertSimilarSubQuestions(current, origin.problemId, origin.groupId, origin.subQuestionId, chosen)
                : insertSimilarSubQuestionsAsProblem(current, origin.problemId, origin.groupId, origin.subQuestionId, chosen))
            : insertSimilarProblems(current, origin.problemId, origin.contentId, chosen);
        if (!result.ok) {
            setFailure(INSERT_FAILURE_MESSAGES[result.code] ?? "挿入できませんでした。");
            return;
        }
        onInsert("類題を挿入", result);
        onClose();
    }

    // --------------------
    // 表示部品
    // --------------------

    /**
     * 候補1件を、問題・答え・操作ボタンとして表示する。
     *
     * @param candidate 表示する候補
     * @param index 一覧での位置
     * @returns 候補の行
     */
    function renderCandidate(candidate: ListedCandidate, index: number) {
        return <li key={candidate.key} className="similar-candidate" data-testid="similar-candidate">
      <span className="similar-candidate-number">{index + 1}</span>
      <MathFormula latex={candidate.problemLatex}/>
      <span className="similar-candidate-answer">答え <MathFormula latex={candidate.answerLatex}/></span>
      <span className="similar-candidate-actions">
        <button className="small-button" onClick={/**
             * 「除外」ボタンの操作を受け、この候補を一覧から外す。
             */
            function handleExcludeClick() { handleExclude(candidate.key); }}>除外</button>
        <button className="small-button" onClick={/**
             * 「作り直す」ボタンの操作を受け、この候補だけを作り直す。
             */
            function handleRegenerateClick() { handleRegenerate(candidate.key); }}>作り直す</button>
      </span>
    </li>;
    }

    /**
     * 範囲の入力行を表示する。
     *
     * @param parameter 表示するパラメータ範囲
     * @returns 範囲の入力行
     */
    function renderRange(parameter: ParameterRange) {
        const draft = drafts[parameter.key] ?? { min: "", max: "" };
        return <div className="form-row" key={parameter.key}>
      <span className="form-label">{parameter.label}</span>
      <input type="number" min={1} step={1} disabled={!canAdjust} aria-label={`${parameter.label}の最小`} value={draft.min} onChange={/**
           * 最小値の入力を範囲の入力欄へ反映する。
           *
           * @param event 入力欄の変更イベント
           */
          function handleMinChange(event) { handleRangeChange(parameter.key, "min", event.target.value); }}/>
      <span>〜</span>
      <input type="number" min={1} step={1} disabled={!canAdjust} aria-label={`${parameter.label}の最大`} value={draft.max} onChange={/**
           * 最大値の入力を範囲の入力欄へ反映する。
           *
           * @param event 入力欄の変更イベント
           */
          function handleMaxChange(event) { handleRangeChange(parameter.key, "max", event.target.value); }}/>
      {parameter.excludeZero && <span className="form-help-inline">（0を除く）</span>}
    </div>;
    }

    /**
     * 難易度の選択肢1つを、無料版で使えない場合は無効にして表示する。
     *
     * @param item 難易度の選択肢
     * @returns 難易度のラジオボタン
     */
    function renderDifficulty(item: { value: Difficulty; label: string }) {
        const locked = item.value === "standard" ? !canUse("similarProblem.difficulty.standard", license)
            : item.value === "advanced" ? !canUse("similarProblem.difficulty.advanced", license)
                : false;
        return <span className="similar-choice" key={item.value}>
      <label><input type="radio" name="similar-difficulty" checked={difficulty === item.value} disabled={locked} onChange={/**
           * 難易度のラジオボタンの選択を反映する。
           */
          function handleChange() { handleDifficultyChange(item.value); }}/> {item.label}</label>
      {locked && <span className="field-notice">{PAID_FEATURE_NOTICE}</span>}
    </span>;
    }

    /**
     * 個数の選択肢1つを表示する。
     *
     * @param value 個数
     * @returns option要素
     */
    function renderCountOption(value: number) {
        return <option key={value} value={value}>{value}</option>;
    }

    /**
     * 答えの条件1つをチェックボックスとして表示する。
     *
     * @param condition 表示する条件
     * @returns 条件のチェックボックス
     */
    function renderCondition(condition: AnswerCondition) {
        return <label key={condition} className="check-pill"><input type="checkbox" checked={conditions.includes(condition)} disabled={!canAdjust} onChange={/**
             * 条件のチェックボックスの切り替えを反映する。
             *
             * @param event チェックボックスの変更イベント
             */
            function handleChange(event) { handleConditionChange(condition, event.target.checked); }}/> {CONDITION_LABELS[condition]}</label>;
    }

    /**
     * 型の選択欄の1項目を表示する。
     *
     * @param item 判定できた型
     * @param index 位置
     * @returns option要素
     */
    function renderTypeOption(item: DetectOption, index: number) {
        return <option key={item.definition.id} value={index}>{item.definition.label}</option>;
    }

    const footer = <>
    <button className="secondary-button" onClick={onClose}>キャンセル</button>
    <button className="primary-button" disabled={activeCandidates.length === 0 || capacity === 0} onClick={handleInsert}>挿入</button>
  </>;

    // --------------------
    // 未対応・数式なしの表示
    // --------------------

    if (!originMath || !detection || detection.status === "unsupported" || !option) {
        const detail = detection?.status === "unsupported" && detection.detail !== "この形はまだ類題を作れません"
            ? detection.detail
            : !originMath ? "元の小問に数式が見つかりません。" : null;
        return <Modal title="類題を作る" size="large" onClose={onClose} footer={footer}>
      <p className="similar-unsupported" role="status">この形はまだ類題を作れません</p>
      {detail && <p className="form-help">理由: {detail}</p>}
      <p className="form-help">元の式を、1つの数式として入力し直してから、もう一度お試しください。</p>
      <button className="primary-button" disabled>生成</button>
      <div className="manual-dialog-help"><ManualContextLink topic="similarProblems">類題の詳しい使い方</ManualContextLink></div>
    </Modal>;
    }

    return <Modal title="類題を作る" size="large" onClose={onClose} footer={footer}>
    <div className="manual-dialog-help"><ManualContextLink topic="similarProblems">類題の詳しい使い方</ManualContextLink></div>
    <div className="form-section">
      <div className="form-row"><span className="form-label">元の問題</span><MathFormula latex={originMath.latex}/></div>
      <div className="form-row"><span className="form-label">判定</span><span>{option.definition.label}として認識しました</span>
        {options.length > 1 && <label>型を選ぶ <select aria-label="型を選ぶ" value={optionIndex} onChange={handleOptionChange}>{options.map(renderTypeOption)}</select></label>}
      </div>
    </div>
    <div className="form-section">
      {option.template.parameters.map(renderRange)}
      {validation && !validation.ok && <p className="field-warning" role="alert">{validation.message}</p>}
      {shownConditions.length > 0 && <div className="form-row"><span className="form-label">条件</span>{shownConditions.map(renderCondition)}</div>}
      {!canAdjust && <p className="form-help">数の範囲と答えの条件の調整は<span className="field-notice">{PAID_FEATURE_NOTICE}</span></p>}
    </div>
    <div className="form-section">
      <div className="form-row"><span className="form-label">難易度</span>{DIFFICULTY_OPTIONS.map(renderDifficulty)}</div>
      <div className="form-row"><span className="form-label">個数</span>
        {maxCount > 0 && <select aria-label="個数" value={count} onChange={handleCountChange}>{countChoices(maxCount).map(renderCountOption)}</select>}
        {maxCount === 0 && <span>0</span>}
      </div>
      {capacity === 0 && <p className="field-warning">これ以上追加できません（プリントの上限に達しています）。</p>}
      {capacity > 0 && capByStructure && <p className="form-help">プリントの上限のため、あと{capacity}問まで追加できます。</p>}
      {capacity > 0 && !capByStructure && license === "free" && <p className="form-help">無料版の上限は{licenseLimit}問です。<span className="field-notice">{PAID_FEATURE_NOTICE}</span></p>}
      <div className="form-row">
        <button className="primary-button" disabled={!canGenerate} onClick={handleGenerate}>生成</button>
      </div>
    </div>
    {generated && <div className="form-section" aria-live="polite">
      {fellShort && <div className="field-warning" role="status">
        {activeCandidates.length}問しか作れませんでした。{canAdjust ? "選んだ難易度や範囲が、この形に合っていないかもしれません。" : "この形から作れる問題の数が限られているのかもしれません。"}
        {canGenerate && count > activeCandidates.length && <> <button className="small-button" onClick={handleGenerateMore}>追加で生成</button></>}
      </div>}
      {!fellShort && canGenerate && count > activeCandidates.length && <div className="form-row"><button className="small-button" onClick={handleGenerateMore}>追加で生成</button></div>}
      {notice && <p className="field-warning" role="status">{notice}</p>}
      <ol className="similar-candidate-list">{activeCandidates.map(renderCandidate)}</ol>
    </div>}
    <div className="form-section">
      <div className="form-row"><span className="form-label">出力先</span>
        {origin.kind === "subQuestion" && <span className="similar-choice">
          <label><input type="radio" name="similar-destination" checked={destination === "afterSubQuestion"} onChange={/**
               * 「この小問の後ろ」の選択を反映する。
               */
              function handleChange() { handleDestinationChange("afterSubQuestion"); }}/> この小問の後ろ</label>
        </span>}
        <span className="similar-choice">
          <label><input type="radio" name="similar-destination" checked={destination === "newProblem"} onChange={/**
               * 「新しい問題」の選択を反映する。
               */
              function handleChange() { handleDestinationChange("newProblem"); }}/> 新しい問題</label>
        </span>
        <span className="similar-choice">
          <label><input type="radio" name="similar-destination" checked={false} disabled readOnly/> A/B版</label>
          <span className="field-notice">{PAID_FEATURE_NOTICE}</span>
        </span>
      </div>
      {origin.kind === "subQuestion" && <p className="form-help">「この小問の後ろ」は、同じ小問グループの末尾に追加します。「新しい問題」は、この小問のグループだけを持つ問題を元の問題の直後に追加します。</p>}
    </div>
    {failure && <p className="field-warning" role="alert">{failure}</p>}
  </Modal>;
}
