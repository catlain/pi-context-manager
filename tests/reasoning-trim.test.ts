/**
 * 纯函数单元测试：trimHistoryReasoning（历史段 reasoning 裁剪，design D1/D6）
 *
 * 直接测 reasoning-trim.ts 导出的纯函数，不走 handleContextEvent 集成路径，
 * 不触文件系统（除模块源码 import 断言）、不读真实 settings。
 * 场景对齐 delta spec `specs/reasoning-replay-trim/spec.md`
 * Requirement「历史段 reasoning 裁剪与 K 条保底窗口」与 Requirement「裁剪模块纯函数契约」。
 * 夹具构造见 tests/helpers/reasoning-trim-fixtures.ts。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { trimHistoryReasoning } from "../reasoning-trim.js";
import {
	asst,
	sum,
	tc,
	think,
	thinkingOf,
	tr,
	txt,
	usr,
} from "./helpers/reasoning-trim-fixtures.js";
import type { PayloadContentBlock, PayloadMessage } from "../types-payload.js";

// ════════════════════════════════════════
// 历史裁剪与 K 条保底窗口（spec R1 场景）
// ════════════════════════════════════════
describe("trimHistoryReasoning — 历史裁剪与 K 窗口", () => {
	it("历史裁空且 K 窗口保留：[a(t1), user, a(t2), a(t3), user, a(t4)] K=2 → 仅 t1 置空", () => {
		const msgs = [
			asst([think("t1", "s1")]),
			usr("u1"),
			asst([think("t2", "s2")]),
			asst([think("t3", "s3")]),
			usr("u2"),
			asst([think("t4", "s4")]),
		];
		const stats = trimHistoryReasoning(msgs, 2);
		expect(thinkingOf(msgs[0]!)).toBe(""); // 最后一条 user 前倒数第 3 条 → 裁
		expect(thinkingOf(msgs[2]!)).toBe("t2"); // 窗口内 → 保留
		expect(thinkingOf(msgs[3]!)).toBe("t3"); // 窗口内 → 保留
		expect(thinkingOf(msgs[5]!)).toBe("t4"); // 当前轮 → 保留
		expect(stats).toEqual({ trimmedMessages: 1, trimmedBlocks: 1 });
	});

	it("窗口倒数跳过非 assistant 消息：[a(a1), user, summary, a(a2), user, a(a3), user] K=2 → a1 置空", () => {
		const s = sum();
		const msgs = [
			asst([think("a1")]),
			usr("u1"),
			s,
			asst([think("a2")]),
			usr("u2"),
			asst([think("a3")]),
			usr("u3"),
		];
		const stats = trimHistoryReasoning(msgs, 2);
		expect(thinkingOf(msgs[0]!)).toBe(""); // 窗口按 assistant 序倒数命中 a3、a2
		expect(thinkingOf(msgs[3]!)).toBe("a2");
		expect(thinkingOf(msgs[5]!)).toBe("a3");
		expect(msgs[2]).toBe(s); // summary 消息对象不被替换
		expect(stats).toEqual({ trimmedMessages: 1, trimmedBlocks: 1 });
	});

	it("当前轮全保留且不占窗口：[a(h1), a(h2), a(h3), user, a(c1), a(c2), a(c3)] K=2", () => {
		const msgs = [
			asst([think("h1")]),
			asst([think("h2")]),
			asst([think("h3")]),
			usr("u"),
			asst([think("c1")]),
			asst([think("c2")]),
			asst([think("c3")]),
		];
		const stats = trimHistoryReasoning(msgs, 2);
		expect(thinkingOf(msgs[0]!)).toBe(""); // 窗口 = 历史段倒数 2 条（h2、h3）
		expect(thinkingOf(msgs[1]!)).toBe("h2");
		expect(thinkingOf(msgs[2]!)).toBe("h3");
		expect(thinkingOf(msgs[4]!)).toBe("c1"); // 当前轮不消耗窗口名额
		expect(thinkingOf(msgs[5]!)).toBe("c2");
		expect(thinkingOf(msgs[6]!)).toBe("c3");
		expect(stats).toEqual({ trimmedMessages: 1, trimmedBlocks: 1 });
	});

	it("块结构保留：[thinking(签名S, 文本T), text] 被裁 → type/签名/位置不变、无块被移除、无占位符", () => {
		const msgs = [asst([think("T", "S"), txt("正文")]), usr("u")];
		trimHistoryReasoning(msgs, 0);
		const blocks = msgs[0]!.content as PayloadContentBlock[];
		expect(blocks).toHaveLength(2); // 数组无块被移除
		expect(blocks[0]!.type).toBe("thinking"); // type 不变、位置不变
		expect(blocks[0]!.thinkingSignature).toBe("S"); // 签名不变
		expect(blocks[0]!.thinking).toBe(""); // 文本置空串，无占位符
	});

	it("keepLast=0 全裁历史：历史段全部 thinking 置空，当前轮保留", () => {
		const msgs = [asst([think("t1")]), asst([think("t2")]), usr("u"), asst([think("c1")])];
		const stats = trimHistoryReasoning(msgs, 0);
		expect(thinkingOf(msgs[0]!)).toBe("");
		expect(thinkingOf(msgs[1]!)).toBe("");
		expect(thinkingOf(msgs[3]!)).toBe("c1");
		expect(stats).toEqual({ trimmedMessages: 2, trimmedBlocks: 2 });
	});

	it("轮内幂等：已裁剪消息重复执行统计为 0、消息不再被替换（被裁集合恒定）", () => {
		const block = think("t1");
		const msgs = [asst([block]), usr("u")];
		trimHistoryReasoning(msgs, 0);
		const afterFirst = msgs[0];
		const stats2 = trimHistoryReasoning(msgs, 0);
		expect(stats2).toEqual({ trimmedMessages: 0, trimmedBlocks: 0 });
		expect(msgs[0]).toBe(afterFirst); // 第二次不再产生新对象
		expect(thinkingOf(msgs[0]!)).toBe("");
	});

	it("K 大于历史段 assistant 数 → 全保留、统计为 0", () => {
		const msgs = [asst([think("t1")]), usr("u")];
		const stats = trimHistoryReasoning(msgs, 5);
		expect(thinkingOf(msgs[0]!)).toBe("t1");
		expect(stats).toEqual({ trimmedMessages: 0, trimmedBlocks: 0 });
	});

	it("无 user 消息 → 无历史段，不做任何裁剪", () => {
		const msgs = [asst([think("t1")])];
		const stats = trimHistoryReasoning(msgs, 0);
		expect(thinkingOf(msgs[0]!)).toBe("t1");
		expect(stats).toEqual({ trimmedMessages: 0, trimmedBlocks: 0 });
	});
});

// ════════════════════════════════════════
// 纯函数契约（spec R6 场景）
// ════════════════════════════════════════
describe("trimHistoryReasoning — 纯函数契约与不可变性", () => {
	it("纯函数输入输出：直接传 messages+keepLast 返回统计，不经编排器、不注入配置", () => {
		const msgs = [asst([think("t")]), usr("u")];
		const stats = trimHistoryReasoning(msgs, 0);
		expect(stats).toEqual({ trimmedMessages: 1, trimmedBlocks: 1 });
	});

	it("原消息/content 数组/原块对象不被就地改写：调用方持独立引用断言", () => {
		const block = think("T", "S");
		const contentArr: PayloadContentBlock[] = [block, txt("正文")];
		const msg = asst(contentArr);
		const msgs: PayloadMessage[] = [msg, usr("u")];
		trimHistoryReasoning(msgs, 0);

		expect(block.thinking).toBe("T"); // 原块对象 thinking 保持原文
		expect(contentArr[0]).toBe(block); // 原 content 数组元素未被替换
		expect(msg.content).toBe(contentArr); // 原消息 content 仍指向原数组
		expect(msgs[0]).not.toBe(msg); // 顶层对应位置为新消息对象
		const newContent = msgs[0]!.content as PayloadContentBlock[];
		expect(newContent).not.toBe(contentArr); // 新 content 数组
		expect(newContent[0]).not.toBe(block); // 新块对象
		expect(newContent[0]!.thinking).toBe(""); // 新块 thinking 为空串
		expect(msgs[0]!.role).toBe("assistant");
	});

	it("toolCall 块与 toolResult 消息零触碰", () => {
		const tcBlock = tc("tc1");
		const a1 = asst([tcBlock, think("T1")]);
		const tr1 = tr("tc1");
		const a2 = asst([think("T2")]);
		const msgs = [a1, tr1, a2, usr("u")];
		const stats = trimHistoryReasoning(msgs, 0);

		expect(stats).toEqual({ trimmedMessages: 2, trimmedBlocks: 2 });
		// 被裁消息里的 toolCall 块保持原引用、字段不变
		const a1Blocks = msgs[0]!.content as PayloadContentBlock[];
		expect(a1Blocks[0]).toBe(tcBlock);
		expect(a1Blocks[0]!.name).toBe("bash");
		expect(a1Blocks[0]!.arguments).toEqual({ command: "ls" });
		expect(a1Blocks[0]!.id).toBe("tc1");
		// toolResult 消息对象与内容零触碰
		expect(msgs[1]).toBe(tr1);
		expect((tr1.content as PayloadContentBlock[])[0]!.text).toBe("out");
	});

	it("模块 import 列表仅消息类型（tasks 2.1 断言：不 import 配置或扩展上下文）", () => {
		const src = readFileSync(new URL("../reasoning-trim.ts", import.meta.url), "utf8");
		const sources = [...src.matchAll(/^import\s+[^;]+?from\s+"([^"]+)"/gm)].map((m) => m[1]);
		expect(sources.length).toBeGreaterThan(0);
		expect(sources.every((s) => s === "./types-payload.js")).toBe(true);
	});
});
