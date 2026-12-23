#!/usr/bin/env python3
"""Generate small, legal audio fixtures for the test suite.

Creates original tones (no copyrighted audio) as MP3s with ID3 tags and
embedded cover art, an untagged WAV, and a deliberately corrupt MP3.

Usage: python3 scripts/make_fixtures.py
"""
from __future__ import annotations

import io
import math
import os
import random
import struct
import wave

import lameenc
from mutagen.id3 import APIC, ID3, TALB, TCON, TDRC, TIT2, TPE1, TPE2, TRCK
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIXTURES = os.path.join(ROOT, "tests", "fixtures")
os.makedirs(FIXTURES, exist_ok=True)
RATE = 32000


def tone(seconds: float, notes: list[float], rate: int = RATE) -> bytes:
    """Simple additive melody with an envelope, 16-bit mono PCM."""
    frames = bytearray()
    per_note = seconds / len(notes)
    total = int(seconds * rate)
    note_samples = int(per_note * rate)
    for i in range(total):
        note = notes[min(len(notes) - 1, i // note_samples)]
        t = i / rate
        local = (i % note_samples) / note_samples
        env = min(1.0, local * 12) * max(0.0, 1.0 - local) ** 0.6
        sample = (
            math.sin(2 * math.pi * note * t) * 0.5
            + math.sin(2 * math.pi * note * 2 * t) * 0.16
            + math.sin(2 * math.pi * note * 0.5 * t) * 0.12
        )
        value = int(max(-1.0, min(1.0, sample * env * 0.7)) * 32767)
        frames += struct.pack("<h", value)
    return bytes(frames)


def encode_mp3(pcm: bytes, rate: int = RATE, bitrate: int = 96) -> bytes:
    encoder = lameenc.Encoder()
    encoder.set_bit_rate(bitrate)
    encoder.set_in_sample_rate(rate)
    encoder.set_channels(1)
    encoder.set_quality(5)
    data = encoder.encode(pcm)
    data += encoder.flush()
    return data


def cover_art(seed: int, label: str) -> bytes:
    size = 600
    img = Image.new("RGB", (size, size))
    draw = ImageDraw.Draw(img)
    hue = (seed * 47) % 360
    for y in range(size):
        ratio = y / size
        r = int(40 + 120 * ratio)
        g = int(30 + 60 * ratio)
        b = int(90 + 90 * ratio)
        draw.line([(0, y), (size, y)], fill=(r, g, b))
    for i in range(14):
        radius = 30 + i * 34
        shade = (hue * 3 + i * 18) % 255
        draw.ellipse(
            [size / 2 - radius, size / 2 - radius, size / 2 + radius, size / 2 + radius],
            outline=(shade, 230 - i * 6, 255 - shade // 2),
            width=3,
        )
    draw.text((size / 2 - 50, size - 90), label, fill=(255, 255, 255))
    buffer = io.BytesIO()
    img.save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def write_mp3(name: str, title: str, artist: str, album: str, track: int, year: str, genre: str, notes: list[float], art: bool) -> None:
    pcm = tone(4.0, notes)
    audio = encode_mp3(pcm)
    path = os.path.join(FIXTURES, name)
    with open(path, "wb") as handle:
        handle.write(audio)
    tags = ID3()
    tags.add(TIT2(encoding=3, text=title))
    tags.add(TPE1(encoding=3, text=artist))
    tags.add(TPE2(encoding=3, text=artist))
    tags.add(TALB(encoding=3, text=album))
    tags.add(TRCK(encoding=3, text=str(track)))
    tags.add(TDRC(encoding=3, text=year))
    tags.add(TCON(encoding=3, text=genre))
    if art:
        tags.add(APIC(encoding=3, mime="image/png", type=3, desc="Cover", data=cover_art(track, album[:12])))
    tags.save(path, v2_version=3)
    print(f"{name}: {os.path.getsize(path)} bytes")


def write_wav(name: str, seconds: float = 2.0) -> None:
    path = os.path.join(FIXTURES, name)
    with wave.open(path, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(22050)
        handle.writeframes(tone(seconds, [440.0, 554.37, 659.25], rate=22050))
    print(f"{name}: {os.path.getsize(path)} bytes")


def main() -> None:
    write_mp3(
        "aurora.mp3",
        "Aurora",
        "Nova Sky",
        "Northern Lights",
        1,
        "2024",
        "Ambient",
        [220.0, 277.18, 329.63, 440.0],
        art=True,
    )
    write_mp3(
        "harbour-lights.mp3",
        "Harbour Lights",
        "Nova Sky",
        "Northern Lights",
        2,
        "2024",
        "Ambient",
        [196.0, 246.94, 293.66, 392.0],
        art=False,
    )
    write_mp3(
        "paper-planes.mp3",
        "Paper Planes",
        "The Quiet Hours",
        "Slow Mornings",
        1,
        "2022",
        "Lo-fi",
        [261.63, 329.63, 392.0, 523.25],
        art=True,
    )
    write_wav("untagged-voice.wav")

    random.seed(7)
    with open(os.path.join(FIXTURES, "corrupted.mp3"), "wb") as handle:
        handle.write(b"ID3\x03\x00\x00\x00\x00\x00\x0a" + bytes(random.randrange(0, 256) for _ in range(4096)))
    print("corrupted.mp3 written")


if __name__ == "__main__":
    main()
