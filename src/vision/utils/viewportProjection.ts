import type { FaceBoundingBox, NormalizedPoint } from "../types/face.types";

export interface ViewportRect {
  leftPx: number;
  topPx: number;
  widthPx: number;
  heightPx: number;
}

export interface ViewportProjection {
  /** Scale factor applied to source video pixels to fill/fit container. */
  scale: number;
  /** Offset of the scaled source frame's top-left corner inside the container (px). */
  offsetX: number;
  offsetY: number;
  frameWidth: number;
  frameHeight: number;
  containerWidth: number;
  containerHeight: number;
  fit: "cover" | "contain";
  mirrored: boolean;
}

/**
 * Computes the exact CSS `object-cover` or `object-contain` mapping from raw
 * video frame pixels (`frameWidth × frameHeight`) into rendered container pixels
 * (`containerWidth × containerHeight`).
 */
export function computeViewportProjection(
  frameWidth: number,
  frameHeight: number,
  containerWidth: number,
  containerHeight: number,
  fit: "cover" | "contain" = "cover",
  mirrored = true,
): ViewportProjection | null {
  if (frameWidth <= 0 || frameHeight <= 0 || containerWidth <= 0 || containerHeight <= 0) {
    return null;
  }
  const scaleX = containerWidth / frameWidth;
  const scaleY = containerHeight / frameHeight;
  const scale = fit === "cover" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
  const renderedW = frameWidth * scale;
  const renderedH = frameHeight * scale;
  return {
    scale,
    offsetX: (containerWidth - renderedW) / 2,
    offsetY: (containerHeight - renderedH) / 2,
    frameWidth,
    frameHeight,
    containerWidth,
    containerHeight,
    fit,
    mirrored,
  };
}

/**
 * Projects a normalized video-frame point `[0..1]` into container percentage coords `[0..100]`.
 */
export function projectPointToContainerPct(
  pt: NormalizedPoint,
  projection: ViewportProjection | null,
  fallbackMirrored = true,
): { xPct: number; yPct: number } {
  if (!projection) {
    return {
      xPct: (fallbackMirrored ? 1 - pt.x : pt.x) * 100,
      yPct: pt.y * 100,
    };
  }
  const rawX = projection.mirrored ? 1 - pt.x : pt.x;
  const px = rawX * projection.frameWidth * projection.scale + projection.offsetX;
  const py = pt.y * projection.frameHeight * projection.scale + projection.offsetY;
  return {
    xPct: (px / projection.containerWidth) * 100,
    yPct: (py / projection.containerHeight) * 100,
  };
}

/**
 * Projects a normalized face bounding box onto rendered container percentage coords `[0..100]`,
 * accurately accounting for `object-cover` cropping, `object-contain` letterboxing, and mirroring.
 */
export function projectBoxToContainerPct(
  bbox: FaceBoundingBox,
  projection: ViewportProjection | null,
  fallbackMirrored = true,
): { leftPct: number; topPct: number; widthPct: number; heightPct: number; clipped: boolean } {
  if (!projection) {
    const leftPct = (fallbackMirrored ? 1 - (bbox.normX + bbox.normWidth) : bbox.normX) * 100;
    return {
      leftPct: Math.max(0, leftPct),
      topPct: Math.max(0, bbox.normY * 100),
      widthPct: Math.min(100, bbox.normWidth * 100),
      heightPct: Math.min(100, bbox.normHeight * 100),
      clipped: false,
    };
  }

  const rawLeft = projection.mirrored ? 1 - (bbox.normX + bbox.normWidth) : bbox.normX;
  const rawTop = bbox.normY;
  const leftPx = rawLeft * projection.frameWidth * projection.scale + projection.offsetX;
  const topPx = rawTop * projection.frameHeight * projection.scale + projection.offsetY;
  const widthPx = bbox.normWidth * projection.frameWidth * projection.scale;
  const heightPx = bbox.normHeight * projection.frameHeight * projection.scale;

  const rightPx = leftPx + widthPx;
  const bottomPx = topPx + heightPx;
  const clampedLeft = Math.max(0, leftPx);
  const clampedTop = Math.max(0, topPx);
  const clampedRight = Math.min(projection.containerWidth, rightPx);
  const clampedBottom = Math.min(projection.containerHeight, bottomPx);
  const clipped =
    leftPx < -4 ||
    topPx < -4 ||
    rightPx > projection.containerWidth + 4 ||
    bottomPx > projection.containerHeight + 4;

  return {
    leftPct: (clampedLeft / projection.containerWidth) * 100,
    topPct: (clampedTop / projection.containerHeight) * 100,
    widthPct: (Math.max(0, clampedRight - clampedLeft) / projection.containerWidth) * 100,
    heightPct: (Math.max(0, clampedBottom - clampedTop) / projection.containerHeight) * 100,
    clipped,
  };
}

/**
 * Key curated MediaPipe 468/478-point FaceMesh indices for sleek real-time AR landmark overlay
 * (eyebrows, eyes, irises, nose ridge, lips, jawline anchor dots) without cluttering the face.
 */
export const CURATED_LANDMARK_INDICES: readonly number[] = [
  // Eyebrows
  70, 63, 105, 66, 107, 336, 296, 334, 293, 300,
  // Left & Right eye contours
  33, 160, 158, 133, 153, 144, 362, 385, 387, 263, 373, 380,
  // Nose bridge & tip
  168, 197, 5, 1, 98, 327,
  // Lips
  61, 39, 0, 269, 291, 405, 17, 181,
  // Face oval contour anchors
  10, 234, 172, 152, 397, 454,
];

/** Curated iris center indices (available on 478-point mesh). */
export const IRIS_LANDMARK_INDICES: readonly number[] = [468, 473];
