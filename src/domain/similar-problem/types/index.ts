import type { ProblemTypeDefinition } from "../problem-type";
import { expansion } from "./expansion";
import { factoring } from "./factoring";
import { integerArithmetic } from "./integer-arithmetic";
import { linearEquation } from "./linear-equation";
import { linearExpression } from "./linear-expression";
import { quadraticEquation } from "./quadratic-equation";
import { simultaneousEquations } from "./simultaneous-equations";

/** 第1段階で対応する7つの型。設計書 5.2 の表の順に並べる */
export const PROBLEM_TYPES: readonly ProblemTypeDefinition[] = [
  integerArithmetic,
  linearExpression,
  linearEquation,
  simultaneousEquations,
  expansion,
  factoring,
  quadraticEquation,
];
