import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {cargarIndice, clasificar, prepararGrupos, posiblesCopias} from '../js/busqueda-visual.mjs';

test('La búsqueda reconoce ejemplos reservados y conserva las copias exactas', async t => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const literal = html.split('window.dictionary = ')[1].split('// Ordena automáticamente')[0].trim();
  const entradas = Object.entries(vm.runInNewContext('(' + literal + ')')).map(([palabra, e]) =>
    [palabra, [...new Set([...(e.imagenes || []), e.imagen, ...(e.referenciasVisuales || [])].filter(Boolean))]]);
  const json = await readFile(new URL('../js/datos/indice-visual.json', import.meta.url), 'utf8');
  t.mock.method(globalThis, 'fetch', async () => new Response(json));
  const indice = await cargarIndice();
  const grupos = await prepararGrupos(entradas, indice, () => { throw new Error('Referencia sin indexar'); });
  for (const [palabra, archivo] of [['messi', 'messi-1.jpg'], ['ababol', 'ababol-1.jpg'], ['león', 'leon-1.jpg']]) {
    const grupo = grupos.find(g => g.palabra === palabra);
    const muestra = grupo.referencias.find(r => r.src.split('?')[0].endsWith('/' + archivo));
    assert.equal(posiblesCopias(muestra.ficha.mini, grupos)[0].palabra, palabra);
    const sinMuestra = grupos.map(g => ({...g, referencias: g.referencias.filter(r => r !== muestra)}));
    assert.equal(clasificar(muestra.ficha.vector, sinMuestra, indice), palabra);
  }
});

test('Una foto igualmente próxima a dos entradas sin etiqueta queda sin sugerencia', () => {
  const vector = Float32Array.of(1, 0);
  const referencias = [{ficha: {vector}}];
  const grupos = ['uno', 'otro'].map(palabra => ({palabra, referencias}));
  assert.equal(clasificar(vector, grupos, {etiquetas: {}, contrastes: []}), null);
});
