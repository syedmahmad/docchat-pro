/** How many chunks to retrieve per question. */
export const MATCH_COUNT = 5;

/** Minimum cosine similarity for a chunk to count as relevant. */
export const MATCH_THRESHOLD = 0.3;

/**
 * If a source-scoped search at MATCH_THRESHOLD comes back empty, retry once
 * at this lower bar before giving up — catches phrasing that's semantically
 * related but not a tight match, without weakening the primary threshold.
 */
export const MATCH_THRESHOLD_FALLBACK = 0.15;
