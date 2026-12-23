import { RenderMarkdown } from "../Message.js";

const sample = String.raw`# 一维量子谐振子

**正则量子化。** 在 $[x,p]=i\hbar$ 下，哈密顿量 $H=p^2/(2m)+m\omega^2x^2/2$ 可用升降算符表示。令 $\ell=\sqrt{\hbar/(m\omega)}$，两种表示的对应关系为

$$
\begin{aligned}
a &= \frac{1}{\sqrt 2}(x/\ell+i\ell p/\hbar),\quad [a,a^\dagger]=1,\\
H &= \hbar\omega(a^\dagger a+\tfrac12),\qquad E_n=\hbar\omega(n+\tfrac12).
\end{aligned}\tag{1}
$$

## 基态与矩阵元

在 $\{|0\rangle,|1\rangle\}$ 子空间，位置算符的投影为

$$
x_{01}=\frac{\ell}{\sqrt{2}}\begin{pmatrix}0&1\\1&0\end{pmatrix}.
$$

| 状态 | 能量 | 均方位移 |
| --- | --- | --- |
| 基态 | $\hbar\omega/2$ | $\ell^2/2$ |
| 第一激发态 | $3\hbar\omega/2$ | $3\ell^2/2$ |

### 计算约定

- 归一化为 $\langle n|n\rangle=1$。
- 矩阵元按照从低到高的能级排序。

> 截断后的矩阵只描述投影子空间，不能据此推导全空间的对易关系。

\`\`\`python
def energy(n, hbar, omega):
    return hbar * omega * (n + 0.5)
\`\`\``.replaceAll("\\`", "`");

export function TypographyPreview() {
  return <main className="typography-preview" aria-label="正文字体样张">
    {["light", "dark"].map((theme) => <section key={theme} className="typography-pair" data-appearance={theme}>
      {["book", "interface"].map((style) => <article key={style} data-typography={style}>
        <header>{theme === "light" ? "浅色" : "深色"} · {style === "book" ? "书籍风" : "界面风"}</header>
        <div className="markdown"><RenderMarkdown text={sample} /></div>
      </article>)}
    </section>)}
  </main>;
}
