import type { WidgetItem } from "../config";
import {
	CONTEXT_LINE_MODE_VALUES,
	type ContextLineMode,
	STATUS_LINE_SEGMENT_IDS,
	type StatusLineSegmentId,
	type UiNode,
} from "../host";
import { paintSeg } from "../segs";
import { accentTitle, embeddedContextGaugeMinWidth, renderContextGauge } from "./gauge";
import type { OptionDef, RenderEnv, WidgetDef } from "./types";

const SEGMENT_INFO: Record<StatusLineSegmentId, { name: string; description: string }> = {
	pi: { name: "Pi brand", description: "omp brand mark, profile, working spinner and turn timer" },
	status: { name: "Hook status", description: "Extension/hook status texts inside the bar" },
	model: { name: "Model", description: "Model name, thinking level, fast/advisor marks" },
	mode: { name: "Mode", description: "Plan, loop, goal, prewalk and vibe mode markers" },
	path: { name: "Path", description: "Working directory (abbreviated, elastic)" },
	git: { name: "Git", description: "Branch and staged/unstaged/untracked counts" },
	pr: { name: "Pull request", description: "Open pull request number for the branch" },
	subagents: { name: "Subagents", description: "Running subagent count" },
	token_in: { name: "Tokens in", description: "Input tokens this session" },
	token_out: { name: "Tokens out", description: "Output tokens this session" },
	token_total: { name: "Tokens total", description: "Total tokens excluding cache reads" },
	token_rate: { name: "Token rate", description: "Output tokens per second" },
	cost: { name: "Cost", description: "Session spend (or subscription marker)" },
	context_pct: { name: "Context %", description: "Context window usage percent" },
	context_total: { name: "Context window", description: "Context window size" },
	time_spent: { name: "Time spent", description: "Active processing time this session" },
	time: { name: "Clock", description: "Wall clock" },
	session: { name: "Session id", description: "Short session id" },
	hostname: { name: "Hostname", description: "Short machine hostname" },
	cache_read: { name: "Cache read", description: "Cache-read tokens" },
	cache_write: { name: "Cache write", description: "Cache-write tokens" },
	cache_hit: { name: "Cache hit", description: "Cache hit ratio" },
	cache: { name: "Prompt cache", description: "Prompt-cache marker: dim while warm, warning once it went cold" },
	session_name: { name: "Session title", description: "Session title (hidden on the band composer row)" },
	usage: { name: "Usage limits", description: "Provider usage-limit windows" },
	collab: { name: "Collab", description: "Collaboration host/guest participants" },
	stream: { name: "Stream", description: "Live stream viewer count" },
	vim: { name: "Vim mode", description: "Modal editing state" },
	tree: { name: "Session tree", description: "Position after a rewind or on a forked branch" },
};

const boolOption = (key: string, label: string): OptionDef => ({ key, label, kind: "bool", default: "inherit" });

/** Options a built-in segment item may override; they reach omp as `statusLine.segmentOptions`. */
export const SEGMENT_OPTIONS: Partial<Record<StatusLineSegmentId, readonly OptionDef[]>> = {
	pi: [boolOption("showProfile", "Show profile")],
	model: [boolOption("showThinkingLevel", "Show thinking level")],
	path: [
		boolOption("abbreviate", "Abbreviate"),
		{ key: "maxLength", label: "Max length", kind: "number", min: 8, max: 200, default: "inherit" },
		boolOption("stripWorkPrefix", "Strip work prefix"),
	],
	git: [
		boolOption("showBranch", "Show branch"),
		boolOption("showStaged", "Show staged"),
		boolOption("showUnstaged", "Show unstaged"),
		boolOption("showUntracked", "Show untracked"),
	],
	time: [
		{ key: "format", label: "Format", kind: "enum", values: ["12h", "24h"], default: "inherit" },
		boolOption("showSeconds", "Show seconds"),
	],
};

export const CONTEXT_SEGMENTS: Readonly<Record<string, true>> = { context_pct: true, context_total: true };

/** Whether `type` names an omp status-line segment. */
export function isSegmentId(type: string): type is StatusLineSegmentId {
	return (STATUS_LINE_SEGMENT_IDS as readonly string[]).includes(type);
}

/** omp's seg for `id`; running subagents show as omp's badge instead of their segment. */
function segFor(id: StatusLineSegmentId, env: RenderEnv): UiNode | undefined {
	return env.segs.get(id) ?? (id === "subagents" ? env.segs.get("subagent-badge") : undefined);
}

function segmentWidget(id: StatusLineSegmentId): WidgetDef {
	// omp may ship segments newer than this table; never let one break the plugin load.
	const info = SEGMENT_INFO[id] ?? { name: id, description: "omp statusline segment" };
	return {
		type: id,
		name: info.name,
		description: info.description,
		category: "omp",
		kind: "content",
		options: SEGMENT_OPTIONS[id] ?? [],
		elastic: id === "path" ? "path" : id === "session_name" ? "title" : undefined,
		render(_item, env) {
			if (id === "session_name" && env.surface === "band") return null;
			const seg = segFor(id, env);
			return seg ? paintSeg(env.cx, seg, env.width) || null : null;
		},
		reshrink:
			id === "path"
				? (_item, env, maxLength) => {
						const seg = segFor(id, env);
						return seg ? paintSeg(env.cx, seg, maxLength) || null : null;
					}
				: undefined,
	};
}

const jobsWidget: WidgetDef = {
	type: "jobs",
	name: "Background jobs",
	description: "Running background bash/eval/task jobs (the built-in jobs badge)",
	category: "environment",
	kind: "content",
	options: [],
	render(_item, env) {
		const count = env.facts.jobs;
		return count > 0 ? env.theme.fg("statusLineSubagents", `${env.theme.symbols.icon("job")} ${count}`) : null;
	},
};

function gaugeMode(item: WidgetItem, env: RenderEnv): ContextLineMode {
	const mode = item.options?.mode;
	return CONTEXT_LINE_MODE_VALUES.find(value => value === mode) ?? env.builtin.contextLine;
}

/** Whether the gauge draws on this surface (`framed` keeps plain rows as air). */
function gaugeDraws(item: WidgetItem, env: RenderEnv): boolean {
	return env.surface !== "free" || item.options?.surfaces === "always";
}

export const contextGaugeWidget: WidgetDef = {
	type: "context_gauge",
	name: "Context gauge",
	description: "The built-in context-reactive rule between groups (flexible width)",
	category: "context",
	kind: "flex",
	options: [
		{
			key: "mode",
			label: "Mode",
			kind: "enum",
			values: CONTEXT_LINE_MODE_VALUES,
			default: "inherit",
		},
		{ key: "surfaces", label: "Draw on", kind: "enum", values: ["framed", "always"], default: "framed" },
	],
	render: () => "",
	renderFlex(item, env, width) {
		if (!gaugeDraws(item, env)) return " ".repeat(width);
		const mode = gaugeMode(item, env);
		const embed = env.embedContext === true && mode === "embedded";
		return renderContextGauge(env.cx, width, env.facts, mode, embed, accentTitle(env));
	},
	minFlexWidth(item, env) {
		if (!gaugeDraws(item, env) || env.embedContext !== true || gaugeMode(item, env) !== "embedded") return 1;
		return embeddedContextGaugeMinWidth(env.facts.context.percent, env.facts.context.window);
	},
};

/** Whether a gauge item on this line resolves to the embedded mode. */
export function embedsContext(item: WidgetItem, env: RenderEnv): boolean {
	return item.type === "context_gauge" && env.surface !== "free" && gaugeMode(item, env) === "embedded";
}

export const BUILTIN_WIDGETS: readonly WidgetDef[] = [
	...STATUS_LINE_SEGMENT_IDS.map(segmentWidget),
	jobsWidget,
	contextGaugeWidget,
];
