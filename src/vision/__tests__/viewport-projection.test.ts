import { describe, expect, it } from "vitest";
import { buildBoundingBox } from "../utils/faceGeometry";
import {
  computeViewportProjection,
  projectBoxToContainerPct,
  projectPointToContainerPct,
} from "../utils/viewportProjection";

describe("viewportProjection (object-cover & object-contain alignment)", () => {
  it("projects object-cover boxes accurately when webcam 4:3 renders inside 16:9 container", () => {
    // 640x480 (4:3) video filling 640x360 (16:9) container via object-cover
    // scale = max(640/640, 360/480) = 1.0, renderedW = 640, renderedH = 480, offsetY = -60
    const proj = computeViewportProjection(640, 480, 640, 360, "cover", false);
    expect(proj).not.toBeNull();
    expect(proj!.scale).toBeCloseTo(1, 5);
    expect(proj!.offsetX).toBeCloseTo(0, 5);
    expect(proj!.offsetY).toBeCloseTo(-60, 5);

    // Face centered vertically at pixel y=180..300 (center 240) should render dead center (y=120..240 => 33.3%..66.7%)
    const bbox = buildBoundingBox(260, 180, 120, 120, 640, 480);
    const boxPct = projectBoxToContainerPct(bbox, proj, false);
    expect(boxPct.topPct).toBeCloseTo((120 / 360) * 100, 1);
    expect(boxPct.heightPct).toBeCloseTo((120 / 360) * 100, 1);
    expect(boxPct.leftPct).toBeCloseTo((260 / 640) * 100, 1);
  });

  it("mirrors X coordinates cleanly for front-facing selfie camera", () => {
    const proj = computeViewportProjection(640, 480, 640, 480, "cover", true);
    const bbox = buildBoundingBox(100, 120, 100, 120, 640, 480);
    const boxPct = projectBoxToContainerPct(bbox, proj, true);
    // Mirrored: right edge 200px becomes left edge 440px
    expect(boxPct.leftPct).toBeCloseTo((440 / 640) * 100, 1);
    expect(boxPct.widthPct).toBeCloseTo((100 / 640) * 100, 1);

    const ptPct = projectPointToContainerPct({ x: 0.25, y: 0.5 }, proj, true);
    expect(ptPct.xPct).toBeCloseTo(75, 1);
    expect(ptPct.yPct).toBeCloseTo(50, 1);
  });

  it("handles object-contain letterboxing accurately", () => {
    // 480x640 portrait video inside 640x480 landscape box
    const proj = computeViewportProjection(480, 640, 640, 480, "contain", false);
    expect(proj).not.toBeNull();
    expect(proj!.scale).toBeCloseTo(0.75, 4);
    expect(proj!.offsetX).toBeCloseTo(140, 2);
    expect(proj!.offsetY).toBeCloseTo(0, 2);

    const pt = projectPointToContainerPct({ x: 0.5, y: 0.5 }, proj, false);
    expect(pt.xPct).toBeCloseTo(50, 1);
    expect(pt.yPct).toBeCloseTo(50, 1);
  });

  it("falls back safely when projection is unavailable", () => {
    const bbox = buildBoundingBox(100, 100, 200, 200, 1000, 1000);
    const unmirrored = projectBoxToContainerPct(bbox, null, false);
    expect(unmirrored.leftPct).toBeCloseTo(10, 1);
    expect(unmirrored.widthPct).toBeCloseTo(20, 1);
  });
});
