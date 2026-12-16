/** collect-payload.ts — 从 provider payload 提取静态侧输入（system prompt / tools 定义） */
import type {
	PayloadContentBlock,
	PayloadMessage,
	ProviderPayload,
	ToolDefinition,
} from "./types-payload.js";

/** 从 provider payload 中提取 system prompt 文本 */
export function extractSystemFromPayload(
	payload: ProviderPayload | null | undefined,
): string {
	if (!payload) return "";
	if (payload.system != null) {
		if (typeof payload.system === "string") return payload.system;
		if (Array.isArray(payload.system)) {
			return payload.system
				.filter((b: PayloadContentBlock) => b.type === "text")
				.map((b: PayloadContentBlock) => b.text ?? "")
				.join("\n");
		}
	}
	if (typeof payload.instructions === "string") return payload.instructions;
	if (Array.isArray(payload.messages)) {
		const sysMsg = payload.messages.find(
			(m: PayloadMessage) => m.role === "system" || m.role === "developer",
		);
		if (sysMsg?.content) {
			if (typeof sysMsg.content === "string") return sysMsg.content;
			if (Array.isArray(sysMsg.content)) {
				return sysMsg.content
					.filter((p: PayloadContentBlock) => p.type === "text")
					.map((p: PayloadContentBlock) => p.text ?? "")
					.join("\n");
			}
		}
	}
	return "";
}

/** 从 provider payload 中提取 tools 定义 */
export function extractToolsFromPayload(
	payload: ProviderPayload | null | undefined,
): ToolDefinition[] {
	if (!payload?.tools) return [];
	return payload.tools;
}
