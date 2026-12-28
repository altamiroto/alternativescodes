// Dedução da chave quando nada leu inteiro (etiqueta raspada, foto pequena, barras apagadas).
// Junta todas as leituras incompletas da foto, calcula para cada um dos 44 lugares quais números
// são prováveis e monta as chaves que fecham TODAS as contas: CNPJ/CPF do emitente e dígito
// verificador. Devolve as mais prováveis, em ordem. São sugestões: quem decide é a pessoa.
//
// Como a chave é montada (posições a partir de 0):
//   0 UF · 2 ano · 4 mês · 6 CNPJ · 20 modelo · 22 série · 25 número · 34 emissão · 35 código · 43 DV

// Trocas do leitor: número impresso → { lido: parte dos erros }. Não vale nos dois sentidos: a tinta
// espalhada fecha a curva do 9, do 8 e do 6, que viram 0; o 0 quase nunca vira 9.
const TROCAS = {
  0: { 8: 0.2, 6: 0.15, 9: 0.05, 3: 0.05 }, 1: { 7: 0.25, 4: 0.2 }, 2: { 7: 0.2, 3: 0.15 }, 3: { 0: 0.25, 8: 0.15, 9: 0.1, 5: 0.1 },
  4: { 1: 0.25, 9: 0.1 }, 5: { 6: 0.25, 3: 0.15, 8: 0.1, 0: 0.1 }, 6: { 0: 0.3, 5: 0.15, 8: 0.15 }, 7: { 1: 0.35, 2: 0.1 },
  8: { 0: 0.35, 6: 0.15, 3: 0.1, 9: 0.05 }, 9: { 0: 0.45, 3: 0.08, 8: 0.08, 4: 0.05 },
};
// P(ler `lido` | impresso `d`, a leitura errou)
const chanceDaTroca = (d, lido) => {
  const t = TROCAS[d], resto = 1 - Object.values(t).reduce((s, v) => s + v, 0);
  return t[lido] ?? resto / (9 - Object.keys(t).length);
};
// Onde ficam os emitentes, em proporção aproximada das notas (só desempata quando a UF não se lê)
const PESO_UF = { 35: 35, 31: 15, 41: 8, 42: 8, 33: 7, 43: 6, 32: 5, 52: 4, 29: 3, 26: 3, 23: 2, 53: 2, 51: 1.5, 50: 1.5, 13: 1.5, 15: 1.5 };
const UFS_IBGE = [11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33, 35, 41, 42, 43, 50, 51, 52, 53];

// Trechos de cada linha com números bastantes para ser um pedaço da chave. Letra parecida vira
// número; as outras viram '?' (ali havia um número que não se leu)
function trechosDaChave(texto) {
  const MAPA = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', J: '1', Z: '2', A: '4', S: '5', G: '6', B: '8' };
  return String(texto || '').toUpperCase().split('\n')
    .map(l => l.replace(/[A-Z]/g, c => MAPA[c] || '?').replace(/[^0-9?]/g, '').replace(/^\?+|\?+$/g, ''))
    .filter(t => (t.match(/\d/g) || []).length >= 18);
}

// Pistas fora da chave: datas (ano e mês da emissão) e protocolo (1 + UF + ano + 10 números)
function pistasDoTexto(textos, anoAtual) {
  const datas = {}, ufs = {};
  for (const texto of textos) {
    // a barra da data costuma ser lida como 1, 7 ou I
    for (const m of String(texto || '').matchAll(/([0-3]\d)\s?[/17I|]?\s?([01]\d)\s?[/17I|]?\s?20(\d\d)/g)) {
      const mes = Number(m[2]), ano = Number(m[3]);
      if (mes >= 1 && mes <= 12 && ano <= anoAtual && ano >= anoAtual - 6) datas[m[3] + m[2]] = (datas[m[3] + m[2]] || 0) + 1;
    }
    for (const m of String(texto || '').matchAll(/(?<!\d)1(\d\d)(\d\d)\d{10}(?!\d)/g)) {
      if (UFS_IBGE.includes(Number(m[1])) && Number(m[2]) <= anoAtual && Number(m[2]) >= anoAtual - 6) ufs[m[1]] = (ufs[m[1]] || 0) + 1;
    }
  }
  return { datas, ufs };
}

// Junta as leituras num palpite e soma, para cada posição, quanto cada número é provável (log)
function encaixarLeituras(trechos, semente) {
  let palpite = semente, leituras = [];
  for (let volta = 0; volta < 3; volta++) {
    leituras = trechos.map(t => encaixarTrecho(t, palpite)).filter(Boolean)
      .map(l => Object.fromEntries(Object.entries(l).filter(([, d]) => d !== '?')));
    const conta = Array.from({ length: 44 }, () => ({}));
    for (const l of leituras) for (const [p, d] of Object.entries(l)) conta[p][d] = (conta[p][d] || 0) + 1;
    palpite = conta.map(c => Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 2).filter(([, n], i, t) => n * 2 >= t[0][1]).map(([d]) => d).join(''));
  }
  return { leituras, palpite };
}

// Quanto cada leitura acerta, comparada com as chaves mais prováveis até agora: leitura cheia de
// erros (foto borrada, contraste demais) passa a pesar pouco e a boa passa a mandar
const acertoDaLeitura = (l, chaves) => {
  const total = chaves.reduce((s, [, p]) => s + Math.exp(p - chaves[0][1]), 0);
  const lidos = Object.entries(l), [ini, fim] = [Math.min(...lidos.map(([p]) => p)), Math.max(...lidos.map(([p]) => p))];
  const iguais = chaves.reduce((s, [c, p]) => s + Math.exp(p - chaves[0][1]) / total * lidos.filter(([q, d]) => c[q] === d).length, 0);
  return Math.min(0.96, Math.max(0.3, (iguais + 1) / (fim - ini + 1 + 3)));
};

// Parte dos números de uma leitura comprida que bate com a chave (sem contar UF e ano, que saem das
// pistas e das contas quando o começo da etiqueta está raspado)
function combina(l, chave) {
  const lidos = Object.entries(l).filter(([p]) => p >= 4);
  if (lidos.length < 28) return 0;
  const lugares = Math.max(...lidos.map(([p]) => p)) - Math.min(...lidos.map(([p]) => p)) + 1;
  return lidos.filter(([p, d]) => chave[p] === d).length / lugares;
}

// O quanto uma leitura crua combina com uma chave: acertos menos trocas, números comidos e inventados.
// Lixo antes e depois não conta (a linha costuma ter outros textos)
function semelhanca(t, chave) {
  let antes = new Float32Array(45), melhor = 0;
  for (let i = 1; i <= t.length; i++) {
    const agora = new Float32Array(45);
    for (let j = 1; j <= 44; j++) {
      const d = chave[j - 1], lido = t[i - 1];
      const troca = lido === d ? 1 : lido === '?' ? -0.3 : TROCAS[d][lido] ? -0.8 : -1.3;
      agora[j] = Math.max(0, antes[j - 1] + troca, antes[j] - 1.3, agora[j - 1] - 1.3);
      if (agora[j] > melhor) melhor = agora[j];
    }
    antes = agora;
  }
  return melhor;
}

// Dá para confiar que aquilo é mesmo uma chave? Uma leitura comprida que combine, e mais: CNPJ e modelo
// lidos exatos nela (por acaso, 1 em 5 mil) ou três leituras dizendo quase a mesma coisa
function confirmada(leituras, chave) {
  const notas = leituras.map(l => combina(l, chave));
  const exata = l => Array.from({ length: 16 }, (_, i) => i + 6).every(p => l[p] === chave[p]);
  return leituras.some((l, i) => notas[i] >= 0.85 && exata(l)) || (notas.some(n => n >= 0.85) && notas.filter(n => n >= 0.7).length >= 3);
}

// Soma, para cada posição, quanto cada número é provável (log)
function somarEvidencias(leituras, acertos, palpite, votosRegioes) {
  const pontos = Array.from({ length: 44 }, () => new Array(10).fill(0)), vistos = new Array(44).fill(0);
  // as leituras repetem os mesmos defeitos da etiqueta: cada uma vale menos do que uma prova independente
  const PESO = 0.55;
  leituras.forEach((l, n) => {
    const certo = acertos[n], erro = 1 - certo;
    for (const [p, lido] of Object.entries(l)) {
      vistos[p]++;
      for (let d = 0; d < 10; d++) pontos[p][d] += PESO * Math.log(String(d) === lido ? certo : erro * chanceDaTroca(d, lido));
    }
  });
  // o que o código de barras leu pela metade, só se for deste mesmo código
  for (const votos of votosRegioes) {
    const topo = votos.slice(1, 23).map(maisVotado);
    const iguais = topo.filter((c, k) => c >= 0 && palpite[2 * k].includes(String(Math.floor(c / 10))) && palpite[2 * k + 1].includes(String(c % 10))).length;
    if (iguais < 6) continue;
    for (let k = 1; k <= 22; k++) {
      const pares = Object.entries(votos[k]).filter(([c]) => Number(c) < 100), total = pares.reduce((s, [, n]) => s + n, 0);
      if (total < 3) continue;
      const dez = new Array(10).fill(0), uni = new Array(10).fill(0);
      for (const [c, n] of pares) { dez[Math.floor(c / 10)] += n / total; uni[c % 10] += n / total; }
      for (let d = 0; d < 10; d++) { pontos[2 * k - 2][d] += Math.log(0.05 + dez[d]); pontos[2 * k - 1][d] += Math.log(0.05 + uni[d]); }
      vistos[2 * k - 2]++; vistos[2 * k - 1]++;
    }
  }
  return { pontos, vistos };
}

// As melhores combinações: cada bloco traz suas opções [texto, pontos]; guarda as melhores para
// cada resto da conta do dígito verificador, então nenhuma chave boa se perde no caminho
function melhoresChaves(blocos, pontosDv, quantas = 15) {
  const peso = i => 2 + ((42 - i) % 8);
  let mesa = Array.from({ length: 11 }, () => []);
  mesa[0] = [['', 0]];
  for (const opcoes of blocos) {
    const nova = Array.from({ length: 11 }, () => []);
    mesa.forEach((lista, resto) => {
      for (const [texto, p] of lista) {
        for (const [bloco, q] of opcoes) {
          let r = resto;
          for (let i = 0; i < bloco.length; i++) r += Number(bloco[i]) * peso(texto.length + i);
          nova[r % 11].push([texto + bloco, p + q]);
        }
      }
    });
    mesa = nova.map(l => l.sort((a, b) => b[1] - a[1]).slice(0, quantas));
  }
  return mesa.flatMap((lista, resto) => {
    const dv = resto < 2 ? 0 : 11 - resto;
    return lista.map(([c, p]) => [c + dv, p + pontosDv[dv]]);
  }).sort((a, b) => b[1] - a[1]);
}

// Monta as chaves possíveis a partir do que se sabe de cada posição: [[chave, pontos]], em ordem
function chavesProvaveis({ pontos, vistos }, { datas, ufs, votos, hoje }) {
  const anoAtual = hoje.getFullYear() % 100;
  // da série em diante quase nada confere os números: não dá para inventar mais que 2 deles
  if (vistos.slice(22, 43).filter(n => !n).length > 2 || vistos.slice(6, 20).filter(n => !n).length > 4) return [];
  const valor = (texto, em) => [...texto].reduce((s, d, i) => s + pontos[em + i][d], 0);

  const blocoUf = UFS_IBGE.map(u => [String(u), valor(String(u), 0) + Math.log(PESO_UF[u] || 0.7) + Math.log(1 + 3 * (ufs[u] || 0))]);
  const blocoData = [];
  for (let atras = 0; atras <= 6; atras++) {
    for (let mes = 1; mes <= 12; mes++) {
      const aamm = String(anoAtual - atras).padStart(2, '0') + String(mes).padStart(2, '0');
      if (atras === 0 && mes > hoje.getMonth() + 1) continue;
      blocoData.push([aamm, valor(aamm, 2) - atras * 0.8 + (datas[aamm] ? 3 : 0)]);
    }
  }
  // CNPJ (ou CPF): dos números mais prováveis de cada posição, só os que fecham os dois dígitos dele
  let docs = [['', 0]];
  for (let i = 6; i < 20; i++) {
    const opcoes = pontos[i].map((p, d) => [d, p]).sort((a, b) => b[1] - a[1]).slice(0, vistos[i] ? 5 : 10);
    docs = docs.flatMap(([t, p]) => opcoes.map(([d, q]) => [t + d, p + q])).sort((a, b) => b[1] - a[1]).slice(0, 300);
  }
  docs = docs.filter(([d]) => Chave.cnpjValido(d) || (d.startsWith('000') && Chave.cpfValido(d.slice(3)))).slice(0, 25);
  if (!docs.length) return [];
  const blocos = [blocoUf, blocoData, docs, ['55', '65'].map(m => [m, valor(m, 20) + (m === '55' ? 0 : -2)])];
  for (let i = 22; i < 43; i++) {
    blocos.push(pontos[i].map((p, d) => [String(d), p + (i === 34 && d !== 1 ? -3 : 0)])); // emissão normal = 1
  }
  let chaves = melhoresChaves(blocos, pontos[43]);
  // a verificação do Code 128, se as barras a leram, desempata
  for (const v of votos) {
    const total = totalVotos(v[23]);
    if (total < 5) continue;
    chaves = chaves.map(([c, p]) => {
      let soma = 105;
      for (let k = 1; k <= 22; k++) soma += k * Number(c.slice(2 * k - 2, 2 * k));
      return [c, p + Math.log(0.3 + (v[23][soma % 103] || 0) / total)];
    });
  }
  return chaves.filter(([c]) => Chave.validar(c) && Chave.plausivel(c)).sort((a, b) => b[1] - a[1]);
}

// textos: tudo o que o OCR leu na foto; votos: leituras parciais de cada código de barras.
// Devolve [{ chave, chance, deduzidos }], da mais provável para a menos (no máximo 4). `deduzidos`:
// posições que não se leem na foto e saíram das contas e das pistas.
function deduzirChaves({ textos = [], votos = [] } = {}, hoje = new Date()) {
  const anoAtual = hoje.getFullYear() % 100;
  const trechos = textos.flatMap(trechosDaChave);
  if (!trechos.length) return [];

  // Onde a chave começa em cada trecho? CNPJ/CPF válido seguido do modelo (55 ou 65) quase não deixa
  // dúvida. Também tenta mês + 14 números + modelo (CNPJ com algum número errado) e o trecho que
  // termina junto com a chave. Fica a posição que explicar melhor todas as leituras.
  const sementes = new Map();
  const semear = (t, inicio) => {
    const s = Array.from({ length: 44 }, (_, i) => (t[inicio + i] || '').replace('?', ''));
    if (s.filter(Boolean).length >= 24) sementes.set(s.map(c => c || '.').join(''), s);
  };
  const janelas = trechos.flatMap(t => Array.from({ length: Math.max(0, t.length - 15) }, (_, i) => ({ t, i, doc: t.slice(i, i + 14) })))
    .filter(({ t, i }) => /^[56]5$/.test(t.slice(i + 14, i + 16)));
  const docValido = d => Chave.cnpjValido(d) || (/^000\d+$/.test(d) && Chave.cpfValido(d.slice(3)));
  for (const { t, i, doc } of janelas) if (docValido(doc)) semear(t, i - 6);
  if (sementes.size < 3) for (const { t, i } of janelas) if (/^(0[1-9]|1[0-2])$/.test(t.slice(Math.max(0, i - 2), i))) semear(t, i - 6);
  // o CNPJ prende o começo e o fim da linha prende o final: se a leitura comeu um número no meio,
  // cada lado encaixa num lugar. Junta os dois, e fica o que explicar mais
  const presas = [...sementes.values()].slice(0, 4), finais = [...trechos].sort((x, y) => y.length - x.length).slice(0, 4);
  for (const t of finais) {
    semear(t, t.length - 44);
    const fim = Array.from({ length: 44 }, (_, i) => (t[t.length - 44 + i] || '').replace('?', ''));
    for (const c of presas) { const m = [...c.slice(0, 22), ...fim.slice(22)]; sementes.set(m.map(d => d || '.').join(''), m); }
  }
  if (!sementes.size) return [];

  const { datas, ufs } = pistasDoTexto(textos, anoAtual);
  let melhor = null;
  const jaVistos = new Set(); // sementes diferentes costumam levar ao mesmo encaixe
  for (const semente of [...sementes.values()].slice(0, 14)) {
    const { leituras, palpite } = encaixarLeituras(trechos, semente);
    if (!leituras.length || jaVistos.has(palpite.join('.'))) continue;
    jaVistos.add(palpite.join('.'));
    let acertos = leituras.map(() => 0.75), chaves = [], vistos = [];
    for (let volta = 0; volta < 3; volta++) {
      const soma = somarEvidencias(leituras, acertos, palpite, votos);
      vistos = soma.vistos;
      chaves = chavesProvaveis(soma, { datas, ufs, votos, hoje });
      if (!chaves.length) break;
      acertos = leituras.map(l => acertoDaLeitura(l, chaves));
    }
    if (!chaves.length) continue;
    // ganha o encaixe cuja chave explica melhor as leituras cruas
    const apoio = trechos.reduce((n, t) => n + semelhanca(t, chaves[0][0]), 0);
    if (!melhor || apoio > melhor.apoio) melhor = { apoio, chaves, vistos, segura: confirmada(leituras, chaves[0][0]) };
  }
  // sem confirmação nas próprias leituras, seria chute: não sugere nada
  if (!melhor || melhor.apoio < 24 || !melhor.segura) return [];
  const topo = melhor.chaves[0][1], total = melhor.chaves.reduce((s, [, p]) => s + Math.exp(p - topo), 0);
  return melhor.chaves.map(([chave, p]) => ({
    chave,
    chance: Math.exp(p - topo) / total,
    deduzidos: melhor.vistos.map((n, i) => (n ? -1 : i)).filter(i => i >= 0),
  })).filter((c, i) => i === 0 || c.chance >= 0.01).slice(0, 4);
}

// ─── Na tela: escolher entre as chaves possíveis ─────
const textoPossiveis = p => (p.length === 1
  ? '<b>A etiqueta está falhada, mas deu para deduzir a chave.</b> Compare com a foto antes de usar.'
  : `<b>A etiqueta está falhada. A chave deve ser uma destas ${p.length}.</b> Compare com a foto: os números marcados são os que mudam.`);

// Mostra as chaves com o que ajuda a reconhecer a nota (fornecedor, nº, mês, UF) e um botão em cada
async function mostrarPossiveis(caixa, possiveis, aoEscolher) {
  let lista = possiveis;
  const desenhar = infos => {
    // números em que elas diferem (ou, numa só, os que não se leem na foto)
    const marcado = i => (lista.length > 1 ? lista.some(p => p.chave[i] !== lista[0].chave[i]) : lista[0].deduzidos.includes(i));
    caixa.innerHTML = lista.map((p, n) => {
      const d = infos.get(p.chave), e = d?.dados;
      const chave = [...p.chave].map((c, i) => (i && i % 4 === 0 ? ' ' : '') + (marcado(i) ? `<mark>${c}</mark>` : c)).join('');
      const repetida = d?.registros_anteriores?.length;
      return `<div class="possivel">
        ${lista.length > 1 && n === 0 ? '<span class="possivel-selo">Mais provável</span>' : ''}
        <p class="possivel-chave">${chave}</p>
        <p class="possivel-dados"><b>${escapar(d?.emitente?.nome || fmt.cnpj(p.chave.slice(6, 20)))}</b><br>
          NF ${fmt.numero(String(Number(p.chave.slice(25, 34))))} · ${p.chave.slice(4, 6)}/20${p.chave.slice(2, 4)}${e?.uf ? ` · ${escapar(e.uf)}` : ''}${repetida ? ' · já registrada' : ''}</p>
        <button class="btn pequeno${n === 0 ? ' primario' : ''}" type="button" data-possivel="${p.chave}">Usar esta chave</button>
      </div>`;
    }).join('');
    $$('[data-possivel]', caixa).forEach(b => { b.onclick = () => aoEscolher(b.dataset.possivel); });
  };
  desenhar(new Map());
  const infos = new Map(await Promise.all(lista.map(async p => [p.chave, await api(`/api/chave/${p.chave}`).catch(() => null)])));
  if (!$('[data-possivel]', caixa)) return; // já escolheu enquanto consultava
  // CNPJ conhecido de outra UF: essa combinação não existe (se sobrar alguma)
  const coerentes = lista.filter(p => { const d = infos.get(p.chave); return !d?.emitente?.uf || d.emitente.uf === d.dados.uf; });
  if (coerentes.length) lista = coerentes;
  desenhar(infos);
}
