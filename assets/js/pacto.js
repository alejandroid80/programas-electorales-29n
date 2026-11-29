/* ===================================================================
   Pactómetro — qué pasaría si estos partidos se pusieran de acuerdo.

   Usa el escrutinio oficial provisional cuando hay datos disponibles
   (actualizado cada 10-15 minutos por el bot). Si todavía no hay
   escrutinio, usa la estimación preelectoral del CIS como referencia.
   =================================================================== */
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  const num = (v) => (v == null || v === '' || Number.isNaN(Number(v))) ? null : Number(v);
  const pct = (v) => (v == null ? '—' : String(Math.round(v * 10) / 10).replace('.', ',') + ' %');
  const entero = (v) => (v == null ? '—' : Number(v).toLocaleString('es-ES'));

  const mayoriaAbs = 176;
  const XL = 350;
  const POLL_MS = 12 * 60 * 1000; // 12 minutos

  let MODO = 'cis';         // 'escrutinio' | 'cis'
  let DATOS_CIS = null;
  let DATOS_ESCR = null;
  let PARTIDOS = [];        // [{etiqueta, nombre, color, estimacion, escanos, escMin, escMax, votos, fuente}]
  let sel = new Set();
  let timer = null;

  function idDe(etiqueta) {
    if (typeof CIS_LABELS !== 'undefined') {
      for (const id in CIS_LABELS) if (CIS_LABELS[id] === etiqueta) return id;
    }
    if (typeof CIS_EXTRA !== 'undefined') {
      const e = CIS_EXTRA.find((x) => x.etiqueta === etiqueta);
      if (e) return e.id;
    }
    return null;
  }

  function sincronizarSeleccion() {
    if (!PARTIDOS.length || !window.SELECCION) return;
    const nuevos = new Set();
    for (const p of PARTIDOS) {
      const id = idDe(p.etiqueta);
      if (!id) {
        if (sel.has(p.etiqueta)) nuevos.add(p.etiqueta);
        continue;
      }
      if (sel.has(p.etiqueta) && window.SELECCION.isOn(id)) nuevos.add(p.etiqueta);
    }
    sel = nuevos;
  }

  function colorDe(etiqueta) {
    if (typeof CIS_LABELS !== 'undefined') {
      for (const id in CIS_LABELS) {
        if (CIS_LABELS[id] === etiqueta) {
          const p = typeof PARTIES !== 'undefined' ? PARTIES.find((x) => x.id === id) : null;
          if (p) return p.color;
        }
      }
    }
    if (typeof CIS_EXTRA !== 'undefined') {
      const e = CIS_EXTRA.find((x) => x.etiqueta === etiqueta);
      if (e) return e.color;
    }
    return '#6c737c';
  }

  function nombreDe(etiqueta) {
    if (typeof CIS_LABELS !== 'undefined') {
      for (const id in CIS_LABELS) {
        if (CIS_LABELS[id] === etiqueta) {
          const p = typeof PARTIES !== 'undefined' ? PARTIES.find((x) => x.id === id) : null;
          if (p) return p.short || p.name;
        }
      }
    }
    if (typeof CIS_EXTRA !== 'undefined') {
      const e = CIS_EXTRA.find((x) => x.etiqueta === etiqueta);
      if (e) return e.nombre;
    }
    return etiqueta;
  }

  function etiquetaWebId(webId) {
    if (!webId) return null;
    if (typeof CIS_LABELS !== 'undefined' && CIS_LABELS[webId]) return CIS_LABELS[webId];
    if (typeof CIS_EXTRA !== 'undefined') {
      const e = CIS_EXTRA.find((x) => x.id === webId);
      if (e) return e.etiqueta;
    }
    return null;
  }

  function hayEscrutinio(d) {
    const e = d && d.escrutinio ? d.escrutinio : null;
    if (!e) return false;
    const envio = num(e.envio);
    const porc = num(e.porcMesasEscrutadas);
    const votos = num(e.votosTotales);
    return (envio != null && envio > 0) || (porc != null && porc > 0) || (votos != null && votos > 0);
  }

  function normalizarCis(d) {
    const pre = d && d.preelectoral;
    if (!pre || !Array.isArray(pre.partidos) || !pre.partidos.length) return [];
    return pre.partidos.map(function (p) {
      const escMin = num(p.escaMin);
      const escMax = num(p.escaMax);
      const escMedio = num(p.escaMedio);
      return {
        etiqueta: p.etiqueta,
        nombre: nombreDe(p.etiqueta),
        color: colorDe(p.etiqueta),
        estimacion: num(p.estimacion),
        escanos: escMedio,
        escMin: escMin,
        escMax: escMax,
        votos: null,
        fuente: 'cis'
      };
    }).filter(function (p) { return p.estimacion != null || p.escanos != null; });
  }

  function normalizarEscrutinio(d) {
    const ps = Array.isArray(d && d.partidos) ? d.partidos : [];
    return ps.map(function (p) {
      const webId = p.webId || null;
      const etiqueta = etiquetaWebId(webId) || p.siglas || p.nombre || p.codigo;
      const nombre = (webId && nombreDe(etiqueta)) || p.siglas || p.nombre || ('Partido ' + p.codigo);
      const color = (webId && colorDe(etiqueta)) || p.color || '#6c737c';
      const escanos = num(p.cargos);
      return {
        etiqueta: etiqueta,
        nombre: nombre,
        color: color,
        estimacion: num(p.porcentaje),
        escanos: escanos == null ? 0 : escanos,
        escMin: null,
        escMax: null,
        votos: num(p.votos),
        fuente: 'escrutinio'
      };
    }).filter(function (p) { return p.escanos > 0 || p.estimacion > 0 || p.votos > 0; })
      .sort(function (a, b) { return (b.escanos - a.escanos) || ((b.estimacion || 0) - (a.estimacion || 0)); });
  }

  function elegirModo() {
    if (hayEscrutinio(DATOS_ESCR)) {
      MODO = 'escrutinio';
      PARTIDOS = normalizarEscrutinio(DATOS_ESCR);
      return;
    }
    MODO = 'cis';
    PARTIDOS = normalizarCis(DATOS_CIS || {});
  }

  async function cargarCis() {
    if (DATOS_CIS) return DATOS_CIS;
    if (location.protocol === 'file:') throw new Error('file');
    const d = await window.DATOS_VOTO.get();
    DATOS_CIS = d;
    return d;
  }

  async function cargarEscrutinio() {
    try {
      DATOS_ESCR = await window.DATOS_VOTO.getEscrutinio();
    } catch (e) {
      console.warn('escrutinio no disponible:', e);
      DATOS_ESCR = DATOS_ESCR || null;
    }
    return DATOS_ESCR;
  }

  async function cargar() {
    const box = $('#pacto');
    if (!box) return;
    if (location.protocol === 'file:') {
      box.innerHTML = '<div class="voto-vacio"><p><b>El pactómetro necesita un servidor</b></p>' +
        '<p>Abre la página con <code>python3 -m http.server</code> y entra en http://localhost:8765.</p></div>';
      return;
    }

    await cargarEscrutinio();
    try {
      await cargarCis();
    } catch (e) {
      // En periodo de prohibición de sondeos el CIS no se carga, pero el
      // escrutinio oficial sí puede mostrarse.
      if (!(window.ELECCIONES && window.ELECCIONES.enProhibicion())) {
        console.warn('CIS no disponible:', e);
      }
    }

    elegirModo();

    if (!PARTIDOS.length) {
      if (window.ELECCIONES && window.ELECCIONES.enProhibicion()) {
        box.innerHTML = '<div class="voto-vacio"><p><b>El pactómetro está esperando el escrutinio</b></p>' +
          '<p>' + esc(window.ELECCIONES.aviso()) + '</p>' +
          '<p>Los sondeos no se pueden publicar en este periodo, pero el escrutinio oficial aparecerá aquí en cuanto haya datos provisionales.</p></div>';
        return;
      }
      box.innerHTML = '<div class="voto-vacio"><p><b>Todavía no hay datos disponibles</b></p>' +
        '<p>No hay escrutinio provisional ni reparto de escaños del CIS disponible ahora mismo.</p></div>';
      return;
    }

    if (!sel.size) {
      sel = new Set(PARTIDOS.slice(0, 2).map((p) => p.etiqueta));
    }
    render();
    programarRefresco();
  }

  function programarRefresco() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async function () {
      await cargarEscrutinio();
      const modoAntes = MODO;
      const selAntes = new Set(sel);
      elegirModo();
      if (MODO === modoAntes) {
        // Mantener selección; si algún partido ya no está, se limpia al sincronizar.
        sel = selAntes;
      } else if (MODO === 'escrutinio') {
        // Al pasar a escrutinio, mantenemos selección si coincide por etiqueta.
        sel = selAntes;
      }
      if (PARTIDOS.length) render();
      programarRefresco();
    }, POLL_MS);
  }

  function elegidos() {
    return PARTIDOS.filter((p) => sel.has(p.etiqueta));
  }

  function totales() {
    const els = elegidos();
    const votos = els.reduce((a, p) => a + (num(p.estimacion) || 0), 0);
    const escanos = els.reduce((a, p) => a + (num(p.escanos) || 0), 0);
    const escMin = els.reduce((a, p) => a + (num(p.escMin) || 0), 0);
    const escMax = els.reduce((a, p) => a + (num(p.escMax) || 0), 0);
    const tieneHorquilla = els.some((p) => p.escMin != null && p.escMax != null);
    const otros = PARTIDOS.filter((p) => !sel.has(p.etiqueta));
    const rival = otros.reduce((a, p) => (num(p.escanos) || 0) > (num(a.escanos) || 0) ? p : a, { escanos: 0, nombre: '—' });
    return { els, votos, escanos, escMin, escMax, tieneHorquilla, rival };
  }

  function barraEscanos(escanos) {
    const W = 640, H = 78, PL = 8, PR = 8;
    const escala = (v) => PL + (v * (W - PL - PR)) / XL;
    let svg = '<svg class="pacto-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" ' +
      'aria-label="Reparto de escaños y mayoría absoluta">';

    svg += '<rect x="' + PL + '" y="18" width="' + (W - PL - PR) + '" height="16" rx="4" class="pacto-fondo"/>';
    let x = PL;
    elegidos().forEach(function (p) {
      const ancho = ((num(p.escanos) || 0) * (W - PL - PR)) / XL;
      svg += '<rect x="' + x.toFixed(1) + '" y="18" width="' + Math.max(0, ancho).toFixed(1) +
        '" height="16" fill="' + esc(p.color) + '"><title>' + esc(p.nombre) + ': ' + (num(p.escanos) || 0) + ' escaños</title></rect>';
      x += ancho;
    });
    const xm = escala(mayoriaAbs);
    svg += '<line x1="' + xm + '" y1="8" x2="' + xm + '" y2="42" class="pacto-mayoria"/>';
    svg += '<text x="' + xm + '" y="58" class="pacto-mayoria-txt" text-anchor="middle">mayoría absoluta: 176</text>';
    svg += '<text x="' + (W - PR) + '" y="58" class="pacto-total-txt" text-anchor="end">350 diputados</text>';
    svg += '</svg>';
    return svg;
  }

  function fmtFecha(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
  }

  function render() {
    const box = $('#pacto');
    if (!box || !PARTIDOS.length) return;
    sincronizarSeleccion();
    const t = totales();
    const nsel = t.els.length;
    const absoluto = t.escanos >= mayoriaAbs;
    const simple = t.escanos > (num(t.rival.escanos) || 0) && t.escanos > 0;

    const chips = PARTIDOS.map(function (p) {
      const on = sel.has(p.etiqueta);
      const escTxt = MODO === 'escrutinio'
        ? (num(p.escanos) || 0) + ' esc.'
        : (p.escMin != null ? p.escMin + '–' + p.escMax + ' esc.' : 'sin reparto publicado');
      return '<button type="button" class="pacto-chip' + (on ? ' on' : '') + '" data-partido="' + esc(p.etiqueta) + '" ' +
        'aria-pressed="' + on + '">' +
        '<span class="dot" style="background:' + esc(p.color) + '"></span>' +
        '<span class="pacto-chip-nom">' + esc(p.nombre) + '</span>' +
        '<span class="pacto-chip-voto">' + pct(p.estimacion) + '</span>' +
        '<span class="pacto-chip-esc">' + esc(escTxt) + '</span>' +
        '</button>';
    }).join('');

    let veredicto, clase, explicacion;
    if (!nsel) {
      veredicto = 'Elige algún partido';
      clase = 'neutro';
      explicacion = 'Marca uno o varios partidos para ver qué pasaría.';
    } else if (absoluto) {
      veredicto = 'Mayoría absoluta';
      clase = 'ok';
      explicacion = 'Con ' + t.escanos + ' escaños supera los 176 necesarios. No necesita a nadie más.';
    } else if (simple) {
      veredicto = 'Mayoría simple';
      clase = 'aviso';
      explicacion = 'No llega a 176, pero es el bloque más numeroso: al resto le costaría más unirse. ' +
        'El rival más fuerte es ' + esc(t.rival.nombre) + ' con ' + (num(t.rival.escanos) || 0) + ' escaños.';
    } else {
      veredicto = 'Sin mayoría';
      clase = 'mal';
      const falta = mayoriaAbs - t.escanos;
      explicacion = 'Faltan ' + falta + ' diputados para la mayoría absoluta.';
    }

    const detalle = t.els.map(function (p) {
      const escanoTxt = (num(p.escanos) != null ? num(p.escanos) : '—') + ' esc.';
      const votoTxt = MODO === 'escrutinio' && p.votos != null ? entero(p.votos) + ' votos · ' + pct(p.estimacion) : pct(p.estimacion);
      return '<li><span class="dot" style="background:' + esc(p.color) + '"></span>' +
        esc(p.nombre) + '<b>' + esc(escanoTxt) + '</b>' +
        '<i>' + esc(votoTxt) + '</i></li>';
    }).join('');

    let estado = '';
    let aviso = '';
    if (MODO === 'escrutinio') {
      const e = DATOS_ESCR.escrutinio || {};
      estado = '<div class="pacto-estado pacto-estado-live"><b>Escrutinio provisional oficial</b>' +
        '<span>Actualizado: ' + esc(fmtFecha(e.fecha)) + ' · Escrutado: ' + pct(num(e.porcMesasEscrutadas)) + ' · Participación: ' + pct(num(e.participacion)) + '</span></div>';
      aviso = '<div class="voto-aviso">' +
        '<b>Aviso sobre el escrutinio.</b>' +
        '<ul>' +
          '<li>Los datos proceden del portal oficial de resultados provisionales del Ministerio del Interior y se actualizan automáticamente cada 10-15 minutos.</li>' +
          '<li>Son <b>resultados provisionales</b>: pueden cambiar hasta que el escrutinio sea definitivo.</li>' +
          '<li>El pactómetro suma los escaños de los partidos marcados. No tiene en cuenta pactos previos, investiduras ni reglas parlamentarias más allá de la mayoría absoluta de 176.</li>' +
        '</ul></div>';
    } else {
      const pre = DATOS_CIS && DATOS_CIS.preelectoral ? DATOS_CIS.preelectoral : {};
      estado = '<div class="pacto-estado"><b>Estimación preelectoral del CIS</b>' +
        '<span>Estudio ' + esc(pre.estudio || '—') + '. El escrutinio oficial aparecerá aquí cuando haya datos provisionales.</span></div>';
      aviso = '<div class="voto-aviso">' +
        '<b>Dos advertencias sobre cómo leer esto.</b>' +
        '<ul>' +
          '<li>El CIS dice de su propia estimación que <b>las horquillas no se suman</b>: son percentiles de su modelo, no intervalos de confianza, y la suma de dos no da la horquilla del bloque. Aquí se suman los puntos medios y se enseña el rango solo como referencia.</li>' +
          '<li>Esto <b>no es una predicción</b>, sino un cálculo sobre la estimación del CIS. Cuando empiece el escrutinio oficial, el pactómetro cambiará automáticamente a resultados provisionales.</li>' +
        '</ul></div>';
    }

    const cifras = MODO === 'escrutinio'
      ? '<div class="pacto-cifras">' +
          '<div><b>' + (nsel ? t.escanos : '—') + '</b><span>escaños</span></div>' +
          '<div><b>' + (nsel ? pct(t.votos) : '—') + '</b><span>del voto escrutado</span></div>' +
          '<div><b>' + (nsel ? entero(t.els.reduce((a,p)=>a+(num(p.votos)||0),0)) : '—') + '</b><span>votos</span></div>' +
        '</div>'
      : '<div class="pacto-cifras">' +
          '<div><b>' + (nsel ? t.escanos : '—') + '</b><span>escaños</span></div>' +
          '<div><b>' + (nsel ? pct(t.votos) : '—') + '</b><span>del voto</span></div>' +
          '<div><b>' + (nsel && t.tieneHorquilla ? (t.escMin + '–' + t.escMax) : '—') + '</b><span>si se suman las horquillas</span></div>' +
        '</div>';

    const instr = MODO === 'escrutinio'
      ? 'Marca los partidos que se pusieran de acuerdo para gobernar. Los datos son el escrutinio provisional oficial del Ministerio del Interior.'
      : 'Marca los partidos que se pusieran de acuerdo para gobernar. Los datos son la estimación preelectoral del CIS' +
        (DATOS_CIS && DATOS_CIS.preelectoral && DATOS_CIS.preelectoral.estudio ? ' (estudio ' + esc(DATOS_CIS.preelectoral.estudio) + ')' : '') + '.';

    box.innerHTML =
      '<div class="pacto-panel">' +
        '<div class="pacto-izq">' +
          estado +
          '<p class="pacto-instr">' + instr + '</p>' +
          '<div class="pacto-chips">' + chips + '</div>' +
        '</div>' +
        '<div class="pacto-der">' +
          '<div class="pacto-veredicto ' + clase + '">' +
            '<b>' + esc(veredicto) + '</b>' +
            '<p>' + esc(explicacion) + '</p>' +
          '</div>' +
          cifras +
          barraEscanos(t.escanos) +
          (detalle ? '<ul class="pacto-lista">' + detalle + '</ul>' : '') +
        '</div>' +
      '</div>' +
      aviso;
  }

  document.addEventListener('click', function (e) {
    const chip = e.target.closest('[data-partido]');
    if (!chip) return;
    const etiqueta = chip.getAttribute('data-partido');
    const id = idDe(etiqueta);
    const encendido = !sel.has(etiqueta);
    if (encendido) sel.add(etiqueta); else sel.delete(etiqueta);
    if (id && window.SELECCION) {
      window.SELECCION.set(id, encendido);
      render();
      return;
    }
    render();
  });

  let actAntes = 0;
  if (window.SELECCION) window.SELECCION.subscribe(function (activos) {
    const n = activos ? activos.size : 0;
    if (n === 0) {
      sel.clear();
    } else if (actAntes === 0 && n > 0 && sel.size === 0 && PARTIDOS.length) {
      sel = new Set(PARTIDOS.slice(0, 2).map((p) => p.etiqueta));
    }
    actAntes = n;
    render();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', cargar);
  } else {
    cargar();
  }
})();
