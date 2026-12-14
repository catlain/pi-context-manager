import path from "node:path";
import { createConfig } from "../vitest.config.base";

export default createConfig({
	alias: {
		// 子路径 alias 必须排在 "@pi-atelier/shared-utils" 主条目之前：
		// Vite 对象 alias 按插入顺序匹配，主条目的前缀替换会把
		// "@pi-atelier/shared-utils/context-manifest" 错误替换为
		// ../pi-shared-utils/context-manifest（不存在，exports 不生效）
		"@pi-atelier/shared-utils/context-manifest": path.resolve(
			__dirname,
			"../pi-shared-utils/src/context-manifest.ts",
		),
		"@pi-atelier/shared-utils/paths": path.resolve(
			__dirname,
			"../pi-shared-utils/src/paths.ts",
		),
		"@earendil-works/pi-coding-agent": true,
		"@earendil-works/pi-tui": true,
		"@pi-atelier/shared-utils": path.resolve(__dirname, "../pi-shared-utils"),
		"@pi-atelier/context-manager": path.resolve(__dirname, "./lib"),
		typebox: path.resolve(
			__dirname,
			"../_sdk-link/node_modules/typebox/build/index.mjs",
		),
	},
	fileParallelism: false,
	// 根目录 *.test.ts 只纳入无 tests/ 副本的 14 个；formatters / formatters-web / formatters-mcp-json /
	// formatters-codegraph / recording 在 tests/ 下有同名但已分叉的版本，正本待定，暂不同时跑两套
	include: [
		"tests/**/*.test.ts",
		"tool-result-*.test.ts",
		"distill-helpers*.test.ts",
		"context-distill-*.test.ts",
		"formatters-ext.test.ts",
		"formatters-isolation.test.ts",
		"formatters-codegraph-*.test.ts",
	],
	test: {
		testTimeout: 10000,
	},
});
