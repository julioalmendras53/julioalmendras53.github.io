import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {cargarIndice, clasificar, clasificarPar, prepararGrupos, posiblesCopias} from '../js/busqueda-visual.mjs';

test('La búsqueda reconoce ejemplos reservados y conserva las copias exactas', async t => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const literal = html.split('window.dictionary = ')[1].split('// Ordena automáticamente')[0].trim();
  const entradas = Object.entries(vm.runInNewContext('(' + literal + ')')).map(([palabra, e]) =>
    [palabra, [...new Set([...(e.imagenes || []), e.imagen, ...(e.referenciasVisuales || [])].filter(Boolean))]]);
  const json = await readFile(new URL('../js/datos/indice-visual.json', import.meta.url), 'utf8');
  t.mock.method(globalThis, 'fetch', async () => new Response(json));
  const indice = await cargarIndice();
  for (const [palabra, rutas] of entradas) {
    for (const src of rutas) {
      assert.equal(indice.imagenes[src]?.vector.length, 512, `${palabra}: falta el vector de ${src}`);
      assert.equal(indice.imagenes[src]?.mini.length, 16 * 16 * 3, `${palabra}: falta la miniatura de ${src}`);
    }
  }
  assert.ok(indice.etiquetas.ballena);
  assert.equal(indice.etiquetas.lobo?.length, 512);
  const grupos = await prepararGrupos(entradas, indice, () => { throw new Error('Referencia sin indexar'); });
  const ronaldo = grupos.find(g => g.palabra === 'ronaldo');
  assert.equal(ronaldo.referencias.length, 10);
  const retratos = [indice.imagenes['images/messi-8.webp'].vector, indice.imagenes['images/ronaldo-5.webp'].vector];
  assert.deepEqual(clasificarPar(retratos, grupos, indice, null)?.map(r => r.palabra), ['messi', 'ronaldo']);
  assert.equal(clasificarPar([retratos[1], retratos[1]], grupos, indice, null), null);
  const fotosMessi = grupos.find(g => g.palabra === 'messi').referencias;
  for (const src of ['images/messi-8.webp', 'images/messi-9.webp']) {
    assert.ok(indice.imagenes[src]?.vector);
    const copia = posiblesCopias(indice.imagenes[src].mini, grupos)[0];
    assert.equal(copia.src, src);
    assert.ok(fotosMessi.some(r => r.src === copia.src));
  }
  for (const [palabra, archivo] of [['messi', 'messi-1.jpg'], ['ababol', 'ababol-1.jpg'], ['león', 'leon-1.jpg'],
    ['ballena', 'ballena-1.jpg'], ['ballena', 'ballena-2.jpg'],
    ['lobo', 'lobo-1.jpg'], ['lobo', 'lobo-2.jpg'], ['lobo', 'lobo-3.jpg']]) {
    const grupo = grupos.find(g => g.palabra === palabra);
    const muestra = grupo.referencias.find(r => r.src.split('?')[0].endsWith('/' + archivo));
    assert.equal(posiblesCopias(muestra.ficha.mini, grupos)[0].palabra, palabra);
    const sinMuestra = grupos.map(g => ({...g, referencias: g.referencias.filter(r => r !== muestra)}));
    const resultado = clasificar(muestra.ficha.vector, sinMuestra, indice);
    const afinidad = foto => foto.ficha.vector.reduce((s, v, i) => s + v * muestra.ficha.vector[i], 0);
    const rivales = grupo.referencias.filter(r => r !== muestra);
    const mejor = rivales.reduce((a, b) => afinidad(a) >= afinidad(b) ? a : b);
    assert.deepEqual(resultado, {palabra, src: mejor.src});
  }
});

test('Una foto igualmente próxima a dos entradas sin etiqueta queda sin sugerencia', () => {
  const vector = Float32Array.of(1, 0);
  const referencias = [{ficha: {vector}}];
  const grupos = ['uno', 'otro'].map(palabra => ({palabra, referencias}));
  assert.equal(clasificar(vector, grupos, {etiquetas: {}, contrastes: []}), null);
});
