import crypto from 'node:crypto';
import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';
import type postgres from 'postgres';
import type { Diet } from '../db/schema.ts';
import { normalizeAllergens } from './guardrails.ts';
import type { OrderRecord, UserProfile } from './types.ts';
import type { MemoryDomainStore } from './memory-store.ts';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const EVAL_USER_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export async function hashPassword(password: string): Promise<string> {
  return argon2Hash(password, {
    algorithm: 2, // Argon2id
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  try {
    return await argon2Verify(storedHash, password);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(prefix = 'tg'): string {
  return `${prefix}_${crypto.randomBytes(32).toString('base64url')}`;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export interface McpTokenSummary {
  id: string;
  label: string;
  tokenPrefix: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface SessionSummary {
  id: string;
  expiresAt: string;
  createdAt: string;
}

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  name: string;
  phone: string;
  addressText: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budgetPaise: number | null;
  isEval: boolean;
  createdAt?: Date;
}

export interface ProfilePatch {
  name?: string;
  phone?: string;
  addressText?: string;
  city?: string;
  lat?: number;
  lng?: number;
  diet?: Diet;
  allergens?: string[];
  budgetPaise?: number | null;
}

export interface AuthResolution {
  userId: string;
  tokenKind: 'session' | 'mcp' | 'eval';
  tokenId: string;
}

export interface AuthStore {
  createUser(input: CreateUserInput): Promise<UserProfile>;
  findUserWithPasswordByEmail(
    email: string,
  ): Promise<{ user: UserProfile; passwordHash: string } | null>;
  getUserById(userId: string): Promise<UserProfile | null>;
  updateProfile(userId: string, patch: ProfilePatch): Promise<UserProfile | null>;

  createSession(userId: string, tokenHash: string, expiresAt: Date): Promise<{ id: string }>;
  listActiveSessions(userId: string, now: Date): Promise<SessionSummary[]>;
  revokeSessionById(userId: string, sessionId: string, now: Date): Promise<boolean>;
  revokeSessionByTokenHash(tokenHash: string, now: Date): Promise<void>;

  createMcpToken(
    userId: string,
    label: string,
    tokenHash: string,
    tokenPrefix?: string,
  ): Promise<McpTokenSummary>;
  listMcpTokens(userId: string): Promise<McpTokenSummary[]>;
  revokeMcpToken(userId: string, tokenId: string, now: Date): Promise<boolean>;

  resolveToken(tokenHash: string, now: Date): Promise<AuthResolution | null>;
  listUserOrders(userId: string): Promise<OrderRecord[]>;
  purgeExpiredEvalUsers(cutoff: Date): Promise<number>;
}

export class EmailConflictError extends Error {
  constructor() {
    super('Email already registered');
    this.name = 'EmailConflictError';
  }
}

export class MemoryAuthStore implements AuthStore {
  private readonly domainStore: MemoryDomainStore;
  private readonly passwords = new Map<string, string>();
  private readonly emails = new Map<string, string>();
  private readonly evalUsers = new Map<string, Date>();
  private readonly sessions = new Map<
    string,
    { id: string; userId: string; tokenHash: string; expiresAt: Date; revokedAt: Date | null; createdAt: Date }
  >();
  private readonly tokens = new Map<
    string,
    {
      id: string;
      userId: string;
      label: string;
      tokenPrefix: string;
      tokenHash: string;
      revokedAt: Date | null;
      createdAt: Date;
    }
  >();

  constructor(domainStore: MemoryDomainStore) {
    this.domainStore = domainStore;
    const defaultHash = '$argon2id$v=19$m=19456,t=2,p=1$PppmFFs2zT7P6iKm2iRdKw$2I72+pqvbM3dHQ6NGXE2kyIp0MdycwNrY/9sJHr4BPE';
    const demoSeed: UserProfile[] = [
      {
        id: 'usr_demo_veg_blr',
        email: 'demoveg@twiggy.dev',
        name: 'Meera (Veg · No Peanut)',
        phone: '+919876543210',
        addressText: 'Indiranagar 100 Feet Rd, Bengaluru',
        city: 'Bengaluru',
        lat: 12.9716,
        lng: 77.5946,
        diet: 'veg',
        allergens: ['peanut'],
        budgetPaise: 50000,
      },
      {
        id: 'usr_demo_jain_bom',
        email: 'demojain@twiggy.dev',
        name: 'Aarav (Jain · No Dairy)',
        phone: '+919876543211',
        addressText: 'Marine Drive, Nariman Point, Mumbai',
        city: 'Mumbai',
        lat: 18.922,
        lng: 72.8258,
        diet: 'jain',
        allergens: ['dairy'],
        budgetPaise: 60000,
      },
      {
        id: 'usr_demo_nonveg_del',
        email: 'demononveg@twiggy.dev',
        name: 'Kabir (Non-veg · No Shellfish)',
        phone: '+919876543212',
        addressText: 'Connaught Place, New Delhi',
        city: 'Delhi',
        lat: 28.6304,
        lng: 77.2177,
        diet: 'nonveg',
        allergens: ['shellfish'],
        budgetPaise: 80000,
      },
    ];
    for (const u of demoSeed) {
      this.domainStore.users.set(u.id, u);
      this.passwords.set(u.id, defaultHash);
      this.emails.set(u.email, u.id);
    }
  }

  async createUser(input: CreateUserInput): Promise<UserProfile> {
    const emailKey = input.email.trim().toLowerCase();
    if (this.emails.has(emailKey)) throw new EmailConflictError();

    const id = `usr_${crypto.randomUUID()}`;
    const canonicalAllergens = normalizeAllergens(input.allergens) ?? [];
    const profile: UserProfile = {
      id,
      email: emailKey,
      name: input.name,
      phone: input.phone,
      addressText: input.addressText,
      city: input.city,
      lat: input.lat,
      lng: input.lng,
      diet: input.diet,
      allergens: canonicalAllergens,
      budgetPaise: input.budgetPaise,
    };
    this.domainStore.users.set(id, profile);
    this.passwords.set(id, input.passwordHash);
    this.emails.set(emailKey, id);
    if (input.isEval) this.evalUsers.set(id, input.createdAt ?? new Date());
    return { ...profile, allergens: [...profile.allergens] };
  }

  async findUserWithPasswordByEmail(email: string) {
    const userId = this.emails.get(email.trim().toLowerCase());
    if (!userId) return null;
    const user = this.domainStore.users.get(userId);
    const passwordHash = this.passwords.get(userId);
    if (!user || !passwordHash) return null;
    return { user: { ...user, allergens: [...user.allergens] }, passwordHash };
  }

  async getUserById(userId: string): Promise<UserProfile | null> {
    const u = this.domainStore.users.get(userId);
    return u ? { ...u, allergens: [...u.allergens] } : null;
  }

  async updateProfile(userId: string, patch: ProfilePatch): Promise<UserProfile | null> {
    const existing = this.domainStore.users.get(userId);
    if (!existing) return null;
    const updated: UserProfile = {
      ...existing,
      name: patch.name ?? existing.name,
      phone: patch.phone ?? existing.phone,
      addressText: patch.addressText ?? existing.addressText,
      city: patch.city ?? existing.city,
      lat: patch.lat ?? existing.lat,
      lng: patch.lng ?? existing.lng,
      diet: patch.diet ?? existing.diet,
      allergens: patch.allergens
        ? (normalizeAllergens(patch.allergens) ?? [...existing.allergens])
        : [...existing.allergens],
      budgetPaise: patch.budgetPaise !== undefined ? patch.budgetPaise : existing.budgetPaise,
    };
    this.domainStore.users.set(userId, updated);
    return { ...updated, allergens: [...updated.allergens] };
  }

  async createSession(userId: string, tokenHash: string, expiresAt: Date): Promise<{ id: string }> {
    const id = `ses_${crypto.randomUUID()}`;
    this.sessions.set(tokenHash, {
      id,
      userId,
      tokenHash,
      expiresAt,
      revokedAt: null,
      createdAt: new Date(),
    });
    return { id };
  }

  async listActiveSessions(userId: string, now: Date): Promise<SessionSummary[]> {
    return [...this.sessions.values()]
      .filter((s) => s.userId === userId && !s.revokedAt && s.expiresAt.getTime() > now.getTime())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((s) => ({
        id: s.id,
        expiresAt: s.expiresAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
      }));
  }

  async revokeSessionById(userId: string, sessionId: string, now: Date): Promise<boolean> {
    for (const s of this.sessions.values()) {
      if (s.id === sessionId && s.userId === userId && !s.revokedAt) {
        s.revokedAt = now;
        return true;
      }
    }
    return false;
  }

  async revokeSessionByTokenHash(tokenHash: string, now: Date): Promise<void> {
    const s = this.sessions.get(tokenHash);
    if (s) s.revokedAt = now;
  }

  async createMcpToken(
    userId: string,
    label: string,
    tokenHash: string,
    tokenPrefix = 'tg_mcp',
  ): Promise<McpTokenSummary> {
    const id = `tok_${crypto.randomUUID()}`;
    const createdAt = new Date();
    this.tokens.set(id, { id, userId, label, tokenPrefix, tokenHash, revokedAt: null, createdAt });
    return { id, label, tokenPrefix, revokedAt: null, createdAt: createdAt.toISOString() };
  }

  async listMcpTokens(userId: string): Promise<McpTokenSummary[]> {
    return [...this.tokens.values()]
      .filter((t) => t.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((t) => ({
        id: t.id,
        label: t.label,
        tokenPrefix: t.tokenPrefix || 'tg_mcp',
        revokedAt: t.revokedAt ? t.revokedAt.toISOString() : null,
        createdAt: t.createdAt.toISOString(),
      }));
  }

  async revokeMcpToken(userId: string, tokenId: string, now: Date): Promise<boolean> {
    const tok = this.tokens.get(tokenId);
    if (!tok || tok.userId !== userId) return false;
    tok.revokedAt = now;
    return true;
  }

  async resolveToken(tokenHash: string, now: Date): Promise<AuthResolution | null> {
    const session = this.sessions.get(tokenHash);
    if (session && !session.revokedAt && session.expiresAt.getTime() > now.getTime()) {
      if (this.domainStore.users.has(session.userId)) {
        return { userId: session.userId, tokenKind: 'session', tokenId: session.id };
      }
    }
    for (const tok of this.tokens.values()) {
      if (tok.tokenHash === tokenHash && !tok.revokedAt && this.domainStore.users.has(tok.userId)) {
        const isEval = this.evalUsers.has(tok.userId) || tok.tokenPrefix.startsWith('tg_eval');
        return { userId: tok.userId, tokenKind: isEval ? 'eval' : 'mcp', tokenId: tok.id };
      }
    }
    return null;
  }

  async listUserOrders(userId: string): Promise<OrderRecord[]> {
    return [...this.domainStore.orders.values()]
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime());
  }

  async purgeExpiredEvalUsers(cutoff: Date): Promise<number> {
    let deleted = 0;
    for (const [uid, createdAt] of this.evalUsers.entries()) {
      if (createdAt.getTime() < cutoff.getTime()) {
        const user = this.domainStore.users.get(uid);
        if (user) this.emails.delete(user.email);
        for (const [hash, sess] of this.sessions.entries()) {
          if (sess.userId === uid) this.sessions.delete(hash);
        }
        for (const [id, tok] of this.tokens.entries()) {
          if (tok.userId === uid) this.tokens.delete(id);
        }
        this.domainStore.users.delete(uid);
        this.passwords.delete(uid);
        this.evalUsers.delete(uid);
        deleted++;
      }
    }
    return deleted;
  }
}

function parseJsonArray<T>(val: unknown): T[] {
  if (Array.isArray(val)) return val as T[];
  if (typeof val === 'string') return JSON.parse(val) as T[];
  return [];
}

function mapUserRow(u: Record<string, unknown>): UserProfile {
  return {
    id: String(u.id),
    email: String(u.email),
    name: String(u.name),
    phone: String(u.phone),
    addressText: String(u.address_text),
    city: String(u.city),
    lat: Number(u.lat),
    lng: Number(u.lng),
    diet: String(u.diet) as Diet,
    allergens: parseJsonArray<string>(u.allergens),
    budgetPaise: u.budget_paise === null || u.budget_paise === undefined ? null : Number(u.budget_paise),
  };
}

export class PostgresAuthStore implements AuthStore {
  private readonly sql: postgres.Sql;

  constructor(sql: postgres.Sql) {
    this.sql = sql;
  }

  async createUser(input: CreateUserInput): Promise<UserProfile> {
    const id = `usr_${crypto.randomUUID()}`;
    const email = input.email.trim().toLowerCase();
    const allergens = normalizeAllergens(input.allergens) ?? [];
    try {
      const rows = await this.sql`
        INSERT INTO users (
          id, email, password_hash, name, phone, address_text, city, lat, lng,
          diet, allergens, budget_paise, is_eval, created_at
        ) VALUES (
          ${id}, ${email}, ${input.passwordHash}, ${input.name}, ${input.phone},
          ${input.addressText}, ${input.city}, ${input.lat}, ${input.lng},
          ${input.diet}, ${JSON.stringify(allergens)}::jsonb, ${input.budgetPaise}, ${input.isEval},
          ${input.createdAt ?? new Date()}
        )
        RETURNING *
      `;
      return mapUserRow(rows[0]);
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23505') {
        throw new EmailConflictError();
      }
      throw err;
    }
  }

  async findUserWithPasswordByEmail(email: string) {
    const rows = await this.sql`
      SELECT * FROM users WHERE email = ${email.trim().toLowerCase()} LIMIT 1
    `;
    if (rows.length === 0) return null;
    return {
      user: mapUserRow(rows[0]),
      passwordHash: String(rows[0].password_hash),
    };
  }

  async getUserById(userId: string): Promise<UserProfile | null> {
    const rows = await this.sql`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
    return rows.length ? mapUserRow(rows[0]) : null;
  }

  async updateProfile(userId: string, patch: ProfilePatch): Promise<UserProfile | null> {
    const existing = await this.getUserById(userId);
    if (!existing) return null;

    const nextName = patch.name ?? existing.name;
    const nextPhone = patch.phone ?? existing.phone;
    const nextAddress = patch.addressText ?? existing.addressText;
    const nextCity = patch.city ?? existing.city;
    const nextLat = patch.lat ?? existing.lat;
    const nextLng = patch.lng ?? existing.lng;
    const nextDiet = patch.diet ?? existing.diet;
    const nextAllergens = patch.allergens
      ? (normalizeAllergens(patch.allergens) ?? existing.allergens)
      : existing.allergens;
    const nextBudget = patch.budgetPaise !== undefined ? patch.budgetPaise : existing.budgetPaise;

    const rows = await this.sql`
      UPDATE users SET
        name = ${nextName},
        phone = ${nextPhone},
        address_text = ${nextAddress},
        city = ${nextCity},
        lat = ${nextLat},
        lng = ${nextLng},
        diet = ${nextDiet},
        allergens = ${JSON.stringify(nextAllergens)}::jsonb,
        budget_paise = ${nextBudget},
        updated_at = NOW()
      WHERE id = ${userId}
      RETURNING *
    `;
    return rows.length ? mapUserRow(rows[0]) : null;
  }

  async createSession(userId: string, tokenHash: string, expiresAt: Date): Promise<{ id: string }> {
    const id = `ses_${crypto.randomUUID()}`;
    await this.sql`
      INSERT INTO auth_sessions (id, user_id, token_hash, expires_at)
      VALUES (${id}, ${userId}, ${tokenHash}, ${expiresAt})
    `;
    return { id };
  }

  async listActiveSessions(userId: string, now: Date): Promise<SessionSummary[]> {
    const rows = await this.sql`
      SELECT id, expires_at, created_at
      FROM auth_sessions
      WHERE user_id = ${userId} AND revoked_at IS NULL AND expires_at > ${now}
      ORDER BY created_at DESC
    `;
    return rows.map((r) => ({
      id: String(r.id),
      expiresAt: new Date(String(r.expires_at)).toISOString(),
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async revokeSessionById(userId: string, sessionId: string, now: Date): Promise<boolean> {
    const rows = await this.sql`
      UPDATE auth_sessions
      SET revoked_at = ${now}
      WHERE id = ${sessionId} AND user_id = ${userId} AND revoked_at IS NULL
      RETURNING id
    `;
    return rows.length > 0;
  }

  async revokeSessionByTokenHash(tokenHash: string, now: Date): Promise<void> {
    await this.sql`
      UPDATE auth_sessions SET revoked_at = ${now}
      WHERE token_hash = ${tokenHash} AND revoked_at IS NULL
    `;
  }

  async createMcpToken(
    userId: string,
    label: string,
    tokenHash: string,
    tokenPrefix = 'tg_mcp',
  ): Promise<McpTokenSummary> {
    const id = `tok_${crypto.randomUUID()}`;
    const rows = await this.sql`
      INSERT INTO mcp_tokens (id, user_id, label, token_prefix, token_hash)
      VALUES (${id}, ${userId}, ${label}, ${tokenPrefix}, ${tokenHash})
      RETURNING id, label, token_prefix, revoked_at, created_at
    `;
    return {
      id: String(rows[0].id),
      label: String(rows[0].label),
      tokenPrefix: String(rows[0].token_prefix || 'tg_mcp'),
      revokedAt: rows[0].revoked_at ? new Date(String(rows[0].revoked_at)).toISOString() : null,
      createdAt: new Date(String(rows[0].created_at)).toISOString(),
    };
  }

  async listMcpTokens(userId: string): Promise<McpTokenSummary[]> {
    const rows = await this.sql`
      SELECT id, label, token_prefix, revoked_at, created_at
      FROM mcp_tokens
      WHERE user_id = ${userId}
      ORDER BY created_at DESC
    `;
    return rows.map((r) => ({
      id: String(r.id),
      label: String(r.label),
      tokenPrefix: String(r.token_prefix || 'tg_mcp'),
      revokedAt: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async revokeMcpToken(userId: string, tokenId: string, now: Date): Promise<boolean> {
    const rows = await this.sql`
      UPDATE mcp_tokens
      SET revoked_at = ${now}
      WHERE id = ${tokenId} AND user_id = ${userId} AND revoked_at IS NULL
      RETURNING id
    `;
    return rows.length > 0;
  }

  async resolveToken(tokenHash: string, now: Date): Promise<AuthResolution | null> {
    const ses = await this.sql`
      SELECT id, user_id FROM auth_sessions
      WHERE token_hash = ${tokenHash} AND revoked_at IS NULL AND expires_at > ${now}
      LIMIT 1
    `;
    if (ses.length > 0) {
      return { userId: String(ses[0].user_id), tokenKind: 'session', tokenId: String(ses[0].id) };
    }

    const tok = await this.sql`
      SELECT t.id, t.user_id, t.token_prefix, u.is_eval
      FROM mcp_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ${tokenHash} AND t.revoked_at IS NULL
      LIMIT 1
    `;
    if (tok.length > 0) {
      const isEval = Boolean(tok[0].is_eval) || String(tok[0].token_prefix ?? '').startsWith('tg_eval');
      return {
        userId: String(tok[0].user_id),
        tokenKind: isEval ? 'eval' : 'mcp',
        tokenId: String(tok[0].id),
      };
    }
    return null;
  }

  async listUserOrders(userId: string): Promise<OrderRecord[]> {
    const rows = await this.sql`
      SELECT * FROM orders WHERE user_id = ${userId} ORDER BY placed_at DESC
    `;
    return rows.map((o) => ({
      id: String(o.id),
      userId: String(o.user_id),
      restaurantId: String(o.restaurant_id),
      confirmationId: String(o.confirmation_id),
      linesSnapshot: parseJsonArray(o.lines_snapshot),
      totalPaise: Number(o.total_paise),
      prepMinutes: Number(o.prep_minutes),
      travelMinutes: Number(o.travel_minutes),
      etaMinutes: Number(o.eta_minutes),
      addressText: String(o.address_text),
      status: String(o.status) as OrderRecord['status'],
      placedAt: new Date(String(o.placed_at)),
      cancelledAt: o.cancelled_at ? new Date(String(o.cancelled_at)) : null,
    }));
  }

  async purgeExpiredEvalUsers(cutoff: Date): Promise<number> {
    const rows = await this.sql`
      DELETE FROM users
      WHERE is_eval = TRUE AND created_at < ${cutoff}
      RETURNING id
    `;
    return rows.length;
  }
}
