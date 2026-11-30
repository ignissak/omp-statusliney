import { beforeAll, describe, expect, test } from "bun:test";
import type { StatuslineyConfig, WidgetItem } from "../src/config";
import {
	currentTheme,
	formatNumber,
	type PaintContext,
	STATUS_LINE_SEGMENT_IDS,
	type StatusFacts,
	type UiNode,
} from "../src/host";
import { getWidget } from "../src/widgets/registry";
import type { BuiltinPrefs, RenderEnv, Surface } from "../src/widgets/types";
import { facts, installSegPainter, segMap, withPaint } from "./support";

const builtin: BuiltinPrefs = {
	preset: "default",
	separator: "powerline-thin",
	transparent: false,
	sessionAccent: true,
	compactThinkingLevel: false,
	contextLine: "embedded",
	showHookStatus: true,
	segmentOptions: {},
};

function env(
	cx: PaintContext,
	options: { facts?: StatusFacts; segs?: Map<string, UiNode>; surface?: Surface; width?: number } = {},
): RenderEnv {
	return {
		cx,
		facts: options.facts ?? facts(),
		segs: options.segs ?? new Map(),
		theme: cx.theme,
		width: options.width ?? 80,
		surface: options.surface ?? "free",
		builtin,
		data: { tools: {}, getConfig: () => ({ refreshMs: 1000, gitRefreshMs: 5000 }) as StatuslineyConfig },
		preview: false,
		requestRender: () => {},
	};
}

function render(type: string, build: (cx: PaintContext) => RenderEnv, options?: WidgetItem["options"]): string | null {
	const def = getWidget(type);
	if (!def) throw new Error(`no widget ${type}`);
	return withPaint(80, cx => def.render({ id: type, type, options }, build(cx)));
}

const plain = (text: string | null) => (text === null ? null : Bun.stripANSI(text));

beforeAll(installSegPainter);

describe("built-in segment widgets", () => {
	test("every omp segment id has a widget", () => {
		for (const id of STATUS_LINE_SEGMENT_IDS) expect(getWidget(id)?.category).toBe("omp");
	});

	test("paint omp's seg for their id", () => {
		expect(plain(render("model", cx => env(cx, { segs: segMap({ model: "opus" }) })))).toBe("opus");
	});

	test("hide while omp shows no seg for their id", () => {
		expect(render("model", cx => env(cx))).toBeNull();
	});

	test("subagents read the badge omp shows while agents run", () => {
		expect(plain(render("subagents", cx => env(cx, { segs: segMap({ "subagent-badge": "2" }) })))).toBe("2");
	});

	test("the session title stays off the band row", () => {
		const segs = segMap({ session_name: "title" });
		expect(render("session_name", cx => env(cx, { segs, surface: "band" }))).toBeNull();
		expect(plain(render("session_name", cx => env(cx, { segs, surface: "box" })))).toBe("title");
	});

	test("path reshrinks by painting narrower", () => {
		const def = getWidget("path");
		const out = withPaint(80, cx =>
			def?.reshrink?.({ id: "p", type: "path" }, env(cx, { segs: segMap({ path: "/a/long/project/path" }) }), 6),
		);
		expect(Bun.stripANSI(out ?? "").length).toBeLessThanOrEqual(6);
	});
});

describe("fact widgets", () => {
	test("jobs show the running count", () => {
		expect(plain(render("jobs", cx => env(cx, { facts: facts({ jobs: 2 }) })))).toContain("2");
		expect(render("jobs", cx => env(cx))).toBeNull();
	});

	test("context bar shows the used percent", () => {
		expect(plain(render("context_bar", cx => env(cx)))).toContain("25%");
	});

	test("context widgets hide without a context window", () => {
		const empty = facts({ context: { tokens: 0, window: 0, percent: null } });
		expect(render("context_bar", cx => env(cx, { facts: empty }))).toBeNull();
		expect(render("context_remaining", cx => env(cx, { facts: empty }))).toBeNull();
	});

	test("context remaining counts tokens left", () => {
		expect(plain(render("context_remaining", cx => env(cx)))).toContain(`${formatNumber(150_000)} left`);
	});

	test("thinking shows the effort word", () => {
		const thinking = facts({ model: { id: "m", thinking: true }, thinkingLevel: "high" });
		expect(plain(render("thinking", cx => env(cx, { facts: thinking })))).toContain("high");
	});

	test("provider names the model's provider", () => {
		const withModel = facts({ model: { id: "m", thinking: false, provider: "anthropic" } });
		expect(plain(render("provider", cx => env(cx, { facts: withModel })))).toBe("anthropic");
	});

	test("cost rate divides spend by active hours", () => {
		const spent = facts({ activeMs: 1_800_000, usage: { ...facts().usage, cost: 1 } });
		expect(plain(render("cost_rate", cx => env(cx, { facts: spent })))).toBe("$2.00/h");
	});
});

describe("context gauge", () => {
	test("draws a plain rule without a context window", () => {
		const def = getWidget("context_gauge");
		const empty = facts({ context: { tokens: 0, window: 0, percent: null } });
		const out = withPaint(80, cx => def?.renderFlex?.({ id: "g", type: "context_gauge" }, env(cx, { facts: empty, surface: "box" }), 12));
		expect(Bun.stripANSI(out ?? "")).toBe(currentTheme().symbols.box.horizontal.repeat(12));
	});

	test("embeds percent and window labels when asked", () => {
		const def = getWidget("context_gauge");
		const out = withPaint(80, cx => {
			const e = { ...env(cx, { surface: "box" }), embedContext: true };
			return def?.renderFlex?.({ id: "g", type: "context_gauge" }, e, 40);
		});
		const text = Bun.stripANSI(out ?? "");
		expect(text).toContain("25%");
		expect(text).toContain(formatNumber(200_000));
		expect(text.length).toBe(40);
	});
});
