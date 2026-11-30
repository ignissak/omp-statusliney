import { beforeAll, describe, expect, test } from "bun:test";
import { normalizeConfig, type StatuslineyConfig } from "../src/config";
import { createFrameRenderer, type FrameDeps } from "../src/frame";
import { type StatusAttachment, visibleWidth } from "../src/host";
import type { PluginData } from "../src/widgets/types";
import { facts, installSegPainter, withPaint } from "./support";

const text = (id: string, value: string) => ({ id, type: "text", options: { text: value } });

function config(overrides: Partial<StatuslineyConfig> = {}): StatuslineyConfig {
	const base = normalizeConfig({ lines: [[text("a", "one")], [text("b", "two")]] }, () => []).config;
	return { ...base, ...overrides };
}

function renderer(cfg: StatuslineyConfig, attachment: StatusAttachment | undefined) {
	const data: PluginData = { tools: {}, getConfig: () => cfg };
	const deps: FrameDeps = { attachment: () => attachment, realSettings: () => ({}), requestRender: () => {} };
	return createFrameRenderer({ get: () => cfg }, data, deps);
}

const placement = { bar: "none" as const, gap: false, autocomplete: false };
const plain = (rows: readonly string[]) => rows.map(row => Bun.stripANSI(row).trim());

beforeAll(installSegPainter);

describe("placement", () => {
	test("auto on a box composer puts the last line in the border and the rest above", () => {
		const r = renderer(config(), "top-border");
		withPaint(80, cx => {
			expect(Bun.stripANSI(r.top(cx, "top-border", facts(), new Map()) ?? "")).toContain("two");
			const above = plain(r.above(cx, facts(), new Map()));
			expect(above).toHaveLength(1);
			expect(above[0]).toContain("one");
			expect(r.panel(cx, placement, facts(), new Map())).toEqual([]);
		});
	});

	test("bottom placement leaves the border empty and draws every line below", () => {
		const r = renderer(config({ placement: "bottom" }), "top-border");
		withPaint(80, cx => {
			expect(r.top(cx, "top-border", facts(), new Map())).toBeUndefined();
			expect(plain(r.panel(cx, placement, facts(), new Map()))).toEqual(["one", "two"]);
		});
	});

	test("a shape without a top slot draws below with its gap row", () => {
		const r = renderer(config(), undefined);
		withPaint(80, cx => {
			expect(plain(r.panel(cx, { bar: "full", gap: true, autocomplete: false }, facts(), new Map()))).toEqual([
				"",
				"one",
				"two",
			]);
		});
	});

	test("the completion menu takes the bottom lines' rows", () => {
		const r = renderer(config(), undefined);
		withPaint(80, cx => {
			expect(r.panel(cx, { bar: "full", gap: false, autocomplete: true }, facts(), new Map())).toEqual([]);
		});
	});

	test("hook statuses follow the bottom lines when on", () => {
		const r = renderer(config({ hookStatusRows: "on" }), undefined);
		withPaint(80, cx => {
			const rows = plain(r.panel(cx, { bar: "full", gap: false, autocomplete: false }, facts({ hooks: ["x"] }), new Map()));
			expect(rows.at(-1)).toBe("x");
		});
	});
});

describe("narrow terminals", () => {
	for (const width of [0, 5]) {
		test(`no row exceeds ${width} cells`, () => {
			const r = renderer(config({ placement: "bottom" }), undefined);
			const rows = withPaint(width, cx => [
				...r.panel(cx, { bar: "full", gap: false, autocomplete: false }, facts(), new Map()),
				...r.above(cx, facts(), new Map()),
			]);
			for (const row of rows) expect(visibleWidth(row)).toBeLessThanOrEqual(width);
		});
	}
});

describe("widget styling", () => {
	test("bold items render bold", () => {
		const cfg = normalizeConfig({ lines: [[{ ...text("a", "one"), bold: true }]], placement: "bottom" }, () => []).config;
		const r = renderer(cfg, undefined);
		const rows = withPaint(80, cx => r.panel(cx, { bar: "full", gap: false, autocomplete: false }, facts(), new Map()));
		expect(rows[0]).toContain("\x1b[1m");
	});
});
