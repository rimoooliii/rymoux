能量$E$为
<!-- CASE -->
价格是 $5 和 $10
<!-- CASE -->
行内 \(\hat H\psi=E\psi\)，行间 \[\int_0^\infty e^{-x^2}\,dx=\frac{\sqrt\pi}{2}\]
<!-- CASE -->
$$
\begin{aligned}
p &= mv \\
E &= \frac{p^2}{2m}
\end{aligned}\tag{2.1}
$$
<!-- CASE -->
$$
A=\begin{pmatrix}1&0\\0&-1\end{pmatrix},\qquad
\bra{\psi}A\ket{\psi}=\braket{\psi|\phi}
$$
<!-- CASE -->
行内代码：`$x$` 和 `\(x\)`。

```text
$x$
\(x\)
```
<!-- CASE -->
反斜杠转义的美元符号：\$。
<!-- CASE -->
未知命令 $\dv{f}{x}$ 后面的文字仍应显示。
<!-- CASE -->
| 量 | 表达式 |
| --- | --- |
| 归一化 | $\int p(x)\,dx=1$ |

$$
S=\alpha_1+\alpha_2+\alpha_3+\alpha_4+\alpha_5+\alpha_6+\alpha_7+\alpha_8+\alpha_9+\alpha_{10}+\alpha_{11}+\alpha_{12}+\alpha_{13}+\alpha_{14}+\alpha_{15}+\alpha_{16}+\alpha_{17}+\alpha_{18}+\alpha_{19}+\alpha_{20}
$$
<!-- CASE -->
消息 A 定义局部宏 $\gdef\foo{X}\foo$。
<!-- CASE -->
消息 B 中 $\foo$ 未定义。
<!-- CASE -->
对一维谐振子，哈密顿量为 $H=p^2/(2m)+m\omega^2x^2/2$。将其写成平方项并定义无量纲算符
$$
a=\sqrt{\frac{m\omega}{2\hbar}}\left(x+\frac{ip}{m\omega}\right),\qquad
a^\dagger=\sqrt{\frac{m\omega}{2\hbar}}\left(x-\frac{ip}{m\omega}\right).
$$
由 $[x,p]=i\hbar$ 得
$$
[a,a^\dagger]=\frac{m\omega}{2\hbar}
\left(-\frac{i}{m\omega}[x,p]+\frac{i}{m\omega}[p,x]\right)=1.
$$
按顺序展开乘积，交叉项为 $i[x,p]/(m\omega)=-\hbar/(m\omega)$，因此
$$
a^\dagger a=\frac{H}{\hbar\omega}-\frac12,\qquad
H=\hbar\omega\left(a^\dagger a+\frac12\right).
$$
对归一化基态 $a\ket{0}=0$，所以 $E_0=\hbar\omega/2$。利用 $[H,a^\dagger]=\hbar\omega a^\dagger$，每施加一次升算符就增加 $\hbar\omega$，得到 $E_n=\hbar\omega(n+\tfrac12)$。
<!-- CASE -->
下表对比自由电子、近自由电子与**紧束缚近似（LCAO）**下的能带特点。

| 比较维度 | 自由电子 / 近自由电子近似 | 紧束缚近似（LCAO） |
| --- | --- | --- |
| 物理前提与适用体系 | 周期势远小于动能，以平面波 $|\mathbf{k}+\mathbf{G}\rangle$ 为基底微扰展开 | 用局域原子轨道展开，适用于共价晶体与过渡金属 |
| 波函数与局域性 | $u_{n\mathbf{k}}(\mathbf r)$ 近似常值，电子高度离域 | $\psi_{n\mathbf{k}}(\mathbf r)\approx\frac{1}{\sqrt{N}}\sum_{\mathbf R} e^{i\mathbf k\cdot\mathbf R}\phi(\mathbf r-\mathbf R)$ |
| 色散关系 $E_n(\mathbf{k})$ | 自由电子极限为抛物线折叠 $E(\mathbf{k})=\frac{\hbar^2|\mathbf{k}+\mathbf{G}|^2}{2m}$ | 跃迁积分决定色散，例如 $E(k)=\epsilon_0-2t\cos(ka)$ |
| 带宽与带隙特征 | 弱势下带隙远小于带宽 $2|V_{\mathbf G}|$ | 轨道重叠越小，能带越窄 |

窄栏内的条件仍应完整排版，例如 $\Lambda_{\mathrm{QCD}}\ll M_Z\ll M_{\mathrm{Pl}}$。
