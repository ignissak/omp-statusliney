import { describe, expect, test } from "bun:test";
import { currentTheme } from "../src/host";
import { InputControl, type Key, SelectControl, SettingsControl } from "../src/ui/controls";

const key = (id: string): Key => (id.length === 1 ? { id, text: id } : { id });

const items = [
	{ value: "model", label: "Model" },
	{ value: "path", label: "Path" },
	{ value: "mode", label: "Mode" },
];

describe("SelectControl", () => {
	test("down stops at the last item", () => {
		const select = new SelectControl(items, 10, { search: false });
		for (let i = 0; i < 5; i++) select.handle(key("down"));
		expect(select.getSelectedItem()?.value).toBe("mode");
		select.handle(key("up"));
		expect(select.getSelectedItem()?.value).toBe("path");
	});

	test("typing filters the labels", () => {
		const select = new SelectControl(items, 10, { search: true });
		select.handle(key("m"));
		select.handle(key("o"));
		expect(select.visibleItems().map(item => item.value)).toEqual(["model", "mode"]);
		select.handle(key("backspace"));
		select.handle(key("backspace"));
		expect(select.visibleItems()).toHaveLength(3);
	});

	test("enter selects and escape cancels", () => {
		const select = new SelectControl(items, 10, { search: false });
		let selected: string | undefined;
		let cancelled = false;
		select.onSelect = item => {
			selected = item.value;
		};
		select.onCancel = () => {
			cancelled = true;
		};
		select.handle(key("down"));
		select.handle(key("enter"));
		select.handle(key("escape"));
		expect(selected).toBe("path");
		expect(cancelled).toBe(true);
	});

	test("rows never exceed the width", () => {
		const select = new SelectControl(items, 10, { search: true });
		for (const row of select.render(4, currentTheme())) expect(Bun.stripANSI(row).length).toBeLessThanOrEqual(4);
	});
});

describe("SettingsControl", () => {
	test("enter cycles a value list", () => {
		const changes: [string, string][] = [];
		const settings = new SettingsControl(
			[{ id: "bold", label: "Bold", currentValue: "a", values: ["a", "b"] }],
			10,
			(id, value) => changes.push([id, value]),
			() => {},
		);
		settings.handle(key("enter"));
		settings.handle(key("enter"));
		expect(changes).toEqual([
			["bold", "b"],
			["bold", "a"],
		]);
	});

	test("a submenu takes the keys until it is done", () => {
		const changes: [string, string][] = [];
		const settings = new SettingsControl(
			[{ id: "label", label: "Label", currentValue: "", submenu: (current, done) => new InputControl(current, done) }],
			10,
			(id, value) => changes.push([id, value]),
			() => {},
		);
		settings.handle(key("enter"));
		settings.handle(key("x"));
		settings.handle(key("enter"));
		expect(changes).toEqual([["label", "x"]]);
	});
});

describe("InputControl", () => {
	test("edits and submits text", () => {
		let submitted: string | undefined;
		const input = new InputControl("", value => {
			submitted = value;
		});
		for (const id of ["h", "i", "backspace", "enter"]) input.handle(key(id));
		expect(submitted).toBe("h");
	});

	test("escape gives up without a value", () => {
		let result: string | undefined = "unset";
		const input = new InputControl("keep", value => {
			result = value;
		});
		input.handle(key("escape"));
		expect(result).toBeUndefined();
	});
});

describe("typing", () => {
	test("capitals and symbols reach text fields", () => {
		let submitted: string | undefined;
		const input = new InputControl("", value => {
			submitted = value;
		});
		for (const k of [{ id: "shift+h", text: "H" }, { id: "+", text: "+" }, { id: "shift+space", text: " " }]) input.handle(k);
		input.handle({ id: "enter" });
		expect(submitted).toBe("H+ ");
	});

	test("control chords type nothing", () => {
		let submitted: string | undefined;
		const input = new InputControl("", value => {
			submitted = value;
		});
		input.handle({ id: "ctrl+a" });
		input.handle({ id: "enter" });
		expect(submitted).toBe("");
	});
});
