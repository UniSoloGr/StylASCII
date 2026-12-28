# StylASCII

3D ASCII renderer in the browser (WebGL2, zero dependencies, no build step). View the default 3D model or upload your own.

## Run locally

```sh
python -m http.server 8930 --bind 127.0.0.1
```

Open http://127.0.0.1:8930/. (On Windows, `START.bat` starts both.)

## Upload a model

Click **`...`** (bottom-left) → **Upload model**, or drag and drop a file directly onto the canvas.

Supported formats:
- **`.glb`** — uncompressed glTF 2.0 (supports embedded textures, material colors, vertex colors, and emissive glow)
- **`.obj`** — geometry and optional per-vertex RGB (`v x y z r g b`)
- **`.stl`** — ASCII or binary (defaults to Z-up)
- **`.json`** — triangle-list format from `tools/bl_export.py`

> Draco/meshopt-compressed `.glb`, separate `.gltf` with external buffers, and `.fbx` aren't parsed in the browser — export as uncompressed `.glb`/`.obj`/`.stl` or convert with `tools/bl_export.py`.

## Controls

| Input | Action |
|---|---|
| `...` or `H` | Open / close the menu |
| Drag | Turn camera |
| Wheel, `+` / `-` | Zoom towards pointer |
| Right-drag / Shift-drag | Pan view |
| Double-click or `0` | Reset view |
| `Space` | Pause |
| `F` / `S` | Flap wings / sword flare (built-in knight scene) |

When a custom model is loaded, the menu offers:
- **Mat** — switch between `Color` (when the model has colors/textures), `Steel`, `Velvet`, `Gold`, `Feather`, and `Blade`
- **Bright** — adjust brightness in `Color` mode (`40%–250%`)
- **Up: Y / Z** — toggle up-axis orientation
- **Turn 90°** — rotate around the vertical axis
- **Floor** — show or hide the lit floor disc
- **Spin** — toggle turntable rotation and adjust spin speed
- **Knight** — switch to the built-in knight scene

## Terminal render

```sh
node tools/render.js --size 240x68 --times 4 --still
```

## License

MIT — see [LICENSE](LICENSE).
