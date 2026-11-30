/**
 * omp's own segment rendering, borrowed: the built-in bar node keeps one
 * `seg` child per visible configured segment (keyed by segment id), and
 * painting one through the paint context runs omp's `seg|omp.status.*`
 * painter: the exact built-in look, session accent, spinner and links.
 */
import { createRoot, jsx, type PaintContext, type SegLook, type UiNode } from "./host";

/** The `seg` children of omp's bar node by segment id; empty without a bar. */
export function segsOf(bar: UiNode | undefined): Map<string, UiNode> {
	const segs = new Map<string, UiNode>();
	for (const child of bar?.children() ?? []) {
		const key = child.key();
		if (child.kind === "seg" && key !== undefined) segs.set(key, child);
	}
	return segs;
}

/** One row of `seg` painted at `width` cells by omp's painter (cut from the end its look names). */
export function paintSeg(cx: PaintContext, seg: UiNode, width: number): string {
	return cx.paint(seg, Math.max(0, width)).rows[0] ?? "";
}

/** Probe nodes per session title: a one-piece look in the session accent. */
const probes = new Map<string, UiNode>();

const PROBE_TEXT = "\u2501";

/**
 * The SGR that opens text in the session accent of `title`, as omp's painter
 * derives it from the title and theme (that derivation is not importable);
 * the border accent without a title.
 */
export function accentSgr(cx: PaintContext, title: string | undefined): string {
	const fallback = cx.theme.fgSgr("borderAccent");
	if (!title) return fallback;
	let probe = probes.get(title);
	if (!probe) {
		if (probes.size >= 64) probes.clear();
		const look: SegLook = { pieces: [{ t: PROBE_TEXT, s: "sessionAccent" }], title };
		probe = createRoot(() => jsx("seg", { role: "omp.status.statusliney-accent", term: look }) as UiNode); // jsx of a lowercase kind builds a UiNode
		probes.set(title, probe);
	}
	const row = paintSeg(cx, probe, 1);
	const at = row.indexOf(PROBE_TEXT);
	return at > 0 ? row.slice(0, at) : fallback;
}
