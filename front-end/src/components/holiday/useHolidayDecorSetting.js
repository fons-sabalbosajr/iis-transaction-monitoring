import { useEffect, useState } from 'react';
import { api } from '../../services/api.js';

// The system-wide on/off switch, read from the public GET /auth/holiday-decor
// so the sign-in page can use it before anyone logs in. Fetched once per page
// load and shared. Starts "off" so a switched-off season never flashes.
let settingPromise = null;

export function refreshHolidayDecorSetting(enabled) {
  settingPromise = Promise.resolve(enabled);
}

export function useHolidayDecorSetting() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!settingPromise) {
      settingPromise = api
        .get('/auth/holiday-decor')
        .then(({ data }) => data?.enabled !== false)
        .catch(() => true);
    }
    settingPromise.then((value) => {
      if (alive) setEnabled(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  return enabled;
}
