import type { ComputeGoalStatus } from './index';

type Phase = ComputeGoalStatus['current_phase'];
type AcceptsPhase<Value extends Phase> = Value;
type Assert<Condition extends true> = Condition;

export type ComputeGoalPhaseChecks = [
  AcceptsPhase<'build'>,
  AcceptsPhase<string>,
  AcceptsPhase<null>,
  Assert<number extends Phase ? false : true>,
];
