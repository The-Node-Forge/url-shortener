/* eslint-disable no-magic-numbers */

import { randomInt } from 'node:crypto';

import { type ShortenOptions, type StoreAdapter } from '../types/types';
import { parseExpiresIn } from '../utils/parseExpiresIn';

/**
 * URLShortener provides methods to shorten URLs and resolve aliases.
 * All methods are asynchronous and include robust error handling.
 */
export class URLShortener {
  private readonly baseDomain: string;
  private readonly store: StoreAdapter;

  private static readonly DEFAULT_CODE_LENGTH = 6;
  private static readonly MAX_ALIAS_LENGTH = 64;
  private static readonly ALIAS_PATTERN = /^[A-Za-z0-9_-]+$/;
  private static readonly CHAR_SET =
    'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

  /**
   * Create a new URLShortener instance.
   * @param baseDomain - Domain used for returned shortened URLs (e.g., "https://sho.rt")
   * @param store - Redis-backed implementation of the StoreAdapter interface
   */
  constructor(baseDomain: string, store: StoreAdapter) {
    this.baseDomain = baseDomain;
    this.store = store;
  }

  /**
   * Shortens a long URL into a shorter one with an alias.
   * - Generates alias if not provided
   * - Validates the URL
   * - Checks for collisions
   * - Supports optional expiration time and override flag
   *
   * @param longUrl - The full, original URL to shorten
   * @param options - Optional config (alias, override, expiresIn)
   * @returns A Promise that resolves to the full shortened URL string
   */
  async shorten(longUrl: string, options?: ShortenOptions): Promise<string> {
    // Validate input URL
    if (!this.isValidUrl(longUrl)) {
      throw new Error('Invalid URL format.');
    }

    // Validate a custom alias (it ends up in a URL path and a Redis key)
    if (options?.alias !== undefined && !this.isValidAlias(options.alias)) {
      throw new Error(
        'Invalid alias. Use 1-64 letters, numbers, hyphens or underscores.',
      );
    }

    // If no alias provided, generate a random one
    let alias =
      options?.alias ?? this.generateCode(URLShortener.DEFAULT_CODE_LENGTH);

    // Check if alias already exists
    if (await this.store.has(alias)) {
      if (options?.alias && !options?.override) {
        throw new Error('Alias is already in use.');
      }

      // If no alias was specified and there's a collision, generate a new one until unique
      if (!options?.alias) {
        do {
          alias = this.generateCode(URLShortener.DEFAULT_CODE_LENGTH);
        } while (await this.store.has(alias));
      }
    }

    // Optional expiration timestamp
    let expiresAt: number | undefined;
    try {
      expiresAt = options?.expiresIn
        ? Date.now() + parseExpiresIn(options.expiresIn)
        : undefined;
    } catch (error) {
      console.error('Error parsing expiresIn:', error);
      throw error;
    }

    // Store the shortened URL in Redis
    try {
      await this.store.set(
        alias,
        { url: longUrl, expiresAt },
        options?.override ?? false,
      );
    } catch (error) {
      console.error('Error saving shortened URL:', error);
      throw new Error('Could not save shortened URL.');
    }

    // Return full short URL
    return `${this.baseDomain}/${alias}`;
  }

  /**
   * Resolves a short alias back to its original long URL.
   * - If alias doesn’t exist, returns null
   * - If alias exists but expired, deletes it and returns null
   *
   * @param alias - The short code to resolve
   * @returns The original long URL or null if not found/expired
   */
  async resolve(alias: string): Promise<string | null> {
    let entry;
    try {
      entry = await this.store.get(alias);
    } catch (error) {
      console.error('Error retrieving URL:', error);
      return null;
    }

    if (!entry) return null;

    // Handle expiration
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      try {
        await this.store.delete(alias);
      } catch (error) {
        console.error('Error deleting expired URL:', error);
      }
      return null;
    }

    return entry.url;
  }

  /**
   * Validates a URL string. Only http(s) links are accepted so the shortener
   * can't be used to redirect to javascript:, data: or file: URLs.
   */
  private isValidUrl(url: string): boolean {
    try {
      const { protocol } = new URL(url);
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }

  private isValidAlias(alias: string): boolean {
    return (
      alias.length > 0 &&
      alias.length <= URLShortener.MAX_ALIAS_LENGTH &&
      URLShortener.ALIAS_PATTERN.test(alias)
    );
  }

  /**
   * Generates a cryptographically random alphanumeric code of the given length.
   * Used for alias generation.
   */
  private generateCode(length: number): string {
    let code = '';
    for (let i = 0; i < length; i++) {
      code += URLShortener.CHAR_SET[randomInt(URLShortener.CHAR_SET.length)];
    }
    return code;
  }
}
