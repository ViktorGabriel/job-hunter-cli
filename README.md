# job-hunter-cli

CLI em Node.js + TypeScript (modo estrito) que busca **vagas de estágio** em
**Desenvolvimento, Engenharia de Software e Dados**, **remotas ou em Belo Horizonte/MG**,
publicadas nas últimas 24h/48h. Guarda o histórico em **SQLite** para nunca repetir
uma vaga e gera relatórios em **Markdown** e **CSV** na pasta `output/`.

```text
🔎 Buscando estágios das últimas 48h em: Arbeitnow, Remotive, GitHub (vagas BR), We Work Remotely, ProgramaThor

  ✔ Arbeitnow            4 coletadas
  ✔ Remotive             2 coletadas
  ✔ GitHub (vagas BR)    2 coletadas
  ✔ We Work Remotely     2 coletadas
  ✔ ProgramaThor         2 coletadas

Filtros: 12 vagas → 1 fora da janela, 4 não são estágio, 1 fora da área, 0 fora da localização → 6 compatíveis
✨ 6 vagas novas
  • Estágio em Desenvolvimento Web — Startup Mineira [ProgramaThor]
    https://programathor.com.br/jobs/30101-estagio-em-desenvolvimento-web
  …

📄 Relatórios gerados:
  output/vagas-2026-12-14_090000.md
  output/vagas-2026-12-14_090000.csv
```

## Funcionalidades

- **5 fontes**, consultadas em paralelo — se uma falhar, as outras continuam:

  | Fonte | Tipo | Observações |
  | --- | --- | --- |
  | [Arbeitnow](https://www.arbeitnow.com/api/job-board-api) | API pública JSON | Europa + remoto; paginação até sair da janela de tempo |
  | [Remotive](https://remotive.com/api/remote-jobs) | API pública JSON | Categorias `software-dev` e `data`. A Remotive pede **no máximo ~4 chamadas por dia** |
  | GitHub (vagas BR) | API REST do GitHub | Issues de `frontendbr/vagas`, `backend-br/vagas` e `react-brasil/vagas` (configurável). Substitui o **GitHub Jobs, descontinuado em 2021** |
  | [We Work Remotely](https://weworkremotely.com) | RSS (Cheerio, modo XML) | Feeds de programação |
  | [ProgramaThor](https://programathor.com.br/jobs) | Scraping leve de HTML (Cheerio) | A listagem não informa data: usa o momento da coleta (marcado com `~` no relatório) |

- **Filtros** (sobre texto normalizado, sem acentos):
  - **Estágio**: estágio, estagiário(a), intern, internship, Praktikum, Werkstudent…
  - **Área**: desenvolvimento, software, engenharia de software/dados, dados, data, backend,
    frontend, full stack, mobile, ML/IA, linguagens comuns… — com exclusões para falsos
    positivos (“Data Entry”, vendas, marketing, engenharia civil…).
  - **Localização**: remoto/home office/anywhere e/ou Belo Horizonte, BH, MG, Contagem, Betim, Nova Lima.
  - **Recência**: apenas vagas publicadas dentro da janela (`--hours`, padrão 48).
- **Histórico em SQLite** (`data/jobs.db`): deduplica por id, URL e empresa+título
  (detecta a mesma vaga publicada em fontes diferentes). Cada execução reporta só o que é novo.
- **Relatórios** em `output/`:
  - Markdown com resumo por fonte (incluindo erros) e tabela ordenada por data;
  - CSV (RFC 4180, BOM UTF-8 para o Excel, delimitador configurável e proteção contra
    injeção de fórmulas).
- HTTP com timeout, retry exponencial (429/5xx) e suporte a `HTTPS_PROXY`/`NO_PROXY`.

## Requisitos

- Node.js **22.19+** (veja `.nvmrc`)
- ou Docker

## Instalação

```bash
npm ci
npm run build
```

Para usar o comando `job-hunter` globalmente:

```bash
npm link
```

## Uso

```bash
# Busca padrão: últimas 48h, remoto ou BH, todas as fontes, relatórios .md e .csv
node dist/cli.js

# Últimas 24h, apenas vagas em BH
node dist/cli.js search --hours 24 --location bh

# Só algumas fontes, CSV com ";" (Excel pt-BR)
node dist/cli.js search -s github,programathor -f csv --csv-delimiter ";"

# Testar sem gravar no histórico
node dist/cli.js search --dry-run

# Incluir no relatório vagas que já tinham sido vistas
node dist/cli.js search --all

# Ver o histórico, listar fontes, limpar registros antigos
node dist/cli.js history -n 20 -s remotive
node dist/cli.js sources
node dist/cli.js prune --days 30
```

Durante o desenvolvimento, `npm run dev -- <args>` roda direto do TypeScript (via `tsx`).

### Opções do `search`

| Opção | Padrão | Descrição |
| --- | --- | --- |
| `-H, --hours <n>` | `48` | Janela de tempo em horas (1–720) |
| `-l, --location <modo>` | `both` | `remote`, `bh` ou `both` |
| `-s, --sources <lista>` | todas | `arbeitnow,remotive,github,weworkremotely,programathor` |
| `-k, --keywords <lista>` | — | Palavras-chave extras de área (ex.: `robótica,iot`) |
| `-o, --output <pasta>` | `output` | Pasta dos relatórios |
| `-f, --format <lista>` | `md,csv` | Formatos gerados |
| `--db <arquivo>` | `data/jobs.db` | Banco SQLite do histórico |
| `--dry-run` | `false` | Não grava no histórico |
| `-a, --all` | `false` | Inclui vagas já vistas no relatório |
| `--csv-delimiter <c>` | `,` | Delimitador do CSV (`;`, `tab`…) |
| `--github-repos <lista>` | repositórios BR | `owner/repo` separados por vírgula |
| `--timeout <ms>` | `15000` | Timeout por requisição |
| `--time-zone <tz>` | `America/Sao_Paulo` | Fuso das datas nos relatórios |

### Variáveis de ambiente

| Variável | Uso |
| --- | --- |
| `JOB_HUNTER_DB` | Caminho padrão do banco SQLite |
| `JOB_HUNTER_OUTPUT` | Pasta padrão dos relatórios |
| `JOB_HUNTER_HOURS` | Janela padrão em horas |
| `JOB_HUNTER_TZ` | Fuso horário padrão dos relatórios |
| `GITHUB_TOKEN` | Token opcional para a API do GitHub (limite sobe de 60 para 5.000 req/h) |
| `HTTPS_PROXY` / `NO_PROXY` | Proxy HTTP(S), se necessário |

### Código de saída

- `0`: execução concluída (mesmo que alguma fonte tenha falhado);
- `1`: todas as fontes falharam ou erro inesperado;
- `130`: interrompido com Ctrl+C.

## Docker

```bash
# Imagem de runtime (multi-stage, usuário não-root)
docker build -t job-hunter-cli .

# Rodar os testes dentro da imagem
docker build --target test -t job-hunter-cli:test .

# Executar persistindo histórico e relatórios em pastas do host.
# --user faz o container gravar com o seu usuário (evita "unable to open database file").
mkdir -p data output
docker run --rm --user "$(id -u):$(id -g)" \
  -v "$PWD/data:/app/data" \
  -v "$PWD/output:/app/output" \
  job-hunter-cli search --hours 24

# Alternativa sem --user: volumes nomeados (o Docker já cria com o dono correto)
docker run --rm -v job-hunter-data:/app/data -v job-hunter-output:/app/output job-hunter-cli
```

> A imagem roda como usuário não-root (`node`, uid 1000). Com bind mounts, use `--user`;
> sem ele, pastas do host criadas pelo Docker pertencem ao root e o container não consegue
> gravar nelas.

O `ENTRYPOINT` é a CLI, então qualquer subcomando funciona: `docker run --rm job-hunter-cli sources`.

## Agendamento (exemplo com cron)

Rodar todo dia às 8h e às 18h:

```cron
0 8,18 * * * cd /caminho/job-hunter-cli && /usr/bin/node dist/cli.js search --hours 24 >> output/cron.log 2>&1
```

## Desenvolvimento

```bash
npm run typecheck      # tsc --noEmit (código + testes)
npm test               # Vitest
npm run test:coverage  # cobertura (v8)
npm run build          # compila para dist/
npm run check          # typecheck + testes + build
```

Os testes não acessam a internet: as fontes são exercitadas com fixtures reais em
`test/fixtures/` e um `HttpClient` falso; o cliente HTTP é testado contra um servidor
local; o SQLite usa banco em memória ou em diretório temporário.

### Estrutura

```text
src/
├── cli.ts              # entrypoint (bin)
├── cli/program.ts      # comandos e opções (commander)
├── pipeline.ts         # coleta → deduplica → filtra → histórico → relatórios
├── filters.ts          # estágio, área, localização e recência
├── http.ts             # cliente HTTP (undici) com timeout, retry e proxy
├── sources/            # arbeitnow, remotive, github, rss (WWR), programathor
├── storage/database.ts # histórico em SQLite (better-sqlite3)
├── reports/            # markdown e csv
└── utils/text.ts       # normalização, HTML→texto, fingerprint
test/                   # Vitest + fixtures
```

### Adicionando uma fonte

1. Crie `src/sources/<nome>.ts` exportando uma função que retorna `JobSource`
   (use `buildJob` de `sources/shared.ts` para normalizar).
2. Adicione o id em `SOURCE_IDS` (`src/types.ts`), o rótulo em `SOURCE_LABELS`
   (`src/reports/format.ts`) e registre em `createAllSources` (`src/sources/index.ts`).
3. Adicione uma fixture e testes em `test/sources.test.ts`.

## Limitações conhecidas

- O scraping do ProgramaThor depende do HTML do site; se o layout mudar, a CLI avisa
  (“nenhuma vaga encontrada… o layout pode ter mudado”) e as demais fontes seguem normalmente.
- Vagas remotas podem ter restrição de país (ex.: “USA only”); a coluna **Local** do
  relatório mostra a região informada pela fonte.
- Respeite os termos de uso de cada fonte e evite rodar a busca com frequência excessiva.
