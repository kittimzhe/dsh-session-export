import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/index.ts'

interface RegisteredCommand {
  name?: string
  input?: { hint?: string }
}

function captureCommands(): RegisteredCommand[] {
  const defs: RegisteredCommand[] = []
  const ctx = {
    effect(fn: () => Generator) {
      const gen = fn()
      for (let step = gen.next(); !step.done; step = gen.next()) {
        // disposers are discarded in the test
      }
    },
    commands: {
      register(def: RegisteredCommand) {
        defs.push(def)
        return () => {}
      },
    },
    sessionQuery: {},
  }
  apply(ctx as unknown as Context)
  return defs
}

describe('command registrations', () => {
  it('declares input hints on all five commands so the slash menu waits for arguments', () => {
    const defs = captureCommands()
    expect(defs.map((d) => d.name).sort()).toEqual(['archive', 'bundle', 'diff', 'stats', 'transcript'])
    for (const def of defs) {
      expect(typeof def.input?.hint).toBe('string')
      expect(def.input?.hint?.length).toBeGreaterThan(0)
    }
  })

  it('carries the useful flags in the transcript hint', () => {
    const transcript = captureCommands().find((d) => d.name === 'transcript')
    expect(transcript?.input?.hint).toContain('--id')
    expect(transcript?.input?.hint).toContain('--html')
    expect(transcript?.input?.hint).toContain('--mask')
  })
})
