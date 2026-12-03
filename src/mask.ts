/**
 * Sensitive-data masking for rendered exports.
 *
 * Applied as a pre-pass over {@link TranscriptEntry} text fields so every
 * renderer (Markdown, HTML, JSON) benefits and JSON stays structurally valid:
 * replacement markers contain no quotes or backslashes.
 *
 * Two replacement modes: `mask` (fixed placeholders — the default) and `hash`
 * (deterministic `#xxxxxxxx` digest of the matched secret: the same secret
 * always yields the same marker, so equality survives redaction without the
 * content leaking).
 *
 * @module dsh-session-export/mask
 */
import { createHash } from 'node:crypto'
import type { ContentBlock, Message } from '@deepseek-ai/dsh-llm'
import type { TranscriptEntry } from './types.ts'

/** How matched secrets are replaced. */
export type MaskMode = 'mask' | 'hash'

interface MaskRule {
  readonly name: string
  readonly pattern: RegExp
  readonly replacement: string
}

/**
 * Built-in rules. Ordered most-specific first; order matters only for rules
 * that can overlap (Bearer header text also matching a prefixed key).
 */
const BUILTIN_RULES: readonly MaskRule[] = [
  {
    name: 'connection-string',
    pattern: /\b((?:postgres(?:ql)?|rediss?|mysql):\/\/)[^:\s/@?#"'<>\\]*:[^\s/@?#"'<>\\]+(?=@)/gi,
    replacement: '$1[REDACTED]',
  },
  {
    name: 'private-key',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replacement: '[PRIVATE KEY REDACTED]',
  },
  {
    name: 'bearer',
    pattern: /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/g,
    replacement: '$1[REDACTED]',
  },
  {
    name: 'prefixed-key',
    pattern:
      /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g,
    replacement: '[REDACTED]',
  },
  {
    name: 'email',
    // A passwordless database URL's user/host pair is not an email. The
    // first lookbehind also prevents matching a suffix of its username.
    pattern: /\b(?<![\w.+-])(?<!(?:postgres(?:ql)?|rediss?|mysql):\/\/)[\w.+-]+@[\w-]+\.[\w.]{2,}\b/gi,
    replacement: '[EMAIL]',
  },
]

export interface MaskOptions {
  /** Extra user-supplied patterns (source strings) applied after the builtins. */
  readonly extraPatterns?: readonly string[]
  /** Replacement mode: fixed placeholders (`mask`, default) or deterministic digests (`hash`). */
  readonly mode?: MaskMode
}

function compileRules(options?: MaskOptions): readonly MaskRule[] {
  const extra = (options?.extraPatterns ?? []).map((source, index) => {
    try {
      return { name: `extra-${index}`, pattern: new RegExp(source, 'g'), replacement: '[REDACTED]' }
    } catch {
      // An invalid user pattern is skipped; a silent skip keeps the export
      // running — the surrounding tool result already carries the raw text.
      return null
    }
  })
  return [...BUILTIN_RULES, ...(extra.filter((rule): rule is MaskRule => rule !== null))]
}

/**
 * Mask one free-text value in place under the compiled rules.
 * @param text - Raw text.
 * @param rules - Compiled rules.
 * @returns Masked text (the same reference when nothing matched).
 */
function applyRules(text: string, rules: readonly MaskRule[], mode: MaskMode): string {
  let out = text
  for (const rule of rules) {
    if (mode === 'hash') {
      // groups[0] is the full match; groups[1], when the rule defines it, is the
      // retained literal prefix (e.g. "Bearer ") that must stay verbatim.
      out = out.replace(rule.pattern, (...groups: string[]) => {
        const full = groups[0] ?? ''
        // Only a real capture group counts as a retained prefix; without one,
        // groups[1] is the match offset (a number) and must be ignored.
        const prefix = typeof groups[1] === 'string' ? groups[1] : ''
        return prefix + hashMarker(full.slice(prefix.length))
      })
    } else {
      out = out.replace(rule.pattern, rule.replacement)
    }
  }
  return out
}

/** Deterministic short digest marker: same secret → same marker, forever. */
function hashMarker(secret: string): string {
  return `#${createHash('sha256').update(secret).digest('hex').slice(0, 8)}`
}

/**
 * Mask user-visible text inside a message's content blocks. Structural
 * fields (ids, names, kinds) stay verbatim so tool-call/result pairing
 * and lineage references keep resolving.
 *
 * Structural sharing keeps the copies shallow: the message object and its
 * content array are copied only along the path to a rewritten block, and
 * every untouched block keeps referencing the input object. The input is
 * never mutated.
 * @param message - Message to mask (never mutated).
 * @param rules - Compiled rules.
 * @returns Masked message (the same reference when nothing matched).
 */
function maskMessage(message: Message, rules: readonly MaskRule[], mode: MaskMode): Message {
  const content = maskTopLevelBlocks(message.content, rules, mode)
  return content === message.content ? message : { ...message, content }
}

/**
 * Mask one top-level content-block list. Text/reasoning bodies, tool-call
 * argument strings, and (one level down) tool-result text are the only
 * rewritten fields; image/file blocks and unknown extensions pass through
 * by reference.
 * @param blocks - Original blocks (never mutated).
 * @param rules - Compiled rules.
 * @returns Masked blocks (the same reference when nothing matched).
 */
function maskTopLevelBlocks(blocks: readonly ContentBlock[], rules: readonly MaskRule[], mode: MaskMode): ContentBlock[] {
  let out: ContentBlock[] | undefined
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i] as ContentBlock
    let masked: ContentBlock
    if (block.type === 'text' || block.type === 'reasoning') {
      const text = applyRules(block.text, rules, mode)
      masked = text === block.text ? block : { ...block, text }
    } else if (block.type === 'tool-call') {
      const args = applyRules(block.arguments, rules, mode)
      masked = args === block.arguments ? block : { ...block, arguments: args }
    } else if ('content' in block) {
      const inner = maskResultText(block.content, rules, mode)
      masked = inner === block.content ? block : { ...block, content: inner }
    } else {
      masked = block
    }
    if (out === undefined) {
      // Copy lazily: slots before the first hit keep the original references.
      if (masked === block) continue
      out = blocks.slice(0, i)
    }
    // Untouched blocks after the first hit are pushed as the shared originals.
    out.push(masked)
  }
  return out ?? (blocks as ContentBlock[])
}

/**
 * Mask the nested text blocks of a tool result — text only, matching the
 * documented mask surface: no recursion into deeper structure.
 * @param blocks - Original nested blocks (never mutated).
 * @param rules - Compiled rules.
 * @returns Masked nested blocks (the same reference when nothing matched).
 */
function maskResultText(blocks: readonly ContentBlock[], rules: readonly MaskRule[], mode: MaskMode): ContentBlock[] {
  let out: ContentBlock[] | undefined
  for (let i = 0; i < blocks.length; i += 1) {
    const inner = blocks[i] as ContentBlock
    let masked: ContentBlock
    if (inner.type !== 'text') {
      masked = inner
    } else {
      const text = applyRules(inner.text, rules, mode)
      masked = text === inner.text ? inner : { ...inner, text }
    }
    if (out === undefined) {
      // Copy lazily: slots before the first hit keep the original references.
      if (masked === inner) continue
      out = blocks.slice(0, i)
    }
    // Untouched blocks after the first hit are pushed as the shared originals.
    out.push(masked)
  }
  return out ?? (blocks as ContentBlock[])
}

/**
 * Mask a read-only entry list into a new array with masked copies.
 *
 * Each output entry is a shallow copy sharing every untouched field (and
 * the whole input message when no rule hit it); only entries, messages,
 * block arrays, and blocks along the path to a rewritten text value are
 * newly allocated. Large sessions no longer pay a full deep clone per
 * message.
 * @param entries - Original entries (never mutated).
 * @param options - Mask options.
 * @returns New entry array with masked message content; entry/ordering metadata unchanged.
 */
export function maskEntries(
  entries: readonly TranscriptEntry[],
  options?: MaskOptions,
): TranscriptEntry[] {
  const rules = compileRules(options)
  const mode = options?.mode ?? 'mask'
  return entries.map((entry) => ({ ...entry, message: maskMessage(entry.message, rules, mode) }))
}

/**
 * Mask a bare string (exported for tests and direct use).
 * @param text - Raw text.
 * @param options - Mask options.
 * @returns Masked text.
 */
export function maskText(text: string, options?: MaskOptions): string {
  return applyRules(text, compileRules(options), options?.mode ?? 'mask')
}
