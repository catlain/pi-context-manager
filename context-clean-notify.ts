/**
 * /context-clean 清理结果 → 通知文案（纯函数，无 pi 依赖）
 *
 * 单会话三态（ambiguous / not_found / cleaned）+ 全量两态（无数据 / 已清理）。
 */
import type { cleanContextData } from "./clean.js";

type CleanResult = ReturnType<typeof cleanContextData>;
type Notice = { msg: string; type: "info" | "warning" };

/** sid 为空 → 全量清理文案；否则按单会话清理结果三态给出文案 */
export const describeCleanResult = (
	sid: string | undefined,
	r: CleanResult,
): Notice => {
	if (!sid) {
		if (r.cleaned === 0 && r.freedMB === 0) {
			return { msg: "无持久化数据可清理", type: "info" };
		}
		const what = r.cleaned > 0 ? `全部 ${r.cleaned} 个会话数据` : "持久化数据";
		return { msg: `🧹 已清理${what}（释放 ${r.freedMB} MB）`, type: "info" };
	}
	if (r.status === "ambiguous") {
		const list = r.candidates.map((c) => `  ${c}`).join("\n");
		return {
			msg: `⚠️ 「${sid}」匹配到多个会话，请补全为更长的 id：\n${list}`,
			type: "warning",
		};
	}
	if (r.status === "not_found") {
		const hint =
			r.candidates.length > 0
				? `\n已存在的会话：\n${r.candidates.map((c) => `  ...${c.slice(-17)}`).join("\n")}`
				: "";
		return { msg: `未找到会话 ${sid} 的数据${hint}`, type: "info" };
	}
	return {
		msg: `🧹 已清理会话 ${sid} 的数据（释放 ${r.freedMB} MB）`,
		type: "info",
	};
};
