# Markdown AI Polisher (VS Code Extension)

在 Markdown 编辑过程中，用户选中文本后即可一键调用 AI 接口进行智能润色。

## 功能

- 命令：`MD AI: 润色选中文本`
- 支持编辑器右键菜单（仅在选中文本时显示）
- 支持 OpenAI 兼容接口（`/chat/completions`）
- 要求 AI 返回标准 JSON 格式：`{"result":"...","reason":"..."}`
- 润色完成后，系统自动打开原文与润色结果的 Diff 对比视图（内联模式）
- 系统将展示「修改亮点（reason）」，用户可选择：应用到当前选区 / 复制到剪贴板 / 仅查看

## 配置项

在 VS Code Settings 中搜索 `mdAi`：

- `mdAi.apiKey`：API Key（必填）
- `mdAi.baseUrl`：API 基础地址（默认 `https://api.openai.com/v1`）
- `mdAi.model`：模型标识（默认 `gpt-4.1-mini`）
- `mdAi.systemPrompt`：润色规则提示词
- `mdAi.temperature`：采样温度
- `mdAi.noticeTimeoutMs`：状态栏提示显示时长（默认 5000ms）

## 本地运行

1. 安装依赖

```bash
npm install
```

2. 编译

```bash
npm run compile
```

3. 启动调试

在 VS Code 中按 `F5` 启动 Extension Development Host。

4. 使用

- 打开 Markdown 文件
- 选中一段文本
- 右键选择「MD AI: 润色选中文本」或从命令面板执行

## 打包（可选）

您可以安装 `vsce` 后进行打包发布：

```bash
npm i -g @vscode/vsce
vsce package
```