// Shared text normalisation and matching for every search box in the app.
//
// THE BUG THIS REPLACES
// ─────────────────────
// The previous normaliser lowercased first, then replaced every character
// outside [a-z0-9\s] with a SPACE. Any accented letter therefore became a word
// break:
//
//   "Ordoñez, Jaypee S."  ->  "ordo ez jaypee s"
//   "Muñoz, Maria"        ->  "mu oz maria"
//   "Peña, Juan"          ->  "pe a juan"
//
// So typing the plain-ASCII spelling ("Ordonez") matched nothing, and the same
// person spelled with and without the tilde produced two different keys. Since
// this function is also used to GROUP rows by employee, that split records for
// the same person. Filipino names carry ñ often enough that this was a standing
// findability hole rather than an edge case.
//
// Folding the accent first (Unicode NFD, then drop the combining marks) makes
// "Ordoñez" and "Ordonez" the same string, which fixes searching and grouping
// together.

/** "Ordoñez" -> "Ordonez". Leaves unaccented text untouched. */
export const foldDiacritics = (value = '') =>
  String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Canonical form for comparing names and free text: accent-folded, lowercased,
 * punctuation collapsed to single spaces, trimmed.
 *
 *   "  Ordoñez, Jaypee S. " -> "ordonez jaypee s"
 */
export const normalizeSearch = (value = '') =>
  foldDiacritics(value)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Does `haystack` match everything the user typed?
 *
 * Token-based and order-independent, so "santos larizze" finds
 * "Larizze Anne A. Santos" — a plain substring test does not, and people
 * routinely type a surname first. An empty query matches everything.
 */
export const matchesSearch = (haystack, query) => {
  const needle = normalizeSearch(query);
  if (!needle) return true;
  const target = normalizeSearch(haystack);
  if (!target) return false;
  return needle.split(' ').every((token) => target.includes(token));
};

/**
 * Build a matcher once for a query, then apply it to many rows. Avoids
 * re-normalising the query for every row in a large table.
 */
export const buildMatcher = (query) => {
  const tokens = normalizeSearch(query).split(' ').filter(Boolean);
  if (tokens.length === 0) return () => true;
  return (haystack) => {
    const target = normalizeSearch(haystack);
    return target ? tokens.every((token) => target.includes(token)) : false;
  };
};

/** Join the fields a row should be searchable by into one haystack. */
export const searchHaystack = (...parts) => parts.filter(Boolean).join(' ');
