import { EnvHttpProxyAgent, fetch, type Dispatcher } from 'undici';
import { DEFAULT_TIMEOUT_MS, USER_AGENT } from './config.js';
import type { HttpClient, RequestOptions } from './types.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} ao acessar ${url}`);
    this.name = 'HttpError';
  }
}

export interface HttpClientOptions {
  readonly timeoutMs?: number;
  /** Novas tentativas para erros de rede, 429 e 5xx. */
  readonly retries?: number;
  readonly retryDelayMs?: number;
  readonly userAgent?: string;
  /** Por padrão respeita HTTP(S)_PROXY e NO_PROXY do ambiente. */
  readonly dispatcher?: Dispatcher;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const isRetryableStatus = (status: number): boolean => status === 429 || status >= 500;

export function createHttpClient(options: HttpClientOptions = {}): HttpClient {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = options.retries ?? 2;
  const retryDelayMs = options.retryDelayMs ?? 500;
  const userAgent = options.userAgent ?? USER_AGENT;
  const dispatcher = options.dispatcher ?? new EnvHttpProxyAgent();

  async function request(url: string, accept: string, requestOptions: RequestOptions): Promise<string> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await sleep(retryDelayMs * 2 ** (attempt - 1));

      const signals = [AbortSignal.timeout(timeoutMs)];
      if (requestOptions.signal) signals.push(requestOptions.signal);

      try {
        const response = await fetch(url, {
          dispatcher,
          signal: AbortSignal.any(signals),
          headers: { 'user-agent': userAgent, accept, ...requestOptions.headers },
        });
        const body = await response.text();
        if (response.ok) return body;

        lastError = new HttpError(response.status, url);
        if (!isRetryableStatus(response.status)) break;
      } catch (error: unknown) {
        lastError = error;
        if (requestOptions.signal?.aborted) break;
      }
    }

    throw lastError instanceof Error ? lastError : new Error(`Falha ao acessar ${url}`);
  }

  return {
    async getJson(url, requestOptions = {}) {
      const body = await request(url, 'application/json', requestOptions);
      try {
        return JSON.parse(body) as unknown;
      } catch {
        throw new Error(`Resposta inválida (JSON esperado) de ${url}`);
      }
    },
    getText(url, requestOptions = {}) {
      return request(url, 'text/html, application/xml, text/xml, */*', requestOptions);
    },
  };
}
