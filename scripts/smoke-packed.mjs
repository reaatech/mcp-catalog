import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = process.env.RUNNER_TEMP ?? path.resolve(root, '..', '.work');
await mkdir(scratch, { recursive: true });
const temporary = await mkdtemp(path.join(scratch, 'mcp-catalog-packed-'));
const packages = [
  '@reaatech/mcp-catalog-shared',
  '@reaatech/mcp-catalog-api',
  '@reaatech/mcp-catalog-mcp-server',
  '@reaatech/mcp-catalog-web',
];
const run = (command, args, options = {}) =>
  execFileSync(command, args, { encoding: 'utf8', ...options });

try {
  for (const name of packages) {
    run('pnpm', ['--filter', name, 'pack', '--pack-destination', temporary], {
      cwd: root,
      stdio: 'inherit',
    });
  }
  const archives = (await readdir(temporary))
    .filter((file) => file.endsWith('.tgz'))
    .map((file) => path.join(temporary, file));
  assert.equal(archives.length, packages.length);

  const webArchive = archives.find((file) => file.includes('mcp-catalog-web'));
  const mcpArchive = archives.find((file) => file.includes('mcp-catalog-mcp-server'));
  assert(run('tar', ['-tf', webArchive]).includes('package/dist/index.html'));
  assert(run('tar', ['-tf', mcpArchive]).includes('package/dist/index.js'));

  const consumer = path.join(temporary, 'consumer');
  await mkdir(consumer);
  await writeFile(
    path.join(consumer, 'package.json'),
    JSON.stringify({ private: true, type: 'module' }),
  );
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...archives], {
    cwd: consumer,
    stdio: 'inherit',
  });

  await writeFile(
    path.join(consumer, 'esm.mjs'),
    `import assert from 'node:assert/strict';
import { createServerSchema } from '@reaatech/mcp-catalog-shared';
import { buildApp } from '@reaatech/mcp-catalog-api';
assert.equal(createServerSchema.safeParse({ name: 'example', url: 'https://example.com' }).success, true);
assert.equal(typeof buildApp, 'function');
console.log('esm ok');
`,
  );
  run('node', ['esm.mjs'], {
    cwd: consumer,
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
      JWT_SECRET: 'test-only-jwt-secret-with-at-least-32-characters',
    },
  });

  await writeFile(
    path.join(consumer, 'cjs.cjs'),
    `const assert = require('node:assert/strict');
const shared = require('@reaatech/mcp-catalog-shared');
assert.equal(typeof shared.createServerSchema.safeParse, 'function');
console.log('cjs ok');
`,
  );
  run('node', ['cjs.cjs'], { cwd: consumer, stdio: 'inherit' });

  const typesFile = path.join(consumer, 'types.ts');
  await writeFile(
    typesFile,
    `import { createServerSchema, type CreateServerInput } from '@reaatech/mcp-catalog-shared';
import { buildApp } from '@reaatech/mcp-catalog-api';
const input: CreateServerInput = { name: 'typed', url: 'https://example.com', healthCheckInterval: 60 };
void createServerSchema.parse(input);
void buildApp;
`,
  );
  run(
    'pnpm',
    [
      'exec',
      'tsc',
      '--ignoreConfig',
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      '--module',
      'nodenext',
      '--moduleResolution',
      'nodenext',
      '--target',
      'es2022',
      typesFile,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  console.log('types ok');
  console.log('Packed packages verified.');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
