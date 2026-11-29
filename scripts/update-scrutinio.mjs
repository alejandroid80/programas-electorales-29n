#!/usr/bin/env node
/**
 * Bot de escrutinio para las elecciones del 29N 2026.
 *
 *   node scripts/update-scrutinio.mjs
 *
 * Lee el JSON público del portal oficial de resultados y genera
 * data/escrutinio.json con un formato estable para la web.
 *
 * Fuentes oficiales:
 *   - getHome/2: resumen nacional del Congreso
 *   - getPartidosColorAgrup: nomenclátor de candidaturas
 *
 * Si la fuente falla, conserva el fichero anterior y anota el error.
 * Nunca inventa datos.
 */

import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SALIDA = resolve(RAIZ, 'data/escrutinio.json');
const NOMEN_SALIDA = resolve(RAIZ, 'data/escrutinio-nomenclator.json');

const BASE = 'https://resultados.29neleccionesgenerales.com/backend-difu';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 programas-electorales-29n/1.0';
const TIMEOUT = 45000;

const URLS = {
  home: `${BASE}/scope/data/getHome/2`,
  nomen: `${BASE}/nomenclator/getPartidosColorAgrup`
};

/* Mapeo de siglas/nombres oficiales (convocatoria 11-26, eleccion 2) a IDs
   de la web. Se aplica sobre el nomenclátor oficial para que el pacto pueda
   sumar escaños con la misma identidad visual que el resto de la página. */
const MAPEO_WEB = {
  PSOE: 'psoe',
  'PSIB-PSOE': 'psoe',
  'PSdeG-PSOE': 'psoe',
  'PSN-PSOE': 'psoe',
  'PSE-EE (PSOE)': 'psoe',
  PSC: 'psoe',
  PP: 'pp',
  VOX: 'vox',
  SALF: 'salf',
  FA: 'frente_amplio',
  'COMUNS-FRONT AMPLI': 'frente_amplio',
  'CHA-IU-MS-FRENTE AMPLIO': 'frente_amplio',
  'ARAMÉS-EU-MS': 'frente_amplio',
  'FRENTE AMPLIO-FRONTE AMPLA': 'frente_amplio',
  'FRENTE AMPLIO-FRONTE ZABALA': 'frente_amplio',
  'FRENTE AMPLIO - FRONTE AMPLA': 'frente_amplio',
  'NC-BC, PODEMOS, IU, SUMAR': 'frente_amplio',
  PODEMOS: 'podemos',
  'PAZ,CASA Y TRABAJO': 'podemos',
  ERC: 'erc',
  'EH Bildu': 'bildu',
  'EH BILDU': 'bildu',
  'COMPROMIS-EUPV-PODEM-ERPV': 'compromis',
  'ADELANTE ANDALUCÍA': 'adelante',
  BNG: 'bng',
  'B.N.G.': 'bng',
  'EAJ-PNV': 'pnv',
  'CCa-1ºCAN': 'cc',
  '1.ºCAN-CCa': 'cc',
  'JxCat': 'junts',
  'SY': 'soria',
  'TERUEL EXISTE': 'teruel',
  'MUNDO+JUSTO': 'mj',
  PACMA: 'pacma',
  FO: 'frente_obrero',
  'FRENTE OBRERO': 'frente_obrero',
  PH: 'humanista',
  IE: 'iustitia',
  PFAC: 'feministas',
  D21: 'democracia21'
};

/* Etiquetas extra para partidos que pueden aparecer en escrutinio pero no
   tienen ficha propia en la web. */
const EXTRA_WEB = {
  junts: { id: 'junts', nombre: 'Junts per Catalunya', color: '#00C5B3' },
  soria: { id: 'soria', nombre: 'Soria ¡YA!', color: '#1a7a6e' },
  teruel: { id: 'teruel', nombre: 'Teruel Existe', color: '#2f7d32' },
  upc: { id: 'upc', nombre: 'Unidad del Pueblo Canario', color: '#2e8b57' },
  ara_mes: { id: 'ara_mes', nombre: 'Ara Més-Front Ampli', color: '#d94f2b' }
};

function iso() {
  return new Date().toISOString();
}

async function getJson(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: {
        'user-agent': UA,
        accept: 'application/json, text/plain, */*',
        referer: 'https://resultados.29neleccionesgenerales.com/',
        origin: 'https://resultados.29neleccionesgenerales.com'
      }
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
    const text = await r.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`respuesta no JSON en ${url}: ${text.slice(0, 120)}`);
    }
  } finally {
    clearTimeout(t);
  }
}

function leerPrevio() {
  if (!existsSync(SALIDA)) return null;
  try { return JSON.parse(readFileSync(SALIDA, 'utf8')); } catch { return null; }
}

function n(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

function numObj(obj) {
  if (!obj || typeof obj !== 'object') return { pro: null, def: null };
  return { pro: n(obj.pro), def: n(obj.def) };
}

function elegir(valor) {
  const o = numObj(valor);
  // En provisional usamos def si viene informado y pro no, o el mayor no nulo.
  if (o.def != null && (o.pro == null || o.def >= o.pro)) return o.def;
  if (o.pro != null) return o.pro;
  return o.def;
}

function normalizarNomen(nomen) {
  const out = {};
  const elecciones = Array.isArray(nomen?.elecciones) ? nomen.elecciones : [];
  for (const e of elecciones) {
    if (e?.eleccion !== 2) continue;
    const conv = e?.convocatoria?.['11-26']?.partidos || {};
    for (const [codigo, p] of Object.entries(conv)) {
      out[String(codigo)] = {
        codigo: String(codigo),
        nombre: String(p?.nombre || ''),
        siglas: String(p?.siglas || ''),
        agrupacion: p?.agrupacion == null ? null : String(p.agrupacion),
        color: String(p?.color || '')
      };
    }
  }
  return out;
}

function mapearPartido(codigo, nomen) {
  const info = nomen[String(codigo)] || null;
  const siglas = info?.siglas || '';
  const nombre = info?.nombre || '';
  const webId = MAPEO_WEB[siglas] || MAPEO_WEB[nombre] || null;
  const extra = webId ? EXTRA_WEB[webId] || null : null;
  return {
    codigo: String(codigo),
    siglas,
    nombre,
    color: info?.color || extra?.color || null,
    webId,
    webNombre: extra?.nombre || null
  };
}

function normalizarHome(home, nomen) {
  const escr = home?.escrutinio || {};
  const partidos = Array.isArray(escr?.partidos) ? escr.partidos : [];
  const normalizados = partidos.map((p) => {
    const m = mapearPartido(p?.codigo, nomen);
    const cargos = elegir(p?.cargos);
    const votos = elegir(p?.votos);
    const porcentaje = elegir(p?.porcentaje);
    return {
      codigo: m.codigo,
      siglas: m.siglas,
      nombre: m.nombre,
      color: m.color,
      webId: m.webId,
      webNombre: m.webNombre,
      cargos: cargos == null ? 0 : cargos,
      votos: votos == null ? 0 : votos,
      porcentaje: porcentaje == null ? 0 : porcentaje,
      cargosPro: numObj(p?.cargos).pro,
      cargosDef: numObj(p?.cargos).def,
      votosPro: numObj(p?.votos).pro,
      votosDef: numObj(p?.votos).def,
      porcentajePro: numObj(p?.porcentaje).pro,
      porcentajeDef: numObj(p?.porcentaje).def
    };
  }).filter((p) => p.codigo && p.codigo !== '00');

  normalizados.sort((a, b) => (b.cargos - a.cargos) || (b.votos - a.votos) || a.codigo.localeCompare(b.codigo));

  return {
    generado: iso(),
    fuente: {
      nombre: 'Ministerio del Interior - Resultados provisionales 29N 2026',
      url: 'https://resultados.29neleccionesgenerales.com/',
      api: URLS.home,
      nomenclator: URLS.nomen
    },
    ambito: {
      codigo: String(home?.codigo || '1'),
      nombre: String(home?.nombre || 'ESPAÑA'),
      nivel: n(home?.nivel)
    },
    escrutinio: {
      envio: n(escr?.envio),
      fecha: escr?.fecha?.pro || escr?.fecha?.def || null,
      fechaPro: escr?.fecha?.pro || null,
      fechaDef: escr?.fecha?.def || null,
      mesasEscrutadas: elegir(escr?.mesasEscrutadas),
      porcMesasEscrutadas: elegir(escr?.porcMesasEscrutadas),
      censoNocheEscrutado: elegir(escr?.censoNocheEscrutado),
      porcCensoNocheEscrutado: elegir(escr?.porcCensoNocheEscrutado),
      votosTotales: elegir(escr?.votosTotales),
      votosValidos: elegir(escr?.votosValidos),
      votosBlancos: elegir(escr?.votosBlancos),
      votosNulos: elegir(escr?.votosNulos),
      votosPartidos: elegir(escr?.votosPartidos),
      abstencion: elegir(escr?.abstencion),
      porcAbstencion: elegir(escr?.porcAbstencion),
      participacion: elegir(escr?.participacion)
    },
    partidos: normalizados
  };
}

async function main() {
  const previo = leerPrevio();
  const errores = [];
  let home = null;
  let nomen = null;

  try {
    [home, nomen] = await Promise.all([getJson(URLS.home), getJson(URLS.nomen)]);
  } catch (e) {
    errores.push(String(e?.message || e));
  }

  if (!home) {
    if (previo) {
      previo.generado = previo.generado || iso();
      previo.errorActualizacion = errores[0] || 'No se pudo actualizar el escrutinio';
      previo.fuente = previo.fuente || { nombre: 'Ministerio del Interior - Resultados provisionales 29N 2026', url: 'https://resultados.29neleccionesgenerales.com/' };
      writeFileSync(SALIDA, JSON.stringify(previo, null, 2) + '\n');
      console.warn('No se pudo actualizar escrutinio; se conserva el anterior.', errores[0]);
      process.exit(0);
    }
    const vacio = {
      generado: iso(),
      fuente: { nombre: 'Ministerio del Interior - Resultados provisionales 29N 2026', url: 'https://resultados.29neleccionesgenerales.com/', api: URLS.home, nomenclator: URLS.nomen },
      ambito: { codigo: '1', nombre: 'ESPAÑA', nivel: 1 },
      escrutinio: { envio: 0, fecha: null, mesasEscrutadas: 0, porcMesasEscrutadas: 0, censoNocheEscrutado: 0, porcCensoNocheEscrutado: 0, votosTotales: 0, votosValidos: 0, votosBlancos: 0, votosNulos: 0, votosPartidos: 0, abstencion: 0, porcAbstencion: 0, participacion: 0 },
      partidos: [],
      errorActualizacion: errores[0] || 'No se pudo obtener el escrutinio'
    };
    mkdirSync(dirname(SALIDA), { recursive: true });
    writeFileSync(SALIDA, JSON.stringify(vacio, null, 2) + '\n');
    console.warn('Escrutinio no disponible; se escribe fichero vacío.', errores[0]);
    process.exit(0);
  }

  const nomenNorm = normalizarNomen(nomen || {});
  const out = normalizarHome(home, nomenNorm);
  if (errores.length) out.errores = errores;
  mkdirSync(dirname(SALIDA), { recursive: true });
  writeFileSync(SALIDA, JSON.stringify(out, null, 2) + '\n');
  writeFileSync(NOMEN_SALIDA, JSON.stringify({ generado: out.generado, fuente: out.fuente.nomenclator, partidos: nomenNorm }, null, 2) + '\n');
  console.log(`Escrutinio guardado: envio=${out.escrutinio.envio} escrutado=${out.escrutinio.porcMesasEscrutadas}% partidos=${out.partidos.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
