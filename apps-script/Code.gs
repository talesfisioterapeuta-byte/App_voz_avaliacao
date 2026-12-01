/**
 * FisioVoz – backend gratuito em Google Apps Script (planilha central + e-mails aos pesquisadores)
 * ------------------------------------------------------------------------------------------------
 * Abas criadas automaticamente na planilha:
 *   Avaliacoes          uma linha por avaliação (atualizada se reenviada)
 *   AnamneseEspecifica  uma linha por pergunta do roteiro da patologia (formato longo, Big Data)
 *   Transcricoes        trechos transcritos de cada avaliação
 *   Estudos             estudos/coordenadores sincronizados pelo app
 *   Notificacoes        cada aviso enviado + RESPOSTA do pesquisador
 *   Resumos             registro dos resumos periódicos enviados
 *   Equipe              acessos individuais (moderadores e fisioterapeutas)
 *   Patologias          roteiros de anamnese específica definidos pela moderação
 *
 * E-mails:
 *   1) Aviso imediato quando chega paciente compatível, com botões de resposta
 *      ("Vou abordar", "Incluído", "Não incluído").
 *   2) Resumo diário (ou semanal) por estudo, dizendo SE CHEGOU OU NÃO paciente
 *      compatível no período. O agendamento é instalado automaticamente.
 *
 * Instalação (passo a passo em docs/INSTALACAO.md):
 *  1. Planilha Google > Extensões > Apps Script > cole este arquivo > Salvar.
 *  2. No topo, escolha a função "configurar" > Executar > autorize. Ela cria o TOKEN, as abas,
 *     agenda o resumo diário e manda um e-mail para você com o TOKEN.
 *  3. Implantar > Nova implantação > App da Web > Executar como: Eu; Acesso: Qualquer pessoa.
 *  4. No app (engrenagem): cole a URL /exec e o TOKEN > Testar conexão (você entra como moderador)
 *     > "Gerenciar equipe e convites" para criar o acesso individual de cada fisioterapeuta.
 * (opcional) Propriedade HORA_RESUMO = 7 (hora do resumo diário).
 * Ao atualizar este código: Implantar > Gerenciar implantações > Editar > Versão: Nova versão.
 */

const ABAS = {
  avaliacoes: 'Avaliacoes', anamnese: 'AnamneseEspecifica', transcricoes: 'Transcricoes',
  estudos: 'Estudos', notificacoes: 'Notificacoes', resumos: 'Resumos', equipe: 'Equipe', patologias: 'Patologias',
};
// Ações que só o moderador pode fazer (o TOKEN do script é o do moderador principal).
const SO_MODERADOR = ['estudos', 'equipe_listar', 'equipe_salvar', 'patologias_salvar'];
const RESPOSTAS = { abordar: 'Vou abordar o paciente', incluido: 'Incluído no estudo', nao_incluido: 'Não incluído' };

// ============================================================================ configuração (rode uma vez no editor)
/** Cria o TOKEN, as abas da planilha e o agendamento do resumo diário; envia o TOKEN para o seu e-mail. */
function configurar() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) {
    token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('TOKEN', token);
  }
  const ss = planilha_();
  Object.keys(ABAS).forEach(function (k) { aba_(ABAS[k]); });
  garantirGatilho_();
  const email = Session.getActiveUser().getEmail();
  const texto = [
    'O backend do FisioVoz foi configurado.',
    '',
    'TOKEN (cole no app, em Configurações): ' + token,
    'Planilha central: ' + ss.getUrl(),
    '',
    'Próximo passo: no editor do Apps Script, Implantar > Nova implantação > tipo App da Web >',
    'Executar como: Eu > Quem pode acessar: Qualquer pessoa > Implantar. Copie a URL que termina em /exec.',
    'No app: Configurações > cole a URL e o TOKEN > Testar conexão. Você entra como MODERADOR.',
    'Depois: Configurações > Gerenciar equipe e convites, para criar o acesso individual de cada fisioterapeuta.',
    '',
    'Guarde este e-mail: o TOKEN dá acesso para gravar na planilha.',
  ].join('\n');
  if (email) MailApp.sendEmail(email, 'FisioVoz – backend configurado (TOKEN)', texto);
  Logger.log(texto);
  return { token: token, planilha: ss.getUrl(), email: email || '' };
}

// ============================================================================ entrada
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const req = JSON.parse(e.postData.contents);
    const quem = autenticar_(req.token);
    if (!quem) return json_({ ok: false, erro: 'Acesso não autorizado (token inválido). Peça um novo convite ao moderador.' });
    if (quem.bloqueado) return json_({ ok: false, erro: 'Acesso desativado pelo moderador.', bloqueado: true });
    if (SO_MODERADOR.indexOf(req.tipo) >= 0 && quem.papel !== 'moderador') return json_({ ok: false, erro: 'Apenas o moderador pode fazer isso.' });
    const d = req.dados || {};
    lembrarUrl_(req.url_webapp);
    switch (req.tipo) {
      case 'teste':
        garantirGatilho_();
        registrarAcesso_(quem);
        return json_({ ok: true, msg: 'Conexão com a planilha central OK.', papel: quem.papel, nome: quem.nome || '', crefito: quem.crefito || '' });
      case 'equipe_listar': return json_({ ok: true, usuarios: lerObjetos_(aba_(ABAS.equipe)) });
      case 'equipe_salvar': return json_(salvarEquipe_(d));
      case 'patologias_listar': return json_(listarPatologias_());
      case 'patologias_salvar': return json_(salvarPatologias_(d));
      case 'avaliacao': return json_(salvarAvaliacao_(d));
      case 'notificacao': return json_(notificar_(d));
      case 'estudos': return json_(salvarEstudos_(d));
      case 'listar_estudos': return json_(listarEstudos_());
      case 'respostas': return json_(lerRespostas_(d));
      default: return json_({ ok: false, erro: 'Tipo de requisição desconhecido.' });
    }
  } catch (err) {
    return json_({ ok: false, erro: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}

/** Página aberta pelo botão do e-mail. Pede confirmação (evita registro por antivírus de links). */
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.acao !== 'resposta') return json_({ ok: true, app: 'FisioVoz', msg: 'Backend ativo.' });
  const valido = RESPOSTAS[p.r] && p.id && p.k === assinatura_(p.id + '|' + p.r);
  const n = valido ? buscarNotificacao_(p.id) : null;
  const t = HtmlService.createTemplate(
    '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_top">' +
    '<style>body{font:16px system-ui,sans-serif;margin:0;padding:24px;background:#f4f7f8;color:#16252b}' +
    '.c{max-width:480px;margin:auto;background:#fff;border-radius:12px;padding:20px;border:1px solid #d5dfe3}' +
    'button{background:#0f5c6e;color:#fff;border:0;border-radius:10px;padding:14px 18px;font:inherit;font-weight:600;width:100%;margin-top:12px}' +
    '.s{color:#4d6169;font-size:.9rem}</style></head><body><div class="c">' +
    '<? if (!valido) { ?><h2>Link inválido</h2><p>Este link de resposta não é válido ou expirou.</p>' +
    '<? } else if (!n) { ?><h2>Aviso não encontrado</h2>' +
    '<? } else { ?><h2>Confirmar resposta</h2><p><b><?= n.estudo ?></b></p>' +
    '<p class="s">Paciente: <?= n.paciente ?><br>Patologia: <?= n.patologia ?><br>Fisioterapeuta: <?= n.fisioterapeuta ?></p>' +
    '<? if (n.resposta) { ?><p class="s">Resposta atual: <b><?= n.resposta ?></b></p><? } ?>' +
    '<p>Registrar: <b><?= rotulo ?></b></p><button id="b" onclick="enviar()">Confirmar</button><p id="m" class="s"></p>' +
    '<script>function enviar(){document.getElementById("b").disabled=true;' +
    'google.script.run.withSuccessHandler(function(r){document.getElementById("m").textContent=r;})' +
    '.withFailureHandler(function(e){document.getElementById("m").textContent="Erro: "+e.message;document.getElementById("b").disabled=false;})' +
    '.registrarResposta(<?!= JSON.stringify(id) ?>,<?!= JSON.stringify(r) ?>,<?!= JSON.stringify(k) ?>);}</script>' +
    '<? } ?></div></body></html>');
  t.valido = !!valido; t.n = n; t.rotulo = RESPOSTAS[p.r] || ''; t.id = p.id || ''; t.r = p.r || ''; t.k = p.k || '';
  return t.evaluate().setTitle('FisioVoz – resposta do pesquisador');
}

/** Chamada pela página de confirmação (google.script.run). */
function registrarResposta(id, r, k) {
  if (!RESPOSTAS[r] || k !== assinatura_(id + '|' + r)) throw new Error('Link inválido.');
  const sh = aba_(ABAS.notificacoes);
  const cab = cabecalhoAtual_(sh);
  const linha = acharLinha_(sh, 'id', id);
  if (!linha) throw new Error('Aviso não encontrado.');
  sh.getRange(linha, cab.indexOf('resposta') + 1).setValue(RESPOSTAS[r]);
  sh.getRange(linha, cab.indexOf('respondido_em') + 1).setValue(new Date().toISOString());
  return 'Resposta registrada: ' + RESPOSTAS[r] + '. Obrigado!';
}

// ============================================================================ avaliações
function salvarAvaliacao_(d) {
  const linha = d.linha || {};
  if (!linha.id) return { ok: false, erro: 'Avaliação sem ID.' };
  upsert_(aba_(ABAS.avaliacoes), linha, 'id');
  const st = aba_(ABAS.transcricoes);
  removerLinhas_(st, 'ID da avaliação', linha.id);
  (d.transcricao || []).forEach(function (t) { anexar_(st, t); });
  const sa = aba_(ABAS.anamnese);
  removerLinhas_(sa, 'ID da avaliação', linha.id);
  (d.anamnese || []).forEach(function (t) { anexar_(sa, t); });
  return { ok: true, msg: 'Avaliação registrada.' };
}

// ============================================================================ estudos
/** Lista única de estudos da equipe: cada celular envia só o que cadastrou/alterou/removeu. */
function salvarEstudos_(d) {
  const sh = aba_(ABAS.estudos);
  (d.estudos || []).forEach(function (e) { if (e.id) upsert_(sh, e, 'id'); });
  (d.remover || []).forEach(function (id) { removerLinhas_(sh, 'id', id); });
  garantirGatilho_();
  return { ok: true, msg: 'Estudos atualizados.' };
}

function listarEstudos_() {
  return { ok: true, estudos: lerObjetos_(aba_(ABAS.estudos)) };
}

// ============================================================================ equipe e acessos individuais
function gerarToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

/** Moderador principal (TOKEN do script) ou um membro ativo da aba Equipe. */
function autenticar_(token) {
  token = String(token || '');
  if (!token) return null;
  const dono = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (dono && token === dono) return { id: 'dono', papel: 'moderador', nome: '', crefito: '' };
  const sh = planilha_().getSheetByName(ABAS.equipe);
  if (!sh) return null;
  const u = lerObjetos_(sh).filter(function (x) { return String(x.token) === token; })[0];
  if (!u) return null;
  if (String(u.ativo) !== 'sim') return { bloqueado: true, nome: u.nome };
  return { id: u.id, papel: u.papel === 'moderador' ? 'moderador' : 'fisioterapeuta', nome: u.nome, crefito: u.crefito };
}

function registrarAcesso_(quem) {
  if (!quem || quem.id === 'dono') return;
  const sh = aba_(ABAS.equipe);
  const linha = acharLinha_(sh, 'id', quem.id);
  const col = cabecalhoAtual_(sh).indexOf('ultimo_acesso') + 1;
  if (linha && col) sh.getRange(linha, col).setValue(new Date().toISOString());
}

/** Cria/atualiza membros da equipe (em lote). Novos membros recebem um token individual. */
function salvarEquipe_(d) {
  const sh = aba_(ABAS.equipe);
  const atuais = lerObjetos_(sh);
  const salvos = (d.usuarios || []).map(function (u) {
    const ant = u.id ? atuais.filter(function (x) { return String(x.id) === String(u.id); })[0] : null;
    const reg = {
      id: ant ? ant.id : 'u_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12),
      nome: String(u.nome != null ? u.nome : ant ? ant.nome : '').trim(),
      crefito: String(u.crefito != null ? u.crefito : ant ? ant.crefito : '').trim(),
      whatsapp: String(u.whatsapp != null ? u.whatsapp : ant ? ant.whatsapp : '').trim(),
      email: String(u.email != null ? u.email : ant ? ant.email : '').trim(),
      papel: (u.papel || (ant && ant.papel)) === 'moderador' ? 'moderador' : 'fisioterapeuta',
      ativo: u.ativo === false || u.ativo === 'não' ? 'não' : u.ativo === true || u.ativo === 'sim' ? 'sim' : ant ? ant.ativo : 'sim',
      token: ant && !u.novoToken ? ant.token : gerarToken_(),
      criado_em: ant ? ant.criado_em : new Date().toISOString(),
      ultimo_acesso: ant ? ant.ultimo_acesso : '',
    };
    if (!reg.nome) throw new Error('Informe o nome do fisioterapeuta.');
    upsert_(sh, reg, 'id');
    return reg;
  });
  return { ok: true, usuarios: salvos };
}

// ============================================================================ roteiros de patologia compartilhados
function listarPatologias_() {
  const lista = lerObjetos_(aba_(ABAS.patologias)).map(function (l) {
    try { return JSON.parse(l.json); } catch (e) { return null; }
  }).filter(function (x) { return x && x.id; });
  return { ok: true, patologias: lista };
}

function salvarPatologias_(d) {
  const sh = aba_(ABAS.patologias);
  (d.patologias || []).forEach(function (pt) {
    if (!pt || !pt.id) return;
    upsert_(sh, { id: pt.id, nome: pt.nome || '', area: pt.area || '', cid: pt.cid || '', perguntas: (pt.roteiro || []).length, json: JSON.stringify(pt), atualizado_em: new Date().toISOString() }, 'id');
  });
  (d.remover || []).forEach(function (id) { removerLinhas_(sh, 'id', id); });
  return { ok: true, msg: 'Patologias atualizadas.' };
}

// ============================================================================ avisos aos pesquisadores
function notificar_(d) {
  if (!d.id) return { ok: false, erro: 'Aviso sem ID.' };
  if (!d.para) return { ok: false, erro: 'Estudo sem e-mail cadastrado.' };
  const destinatarios = String(d.para).split(',').length;
  if (MailApp.getRemainingDailyQuota() < destinatarios) return { ok: false, erro: 'Cota diária de e-mails do Google esgotada. O aviso será reenviado automaticamente amanhã.' };
  const sh = aba_(ABAS.notificacoes);
  if (acharLinha_(sh, 'id', d.id)) return { ok: true, msg: 'Aviso já enviado anteriormente.', duplicado: true };

  const linhas = [
    ['Paciente', d.paciente + (d.prontuario ? ' (prontuário ' + d.prontuario + ')' : '')],
    ['Idade / sexo', (d.idade || '-') + ' / ' + (d.sexo || '-')],
    ['Patologia', d.patologia + (d.cid ? ' (CID ' + d.cid + ')' : '')],
    ['Setor / leito', d.setor || '-'],
    ['Fisioterapeuta avaliador', d.fisioterapeuta || '-'],
    ['Data da avaliação', formatarData_(d.data_avaliacao)],
  ];
  const cor = { elegivel: '#1e7a46', verificar: '#8a5a00', inelegivel: '#b3261e' }[d.status_codigo] || '#0f5c6e';
  const botoes = Object.keys(RESPOSTAS).map(function (r) {
    return '<a href="' + linkResposta_(d.id, r) + '" style="display:inline-block;margin:4px 6px 4px 0;padding:10px 14px;border-radius:8px;' +
      'background:' + (r === 'nao_incluido' ? '#eef3f5;color:#16252b' : '#0f5c6e;color:#fff') + ';text-decoration:none;font-weight:600">' + RESPOSTAS[r] + '</a>';
  }).join('');
  const html =
    '<div style="font:15px/1.5 Arial,sans-serif;color:#16252b;max-width:560px">' +
    '<p style="color:#4d6169;margin:0">' + esc_(d.instituicao) + ' – Pesquisa integrada</p>' +
    '<h2 style="margin:6px 0 2px">Paciente para o estudo: ' + esc_(d.estudo) + '</h2>' +
    '<p style="margin:0 0 12px;color:#4d6169">' + esc_(d.diretorio || '') + '</p>' +
    '<p style="display:inline-block;padding:4px 10px;border-radius:999px;background:' + cor + ';color:#fff;font-weight:700;margin:0 0 12px">' + esc_(d.status) + '</p>' +
    '<table style="border-collapse:collapse;width:100%">' + linhas.map(function (l) {
      return '<tr><td style="padding:6px 8px;border-bottom:1px solid #d5dfe3;color:#4d6169;width:40%">' + esc_(l[0]) + '</td><td style="padding:6px 8px;border-bottom:1px solid #d5dfe3"><b>' + esc_(l[1]) + '</b></td></tr>';
    }).join('') + '</table>' +
    '<p style="margin:12px 0 4px"><b>Pré-triagem:</b></p><ul style="margin:0 0 12px">' + (d.motivos || []).map(function (m) { return '<li>' + esc_(m) + '</li>'; }).join('') + '</ul>' +
    '<p style="margin:12px 0 4px"><b>Responda com um toque:</b></p>' + botoes +
    '<p style="color:#4d6169;font-size:12px;margin-top:16px">Pré-triagem automática: a inclusão depende da confirmação dos critérios pelo pesquisador e do TCLE do estudo. ' +
    'Você também recebe um resumo periódico informando se chegaram ou não pacientes compatíveis.</p></div>';

  MailApp.sendEmail({ to: d.para, subject: d.assunto, body: d.corpo, htmlBody: html, name: 'FisioVoz – Pesquisa integrada' });
  anexar_(sh, {
    id: d.id, data: new Date().toISOString(), avaliacao_id: d.avaliacao_id || '', estudo_id: d.estudo_id || '',
    estudo: d.estudo || '', diretorio: d.diretorio || '', coordenador: d.coordenador || '', email: d.para,
    status: d.status || '', paciente: d.paciente || '', patologia: d.patologia || '', fisioterapeuta: d.fisioterapeuta || '',
    setor: d.setor || '', resposta: '', respondido_em: '',
  });
  return { ok: true, msg: 'E-mail enviado.' };
}

function lerRespostas_(d) {
  const ids = d.ids || [];
  const out = {};
  lerObjetos_(aba_(ABAS.notificacoes)).forEach(function (n) {
    if (!ids.length || ids.indexOf(n.id) >= 0) out[n.id] = { resposta: n.resposta || '', respondido_em: n.respondido_em || '', enviado_em: n.data || '' };
  });
  return { ok: true, respostas: out };
}

// ============================================================================ resumo "chegou ou não"
/** Executado automaticamente todo dia (gatilho instalado pelo app). Também pode ser rodado à mão. */
function enviarResumos() {
  const agora = new Date();
  const segunda = agora.getDay() === 1;
  const estudos = lerObjetos_(aba_(ABAS.estudos));
  const notifs = lerObjetos_(aba_(ABAS.notificacoes));
  let enviados = 0;
  estudos.forEach(function (e) {
    if (e.ativo !== 'sim' || !e.email || e.resumo === 'nenhum') return;
    if (MailApp.getRemainingDailyQuota() < String(e.email).split(',').length) return;
    if (e.resumo === 'semanal' && !segunda) return;
    const dias = e.resumo === 'semanal' ? 7 : 1;
    const inicio = new Date(agora.getTime() - dias * 86400000);
    const doEstudo = notifs.filter(function (n) { return String(n.estudo_id) === String(e.id); });
    const periodo = doEstudo.filter(function (n) { return new Date(n.data) >= inicio; });
    const total = doEstudo.length;
    const incluidos = doEstudo.filter(function (n) { return n.resposta === RESPOSTAS.incluido; }).length;
    const semResposta = doEstudo.filter(function (n) { return !n.resposta && n.status !== 'Não elegível'; }).length;
    const rotulo = dias === 1 ? 'nas últimas 24 horas' : 'nos últimos 7 dias';
    const assunto = periodo.length
      ? '[Pesquisa integrada] ' + periodo.length + ' paciente(s) compatível(is) ' + rotulo + ' – ' + e.titulo
      : '[Pesquisa integrada] Nenhum paciente compatível ' + rotulo + ' – ' + e.titulo;
    const tabela = periodo.length
      ? '<table style="border-collapse:collapse;width:100%;font-size:14px"><tr style="text-align:left;color:#4d6169">' +
        ['Data', 'Paciente', 'Patologia', 'Pré-triagem', 'Fisioterapeuta', 'Resposta'].map(function (h) { return '<th style="padding:6px;border-bottom:1px solid #d5dfe3">' + h + '</th>'; }).join('') + '</tr>' +
        periodo.map(function (n) {
          return '<tr>' + [formatarData_(n.data), n.paciente, n.patologia, n.status, n.fisioterapeuta, n.resposta || 'pendente']
            .map(function (c) { return '<td style="padding:6px;border-bottom:1px solid #eef3f5">' + esc_(c) + '</td>'; }).join('') + '</tr>';
        }).join('') + '</table>'
      : '<p style="padding:12px;background:#eef3f5;border-radius:8px"><b>Nenhum paciente compatível com este estudo chegou ao setor ' + rotulo + '.</b></p>';
    const html = '<div style="font:15px/1.5 Arial,sans-serif;color:#16252b;max-width:640px">' +
      '<h2 style="margin:0 0 4px">Resumo de recrutamento</h2><p style="margin:0 0 12px;color:#4d6169">' + esc_(e.titulo) + (e.diretorio ? ' · ' + esc_(e.diretorio) : '') + '</p>' +
      tabela +
      '<p style="margin-top:14px;color:#4d6169;font-size:13px">Desde o início: ' + total + ' aviso(s) · ' + incluidos + ' incluído(s) · ' + semResposta + ' aguardando resposta.</p></div>';
    const texto = periodo.length
      ? periodo.length + ' paciente(s) compatível(is) ' + rotulo + ':\n' + periodo.map(function (n) { return '- ' + n.paciente + ' | ' + n.patologia + ' | ' + n.status + ' | ' + n.fisioterapeuta; }).join('\n')
      : 'Nenhum paciente compatível com este estudo chegou ao setor ' + rotulo + '.';
    MailApp.sendEmail({ to: e.email, subject: assunto, body: texto, htmlBody: html, name: 'FisioVoz – Pesquisa integrada' });
    anexar_(aba_(ABAS.resumos), { data: agora.toISOString(), estudo_id: e.id, estudo: e.titulo, email: e.email, periodo_dias: dias, pacientes_no_periodo: periodo.length });
    enviados++;
  });
  return enviados;
}

function garantirGatilho_() {
  const existe = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'enviarResumos'; });
  if (existe) return;
  const hora = Number(PropertiesService.getScriptProperties().getProperty('HORA_RESUMO') || 7);
  ScriptApp.newTrigger('enviarResumos').timeBased().everyDays(1).atHour(hora).create();
}

// ============================================================================ utilidades
function assinatura_(texto) {
  const token = PropertiesService.getScriptProperties().getProperty('TOKEN') || '';
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(texto, token)).slice(0, 22);
}

function lembrarUrl_(url) {
  if (!/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(String(url || ''))) return;
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('WEBAPP_URL') !== url) props.setProperty('WEBAPP_URL', url);
}

function urlWebApp_() {
  return PropertiesService.getScriptProperties().getProperty('WEBAPP_URL') || ScriptApp.getService().getUrl();
}

function linkResposta_(id, r) {
  return urlWebApp_() + '?acao=resposta&id=' + encodeURIComponent(id) + '&r=' + r + '&k=' + encodeURIComponent(assinatura_(id + '|' + r));
}

function buscarNotificacao_(id) {
  const lista = lerObjetos_(aba_(ABAS.notificacoes)).filter(function (n) { return String(n.id) === String(id); });
  return lista[0] || null;
}

function formatarData_(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  return isNaN(d) ? String(iso) : Utilities.formatDate(d, Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm');
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}

/** Planilha do script (vinculado) ou, se o script for avulso, uma planilha criada para ele. */
function planilha_() {
  const ativa = SpreadsheetApp.getActiveSpreadsheet();
  if (ativa) return ativa;
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PLANILHA_ID');
  if (id) return SpreadsheetApp.openById(id);
  const ss = SpreadsheetApp.create('FisioVoz – Banco de dados');
  props.setProperty('PLANILHA_ID', ss.getId());
  return ss;
}

function aba_(nome) {
  const ss = planilha_();
  return ss.getSheetByName(nome) || ss.insertSheet(nome);
}

function cabecalhoAtual_(sheet) {
  return sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0] : [];
}

function cabecalho_(sheet, obj) {
  let cab = cabecalhoAtual_(sheet);
  const novas = Object.keys(obj).filter(function (k) { return cab.indexOf(k) === -1; });
  if (novas.length) {
    sheet.getRange(1, cab.length + 1, 1, novas.length).setValues([novas]).setFontWeight('bold');
    cab = cab.concat(novas);
    sheet.setFrozenRows(1);
  }
  return cab;
}

function anexar_(sheet, obj) {
  const cab = cabecalho_(sheet, obj);
  sheet.appendRow(cab.map(function (k) { return obj[k] === undefined ? '' : obj[k]; }));
}

function acharLinha_(sheet, coluna, valor) {
  const n = sheet.getLastRow();
  if (n < 2) return 0;
  const c = cabecalhoAtual_(sheet).indexOf(coluna) + 1;
  if (!c) return 0;
  const vals = sheet.getRange(2, c, n - 1, 1).getValues();
  for (let i = 0; i < vals.length; i++) if (String(vals[i][0]) === String(valor)) return i + 2;
  return 0;
}

function upsert_(sheet, obj, chave) {
  const cab = cabecalho_(sheet, obj);
  const valores = cab.map(function (k) { return obj[k] === undefined ? '' : obj[k]; });
  const linha = acharLinha_(sheet, chave, obj[chave]);
  if (linha) sheet.getRange(linha, 1, 1, valores.length).setValues([valores]);
  else sheet.appendRow(valores);
}

function removerLinhas_(sheet, coluna, valor) {
  const n = sheet.getLastRow();
  if (n < 2) return;
  const c = cabecalhoAtual_(sheet).indexOf(coluna) + 1;
  if (!c) return;
  const vals = sheet.getRange(2, c, n - 1, 1).getValues();
  for (let i = vals.length - 1; i >= 0; i--) if (String(vals[i][0]) === String(valor)) sheet.deleteRow(i + 2);
}

function lerObjetos_(sheet) {
  const n = sheet.getLastRow(), m = sheet.getLastColumn();
  if (n < 2 || !m) return [];
  const dados = sheet.getRange(1, 1, n, m).getValues();
  const cab = dados[0];
  return dados.slice(1).map(function (l) { const o = {}; cab.forEach(function (k, i) { o[k] = l[i]; }); return o; });
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
