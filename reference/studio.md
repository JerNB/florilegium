# Collage Studio：安装与运行

## 两个地方

**工具**就是本技能：

```
scripts/compose2.py compose_gen.py story.py     渲染函数库
scripts/studio/engine.py                        排版 JSON → 成品；开头的 docstring 是排版字段的说明
scripts/studio/server.py  static/               画布（本地服务器 + 浏览器编辑器）
```

**工作区**是用户自己的文件夹，默认 `~/Documents/Florilegium`：

```
src/      用户的照片和素材（画布里上传的也存这里）
gen/      Codex 生成的素材          ext/  找来的图（附 CREDITS.md）   ext/covers/  专辑封面
layouts/  排版文件 <name>.json，唯一的事实来源（.history/ 自动备份）
out/      渲染出的成品              .cache/  预览缓存
```

选工作区的顺序：命令行 `--workspace DIR` → 环境变量 `FLORILEGIUM_HOME` → `~/Documents/Florilegium`。文件夹不存在时会自动建好子目录。

上传规则：用户在画布「素材」标签里上传的照片（或直接拖到画布上的文件）存进工作区的 `src/`。同名不覆盖，自动加 `_2`；长边超过 4000 px 会缩小；带透明的 PNG 当作抠图。

## 在工作区里启动画布

在工作区写 `.claude/launch.json`，指向本技能里的服务器（`<SKILL>` 换成本技能目录的绝对路径）：

```json
{"version":"0.0.1","configurations":[{"name":"collage-studio","runtimeExecutable":"python","runtimeArgs":["<SKILL>/scripts/studio/server.py","8765","--workspace","."],"port":8765}]}
```

依赖：Python 3 + Pillow + numpy（`pip install pillow numpy`）。

## 开发这个技能

正本是 GitHub 仓库 `JerNB/florilegium`，结构和本技能目录一样，另有 `examples/`（只含 Codex 生成的素材和两张纯生成的排版，可以当演示工作区：`--workspace examples`）。在仓库里改完代码或规则，验证后再同步到已安装的技能目录。

## 运行

- **画布：** `preview_start` 名字填 `collage-studio`，会在侧栏打开；用 `?layout=<name>` 直接打开某一张。
- **出图：** `python <SKILL>/scripts/studio/engine.py --workspace <工作区> <name>`，结果写到工作区的 `out/studio_<name>.jpg`。有 `slot` 的排版会另外写一张 `_preview.jpg`。
- **改了 `server.py` 或 `engine.py`：** 必须重启服务（先 `preview_stop` 再 `preview_start`）。只改 `static/` 下的文件，刷新页面就够了。

## 编辑器约定

- 排版文件的字段说明写在 `scripts/studio/engine.py` 开头的 docstring 里，以那里为准。
- 编辑器每 2 秒检查一次文件修改时间，文件一变就自动重新载入。所以 Claude 直接改 JSON，用户的画布会跟着变。用户在画布上的改动会在 500 ms 后自动保存。
- 测试画布时如果要改用户的排版：先复制一份备份，测完把备份覆盖回去，再核对 `elements` 是否完全一致。
