const fs = require('fs');
const path = require('path');

const archivoEntrada = path.join(__dirname, 'Proyecto Final Prolog.pl');
const archivoSalida = path.join(__dirname, 'Argumentos repetidos.txt');

const contenido = fs.readFileSync(archivoEntrada, 'utf-8');
const lineas = contenido.split(/\r?\n/);

let totalHechos = 0;
const conteoPredicados = new Map();
const conteoArgumentos = new Map();
const lineasNoReconocidas = [];

const regexHecho = /^([a-zA-Z0-9_]+)\((.+)\)\.(?:\s*%.*)?$/;

lineas.forEach((lineaCruda, indice) => {
  const linea = lineaCruda.trim();
  if (!linea || linea.startsWith('%')) return;

  const coincidencia = linea.match(regexHecho);
  if (!coincidencia) {
    lineasNoReconocidas.push({ numero: indice + 1, texto: linea });
    return;
  }

  totalHechos++;
  const predicado = coincidencia[1];
  const argumentos = coincidencia[2].split(',').map((arg) => arg.trim());

  conteoPredicados.set(predicado, (conteoPredicados.get(predicado) || 0) + 1);

  for (const arg of argumentos) {
    if (!arg) continue;
    conteoArgumentos.set(arg, (conteoArgumentos.get(arg) || 0) + 1);
  }
});

const ordenarDesc = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]);

const predicadosOrdenados = [...conteoPredicados.entries()].sort(ordenarDesc);
const argumentosRepetidos = [...conteoArgumentos.entries()]
  .filter(([, cantidad]) => cantidad > 1)
  .sort(ordenarDesc);

const salida = [
  `Total de hechos: ${totalHechos}`,
  '',
  `Predicados (${predicadosOrdenados.length}):`,
  ...predicadosOrdenados.map(([pred, cant]) => `${pred} - ${cant}`),
  '',
  `Argumentos repetidos (${argumentosRepetidos.length}):`,
  ...argumentosRepetidos.map(([arg, cant]) => `${arg} - ${cant}`),
  '',
].join('\n');

fs.writeFileSync(archivoSalida, salida, 'utf-8');

console.log(`Total de hechos: ${totalHechos}`);
console.log(`Predicados distintos: ${predicadosOrdenados.length}`);
console.log(`Argumentos repetidos: ${argumentosRepetidos.length}`);
console.log(`Archivo actualizado: ${archivoSalida}`);

if (lineasNoReconocidas.length > 0) {
  console.warn('\nAdvertencia - Líneas no reconocidas como hechos:');
  for (const l of lineasNoReconocidas) {
    console.warn(`  Línea ${l.numero}: ${l.texto}`);
  }
}
