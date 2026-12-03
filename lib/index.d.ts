import { ToolDefinition } from "@deepseek-ai/dsh-tools";
import { SessionEvent, SessionHeader, SessionId } from "@deepseek-ai/dsh-session";
import { Context } from "@deepseek-ai/cordis";
import { CommandInvocation, CommandResult } from "@deepseek-ai/dsh-commands";
import { SessionEventSearchPage, SessionEventSearchRequest, SessionSearchExecContext } from "@deepseek-ai/dsh-session-query";
import { Message, TokenUsage } from "@deepseek-ai/dsh-llm";
//#region src/contract.d.ts
/** Formats the transcript pipeline can render. */
type ExportFormat = 'markdown' | 'json' | 'html' | 'jsonl';
/** Team-pinned output constraints. All fields optional; unset = not pinned. */
interface Contract {
  /** Masking must end up enabled; `--no-mask` style overrides are rejected. */
  readonly requireMask?: boolean;
  /** Masking must use this mode; conflicting per-run modes are rejected. */
  readonly requireMaskMode?: 'mask' | 'hash';
  /** Only these output formats may be produced. */
  readonly allowedFormats?: readonly ExportFormat[];
  /** Artifacts may only be written under this directory. */
  readonly pinnedDir?: string;
}
/** Transcript-level knobs the contract can override at resolution time. */
interface MaskableConfig {
  readonly mask?: boolean;
  readonly maskMode?: 'mask' | 'hash';
}
/**
 * Overlay the contract on top of user config / CLI arguments.
 *
 * Contract fields win wherever set; everything else passes through.
 * Returns a new object; never mutates inputs.
 */
declare function applyContract<C extends MaskableConfig>(contract: Contract, requested: C): C;
/**
 * Check requested output formats against the contract.
 * @returns An error string when a requested format is not allowed.
 */
declare function checkFormats(contract: Contract, requested: readonly ExportFormat[]): string | undefined;
/**
 * Check a requested output path against the pinned directory.
 *
 * The requested path (not the config value) is resolved first, so `..`
 * segments cannot smuggle a traversal past the prefix check; the boundary
 * is a trailing separator (pin + sep), so `/safe/dir2` never counts as
 * inside pin `/safe/dir`.
 *
 * @returns An error string when the path escapes the pinned directory.
 */
declare function checkPinnedDir(contract: Contract, outPath: string | undefined): string | undefined;
/** Human-readable contract summary for error tails. */
declare function describeContract(contract: Contract): string;
/** Parse a format token into ExportFormat; undefined when unknown. */
declare function parseExportFormat(token: string): ExportFormat | undefined;
//#endregion
//#region src/types.d.ts
/** One surface event projected to the message the user actually saw. */
interface TranscriptEntry {
  /** Raw-log sequence number of the source event. */
  readonly seq: number;
  /** Event time in epoch milliseconds. */
  readonly time: number;
  /** Presentation classification derived from the message itself. */
  readonly kind: 'user' | 'assistant' | 'tool-result';
  /** The derived immutable message (never null here — adapter drops nulls). */
  readonly message: Message;
  /** Token accounting, present on `assistant/message` events that reported usage. */
  readonly usage?: TokenUsage;
  /** Structured tool error, present on failed `tool/result` events. */
  readonly error?: {
    name: string;
    code: string;
  };
}
/** One log-only event summarized for the `--full` appendix. */
interface LogOnlyLine {
  readonly seq: number;
  readonly time: number;
  readonly type: string;
  /** Short human summary; renderers never assume its shape. */
  readonly summary?: string;
}
/** Lineage subset the renderers need (detached upstream records). */
interface LineageInfo {
  /** Parents from the immediate parent outward. */
  readonly ancestors: readonly {
    readonly id: string;
    readonly createdAt: number;
    readonly origin?: string;
  }[];
  /** Recursive descendant trees rooted at this session's direct children. */
  readonly descendants: readonly LineageNode[];
}
/** One node of the descendant tree. */
interface LineageNode {
  readonly id: string;
  readonly createdAt: number;
  readonly origin?: string;
  readonly children: readonly LineageNode[];
}
/** Aggregate totals for the transcript header. */
interface TranscriptTotals {
  readonly messages: number;
  readonly toolCalls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
}
/** Per-tool call accounting. */
interface ToolStat {
  readonly name: string;
  readonly calls: number;
  readonly failures: number;
}
/** Price table applied to token totals (per one million tokens). */
interface PricingConfig {
  readonly inputPerMillion?: number;
  readonly outputPerMillion?: number;
  /** Optional rate for the disjoint `cacheReadTokens` usage count. */
  readonly cacheReadPerMillion?: number;
  /** Currency label rendered next to the estimate, e.g. `'$'` or `'¥'`. */
  readonly currency?: string;
}
/** Token-cost estimate derived from usage totals. */
interface CostEstimate {
  readonly input: number;
  /** Present only when a cache-read rate was configured (including zero). */
  readonly cacheRead?: number;
  readonly output: number;
  readonly total: number;
  readonly currency: string;
}
/** Session-wide statistics computed from transcript entries. */
interface SessionStats {
  readonly messages: number;
  readonly turns: number;
  readonly toolCalls: number;
  readonly failedToolCalls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Wall-clock span from first to last entry; null with fewer than two entries. */
  readonly durationMs: number | null;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  /** Tools sorted by descending call count. */
  readonly toolBreakdown: readonly ToolStat[];
  /** Output tokens per assistant message, in log order (sparkline series). */
  readonly perAssistantTokens: readonly number[];
  readonly cost?: CostEstimate;
}
/** Everything a renderer needs, fully detached from cordis. */
interface RenderInput {
  readonly header: SessionHeader;
  readonly entries: readonly TranscriptEntry[];
  readonly lineage?: LineageInfo;
  readonly logOnly?: readonly LogOnlyLine[];
  readonly totals: TranscriptTotals;
  /** Extended statistics; renderers may omit sections when absent. */
  readonly stats?: SessionStats;
  /** Human-readable note when the entry set was filtered (`--last`, `--errors-only`). */
  readonly filterNote?: string;
  readonly generator: string;
  readonly generatedAt: number;
}
//#endregion
//#region src/mask.d.ts
/** How matched secrets are replaced. */
type MaskMode = 'mask' | 'hash';
interface MaskOptions {
  /** Extra user-supplied patterns (source strings) applied after the builtins. */
  readonly extraPatterns?: readonly string[];
  /** Replacement mode: fixed placeholders (`mask`, default) or deterministic digests (`hash`). */
  readonly mode?: MaskMode;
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
declare function maskEntries(entries: readonly TranscriptEntry[], options?: MaskOptions): TranscriptEntry[];
/**
 * Mask a bare string (exported for tests and direct use).
 * @param text - Raw text.
 * @param options - Mask options.
 * @returns Masked text.
 */
declare function maskText(text: string, options?: MaskOptions): string;
//#endregion
//#region src/manifest.d.ts
/** One produced artifact as recorded in the manifest. */
interface ManifestArtifact {
  /** Path exactly as reported to the user (relative or absolute). */
  readonly path: string;
  /** Byte length of the artifact content (UTF-8). */
  readonly bytes: number;
  /** Lowercase hex SHA-256 of the artifact content. */
  readonly sha256: string;
}
/** Which view of the session the run exported. */
interface ManifestScope {
  /** Number of rendered entries after filters. */
  readonly entries: number;
  /** True when `--errors-only` was applied. */
  readonly errorsOnly: boolean;
  /** Epoch-ms lower bound from `--last`, when given. */
  readonly since?: number;
  /** Human-readable turn selection (e.g. "turns 40-42 of 45"), when given. */
  readonly turns?: string;
  /** The `--query` search phrase, when the run intersected FTS hits. */
  readonly query?: string;
  /** Total events the query matched before the rendered-surface intersection. */
  readonly queryHits?: number;
  /** True when `--full` (log-only appendix) was applied. */
  readonly full: boolean;
}
/** The manifest document (JSON-serializable, stable key order). */
interface ExportManifest {
  readonly generator: string;
  readonly createdAt: number;
  readonly session: {
    readonly id: string;
    readonly createdAt: number;
  };
  readonly scope: ManifestScope;
  readonly mask: {
    readonly mode: 'off' | MaskMode;
  };
  readonly artifacts: readonly ManifestArtifact[];
}
/** SHA-256 (lowercase hex) of a string's UTF-8 bytes. */
declare function sha256Text(content: string): string;
/** Describe one artifact for the manifest. */
declare function describeArtifact(path: string, content: string): ManifestArtifact;
/** Assemble the manifest document. */
declare function buildManifest(input: {
  generator: string;
  createdAt: number;
  session: {
    id: string;
    createdAt: number;
  };
  scope: ManifestScope;
  mask: {
    mode: 'off' | MaskMode;
  };
  artifacts: readonly ManifestArtifact[];
}): ExportManifest;
/** Render the manifest as stable, diff-friendly JSON (2-space, trailing newline). */
declare function renderManifest(manifest: ExportManifest): string;
/** Recompute and compare digests for artifacts held as strings. */
declare function verifyManifest(manifest: ExportManifest, artifacts: ReadonlyMap<string, string>): {
  ok: boolean;
  checked: number;
  mismatches: string[];
};
//#endregion
//#region src/command.d.ts
declare const USAGE = "Usage: /transcript [path] [--id <sessionId>] [--out <path>] [--json] [--jsonl] [--md] [--html] [--full] [--last <duration>] [--last-turns <n>] [--turn <n>] [--turns <a>:<b>] [--errors-only] [--query <phrase>] [--mask] [--mask-hash] [--manifest] [--reproducible]";
/** Turn selection: the last N turns, or a 1-based inclusive turn range. */
type TurnSelection = {
  readonly kind: 'last';
  readonly n: number;
} | {
  readonly kind: 'range';
  readonly from: number;
  readonly to: number;
};
interface TranscriptArgs {
  readonly sessionId?: string;
  readonly outPath?: string;
  readonly json: boolean;
  readonly md: boolean;
  readonly html: boolean;
  readonly full: boolean;
  /** `--jsonl`: emit a JSONL evidence slice (one entry per line) alongside the other formats. */
  readonly jsonl?: boolean;
  /** `--query <phrase>`: intersect the entry set with upstream FTS hits for this phrase (phrase takes the rest of the line). */
  readonly query?: string;
  /** Epoch-millisecond lower bound from `--last`. */
  readonly since?: number;
  /** 1-based turn selection from `--last-turns` / `--turn` / `--turns`. */
  readonly turns?: TurnSelection;
  /** `--reproducible`: pin generation timestamps and default artifact names to epoch zero. */
  readonly reproducible?: boolean;
  readonly errorsOnly: boolean;
  readonly mask: boolean;
  /** `--mask-hash`: redact with deterministic digests instead of placeholders. */
  readonly maskHash: boolean;
  /** `--manifest`: write a `.manifest.json` sidecar with per-artifact sha256. */
  readonly manifest: boolean;
}
/** Parse raw command input; returns args or a usage-error string. */
declare function parseTranscriptArgs(rawInput: string): TranscriptArgs | string;
declare function id8(id: string): string;
/** Adapt append-origin surface events to renderer entries (drop nulls). */
declare function buildEntries(events: readonly SessionEvent[]): TranscriptEntry[];
/** Summarize log-only events for the --full appendix. */
declare function buildLogOnly(events: readonly SessionEvent[]): LogOnlyLine[];
declare function buildTotals(entries: readonly TranscriptEntry[]): TranscriptTotals;
/** The slice of a sessionQuery trace both the command and the tool consume. */
interface SessionTraceLike {
  ancestors: Array<{
    header: SessionHeader;
  }>;
  descendants: unknown[];
}
/**
 * The ctx.sessionQuery slice `/transcript` consumes, declared structurally
 * (like dsh-session-recall's RecallQueryEngine) so minimal test engines
 * typecheck. `searchEvents` is deliberately OPTIONAL: full-text search
 * exists only when a search-capable backend (e.g. dsh-session-query-sqlite)
 * is composed behind ctx.sessionQuery, so --query probes it at runtime with
 * `typeof engine.searchEvents === 'function'` before use.
 */
interface TranscriptQueryEngine {
  readSession(sessionId: SessionId): Promise<{
    session: SessionHeader;
    events: SessionEvent[];
  }>;
  traceSession(sessionId: SessionId): Promise<SessionTraceLike>;
  /** Within-session full-text search; present only on FTS-capable backends. */
  searchEvents?(request: SessionEventSearchRequest, exec?: SessionSearchExecContext): Promise<SessionEventSearchPage>;
}
interface TranscriptConfig {
  /** Directory used when no explicit path is given. */
  readonly defaultDir?: string;
  /** Character limit for rendered tool arguments. */
  readonly argCharLimit?: number;
  /** Character limit for rendered tool results. */
  readonly resultCharLimit?: number;
  /** Redact likely secrets in rendered output (default false; `--mask` turns it on per run). */
  readonly mask?: boolean;
  /** Replacement mode when masking: fixed placeholders (`mask`, default) or deterministic digests (`hash`). */
  readonly maskMode?: 'mask' | 'hash';
  /** Write a `.manifest.json` sidecar with per-artifact sha256 (default false; `--manifest` turns it on per run). */
  readonly manifest?: boolean;
  /** Register the model-facing `transcript_export` tool (default false — the tool appears only when the deployment opts in). */
  readonly exposeTool?: boolean;
  /** UI label language for the HTML report (default 'en'). */
  readonly lang?: 'en' | 'zh';
  /** Extra masking regex sources applied alongside the built-in rules. */
  readonly maskPatterns?: readonly string[];
  /** Token price table; cost rows appear only when both rates are set. */
  readonly pricing?: PricingConfig;
  /** Delete generated artifacts older than this many days after each export. */
  readonly retentionDays?: number;
  /** Keep at most this many artifacts per output directory. */
  readonly retentionMaxFiles?: number;
  /** Team-pinned output constraints; the model cannot weaken these per run. */
  readonly contract?: Contract;
}
//#endregion
//#region src/archive.d.ts
declare const ARCHIVE_USAGE = "Usage: /archive [--id <sessionId>] [--all] [--since <duration>] [--out <dir>] [--no-descendants]";
interface ArchiveArgs {
  readonly sessionId?: string;
  readonly all: boolean;
  readonly since?: number;
  readonly outDir?: string;
  readonly noDescendants: boolean;
}
interface ArchiveConfig {
  /** Output directory used when `/archive` is run without `--out` (default `<cwd>/.dsh-archives`). */
  readonly archiveDir?: string;
  /** Include subagent descendants when archiving a single session (default true). */
  readonly includeDescendants?: boolean;
  /** Safety cap on one `/archive --all` run (default 100). */
  readonly maxSessionsPerRun?: number;
}
/** Parse raw command input; returns args or a usage-error string. */
declare function parseArchiveArgs(rawInput: string): ArchiveArgs | string;
/** Build one session's archive ZIP; returns the bytes and the event count. */
/** Build an archive ZIP from an already-read log (pure — no ctx). */
declare function buildArchiveFromLog(log: {
  session: SessionHeader;
  events: SessionEvent[];
}): {
  zip: Uint8Array;
  eventCount: number;
};
//#endregion
//#region src/presets.d.ts
/** Built-in preset names. */
type PresetName = 'baseline' | 'compliance' | 'full';
/** Named presets — each is a partial TranscriptConfig whose fields act as fallback defaults. */
declare const PRESETS: Readonly<Record<PresetName, Partial<TranscriptConfig>>>;
/**
 * Resolve a named preset against explicit config.
 *
 * The preset fills in defaults first; the caller's config overrides
 * everything. Returns a new object; never mutates the input.
 */
declare function resolvePreset<C extends {
  preset?: PresetName;
}>(config?: C): C & Partial<TranscriptConfig>;
//#endregion
//#region src/bundleCommand.d.ts
/** /bundle = zip: no extra config beyond what /transcript and /archive already share. */
type BundleConfig = TranscriptConfig;
interface BundleArgs {
  sessionId?: string;
  md: boolean;
  html: boolean;
  json: boolean;
  /** `--format jsonl`: pack a JSONL evidence slice as the transcript part. */
  jsonl?: boolean;
  errorsOnly: boolean;
  since?: number;
  mask: boolean;
  manifest: boolean;
  noTranscript: boolean;
  noArchive: boolean;
  outPath?: string;
}
declare const BUNDLE_USAGE: string;
/** Parse `/bundle` arguments. Returns a string on error. */
declare function parseBundleArgs(rest: string): BundleArgs | string;
/** Execute `/bundle` — read, build, zip, write. */
declare function executeBundle(ctx: Context, invocation: CommandInvocation, config?: BundleConfig): Promise<CommandResult>;
//#endregion
//#region src/diffCommand.d.ts
interface DiffArgs {
  sessionIdA: string;
  sessionIdB: string;
  html: boolean;
  outPath?: string;
}
interface DiffTotals {
  a: TranscriptTotals;
  b: TranscriptTotals;
  delta: {
    messages: number;
    toolCalls: number;
    inputTokens: number;
    outputTokens: number;
  };
}
/** Change classification for one divergent region. */
type ChangeKind = 'added' | 'removed' | 'changed';
/** One classified divergence block between the two sessions. */
interface ChangeBlock {
  readonly kind: ChangeKind;
  /** Index range in A's entries (changed: the A side; removed: the A-only run). */
  readonly rangeA: readonly [number, number];
  /** Index range in B's entries (changed: the B side; added: the B-only run). */
  readonly rangeB: readonly [number, number];
  readonly entriesA: readonly TranscriptEntry[];
  readonly entriesB: readonly TranscriptEntry[];
}
interface DiffResult {
  sessionA: {
    id: string;
    createdAt: number;
    cwd?: string;
  };
  sessionB: {
    id: string;
    createdAt: number;
    cwd?: string;
  };
  totalA: number;
  totalB: number;
  commonPrefixLen: number;
  commonSuffixLen: number;
  tailA: TranscriptEntry[];
  tailB: TranscriptEntry[];
  totals: DiffTotals;
  /** Classified divergence blocks (middle region only), in log order. */
  changes: readonly ChangeBlock[];
}
declare const DIFF_USAGE: string;
/** Parse `/diff` arguments. Returns a string on error. */
declare function parseDiffArgs(rest: string): DiffArgs | string;
/** Create a stable content fingerprint for one entry — used for LCP matching. */
declare function entryFingerprint(entry: TranscriptEntry): string;
/** Compute the diff of two entry arrays. */
declare function diffSessions(entriesA: readonly TranscriptEntry[], entriesB: readonly TranscriptEntry[]): {
  commonPrefixLen: number;
  commonSuffixLen: number;
  tailA: TranscriptEntry[];
  tailB: TranscriptEntry[];
  changes: ChangeBlock[];
};
/** Render a compact terminal diff summary. */
declare function renderTerminalDiff(result: DiffResult): string;
/** Execute `/diff` — read two sessions, compute diff, render. */
declare function executeDiff(ctx: Context, invocation: CommandInvocation, config?: TranscriptConfig): Promise<CommandResult>;
//#endregion
//#region src/render/markdown.d.ts
interface MarkdownRenderOptions {
  readonly argCharLimit: number;
  readonly resultCharLimit: number;
}
declare const defaultMarkdownOptions: MarkdownRenderOptions;
/** Render the complete Markdown transcript. */
declare function renderMarkdown(input: RenderInput, options?: Partial<MarkdownRenderOptions>): string;
//#endregion
//#region src/render/json.d.ts
/** Render the complete JSON transcript document. */
declare function renderJson(input: RenderInput): string;
//#endregion
//#region src/render/jsonl.d.ts
interface JsonlRenderOptions {
  /** Character cap for tool-call arguments inside `text` (same default as Markdown/HTML). */
  readonly argCharLimit: number;
  /** Character cap per tool-result block inside `text` (same default as Markdown/HTML). */
  readonly resultCharLimit: number;
}
declare const defaultJsonlOptions: JsonlRenderOptions;
/** One JSONL line: one rendered transcript entry as a self-contained object. */
interface JsonlLine {
  /** Raw-log sequence number of the source event (stable citation anchor). */
  readonly seq: number;
  /** Event time in epoch milliseconds. */
  readonly time: number;
  /** Presentation classification: 'user' | 'assistant' | 'tool-result'. */
  readonly kind: string;
  /** Message role as recorded ('user' for tool-result messages, mirroring buildEntries). */
  readonly role?: string;
  /** Flattened text of the entry: prose blocks verbatim (trimmed), tool calls as `name + arguments`, tool results as their inner text. */
  readonly text: string;
  /** Tool names involved: comma-joined tool-call block names, or the failed tool's name on tool-result entries. */
  readonly tool?: string;
  /** True when the entry carries a structured tool error or an error-flagged result block. */
  readonly error?: boolean;
  /** 1-based turn number (a turn starts at each user message); absent for preamble entries before the first user message. */
  readonly turn?: number;
}
/**
 * Render the JSONL evidence slice: one JSON object per line, UTF-8, trailing
 * newline on the last line. No header/footer line is emitted — scope and
 * mask provenance live in the manifest sidecar and the other formats.
 */
declare function renderJsonl(input: RenderInput, options?: Partial<JsonlRenderOptions>): string;
//#endregion
//#region src/render/html.d.ts
/** Report label language; English is the default. */
type ReportLang = 'en' | 'zh';
interface HtmlRenderOptions {
  readonly argCharLimit: number;
  readonly resultCharLimit: number;
  /** UI label language for the report (default `'en'`). */
  readonly lang?: ReportLang;
}
declare const defaultHtmlOptions: HtmlRenderOptions;
/** Render the complete single-file HTML report. */
declare function renderHtml(input: RenderInput, options?: Partial<HtmlRenderOptions>): string;
//#endregion
//#region src/render/mermaid.d.ts
/**
 * Render the lineage (ancestors + descendants + self) as a `graph TD` block.
 * @param lineage - Lineage info from `traceSession`.
 * @param selfId - This session's id (rendered as the highlighted root).
 * @returns The Mermaid block, or null when the lineage is empty.
 */
declare function renderLineageMermaid(lineage: LineageInfo, selfId: string): string | null;
/**
 * Render per-turn durations as a `gantt` block. A turn spans from one user
 * message to the next (the last turn ends at the final entry).
 * @param entries - Transcript entries in log order.
 * @returns The Mermaid block, or null with fewer than two turns.
 */
declare function renderTimelineMermaid(entries: readonly TranscriptEntry[]): string | null;
//#endregion
//#region src/stats.d.ts
/** Format a duration in milliseconds as a compact human label. */
declare function formatDuration(ms: number): string;
/**
 * Compute session-wide statistics from transcript entries.
 * @param entries - Transcript entries in log order.
 * @param pricing - Optional price table; cost fields appear only when both
 *   per-million rates are set.
 * @returns Aggregated statistics.
 */
declare function computeStats(entries: readonly TranscriptEntry[], pricing?: PricingConfig): SessionStats;
/**
 * Render a numeric series as a compact sparkline string.
 * @param series - Numbers (zero-safe; all-zero renders as a flat line).
 * @returns One glyph per value.
 */
declare function sparkline(series: readonly number[]): string;
interface StatsCardOptions {
  /** Emit ANSI color escapes (default false — plain text everywhere). */
  readonly color?: boolean;
}
/**
 * Format statistics as a terminal card.
 * @param stats - Computed session statistics.
 * @param options - Card options.
 * @returns Multi-line card text (no trailing newline).
 */
declare function formatStatsCard(stats: SessionStats, options?: StatsCardOptions): string;
//#endregion
//#region src/statsCommand.d.ts
declare const STATS_USAGE = "Usage: /stats [--id <sessionId>] [--json] [--out <path>]";
/** StatsArgs: --id selects the session; --json emits machine-readable output; --out writes to a file. */
interface StatsArgs {
  readonly sessionId?: string;
  readonly json?: boolean;
  readonly outPath?: string;
}
/** Parse raw command input; returns args or a usage-error string. */
declare function parseStatsArgs(rawInput: string): StatsArgs | string;
//#endregion
//#region src/retention.d.ts
/** One pruned file, as reported in the summary line. */
interface PrunedFile {
  readonly path: string;
  readonly mtimeMs: number;
}
/** Result of one retention sweep. */
interface RetentionResult {
  /** Files deleted this sweep (already unlinked; failures skipped). */
  readonly deleted: readonly PrunedFile[];
  /** Number of files considered (matched artifact pattern in dir). */
  readonly considered: number;
}
/** Retention knobs; both optional, at least one must be set to prune anything. */
interface RetentionOptions {
  /** Delete artifacts older than this many days. */
  readonly retentionDays?: number;
  /** Keep at most this many artifacts (oldest deleted first). */
  readonly retentionMaxFiles?: number;
}
/** Validate retention options; returns an error string when misconfigured. */
declare function validateRetention(options: RetentionOptions): string | undefined;
/**
 * Prune generated artifacts in `dir` according to `options`.
 *
 * Never throws: unreadable directories, unstat-able files, and unlink
 * failures are skipped silently — retention must not break an export.
 * The directory is created when missing so callers need not pre-create.
 *
 * @param dir - Directory to sweep (e.g. `<cwd>/dsh-transcripts`).
 * @param options - Days / max-files caps; unset caps are not enforced.
 * @returns The deletion summary for the command's tail line.
 */
declare function applyRetention(dir: string, options: RetentionOptions): Promise<RetentionResult>;
/** Render the one-line retention summary appended after a successful export. */
declare function describeRetention(result: RetentionResult): string;
//#endregion
//#region src/exportTool.d.ts
/** The ctx.sessionQuery surface this tool consumes (structural, for testability). */
interface ExportEngine {
  readSession(sessionId: SessionId): Promise<{
    session: SessionHeader;
    events: SessionEvent[];
  }>;
  traceSession(sessionId: SessionId): Promise<SessionTraceLike>;
  /**
   * Within-session full-text search, optional on this seam: only FTS-capable
   * backends (e.g. dsh-session-query-sqlite) implement it. The command
   * surface probes this at runtime for `--query`; this tool does not use it
   * yet, so a minimal engine without it stays valid here.
   */
  searchEvents?(request: SessionEventSearchRequest, exec?: SessionSearchExecContext): Promise<SessionEventSearchPage>;
}
declare const EXPORT_TOOL_DESCRIPTION: string;
/** The tool's canonical result, validated against the output schema. */
interface ExportToolResult {
  sessionId: string;
  format: 'md' | 'html' | 'json';
  written: string[];
  manifest: string | null;
  messages: number;
  toolCalls: number;
  tokens: number;
  maskMode: 'off' | 'mask' | 'hash';
  error: string | null;
}
/**
 * Build the `transcript_export` ToolDefinition around a sessionQuery engine.
 * Pure construction — no registration happens here.
 */
declare function createExportTool(config?: TranscriptConfig, engine?: ExportEngine): ToolDefinition;
//#endregion
//#region src/render/diff.d.ts
/**
 * Render `str_replace_editor` tool-call arguments as a unified-diff-looking
 * fenced block. Only that tool's argument shape is understood; every other
 * tool falls back to pretty-printed JSON in the markdown renderer.
 */
/** Parse the raw JSON arguments string of a tool call; null when not JSON. */
declare function parseToolArguments(raw: string): unknown | null;
/**
 * Build a ```diff fenced body for an editor replacement, or null when the
 * arguments do not describe one.
 */
declare function renderEditorDiff(args: unknown): string | null;
/**
 * Render a tool call's arguments as a diff body when the tool is a known
 * file-mutating editor (`str_replace_editor`, `edit`, or `write`); null for
 * anything else or for arguments that describe no mutation. Deployment tool
 * names differ (package names vs registered names), so all three are covered.
 */
declare function renderToolDiff(toolName: string, args: unknown): string | null;
//#endregion
//#region src/util/zip.d.ts
interface ZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
}
/** Build one DEFLATE-compressed ZIP archive over the given entries. */
declare function buildZip(entries: readonly ZipEntry[], nowMs?: number): Uint8Array;
//#endregion
//#region src/index.d.ts
declare const name = "session-export";
declare const inject: string[];
/** Combined plugin configuration (flat, backward compatible with v0.1.0). */
type SessionExportConfig = TranscriptConfig & ArchiveConfig & {
  /** One-line policy pack shortcut: 'baseline' (default), 'compliance', or 'full'. Preset defaults are applied first; explicit config rows override. */
  readonly preset?: PresetName;
};
/** Plugin entry: mount the /transcript and /archive commands. */
declare function apply(ctx: Context, config?: SessionExportConfig): void;
//#endregion
export { ARCHIVE_USAGE, type ArchiveArgs, type ArchiveConfig, BUNDLE_USAGE, type BundleArgs, type BundleConfig, type Contract, type CostEstimate, DIFF_USAGE, type DiffArgs, type DiffResult, type DiffTotals, EXPORT_TOOL_DESCRIPTION, type ExportEngine, type ExportFormat, type ExportManifest, type ExportToolResult, type HtmlRenderOptions, type JsonlLine, type JsonlRenderOptions, type LineageInfo, type LineageNode, type LogOnlyLine, type ManifestArtifact, type ManifestScope, type MarkdownRenderOptions, type MaskMode, type MaskOptions, PRESETS, type PresetName, type PricingConfig, type PrunedFile, type RenderInput, type ReportLang, type RetentionOptions, type RetentionResult, STATS_USAGE, SessionExportConfig, type SessionStats, type StatsCardOptions, type ToolStat, type TranscriptConfig, type TranscriptEntry, type TranscriptQueryEngine, type TranscriptTotals, USAGE, type ZipEntry, apply, applyContract, applyRetention, buildArchiveFromLog, buildEntries, buildLogOnly, buildManifest, buildTotals, buildZip, checkFormats, checkPinnedDir, computeStats, createExportTool, defaultHtmlOptions, defaultJsonlOptions, defaultMarkdownOptions, describeArtifact, describeContract, describeRetention, diffSessions, entryFingerprint, executeBundle, executeDiff, formatDuration, formatStatsCard, id8, inject, maskEntries, maskText, name, parseArchiveArgs, parseBundleArgs, parseDiffArgs, parseExportFormat, parseStatsArgs, parseToolArguments, parseTranscriptArgs, renderEditorDiff, renderHtml, renderJson, renderJsonl, renderLineageMermaid, renderManifest, renderMarkdown, renderTerminalDiff, renderTimelineMermaid, renderToolDiff, resolvePreset, sha256Text, sparkline, validateRetention, verifyManifest };