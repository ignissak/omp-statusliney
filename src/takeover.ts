/**
 * The statusline takeover on omp 19. omp draws its status line through pi-tui
 * role painters; the plugin replaces three of them (the composer's top
 * chrome, the panel under the composer, the standalone bar) and adds its own
 * for the above-editor rows, keeping omp's originals so it can hand the bar
 * back. Three omp functions are wrapped:
 *
 * - `statusLineHost.getSettings`: the settings omp's status line computes its
 *   facts for gain every built-in segment the plugin's layout shows, so their
 *   data (git, clock, hostname, prompt cache, …) stays live;
 * - `SessionStatusLine.prototype.setHookStatus`: records the live status line
 *   (its facts, and `reloadSettings()` to re-read the injected settings);
 * - `StartupCache.prototype.writeStatus`: the next launch's prepaint shows no
 *   built-in segments.
 *
 * Everything is installed once per process; plugin reloads swap the renderer.
 */
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import type { StatuslineyConfig } from "./config";
import type { ConfigSource, FrameRenderer, PanelPlacement } from "./frame";
import { effectiveStatusSettings } from "./helpers";
import {
	type Block,
	cfgComposerShape,
	createRoot,
	defineRolePainter,
	EMPTY_BLOCK,
	effect,
	getComposerCacheDbPath,
	jsx,
	logger,
	nativeRendering,
	type PaintContext,
	type Painter,
	painterFor,
	rolePainterRegistrations,
	SessionStatusLine,
	type Signal,
	StartupCache,
	type StatusAttachment,
	type StatusLineSegmentId,
	type StatusLineSegmentOptions,
	type StatusLineSettings,
	settings,
	signal,
	statusLineHost,
	type UiNode,
	untrack,
} from "./host";
import { segsOf } from "./segs";
import { isSegmentId, SEGMENT_OPTIONS } from "./widgets/builtin";
import { GIT_EXTRA_TYPES } from "./widgets/git";

type PainterKey = "top" | "bar" | "panel";

/** omp's role for each replaced painter. */
const OMP_ROLES: Record<PainterKey, { kind: "status" | "col"; role: string }> = {
	top: { kind: "status", role: "omp.status.top" },
	bar: { kind: "status", role: "omp.status" },
	panel: { kind: "col", role: "omp.status.panel" },
};

/** The plugin's own roles for its rows above and below the composer. */
export const ABOVE_ROLE = "statusliney.above";
/**
 * Below the composer the plugin draws through its own node rather than omp's panel: a painter
 * registered after omp first painted its panel takes effect only when that panel repaints, which
 * on box and band composers can be never.
 */
export const BELOW_ROLE = "statusliney.below";

interface Originals {
	getSettings: () => StatusLineSettings;
	setHookStatus: SessionStatusLine["setHookStatus"];
	writeStatus: StartupCache["writeStatus"];
	painters: Record<PainterKey, Painter>;
}

export interface TakeoverState {
	originals?: Originals;
	renderer?: FrameRenderer;
	config?: ConfigSource;
	/** The live status line, recorded by its `setHookStatus`. */
	statusLine?: SessionStatusLine;
	/** omp's bar `seg` nodes, as its painters last saw them. */
	segs: Signal<readonly UiNode[]>;
	/** Bumped by the refresh ticker and async widget results: every plugin paint reads it. */
	tick: Signal<number>;
	/** Set after repeated failures: every seam hands back to omp. */
	disabled: Signal<boolean>;
	/** Consecutive failed paints, per painter: one painter's success never hides another's failures. */
	failures: Map<string, number>;
	/** Shows a warning in the TUI; set once a UI context exists. */
	notify?: (message: string) => void;
	/** Status attachments of composer shapes the top painter was asked for, by shape id. */
	attachments: Map<string, StatusAttachment>;
	/** Where omp's panel last put the bar (gap row, completion menu), as its painter saw it. */
	placement: Signal<PanelPlacement>;
}

const MAX_FAILURES = 3;

const STATE_KEY = Symbol.for("omp-statusliney.takeover");

type GlobalWithState = typeof globalThis & { [STATE_KEY]?: TakeoverState };

export function takeoverState(): TakeoverState {
	const global = globalThis as GlobalWithState;
	global[STATE_KEY] ??= {
		segs: signal<readonly UiNode[]>([]),
		tick: signal(0),
		disabled: signal(false),
		failures: new Map(),
		attachments: new Map(),
		placement: signal<PanelPlacement>({ bar: "none", gap: false, autocomplete: false }),
	};
	return global[STATE_KEY];
}

/** The user's real `statusLine.*` settings, bypassing the injection. */
export function realStatusLineSettings(): StatusLineSettings {
	return (takeoverState().originals?.getSettings ?? statusLineHost.getSettings)();
}

/** Built-in segments the layout shows, plus `git` for the git extras (they read omp's git facts). */
export function requiredSegments(config: StatuslineyConfig): StatusLineSegmentId[] {
	const required = new Set<StatusLineSegmentId>();
	let needsGit = false;
	for (const line of config.lines) {
		for (const item of line) {
			if (GIT_EXTRA_TYPES[item.type]) needsGit = true;
			if (isSegmentId(item.type)) required.add(item.type);
		}
	}
	if (needsGit) required.add("git");
	return [...required];
}

/** Per-item built-in segment options; the first item of a type wins. */
function segmentOverrides(config: StatuslineyConfig): Record<string, Record<string, unknown>> {
	const overrides: Record<string, Record<string, unknown>> = {};
	for (const line of config.lines) {
		for (const item of line) {
			if (!item.options || !isSegmentId(item.type) || !SEGMENT_OPTIONS[item.type] || overrides[item.type]) continue;
			overrides[item.type] = { ...item.options };
		}
	}
	return overrides;
}

/**
 * What omp's status line computes facts and draws segment nodes for: the
 * user's bar plus every built-in segment the plugin's layout needs. The real
 * settings pass through while a native terminal draws omp's bar or the
 * takeover is disabled.
 */
export function injectedSettings(real: StatusLineSettings, config: StatuslineyConfig): StatusLineSettings {
	if (takeoverState().disabled() || nativeRendering()) return real;
	const effective = effectiveStatusSettings(real);
	const shown = new Set<StatusLineSegmentId>([...effective.leftSegments, ...effective.rightSegments]);
	const extra = requiredSegments(config).filter(id => !shown.has(id));
	const options: Record<string, Record<string, unknown>> = { ...effective.segmentOptions };
	for (const [id, overrides] of Object.entries(segmentOverrides(config))) options[id] = { ...options[id], ...overrides };
	return {
		...real,
		preset: "custom",
		leftSegments: [...effective.leftSegments, ...extra],
		rightSegments: effective.rightSegments,
		segmentOptions: options as StatusLineSegmentOptions, // per-segment records merged from typed sources
		// The plugin draws extension statuses itself (`hookStatusRows`).
		showHookStatus: false,
	};
}

/** Re-read the injected settings into omp's live status line. */
export function refreshInjection(): void {
	takeoverState().statusLine?.reloadSettings();
}

function disable(reason: string): void {
	const state = takeoverState();
	if (state.disabled.peek()) return;
	state.disabled.set(true);
	const message = `statusliney: ${reason}; built-in statusline restored`;
	logger.warn(message);
	refreshInjection();
	state.notify?.(message);
}

/**
 * Run a plugin paint; failures draw nothing, and omp's painter takes over once disabled. Painters
 * never write reactive state, so the switch runs after the paint, and until then nothing draws.
 */
export function guardedPaint(
	key: string,
	original: Painter,
	paint: () => Block,
	node: UiNode,
	cx: PaintContext,
): Block {
	const state = takeoverState();
	if (state.disabled()) return original(node, cx);
	const failures = state.failures.get(key) ?? 0;
	if (failures >= MAX_FAILURES) return EMPTY_BLOCK;
	try {
		const block = paint();
		if (failures > 0) state.failures.delete(key);
		return block;
	} catch (error) {
		logger.debug("statusliney: render failed", { painter: key, error: String(error) });
		state.failures.set(key, failures + 1);
		if (failures + 1 >= MAX_FAILURES) queueMicrotask(() => disable(`rendering failed (${String(error)})`));
		return EMPTY_BLOCK;
	}
}

const rows = (lines: readonly string[]): Block => (lines.length > 0 ? { rows: lines } : EMPTY_BLOCK);

/** Remember the bar's seg nodes for paints that do not receive them (outside the painter's own computation). */
function publishSegs(segs: readonly UiNode[]): void {
	const state = takeoverState();
	if (state.segs.peek() === segs) return;
	queueMicrotask(() => state.segs.set(segs));
}

/** Remember where omp's panel puts the bar, for the plugin's own rows below the composer. */
function publishPlacement(placement: PanelPlacement): void {
	const state = takeoverState();
	const current = state.placement.peek();
	if (
		current.bar === placement.bar &&
		current.gap === placement.gap &&
		current.autocomplete === placement.autocomplete
	)
		return;
	queueMicrotask(() => state.placement.set(placement));
}

function lookOf<T>(node: UiNode): T | undefined {
	const props = node.props();
	return "term" in props ? (props.term as T) : undefined; // omp's status painters read their `term` look the same way
}

interface TopLook {
	readonly attachment: StatusAttachment;
	readonly segs: readonly UiNode[];
}

interface BarLook {
	readonly segs?: readonly UiNode[];
}

interface PanelLook {
	readonly placement: PanelPlacement;
}

/** A plugin paint over the live facts; omp's original while nothing is attached. */
function takeoverPainter(key: PainterKey, paint: (renderer: FrameRenderer, node: UiNode, cx: PaintContext) => Block): Painter {
	return (node, cx) => {
		const state = takeoverState();
		// Read first: the live status line is captured later (plain state), and its capture bumps `tick`.
		state.tick();
		const original = state.originals?.painters[key] ?? (() => EMPTY_BLOCK);
		const renderer = state.renderer;
		if (!renderer || !state.statusLine) return original(node, cx);
		return guardedPaint(key, original, () => paint(renderer, node, cx), node, cx);
	};
}

function facts() {
	const statusLine = takeoverState().statusLine;
	if (!statusLine) throw new Error("no live status line");
	return statusLine.facts();
}

function installPainters(): void {
	defineRolePainter(
		"status",
		OMP_ROLES.top.role,
		takeoverPainter("top", (renderer, node, cx) => {
			const look = lookOf<TopLook>(node);
			if (!look) return EMPTY_BLOCK;
			publishSegs(look.segs);
			takeoverState().attachments.set(cfgComposerShape.get(settings), look.attachment);
			const row = renderer.top(cx, look.attachment, facts(), segsOf(look.segs));
			return row ? { rows: [row] } : EMPTY_BLOCK;
		}),
	);
	defineRolePainter(
		"status",
		OMP_ROLES.bar.role,
		takeoverPainter("bar", (renderer, node, cx) => {
			const segs = lookOf<BarLook>(node)?.segs ?? node.children();
			const row = renderer.bar(cx, facts(), segsOf(segs));
			return row ? { rows: [row] } : EMPTY_BLOCK;
		}),
	);
	defineRolePainter(
		"col",
		OMP_ROLES.panel.role,
		takeoverPainter("panel", (_renderer, node) => {
			const look = lookOf<PanelLook>(node);
			if (look) publishPlacement(look.placement);
			// Without a bar of its own (the top chrome carries it) the panel has no segs: publishing
			// that would erase the top chrome's.
			const segs = node
				.children()
				.find(child => child.kind === "status")
				?.children();
			if (segs) publishSegs(segs);
			return EMPTY_BLOCK;
		}),
	);
	const ownPainter =
		(
			key: string,
			paint: (renderer: FrameRenderer, cx: PaintContext, segs: ReadonlyMap<string, UiNode>) => string[],
		): Painter =>
		(node, cx) => {
			const state = takeoverState();
			// Read first: the live status line is captured later (plain state), and its capture bumps `tick`.
			state.tick();
			const renderer = state.renderer;
			if (!renderer || !state.statusLine || state.disabled() || nativeRendering()) return EMPTY_BLOCK;
			return guardedPaint(key, () => EMPTY_BLOCK, () => rows(paint(renderer, cx, segsOf(state.segs()))), node, cx);
		};
	defineRolePainter(
		"col",
		ABOVE_ROLE,
		ownPainter("above", (renderer, cx, segs) => renderer.above(cx, facts(), segs)),
	);
	defineRolePainter(
		"col",
		BELOW_ROLE,
		ownPainter("below", (renderer, cx, segs) => renderer.panel(cx, takeoverState().placement(), facts(), segs)),
	);
}

/**
 * The painter registered for exactly `kind`/`role`. `painterFor` falls back to a prefix role's or
 * the kind's painter, which would pass for omp's own when omp has dropped or renamed the role.
 */
export function exactRolePainter(kind: string, role: string): Painter | undefined {
	if (!rolePainterRegistrations().has(`${kind}|${role}`)) return undefined;
	return painterFor(jsx(kind, { role }) as UiNode); // jsx of a lowercase kind builds a UiNode
}

/** omp's painter for one of the replaced roles. */
function ompPainter(key: PainterKey): Painter | undefined {
	const { kind, role } = OMP_ROLES[key];
	return exactRolePainter(kind, role);
}

/** Every seam the takeover relies on exists in this omp build. */
export function canTakeOver(): boolean {
	const proto = SessionStatusLine?.prototype;
	return (
		typeof statusLineHost?.getSettings === "function" &&
		typeof proto?.setHookStatus === "function" &&
		typeof proto.reloadSettings === "function" &&
		typeof StartupCache?.prototype?.writeStatus === "function" &&
		(takeoverState().originals !== undefined || (["top", "bar", "panel"] as const).every(key => ompPainter(key)))
	);
}

/** Install every seam once per process; later calls only swap the renderer and config. */
export function installTakeover(renderer: FrameRenderer, config: ConfigSource): void {
	const state = takeoverState();
	state.renderer = renderer;
	state.config = config;
	if (state.originals) return;
	const top = ompPainter("top");
	const bar = ompPainter("bar");
	const panel = ompPainter("panel");
	if (!top || !bar || !panel) throw new Error("omp's status painters are not registered");
	const originals: Originals = {
		getSettings: statusLineHost.getSettings,
		setHookStatus: SessionStatusLine.prototype.setHookStatus,
		writeStatus: StartupCache.prototype.writeStatus,
		painters: { top, bar, panel },
	};
	state.originals = originals;

	statusLineHost.getSettings = () => {
		const s = takeoverState();
		const real = (s.originals ?? originals).getSettings();
		return s.config ? injectedSettings(real, s.config.get()) : real;
	};
	SessionStatusLine.prototype.setHookStatus = function (this: SessionStatusLine, key, text) {
		takeoverState().statusLine = this;
		return (takeoverState().originals ?? originals).setHookStatus.call(this, key, text);
	};
	StartupCache.prototype.writeStatus = function (this: StartupCache, cwd, status, options) {
		const s = takeoverState();
		const write = (s.originals ?? originals).writeStatus;
		// A native terminal draws omp's own bar (see `injectedSettings`): its prepaint keeps that bar.
		if (s.disabled.peek() || !s.renderer || untrack(nativeRendering)) return write.call(this, cwd, status, options);
		const blank: StatusLineSettings = {
			...status.settings,
			preset: "custom",
			leftSegments: [],
			rightSegments: [],
			showHookStatus: false,
		};
		return write.call(this, cwd, { ...status, settings: blank }, options);
	};
	installPainters();
	// A native terminal draws omp's own bar from the real settings; follow it when it flips.
	createRoot(() => {
		effect(() => {
			nativeRendering();
			untrack(refreshInjection);
		});
	});
}

/** Record the live status line: `ctx.ui.setStatus` reaches its `setHookStatus`. */
export function captureStatusLine(ui: { setStatus(key: string, text: string | undefined): void }): void {
	ui.setStatus("statusliney", undefined);
}

/** Empty the cached startup prediction so the next launch prepaints no built-in segments. */
export function scrubComposerCache(): void {
	try {
		const dbPath = getComposerCacheDbPath();
		if (!fs.existsSync(dbPath)) return;
		const db = new Database(dbPath);
		try {
			db.run("PRAGMA busy_timeout = 500");
			db.run(`UPDATE entries SET value = json_set(value,
				'$.settings.preset', 'custom',
				'$.settings.leftSegments', json('[]'),
				'$.settings.rightSegments', json('[]'),
				'$.settings.showHookStatus', json('false'))
				WHERE kind = 'status' AND json_valid(value) AND json_type(value, '$.settings') = 'object'`);
		} finally {
			db.close();
		}
	} catch (error) {
		logger.debug("statusliney: composer cache scrub failed", { error: String(error) });
	}
}
