/** collect-estimation.ts — 静态锚定（D1）与 Thinking 精确值（D2）：usage 反推与分配 */
import type { PayloadMessage } from "./types-payload.js";

/** 读取消息上的 provider usage（防御性：缺失/非对象形态返回 null） */
export function readUsage(m: PayloadMessage): Record<string, unknown> | null {
	const u: unknown = m.usage;
	if (u && typeof u === "object") return u as Record<string, unknown>;
	return null;
}

export interface AnchorInput {
	messages: PayloadMessage[];
	/** scanMessages 产出的逐消息估算数组（与 messages 等长、同序） */
	sizes: number[];
	sysRaw: number;
	toolDefTokens: number;
}

export interface AnchorResult {
	sysValue: number;
	toolValue: number;
	thinkingValue: number;
}

const toNum = (v: unknown): number => (typeof v === "number" ? v : 0);

/**
 * 静态锚定：首条带 usage 的 assistant 反推静态真值（prompt 侧总量 − 其前全部消息估算和），
 * 按 sysRaw/toolDefTokens 比例分配（舍入差额并给 Tools）；不可用 → 回退原始估算。
 * thinkingValue = Σ assistant.usage.reasoning（provider 计费精确值，null/缺失按 0）。
 */
export function anchorStatic({
	messages,
	sizes,
	sysRaw,
	toolDefTokens,
}: AnchorInput): AnchorResult {
	let firstPromptTokens: number | null = null; // 首条带 usage assistant 的 prompt 侧总量
	let firstTurnMsgEstimate = 0; // 锚定消息之前全部条目的估算和（不含锚定消息自身）
	let thinkingValue = 0; // Σ assistant.usage.reasoning
	for (let i = 0; i < messages.length; i++) {
		const m = messages[i];
		const mu = readUsage(m);
		if (m.role === "assistant" && mu) {
			if (firstPromptTokens == null)
				firstPromptTokens =
					toNum(mu.input) + toNum(mu.cacheRead) + toNum(mu.cacheWrite);
			const r = mu.reasoning;
			if (typeof r === "number" && Number.isFinite(r)) thinkingValue += r;
		}
		if (firstPromptTokens == null)
			firstTurnMsgEstimate += sizes[i] ?? 0; // 与 scanMessages 同源：逐消息估算
	}

	// 锚定可用 → 按估算比例分配静态真值（舍入差额并给 Tools）；不可用 → 回退原始估算
	let sysValue = sysRaw;
	let toolValue = toolDefTokens;
	if (firstPromptTokens != null) {
		const anchored = Math.max(0, firstPromptTokens - firstTurnMsgEstimate);
		const denom = sysRaw + toolDefTokens;
		sysValue = denom > 0 ? Math.round((anchored * sysRaw) / denom) : 0;
		toolValue = anchored - sysValue;
	}

	return { sysValue, toolValue, thinkingValue };
}
