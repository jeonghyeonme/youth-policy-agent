"""논문 배경 그림: 정책 3,999건이 한 사람의 조건으로 몇 건까지 줄어드는가.

수치 출처는 docs/paper/figures/README.md. 실행: py docs/paper/figures/make_funnel.py
"""
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

plt.rcParams["font.family"] = "Malgun Gothic"
plt.rcParams["axes.unicode_minus"] = False

# (단계 이름, 건수). 1~7은 정책 DB 집계(SQL), 8~9는 배포 화면 응답(log/053)
STAGES = [
    ("전체 정책", 3999),
    ("마포구", 817),
    ("26세", 785),
    ("미취업자", 686),
    ("신청 가능", 243),
    ("중복 제거", 238),
    ("일자리 분야", 61),
    ("세부 분류·키워드", 42),
    ("판정 대상(상위)", 5),
]
SQL_ROWS = 7  # 이 줄 위는 DB 집계, 아래는 앱 응답
BAR = "#555555"  # 흑백 인쇄: 회색 한 톤
INK = "#000000"
MUTED = "#555555"
MM = 1 / 25.4
FONT = 8  # pt, 실제 인쇄 크기(81.5 x 45 mm)

out = Path(__file__).with_name("fig1-policy-funnel")
labels = [s for s, _ in STAGES]
values = [v for _, v in STAGES]

fig, ax = plt.subplots(figsize=(81.5 * MM, 45 * MM))
y = range(len(STAGES))
ax.barh(y, values, height=0.6, color=BAR, linewidth=0)
ax.set_yticks(list(y), labels, fontsize=FONT, color=INK)
ax.invert_yaxis()
for i, v in enumerate(values):
    bold = i in (0, 7, 8)
    ax.text(v + 60, i, f"{v:,}", va="center", ha="left", fontsize=FONT, color=INK, fontweight="bold" if bold else "normal")
ax.axhline(SQL_ROWS - 0.5, color=MUTED, linewidth=0.6, linestyle=(0, (2, 2)))
ax.text(4700, SQL_ROWS - 0.62, "DB 집계", ha="right", va="bottom", fontsize=6.5, color=MUTED)
ax.text(4700, SQL_ROWS - 0.38, "앱 응답", ha="right", va="top", fontsize=6.5, color=MUTED)

ax.set_xlim(0, 4700)
ax.xaxis.set_visible(False)
for side in ("top", "right", "bottom"):
    ax.spines[side].set_visible(False)
ax.spines["left"].set_color("#888888")
ax.tick_params(axis="y", length=0, pad=2)
fig.subplots_adjust(left=0.30, right=0.99, top=0.99, bottom=0.01)
fig.savefig(out.with_suffix(".png"), dpi=600)
fig.savefig(out.with_suffix(".svg"))
print(out.with_suffix(".png"))
