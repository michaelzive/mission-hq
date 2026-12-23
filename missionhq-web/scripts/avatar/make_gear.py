"""
Models the shop gear for each 3D character and fits it to that character's own head and body (see
projects/kid/src/app/shared/avatar3d/ASSETS.md, "Gear"). Run it again for a character whenever its .glb changes:

  blender --background --factory-startup --python scripts/avatar/make_gear.py -- --id wizard

It reads <id>.glb and its masks and portrait framing from public/avatars/3d and writes, for each character:
  <id>-gear.glb             every item, one node per item named <slot>_<assetKey>, skinned to the character's bones
  gear/<id>/<item>.webp     the item as the portrait camera sees it (plus <item>-tint.webp if it takes a colour)
  gear/<id>/bare.webp       the portrait without the hair or hat that would poke through a closed hat (plus its mask)

Everything is built from a few shapes and flat colours, so a character's whole wardrobe is a few hundred KB.
"""
import argparse
import base64
import json
import os
import struct
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.kdtree import KDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prepare_character as pc  # noqa: E402

# Where each face is, measured from a front view: multiples of head width, relative to socket_face.
#   eyes: height of the pupils; apart: half the distance between them; brim: where a hat's front edge sits, in
#   multiples of `apart` above the eyes; skull: top of the head without topknots, antennas or hats.
#   bun: a ball of hair at the back that stays on, and sticks out, under a hat: how far behind the head's middle and
#   above socket_face its centre is, and its radius.
#   hat_regions: the character's own hat, by mask region, comes off under a closed hat.
FACES = {
    "space-explorer": dict(eyes=0.03, apart=0.17, brim=2.1, skull=0.66),
    "superhero": dict(eyes=-0.02, apart=0.15, brim=2.1, skull=0.57),
    "field-scout": dict(eyes=-0.51, apart=0.152, brim=2.1, skull=0.195),
    "ninja": dict(eyes=-0.04, apart=0.143, brim=2.0, skull=0.50),
    "robot": dict(eyes=0.0, apart=0.171, brim=1.15, skull=0.41),
    "wizard": dict(eyes=-0.45, apart=0.10, brim=2.1, skull=-0.02, hat_regions=(0, 1)),
    "paladin": dict(eyes=-0.41, apart=0.192, brim=2.0, skull=0.18, bun=(0.40, 0.15, 0.31)),
}
CLOSED_HATS = ("cap", "beanie", "helmet")  # the app hides the hair above the brim under these
WIDE = 1.25                                # gear pictures show this much more than the portrait, for tall hats
RIM_TILT = 0.14                            # a hat's rim drops this much per unit towards the back

COLOURS = {  # name: (hex, metallic, roughness, emission)
    "black": ("#17191e", 0.1, 0.45, 0), "charcoal": ("#33373d", 0.1, 0.6, 0), "olive": ("#4c5634", 0, 0.8, 0),
    "canvas": ("#8a7446", 0, 0.85, 0), "leather": ("#5a3a22", 0, 0.7, 0), "steel": ("#a3adb8", 0.55, 0.35, 0),
    "dark_steel": ("#4a525e", 0.5, 0.4, 0), "gold": ("#ffc02e", 0.45, 0.3, 0), "ruby": ("#e0263c", 0.1, 0.2, 0),
    "sky": ("#5fb4ee", 0.1, 0.12, 0), "cyan": ("#29c7e6", 0.1, 0.15, 0.7), "flame": ("#ff7a1c", 0, 0.6, 1.2),
    "flame_core": ("#ffd23f", 0, 0.6, 1.6), "glow": ("#ffe36b", 0, 0.4, 0.8), "pouch": ("#23262b", 0, 0.75, 0),
}
TINTS = {"headgear_cap": "#3f6b3a", "headgear_beanie": "#c2452d", "headgear_helmet": "#5b6b45", "headgear_mask": "#d42a3c",
         "headgear_antenna": "#7a4fd0", "eyes_goggles": "#e2711d", "body_cape": "#c81e33", "back_jetpack": "#d42a3c"}


# ---- shapes: each returns (vertices, faces) ---------------------------------------------------------------------

def grid(points, wrap=False):
    """A sheet from an (rows, columns, 3) array."""
    r, c = points.shape[:2]
    cols = c if wrap else c - 1
    faces = [(i * c + j, i * c + (j + 1) % c, (i + 1) * c + (j + 1) % c, (i + 1) * c + j) for i in range(r - 1) for j in range(cols)]
    return points.reshape(-1, 3), faces


def slab(outer, inner):
    """A sheet with thickness: two matching grids joined around the edge."""
    r, c = outer.shape[:2]
    v = np.concatenate([outer.reshape(-1, 3), inner.reshape(-1, 3)])
    n = r * c
    f = grid(outer)[1]
    faces = f + [tuple(n + i for i in reversed(q)) for q in f]
    edge = [j for j in range(c)] + [i * c + c - 1 for i in range(1, r)] + [(r - 1) * c + j for j in range(c - 2, -1, -1)] + [i * c for i in range(r - 2, 0, -1)]
    faces += [(b, a, n + a, n + b) for a, b in zip(edge, edge[1:] + edge[:1])]
    return v, faces


def spow(x, e):
    return np.sign(x) * np.abs(x) ** e


def blob(centre, size, e1=1.0, e2=1.0, rot=None, nu=16, nv=10):
    """A superellipsoid: e=1 is an ellipsoid, 0.3 a rounded box, e1 (up) and e2 (around) separately."""
    a = np.linspace(-np.pi, np.pi, nu, endpoint=False)
    b = np.linspace(-np.pi / 2, np.pi / 2, nv)
    p = np.array([[(spow(np.cos(t), e1) * spow(np.cos(u), e2), spow(np.cos(t), e1) * spow(np.sin(u), e2), spow(np.sin(t), e1)) for u in a] for t in b])
    p = p * np.asarray(size)
    if rot is not None:
        p = p @ np.asarray(rot).T
    return grid(p + np.asarray(centre), wrap=True)


def lathe(centre, profile, axis=(0, 0, 1), n=24):
    """Spins (radius, height) pairs around an axis."""
    rot = np.array(Vector((0, 0, 1)).rotation_difference(Vector(axis)).to_matrix())
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    p = np.array([[(r * np.cos(t), r * np.sin(t), h) for t in a] for r, h in profile])
    return grid(p @ rot.T + np.asarray(centre), wrap=True)


def ribbon(path, out, width, thick, closed=False):
    """A flat band along a path. `out` is the outward direction at each point; width runs across the path."""
    path, out = np.asarray(path, float), unit(np.asarray(out, float))
    along = np.roll(path, -1, 0) - np.roll(path, 1, 0) if closed else np.gradient(path, axis=0)
    side = unit(np.cross(unit(along), out))
    w = np.broadcast_to(np.asarray(width, float), len(path))[:, None] / 2
    ring = np.stack([path - side * w, path - side * w * .92 + out * thick, path + side * w * .92 + out * thick, path + side * w], 1)
    if closed:
        ring = np.concatenate([ring, ring[:1]])
    v, f = grid(ring, wrap=True)
    if not closed:
        f = f + [(0, 1, 2, 3), tuple(len(v) - 4 + i for i in (3, 2, 1, 0))]
    return v, f


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def smooth(field, times=2):
    for _ in range(times):
        p = np.pad(field, 1, mode="edge")
        field = (4 * p[1:-1, 1:-1] + 2 * (p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:]) + p[:-2, :-2] + p[2:, 2:] + p[:-2, 2:] + p[2:, :-2]) / 16
    return field


# ---- the character's measurements -------------------------------------------------------------------------------

class Body:
    """Rest-pose measurements. Blender axes: +Z up, the character faces -Y, its left hand is at +X."""

    def __init__(self, cid, folder):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        glb = os.path.join(folder, f"{cid}.glb")
        bpy.ops.import_scene.gltf(filepath=glb)
        self.arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
        self.meshes = [o for o in self.arm.children_recursive if o.type == "MESH" and o.vertex_groups]
        self.arm.data.pose_position = "REST"
        bpy.context.view_layer.update()
        self.verts, self.head_w = pc.vertices(self.meshes, self.arm)
        self.weights = self.bone_weights()
        self.face = FACES[cid]
        self.measure_head(glb, os.path.join(folder, f"{cid}-regions.png"))
        self.measure_torso()

    def at(self, suffix):
        b = pc.bone(self.arm, suffix)
        return np.array(self.arm.matrix_world @ self.arm.data.bones[b.name].head_local)

    def bone_weights(self):
        names = [b.name for b in self.arm.data.bones]
        out = np.zeros((len(self.verts), len(names)))
        i = 0
        for o in self.meshes:
            index = {g.index: names.index(g.name) for g in o.vertex_groups if g.name in names}
            for v in o.data.vertices:
                for g in v.groups:
                    if g.group in index:
                        out[i, index[g.group]] = g.weight
                i += 1
        self.bones = [n.split(":")[-1] for n in names]
        return out

    # -- head --

    def measure_head(self, glb, mask_path):
        head = self.verts[self.head_w > 0.5]
        self.wh = wh = np.ptp(head[:, 0])
        socket = np.array(next(o for o in bpy.context.scene.objects if o.name.startswith("socket_face")).matrix_world.translation)
        f = self.face
        self.hx = socket[0]
        self.eye_z = socket[2] + f["eyes"] * wh
        self.e = f["apart"] * wh                       # half the distance between the pupils: the size of the face
        self.skull = socket[2] + f["skull"] * wh
        self.brim_z = self.eye_z + f["brim"] * self.e

        tris = read_triangles(glb)
        kd = kdtree(self.verts)
        gap = max(kd.find(p)[2] for p in tris["points"][::97])
        if gap > 1e-3:
            sys.exit(f"{glb}: Blender's rest pose doesn't match the file's vertices (off by {gap:.4f})")
        on_head = np.array([self.head_w[kd.find(p)[1]] > 0.5 for p in tris["points"]])
        own_hat = np.zeros(len(tris["points"]), bool)
        if f.get("hat_regions"):
            mask = load_pixels(mask_path)
            h, w = mask.shape[:2]
            x = np.clip((tris["uv"][:, 0] * w).astype(int), 0, w - 1)
            y = np.clip(((1 - tris["uv"][:, 1]) * h).astype(int), 0, h - 1)
            own_hat = on_head & (mask[y, x][:, list(f["hat_regions"])].max(1) > 0.4)

        # The head itself, without its own hat: what a new hat has to go around.
        bare = tris["points"][on_head & ~own_hat]
        rough_mid = np.median(bare[:, 1])
        middle = (head[:, 1].min() + head[:, 1].max()) / 2

        def bun(p):
            if "bun" not in f:
                return np.zeros(len(p), bool)
            y, z, r = np.array(f["bun"]) * wh
            y, z = middle + y, socket[2] + z
            return (np.hypot(p[:, 1] - y, p[:, 2] - z) < r) | (p[:, 1] > y)   # the ball, and any braid hanging from it

        bare = bare[~bun(bare)]
        self.rim_plane = lambda y, mid: self.brim_z - RIM_TILT * (y - (mid - 0.45 * wh))
        z = self.rim_plane(bare[:, 1], rough_mid)
        band = bare[(bare[:, 2] > z - 0.10 * wh) & (bare[:, 2] < z + 0.12 * wh)]
        lo, hi = np.percentile(band[:, 1], [1, 98])
        self.hy = (lo + hi) / 2
        # The narrower side, so a knot or ponytail on one side doesn't widen the hat.
        wide = min(np.percentile(s * (band[:, 0] - self.hx)[s * (band[:, 0] - self.hx) > 0], 96) for s in (-1, 1))
        half = np.array([wide, (hi - lo) / 2])
        n = 2.3
        r = (np.abs((band[:, :2] - [self.hx, self.hy]) / half) ** n).sum(1) ** (1 / n)
        self.ha, self.hb = half * np.clip(np.percentile(r, 92), 1, 1.12) + 0.02 * wh

        p = tris["points"]
        above = on_head & (p[:, 2] > self.rim_plane(p[:, 1], self.hy) + 0.05 * self.ha) & ~bun(p)
        # Ribbons and knots that stick out past a hat would hang in the air once the hair they grow from is hidden.
        spread = np.hypot((p[:, 0] - self.hx) / self.ha, (p[:, 1] - self.hy) / self.hb)
        above |= on_head & (spread > 1.3) & (p[:, 2] > self.brim_z - 0.8 * self.e) & ~bun(p)
        gone = above | own_hat
        # A straggly edge of a removed hat mustn't be left behind, so for its own hat one corner is enough.
        t = tris["index"]
        self.hidden = above[t].all(1) | (own_hat[t].sum(1) >= 2) | gone[t].all(1)
        self.triangles = p[t].mean(1)
        self.head_pts = p[on_head]
        self.bare_pts = p[on_head & ~gone]
        self.bun = bun

    def front(self, x, z, pts=None, r=None):
        """How far forward (smallest y) the face reaches around (x, z)."""
        pts = self.bare_pts if pts is None else pts
        r = r or 0.35 * self.e
        near = pts[(np.abs(pts[:, 0] - x) < r) & (np.abs(pts[:, 2] - z) < r) & (pts[:, 1] < self.hy)]
        return near[:, 1].min() if len(near) else np.nan

    # -- torso --

    def measure_torso(self):
        left, right = self.at("LeftArm"), self.at("RightArm")
        self.sw = np.linalg.norm(left - right)
        self.cx = (left[0] + right[0]) / 2
        self.shoulder_z = (left[2] + right[2]) / 2
        torso = [self.bones.index(b) for b in ("Hips", "Spine", "Spine1", "Spine2", "Neck", "LeftShoulder", "RightShoulder")]
        self.torso = self.weights[:, torso].sum(1) > 0.5
        # Clothes over the shoulder blades often follow the arms, but a vest or cape still has to clear them.
        arms = [self.bones.index(b) for b in ("LeftArm", "RightArm")]
        self.torso |= (self.weights[:, arms].sum(1) > 0.3) & (np.abs(self.verts[:, 0] - self.cx) < 0.42 * self.sw)
        self.tv = np.concatenate([self.verts[self.torso], self.scatter(self.torso)])
        self.waist_z = self.at("Spine")[2]
        self.cy = np.median(self.tv[np.abs(self.tv[:, 2] - self.at("Spine1")[2]) < 0.15 * self.sw][:, 1])

    def scatter(self, chosen, per_width=60):
        """Extra points all over the chosen vertices' faces: a flat jacket back can be two big triangles with no vertices in between."""
        out, start, rng = [], 0, np.random.default_rng(5)
        step = (self.sw / per_width) ** 2
        for o in self.meshes:
            o.data.calc_loop_triangles()
            tri = np.array([t.vertices[:] for t in o.data.loop_triangles]) + start
            start += len(o.data.vertices)
            tri = tri[chosen[tri].all(1)]
            a, b, c = (self.verts[tri[:, i]] for i in range(3))
            count = np.ceil(np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2 / step).astype(int)
            which = np.repeat(np.arange(len(tri)), count)
            u, v = rng.random((2, len(which), 1))
            flip = u + v > 1
            u, v = np.where(flip, 1 - u, u), np.where(flip, 1 - v, v)
            out.append(a[which] + u * (b - a)[which] + v * (c - a)[which])
        return np.concatenate(out)

    def surface(self, x, z, side, pts=None, r=0.09):
        """How far the torso reaches at (x, z), forwards (side -1) or backwards (+1), as a y."""
        pts = self.tv if pts is None else pts
        rr = r * self.sw
        near = pts[(np.abs(pts[:, 0] - x) < rr) & (np.abs(pts[:, 2] - z) < rr)]
        near = near[(near[:, 1] - self.cy) * side > 0]
        return (np.percentile(near[:, 1] * side, 95) * side) if len(near) else np.nan

    def sheet(self, xs, zs, side, margin):
        """surface() over a grid of rows zs with columns xs[row], gaps filled and smoothed; returns points."""
        y = fill(np.array([[self.surface(x, z, side) for x in row] for row, z in zip(xs, zs)]))
        rough = y.copy()
        y = smooth(y, 2)
        y = np.maximum(y * side, rough * side - 0.02 * self.sw) * side + side * margin
        return np.stack([xs, y, np.broadcast_to(np.asarray(zs)[:, None], xs.shape)], -1)

    def column(self, x, zs, side):
        """surface() down one line, looking wider where the clothes leave a gap."""
        r, y = 0.09, np.array([np.nan])
        while np.isnan(y).all():
            y, r = np.array([self.surface(x, z, side, r=r) for z in zs]), r * 1.5
        return fill(y[None])[0]

    def top(self, x, y, r=0.07):
        rr = r * self.sw
        near = self.tv[(np.abs(self.tv[:, 0] - x) < rr) & (np.abs(self.tv[:, 1] - y) < rr)]
        if not len(near):
            return self.top(x, y, r * 1.5)              # nothing right here, such as a gap in the clothes: look wider
        return np.percentile(near[:, 2], 95)

    def strap(self, x, front_z, back_z, margin, n=22):
        """A path over the shoulder at x, from front_z down the chest to back_z down the back, and its outward direction."""
        x = self.cx + x
        zs_f = np.linspace(front_z, self.shoulder_z + 0.02 * self.sw, n // 2)
        zs_b = np.linspace(self.shoulder_z + 0.02 * self.sw, back_z, n // 2)
        yf = self.column(x, zs_f, -1)
        yb = self.column(x, zs_b, 1)
        ys = np.linspace(yf[-1], yb[0], 9)[1:-1]
        zt = fill(np.array([[self.top(x, y) for y in ys]]))[0]
        zt = np.maximum(zt, self.shoulder_z)
        pts = np.concatenate([np.stack([yf, zs_f], 1), np.stack([ys, zt], 1), np.stack([yb, zs_b], 1)])
        for _ in range(3):
            pts[1:-1] = (pts[:-2] + 2 * pts[1:-1] + pts[2:]) / 4
        d = unit(np.gradient(pts, axis=0))
        out = np.stack([-d[:, 1], d[:, 0]], 1)         # left of travel: forward at the front, up on top, back behind
        pts = pts + out * margin
        path = np.concatenate([np.full((len(pts), 1), x), pts], 1)
        return path, np.concatenate([np.zeros((len(pts), 1)), out], 1)


def fill(a):
    """Fills gaps along each row from the nearest measured value, then empty rows from the row before."""
    a = a.copy()
    for i, row in enumerate(a):
        ok = ~np.isnan(row)
        if ok.any():
            a[i] = np.interp(np.arange(len(row)), np.flatnonzero(ok), row[ok])
    good = [i for i in range(len(a)) if not np.isnan(a[i]).any()]
    for i in range(len(a)):
        if np.isnan(a[i]).any():
            a[i] = a[min(good, key=lambda g: abs(g - i))]
    return a


def kdtree(points):
    kd = KDTree(len(points))
    for i, p in enumerate(points):
        kd.insert(p, i)
    kd.balance()
    return kd


def read_triangles(path):
    """The file's own vertices and triangle order (Blender reorders them), in Blender's axes."""
    with open(path, "rb") as f:
        data = f.read()
    size = struct.unpack_from("<I", data, 12)[0]
    doc, blob_at = json.loads(data[20:20 + size]), 20 + size + 8
    prims = [p for m in doc["meshes"] for p in m["primitives"]]
    if len(prims) != 1:
        sys.exit(f"{path}: expected one mesh with one material, found {len(prims)}")

    def read(i):
        a = doc["accessors"][i]
        v = doc["bufferViews"][a["bufferView"]]
        kind = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}[a["componentType"]]
        n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
        at = blob_at + v.get("byteOffset", 0) + a.get("byteOffset", 0)
        step = v.get("byteStride") or n * kind().itemsize
        raw = np.lib.stride_tricks.as_strided(np.frombuffer(data, np.uint8, offset=at), (a["count"], n * kind().itemsize), (step, 1))
        return np.ascontiguousarray(raw).view(kind).reshape(a["count"], n)

    # The file may store the mesh in another pose or scale than its skeleton, so apply the skin to get the rest pose.
    skin, attrs = doc["skins"][0], prims[0]["attributes"]
    parent = {c: i for i, n in enumerate(doc["nodes"]) for c in n.get("children", ())}

    def world(i):
        n = doc["nodes"][i]
        if "matrix" in n:
            m = Matrix(np.array(n["matrix"]).reshape(4, 4).T.tolist())
        else:
            x, y, z, w = n.get("rotation", (0, 0, 0, 1))
            m = Matrix.LocRotScale(Vector(n.get("translation", (0, 0, 0))), Quaternion((w, x, y, z)), Vector(n.get("scale", (1, 1, 1))))
        return world(parent[i]) @ m if i in parent else m

    joints = np.array([world(j) for j in skin["joints"]]) @ read(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1)
    pos = np.c_[read(attrs["POSITION"]), np.ones(doc["accessors"][attrs["POSITION"]]["count"])]
    blend = np.einsum("vk,vkij->vij", read(attrs["WEIGHTS_0"]), joints[read(attrs["JOINTS_0"])])
    p = np.einsum("vij,vj->vi", blend, pos)
    p = np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)
    return dict(points=p, uv=read(attrs["TEXCOORD_0"]), index=read(prims[0]["indices"]).reshape(-1, 3).astype(int))


def load_pixels(path):
    img = bpy.data.images.load(path)
    img.colorspace_settings.name = "Non-Color"
    px = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(img.size[1], img.size[0], 4)
    bpy.data.images.remove(img)
    return px


# ---- the gear ---------------------------------------------------------------------------------------------------
# Each builder returns [(material, shape, follows)]; follows is a bone, or "body" to bend with the torso.

def shell(b, grow, height, power=1.0, rows=12, cols=40, z_pad=0.0, ripple=None):
    """A dome that sits on the hat rim: rows of points from rim to top, plus the rim itself."""
    a, d = b.ha + grow, b.hb + grow
    t = np.linspace(0, 2 * np.pi, cols, endpoint=False)
    ex = 2 / 2.3
    ring = np.stack([a * spow(np.sin(t), ex), -d * spow(np.cos(t), ex)], 1)
    rim_z = b.rim_plane(b.hy + ring[:, 1], b.hy) + z_pad
    top = b.skull + height
    out = []
    for s in np.linspace(0, 1, rows):
        ang = s * np.pi / 2
        k, up = np.cos(ang) ** power, np.sin(ang)
        if ripple is not None:
            k *= 1 + ripple * np.cos(t * 14) * np.cos(ang)
        out.append(np.stack([b.hx + ring[:, 0] * k, b.hy + ring[:, 1] * k, rim_z + (top - rim_z) * up], 1))
    return np.array(out), t


def lining(b, rows):
    """A dark lid just inside the rim, so nobody sees into an empty hat from below."""
    mid = rows[1].mean(0)
    ring = mid + (rows[1] - mid) * 0.97
    return grid(np.stack([ring, np.broadcast_to(mid, ring.shape)]), wrap=True)


def cap(b):
    u = b.ha
    rows, t = shell(b, 0.05 * u, 0.20 * u, 0.72)
    a, d = b.ha + 0.05 * u, b.hb + 0.05 * u
    ang = np.linspace(-1.05, 1.05, 21)
    ex = 2 / 2.3
    base = np.stack([a * spow(np.sin(ang), ex), -d * spow(np.cos(ang), ex)], 1)
    bill = []
    for s in np.linspace(0, 1, 7):
        reach = 0.60 * u * s * np.cos(ang / 1.05 * np.pi / 2) ** 0.55
        x, y = base[:, 0] * (0.97 + 0.04 * s), base[:, 1] * 0.97 - reach
        z = b.rim_plane(b.hy + base[:, 1], b.hy) + 0.07 * u - 0.03 * u * s - 0.10 * u * (ang / 1.05) ** 2 * (0.3 + s)
        bill.append(np.stack([b.hx + x, b.hy + y, z], 1))
    bill = np.array(bill)
    under = bill - [0, 0, 0.045 * u]
    top = rows[-1].mean(0)
    band = rows[0] + (rows[0] - rows[0].mean(0)) * 0.012
    out = np.array([b.hx, b.hy, 0]) - rows[0]
    out[:, 2] = 0
    return [("tint", grid(rows, wrap=True), "Head"), ("black", lining(b, rows), "Head"),
            ("tint_dark", slab(bill, under), "Head"),
            ("tint_dark", ribbon(band + [0, 0, 0.05 * u], -out, 0.11 * u, 0.015 * u, closed=True), "Head"),
            ("charcoal", blob(top, (0.08 * u, 0.08 * u, 0.04 * u)), "Head")]


def beanie(b):
    u = b.ha
    rows, t = shell(b, 0.07 * u, 0.26 * u, 0.6, rows=14, cols=56, ripple=0.018)
    cuff, t = shell(b, 0.09 * u, 0, cols=56)
    ring = cuff[0]
    mid = ring.mean(0)
    rib = 1 + 0.018 * np.cos(t * 14)[:, None]
    prof = [(0.98, -0.07), (1.06, -0.05), (1.09, 0.05), (1.09, 0.18), (1.05, 0.27), (0.95, 0.28), (0.80, 0.24)]
    rows2 = np.array([mid + (ring - mid) * [r, r, 1] * np.concatenate([rib, rib, np.ones_like(rib)], 1) + [0, 0, h * u] for r, h in prof])
    return [("tint", grid(rows, wrap=True), "Head"), ("black", lining(b, rows), "Head"), ("tint_dark", grid(rows2, wrap=True), "Head")]


def helmet(b):
    u = b.ha
    rows, t = shell(b, 0.13 * u, 0.24 * u, 0.5, rows=14, cols=48)
    # Lower over the ears and the back of the head, clear of the eyes at the front.
    drop = np.clip((1 - np.cos(t)) / 2, 0, 1) ** 1.2 * 0.38 * u
    fade = np.linspace(1, 0, len(rows)) ** 2
    rows[:, :, 2] -= fade[:, None] * drop[None]
    rim = rows[0]
    out = rim - rim.mean(0)
    out[:, 2] = 0
    o = unit(out)
    front = np.array([b.hx, rows[5][0][1], rows[5][0][2]])
    parts = [("tint", grid(rows, wrap=True), "Head"), ("black", lining(b, rows + [0, 0, 0.03 * u]), "Head"),
             ("charcoal", ribbon(rim, o, 0.09 * u, 0.045 * u, closed=True), "Head"),
             ("charcoal", blob(front + [0, 0.0, 0], (0.17 * u, 0.07 * u, 0.13 * u), 0.35, 0.35), "Head"),
             ("steel", blob(front + [0, -0.06 * u, 0], (0.08 * u, 0.04 * u, 0.06 * u), 0.35, 0.35), "Head")]
    for s in (-1, 1):   # side rails
        i = [k for k in range(len(t)) if (np.sin(t[k]) * s) > 0.72]
        i.sort(key=lambda k: rows[3][k][1])
        path = rows[3][i]
        parts.append(("dark_steel", ribbon(path, o[i], 0.10 * u, 0.05 * u), "Head"))
    return parts


def crown(b):
    """Sits where the top of the head (or the wizard's own hat) has narrowed to crown size."""
    u = b.ha
    pts = b.head_pts
    z = b.brim_z + 0.05 * u
    top = b.skull
    own = b.face.get("hat_regions")
    if own:
        top = pts[:, 2].max()
        z = b.brim_z + 0.45 * u
    want = 0.68 * u
    c, r = np.array([b.hx, b.hy]), want
    pts = pts[~b.bun(pts) & (pts[:, 2] < top + 0.02 * u)]
    while z < top:
        ring = pts[np.abs(pts[:, 2] - z) < 0.06 * u][:, :2]
        if len(ring) > 8:
            lo, hi = np.percentile(ring, 4, 0), np.percentile(ring, 96, 0)
            c = (lo + hi) / 2 if own else np.array([b.hx, (lo[1] + hi[1]) / 2])
            r = np.percentile(np.linalg.norm(ring - c, axis=1), 88)
            if r <= want:
                break
        z += 0.03 * u
    r = np.clip(r, 0.55 * u, 0.75 * u) + 0.02 * u
    # Then down a little until the head fills the ring on every side, so it doesn't hover.
    lowest = max(z - 0.16 * u, b.brim_z + 0.05 * u)
    d = np.array([[np.sin(t), -np.cos(t)] for t in np.linspace(0, 2 * np.pi, 16, endpoint=False)])
    while z > lowest:
        ring = pts[np.abs(pts[:, 2] - z) < 0.06 * u][:, :2] - c
        if len(ring) > 8 and min((ring @ v).max() for v in d) > 0.93 * r:
            break
        z -= 0.02 * u
    z -= 0.06 * u
    n = 60
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    points = 6
    tip = np.abs(((a * points / (2 * np.pi)) % 1) - 0.5) * 2          # 0 in the valleys, 1 on the tips
    h = 0.24 * u + 0.30 * u * tip ** 1.3
    ring = lambda rad, height: np.stack([c[0] + rad * np.sin(a), c[1] - rad * np.cos(a), z + height], 1)
    lean = 1 + 0.10 * tip
    wall = np.array([ring(r * 0.95, 0 * a), ring(r, 0 * a), ring(r * 1.01, 0.12 * u + 0 * a), ring(r * lean, h), ring(r * lean * 0.95, h), ring(r * 0.95, 0 * a)])
    out = np.stack([np.sin(a), -np.cos(a), 0 * a], 1)
    parts = [("gold", grid(wall, wrap=True), "Head"), ("gold", ribbon(ring(r, 0.05 * u + 0 * a), out, 0.10 * u, 0.03 * u, closed=True), "Head")]
    for k in range(points):
        t = 2 * np.pi * k / points
        d = np.array([np.sin(t), -np.cos(t), 0])
        parts.append(("gold", blob(np.array([*c, z + 0.56 * u]) + d * r * 1.09, (0.05 * u,) * 3, nu=10, nv=7), "Head"))
        parts.append(("ruby" if k % 2 == 0 else "sky", blob(np.array([*c, z + 0.17 * u]) + d * r * 1.03, (0.06 * u,) * 3, nu=10, nv=7), "Head"))
    return parts


def antenna(b):
    u = b.ha
    pts = b.head_pts
    near = pts[(np.abs(pts[:, 0] - b.hx) < 0.12 * u) & (np.abs(pts[:, 1] - b.hy) < 0.15 * u)]
    if b.face.get("hat_regions"):
        tip = pts[pts[:, 2] > pts[:, 2].max() - 0.05 * u]
        x, y, z = tip.mean(0)
    else:
        x, y, z = b.hx, b.hy, max(near[:, 2].max(), b.skull - 0.05 * u)
    s = np.linspace(0, 1, 14)
    path = np.stack([x + 0 * s, y - 0.14 * u * np.sin(s * np.pi / 2) * s, z + 0.62 * u * s], 1)
    coil = [(0.035 * u * (1 + 0.35 * np.cos(k * 40)), k) for k in s]
    rings = np.array([[p + [w * np.cos(t), w * np.sin(t), 0] for t in np.linspace(0, 2 * np.pi, 10, endpoint=False)] for p, (w, _) in zip(path, coil)])
    return [("dark_steel", lathe((x, y, z - 0.06 * u), [(0.26 * u, 0), (0.24 * u, 0.06 * u), (0.15 * u, 0.12 * u), (0.04 * u, 0.15 * u), (0, 0.15 * u)]), "Head"),
            ("steel", grid(rings, wrap=True), "Head"), ("tint", blob(path[-1], (0.14 * u,) * 3), "Head"),
            ("glow", lathe(path[-1], [(0.143 * u, -0.025 * u), (0.155 * u, 0), (0.143 * u, 0.025 * u)]), "Head")]


# -- eyes --

class Face:
    """A smooth curve across the face at eye height that eyewear follows, and the band around the head behind it."""

    def __init__(self, b, gap):
        e = b.e
        self.b = b
        xs = np.linspace(-1.9, 1.9, 9) * e
        ys = np.array([b.front(b.hx + x, b.eye_z) for x in xs])
        ok = ~np.isnan(ys)
        centre = ys[np.abs(xs) < 1.3 * e].min()
        # The parabola that wraps furthest around the face without having to stand off in front of it.
        use = ok & (np.abs(xs) < 1.7 * e)
        for k in np.arange(0.60, 0.04, -0.02) / e:
            y0 = np.min(ys[use] - k * xs[use] ** 2)
            if y0 > centre - 0.10 * e:
                break
        self.k, self.y0 = k, y0 - gap * e

    def point(self, x, z=0.0, off=0.0):
        """x and z from between the eyes, in metres; off is further out from the face."""
        n = self.normal(x)
        x, z = np.asarray(x, float), np.asarray(z, float)
        p = np.stack(np.broadcast_arrays(self.b.hx + x, self.y0 + self.k * x ** 2, self.b.eye_z + z), -1)
        return p + n * np.asarray(off)[..., None] if np.ndim(off) else p + n * off

    def normal(self, x):
        x = np.asarray(x, float)
        return unit(np.stack([2 * self.k * x, -np.ones_like(x), np.zeros_like(x)], -1))

    def plate(self, outline, thick, off=0.0, centre=(0, 0), dome=0.0):
        """A filled shape given as an (n, 2) outline, wrapped onto the curve."""
        c = np.asarray(centre)
        rings = [np.asarray(outline) * s + c for s in (1, 0.98, 0.7, 0.35, 0.001)]
        lift = [0, thick, thick + dome * .5, thick + dome * .88, thick + dome]
        g = np.array([self.point(r[:, 0], r[:, 1], off + l) for r, l in zip(rings, lift)])
        back = np.array([self.point(rings[0][:, 0], rings[0][:, 1], off), self.point(rings[-1][:, 0], rings[-1][:, 1], off)])
        a, b_ = grid(g[:, ::-1], wrap=True), grid(back, wrap=True)
        return np.concatenate([a[0], b_[0]]), a[1] + [tuple(i + len(a[0]) for i in q) for q in b_[1]]

    def frame(self, outer, inner, thick, off=0.0, centre=(0, 0)):
        """A rim between two outlines."""
        c = np.asarray(centre)
        o, i = np.asarray(outer) + c, np.asarray(inner) + c
        mid = lambda s: o + (i - o) * s
        g = np.array([self.point(p[:, 0], p[:, 1], off + l) for p, l in ((o, 0), (mid(.12), thick), (mid(.88), thick), (i, 0), (o, 0))])
        return grid(g[:, ::-1], wrap=True)

    def arms(self, x, z, width, thick, material="black"):
        """Glasses arms from the frame back to the ears."""
        b, out = self.b, []
        for s in (-1, 1):
            start = self.point(s * x, z, 0.02 * b.e)
            side = b.bare_pts[(np.abs(b.bare_pts[:, 2] - start[2]) < 0.4 * b.e) & ((b.bare_pts[:, 0] - b.hx) * s > 0)]
            ear_y = b.hy + 0.05 * b.hb
            t = np.linspace(0, 1, 10)
            ys = start[1] + (ear_y - start[1]) * t
            wide = []
            for y in ys:
                near = side[np.abs(side[:, 1] - y) < 0.4 * b.e]
                wide.append(np.percentile(np.abs(near[:, 0] - b.hx), 80) if len(near) else 0)
            xs = np.maximum.accumulate(np.maximum(wide, abs(start[0] - b.hx)))
            path = np.stack([b.hx + s * xs, ys, np.full(10, start[2])], 1)
            normal = np.tile([s, 0, 0], (10, 1)).astype(float)
            normal[0] = unit(np.array([s, -1, 0]))
            out.append((material, ribbon(path, normal, width, thick), "Head"))
        return out


def rounded(w, h, p=4.0, n=40):
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    return np.stack([w * spow(np.cos(t), 2 / p), h * spow(np.sin(t), 2 / p)], 1)


def goggles(b):
    e = b.e
    f = Face(b, 0.10)
    parts = [("black", f.frame(rounded(1.85 * e, 0.86 * e), rounded(1.58 * e, 0.60 * e), 0.30 * e), "Head"),
             ("sky", f.plate(rounded(1.60 * e, 0.62 * e), 0.10 * e, 0.06 * e, dome=0.05 * e), "Head"),
             ("black", f.frame(rounded(0.16 * e, 0.62 * e, 3), rounded(0.02 * e, 0.4 * e, 3), 0.22 * e, 0.06 * e), "Head")]
    glint = np.array([(-0.16, -0.36), (0.02, -0.36), (0.34, 0.36), (0.16, 0.36)]) * e
    for x in (-0.95, 0.55):
        parts.append(("glint", f.plate(glint, 0.02 * e, 0.17 * e, centre=(x * e, 0)), "Head"))
    # The strap goes around the head just above the ears, over whatever hair is there.
    pts = b.bare_pts
    pts = pts[np.abs(pts[:, 2] - (b.eye_z + 0.15 * e)) < 0.35 * e]
    start = f.point(1.75 * e, 0, 0.1 * e)
    ang0 = np.arctan2(start[0] - b.hx, -(start[1] - b.hy))
    a = np.linspace(ang0, 2 * np.pi - ang0, 40)
    d = np.stack([np.sin(a), -np.cos(a)], 1)
    rel = pts[~b.bun(pts)][:, :2] - [b.hx, b.hy]
    support = np.array([np.percentile(rel @ v, 98) for v in d])     # the hull, seen from each side
    r = np.array([np.min(support[(c := d @ v) > 0.3] / c[c > 0.3]) for v in d]) + 0.05 * e
    r[0] = r[-1] = np.hypot(start[0] - b.hx, start[1] - b.hy)
    for _ in range(2):
        r[1:-1] = np.maximum(r[1:-1], (r[:-2] + r[2:]) / 2)
    path = np.stack([b.hx + d[:, 0] * r, b.hy + d[:, 1] * r, np.full(40, b.eye_z) + 0.25 * e * np.sin((a - ang0) / (a[-1] - ang0) * np.pi)], 1)
    parts.append(("tint", ribbon(path, np.c_[d, 0 * a], 0.62 * e, 0.07 * e), "Head"))
    return parts


def shades(b):
    e = b.e
    f = Face(b, 0.12)
    parts = []
    lens = rounded(0.82 * e, 0.56 * e, 3.2)
    lens[:, 1] *= np.where(lens[:, 1] > 0, 0.88, 1.08)
    lens[:, 0] *= 1 + 0.10 * lens[:, 1] / (0.56 * e)
    for s in (-1, 1):
        parts += [("black", f.frame(lens * [1.12, 1.16], lens * 0.92, 0.16 * e, centre=(s * 0.98 * e, 0)), "Head"),
                  ("lens", f.plate(lens * 0.95, 0.05 * e, 0.03 * e, centre=(s * 0.98 * e, 0), dome=0.04 * e), "Head"),
                  ("glint", f.plate(np.array([(-0.12, -0.24), (0.0, -0.24), (0.22, 0.26), (0.10, 0.26)]) * e, 0.012 * e, 0.10 * e, centre=((s * 0.98 - 0.3) * e, 0)), "Head")]
    x = np.linspace(-0.22, 0.22, 7) * e
    parts.append(("black", ribbon(f.point(x, 0.22 * e, 0.02 * e), f.normal(x), 0.16 * e, 0.12 * e), "Head"))
    return parts + f.arms(1.82 * e, 0.26 * e, 0.16 * e, 0.08 * e)


def visor(b):
    e = b.e
    f = Face(b, 0.12)
    parts = [("black", f.frame(rounded(2.0 * e, 0.62 * e, 5), rounded(1.82 * e, 0.42 * e, 5), 0.26 * e), "Head"),
             ("cyan", f.plate(rounded(1.85 * e, 0.44 * e, 5), 0.12 * e, 0.05 * e, dome=0.04 * e), "Head")]
    x = np.linspace(-1.65, 1.65, 24) * e
    parts.append(("glint", ribbon(f.point(x, 0.20 * e, 0.17 * e), f.normal(x), 0.08 * e, 0.03 * e), "Head"))
    return parts + f.arms(1.92 * e, 0.0, 0.36 * e, 0.12 * e)


def stars(b):
    e = b.e
    f = Face(b, 0.14)
    t = np.linspace(0, 2 * np.pi, 50, endpoint=False) + np.pi / 2
    k = np.abs((((t - np.pi / 2) * 5 / (2 * np.pi)) % 1) - 0.5) * 2
    r = 0.62 + 0.46 * k ** 1.15
    star = np.stack([r * np.cos(t), r * np.sin(t)], 1) * e
    parts = []
    for s in (-1, 1):
        c = (s * 1.02 * e, -0.02 * e)
        parts += [("gold", f.frame(star, star * 0.66, 0.18 * e, centre=c), "Head"),
                  ("glow", f.plate(star * 0.68, 0.07 * e, 0.03 * e, centre=c, dome=0.05 * e), "Head")]
    x = np.linspace(-0.3, 0.3, 7) * e
    parts.append(("gold", ribbon(f.point(x, 0.1 * e, 0.02 * e), f.normal(x), 0.15 * e, 0.12 * e), "Head"))
    return parts + f.arms(1.75 * e, 0.15 * e, 0.14 * e, 0.08 * e, "gold")


def mask(b):
    """A hero's eye mask with holes for the eyes, laid on the face."""
    e = b.e
    n = 44
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    f = Face(b, 0.05)
    parts = []
    for s in (-1, 1):
        hole = rounded(0.62 * e, 0.50 * e, 2.4, n) + [s * 1.0 * e, 0]
        # Outline of this half: straight down the middle, pointed at the temple.
        ct, st = np.cos(t), np.sin(t)
        outer = np.stack([0.94 * e + 0.96 * e * spow(ct, 0.9), 0.86 * e * spow(st, 0.9)], 1)
        outer[:, 1] += 0.34 * e * np.clip((outer[:, 0] - 1.2 * e) / (0.8 * e), 0, 1) ** 1.3
        outer[:, 0] = np.maximum(outer[:, 0], 0)
        inner_side = outer[:, 0] < 0.45 * e
        outer[inner_side, 1] *= 0.80
        if s < 0:
            outer = outer * [-1, 1]
            outer = outer[(n // 2 - np.arange(n)) % n]      # start and turn like the hole does
        parts.append(("tint", f.frame(outer, hole, 0.10 * e), "Head"))
    x = np.linspace(-0.22, 0.22, 7) * e
    parts.append(("tint", ribbon(f.point(x, 0.02 * e, 0.0), f.normal(x), 0.95 * e, 0.101 * e), "Head"))
    return parts


# -- body and back --

def vest(b):
    sw = b.sw
    top, bottom = b.shoulder_z - 0.02 * sw, b.waist_z - 0.02 * sw
    zs = np.linspace(top, bottom, 12)
    arm = b.shoulder_z - 0.30 * sw                      # under the arms, where the sides can start
    parts = []
    m = 0.035 * sw
    for side in (-1, 1):
        half = np.where(zs > arm, 0.30, 0.38) * sw
        half = np.convolve(np.pad(half, 1, mode="edge"), [.25, .5, .25], "valid")
        xs = b.cx + half[:, None] * np.linspace(-1, 1, 13)[None]
        inner = b.sheet(xs, zs, side, m * 0.2)
        outer = inner + [0, side * 0.075 * sw, 0]
        if side > 0:
            inner, outer = inner[:, ::-1], outer[:, ::-1]
        parts.append(("charcoal", slab(outer, inner), "body"))
        at = lambda x, z: np.array([b.cx + x, 0, z]) + [0, outer_y(outer, b.cx + x, z), 0]
        for z in np.linspace(top - 0.12 * sw, arm, 3):  # webbing
            x = np.linspace(-0.24, 0.24, 9) * sw * side * -1
            path = np.array([at(v, z) for v in x])
            parts.append(("black", ribbon(path, np.tile([0, side, 0], (9, 1)), 0.05 * sw, 0.012 * sw), "body"))
        if side < 0:
            low = bottom + 0.17 * sw
            for x in (-0.22, 0, 0.22):
                p = at(x * sw, low)
                parts.append(("pouch", blob(p + [0, -0.035 * sw, 0], (0.095 * sw, 0.065 * sw, 0.13 * sw), 0.35, 0.35), "body"))
                parts.append(("charcoal", blob(p + [0, -0.05 * sw, 0.09 * sw], (0.10 * sw, 0.065 * sw, 0.045 * sw), 0.4, 0.35), "body"))
                parts.append(("steel", blob(p + [0, -0.115 * sw, 0.065 * sw], (0.018 * sw, 0.012 * sw, 0.018 * sw), nu=8, nv=6), "body"))
    # Side panels, one band all the way round.
    zs = np.linspace(arm - 0.04 * sw, bottom + 0.05 * sw, 6)
    a = np.linspace(0, 2 * np.pi, 48, endpoint=False)
    d = np.stack([np.sin(a), -np.cos(a)], 1)
    rows = []
    for z in zs:
        near = b.tv[np.abs(b.tv[:, 2] - z) < 0.06 * sw][:, :2] - [b.cx, b.cy]
        sup = np.array([np.percentile(near @ v, 99) for v in d])
        r = np.array([np.min(sup[(c := d @ v) > 0.3] / c[c > 0.3]) for v in d])
        rows.append(r)
    r = smooth(np.array(rows), 2) + 0.03 * sw
    band = np.stack([b.cx + d[None, :, 0] * r, b.cy + d[None, :, 1] * r, np.broadcast_to(zs[:, None], r.shape)], -1)
    lip = lambda row, k: (row - [b.cx, b.cy, 0]) * [k, k, 1] + [b.cx, b.cy, 0]
    band = np.concatenate([[lip(band[0], .9)], band, [lip(band[-1], .9)]])
    parts.append(("black", grid(band, wrap=True), "body"))
    for x in (-0.21, 0.21):
        path, out = b.strap(x * sw, top - 0.06 * sw, top - 0.06 * sw, 0.035 * sw)
        parts.append(("charcoal", ribbon(path, out, 0.15 * sw, 0.05 * sw), "body"))
    return parts


def outer_y(sheet, x, z):
    flat = sheet.reshape(-1, 3)
    d = (flat[:, 0] - x) ** 2 + (flat[:, 2] - z) ** 2
    i = np.argsort(d)[:4]
    w = 1 / (d[i] + 1e-9)
    return (flat[i, 1] * w).sum() / w.sum()


def cape(b):
    sw = b.sw
    top, bottom = b.shoulder_z + 0.03 * sw, b.at("LeftLeg")[2] - 0.12 * sw
    rows, cols = 18, 29
    v = np.linspace(0, 1, rows)
    u = np.linspace(-1, 1, cols)
    zs = top + (bottom - top) * v
    half = sw * (0.36 + 0.34 * v ** 0.8)
    legs = [b.bones.index(n) for n in ("LeftUpLeg", "RightUpLeg", "LeftLeg", "RightLeg")]
    solid = np.concatenate([b.tv, b.verts[b.weights[:, legs].sum(1) > 0.5]])
    # The cape hangs from whatever sticks out furthest above, and never swings back in towards the legs.
    reach = np.array([b.surface(b.cx, z, 1, solid, r=0.30) for z in zs])
    reach = np.maximum.accumulate(fill(reach[None])[0]) + sw * (0.05 + 0.30 * v ** 1.4)
    for _ in range(3):
        reach[1:-1] = np.maximum(reach[1:-1], (reach[:-2] + reach[2:]) / 2)
    fold = np.cos(u * np.pi * 4.5)[None] * (0.012 + 0.065 * v[:, None]) * sw
    curl = (np.abs(u) ** 2.5)[None] * (0.20 - 0.02 * v[:, None]) * sw            # the edges wrap forward
    y = reach[:, None] + fold - curl
    x = b.cx + half[:, None] * u[None]
    z = np.broadcast_to(zs[:, None], x.shape) - (np.abs(u) ** 2)[None] * 0.05 * sw * (1 - v[:, None])
    outer = np.stack([x, y, z], -1)[:, ::-1]
    inner = outer - [0, 0.025 * sw, 0]
    follow = lambda p: cape_weights(b, p, top, bottom, half[-1])
    parts = [("tint", slab(outer, inner), follow)]
    for s in (-1, 1):
        path, out = b.strap(s * 0.23 * sw, b.shoulder_z - 0.17 * sw, b.shoulder_z - 0.03 * sw, 0.03 * sw)
        parts.append(("tint", ribbon(path, out, np.linspace(0.15, 0.34, len(path)) * sw, 0.035 * sw), "body"))
        parts.append(("gold", blob(path[0] + out[0] * 0.05 * sw, (0.075 * sw, 0.03 * sw, 0.075 * sw)), "body"))
    return parts


def cape_weights(b, p, top, bottom, half):
    """Shoulders at the top, hips from the waist down, and a little of each leg so a stride moves the hem."""
    v = np.clip((top - p[:, 2]) / (top - bottom), 0, 1)
    u = (p[:, 0] - b.cx) / half
    hips = np.clip((v - 0.12) / 0.45, 0, 1)
    leg = np.clip((v - 0.5) / 0.5, 0, 1) * 0.45
    w = np.zeros((len(p), len(b.bones)))
    w[:, b.bones.index("Spine2")] = 1 - hips
    w[:, b.bones.index("Hips")] = hips * (1 - leg)
    left = np.clip(u + 0.5, 0, 1)
    w[:, b.bones.index("LeftUpLeg")] = hips * leg * left
    w[:, b.bones.index("RightUpLeg")] = hips * leg * (1 - left)
    return w


def back_of(b):
    """Where a pack rests: clear of the back between the shoulder blades and the waist."""
    z = b.shoulder_z - 0.28 * b.sw
    ys = [b.surface(b.cx + x * b.sw, z + dz * b.sw, 1) for x in (-0.15, 0, 0.15) for dz in (-0.2, 0, 0.2)]
    return np.array([b.cx, np.nanmax(ys) + 0.05 * b.sw, z])


def harness(b, material, width=0.10):
    parts = []
    for x in (-0.25, 0.25):
        path, out = b.strap(x * b.sw, b.shoulder_z - 0.46 * b.sw, b.shoulder_z - 0.15 * b.sw, 0.125 * b.sw)
        parts.append((material, ribbon(path, out, width * b.sw, 0.03 * b.sw), "body"))
    return parts


def pack(b):
    sw, c = b.sw, back_of(b)
    d = 0.17 * sw
    c = c + [0, d, 0]
    box = lambda at, size, e=0.35: blob(c + np.array(at) * sw, np.array(size) * sw, e, e)
    parts = [("canvas", box((0, 0, 0), (0.34, 0.17, 0.38)), "Spine2"),
             ("olive", box((0, 0.01, 0.31), (0.355, 0.19, 0.10), 0.5), "Spine2"),
             ("olive", box((0, 0.17, -0.13), (0.24, 0.09, 0.17)), "Spine2"),
             ("canvas", box((0, 0.185, 0.0), (0.25, 0.09, 0.04), 0.5), "Spine2")]
    for s in (-1, 1):
        parts += [("olive", box((s * 0.35, 0, -0.14), (0.07, 0.11, 0.17)), "Spine2"),
                  ("leather", box((s * 0.15, 0.185, 0.17), (0.028, 0.02, 0.19), 0.3), "Spine2"),
                  ("gold", box((s * 0.15, 0.205, 0.12), (0.04, 0.012, 0.03), 0.3), "Spine2")]
    roll = lathe(c + np.array([-0.40, 0.0, 0.50]) * sw, [(0, 0), (0.09 * sw, 0), (0.115 * sw, 0.03 * sw), (0.115 * sw, 0.77 * sw), (0.09 * sw, 0.80 * sw), (0, 0.80 * sw)], axis=(1, 0, 0))
    parts.append(("leather", roll, "Spine2"))
    for s in (-1, 1):
        parts.append(("black", lathe(c + np.array([s * 0.22 - 0.02, 0, 0.50]) * sw, [(0.12 * sw, 0), (0.123 * sw, 0.02 * sw), (0.12 * sw, 0.04 * sw)], axis=(1, 0, 0)), "Spine2"))
    return parts + harness(b, "leather")


def jetpack(b):
    sw, c = b.sw, back_of(b)
    c = c + [0, 0.17 * sw, 0]
    parts = [("dark_steel", blob(c + [0, -0.04 * sw, 0.02 * sw], np.array((0.17, 0.12, 0.27)) * sw, 0.3, 0.3), "Spine2"),
             ("glow", blob(c + [0, 0.075 * sw, 0.10 * sw], np.array((0.055, 0.03, 0.055)) * sw), "Spine2")]
    for s in (-1, 1):
        at = c + np.array([s * 0.27, 0.02, 0]) * sw
        r = 0.165 * sw
        up = lambda pairs: [(q * r, h * sw) for q, h in pairs]
        parts += [("steel", lathe(at, up([(0.96, -0.30), (1, -0.27), (1, 0.20)])), "Spine2"),
                  ("tint", lathe(at, up([(1, 0.20), (0.97, 0.28), (0.80, 0.38), (0.45, 0.46), (0, 0.49)])), "Spine2"),
                  ("tint", lathe(at, up([(1.0, -0.12), (1.05, -0.11), (1.05, -0.02), (1.0, -0.01)])), "Spine2"),
                  ("dark_steel", lathe(at, up([(0.96, -0.30), (0.55, -0.34), (0.80, -0.44), (0.70, -0.44), (0, -0.36)])), "Spine2"),
                  ("flame", lathe(at, up([(0.62, -0.42), (0.72, -0.50), (0.45, -0.64), (0, -0.80)]), n=16), "Spine2"),
                  ("flame_core", lathe(at, up([(0.63, -0.415), (0.40, -0.44), (0, -0.44)]), n=16), "Spine2")]
    return parts + harness(b, "charcoal")


GEAR = {"headgear": [cap, beanie, helmet, mask, crown, antenna], "eyes": [goggles, shades, visor, stars],
        "body": [vest, cape], "back": [pack, jetpack]}
COLOURS.update(lens=("#101216", 0.3, 0.1, 0), glint=("#cfe6f5", 0, 0.3, 0.25))


# ---- into Blender -----------------------------------------------------------------------------------------------

def material(name, item):
    key = f"{name}_{item}" if name.startswith("tint") else name
    if key in bpy.data.materials:
        return bpy.data.materials[key]
    if name.startswith("tint"):
        colour, metal, rough, glow = TINTS[item], 0.0, 0.55, 0
        rgb = srgb_to_linear(colour) * (0.72 if name == "tint_dark" else 1)
    else:
        colour, metal, rough, glow = COLOURS[name]
        rgb = srgb_to_linear(colour)
    m = bpy.data.materials.new(key)
    m.use_nodes = True
    m.use_backface_culling = False
    p = m.node_tree.nodes["Principled BSDF"].inputs
    p["Base Color"].default_value = (*rgb, 1)
    p["Metallic"].default_value, p["Roughness"].default_value = metal, rough
    if glow:
        p["Emission Color"].default_value, p["Emission Strength"].default_value = (*rgb, 1), glow
    return m


def srgb_to_linear(h):
    c = np.array(pc.hex_colour(h))
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def build(b, item, parts):
    """Joins an item's parts into one mesh, skinned to the character's armature."""
    names, verts, faces, mats, weights = [], [], [], [], []
    kd = b.torso_kd
    count = 0
    for name, (v, f), follow in parts:
        v = np.asarray(v, float)
        if name not in names:
            names.append(name)
        verts.append(v)
        faces += [tuple(i + count for i in q) for q in f]
        mats += [names.index(name)] * len(f)
        count += len(v)
        if callable(follow):
            w = follow(v)
        elif follow == "body":
            w = np.array([torso_weights(b, kd, p) for p in v])
        else:
            w = np.zeros((len(v), len(b.bones)))
            w[:, b.bones.index(follow)] = 1
        weights.append(w)
    verts, weights = np.concatenate(verts), np.concatenate(weights)
    mesh = bpy.data.meshes.new(item)
    mesh.from_pydata([b.to_local @ Vector(p) for p in verts], [], faces)
    for n in names:
        mesh.materials.append(material(n, item))
    mesh.polygons.foreach_set("material_index", mats)
    mesh.validate()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.set_sharp_from_angle(angle=np.radians(50))
    o = bpy.data.objects.new(item, mesh)
    b.arm.users_collection[0].objects.link(o)
    o.parent = b.arm
    for i, bone in enumerate(b.arm.data.bones):
        used = np.flatnonzero(weights[:, i] > 0.01)
        if len(used):
            g = o.vertex_groups.new(name=bone.name)
            for k in used:
                g.add([int(k)], float(weights[k, i]), "REPLACE")
    o.modifiers.new("Armature", "ARMATURE").object = b.arm
    fix_normals(o)
    return o


def fix_normals(o):
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=bm.edges)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()


def torso_weights(b, kd, p):
    near = kd.find_n(p, 12)
    w = sum(b.torso_w[i] / (d + 0.03 * b.sw) for _, i, d in near)
    return w / w.sum()


def make(cid, folder, pictures=True):
    b = Body(cid, folder)
    b.to_local = b.arm.matrix_world.inverted()
    keep = [i for i, n in enumerate(b.bones) if n in ("Hips", "Spine", "Spine1", "Spine2", "LeftShoulder", "RightShoulder")]
    tw = np.zeros_like(b.weights[b.torso])
    tw[:, keep] = b.weights[b.torso][:, keep]
    solid = tw.sum(1) > 0.3
    b.torso_w = tw[solid] / tw[solid].sum(1, keepdims=True)
    b.torso_kd = kdtree(b.verts[b.torso][solid])

    items = {f"{slot}_{f.__name__}": build(b, f"{slot}_{f.__name__}", f(b)) for slot, fs in GEAR.items() for f in fs}
    path = os.path.join(folder, f"{cid}-gear.glb")
    export(b, items.values(), path)
    tris = {k: sum(len(p.vertices) - 2 for p in o.data.polygons) for k, o in items.items()}
    print(f"\n=== {cid}: {os.path.getsize(path) / 1024:.0f} KB, {int(b.hidden.sum())} of {len(b.hidden)} triangles hide under a hat ===")
    print("triangles", " ".join(f"{k}:{n}" for k, n in tris.items()))
    if pictures:
        render_pictures(b, cid, items, folder)
    return b, items


def export(b, items, path):
    # Which of the character's triangles a closed hat hides, one bit each, in the order of the character's own file.
    b.arm["hiddenTriangles"] = base64.b64encode(np.packbits(b.hidden, bitorder="little").tobytes()).decode()
    b.arm["triangleCount"] = len(b.hidden)
    b.arm["closedHats"] = [f"headgear_{h}" for h in CLOSED_HATS]
    bpy.ops.object.select_all(action="DESELECT")
    for o in (b.arm, *items):
        o.select_set(True)
    bpy.context.view_layer.objects.active = b.arm
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_animations=False, export_extras=True,
                              export_texcoords=False, export_cameras=False, export_lights=False, export_draco_mesh_compression_enable=False)


# ---- portrait pictures ------------------------------------------------------------------------------------------

def render_pictures(b, cid, items, folder):
    """The same camera, light and idle pose as the portrait, a little further out (WIDE) so tall hats fit."""
    out = os.path.join(folder, "gear", cid)
    os.makedirs(out, exist_ok=True)
    scene = bpy.context.scene
    b.arm.data.pose_position = "POSE"
    b.arm.animation_data.action = bpy.data.actions["idle"]
    pc.portrait_scene(b.arm, b.meshes)
    cam = scene.camera
    side = cam.data.ortho_scale
    scene.cycles.samples = 96
    bare = bare_copy(b)
    for o in items.values():
        o.hide_render = True

    # The portrait again, without what a closed hat hides, framed exactly like the original.
    for o in b.meshes:
        o.hide_render = True
    shoot(out, "bare", scene, "colour")
    shoot(out, "bare-tint", scene, "mask", mask=os.path.join(folder, f"{cid}-regions.png"), objects=[bare])

    cam.data.ortho_scale = side * WIDE
    cam.location.z += side * (WIDE - 1) / 2             # grow upwards and to the sides, keeping the bottom edge
    scene.render.resolution_x = scene.render.resolution_y = round(pc.PORTRAIT_SIZE * WIDE)
    for name, o in items.items():
        closed = name.split("_")[1] in CLOSED_HATS
        o.hide_render = False
        for m in b.meshes:
            m.hide_render, m.is_holdout = closed, True
        bare.hide_render, bare.is_holdout = not closed, True
        shoot(out, name, scene, "colour")
        if any(m.name.startswith("tint") for m in o.data.materials):
            shoot(out, f"{name}-tint", scene, "tint", objects=[o])
        o.hide_render = True
    total = sum(os.path.getsize(os.path.join(out, f)) for f in os.listdir(out))
    print(f"pictures  {len(os.listdir(out))} files, {total / 1024:.0f} KB")


def bare_copy(b):
    """The character without the triangles a closed hat hides."""
    import bmesh
    kd = kdtree(b.triangles)
    o = b.meshes[0].copy()
    o.data = b.meshes[0].data.copy()
    bpy.context.scene.collection.objects.link(o)
    mw = o.matrix_world
    bm = bmesh.new()
    bm.from_mesh(o.data)
    b.arm.data.pose_position = "REST"
    gone = [f for f in bm.faces if b.hidden[kd.find(mw @ f.calc_center_median())[1]]]
    bmesh.ops.delete(bm, geom=gone, context="FACES")
    bm.to_mesh(o.data)
    bm.free()
    b.arm.data.pose_position = "POSE"
    return o


def shoot(out, name, scene, kind, mask=None, objects=()):
    render = scene.render
    saved, world = [], scene.world.node_tree.nodes["Background"].inputs["Strength"]
    before = (world.default_value, scene.view_settings.view_transform, scene.cycles.samples)
    render.film_transparent = kind == "colour"
    render.image_settings.file_format = "WEBP"
    render.image_settings.color_mode = "RGBA" if kind == "colour" else "RGB"
    render.image_settings.quality = 88 if kind == "colour" else 80
    if kind != "colour":
        world.default_value, scene.view_settings.view_transform, scene.cycles.samples = 0, "Raw", 32
        for o in objects:
            saved.append((o, [s.material for s in o.material_slots]))
            for s in o.material_slots:
                s.material = flat(mask) if kind == "mask" else flat(None, (1, 0, 0) if s.material.name.startswith("tint") else (0, 0, 0))
    render.filepath = os.path.join(out, f"{name}.webp")
    bpy.ops.render.render(write_still=True)
    for o, mats in saved:
        for s, m in zip(o.material_slots, mats):
            s.material = m
    world.default_value, scene.view_settings.view_transform, scene.cycles.samples = before


def flat(image=None, colour=(0, 0, 0)):
    """Shows a colour or the region mask as is: no light, no shadow."""
    m = bpy.data.materials.new("flat")
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    nodes.clear()
    emit, out = nodes.new("ShaderNodeEmission"), nodes.new("ShaderNodeOutputMaterial")
    emit.inputs["Color"].default_value = (*colour, 1)
    if image:
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(image, check_existing=True)
        tex.image.colorspace_settings.name = "Non-Color"
        links.new(tex.outputs["Color"], emit.inputs["Color"])
    links.new(emit.outputs["Emission"], out.inputs["Surface"])
    return m


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="make_gear.py")
    p.add_argument("--id", nargs="*", default=list(FACES), choices=list(FACES))
    p.add_argument("--dir", default=pc.DEFAULT_OUT, help="where the character files are, and where the gear goes")
    p.add_argument("--no-pictures", action="store_true", help="only the 3D file")
    a = p.parse_args(argv)
    if not bpy.app.background:
        sys.exit("Run this with blender --background; it starts from an empty file and would discard an open scene.")
    for cid in a.id:
        make(cid, a.dir, not a.no_pictures)


if __name__ == "__main__":
    main()
