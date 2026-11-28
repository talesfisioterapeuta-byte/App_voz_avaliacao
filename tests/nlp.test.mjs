import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extrair, numerosPorExtenso, norm, statusLocal, ehAlucinacao } from '../js/nlp.js';
import { EXEMPLO_SEGMENTOS } from '../js/exemplo.js';

const REF = { dataReferencia: new Date('2026-11-28T12:00:00') };
const v = (r, k) => r.campos[k]?.valor;
const seg = (falante, texto) => ({ falante, texto });

test('números por extenso', () => {
  assert.equal(numerosPorExtenso(norm('doze por oito')), '12 por 8');
  assert.equal(numerosPorExtenso(norm('cento e vinte por oitenta')), '120 por 80');
  assert.equal(numerosPorExtenso(norm('sessenta e sete anos')), '67 anos');
  assert.equal(numerosPorExtenso(norm('mil novecentos e cinquenta e oito')), '1958');
  assert.equal(numerosPorExtenso(norm('trinta e seis vírgula cinco')), '36.5');
  assert.equal(numerosPorExtenso(norm('uma dor no joelho')), 'uma dor no joelho', '"uma" como artigo não vira número');
  assert.equal(numerosPorExtenso(norm('nota um')), 'nota 1');
});

test('exemplo completo de avaliação', () => {
  const r = extrair(EXEMPLO_SEGMENTOS, REF);
  assert.equal(v(r, 'paciente_nome'), 'Maria Aparecida da Silva');
  assert.equal(v(r, 'prontuario'), '4587213');
  assert.equal(v(r, 'idade'), 67);
  assert.equal(v(r, 'diagnostico_principal'), 'Acidente Vascular Cerebral (AVC)');
  assert.equal(v(r, 'cid10'), 'I64');
  assert.match(v(r, 'comorbidades'), /Hipertensão/);
  assert.match(v(r, 'comorbidades'), /Ex-tabagista/);
  assert.doesNotMatch(v(r, 'comorbidades'), /Diabetes/);
  assert.match(v(r, 'comorbidades_negadas'), /Diabetes/);
  assert.equal(v(r, 'medicamentos'), 'Losartana');
  assert.equal(v(r, 'dor_eva'), 6);
  assert.equal(v(r, 'dor_local'), 'ombro direito');
  assert.equal(v(r, 'pa_sistolica'), 120);
  assert.equal(v(r, 'pa_diastolica'), 80);
  assert.equal(v(r, 'fc'), 88);
  assert.equal(v(r, 'fr'), 18);
  assert.equal(v(r, 'spo2'), 95);
  assert.equal(v(r, 'berg'), 38);
  assert.equal(v(r, 'dispositivo_auxiliar'), 'Andador');
  assert.equal(v(r, 'quedas'), 'Nega quedas');
  assert.equal(v(r, 'tempo_evolucao'), '2 semanas');
  assert.match(v(r, 'forca_muscular'), /Grau 3 – membro superior direito/);
  assert.match(v(r, 'adm'), /flexao de ombro direito: 90°/);
  assert.match(v(r, 'conduta'), /cinesioterapia/);
  assert.match(v(r, 'objetivos'), /independência/);
});

test('GUARDRAIL: fala do ambiente nunca entra no prontuário', () => {
  const r = extrair(EXEMPLO_SEGMENTOS, REF);
  assert.notEqual(v(r, 'leito'), '12', 'leito 12 foi dito por uma voz do ambiente');
  const amb = r.segmentos.find((s) => s.falante === 'ambiente');
  assert.equal(amb.incluido, false);
});

test('GUARDRAIL: alucinações típicas do Whisper são descartadas', () => {
  assert.ok(ehAlucinacao(norm('Legendas pela comunidade Amara.org')));
  assert.ok(ehAlucinacao(norm('Obrigado por assistir!')));
  assert.ok(ehAlucinacao(norm('sim sim sim sim sim sim sim sim sim')));
  assert.ok(!ehAlucinacao(norm('Tenho dor no joelho há três meses.')));
});

test('GUARDRAIL: negação', () => {
  assert.equal(statusLocal(norm('paciente nega diabetes'), norm('paciente nega diabetes').indexOf('diabetes')), 'negado');
  const t = norm('nega diabetes, hipertensao e dislipidemia');
  assert.equal(statusLocal(t, t.indexOf('dislipidemia')), 'negado');
  const t2 = norm('sem dor no joelho, tenho hipertensao');
  assert.equal(statusLocal(t2, t2.indexOf('hipertensao')), 'afirmado');
  const r = extrair([seg('paciente', 'Não fumo e não bebo. Tenho diabetes.')], REF);
  assert.match(v(r, 'comorbidades'), /Diabetes/);
  assert.match(v(r, 'comorbidades_negadas'), /Tabagismo/);
  assert.match(v(r, 'comorbidades_negadas'), /Etilismo/);
});

test('GUARDRAIL: pergunta sem resposta não vira diagnóstico', () => {
  const r = extrair([seg('fisio', 'O senhor já teve AVC?'), seg('fisio', 'Vamos medir a pressão.')], REF);
  assert.equal(v(r, 'diagnostico_principal'), undefined);
  assert.ok(r.alertas.some((a) => /apenas perguntado/.test(a.msg)));
});

test('GUARDRAIL: suspeita não vira diagnóstico confirmado', () => {
  const r = extrair([seg('fisio', 'Paciente internado com suspeita de pneumonia.')], REF);
  assert.equal(v(r, 'diagnostico_principal'), undefined);
  assert.ok(r.alertas.some((a) => /suspeita/.test(a.msg)));
});

test('GUARDRAIL: valores fora da faixa fisiológica são rejeitados', () => {
  const r = extrair([seg('fisio', 'Saturação 150, frequência cardíaca 400, dor nota 15.')], REF);
  assert.equal(v(r, 'spo2'), undefined);
  assert.equal(v(r, 'fc'), undefined);
  assert.equal(v(r, 'dor_eva'), undefined);
  assert.ok(r.alertas.filter((a) => /rejeitado/.test(a.msg)).length >= 3);
});

test('GUARDRAIL: valores divergentes geram alerta e baixa confiança', () => {
  const r = extrair([seg('fisio', 'Saturação 92.'), seg('fisio', 'Após o exercício saturação 88.')], REF);
  assert.equal(v(r, 'spo2'), 92);
  assert.equal(r.campos.spo2.confianca, 'baixa');
  assert.ok(r.alertas.some((a) => /divergentes/.test(a.msg)));
});

test('GUARDRAIL: nome só é extraído da fala do paciente (não do fisioterapeuta se apresentando)', () => {
  const r = extrair([seg('fisio', 'Meu nome é Carlos Souza, sou o fisioterapeuta.')], REF);
  assert.equal(v(r, 'paciente_nome'), undefined);
});

test('GUARDRAIL: sexo não é inferido', () => {
  const r = extrair([seg('fisio', 'A senhora está bem?'), seg('paciente', 'Estou sim.')], REF);
  assert.equal(v(r, 'sexo'), undefined);
});

test('evidência: cada valor aponta o trecho e o falante de origem', () => {
  const r = extrair(EXEMPLO_SEGMENTOS, REF);
  const ev = r.campos.pa_sistolica.evidencias[0];
  assert.equal(ev.falante, 'fisio');
  assert.match(ev.texto, /doze por oito/);
});

test('sinais vitais e antropometria ditados', () => {
  const r = extrair([seg('fisio', 'PA 130x85, FC 72 bpm, FR 20 irpm, SpO2 97%, temperatura 36,8. Peso 80 kg, altura 1,75 m. Barthel 85, TC6 de 420 metros, TUG 12 segundos.')], REF);
  assert.equal(v(r, 'pa_sistolica'), 130);
  assert.equal(v(r, 'pa_diastolica'), 85);
  assert.equal(v(r, 'fc'), 72);
  assert.equal(v(r, 'fr'), 20);
  assert.equal(v(r, 'spo2'), 97);
  assert.equal(v(r, 'temperatura'), 36.8);
  assert.equal(v(r, 'peso'), 80);
  assert.equal(v(r, 'altura'), 1.75);
  assert.equal(v(r, 'imc'), 26.1);
  assert.equal(v(r, 'barthel'), 85);
  assert.equal(v(r, 'tc6_m'), 420);
  assert.equal(v(r, 'tug_s'), 12);
});

test('idade a partir da data de nascimento', () => {
  const r = extrair([seg('paciente', 'Eu nasci em 3 de março de 1950.')], REF);
  assert.equal(v(r, 'data_nascimento'), '03/03/1950');
  assert.equal(v(r, 'idade'), 76);
});

test('"há 3 anos" não é confundido com idade', () => {
  const r = extrair([seg('paciente', 'Tenho essa dor há 3 anos.')], REF);
  assert.equal(v(r, 'idade'), undefined);
  assert.equal(v(r, 'tempo_evolucao'), '3 anos');
});

test('sem calibração: alerta e falas não identificadas continuam sendo usadas', () => {
  const r = extrair([{ texto: 'Paciente com DPOC, saturação 89.' }], REF);
  assert.equal(v(r, 'diagnostico_principal'), 'Doença Pulmonar Obstrutiva Crônica (DPOC)');
  assert.ok(r.alertas.some((a) => /Sem calibração/.test(a.msg)));
});
