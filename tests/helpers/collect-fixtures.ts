/**
 * §3 collect 扩展测试共用 pi/ctx stub — thinking / caliber 两件共享，
 * 消除跨文件全等段（shepherd 重复代码拦截）；vi.mock 工厂仍留在各
 * 测试文件内（hoisting 语义要求）。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { vi } from "vitest";

export function makePi(opts?: {
	tools: { name: string }[];
	active: string[];
}): ExtensionAPI {
	return {
		getAllTools: vi.fn(() => opts?.tools ?? []),
		getActiveTools: vi.fn(() => opts?.active ?? []),
	} as unknown as ExtensionAPI;
}

export function makeCtx() {
	return {
		getContextUsage: vi.fn(() => ({
			tokens: 2000,
			contextWindow: 8000,
			percent: 25,
		})),
		getSystemPrompt: vi.fn(() => ""),
	};
}
