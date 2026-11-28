// Gera docs/DICIONARIO_DE_DADOS.md a partir de js/schema.js (uso: node scripts/gerar-dicionario.mjs)
import { writeFileSync } from 'node:fs';
import { CAMPOS, META } from '../js/schema.js';

const livres = new Set(['queixa_principal', 'hda', 'conduta', 'objetivos', 'observacoes']);
const linhas = [
  '# Dicionário de dados – FisioVoz',
  '',
  'Gerado automaticamente a partir de `js/schema.js`. A coluna **Pseudonimizada** indica se a variável permanece na base para pesquisa/Big Data.',
  '',
  '| Variável | Descrição | Seção | Tipo | Faixa válida | Pseudonimizada |',
  '|---|---|---|---|---|---|',
  ...[...META, ...CAMPOS].map((c) => `| \`${c.key}\` | ${c.label} | ${c.secao || 'Metadados'} | ${c.tipo || 'text'} | ${c.min != null ? `${c.min}–${c.max}` : ''} | ${c.pii || livres.has(c.key) ? 'removida' : 'mantida'} |`),
  '',
  'Variáveis adicionais da base pseudonimizada: `id_paciente_pseudo` (SHA-256 com chave secreta do serviço, permite acompanhar o mesmo paciente), `id_avaliacao_pseudo`, `ano_mes_avaliacao`, `faixa_etaria`, `n_campos_editados`, `versao_nlp`.',
  '',
];
writeFileSync(new URL('../docs/DICIONARIO_DE_DADOS.md', import.meta.url), linhas.join('\n'));
console.log('docs/DICIONARIO_DE_DADOS.md gerado.');
