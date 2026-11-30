import { beforeAll, describe, expect, test } from "bun:test";
import { currentTheme, jsx, type UiNode, visibleWidth } from "../src/host";
import { accentSgr, paintSeg, segsOf } from "../src/segs";
import { installSegPainter, seg, TEST_ACCENT, withPaint } from "./support";

beforeAll(installSegPainter);

describe("segsOf", () => {
	test("keys a bar's seg children by segment id", () => {
		const bar = jsx("status", { role: "omp.status", children: [seg("git", "main")] }) as UiNode;
		expect([...segsOf(bar.children()).keys()]).toEqual(["git"]);
		expect(segsOf([]).size).toBe(0);
	});
});

describe("paintSeg", () => {
	test("cuts a segment to the width it is given", () => {
		const row = withPaint(40, cx => paintSeg(cx, seg("path", "hello world"), 3));
		expect(visibleWidth(row)).toBeLessThanOrEqual(3);
	});

	test("paints the full segment when it fits", () => {
		const row = withPaint(40, cx => paintSeg(cx, seg("path", "hello"), 40));
		expect(Bun.stripANSI(row)).toBe("hello");
	});
});

describe("accentSgr", () => {
	test("falls back to the border accent without a session title", () => {
		const sgr = withPaint(10, cx => accentSgr(cx, undefined));
		expect(sgr).toBe(currentTheme().fgSgr("borderAccent"));
	});

	test("reads the session accent omp's painter draws", () => {
		expect(withPaint(10, cx => accentSgr(cx, "abc"))).toBe(TEST_ACCENT);
	});
});
