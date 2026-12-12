"""Bake real-world open elevation data around Sion Airport (LSGS, Valais Swiss Alps)
into a compact, instant-loading static 3D valley mesh (`assets/sion_valley.glb`).

Run with Blender headless:
    /Applications/Blender.app/Contents/MacOS/Blender --background --python tools/build_valley_glb.py
"""
import io
import math
import os
import urllib.request
import zlib
import struct
import bpy

R_EARTH = 6371008.8
DEG2RAD = math.pi / 180.0
LAT0 = 46.2196
LON0 = 7.3267
COS0 = math.cos(LAT0 * DEG2RAD)


def to_merc(lat, lon, z):
    s = 2 ** z
    mx = (lon + 180.0) / 360.0 * s
    phi = lat * DEG2RAD
    my = (1.0 - math.asinh(math.tan(phi)) / math.pi) * 0.5 * s
    return mx, my


def local_to_latlon(e, n):
    lat = LAT0 + (n / R_EARTH) / DEG2RAD
    lon = LON0 + (e / (R_EARTH * COS0)) / DEG2RAD
    return lat, lon


def decode_png_rgb(raw_bytes):
    """Minimal pure-Python PNG decoder for 8-bit RGB/RGBA 256x256 Terrarium tiles."""
    assert raw_bytes[:8] == b"\x89PNG\r\n\x1a\n"
    pos = 8
    w = h = color_type = 0
    idat = bytearray()
    while pos < len(raw_bytes):
        length, ctype = struct.unpack(">I4s", raw_bytes[pos:pos + 8])
        chunk = raw_bytes[pos + 8:pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            w, h, bit_depth, color_type, _, _, _ = struct.unpack(">IIBBBBB", chunk)
            assert bit_depth == 8
        elif ctype == b"IDAT":
            idat.extend(chunk)
        elif ctype == b"IEND":
            break
    bpp = 3 if color_type == 2 else 4
    raw = zlib.decompress(bytes(idat))
    stride = w * bpp
    out = bytearray(w * h * bpp)
    idx = 0
    for y in range(h):
        ftype = raw[idx]
        idx += 1
        row = bytearray(raw[idx:idx + stride])
        idx += stride
        prev_off = (y - 1) * stride
        if ftype == 1:  # Sub
            for i in range(bpp, stride):
                row[i] = (row[i] + row[i - bpp]) & 0xFF
        elif ftype == 2 and y > 0:  # Up
            for i in range(stride):
                row[i] = (row[i] + out[prev_off + i]) & 0xFF
        elif ftype == 3:  # Average
            for i in range(stride):
                a = row[i - bpp] if i >= bpp else 0
                b = out[prev_off + i] if y > 0 else 0
                row[i] = (row[i] + ((a + b) >> 1)) & 0xFF
        elif ftype == 4:  # Paeth
            for i in range(stride):
                a = row[i - bpp] if i >= bpp else 0
                b = out[prev_off + i] if y > 0 else 0
                c = out[prev_off + i - bpp] if (y > 0 and i >= bpp) else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                row[i] = (row[i] + pr) & 0xFF
        out[y * stride:(y + 1) * stride] = row
    heights = [0.0] * (w * h)
    for i in range(w * h):
        r = out[i * bpp]
        g = out[i * bpp + 1]
        b = out[i * bpp + 2]
        heights[i] = (r * 256.0 + g + b / 256.0) - 32768.0
    return heights


class DemSampler:
    def __init__(self, z=11):
        self.z = z
        self.tiles = {}

    def get_tile(self, tx, ty):
        key = (tx, ty)
        if key not in self.tiles:
            url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{self.z}/{tx}/{ty}.png"
            req = urllib.request.Request(url, headers={"User-Agent": "CayleyGliderBuilder/1.0"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                self.tiles[key] = decode_png_rgb(resp.read())
        return self.tiles[key]

    def sample(self, e, n):
        lat, lon = local_to_latlon(e, n)
        mx, my = to_merc(lat, lon, self.z)
        tx, ty = int(math.floor(mx)), int(math.floor(my))
        fx = (mx - tx) * 256.0 - 0.5
        fy = (my - ty) * 256.0 - 0.5
        fx = max(0.0, min(255.0, fx))
        fy = max(0.0, min(255.0, fy))
        u0, v0 = int(math.floor(fx)), int(math.floor(fy))
        u1, v1 = min(255, u0 + 1), min(255, v0 + 1)
        fu, fv = fx - u0, fy - v0
        t = self.get_tile(tx, ty)
        a = t[v0 * 256 + u0]
        b = t[v0 * 256 + u1]
        c = t[v1 * 256 + u0]
        d = t[v1 * 256 + u1]
        return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv


def flatten_sion_runway(e, n, h):
    # LSGS Runway 07/25 approx heading 73 deg true, length 2000 m, elev ~482 m
    hdg = 73.0 * DEG2RAD
    ux, uy = math.sin(hdg), math.cos(hdg)
    along = e * ux + n * uy
    cross = abs(-e * uy + n * ux)
    da = max(0.0, abs(along) - 1150.0)
    dl = max(0.0, cross - 140.0)
    d = math.hypot(da, dl)
    if d < 260.0:
        x = 1.0 - d / 260.0
        wgt = x * x * (3.0 - 2.0 * x)
        h = h + (482.0 - h) * wgt
    return h


def build_sion_valley():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sampler = DemSampler(z=12)

    # 31 km East-West x 23 km North-South grid, high density near the airport & inner valley!
    NX, NZ = 200, 160
    SPAN_E, SPAN_N = 15500.0, 11500.0

    def axis_coord(idx, count, half_span):
        u = (idx / (count - 1)) * 2.0 - 1.0  # -1..+1
        # Concentrate resolution near runway & inner valley (~95 m spacing near center, ~420 m on outer peaks)
        return half_span * (0.42 * u + 0.58 * (u ** 3))

    es = [axis_coord(i, NX, SPAN_E) for i in range(NX)]
    ns = [axis_coord(j, NZ, SPAN_N) for j in range(NZ)]

    H = [[0.0] * NX for _ in range(NZ)]
    for j in range(NZ):
        for i in range(NX):
            e, n = es[i], ns[j]
            h = sampler.sample(e, n)
            h = flatten_sion_runway(e, n, h)
            # Earth curvature drop matching terrain.js: -0.5 * r^2 / R_EARTH
            r2 = e * e + n * n
            H[j][i] = h - r2 * (0.5 / R_EARTH)

    verts = []
    faces = []
    colors = []

    # Three.js local coordinates: +X = East, +Y = Up (MSL), +Z = -North
    for j in range(NZ):
        for i in range(NX):
            verts.append((es[i], H[j][i], -ns[j]))

    for j in range(NZ - 1):
        for i in range(NX - 1):
            a = j * NX + i
            b = a + 1
            c = (j + 1) * NX + i
            d = c + 1
            faces.append((a, b, d, c))

    mesh = bpy.data.meshes.new("Sion_Valley_Mesh")
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    mesh.update()

    # Bake realistic elevation + slope + runway + Rhone river vertex colors
    vcol = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="POINT")
    hdg = 73.0 * DEG2RAD
    ux, uy = math.sin(hdg), math.cos(hdg)

    for j in range(NZ):
        for i in range(NX):
            idx = j * NX + i
            e, n = es[i], ns[j]
            h = H[j][i] + (e * e + n * n) * (0.5 / R_EARTH)
            # Local slope estimate
            hl = H[j][max(0, i - 1)]
            hr = H[j][min(NX - 1, i + 1)]
            hd = H[max(0, j - 1)][i]
            hu = H[min(NZ - 1, j + 1)][i]
            dx = max(20.0, es[min(NX - 1, i + 1)] - es[max(0, i - 1)])
            dz = max(20.0, ns[min(NZ - 1, j + 1)] - ns[max(0, j - 1)])
            slope = math.hypot((hr - hl) / dx, (hu - hd) / dz)

            # Base biome color by elevation & slope
            along = e * ux + n * uy
            cross = abs(-e * uy + n * ux)
            if abs(along) < 1020.0 and cross < 26.0:
                col = (0.19, 0.20, 0.22, 1.0)  # Asphalt Runway 07/25
            elif h < 535.0 and abs((-e * uy + n * ux) + 280.0 - 110.0 * math.sin(e * 0.00035)) < 48.0:
                col = (0.11, 0.24, 0.29, 1.0)  # Glacial Rhone River channel
            elif h > 2520.0 and slope < 1.05:
                col = (0.78, 0.82, 0.87, 1.0)  # High Valais snowfields
            elif slope > 0.68:
                col = (0.31, 0.30, 0.29, 1.0)  # Steep Alpine rock cliffs
            elif h < 640.0:
                # Valley floor fields & Sion town subtle patchwork
                patch = math.sin(e * 0.0041) * math.cos(n * 0.0047)
                if e > 1100.0 and e < 3800.0 and abs(n - 650.0) < 1100.0 and patch > -0.1:
                    col = (0.36, 0.34, 0.32, 1.0)  # Sion urban footprint
                else:
                    col = (0.16 + 0.03 * patch, 0.27 + 0.04 * patch, 0.13, 1.0)
            elif h < 1750.0:
                col = (0.10, 0.20, 0.10, 1.0)  # Conifer sub-alpine forest belt
            else:
                col = (0.27, 0.29, 0.21, 1.0)  # High alpine tundra & scree
            vcol.data[idx].color = col

    obj = bpy.data.objects.new("Sion_Valley", mesh)
    bpy.context.collection.objects.link(obj)

    mat = bpy.data.materials.new("Sion_Terrain_Mat")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    vnode = nt.nodes.new("ShaderNodeVertexColor")
    vnode.layer_name = "Col"
    nt.links.new(vnode.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.92
    obj.data.materials.append(mat)

    # Add Sion's two famous hill landmarks east of the airport (Château de Tourbillon & Basilique de Valère)
    stone = bpy.data.materials.new("Castle_Stone")
    stone.use_nodes = True
    stone.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.52, 0.48, 0.42, 1.0)
    stone.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.85

    for name, ce, cn, h_add, sx, sy, sz in [
        ("Valere_Basilica", 3280.0, 780.0, 16.0, 26.0, 18.0, 42.0),
        ("Tourbillon_Castle", 3520.0, 1080.0, 18.0, 32.0, 16.0, 48.0),
    ]:
        gh = sampler.sample(ce, cn) - (ce * ce + cn * cn) * (0.5 / R_EARTH)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(ce, gh + h_add * 0.5, -cn))
        landmark = bpy.context.active_object
        landmark.name = name
        landmark.scale = (sx, h_add, sz)
        landmark.data.materials.append(stone)

    out_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "sion_valley.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=False,  # vertices were already written in Three.js (+X East, +Y Up, +Z South)!
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    print(f"Exported {out_path} ({os.path.getsize(out_path) // 1024} KB, {len(sampler.tiles)} DEM tiles)")


if __name__ == "__main__":
    build_sion_valley()
