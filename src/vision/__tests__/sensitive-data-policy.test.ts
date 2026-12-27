import { describe, expect, it } from "vitest";
import {
  isLockVisionCommand,
  isSensitivePersonalDataQuery,
  isVerifyConsentReply,
} from "../services/sensitiveDataPolicy";

describe("sensitiveDataPolicy helpers", () => {
  it("detects voice/text commands to lock the face recognition system", () => {
    expect(isLockVisionCommand("lock face recognition system")).toBe(true);
    expect(isLockVisionCommand("Please lock the face recognition")).toBe(true);
    expect(isLockVisionCommand("lock vision")).toBe(true);
    expect(isLockVisionCommand("lock face settings")).toBe(true);
    expect(isLockVisionCommand("how do I lock a door?")).toBe(false);
    expect(isLockVisionCommand("what is my CA result?")).toBe(false);
  });

  it("detects user replies consenting to open the camera for verification", () => {
    expect(isVerifyConsentReply("okay, verify")).toBe(true);
    expect(isVerifyConsentReply("ok verify")).toBe(true);
    expect(isVerifyConsentReply("yes, open camera")).toBe(true);
    expect(isVerifyConsentReply("verify my face")).toBe(true);
    expect(isVerifyConsentReply("okay")).toBe(true);
    expect(isVerifyConsentReply("what is my CA result")).toBe(false);
    expect(isVerifyConsentReply("play some music")).toBe(false);
  });

  it("detects personal sensitive data requests without blocking generic questions", () => {
    expect(isSensitivePersonalDataQuery("what is my CA result?")).toBe(true);
    expect(isSensitivePersonalDataQuery("tell me my CA results")).toBe(true);
    expect(isSensitivePersonalDataQuery("show me my password")).toBe(true);
    expect(isSensitivePersonalDataQuery("what is my bank balance?")).toBe(true);
    expect(isSensitivePersonalDataQuery("tell me my personal info")).toBe(true);
    expect(isSensitivePersonalDataQuery("show my exam marks")).toBe(true);
    expect(isSensitivePersonalDataQuery("what is my passport number")).toBe(true);
    expect(isSensitivePersonalDataQuery("how to pass CA exam")).toBe(false);
    expect(isSensitivePersonalDataQuery("what is the weather today?")).toBe(false);
    expect(isSensitivePersonalDataQuery("play relaxing music")).toBe(false);
  });
});
