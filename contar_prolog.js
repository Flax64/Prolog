const fs = require('fs');
const path = require('path');

const METAS = {
  hechos: 2300,
  clausulas: 150,
  preguntasGenerales: 100,
  preguntasEspecificas: 100,
  limiteArgumentoRepetido: 40,
};

/**
 * Normaliza texto eliminando diacríticos y pasando a minúsculas para comparaciones de encabezados.
 */
function normalizarEtiqueta(texto) {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Elimina comentarios /* ... * / y % ... conservando exactamente los saltos de línea
 * y preservando cadenas/átomos entre comillas simples o dobles.
 */
function eliminarComentariosPreservandoLineas(texto) {
  let resultado = '';
  let i = 0;
  const len = texto.length;

  while (i < len) {
    const c = texto[i];
    const sig = texto[i + 1];

    // Comentario de bloque /* ... */
    if (c === '/' && sig === '*') {
      resultado += '  ';
      i += 2;
      while (i < len && !(texto[i] === '*' && texto[i + 1] === '/')) {
        resultado += texto[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < len) {
        resultado += '  ';
        i += 2;
      }
      continue;
    }

    // Comentario de línea % ...
    if (c === '%') {
      while (i < len && texto[i] !== '\n') {
        resultado += ' ';
        i++;
      }
      continue;
    }

    // Cadenas/átomos entre comillas simples o dobles (incluye '' y \' en Prolog)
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
        if (texto[i] === comilla && texto[i + 1] === comilla) {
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

/**
 * Avanza un carácter considerando comillas y escapes; devuelve el nuevo índice y estado de comilla.
 */
function consumirCaracterProlog(texto, i, comillaActual) {
  const c = texto[i];
  if (comillaActual) {
    if (c === '\\' && i + 1 < texto.length) return { next: i + 2, comilla: comillaActual };
    if (c === comillaActual && texto[i + 1] === comillaActual) {
      return { next: i + 2, comilla: comillaActual };
    }
    if (c === comillaActual) return { next: i + 1, comilla: null };
    return { next: i + 1, comilla: comillaActual };
  }
  if (c === "'" || c === '"') return { next: i + 1, comilla: c };
  return { next: i + 1, comilla: null };
}

/**
 * Divide `texto` por `operador` (ej. ',' o ':-') únicamente en profundidad 0 y fuera de comillas.
 */
function dividirNivelSuperior(texto, operador) {
  const partes = [];
  let inicio = 0;
  let i = 0;
  let profParen = 0;
  let profCorch = 0;
  let profLlave = 0;
  let comilla = null;

  while (i < texto.length) {
    const c = texto[i];
    if (comilla || c === "'" || c === '"') {
      const res = consumirCaracterProlog(texto, i, comilla);
      i = res.next;
      comilla = res.comilla;
      continue;
    }

    if (c === '(') profParen++;
    else if (c === ')') profParen = Math.max(0, profParen - 1);
    else if (c === '[') profCorch++;
    else if (c === ']') profCorch = Math.max(0, profCorch - 1);
    else if (c === '{') profLlave++;
    else if (c === '}') profLlave = Math.max(0, profLlave - 1);

    if (
      profParen === 0 &&
      profCorch === 0 &&
      profLlave === 0 &&
      texto.startsWith(operador, i)
    ) {
      partes.push(texto.slice(inicio, i).trim());
      i += operador.length;
      inicio = i;
      continue;
    }

    i++;
  }

  partes.push(texto.slice(inicio).trim());
  return partes;
}

/**
 * Determina si un término Prolog representa una variable (inicia con mayúscula o '_')
 * o una cadena vacía, omitiendo átomos entrecomillados.
 */
function esVariableProlog(termino) {
  const s = (termino || '').trim();
  if (!s) return true;

  if (
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2) ||
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2)
  ) {
    return false;
  }

  return /^[A-ZÁÉÍÓÚÜÑ_]/.test(s) || /^[A-ZÁÉÍÓÚÜÑ_]+$/.test(s);
}

/**
 * Extrae los elementos de una expresión o lista omitiendo variables Prolog
 * y descendiendo en términos compuestos o listas anidadas.
 */
function procesarArgumentoProlog(arg, argumentos) {
  const limpio = arg.trim();
  if (!limpio) return;

  const entreComillas =
    (limpio.startsWith("'") && limpio.endsWith("'") && limpio.length >= 2) ||
    (limpio.startsWith('"') && limpio.endsWith('"') && limpio.length >= 2);

  if (!entreComillas && limpio.startsWith('[') && limpio.endsWith(']')) {
    const contenidoLista = limpio.slice(1, -1).trim();
    if (!contenidoLista) return;
    const partesCola = dividirNivelSuperior(contenidoLista, '|');
    for (const parte of partesCola) {
      for (const elem of dividirNivelSuperior(parte, ',').filter(Boolean)) {
        procesarArgumentoProlog(elem, argumentos);
      }
    }
    return;
  }

  if (!entreComillas && limpio.includes('(')) {
    argumentos.push(...extraerArgumentosDeExpresion(limpio));
    return;
  }

  if (!esVariableProlog(limpio)) {
    argumentos.push(limpio);
  }
}

/**
 * Extrae todos los argumentos (átomos y constantes, omitiendo variables) de cualquier expresión Prolog
 * (hechos, cabezas y cuerpos de reglas, consultas, directivas y términos anidados).
 */
function extraerArgumentosDeExpresion(texto) {
  const argumentos = [];
  let i = 0;
  let comilla = null;

  while (i < texto.length) {
    const c = texto[i];

    if (comilla || c === "'" || c === '"') {
      const res = consumirCaracterProlog(texto, i, comilla);
      i = res.next;
      comilla = res.comilla;
      continue;
    }

    // Detectar inicio de término compuesto: predicado(...)
    if (/[a-z]/.test(c) && (i === 0 || !/[a-zA-Z0-9_]/.test(texto[i - 1]))) {
      let j = i;
      while (j < texto.length && /[a-zA-Z0-9_]/.test(texto[j])) {
        j++;
      }

      if (texto[j] === '(') {
        let prof = 1;
        let k = j + 1;
        let comillaInterna = null;

        while (k < texto.length && prof > 0) {
          const ch = texto[k];
          if (comillaInterna || ch === "'" || ch === '"') {
            const res = consumirCaracterProlog(texto, k, comillaInterna);
            k = res.next;
            comillaInterna = res.comilla;
            continue;
          }
          if (ch === '(' || ch === '[' || ch === '{') prof++;
          else if (ch === ')' || ch === ']' || ch === '}') prof--;
          k++;
        }

        if (prof === 0) {
          const interior = texto.slice(j + 1, k - 1);
          const args = dividirNivelSuperior(interior, ',').filter(Boolean);
          for (const arg of args) {
            procesarArgumentoProlog(arg, argumentos);
          }
          i = k;
          continue;
        }
      }

      i = j;
      continue;
    }

    i++;
  }

  return argumentos;
}

/**
 * Extrae sentencias Prolog terminadas en '.' en profundidad 0 (soporta una o varias líneas).
 */
function extraerSentenciasProlog(textoSinComentarios) {
  const sentencias = [];
  const noReconocidas = [];

  let i = 0;
  let lineaActual = 1;
  let lineaInicio = null;
  let inicioSentencia = 0;
  let profParen = 0;
  let profCorch = 0;
  let profLlave = 0;
  let comilla = null;

  const contarSaltos = (str) => {
    let n = 0;
    for (let k = 0; k < str.length; k++) if (str[k] === '\n') n++;
    return n;
  };

  while (i < textoSinComentarios.length) {
    const c = textoSinComentarios[i];

    if (lineaInicio === null) {
      if (/\s/.test(c)) {
        if (c === '\n') lineaActual++;
        i++;
        continue;
      }
      lineaInicio = lineaActual;
      inicioSentencia = i;
    }

    if (comilla || c === "'" || c === '"') {
      const res = consumirCaracterProlog(textoSinComentarios, i, comilla);
      lineaActual += contarSaltos(textoSinComentarios.slice(i, res.next));
      i = res.next;
      comilla = res.comilla;
      continue;
    }

    if (c === '(') profParen++;
    else if (c === ')') profParen--;
    else if (c === '[') profCorch++;
    else if (c === ']') profCorch--;
    else if (c === '{') profLlave++;
    else if (c === '}') profLlave--;

    if (
      c === '.' &&
      profParen === 0 &&
      profCorch === 0 &&
      profLlave === 0
    ) {
      const sig = textoSinComentarios[i + 1];
      const esFinSentencia = sig === undefined || /\s/.test(sig);
      if (esFinSentencia) {
        const textoSentencia = textoSinComentarios.slice(inicioSentencia, i + 1).trim();
        sentencias.push({ linea: lineaInicio, texto: textoSentencia });
        lineaInicio = null;
        i++;
        continue;
      }
    }

    if (c === '\n') lineaActual++;
    i++;
  }

  if (lineaInicio !== null) {
    const remanente = textoSinComentarios.slice(inicioSentencia).trim();
    if (remanente) {
      noReconocidas.push({ linea: lineaInicio, texto: remanente });
    }
  }

  return { sentencias, noReconocidas };
}

/**
 * Verifica que un término (sin punto final) sea `predicado(arg1, ..., argN)` o átomo simple.
 */
function parsearTermino(terminoSinPunto) {
  const s = terminoSinPunto.trim();
  if (!s) return null;

  // Término de aridad 0
  if (/^[a-z][a-zA-Z0-9_]*$/.test(s)) {
    return { predicado: s, argumentos: [], aridad: 0 };
  }

  const m = s.match(/^([a-z][a-zA-Z0-9_]*)\(([\s\S]*)\)$/);
  if (!m) return null;

  const predicado = m[1];
  const interior = m[2];

  // Verificar que el '(' después del predicado se cierra exactamente al final de `s`
  let prof = 0;
  let comilla = null;
  for (let i = predicado.length; i < s.length; i++) {
    const c = s[i];
    if (comilla || c === "'" || c === '"') {
      const res = consumirCaracterProlog(s, i, comilla);
      i = res.next - 1;
      comilla = res.comilla;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') prof++;
    else if (c === ')' || c === ']' || c === '}') prof--;
    if (prof === 0 && i < s.length - 1) {
      // Cerró antes del final: probablemente conjunción o expresión mal formada
      return null;
    }
  }
  if (prof !== 0) return null;

  const argumentos = dividirNivelSuperior(interior, ',').filter(Boolean);
  if (argumentos.length === 0) return null;

  return { predicado, argumentos, aridad: argumentos.length };
}

/**
 * Normaliza espacios fuera de comillas para detectar duplicados exactos aunque cambie indentación.
 */
function normalizarSentenciaProlog(texto) {
  let out = '';
  let i = 0;
  let comilla = null;
  while (i < texto.length) {
    const c = texto[i];
    if (comilla || c === "'" || c === '"') {
      const res = consumirCaracterProlog(texto, i, comilla);
      out += texto.slice(i, res.next);
      i = res.next;
      comilla = res.comilla;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/**
 * Detecta si una línea define un encabezado de sección de preguntas generales o específicas.
 */
function detectarSeccionPregunta(linea, esArchivoProlog) {
  const norm = normalizarEtiqueta(linea.trim());
  if (!norm || norm.includes('?-')) return null;

  // Ignorar títulos globales que mencionan ambos tipos a la vez
  if (norm.includes('general') && norm.includes('especific')) return null;

  const pareceEncabezado = esArchivoProlog
    ? norm.includes('/*') || norm.startsWith('%')
    : /^(#{1,6}\s+|={3,}|-{3,}|\[|\*\*|preguntas\b|consultas\b)/.test(norm);

  if (!pareceEncabezado) return null;

  if (/\b(preguntas?|consultas?)\s+generales?\b/.test(norm)) return 'general';
  if (/\b(preguntas?|consultas?)\s+especificas?\b/.test(norm)) return 'especifica';

  if (
    esArchivoProlog &&
    /^\/\*+\s*(hechos|clausulas|reglas|sagas|juegos|consolas|inventario|exclusivos|precuelas)\b/.test(
      norm
    )
  ) {
    return 'ninguna';
  }
  return null;
}

/**
 * Verifica si una expresión (sin `?-` ni punto final) es una consulta Prolog válida.
 */
function esConsultaPrologValida(cuerpo) {
  const s = (cuerpo || '').trim();
  if (!s || s.includes('...')) return false;
  if (dividirNivelSuperior(s, ':-').length > 1) return false;

  const operadoresInfijos = ['=:=', '=\\=', '\\==', '=<', '>=', '==', '\\=', '<', '>', '='];
  let tienePredicado = false;

  const validarOperacionInfija = (expr) => {
    for (const op of operadoresInfijos) {
      const partes = dividirNivelSuperior(expr, op);
      if (partes.length === 2 && partes[0] && partes[1]) {
        return true;
      }
    }
    const partesIs = dividirNivelSuperior(expr, ' is ');
    if (partesIs.length === 2 && partesIs[0] && partesIs[1]) {
      return true;
    }
    return false;
  };

  const tieneEnvolturaParentesis = (expr) => {
    if (!expr.startsWith('(') || !expr.endsWith(')')) return false;
    let prof = 0;
    let comilla = null;
    for (let i = 0; i < expr.length; i++) {
      const c = expr[i];
      if (comilla || c === "'" || c === '"') {
        const res = consumirCaracterProlog(expr, i, comilla);
        i = res.next - 1;
        comilla = res.comilla;
        continue;
      }
      if (c === '(' || c === '[' || c === '{') prof++;
      else if (c === ')' || c === ']' || c === '}') prof--;
      if (prof === 0 && i < expr.length - 1) return false;
    }
    return prof === 0;
  };

  const validarGrupo = (grupo) => {
    const disyunciones = dividirNivelSuperior(grupo, ';');
    if (disyunciones.some((d) => !d)) return false;

    for (const disy of disyunciones) {
      const conjunciones = dividirNivelSuperior(disy, ',');
      if (conjunciones.some((c) => !c)) return false;

      for (const conj of conjunciones) {
        if (!validarMeta(conj)) return false;
      }
    }
    return true;
  };

  const validarMeta = (metaRaw) => {
    let m = metaRaw.trim();
    if (!m) return false;
    while (/^\\\+\s*/.test(m)) {
      m = m.replace(/^\\\+\s*/, '').trim();
    }
    if (!m) return false;

    if (tieneEnvolturaParentesis(m)) {
      return validarGrupo(m.slice(1, -1));
    }

    if (parsearTermino(m)) {
      tienePredicado = true;
      return true;
    }

    return validarOperacionInfija(m);
  };

  return validarGrupo(s) && tienePredicado;
}

/**
 * Analiza estado de comentario de bloque al recorrer un archivo `.pl` línea por línea.
 */
function estadoComentarioLineaPl(linea, enComentarioBloque) {
  let enBloque = enComentarioBloque;
  let tieneComentario = enComentarioBloque;
  let comilla = null;
  let i = 0;

  while (i < linea.length) {
    const c = linea[i];
    const sig = linea[i + 1];

    if (enBloque) {
      if (c === '*' && sig === '/') {
        enBloque = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    if (comilla || c === "'" || c === '"') {
      const res = consumirCaracterProlog(linea, i, comilla);
      i = res.next;
      comilla = res.comilla;
      continue;
    }

    if (c === '/' && sig === '*') {
      tieneComentario = true;
      enBloque = true;
      i += 2;
      continue;
    }

    if (c === '%') {
      tieneComentario = true;
      break;
    }

    i++;
  }

  return { estabaEnComentario: tieneComentario, enComentarioBloque: enBloque };
}

/**
 * Detecta preguntas generales y específicas dentro de `Proyecto Final Prolog.pl` (comentadas o activas)
 * y en archivos dedicados `Preguntas*.*` o `Consultas*.*` de la raíz del proyecto.
 */
function contarPreguntas(contenidoPl, directorioRaiz, archivoPlNombre) {
  const fuentes = [{ archivo: archivoPlNombre, texto: contenidoPl, esPl: true }];

  if (fs.existsSync(directorioRaiz)) {
    const entradas = fs.readdirSync(directorioRaiz, { withFileTypes: true });
    for (const ent of entradas) {
      if (!ent.isFile()) continue;
      if (ent.name === archivoPlNombre) continue;
      if (/^(preguntas|consultas)\b.*\.(md|txt|pl)$/i.test(ent.name)) {
        const ruta = path.join(directorioRaiz, ent.name);
        fuentes.push({
          archivo: ent.name,
          texto: fs.readFileSync(ruta, 'utf-8'),
          esPl: ent.name.toLowerCase().endsWith('.pl'),
        });
      }
    }
  }

  const crearRegistro = () => ({
    conSigno: [],
    consultas: [],
    numeradas: [],
    fuentes: new Set(),
  });

  const registro = {
    general: crearRegistro(),
    especifica: crearRegistro(),
  };

  const limpiarPrefijoLinea = (linea, esPl) => {
    let s = linea.trim();
    if (esPl) {
      s = s.replace(/^\/\*+\s*/, '').replace(/\*+\/\s*$/, '').replace(/^%+\s*/, '');
    }
    return s.trim();
  };

  for (const fuente of fuentes) {
    const lineas = fuente.texto.split(/\r?\n/);
    let seccion = null;
    let tipoUltimaPregunta = null;
    let enComentarioBloque = false;

    lineas.forEach((lineaCruda, idx) => {
      const numLinea = idx + 1;
      let estabaEnComentario = true;
      if (fuente.esPl) {
        const estado = estadoComentarioLineaPl(lineaCruda, enComentarioBloque);
        estabaEnComentario = estado.estabaEnComentario;
        enComentarioBloque = estado.enComentarioBloque;
      }

      const nuevaSeccion = detectarSeccionPregunta(lineaCruda, fuente.esPl);
      if (nuevaSeccion === 'ninguna') {
        seccion = null;
        tipoUltimaPregunta = null;
        return;
      }
      if (nuevaSeccion) {
        seccion = nuevaSeccion;
        tipoUltimaPregunta = null;
        return;
      }

      const limpia = limpiarPrefijoLinea(lineaCruda, fuente.esPl);
      if (!limpia || limpia === '*/' || limpia.startsWith('```')) return;

      // Etiqueta explícita al final (`? E` o `? G` en mayúscula) o por línea (`[GENERAL]` / `[ESPECIFICA]`)
      const matchSufijo = limpia.match(/\?\s*([EG])\s*$/);
      const normLinea = normalizarEtiqueta(lineaCruda);
      let tipoEfectivo = seccion;
      if (matchSufijo) {
        tipoEfectivo = matchSufijo[1] === 'E' ? 'especifica' : 'general';
      } else if (/\[general(es)?\]/.test(normLinea)) {
        tipoEfectivo = 'general';
      } else if (/\[especifica(s)?\]/.test(normLinea)) {
        tipoEfectivo = 'especifica';
      }

      // Preguntas que inician con `¿`
      if (limpia.startsWith('¿')) {
        if (!tipoEfectivo) return;
        const textoSinSufijo = limpia.replace(/\?\s*[EG]\s*$/, '?').trim();
        registro[tipoEfectivo].conSigno.push({
          archivo: fuente.archivo,
          linea: numLinea,
          norm: normalizarEtiqueta(textoSinSufijo).replace(/\s+/g, ' '),
          texto: limpia,
        });
        registro[tipoEfectivo].fuentes.add(fuente.archivo);
        tipoUltimaPregunta = tipoEfectivo;
        return;
      }

      const tipoParaConsulta = tipoEfectivo || tipoUltimaPregunta;
      if (!tipoParaConsulta) return;

      // Buscar consultas Prolog `?- ... .` (evitando placeholders como `?- ... .`)
      const regexConsultas = /\?-\s*([^`]+?)\.(?=\s|`|\*\/|%|$)/g;
      let match;
      let encontroConsultaEnLinea = false;
      while ((match = regexConsultas.exec(limpia)) !== null) {
        const cuerpo = match[1].trim();
        if (!cuerpo || !/[a-zA-Z]/.test(cuerpo) || cuerpo.includes('...')) continue;
        encontroConsultaEnLinea = true;
        registro[tipoParaConsulta].consultas.push({
          archivo: fuente.archivo,
          linea: numLinea,
          norm: normalizarSentenciaProlog(cuerpo),
          texto: `?- ${cuerpo}.`,
        });
        registro[tipoParaConsulta].fuentes.add(fuente.archivo);
      }

      // Consultas Prolog sin prefijo `?-` dentro de secciones comentadas de preguntas o archivos externos
      if (
        !encontroConsultaEnLinea &&
        (!fuente.esPl || estabaEnComentario) &&
        !limpia.startsWith('--') &&
        !limpia.startsWith('#') &&
        !limpia.startsWith("'") &&
        limpia.endsWith('.')
      ) {
        const cuerpo = limpia.slice(0, -1).trim();
        if (esConsultaPrologValida(cuerpo)) {
          encontroConsultaEnLinea = true;
          registro[tipoParaConsulta].consultas.push({
            archivo: fuente.archivo,
            linea: numLinea,
            norm: normalizarSentenciaProlog(cuerpo),
            texto: limpia,
          });
          registro[tipoParaConsulta].fuentes.add(fuente.archivo);
        }
      }

      // Respaldo: ítems numerados si el usuario escribe preguntas en texto antes de poner el ?-
      if (
        !encontroConsultaEnLinea &&
        /^(?:\*\*)?\d+[.)\-]+\s+/.test(limpia)
      ) {
        registro[tipoParaConsulta].numeradas.push({
          archivo: fuente.archivo,
          linea: numLinea,
          texto: limpia,
        });
        registro[tipoParaConsulta].fuentes.add(fuente.archivo);
      }
    });
  }

  const agruparDuplicados = (items) => {
    const mapa = new Map();
    for (const item of items) {
      if (!mapa.has(item.norm)) mapa.set(item.norm, []);
      mapa.get(item.norm).push(item);
    }
    return [...mapa.values()].filter((lista) => lista.length > 1);
  };

  const agruparDuplicadosEntreSecciones = (itemsGeneral, itemsEspecifica) => {
    const mapa = new Map();
    for (const item of itemsGeneral) {
      if (!mapa.has(item.norm)) mapa.set(item.norm, []);
      mapa.get(item.norm).push({ ...item, tipo: 'general' });
    }
    for (const item of itemsEspecifica) {
      if (!mapa.has(item.norm)) mapa.set(item.norm, []);
      mapa.get(item.norm).push({ ...item, tipo: 'específica' });
    }
    return [...mapa.values()].filter((lista) => {
      const tipos = new Set(lista.map((x) => x.tipo));
      return lista.length > 1 && tipos.size > 1;
    });
  };

  const resumir = (reg) => {
    const totalConSigno = reg.conSigno.length;
    const totalConsultas = reg.consultas.length;
    const totalNumeradas = reg.numeradas.length;
    // Prioridad: preguntas con ¿ -> consultas ?- -> texto numerado
    const total =
      totalConSigno > 0
        ? totalConSigno
        : totalConsultas > 0
          ? totalConsultas
          : totalNumeradas;

    const repetidas = agruparDuplicados(reg.conSigno);
    const consultasRepetidas = agruparDuplicados(reg.consultas);

    return {
      total,
      totalConsultas,
      totalNumeradas,
      repetidas,
      consultasRepetidas,
      fuentes: [...reg.fuentes],
    };
  };

  return {
    general: resumir(registro.general),
    especifica: resumir(registro.especifica),
    preguntasRepetidasEntreSecciones: agruparDuplicadosEntreSecciones(
      registro.general.conSigno,
      registro.especifica.conSigno
    ),
    consultasRepetidasEntreSecciones: agruparDuplicadosEntreSecciones(
      registro.general.consultas,
      registro.especifica.consultas
    ),
  };
}

/**
 * Analiza la base de conocimientos Prolog y archivos de preguntas, y opcionalmente escribe el reporte.
 */
function analizarProyecto(directorioRaiz = __dirname, opciones = {}) {
  const nombrePl = opciones.nombrePl || 'Proyecto Final Prolog.pl';
  const nombreSalida = opciones.nombreSalida || 'Argumentos repetidos.txt';
  const escribirArchivo = opciones.escribirArchivo !== false;

  const archivoEntrada = path.join(directorioRaiz, nombrePl);
  const archivoSalida = path.join(directorioRaiz, nombreSalida);

  const contenido = fs.readFileSync(archivoEntrada, 'utf-8');
  const contenidoSinComentarios = eliminarComentariosPreservandoLineas(contenido);
  const { sentencias, noReconocidas } = extraerSentenciasProlog(contenidoSinComentarios);

  let totalHechos = 0;
  let hechos2OMasArgs = 0;
  let hechos1Arg = 0;
  let hechos0Args = 0;
  const hechosPorAridad = new Map();
  const conteoArgumentos = new Map();
  const ocurrenciasHechos = new Map();

  let totalClausulasHorn = 0;
  const clausulasPorAridad = new Map();
  const ocurrenciasClausulas = new Map();

  let totalConsultasEnPl = 0;
  const lineasNoReconocidas = [...noReconocidas];

  const registrarArgumentos = (expresion) => {
    const args = extraerArgumentosDeExpresion(expresion);
    for (const arg of args) {
      conteoArgumentos.set(arg, (conteoArgumentos.get(arg) || 0) + 1);
    }
  };

  for (const sent of sentencias) {
    const sinPunto = sent.texto.slice(0, -1).trim();
    if (!sinPunto) continue;

    // Consulta en el código (?- ...)
    if (sinPunto.startsWith('?-')) {
      totalConsultasEnPl++;
      registrarArgumentos(sinPunto.slice(2));
      continue;
    }

    const partesImplicacion = dividirNivelSuperior(sinPunto, ':-');

    if (partesImplicacion.length === 1) {
      // Es un hecho
      const hecho = parsearTermino(sinPunto);
      if (!hecho) {
        lineasNoReconocidas.push({ linea: sent.linea, texto: sent.texto });
        continue;
      }

      totalHechos++;
      if (hecho.aridad >= 2) hechos2OMasArgs++;
      else if (hecho.aridad === 1) hechos1Arg++;
      else hechos0Args++;

      hechosPorAridad.set(hecho.aridad, (hechosPorAridad.get(hecho.aridad) || 0) + 1);
      registrarArgumentos(sinPunto);

      const norm = normalizarSentenciaProlog(sent.texto);
      if (!ocurrenciasHechos.has(norm)) ocurrenciasHechos.set(norm, []);
      ocurrenciasHechos.get(norm).push({ linea: sent.linea, texto: sent.texto });
      continue;
    }

    // Directiva (:- encoding(utf8).)
    if (partesImplicacion[0] === '') {
      registrarArgumentos(partesImplicacion.slice(1).join(':-'));
      continue;
    }

    // Cláusula de Horn (Cabeza :- Cuerpo.)
    if (partesImplicacion.length === 2) {
      const cabezaStr = partesImplicacion[0];
      const cuerpoStr = partesImplicacion[1];
      const cabeza = parsearTermino(cabezaStr);
      if (!cabeza || !cuerpoStr) {
        lineasNoReconocidas.push({ linea: sent.linea, texto: sent.texto });
        continue;
      }

      totalClausulasHorn++;
      clausulasPorAridad.set(cabeza.aridad, (clausulasPorAridad.get(cabeza.aridad) || 0) + 1);
      registrarArgumentos(cabezaStr);
      registrarArgumentos(cuerpoStr);

      const norm = normalizarSentenciaProlog(sent.texto);
      if (!ocurrenciasClausulas.has(norm)) ocurrenciasClausulas.set(norm, []);
      ocurrenciasClausulas.get(norm).push({ linea: sent.linea, texto: sent.texto });
      continue;
    }

    lineasNoReconocidas.push({ linea: sent.linea, texto: sent.texto });
  }

  const ordenarDesc = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]);
  const ordenarPorAridad = (mapa) =>
    [...mapa.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([aridad, cant]) => `${aridad} arg(s): ${cant}`)
      .join(' | ');

  const argumentosRepetidos = [...conteoArgumentos.entries()]
    .filter(([, cant]) => cant > 1)
    .sort(ordenarDesc);
  const argumentosSobreLimite = argumentosRepetidos.filter(
    ([, cant]) => cant >= METAS.limiteArgumentoRepetido
  );

  const hechosRepetidos = [...ocurrenciasHechos.values()].filter((lista) => lista.length > 1);
  const clausulasRepetidas = [...ocurrenciasClausulas.values()].filter((lista) => lista.length > 1);

  const preguntas = contarPreguntas(contenido, directorioRaiz, nombrePl);

  const formatearArgumentosAgrupados = (lista) => {
    const lineas = [];
    let cantidadAnterior = null;
    for (const [arg, cant] of lista) {
      if (cantidadAnterior !== null && cant !== cantidadAnterior) {
        lineas.push('');
      }
      lineas.push(`${arg} - ${cant}`);
      cantidadAnterior = cant;
    }
    return lineas;
  };

  const bloquesSalida = [
    'RESUMEN DEL PROYECTO PROLOG (UNIDAD 4)',
    `Total de hechos (todos): ${totalHechos} / ${METAS.hechos}`,
    `  - Hechos de 2 o más argumentos: ${hechos2OMasArgs} / ${METAS.hechos}`,
    `  - Hechos de 1 argumento: ${hechos1Arg}${hechos0Args > 0 ? ` | De 0 argumentos: ${hechos0Args}` : ''}`,
    `  - Distribución por argumentos (hechos): ${ordenarPorAridad(hechosPorAridad) || 'ninguno'}`,
    `  - Hechos repetidos exactos: ${hechosRepetidos.length}`,
    `Total de cláusulas de Horn: ${totalClausulasHorn} / ${METAS.clausulas}`,
    `  - Cláusulas repetidas exactas: ${clausulasRepetidas.length}`,
    `Preguntas generales: ${preguntas.general.total} / ${METAS.preguntasGenerales} (consultas Prolog: ${preguntas.general.totalConsultas}, repetidas: ${preguntas.general.repetidas.length}, consultas repetidas: ${preguntas.general.consultasRepetidas.length}${preguntas.general.fuentes.length > 0 ? `, fuentes: ${preguntas.general.fuentes.join(', ')}` : ''})`,
    `Preguntas específicas: ${preguntas.especifica.total} / ${METAS.preguntasEspecificas} (consultas Prolog: ${preguntas.especifica.totalConsultas}, repetidas: ${preguntas.especifica.repetidas.length}, consultas repetidas: ${preguntas.especifica.consultasRepetidas.length}${preguntas.especifica.fuentes.length > 0 ? `, fuentes: ${preguntas.especifica.fuentes.join(', ')}` : ''})`,
    `Argumentos en umbral de riesgo (>= ${METAS.limiteArgumentoRepetido} repeticiones): ${argumentosSobreLimite.length}`,
    ...(totalConsultasEnPl > 0 ? [`Consultas (?- ...) detectadas en código: ${totalConsultasEnPl}`] : []),
  ];

  // Detalle de alertas solo si existe algún problema que corregir
  const alertas = [];
  if (hechosRepetidos.length > 0) {
    alertas.push(`Hechos repetidos exactos (${hechosRepetidos.length}):`);
    for (const grupo of hechosRepetidos) {
      alertas.push(
        `  [x${grupo.length}] Líneas ${grupo.map((g) => g.linea).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (clausulasRepetidas.length > 0) {
    alertas.push(`Cláusulas de Horn repetidas exactas (${clausulasRepetidas.length}):`);
    for (const grupo of clausulasRepetidas) {
      alertas.push(
        `  [x${grupo.length}] Líneas ${grupo.map((g) => g.linea).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (preguntas.general.repetidas.length > 0) {
    alertas.push(`Preguntas generales repetidas (${preguntas.general.repetidas.length}):`);
    for (const grupo of preguntas.general.repetidas) {
      alertas.push(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea}`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (preguntas.especifica.repetidas.length > 0) {
    alertas.push(`Preguntas específicas repetidas (${preguntas.especifica.repetidas.length}):`);
    for (const grupo of preguntas.especifica.repetidas) {
      alertas.push(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea}`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (preguntas.preguntasRepetidasEntreSecciones.length > 0) {
    alertas.push(
      `Preguntas repetidas entre generales y específicas (${preguntas.preguntasRepetidasEntreSecciones.length}):`
    );
    for (const grupo of preguntas.preguntasRepetidasEntreSecciones) {
      alertas.push(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea} (${g.tipo})`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (preguntas.general.consultasRepetidas.length > 0) {
    alertas.push(
      `Consultas Prolog generales repetidas (${preguntas.general.consultasRepetidas.length}):`
    );
    for (const grupo of preguntas.general.consultasRepetidas) {
      alertas.push(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea}`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (preguntas.especifica.consultasRepetidas.length > 0) {
    alertas.push(
      `Consultas Prolog específicas repetidas (${preguntas.especifica.consultasRepetidas.length}):`
    );
    for (const grupo of preguntas.especifica.consultasRepetidas) {
      alertas.push(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea}`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (preguntas.consultasRepetidasEntreSecciones.length > 0) {
    alertas.push(
      `Consultas Prolog repetidas entre generales y específicas (${preguntas.consultasRepetidasEntreSecciones.length}):`
    );
    for (const grupo of preguntas.consultasRepetidasEntreSecciones) {
      alertas.push(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea} (${g.tipo})`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (argumentosSobreLimite.length > 0) {
    alertas.push(
      `Argumentos con >= ${METAS.limiteArgumentoRepetido} repeticiones (${argumentosSobreLimite.length}):`
    );
    for (const [arg, cant] of argumentosSobreLimite) {
      alertas.push(`  ${arg} - ${cant}`);
    }
  }
  if (lineasNoReconocidas.length > 0) {
    alertas.push(`Sentencias o líneas no reconocidas (${lineasNoReconocidas.length}):`);
    for (const l of lineasNoReconocidas) {
      alertas.push(`  Línea ${l.linea}: ${l.texto}`);
    }
  }

  if (alertas.length > 0) {
    bloquesSalida.push('', 'ALERTAS (ELEMENTOS REPETIDOS O NO RECONOCIDOS)', ...alertas);
  }

  bloquesSalida.push(
    '',
    `Argumentos repetidos (${argumentosRepetidos.length}):`,
    ...formatearArgumentosAgrupados(argumentosRepetidos),
    ''
  );

  const salida = bloquesSalida.join('\n');
  if (escribirArchivo) {
    fs.writeFileSync(archivoSalida, salida, 'utf-8');
  }

  return {
    archivoSalida,
    totalHechos,
    hechos2OMasArgs,
    hechos1Arg,
    hechos0Args,
    hechosPorAridad,
    hechosRepetidos,
    totalClausulasHorn,
    clausulasPorAridad,
    clausulasRepetidas,
    preguntas,
    argumentosRepetidos,
    argumentosSobreLimite,
    lineasNoReconocidas,
    salida,
  };
}

if (require.main === module) {
  const res = analizarProyecto(__dirname);
  console.log(`Total de hechos (todos): ${res.totalHechos} / ${METAS.hechos}`);
  console.log(`  - De 2 o más argumentos: ${res.hechos2OMasArgs} / ${METAS.hechos}`);
  console.log(`  - De 1 argumento: ${res.hechos1Arg}`);
  console.log(`  - Hechos repetidos exactos: ${res.hechosRepetidos.length}`);
  console.log(`Total de cláusulas de Horn: ${res.totalClausulasHorn} / ${METAS.clausulas}`);
  console.log(`  - Cláusulas repetidas exactas: ${res.clausulasRepetidas.length}`);
  console.log(`Preguntas generales: ${res.preguntas.general.total} / ${METAS.preguntasGenerales}`);
  console.log(`Preguntas específicas: ${res.preguntas.especifica.total} / ${METAS.preguntasEspecificas}`);
  console.log(`Argumentos repetidos: ${res.argumentosRepetidos.length}`);
  console.log(`Archivo actualizado: ${res.archivoSalida}`);

  if (res.hechosRepetidos.length > 0) {
    console.warn(`\nAdvertencia - Hechos repetidos (${res.hechosRepetidos.length}):`);
    for (const grupo of res.hechosRepetidos) {
      console.warn(`  Líneas ${grupo.map((g) => g.linea).join(', ')}: ${grupo[0].texto}`);
    }
  }
  if (res.clausulasRepetidas.length > 0) {
    console.warn(`\nAdvertencia - Cláusulas repetidas (${res.clausulasRepetidas.length}):`);
    for (const grupo of res.clausulasRepetidas) {
      console.warn(`  Líneas ${grupo.map((g) => g.linea).join(', ')}: ${grupo[0].texto}`);
    }
  }
  if (res.preguntas.general.repetidas.length > 0) {
    console.warn(
      `\nAdvertencia - Preguntas generales repetidas (${res.preguntas.general.repetidas.length}):`
    );
    for (const grupo of res.preguntas.general.repetidas) {
      console.warn(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea}`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (res.preguntas.especifica.repetidas.length > 0) {
    console.warn(
      `\nAdvertencia - Preguntas específicas repetidas (${res.preguntas.especifica.repetidas.length}):`
    );
    for (const grupo of res.preguntas.especifica.repetidas) {
      console.warn(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea}`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (res.preguntas.preguntasRepetidasEntreSecciones.length > 0) {
    console.warn(
      `\nAdvertencia - Preguntas repetidas entre generales y específicas (${res.preguntas.preguntasRepetidasEntreSecciones.length}):`
    );
    for (const grupo of res.preguntas.preguntasRepetidasEntreSecciones) {
      console.warn(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea} (${g.tipo})`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (res.preguntas.general.consultasRepetidas.length > 0) {
    console.warn(
      `\nAdvertencia - Consultas Prolog generales repetidas (${res.preguntas.general.consultasRepetidas.length}):`
    );
    for (const grupo of res.preguntas.general.consultasRepetidas) {
      console.warn(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea}`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (res.preguntas.especifica.consultasRepetidas.length > 0) {
    console.warn(
      `\nAdvertencia - Consultas Prolog específicas repetidas (${res.preguntas.especifica.consultasRepetidas.length}):`
    );
    for (const grupo of res.preguntas.especifica.consultasRepetidas) {
      console.warn(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea}`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (res.preguntas.consultasRepetidasEntreSecciones.length > 0) {
    console.warn(
      `\nAdvertencia - Consultas Prolog repetidas entre generales y específicas (${res.preguntas.consultasRepetidasEntreSecciones.length}):`
    );
    for (const grupo of res.preguntas.consultasRepetidasEntreSecciones) {
      console.warn(
        `  [x${grupo.length}] ${grupo.map((g) => `${g.archivo}:${g.linea} (${g.tipo})`).join(', ')}: ${grupo[0].texto}`
      );
    }
  }
  if (res.argumentosSobreLimite.length > 0) {
    console.warn(
      `\nAdvertencia - Argumentos con >= ${METAS.limiteArgumentoRepetido} repeticiones:`
    );
    for (const [arg, cant] of res.argumentosSobreLimite) {
      console.warn(`  ${arg} - ${cant}`);
    }
  }
  if (res.lineasNoReconocidas.length > 0) {
    console.warn('\nAdvertencia - Sentencias no reconocidas:');
    for (const l of res.lineasNoReconocidas) {
      console.warn(`  Línea ${l.linea}: ${l.texto}`);
    }
  }
}

module.exports = {
  METAS,
  eliminarComentariosPreservandoLineas,
  extraerSentenciasProlog,
  dividirNivelSuperior,
  esVariableProlog,
  extraerArgumentosDeExpresion,
  esConsultaPrologValida,
  parsearTermino,
  contarPreguntas,
  analizarProyecto,
};