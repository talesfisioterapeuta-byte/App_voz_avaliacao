// FisioVoz – controlador da interface (SPA sem framework, roda offline como PWA).
import { CAMPOS, SECOES, CAMPO_POR_KEY, APP_VERSAO, calcularIMC } from './schema.js';
import * as db from './db.js';
import { Gravador, gravarPor, blobParaPCM16k } from './audio.js';
import { analisarQuadros, nivelRuido, limiarDeFala, janelas, montarModelo, qualidadeSeparacao, atribuirJanelas, rotularSegmentos, amostraDeVoz, SR } from './speaker.js';
import { perfilRuido, reduzirRuido, relacaoVozRuido, rotuloVozRuido, intervalosDaSessao, compactar, tempoOriginal } from './denoise.js';
import { PATOLOGIAS_PADRAO, ROTEIRO_COMUM, AREAS, extrairRoteiro, sugerirPatologia, agregar, estudosDaPatologia } from './patologias.js';
import { extrair, FALANTES, DIAGNOSTICOS, NLP_VERSAO } from './nlp.js';
import { avaliarEstudos, deveNotificar, montarMensagem, linkWhatsApp, linkEmail, STATUS } from './research.js';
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
  const h = location.hash.replace(/^#/, '') || '/';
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
    if (base === 'patologia') return await telaPatologia(arg.split('/').map(decodeURIComponent).join('/'));
    if (base === 'dados') return await telaDados();
    if (base === 'config') return await telaConfig();
    location.hash = '#/';
  } catch (err) {
    console.error(err);
    app.innerHTML = `<div class="alerta erro">Erro: ${esc(err.message)}</div>`;
  }
}

// ------------------------------------------------------------------ INÍCIO
async function telaInicio() {
  const avs = (await db.listar('avaliacoes')).sort((a, b) => (b.criado_em || '').localeCompare(a.criado_em || ''));
  app.innerHTML = `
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
        <small>${dataBR(a.criado_em)} · ${esc(a.fisioterapeuta || '')}</small>
      </a>`).join('') : `<p class="vazio">${avs.length ? 'Nada encontrado.' : 'Nenhuma avaliação salva ainda.'}</p>`;
  };
  desenhar();
  $('#busca').oninput = (e) => desenhar(e.target.value);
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
    <h1>3. Gravação da avaliação</h1>
    ${sessao.semCalibracao ? '<div class="alerta aviso">Sem calibração: as vozes não serão separadas.</div>' : ''}
    <div class="card" style="text-align:center">
      <button class="gravar" id="bGravar" aria-label="Iniciar gravação"><svg viewBox="0 0 24 24"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z"/></svg><span>Gravar</span></button>
      <div class="cronometro" id="crono">00:00</div>
      <div class="nivel" style="max-width:320px;margin:8px auto"><i id="nivel"></i></div>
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
    <details class="card" open>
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
  let timer = null;
  $('#bGravar').onclick = async () => {
    if (gravadorAtivo) return;
    try {
      gravadorAtivo = new Gravador();
      await gravadorAtivo.iniciar({ aoNivel: (r) => ($('#nivel') && ($('#nivel').style.width = Math.min(100, r * 400) + '%')) });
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
    clearInterval(timer);
    const dur = gravadorAtivo.segundos;
    sessao.audioBlob = await gravadorAtivo.parar();
    gravadorAtivo = null;
    sessao.duracao = Math.round(dur);
    irPara('processamento');
  };
  $('#arquivo').onchange = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    sessao.audioBlob = f;
    irPara('processamento');
  };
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
    sessao.segmentos = rotularSegmentos(chunks, jRot, { portao: !!mapa });
    sessao.modelo_asr = `${cfg.modelo} (${disp})`;
    await patologias();
    aplicarExtracao(true);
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
      ${sessao.audioBlob ? '<div style="margin-top:6px"><button class="btn-peq" id="bSemFiltro">Reprocessar sem filtro de vozes</button></div>' : ''}</div>` : ''}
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
  if (aba === 'form') painelFormulario(); else painelTranscricao();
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
  if (cfg.guardarAudio && sessao.audioBlob) reg.audio = sessao.audioBlob;
  if (!cfg.guardarAudio) sessao.audioBlob = null;
  await db.salvar('avaliacoes', reg);
  await db.auditar(sessao.editando ? 'avaliacao_editada' : 'avaliacao_criada', { avaliacaoId: reg.id, usuario: cfg.fisioterapeuta, editados: reg.editados });
  sessao.salvo = true;
  toast('Avaliação salva no banco de dados.');
  if (cfg.enviarAutomatico && cfg.appsScriptUrl) sincronizar(reg).catch(() => {});
  if (sessao.editando) { const id = sessao.id; sessao = null; location.hash = '#/avaliacao/' + id; return; }
  irPara('pesquisa');
}

async function sincronizar(reg) {
  try {
    await enviarParaPlanilha(cfg, 'avaliacao', { linha: achatar(reg), transcricao: linhasTranscricao([reg]) });
    reg.sincronizado = true;
    await db.salvar('avaliacoes', reg);
    toast('Enviada para a planilha central.');
  } catch (err) {
    toast('Falha ao enviar para a planilha: ' + err.message, 'erro');
    throw err;
  }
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
    alvo.innerHTML = `<div class="alerta info">Nenhum estudo cadastrado. <a href="#/pesquisa">Cadastre os estudos e coordenadores</a> para receber a pré-triagem automática.</div>`;
    return;
  }
  if (!reg.consentimento?.pesquisa) {
    alvo.innerHTML = `<div class="alerta aviso">O paciente não autorizou contato para pesquisa. Nenhuma notificação será enviada.
      <div style="margin-top:8px"><button class="btn-peq" id="bAut">Registrar autorização agora</button></div></div>`;
    $('#bAut', alvo).onclick = async () => {
      if (!confirm('Confirma que o paciente autorizou ser contatado por pesquisadores?')) return;
      reg.consentimento = { ...reg.consentimento, pesquisa: true, pesquisa_registrada_em: new Date().toISOString() };
      await db.salvar('avaliacoes', reg);
      renderPesquisaIntegrada(alvo, reg);
    };
    return;
  }
  const av = achatar(reg);
  const res = avaliarEstudos(estudos, av, reg.segmentos.filter((s) => s.falante !== 'ambiente' && !s.excluido));
  const notificar = res.filter((r) => deveNotificar(r, cfg));
  const outros = res.filter((r) => !deveNotificar(r, cfg));
  const cls = { elegivel: 'ok', verificar: 'aviso', inelegivel: 'erro', sem_relacao: '' };
  alvo.innerHTML = `
    <p class="sec">Pré-triagem pelos critérios cadastrados de cada estudo. O coordenador confirma a elegibilidade.</p>
    ${notificar.length ? '' : '<div class="alerta info">Nenhum estudo com patologia compatível.</div>'}
    ${cfg.appsScriptUrl && notificar.length ? `<button class="btn-pri btn-bloco" id="bTodos" style="margin-bottom:10px">Enviar e-mail a todos os coordenadores (${notificar.length})</button>` : ''}
    ${notificar.map((r, i) => {
      const m = montarMensagem(r, av, cfg);
      const ja = notifs.filter((n) => n.estudoId === r.estudo.id);
      return `<div class="card">
        <div class="linha entre"><h3>${esc(r.estudo.titulo)}</h3><span class="chip ${cls[r.status]}">${STATUS[r.status]}</span></div>
        <small class="sec">${esc(r.estudo.diretorio || '')} · Coord.: ${esc(r.estudo.coordenador || '-')}</small>
        <ul style="margin:6px 0;padding-left:18px;font-size:.9rem">${r.motivos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <details><summary class="sec">Ver mensagem</summary><pre class="msg">${esc(m.corpo)}</pre></details>
        <div class="linha" style="margin-top:8px">
          ${cfg.appsScriptUrl && r.estudo.email ? `<button class="btn-peq btn-pri" data-auto="${i}">E-mail automático</button>` : ''}
          ${r.estudo.whatsapp ? `<a class="btn btn-peq" data-canal="whatsapp" data-i="${i}" target="_blank" rel="noopener" href="${esc(linkWhatsApp(r.estudo.whatsapp, m.corpo))}">WhatsApp</a>` : ''}
          ${r.estudo.email ? `<a class="btn btn-peq" data-canal="email" data-i="${i}" href="${esc(linkEmail(r.estudo.email, m.assunto, m.corpo))}">Abrir e-mail</a>` : ''}
        </div>
        ${ja.length ? `<small class="sec">Notificado: ${ja.map((n) => `${dataBR(n.criado_em)} (${n.canais.join(', ')})`).join('; ')}</small>` : ''}
      </div>`;
    }).join('')}
    ${outros.length ? `<details class="card"><summary>Estudos sem relação ou não notificados (${outros.length})</summary>${outros.map((r) => `<p><strong>${esc(r.estudo.titulo)}</strong> – ${STATUS[r.status]}<br><small class="sec">${esc(r.motivos.join(' '))}</small></p>`).join('')}</details>` : ''}`;

  const registrar = async (r, canal, ok = true) => {
    const m = montarMensagem(r, av, cfg);
    const n = {
      id: db.novoId('nt_'), criado_em: new Date().toISOString(), avaliacaoId: reg.id, estudoId: r.estudo.id,
      estudoTitulo: r.estudo.titulo, diretorio: r.estudo.diretorio, coordenador: r.estudo.coordenador, email: r.estudo.email,
      status: r.status, statusTexto: STATUS[r.status], motivos: r.motivos, canais: [canal], assunto: m.assunto, entregue: ok,
      paciente: av.paciente_nome, patologia: av.diagnostico_principal, fisioterapeuta: av.fisioterapeuta,
    };
    await db.salvar('notificacoes', n);
    await db.auditar('notificacao_pesquisa', { avaliacaoId: reg.id, estudoId: r.estudo.id, canal });
    return n;
  };
  const enviarAuto = async (r) => {
    const m = montarMensagem(r, av, cfg);
    await enviarParaPlanilha(cfg, 'notificacao', { para: r.estudo.email, assunto: m.assunto, corpo: m.corpo, estudo: r.estudo.titulo, diretorio: r.estudo.diretorio || '', coordenador: r.estudo.coordenador || '', status: STATUS[r.status], avaliacao_id: reg.id });
    await registrar(r, 'e-mail automático');
  };
  $$('[data-auto]', alvo).forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { await enviarAuto(notificar[b.dataset.auto]); toast('Coordenador notificado por e-mail.'); renderPesquisaIntegrada(alvo, reg); }
    catch (err) { toast('Falha: ' + err.message, 'erro'); b.disabled = false; }
  }));
  $$('[data-canal]', alvo).forEach((a) => a.addEventListener('click', () => setTimeout(async () => { await registrar(notificar[a.dataset.i], a.dataset.canal); renderPesquisaIntegrada(alvo, reg); }, 300)));
  if ($('#bTodos', alvo)) $('#bTodos', alvo).onclick = async () => {
    $('#bTodos', alvo).disabled = true;
    let ok = 0;
    for (const r of notificar) { if (!r.estudo.email) continue; try { await enviarAuto(r); ok++; } catch (err) { toast(`${r.estudo.titulo}: ${err.message}`, 'erro'); } }
    toast(`${ok} coordenador(es) notificado(s).`);
    renderPesquisaIntegrada(alvo, reg);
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
      <p class="sec">${esc(v.diagnostico_principal || '')}${v.cid10 ? ' · CID ' + esc(v.cid10) : ''}<br>${dataBR(reg.criado_em)} · ${esc(reg.fisioterapeuta)}${reg.demo ? ' · <strong>demonstração</strong>' : ''}</p>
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
  if ($('#bSync')) $('#bSync').onclick = () => sincronizar(reg).then(() => telaAvaliacao(id)).catch(() => {});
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
  const notifs = (await db.listar('notificacoes')).sort((a, b) => b.criado_em.localeCompare(a.criado_em)).slice(0, 50);
  const e = estudos.find((x) => x.id === editarId) || { ativo: true, sexo: 'todos' };
  app.innerHTML = `
    <h1>Pesquisa integrada</h1>
    <p class="sec">Cadastre cada estudo com seu coordenador e critérios. Quando um paciente compatível for avaliado, o coordenador recebe um aviso com nome do paciente, patologia, fisioterapeuta avaliador e o resultado da pré-triagem.</p>
    <form class="card" id="fEstudo">
      <h3>${e.id ? 'Editar estudo' : 'Novo estudo'}</h3>
      <div class="grade">
        <div class="campo"><label for="eTit" class="obrig">Título do estudo</label><input id="eTit" required value="${esc(e.titulo)}"></div>
        <div class="campo"><label for="eDir">Diretório / linha de pesquisa</label><input id="eDir" value="${esc(e.diretorio)}" placeholder="ex.: Neurofuncional"></div>
        <div class="campo"><label for="eCoord" class="obrig">Coordenador(a)</label><input id="eCoord" required value="${esc(e.coordenador)}"></div>
        <div class="campo"><label for="eEmail">E-mail do coordenador</label><input id="eEmail" type="email" value="${esc(e.email)}"></div>
        <div class="campo"><label for="eWpp">WhatsApp (com DDD)</label><input id="eWpp" type="tel" value="${esc(e.whatsapp)}" placeholder="11 99999-9999"></div>
        <div class="campo"><label for="eSexo">Sexo</label><select id="eSexo"><option value="todos">Todos</option><option value="F">Feminino</option><option value="M">Masculino</option></select></div>
        <div class="campo"><label for="eMin">Idade mínima</label><input id="eMin" type="number" value="${esc(e.idadeMin)}"></div>
        <div class="campo"><label for="eMax">Idade máxima</label><input id="eMax" type="number" value="${esc(e.idadeMax)}"></div>
      </div>
      <div class="campo"><label for="ePat">Patologias-alvo (separadas por vírgula)</label><input id="ePat" list="dlPat" value="${esc(e.patologias)}" placeholder="ex.: AVC, acidente vascular cerebral">
        <datalist id="dlPat">${DIAGNOSTICOS.map((d) => `<option value="${esc(d.label)}">`).join('')}</datalist></div>
      <div class="campo"><label for="eCid">CID-10 alvo (prefixos, separados por vírgula)</label><input id="eCid" value="${esc(e.cids)}" placeholder="ex.: I6, G45"></div>
      <div class="campo"><label for="eExc">Critérios de exclusão (palavras, separadas por vírgula)</label><input id="eExc" value="${esc(e.exclusao)}" placeholder="ex.: marcapasso, gestante, demência"></div>
      <label class="check"><input type="checkbox" id="eAtivo" ${e.ativo !== false ? 'checked' : ''}> Estudo ativo (recrutando)</label>
      <div class="linha"><button class="btn-pri" type="submit">${e.id ? 'Salvar alterações' : 'Cadastrar estudo'}</button>${e.id ? '<button type="button" id="eCancel">Cancelar</button>' : ''}</div>
    </form>
    <h2>Estudos cadastrados (${estudos.length})</h2>
    ${estudos.map((x) => `<div class="card">
      <div class="linha entre"><h3>${esc(x.titulo)}</h3><span class="chip ${x.ativo !== false ? 'ok' : ''}">${x.ativo !== false ? 'ativo' : 'inativo'}</span></div>
      <small class="sec">${esc(x.diretorio || 'Sem diretório')} · ${esc(x.coordenador)} ${x.email ? '· ' + esc(x.email) : ''}</small>
      <p style="font-size:.9rem">Alvo: ${esc([x.patologias, x.cids].filter(Boolean).join(' | ') || '-')} · Idade: ${esc(x.idadeMin || '–')} a ${esc(x.idadeMax || '–')}${x.exclusao ? ' · Exclusão: ' + esc(x.exclusao) : ''}</p>
      <div class="linha"><button class="btn-peq" data-ed="${esc(x.id)}">Editar</button><button class="btn-peq btn-perigo" data-rm="${esc(x.id)}">Remover</button></div>
    </div>`).join('') || '<p class="vazio">Nenhum estudo cadastrado.</p>'}
    <h2>Notificações enviadas</h2>
    <div class="card tab-rol">${notifs.length ? `<table><tr><th>Data</th><th>Estudo</th><th>Paciente</th><th>Status</th><th>Canal</th></tr>
      ${notifs.map((n) => `<tr><td>${dataBR(n.criado_em)}</td><td>${esc(n.estudoTitulo)}</td><td>${esc(n.paciente || '')}</td><td>${esc(n.statusTexto)}</td><td>${esc(n.canais.join(', '))}</td></tr>`).join('')}</table>` : '<p class="vazio">Nenhuma notificação ainda.</p>'}</div>`;
  $('#eSexo').value = e.sexo || 'todos';
  $('#fEstudo').onsubmit = async (ev) => {
    ev.preventDefault();
    const obj = {
      id: e.id || db.novoId('es_'), titulo: $('#eTit').value.trim(), diretorio: $('#eDir').value.trim(), coordenador: $('#eCoord').value.trim(),
      email: $('#eEmail').value.trim(), whatsapp: $('#eWpp').value.trim(), sexo: $('#eSexo').value, idadeMin: $('#eMin').value, idadeMax: $('#eMax').value,
      patologias: $('#ePat').value.trim(), cids: $('#eCid').value.trim(), exclusao: $('#eExc').value.trim(), ativo: $('#eAtivo').checked,
    };
    if (!obj.patologias && !obj.cids) { toast('Informe ao menos uma patologia-alvo ou CID.', 'erro'); return; }
    await db.salvar('estudos', obj);
    toast('Estudo salvo.');
    telaPesquisa();
  };
  if ($('#eCancel')) $('#eCancel').onclick = () => telaPesquisa();
  $$('[data-ed]').forEach((b) => (b.onclick = () => telaPesquisa(b.dataset.ed)));
  $$('[data-rm]').forEach((b) => (b.onclick = async () => { if (confirm('Remover este estudo?')) { await db.remover('estudos', b.dataset.rm); telaPesquisa(); } }));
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
      ${cfg.appsScriptUrl ? `<button class="btn-bloco" id="xSync" ${pend ? '' : 'disabled'}>Enviar ${pend} pendente(s)</button>` : '<p class="sec">Configure a URL do Apps Script em <a href="#/config">Configurações</a> para consolidar as avaliações de toda a equipe numa planilha única (gratuito).</p>'}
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
    let ok = 0;
    for (const a of avs.filter((x) => !x.sincronizado)) { try { await sincronizar(a); ok++; } catch { break; } }
    toast(`${ok} avaliação(ões) enviada(s).`);
    telaDados();
  };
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
    <div class="linha entre" style="margin-top:8px"><h2>Patologias (${pats.length})</h2><button class="btn-pri btn-peq" id="bNovaPat">Nova patologia</button></div>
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
  $('#bNovaPat').onclick = async () => {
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
        <button class="btn-peq" id="bEd">${editar ? 'Fechar edição' : 'Editar roteiro'}</button>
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

  $('#bEd').onclick = () => { location.hash = '#/patologia/' + encodeURIComponent(pat.id) + (editar ? '' : '/editar'); };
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
  if (editar) ligarEditorPatologia(pat);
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
    await db.auditar('patologia_editada', { patologiaId: pat.id, usuario: cfg.fisioterapeuta });
    toast('Patologia salva.');
    location.hash = '#/patologia/' + encodeURIComponent(pat.id);
  };
  if ($('#bRmPat')) $('#bRmPat').onclick = async () => {
    if (!confirm('Excluir esta patologia do repositório? As avaliações já salvas mantêm o registro.')) return;
    await db.remover('patologias', pat.id);
    location.hash = '#/patologias';
  };
}

// ------------------------------------------------------------------ CONFIGURAÇÕES
async function telaConfig() {
  app.innerHTML = `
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
        <label class="check"><input type="checkbox" id="cInel" ${cfg.notificarInelegiveis ? 'checked' : ''}> Avisar também os coordenadores quando o paciente tem a patologia mas <strong>não</strong> entra no estudo</label>
      </fieldset>
      <fieldset><legend>Planilha central e e-mails (Google Apps Script – gratuito)</legend>
        <div class="campo"><label for="cUrl">URL do App da Web</label><input id="cUrl" type="url" value="${esc(cfg.appsScriptUrl)}" placeholder="https://script.google.com/macros/s/…/exec"></div>
        <div class="campo"><label for="cTok">Token de acesso (o mesmo definido no script)</label><input id="cTok" type="password" value="${esc(cfg.appsScriptToken)}" autocomplete="off"></div>
        <label class="check"><input type="checkbox" id="cAuto" ${cfg.enviarAutomatico ? 'checked' : ''}> Enviar cada avaliação automaticamente ao salvar</label>
        <button type="button" id="bTeste" class="btn-peq">Testar conexão</button>
        <p class="sec" style="font-size:.85rem">Passo a passo no README do projeto (pasta <code>apps-script</code>).</p>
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
    identificacaoNotificacao: $('#cIdent').value, notificarInelegiveis: $('#cInel').checked,
    appsScriptUrl: $('#cUrl').value.trim(), appsScriptToken: $('#cTok').value, enviarAutomatico: $('#cAuto').checked,
  });
  $('#fCfg').onsubmit = async (e) => {
    e.preventDefault();
    cfg = ler();
    await db.salvarConfig(cfg);
    toast('Configurações salvas.');
    $('#instituicao').textContent = cfg.instituicao;
  };
  $('#bTeste').onclick = async () => {
    try { const r = await enviarParaPlanilha(ler(), 'teste', { quando: new Date().toISOString() }); toast(r?.msg || 'Conexão OK.'); }
    catch (err) { toast(err.message, 'erro'); }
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
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  }
})();
