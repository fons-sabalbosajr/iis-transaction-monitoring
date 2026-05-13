/**
 * Maps full section/unit names (as stored by IIS in MongoDB) to the
 * acronym-based column headers used in data_viz_unit of summary.xlsx.
 *
 * This mirrors the VITE_SECTION_OR_UNIT_ACRONYMS frontend env variable so
 * that server-side processing uses the same canonical names.
 *
 * Note: "Legal Services Unit" maps to "LEGAL" (the Excel column name),
 * not "LSU" as listed in the frontend env var.
 */
export const SECTION_ACRONYM_MAP = {
  // Permitting sections
  'Air and Water Permitting Section': 'AWPS',
  'Air and Water Permitting': 'AWPS',
  'Chemical and Hazardous Waste Permitting Section': 'CHWPS',
  'Chemicals and Hazardous Waste Monitoring Section': 'CHWMS',
  // Assessment & monitoring
  'Environmental Impact Assessment Section': 'EIAS',
  'Environmental Impact Assessment': 'EIAS',
  'Ambient Monitoring and Technical Services Section': 'AMTSS',
  'Water and Air Quality Monitoring Section': 'WAQMS',
  'Air, Water and ECC Compliance Monitoring and Enforcement Section': 'AWECMES',
  // Solid waste
  'Ecological Solid Waste Management Unit': 'ESWM',
  'Ecological Solid Waste Management Section': 'ESWM',
  // Administrative / support units
  'Environmental Education and Information Unit': 'EEIU',
  'Property and General Services Unit': 'PGSU',
  'Planning and Information System Management Unit': 'PISMU',
  'Provincial Environmental Management Unit': 'PEMU',
  'Manila Bay Unit': 'MBCU',
  'Manila Bay Coordinating Unit': 'MBCU',
  'Legal Services Unit': 'LEGAL',
  'Legal Unit': 'LEGAL',
  'Accounting Unit': 'ACCOUNTING',
  'Budget Unit': 'BUDGET',
  'Records Unit': 'RECORDS',
  'Finance Section': 'FAD',
  'Gender and Development Section': 'GAD',
  'Gender and Development Sections': 'GAD',
  'Gender and Development': 'GAD',
  'Office of the Regional Director': 'ORD',
  'Environmental Laboratory Unit': 'LABORATORY',
  'Commission On Audit': 'COA',
};

/**
 * Normalizes a section name to its acronym/canonical form.
 * Returns the acronym if a mapping exists, otherwise returns the original
 * trimmed name unchanged.
 *
 * @param {string} name - Full section/unit name from MongoDB
 * @returns {string} Acronym or original name
 */
export const normalizeSection = (name) => {
  const trimmed = String(name || '').trim();
  return SECTION_ACRONYM_MAP[trimmed] || trimmed;
};
