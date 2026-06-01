import mongoose from 'mongoose';
import IISPersonnel from '../models/IISPersonnel.js';
import SystemConfig from '../models/SystemConfig.js';
import { getCachedPersonnelRows, invalidateIisDataCache } from '../services/iisDataCacheService.js';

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

const statusFromRaw = (rawStatus, doc = {}, enrich = {}) => {
  const value = String(rawStatus ?? '').trim();
  const endDate = readFirst(doc, [
    'dateOfEffectivityEnd',
    'alternateDateOfEffectivityEnd',
    'effectivityEndDate',
    'employmentEndDate',
    'contractEndDate',
    'separationDate',
    'resignedAt',
    'resignationDate'
  ]) || readFirst(enrich, ['dateOfEffectivityEnd', 'contractEndDate', 'employmentEndDate', 'endDate']);
  const remarks = [doc.remarks, doc.remark, doc.notes, enrich.remarks, enrich.remark, enrich.notes].filter(Boolean).join(' ');
  if (endedByDate(endDate)) return 'Resigned';
  if (/resign|separated|inactive|terminated|retired|end[\s_-]*contract|not[\s_-]*active|separation/i.test(String(remarks))) return 'Resigned';
  if (!value) return 'Active';
  if (/resign|separated|inactive|terminated|retired|end[\s_-]*contract|not[\s_-]*active/i.test(value)) return 'Resigned';
  if (/^false$/i.test(value)) return 'Resigned';
  return 'Active';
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
  const status       = statusFromRaw(rawStatus, doc, enrich);
  const normalizedRaw = normalizeRaw(doc);

  return {
    hrpmsId:      String(doc._id || get('id', 'employeeId', 'employee_id', 'empId', 'emp_id', 'idNo', 'id_no', 'id') || ''),
    name:         fullName,
    employeeType,
    division:     get('division', 'division', 'divisionName', 'dept', 'department', 'departmentName', 'office.division', 'assignment.division') || 'Unassigned',
    section:      get('section',  'section',  'sectionName', 'sectionOrUnit', 'section_or_unit', 'unit', 'unitName', 'office.section', 'assignment.section') || 'Unassigned',
    status,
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
    const docs = await getCachedPersonnelRows();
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

    const rows = rawDocs
      .map((d) => mapHrpmsDoc(d, cfg.fieldMap, salaryMap.get(String(d._id)) || {}))
      .filter((r) => r.name);
    const uniqueRows = [
      ...new Map(rows.map((row) => [row.hrpmsId || normalizeKey(row.name), row])).values()
    ];

    const hrpmsIds = uniqueRows.map((row) => row.hrpmsId).filter(Boolean);
    const names = uniqueRows.map((row) => row.name).filter(Boolean);
    const existingRows = await IISPersonnel.find({
      $or: [
        hrpmsIds.length ? { hrpmsId: { $in: hrpmsIds } } : null,
        names.length ? { name: { $in: names } } : null,
      ].filter(Boolean),
    }).lean();
    const byHrpmsId = new Map(existingRows.filter((row) => row.hrpmsId).map((row) => [row.hrpmsId, row]));
    const byName = new Map(existingRows.map((row) => [normalizeKey(row.name), row]));
    const lastEmb = await IISPersonnel
      .findOne({ embId: { $regex: /^EMBR3-IIS-\d+$/ } }, { embId: 1 })
      .sort({ embId: -1 })
      .lean();
    let nextEmbNumber = lastEmb?.embId ? parseInt(lastEmb.embId.split('-').pop(), 10) || 0 : 0;

    let synced = 0;
    let updated = 0;
    const operations = uniqueRows.map((row) => {
      const existing = (row.hrpmsId && byHrpmsId.get(row.hrpmsId)) || byName.get(normalizeKey(row.name));
      if (existing) {
        updated += 1;
        return {
          updateOne: {
            filter: { _id: existing._id },
            update: { $set: row },
            runValidators: true,
          },
        };
      }
      synced += 1;
      nextEmbNumber += 1;
      return {
        insertOne: {
          document: {
            ...row,
            embId: `EMBR3-IIS-${String(nextEmbNumber).padStart(4, '0')}`,
          },
        },
      };
    });

    if (operations.length) {
      await IISPersonnel.bulkWrite(operations, { ordered: false });
    }

    invalidateIisDataCache();
    res.json({ synced, updated, total: uniqueRows.length });
  } catch (err) {
    if (conn) await conn.close().catch(() => {});
    next(err);
  }
};
