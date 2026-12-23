from math import exp, pi, sqrt
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt


def main():
    figures = Path(__file__).resolve().parents[1]
    out = figures / "out"
    out.mkdir(exist_ok=True)
    positions = [i / 80 for i in range(-320, 321)]

    with plt.style.context(figures / "style.mplstyle"):
        fig, ax = plt.subplots(layout="constrained")
        for sigma, color in [(0.8, "#255daf"), (1.4, "#a44330")]:
            density = [
                exp(-0.5 * (position / sigma) ** 2) / (sqrt(2 * pi) * sigma)
                for position in positions
            ]
            ax.plot(positions, density, color=color, label=rf"$\sigma={sigma}$")
        ax.set(xlabel="$x$", ylabel=r"$p_\sigma(x)$", xlim=(-4, 4), ylim=(0, 0.55))
        ax.legend(loc="upper right")
        for extension in ("svg", "pdf"):
            fig.savefig(out / f"gaussian.{extension}")
        plt.close(fig)


if __name__ == "__main__":
    main()
