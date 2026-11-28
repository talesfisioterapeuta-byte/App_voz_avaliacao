/**
 * FisioVoz – backend gratuito em Google Apps Script.
 * --------------------------------------------------------------------------
 * - Recebe as avaliações revisadas do app e grava na planilha central da equipe
 *   (abas "Avaliacoes" e "Transcricoes"), atualizando a linha se o ID já existir.
 * - Envia o e-mail de pesquisa integrada ao coordenador de cada estudo e registra
 *   na aba "Notificacoes".
 * - Áudio nunca é enviado; apenas dados estruturados revisados pelo fisioterapeuta.
 *
 * Instalação (resumo – detalhes no README):
 *  1. Crie uma planilha Google (conta institucional, de preferência).
 *  2. Extensões > Apps Script > cole este arquivo.
 *  3. Configurações do projeto > Propriedades do script > adicione TOKEN = <senha longa>.
 *  4. Implantar > Nova implantação > App da Web > Executar como: Eu;
 *     Quem pode acessar: Qualquer pessoa (o TOKEN protege o acesso).
 *  5. Copie a URL /exec e cole, com o TOKEN, nas Configurações do app.
 */

const ABAS = { avaliacoes: 'Avaliacoes', transcricoes: 'Transcricoes', notificacoes: 'Notificacoes' };

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const req = JSON.parse(e.postData.contents);
    const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || req.token !== token) return json_({ ok: false, erro: 'Token inválido. Confira o TOKEN nas propriedades do script e no app.' });

    if (req.tipo === 'teste') return json_({ ok: true, msg: 'Conexão com a planilha central OK.' });
    if (req.tipo === 'avaliacao') return json_(salvarAvaliacao_(req.dados));
    if (req.tipo === 'notificacao') return json_(notificar_(req.dados));
    return json_({ ok: false, erro: 'Tipo de requisição desconhecido.' });
  } catch (err) {
    return json_({ ok: false, erro: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return json_({ ok: true, app: 'FisioVoz', msg: 'Backend ativo. Use POST a partir do app.' });
}

function salvarAvaliacao_(dados) {
  const linha = dados.linha || {};
  const id = linha.id;
  if (!id) return { ok: false, erro: 'Avaliação sem ID.' };
  upsert_(aba_(ABAS.avaliacoes), linha, 'id');

  // Transcrição: substitui as linhas desta avaliação
  const st = aba_(ABAS.transcricoes);
  removerLinhas_(st, 'ID da avaliação', id);
  (dados.transcricao || []).forEach(function (t) { anexar_(st, t); });
  return { ok: true, msg: 'Avaliação registrada.' };
}

function notificar_(d) {
  if (!d.para) return { ok: false, erro: 'Coordenador sem e-mail cadastrado.' };
  MailApp.sendEmail({ to: d.para, subject: d.assunto, body: d.corpo, name: 'FisioVoz – Pesquisa integrada' });
  anexar_(aba_(ABAS.notificacoes), {
    data: new Date().toISOString(),
    avaliacao_id: d.avaliacao_id || '',
    estudo: d.estudo || '',
    diretorio: d.diretorio || '',
    coordenador: d.coordenador || '',
    email: d.para,
    status: d.status || '',
    assunto: d.assunto || '',
  });
  return { ok: true, msg: 'E-mail enviado.' };
}

// ---------------------------------------------------------------- utilidades de planilha
function aba_(nome) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(nome) || ss.insertSheet(nome);
}

function cabecalho_(sheet, obj) {
  const chaves = Object.keys(obj);
  let cab = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0] : [];
  const novas = chaves.filter(function (k) { return cab.indexOf(k) === -1; });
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

function upsert_(sheet, obj, chave) {
  const cab = cabecalho_(sheet, obj);
  const col = cab.indexOf(chave) + 1;
  const valores = cab.map(function (k) { return obj[k] === undefined ? '' : obj[k]; });
  const n = sheet.getLastRow();
  if (n > 1) {
    const ids = sheet.getRange(2, col, n - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(obj[chave])) {
        sheet.getRange(i + 2, 1, 1, valores.length).setValues([valores]);
        return;
      }
    }
  }
  sheet.appendRow(valores);
}

function removerLinhas_(sheet, coluna, valor) {
  const n = sheet.getLastRow();
  if (n < 2) return;
  const cab = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const c = cab.indexOf(coluna) + 1;
  if (!c) return;
  const vals = sheet.getRange(2, c, n - 1, 1).getValues();
  for (let i = vals.length - 1; i >= 0; i--) if (String(vals[i][0]) === String(valor)) sheet.deleteRow(i + 2);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
