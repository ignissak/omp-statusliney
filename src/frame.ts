import type { StatuslineyConfig, WidgetItem } from "./config";
import { bgSgr, effectiveStatusSettings, separatorOf } from "./helpers";
import {
	type PaintContext,
	type StatusAttachment,
	type StatusFacts,
	type StatusLineSettings,
	sanitizeHookStatusText,
	truncate,
	type UiNode,
} from "./host";
import { type LayoutPart, type LayoutStyle, layoutLine } from "./layout";
import { CONTEXT_SEGMENTS, embedsContext } from "./widgets/builtin";
import { getWidget } from "./widgets/registry";
import type { BuiltinPrefs, PluginData, RenderEnv, Surface, WidgetDef } from "./widgets/types";

const TRANSPARENT_BG = "\x1b[49m";

/** Where omp's panel puts the bar under the composer (omp's `StatusPlacement`). */
export interface PanelPlacement {
	readonly bar: "full" | "left" | "none";
	/** A blank row between the composer and the bar. */
	readonly gap: boolean;
	/** The completion menu has the row. */
	readonly autocomplete: boolean;
}

export interface ConfigSource {
	get(): StatuslineyConfig;
}

/** What the renderer reads from the host. */
export interface FrameDeps {
	/** Status attachment of the composer shape in use; undefined when it has none. */
	attachment(): StatusAttachment | undefined;
	/** The user's own `statusLine.*` settings (not the injected ones). */
	realSettings(): StatusLineSettings;
	requestRender(): void;
}

/** Plugin lines for each place omp draws status. */
export interface FrameRenderer {
	/** The composer top chrome's status row; undefined when the line goes elsewhere. */
	top(cx: PaintContext, attachment: StatusAttachment, facts: StatusFacts, segs: ReadonlyMap<string, UiNode>): string | undefined;
	/** Rows under the composer: bottom lines and extension status rows. */
	panel(cx: PaintContext, placement: PanelPlacement, facts: StatusFacts, segs: ReadonlyMap<string, UiNode>): string[];
	/** One standalone bar row (omp's bottom bar and its settings preview). */
	bar(cx: PaintContext, facts: StatusFacts, segs: ReadonlyMap<string, UiNode>): string;
	/** Rows above the composer. */
	above(cx: PaintContext, facts: StatusFacts, segs: ReadonlyMap<string, UiNode>): string[];
	/** Every visible line on the surface it really uses, at `width`, for the settings preview. */
	previewLines(cx: PaintContext, width: number, facts: StatusFacts, segs: ReadonlyMap<string, UiNode>): string[];
}

/** The display prefs widgets honour, from the user's real settings merged over their preset. */
export function builtinPrefs(real: StatusLineSettings): BuiltinPrefs {
	const effective = effectiveStatusSettings(real);
	return {
		preset: real.preset ?? "default",
		separator: effective.separator ?? "powerline-thin",
		transparent: real.transparent === true,
		sessionAccent: real.sessionAccent !== false,
		compactThinkingLevel: real.compactThinkingLevel ?? false,
		contextLine: real.contextLine ?? "embedded",
		showHookStatus: real.showHookStatus ?? true,
		segmentOptions: effective.segmentOptions,
	};
}

function lineStyle(config: StatuslineyConfig, env: RenderEnv): LayoutStyle {
	const { theme, builtin, surface } = env;
	let bg: string;
	if (config.background === "on") bg = bgSgr(theme, "statusLineBg");
	else if (config.background === "off") bg = TRANSPARENT_BG;
	else bg = surface !== "free" && !builtin.transparent ? bgSgr(theme, "statusLineBg") : TRANSPARENT_BG;
	const def = separatorOf(config.separator === "inherit" ? builtin.separator : config.separator, theme);
	const caps = def.caps && bg !== TRANSPARENT_BG ? { ...def.caps, useBgAsFg: true } : undefined;
	return {
		bg,
		fg: theme.fgSgr("text"),
		sep: theme.fgSgr("statusLineSep"),
		sepLeft: def.left,
		sepRight: def.right,
		caps,
		bandCap: surface === "band" && caps ? theme.symbols.symbol("sep.powerlineCapLeft") : undefined,
	};
}

function styleContent(item: WidgetItem, raw: string, env: RenderEnv): string {
	const { theme } = env;
	let text = item.color ? theme.fg(item.color, Bun.stripANSI(raw)) : raw;
	if (item.bold) text = theme.style("strong", text);
	if (item.label) text = (item.color ? theme.fg(item.color, item.label) : item.label) + text;
	return text;
}

interface Entry {
	item: WidgetItem;
	def: WidgetDef;
	text?: string;
}

/** Render one config line; "" when nothing is visible. */
export function renderLine(items: readonly WidgetItem[], env: RenderEnv, config: StatuslineyConfig): string {
	const entries: Entry[] = [];
	for (const item of items) {
		const def = getWidget(item.type);
		if (!def) continue;
		if (def.kind === "flex") {
			entries.push({ item, def });
			continue;
		}
		const raw = def.render(item, env);
		if (!raw) continue;
		entries.push({ item, def, text: def.kind === "content" ? styleContent(item, raw, env) : raw });
	}

	let lineEnv = env;
	if (env.facts.context.window > 0 && items.some(item => embedsContext(item, env))) {
		const content = entries.filter(entry => entry.def.kind === "content");
		const hasContext = content.some(entry => CONTEXT_SEGMENTS[entry.item.type]);
		const hasOther = content.some(entry => !CONTEXT_SEGMENTS[entry.item.type]);
		if (hasContext && hasOther) {
			lineEnv = { ...env, embedContext: true };
			for (let i = entries.length - 1; i >= 0; i--) {
				if (entries[i].def.kind === "content" && CONTEXT_SEGMENTS[entries[i].item.type]) entries.splice(i, 1);
			}
		}
	}

	const parts: LayoutPart[] = entries.map(({ item, def, text }) => {
		if (def.kind === "flex") {
			return {
				id: item.id,
				type: item.type,
				kind: "flex",
				text: "",
				fill: width => def.renderFlex?.(item, lineEnv, width) ?? " ".repeat(width),
				minWidth: def.minFlexWidth?.(item, lineEnv),
			};
		}
		const reshrink = def.reshrink;
		return {
			id: item.id,
			type: item.type,
			kind: def.kind,
			text: text ?? "",
			elastic: def.elastic,
			reshrink: reshrink
				? maxLength => {
						const raw = reshrink(item, lineEnv, maxLength);
						return raw ? styleContent(item, raw, lineEnv) : null;
					}
				: undefined,
		};
	});
	if (!parts.some(part => part.kind !== "flex")) return "";
	return layoutLine(parts, env.width, lineStyle(config, env));
}

function slotOf(attachment: StatusAttachment | undefined): Surface | undefined {
	if (attachment === "top-band") return "band";
	if (attachment === "top-border") return "box";
	return undefined;
}

const nonEmpty = (lines: readonly string[]): string[] => lines.filter(line => line !== "");

export function createFrameRenderer(store: ConfigSource, data: PluginData, deps: FrameDeps): FrameRenderer {
	const modeFor = (attachment: StatusAttachment | undefined): "top" | "bottom" => {
		const placement = store.get().placement;
		if (placement !== "auto") return placement;
		return slotOf(attachment) ? "top" : "bottom";
	};

	/** Every config line on `surface` ("" for hidden lines). */
	const renderAll = (
		cx: PaintContext,
		width: number,
		surface: Surface,
		facts: StatusFacts,
		segs: ReadonlyMap<string, UiNode>,
		preview: boolean,
	): string[] => {
		const config = store.get();
		const env: RenderEnv = {
			cx,
			facts,
			segs,
			theme: cx.theme,
			width,
			surface,
			builtin: builtinPrefs(deps.realSettings()),
			data,
			preview,
			requestRender: deps.requestRender,
		};
		return config.lines.map(items => (width > 0 ? renderLine(items, env, config) : ""));
	};

	const hookRows = (facts: StatusFacts, width: number): string[] => {
		const rows = store.get().hookStatusRows;
		const show = rows === "inherit" ? (deps.realSettings().showHookStatus ?? true) : rows === "on";
		if (!show || width <= 0) return [];
		return facts.hooks.map(text => truncate(sanitizeHookStatusText(text), width)).filter(row => row !== "");
	};

	return {
		top(cx, attachment, facts, segs) {
			const slot = slotOf(attachment);
			if (!slot || modeFor(attachment) !== "top") return undefined;
			return renderAll(cx, cx.width, slot, facts, segs, false).at(-1) ?? "";
		},

		panel(cx, placement, facts, segs) {
			const out: string[] = [];
			if (modeFor(deps.attachment()) === "bottom" && !placement.autocomplete) {
				const lines = nonEmpty(renderAll(cx, cx.width, "free", facts, segs, false));
				if (lines.length > 0) {
					if (placement.gap) out.push("");
					out.push(...lines);
				}
			}
			out.push(...hookRows(facts, cx.width));
			return out;
		},

		bar(cx, facts, segs) {
			return nonEmpty(renderAll(cx, cx.width, "free", facts, segs, false))[0] ?? "";
		},

		above(cx, facts, segs) {
			const attachment = deps.attachment();
			if (modeFor(attachment) !== "top") return [];
			const slot = slotOf(attachment);
			if (!slot) return nonEmpty(renderAll(cx, cx.width, "free", facts, segs, false));
			return nonEmpty(renderAll(cx, cx.width, slot, facts, segs, false).slice(0, -1));
		},

		previewLines(cx, width, facts, segs) {
			const attachment = deps.attachment();
			const slot = slotOf(attachment);
			const surface = modeFor(attachment) === "top" && slot ? slot : "free";
			return nonEmpty(renderAll(cx, width, surface, facts, segs, true));
		},
	};
}
