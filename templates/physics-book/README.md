# 物理书模板

使用同一套 Quarto 书稿预览 HTML、生成 PDF，并导出可单独编译的 LaTeX 源码。示例章节可替换为实际内容。

## 创建和预览

从 rymoux 仓库运行 `npm run new-project -- physics-book /绝对路径/空目录`，然后进入新目录。需要 Quarto 和 XeLaTeX。两张示例图已经生成好，可以直接预览；重新生成图时另需 Python 3 和 matplotlib，或 TeX 自带的 `dvisvgm`。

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

图跟着章节走：第 1 章的图放在 `chapters/01-gaussian/`，里面有源文件（Python 脚本或独立的 TikZ 文件）和成品（一份 SVG、一份 PDF）。成品也提交进 Git，换一台电脑不用先重新生成。没有统一的 `figures/` 文件夹，这个名字留给你自己用。

正文引用时写从项目开始的路径，省略扩展名，例如 `![图注](/chapters/01-gaussian/gaussian){#fig-gaussian}`，再用 `@fig-gaussian` 引用。HTML 选用 SVG，PDF 与 LaTeX 选用 PDF。每张图在 `memory/index.md` 登记一行：用在哪里、源文件、来自哪个会话。

数据图用 `memory/plot.mplstyle` 的统一样式：

```sh
python3 chapters/01-gaussian/gaussian.py
```

TikZ 图在所在的文件夹里生成两种成品：

```sh
cd chapters/02-observables &&
xelatex -halt-on-error -interaction=nonstopmode phasor.tex &&
xelatex -halt-on-error -interaction=nonstopmode -no-pdf '\def\pgfsysdriver{pgfsys-dvisvgm.def}\input{phasor}' &&
dvisvgm --no-fonts phasor.xdv &&
rm phasor.aux phasor.log phasor.xdv
```

第三行里的 `\pgfsysdriver` 不能省，否则 SVG 里的线条会丢、文字会叠在一起。用 `tikz-feynman` 自动布局的费曼图要用 `lualatex` 生成 PDF，再用 Poppler 的 `pdftocairo -svg 文件名.pdf 文件名.svg` 转成 SVG。TinyTeX 缺少宏包时，先运行 `tlmgr install tikz-feynman`。

讲义、论文等资料的原件放 `rymoux-files/shared/`，每个会话都能找到，也在索引里登记。这个文件夹不进 Git，要长期保存的请自己备份。

行内公式用 `$...$`，陈列公式用 `$$...$$`。对需要交叉引用的陈列公式加 `{#eq-名称}`，用 `@eq-名称` 引用。表格、例题块见示例章节。项目约定和术语见 `memory/`。
