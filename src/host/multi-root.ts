/**
 * Additional workspace roots registered by the DSH multi-root workspace plugin
 * (`@dsh-electron/dsh-plugin-multi-root-workspace`).
 *
 * That plugin widens the sandbox to N extra directories per session, but it
 * publishes them only to its own services. The panel's allow-list (the
 * `.code-workspace` file, ADR-0030) knows nothing about them, so a hub session
 * whose repositories were added with `/workspace-folders` shows an empty
 * switcher even though the sandbox already grants those directories. This
 * module reads the same store the registry writes and turns its rows into
 * external roots, so one registration is visible in both places.
 *
 * The store is a private JSON document (`$DSH_HOME/storages/
 * multi_root_workspace.json`, domain `multi_root_workspace`, table `roots`). It
 * is read, never written, and nothing in it is trusted: a row must still name
 * the directory it was registered for (`recordedPath`, the registry's own
 * redirect guard, mirrored here), carry a `.git` entry, sit outside the cwd,
 * and survive `git rev-parse --show-toplevel` equalling the directory itself —
 * exactly the checks a `.code-workspace` folder passes, through the same
 * resolver. A missing, unreadable or foreign store simply yields no roots, so
 * the panel behaves unchanged without the multi-root bundle installed.
 */
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { samePath } from './repos.js'
import {
  CODE_WORKSPACE_MAX_BYTES,
  CODE_WORKSPACE_MAX_ROOTS,
  resolveFolder,
  type CodeWorkspaceFs,
  type ExternalRoot,
} from './code-workspace.js'

/** One stored registration, as far as this module reads it. */
interface StoredRoot {
  readonly path?: unknown
  readonly recordedPath?: unknown
  readonly aliasId?: unknown
  readonly withheld?: unknown
}

/** Where the registry keeps its document: `dshHomePath('storages')` plus the
 * domain's file name. `DSH_HOME` is how the host itself resolves the home, so
 * a custom home is followed instead of guessed. */
export function multiRootStorePath(): string {
  const home = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(home, 'storages', 'multi_root_workspace.json')
}

/**
 * The registrations stored for one primary root.
 *
 * Keyed by the primary root exactly as the registry persisted it; the caller
 * passes the canonical cwd, which is what the registry stores. An unparsable
 * document, an absent table or a missing key all mean "nothing registered" —
 * this source is additive, so none of them is worth failing a snapshot over.
 */
export function parseStoredRoots(text: string, cwdReal: string): readonly StoredRoot[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return []
  const tables = (parsed as { tables?: unknown }).tables
  if (tables === null || typeof tables !== 'object' || Array.isArray(tables)) return []
  const roots = (tables as { roots?: unknown }).roots
  if (roots === null || typeof roots !== 'object' || Array.isArray(roots)) return []
  const record = (roots as Record<string, unknown>)[cwdReal]
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return []
  const list = (record as { roots?: unknown }).roots
  return Array.isArray(list) ? (list as readonly StoredRoot[]) : []
}

/**
 * Resolve the registry's rows for `cwd` into external roots.
 *
 * `toplevel` is the host's `git rev-parse --show-toplevel` probe, shared with
 * the `.code-workspace` scan so both sources certify a root the same way.
 */
export async function multiRootExternalRoots(
  fs: CodeWorkspaceFs,
  toplevel: (dir: string) => Promise<string | false | null>,
  cwd: string,
  signal?: AbortSignal,
): Promise<readonly ExternalRoot[]> {
  signal?.throwIfAborted()
  const cwdReal = await fs.realpath(cwd).catch(() => cwd)
  signal?.throwIfAborted()
  let text: string
  try {
    const raw = await fs.readFile(multiRootStorePath())
    if (raw.byteLength > CODE_WORKSPACE_MAX_BYTES) return []
    text = Buffer.from(raw).toString('utf8')
  } catch {
    // No store, no read permission, a directory in its place: the multi-root
    // bundle is simply not part of this composition.
    return []
  }
  signal?.throwIfAborted()
  const out: ExternalRoot[] = []
  const seen = new Set<string>()
  for (const entry of parseStoredRoots(text, cwdReal)) {
    if (out.length >= CODE_WORKSPACE_MAX_ROOTS) break
    signal?.throwIfAborted()
    // A withheld registration is one the registry stopped granting (moved,
    // missing, or invalid); listing it would advertise a row the door refuses.
    if (entry.withheld === true) continue
    // `path` is where the registration resolves today and `recordedPath` is
    // what was granted; the guard below is the registry's own — the two must
    // still agree. Falling back to `recordedPath` keeps a record written before
    // the field existed usable.
    const recorded = typeof entry.recordedPath === 'string' && entry.recordedPath !== '' ? entry.recordedPath : undefined
    const current = typeof entry.path === 'string' && entry.path !== '' ? entry.path : recorded
    if (current === undefined) continue
    const label = typeof entry.aliasId === 'string' && entry.aliasId.trim() !== '' ? entry.aliasId.trim() : undefined
    const root = await resolveFolder(fs, toplevel, cwdReal, dirname(current), {
      path: current,
      ...(label !== undefined ? { label } : {}),
    }, signal)
    if (root === null || root === false) continue
    if (recorded !== undefined && !samePath(root.root, recorded)) continue
    const identity = process.platform === 'win32' ? root.root.toLowerCase() : root.root
    if (seen.has(identity)) continue
    seen.add(identity)
    out.push(root)
  }
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return out
}
