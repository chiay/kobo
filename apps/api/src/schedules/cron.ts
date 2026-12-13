import { BadRequestException } from '@nestjs/common';
import { CronExpressionParser } from 'cron-parser';

/**
 * Cron evaluation via `cron-parser` rather than a hand-rolled helper:
 * correct IANA timezone/DST handling is exactly the part a 5-field
 * parser gets wrong. Verified against cron-parser 5.10.7: a
 * spring-forward gap time shifts by the gap (`30 2 * * *`
 * America/New_York fires 03:30 EDT, not 03:00), and fall-back
 * ambiguity resolves to the first occurrence.
 * Expressions are 5-field only (enforced by the shared Zod schema, so
 * `@daily` aliases and seconds fields never reach here); names, ranges,
 * steps, and Sunday=7 are supported by the library.
 */
export function assertValidTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new BadRequestException({
      code: 'INVALID_TIMEZONE',
      message: `Unknown IANA timezone "${timezone}"`,
      timezone,
    });
  }
}

/**
 * First firing strictly after `from`. Computing from `now` (rather
 * than from the missed `nextRunAt`) is what collapses missed runs
 * into a single catch-up firing instead of a burst.
 */
export function computeNextCronDate(cronExpression: string, from: Date, timezone: string): Date {
  assertValidTimezone(timezone);
  try {
    return CronExpressionParser.parse(cronExpression, {
      currentDate: from,
      tz: timezone,
    })
      .next()
      .toDate();
  } catch (err) {
    throw new BadRequestException({
      code: 'INVALID_CRON_EXPRESSION',
      message: `Invalid cron expression "${cronExpression}": ${
        err instanceof Error ? err.message : String(err)
      }`,
      cronExpression,
    });
  }
}

/** Validate expression + timezone together (400 on either). */
export function assertValidCronSchedule(cronExpression: string, timezone: string): void {
  computeNextCronDate(cronExpression, new Date(), timezone);
}
