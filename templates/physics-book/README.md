# 物理书模板

使用同一套 Quarto 书稿预览 HTML、生成 PDF，并导出可单独编译的 LaTeX 源码。示例章节可替换为实际内容。

## 创建和预览

从 rymoux 仓库运行 `npm run new-project -- physics-book /绝对路径/空目录`，然后进入新目录。工具要求为 Quarto、XeLaTeX、latexmk、Python 3、matplotlib 和 Poppler 的 `pdftocairo`。

在书稿根目录生成两张示例图：

```sh
python3 figures/src/gaussian.py &&
xelatex -halt-on-error -interaction=nonstopmode -output-directory=figures/out figures/src/phasor.tex &&
pdftocairo -svg figures/out/phasor.pdf figures/out/phasor.svg
```

```sh
quarto preview
quarto render
```

`quarto render` 一次生成三种格式。只需其中一种时，可以单独渲染：

```sh
quarto render --to html
quarto render --to pdf
quarto render --to latex
```

生成的书在 `_book/`。LaTeX 源码及引用的 PDF 图件在 `_book/book-latex/`，进入该目录即可执行 `latexmk -xelatex physics-book.tex`。交出版社时一起交付此目录中的图件。

## 新增公式宏

只编辑 `memory/macros.tex`。使用 KaTeX、MathJax 和 LaTeX 都支持的命令，例如 `\providecommand{\dd}{\mathop{}\!\mathrm{d}}`。HTML 页面通过 `_mathjax.qmd` 引用同一文件，每个新页面添加同样的 include。PDF 和 LaTeX 在 `_quarto.yml` 中把该文件引入前导区一次。仅适用于 LaTeX 的设置放在 `preamble.tex`。

从 rymoux 仓库运行 `node --import tsx scripts/check-katex-macros.ts /绝对路径/书稿/memory/macros.tex`。增加宏时，在检查脚本中同时登记一个调用示例。

## 新增图和交叉引用

把数据图脚本或独立 TikZ 文件放入 `figures/src/`。统一样式在 `figures/style.mplstyle`，把 SVG 和 PDF 输出到 `figures/out/`。正文引用省略扩展名，例如 `![图注](/figures/out/gaussian){#fig-gaussian}`，再用 `@fig-gaussian` 引用。HTML 选用 SVG，PDF 与 LaTeX 选用 PDF。

独立 TikZ 费曼图可用以下命令保留矢量结果。

```sh
mkdir -p figures/out
xelatex -halt-on-error -interaction=nonstopmode -output-directory=figures/out figures/src/annihilation.tex &&
pdftocairo -svg figures/out/annihilation.pdf figures/out/annihilation.svg
```

使用 `tikz-feynman` 自动布局时，将第一条命令中的 `xelatex` 换成 `lualatex`。若使用 TinyTeX 且缺少宏包，先运行 `tlmgr install tikz-feynman`。对话中用 `![费曼图](figures/out/annihilation.svg)` 引用生成的图。

行内公式用 `$...$`，陈列公式用 `$$...$$`。对需要交叉引用的陈列公式加 `{#eq-名称}`，用 `@eq-名称` 引用。表格、例题块见示例章节。项目约定和术语见 `memory/`。
