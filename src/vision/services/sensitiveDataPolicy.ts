/**
 * Pure intent helpers for face-recognition locking commands, one-time sensitive
 * personal-data gating, and camera verification confirmations.
 */

const LOCK_VISION_PATTERNS: readonly RegExp[] = [
  /\block\s+(?:the\s+)?(?:face\s+recognition|face\s+system|face\s+settings|face\s+mode|recognition\s+system|vision\s+system|vision\s+mode|vision\s+settings|vision)\b/i,
  /\block\s+face\s+recognition\s+system\b/i,
  /\block\s+(?:my\s+)?face\s+unlock\b/i,
];

const VERIFY_CONSENT_PATTERNS: readonly RegExp[] = [
  /^\s*(?:ok|okay|yes|yeah|yep|sure|alright|fine|go ahead|do it|please)(?:[\s,!.]*(?:verify(?:\s+me|\s+my\s+face|\s+now)?|open\s+(?:the\s+)?camera|start\s+(?:the\s+)?camera|check\s+my\s+face|unlock))?[\s,!.]*$/i,
  /^\s*(?:verify(?:\s+me|\s+my\s+face|\s+now)?|open\s+(?:the\s+)?camera(?:\s+to\s+verify)?|start\s+(?:the\s+)?camera(?:\s+to\s+verify)?|check\s+my\s+face)[\s,!.]*$/i,
];

const SENSITIVE_DIRECT_PATTERNS: readonly RegExp[] = [
  /\bmy\s+(?:ca|c\.a\.|exam|test|midterm|final|semester|board|gpa|cgpa|academic|school|college|university)\s+(?:result|results|score|scores|grade|grades|mark|marks|report|transcript)\b/i,
  /\b(?:ca|c\.a\.)\s+(?:result|results|score|scores|mark|marks|grade|grades)\b/i,
  /\bmy\s+(?:result|results|grade|grades|mark|marks|gpa|cgpa|transcript|report\s+card|scorecard)\b/i,
  /\bmy\s+(?:password|passwords|passcode|pin|otp|api\s*key|secret|secrets|credential|credentials|login)\b/i,
  /\bmy\s+(?:bank|banking|account\s+number|card\s+number|credit\s+card|debit\s+card|cvv|routing|iban|balance|salary|income|tax|taxes|payslip)\b/i,
  /\bmy\s+(?:passport|nid|national\s+id|aadhaar|aadhar|pan\s+card|ssn|social\s+security|driver(?:'s)?\s+license|id\s+number|home\s+address|phone\s+number|date\s+of\s+birth|dob)\b/i,
  /\bmy\s+(?:medical|health|diagnosis|prescription|blood\s+group|report|diary|journal|private\s+note|secret\s+note|personal\s+info|personal\s+information|personal\s+data|private\s+data|sensitive\s+data)\b/i,
  /\b(?:show|tell|give|check|read|open|find|get)\s+(?:me\s+)?(?:my\s+)?(?:personal|private|sensitive|confidential)\s+(?:data|info|information|details|notes|memories|files|records|results)\b/i,
];

const PUBLIC_EDUCATIONAL_EXCLUSIONS: readonly RegExp[] = [
  /\bhow\s+(?:to|do\s+i)\s+(?:pass|prepare|study|calculate|check)\b/i,
  /\bwhat\s+is\s+(?:the\s+)?(?:difference|meaning|definition|formula)\b/i,
];

export function isLockVisionCommand(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return LOCK_VISION_PATTERNS.some((re) => re.test(trimmed));
}

export function isVerifyConsentReply(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return VERIFY_CONSENT_PATTERNS.some((re) => re.test(trimmed));
}

export function isSensitivePersonalDataQuery(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  // Ignore obvious generic educational questions unless they explicitly say "my ..."
  if (
    PUBLIC_EDUCATIONAL_EXCLUSIONS.some((re) => re.test(trimmed)) &&
    !/\bmy\s+(?:ca|c\.a\.|result|grade|mark|password|pin|bank|salary|passport|nid|aadhaar|medical|personal|private)\b/i.test(
      trimmed,
    )
  ) {
    return false;
  }
  return SENSITIVE_DIRECT_PATTERNS.some((re) => re.test(trimmed));
}
