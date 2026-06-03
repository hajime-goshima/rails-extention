import * as path from 'path';
import * as vscode from 'vscode';
import {
  controllerForView,
  controllerViewIndex,
  findRoutesFile,
  locateRouteLine,
  resolvePartial,
} from './conventions';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function codeLensEnabled(): boolean {
  return vscode.workspace.getConfiguration('railsExtention').get<boolean>('enableCodeLens', true);
}

/** コントローラー内の public なアクションメソッドを抽出する。 */
function publicActions(doc: vscode.TextDocument): { action: string; line: number }[] {
  const result: { action: string; line: number }[] = [];
  let isPublic = true;
  for (let i = 0; i < doc.lineCount; i++) {
    const text = doc.lineAt(i).text;
    const trimmed = text.trim();
    if (/^(private|protected)\b/.test(trimmed)) {
      isPublic = false;
      continue;
    }
    if (/^public\b/.test(trimmed)) {
      isPublic = true;
      continue;
    }
    const m = text.match(/^\s*def\s+([a-zA-Z_][a-zA-Z0-9_]*[!?=]?)/);
    if (m && isPublic) {
      result.push({ action: m[1], line: i });
    }
  }
  return result;
}

// ── CodeLens: コントローラーのアクション → ビュー ──────────────────────
class ControllerCodeLensProvider implements vscode.CodeLensProvider {
  constructor(private readonly onChange: vscode.Event<void>) {}
  get onDidChangeCodeLenses(): vscode.Event<void> {
    return this.onChange;
  }

  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    if (!codeLensEnabled() || !/_controller\.rb$/.test(doc.fileName)) {
      return [];
    }
    const index = controllerViewIndex(doc.fileName);
    if (index.size === 0) {
      return [];
    }
    const lenses: vscode.CodeLens[] = [];
    for (const { action, line } of publicActions(doc)) {
      const views = index.get(action);
      if (!views || views.length === 0) {
        continue;
      }
      const range = new vscode.Range(line, 0, line, 0);
      const title = views.length === 1 ? `→ ${path.basename(views[0])}` : `→ ビュー (${views.length})`;
      lenses.push(
        new vscode.CodeLens(range, {
          title,
          tooltip: views.map((v) => path.basename(v)).join(', '),
          command: 'railsExtention.openTargets',
          arguments: [views],
        }),
      );
    }
    return lenses;
  }
}

// ── CodeLens: ビュー → コントローラーのアクション ─────────────────────
class ViewCodeLensProvider implements vscode.CodeLensProvider {
  constructor(private readonly onChange: vscode.Event<void>) {}
  get onDidChangeCodeLenses(): vscode.Event<void> {
    return this.onChange;
  }

  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    if (!codeLensEnabled()) {
      return [];
    }
    const info = controllerForView(doc.fileName);
    if (!info) {
      return [];
    }
    const range = new vscode.Range(0, 0, 0, 0);
    return [
      new vscode.CodeLens(range, {
        title: `→ ${info.label}`,
        tooltip: `${path.basename(info.controllerFile)} の ${info.action} アクションへ`,
        command: 'railsExtention.openControllerAction',
        arguments: [info.controllerFile, info.action],
      }),
    ];
  }
}

// ── DefinitionProvider: render "..." → partial ファイル ────────────────
class RenderDefinitionProvider implements vscode.DefinitionProvider {
  provideDefinition(doc: vscode.TextDocument, position: vscode.Position): vscode.Definition | undefined {
    const line = doc.lineAt(position.line).text;
    if (!/\brender\b/.test(line)) {
      return undefined;
    }
    const stringRe = /(['"])([^'"]+)\1/g;
    let m: RegExpExecArray | null;
    while ((m = stringRe.exec(line)) !== null) {
      const start = m.index + 1;
      const end = start + m[2].length;
      if (position.character < start || position.character > end) {
        continue;
      }
      const target = resolvePartial(doc.fileName, m[2]);
      if (target) {
        return new vscode.Location(vscode.Uri.file(target), new vscode.Position(0, 0));
      }
      return undefined;
    }
    return undefined;
  }
}

// ── DefinitionProvider: xxx_path / xxx_url → routes.rb ─────────────────
class RouteDefinitionProvider implements vscode.DefinitionProvider {
  provideDefinition(doc: vscode.TextDocument, position: vscode.Position): vscode.Definition | undefined {
    const range = doc.getWordRangeAtPosition(position, /[a-zA-Z_][a-zA-Z0-9_]*_(?:path|url)\b/);
    if (!range) {
      return undefined;
    }
    const helper = doc.getText(range);
    const routesFile = findRoutesFile(doc.fileName);
    if (!routesFile) {
      return undefined;
    }
    const line = locateRouteLine(routesFile, helper);
    return new vscode.Location(vscode.Uri.file(routesFile), new vscode.Position(line, 0));
  }
}

// ── Commands ──────────────────────────────────────────────────────────
async function openTargets(targets: string[]): Promise<void> {
  if (!targets || targets.length === 0) {
    return;
  }
  let target = targets[0];
  if (targets.length > 1) {
    const items = targets.map((t) => ({ label: path.basename(t), description: t, target: t }));
    const pick = await vscode.window.showQuickPick(items, { placeHolder: '開くビューを選択' });
    if (!pick) {
      return;
    }
    target = pick.target;
  }
  const doc = await vscode.workspace.openTextDocument(target);
  await vscode.window.showTextDocument(doc);
}

async function openControllerAction(controllerFile: string, action: string): Promise<void> {
  const doc = await vscode.workspace.openTextDocument(controllerFile);
  const editor = await vscode.window.showTextDocument(doc);
  const re = new RegExp(`^\\s*def\\s+${escapeRegExp(action)}\\b`);
  for (let i = 0; i < doc.lineCount; i++) {
    if (re.test(doc.lineAt(i).text)) {
      const col = doc.lineAt(i).firstNonWhitespaceCharacterIndex;
      const pos = new vscode.Position(i, col);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
      return;
    }
  }
}

export function activate(context: vscode.ExtensionContext): void {
  // CodeLens の再計算トリガー（設定変更 / ファイル増減 / 保存）
  const emitter = new vscode.EventEmitter<void>();
  const refresh = () => emitter.fire();
  const watcher = vscode.workspace.createFileSystemWatcher('**/app/views/**');
  watcher.onDidCreate(refresh);
  watcher.onDidDelete(refresh);

  const rubySelector: vscode.DocumentSelector = { scheme: 'file', pattern: '**/*.rb' };
  const viewSelector: vscode.DocumentSelector = { scheme: 'file', pattern: '**/app/views/**/*.{erb,haml,slim,jbuilder}' };
  const refSelector: vscode.DocumentSelector = { scheme: 'file', pattern: '**/*.{rb,erb,haml,slim}' };

  context.subscriptions.push(
    watcher,
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('railsExtention.enableCodeLens')) {
        refresh();
      }
    }),
    vscode.languages.registerCodeLensProvider(rubySelector, new ControllerCodeLensProvider(emitter.event)),
    vscode.languages.registerCodeLensProvider(viewSelector, new ViewCodeLensProvider(emitter.event)),
    vscode.languages.registerDefinitionProvider(refSelector, new RenderDefinitionProvider()),
    vscode.languages.registerDefinitionProvider(refSelector, new RouteDefinitionProvider()),
    vscode.commands.registerCommand('railsExtention.openTargets', openTargets),
    vscode.commands.registerCommand('railsExtention.openControllerAction', openControllerAction),
  );
}

export function deactivate(): void {
  // no-op
}
