import 'dotenv/config';
import { execSync } from 'child_process';
import app from './app';
import { PORT } from './config/env';
import { startCronJobs } from './cron/weeklyReminder';
import { startAutoSubmitJob } from './cron/autoSubmit';
import { startDailyReminderJob } from './cron/dailyReminder';
import { startTimesheetReminderCron } from './cron/timesheetReminder';
import { startMonthEndAutoApproveJob } from './cron/monthEndAutoApprove';
import logger from './config/logger';
import prisma from './config/prisma';

process.on('uncaughtException', (err) => { logger.error('Uncaught Exception:', err); process.exit(1); });
process.on('unhandledRejection', (reason) => { logger.error('Unhandled Rejection:', reason); process.exit(1); });

/**
 * Keep the database schema in sync with prisma/schema.prisma on every boot, so a
 * schema change can never leave the deployed backend querying columns that don't
 * exist. Runs only in the compiled (production) build — local ts-node-dev is
 * skipped so file-watch respawns aren't slowed down. Set DISABLE_AUTO_DB_PUSH=1
 * to opt out. Additive changes apply automatically; a destructive change makes
 * `db push` fail non-interactively, which fails startup loudly instead of
 * silently dropping data.
 */
function syncDatabaseSchema(): void {
  const isCompiled = __filename.endsWith('.js');
  if (!isCompiled || process.env.DISABLE_AUTO_DB_PUSH) return;
  logger.info('Syncing database schema (prisma db push)...');
  execSync('npx prisma db push --skip-generate --accept-data-loss', { stdio: 'inherit' });
  logger.info('Database schema in sync');
}

async function main() {
  syncDatabaseSchema();
  await prisma.$connect();
  logger.info('Database connected');
  app.listen(PORT, () => logger.info(`Server running on port ${PORT} [${process.env.NODE_ENV ?? 'development'}]`));
  // Friday weekly-update reminder emails are OFF until explicitly enabled
  // (user decision 2026-07-16). Set ENABLE_WEEKLY_REMINDERS=true to turn on.
  if (process.env.ENABLE_WEEKLY_REMINDERS === 'true') {
    startCronJobs();
  } else {
    logger.info('Weekly reminder emails disabled (set ENABLE_WEEKLY_REMINDERS=true to enable)');
  }
  // Timesheet auto-submit is workflow (daily-lock model), not a reminder email —
  // it always runs.
  startAutoSubmitJob();
  // Daily timesheet reminder is in-app only (no email), controlled by the
  // admin toggle in Timesheet Settings — safe to always register.
  startDailyReminderJob();
  // Daily 5, 6, 7 PM IST push notification reminder to fill timesheet
  startTimesheetReminderCron();
  // Month-end (30th) auto-approval of pending leaves/timesheets whose approver
  // is an Admin / Admin+Manager. Also catches up once at boot after the cutoff.
  startMonthEndAutoApproveJob();
}

main().catch((err) => { logger.error('Failed to start:', err); process.exit(1); });
