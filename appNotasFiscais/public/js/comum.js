// Funções compartilhadas pelas páginas
const $ = (sel, raiz = document) => raiz.querySelector(sel);
const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];

async function api(url, opcoes = {}) {
  const init = { credentials: 'same-origin', ...opcoes };
  if (opcoes.json !== undefined) {
    init.method = init.method || 'POST';
    init.headers = { 'Content-Type': 'application/json', ...(init.headers || {}) };
    init.body = JSON.stringify(opcoes.json);
  }
  const resp = await fetch(url, init);
  const tipo = resp.headers.get('content-type') || '';
  const dados = tipo.includes('application/json') ? await resp.json() : null;
  if (!resp.ok) throw Object.assign(new Error(dados?.erro || 'Não foi possível concluir. Verifique a internet.'), { status: resp.status });
  return dados;
}

function escapar(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const fmt = {
  data: iso => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''),
  dataHora: iso => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : ''),
  moeda: v => (v == null || v === '' ? '' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })),
  numero: n => (n ? Number(n).toLocaleString('pt-BR') : ''),
  registro: id => `#${String(id).padStart(4, '0')}`,
  tamanho: b => {
    b = Number(b) || 0;
    if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
    return `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  },
  chave: c => String(c || '').replace(/(.{4})/g, '$1 ').trim(),
  cnpj: c => (c && c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c || ''),
  tituloNota: n => {
    if (!n.numero) return 'Nota sem chave';
    const tipo = n.modelo === '65' ? 'NFC-e' : n.chave ? 'NF-e' : 'NF';
    return `${tipo} ${fmt.numero(n.numero)}${n.serie ? ` · Série ${n.serie}` : ''}`;
  },
};

// ─── Chave de acesso (mesma regra do servidor) ───────
const Chave = {
  normalizar: t => String(t || '').toUpperCase().replace(/[^0-9A-Z]/g, ''),
  dv(c43) {
    let soma = 0, peso = 2;
    for (let i = c43.length - 1; i >= 0; i--) {
      soma += (c43.charCodeAt(i) - 48) * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  },
  validar(t) {
    const c = Chave.normalizar(t);
    return c.length === 44 && /^[0-9]{6}[0-9A-Z]{14}[0-9]{24}$/.test(c) && Chave.dv(c.slice(0, 43)) === Number(c[43]);
  },
  // Lê a chave de um código lido: código de barras do DANFE (44 dígitos) ou QR da NFC-e (?p=CHAVE|...)
  doCodigo(texto) {
    const t = String(texto || '');
    const qr = /[?&]p=([0-9A-Z]{44})/i.exec(t);
    if (qr && Chave.validar(qr[1])) return Chave.normalizar(qr[1]);
    const c = Chave.normalizar(t);
    if (Chave.validar(c)) return c;
    // QR com endereço de consulta (chNFe=, chave=, nfe=...): a chave está em algum trecho do texto
    for (const trecho of t.toUpperCase().match(/[0-9A-Z]{44,}/g) || []) {
      for (let i = 0; i + 44 <= Math.min(trecho.length, 200); i++) {
        if (Chave.validar(trecho.slice(i, i + 44))) return trecho.slice(i, i + 44);
      }
    }
    return null;
  },
  // Dígitos verificadores do CNPJ (aceita o CNPJ com letras: valor = código do caractere − 48)
  cnpjValido(c) {
    if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(c) || /^(.)\1+$/.test(c)) return false;
    const dv = (base, pesos) => {
      const resto = [...base].reduce((s, ch, i) => s + (ch.charCodeAt(0) - 48) * pesos[i], 0) % 11;
      return resto < 2 ? 0 : 11 - resto;
    };
    const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], p2 = [6, ...p1];
    const d1 = dv(c.slice(0, 12), p1);
    return d1 === Number(c[12]) && dv(c.slice(0, 12) + d1, p2) === Number(c[13]);
  },
  cpfValido(c) {
    if (!/^[0-9]{11}$/.test(c) || /^(.)\1+$/.test(c)) return false;
    const dv = n => { const r = [...c.slice(0, n)].reduce((s, d, i) => s + Number(d) * (n + 1 - i), 0) * 10 % 11; return r === 10 ? 0 : r; };
    return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
  },
  // UF (código IBGE), mês, modelo e CNPJ/CPF do emitente coerentes: filtra leituras erradas que por
  // acaso fecham o dígito verificador da chave
  plausivel(c) {
    const UFS = [11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33, 35, 41, 42, 43, 50, 51, 52, 53];
    const mes = Number(c.slice(4, 6));
    const doc = c.slice(6, 20);
    return UFS.includes(Number(c.slice(0, 2))) && mes >= 1 && mes <= 12 && ['55', '57', '58', '65', '67'].includes(c.slice(20, 22))
      && (Chave.cnpjValido(doc) || (doc.startsWith('000') && Chave.cpfValido(doc.slice(3))));
  },
  // Procura a chave no texto lido da foto (OCR): 44 caracteres seguidos, em grupos ou não. Letras
  // fora do CNPJ (posições 7 a 20) só podem ser números lidos errado (O→0, I→1, S→5, B→8...).
  doTexto(texto) {
    const MAPA = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', J: '1', Z: '2', A: '4', S: '5', G: '6', B: '8' };
    const paraNumero = t => t.replace(/[A-Z]/g, l => MAPA[l] || l);
    // a chave fica numa linha só (ou quebrada em duas seguidas); juntar o texto todo criaria
    // "chaves" com pedaços de linhas diferentes
    const linhas = String(texto || '').toUpperCase().split('\n').filter(l => l.trim());
    for (const trecho of [...linhas, ...linhas.slice(1).map((l, i) => `${linhas[i]} ${l}`)]) {
      const s = Chave.normalizar(trecho);
      for (let i = 0; i + 44 <= s.length; i++) {
        const w = s.slice(i, i + 44);
        // primeiro tudo número (o comum); letras no CNPJ só se assim não fechar
        const tentativas = [paraNumero(w), paraNumero(w.slice(0, 6)) + w.slice(6, 20) + paraNumero(w.slice(20))];
        for (const c of tentativas) if (Chave.validar(c) && Chave.plausivel(c)) return c;
      }
    }
    return null;
  },
};

function aviso(texto, ms = 2600) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = texto;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

async function copiar(texto, mensagem = 'Copiado!') {
  try {
    await navigator.clipboard.writeText(texto);
  } catch {
    const t = document.createElement('textarea');
    t.value = texto;
    document.body.appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  aviso(mensagem);
}

// ─── Leitor de código de barras (câmera) ─────────────
// Usa o leitor nativo (Android/Chrome) e, se não houver (iPhone), o leitor embutido em /vendor.
async function obterLeitor() {
  const formatos = ['code_128', 'qr_code'];
  if ('BarcodeDetector' in window) {
    try {
      const suportados = await window.BarcodeDetector.getSupportedFormats();
      if (suportados.includes('code_128')) return new window.BarcodeDetector({ formats: formatos });
    } catch { /* cai no leitor embutido */ }
  }
  const mod = await import('/vendor/barcode-detector.js');
  mod.prepareZXingModule({
    overrides: { locateFile: (arquivo, prefixo) => (arquivo.endsWith('.wasm') ? `/vendor/${arquivo}` : prefixo + arquivo) },
    fireImmediately: true,
  });
  return new mod.BarcodeDetector({ formats: formatos });
}

// Leitor dos números impressos da chave (OCR com Tesseract.js, servido em /vendor/ocr).
// Carregado só quando a câmera abre; depois fica pronto para as próximas leituras.
let leitorNumeros = null;
function obterLeitorNumeros() {
  leitorNumeros ??= (async () => {
    if (!window.Tesseract) {
      await new Promise((ok, falha) => {
        const s = document.createElement('script');
        s.src = '/vendor/ocr/tesseract.min.js';
        s.onload = ok;
        s.onerror = falha;
        document.head.appendChild(s);
      });
    }
    const w = await window.Tesseract.createWorker('eng', 1, {
      workerPath: '/vendor/ocr/worker.min.js', corePath: '/vendor/ocr/core', langPath: '/vendor/ocr/lang', workerBlobURL: false,
    });
    await w.setParameters({
      tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ ', tessedit_pageseg_mode: '6', debug_file: '/dev/null',
    });
    return w;
  })().catch(err => { leitorNumeros = null; throw err; });
  return leitorNumeros;
}

// Desenha um pedaço de uma imagem (vídeo, foto) num canvas, girado se preciso. Para os números,
// em tons de cinza com mais contraste; para o código de barras, sem filtro (o filtro atrapalha a leitura).
function desenhar(fonte, x, y, w, h, larguraMax, graus = 0, paraNumeros = true, ampliarAte = 2) {
  const fator = Math.min(ampliarAte, larguraMax / Math.max(w, h));
  const W = Math.round(w * fator), H = Math.round(h * fator);
  const deitar = graus % 180 !== 0;
  const canvas = document.createElement('canvas');
  canvas.width = deitar ? H : W;
  canvas.height = deitar ? W : H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (paraNumeros) ctx.filter = 'grayscale(1) contrast(1.4)';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((graus * Math.PI) / 180);
  ctx.drawImage(fonte, x, y, w, h, -W / 2, -H / 2, W, H);
  return canvas;
}

// Recorta do vídeo a área do quadro guia (o vídeo aparece cortado na tela: object-fit cover), com
// uma folga em volta: é comum a nota encostar na borda do quadro
function recortarGuia(video, guia, larguraMax, graus = 0, paraNumeros = true, ampliarAte = 2) {
  const v = video.getBoundingClientRect(), g = guia.getBoundingClientRect();
  const escala = Math.max(v.width / video.videoWidth, v.height / video.videoHeight);
  const dx = (v.width - video.videoWidth * escala) / 2, dy = (v.height - video.videoHeight * escala) / 2;
  const folgaX = g.width * 0.08, folgaY = g.height * 0.08;
  const x = Math.max(0, (g.left - folgaX - v.left - dx) / escala), y = Math.max(0, (g.top - folgaY - v.top - dy) / escala);
  const w = Math.min(video.videoWidth - x, (g.width + 2 * folgaX) / escala), h = Math.min(video.videoHeight - y, (g.height + 2 * folgaY) / escala);
  return desenhar(video, x, y, w, h, larguraMax, graus, paraNumeros, ampliarAte);
}

// Preto e branco com limiar local (média da vizinhança): foto escura, com sombra ou reflexo
// vira texto preto no fundo branco, que é o que o leitor de números entende.
function pretoEBranco(canvas, sensibilidade = 10, janela = 50, tirarBarras = false) {
  const { width: L, height: A } = canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, L, A);
  const px = img.data;
  const soma = new Float64Array((L + 1) * (A + 1)); // imagem integral, para a média de cada janela
  for (let y = 0; y < A; y++) {
    let linha = 0;
    for (let x = 0; x < L; x++) {
      linha += px[(y * L + x) * 4];
      soma[(y + 1) * (L + 1) + x + 1] = soma[y * (L + 1) + x + 1] + linha;
    }
  }
  const r = Math.max(8, Math.round(L / janela));
  for (let y = 0; y < A; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(A, y + r + 1);
    for (let x = 0; x < L; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(L, x + r + 1);
      const media = (soma[y1 * (L + 1) + x1] - soma[y0 * (L + 1) + x1] - soma[y1 * (L + 1) + x0] + soma[y0 * (L + 1) + x0]) / ((y1 - y0) * (x1 - x0));
      const i = (y * L + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = px[i] < media - sensibilidade ? 0 : 255;
    }
  }
  apagarManchasGrandes(px, L, A, tirarBarras);
  ctx.putImageData(img, 0, 0);
  // margem branca: o leitor erra letras encostadas na borda
  const M = 24;
  const comMargem = document.createElement('canvas');
  comMargem.width = L + 2 * M;
  comMargem.height = A + 2 * M;
  const c2 = comMargem.getContext('2d');
  c2.fillStyle = '#fff';
  c2.fillRect(0, 0, comMargem.width, comMargem.height);
  c2.drawImage(canvas, M, M);
  return comMargem;
}

// Apaga (pinta de branco) as manchas pretas grandes demais para serem letras: borda da etiqueta,
// fundo escuro em volta, linhas compridas de tabela. Sem isso o leitor acha que é uma figura.
// Com tirarBarras, apaga também as barras do código de barras (altas e finas), que confundem os números.
function apagarManchasGrandes(px, L, A, tirarBarras) {
  const visto = new Uint8Array(L * A);
  const pilha = new Int32Array(L * A);
  const mancha = new Int32Array(L * A);
  for (let inicio = 0; inicio < L * A; inicio++) {
    if (visto[inicio] || px[inicio * 4] !== 0) continue;
    let topo = 0, n = 0, x0 = L, x1 = 0, y0 = A, y1 = 0;
    pilha[topo++] = inicio;
    visto[inicio] = 1;
    while (topo) {
      const k = pilha[--topo];
      mancha[n++] = k;
      const x = k % L, y = (k - x) / L;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const v of [x > 0 ? k - 1 : -1, x < L - 1 ? k + 1 : -1, y > 0 ? k - L : -1, y < A - 1 ? k + L : -1]) {
        if (v >= 0 && !visto[v] && px[v * 4] === 0) { visto[v] = 1; pilha[topo++] = v; }
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w > L * 0.5 || h > A * 0.5 || (tirarBarras && h > A * 0.12 && h > 4 * w)) {
      for (let j = 0; j < n; j++) { const i = mancha[j] * 4; px[i] = px[i + 1] = px[i + 2] = 255; }
    }
  }
}

// Variações do tratamento da imagem, uma por tentativa (cada leitura sai um pouco diferente)
// [sensibilidade, janela, largura, apagar as barras]
const VARIACOES_OCR = [[10, 50, 1400, true], [18, 30, 1400, false], [6, 70, 1700, true], [14, 40, 1100, false]];

// Ajustes para ler de novo um trecho ampliado: [altura da letra, apagar as barras, sensibilidade,
// janela]. O leitor vai melhor com letras de 20 a 30 pixels; cada ajuste erra em lugares diferentes,
// e só uma leitura exata (com todos os dígitos verificadores certos) é aceita.
const AJUSTES_TRECHO = [
  [24, true, 10, 50], [24, false, 10, 50], [20, true, 10, 50], [28, true, 10, 50],
  [24, true, 16, 35], [30, false, 10, 50], [22, false, 6, 70], [26, true, 14, 40],
];

// Ajustes para ler a faixa de números colada a um código de barras: [largura, sensibilidade,
// janela como fração da largura]. Doze leituras diferentes da mesma faixa, para a votação.
const AJUSTES_FAIXA = [2000, 2400, 2800, 3200].flatMap(largura => [[largura, 10, 60], [largura, 16, 40], [largura, 6, 90]]);

// Onde estão os códigos de barras na foto? Mesmo falhado demais para decodificar, um código tem um
// padrão claro: muitas mudanças de claro/escuro numa direção e quase nenhuma na outra. Devolve as
// regiões mais prováveis ({x, y, w, h, deitado}) nas coordenadas da foto, da mais forte para a mais fraca.
function regioesDeCodigo(img, L, A) {
  const c = desenhar(img, 0, 0, L, A, 700);
  const W = c.width, H = c.height, escala = L / W;
  const px = c.getContext('2d').getImageData(0, 0, W, H).data;
  const g = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) g[i] = px[i * 4];
  const resultado = [];
  for (const deitado of [false, true]) {
    // força: diferença entre o gradiente "através das barras" e "ao longo das barras"
    const f = new Float32Array(W * H);
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        const gx = Math.abs(g[i + 1] - g[i - 1]), gy = Math.abs(g[i + W] - g[i - W]);
        f[i] = Math.max(0, deitado ? gy - gx : gx - gy);
      }
    }
    // média numa janela comprida no sentido do código
    const rx = Math.round(deitado ? W / 120 : W / 30), ry = Math.round(deitado ? W / 30 : W / 120);
    const soma = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
      let linha = 0;
      for (let x = 0; x < W; x++) { linha += f[y * W + x]; soma[(y + 1) * (W + 1) + x + 1] = soma[y * (W + 1) + x + 1] + linha; }
    }
    const m = new Float32Array(W * H);
    let maior = 0;
    for (let y = 0; y < H; y++) {
      const y0 = Math.max(0, y - ry), y1 = Math.min(H, y + ry + 1);
      for (let x = 0; x < W; x++) {
        const x0 = Math.max(0, x - rx), x1 = Math.min(W, x + rx + 1);
        const v = (soma[y1 * (W + 1) + x1] - soma[y0 * (W + 1) + x1] - soma[y1 * (W + 1) + x0] + soma[y0 * (W + 1) + x0]) / ((y1 - y0) * (x1 - x0));
        m[y * W + x] = v;
        if (v > maior) maior = v;
      }
    }
    // manchas acima de 40% do máximo; fica com as compridas no sentido do código
    const visto = new Uint8Array(W * H), pilha = new Int32Array(W * H);
    for (let k = 0; k < W * H; k++) {
      if (visto[k] || m[k] < maior * 0.4) continue;
      let topo = 0, soma2 = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
      pilha[topo++] = k;
      visto[k] = 1;
      while (topo) {
        const i = pilha[--topo], x = i % W, y = (i - x) / W;
        soma2 += m[i];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (const v of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
          if (v >= 0 && !visto[v] && m[v] >= maior * 0.4) { visto[v] = 1; pilha[topo++] = v; }
        }
      }
      const comprimento = deitado ? y1 - y0 + 1 : x1 - x0 + 1, largura = deitado ? x1 - x0 + 1 : y1 - y0 + 1;
      if (comprimento >= W * 0.12 && comprimento >= 1.5 * largura) { // de perto, o código fica alto
        resultado.push({ x: x0 * escala, y: y0 * escala, w: (x1 - x0 + 1) * escala, h: (y1 - y0 + 1) * escala, deitado, forca: soma2 });
      }
    }
  }
  return resultado.sort((a, b) => b.forca - a.forca).slice(0, 4);
}

// Inclinação da foto, de -30° a 30°: o ângulo em que as linhas de texto e as barras ficam mais
// alinhadas (os pontos pretos se concentram em poucas linhas e colunas). Em graus, no sentido
// em que é preciso girar a imagem para endireitar.
function estimarInclinacao(img, L, A) {
  const c = pretoEBranco(desenhar(img, 0, 0, L, A, 800), 12, 40);
  const { width: W, height: H } = c;
  const px = c.getContext('2d').getImageData(0, 0, W, H).data;
  const xs = [], ys = [];
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) if (px[(y * W + x) * 4] === 0) { xs.push(x - W / 2); ys.push(y - H / 2); }
  }
  if (xs.length < 200) return 0;
  // faixas de 2 px, o mesmo passo da amostra (senão o ângulo 0 ganha por arredondamento)
  const R = Math.ceil(Math.hypot(W, H) / 4) + 1;
  const linhas = new Float64Array(2 * R + 1), colunas = new Float64Array(2 * R + 1);
  let melhor = 0, maior = -1;
  for (let a = -30; a <= 30; a += 0.5) {
    const sen = Math.sin((a * Math.PI) / 180), cos = Math.cos((a * Math.PI) / 180);
    linhas.fill(0);
    colunas.fill(0);
    for (let i = 0; i < xs.length; i++) {
      linhas[Math.round((ys[i] * cos - xs[i] * sen) / 2) + R]++;
      colunas[Math.round((xs[i] * cos + ys[i] * sen) / 2) + R]++;
    }
    let q = 0;
    for (let k = 0; k < linhas.length; k++) q += linhas[k] * linhas[k] + colunas[k] * colunas[k];
    if (q > maior) { maior = q; melhor = a; }
  }
  return melhor;
}

// ─── Code 128 tolerante (o código de barras da chave) ─
// Lê o código de barras da chave mesmo quando o leitor comum falha: impressão térmica com riscos
// brancos, tinta que engorda as barras, sombra. Lê linha por linha do código com limiar local e
// bordas com precisão abaixo do pixel, e compara os símbolos pelas distâncias borda a borda do mesmo
// tipo (barra+espaço), que não mudam com a tinta. Só vale com o código de verificação do Code 128
// certo E a chave válida (dígitos verificadores, UF, mês, modelo, CNPJ/CPF).
const C128 = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232']
  .map(p => [...p].map(Number));
const C128_SOMAS = C128.map(p => [p[0] + p[1], p[1] + p[2], p[2] + p[3], p[3] + p[4]]);
const C128_PARADA = [2, 3, 3, 1, 1, 1, 2];

// bordas de uma linha (limiar no meio do mínimo e máximo locais), com posição abaixo do pixel
function bordasDaLinha(perfil, janela) {
  const n = perfil.length, bordas = [];
  for (let x = 0; x + 1 < n; x++) {
    let mn = 255, mx = 0;
    for (let k = Math.max(0, x - janela); k <= Math.min(n - 1, x + janela); k++) {
      if (perfil[k] < mn) mn = perfil[k];
      if (perfil[k] > mx) mx = perfil[k];
    }
    if (mx - mn < 25) continue; // sem contraste: fundo
    const meio = (mn + mx) / 2, a = perfil[x] - meio, b = perfil[x + 1] - meio;
    if ((a >= 0) !== (b >= 0)) bordas.push({ p: x + a / (a - b), escuro: b < 0 });
  }
  return bordas;
}

function simboloC128(el) {
  const m = el.reduce((s, v) => s + v, 0) / 11;
  const t = [el[0] + el[1], el[1] + el[2], el[2] + el[3], el[3] + el[4]].map(v => v / m);
  let codigo = -1, dist = Infinity;
  C128_SOMAS.forEach((p, c) => {
    const d = Math.abs(t[0] - p[0]) + Math.abs(t[1] - p[1]) + Math.abs(t[2] - p[2]) + Math.abs(t[3] - p[3]);
    if (d < dist) { dist = d; codigo = c; }
  });
  return dist < 2.5 ? codigo : -1;
}

const paradaC128 = el => {
  const m = el.reduce((s, v) => s + v, 0) / 13;
  return el.reduce((d, v, i) => d + Math.abs(v / m - C128_PARADA[i]), 0) < 2.2;
};

// uma linha do código: procura o início (103 a 105) e lê símbolo a símbolo até a parada.
// votos (opcional): leituras parciais da chave (início C + 22 pares de dígitos + verificação),
// a partir do início e, de trás para frente, a partir da parada — o código amassado ou dobrado
// no meio ainda dá os dois lados
function linhaC128(perfil, janela, juntarFinos, votos) {
  const bordas = bordasDaLinha(perfil, janela);
  const i0 = bordas.findIndex(b => b.escuro);
  if (i0 < 0) return [];
  // larg[i]: distância entre bordas seguidas; escuro[i]: se começa uma barra (os trechos sem contraste
  // são pulados, então a alternância barra/espaço não é garantida pela posição)
  const larg = [], escuro = [];
  for (let i = i0; i + 1 < bordas.length; i++) { larg.push(bordas[i + 1].p - bordas[i].p); escuro.push(bordas[i].escuro); }
  if (juntarFinos) { // risco branco/ponto preto bem mais fino que um módulo: junta com os vizinhos
    for (let i = 1; i + 1 < larg.length; i++) {
      const perto = larg.slice(Math.max(0, i - 6), i + 6); // 6 larguras seguidas somam ~11 módulos
      const modulo = perto.reduce((s, v) => s + v, 0) / (perto.length * 11 / 6);
      if (larg[i] < modulo * 0.3) {
        larg.splice(i - 1, 3, larg[i - 1] + larg[i] + larg[i + 1]); escuro.splice(i, 2);
        i = Math.max(0, i - 2);
      }
    }
  }
  const achados = [];
  let s0 = -1; // primeiro início C da linha (para as leituras parciais)
  for (let s = 0; s + 6 <= larg.length; s++) {
    if (!escuro[s]) continue;
    const inicio = simboloC128(larg.slice(s, s + 6));
    if (inicio < 103) continue;
    if (inicio === 105 && s0 < 0) s0 = s;
    const codigos = [inicio];
    for (let k = s + 6; k + 6 <= larg.length && codigos.length < 60; k += 6) {
      if (k + 7 <= larg.length && paradaC128(larg.slice(k, k + 7))) { achados.push(codigos); break; }
      codigos.push(simboloC128(larg.slice(k, k + 6)));
    }
  }
  if (votos) {
    const votar = (pos, c) => { if (c >= 0 && (pos === 23 || c < 100)) votos[pos][c] = (votos[pos][c] || 0) + 1; };
    if (s0 >= 0) for (let k = 1; k < 24 && s0 + 6 * k + 6 <= larg.length; k++) votar(k, simboloC128(larg.slice(s0 + 6 * k, s0 + 6 * k + 6)));
    for (let s = larg.length - 7; s >= 0; s--) {
      if (!escuro[s] || !paradaC128(larg.slice(s, s + 7))) continue;
      for (let k = 1; k < 24 && s - 6 * k >= 0; k++) votar(24 - k, simboloC128(larg.slice(s - 6 * k, s - 6 * k + 6)));
      break;
    }
  }
  return achados;
}

// confere o código de verificação (mod 103) e monta o texto (conjuntos C, B e A)
function textoC128(codigos) {
  const dados = codigos.slice(0, -1), verif = codigos[codigos.length - 1];
  if (codigos.length < 3 || dados.includes(-1) || verif < 0) return null;
  const soma = dados.reduce((s, c, i) => s + (i ? i * c : c), 0);
  if (soma % 103 !== verif) return null;
  let conj = dados[0] === 105 ? 'C' : dados[0] === 104 ? 'B' : 'A', txt = '';
  for (const c of dados.slice(1)) {
    if (conj === 'C') { if (c < 100) txt += String(c).padStart(2, '0'); else if (c === 100) conj = 'B'; else if (c === 101) conj = 'A'; }
    else if (c === 99) conj = 'C';
    else if (c < 96) txt += String.fromCharCode(c + 32);
  }
  return txt;
}

// cinza: Float32Array W×H (0 = preto, 255 = branco), código na horizontal. Devolve a chave ou null.
// Combinações [linhas somadas, janela do limiar, juntar riscos finos]: somar linhas vizinhas apaga
// os riscos e a sujeira; cada combinação acerta símbolos diferentes, e a votação junta tudo.
const C128_AJUSTES = [[9, 14, false], [5, 14, false], [9, 10, false], [5, 6, true], [9, 6, true], [3, 10, true], [3, 6, false], [5, 10, false]];

// votos (opcional, de novosVotosC128): recebe as leituras parciais, para comporChave
function chaveDoCode128(cinza, W, H, rapido = false, votos = null) {
  const aceita = t => (Chave.validar(t) && Chave.plausivel(t) ? Chave.normalizar(t) : null);
  const linhas = [];
  for (const [somar, janela, juntar] of rapido ? C128_AJUSTES.slice(0, 3) : C128_AJUSTES) {
    const meio = Math.floor(somar / 2);
    for (let y = meio; y < H - meio; y += rapido ? 2 : 1) {
      const perfil = new Float32Array(W);
      for (let d = -meio; d <= meio; d++) for (let x = 0; x < W; x++) perfil[x] += cinza[(y + d) * W + x] / somar;
      for (const codigos of linhaC128(perfil, janela, juntar, votos)) {
        const chave = aceita(textoC128(codigos) || '');
        if (chave) return chave;
        linhas.push(codigos);
      }
    }
  }
  // nenhuma linha inteira: votação símbolo a símbolo entre as linhas do mesmo tamanho
  const grupos = {};
  for (const l of linhas) (grupos[l.length] ||= []).push(l);
  for (const grupo of Object.values(grupos).filter(g => g.length >= 3)) {
    const voto = grupo[0].map((_, i) => {
      const conta = {};
      for (const l of grupo) if (l[i] >= 0) conta[l[i]] = (conta[l[i]] || 0) + 1;
      const [melhor] = Object.entries(conta).sort((a, b) => b[1] - a[1]);
      return melhor ? Number(melhor[0]) : -1;
    });
    const chave = aceita(textoC128(voto) || '');
    if (chave) return chave;
  }
  return null;
}

// ─── Barras + números juntos ─
// Quando nem o código de barras nem os números leem inteiros, junta o que cada um leu: o código
// de barras dá, símbolo a símbolo, os pares de dígitos que leu (mesmo com um pedaço amassado),
// os números lidos pelo OCR cobrem os buracos, e o dígito de verificação do Code 128 mais o
// dígito verificador da chave decidem entre as opções. Só aceita se uma única combinação fechar.
const novosVotosC128 = () => Array.from({ length: 24 }, () => ({})); // [1..22] pares, [23] verificação

const totalVotos = m => Object.values(m).reduce((s, n) => s + n, 0);
const maisVotado = m => { let c = -1, n = 0; for (const [k, q] of Object.entries(m)) if (q > n) { n = q; c = Number(k); } return c; };

// Vários quadros da câmera (ou regiões): soma os votos que parecem do mesmo código
function juntarVotosC128(grupos, votos) {
  if (votos.slice(1).filter(m => totalVotos(m)).length < 6) return;
  const topo = votos.map(maisVotado);
  for (const g of grupos) {
    let comparados = 0, iguais = 0;
    for (let k = 1; k < 24; k++) {
      const c = maisVotado(g[k]);
      if (c >= 0 && topo[k] >= 0) { comparados++; if (c === topo[k]) iguais++; }
    }
    if (comparados >= 6 && iguais >= comparados / 2) {
      votos.forEach((m, k) => { for (const [c, n] of Object.entries(m)) g[k][c] = (g[k][c] || 0) + n; });
      return;
    }
  }
  grupos.push(votos.map(m => ({ ...m })));
  if (grupos.length > 3) grupos.shift();
}

// Trechos com 12 ou mais dígitos em cada linha de um texto lido (letras parecidas viram números)
function trechosDeDigitos(texto) {
  const MAPA = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', J: '1', Z: '2', A: '4', S: '5', G: '6', B: '8' };
  return String(texto || '').toUpperCase().split('\n')
    .map(l => l.replace(/[A-Z]/g, c => MAPA[c] || '').replace(/\D/g, ''))
    .filter(d => d.length >= 12);
}

// Encaixa um trecho lido pelo OCR no palpite: para cada um dos 44 dígitos, os dígitos possíveis
// ('' = desconhecido). O alinhamento aceita números comidos ou inventados no meio (o OCR erra muito
// perto de dobras e riscos).
// Devolve {posição: dígito} ou null se o trecho não parece a chave.
function encaixarTrecho(t, palpite) {
  const m = t.length, n = 44, LARG = n + 1;
  const ACERTO = 2, ERRO = -1, BURACO = -2;
  // pontos[i][j]: melhor alinhamento de t[0..i) terminando em palpite[j); começo e fim livres dos dois lados
  const pontos = new Float32Array((m + 1) * LARG), de = new Uint8Array((m + 1) * LARG); // 1 diag, 2 pula t, 3 pula palpite
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const q = palpite[j - 1];
      const diag = pontos[(i - 1) * LARG + j - 1] + (!q ? 0 : q.includes(t[i - 1]) ? ACERTO : ERRO);
      const cima = pontos[(i - 1) * LARG + j] + BURACO, esq = pontos[i * LARG + j - 1] + BURACO;
      let v = 0, d = 0; // 0: começa aqui (trecho pode começar no meio da chave e ter lixo antes)
      if (diag > v) { v = diag; d = 1; }
      if (cima > v) { v = cima; d = 2; }
      if (esq > v) { v = esq; d = 3; }
      pontos[i * LARG + j] = v;
      de[i * LARG + j] = d;
    }
  }
  let melhor = 0, bi = 0, bj = 0;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) if (pontos[i * LARG + j] > melhor) { melhor = pontos[i * LARG + j]; bi = i; bj = j; }
  const posicoes = {};
  let iguais = 0, colunas = 0, i = bi, j = bj;
  while (i > 0 && j > 0 && de[i * LARG + j]) {
    const d = de[i * LARG + j];
    colunas++;
    if (d === 1) { posicoes[j - 1] = t[i - 1]; if (palpite[j - 1].includes(t[i - 1])) iguais++; i--; j--; } else if (d === 2) i--; else j--;
  }
  if (iguais < 10 || iguais < colunas * 0.6) return null;
  // as pontas que o alinhamento cortou (até 3 números de cada lado) entram na mesma posição
  for (let e = 1; e <= 3 && i - e >= 0 && j - e >= 0; e++) posicoes[j - e] = t[i - e];
  for (let e = 0; e < 3 && bi + e < m && bj + e < n; e++) posicoes[bj + e] = t[bi + e];
  return posicoes;
}

// votos: de novosVotosC128 (leituras parciais do código de barras); textos: leituras do OCR
function comporChave(votos, textos = []) {
  if (!votos || totalVotos(votos[23]) === 0) return null; // sem a verificação do Code 128 não dá para conferir
  if (votos.slice(1, 23).filter(m => totalVotos(m) >= 3).length < 14) return null; // código quase todo ilegível
  // palpite para encaixar o OCR: os dígitos dos 3 pares mais votados de cada símbolo
  const palpite = votos.slice(1, 23).flatMap(m => {
    const pares = Object.entries(m).filter(([c]) => Number(c) < 100).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c]) => c.padStart(2, '0'));
    return [pares.map(p => p[0]).join(''), pares.map(p => p[1]).join('')];
  });
  // números do OCR encaixados no palpite: votos por dígito
  const ocr = Array.from({ length: 44 }, () => ({}));
  for (const texto of textos) {
    for (const t of trechosDeDigitos(texto)) {
      const posicoes = encaixarTrecho(t, palpite);
      if (posicoes) for (const [p, d] of Object.entries(posicoes)) ocr[p][d] = (ocr[p][d] || 0) + 1;
    }
  }
  const fracao = (m, c) => { const t = totalVotos(m); return t ? (m[c] || 0) / t : null; };
  // candidatos de cada símbolo: fração dos votos das barras + concordância do OCR nos dois dígitos
  const candidatos = [];
  for (let k = 1; k <= 22; k++) {
    const barras = Object.fromEntries(Object.entries(votos[k]).filter(([c]) => Number(c) < 100));
    const pontos = [];
    for (let c = 0; c < 100; c++) {
      const b = fracao(barras, c) || 0;
      const dez = fracao(ocr[2 * k - 2], Math.floor(c / 10)), uni = fracao(ocr[2 * k - 1], c % 10);
      const o = dez !== null && uni !== null ? dez * uni : ((dez ?? 0) + (uni ?? 0)) / 4;
      if (b + o > 0) pontos.push([c, b + o]);
    }
    if (!pontos.length) return null; // um par sem nenhuma leitura
    pontos.sort((a, b) => b[1] - a[1]);
    candidatos.push(pontos);
  }
  // símbolos em dúvida (o 2º colocado com pelo menos metade dos pontos do 1º): testa os 3 melhores
  // dos 4 mais disputados. Um símbolo fixado errado não fecha a verificação, e aí não lê nada.
  const disputa = p => (p[1] ? p[1][1] / p[0][1] : 0);
  const duvidas = candidatos.map((p, i) => i).filter(i => disputa(candidatos[i]) >= 0.5)
    .sort((a, b) => disputa(candidatos[b]) - disputa(candidatos[a])).slice(0, 4);
  const verif = Object.entries(votos[23]).sort((a, b) => b[1] - a[1]);
  const verificacoes = verif.filter(([, n], i) => i === 0 || (i === 1 && n * 3 > verif[0][1])).map(([c]) => Number(c));
  const escolha = candidatos.map(p => p[0][0]);
  const validas = new Set();
  const testar = i => {
    if (i === duvidas.length) {
      const soma = escolha.reduce((s, c, k) => s + (k + 1) * c, 105) % 103;
      if (!verificacoes.includes(soma)) return;
      const chave = escolha.map(c => String(c).padStart(2, '0')).join('');
      if (Chave.validar(chave) && Chave.plausivel(chave)) validas.add(chave);
      return;
    }
    const k = duvidas[i];
    for (const [c] of candidatos[k].slice(0, 3)) { escolha[k] = c; testar(i + 1); }
    escolha[k] = candidatos[k][0][0];
  };
  testar(0);
  return validas.size === 1 ? [...validas][0] : null;
}

// Recorta uma região de código de barras (em pé ou deitada) de uma imagem e tenta ler a chave
function chaveNaRegiao(img, r, rapido = false, votos = null) {
  for (const graus of r.deitado ? [90, 270] : [0]) {
    // folga generosa no comprimento: a ponta do código na sombra costuma ficar de fora da região
    const [x0, y0, x1, y1] = r.deitado
      ? [r.x - r.w * 0.04, r.y - r.h * 0.4, r.x + r.w * 1.04, r.y + r.h * 1.4]
      : [r.x - r.w * 0.4, r.y - r.h * 0.04, r.x + r.w * 1.4, r.y + r.h * 1.04];
    // coordenadas inteiras: recorte em meio pixel reamostra a imagem e borra as barras
    const x = Math.round(Math.max(0, x0)), y = Math.round(Math.max(0, y0));
    const w = Math.round(Math.min(img.width, x1)) - x, h = Math.round(Math.min(img.height, y1)) - y;
    const c = desenhar(img, x, y, w, h, Math.max(w, h), graus, false, 1); // sem ampliar: a ampliação borra as bordas das barras
    const px = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    const cinza = new Float32Array(c.width * c.height);
    for (let i = 0; i < cinza.length; i++) cinza[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    const chave = chaveDoCode128(cinza, c.width, c.height, rapido, votos);
    if (chave) return chave;
  }
  return null;
}

// O iPhone não desenha imagens acima de ~16,7 milhões de pixels (fica em branco)
const MAX_PIXELS = 16000000;

// Gira a imagem num ângulo qualquer, na resolução original (a tela cresce para caber tudo; o canto
// vazio fica branco). Só reduz se passar do limite do iPhone.
function girarLivre(img, L, A, graus) {
  const r = (graus * Math.PI) / 180, sen = Math.abs(Math.sin(r)), cos = Math.abs(Math.cos(r));
  const W = L * cos + A * sen, H = L * sen + A * cos;
  const f = Math.min(1, Math.sqrt(MAX_PIXELS / (W * H)));
  const c = document.createElement('canvas');
  c.width = Math.round(W * f);
  c.height = Math.round(H * f);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(r);
  ctx.scale(f, f);
  ctx.drawImage(img, -L / 2, -A / 2);
  return c;
}

// Converte um retângulo de uma cópia girada (0/90/180/270°) e redimensionada da foto para as
// coordenadas da foto original: assim o trecho ampliado sai da original, sem perder detalhe
function paraOriginal(copia, L, A, graus, x, y, w, h) {
  const f = (graus % 180 ? copia.height : copia.width) / L;
  const t = (graus * Math.PI) / 180, cos = Math.round(Math.cos(t)), sen = Math.round(Math.sin(t));
  const ponto = (u, v) => {
    const du = u - copia.width / 2, dv = v - copia.height / 2;
    return [L / 2 + (du * cos + dv * sen) / f, A / 2 + (-du * sen + dv * cos) / f];
  };
  const [a, b] = [ponto(x, y), ponto(x + w, y + h)];
  const x0 = Math.max(0, Math.min(a[0], b[0])), y0 = Math.max(0, Math.min(a[1], b[1]));
  return { x: x0, y: y0, w: Math.min(L, Math.max(a[0], b[0])) - x0, h: Math.min(A, Math.max(a[1], b[1])) - y0, f };
}

// Recorta um pedaço da foto já endireitado (graus: inclinação medida), em tons de cinza e na largura
// pedida. O que ficar fora da foto vira fundo cinza.
function recortarReto(img, x, y, w, h, largura, graus) {
  const f = largura / w, c = document.createElement('canvas');
  c.width = largura;
  c.height = Math.max(1, Math.round(h * f));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#999';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.filter = 'grayscale(1) contrast(1.6)';
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((-graus * Math.PI) / 180);
  ctx.scale(f, f);
  ctx.translate(-(x + w / 2), -(y + h / 2));
  ctx.drawImage(img, 0, 0);
  return c;
}

// Apara uma faixa de texto nas pontas: recorta folgado em volta do código de barras e corta onde a
// tinta começa e termina, para a linha de números ocupar a largura toda (e ser ampliada por igual,
// seja qual for a largura do código). Bordas compridas e pontos soltos não contam.
function apararNaLinha(faixa) {
  const M = 24; // margem branca que o pretoEBranco põe em volta
  const pb = pretoEBranco(desenhar(faixa, 0, 0, faixa.width, faixa.height, 1200, 0, true, 2), 12, 40);
  const W = pb.width, H = pb.height;
  const px = pb.getContext('2d').getImageData(0, 0, W, H).data;
  let x0 = -1, x1 = -1;
  for (let x = M; x < W - M; x++) {
    let tinta = 0;
    for (let y = M; y < H - M; y++) if (px[(y * W + x) * 4] === 0) tinta++;
    if (tinta >= 3) { if (x0 < 0) x0 = x; x1 = x; }
  }
  if (x0 < 0 || x1 - x0 < 20) return faixa;
  const escala = faixa.width / (W - 2 * M), folga = faixa.width * 0.03;
  const a = Math.max(0, (x0 - M) * escala - folga), b = Math.min(faixa.width, (x1 - M) * escala + folga);
  return desenhar(faixa, a, 0, b - a, faixa.height, Math.max(b - a, faixa.height), 0, false, 1);
}

// Na imagem da câmera: acha o código de barras (em pé) e devolve a faixa de números logo embaixo dele,
// sem as barras e aparada nas pontas. null se não houver código de barras à vista.
function faixaDoCodigo(quadro) {
  const r = regioesDeCodigo(quadro, quadro.width, quadro.height).find(x => !x.deitado);
  if (!r) return null;
  const x = Math.max(0, r.x - r.w * 0.2), y = Math.max(0, r.y + r.h * 0.9);
  const w = Math.min(quadro.width - x, r.w * 1.6), h = Math.min(quadro.height - y, r.h * 0.55);
  return w > 40 && h > 8 ? apararNaLinha(desenhar(quadro, x, y, w, h, Math.max(w, h), 0, false, 1)) : null;
}

const linhaComMaisNumeros = texto => String(texto || '').split('\n')
  .reduce((melhor, l) => ((l.match(/\d/g) || []).length > (melhor.match(/\d/g) || []).length ? l : melhor), '');

// Várias leituras da mesma linha de números, cada uma com um ou dois erros em lugares diferentes
// (impressão térmica fraca, sombra): alinha as leituras e fica, em cada posição, com o número da
// maioria. Onde a maioria é fraca, testa só os números que apareceram de verdade, e aceita apenas se
// UMA combinação passar em todas as conferências (dígito verificador, UF, mês, modelo e CNPJ/CPF).
// Recusa se a dúvida for grande, ou se cair em mais de uma posição sem conferência (série, número,
// código da nota). Devolve a chave ou null.

function votarChave(textos) {
  const MAPA = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', J: '1', Z: '2', A: '4', S: '5', G: '6', B: '8' };
  const leituras = textos
    .map(t => String(t || '').toUpperCase().replace(/[A-Z]/g, l => MAPA[l] || '').replace(/\D/g, ''))
    .filter(d => d.length >= 44 && d.length <= 60);
  if (leituras.length < 6) return null;
  const votar = janelas => [...Array(44).keys()].map(i => {
    const conta = {};
    for (const j of janelas) conta[j[i]] = (conta[j[i]] || 0) + 1;
    return Object.entries(conta).sort((a, b) => b[1] - a[1]);
  });
  // alinha cada leitura (pelo fim, depois pela janela que mais concorda com a maioria)
  let janelas = leituras.map(d => d.slice(-44));
  for (let volta = 0; volta < 2; volta++) {
    const maioria = votar(janelas).map(c => c[0][0]).join('');
    janelas = leituras.map(d => {
      let melhor = d.slice(0, 44), acertos = -1;
      for (let k = 0; k + 44 <= d.length; k++) {
        let a = 0;
        for (let i = 0; i < 44; i++) if (d[k + i] === maioria[i]) a++;
        if (a > acertos) { acertos = a; melhor = d.slice(k, k + 44); }
      }
      return melhor;
    });
  }
  const contagem = votar(janelas);
  const opcoes = contagem.map(c => (c[0][1] / janelas.length >= 0.6 ? [c[0][0]] : c.filter(([, n]) => n >= 2).map(([d]) => d)));
  const duvidas = opcoes.map((o, i) => (o.length > 1 ? i : -1)).filter(i => i >= 0);
  if (duvidas.length > 4 || duvidas.filter(i => i >= 22 && i <= 42).length > 1 || opcoes.some(o => !o.length)) return null;
  const validas = [];
  const montar = (i, parcial) => {
    if (i === 44) { if (Chave.validar(parcial) && Chave.plausivel(parcial)) validas.push(parcial); return; }
    for (const d of opcoes[i]) montar(i + 1, parcial + d);
  };
  montar(0, '');
  return validas.length === 1 ? validas[0] : null;
}

// O nº da nota (posições 26 a 34 da chave) aparece em outra linha do que foi lido? (sem contar a
// própria linha da chave). Ex.: "NF: 539576", "Nº 000.539.576".
function numeroDaNotaNaFoto(chave, textos) {
  const nf = String(Number(chave.slice(25, 34)));
  if (nf.length < 4) return false; // número curto aparece por acaso
  const re = new RegExp(`(^|\\D)0*${nf}(\\D|$)`);
  return textos.some(t => t.split('\n').some(l => (l.match(/\d/g) || []).length < 20 && re.test(l.replace(/(\d)\.(?=\d)/g, '$1'))));
}

// Leituras da foto inteira tratada: [tamanho, modo do leitor, apagar as barras]. As duas primeiras
// sempre; as outras só para confirmar uma chave que apareceu uma vez
const LEITURAS_FOTO_INTEIRA = [
  [1200, '11', false], [1600, '6', true],
  [1000, '6', true], [1400, '11', true], [1800, '6', false], [1400, '6', false], [2200, '11', false], [1000, '11', true],
];

// Procura a chave numa foto da galeria (a foto pode estar deitada, de cabeça para baixo e com a
// etiqueta pequena num canto). Devolve a chave ou null.
//   1. código de barras na foto inteira, na resolução original, e em pedaços ampliados;
//   2. números: para cada giro, lê a foto, acha as linhas com muitos números e lê de novo só
//      aquele trecho, ampliado (é o que resolve etiqueta pequena numa foto grande).
// pistas (opcional): recebe tudo o que foi lido pela metade, para deduzirChaves (deducao.js).
async function lerChaveDaFoto(arquivo, aoAvancar = () => {}, pistas = {}) {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode(); // o navegador já aplica a rotação gravada na foto (EXIF)
    const L = img.naturalWidth, A = img.naturalHeight;

    aoAvancar('Procurando o código de barras…');
    const leitor = await obterLeitor();
    const barras = async imagem => {
      try {
        for (const c of await leitor.detect(imagem)) {
          const chave = Chave.doCodigo(c.rawValue);
          if (chave) return chave;
        }
      } catch { /* nada legível */ }
      return null;
    };
    let chave = await barras(img);
    for (const partes of [2, 3]) {
      const tw = (L / partes) * 1.5, th = (A / partes) * 1.5;
      for (let y = 0; !chave && y < A - th / 3; y += th / 3) {
        for (let x = 0; !chave && x < L - tw / 3; x += tw / 3) {
          const w = Math.min(tw, L - x), h = Math.min(th, A - y);
          chave = await barras(desenhar(img, x, y, w, h, Math.max(2600, w, h), 0, false));
        }
      }
    }
    if (chave) return chave;

    // Foto inclinada (até 30°): endireita e procura o código de barras de novo; a leitura dos
    // números também usa a foto endireitada
    let base = img, LB = L, AB = A;
    const inclinacao = estimarInclinacao(img, L, A);
    if (Math.abs(inclinacao) >= 2.5) { // abaixo disso girar borra mais do que ajuda
      base = girarLivre(img, L, A, -inclinacao);
      LB = base.width;
      AB = base.height;
      if ((chave = await barras(base))) return chave;
    }

    // Código de barras que o leitor comum não conseguiu (impressão térmica falhada, tinta, sombra):
    // acha cada código pela textura e lê com o decodificador tolerante
    aoAvancar('Lendo os códigos de barras com mais tolerância…');
    const regioes = regioesDeCodigo(base, LB, AB);
    const votosRegioes = regioes.map(() => novosVotosC128()); // o que cada código leu pela metade
    for (const [i, r] of regioes.entries()) if ((chave = chaveNaRegiao(base, r, false, votosRegioes[i]))) return chave;
    for (const votos of votosRegioes) if ((chave = comporChave(votos))) return chave;

    // Chave lida pelos números só vale com confirmação: lida igual duas vezes, ou com o nº da nota
    // (que está dentro da chave) aparecendo em outro lugar da etiqueta ("NF: 539576"). Em foto de
    // baixa resolução, uma leitura com dois números errados pode fechar o dígito verificador.
    const lidas = new Map(), textos = [];
    pistas.textos = textos;
    pistas.votos = votosRegioes;
    const conferir = texto => {
      textos.push(texto);
      const nova = Chave.doTexto(texto);
      if (nova) lidas.set(nova, (lidas.get(nova) || 0) + 1);
      for (const [c, vezes] of lidas) {
        // o nº da nota confere só parte da chave: vale se nenhuma outra chave diferente foi lida
        if (vezes >= 2 || (lidas.size === 1 && numeroDaNotaNaFoto(c, textos))) return c;
      }
      // o código de barras leu uma parte e os números outra: junta os dois
      for (const votos of votosRegioes) { const c = comporChave(votos, textos); if (c) return c; }
      return null;
    };
    // a dedução já aponta uma chave com folga: insistir na leitura só faz a pessoa esperar
    const deducaoForte = minimo => typeof deduzirChaves === 'function' && (deduzirChaves(pistas)[0]?.chance || 0) >= minimo;
    const ocr = await obterLeitorNumeros();
    try {
      // 1º: os números colados a cada código de barras da foto. A chave vem logo embaixo (ou em cima)
      // do código, e isso funciona mesmo quando as barras estão falhadas demais para decodificar
      // (etiqueta de transportadora impressa em impressora térmica, por exemplo).
      aoAvancar('Lendo os números perto dos códigos de barras…');
      // recortes endireitados, em tons de cinza: as linhas de cima (muitas etiquetas repetem a chave
      // ali) e a de baixo. Em foto pequena o preto e branco come a letra; o cinza lê melhor
      const torta = Math.abs(inclinacao) < 2.5 ? inclinacao : 0; // acima disso a foto toda já foi endireitada
      await ocr.setParameters({ tessedit_pageseg_mode: '6' }); // bloco de linhas
      for (const r of regioes.filter(x => !x.deitado).slice(0, 2)) {
        for (const largura of [1400, 2000]) {
          for (const [y, h] of [[r.y - r.h * 0.75, r.h * 0.75], [r.y + r.h * 0.88, r.h * 0.4]]) {
            const { data } = await ocr.recognize(recortarReto(base, r.x - r.w * 0.1, y, r.w * 1.35, h, largura, torta));
            if ((chave = conferir(data.text))) return chave;
          }
        }
      }
      await ocr.setParameters({ tessedit_pageseg_mode: '7' }); // uma linha só
      for (const r of regioes) {
        // a faixa fina logo embaixo e logo em cima do código (só os números, sem as barras),
        // bem ampliada; código deitado: faixas dos lados, giradas para a linha ficar em pé
        const faixas = r.deitado
          ? [[r.x + r.w * 0.9, 90], [r.x + r.w * 0.9, 270], [r.x - r.w * 0.45, 90], [r.x - r.w * 0.45, 270]]
            .map(([x, graus]) => ({ x, y: r.y - r.h * 0.06, w: r.w * 0.55, h: r.h * 1.12, graus }))
          : [r.y + r.h * 0.9, r.y - r.h * 0.45].map(y => ({ x: r.x - r.w * 0.2, y, w: r.w * 1.6, h: r.h * 0.55, graus: 0 }));
        for (const f of faixas) {
          const x = Math.max(0, f.x), y = Math.max(0, f.y);
          const w = Math.min(LB - x, f.w), h = Math.min(AB - y, f.h);
          if (w < 20 || h < 8) continue;
          const linha = apararNaLinha(desenhar(base, x, y, w, h, Math.max(w, h), f.graus, false, 1));
          const leituras = [];
          for (const [largura, sensibilidade, divisor] of AJUSTES_FAIXA) {
            const { data } = await ocr.recognize(pretoEBranco(desenhar(linha, 0, 0, linha.width, linha.height, largura, 0, true, 6), sensibilidade, Math.round(largura / divisor)));
            if ((chave = conferir(data.text))) return chave;
            leituras.push(data.text);
            // três leituras sem números: ali não há chave, não insiste
            if (leituras.length === 3 && leituras.every(t => (t.match(/\d/g) || []).length < 18)) break;
          }
          // nenhuma leitura exata repetida: a maioria entre as leituras, conferida pelos dígitos verificadores
          if ((chave = votarChave(leituras))) return chave;
        }
      }

      // Para que lado a foto está? Leitura rápida em tamanho pequeno: o lado certo tem mais
      // palavras lidas com confiança. Começa por ele (os outros ficam para depois).
      aoAvancar('Vendo para que lado a foto está…');
      await ocr.setParameters({ tessedit_pageseg_mode: '11' });
      const giros = [];
      for (const graus of [0, 270, 90, 180]) {
        const { data } = await ocr.recognize(desenhar(base, 0, 0, LB, AB, 1600, graus), {}, { text: true, blocks: true });
        if ((chave = conferir(data.text))) return chave;
        const palavras = (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words)));
        giros.push({ graus, pontos: palavras.filter(w => w.confidence > 70 && w.text.length >= 3).length });
      }
      giros.sort((a, b) => b.pontos - a.pontos);
      if (deducaoForte(0.97)) return null;

      // os dois lados mais prováveis (o lado certo quase sempre é o primeiro)
      for (const [n, { graus }] of giros.slice(0, 2).entries()) {
        aoAvancar(`Lendo os números da foto (${n + 1} de 2)…`);
        const foto = desenhar(base, 0, 0, LB, AB, 3200, graus);
        await ocr.setParameters({ tessedit_pageseg_mode: '11' });
        const { data } = await ocr.recognize(foto, {}, { text: true, blocks: true });
        if ((chave = conferir(data.text))) return chave;
        // linhas com muitos números (a chave lida pela metade já serve para achar onde ela está)
        const linhas = (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines))
          .map(l => ({ l, numeros: (l.text.match(/\d/g) || []).length }))
          .filter(x => x.numeros >= 8)
          .sort((a, b) => b.numeros - a.numeros)
          .slice(0, 5);
        await ocr.setParameters({ tessedit_pageseg_mode: '6' });
        for (const { l } of linhas.slice(0, 3)) {
          const h = Math.max(6, l.bbox.y1 - l.bbox.y0);
          const x = Math.max(0, l.bbox.x0 - 25 * h), y = Math.max(0, l.bbox.y0 - 1.2 * h);
          const w = Math.min(foto.width - x, l.bbox.x1 - l.bbox.x0 + 50 * h), alto = Math.min(foto.height - y, 3.4 * h);
          for (const [letra, tirarBarras, sensibilidade, janela] of AJUSTES_TRECHO) {
            // recorta da foto original (não da cópia reduzida) e amplia até a letra ficar do tamanho certo
            const o = paraOriginal(foto, LB, AB, graus, x, y, w, alto);
            const tamanho = Math.max(w, alto) * Math.min(4, letra / h);
            const trecho = desenhar(base, o.x, o.y, o.w, o.h, tamanho, graus, true, 8);
            const r = await ocr.recognize(pretoEBranco(trecho, sensibilidade, janela, tirarBarras));
            if ((chave = conferir(r.data.text))) return chave;
          }
        }
        // foto só da etiqueta (letras grandes): a foto inteira tratada, neste giro. Se já apareceu
        // uma chave lida uma vez só, insiste com outros tamanhos para confirmar (ou descartar)
        for (const [n, [tamanho, modo, tirarBarras]] of LEITURAS_FOTO_INTEIRA.entries()) {
          if (n >= 2 && !lidas.size) break;
          await ocr.setParameters({ tessedit_pageseg_mode: modo });
          const r = await ocr.recognize(pretoEBranco(desenhar(base, 0, 0, LB, AB, tamanho, graus), 12, 60, tirarBarras));
          if ((chave = conferir(r.data.text))) return chave;
        }
        if (deducaoForte(0.85)) return null;
      }
    } finally {
      await ocr.setParameters({ tessedit_pageseg_mode: '6' }); // o da câmera
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Lê a foto e, se a chave não sair inteira, deduz as possíveis: { chave } ou { chave: null, possiveis }
async function lerNotaDaFoto(arquivo, aoAvancar) {
  const pistas = {};
  const chave = await lerChaveDaFoto(arquivo, aoAvancar, pistas);
  return { chave, possiveis: chave || typeof deduzirChaves !== 'function' ? [] : deduzirChaves(pistas) };
}

// Bipe de leitura, como num leitor de código de barras. O som só pode ser liberado num toque,
// por isso é preparado quando a câmera abre (ela sempre abre a partir de um botão).
let somLeitor = null;
function prepararBipe() {
  try {
    somLeitor ??= new (window.AudioContext || window.webkitAudioContext)();
    somLeitor.resume?.();
  } catch { /* sem áudio: fica só a vibração */ }
}
// 'ok': um bipe agudo e curto. 'repetida': dois bipes graves (já lida).
function bipe(tipo = 'ok') {
  if (!somLeitor) return;
  const sons = tipo === 'ok' ? [[1750, 0, 0.11]] : [[520, 0, 0.08], [520, 0.13, 0.08]];
  for (const [frequencia, inicio, duracao] of sons) {
    const osc = somLeitor.createOscillator(), volume = somLeitor.createGain();
    const t = somLeitor.currentTime + inicio;
    osc.type = 'square';
    osc.frequency.value = frequencia;
    volume.gain.setValueAtTime(0.0001, t);
    volume.gain.exponentialRampToValueAtTime(0.18, t + 0.008);
    volume.gain.setValueAtTime(0.18, t + duracao - 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, t + duracao);
    osc.connect(volume).connect(somLeitor.destination);
    osc.start(t);
    osc.stop(t + duracao + 0.02);
  }
}

// Foto do que a câmera está vendo agora (fica guardada junto da nota lida em sequência)
function fotoDoQuadro(video) {
  return new Promise(resolve => {
    if (!video.videoWidth) return resolve(null);
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    c.toBlob(b => resolve(b), 'image/jpeg', 0.85);
  });
}

// Abre a câmera para ler a chave. Normal: devolve a primeira chave lida e fecha.
// Contínuo ({ continuo: true, aoLer(chave, foto) }): lê uma nota atrás da outra sem fechar,
// entrega cada chave nova (com a foto do momento) e só fecha em "Concluir".
function abrirLeitorChave(opcoes = {}) {
  const continuo = !!opcoes.continuo;
  prepararBipe();
  return new Promise(resolve => {
    const tela = document.createElement('div');
    tela.className = continuo ? 'leitor continuo' : 'leitor';
    tela.innerHTML = `
      <div class="camera">
        <video playsinline muted autoplay></video>
        <div class="guia"><span class="rotulo">${continuo ? 'QR code ou código de barras' : 'código de barras e os números embaixo dele'}</span></div>
        <div class="ferramentas">
          <button type="button" class="virar" title="Ler com o celular deitado"><span class="icone">↻</span> <span class="texto">Virar</span></button>
          <button type="button" class="lanterna oculto"><span class="icone">🔦</span> <span class="texto">Lanterna</span></button>
          <button type="button" class="zoom oculto"><span class="icone">🔍</span> <span class="texto">Aproximar</span></button>
        </div>
      </div>
      <div class="rodape">
        <p class="instrucao">${continuo
          ? 'Aponte para o <b>QR code</b> ou o <b>código de barras</b> de cada nota, uma depois da outra.<br><span class="pequeno">Cada nota lida entra na lista. Toque em <b>Concluir</b> quando acabar.</span>'
          : 'Aponte a câmera para o <b>código de barras</b> da nota.<br><span class="pequeno">Pode ser também só os <b>números da chave</b>. Deixe dentro do quadro, bem iluminado.</span>'}</p>
        <p class="pequeno estado-ocr">Preparando a leitura dos números…</p>
        <div class="botoes">
          <button class="btn galeria${continuo ? ' oculto' : ''}" type="button"><span class="icone">🖼️</span> <span class="texto">Foto da galeria</span></button>
          <button class="btn cancelar" type="button"><span class="icone">${continuo ? '✓' : '✕'}</span> <span class="texto">${continuo ? 'Concluir' : 'Cancelar'}</span></button>
        </div>
        <input type="file" accept="image/*" hidden>
      </div>`;
    document.body.appendChild(tela);
    const video = $('video', tela);
    const guia = $('.guia', tela);
    const estadoOcr = $('.estado-ocr', tela);
    let stream = null, ativo = true, lendoFoto = false;

    const fechar = chave => {
      if (!ativo) return;
      ativo = false;
      stream?.getTracks().forEach(t => t.stop());
      paisagem.removeEventListener('change', aoGirarTela);
      tela.remove();
      resolve(chave);
    };
    // Contínuo: guarda as já lidas nesta sessão da câmera e mostra a contagem no "Concluir"
    const lidas = new Set();
    const ultima = { chave: null, vista: 0 };
    let pausaAte = 0;
    // o que o código de barras leu pela metade (somado entre os quadros) e os últimos textos do
    // OCR: juntos podem fechar a chave quando nenhum dos dois lê inteiro
    const juntos = { grupos: [], textos: [] };
    const tentarJuntos = () => {
      for (const g of juntos.grupos) { const c = comporChave(g, juntos.textos); if (c) return c; }
      return null;
    };
    const guardarTexto = texto => { juntos.textos.push(texto); if (juntos.textos.length > 16) juntos.textos.shift(); };
    const avisoTela = (texto, ok) => {
      const a = document.createElement('div');
      a.className = `lido${ok ? '' : ' repetido'}`;
      a.textContent = texto;
      $('.camera', tela).appendChild(a);
      setTimeout(() => a.remove(), 1600);
    };
    // Devolve true quando a câmera deve parar de procurar
    const achou = chave => {
      juntos.grupos.length = 0; // a próxima nota começa do zero
      juntos.textos.length = 0;
      if (!continuo) { bipe(); navigator.vibrate?.(120); fechar(chave); return true; }
      if (Date.now() < pausaAte) return false;
      pausaAte = Date.now() + 1500; // tempo de tirar a nota da frente da câmera
      // a mesma nota que acabou de ser lida ainda está na frente da câmera: fica quieto
      const agora = Date.now(), aindaNaFrente = chave === ultima.chave && agora - ultima.vista < 5000;
      ultima.chave = chave;
      ultima.vista = agora;
      if (lidas.has(chave)) {
        if (!aindaNaFrente) { bipe('repetida'); avisoTela('Essa nota já foi lida', false); }
        return false;
      }
      lidas.add(chave);
      bipe();
      navigator.vibrate?.(80);
      avisoTela(`✓ Nota ${Number(chave.slice(25, 34)).toLocaleString('pt-BR')} lida`, true);
      $('.cancelar .texto', tela).textContent = `Concluir (${lidas.size})`;
      opcoes.aoLer?.(chave, fotoDoQuadro(video));
      return false;
    };
    $('.cancelar', tela).onclick = () => fechar(continuo ? lidas.size : null);

    // "Virar": a tela continua em pé e o quadro de leitura deita (celular de lado, código comprido).
    // Se o aparelho girar a tela sozinho (iPhone), o layout deitado já cuida disso.
    const paisagem = matchMedia('(orientation: landscape)');
    const aoGirarTela = () => { if (paisagem.matches) tela.classList.remove('deitado'); };
    paisagem.addEventListener('change', aoGirarTela);
    $('.virar', tela).onclick = () => tela.classList.toggle('deitado');
    const deitado = () => tela.classList.contains('deitado');

    // Foto da galeria
    const entrada = $('input[type=file]', tela);
    $('.galeria', tela).onclick = () => entrada.click();
    entrada.onchange = async () => {
      const arquivo = entrada.files[0];
      entrada.value = '';
      if (!arquivo) return;
      lendoFoto = true;
      estadoOcr.textContent = 'Lendo a foto…';
      try {
        const { chave, possiveis } = await lerNotaDaFoto(arquivo, texto => { estadoOcr.textContent = texto; });
        if (!ativo) return; // a câmera leu (ou foi fechada) enquanto isso
        if (chave) return achou(chave);
        if (possiveis.length && opcoes.aoDeduzir) {
          fechar(null);
          return opcoes.aoDeduzir(possiveis, arquivo);
        }
        aviso('Não encontrei a chave nessa foto. Tire uma foto mais de perto da etiqueta (código de barras e números '
          + 'nítidos). Foto recebida pelo WhatsApp perde qualidade: prefira a original.', 8000);
      } catch {
        aviso('Não foi possível ler essa foto.', 4000);
      } finally {
        lendoFoto = false;
      }
    };

    // Lanterna e zoom, quando a câmera do aparelho permite (Android; o iPhone não libera a lanterna)
    function prepararFerramentas(trilha) {
      const cap = trilha.getCapabilities?.() || {};
      if (cap.focusMode?.includes('continuous')) trilha.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      if (cap.torch) {
        const b = $('.lanterna', tela);
        let ligada = false;
        b.classList.remove('oculto');
        b.onclick = () => trilha.applyConstraints({ advanced: [{ torch: !ligada }] })
          .then(() => { ligada = !ligada; b.classList.toggle('ligado', ligada); }).catch(() => {});
      }
      if (cap.zoom && cap.zoom.max >= 1.5) {
        const b = $('.zoom', tela);
        const perto = Math.min(2, cap.zoom.max);
        let aproximado = false;
        b.classList.remove('oculto');
        b.onclick = () => trilha.applyConstraints({ advanced: [{ zoom: aproximado ? (cap.zoom.min || 1) : perto }] })
          .then(() => { aproximado = !aproximado; b.classList.toggle('ligado', aproximado); }).catch(() => {});
      }
    }

    // Código de barras: alterna o quadro inteiro e o recorte ampliado do quadro guia; no recorte,
    // se o leitor comum não achar nada, o decodificador tolerante tenta os códigos que estiverem ali
    async function lerCodigo() {
      const leitor = await obterLeitor();
      for (let volta = 0; ativo; volta++) {
        if (!lendoFoto) {
          try {
            const imagem = volta % 2 ? recortarGuia(video, guia, 1600, deitado() ? 270 : 0, false) : video;
            let lidos = 0;
            for (const c of await leitor.detect(imagem)) {
              const chave = Chave.doCodigo(c.rawValue);
              lidos++;
              if (chave && achou(chave)) return;
            }
            if (imagem !== video && !lidos) {
              // o quadro guia na resolução da câmera, sem ampliar (a ampliação borra as bordas das barras)
              const nativo = recortarGuia(video, guia, 4000, deitado() ? 270 : 0, false, 1);
              const regioes = regioesDeCodigo(nativo, nativo.width, nativo.height).slice(0, 2);
              // nada parecido com código: o quadro guia inteiro (código bem de perto, ocupando tudo)
              if (!regioes.length) regioes.push({ x: 0, y: 0, w: nativo.width, h: nativo.height, deitado: false });
              for (const r of regioes) {
                const votos = novosVotosC128();
                const chave = chaveNaRegiao(nativo, r, true, votos);
                if (chave && achou(chave)) return;
                juntarVotosC128(juntos.grupos, votos);
              }
              const composta = tentarJuntos();
              if (composta && achou(composta)) return;
            }
          } catch { /* quadro ainda não pronto */ }
        }
        await new Promise(r => setTimeout(r, 200));
      }
    }

    // Números da chave (OCR), ao mesmo tempo. Só aceita quando duas leituras recentes dão a mesma
    // chave válida (dígitos verificadores, UF, mês, modelo e CNPJ).
    async function lerNumeros() {
      let leitor;
      try {
        leitor = await obterLeitorNumeros();
      } catch {
        estadoOcr.textContent = 'Leitura dos números indisponível neste aparelho; use o código de barras.';
        return;
      }
      // linhas: a linha com mais números de cada leitura do quadro; faixas: leituras da faixa de
      // números colada ao código de barras. Cada uma tem sua votação (impressão fraca: cada leitura
      // erra um número diferente, a maioria acerta).
      const recentes = [], linhas = [], faixas = [];
      let ajusteFaixa = 0;
      const recomecar = () => { recentes.length = 0; linhas.length = 0; faixas.length = 0; };
      for (let volta = 0; ativo; volta++) {
        if (!lendoFoto) {
          estadoOcr.textContent = 'Lendo o código de barras e os números…';
          try {
            let chave = null, votada = null;
            // deitado: o celular pode ter virado para um lado ou para o outro (4 tentativas de cada)
            const graus = deitado() ? (Math.floor(volta / 4) % 2 ? 90 : 270) : 0;
            const faixa = volta % 2 === 1 && !deitado() ? faixaDoCodigo(recortarGuia(video, guia, 1600, 0, false)) : null;
            if (faixa) {
              // a faixa de números logo embaixo do código de barras, revezando os ajustes
              const [largura, sensibilidade, divisor] = AJUSTES_FAIXA[ajusteFaixa++ % AJUSTES_FAIXA.length];
              await leitor.setParameters({ tessedit_pageseg_mode: '7' });
              const { data } = await leitor.recognize(pretoEBranco(desenhar(faixa, 0, 0, faixa.width, faixa.height, largura, 0, true, 6), sensibilidade, Math.round(largura / divisor)));
              await leitor.setParameters({ tessedit_pageseg_mode: '6' });
              chave = Chave.doTexto(data.text);
              guardarTexto(data.text);
              faixas.push(data.text);
              if (faixas.length > 12) faixas.shift();
              votada = votarChave(faixas);
            } else {
              const [sensibilidade, janela, largura, tirarBarras] = VARIACOES_OCR[volta % VARIACOES_OCR.length];
              const { data } = await leitor.recognize(pretoEBranco(recortarGuia(video, guia, largura, graus), sensibilidade, janela, tirarBarras));
              chave = Chave.doTexto(data.text);
              guardarTexto(data.text);
              linhas.push(linhaComMaisNumeros(data.text));
              if (linhas.length > 12) linhas.shift();
              votada = votarChave(linhas);
            }
            if (votada) chave = votada;
            const composta = !votada && !(chave && recentes.includes(chave)) ? tentarJuntos() : null;
            if (composta) { chave = composta; votada = composta; }
            if (chave && (votada || recentes.includes(chave))) {
              if (achou(chave)) return;
              recomecar(); // contínuo: começa de novo para a próxima nota
              continue;
            }
            recentes.push(chave);
            if (recentes.length > 8) recentes.shift();
          } catch { /* quadro ainda não pronto */ }
        }
        await new Promise(r => setTimeout(r, 150));
      }
    }

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        video.srcObject = stream;
        await video.play();
        prepararFerramentas(stream.getVideoTracks()[0]);
        lerNumeros();
        await lerCodigo();
      } catch (e) {
        if (!ativo) return;
        // sem câmera: a foto da galeria continua funcionando
        estadoOcr.textContent = e.name === 'NotAllowedError'
          ? 'A câmera foi bloqueada. Use uma foto da galeria ou libere a câmera nas configurações.'
          : 'Não foi possível abrir a câmera. Use uma foto da galeria ou digite a chave.';
        $('.instrucao', tela).classList.add('oculto');
      }
    })();
  });
}

// ─── PDF e arquivos no iPhone com o app instalado ────
// Instalado na tela de início, o iPhone abre o PDF dentro do próprio app, sem barra do Safari:
// não aparece compartilhar/imprimir e nem dá para voltar. Nesse caso o app baixa o arquivo e abre
// a tela de compartilhar do iPhone, que tem "Imprimir" e "Salvar em Arquivos".
const iPhoneInstalado = () => {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios && (navigator.standalone === true || matchMedia('(display-mode: standalone)').matches);
};

function abrirArquivo(url, nomePadrao = 'arquivo.pdf') {
  if (!iPhoneInstalado()) {
    const aba = window.open(url, '_blank');
    if (!aba) location.href = url;
    return;
  }
  const folha = document.createElement('div');
  folha.className = 'folha-arquivo';
  folha.innerHTML = `
    <div class="caixa">
      <p class="titulo">⏳ Preparando o arquivo…</p>
      <p class="pequeno suave dica oculto"><b>Imprimir:</b> na tela que abrir, toque em <b>Imprimir</b> (impressora com AirPrint).</p>
      <button class="btn primario grande imprimir oculto" type="button">🖨️ Imprimir</button>
      <p class="pequeno suave dica-salvar oculto"><b>App da impressora (ex.: Brother):</b> salve o PDF, abra-o e toque em
        compartilhar (<b>⬆︎</b>) → <b>Abrir em…</b> ou no app da impressora.</p>
      <a class="btn salvar oculto" download>⬇️ Salvar PDF no iPhone</a>
      <button class="btn discreto fechar" type="button">Fechar</button>
    </div>`;
  document.body.appendChild(folha);
  const fechar = () => {
    const salvo = $('.salvar', folha).href;
    if (salvo.startsWith('blob:')) URL.revokeObjectURL(salvo);
    folha.remove();
  };
  $('.fechar', folha).onclick = fechar;
  folha.addEventListener('click', e => { if (e.target === folha) fechar(); });

  (async () => {
    let arquivo;
    try {
      const resp = await fetch(url, { credentials: 'same-origin' });
      if (!resp.ok) {
        let msg = 'Não foi possível gerar o arquivo.';
        try { msg = (await resp.json()).erro || msg; } catch { /* não é JSON */ }
        throw new Error(msg);
      }
      const nome = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(resp.headers.get('Content-Disposition') || '')?.[1];
      const blob = await resp.blob();
      const nomeArquivo = nome ? decodeURIComponent(nome) : nomePadrao;
      // PDF sempre como PDF (tipo e extensão): é o que faz o iPhone oferecer Imprimir e os apps de PDF
      const ehPdf = /pdf/i.test(blob.type) || /\.pdf$/i.test(nomeArquivo);
      arquivo = new File([blob], ehPdf && !/\.pdf$/i.test(nomeArquivo) ? `${nomeArquivo}.pdf` : nomeArquivo,
        { type: ehPdf ? 'application/pdf' : (blob.type || 'application/octet-stream') });
    } catch (err) {
      $('.titulo', folha).textContent = `⚠️ ${err.message || 'Sem conexão. Tente de novo.'}`;
      return;
    }
    if (!navigator.canShare?.({ files: [arquivo] })) {
      $('.titulo', folha).textContent = '⚠️ Este iPhone não permite imprimir pelo app instalado. Atualize o iOS ou abra o site pelo Safari.';
      return;
    }
    const compartilhar = () => navigator.share({ files: [arquivo] })
      .then(fechar)
      .catch(err => { if (err.name !== 'AbortError' && err.name !== 'NotAllowedError') aviso('Não foi possível abrir as opções de impressão.', 4000); });
    $('.titulo', folha).textContent = '✅ Arquivo pronto';
    $('.dica', folha).classList.remove('oculto');
    // Salvar como arquivo: a partir dele o iPhone oferece "Abrir em…" com os apps de impressora
    const salvar = $('.salvar', folha);
    salvar.href = URL.createObjectURL(arquivo);
    salvar.download = arquivo.name;
    salvar.classList.remove('oculto');
    $('.dica-salvar', folha).classList.remove('oculto');
    const botao = $('.imprimir', folha);
    botao.classList.remove('oculto');
    botao.onclick = compartilhar; // o iPhone só abre a tela de compartilhar a partir de um toque
  })();
}

// Links de arquivos (/f/...) e de PDFs gerados: no iPhone instalado passam pela tela acima
document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href]');
  if (!a || !iPhoneInstalado()) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || !/^\/(f\/|api\/(impressao|admin)\/etiquetas\.pdf)/.test(url.pathname)) return;
  e.preventDefault();
  abrirArquivo(url.pathname + url.search, a.getAttribute('download') || 'arquivo');
});

// ─── PWA ─────────────────────────────────────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
