/**
 * JSONL evidence-slice renderer — one entry per line, pure function over
 * {@link RenderInput}.
 *
 * A slice, not a document: every line is a self-contained JSON object with
 * the same information density the Markdown/HTML renderers give one entry
 * (text, tool name, error flag, 1-based turn), so scripts can grep, filter,
 * and re-order evidence without parsing a full report. Because it runs after
 * the shared entry pipeline (buildEntries → mask pre-pass → filters), the
 * plugin's redaction promise holds here exactly as it does for the other
 * formats — an unmasked event never reaches this renderer.
 *
 * Determinism: line order is log order, key order is fixed, and no
 * generation timestamp is embedded, so the same input always yields the
 * same bytes (with or without `--reproducible`).
 *
 * @module dsh-session-export/render/jsonl
 */
import type { ContentBlock, Message, ToolResultMessage } from '@deepseek-ai/dsh-llm'
import type { RenderInput, TranscriptEntry } from '../types.ts'
import { asToolResult } from '../types.ts'
import { truncate } from '../util/truncate.ts'

export interface JsonlRenderOptions {
  /** Character cap for tool-call arguments inside `text` (same default as Markdown/HTML). */
  readonly argCharLimit: number
  /** Character cap per tool-result block inside `text` (same default as Markdown/HTML). */
  readonly resultCharLimit: number
}

export const defaultJsonlOptions: JsonlRenderOptions = {
  argCharLimit: 512,
  resultCharLimit: 2048,
}

/** One JSONL line: one rendered transcript entry as a self-contained object. */
export interface JsonlLine {
  /** Raw-log sequence number of the source event (stable citation anchor). */
  readonly seq: number
  /** Event time in epoch milliseconds. */
  readonly time: number
  /** Presentation classification: 'user' | 'assistant' | 'tool-result'. */
  readonly kind: string
  /** Message role as recorded ('user' for tool-result messages, mirroring buildEntries). */
  readonly role?: string
  /** Flattened text of the entry: prose blocks verbatim (trimmed), tool calls as `name + arguments`, tool results as their inner text. */
  readonly text: string
  /** Tool names involved: comma-joined tool-call block names, or the failed tool's name on tool-result entries. */
  readonly tool?: string
  /** True when the entry carries a structured tool error or an error-flagged result block. */
  readonly error?: boolean
  /** 1-based turn number (a turn starts at each user message); absent for preamble entries before the first user message. */
  readonly turn?: number
}

function flattenUser(message: Message): string {
  const parts: string[] = []
  for (const block of message.content as readonly ContentBlock[]) {
    if (block.type === 'text') parts.push(block.text.trim())
    else parts.push(`*(block: ${JSON.stringify(block.type)})*`)
  }
  return parts.join('\n')
}

function flattenAssistant(message: Message, toolNames: string[], argCharLimit: number): string {
  const parts: string[] = []
  for (const block of message.content) {
    if (block.type === 'text' || block.type === 'reasoning') {
      parts.push(block.text.trim())
    } else if (block.type === 'tool-call') {
      toolNames.push(block.name)
      parts.push(`${block.name} ${truncate(block.arguments, argCharLimit)}`)
    }
    // Unknown block kinds (merge-extensible union) surface as an opaque note.
    else {
      parts.push(`*(unsupported content block: ${JSON.stringify(block.type)})*`)
    }
  }
  return parts.join('\n')
}

function flattenToolResult(message: ToolResultMessage, resultCharLimit: number): string {
  const parts: string[] = []
  // Runtime shape note (same as the Markdown renderer): DSH session logs
  // store tool results as flat content blocks (content: [{ type: 'text',
  // text }]), while the declared ToolResultMessage content is
  // [ToolResultBlock]. Handle both.
  for (const block of message.content as readonly ContentBlock[]) {
    const inner =
      'content' in block
        ? block.content
            .map((b) => (b.type === 'text' ? b.text : `*(block: ${JSON.stringify(b.type)})*`))
            .join('\n')
        : block.type === 'text'
          ? block.text
          : `*(block: ${JSON.stringify(block.type)})*`
    parts.push(truncate(inner, resultCharLimit))
  }
  return parts.join('\n')
}

function isEntryError(entry: TranscriptEntry): boolean {
  if (entry.error !== undefined) return true
  const toolResult = asToolResult(entry.message)
  if (toolResult === undefined) return false
  return toolResult.content.some((block) => 'isError' in block && block.isError === true)
}

function serializeLine(entry: TranscriptEntry, turn: number | undefined, options: JsonlRenderOptions): JsonlLine {
  const message = entry.message
  const toolNames: string[] = []
  let text: string
  if (message.role === 'assistant') {
    text = flattenAssistant(message, toolNames, options.argCharLimit)
  } else {
    const toolResult = asToolResult(message)
    text = toolResult !== undefined ? flattenToolResult(toolResult, options.resultCharLimit) : flattenUser(message)
    if (toolResult !== undefined && entry.error !== undefined) toolNames.push(entry.error.name)
  }
  return {
    seq: entry.seq,
    time: entry.time,
    kind: entry.kind,
    role: message.role,
    text,
    ...(toolNames.length > 0 ? { tool: toolNames.join(',') } : {}),
    ...(isEntryError(entry) ? { error: true } : {}),
    ...(turn !== undefined ? { turn } : {}),
  }
}

/** 1-based turn number per entry; undefined before the first user message (same rule as selectTurns). */
function turnNumbers(entries: readonly TranscriptEntry[]): Array<number | undefined> {
  const numbers: Array<number | undefined> = []
  let turn = 0
  for (const entry of entries) {
    if (entry.kind === 'user') turn += 1
    numbers.push(turn === 0 ? undefined : turn)
  }
  return numbers
}

/**
 * Render the JSONL evidence slice: one JSON object per line, UTF-8, trailing
 * newline on the last line. No header/footer line is emitted — scope and
 * mask provenance live in the manifest sidecar and the other formats.
 */
export function renderJsonl(input: RenderInput, options?: Partial<JsonlRenderOptions>): string {
  const opts = { ...defaultJsonlOptions, ...options }
  const turns = turnNumbers(input.entries)
  const lines = input.entries.map((entry, index) => JSON.stringify(serializeLine(entry, turns[index], opts)))
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}
