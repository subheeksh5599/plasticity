#!/usr/bin/env python3
"""Re-letter the landing's UI-card artwork for Plasticity.

Each card is HTML rendered by headless Chrome at the art's own size and pixel
ratio, in the landing's own fonts. Cards drawn over a backdrop keep the original
image (grid, stickers) and cover only the old card's text. Every figure is a
constant of the design (61 inputs, 64 and 32 hidden units, base fee 30 bps, step 1, margin 60).

python3 scripts/site/art.py <source landing>/assets/img   -> scripts/site/art-out/*.png
"""
import subprocess, sys, tempfile
from pathlib import Path

SRC = Path(sys.argv[1]).expanduser()  # the source landing's assets/img
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "scripts/site/art-out"
FONTS = (ROOT / "scripts/site/fonts").as_uri()
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

BASE = f"""
@font-face{{font-family:m;src:url({FONTS}/geist-mono-400.woff2)}}
@font-face{{font-family:b;src:url({FONTS}/geist-400.woff2)}}
@font-face{{font-family:bk;src:url({FONTS}/geist-500.woff2)}}
*{{box-sizing:border-box;margin:0;padding:0}}
html,body{{background:transparent;overflow:hidden}}
.card{{position:absolute;background:#191919;color:#e8e8e8;font-family:m;overflow:hidden}}
.mono{{font-family:m}} .body{{font-family:b}}
.mut{{color:#8c8c8c}} .dim{{color:#5f5f5f}}
.chip{{display:inline-block;background:#2c2c2c;color:#bdbdbd;border-radius:4px;padding:1px 6px;font-family:m}}
.bar{{height:5px;border-radius:3px;background:#333}}
.bar i{{display:block;height:100%;border-radius:3px;background:#6b6bf2}}
.rule{{height:1px;background:#2a2a2a}}
"""

# name: (css width, css height, device scale, backdrop?, html)
CARDS = {
    "img-040.png": (254, 199, 4, False, """
<div class="card" style="inset:0;border-radius:12px;border:1px solid #1d1d1d;padding:18px 18px">
 <div style="font-size:13px">Learning step</div>
 <div style="margin-top:10px;display:flex;align-items:center;gap:8px"><span class="body" style="font-size:30px;letter-spacing:-1px">&plusmn;1</span><span class="chip" style="font-size:10px">per weight</span></div>
 <div class="rule" style="margin:14px 0 12px"></div>
 <div class="mut" style="font-size:10px;line-height:17px">Runs on every settle that misses<br>the margin. Nobody signs it.<br>Every step emits the weights,<br>before and after.</div>
</div>"""),
    "img-043.png": (254, 199, 1, False, """
<div class="card" style="inset:0;border-radius:10px;padding:18px">
 <div class="mut" style="font-size:12px">Base fee</div>
 <div class="body" style="position:absolute;left:18px;bottom:22px;font-size:40px;letter-spacing:-1px;color:#d9d9d9">30 bps</div>
</div>"""),
    "img-044.png": (254, 199, 1, False, """
<div class="card" style="inset:0;border-radius:10px;padding:18px">
 <div class="mut" style="font-size:12px">Margin</div>
 <div style="margin-top:22px;display:flex;align-items:center;gap:10px"><span class="body" style="font-size:40px;letter-spacing:-1px;color:#d9d9d9">60</span><span class="chip" style="font-size:11px;padding:3px 8px">learn</span></div>
 <div class="mut" style="font-size:11px;margin-top:12px">learn when a label is missed by 60</div>
</div>"""),
    "img-046.png": (344, 282, 4, False, """
<div class="card" style="inset:0;border-radius:14px;border:1px solid #2c2c2c">
 <div class="body" style="font-size:19px;padding:22px 24px 18px;color:#d0d0d0">Network shape</div>
 <div class="rule"></div>
 <div style="padding:16px 24px;display:grid;gap:12px;font-size:12px">
  <div style="display:flex;align-items:center;gap:14px"><span class="chip" style="font-size:12px;padding:6px 10px;min-width:52px;text-align:center">61</span><span class="mut">input bits</span></div>
  <div style="display:flex;align-items:center;gap:14px"><span class="chip" style="font-size:12px;padding:6px 10px;min-width:52px;text-align:center">64</span><span class="mut">hidden units</span></div>
  <div style="display:flex;align-items:center;gap:14px"><span class="chip" style="font-size:12px;padding:6px 10px;min-width:52px;text-align:center">1</span><span class="mut">score, sets the fee</span></div>
 </div>
</div>"""),
    "img-047.png": (426, 459, 4, False, """
<div class="card" style="inset:0;border-radius:15px;border:1px solid #1d1d1d">
 <div style="display:flex;align-items:center;gap:10px;padding:14px 16px;font-size:9px;color:#d9ff4a;border-bottom:1px solid #262626"><span style="font-size:12px">&#9670;</span>plasticity-pool</div>
 <div style="display:flex;gap:16px;padding:10px 16px 0 52px;font-size:9px"><span style="color:#e8e8e8;border-bottom:1px solid #e8e8e8;padding-bottom:6px">lib.rs</span><span class="dim">net.rs</span></div>
 <pre class="mono" style="font-size:9.5px;line-height:16px;color:#bdbdbd;padding:16px 16px 0 52px;white-space:pre">
<span class="dim">// swap: inputs read from state</span>
let x = encode(&amp;inputs);
let (h1, h2) = forward(x);
let s = net.score(h2);
let fee = fee_bps(s);

<span class="dim">// settle: anyone, 60 ledgers later</span>
let pnl = pool_result(&amp;trade, oracle);
let label = if pnl &lt; 0 { 1 } else { -1 };
net.learn(trade.h2, label);
</pre>
</div>"""),
    "img-050.png": (233, 164, 1, False, """
<div class="card" style="inset:0;border-radius:10px;padding:16px 18px">
 <div class="mut" style="font-size:12px">Hidden units</div>
 <div class="body" style="position:absolute;left:18px;bottom:22px;font-size:40px;color:#d9d9d9">64</div>
</div>"""),
    "img-051.png": (493, 551, 4, False, """
<div class="card" style="inset:0;border-radius:12px">
 <div style="display:flex;align-items:center;justify-content:space-between;padding:16px 18px;font-size:11px"><span><span style="color:#7d7df5">&#9670;</span>&nbsp; Settle a trade</span><span class="chip" style="font-size:9px">anyone</span></div>
 <div class="rule"></div>
 <div style="padding:18px">
  <div style="display:flex;gap:8px;align-items:center"><span class="chip" style="font-size:10px;padding:6px 10px">trade #142</span><span class="chip" style="font-size:10px;padding:6px 8px">&times;</span></div>
  <div class="mut" style="font-size:10px;line-height:17px;margin-top:20px">60 ledgers have passed.<br>At Reflector&rsquo;s price, the pool lost.<br>The label is toxic.<br>The network learns now.</div>
 </div>
 <div class="rule" style="margin-top:96px"></div>
 <div style="padding:18px;display:flex;gap:8px"><span class="chip" style="font-size:10px;padding:6px 12px;background:#d9ff4a;color:#191919">Settle</span><span class="chip" style="font-size:10px;padding:6px 12px">Explorer</span></div>
 <div class="dim" style="font-size:9px;padding:0 18px">The market is the label.</div>
</div>"""),
    # backdrop cards: original image kept, old text covered
    "img-053.png": (419, 291, 2, True, """
<div class="card body" style="left:70px;top:66px;width:240px;height:52px;font-size:21px;color:#cfcfcf;padding-top:14px;padding-left:14px">Fee</div>
<div class="card body" style="left:66px;top:118px;right:0;bottom:0;padding:12px 0 0 14px;font-size:16px">
 <div style="display:flex;align-items:center;gap:8px;color:#9a9a9a"><span class="chip body" style="font-size:16px;padding:12px 14px;border-radius:8px">30 bps</span>when<span class="chip body" style="font-size:16px;padding:12px 12px;border-radius:8px">score</span><span class="chip body" style="font-size:16px;padding:12px 12px;border-radius:8px">&le; 0</span></div>
 <div style="display:flex;align-items:center;gap:8px;color:#9a9a9a;margin-top:12px"><span class="chip body" style="font-size:16px;padding:12px 14px;border-radius:8px">+ s&divide;2</span>when<span class="chip body" style="font-size:16px;padding:12px 12px;border-radius:8px">score</span><span class="chip body" style="font-size:16px;padding:12px 12px;border-radius:8px">&gt; 0</span></div>
</div>"""),
    "img-055.png": (419, 291, 2, True, """
<div class="card body" style="left:62px;top:74px;width:190px;height:50px;font-size:19px;padding:12px 0 0 10px">Settle label</div>
<div class="card" style="left:58px;top:124px;right:0;bottom:0;padding:6px 0 0 0;font-size:13px">
 <div style="background:#232323;border-radius:8px;margin:0 12px 0 4px;padding:10px 12px;display:flex;gap:14px"><span style="width:13px;height:13px;border-radius:3px;background:#6b6bf2;margin-top:2px;box-shadow:inset 0 0 0 3px #6b6bf2,inset 0 0 0 5px #fff"></span><div>TOXIC<div class="mut body" style="font-size:12px;margin-top:4px">The pool lost; the network learns +1</div></div></div>
 <div style="padding:14px 12px 0 16px;display:flex;gap:14px"><span style="width:13px;height:13px;border-radius:3px;border:1px solid #8c8c8c;margin-top:2px"></span><div>BENIGN<div class="mut body" style="font-size:12px;margin-top:4px">The pool earned; it learns &minus;1</div></div></div>
 <div style="padding:14px 12px 0 16px;display:flex;gap:14px"><span style="width:13px;height:13px;border-radius:3px;border:1px solid #8c8c8c;margin-top:2px"></span><div>NOT YET<div class="mut body" style="font-size:12px;margin-top:4px">Waits out the 60 ledgers</div></div></div>
</div>"""),
    "img-057.png": (419, 291, 2, True, """
<div class="card" style="left:120px;top:64px;right:0;bottom:0;padding:16px 24px 0 18px">
 <div style="font-size:15px;color:#cfcfcf">Inputs read</div>
 <div style="display:flex;align-items:center;gap:18px;margin-top:6px"><span class="body" style="font-size:38px;letter-spacing:-1px">6</span><span class="chip" style="font-size:12px;padding:4px 8px">FROM STATE</span></div>
 <div style="display:flex;justify-content:space-between;font-size:11px;margin-top:16px" class="mut"><span>Contract and ledger</span><span style="color:#e8e8e8">6</span></div>
 <div class="bar" style="margin-top:6px"><i style="width:100%"></i></div>
 <div style="display:flex;justify-content:space-between;font-size:11px;margin-top:16px" class="mut"><span>Passed by the trader</span><span style="color:#e8e8e8">0</span></div>
 <div class="bar" style="margin-top:6px"></div>
</div>"""),
    "img-059.png": (419, 291, 2, True, """
<div class="card body" style="left:118px;top:86px;width:240px;height:44px;font-size:20px;color:#cfcfcf;padding:8px 0 0 4px">Settle event</div>"""),
    "img-061.png": (419, 291, 2, True, """
<div class="card" style="left:70px;top:70px;width:302px;height:50px;padding:12px 0 0 10px;display:flex;align-items:center;justify-content:space-between">
 <span class="body" style="font-size:19px;color:#d0d0d0;margin-top:-10px">Weight history</span><span class="chip" style="font-size:10px;margin:-10px 12px 0 0">replay</span></div>
<div class="card mut" style="left:56px;top:120px;width:316px;bottom:0;padding:14px 14px 0 24px;font-size:11px">
 <div style="display:flex;justify-content:space-between"><span>toxic +1</span><span>per weight</span></div>
 <div class="bar" style="margin:8px 0 18px"><i style="width:100%;background:#4a4a4a"></i></div>
 <div style="display:flex;justify-content:space-between"><span>benign &minus;1</span><span>per weight</span></div>
 <div class="bar" style="margin:8px 0 18px"><i style="width:100%;background:#4a4a4a"></i></div>
 <div style="display:flex;justify-content:space-between"><span>already right</span><span>unchanged</span></div>
</div>"""),
}


def render(name, w, h, scale, backdrop, body, tmp):
    bg = f'<img src="{(SRC / name).as_uri()}" style="position:absolute;inset:0;width:{w}px;height:{h}px">' if backdrop else ""
    html = f"<!doctype html><meta charset=utf-8><style>{BASE}</style><body style='width:{w}px;height:{h}px;position:relative'>{bg}{body}</body>"
    src = Path(tmp) / (name + ".html")
    src.write_text(html)
    out = OUT / name
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files",
                    f"--window-size={w},{h}", f"--force-device-scale-factor={scale}",
                    "--default-background-color=00000000", "--virtual-time-budget=1500",
                    f"--screenshot={out}", src.as_uri()], check=True, capture_output=True)
    return out


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for name, (w, h, s, bd, body) in CARDS.items():
            print(render(name, w, h, s, bd, body, tmp))


if __name__ == "__main__":
    main()
