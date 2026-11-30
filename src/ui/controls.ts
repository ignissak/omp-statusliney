/**
 * The settings panel's list, settings and text-entry controls, drawn as ANSI
 * rows and driven by pi-tui key events (omp 19 dropped pi-tui's
 * `SelectList`, `SettingsList` and `Input`).
 */
import { type Theme, truncate, visibleWidth } from "../host";

/** A key press: pi-tui's canonical id (`up`, `enter`, `ctrl+c`, `a`) and the text it types. */
export interface Key {
	readonly id: string;
	readonly text?: string;
}

export interface Control {
	handle(key: Key): void;
	render(width: number, theme: Theme): string[];
}

/** Printable text a key types (space included); undefined for control keys. */
function typed(key: Key): string | undefined {
	return key.text && !key.id.includes("+") ? key.text : undefined;
}

/** The first visible row of a `rows`-high window that keeps `selected` in view. */
function windowStart(selected: number, count: number, rows: number): number {
	return Math.max(0, Math.min(selected - Math.floor(rows / 2), count - rows));
}

export interface SelectItem {
	readonly value: string;
	readonly label: string;
	readonly description?: string;
}

/** A cursor list, optionally filtered by what the user types. */
export class SelectControl implements Control {
	onSelect?: (item: SelectItem) => void;
	onCancel?: () => void;
	onSelectionChange?: (item: SelectItem) => void;
	#items: readonly SelectItem[];
	#filter = "";
	#selected = 0;

	constructor(
		items: readonly SelectItem[],
		readonly rows: number,
		readonly options: { readonly search: boolean },
	) {
		this.#items = items;
	}

	/** Items matching the filter, in order. */
	visibleItems(): readonly SelectItem[] {
		if (!this.#filter) return this.#items;
		const needle = this.#filter.toLowerCase();
		return this.#items.filter(item => item.label.toLowerCase().includes(needle));
	}

	getSelectedItem(): SelectItem | undefined {
		return this.visibleItems()[this.#selected];
	}

	setItems(items: readonly SelectItem[]): void {
		this.#items = items;
		this.#selected = Math.min(this.#selected, Math.max(0, this.visibleItems().length - 1));
	}

	setSelectedValue(value: string): void {
		const index = this.visibleItems().findIndex(item => item.value === value);
		if (index >= 0) this.#selected = index;
	}

	#move(to: number): void {
		const count = this.visibleItems().length;
		const next = Math.max(0, Math.min(count - 1, to));
		if (next === this.#selected) return;
		this.#selected = next;
		const item = this.getSelectedItem();
		if (item) this.onSelectionChange?.(item);
	}

	#setFilter(filter: string): void {
		this.#filter = filter;
		this.#selected = 0;
	}

	handle(key: Key): void {
		if (key.id === "escape") this.onCancel?.();
		else if (key.id === "up") this.#move(this.#selected - 1);
		else if (key.id === "down") this.#move(this.#selected + 1);
		else if (key.id === "enter") {
			const item = this.getSelectedItem();
			if (item) this.onSelect?.(item);
		} else if (this.options.search && key.id === "backspace") this.#setFilter(this.#filter.slice(0, -1));
		else if (this.options.search) {
			const text = typed(key);
			if (text) this.#setFilter(this.#filter + text);
		}
	}

	render(width: number, theme: Theme): string[] {
		const out: string[] = [];
		if (this.options.search) out.push(theme.fg("muted", truncate(`Filter: ${this.#filter}`, width)));
		const items = this.visibleItems();
		if (items.length === 0) {
			out.push(theme.fg("muted", truncate("(no matches)", width)));
			return out;
		}
		const start = windowStart(this.#selected, items.length, this.rows);
		items.slice(start, start + this.rows).forEach((item, offset) => {
			const selected = start + offset === this.#selected;
			const label = selected ? theme.fg("accent", item.label) : item.label;
			const description = item.description ? `  ${theme.fg("muted", item.description)}` : "";
			out.push(truncate(`${selected ? theme.fg("accent", "› ") : "  "}${label}${description}`, width));
		});
		return out;
	}
}

export interface SettingItem {
	readonly id: string;
	readonly label: string;
	description?: string;
	currentValue: string;
	/** Enter cycles through these. */
	values?: readonly string[];
	/** Enter opens this control; `done(value)` sets the value, `done()` cancels. */
	submenu?: (current: string, done: (value?: string) => void) => Control;
	/** Shown under the list while the row is selected. */
	warning?: string;
}

/** Label/value rows: enter cycles a value list or opens a submenu. */
export class SettingsControl implements Control {
	#selected = 0;
	#submenu: Control | undefined;

	constructor(
		readonly items: readonly SettingItem[],
		readonly rows: number,
		readonly onChange: (id: string, value: string) => void,
		readonly onCancel: () => void,
	) {}

	updateValue(id: string, value: string): void {
		const item = this.items.find(entry => entry.id === id);
		if (item) item.currentValue = value;
	}

	handle(key: Key): void {
		if (this.#submenu) {
			this.#submenu.handle(key);
			return;
		}
		const item = this.items[this.#selected];
		if (key.id === "escape") this.onCancel();
		else if (key.id === "up") this.#selected = Math.max(0, this.#selected - 1);
		else if (key.id === "down") this.#selected = Math.min(this.items.length - 1, this.#selected + 1);
		else if ((key.id === "enter" || key.id === "space") && item) this.#activate(item);
	}

	#activate(item: SettingItem): void {
		if (item.values && item.values.length > 0) {
			const next = item.values[(item.values.indexOf(item.currentValue) + 1) % item.values.length];
			item.currentValue = next;
			this.onChange(item.id, next);
			return;
		}
		if (!item.submenu) return;
		this.#submenu = item.submenu(item.currentValue, value => {
			this.#submenu = undefined;
			if (value === undefined) return;
			item.currentValue = value;
			this.onChange(item.id, value);
		});
	}

	render(width: number, theme: Theme): string[] {
		if (this.#submenu) return this.#submenu.render(width, theme);
		const labelWidth = Math.min(28, Math.max(0, ...this.items.map(item => visibleWidth(item.label))) + 2);
		const start = windowStart(this.#selected, this.items.length, this.rows);
		const out = this.items.slice(start, start + this.rows).map((item, offset) => {
			const selected = start + offset === this.#selected;
			const label = item.label.padEnd(labelWidth);
			const row = `${selected ? theme.fg("accent", "› ") : "  "}${selected ? theme.fg("accent", label) : label}${theme.fg("muted", item.currentValue || "(empty)")}`;
			return truncate(row, width);
		});
		const current = this.items[this.#selected];
		if (current?.description) out.push(truncate(theme.fg("muted", current.description), width));
		if (current?.warning) out.push(truncate(theme.fg("warning", current.warning), width));
		return out;
	}
}

/** One line of text: enter submits it, escape gives up. */
export class InputControl implements Control {
	#value: string;

	constructor(
		initial: string,
		readonly done: (value?: string) => void,
		readonly label = "",
	) {
		this.#value = initial;
	}

	handle(key: Key): void {
		if (key.id === "escape") this.done(undefined);
		else if (key.id === "enter") this.done(this.#value);
		else if (key.id === "backspace") this.#value = this.#value.slice(0, -1);
		else {
			const text = typed(key);
			if (text) this.#value += text;
		}
	}

	render(width: number, theme: Theme): string[] {
		const out: string[] = [];
		if (this.label) out.push(theme.fg("muted", truncate(`${this.label} (enter saves, esc cancels)`, width)));
		out.push(truncate(`${theme.fg("accent", "> ")}${this.#value}${theme.style("inverse", " ")}`, width));
		return out;
	}
}
