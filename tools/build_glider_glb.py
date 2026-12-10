#!/usr/bin/env python3
"""Parametric headless-Blender sailplane generator (Sand3D-style declarative assembly).

Generates high-detail, articulated PBR .glb sailplanes aligned to the millimeter
with the Cayley Glider 240 Hz lifting-line FDM & cockpit coordinate frame:
  - assets/ask21.glb      (Schleicher ASK 21, 17 m trainer)
  - assets/ventus2cx.glb  (Schempp-Hirth Ventus-2cx, 18 m XC sailplane)

Blender axes -> glTF (+Y up) axes:
  Blender +X -> glTF +X (Right wing)
  Blender +Y -> glTF -Z (Nose forward = FDM +x)
  Blender +Z -> glTF +Y (Up = FDM -z)

Run:
  blender --background --python tools/build_glider_glb.py
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT_DIR, "assets")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, roughness=0.2, metallic=0.0, coat=0.0, alpha=1.0):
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


def naca_cambered(n=22, thickness=0.135, camber=0.025, p=0.4, cut=1.0):
    """Return closed 2D airfoil loop (u in 0..cut along chord, v = thickness/camber)."""
    top, bot = [], []
    for i in range(n + 1):
        # Cosine spacing for crisp leading edge
        t = 0.5 * (1.0 - math.cos(math.pi * i / n)) * cut
        yt = 5.0 * thickness * (
            0.2969 * math.sqrt(max(t, 0.0))
            - 0.1260 * t
            - 0.3516 * t * t
            + 0.2843 * t * t * t
            - 0.1036 * t * t * t * t
        )
        if t < p:
            yc = camber / (p * p) * (2.0 * p * t - t * t)
        else:
            yc = camber / ((1.0 - p) ** 2) * ((1.0 - 2.0 * p) + 2.0 * p * t - t * t)
        top.append((t, yc + yt))
        bot.append((t, yc - yt))
    # Loop: TE top -> LE -> TE bot (closed)
    pts = list(reversed(top)) + bot[1:]
    return pts


def create_loft_mesh(name, rings, mat, cap_ends=True, smooth=True):
    """Loft a list of 3D vertex rings (each ring same length) into a smooth mesh object."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()

    ring_verts = []
    for r in rings:
        ring_verts.append([bm.verts.new(Vector(p)) for p in r])
    bm.verts.ensure_lookup_table()

    m = len(ring_verts[0])
    for j in range(len(ring_verts) - 1):
        r0 = ring_verts[j]
        r1 = ring_verts[j + 1]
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


def build_sailplane(spec):
    clear_scene()
    root = bpy.data.objects.new(spec["id"] + "_Root", None)
    bpy.context.collection.objects.link(root)

    # PBR Materials
    gelcoat = make_mat("Gelcoat_White", (0.95, 0.96, 0.97), roughness=0.14, coat=0.88)
    accent = make_mat("Livery_Accent", spec["accent"], roughness=0.18, coat=0.75)
    dark_trim = make_mat("Carbon_Trim", (0.09, 0.10, 0.11), roughness=0.45, metallic=0.1)
    cockpit_mat = make_mat("Cockpit_Interior", (0.14, 0.15, 0.16), roughness=0.68)
    af_red = make_mat("AF_SignalRed", (0.86, 0.12, 0.09), roughness=0.28, coat=0.3)
    rubber = make_mat("Tire_Rubber", (0.05, 0.05, 0.06), roughness=0.82)
    alloy = make_mat("Alloy_Hub", (0.72, 0.75, 0.78), roughness=0.28, metallic=0.85)
    canopy_glass = make_mat("Canopy_Glass", (0.10, 0.19, 0.28), roughness=0.04, metallic=0.15, coat=1.0, alpha=0.42)

    # ------------------------------------------------------------------ 1. Sculpted Fuselage
    # Stations: (y_fwd, rx, rz_top, rz_bot, z_center)
    stations = spec["fuselage"]
    n_seg = 28
    fuse_rings = []
    for y_pos, rx, rz_top, rz_bot, zc in stations:
        ring = []
        for i in range(n_seg):
            ang = 2.0 * math.pi * i / n_seg
            ca, sa = math.cos(ang), math.sin(ang)
            x = rx * ca
            # Slightly fuller upper canopy shoulder, sleek flat belly
            rz = rz_top if sa >= 0 else rz_bot
            z = zc + rz * sa
            ring.append((x, y_pos, z))
        fuse_rings.append(ring)

    fuse = create_loft_mesh("Fuselage", fuse_rings, gelcoat, cap_ends=True, smooth=True)
    fuse.parent = root

    # Sleek cheatline / nose accent stripe
    stripe_rings = []
    for y_pos, rx, rz_top, rz_bot, zc in stations[1:6]:
        ring = []
        for i in range(n_seg):
            ang = 2.0 * math.pi * i / n_seg
            ca, sa = math.cos(ang), math.sin(ang)
            x = (rx + 0.005) * ca
            z = zc + (0.04 + 0.045 * sa)
            ring.append((x, y_pos, z))
        stripe_rings.append(ring)
    # Minimal nose tip accent cap
    nose_y, nose_rx, nose_rzt, nose_rzb, nose_zc = stations[0]
    nose_y1, nose_rx1, nose_rzt1, nose_rzb1, nose_zc1 = stations[1]
    nose_rings = []
    for frac in (0.0, 0.45, 0.85):
        y = nose_y + (nose_y1 - nose_y) * frac
        rx = (nose_rx + (nose_rx1 - nose_rx) * frac) + 0.004
        rzt = (nose_rzt + (nose_rzt1 - nose_rzt) * frac) + 0.004
        rzb = (nose_rzb + (nose_rzb1 - nose_rzb) * frac) + 0.004
        zc = nose_zc + (nose_zc1 - nose_zc) * frac
        nose_rings.append([(rx * math.cos(2 * math.pi * i / n_seg), y, zc + (rzt if math.sin(2 * math.pi * i / n_seg) >= 0 else rzb) * math.sin(2 * math.pi * i / n_seg)) for i in range(n_seg)])
    nose_cap = create_loft_mesh("Nose_Accent", nose_rings, accent, cap_ends=True, smooth=True)
    nose_cap.parent = root

    # ------------------------------------------------------------------ 2. Smooth Sculpted Teardrop Bubble Canopy & Interior Frame
    # Interpolate a smooth 15-station aerodynamic teardrop dome with tapered nose & aft fairing
    c_raw = spec["canopy"]
    y_front = c_raw[0][0] + 0.14
    y_back = c_raw[-1][0] - 0.12
    c_mid_rx = max(s[1] for s in c_raw) * 0.96
    c_mid_rz = max(s[2] for s in c_raw) * 0.95
    c_zb = sum(s[3] for s in c_raw) / len(c_raw)
    c_rings = []
    c_seg = 24
    n_len = 15
    for k in range(n_len):
        t = k / (n_len - 1)  # 0 = front tip, 1 = rear turtledeck blend
        y_pos = y_front + (y_back - y_front) * t
        # Smooth teardrop envelope (fuller slightly forward of center, tapering cleanly at both ends)
        env = math.sin(math.pi * t) ** 0.72 * (1.0 + 0.12 * math.sin(2.0 * math.pi * t))
        rx = max(0.015, c_mid_rx * env)
        rz = max(0.012, c_mid_rz * env)
        zb = c_zb - 0.04 * (1.0 - env)
        ring = []
        for i in range(c_seg):
            ang = math.pi * i / (c_seg - 1)  # 0 (right sill) -> pi (left sill)
            x = rx * math.cos(ang)
            z = zb + rz * math.sin(ang)
            ring.append((x, y_pos, z))
        c_rings.append(ring)
    canopy = create_loft_mesh("Canopy_Glass", c_rings, canopy_glass, cap_ends=False, smooth=True)
    canopy.parent = root

    # Internal canopy bow arch frame (sized slightly smaller than glass so it stays 100% inside)
    bow_y = spec["bow_y"]
    bow_rx, bow_rz, bow_zb = spec["bow_dim"]
    bow_rx *= 0.91
    bow_rz *= 0.90
    bow_rings = []
    for dy in (-0.016, 0.0, 0.016):
        ring = []
        for i in range(18):
            ang = math.pi * i / 17.0
            ring.append((bow_rx * math.cos(ang), bow_y + dy, bow_zb + bow_rz * math.sin(ang)))
        for i in range(17, -1, -1):
            ang = math.pi * i / 17.0
            ring.append(((bow_rx - 0.022) * math.cos(ang), bow_y + dy, bow_zb + (bow_rz - 0.022) * math.sin(ang)))
        bow_rings.append(ring)
    bow = create_loft_mesh("Canopy_Frame", bow_rings, dark_trim, cap_ends=True, smooth=True)
    bow.parent = root

    # Sculpted cockpit interior headrest + glare shield + stick + 3D Pilot Figure (hidden in 1st-person view)
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.095, depth=0.22, location=(0, spec["headrest_y"], 0.17))
    hr = bpy.context.active_object
    hr.name = "Cockpit_Headrest"
    hr.scale = (1.0, 0.48, 1.0)
    hr.rotation_euler = (0.35, 0, 0)
    hr.data.materials.append(cockpit_mat)
    hr.parent = root

    # Molded dark instrument coaming / glare shield inside front canopy
    py_pilot = spec["headrest_y"] + 0.16
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.14, depth=0.26, location=(0, py_pilot + 0.50, 0.18), rotation=(math.pi / 2, 0, 0))
    coam = bpy.context.active_object
    coam.name = "Cockpit_Coaming"
    coam.scale = (1.05, 0.72, 1.0)
    coam.data.materials.append(cockpit_mat)
    coam.parent = root

    # 3D Pilot Figure (flight jacket torso, harness, head, white glider sun-hat, dark sunglasses)
    pilot = bpy.data.objects.new("Pilot_Figure", None)
    bpy.context.collection.objects.link(pilot)
    pilot.parent = root

    jacket_mat = make_mat("Pilot_Jacket", (0.12, 0.18, 0.28), roughness=0.72)
    skin_mat = make_mat("Pilot_Skin", (0.82, 0.64, 0.52), roughness=0.55)
    hat_mat = make_mat("Glider_Hat", (0.96, 0.96, 0.94), roughness=0.65)
    visor_mat = make_mat("Pilot_Shades", (0.04, 0.05, 0.06), roughness=0.08, metallic=0.4)

    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.16, location=(0, py_pilot + 0.05, 0.12))
    torso = bpy.context.active_object
    torso.name = "Pilot_Torso"
    torso.scale = (1.15, 0.85, 1.25)
    torso.rotation_euler = (-0.28, 0, 0)
    torso.data.materials.append(jacket_mat)
    torso.parent = pilot

    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.088, location=(0, py_pilot + 0.10, 0.34))
    head = bpy.context.active_object
    head.name = "Pilot_Head"
    head.scale = (0.92, 1.02, 1.08)
    head.data.materials.append(skin_mat)
    head.parent = pilot

    # Iconic white glider pilot sun hat (crown + brim)
    bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.092, depth=0.065, location=(0, py_pilot + 0.09, 0.415))
    crown = bpy.context.active_object
    crown.name = "Pilot_HatCrown"
    crown.data.materials.append(hat_mat)
    crown.parent = pilot

    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.145, depth=0.012, location=(0, py_pilot + 0.10, 0.390))
    brim = bpy.context.active_object
    brim.name = "Pilot_HatBrim"
    brim.rotation_euler = (-0.08, 0, 0)
    brim.data.materials.append(hat_mat)
    brim.parent = pilot

    # Dark aviator sunglasses
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, py_pilot + 0.182, 0.345))
    shades = bpy.context.active_object
    shades.name = "Pilot_Sunglasses"
    shades.scale = (0.125, 0.022, 0.036)
    shades.data.materials.append(visor_mat)
    shades.parent = pilot

    # High-visibility competition wingtip bands (painted band inboard of each winglet)
    # Added right after wings below via Wing_Main accent bands!

    # ------------------------------------------------------------------ 3. Wortmann Airfoil Wings + Blended Winglets
    half = spec["span"] / 2.0
    wing_x0 = spec["wing_x"]
    wing_z0 = spec["wing_z"]
    dih_rad = math.radians(spec["dihedral"])
    chord_tab = spec["chord"]
    twist_tab = spec["twist"]
    c0 = lerp_tab(chord_tab, 0.0)

    def wing_le_y(ax):
        c = lerp_tab(chord_tab, ax)
        return wing_x0 + 0.25 * c0 - 0.35 * (c0 - c)

    def wing_z(ax):
        return wing_z0 + math.tan(dih_rad) * ax

    prof_full = naca_cambered(n=20, thickness=0.135, camber=0.026, cut=0.72)

    # Dense span stations for buttery wing-flex & taper transitions
    xs_pos = [0.0, 0.38, 0.9, 1.8, 2.78, 4.13, 5.2, 6.4, 7.5, half - 0.35, half]
    span_xs = list(reversed([-x for x in xs_pos[1:]])) + xs_pos

    wing_rings = []
    for x in span_xs:
        ax = abs(x)
        c = lerp_tab(chord_tab, ax)
        le = wing_le_y(ax)
        wz = wing_z(ax)
        inc = math.radians(lerp_tab(twist_tab, ax))
        ci, si = math.cos(inc), math.sin(inc)
        ring = []
        for u, v in prof_full:
            # Local airfoil: u along -Y (aft from LE), v along +Z
            ly = -(u - 0.25) * c
            lz = v * c
            ry = ly * ci - lz * si
            rz = ly * si + lz * ci
            ring.append((x, le - 0.25 * c + ry, wz + rz))
        wing_rings.append(ring)

    wing_obj = create_loft_mesh("Wing_Main", wing_rings, gelcoat, cap_ends=True, smooth=True)
    wing_obj.parent = root

    # Swept blended winglets (painted in high-visibility accent color)
    wl_prof = naca_cambered(n=14, thickness=0.11, camber=0.015, cut=1.0)
    for sd, tag in ((-1, "L"), (1, "R")):
        wl_rings = []
        c_tip = lerp_tab(chord_tab, half)
        le_tip = wing_le_y(half)
        z_tip = wing_z(half)
        steps = 7
        for k in range(steps):
            t = k / (steps - 1)
            # Smooth curve from horizontal tip upward into swept vertical winglet
            ang = t * math.radians(80.0)
            cx = sd * (half + 0.24 * math.sin(ang * 0.9))
            cz = z_tip + 0.56 * (1.0 - math.cos(ang))
            cy = le_tip - 0.26 * t
            c = c_tip * (1.0 - 0.52 * t)
            # Normal vector rotates smoothly from +Z to -sd*X
            nx = -sd * math.sin(ang)
            nz = math.cos(ang)
            ring = []
            for u, v in wl_prof:
                ring.append((cx + nx * v * c, cy - u * c, cz + nz * v * c))
            wl_rings.append(ring)
        wl = create_loft_mesh(f"Winglet_{tag}", wl_rings, accent, cap_ends=True, smooth=True)
        wl.parent = root

    # ------------------------------------------------------------------ 4. Articulated Control Surfaces (Pivoted at Hinge!)
    def build_hinged_surface(name, x0, x1, cut_start=0.72, mat=gelcoat):
        """Create a control surface whose object origin sits on the hinge line so rotation_euler.x deflects it."""
        xm = 0.5 * (x0 + x1)
        axm = abs(xm)
        cm = lerp_tab(chord_tab, axm)
        hinge_y = wing_le_y(axm) - cut_start * cm
        hinge_z = wing_z(axm)

        # Build surface rings in local coordinates relative to (xm, hinge_y, hinge_z)
        cs_rings = []
        for x in (x0, x1):
            ax = abs(x)
            c = lerp_tab(chord_tab, ax)
            hy = wing_le_y(ax) - cut_start * c
            hz = wing_z(ax)
            ch = c * (1.0 - cut_start)
            th = 0.048 * c
            # Wedge airfoil trailing section
            pts = [
                (0.0, th),
                (-0.35 * ch, 0.72 * th),
                (-ch, 0.004),
                (-ch, -0.004),
                (-0.35 * ch, -0.62 * th),
                (0.0, -0.85 * th),
            ]
            ring = [(x - xm, (hy - hinge_y) + ly, (hz - hinge_z) + lz) for ly, lz in pts]
            cs_rings.append(ring)

        obj = create_loft_mesh(name, cs_rings, mat, cap_ends=True, smooth=True)
        obj.location = (xm, hinge_y, hinge_z)
        obj.parent = root
        return obj

    # Fixed inboard trailing edge fill + articulated Ailerons & optional Flaps
    ail_y0, ail_y1 = spec["aileron"]
    flap_range = spec.get("flap")
    for sd, tag in ((-1, "L"), (1, "R")):
        a0, a1 = (sd * ail_y1, sd * ail_y0) if sd < 0 else (ail_y0, ail_y1)
        build_hinged_surface(f"Aileron_{tag}", a0, a1, 0.72, gelcoat)
        if flap_range:
            f0, f1 = (sd * flap_range[1], sd * flap_range[0]) if sd < 0 else (flap_range[0], flap_range[1])
            build_hinged_surface(f"Flap_{tag}", f0, f1, 0.72, gelcoat)
        else:
            # Fixed inboard TE filler
            i0, i1 = (sd * (ail_y0 - 0.02), sd * 0.35) if sd < 0 else (0.35, ail_y0 - 0.02)
            build_hinged_surface(f"WingTE_{tag}", i0, i1, 0.72, gelcoat)

    # ------------------------------------------------------------------ 5. Schempp-Hirth Airbrakes (AF - Signal Red Paddles)
    af_y0, af_y1 = spec["spoiler"]
    af_span = af_y1 - af_y0
    af_xm = 0.5 * (af_y0 + af_y1)
    for sd, tag in ((-1, "L"), (1, "R")):
        sx = sd * af_xm
        c_af = lerp_tab(chord_tab, af_xm)
        sy = wing_le_y(af_xm) - 0.44 * c_af
        sz = wing_z(af_xm) + 0.048 * c_af

        af_group = bpy.data.objects.new(f"Airbrake_{tag}", None)
        af_group.location = (sx, sy, sz)
        af_group.rotation_euler = (0.0, -sd * dih_rad, 0.0)
        bpy.context.collection.objects.link(af_group)
        af_group.parent = root

        # Signal red Schempp-Hirth blade sized to stay 100% hidden inside thin wings when retracted
        blade_h = min(0.085, 0.095 * c_af)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, -blade_h * 0.52))
        blade = bpy.context.active_object
        blade.name = f"AF_Blade_{tag}"
        blade.scale = (af_span, 0.014, blade_h)
        blade.data.materials.append(af_red)
        blade.parent = af_group

        # Flush white wing-cap strip on top of paddle
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.001))
        cap = bpy.context.active_object
        cap.name = f"AF_Cap_{tag}"
        cap.scale = (af_span + 0.01, 0.036, 0.007)
        cap.data.materials.append(gelcoat)
        cap.parent = af_group

    # ------------------------------------------------------------------ 6. Swept T-Tail: Vertical Fin, Rudder, H-Stab & Elevator
    fin_y0 = spec["fin_y"]
    fin_h0, fin_h1 = spec["fin_h"]
    fin_c0, fin_c1 = spec["fin_c"]
    fin_sweep = spec["fin_sweep"]
    sym_prof = naca_cambered(n=14, thickness=0.11, camber=0.0, cut=0.68)

    fin_rings = []
    for t in (0.0, 0.5, 1.0):
        z = fin_h0 + (fin_h1 - fin_h0) * t
        c = fin_c0 + (fin_c1 - fin_c0) * t
        le = fin_y0 - fin_sweep * (z - fin_h0)
        ring = [(v * c, le - u * c, z) for u, v in sym_prof]
        fin_rings.append(ring)
    fin = create_loft_mesh("Vertical_Fin", fin_rings, gelcoat, cap_ends=True, smooth=True)
    fin.parent = root

    # Articulated Rudder (pivoted around vertical hinge line)
    rud_zm = 0.5 * (fin_h0 + fin_h1)
    rud_cm = 0.5 * (fin_c0 + fin_c1)
    rud_hy = fin_y0 - fin_sweep * (rud_zm - fin_h0) - 0.68 * rud_cm
    rud_rings = []
    for t in (0.0, 1.0):
        z = fin_h0 + (fin_h1 - fin_h0) * t
        c = fin_c0 + (fin_c1 - fin_c0) * t
        hy = fin_y0 - fin_sweep * (z - fin_h0) - 0.68 * c
        ch = c * 0.32
        th = 0.045 * c
        pts = [(th, 0.0), (0.6 * th, -0.4 * ch), (0.004, -ch), (-0.004, -ch), (-0.6 * th, -0.4 * ch), (-th, 0.0)]
        rud_rings.append([(lx, (hy - rud_hy) + ly, z - rud_zm) for lx, ly in pts])
    rudder = create_loft_mesh("Rudder", rud_rings, accent, cap_ends=True, smooth=True)
    rudder.location = (0.0, rud_hy, rud_zm)
    rudder.parent = root

    # Horizontal Stabilizer (T-tail top)
    ht_y = spec["ht_y"]
    ht_z = spec["ht_z"]
    ht_span = spec["ht_half"]
    ht_c0, ht_c1 = spec["ht_c"]
    ht_rings = []
    for x in (-ht_span, -ht_span * 0.5, 0.0, ht_span * 0.5, ht_span):
        t = abs(x) / ht_span
        c = ht_c0 + (ht_c1 - ht_c0) * t
        le = ht_y - 0.10 * abs(x)
        ht_rings.append([(x, le - u * c, ht_z + v * c) for u, v in sym_prof])
    hstab = create_loft_mesh("H_Stabilizer", ht_rings, gelcoat, cap_ends=True, smooth=True)
    hstab.parent = root

    # Articulated Elevator (pivoted on X hinge)
    el_hy = ht_y - 0.68 * ht_c0
    el_rings = []
    for x in (-ht_span, 0.0, ht_span):
        t = abs(x) / ht_span
        c = ht_c0 + (ht_c1 - ht_c0) * t
        hy = ht_y - 0.10 * abs(x) - 0.68 * c
        ch = c * 0.32
        th = 0.042 * c
        pts = [(0.0, th), (-0.4 * ch, 0.6 * th), (-ch, 0.004), (-ch, -0.004), (-0.4 * ch, -0.6 * th), (0.0, -th)]
        el_rings.append([(x, (hy - el_hy) + ly, lz) for ly, lz in pts])
    elev = create_loft_mesh("Elevator", el_rings, gelcoat, cap_ends=True, smooth=True)
    elev.location = (0.0, el_hy, ht_z)
    elev.parent = root

    # ------------------------------------------------------------------ 7. Landing Gear, Wheels & Strut Forks (Physically Attached!)
    gear_grp = bpy.data.objects.new("Gear_Group", None)
    bpy.context.collection.objects.link(gear_grp)
    gear_grp.parent = root

    for w_name, wy, wz, wr, ww in spec["wheels"]:
        # Tuck tailwheel snugly into the bottom of the fin root / tailcone fairing
        if w_name == "Tail_Wheel":
            wz = -0.02
            wy = spec["fin_y"] - 0.35
        bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=wr, depth=ww, location=(0, wy, wz), rotation=(0, math.pi / 2, 0))
        tire = bpy.context.active_object
        tire.name = w_name
        tire.data.materials.append(rubber)
        for p in tire.data.polygons:
            p.use_smooth = True
        tire.parent = gear_grp

        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=wr * 0.52, depth=ww + 0.012, location=(0, 0, 0), rotation=(0, 0, 0))
        hub = bpy.context.active_object
        hub.name = w_name + "_Hub"
        hub.data.materials.append(alloy)
        hub.parent = tire

        # Structural strut fork & wheel-well collar physically attaching every wheel up into the fuselage belly
        strut_top = 0.06 if w_name == "Tail_Wheel" else -0.10
        strut_h = max(0.08, strut_top - wz)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, wy, wz + strut_h * 0.5))
        strut = bpy.context.active_object
        strut.name = w_name + "_Strut"
        strut.scale = (ww * 1.15 if w_name == "Tail_Wheel" else 0.045, wr * 1.15 if w_name == "Tail_Wheel" else 0.065, strut_h)
        strut.data.materials.append(gelcoat if w_name == "Tail_Wheel" else dark_trim)
        strut.parent = gear_grp

    out_path = os.path.join(OUT_DIR, spec["id"] + ".glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_apply=False,
    )
    print(f"Exported {out_path} ({os.path.getsize(out_path) // 1024} KB)")


SPECS = [
    {
        "id": "ask21",
        "accent": (0.86, 0.16, 0.12),  # Classic Schleicher crimson-red tips & nose
        "span": 17.0,
        "wing_x": 0.06,
        "wing_z": 0.15,
        "dihedral": 4.0,
        "chord": [[0.0, 1.50], [5.2, 1.00], [8.5, 0.50]],
        "twist": [[0.0, 2.0], [8.5, 0.0]],
        "aileron": (5.2, 8.0),
        "spoiler": (2.78, 4.13),
        "fin_y": -4.23, "fin_h": (0.02, 1.40), "fin_c": (1.17, 0.80), "fin_sweep": 0.30,
        "ht_y": -4.63, "ht_z": 1.40, "ht_half": 1.55, "ht_c": (0.72, 0.52),
        "bow_y": 0.65, "bow_dim": (0.37, 0.44, 0.18), "headrest_y": 0.58,
        "fuselage": [
            (2.82, 0.04, 0.04, 0.04, -0.08),
            (2.48, 0.24, 0.19, 0.22, -0.10),
            (1.85, 0.36, 0.26, 0.34, -0.11),
            (1.05, 0.39, 0.28, 0.36, -0.10),
            (0.15, 0.37, 0.30, 0.35, -0.06),
            (-0.75, 0.28, 0.26, 0.26, 0.00),
            (-1.85, 0.17, 0.18, 0.17, 0.05),
            (-3.20, 0.12, 0.14, 0.13, 0.07),
            (-4.45, 0.09, 0.13, 0.11, 0.08),
            (-4.95, 0.04, 0.08, 0.07, 0.08),
        ],
        "canopy": [
            (2.25, 0.22, 0.14, 0.06),
            (1.65, 0.35, 0.34, 0.10),
            (0.95, 0.38, 0.46, 0.14),
            (0.15, 0.36, 0.44, 0.15),
            (-0.55, 0.25, 0.24, 0.14),
        ],
        "wheels": [
            ("Nose_Wheel", 2.00, -0.44, 0.13, 0.09),
            ("Main_Wheel", -0.27, -0.47, 0.20, 0.13),
            ("Tail_Wheel", -4.85, -0.25, 0.09, 0.06),
        ],
    },
    {
        "id": "discus2",
        "accent": (0.10, 0.72, 0.36),  # Emerald green Standard Class tips
        "span": 15.0,
        "wing_x": 0.04, "wing_z": 0.06, "dihedral": 3.5,
        "chord": [[0.0, 0.88], [3.6, 0.74], [6.2, 0.52], [7.5, 0.28]],
        "twist": [[0.0, 1.5], [7.5, 0.0]],
        "aileron": (4.2, 7.35),
        "spoiler": (2.1, 3.45),
        "fin_y": -3.70, "fin_h": (0.02, 1.16), "fin_c": (0.92, 0.58), "fin_sweep": 0.26,
        "ht_y": -3.95, "ht_z": 1.16, "ht_half": 1.18, "ht_c": (0.50, 0.34),
        "bow_y": 0.35, "bow_dim": (0.30, 0.36, 0.14), "headrest_y": 0.24,
        "fuselage": [
            (2.02, 0.03, 0.03, 0.03, -0.06), (1.70, 0.19, 0.14, 0.17, -0.08),
            (1.15, 0.29, 0.21, 0.27, -0.09), (0.50, 0.31, 0.23, 0.29, -0.08),
            (-0.20, 0.28, 0.23, 0.26, -0.04), (-1.10, 0.18, 0.18, 0.18, 0.02),
            (-2.30, 0.12, 0.13, 0.12, 0.06), (-3.95, 0.04, 0.08, 0.07, 0.07),
        ],
        "canopy": [
            (1.55, 0.17, 0.12, 0.05), (1.05, 0.28, 0.29, 0.09),
            (0.45, 0.30, 0.38, 0.12), (-0.15, 0.26, 0.33, 0.13), (-0.70, 0.17, 0.16, 0.11),
        ],
        "wheels": [("Main_Wheel", -0.08, -0.44, 0.17, 0.11), ("Tail_Wheel", -4.05, -0.22, 0.08, 0.05)],
    },
    {
        "id": "ventus2",
        "accent": (0.09, 0.44, 0.86),  # Schempp-Hirth cobalt blue
        "span": 18.0,
        "wing_x": 0.05, "wing_z": 0.06, "dihedral": 3.4,
        "chord": [[0.0, 0.82], [4.8, 0.68], [7.4, 0.48], [9.0, 0.24]],
        "twist": [[0.0, 1.4], [9.0, -0.2]],
        "flap": (0.35, 5.35),
        "aileron": (5.4, 8.85),
        "spoiler": (2.35, 3.85),
        "fin_y": -3.88, "fin_h": (0.02, 1.22), "fin_c": (0.96, 0.62), "fin_sweep": 0.26,
        "ht_y": -4.15, "ht_z": 1.22, "ht_half": 1.26, "ht_c": (0.52, 0.34),
        "bow_y": 0.38, "bow_dim": (0.31, 0.38, 0.14), "headrest_y": 0.28,
        "fuselage": [
            (2.10, 0.03, 0.03, 0.03, -0.06), (1.75, 0.20, 0.15, 0.18, -0.08),
            (1.20, 0.30, 0.22, 0.28, -0.09), (0.55, 0.32, 0.24, 0.30, -0.08),
            (-0.15, 0.29, 0.24, 0.28, -0.04), (-1.10, 0.19, 0.19, 0.19, 0.02),
            (-2.45, 0.13, 0.14, 0.13, 0.06), (-4.18, 0.04, 0.08, 0.07, 0.08),
        ],
        "canopy": [
            (1.65, 0.18, 0.12, 0.05), (1.15, 0.29, 0.30, 0.09),
            (0.55, 0.31, 0.39, 0.12), (-0.08, 0.27, 0.34, 0.13), (-0.70, 0.18, 0.18, 0.11),
        ],
        "wheels": [("Main_Wheel", -0.08, -0.45, 0.18, 0.12), ("Tail_Wheel", -4.25, -0.22, 0.08, 0.05)],
    },
    {
        "id": "asg29",
        "accent": (0.94, 0.64, 0.08),  # Golden-amber Championship tips
        "span": 18.0,
        "wing_x": 0.04, "wing_z": 0.06, "dihedral": 3.2,
        "chord": [[0.0, 0.78], [4.9, 0.64], [7.6, 0.44], [9.0, 0.22]],
        "twist": [[0.0, 1.2], [9.0, -0.3]],
        "flap": (0.35, 5.45),
        "aileron": (5.5, 8.88),
        "spoiler": (2.4, 3.9),
        "fin_y": -3.90, "fin_h": (0.02, 1.24), "fin_c": (0.94, 0.60), "fin_sweep": 0.27,
        "ht_y": -4.18, "ht_z": 1.24, "ht_half": 1.24, "ht_c": (0.50, 0.32),
        "bow_y": 0.38, "bow_dim": (0.30, 0.37, 0.14), "headrest_y": 0.28,
        "fuselage": [
            (2.12, 0.03, 0.03, 0.03, -0.06), (1.76, 0.19, 0.14, 0.17, -0.08),
            (1.22, 0.29, 0.21, 0.27, -0.09), (0.56, 0.31, 0.23, 0.29, -0.08),
            (-0.15, 0.28, 0.23, 0.27, -0.04), (-1.12, 0.18, 0.18, 0.18, 0.02),
            (-2.50, 0.12, 0.13, 0.12, 0.06), (-4.20, 0.04, 0.08, 0.07, 0.08),
        ],
        "canopy": [
            (1.66, 0.17, 0.12, 0.05), (1.16, 0.28, 0.29, 0.09),
            (0.56, 0.30, 0.38, 0.12), (-0.08, 0.26, 0.33, 0.13), (-0.70, 0.17, 0.17, 0.11),
        ],
        "wheels": [("Main_Wheel", -0.08, -0.45, 0.18, 0.12), ("Tail_Wheel", -4.28, -0.22, 0.08, 0.05)],
    },
    {
        "id": "arcus",
        "accent": (0.56, 0.24, 0.86),  # Royal violet 20 m Open Two-Seater
        "span": 20.0,
        "wing_x": 0.06, "wing_z": 0.10, "dihedral": 3.5,
        "chord": [[0.0, 1.06], [5.4, 0.86], [8.4, 0.58], [10.0, 0.28]],
        "twist": [[0.0, 1.4], [10.0, -0.2]],
        "flap": (0.40, 6.15),
        "aileron": (6.2, 9.85),
        "spoiler": (2.8, 4.5),
        "fin_y": -4.35, "fin_h": (0.02, 1.42), "fin_c": (1.10, 0.72), "fin_sweep": 0.28,
        "ht_y": -4.70, "ht_z": 1.42, "ht_half": 1.48, "ht_c": (0.62, 0.40),
        "bow_y": 0.68, "bow_dim": (0.36, 0.43, 0.17), "headrest_y": 0.58,
        "fuselage": [
            (2.68, 0.04, 0.04, 0.04, -0.08), (2.30, 0.23, 0.18, 0.21, -0.10),
            (1.68, 0.35, 0.25, 0.33, -0.10), (0.92, 0.38, 0.27, 0.35, -0.09),
            (0.10, 0.36, 0.29, 0.34, -0.05), (-0.80, 0.26, 0.24, 0.24, 0.00),
            (-2.10, 0.16, 0.17, 0.16, 0.05), (-3.50, 0.11, 0.13, 0.12, 0.07),
            (-4.95, 0.04, 0.08, 0.07, 0.08),
        ],
        "canopy": [
            (2.15, 0.21, 0.14, 0.06), (1.58, 0.34, 0.33, 0.10),
            (0.90, 0.37, 0.44, 0.14), (0.12, 0.35, 0.42, 0.15), (-0.58, 0.24, 0.23, 0.14),
        ],
        "wheels": [
            ("Nose_Wheel", 2.05, -0.44, 0.12, 0.08),
            ("Main_Wheel", -0.20, -0.48, 0.20, 0.13),
            ("Tail_Wheel", -4.95, -0.24, 0.08, 0.05),
        ],
    },
    {
        "id": "js1",
        "accent": (0.04, 0.72, 0.80),  # Electric cyan 21 m Open Super-Ship
        "span": 21.0,
        "wing_x": 0.05, "wing_z": 0.06, "dihedral": 3.2,
        "chord": [[0.0, 0.80], [5.8, 0.65], [8.8, 0.45], [10.5, 0.21]],
        "twist": [[0.0, 1.1], [10.5, -0.3]],
        "flap": (0.35, 6.45),
        "aileron": (6.5, 10.35),
        "spoiler": (2.6, 4.3),
        "fin_y": -4.15, "fin_h": (0.02, 1.30), "fin_c": (0.98, 0.62), "fin_sweep": 0.27,
        "ht_y": -4.45, "ht_z": 1.30, "ht_half": 1.32, "ht_c": (0.52, 0.34),
        "bow_y": 0.40, "bow_dim": (0.30, 0.37, 0.14), "headrest_y": 0.30,
        "fuselage": [
            (2.20, 0.03, 0.03, 0.03, -0.06), (1.82, 0.19, 0.14, 0.17, -0.08),
            (1.26, 0.29, 0.21, 0.27, -0.09), (0.60, 0.31, 0.23, 0.29, -0.08),
            (-0.18, 0.28, 0.23, 0.27, -0.04), (-1.20, 0.18, 0.18, 0.18, 0.02),
            (-2.68, 0.12, 0.13, 0.12, 0.06), (-4.50, 0.04, 0.08, 0.07, 0.08),
        ],
        "canopy": [
            (1.74, 0.17, 0.12, 0.05), (1.22, 0.28, 0.29, 0.09),
            (0.60, 0.30, 0.38, 0.12), (-0.08, 0.26, 0.33, 0.13), (-0.75, 0.17, 0.17, 0.11),
        ],
        "wheels": [("Main_Wheel", -0.08, -0.45, 0.18, 0.12), ("Tail_Wheel", -4.55, -0.22, 0.08, 0.05)],
    },
    {
        "id": "fox",
        "accent": (0.98, 0.36, 0.06),  # High-vis aerobatic racing orange
        "span": 14.0,
        "wing_x": 0.04, "wing_z": 0.10, "dihedral": 2.0,
        "chord": [[0.0, 1.15], [4.2, 0.92], [7.0, 0.54]],
        "twist": [[0.0, 0.5], [7.0, 0.0]],
        "aileron": (3.1, 6.85),
        "spoiler": (1.9, 3.05),
        "fin_y": -3.65, "fin_h": (0.02, 1.22), "fin_c": (1.08, 0.72), "fin_sweep": 0.26,
        "ht_y": -3.95, "ht_z": 1.18, "ht_half": 1.40, "ht_c": (0.68, 0.48),
        "bow_y": 0.50, "bow_dim": (0.35, 0.41, 0.16), "headrest_y": 0.40,
        "fuselage": [
            (2.30, 0.04, 0.04, 0.04, -0.07), (1.98, 0.23, 0.18, 0.21, -0.09),
            (1.42, 0.34, 0.25, 0.32, -0.10), (0.72, 0.37, 0.27, 0.34, -0.09),
            (-0.02, 0.34, 0.28, 0.32, -0.05), (-0.85, 0.25, 0.23, 0.23, 0.00),
            (-2.05, 0.16, 0.17, 0.16, 0.05), (-3.95, 0.05, 0.09, 0.08, 0.07),
        ],
        "canopy": [
            (1.85, 0.21, 0.13, 0.06), (1.35, 0.33, 0.32, 0.10),
            (0.72, 0.36, 0.42, 0.14), (0.00, 0.33, 0.40, 0.14), (-0.65, 0.23, 0.22, 0.13),
        ],
        "wheels": [
            ("Nose_Wheel", 1.80, -0.44, 0.12, 0.08),
            ("Main_Wheel", -0.22, -0.47, 0.19, 0.12),
            ("Tail_Wheel", -4.25, -0.24, 0.08, 0.05),
        ],
    },
]

for spec in SPECS:
    build_sailplane(spec)


def build_dr400():
    """Generate a high-detail PBR Robin DR400-180 aerotow tug (assets/dr400.glb)."""
    clear_scene()
    root = bpy.data.objects.new("dr400_Root", None)
    bpy.context.collection.objects.link(root)

    white = make_mat("DR_White", (0.95, 0.96, 0.97), roughness=0.18, coat=0.75)
    red = make_mat("DR_Red", (0.82, 0.13, 0.10), roughness=0.22, coat=0.65)
    dark = make_mat("DR_Dark", (0.10, 0.11, 0.13), roughness=0.45, metallic=0.2)
    alloy = make_mat("DR_Alloy", (0.76, 0.78, 0.82), roughness=0.24, metallic=0.88)
    rubber = make_mat("DR_Rubber", (0.05, 0.05, 0.06), roughness=0.85)
    glass = make_mat("Canopy_Glass", (0.12, 0.22, 0.32), roughness=0.04, metallic=0.15, coat=1.0, alpha=0.42)

    # Fuselage (classic French wooden-box-with-rounded-cowling Robin DR400)
    stations = [
        (2.32, 0.14, 0.14, 0.14, 0.02),
        (2.10, 0.42, 0.30, 0.34, 0.00),
        (1.30, 0.56, 0.38, 0.42, -0.02),
        (0.45, 0.58, 0.40, 0.44, -0.02),
        (-0.55, 0.52, 0.38, 0.40, 0.00),
        (-1.85, 0.30, 0.28, 0.26, 0.06),
        (-3.35, 0.16, 0.20, 0.16, 0.12),
        (-4.55, 0.06, 0.14, 0.10, 0.16),
    ]
    n_seg = 24
    rings = []
    for y_pos, rx, rzt, rzb, zc in stations:
        rings.append([
            (rx * math.cos(2 * math.pi * i / n_seg), y_pos, zc + (rzt if math.sin(2 * math.pi * i / n_seg) >= 0 else rzb) * math.sin(2 * math.pi * i / n_seg))
            for i in range(n_seg)
        ])
    fuse = create_loft_mesh("Fuselage", rings, white, cap_ends=True, smooth=True)
    fuse.parent = root

    # Sliding panoramic DR400 canopy
    c_rings = []
    for k in range(13):
        t = k / 12.0
        y = 1.25 - 2.15 * t
        env = math.sin(math.pi * t) ** 0.65
        rx = max(0.02, 0.54 * env)
        rz = max(0.02, 0.48 * env)
        c_rings.append([(rx * math.cos(math.pi * i / 19.0), y, 0.26 + rz * math.sin(math.pi * i / 19.0)) for i in range(20)])
    can = create_loft_mesh("Canopy_Glass", c_rings, glass, cap_ends=False, smooth=True)
    can.parent = root

    # Iconic Robin DR400 cranked-dihedral Jodel wings (flat center section + 14 deg dihedral outer panels!)
    prof = naca_cambered(n=18, thickness=0.145, camber=0.022, cut=1.0)
    wing_xs = [-4.36, -3.4, -2.25, -0.5, 0.0, 0.5, 2.25, 3.4, 4.36]
    w_rings = []
    for x in wing_xs:
        ax = abs(x)
        c = 1.71 if ax <= 2.25 else 1.71 - (ax - 2.25) / (4.36 - 2.25) * 0.68
        wz = -0.30 if ax <= 2.25 else -0.30 + (ax - 2.25) * math.tan(math.radians(14.0))
        le = 0.58 - 0.15 * max(0.0, ax - 2.25)
        w_rings.append([(x, le - u * c, wz + v * c) for u, v in prof])
    wing = create_loft_mesh("Wing_Main", w_rings, white, cap_ends=True, smooth=True)
    wing.parent = root

    # Swept vertical fin & all-moving stabilator
    sym = naca_cambered(n=12, thickness=0.11, camber=0.0, cut=1.0)
    fin_rings = [
        [(v * 1.15, -3.55 - u * 1.15, 0.10) for u, v in sym],
        [(v * 0.72, -4.15 - u * 0.72, 1.48) for u, v in sym],
    ]
    fin = create_loft_mesh("Vertical_Fin", fin_rings, red, cap_ends=True, smooth=True)
    fin.parent = root

    ht_rings = [
        [(x, -4.05 - u * 0.78, 0.22 + v * 0.78) for u, v in sym]
        for x in (-1.60, 0.0, 1.60)
    ]
    ht = create_loft_mesh("H_Stabilizer", ht_rings, white, cap_ends=True, smooth=True)
    ht.parent = root

    # Tricycle landing gear with sleek aerodynamic wheel pants
    for name, wx, wy, wz in (("Nose", 0.0, 1.78, -0.96), ("MainL", -1.28, -0.10, -0.94), ("MainR", 1.28, -0.10, -0.94)):
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.032, depth=0.68, location=(wx, wy, wz + 0.34))
        st = bpy.context.active_object
        st.name = f"Strut_{name}"
        st.data.materials.append(alloy)
        st.parent = root

        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=0.16, location=(wx, wy - 0.04, wz + 0.04))
        pant = bpy.context.active_object
        pant.name = f"Pant_{name}"
        pant.scale = (0.58, 2.35, 0.92)
        pant.data.materials.append(red)
        pant.parent = root

        bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.16, depth=0.10, location=(wx, wy, wz), rotation=(0, math.pi / 2, 0))
        wh = bpy.context.active_object
        wh.name = f"Wheel_{name}"
        wh.data.materials.append(rubber)
        wh.parent = root

    # Spinning propeller assembly
    prop = bpy.data.objects.new("Prop_Group", None)
    prop.location = (0, 2.38, 0.02)
    bpy.context.collection.objects.link(prop)
    prop.parent = root

    bpy.ops.mesh.primitive_cone_add(vertices=18, radius1=0.14, radius2=0.01, depth=0.28, location=(0, 0.14, 0), rotation=(-math.pi / 2, 0, 0))
    sp = bpy.context.active_object
    sp.name = "Prop_Spinner"
    sp.data.materials.append(red)
    sp.parent = prop

    for sd in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sd * 0.48, 0.02, 0))
        bl = bpy.context.active_object
        bl.name = f"Prop_Blade_{'R' if sd > 0 else 'L'}"
        bl.scale = (0.90, 0.018, 0.11)
        bl.rotation_euler = (0.28 * sd, 0, 0)
        bl.data.materials.append(dark)
        bl.parent = prop

    out_path = os.path.join(OUT_DIR, "dr400.glb")
    bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", export_yup=True, export_materials="EXPORT")
    print(f"Exported {out_path} ({os.path.getsize(out_path) // 1024} KB)")


build_dr400()
