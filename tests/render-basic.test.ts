/**
 * render.ts 基础测试 — getViewport, renderOverview
 */
import { Text } from "@earendil-works/pi-tui";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockContainerClear = vi.fn();
const mockContainerAddChild = vi.fn(() => ({}));

vi.mock("@earendil-works/pi-tui", () => ({
	Container: vi.fn(() => ({
		clear: mockContainerClear,
		addChild: mockContainerAddChild,
	})),
	Spacer: vi.fn(() => ({})),
	Text: vi.fn(() => ({})),
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
	DynamicBorder: vi.fn(() => ({})),
}));

import { getViewport, renderOverview } from "../render.js";
import type { ContextData } from "../types.js";

function createTheme() {
	return {
		bold: vi.fn((s: string) => `B(${s})`),
		fg: vi.fn((_color: string, s: string) => `FG(${_color},${s})`),
	};
}

function createContainer() {
	return { clear: vi.fn(), addChild: vi.fn(() => ({})) };
}

const sampleData: ContextData = {
	categories: [
		{
			label: "System Prompt",
			value: 500,
			color: "muted",
			enterable: true,
			children: [],
		},
		{
			label: "Messages",
			value: 200,
			color: "accent",
			enterable: true,
			children: [],
		},
	],
	totalActual: 700,
	limit: 8192,
	percent: 8.5,
};

// ── getViewport ─────────────────────────────────

describe("getViewport", () => {
	it("使用 tui.terminal.rows 计算 80%", () => {
		expect(getViewport({ terminal: { rows: 50 } })).toBe(40);
	});

	it("最小返回 10", () => {
		expect(getViewport({ terminal: { rows: 5 } })).toBe(10);
	});

	it("无 terminal 时回退到 LINES", () => {
		process.env.LINES = "30";
		expect(getViewport({})).toBe(24);
		delete process.env.LINES;
	});

	it("无 terminal 也无 LINES 时回退到默认 40", () => {
		const vp = getViewport({});
		expect(vp).toBe(32);
	});
});

// ── renderOverview ──────────────────────────────

describe("renderOverview", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("清空容器并添加组件", () => {
		const c = createContainer();
		const t = createTheme();
		renderOverview(c as any, sampleData, t as any, 0);
		expect(c.clear).toHaveBeenCalled();
		expect(c.addChild).toHaveBeenCalled();
	});

	it("空 categories 显示占位消息", () => {
		const c = createContainer();
		const t = createTheme();
		const empty: ContextData = {
			categories: [],
			totalActual: 0,
			limit: 8192,
			percent: 0,
		};
		renderOverview(c as any, empty, t as any, 0);
		expect(c.addChild).toHaveBeenCalled();
	});

	it("选中第 1 项", () => {
		const c = createContainer();
		const t = createTheme();
		renderOverview(c as any, sampleData, t as any, 1);
		expect(c.clear).toHaveBeenCalled();
	});
});

// ── §3 扩展断言：负值类目渲染安全（design.md D5/D6） ─────────

describe("renderOverview — 负值类目渲染（§3 扩展）", () => {
	beforeEach(() => vi.clearAllMocks());

	const negData: ContextData = {
		categories: [
			{
				label: "Estimation Error",
				value: -550,
				color: "dim",
				enterable: false,
				children: [],
			},
		],
		totalActual: 700,
		limit: 8192,
		percent: 8.5,
	};

	function overviewLines(d: ContextData): string[] {
		const c = createContainer();
		const t = createTheme();
		renderOverview(c as any, d, t as any, 0);
		return vi.mocked(Text).mock.calls.map((call) => String(call[0]));
	}

	it("数值列保留负号（不取绝对值、不缩写）", () => {
		const l = overviewLines(negData).find((s) => s.includes("Estimation Error"));
		expect(l).toBeDefined();
		expect(l).toContain("-550");
	});

	it("百分比 clamp 至 ≥0%（负值类目显示 0.0%）", () => {
		expect(
			overviewLines(negData).find((s) => s.includes("Estimation Error")),
		).toContain("(0.0%)");
	});

	it("负值面板无 NaN / undefined / Infinity", () => {
		for (const l of overviewLines(negData)) {
			expect(l).not.toContain("NaN");
			expect(l).not.toContain("undefined");
			expect(l).not.toContain("Infinity");
		}
	});

	it("正常类目回归：正值行数值与百分比渲染不变", () => {
		const l = overviewLines(sampleData).find((s) => s.includes("System Prompt"));
		expect(l).toContain("500");
		expect(l).toContain("(6.1%)");
	});

	it("大负值走 toString 分支（无 k/M 缩写）", () => {
		const data: ContextData = {
			...negData,
			categories: [{ ...negData.categories[0], value: -12345 }],
		};
		expect(
			overviewLines(data).find((s) => s.includes("Estimation Error")),
		).toContain("-12345");
	});
});
