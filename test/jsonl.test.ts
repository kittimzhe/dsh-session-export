import { describe, expect, it } from 'vitest'
import { renderJsonl, defaultJsonlOptions } from '../src/render/jsonl.ts'
import { maskEntries } from '../src/mask.ts'
import type { RenderInput, TranscriptEntry } from '../src/types.ts'
import type { Message } from '@deepseek-ai/dsh-llm'

const T = 1_700_000_000_000

function userMessage(text: string): Message {
  return { id: 'm1', role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } } as unknown as Message
}

function assistantMessage(text: string, toolCall?: { name: string; args: string }): Message {
  const content: Array<Record<string, unknown>> = [{ type: 'text', text }]
  if (toolCall) {
    content.push({ type: 'tool-call', id: 'call-1', name: toolCall.name, arguments: toolCall.args })
  }
  return {
    id: 'm2',
    role: 'assistant',
    content: content as never,
    source: { kind: 'model', provider: 'deepseek', model: 'deepseek-v4-pro' },
  } as unknown as Message
}

function toolResult(text: string, isError = false): Message {
  return {
    id: 'm3',
    role: 'user',
    content: [{ type: 'tool-result', toolCallId: 'call-1', content: [{ type: 'text', text }], isError }],
    source: { kind: 'tool', callId: 'call-1' },
  } as unknown as Message
}

function entry(seq: number, message: Message, extra: Partial<TranscriptEntry> = {}): TranscriptEntry {
  const kind: TranscriptEntry['kind'] =
    message.role === 'assistant' ? 'assistant' : message.source.kind === 'tool' ? 'tool-result' : 'user'
  return { seq, time: T + seq, kind, message, ...extra }
}

function input(entries: TranscriptEntry[], extra: Partial<RenderInput> = {}): RenderInput {
  return {
    header: {
      version: 3,
      id: '5712d6f0-d9b6-40e9-a060-11578030c2b8',
      createdAt: T,
      cwd: '/tmp/project',
      agentPreset: 'standard',
      isSeeded: false,
    } as RenderInput['header'],
    entries,
    totals: { messages: entries.length, toolCalls: 1, inputTokens: 100, outputTokens: 50 },
    generator: 'dsh-session-export v-test',
    generatedAt: 1_760_000_000_000,
    ...extra,
  }
}

// Turn layout: turn 1 = seq 1..3, turn 2 = seq 4..5, plus a preamble entry (seq 0) before turn 1.
function sliceEntries(): TranscriptEntry[] {
  return [
    entry(0, assistantMessage('preamble before any user message')),
    entry(1, userMessage('fix the resume font')),
    entry(2, assistantMessage('on it', { name: 'bash', args: '{"cmd":"grep -rn resume ."}' })),
    entry(3, toolResult('resume matches: 12')),
    entry(4, userMessage('Authorization: Bearer abc123def456ghi789jkl')),
    entry(5, toolResult('bash: exit 1', true), { error: { name: 'bash', code: 'E1' } }),
  ]
}

describe('renderJsonl', () => {
  it('emits one JSON-parsable line per entry with a trailing newline', () => {
    const out = renderJsonl(input(sliceEntries()))
    expect(out.endsWith('\n')).toBe(true)
    const lines = out.slice(0, -1).split('\n')
    expect(lines).toHaveLength(6)
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow()
  })

  it('line schema: seq/time/kind/role/text plus tool/error/turn', () => {
    const lines = renderJsonl(input(sliceEntries())).slice(0, -1).split('\n').map((l) => JSON.parse(l))
    const [preamble, user, assistant, toolOk, , toolErr] = lines
    expect(preamble).toEqual({ seq: 0, time: T + 0, kind: 'assistant', role: 'assistant', text: 'preamble before any user message' })
    expect(user).toEqual({ seq: 1, time: T + 1, kind: 'user', role: 'user', text: 'fix the resume font', turn: 1 })
    expect(assistant).toEqual({
      seq: 2,
      time: T + 2,
      kind: 'assistant',
      role: 'assistant',
      text: 'on it\nbash {"cmd":"grep -rn resume ."}',
      tool: 'bash',
      turn: 1,
    })
    expect(toolOk).toEqual({ seq: 3, time: T + 3, kind: 'tool-result', role: 'user', text: 'resume matches: 12', turn: 1 })
    expect(toolErr).toEqual({
      seq: 5,
      time: T + 5,
      kind: 'tool-result',
      role: 'user',
      text: 'bash: exit 1',
      tool: 'bash',
      error: true,
      turn: 2,
    })
  })

  it('preamble entries carry no turn field', () => {
    const lines = renderJsonl(input(sliceEntries())).slice(0, -1).split('\n').map((l) => JSON.parse(l))
    expect(lines[0].turn).toBeUndefined()
    expect(lines[1].turn).toBe(1)
    expect(lines[4].turn).toBe(2)
  })

  it('flags error on structured errors and on error-flagged result blocks', () => {
    const blockFlagged = entry(7, toolResult('soft fail', true))
    const lines = renderJsonl(input([blockFlagged])).slice(0, -1).split('\n').map((l) => JSON.parse(l))
    expect(lines[0].error).toBe(true)
  })

  it('accepts the flat runtime tool-result shape (DSH 0.2.2-rc.1 logs)', () => {
    const flat = {
      id: 'm-flat',
      role: 'user',
      content: [{ type: 'text', text: 'flat result body' }],
      source: { kind: 'tool', callId: 'call-1' },
    } as unknown as Message
    const lines = renderJsonl(input([entry(9, flat)])).slice(0, -1).split('\n').map((l) => JSON.parse(l))
    expect(lines[0]).toMatchObject({ kind: 'tool-result', text: 'flat result body' })
  })

  it('truncates tool arguments and results at the same limits as Markdown/HTML', () => {
    const longArgs = 'x'.repeat(defaultJsonlOptions.argCharLimit + 100)
    const longResult = 'y'.repeat(defaultJsonlOptions.resultCharLimit + 100)
    const entries = [
      entry(1, assistantMessage('go', { name: 'bash', args: longArgs })),
      entry(2, toolResult(longResult)),
    ]
    const lines = renderJsonl(input(entries)).slice(0, -1).split('\n').map((l) => JSON.parse(l))
    expect(lines[0].text).toContain('[truncated 100 more chars]')
    expect(lines[1].text).toContain('[truncated 100 more chars]')
  })

  it('renders an empty entry set as an empty string (no stray newline)', () => {
    expect(renderJsonl(input([]))).toBe('')
  })

  it('is byte-deterministic for the same input regardless of generatedAt', () => {
    const a = renderJsonl(input(sliceEntries(), { generatedAt: 1 }))
    const b = renderJsonl(input(sliceEntries(), { generatedAt: 9_999_999_999_999 }))
    expect(a).toBe(b)
  })
})

describe('renderJsonl masking (shared pipeline promise)', () => {
  it('maskEntries pre-pass redacts secrets from the emitted lines', () => {
    const entries = sliceEntries()
    const masked = maskEntries(entries, { mode: 'mask' })
    const out = renderJsonl(input(masked))
    expect(out).toContain('[REDACTED]')
    expect(out).not.toContain('abc123def456ghi789jkl')
    // The masked line stays one physical, JSON-parsable line.
    for (const line of out.slice(0, -1).split('\n')) expect(() => JSON.parse(line)).not.toThrow()
  })

  it('hash mode replaces secrets with deterministic digests', () => {
    const masked = maskEntries([entry(4, userMessage('Authorization: Bearer abc123def456ghi789jkl'))], { mode: 'hash' })
    const out = renderJsonl(input(masked))
    expect(out).not.toContain('abc123def456ghi789jkl')
    expect(out).toMatch(/#[0-9a-f]{8}/)
  })
})
