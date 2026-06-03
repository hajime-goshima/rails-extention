import * as fs from 'fs';
import * as path from 'path';

/**
 * Rails の規約に基づくパス解決ロジック。
 *
 * ワークスペースのルートには依存しない。ファイルパス中の `app/controllers`
 * または `app/views` セグメントを探し、そこを起点に相対解決する。
 * これにより hawkeye のように Rails アプリがサブディレクトリ(`rails/`)に
 * ある構成でも、通常のルート直下構成でも同じように動作する。
 */

/** ビューファイルとして扱う拡張子（`<action>.<format>.<handler>` の handler 部分） */
const VIEW_HANDLERS = ['erb', 'haml', 'slim', 'jbuilder', 'rabl', 'builder', 'ruby'];

export interface AppLocation {
  /** `app` ディレクトリの絶対パス */
  appDir: string;
  /** 'controllers' | 'views' */
  kind: 'controllers' | 'views';
  /** `app/<kind>/` 以降の相対パス */
  rel: string;
}

/** ファイルが app/controllers か app/views の配下にあれば、その位置情報を返す。 */
export function locateInApp(file: string): AppLocation | null {
  const parts = path.normalize(file).split(path.sep);
  for (let i = parts.length - 1; i >= 1; i--) {
    if (parts[i - 1] === 'app' && (parts[i] === 'controllers' || parts[i] === 'views')) {
      return {
        appDir: parts.slice(0, i).join(path.sep),
        kind: parts[i] as 'controllers' | 'views',
        rel: parts.slice(i + 1).join(path.sep),
      };
    }
  }
  return null;
}

/** ビューファイル名 `show.html.erb` がビューとして妥当か（ハンドラ拡張子を持つか）。 */
function isViewFile(name: string): boolean {
  const handler = name.split('.').pop();
  return handler !== undefined && VIEW_HANDLERS.includes(handler);
}

/**
 * コントローラーファイルについて、`action 名 -> 対応ビューファイル群` の対応表を返す。
 * `app/views/<resource>/<action>.*` を 1 回の readdir で走査する。
 */
export function controllerViewIndex(controllerFile: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const loc = locateInApp(controllerFile);
  if (!loc || loc.kind !== 'controllers') {
    return map;
  }
  const stripped = loc.rel.replace(/\.rb$/, '');
  if (!stripped.endsWith('_controller')) {
    return map;
  }
  const resourcePath = stripped.replace(/_controller$/, '');
  const viewDir = path.join(loc.appDir, 'views', resourcePath);

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(viewDir, { withFileTypes: true });
  } catch {
    return map;
  }
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('_') || !isViewFile(entry.name)) {
      continue;
    }
    const action = entry.name.split('.')[0];
    const list = map.get(action) ?? [];
    list.push(path.join(viewDir, entry.name));
    map.set(action, list);
  }
  return map;
}

/** ビューファイルから、対応するコントローラーファイルとアクション名を求める。 */
export function controllerForView(viewFile: string): { controllerFile: string; action: string; label: string } | null {
  const loc = locateInApp(viewFile);
  if (!loc || loc.kind !== 'views') {
    return null;
  }
  const relParts = loc.rel.split(path.sep);
  const fileName = relParts.pop();
  if (!fileName || fileName.startsWith('_') || !isViewFile(fileName)) {
    // partial や非ビューはアクションに対応しない
    return null;
  }
  const action = fileName.split('.')[0];
  const dir = relParts.join(path.sep);
  if (!dir) {
    return null;
  }
  const controllerFile = path.join(loc.appDir, 'controllers', `${dir}_controller.rb`);
  if (!fs.existsSync(controllerFile)) {
    return null;
  }
  return { controllerFile, action, label: `${dir}#${action}` };
}

/** ディレクトリ内で `_<name>.<...>` のような partial ファイルを探す。 */
function findPartialInDir(dir: string, name: string): string | null {
  const target = `_${name}`;
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const found = entries.find((e) => e.split('.')[0] === target && isViewFile(e));
  return found ? path.join(dir, found) : null;
}

/**
 * `render` の引数文字列から partial ファイルの絶対パスを解決する。
 * - "shared/foo"  -> app/views/shared/_foo.*
 * - "foo"         -> 現在のビューと同じディレクトリ（コントローラーからは resource ディレクトリ）の _foo.*
 */
export function resolvePartial(currentFile: string, ref: string): string | null {
  const loc = locateInApp(currentFile);
  if (!loc) {
    return null;
  }
  const viewsRoot = path.join(loc.appDir, 'views');

  if (ref.includes('/')) {
    const idx = ref.lastIndexOf('/');
    const baseDir = path.join(viewsRoot, ref.slice(0, idx));
    return findPartialInDir(baseDir, ref.slice(idx + 1));
  }

  // スラッシュなし: 呼び出し元と同じディレクトリを基準にする
  let relDir: string;
  if (loc.kind === 'views') {
    relDir = path.dirname(loc.rel);
  } else {
    relDir = loc.rel.replace(/\.rb$/, '').replace(/_controller$/, '');
  }
  return findPartialInDir(path.join(viewsRoot, relDir), ref);
}

/** 現在のファイルから config/routes.rb の絶対パスを求める。 */
export function findRoutesFile(currentFile: string): string | null {
  const loc = locateInApp(currentFile);
  if (!loc) {
    return null;
  }
  // appDir は `<railsRoot>/app` なので、その親が Rails ルート
  const railsRoot = path.dirname(loc.appDir);
  const routes = path.join(railsRoot, 'config', 'routes.rb');
  return fs.existsSync(routes) ? routes : null;
}

/** パスヘルパー名から、routes.rb 検索用の候補リソース名を生成する（ベストエフォート）。 */
export function routeCandidates(helper: string): string[] {
  let core = helper.replace(/_(path|url)$/, '');
  core = core.replace(/^(new|edit)_/, '');
  const set = new Set<string>();
  const add = (s: string) => {
    if (s) {
      set.add(s);
    }
  };
  add(core);
  add(`${core}s`);
  add(core.replace(/y$/, 'ies'));
  if (core.endsWith('s')) {
    add(core.slice(0, -1));
  }
  return [...set];
}

/**
 * routes.rb 内でパスヘルパーに対応する行番号をベストエフォートで探す。
 * 見つからなければ 0（ファイル先頭）を返す。
 */
export function locateRouteLine(routesFile: string, helper: string): number {
  let lines: string[];
  try {
    lines = fs.readFileSync(routesFile, 'utf8').split('\n');
  } catch {
    return 0;
  }
  const candidates = routeCandidates(helper);

  // 1) `as: :name` の明示指定を最優先
  for (let i = 0; i < lines.length; i++) {
    for (const c of candidates) {
      if (new RegExp(`\\bas:\\s*:${c}\\b`).test(lines[i])) {
        return i;
      }
    }
  }
  // 2) resources / resource 宣言
  for (let i = 0; i < lines.length; i++) {
    for (const c of candidates) {
      if (new RegExp(`\\bres(ources|ource)\\b[^\\n]*?:${c}\\b`).test(lines[i])) {
        return i;
      }
    }
  }
  return 0;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** テキスト中で `def <name>` の定義行（0 始まり）を探す。見つからなければ null。 */
export function findDefLine(text: string, name: string): number | null {
  const lines = text.split('\n');
  // 末尾の `?`/`!` も名前の一部。後続が識別子文字でないことを保証する。
  const re = new RegExp(`^\\s*def\\s+${escapeRe(name)}(?![A-Za-z0-9_!?])`);
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) {
      return i;
    }
  }
  return null;
}

/** ファイルを読み、`def <name>` の定義行を探す。 */
export function findDefLineInFile(file: string, name: string): number | null {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  return findDefLine(text, name);
}

function collectRubyFiles(dir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectRubyFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.rb')) {
      out.push(full);
    }
  }
}

/**
 * コントローラーのコールバック(`before_action` 等)が参照しうるメソッドの
 * 探索対象ファイル群を返す（現在ファイルは除く）。
 * 現状は ApplicationController と controllers/concerns/ を対象にする。
 */
export function controllerScopeFiles(currentFile: string): string[] {
  const loc = locateInApp(currentFile);
  if (!loc || loc.kind !== 'controllers') {
    return [];
  }
  const ctrlRoot = path.join(loc.appDir, 'controllers');
  const files: string[] = [];
  const appController = path.join(ctrlRoot, 'application_controller.rb');
  if (fs.existsSync(appController)) {
    files.push(appController);
  }
  collectRubyFiles(path.join(ctrlRoot, 'concerns'), files);

  const current = path.normalize(currentFile);
  return files.filter((f) => path.normalize(f) !== current);
}
