/** context-config.ts — context 配置（settings.json → context 节）的读写。 */

import {
	getEffectiveConfig,
	getSettingsSection,
	patchSettingsSection,
} from "@pi-atelier/shared-utils";

// ── 配置（持久化到 settings.json → context） ──
export interface ContextConfig {
	distillThreshold: number;
	agingThreshold: number;
	/** 错误结果（isError=true）的 aging 轮数。默认 3。设 0 禁用错误加速淘汰。 */
	errorAgingThreshold: number;
	/** 大结果（token ≥ distillThreshold）的 aging 轮数。默认 2。 */
	largeResultAging: number;
	processorThreshold: number;
	/** 首次给全文的 token 上限。超大结果首次也直接删除。默认 15000。设 0 禁用首次保留。 */
	firstSeenCap: number;
	/** 按模型 reasoning 裁剪保底窗口（键 `${provider}/${modelId}` 精确匹配）。值须为 ≥ 2 的整数方有效，无效条目视为未配置。无全局开关、无全局默认 K。 */
	reasoningTrimByModel: Record<string, number>;
}

const DEFAULT_CONFIG: ContextConfig = {
	distillThreshold: 5000,
	agingThreshold: 10,
	errorAgingThreshold: 3,
	largeResultAging: 2,
	processorThreshold: 500,
	firstSeenCap: 15000,
	reasoningTrimByModel: {},
};

export const getContextConfig = (cwd: string = process.cwd()): ContextConfig => {
	try {
		// 三层合并：defaults → 全局 settings → 项目 .pi/settings.json（对象按键深合并）
		return getEffectiveConfig<ContextConfig>("context", DEFAULT_CONFIG, cwd).config;
	} catch {
		// fail-safe 回退两层读取（defaults → 全局）：兜 getEffectiveConfig 的 sources 追踪对
		// settings.json 缺失不健壮（无条件 readFileSync）的场景
		return getSettingsSection<ContextConfig>("context", DEFAULT_CONFIG);
	}
};

export const setContextConfig = (
	patch: Partial<ContextConfig>,
): ContextConfig =>
	patchSettingsSection<ContextConfig>("context", patch, DEFAULT_CONFIG);

/**
 * 按模型解析 reasoning 裁剪保底窗口 K（形状校验，纯函数）。
 *
 * 键 `${provider}/${id}` 精确匹配；条目值仅 `Number.isFinite` 的整数且 ≥ 2 方为有效。
 * 无效条目 / 缺键 / provider 或 id 为 undefined 一律返回 undefined（视为未配置，不裁），
 * SHALL NOT 抛错、SHALL NOT 产生 NaN 参与窗口计算。
 */
export const resolveReasoningTrimKeepLast = (
	config: ContextConfig,
	provider: string | undefined,
	id: string | undefined,
): number | undefined => {
	if (!provider || !id) return undefined;
	const map = config?.reasoningTrimByModel;
	if (!map || typeof map !== "object") return undefined;
	const raw: unknown = map[`${provider}/${id}`];
	if (
		typeof raw !== "number" ||
		!Number.isFinite(raw) ||
		!Number.isInteger(raw) ||
		raw < 2
	) {
		return undefined;
	}
	return raw;
};
