/** cache.ts — 缓存域：DISTILL_DIR 派生（唯一出处）、缓存文件名常量、sid 解析与缓存路径、缓存读写。 */

import {
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { PayloadMessage } from "./types-payload.js";
import { AGENT_DIR } from "@pi-atelier/shared-utils/paths";

/** 持久化根目录：重启不丢失，用于 manifest、录制、缓存（从 shared-utils AGENT_DIR 派生，PI_AGENT_DIR 环境变量可覆盖） */
export const DISTILL_DIR = join(AGENT_DIR, "distill");

// ── 缓存文件名常量（clean.ts 扫尾与各读写共用；旧全局导出 PAYLOAD_CACHE/MSG_CACHE 已删，生产零引用） ──
export const LAST_PAYLOAD_NAME = "last-payload.json";
export const LAST_MESSAGES_NAME = "last-messages.json";
export const ANON_DIR_NAME = "anon";

/** sessionId 统一解析（单源，修 C1）：explicit（调用方显式指定，如用户传参分析目标）→ ctx.sessionManager → PI_SESSION_ID → ""（空值由落点统一折 anon） */
export function resolveSessionId(
	ctx?: { sessionManager?: { getSessionId?: () => string | undefined } },
	explicit?: string,
): string {
	return (
		explicit ||
		ctx?.sessionManager?.getSessionId?.() ||
		process.env.PI_SESSION_ID ||
		""
	);
}

/** 缓存文件按会话定位：非空 sid → distill/<sid>/<name>；空 sid → distill/anon/<name>（沿 ADR-010，不落根目录） */
export function getCachePath(sessionId: string, name: string) {
	return join(DISTILL_DIR, sessionId || ANON_DIR_NAME, name);
}

/** 写缓存文件（内含目录创建）—— mkdir 收敛单点，调用侧不再关心建目录 */
export function writeCacheFile(
	sessionId: string,
	name: string,
	data: unknown,
) {
	const p = getCachePath(sessionId, name);
	mkdirSync(dirname(p), { recursive: true });
	writeFileSync(p, JSON.stringify(data));
}

// ── 文件缓存读写 ──
/** 安全读文件：失败/不存在返回空串（调用方 JSON.parse 自行容错）；manifest 持久化同用 */
export function safeReadFileSync(p: string) {
	try {
		return readFileSync(p, "utf-8");
	} catch {
		return "";
	}
}

/** 读取最后一次 context messages（文件缓存，按会话隔离） */
export function readCachedMessages(sessionId: string): PayloadMessage[] {
	try {
		const p = getCachePath(sessionId, LAST_MESSAGES_NAME);
		if (existsSync(p)) {
			const data = JSON.parse(safeReadFileSync(p));
			if (Array.isArray(data)) return data;
		}
	} catch {
		/* ignore */
	}
	return [];
}

/** 写入 context messages 到文件缓存（按会话隔离；mkdir 收敛于 writeCacheFile） */
export function writeCachedMessages(
	sessionId: string,
	msgs: PayloadMessage[],
) {
	try {
		writeCacheFile(sessionId, LAST_MESSAGES_NAME, msgs);
	} catch (err) {
		console.warn("[context] writeCachedMessages failed:", err);
	}
}

/** 读取最后一次 provider payload（文件缓存，按会话隔离） */
export function readCachedPayload(
	sessionId: string,
): Record<string, unknown> | null {
	try {
		const p = getCachePath(sessionId, LAST_PAYLOAD_NAME);
		if (existsSync(p)) return JSON.parse(safeReadFileSync(p));
	} catch {
		/* ignore */
	}
	return null;
}
