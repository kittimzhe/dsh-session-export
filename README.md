# dsh-session-export

English | [中文](https://github.com/kittimzhe/dsh-session-export/blob/main/README.zh.md)

[![CI](https://github.com/kittimzhe/dsh-session-export/actions/workflows/test.yml/badge.svg)](https://github.com/kittimzhe/dsh-session-export/actions/workflows/test.yml) [![npm version](https://img.shields.io/npm/v/dsh-session-export)](https://www.npmjs.com/package/dsh-session-export) [![npm downloads](https://img.shields.io/npm/dm/dsh-session-export)](https://www.npmjs.com/package/dsh-session-export) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/kittimzhe/dsh-session-export/blob/main/LICENSE)

**If this plugin helps you, a ⭐ helps other DSH users find it.**

Deterministic session evidence reports for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): `/transcript` writes a **styled single-file HTML report** or Markdown/JSON/JSONL transcript, `/stats` prints a terminal stats card, and `/archive` writes raw session logs as per-session ZIPs — all to a **host path**, on any persistence backend (JSONL or SQLite).

**Reads the session log itself through `ctx.sessionQuery` — no recorder, no resident memory, no drift.** Sessions that existed before the plugin was installed export just as well as live ones.

## Install

**Requirements**: Node.js 20 or 22 · a DeepSeek Harness profile that mounts the `commands` and `sessionQuery` services (the shipped `web` / `agent` profiles qualify).

```sh
dsh plugin --profile web add dsh-session-export
```

## Try it once

Inside any session:

```text
/transcript --html
```

```text
Exported 23 messages (41 tool calls, 128450 tokens) → /path/to/cwd/dsh-transcripts/transcript-a1b2c3d4-20260929T101530.html
```

One self-contained HTML file — KPI cards, turn timeline, tool ranking, error highlighting, dark/light theme — opens offline, prints to PDF.

## The session toolchain

| Plugin | Layer | Answers |
|---|---|---|
| **`dsh-session-export`** | **Evidence** | **"What exactly happened in this session?"** |
| [`dsh-session-recall`](https://www.npmjs.com/package/dsh-session-recall) | Memory | "What did I do before, and where is it?" |
| [`dsh-session-eval`](https://www.npmjs.com/package/dsh-session-eval) | Measurement | "Was that session good? Is the trend improving?" |

All three read through the same trusted `ctx.sessionQuery` seam.

## Contributing

- **Local dev**: `npm ci && npm run doctor && npm run typecheck && npm test && npm run bundle` (Node 20 or 22; `npm run doctor` fixes the unpublished peer dep — see [CONTRIBUTING.md](CONTRIBUTING.md) Step 0).
- **Start in the source**: [`src/render/html.ts`](src/render/html.ts), [`src/render/markdown.ts`](src/render/markdown.ts), [`src/mask.ts`](src/mask.ts) — the full source map is in [CONTRIBUTING.md](CONTRIBUTING.md).
- **Open gaps**: [#5](https://github.com/kittimzhe/dsh-session-export/issues/5), [#6](https://github.com/kittimzhe/dsh-session-export/issues/6), [#7](https://github.com/kittimzhe/dsh-session-export/issues/7) — or browse [issues labeled `good first issue`](https://github.com/kittimzhe/dsh-session-export/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).
- **Rules**: behavior changes need tests; doc changes must update `README.md` and `README.zh.md` in sync; releases belong to the maintainer. Details: [CONTRIBUTING.md](CONTRIBUTING.md).

## Commands

| Input | Result |
|---|---|
| `/transcript` | Export the current session → `<session cwd>/dsh-transcripts/transcript-<id8>-<timestamp>.md` |
| `/transcript --html` | **Single-file HTML report**: KPI cards, turn timeline, tool ranking, error highlighting, dark/light theme, print-to-PDF |
| `/transcript --json` / `--md` / `--html` / `--jsonl` | Pick any combination of formats |
| `/transcript <path>` / `--out <path>` | Write to the given path (spaces allowed after `--out`; parsing stops at the next `--flag`, so flags may follow it) |
| `/transcript --id <sessionId>` | Export another session |
| `/transcript --query <phrase>` | **Retrieval-filtered export**: keep only the entries the session-query full-text search matches, intersected with the other filters (needs a search-capable backend, e.g. the shipped SQLite one) |
| `/transcript --jsonl` | **JSONL evidence slice**: one JSON object per entry (`seq`/`time`/`kind`/`role`/`text` plus optional `tool`/`error`/`turn`) — same pipeline as the other formats, masking included |
| `/transcript --last 30m` | **Partial export**: entries from the last 30 minutes (`7d`/`12h`/`30m`/`90s`) |
| `/transcript --last-turns 3` | **Turn-based export**: the last 3 conversation turns (a turn = user message → next user message; an incomplete trailing turn counts) |
| `/transcript --turn 42` / `--turns 40:42` | Export one turn or an inclusive turn range, 1-based; ranges past the end clamp, empty selections error with the actual turn count |
| `/transcript --errors-only` | **Debug view**: failed tool results with a two-entry context window |
| `/transcript --mask` | **Redact likely secrets** (API keys, bearer tokens, private keys, emails, database URL credentials) from the output |
| `/transcript --mask-hash` | **Deterministic redaction**: secrets become `#xxxxxxxx` digests — same secret → same marker, equality survives redaction |
| `/transcript --manifest` | **Evidence manifest**: write a `.manifest.json` sidecar with byte size + SHA-256 for every artifact of this run |
| `/transcript --reproducible` | Pin report/manifest generation timestamps to epoch zero and use stable default filenames; repeated exports to the same paths replace those files with byte-identical output for the same log and options |
| `/transcript --full` | Append log-only events + Mermaid turn timeline |
| `/stats` | **Terminal stats card**: messages, turns, duration, tool calls (with failures), tokens, cost, per-tool ranking, sparkline — no files written |
| `/bundle` | **Review ZIP**: transcript report(s) + raw JSONL archive + sha256 evidence manifest — one command for audit/review workflows |
| `/bundle --jsonl` / `--format jsonl` | Pack a JSONL evidence slice (`transcript.jsonl`) into the review ZIP |
| `/bundle --mask --manifest` | Redacted transcript + evidence manifest |
| `/bundle --no-archive` | Transcript-only review pack |
| `/archive` | Archive the current session (incl. subagent descendants) → per-session ZIP |
| `/archive --all --since 7d` | Batch-archive every session from the last 7 days |
| `/diff <id1> <id2>` | **Session diff**: compare two sessions — common prefix, unique tails, stats delta (terminal or `--html` report) |

Like every `ctx.commands` command, all five run on the human-command plane: results never enter model history and cost zero tokens.

## Query-filtered export (`--query`, v1.12)

`/transcript --query <phrase>` searches first and renders second: the session-query backend's full-text search finds the events matching the phrase inside one session, and the export keeps only the rendered entries whose seq is in that hit set — **intersected** with `--last-turns` / `--turn` / `--turns` / `--last` / `--errors-only` like every other filter. The phrase takes the rest of the command line, so multi-word queries need no quoting (put `--query` last; unlike `--out`, it consumes the remaining tokens). The report's filter note and the manifest scope record the phrase, the raw hit count, and how many matched events fell outside the rendered surface (log-only events can match the search but never render).

**Upstream locates, this plugin turns the hit into evidence**: `dsh-session-recall` finds the session, then `/transcript --id <hit sessionId> --query <phrase>` produces the evidence slice for exactly that conversation — the intended one-liner for cross-session review.

- **Capability probe**: only backends that implement `searchEvents` (e.g. the shipped `dsh-session-query-sqlite`) support `--query`. Without one the command fails fast with a clear degradation message instead of silently exporting everything.
- **Zero hits** produce a hint ("try another phrase, or drop `--query`"), never an empty report; the same applies when every hit falls outside the selected turns.
- The model-facing `transcript_export` tool is unchanged in this release — `--query` is a command-plane capability for now.

## JSONL evidence slices (`--jsonl`, v1.12)

`/transcript --jsonl` adds a fourth export format: one self-contained JSON object per rendered entry, UTF-8, one physical line each, trailing newline:

```jsonl
{"seq":2,"time":1700000000002,"kind":"assistant","role":"assistant","text":"on it, reading the css\nbash {\"cmd\":\"grep -rn resume .\"}","tool":"bash","turn":1}
```

Every line carries `seq`, `time`, `kind` (`user` / `assistant` / `tool-result`), `role`, and the flattened `text` (prose verbatim, tool calls as `name + arguments`, tool results as their inner text, truncated at the same limits as Markdown/HTML), plus optional `tool` (tool names involved), `error` (structured error or error-flagged result), and the 1-based `turn` number (absent on preamble entries). Slices run through the exact same pipeline as the other formats — buildEntries → mask pre-pass → filters (including `--query`) — so the redaction promise holds line by line, never emitting unmasked raw events. No header line and no generation timestamp is embedded, so the same input always renders byte-identical output (with or without `--reproducible`); scope and mask provenance live in the manifest sidecar and the other formats. `--out` extension derivation and multi-format combinations follow the existing rules, and `/bundle --format jsonl` packs `transcript.jsonl` into the review ZIP.

## Positioning

`dsh-session-export` is a **session evidence layer**, not a memory optimizer.

- It focuses on **auditability** (what happened, in which order, with what failures).
- It focuses on **reproducibility** (stable outputs, portable files, deterministic render).
- It focuses on **operations** (batch archive, host-path artifacts, print-ready reports).

If your primary goal is context compression or long-term semantic memory, use a memory framework; if your primary goal is evidence, review, and postmortem quality, use this plugin.

## Why

The shipped `@deepseek-ai/dsh-session-log-export` downloads a raw JSONL/zstd ZIP through the browser and supports the JSONL backend only. This plugin covers what it explicitly defers (see the competitive table below).

Transcript semantics follow `@deepseek-ai/dsh-session/surface`: the plugin renders **append-origin surface events** — everything the user actually saw — instead of the model-visible surface, whose compaction replacements would erase conversation the user already read.

## Design lineage

This plugin belongs to the same ecosystem and packaging system as DeepSeek's published agent-system research prototype [`deepseek-ai/dsh-superagent-prototype`](https://github.com/deepseek-ai/dsh-superagent-prototype) (*Exploring Super-agent Design: Towards a More Autonomous Agent System*): both are DSH bundles assembled through `cordis.patch.yml`. Two principles from that design system carry over directly:

- **Attention economics.** Every surface a plugin adds spends human attention, and anything that cannot justify its cost is dropped. This plugin adds no ambient UI — everything runs through commands, and the deliverable is a self-contained report you open when needed. Evidence costs attention only when read.
- **External text is pure data.** Reports embed conversation content verbatim because transcripts are evidence, not instructions; nothing in the export pipeline feeds transcript text back into a prompt.

## Competitive context

| Capability focus | Official `/export` | Recorder-style exporter | Memory frameworks | `dsh-session-export` |
|---|---|---|---|---|
| Primary outcome | Raw artifact download | Human-readable transcript | Context/memory optimization | **Evidence-grade replay report** |
| Data source | Raw log package | Side-channel listener | Derived memory structures | **Canonical session log (`sessionQuery`)** |
| Historical coverage | Backend-limited | Often partial without backfill | Usually selective recall | **Full history (incl. pre-install sessions)** |
| Persistence backends | JSONL only | What the listener saw | Framework-specific | **Any backend (JSONL, SQLite, …)** |
| Stats | — | In-panel counters | Framework-specific | **`/stats` card + cost estimate + tool ranking** |
| Lineage / diffs / timeline | — | — | — | **Mermaid lineage, editor diffs, turn timeline** |
| Batch | — | — | — | **`/archive --all --since`** |
| Operational artifacts | Browser ZIP | Usually one-off exports | Memory state / indexes | **HTML/MD/JSON/JSONL + `/stats` + `/archive` ZIPs** |

Official ecosystem note (2026-09): the official `@deepseek-ai/dsh-session-log-export` (browser download of raw JSONL/zstd ZIP, JSONL backend only) and `@deepseek-ai/dsh-session-stats` (base stats projection) are the raw-utility layer; this plugin is the evidence layer built on top — deterministic replay reports, SHA-256 manifests, redaction, policy packs, output contracts, `/diff` and `/bundle`.

## Model-facing tool (v1.3)

Set `exposeTool: true` to register `transcript_export` — the same export kernel as a typed tool the model can call. The intended bridge: a `dsh-session-recall` hit returns a `sessionId`; the model hands it to `transcript_export` and the user gets a full evidence report on disk. One format per call (`html` default, `md` / `json`), optional `mask` / `manifest` / `last`; files always land in the standard `dsh-transcripts` directory (or `defaultDir`), with timestamped names that never overwrite. The tool is opt-in because it puts a host-file write in the model's hands. The 1.12 `--query` and `--jsonl` surfaces are command-plane capabilities for now; the tool's parameters are unchanged.

## The HTML report

![HTML report (light theme)](https://github.com/kittimzhe/dsh-session-export/raw/main/docs/samples/report-light.png)
![HTML report (dark theme)](https://github.com/kittimzhe/dsh-session-export/raw/main/docs/samples/report-dark.png)

`/transcript --html` writes one self-contained file — no external CSS/JS, opens offline:

- **KPI cards**: messages, tool calls (failed highlighted), tokens in/out, duration, turns, cost
- **Turn timeline**: one colored bar per turn, proportional to wall-clock share
- **Tool ranking**: horizontal bars with per-tool failure counts
- **Token sparkline**: inline SVG, output tokens per assistant message
- **Error focus**: failed tool results get a red border, banner, and auto-open; a header link jumps straight to the first failure
- **JSON syntax highlighting**: tool arguments and JSON results get token colors (keys blue, strings green, numbers amber) — no external highlighter
- **Bilingual labels**: `lang: zh` renders the entire report in Chinese; default is English
- **Native tooltips**: hover KPI cards, timeline bars, and sparkline bars for details
- **Native folding**: tool arguments/results and reasoning in `<details>`
- **Per-turn folding**: the transcript groups into collapsible turns (duration · entry count · ⚠ flag); the sticky toolbar gives TOC chips + live search (`/` to focus) for long reports
- **Copy buttons**: one click to copy any tool argument/result/diff/reasoning block
- **Dark/light theme**: follows `prefers-color-scheme`, toggle button, remembered
- **Print → PDF**: `@media print` rules; printing auto-expands all folds — archival copies in one Cmd+P

Markdown output gains a **Mermaid lineage graph** (GitHub/VSCode render it natively) and a Mermaid turn-timeline gantt with `--full`.

## Cost estimation

Set a price table once and every export/stats run shows the estimated cost:

```yaml
- id: session-export
  name: 'dsh-session-export'
  config:
    pricing:
      inputPerMillion: 0.27   # your per-1M-input-token price
      outputPerMillion: 1.10  # your per-1M-output-token price
      currency: '$'           # label rendered next to the estimate
```

Optionally set `pricing.cacheReadPerMillion` to price cache-read tokens separately. Usage counts are disjoint: `inputTokens` is uncached input, and `cacheReadTokens` is additional cached input. With this rate (including zero), terminal, Markdown, and HTML cards show input / cache-read / output costs and their total. Without it, the existing two-rate estimate and output are unchanged.

## Install (out-of-tree plugin)

From npm:

```sh
dsh plugin --profile web add dsh-session-export
```

Or from GitHub:

```sh
dsh plugin --profile web add github:kittimzhe/dsh-session-export
```

Then add to the profile's `cordis.patch.yml` (the row requires `commands` and `sessionQuery` services, which the shipped profiles already mount):

```yaml
- id: session-export
  name: 'dsh-session-export'
```

## Configuration

Plugin row config (all optional):

```yaml
- id: session-export
  name: 'dsh-session-export'
  config:
    preset: compliance                 # one-line policy pack: 'baseline' (default), 'compliance', 'full'
    defaultDir: /absolute/output/dir   # default: session cwd + dsh-transcripts/
    argCharLimit: 512                  # rendered tool-argument cap
    resultCharLimit: 2048              # rendered tool-result cap
    lang: zh                           # HTML report labels: 'en' (default) or 'zh'
    mask: true                         # redact secrets by default (--mask per run)
    maskMode: hash                     # replacement mode: 'mask' (placeholders, default) or 'hash' (deterministic digests)
    maskPatterns: ['OPS-\d+']          # extra masking regexes
    manifest: true                     # write a .manifest.json sidecar by default (--manifest per run)
    exposeTool: true                   # register the model-facing transcript_export tool (default false)
    pricing: { inputPerMillion: 0.27, outputPerMillion: 1.10, currency: '$' }
    archiveDir: /absolute/output/dir   # default: session cwd + .dsh-archives/
    includeDescendants: true           # /archive --id default
    maxSessionsPerRun: 100             # safety cap on /archive --all
```

## What the Markdown contains

- Header table: session id, project, created, agent preset, message/tool-call counts (failures), token totals, duration, cost, generator
- Lineage: Mermaid graph + ancestor chain and recursive subagent descendant tree
- Transcript in log order: user messages, assistant messages (provider/model provenance, token usage, collapsible reasoning), tool calls (arguments truncated; `str_replace_editor` rendered as ```diff blocks), tool results (error-aware)
- `--full`: Mermaid turn timeline + log-only events appendix

## Current gaps

Shipped roadmap items live in the [CHANGELOG](CHANGELOG.md). Open work is tracked in [issues](https://github.com/kittimzhe/dsh-session-export/issues); the former top three (#5 diff-block widening, #6 connection-string redaction, #7 ranking anchors) all shipped.

## Known limitations

- Exports run through the trusted `ctx.sessionQuery` seam; a composition without it cannot mount this plugin.
- `--query` needs a session-query backend with full-text search (the shipped SQLite one); without it the command degrades to a clear error instead of silently ignoring the flag.
- JSONL slices embed no header or generation metadata — scope and mask provenance live in the manifest sidecar and the other formats.
- Token totals sum per-assistant-message `usage` records; steps whose adapter reported no usage contribute zero.
- Cost is an estimate from configured list prices; cache reads are priced separately only with `pricing.cacheReadPerMillion`. Cache-write pricing is not modeled.
- Masking is pattern-based and best-effort: it redacts common credential shapes, not all possible secrets.
- Markdown escapes only what can break a block: diff content lines starting with `+`/`-` are re-prefixed with a space, and bodies containing a ``` line get a four-backtick fence; other content passes through verbatim.
- `/archive` is export-only: there is no restore/import because DSH exposes no write-side session seam, so the ZIP is a backup, not a round-trip.

## Development

```bash
npm ci
npm run doctor      # peer-dep self-check — see CONTRIBUTING.md Step 0
npm run typecheck   # tsc --noEmit
npm test            # vitest run
npm run bundle      # tsdown -> lib/
```

## License

[MIT](LICENSE)

## Support

If `dsh-session-export` saves you time, a star helps other DSH users find it — and tells us the toolchain is worth continuing.

## Community

- [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Code of Conduct](CODE_OF_CONDUCT.md)
