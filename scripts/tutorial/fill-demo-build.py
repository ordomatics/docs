"""Cuts the recorded demo into captioned 1080x1920 videos: python3 fill-demo-build.py
Each cut also gets <cut>-voice.json (line, start, room). With VOICE=<dir of <sha1[:12]>.wav lines>,
each scene is held for its spoken line and a -voix.mp4 is mixed as well."""
import bisect, hashlib, json, os, subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).parent
OUT = HERE / "raw/fill-demo-out"; OUT.mkdir(parents=True, exist_ok=True)
SCRIPT = json.loads((HERE / "fill-demo-script.json").read_text())
LOGO = Path.home() / "projects/ordomatics/clients/smartacus/odoo/addons/smartacus/smartacus_editor_billing/static/src/img/logo-paparasse.png"
FPS, W, H = 30, 1080, 1920
BLUE, INK, WHITE = (40, 100, 235), (22, 31, 51), (255, 255, 255)
VOICE = Path(os.environ["VOICE"]) if os.environ.get("VOICE") else None

def voice_file(line):
    f = VOICE and VOICE / (hashlib.sha1(line.encode()).hexdigest()[:12] + ".wav")
    return f if f and f.exists() else None

def spoken(line):
    """Seconds the line takes: measured when voiced, else estimated from its words."""
    f = voice_file(line)
    if f:
        return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)]))
    return len(line.split()) / 2.4

FONT = subprocess.check_output(["fc-match", "-f", "%{file}", "DejaVu Sans:bold"]).decode()

ROOT = HERE / "raw/fill-demo"
TIMELINE = json.loads((ROOT / "timeline.json").read_text())
STAMPS = [s for _, s in TIMELINE["frames"]]
SCENES = {name: (ROOT, TIMELINE, STAMPS, start, stop)
          for (name, start), (_, stop) in zip(TIMELINE["marks"], TIMELINE["marks"][1:])}

def wrapped(draw, text, font, width):
    lines, line = [], ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if draw.textlength(trial, font=font) > width and line:
            lines.append(line); line = word
        else:
            line = trial
    return lines + [line]

def caption_band(text, size):
    band = Image.new("RGB", (W, 300), BLUE)
    d = ImageDraw.Draw(band); font = ImageFont.truetype(FONT, size)
    lines = wrapped(d, text, font, W - 100)
    y = 150 - len(lines) * size * 0.65
    for line in lines:
        d.text((W / 2, y + size * 0.65), line, font=font, fill=WHITE, anchor="mm"); y += size * 1.3
    return band

def screen_frame(path, band):
    page = Image.new("RGB", (W, H), BLUE)
    page.paste(band, (0, 0))
    page.paste(Image.open(path).convert("RGB").resize((900, 1600), Image.LANCZOS), (90, 300))
    return page

def card(text, sub=None, picture=None):
    page = Image.new("RGB", (W, H), BLUE if picture is None else (238, 242, 247))
    d = ImageDraw.Draw(page)
    if picture is not None:
        page.paste(caption_band(text, 54), (0, 0))
        picture = picture.copy(); picture.thumbnail((1000, 1520))
        page.paste(picture, ((W - picture.width) // 2, 340))
        return page
    logo = Image.open(LOGO).convert("RGBA").resize((300, 300), Image.LANCZOS)
    tile = Image.new("RGB", (340, 340), WHITE)
    ImageDraw.Draw(tile)
    page.paste(WHITE, (370, 420, 710, 760)); page.paste(logo, (390, 440), logo)
    font = ImageFont.truetype(FONT, 66); y = 900
    for line in wrapped(d, text, font, W - 140):
        d.text((W / 2, y), line, font=font, fill=WHITE, anchor="mm"); y += 92
    if sub:
        small = ImageFont.truetype(FONT, 44)
        for line in wrapped(d, sub, small, W - 140):
            d.text((W / 2, y + 60), line, font=small, fill=(215, 226, 252), anchor="mm"); y += 66
    return page

def source_times(t, start, stop):
    """(source time, seconds shown) pieces, with the recorder's waits sped up."""
    cuts = sorted({start, stop, *(x for a, b, _ in t["fast"] for x in (a, b) if start < x < stop)})
    return [(a, b, next((f for x, y, f in t["fast"] if x <= a and b <= y), 1)) for a, b in zip(cuts, cuts[1:])]

def render(cut):
    short = cut == "court"
    video = OUT / f"paparasse-remplir-{cut}.mp4"
    ff = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                           "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", "22",
                           "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(video)], stdin=subprocess.PIPE)
    count, voice = 0, []
    def put(image, frames):
        nonlocal count
        data = image.tobytes()
        for _ in range(frames):
            ff.stdin.write(data)
        count += frames
    def say(line, seconds):
        voice.append({"line": line, "start": round(count / FPS, 2), "room": round(seconds, 2)})
    def still(image, spec, seconds):
        seconds = max(seconds, spoken(spec["say"]) + 0.6) if VOICE else seconds
        say(spec["say"], seconds); put(image, round(seconds * FPS))
    still(card(SCRIPT["title"]["caption"]), SCRIPT["title"], 2.0 if short else 3.5)
    for scene in SCRIPT["scenes"]:
        root, t, stamps, start, stop = SCENES[scene["id"]]
        pieces = source_times(t, start, stop)
        natural = sum((b - a) / f for a, b, f in pieces)
        squeeze = max(1.0, natural / scene["short"]) if short else 1.0
        band = caption_band(scene.get("short_caption", scene["caption"]) if short else scene["caption"], 62 if short else 52)
        begin, last, cache = count, None, {}
        voice.append({"line": scene["say"], "start": round(count / FPS, 2)})
        owed = 0.0
        for a, b, factor in pieces:
            owed += (b - a) / factor / squeeze * FPS
            frames = int(owed); owed -= frames
            for n in range(frames):
                moment = a + (b - a) * n / max(frames, 1)
                index = max(0, bisect.bisect_right(stamps, moment) - 1)
                if index != last:
                    last, cache = index, screen_frame(root / "frames" / t["frames"][index][0], band)
                put(cache, 1)
        if not short or VOICE:  # hold the last picture long enough for the line to be spoken
            hold = spoken(scene["say"]) + 0.4 - (count - begin) / FPS
            if hold > 0:
                put(cache, round(hold * FPS))
        voice[-1]["room"] = round((count - begin) / FPS, 2)
    pdf = next(ROOT.glob("download-*.pdf"))
    subprocess.run(["pdftoppm", "-r", "130", "-png", "-singlefile", str(pdf), str(OUT / "result")], check=True)
    still(card(SCRIPT["result"]["caption"], picture=Image.open(OUT / "result.png").convert("RGB")), SCRIPT["result"], 3.5 if short else 5)
    still(card(SCRIPT["end"]["caption"], "Vos papiers, corrigés en quelques secondes"), SCRIPT["end"], 2.5 if short else 4)
    ff.stdin.close(); assert ff.wait() == 0
    (OUT / f"{cut}-voice.json").write_text(json.dumps(voice, ensure_ascii=False, indent=1))
    if VOICE:
        inputs, chains = [], []
        for n, item in enumerate(v for v in voice if voice_file(v["line"])):
            inputs += ["-i", str(voice_file(item["line"]))]
            chains.append(f"[{n + 1}:a]aresample=48000,adelay={int((item['start'] + 0.25) * 1000)}:all=1[a{n}]")
        mix = ";".join(chains) + ";" + "".join(f"[a{n}]" for n in range(len(chains))) + \
            f"amix=inputs={len(chains)}:normalize=0,loudnorm=I=-16:TP=-1.5[aout]"
        voiced = OUT / f"paparasse-remplir-{cut}-voix.mp4"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(video), *inputs, "-filter_complex", mix,
                        "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
                        "-movflags", "+faststart", str(voiced)], check=True)
        print(voiced.name)
    print(video.name, round(count / FPS, 1), "s", round(video.stat().st_size / 1e6, 1), "MB")

for cut in ("court", "complet"):
    render(cut)
