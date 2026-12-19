"""Rigenera assets/3d/shared/stations.json dal catalogo degli agenti (decisione 54: fonte unica dei colori).
Si esegue da solo (python sync_stations.py, oppure dentro Blender) ed e' la prima fase di build_all.py.

- legge packages/core/src/catalog/agents.ts (slug, role, color, station.label);
- mantiene i numeri di postazione gia' assegnati (la Caverna e l'app li usano: station_01..19);
- aggiunge il nome del personaggio 3D originale (da characters/<id>.json, campo `agent`)."""
import os, re, sys, json

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import charcfg  # noqa: E402  (personaggi completi nati da un ritratto: characters/<id>.json con `base`)
ROOT = os.path.dirname(HERE)                      # assets/3d
REPO = os.path.dirname(os.path.dirname(ROOT))     # radice del repo
CATALOG = os.path.join(REPO, "packages", "core", "src", "catalog", "agents.ts")

# Numero di postazione per agente (stabile: non cambia con l'ordine del catalogo).
ORDER = ["tony-stark", "clark-kent", "charles-xavier", "alfred", "bruce-wayne", "peter-parker", "wanda-maximoff",
         "kara-danvers", "bruce-banner", "steve-rogers", "natasha-romanoff", "dinah-lance", "oliver-queen",
         "barry-allen", "diana-prince", "victor-stone", "stephen-strange", "giovanni", "nick-fury"]

# Decisione 54: Tony Stark = #E63946. Il catalogo su `feat/integrazione` ha gia' questo valore; su `main` c'e'
# ancora #F15555 finche' quel branch non entra. Dopo il merge questa riga non cambia piu' nulla.
OVERRIDES = {"tony-stark": "#E63946"}


def _unesc(s):
    s = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1), 16)), s or "")
    return s.replace("\\'", "'")


def parse_catalog(path=CATALOG):
    src = open(path, encoding="utf-8").read()
    # dal catalogo con gli eroi (contratti 1.2) le voci stanno in `const ENTRIES`; AGENT_CATALOG le rimappa piu' sotto
    body = src[src.index("const ENTRIES" if "const ENTRIES" in src else "AGENT_CATALOG"):]
    out = {}
    for blk in re.split(r"\n  \{", body)[1:]:
        g = lambda pat: (re.search(pat, blk) or [None, None])[1]
        slug = g(r"slug:\s*'([^']+)'")
        if not slug:
            continue
        out[slug] = dict(
            role=_unesc(g(r"role:\s*'((?:[^'\\]|\\.)*)'")),
            color=g(r"color:\s*'(#[0-9A-Fa-f]{6})'").upper(),
            station=_unesc(g(r"station:\s*\{\s*slug:\s*'[^']+',\s*label:\s*'((?:[^'\\]|\\.)*)'")),
            station_slug=g(r"station:\s*\{\s*slug:\s*'([^']+)'"),
        )
    return out


def characters_by_agent():
    res = {}
    cdir = os.path.join(ROOT, "characters")
    for f in sorted(os.listdir(cdir)):
        if f.endswith(".json"):
            c = charcfg.load(os.path.splitext(f)[0])
            res[c["agent"]] = dict(id=c["id"], name=c["name"], tier=c.get("tier", "full"))
    return res


def sync(write=True):
    cat = parse_catalog()
    chars = characters_by_agent()
    missing = [s for s in ORDER if s not in cat]
    extra = [s for s in cat if s not in ORDER]
    if missing or extra:
        raise SystemExit(f"[sync_stations] catalogo e postazioni non coincidono: mancano {missing}, nuovi {extra}")
    stations = []
    for n, slug in enumerate(ORDER, start=1):
        a = cat[slug]
        col = OVERRIDES.get(slug, a["color"])
        ch = chars.get(slug)
        stations.append({"n": n, "agent": slug, "label": a["role"], "color": col, "station": a["station"],
                         "station_slug": a["station_slug"],
                         "character": ch["name"] if ch else None, "character_id": ch["id"] if ch else None})
    doc = {
        "_nota": "Generato da scripts/sync_stations.py dal catalogo packages/core/src/catalog/agents.ts (decisione 54: "
                 "fonte unica dei colori). Non modificare a mano. Tony Stark = #E63946 (decisione 54). "
                 "station_20..24 sono libere. `character` e' il personaggio 3D originale della postazione.",
        "stations": stations,
    }
    if write:
        with open(os.path.join(ROOT, "shared", "stations.json"), "w", encoding="utf-8") as f:
            f.write("{\n  \"_nota\": " + json.dumps(doc["_nota"], ensure_ascii=False) + ",\n  \"stations\": [\n")
            f.write(",\n".join("    " + json.dumps(s, ensure_ascii=False) for s in stations))
            f.write("\n  ]\n}\n")
    print(f"[sync_stations] {len(stations)} postazioni dal catalogo")
    return doc


if __name__ == "__main__":
    sync()
