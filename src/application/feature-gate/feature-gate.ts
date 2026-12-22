// --------------------
// 定数
// --------------------

/** 無料版で1回の挿入に入れられる類題の上限数 */
export const FREE_SIMILAR_PROBLEM_LIMIT = 3;

/** 有料版で1回の挿入に入れられる類題の上限数 */
export const PAID_SIMILAR_PROBLEM_LIMIT = 30;

/** 上限に当たった箇所に表示する文言 */
export const PAID_FEATURE_NOTICE = "有料版で使えます（準備中）";

/**
 * 各機能を使うために必要なライセンス状態。
 * 現在はすべて有料版でのみ使える。
 */
const FEATURE_REQUIRED_LICENSE: Record<GatedFeature, LicenseState> = {
    "similarProblem.difficulty.standard": "paid",
    "similarProblem.difficulty.advanced": "paid",
    "similarProblem.adjustment": "paid",
    "similarProblem.abVersion": "paid",
};

// --------------------
// 型定義
// --------------------

/** ライセンスの状態。第1段階ではメモリ上の値としてだけ扱う */
export type LicenseState = "free" | "paid";

/** 無料版と有料版で扱いを分ける機能の名前 */
export type GatedFeature =
    | "similarProblem.difficulty.standard"
    | "similarProblem.difficulty.advanced"
    | "similarProblem.adjustment"
    | "similarProblem.abVersion";

/** 開発用のライセンス切り替えに使う Vite の環境変数の形 */
export type LicenseEnv = {
    DEV: boolean;
    VITE_SUJITA_DEV_LICENSE?: string;
};

// --------------------
// 判定処理
// --------------------

/**
 * 指定の機能が、現在のライセンス状態で使えるかを返す。
 *
 * @param feature 判定したい機能の名前
 * @param license 現在のライセンス状態
 * @returns 使えるなら true、使えないなら false
 */
export function canUse(feature: GatedFeature, license: LicenseState): boolean {
    return FEATURE_REQUIRED_LICENSE[feature] === license;
}

/**
 * 現在のライセンス状態で、1回の挿入に入れられる類題の上限数を返す。
 *
 * @param license 現在のライセンス状態
 * @returns 無料版なら3、有料版なら30
 */
export function similarProblemLimit(license: LicenseState): number {
    return license === "paid" ? PAID_SIMILAR_PROBLEM_LIMIT : FREE_SIMILAR_PROBLEM_LIMIT;
}

/**
 * Vite の環境変数から、現在のライセンス状態を決める。
 * 有料の開発用切り替えは開発ビルドでだけ効き、本番ビルドでは常に無料版になる。
 *
 * @param env 判定に使う環境変数。既定では import.meta.env を使う
 * @returns 有料の切り替えが有効なら "paid"、それ以外は "free"
 */
export function currentLicenseState(env: LicenseEnv = readViteEnv()): LicenseState {
    return env.DEV && env.VITE_SUJITA_DEV_LICENSE === "paid" ? "paid" : "free";
}

// --------------------
// 補助関数
// --------------------

/**
 * import.meta.env を開発用の環境変数の形として読む。
 *
 * @returns Vite が埋め込んだ環境変数
 */
function readViteEnv(): LicenseEnv {
    return import.meta.env;
}
