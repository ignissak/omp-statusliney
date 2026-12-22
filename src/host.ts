/**
 * Every omp internal the plugin touches, in one place. omp 19 resolves an
 * extension's `@oh-my-pi/*` imports from the modules bundled in its binary:
 * pi-tui's nested modules, pi-utils' root, and pi-coding-agent's `config/*`
 * and `modes/**` `.ts` files. `ui/**` and `.tsx` files are not reachable, so
 * nothing here imports them, not even for types.
 */
import type { SessionStatusLine } from "@oh-my-pi/pi-coding-agent/modes/interactive/status-line";

export {
	CONTEXT_LINE_MODE_VALUES,
	type ContextLineMode,
	STATUS_LINE_PRESET_VALUES,
	STATUS_LINE_SEGMENT_IDS,
	STATUS_LINE_SEPARATOR_VALUES,
	type StatusLinePreset,
	type StatusLineSegmentId,
	type StatusLineSeparatorStyle,
} from "@oh-my-pi/pi-coding-agent/config/status-line-schema";
export { settings } from "@oh-my-pi/pi-coding-agent/config/settings";
export { StartupCache } from "@oh-my-pi/pi-coding-agent/modes/interactive/startup-cache";
export { SessionStatusLine } from "@oh-my-pi/pi-coding-agent/modes/interactive/status-line";
export { cfgComposerShape, cfgGitEnabled } from "@oh-my-pi/pi-coding-agent/modes/settings";
export { statusLineHost } from "@oh-my-pi/pi-coding-agent/modes/status-line-host";
export { sanitizeHookStatusText } from "@oh-my-pi/pi-coding-agent/modes/view-model/chrome/shared";
export { STATUS_LINE_PRESETS } from "@oh-my-pi/pi-coding-agent/modes/view-model/status-line/presets";
export type {
	StatusLineSegmentOptions,
	StatusLineSettings,
} from "@oh-my-pi/pi-coding-agent/modes/view-model/status-line/types";
export {
	type Accessor,
	createRoot,
	effect,
	jsx,
	type KeyEvent,
	nativeRendering,
	type Signal,
	signal,
	type UiNode,
	untrack,
} from "@oh-my-pi/pi-tui";
export {
	type Block,
	defineRolePainter,
	EMPTY_BLOCK,
	type PaintContext,
	type Painter,
	painterFor,
	rolePainterRegistrations,
	staticEnvironment,
} from "@oh-my-pi/pi-tui/term/paint";
export { renderBlock } from "@oh-my-pi/pi-tui/term/render";
export { truncate, visibleWidth } from "@oh-my-pi/pi-tui/text/width";
export { fgSgr } from "@oh-my-pi/pi-tui/theme/color";
export type { Theme } from "@oh-my-pi/pi-tui/theme/contract";
export { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
export { thinkingColor } from "@oh-my-pi/pi-tui/theme/schema";
export {
	adjustHsv,
	formatDuration,
	formatNumber,
	getAgentDir,
	getComposerCacheDbPath,
	getProjectDir,
	isRecord,
	logger,
	VERSION,
} from "@oh-my-pi/pi-utils";

/** One status-line snapshot (`ui/status/facts` is not importable, so it is read off the model). */
export type StatusFacts = ReturnType<SessionStatusLine["facts"]>;

/** Where a composer shape's top chrome carries the status line. */
export type StatusAttachment = "top-border" | "top-band" | "top-rule-chip";

/** Text in a style (a `seg` look piece). */
export interface TextPiece {
	readonly t: string;
	readonly s?: string;
	readonly href?: string;
}

/** A `seg` node's terminal look (mirror of omp's `ui/status/look` `SegLook`, text pieces only). */
export interface SegLook {
	readonly pieces: readonly (TextPiece | { readonly icon: string | readonly string[]; readonly s?: string })[];
	readonly truncate?: "start" | "end";
	readonly title?: string;
}
