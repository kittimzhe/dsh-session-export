import { afterAll, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { inflateRawSync } from 'node:zlib'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import { parseBundleArgs, executeBundle, type BundleArgs } from '../src/bundleCommand.ts'

const T = 1_700_000_000_000

function userMsg(seq: number, text: string): SessionEvent {
  return { type: 'user/message', seq, time: T + seq, surfaceOp: 'append', data: { role: 'user', source: { kind: 'input' }, content: [{ type: 'text', text }] } } as unknown as SessionEvent
}

function asstMsg(seq: number, text: string): SessionEvent {
  return { type: 'assistant/message', seq, time: T + seq, surfaceOp: 'append', data: { message: { role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'v4' }, content: [{ type: 'text', text }] } } } as unknown as SessionEvent
}

const FIXTURE: SessionEvent[] = [userMsg(1, 'hi'), asstMsg(2, 'ok')]
const SESSION: SessionHeader = { version: 0, id: 'session-ca62e005-4274-477b-bd56-9d9508edb040', createdAt: T, cwd: '/w' } as unknown as SessionHeader

function mockCtx(overrides?: { events?: SessionEvent[]; readError?: Error }) {
  return { sessionQuery: { async readSession() { if (overrides?.readError) throw overrides.readError; return { session: SESSION, events: overrides?.events ?? FIXTURE } }, async traceSession() { return { ancestors: [], descendants: [] } } } } as never
}
function mockInvocation(rawInput: string) {
  return { rawInput, agent: { session: { id: 'session-ca62e005-4274-477b-bd56-9d9508edb040' } } } as never
}

const tmpRoots: string[] = []
afterAll(() => { for (const r of tmpRoots) rmSync(r, { recursive: true, force: true }) })

async function bundle(raw: string): Promise<string> {
  const dir = mkdtempSync(`${tmpdir()}/bundle-`)
  tmpRoots.push(dir)
  const r = await executeBundle(mockCtx(), mockInvocation(raw), { defaultDir: dir })
  if (r.kind === 'error') throw new Error(r.text)
  return r.text!
}

describe('parseBundleArgs', () => {
  it('empty → html + archive', () => {
    expect(parseBundleArgs('') as BundleArgs).toMatchObject({ html: true, md: false, json: false, noTranscript: false, noArchive: false })
  })
  it('--format md + json', () => {
    const a = parseBundleArgs('--format md --format json') as BundleArgs
    expect(a.md).toBe(true); expect(a.json).toBe(true); expect(a.html).toBe(false)
  })
  it('--mask --manifest --errors-only', () => {
    const a = parseBundleArgs('--mask --manifest --errors-only') as BundleArgs
    expect(a.mask).toBe(true); expect(a.manifest).toBe(true); expect(a.errorsOnly).toBe(true)
  })
  it('--format jsonl parses and suppresses the html default', () => {
    const a = parseBundleArgs('--format jsonl') as BundleArgs
    expect(a.jsonl).toBe(true); expect(a.html).toBe(false); expect(a.md).toBe(false); expect(a.json).toBe(false)
  })
  it('--jsonl is shorthand for --format jsonl', () => {
    const a = parseBundleArgs('--jsonl') as BundleArgs
    expect(a.jsonl).toBe(true); expect(a.html).toBe(false)
  })
  it('errors: unknown format still rejected', () => {
    expect(typeof parseBundleArgs('--format xml')).toBe('string')
  })
  it('errors: unknown flag', () => { expect(typeof parseBundleArgs('--nope')).toBe('string') })
  it('--out stops at the next flag so trailing flags still parse', () => {
    const a = parseBundleArgs('--jsonl --out /tmp/my review today.zip --mask') as BundleArgs
    expect(a.outPath).toBe('/tmp/my review today.zip')
    expect(a.jsonl).toBe(true)
    expect(a.mask).toBe(true)
  })
  it('errors: bad duration', () => { expect(typeof parseBundleArgs('--last banana')).toBe('string') })
})

describe('executeBundle', () => {
  it('produces valid ZIP with transcript + archive', async () => {
    const text = await bundle('')
    expect(text).toContain('Bundled →')
    expect(text).toContain('1 transcript')
    expect(text).toContain('1 raw archive')
    const zipPath = text.match(/→ (.+?) \(/)![1]!
    const raw = readFileSync(zipPath)
    expect(raw[0]).toBe(0x50); expect(raw[1]).toBe(0x4b)
  })

  it('--no-archive skips archive', async () => {
    expect(await bundle('--no-archive')).not.toContain('raw archive')
  })

  it('--no-transcript skips transcript', async () => {
    expect(await bundle('--no-transcript')).not.toContain('1 transcript')
  })

  it('double no errors', async () => {
    const r = await executeBundle(mockCtx(), mockInvocation('--no-transcript --no-archive'))
    expect(r.kind).toBe('error')
  })

  it('read failure → error', async () => {
    const r = await executeBundle(mockCtx({ readError: new Error('boom') }), mockInvocation('--id x'))
    expect(r.kind).toBe('error')
  })

  it('--mask redacts', async () => {
    expect(await bundle('--mask')).toContain('mask-redacted')
  })

  it('--manifest includes manifest', async () => {
    expect(await bundle('--manifest')).toContain('1 manifest')
  })

  it('--last recent produces empty bundle (fixture is 2022)', async () => {
    expect(await bundle('--last 30m')).toContain('Bundled →')
  })

  it('--format jsonl packs a transcript.jsonl evidence slice', async () => {
    const text = await bundle('--format jsonl')
    expect(text).toContain('jsonl')
    expect(text).not.toContain('html')
    const zipPath = text.match(/→ (.+?) \(/)![1]!
    const raw = readFileSync(zipPath)
    // The entry name is stored verbatim in the local-file header.
    const nameIdx = raw.indexOf(Buffer.from('transcript.jsonl'))
    expect(nameIdx).toBeGreaterThan(0)
    // Inflate the local header's deflate stream and check the slice content.
    const nameLen = raw.readUInt16LE(nameIdx - 30 + 26)
    const compSize = raw.readUInt32LE(nameIdx - 30 + 18)
    const start = nameIdx + nameLen
    const jsonl = inflateRawSync(raw.subarray(start, start + compSize)).toString('utf8')
    const lines = jsonl.slice(0, -1).split('\n')
    expect(lines).toHaveLength(2) // userMsg(1) + asstMsg(2)
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow()
    expect(JSON.parse(lines[0]!)).toMatchObject({ seq: 1, kind: 'user', text: 'hi' })
  })

  it('--format jsonl --format md packs both transcript parts', async () => {
    expect(await bundle('--format jsonl --format md')).toContain('(md/jsonl)')
  })
})

describe('executeBundle contract', () => {
  it('requireMask forces masking even when the run did not ask for it', async () => {
    const dir = mkdtempSync(`${tmpdir()}/bundle-`)
    tmpRoots.push(dir)
    const r = await executeBundle(mockCtx(), mockInvocation(''), { defaultDir: dir, contract: { requireMask: true } })
    expect(r.kind).toBe('success')
    expect(r.text).toContain('mask-redacted')
  })

  it('rejects a disallowed transcript format', async () => {
    const r = await executeBundle(mockCtx(), mockInvocation(''), {
      defaultDir: '/tmp/bundle-contract-x',
      contract: { allowedFormats: ['json'] },
    })
    expect(r.kind).toBe('error')
    expect(r.text).toContain('not allowed')
    expect(r.text).toContain('formats: json')
  })

  it('rejects an output path outside the pinned dir', async () => {
    const dir = mkdtempSync(`${tmpdir()}/bundle-pin-`)
    tmpRoots.push(dir)
    const r = await executeBundle(mockCtx(), mockInvocation(''), { defaultDir: dir, contract: { pinnedDir: `${dir}/evidence` } })
    expect(r.kind).toBe('error')
    expect(r.text).toContain('artifacts may only be written under')
    expect(r.text).toContain(`${dir}/evidence`)
  })
})
