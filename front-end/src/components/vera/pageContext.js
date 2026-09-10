// Capture what the user currently has on screen, so VERA can answer questions
// about the table in front of them instead of reciting a help article.
//
// Everything read here is already rendered in the user's own browser, so the
// snapshot grants no access they do not already have. It is still capped hard
// before it leaves: the server re-validates and re-truncates it as untrusted
// input, and these limits keep the request small enough to be cheap.

const MAX_TABLES = 3;
const MAX_ROWS = 40;
const MAX_COLS = 12;
const MAX_CELL = 60;
const MAX_STATS = 14;

const text = (node) =>
  String(node?.textContent || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CELL);

const isVisible = (element) => {
  if (!element) return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};

/** The Ant Design modal on top, if one is open. */
const openModal = () => {
  const wraps = [...document.querySelectorAll('.ant-modal-wrap')].filter(
    (wrap) => isVisible(wrap) && getComputedStyle(wrap).display !== 'none',
  );
  return wraps.at(-1) || null;
};

const readTable = (tableRoot) => {
  const columns = [...tableRoot.querySelectorAll('thead tr:last-child th')]
    .slice(0, MAX_COLS)
    .map((cell) => text(cell))
    .filter(Boolean);

  const bodyRows = [...tableRoot.querySelectorAll('tbody tr')].filter(
    // Skip Ant's measure row, the "no data" placeholder, and expanded detail rows.
    (row) => !row.classList.contains('ant-table-measure-row')
      && !row.classList.contains('ant-table-placeholder')
      && !row.classList.contains('ant-table-expanded-row'),
  );

  const rows = bodyRows
    .slice(0, MAX_ROWS)
    .map((row) => [...row.querySelectorAll('td')].slice(0, MAX_COLS).map((cell) => text(cell)))
    .filter((cells) => cells.some(Boolean));

  if (!columns.length && !rows.length) return null;

  return {
    columns,
    rows,
    visibleRowCount: rows.length,
    truncated: bodyRows.length > rows.length ? bodyRows.length : 0,
    empty: rows.length === 0,
  };
};

/** A caption for a table: its card title, section heading, or nothing. */
const labelFor = (tableRoot) => {
  const card = tableRoot.closest('.ant-card');
  const cardTitle = card?.querySelector('.ant-card-head-title');
  if (cardTitle) return text(cardTitle);
  const tab = tableRoot.closest('.ant-tabs-tabpane');
  if (tab?.getAttribute('aria-labelledby')) {
    const tabButton = document.getElementById(tab.getAttribute('aria-labelledby'));
    if (tabButton) return text(tabButton);
  }
  return '';
};

/**
 * Build the snapshot for the current view.
 * @param {string} pageLabel  human name of the route, e.g. "IIS Glitches".
 * @returns {object|null} null when there is nothing worth sending.
 */
export const capturePageContext = (pageLabel = '') => {
  if (typeof document === 'undefined') return null;

  const modal = openModal();
  // A dialog is what the user is actually looking at, so it wins over the page
  // behind it — answering from the page underneath an open modal was the most
  // confusing failure mode here.
  const scope = modal || document.querySelector('.page-content') || document.body;

  const tables = [...scope.querySelectorAll('.ant-table')]
    .filter(isVisible)
    .slice(0, MAX_TABLES)
    .map((tableRoot) => {
      const parsed = readTable(tableRoot);
      return parsed ? { label: labelFor(tableRoot), ...parsed } : null;
    })
    .filter(Boolean);

  const stats = [...scope.querySelectorAll('.ant-statistic')]
    .filter(isVisible)
    .slice(0, MAX_STATS)
    .map((stat) => ({
      label: text(stat.querySelector('.ant-statistic-title')),
      value: text(stat.querySelector('.ant-statistic-content')),
    }))
    .filter((stat) => stat.label && stat.value);

  // Whatever narrowing the user has applied — VERA must describe the filtered
  // view, not the whole dataset, or its totals will not match what is on screen.
  const filters = [
    ...[...scope.querySelectorAll('input.ant-input, .ant-input-affix-wrapper input')]
      .filter((input) => isVisible(input) && input.value?.trim())
      .map((input) => `${input.getAttribute('placeholder') || 'Search'}: ${input.value.trim()}`),
    ...[...scope.querySelectorAll('.ant-select-selection-item')]
      .filter(isVisible)
      .map((item) => text(item)),
  ]
    .filter(Boolean)
    .slice(0, 10);

  if (!tables.length && !stats.length) return null;

  return {
    label: pageLabel,
    inModal: Boolean(modal),
    modalTitle: modal ? text(modal.querySelector('.ant-modal-title')) : '',
    source: 'dom',
    tables,
    stats,
    filters,
    truncatedForSize: tables.some((table) => table.truncated > table.rows.length),
  };
};
