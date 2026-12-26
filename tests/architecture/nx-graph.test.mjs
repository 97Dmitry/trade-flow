import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { check, required } from '../../tools/architecture/check.mjs';

function verify(graph, edges) {
  const projects = new Map();
  for (const root of required) {
    const matches = Object.values(graph.nodes).filter((node) => node.data.root === root);
    assert.equal(matches.length, 1, `${root}: нужен один проект Nx`);
    const [project] = matches;
    const id = root.split('/').at(-1);
    projects.set(id, project.name);
    const role = root.startsWith('apps/')
      ? 'app'
      : id === 'contracts'
        ? 'contract'
        : id === 'platform'
          ? 'platform'
          : 'context';
    const tags = project.data.tags.filter((tag) => /^(scope|type):/.test(tag));
    assert.deepEqual(tags.sort(), [`scope:${id}`, `type:${role}`], `${root}: теги Nx`);
  }
  for (const [id, name] of projects) {
    const expected = new Set(edges.get(id).map(({ to }) => projects.get(to)));
    if (id === 'web') expected.add(projects.get('contracts'));
    const actual = new Set(
      graph.dependencies[name]
        .filter(({ target }) => graph.nodes[target])
        .map(({ target }) => target),
    );
    assert.deepEqual(
      actual,
      expected,
      `${name}: зависимости Nx должны совпадать с импортами и манифестами`,
    );
  }
}

test('свежий граф Nx: все проекты, теги и зависимости, включая web → contracts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tf-nx-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'graph.json');
  const result = spawnSync('node_modules/.bin/nx', ['graph', `--file=${output}`], {
    encoding: 'utf8',
    timeout: 90000,
    env: {
      ...process.env,
      NX_DAEMON: 'false',
      NX_NO_CLOUD: 'true',
      NX_WORKSPACE_DATA_DIRECTORY: join(dir, 'workspace-data'),
      NX_CACHE_DIRECTORY: join(dir, 'cache'),
    },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const { graph } = JSON.parse(readFileSync(output, 'utf8'));
  const { edges, errors } = check();
  assert.deepEqual(errors, []);
  verify(graph, edges);
  const web = Object.values(graph.nodes).find((node) => node.data.root === 'apps/web');
  const missing = { ...graph.dependencies, [web.name]: [] };
  assert.throws(() => verify({ ...graph, dependencies: missing }, edges), /зависимости Nx/);
  const untagged = { ...web, data: { ...web.data, tags: ['scope:web'] } };
  const nodes = { ...graph.nodes, [web.name]: untagged };
  assert.throws(() => verify({ ...graph, nodes }, edges), /apps\/web: теги Nx/);
});
