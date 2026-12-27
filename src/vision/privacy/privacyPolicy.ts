/**
 * Formal, pure Privacy Gate policy evaluator (Rules A-H).
 *
 * Formal visibility equation:
 * sensitiveDataVisible =
 *   authenticatedSessionValid &&
 *   (!cameraEnabled || (ownerVerified && ownerPresent && !unknownPresent && !nonOwnerPresent))
 *
 * IMPORTANT:
 * Face recognition is strictly a presence/privacy signal. It never replaces
 * Supabase authentication or role-based authorization.
 */

export interface PrivacyPolicyInput {
  authenticatedSessionValid: boolean;
  cameraEnabled: boolean;
  cameraError: boolean;
  ownerPresent: boolean;
  ownerVerified: boolean;
  unknownPresent: boolean;
  nonOwnerPresent: boolean;
  uncertainPresent: boolean;
  purging?: boolean;
}

export interface PrivacyPolicyResult {
  cameraEnabled: boolean;
  ownerPresent: boolean;
  ownerVerified: boolean;
  unknownPresent: boolean;
  nonOwnerPresent: boolean;
  sensitiveDataVisible: boolean;
  ruleApplied:
    | "RULE_UNAUTHENTICATED"
    | "RULE_PURGING"
    | "RULE_A_CAMERA_OFF"
    | "RULE_H_CAMERA_ERROR"
    | "RULE_D_UNKNOWN_PRESENT"
    | "RULE_E_NON_OWNER_PRESENT"
    | "RULE_F_OWNER_AND_OTHER"
    | "RULE_G_OWNER_ABSENT"
    | "RULE_B_OWNER_UNVERIFIED"
    | "RULE_C_VERIFIED_OWNER_ALONE";
  reason: string;
}

export function evaluatePrivacyPolicy(input: PrivacyPolicyInput): PrivacyPolicyResult {
  const effectiveOwnerVerified = Boolean(
    input.authenticatedSessionValid &&
    input.cameraEnabled &&
    !input.cameraError &&
    !input.purging &&
    input.ownerPresent &&
    input.ownerVerified,
  );

  // Never allow visibility without a valid authenticated Supabase session.
  if (!input.authenticatedSessionValid) {
    return {
      cameraEnabled: input.cameraEnabled,
      ownerPresent: input.ownerPresent,
      ownerVerified: false,
      unknownPresent: input.unknownPresent,
      nonOwnerPresent: input.nonOwnerPresent,
      sensitiveDataVisible: false,
      ruleApplied: "RULE_UNAUTHENTICATED",
      reason: "Sign in required to access private information.",
    };
  }

  // Mask immediately during purge / stop transition.
  if (input.purging) {
    return {
      cameraEnabled: input.cameraEnabled,
      ownerPresent: false,
      ownerVerified: false,
      unknownPresent: false,
      nonOwnerPresent: false,
      sensitiveDataVisible: false,
      ruleApplied: "RULE_PURGING",
      reason: "Clearing biometric data and resetting privacy state.",
    };
  }

  // Rule A: Camera OFF + valid authenticated session -> sensitive panels visible.
  if (!input.cameraEnabled) {
    return {
      cameraEnabled: false,
      ownerPresent: false,
      ownerVerified: false,
      unknownPresent: false,
      nonOwnerPresent: false,
      sensitiveDataVisible: true,
      ruleApplied: "RULE_A_CAMERA_OFF",
      reason: "Camera is off; access follows your authenticated session.",
    };
  }

  // Rule H: Camera error / failure fails closed immediately.
  if (input.cameraError) {
    return {
      cameraEnabled: true,
      ownerPresent: false,
      ownerVerified: false,
      unknownPresent: input.unknownPresent,
      nonOwnerPresent: input.nonOwnerPresent,
      sensitiveDataVisible: false,
      ruleApplied: "RULE_H_CAMERA_ERROR",
      reason: "Camera or recognition error — private information is locked (fail-closed).",
    };
  }

  // Rule F: Owner + another person (unknown or known non-owner) -> immediately mask.
  if (input.ownerPresent && (input.unknownPresent || input.nonOwnerPresent)) {
    return {
      cameraEnabled: true,
      ownerPresent: true,
      ownerVerified: effectiveOwnerVerified,
      unknownPresent: input.unknownPresent,
      nonOwnerPresent: input.nonOwnerPresent,
      sensitiveDataVisible: false,
      ruleApplied: "RULE_F_OWNER_AND_OTHER",
      reason: input.unknownPresent
        ? "Unknown person detected alongside owner — private information hidden."
        : "Another recognized person is present alongside owner — private information hidden.",
    };
  }

  // Rule D: Unknown person present -> immediately mask.
  if (input.unknownPresent) {
    return {
      cameraEnabled: true,
      ownerPresent: input.ownerPresent,
      ownerVerified: false,
      unknownPresent: true,
      nonOwnerPresent: input.nonOwnerPresent,
      sensitiveDataVisible: false,
      ruleApplied: "RULE_D_UNKNOWN_PRESENT",
      reason: "Unknown person in view — private information hidden.",
    };
  }

  // Rule E: Recognized non-owner present -> immediately mask.
  if (input.nonOwnerPresent) {
    return {
      cameraEnabled: true,
      ownerPresent: input.ownerPresent,
      ownerVerified: false,
      unknownPresent: false,
      nonOwnerPresent: true,
      sensitiveDataVisible: false,
      ruleApplied: "RULE_E_NON_OWNER_PRESENT",
      reason: "Non-owner person in view — private information hidden.",
    };
  }

  // Rule G: Owner left frame.
  if (!input.ownerPresent) {
    return {
      cameraEnabled: true,
      ownerPresent: false,
      ownerVerified: false,
      unknownPresent: false,
      nonOwnerPresent: false,
      sensitiveDataVisible: false,
      ruleApplied: input.uncertainPresent ? "RULE_H_CAMERA_ERROR" : "RULE_G_OWNER_ABSENT",
      reason: input.uncertainPresent
        ? "Uncertain face match — private information hidden until verified."
        : "Owner is not detected in frame — private information hidden.",
    };
  }

  // Rule B: Camera ON, owner present but not verified (or uncertain).
  if (!effectiveOwnerVerified || input.uncertainPresent) {
    return {
      cameraEnabled: true,
      ownerPresent: input.ownerPresent,
      ownerVerified: false,
      unknownPresent: false,
      nonOwnerPresent: false,
      sensitiveDataVisible: false,
      ruleApplied: "RULE_B_OWNER_UNVERIFIED",
      reason: "Owner verification incomplete — private information hidden.",
    };
  }

  // Rule C: Authenticated session + verified owner alone (no unknown or non-owner faces).
  const sensitiveDataVisible =
    input.authenticatedSessionValid &&
    effectiveOwnerVerified &&
    input.ownerPresent &&
    !input.unknownPresent &&
    !input.nonOwnerPresent;

  return {
    cameraEnabled: true,
    ownerPresent: true,
    ownerVerified: effectiveOwnerVerified,
    unknownPresent: false,
    nonOwnerPresent: false,
    sensitiveDataVisible,
    ruleApplied: sensitiveDataVisible ? "RULE_C_VERIFIED_OWNER_ALONE" : "RULE_B_OWNER_UNVERIFIED",
    reason: sensitiveDataVisible
      ? "Verified owner is alone in frame — private information visible."
      : "Private information hidden.",
  };
}
