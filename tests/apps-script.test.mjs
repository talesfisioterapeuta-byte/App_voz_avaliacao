// Testa apps-script/Code.gs com uma simulação de Google Planilhas, Gmail e gatilhos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

function planilhaFalsa() {
  const abas = {};
  const criarAba = () => {
    const rows = [];
    const sh = {
      rows,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      appendRow: (a) => { rows.push([...a]); },
      deleteRow: (i) => { rows.splice(i - 1, 1); },
      deleteRows: (i, n) => { rows.splice(i - 1, n); },
      setFrozenRows: () => {},
      getRange: (r, c, nr = 1, nc = 1) => {
        const rg = {
          getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => rows[r - 1 + i]?.[c - 1 + j] ?? '')),
          setValues: (v) => { v.forEach((l, i) => { rows[r - 1 + i] ||= []; l.forEach((x, j) => { rows[r - 1 + i][c - 1 + j] = x; }); }); return rg; },
          setValue: (x) => { rows[r - 1] ||= []; rows[r - 1][c - 1] = x; return rg; },
          setFontWeight: () => rg,
        };
        return rg;
      },
    };
    return sh;
  };
  return { abas, ss: { getSheetByName: (n) => abas[n] || null, insertSheet: (n) => (abas[n] = criarAba()), getUrl: () => 'https://docs.google.com/spreadsheets/d/PLANILHA', getId: () => 'PLANILHA' } };
}

function carregar(props = { TOKEN: 'segredo' }, { avulso = false } = {}) {
  const { abas, ss } = planilhaFalsa();
  const emails = [], gatilhos = [], criadas = [];
  const ctx = {
    console,
    Logger: { log: () => {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => (avulso ? null : ss), create: (n) => { criadas.push(n); return ss; }, openById: () => ss },
    MailApp: { sendEmail: (a, b, c) => emails.push(typeof a === 'string' ? { to: a, subject: b, body: c } : a) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: (s) => ({ setMimeType: () => JSON.parse(s) }), MimeType: { JSON: 'json' } },
    HtmlService: { createTemplate: (h) => ({ evaluate: () => ({ setTitle: () => ({ html: h }) }) }) },
    Utilities: {
      computeHmacSha256Signature: (t, k) => [...crypto.createHmac('sha256', k).update(t).digest()],
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      formatDate: (d) => d.toISOString(),
      getUuid: () => crypto.randomUUID(),
    },
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo', getActiveUser: () => ({ getEmail: () => 'dono@exemplo.org' }) },
    ScriptApp: {
      getProjectTriggers: () => gatilhos.map((h) => ({ getHandlerFunction: () => h })),
      newTrigger: (h) => { const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => gatilhos.push(h) }; return b; },
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/X/dev' }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), ctx);
  const post = (tipo, dados, token = 'segredo', url_webapp) => ctx.doPost({ postData: { contents: JSON.stringify({ token, tipo, dados, url_webapp }) } });
  const objetos = (nome) => { const sh = abas[nome]; if (!sh) return []; const [cab, ...ls] = sh.rows; return ls.map((l) => Object.fromEntries(cab.map((k, i) => [k, l[i]]))); };
  return { ctx, post, abas, emails, gatilhos, objetos, props, criadas };
}

const aviso = (id, estudo_id = 'e1', extra = {}) => ({
  id, para: 'ana@exemplo.org,bia@exemplo.org', assunto: 'Aviso', corpo: 'texto', instituicao: 'Serviço', estudo_id, estudo: 'Marcha pós-AVC',
  status: 'Potencialmente elegível', status_codigo: 'elegivel', motivos: ['Patologia compatível'], avaliacao_id: 'av1',
  data_avaliacao: new Date().toISOString(), paciente: 'Maria da Silva', patologia: 'AVC', fisioterapeuta: 'Carlos Lima', ...extra,
});

test('token inválido é recusado', () => {
  const { post } = carregar();
  assert.equal(post('teste', {}, 'errado').ok, false);
  assert.equal(post('teste', {}).ok, true);
});

test('estudos sincronizados e resumo diário agendado automaticamente (uma vez só)', () => {
  const { post, objetos, gatilhos } = carregar();
  post('estudos', { estudos: [{ id: 'e1', titulo: 'A', email: 'a@x.org', ativo: 'sim', resumo: 'diario' }] });
  post('estudos', { estudos: [{ id: 'e1', titulo: 'A2', email: 'a@x.org', ativo: 'sim', resumo: 'diario' }] });
  assert.deepEqual(objetos('Estudos').map((e) => e.titulo), ['A2']);
  assert.deepEqual(gatilhos, ['enviarResumos']);
});

test('aviso ao pesquisador: e-mail HTML com botões de resposta, sem duplicar no reenvio', () => {
  const { post, emails, objetos } = carregar();
  assert.equal(post('notificacao', aviso('n1')).ok, true);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, 'ana@exemplo.org,bia@exemplo.org');
  assert.equal((emails[0].htmlBody.match(/acao=resposta/g) || []).length, 3);
  assert.match(emails[0].htmlBody, /Carlos Lima/);
  const r2 = post('notificacao', aviso('n1'));
  assert.equal(r2.duplicado, true);
  assert.equal(emails.length, 1, 'reenvio da fila não manda e-mail repetido');
  assert.equal(objetos('Notificacoes').length, 1);
});

test('resposta do pesquisador é registrada e devolvida ao app', () => {
  const { ctx, post, objetos } = carregar();
  post('notificacao', aviso('n1'));
  assert.throws(() => ctx.registrarResposta('n1', 'incluido', 'assinatura-falsa'));
  const k = ctx.assinatura_('n1|incluido');
  assert.match(ctx.registrarResposta('n1', 'incluido', k), /Incluído no estudo/);
  assert.equal(objetos('Notificacoes')[0].resposta, 'Incluído no estudo');
  const r = post('respostas', { ids: ['n1'] });
  assert.equal(r.respostas.n1.resposta, 'Incluído no estudo');
  // link do e-mail abre página de confirmação (não registra sozinho)
  const pag = ctx.doGet({ parameter: { acao: 'resposta', id: 'n1', r: 'abordar', k: ctx.assinatura_('n1|abordar') } });
  assert.ok(pag.html.includes('Confirmar'));
  assert.equal(objetos('Notificacoes')[0].resposta, 'Incluído no estudo');
});

test('resumo diário: avisa quando CHEGOU e quando NÃO chegou paciente', () => {
  const { ctx, post, emails } = carregar();
  post('estudos', { estudos: [
    { id: 'e1', titulo: 'Marcha pós-AVC', email: 'ana@exemplo.org', ativo: 'sim', resumo: 'diario' },
    { id: 'e2', titulo: 'Reabilitação na DPOC', email: 'paulo@exemplo.org', ativo: 'sim', resumo: 'diario' },
    { id: 'e3', titulo: 'Estudo sem resumo', email: 'x@exemplo.org', ativo: 'sim', resumo: 'nenhum' },
    { id: 'e4', titulo: 'Inativo', email: 'y@exemplo.org', ativo: 'não', resumo: 'diario' },
  ] });
  post('notificacao', aviso('n1', 'e1'));
  emails.length = 0;
  assert.equal(ctx.enviarResumos(), 2);
  const a = emails.find((e) => e.to === 'ana@exemplo.org');
  const b = emails.find((e) => e.to === 'paulo@exemplo.org');
  assert.match(a.subject, /1 paciente\(s\) compatível/);
  assert.match(a.htmlBody, /Maria da Silva/);
  assert.match(b.subject, /Nenhum paciente compatível/);
  assert.match(b.htmlBody, /Nenhum paciente compatível com este estudo chegou/);
});

test('avaliação e anamnese específica gravadas na planilha (sem duplicar ao reenviar)', () => {
  const { post, objetos } = carregar();
  const dados = { linha: { id: 'av1', paciente_nome: 'Maria' }, transcricao: [{ 'ID da avaliação': 'av1', Texto: 'oi' }], anamnese: [{ 'ID da avaliação': 'av1', Pergunta: 'Lado?', Resposta: 'direito' }] };
  post('avaliacao', dados);
  post('avaliacao', { ...dados, linha: { id: 'av1', paciente_nome: 'Maria Silva' } });
  assert.deepEqual(objetos('Avaliacoes').map((x) => x.paciente_nome), ['Maria Silva']);
  assert.equal(objetos('AnamneseEspecifica').length, 1);
  assert.equal(objetos('Transcricoes').length, 1);
});

test('configurar(): cria TOKEN, abas e agendamento; envia o TOKEN ao dono', () => {
  const { ctx, abas, gatilhos, emails, props } = carregar({});
  const r = ctx.configurar();
  assert.match(props.TOKEN, /^[0-9a-f]{64}$/);
  assert.equal(r.token, props.TOKEN);
  for (const a of ['Avaliacoes', 'AnamneseEspecifica', 'Transcricoes', 'Estudos', 'Notificacoes', 'Resumos']) assert.ok(abas[a], a);
  assert.deepEqual(gatilhos, ['enviarResumos']);
  assert.equal(emails[0].to, 'dono@exemplo.org');
  assert.ok(emails[0].body.includes(props.TOKEN));
  const antes = props.TOKEN;
  ctx.configurar();
  assert.equal(props.TOKEN, antes, 'rodar de novo não troca o TOKEN');
  assert.deepEqual(gatilhos, ['enviarResumos']);
});

test('script avulso (sem planilha vinculada) cria a própria planilha', () => {
  const { ctx, props, criadas } = carregar({}, { avulso: true });
  ctx.configurar();
  assert.deepEqual(criadas, ['FisioVoz – Banco de dados']);
  assert.equal(props.PLANILHA_ID, 'PLANILHA');
  ctx.configurar();
  assert.equal(criadas.length, 1, 'reutiliza a mesma planilha');
});

test('botões de resposta usam a URL /exec informada pelo app (não a /dev)', () => {
  const { post, emails, props } = carregar();
  post('notificacao', aviso('n9'), 'segredo', 'https://script.google.com/macros/s/ABC_123-x/exec');
  assert.equal(props.WEBAPP_URL, 'https://script.google.com/macros/s/ABC_123-x/exec');
  assert.ok(emails[0].htmlBody.includes('https://script.google.com/macros/s/ABC_123-x/exec?acao=resposta'));
  assert.ok(!emails[0].htmlBody.includes('/dev?'));
  post('teste', {}, 'segredo', 'https://site-malicioso.com/exec');
  assert.equal(props.WEBAPP_URL, 'https://script.google.com/macros/s/ABC_123-x/exec', 'URL fora do Google é ignorada');
});

test('estudos: cada celular só altera o que mudou (não apaga os estudos dos outros)', () => {
  const { post, objetos } = carregar();
  post('estudos', { estudos: [{ id: 'e1', titulo: 'A', email: 'a@x.org', ativo: 'sim' }] });
  post('estudos', { estudos: [{ id: 'e2', titulo: 'B', email: 'b@x.org', ativo: 'sim' }] });
  post('estudos', { estudos: [] }); // celular novo, lista vazia
  assert.deepEqual(objetos('Estudos').map((e) => e.id), ['e1', 'e2']);
  post('estudos', { estudos: [{ id: 'e1', titulo: 'A2', email: 'a@x.org', ativo: 'sim' }], remover: ['e2'] });
  const r = post('listar_estudos', {});
  assert.deepEqual(r.estudos.map((e) => [e.id, e.titulo]), [['e1', 'A2']]);
});
