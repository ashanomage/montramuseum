#!/usr/bin/env bash
# Lightmaps: the bake writes PNG (lossless, ~5-20 MB each); the site ships WebP (smooth gradients compress well).
cd "$(dirname "$0")/../public/museum"
for f in lm_*.png; do ffmpeg -v error -y -i "$f" -c:v libwebp -quality 90 -compression_level 6 "${f%.png}.webp"; done
ls -la lm_*.webp
