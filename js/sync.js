// Envio para o "backend" gratuito: Google Apps Script + Google Planilhas.
// O script (apps-script/Code.gs) grava a avaliação na planilha central da equipe e
// envia os e-mails de pesquisa integrada aos coordenadores (cota gratuita do Gmail).
// Áudio NUNCA é enviado – apenas os dados estruturados revisados.

export async function enviarParaPlanilha(cfg, tipo, dados) {
  if (!cfg.appsScriptUrl) throw new Error('Configure a URL do Google Apps Script em Configurações.');
  // url_webapp: o backend usa este endereço /exec nos botões de resposta do e-mail
  // remove espaços e quebras de linha que vêm junto ao copiar o TOKEN do e-mail
  const token = String(cfg.appsScriptToken || '').replace(/[\s"']/g, '');
  const corpo = JSON.stringify({ token, tipo, dados, url_webapp: cfg.appsScriptUrl.trim() });
  // text/plain evita "preflight" CORS, que o Apps Script não suporta.
  const resp = await fetch(cfg.appsScriptUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: corpo,
    redirect: 'follow',
  });
  let json = null;
  try { json = await resp.json(); } catch { /* resposta opaca */ }
  if (!resp.ok || (json && json.ok === false)) throw new Error(json?.erro || `Falha no envio (HTTP ${resp.status}).`);
  return json || { ok: true };
}
