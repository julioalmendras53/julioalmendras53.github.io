"""Regenera js/datos/indice-visual.json con Python, Pillow, numpy, onnxruntime y tokenizers.

Uso: python scripts/preparar_indice_visual.py DIRECTORIO_DE_CACHE
Los pesos se descargan una vez. Solo las referencias del diccionario entran en el índice.
"""
import base64
import json
import re
import sys
from pathlib import Path
from urllib.request import urlretrieve

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from tokenizers import Tokenizer

RAIZ = Path(__file__).resolve().parents[1]
MODELO = "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/"
VISION = "onnx/vision_model_quantized.onnx"
TEXTO = "onnx/text_model_quantized.onnx"
MEDIA = [0.48145466, 0.4578275, 0.40821073]
DESVIACION = [0.26862954, 0.26130258, 0.27577711]

# CLIP comprende mejor estos nombres en inglés. Las entradas sin etiqueta
# también participan a través de sus referencias visuales.
ETIQUETAS = {
  "ababol": "a poppy flower",
  "ábaco": "a counting abacus with beads",
  "abacora": "a tuna fish",
  "ballena": "a whale",
  "infinito": "the infinity symbol",
  "perro": "a dog",
  "lobo": "a wolf",
  "monstruo": "a monster",
  "ropa": "clothes and garments",
  "cristo": "Jesus Christ",
  "madre": "a mother with her child",
  "espíritu": "a ghost",
  "messi": "Lionel Messi",
  "ronaldo": "Cristiano Ronaldo",
  "triángulo": "a geometric triangle",
  "galaxia": "a galaxy in space",
  "infierno": "hell engulfed in flames",
  "cabra": "a goat",
  "mundo": "the planet Earth",
  "cerebro": "a human brain",
  "bbc": "the three Real Madrid forwards posing together, Bale, Benzema and Ronaldo",
  "msn": "the three Barcelona forwards posing together, Neymar, Suarez and Messi",
  "google": "the Google logo",
  "laberinto": "a maze or labyrinth",
  "robot": "a robot",
  "ultrainstinto": "Ultra Instinct Goku from Dragon Ball",
  "jiren": "Jiren from Dragon Ball",
  "gato": "a domestic cat",
  "jirafa": "a giraffe",
  "elefante": "an elephant",
  "león": "a lion"
}

# Ejemplos fuera de las entradas que comparten aspecto o contexto con ellas.
CONTRASTES = [
    "Kylian Mbappe", "Diego Maradona", "Ronaldinho", "Neymar",
    "Zinedine Zidane", "a coach in a suit", "a soccer player", "a soccer stadium",
    "a soccer ball", "a sports team", "a tiger", "a leopard", "a sunflower", "a rose",
    "a cup of coffee", "a dolphin", "a shark", "ocean waves",
]


def codificar(vector):
    vector = vector / np.linalg.norm(vector)
    escala = 127 / np.max(np.abs(vector))
    return base64.b64encode(np.rint(vector * escala).astype(np.int8).tobytes()).decode("ascii")


def generar(cache):
    cache.mkdir(parents=True, exist_ok=True)

    def archivo(nombre):
        ruta = cache / Path(nombre).name
        if not ruta.exists():
            temporal = ruta.with_suffix(".part")
            urlretrieve(MODELO + nombre, temporal)
            temporal.replace(ruta)
        return str(ruta)

    opciones = ort.SessionOptions()
    opciones.intra_op_num_threads = 2
    vision = ort.InferenceSession(archivo(VISION), opciones, providers=["CPUExecutionProvider"])
    texto = ort.InferenceSession(archivo(TEXTO), opciones, providers=["CPUExecutionProvider"])
    tokenizer = Tokenizer.from_file(archivo("tokenizer.json"))

    def etiqueta(frase):
        ids = tokenizer.encode("a photo of " + frase).ids
        return codificar(texto.run(["text_embeds"], {"input_ids": np.array([ids], dtype="int64")})[0][0])

    html = (RAIZ / "index.html").read_text()
    urls = sorted(set(re.findall(r"""["'](images/[^"'<>]+)["']""", html)))
    imagenes = {}
    for url in urls:
        with Image.open(RAIZ / url.split("?")[0]) as original:
            foto = ImageOps.exif_transpose(original).convert("RGB")
            mini = foto.resize((16, 16), Image.Resampling.LANCZOS)
            recorte = ImageOps.fit(foto, (224, 224), method=Image.Resampling.BICUBIC)
            pixeles = (np.asarray(recorte) / 255 - MEDIA) / DESVIACION
            tensor = np.ascontiguousarray(pixeles.transpose(2, 0, 1)[None], dtype="float32")
            vector = vision.run(["image_embeds"], {"pixel_values": tensor})[0][0]
            imagenes[url] = {
                "mini": base64.b64encode(mini.tobytes()).decode("ascii"),
                "vector": codificar(vector),
            }

    indice = {
        "modelo": MODELO + VISION,
        "imagenes": imagenes,
        "etiquetas": {k: etiqueta(v) for k, v in ETIQUETAS.items()},
        "contrastes": [etiqueta(v) for v in CONTRASTES],
    }
    destino = RAIZ / "js/datos/indice-visual.json"
    destino.write_text(json.dumps(indice, ensure_ascii=False, indent=1) + "\n")


if __name__ == "__main__":
    generar(Path(sys.argv[1]))
