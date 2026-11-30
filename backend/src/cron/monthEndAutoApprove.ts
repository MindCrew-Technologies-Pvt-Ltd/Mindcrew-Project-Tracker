import cron from 'node-cron';
import logger from '../config/logger';
import { autoApproveIfCutoffReached } from '../services/monthEndAutoApprove';

/**
 * Month-end auto-approval of admin-approver leave requests and timesheets.
 * Runs at 23:55 org time on days 28–31; the service itself only acts once the
 * month's cutoff day (30th, or last day of February) has been reached.
 * Also runs once at boot so a deploy/restart after the cutoff (or a missed
 * 23:55 run) still catches up for the current month. Safe to repeat: only
 * still-pending items are touched.
 */
export function startMonthEndAutoApproveJob(): void {
  cron.schedule('55 23 28-31 * *', () => {
    autoApproveIfCutoffReached().catch((err) => logger.error('[AutoApprove] Month-end run failed:', err));
  }, { timezone: 'Asia/Kolkata' });
  logger.info('[AutoApprove] Month-end auto-approval scheduled (23:55 Asia/Kolkata on the 30th / last day of Feb)');

  autoApproveIfCutoffReached().catch((err) => logger.error('[AutoApprove] Boot catch-up failed:', err));
}
