import type postgres from 'postgres';
import { EVAL_USER_TTL_MS } from '../domain/auth.ts';

export interface CleanupStats {
  evalUsersDeleted: number;
  sessionsDeleted: number;
  confirmationsDeleted: number;
  groupOrdersClosed: number;
}

export async function purgeExpiredState(
  sql: postgres.Sql,
  now: Date = new Date(),
): Promise<CleanupStats> {
  const evalCutoff = new Date(now.getTime() - EVAL_USER_TTL_MS);
  const revokedSessionCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const expiredConfCutoff = new Date(now.getTime() - 60 * 60 * 1000);

  const deletedEval = await sql`
    DELETE FROM users
    WHERE is_eval = TRUE AND created_at < ${evalCutoff}
    RETURNING id
  `;

  const deletedSessions = await sql`
    DELETE FROM auth_sessions
    WHERE expires_at < ${now}
       OR (revoked_at IS NOT NULL AND revoked_at < ${revokedSessionCutoff})
    RETURNING id
  `;

  const deletedConfirmations = await sql`
    DELETE FROM confirmations
    WHERE used_at IS NULL AND expires_at < ${expiredConfCutoff}
    RETURNING id
  `;

  const closedGroups = await sql`
    UPDATE group_orders
    SET status = 'CLOSED'
    WHERE status = 'OPEN' AND expires_at <= ${now}
    RETURNING id
  `;

  return {
    evalUsersDeleted: deletedEval.length,
    sessionsDeleted: deletedSessions.length,
    confirmationsDeleted: deletedConfirmations.length,
    groupOrdersClosed: closedGroups.length,
  };
}
