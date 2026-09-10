// Debounce a rapidly-changing value (a search box, in practice).
//
// Most search inputs in this app filtered or re-fetched on every keystroke.
// Client-side that re-ran a full pass over thousands of rows per character;
// server-side it fired one request per character, and every one of those is a
// collection scan — typing "Ordoñez" meant seven scans of ~44,000 documents to
// answer a question the user had not finished asking.
//
// 250ms matches the value TableManagerPage already used, so the app feels
// consistent.

import { useEffect, useState } from 'react';

export const useDebouncedValue = (value, delay = 250) => {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    // Clearing is instant: waiting to show "all rows again" reads as lag.
    if (value === '' || value === null || value === undefined) {
      setDebounced(value);
      return undefined;
    }
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
};

export default useDebouncedValue;
