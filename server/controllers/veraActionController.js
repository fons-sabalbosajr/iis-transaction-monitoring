// The one thing VERA can change: linking an unmatched IIS receiver name to an
// HR-PMS employee.
//
// The safety model here is the whole point, so it is worth stating plainly:
//
//   • VERA never calls this. It is reached only by a person clicking Apply on a
//     proposal card. The model's output is not an instruction to anything.
//   • The caller must pass the same permission gate as the manual endpoint
//     (PATCH /api/iis-transactions/receiver-match), enforced in the route.
//   • The request names the receiver strings and the target employee explicitly.
//     Nothing is inferred here, so a mis-parse in the chat layer cannot become a
//     database write.
//   • Every application is re-verified against the roster, logged at `warn` with
//     the actor, and reported back with an exact count of rows changed.
//
// The effect is identical to doing it by hand in IIS Accounts — VERA only saves
// the operator the work of finding the name and the candidate.

import IISPersonnel from '../models/IISPersonnel.js';
import IISTransaction from '../models/IISTransaction.js';
import { logActivity } from '../models/Log.js';
import { invalidateIisDataCache } from '../services/iisDataCacheService.js';

const cleanText = (value = '') => String(value || '').replace(/\s+/g, ' ').trim();

const compactEmployee = (employee) => ({
  _id: String(employee._id),
  embId: employee.embId || '',
  name: employee.name || '',
  employeeType: employee.employeeType || '',
  division: employee.division || '',
  section: employee.section || '',
  status: employee.status || '',
});

// POST /api/vera/actions/receiver-match
// Body: { receiverNames: string[], employeeId: string, sourceVerdict?: string }
export const applyReceiverMatch = async (req, res, next) => {
  try {
    const receiverNames = [...new Set(
      (Array.isArray(req.body?.receiverNames) ? req.body.receiverNames : [req.body?.receiverName])
        .map(cleanText)
        .filter(Boolean),
    )];
    const employeeId = cleanText(req.body?.employeeId);

    if (receiverNames.length === 0 || !employeeId) {
      return res.status(400).json({ message: 'A receiver name and an employee are both required.' });
    }
    // A single click should not be able to rewrite the whole collection, however
    // the proposal that produced it was built.
    if (receiverNames.length > 25) {
      return res.status(400).json({ message: 'Too many receiver names in one request.' });
    }

    const employee = await IISPersonnel.findById(employeeId).lean();
    if (!employee) {
      return res.status(404).json({ message: 'That employee is no longer on the personnel roster.' });
    }

    const receiverEmployee = compactEmployee(employee);
    const result = await IISTransaction.updateMany(
      { receiverName: { $in: receiverNames } },
      { $set: { receiverEmployee, receiverMatchStatus: 'matched', receiverMatchConfidence: 1 } },
    );

    const modified = result.modifiedCount || 0;
    invalidateIisDataCache();

    logActivity({
      level: 'warn',
      action: 'vera.action.receiver_match',
      actor: req.user?.email || 'system',
      details: `Applied a VERA-proposed receiver link: ${receiverNames.join(' | ')} → ${receiverEmployee.name}. ${modified} transaction(s) updated.`,
      ip: req.ip,
      meta: {
        receiverNames,
        employeeId,
        employeeName: receiverEmployee.name,
        embId: receiverEmployee.embId,
        matched: modified,
        matchedTotal: result.matchedCount || 0,
        // What VERA thought of the match, kept alongside what the human decided —
        // so a later review can see whether people were confirming weak proposals.
        proposedVerdict: cleanText(req.body?.sourceVerdict).slice(0, 40),
        appliedVia: 'vera',
      },
    });

    return res.json({
      applied: modified,
      matchedTotal: result.matchedCount || 0,
      receiverNames,
      employee: receiverEmployee,
      message: modified > 0
        ? `Linked ${modified} transaction${modified === 1 ? '' : 's'} to ${receiverEmployee.name}.`
        : 'No transactions carried that receiver name — nothing was changed.',
    });
  } catch (error) {
    return next(error);
  }
};
