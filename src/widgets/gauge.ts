import {
	adjustHsv,
	type ContextLineMode,
	fgSgr,
	formatNumber,
	type PaintContext,
	type StatusFacts,
} from "../host";
import { accentSgr } from "../segs";
import type { RenderEnv } from "./types";

export function formatEmbeddedContextPercent(percent: number): string {
	return `${percent > 0 && percent < 1 ? percent.toFixed(1) : Math.round(percent)}%`;
}

/** Gap width the embedded gauge needs for its labels; an unknown percent (`null`) shows the window label alone. */
export function embeddedContextGaugeMinWidth(percent: number | null, contextWindow: number): number {
	const percentWidth = percent === null ? 0 : formatEmbeddedContextPercent(percent).length + 2;
	return percentWidth + formatNumber(contextWindow).length + 2;
}

/** Seed of the session accent the gauge lights in; undefined when the accent is off or the session unnamed. */
export function accentTitle(env: RenderEnv): string | undefined {
	return env.builtin.sessionAccent ? env.facts.sessionName || undefined : undefined;
}

const TRUECOLOR_FG = /^\x1b\[38;2;(\d+);(\d+);(\d+)m$/;

/** `#rrggbb` of a truecolor foreground SGR; undefined for palette colors. */
function sgrHex(sgr: string): string | undefined {
	const match = TRUECOLOR_FG.exec(sgr);
	if (!match) return undefined;
	return `#${match
		.slice(1, 4)
		.map(channel => Number(channel).toString(16).padStart(2, "0"))
		.join("")}`;
}

/**
 * The context-reactive gauge line, as omp's top chrome draws it: `off` draws a
 * solid accent rule, `percentage` the used share, `annotated` adds compaction
 * markers, `embedded` adds the percent/window labels when `embed` is set.
 */
export function renderContextGauge(
	cx: PaintContext,
	gapWidth: number,
	facts: StatusFacts,
	mode: ContextLineMode,
	embed: boolean,
	title: string | undefined,
): string {
	const { theme } = cx;
	const usedColor = accentSgr(cx, title);
	const horizontal = theme.symbols.box.horizontal;
	const pct = facts.context.percent;
	const contextWindow = facts.context.window;
	if (mode === "off" || (pct === null && contextWindow <= 0)) {
		return `\x1b[49m${usedColor}${horizontal.repeat(gapWidth)}\x1b[39m`;
	}

	const clampedPct = pct === null ? 0 : Math.min(100, Math.max(0, pct));
	let percentLabel = "";
	let windowLabel = "";
	let percentStart = -1;
	let windowStart = -1;
	let scaleWidth = gapWidth;
	const percentOverflow = pct !== null && pct > 100;
	if (embed && gapWidth >= embeddedContextGaugeMinWidth(pct, contextWindow)) {
		percentLabel = pct === null ? "" : formatEmbeddedContextPercent(percentOverflow ? pct : clampedPct);
		windowLabel = formatNumber(contextWindow);
		if (percentOverflow) {
			percentStart = gapWidth - percentLabel.length;
			windowStart = percentStart - 1 - windowLabel.length;
		} else {
			windowStart = gapWidth - windowLabel.length - 1;
		}
		scaleWidth = windowStart;
	}

	const usedCount = Math.min(scaleWidth, Math.max(1, Math.round((clampedPct / 100) * scaleWidth)));
	const unusedColor = theme.fgSgr("border");

	let speculationIdx = -1;
	let thresholdIdx = -1;
	const boundaries = facts.compaction;
	if ((mode === "annotated" || mode === "embedded") && facts.autoCompact && boundaries && gapWidth >= 8) {
		const cellFor = (percent: number) => Math.min(scaleWidth - 1, Math.max(0, Math.round((percent / 100) * scaleWidth)));
		thresholdIdx = cellFor(boundaries.thresholdPercent);
		if (boundaries.speculationPercent !== null) speculationIdx = cellFor(boundaries.speculationPercent);
		if (speculationIdx === thresholdIdx) speculationIdx = -1;
	}

	if (percentLabel && percentStart < 0) {
		const maxStart = scaleWidth - percentLabel.length - 1;
		const preferredStart = Math.min(maxStart, Math.max(1, usedCount));
		const overlapsBoundary = (start: number): boolean => {
			const end = start + percentLabel.length;
			return (speculationIdx >= start && speculationIdx < end) || (thresholdIdx >= start && thresholdIdx < end);
		};
		for (let distance = 0; distance <= maxStart; distance++) {
			const left = preferredStart - distance;
			if (left >= 1 && !overlapsBoundary(left)) {
				percentStart = left;
				break;
			}
			if (distance === 0) continue;
			const right = preferredStart + distance;
			if (right <= maxStart && !overlapsBoundary(right)) {
				percentStart = right;
				break;
			}
		}
	}

	const speculationGlyph = theme.symbols.symbol("context.speculation");
	const thresholdGlyph = theme.symbols.symbol("context.compaction");
	const speculationColor = theme.fgSgr("muted");
	const overflowColor = theme.fgSgr("error");
	const litHex = title ? sgrHex(usedColor) : theme.hex("borderAccent");
	const thresholdColor = litHex ? fgSgr(adjustHsv(litHex, { s: 0.7, v: 0.75 }), theme.depth) : usedColor;

	const percentEnd = percentStart >= 0 ? percentStart + percentLabel.length : -1;
	const windowEnd = windowStart >= 0 ? windowStart + windowLabel.length : -1;
	let out = "\x1b[49m";
	let activeColor = "";
	let i = 0;
	while (i < gapWidth) {
		let color: string;
		let text: string;
		if (i >= percentStart && i < percentEnd) {
			const end = Math.min(percentEnd, gapWidth);
			color = percentOverflow ? overflowColor : usedColor;
			text = percentLabel.slice(i - percentStart, end - percentStart);
			i = end;
		} else if (i === thresholdIdx) {
			color = thresholdColor;
			text = thresholdGlyph;
			i++;
		} else if (i === speculationIdx) {
			color = speculationColor;
			text = speculationGlyph;
			i++;
		} else {
			const inWindow = i >= windowStart && i < windowEnd;
			let end = Math.min(inWindow ? windowEnd : i < usedCount ? usedCount : gapWidth, gapWidth);
			if (percentStart > i && percentStart < end) end = percentStart;
			if (thresholdIdx > i && thresholdIdx < end) end = thresholdIdx;
			if (speculationIdx > i && speculationIdx < end) end = speculationIdx;
			if (!inWindow && windowStart > i && windowStart < end) end = windowStart;
			if (inWindow) {
				color = thresholdColor;
				text = windowLabel.slice(i - windowStart, end - windowStart);
			} else {
				color = i < usedCount ? usedColor : unusedColor;
				text = horizontal.repeat(end - i);
			}
			i = end;
		}
		if (color !== activeColor) {
			out += color;
			activeColor = color;
		}
		out += text;
	}
	return `${out}\x1b[39m`;
}
