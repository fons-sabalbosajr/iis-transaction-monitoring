import mongoose from 'mongoose';
import IISPersonnel from '../models/IISPersonnel.js';
import SystemConfig from '../models/SystemConfig.js';
import { invalidateIisDataCache } from '../services/iisDataCacheService.js';

const HRPMS_CONFIG_KEY = 'hrpms_db';

/* ── in-memory HRPMS health state ───────────────────────────────── */
let hrpmsHealth = { ok: null, message: 'Not yet checked', testedAt: null };

/* ── helpers ─────────────────────────────────────────────────────── */
const getHrpmsConfig = async () => {
  const cfg = await SystemConfig.findOne({ key: HRPMS_CONFIG_KEY });
  return {
    uri:        cfg?.value?.uri        || process.env.MONGO_URI_HRPMS || '',
    collection: cfg?.value?.collection || 'employees',
    fieldMap:   cfg?.value?.fieldMap   || {}
  };
};

const normalizeKey = (value) => String(value).toLowerCase().replace(/[\s\-_.]/g, '');

const readPath = (obj, path) => {
  if (!path) return undefined;
  return path.split('.').reduce((acc, part) => {
    if (!acc || typeof acc !== 'object') return undefined;
    if (acc[part] !== undefined) return acc[part];
    const normalizedPart = normalizeKey(part);
    const matchedKey = Object.keys(acc).find((key) => normalizeKey(key) === normalizedPart);
    return matchedKey ? acc[matchedKey] : undefined;
  }, obj);
};

const normalizeRaw = (value) => {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value?.toString === 'function' && value?._bsontype === 'ObjectId') return value.toString();
  if (Array.isArray(value)) return value.map(normalizeRaw);
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, val]) => [key, normalizeRaw(val)]));
  }
  return value;
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const endedByDate = (value) => {
  if (!value) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date < new Date();
};

const readFirst = (source, keys) => {
  for (const key of keys) {
    const value = readPath(source, key);
    if (value !== undefined && value !== null && String(value).trim() !== '') return value;
  }
  return undefined;
};

/**
 * Resolve an employee's employment state from the HR-PMS record.
 *
 * The authoritative signal in this HR-PMS schema is the explicit `isResigned`
 * boolean, backed by `resignedAt` and `resignedReason` — and it was never read.
 * The old implementation looked for `status` / `empStatus` / `isActive`, none of
 * which exist in the export, so `rawStatus` was always empty and everyone fell
 * through to "Active". Six employees who had resigned (retirement, resignation,
 * non-renewal) stayed marked Active while holding 252 unresolved transactions
 * between them.
 *
 * Deliberately NOT used: `isSignatoryActive`. That governs document-signing
 * rights, not employment — treating it as a status would retire seven people who
 * still work here.
 *
 * @returns {{status: string, resignedAt: Date|null, resignedReason: string}}
 */
const employmentStateFromHrpms = (rawStatus, doc = {}, enrich = {}) => {
  const resignedAt = readFirst(doc, ['resignedAt', 'resignationDate', 'separationDate'])
    || readFirst(enrich, ['resignedAt', 'resignationDate', 'separationDate']);
  const resignedReason = String(
    readFirst(doc, ['resignedReason', 'resignationReason', 'separationReason']) || '',
  ).trim();

  const toDate = (value) => {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const resigned = (parsed) => ({ status: 'Resigned', resignedAt: parsed, resignedReason });

  // 1. The explicit flag wins — it is what HR maintains.
  if (doc.isResigned === true) return resigned(toDate(resignedAt));
  // 2. A recorded separation date is equally conclusive.
  if (resignedAt) return resigned(toDate(resignedAt));

  // 3. A contract whose effectivity has lapsed.
  const endDate = readFirst(doc, [
    'dateOfEffectivityEnd',
    'alternateDateOfEffectivityEnd',
    'effectivityEndDate',
    'employmentEndDate',
    'contractEndDate',
  ]) || readFirst(enrich, ['dateOfEffectivityEnd', 'contractEndDate', 'employmentEndDate', 'endDate']);
  if (endedByDate(endDate)) return { status: 'Resigned', resignedAt: toDate(endDate), resignedReason: resignedReason || 'End of contract' };

  // 4. Free-text fallbacks, for exports that carry no structured flag.
  const remarks = [doc.remarks, doc.remark, doc.notes, enrich.remarks, enrich.remark, enrich.notes].filter(Boolean).join(' ');
  if (/resign|separated|inactive|terminated|retired|end[\s_-]*contract|not[\s_-]*active|separation/i.test(String(remarks))) {
    return { status: 'Resigned', resignedAt: null, resignedReason: resignedReason || 'Per HR remarks' };
  }
  const value = String(rawStatus ?? '').trim();
  if (value && /resign|separated|inactive|terminated|retired|end[\s_-]*contract|not[\s_-]*active/i.test(value)) {
    return { status: 'Resigned', resignedAt: null, resignedReason: resignedReason || value };
  }
  if (/^false$/i.test(value)) return { status: 'Resigned', resignedAt: null, resignedReason: resignedReason || value };

  // `isResigned === false`, or absent entirely (current staff).
  return { status: 'Active', resignedAt: null, resignedReason: '' };
};

const mapHrpmsDoc = (doc, fieldMap, enrich = {}) => {
  const get = (field, ...fallbacks) => {
    const key = fieldMap[field];
    const mapped = key ? readPath(doc, key) : undefined;
    if (mapped !== undefined && mapped !== null) return String(mapped ?? '').trim();
    for (const fb of fallbacks) {
      const value = readPath(doc, fb);
      if (value !== undefined && value !== null) return String(value ?? '').trim();
    }
    return '';
  };

  const fullName =
    get('name', 'name', 'fullName', 'full_name', 'employeeName', 'employee_name', 'personal.fullName') ||
    [
      get('', 'firstName', 'first_name', 'personal.firstName'),
      get('', 'middleName', 'middle_name', 'personal.middleName'),
      get('', 'lastName', 'last_name', 'personal.lastName')
    ]
      .filter(Boolean)
      .join(' ');

  const rawType = get('employeeType', 'employeeType', 'employee_type', 'employmentType', 'employment_type', 'empType', 'emp_type', 'type', 'appointmentType') || enrich.salaryType || enrich.payrollType;
  const rawStatus = get('status', 'status', 'empStatus', 'emp_status', 'employeeStatus', 'employee_status', 'employmentStatus', 'employment_status', 'separationStatus', 'active', 'isActive');

  const employeeType = /cos|contract/i.test(rawType) ? 'COS' : 'Regular';
  const { status, resignedAt, resignedReason } = employmentStateFromHrpms(rawStatus, doc, enrich);
  const normalizedRaw = normalizeRaw(doc);

  return {
    hrpmsId:      String(doc._id || get('id', 'employeeId', 'employee_id', 'empId', 'emp_id', 'idNo', 'id_no', 'id') || ''),
    name:         fullName,
    employeeType,
    division:     get('division', 'division', 'divisionName', 'dept', 'department', 'departmentName', 'office.division', 'assignment.division') || 'Unassigned',
    section:      get('section',  'section',  'sectionName', 'sectionOrUnit', 'section_or_unit', 'unit', 'unitName', 'office.section', 'assignment.section') || 'Unassigned',
    status,
    // Kept so the UI can say WHY and WHEN, rather than only that someone left.
    resignedAt,
    resignedReason,
    // Present in the current HR export, so never a stale/withdrawn record.
    hrpmsPresent: true,
    hrpmsData:    normalizedRaw,
    hrpmsSyncedAt: new Date()
  };
};

const buildHrpmsLookup = (personnel) => {
  const or = [];
  if (personnel.hrpmsId) {
    if (mongoose.isValidObjectId(personnel.hrpmsId)) or.push({ _id: new mongoose.Types.ObjectId(personnel.hrpmsId) });
    or.push({ employeeId: personnel.hrpmsId }, { employee_id: personnel.hrpmsId }, { empId: personnel.hrpmsId }, { emp_id: personnel.hrpmsId }, { idNo: personnel.hrpmsId }, { id_no: personnel.hrpmsId });
  }
  if (personnel.embId) or.push({ embId: personnel.embId }, { emb_id: personnel.embId }, { idNo: personnel.embId }, { id_no: personnel.embId });
  if (personnel.name) {
    const exactName = { $regex: `^${escapeRegex(personnel.name)}$`, $options: 'i' };
    or.push({ name: exactName }, { fullName: exactName }, { full_name: exactName }, { employeeName: exactName }, { employee_name: exactName });
  }
  return or.length ? { $or: or } : null;
};

/* ── CRUD ─────────────────────────────────────────────────────────── */
export const getPersonnel = async (req, res, next) => {
  try {
    const docs = await IISPersonnel.find().sort({ embId: 1, name: 1 });
    res.json({ data: docs });
  } catch (err) { next(err); }
};

export const createPersonnel = async (req, res, next) => {
  try {
    const { name, employeeType, division, section, status, hrpmsId, hrpmsData } = req.body;
    const doc = await IISPersonnel.create({ name, employeeType, division, section, status, hrpmsId, hrpmsData });
    invalidateIisDataCache();
    res.status(201).json({ data: doc });
  } catch (err) { next(err); }
};

export const updatePersonnel = async (req, res, next) => {
  try {
    const { name, employeeType, division, section, status, hrpmsId, hrpmsData } = req.body;
    const doc = await IISPersonnel.findByIdAndUpdate(
      req.params.id,
      { name, employeeType, division, section, status, hrpmsId, hrpmsData },
      { new: true, runValidators: true }
    );
    if (!doc) return res.status(404).json({ message: 'Personnel record not found' });
    invalidateIisDataCache();
    res.json({ data: doc });
  } catch (err) { next(err); }
};

export const deletePersonnel = async (req, res, next) => {
  try {
    await IISPersonnel.findByIdAndDelete(req.params.id);
    invalidateIisDataCache();
    res.json({ message: 'Deleted' });
  } catch (err) { next(err); }
};

/* ── Bulk import from parsed Excel rows ───────────────────────────── */
export const importPersonnel = async (req, res, next) => {
  try {
    const { rows } = req.body;
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ message: 'No rows provided' });
    }

    const validRows = rows.filter((r) => r.name?.trim());
    const docs = [];
    for (const row of validRows) {
      const doc = new IISPersonnel(row);
      await doc.save(); // triggers pre-save embId generation
      docs.push(doc);
    }

  invalidateIisDataCache();
    res.json({ inserted: docs.length, data: docs });
  } catch (err) { next(err); }
};

/* ── DB Config ────────────────────────────────────────────────────── */
export const getDbConfig = async (req, res, next) => {
  try {
    const cfg = await getHrpmsConfig();
    // Mask the URI password for client display
    const maskedUri = cfg.uri
      ? cfg.uri.replace(/(:\/\/)([^:]+):([^@]+)@/, '$1$2:●●●●●●●@')
      : '';
    res.json({ ...cfg, maskedUri });
  } catch (err) { next(err); }
};

export const saveDbConfig = async (req, res, next) => {
  try {
    const { uri, collection, fieldMap } = req.body;
    const current = await SystemConfig.findOne({ key: HRPMS_CONFIG_KEY });
    await SystemConfig.findOneAndUpdate(
      { key: HRPMS_CONFIG_KEY },
      { value: { uri: uri || current?.value?.uri || '', collection: collection || 'employees', fieldMap: fieldMap || {} } },
      { upsert: true, new: true }
    );
    res.json({ message: 'Configuration saved' });
  } catch (err) { next(err); }
};

/* ── Test connection + list collections ───────────────────────────── */
export const testConnection = async (req, res, next) => {
  let conn;
  try {
    const { uri } = req.body;
    if (!uri) return res.status(400).json({ message: 'URI required' });

    conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 6000 }).asPromise();
    const cols = await conn.db.listCollections().toArray();
    await conn.close();

    res.json({ ok: true, collections: cols.map((c) => c.name).sort() });
  } catch (err) {
    if (conn) await conn.close().catch(() => {});
    res.status(400).json({ ok: false, message: err.message });
  }
};

/* ── Startup HRPMS check ─────────────────────────────────────────── */
export const testHrpmsOnStartup = async () => {
  let conn;
  try {
    const cfg = await getHrpmsConfig();
    if (!cfg.uri) {
      hrpmsHealth = { ok: false, message: 'MONGO_URI_HRPMS is not configured', testedAt: new Date().toISOString() };
      return;
    }
    conn = await mongoose.createConnection(cfg.uri, { serverSelectionTimeoutMS: 6000 }).asPromise();
    await conn.db.command({ ping: 1 });
    const dbName = conn.name;
    await conn.close();
    hrpmsHealth = { ok: true, message: `Connected to ${dbName}`, testedAt: new Date().toISOString() };
  } catch (err) {
    if (conn) await conn.close().catch(() => {});
    hrpmsHealth = { ok: false, message: err.message, testedAt: new Date().toISOString() };
  }
};

/* ── HRPMS status (returns cached state) ─────────────────────────── */
export const getHrpmsStatus = (req, res) => res.json(hrpmsHealth);

/* ── Test env HRPMS URI server-side (no URI from client needed) ──── */
export const testEnvHrpms = async (req, res, next) => {
  let conn;
  try {
    const cfg = await getHrpmsConfig();
    if (!cfg.uri) return res.status(400).json({ ok: false, message: 'MONGO_URI_HRPMS is not configured' });
    conn = await mongoose.createConnection(cfg.uri, { serverSelectionTimeoutMS: 6000 }).asPromise();
    const cols = await conn.db.listCollections().toArray();
    const dbName = conn.name;
    await conn.close();
    hrpmsHealth = { ok: true, message: `Connected to ${dbName}`, testedAt: new Date().toISOString() };
    res.json({ ok: true, collections: cols.map((c) => c.name).sort(), dbName });
  } catch (err) {
    if (conn) await conn.close().catch(() => {});
    hrpmsHealth = { ok: false, message: err.message, testedAt: new Date().toISOString() };
    res.status(400).json({ ok: false, message: err.message });
  }
};

/* ── Get live HRPMS details for one personnel record ─────────────── */
export const getHrpmsEmployeeDetails = async (req, res, next) => {
  let conn;
  try {
    const personnel = await IISPersonnel.findById(req.params.id);
    if (!personnel) return res.status(404).json({ message: 'Personnel record not found' });

    const cfg = await getHrpmsConfig();
    if (!cfg.uri) return res.json({ personnel, hrpms: personnel.hrpmsData || {}, source: 'cached' });

    conn = await mongoose.createConnection(cfg.uri, { serverSelectionTimeoutMS: 6000 }).asPromise();
    const filter = buildHrpmsLookup(personnel);
    const liveDoc = filter ? await conn.db.collection(cfg.collection).findOne(filter) : null;
    const salary = liveDoc && cfg.collection === 'employees'
      ? await conn.db.collection('employeesalaries').findOne({ employeeId: liveDoc._id }).catch(() => null)
      : null;
    await conn.close();
    conn = null;

    if (!liveDoc) return res.json({ personnel, hrpms: personnel.hrpmsData || {}, source: 'cached' });

    const mapped = mapHrpmsDoc(liveDoc, cfg.fieldMap, salary || {});
    res.json({ personnel: { ...personnel.toObject(), ...mapped }, hrpms: mapped.hrpmsData, source: 'live' });
  } catch (err) {
    if (conn) await conn.close().catch(() => {});
    next(err);
  }
};

/* ── Sync employees from HRPMS DB ─────────────────────────────────── */
export const syncFromHRPMS = async (req, res, next) => {
  let conn;
  try {
    const cfg = await getHrpmsConfig();
    if (!cfg.uri) return res.status(400).json({ message: 'HRPMS URI not configured. Please set it in DB Configuration.' });

    conn = await mongoose.createConnection(cfg.uri, { serverSelectionTimeoutMS: 8000 }).asPromise();
    const rawDocs = await conn.db.collection(cfg.collection).find({}).limit(2000).toArray();
    const salaryMap = new Map();
    if (cfg.collection === 'employees') {
      const salaries = await conn.db.collection('employeesalaries').find({}).limit(5000).toArray().catch(() => []);
      for (const salary of salaries) {
        if (salary.employeeId) salaryMap.set(String(salary.employeeId), salary);
      }
    }
    await conn.close();
    conn = null;

    const rows = rawDocs.map((d) => mapHrpmsDoc(d, cfg.fieldMap, salaryMap.get(String(d._id)) || {})).filter((r) => r.name);

    // The whole roster is loaded ONCE and matched in memory. This used to run a
    // findOne plus a findByIdAndUpdate per employee, sequentially — roughly 600
    // round-trips to Atlas for 291 records, and up to 4,000 at the 2,000-row cap.
    // It is now two reads and one bulk write regardless of roster size.
    const existing = await IISPersonnel.find({}).select('_id name hrpmsId status').lean();
    const byHrpmsId = new Map();
    const byName = new Map();
    existing.forEach((doc) => {
      if (doc.hrpmsId) byHrpmsId.set(String(doc.hrpmsId), doc);
      byName.set(normalizeKey(doc.name), doc);
    });

    const seen = new Set();
    const operations = [];
    let synced = 0;
    let updated = 0;

    rows.forEach((row) => {
      const match = (row.hrpmsId && byHrpmsId.get(String(row.hrpmsId))) || byName.get(normalizeKey(row.name));
      if (match) {
        seen.add(String(match._id));
        updated += 1;
        operations.push({ updateOne: { filter: { _id: match._id }, update: { $set: row } } });
      } else {
        synced += 1;
        // Insert through the model so the embId pre-save hook still runs; these
        // are rare (only genuinely new staff) so the extra round-trip is cheap.
        operations.push({ insert: row });
      }
    });

    // Anyone in our roster that this export did NOT contain. The sync previously
    // ignored them entirely, so a withdrawn HR record left the person marked
    // Active indefinitely. They are marked Deactivated rather than deleted —
    // their historical transactions still reference them.
    const missing = existing.filter((doc) => !seen.has(String(doc._id)) && doc.status !== 'Deactivated');
    if (missing.length) {
      operations.push({
        updateMany: {
          filter: { _id: { $in: missing.map((doc) => doc._id) } },
          update: { $set: { status: 'Deactivated', hrpmsPresent: false, hrpmsMissingSince: new Date() } },
        },
      });
    }

    const bulk = operations.filter((op) => !op.insert);
    if (bulk.length) await IISPersonnel.bulkWrite(bulk, { ordered: false });
    for (const op of operations.filter((candidate) => candidate.insert)) {
      await new IISPersonnel(op.insert).save();
    }

    invalidateIisDataCache();
    res.json({
      synced,
      updated,
      deactivated: missing.length,
      resigned: rows.filter((row) => row.status === 'Resigned').length,
      total: rows.length,
    });
  } catch (err) {
    if (conn) await conn.close().catch(() => {});
    next(err);
  }
};
