/** 命令注册：/record、/distill-config、/processor-config、/context-clean */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isAgingOffPatch, parseAgingSet } from "./aging-config-args.js";
import { cleanContextData } from "./clean.js";
import { describeCleanResult } from "./context-clean-notify.js";
import { cleanRecordings, isRecording, setRecording } from "./recording.js";
import type { ContextConfig } from "./context-config.js";
import { getContextConfig, setContextConfig } from "./context-config.js";

export function registerRecordCommand(pi: ExtensionAPI) {
	pi.registerCommand("record", {
		description: "Toggle provider payload recording (on/off).",
		handler: async (_args, ctx) => {
			const arg = _args?.trim()?.toLowerCase() ?? "";
			if (arg === "help" || arg === "-h") {
				ctx.ui.notify(
					`[record] 切换 provider payload 录制\n\n用法:\n  /record        # 切换开关\n  /record on     # 开启录制\n  /record off    # 关闭录制`,
					"info",
				);
				return;
			}
			let on: boolean;
			if (arg === "on") on = setRecording(true);
			else if (arg === "off") on = setRecording(false);
			else on = setRecording(!isRecording());
			if (on) {
				const cleaned = cleanRecordings();
				const extra = cleaned > 0 ? `（已清理 ${cleaned} 个旧文件）` : "";
				ctx.ui.notify(`⏺ Payload 录制已开启${extra}`, "info");
			} else {
				ctx.ui.notify("⏹ Payload 录制已关闭", "info");
			}
		},
	});
}

export function registerContextCleanCommand(pi: ExtensionAPI) {
	pi.registerCommand("context-clean", {
		description:
			"清理 context 扩展持久化数据。/context-clean [sessionId] — 指定会话ID只清理该会话；不传参清理全部。",
		handler: async (args, ctx) => {
			const sid = args?.trim() ?? "";
			if (sid === "help" || sid === "-h") {
				ctx.ui.notify(
					`[context-clean] 清理 context 持久化数据\n\n用法:\n  /context-clean            # 清理全部会话数据\n  /context-clean <sessionId> # 只清理指定会话（支持短 id 后缀）`,
					"info",
				);
				return;
			}
			const result = sid ? cleanContextData(sid) : cleanContextData();
			const notice = describeCleanResult(sid || undefined, result);
			ctx.ui.notify(notice.msg, notice.type);
		},
	});
}

export function registerDistillConfigCommand(pi: ExtensionAPI) {
	pi.registerCommand("distill-config", {
		description:
			"View or set distill config. Usage: /distill-config | /distill-config 1500 | /distill-config --cap 20000",
		handler: async (args, ctx) => {
			const arg = args?.trim() ?? "";
			if (!arg) {
				const cfg = getContextConfig();
				ctx.ui.notify(
					`[distill-config]\n  distillThreshold = ${cfg.distillThreshold} tokens\n  firstSeenCap = ${cfg.firstSeenCap} tokens（0 = 不设上限）\n\n用法:\n  /distill-config 1500         # 设置 distill 阈值\n  /distill-config --cap 20000  # 设置首次全文上限\n  /distill-config --cap 0      # 禁用首次全文上限`,
					"info",
				);
				return;
			}
			// --cap 子命令
			const capMatch = arg.match(/^--cap\s+(\d+)$/);
			if (capMatch) {
				const val = Number(capMatch[1]);
				const updated = setContextConfig({ firstSeenCap: val });
				ctx.ui.notify(
					`✅ firstSeenCap = ${updated.firstSeenCap}${updated.firstSeenCap === 0 ? "（不设上限）" : " tokens"}`,
					"info",
				);
				return;
			}
			// 设置 distillThreshold
			const val = Number(arg);
			if (Number.isNaN(val) || val <= 0) {
				ctx.ui.notify(`❌ 无效值: ${arg}（需要正整数）`, "error");
				return;
			}
			const updated = setContextConfig({ distillThreshold: val });
			ctx.ui.notify(
				`✅ distillThreshold = ${updated.distillThreshold}`,
				"info",
			);
		},
	});
}

export function registerAgingConfigCommand(pi: ExtensionAPI) {
	const USAGE = `[aging-config]
用法:
  /aging-config                                    # 查看当前配置
  /aging-config 10                                 # 设置普通结果 aging 轮数
  /aging-config 0                                  # 仅关闭普通轮数（错误/大结果加速不受影响）
  /aging-config off                                # 关闭全部 aging 通道（普通轮数 + 错误加速 + 大结果加速）
  /aging-config error 3                            # 设置错误结果 aging 轮数（0 = 禁用加速）
  /aging-config large 2                            # 设置大结果 aging 轮数（0 = 禁用加速）
  注：processor-config 的 off 与 0 等价，本命令 off ≠ 0`;

	const LABELS: Record<string, string> = {
		errorAgingThreshold: "错误结果 aging",
		largeResultAging: "大结果 aging",
		agingThreshold: "普通结果 aging",
	};

	const notify = (ctx: any, msg: string, type: string) =>
		ctx.ui.notify(msg, type as any);

	const STATE_SUFFIX: Record<string, string> = {
		errorAgingThreshold: "（错误加速淘汰禁用）",
		largeResultAging: "（大结果加速淘汰禁用）",
		agingThreshold: "（普通轮数淘汰禁用）",
	};

	const registerCommand = (pi: any) => {
		pi.registerCommand("aging-config", {
			description:
				"View or set aging config. Usage: /aging-config | /aging-config 10 | /aging-config error 3 | /aging-config large 2 | /aging-config off # 关闭全部 aging 通道（普通轮数 + 错误加速 + 大结果加速）",
			handler: async (args: string, ctx: any) => {
				const arg = args?.trim() ?? "";
				const cfg = getContextConfig();
				if (!arg) {
					notify(
						ctx,
						`[aging-config]
  agingThreshold = ${cfg.agingThreshold} 次请求（0 = 仅关闭普通轮数）
  errorAgingThreshold = ${cfg.errorAgingThreshold} 次请求（错误结果，0 = 禁用加速）
  largeResultAging = ${cfg.largeResultAging} 次请求（大结果，0 = 禁用加速）

用法:
  /aging-config 10          # 设置普通结果 aging 轮数
  /aging-config 0           # 仅关闭普通轮数（错误/大结果加速不受影响）
  /aging-config error 3     # 设置错误结果 aging 轮数
  /aging-config large 2     # 设置大结果 aging 轮数
  /aging-config off         # 关闭全部 aging 通道（普通轮数 + 错误加速 + 大结果加速）`,
						"info",
					);
					return;
				}
				const parsed = parseAgingSet(arg);
				if (!parsed) {
					notify(ctx, `❌ 无效参数: ${arg}\n${USAGE}`, "error");
					return;
				}
				const updated = setContextConfig(parsed);
				// off → 三字段全 0，按值判定（不依赖键数）→ 专用通知展示三字段终态；
				// error 0 等单字段 0 走既有 LABELS/STATE_SUFFIX 路径，不误触发全关通知
				if (isAgingOffPatch(parsed)) {
					notify(
						ctx,
						`✅ aging 全通道已关闭（agingThreshold = ${updated.agingThreshold}，errorAgingThreshold = ${updated.errorAgingThreshold}，largeResultAging = ${updated.largeResultAging}）`,
						"info",
					);
					return;
				}
				const key = Object.keys(parsed)[0] as keyof ContextConfig;
				const val = parsed[key] as number;
				const label = LABELS[key] ?? key;
				const suffix = val === 0 ? (STATE_SUFFIX[key] ?? "") : "";
				notify(ctx, `✅ ${label} = ${val} 次请求${suffix}`, "info");
			},
		});
	};
	registerCommand(pi);
}

export function registerProcessorConfigCommand(pi: ExtensionAPI) {
	pi.registerCommand("processor-config", {
		description:
			"View or set tool-result-processor token threshold. Usage: /processor-config | /processor-config 2000",
		handler: async (args, ctx) => {
			const arg = args?.trim() ?? "";
			const cfg = getContextConfig();
			if (!arg) {
				ctx.ui.notify(
					`[processor-config]\n  processorThreshold = ${cfg.processorThreshold} tokens\n\n用法:\n  /processor-config 2000  # 设置 processor 阈值\n  /processor-config off   # 禁用 processor`,
					"info",
				);
				return;
			}
			if (arg === "off" || arg === "0") {
				const _updated = setContextConfig({ processorThreshold: 0 });
				ctx.ui.notify(`✅ processorThreshold = 0（后处理器禁用）`, "info");
				return;
			}
			const val = Number(arg);
			if (Number.isNaN(val) || val <= 0) {
				ctx.ui.notify(`❌ 无效值: ${arg}（需要正整数或 off）`, "error");
				return;
			}
			const updated = setContextConfig({ processorThreshold: val });
			ctx.ui.notify(
				`✅ processorThreshold = ${updated.processorThreshold}`,
				"info",
			);
		},
	});
}
