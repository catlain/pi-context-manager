/**
 * manifest 指令字段的只读访问（每轮 context 事件增量刷新用）。
 *
 * 为什么需要（smart-compact-live-retention 归档门 smell 复审 C1）：
 * `loadManifest` 只在 sid 变化时触发一次，而 smart-compact 在**同一进程**的压缩时把 `retentionReset`
 * 写进 manifest——若只靠 loadManifest，该写入永远不会被消费，且下一轮 saveManifest 会用内存空集
 * 把它覆盖掉（只有冷启动路径成立）。消费端每轮调 readRetentionReset 把盘上条目并入内存集合，
 * 消费仍统一由 consumeRetentionReset（retention-reset.ts）在 aging 循环前完成。
 *
 * fail-open：文件缺失 / 解析失败 / 字段非数组 → `[]`；非字符串条目过滤掉；不写盘、不改内存。
 * 新增指令字段（ADR-0081 模式）在此登记读取器，不要在 handle-context.ts 内联读盘。
 */
import { existsSync, readFileSync } from "node:fs";
import { getManifestPath } from "./manifest-store.js";

/** 只读 manifest.retentionReset（string[]，过滤非字符串；任何读取异常 → []） */
export function readRetentionReset(sessionId: string): string[] {
	try {
		const p = getManifestPath(sessionId);
		if (!existsSync(p)) return [];
		const data = JSON.parse(readFileSync(p, "utf-8")) as { retentionReset?: unknown };
		if (!Array.isArray(data.retentionReset)) return [];
		return data.retentionReset.filter((id): id is string => typeof id === "string");
	} catch {
		return [];
	}
}
