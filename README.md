# Rails Extention

Rails の規約に基づいて、コントローラー・ビュー・partial・ルーティングの間を素早く行き来する VSCode 拡張。

RubyMine のガタージャンプに近い操作感を、CodeLens と Go to Definition で実現する。

## 機能

| 機能 | UI | 例 |
|------|-----|----|
| アクション → ビュー | CodeLens（`def` 行の上に `→ show.html.erb`） | `articles_controller.rb#show` → `app/views/articles/show.html.erb` |
| ビュー → アクション | CodeLens（ファイル先頭に `→ articles#show`） | `app/views/articles/show.html.erb` → コントローラーの `def show` |
| render → partial | Go to Definition（`Cmd/Ctrl+Click` or `F12`） | `render "form"` / `render "shared/foo"` → `_form.html.erb` |
| パスヘルパー → routes | Go to Definition | `articles_path` → `config/routes.rb` の該当行 |
| コールバック → メソッド | Go to Definition | `before_action :set_article` → `def set_article`（同一ファイル → ApplicationController → concerns を探索） |

- **アクション↔ビュー** は対応するビューが実在するときだけ CodeLens を表示する（存在しないアクションには出ない）。
- 複数フォーマット（`.html.erb` と `.turbo_stream.erb` など）があれば、クリック時に選択候補を出す。
- パス解決はワークスペースのルートに依存しない。ファイルパス中の `app/controllers` / `app/views` を起点に解決するので、Rails アプリがサブディレクトリ（例: `rails/`）にあっても動作する。

## インストール

「インストール」には目的別に 3 通りある。

| 方法 | 何のため | 残るか |
|------|---------|--------|
| `F5`（Run Extension） | 開発中の動作確認 | ❌ デバッグ用の別ウィンドウだけ。閉じると消える |
| `.vsix` を作って install | 普段使いに常駐させる | ✅ 通常の拡張として残る |
| 拡張フォルダにシンボリックリンク | 開発しながら常駐 | ✅ コード変更が即反映（要リロード） |

### 普段使いに入れる（`.vsix`）

```bash
npm install
npm run compile
npx @vscode/vsce package --allow-missing-repository   # rails-extention-<version>.vsix を生成
code --install-extension rails-extention-0.0.1.vsix
```

インストール後、VSCode を再読み込みする（`Cmd+Shift+P` → `Developer: Reload Window`）。

`code` コマンドが無い場合は、拡張パネル（`Cmd+Shift+X`）右上の `…` → **Install from VSIX...** で `.vsix` を選んでも同じ。
（`code` を入れるには VSCode で `Cmd+Shift+P` → `Shell Command: Install 'code' command in PATH`）

インストール確認:

```bash
code --list-extensions | grep rails-extention   # hazm.rails-extention が出れば OK
```

## 開発

```bash
npm install
npm run compile      # もしくは npm run watch（変更を自動コンパイル）
```

VSCode でこのフォルダを開き、`F5`（Run Extension）を押すと、拡張が読み込まれた新しい VSCode ウィンドウ（Extension Development Host）が起動する。そこで Rails プロジェクトを開いて動作を確認できる。頻繁に直すなら、毎回パッケージし直すより `F5` の方が速い（保存 → リロードで反映）。

### `conventions.ts` の単体確認

`src/conventions.ts` は `fs`/`path` のみに依存し vscode を import しないため、Node で直接呼んで検証できる。

```bash
node -e 'const c=require("./out/conventions.js"); console.log(c.controllerViewIndex("/path/to/app/controllers/foo_controller.rb"))'
```

## 更新（コードを直したあと）

```bash
npm run compile
npx @vscode/vsce package --allow-missing-repository
code --install-extension rails-extention-0.0.1.vsix
# VSCode をリロード（Developer: Reload Window）
```

## アンインストール

```bash
code --uninstall-extension hazm.rails-extention
```

## 設定

| キー | 既定値 | 説明 |
|------|--------|------|
| `railsExtention.enableCodeLens` | `true` | アクション↔ビューの CodeLens の表示/非表示 |

## 既知の制限（v1）

- `render template:` / `render layout:` は partial（`_` 始まり）として解決するため、対象が見つからないことがある。
- パスヘルパー → routes は規約からの**ベストエフォート**探索。`resources` / `resource` / `as: :name` を手掛かりにするため、複雑なネストやカスタムルートでは `routes.rb` 先頭に飛ぶことがある。
- ビュー → アクションは partial（`_` 始まり）やメーラービューには表示しない。
- コールバック → メソッドは `before_action` などの **行**に対して動く（`only: %i[show edit]` のアクション名や `rescue_from ..., with: :handle` の `:handle` も可）。探索範囲は「同一ファイル → `ApplicationController` → `controllers/concerns/`」。任意の親クラスや `include` したモジュールは追わない。モデルのコールバック（`before_save :foo` 等）は同一ファイル内のみ解決する。

## ライセンス

MIT
