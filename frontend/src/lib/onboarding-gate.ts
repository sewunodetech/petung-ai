export type InitialOnboardingAction = "wait" | "done" | "hydrate";

export function initialOnboardingAction(input: {
  loaded: boolean;
  accessStatus?: string | null;
  storedComplete: boolean;
}): InitialOnboardingAction {
  if (!input.loaded) return "wait";
  // Accounts without access may browse empty pages first; voucher is requested when a feature is used.
  if (input.accessStatus === "none") return "done";
  if (input.storedComplete) return "done";
  return "hydrate";
}

export function afterHydrationAction(profile: { onboardingComplete: boolean; name?: string }): "done" | "setup" {
  return profile.onboardingComplete && Boolean(String(profile.name ?? "").trim()) ? "done" : "setup";
}

export function petungStateForAction(action: "done" | "setup"): "configured" | "first" {
  return action === "done" ? "configured" : "first";
}
