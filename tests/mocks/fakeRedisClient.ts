import { type RedisLikeClient } from '../../src';

/**
 * Minimal in-memory imitation of a node-redis client, including the EX (ttl in
 * seconds) and NX (only-if-missing) options of SET. Time comes from Date.now()
 * so tests can control it with jest fake timers.
 */
export class FakeRedisClient implements RedisLikeClient {
  private data = new Map<string, { value: string; expiresAt?: number }>();
  public setCalls: Array<{ key: string; options?: { EX?: number; NX?: true } }> = [];

  private live(key: string) {
    const rec = this.data.get(key);
    if (rec?.expiresAt && Date.now() >= rec.expiresAt) {
      this.data.delete(key);
      return undefined;
    }
    return rec;
  }

  async get(key: string) {
    return this.live(key)?.value ?? null;
  }

  async set(key: string, value: string, options?: { EX?: number; NX?: true }) {
    this.setCalls.push({ key, options });
    if (options?.NX && this.live(key)) return null;
    this.data.set(key, {
      value,
      expiresAt: options?.EX ? Date.now() + options.EX * 1000 : undefined,
    });
    return 'OK';
  }

  async del(key: string) {
    return this.data.delete(key) ? 1 : 0;
  }

  async exists(key: string) {
    return this.live(key) ? 1 : 0;
  }

  async keys() {
    return [...this.data.keys()].filter((k) => this.live(k));
  }
}
