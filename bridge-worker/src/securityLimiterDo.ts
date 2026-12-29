import { DurableObject } from 'cloudflare:workers';
import type { WorkerEnv } from './types';

export interface RateCheckResult {
  allowed: boolean;
  retryAfterSec: number;
}

export interface FailureRecordResult {
  failures: number;
  lockedForSec: number;
}

export interface LockoutTier {
  attempts: number;
  lockMs: number;
}

/**
 * Globally consistent SQLite-backed Durable Object for rate limiting and brute-force lockouts.
 * Keys are hashed via FNV-1a into a fixed 32-shard pool (`shard-0` .. `shard-31`) so limits are
 * shared across every Cloudflare isolate without creating unbounded Durable Object instances.
 */
export class SecurityLimiterDO extends DurableObject<WorkerEnv> {
  private static readonly PRUNE_INTERVAL_MS = 5 * 60_000;
  private lastPruneAtMs = 0;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS rate_buckets (
          key TEXT PRIMARY KEY,
          count INTEGER NOT NULL,
          reset_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS failure_buckets (
          key TEXT PRIMARY KEY,
          failures INTEGER NOT NULL,
          locked_until_ms INTEGER NOT NULL,
          last_failure_at_ms INTEGER NOT NULL
        );
      `);
    });
  }

  async checkRate(
    key: string,
    maxHits: number,
    windowMs: number,
    nowMs = Date.now(),
  ): Promise<RateCheckResult> {
    this.maybePrune(nowMs);
    const rows = this.ctx.storage.sql
      .exec<{ count: number; reset_at_ms: number }>(
        'SELECT count, reset_at_ms FROM rate_buckets WHERE key = ?',
        key,
      )
      .toArray();
    const existing = rows[0];
    if (!existing || existing.reset_at_ms <= nowMs) {
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO rate_buckets (key, count, reset_at_ms) VALUES (?, ?, ?)',
        key,
        1,
        nowMs + windowMs,
      );
      return { allowed: true, retryAfterSec: 0 };
    }
    if (existing.count >= maxHits) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.reset_at_ms - nowMs) / 1000)),
      };
    }
    this.ctx.storage.sql.exec(
      'UPDATE rate_buckets SET count = ? WHERE key = ?',
      existing.count + 1,
      key,
    );
    return { allowed: true, retryAfterSec: 0 };
  }

  async getLockoutRemainingSec(key: string, nowMs = Date.now()): Promise<number> {
    const rows = this.ctx.storage.sql
      .exec<{ locked_until_ms: number }>(
        'SELECT locked_until_ms FROM failure_buckets WHERE key = ?',
        key,
      )
      .toArray();
    const entry = rows[0];
    if (!entry || entry.locked_until_ms <= nowMs) return 0;
    return Math.max(1, Math.ceil((entry.locked_until_ms - nowMs) / 1000));
  }

  async recordFailure(
    key: string,
    thresholds: LockoutTier[],
    nowMs = Date.now(),
  ): Promise<FailureRecordResult> {
    this.maybePrune(nowMs);
    const rows = this.ctx.storage.sql
      .exec<{ failures: number; locked_until_ms: number; last_failure_at_ms: number }>(
        'SELECT failures, locked_until_ms, last_failure_at_ms FROM failure_buckets WHERE key = ?',
        key,
      )
      .toArray();
    const prev = rows[0];
    const baseFailures =
      prev && nowMs - prev.last_failure_at_ms < 60 * 60_000 ? prev.failures : 0;
    const nextFailures = baseFailures + 1;

    let lockMs = 0;
    for (const tier of thresholds) {
      if (nextFailures >= tier.attempts) {
        lockMs = Math.max(lockMs, tier.lockMs);
      }
    }

    const lockedUntilMs = lockMs > 0 ? nowMs + lockMs : (prev?.locked_until_ms ?? 0);
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO failure_buckets (key, failures, locked_until_ms, last_failure_at_ms) VALUES (?, ?, ?, ?)',
      key,
      nextFailures,
      lockedUntilMs,
      nowMs,
    );
    return {
      failures: nextFailures,
      lockedForSec: lockMs > 0 ? Math.ceil(lockMs / 1000) : 0,
    };
  }

  async clearFailures(key: string): Promise<void> {
    this.ctx.storage.sql.exec('DELETE FROM failure_buckets WHERE key = ?', key);
  }

  private maybePrune(nowMs: number): void {
    if (
      this.lastPruneAtMs > 0 &&
      nowMs - this.lastPruneAtMs < SecurityLimiterDO.PRUNE_INTERVAL_MS
    ) {
      return;
    }
    this.lastPruneAtMs = nowMs;
    this.ctx.storage.sql.exec('DELETE FROM rate_buckets WHERE reset_at_ms <= ?', nowMs);
    this.ctx.storage.sql.exec(
      'DELETE FROM failure_buckets WHERE locked_until_ms <= ? AND (? - last_failure_at_ms) > ?',
      nowMs,
      nowMs,
      60 * 60_000,
    );
  }
}
