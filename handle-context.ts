/** handle-context.ts — context 事件处理逻辑（纯操作，从 index.ts 闭包获取状态引用） */
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { PayloadMessage } from "./types-payload.js";
import { buildToolCallMap, removeOrphanedToolCalls } from "./distill-helpers.js";
import { resolveSessionId, writeCachedMessages } from "./cache.js";
import { getContextConfig, resolveReasoningTrimKeepLast } from "./context-config.js";
import { trimHistoryReasoning } from "./reasoning-trim.js";
import { loadManifest, saveManifest } from "./manifest-store.js";
import { readRetentionReset } from "./manifest-fields.js";
import { consumeRetentionReset } from "./retention-reset.js";
import { truncateToolCallArgs } from "./toolcall-args-truncator.js";
import { agingSweep } from "./aging-sweep.js";

/** handleContextEvent 闭包捕获的可变状态（由 index.ts 注入，跨轮存活） */
export interface ContextState {
	agingTracker: Map<string, number>;
	agingSnapshot: Map<string, number>;
	manuallyDeletedIds: Set<string>;
	agingDeletedIds: Set<string>;
	retentionResetIds: Set<string>;
	seenArgs: Set<string>;
	truncatedToolCallIds: Set<string>;
	lastMessages: PayloadMessage[];
	sessionId: string;
}

function ensureSessionManifest(
	ctx: { sessionManager: { getSessionId?: () => string | undefined } },
	state: ContextState,
	agingTracker: Map<string, number>,
	manuallyDeletedIds: Set<string>,
	agingDeletedIds: Set<string>,
) {
	// 设置 sessionId 并加载对应的 manifest
	// resume 冷启动后扩展重新加载，state.sessionId=""。
	// 第一次 context 事件时 getSessionId() 可能返回 undefined（扩展加载早期），
	// 此时用 PI_SESSION_ID 环境变量作为 fallback，确保 manifest 正确恢复。
	// 否则 agingDeletedIds 为空 → 被删除的大结果全部恢复进上下文 → 爆炸。
	const sid = resolveSessionId(ctx);
	if (sid && sid !== state.sessionId) {
		state.sessionId = sid;
		loadManifest(sid, {
			manuallyDeleted: manuallyDeletedIds,
			agingDeleted: agingDeletedIds,
			agingTracker,
			retentionReset: state.retentionResetIds,
		});
	}
}

function refreshRetentionReset(state: ContextState) {
	// 同进程刷新：loadManifest 只在 sid 变化时触发，smart-compact 压缩时写入的 retentionReset 靠每轮从盘上
	// 增量并入（fail-open，详见 manifest-fields.ts），消费仍由下方 consumeRetentionReset 统一完成
	for (const id of readRetentionReset(state.sessionId)) state.retentionResetIds.add(id);
}

function warmupSeenArgs(messages: PayloadMessage[], seenArgs: Set<string>) {
	// ── warmup ──
	if (seenArgs.size === 0) {
		let toolResultCount = 0;
		for (const msg of messages) {
			if (msg.role === "toolResult") toolResultCount++;
		}
		if (toolResultCount > 10) {
			for (const msg of messages) {
				if (msg.role === "toolResult" && msg.toolCallId) {
					seenArgs.add(msg.toolCallId);
				}
			}
		}
	}
}

function takeAgingSnapshot(
	agingSnapshot: Map<string, number>,
	agingTracker: Map<string, number>,
) {
	// 更新 aging 快照
	agingSnapshot.clear();
	for (const [k, v] of agingTracker) agingSnapshot.set(k, v);
}

function applyManualDeletions(
	messages: PayloadMessage[],
	manuallyDeletedIds: Set<string>,
	toRemove: number[],
) {
	// ── 第三遍：手动删除 ──
	const manualRemoveIds = new Set<string>();
	if (manuallyDeletedIds.size > 0) {
		for (let i = 0; i < messages.length; i++) {
			const msg = messages[i];
			if (msg.role !== "toolResult") continue;
			const tcId = msg.toolCallId || "";
			if (tcId && manuallyDeletedIds.has(tcId)) {
				toRemove.push(i);
				manualRemoveIds.add(tcId);
			}
		}
		for (const id of manuallyDeletedIds) {
			if (!manualRemoveIds.has(id)) manuallyDeletedIds.delete(id);
		}
	}
}

function removeCollected(messages: PayloadMessage[], toRemove: number[]) {
	// 反向删除 + 清理孤立 toolCall block
	if (toRemove.length > 0) {
		// 必须降序排列，确保 splice 不影响后续 index
		toRemove.sort((a, b) => b - a);
		for (const idx of toRemove) {
			messages.splice(idx, 1);
		}
		removeOrphanedToolCalls(messages);
	}
}

function finalizeRound(
	messages: PayloadMessage[],
	truncatedToolCallIds: Set<string>,
	state: ContextState,
) {
	// ── 截断 toolCall.arguments ──
	const { processorThreshold } = getContextConfig();
	if (processorThreshold > 0) {
		truncateToolCallArgs(
			messages,
			processorThreshold,
			truncatedToolCallIds,
			state.sessionId,
		);
	}

	// 保存最终 messages
	state.lastMessages = messages;
	writeCachedMessages(state.sessionId, messages);
}

export function handleContextEvent(
	event: { messages: PayloadMessage[] },
	ctx: ExtensionContext,
	state: ContextState,
	pi: ExtensionAPI,
) {
	const {
		agingTracker,
		agingSnapshot,
		manuallyDeletedIds,
		agingDeletedIds,
		seenArgs,
		truncatedToolCallIds,
	} = state;

	ensureSessionManifest(ctx, state, agingTracker, manuallyDeletedIds, agingDeletedIds);
	refreshRetentionReset(state);

	// 段③：config 读取（就地保留）
	const messages = event.messages as any[];
	const toolCallMap = buildToolCallMap(messages);
	const { distillThreshold, agingThreshold, errorAgingThreshold, largeResultAging, firstSeenCap } = getContextConfig();
	// 有效 cap：不低于 distillThreshold，避免架空 distill 机制
	const effectiveCap = Math.max(firstSeenCap, distillThreshold);

	warmupSeenArgs(messages, seenArgs);

	const toRemove: number[] = [];

	// ── retentionReset 消费（D3/D4）：aging 计数前清零，消费即清；未消费条目留存跨轮 ──
	// 段⑤（就地保留，段位契约锚点）：消费在 aging 循环前
	state.retentionResetIds = new Set(consumeRetentionReset(state.retentionResetIds, agingTracker));

	// 段⑥⑦ → agingSweep（aging-sweep.ts，D3 段提取）
	agingSweep(
		messages,
		toolCallMap,
		agingTracker,
		agingDeletedIds,
		seenArgs,
		toRemove,
		{ distillThreshold, agingThreshold, errorAgingThreshold, largeResultAging, firstSeenCap, effectiveCap },
		pi,
	);

	// 段⑧（就地保留，段位契约锚点）：重建式覆盖写
	// 每轮保存 manifest（含 agingCounts），确保 reload 后恢复计数
	saveManifest(state.sessionId, {
		manuallyDeleted: manuallyDeletedIds,
		agingDeleted: agingDeletedIds,
		agingCounts: agingTracker,
		retentionReset: state.retentionResetIds,
	});

	takeAgingSnapshot(agingSnapshot, agingTracker);
	applyManualDeletions(messages, manuallyDeletedIds, toRemove);
	removeCollected(messages, toRemove);

	// 段⑨（段位契约锚点）：reasoning-replay 裁剪（design D2/D5）——removeCollected 之后、finalizeRound 之前
	// 未命中 opt-in（ctx.model undefined / 未配置 / 条目无效）→ keepLast undefined，消息原样；
	// 命中 → 只清 thinking 块文本，不碰 toolCall / toolResult / usage
	const keepLast = resolveReasoningTrimKeepLast(getContextConfig(), ctx.model?.provider, ctx.model?.id);
	if (keepLast !== undefined) {
		trimHistoryReasoning(messages, keepLast);
	}

	finalizeRound(messages, truncatedToolCallIds, state);
}
