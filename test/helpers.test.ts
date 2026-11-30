import { describe, expect, test } from "bun:test";
import { contextLevel, effectiveStatusSettings, shapeAttachment, thinkingWord } from "../src/helpers";
import { STATUS_LINE_PRESETS, type StatusFacts } from "../src/host";

describe("effectiveStatusSettings", () => {
	test("a named preset uses its own segment lists", () => {
		expect(effectiveStatusSettings({ preset: "minimal" }).leftSegments).toEqual(
			STATUS_LINE_PRESETS.minimal.leftSegments,
		);
	});

	test("custom keeps the user's lists", () => {
		expect(effectiveStatusSettings({ preset: "custom", leftSegments: ["git"] }).leftSegments).toEqual(["git"]);
	});

	test("user segment options override the preset's", () => {
		const effective = effectiveStatusSettings({ preset: "default", segmentOptions: { path: { maxLength: 9 } } });
		expect(effective.segmentOptions.path?.maxLength).toBe(9);
	});
});

describe("contextLevel", () => {
	test("90% of a 200k window is an error", () => {
		expect(contextLevel(95, 200_000)).toBe("error");
	});

	test("5% of a 2M window stays normal", () => {
		expect(contextLevel(5, 2_000_000)).toBe("normal");
	});

	test("150k tokens warn before 50% on huge windows", () => {
		expect(contextLevel(10, 2_000_000)).toBe("warning");
	});
});

describe("thinkingWord", () => {
	const base = { model: { id: "m", thinking: true } } as StatusFacts;

	test("a model without thinking has no word", () => {
		expect(thinkingWord({ model: { id: "m", thinking: false } } as StatusFacts)).toBeUndefined();
	});

	test("auto thinking reads auto until it resolves", () => {
		expect(thinkingWord({ ...base, autoThinking: true })).toBe("auto");
		expect(thinkingWord({ ...base, autoThinking: true, autoResolvedLevel: "high" })).toBe("high");
	});

	test("an unset level reads off", () => {
		expect(thinkingWord(base)).toBe("off");
	});
});

describe("shapeAttachment", () => {
	test("built-in shapes map to their status attachment", () => {
		expect(shapeAttachment("band")).toBe("top-band");
		expect(shapeAttachment("box")).toBe("top-border");
		expect(shapeAttachment("rule")).toBe("top-rule-chip");
		expect(shapeAttachment("pi")).toBeUndefined();
	});
});
