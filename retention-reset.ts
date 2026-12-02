/**
 * retention-reset.ts — retentionReset 消费端（design D3/D4）
 *
 * smart-compact 写端在 manifest 顶层维护 retentionReset: string[]（一次性清零指令）。
 * 本模块在 context 事件每轮 aging 主循环之前消费：对全部条目执行 agingTracker.delete
 * （清零语义——计数归零，下一轮 prevCount 从 0 起、count=1，按既有阈值正常到期；
 * 不触达 agingDeletedIds，也不触达三阶段阈值分类——分类每轮按当轮内容重算，无缓存可清）。
 *
 * 消费即清、一次归空：返回未消费条目（防御语义：仅当单条 delete 异常时留存，
 * 正常路径恒为空数组），调用方据此重建集合实现跨轮留存。
 *
 * 容错契约（fail-open）：Iterable 物化失败、条目为非字符串等未知形态一律跳过/
 * 按空集处理，不抛错、不中断 context 事件处理（宁多清不卡死）。
 */
export function consumeRetentionReset(
	retentionReset: Iterable<unknown>,
	agingTracker: Map<string, number>,
): string[] {
	let ids: unknown[];
	try {
		ids = [...retentionReset];
	} catch {
		return []; // 迭代失败：视为空集（宁多清不卡死）
	}
	const unconsumed: string[] = [];
	for (const tcId of ids) {
		if (typeof tcId !== "string") continue; // 未知形态条目：跳过（fail-open）
		try {
			// Map.delete 对不存在的键是 no-op：对「已老化/不在当轮视图」的条目无副作用
			agingTracker.delete(tcId);
		} catch {
			unconsumed.push(tcId); // 防御：消费中断时留存跨轮（理论上不会发生）
		}
	}
	return unconsumed;
}
