/** collect.ts — 纯计算函数：从 messages + payload 构建面板数据（编排：扫描/估算/锚定分模块） */
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { estimateTokens } from "@pi-atelier/shared-utils";
import { anchorStatic } from "./collect-estimation.js";
import {
	extractSystemFromPayload,
	extractToolsFromPayload,
} from "./collect-payload.js";
import { scanMessages } from "./collect-scan.js";
import type {
	CategoryItem,
	CollectOpts,
	ContextData,
	DetailItem,
} from "./types.js";
import type { ToolDefinition } from "./types-payload.js";

export function collectData(
	pi: ExtensionAPI,
	ctx: Pick<ExtensionContext, "getContextUsage" | "getSystemPrompt">,
	opts: CollectOpts,
): ContextData | null {
	const usage = ctx.getContextUsage();
	if (!usage || usage.tokens == null || usage.contextWindow == null)
		return null;

	const { messages: msgs, payload, agingSnapshot, manuallyDeletedIds } = opts;
	const hasPayload = !!payload;

	const sysPrompt = extractSystemFromPayload(payload) || ctx.getSystemPrompt();
	const payloadTools = extractToolsFromPayload(payload);
	const fallbackTools = pi
		.getAllTools()
		.filter((t: ToolDefinition) =>
			pi.getActiveTools().includes(t.name ?? t.function?.name ?? ""),
		);
	const toolsSource = payloadTools.length > 0 ? payloadTools : fallbackTools;

	// System Prompt
	const sysLines = sysPrompt.split("\n");

	// System Tools
	const toolChildren: DetailItem[] = toolsSource
		.map((t: ToolDefinition) => {
			const defText = JSON.stringify(t, null, 2);
			const tName = t.name || t.function?.name || "unknown";
			return {
				label: tName,
				value: estimateTokens(defText),
				callTokens: 0,
				resultTokens: 0,
				color: "dim",
				enterable: true,
				records: [
					{
						summary: `Tool: ${tName}`,
						callTokens: estimateTokens(defText),
						resultTokens: 0,
						lines: defText.split("\n"),
					},
				],
			};
		})
		.sort((a, b) => b.value - a.value);

	// 从 messages 收集（扫描/记录/工具桶/逐消息估算）
	const {
		callRaw,
		resultRaw,
		userMsgs,
		asstMsgs,
		sumMsgs,
		customMsgs,
		buckets,
		sizes,
	} = scanMessages(msgs, agingSnapshot);

	const sysRaw = estimateTokens(sysPrompt);
	const total = usage.tokens,
		limit = usage.contextWindow;

	if (!hasPayload) {
		return {
			categories: [],
			totalActual: total,
			limit,
			percent: usage.percent ?? 0,
		};
	}

	const toolDefText = JSON.stringify(toolsSource);
	const toolDefTokens = estimateTokens(toolDefText);

	// 静态锚定（D1）+ Thinking 精确值（D2）：锚定减项取 scanMessages 的逐消息估算
	const { sysValue, toolValue, thinkingValue } = anchorStatic({
		messages: msgs,
		sizes,
		sysRaw,
		toolDefTokens,
	});

	// Messages 子项共用数组：类目 value = 子项求和，compactionSummary/custom
	// 估算由 Summaries/Custom 子项承载（D8 8.2/8.3，消除 W1 死通道）；
	// 无这两类消息的帧下和值与 msgRaw 相等，行为零漂移
	const messageChildren: DetailItem[] = [
		{
			label: "User",
			value: userMsgs.reduce((s, r) => s + r.callTokens, 0),
			callTokens: 0,
			resultTokens: 0,
			color: "accent",
			enterable: userMsgs.length > 0,
			records: [...userMsgs].reverse(),
		},
		{
			label: "Assistant",
			value: asstMsgs.reduce((s, r) => s + r.callTokens, 0),
			callTokens: 0,
			resultTokens: 0,
			color: "accent",
			enterable: asstMsgs.length > 0,
			records: [...asstMsgs].reverse(),
		},
		{
			label: "Summaries",
			value: sumMsgs.reduce((s, r) => s + r.callTokens, 0),
			callTokens: 0,
			resultTokens: 0,
			color: "dim",
			enterable: sumMsgs.length > 0,
			records: sumMsgs,
		},
		{
			label: "Custom",
			value: customMsgs.reduce((s, r) => s + r.callTokens, 0),
			callTokens: 0,
			resultTokens: 0,
			color: "dim",
			enterable: customMsgs.length > 0,
			records: customMsgs,
		},
	];

	const cats: CategoryItem[] = [
		{
			label: "System Prompt",
			value: sysValue,
			color: "muted",
			enterable: true,
			children: [
				{
					label: "Full content",
					value: sysRaw,
					callTokens: 0,
					resultTokens: 0,
					color: "muted",
					enterable: true,
					records: [
						{
							summary: `${sysLines.length} lines`,
							callTokens: sysRaw,
							resultTokens: 0,
							lines: sysLines,
						},
					],
				},
			],
		},
		{
			label: "System Tools",
			value: toolValue,
			color: "dim",
			enterable: toolChildren.length > 0,
			children: toolChildren,
		},
		{
			label: "Messages",
			value: messageChildren.reduce((s, ch) => s + ch.value, 0),
			color: "accent",
			enterable: true,
			children: messageChildren,
		},
		{
			label: "Thinking",
			value: thinkingValue,
			color: "dim",
			enterable: false,
			children: [],
		},
		{
			label: "Tools",
			value: callRaw + resultRaw,
			color: "success",
			enterable: true,
			children: [...buckets.entries()]
				.map(([n, v]) => {
					v.records.reverse();
					if (manuallyDeletedIds.size > 0) {
						for (const r of v.records) {
							if (r.toolCallId && manuallyDeletedIds.has(r.toolCallId))
								r.manuallyDeleted = true;
						}
					}
					return {
						label: n,
						value: v.callT + v.resultT,
						callTokens: v.callT,
						resultTokens: v.resultT,
						color: "success",
						enterable: v.records.length > 0,
						records: v.records,
					};
				})
				.sort((a, b) => b.value - a.value),
		},
	];
	// 守恒残差（D3）：total − 其余各类目之和，全部差额由误差类目吸收，可为负
	cats.push({
		label: "Estimation Error",
		value: Math.round(total - cats.reduce((s, c) => s + c.value, 0)),
		color: "dim",
		enterable: false,
		children: [],
	});

	return {
		categories: cats,
		totalActual: total,
		limit,
		percent: usage.percent ?? 0,
	};
}
