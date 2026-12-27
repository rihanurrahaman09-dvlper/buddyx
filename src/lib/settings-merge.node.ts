import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultSettings,
  mergeWorkspaceSettings,
  partialSettingsSchema,
  safeMediaUrl,
} from "./workspace";

test("partialSettingsSchema never fills defaults for omitted robot or theme keys", () => {
  const parsed = partialSettingsSchema.parse({ robotStyle: "visor" });
  assert.equal(parsed.robotStyle, "visor");
  assert.equal(parsed.botGender, undefined);
  assert.equal(parsed.robotColor, undefined);
  assert.equal(parsed.theme, undefined);
});

test("mergeWorkspaceSettings keeps female/violet/theme intact when editing robot style", () => {
  const step1 = mergeWorkspaceSettings(defaultSettings, {
    botGender: "female",
    robotColor: "violet",
    theme: "night",
  });
  const step2 = mergeWorkspaceSettings(step1, { robotStyle: "visor" });
  assert.equal(step2.botGender, "female");
  assert.equal(step2.robotColor, "violet");
  assert.equal(step2.theme, "night");
  assert.equal(step2.robotStyle, "visor");

  const step3 = mergeWorkspaceSettings(step2, { botGender: "male" });
  assert.equal(step3.botGender, "male");
  assert.equal(step3.robotStyle, "visor");
  assert.equal(step3.robotColor, "violet");
});

test("safeMediaUrl permits PDF data URLs while still rejecting javascript: URLs", () => {
  const pdf = "data:application/pdf;base64,JVBERi0x";
  assert.equal(safeMediaUrl(pdf), pdf);
  assert.equal(safeMediaUrl("javascript:alert(1)"), "");
});
