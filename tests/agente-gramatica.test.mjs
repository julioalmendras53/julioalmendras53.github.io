import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function cargarAgente() {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const literal = html.split('window.dictionary = ')[1].split('// Ordena automáticamente')[0].trim();
  const ctx = vm.createContext({
    window: {},
    collatorEs: new Intl.Collator('es', { sensitivity: 'base', numeric: true }),
    dictionary: vm.runInNewContext('(' + literal + ')'),
    normalizeText: texto => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  });
  vm.runInContext(readFileSync(new URL('../js/agente.js', import.meta.url), 'utf8'), ctx);
  return ctx;
}

test('Las siete sugerencias y sus variantes llegan a la respuesta gramatical antes de los filtros generales', () => {
  const agente = cargarAgente();
  const casos = [
    ['¿Es sujeto el volumen en el volumen subio?', 'Los volúmenes subieron'],
    ['¿Por qué se dice vencer a un rival?', '«a» personal'],
    ['¿Cómo expreso igualdad en vez de «más alto que»?', 'tan alto como'],
    ['¿Criba es verbo o sustantivo?', 'presente de indicativo'],
    ['¿Por qué «atalos» lleva tilde?', 'esdrújula'],
    ['¿Dónde están las subordinadas en dijo que creia que estaba sentido?', 'de «creía» depende'],
    ['¿Cuáles son las palabras con dos categorías gramaticales?', 'categoría gramatical registrada']
  ];
  const ejemplos = agente.analizarPreguntaDiccionario('?').ejemplos.filter(p =>
    agente.buscarConsultaGramatical(agente.limpiarConsulta(p)));
  assert.equal(ejemplos.length, casos.length);
  for (const [indice, [variante, fragmento]] of casos.entries()) {
    const respuesta = agente.analizarPreguntaDiccionario(variante).respuesta;
    assert.ok(respuesta.includes(fragmento), variante);
    assert.equal(agente.analizarPreguntaDiccionario(ejemplos[indice]).respuesta, respuesta);
  }
  for (const consulta of ['¿Qué famosos aparecen en el video de Davo y Gastón?', '¿Cuántos verbos tienen video?', '¿Cuál es la familia de infinito?']) {
    assert.equal(agente.buscarConsultaGramatical(agente.limpiarConsulta(consulta)), undefined);
  }
});

test('El listado de categorías usa las acepciones y categorías distintas del diccionario cargado', () => {
  const agente = cargarAgente();
  const preguntar = () => agente.analizarPreguntaDiccionario('¿Qué entradas tienen acepciones de distintas categorías?');
  const antes = preguntar().palabras;
  for (const lema of ['semántica', 'abacalero', 'infinito']) assert.ok(antes.includes(lema));
  assert.ok(!antes.includes('criba'));
  agente.dictionary.nueva = { categorias: ['verbo', 'sustantivo'], definiciones: ['Una.', 'Otra.'] };
  assert.equal(preguntar().palabras.length, antes.length + 1);
  assert.ok(preguntar().palabras.includes('nueva'));
  agente.dictionary.nueva.categorias = ['verbo', 'verbo'];
  assert.ok(!preguntar().palabras.includes('nueva'));
  agente.dictionary.nueva = { categorias: ['verbo', 'sustantivo'], definicion: 'Una.' };
  assert.ok(!preguntar().palabras.includes('nueva'));
});
