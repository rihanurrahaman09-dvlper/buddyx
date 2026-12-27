import type { FaceBoundingBox, HeadPoseEstimate, NormalizedPoint } from "../types/face.types";

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function buildBoundingBox(
  originX: number,
  originY: number,
  width: number,
  height: number,
  frameWidth: number,
  frameHeight: number,
): FaceBoundingBox {
  const safeW = Math.max(1, frameWidth);
  const safeH = Math.max(1, frameHeight);
  const x = Math.max(0, originX);
  const y = Math.max(0, originY);
  const clampedW = Math.max(0, Math.min(safeW - x, width));
  const clampedH = Math.max(0, Math.min(safeH - y, height));
  return {
    x,
    y,
    width: clampedW,
    height: clampedH,
    normX: clamp01(x / safeW),
    normY: clamp01(y / safeH),
    normWidth: clamp01(clampedW / safeW),
    normHeight: clamp01(clampedH / safeH),
  };
}

export function computeIoU(a: FaceBoundingBox, b: FaceBoundingBox): number {
  const ax2 = a.normX + a.normWidth;
  const ay2 = a.normY + a.normHeight;
  const bx2 = b.normX + b.normWidth;
  const by2 = b.normY + b.normHeight;

  const ix1 = Math.max(a.normX, b.normX);
  const iy1 = Math.max(a.normY, b.normY);
  const ix2 = Math.min(ax2, bx2);
  const iy2 = Math.min(ay2, by2);

  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  const areaA = Math.max(0, a.normWidth * a.normHeight);
  const areaB = Math.max(0, b.normWidth * b.normHeight);
  const union = areaA + areaB - inter;
  if (union <= 1e-12) return 0;
  return inter / union;
}

export function computeCenterDistanceNorm(a: FaceBoundingBox, b: FaceBoundingBox): number {
  const acx = a.normX + a.normWidth / 2;
  const acy = a.normY + a.normHeight / 2;
  const bcx = b.normX + b.normWidth / 2;
  const bcy = b.normY + b.normHeight / 2;
  return Math.hypot(acx - bcx, acy - bcy);
}

/**
 * Estimates yaw, pitch, and roll heuristically from MediaPipe 6-point BlazeFace keypoints:
 * [0] right eye, [1] left eye, [2] nose tip, [3] mouth center, [4] right ear, [5] left ear.
 */
export function estimateHeadPoseFromKeypoints(
  keypoints: readonly NormalizedPoint[],
): HeadPoseEstimate | null {
  const rightEye = keypoints[0];
  const leftEye = keypoints[1];
  const nose = keypoints[2];
  const mouth = keypoints[3];
  if (!rightEye || !leftEye || !nose) return null;

  const dx = leftEye.x - rightEye.x;
  const dy = leftEye.y - rightEye.y;
  const eyeDist = Math.hypot(dx, dy);
  if (eyeDist < 1e-4) return null;

  const rollDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const eyeMidX = (rightEye.x + leftEye.x) / 2;
  const eyeMidY = (rightEye.y + leftEye.y) / 2;

  // Nose horizontal offset relative to eye midpoint approximates yaw.
  const yawRatio = (nose.x - eyeMidX) / eyeDist;
  const yawDeg = Math.max(-90, Math.min(90, yawRatio * 75));

  // Nose vertical position between eyes and mouth approximates pitch.
  let pitchDeg = 0;
  if (mouth) {
    const faceSpan = Math.max(1e-4, mouth.y - eyeMidY);
    const ratio = (nose.y - eyeMidY) / faceSpan;
    pitchDeg = Math.max(-60, Math.min(60, (ratio - 0.56) * 110));
  }

  return { yawDeg, pitchDeg, rollDeg };
}

function dist(a: NormalizedPoint, b: NormalizedPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Computes average Eye Aspect Ratio (EAR) from MediaPipe FaceLandmarker 468/478 landmarks.
 * Returns null if landmarks are absent or incomplete.
 */
export function computeEyeAspectRatio(landmarks?: readonly NormalizedPoint[]): number | null {
  if (!landmarks || landmarks.length < 388) return null;

  // Left eye indices in MediaPipe FaceMesh
  const lOuter = landmarks[33];
  const lInner = landmarks[133];
  const lTop1 = landmarks[160];
  const lTop2 = landmarks[158];
  const lBot1 = landmarks[144];
  const lBot2 = landmarks[153];

  // Right eye indices in MediaPipe FaceMesh
  const rInner = landmarks[362];
  const rOuter = landmarks[263];
  const rTop1 = landmarks[385];
  const rTop2 = landmarks[387];
  const rBot1 = landmarks[380];
  const rBot2 = landmarks[373];

  if (
    !lOuter ||
    !lInner ||
    !lTop1 ||
    !lTop2 ||
    !lBot1 ||
    !lBot2 ||
    !rInner ||
    !rOuter ||
    !rTop1 ||
    !rTop2 ||
    !rBot1 ||
    !rBot2
  ) {
    return null;
  }

  const leftHoriz = dist(lOuter, lInner);
  const rightHoriz = dist(rInner, rOuter);
  if (leftHoriz < 1e-4 || rightHoriz < 1e-4) return null;

  const leftEar = (dist(lTop1, lBot1) + dist(lTop2, lBot2)) / (2 * leftHoriz);
  const rightEar = (dist(rTop1, rBot1) + dist(rTop2, rBot2)) / (2 * rightHoriz);
  return (leftEar + rightEar) / 2;
}

/**
 * Canonical 112×112 reference landmarks for OpenCV Zoo SFace / ArcFace `alignCrop()`.
 * Ordering: [rightEye(viewer-left), leftEye(viewer-right), noseTip, rightMouth(viewer-left), leftMouth(viewer-right)].
 */
export const SFACE_CANONICAL_5PT: ReadonlyArray<readonly [number, number]> = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

export interface Point2D {
  x: number;
  y: number;
}

export interface SimilarityTransform2D {
  /** Maps source point (sx, sy) -> destination (dx, dy) via: dx = a*sx - b*sy + tx; dy = b*sx + a*sy + ty */
  a: number;
  b: number;
  tx: number;
  ty: number;
}

function averagePoints(pts: readonly (NormalizedPoint | undefined)[]): Point2D | null {
  let sx = 0;
  let sy = 0;
  let count = 0;
  for (const p of pts) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    sx += p.x;
    sy += p.y;
    count += 1;
  }
  if (count === 0) return null;
  return { x: sx / count, y: sy / count };
}

/**
 * Extracts canonical 5-point landmarks in pixel coordinates for SFace alignment.
 * Prefers the 468/478-point MediaPipe FaceLandmarker mesh for high-precision eye centers,
 * nose tip, and mouth corners; falls back to BlazeFace 6-point keypoints when absent.
 */
export function extractCanonicalFivePoints(
  frameWidth: number,
  frameHeight: number,
  keypoints: readonly NormalizedPoint[],
  landmarks?: readonly NormalizedPoint[],
): { src: Point2D[]; dst: Point2D[]; mode: "5pt-mesh" | "3pt-blazeface" } | null {
  const safeW = Math.max(1, frameWidth);
  const safeH = Math.max(1, frameHeight);

  if (landmarks && landmarks.length >= 388) {
    // Viewer-left eye (subject right eye): corners 33/133 + iris center if 478-pt mesh (468)
    const rightEyeNorm =
      landmarks.length >= 473 && landmarks[468]
        ? landmarks[468]!
        : averagePoints([landmarks[33], landmarks[133], landmarks[159], landmarks[145]]);
    // Viewer-right eye (subject left eye): corners 362/263 + iris center if 478-pt mesh (473)
    const leftEyeNorm =
      landmarks.length >= 478 && landmarks[473]
        ? landmarks[473]!
        : averagePoints([landmarks[362], landmarks[263], landmarks[386], landmarks[374]]);
    const noseNorm = landmarks[1] ?? landmarks[4];
    const rightMouthNorm = landmarks[61];
    const leftMouthNorm = landmarks[291];

    if (rightEyeNorm && leftEyeNorm && noseNorm && rightMouthNorm && leftMouthNorm) {
      // Ensure consistent left-to-right ordering in image space so mirrored frames stay aligned.
      const rEye = { x: rightEyeNorm.x * safeW, y: rightEyeNorm.y * safeH };
      const lEye = { x: leftEyeNorm.x * safeW, y: leftEyeNorm.y * safeH };
      const rMouth = { x: rightMouthNorm.x * safeW, y: rightMouthNorm.y * safeH };
      const lMouth = { x: leftMouthNorm.x * safeW, y: leftMouthNorm.y * safeH };
      const nose = { x: noseNorm.x * safeW, y: noseNorm.y * safeH };

      const [eye0, eye1] = rEye.x <= lEye.x ? [rEye, lEye] : [lEye, rEye];
      const [mouth0, mouth1] = rMouth.x <= lMouth.x ? [rMouth, lMouth] : [lMouth, rMouth];

      if (Math.hypot(eye1.x - eye0.x, eye1.y - eye0.y) >= 4) {
        return {
          src: [eye0, eye1, nose, mouth0, mouth1],
          dst: SFACE_CANONICAL_5PT.map(([x, y]) => ({ x, y })),
          mode: "5pt-mesh",
        };
      }
    }
  }

  // Fallback: BlazeFace 6-point keypoints [rightEye, leftEye, noseTip, mouthCenter, ...].
  const kp0 = keypoints[0];
  const kp1 = keypoints[1];
  const kp2 = keypoints[2];
  if (kp0 && kp1 && kp2) {
    const p0 = { x: kp0.x * safeW, y: kp0.y * safeH };
    const p1 = { x: kp1.x * safeW, y: kp1.y * safeH };
    const nose = { x: kp2.x * safeW, y: kp2.y * safeH };
    const [eye0, eye1] = p0.x <= p1.x ? [p0, p1] : [p1, p0];
    if (Math.hypot(eye1.x - eye0.x, eye1.y - eye0.y) >= 4) {
      const srcPts: Point2D[] = [eye0, eye1, nose];
      const dstPts: Point2D[] = [
        { x: SFACE_CANONICAL_5PT[0]![0], y: SFACE_CANONICAL_5PT[0]![1] },
        { x: SFACE_CANONICAL_5PT[1]![0], y: SFACE_CANONICAL_5PT[1]![1] },
        { x: SFACE_CANONICAL_5PT[2]![0], y: SFACE_CANONICAL_5PT[2]![1] },
      ];
      // Include mouth midpoint when available so pitch/vertical scale match SFace template.
      const kp3 = keypoints[3];
      if (kp3) {
        srcPts.push({ x: kp3.x * safeW, y: kp3.y * safeH });
        dstPts.push({
          x: (SFACE_CANONICAL_5PT[3]![0] + SFACE_CANONICAL_5PT[4]![0]) / 2,
          y: (SFACE_CANONICAL_5PT[3]![1] + SFACE_CANONICAL_5PT[4]![1]) / 2,
        });
      }
      return { src: srcPts, dst: dstPts, mode: "3pt-blazeface" };
    }
  }

  return null;
}

/**
 * Closed-form least-squares 2D similarity transform (Procrustes / Umeyama, no reflection).
 * Maps source pixel points directly onto destination canonical 112×112 coordinates.
 */
export function estimateSimilarityTransform(
  src: readonly Point2D[],
  dst: readonly Point2D[],
): SimilarityTransform2D | null {
  const n = Math.min(src.length, dst.length);
  if (n < 2) return null;

  let srcMeanX = 0;
  let srcMeanY = 0;
  let dstMeanX = 0;
  let dstMeanY = 0;
  for (let i = 0; i < n; i++) {
    srcMeanX += src[i]!.x;
    srcMeanY += src[i]!.y;
    dstMeanX += dst[i]!.x;
    dstMeanY += dst[i]!.y;
  }
  srcMeanX /= n;
  srcMeanY /= n;
  dstMeanX /= n;
  dstMeanY /= n;

  let srcVar = 0;
  let dotRe = 0;
  let dotIm = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i]!.x - srcMeanX;
    const sy = src[i]!.y - srcMeanY;
    const dx = dst[i]!.x - dstMeanX;
    const dy = dst[i]!.y - dstMeanY;
    srcVar += sx * sx + sy * sy;
    dotRe += sx * dx + sy * dy;
    dotIm += sx * dy - sy * dx;
  }
  if (!Number.isFinite(srcVar) || srcVar <= 1e-6) return null;

  const a = dotRe / srcVar;
  const b = dotIm / srcVar;
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.hypot(a, b) <= 1e-6) return null;

  const tx = dstMeanX - (a * srcMeanX - b * srcMeanY);
  const ty = dstMeanY - (b * srcMeanX + a * srcMeanY);
  return { a, b, tx, ty };
}

/**
 * Extracts a canonical 112×112 similarity-aligned face crop matching OpenCV SFace
 * (`FaceRecognizerSF::alignCrop()`). Prefers 468/478-point FaceLandmarker mesh for
 * accurate inter-person separation; falls back to BlazeFace keypoints or bbox crop.
 */
export function drawAlignedFaceCrop(
  source: CanvasImageSource,
  frameWidth: number,
  frameHeight: number,
  bbox: FaceBoundingBox,
  keypoints: readonly NormalizedPoint[],
  targetCanvas: HTMLCanvasElement,
  size: number,
  landmarks?: readonly NormalizedPoint[],
): boolean {
  const ctx = targetCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  if (targetCanvas.width !== size) targetCanvas.width = size;
  if (targetCanvas.height !== size) targetCanvas.height = size;

  const scaleToSize = size / 112;
  const pts = extractCanonicalFivePoints(frameWidth, frameHeight, keypoints, landmarks);
  const transform = pts
    ? estimateSimilarityTransform(
        pts.src,
        pts.dst.map((p) => ({ x: p.x * scaleToSize, y: p.y * scaleToSize })),
      )
    : null;

  ctx.save();
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  if (typeof ctx.imageSmoothingQuality === "string") {
    ctx.imageSmoothingQuality = "high";
  }

  if (transform) {
    // Canvas setTransform(a, b, c, d, e, f): dx = a*sx + c*sy + e, dy = b*sx + d*sy + f
    ctx.setTransform(
      transform.a,
      transform.b,
      -transform.b,
      transform.a,
      transform.tx,
      transform.ty,
    );
    ctx.drawImage(source, 0, 0, frameWidth, frameHeight);
    ctx.restore();
    return true;
  }

  // Last-resort bbox center fallback if no usable keypoints exist.
  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;
  const cropSide = Math.max(bbox.width, bbox.height) * 1.15;
  ctx.translate(size / 2, size / 2);
  const scale = size / Math.max(1, cropSide);
  ctx.scale(scale, scale);
  ctx.translate(-cx, -cy);
  ctx.drawImage(source, 0, 0, frameWidth, frameHeight);
  ctx.restore();
  return true;
}
