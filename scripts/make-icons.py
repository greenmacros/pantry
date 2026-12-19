"""Regenerates public/icons/*.png and favicon.svg (a white basket on green). Needs Pillow."""
from PIL import Image, ImageDraw

GREEN = (47, 125, 79, 255)
WHITE = (255, 255, 255, 255)
SS = 4  # supersampling for smooth edges


def make(size, scale, rounded, path):
    s = size * SS
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=GREEN)
    else:
        d.rectangle([0, 0, s, s], fill=GREEN)
    c = s / 2
    u = s * scale
    w = max(2, int(u * 0.05))
    # handle
    d.arc([c - u * 0.22, c - u * 0.34, c + u * 0.22, c + u * 0.10], 180, 360, fill=WHITE, width=w)
    # basket body: a trapezoid
    top, bot = c - u * 0.12, c + u * 0.28
    d.polygon([(c - u * 0.34, top), (c + u * 0.34, top), (c + u * 0.26, bot), (c - u * 0.26, bot)], fill=WHITE)
    # slats
    for dx in (-0.12, 0, 0.12):
        d.line([(c + u * dx * 1.1, top + u * 0.07), (c + u * dx, bot - u * 0.06)], fill=GREEN, width=max(2, int(u * 0.03)))
    img.resize((size, size), Image.LANCZOS).save(path)


make(192, 1.0, True, 'public/icons/icon-192.png')
make(512, 1.0, True, 'public/icons/icon-512.png')
make(512, 0.78, False, 'public/icons/maskable-512.png')  # content inside the 80% safe zone
make(180, 0.9, False, 'public/icons/apple-touch-icon.png')  # iOS applies its own rounding

open('public/favicon.svg', 'w').write(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#2f7d4f"/>'
    '<path d="M22 28a10 10 0 0 1 20 0" stroke="#fff" stroke-width="3.5" fill="none"/>'
    '<path d="M12 28h40l-5 19H17z" fill="#fff"/></svg>\n'
)
print('icons written')
