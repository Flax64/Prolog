const fs = require('fs');
const path = require('path');

const archivoEntrada = path.join(__dirname, 'Proyecto Final Prolog.pl');
const archivoSalida = path.join(__dirname, 'Argumentos repetidos.txt');

function eliminarComentarios(texto) {
  let resultado = '';
  let i = 0;
  const len = texto.length;

  while (i < len) {
    const c = texto[i];
    const sig = texto[i + 1];

    // Comentario de bloque /* ... */
    if (c === '/' && sig === '*') {
      i += 2;
      while (i < len && !(texto[i] === '*' && texto[i + 1] === '/')) {
        if (texto[i] === '\n') resultado += '\n';
        i++;
      }
      if (i < len) i += 2;
      continue;
    }

    // Comentario de línea % ...
    if (c === '%') {
      while (i < len && texto[i] !== '\n') {
        i++;
      }
      continue;
    }

    // Preservar cadenas entre comillas simples o dobles
    if (c === "'" || c === '"') {
      const comilla = c;
      resultado += c;
      i++;
      while (i < len) {
        if (texto[i] === '\\' && i + 1 < len) {
          resultado += texto[i] + texto[i + 1];
          i += 2;
          continue;
        }
        resultado += texto[i];
        if (texto[i] === comilla) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    resultado += c;
    i++;
  }

  return resultado;
}

const contenido = fs.readFileSync(archivoEntrada, 'utf-8');
const contenidoSinComentarios = eliminarComentarios(contenido);
const lineas = contenidoSinComentarios.split(/\r?\n/);

let totalHechos = 0;
const conteoPredicados = new Map();
const conteoArgumentos = new Map();
const lineasNoReconocidas = [];

const regexHecho = /^([a-zA-Z0-9_]+)\((.+)\)\.$/;

lineas.forEach((lineaCruda, indice) => {
  const linea = lineaCruda.trim();
  if (!linea) return;

  const coincidencia = linea.match(regexHecho);
  if (!coincidencia) {
    lineasNoReconocidas.push({ numero: indice + 1, texto: linea });
    return;
  }

  const predicado = coincidencia[1];
  const argumentos = coincidencia[2]
    .split(',')
    .map((arg) => arg.trim())
    .filter(Boolean);

  // Contar argumentos siempre (incluyendo hechos de 1 solo argumento)
  for (const arg of argumentos) {
    conteoArgumentos.set(arg, (conteoArgumentos.get(arg) || 0) + 1);
  }

  // Ignorar hechos de 1 solo argumento en el conteo de hechos y predicados
  if (argumentos.length < 2) return;

  totalHechos++;
  conteoPredicados.set(predicado, (conteoPredicados.get(predicado) || 0) + 1);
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