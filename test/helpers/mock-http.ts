import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { HttpClient, RequestOptions } from '../../src/types.js';

export type MockResponse = unknown | Error;

export interface MockHttp extends HttpClient {
  readonly calls: { url: string; options: RequestOptions | undefined }[];
}

/**
 * HttpClient falso: a primeira rota cujo prefixo casar com a URL responde.
 * Strings são devolvidas como texto; outros valores como JSON; Error é lançado.
 */
export function createMockHttp(routes: Readonly<Record<string, MockResponse>>): MockHttp {
  const calls: MockHttp['calls'] = [];

  const resolve = (url: string, options: RequestOptions | undefined): MockResponse => {
    calls.push({ url, options });
    const key = Object.keys(routes)
      .sort((a, b) => b.length - a.length)
      .find((prefix) => url.startsWith(prefix));
    if (key === undefined) throw new Error(`Rota não mockada: ${url}`);
    const response = routes[key];
    if (response instanceof Error) throw response;
    return response;
  };

  return {
    calls,
    async getJson(url, options) {
      const response = resolve(url, options);
      return typeof response === 'string' ? (JSON.parse(response) as unknown) : response;
    },
    async getText(url, options) {
      const response = resolve(url, options);
      return typeof response === 'string' ? response : JSON.stringify(response);
    },
  };
}

export function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), 'utf8');
}

export function jsonFixture(name: string): unknown {
  return JSON.parse(fixture(name)) as unknown;
}
