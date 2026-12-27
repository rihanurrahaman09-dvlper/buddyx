/**
 * Vector math helpers for L2-normalized face embeddings and cosine similarity.
 */

export type VectorLike = Float32Array | readonly number[];

export function l2Norm(vec: VectorLike): number {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i] ?? 0;
    if (!Number.isFinite(v)) return NaN;
    sum += v * v;
  }
  return Math.sqrt(sum);
}

export function l2Normalize(vec: VectorLike): Float32Array {
  const out = new Float32Array(vec.length);
  const norm = l2Norm(vec);
  if (!Number.isFinite(norm) || norm <= 1e-12) {
    return out;
  }
  for (let i = 0; i < vec.length; i++) {
    out[i] = (vec[i] ?? 0) / norm;
  }
  return out;
}

/**
 * Computes cosine similarity in [-1, 1] between two equal-length vectors.
 * Returns null if dimensions mismatch or vectors are degenerate/non-finite.
 */
export function cosineSimilarity(a: VectorLike, b: VectorLike): number | null {
  if (a.length === 0 || a.length !== b.length) return null;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return null;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 1e-12) return null;
  const raw = dot / denom;
  return Math.max(-1, Math.min(1, raw));
}

/**
 * Computes the L2-normalized mean centroid of one or more equal-length embeddings.
 */
export function computeCentroidEmbedding(vectors: readonly VectorLike[]): Float32Array | null {
  const first = vectors[0];
  if (!first || first.length === 0) return null;
  const dim = first.length;
  const acc = new Float64Array(dim);
  let validCount = 0;

  for (const vec of vectors) {
    if (vec.length !== dim) continue;
    const norm = l2Norm(vec);
    if (!Number.isFinite(norm) || norm <= 1e-12) continue;
    for (let i = 0; i < dim; i++) {
      acc[i] = (acc[i] ?? 0) + (vec[i] ?? 0) / norm;
    }
    validCount += 1;
  }

  if (validCount === 0) return null;
  const mean = new Float32Array(dim);
  for (let i = 0; i < dim; i++) {
    mean[i] = (acc[i] ?? 0) / validCount;
  }
  return l2Normalize(mean);
}
