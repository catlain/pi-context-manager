/**
 * /aging-config set 参数解析（纯函数，无 pi 依赖）
 *
 * 返回 Partial<ContextConfig> patch：
 * - off → 三字段全 0（全通道关闭）
 * - error N / large N / 数字 N → 单字段 patch
 */
import type { ContextConfig } from "./context-config.js";

/** 解析非负整数 token；非法输入返回 NaN */
const parseNonNegInt = (token: string): number => {
	const val = Number(token);
	return Number.isInteger(val) && val >= 0 ? val : Number.NaN;
};

/** 单 token：off → 三字段全 0；数字 N → 仅普通轮数 */
const parseAgingSingle = (token: string): Partial<ContextConfig> | null => {
	if (token === "off") {
		return { agingThreshold: 0, errorAgingThreshold: 0, largeResultAging: 0 };
	}
	const val = parseNonNegInt(token);
	return Number.isNaN(val) ? null : { agingThreshold: val };
};

/** 双 token：error N / large N → 单字段 patch（加速通道） */
const parseAgingSubCmd = (
	subCmd: string,
	numStr: string,
): Partial<ContextConfig> | null => {
	const val = parseNonNegInt(numStr);
	if (Number.isNaN(val)) return null;
	switch (subCmd) {
		case "error":
			return { errorAgingThreshold: val };
		case "large":
			return { largeResultAging: val };
		default:
			return null;
	}
};

/** set 参数 → 配置 patch；非法输入返回 null */
export const parseAgingSet = (arg: string): Partial<ContextConfig> | null => {
	const parts = arg.split(/\s+/);
	if (parts.length === 2) {
		return parseAgingSubCmd(parts[0] ?? "", parts[1] ?? "");
	}
	if (parts.length === 1 && parts[0]) return parseAgingSingle(parts[0]);
	return null;
};

/** 是否为 off（全通道关闭）patch：三字段齐全且全为 0——按值判定，不依赖键数 */
export const isAgingOffPatch = (patch: Partial<ContextConfig>): boolean =>
	patch.agingThreshold === 0 &&
	patch.errorAgingThreshold === 0 &&
	patch.largeResultAging === 0;
