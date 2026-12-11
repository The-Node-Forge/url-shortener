// stores/redisStore.ts

import { type StoreAdapter, type StoreEntry } from '../types/types';

/**
 * The small slice of a node-redis client that RedisStore needs. Typing it
 * structurally (instead of importing `redis` types) means RedisStore works with
 * any node-redis version, and `redis` stays an optional install.
 */
export interface RedisLikeClient {
  get(key: string): Promise<unknown>;
  set(
    key: string,
    value: string,
    options?: { EX?: number; NX?: true },
  ): Promise<unknown>;
  del(key: string): Promise<unknown>;
  exists(key: string): Promise<unknown>;
  keys(pattern: string): Promise<unknown>;
}

const TTL_DIVIDER = 1000;

/**
 * RedisStore implements the StoreAdapter interface using Redis for persistence.
 *
 * Note: install the optional 'redis' package and pass in a connected client.
 */
export class RedisStore implements StoreAdapter {
  constructor(private readonly client: RedisLikeClient) {}

  async get(alias: string): Promise<StoreEntry | null> {
    try {
      const data = await this.client.get(alias);
      return typeof data === 'string' && data ? JSON.parse(data) : null;
    } catch (error) {
      console.error(`Error getting alias ${alias} from Redis:`, error);
      return null;
    }
  }

  async set(
    alias: string,
    entry: StoreEntry,
    override: boolean = false,
  ): Promise<void> {
    try {
      const options: { EX?: number; NX?: true } = {};

      if (entry.expiresAt) {
        const ttl = Math.ceil((entry.expiresAt - Date.now()) / TTL_DIVIDER);
        // Already expired: storing it would make it live forever.
        if (ttl <= 0) {
          await this.client.del(alias);
          return;
        }
        options.EX = ttl;
      }

      // NX makes "only set if missing" atomic, so two requests can't claim the
      // same alias between a has() check and the write.
      if (!override) options.NX = true;

      const result = await this.client.set(alias, JSON.stringify(entry), options);
      if (!override && result === null) {
        throw new Error(
          `Alias "${alias}" already exists. Use override option to replace it.`,
        );
      }
    } catch (error) {
      console.error(`Error setting alias ${alias} in Redis:`, error);
      throw error;
    }
  }

  async delete(alias: string): Promise<void> {
    try {
      await this.client.del(alias);
    } catch (error) {
      console.error(`Error deleting alias ${alias} from Redis:`, error);
    }
  }

  async has(alias: string): Promise<boolean> {
    try {
      return (await this.client.exists(alias)) === 1;
    } catch (error) {
      console.error(`Error checking alias ${alias} in Redis:`, error);
      return false;
    }
  }

  private async allKeys(): Promise<string[]> {
    const keys = await this.client.keys('*');
    return Array.isArray(keys) ? keys.map(String) : [];
  }

  async list(): Promise<Record<string, StoreEntry>> {
    const entries: Record<string, StoreEntry> = {};
    try {
      for (const key of await this.allKeys()) {
        try {
          const val = await this.client.get(key);
          if (typeof val === 'string' && val) entries[key] = JSON.parse(val);
        } catch (innerError) {
          console.error(`Error parsing key ${key} in Redis:`, innerError);
        }
      }
    } catch (error) {
      console.error('Error listing keys from Redis:', error);
    }
    return entries;
  }

  async clearExpired(): Promise<void> {
    try {
      const now = Date.now();
      for (const key of await this.allKeys()) {
        try {
          const val = await this.client.get(key);
          if (typeof val === 'string' && val) {
            const entry: StoreEntry = JSON.parse(val);
            if (entry.expiresAt && now > entry.expiresAt) {
              await this.client.del(key);
            }
          }
        } catch (innerError) {
          console.error(
            `Error processing key ${key} during clearExpired in Redis:`,
            innerError,
          );
        }
      }
    } catch (error) {
      console.error('Error clearing expired keys in Redis:', error);
    }
  }
}
