// Banco de dados local (IndexedDB) – funciona offline no celular.
// Para consolidar os dados de toda a equipe, use a sincronização com Google Planilhas
// (apps-script/Code.gs) ou exporte a planilha .xlsx/.csv.
const NOME = 'fisiovoz', VERSAO = 3;
const STORES = ['avaliacoes', 'estudos', 'notificacoes', 'config', 'perfis_voz', 'auditoria', 'patologias', 'fila', 'rascunhos'];
let _db;

function abrir() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(NOME, VERSAO);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

async function tx(store, modo, fn) {
  const db = await abrir();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, modo);
    const st = t.objectStore(store);
    const r = fn(st);
    t.oncomplete = () => resolve(r?.result ?? r);
    t.onerror = () => reject(t.error);
  });
}

export const salvar = (store, obj) => tx(store, 'readwrite', (s) => s.put(obj)).then(() => obj);
export const obter = (store, id) => tx(store, 'readonly', (s) => s.get(id));
export const remover = (store, id) => tx(store, 'readwrite', (s) => s.delete(id));
export const listar = (store) => tx(store, 'readonly', (s) => s.getAll());
export const limpar = (store) => tx(store, 'readwrite', (s) => s.clear());

export function novoId(prefixo = '') {
  const r = crypto.getRandomValues(new Uint8Array(6));
  return prefixo + Date.now().toString(36) + Array.from(r, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function auditar(acao, detalhe = {}) {
  return salvar('auditoria', { id: novoId('log_'), quando: new Date().toISOString(), acao, ...detalhe });
}

export const CONFIG_PADRAO = {
  id: 'config',
  fisioterapeuta: '',
  crefito: '',
  setor: '',
  instituicao: 'Serviço de Fisioterapia',
  modelo: 'Xenova/whisper-base',
  dispositivo: 'auto',
  rigorVozes: 3,
  reducaoRuido: true,
  portaoVozes: true,
  guardarAudio: false,
  identificacaoNotificacao: 'completa',
  notificarInelegiveis: true,
  appsScriptUrl: '',
  appsScriptToken: '',
  enviarAutomatico: true,
  notificarAutomatico: true,
  saltPseudonimo: '',
};

export async function lerConfig() {
  const c = await obter('config', 'config');
  const cfg = { ...CONFIG_PADRAO, ...(c || {}) };
  if (!cfg.saltPseudonimo) {
    cfg.saltPseudonimo = novoId('salt_') + novoId();
    await salvar('config', cfg);
  }
  return cfg;
}
export const salvarConfig = (cfg) => salvar('config', { ...cfg, id: 'config' });

export async function backupCompleto() {
  const out = {};
  for (const s of STORES) out[s] = await listar(s);
  return { app: 'fisiovoz', exportado_em: new Date().toISOString(), dados: out };
}

export async function restaurarBackup(json) {
  if (json?.app !== 'fisiovoz' || !json.dados) throw new Error('Arquivo de backup inválido.');
  let n = 0;
  for (const s of STORES) for (const obj of json.dados[s] || []) { await salvar(s, obj); n++; }
  return n;
}
