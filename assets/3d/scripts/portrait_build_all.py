"""Ricostruisce tutti i ritratti degli eroi e la tavola della squadra:

    blender -b -P assets/3d/scripts/portrait_build_all.py            (tutti)
    blender -b -P assets/3d/scripts/portrait_build_all.py -- teo lin (solo alcuni; la tavola viene rifatta)

Per ogni characters/ritratti/<id>.json: portrait_build.py (modello .blend) e portrait_render.py (avatar, card, viste),
ognuno in un processo Blender separato (stato pulito, errori isolati); poi portrait_team.py. ~15 s a ritratto."""
import os, sys, subprocess, shutil, time
import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
BLENDER = bpy.app.binary_path
CFG = os.path.join(ROOT, "characters", "ritratti")
ids = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sorted(
    os.path.splitext(f)[0] for f in os.listdir(CFG) if f.endswith(".json"))


def run(script, *args):
    t = time.time()
    cmd = [BLENDER, "-b", "--factory-startup", "-P", os.path.join(HERE, script), "--", *args]
    r = subprocess.run(cmd, capture_output=True, text=True)
    tail = [l for l in r.stdout.splitlines() if l.startswith("[")]
    print(f"[portrait_build_all] {script} {' '.join(args)}  ({time.time() - t:.1f}s)", *tail[-1:])
    if r.returncode != 0 or "Traceback" in r.stdout + r.stderr:
        print(r.stdout[-3000:], r.stderr[-3000:])
        raise SystemExit(f"errore in {script} {' '.join(args)}")


for cid in ids:
    run("portrait_build.py", cid)
    run("portrait_render.py", cid)
    shutil.rmtree(os.path.join(ROOT, "out", "ritratti", cid, "_tmp"), ignore_errors=True)
run("portrait_team.py")
shutil.rmtree(os.path.join(ROOT, "out", "team", "_tmp"), ignore_errors=True)
print("[portrait_build_all] completato")
