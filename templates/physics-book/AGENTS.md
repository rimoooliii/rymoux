# 项目说明

这是一个 Quarto 物理书项目。长期记忆保存在本文件和 `memory/`。

- 用户的明确指令在其声明的范围内优先于长期约定，再考虑会话历史和模型推断。
- 如果用户的指令覆盖了约定，照做并说明差异。如果差异会留在书稿里，询问是否登记为限定范围的例外。
- 修改 `memory/` 先取得用户同意。经同意修改后，在 `memory/decisions.md` 记录日期、改动和原因，再按项目流程提交。发现冲突时请用户决定。
- 写作前查阅 `memory/notation.md` 和 `memory/style.md`，新增术语前查 `memory/glossary.md`，章节安排见 `memory/outline.md`。
- 正文在 `chapters/`，公式编号和交叉引用用 Quarto 的 `{#eq-名称}` 与 `@eq-名称`。对话公式用 `$...$` 和 `$$...$$`。
- 宏只定义在 `memory/macros.tex`，保持 KaTeX、MathJax 和 LaTeX 兼容。仅用于 LaTeX 的设置放在 `preamble.tex`。
- 书里用的图放在引用它的那一章旁边的同名文件夹，例如 `chapters/01-gaussian/`：成品一份 SVG（HTML 用）、一份 PDF（PDF 和 LaTeX 用），连同生成它的脚本或 TikZ 源文件。用户指定了别的位置就照用户的。其他文件夹名（如 `figures/`）留给用户，不要自己新建。
- 作图和试稿先在会话文件夹里做，定稿要进书时再复制到章节旁边。正文不要直接引用 `rymoux-files/` 里的文件：那里不进 Git，也会随会话移动或删除。
- 进书的图和长期要用的资料都登记在 `memory/index.md`，增加、改名、删除时随手更新，这一项不用先征得同意。资料原件放 `rymoux-files/shared/`。找图、找资料先看这个索引。
- 常用渲染和出图命令见 README。
- 对话中的作图要求由 Rymoux 的客户端提示词提供（项目开关“学术写作要求”），这里不再重复。
