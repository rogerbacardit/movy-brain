#!/usr/bin/env python3
"""Demo data of the PRESET mockup, from the module probe in ../../../../docs/modulos and the MCP catalogue.
Real names, presets and knob pages; values, clips and the choice of tracks are made up. Writes demo-data.js."""
import csv, json, pathlib, re
HERE = pathlib.Path(__file__).parent
ROOT = HERE.parents[3]
DOCS = ROOT / "docs/modulos"
rows = {r["id"]: r for r in csv.DictReader(open(DOCS / "catalogo.tsv"), delimiter="\t", quoting=csv.QUOTE_NONE)}
groups = json.load(open(DOCS / "presets.json"))
installed = {m["id"] for m in json.load(open(ROOT / "movy-mcp/catalog.json"))}
classic = {}
for line in open(DOCS / "MODULOS.md"):
    m = re.match(r"\| \*\*.+?\*\* \(`([^`]+)`\) \| .*? \| (.*?) \|", line)
    if m and not m[2].startswith("—"): classic[m[1]] = m[2]
EN = [("estilo Minimoog)", "Minimoog style)"), ("(homenaje)", "(tribute)"), ("(estilo)", "style"), (", estilo)", " style)"), ("(modelo ", "(model "), ("(emulación)", "(emulation)"), ("(motor ", "(engine "), ("amplis reales vía capturas", "real amps from captures"), ("bajo eléctrico", "electric bass"),
      ("(sobre ", "(on "), ("síntesis concatenativa", "concatenative synthesis"), ("cinta genérica", "generic tape"), ("euclídeo", "Euclidean"), ("macro-oscilador", "macro oscillator"), ("percusivo", "percussion"), ("casete", "cassette"), ("(port de ", "(port of "),
      ("arpegiador de Prophet/Juno (ampliado)", "Prophet/Juno arpeggiator (extended)"), ("biblioteca de ritmos de caja de ritmos", "drum machine pattern library"), ("caja de ritmos analógica", "analog drum machine"), ("cinta lo-fi", "lo-fi tape"),
      ("compresor de bus SSL", "SSL bus compressor"), ("filtro Moog", "Moog filter"), ("kick techno", "techno kick"), ("línea de bajo TB-303 generativa", "generative TB-303 bassline"), ("multiefectos de pedalera", "pedalboard multi-fx"), ("música concreta", "musique concrète"),
      ("noise gate de estudio", "studio noise gate"), ("rack digital años 80 (tipo Midiverb)", "80s digital rack (Midiverb)"), ("sampler de pads", "pad sampler"), ("sidechain tipo Kickstart", "Kickstart sidechain"), ("vocoder de efectos", "fx vocoder"), ("wavetable genérico", "generic wavetable")]
def english(t):
    for a, b in EN: t = t.replace(a, b)
    t = re.sub(r"\(estilo ([^)]*)\)", r"(\1 style)", t)
    m = re.match(r"estilo (.*?)( \(.*\))?$", t)
    return (m[1] + " style" + (m[2] or "")) if m else t
KIND = {"sound_generator": "synth", "audio_fx": "fx", "midi_fx": "midi"}
SWITCH = re.compile(r"(^|_)(on|sync|latch|legato|link|unison|triplet|retrig|mute|altpick|ping_pong|arp|hold)$")
LIST = {"mode": ["A", "B", "C"], "type": ["LP", "BP", "HP"], "wave": ["SAW", "SQR", "TRI", "SIN"], "style": ["FNGR", "PICK", "SLAP"], "rate_note": ["1/4", "1/8", "1/16"]}

def label(t): return re.sub(r"[_\s]+", " ", t).strip().title()
ABBR = {"cutoff": "CUT", "resonance": "RES", "attack": "ATK", "decay": "DCY", "sustain": "SUS", "release": "REL", "octave transpose": "OCT", "octave": "OCT", "volume": "VOL", "filter env": "ENV", "sample": "SMPL",
        "transpose": "TRSP", "detune": "DETN", "level": "LVL", "feedback": "FDBK", "output level": "LVL", "bright": "BRGT", "pickup": "PICK", "size": "SIZE", "predelay": "PRE", "diffusion": "DIFF", "low cut": "LOCT",
        "high cut": "HICT", "mod amount": "MOD", "velocity": "VEL", "algorithm": "ALGO", "portamento": "PORT", "drive": "DRV", "speed": "SPD", "start": "STRT", "cell volume": "CELL", "harmonics": "HARM", "timbre": "TIMB", "balance": "BAL"}
def short(t):
    if t.lower() in ABBR: return ABBR[t.lower()]
    w = re.sub(r"[^A-Za-z0-9 ]", "", t).upper().split()
    if not w: return "?"
    if len(w) == 1: return w[0] if len(w[0]) <= 5 else (w[0][0] + re.sub("[AEIOU]", "", w[0][1:]))[:4]
    return (w[0][:2] + w[-1][:2]) if len(w[0]) > 1 else w[0] + w[-1][:3]

def pages(i):
    f = DOCS / "probe/raw" / (i + ".json")
    if not f.exists(): return []
    lv = (json.load(open(f)).get("hierarchy") or {}).get("levels") or {}
    names, out, seen = {}, [], set()
    for v in lv.values():
        for p in (v.get("params") or []) if isinstance(v, dict) else []:
            if isinstance(p, dict) and p.get("key"): names[p["key"]] = p.get("label") or label(p["key"])
    for k, v in lv.items():
        kn = [x.get("key") if isinstance(x, dict) else x for x in (v.get("knobs") or [])] if isinstance(v, dict) else None
        kn = [x for x in kn or [] if x and x != "ui_current_pad"]
        if not kn or tuple(kn) in seen: continue
        seen.add(tuple(kn))
        cells = []
        for j, key in enumerate(kn[:8]):
            n = names.get(key) or label(key.replace("macro_", ""))
            c = {"k": key, "name": n, "lab": short(n)}
            opt = next((o for s, o in LIST.items() if key == s or key.endswith("_" + s)), None)
            if SWITCH.search(key): c["sw"] = 1
            elif opt: c["opts"] = opt
            cells.append(c)
        out.append({"name": "Main" if k in ("root", "patch") else v.get("label") or v.get("name") or label(k), "knobs": cells})
    return out[:14]

mods = {}
for i, r in rows.items():
    kind = KIND.get(r["type"])
    if not kind or (kind == "synth" and i not in installed): continue
    g = groups.get(i, {}).get("groups", {})
    mods[i] = {"id": i, "name": r["name"], "kind": kind, "family": r["subcategory"] or "other", "desc": r["description"], "classic": english(classic.get(i, "")),
               "groups": [{"name": n, "presets": list(dict.fromkeys(p.strip() for p in ps if p.strip()))} for n, ps in g.items()], "pages": pages(i)}
def k(key, name, lab, **o): return {"k": key, "name": name, "lab": lab, **o}
mods["rithmgen"] = {"id": "rithmgen", "name": "RithmGen", "kind": "midi", "family": "generator", "desc": "Drum pattern generator with 32 styles", "classic": "",
    "groups": [{"name": "Latin", "presets": ["Reggaeton", "Dembow", "Dancehall", "One Drop", "Dub Steppers", "Nyabinghi", "Cumbia", "Son / Salsa", "Bachata", "Bossa Nova"]},
               {"name": "Afro", "presets": ["Afrobeats", "Amapiano", "Organic House"]},
               {"name": "Calm", "presets": ["Lo-Fi", "Trip Hop", "Downtempo", "Ambient Pulse", "Ambient Drift", "Ambient Tribal"]},
               {"name": "Minimal", "presets": ["Minimal", "Phasing", "Dub Techno", "Microhouse"]},
               {"name": "Club", "presets": ["French Touch", "UK Garage", "Big Beat"]},
               {"name": "Rock", "presets": ["Dream Pop", "Motorik", "Pop-Rock", "Industrial", "Jazz Fusion", "Experimental"]}],
    "pages": [{"name": "Main", "knobs": [k("density", "Density", "DENS"), k("variation", "Variation", "VAR"), k("layers", "Layers", "LAYR"), k("repeat", "Repeat", "REP", opts=["OFF", "50%", "100%"]),
                                        k("rate", "Rate", "RATE", opts=["1/4", "1/8", "1/8T", "1/16", "1/16T"]), k("gate", "Gate", "GATE", opts=["1/2", "1", "2", "4"]), k("pos", "Position", "POS", opts=["STRT", "MID", "END", "RND", "LIVE"]), k("decay", "Decay", "DCY")]},
              {"name": "More", "knobs": [k("triplet", "Triplet mix", "TRIP"), k("swap", "Swap", "SWAP", sw=1), k("play", "Play", "PLAY", sw=1), k("follow", "Follow", "FLLW", sw=1)]}]}

def dev(mod, n=0):
    if not mod: return None
    names = [p for g in mods[mod]["groups"] for p in g["presets"]]
    return {"mod": mod, "preset": names[n % len(names)] if names else ""}
CHAINS = [("rithmgen", 0, "dr32", 14, "", 0, "", 0), ("", 0, "chonk", 2, "", 0, "", 0), ("", 0, "obxd", 5, "junologue-chorus", 0, "tape-echo2", 3), ("superarp", 4, "hera", 12, "tape-echo2", 1, "dragonfly-hall", 2),
          ("", 0, "surge", 210, "midiverb", 20, "", 0), ("", 0, "minijv", 340, "", 0, "cloudseed", 0), ("", 0, "wurl", 1, "", 0, "", 0), ("", 0, "dexed", 40, "", 0, "", 0),
          ("", 0, "helm", 30, "", 0, "", 0), ("", 0, "plaits", 3, "", 0, "", 0), ("", 0, "model-72", 6, "", 0, "", 0)]
CLIPS = [[16, 16, 32, 16, 48, 32, 16, 0], [32, 32, 0, 32, 64, 0, 0, 0], [64, 64, 64, 0, 0, 0, 0, 0], [16, 32, 0, 32, 0, 0, 0, 0], [128, 0, 128, 0, 0, 0, 0, 0], [64, 64, 0, 0, 0, 0, 0, 0],
         [32, 0, 0, 0, 0, 0, 0, 0], [16, 16, 16, 16, 0, 0, 0, 0], [64, 0, 0, 0, 0, 0, 0, 0], [16, 16, 0, 0, 0, 0, 0, 0], [32, 32, 0, 0, 0, 0, 0, 0]]
tracks = []
for t in range(16):
    c = CHAINS[t] if t < len(CHAINS) else ("", 0) * 4
    tracks.append({"chain": {"midi_fx1": dev(c[0], c[1]), "synth": dev(c[2], c[3]), "fx1": dev(c[4], c[5]), "fx2": dev(c[6], c[7])},
                   "mute": t in (6, 9), "vol": [82, 74, 66, 58, 60, 48, 70, 64, 55, 62, 71][t] if t < 11 else 75,
                   "clips": CLIPS[t] if t < len(CLIPS) else [0] * 8, "playing": 0 if t < 6 else -1})
names = lambda m: [p for g in mods[m]["groups"] for p in g["presets"]]
pick = lambda m, *n: [names(m)[x % len(names(m))] for x in n]
data = {"set": {"name": "French Touch 124", "bpm": 124}, "tracks": tracks, "modules": mods,
        "favs": {"dr32": pick("dr32", 14, 16, 30, 51), "obxd": pick("obxd", 5, 9, 33), "hera": pick("hera", 12, 20), "chonk": pick("chonk", 2), "surge": pick("surge", 210, 60, 300), "minijv": pick("minijv", 340, 12, 900),
                 "dexed": pick("dexed", 40, 100), "tape-echo2": pick("tape-echo2", 1), "rithmgen": ["Reggaeton", "French Touch"]},
        "mine": {"obxd": ["Warm Pad Verano", "Bass Sucio"], "chonk": ["Chonk Muted"], "tape-echo2": ["Dub Corto"]}}
(HERE / "demo-data.js").write_text("/* Made by gen-demo.py. Do not edit. */\nconst DEMO = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n")
print(len(mods), "modules", sum(len(p) for m in mods.values() for p in [names(m["id"])]), "presets", (HERE / "demo-data.js").stat().st_size // 1024, "KB")
print([(m["id"], len(m["pages"])) for m in mods.values() if m["id"] in ("dr32", "chonk", "obxd", "hera", "surge", "minijv", "wurl", "dexed", "helm", "plaits", "model-72", "tape-echo2", "midiverb", "cloudseed", "superarp", "junologue-chorus")])
print([(k["lab"], k["name"]) for k in mods["obxd"]["pages"][0]["knobs"]], [(k["lab"]) for k in mods["dr32"]["pages"][0]["knobs"]], classic.get("obxd"), sorted({m["family"] for m in mods.values()}))
