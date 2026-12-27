import { VISION_CONFIG } from "../config/vision.config";
import type { BackgroundSignature } from "../types/scene.types";

/**
 * Generates a coarse, privacy-preserving luminance grid signature from RGBA pixel data.
 * No raw photograph, color photo, or recognizable biometric detail is retained.
 */
export function computeBackgroundSignature(
  imageData: { data: Uint8ClampedArray; width: number; height: number },
  cols: number = VISION_CONFIG.scene.gridCols,
  rows: number = VISION_CONFIG.scene.gridRows,
): BackgroundSignature {
  const { data, width, height } = imageData;
  const safeCols = Math.max(2, cols);
  const safeRows = Math.max(2, rows);
  const cells: number[] = [];

  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return {
      cols: safeCols,
      rows: safeRows,
      cells: new Array(safeCols * safeRows).fill(0),
      hash: "0".repeat(8),
    };
  }

  for (let r = 0; r < safeRows; r++) {
    const y0 = Math.floor((r * height) / safeRows);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * height) / safeRows));
    for (let c = 0; c < safeCols; c++) {
      const x0 = Math.floor((c * width) / safeCols);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * width) / safeCols));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < Math.min(height, y1); y++) {
        for (let x = x0; x < Math.min(width, x1); x++) {
          const idx = (y * width + x) * 4;
          const luma =
            0.299 * (data[idx] ?? 0) + 0.587 * (data[idx + 1] ?? 0) + 0.114 * (data[idx + 2] ?? 0);
          sum += luma;
          count += 1;
        }
      }
      const norm = count > 0 ? Math.round((sum / count / 255) * 1000) / 1000 : 0;
      cells.push(norm);
    }
  }

  return {
    cols: safeCols,
    rows: safeRows,
    cells,
    hash: hashQuantizedCells(cells),
  };
}

/** FNV-1a 32-bit hash over quantized 4-bit luminance buckets. */
export function hashQuantizedCells(cells: readonly number[]): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < cells.length; i++) {
    const quantized = Math.max(0, Math.min(15, Math.round((cells[i] ?? 0) * 15)));
    hash ^= quantized;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Normalized mean absolute difference in [0..1] between two background signatures. */
export function compareBackgroundSignatures(
  a: BackgroundSignature | null,
  b: BackgroundSignature | null,
): number {
  if (!a || !b || a.cols !== b.cols || a.rows !== b.rows || a.cells.length !== b.cells.length) {
    return 0;
  }
  if (a.cells.length === 0) return 0;
  let diffSum = 0;
  for (let i = 0; i < a.cells.length; i++) {
    diffSum += Math.abs((a.cells[i] ?? 0) - (b.cells[i] ?? 0));
  }
  return diffSum / a.cells.length;
}
