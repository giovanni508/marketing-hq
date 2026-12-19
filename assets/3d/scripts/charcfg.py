"""Configurazione di un personaggio completo: characters/<id>.json.

Gli eroi della seconda ondata (Teo, Iris, Sole, Gus, Rio, Lin, Ada, Vera) nascono come ritratti: il loro design
(colori, capelli, tuta, emblema, oggetto di ruolo, `avoid`) resta in UN solo posto, characters/ritratti/<id>.json.
Il file characters/<id>.json del personaggio completo contiene `"base": "ritratti/<id>.json"` e solo i campi del
personaggio intero (tier, clip, palette del model sheet, controllo delle clip, ...): qui i due si fondono (i
dizionari di primo livello si fondono chiave per chiave, il resto lo sostituisce l'overlay)."""
import os, json

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CDIR = os.path.join(ROOT, "characters")


def merge(base, over):
    out = dict(base)
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            d = dict(out[k])
            d.update(v)
            out[k] = d
        else:
            out[k] = v
    return out


def load(cid):
    with open(os.path.join(CDIR, f"{cid}.json"), encoding="utf-8") as f:
        cfg = json.load(f)
    if cfg.get("base"):
        with open(os.path.join(CDIR, cfg["base"]), encoding="utf-8") as f:
            base = json.load(f)
        cfg = merge(base, cfg)
    return cfg


def full_ids():
    return sorted(os.path.splitext(f)[0] for f in os.listdir(CDIR) if f.endswith(".json"))
