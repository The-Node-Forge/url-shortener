import { RedisStore, URLShortener } from '../src';
import { FakeRedisClient } from './mocks/fakeRedisClient';

describe('RedisStore (fake redis client)', () => {
  let client: FakeRedisClient;
  let store: RedisStore;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    client = new FakeRedisClient();
    store = new RedisStore(client);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('stores and reads back an entry', async () => {
    await store.set('abc', { url: 'https://example.com' });
    expect(await store.get('abc')).toEqual({ url: 'https://example.com' });
    expect(await store.has('abc')).toBe(true);
    expect(await store.get('missing')).toBeNull();
    expect(await store.has('missing')).toBe(false);
  });

  it('refuses to overwrite an existing alias unless override is set', async () => {
    await store.set('abc', { url: 'https://one.com' });
    await expect(store.set('abc', { url: 'https://two.com' })).rejects.toThrow(
      /already exists/,
    );
    expect((await store.get('abc'))?.url).toBe('https://one.com');

    await store.set('abc', { url: 'https://two.com' }, true);
    expect((await store.get('abc'))?.url).toBe('https://two.com');
  });

  it('uses an atomic SET NX when not overriding', async () => {
    await store.set('abc', { url: 'https://one.com' });
    expect(client.setCalls[0].options?.NX).toBe(true);
    await store.set('abc', { url: 'https://two.com' }, true);
    expect(client.setCalls[1].options?.NX).toBeUndefined();
  });

  it('sets a TTL in seconds from expiresAt', async () => {
    await store.set('abc', {
      url: 'https://example.com',
      expiresAt: Date.now() + 90_000,
    });
    expect(client.setCalls[0].options?.EX).toBe(90);
  });

  it('does not store an entry that is already expired', async () => {
    await store.set('old', {
      url: 'https://example.com',
      expiresAt: Date.now() - 5,
    });
    expect(await store.has('old')).toBe(false);
  });

  it('list() returns all entries and delete() removes one', async () => {
    await store.set('a', { url: 'https://a.com' });
    await store.set('b', { url: 'https://b.com' });
    expect(Object.keys(await store.list()).sort()).toEqual(['a', 'b']);
    await store.delete('a');
    expect(Object.keys(await store.list())).toEqual(['b']);
  });

  it('clearExpired() removes entries whose expiresAt has passed', async () => {
    // Written straight to the client with no Redis TTL, so only clearExpired can remove it.
    await client.set(
      'stale',
      JSON.stringify({ url: 'https://x.com', expiresAt: Date.now() - 1000 }),
    );
    await client.set(
      'fresh',
      JSON.stringify({ url: 'https://y.com', expiresAt: Date.now() + 60_000 }),
    );
    await store.clearExpired();
    expect(await store.has('stale')).toBe(false);
    expect(await store.has('fresh')).toBe(true);
  });

  it('get() returns null instead of throwing when Redis fails', async () => {
    client.get = async () => {
      throw new Error('connection lost');
    };
    expect(await store.get('abc')).toBeNull();
  });

  it('works end to end through URLShortener, including expiry', async () => {
    const shortener = new URLShortener('https://sho.rt', store);
    const short = await shortener.shorten('https://example.com/long', {
      alias: 'launch',
      expiresIn: '1h',
    });
    expect(short).toBe('https://sho.rt/launch');
    expect(await shortener.resolve('launch')).toBe('https://example.com/long');

    jest.advanceTimersByTime(60 * 60 * 1000 + 1000);
    expect(await shortener.resolve('launch')).toBeNull();
  });
});
