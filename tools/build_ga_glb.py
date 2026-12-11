#!/usr/bin/env python3
"""Parametric headless-Blender generator for General Aviation small aircraft (.glb).

Generates articulated PBR 3D models aligned to the millimeter with the 240 Hz
lifting-line flight dynamics & landing-gear contact frames:
  - assets/c172s.glb     (Cessna 172S Skyhawk, 180 hp high-wing)
  - assets/sr22.glb      (Cirrus SR22 G3, 310 hp composite low-wing + winglets)
  - assets/da40.glb      (Diamond DA40 Star, 180 hp composite T-tail + winglets)
  - assets/pa28.glb      (Piper PA-28-181 Archer, 180 hp low-wing)
  - assets/c182t.glb     (Cessna 182T Skylane, 230 hp 3-blade high-wing)
  - assets/c152.glb      (Cessna 152, 110 hp two-seat trainer)
  - assets/j3.glb        (Piper J-3 Cub, 65 hp Lock Haven Yellow taildragger)
  - assets/dr400.glb     (Robin DR400-180 Regent, 180 hp cranked-wing tourer/tug)
  - assets/extra300.glb  (Extra 300L, 300 hp unlimited aerobatic taildragger)

Blender axes -> glTF (+Y up) axes:
  Blender +X -> glTF +X (Right wing)
  Blender +Y -> glTF -Z (Nose forward = FDM +x)
  Blender +Z -> glTF +Y (Up = FDM -z)
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT_DIR, "assets")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, roughness=0.22, metallic=0.0, coat=0.7, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = 0.08
    if alpha < 0.99:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(m, "blend_method"):
            m.blend_method = "BLEND"
    return m


def naca_cambered(n=18, thickness=0.13, camber=0.022, p=0.4, cut=1.0):
    top, bot = [], []
    for i in range(n + 1):
        t = 0.5 * (1.0 - math.cos(math.pi * i / n)) * cut
        yt = 5.0 * thickness * (
            0.2969 * math.sqrt(max(t, 0.0))
            - 0.1260 * t
            - 0.3516 * t * t
            + 0.2843 * t * t * t
            - 0.1036 * t * t * t * t
        )
        if camber > 1e-5:
            if t < p:
                yc = camber / (p * p) * (2.0 * p * t - t * t)
            else:
                yc = camber / ((1.0 - p) ** 2) * ((1.0 - 2.0 * p) + 2.0 * p * t - t * t)
        else:
            yc = 0.0
        top.append((t, yc + yt))
        bot.append((t, yc - yt))
    return list(reversed(top)) + bot[1:]


def create_loft_mesh(name, rings, mat, cap_ends=True, smooth=True):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()

    ring_verts = [[bm.verts.new(Vector(p)) for p in r] for r in rings]
    bm.verts.ensure_lookup_table()
    m = len(ring_verts[0])
    for j in range(len(ring_verts) - 1):
        r0, r1 = ring_verts[j], ring_verts[j + 1]
        for i in range(m):
            i2 = (i + 1) % m
            try:
                bm.faces.new((r0[i], r0[i2], r1[i2], r1[i]))
            except ValueError:
                pass
    if cap_ends:
        try:
            bm.faces.new(list(reversed(ring_verts[0])))
        except ValueError:
            pass
        try:
            bm.faces.new(ring_verts[-1])
        except ValueError:
            pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    if smooth:
        for poly in mesh.polygons:
            poly.use_smooth = True
    if mat:
        obj.data.materials.append(mat)
    return obj


def superellipse_ring(y_pos, rx, rz_top, rz_bot, zc, n_seg=28, power=2.3):
    pts = []
    exp = 2.0 / max(1.2, power)
    for i in range(n_seg):
        ang = 2.0 * math.pi * i / n_seg
        ca, sa = math.cos(ang), math.sin(ang)
        sx = math.copysign(abs(ca) ** exp, ca)
        sz = math.copysign(abs(sa) ** exp, sa)
        rz = rz_top if sa >= 0 else rz_bot
        pts.append((rx * sx, y_pos, zc + rz * sz))
    return pts


def lerp_tab(tab, x):
    if isinstance(tab, (int, float)):
        return float(tab)
    if x <= tab[0][0]:
        return float(tab[0][1])
    for i in range(len(tab) - 1):
        x0, y0 = tab[i]
        x1, y1 = tab[i + 1]
        if x <= x1:
            t = (x - x0) / max(1e-6, x1 - x0)
            return y0 + (y1 - y0) * t
    return float(tab[-1][1])


def build_control_wedge(name, x0, x1, chord_fn, le_fn, wz_fn, frac_start, thickness, mat, parent):
    """Build an articulated trailing-edge control surface pivoted right along its hinge line."""
    mx = 0.5 * (x0 + x1)
    cm = chord_fn(abs(mx))
    hinge_y = le_fn(abs(mx)) - frac_start * cm
    hinge_z = wz_fn(abs(mx))

    piv = bpy.data.objects.new(name, None)
    piv.location = (mx, hinge_y, hinge_z)
    bpy.context.collection.objects.link(piv)
    piv.parent = parent

    rings = []
    for x in (x0, mx, x1):
        ax = abs(x)
        c = chord_fn(ax)
        hy = le_fn(ax) - frac_start * c
        hz = wz_fn(ax)
        cw = (1.0 - frac_start) * c
        hh = 0.5 * thickness * c * 0.55
        ring = [
            (x - mx, hy - hinge_y, hz - hinge_z + hh),
            (x - mx, hy - hinge_y + 0.015, hz - hinge_z),
            (x - mx, hy - hinge_y, hz - hinge_z - hh),
            (x - mx, hy - hinge_y - cw, hz - hinge_z - 0.004),
            (x - mx, hy - hinge_y - cw, hz - hinge_z + 0.004),
        ]
        rings.append(ring)
    surf = create_loft_mesh(name + "_Mesh", rings, mat, cap_ends=True, smooth=True)
    surf.parent = piv
    return piv


def build_ga(spec):
    clear_scene()
    root = bpy.data.objects.new(spec["id"] + "_Root", None)
    bpy.context.collection.objects.link(root)

    body_col = spec.get("body_color", (0.95, 0.96, 0.97))
    acc_col = spec.get("accent", (0.12, 0.34, 0.72))
    trim_col = spec.get("trim2", (0.82, 0.65, 0.22))

    paint = make_mat("GA_Paint", body_col, roughness=0.17, coat=0.82)
    accent = make_mat("GA_Accent", acc_col, roughness=0.20, coat=0.75)
    trim2 = make_mat("GA_Trim2", trim_col, roughness=0.22, coat=0.70)
    dark = make_mat("GA_Dark", (0.09, 0.10, 0.12), roughness=0.48, metallic=0.15)
    interior = make_mat("GA_Interior", (0.14, 0.15, 0.17), roughness=0.72)
    alloy = make_mat("GA_Alloy", (0.76, 0.78, 0.82), roughness=0.24, metallic=0.88)
    rubber = make_mat("GA_Rubber", (0.05, 0.05, 0.06), roughness=0.84)
    prop_tip = make_mat("GA_PropTip", (0.94, 0.78, 0.12), roughness=0.30)
    glass = make_mat("Canopy_Glass", (0.06, 0.13, 0.21), roughness=0.04, metallic=0.18, coat=1.0, alpha=0.52)

    # 1. Lofted Fuselage (stepped down at cabin window/canopy sill so glazing is genuinely open & see-through!)
    cab = spec["cabin"]
    fuse_rings = []
    for (y, rx, rzt, rzb, zc, pw) in spec["fuselage"]:
        if cab["y_aft"] + 0.12 < y < cab["y_fwd"] - 0.08:
            sill_rzt = max(0.06, cab["z_sill"] - zc + 0.01)
            rzt = min(rzt, sill_rzt)
        fuse_rings.append(superellipse_ring(y, rx, rzt, rzb, zc, n_seg=28, power=pw))
    fuse = create_loft_mesh("Fuselage", fuse_rings, paint, cap_ends=True, smooth=True)
    fuse.parent = root

    # Livery cheatline stripe along fuselage sides
    st_slice = spec["fuselage"][1:-1]
    stripe_rings = []
    for (y, rx, rzt, rzb, zc, pw) in st_slice:
        ring = []
        for i in range(24):
            ang = 2.0 * math.pi * i / 24
            ca, sa = math.cos(ang), math.sin(ang)
            ring.append(((rx + 0.006) * ca, y, zc - 0.02 + 0.065 * sa))
        stripe_rings.append(ring)
    stripe = create_loft_mesh("Nose_Accent", stripe_rings, accent, cap_ends=False, smooth=True)
    stripe.parent = root

    # Engine cowling air intakes (twin cooling inlets below spinner)
    nose_y = spec["prop_hub"][0] - 0.10
    nose_z = spec["prop_hub"][1] - 0.09
    for sd in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sd * 0.16, nose_y, nose_z))
        inl = bpy.context.active_object
        inl.name = f"Cowl_Inlet_{'R' if sd > 0 else 'L'}"
        inl.scale = (0.16, 0.08, 0.07)
        inl.data.materials.append(dark)
        inl.parent = root

    # Optional exposed flat-4 cylinder heads on Piper J-3 Cub
    if spec.get("exposed_cylinders"):
        for sd in (-1, 1):
            for dy in (0.08, -0.08):
                bpy.ops.mesh.primitive_cylinder_add(
                    vertices=14, radius=0.075, depth=0.22,
                    location=(sd * 0.34, nose_y - 0.16 + dy, spec["prop_hub"][1] - 0.02),
                    rotation=(0, math.pi / 2, 0),
                )
                cyl = bpy.context.active_object
                cyl.data.materials.append(dark)
                cyl.parent = root

    # 2. Cabin / Canopy Glazing + Interior Coaming + Pilot Figure
    c_rings = []
    for k in range(15):
        t = k / 14.0
        y = cab["y_fwd"] + (cab["y_aft"] - cab["y_fwd"]) * t
        env = math.sin(math.pi * t) ** cab.get("bulge", 0.58)
        rx = max(0.03, cab["rx"] * (0.35 + 0.65 * env))
        rz = max(0.03, cab["rz"] * env)
        ring = []
        for i in range(20):
            ang = math.pi * i / 19.0
            ring.append((rx * math.cos(ang), y, cab["z_sill"] + rz * math.sin(ang)))
        c_rings.append(ring)
    canopy = create_loft_mesh("Canopy_Glass", c_rings, glass, cap_ends=False, smooth=True)
    canopy.parent = root

    # Painted cabin roof cap on high-wing airplanes (sits at wing root above pilot eye level)
    if spec["wing"].get("high_wing"):
        roof_y0 = cab["y_fwd"] - 0.36
        roof_y1 = cab["y_aft"] + 0.22
        roof_z = cab["z_sill"] + cab["rz"] * 0.90
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            location=(0, 0.5 * (roof_y0 + roof_y1), roof_z),
        )
        roof = bpy.context.active_object
        roof.name = "Canopy_Frame"
        roof.scale = (cab["rx"] * 1.65, abs(roof_y0 - roof_y1), 0.045)
        roof.data.materials.append(paint)
        roof.parent = root

    # Cockpit glare-shield coaming & pilot figure (auto-hidden when inside cockpit view)
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=18, radius=cab["rx"] * 0.72, depth=0.45,
        location=(0, cab["y_fwd"] - 0.28, cab["z_sill"] + 0.04),
        rotation=(math.pi / 2, 0, 0),
    )
    coam = bpy.context.active_object
    coam.name = "Cockpit_Coaming"
    coam.scale = (1.0, 0.42, 1.0)
    coam.data.materials.append(interior)
    coam.parent = root

    pilot = bpy.data.objects.new("Pilot_Figure", None)
    px = -0.22 if cab.get("side_by_side", True) else 0.0
    pilot.location = (px, cab["y_fwd"] - 0.68, cab["z_sill"] + 0.08)
    bpy.context.collection.objects.link(pilot)
    pilot.parent = root
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.115, location=(0, 0, 0.22))
    hd = bpy.context.active_object
    hd.data.materials.append(dark)
    hd.parent = pilot
    bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.17, depth=0.34, location=(0, -0.02, -0.03))
    torso = bpy.context.active_object
    torso.scale = (1.1, 0.75, 1.0)
    torso.data.materials.append(interior)
    torso.parent = pilot

    # 3. Main Wing + Articulated Flaps & Ailerons (+ Optional Struts or Winglets)
    w = spec["wing"]
    half = w["span"] * 0.5
    prof = naca_cambered(n=20, thickness=w.get("thick", 0.13), camber=w.get("camber", 0.022), cut=0.76)

    def chord_fn(ax):
        return lerp_tab(w["chord"], ax)

    def wz_fn(ax):
        if "crank" in w:
            ck, dih_deg = w["crank"]
            if ax <= ck:
                return w["z_root"]
            return w["z_root"] + (ax - ck) * math.tan(math.radians(dih_deg))
        return w["z_root"] + ax * math.tan(math.radians(w.get("dihedral", 2.0)))

    def le_fn(ax):
        return w["le_root"] - ax * math.tan(math.radians(w.get("le_sweep", 1.5)))

    xs = sorted(set([-half, -half * 0.85, -half * 0.55, -half * 0.25, -0.01, 0.01, half * 0.25, half * 0.55, half * 0.85, half] + ([-w["crank"][0], w["crank"][0]] if "crank" in w else [])))
    w_rings = []
    for x in xs:
        ax = abs(x)
        c = chord_fn(ax)
        wz = wz_fn(ax)
        le = le_fn(ax)
        w_rings.append([(x, le - u * c, wz + v * c) for u, v in prof])
    wing_mesh = create_loft_mesh("Wing_Main", w_rings, paint, cap_ends=True, smooth=True)
    wing_mesh.parent = root

    # Wingtip accent caps or sculpted composite winglets
    if w.get("winglets"):
        wl_h = w["winglets"]
        sym_w = naca_cambered(n=12, thickness=0.10, camber=0.0, cut=1.0)
        for sd, nm in ((-1, "Winglet_L"), (1, "Winglet_R")):
            ct = chord_fn(half)
            let = le_fn(half)
            wzt = wz_fn(half)
            wl_rings = [
                [(sd * (half + v * ct * 0.5), let - u * ct, wzt) for u, v in sym_w],
                [(sd * (half + 0.08 + v * ct * 0.35), let - 0.16 - u * ct * 0.52, wzt + wl_h) for u, v in sym_w],
            ]
            wl = create_loft_mesh(nm, wl_rings, accent, cap_ends=True, smooth=True)
            wl.parent = root
    else:
        # Clean trailing-edge infill inboard of flaps + wingtip fairings
        for sd in (-1, 1):
            ct = chord_fn(half)
            bpy.ops.mesh.primitive_uv_sphere_add(
                segments=14, ring_count=10, radius=0.08,
                location=(sd * half, le_fn(half) - ct * 0.42, wz_fn(half)),
            )
            cap = bpy.context.active_object
            cap.scale = (0.7, ct * 5.2, 0.45)
            cap.data.materials.append(accent)
            cap.parent = root

    # Articulated Flaps & Ailerons
    if "flap" in w:
        fy0, fy1 = w["flap"]
        build_control_wedge("Flap_L", -fy1, -fy0, chord_fn, le_fn, wz_fn, 0.75, w.get("thick", 0.13), paint, root)
        build_control_wedge("Flap_R", fy0, fy1, chord_fn, le_fn, wz_fn, 0.75, w.get("thick", 0.13), paint, root)
    ay0, ay1 = w["aileron"]
    build_control_wedge("Aileron_L", -ay1, -ay0, chord_fn, le_fn, wz_fn, 0.75, w.get("thick", 0.13), accent if spec.get("accent_ailerons") else paint, root)
    build_control_wedge("Aileron_R", ay0, ay1, chord_fn, le_fn, wz_fn, 0.75, w.get("thick", 0.13), accent if spec.get("accent_ailerons") else paint, root)

    # High-wing lift struts (Cessna 152/172/182 & Piper J-3 Cub)
    if w.get("struts"):
        sx_in, sz_in, sx_out = w["struts"]
        sz_out = wz_fn(sx_out) - 0.03
        sy = le_fn(sx_out * 0.5) - chord_fn(sx_out * 0.5) * 0.34
        for sd in (-1, 1):
            p0 = Vector((sd * sx_in, sy, sz_in))
            p1 = Vector((sd * sx_out, sy, sz_out))
            mid = 0.5 * (p0 + p1)
            vec = p1 - p0
            bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.026, depth=vec.length, location=mid)
            st = bpy.context.active_object
            st.name = f"Wing_Strut_{'R' if sd > 0 else 'L'}"
            st.scale = (0.55, 1.85, 1.0)
            st.rotation_mode = "QUATERNION"
            st.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(vec.normalized())
            st.data.materials.append(paint if spec["id"] != "j3" else accent)
            st.parent = root

    # 4. Tail Group (Swept Vertical Fin + Articulated Rudder + Horizontal Stabilizer + Articulated Elevator)
    fin = spec["fin"]
    sym = naca_cambered(n=14, thickness=0.10, camber=0.0, cut=0.68)
    fin_rings = [
        [(v * fin["c_root"], fin["y_le"] - u * fin["c_root"], fin["z0"]) for u, v in sym],
        [(v * fin["c_tip"], fin["y_le"] - fin["sweep"] - u * fin["c_tip"], fin["z1"]) for u, v in sym],
    ]
    fin_obj = create_loft_mesh("Vertical_Fin", fin_rings, paint, cap_ends=True, smooth=True)
    fin_obj.parent = root

    # Articulated Rudder
    rud_y = fin["y_le"] - 0.5 * fin["sweep"] - 0.68 * 0.5 * (fin["c_root"] + fin["c_tip"])
    rud_z = 0.5 * (fin["z0"] + fin["z1"])
    rud_piv = bpy.data.objects.new("Rudder", None)
    rud_piv.location = (0, rud_y, rud_z)
    bpy.context.collection.objects.link(rud_piv)
    rud_piv.parent = root
    r_rings = []
    for z_val, c_val, y_le_val in ((fin["z0"] + 0.03, fin["c_root"], fin["y_le"]), (fin["z1"] - 0.02, fin["c_tip"], fin["y_le"] - fin["sweep"])):
        hy = y_le_val - 0.68 * c_val
        cw = 0.34 * c_val
        hw = 0.032 * c_val
        r_rings.append([
            (-hw, hy - rud_y, z_val - rud_z),
            (0.0, hy - rud_y + 0.015, z_val - rud_z),
            (hw, hy - rud_y, z_val - rud_z),
            (0.004, hy - rud_y - cw, z_val - rud_z),
            (-0.004, hy - rud_y - cw, z_val - rud_z),
        ])
    rud_mesh = create_loft_mesh("Rudder_Mesh", r_rings, accent, cap_ends=True, smooth=True)
    rud_mesh.parent = rud_piv

    # Horizontal Stabilizer + Articulated Elevator
    ht = spec["htail"]
    h_half = ht["span"] * 0.5
    ht_rings = []
    for x in (-h_half, -0.05, 0.05, h_half):
        ax = abs(x) / h_half
        c = ht["c_root"] + (ht["c_tip"] - ht["c_root"]) * ax
        le = ht["y_le"] - ht.get("sweep", 0.18) * ax
        ht_rings.append([(x, le - u * c, ht["z"] + v * c) for u, v in sym])
    ht_obj = create_loft_mesh("H_Stabilizer", ht_rings, paint, cap_ends=True, smooth=True)
    ht_obj.parent = root

    elev_y = ht["y_le"] - 0.5 * ht.get("sweep", 0.18) - 0.68 * 0.5 * (ht["c_root"] + ht["c_tip"])
    elev_piv = bpy.data.objects.new("Elevator", None)
    elev_piv.location = (0, elev_y, ht["z"])
    bpy.context.collection.objects.link(elev_piv)
    elev_piv.parent = root
    e_rings = []
    for x in (-h_half + 0.03, 0.0, h_half - 0.03):
        ax = abs(x) / h_half
        c = ht["c_root"] + (ht["c_tip"] - ht["c_root"]) * ax
        hy = ht["y_le"] - ht.get("sweep", 0.18) * ax - 0.68 * c
        cw = 0.34 * c
        hh = 0.028 * c
        e_rings.append([
            (x, hy - elev_y, hh),
            (x, hy - elev_y + 0.01, 0.0),
            (x, hy - elev_y, -hh),
            (x, hy - elev_y - cw, -0.003),
            (x, hy - elev_y - cw, 0.003),
        ])
    elev_mesh = create_loft_mesh("Elevator_Mesh", e_rings, paint, cap_ends=True, smooth=True)
    elev_mesh.parent = elev_piv

    # 5. Landing Gear (Struts, Optional Wheel Pants, Rolling Tires & Alloy Hubs)
    for w_name, wx, wy, wz, wr, ww, has_pant in spec["wheels"]:
        # Gear leg strut from fuselage belly/wing down to wheel axle
        top_z = spec.get("gear_attach_z", -0.35) if w_name != "Tail_Wheel" else wz + 0.22
        top_x = wx * 0.42 if abs(wx) > 0.2 else wx
        p0 = Vector((top_x, wy + (0.04 if w_name == "Nose_Wheel" else 0.0), top_z))
        p1 = Vector((wx, wy, wz + wr * 0.25))
        mid = 0.5 * (p0 + p1)
        vec = p1 - p0
        if vec.length > 0.05:
            bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.028 if w_name != "Tail_Wheel" else 0.016, depth=vec.length, location=mid)
            leg = bpy.context.active_object
            leg.name = f"Leg_{w_name}_{'R' if wx > 0 else 'L' if wx < 0 else 'C'}"
            leg.rotation_mode = "QUATERNION"
            leg.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(vec.normalized())
            leg.data.materials.append(alloy if w_name == "Nose_Wheel" else paint)
            leg.parent = root

        if has_pant:
            bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=12, radius=wr * 1.05, location=(wx, wy - 0.05, wz + wr * 0.26))
            pant = bpy.context.active_object
            pant.name = f"WheelPant_{w_name}_{'R' if wx > 0 else 'L' if wx < 0 else 'C'}"
            pant.scale = (0.62, 2.45, 0.92)
            pant.data.materials.append(paint if spec["id"] not in ("dr400", "extra300") else accent)
            pant.parent = root

        bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=wr, depth=ww, location=(wx, wy, wz), rotation=(0, math.pi / 2, 0))
        wh = bpy.context.active_object
        wh.name = w_name
        wh.data.materials.append(rubber)
        wh.parent = root

        bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=wr * 0.48, depth=ww * 1.06, location=(0, 0, 0), rotation=(0, 0, 0))
        hub = bpy.context.active_object
        hub.data.materials.append(alloy if spec["id"] != "j3" else trim2)
        hub.parent = wh

    # 6. Spinning Propeller Assembly (Prop_Group + Spinner + 2 or 3 Blades with yellow safety tips)
    py, pz = spec["prop_hub"]
    prop = bpy.data.objects.new("Prop_Group", None)
    prop.location = (0, py, pz)
    bpy.context.collection.objects.link(prop)
    prop.parent = root

    sp_r = spec.get("spinner_r", 0.15)
    bpy.ops.mesh.primitive_cone_add(vertices=22, radius1=sp_r, radius2=0.012, depth=0.32, location=(0, 0.16, 0), rotation=(-math.pi / 2, 0, 0))
    sp = bpy.context.active_object
    sp.name = "Prop_Spinner"
    sp.data.materials.append(alloy if spec.get("chrome_spinner") else accent)
    sp.parent = prop

    n_blades = spec.get("blades", 2)
    p_rad = spec.get("prop_r", 0.96)
    for bi in range(n_blades):
        ang = 2.0 * math.pi * bi / n_blades
        b_piv = bpy.data.objects.new(f"Blade_Pivot_{bi}", None)
        b_piv.rotation_euler = (0, ang, 0)
        bpy.context.collection.objects.link(b_piv)
        b_piv.parent = prop

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(p_rad * 0.52, 0.02, 0))
        bl = bpy.context.active_object
        bl.name = f"Prop_Blade_{bi}"
        bl.scale = (p_rad * 0.88, 0.016, 0.115)
        bl.rotation_euler = (0.30, 0, 0)
        bl.data.materials.append(dark)
        bl.parent = b_piv

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(p_rad * 0.92, 0.02, 0))
        tip = bpy.context.active_object
        tip.name = f"Prop_Tip_{bi}"
        tip.scale = (p_rad * 0.09, 0.017, 0.105)
        tip.rotation_euler = (0.30, 0, 0)
        tip.data.materials.append(prop_tip)
        tip.parent = b_piv

    out_path = os.path.join(OUT_DIR, f"{spec['id']}.glb")
    bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", export_yup=True, export_materials="EXPORT")
    print(f"Exported {out_path} ({os.path.getsize(out_path) // 1024} KB)")


GA_SPECS = [
    # 1. Cessna 172S Skyhawk (180 hp, world's #1 trainer/tourer)
    {
        "id": "c172s",
        "body_color": (0.96, 0.96, 0.97),
        "accent": (0.10, 0.32, 0.68),
        "chrome_spinner": True,
        "prop_hub": (2.02, -0.04),
        "prop_r": 0.96,
        "blades": 2,
        "gear_attach_z": -0.45,
        "fuselage": [
            (2.00, 0.16, 0.16, 0.16, -0.04, 2.1),
            (1.75, 0.43, 0.30, 0.34, -0.06, 2.5),
            (1.05, 0.56, 0.38, 0.44, -0.06, 2.9),
            (0.42, 0.59, 0.72, 0.48, 0.08, 3.3),
            (-0.75, 0.58, 0.70, 0.46, 0.08, 3.3),
            (-1.65, 0.48, 0.48, 0.38, 0.04, 2.8),
            (-3.10, 0.26, 0.28, 0.24, 0.06, 2.4),
            (-4.75, 0.08, 0.18, 0.12, 0.10, 2.2),
        ],
        "cabin": {"y_fwd": 0.98, "y_aft": -1.45, "rx": 0.56, "rz": 0.46, "z_sill": 0.30, "bulge": 0.52},
        "wing": {
            "span": 11.00, "z_root": 0.78, "le_root": 0.56, "le_sweep": 1.2, "dihedral": 1.75,
            "chord": [(0.0, 1.63), (2.60, 1.63), (5.50, 1.13)],
            "flap": (0.62, 2.60), "aileron": (2.62, 5.15),
            "struts": (0.56, -0.38, 3.05),
        },
        "fin": {"y_le": -3.45, "sweep": 0.92, "z0": 0.16, "z1": 1.68, "c_root": 1.48, "c_tip": 0.68},
        "htail": {"span": 3.44, "y_le": -4.08, "sweep": 0.26, "z": 0.12, "c_root": 1.20, "c_tip": 0.74},
        "wheels": [
            ("Nose_Wheel", 0.0, 1.32, -0.96, 0.17, 0.11, True),
            ("Main_Wheel", -1.27, -0.38, -0.95, 0.18, 0.12, True),
            ("Main_Wheel", 1.27, -0.38, -0.95, 0.18, 0.12, True),
        ],
    },
    # 2. Cirrus SR22 G3 (310 hp, sleek composite low-wing + winglets + 3-blade prop)
    {
        "id": "sr22",
        "body_color": (0.95, 0.96, 0.98),
        "accent": (0.09, 0.24, 0.52),
        "prop_hub": (2.36, -0.06),
        "prop_r": 0.99,
        "blades": 3,
        "gear_attach_z": -0.36,
        "fuselage": [
            (2.34, 0.15, 0.15, 0.15, -0.06, 2.0),
            (1.90, 0.44, 0.30, 0.34, -0.06, 2.2),
            (1.15, 0.60, 0.40, 0.44, -0.04, 2.3),
            (0.30, 0.66, 0.66, 0.48, 0.08, 2.4),
            (-0.85, 0.62, 0.60, 0.44, 0.08, 2.3),
            (-2.10, 0.36, 0.34, 0.30, 0.05, 2.1),
            (-3.45, 0.21, 0.22, 0.20, 0.06, 2.0),
            (-4.65, 0.08, 0.15, 0.12, 0.08, 2.0),
        ],
        "cabin": {"y_fwd": 1.12, "y_aft": -1.35, "rx": 0.61, "rz": 0.50, "z_sill": 0.22, "bulge": 0.62},
        "wing": {
            "span": 11.67, "z_root": -0.30, "le_root": 0.52, "le_sweep": 1.8, "dihedral": 5.5,
            "chord": [(0.0, 1.54), (5.835, 0.77)],
            "flap": (0.86, 3.54), "aileron": (3.56, 5.25),
            "winglets": 0.42,
        },
        "fin": {"y_le": -3.85, "sweep": 0.66, "z0": 0.06, "z1": 1.58, "c_root": 1.25, "c_tip": 0.58},
        "htail": {"span": 4.01, "y_le": -3.78, "sweep": 0.19, "z": 0.22, "c_root": 0.74, "c_tip": 0.48},
        "wheels": [
            ("Nose_Wheel", 0.0, 1.86, -0.94, 0.16, 0.10, True),
            ("Main_Wheel", -1.38, -0.33, -0.92, 0.18, 0.12, True),
            ("Main_Wheel", 1.38, -0.33, -0.92, 0.18, 0.12, True),
        ],
    },
    # 3. Diamond DA40 Diamond Star (180 hp, composite sailplane-wing + winglets + T-tail + bubble canopy)
    {
        "id": "da40",
        "body_color": (0.97, 0.97, 0.98),
        "accent": (0.08, 0.46, 0.58),
        "prop_hub": (2.22, -0.05),
        "prop_r": 0.94,
        "blades": 3,
        "gear_attach_z": -0.34,
        "fuselage": [
            (2.20, 0.14, 0.14, 0.14, -0.05, 2.0),
            (1.75, 0.41, 0.28, 0.30, -0.05, 2.1),
            (1.05, 0.56, 0.36, 0.40, -0.03, 2.2),
            (0.25, 0.59, 0.56, 0.42, 0.05, 2.2),
            (-0.90, 0.52, 0.48, 0.38, 0.05, 2.1),
            (-2.20, 0.26, 0.24, 0.22, 0.04, 2.0),
            (-3.55, 0.15, 0.16, 0.15, 0.06, 2.0),
            (-4.55, 0.08, 0.12, 0.10, 0.08, 2.0),
        ],
        "cabin": {"y_fwd": 1.15, "y_aft": -1.15, "rx": 0.56, "rz": 0.52, "z_sill": 0.16, "bulge": 0.66},
        "wing": {
            "span": 11.94, "z_root": -0.30, "le_root": 0.48, "le_sweep": 1.0, "dihedral": 5.0,
            "chord": [(0.0, 1.38), (2.80, 1.26), (5.97, 0.78)],
            "flap": (0.65, 3.55), "aileron": (3.58, 5.65),
            "winglets": 0.48,
        },
        "fin": {"y_le": -3.95, "sweep": 0.62, "z0": 0.05, "z1": 1.42, "c_root": 1.22, "c_tip": 0.68},
        "htail": {"span": 3.12, "y_le": -4.46, "sweep": 0.14, "z": 1.40, "c_root": 0.68, "c_tip": 0.50},
        "wheels": [
            ("Nose_Wheel", 0.0, 1.65, -0.86, 0.16, 0.10, True),
            ("Main_Wheel", -1.42, -0.34, -0.84, 0.18, 0.12, True),
            ("Main_Wheel", 1.42, -0.34, -0.84, 0.18, 0.12, True),
        ],
    },
    # 4. Piper PA-28-181 Archer (180 hp, low-wing tapered cruiser)
    {
        "id": "pa28",
        "body_color": (0.96, 0.95, 0.93),
        "accent": (0.62, 0.11, 0.18),
        "chrome_spinner": True,
        "prop_hub": (2.06, -0.06),
        "prop_r": 0.96,
        "blades": 2,
        "gear_attach_z": -0.34,
        "fuselage": [
            (2.04, 0.15, 0.15, 0.15, -0.06, 2.1),
            (1.65, 0.44, 0.30, 0.34, -0.05, 2.5),
            (0.95, 0.56, 0.38, 0.42, -0.03, 2.8),
            (0.20, 0.57, 0.60, 0.44, 0.06, 3.0),
            (-0.90, 0.54, 0.56, 0.42, 0.06, 2.9),
            (-2.05, 0.36, 0.36, 0.30, 0.05, 2.5),
            (-3.25, 0.22, 0.24, 0.20, 0.06, 2.3),
            (-4.45, 0.08, 0.15, 0.12, 0.08, 2.1),
        ],
        "cabin": {"y_fwd": 0.98, "y_aft": -1.30, "rx": 0.54, "rz": 0.46, "z_sill": 0.20, "bulge": 0.55},
        "wing": {
            "span": 10.67, "z_root": -0.32, "le_root": 0.44, "le_sweep": 2.2, "dihedral": 7.0,
            "chord": [(0.0, 1.60), (2.60, 1.60), (5.335, 1.07)],
            "flap": (0.60, 2.60), "aileron": (2.62, 4.98),
        },
        "fin": {"y_le": -3.65, "sweep": 0.72, "z0": 0.10, "z1": 1.48, "c_root": 1.15, "c_tip": 0.55},
        "htail": {"span": 3.92, "y_le": -4.04, "sweep": 0.04, "z": 0.16, "c_root": 0.76, "c_tip": 0.76},
        "wheels": [
            ("Nose_Wheel", 0.0, 1.52, -0.79, 0.16, 0.10, True),
            ("Main_Wheel", -1.52, -0.48, -0.78, 0.17, 0.11, True),
            ("Main_Wheel", 1.52, -0.48, -0.78, 0.17, 0.11, True),
        ],
    },
    # 5. Cessna 182T Skylane (230 hp, 3-blade constant-speed high-wing mountain tourer)
    {
        "id": "c182t",
        "body_color": (0.96, 0.96, 0.97),
        "accent": (0.68, 0.10, 0.14),
        "chrome_spinner": True,
        "prop_hub": (2.30, -0.04),
        "prop_r": 1.00,
        "blades": 3,
        "gear_attach_z": -0.48,
        "fuselage": [
            (2.28, 0.17, 0.17, 0.17, -0.04, 2.1),
            (1.90, 0.46, 0.34, 0.38, -0.05, 2.5),
            (1.15, 0.59, 0.42, 0.46, -0.05, 2.9),
            (0.42, 0.61, 0.74, 0.50, 0.09, 3.3),
            (-0.85, 0.59, 0.72, 0.48, 0.09, 3.3),
            (-1.80, 0.48, 0.48, 0.38, 0.05, 2.8),
            (-3.25, 0.27, 0.28, 0.24, 0.07, 2.4),
            (-4.95, 0.08, 0.18, 0.12, 0.10, 2.2),
        ],
        "cabin": {"y_fwd": 1.04, "y_aft": -1.52, "rx": 0.58, "rz": 0.48, "z_sill": 0.32, "bulge": 0.52},
        "wing": {
            "span": 10.97, "z_root": 0.84, "le_root": 0.58, "le_sweep": 1.2, "dihedral": 1.75,
            "chord": [(0.0, 1.63), (2.60, 1.63), (5.485, 1.09)],
            "flap": (0.62, 2.60), "aileron": (2.62, 5.10),
            "struts": (0.58, -0.40, 3.05),
        },
        "fin": {"y_le": -3.65, "sweep": 0.98, "z0": 0.18, "z1": 1.72, "c_root": 1.55, "c_tip": 0.70},
        "htail": {"span": 3.56, "y_le": -4.35, "sweep": 0.28, "z": 0.12, "c_root": 1.28, "c_tip": 0.73},
        "wheels": [
            ("Nose_Wheel", 0.0, 1.32, -1.03, 0.17, 0.11, True),
            ("Main_Wheel", -1.37, -0.37, -1.01, 0.19, 0.12, True),
            ("Main_Wheel", 1.37, -0.37, -1.01, 0.19, 0.12, True),
        ],
    },
    # 6. Cessna 152 (110 hp, classic 2-seat flight school trainer)
    {
        "id": "c152",
        "body_color": (0.96, 0.96, 0.97),
        "accent": (0.82, 0.28, 0.08),
        "chrome_spinner": True,
        "prop_hub": (1.82, -0.05),
        "prop_r": 0.88,
        "blades": 2,
        "gear_attach_z": -0.42,
        "fuselage": [
            (1.80, 0.14, 0.14, 0.14, -0.05, 2.1),
            (1.50, 0.40, 0.28, 0.32, -0.05, 2.5),
            (0.92, 0.50, 0.35, 0.40, -0.04, 2.9),
            (0.32, 0.52, 0.64, 0.44, 0.07, 3.3),
            (-0.75, 0.50, 0.60, 0.42, 0.06, 3.2),
            (-1.65, 0.38, 0.38, 0.32, 0.04, 2.7),
            (-2.85, 0.22, 0.24, 0.20, 0.06, 2.3),
            (-4.20, 0.07, 0.16, 0.11, 0.09, 2.1),
        ],
        "cabin": {"y_fwd": 0.88, "y_aft": -1.15, "rx": 0.49, "rz": 0.42, "z_sill": 0.26, "bulge": 0.52},
        "wing": {
            "span": 10.16, "z_root": 0.68, "le_root": 0.48, "le_sweep": 1.0, "dihedral": 1.0,
            "chord": [(0.0, 1.63), (2.30, 1.63), (5.08, 1.13)],
            "flap": (0.55, 2.30), "aileron": (2.32, 4.82),
            "struts": (0.50, -0.34, 2.75),
        },
        "fin": {"y_le": -3.25, "sweep": 0.88, "z0": 0.14, "z1": 1.54, "c_root": 1.25, "c_tip": 0.55},
        "htail": {"span": 3.05, "y_le": -3.78, "sweep": 0.22, "z": 0.10, "c_root": 1.06, "c_tip": 0.66},
        "wheels": [
            ("Nose_Wheel", 0.0, 1.18, -0.90, 0.16, 0.10, False),
            ("Main_Wheel", -1.16, -0.29, -0.89, 0.17, 0.11, False),
            ("Main_Wheel", 1.16, -0.29, -0.89, 0.17, 0.11, False),
        ],
    },
    # 7. Piper J-3 Cub (65 hp, Lock Haven Cub Yellow tandem bush taildragger!)
    {
        "id": "j3",
        "body_color": (0.95, 0.72, 0.07),
        "accent": (0.08, 0.09, 0.10),
        "trim2": (0.95, 0.72, 0.07),
        "exposed_cylinders": True,
        "prop_hub": (1.74, -0.02),
        "prop_r": 0.91,
        "blades": 2,
        "gear_attach_z": -0.44,
        "fuselage": [
            (1.72, 0.13, 0.15, 0.15, -0.02, 2.1),
            (1.38, 0.31, 0.28, 0.32, -0.03, 2.5),
            (0.85, 0.35, 0.34, 0.40, -0.02, 3.1),
            (0.25, 0.36, 0.62, 0.44, 0.06, 3.5),
            (-0.85, 0.35, 0.58, 0.42, 0.06, 3.4),
            (-1.85, 0.27, 0.36, 0.30, 0.04, 2.9),
            (-3.05, 0.17, 0.24, 0.20, 0.05, 2.5),
            (-4.35, 0.06, 0.16, 0.12, 0.06, 2.2),
        ],
        "cabin": {"y_fwd": 0.85, "y_aft": -1.15, "rx": 0.34, "rz": 0.40, "z_sill": 0.24, "bulge": 0.48, "side_by_side": False},
        "wing": {
            "span": 10.73, "z_root": 0.62, "le_root": 0.52, "le_sweep": 0.0, "dihedral": 0.7,
            "chord": [(0.0, 1.60), (4.80, 1.60), (5.365, 1.05)],
            "aileron": (2.75, 5.10),
            "struts": (0.35, -0.38, 2.95),
        },
        "fin": {"y_le": -3.85, "sweep": 0.28, "z0": 0.08, "z1": 1.32, "c_root": 1.02, "c_tip": 0.56},
        "htail": {"span": 2.90, "y_le": -3.95, "sweep": 0.24, "z": 0.08, "c_root": 1.04, "c_tip": 0.58},
        "wheels": [
            ("Main_Wheel", -0.90, 0.45, -0.82, 0.22, 0.14, False),
            ("Main_Wheel", 0.90, 0.45, -0.82, 0.22, 0.14, False),
            ("Tail_Wheel", 0.0, -4.56, -0.05, 0.08, 0.05, False),
        ],
    },
    # 8. Robin DR400-180 Regent (180 hp, cranked-dihedral French wooden cruiser & aerotow tug — upgraded with full articulated surfaces!)
    {
        "id": "dr400",
        "body_color": (0.96, 0.96, 0.97),
        "accent": (0.82, 0.13, 0.10),
        "prop_hub": (2.02, -0.02),
        "prop_r": 0.96,
        "blades": 2,
        "gear_attach_z": -0.34,
        "fuselage": [
            (2.00, 0.14, 0.14, 0.14, -0.02, 2.1),
            (1.65, 0.42, 0.28, 0.32, -0.02, 2.4),
            (1.05, 0.56, 0.36, 0.42, -0.02, 2.7),
            (0.25, 0.58, 0.44, 0.44, 0.00, 2.8),
            (-0.75, 0.52, 0.40, 0.40, 0.00, 2.6),
            (-1.95, 0.30, 0.28, 0.26, 0.05, 2.3),
            (-3.25, 0.17, 0.20, 0.16, 0.10, 2.1),
            (-4.45, 0.07, 0.14, 0.10, 0.14, 2.0),
        ],
        "cabin": {"y_fwd": 1.12, "y_aft": -1.05, "rx": 0.55, "rz": 0.48, "z_sill": 0.18, "bulge": 0.64},
        "wing": {
            "span": 8.72, "z_root": -0.34, "le_root": 0.56, "le_sweep": 1.2,
            "crank": (2.70, 14.0),
            "chord": [(0.0, 1.86), (1.20, 1.71), (2.70, 1.71), (4.36, 0.92)],
            "flap": (0.68, 2.70), "aileron": (2.72, 4.30),
        },
        "fin": {"y_le": -3.50, "sweep": 0.54, "z0": 0.10, "z1": 1.38, "c_root": 1.18, "c_tip": 0.68},
        "htail": {"span": 3.20, "y_le": -3.55, "sweep": 0.02, "z": 0.18, "c_root": 0.88, "c_tip": 0.88},
        "wheels": [
            ("Nose_Wheel", 0.0, 1.49, -0.86, 0.16, 0.10, True),
            ("Main_Wheel", -1.29, -0.16, -0.85, 0.18, 0.11, True),
            ("Main_Wheel", 1.29, -0.16, -0.85, 0.18, 0.11, True),
        ],
    },
    # 9. Extra 300L (300 hp, unlimited competition aerobatic monoplane!)
    {
        "id": "extra300",
        "body_color": (0.96, 0.97, 0.98),
        "accent": (0.86, 0.12, 0.10),
        "accent_ailerons": True,
        "prop_hub": (1.92, 0.00),
        "prop_r": 1.00,
        "blades": 3,
        "gear_attach_z": -0.36,
        "fuselage": [
            (1.90, 0.16, 0.16, 0.16, 0.00, 2.0),
            (1.50, 0.42, 0.34, 0.36, 0.00, 2.1),
            (0.85, 0.45, 0.40, 0.42, 0.00, 2.2),
            (0.10, 0.44, 0.42, 0.44, 0.00, 2.2),
            (-0.95, 0.40, 0.38, 0.40, 0.00, 2.1),
            (-2.15, 0.26, 0.26, 0.26, 0.02, 2.0),
            (-3.35, 0.15, 0.18, 0.16, 0.03, 2.0),
            (-4.40, 0.07, 0.14, 0.12, 0.04, 2.0),
        ],
        "cabin": {"y_fwd": 0.72, "y_aft": -1.35, "rx": 0.41, "rz": 0.44, "z_sill": 0.16, "bulge": 0.65, "side_by_side": False},
        "wing": {
            "span": 8.00, "z_root": -0.12, "le_root": 0.48, "le_sweep": 3.5, "dihedral": 0.0,
            "thick": 0.12, "camber": 0.0,
            "chord": [(0.0, 1.85), (4.00, 0.88)],
            "aileron": (1.01, 3.96),
        },
        "fin": {"y_le": -3.50, "sweep": 0.38, "z0": 0.02, "z1": 1.32, "c_root": 1.20, "c_tip": 0.55},
        "htail": {"span": 3.20, "y_le": -3.45, "sweep": 0.26, "z": 0.10, "c_root": 0.92, "c_tip": 0.68},
        "wheels": [
            ("Main_Wheel", -0.90, 0.43, -1.18, 0.18, 0.11, True),
            ("Main_Wheel", 0.90, 0.43, -1.18, 0.18, 0.11, True),
            ("Tail_Wheel", 0.0, -4.47, -0.32, 0.07, 0.05, False),
        ],
    },
]

for ga_spec in GA_SPECS:
    build_ga(ga_spec)
