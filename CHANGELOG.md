## 1.12.4 — 2026-12-27

DSH 0.4.0-rc compatibility.

- **Compatibility with the DSH 0.4.0-rc train.** Peer ranges for `@deepseek-ai/dsh-commands`, `@deepseek-ai/dsh-llm`, `@deepseek-ai/dsh-session`, `@deepseek-ai/dsh-session-query`, and `@deepseek-ai/dsh-tools` gain `>=0.4.0-rc.1` (the explicit prerelease bound; semver tuple rules ignore 0.4.x prereleases otherwise). `@deepseek-ai/cordis` `^4.0.2` already covers the 4.3.x runtime shipped with 0.4.0-rc.1.
- Verified against 0.4.0-rc.1: `SessionId`, `dsh-commands` `CommandDefinition.input`, `dsh-tools` `defineTool`, and the `sessionQuery` `searchSessions`/`searchEvents` methods remain; `dsh-session-query-sqlite` still implements those FTS methods and dsh-base still mounts the `session-query-sqlite` row, so `/transcript --query` is unaffected. No code changes: the rc train keeps `SESSION_FORMAT_VERSION` 4 and the persisted `session.v4.jsonl(.zstd)` naming.

## 1.12.3 — 2026-12-20

`--out` no longer swallows trailing flags.

- **`--out <path>` stops at the next flag** in `/transcript`, `/archive`, `/diff`, and `/bundle`. `/transcript --out /tmp/notes.md --html` now writes `notes.md` as HTML instead of treating `--html` as part of the path; paths may still contain spaces (`--out /tmp/my transcripts/a.md` keeps working), and `--out` may be given only once.
- **Token-based parsing also fixes substring lookups**: `--out`/`--query` are no longer located with `indexOf` on the raw line, so a path containing `--out` or `--query` text earlier on the line can no longer shift the slice; a `/transcript --out /tmp/--query-notes.md --query fix the bug` pair parses both values correctly.
- README (en/zh) updated: `--out` takes spaced paths until the next `--flag`; `--query` remains the only flag that consumes the rest of the line.
- 8 new parser tests (318 total).

## 1.12.2 — 2026-12-17

DSH 0.3.0-rc compatibility, and slash-menu commands that wait for their arguments.

- **Compatibility with the DSH 0.3.0-rc train.** Peer ranges for `@deepseek-ai/dsh-commands`, `@deepseek-ai/dsh-llm`, `@deepseek-ai/dsh-session`, `@deepseek-ai/dsh-session-query`, and `@deepseek-ai/dsh-tools` gain `>=0.3.0-rc.1` (the explicit prerelease bound, since semver tuple rules ignore `0.3.x` ranges for prereleases). `@deepseek-ai/cordis` `^4.0.2` already covers the 4.2.x runtime. Upstream 0.3.0-rc.x keeps the `SessionEvent` surface shape and the `sessionQuery`/`commands`/`tools` methods this plugin uses; the persisted-log filename change (`session.v4.jsonl(.zstd)`) does not reach this plugin, which reads through `sessionQuery`.
- **Fix: commands selected from the slash menu wait for arguments** (#18, reported by @CloudLab-NEU). `/transcript`, `/archive`, `/stats`, `/diff`, and `/bundle` registered without an `input` declaration, so DSH treated them as bare one-shot commands and executed them immediately with empty arguments on slash-menu selection (Tab / Enter) instead of inserting the command for the user to type flags. Each registration now carries an `input: { hint }`; a new `test/commandRegistration.test.ts` locks all five definitions.
- 310 tests, including the two new registration guards.

## 1.12.1 — 2026-12-03

Memory and CPU hot-path fixes for large sessions (no behavior change: all report bytes are identical).

- Masking no longer deep-clones every message. `maskEntries` used to `structuredClone` each entry's message before redaction, amplifying large-session memory 3–4×; it now shallow-copies the entry and allocates new objects only along the path to a rewritten field — hit text/reasoning bodies, tool-call argument strings, and tool-result nested text produce a new block (and, for tool results, a new inner content array), while untouched blocks, `source`, ids, and messages with no hits keep referencing the input objects. Inputs were never mutated before and still are not; verified byte-identical output by md5 against 1.12.0 `--reproducible` artifacts (md/json/html/jsonl/manifest × mask off/on/hash, plus `--errors-only`, `--full`, and extra `maskPatterns` runs).
- HTML rendering no longer rescales error ordinals per entry. The per-error `errorNo` rescan from the head of the transcript — O(errors × entries) on large sessions — is replaced by one linear pre-pass that builds an entry-index → ordinal map with O(1) lookups. Rendered HTML is byte-identical.
- 5 new tests (input not polluted after masking with shared references, deep-nested tool-result hits with shared untouched siblings, hash-mode sharing, whole-message sharing when clean, repeated masking of one input); suite 308/308 green.

## 1.12.0 — 2026-12-02

Retrieval-filtered exports (`--query`) and machine-readable JSONL evidence slices (`--jsonl`).

- `/transcript --query <phrase>` searches first and renders second: the session-query backend's within-session full-text search (`searchEvents`, cursor-paginated) finds the events matching the phrase, and the export keeps only the rendered entries whose seq is in that hit set — intersected with `--last-turns` / `--turn` / `--turns` / `--last` / `--errors-only`. The report's filter note records the phrase, the raw hit count, and how many matched events fell outside the rendered surface; the manifest scope gains `query` / `queryHits`. Zero hits (or every hit outside the selected view) yield a hint, never an empty report. `--id <sessionId> --query <phrase>` composes for the recall → evidence-slice flow: recall locates the session, this plugin turns the hit into evidence.
- `--query` probes the engine with `typeof engine.searchEvents === 'function'` (the same structural seam dsh-session-recall declares as `RecallQueryEngine`) and fails fast with a clear degradation message when the mounted backend has no FTS capability. The `transcript_export` model tool is unchanged — `--query` is a command-plane capability for now.
- `/transcript --jsonl` writes a fourth export format: one self-contained JSON object per rendered entry (`seq` / `time` / `kind` / `role` / `text` plus optional `tool` / `error` / `turn`), UTF-8, one physical line per entry, trailing newline. Slices run through the same buildEntries → mask pre-pass → filter pipeline as every other format, so redaction holds byte-for-byte; tool arguments/results are truncated at the same limits as Markdown/HTML. No generation timestamp is embedded, so the same input renders byte-identical output with or without `--reproducible`; `--out` extension derivation and multi-format combinations follow the existing rules.
- `/bundle --format jsonl` (shorthand: `/bundle --jsonl`) packs a `transcript.jsonl` evidence slice into the review ZIP; `jsonl` joins the `ExportFormat` union, so contract `allowedFormats` pins reject or allow it like every other format.
- 36 new tests; suite 303/303 green.

## 1.11.2 — 2026-11-25

Contract now covers /bundle and the model tool; retention sweeps HTML reports and archive ZIPs; the generator version is pinned to the package.

- `/bundle` and the `transcript_export` tool now apply the same output contract as `/transcript` (shared `applyContract` / `checkFormats` / `checkPinnedDir`): `requireMask` forces masking on, and a disallowed format or an out-of-pin destination fails fast with the same `output contract: …` error plus contract summary. Previously the contract was only enforced on `/transcript`.
- `checkPinnedDir` resolves the requested path before the prefix comparison, so `--out /safe/dir/../evil/x.md` can no longer traverse out of a `pinnedDir` pin; the boundary uses a trailing separator, so sibling directories (`/safe/dir2`) stay rejected.
- Retention sweeps prune expired `.html` reports and `dsh-session-*.zip` archive ZIPs in addition to the existing artifact patterns; the prefix + suffix gate keeps `transcript-*` reports and unrelated files untouched.
- All version strings the package stamps (artifact generator lines, evidence manifests, `/stats --json`, archive `toolVersion`) now derive from one `src/version.ts` literal guard-tested against `package.json`, ending the 1.8.0 / 1.5.0 drift. Archive `toolVersion` is documented as build provenance — the archive format version remains `schemaVersion`.
- 11 new tests; suite 267/267 green.

## 1.11.1 — 2026-11-23

Peer-range compatibility release (no behavior change).

- `@deepseek-ai/dsh-*` peers widened to `^0.1.5-rc.3 || ^0.2.0 || >=0.2.2-rc.1`, covering the full 0.2.2 release-candidate train (rc.1–rc.5, the current `latest`) and every later 0.2.x stable. rc.2–rc.5 shipped search and chat-import features with no session-format changes, so the rc.1-validated runtime remains the baseline.

## 1.11.0 — 2026-11-16

Cost visibility and reproducible exports (#9/#12, #10/#11 by @Doomguy-BFG9000).

- Optional `pricing.cacheReadPerMillion` rate prices cache-read tokens separately; when configured, terminal/Markdown/HTML output shows input, cache-read, output, and total cost rows. Input and cache-read counts are disjoint per the LLM token contract, so no double-counting.
- `/transcript --reproducible` pins Markdown/HTML/JSON generation timestamps and the manifest `createdAt` to epoch zero, and default artifact names become stable — repeated reproducible exports to the same paths replace prior files and hash identically. Without the flag, real timestamps and naming behavior are unchanged.
- Both features coexist with the 1.10.0 turn-selection surface; suite 256/256 green.

## 1.10.0 — 2026-11-12

Turn-based export (#15, via #16).

- `/transcript --last-turns N` exports the last N conversation turns; `--last-turn 1` is the shorthand for a single latest turn. A turn runs from each user message to the next; an interrupted trailing turn counts, and preamble entries before the first user message are never selected.
- `/transcript --turn 42` / `--turns 40:42` export one turn or an inclusive 1-based range. Upper bounds past the last turn clamp; selections that match nothing error with the actual turn count.
- Turn selection composes with `--errors-only` and `--last` (applied first), surfaces as `Filtered view: turns 40-42 of 45` in the header, and lands in the manifest scope as a human-readable `turns` field.
- 17 new tests; suite 242/242 green.

## 1.9.2 — 2026-11-11

Crash fix for DSH 0.2.2-rc.1 session logs (#13, via #14 by fx-an).

- Markdown `/transcript` no longer crashes with `Cannot read properties of undefined (reading 'map')`: DSH 0.2.2-rc.1 logs store tool-result payloads as flat content blocks, and the Markdown renderer now handles both that runtime shape and the declared `[ToolResultBlock]` wrapper (mirroring the HTML renderer's existing guard).
- `/transcript --html` and `--json` were unaffected; Markdown export now matches them.

## 1.9.1 — 2026-11-05

Peer-range compatibility release (no behavior change).

- `@deepseek-ai/dsh-*` peers widened to `^0.1.5-rc.3 || ^0.2.0 || 0.2.2-rc.1` and `@deepseek-ai/cordis` to `^4.0.2`, ahead of the DSH 0.2.2 release train.
- Verified against `@deepseek-ai/*@0.2.2-rc.1` in a scratch install: full suite 223/223 green, typecheck clean. DSH profiles remain unaffected either way (the host satisfies peers via its shadow-scoped runtime).

## 1.9.0 — 2026-11-04

Diff-block integrity and ranking anchors (#5, #7).

- Markdown: a diff whose own content lines start with `+`/`-` no longer widens the block — the marker is re-prefixed with a space (`- -x`), so the content's own marker stays visible instead of merging into markup (#5).
- Markdown: any fenced body containing a ``` line is emitted with a four-backtick fence, so tool results that quote fenced code stay exactly one block (#5).
- HTML: each tool-ranking bar is now a keyboard-focusable link to the first call of that tool in the transcript — call rows carry stable `tc-<seq>-<block>` ids, focus outlines work in both themes, no external assets (#7).
- README "Current gaps" refreshed; both shipped items removed from the open list.

## 1.8.6 — 2026-10-10

Connection-string redaction (via #8 by varshith84).

- Database connection URLs (`postgres/redis/rediss/mysql` schemes) in exported output now have their credentials redacted: handles URL-encoded passwords, IPv6 hosts, and multi-colon passwords.
- A lookbehind guard keeps passwordless URLs (`user@host`) from being mistaken for emails.
- First external contribution to land in the package.

## 1.8.5 — 2026-10-03

Docs polish round (no runtime changes).

- Install detail completed: requirements, GitHub install route, the `cordis.patch.yml` row.
- Contributor block links the open-gap issues directly; sample outputs aligned with the shipped version.
- Community section; bilingual issue templates (`.github/ISSUE_TEMPLATE/`).
- English/Chinese README sections kept in sync.

## 1.8.4 — 2026-10-02

Contributor-first docs release.

- README (en/zh): one-liner → install → try-once → toolchain table → 6-line contributor block; competitive/config sections moved below the fold.
- "all four" corrected to the five human-plane commands (`/transcript` `/stats` `/archive` `/bundle` `/diff`).
- Roadmap replaced by Current gaps linked to issues #5–#7; shipped roadmap items remain in the CHANGELOG.
- `npm run doctor` + `@deepseek-ai/dsh-tools` softlink moved to CONTRIBUTING Step 0.
- CHANGELOG backfilled for 1.8.1–1.8.3 (missing entries below).
- README.zh.md gains the Model-facing tool (v1.3) section + official ecosystem note; GitHub issue templates added.

## 1.8.3 — 2026-09-26

Peers aligned with harness 0.1.5-rc.3; test fixture header on the v3 SessionHeader schema.

## 1.8.2 — 2026-09-21

Governance docs (CONTRIBUTING/SECURITY/CoC), CI bundle/pack verification, quick-start docs, npm repository metadata + doctor self-check, session-toolchain cross-promo.

## 1.8.1 — 2026-09-19

CI test workflow green end-to-end (optional-peer installs, legacy-peer-deps for the mixed rc lines); docs clarifying the relationship to official plugins and near-name packages.

## 1.8.0 — 2026-09-15

Semantic diff: common suffix + change classification.

- `/diff` now strips the common suffix as well as the prefix, so shared endings (e.g. the same closing turns after a mid-session divergence) no longer pollute the "only in A/B" tails.
- The divergent middle region is classified into `added` / `removed` / `changed` blocks with entry index ranges on both sides — alternating-run alignment over entry fingerprints.
- Terminal output gains a "Changes (middle region, classified)" section with ＋/－/± markers; the HTML report gains color-coded change blocks with badges and per-side entry previews.
- Summary lines now show both common-prefix and common-suffix counts.
- 6 new tests. 202/202 total, tsc clean.

## 1.7.0 — 2026-09-15

Policy pack completion: retention + output contract + stats export.

- **Retention** (`src/retention.ts`): `retentionDays` / `retentionMaxFiles` config — every successful `/transcript` run prunes old artifacts in the output directory (age cap, count cap, oldest first). Best-effort: stat/unlink failures never fail the export. Summary line appended on prune.
- **Output contract** (`src/contract.ts`): `contract` config — team-pinned constraints the model cannot weaken per run: `requireMask`, `requireMaskMode`, `allowedFormats`, `pinnedDir`. Violations fail fast with a readable explanation. `/transcript` overlays the contract after arg parsing and validates formats + destination before writing.
- **Presets upgraded**: `compliance` now pins mask-on + 90-day retention; `full` pins hash-mask + 365-day retention. Both enforce their mask mode as a contract.
- **/stats --json / --out**: machine-readable stats payload (`{generator, stats}`) to stdout or file; `--out` without `--json` writes the terminal card.
- 22 new tests (retention sweep semantics, contract overlay/checks, stats parser). 196/196 total, tsc clean.

# Changelog

## 1.2.0 — 2026-09-13

Evidence integrity release: the "deterministic evidence" positioning becomes verifiable.

- **`--manifest`** — write a `.manifest.json` sidecar for a `/transcript` run: generator, session identity, applied scope (entries, `--errors-only`, `--last`, `--full`), mask mode, and for every artifact the path, UTF-8 byte size, and SHA-256. `verifyManifest()` is exported so downstream tooling can recompute digests and prove the files are exactly what the generator wrote. Config `manifest: true` turns it on by default.
- **`--mask-hash`** — deterministic redaction: matched secrets become `#xxxxxxxx` (first 8 hex of SHA-256). The same secret always yields the same marker, so equality survives redaction without content leaking. `Bearer` prefixes stay verbatim; only the token digests. Config `maskMode: 'mask' | 'hash'` sets the default mode for `--mask`.
- Success message now reports redaction mode and the manifest path.
- README: shipped the P0 roadmap items; absolute LICENSE links (npm-page link fix).

## 1.1.0 — 2026-09-13

Report navigation and ergonomics release.

### Added

- **Per-turn folding** — the transcript groups into collapsible turn
  sections (turn number · duration · entry count); turns containing
  failures are flagged ⚠ in the summary.
- **Sticky toolbar** — for reports with 4+ turns or 12+ entries: TOC chips
  (top / timeline / tools / T1…Tn / ⚠ errors) plus a live search box.
- **Transcript search** — client-side, case-insensitive; filters entries,
  auto-expands matching turns, shows a match count; `/` focuses, `Esc`
  clears. Zero network, zero dependencies.
- **Copy buttons** — one-click copy for tool arguments, results, diffs,
  and reasoning blocks (Clipboard API with `execCommand` fallback;
  hover-revealed, hidden in print).
- Section anchors (`#timeline`, `#tools`, `#turn-N`) for deep-linking.

## 1.0.1 — 2026-09-13

- README language switcher now uses absolute GitHub URLs — the 中文 link
  works on the npm package page (npm hosts README.md only).
- Version strings report 1.0.1.

## 1.0.0 — 2026-09-13

Session replay report release: the plugin graduates from "export" to "report tooling".

### Added

- **`/transcript --html` — single-file HTML report** (zero external dependencies):
  KPI cards (messages, tool calls with failures, tokens, duration, turns, cost),
  turn timeline bars, tool ranking bars, inline-SVG token sparkline,
  error-highlighted tool results, native `<details>` folding, dark/light theme
  (system-following, toggleable, remembered), and print-to-PDF rules that
  auto-expand folds on print.
- **`/stats` command** — terminal stats card without writing files: messages,
  turns, duration, tool calls (failures attributed via callId), tokens, cost,
  per-tool ranking with bars, and an output-token sparkline. ANSI color opt-in.
- **Token cost estimation** — `pricing` config (`inputPerMillion`,
  `outputPerMillion`, `currency`); cost appears in the stats card, HTML KPI
  cards, Markdown header, and JSON output.
- **`--last <duration>`** — partial export limited to recent entries
  (`7d`/`12h`/`30m`/`90s`), same grammar as `/archive --since`.
- **`--errors-only`** — debug view: failed tool results with a two-entry
  context window; a filter note marks the output as a filtered view.
- **JSON syntax highlighting** — tool arguments and JSON results get token
  colors in the HTML report (pattern-based, zero dependencies).
- **Bilingual HTML labels** — `lang: zh | en` config (default `en`).
- **Native tooltips** — KPI cards, timeline bars, and sparkline bars carry
  `title` details; no script needed.
- **Error-jump anchor** — one click from the header to the first failed tool
  result, with smooth scroll and target highlight.
- **`--mask` / `mask` config** — redact likely secrets (Bearer headers,
  prefixed API keys, private-key blocks, emails) as a pre-render pass over
  message content, so all renderers benefit and JSON stays valid. Extra
  patterns via `maskPatterns`.
- **Mermaid diagrams in Markdown** — lineage graph (ancestor chain +
  subagent tree, self highlighted) and a turn-timeline gantt with `--full`;
  GitHub and VSCode render both natively.
- Markdown header gains duration, failed-call, and cost rows; JSON output
  gains `stats` and `filterNote`.

### Changed

- `/transcript` usage line lists the new flags; format flags compose freely
  (`--md --html --json`).
- Generator/tool version strings report 1.0.0.

### Internal

- Duration parsing shared between `/transcript --last` and `/archive --since`
  (`util/duration.ts`).
- Stats computation shared by `/stats`, HTML, Markdown, and JSON renderers.
- Test suite grown from 46 to 94 cases (stats, mask, mermaid, html, command).

## 0.2.0 — 2026-08-29

- `/archive --since <duration>` time-range filter and `--no-descendants`.
- Archive manifest lineage fields (parent session, delegation depth).

## 0.1.0 — 2026-08-23

- Initial release: `/transcript` (Markdown/JSON to a host path via
  `ctx.sessionQuery`) and `/archive` (per-session ZIPs).
