import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { executeTranscript, parseTranscriptArgs, USAGE, id8 } from '../src/command.ts'
import { atomicWriteFile } from '../src/util/atomicWrite.ts'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

vi.mock('../src/util/atomicWrite.ts', () => ({ atomicWriteFile: vi.fn(async () => {}) }))

afterEach(() => vi.restoreAllMocks())

describe('id8 slug', () => {
  it('strips the web-profile session- prefix before slicing', () => {
    expect(id8('session-ca62e005-4274-477b-bd56-9d9508edb040')).toBe('ca62e005')
  })

  it('slices ids without the prefix as-is', () => {
    expect(id8('parent-session-id-1')).toBe('parent-s')
    expect(id8('short')).toBe('short')
  })
})

describe('parseTranscriptArgs', () => {
  it('empty input defaults to markdown of the current session', () => {
    expect(parseTranscriptArgs('')).toEqual({ json: false, md: true, html: false, full: false, errorsOnly: false, mask: false, maskHash: false, manifest: false })
    expect(parseTranscriptArgs('   ')).toEqual({ json: false, md: true, html: false, full: false, errorsOnly: false, mask: false, maskHash: false, manifest: false })
  })

  it('positional path becomes outPath', () => {
    const result = parseTranscriptArgs('./out.md')
    expect(result).toEqual({ outPath: './out.md', json: false, md: true, html: false, full: false, errorsOnly: false, mask: false, maskHash: false, manifest: false })
  })

  it('--id consumes the next token', () => {
    const result = parseTranscriptArgs('--id abc123')
    expect(result).toEqual({ sessionId: 'abc123', json: false, md: true, html: false, full: false, errorsOnly: false, mask: false, maskHash: false, manifest: false })
  })

  it('--id requires a value', () => {
    expect(parseTranscriptArgs('--id')).toBe(`--id requires a session id value.\n${USAGE}`)
    expect(parseTranscriptArgs('--id --json')).toBe(`--id requires a session id value.\n${USAGE}`)
  })

  it('--out consumes the rest of the line (spaces allowed)', () => {
    const result = parseTranscriptArgs('--json --out /tmp/my transcripts/a.md')
    expect(result).toEqual({ outPath: '/tmp/my transcripts/a.md', json: true, md: false, html: false, full: false, errorsOnly: false, mask: false, maskHash: false, manifest: false })
  })

  it('--out stops at the next flag so trailing flags still parse', () => {
    const result = parseTranscriptArgs('--out /tmp/my transcripts/a.md --html --mask')
    expect(result).toMatchObject({ outPath: '/tmp/my transcripts/a.md', html: true, mask: true, md: false })
  })

  it('--out written before another flag does not swallow it', () => {
    const result = parseTranscriptArgs('--out /tmp/a.md --html')
    expect(result).toMatchObject({ outPath: '/tmp/a.md', html: true, md: false })
  })

  it('--out may be given only once', () => {
    expect(parseTranscriptArgs('--out a.md --out b.md')).toBe(`--out may be given only once.\n${USAGE}`)
  })

  it('--query phrase starts at its own token, not a --query substring inside an earlier path', () => {
    const result = parseTranscriptArgs('--out /tmp/--query-notes.md --query fix the bug')
    expect(result).toMatchObject({ outPath: '/tmp/--query-notes.md', query: 'fix the bug' })
  })

  it('--json alone selects json only', () => {
    expect(parseTranscriptArgs('--json')).toEqual({ json: true, md: false, html: false, full: false, errorsOnly: false, mask: false, maskHash: false, manifest: false })
  })

  it('--json --md selects both', () => {
    expect(parseTranscriptArgs('--json --md')).toEqual({ json: true, md: true, html: false, full: false, errorsOnly: false, mask: false, maskHash: false, manifest: false })
  })

  it('--full flag parses', () => {
    expect(parseTranscriptArgs('--full')).toEqual({ json: false, md: true, html: false, full: true, errorsOnly: false, mask: false, maskHash: false, manifest: false })
  })

  it('combined flags and positional path', () => {
    const result = parseTranscriptArgs('out.md --id sid1 --full')
    expect(result).toEqual({ sessionId: 'sid1', outPath: 'out.md', json: false, md: true, html: false, full: true, errorsOnly: false, mask: false, maskHash: false, manifest: false })
  })

  it('unknown flag errors with usage', () => {
    expect(parseTranscriptArgs('--nope')).toBe(`Unknown option: --nope\n${USAGE}`)
  })

  it('second positional errors', () => {
    expect(parseTranscriptArgs('a.md b.md')).toBe(`Unexpected extra positional argument: b.md\n${USAGE}`)
  })
})

describe('parseTranscriptArgs v1.0.0 flags', () => {
  it('--html selects html only', () => {
    const result = parseTranscriptArgs('--html')
    expect(result).toEqual({ json: false, md: false, html: true, full: false, errorsOnly: false, mask: false, maskHash: false, manifest: false })
  })

  it('--md --html selects both formats', () => {
    const result = parseTranscriptArgs('--md --html')
    expect(result).toEqual({ json: false, md: true, html: true, full: false, errorsOnly: false, mask: false, maskHash: false, manifest: false })
  })

  it('--mask parses', () => {
    const result = parseTranscriptArgs('--mask')
    expect(result).toEqual({ json: false, md: true, html: false, full: false, errorsOnly: false, mask: true, maskHash: false, manifest: false })
  })

  it('--errors-only parses', () => {
    const result = parseTranscriptArgs('--errors-only')
    expect(result).toEqual({ json: false, md: true, html: false, full: false, errorsOnly: true, mask: false, maskHash: false, manifest: false })
  })

  it('--last consumes a duration into an epoch bound', () => {
    const result = parseTranscriptArgs('--last 30m')
    expect(typeof result).toBe('object')
    if (typeof result === 'object' && result !== null && 'since' in result) {
      expect(result.since).toBeGreaterThan(Date.now() - 31 * 60_000)
      expect(result.since).toBeLessThanOrEqual(Date.now())
    } else {
      throw new Error('expected since field')
    }
  })

  it('--last rejects a malformed duration', () => {
    expect(parseTranscriptArgs('--last')).toBe(`--last requires a duration (e.g. 30m, 12h, 7d).\n${USAGE}`)
    expect(parseTranscriptArgs('--last banana')).toBe(`--last expects a duration like 30m, 12h, or 7d.\n${USAGE}`)
  })

  it('full combination: html + errors-only + last + id', () => {
    const result = parseTranscriptArgs('--id sid9 --html --errors-only --last 2h')
    expect(typeof result).toBe('object')
    if (typeof result === 'object' && result !== null && !('since' in result && typeof result.since === 'undefined')) {
      expect(result).toMatchObject({ sessionId: 'sid9', html: true, errorsOnly: true })
    }
  })
})

describe('v1.2 flags: --mask-hash and --manifest', () => {
  it('parses --mask-hash as mask + hash mode', () => {
    const result = parseTranscriptArgs('--html --mask-hash')
    expect(typeof result).toBe('object')
    if (typeof result === 'object') {
      expect(result).toMatchObject({ mask: true, maskHash: true, manifest: false })
    }
  })

  it('parses --manifest independently of masking', () => {
    const result = parseTranscriptArgs('--manifest')
    expect(typeof result).toBe('object')
    if (typeof result === 'object') {
      expect(result).toMatchObject({ mask: false, manifest: true, md: true })
    }
  })

  it('combines --mask-hash with other filters', () => {
    const result = parseTranscriptArgs('--html --errors-only --mask-hash --manifest')
    expect(typeof result).toBe('object')
    if (typeof result === 'object') {
      expect(result).toMatchObject({ html: true, errorsOnly: true, mask: true, maskHash: true, manifest: true })
    }
  })
})

describe('--reproducible', () => {
  const createdAt = 1_700_000_000_000
  const session = { version: 0, id: 'session-abcdefgh-1234', createdAt, cwd: '/workspace' }
  const events = [{
    type: 'user/message', seq: 1, time: createdAt + 1, surfaceOp: 'append',
    data: { role: 'user', source: { kind: 'input' }, content: [{ type: 'text', text: 'same fixture' }] },
  }]

  async function exportAt(rawInput: string, now: number, sessionEvents = events) {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    vi.mocked(atomicWriteFile).mockClear()
    const ctx = { sessionQuery: {
      readSession: async () => ({ session, events: sessionEvents }),
      traceSession: async () => ({ ancestors: [], descendants: [] }),
    } }
    const result = await executeTranscript(ctx as never, {
      rawInput, agent: { session: { id: session.id } },
    } as never)
    expect(result.kind).toBe('success')
    return new Map(vi.mocked(atomicWriteFile).mock.calls.map(([path, content]) => [path, content]))
  }

  it('parses the flag and keeps Markdown as the default format', () => {
    expect(parseTranscriptArgs('--reproducible')).toMatchObject({ md: true, reproducible: true })
    expect(USAGE).toContain('--reproducible')
  })

  it.each(['', ' --out /workspace/report'])('pins all report bytes and manifest hashes with output suffix %j', async (out) => {
    const args = `--reproducible --md --json --html --manifest${out}`
    const first = await exportAt(args, createdAt + 60_000)
    const second = await exportAt(args, createdAt + 120_000)
    expect([...second]).toEqual([...first])
    expect(first.size).toBe(4)
    const artifact = (ext: string) => [...first].find(([path]) => path.endsWith(ext))![1]
    expect(artifact('.md')).toContain('| Exported | 1970-01-01 00:00:00Z |')
    expect(artifact('.html')).toContain('1970-01-01 00:00:00Z')
    const json = JSON.parse(artifact('.json'))
    expect(json.generatedAt).toBe(0)
    expect(json.session.createdAt).toBe(createdAt)
    expect(json.transcript[0].time).toBe(createdAt + 1)
    const manifest = JSON.parse(artifact('.manifest.json'))
    expect(manifest.createdAt).toBe(0)
    expect(manifest.artifacts).toHaveLength(3)
    for (const entry of manifest.artifacts) {
      const content = first.get(entry.path)!
      expect(entry.bytes).toBe(Buffer.byteLength(content, 'utf8'))
      expect(entry.sha256).toBe(createHash('sha256').update(content).digest('hex'))
    }
  })

  it('keeps fresh report and manifest timestamps without the flag', async () => {
    const args = '--md --html --json --manifest --out /workspace/report'
    const first = await exportAt(args, createdAt + 60_000)
    const second = await exportAt(args, createdAt + 120_000)
    for (const ext of ['md', 'html', 'json', 'manifest.json']) {
      expect(second.get(`/workspace/report.${ext}`)).not.toBe(first.get(`/workspace/report.${ext}`))
    }
    expect(JSON.parse(second.get('/workspace/report.json')!).generatedAt).toBe(createdAt + 120_000)
    expect(JSON.parse(second.get('/workspace/report.manifest.json')!).createdAt).toBe(createdAt + 120_000)
    expect(second.get('/workspace/report.md')).toContain('2023-11-14 22:15:20Z')
    expect(second.get('/workspace/report.html')).toContain('2023-11-14 22:15:20Z')
  })

  it('supports an empty session with the default Markdown format', async () => {
    const first = await exportAt('--reproducible --manifest', createdAt + 60_000, [])
    const second = await exportAt('--reproducible --manifest', createdAt + 120_000, [])
    expect([...second]).toEqual([...first])
    expect([...first.keys()].filter((path) => path.endsWith('.md'))).toHaveLength(1)
    expect(first.size).toBe(2)
  })

  it('keeps reproducible default names and report bytes stable across host time zones', async () => {
    const original = process.env.TZ
    try {
      let first: Map<string, string> | undefined
      for (const zone of ['UTC', 'America/Los_Angeles', 'Asia/Riyadh']) {
        process.env.TZ = zone
        const files = await exportAt('--reproducible --md --json --html --manifest', createdAt)
        if (first) expect([...files]).toEqual([...first])
        else first = files
      }
    } finally {
      if (original === undefined) delete process.env.TZ
      else process.env.TZ = original
    }
  })
})

// ── v1.12: --query (retrieval-filtered export) and --jsonl (evidence slices) ──

const T12 = 1_700_000_000_000
const SESSION12 = { version: 0, id: 'session-abcdefgh-1234', createdAt: T12, cwd: '/workspace' }

function userMsg12(seq: number, text: string): SessionEvent {
  return {
    type: 'user/message', seq, time: T12 + seq, surfaceOp: 'append',
    data: { role: 'user', source: { kind: 'input' }, content: [{ type: 'text', text }] },
  } as unknown as SessionEvent
}

function asstMsg12(seq: number, text: string): SessionEvent {
  return {
    type: 'assistant/message', seq, time: T12 + seq, surfaceOp: 'append',
    data: { message: { role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'v4' }, content: [{ type: 'text', text }] } },
  } as unknown as SessionEvent
}

// Layout: turn 1 = seq 1-2, turn 2 = seq 3-4, turn 3 = trailing user seq 5;
// seq 7 is a log-only event that never joins the rendered surface.
const EVENTS12: SessionEvent[] = [
  userMsg12(1, 'fix the resume font'),
  asstMsg12(2, 'on it, reading the css'),
  userMsg12(3, 'Authorization: Bearer abc123def456ghi789jkl'),
  asstMsg12(4, 'done, the font is serif now'),
  userMsg12(5, 'ship it'),
  { type: 'command/run', seq: 7, time: T12 + 7, surfaceOp: 'append', data: { name: 'stats' } } as unknown as SessionEvent,
]

function hit12(seq: number): Record<string, unknown> {
  return { sessionId: SESSION12.id, seq, type: 'user/message', time: T12 + seq, surface: 'current', snippet: 'match' }
}

function makeCtx12(hitSeqs: number[] = [], withSearch = true): { ctx: unknown; searchEvents: ReturnType<typeof vi.fn> } {
  const searchEvents = vi.fn(async () => ({ items: hitSeqs.map(hit12), session: SESSION12 }))
  const ctx = {
    sessionQuery: {
      readSession: async () => ({ session: SESSION12, events: EVENTS12 }),
      traceSession: async () => ({ ancestors: [], descendants: [] }),
      ...(withSearch ? { searchEvents } : {}),
    },
  }
  return { ctx, searchEvents }
}

async function run12(ctx: unknown, rawInput: string, config?: object): Promise<{ kind: string; text?: string }> {
  vi.mocked(atomicWriteFile).mockClear()
  return executeTranscript(ctx as never, { rawInput, agent: { session: { id: SESSION12.id } } } as never, config as never)
}

function writes12(): Map<string, string> {
  return new Map(vi.mocked(atomicWriteFile).mock.calls.map(([path, content]) => [path, content as string]))
}

function markdown12(files: Map<string, string>): string {
  const md = [...files.entries()].find(([, content]) => content.startsWith('# DSH Session Transcript'))
  if (md === undefined) throw new Error('no markdown artifact written')
  return md[1]
}

describe('v1.12 flags: --jsonl and --query parsing', () => {
  it('--jsonl selects jsonl as the only format', () => {
    const result = parseTranscriptArgs('--jsonl')
    expect(result).toMatchObject({ jsonl: true, md: false, json: false, html: false })
  })

  it('--md --jsonl selects both formats; --json --jsonl too', () => {
    expect(parseTranscriptArgs('--md --jsonl')).toMatchObject({ md: true, jsonl: true })
    expect(parseTranscriptArgs('--json --jsonl')).toMatchObject({ json: true, jsonl: true, md: false })
  })

  it('USAGE advertises both new flags', () => {
    expect(USAGE).toContain('--jsonl')
    expect(USAGE).toContain('--query')
  })

  it('--query takes the rest of the line as one phrase', () => {
    const result = parseTranscriptArgs('--turns 1:2 --query fix the resume font')
    expect(result).toMatchObject({ query: 'fix the resume font', turns: { kind: 'range', from: 1, to: 2 } })
  })

  it('--query requires a phrase', () => {
    expect(parseTranscriptArgs('--query')).toBe(`--query requires a search phrase.\n${USAGE}`)
    expect(parseTranscriptArgs('--json --query')).toBe(`--query requires a search phrase.\n${USAGE}`)
  })
})

describe('--query: retrieval-filtered export', () => {
  it('intersects the entry set with the FTS hits and records query + hits in note and manifest', async () => {
    const { ctx, searchEvents } = makeCtx12([3, 4])
    const result = await run12(ctx, '--manifest --query font')
    expect(result.kind).toBe('success')
    expect(result.text).toContain('Exported 2 messages')
    expect(searchEvents).toHaveBeenCalledTimes(1)
    expect(searchEvents).toHaveBeenCalledWith(expect.objectContaining({ sessionId: SESSION12.id, query: 'font' }))
    const files = writes12()
    expect(markdown12(files)).toContain('Filtered view: --query "font" kept 2 of 2 matched events')
    const manifestPath = [...files.keys()].find((path) => path.endsWith('.manifest.json'))!
    const manifest = JSON.parse(files.get(manifestPath)!)
    expect(manifest.scope.query).toBe('font')
    expect(manifest.scope.queryHits).toBe(2)
    expect(manifest.scope.entries).toBe(2)
  })

  it('fails fast with a clear degradation error when the backend lacks searchEvents', async () => {
    const { ctx } = makeCtx12([1], false)
    const result = await run12(ctx, '--query font')
    expect(result.kind).toBe('error')
    expect(result.text).toContain('does not support content search')
    expect(result.text).toContain('--query needs the FTS capability of session-query')
    expect(vi.mocked(atomicWriteFile)).not.toHaveBeenCalled()
  })

  it('--query × --turns: only hits inside the selected turns survive', async () => {
    const { ctx } = makeCtx12([4])
    const result = await run12(ctx, '--turns 1:2 --query font')
    expect(result.kind).toBe('success')
    expect(result.text).toContain('Exported 1 messages')
    expect(markdown12(writes12())).toContain('Filtered view: turns 1-2 of 3; --query "font" kept 1 of 1 matched event')
  })

  it('errors without a report when every hit falls outside the selected turns', async () => {
    const { ctx } = makeCtx12([5])
    const result = await run12(ctx, '--turns 1:2 --query ship')
    expect(result.kind).toBe('error')
    expect(result.text).toContain('--query "ship" matched 1 event in session abcdefgh')
    expect(result.text).toContain('none of them are in the exported view')
    expect(vi.mocked(atomicWriteFile)).not.toHaveBeenCalled()
  })

  it('zero hits: clear message with a hint, no empty report', async () => {
    const { ctx } = makeCtx12([])
    const result = await run12(ctx, '--query nonexistent-phrase')
    expect(result.kind).toBe('error')
    expect(result.text).toContain('No events match --query "nonexistent-phrase" in session abcdefgh')
    expect(result.text).toContain('Hint:')
    expect(vi.mocked(atomicWriteFile)).not.toHaveBeenCalled()
  })

  it('counts hits that never join the rendered surface in the filter note', async () => {
    // seq 7 is a log-only command event; seq 99 is not in the log at all.
    const { ctx } = makeCtx12([1, 7, 99])
    const result = await run12(ctx, '--query font')
    expect(result.kind).toBe('success')
    expect(result.text).toContain('Exported 1 messages')
    expect(markdown12(writes12())).toContain('--query "font" kept 1 of 3 matched events (2 matched events fall outside the rendered surface)')
  })

  it('--id + --query: the search targets the requested session, not the current one', async () => {
    const { ctx, searchEvents } = makeCtx12([1])
    const result = await run12(ctx, '--id session-zzz9999-0000 --query font')
    expect(result.kind).toBe('success')
    expect(searchEvents).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'session-zzz9999-0000', query: 'font' }))
  })

  it('follows searchEvents cursor pagination to collect the full hit set', async () => {
    let call = 0
    const searchEvents = vi.fn(async () => {
      call += 1
      return call === 1 ? { items: [hit12(3)], nextCursor: 'cursor-2' } : { items: [hit12(4)], session: SESSION12 }
    })
    const ctx = {
      sessionQuery: {
        readSession: async () => ({ session: SESSION12, events: EVENTS12 }),
        traceSession: async () => ({ ancestors: [], descendants: [] }),
        searchEvents,
      },
    }
    const result = await run12(ctx, '--query font')
    expect(result.kind).toBe('success')
    expect(searchEvents).toHaveBeenCalledTimes(2)
    expect(searchEvents).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'cursor-2' }))
    expect(result.text).toContain('Exported 2 messages')
  })

  it('degrades a searchEvents failure to an error result', async () => {
    const searchEvents = vi.fn(async () => {
      throw new Error('index offline')
    })
    const ctx = {
      sessionQuery: {
        readSession: async () => ({ session: SESSION12, events: EVENTS12 }),
        traceSession: async () => ({ ancestors: [], descendants: [] }),
        searchEvents,
      },
    }
    const result = await run12(ctx, '--query font')
    expect(result.kind).toBe('error')
    expect(result.text).toContain('Could not search session abcdefgh')
    expect(result.text).toContain('index offline')
    expect(vi.mocked(atomicWriteFile)).not.toHaveBeenCalled()
  })
})

describe('--jsonl: evidence slices', () => {
  it('writes one JSON object per line with a trailing newline', async () => {
    const { ctx } = makeCtx12()
    const result = await run12(ctx, '--jsonl')
    expect(result.kind).toBe('success')
    const files = writes12()
    const jsonlPaths = [...files.keys()].filter((path) => path.endsWith('.jsonl'))
    expect(jsonlPaths).toHaveLength(1)
    const content = files.get(jsonlPaths[0]!)!
    expect(content.endsWith('\n')).toBe(true)
    const lines = content.slice(0, -1).split('\n')
    expect(lines).toHaveLength(5) // the log-only command/run event never becomes a line
    const first = JSON.parse(lines[0]!)
    expect(first).toEqual({ seq: 1, time: T12 + 1, kind: 'user', role: 'user', text: 'fix the resume font', turn: 1 })
    const third = JSON.parse(lines[2]!)
    expect(third).toEqual({ seq: 3, time: T12 + 3, kind: 'user', role: 'user', text: 'Authorization: Bearer abc123def456ghi789jkl', turn: 2 })
  })

  it('masking applies to jsonl exactly like the other formats', async () => {
    const { ctx } = makeCtx12()
    const result = await run12(ctx, '--jsonl --mask')
    expect(result.kind).toBe('success')
    const content = [...writes12().entries()].find(([path]) => path.endsWith('.jsonl'))![1]
    expect(content).toContain('[REDACTED]')
    expect(content).not.toContain('abc123def456ghi789jkl')
  })

  it('derives the .jsonl extension from --out and pairs with other formats', async () => {
    const { ctx } = makeCtx12()
    await run12(ctx, '--md --jsonl --out /workspace/report.md')
    expect([...writes12().keys()].sort()).toEqual(['/workspace/report.jsonl', '/workspace/report.md'])
  })

  it('appends .jsonl when --out has no matching extension', async () => {
    const { ctx } = makeCtx12()
    await run12(ctx, '--jsonl --out /workspace/slice')
    expect([...writes12().keys()]).toEqual(['/workspace/slice.jsonl'])
  })

  it('rejects jsonl when the contract allows only other formats', async () => {
    const { ctx } = makeCtx12()
    const result = await run12(ctx, '--jsonl', { contract: { allowedFormats: ['json', 'html'] } })
    expect(result.kind).toBe('error')
    expect(result.text).toContain('jsonl not allowed')
    expect(result.text).toContain('formats: json|html')
    expect(vi.mocked(atomicWriteFile)).not.toHaveBeenCalled()
  })

  it('--reproducible: jsonl bytes and the manifest stay stable across runs', async () => {
    const { ctx } = makeCtx12()
    vi.spyOn(Date, 'now').mockReturnValue(T12 + 60_000)
    const first = await run12(ctx, '--reproducible --jsonl --manifest')
    const filesA = writes12()
    vi.spyOn(Date, 'now').mockReturnValue(T12 + 120_000)
    const second = await run12(ctx, '--reproducible --jsonl --manifest')
    const filesB = writes12()
    expect(first.kind).toBe('success')
    expect(second.kind).toBe('success')
    expect([...filesB]).toEqual([...filesA])
    const manifest = JSON.parse(filesA.get([...filesA.keys()].find((path) => path.endsWith('.manifest.json'))!)!)
    expect(manifest.artifacts).toHaveLength(1)
    const content = filesA.get(manifest.artifacts[0].path)!
    expect(manifest.artifacts[0].bytes).toBe(Buffer.byteLength(content, 'utf8'))
    expect(manifest.artifacts[0].sha256).toBe(createHash('sha256').update(content).digest('hex'))
  })

  it('jsonl artifact bytes are identical across runs even without --reproducible', async () => {
    const { ctx } = makeCtx12()
    vi.spyOn(Date, 'now').mockReturnValue(T12 + 60_000)
    await run12(ctx, '--jsonl --out /workspace/slice.jsonl')
    const first = writes12().get('/workspace/slice.jsonl')!
    vi.spyOn(Date, 'now').mockReturnValue(T12 + 120_000)
    await run12(ctx, '--jsonl --out /workspace/slice.jsonl')
    expect(writes12().get('/workspace/slice.jsonl')).toBe(first)
  })
})
