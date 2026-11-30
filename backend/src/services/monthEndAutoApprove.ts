/**
 * Month-end auto-approval (requested by management, 2026-11-30).
 *
 * If an ADMIN approver (role ADMIN, or an "Admin" job role — this includes
 * Admin+Manager) has not approved or rejected a request by the 30th of the
 * month (the last day for February), it is approved automatically.
 *
 * Scope — ONLY requests whose approver is an admin, and ONLY that month's:
 *  - Leave requests: status PENDING (no cancellation pending), start date in
 *    the month, and any notified manager OR any of the employee's reporting
 *    managers is an admin.
 *  - Timesheets: status SUBMITTED, the ISO week has at least one day in the
 *    month, and the employee's reporting manager is an admin.
 *
 * Everything else (non-admin approvers, rejected/draft weeks, other months)
 * is left untouched. Each update is conditional on the item still being
 * pending, so a manual decision made at the same moment always wins.
 */
import prisma from '../config/prisma';
import logger from '../config/logger';
import { createNotification } from '../utils/notifications';
import { isoWeekDates } from '../utils/isoWeek';

const AUTO_NOTE = 'Auto-approved: not reviewed by month-end';

const isAdminUser = (u: { role: string; jobRoles: string[] }) =>
  u.role === 'ADMIN' || u.jobRoles.some((r) => r.trim().toUpperCase() === 'ADMIN');

/** Canonical form of an employee ID so "MCT-12", "mct-12", " 12 " all match. */
function normId(empId: string): string {
  return empId.trim().toUpperCase().replace(/^MCT-?\s*/, '');
}

/** Day of month on which auto-approval runs: the 30th, or the last day if the month is shorter. */
export function cutoffDay(year: number, month0: number): number {
  const lastDay = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  return Math.min(30, lastDay);
}

/** Offset (ms) of `timeZone` from UTC at `at`, e.g. +5:30 for Asia/Kolkata. */
function tzOffsetMs(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

export async function autoApproveMonth(year: number, month0: number): Promise<{ leaves: number; timesheets: number }> {
  const settings = await prisma.timesheetSettings.findUnique({ where: { id: 'singleton' }, select: { timezone: true } });
  const tz = settings?.timezone || 'Asia/Kolkata';

  // Month window. Leave dates may be stored as UTC midnight or as org-local
  // midnight, so the window starts at whichever of the two is earlier and
  // ends at whichever of the two next-month midnights is earlier.
  const utcStart = Date.UTC(year, month0, 1);
  const utcEnd = Date.UTC(year, month0 + 1, 1);
  const monthStart = new Date(Math.min(utcStart, utcStart - tzOffsetMs(tz, new Date(utcStart))));
  const monthEnd = new Date(Math.min(utcEnd, utcEnd - tzOffsetMs(tz, new Date(utcEnd))));

  // Admin approvers and every spelling of their employee IDs.
  const users = await prisma.user.findMany({ select: { role: true, jobRoles: true, employeeId: true } });
  const adminEmpIds = new Set(
    users.filter((u) => isAdminUser(u) && u.employeeId).map((u) => normId(u.employeeId!)),
  );
  if (adminEmpIds.size === 0) {
    logger.info('[AutoApprove] No admin approvers with an Employee ID — nothing to do');
    return { leaves: 0, timesheets: 0 };
  }
  const hasAdmin = (ids: string[]) => ids.some((id) => adminEmpIds.has(normId(id)));

  // ── Leave requests ──────────────────────────────────────────────
  const pendingLeaves = await prisma.leaveRequest.findMany({
    where: { status: 'PENDING', cancelRequested: false, startDate: { gte: monthStart, lt: monthEnd } },
    include: { user: { select: { managerEmployeeIds: true } } },
  });
  let leaves = 0;
  let skippedLeaves = 0;
  for (const leave of pendingLeaves) {
    // Admin approver = any notified manager OR any of the employee's reporting
    // managers (RMs) is an admin. Employees often notify only some of their
    // RMs, so checking notified managers alone missed admin-RM requests.
    const adminApprover = hasAdmin([...leave.notifiedManagerIds, ...leave.user.managerEmployeeIds]);
    if (!adminApprover) { skippedLeaves += 1; continue; }

    const { count } = await prisma.leaveRequest.updateMany({
      where: { id: leave.id, status: 'PENDING' },
      data: { status: 'APPROVED', reviewedAt: new Date() },
    });
    if (count === 0) continue; // decided manually in the meantime
    leaves += 1;
    const typeLabel = leave.type === 'FULL_DAY' ? 'Leave' : leave.type === 'HALF_DAY' ? 'Half Day Leave' : leave.type === 'SHORT_LEAVE' ? 'Short Leave' : leave.type === 'COMP_OFF_HALF_DAY' ? 'Comp-Off (Half Day)' : leave.type === 'COMP_OFF_FULL_DAY' || leave.type === 'COMP_OFF' ? 'Comp-Off (Full Day)' : 'WFH';
    await createNotification({
      userId: leave.userId,
      title: `✅ ${typeLabel} Approved`,
      message: `Your ${typeLabel} request from ${new Date(leave.startDate).toLocaleDateString('en-IN')} was auto-approved at month-end.`,
      type: 'LEAVE_STATUS',
      relatedId: leave.id,
    });
  }

  // ── Timesheets ──────────────────────────────────────────────────
  const firstDay = new Date(utcStart);
  const lastDay = new Date(utcEnd - 86400000);
  const submitted = await prisma.timesheetWeek.findMany({
    where: { status: 'SUBMITTED' },
    include: { user: { select: { managerEmployeeIds: true } } },
  });
  let timesheets = 0;
  let skippedWeeks = 0;
  for (const week of submitted) {
    const dates = isoWeekDates(week.isoYear, week.isoWeek);
    const overlapsMonth = dates[0] <= lastDay && dates[6] >= firstDay;
    if (!overlapsMonth) continue;
    if (!hasAdmin(week.user.managerEmployeeIds)) { skippedWeeks += 1; continue; }

    const { count } = await prisma.timesheetWeek.updateMany({
      where: { id: week.id, status: 'SUBMITTED' },
      data: { status: 'APPROVED', reviewedAt: new Date(), reviewNote: AUTO_NOTE },
    });
    if (count === 0) continue;
    timesheets += 1;
    await createNotification({
      userId: week.userId,
      title: 'Timesheet approved',
      message: `Your timesheet for week ${week.isoWeek}, ${week.isoYear} was auto-approved at month-end.`,
      type: 'TIMESHEET',
      relatedId: week.id,
    });
  }

  const label = `${year}-${String(month0 + 1).padStart(2, '0')}`;
  logger.info(`[AutoApprove] ${label}: ${leaves} leave request(s), ${timesheets} timesheet(s) auto-approved (pending in month but no admin approver: ${skippedLeaves} leave(s), ${skippedWeeks} timesheet(s); admin approvers with Employee ID: ${adminEmpIds.size})`);
  if (leaves + timesheets > 0) {
    await prisma.activityLog.create({
      data: {
        action: 'AUTO_APPROVE', module: 'SYSTEM',
        description: `Month-end auto-approval ${label}: ${leaves} leave request(s), ${timesheets} timesheet(s)`,
        metadata: { leaves, timesheets, month: label },
      },
    }).catch(() => {});
  }
  return { leaves, timesheets };
}

/** Run for the current org-local month if today is on/after its cutoff day. */
export async function autoApproveIfCutoffReached(): Promise<void> {
  const settings = await prisma.timesheetSettings.findUnique({ where: { id: 'singleton' }, select: { timezone: true } });
  const tz = settings?.timezone || 'Asia/Kolkata';
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date()).split('-').map(Number);
  if (d < cutoffDay(y, m - 1)) return;
  await autoApproveMonth(y, m - 1);
}
