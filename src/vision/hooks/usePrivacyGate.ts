import { useContext } from "react";
import { VisionContext } from "../context/VisionContext";
import type { PrivacyPolicyResult } from "../privacy/privacyPolicy";

export interface PrivacyGateState extends PrivacyPolicyResult {
  authenticatedSessionValid: boolean;
}

const FAIL_CLOSED_STATE: PrivacyGateState = {
  authenticatedSessionValid: false,
  cameraEnabled: false,
  ownerPresent: false,
  ownerVerified: false,
  unknownPresent: false,
  nonOwnerPresent: false,
  sensitiveDataVisible: false,
  ruleApplied: "RULE_UNAUTHENTICATED",
  reason: "PrivacyGate provider missing — failing closed.",
};

/**
 * Centralized hook exposing the synchronous Privacy Gate decision.
 * Individual components must never bypass this decision.
 */
export function usePrivacyGate(): PrivacyGateState {
  const ctx = useContext(VisionContext);
  if (!ctx) return FAIL_CLOSED_STATE;
  return {
    ...ctx.privacy,
    authenticatedSessionValid: ctx.authenticatedSessionValid,
  };
}
