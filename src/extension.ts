import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

type ChatCompletionResponse = {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  error?: {
    message?: string;
  };
};

type PolishResponse = {
  result: string;
  reason: string;
};

export function activate(context: vscode.ExtensionContext) {
  const disposable = vscode.commands.registerCommand('mdAi.polishSelection', async () => {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
      vscode.window.showWarningMessage('未检测到活动编辑器。');
      return;
    }

    if (editor.document.languageId !== 'markdown') {
      const proceed = await vscode.window.showInformationMessage(
        '当前文件不是 Markdown，仍要继续润色选中文本吗？',
        '继续',
        '取消'
      );
      if (proceed !== '继续') {
        return;
      }
    }

    const selection = editor.selection;
    const targetRange = new vscode.Range(selection.start, selection.end);
    const selectedText = editor.document.getText(targetRange);

    if (!selectedText.trim()) {
      vscode.window.showWarningMessage('请先选中需要润色的 Markdown 文本。');
      return;
    }

    const config = vscode.workspace.getConfiguration('mdAi');
    const apiKey = config.get<string>('apiKey', '').trim();
    const baseUrl = config.get<string>('baseUrl', 'https://api.openai.com/v1').replace(/\/$/, '');
    const model = config.get<string>('model', 'gpt-4.1-mini');
    const systemPrompt = config.get<string>('systemPrompt', '');
    const temperature = config.get<number>('temperature', 0.3);
    const noticeTimeoutMs = normalizeNoticeTimeout(config.get<number>('noticeTimeoutMs', 5000));

    if (!apiKey) {
      const action = await vscode.window.showErrorMessage(
        '未配置 mdAi.apiKey，请先在设置中配置 API Key。',
        '打开设置'
      );
      if (action === '打开设置') {
        await vscode.commands.executeCommand('workbench.action.openSettings', 'mdAi.apiKey');
      }
      return;
    }

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'MD AI 正在润色选中文本...',
        cancellable: false
      },
      async () => {
        try {
          const polishResponse = await requestPolish({
            apiKey,
            baseUrl,
            model,
            systemPrompt,
            temperature,
            selectedText
          });

          if (!polishResponse.result.trim()) {
            vscode.window.showErrorMessage('AI 返回结果为空，请稍后重试。');
            return;
          }

          await openDiffPreview(context, selectedText, polishResponse.result);

          const action = await vscode.window.showInformationMessage(
            `修改亮点：${polishResponse.reason}`,
            { modal: true },
            '应用到当前选区',
            '复制润色结果',
            '仅查看'
          );

          if (action === '应用到当前选区') {
            await editor.edit((editBuilder) => {
              editBuilder.replace(targetRange, polishResponse.result);
            });
            showTimedNotice('已替换为润色后的文本。', noticeTimeoutMs);
          } else if (action === '复制润色结果') {
            await vscode.env.clipboard.writeText(polishResponse.result);
            showTimedNotice('润色结果已复制到剪贴板。', noticeTimeoutMs);
          } else {
            showTimedNotice('已保留对比结果，仅查看未应用。', noticeTimeoutMs);
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          vscode.window.showErrorMessage(`润色失败：${message}`);
        }
      }
    );
  });

  context.subscriptions.push(disposable);
}

export function deactivate() {
  return;
}

async function openDiffPreview(
  context: vscode.ExtensionContext,
  originalText: string,
  polishedText: string
): Promise<void> {
  const previewDir = path.join(context.globalStorageUri.fsPath, 'preview');
  await fs.mkdir(previewDir, { recursive: true });

  const timestamp = Date.now();
  const beforePath = path.join(previewDir, `before-${timestamp}.md`);
  const afterPath = path.join(previewDir, `after-${timestamp}.md`);

  await Promise.all([
    fs.writeFile(beforePath, originalText, 'utf8'),
    fs.writeFile(afterPath, polishedText, 'utf8')
  ]);

  const beforeUri = vscode.Uri.file(beforePath);
  const afterUri = vscode.Uri.file(afterPath);

  await vscode.commands.executeCommand(
    'vscode.diff',
    beforeUri,
    afterUri,
    'MD AI 润色对比',
    { preview: false, viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }
  );

  await ensureInlineDiffMode();
}

async function ensureInlineDiffMode(): Promise<void> {
  const sideBySideEnabled = vscode.workspace
    .getConfiguration('diffEditor')
    .get<boolean>('renderSideBySide', true);

  if (sideBySideEnabled) {
    try {
      await vscode.commands.executeCommand('toggle.diff.renderSideBySide');
    } catch {
      return;
    }
  }
}

function showTimedNotice(message: string, timeoutMs: number): void {
  vscode.window.setStatusBarMessage(message, timeoutMs);
}

function normalizeNoticeTimeout(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs)) {
    return 5000;
  }

  return Math.min(20000, Math.max(1000, Math.floor(timeoutMs)));
}

async function requestPolish(params: {
  apiKey: string;
  baseUrl: string;
  model: string;
  systemPrompt: string;
  temperature: number;
  selectedText: string;
}): Promise<PolishResponse> {
  const response = await fetch(`${params.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`
    },
    body: JSON.stringify({
      model: params.model,
      temperature: params.temperature,
      messages: [
        {
          role: 'system',
          content: params.systemPrompt
        },
        {
          role: 'user',
          content: `请优化以下文本：\n"""\n${params.selectedText}\n"""`
        }
      ]
    })
  });

  const json = (await response.json()) as ChatCompletionResponse;

  if (!response.ok) {
    const detail = json.error?.message ?? `HTTP ${response.status}`;
    throw new Error(detail);
  }

  const content = json.choices?.[0]?.message?.content ?? '';
  return parsePolishResponse(content);
}

function parsePolishResponse(rawContent: string): PolishResponse {
  const candidates: string[] = [];
  const trimmed = rawContent.trim();

  if (trimmed) {
    candidates.push(trimmed);
  }

  const fencedJsonMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedJsonMatch?.[1]) {
    candidates.push(fencedJsonMatch[1].trim());
  }

  const objectMatch = trimmed.match(/\{[\s\S]*\}/);
  if (objectMatch?.[0]) {
    candidates.push(objectMatch[0].trim());
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as Partial<PolishResponse>;
      if (typeof parsed.result !== 'string') {
        continue;
      }

      const reason =
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim()
          : '模型未提供修改亮点';

      return {
        result: parsed.result,
        reason
      };
    } catch {
      continue;
    }
  }

  throw new Error('AI 返回内容不是有效 JSON。请检查 systemPrompt，确保仅返回 {"result":"...","reason":"..."}。');
}
