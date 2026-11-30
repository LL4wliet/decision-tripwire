"""Builds the Decision Tripwire demo video from real screenshots of the running app.

Output (in video/out/): decision-tripwire-demo.mp4 (1920x1080, narration + burned-in subtitles),
decision-tripwire-demo.srt, and script.md.

Requires: Pillow, imageio-ffmpeg (bundled ffmpeg), edge-tts (neural narration).
Run: VOICE=en-US-AndrewNeural python video/build.py   (VOICE=sapi uses the offline Windows voice)
"""
import os
import re
import subprocess
import textwrap
import wave

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(HERE, 'shots')
OUT = os.path.join(HERE, 'out')
WORK = os.path.join(OUT, 'work')
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
W, H = 1920, 1080
SUB_H = 210  # subtitle band height

FONTS = 'C:/Windows/Fonts/'
def font(name, size):
    return ImageFont.truetype(FONTS + name, size)

F_SUB = font('segoeuib.ttf', 40)
F_TITLE = font('segoeuib.ttf', 92)
F_H2 = font('segoeuib.ttf', 54)
F_BODY = font('segoeui.ttf', 40)
F_SMALL = font('segoeui.ttf', 30)
F_MONO = font('consola.ttf', 30)
F_CAPTION = font('segoeuib.ttf', 30)

BG = (13, 17, 23)
BLUE = (12, 102, 228)
RED = (201, 55, 44)
GREEN = (34, 160, 107)
WHITE = (240, 244, 248)
GREY = (150, 160, 175)

# ---------------------------------------------------------------- scenes
# kind: 'shot' (screenshot + caption) or a card renderer. Narration is spoken and subtitled.
SCENES = [
    dict(card='title', narration=(
        "This is Decision Tripwire, an Atlassian Forge app for Confluence and Jira. "
        "It makes your decisions tell you when they stop being true.")),
    dict(card='problem', narration=(
        "Engineering teams record decisions, like: no cache layer in front of checkout. "
        "Every decision rests on assumptions that were true at the time. Latency was 120 milliseconds. There were two performance bugs. "
        "Then the assumptions drift, nobody re-reads the decision record, and months later the team pays for a decision whose premise quietly died.")),
    dict(shot='03_insert.jpg', caption='Confluence: insert the macro on any decision record', narration=(
        "You start in Confluence. On any decision record, type slash Decision Tripwire.")),
    dict(shot='04_form.jpg', caption='Record the decision, the reasoning, the owner and the work that relies on it', narration=(
        "Record what was decided, why, who owns it, and which Jira work relies on it.")),
    dict(shot='05_tripwires.jpg', caption='Tripwires: what would change your mind, as checks a machine can run', narration=(
        "Then the important part: what would change your mind. Each tripwire is a check a machine can run. "
        "A metric pushed from monitoring, a count of Jira issues, a Jira field, or a revisit date.")),
    dict(shot='06_holding.jpg', caption='While every assumption holds, the decision is Holding', narration=(
        "While every assumption holds, the decision shows Holding. "
        "Missing or stale data shows Holding, unverified. Never a misleading green.")),
    dict(card='terminal', narration=(
        "Monitoring tools push numbers to a secured web trigger. A retried webhook is recognised as a duplicate. "
        "Then checkout latency regresses to 248 milliseconds, and the decision trips. "
        "A second bad reading notifies nobody twice, and unknown metrics are rejected.")),
    dict(shot='08_tripped.jpg', caption='The decision record turns red, with one sentence of evidence', narration=(
        "The decision record turns red, with one sentence of evidence. "
        "Latency rose from 120 to 248 milliseconds, 48 past the agreed limit. And KAN-1 relies on this decision.")),
    dict(shot='09_table.jpg', caption='Value at decision time, value now, and the trend against the agreed limit', narration=(
        "The table shows each assumption's value at decision time, its value now, and the trend against the agreed limit.")),
    dict(shot='10_jira_banner.jpg', caption='Jira: the dependent work item shows the same warning', narration=(
        "In Jira, the work that relies on the decision shows the same warning, in the Decisions panel.")),
    dict(shot='11_jira_comment.jpg', caption='Exactly one comment per trip, mentioning the owner', narration=(
        "And the app posts exactly one comment, mentioning the owner. "
        "Each comment carries a trip marker, so retries never post twice.")),
    dict(shot='12_register.jpg', caption='Decision Register: every decision you can see, tripped first', narration=(
        "The Decision Register in Jira lists every decision you are allowed to see, tripped ones first.")),
    dict(shot='13_monitoring.jpg', caption='Connect Datadog, Grafana or CI with a webhook URL and a rotating secret', narration=(
        "Admins connect monitoring here, with a webhook address and a rotating secret. Datadog, Grafana, or a CI pipeline can call it.")),
    dict(shot='14_affected.jpg', caption='Who and what relies on it, people from the Teamwork Graph, and the full history', narration=(
        "The owner sees who and what relies on the decision, the people who shaped it from the Teamwork Graph, and the full history.")),
    dict(shot='15_reaffirm.jpg', caption='Reaffirm only when every assumption holds again, with a required note', narration=(
        "To close the trip, the owner reaffirms or revises. Reaffirm is only allowed once every assumption holds again, "
        "optionally against a new agreed limit, and a note is required.")),
    dict(shot='16_holding_again.jpg', caption='Green again, for a real reason, with the reason in the history', narration=(
        "The decision is green again, for a real reason, and the reason is kept in its history.")),
    dict(card='ai', narration=(
        "For AI, a Rovo agent called Decision Keeper and an MCP server expose read-only tools. "
        "Which decisions have tripped? Is this decision still valid? What does this work item rely on? "
        "So a coding agent can check a decision before writing code that depends on it.")),
    dict(card='trust', narration=(
        "Every read is filtered by Confluence page permissions, and every write is authorised on the server. "
        "Closed accounts are erased daily, and 74 automated tests cover the core rules.")),
    dict(card='end', narration=(
        "Decision Tripwire. Write down what would change your mind, and let the app keep watch.")),
]

# ---------------------------------------------------------------- drawing helpers
def wrap_px(text, fnt, max_w, draw):
    words, lines, cur = text.split(), [], ''
    for w in words:
        t = (cur + ' ' + w).strip()
        if draw.textlength(t, font=fnt) <= max_w:
            cur = t
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def base():
    return Image.new('RGB', (W, H), BG)


def draw_subtitle(img, text):
    d = ImageDraw.Draw(img, 'RGBA')
    lines = wrap_px(text, F_SUB, W - 240, d)[:3]
    lh = 52
    total = lh * len(lines)
    y0 = H - SUB_H + (SUB_H - total) // 2
    for i, line in enumerate(lines):
        tw = d.textlength(line, font=F_SUB)
        x = (W - tw) / 2
        y = y0 + i * lh
        d.rounded_rectangle([x - 18, y - 4, x + tw + 18, y + lh - 6], 10, fill=(0, 0, 0, 200))
        d.text((x, y), line, font=F_SUB, fill=WHITE)
    return img


def shot_frame(name, caption):
    img = base()
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 64], fill=(22, 27, 34))
    d.text((40, 14), 'Decision Tripwire', font=F_CAPTION, fill=WHITE)
    cw = d.textlength(caption, font=F_CAPTION)
    d.text((W - 40 - cw, 14), caption, font=F_CAPTION, fill=GREY)
    shot = Image.open(os.path.join(SHOTS, name)).convert('RGB')
    avail_w, avail_h = W - 80, H - 64 - SUB_H - 30
    scale = min(avail_w / shot.width, avail_h / shot.height)
    shot = shot.resize((int(shot.width * scale), int(shot.height * scale)), Image.LANCZOS)
    x = (W - shot.width) // 2
    y = 64 + 15 + (avail_h - shot.height) // 2
    d.rounded_rectangle([x - 4, y - 4, x + shot.width + 4, y + shot.height + 4], 12, fill=(48, 54, 61))
    img.paste(shot, (x, y))
    return img


def card_title():
    img = base()
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([W / 2 - 70, 250, W / 2 + 70, 390], 28, fill=BLUE)
    d.line([(W / 2 - 45, 340), (W / 2 - 15, 340), (W / 2, 290), (W / 2 + 20, 350), (W / 2 + 32, 325), (W / 2 + 48, 325)], fill=WHITE, width=9, joint='curve')
    for txt, f, y, c in [('Decision Tripwire', F_TITLE, 430, WHITE), ('Decisions that tell you when they stop being true.', F_BODY, 560, GREY),
                         ('Atlassian Forge  ·  Confluence + Jira  ·  Rovo  ·  MCP  ·  Teamwork Graph', F_SMALL, 640, (110, 160, 230))]:
        tw = d.textlength(txt, font=f)
        d.text(((W - tw) / 2, y), txt, font=f, fill=c)
    return img


def card_text(heading, bullets, accent=BLUE):
    img = base()
    d = ImageDraw.Draw(img)
    d.rectangle([120, 150, 132, 230], fill=accent)
    d.text((160, 150), heading, font=F_H2, fill=WHITE)
    y = 290
    for b in bullets:
        for j, line in enumerate(wrap_px(b, F_BODY, W - 420, d)):
            if j == 0:
                d.ellipse([170, y + 18, 186, y + 34], fill=accent)
            d.text((215, y), line, font=F_BODY, fill=WHITE if j == 0 else GREY)
            y += 56
        y += 18
    return img


def card_terminal():
    lines = [
        ('$ ./demo/walkthrough.sh', WHITE),
        ('== 1. Healthy reading: 120 ms (sets the baseline)', (120, 180, 255)),
        ('{"accepted":true,"metric":"checkout.p95_ms","decisions":1,"duplicates":0,"tripped":[]}', GREY),
        ('ok: accepted', GREEN),
        ('== 2. The monitoring tool retries the same event: counted once', (120, 180, 255)),
        ('{"accepted":true,...,"duplicates":1,"tripped":[]}', GREY),
        ('ok: retry recognised as a duplicate', GREEN),
        ('== 3. Latency regresses to 248 ms: the decision trips', (120, 180, 255)),
        ('{"accepted":true,...,"tripped":["fee50b2a-ef9d-4c67-8a50-a5e073abe89e"]}', GREY),
        ('ok: decision tripped', GREEN),
        ('== 4. Still bad at 260 ms: nobody is notified again', (120, 180, 255)),
        ('{"accepted":true,...,"tripped":[]}', GREY),
        ('ok: no second trip', GREEN),
        ('== 5. Unknown metric keys are rejected, never stored', (120, 180, 255)),
        ('{"error":"No decision watches metric \\"nobody.watches.this\\". Nothing was stored."}  HTTP 404', GREY),
        ('ok: unknown key rejected', GREEN),
    ]
    img = base()
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 64], fill=(22, 27, 34))
    d.text((40, 14), 'Decision Tripwire', font=F_CAPTION, fill=WHITE)
    cap = 'Real output: pushing metrics to the app\'s web trigger'
    d.text((W - 40 - d.textlength(cap, font=F_CAPTION), 14), cap, font=F_CAPTION, fill=GREY)
    x0, y0, x1 = 110, 110, W - 110
    d.rounded_rectangle([x0, y0, x1, y0 + 46 * len(lines) + 90], 16, fill=(1, 4, 9), outline=(48, 54, 61), width=2)
    for i, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        d.ellipse([x0 + 24 + i * 30, y0 + 20, x0 + 40 + i * 30, y0 + 36], fill=c)
    for i, (t, c) in enumerate(lines):
        d.text((x0 + 36, y0 + 64 + i * 46), t, font=F_MONO, fill=c)
    return img


def card_end():
    img = base()
    d = ImageDraw.Draw(img)
    items = [('Decision Tripwire', F_TITLE, 300, WHITE),
             ('Write down what would change your mind. Let the app keep watch.', F_BODY, 430, GREY),
             ('github.com/LL4wliet/decision-tripwire', F_H2, 560, (110, 160, 230)),
             ('Built for Atlassian Codegeist 2026  ·  Apps for Software Teams', F_SMALL, 660, GREY)]
    for txt, f, y, c in items:
        d.text(((W - d.textlength(txt, font=f)) / 2, y), txt, font=f, fill=c)
    return img


CARDS = {
    'title': card_title,
    'problem': lambda: card_text('The problem: decisions outlive their assumptions', [
        'Teams record decisions in Confluence: "No cache layer in front of checkout."',
        'Each one rests on assumptions that were true then: p95 was 120 ms, 2 perf bugs.',
        'Assumptions drift. Nobody re-reads the decision record.',
        'Months later the team pays for a decision whose premise quietly died.'], RED),
    'terminal': card_terminal,
    'ai': lambda: card_text('Rovo agent and MCP server', [
        'Decision Keeper (rovo:agent) with read-only actions: list decisions, get evidence, decisions for a work item.',
        'The same tools exposed through rovo:mcp for Claude Code, Cursor and Rovo Dev.',
        'Ask: "Which decisions tripped?"  "Is the no-cache decision still valid?"  "Draft a review brief."',
        'Answers quote the same evidence sentence as the page and the Jira comment.']),
    'trust': lambda: card_text('Built to be trusted', [
        'Every read filtered by Confluence page access; writes authorised server-side.',
        'Webhook secret checked in constant time; duplicates and out-of-order samples ignored.',
        'One comment per trip, idempotent across crashes and retries.',
        'Closed Atlassian accounts erased daily. 74 automated tests on the core rules.'], GREEN),
    'end': card_end,
}

# ---------------------------------------------------------------- narration
VOICE = os.environ.get('VOICE', 'fr-FR-RemyMultilingualNeural')  # edge-tts neural voice; "sapi" = Windows voice


def tts(text, path):
    """Narrates text into a WAV at path and returns its duration in seconds."""
    with open(path + '.txt', 'w', encoding='utf-8') as f:
        f.write(text)
    if VOICE == 'sapi':
        ps = (
            "Add-Type -AssemblyName System.Speech; "
            "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
            "try { $s.SelectVoice('Microsoft Zira Desktop') } catch {}; "
            f"$s.SetOutputToWaveFile('{path}'); "
            f"$s.Speak([IO.File]::ReadAllText('{path}.txt')); $s.Dispose()"
        )
        subprocess.run(['powershell', '-NoProfile', '-Command', ps], check=True)
    else:
        mp3 = path[:-4] + '.mp3'
        subprocess.run(['python', '-m', 'edge_tts', '--voice', VOICE, '--rate', '+4%',
                        '--file', path + '.txt', '--write-media', mp3], check=True)
        subprocess.run([FFMPEG, '-y', '-loglevel', 'error', '-i', mp3, '-ar', '44100', '-ac', '1', path], check=True)
    with wave.open(path) as w:
        return w.getnframes() / w.getframerate()


def sentences(text):
    parts = re.split(r'(?<=[.?!])\s+', text.strip())
    out = []
    for p in parts:  # split very long sentences at commas so subtitles stay ≤ 2 lines
        if len(p) > 110 and ', ' in p:
            mid = p.find(', ', len(p) // 3)
            out += [p[:mid + 1], p[mid + 2:]]
        else:
            out.append(p)
    return [p for p in out if p]


def srt_time(t):
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f'{h:02}:{m:02}:{s:02},{ms:03}'


def main():
    os.makedirs(WORK, exist_ok=True)
    segments, srt, clock, script = [], [], 0.0, ['# Decision Tripwire: demo video script\n']
    for i, sc in enumerate(SCENES, 1):
        wav = os.path.join(WORK, f'scene{i:02}.wav').replace('\\', '/')
        dur_audio = tts(sc['narration'], wav)
        lead, tail = 0.4, 0.8
        total = lead + dur_audio + tail
        frame = shot_frame(sc['shot'], sc['caption']) if 'shot' in sc else CARDS[sc['card']]()
        chunks = sentences(sc['narration'])
        weights = [len(c) for c in chunks]
        t = lead
        for j, (chunk, wgt) in enumerate(zip(chunks, weights)):
            d = dur_audio * wgt / sum(weights)
            start = 0 if j == 0 else t
            end = t + d if j < len(chunks) - 1 else total
            img = draw_subtitle(frame.copy(), chunk)
            png = os.path.join(WORK, f'scene{i:02}_{j:02}.png')
            img.save(png)
            segments.append((png, end - start))
            srt.append((clock + t, clock + t + d, chunk))
            t += d
        audio_segments = (wav, lead, total)
        sc['_audio'] = audio_segments
        script.append(f"\n## Scene {i} ({srt_time(clock)[:8]} – {srt_time(clock + total)[:8]})\n")
        script.append(f"**On screen:** {sc.get('caption') or sc['card'] + ' card'}\n\n**Narration:** {sc['narration']}\n")
        clock += total
        print(f'scene {i:02}: {total:5.1f}s')

    # Video track: concat of still images with exact durations.
    concat = os.path.join(WORK, 'frames.txt')
    with open(concat, 'w', encoding='utf-8') as f:
        for png, d in segments:
            f.write(f"file '{png.replace(chr(92), '/')}'\nduration {d:.3f}\n")
        f.write(f"file '{segments[-1][0].replace(chr(92), '/')}'\n")

    # Audio track: each narration padded with its lead and tail silence, then concatenated.
    inputs, filters = [], []
    for k, sc in enumerate(SCENES):
        wav, lead, total = sc['_audio']
        inputs += ['-i', wav]
        filters.append(f"[{k}:a]aresample=44100,adelay={int(lead * 1000)}|{int(lead * 1000)},apad,atrim=0:{total:.3f}[a{k}]")
    filters.append(''.join(f'[a{k}]' for k in range(len(SCENES))) + f'concat=n={len(SCENES)}:v=0:a=1[aout]')
    audio = os.path.join(WORK, 'narration.m4a')
    subprocess.run([FFMPEG, '-y', *inputs, '-filter_complex', ';'.join(filters), '-map', '[aout]', '-c:a', 'aac', '-b:a', '160k', audio], check=True)

    mp4 = os.path.join(OUT, 'decision-tripwire-demo.mp4')
    subprocess.run([FFMPEG, '-y', '-f', 'concat', '-safe', '0', '-i', concat, '-i', audio,
                    '-c:v', 'libx264', '-r', '30', '-pix_fmt', 'yuv420p', '-preset', 'medium', '-crf', '20',
                    '-c:a', 'copy', '-shortest', '-movflags', '+faststart', mp4], check=True)

    with open(os.path.join(OUT, 'decision-tripwire-demo.srt'), 'w', encoding='utf-8') as f:
        for n, (a, b, text) in enumerate(srt, 1):
            f.write(f'{n}\n{srt_time(a)} --> {srt_time(b)}\n{text}\n\n')
    with open(os.path.join(OUT, 'script.md'), 'w', encoding='utf-8') as f:
        f.write(''.join(script) + f'\n_Total length: {clock:.0f} seconds._\n')
    print(f'done: {mp4} ({clock:.1f}s)')


if __name__ == '__main__':
    main()
