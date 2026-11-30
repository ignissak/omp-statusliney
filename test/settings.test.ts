import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { FrameRenderer } from "../src/frame";
import type { SessionStatusLine, UiNode } from "../src/host";
import { ConfigStore } from "../src/store";
import { takeoverState } from "../src/takeover";
import { openSettings } from "../src/ui/settings";
import { facts, installSegPainter, withPaint } from "./support";

const failing: FrameRenderer = {
	top: () => undefined,
	panel: () => [],
	bar: () => "",
	above: () => [],
	previewLines: () => {
		throw new Error("widget broke");
	},
};

let dir: string | undefined;

beforeAll(installSegPainter);

afterEach(() => {
	takeoverState().statusLine = undefined;
	if (dir) fs.rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});

/** The node `/statusliney-settings` hands to `ctx.ui.custom`. */
function settingsNode(renderer: FrameRenderer): UiNode {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), "sly-settings-"));
	const store = new ConfigStore(path.join(dir, "statusliney.json"), () => []);
	store.load();
	let node: UiNode | undefined;
	const ctx = {
		ui: {
			custom: (factory: (...args: unknown[]) => unknown) => {
				node = factory(undefined, undefined, undefined, () => {}) as UiNode;
				return new Promise(() => {});
			},
		},
	} as unknown as ExtensionContext; // openSettings only calls ctx.ui.custom
	void openSettings(ctx, store, renderer);
	if (!node) throw new Error("settings did not open");
	return node;
}

describe("settings panel", () => {
	test("a widget that throws while previewing draws an error row instead of crashing omp", () => {
		takeoverState().statusLine = { facts: () => facts() } as unknown as SessionStatusLine; // the panel reads facts only
		const node = settingsNode(failing);
		const rows = withPaint(80, cx => cx.paint(node, 80).rows);
		expect(rows.map(row => Bun.stripANSI(row)).join("\n")).toContain("widget broke");
	});
});
