import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildImageAttachmentName,
  computeFrameDelta,
  extractClipboardImageFile,
  formatCameraOrScreenError,
  isScreenCaptureCanceled,
} from "./vision-capture.ts";

describe("vision capture helpers", () => {
  it("computes normalized frame delta accurately", () => {
    const a = new Uint8Array([10, 20, 30, 40]);
    const b = new Uint8Array([10, 20, 30, 40]);
    assert.equal(computeFrameDelta(a, b), 0);
    assert.equal(computeFrameDelta(null, a), 1);

    const c = new Uint8Array([255, 255, 255, 255]);
    assert.ok(computeFrameDelta(new Uint8Array([0, 0, 0, 0]), c) === 1);
    const smallShift = new Uint8Array([15, 22, 31, 42]);
    assert.ok(computeFrameDelta(a, smallShift) < 0.05);
  });

  it("extracts image file from clipboard items or files", () => {
    const mockFile = { name: "clip.png", type: "image/png" } as File;
    const foundFromItems = extractClipboardImageFile({
      items: [
        { type: "text/plain", getAsFile: () => null },
        { type: "image/png", getAsFile: () => mockFile },
      ],
    });
    assert.equal(foundFromItems, mockFile);

    const foundFromFiles = extractClipboardImageFile({
      files: [{ name: "photo.jpg", type: "image/jpeg" } as File],
    });
    assert.equal(foundFromFiles?.name, "photo.jpg");

    assert.equal(extractClipboardImageFile({ items: [], files: [] }), null);
  });

  it("builds safe attachment filenames and clear iframe/permission messages", () => {
    assert.equal(buildImageAttachmentName("notes.jpg", "image/jpeg"), "notes.jpg");
    assert.match(buildImageAttachmentName("", "image/webp"), /^pasted-image-\d+\.webp$/);

    const iframeErr = formatCameraOrScreenError(
      {
        name: "NotAllowedError",
        message: "Access to display-capture is disallowed by permissions policy",
      },
      "screen",
    );
    assert.match(iframeErr, /Ctrl\+V/i);

    const notSupportedErr = formatCameraOrScreenError(
      {
        name: "NotSupportedError",
        message: "Not supported",
      },
      "screen",
    );
    assert.match(notSupportedErr, /Paste Screen|Ctrl\+V/i);

    assert.equal(isScreenCaptureCanceled({ name: "AbortError" }), true);
    assert.equal(
      isScreenCaptureCanceled({
        name: "NotAllowedError",
        message: "Access to display-capture is disallowed by permissions policy",
      }),
      false,
    );

    const camDenied = formatCameraOrScreenError({ name: "NotAllowedError" }, "camera");
    assert.match(camDenied, /camera permission/i);
  });
});
