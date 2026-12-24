/** Single-quote for a POSIX shell. */
export const sq = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;
