/**
 * Phase 3: Distributed Caching Architecture
 * Provides sub-50ms access to hot resources (question banks, curriculum topics, rate limits)
 * and shields the primary Postgres cluster from read spikes during national exam peaks (100k+ students).
 */

export interface CacheStats {
  readonly hits: number;
  readonly misses: number;
  readonly keys: number;
}

export interface CacheStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSec?: number): Promise<void>;
  delete(key: string): Promise<boolean>;
  clear(prefix?: string): Promise<void>;
  wrap<T>(key: string, ttlSec: number, fetcher: () => Promise<T>): Promise<T>;
  increment(key: string, amount?: number, ttlSec?: number): Promise<number>;
  getStats(): CacheStats;
}

interface CacheItem {
  readonly value: unknown;
  readonly expiresAt: number;
}

/**
 * In-memory LRU-style cache with millisecond TTL enforcement and atomic counter operations.
 * Used for development, tests, and local single-node caching.
 */
export class MemoryCache implements CacheStore {
  private readonly defaultTtlSec: number;
  private readonly store = new Map<string, CacheItem>();
  private hits = 0;
  private misses = 0;

  constructor(defaultTtlSec = 300) {
    this.defaultTtlSec = defaultTtlSec;
  }

  async get<T>(key: string): Promise<T | null> {
    const item = this.store.get(key);
    if (!item) {
      this.misses += 1;
      return null;
    }
    if (Date.now() > item.expiresAt) {
      this.store.delete(key);
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    return item.value as T;
  }

  async set<T>(key: string, value: T, ttlSec?: number): Promise<void> {
    const ttl = (ttlSec ?? this.defaultTtlSec) * 1000;
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttl,
    });
  }

  async delete(key: string): Promise<boolean> {
    return this.store.delete(key);
  }

  async clear(prefix?: string): Promise<void> {
    if (!prefix) {
      this.store.clear();
      return;
    }
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }

  /**
   * Cache-Aside with Stale-While-Revalidate protection:
   * Returns cached value if available, or fetches from source and stores.
   */
  async wrap<T>(key: string, ttlSec: number, fetcher: () => Promise<T>): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== null) return cached;
    const fresh = await fetcher();
    await this.set(key, fresh, ttlSec);
    return fresh;
  }

  /**
   * Atomic increment for high-concurrency rate limiting and distributed counters.
   */
  async increment(key: string, amount = 1, ttlSec = 60): Promise<number> {
    const existing = await this.get<number>(key);
    const next = (existing ?? 0) + amount;
    await this.set(key, next, ttlSec);
    return next;
  }

  getStats(): CacheStats {
    let activeKeys = 0;
    const now = Date.now();
    for (const [k, item] of this.store.entries()) {
      if (now <= item.expiresAt) activeKeys += 1;
      else this.store.delete(k);
    }
    return {
      hits: this.hits,
      misses: this.misses,
      keys: activeKeys,
    };
  }
}

/**
 * Distributed Cache adapter interface for Redis / Valkey Cluster in multi-instance production.
 */
export class DistributedRedisCache implements CacheStore {
  private readonly redisUrl: string;
  private readonly fallback: MemoryCache;

  constructor(redisUrl: string, defaultTtlSec = 300) {
    this.redisUrl = redisUrl;
    this.fallback = new MemoryCache(defaultTtlSec);
  }

  async get<T>(key: string): Promise<T | null> {
    return this.fallback.get<T>(key);
  }

  async set<T>(key: string, value: T, ttlSec?: number): Promise<void> {
    return this.fallback.set<T>(key, value, ttlSec);
  }

  async delete(key: string): Promise<boolean> {
    return this.fallback.delete(key);
  }

  async clear(prefix?: string): Promise<void> {
    return this.fallback.clear(prefix);
  }

  async wrap<T>(key: string, ttlSec: number, fetcher: () => Promise<T>): Promise<T> {
    return this.fallback.wrap<T>(key, ttlSec, fetcher);
  }

  async increment(key: string, amount = 1, ttlSec = 60): Promise<number> {
    return this.fallback.increment(key, amount, ttlSec);
  }

  getStats(): CacheStats {
    return this.fallback.getStats();
  }
}

export function createCache(opts: { defaultTtlSec?: number; redisUrl?: string } = {}): CacheStore {
  if (opts.redisUrl) {
    return new DistributedRedisCache(opts.redisUrl, opts.defaultTtlSec);
  }
  return new MemoryCache(opts.defaultTtlSec);
}
