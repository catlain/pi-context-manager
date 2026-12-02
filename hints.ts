/** hints.ts — Hints 模板配置：用户 hints.json 覆盖的提示文案与占位符渲染（服务 tool-result-processor-core 与 handle-context 文案）。 */

import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";

// ── Hints 模板配置 ──
export interface HintsConfig {
	distillWarning: string;
	distillWarningShort: string;
	distillOverCapWarning: string;
	distillOverCapWarningShort: string;
	processorSummary: string;
	processorSmallResult: string;
}

const DEFAULT_HINTS: HintsConfig = {
	distillWarning:
		"📋 [auto-distill] 「{label}」全文 ~{tokens} tokens，超过上下文阈值。请使用 read(offset,limit)/grep 等精确方法获取所需信息，下轮请求时此结果会被自动移除。",
	distillWarningShort: "📋 大结果「{label}」下轮自动移除",
	distillOverCapWarning:
		"⚠️ [auto-distill] 「{label}」~{tokens} tokens 超过安全上限（{cap} tokens），已直接移除。请用 read(offset,limit) 分段获取所需信息。",
	distillOverCapWarningShort: "⚠️ 超大结果「{label}」已自动移除",
	processorSummary:
		"[processed] {toolName} 结果（~{tokens} tokens）\n完整内容：{tmpPath}\n\n{preview}\n{more}",
	processorSmallResult: "{formatted}\n\n原文：{tmpPath}",
};

const USER_HINTS_PATH = join(
	os.homedir(),
	".pi/agent/extensions/context/hints.json",
);

function loadHintsConfig(): HintsConfig {
	try {
		if (existsSync(USER_HINTS_PATH)) {
			const userHints = JSON.parse(readFileSync(USER_HINTS_PATH, "utf-8"));
			return { ...DEFAULT_HINTS, ...userHints };
		}
	} catch {
		/* ignore */
	}
	return { ...DEFAULT_HINTS };
}

export const hintsConfig = loadHintsConfig();

/** 替换模板占位符 */
export function fillTemplate(
	template: string,
	vars: Record<string, string>,
): string {
	return template.replace(/\{(\w+)\}/g, (_, key) => vars[key] ?? `{${key}}`);
}
