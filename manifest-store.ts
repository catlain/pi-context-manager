/** manifest-store.ts — manifest 持久化库（按会话隔离）。持有运行时状态 distilledMap（manifest 内存投影，随 loadManifest/saveManifest/initLegacyManifest 读写）；遗留迁移（initLegacyManifest）与持久化强耦合同域存放。字段只读在 manifest-fields.ts（两层区分：持久化库 / 字段读）。 */

import {
	existsSync,
	mkdirSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { getContextManifestPath } from "@pi-atelier/shared-utils/context-manifest";
import { ANON_DIR_NAME, DISTILL_DIR, safeReadFileSync } from "./cache.js";

export interface DistillEntry {
	toolName: string;
	meta: string;
	tokens: number;
	distilledAt: number;
}

export const distilledMap = new Map<string, DistillEntry>();

// ── Manifest 持久化（按会话隔离） ──
export function getManifestPath(sessionId: string) {
	const p = getContextManifestPath(sessionId);
	mkdirSync(dirname(p), { recursive: true });
	return p;
}

interface ManifestData {
	distilled: [string, DistillEntry][];
	manuallyDeleted: string[];
	agingDeleted: string[];
	agingCounts: [string, number][];
	retentionReset: string[];
}

export function saveManifest(
	sessionId: string,
	opts: {
		manuallyDeleted: Iterable<string>;
		agingDeleted: Iterable<string>;
		agingCounts?: Iterable<[string, number]>;
		retentionReset?: Iterable<string>;
	},
) {
	try {
		const data: ManifestData = {
			distilled: [...distilledMap],
			manuallyDeleted: [...opts.manuallyDeleted],
			agingDeleted: [...opts.agingDeleted],
			agingCounts: opts.agingCounts ? [...opts.agingCounts] : [],
			retentionReset: opts.retentionReset ? [...opts.retentionReset] : [],
		};
		writeFileSync(getManifestPath(sessionId), JSON.stringify(data));
	} catch (err) {
		console.warn("[context] saveManifest failed:", err);
	}
}

export function loadManifest(
	sessionId: string,
	opts: {
		manuallyDeleted: Set<string>;
		agingDeleted: Set<string>;
		agingTracker?: Map<string, number>;
		retentionReset?: Set<string>;
	},
) {
	try {
		const p = getManifestPath(sessionId);
		if (!existsSync(p)) return;
		const data: ManifestData = JSON.parse(safeReadFileSync(p));
		if (data.distilled) distilledMap.clear();
		for (const [k, v] of data.distilled || []) distilledMap.set(k, v);
		opts.manuallyDeleted.clear();
		for (const id of data.manuallyDeleted || []) opts.manuallyDeleted.add(id);
		opts.agingDeleted.clear();
		for (const id of data.agingDeleted || []) opts.agingDeleted.add(id);
		if (opts.agingTracker) {
			opts.agingTracker.clear();
			for (const [k, v] of data.agingCounts || []) opts.agingTracker.set(k, v);
		}
		if (opts.retentionReset) {
			opts.retentionReset.clear();
			// 容错（fail-open）：字段缺失/类型不符/含非字符串条目一律按空集处理
			if (Array.isArray(data.retentionReset)) {
				for (const id of data.retentionReset) {
					if (typeof id === "string") opts.retentionReset.add(id);
				}
			}
		}
	} catch {
		/* ignore */
	}
}

/**
 * 启动期遗留数据迁移与恢复（幂等，失败静默）—— 由 index.ts 扩展初始化时显式调用（与 migrateLegacyProcessorFiles 同等待遇）：
 * - 根目录孤儿 manifest.json → anon/manifest.json
 * - recordings/unknown/（v0.3.2 前空会话哨兵目录，<8 字符清理盲区）→ recordings/anon/
 * - anon manifest 的 distilled 灌入 distilledMap
 */
export function initLegacyManifest(baseDir: string = DISTILL_DIR) {
	try {
		const anonDir = join(baseDir, ANON_DIR_NAME);
		const legacyGlobalManifest = join(baseDir, "manifest.json");
		const anonManifest = join(anonDir, "manifest.json");
		if (existsSync(legacyGlobalManifest) && !existsSync(anonManifest)) {
			mkdirSync(anonDir, { recursive: true });
			renameSync(legacyGlobalManifest, anonManifest);
		}
		if (existsSync(anonManifest)) {
			const data: ManifestData = JSON.parse(safeReadFileSync(anonManifest));
			for (const [k, v] of data.distilled || []) distilledMap.set(k, v);
		}
		const recordingsRoot = join(baseDir, "recordings");
		const legacyUnknown = join(recordingsRoot, "unknown");
		const anonRecordings = join(recordingsRoot, ANON_DIR_NAME);
		if (existsSync(legacyUnknown) && !existsSync(anonRecordings)) {
			renameSync(legacyUnknown, anonRecordings);
		}
	} catch {
		/* ignore */
	}
}
