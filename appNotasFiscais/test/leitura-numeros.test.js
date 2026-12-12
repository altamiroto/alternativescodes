// Chave a partir do texto lido pela câmera (OCR) — código do navegador (public/js/comum.js)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const fonte = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'comum.js'), 'utf8');
const Chave = new Function(`${fonte.slice(fonte.indexOf('const Chave = {'), fonte.indexOf('function aviso('))}; return Chave;`)();
const K = '31261011389858000106550020008256691731115809';

test('acha a chave no texto lido, com espaços, quebras e letras no lugar de números', () => {
  assert.strictEqual(Chave.doTexto('3126 1011 3898 5800 0106 5500 2000 8256 6917 3111 5809'), K);
  assert.strictEqual(Chave.doTexto(`CHAVE DE ACESSO\n${K}\nCONSULTA`), K);
  assert.strictEqual(Chave.doTexto('3126 1011 3898 5800 0106\n5500 2000 8256 6917 3111 5809'), K);
  assert.strictEqual(Chave.doTexto('3126 1O11 3B98 58OO 0106 55OO 2OOO 8256 6917 3111 58O9'), K);
});

test('recusa leitura com número errado ou faltando', () => {
  assert.strictEqual(Chave.doTexto('3126 1011 3898 5800 0106 5500 2000 8256 6917 3111 5808'), null);
  assert.strictEqual(Chave.doTexto('4126 1011 3898 5800 0106 5500 2000 8256 6917 3111 5809'), null);
  assert.strictEqual(Chave.doTexto('3126 1011 3898 5800 0106 5500 2000 8256 6917 3111 580'), null);
});

test('aceita CNPJ com letras nas posições do CNPJ', () => {
  const base = '352610' + '12ABC34501DE35' + '55001000123456100000001'; // CNPJ de exemplo da Receita
  const c = base + Chave.dv(base);
  assert.strictEqual(Chave.doTexto(c.replace(/(.{4})/g, '$1 ')), c);
});

test('não monta chave com pedaços de linhas diferentes nem com CNPJ inválido', () => {
  // leitura de página inteira que já gerou uma "chave" falsa (CNPJ com letras inválido)
  assert.strictEqual(Chave.doTexto('326702508E11MM6FFNC0658711853126061543694000'), null);
  assert.strictEqual(Chave.doTexto('PROTOCOLO 131267633203687\nX\nY\n3126 0615 4369 4000 0952 5500\nZ\n1065 8711 8511 3739 0203'), null);
  assert.strictEqual(Chave.cnpjValido('11389858000106'), true);
  assert.strictEqual(Chave.cnpjValido('11389858000107'), false);
  assert.strictEqual(Chave.cpfValido('60926317687'), true);
});

test('confirmação pelo nº da nota escrito em outra linha da etiqueta', () => {
  const trecho = fonte.slice(fonte.indexOf('function numeroDaNotaNaFoto'), fonte.indexOf('// Procura a chave numa foto da galeria'));
  const numeroDaNotaNaFoto = new Function(`${trecho}; return numeroDaNotaNaFoto;`)();
  const k = '32261024867555000284550050005395761487410537'; // NF 539576
  assert.strictEqual(numeroDaNotaNaFoto(k, ['DANFE Simplificado\nNF 539576 Série 5 Emissão 08/10/2026']), true);
  assert.strictEqual(numeroDaNotaNaFoto(k, ['Nº 000.539.576']), true);
  assert.strictEqual(numeroDaNotaNaFoto(k, [k]), false);                 // a própria linha da chave não conta
  assert.strictEqual(numeroDaNotaNaFoto(k, ['Pedido 5395766']), false);  // número parecido não conta
});

test('chave dentro do QR code (NFC-e e endereços de consulta)', () => {
  const k = '31261011389858000106550020008256691731115809';
  assert.strictEqual(Chave.doCodigo(k), k);
  assert.strictEqual(Chave.doCodigo(`https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml?p=${k}|2|1|1|ABCDEF`), k);
  assert.strictEqual(Chave.doCodigo(`https://www.nfe.fazenda.gov.br/portal/consulta.aspx?tipoConsulta=completa&chNFe=${k}`), k);
  assert.strictEqual(Chave.doCodigo(`http://nfce.sefaz.xx.gov.br/consulta?chave=NFe${k}&nVersao=100`), k);
  assert.strictEqual(Chave.doCodigo('https://exemplo.com/?p=31261011389858000106550020008256691731115808|2'), null); // DV errado
  assert.strictEqual(Chave.doCodigo('AE024290948BR'), null); // código de rastreio
});

test('votação entre leituras com erros (etiqueta térmica J&T real)', () => {
  const trecho = fonte.slice(fonte.indexOf('function votarChave'), fonte.indexOf('// O nº da nota (posições 26 a 34'));
  const votarChave = new Function('Chave', `${trecho}; return votarChave;`)(Chave);
  const certa = '35261266756916000184551540000023001660458035';
  // 12 leituras reais da faixa de números da foto (cada uma com 1 a 3 erros)
  const leituras = [
    'HT676126675691600018455154U000023001660458036', 'NE5761265756916000184551540000029001660458038',
    'NE46761266756016000184551540000023001660458036', 'NT46261265756916000184551540000023001660458035',
    'CT45261265756916300184551540000023001560458038', '61760766916000134551640000029001660454036',
    '352612657569160001845515400000230016604580361', '45261266756916000182551540000023001560488035',
    '5261266756916000184561540000029001860458035', '35261265756916000184551540000023001660458036',
    '35261066756916000184551540000023001660458035', 'CO45261266756016000184551640000023001660458038',
  ];
  assert.strictEqual(votarChave(leituras), certa);
  // poucas leituras, ou todas com o mesmo erro (o dígito verificador não fecha): recusa
  assert.strictEqual(votarChave(leituras.slice(0, 4)), null);
  assert.strictEqual(votarChave(Array(8).fill('35261266756916000184551540000023001660458036')), null);
  // ruído: nada
  const ruido = Array.from({ length: 10 }, (_, n) => Array.from({ length: 44 }, (_, i) => (i * 7 + n * 3) % 10).join(''));
  assert.strictEqual(votarChave(ruido), null);
});

test('Code 128 tolerante: lê a chave de um código de barras gasto e recusa o que não é chave', () => {
  const trecho = fonte.slice(fonte.indexOf('// ─── Code 128 tolerante'), fonte.indexOf('// Recorta uma região de código de barras'));
  const chaveDoCode128 = new Function('Chave', `${trecho}; return chaveDoCode128;`)(Chave);
  const C128 = new Function(`${trecho}; return C128;`)();
  const certa = '35261266756916000184551540000023001660458035';

  // monta a imagem de um Code 128 (conjunto C) com tinta espalhada, desfoque, riscos brancos e ruído
  let semente = 7;
  const aleatorio = () => ((semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648);
  const desenhar = (digitos, { modulo = 2.6, tinta = 0.5, riscos = 0.08, borda = false, mexer = c => c, dobra = null } = {}) => {
    const codigos = [105];
    for (let i = 0; i < digitos.length; i += 2) codigos.push(Number(digitos.slice(i, i + 2)));
    codigos.push(codigos.reduce((s, c, i) => s + (i ? i * c : c), 0) % 103);
    const larguras = [...mexer(codigos).flatMap(c => [...C128[c]]), ...'2331112'].map(Number);
    const W = Math.ceil((larguras.reduce((s, v) => s + v, 0) + 40) * modulo), H = 60;
    const barras = []; let x = 20 * modulo;
    larguras.forEach((l, i) => { if (i % 2 === 0) barras.push([x - tinta / 2, x + l * modulo + tinta / 2]); x += l * modulo; });
    if (borda) barras.push([3, 5]); // linha da moldura da etiqueta antes do código
    const cinza = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const falha = aleatorio() < riscos; // linha da cabeça térmica que falhou
      for (let px = 0; px < W; px++) {
        let cobre = 0;
        for (const [a, b] of barras) cobre += Math.max(0, Math.min(px + 1, b) - Math.max(px, a));
        let tom = 235 - 190 * Math.min(1, cobre) * (falha && aleatorio() < 0.7 ? 0.1 : 1);
        if (dobra && px >= dobra[0] * W && px < dobra[1] * W) tom = 120 + aleatorio() * 120; // vinco: barras perdidas
        cinza[y * W + px] = Math.max(0, Math.min(255, tom + (aleatorio() - 0.5) * 30));
      }
    }
    return [cinza, W, H];
  };

  assert.strictEqual(chaveDoCode128(...desenhar(certa)), certa);
  assert.strictEqual(chaveDoCode128(...desenhar(certa, { modulo: 2, tinta: 0.8, borda: true })), certa);
  assert.strictEqual(chaveDoCode128(...desenhar(certa, { riscos: 0.25 })), certa);
  // dígito de verificação do Code 128 trocado: recusa
  assert.strictEqual(chaveDoCode128(...desenhar(certa, { mexer: c => c.map((v, i) => (i === c.length - 1 ? (v + 1) % 103 : v)) })), null);
  // Code 128 válido, mas o número não é chave de NF-e (ex.: nº do pedido): recusa
  assert.strictEqual(chaveDoCode128(...desenhar('9998833382998290')), null);
  // chave com o DV da NF-e errado: recusa
  assert.strictEqual(chaveDoCode128(...desenhar(certa.slice(0, 43) + '6')), null);

  // Barras + números: código vincado no meio (nenhuma linha lê inteira) + números lidos pelo OCR
  const { novosVotosC128, comporChave } = new Function('Chave', `${trecho}; return { novosVotosC128, comporChave };`)(Chave);
  const vincado = desenhar(certa, { dobra: [0.45, 0.52], riscos: 0 });
  const votos = novosVotosC128();
  assert.strictEqual(chaveDoCode128(...vincado, false, votos), null);
  // o OCR leu os números com erros diferentes do código (e comeu um dígito no meio)
  assert.strictEqual(comporChave(votos, ['CHAVE: 3526126675691600018455154000002300166045803', 'x 352612667569160001845515400O0023O01660458035 y']), certa);
  assert.strictEqual(comporChave(votos, ['3526 1266 7569 1600 0184 5515 4000 0023']), certa);
  // OCR de outra nota (mesmo emitente) não vira essa outra chave; sem barras, nada
  const outra = '35261266756916000184551540000099991660458032'; // válida, nº 9999
  assert.notStrictEqual(comporChave(votos, [outra, outra, outra]), outra);
  assert.strictEqual(comporChave(novosVotosC128(), [certa, certa]), null);
});
