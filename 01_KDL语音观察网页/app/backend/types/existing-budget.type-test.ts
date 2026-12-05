import type { openExistingAnalysisBudget } from '../m028-existing-budget.mjs';
import type { ExistingAnalysisBudget, BudgetReservation, ExistingBudgetStatus, BudgetUsage } from './existing-budget.ts';
type Assert<T extends true> = T;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type IsUnknown<T> = IsAny<T> extends true ? false : unknown extends T ? true : false;
type BudgetMatchesPort = Assert<ReturnType<typeof openExistingAnalysisBudget> extends ExistingAnalysisBudget ? true : false>;
type ReservationInputUnknown = Assert<IsUnknown<Parameters<ReturnType<typeof openExistingAnalysisBudget>['reserve']>[0]>>;
type SettlementInputUnknown = Assert<IsUnknown<Parameters<ReturnType<typeof openExistingAnalysisBudget>['settle']>[0]>>;
type TotalsAreTyped = Assert<IsAny<ExistingBudgetStatus['remainingCalls']> extends false ? true : false>;
declare const reservation: BudgetReservation, status: ExistingBudgetStatus, usage: BudgetUsage;
// @ts-expect-error A denied or replayed reservation cannot authorize another send.
const unconditionalAuthorization: true = reservation.allowed;
// @ts-expect-error A task denial has no provider reservation receipt.
const unconditionalReceipt: string = reservation.reservationId;
// @ts-expect-error Missing token counts remain unknown and cannot be called zero.
const missingTokens: number = usage.total_tokens;
// @ts-expect-error Existing calls are counts, not booleans that can reset allowance.
const wrongCount: boolean = status.remainingCalls;
void [unconditionalAuthorization, unconditionalReceipt, missingTokens, wrongCount];
export type { BudgetMatchesPort, ReservationInputUnknown, SettlementInputUnknown, TotalsAreTyped };
