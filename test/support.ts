import {
	createRoot,
	currentTheme,
	defineRolePainter,
	EMPTY_BLOCK,
	jsx,
	type PaintContext,
	renderBlock,
	type SegLook,
	type StatusFacts,
	staticEnvironment,
	truncate,
	type UiNode,
} from "../src/host";

/** The SGR the stand-in seg painter draws `sessionAccent` text in. */
export const TEST_ACCENT = "\x1b[38;2;10;20;30m";

/**
 * Stand-in for omp's seg painter (`ui/styles` is not importable): text pieces
 * cut to the width, `sessionAccent` text in {@link TEST_ACCENT}.
 */
export function installSegPainter(): void {
	defineRolePainter(
		"seg",
		"omp.status",
		(node, cx) => {
			const props = node.props();
			const look: SegLook | undefined = "term" in props ? (props.term as SegLook) : undefined; // tests build every seg with a SegLook
			const text = (look?.pieces ?? [])
				.map(piece =>
					"t" in piece ? (piece.s === "sessionAccent" ? `${TEST_ACCENT}${piece.t}\x1b[39m` : piece.t) : "",
				)
				.join("");
			return { rows: [truncate(text, cx.width)] };
		},
		{ prefix: true },
	);
}

/** Run `fn` inside a real paint of a throwaway node at `width`. */
export function withPaint<T>(width: number, fn: (cx: PaintContext) => T): T {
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

export function seg(key: string, text: string): UiNode {
	const look: SegLook = { pieces: [{ t: text }] };
	return jsx("seg", { role: `omp.status.${key}`, term: look }, key) as UiNode;
}

export function segMap(entries: Record<string, string>): Map<string, UiNode> {
	return new Map(Object.entries(entries).map(([key, text]) => [key, seg(key, text)]));
}

export function facts(overrides: Partial<StatusFacts> = {}): StatusFacts {
	return {
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, premiumRequests: 0, cost: 0 },
		usingSubscription: false,
		context: { tokens: 50_000, window: 200_000, percent: 25 },
		autoCompact: true,
		cwd: "/tmp/project",
		now: 0,
		subagents: 0,
		jobs: 0,
		activeMs: 0,
		hooks: [],
		...overrides,
	};
}
