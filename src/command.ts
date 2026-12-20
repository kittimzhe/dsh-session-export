/**
 * `/transcript` command grammar and execution.
 *
 * Grammar (command-owned, per dsh-commands: consumers own their grammar):
 *   /transcript [path] [--id <sessionId>] [--out <path…>]
 *               [--json] [--jsonl] [--md] [--html] [--full]
 *               [--last <duration>] [--last-turns <n>] [--turn <n>] [--turns <a>:<b>]
 *               [--query <phrase>] [--errors-only] [--mask] [--mask-hash]
 *               [--manifest] [--reproducible]
 */
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-session-query'
import type {
  SessionEventSearchPage,
  SessionEventSearchRequest,
  SessionSearchCursor,
  SessionSearchExecContext,
} from '@deepseek-ai/dsh-session-query'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId, isAppendSurfaceEvent, deriveEventMessage } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import type { Message } from '@deepseek-ai/dsh-llm'
import { applyRetention, describeRetention } from './retention.ts'
import { applyContract, checkFormats, checkPinnedDir, describeContract, type Contract, type ExportFormat } from './contract.ts'
import type { LogOnlyLine, LineageInfo, LineageNode, RenderInput, TranscriptEntry, TranscriptTotals } from './types.ts'
import { renderMarkdown } from './render/markdown.ts'
import { renderJson } from './render/json.ts'
import { renderJsonl } from './render/jsonl.ts'
import { renderHtml } from './render/html.ts'
import { computeStats } from './stats.ts'
import { maskEntries } from './mask.ts'
import { buildManifest, describeArtifact, renderManifest } from './manifest.ts'
import type { ExportManifest } from './manifest.ts'
import type { PricingConfig } from './types.ts'
import { parseDurationBound } from './util/duration.ts'
import { atomicWriteFile } from './util/atomicWrite.ts'
import { VERSION } from './version.ts'

export const USAGE =
  'Usage: /transcript [path] [--id <sessionId>] [--out <path>] [--json] [--jsonl] [--md] [--html] [--full] [--last <duration>] [--last-turns <n>] [--turn <n>] [--turns <a>:<b>] [--errors-only] [--query <phrase>] [--mask] [--mask-hash] [--manifest] [--reproducible]'

/** Turn selection: the last N turns, or a 1-based inclusive turn range. */
export type TurnSelection =
  | { readonly kind: 'last'; readonly n: number }
  | { readonly kind: 'range'; readonly from: number; readonly to: number }

export interface TranscriptArgs {
  readonly sessionId?: string
  readonly outPath?: string
  readonly json: boolean
  readonly md: boolean
  readonly html: boolean
  readonly full: boolean
  /** `--jsonl`: emit a JSONL evidence slice (one entry per line) alongside the other formats. */
  readonly jsonl?: boolean
  /** `--query <phrase>`: intersect the entry set with upstream FTS hits for this phrase (phrase takes the rest of the line). */
  readonly query?: string
  /** Epoch-millisecond lower bound from `--last`. */
  readonly since?: number
  /** 1-based turn selection from `--last-turns` / `--turn` / `--turns`. */
  readonly turns?: TurnSelection
  /** `--reproducible`: pin generation timestamps and default artifact names to epoch zero. */
  readonly reproducible?: boolean
  readonly errorsOnly: boolean
  readonly mask: boolean
  /** `--mask-hash`: redact with deterministic digests instead of placeholders. */
  readonly maskHash: boolean
  /** `--manifest`: write a `.manifest.json` sidecar with per-artifact sha256. */
  readonly manifest: boolean
}

/** Raw text after the token at `index` in `tokens` (split from `trimmed`). */
function restAfterToken(trimmed: string, tokens: readonly string[], index: number): string {
  let cursor = 0
  for (let i = 0; i <= index; i += 1) {
    const token = tokens[i] as string
    const found = trimmed.indexOf(token, cursor)
    if (found < 0) return ''
    cursor = found + token.length
  }
  return trimmed.slice(cursor).trim()
}

/** Parse raw command input; returns args or a usage-error string. */
export function parseTranscriptArgs(rawInput: string): TranscriptArgs | string {
  const trimmed = rawInput.trim()
  if (trimmed.length === 0) return { json: false, md: true, html: false, full: false, errorsOnly: false, mask: false, maskHash: false, manifest: false }
  const tokens = trimmed.split(/\s+/)
  const args: {
    sessionId?: string
    outPath?: string
    json: boolean
    md: boolean
    html: boolean
    full: boolean
    jsonl?: boolean
    query?: string
    since?: number
    turns?: TurnSelection
    reproducible?: boolean
    errorsOnly: boolean
    mask: boolean
    maskHash: boolean
    manifest: boolean
  } = {
    json: false,
    md: false,
    html: false,
    full: false,
    errorsOnly: false,
    mask: false,
    maskHash: false,
    manifest: false,
  }
  let positional: string | undefined
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i]
    if (token === undefined) break
    if (token === '--id') {
      const value = tokens[i + 1]
      if (value === undefined || value.startsWith('--')) return `--id requires a session id value.\n${USAGE}`
      if (args.sessionId !== undefined) return `--id may be given only once.\n${USAGE}`
      args.sessionId = value
      i += 2
      continue
    }
    if (token === '--out') {
      if (args.outPath !== undefined) return `--out may be given only once.\n${USAGE}`
      // Paths may contain spaces; take following tokens until the next flag so
      // `/transcript --out out.md --html` writes out.md instead of treating
      // "--html" as part of the path.
      let end = i + 1
      while (end < tokens.length && !(tokens[end] as string).startsWith('--')) end += 1
      const value = tokens.slice(i + 1, end).join(' ')
      if (value.length === 0) return `--out requires a path value.\n${USAGE}`
      args.outPath = value
      i = end
      continue
    }
    if (token === '--json') {
      args.json = true
      i += 1
      continue
    }
    if (token === '--jsonl') {
      args.jsonl = true
      i += 1
      continue
    }
    if (token === '--query') {
      // The phrase takes the rest of the line, so multi-word queries work
      // without a quoting layer; --query must therefore come after every other
      // flag. Locate the phrase from the token position: a path like
      // `/tmp/--query-notes.md` earlier on the line must not shift the slice.
      const rest = restAfterToken(trimmed, tokens, i)
      if (rest.length === 0) return `--query requires a search phrase.\n${USAGE}`
      args.query = rest
      break
    }
    if (token === '--md') {
      args.md = true
      i += 1
      continue
    }
    if (token === '--full') {
      args.full = true
      i += 1
      continue
    }
    if (token === '--html') {
      args.html = true
      i += 1
      continue
    }
    if (token === '--mask') {
      args.mask = true
      i += 1
      continue
    }
    if (token === '--mask-hash') {
      args.mask = true
      args.maskHash = true
      i += 1
      continue
    }
    if (token === '--manifest') {
      args.manifest = true
      i += 1
      continue
    }
    if (token === '--reproducible') {
      args.reproducible = true
      i += 1
      continue
    }
    if (token === '--errors-only') {
      args.errorsOnly = true
      i += 1
      continue
    }
    if (token === '--last') {
      const value = tokens[i + 1]
      if (value === undefined || value.startsWith('--')) return `--last requires a duration (e.g. 30m, 12h, 7d).\n${USAGE}`
      const bound = parseDurationBound(value)
      if (bound === null) return `--last expects a duration like 30m, 12h, or 7d.\n${USAGE}`
      args.since = bound
      i += 2
      continue
    }
    if (token === '--last-turn' || token === '--last-turns') {
      const value = tokens[i + 1]
      if (value === undefined || value.startsWith('--')) return `${token} requires a positive integer (e.g. ${token === '--last-turn' ? '3' : '3'}).\n${USAGE}`
      const n = Number(value)
      if (!Number.isInteger(n) || n < 1) return `${token} expects a positive integer.\n${USAGE}`
      if (args.turns !== undefined) return `Only one of --last-turns / --turn / --turns may be given.\n${USAGE}`
      args.turns = { kind: 'last', n }
      i += 2
      continue
    }
    if (token === '--turn') {
      const value = tokens[i + 1]
      if (value === undefined || value.startsWith('--')) return `--turn requires a positive integer (e.g. 42).\n${USAGE}`
      const n = Number(value)
      if (!Number.isInteger(n) || n < 1) return `--turn expects a positive integer.\n${USAGE}`
      if (args.turns !== undefined) return `Only one of --last-turns / --turn / --turns may be given.\n${USAGE}`
      args.turns = { kind: 'range', from: n, to: n }
      i += 2
      continue
    }
    if (token === '--turns') {
      const value = tokens[i + 1]
      if (value === undefined || value.startsWith('--')) return `--turns requires an inclusive range (e.g. 40:42).\n${USAGE}`
      const match = /^([0-9]+):([0-9]+)$/.exec(value)
      if (match === null) return `--turns expects an inclusive range like 40:42.\n${USAGE}`
      const from = Number(match[1])
      const to = Number(match[2])
      if (from < 1 || to < 1) return `--turns bounds must be positive integers.\n${USAGE}`
      if (from > to) return `--turns lower bound must not exceed the upper bound.\n${USAGE}`
      if (args.turns !== undefined) return `Only one of --last-turns / --turn / --turns may be given.\n${USAGE}`
      args.turns = { kind: 'range', from, to }
      i += 2
      continue
    }
    if (token.startsWith('--')) return `Unknown option: ${token}\n${USAGE}`
    if (positional !== undefined) return `Unexpected extra positional argument: ${token}\n${USAGE}`
    positional = token
    i += 1
  }
  if (args.outPath === undefined) args.outPath = positional
  if (!args.json && !args.md && !args.html && args.jsonl !== true) args.md = true
  return args
}

export function id8(id: string): string {
  // Web-profile session ids carry a 'session-' prefix; strip it so the
  // file slug keeps the meaningful uuid head instead of 'session-'.
  return id.replace(/^session-/, '').slice(0, 8)
}

export function timestampSlug(epochMs: number): string {
  const d = new Date(epochMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** Adapt append-origin surface events to renderer entries (drop nulls). */
export function buildEntries(events: readonly SessionEvent[]): TranscriptEntry[] {
  const entries: TranscriptEntry[] = []
  for (const event of events) {
    if (!isAppendSurfaceEvent(event)) continue
    const message: Message | null = deriveEventMessage(event)
    if (message === null) continue
    const data = event.data as { usage?: TranscriptEntry['usage']; error?: TranscriptEntry['error'] }
    const kind: TranscriptEntry['kind'] =
      message.role === 'assistant' ? 'assistant' : message.source.kind === 'tool' ? 'tool-result' : 'user'
    entries.push({
      seq: event.seq,
      time: event.time,
      kind,
      message,
      ...(event.type === 'assistant/message' && data.usage !== undefined ? { usage: data.usage } : {}),
      ...(event.type === 'tool/result' && data.error !== undefined ? { error: data.error } : {}),
    })
  }
  return entries
}

const LOG_ONLY_SUMMARY_TYPES = new Set(['command/run', 'command/done', 'compaction/start', 'compaction/end'])

/** Summarize log-only events for the --full appendix. */
export function buildLogOnly(events: readonly SessionEvent[]): LogOnlyLine[] {
  const lines: LogOnlyLine[] = []
  for (const event of events) {
    if (!LOG_ONLY_SUMMARY_TYPES.has(event.type)) continue
    const data = event.data as { name?: string; kind?: string; text?: string }
    let summary: string | undefined
    if (event.type === 'command/run' && typeof data.name === 'string') summary = `/${data.name}`
    if (event.type === 'command/done' && typeof data.kind === 'string') summary = `/${String((data as { name?: string }).name ?? '')} → ${data.kind}`.trim()
    if (event.type === 'command/done' && typeof data.text === 'string' && data.text.length > 0) {
      summary = `${summary ?? ''} — ${data.text.slice(0, 80)}`.trim()
    }
    lines.push({ seq: event.seq, time: event.time, type: event.type, ...(summary !== undefined ? { summary } : {}) })
  }
  return lines
}

/** Result of applying a turn selection to transcript entries. */
export interface TurnSlice {
  readonly entries: TranscriptEntry[]
  /** 1-based inclusive range actually kept (after clamping). */
  readonly fromTurn: number
  readonly toTurn: number
  /** Total turns found in the input. */
  readonly totalTurns: number
}

/**
 * Select conversation turns by 1-based index. A turn starts at each user
 * message and runs until the next user message; a trailing incomplete turn
 * (user message with no reply yet) still counts. Entries before the first
 * user message belong to no turn and are never selected. Ranges past the
 * last turn are clamped; a selection that matches nothing is an error.
 */
export function selectTurns(entries: readonly TranscriptEntry[], selection: TurnSelection): TurnSlice | string {
  const starts: number[] = []
  entries.forEach((entry, index) => {
    if (entry.kind === 'user') starts.push(index)
  })
  const totalTurns = starts.length
  if (totalTurns === 0) return 'No conversation turns found: this session has no user messages.'
  let fromTurn: number
  let toTurn: number
  if (selection.kind === 'last') {
    toTurn = totalTurns
    fromTurn = Math.max(1, totalTurns - selection.n + 1)
  } else {
    fromTurn = selection.from
    toTurn = Math.min(selection.to, totalTurns)
  }
  if (fromTurn > totalTurns) {
    return `Turn ${fromTurn} is out of range: this session has ${totalTurns} turn${totalTurns === 1 ? '' : 's'}.`
  }
  const startIndex = starts[fromTurn - 1] as number
  const endIndex = toTurn < totalTurns ? (starts[toTurn] as number) : entries.length
  return {
    entries: entries.slice(startIndex, endIndex),
    fromTurn,
    toTurn,
    totalTurns,
  }
}

export function buildTotals(entries: readonly TranscriptEntry[]): TranscriptTotals {
  let toolCalls = 0
  let inputTokens = 0
  let outputTokens = 0
  for (const entry of entries) {
    if (entry.message.role === 'assistant') {
      for (const block of entry.message.content) {
        if (block.type === 'tool-call') toolCalls += 1
      }
      if (entry.usage !== undefined) {
        inputTokens += entry.usage.inputTokens
        outputTokens += entry.usage.outputTokens
      }
    }
  }
  return { messages: entries.length, toolCalls, inputTokens, outputTokens }
}

function toLineageNode(node: { session: { header: SessionHeader }; descendants: unknown[] }): LineageNode {
  const children = Array.isArray(node.descendants) ? (node.descendants as Array<{ session: { header: SessionHeader }; descendants: unknown[] }>) : []
  return {
    id: node.session.header.id,
    createdAt: node.session.header.createdAt,
    ...(node.session.header.origin !== undefined ? { origin: node.session.header.origin } : {}),
    children: children.map(toLineageNode),
  }
}

/** The slice of a sessionQuery trace both the command and the tool consume. */
export interface SessionTraceLike {
  ancestors: Array<{ header: SessionHeader }>
  descendants: unknown[]
}

/**
 * The ctx.sessionQuery slice `/transcript` consumes, declared structurally
 * (like dsh-session-recall's RecallQueryEngine) so minimal test engines
 * typecheck. `searchEvents` is deliberately OPTIONAL: full-text search
 * exists only when a search-capable backend (e.g. dsh-session-query-sqlite)
 * is composed behind ctx.sessionQuery, so --query probes it at runtime with
 * `typeof engine.searchEvents === 'function'` before use.
 */
export interface TranscriptQueryEngine {
  readSession(sessionId: SessionId): Promise<{ session: SessionHeader; events: SessionEvent[] }>
  traceSession(sessionId: SessionId): Promise<SessionTraceLike>
  /** Within-session full-text search; present only on FTS-capable backends. */
  searchEvents?(
    request: SessionEventSearchRequest,
    exec?: SessionSearchExecContext,
  ): Promise<SessionEventSearchPage>
}

/** Safety valve for searchEvents cursor pagination: give up loudly instead of looping forever. */
const QUERY_MAX_PAGES = 1000

/** Fold a trace into render lineage (shared by /transcript and the export tool). */
export function toLineageInfo(trace: SessionTraceLike): LineageInfo {
  return {
    ancestors: trace.ancestors.map((record) => ({
      id: record.header.id,
      createdAt: record.header.createdAt,
      ...(record.header.origin !== undefined ? { origin: record.header.origin } : {}),
    })),
    descendants: (trace.descendants as Array<{ session: { header: SessionHeader }; descendants: unknown[] }>).map(toLineageNode),
  }
}

/** Standard artifact base path (no extension): <dir>/dsh-transcripts/transcript-<id8>-<timestamp>. */
export function transcriptBasePath(baseDir: string, sessionIdRaw: string, epochMs?: number): string {
  // A pinned epoch must not acquire the host's local time zone in manifest paths.
  // Ordinary exports retain the existing local-time filename convention.
  const slug = epochMs === 0 ? '19700101-000000' : timestampSlug(epochMs ?? Date.now())
  return `${baseDir}/dsh-transcripts/transcript-${id8(sessionIdRaw)}-${slug}`
}

/** Assemble the evidence manifest for one run's artifacts (shared by command and tool). */
export function buildSessionManifest(input: {
  createdAt: number
  session: SessionHeader
  scope: {
    entries: number
    errorsOnly: boolean
    since?: number
    turns?: string
    query?: string
    queryHits?: number
    full: boolean
  }
  mask: { mode: 'off' | 'mask' | 'hash' }
  outputs: ReadonlyArray<{ path: string; content: string }>
}): ExportManifest {
  return buildManifest({
    generator: GENERATOR,
    createdAt: input.createdAt,
    session: { id: input.session.id, createdAt: input.session.createdAt },
    scope: input.scope,
    mask: input.mask,
    artifacts: input.outputs.map((output) => describeArtifact(output.path, output.content)),
  })
}

export interface TranscriptConfig {
  /** Directory used when no explicit path is given. */
  readonly defaultDir?: string
  /** Character limit for rendered tool arguments. */
  readonly argCharLimit?: number
  /** Character limit for rendered tool results. */
  readonly resultCharLimit?: number
  /** Redact likely secrets in rendered output (default false; `--mask` turns it on per run). */
  readonly mask?: boolean
  /** Replacement mode when masking: fixed placeholders (`mask`, default) or deterministic digests (`hash`). */
  readonly maskMode?: 'mask' | 'hash'
  /** Write a `.manifest.json` sidecar with per-artifact sha256 (default false; `--manifest` turns it on per run). */
  readonly manifest?: boolean
  /** Register the model-facing `transcript_export` tool (default false — the tool appears only when the deployment opts in). */
  readonly exposeTool?: boolean
  /** UI label language for the HTML report (default 'en'). */
  readonly lang?: 'en' | 'zh'
  /** Extra masking regex sources applied alongside the built-in rules. */
  readonly maskPatterns?: readonly string[]
  /** Token price table; cost rows appear only when both rates are set. */
  readonly pricing?: PricingConfig
  /** Delete generated artifacts older than this many days after each export. */
  readonly retentionDays?: number
  /** Keep at most this many artifacts per output directory. */
  readonly retentionMaxFiles?: number
  /** Team-pinned output constraints; the model cannot weaken these per run. */
  readonly contract?: Contract
}

/** Generator identity stamped into every artifact and manifest (kept in lockstep with package.json via src/version.ts). */
export const GENERATOR = `dsh-session-export v${VERSION}`

/** Execute the /transcript command against the session-query seam. */
export async function executeTranscript(
  ctx: Context,
  invocation: CommandInvocation,
  config?: TranscriptConfig,
): Promise<CommandResult> {
  const parsed = parseTranscriptArgs(invocation.rawInput)
  if (typeof parsed === 'string') return { kind: 'error', text: parsed }
  const args = applyContract(config?.contract ?? {}, parsed)

  // --query capability probe, before any I/O: only FTS-capable backends
  // (e.g. dsh-session-query-sqlite) implement searchEvents. Fail fast and
  // loud instead of silently ignoring the filter.
  if (args.query !== undefined) {
    const engine: TranscriptQueryEngine = ctx.sessionQuery
    if (typeof engine.searchEvents !== 'function') {
      return {
        kind: 'error',
        text: 'The current session backend does not support content search (--query needs the FTS capability of session-query, e.g. the dsh-session-query-sqlite backend).',
      }
    }
  }

  const sessionIdRaw = args.sessionId ?? invocation.agent.session.id
  const sessionId = SessionId(String(sessionIdRaw))

  let log: { session: SessionHeader; events: SessionEvent[] }
  try {
    log = await ctx.sessionQuery.readSession(sessionId)
  } catch (error) {
    return {
      kind: 'error',
      text: `Could not read session ${id8(String(sessionIdRaw))}: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  let lineage: LineageInfo | undefined
  try {
    const trace = await ctx.sessionQuery.traceSession(sessionId)
    lineage = toLineageInfo(trace)
  } catch {
    lineage = undefined
  }

  let entries = buildEntries(log.events)

  // Turn selection: keep whole turns (user message through the entry before
  // the next user message) before other filters narrow within them.
  let turnNote: string | undefined
  if (args.turns !== undefined) {
    const slice = selectTurns(entries, args.turns)
    if (typeof slice === 'string') return { kind: 'error', text: slice }
    entries = slice.entries
    turnNote =
      slice.fromTurn === slice.toTurn
        ? `turn ${slice.fromTurn} of ${slice.totalTurns}`
        : `turns ${slice.fromTurn}-${slice.toTurn} of ${slice.totalTurns}`
  }

  // --errors-only: keep failed tool results plus a two-entry context window.
  if (args.errorsOnly) {
    const keep = new Set<number>()
    entries.forEach((entry, index) => {
      if (entry.error !== undefined) {
        for (let w = Math.max(0, index - 2); w <= Math.min(entries.length - 1, index + 2); w += 1) keep.add(w)
      }
    })
    entries = entries.filter((_, index) => keep.has(index))
  }
  // --last: keep entries at or after the duration lower bound.
  if (args.since !== undefined) {
    entries = entries.filter((entry) => entry.time >= (args.since as number))
  }

  // --query: intersect the filtered entry set with the upstream FTS hits for
  // this session. The hit set may include log-only events that never become
  // rendered entries; the intersection happens at the TranscriptEntry layer
  // and the dropped hits are counted in the filter note.
  let queryInfo: { query: string; hits: number } | undefined
  if (args.query !== undefined) {
    const engine: TranscriptQueryEngine = ctx.sessionQuery
    let seqs: Set<number>
    try {
      seqs = await collectQueryHits(engine, sessionId, args.query)
    } catch (error) {
      return {
        kind: 'error',
        text: `Could not search session ${id8(String(sessionIdRaw))} for --query "${args.query}": ${error instanceof Error ? error.message : String(error)}`,
      }
    }
    const hits = seqs.size
    if (hits === 0) {
      return {
        kind: 'error',
        text: `No events match --query "${args.query}" in session ${id8(String(sessionIdRaw))} — nothing was exported.\nHint: try another phrase, or drop --query to export the full session.`,
      }
    }
    entries = entries.filter((entry) => seqs.has(entry.seq))
    if (entries.length === 0) {
      return {
        kind: 'error',
        text: `--query "${args.query}" matched ${hits} event${hits === 1 ? '' : 's'} in session ${id8(String(sessionIdRaw))}, but none of them are in the exported view — nothing was exported.\nHint: widen or drop the other filters, or drop --query.`,
      }
    }
    queryInfo = { query: args.query, hits }
  }

  const baseNote =
    args.errorsOnly && args.since !== undefined
      ? 'Filtered view: failed tool results with context, further limited by --last'
      : args.errorsOnly
        ? 'Filtered view: failed tool results with a two-entry context window (--errors-only)'
        : args.since !== undefined
          ? 'Filtered view: entries within --last'
          : turnNote !== undefined
            ? `Filtered view: ${turnNote}`
            : undefined
  const filterNote =
    queryInfo === undefined
      ? baseNote
      : baseNote === undefined
        ? `Filtered view: ${queryClause(queryInfo, entries.length)}`
        : `${baseNote}; ${queryClause(queryInfo, entries.length)}`

  const totals = buildTotals(entries)
  const stats = computeStats(entries, config?.pricing)
  const maskOn = args.mask || config?.mask === true
  const maskMode: 'off' | 'mask' | 'hash' = !maskOn ? 'off' : args.maskHash ? 'hash' : (config?.maskMode ?? 'mask')
  const renderedEntries = maskOn ? maskEntries(entries, { extraPatterns: config?.maskPatterns, mode: maskMode === 'hash' ? 'hash' : 'mask' }) : entries
  const input: RenderInput = {
    header: log.session,
    entries: renderedEntries,
    ...(lineage !== undefined ? { lineage } : {}),
    ...(args.full ? { logOnly: buildLogOnly(log.events) } : {}),
    totals,
    stats,
    ...(filterNote !== undefined ? { filterNote } : {}),
    generator: GENERATOR,
    generatedAt: args.reproducible ? 0 : Date.now(),
  }

  const baseDir = config?.defaultDir ?? log.session.cwd ?? process.cwd()
  const outputs: Array<{ path: string; content: string }> = []
  const defaultPath = args.outPath !== undefined ? undefined : transcriptBasePath(baseDir, String(sessionIdRaw), args.reproducible ? 0 : undefined)

  if (args.md) {
    const path = defaultPath !== undefined ? `${defaultPath}.md` : requireExtension(args.outPath, '.md')
    outputs.push({ path, content: renderMarkdown(input, config) })
  }
  if (args.html) {
    const path =
      defaultPath !== undefined
        ? `${defaultPath}.html`
        : args.outPath !== undefined && (args.md || args.json || args.jsonl)
          ? requireExtension(args.outPath.replace(/\.(md|json|jsonl)$/i, ''), '.html')
          : requireExtension(args.outPath, '.html')
    outputs.push({ path, content: renderHtml(input, config) })
  }
  if (args.json) {
    const path =
      defaultPath !== undefined
        ? `${defaultPath}.json`
        : args.outPath !== undefined && (args.md || args.html || args.jsonl)
          ? requireExtension(args.outPath.replace(/\.(md|html|jsonl)$/i, ''), '.json')
          : requireExtension(args.outPath, '.json')
    outputs.push({ path, content: renderJson(input) })
  }
  if (args.jsonl === true) {
    const path =
      defaultPath !== undefined
        ? `${defaultPath}.jsonl`
        : args.outPath !== undefined && (args.md || args.json || args.html)
          ? requireExtension(args.outPath.replace(/\.(md|json|html)$/i, ''), '.jsonl')
          : requireExtension(args.outPath, '.jsonl')
    outputs.push({ path, content: renderJsonl(input, config) })
  }

  const manifestOn = args.manifest || config?.manifest === true
  let manifestPath: string | undefined
  if (manifestOn) {
    manifestPath =
      defaultPath !== undefined
        ? `${defaultPath}.manifest.json`
        : `${(args.outPath ?? 'transcript').replace(/\.(md|html|json|jsonl)$/i, '')}.manifest.json`
  }

  const requestedFormats: ExportFormat[] = []
  if (args.json) requestedFormats.push('json')
  if (args.html) requestedFormats.push('html')
  if (args.jsonl) requestedFormats.push('jsonl')
  if (!args.json && !args.html && !args.jsonl) requestedFormats.push('markdown')
  const formatProblem = checkFormats(config?.contract ?? {}, requestedFormats)
  if (formatProblem !== undefined) {
    return { kind: 'error', text: `${formatProblem}\n${describeContract(config?.contract ?? {})}` }
  }
  for (const output of outputs) {
    const dirProblem = checkPinnedDir(config?.contract ?? {}, output.path)
    if (dirProblem !== undefined) {
      return { kind: 'error', text: `${dirProblem}\n${describeContract(config?.contract ?? {})}` }
    }
  }

  try {
    for (const output of outputs) {
      await atomicWriteFile(output.path, output.content)
    }
    if (manifestPath !== undefined) {
      const manifest = buildSessionManifest({
        createdAt: input.generatedAt,
        session: log.session,
        scope: {
          entries: entries.length,
          errorsOnly: args.errorsOnly,
          ...(args.since !== undefined ? { since: args.since } : {}),
          ...(turnNote !== undefined ? { turns: turnNote } : {}),
          ...(queryInfo !== undefined ? { query: queryInfo.query, queryHits: queryInfo.hits } : {}),
          full: args.full,
        },
        mask: { mode: maskMode },
        outputs,
      })
      await atomicWriteFile(manifestPath, renderManifest(manifest))
    }
  } catch (error) {
    return {
      kind: 'error',
      text: `Failed to write transcript: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  const written = outputs.map((output) => output.path).join(', ')
  const manifestNote = manifestPath !== undefined ? ` (+ ${manifestPath})` : ''
  const maskNote = maskMode !== 'off' ? `, ${maskMode}-redacted` : ''
  let retentionNote = ''
  if (config?.retentionDays !== undefined || config?.retentionMaxFiles !== undefined) {
    const dir = outputs[0] !== undefined ? outputs[0].path.split('/').slice(0, -1).join('/') : undefined
    if (dir !== undefined && dir.length > 0) {
      const sweep = await applyRetention(dir, {
        retentionDays: config?.retentionDays,
        retentionMaxFiles: config?.retentionMaxFiles,
      })
      const line = describeRetention(sweep)
      retentionNote = line !== '' ? `\n${line}` : ''
    }
  }
  return {
    kind: 'success',
    text: `Exported ${totals.messages} messages (${totals.toolCalls} tool calls, ${totals.inputTokens + totals.outputTokens} tokens${maskNote}) → ${written}${manifestNote}${retentionNote}`,
  }
}

/**
 * Page through `searchEvents` collecting every matched seq for one session
 * query. Cursor pagination keeps the hit set complete regardless of the
 * deployment's page size; {@link QUERY_MAX_PAGES} is the loud safety valve
 * against a backend that never stops returning a nextCursor.
 */
async function collectQueryHits(engine: TranscriptQueryEngine, sessionId: SessionId, query: string): Promise<Set<number>> {
  const search = engine.searchEvents
  if (typeof search !== 'function') throw new Error('the session backend does not implement searchEvents')
  const seqs = new Set<number>()
  let cursor: SessionSearchCursor | undefined
  let pages = 0
  do {
    const page = await search({ sessionId, query, ...(cursor !== undefined ? { cursor } : {}) })
    for (const hit of page.items) seqs.add(hit.seq)
    cursor = page.nextCursor
    pages += 1
    if (pages >= QUERY_MAX_PAGES && cursor !== undefined) {
      throw new Error(`--query "${query}" returned more than ${QUERY_MAX_PAGES} result pages — narrow the phrase or export without --query`)
    }
  } while (cursor !== undefined)
  return seqs
}

/** The --query clause appended to the filter note: kept counts plus the skipped-hit count. */
function queryClause(info: { query: string; hits: number }, rendered: number): string {
  const events = (n: number) => `event${n === 1 ? '' : 's'}`
  const outside = info.hits - rendered
  return (
    `--query "${info.query}" kept ${rendered} of ${info.hits} matched ${events(info.hits)}` +
    (outside > 0 ? ` (${outside} matched ${events(outside)} fall${outside === 1 ? 's' : ''} outside the rendered surface)` : '')
  )
}

function requireExtension(path: string | undefined, ext: string): string {
  if (path === undefined) throw new Error('output path required')
  return path.toLowerCase().endsWith(ext) ? path : `${path}${ext}`
}
