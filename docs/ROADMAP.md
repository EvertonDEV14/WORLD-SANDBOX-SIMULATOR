# Situação do projeto

O jogo foi desenvolvido em etapas jogáveis. Cada etapa só foi considerada pronta quando funcionava de
verdade, tinha testes e não deixava botões sem função.

## Versão 0.1 — Mundo vivo e primeiras civilizações (**concluída**)

- [x] Planeta procedural: tectônica, erosão, rios e lagos, clima, biomas, minerais.
- [x] Renderização realista em WebGL2 com zoom do planeta às pessoas.
- [x] Indivíduos com nome, família, personalidade, necessidades, ofício e memórias.
- [x] Demografia, bandos nômades, povoados, aldeias, vilas e cidades.
- [x] Coleta, caça, pesca, agricultura, pastoreio, extração, ofícios, construção.
- [x] Tecnologias do Paleolítico à Antiguidade, domesticação por área nativa, difusão por contato.
- [x] Poderes divinos, camadas, painéis, crônica, minimapa, salvar/carregar, testes.

## Versão 1.0 — Versão final (**concluída**)

**Fase 1 — Correções**
- [x] Construções somente em terra firme (traçado urbano só em terreno seco e edificável).
- [x] Fim do desmatamento total: regeneração natural das florestas conforme clima e solo, corte
  sustentável em rodízio, reservas naturais, replantio por países com política ambiental.
- [x] Regras do mundo lidas por cada sistema (guerras, fome, envelhecimento, mortalidade, natalidade,
  epidemias, desastres, eventos aleatórios, crises, revoltas, eleições, tecnologia, clima).

**Fase 2 — Eras e cidades**
- [x] 59 tecnologias até a Era Moderna (Idade Média, Descobrimentos, Industrial, Contemporânea, Moderna).
- [x] Cidades que evoluem de aldeia a megacidade, com bairros, riqueza e era de construção visíveis.
- [x] Estradas, rodovias, pontes, ferrovias e trens de alta velocidade.
- [x] Veículos, trens, aviões e navios em pixel art; minas e campos de petróleo visíveis.

**Fase 3/4 — Países e economia**
- [x] Países com bandeira, moeda, governo, exército, estados/províncias e governadores.
- [x] Economia nacional (PIB, emprego, inflação, câmbio, dívida, crises, comércio, preços mundiais).
- [x] Empresas em 12 setores, com fundadores, presidentes, filiais, fusões e falências.

**Fase 5/7 — Política, diplomacia e notícias**
- [x] Partidos, eleições com resultados detalhados, parlamentos, aprovação, golpes e revoluções.
- [x] Relações, acordos comerciais, alianças, blocos, guerras e tratados de paz.
- [x] Central de notícias com categorias; eventos mundiais (crises do petróleo, Copa do Mundo, Olimpíadas).

**Fase 6 — Pessoas e animais**
- [x] Humanos em pixel art (pele, cabelo, roupas por profissão e época, idade e sexo).
- [x] 20 espécies de animais como indivíduos, domésticos e selvagens.
- [x] Escolaridade, profissões modernas, aposentadoria, empregadores, transição demográfica.
- [x] Favoritos e personalização (nomes, bandeiras, cores).

**Fase 8/9 — Interface e distribuição**
- [x] Nova interface com barra inferior de categorias e janelas.
- [x] Começar em qualquer época (da Antiguidade ao Mundo Moderno).
- [x] Aplicativo pronto para jogar: executáveis para Windows, macOS e Linux e versão de arquivo único.

## Ideias para o futuro

- Simulação em *Web Worker* (hoje a simulação divide o tempo do quadro com o desenho).
- Religiões organizadas e idiomas que divergem com o isolamento.
- Futuro tecnológico: colonização espacial e cidades futuristas.
- Assinatura digital dos executáveis (exige certificado pago).

## Princípios

1. Nada é sorteado onde deveria haver regra: resultados vêm de condições (recursos, população, técnica).
2. Nenhum botão sem função.
3. O progresso nunca é garantido: civilizações podem prosperar, estagnar ou desaparecer.
4. Cada sistema chega com testes e com sua forma de ser observado na interface.
