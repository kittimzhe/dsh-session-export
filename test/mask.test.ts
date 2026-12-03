import { describe, expect, it } from 'vitest'
import { maskText, maskEntries } from '../src/mask.ts'
import type { TranscriptEntry } from '../src/types.ts'

describe('maskText built-in rules', () => {
  it('masks bearer headers but keeps the scheme', () => {
    expect(maskText('Authorization: Bearer abc123XYZ-_+/==')).toBe('Authorization: Bearer [REDACTED]')
  })

  it('masks common prefixed API keys', () => {
    expect(maskText('key sk-abcdefghijklmnopqrstuvwxyz')).toBe('key [REDACTED]')
    expect(maskText('ghp_' + 'a'.repeat(30))).toBe('[REDACTED]')
    expect(maskText('AKIA' + 'A'.repeat(16))).toBe('[REDACTED]')
    expect(maskText('xoxb-' + 'a'.repeat(12))).toBe('[REDACTED]')
  })

  it('leaves short non-key strings intact', () => {
    expect(maskText('sk-short')).toBe('sk-short')
    expect(maskText('plain text 123')).toBe('plain text 123')
  })

  it('masks emails', () => {
    expect(maskText('contact me at jacky.zhao.biz@gmail.com please')).toBe(
      'contact me at [EMAIL] please',
    )
  })

  it('masks private key blocks wholesale', () => {
    const key = '-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----'
    expect(maskText(key)).toBe('[PRIVATE KEY REDACTED]')
  })

  it('applies extra user patterns', () => {
    expect(maskText('ticket OPS-1234', { extraPatterns: ['OPS-\\d+'] })).toBe('ticket [REDACTED]')
  })

  it('skips invalid extra patterns without failing', () => {
    expect(maskText('OPS-1234', { extraPatterns: ['(['] })).toBe('OPS-1234')
  })
})

describe('maskEntries', () => {
  it('masks text, reasoning, and tool arguments without mutating the input', () => {
    const original: TranscriptEntry = {
      seq: 1,
      time: 0,
      kind: 'assistant',
      message: {
        id: 'm1' as never,
        role: 'assistant',
        source: { kind: 'model', provider: 'p', model: 'm' } as never,
        content: [
          { type: 'text', text: 'mail me at a@b.io' },
          { type: 'reasoning', text: 'token ghp_' + 'b'.repeat(30) },
          { type: 'tool-call', id: 'c1' as never, name: 'bash', arguments: '{"cmd":"echo sk-abcdefghijklmnopqrst"}' },
        ],
      },
    }
    const masked = maskEntries([original])
    expect(original.message.content[0]).toMatchObject({ type: 'text', text: 'mail me at a@b.io' })
    const blocks = masked[0]?.message.content
    expect(blocks?.[0]).toMatchObject({ type: 'text', text: 'mail me at [EMAIL]' })
    expect(blocks?.[1]).toMatchObject({ type: 'reasoning', text: 'token [REDACTED]' })
    expect(blocks?.[2]).toMatchObject({ type: 'tool-call', arguments: '{"cmd":"echo [REDACTED]"}' })
    expect(masked[0]?.message.role).toBe('assistant')
  })

  it('masks nested tool-result text blocks', () => {
    const entry: TranscriptEntry = {
      seq: 2,
      time: 0,
      kind: 'tool-result',
      message: {
        id: 'm2' as never,
        role: 'user',
        source: { kind: 'tool', callId: 'c1' as never } as never,
        content: [
          { type: 'tool-result', toolCallId: 'c1' as never, content: [{ type: 'text', text: 'user jack@example.com' }] },
        ],
      },
    }
    const masked = maskEntries([entry])
    const outer = masked[0]?.message.content[0]
    expect(outer).toMatchObject({
      type: 'tool-result',
      content: [{ type: 'text', text: 'user [EMAIL]' }],
    })
  })
})

describe('maskEntries structural sharing', () => {
  it('shares the whole message when no rule matched, while the entry is a fresh shallow copy', () => {
    const original: TranscriptEntry = {
      seq: 3,
      time: 0,
      kind: 'assistant',
      message: {
        id: 'm3' as never,
        role: 'assistant',
        source: { kind: 'model', provider: 'p', model: 'm' } as never,
        content: [
          { type: 'text', text: 'plain text without secrets' },
          { type: 'tool-call', id: 'c3' as never, name: 'read', arguments: '{"path":"/x"}' },
        ],
      },
    }
    const masked = maskEntries([original])
    expect(masked[0]).not.toBe(original)
    expect(masked[0]?.message).toBe(original.message)
    expect(masked[0]?.message.content[0]).toMatchObject({ type: 'text', text: 'plain text without secrets' })
    expect(masked[0]?.message.content[1]).toMatchObject({ type: 'tool-call', arguments: '{"path":"/x"}' })
  })

  it('copies only along the path to a hit; untouched blocks keep the input references and the input stays equal to its pre-mask snapshot', () => {
    const original: TranscriptEntry = {
      seq: 4,
      time: 0,
      kind: 'assistant',
      message: {
        id: 'm4' as never,
        role: 'assistant',
        source: { kind: 'model', provider: 'p', model: 'm' } as never,
        content: [
          { type: 'text', text: 'mail me at a@b.io' },
          { type: 'tool-call', id: 'c4' as never, name: 'bash', arguments: '{"cmd":"ls"}' },
          { type: 'image', attachment: { id: 'img1' } as never },
        ],
      },
    }
    const snapshot = structuredClone(original)
    const masked = maskEntries([original])
    // Output: only the hit text block is rewritten.
    expect(masked[0]?.message.content[0]).toMatchObject({ type: 'text', text: 'mail me at [EMAIL]' })
    // Sharing: the message and the hit block are new; everything else is shared.
    expect(masked[0]?.message).not.toBe(original.message)
    expect(masked[0]?.message.content).not.toBe(original.message.content)
    expect(masked[0]?.message.content[0]).not.toBe(original.message.content[0])
    expect(masked[0]?.message.content[1]).toBe(original.message.content[1])
    expect(masked[0]?.message.content[2]).toBe(original.message.content[2])
    expect(masked[0]?.message.source).toBe(original.message.source)
    // Input not polluted: the original still equals its pre-mask snapshot,
    // field by field.
    expect(original).toEqual(snapshot)
    expect(original.message.content[0]).toMatchObject({ type: 'text', text: 'mail me at a@b.io' })
    expect(original.message.content[1]).toMatchObject({ type: 'tool-call', arguments: '{"cmd":"ls"}' })
  })

  it('deep-nested tool-result hit: output correct, input unchanged, untouched nested sibling shared', () => {
    const original: TranscriptEntry = {
      seq: 5,
      time: 0,
      kind: 'tool-result',
      message: {
        id: 'm5' as never,
        role: 'user',
        source: { kind: 'tool', callId: 'c5' as never } as never,
        content: [
          {
            type: 'tool-result',
            toolCallId: 'c5' as never,
            isError: true,
            content: [
              { type: 'text', text: 'user jack@example.com' },
              { type: 'text', text: 'clean sibling line' },
            ],
          },
        ],
      },
    }
    const snapshot = structuredClone(original)
    const masked = maskEntries([original])
    // Typed views of the input's and the output's tool-result wrapper block.
    const outerIn = original.message.content[0] as { type: 'tool-result'; toolCallId: string; isError: boolean; content: Array<{ type: string; text: string }> }
    const outer = masked[0]?.message.content[0] as typeof outerIn | undefined
    // Output: the hit nested text is masked, the sibling is verbatim.
    expect(outer).toMatchObject({
      type: 'tool-result',
      isError: true,
      content: [{ type: 'text', text: 'user [EMAIL]' }, { type: 'text', text: 'clean sibling line' }],
    })
    // Sharing: the wrapper block is copied, its untouched sibling is shared.
    expect(outer).not.toBe(outerIn)
    expect(outer?.content).not.toBe(outerIn.content)
    expect(outer?.content[1]).toBe(outerIn.content[1])
    expect(outer?.toolCallId).toBe(outerIn.toolCallId)
    // Input not polluted.
    expect(original).toEqual(snapshot)
    expect(outerIn.content[0]!).toMatchObject({ type: 'text', text: 'user jack@example.com' })
    expect(outerIn.content[1]!).toMatchObject({ type: 'text', text: 'clean sibling line' })
  })

  it('hash-mode hits share structure the same way and leave the input untouched', () => {
    const original: TranscriptEntry = {
      seq: 6,
      time: 0,
      kind: 'user',
      message: {
        id: 'm6' as never,
        role: 'user',
        source: { kind: 'input' } as never,
        content: [
          { type: 'text', text: 'Bearer abc123XYZ-_+/==' },
          { type: 'text', text: 'no secrets here' },
        ],
      },
    }
    const snapshot = structuredClone(original)
    const masked = maskEntries([original], { mode: 'hash' })
    expect(masked[0]?.message.content[0]).toMatchObject({ type: 'text', text: expect.stringMatching(/^Bearer #[0-9a-f]{8}$/) })
    expect(masked[0]?.message.content[1]).toBe(original.message.content[1])
    expect(original).toEqual(snapshot)
    expect(original.message.content[0]).toMatchObject({ type: 'text', text: 'Bearer abc123XYZ-_+/==' })
  })

  it('masking the same input twice yields identical results (no cross-run pollution)', () => {
    const original: TranscriptEntry = {
      seq: 7,
      time: 0,
      kind: 'user',
      message: {
        id: 'm7' as never,
        role: 'user',
        source: { kind: 'input' } as never,
        content: [{ type: 'text', text: 'key sk-abcdefghijklmnopqrstuvwxyz' }],
      },
    }
    const first = maskEntries([original])
    const second = maskEntries([original])
    expect(second[0]?.message.content[0]).toMatchObject(first[0]?.message.content[0] as object)
    expect(original.message.content[0]).toMatchObject({ type: 'text', text: 'key sk-abcdefghijklmnopqrstuvwxyz' })
  })
})

describe('hash mode', () => {
  it('replaces secrets with deterministic #xxxxxxxx markers', () => {
    const out = maskText('Authorization: Bearer abc123XYZ-_+/==', { mode: 'hash' })
    expect(out).toMatch(/^Authorization: Bearer #[0-9a-f]{8}$/)
    expect(out).not.toContain('abc123XYZ')
  })

  it('yields the same marker for the same secret, different for different secrets', () => {
    const a = maskText('Bearer abc123XYZ-_+/== ok', { mode: 'hash' })
    const b = maskText('Bearer abc123XYZ-_+/== again', { mode: 'hash' })
    const c = maskText('Bearer zzz999yyy-_+/== other', { mode: 'hash' })
    const marker = (s: string) => s.match(/#[0-9a-f]{8}/)?.[0]
    expect(marker(a)).toBe(marker(b))
    expect(marker(a)).not.toBe(marker(c))
  })

  it('keeps the Bearer prefix verbatim and hashes only the token', () => {
    const out = maskText('Bearer abc123XYZ-_+/==', { mode: 'hash' })
    expect(out.startsWith('Bearer #')).toBe(true)
    // Different whitespace in the retained prefix must not change the digest:
    // only the token participates in the hash.
    const spaced = maskText('Bearer    abc123XYZ-_+/==', { mode: 'hash' })
    const marker = (s: string) => s.match(/#[0-9a-f]{8}/)?.[0]
    expect(marker(out)).toBe(marker(spaced))
  })

  it('hashes emails and prefixed keys too', () => {
    const out = maskText('mail a.b@example.com key ghp_' + 'a'.repeat(30), { mode: 'hash' })
    expect(out).toMatch(/#[0-9a-f]{8} key #[0-9a-f]{8}/)
    expect(out).not.toContain('example.com')
  })

  it('markers stay JSON-safe (no quotes or backslashes)', () => {
    const out = maskText('"sk-abcdefghijklmnopqrstuvwxyz" \\ path', { mode: 'hash' })
    expect(out).not.toContain('"sk-')
    expect(out).toMatch(/#[0-9a-f]{8}/)
  })
})


describe('database connection credentials', () => {
  const urls = [
    'postgres://user:secretpass@host:5432/db',
    'postgresql://user:secretpass@host/db',
    'redis://:secretpass@host:6379/0',
    'rediss://user:secretpass@host/0',
    'mysql://user:secretpass@host/db',
    'POSTGRES://user:p%40ss%3Aword@host/db',
    'mysql://user:pass:word@[::1]:3306/db',
  ]
  for (const mode of ['mask', 'hash'] as const) {
    it.each(urls)(`redacts credentials in ${mode} mode: %s`, (url) => {
      const prefix = url.slice(0, url.indexOf('://') + 3)
      const suffix = url.slice(url.indexOf('@'))
      const out = maskText(url, { mode })
      expect(out.startsWith(prefix)).toBe(true)
      expect(out.endsWith(suffix)).toBe(true)
      expect(out).not.toContain(url.slice(prefix.length, url.indexOf('@')))
      expect(out).toEqual(mode === 'mask' ? `${prefix}[REDACTED]${suffix}` : expect.stringMatching(/:\/\/#[0-9a-f]{8}@/))
    })
    it('leaves URLs without passwords unchanged', () => {
      for (const url of ['postgres://host/db', 'redis://host:6379/0', 'mysql://user@host/db', 'postgres://user:@host/db', 'postgres://user@db.example.com/db']) {
        expect(maskText(url, { mode })).toBe(url)
      }
    })
  }
  it('redacts separate occurrences while retaining punctuation and non-database URLs', () => {
    expect(maskText('("postgres://a:pass@host/db") redis://:pass@cache/0')).toBe(
      '("postgres://[REDACTED]@host/db") redis://[REDACTED]@cache/0',
    )
    expect(maskText('https://user:pass@host/path')).toBe('https://user:pass@host/path')
  })
})
