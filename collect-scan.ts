/** collect-scan.ts — 消息扫描：逐条估算、记录与工具桶构建（collectData 的扫描循环提取） */
import { estimateTokens } from "@pi-atelier/shared-utils";
import type { RecordItem } from "./types.js";
import type { PayloadMessage } from "./types-payload.js";

/** 单个工具的调用/结果聚合桶 */
export interface Bucket {
	callT: number;
	resultT: number;
	records: RecordItem[];
}

export interface ScanResult {
	/** user/assistant 文本原始估算和（不含 toolCall 块；compactionSummary/custom 由 Summaries/Custom 子项承载，Messages 类目 value = 子项求和） */
	msgRaw: number;
	/** 工具调用参数块原始估算和 */
	callRaw: number;
	/** 工具结果文本原始估算和 */
	resultRaw: number;
	userMsgs: RecordItem[];
	asstMsgs: RecordItem[];
	sumMsgs: RecordItem[];
	/** 注入消息（role=custom）记录数组（D8 8.2） */
	customMsgs: RecordItem[];
	/** 工具名 → 聚合桶 */
	buckets: Map<string, Bucket>;
	/** sizes[i] = 第 i 条消息全部内容块的估算和（user text；assistant text + toolCall 块；toolResult text；compactionSummary summary 字段；custom content；其余 role 计 0），与各类目累加同公式同源 */
	sizes: number[];
}

/** 扫描 messages：构建记录数组、工具桶与逐消息估算数组 sizes */
export function scanMessages(
	msgs: PayloadMessage[],
	agingSnapshot: Map<string, number>,
): ScanResult {
	let msgRaw = 0,
		callRaw = 0,
		resultRaw = 0;
	const userMsgs: RecordItem[] = [],
		asstMsgs: RecordItem[] = [],
		sumMsgs: RecordItem[] = [],
		customMsgs: RecordItem[] = [];
	const sizes: number[] = [];

	const buckets = new Map<string, Bucket>();
	const getBucket = (n: string) => {
		if (!buckets.has(n)) buckets.set(n, { callT: 0, resultT: 0, records: [] });
		return buckets.get(n)!;
	};

	const tcIdToRecords = new Map<string, RecordItem[]>();

	for (const m of msgs) {
		if (m.role === "user") {
			let text = "",
				sz = 0;
			if (typeof m.content === "string") {
				text = m.content;
				sz = estimateTokens(text);
			} else if (Array.isArray(m.content)) {
				const parts: string[] = [];
				for (const p of m.content)
					if (p.type === "text") {
						parts.push(p.text ?? "");
						sz += estimateTokens(p.text ?? "");
					}
				text = parts.join("\n");
			}
			msgRaw += sz;
			sizes.push(sz);
			userMsgs.push({
				summary: text.split("\n")[0].slice(0, 60) || "(empty)",
				callTokens: sz,
				resultTokens: 0,
				lines: text.split("\n"),
			});
		} else if (m.role === "assistant") {
			let txtSz = 0;
			let callSz = 0; // 本消息全部 toolCall 块估算和（并入 sizes[i]，与 callRaw 同源）
			const textParts: string[] = [];
			if (typeof m.content === "string") {
				txtSz = estimateTokens(m.content);
				textParts.push(m.content);
			} else if (Array.isArray(m.content))
				for (const p of m.content) {
					if (p.type === "text") {
						txtSz += estimateTokens(p.text ?? "");
						textParts.push(p.text ?? "");
					}
					if (p.type === "toolCall") {
						const cs = estimateTokens(JSON.stringify(p));
						callRaw += cs;
						callSz += cs;
						const name = p.name || "unknown";
						const tcId = (p as any).id || "";
						const b = getBucket(name);
						b.callT += cs;
						const args = (p as any).arguments || {};
						const summary = Object.entries(args)
							.map(([_k, v]) => (typeof v === "string" ? v : JSON.stringify(v)))
							.join(" ")
							.slice(0, 60);
						const rec: RecordItem = {
							summary,
							callTokens: cs,
							resultTokens: 0,
							lines: [
								...Object.entries(args).map(
									([k, v]) =>
										`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`,
								),
								"────────",
							],
							toolCallId: tcId || undefined,
						};
						b.records.push(rec);
						if (tcId) {
							if (!tcIdToRecords.has(tcId)) tcIdToRecords.set(tcId, []);
							tcIdToRecords.get(tcId)!.push(rec);
						}
					}
				}
			msgRaw += txtSz;
			sizes.push(txtSz + callSz);
			asstMsgs.push({
				summary:
					textParts.join("").split("\n")[0].slice(0, 60) || "(tool calls)",
				callTokens: txtSz,
				resultTokens: 0,
				lines: textParts.join("\n").split("\n"),
			});
		} else if (m.role === "toolResult") {
			const toolName = (m as any).toolName || "unknown";
			const tcId = (m as any).toolCallId || "";
			let rs = 0;
			const textParts: string[] = [];
			if (Array.isArray(m.content))
				for (const p of m.content)
					if (p.type === "text") {
						rs += estimateTokens(p.text ?? "");
						textParts.push(p.text ?? "");
					}
			resultRaw += rs;
			sizes.push(rs);
			const rText = textParts.join("");
			const rLines = rText.split("\n");
			const isDistilled = rText.startsWith("[distilled");
			const b = getBucket(toolName);
			b.resultT += rs;
			const agingCount = tcId ? agingSnapshot.get(tcId) : undefined;
			// 通过 tcId 关联到已有的 toolCall record
			const linkedRecs = tcId ? tcIdToRecords.get(tcId) : undefined;
			const matched =
				linkedRecs?.find((r) => r.resultTokens === 0) ||
				b.records.find((r) => r.resultTokens === 0);
			if (matched) {
				matched.resultTokens = rs;
				matched.lines.push("────────", ...rLines);
				matched.distilled = isDistilled;
				if (tcId && !matched.toolCallId) matched.toolCallId = tcId;
				if (agingCount !== undefined) matched.agingCount = agingCount;
			} else {
				const rec: RecordItem = {
					summary: rLines[0]?.slice(0, 60) || "(result)",
					callTokens: 0,
					resultTokens: rs,
					lines: rLines,
					distilled: isDistilled,
					toolCallId: tcId || undefined,
					agingCount,
				};
				b.records.push(rec);
				if (tcId) {
					if (!tcIdToRecords.has(tcId)) tcIdToRecords.set(tcId, []);
					tcIdToRecords.get(tcId)!.push(rec);
				}
			}
		} else if (m.role === "compactionSummary") {
			// 压缩摘要（D8 8.2）：pi 形态为 { role, summary, tokensBefore, timestamp }，
			// 文本取 summary 字段（无 content）；估算计入 sumMsgs 记录与 sizes[i]，
			// 不进 msgRaw（Messages 类目 value 由 Summaries 子项承载）。
			const text = typeof m.summary === "string" ? m.summary : "";
			const sz = estimateTokens(text);
			sizes.push(sz);
			sumMsgs.push({
				summary: text.split("\n")[0].slice(0, 60) || "(empty)",
				callTokens: sz,
				resultTokens: 0,
				lines: text.split("\n"),
			});
		} else if (m.role === "custom") {
			// 注入消息（D8 8.2）：content 为 string 或 text 块数组（可为空串）；
			// 估算计入 customMsgs 记录与 sizes[i]；记录摘要显示 customType。
			let text = "",
				sz = 0;
			if (typeof m.content === "string") {
				text = m.content;
				sz = estimateTokens(text);
			} else if (Array.isArray(m.content)) {
				const parts: string[] = [];
				for (const p of m.content)
					if (p.type === "text") {
						parts.push(p.text ?? "");
						sz += estimateTokens(p.text ?? "");
					}
				text = parts.join("\n");
			}
			sizes.push(sz);
			customMsgs.push({
				summary: typeof m.customType === "string" ? m.customType : "unknown",
				callTokens: sz,
				resultTokens: 0,
				lines: text.split("\n"),
			});
		} else {
			// 其余 role（system/developer 等）归静态侧，计 0
			sizes.push(0);
		}
	}

	return {
		msgRaw,
		callRaw,
		resultRaw,
		userMsgs,
		asstMsgs,
		sumMsgs,
		customMsgs,
		buckets,
		sizes,
	};
}
