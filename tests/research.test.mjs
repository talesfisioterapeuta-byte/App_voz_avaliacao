import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avaliarElegibilidade, avaliarEstudos, montarMensagem, linkWhatsApp, linkEmail, deveNotificar } from '../js/research.js';

const av = {
  paciente_nome: 'Maria Aparecida da Silva', prontuario: '4587213', idade: 67, sexo: 'Feminino',
  diagnostico_principal: 'Acidente Vascular Cerebral (AVC)', cid10: 'I64', comorbidades: 'Hipertensão arterial (HAS)',
  setor: 'Neurologia', leito: '12B', fisioterapeuta: 'Carlos Lima', crefito: '12345-F', criado_em: '2026-11-28T10:00:00Z',
};
const estudoAVC = { id: 'e1', titulo: 'Treino de marcha pós-AVC', diretorio: 'Neurofuncional', coordenador: 'Dra. Ana', email: 'ana@exemplo.org', whatsapp: '11 98888-7777', patologias: 'AVC', cids: 'I6', idadeMin: 40, idadeMax: 80, sexo: 'todos', exclusao: 'marcapasso, demência' };

test('patologia e faixa etária compatíveis -> potencialmente elegível', () => {
  const r = avaliarElegibilidade(estudoAVC, av);
  assert.equal(r.status, 'elegivel');
});

test('idade fora da faixa -> não elegível (com motivo)', () => {
  const r = avaliarElegibilidade({ ...estudoAVC, idadeMax: 60 }, av);
  assert.equal(r.status, 'inelegivel');
  assert.ok(r.motivos.some((m) => /fora da faixa/.test(m)));
});

test('patologia diferente -> sem relação (não notifica)', () => {
  const r = avaliarElegibilidade({ ...estudoAVC, patologias: 'DPOC', cids: 'J44' }, av);
  assert.equal(r.status, 'sem_relacao');
  assert.equal(deveNotificar({ ...r, estudo: estudoAVC }), false);
});

test('critério de exclusão afirmado na transcrição -> não elegível', () => {
  const segs = [{ falante: 'paciente', texto: 'Eu uso marcapasso desde 2019.' }];
  const r = avaliarElegibilidade(estudoAVC, av, segs);
  assert.equal(r.status, 'inelegivel');
});

test('critério de exclusão NEGADO não exclui', () => {
  const segs = [{ falante: 'fisio', texto: 'A senhora usa marcapasso?' }, { falante: 'paciente', texto: 'Não.' }];
  const r = avaliarElegibilidade(estudoAVC, av, segs);
  assert.equal(r.status, 'elegivel');
  assert.ok(r.motivos.some((m) => /negado/.test(m)));
});

test('idade ausente -> verificar', () => {
  const r = avaliarElegibilidade(estudoAVC, { ...av, idade: '' });
  assert.equal(r.status, 'verificar');
});

test('estudo inativo é ignorado', () => {
  const rs = avaliarEstudos([{ ...estudoAVC, ativo: false }, estudoAVC], av);
  assert.equal(rs.length, 1);
});

test('mensagem traz nome, patologia e fisioterapeuta avaliador', () => {
  const r = { estudo: estudoAVC, ...avaliarElegibilidade(estudoAVC, av) };
  const m = montarMensagem(r, av, { instituicao: 'Serviço de Fisioterapia' });
  assert.match(m.corpo, /Maria Aparecida da Silva/);
  assert.match(m.corpo, /Acidente Vascular Cerebral/);
  assert.match(m.corpo, /Carlos Lima/);
  assert.match(m.assunto, /Potencialmente elegível/);
  const mi = montarMensagem(r, av, { identificacaoNotificacao: 'iniciais' });
  assert.doesNotMatch(mi.corpo, /Maria Aparecida/);
  assert.match(mi.corpo, /M\.A\.S\./);
});

test('links de WhatsApp e e-mail', () => {
  assert.match(linkWhatsApp('11 98888-7777', 'oi'), /^https:\/\/wa\.me\/5511988887777\?text=oi$/);
  assert.match(linkEmail('ana@exemplo.org', 'a b', 'c'), /^mailto:ana@exemplo\.org\?subject=a%20b&body=c$/);
});
