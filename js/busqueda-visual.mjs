// El modelo solo recibe píxeles en este dispositivo. Las descargas son iguales para cualquier consulta.
const CDN_ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/';
const MEDIA = [0.48145466, 0.4578275, 0.40821073];
const DESVIACION = [0.26862954, 0.26130258, 0.27577711];
const referenciasNuevas = new Map();
let indicePendiente;
let motorPendiente;

function bytes(base64) {
  return Uint8Array.from(atob(base64), caracter => caracter.charCodeAt(0));
}

function normalizar(valores) {
  const norma = Math.sqrt(valores.reduce((total, valor) => total + valor * valor, 0));
  return Float32Array.from(valores, valor => valor / (norma || 1));
}

function leerVector(base64) {
  return normalizar(new Int8Array(bytes(base64).buffer));
}

export async function cargarIndice() {
  if (!indicePendiente) {
    indicePendiente = fetch(new URL('./datos/indice-visual.json?v=referencia-1', import.meta.url))
      .then(async respuesta => {
        if (!respuesta.ok) throw new Error('Índice visual no disponible');
        const indice = await respuesta.json();
        for (const ficha of Object.values(indice.imagenes)) {
          ficha.mini = bytes(ficha.mini);
          ficha.vector = leerVector(ficha.vector);
        }
        for (const [palabra, valor] of Object.entries(indice.etiquetas)) {
          indice.etiquetas[palabra] = leerVector(valor);
        }
        indice.contrastes = indice.contrastes.map(leerVector);
        return indice;
      }).catch(error => { indicePendiente = undefined; throw error; });
  }
  return indicePendiente;
}

function pixeles(imagen, lado, recortar) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = lado;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const {naturalWidth: ancho, naturalHeight: alto} = imagen;
  const w = recortar ? Math.min(ancho, alto) : ancho;
  const h = recortar ? w : alto;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(imagen, (ancho - w) / 2, (alto - h) / 2, w, h, 0, 0, lado, lado);
  return ctx.getImageData(0, 0, lado, lado).data;
}

export function miniatura(imagen) {
  return pixeles(imagen, 16, false).filter((_, i) => i % 4 !== 3);
}

function diferencia(a, b) {
  let suma = 0;
  for (let i = 0; i < a.length; i++) suma += Math.abs(a[i] - b[i]);
  return suma / (255 * a.length);
}

export async function prepararGrupos(entradas, indice, cargarImagen) {
  const grupos = [];
  for (const [palabra, rutas] of entradas) {
    const referencias = [];
    for (const src of rutas) {
      let ficha = indice.imagenes[src] || referenciasNuevas.get(src);
      if (!ficha) {
        // Incluye imágenes añadidas al diccionario después de generar el índice y las del usuario.
        try {
          ficha = {mini: miniatura(await cargarImagen(src))};
          referenciasNuevas.set(src, ficha);
        } catch { continue; }
      }
      referencias.push({src, ficha});
    }
    if (referencias.length) grupos.push({palabra, referencias});
  }
  return grupos;
}

export function posiblesCopias(consulta, grupos) {
  const cercanas = [];
  for (const {palabra, referencias} of grupos) {
    for (const {src, ficha} of referencias) {
      const distancia = diferencia(consulta, ficha.mini);
      if (distancia < 0.065) cercanas.push({palabra, src, distancia});
    }
  }
  return cercanas.sort((a, b) => a.distancia - b.distancia);
}

async function cargarRuntime() {
  if (!window.ort) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = CDN_ORT + 'ort.wasm.min.js';
      script.integrity = 'sha384-lnhjGvyMaYOq/J6RbsE04mKlPXx78XDuZ8CW7bOF2Po1EFpFy+OyQGuTwGwFz2CY';
      script.crossOrigin = 'anonymous';
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('Motor visual no disponible')); };
      document.head.append(script);
    });
  }
  const ort = window.ort;
  ort.env.wasm.wasmPaths = CDN_ORT;
  ort.env.wasm.numThreads = 1;
  return ort;
}

async function cargarMotor(url, informar) {
  const ort = await cargarRuntime();
  let cache, respuesta;
  try {
    cache = await window.caches.open('diccionario-clip-v1');
    respuesta = await cache.match(url);
  } catch { /* La búsqueda también funciona sin almacenamiento persistente. */ }
  if (!respuesta) {
    informar('Descargando el modelo visual (89 MB la primera vez)…');
    respuesta = await fetch(url);
    if (!respuesta.ok) throw new Error('El modelo visual no se pudo descargar');
    if (cache) {
      try { await cache.put(url, respuesta.clone()); } catch { /* Sin espacio: usar en memoria. */ }
    }
  }
  informar('Analizando el contenido de la foto…');
  try {
    const sesion = await ort.InferenceSession.create(await respuesta.arrayBuffer(), {executionProviders: ['wasm']});
    return {ort, sesion};
  } catch (error) {
    // Si la descarga quedó incompleta, el siguiente intento puede recuperarse.
    try { await cache?.delete(url); } catch { /* Caché opcional. */ }
    throw error;
  }
}

async function vectorDe(imagen, motor) {
  const lado = 224, plano = lado * lado;
  const rgba = pixeles(imagen, lado, true);
  const datos = new Float32Array(plano * 3);
  for (let c = 0; c < 3; c++) {
    for (let p = 0; p < plano; p++) {
      datos[c * plano + p] = (rgba[4 * p + c] / 255 - MEDIA[c]) / DESVIACION[c];
    }
  }
  const entrada = new motor.ort.Tensor('float32', datos, [1, 3, lado, lado]);
  try {
    const {image_embeds: salida} = await motor.sesion.run({pixel_values: entrada});
    try { return normalizar(salida.data); } finally { salida.dispose(); }
  } finally { entrada.dispose(); }
}

function coseno(a, b) {
  let suma = 0;
  for (let i = 0; i < a.length; i++) suma += a[i] * b[i];
  return suma;
}

export function clasificar(consulta, grupos, indice) {
  const opciones = [];
  for (const {palabra, referencias} of grupos) {
    const afinidades = referencias.filter(r => r.ficha.vector)
      .map(r => ({src: r.src, similitud: coseno(consulta, r.ficha.vector)}))
      .sort((a, b) => b.similitud - a.similitud);
    if (!afinidades.length) continue;
    const apoyo = afinidades.slice(0, 3);
    const media = apoyo.reduce((suma, foto) => suma + foto.similitud, 0) / apoyo.length;
    const visual = 0.65 * apoyo[0].similitud + 0.35 * media;
    const etiqueta = indice.etiquetas[palabra];
    opciones.push({palabra, src: apoyo[0].src, visual, texto: etiqueta ? coseno(consulta, etiqueta) : null});
  }

  // Una escena desconocida puede estar cerca de una foto por casualidad.
  // Comparamos también con palabras rivales y ejemplos sin entrada.
  const contraste = Math.max(-1, ...indice.contrastes.map(v => coseno(consulta, v)));
  const candidatas = [];
  for (const opcion of opciones) {
    const otras = opciones.filter(o => o !== opcion);
    const textoRival = Math.max(contraste, ...otras.map(o => o.texto ?? -1));
    const fotoRival = Math.max(-1, ...otras.map(o => o.visual));
    const {visual, texto} = opcion;
    const acuerdo = texto !== null && texto >= 0.238 && texto - textoRival >= 0.007 && visual >= 0.48;
    const parecidoFuerte = visual >= 0.80 && visual - fotoRival >= 0.035 &&
      (texto === null || (texto >= 0.225 && texto >= textoRival - 0.012));
    if (acuerdo || parecidoFuerte) {
      candidatas.push({...opcion, score: visual + 2 * (texto ?? 0.235)});
    }
  }
  candidatas.sort((a, b) => b.score - a.score);
  if (!candidatas.length || (candidatas[1] && candidatas[0].score - candidatas[1].score < 0.035)) return null;
  const {palabra, src} = candidatas[0];
  return {palabra, src};
}

export async function sugerir(imagen, grupos, indice, cargarImagen, informar) {
  if (!motorPendiente) {
    motorPendiente = cargarMotor(indice.modelo, informar)
      .catch(error => { motorPendiente = undefined; throw error; });
  }
  const motor = await motorPendiente;
  const consulta = await vectorDe(imagen, motor);
  for (const grupo of grupos) {
    for (const {src, ficha} of grupo.referencias) {
      if (ficha.vector) continue;
      try { ficha.vector = await vectorDe(await cargarImagen(src), motor); }
      catch { /* Se pueden comparar las demás referencias. */ }
    }
  }
  return clasificar(consulta, grupos, indice);
}
