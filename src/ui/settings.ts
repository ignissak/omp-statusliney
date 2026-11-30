import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { FrameRenderer } from "../frame";
import {
	currentTheme,
	defineRolePainter,
	EMPTY_BLOCK,
	jsx,
	type KeyEvent,
	logger,
	type PaintContext,
	signal,
	type Theme,
	truncate,
	type UiNode,
	visibleWidth,
} from "../host";
import { segsOf } from "../segs";
import type { ConfigStore } from "../store";
import { takeoverState } from "../takeover";
import { MainView, type Nav, type View } from "./views";

const SETTINGS_ROLE = "statusliney.settings";

/** Takes the input editor's place: live preview box, the current view, and its key hints. */
class SettingsPanel {
	readonly #stack: View[] = [];
	readonly #nav: Nav;

	constructor(
		readonly store: ConfigStore,
		readonly renderer: FrameRenderer,
		readonly done: () => void,
	) {
		this.#nav = {
			store,
			get theme() {
				return currentTheme();
			},
			push: view => this.#stack.push(view),
			pop: () => {
				this.#stack.pop();
				if (this.#stack.length === 0) this.#close();
			},
			close: () => this.#close(),
		};
		this.#stack.push(new MainView(this.#nav));
	}

	#close(): void {
		this.store.setPreview(undefined);
		this.done();
	}

	#previewBox(cx: PaintContext, theme: Theme): string[] {
		const { width } = cx;
		const box = theme.symbols.box;
		const inner = Math.max(0, width - 4);
		const title = " Preview ";
		const top = `${box.topLeft}${box.horizontal}${title}${box.horizontal.repeat(Math.max(0, width - 3 - visibleWidth(title)))}${box.topRight}`;
		const state = takeoverState();
		const facts = state.statusLine?.facts();
		let lines: string[] = [];
		try {
			if (facts) lines = this.renderer.previewLines(cx, inner, facts, segsOf(state.segs()));
		} catch (error) {
			// An uncaught paint error escapes omp's frame loop and ends the process.
			logger.debug("statusliney: settings preview failed", { error: String(error) });
			lines = [theme.fg("error", `preview failed: ${errorText(error)}`)];
		}
		const body = (lines.length > 0 ? lines : [theme.fg("dim", "(nothing visible)")]).map(line => {
			const fitted = truncate(line, inner);
			const pad = " ".repeat(Math.max(0, inner - visibleWidth(fitted)));
			return `${theme.fg("border", box.vertical)} ${fitted}\x1b[0m${pad} ${theme.fg("border", box.vertical)}`;
		});
		const bottom = `${box.bottomLeft}${box.horizontal.repeat(Math.max(0, width - 2))}${box.bottomRight}`;
		return [theme.fg("border", top), ...body, theme.fg("border", bottom)];
	}

	render(cx: PaintContext): string[] {
		const { theme, width } = cx;
		const view = this.#stack[this.#stack.length - 1];
		const out = [
			theme.fg("accent", theme.style("strong", "statusliney settings")),
			...this.#previewBox(cx, theme),
			"",
			...(view?.render(width) ?? []),
			"",
			theme.fg("muted", view?.hint ?? ""),
		];
		return out.map(line => (visibleWidth(line) > width ? truncate(line, width) : line));
	}

	handle(key: KeyEvent): void {
		this.#stack[this.#stack.length - 1]?.handle(key);
	}
}

interface SettingsLook {
	readonly panel: SettingsPanel;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

let painterInstalled = false;

function installPainter(): void {
	if (painterInstalled) return;
	painterInstalled = true;
	defineRolePainter("col", SETTINGS_ROLE, (node, cx) => {
		const props = node.props();
		const look = "term" in props ? (props.term as SettingsLook | undefined) : undefined; // our own node carries this look
		if (!look) return EMPTY_BLOCK;
		takeoverState().tick();
		try {
			return { rows: look.panel.render(cx) };
		} catch (error) {
			logger.debug("statusliney: settings panel failed", { error: String(error) });
			return { rows: [truncate(cx.theme.fg("error", `statusliney settings failed: ${errorText(error)}`), cx.width)] };
		}
	});
}

export async function openSettings(ctx: ExtensionContext, store: ConfigStore, renderer: FrameRenderer): Promise<void> {
	installPainter();
	// No overlay: the panel replaces the input editor until it closes, like omp's own pickers.
	await ctx.ui.custom<void>((_ui, _theme, _keybindings, done) => {
		const panel = new SettingsPanel(store, renderer, () => done(undefined));
		const revision = signal(0);
		return jsx("col", {
			role: SETTINGS_ROLE,
			term: (): SettingsLook => {
				revision();
				return { panel };
			},
			onKey: (key: KeyEvent) => {
				if (key.kind === "release") return false;
				panel.handle(key);
				revision.set(revision.peek() + 1);
				return true;
			},
		}) as UiNode;
	});
	store.setPreview(undefined);
}
