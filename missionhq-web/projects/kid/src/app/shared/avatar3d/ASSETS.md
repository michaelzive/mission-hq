# Avatar 3D assets: the export contract

What a character `.glb` must contain for `AvatarStage` to pick everything up with no per-character code.
Check a fresh export at `/avatar-lab` → "Try your own model": every move, colour row and gear button the lab
enables is something it found in the file.

## From Meshy in one command

`scripts/avatar/prepare_character.py` does everything below to a rigged, animated Meshy download (run from
`missionhq-web`; tested with Blender 5.2):

```
"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" --background --factory-startup ^
  --python scripts/avatar/prepare_character.py -- --src %USERPROFILE%\Downloads\Meshy_AI_knight.glb --id knight
```

It writes `<id>.glb`, `<id>-regions.png` and the portrait pair (below) to `public/avatars/3d`, a `.blend` to `Documents\MissionHQ avatars`, and prints what it
chose: which Meshy clip became each move, where the sockets went, which colours became regions, and a manifest line
to paste into `character-manifest.ts`. Pin anything it guessed wrong and run it again:
`--clip celebrate=Backflip`, `--region trim=#f2670f`, `--nudge head=up:0.02,scale:1.2`.
The settings each character was made with, for re-running it (its `--id` is the file name):

| Character | Settings |
|---|---|
| Space explorer | `--region trim=#f2670f` |
| Superhero | `--edges 3 --keep '#1a2c51' '#e8a996'` |
| Field scout | `--clip celebrate=happy_jump_m --region main=#3a472a trim=#a17e5e accent=#542e15 --keep '#b53611' '#efaf93' --edges 2` |
| Ninja | `--clip celebrate=Backflip --region main=#171334 trim=#c21637 accent=#dbb997 --head-regions trim --keep '#e8a996' --edges 2` |
| Robot | `--clip celebrate=happy_jump_m --region main=#0f9fa9 trim=#f9b30e accent=#1a1c25 --head-regions trim --edges 2` |
| Wizard | `--clip celebrate=Charged_Spell_Cast dance=Magic_Genie --region main=#540982 trim=#ee9512 accent=#0c3840 --head-regions main trim --keep '#69422c' '#e8a996' --edges 2` |
| Paladin | `--clip celebrate=Happy_jump_f --region main=#8a9197 trim=#d8860f accent=#103a70 --keep '#272d36' '#9c3427' --edges 1.5` |

`--edges` helps when the painted edges are blurry, `--keep` protects skin and fixed details, and `--head-regions` lets a
hat or headband recolour with the outfit.

## Character file

- **Format**: binary glTF (`.glb`), one file per character, in `projects/kid/public/avatars/3d/<id>.glb`.
- **Budget**: ≤ 25k triangles, textures ≤ 1024×1024, aim for ≤ 3 MB per file.
- **Orientation**: facing +Z (Blender's glTF exporter handles this when the character faces −Y in Blender, i.e. front view).
  If an export comes out turned, set `yaw` in its manifest rather than re-exporting.
- **Scale**: doesn't matter; the stage scales every character to 2 units tall, feet on the floor.
- **Skeleton**: humanoid, so one set of moves works for every character. Keep the bone names Meshy's auto-rig gives you.

## Moves (animation clips)

Name the actions exactly (case-insensitive): `idle` (loops), `wave`, `cheer`, `dance`, `celebrate` (one-shots,
which ease back to idle). Missing clips just don't show up; extra clips are ignored.

## Colour regions

Two ways, depending on how the character is textured.

**Region mask (Meshy and anything else baked into one texture).** A PNG next to the `.glb`, in the same UV layout as
the colour texture, whose red/green/blue channels mark main/trim/accent (white = fully that region, black = untouched).
Point the manifest's `regionMask` at it. Inside a region the texture's colour is replaced by the kid's colour, scaled
by how light that pixel is compared with the region's average, so shading and printed detail survive. Keep skin, eyes
and hair out of every channel. Make it as large as the colour texture (1024×1024, ~220 KB with a few
grey levels) and let each area bleed past its UV island: a smaller or tighter mask leaves light lines along the seams.
The space explorer's mask was made by sorting texture pixels by colour (white → main, vivid orange → trim,
charcoal → accent) and blanking every face the Head bone moves.

**Region materials (hand-made characters).** Name up to three materials `region_main`, `region_trim`,
`region_accent`. The kid's colour **multiplies** the material's base colour/texture, so paint those areas in light
greys. Anything that should never change colour uses other material names.

## Portrait

Every screen but the locker shows a still, so it needs no WebGL: `<id>-portrait.png` (320×320, transparent, top of the
head or hat down to the chest, idle pose) and `<id>-portrait-regions.png`, the colour mask seen from the same camera.
The app recolours it on a 2D canvas (`portrait.ts`). The script renders both; the locker's picker uses the portrait too.
Once the files are in, add the printed manifest line and put the character in `PLAYABLE`.

## Sockets (where gear attaches)

Add an **Empty** for each, parented to the right bone (Ctrl+P → Bone), named exactly:

| Empty | Parent bone | Origin goes… |
|---|---|---|
| `socket_head` | head | on top of the head, where a hat's brim sits |
| `socket_face` | head | in front of the eyes, where glasses sit |
| `socket_back` | spine/chest | on the back surface, between the shoulder blades |
| `socket_hand` | right hand | in the palm, where a held item's grip sits |

Rotate the empty so its local +Y points "up" for the gear (out of the head, along a held item) and +Z points forward.
Scale the empty to fit: gear is modelled for a standard head, so a big-headed character gets `socket_head` scaled
up, a small one scaled down. That per-character scale is how one hat fits every body.
The stage resizes the whole model to 2 units tall, sockets included, so an empty's world scale in Blender is
(character height ÷ 2) × fit: on the 1.7 m space explorer that's 0.85 × 0.6 for the head.

## Gear file (later)

Same units as the stage (character = 2 units tall), origin at the attach point, +Y up, +Z forward.
The spike uses primitive placeholders (`accessories.ts`) built to the same rule.
