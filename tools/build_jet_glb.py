#!/usr/bin/env python3
"""Parametric headless-Blender generator for Supersonic Fighter Jets (.glb).

Generates articulated PBR 3D fighter jet models aligned to the millimeter with the
240 Hz flight dynamics, retractable landing gear, control surfaces & afterburner nozzles:
  - assets/f16.glb     (F-16C Fighting Falcon — chin intake, frameless gold bubble canopy, wingtip rails, single nozzle)
  - assets/fa18.glb    (F/A-18C Hornet — sweeping LEX, twin side intakes, 20-deg canted twin tails, twin nozzles)
  - assets/f15.glb     (F-15C Eagle — boxy variable-ramp side intakes, shoulder wing, upright twin tails, dorsal speedbrake)
  - assets/f22.glb     (F-22A Raptor — stealth chined fuselage, caret intakes, diamond wing, 28-deg twin tails, 2D TVC nozzles)
  - assets/rafale.glb  (Dassault Rafale C — refuel probe, active foreplane Canards, delta wing, single fin, twin nozzles)

Blender axes -> glTF (+Y up) axes:
  Blender +X -> glTF +X (Right wing = FDM +y)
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


def make_mat(name, base_color, roughness=0.30, metallic=0.10, coat=0.45, alpha=1.0, emission=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = 0.12
    if emission and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 1.6
    if alpha < 0.99:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(m, "blend_method"):
            m.blend_method = "BLEND"
    return m


def naca_sym(n=16, thickness=0.055, cut=1.0):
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
        top.append((t, yt))
        bot.append((t, -yt))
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


def chined_ring(y_pos, rx, rzt, rzb, zc, n_seg=28, power=2.2, chine=0.0):
    pts = []
    exp = 2.0 / max(1.1, power)
    for i in range(n_seg):
        ang = 2.0 * math.pi * i / n_seg
        ca, sa = math.cos(ang), math.sin(ang)
        sx = math.copysign(abs(ca) ** exp, ca)
        sz = math.copysign(abs(sa) ** exp, sa)
        rz = rzt if sa >= 0 else rzb
        # Stealth chine pinches vertical thickness near +/-rx
        if chine > 0.01:
            pinch = 1.0 - chine * (abs(ca) ** 3.0)
            sz *= pinch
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
        hh = 0.5 * thickness * c * 0.65
        ring = [
            (x - mx, hy - hinge_y, hz - hinge_z + hh),
            (x - mx, hy - hinge_y + 0.018, hz - hinge_z),
            (x - mx, hy - hinge_y, hz - hinge_z - hh),
            (x - mx, hy - hinge_y - cw, hz - hinge_z - 0.004),
            (x - mx, hy - hinge_y - cw, hz - hinge_z + 0.004),
        ]
        rings.append(ring)
    surf = create_loft_mesh(name + "_Mesh", rings, mat, cap_ends=True, smooth=True)
    surf.parent = piv
    return piv


def build_jet(spec):
    clear_scene()
    root = bpy.data.objects.new(spec["id"] + "_Root", None)
    bpy.context.collection.objects.link(root)

    stealth = spec.get("stealth", False)
    paint = make_mat(
        "Jet_Paint",
        spec["body_color"],
        roughness=0.28 if stealth else 0.34,
        metallic=0.38 if stealth else 0.14,
        coat=0.75 if stealth else 0.45,
    )
    radome_mat = make_mat("Jet_Radome", spec.get("radome_color", (0.18, 0.20, 0.23)), roughness=0.42, metallic=0.05)
    accent = make_mat("Jet_Accent", spec["accent"], roughness=0.30, metallic=0.16, coat=0.55)
    dark = make_mat("Jet_Dark", (0.07, 0.08, 0.09), roughness=0.52, metallic=0.25)
    titanium = make_mat("Jet_Nozzle", (0.20, 0.21, 0.24), roughness=0.28, metallic=0.88)
    burner_in = make_mat("Jet_BurnerCore", (0.95, 0.44, 0.08), roughness=0.4, metallic=0.1, emission=(0.95, 0.36, 0.06))
    interior = make_mat("Jet_Interior", (0.11, 0.12, 0.14), roughness=0.75)
    alloy = make_mat("Jet_Alloy", (0.82, 0.84, 0.87), roughness=0.22, metallic=0.85)
    rubber = make_mat("Jet_Rubber", (0.05, 0.05, 0.06), roughness=0.86)
    canopy_col = (0.26, 0.21, 0.08) if spec.get("gold_canopy") else (0.07, 0.14, 0.22)
    glass = make_mat("Canopy_Glass", canopy_col, roughness=0.03, metallic=0.24, coat=1.0, alpha=0.48)

    # 1. Lofted Fuselage (stepped down at cockpit sill so bubble canopy is genuinely open & transparent!)
    cab = spec["cabin"]
    chine_amt = spec.get("chine", 0.0)
    fuse_rings = []
    for (y, rx, rzt, rzb, zc, pw) in spec["fuselage"]:
        if cab["y_aft"] + 0.18 < y < cab["y_fwd"] - 0.12:
            sill_rzt = max(0.06, cab["z_sill"] - zc + 0.02)
            rzt = min(rzt, sill_rzt)
        fuse_rings.append(chined_ring(y, rx, rzt, rzb, zc, n_seg=30, power=pw, chine=chine_amt))
    fuse = create_loft_mesh("Fuselage", fuse_rings, paint, cap_ends=True, smooth=True)
    fuse.parent = root

    # Pointed Radome Nose Cone + Supersonic Pitot Probe
    ny0 = spec["fuselage"][0][0]
    ny1 = spec["fuselage"][1][0]
    rad_rings = [
        chined_ring(ny0 + 0.45, 0.015, 0.015, 0.015, spec["fuselage"][0][4], n_seg=20, power=2.0),
        chined_ring(ny0, spec["fuselage"][0][1] * 1.01, spec["fuselage"][0][2] * 1.01, spec["fuselage"][0][3] * 1.01, spec["fuselage"][0][4], n_seg=20, power=2.0),
        chined_ring(0.5 * (ny0 + ny1), 0.55 * (spec["fuselage"][0][1] + spec["fuselage"][1][1]), 0.55 * (spec["fuselage"][0][2] + spec["fuselage"][1][2]), 0.55 * (spec["fuselage"][0][3] + spec["fuselage"][1][3]), spec["fuselage"][0][4], n_seg=20, power=2.0),
    ]
    radome = create_loft_mesh("Nose_Accent", rad_rings, radome_mat, cap_ends=True, smooth=True)
    radome.parent = root

    if not stealth:
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=10, radius=0.012, depth=0.62,
            location=(0, ny0 + 0.72, spec["fuselage"][0][4]),
            rotation=(math.pi / 2, 0, 0),
        )
        pitot = bpy.context.active_object
        pitot.name = "Nose_Accent_Pitot"
        pitot.data.materials.append(alloy)
        pitot.parent = root

    # Optional Rafale fixed starboard air-to-air refueling probe
    if spec.get("refuel_probe"):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=10, radius=0.032, depth=1.15,
            location=(0.44, cab["y_fwd"] - 0.15, cab["z_sill"] - 0.08),
            rotation=(math.pi / 2 - 0.06, 0, -0.05),
        )
        prb = bpy.context.active_object
        prb.name = "Cowl_Inlet_Probe"
        prb.data.materials.append(paint)
        prb.parent = root

    # 2. Jet Air Intakes (Chin intake for F-16, Box/Caret/Kidney twin side intakes for twin-jets)
    intake_kind = spec.get("intake", "side")
    if intake_kind == "chin":
        # Sculpted F-16 ventral chin intake duct + dark compressor mouth
        iy_fwd, iy_aft = 3.25, -1.20
        in_rings = [
            chined_ring(iy_fwd, 0.46, 0.18, 0.24, -0.58, n_seg=22, power=2.6),
            chined_ring(1.60, 0.52, 0.24, 0.30, -0.56, n_seg=22, power=2.4),
            chined_ring(iy_aft, 0.48, 0.22, 0.26, -0.44, n_seg=22, power=2.2),
        ]
        chin = create_loft_mesh("Cowl_Inlet_Chin", in_rings, paint, cap_ends=True, smooth=True)
        chin.parent = root
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=18, radius=0.38, depth=0.14,
            location=(0, iy_fwd - 0.04, -0.60),
            rotation=(math.pi / 2, 0, 0),
        )
        mouth = bpy.context.active_object
        mouth.name = "Cowl_Inlet_Mouth"
        mouth.scale = (1.12, 0.62, 1.0)
        mouth.data.materials.append(dark)
        mouth.parent = root
    else:
        # Twin side intakes (boxy variable-ramp for F-15, caret stealth for F-22, D/kidney for F/A-18 & Rafale)
        ix, iy0, iy1, iz, irx, irz = spec["side_intake"]
        cant_in = 0.22 if intake_kind == "caret" else (0.04 if intake_kind == "box" else 0.12)
        pw_in = 3.6 if intake_kind in ("box", "caret") else 2.3
        for sd, sfx in ((-1, "L"), (1, "R")):
            nac_rings = [
                chined_ring(iy0, irx, irz, irz, iz, n_seg=20, power=pw_in),
                chined_ring(0.5 * (iy0 + iy1), irx * 1.06, irz * 1.05, irz * 1.05, iz, n_seg=20, power=pw_in),
                chined_ring(iy1, irx * 0.90, irz * 0.90, irz * 0.90, iz + 0.04, n_seg=20, power=2.2),
            ]
            shifted = [[(p[0] + sd * ix, p[1], p[2]) for p in r] for r in nac_rings]
            nac = create_loft_mesh(f"Cowl_Inlet_{sfx}", shifted, paint, cap_ends=True, smooth=True)
            nac.rotation_euler = (0, sd * cant_in, 0)
            nac.parent = root

            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sd * ix, iy0 - 0.03, iz))
            mouth = bpy.context.active_object
            mouth.name = f"Cowl_Inlet_Face_{sfx}"
            mouth.scale = (irx * 1.65, 0.10, irz * 1.65)
            mouth.rotation_euler = (0, sd * cant_in, 0)
            mouth.data.materials.append(dark)
            mouth.parent = root

    # 3. Forebody Leading-Edge Extensions (LEX Strakes for F-16 & F/A-18)
    if "lex" in spec:
        lx_in, lx_out, ly_fwd, ly_aft, lz = spec["lex"]
        sym_lex = naca_sym(n=10, thickness=0.04, cut=1.0)
        for sd, nm in ((-1, "LEX_L"), (1, "LEX_R")):
            c_in = ly_fwd - ly_aft
            c_out = c_in * 0.48
            lex_rings = [
                [(sd * lx_in, ly_fwd - u * c_in, lz + v * 0.6) for u, v in sym_lex],
                [(sd * lx_out, ly_aft + c_out - u * c_out, lz - 0.04 + v * 0.4) for u, v in sym_lex],
            ]
            lx_obj = create_loft_mesh(nm, lex_rings, paint, cap_ends=True, smooth=True)
            lx_obj.parent = root

    # 4. Seamless Fighter Bubble Canopy + Glare-Shield HUD Coaming + Ejection Seat Pilot
    c_rings = []
    for k in range(17):
        t = k / 16.0
        y = cab["y_fwd"] + (cab["y_aft"] - cab["y_fwd"]) * t
        env = math.sin(math.pi * t) ** cab.get("bulge", 0.56)
        rx = max(0.03, cab["rx"] * (0.28 + 0.72 * env))
        rz = max(0.03, cab["rz"] * env)
        ring = []
        for i in range(22):
            ang = math.pi * i / 21.0
            ring.append((rx * math.cos(ang), y, cab["z_sill"] + rz * math.sin(ang)))
        c_rings.append(ring)
    canopy = create_loft_mesh("Canopy_Glass", c_rings, glass, cap_ends=False, smooth=True)
    canopy.parent = root

    # Cockpit HUD glare-shield & helmeted fighter pilot (auto-hidden inside cockpit view)
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=18, radius=cab["rx"] * 0.70, depth=0.55,
        location=(0, cab["y_fwd"] - 0.55, cab["z_sill"] + 0.05),
        rotation=(math.pi / 2, 0, 0),
    )
    coam = bpy.context.active_object
    coam.name = "Cockpit_Coaming"
    coam.scale = (0.95, 0.45, 1.0)
    coam.data.materials.append(interior)
    coam.parent = root

    pilot = bpy.data.objects.new("Pilot_Figure", None)
    pilot.location = (0.0, cab["y_fwd"] - 1.35, cab["z_sill"] + 0.10)
    bpy.context.collection.objects.link(pilot)
    pilot.parent = root
    # Ejection seat headrest + HGU-55 helmet + dark visor
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.18, 0.14))
    headbox = bpy.context.active_object
    headbox.scale = (0.24, 0.12, 0.48)
    headbox.rotation_euler = (-0.28, 0, 0)
    headbox.data.materials.append(dark)
    headbox.parent = pilot
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.125, location=(0, 0.02, 0.25))
    hd = bpy.context.active_object
    hd.data.materials.append(alloy)
    hd.parent = pilot
    bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.18, depth=0.38, location=(0, -0.02, -0.02))
    torso = bpy.context.active_object
    torso.scale = (1.1, 0.78, 1.0)
    torso.data.materials.append(interior)
    torso.parent = pilot

    # 5. Swept / Cropped-Delta / Diamond Main Wing + Flaps & Ailerons + Wingtip Missile Rails
    w = spec["wing"]
    half = w["span"] * 0.5
    prof = naca_sym(n=18, thickness=w.get("thick", 0.052), cut=0.78)

    def chord_fn(ax):
        return lerp_tab(w["chord"], ax)

    def wz_fn(ax):
        return w["z_root"] + ax * math.tan(math.radians(w.get("dihedral", -1.5)))

    def le_fn(ax):
        return w["le_root"] - ax * math.tan(math.radians(w["le_sweep"]))

    xs = sorted(set([-half, -half * 0.78, -half * 0.45, -w["fus_x"], w["fus_x"], half * 0.45, half * 0.78, half]))
    w_rings = []
    for x in xs:
        ax = abs(x)
        c = chord_fn(ax)
        wz = wz_fn(ax)
        le = le_fn(ax)
        w_rings.append([(x, le - u * c, wz + v * c) for u, v in prof])
    wing_mesh = create_loft_mesh("Wing_Main", w_rings, paint, cap_ends=True, smooth=True)
    wing_mesh.parent = root

    # Wingtip launcher rails (F-16, F/A-18, Rafale) or clean stealth/raked tips (F-15, F-22)
    if w.get("tip_rails"):
        for sd in (-1, 1):
            ct = chord_fn(half)
            let = le_fn(half)
            wzt = wz_fn(half)
            bpy.ops.mesh.primitive_cube_add(
                size=1.0,
                location=(sd * (half + 0.045), let - 0.45 * ct, wzt),
            )
            rail = bpy.context.active_object
            rail.name = f"TipRail_{'R' if sd > 0 else 'L'}"
            rail.scale = (0.065, ct * 1.55, 0.11)
            rail.data.materials.append(accent)
            rail.parent = root

    if "flap" in w:
        fy0, fy1 = w["flap"]
        build_control_wedge("Flap_L", -fy1, -fy0, chord_fn, le_fn, wz_fn, 0.77, w.get("thick", 0.052), paint, root)
        build_control_wedge("Flap_R", fy0, fy1, chord_fn, le_fn, wz_fn, 0.77, w.get("thick", 0.052), paint, root)
    ay0, ay1 = w["aileron"]
    build_control_wedge("Aileron_L", -ay1, -ay0, chord_fn, le_fn, wz_fn, 0.77, w.get("thick", 0.052), paint, root)
    build_control_wedge("Aileron_R", ay0, ay1, chord_fn, le_fn, wz_fn, 0.77, w.get("thick", 0.052), paint, root)

    # 6. Optional Close-Coupled Foreplane Canards (Dassault Rafale C)
    if "canard" in spec:
        cn = spec["canard"]
        sym_c = naca_sym(n=14, thickness=0.048, cut=1.0)
        for sd, nm in ((-1, "Canard_L"), (1, "Canard_R")):
            piv = bpy.data.objects.new(nm, None)
            piv.location = (sd * cn["x_in"], cn["y_le"] - 0.35 * cn["c_root"], cn["z"])
            bpy.context.collection.objects.link(piv)
            piv.parent = root
            c_rings_m = [
                [(0.0, 0.35 * cn["c_root"] - u * cn["c_root"], v * cn["c_root"]) for u, v in sym_c],
                [(sd * (cn["x_out"] - cn["x_in"]), 0.35 * cn["c_root"] - cn["sweep"] - u * cn["c_tip"], 0.08 + v * cn["c_tip"]) for u, v in sym_c],
            ]
            cm = create_loft_mesh(nm + "_Mesh", c_rings_m, paint, cap_ends=True, smooth=True)
            cm.parent = piv

    # 7. Articulated Dorsal Speedbrake
    sb = spec.get("speedbrake", (0.0, -1.65, 0.56, 0.65, 1.35))
    sb_piv = bpy.data.objects.new("Speedbrake", None)
    sb_piv.location = (sb[0], sb[1], sb[2])
    bpy.context.collection.objects.link(sb_piv)
    sb_piv.parent = root
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.5 * sb[4], 0.015))
    sb_mesh = bpy.context.active_object
    sb_mesh.name = "Speedbrake_Mesh"
    sb_mesh.scale = (sb[3], sb[4], 0.032)
    sb_mesh.data.materials.append(accent)
    sb_mesh.parent = sb_piv

    # 8. Vertical Tail(s) (Single Swept Fin or Canted/Upright Twin Tails) + Articulated Rudder(s)
    fin = spec["fin"]
    sym_f = naca_sym(n=14, thickness=0.052, cut=0.72)
    cant_rad = math.radians(fin.get("cant", 0.0))
    sides = (-1, 1) if fin.get("twin") else (0,)
    for sd in sides:
        bx = sd * fin.get("twin", 0.0)
        span_h = fin["z1"] - fin["z0"]
        tx = bx + sd * span_h * math.sin(cant_rad)
        tz = fin["z0"] + span_h * math.cos(cant_rad)
        nx, nz = math.cos(cant_rad), -sd * math.sin(cant_rad)
        fin_rings = [
            [(bx + v * fin["c_root"] * nx, fin["y_le"] - u * fin["c_root"], fin["z0"] + v * fin["c_root"] * nz) for u, v in sym_f],
            [(tx + v * fin["c_tip"] * nx, fin["y_le"] - fin["sweep"] - u * fin["c_tip"], tz + v * fin["c_tip"] * nz) for u, v in sym_f],
        ]
        sfx = "" if sd == 0 else ("_R" if sd > 0 else "_L")
        f_obj = create_loft_mesh("Vertical_Fin" + sfx, fin_rings, paint, cap_ends=True, smooth=True)
        f_obj.parent = root

        # Accent tail-top flash stripe
        flash_rings = [
            [(bx + 0.85 * (tx - bx) + v * fin["c_tip"] * 1.15 * nx, fin["y_le"] - 0.85 * fin["sweep"] - u * fin["c_tip"] * 1.15, fin["z0"] + 0.85 * (tz - fin["z0"]) + v * fin["c_tip"] * 1.15 * nz) for u, v in sym_f],
            [(tx + v * fin["c_tip"] * 1.02 * nx, fin["y_le"] - fin["sweep"] - u * fin["c_tip"] * 1.02, tz + v * fin["c_tip"] * 1.02 * nz) for u, v in sym_f],
        ]
        fl_obj = create_loft_mesh("Tail_Flash" + sfx, flash_rings, accent, cap_ends=True, smooth=True)
        fl_obj.parent = root

        # Articulated Rudder
        mx = 0.5 * (bx + tx)
        mz = 0.5 * (fin["z0"] + tz)
        rud_y = fin["y_le"] - 0.5 * fin["sweep"] - 0.72 * 0.5 * (fin["c_root"] + fin["c_tip"])
        rud_name = "Rudder" if sd == 0 else ("Rudder_R" if sd > 0 else "Rudder_L")
        rud_piv = bpy.data.objects.new(rud_name, None)
        rud_piv.location = (mx, rud_y, mz)
        rud_piv.rotation_euler = (0, -sd * cant_rad, 0)
        bpy.context.collection.objects.link(rud_piv)
        rud_piv.parent = root

        r_rings = []
        for s_frac, c_val, y_le_val in ((0.06, fin["c_root"], fin["y_le"]), (0.95, fin["c_tip"], fin["y_le"] - fin["sweep"])):
            hy = y_le_val - 0.72 * c_val
            cw = 0.28 * c_val
            hw = 0.026 * c_val
            zl = (s_frac - 0.5) * span_h
            r_rings.append([
                (-hw, hy - rud_y, zl),
                (0.0, hy - rud_y + 0.015, zl),
                (hw, hy - rud_y, zl),
                (0.004, hy - rud_y - cw, zl),
                (-0.004, hy - rud_y - cw, zl),
            ])
        rud_mesh = create_loft_mesh(rud_name + "_Mesh", r_rings, accent, cap_ends=True, smooth=True)
        rud_mesh.parent = rud_piv

    # 9. All-Moving Horizontal Stabilators (F-16, F/A-18, F-15, F-22; omitted on pure delta Rafale)
    if "htail" in spec:
        ht = spec["htail"]
        sym_h = naca_sym(n=14, thickness=0.046, cut=1.0)
        elev_piv = bpy.data.objects.new("Elevator", None)
        elev_piv.location = (0, ht["y_le"] - 0.35 * ht["c_root"], ht["z"])
        bpy.context.collection.objects.link(elev_piv)
        elev_piv.parent = root
        for sd, nm in ((-1, "Stab_L"), (1, "Stab_R")):
            h_rings = [
                [(sd * ht["x_in"], 0.35 * ht["c_root"] - u * ht["c_root"], v * ht["c_root"]) for u, v in sym_h],
                [(sd * ht["x_out"], 0.35 * ht["c_root"] - ht["sweep"] - u * ht["c_tip"], ht.get("anhedral", 0.0) + v * ht["c_tip"]) for u, v in sym_h],
            ]
            st_m = create_loft_mesh(nm, h_rings, paint, cap_ends=True, smooth=True)
            st_m.parent = elev_piv

    # 10. Jet Exhaust Nozzle(s) (Circular Variable-Iris Turkey Feathers or 2D Stealth Rectangular TVC)
    for idx, (ny, nx, nz, nr) in enumerate(spec["nozzles"]):
        if spec.get("rect_nozzle"):
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(nx, ny - 0.18, nz))
            noz = bpy.context.active_object
            noz.name = f"Jet_Nozzle_{idx}"
            noz.scale = (nr * 2.05, 0.62, nr * 1.32)
            noz.data.materials.append(titanium)
            noz.parent = root

            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(nx, ny - 0.34, nz))
            core = bpy.context.active_object
            core.name = f"Jet_Turbine_{idx}"
            core.scale = (nr * 1.65, 0.34, nr * 0.96)
            core.data.materials.append(burner_in)
            core.parent = root
        else:
            noz_rings = [
                chined_ring(ny + 0.36, nr * 1.12, nr * 1.12, nr * 1.12, nz, n_seg=22, power=2.0),
                chined_ring(ny - 0.38, nr * 0.88, nr * 0.88, nr * 0.88, nz, n_seg=22, power=2.0),
            ]
            shifted_n = [[(p[0] + nx, p[1], p[2]) for p in r] for r in noz_rings]
            noz = create_loft_mesh(f"Jet_Nozzle_{idx}", shifted_n, titanium, cap_ends=False, smooth=True)
            noz.parent = root

            bpy.ops.mesh.primitive_cylinder_add(
                vertices=20, radius=nr * 0.78, depth=0.12,
                location=(nx, ny + 0.05, nz),
                rotation=(math.pi / 2, 0, 0),
            )
            core = bpy.context.active_object
            core.name = f"Jet_Turbine_{idx}"
            core.data.materials.append(burner_in)
            core.parent = root

    # 11. Retractable Tricycle Landing Gear Assembly (parented under Gear_Group for smooth retraction!)
    gear_grp = bpy.data.objects.new("Gear_Group", None)
    gear_grp.location = (0, 0, -0.35)
    bpy.context.collection.objects.link(gear_grp)
    gear_grp.parent = root

    for w_name, wx, wy, wz, wr, ww in spec["wheels"]:
        top_x = wx * 0.45 if abs(wx) > 0.2 else 0.0
        p0 = Vector((top_x, wy + (0.12 if w_name == "Nose_Wheel" else 0.0), -0.32 - gear_grp.location.z))
        p1 = Vector((wx, wy, wz + wr * 0.20 - gear_grp.location.z))
        mid = 0.5 * (p0 + p1)
        vec = p1 - p0
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.042, depth=vec.length, location=mid)
        leg = bpy.context.active_object
        leg.name = f"Leg_{w_name}_{'R' if wx > 0 else 'L' if wx < 0 else 'C'}"
        leg.rotation_mode = "QUATERNION"
        leg.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(vec.normalized())
        leg.data.materials.append(alloy)
        leg.parent = gear_grp

        # Gear bay door panel
        door_x = wx + (0.16 if wx >= 0 else -0.16)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(door_x, wy, p0.z - 0.28))
        door = bpy.context.active_object
        door.scale = (0.025, 0.72, 0.42)
        door.data.materials.append(paint)
        door.parent = gear_grp

        bpy.ops.mesh.primitive_cylinder_add(
            vertices=20, radius=wr, depth=ww,
            location=(wx, wy, wz - gear_grp.location.z),
            rotation=(0, math.pi / 2, 0),
        )
        wh = bpy.context.active_object
        wh.name = w_name
        wh.data.materials.append(rubber)
        wh.parent = gear_grp

        bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=wr * 0.52, depth=ww * 1.06, location=(0, 0, 0))
        hub = bpy.context.active_object
        hub.data.materials.append(alloy)
        hub.parent = wh

    out_path = os.path.join(OUT_DIR, f"{spec['id']}.glb")
    bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", export_yup=True, export_materials="EXPORT")
    print(f"Exported {out_path} ({os.path.getsize(out_path) // 1024} KB)")


JET_SPECS = [
    # 1. General Dynamics F-16C Fighting Falcon
    {
        "id": "f16",
        "body_color": (0.52, 0.56, 0.61),
        "radome_color": (0.24, 0.26, 0.29),
        "accent": (0.17, 0.22, 0.30),
        "gold_canopy": True,
        "intake": "chin",
        "fuselage": [
            (6.50, 0.24, 0.22, 0.22, -0.06, 2.0),
            (4.60, 0.48, 0.44, 0.42, -0.02, 2.1),
            (2.40, 0.64, 0.58, 0.52, 0.02, 2.2),
            (0.00, 0.72, 0.62, 0.56, 0.02, 2.3),
            (-2.40, 0.70, 0.58, 0.54, 0.02, 2.3),
            (-4.60, 0.62, 0.54, 0.50, 0.00, 2.2),
            (-6.55, 0.50, 0.48, 0.48, -0.02, 2.0),
        ],
        "lex": (0.58, 1.38, 3.65, 0.85, 0.02),
        "cabin": {"y_fwd": 4.55, "y_aft": 1.35, "rx": 0.46, "rz": 0.58, "z_sill": 0.32, "bulge": 0.58},
        "wing": {
            "span": 9.96, "fus_x": 0.68, "z_root": -0.02, "le_root": 1.75, "le_sweep": 40.0, "dihedral": 0.0, "thick": 0.048,
            "chord": [(0.0, 4.92), (1.35, 4.15), (4.98, 1.08)],
            "flap": (0.92, 2.85), "aileron": (2.88, 4.58),
            "tip_rails": True,
        },
        "speedbrake": (0.0, -5.20, 0.46, 0.52, 0.95),
        "fin": {"y_le": -3.85, "sweep": 1.55, "z0": 0.38, "z1": 3.12, "c_root": 2.85, "c_tip": 0.92},
        "htail": {"x_in": 0.52, "x_out": 2.79, "y_le": -4.65, "sweep": 1.15, "z": -0.08, "c_root": 2.15, "c_tip": 0.58, "anhedral": -0.14},
        "nozzles": [(-6.60, 0.0, -0.02, 0.46)],
        "wheels": [
            ("Nose_Wheel", 0.0, 2.45, -1.36, 0.24, 0.14),
            ("Main_Wheel", -1.18, -0.88, -1.26, 0.30, 0.18),
            ("Main_Wheel", 1.18, -0.88, -1.26, 0.30, 0.18),
        ],
    },
    # 2. Boeing F/A-18C Hornet
    {
        "id": "fa18",
        "body_color": (0.62, 0.65, 0.69),
        "radome_color": (0.52, 0.55, 0.58),
        "accent": (0.12, 0.28, 0.58),
        "intake": "side",
        "side_intake": (0.78, 1.95, -4.50, -0.24, 0.34, 0.38),
        "fuselage": [
            (7.30, 0.26, 0.24, 0.24, -0.06, 2.0),
            (5.10, 0.52, 0.48, 0.44, -0.02, 2.1),
            (2.60, 0.68, 0.60, 0.54, 0.02, 2.3),
            (0.00, 0.92, 0.58, 0.54, 0.02, 2.5),
            (-2.80, 0.94, 0.56, 0.52, 0.02, 2.6),
            (-5.40, 0.88, 0.52, 0.48, 0.00, 2.5),
            (-7.35, 0.80, 0.44, 0.44, -0.02, 2.4),
        ],
        "lex": (0.62, 1.52, 4.65, 0.95, 0.08),
        "cabin": {"y_fwd": 5.15, "y_aft": 1.65, "rx": 0.48, "rz": 0.56, "z_sill": 0.34, "bulge": 0.56},
        "wing": {
            "span": 12.31, "fus_x": 0.92, "z_root": 0.08, "le_root": 1.45, "le_sweep": 26.0, "dihedral": -3.0, "thick": 0.050,
            "chord": [(0.0, 4.45), (1.65, 3.85), (6.155, 1.68)],
            "flap": (1.05, 4.10), "aileron": (4.14, 5.82),
            "tip_rails": True,
        },
        "speedbrake": (0.0, -4.60, 0.52, 0.62, 1.45),
        "fin": {"y_le": -3.85, "sweep": 0.95, "z0": 0.35, "z1": 2.65, "c_root": 2.40, "c_tip": 1.05, "twin": 1.05, "cant": 20.0},
        "htail": {"x_in": 0.86, "x_out": 3.29, "y_le": -5.55, "sweep": 1.05, "z": -0.10, "c_root": 2.25, "c_tip": 0.72, "anhedral": -0.06},
        "nozzles": [(-7.38, -0.56, -0.04, 0.40), (-7.38, 0.56, -0.04, 0.40)],
        "wheels": [
            ("Nose_Wheel", 0.0, 3.35, -1.46, 0.25, 0.16),
            ("Main_Wheel", -1.55, -0.95, -1.34, 0.32, 0.20),
            ("Main_Wheel", 1.55, -0.95, -1.34, 0.32, 0.20),
        ],
    },
    # 3. McDonnell Douglas F-15C Eagle
    {
        "id": "f15",
        "body_color": (0.58, 0.63, 0.69),
        "radome_color": (0.44, 0.48, 0.53),
        "accent": (0.14, 0.34, 0.66),
        "intake": "box",
        "side_intake": (1.06, 3.15, -5.20, 0.02, 0.44, 0.56),
        "fuselage": [
            (8.60, 0.28, 0.26, 0.26, -0.04, 2.0),
            (6.20, 0.58, 0.54, 0.48, 0.02, 2.2),
            (3.40, 0.78, 0.68, 0.58, 0.06, 2.4),
            (0.20, 1.15, 0.68, 0.62, 0.06, 2.8),
            (-3.20, 1.12, 0.64, 0.58, 0.04, 2.8),
            (-6.20, 1.02, 0.56, 0.52, 0.02, 2.6),
            (-8.35, 0.92, 0.48, 0.48, -0.02, 2.5),
        ],
        "cabin": {"y_fwd": 6.10, "y_aft": 2.30, "rx": 0.52, "rz": 0.62, "z_sill": 0.42, "bulge": 0.56},
        "wing": {
            "span": 13.05, "fus_x": 1.15, "z_root": 0.36, "le_root": 2.45, "le_sweep": 45.0, "dihedral": -1.0, "thick": 0.052,
            "chord": [(0.0, 6.75), (2.20, 5.20), (6.525, 1.48)],
            "flap": (1.40, 3.95), "aileron": (3.98, 6.15),
        },
        "speedbrake": (0.0, 1.25, 0.68, 0.88, 2.15),
        "fin": {"y_le": -5.15, "sweep": 1.15, "z0": 0.42, "z1": 3.55, "c_root": 2.75, "c_tip": 0.95, "twin": 1.55, "cant": 2.0},
        "htail": {"x_in": 1.05, "x_out": 4.31, "y_le": -6.35, "sweep": 1.35, "z": 0.05, "c_root": 2.55, "c_tip": 0.68},
        "nozzles": [(-8.38, -0.68, -0.02, 0.48), (-8.38, 0.68, -0.02, 0.48)],
        "wheels": [
            ("Nose_Wheel", 0.0, 3.95, -1.56, 0.26, 0.16),
            ("Main_Wheel", -1.42, -1.12, -1.46, 0.34, 0.20),
            ("Main_Wheel", 1.42, -1.12, -1.46, 0.34, 0.20),
        ],
    },
    # 4. Lockheed Martin F-22A Raptor
    {
        "id": "f22",
        "body_color": (0.40, 0.44, 0.49),
        "radome_color": (0.34, 0.38, 0.43),
        "accent": (0.58, 0.62, 0.67),
        "stealth": True,
        "gold_canopy": True,
        "rect_nozzle": True,
        "chine": 0.46,
        "intake": "caret",
        "side_intake": (1.12, 3.10, -4.80, -0.02, 0.46, 0.48),
        "fuselage": [
            (8.20, 0.36, 0.20, 0.18, -0.02, 2.0),
            (5.60, 0.88, 0.48, 0.42, 0.02, 2.2),
            (2.80, 1.24, 0.62, 0.52, 0.04, 2.4),
            (0.00, 1.34, 0.60, 0.50, 0.04, 2.5),
            (-3.20, 1.28, 0.56, 0.48, 0.02, 2.5),
            (-5.80, 1.14, 0.48, 0.42, 0.00, 2.4),
            (-7.85, 1.02, 0.40, 0.38, 0.00, 2.4),
        ],
        "cabin": {"y_fwd": 5.85, "y_aft": 1.85, "rx": 0.54, "rz": 0.58, "z_sill": 0.38, "bulge": 0.58},
        "wing": {
            "span": 13.56, "fus_x": 1.25, "z_root": 0.22, "le_root": 3.15, "le_sweep": 42.0, "dihedral": -3.2, "thick": 0.046,
            "chord": [(0.0, 8.40), (2.40, 6.60), (6.78, 1.28)],
            "flap": (1.45, 4.25), "aileron": (4.28, 6.45),
        },
        "speedbrake": (0.0, -3.80, 0.54, 0.72, 1.30),
        "fin": {"y_le": -4.65, "sweep": 1.35, "z0": 0.32, "z1": 3.05, "c_root": 3.35, "c_tip": 0.95, "twin": 1.48, "cant": 28.0},
        "htail": {"x_in": 1.12, "x_out": 4.42, "y_le": -5.95, "sweep": 1.55, "z": 0.08, "c_root": 3.10, "c_tip": 0.65},
        "nozzles": [(-7.82, -0.70, 0.0, 0.46), (-7.82, 0.70, 0.0, 0.46)],
        "wheels": [
            ("Nose_Wheel", 0.0, 3.85, -1.52, 0.26, 0.16),
            ("Main_Wheel", -1.64, -1.15, -1.41, 0.34, 0.22),
            ("Main_Wheel", 1.64, -1.15, -1.41, 0.34, 0.22),
        ],
    },
    # 5. Dassault Rafale C
    {
        "id": "rafale",
        "body_color": (0.46, 0.49, 0.54),
        "radome_color": (0.28, 0.30, 0.34),
        "accent": (0.15, 0.20, 0.28),
        "gold_canopy": True,
        "refuel_probe": True,
        "intake": "side",
        "side_intake": (0.68, 2.10, -4.10, -0.26, 0.34, 0.36),
        "fuselage": [
            (6.50, 0.24, 0.22, 0.22, -0.06, 2.0),
            (4.50, 0.48, 0.46, 0.42, -0.02, 2.1),
            (2.20, 0.72, 0.58, 0.52, 0.02, 2.3),
            (0.00, 0.86, 0.58, 0.52, 0.02, 2.4),
            (-2.40, 0.84, 0.54, 0.50, 0.02, 2.4),
            (-4.60, 0.76, 0.50, 0.46, 0.00, 2.3),
            (-6.30, 0.66, 0.44, 0.44, -0.02, 2.2),
        ],
        "cabin": {"y_fwd": 4.65, "y_aft": 1.45, "rx": 0.46, "rz": 0.56, "z_sill": 0.32, "bulge": 0.56},
        "canard": {"x_in": 0.62, "x_out": 2.15, "y_le": 2.45, "sweep": 0.85, "z": 0.28, "c_root": 1.55, "c_tip": 0.42},
        "wing": {
            "span": 10.90, "fus_x": 0.80, "z_root": -0.04, "le_root": 1.85, "le_sweep": 48.0, "dihedral": -2.0, "thick": 0.046,
            "chord": [(0.0, 7.10), (1.40, 5.85), (5.45, 1.32)],
            "flap": (0.95, 2.85), "aileron": (2.88, 5.10),
            "tip_rails": True,
        },
        "speedbrake": (0.0, -3.50, 0.50, 0.55, 1.15),
        "fin": {"y_le": -3.75, "sweep": 1.65, "z0": 0.36, "z1": 3.35, "c_root": 2.95, "c_tip": 0.85},
        "nozzles": [(-6.32, -0.46, -0.04, 0.39), (-6.32, 0.46, -0.04, 0.39)],
        "wheels": [
            ("Nose_Wheel", 0.0, 2.95, -1.40, 0.23, 0.14),
            ("Main_Wheel", -1.38, -1.05, -1.28, 0.30, 0.18),
            ("Main_Wheel", 1.38, -1.05, -1.28, 0.30, 0.18),
        ],
    },
]


if __name__ == "__main__":
    for s in JET_SPECS:
        build_jet(s)
