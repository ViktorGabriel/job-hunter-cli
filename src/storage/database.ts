import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { UNKNOWN_COMPANY } from '../config.js';
import type { Job, SourceId, StoredJob } from '../types.js';
import { isSourceId } from '../types.js';
import { fingerprint } from '../utils/text.js';

type Db = Database.Database;

/** Migrações sequenciais controladas por PRAGMA user_version. */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE IF NOT EXISTS jobs (
    id             TEXT PRIMARY KEY,
    source         TEXT NOT NULL,
    external_id    TEXT NOT NULL,
    title          TEXT NOT NULL,
    company        TEXT NOT NULL,
    location       TEXT NOT NULL,
    remote         INTEGER NOT NULL,
    url            TEXT NOT NULL,
    posted_at      TEXT NOT NULL,
    date_estimated INTEGER NOT NULL DEFAULT 0,
    tags           TEXT NOT NULL DEFAULT '[]',
    description    TEXT NOT NULL DEFAULT '',
    fingerprint    TEXT NOT NULL,
    first_seen_at  TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_url ON jobs (url);
  CREATE INDEX IF NOT EXISTS idx_jobs_fingerprint ON jobs (fingerprint);
  CREATE INDEX IF NOT EXISTS idx_jobs_first_seen ON jobs (first_seen_at);
  `,
];

interface JobRow {
  id: string;
  source: string;
  external_id: string;
  title: string;
  company: string;
  location: string;
  remote: number;
  url: string;
  posted_at: string;
  date_estimated: number;
  tags: string;
  description: string;
  fingerprint: string;
  first_seen_at: string;
}

function parseTags(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

function rowToJob(row: JobRow): StoredJob {
  if (!isSourceId(row.source)) throw new Error(`Fonte desconhecida no banco: ${row.source}`);
  return {
    id: row.id,
    source: row.source,
    externalId: row.external_id,
    title: row.title,
    company: row.company,
    location: row.location,
    remote: row.remote === 1,
    url: row.url,
    postedAt: new Date(row.posted_at),
    dateEstimated: row.date_estimated === 1,
    tags: parseTags(row.tags),
    description: row.description,
    fingerprint: row.fingerprint,
    firstSeenAt: new Date(row.first_seen_at),
  };
}

/**
 * Chave de deduplicação entre fontes. Só é usada quando a empresa é conhecida,
 * para não fundir vagas genéricas ("Estágio em Desenvolvimento") de empresas diferentes.
 */
export function crossSourceKey(job: Job): string | null {
  return job.company === UNKNOWN_COMPANY ? null : fingerprint(job.title, job.company);
}

export interface ListOptions {
  readonly limit?: number;
  readonly source?: SourceId;
  readonly since?: Date;
}

/** Histórico local de vagas já vistas, persistido em SQLite. */
export class JobRepository {
  private constructor(private readonly db: Db) {
    this.migrate();
  }

  /** Abre (ou cria) o banco. Use `:memory:` para um banco temporário. */
  static open(path: string): JobRepository {
    let db: Db;
    try {
      if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
      db = new Database(path);
      if (path !== ':memory:') db.pragma('journal_mode = WAL');
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Não foi possível abrir o banco de histórico em "${path}" (${reason}). ` +
          'Verifique se o diretório existe e tem permissão de escrita.',
        { cause: error },
      );
    }
    db.pragma('foreign_keys = ON');
    return new JobRepository(db);
  }

  private migrate(): void {
    const current = Number(this.db.pragma('user_version', { simple: true }));
    MIGRATIONS.slice(current).forEach((sql, index) => {
      this.db.transaction(() => {
        this.db.exec(sql);
        this.db.pragma(`user_version = ${current + index + 1}`);
      })();
    });
  }

  get schemaVersion(): number {
    return Number(this.db.pragma('user_version', { simple: true }));
  }

  /** Indica se a vaga já está no histórico (mesmo id, mesma URL ou mesma empresa+título). */
  has(job: Job): boolean {
    const key = crossSourceKey(job);
    const row = this.db
      .prepare<[{ id: string; url: string; key: string | null }], { found: number }>(
        `SELECT 1 AS found FROM jobs
          WHERE id = @id OR url = @url OR (@key IS NOT NULL AND fingerprint = @key)
          LIMIT 1`,
      )
      .get({ id: job.id, url: job.url, key });
    return row !== undefined;
  }

  /** Retorna, sem gravar, as vagas que ainda não estão no histórico (também deduplica o lote). */
  findUnseen(jobs: readonly Job[]): Job[] {
    const ids = new Set<string>();
    const urls = new Set<string>();
    const keys = new Set<string>();
    const unseen: Job[] = [];

    for (const job of jobs) {
      const key = crossSourceKey(job);
      if (ids.has(job.id) || urls.has(job.url) || (key !== null && keys.has(key))) continue;
      if (this.has(job)) continue;
      ids.add(job.id);
      urls.add(job.url);
      if (key !== null) keys.add(key);
      unseen.push(job);
    }
    return unseen;
  }

  /** Grava apenas as vagas novas e as devolve, de forma atômica. */
  saveNew(jobs: readonly Job[], seenAt: Date = new Date()): Job[] {
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO jobs
        (id, source, external_id, title, company, location, remote, url, posted_at,
         date_estimated, tags, description, fingerprint, first_seen_at)
       VALUES
        (@id, @source, @externalId, @title, @company, @location, @remote, @url, @postedAt,
         @dateEstimated, @tags, @description, @fingerprint, @firstSeenAt)`,
    );

    return this.db.transaction((batch: readonly Job[]): Job[] => {
      const fresh = this.findUnseen(batch);
      for (const job of fresh) {
        insert.run({
          id: job.id,
          source: job.source,
          externalId: job.externalId,
          title: job.title,
          company: job.company,
          location: job.location,
          remote: job.remote ? 1 : 0,
          url: job.url,
          postedAt: job.postedAt.toISOString(),
          dateEstimated: job.dateEstimated ? 1 : 0,
          tags: JSON.stringify(job.tags),
          description: job.description,
          fingerprint: fingerprint(job.title, job.company),
          firstSeenAt: seenAt.toISOString(),
        });
      }
      return fresh;
    })(jobs);
  }

  list(options: ListOptions = {}): StoredJob[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (options.source) {
      where.push('source = ?');
      params.push(options.source);
    }
    if (options.since) {
      where.push('first_seen_at >= ?');
      params.push(options.since.toISOString());
    }
    params.push(options.limit ?? 50);

    const sql = `SELECT * FROM jobs ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY first_seen_at DESC, posted_at DESC LIMIT ?`;
    return this.db.prepare<(string | number)[], JobRow>(sql).all(...params).map(rowToJob);
  }

  count(): number {
    return this.db.prepare<[], { total: number }>('SELECT COUNT(*) AS total FROM jobs').get()?.total ?? 0;
  }

  countBySource(): Record<string, number> {
    const rows = this.db
      .prepare<[], { source: string; total: number }>('SELECT source, COUNT(*) AS total FROM jobs GROUP BY source')
      .all();
    return Object.fromEntries(rows.map((r) => [r.source, r.total]));
  }

  /** Remove vagas vistas pela primeira vez antes de `olderThan`. */
  prune(olderThan: Date): number {
    return this.db.prepare('DELETE FROM jobs WHERE first_seen_at < ?').run(olderThan.toISOString()).changes;
  }

  close(): void {
    this.db.close();
  }
}
