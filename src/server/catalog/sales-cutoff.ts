/** Approved session sales cutoff: 15 minutes before performance. New starts only, not a cancellation of in-flight approvals. */
export const SALES_CUTOFF_MS = 15 * 60_000;
export const SALES_CUTOFF_SQL = "interval '15 minutes'";
