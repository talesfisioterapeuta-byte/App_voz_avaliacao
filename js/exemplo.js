// Transcrição fictícia usada no modo demonstração e nos testes automatizados.
// Nenhum dado real de paciente.
const linhas = [
  ['fisio', 'Bom dia, eu sou o fisioterapeuta Carlos. Qual o seu nome completo?'],
  ['paciente', 'Meu nome é Maria Aparecida da Silva, tenho sessenta e sete anos.'],
  ['ambiente', 'Enfermeira, o leito doze precisa de troca de soro.'],
  ['fisio', 'Qual o número do seu prontuário? Aqui está registro 4587 213.'],
  ['fisio', 'A senhora foi internada por quê? O que aconteceu?'],
  ['paciente', 'Eu tive um derrame faz duas semanas, fiquei com o lado direito fraco e não consigo andar direito.'],
  ['paciente', 'Foi isquêmico, o médico falou.'],
  ['fisio', 'A senhora tem diabetes?'],
  ['paciente', 'Não, só pressão alta. Tomo losartana.'],
  ['fisio', 'Fuma?'],
  ['paciente', 'Parei de fumar faz dez anos.'],
  ['fisio', 'Já fez alguma cirurgia?'],
  ['paciente', 'Fiz cirurgia de vesícula em 2015.'],
  ['fisio', 'Tem alergia a algum remédio?'],
  ['paciente', 'Não.'],
  ['fisio', 'Mora com quem?'],
  ['paciente', 'Moro com a minha filha, numa casa com escada de doze degraus.'],
  ['fisio', 'Antes do AVC, como era o seu dia a dia?'],
  ['paciente', 'Eu andava sozinha e fazia tudo em casa. Sou aposentada, trabalhava como costureira.'],
  ['fisio', 'Está com dificuldade para engolir?'],
  ['paciente', 'Não, engulo bem.'],
  ['ambiente', 'Doutor, o paciente do leito oito está com saturação 85.'],
  ['fisio', 'De zero a dez, quanto está a sua dor?'],
  ['paciente', 'Uns seis. Dói no ombro direito.'],
  ['fisio', 'Pressão arterial doze por oito, frequência cardíaca 88, saturação 95% em ar ambiente, frequência respiratória 18.'],
  ['nao_identificado', 'Legendas pela comunidade Amara.org'],
  ['fisio', 'Força grau 3 em membro superior direito e grau 5 à esquerda. Flexão de ombro direito 90 graus.'],
  ['fisio', 'Escala de Berg 38. Deambula com andador.'],
  ['fisio', 'Já caiu alguma vez depois do AVC?'],
  ['paciente', 'Não, nunca caí.'],
  ['fisio', 'Conduta: cinesioterapia para membro superior direito, treino de marcha e equilíbrio. Objetivo: melhorar a independência na marcha.'],
];

let t = 0;
export const EXEMPLO_SEGMENTOS = linhas.map(([falante, texto]) => {
  const dur = Math.max(1.5, texto.split(' ').length * 0.35);
  const s = { inicio: Math.round(t * 10) / 10, fim: Math.round((t + dur) * 10) / 10, falante, texto };
  t += dur + 0.2;
  return s;
});
