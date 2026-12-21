import { expect, test } from "vitest";
import { hasUnnaturalLatex } from "./quality";

// --------------------
// 不自然な形の検出
// --------------------

/**
 * 不自然と判定すべき式がすべて true になることを確認する。
 */
function flagsUnnaturalFormsTest(): void {
  const unnatural = [
    "1x+3=5",
    "3+1y=2",
    "-1x+2=0",
    "0x+2=3",
    "x+-3",
    "x--3",
    "x+ -3",
    "x- -3",
    "x^1+2",
    "x^{1}+2",
    "2^1",
    "=1x",
    "1(x+2)",
    "-1(x+2)",
    "3+1(x+2)",
    "x+1(x-1)",
    "2-1(x+2)",
    "-(-3)+4",
    "-\\left(-3\\right)+4",
    "(-(-3))\\times2",
    "x=-(-3)",
    "2\\times-(-3)",
    "3+(-(-2))",
    "x+0=5",
    "-0+x",
    "x-0",
    "3+0",
    "x^2+0x+1",
    "x=-0",
    "2x+ 0=1",
    "3\\times1",
    "6\\div1+2",
    "4\\times(-1)",
    "8\\div(-1)",
    "4\\times\\left(-1\\right)",
    "5\\times 1-3",
  ];
  for (const latex of unnatural) {
    expect(hasUnnaturalLatex(latex), latex).toBe(true);
  }
}

/**
 * 自然な式が false になることを確認する。
 */
function acceptsNaturalFormsTest(): void {
  const natural = [
    "10x+3=5",
    "21x-4=0",
    "x=1",
    "x=-2,\\ 3",
    "x=1,\\ y=-2",
    "x^{10}+1",
    "x^2+1",
    "\\frac{1}{3}x+2",
    "\\frac{1}{2}x-\\frac{3}{4}=0",
    "3x-(-2)=5",
    "3\\times(-2)",
    "2.1x+3",
    "100x+10y",
    "-x+3",
    "21(x+2)",
    "x=1",
    "\\frac{1}{2}(x+4)",
    "10(x-1)",
    "2.1(x+1)",
    "(1+x)(x-1)",
    "3-(-2)",
    "6-\\left(-2\\right)",
    "5+(-3)",
    "(-3)\\times4-6\\div(-2)",
    "-3+4",
    "x+10=5",
    "x+0.5=1",
    "-0.5x+3",
    "x=0",
    "x+100",
    "2x-20=0",
    "x^2-x-10=0",
    "(x+10)(x-30)",
    "3\\times10",
    "24\\div12",
    "2\\times(-12)",
    "6\\div(-15)",
    "2\\times1.5",
    "3\\times\\frac{1}{2}",
  ];
  for (const latex of natural) {
    expect(hasUnnaturalLatex(latex), latex).toBe(false);
  }
}

test("flags unnatural forms", flagsUnnaturalFormsTest);
test("accepts natural forms", acceptsNaturalFormsTest);
