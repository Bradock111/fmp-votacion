'use strict';
// Clave publica de Supabase: puede estar a la vista. Los votos solo se tocan con el codigo de cada uno.
const URL_DB = 'https://oxlyefygguqqvunvpeyh.supabase.co';
const CLAVE = 'sb_publishable_m5idEDY2IuwTf-PYXwVcaA_HUQOzvFj';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const leer = (k, d = null) => { try { return JSON.parse(localStorage.getItem('fmp_' + k)) ?? d; } catch { return d; } };
const poner = (k, v) => { try { v === null ? localStorage.removeItem('fmp_' + k) : localStorage.setItem('fmp_' + k, JSON.stringify(v)); } catch {} };

let codigo = leer('codigo'), org = leer('org'), E = codigo ? leer('estado') : null;
let tab = 'votar', conectado = false, enVivo = false, revisando = false, instalador = null, ocupado = false;

const ERRORES = {
  CODIGO_INVALIDO: 'Ese código no existe. Revisalo y probá de nuevo.',
  SOLO_ORGANIZADOR: 'Ese no es el código del organizador.',
  VOTACION_CERRADA: 'Esa votación ya se cerró.',
  NO_SOS_JURADO: 'No sos jurado de esta batalla.',
  FALTAN_PUNTAJES: 'Falta puntuar alguna ronda.',
  HAY_OTRA_ABIERTA: 'Ya hay otra batalla abierta. Terminala o cancelala primero.',
  YA_ABIERTA: 'Esa batalla ya se abrió.',
  FALTAN_JURADOS: 'Tiene que quedar al menos un jurado.',
  MAXIMO_EXTRAS: 'Ya hay dos extra rounds en esta batalla.',
  NOMBRE_INVALIDO: 'El nombre tiene que tener entre 1 y 12 letras.',
  RED: 'Sin conexión. Probá de nuevo en un momento.',
};
const texto = e => ERRORES[e.message] || 'Algo falló. Probá de nuevo.';
let tAviso;
function avisar(m) { const a = $('#aviso'); a.textContent = m; a.classList.add('ver'); clearTimeout(tAviso); tAviso = setTimeout(() => a.classList.remove('ver'), 3500); }

async function rpc(fn, args) {
  let r;
  try {
    r = await fetch(`${URL_DB}/rest/v1/rpc/fmp_${fn}`, { method: 'POST', headers: { apikey: CLAVE, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout?.(12000) });
  } catch { conectado = false; throw new Error('RED'); }
  if (r.status >= 500) { conectado = false; throw new Error('RED'); }
  conectado = true;
  const t = await r.text(), d = t ? JSON.parse(t) : null;
  if (!r.ok) throw new Error(d?.message || 'ERROR');
  return d;
}

/* ---------- Datos ---------- */
const per = id => E.personas.find(p => p.id === id)?.nombre ?? id;
const enCurso = b => ['espera', 'votando', 'replica'].includes(b.estado);
const viva = () => E.batallas.find(enCurso);
const ult = () => E.batallas.filter(b => b.estado === 'final').sort((x, y) => y.cerrada.localeCompare(x.cerrada))[0];
const suma = (p, l) => Object.values(p || {}).reduce((t, r) => t + (r[l] || 0), 0);
const voto = p => { const d = suma(p, 'a') - suma(p, 'b'); return Math.abs(d) <= 1 ? 'r' : d > 0 ? 'a' : 'b'; };
const extras = b => b.rondas.filter(r => r.extra);

// Borrador: vive en el celular y se copia a la base. "sucio" = todavia no llego; "enviar" = apreto Enviar.
const claveB = b => `b${b.id}_${b.abierta}`;
function borrador(b) {
  const d = leer(claveB(b));
  if (d && (d.sucio || d.enviar)) return d;
  return { puntos: b.mia?.puntos || d?.puntos || {}, ronda: d?.ronda || 0 };
}
const completa = (b, p) => b.rondas.every(r => p[r.id]?.a && p[r.id]?.b);

let cola = Promise.resolve();
const encolar = f => (cola = cola.then(f, f));
function sincronizar(b) {
  return encolar(async () => {
    const d = leer(claveB(b));
    if (!d || !(d.sucio || d.enviar)) return;
    const foto = JSON.stringify(d.puntos);
    try {
      await rpc('guardar', { p_codigo: codigo, p_batalla: b.id, p_puntos: d.puntos, p_enviar: !!d.enviar });
      const n = leer(claveB(b)) || d;
      if (JSON.stringify(n.puntos) === foto) { n.sucio = false; if (d.enviar) n.enviar = false; }
      if (b.mia) b.mia.puntos = d.puntos; else b.mia = { puntos: d.puntos, enviada: false };
      poner(claveB(b), n);
    } catch (e) {
      if (e.message !== 'RED') {
        const n = leer(claveB(b)) || d; n.enviar = false; n.sucio = false; poner(claveB(b), n); avisar(texto(e));
      }
      throw e;
    }
  });
}

let pidiendo = null, otra = false;
function traer() {
  if (!codigo) return Promise.resolve();
  if (pidiendo) { otra = true; return pidiendo; }
  const mio = codigo;
  pidiendo = (async () => {
    const antes = conectado;
    try {
      const n = await rpc('estado', { p_codigo: codigo, p_org: org });
      if (mio !== codigo) return;
      if (org && !n.org) { org = null; poner('org', null); }
      const cambio = JSON.stringify(n) !== JSON.stringify(E);
      const v0 = E && viva();
      E = n; poner('estado', n);
      const v = viva();
      if (v0 && (!v || v.id !== v0.id || v.estado !== v0.estado)) revisando = false;
      if (v0 && !v && E.batallas.find(b => b.id === v0.id)?.estado === 'final') tab = 'votar';
      if (v0 && v && v0.id === v.id && extras(v).length > extras(v0).length) { avisar('Se agregó un extra round'); revisando = false; irAFaltante(v); }
      if (v0?.estado === 'espera' && v?.id === v0.id && v.estado === 'votando') { cerrarHoja(); avisar('Están todos. ¡Arranca la votación!'); navigator.vibrate?.(200); }
      if (cambio || !antes) pintar();
      if (v?.estado === 'votando' && v.jurados.includes(E.yo)) {
        const d = leer(claveB(v));
        if (d && (d.sucio || d.enviar)) { const env = d.enviar; await sincronizar(v); if (env) otra = true; }
      }
    } catch (e) {
      if (e.message === 'CODIGO_INVALIDO') return salir();
      if (antes) pintar();
    } finally { pidiendo = null; if (otra) { otra = false; traer(); } }
  })();
  return pidiendo;
}

function irAFaltante(b) {
  const d = borrador(b), i = b.rondas.findIndex(r => !(d.puntos[r.id]?.a && d.puntos[r.id]?.b));
  if (i >= 0) { d.ronda = i; poner(claveB(b), d); }
}

/* ---------- En vivo ---------- */
let ws, latido, espera = 1000;
function vivo() {
  if (!codigo || (ws && ws.readyState < 2)) return;
  const s = ws = new WebSocket(`${URL_DB.replace('http', 'ws')}/realtime/v1/websocket?apikey=${CLAVE}&vsn=1.0.0`);
  s.onopen = () => {
    s.send(JSON.stringify({ topic: 'realtime:fmp', event: 'phx_join', ref: '1', payload: { config: { broadcast: { self: false }, presence: { key: '' }, postgres_changes: [{ event: 'UPDATE', schema: 'public', table: 'pulso' }] } } }));
    clearInterval(latido);
    latido = setInterval(() => s.readyState === 1 && s.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: 'h' })), 25000);
  };
  s.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.event === 'postgres_changes') traer();
    if (d.event === 'system' && d.payload?.status === 'ok') { enVivo = true; espera = 1000; traer(); }
    if (d.event === 'phx_error' || d.event === 'phx_close') s.close();
  };
  s.onclose = () => { if (ws !== s) return; enVivo = false; clearInterval(latido); setTimeout(() => !document.hidden && vivo(), espera); espera = Math.min(espera * 2, 15000); };
}
// Respaldo por si se corta el aviso en vivo.
let ultimo = 0;
setInterval(() => { if (document.hidden || !codigo) return; if (Date.now() - ultimo > (enVivo ? 20000 : 4000)) { ultimo = Date.now(); traer(); } }, 1000);
const volver = () => { if (!document.hidden) { vivo(); traer(); } };
document.addEventListener('visibilitychange', volver);
addEventListener('online', volver);
addEventListener('pageshow', volver);
addEventListener('offline', () => { conectado = false; pintar(); });

/* ---------- Pantallas ---------- */
const RAYO = '<svg viewBox="0 0 150 800" preserveAspectRatio="none" aria-hidden="true"><path fill="#ffa405" d="M150 0 96 210H124L48 470H82L0 800V0Z"/><path fill="#8c30b0" d="M138 0 84 218H112L36 478H70L-10 800V0Z"/></svg>';
const placa = (t, c = '', tag = 'div') => `<${tag} class="placa t ${c}">${esc(t)}</${tag}>`;
const boton = (t, ac, c = '', mas = '') => `<button class="placa boton t ${c}" data-ac="${ac}" ${mas}>${t}</button>`;
const versus = b => `<div class="versus">${placa(per(b.a))}<span class="t">VS</span>${placa(per(b.b), 'b')}</div>`;

function pintar() {
  if (!codigo || !E) return entrada();
  const v = viva();
  const cuerpo = tab === 'tabla' ? pTabla() : tab === 'fixture' ? pFixture() : pVotar(v);
  const ir = (id, t) => `<button class="t" data-ac="tab" data-v="${id}" ${tab === id ? 'aria-current="page"' : ''}>${t}</button>`;
  $('#app').innerHTML = `<div class="fondo">${RAYO}${RAYO}</div><div class="marco">
    ${conectado ? '' : '<div class="sinred">Sin conexión. Lo que votes queda guardado en este celular.</div>'}
    <header><img src="logo.png" alt="Freestyle Master Películas"><button class="yo t" data-ac="cuenta"><i class="punto ${conectado ? 'ok' : ''}"></i>${esc(per(E.yo))}</button></header>
    ${!instalada() && !leer('sininstalar') ? '<div class="banda"><button class="t" data-ac="comoinstalar">Instalar la app en el celular</button><button data-ac="sinbanda" aria-label="Ocultar">✕</button></div>' : ''}
    ${cuerpo}</div><nav><div>${ir('votar', 'Votar')}${ir('tabla', 'Tabla')}${ir('fixture', 'Fixture')}</div></nav>`;
}

function entrada() {
  $('#app').innerHTML = `<div class="fondo">${RAYO}${RAYO}</div><form class="marco entrada" id="fe" style="justify-content:center">
    <img src="logo.png" alt="Freestyle Master Películas">
    <h1 class="t centro" style="font-size:28px">Votación</h1>
    <label class="chico centro" for="cod">Tu código personal</label>
    <input id="cod" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="7 letras y números">
    <button class="placa boton t b">Entrar</button>
    <p class="chico centro">Lo ponés una sola vez. Te lo pasa el organizador.</p>${instalada() ? '' : '<button type="button" class="enlace" data-ac="comoinstalar">Instalar la app en el celular</button>'}</form>`;
  $('#fe').onsubmit = ev => { ev.preventDefault(); entrar($('#cod').value); };
}
async function entrar(c) {
  c = (c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!c) return avisar('Escribí tu código.');
  try {
    const n = await rpc('estado', { p_codigo: c, p_org: org });
    codigo = c; E = n; poner('codigo', c); poner('estado', n); tab = 'votar'; pintar(); vivo();
  } catch (e) { avisar(texto(e)); if (!E) entrada(); }
}
function salir() { codigo = null; E = null; org = null; ['codigo', 'estado', 'org'].forEach(k => poner(k, null)); const s = ws; ws = null; s?.close(); enVivo = false; cerrarHoja(); entrada(); }

function estadoJurados(b, si = 'Ya votó', no = 'Votando') {
  return `<div class="caja">${b.jurados.map(j => `<div class="jur"><span class="t">${esc(per(j))}</span><span class="${b.listos.includes(j) ? 'nar' : 'chico'}">${b.listos.includes(j) ? si : no}</span></div>`).join('')}</div>`;
}
function pEspera(b, soy) {
  const yo = b.listos.includes(E.yo), pelea = b.a === E.yo || b.b === E.yo;
  return `<main class="medio"><p class="t centro nar" style="font-size:14px">Batalla ${b.id}</p>${versus(b)}
    <h1 class="t centro" style="font-size:26px">${pelea ? 'Te toca batallar' : 'Jurados, a sus puestos'}</h1>
    <p class="chico centro">Listos ${b.listos.filter(j => b.jurados.includes(j)).length} de ${b.jurados.length}. La votación arranca sola cuando estén todos. Empieza ${esc(per(b[b.empieza]))}.</p>
    ${estadoJurados(b, 'Listo', 'Falta')}
    ${soy ? boton(yo ? 'Todavía no estoy' : 'Estoy listo', 'listo', yo ? 'sec' : 'b', `data-si="${yo ? 0 : 1}"`) : ''}
    ${E.org ? boton('Opciones de la batalla', 'opciones', 'sec', `data-id="${b.id}"`) : ''}</main>`;
}

function pVotar(b) {
  if (!b) {
    const u = ult(), p = E.batallas.find(x => x.estado === 'pendiente');
    const prox = p ? `<p class="t centro nar" style="font-size:14px">Próxima batalla</p>${versus(p)}${E.org ? boton('Abrir votación', 'abrir', '', `data-id="${p.id}"`) : '<p class="chico centro">Cuando el organizador la abra, aparece acá sola.</p>'}` : '<p class="t centro nar">Se jugaron todas las batallas</p>';
    return `<main class="${u ? '' : 'medio'}">${u ? resultado(u) + '<div style="height:8px"></div>' : ''}${prox}</main>`;
  }
  const soy = b.jurados.includes(E.yo), pelea = b.a === E.yo || b.b === E.yo;
  if (b.estado === 'espera') return pEspera(b, soy);
  if (b.estado === 'replica') return pReplica(b, soy);
  const d = soy && borrador(b);
  if (!soy || b.mia?.enviada || d.enviar) return `<main class="medio">
    <h1 class="t centro" style="font-size:26px">${pelea ? 'Estás batallando' : !soy ? 'Votación abierta' : b.mia?.enviada ? 'Voto enviado' : 'Enviando tu voto'}</h1>
    ${versus(b)}<p class="chico centro">${soy && !b.mia?.enviada ? 'Se manda solo apenas haya conexión.' : `Votaron ${b.listos.length} de ${b.jurados.length}. El resultado aparece cuando terminen todos.`}</p>
    ${estadoJurados(b)}${soy ? boton('Corregir mi voto', 'corregir', 'sec') : ''}${E.org ? boton('Opciones de la batalla', 'opciones', 'sec', `data-id="${b.id}"`) : ''}</main>`;
  return revisando ? pRevisar(b, d) : pRonda(b, d);
}

function pRonda(b, d) {
  const i = Math.min(d.ronda, b.rondas.length - 1), r = b.rondas[i], p = d.puntos[r.id] || {}, fin = i === b.rondas.length - 1;
  const lista = p.a && p.b;
  const mc = l => `<section class="mc ${l}" aria-label="Puntaje de ${esc(per(b[l]))}"><div class="placa ${l === 'b' ? 'b' : ''}"><span class="t">${esc(per(b[l]))}</span><small>${b.empieza === l && i === 0 ? 'EMPIEZA · ' : ''}TOTAL ${suma(d.puntos, l)}</small></div>
    <div class="nums">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `<button data-ac="punto" data-l="${l}" data-n="${n}" aria-pressed="${p[l] === n}">${n}</button>`).join('')}</div></section>`;
  return `<main><div class="pasos">${b.rondas.map((x, k) => `<button class="t ${k === i ? 'actual' : d.puntos[x.id]?.a && d.puntos[x.id]?.b ? 'lleno' : ''}" data-ac="ir" data-i="${k}" aria-label="Ronda ${k + 1}: ${esc(x.nombre)}"><span>${x.extra ? '+1' : k + 1}</span></button>`).join('')}</div>
    <div class="ronda"><h1 class="t">${esc(r.nombre)}</h1><span class="cinta t">${r.extra ? 'Extra round de ' + esc(per(b[r.lado])) : `Ronda ${i + 1} de ${b.rondas.length}`}</span></div>
    ${mc('a')}${mc('b')}
    <div class="pie"><div class="fila">${boton('Atrás', 'ir', 'sec', `data-i="${i - 1}" ${i ? '' : 'disabled'}`)}${fin ? boton('Revisar', 'revisar', 'b', lista ? '' : 'disabled') : boton('Siguiente', 'ir', '', `data-i="${i + 1}" ${lista ? '' : 'disabled'}`)}</div>
    <button class="enlace" data-ac="extra">Agregar extra round</button></div></main>`;
}

const VOTO = (b, v) => v === 'r' ? 'Réplica' : per(b[v]);
function desglose(b, p, editar) {
  return `<table class="des">${b.rondas.map((r, i) => `<tr><td class="vio">${p[r.id]?.a ?? '–'}</td><td>${editar ? `<button data-ac="ir" data-i="${i}">${esc(r.nombre)}${r.extra ? ' (extra)' : ''}</button>` : esc(r.nombre) + (r.extra ? ' (extra)' : '')}</td><td class="nar">${p[r.id]?.b ?? '–'}</td></tr>`).join('')}<tr class="tot"><td>${suma(p, 'a')}</td><td class="t">Total</td><td>${suma(p, 'b')}</td></tr></table>`;
}
function pRevisar(b, d) {
  const v = voto(d.puntos);
  return `<main><h1 class="t centro" style="font-size:24px">Revisá tu voto</h1>${versus(b)}
    <div class="caja" style="padding:4px 12px">${desglose(b, d.puntos, true)}</div>
    <p class="chico centro">Tocá una ronda para cambiarla. Si jugaron Bonus o Penalización sobre tu puntaje, corregilo acá.</p>
    <div class="pie fijo">${boton(v === 'r' ? 'Enviar réplica' : 'Votar a ' + esc(per(b[v])), 'enviar', v === 'a' ? '' : 'b', completa(b, d.puntos) ? '' : 'disabled')}<button class="enlace" data-ac="extra">Agregar extra round</button></div></main>`;
}

function votosJurado(b) {
  return `<div class="caja">${b.jurados.map(j => { const p = b.boletas?.[j] || {}; return `<div class="jur"><span class="t">${esc(per(j))}</span><span>${suma(p, 'a')} - ${suma(p, 'b')}</span><span class="t ${voto(p) === 'a' ? 'vio' : voto(p) === 'b' ? 'nar' : ''}" style="font-size:13px">${esc(VOTO(b, voto(p)))}</span></div>`; }).join('')}</div>`;
}
function pReplica(b, soy) {
  return `<main class="medio"><h1 class="t centro nar" style="font-size:40px">Réplica${b.replica_n > 1 ? ' ' + b.replica_n : ''}</h1>${votosJurado(b)}
    ${b.replica_n > 1 ? '<p class="chico centro">La réplica anterior quedó empatada. Se vota de nuevo.</p>' : ''}
    ${soy ? `<p class="centro">${b.mi_replica ? `Votaste a ${esc(per(b[b.mi_replica]))}. Podés cambiarlo hasta que voten todos.` : 'Cuando termine la réplica, elegí quién la ganó.'}</p>
      ${['a', 'b'].map(l => boton(esc(per(b[l])) + (b.mi_replica === l ? ' ✓' : ''), 'replica', (l === 'b' ? 'b' : ''), `data-l="${l}" aria-pressed="${b.mi_replica === l}" style="font-size:24px;min-height:74px"`)).join('')}` : versus(b)}
    <p class="chico centro">Votaron ${b.listos.length} de ${b.jurados.length}</p>${E.org ? boton('Opciones de la batalla', 'opciones', 'sec', `data-id="${b.id}"`) : ''}</main>`;
}

function resultado(b) {
  const g = b.ganador, p = g === 'a' ? 'b' : 'a', rep = b.tipo === 'replica';
  return `<p class="t centro" style="font-size:14px">Batalla ${b.id} · ${rep ? 'Ganó en réplica' : 'Victoria directa'}</p>
    <div class="placa t ganador ${g === 'b' ? 'b' : ''}">${esc(per(b[g]))}</div>
    <p class="centro">${esc(per(b[g]))} suma ${rep ? 2 : 3} puntos${rep ? ` y ${esc(per(b[p]))} suma 1` : ''}.</p>
    ${votosJurado(b)}${boton('Ver detalle', 'detalle', 'sec', `data-id="${b.id}"`)}`;
}

function posiciones() {
  const t = Object.fromEntries(E.personas.filter(p => p.compite).map(p => [p.id, { id: p.id, pj: 0, g: 0, gr: 0, pr: 0, p: 0, ptb: 0, pts: 0 }]));
  for (const b of E.batallas) if (b.estado === 'final') {
    const w = t[b[b.ganador]], l = t[b[b.ganador === 'a' ? 'b' : 'a']];
    w.pj++; l.pj++;
    if (b.tipo === 'directa') { w.g++; w.pts += 3; l.p++; } else { w.gr++; w.pts += 2; l.pr++; l.pts += 1; }
    for (const j of b.jurados) for (const s of ['a', 'b']) t[b[s]].ptb += suma(b.boletas?.[j], s);
  }
  return Object.values(t).sort((x, y) => y.pts - x.pts || y.ptb - x.ptb);
}
function pTabla() {
  const t = posiciones(), n = E.batallas.filter(b => b.estado === 'final').length;
  return `<main><h1 class="t" style="font-size:28px">Posiciones</h1><p class="chico">${n} de ${E.batallas.length} batallas jugadas</p>
    <div class="caja" style="padding:4px 8px"><table class="pos"><tr><th>#</th><th>MC</th><th>PJ</th><th>G</th><th>GR</th><th>PR</th><th>P</th><th>PTB</th><th>PTS</th></tr>
    ${t.map((p, i) => `<tr class="${i === 0 && p.pj ? 'uno' : ''}"><td>${i + 1}</td><td class="t">${esc(per(p.id))}</td><td>${p.pj}</td><td>${p.g}</td><td>${p.gr}</td><td>${p.pr}</td><td>${p.p}</td><td>${p.ptb}</td><td class="t">${p.pts}</td></tr>`).join('')}</table></div>
    <p class="chico">G ganadas (3 puntos), GR ganadas en réplica (2), PR perdidas en réplica (1), P perdidas (0). PTB es la suma de puntos de los jurados y desempata.</p></main>`;
}

function pFixture() {
  return `<main><h1 class="t" style="font-size:28px">Fixture</h1><ul class="lista">${E.batallas.map(b => {
    const f = b.estado === 'final', v = enCurso(b);
    const nom = l => `<span class="t ${f && b.ganador !== l ? 'pierde' : ''}">${esc(per(b[l]))}</span>`;
    const nota = f ? `Ganó ${esc(per(b[b.ganador]))}${b.tipo === 'replica' ? ' en réplica' : ''}` : v ? (b.estado === 'espera' ? 'Esperando a los jurados' : 'Votación abierta') : E.org ? 'Tocá para abrirla' : 'Pendiente';
    return `<li><button class="pelea ${f ? 'fin' : v ? 'viva' : ''}" data-ac="${f ? 'detalle' : v ? (E.org ? 'opciones' : 'tab') : 'abrir'}" data-id="${b.id}" data-v="votar" ${!f && !v && !E.org ? 'disabled' : ''}><span class="n t">${b.id}</span><span>${nom('a')} <small>vs</small> ${nom('b')}<br><small>${nota}</small></span><span class="nar">${f || v || E.org ? '›' : ''}</span></button></li>`;
  }).join('')}</ul></main>`;
}

/* ---------- Hojas ---------- */
let focoAntes;
function abrirHoja(h) { focoAntes = document.activeElement; const e = $('#hoja'); e.innerHTML = `<div role="dialog" aria-modal="true">${h}<button class="enlace" data-ac="cerrar">Cerrar</button></div>`; e.hidden = false; e.firstChild.tabIndex = -1; e.firstChild.focus({ preventScroll: true }); }
function cerrarHoja() { $('#hoja').hidden = true; $('#hoja').innerHTML = ''; focoAntes?.isConnected && focoAntes.focus({ preventScroll: true }); }
const elegir = (g, v, t, on) => `<button class="t" data-ac="elegir" data-g="${g}" data-v="${v}" aria-pressed="${!!on}">${esc(t)}</button>`;
const elegidos = g => [...document.querySelectorAll(`#hoja [data-g="${g}"][aria-pressed=true]`)].map(x => x.dataset.v);
const bat = id => E.batallas.find(b => b.id === +id);

function hojaExtra(b) {
  abrirHoja(`<img class="campana" src="extra.png" alt=""><h2 class="t">Extra round</h2>
    ${extras(b).map(r => `<div class="jur"><span>${esc(r.nombre)}, de ${esc(per(b[r.lado]))}</span><button class="enlace" data-ac="sacarextra" data-r="${r.id}">Quitar</button></div>`).join('')}
    <p class="chico">Suma una ronda al final para todos los jurados. Quien ya había enviado su voto lo completa y lo vuelve a mandar.</p>
    <p class="t" style="font-size:14px">¿Quién jugó la carta?</p><div class="opc">${elegir('lado', 'a', per(b.a))}${elegir('lado', 'b', per(b.b))}</div>
    <p class="t" style="font-size:14px">Formato</p><div class="opc">${['Kickback', '2x2', '4x4', 'Minutos', 'Palabras', 'Random Mode'].map(f => elegir('fmt', f, f)).join('')}</div>
    ${boton('Agregar ronda', 'masextra', 'b', `data-id="${b.id}"`)}`);
}
function hojaAbrir(b) {
  const invito = leer('invito', false);
  abrirHoja(`<h2 class="t">Batalla ${b.id}</h2>${versus(b)}<p class="t" style="font-size:14px">¿Quién empieza?</p><div class="opc">${elegir('emp', 'a', per(b.a))}${elegir('emp', 'b', per(b.b))}</div>
    <p class="t" style="font-size:14px">Jurados</p><div class="opc">${E.personas.filter(p => p.id !== b.a && p.id !== b.b).map(p => elegir('jur', p.id, p.nombre, p.compite || invito)).join('')}</div>
    <p class="chico">Votan los que están en naranja. Sumá al invitado si son cuatro, y sacá al que no esté.</p>${boton('Llamar a los jurados', 'siabrir', 'b', `data-id="${b.id}"`)}`);
}
function hojaOpciones(b) {
  const v = b.estado !== 'final';
  abrirHoja(`<h2 class="t">Batalla ${b.id}</h2>${versus(b)}
    ${v ? `<div class="caja">${b.jurados.map(j => `<div class="jur"><span class="t">${esc(per(j))}</span>${b.jurados.length > 1 && !b.listos.includes(j) ? `<button class="enlace" data-ac="sacarjur" data-id="${b.id}" data-j="${j}">Sacar jurado</button>` : `<span class="chico">${b.listos.includes(j) ? (b.estado === 'espera' ? 'Listo' : 'Ya votó') : 'Falta'}</span>`}</div>`).join('')}</div>` : ''}
    ${b.estado === 'espera' ? boton('Empezar sin esperar', 'empezar', 'sec', `data-id="${b.id}"`) : b.estado === 'votando' ? boton('Extra round', 'extra', 'sec') : boton('Reabrir para corregir', 'seguro', 'sec', `data-id="${b.id}" data-q="reabrir"`)}
    ${boton('Cancelar batalla', 'seguro', 'sec', `data-id="${b.id}" data-q="cancelar"`)}`);
}
function hojaDetalle(b) {
  const rs = b.replicas || [];
  abrirHoja(`<h2 class="t">Batalla ${b.id}</h2>${versus(b)}${b.jurados.map(j => `<p class="t nar" style="font-size:15px">Jurado ${esc(per(j))}</p><div class="caja" style="padding:4px 12px">${desglose(b, b.boletas?.[j] || {})}</div>`).join('')}
    ${rs.length ? `<p class="t nar" style="font-size:15px">Réplica</p><div class="caja">${rs.map(r => `<div class="jur"><span class="t">${esc(per(r.jurado))}</span><span>${esc(per(b[r.voto]))}</span></div>`).join('')}</div>` : ''}
    ${E.org ? boton('Reabrir para corregir', 'seguro', 'sec', `data-id="${b.id}" data-q="reabrir"`) + boton('Anular batalla', 'seguro', 'sec', `data-id="${b.id}" data-q="cancelar"`) : ''}`);
}
const instalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function hojaInstalar() {
  const pasos = esIOS
    ? ['Abrí este link en Safari.', 'Tocá el botón Compartir (el cuadrado con la flecha para arriba).', 'Bajá y tocá "Agregar a inicio", y después "Agregar".', 'Abrila desde el ícono de FMP. Te pide el código una vez más.']
    : ['Abrí este link en Chrome.', 'Tocá los tres puntitos de arriba a la derecha.', 'Tocá "Instalar app" o "Agregar a pantalla principal".', 'Abrila desde el ícono de FMP.'];
  abrirHoja(`<h2 class="t">Instalar la app</h2>${instalador ? `<p>Te queda el ícono de FMP en el celular, como cualquier otra app.</p>${boton('Instalar ahora', 'instalar', 'b')}`
    : `<ol class="pasosinst">${pasos.map(p => `<li>${p}</li>`).join('')}</ol>`}
    <p class="chico">También podés usarla desde el navegador sin instalarla. Funciona igual.</p>`);
}
function hojaCuenta() {
  abrirHoja(`<h2 class="t">${esc(per(E.yo))}</h2>
    ${instalada() ? '' : boton('Instalar en el celular', 'comoinstalar', 'sec')}
    ${E.org ? `<p class="t nar" style="font-size:15px">Códigos de cada uno</p><div class="caja">${E.personas.map(p => `<div class="jur"><span class="t">${esc(p.nombre)}</span><span class="codigo">${esc(p.codigo)}</span><button class="enlace" data-ac="pasar" data-id="${p.id}">Pasar</button></div>`).join('')}</div><p class="chico">Pasale a cada uno solo el suyo.</p><label class="chico" for="nomi">Nombre del jurado invitado</label><input id="nomi" maxlength="12" autocomplete="off" value="${esc(per('invitado'))}">${boton('Guardar nombre', 'nombre', 'sec')}${boton('Reiniciar todas las batallas', 'seguro', 'sec', 'data-q="reiniciar"')}`
      : `<label class="chico" for="corg">¿Sos el organizador? Poné tu código para abrir batallas.</label><input id="corg" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12">${boton('Activar', 'org', 'sec')}`}
    <button class="enlace" data-ac="seguro" data-q="salir">Salir de esta cuenta</button>`);
}

/* ---------- Acciones ---------- */
async function hacer(f, ok) {
  if (ocupado) return; ocupado = true;
  try { await f(); cerrarHoja(); if (ok) avisar(ok); } catch (e) { avisar(texto(e)); }
  ocupado = false; await traer();
}
const PREG = {
  reabrir: ['¿Reabrir la votación?', 'Se guardan los puntajes, pero cada jurado tiene que revisar y enviar de nuevo. El resultado sale de la tabla hasta entonces.', 'Reabrir'],
  cancelar: ['¿Cancelar esta batalla?', 'Se borran todos sus votos y vuelve a quedar pendiente. No se puede deshacer.', 'Sí, borrar votos'],
  reiniciar: ['¿Reiniciar todo de cero?', 'Se borran los votos y resultados de las 10 batallas, y la tabla vuelve a cero. Los códigos y los nombres quedan igual. No se puede deshacer.', 'Sí, borrar todo'],
  salir: ['¿Salir de la cuenta?', 'Para volver a entrar vas a necesitar tu código.', 'Salir'],
};
const AC = {
  tab: t => { tab = t.dataset.v; pintar(); scrollTo(0, 0); },
  cerrar: cerrarHoja, cuenta: hojaCuenta,
  punto: t => {
    const b = viva(); if (b?.estado !== 'votando') return;
    const d = borrador(b), r = b.rondas[Math.min(d.ronda, b.rondas.length - 1)];
    d.puntos = { ...d.puntos, [r.id]: { ...d.puntos[r.id], [t.dataset.l]: +t.dataset.n } }; d.sucio = true;
    poner(claveB(b), d); pintar();
    document.querySelector(`[data-ac=punto][data-l=${t.dataset.l}][data-n="${t.dataset.n}"]`)?.focus({ preventScroll: true });
    sincronizar(b).catch(() => { if (!conectado) pintar(); });
  },
  ir: t => { const b = viva(); if (!b) return; const d = borrador(b); d.ronda = Math.max(0, Math.min(+t.dataset.i, b.rondas.length - 1)); poner(claveB(b), d); revisando = false; pintar(); scrollTo(0, 0); },
  revisar: () => { const b = viva(), d = borrador(b); if (!completa(b, d.puntos)) { irAFaltante(b); avisar('Falta puntuar esta ronda.'); } else revisando = true; pintar(); scrollTo(0, 0); },
  enviar: async () => { const b = viva(), d = borrador(b); d.enviar = true; poner(claveB(b), d); revisando = false; pintar(); await sincronizar(b).catch(() => {}); traer(); },
  corregir: () => { const b = viva(); const d = leer(claveB(b)); if (d?.enviar) { d.enviar = false; d.sucio = true; poner(claveB(b), d); }
    hacer(async () => { await encolar(() => rpc('corregir', { p_codigo: codigo, p_batalla: b.id })); revisando = true; }); },
  replica: t => { const b = viva(); hacer(() => rpc('votar_replica', { p_codigo: codigo, p_batalla: b.id, p_n: b.replica_n, p_voto: t.dataset.l })); },
  listo: t => { const b = viva(); hacer(() => rpc('listo', { p_codigo: codigo, p_batalla: b.id, p_listo: t.dataset.si === '1' })); },
  empezar: t => hacer(() => rpc('org_empezar', { p_org: org, p_batalla: +t.dataset.id })),
  nombre: () => { const n = $('#nomi').value; hacer(() => rpc('org_nombre', { p_org: org, p_nombre: n }), 'Nombre guardado'); },
  extra: () => hojaExtra(viva()),
  elegir: t => { const g = t.dataset.g; if (g === 'jur') return t.setAttribute('aria-pressed', t.getAttribute('aria-pressed') !== 'true'); document.querySelectorAll(`#hoja [data-g="${g}"]`).forEach(x => x.setAttribute('aria-pressed', x === t)); },
  masextra: t => { const [l] = elegidos('lado'), [f] = elegidos('fmt'); if (!l) return avisar('Elegí quién jugó la carta.'); if (!f) return avisar('Elegí el formato.'); hacer(() => rpc('extra', { p_codigo: codigo, p_org: org, p_batalla: +t.dataset.id, p_formato: f, p_lado: l })); },
  sacarextra: t => hacer(async () => { const b = viva(); await rpc('quitar_extra', { p_codigo: codigo, p_org: org, p_batalla: b.id, p_ronda: t.dataset.r }); const d = leer(claveB(b)); if (d) { delete d.puntos[t.dataset.r]; poner(claveB(b), d); } }, 'Se quitó el extra round'),
  abrir: t => hojaAbrir(bat(t.dataset.id)), opciones: t => hojaOpciones(bat(t.dataset.id)), detalle: t => hojaDetalle(bat(t.dataset.id)),
  siabrir: t => { const [e] = elegidos('emp'), j = elegidos('jur'); if (!e) return avisar('Elegí quién empieza.'); if (!j.length) return avisar(ERRORES.FALTAN_JURADOS); poner('invito', j.includes('invitado')); tab = 'votar'; hacer(() => rpc('org_abrir', { p_org: org, p_batalla: +t.dataset.id, p_empieza: e, p_jurados: j })); },
  sacarjur: t => hacer(() => rpc('org_quitar_jurado', { p_org: org, p_batalla: +t.dataset.id, p_jurado: t.dataset.j }), 'Jurado quitado'),
  seguro: t => { const [h, x, s] = PREG[t.dataset.q]; abrirHoja(`<h2 class="t">${h}</h2><p>${x}</p>${boton(s, t.dataset.q, 'b', `data-id="${t.dataset.id || ''}"`)}`); },
  reabrir: t => hacer(() => rpc('org_reabrir', { p_org: org, p_batalla: +t.dataset.id })),
  cancelar: t => hacer(() => rpc('org_cancelar', { p_org: org, p_batalla: +t.dataset.id })),
  reiniciar: () => hacer(() => rpc('org_reiniciar', { p_org: org }), 'Todo quedó en cero'),
  comoinstalar: hojaInstalar,
  sinbanda: () => { poner('sininstalar', true); pintar(); },
  salir,
  org: async () => { const c = $('#corg').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); try { const n = await rpc('estado', { p_codigo: codigo, p_org: c }); if (!n.org) throw new Error('SOLO_ORGANIZADOR'); org = c; poner('org', c); E = n; poner('estado', n); pintar(); hojaCuenta(); } catch (e) { avisar(texto(e)); } },
  pasar: async t => { const p = E.personas.find(x => x.id === t.dataset.id), m = `${p.nombre}, entrá a votar en FMP: ${location.origin}${location.pathname}#c=${p.codigo}\nTu código: ${p.codigo}`;
    try { if (navigator.share) await navigator.share({ text: m }); else { await navigator.clipboard.writeText(m); avisar('Mensaje copiado. Pegalo en su chat.'); } } catch (e) { if (e.name !== 'AbortError') avisar('No se pudo copiar. Pasale el código a mano.'); } },
  instalar: async () => { instalador.prompt(); await instalador.userChoice; instalador = null; cerrarHoja(); },
};
document.addEventListener('click', ev => { if (ev.target.id === 'hoja') return cerrarHoja(); const t = ev.target.closest('[data-ac]'); if (t && !t.disabled) AC[t.dataset.ac]?.(t); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('#hoja').hidden) cerrarHoja(); });
addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); instalador = ev; });
addEventListener('appinstalled', () => { instalador = null; cerrarHoja(); avisar('Listo. Buscá el ícono de FMP en tu celular.'); if (E) pintar(); });

/* ---------- Arranque ---------- */
const link = location.hash.match(/^#c=([A-Za-z0-9]+)/)?.[1];
if (link) history.replaceState(null, '', location.pathname);
conectado = navigator.onLine;
pintar();
if (link && link !== codigo) entrar(link); else volver();
if ('serviceWorker' in navigator && (location.protocol === 'https:')) navigator.serviceWorker.register('sw.js');
