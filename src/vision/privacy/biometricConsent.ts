import { VISION_CONFIG } from "../config/vision.config";
import type { BiometricConsentRecord } from "../types/person.types";

export function createBiometricConsent(
  purpose: BiometricConsentRecord["purpose"],
  subjectName?: string,
): BiometricConsentRecord {
  const base: BiometricConsentRecord = {
    version: VISION_CONFIG.consentVersion,
    grantedAt: new Date().toISOString(),
    purpose,
  };
  if (subjectName?.trim()) {
    base.subjectName = subjectName.trim();
  }
  return base;
}

export function isValidBiometricConsent(record: BiometricConsentRecord | null): boolean {
  if (!record) return false;
  if (!record.grantedAt || Number.isNaN(Date.parse(record.grantedAt))) return false;
  return record.version === VISION_CONFIG.consentVersion;
}
