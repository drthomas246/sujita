import { describe, expect, it } from "vitest";
import {
    canUse,
    currentLicenseState,
    FREE_SIMILAR_PROBLEM_LIMIT,
    PAID_FEATURE_NOTICE,
    PAID_SIMILAR_PROBLEM_LIMIT,
    similarProblemLimit,
} from "./feature-gate";

// --------------------
// テスト本体
// --------------------

/**
 * 無料版と有料版の上限と上限到達時の表示文言が仕様どおりか確認する。
 */
function checkFreeLimits() {
    expect(similarProblemLimit("free")).toBe(3);
    expect(FREE_SIMILAR_PROBLEM_LIMIT).toBe(3);
    expect(canUse("similarProblem.difficulty.standard", "free")).toBe(false);
    expect(canUse("similarProblem.abVersion", "paid")).toBe(true);
    expect(similarProblemLimit("paid")).toBe(30);
    expect(PAID_SIMILAR_PROBLEM_LIMIT).toBe(30);
    expect(PAID_FEATURE_NOTICE).toBe("有料版で使えます（準備中）");
}

/**
 * 開発用の有料切り替えが開発ビルドでだけ効くことを確認する。
 */
function checkDevSwitch() {
    expect(currentLicenseState({ DEV: true, VITE_SUJITA_DEV_LICENSE: "paid" })).toBe("paid");
    expect(currentLicenseState({ DEV: false, VITE_SUJITA_DEV_LICENSE: "paid" })).toBe("free");
    expect(currentLicenseState({ DEV: true })).toBe("free");
}

/**
 * 無料版ではすべての機能が使えず、有料版ではすべて使えることを確認する。
 */
function checkEveryGatedFeature() {
    const features = [
        "similarProblem.difficulty.standard",
        "similarProblem.difficulty.advanced",
        "similarProblem.adjustment",
        "similarProblem.abVersion",
    ] as const;
    for (const feature of features) {
        expect(canUse(feature, "free")).toBe(false);
        expect(canUse(feature, "paid")).toBe(true);
    }
}

/**
 * 引数なしで呼んだときに、有効なライセンス状態を返すことを確認する。
 */
function checkDefaultEnvironment() {
    expect(["free", "paid"]).toContain(currentLicenseState());
}

describe("feature-gate", /**
 * 「feature-gate」に関する全テストケースをまとめる。
 */
function describeFeatureGate() {
    it("free limits", /**
     * 無料版と有料版の上限と表示文言を確認する。
     */
    function testFreeLimits() {
        checkFreeLimits();
    });

    it("dev switch only works in dev", /**
     * 開発用の有料切り替えが開発ビルドでだけ効くことを確認する。
     */
    function testDevSwitch() {
        checkDevSwitch();
    });

    it("free denies every gated feature", /**
     * 無料版では全機能が使えないことを確認する。
     */
    function testEveryGatedFeature() {
        checkEveryGatedFeature();
    });

    it("reads the environment when called without an argument", /**
     * 引数なしでも有効なライセンス状態が返ることを確認する。
     */
    function testDefaultEnvironment() {
        checkDefaultEnvironment();
    });
});
