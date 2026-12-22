# The building

`build.py` models the museum in Blender and bakes the lighting. It writes the files the site loads from `public/museum`:

- `museum.glb`: the architecture, with materials exported by name
- `lm_<room>.png`: one Cycles lightmap per room
- `layout.json`: exhibit slots, walk areas and wall panels
- `lightmaps.json`: the lightmap scale per room

The source textures used by the museum live in `blender/tex` and are from Poly Haven (CC0).

## Bake

```bash
blender -b -P build.py -- --samples 512 --res 2048
bash ../scripts/compress.sh
```

A full bake at 512 samples takes about 15 minutes on an RTX 4050. A quick test at 192 samples takes about 3 minutes.

Materials must export by name. With `export_materials="PLACEHOLDER"` the names are lost and the scene renders black.

## Re-export without rebaking

Use this after lettering or layout changes:

```bash
blender -b -P build.py -- --export-only
```

## Lightmaps

The bake writes lossless PNG files that are large. The site ships WebP instead:

```bash
bash ../scripts/compress.sh
```

The repository includes the WebP files but not the PNGs. Rebake to get the PNGs back, then compress.

## The shopper

`scripts/build-shopper.py` builds the visitor character from Microsoft Rocketbox "Business_Male_02" (MIT licence) and transfers the walk, idle and pick-up animations. It writes `public/shop/gentleman.glb` and `public/shop/moves.glb`. The licence notice is in `public/shop/LICENSE-rocketbox.txt`.

```bash
blender -b -P scripts/build-shopper.py -- <rocketbox folder> <anims.glb in> <out folder>
```
