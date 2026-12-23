// Sample data for local screenshots (scripts/preview.ts). Not used by the app.
import type { ConfigOption } from "../src/server/types.js";

const select = (id: string, category: string, name: string, currentValue: string, options: [string, string][]): ConfigOption =>
  ({ id, category, name, type: "select", currentValue, options: options.map(([value, label]) => ({ value, name: label })) });

export const configCache: Record<string, ConfigOption[]> = {
  google: [
    select("model", "model", "Model", "gemini-4-neon", [["gemini-4-neon", "Gemini 4 Neon"], ["gemini-4-carbon", "Gemini 4 Carbon"], ["claude-opus-5-5", "Claude Opus 5.5"]]),
    select("thought_level", "thought_level", "Thinking", "high", [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Extra"]]),
    select("mode", "mode", "Mode", "default", [["default", "Default"], ["accept-edits", "Accept edits"], ["auto", "Auto"], ["plan", "Plan"]]),
  ],
  codex: [
    select("model", "model", "模型", "gpt-6.2-sol", [["gpt-6.2-sol", "GPT-6.2-Sol"], ["gpt-6.2-astra", "GPT-6.2-Astra"]]),
    select("effort", "thought_level", "推理强度", "medium", [["low", "low"], ["medium", "medium"], ["high", "high"]]),
    select("mode", "mode", "模式", "read-only", [["read-only", "只读"], ["untrusted", "手动"], ["workspace-write", "工作区写入"]]),
  ],
  claude: [
    select("model", "model", "Model", "sonnet", [["default", "Default (recommended)"], ["opus", "Opus 5.5"], ["sonnet", "Sonnet 5.5"]]),
    select("effort", "thought_level", "Effort", "medium", [["low", "Low"], ["medium", "Medium"], ["high", "High"]]),
    select("mode", "mode", "Mode", "default", [["default", "Manual"], ["acceptEdits", "Accept edits"], ["plan", "Plan"], ["auto", "Auto"], ["bypassPermissions", "Bypass permissions"]]),
  ],
};

export const oscillator = String.raw`![示意图](figures/out/feynman.svg)

以弹簧振子为例，说明**小振动**怎样从势能得到频率。质量为 $m$ 的小球挂在劲度系数为 $k$ 的弹簧上，位移记为 $x(t)$。

**运动方程** 取平衡位置为原点，回复力为 $-kx$，牛顿第二定律给出一个二阶方程，它的频率只由 $k$ 和 $m$ 决定：
$$\ddot{x} + \omega_0^2 x = 0, \qquad \omega_0 = \sqrt{\frac{k}{m}}$$

**能量守恒** 动能与势能之和不随时间改变（$A$ 为振幅，$\varphi$ 为初相）：
$$\begin{aligned}
E &= \frac{1}{2}m\dot{x}^2 + \frac{1}{2}kx^2 \\
&= \frac{1}{2}mA^2\omega_0^2\sin^2(\omega_0 t+\varphi) + \frac{1}{2}kA^2\cos^2(\omega_0 t+\varphi) = \frac{1}{2}kA^2
\end{aligned}$$
两项各自振荡，相位相反，**总能量**恰好是常数。

| 情形 | 条件 | 频率 |
| :--- | :--- | :--- |
| **无阻尼** | $\gamma = 0$ | $\omega_0 = \sqrt{k/m}$ |
| **弱阻尼** | $\gamma \ll \omega_0$ | $\omega \approx \omega_0\left(1 - \frac{\gamma^2}{2\omega_0^2}\right)$ |

下一步可以加上周期性的外力，看共振峰怎样出现。`;

export const feynmanSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 260" font-family="Helvetica, Arial" font-size="15">
<g stroke="#4f78b8" stroke-width="2.5" fill="none"><line x1="60" y1="40" x2="190" y2="130"/><line x1="60" y1="220" x2="190" y2="130"/><line x1="330" y1="130" x2="460" y2="40"/><line x1="330" y1="130" x2="460" y2="220"/></g>
<path d="M190 130 q 10 -14 20 0 t 20 0 t 20 0 t 20 0 t 20 0 t 20 0 t 20 0" stroke="#b08a4c" stroke-width="2.5" fill="none"/>
<circle cx="190" cy="130" r="5"/><circle cx="330" cy="130" r="5"/>
<text x="40" y="30">e⁻ (p)</text><text x="40" y="248">e⁺ (p′)</text><text x="430" y="30">μ⁻ (k)</text><text x="430" y="248">μ⁺ (k′)</text><text x="245" y="112">γ* (q)</text>
</svg>`;

export const shortAnswer = "可以。图已经生成，下面按顶点逐个说明。顶点因子 $-ie\\gamma^\\mu$ 来自 $\\mathcal{L}_{\\text{int}} = -e\\bar\\psi\\gamma^\\mu\\psi A_\\mu$。";
