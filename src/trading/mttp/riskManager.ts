/**
 * MTTP v4.0 spec section 10: position sizing and daily risk. Pure
 * arithmetic over already-frozen E0 and already-tracked realized
 * net/filled-entries/consecutive-losses (persisted via
 * db/repositories/mttpRiskLedger.ts — this module doesn't touch the DB).
 */
const DAILY_LOSS_FRACTION = 0.0075;
const PREMIUM_FRACTION = 0.005;
const PLANNED_RISK_FRACTION = 0.0025;
const PREMIUM_STOP_FRACTION = 0.15;
const MAX_FILLED_ENTRIES_PER_DAY = 3;
const MAX_CONSECUTIVE_NET_LOSSES = 2;

export function computeDailyBudget(E0: number): number {
  return DAILY_LOSS_FRACTION * E0;
}

/** Profits never enlarge the original risk budget — this only ever shrinks from dailyBudget as realized losses accrue. */
export function computeRemainingDailyRisk(E0: number, realizedNet: number): number {
  const dailyBudget = computeDailyBudget(E0);
  const dailyLossSoFar = Math.max(0, -realizedNet);
  return Math.max(0, dailyBudget - dailyLossSoFar);
}

export function dailyLimitsOk(E0: number, realizedNet: number, filledEntriesToday: number, consecutiveNetLosses: number): boolean {
  const dailyLoss = Math.max(0, -realizedNet);
  return dailyLoss < computeDailyBudget(E0) && filledEntriesToday < MAX_FILLED_ENTRIES_PER_DAY && consecutiveNetLosses < MAX_CONSECUTIVE_NET_LOSSES;
}

export interface SizingInput {
  E0: number;
  ask: number;
  feeIn: number;
  feeOut: number;
  availableBuyingPower: number;
  displayedAskSize: number;
  remainingDailyRisk: number;
  /**
   * Per-contract planned loss in DOLLARS, derived from whichever stop actually
   * fires first. Supply `|entry - technicalStop| * delta * 100` when known.
   *
   * Omitting this falls back to the spec's `100 * ask * 0.15` premium-stop
   * model, which is what section 10 literally specifies — but that model
   * assumes the -15% premium stop sets the loss, and it does not: the
   * technical stop sits 2-4x closer in underlying terms and fires first. The
   * fallback therefore overstates per-trade loss by roughly 2.3x-6.2x
   * depending on premium. That makes the planned-risk bound far too
   * conservative and, more importantly, makes every risk figure derived from
   * it wrong by the same factor. Prefer passing the real value.
   */
  plannedLossPerContract?: number;
}

export interface SizingResult {
  quantity: number;
  entryCost: number;
  fullLossCost: number;
  plannedLoss: number;
}

/**
 * Spec section 10's Q formula. Returns quantity 0 (reject — "if Q<1") when
 * no bound permits even a single contract. All five bounds use the SAME
 * ask-derived entry/full-loss/planned-loss costs; the binding constraint
 * can be any one of them.
 */
export function computeSizing(input: SizingInput): SizingResult {
  const entryCost = 100 * input.ask + input.feeIn;
  const fullLossCost = 100 * input.ask + input.feeIn + input.feeOut;
  // The premium stop is a backstop, not the expected exit — see SizingInput.plannedLossPerContract.
  const plannedLossBeforeFees = input.plannedLossPerContract ?? 100 * input.ask * PREMIUM_STOP_FRACTION;
  // Never model a planned loss larger than losing the whole premium.
  const plannedLoss = Math.min(plannedLossBeforeFees, 100 * input.ask) + input.feeIn + input.feeOut;

  const byPremium = entryCost > 0 ? (PREMIUM_FRACTION * input.E0) / entryCost : 0;
  const byPlannedRisk = plannedLoss > 0 ? (PLANNED_RISK_FRACTION * input.E0) / plannedLoss : Infinity;
  const byDailyRisk = fullLossCost > 0 ? input.remainingDailyRisk / fullLossCost : Infinity;
  const byBuyingPower = entryCost > 0 ? input.availableBuyingPower / entryCost : 0;

  const quantity = Math.max(0, Math.floor(Math.min(byPremium, byPlannedRisk, byDailyRisk, byBuyingPower, input.displayedAskSize)));

  return { quantity, entryCost, fullLossCost, plannedLoss };
}
