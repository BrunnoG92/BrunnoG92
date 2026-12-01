/**
 * Versiona as imagens citadas no README.
 *
 * O README aponta para `assets/*.svg` sem versão, então o GitHub e o navegador
 * servem a cópia antiga depois de cada publicação (foi o que aconteceu: o SVG
 * novo estava no repositório e na tela aparecia o anterior). Anexar `?v=` com o
 * hash do próprio arquivo muda a URL a cada publicação e força a releitura,
 * sem tocar no conteúdo de quem aponta.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '../..');
const README = path.join(ROOT, 'README.md');
const ALVOS = ['assets/activity-graph.svg', 'assets/stats-card.svg'];

function hashCurto(alvo) {
  const conteudo = fs.readFileSync(path.join(ROOT, alvo));
  return crypto.createHash('sha256').update(conteudo).digest('hex').slice(0, 8);
}

function escaparRegex(texto) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function main() {
  let texto = fs.readFileSync(README, 'utf-8');
  let mudou = false;

  for (const alvo of ALVOS) {
    const versao = hashCurto(alvo);
    const padrao = new RegExp(`${escaparRegex(alvo)}(?:\\?v=[0-9a-f]+)?`, 'g');
    const novo = texto.replace(padrao, `${alvo}?v=${versao}`);
    if (novo !== texto) {
      texto = novo;
      mudou = true;
    }
    console.log(`${alvo} -> v=${versao}`);
  }

  if (mudou) {
    fs.writeFileSync(README, texto);
    console.log('README atualizado');
  } else {
    console.log('README já estava na versão corrente');
  }
}

main();
