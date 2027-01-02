# Pictures from 3D models (D96, a trial)

Makes the files in `apps/web/public/art/3d`. It needs Python 3.13 with `bpy` 5.3, `numpy`, `scipy` and `pillow`. It is not part of the build.

1. `python kit.py renders stockpile kiln kilnlit find:basalt:0 pile:brick`: models and renders. `kiln:012` renders only these of the six directions.
2. `python ground.py renders`: the seamless ground and brine.
3. `python post.py renders apps/web/public/art/3d`: makes the glow of the Kiln, and WebP files.

All pictures share one sun from the top left. One unit is the side of a hex.
