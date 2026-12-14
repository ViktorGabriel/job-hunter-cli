import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Agent } from 'undici';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpError, createHttpClient } from '../src/http.js';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

let server: Server;
let baseUrl: string;
const handlers = new Map<string, Handler>();
const hits = new Map<string, number>();

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? '/';
    hits.set(path, (hits.get(path) ?? 0) + 1);
    const handler = handlers.get(path);
    if (handler) handler(req, res);
    else res.writeHead(404).end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// Conexão direta (sem proxy do ambiente) para o servidor local de testes.
const client = (options: Parameters<typeof createHttpClient>[0] = {}) =>
  createHttpClient({ retryDelayMs: 1, dispatcher: new Agent(), ...options });

describe('createHttpClient', () => {
  it('faz GET de JSON enviando User-Agent e Accept', async () => {
    handlers.set('/json', (req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ua: req.headers['user-agent'], accept: req.headers.accept, custom: req.headers['x-custom'] }));
    });
    const body = await client({ userAgent: 'test-agent' }).getJson(`${baseUrl}/json`, { headers: { 'x-custom': '1' } });
    expect(body).toEqual({ ua: 'test-agent', accept: 'application/json', custom: '1' });
  });

  it('faz GET de texto', async () => {
    handlers.set('/text', (_req, res) => res.writeHead(200).end('<rss/>'));
    await expect(client().getText(`${baseUrl}/text`)).resolves.toBe('<rss/>');
  });

  it('tenta novamente em erros 5xx e 429', async () => {
    let count = 0;
    handlers.set('/flaky', (_req, res) => {
      count++;
      if (count === 1) res.writeHead(503).end();
      else if (count === 2) res.writeHead(429).end();
      else res.writeHead(200).end('{"ok":true}');
    });
    await expect(client({ retries: 2 }).getJson(`${baseUrl}/flaky`)).resolves.toEqual({ ok: true });
    expect(hits.get('/flaky')).toBe(3);
  });

  it('não repete requisições em erros 4xx e expõe o status', async () => {
    handlers.set('/forbidden', (_req, res) => res.writeHead(403).end());
    const error = await client({ retries: 3 }).getText(`${baseUrl}/forbidden`).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(403);
    expect((error as HttpError).message).toMatch(/^HTTP 403 em 127\.0\.0\.1:\d+\/forbidden$/);
    expect(hits.get('/forbidden')).toBe(1);
  });

  it('respeita o timeout', async () => {
    handlers.set('/slow', (_req, res) => {
      setTimeout(() => res.writeHead(200).end('{}'), 500);
    });
    await expect(client({ timeoutMs: 50, retries: 0 }).getJson(`${baseUrl}/slow`)).rejects.toThrow(
      /Tempo esgotado \(50 ms\) em 127\.0\.0\.1:\d+\/slow/,
    );
  });

  it('traduz falhas de conexão em mensagens claras', async () => {
    // Abre e fecha um servidor para obter uma porta livre (conexão recusada).
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise<void>((resolve) => closed.close(() => resolve()));

    await expect(client({ retries: 0 }).getText(`http://127.0.0.1:${port}/x`)).rejects.toThrow(
      new RegExp(`^Falha de conexão com 127\\.0\\.0\\.1:${port}/x \\(ECONNREFUSED\\)$`),
    );
  });

  it('não tenta novamente após cancelamento pelo usuário', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(client({ retries: 3 }).getText(`${baseUrl}/text`, { signal: controller.signal })).rejects.toThrow(
      /cancelada/,
    );
  });

  it('rejeita JSON inválido com mensagem clara', async () => {
    handlers.set('/bad-json', (_req, res) => res.writeHead(200).end('<html>'));
    await expect(client().getJson(`${baseUrl}/bad-json`)).rejects.toThrow(/JSON esperado/);
  });
});
