// FisioVoz – controlador da interface (SPA sem framework, roda offline como PWA).
import { CAMPOS, SECOES, CAMPO_POR_KEY, APP_VERSAO, calcularIMC } from './schema.js';
import * as db from './db.js';
import { Gravador, gravarPor, blobParaPCM16k } from './audio.js';
import { analisarQuadros, nivelRuido, limiarDeFala, janelas, montarModelo, qualidadeSeparacao, atribuirJanelas, rotularSegmentos, amostraDeVoz, SR } from './speaker.js';
import { perfilRuido, reduzirRuido, relacaoVozRuido, rotuloVozRuido, intervalosDaSessao, compactar, tempoOriginal } from './denoise.js';
import { PATOLOGIAS_PADRAO, ROTEIRO_COMUM, AREAS, extrairRoteiro, sugerirPatologia, agregar, estudosDaPatologia } from './patologias.js';
import { extrair, FALANTES, DIAGNOSTICOS, NLP_VERSAO } from './nlp.js';
import { avaliarEstudos, deveNotificar, montarMensagem, montarNotificacao, emailsDoEstudo, estudosParaPlanilha, estudosDaPlanilha, linkWhatsApp, linkEmail, STATUS, RESPOSTAS } from './research.js';
import { criarFila } from './fila.js';
import { completude, chavePaciente, historico, evolucao } from './qualidade.js';
import { achatar, linhasAnamneseEspecifica, linhasIdentificadas, linhasTranscricao, linhasNotificacoes, linhasPseudonimizadas, linhasDicionario, paraCSV, baixar, baixarXLSX } from './export.js';
import { enviarParaPlanilha } from './sync.js';
import { EXEMPLO_SEGMENTOS } from './exemplo.js';

// ------------------------------------------------------------------ utilidades
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const CONF = { alta: 'alta', media: 'média', baixa: 'baixa' };
const tempo = (s) => (s == null ? '--:--' : `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
const dataBR = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');

function toast(msg, tipo = '') {
  const el = document.createElement('div');
  el.className = 't ' + tipo;
  el.textContent = msg;
  $('#toast').appendChild(el);
  setTimeout(() => el.remove(), tipo === 'erro' ? 7000 : 3500);
}

let cfg = null;
let promptInstalacao = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  promptInstalacao = e;
  if ((location.hash || '#/') === '#/') telaInicio();
});
window.addEventListener('appinstalled', () => { promptInstalacao = null; toast('FisioVoz instalado na tela inicial.'); });
const instalado = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
const ehIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function ocultouInstalacao() { try { return localStorage.getItem('fisiovoz_ocultar_instalar') === '1'; } catch { return false; } }

function cartaoInstalacao() {
  if (instalado() || ocultouInstalacao()) return '';
  const como = promptInstalacao
    ? '<button class="btn-pri btn-peq" id="bInstalar">Instalar no celular</button>'
    : ehIOS()
      ? '<p class="sec" style="margin:4px 0;font-size:.9rem">No <strong>Safari</strong>, toque em <strong>Compartilhar</strong> (quadrado com seta ↑) e depois em <strong>Adicionar à Tela de Início</strong>.</p>'
      : '<p class="sec" style="margin:4px 0;font-size:.9rem">No <strong>Chrome</strong>, toque no menu <strong>⋮</strong> e depois em <strong>Instalar app</strong> (ou <strong>Adicionar à tela inicial</strong>).</p>';
  return `<div class="card"><div class="linha entre"><strong>Instale o FisioVoz no celular</strong><button class="btn-link" id="bOcultarInst">Ocultar</button></div>
    <p class="sec" style="margin:4px 0;font-size:.9rem">Abre como aplicativo, em tela cheia, e funciona sem internet.</p>${como}</div>`;
}
let sessao = null; // avaliação em andamento
let gravadorAtivo = null;

window.addEventListener('beforeunload', (e) => {
  if (gravadorAtivo || (sessao && ['gravacao', 'processamento', 'revisao'].includes(sessao.etapa) && !sessao.salvo)) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ------------------------------------------------------------------ roteamento
async function rota() {
  const [h, consulta = ''] = (location.hash.replace(/^#/, '') || '/').split('?');
  const [, base, ...resto] = h.split('/');
  const arg = resto.join('/');
  const ativa = base === 'avaliacao' ? '' : base === 'patologia' ? 'patologias' : base || '';
  $$('.abas a').forEach((a) => a.classList.toggle('ativo', a.dataset.rota === '/' + ativa));
  $('#instituicao').textContent = cfg.instituicao || '';
  window.scrollTo(0, 0);
  try {
    if (!base) return await telaInicio();
    if (base === 'nova') return await telaNova();
    if (base === 'avaliacao') return await telaAvaliacao(arg);
    if (base === 'pesquisa') return await telaPesquisa();
    if (base === 'patologias') return await telaPatologias();
    if (base === 'paciente') return await telaPaciente(decodeURIComponent(arg));
    if (base === 'patologia') return await telaPatologia(arg.split('/').map(decodeURIComponent).join('/'));
    if (base === 'dados') return await telaDados();
    if (base === 'config') return await telaConfig(new URLSearchParams(consulta).get('equipe'));
    if (base === 'equipe') return await telaEquipe();
    location.hash = '#/';
  } catch (err) {
    console.error(err);
    app.innerHTML = `<div class="alerta erro">Erro: ${esc(err.message)}</div>`;
  }
}

// ------------------------------------------------------------------ INÍCIO
async function telaInicio() {
  const avs = (await db.listar('avaliacoes')).sort((a, b) => (b.criado_em || '').localeCompare(a.criado_em || ''));
  const rasc = await db.obter('rascunhos', 'atual').catch(() => null);
  const mostrarRasc = rasc && !(sessao && sessao.id === rasc.sessao?.id);
  const numero = {};
  for (const ch of new Set(avs.map((a) => chavePaciente(a.valores)).filter(Boolean))) for (const h of historico(avs, ch)) numero[h.registro.id] = h.numero;
  app.innerHTML = `
    ${cartaoInstalacao()}
    ${mostrarRasc ? `<div class="card destaque"><strong>Gravação interrompida encontrada</strong>
      <p class="sec" style="margin:4px 0 8px">${dataBR(rasc.salvo_em)} · cerca de ${Math.max(1, Math.round((rasc.segundos || 0) / 60))} min gravados. O áudio ficou guardado no aparelho.</p>
      <div class="linha"><button class="btn-pri btn-peq" id="bRecup">Recuperar e processar</button><button class="btn-peq btn-perigo" id="bDescRasc">Descartar</button></div></div>` : ''}
    ${cfg.papel === 'moderador' && cfg.appsScriptUrl ? `<div class="card destaque"><strong>Moderação</strong>
      <div class="linha" style="margin-top:8px"><a class="btn btn-pri btn-peq" href="#/equipe">Equipe e acessos</a><a class="btn btn-peq" href="#/pesquisa">Estudos</a><a class="btn btn-peq" href="#/patologias">Roteiros das patologias</a></div></div>` : ''}
    ${cfg.acessoBloqueado ? '<div class="alerta erro">Seu acesso à planilha da equipe foi desativado pelo moderador. As avaliações ficam só neste aparelho.</div>' : ''}
    ${!cfg.fisioterapeuta ? `<div class="alerta aviso">Configure seu nome e CREFITO antes da primeira avaliação. <a href="#/config">Abrir configurações</a></div>` : ''}
    ${sessao && !sessao.salvo ? `<div class="card destaque linha entre"><span>Há uma avaliação em andamento.</span><a class="btn btn-pri btn-peq" href="#/nova">Continuar</a></div>` : ''}
    <div class="card">
      <h1>Avaliação fisioterapêutica por voz</h1>
      <p class="sec">Calibre as vozes, grave a avaliação e revise o formulário preenchido automaticamente. A transcrição roda no próprio aparelho.</p>
      <div class="linha" style="margin-top:10px">
        <button class="btn-pri" id="bNova">Nova avaliação</button>
        <button id="bDemo">Testar com exemplo</button>
      </div>
    </div>
    <div class="linha entre"><h2>Avaliações (${avs.length})</h2></div>
    <input type="text" id="busca" placeholder="Buscar por nome, prontuário ou patologia" aria-label="Buscar">
    <div class="lista-av" id="lista" style="margin-top:10px"></div>`;
  const desenhar = (filtro = '') => {
    const f = filtro.toLowerCase();
    const it = avs.filter((a) => !f || JSON.stringify([a.valores?.paciente_nome, a.valores?.prontuario, a.valores?.diagnostico_principal]).toLowerCase().includes(f));
    $('#lista').innerHTML = it.length ? it.map((a) => `
      <a class="card item" href="#/avaliacao/${esc(a.id)}">
        <div class="linha entre"><strong>${esc(a.valores?.paciente_nome || 'Sem nome')}</strong><span class="chip ${a.sincronizado ? 'ok' : ''}">${a.sincronizado ? 'na planilha' : 'local'}</span></div>
        <div class="sec">${esc(a.valores?.diagnostico_principal || 'Diagnóstico não informado')} · Pront. ${esc(a.valores?.prontuario || '-')}</div>
        <small>${dataBR(a.criado_em)} · ${esc(a.fisioterapeuta || '')}${numero[a.id] > 1 ? ` · <strong>${numero[a.id]}ª avaliação</strong>` : ''}${a.completude != null ? ` · ${a.completude}% completa` : ''}</small>
      </a>`).join('') : `<p class="vazio">${avs.length ? 'Nada encontrado.' : 'Nenhuma avaliação salva ainda.'}</p>`;
  };
  desenhar();
  $('#busca').oninput = (e) => desenhar(e.target.value);
  if ($('#bInstalar')) $('#bInstalar').onclick = async () => {
    promptInstalacao.prompt();
    await promptInstalacao.userChoice.catch(() => {});
    promptInstalacao = null;
    telaInicio();
  };
  if ($('#bOcultarInst')) $('#bOcultarInst').onclick = () => { try { localStorage.setItem('fisiovoz_ocultar_instalar', '1'); } catch { /* sem armazenamento */ } telaInicio(); };
  if ($('#bRecup')) $('#bRecup').onclick = () => {
    sessao = { ...rasc.sessao, audioBlob: rasc.blob, etapa: 'processamento', salvo: false };
    location.hash = '#/nova';
  };
  if ($('#bDescRasc')) $('#bDescRasc').onclick = async () => {
    if (!confirm('Descartar a gravação interrompida? O áudio será apagado deste aparelho.')) return;
    await db.remover('rascunhos', 'atual');
    telaInicio();
  };
  $('#bNova').onclick = () => {
    if (sessao && !sessao.salvo && sessao.etapa !== 'consentimento' && !confirm('Descartar a avaliação em andamento e começar outra?')) return;
    novaSessao();
    location.hash = '#/nova';
  };
  $('#bDemo').onclick = async () => {
    await patologias();
    novaSessao();
    sessao.demo = true;
    sessao.consentimento = { gravacao: true, tipo: 'demonstração', pesquisa: true };
    sessao.segmentos = EXEMPLO_SEGMENTOS.map((s) => ({ ...s }));
    sessao.duracao = 58;
    sessao.separacao = { indice: 1.8, rotulo: 'boa (exemplo)' };
    sessao.modelo_asr = 'exemplo (sem áudio)';
    aplicarExtracao(true);
    sessao.etapa = 'revisao';
    location.hash = '#/nova';
  };
}

function novaSessao() {
  sessao = {
    id: db.novoId('av_'),
    criado_em: new Date().toISOString(),
    etapa: 'consentimento',
    consentimento: { gravacao: false, tipo: 'verbal', pesquisa: false },
    amostras: {},
    ruido: null,
    modelo: null,
    separacao: null,
    valores: {},
    editados: [],
    camposAuto: [],
    extracao: null,
    segmentos: [],
    patologiaId: null,
    patologiaSugerida: false,
    roteiro: {},
    roteiroAuto: {},
    editadosRoteiro: [],
    snr: {},
    perfilRuido: null,
    portao: null,
  };
}

let _pats = null;
async function patologias() { _pats = (await db.listar('patologias')).sort((a, b) => a.nome.localeCompare(b.nome)); return _pats; }
const patAtual = () => (_pats || []).find((p) => p.id === sessao?.patologiaId) || null;

// ------------------------------------------------------------------ NOVA AVALIAÇÃO (assistente)
const ETAPAS = ['consentimento', 'calibracao', 'gravacao', 'processamento', 'revisao', 'pesquisa'];
function barraPassos() {
  const i = ETAPAS.indexOf(sessao.etapa);
  return `<div class="passos" aria-label="Etapa ${i + 1} de ${ETAPAS.length}">${ETAPAS.map((_, k) => `<span class="${k <= i ? 'feito' : ''}"></span>`).join('')}</div>`;
}

async function telaNova() {
  if (!cfg.fisioterapeuta && !sessao?.demo) {
    app.innerHTML = `<div class="alerta aviso">Antes de avaliar, informe seu nome e CREFITO em <a href="#/config">Configurações</a>. Eles identificam o avaliador na planilha e nas notificações de pesquisa.</div>`;
    return;
  }
  if (!sessao) novaSessao();
  await patologias();
  const f = { consentimento: etapaConsentimento, calibracao: etapaCalibracao, gravacao: etapaGravacao, processamento: etapaProcessamento, revisao: etapaRevisao, pesquisa: etapaPesquisa }[sessao.etapa];
  await f();
}
function irPara(etapa) { sessao.etapa = etapa; telaNova(); window.scrollTo(0, 0); }

// 1. Consentimento
async function etapaConsentimento() {
  await patologias();
  const c = sessao.consentimento;
  app.innerHTML = `${barraPassos()}
    <h1>1. Consentimento</h1>
    <div class="card">
      <p>Explique ao paciente que a avaliação será gravada para gerar o registro clínico, que o áudio é processado no próprio celular e que os dados ficam no banco de dados do serviço, conforme a LGPD.</p>
      <label class="check"><input type="checkbox" id="cGrav" ${c.gravacao ? 'checked' : ''}> O paciente (ou responsável legal) foi informado e <strong>consentiu com a gravação</strong>.</label>
      <div class="campo"><label for="cTipo">Forma do consentimento</label>
        <select id="cTipo"><option value="verbal">Verbal, registrado no prontuário</option><option value="tcle">TCLE assinado</option><option value="responsavel">Responsável legal</option></select></div>
      <label class="check"><input type="checkbox" id="cPesq" ${c.pesquisa ? 'checked' : ''}> O paciente aceita ser <strong>contatado por pesquisadores</strong> do serviço (pré-triagem para estudos). <small>Opcional. Sem este aceite, nenhuma notificação de pesquisa é enviada.</small></label>
    </div>
    <div class="card">
      <label for="cPat">Patologia / motivo do encaminhamento (opcional)</label>
      <select id="cPat"><option value="">Identificar pela fala</option>${(_pats || []).filter((p) => p.ativo !== false).map((p) => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join('')}</select>
      <small class="sec">Se já souber, o roteiro de anamnese específico aparece durante a gravação.</small>
    </div>
    <button class="btn-pri btn-bloco" id="bOk">Continuar para calibração de vozes</button>`;
  $('#cTipo').value = c.tipo;
  $('#cPat').value = sessao.patologiaId || '';
  const atualizar = () => { $('#bOk').disabled = !$('#cGrav').checked; };
  $('#cGrav').onchange = atualizar;
  atualizar();
  $('#bOk').onclick = () => {
    sessao.consentimento = { gravacao: $('#cGrav').checked, tipo: $('#cTipo').value, pesquisa: $('#cPesq').checked, registrado_em: new Date().toISOString() };
    sessao.patologiaId = $('#cPat').value || null;
    sessao.patologiaSugerida = false;
    irPara('calibracao');
  };
}

// 2. Calibração de vozes – ORDEM FIXA: 1º ruído da sala, 2º fisioterapeuta, 3º paciente, 4º acompanhante
const CALIB = {
  ruido: { ordem: 1, titulo: 'Ruído da sala', seg: 5, instr: 'Ninguém fala por 5 segundos, mas deixe a sala como ela é (conversas ao fundo, monitores, ar-condicionado). O app aprende esse barulho para removê-lo depois. Deixe o celular na posição em que ficará durante a avaliação.' },
  fisio: { ordem: 2, titulo: 'Voz do fisioterapeuta', seg: 10, instr: 'Leia em voz normal: “Bom dia, sou fisioterapeuta e vou realizar a sua avaliação hoje. Vou fazer algumas perguntas sobre a sua saúde e alguns testes simples.”' },
  paciente: { ordem: 3, titulo: 'Voz do paciente', seg: 10, instr: 'Peça ao paciente para falar por cerca de 10 segundos, por exemplo contar de 1 a 20 ou contar como está se sentindo hoje.' },
  acompanhante: { ordem: 4, titulo: 'Voz do acompanhante (opcional)', seg: 10, instr: 'Se houver acompanhante que vai responder perguntas, peça que fale por cerca de 10 segundos.' },
};
const ANTERIOR = { ruido: null, fisio: 'ruido', paciente: 'fisio', acompanhante: 'paciente' };
const feito = (k) => (k === 'ruido' ? sessao.ruido != null : !!sessao.amostras[k]);

async function etapaCalibracao() {
  const perfilSalvo = await db.obter('perfis_voz', 'fisio:' + cfg.fisioterapeuta);
  const st = (k) => {
    if (!feito(k)) return `<span class="chip">${k === 'acompanhante' ? 'opcional' : 'pendente'}</span>`;
    if (k === 'ruido') return `<span class="chip ok">perfil do ruído salvo</span>`;
    const snr = sessao.snr[k];
    if (snr == null) return `<span class="chip ok">perfil carregado</span>`;
    const r = rotuloVozRuido(snr);
    return `<span class="chip ${r.cls}">voz/ruído ${snr} dB</span>`;
  };
  const q = sessao.separacao;
  app.innerHTML = `${barraPassos()}
    <h1>2. Alinhamento das vozes</h1>
    <p class="sec">Siga a ordem. O app aprende o <strong>barulho da sala</strong> e depois as <strong>vozes de quem participa</strong>. Na avaliação, o ruído é removido e só os trechos do fisioterapeuta e do paciente seguem para a transcrição. As demais vozes da sala ficam fora do prontuário.</p>
    <div class="calib">
      ${Object.entries(CALIB).map(([k, c]) => {
        const liberado = !ANTERIOR[k] || feito(ANTERIOR[k]);
        return `
        <div class="card" id="cal-${k}" ${liberado ? '' : 'style="opacity:.6"'}>
          <div class="linha entre"><h3>${c.ordem}º · ${c.titulo}</h3>${st(k)}</div>
          <p class="sec" style="font-size:.9rem">${c.instr}</p>
          <div class="medidor oculto"><div class="nivel"><i></i></div><span class="contagem num"></span></div>
          <div class="linha" style="margin-top:8px">
            <button class="btn-peq" data-gravar="${k}" ${liberado ? '' : 'disabled'}>${feito(k) ? 'Gravar novamente' : `Gravar ${c.seg} s`}</button>
            ${k === 'fisio' && perfilSalvo && liberado ? `<button class="btn-peq" id="bPerfil">Usar meu perfil salvo</button>` : ''}
          </div>
          ${!liberado ? `<small class="sec">Faça antes a etapa ${c.ordem - 1}.</small>` : ''}
          ${k !== 'ruido' && sessao.snr[k] != null && sessao.snr[k] < 8 ? `<div class="alerta erro">Voz pouco acima do ruído (${sessao.snr[k]} dB). Aproxime o celular de quem fala (30–50 cm) e grave novamente.</div>` : ''}
          <div class="estado"></div>
        </div>`;
      }).join('')}
    </div>
    ${q ? `<div class="alerta ${q.rotulo === 'boa' ? 'ok' : q.rotulo === 'moderada' ? 'aviso' : 'erro'}" style="margin-top:12px">
      Separação entre as vozes: <strong>${q.rotulo}</strong> (índice ${q.indice}).
      ${q.rotulo === 'baixa' ? 'As vozes estão parecidas para o app. Repita as gravações mais perto do celular, ou siga mesmo assim e corrija os falantes na revisão.' : ''}</div>` : ''}
    <label class="check" style="margin-top:12px"><input type="checkbox" id="salvarPerfil" checked> Salvar meu perfil de voz neste aparelho para as próximas avaliações</label>
    <div class="pilha" style="margin-top:12px">
      <button class="btn-pri btn-bloco" id="bSeguir" ${feito('ruido') && feito('fisio') && feito('paciente') ? '' : 'disabled'}>Continuar para a gravação</button>
      <button class="btn-link" id="bPular">Pular calibração (sem filtro de vozes – não recomendado em sala barulhenta)</button>
    </div>`;

  $$('[data-gravar]').forEach((b) => (b.onclick = () => calibrar(b.dataset.gravar)));
  if ($('#bPerfil')) $('#bPerfil').onclick = () => {
    sessao.amostras.fisio = perfilSalvo.vetores;
    sessao.snr.fisio = null;
    atualizarModelo();
    toast('Perfil de voz carregado.');
    etapaCalibracao();
  };
  $('#bSeguir').onclick = async () => {
    if ($('#salvarPerfil').checked && sessao.amostras.fisio && sessao.snr.fisio != null) {
      await db.salvar('perfis_voz', { id: 'fisio:' + cfg.fisioterapeuta, vetores: sessao.amostras.fisio, criado_em: new Date().toISOString() });
    }
    irPara('gravacao');
  };
  $('#bPular').onclick = () => {
    if (!confirm('Sem calibração, o app não remove o ruído da sala nem separa fisioterapeuta, paciente e outras vozes. Continuar?')) return;
    sessao.modelo = null; sessao.separacao = null; sessao.semCalibracao = true;
    irPara('gravacao');
  };
}

function atualizarModelo() {
  const am = Object.fromEntries(Object.entries(sessao.amostras).filter(([, v]) => v?.length));
  if (am.fisio && am.paciente) {
    sessao.modelo = montarModelo(am);
    sessao.separacao = qualidadeSeparacao(sessao.modelo);
  }
}

const limparAudio = (pcm, aoProgresso) => (cfg.reducaoRuido && sessao.perfilRuido ? reduzirRuido(pcm, sessao.perfilRuido, { aoProgresso }) : Promise.resolve(pcm));

async function calibrar(k) {
  const card = $('#cal-' + k);
  const med = $('.medidor', card), barra = $('.nivel i', card), cont = $('.contagem', card), est = $('.estado', card);
  $$('[data-gravar]').forEach((b) => (b.disabled = true));
  med.classList.remove('oculto');
  est.innerHTML = '<small>Gravando…</small>';
  try {
    const blob = await gravarPor(CALIB[k].seg, {
      aoNivel: (r) => (barra.style.width = Math.min(100, r * 400) + '%'),
      aoTique: (s) => (cont.textContent = Math.ceil(s) + ' s'),
    });
    est.innerHTML = '<small>Analisando…</small>';
    const pcm = await blobParaPCM16k(blob);
    if (k === 'ruido') {
      sessao.perfilRuido = perfilRuido(pcm);
      sessao.ruidoBruto = Math.sqrt(pcm.reduce((a, x) => a + x * x, 0) / Math.max(1, pcm.length));
      const limpo = await limparAudio(pcm);
      sessao.ruido = nivelRuido(await analisarQuadros(limpo));
      // Se o ruído foi regravado, as vozes gravadas nesta sessão precisam ser refeitas (dependem do ruído removido).
      for (const v of ['fisio', 'paciente', 'acompanhante']) {
        if (sessao.snr[v] != null) { sessao.amostras[v] = null; sessao.snr[v] = null; }
      }
      sessao.modelo = null; sessao.separacao = null;
      atualizarModelo();
    } else {
      const limpo = await limparAudio(pcm);
      const { vetores, segundosFala } = await amostraDeVoz(limpo, sessao.ruido ?? 0.003);
      // voz (já sem ruído) comparada ao barulho ORIGINAL da sala: quanto a voz se destaca do ambiente
      sessao.snr[k] = relacaoVozRuido(limpo, sessao.ruidoBruto ?? sessao.ruido ?? 0.003);
      if (segundosFala < 2.5 || vetores.length < 6) { sessao.snr[k] = null; throw new Error('Pouca voz detectada acima do ruído da sala. Fale mais perto do celular (30–50 cm) e repita.'); }
      sessao.amostras[k] = vetores;
      atualizarModelo();
    }
    etapaCalibracao();
  } catch (err) {
    console.error(err);
    est.innerHTML = `<div class="alerta erro">${esc(err.message || err)}</div>`;
    $$('[data-gravar]').forEach((b) => (b.disabled = false));
  }
}

// 3. Gravação
async function etapaGravacao() {
  await patologias();
  const pat = patAtual();
  app.innerHTML = `${barraPassos()}
    <h1>${sessao.complemento ? '3. Gravar complemento' : '3. Gravação da avaliação'}</h1>
    ${sessao.semCalibracao ? '<div class="alerta aviso">Sem calibração: as vozes não serão separadas.</div>' : ''}
    ${sessao.complemento ? `<div class="alerta aviso"><strong>Complemento:</strong> pergunte agora o que faltou. O novo trecho será somado à avaliação já transcrita.
      <ul style="margin:6px 0 0;padding-left:18px">${sessao.complemento.faltando.slice(0, 12).map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>` : ''}
    <div class="card" style="text-align:center">
      <button class="gravar" id="bGravar" aria-label="Iniciar gravação"><svg viewBox="0 0 24 24"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z"/></svg><span>Gravar</span></button>
      <div class="cronometro" id="crono">00:00</div>
      <div class="nivel" style="max-width:320px;margin:8px auto"><i id="nivel"></i></div>
      <div id="qualAoVivo" class="sec" style="min-height:1.4em;font-size:.92rem" aria-live="polite"></div>
      <div class="linha" style="justify-content:center;margin-top:10px">
        <button id="bPausa" disabled>Pausar</button>
        <button class="btn-pri" id="bParar" disabled>Finalizar e processar</button>
      </div>
    </div>
    <div class="card">
      <h3>Para melhores resultados</h3>
      <ul class="sec" style="margin:0;padding-left:18px;font-size:.92rem">
        <li>Celular entre você e o paciente, a cerca de 50 cm, com a tela para cima.</li>
        <li>Fale o <strong>nome completo</strong> e o <strong>número do prontuário</strong> em voz alta.</li>
        <li>Dite sinais vitais e escalas: “pressão arterial 120 por 80”, “saturação 95”, “Berg 38”.</li>
        <li>Mantenha a tela ligada até finalizar.</li>
      </ul>
    </div>
    <details class="card" ${sessao.complemento ? '' : 'open'}>
      <summary><strong>Roteiro de anamnese</strong> <small class="sec">(toque para marcar o que já perguntou)</small></summary>
      <h3 style="margin-top:10px">Anamnese comum</h3>
      ${ROTEIRO_COMUM.map((r, i) => `<label class="check"><input type="checkbox" data-rot="c${i}"> ${esc(r.pergunta)}</label>`).join('')}
      ${pat ? `<h3 style="margin-top:10px">Específica – ${esc(pat.nome)}</h3>
        ${pat.roteiro.map((r) => `<label class="check"><input type="checkbox" data-rot="e${esc(r.id)}"> ${esc(r.pergunta)}</label>`).join('')}`
    : '<p class="sec" style="font-size:.9rem">A anamnese específica da patologia será preenchida a partir do diagnóstico identificado na fala (escolha a patologia na etapa 1 para ver o roteiro aqui).</p>'}
    </details>
    <div class="card">
      <label for="arquivo">Ou envie um arquivo de áudio já gravado</label>
      <input type="file" id="arquivo" accept="audio/*">
    </div>`;
  let timer = null, autosave = null;
  const qual = monitorQualidade();
  $('#bGravar').onclick = async () => {
    if (gravadorAtivo) return;
    try {
      gravadorAtivo = new Gravador();
      await gravadorAtivo.iniciar({ aoNivel: (r) => { if ($('#nivel')) $('#nivel').style.width = Math.min(100, r * 400) + '%'; qual(r); } });
      // rascunho a cada 15 s: se o celular desligar ou o app fechar, a gravação pode ser recuperada
      autosave = setInterval(salvarRascunho, 15000);
      $('#bGravar').classList.add('ativo');
      $('#bGravar span').textContent = 'Gravando';
      $('#bPausa').disabled = false; $('#bParar').disabled = false;
      timer = setInterval(() => { if ($('#crono')) $('#crono').textContent = tempo(gravadorAtivo?.segundos || 0); }, 500);
    } catch (err) {
      gravadorAtivo = null;
      toast('Não foi possível acessar o microfone: ' + err.message, 'erro');
    }
  };
  $('#bPausa').onclick = () => {
    if (!gravadorAtivo) return;
    if (gravadorAtivo.estado === 'gravando') { gravadorAtivo.pausar(); $('#bPausa').textContent = 'Retomar'; $('#bGravar').classList.remove('ativo'); }
    else { gravadorAtivo.retomar(); $('#bPausa').textContent = 'Pausar'; $('#bGravar').classList.add('ativo'); }
  };
  $('#bParar').onclick = async () => {
    clearInterval(timer); clearInterval(autosave);
    const dur = gravadorAtivo.segundos;
    sessao.audioBlob = await gravadorAtivo.parar();
    gravadorAtivo = null;
    if (sessao.complemento) sessao.complemento.duracao = Math.round(dur);
    else sessao.duracao = Math.round(dur);
    await salvarRascunho(sessao.audioBlob);
    irPara('processamento');
  };
  $('#arquivo').onchange = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    sessao.audioBlob = f;
    irPara('processamento');
  };
}

/** Avisos ao vivo durante a gravação: voz baixa, sem voz ou som saturando. */
function monitorQualidade() {
  const hist = [];
  let ultimo = 0;
  const limFala = Math.max(0.015, (sessao.ruidoBruto || 0.005) * 2.5);
  return (r) => {
    const t = performance.now();
    hist.push([t, r]);
    while (hist.length && t - hist[0][0] > 8000) hist.shift();
    if (t - ultimo < 600) return;
    ultimo = t;
    const el = $('#qualAoVivo');
    if (!el || t - hist[0][0] < 3000) return;
    const max8 = Math.max(...hist.map((h) => h[1]));
    const sat = hist.filter((h) => t - h[0] < 2000 && h[1] > 0.35).length > 3;
    if (sat) { el.innerHTML = '<span class="chip erro">Som saturando – afaste um pouco o celular</span>'; return; }
    if (max8 < limFala) { el.innerHTML = '<span class="chip aviso">Não estou ouvindo vozes – aproxime o celular de quem fala</span>'; return; }
    if (max8 < limFala * 2) { el.innerHTML = '<span class="chip aviso">Voz baixa – aproxime o celular</span>'; return; }
    el.innerHTML = '<span class="chip ok">Captando bem</span>';
  };
}

/** Guarda a gravação em andamento no aparelho (recuperável se o app fechar). */
async function salvarRascunho(blobFinal) {
  try {
    const blob = blobFinal || (gravadorAtivo?.partes?.length ? new Blob(gravadorAtivo.partes, { type: gravadorAtivo.rec?.mimeType || 'audio/webm' }) : null);
    if (!blob || !sessao) return;
    await db.salvar('rascunhos', { id: 'atual', blob, salvo_em: new Date().toISOString(), segundos: Math.round(gravadorAtivo?.segundos || sessao.complemento?.duracao || sessao.duracao || 0), sessao: { ...sessao, audioBlob: null } });
  } catch (err) { console.warn('rascunho', err); }
}

/** Ao abrir o app: se houver gravação interrompida, leva à tela inicial para oferecer a recuperação. */
async function verificarRascunho() {
  const r = await db.obter('rascunhos', 'atual').catch(() => null);
  if (!r || (sessao && sessao.id === r.sessao?.id)) return;
  const h = location.hash || '#/';
  if (h === '#/') telaInicio();
  else if (h.startsWith('#/nova') && (!sessao || sessao.etapa === 'consentimento')) { sessao = null; location.hash = '#/'; }
}

// 4. Processamento
let worker = null;
function dispositivo() {
  if (cfg.dispositivo === 'auto') return navigator.gpu ? 'webgpu' : 'wasm';
  return cfg.dispositivo;
}
function transcrever(pcm, disp, aoEvento) {
  return new Promise((resolve, reject) => {
    if (!worker) worker = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const d = e.data;
      if (d.tipo === 'resultado') resolve(d.chunks);
      else if (d.tipo === 'erro') reject(new Error(d.msg));
      else aoEvento?.(d);
    };
    worker.onerror = (e) => { reject(new Error(e.message || 'Falha ao iniciar a transcrição (verifique a conexão para baixar o modelo).')); worker.terminate(); worker = null; };
    worker.postMessage({ tipo: 'transcrever', audio: pcm, modelo: cfg.modelo, dispositivo: disp }, [pcm.buffer]);
  });
}

async function etapaProcessamento() {
  app.innerHTML = `${barraPassos()}
    <h1>4. Processando</h1>
    <div class="card pilha">
      <p id="pMsg">Preparando o áudio…</p>
      <div class="barra"><i id="pBarra"></i></div>
      <small class="sec" id="pDet">Tudo é processado neste aparelho. Na primeira vez, o modelo de transcrição é baixado (use Wi-Fi) e depois fica salvo.</small>
    </div>
    <div id="pErro"></div>`;
  const msg = (t, p, det) => { if ($('#pMsg')) { $('#pMsg').textContent = t; if (p != null) $('#pBarra').style.width = Math.round(p * 100) + '%'; if (det != null) $('#pDet').textContent = det; } };
  try {
    let pcm = await blobParaPCM16k(sessao.audioBlob);
    sessao.duracao = sessao.duracao || Math.round(pcm.length / SR);
    const usarFiltro = cfg.reducaoRuido && sessao.perfilRuido;
    if (usarFiltro) {
      msg('Removendo o ruído da sala (perfil do 1º teste)…', 0);
      pcm = await reduzirRuido(pcm, sessao.perfilRuido, { aoProgresso: (p) => msg('Removendo o ruído da sala…', p * 0.08) });
    }
    let jRot = null;
    if (sessao.modelo) {
      msg('Identificando quem fala em cada trecho…', 0.08);
      const lim = limiarDeFala(sessao.ruido ?? 0.003);
      const q = await analisarQuadros(pcm, { limiarFala: lim, aoProgresso: (p) => msg('Identificando quem fala em cada trecho…', 0.08 + p * 0.1) });
      jRot = atribuirJanelas(janelas(q, lim), sessao.modelo, Number(cfg.rigorVozes) || 3, { adaptar: true });
    }
    // Portão de vozes: só os trechos do fisioterapeuta/paciente/acompanhante vão para a transcrição
    let audioASR = pcm, mapa = null;
    const portaoAnterior = sessao.complemento ? sessao.portao : null;
    sessao.portao = null;
    if (jRot && cfg.portaoVozes && !sessao.semPortao) {
      const iv = intervalosDaSessao(jRot);
      const c = compactar(pcm, iv);
      if (c.segundosMantidos < 2) throw new Error('Nenhuma fala do fisioterapeuta ou do paciente foi reconhecida. Refaça a calibração ou processe sem o filtro de vozes.');
      audioASR = c.audio;
      mapa = c.mapa;
      sessao.portao = { mantidos: c.segundosMantidos, total: pcm.length / SR, intervalos: iv.length };
      if (c.segundosMantidos < 0.25 * (pcm.length / SR)) sessao.avisoPortao = true;
    }
    let disp = dispositivo();
    let chunks;
    const ev = (d) => {
      if (d.tipo === 'download') msg('Baixando modelo de transcrição (apenas na primeira vez)…', 0.18 + (d.progresso / 100) * 0.12, d.arquivo);
      if (d.tipo === 'etapa') msg(d.msg, null);
      if (d.tipo === 'transcricao') msg(`Transcrevendo só as vozes da sessão… parte ${d.parte} de ${d.total}`, 0.3 + d.progresso * 0.65, `Modelo ${cfg.modelo} · ${disp === 'webgpu' ? 'GPU' : 'CPU'}${sessao.portao ? ` · ${Math.round(sessao.portao.mantidos)} s de ${Math.round(sessao.portao.total)} s de áudio` : ''}`);
    };
    try {
      chunks = await transcrever(audioASR.slice(), disp, ev);
    } catch (err) {
      if (disp !== 'webgpu') throw err;
      console.warn('WebGPU falhou, usando CPU', err);
      disp = 'wasm';
      if (worker) { worker.terminate(); worker = null; }
      chunks = await transcrever(audioASR.slice(), disp, ev);
    }
    if (mapa) chunks = chunks.map((c) => ({ ...c, inicio: tempoOriginal(c.inicio, mapa), fim: tempoOriginal(c.fim, mapa) }));
    msg('Organizando a transcrição e extraindo os dados…', 0.97);
    const novos = rotularSegmentos(chunks, jRot, { portao: !!mapa });
    sessao.modelo_asr = `${cfg.modelo} (${disp})`;
    await patologias();
    if (sessao.complemento) {
      // soma o complemento à avaliação já transcrita, preservando as correções feitas à mão
      const off = (sessao.complemento.base || 0) + 1;
      sessao.segmentos = [...sessao.complemento.segmentos, ...novos.map((x) => ({ ...x, inicio: x.inicio + off, fim: x.fim + off }))];
      sessao.duracao = Math.round(off + pcm.length / SR);
      if (portaoAnterior && sessao.portao) sessao.portao = { ...sessao.portao, mantidos: portaoAnterior.mantidos + sessao.portao.mantidos, total: portaoAnterior.total + sessao.portao.total };
      else sessao.portao = sessao.portao || portaoAnterior;
      sessao.complemento = null;
      sessao.teveComplemento = true;
      aplicarExtracao(false);
      toast('Complemento somado à avaliação.');
    } else {
      sessao.segmentos = novos;
      aplicarExtracao(true);
    }
    irPara('revisao');
  } catch (err) {
    console.error(err);
    $('#pErro').innerHTML = `<div class="alerta erro"><strong>Não foi possível processar:</strong> ${esc(err.message)}
      <div class="linha" style="margin-top:8px"><button id="bRetry">Tentar novamente</button>${sessao.modelo && !sessao.semPortao ? '<button id="bSemPortao">Processar sem filtro de vozes</button>' : ''}<button id="bVoltar">Voltar à gravação</button></div></div>`;
    if ($('#bSemPortao')) $('#bSemPortao').onclick = () => { sessao.semPortao = true; etapaProcessamento(); };
    $('#bRetry').onclick = () => etapaProcessamento();
    $('#bVoltar').onclick = () => irPara('gravacao');
  }
}

// Aplica (ou reaplica) a extração, preservando campos editados à mão.
function aplicarExtracao(primeira = false) {
  const ex = extrair(sessao.segmentos);
  sessao.extracao = { campos: ex.campos, alertas: ex.alertas };
  sessao.segmentos = ex.segmentos.map((s) => ({ inicio: s.inicio, fim: s.fim, falante: s.falante, texto: s.orig, excluido: !s.incluido, motivo: s.motivo }));
  sessao.camposAuto = Object.keys(ex.campos);
  for (const c of CAMPOS) {
    if (sessao.editados.includes(c.key)) continue;
    sessao.valores[c.key] = ex.campos[c.key]?.valor ?? '';
  }
  if (!sessao.valores.setor && cfg.setor && !sessao.editados.includes('setor')) sessao.valores.setor = cfg.setor;
  for (const [k, v] of Object.entries(sessao.prefill || {})) if (!sessao.valores[k]) sessao.valores[k] = v;
  if (primeira) { sessao.editados = []; sessao.editadosRoteiro = []; }
  // patologia do repositório: escolhida pelo fisioterapeuta ou sugerida pelo diagnóstico
  if (!sessao.patologiaId || sessao.patologiaSugerida) {
    const sug = sugerirPatologia(_pats, sessao.valores);
    sessao.patologiaId = sug?.id || null;
    sessao.patologiaSugerida = !!sug;
  }
  aplicarRoteiro();
}

function aplicarRoteiro() {
  const pat = patAtual();
  sessao.roteiroAuto = pat ? extrairRoteiro(sessao.segmentos.map((x) => ({ ...x, falante: x.excluido ? 'ambiente' : x.falante })), pat) : {};
  const novo = {};
  for (const it of pat?.roteiro || []) {
    novo[it.id] = sessao.editadosRoteiro.includes(it.id) ? sessao.roteiro[it.id] ?? '' : sessao.roteiroAuto[it.id]?.valor ?? '';
  }
  sessao.roteiro = novo;
}

// 5. Revisão
function campoHTML(c) {
  const v = sessao.valores[c.key] ?? '';
  const auto = sessao.extracao?.campos?.[c.key];
  const editado = sessao.editados.includes(c.key);
  const chip = editado ? '<span class="chip editado">editado</span>'
    : auto ? `<span class="chip ${auto.confianca === 'calculado' ? 'media' : auto.confianca}">${auto.confianca === 'calculado' ? 'calculado' : 'auto · ' + CONF[auto.confianca]}</span>` : '';
  const attrs = `id="f_${c.key}" data-campo="${c.key}" ${c.min != null ? `min="${c.min}" max="${c.max}"` : ''} ${c.passo ? `step="${c.passo}"` : ''}`;
  let input;
  if (c.tipo === 'textarea') input = `<textarea ${attrs}>${esc(v)}</textarea>`;
  else if (c.tipo === 'select') input = `<select ${attrs}>${c.opcoes.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  else input = `<input type="${c.tipo === 'number' ? 'number' : 'text'}" inputmode="${c.tipo === 'number' ? 'decimal' : 'text'}" ${attrs} value="${esc(v)}" ${c.dica ? `placeholder="${esc(c.dica)}"` : ''}>`;
  const evs = auto?.evidencias?.length && !editado
    ? `<details class="evid"><summary>Ver trecho de origem</summary>${auto.evidencias.map((e) => `<q>${esc(FALANTES[e.falante] || e.falante)} ${tempo(e.inicio)} – “${esc(e.texto)}”</q>`).join('')}</details>` : '';
  return `<div class="campo"><div class="rotulo-campo"><label for="f_${c.key}" class="${c.obrigatorio ? 'obrig' : ''}">${esc(c.label)}</label>${chip}</div>${input}${evs}</div>`;
}

function etapaRevisao() {
  const al = sessao.extracao?.alertas || [];
  const aba = sessao.abaRevisao || 'form';
  const nAmb = sessao.segmentos.filter((s) => s.falante === 'ambiente' || s.excluido).length;
  app.innerHTML = `${sessao.editando ? '' : barraPassos()}
    <h1>${sessao.editando ? 'Editar avaliação' : '5. Revisão'}</h1>
    ${sessao.demo ? '<div class="alerta info">Modo demonstração – transcrição fictícia, sem áudio.</div>' : ''}
    ${sessao.portao ? `<div class="alerta ${sessao.avisoPortao ? 'aviso' : 'ok'}">Filtro de vozes: ${Math.round(sessao.portao.mantidos)} s de ${Math.round(sessao.portao.total)} s de áudio eram do fisioterapeuta/paciente e foram transcritos; o resto (ruído e outras vozes) foi descartado.
      ${sessao.avisoPortao ? 'Pouco áudio foi mantido. Se faltar conteúdo, reprocesse sem o filtro.' : ''}
      ${sessao.audioBlob && !sessao.teveComplemento ? '<div style="margin-top:6px"><button class="btn-peq" id="bSemFiltro">Reprocessar sem filtro de vozes</button></div>' : ''}</div>` : ''}
    ${blocoCompletude()}
    <details class="card" ${al.some((a) => a.nivel !== 'info') ? 'open' : ''}>
      <summary><strong>Guardrails: ${al.length} alerta(s)</strong> · ${sessao.camposAuto.length} campos preenchidos automaticamente · ${nAmb} trecho(s) excluído(s)</summary>
      ${al.map((a) => `<div class="alerta ${a.nivel}">${esc(a.msg)}</div>`).join('') || '<p class="sec">Sem alertas.</p>'}
    </details>
    <div class="tabs" role="tablist">
      <button role="tab" aria-selected="${aba === 'form'}" data-aba="form">Formulário</button>
      <button role="tab" aria-selected="${aba === 'trans'}" data-aba="trans">Transcrição (${sessao.segmentos.length})</button>
    </div>
    <div id="painel"></div>
    <div class="rodape-fixo">
      <label class="check"><input type="checkbox" id="confirma"> Revisei a transcrição e os dados extraídos e confirmo que correspondem à avaliação.</label>
      <button class="btn-ok btn-bloco" id="bSalvar" disabled>Salvar no banco de dados</button>
    </div>`;
  $$('[data-aba]').forEach((b) => (b.onclick = () => { sessao.abaRevisao = b.dataset.aba; etapaRevisao(); }));
  $('#confirma').onchange = (e) => ($('#bSalvar').disabled = !e.target.checked);
  $('#bSalvar').onclick = salvarAvaliacao;
  if ($('#bSemFiltro')) $('#bSemFiltro').onclick = () => { sessao.semPortao = true; irPara('processamento'); };
  if ($('#bComplemento')) $('#bComplemento').onclick = () => {
    const c = completude(sessao.valores, patAtual()?.roteiro || [], sessao.roteiro);
    const ult = sessao.segmentos.reduce((m, x) => Math.max(m, x.fim || 0), 0);
    sessao.complemento = { base: Math.max(sessao.duracao || 0, ult), segmentos: sessao.segmentos, faltando: [...c.faltando, ...c.faltandoEsp] };
    sessao.audiosAnteriores = [...(sessao.audiosAnteriores || []), sessao.audioBlob].filter(Boolean);
    sessao.semPortao = false;
    irPara('gravacao');
  };
  if (aba === 'form') painelFormulario(); else painelTranscricao();
}

function blocoCompletude() {
  const c = completude(sessao.valores, patAtual()?.roteiro || [], sessao.roteiro);
  const falta = [...c.faltando, ...c.faltandoEsp];
  const podeComplementar = !sessao.editando && !sessao.demo;
  return `<div class="card">
    <div class="linha entre"><strong>Completude da avaliação</strong><span class="chip ${c.nivel}">${c.pct}%</span></div>
    <div class="barra" style="margin:6px 0"><i style="width:${c.pct}%"></i></div>
    ${falta.length ? `<details ${c.pct < 85 ? 'open' : ''}><summary class="sec">Ainda falta captar (${falta.length})</summary><p style="font-size:.9rem;margin:6px 0">${falta.map(esc).join(' · ')}</p></details>
      ${podeComplementar ? '<button class="btn-pri btn-peq" id="bComplemento" style="margin-top:6px">Gravar complemento agora (paciente ainda presente)</button>' : ''}` : '<p class="sec" style="margin:0">Todos os itens essenciais foram captados.</p>'}
  </div>`;
}

function blocoPatologia() {
  const pat = patAtual();
  const itens = (pat?.roteiro || []).map((it) => {
    const auto = sessao.roteiroAuto[it.id];
    const ed = sessao.editadosRoteiro.includes(it.id);
    const ops = String(it.opcoes || '').split(',').map((x) => x.trim()).filter(Boolean);
    const v = sessao.roteiro[it.id] ?? '';
    const chip = ed ? '<span class="chip editado">editado</span>' : auto ? `<span class="chip ${auto.confianca}">auto · ${CONF[auto.confianca]}</span>` : '';
    const input = ops.length
      ? `<select data-rot="${esc(it.id)}" id="r_${esc(it.id)}"><option value=""></option>${ops.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}${v && !ops.includes(v) ? `<option selected>${esc(v)}</option>` : ''}</select>`
      : `<input type="text" data-rot="${esc(it.id)}" id="r_${esc(it.id)}" value="${esc(v)}">`;
    const evs = auto?.evidencias?.length && !ed ? `<details class="evid"><summary>Ver trecho de origem</summary>${auto.evidencias.map((e) => `<q>${esc(FALANTES[e.falante] || e.falante)} ${tempo(e.inicio)} – “${esc(e.texto)}”</q>`).join('')}</details>` : '';
    return `<div class="campo"><div class="rotulo-campo"><label for="r_${esc(it.id)}">${esc(it.pergunta)}</label>${chip}</div>${input}${evs}</div>`;
  }).join('');
  return `<fieldset><legend>Patologia (repositório)</legend>
      <div class="campo"><div class="rotulo-campo"><label for="selPat">Patologia</label>${sessao.patologiaSugerida && pat ? '<span class="chip media">sugerida pelo diagnóstico</span>' : ''}</div>
      <select id="selPat"><option value="">Não classificada</option>${(_pats || []).filter((p) => p.ativo !== false).map((p) => `<option value="${esc(p.id)}" ${p.id === sessao.patologiaId ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</select></div>
    </fieldset>
    ${pat ? `<fieldset><legend>Anamnese específica</legend><p class="sec" style="margin:0 0 8px;font-size:.88rem">${esc(pat.nome)}</p>${itens || '<p class="sec">Sem perguntas cadastradas.</p>'}</fieldset>` : ''}`;
}

function painelFormulario() {
  const secs = SECOES.map((sec) => `<fieldset><legend>${esc(sec)}</legend>${CAMPOS.filter((c) => c.secao === sec).map(campoHTML).join('')}</fieldset>`);
  secs.splice(2, 0, blocoPatologia()); // depois de Identificação e Diagnóstico
  $('#painel').innerHTML = secs.join('');
  $('#selPat').onchange = (e) => {
    sessao.patologiaId = e.target.value || null;
    sessao.patologiaSugerida = false;
    sessao.editadosRoteiro = [];
    aplicarRoteiro();
    painelFormulario();
  };
  $$('[data-rot]', $('#painel')).forEach((el) => el.addEventListener('input', () => {
    sessao.roteiro[el.dataset.rot] = el.value;
    if (!sessao.editadosRoteiro.includes(el.dataset.rot)) sessao.editadosRoteiro.push(el.dataset.rot);
  }));
  $$('[data-campo]', $('#painel')).forEach((el) => {
    el.addEventListener('input', () => {
      const k = el.dataset.campo;
      sessao.valores[k] = el.value;
      if (!sessao.editados.includes(k)) sessao.editados.push(k);
      if ((k === 'peso' || k === 'altura') && !sessao.editados.includes('imc')) {
        sessao.valores.imc = calcularIMC(sessao.valores.peso, sessao.valores.altura);
        const imc = $('#f_imc'); if (imc) imc.value = sessao.valores.imc;
      }
    });
  });
}

function painelTranscricao() {
  const op = Object.entries(FALANTES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('#painel').innerHTML = `
    <p class="sec" style="font-size:.9rem">Corrija o falante ou o texto de qualquer trecho e toque em <strong>Reaplicar extração</strong>. Trechos riscados não entram no prontuário. Campos editados à mão são preservados.</p>
    <button class="btn-pri btn-bloco" id="bReextrair" style="margin-bottom:10px">Reaplicar extração</button>
    ${sessao.segmentos.map((s, i) => `
      <div class="seg ${s.excluido ? 'excluido' : ''}" data-f="${s.falante}">
        <div class="cab"><span class="num">${tempo(s.inicio)}</span><select data-i="${i}" aria-label="Falante do trecho ${i + 1}">${op}</select>${s.motivo ? `<span class="chip aviso">${esc(s.motivo)}</span>` : ''}</div>
        <div class="txt" contenteditable="true" data-t="${i}" spellcheck="true">${esc(s.texto)}</div>
      </div>`).join('') || '<p class="vazio">Nenhum trecho transcrito.</p>'}`;
  $$('select[data-i]').forEach((sel) => {
    sel.value = sessao.segmentos[sel.dataset.i].falante;
    sel.onchange = () => { sessao.segmentos[sel.dataset.i].falante = sel.value; sel.closest('.seg').dataset.f = sel.value; };
  });
  $$('[data-t]').forEach((d) => (d.onblur = () => { sessao.segmentos[d.dataset.t].texto = d.textContent.trim(); }));
  $('#bReextrair').onclick = () => {
    aplicarExtracao(false);
    sessao.abaRevisao = 'form';
    toast('Extração reaplicada.');
    etapaRevisao();
  };
}

function validar() {
  const erros = [];
  for (const c of CAMPOS) {
    const v = sessao.valores[c.key];
    if (c.obrigatorio && !String(v ?? '').trim()) erros.push(`${c.label} é obrigatório.`);
    if (c.tipo === 'number' && v !== '' && v != null) {
      const n = Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n) || n < c.min || n > c.max) erros.push(`${c.label}: ${v} fora da faixa ${c.min}–${c.max}.`);
    }
  }
  return erros;
}

async function salvarAvaliacao() {
  const erros = validar();
  if (erros.length) {
    sessao.abaRevisao = 'form';
    etapaRevisao();
    app.insertAdjacentHTML('afterbegin', `<div class="alerta erro"><strong>Corrija antes de salvar:</strong><br>${erros.map(esc).join('<br>')}</div>`);
    window.scrollTo(0, 0);
    return;
  }
  for (const c of CAMPOS) if (c.tipo === 'number' && sessao.valores[c.key] !== '' && sessao.valores[c.key] != null) sessao.valores[c.key] = Number(String(sessao.valores[c.key]).replace(',', '.'));
  if (!sessao.valores.tipo_avaliacao) {
    const ch = chavePaciente(sessao.valores);
    const antes = ch ? (await db.listar('avaliacoes')).some((r) => r.id !== sessao.id && chavePaciente(r.valores) === ch && r.criado_em < sessao.criado_em) : false;
    sessao.valores.tipo_avaliacao = antes ? 'Reavaliação' : 'Avaliação inicial';
  }
  const anterior = sessao.editando ? await db.obter('avaliacoes', sessao.id) : null;
  const reg = {
    ...(anterior || {}),
    id: sessao.id,
    criado_em: sessao.criado_em,
    atualizado_em: new Date().toISOString(),
    fisioterapeuta: anterior?.fisioterapeuta || cfg.fisioterapeuta,
    crefito: anterior?.crefito || cfg.crefito,
    consentimento: sessao.consentimento,
    valores: { ...sessao.valores },
    camposAuto: sessao.camposAuto,
    editados: sessao.editados,
    alertas: sessao.extracao?.alertas || [],
    evidencias: Object.fromEntries(Object.entries(sessao.extracao?.campos || {}).map(([k, v]) => [k, { confianca: v.confianca, evidencias: v.evidencias }])),
    segmentos: sessao.segmentos,
    duracao_audio_s: sessao.duracao,
    separacao: sessao.separacao,
    modelo_asr: sessao.modelo_asr,
    versao: `${APP_VERSAO}/${NLP_VERSAO}`,
    demo: !!sessao.demo,
    revisado_por: cfg.fisioterapeuta,
    sincronizado: false,
  };
  const pat = patAtual();
  reg.patologia_id = pat?.id || null;
  reg.patologia_nome = pat?.nome || '';
  reg.patologia_area = pat?.area || '';
  reg.roteiro = (pat?.roteiro || []).map((it) => ({ id: it.id, pergunta: it.pergunta, valor: sessao.roteiro[it.id] ?? '', categorico: !!it.opcoes, auto: !!sessao.roteiroAuto[it.id], editado: sessao.editadosRoteiro.includes(it.id) }));
  reg.portao = sessao.portao || null;
  reg.snr = sessao.snr || {};
  if (cfg.guardarAudio && sessao.audioBlob) reg.audio = sessao.audiosAnteriores?.[0] || sessao.audioBlob;
  reg.completude = completude(reg.valores, pat?.roteiro || [], sessao.roteiro).pct;
  if (!cfg.guardarAudio) sessao.audioBlob = null;
  await db.salvar('avaliacoes', reg);
  await db.auditar(sessao.editando ? 'avaliacao_editada' : 'avaliacao_criada', { avaliacaoId: reg.id, usuario: cfg.fisioterapeuta, editados: reg.editados });
  sessao.salvo = true;
  toast('Avaliação salva no banco de dados.');
  const rasc = await db.obter('rascunhos', 'atual').catch(() => null);
  if (rasc?.sessao?.id === sessao.id) await db.remover('rascunhos', 'atual');
  if (cfg.enviarAutomatico && !reg.demo) await fila.enfileirar('avaliacao', pacoteAvaliacao(reg), { ref: { avaliacaoId: reg.id }, unico: 'av:' + reg.id });
  await notificarAutomaticamente(reg);
  processarFila();
  if (sessao.editando) { const id = sessao.id; sessao = null; location.hash = '#/avaliacao/' + id; return; }
  irPara('pesquisa');
}

// ------------------------------------------------------------------ FILA DE ENVIO (funciona sem internet)
const fila = criarFila({
  listar: () => db.listar('fila'),
  salvar: (o) => db.salvar('fila', o),
  remover: (id) => db.remover('fila', id),
  novoId: db.novoId,
  enviar: async (tipo, dados) => {
    if (!cfg.appsScriptUrl) throw new Error('Planilha central não configurada.');
    if (!navigator.onLine) throw new Error('Sem internet no momento.');
    return enviarParaPlanilha(cfg, tipo, dados);
  },
  aoConfirmar: async (item) => {
    if (item.tipo === 'avaliacao') {
      const r = await db.obter('avaliacoes', item.ref.avaliacaoId);
      if (r) { r.sincronizado = true; await db.salvar('avaliacoes', r); }
    }
    if (item.tipo === 'notificacao') {
      const n = await db.obter('notificacoes', item.ref.notificacaoId);
      if (n) { n.entregue = true; n.entregue_em = new Date().toISOString(); await db.salvar('notificacoes', n); }
    }
  },
});

async function atualizarIndicadorFila() {
  const n = (await db.listar('fila')).length;
  const el = $('#filaInd');
  if (!el) return;
  el.classList.toggle('oculto', !n);
  el.textContent = `${n} na fila`;
  el.title = `${n} envio(s) aguardando internet ou configuração da planilha central`;
}

async function processarFila({ avisar = false } = {}) {
  if (!cfg.appsScriptUrl) { await atualizarIndicadorFila(); return null; }
  const r = await fila.processar();
  await atualizarIndicadorFila();
  if (r.enviados) toast(`${r.enviados} envio(s) concluído(s).`);
  else if (avisar && r.restantes) toast('Não foi possível enviar agora. Tentarei de novo automaticamente.', 'erro');
  return r;
}

const pacoteAvaliacao = (reg) => ({ linha: achatar(reg), transcricao: linhasTranscricao([reg]), anamnese: linhasAnamneseEspecifica([reg]) });

async function sincronizar(reg) {
  await fila.enfileirar('avaliacao', pacoteAvaliacao(reg), { ref: { avaliacaoId: reg.id }, unico: 'av:' + reg.id });
  return processarFila({ avisar: true });
}

/** Envia à planilha só os estudos cadastrados/alterados/removidos neste celular. */
async function sincronizarEstudos({ alterados = [], removidos = [] } = {}) {
  if (!alterados.length && !removidos.length) return null;
  await fila.enfileirar('estudos', { estudos: estudosParaPlanilha(alterados), remover: removidos });
  return processarFila();
}

/** Baixa a lista oficial de estudos da planilha (a mesma para toda a equipe). */
async function baixarEstudos({ enviarLocaisSeVazio = false, avisar = false } = {}) {
  if (!cfg.appsScriptUrl || !navigator.onLine) return false;
  if ((await db.listar('fila')).some((f) => f.tipo === 'estudos')) await processarFila();
  if ((await db.listar('fila')).some((f) => f.tipo === 'estudos')) return false; // alterações locais ainda não enviadas
  try {
    const r = await enviarParaPlanilha(cfg, 'listar_estudos', {});
    const remotos = estudosDaPlanilha(r?.estudos);
    const locais = await db.listar('estudos');
    if (!remotos.length && locais.length && enviarLocaisSeVazio) {
      await sincronizarEstudos({ alterados: locais }); // primeira configuração: leva os estudos deste celular para a planilha
      if (avisar) toast(`${locais.length} estudo(s) deste celular enviado(s) para a planilha da equipe.`);
      return true;
    }
    const ids = new Set(remotos.map((e) => e.id));
    for (const e of remotos) await db.salvar('estudos', e);
    for (const e of locais) if (!ids.has(e.id)) await db.remover('estudos', e.id);
    if (avisar) toast(`${remotos.length} estudo(s) da equipe carregado(s).`);
    return true;
  } catch (err) {
    if (avisar) toast('Não foi possível baixar os estudos: ' + err.message, 'erro');
    return false;
  }
}

/** Busca na planilha as respostas dos pesquisadores ("vou abordar", "incluído", "não incluído"). */
async function atualizarRespostas({ avisar = false } = {}) {
  if (!cfg.appsScriptUrl || !navigator.onLine) return 0;
  const notifs = (await db.listar('notificacoes')).filter((n) => n.entregue && (n.canais || []).some((c) => /e-mail autom/.test(c)));
  if (!notifs.length) return 0;
  try {
    const r = await enviarParaPlanilha(cfg, 'respostas', { ids: notifs.map((n) => n.id) });
    let mud = 0;
    for (const n of notifs) {
      const x = r?.respostas?.[n.id];
      if (x && x.resposta && x.resposta !== n.resposta) { n.resposta = x.resposta; n.respondido_em = x.respondido_em; await db.salvar('notificacoes', n); mud++; }
    }
    if (avisar) toast(mud ? `${mud} nova(s) resposta(s) de pesquisadores.` : 'Nenhuma resposta nova.');
    return mud;
  } catch (err) {
    if (avisar) toast('Não foi possível buscar as respostas: ' + err.message, 'erro');
    return 0;
  }
}

// ------------------------------------------------------------------ PESQUISA INTEGRADA
function triagem(reg, estudos) {
  const av = achatar(reg);
  const res = avaliarEstudos(estudos, av, (reg.segmentos || []).filter((s) => s.falante !== 'ambiente' && !s.excluido));
  return { av, notificar: res.filter((r) => deveNotificar(r, cfg)), outros: res.filter((r) => !deveNotificar(r, cfg)) };
}

async function registrarAviso(reg, r, av, canal, entregue) {
  const m = montarMensagem(r, av, cfg);
  const n = {
    id: db.novoId('nt_'), criado_em: new Date().toISOString(), avaliacaoId: reg.id, estudoId: r.estudo.id,
    estudoTitulo: r.estudo.titulo, diretorio: r.estudo.diretorio, coordenador: r.estudo.coordenador, email: emailsDoEstudo(r.estudo).join(','),
    status: r.status, statusTexto: STATUS[r.status], motivos: r.motivos, canais: [canal], assunto: m.assunto, entregue,
    paciente: av.paciente_nome, patologia: av.diagnostico_principal, fisioterapeuta: av.fisioterapeuta, resposta: '',
  };
  await db.salvar('notificacoes', n);
  await db.auditar('notificacao_pesquisa', { avaliacaoId: reg.id, estudoId: r.estudo.id, canal });
  return n;
}

/** Coloca na fila o e-mail ao pesquisador (uma vez por estudo/avaliação). */
async function avisarPorEmail(reg, r, av) {
  const ja = (await db.listar('notificacoes')).find((n) => n.avaliacaoId === reg.id && n.estudoId === r.estudo.id && (n.canais || []).some((c) => /e-mail autom/.test(c)));
  if (ja || !emailsDoEstudo(r.estudo).length) return null;
  const n = await registrarAviso(reg, r, av, 'e-mail automático', false);
  await fila.enfileirar('notificacao', montarNotificacao(r, av, cfg, n.id), { ref: { notificacaoId: n.id, avaliacaoId: reg.id } });
  return n;
}

/** Chamado ao salvar: avisa automaticamente os pesquisadores dos estudos compatíveis. */
async function notificarAutomaticamente(reg) {
  if (!cfg.notificarAutomatico || !reg.consentimento?.pesquisa || reg.demo) return 0;
  const { av, notificar } = triagem(reg, await db.listar('estudos'));
  let n = 0;
  for (const r of notificar) if (await avisarPorEmail(reg, r, av)) n++;
  if (n) toast(cfg.appsScriptUrl ? `${n} pesquisador(es) será(ão) avisado(s) por e-mail.` : `${n} aviso(s) aguardando a configuração da planilha central.`);
  return n;
}

function situacaoAviso(n) {
  if (!n) return '';
  if (n.resposta) return `<span class="chip ok">Pesquisador: ${esc(n.resposta)}</span>`;
  if (n.entregue) return `<span class="chip media">E-mail enviado ${dataBR(n.entregue_em || n.criado_em)} · aguardando resposta</span>`;
  return `<span class="chip aviso">Na fila de envio${cfg.appsScriptUrl ? ' (sem internet?)' : ' – configure a planilha central'}</span>`;
}

// 6. Pesquisa integrada (após salvar)
async function etapaPesquisa() {
  const reg = await db.obter('avaliacoes', sessao.id);
  app.innerHTML = `${barraPassos()}<h1>6. Pesquisa integrada</h1><div id="pesq"></div>
    <button class="btn-pri btn-bloco" id="bFim" style="margin-top:12px">Concluir</button>`;
  await renderPesquisaIntegrada($('#pesq'), reg);
  $('#bFim').onclick = () => { const id = sessao.id; sessao = null; location.hash = '#/avaliacao/' + id; };
}

async function renderPesquisaIntegrada(alvo, reg) {
  const estudos = await db.listar('estudos');
  const notifs = (await db.listar('notificacoes')).filter((n) => n.avaliacaoId === reg.id);
  if (!estudos.length) {
    alvo.innerHTML = `<div class="alerta info">Nenhum estudo cadastrado. <a href="#/pesquisa">Cadastre os estudos e pesquisadores</a> para que eles sejam avisados automaticamente.</div>`;
    return;
  }
  if (!reg.consentimento?.pesquisa) {
    alvo.innerHTML = `<div class="alerta aviso">O paciente não autorizou contato para pesquisa. Nenhum aviso será enviado.
      <div style="margin-top:8px"><button class="btn-peq" id="bAut">Registrar autorização agora</button></div></div>`;
    $('#bAut', alvo).onclick = async () => {
      if (!confirm('Confirma que o paciente autorizou ser contatado por pesquisadores?')) return;
      reg.consentimento = { ...reg.consentimento, pesquisa: true, pesquisa_registrada_em: new Date().toISOString() };
      await db.salvar('avaliacoes', reg);
      await notificarAutomaticamente(reg);
      processarFila();
      renderPesquisaIntegrada(alvo, reg);
    };
    return;
  }
  const { av, notificar, outros } = triagem(reg, estudos);
  const cls = { elegivel: 'ok', verificar: 'aviso', inelegivel: 'erro', sem_relacao: '' };
  const pendentesEmail = notificar.filter((r) => emailsDoEstudo(r.estudo).length && !notifs.some((n) => n.estudoId === r.estudo.id && n.canais.some((c) => /e-mail autom/.test(c))));
  alvo.innerHTML = `
    <p class="sec">Pré-triagem pelos critérios de cada estudo. ${cfg.notificarAutomatico ? 'Os pesquisadores são avisados <strong>automaticamente</strong> por e-mail ao salvar.' : 'Aviso automático desligado em Configurações.'} O pesquisador confirma a elegibilidade.</p>
    ${notificar.length ? '' : '<div class="alerta info">Nenhum estudo com patologia compatível. Os pesquisadores verão isso no resumo diário (“nenhum paciente compatível”).</div>'}
    ${pendentesEmail.length ? `<button class="btn-pri btn-bloco" id="bTodos" style="margin-bottom:10px">Avisar por e-mail os ${pendentesEmail.length} pesquisador(es) restante(s)</button>` : ''}
    ${notificar.map((r, i) => {
      const m = montarMensagem(r, av, cfg);
      const ja = notifs.filter((n) => n.estudoId === r.estudo.id);
      const auto = ja.find((n) => n.canais.some((c) => /e-mail autom/.test(c)));
      return `<div class="card">
        <div class="linha entre"><h3>${esc(r.estudo.titulo)}</h3><span class="chip ${cls[r.status]}">${STATUS[r.status]}</span></div>
        <small class="sec">${esc(r.estudo.diretorio || '')} · ${esc(r.estudo.coordenador || '-')} · ${esc(emailsDoEstudo(r.estudo).join(', ') || 'sem e-mail')}</small>
        <ul style="margin:6px 0;padding-left:18px;font-size:.9rem">${r.motivos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        ${auto ? `<div style="margin:6px 0">${situacaoAviso(auto)}</div>` : ''}
        <details><summary class="sec">Ver mensagem</summary><pre class="msg">${esc(m.corpo)}</pre></details>
        <div class="linha" style="margin-top:8px">
          ${!auto && emailsDoEstudo(r.estudo).length ? `<button class="btn-peq btn-pri" data-auto="${i}">Avisar por e-mail</button>` : ''}
          ${r.estudo.whatsapp ? `<a class="btn btn-peq" data-canal="whatsapp" data-i="${i}" target="_blank" rel="noopener" href="${esc(linkWhatsApp(r.estudo.whatsapp, m.corpo))}">WhatsApp</a>` : ''}
          ${!cfg.appsScriptUrl && emailsDoEstudo(r.estudo).length ? `<a class="btn btn-peq" data-canal="email manual" data-i="${i}" href="${esc(linkEmail(r.estudo.email, m.assunto, m.corpo))}">Abrir no app de e-mail</a>` : ''}
        </div>
        ${ja.filter((n) => n !== auto).length ? `<small class="sec">Também enviado: ${ja.filter((n) => n !== auto).map((n) => `${dataBR(n.criado_em)} (${n.canais.join(', ')})`).join('; ')}</small>` : ''}
      </div>`;
    }).join('')}
    ${outros.length ? `<details class="card"><summary>Estudos sem relação ou não avisados (${outros.length})</summary>${outros.map((r) => `<p><strong>${esc(r.estudo.titulo)}</strong> – ${STATUS[r.status]}<br><small class="sec">${esc(r.motivos.join(' '))}</small></p>`).join('')}</details>` : ''}`;

  $$('[data-auto]', alvo).forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    await avisarPorEmail(reg, notificar[b.dataset.auto], av);
    await processarFila({ avisar: true });
    renderPesquisaIntegrada(alvo, reg);
  }));
  $$('[data-canal]', alvo).forEach((a) => a.addEventListener('click', () => setTimeout(async () => { await registrarAviso(reg, notificar[a.dataset.i], av, a.dataset.canal, true); renderPesquisaIntegrada(alvo, reg); }, 300)));
  if ($('#bTodos', alvo)) $('#bTodos', alvo).onclick = async () => {
    $('#bTodos', alvo).disabled = true;
    for (const r of pendentesEmail) await avisarPorEmail(reg, r, av);
    await processarFila({ avisar: true });
    renderPesquisaIntegrada(alvo, reg);
  };
}

// ------------------------------------------------------------------ HISTÓRICO DO PACIENTE (repositório longitudinal)
async function telaPaciente(chave) {
  const avs = await db.listar('avaliacoes');
  const hist = historico(avs, chave);
  if (!hist.length) { app.innerHTML = '<p class="vazio">Paciente não encontrado.</p>'; return; }
  const ult = hist[hist.length - 1].registro;
  const v = ult.valores || {};
  const evo = evolucao(hist);
  const icone = { melhora: '<span class="chip ok">melhora</span>', piora: '<span class="chip erro">piora</span>', estavel: '<span class="chip">–</span>' };
  app.innerHTML = `
    <a href="#/" class="btn-link">← Avaliações</a>
    <div class="card">
      <h1 style="margin:0">${esc(v.paciente_nome || 'Sem nome')}</h1>
      <p class="sec">Prontuário ${esc(v.prontuario || '-')} · ${esc(v.idade ?? '-')} anos · ${esc(ult.patologia_nome || v.diagnostico_principal || '')}</p>
      <p class="sec">${hist.length} avaliação(ões) em ${hist[hist.length - 1].dias} dia(s)</p>
      <button class="btn-pri btn-peq" id="bReav">Nova reavaliação deste paciente</button>
    </div>
    <h2>Evolução</h2>
    <div class="card tab-rol">${evo.length ? `<table><tr><th>Medida</th><th class="num">Inicial</th><th class="num">Atual</th><th class="num">Diferença</th><th></th></tr>
      ${evo.map((m) => `<tr><td>${esc(m.rotulo)}</td><td class="num">${m.inicial}</td><td class="num">${m.atual}</td><td class="num">${m.valores.length > 1 ? (m.diferenca > 0 ? '+' : '') + m.diferenca : '–'}</td><td>${m.valores.length > 1 ? icone[m.sentido] : '<small class="sec">1 medida</small>'}</td></tr>`).join('')}</table>`
      : '<p class="sec">Nenhuma medida numérica registrada (EVA, Berg, Barthel, TC6, SpO₂…).</p>'}</div>
    <h2>Linha do tempo</h2>
    ${hist.slice().reverse().map((h) => `<a class="card item lista-av" style="display:block;text-decoration:none;color:inherit" href="#/avaliacao/${esc(h.registro.id)}">
      <div class="linha entre"><strong>${h.numero}ª · ${esc(h.registro.valores?.tipo_avaliacao || 'Avaliação')}</strong><span class="chip">${h.numero === 1 ? 'início' : `dia ${h.dias}`}</span></div>
      <small class="sec">${dataBR(h.registro.criado_em)} · ${esc(h.registro.fisioterapeuta || '')}${h.registro.completude != null ? ` · completude ${h.registro.completude}%` : ''}</small>
    </a>`).join('')}`;
  $('#bReav').onclick = () => {
    if (sessao && !sessao.salvo && sessao.etapa !== 'consentimento' && !confirm('Descartar a avaliação em andamento?')) return;
    novaSessao();
    sessao.prefill = { paciente_nome: v.paciente_nome || '', prontuario: v.prontuario || '', data_nascimento: v.data_nascimento || '', sexo: v.sexo || '', tipo_avaliacao: 'Reavaliação' };
    sessao.patologiaId = ult.patologia_id || null;
    location.hash = '#/nova';
  };
}

// ------------------------------------------------------------------ AVALIAÇÃO SALVA
async function telaAvaliacao(id) {
  const reg = await db.obter('avaliacoes', id);
  if (!reg) { app.innerHTML = '<p class="vazio">Avaliação não encontrada.</p>'; return; }
  const v = reg.valores || {};
  const linhas = CAMPOS.filter((c) => v[c.key] !== '' && v[c.key] != null).map((c) => `<tr><th>${esc(c.label)}</th><td>${esc(v[c.key])}</td></tr>`).join('');
  app.innerHTML = `
    <a href="#/" class="btn-link">← Avaliações</a>
    <div class="card">
      <div class="linha entre"><h1 style="margin:0">${esc(v.paciente_nome || 'Sem nome')}</h1><span class="chip ${reg.sincronizado ? 'ok' : ''}">${reg.sincronizado ? 'na planilha' : 'somente local'}</span></div>
      <p class="sec">${esc(v.tipo_avaliacao || '')}${v.tipo_avaliacao ? ' · ' : ''}${esc(v.diagnostico_principal || '')}${v.cid10 ? ' · CID ' + esc(v.cid10) : ''}<br>${dataBR(reg.criado_em)} · ${esc(reg.fisioterapeuta)}${reg.completude != null ? ` · completude ${reg.completude}%` : ''}${reg.demo ? ' · <strong>demonstração</strong>' : ''}</p>
      ${chavePaciente(v) ? `<p><a href="#/paciente/${encodeURIComponent(chavePaciente(v))}">Histórico e evolução do paciente →</a></p>` : ''}
      <div class="linha">
        <button class="btn-peq" id="bEditar">Editar</button>
        <button class="btn-peq" id="bXlsx">Planilha (.xlsx)</button>
        ${cfg.appsScriptUrl ? '<button class="btn-peq" id="bSync">Enviar à planilha central</button>' : ''}
        <button class="btn-peq btn-perigo" id="bExcluir">Excluir</button>
      </div>
    </div>
    <h2>Pesquisa integrada</h2><div id="pesq"></div>
    <h2>Dados da avaliação</h2>
    ${reg.patologia_nome ? `<div class="card"><div class="linha entre"><strong>${esc(reg.patologia_nome)}</strong><a class="btn btn-peq" href="#/patologia/${encodeURIComponent(reg.patologia_id)}">Ver no repositório</a></div>
      ${(reg.roteiro || []).filter((x) => x.valor !== '' && x.valor != null).map((x) => `<p style="font-size:.92rem"><span class="sec">${esc(x.pergunta)}</span><br>${esc(x.valor)}</p>`).join('') || '<p class="sec">Anamnese específica não preenchida.</p>'}</div>` : ''}
    <div class="card tab-rol"><table>${linhas}</table></div>
    <details class="card"><summary>Transcrição (${reg.segmentos?.length || 0} trechos)</summary>
      ${(reg.segmentos || []).map((s) => `<div class="seg ${s.excluido ? 'excluido' : ''}" data-f="${s.falante}"><div class="cab"><span class="num">${tempo(s.inicio)}</span><strong>${esc(FALANTES[s.falante] || s.falante)}</strong></div><div class="txt">${esc(s.texto)}</div></div>`).join('')}
    </details>
    ${reg.audio ? `<div class="card"><audio controls src="${URL.createObjectURL(reg.audio)}" style="width:100%"></audio></div>` : ''}`;
  await renderPesquisaIntegrada($('#pesq'), reg);
  $('#bEditar').onclick = () => {
    sessao = {
      id: reg.id, criado_em: reg.criado_em, etapa: 'revisao', editando: true, consentimento: reg.consentimento,
      valores: { ...reg.valores }, editados: [...(reg.editados || [])], camposAuto: reg.camposAuto || [],
      extracao: { campos: reg.evidencias || {}, alertas: reg.alertas || [] }, segmentos: reg.segmentos || [],
      duracao: reg.duracao_audio_s, separacao: reg.separacao, modelo_asr: reg.modelo_asr, demo: reg.demo, amostras: {},
      patologiaId: reg.patologia_id || null, patologiaSugerida: false, portao: reg.portao, snr: reg.snr || {},
      roteiro: Object.fromEntries((reg.roteiro || []).map((x) => [x.id, x.valor])), roteiroAuto: {},
      editadosRoteiro: (reg.roteiro || []).map((x) => x.id),
    };
    patologias();
    location.hash = '#/nova';
  };
  $('#bXlsx').onclick = () => baixarXLSX(`avaliacao_${reg.id}.xlsx`, { Avaliacao: linhasIdentificadas([reg]), Transcricao: linhasTranscricao([reg]) }).catch((e) => toast(e.message, 'erro'));
  if ($('#bSync')) $('#bSync').onclick = () => sincronizar(reg).then(() => telaAvaliacao(id));
  $('#bExcluir').onclick = async () => {
    if (!confirm('Excluir definitivamente esta avaliação deste aparelho?')) return;
    await db.remover('avaliacoes', id);
    await db.auditar('avaliacao_excluida', { avaliacaoId: id, usuario: cfg.fisioterapeuta });
    toast('Avaliação excluída.');
    location.hash = '#/';
  };
}

// ------------------------------------------------------------------ PESQUISA (estudos e coordenadores)
async function telaPesquisa(editarId) {
  const estudos = (await db.listar('estudos')).sort((a, b) => (a.diretorio || '').localeCompare(b.diretorio || '') || a.titulo.localeCompare(b.titulo));
  const todas = (await db.listar('notificacoes')).sort((a, b) => b.criado_em.localeCompare(a.criado_em));
  const notifs = todas.slice(0, 60);
  const e = estudos.find((x) => x.id === editarId) || { ativo: true, sexo: 'todos', resumo: 'diario' };
  const desde7 = Date.now() - 7 * 86400000;
  const painel = (x) => {
    const ns = todas.filter((n) => n.estudoId === x.id);
    const sem = ns.filter((n) => new Date(n.criado_em).getTime() >= desde7).length;
    const inc = ns.filter((n) => n.resposta === RESPOSTAS.incluido).length;
    const abord = ns.filter((n) => n.resposta === RESPOSTAS.abordar).length;
    const pend = ns.filter((n) => n.entregue && !n.resposta && n.status !== 'inelegivel').length;
    return `<div class="grade" style="grid-template-columns:repeat(4,1fr);gap:6px;margin:8px 0;text-align:center">
      ${[['Avisos', ns.length], ['Últimos 7 dias', sem], ['Abordados', abord], ['Incluídos', inc]].map(([r, v]) => `<div style="background:var(--sup2);border-radius:8px;padding:6px"><div class="num" style="font-size:1.3rem;font-weight:700">${v}</div><small class="sec">${r}</small></div>`).join('')}
    </div>${pend ? `<small class="sec">${pend} aviso(s) aguardando resposta do pesquisador.</small>` : ''}`;
  };
  app.innerHTML = `
    <h1>Pesquisa integrada</h1>
    <p class="sec">Cadastre cada estudo com o(s) e-mail(s) dos pesquisadores. Quando chega um paciente compatível, eles recebem <strong>automaticamente</strong> um e-mail com nome do paciente, patologia, fisioterapeuta avaliador e resultado da pré-triagem, e respondem com um toque. Também recebem um <strong>resumo diário dizendo se chegou ou não</strong> paciente compatível.</p>
    ${!cfg.appsScriptUrl ? '<div class="alerta aviso">Para enviar e-mails automaticamente, configure a planilha central (Google Apps Script) em <a href="#/config">Configurações</a>. Até lá, os avisos ficam guardados na fila.</div>' : ''}
    ${!souModerador() ? '<div class="alerta info">Os estudos são cadastrados pela moderação e valem para toda a equipe.</div>' : ''}
    ${souModerador() && cfg.appsScriptUrl ? '<p><a class="btn btn-peq" href="#/equipe">Equipe e convites</a></p>' : ''}
    <details class="card ${souModerador() ? '' : 'oculto'}" ${e.id || !estudos.length ? 'open' : ''} id="dEstudo"><summary><strong>${e.id ? 'Editar estudo' : '+ Cadastrar novo estudo'}</strong></summary>
    <form id="fEstudo" style="margin-top:10px">
      <div class="grade">
        <div class="campo"><label for="eTit" class="obrig">Título do estudo</label><input id="eTit" required value="${esc(e.titulo)}"></div>
        <div class="campo"><label for="eDir">Diretório / linha de pesquisa</label><input id="eDir" value="${esc(e.diretorio)}" placeholder="ex.: Neurofuncional"></div>
        <div class="campo"><label for="eCoord" class="obrig">Coordenador(a)</label><input id="eCoord" required value="${esc(e.coordenador)}"></div>
        <div class="campo"><label for="eEmail" class="obrig">E-mail(s) dos pesquisadores</label><input id="eEmail" type="email" multiple required value="${esc(e.email)}" placeholder="coord@…, aluno@…"></div>
        <div class="campo"><label for="eWpp">WhatsApp (com DDD)</label><input id="eWpp" type="tel" value="${esc(e.whatsapp)}" placeholder="11 99999-9999"></div>
        <div class="campo"><label for="eResumo">Resumo “chegou ou não”</label><select id="eResumo"><option value="diario">Diário</option><option value="semanal">Semanal (segundas)</option><option value="nenhum">Não enviar</option></select></div>
        <div class="campo"><label for="eSexo">Sexo</label><select id="eSexo"><option value="todos">Todos</option><option value="F">Feminino</option><option value="M">Masculino</option></select></div>
        <div class="campo"><label for="eMin">Idade mínima</label><input id="eMin" type="number" value="${esc(e.idadeMin)}"></div>
        <div class="campo"><label for="eMax">Idade máxima</label><input id="eMax" type="number" value="${esc(e.idadeMax)}"></div>
      </div>
      <div class="campo"><label for="ePat">Patologias-alvo (separadas por vírgula)</label><input id="ePat" list="dlPat" value="${esc(e.patologias)}" placeholder="ex.: AVC, acidente vascular cerebral">
        <datalist id="dlPat">${[...new Set([...(_pats || []).map((p) => p.nome), ...DIAGNOSTICOS.map((d) => d.label)])].map((d) => `<option value="${esc(d)}">`).join('')}</datalist></div>
      <div class="campo"><label for="eCid">CID-10 alvo (prefixos, separados por vírgula)</label><input id="eCid" value="${esc(e.cids)}" placeholder="ex.: I6, G45"></div>
      <div class="campo"><label for="eExc">Critérios de exclusão (palavras, separadas por vírgula)</label><input id="eExc" value="${esc(e.exclusao)}" placeholder="ex.: marcapasso, gestante, demência"></div>
      <label class="check"><input type="checkbox" id="eAtivo" ${e.ativo !== false ? 'checked' : ''}> Estudo ativo (recrutando)</label>
      <div class="linha"><button class="btn-pri" type="submit">${e.id ? 'Salvar alterações' : 'Cadastrar estudo'}</button>${e.id ? '<button type="button" id="eCancel">Cancelar</button>' : ''}</div>
    </form></details>
    <div class="linha entre"><h2>Estudos e recrutamento (${estudos.length})</h2>${cfg.appsScriptUrl ? '<button class="btn-peq" id="bResp">Atualizar respostas</button>' : ''}</div>
    ${estudos.map((x) => `<div class="card">
      <div class="linha entre"><h3>${esc(x.titulo)}</h3><span class="chip ${x.ativo !== false ? 'ok' : ''}">${x.ativo !== false ? 'recrutando' : 'inativo'}</span></div>
      <small class="sec">${esc(x.diretorio || 'Sem diretório')} · ${esc(x.coordenador)} · ${esc(emailsDoEstudo(x).join(', ') || 'sem e-mail')} · resumo ${esc({ diario: 'diário', semanal: 'semanal', nenhum: 'desligado' }[x.resumo || 'diario'])}</small>
      ${painel(x)}
      <p style="font-size:.88rem;margin-top:6px">Alvo: ${esc([x.patologias, x.cids].filter(Boolean).join(' | ') || '-')} · Idade: ${esc(x.idadeMin || '–')} a ${esc(x.idadeMax || '–')}${x.exclusao ? ' · Exclusão: ' + esc(x.exclusao) : ''}</p>
      ${souModerador() ? `<div class="linha"><button class="btn-peq" data-ed="${esc(x.id)}">Editar</button><button class="btn-peq btn-perigo" data-rm="${esc(x.id)}">Remover</button></div>` : ''}
    </div>`).join('') || '<p class="vazio">Nenhum estudo cadastrado.</p>'}
    <h2>Avisos enviados</h2>
    <div class="card tab-rol">${notifs.length ? `<table><tr><th>Data</th><th>Estudo</th><th>Paciente</th><th>Pré-triagem</th><th>Envio</th><th>Resposta</th></tr>
      ${notifs.map((n) => `<tr><td>${dataBR(n.criado_em)}</td><td>${esc(n.estudoTitulo)}</td><td><a href="#/avaliacao/${esc(n.avaliacaoId)}">${esc(n.paciente || '-')}</a></td><td>${esc(n.statusTexto)}</td>
        <td>${n.entregue ? esc(n.canais.join(', ')) : '<span class="chip aviso">na fila</span>'}</td><td>${n.resposta ? `<span class="chip ok">${esc(n.resposta)}</span>` : '<span class="sec">–</span>'}</td></tr>`).join('')}</table>` : '<p class="vazio">Nenhum aviso ainda.</p>'}</div>`;
  $('#eSexo').value = e.sexo || 'todos';
  $('#eResumo').value = e.resumo || 'diario';
  $('#fEstudo').onsubmit = async (ev) => {
    ev.preventDefault();
    const obj = {
      id: e.id || db.novoId('es_'), titulo: $('#eTit').value.trim(), diretorio: $('#eDir').value.trim(), coordenador: $('#eCoord').value.trim(),
      email: $('#eEmail').value.trim(), whatsapp: $('#eWpp').value.trim(), resumo: $('#eResumo').value, sexo: $('#eSexo').value,
      idadeMin: $('#eMin').value, idadeMax: $('#eMax').value, patologias: $('#ePat').value.trim(), cids: $('#eCid').value.trim(),
      exclusao: $('#eExc').value.trim(), ativo: $('#eAtivo').checked,
    };
    if (!obj.patologias && !obj.cids) { toast('Informe ao menos uma patologia-alvo ou CID.', 'erro'); return; }
    if (!emailsDoEstudo(obj).length) { toast('Informe ao menos um e-mail válido.', 'erro'); return; }
    obj.atualizado_em = new Date().toISOString();
    await db.salvar('estudos', obj);
    toast('Estudo salvo.');
    sincronizarEstudos({ alterados: [obj] });
    telaPesquisa();
  };
  if ($('#eCancel')) $('#eCancel').onclick = () => telaPesquisa();
  if ($('#bResp')) $('#bResp').onclick = async () => { await atualizarRespostas({ avisar: true }); telaPesquisa(); };
  $$('[data-ed]').forEach((b) => (b.onclick = () => telaPesquisa(b.dataset.ed)));
  $$('[data-rm]').forEach((b) => (b.onclick = async () => { if (confirm('Remover este estudo para toda a equipe?')) { await db.remover('estudos', b.dataset.rm); sincronizarEstudos({ removidos: [b.dataset.rm] }); telaPesquisa(); } }));
  // busca em segundo plano a lista de estudos da equipe e as respostas novas
  if (!editarId && cfg.appsScriptUrl && navigator.onLine && !telaPesquisa._buscando) {
    telaPesquisa._buscando = true;
    const antes = JSON.stringify(estudos);
    Promise.all([baixarEstudos(), atualizarRespostas()]).then(async ([, m]) => {
      telaPesquisa._buscando = false;
      const depois = JSON.stringify((await db.listar('estudos')).sort((a, b) => (a.diretorio || '').localeCompare(b.diretorio || '') || a.titulo.localeCompare(b.titulo)));
      if ((m || antes !== depois) && location.hash === '#/pesquisa') telaPesquisa();
    });
  }
}

// ------------------------------------------------------------------ DADOS (planilha / Big Data)
async function telaDados() {
  const avs = (await db.listar('avaliacoes')).filter((a) => !a.demo || cfg.incluirDemo);
  const todas = await db.listar('avaliacoes');
  const notifs = await db.listar('notificacoes');
  const porDiag = {};
  for (const a of avs) { const d = a.valores?.diagnostico_principal || 'Não informado'; porDiag[d] = (porDiag[d] || 0) + 1; }
  const top = Object.entries(porDiag).sort((a, b) => b[1] - a[1]);
  const max = top[0]?.[1] || 1;
  const pend = avs.filter((a) => !a.sincronizado).length;
  const filaItens = (await db.listar('fila')).sort((a, b) => a.criado_em.localeCompare(b.criado_em));
  const dataArq = new Date().toISOString().slice(0, 10);
  app.innerHTML = `
    <h1>Banco de dados</h1>
    <div class="grade">
      <div class="card"><small class="sec">Avaliações</small><div class="cronometro" style="text-align:left">${avs.length}</div></div>
      <div class="card"><small class="sec">Notificações de pesquisa</small><div class="cronometro" style="text-align:left">${notifs.length}</div></div>
      <div class="card"><small class="sec">Pendentes de envio</small><div class="cronometro" style="text-align:left">${pend}</div></div>
    </div>
    ${todas.length !== avs.length ? `<p class="sec">${todas.length - avs.length} avaliação(ões) de demonstração não entram nas exportações.</p>` : ''}
    <h2>Exportar planilhas</h2>
    <div class="card pilha">
      <button class="btn-pri btn-bloco" id="xCompleta">Planilha completa (.xlsx) – identificada</button>
      <small class="sec">Abas: Avaliações, Anamnese específica (uma linha por pergunta), Transcrições, Notificações e Dicionário de dados. Uso restrito à equipe assistencial.</small>
      <button class="btn-bloco" id="xCSV">Avaliações (.csv para Excel)</button>
      <button class="btn-bloco" id="xPseudo">Base pseudonimizada para pesquisa / Big Data (.csv)</button>
      <small class="sec">Sem nome, prontuário, data de nascimento, leito, avaliador e textos livres. Paciente identificado por código irreversível (SHA-256 com chave secreta deste serviço), permitindo acompanhar o mesmo paciente ao longo do tempo.</small>
    </div>
    <h2>Planilha central (Google Planilhas)</h2>
    <div class="card pilha">
      ${cfg.appsScriptUrl ? `<button class="btn-bloco" id="xSync" ${pend ? '' : 'disabled'}>Colocar ${pend} avaliação(ões) não enviada(s) na fila</button>` : '<p class="sec">Configure a URL do Apps Script em <a href="#/config">Configurações</a> para consolidar as avaliações de toda a equipe numa planilha única e enviar os e-mails aos pesquisadores (gratuito).</p>'}
      <h3 style="margin-top:8px">Fila de envio (${filaItens.length})</h3>
      ${filaItens.length ? `<div class="tab-rol"><table><tr><th>Tipo</th><th>Desde</th><th>Tentativas</th><th>Último erro</th></tr>${filaItens.map((f) => `<tr><td>${esc({ avaliacao: 'Avaliação', notificacao: 'Aviso a pesquisador', estudos: 'Lista de estudos', patologias_salvar: 'Roteiros de patologia' }[f.tipo] || f.tipo)}</td><td>${dataBR(f.criado_em)}</td><td class="num">${f.tentativas}</td><td><small>${esc(f.ultimoErro || '–')}</small></td></tr>`).join('')}</table></div>
        <button class="btn-pri btn-bloco" id="xFila">Enviar agora</button>` : '<p class="sec">Nada pendente. Tudo o que foi salvo já chegou à planilha central.</p>'}
      <small class="sec">Sem internet, nada se perde: a fila é enviada sozinha quando a conexão volta.</small>
    </div>
    <h2>Avaliações por patologia</h2>
    <div class="card">${top.length ? top.map(([d, n]) => `<div style="margin:6px 0"><div class="linha entre"><span style="font-size:.9rem">${esc(d)}</span><span class="num">${n}</span></div><div class="barra"><i style="width:${(n / max) * 100}%"></i></div></div>`).join('') : '<p class="vazio">Sem dados ainda.</p>'}</div>
    <h2>Backup</h2>
    <div class="card linha">
      <button id="xBackup">Baixar backup (.json)</button>
      <label class="btn" style="margin:0">Restaurar backup<input type="file" id="xRest" accept="application/json" class="oculto"></label>
    </div>`;
  $('#xCompleta').onclick = () => baixarXLSX(`fisiovoz_avaliacoes_${dataArq}.xlsx`, {
    Avaliacoes: linhasIdentificadas(avs), AnamneseEspecifica: linhasAnamneseEspecifica(avs), Transcricoes: linhasTranscricao(avs), Notificacoes: linhasNotificacoes(notifs), Dicionario: linhasDicionario(),
  }).catch((e) => { toast(e.message, 'erro'); baixar(`fisiovoz_avaliacoes_${dataArq}.csv`, paraCSV(linhasIdentificadas(avs)), 'text/csv'); });
  $('#xCSV').onclick = () => baixar(`fisiovoz_avaliacoes_${dataArq}.csv`, paraCSV(linhasIdentificadas(avs)), 'text/csv');
  $('#xPseudo').onclick = async () => {
    const l = await linhasPseudonimizadas(avs, cfg.saltPseudonimo);
    baixar(`fisiovoz_bigdata_pseudonimizado_${dataArq}.csv`, paraCSV(l), 'text/csv');
    await db.auditar('exportacao_pseudonimizada', { usuario: cfg.fisioterapeuta, n: l.length });
  };
  if ($('#xSync')) $('#xSync').onclick = async () => {
    $('#xSync').disabled = true;
    for (const a of avs.filter((x) => !x.sincronizado)) await fila.enfileirar('avaliacao', pacoteAvaliacao(a), { ref: { avaliacaoId: a.id }, unico: 'av:' + a.id });
    await processarFila({ avisar: true });
    telaDados();
  };
  if ($('#xFila')) $('#xFila').onclick = async () => { $('#xFila').disabled = true; await processarFila({ avisar: true }); telaDados(); };
  $('#xBackup').onclick = async () => {
    const b = await db.backupCompleto();
    for (const a of b.dados.avaliacoes) delete a.audio;
    baixar(`fisiovoz_backup_${dataArq}.json`, JSON.stringify(b), 'application/json');
  };
  $('#xRest').onchange = async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    try { const n = await db.restaurarBackup(JSON.parse(await f.text())); toast(`${n} registros restaurados.`); telaDados(); }
    catch (err) { toast(err.message, 'erro'); }
  };
}

// ------------------------------------------------------------------ REPOSITÓRIO DE PATOLOGIAS
function barras(pares, total) {
  if (!pares?.length) return '<p class="sec" style="font-size:.9rem">Sem dados.</p>';
  return pares.slice(0, 6).map(([k, n]) => `<div style="margin:5px 0"><div class="linha entre" style="font-size:.88rem"><span>${esc(k)}</span><span class="num">${n} (${Math.round((n / total) * 100)}%)</span></div><div class="barra"><i style="width:${(n / total) * 100}%"></i></div></div>`).join('');
}

function perfilHTML(a, titulo) {
  if (!a.n) return `<div class="card"><h3>${esc(titulo)}</h3><p class="vazio">Nenhuma avaliação ainda.</p></div>`;
  return `<div class="card">
    <h3>${esc(titulo)}</h3>
    <div class="grade" style="margin:8px 0">
      <div><small class="sec">Avaliações</small><div class="cronometro" style="text-align:left;font-size:1.5rem">${a.n}</div></div>
      <div><small class="sec">Pacientes</small><div class="cronometro" style="text-align:left;font-size:1.5rem">${a.pacientes}</div></div>
      <div><small class="sec">Idade média (mín–máx)</small><div class="cronometro" style="text-align:left;font-size:1.5rem">${a.idade ? `${a.idade.media} <small class="sec">(${a.idade.min}–${a.idade.max})</small>` : '–'}</div></div>
      <div><small class="sec">EVA média</small><div class="cronometro" style="text-align:left;font-size:1.5rem">${a.eva ?? '–'}</div></div>
    </div>
    <details open><summary><strong>Comorbidades mais comuns</strong></summary>${barras(a.comorbidades, a.n)}</details>
    <details><summary><strong>Sintomas</strong></summary>${barras(a.sintomas, a.n)}</details>
    <details><summary><strong>Medicamentos</strong></summary>${barras(a.medicamentos, a.n)}</details>
    <details><summary><strong>Sexo</strong></summary>${barras(a.sexo, a.n)}</details>
    <details><summary><strong>Marcha / dispositivo auxiliar</strong></summary>${barras(a.dispositivo, a.n)}</details>
  </div>`;
}

async function telaPatologias() {
  const pats = await patologias();
  const avs = (await db.listar('avaliacoes')).filter((a) => !a.demo || cfg.incluirDemo);
  const estudos = await db.listar('estudos');
  const porPat = {};
  for (const a of avs) if (a.patologia_id) (porPat[a.patologia_id] ||= []).push(a);
  const semClass = avs.filter((a) => !a.patologia_id).length;
  app.innerHTML = `
    <h1>Repositório de patologias</h1>
    <p class="sec">Cada patologia reúne os pacientes avaliados, o perfil clínico agregado e o roteiro de anamnese específico, que se soma à anamnese comum feita com todos os pacientes.</p>
    ${perfilHTML(agregar(avs), 'Anamnese comum – todos os pacientes do serviço')}
    ${semClass ? `<div class="alerta info">${semClass} avaliação(ões) sem patologia classificada. Abra a avaliação e escolha a patologia em “Editar”.</div>` : ''}
    <div class="linha entre" style="margin-top:8px"><h2>Patologias (${pats.length})</h2>${souModerador() ? '<button class="btn-pri btn-peq" id="bNovaPat">Nova patologia</button>' : ''}</div>
    <input type="text" id="buscaPat" placeholder="Buscar patologia, CID ou sinônimo" aria-label="Buscar patologia">
    <div id="listaPat" style="margin-top:10px"></div>`;
  const desenhar = (f = '') => {
    const fn = f.toLowerCase();
    const it = pats.filter((p) => !fn || [p.nome, p.cid, p.sinonimos, p.area].join(' ').toLowerCase().includes(fn));
    const areas = [...new Set([...AREAS, ...it.map((p) => p.area || 'Outras')])];
    $('#listaPat').innerHTML = areas.map((ar) => {
      const ps = it.filter((p) => (p.area || 'Outras') === ar);
      if (!ps.length) return '';
      return `<h3 style="margin:14px 0 6px">${esc(ar)}</h3>` + ps.map((p) => {
        const n = (porPat[p.id] || []).length;
        const ne = estudosDaPatologia(estudos, p).length;
        return `<a class="card item lista-av" style="display:block;text-decoration:none;color:inherit" href="#/patologia/${encodeURIComponent(p.id)}">
          <div class="linha entre"><strong>${esc(p.nome)}</strong><span class="chip ${n ? 'ok' : ''}">${n} avaliação(ões)</span></div>
          <small class="sec">CID ${esc(p.cid || '–')} · ${p.roteiro?.length || 0} perguntas específicas${ne ? ` · ${ne} estudo(s) vinculado(s)` : ''}${p.ativo === false ? ' · inativa' : ''}</small>
        </a>`;
      }).join('');
    }).join('') || '<p class="vazio">Nenhuma patologia encontrada.</p>';
  };
  desenhar();
  $('#buscaPat').oninput = (e) => desenhar(e.target.value);
  if ($('#bNovaPat')) $('#bNovaPat').onclick = async () => {
    const nome = prompt('Nome da patologia:');
    if (!nome?.trim()) return;
    const id = 'pat_' + db.novoId();
    await db.salvar('patologias', { id, nome: nome.trim(), cid: '', area: 'Outras', sinonimos: nome.trim().toLowerCase(), roteiro: [], ativo: true, padrao: false });
    location.hash = '#/patologia/' + encodeURIComponent(id) + '/editar';
  };
}

async function telaPatologia(id) {
  const [pid, modo] = id.split('/');
  const pats = await patologias();
  const pat = pats.find((p) => p.id === pid);
  if (!pat) { app.innerHTML = '<p class="vazio">Patologia não encontrada.</p>'; return; }
  const avs = (await db.listar('avaliacoes')).filter((a) => a.patologia_id === pat.id && (!a.demo || cfg.incluirDemo))
    .sort((a, b) => (b.criado_em || '').localeCompare(a.criado_em || ''));
  const avsDemo = (await db.listar('avaliacoes')).filter((a) => a.patologia_id === pat.id && a.demo).length;
  const estudos = estudosDaPatologia(await db.listar('estudos'), pat);
  const a = agregar(avs, pat);
  const editar = modo === 'editar';

  app.innerHTML = `
    <a href="#/patologias" class="btn-link">← Repositório</a>
    <div class="card">
      <div class="linha entre"><h1 style="margin:0">${esc(pat.nome)}</h1><span class="chip">${esc(pat.area || 'Outras')}</span></div>
      <p class="sec">CID-10 ${esc(pat.cid || '–')} · Reconhecida na fala por: ${esc(pat.sinonimos || '–')}</p>
      <div class="linha">
        <button class="btn-pri btn-peq" id="bAvaliar">Nova avaliação com este roteiro</button>
        ${souModerador() ? `<button class="btn-peq" id="bEd">${editar ? 'Fechar edição' : 'Editar roteiro'}</button>` : ''}
        <button class="btn-peq" id="bXls" ${avs.length ? '' : 'disabled'}>Planilha desta patologia (.xlsx)</button>
      </div>
    </div>
    ${editar ? editorPatologia(pat) : `
    <h2>Roteiro de anamnese</h2>
    <div class="card">
      <p class="sec" style="font-size:.9rem"><strong>Anamnese comum</strong> (todos os pacientes): queixa principal, HDA, comorbidades, medicamentos, cirurgias, alergias, hábitos, atividade física, ocupação, moradia, funcionalidade prévia, dor, quedas e sinais vitais.</p>
      <strong>Específica – ${esc(pat.nome)}</strong>
      <ol style="padding-left:20px;margin:6px 0">${(pat.roteiro || []).map((it) => {
        const r = a.roteiro[it.id];
        const resumo = r?.respondidas ? ` <small class="sec">– ${r.respondidas}/${a.n} respondidas${r.categorico && r.top.length ? ': ' + r.top.slice(0, 3).map(([k, n]) => `${esc(k)} (${n})`).join(', ') : ''}</small>` : '';
        return `<li style="margin:4px 0">${esc(it.pergunta)}${it.opcoes ? ` <span class="chip">${esc(it.opcoes)}</span>` : ''}${resumo}</li>`;
      }).join('') || '<li class="sec">Nenhuma pergunta específica. Toque em “Editar roteiro”.</li>'}</ol>
    </div>`}
    <h2>Perfil dos pacientes</h2>
    ${perfilHTML(a, `${pat.nome} – ${a.n} avaliação(ões)`)}
    ${avsDemo && !cfg.incluirDemo ? `<p class="sec" style="font-size:.85rem">${avsDemo} avaliação(ões) de demonstração não entram no perfil.</p>` : ''}
    <h2>Pacientes</h2>
    <div class="card tab-rol">${avs.length ? `<table><tr><th>Data</th><th>Paciente</th><th>Idade</th><th>Fisioterapeuta</th></tr>
      ${avs.map((r) => `<tr><td>${dataBR(r.criado_em)}</td><td><a href="#/avaliacao/${esc(r.id)}">${esc(r.valores?.paciente_nome || '-')}</a></td><td>${esc(r.valores?.idade ?? '')}</td><td>${esc(r.fisioterapeuta || '')}</td></tr>`).join('')}</table>` : '<p class="vazio">Nenhum paciente com esta patologia ainda.</p>'}</div>
    <h2>Estudos de pesquisa vinculados</h2>
    ${estudos.length ? estudos.map((e) => `<div class="card"><strong>${esc(e.titulo)}</strong><br><small class="sec">${esc(e.diretorio || '')} · Coord.: ${esc(e.coordenador || '-')} · ${e.ativo !== false ? 'recrutando' : 'inativo'}</small></div>`).join('')
    : '<div class="card"><p class="sec">Nenhum estudo cadastrado para esta patologia. <a href="#/pesquisa">Cadastrar estudo</a></p></div>'}`;

  if ($('#bEd')) $('#bEd').onclick = () => { location.hash = '#/patologia/' + encodeURIComponent(pat.id) + (editar ? '' : '/editar'); };
  $('#bAvaliar').onclick = () => {
    if (sessao && !sessao.salvo && sessao.etapa !== 'consentimento' && !confirm('Descartar a avaliação em andamento?')) return;
    novaSessao();
    sessao.patologiaId = pat.id;
    location.hash = '#/nova';
  };
  $('#bXls').onclick = () => {
    const linhas = linhasIdentificadas(avs).map((l, i) => {
      const o = { ...l };
      for (const it of pat.roteiro || []) o[it.pergunta] = (avs[i].roteiro || []).find((x) => x.id === it.id)?.valor ?? '';
      return o;
    });
    baixarXLSX(`fisiovoz_${pat.id}_${new Date().toISOString().slice(0, 10)}.xlsx`, { [pat.nome.slice(0, 28)]: linhas, AnamneseEspecifica: linhasAnamneseEspecifica(avs) })
      .catch((e) => toast(e.message, 'erro'));
  };
  if (editar && souModerador()) ligarEditorPatologia(pat);
}

function itemHTML(it) {
  return `
    <div class="card" data-item="${esc(it.id)}" style="background:var(--sup2)">
      <div class="campo"><label>Pergunta</label><input data-k="pergunta" value="${esc(it.pergunta)}" placeholder="ex.: Qual lado foi afetado?"></div>
      <div class="campo"><label>Palavras-chave que indicam a resposta na conversa (separadas por vírgula)</label><input data-k="palavras" value="${esc(it.palavras)}" placeholder="ex.: lado, hemiparesia"></div>
      <div class="campo"><label>Opções de resposta (opcional, separadas por vírgula)</label><input data-k="opcoes" value="${esc(it.opcoes)}" placeholder="ex.: direito, esquerdo, bilateral – ou: sim, não"></div>
      <button type="button" class="btn-peq btn-perigo" data-rm>Remover pergunta</button>
    </div>`;
}

function editorPatologia(pat) {
  return `
    <h2>Editar patologia</h2>
    <form class="card" id="fPat">
      <div class="grade">
        <div class="campo"><label for="pNome" class="obrig">Nome</label><input id="pNome" value="${esc(pat.nome)}" required></div>
        <div class="campo"><label for="pCid">CID-10</label><input id="pCid" value="${esc(pat.cid)}"></div>
        <div class="campo"><label for="pArea">Área</label><select id="pArea">${AREAS.map((x) => `<option ${x === pat.area ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
      </div>
      <div class="campo"><label for="pSin">Termos que identificam a patologia no diagnóstico (separados por vírgula)</label><input id="pSin" value="${esc(pat.sinonimos)}"></div>
      <label class="check"><input type="checkbox" id="pAtivo" ${pat.ativo !== false ? 'checked' : ''}> Ativa</label>
      <h3 style="margin-top:12px">Roteiro de anamnese específica</h3>
      <p class="sec" style="font-size:.88rem">O app procura primeiro a pergunta do fisioterapeuta com essas palavras e usa a resposta do paciente. Se não houver pergunta, usa a frase em que elas aparecem. Com opções definidas, a resposta é padronizada, o que é ideal para a análise por patologia.</p>
      <div id="itens">${(pat.roteiro || []).map(itemHTML).join('')}</div>
      <button type="button" class="btn-peq" id="bAddItem">+ Adicionar pergunta</button>
      <div class="linha" style="margin-top:12px"><button class="btn-pri" type="submit">Salvar patologia</button>
      ${pat.padrao ? '' : '<button type="button" class="btn-perigo" id="bRmPat">Excluir patologia</button>'}</div>
    </form>`;
}

function ligarEditorPatologia(pat) {
  const lerItens = () => $$('[data-item]').map((el) => {
    const o = { id: el.dataset.item };
    $$('[data-k]', el).forEach((inp) => (o[inp.dataset.k] = inp.value.trim()));
    return o;
  }).filter((o) => o.pergunta);
  $('#bAddItem').onclick = () => {
    $('#itens').insertAdjacentHTML('beforeend', itemHTML({ id: 'q' + db.novoId().slice(-8), pergunta: '', palavras: '', opcoes: '' }));
    ligarRemover();
    $$('[data-item]').pop().querySelector('input').focus();
  };
  const ligarRemover = () => $$('[data-rm]').forEach((b) => (b.onclick = () => { b.closest('[data-item]').remove(); }));
  ligarRemover();
  $('#fPat').onsubmit = async (e) => {
    e.preventDefault();
    const atualizado = { ...pat, nome: $('#pNome').value.trim(), cid: $('#pCid').value.trim().toUpperCase(), area: $('#pArea').value, sinonimos: $('#pSin').value.trim(), ativo: $('#pAtivo').checked, roteiro: lerItens() };
    const semPalavras = atualizado.roteiro.filter((it) => !it.palavras);
    if (semPalavras.length) { toast(`Informe palavras-chave para: ${semPalavras.map((x) => x.pergunta).join('; ')}`, 'erro'); return; }
    await db.salvar('patologias', atualizado);
    if (cfg.appsScriptUrl) { await fila.enfileirar('patologias_salvar', { patologias: [atualizado] }); processarFila(); }
    await db.auditar('patologia_editada', { patologiaId: pat.id, usuario: cfg.fisioterapeuta });
    toast('Patologia salva.');
    location.hash = '#/patologia/' + encodeURIComponent(pat.id);
  };
  if ($('#bRmPat')) $('#bRmPat').onclick = async () => {
    if (!confirm('Excluir esta patologia do repositório? As avaliações já salvas mantêm o registro.')) return;
    await db.remover('patologias', pat.id);
    if (cfg.appsScriptUrl) { await fila.enfileirar('patologias_salvar', { remover: [pat.id] }); processarFila(); }
    location.hash = '#/patologias';
  };
}

// ------------------------------------------------------------------ CONFIGURAÇÕES
// ------------------------------------------------------------------ PAPÉIS E CONVITES INDIVIDUAIS
/** Sem planilha central o app é de uso individual (tudo liberado). Com planilha, só o moderador altera estudos/roteiros/equipe. */
const souModerador = () => !cfg.appsScriptUrl || cfg.papel === 'moderador';
const ROTULO_PAPEL = { moderador: 'Moderador', fisioterapeuta: 'Fisioterapeuta' };

function codificar(o) {
  return btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Link de acesso: planilha central + token (individual) + nome do serviço. */
function linkConvite(token, extra = {}) {
  return `${location.origin}${location.pathname}#/config?equipe=${codificar({ u: cfg.appsScriptUrl, t: token, i: cfg.instituicao, ...extra })}`;
}

function lerLinkDaEquipe(b64) {
  try {
    const d = JSON.parse(decodeURIComponent(escape(atob(b64.replace(/-/g, '+').replace(/_/g, '/')))));
    const r = { url: d.url || d.u, token: d.token || d.t, inst: d.inst || d.i, setor: d.setor || d.s, nome: d.n };
    if (!/^https:\/\/script\.google\.com\//.test(r.url || '') || !r.token) return null;
    return r;
  } catch { return null; }
}

let _qr;
function carregarQR() {
  if (window.qrcode) return Promise.resolve();
  _qr ||= new Promise((ok, falha) => {
    const s = document.createElement('script');
    s.src = 'js/vendor/qrcode.js';
    s.onload = ok;
    s.onerror = () => { _qr = null; falha(new Error('Não foi possível gerar o QR code.')); };
    document.head.appendChild(s);
  });
  return _qr;
}
async function qrSVG(texto) {
  await carregarQR();
  const q = window.qrcode(0, 'L');
  q.addData(texto);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
}

/** Confirma no servidor o papel deste celular (moderador/fisioterapeuta) e se o acesso continua ativo. */
async function atualizarPapel() {
  if (!cfg.appsScriptUrl || !navigator.onLine) return;
  try {
    const r = await enviarParaPlanilha(cfg, 'teste', {});
    cfg.papel = r.papel || cfg.papel;
    if (!cfg.fisioterapeuta && r.nome) cfg.fisioterapeuta = r.nome;
    if (!cfg.crefito && r.crefito) cfg.crefito = r.crefito;
    cfg.acessoBloqueado = false;
    await db.salvarConfig(cfg);
  } catch (err) {
    if (/desativado/i.test(err.message)) {
      const novo = !cfg.acessoBloqueado;
      cfg.acessoBloqueado = true;
      await db.salvarConfig(cfg);
      if (novo) toast('Seu acesso foi desativado pelo moderador.', 'erro');
      if ((location.hash || '#/') === '#/') telaInicio();
    }
  }
}

/** Baixa os roteiros de patologia definidos pela moderação (iguais em todos os celulares). */
async function baixarPatologias({ enviarLocaisSeVazio = false } = {}) {
  if (!cfg.appsScriptUrl || !navigator.onLine) return false;
  const pend = async () => (await db.listar('fila')).some((f) => f.tipo === 'patologias_salvar');
  if (await pend()) await processarFila();
  if (await pend()) return false;
  try {
    const r = await enviarParaPlanilha(cfg, 'patologias_listar', {});
    const remotas = (r?.patologias || []).filter((x) => x && x.id && x.nome);
    const locais = await db.listar('patologias');
    if (!remotas.length) {
      if (enviarLocaisSeVazio && cfg.papel === 'moderador' && locais.length) {
        await fila.enfileirar('patologias_salvar', { patologias: locais });
        processarFila();
      }
      return true;
    }
    const ids = new Set(remotas.map((x) => x.id));
    for (const x of remotas) await db.salvar('patologias', x);
    for (const x of locais) if (!x.padrao && !ids.has(x.id)) await db.remover('patologias', x.id);
    _pats = null;
    return true;
  } catch { return false; }
}

function mensagemConvite(u, link) {
  return [
    `Olá, ${u.nome}! Este é o seu acesso pessoal ao FisioVoz – ${cfg.instituicao}.`,
    '',
    '1) Abra o link abaixo no celular e toque em "Aplicar configuração".',
    '2) Instale o app: no Android, toque em "Instalar no celular"; no iPhone, use o Safari: Compartilhar > Adicionar à Tela de Início e, dentro do app, cole este link na engrenagem.',
    '3) Na engrenagem, toque em "Baixar modelo agora" (use Wi-Fi).',
    '',
    `Seu link (pessoal – não repasse): ${link}`,
  ].join('\n');
}

function lerListaEquipe(texto) {
  return texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const p = (/[;\t]/.test(l) ? l.split(/[;\t]/) : l.split(',')).map((x) => x.trim());
    return { nome: p[0] || '', crefito: p[1] || '', whatsapp: p[2] || '', papel: /moderador/i.test(p[3] || '') ? 'moderador' : 'fisioterapeuta' };
  }).filter((u) => u.nome.length >= 3);
}

async function telaEquipe() {
  if (!cfg.appsScriptUrl) { app.innerHTML = '<div class="alerta aviso">Configure a planilha central em <a href="#/config">Configurações</a> para gerenciar a equipe.</div>'; return; }
  if (cfg.papel !== 'moderador') { app.innerHTML = '<div class="alerta aviso">Somente o moderador gerencia a equipe. <a href="#/config">Voltar</a></div>'; return; }
  app.innerHTML = '<h1>Equipe e acessos</h1><p class="sec">Carregando a equipe da planilha central…</p>';
  let usuarios = [];
  try { usuarios = (await enviarParaPlanilha(cfg, 'equipe_listar', {})).usuarios || []; }
  catch (err) { app.innerHTML = `<h1>Equipe e acessos</h1><div class="alerta erro">Não foi possível carregar a equipe: ${esc(err.message)}</div>`; return; }
  usuarios.sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
  const ativos = usuarios.filter((u) => u.ativo === 'sim');
  const nunca = ativos.filter((u) => !u.ultimo_acesso).length;

  app.innerHTML = `
    <a href="#/config" class="btn-link">← Configurações</a>
    <h1>Equipe e acessos</h1>
    <p class="sec">Cada fisioterapeuta recebe um <strong>link pessoal</strong>. O moderador pode desativar o acesso de uma pessoa sem afetar as outras. Fisioterapeutas avaliam pacientes e veem os estudos; só moderadores alteram estudos, roteiros e equipe.</p>
    <div id="qrBox"></div>
    <div class="grade" style="grid-template-columns:repeat(3,1fr);text-align:center;gap:6px;margin-bottom:12px">
      ${[['Ativos', ativos.length], ['Nunca acessaram', nunca], ['Desativados', usuarios.length - ativos.length]].map(([r, v]) => `<div class="card" style="margin:0;padding:8px"><div class="num" style="font-size:1.4rem;font-weight:700">${v}</div><small class="sec">${r}</small></div>`).join('')}
    </div>
    <div class="card">
      <h3>Instalar no meu celular (moderador)</h3>
      <p class="sec" style="font-size:.9rem">Mostre o QR code nesta tela e aponte a câmera do seu celular para ele. Abra o link e toque em <strong>Aplicar configuração</strong>.</p>
      <button class="btn-pri btn-peq" id="bMeuQR">Mostrar QR code do meu acesso</button>
    </div>
    <details class="card" ${usuarios.length ? '' : 'open'}>
      <summary><strong>+ Adicionar fisioterapeutas</strong></summary>
      <form id="fUsuario" style="margin-top:10px">
        <div class="grade">
          <div class="campo"><label for="uNome" class="obrig">Nome</label><input id="uNome" required></div>
          <div class="campo"><label for="uCref">CREFITO</label><input id="uCref"></div>
          <div class="campo"><label for="uWpp">WhatsApp (com DDD)</label><input id="uWpp" type="tel" placeholder="11 99999-9999"></div>
          <div class="campo"><label for="uPapel">Papel</label><select id="uPapel"><option value="fisioterapeuta">Fisioterapeuta</option><option value="moderador">Moderador</option></select></div>
        </div>
        <button class="btn-pri btn-peq" type="submit">Adicionar</button>
      </form>
      <div class="campo" style="margin-top:14px"><label for="uLote">Vários de uma vez: um por linha, no formato <code>Nome; CREFITO; WhatsApp</code></label>
        <textarea id="uLote" rows="6" placeholder="Ana Souza; 12345-F; 11 98888-0001&#10;Bruno Lima; 23456-F; 11 98888-0002"></textarea>
        <small class="sec">Dá para copiar as colunas direto de uma planilha do Excel ou Google Planilhas e colar aqui.</small></div>
      <button class="btn-peq" id="bLote">Adicionar todos</button>
    </details>
    <div class="linha entre"><h2>Equipe (${usuarios.length})</h2></div>
    <input type="text" id="uBusca" placeholder="Buscar por nome ou CREFITO" aria-label="Buscar na equipe">
    <div id="uLista" style="margin-top:10px"></div>`;

  const desenhar = (f = '') => {
    const fn = f.toLowerCase();
    const it = usuarios.filter((u) => !fn || `${u.nome} ${u.crefito}`.toLowerCase().includes(fn));
    $('#uLista').innerHTML = it.map((u) => `
      <div class="card" data-u="${esc(u.id)}">
        <div class="linha entre"><strong>${esc(u.nome)}</strong>
          <span><span class="chip ${u.papel === 'moderador' ? 'ok' : 'media'}">${ROTULO_PAPEL[u.papel] || 'Fisioterapeuta'}</span>
          <span class="chip ${u.ativo === 'sim' ? '' : 'erro'}">${u.ativo === 'sim' ? 'ativo' : 'desativado'}</span></span></div>
        <small class="sec">${u.crefito ? 'CREFITO ' + esc(u.crefito) + ' · ' : ''}${u.whatsapp ? esc(u.whatsapp) + ' · ' : ''}${u.ultimo_acesso ? 'último acesso ' + dataBR(u.ultimo_acesso) : '<strong>ainda não acessou</strong>'}</small>
        <div class="linha" style="margin-top:8px">
          ${u.ativo === 'sim' ? `
            ${u.whatsapp ? `<a class="btn btn-peq btn-pri" target="_blank" rel="noopener" data-wpp="${esc(u.id)}">Enviar convite no WhatsApp</a>` : ''}
            <button class="btn-peq" data-share="${esc(u.id)}">Compartilhar convite</button>
            <button class="btn-peq" data-qr="${esc(u.id)}">QR code</button>
            <button class="btn-peq btn-perigo" data-off="${esc(u.id)}">Desativar</button>` : `
            <button class="btn-peq" data-on="${esc(u.id)}">Reativar (novo link)</button>`}
        </div>
      </div>`).join('') || '<p class="vazio">Ninguém cadastrado ainda.</p>';
    for (const a of $$('[data-wpp]')) {
      const u = usuarios.find((x) => x.id === a.dataset.wpp);
      a.href = linkWhatsApp(u.whatsapp, mensagemConvite(u, linkConvite(u.token)));
    }
    $$('[data-share]').forEach((b) => (b.onclick = async () => {
      const u = usuarios.find((x) => x.id === b.dataset.share);
      const link = linkConvite(u.token);
      const texto = mensagemConvite(u, link);
      try {
        if (navigator.share) await navigator.share({ title: 'Acesso ao FisioVoz', text: texto });
        else { await navigator.clipboard.writeText(texto); toast(`Convite de ${u.nome} copiado. Cole no WhatsApp ou e-mail.`); }
      } catch (err) { if (err?.name !== 'AbortError') prompt('Copie o convite:', link); }
    }));
    $$('[data-qr]').forEach((b) => (b.onclick = () => {
      const u = usuarios.find((x) => x.id === b.dataset.qr);
      mostrarQR(`Acesso de ${u.nome}`, linkConvite(u.token), `Peça para ${esc(u.nome)} apontar a câmera do celular para o QR code e tocar em <strong>Aplicar configuração</strong>.`);
    }));
    $$('[data-off]').forEach((b) => (b.onclick = async () => {
      const u = usuarios.find((x) => x.id === b.dataset.off);
      if (!confirm(`Desativar o acesso de ${u.nome}? O celular dessa pessoa deixa de enviar dados à planilha.`)) return;
      await salvarUsuarios([{ id: u.id, ativo: false }], `Acesso de ${u.nome} desativado.`);
    }));
    $$('[data-on]').forEach((b) => (b.onclick = async () => {
      const u = usuarios.find((x) => x.id === b.dataset.on);
      await salvarUsuarios([{ id: u.id, ativo: true, novoToken: true }], `${u.nome} reativado(a). Envie o novo convite: o link antigo não funciona mais.`);
    }));
  };
  const mostrarQR = async (titulo, link, instr) => {
    try {
      const svg = await qrSVG(link);
      $('#qrBox').innerHTML = `<div class="card destaque" style="text-align:center">
        <div class="linha entre"><strong>${esc(titulo)}</strong><button class="btn-link" id="bFecharQR">Fechar</button></div>
        <div style="max-width:320px;margin:10px auto;background:#fff;padding:6px;border-radius:8px">${svg}</div>
        <p class="sec" style="font-size:.9rem">${instr}</p>
        <button class="btn-peq" id="bCopiarQR">Copiar link</button></div>`;
      $('#bFecharQR').onclick = () => ($('#qrBox').innerHTML = '');
      $('#bCopiarQR').onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Link copiado.'); } catch { prompt('Copie o link:', link); } };
      window.scrollTo(0, 0);
    } catch (err) { toast(err.message, 'erro'); }
  };
  const salvarUsuarios = async (lista, msg) => {
    try {
      await enviarParaPlanilha(cfg, 'equipe_salvar', { usuarios: lista });
      toast(msg);
      telaEquipe();
    } catch (err) { toast('Não foi possível salvar: ' + err.message, 'erro'); }
  };
  desenhar();
  $('#uBusca').oninput = (e) => desenhar(e.target.value);
  $('#bMeuQR').onclick = () => mostrarQR('Meu acesso de moderador', linkConvite(cfg.appsScriptToken, { s: cfg.setor }),
    'Este QR dá acesso de <strong>moderador</strong>: use só no seu celular e não compartilhe.');
  $('#fUsuario').onsubmit = (e) => {
    e.preventDefault();
    salvarUsuarios([{ nome: $('#uNome').value.trim(), crefito: $('#uCref').value.trim(), whatsapp: $('#uWpp').value.trim(), papel: $('#uPapel').value }], 'Fisioterapeuta adicionado(a). Envie o convite.');
  };
  $('#bLote').onclick = () => {
    const lista = lerListaEquipe($('#uLote').value);
    if (!lista.length) { toast('Cole ao menos uma linha com o nome.', 'erro'); return; }
    const existentes = new Set(usuarios.map((u) => String(u.nome).toLowerCase()));
    const novos = lista.filter((u) => !existentes.has(u.nome.toLowerCase()));
    if (!novos.length) { toast('Todos já estão cadastrados.'); return; }
    if (!confirm(`Adicionar ${novos.length} pessoa(s) à equipe?`)) return;
    salvarUsuarios(novos, `${novos.length} pessoa(s) adicionada(s). Agora envie os convites.`);
  };
}

async function telaConfig(equipe) {
  const conv = equipe ? lerLinkDaEquipe(equipe) : null;
  app.innerHTML = `
    ${equipe ? (conv ? `<div class="card destaque">
        <h2 style="margin-top:0">Configurar este celular para a equipe</h2>
        <p>Serviço: <strong>${esc(conv.inst || '-')}</strong>${conv.setor ? ` · setor ${esc(conv.setor)}` : ''}</p>
        ${cfg.appsScriptUrl && cfg.appsScriptToken && cfg.appsScriptToken !== conv.token ? '<p class="alerta aviso">Este celular já tem um acesso configurado. Aplicar o link substitui o acesso atual.</p>' : ''}
        <p class="sec" style="font-size:.9rem">O app vai usar a planilha central da equipe para salvar as avaliações, avisar os pesquisadores e baixar a lista de estudos.</p>
        <div class="linha"><button class="btn-pri" id="bAplicarEquipe">Aplicar configuração</button><a class="btn" href="#/config">Agora não</a></div>
      </div>` : '<div class="alerta erro">Link de configuração inválido ou incompleto. Peça um novo link à coordenação.</div>') : ''}
    <h1>Configurações</h1>
    <form id="fCfg">
      <fieldset><legend>Avaliador</legend>
        <div class="campo"><label for="cNome" class="obrig">Nome do fisioterapeuta</label><input id="cNome" value="${esc(cfg.fisioterapeuta)}" autocomplete="name"></div>
        <div class="campo"><label for="cCref">CREFITO</label><input id="cCref" value="${esc(cfg.crefito)}"></div>
        <div class="campo"><label for="cSetor">Setor padrão</label><input id="cSetor" value="${esc(cfg.setor)}" placeholder="ex.: Enfermaria de Neurologia"></div>
        <div class="campo"><label for="cInst">Nome do serviço (aparece nas notificações)</label><input id="cInst" value="${esc(cfg.instituicao)}"></div>
      </fieldset>
      <fieldset><legend>Transcrição e vozes</legend>
        <div class="campo"><label for="cModelo">Modelo de transcrição (Whisper, gratuito, roda no aparelho)</label>
          <select id="cModelo">
            <option value="Xenova/whisper-tiny">Tiny – ~40 MB, mais rápido, menos preciso</option>
            <option value="Xenova/whisper-base">Base – ~80 MB, equilíbrio (recomendado no celular)</option>
            <option value="Xenova/whisper-small">Small – ~250 MB, mais preciso (computador ou celular potente)</option>
          </select></div>
        <div class="campo"><label for="cDisp">Processamento</label>
          <select id="cDisp"><option value="auto">Automático (GPU se disponível)</option><option value="wasm">CPU (mais compatível)</option><option value="webgpu">GPU (WebGPU)</option></select></div>
        <div class="campo"><label for="cRigor">Rigor da separação de vozes</label>
          <select id="cRigor"><option value="2">Rígido – exclui mais falas duvidosas</option><option value="3">Padrão</option><option value="4">Tolerante – exclui menos</option></select></div>
        <label class="check"><input type="checkbox" id="cRuido" ${cfg.reducaoRuido ? 'checked' : ''}> <span><strong>Remover o ruído da sala</strong> usando o perfil gravado no 1º teste da calibração</span></label>
        <label class="check"><input type="checkbox" id="cPortao" ${cfg.portaoVozes ? 'checked' : ''}> <span><strong>Filtro de vozes:</strong> enviar à transcrição apenas os trechos do fisioterapeuta e do paciente (recomendado em sala barulhenta)</span></label>
        <label class="check"><input type="checkbox" id="cAudio" ${cfg.guardarAudio ? 'checked' : ''}> Guardar o áudio da avaliação neste aparelho (desligado por padrão, por privacidade)</label>
        <button type="button" id="bPre" class="btn-peq">Baixar modelo agora (use Wi-Fi)</button> <small class="sec" id="preMsg"></small>
      </fieldset>
      <fieldset><legend>Pesquisa integrada</legend>
        <div class="campo"><label for="cIdent">Identificação do paciente nas notificações</label>
          <select id="cIdent"><option value="completa">Nome completo + prontuário</option><option value="iniciais">Somente iniciais + prontuário (mais privado)</option></select></div>
        <label class="check"><input type="checkbox" id="cNotAuto" ${cfg.notificarAutomatico ? 'checked' : ''}> <span><strong>Avisar os pesquisadores automaticamente</strong> por e-mail ao salvar a avaliação (quando o paciente autorizou contato)</span></label>
        <label class="check"><input type="checkbox" id="cInel" ${cfg.notificarInelegiveis ? 'checked' : ''}> Avisar também os coordenadores quando o paciente tem a patologia mas <strong>não</strong> entra no estudo</label>
      </fieldset>
      <fieldset><legend>Planilha central e e-mails (Google Apps Script – gratuito)</legend>
        <div class="campo"><label for="cUrl">URL do App da Web</label><input id="cUrl" type="url" value="${esc(cfg.appsScriptUrl)}" placeholder="https://script.google.com/macros/s/…/exec"></div>
        <div class="campo"><label for="cTok">Token de acesso (o mesmo definido no script)</label><input id="cTok" type="password" value="${esc(cfg.appsScriptToken)}" autocomplete="off"></div>
        <label class="check"><input type="checkbox" id="cAuto" ${cfg.enviarAutomatico ? 'checked' : ''}> Enviar cada avaliação automaticamente para a planilha central ao salvar</label>
        ${cfg.papel && cfg.appsScriptUrl ? `<p style="margin:4px 0 10px">Seu acesso: <span class="chip ${cfg.papel === 'moderador' ? 'ok' : 'media'}">${ROTULO_PAPEL[cfg.papel]}</span>${cfg.acessoBloqueado ? ' <span class="chip erro">desativado pelo moderador</span>' : ''}</p>` : ''}
        <div class="linha">
          <button type="button" id="bTeste" class="btn-peq">Testar conexão</button>
          ${cfg.papel === 'moderador' && cfg.appsScriptUrl ? '<a class="btn btn-peq btn-pri" href="#/equipe">Gerenciar equipe e convites</a>' : ''}
        </div>
        <div class="campo" style="margin-top:10px"><label for="cLinkEquipe">Recebeu um link da equipe? Cole aqui</label>
          <div class="linha" style="flex-wrap:nowrap"><input id="cLinkEquipe" type="url" placeholder="https://…#/config?equipe=…"><button type="button" class="btn-peq" id="bColarEquipe">Usar</button></div>
          <small class="sec">No iPhone, use este campo dentro do app instalado (a tela inicial não compartilha dados com o Safari).</small></div>
        <p class="sec" style="font-size:.85rem">Cada fisioterapeuta recebe um link de acesso pessoal, criado pelo moderador em <em>Gerenciar equipe e convites</em>. Passo a passo: <a href="https://github.com/talesfisioterapeuta-byte/App_voz_avaliacao/blob/main/docs/INSTALACAO.md" target="_blank" rel="noopener">guia de instalação</a>.</p>
      </fieldset>
      <button class="btn-pri btn-bloco" type="submit">Salvar configurações</button>
    </form>
    <h2>Privacidade</h2>
    <div class="card linha">
      <button class="btn-peq" id="bPerfil">Apagar meu perfil de voz</button>
      <button class="btn-peq btn-perigo" id="bApagar">Apagar todos os dados deste aparelho</button>
    </div>
    <p class="sec" style="font-size:.8rem">FisioVoz ${APP_VERSAO} · NLP ${NLP_VERSAO}</p>`;
  $('#cModelo').value = cfg.modelo;
  $('#cDisp').value = cfg.dispositivo;
  $('#cRigor').value = String(cfg.rigorVozes);
  $('#cIdent').value = cfg.identificacaoNotificacao;
  const ler = () => ({
    ...cfg, fisioterapeuta: $('#cNome').value.trim(), crefito: $('#cCref').value.trim(), setor: $('#cSetor').value.trim(), instituicao: $('#cInst').value.trim(),
    modelo: $('#cModelo').value, dispositivo: $('#cDisp').value, rigorVozes: Number($('#cRigor').value), reducaoRuido: $('#cRuido').checked, portaoVozes: $('#cPortao').checked, guardarAudio: $('#cAudio').checked,
    identificacaoNotificacao: $('#cIdent').value, notificarInelegiveis: $('#cInel').checked, notificarAutomatico: $('#cNotAuto').checked,
    appsScriptUrl: $('#cUrl').value.trim(), appsScriptToken: $('#cTok').value.replace(/[\s"']/g, ''), enviarAutomatico: $('#cAuto').checked,
  });
  $('#fCfg').onsubmit = async (e) => {
    e.preventDefault();
    cfg = ler();
    await db.salvarConfig(cfg);
    toast('Configurações salvas.');
    $('#instituicao').textContent = cfg.instituicao;
  };
  $('#bTeste').onclick = async () => {
    try {
      const r = await enviarParaPlanilha(ler(), 'teste', { quando: new Date().toISOString() });
      cfg = { ...ler(), papel: r?.papel || 'moderador', acessoBloqueado: false };
      if (!cfg.fisioterapeuta && r?.nome) cfg.fisioterapeuta = r.nome;
      if (!cfg.crefito && r?.crefito) cfg.crefito = r.crefito;
      await db.salvarConfig(cfg);
      toast(`${r?.msg || 'Conexão OK.'} Você entrou como ${ROTULO_PAPEL[cfg.papel].toLowerCase()}.`);
      await baixarEstudos({ enviarLocaisSeVazio: cfg.papel === 'moderador', avisar: true });
      await baixarPatologias({ enviarLocaisSeVazio: true });
      processarFila();
      telaConfig();
    }
    catch (err) { toast(err.message, 'erro'); }
  };
  $('#bColarEquipe').onclick = () => {
    const m = $('#cLinkEquipe').value.match(/equipe=([\w-]+)/);
    if (!m || !lerLinkDaEquipe(m[1])) { toast('Link da equipe inválido.', 'erro'); return; }
    location.hash = '#/config?equipe=' + m[1];
  };
  if ($('#bAplicarEquipe')) $('#bAplicarEquipe').onclick = async () => {
    cfg = { ...cfg, appsScriptUrl: conv.url, appsScriptToken: conv.token, instituicao: conv.inst || cfg.instituicao, setor: cfg.setor || conv.setor || '', enviarAutomatico: true, notificarAutomatico: true, papel: '', acessoBloqueado: false };
    await db.salvarConfig(cfg);
    history.replaceState(null, '', '#/config');
    try {
      const r = await enviarParaPlanilha(cfg, 'teste', {});
      cfg.papel = r?.papel || 'fisioterapeuta';
      if (r?.nome) cfg.fisioterapeuta = r.nome;
      if (r?.crefito) cfg.crefito = r.crefito;
      await db.salvarConfig(cfg);
      await baixarEstudos({ avisar: true });
      await baixarPatologias();
      toast(`Celular configurado. Acesso: ${ROTULO_PAPEL[cfg.papel]}.`);
    } catch (err) { toast('Configuração salva, mas a conexão falhou: ' + err.message, 'erro'); }
    telaConfig();
    if (!cfg.fisioterapeuta) setTimeout(() => { $('#cNome')?.focus(); toast('Agora informe seu nome e CREFITO e toque em Salvar.'); }, 400);
  };
  $('#bPre').onclick = async () => {
    const m = $('#preMsg');
    m.textContent = 'Baixando…';
    try {
      await transcrever(new Float32Array(16000), dispositivo(), (d) => { if (d.tipo === 'download') m.textContent = `Baixando ${Math.round(d.progresso)}%`; });
      m.textContent = 'Modelo pronto e salvo no aparelho.';
    } catch (err) { m.textContent = 'Falhou: ' + err.message; }
  };
  $('#bPerfil').onclick = async () => { await db.remover('perfis_voz', 'fisio:' + cfg.fisioterapeuta); toast('Perfil de voz apagado.'); };
  $('#bApagar').onclick = async () => {
    if (!confirm('Apagar TODAS as avaliações, estudos, notificações e configurações deste aparelho? Faça um backup antes.')) return;
    for (const s of ['avaliacoes', 'estudos', 'notificacoes', 'perfis_voz', 'auditoria', 'config', 'patologias']) await db.limpar(s);
    for (const p of PATOLOGIAS_PADRAO) await db.salvar('patologias', p);
    cfg = await db.lerConfig();
    toast('Dados apagados.');
    location.hash = '#/';
  };
}

// ------------------------------------------------------------------ inicialização
(async function iniciar() {
  cfg = await db.lerConfig();
  if (!(await db.listar('patologias')).length) for (const p of PATOLOGIAS_PADRAO) await db.salvar('patologias', p);
  window.addEventListener('hashchange', rota);
  await rota();
  // fila de envio: ao abrir, quando a internet volta e a cada minuto
  const sincronizarTudo = () => processarFila().then(atualizarPapel).then(() => baixarEstudos()).then(() => baixarPatologias());
  sincronizarTudo();
  window.addEventListener('online', sincronizarTudo);
  setInterval(() => { if (navigator.onLine) processarFila(); }, 60000);
  verificarRascunho();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  }
})();
