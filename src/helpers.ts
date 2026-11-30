/**
 * Small omp status-line helpers that live in modules an extension cannot
 * import (`ui/status/*`, `ui/styles/*`), ported verbatim in behaviour.
 */
import {
	STATUS_LINE_PRESETS,
	type StatusAttachment,
	type StatusFacts,
	type StatusLineSegmentId,
	type StatusLineSegmentOptions,
	type StatusLineSeparatorStyle,
	type StatusLineSettings,
	type Theme,
} from "./host";

/** Settings after the preset is applied. */
export interface EffectiveStatusSettings extends StatusLineSettings {
	readonly leftSegments: StatusLineSegmentId[];
	readonly rightSegments: StatusLineSegmentId[];
	readonly segmentOptions: StatusLineSegmentOptions;
}

/** The preset's segments and options under the user's overrides; segment lists apply to `custom` only. */
export function effectiveStatusSettings(settings: StatusLineSettings): EffectiveStatusSettings {
	const preset = STATUS_LINE_PRESETS[settings.preset ?? "default"] ?? STATUS_LINE_PRESETS.default;
	const custom = settings.preset === "custom";
	const options: Record<string, Record<string, unknown>> = {};
	for (const source of [preset.segmentOptions, settings.segmentOptions] as Record<string, object>[]) {
		for (const id in source) options[id] = { ...options[id], ...source[id] };
	}
	return {
		...settings,
		leftSegments: custom ? (settings.leftSegments ?? preset.leftSegments) : preset.leftSegments,
		rightSegments: custom ? (settings.rightSegments ?? preset.rightSegments) : preset.rightSegments,
		separator: settings.separator ?? preset.separator,
		segmentOptions: options as StatusLineSegmentOptions, // per-segment records merged from typed sources
	};
}

/** The thinking-effort word, or undefined when the model has no thinking. */
export function thinkingWord(facts: StatusFacts): string | undefined {
	if (!facts.model?.thinking) return undefined;
	if (facts.autoThinking) return facts.autoResolvedLevel ?? "auto";
	return facts.thinkingLevel ?? "off";
}

export type ContextLevel = "normal" | "warning" | "purple" | "error";

/** A level starts at its percent or its token count, whichever comes first. */
const CONTEXT_LEVELS: readonly { level: ContextLevel; percent: number; tokens: number }[] = [
	{ level: "error", percent: 90, tokens: 500_000 },
	{ level: "purple", percent: 70, tokens: 270_000 },
	{ level: "warning", percent: 50, tokens: 150_000 },
];

export function contextLevel(percent: number, window: number): ContextLevel {
	if (!Number.isFinite(percent) || percent <= 0) return "normal";
	for (const { level, percent: atPercent, tokens } of CONTEXT_LEVELS) {
		const start = Number.isFinite(window) && window > 0 ? Math.min(atPercent, (tokens / window) * 100) : atPercent;
		if (percent >= start) return level;
	}
	return "normal";
}

export function contextColor(level: ContextLevel): string {
	switch (level) {
		case "error":
			return "error";
		case "purple":
			return "thinkingHigh";
		case "warning":
			return "warning";
		default:
			return "statusLineContext";
	}
}

export interface SeparatorDef {
	readonly left: string;
	readonly right: string;
	/** Powerline caps closing the groups (drawn with the bar's fill as their color). */
	readonly caps?: { readonly left: string; readonly right: string };
}

export function separatorOf(style: StatusLineSeparatorStyle, theme: Theme): SeparatorDef {
	const sym = (key: string) => theme.symbols.symbol(key);
	const caps = { left: sym("sep.powerlineRight"), right: sym("sep.powerlineLeft") };
	switch (style) {
		case "powerline":
			return { left: sym("sep.powerlineLeft"), right: sym("sep.powerlineRight"), caps };
		case "slash":
			return { left: sym("sep.slash").trim(), right: sym("sep.slash").trim() };
		case "pipe":
			return { left: sym("sep.pipe").trim(), right: sym("sep.pipe").trim() };
		case "block":
			return { left: sym("sep.block"), right: sym("sep.block") };
		case "none":
			return { left: sym("sep.space"), right: sym("sep.space") };
		case "ascii":
			return { left: sym("sep.asciiLeft"), right: sym("sep.asciiRight") };
		default:
			return { left: sym("sep.powerlineThinLeft"), right: sym("sep.powerlineThinRight"), caps };
	}
}

/** The SGR `theme.bg(key, …)` opens before its text. */
export function bgSgr(theme: Theme, key: string): string {
	const styled = theme.bg(key, "\u0000");
	return styled.slice(0, styled.indexOf("\u0000"));
}

const BUILTIN_ATTACHMENTS: Readonly<Record<string, StatusAttachment>> = {
	box: "top-border",
	band: "top-band",
	claude: "top-rule-chip",
	rule: "top-rule-chip",
};

/** Where built-in composer shape `shapeId` carries the status line; undefined for shapes without one. */
export function shapeAttachment(shapeId: string): StatusAttachment | undefined {
	return Object.hasOwn(BUILTIN_ATTACHMENTS, shapeId) ? BUILTIN_ATTACHMENTS[shapeId] : undefined;
}
