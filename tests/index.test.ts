import { URLShortener } from '../src';
import { MockRedisStore } from './mocks/redisStore';
import { parseExpiresIn } from '../src/utils/parseExpiresIn';

const MOCK_TTL = 100;
const ADVANCE_TIMER = 200;

describe('URLShortener (MockRedisStore)', () => {
  let mockStore: MockRedisStore;
  let shortener: URLShortener;

  beforeEach(() => {
    // Use modern fake timers (casting to never to appease TS)
    jest.useFakeTimers();
    // Record the starting time (this is controlled by fake timers)
    mockStore = new MockRedisStore();
    shortener = new URLShortener('https://sho.rt', mockStore);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('works with MockRedisStore backend', async () => {
    const alias = 'mock-test';
    const url = 'https://example.com';
    const shortUrl = await shortener.shorten(url, { alias });
    expect(shortUrl).toBe(`https://sho.rt/${alias}`);

    const resolved = await shortener.resolve(alias);
    expect(resolved).toBe(url);
  });

  it('expires and removes entries in MockRedisStore', async () => {
    await shortener.shorten('https://expired.com', {
      alias: 'expire-test',
      expiresIn: `${MOCK_TTL}ms`,
    });
    // Advance timers by ADVANCE_TIMER (200ms) so that the TTL (100ms) should be expired.
    jest.advanceTimersByTime(ADVANCE_TIMER);
    // Flush any pending timers (the deletion callback) so that it runs immediately.
    jest.runAllTimers();
    // Await a tick to flush pending promise resolutions.
    await Promise.resolve();
    const expired = await shortener.resolve('expire-test');
    expect(expired).toBeNull();
  });

  it('generates a 6 character alphanumeric alias when none is given', async () => {
    const shortUrl = await shortener.shorten('https://example.com');
    expect(shortUrl).toMatch(/^https:\/\/sho\.rt\/[A-Za-z0-9]{6}$/);
    const alias = shortUrl.split('/').pop() as string;
    expect(await shortener.resolve(alias)).toBe('https://example.com');
  });

  it('rejects invalid URLs, including non-http schemes', async () => {
    await expect(shortener.shorten('not a url')).rejects.toThrow(
      'Invalid URL format.',
    );
    await expect(shortener.shorten('javascript:alert(1)')).rejects.toThrow(
      'Invalid URL format.',
    );
    await expect(shortener.shorten('data:text/html,hi')).rejects.toThrow(
      'Invalid URL format.',
    );
    await expect(shortener.shorten('http://example.com')).resolves.toBeDefined();
  });

  it('rejects invalid aliases', async () => {
    for (const alias of ['', 'has space', 'a/b', '../x', 'x'.repeat(65)]) {
      await expect(
        shortener.shorten('https://example.com', { alias }),
      ).rejects.toThrow(/Invalid alias/);
    }
  });

  it('throws when an alias is taken, unless override is set', async () => {
    await shortener.shorten('https://one.com', { alias: 'taken' });
    await expect(
      shortener.shorten('https://two.com', { alias: 'taken' }),
    ).rejects.toThrow('Alias is already in use.');
    await shortener.shorten('https://two.com', { alias: 'taken', override: true });
    expect(await shortener.resolve('taken')).toBe('https://two.com');
  });

  it('resolve() returns null for unknown aliases', async () => {
    expect(await shortener.resolve('nope')).toBeNull();
  });

  it('rejects a bad expiresIn', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      shortener.shorten('https://example.com', { expiresIn: 'soon' }),
    ).rejects.toThrow(/Invalid expiresIn/);
  });
});

describe('parseExpiresIn', () => {
  it.each([
    ['100ms', 100],
    ['30s', 30_000],
    ['5m', 300_000],
    ['1h', 3_600_000],
    ['2d', 172_800_000],
    ['1h30m', 5_400_000],
    ['2h15m10s', 8_110_000],
    ['1.5h', 5_400_000],
  ])('parses %s', (input, ms) => {
    expect(parseExpiresIn(input)).toBe(ms);
  });

  it('passes numbers through as milliseconds', () => {
    expect(parseExpiresIn(250)).toBe(250);
  });

  it.each(['', 'abc', '10', '5x', '1h banana', 'h1', '-5m'])(
    'rejects "%s"',
    (input) => {
      expect(() => parseExpiresIn(input)).toThrow(/Invalid expiresIn/);
    },
  );
});
