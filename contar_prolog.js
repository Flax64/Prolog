/**
 * Detecta preguntas generales y específicas dentro de `Proyecto Final Prolog.pl` (comentadas o activas)
 * y en archivos dedicados `Preguntas*.*` o `Consultas*.*` de la raíz del proyecto.
 * - Cuenta líneas que inicien con `¿`.
 * - Permite alternar tipos terminando la pregunta con `? G` (general) o `? E` (específica) en mayúscula.
 * - Mantiene soporte para consultas `?- ... .` y preguntas numeradas.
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
      s = s
        .replace(/^\/\*+\s*/, '')
        .replace(/\*+\/\s*$/, '')
        .replace(/^%+\s*/, '')
        .replace(/^\*+\s+/, '');
    }
    return s.trim();
  };

  for (const fuente of fuentes) {
    const lineas = fuente.texto.split(/\r?\n/);
    let seccion = null;
    let tipoUltimaPregunta = null;

    lineas.forEach((lineaCruda, idx) => {
      const numLinea = idx + 1;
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
      if (!limpia || limpia === '*/' || limpia.startsWith('```')) {
        tipoUltimaPregunta = null;
        return;
      }

      // 1. Etiqueta explícita al final de la pregunta: `? G` o `? E` (solo mayúscula)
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

      // 2. Detectar preguntas que inician con `¿`
      if (limpia.startsWith('¿')) {
        if (!tipoEfectivo) return;

        const textoSinEtiqueta = limpia.replace(/\?\s*[EG]\s*$/, '?').trim();
        registro[tipoEfectivo].conSigno.push({
          archivo: fuente.archivo,
          linea: numLinea,
          norm: normalizarEtiqueta(textoSinEtiqueta).replace(/\s+/g, ' '),
          texto: limpia,
        });
        registro[tipoEfectivo].fuentes.add(fuente.archivo);
        tipoUltimaPregunta = tipoEfectivo;
        return;
      }

      // Si no empezó con `¿`, heredar tipo de la pregunta anterior para `?-` en la línea siguiente
      const tipoParaConsulta = tipoUltimaPregunta || tipoEfectivo;
      if (!tipoParaConsulta) return;

      // 3. Buscar consultas Prolog `?- ... .`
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

      // 4. Respaldo: ítems numerados sin `¿` ni `?-`
      if (!encontroConsultaEnLinea && /^(?:\*\*)?\d+[.)\-]+\s+/.test(limpia)) {
        registro[tipoParaConsulta].numeradas.push({
          archivo: fuente.archivo,
          linea: numLinea,
          texto: limpia,
        });
        registro[tipoParaConsulta].fuentes.add(fuente.archivo);
      }
    });
  }

  const resumir = (reg) => {
    const totalConSigno = reg.conSigno.length;
    const totalConsultas = reg.consultas.length;
    const totalNumeradas = reg.numeradas.length;

    const total =
      totalConSigno > 0
        ? totalConSigno
        : totalConsultas > 0
          ? totalConsultas
          : totalNumeradas;

    const listaParaDuplicados = totalConSigno > 0 ? reg.conSigno : reg.consultas;
    const mapaDup = new Map();
    for (const item of listaParaDuplicados) {
      if (!mapaDup.has(item.norm)) mapaDup.set(item.norm, []);
      mapaDup.get(item.norm).push(item);
    }
    const repetidas = [...mapaDup.values()].filter((lista) => lista.length > 1);

    return {
      total,
      totalConSigno,
      totalConsultas,
      totalNumeradas,
      repetidas,
      fuentes: [...reg.fuentes],
    };
  };

  return {
    general: resumir(registro.general),
    especifica: resumir(registro.especifica),
  };
}