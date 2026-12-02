/**
 * /aging-config 参数解析纯函数测试（parseAgingSet / isAgingOffPatch）
 *
 * 锁定「全关判定按值不按形状」：三字段但非全 0 的 patch SHALL NOT 被判为 off，
 * 防止未来新增多字段输入时误触发「全通道已关闭」通知。
 */
import { describe, expect, it } from "vitest";
import { isAgingOffPatch, parseAgingSet } from "../aging-config-args.js";
import type { ContextConfig } from "../context-config.js";

describe("parseAgingSet", () => {
	it("off → 三字段全 0", () => {
		expect(parseAgingSet("off")).toEqual({
			agingThreshold: 0,
			errorAgingThreshold: 0,
			largeResultAging: 0,
		});
	});

	it("数字 / error N / large N → 单字段 patch", () => {
		expect(parseAgingSet("5")).toEqual({ agingThreshold: 5 });
		expect(parseAgingSet("error 0")).toEqual({ errorAgingThreshold: 0 });
		expect(parseAgingSet("large 2")).toEqual({ largeResultAging: 2 });
	});

	it("非法输入 → null", () => {
		expect(parseAgingSet("abc")).toBeNull();
		expect(parseAgingSet("3.5")).toBeNull();
		expect(parseAgingSet("-1")).toBeNull();
		expect(parseAgingSet("foo 1")).toBeNull();
		expect(parseAgingSet("1 2 3")).toBeNull();
	});
});

describe("isAgingOffPatch", () => {
	it("off patch → true", () => {
		expect(
			isAgingOffPatch({
				agingThreshold: 0,
				errorAgingThreshold: 0,
				largeResultAging: 0,
			}),
		).toBe(true);
	});

	it("单字段 0 → false（不误触发全关通知）", () => {
		expect(isAgingOffPatch({ agingThreshold: 0 })).toBe(false);
		expect(isAgingOffPatch({ errorAgingThreshold: 0 })).toBe(false);
		expect(isAgingOffPatch({ largeResultAging: 0 })).toBe(false);
	});

	it("三字段但非全 0 → false（未来多字段输入不误判）", () => {
		const threeFields: Partial<ContextConfig> = {
			agingThreshold: 5,
			errorAgingThreshold: 2,
			largeResultAging: 1,
		};
		expect(Object.keys(threeFields)).toHaveLength(3);
		expect(isAgingOffPatch(threeFields)).toBe(false);
	});
});
