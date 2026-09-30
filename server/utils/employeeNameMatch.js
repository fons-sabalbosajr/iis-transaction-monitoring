// Employee name matching with confidence scoring (server-side mirror of the
// client matcher in front-end/src/utils/iisTransactions.js). Used for
// re-matching transactions and for IIS Glitches detection.

const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);
export const AUTO_ATTACH_MIN = 0.66;
export const HIGH_CONFIDENCE = 0.85;

// "Ordoñez" -> "Ordonez". Folding BEFORE stripping punctuation matters: the
// strip used to turn every accented letter into a word break ("ordo ez"), so the
// same person spelled with and without the tilde got two keys, and an accented
// receiver never matched its HR-PMS record. Mirrors the client's searchText.js.
export const foldDiacritics = (value = '') =>
  String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');

export const normalizeName = (value = '') => foldDiacritics(value)
  .toLowerCase()
  .replace(/[^a-z0-9\s]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// "Climaco A. JuradoJr." -> "Climaco A. Jurado Jr.". IIS extracts glue the name
// suffix onto the surname, which produced a single "juradojr" token that matches
// nobody — six receivers sat unmatched for this alone. Only a capitalised suffix
// directly after a lowercase letter is split, so ordinary names are untouched.
export const separateNameSuffix = (value = '') =>
  String(value || '').replace(/([a-z])(Jr|Sr|II|III|IV)\b\.?/g, '$1 $2');

// Reorder "Last, First M." -> "First M Last".
export const canonicalNameForm = (value = '') => {
  const raw = separateNameSuffix(value).trim();
  if (raw.includes(',')) {
    const [last, ...rest] = raw.split(',');
    return `${rest.join(' ')} ${last}`.replace(/\s+/g, ' ').trim();
  }
  return raw;
};

const nameTokens = (value = '') => normalizeName(canonicalNameForm(value))
  .split(' ')
  .filter((token) => token.length > 1 && !NAME_SUFFIXES.has(token));

const tokenOverlap = (queryTokens, entryTokens) => {
  if (!queryTokens.length || !entryTokens.length) return 0;
  const entrySet = new Set(entryTokens);
  const matched = queryTokens.filter((token) => entrySet.has(token)).length;
  return matched / Math.max(queryTokens.length, entryTokens.length);
};

export const buildEmployeeIndex = (employees = []) => employees.map((employee) => ({
  employee,
  normalized: normalizeName(canonicalNameForm(employee.name)),
  coreTokens: nameTokens(employee.name),
}));

/**
 * Score every employee against a name and return the best candidates first.
 *
 * Extracted from `matchEmployee` so VERA can show an operator the runners-up it
 * is choosing between. Both callers MUST stay on this one implementation: a
 * second scorer would let VERA propose a link the system itself would not have
 * made, which is exactly the kind of quiet divergence that erodes trust in a
 * suggestion.
 *
 * @returns {Array<{employee, confidence: number, strategy: string}>} sorted desc.
 */
export const rankEmployeeCandidates = (name, employeeIndex, limit = 5) => {
  const canonical = canonicalNameForm(name);
  const normalized = normalizeName(canonical);
  if (!normalized) return [];

  const exact = employeeIndex.find((entry) => entry.normalized === normalized);
  if (exact) return [{ employee: exact.employee, confidence: 1, strategy: 'exact' }];

  const queryTokens = nameTokens(canonical);
  if (queryTokens.length === 0) return [];
  const queryFirst = queryTokens[0];
  const queryLast = queryTokens[queryTokens.length - 1];

  return employeeIndex
    .map((entry) => {
      const entryTokens = entry.coreTokens;
      if (!entryTokens.length) return { employee: entry.employee, confidence: 0, strategy: 'none' };
      const entryFirst = entryTokens[0];
      const entryLast = entryTokens[entryTokens.length - 1];
      let confidence = tokenOverlap(queryTokens, entryTokens);
      let strategy = 'fuzzy';
      if (entryTokens.includes(queryFirst) && entryTokens.includes(queryLast) && queryFirst !== queryLast) {
        if (0.9 > confidence) { confidence = 0.9; strategy = 'first-last'; }
      } else if (entryLast === queryLast && queryLast) {
        if (0.55 > confidence) { confidence = 0.55; strategy = 'last-only'; }
      } else if (entryFirst === queryFirst && queryFirst) {
        if (0.5 > confidence) { confidence = 0.5; strategy = 'first-only'; }
      }
      return { employee: entry.employee, confidence, strategy };
    })
    .sort((left, right) => right.confidence - left.confidence)
    .slice(0, Math.max(1, limit));
};

// Returns { employee, confidence (0-1), strategy, ambiguous }.
export const matchEmployee = (name, employeeIndex) => {
  const scored = rankEmployeeCandidates(name, employeeIndex, 2);
  if (scored.length === 0) return { employee: null, confidence: 0, strategy: 'none', ambiguous: false };

  const best = scored[0];
  const runnerUp = scored[1];
  const ambiguous = Boolean(
    runnerUp
    && best.employee && runnerUp.employee
    && String(best.employee._id) !== String(runnerUp.employee._id)
    && runnerUp.confidence >= 0.5
    && best.confidence - runnerUp.confidence < 0.1,
  );
  return { ...best, ambiguous };
};

export const resolveMatchStatus = (name, result, attachedEmployee) => {
  if (!name || !String(name).trim()) return 'unmatched';
  if (!attachedEmployee) return result.confidence >= 0.5 ? 'review' : 'unmatched';
  if (result.ambiguous) return 'review';
  if (result.confidence >= HIGH_CONFIDENCE && result.strategy !== 'last-only' && result.strategy !== 'first-only') return 'matched';
  return 'review';
};
