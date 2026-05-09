export const ACCESS_FEATURES = [
  { key: 'page_dashboard',        label: 'Dashboard',                 group: 'Pages' },
  { key: 'page_table_manager',    label: 'IIS Monitoring',            group: 'Pages' },
  { key: 'page_iis_accounts',     label: 'IIS Accounts',              group: 'Pages' },
  { key: 'page_iis_transactions', label: 'IIS Transactions',          group: 'Pages' },
  { key: 'page_settings',         label: 'Settings',                  group: 'Pages' },
  { key: 'page_developer',        label: 'Developer Manager',         group: 'Pages' },
  { key: 'iis_personnel_view',    label: 'Personnel - View',          group: 'IIS Accounts' },
  { key: 'iis_personnel_details', label: 'Personnel - HRPMS Details', group: 'IIS Accounts' },
  { key: 'iis_personnel_sync',    label: 'Personnel - Sync HRPMS',    group: 'IIS Accounts' },
  { key: 'iis_transactions_upload', label: 'Transactions - Upload',    group: 'IIS Transactions' },
  { key: 'iis_transactions_details', label: 'Transactions - Threads',  group: 'IIS Transactions' }
];

export const ACCESS_LEVELS = [
  { value: 'hidden', label: 'Hidden' },
  { value: 'view',   label: 'View only' },
  { value: 'edit',   label: 'Can edit' },
  { value: 'delete', label: 'Can delete' }
];

const ACCESS_RANK = { hidden: 0, view: 1, edit: 2, delete: 3 };
const allAccess = (value) => Object.fromEntries(ACCESS_FEATURES.map((feature) => [feature.key, value]));

export const normalizeAccessLevel = (value) => {
  if (value === true) return 'delete';
  if (value === false || value === undefined || value === null) return 'hidden';
  if (typeof value === 'string' && ACCESS_RANK[value] !== undefined) return value;
  if (typeof value === 'object') {
    if (value.delete) return 'delete';
    if (value.edit) return 'edit';
    if (value.view) return 'view';
  }
  return 'hidden';
};

export const DEFAULT_ACCESS_BY_ROLE = {
  admin:     allAccess('delete'),
  developer: allAccess('delete'),
  operator:  { ...allAccess('edit'), page_developer: 'hidden', iis_personnel_sync: 'edit' },
  viewer:    { ...allAccess('hidden'), page_dashboard: 'view', page_iis_accounts: 'view', page_iis_transactions: 'view', iis_personnel_view: 'view', iis_personnel_details: 'view', iis_transactions_details: 'view' },
  guest:     { ...allAccess('hidden'), page_dashboard: 'view', page_table_manager: 'view' }
};

export const getEffectiveAccessPolicy = (user) => ({
  ...(DEFAULT_ACCESS_BY_ROLE[user?.role] || DEFAULT_ACCESS_BY_ROLE.operator),
  ...(user?.accessPolicy || {})
});

export const getAccessLevel = (user, featureKey) => normalizeAccessLevel(getEffectiveAccessPolicy(user)[featureKey]);

export const hasAccess = (user, featureKey, minimum = 'view') =>
  ACCESS_RANK[getAccessLevel(user, featureKey)] >= ACCESS_RANK[minimum];

export const canEdit = (user, featureKey) => hasAccess(user, featureKey, 'edit');
export const canDelete = (user, featureKey) => hasAccess(user, featureKey, 'delete');