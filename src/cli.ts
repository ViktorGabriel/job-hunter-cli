#!/usr/bin/env node
import { main } from './cli/program.js';

const controller = new AbortController();
process.once('SIGINT', () => {
  process.stderr.write('\nInterrompido pelo usuário.\n');
  controller.abort();
  process.exitCode = 130;
});

main(process.argv, { signal: controller.signal })
  .then((code) => {
    if (code !== 0) process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`Erro: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
