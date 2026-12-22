import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { defaultConfigPath } from "./config";
import { createFrameRenderer, type FrameRenderer } from "./frame";
import { shapeAttachment } from "./helpers";
import { cfgComposerShape, jsx, logger, nativeRendering, settings, VERSION } from "./host";
import { mirrorBuiltinLines } from "./presets";
import { ConfigStore } from "./store";
import {
	ABOVE_ROLE,
	BELOW_ROLE,
	canTakeOver,
	captureStatusLine,
	installTakeover,
	realStatusLineSettings,
	refreshInjection,
	scrubComposerCache,
	takeoverState,
} from "./takeover";
import { openSettings } from "./ui/settings";
import type { PluginData } from "./widgets/types";

const WIDGET_KEY = "statusliney";

function isInteractive(ctx: ExtensionContext): boolean {
	return ctx.hasUI && (ctx.mode === undefined || ctx.mode === "tui");
}

/** Repaint every plugin row (the ticker, async widget results, config edits). */
function bump(): void {
	const { tick } = takeoverState();
	tick.set(tick.peek() + 1);
}

export default function statusliney(pi: ExtensionAPI): void {
	try {
		setup(pi);
	} catch (error) {
		logger.warn("statusliney: setup failed; built-in statusline kept", { error: String(error) });
	}
}

function setup(pi: ExtensionAPI): void {
	const store = new ConfigStore(defaultConfigPath(), mirrorBuiltinLines);
	store.load();

	const data: PluginData = {
		tools: {},
		exec: (command, args, options) => pi.exec(command, args, options),
		getConfig: () => store.get(),
	};
	const renderer: FrameRenderer = createFrameRenderer(store, data, {
		attachment: () => {
			const shape = cfgComposerShape.get(settings);
			return shapeAttachment(shape) ?? takeoverState().attachments.get(shape);
		},
		realSettings: realStatusLineSettings,
		requestRender: bump,
	});

	let ticker: NodeJS.Timeout | undefined;
	let tickerMs = 0;
	const stopTicker = (): void => {
		clearInterval(ticker);
		ticker = undefined;
		tickerMs = 0;
	};
	const startTicker = (): void => {
		const ms = store.get().refreshMs;
		if (ticker && tickerMs === ms) return;
		stopTicker();
		tickerMs = ms;
		ticker = setInterval(bump, ms);
		ticker.unref?.();
	};

	let notify: ((message: string) => void) | undefined;
	const flushWarnings = (): void => {
		if (!notify) return;
		for (const warning of store.takeWarnings()) notify(warning);
	};

	let attached = false;
	store.onChange(() => {
		flushWarnings();
		if (!attached) return;
		refreshInjection();
		if (ticker) startTicker();
		bump();
	});

	let warnedUnsupported = false;
	let scrubbed = false;
	const attach = (ctx: ExtensionContext): void => {
		if (ctx.agent?.kind === "sub") return;
		data.sessionManager = ctx.sessionManager;
		if (!isInteractive(ctx)) return;
		notify = message => ctx.ui.notify(message, "warning");
		if (!canTakeOver()) {
			if (!warnedUnsupported) {
				warnedUnsupported = true;
				notify(`statusliney: unsupported omp internals (${VERSION}); built-in statusline kept`);
			}
			return;
		}
		// Only the binding that claims the bar touches the startup cache: subagent and print-mode
		// bindings, and omp builds the takeover does not support, leave the user's prepaint alone.
		// A native terminal draws omp's own bar, so its prepaint keeps the built-in segments.
		if (!scrubbed && !nativeRendering()) {
			scrubbed = true;
			scrubComposerCache();
		}
		// Every factory binding builds a renderer; the main interactive session's attach claims the bar.
		installTakeover(renderer, store);
		attached = true;
		takeoverState().notify = notify;
		captureStatusLine(ctx.ui);
		refreshInjection();
		ctx.ui.setWidget(`${WIDGET_KEY}-above`, () => jsx("col", { role: ABOVE_ROLE }), { placement: "aboveEditor" });
		ctx.ui.setWidget(`${WIDGET_KEY}-below`, () => jsx("col", { role: BELOW_ROLE }), { placement: "belowEditor" });
		flushWarnings();
		startTicker();
		bump();
	};

	pi.on("session_start", (_event, ctx) => attach(ctx));
	pi.on("session_switch", (_event, ctx) => attach(ctx));
	pi.on("tool_execution_start", event => {
		data.tools.running = event.toolName;
	});
	pi.on("tool_execution_end", event => {
		data.tools.running = undefined;
		data.tools.last = event.toolName;
	});
	pi.on("session_shutdown", () => {
		stopTicker();
		store.dispose();
	});

	pi.registerCommand("statusliney-settings", {
		description: "Configure the statusliney statusline (live preview, auto-saved)",
		handler: async (_args, ctx) => {
			if (!isInteractive(ctx) || !attached) {
				ctx.ui.notify("statusliney-settings needs the interactive TUI", "warning");
				return;
			}
			await openSettings(ctx, store, renderer);
		},
	});
}
