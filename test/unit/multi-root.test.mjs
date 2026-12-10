/**
 * Multi-root workspace registrations as an external-root source.
 *
 * `parseStoredRoots` is pure and asserted directly; resolution runs against real
 * temp directories, real `git init` fixtures and a real store file under a
 * throwaway `DSH_HOME`, with the same git runner the host builds. The trust
 * rules mirrored from the registry — `recordedPath` identity, a `.git` entry, a
 * work-tree top outside the cwd — are each pinned by one case.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import './_tmp-ceiling.mjs'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFsDeps } from '../../lib/host/fs-deps.js'
import { multiRootExternalRoots, multiRootStorePath, parseStoredRoots } from '../../lib/host/multi-root.js'
import { gitRunner, runGit } from './_git-fixture.mjs'

const runner = gitRunner()

/** `git rev-parse --show-toplevel` in `dir`; false when git rejects the directory. */
async function toplevel(dir) {
  const res = await runner.run(['git', 'rev-parse', '--show-toplevel'], { cwd: dir })
  if (res.exitCode !== 0) return false
  return realpathSync.native(res.stdout.trim())
}

const fs = createFsDeps()
const previousHome = process.env.DSH_HOME
let tmp
let home
let hub

before(async () => {
  tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'gp-multiroot-')))
  home = join(tmp, 'home')
  hub = join(tmp, 'hub')
  mkdirSync(join(home, 'storages'), { recursive: true })
  mkdirSync(hub, { recursive: true })
  for (const name of ['api', 'web', 'plain']) mkdirSync(join(tmp, name), { recursive: true })
  for (const name of ['api', 'web']) {
    await runGit(join(tmp, name), ['init', '-q'])
    await runGit(join(tmp, name), ['config', 'user.email', 't@t.co'])
    await runGit(join(tmp, name), ['config', 'user.name', 'Tester'])
    await runGit(join(tmp, name), ['commit', '--allow-empty', '-qm', 'init'])
  }
  // A repository inside the hub: the scan already owns it, so a registration
  // must not duplicate the row.
  mkdirSync(join(hub, 'inner'), { recursive: true })
  await runGit(join(hub, 'inner'), ['init', '-q'])
  process.env.DSH_HOME = home
})

after(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  rmSync(tmp, { recursive: true, force: true })
})

/** Write a store document keyed by the hub's realpath. */
function writeStore(roots) {
  writeFileSync(
    multiRootStorePath(),
    JSON.stringify({
      unit: { name: 'multi_root_workspace', version: 1 },
      global: null,
      tables: { roots: { [realpathSync.native(hub)]: { roots } } },
    }),
  )
}

function registration(path, extra = {}) {
  return { id: 'r1', path, recordedPath: path, aliasId: 'alias', skillsEnabled: true, addedAt: '2026-01-01T00:00:00.000Z', ...extra }
}

test('parseStoredRoots reads the table entry for one primary root', () => {
  const text = JSON.stringify({ tables: { roots: { '/a': { roots: [{ path: '/x' }] } } } })
  assert.deepEqual(parseStoredRoots(text, '/a'), [{ path: '/x' }])
})

test('parseStoredRoots answers empty for anything it cannot read', () => {
  for (const text of ['', 'not json', 'null', '[]', '{}', '{"tables":null}', '{"tables":{"roots":[]}}', '{"tables":{"roots":{"/a":7}}}']) {
    assert.deepEqual(parseStoredRoots(text, '/a'), [], text)
  }
  assert.deepEqual(parseStoredRoots('{"tables":{"roots":{"/a":{"roots":[]}}}}', '/other'), [])
})

test('a registered repository outside the cwd becomes an external root', async () => {
  writeStore([registration(join(tmp, 'api'))])
  const roots = await multiRootExternalRoots(fs, toplevel, hub)
  assert.equal(roots.length, 1)
  assert.equal(roots[0].path, '../api')
  assert.equal(roots[0].root, realpathSync.native(join(tmp, 'api')))
  assert.equal(roots[0].name, 'api')
  assert.equal(roots[0].label, 'alias')
})

test('the alias is optional and the row falls back to the directory name', async () => {
  writeStore([registration(join(tmp, 'api'), { aliasId: '  ' })])
  const roots = await multiRootExternalRoots(fs, toplevel, hub)
  assert.equal(roots.length, 1)
  assert.equal(roots[0].label, undefined)
})

test('a registration inside the cwd, a plain directory and a subdirectory are all refused', async () => {
  writeStore([
    registration(join(hub, 'inner')),
    registration(join(tmp, 'plain')),
    registration(join(tmp, 'api', 'nested')),
  ])
  assert.deepEqual(await multiRootExternalRoots(fs, toplevel, hub), [])
})

test('a registration whose path no longer resolves to what was recorded is refused', async () => {
  writeStore([registration(join(tmp, 'api'), { recordedPath: join(tmp, 'web') })])
  assert.deepEqual(await multiRootExternalRoots(fs, toplevel, hub), [])
})

test('a withheld registration is not listed', async () => {
  writeStore([registration(join(tmp, 'api'), { withheld: true })])
  assert.deepEqual(await multiRootExternalRoots(fs, toplevel, hub), [])
})

test('an unreadable or absent store yields no roots instead of failing', async () => {
  rmSync(multiRootStorePath(), { force: true })
  assert.deepEqual(await multiRootExternalRoots(fs, toplevel, hub), [])
  mkdirSync(multiRootStorePath(), { recursive: true })
  assert.deepEqual(await multiRootExternalRoots(fs, toplevel, hub), [])
  rmSync(multiRootStorePath(), { recursive: true, force: true })
})

test('duplicate registrations collapse to one row, sorted by relative path', async () => {
  writeStore([registration(join(tmp, 'web')), registration(join(tmp, 'api')), registration(join(tmp, 'api'), { id: 'r2' })])
  const roots = await multiRootExternalRoots(fs, toplevel, hub)
  assert.deepEqual(roots.map((root) => root.path), ['../api', '../web'])
})
