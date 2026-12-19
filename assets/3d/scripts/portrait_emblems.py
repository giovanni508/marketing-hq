"""Emblemi ORIGINALI dei ritratti: forme geometriche nuove legate al ruolo, mai lettere o simboli esistenti.

Ogni emblema e' una placca (rettangolo arrotondato, cerchio o esagono arrotondato) con sopra elementi a rilievo
(prismi piatti a strati: lo strato k sporge di piu' dello strato k-1, niente facce complanari sovrapposte, quindi
niente linee Freestyle spurie). Coordinate 2D (x a destra, z in alto) in metri sul piano del petto.

Colori per chiave: main (tuta), secondary (accento), cream (placca), glow (luce), dark (inchiostro morbido) o un
esadecimale qualsiasi."""
import math
from mathutils import Vector

# ----------------------------------------------------------------------------------------------- primitive 2D
def disc(cx, cz, r, n=20):
    return [(cx + r * math.cos(2 * math.pi * k / n), cz + r * math.sin(2 * math.pi * k / n)) for k in range(n)]


def rrect(w, h, r, cx=0.0, cz=0.0, n=4):
    pts = []
    r = min(r, w / 2 - 1e-4, h / 2 - 1e-4)
    for (x, z, a0) in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n)
            pts.append((cx + x + r * math.cos(a), cz + z + r * math.sin(a)))
    return pts


def rhex(r, rc=0.25, cx=0.0, cz=0.0, n=3, rot=90.0):
    """Esagono con angoli arrotondati (rc = frazione del raggio)."""
    pts = []
    for k in range(6):
        a = math.radians(rot + 60 * k)
        c = Vector((math.cos(a), math.sin(a))) * r * (1 - rc)
        for j in range(n + 1):
            b = a + math.radians(-30 + 60 * j / n)
            pts.append((cx + c.x + r * rc * math.cos(b), cz + c.y + r * rc * math.sin(b)))
    return pts


def stroke(pts, w):
    """Contorno chiuso di una linea spessa (giunti a mitra limitata, estremi piatti)."""
    P = [Vector(p) for p in pts]
    n = len(P)
    L, Rr = [], []
    for i in range(n):
        if i == 0:
            t = (P[1] - P[0]).normalized()
            nn = Vector((-t.y, t.x))
            m = w / 2
        elif i == n - 1:
            t = (P[-1] - P[-2]).normalized()
            nn = Vector((-t.y, t.x))
            m = w / 2
        else:
            t0 = (P[i] - P[i - 1]).normalized()
            t1 = (P[i + 1] - P[i]).normalized()
            n0 = Vector((-t0.y, t0.x))
            n1 = Vector((-t1.y, t1.x))
            nn = (n0 + n1).normalized()
            m = min(w / 2 / max(0.35, nn.dot(n0)), w * 1.2)
        L.append(tuple(P[i] + nn * m))
        Rr.append(tuple(P[i] - nn * m))
    return L + list(reversed(Rr))


def arc(cx, cz, r, a0, a1, n=12):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * k / n)), cz + r * math.sin(math.radians(a0 + (a1 - a0) * k / n)))
            for k in range(n + 1)]


def bubble(w, h, r, cx=0.0, cz=0.0, tail=-1, tw=0.010, th=0.010, tx=0.35):
    """Fumetto: rettangolo arrotondato + codina. La codina e' un triangolo a parte che parte da DENTRO il fumetto
    (si usa uno strato piu' indietro): un unico contorno con la punta inserita fa partire linee Freestyle spurie."""
    lim = w / 2 - r - tw / 2 - 1e-4
    x0 = cx + max(-lim, min(lim, tail * w * tx))
    zb = cz - h / 2
    tri = [(x0 - tw / 2, zb + r), (x0 + tw / 2, zb + r), (x0 + tail * tw * 0.9, zb - th)]
    return rrect(w, h, r, cx, cz), tri


def star4(r_out, r_in, cx=0.0, cz=0.0, rot=90.0):
    pts = []
    for k in range(8):
        a = math.radians(rot + 45 * k)
        r = r_out if k % 2 == 0 else r_in
        pts.append((cx + r * math.cos(a), cz + r * math.sin(a)))
    return pts


def sine(x0, x1, cz, amp, cycles, n=24, decay=False):
    pts = []
    for k in range(n + 1):
        t = k / n
        a = amp * (math.sin(math.pi * t) if decay else 1.0)
        pts.append((x0 + (x1 - x0) * t, cz + a * math.sin(2 * math.pi * cycles * t)))
    return pts


# ----------------------------------------------------------------------------------------------- emblemi
# ogni funzione -> dict(plate=(poligono, colore), items=[(tipo, dati, colore, strato), ...])
#   tipo "poly": dati = poligono 2D;  tipo "ring": dati = (cx, cz, r_out, r_in)

def e_spyglass_lens():
    """Teo (analisi concorrenza): lente di cannocchiale vista di fronte, tre anelli concentrici e un riflesso."""
    it = [("ring", (0, 0, 0.034, 0.026), "secondary", 1),
          ("poly", disc(0, 0, 0.020, 24), "main", 1),
          ("ring", (0, 0, 0.015, 0.0105), "secondary", 2),
          ("poly", disc(-0.0105, 0.0105, 0.0052, 12), "cream", 3),
          ("poly", rrect(0.011, 0.007, 0.002, -0.0405, 0), "secondary", 1),
          ("poly", rrect(0.011, 0.007, 0.002, 0.0405, 0), "secondary", 1)]
    return dict(plate=(disc(0, 0, 0.049, 32), "cream"), items=it)


def e_lens_grid():
    """Lin (sito e SEO): lente d'ingrandimento sopra una griglia (pagine indicizzate)."""
    it = []
    for x in (-0.026, 0.0, 0.026):
        it.append(("poly", rrect(0.0042, 0.056, 0.0015, x, 0), "secondary", 1))
    for z in (-0.016, 0.0, 0.016):
        it.append(("poly", stroke([(-0.040, z), (-0.0281, z)], 0.0042), "secondary", 1))
        it.append(("poly", stroke([(-0.0239, z), (-0.0021, z)], 0.0042), "secondary", 1))
        it.append(("poly", stroke([(0.0021, z), (0.0239, z)], 0.0042), "secondary", 1))
        it.append(("poly", stroke([(0.0281, z), (0.040, z)], 0.0042), "secondary", 1))
    it.append(("poly", disc(0.010, 0.006, 0.0135, 24), "glow", 2))
    it.append(("ring", (0.010, 0.006, 0.0205, 0.0135), "main", 2))
    it.append(("poly", stroke([(0.0245, -0.0085), (0.038, -0.022)], 0.0085), "main", 2))
    return dict(plate=(rrect(0.100, 0.076, 0.016), "cream"), items=it)


def e_calendar_spark():
    """Sole (social e piano editoriale): calendario con una scintilla (il post in uscita)."""
    it = [("poly", rrect(0.060, 0.050, 0.008, -0.004, -0.004), "secondary", 1),
          ("poly", rrect(0.060, 0.012, 0.004, -0.004, 0.015), "main", 2)]
    for x in (-0.020, 0.012):
        it.append(("poly", rrect(0.0065, 0.016, 0.003, x, 0.023), "dark", 3))
    for r, z in enumerate((-0.006, -0.019)):
        for c, x in enumerate((-0.024, -0.011, 0.002, 0.015)):
            if (r, c) != (0, 3):
                it.append(("poly", rrect(0.0075, 0.0070, 0.0018, x, z), "cream", 2))
    it.append(("poly", star4(0.021, 0.0062, 0.030, 0.018), "main", 3))
    it.append(("poly", star4(0.0085, 0.0028, 0.030, 0.018), "cream", 4))
    return dict(plate=(rrect(0.100, 0.076, 0.016), "cream"), items=it)


def e_chat_ring():
    """Pia (community e reel): tre fumetti di chat in cerchio (la conversazione che gira)."""
    it = []
    for k, col in zip(range(3), ("main", "secondary", "main")):
        a = math.radians(90 + 120 * k)
        cx, cz = 0.022 * math.cos(a), 0.022 * math.sin(a)
        body, tri = bubble(0.032, 0.022, 0.008, cx, cz, tail=-1 if k != 2 else 1, tw=0.008, th=0.008)
        it.append(("poly", tri, col, 1))
        it.append(("poly", body, col, 2))
        for j in (-1, 0, 1):
            it.append(("poly", disc(cx + j * 0.0075, cz, 0.0024, 10), "cream", 3 + (k % 2)))
    return dict(plate=(disc(0, 0, 0.050, 32), "cream"), items=it)


def e_histogram():
    """Gus (KPI e redditivita'): istogramma a quattro barre crescenti su una linea di base."""
    it = [("poly", rrect(0.074, 0.0055, 0.002, 0, -0.024), "dark", 1)]
    for i, (h, col) in enumerate(((0.016, "secondary"), (0.026, "secondary"), (0.034, "secondary"), (0.046, "main"))):
        x = -0.027 + i * 0.018
        it.append(("poly", rrect(0.012, h, 0.0025, x, -0.0205 + h / 2), col, 2))
    return dict(plate=(rrect(0.100, 0.076, 0.016), "cream"), items=it)


def e_headset_wave():
    """Rio (assistenza): cuffia con microfono e un'onda di voce tra i due padiglioni."""
    it = [("poly", stroke(arc(0, -0.002, 0.026, 170, 10, 14), 0.0060), "secondary", 1),
          ("poly", rrect(0.012, 0.022, 0.005, -0.028, -0.010), "secondary", 2),
          ("poly", rrect(0.012, 0.022, 0.005, 0.028, -0.010), "secondary", 2),
          ("poly", stroke([(0.025, -0.021), (0.018, -0.030), (0.004, -0.031)], 0.0038), "secondary", 1),
          ("poly", disc(0.001, -0.031, 0.0040, 10), "main", 2),
          ("poly", stroke(sine(-0.016, 0.016, -0.008, 0.0065, 1.5, 18, decay=True), 0.0042), "main", 2)]
    return dict(plate=(rrect(0.100, 0.076, 0.016), "cream"), items=it)


def e_receipt_check():
    """Vera (preventivi e fatture): scontrino con bordo a zig-zag e una spunta."""
    # corpo + dentini separati sotto (bordo strappato): un contorno unico a zig-zag fa partire linee spurie
    it = [("poly", rrect(0.044, 0.052, 0.003, 0, 0.004), "dark", 1)]
    for k in range(4):
        x = -0.0165 + k * 0.011
        it.append(("poly", [(x - 0.0055, -0.0235), (x + 0.0055, -0.0235), (x, -0.030)], "dark", 1))
    for i, z in enumerate((0.020, 0.011, 0.002)):
        it.append(("poly", rrect(0.030 if i else 0.020, 0.0036, 0.0015, -0.002 if i else -0.007, z), "cream", 2))
    it.append(("poly", stroke([(-0.012, -0.012), (-0.003, -0.020), (0.016, -0.002)], 0.0060), "main", 2))
    return dict(plate=(rrect(0.090, 0.080, 0.016), "secondary"), items=it)


def e_sound_wave():
    """Eco (voce): onda sonora che si apre dal centro (tre onde piene, ampiezza a fuso)."""
    it = [("poly", stroke(sine(-0.038, 0.038, 0, 0.017, 3.0, 48, decay=True), 0.0050), "main", 1),
          ("poly", stroke([(-0.044, 0), (-0.038, 0)], 0.0050), "main", 1),
          ("poly", stroke([(0.038, 0), (0.044, 0)], 0.0050), "main", 1),
          ("poly", disc(0, 0, 0.0055, 12), "secondary", 2)]
    return dict(plate=(rrect(0.104, 0.070, 0.020), "cream"), items=it)


def e_mixer_fader():
    """Dario (budget annunci): tre cursori da mixer a quote diverse (allocazione del budget)."""
    it = []
    for x, kz, col in ((-0.024, 0.010, "secondary"), (0.0, -0.012, "main"), (0.024, 0.002, "secondary")):
        it.append(("poly", rrect(0.0040, 0.054, 0.0016, x, 0), "dark", 1))
        it.append(("poly", rrect(0.016, 0.0095, 0.0025, x, kz), col, 2))
        it.append(("poly", rrect(0.010, 0.0022, 0.0009, x, kz), "cream", 3))
    return dict(plate=(rrect(0.090, 0.076, 0.016), "cream"), items=it)


def e_folder_check():
    """Nina (lavori d'ufficio): cartellina con linguetta e spunta."""
    folder = [(-0.032, -0.022), (0.032, -0.022), (0.032, 0.016), (-0.004, 0.016), (-0.010, 0.024), (-0.032, 0.024)]
    it = [("poly", folder, "main", 1),
          ("poly", rrect(0.060, 0.028, 0.004, 0, -0.008), "cream", 2),
          ("poly", stroke([(-0.013, -0.008), (-0.004, -0.016), (0.014, 0.001)], 0.0058), "secondary", 3)]
    return dict(plate=(rrect(0.096, 0.076, 0.016), "secondary"), items=it)


def e_two_bubbles():
    """Ada (traduzioni): due fumetti sovrapposti, ognuno con un segno di un 'alfabeto' inventato
    (uno spigoloso, uno tondo): due lingue diverse, nessuna lettera vera."""
    b1, t1 = bubble(0.046, 0.032, 0.008, -0.012, 0.008, tail=-1)
    b2, t2 = bubble(0.044, 0.030, 0.008, 0.014, -0.010, tail=1)
    it = [("poly", t1, "main", 1), ("poly", b1, "main", 2), ("poly", t2, "secondary", 2), ("poly", b2, "secondary", 3)]
    # segni spigolosi (fumetto dietro, parte visibile in alto a sinistra)
    it.append(("poly", stroke([(-0.028, 0.012), (-0.022, 0.020), (-0.016, 0.012)], 0.0034), "cream", 3))
    it.append(("poly", stroke([(-0.010, 0.020), (-0.010, 0.012), (-0.004, 0.012)], 0.0034), "cream", 3))
    # segni tondi (fumetto davanti)
    it.append(("ring", (0.006, -0.010, 0.0060, 0.0030), "cream", 4))
    it.append(("poly", stroke(arc(0.022, -0.012, 0.0055, 200, -20, 8), 0.0030), "cream", 4))
    return dict(plate=(rrect(0.100, 0.078, 0.016), "cream"), items=it)


def e_plug():
    """Bit (connessioni): spina-connettore con due poli e il cavo che scende a esse."""
    it = [("poly", rrect(0.030, 0.026, 0.006, 0, 0.004), "secondary", 1),
          ("poly", rrect(0.0055, 0.014, 0.0018, -0.007, 0.023), "dark", 1),
          ("poly", rrect(0.0055, 0.014, 0.0018, 0.007, 0.023), "dark", 1),
          ("poly", rrect(0.020, 0.0045, 0.0015, 0, 0.004), "cream", 2),
          ("poly", stroke([(0, -0.009), (0.0, -0.016), (0.012, -0.022), (0.026, -0.020), (0.034, -0.026)], 0.0055), "main", 1)]
    return dict(plate=(rrect(0.090, 0.076, 0.016), "cream"), items=it)


def e_funnel_mail():
    """Iris (landing, funnel ed email): imbuto che termina in una busta."""
    funnel = [(-0.034, 0.028), (0.034, 0.028), (0.008, 0.004), (0.008, -0.004), (-0.008, -0.004), (-0.008, 0.004)]
    it = [("poly", funnel, "main", 1),
          ("poly", rrect(0.060, 0.0045, 0.0015, 0, 0.020), "cream", 2),
          ("poly", rrect(0.040, 0.026, 0.004, 0, -0.020), "secondary", 2),
          ("poly", stroke([(-0.016, -0.011), (0, -0.022), (0.016, -0.011)], 0.0036), "cream", 3)]
    return dict(plate=(rhex(0.050, 0.22), "cream"), items=it)


def e_linked_blocks():
    """Bruno (costruttore GHL): tre blocchi di workflow collegati da connettori."""
    it = [("poly", stroke([(-0.022, 0.012), (0.0, 0.012), (0.0, -0.012), (0.022, -0.012)], 0.0050), "dark", 1),
          ("poly", rrect(0.020, 0.020, 0.004, -0.026, 0.012), "main", 2),
          ("poly", rrect(0.020, 0.020, 0.004, 0.0, -0.006), "secondary", 2),
          ("poly", rrect(0.020, 0.020, 0.004, 0.026, -0.012), "main", 2),
          ("poly", disc(0.0, 0.012, 0.0042, 10), "dark", 1)]
    return dict(plate=(rrect(0.096, 0.076, 0.016), "cream"), items=it)


def e_network_nodes():
    """Zeno (orchestratore): rete di nodi collegati a un nodo centrale piu' grande."""
    nodes = [(0.0, 0.025), (-0.026, -0.014), (0.026, -0.014)]
    it = []
    for (x, z) in nodes:
        it.append(("poly", stroke([(0, 0), (x * 0.86, z * 0.86)], 0.0045), "dark", 1))
    for a, b in ((0, 1), (1, 2), (2, 0)):
        p, q = Vector(nodes[a]), Vector(nodes[b])
        d = (q - p).normalized()
        it.append(("poly", stroke([tuple(p + d * 0.007), tuple(q - d * 0.007)], 0.0030), "secondary", 1))
    it.append(("poly", disc(0, 0, 0.0115, 20), "secondary", 2))
    it.append(("poly", disc(0, 0, 0.0055, 12), "glow", 3))
    for (x, z) in nodes:
        it.append(("poly", disc(x, z, 0.0080, 16), "main", 2))
        it.append(("ring", (x, z, 0.0080, 0.0050), "secondary", 3))
    return dict(plate=(disc(0, 0, 0.049, 32), "cream"), items=it)


EMBLEMS = {
    "spyglass_lens": e_spyglass_lens, "lens_grid": e_lens_grid, "calendar_spark": e_calendar_spark,
    "chat_ring": e_chat_ring, "histogram": e_histogram, "headset_wave": e_headset_wave,
    "receipt_check": e_receipt_check, "sound_wave": e_sound_wave, "mixer_fader": e_mixer_fader,
    "folder_check": e_folder_check, "two_bubbles": e_two_bubbles, "plug": e_plug, "funnel_mail": e_funnel_mail,
    "linked_blocks": e_linked_blocks, "network_nodes": e_network_nodes,
}
