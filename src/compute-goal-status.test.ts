import type { ComputeGoalStatus, ComputeGoalSummary } from './index';

type Phase = ComputeGoalStatus['current_phase'];
type AcceptsPhase<Value extends Phase> = Value;
type Assert<Condition extends true> = Condition;

export type ComputeGoalPhaseChecks = [
  AcceptsPhase<'build'>,
  AcceptsPhase<string>,
  AcceptsPhase<null>,
  Assert<number extends Phase ? false : true>,
];

export type GoalContentChecks = [
  Assert<null extends ComputeGoalStatus['objective'] ? true : false>,
  Assert<'full' | 'withheld' | 'unknown' extends ComputeGoalStatus['visibility'] & ComputeGoalSummary['visibility'] ? true : false>,
  Assert<string extends ComputeGoalStatus['withheld_reason'] & ComputeGoalSummary['withheld_reason'] ? true : false>,
];
