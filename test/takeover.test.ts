import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { setNativeRenderingForTest } from "@oh-my-pi/pi-tui";
import { normalizeConfig, type StatuslineyConfig } from "../src/config";
import { createFrameRenderer } from "../src/frame";
import {
	type Block,
	createRoot,
	currentTheme,
	defineRolePainter,
	EMPTY_BLOCK,
	jsx,
	type Painter,
	renderBlock,
	type SessionStatusLine,
	STATUS_LINE_PRESETS,
	StartupCache,
	staticEnvironment,
	type UiNode,
} from "../src/host";
import {
	BELOW_ROLE,
	exactRolePainter,
	guardedPaint,
	injectedSettings,
	installTakeover,
	requiredSegments,
	takeoverState,
} from "../src/takeover";
import { facts, seg, withPaint } from "./support";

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
	state.failures.clear();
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
	test("three failing paints restore omp's painter once the paint is over", async () => {
		const original: Painter = () => ORIGINAL;
		const node = jsx("col", { role: "statusliney.test-guard" }) as UiNode;
		let calls = 0;
		const boom = () => {
			calls++;
			throw new Error("boom");
		};
		const state = takeoverState();
		withPaint(10, cx => {
			expect(guardedPaint("test", original, boom, node, cx).rows).toEqual([]);
			expect(guardedPaint("test", original, boom, node, cx).rows).toEqual([]);
			guardedPaint("test", original, boom, node, cx);
			// Painters never write reactive state: the switch waits for the paint to end.
			expect(state.disabled.peek()).toBe(false);
			expect(guardedPaint("test", original, boom, node, cx)).toBe(EMPTY_BLOCK);
		});
		await Promise.resolve();
		expect(state.disabled.peek()).toBe(true);
		withPaint(10, cx => {
			expect(guardedPaint("test", original, boom, node, cx)).toBe(ORIGINAL);
		});
		expect(calls).toBe(3);
	});

	test("a painter that keeps failing is caught even while another one paints fine", async () => {
		const original: Painter = () => ORIGINAL;
		const node = jsx("col", { role: "statusliney.test-guard" }) as UiNode;
		const boom = () => {
			throw new Error("boom");
		};
		const fine = () => ({ rows: ["ok"] });
		withPaint(10, cx => {
			for (let frame = 0; frame < 3; frame++) {
				guardedPaint("failing", original, boom, node, cx);
				guardedPaint("healthy", original, fine, node, cx);
			}
		});
		await Promise.resolve();
		expect(takeoverState().disabled.peek()).toBe(true);
	});
});

describe("omp's painters", () => {
	test("a role covered only by a prefix or kind painter is not omp's own", () => {
		defineRolePainter("status", "statusliney.probe", () => ORIGINAL, { prefix: true });
		expect(exactRolePainter("status", "statusliney.probe.missing")).toBeUndefined();
		expect(exactRolePainter("status", "omp.status.top")?.(jsx("status", {}) as UiNode, undefined as never)).toBe(
			ORIGINAL,
		);
	});
});

describe("startup prepaint", () => {
	test("the cached prediction carries no built-in segments", () => {
		const state = takeoverState();
		const originals = state.originals;
		if (!originals) throw new Error("takeover not installed");
		const real = originals.writeStatus;
		const written: unknown[] = [];
		const options: unknown[] = [];
		originals.writeStatus = function (_cwd, status, opts) {
			written.push(status.settings);
			options.push(opts);
		};
		try {
			const cache: StartupCache = Object.create(StartupCache.prototype);
			cache.writeStatus("/tmp", {
				settings: { preset: "default", showHookStatus: true },
				facts: { usingSubscription: false, autoCompact: true, context: { tokens: 0, window: 0, percent: null } },
			}, { local: true });
		} finally {
			originals.writeStatus = real;
		}
		expect(written).toEqual([
			{ preset: "custom", leftSegments: [], rightSegments: [], showHookStatus: false },
		]);
		// A project-scoped prediction stays out of the any-project row.
		expect(options).toEqual([{ local: true }]);
	});

	test("a native terminal keeps omp's own predicted bar", () => {
		setNativeRenderingForTest(true);
		const originals = takeoverState().originals;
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
		// Tern draws omp's bar itself, so its next prepaint must show that bar, not the plugin's blank one.
		expect(written).toEqual([{ preset: "default", showHookStatus: true }]);
	});
});

describe("late capture", () => {
	test("the plugin's rows under the composer appear once the live status line is captured", () => {
		const state = takeoverState();
		const env = staticEnvironment(currentTheme());
		const below = createRoot(() => jsx("col", { role: BELOW_ROLE }) as UiNode);
		state.statusLine = undefined;
		expect(renderBlock(below, 40, { env }).rows).toEqual([]);
		state.statusLine = { facts: () => facts({ hooks: ["HOOK"] }) } as unknown as SessionStatusLine; // painters read facts only
		try {
			state.tick.set(state.tick.peek() + 1);
			expect(renderBlock(below, 40, { env }).rows.map(row => Bun.stripANSI(row))).toEqual(["HOOK"]);
		} finally {
			state.statusLine = undefined;
		}
	});

	test("a panel without a bar keeps the seg nodes the composer's top chrome published", async () => {
		const state = takeoverState();
		const segs = [seg("model", "Opus")];
		const top = jsx("status", { role: "omp.status.top", term: { attachment: "top-border", segs } }) as UiNode;
		const panel = jsx("col", {
			role: "omp.status.panel",
			term: { placement: { bar: "none", gap: false, autocomplete: false } },
		}) as UiNode;
		state.statusLine = { facts: () => facts() } as unknown as SessionStatusLine; // painters read facts only
		try {
			withPaint(40, cx => {
				cx.paint(top, 40);
				cx.paint(panel, 40);
			});
			await Promise.resolve();
			expect(state.segs.peek()).toBe(segs);
		} finally {
			state.statusLine = undefined;
		}
	});

	test("omp's panel draws nothing while the plugin draws the rows below", () => {
		const state = takeoverState();
		const placement = { bar: "full", gap: false, autocomplete: false };
		const panel = jsx("col", { role: "omp.status.panel", term: { placement } }) as UiNode;
		state.statusLine = { facts: () => facts({ hooks: ["HOOK"] }) } as unknown as SessionStatusLine; // painters read facts only
		try {
			expect(withPaint(40, cx => cx.paint(panel, 40).rows)).toEqual([]);
		} finally {
			state.statusLine = undefined;
		}
	});
});
