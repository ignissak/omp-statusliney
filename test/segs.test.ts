import { beforeAll, describe, expect, test } from "bun:test";
import {
	createRoot,
	currentTheme,
	defineRolePainter,
	EMPTY_BLOCK,
	jsx,
	type PaintContext,
	renderBlock,
	type SegLook,
	staticEnvironment,
	truncate,
	type UiNode,
	visibleWidth,
} from "../src/host";
import { accentSgr, paintSeg, segsOf } from "../src/segs";

const ACCENT = "\x1b[38;5;99m";

/** Run `fn` inside a real paint of a throwaway node. */
function withPaint<T>(width: number, fn: (cx: PaintContext) => T): T {
	let out: T | undefined;
	defineRolePainter("col", "statusliney.test", (_node, cx) => {
		out = fn(cx);
		return EMPTY_BLOCK;
	});
	createRoot(dispose => {
		renderBlock(jsx("col", { role: "statusliney.test" }) as UiNode, width, {
			env: staticEnvironment(currentTheme()),
		});
		dispose();
	});
	return out as T;
}

const seg = (key: string, look: SegLook): UiNode => jsx("seg", { role: `omp.status.${key}`, term: look }, key) as UiNode;

beforeAll(() => {
	// Stand-in for omp's seg painter (ui/styles is not importable): text pieces cut to width,
	// `sessionAccent` text in a fixed accent color.
	defineRolePainter(
		"seg",
		"omp.status",
		(node, cx) => {
			const look = (node.props() as { term?: SegLook }).term;
			const text = (look?.pieces ?? [])
				.map(piece => ("t" in piece ? (piece.s === "sessionAccent" ? `${ACCENT}${piece.t}\x1b[39m` : piece.t) : ""))
				.join("");
			return { rows: [truncate(text, cx.width)] };
		},
		{ prefix: true },
	);
});

describe("segsOf", () => {
	test("keys a bar's seg children by segment id", () => {
		const bar = jsx("status", { role: "omp.status", children: [seg("git", { pieces: [{ t: "main" }] })] }) as UiNode;
		expect([...segsOf(bar).keys()]).toEqual(["git"]);
		expect(segsOf(undefined).size).toBe(0);
	});
});

describe("paintSeg", () => {
	test("cuts a segment to the width it is given", () => {
		const row = withPaint(40, cx => paintSeg(cx, seg("path", { pieces: [{ t: "hello world" }] }), 3));
		expect(visibleWidth(row)).toBeLessThanOrEqual(3);
	});

	test("paints the full segment when it fits", () => {
		const row = withPaint(40, cx => paintSeg(cx, seg("path", { pieces: [{ t: "hello" }] }), 40));
		expect(Bun.stripANSI(row)).toBe("hello");
	});
});

describe("accentSgr", () => {
	test("falls back to the border accent without a session title", () => {
		const sgr = withPaint(10, cx => accentSgr(cx, undefined));
		expect(sgr).toBe(currentTheme().fgSgr("borderAccent"));
	});

	test("reads the session accent omp's painter draws", () => {
		expect(withPaint(10, cx => accentSgr(cx, "abc"))).toBe(ACCENT);
	});
});
