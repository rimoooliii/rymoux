# 项目说明

这是一个 Quarto 物理书项目。长期记忆保存在本文件和 `memory/`。

- 用户的明确指令在其声明的范围内优先于长期约定，再考虑会话历史和模型推断。
- 如果用户的指令覆盖了约定，照做并说明差异。如果差异会留在书稿里，询问是否登记为限定范围的例外。
- 修改 `memory/` 先取得用户同意。经同意修改后，在 `memory/decisions.md` 记录日期、改动和原因，再按项目流程提交。发现冲突时请用户决定。
- 写作前查阅 `memory/notation.md` 和 `memory/style.md`，新增术语前查 `memory/glossary.md`，章节安排见 `memory/outline.md`。
- 正文在 `chapters/`，公式编号和交叉引用用 Quarto 的 `{#eq-名称}` 与 `@eq-名称`。对话公式用 `$...$` 和 `$$...$$`。
- 宏只定义在 `memory/macros.tex`，保持 KaTeX、MathJax 和 LaTeX 兼容。仅用于 LaTeX 的设置放在 `preamble.tex`。
- 图片从 `figures/src/` 生成到 `figures/out/`。聊天和 HTML 用 SVG，PDF 和 LaTeX 用 PDF。附件属临时文件，长期材料移到 `references/` 并登记。
- 常用渲染和出图命令见 README。
- 对话中的作图要求由 Rymoux 的客户端提示词提供（项目开关“学术写作要求”），这里不再重复。
