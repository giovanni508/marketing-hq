"""Ricostruisce tutto:  blender -b -P assets/3d/scripts/build_all.py   (opzionale: -- kai  per scegliere i personaggi)
Ogni fase gira in un processo Blender separato (stato pulito, errori isolati)."""
import os, sys, subprocess, shutil, json, time
import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
BLENDER = bpy.app.binary_path
chars = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sorted(
    os.path.splitext(f)[0] for f in os.listdir(os.path.join(ROOT, "characters")) if f.endswith(".json"))


def run(script, *args):
    t = time.time()
    cmd = [BLENDER, "-b", "--factory-startup", "-P", os.path.join(HERE, script), "--", *args]
    r = subprocess.run(cmd, capture_output=True, text=True)
    tail = [l for l in r.stdout.splitlines() if l.startswith("[")]
    print(f"[build_all] {script} {' '.join(args)}  ({time.time() - t:.1f}s)", *tail[-1:])
    if r.returncode != 0 or "Traceback" in r.stdout + r.stderr:
        print(r.stdout[-3000:], r.stderr[-3000:])
        raise SystemExit(f"errore in {script}")


# 0. colori delle postazioni dal catalogo degli agenti (decisione 54)
sys.path.insert(0, HERE)
import sync_stations
sync_stations.sync()

for cid in chars:
    run("build_character.py", cid)
    run("build_animations.py", cid)
    run("check_clips.py", cid)
    run("export_glb.py", cid)
    run("render_sheet.py", cid)
    run("render_avatar.py", cid)
    shutil.rmtree(os.path.join(ROOT, "out", cid, "_tmp"), ignore_errors=True)
run("render_team.py")           # tavola dei personaggi completi (Kai, Nilo, Mira, Orso)
run("render_team.py", "ondata2")  # tavola della seconda ondata (Teo, Iris, Sole, Gus, Rio, Lin, Ada, Vera)
run("render_team.py", "ondata3")  # tavola della terza ondata (Pia, Eco, Dario, Nina, Bruno, Zeno, Bit)
run("render_team.py", "tutti")    # i 19 eroi a figura intera, nell'ordine delle postazioni
shutil.rmtree(os.path.join(ROOT, "out", "team", "_tmp"), ignore_errors=True)
run("build_cave.py")
run("bake_cave.py")             # v3: AO + lightmap con Cycles (GPU se disponibile)
run("render_cave.py")
run("export_cave.py")
run("preview_realtime_cave.py")  # v3: controllo "come in tempo reale" con la sola luce cotta
print("[build_all] completato")
