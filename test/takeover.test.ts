import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { setNativeRenderingForTest } from "@oh-my-pi/pi-tui";
import { normalizeConfig, type StatuslineyConfig } from "../src/config";
import { createFrameRenderer } from "../src/frame";
import {
	type Block,
	defineRolePainter,
	jsx,
	type Painter,
	STATUS_LINE_PRESETS,
	StartupCache,
	type UiNode,
} from "../src/host";
import { guardedPaint, injectedSettings, installTakeover, requiredSegments, takeoverState } from "../src/takeover";
import { withPaint } from "./support";

function config(types: string[]): StatuslineyConfig {
	return normalizeConfig({ lines: [types.map(type => ({ id: type, type }))] }, () => []).config;
}

const ORIGINAL: Block = { rows: ["built-in"] };

beforeAll(() => {
	// omp's own status painters live in `ui/styles` (not importable): stand-ins the takeover can wrap.
	defineRolePainter("status", "omp.status.top", () => ORIGINAL);
	defineRolePainter("status", "omp.status", () => ORIGINAL);
	defineRolePainter("col", "omp.status.panel", () => ORIGINAL);
	const cfg = config(["model"]);
	installTakeover(createFrameRenderer({ get: () => cfg }, { tools: {}, getConfig: () => cfg }, {
		attachment: () => undefined,
		realSettings: () => ({}),
		requestRender: () => {},
	}), { get: () => cfg });
});

afterEach(() => {
	setNativeRenderingForTest(false);
	const state = takeoverState();
	state.disabled.set(false);
	state.failures = 0;
});

describe("injected settings", () => {
	test("keep the user's bar and add every built-in segment the layout needs", () => {
		const injected = injectedSettings({ preset: "default" }, config(["git_sha", "hostname", "model"]));
		const { leftSegments, rightSegments } = STATUS_LINE_PRESETS.default;
		expect(injected.preset).toBe("custom");
		expect(injected.leftSegments).toEqual([...leftSegments, "hostname"]);
		expect(injected.rightSegments).toEqual(rightSegments);
	});

	test("git extras keep omp's git facts alive", () => {
		expect(requiredSegments(config(["git_sha"]))).toEqual(["git"]);
	});

	test("pass the real settings through while a native terminal draws the bar", () => {
		setNativeRenderingForTest(true);
		const real = { preset: "minimal" as const };
		expect(injectedSettings(real, config(["hostname"]))).toBe(real);
	});

	test("pass the real settings through once the takeover is disabled", () => {
		takeoverState().disabled.set(true);
		const real = { preset: "minimal" as const };
		expect(injectedSettings(real, config(["hostname"]))).toBe(real);
	});
});

describe("renderer failures never escape into the TUI", () => {
	test("three failing paints restore omp's painter", () => {
		const original: Painter = () => ORIGINAL;
		const node = jsx("col", { role: "statusliney.test-guard" }) as UiNode;
		let calls = 0;
		const boom = () => {
			calls++;
			throw new Error("boom");
		};
		const state = takeoverState();
		withPaint(10, cx => {
			expect(guardedPaint(original, boom, node, cx).rows).toEqual([]);
			expect(guardedPaint(original, boom, node, cx).rows).toEqual([]);
			expect(state.disabled()).toBe(false);
			guardedPaint(original, boom, node, cx);
			expect(state.disabled()).toBe(true);
			expect(guardedPaint(original, boom, node, cx)).toBe(ORIGINAL);
		});
		expect(calls).toBe(3);
	});
});

describe("startup prepaint", () => {
	test("the cached prediction carries no built-in segments", () => {
		const state = takeoverState();
		const originals = state.originals;
		if (!originals) throw new Error("takeover not installed");
		const real = originals.writeStatus;
		const written: unknown[] = [];
		originals.writeStatus = function (_cwd, status) {
			written.push(status.settings);
		};
		try {
			const cache: StartupCache = Object.create(StartupCache.prototype);
			cache.writeStatus("/tmp", {
				settings: { preset: "default", showHookStatus: true },
				facts: { usingSubscription: false, autoCompact: true, context: { tokens: 0, window: 0, percent: null } },
			});
		} finally {
			originals.writeStatus = real;
		}
		expect(written).toEqual([
			{ preset: "custom", leftSegments: [], rightSegments: [], showHookStatus: false },
		]);
	});
});
