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
  const emails = [], gatilhos = [], criadas = [], cota = { valor: 100 };
  const ctx = {
    console,
    Logger: { log: () => {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => (avulso ? null : ss), create: (n) => { criadas.push(n); return ss; }, openById: () => ss },
    MailApp: { sendEmail: (a, b, c) => emails.push(typeof a === 'string' ? { to: a, subject: b, body: c } : a), getRemainingDailyQuota: () => cota.valor },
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
  return { ctx, post, abas, emails, gatilhos, objetos, props, criadas, cota };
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

test('equipe: convite individual, papéis e desativação de acesso', () => {
  const { post, objetos } = carregar();
  const r = post('equipe_salvar', { usuarios: [
    { nome: 'Carlos Lima', crefito: '12345-F', whatsapp: '11 98888-7777' },
    { nome: 'Dra. Ana', crefito: '999-F', papel: 'moderador' },
  ] });
  assert.equal(r.ok, true);
  const [carlos, ana] = r.usuarios;
  assert.match(carlos.token, /^[0-9a-f]{64}$/);
  assert.notEqual(carlos.token, ana.token);
  // fisioterapeuta entra com o próprio token e recebe o papel
  const t = post('teste', {}, carlos.token);
  assert.deepEqual([t.ok, t.papel, t.nome, t.crefito], [true, 'fisioterapeuta', 'Carlos Lima', '12345-F']);
  assert.ok(objetos('Equipe').find((u) => u.id === carlos.id).ultimo_acesso, 'último acesso registrado');
  // fisioterapeuta avalia e lista estudos, mas não altera estudos nem equipe
  assert.equal(post('avaliacao', { linha: { id: 'av1' } }, carlos.token).ok, true);
  assert.equal(post('listar_estudos', {}, carlos.token).ok, true);
  const neg = post('estudos', { estudos: [{ id: 'e1', titulo: 'X' }] }, carlos.token);
  assert.deepEqual([neg.ok, neg.erro], [false, 'Apenas o moderador pode fazer isso.']);
  assert.equal(post('equipe_listar', {}, carlos.token).ok, false);
  // moderadora convidada pode gerenciar
  assert.equal(post('teste', {}, ana.token).papel, 'moderador');
  assert.equal(post('estudos', { estudos: [{ id: 'e1', titulo: 'X' }] }, ana.token).ok, true);
  // desativar o Carlos não afeta os outros
  post('equipe_salvar', { usuarios: [{ id: carlos.id, ativo: false }] });
  const bloq = post('teste', {}, carlos.token);
  assert.equal(bloq.ok, false);
  assert.match(bloq.erro, /desativado/);
  assert.equal(post('teste', {}, ana.token).ok, true);
  assert.equal(objetos('Equipe').find((u) => u.id === carlos.id).nome, 'Carlos Lima', 'dados mantidos ao desativar');
  // reativar e gerar novo token (convite perdido)
  const novo = post('equipe_salvar', { usuarios: [{ id: carlos.id, ativo: true, novoToken: true }] }).usuarios[0];
  assert.notEqual(novo.token, carlos.token);
  assert.equal(post('teste', {}, carlos.token).ok, false, 'token antigo deixa de funcionar');
  assert.equal(post('teste', {}, novo.token).ok, true);
  // dono (TOKEN do script) continua moderador
  assert.equal(post('teste', {}).papel, 'moderador');
});

test('roteiros de patologia compartilhados pelo moderador', () => {
  const { post } = carregar();
  const pat = { id: 'avc', nome: 'AVC', roteiro: [{ id: 'lado', pergunta: 'Qual lado?', palavras: 'lado', opcoes: 'direito, esquerdo' }, { id: 'ortese', pergunta: 'Usa órtese?', palavras: 'ortese', opcoes: 'sim, não' }] };
  assert.equal(post('patologias_salvar', { patologias: [pat] }).ok, true);
  const l = post('patologias_listar', {});
  assert.deepEqual(l.patologias[0].roteiro.map((x) => x.id), ['lado', 'ortese']);
  post('patologias_salvar', { remover: ['avc'] });
  assert.equal(post('patologias_listar', {}).patologias.length, 0);
});

test('cota de e-mail esgotada: aviso fica pendente (sem perder) e não é marcado como enviado', () => {
  const { post, emails, cota, objetos } = carregar();
  cota.valor = 1; // aviso tem 2 destinatários
  const r = post('notificacao', aviso('n1'));
  assert.equal(r.ok, false);
  assert.match(r.erro, /Cota diária/);
  assert.equal(emails.length, 0);
  assert.equal(objetos('Notificacoes').length, 0);
  cota.valor = 100;
  assert.equal(post('notificacao', aviso('n1')).ok, true);
  assert.equal(emails.length, 1);
});
