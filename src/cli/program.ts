import { isAbsolute, relative } from 'node:path';
import { Command, InvalidArgumentError, Option } from 'commander';
import pc from 'picocolors';
import {
  DEFAULT_DB_PATH,
  DEFAULT_GITHUB_REPOS,
  DEFAULT_HOURS,
  DEFAULT_LOCATION_MODE,
  DEFAULT_OUTPUT_DIR,
  DEFAULT_TIMEOUT_MS,
} from '../config.js';
import { createHttpClient } from '../http.js';
import { runSearch, type Logger } from '../pipeline.js';
import { DEFAULT_TIME_ZONE, formatDateTime, SOURCE_LABELS } from '../reports/format.js';
import { REPORT_FORMATS, isReportFormat, type ReportFormat } from '../reports/index.js';
import { createAllSources, selectSources } from '../sources/index.js';
import { JobRepository } from '../storage/database.js';
import { truncate } from '../utils/text.js';
import { SOURCE_IDS, isSourceId, type HttpClient, type JobSource, type LocationMode, type SourceId } from '../types.js';

/** Dependências injetáveis (facilitam testes da CLI). */
export interface CliDeps {
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: () => Date;
  readonly createHttp?: (timeoutMs: number) => HttpClient;
  readonly createSources?: (options: { githubRepos: readonly string[]; githubToken: string | undefined }) => JobSource[];
  readonly signal?: AbortSignal;
}

/** Caminho relativo ao diretório atual quando estiver dentro dele; absoluto caso contrário. */
function displayPath(file: string): string {
  const rel = relative(process.cwd(), file);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : file;
}

/** Lê um inteiro positivo de variável de ambiente, caindo no padrão se inválido. */
function envInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return value !== undefined && Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const splitList = (value: string): string[] =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

function parsePositiveInt(name: string, max: number) {
  return (value: string): number => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed > max) {
      throw new InvalidArgumentError(`${name} deve ser um inteiro entre 1 e ${max}.`);
    }
    return parsed;
  };
}

function parseSources(value: string): SourceId[] {
  const ids = splitList(value);
  const invalid = ids.filter((id) => !isSourceId(id));
  if (invalid.length > 0) {
    throw new InvalidArgumentError(`Fonte(s) inválida(s): ${invalid.join(', ')}. Use: ${SOURCE_IDS.join(', ')}.`);
  }
  return ids.filter(isSourceId);
}

function parseFormats(value: string): ReportFormat[] {
  const formats = splitList(value);
  const invalid = formats.filter((f) => !isReportFormat(f));
  if (invalid.length > 0) {
    throw new InvalidArgumentError(`Formato(s) inválido(s): ${invalid.join(', ')}. Use: ${REPORT_FORMATS.join(', ')}.`);
  }
  return formats.filter(isReportFormat);
}

function parseDelimiter(value: string): string {
  const map: Record<string, string> = { tab: '\t', '\\t': '\t' };
  const delimiter = map[value] ?? value;
  if (delimiter.length !== 1 || /["\r\n]/.test(delimiter)) {
    throw new InvalidArgumentError('O delimitador deve ser um único caractere (ex.: "," ";" ou "tab").');
  }
  return delimiter;
}

interface SearchCommandOptions {
  hours: number;
  location: LocationMode;
  sources?: SourceId[];
  keywords?: string[];
  output: string;
  format: ReportFormat[];
  db: string;
  dryRun: boolean;
  all: boolean;
  csvDelimiter?: string;
  githubRepos?: string[];
  timeout: number;
  timeZone: string;
}

/** Estado mutável da execução (código de saída), sem tocar em process.exitCode. */
export interface CliState {
  exitCode: number;
}

export function buildProgram(deps: CliDeps = {}, state: CliState = { exitCode: 0 }): Command {
  const stdout = deps.stdout ?? ((text: string) => process.stdout.write(text));
  const stderr = deps.stderr ?? ((text: string) => process.stderr.write(text));
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => new Date());
  const print = (line = ''): void => stdout(`${line}\n`);
  const logger: Logger = {
    info: (message) => print(message),
    warn: (message) => stderr(`${pc.yellow('⚠')} ${message}\n`),
  };

  const dbOption = (): Option =>
    new Option('--db <arquivo>', 'banco SQLite com o histórico').default(env['JOB_HUNTER_DB'] ?? DEFAULT_DB_PATH);

  const program = new Command()
    .name('job-hunter')
    .description('Busca vagas de estágio em Desenvolvimento, Engenharia de Software e Dados (remoto ou BH/MG).')
    .version('1.0.0', '-v, --version', 'mostra a versão')
    .helpOption('-h, --help', 'mostra a ajuda')
    .showHelpAfterError()
    .configureOutput({ writeOut: stdout, writeErr: stderr });

  program
    .command('search', { isDefault: true })
    .description('busca vagas recentes, grava o histórico e gera relatórios')
    .addOption(
      new Option('-H, --hours <horas>', 'janela de tempo em horas (ex.: 24, 48)')
        .default(envInt(env['JOB_HUNTER_HOURS'], DEFAULT_HOURS))
        .argParser(parsePositiveInt('--hours', 24 * 30)),
    )
    .addOption(
      new Option('-l, --location <modo>', 'remote = remoto, bh = Belo Horizonte/MG, both = ambos')
        .choices(['remote', 'bh', 'both'])
        .default(DEFAULT_LOCATION_MODE),
    )
    .addOption(new Option('-s, --sources <lista>', `fontes separadas por vírgula (${SOURCE_IDS.join(', ')})`).argParser(parseSources))
    .addOption(new Option('-k, --keywords <lista>', 'palavras-chave extras de área (vírgula)').argParser(splitList))
    .addOption(
      new Option('-o, --output <pasta>', 'pasta dos relatórios').default(env['JOB_HUNTER_OUTPUT'] ?? DEFAULT_OUTPUT_DIR),
    )
    .addOption(new Option('-f, --format <lista>', 'formatos: md, csv').default([...REPORT_FORMATS]).argParser(parseFormats))
    .addOption(dbOption())
    .option('--dry-run', 'não grava as vagas no histórico', false)
    .option('-a, --all', 'inclui no relatório vagas já vistas anteriormente', false)
    .addOption(new Option('--csv-delimiter <caractere>', 'delimitador do CSV (ex.: ";" para Excel pt-BR)').argParser(parseDelimiter))
    .addOption(new Option('--github-repos <lista>', 'repositórios GitHub de vagas (owner/repo, vírgula)').argParser(splitList))
    .addOption(
      new Option('--timeout <ms>', 'timeout por requisição em ms')
        .default(DEFAULT_TIMEOUT_MS)
        .argParser(parsePositiveInt('--timeout', 120_000)),
    )
    .addOption(new Option('--time-zone <tz>', 'fuso horário dos relatórios').default(env['JOB_HUNTER_TZ'] ?? DEFAULT_TIME_ZONE))
    .action(async (options: SearchCommandOptions) => {
      const startedAt = now();
      const http = deps.createHttp ? deps.createHttp(options.timeout) : createHttpClient({ timeoutMs: options.timeout });
      const factory = deps.createSources ?? createAllSources;
      const sources = selectSources(
        factory({ githubRepos: options.githubRepos ?? DEFAULT_GITHUB_REPOS, githubToken: env['GITHUB_TOKEN'] }),
        options.sources ?? [],
      );

      print(pc.bold(`🔎 Buscando estágios das últimas ${options.hours}h em: ${sources.map((s) => s.name).join(', ')}`));

      const repository = JobRepository.open(options.db);
      try {
        const result = await runSearch({
          sources,
          http,
          repository,
          hours: options.hours,
          location: options.location,
          outputDir: options.output,
          formats: options.format,
          now: startedAt,
          dryRun: options.dryRun,
          includeSeen: options.all,
          timeZone: options.timeZone,
          logger,
          ...(options.keywords ? { extraKeywords: options.keywords } : {}),
          ...(options.csvDelimiter ? { csvDelimiter: options.csvDelimiter } : {}),
          ...(deps.signal ? { signal: deps.signal } : {}),
        });

        print();
        for (const summary of result.summaries) {
          const status = summary.error
            ? pc.red(`falhou: ${truncate(summary.error, 120)}`)
            : pc.green(`${summary.fetched} coletadas`);
          print(`  ${summary.error ? pc.red('✖') : pc.green('✔')} ${summary.name.padEnd(20)} ${status}`);
        }

        const { stats } = result;
        print();
        print(
          pc.dim(
            `Filtros: ${stats.total} vagas → ${stats.notRecent} fora da janela, ${stats.notInternship} não são estágio, ` +
              `${stats.outOfArea} fora da área, ${stats.outOfLocation} fora da localização → ${stats.kept} compatíveis`,
          ),
        );
        print(
          pc.bold(
            `✨ ${result.newJobs.length} ${result.newJobs.length === 1 ? 'vaga nova' : 'vagas novas'}` +
              (options.dryRun ? pc.yellow(' (dry-run: histórico não alterado)') : ''),
          ),
        );

        for (const job of result.reported.slice(0, 15)) {
          print(`  • ${pc.cyan(job.title)} — ${job.company} ${pc.dim(`[${SOURCE_LABELS[job.source]}]`)}`);
          print(`    ${pc.underline(job.url)}`);
        }
        if (result.reported.length > 15) print(pc.dim(`  … e mais ${result.reported.length - 15} no relatório.`));

        if (result.files.length > 0) {
          print();
          print(pc.bold('📄 Relatórios gerados:'));
          for (const file of result.files) print(`  ${displayPath(file)}`);
        }

        if (result.summaries.length > 0 && result.summaries.every((s) => s.error)) {
          stderr(pc.red('Todas as fontes falharam. Verifique sua conexão.\n'));
          state.exitCode = 1;
        }
      } finally {
        repository.close();
      }
    });

  program
    .command('history')
    .description('lista as vagas já registradas no histórico')
    .addOption(new Option('-n, --limit <n>', 'quantidade máxima').default(20).argParser(parsePositiveInt('--limit', 10_000)))
    .addOption(new Option('-s, --source <fonte>', 'filtra por fonte').choices([...SOURCE_IDS]))
    .addOption(dbOption())
    .action((options: { limit: number; source?: SourceId; db: string }) => {
      const repository = JobRepository.open(options.db);
      try {
        const jobs = repository.list({ limit: options.limit, ...(options.source ? { source: options.source } : {}) });
        print(pc.bold(`📚 Histórico: ${repository.count()} vagas registradas`));
        const bySource = repository.countBySource();
        if (Object.keys(bySource).length > 0) {
          print(
            pc.dim(
              Object.entries(bySource)
                .map(([source, total]) => `${isSourceId(source) ? SOURCE_LABELS[source] : source}: ${total}`)
                .join(' · '),
            ),
          );
        }
        print();
        for (const job of jobs) {
          print(`${pc.dim(formatDateTime(job.firstSeenAt))}  ${pc.cyan(job.title)} — ${job.company} ${pc.dim(`[${SOURCE_LABELS[job.source]}]`)}`);
          print(`  ${job.url}`);
        }
        if (jobs.length === 0) print('Nenhuma vaga registrada ainda. Rode `job-hunter search`.');
      } finally {
        repository.close();
      }
    });

  program
    .command('sources')
    .description('lista as fontes de vagas disponíveis')
    .action(() => {
      const all = (deps.createSources ?? createAllSources)({ githubRepos: DEFAULT_GITHUB_REPOS, githubToken: undefined });
      for (const source of all) print(`${pc.bold(source.id.padEnd(16))} ${source.description}`);
    });

  program
    .command('prune')
    .description('remove do histórico vagas vistas há mais de N dias')
    .addOption(new Option('-d, --days <dias>', 'idade mínima em dias').default(30).argParser(parsePositiveInt('--days', 3650)))
    .addOption(dbOption())
    .action((options: { days: number; db: string }) => {
      const repository = JobRepository.open(options.db);
      try {
        const cutoff = new Date(now().getTime() - options.days * 24 * 60 * 60 * 1000);
        const removed = repository.prune(cutoff);
        print(`🧹 ${removed} ${removed === 1 ? 'vaga removida' : 'vagas removidas'} do histórico.`);
      } finally {
        repository.close();
      }
    });

  return program;
}

/** Executa a CLI e devolve o código de saída. */
export async function main(argv: readonly string[] = process.argv, deps: CliDeps = {}): Promise<number> {
  const state: CliState = { exitCode: 0 };
  await buildProgram(deps, state).parseAsync([...argv]);
  return state.exitCode;
}
