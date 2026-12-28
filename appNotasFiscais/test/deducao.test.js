// Chaves possíveis deduzidas de leituras incompletas — código do navegador (public/js/deducao.js)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ler = f => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', f), 'utf8');
const comum = ler('comum.js');
const corte = (a, b) => comum.slice(comum.indexOf(a), comum.indexOf(b));
const { Chave, deduzirChaves, novosVotosC128 } = new Function(`${corte('const Chave = {', 'function aviso(')}
${corte('// ─── Code 128 tolerante', '// Recorta uma região de código de barras')}
${ler('deducao.js')}; return { Chave, deduzirChaves, novosVotosC128 };`)();

const HOJE = new Date(2026, 11, 28);
const base = '3526031234567800019555060000039947101609314'; // CNPJ fictício
const CERTA = base + Chave.dv(base);
const deduzir = (textos, votos) => deduzirChaves({ textos, votos }, HOJE);

test('começo raspado (sem UF e ano): completa pelas contas e pelas pistas', () => {
  // como na etiqueta real: 40 números lidos, 4 perdidos, a data em outra linha
  const r = deduzir([`EM 8649 03/03/2026 NOTA FISCAL\n${CERTA.slice(4)}`]);
  assert.ok(r.length >= 1 && r.length <= 4);
  assert.strictEqual(r[0].chave, CERTA);
  assert.deepStrictEqual(r[0].deduzidos, [0, 1, 2, 3]);
  for (const c of r) assert.ok(Chave.validar(c.chave) && Chave.plausivel(c.chave));
});

test('leituras ruins não derrubam a boa (o 9 falhado é lido como 0)', () => {
  const com = n => CERTA.replace('39947', n);
  const r = deduzir([CERTA.slice(2), com('30047').replace('5501', '5M01'), com('30947').slice(4), com('39047').slice(6), '03/03/2026']);
  assert.strictEqual(r[0].chave, CERTA);
});

test('nenhuma leitura certa sozinha: números trocados e comidos em lugares diferentes', () => {
  const com = (i, d) => CERTA.slice(0, i) + d + CERTA.slice(i + 1);
  const textos = [com(8, '0'), com(28, ''), com(36, '4'), com(17, ''), com(40, '1'), com(2, '6')];
  for (const t of textos) assert.strictEqual(Chave.doTexto(t), null);
  assert.strictEqual(deduzir(textos)[0].chave, CERTA);
});

test('não sugere chave quando não há base', () => {
  assert.deepStrictEqual(deduzirChaves(), []);
  assert.deepStrictEqual(deduzir(['', 'PEDIDO 1142826929', 'CNPJ 12.345.678/0001-95']), []);
  assert.deepStrictEqual(deduzir([CERTA.slice(22)]), []); // só o fim: nada confirma
  let s = 9;
  const digitos = n => Array.from({ length: n }, () => { s = (s * 48271) % 2147483647; return s % 10; }).join('');
  for (let n = 0; n < 15; n++) assert.deepStrictEqual(deduzir(Array.from({ length: 5 }, () => digitos(44))), []);
});

test('código de barras lido pela metade desempata a UF raspada', () => {
  const votos = novosVotosC128();
  for (let k = 1; k <= 22; k++) if (k !== 5) votos[k][Number(CERTA.slice(2 * k - 2, 2 * k))] = 10;
  const r = deduzir([CERTA.slice(4)], [votos]);
  assert.strictEqual(r[0].chave, CERTA);
  assert.ok(r[0].chance > 0.9);
  assert.deepStrictEqual(r[0].deduzidos, []);
});
