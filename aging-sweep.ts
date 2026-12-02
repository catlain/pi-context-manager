/** aging-sweep.ts — aging 主循环段⑥ + 清理段⑦（自 handle-context.ts 段提取，design D3，零行为变更） */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { PayloadContentBlock, PayloadMessage } from "./types-payload.js";
import {
	type AgingConfig,
	type AgingContext,
	estimateTokens,
	isAgingExempt,
	selectAgingThreshold,
	toolMeta,
} from "./distill-helpers.js";
import { fillTemplate, hintsConfig } from "./hints.js";

export interface AgingSweepThresholds extends AgingConfig {
	firstSeenCap: number;
	effectiveCap: number;
}

/**
 * aging 主循环段⑥ + 清理段⑦：遍历 toolResult 累计轮数、达阈值收集删除，
 * 并做永久删除集合与非活跃 tracker 清理。共享局部变量全部显式传参（R-1 缓解），
 * 返回 { activeTcIds, removedTcIds } 供编排器继续使用。
 * 段内行为零修改：豁免判定、三分支阈值选择、firstSeenCap 短路均原样保留。
 */
export function agingSweep(
	messages: PayloadMessage[],
	toolCallMap: Map<string, { name: string; arguments: Record<string, unknown> }>,
	agingTracker: Map<string, number>,
	agingDeletedIds: Set<string>,
	seenArgs: Set<string>,
	toRemove: number[],
	thresholds: AgingSweepThresholds,
	pi: ExtensionAPI,
): { activeTcIds: Set<string>; removedTcIds: Set<string> } {
	const {
		distillThreshold,
		agingThreshold,
		errorAgingThreshold,
		largeResultAging,
		firstSeenCap,
		effectiveCap,
	} = thresholds;
	const activeTcIds = new Set<string>();
	const removedTcIds = new Set<string>();

	// ── 统一遍历：distill（大结果阈值=2）+ aging（通用阈值=N）──
	for (let i = 0; i < messages.length; i++) {
		const msg = messages[i];
		if (msg.role !== "toolResult") continue;
		const tcId = msg.toolCallId || "";
		if (!tcId) continue;

		// 已被永久删除（之前轮次达到阈值）
		if (agingDeletedIds.has(tcId)) {
			toRemove.push(i);
			removedTcIds.add(tcId);
			continue;
		}

		const toolName = msg.toolName || "unknown";
		const textParts = (Array.isArray(msg.content) ? msg.content : []).filter(
			(p: PayloadContentBlock) => p.type === "text",
		);
		const origText = textParts
			.map((p: PayloadContentBlock) => p.text ?? "")
			.join("");
		const origTokens = estimateTokens(origText);
		const isError = !!(msg as any).isError;

		// 构造 aging 决策上下文
		const callInfo = toolCallMap.get(tcId);
		const filePath = callInfo?.arguments?.path as string | undefined;
		const agingCtx: AgingContext = {
			toolName,
			isError,
			tokens: origTokens,
			filePath,
		};

		// 完全豁免：skill 文件 / openspec changes design.md / 架构宪法文档（ADR/INVARIANTS/Design Note）——连计数都不累加
		if (isAgingExempt(agingCtx)) continue;

		// 选择有效阈值（优先级 A>B>C 见 selectAgingThreshold：大文件 > 错误 > 普通轮数，对所有工具一致）
		const effectiveThreshold = selectAgingThreshold(agingCtx, {
			distillThreshold,
			agingThreshold,
			errorAgingThreshold,
			largeResultAging,
		});
		if (effectiveThreshold <= 0) continue; // aging 关闭时跳过普通结果

		activeTcIds.add(tcId);
		const prevCount = agingTracker.get(tcId) || 0;
		const count = prevCount + 1;
		agingTracker.set(tcId, count);

		if (count >= effectiveThreshold) {
			// 达到阈值 → 静默删除（distill 和 aging 统一行为）
			toRemove.push(i);
			removedTcIds.add(tcId);
		} else if (origTokens >= distillThreshold && count === 1) {
			// 大结果首次出现
			if (firstSeenCap !== 0 && origTokens > effectiveCap) {
				// 超大结果（> cap）→ 首次也直接删除
				toRemove.push(i);
				removedTcIds.add(tcId);
				if (!seenArgs.has(tcId)) {
					seenArgs.add(tcId);
					const meta = toolMeta(msg, toolCallMap);
					const label = meta.meta || toolName;
					pi.events.emit("ephemeral:hint", {
						text: fillTemplate(hintsConfig.distillOverCapWarning, {
							label,
							tokens: String(origTokens),
							cap: String(effectiveCap),
						}),
						short: fillTemplate(hintsConfig.distillOverCapWarningShort, {
							label,
						}),
					});
				}
			} else if (!seenArgs.has(tcId)) {
				// 正常首次（≤ cap）→ 保留全文，提示 AI 用精确方法获取信息
				seenArgs.add(tcId);
				const meta = toolMeta(msg, toolCallMap);
				const label = meta.meta || toolName;
				pi.events.emit("ephemeral:hint", {
					text: fillTemplate(hintsConfig.distillWarning, {
						label,
						tokens: String(origTokens),
					}),
					short: fillTemplate(hintsConfig.distillWarningShort, { label }),
				});
			}
		}
	}

	// cleanup：移除达到阈值的 tcId，加入永久删除集合
	if (removedTcIds.size > 0) {
		for (const tcId of removedTcIds) {
			agingTracker.delete(tcId);
			agingDeletedIds.add(tcId);
		}
	}

	for (const tcId of agingTracker.keys()) {
		if (!activeTcIds.has(tcId)) agingTracker.delete(tcId);
	}

	return { activeTcIds, removedTcIds };
}
