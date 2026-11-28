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

## Versão 1.1 — Simulador de Deus Sandbox (**concluída**)

**Correções**
- [x] Ferramentas: só uma ativa por vez; trocar de categoria, janela ou camada encerra a anterior;
      aviso da ferramenta ativa; Esc e botão direito voltam a Observar.
- [x] Meteoros: nada sobrevive na cratera (pessoas, casas, bairros, ruas, estradas, veículos);
      destruição proporcional na zona de impacto; cidades arrasadas viram ruínas.
- [x] Grade de objetos repetidos no mapa: bairros sem dono (de cidades que sumiram, fora do
      território ou debaixo d'água) são limpos na origem e por uma varredura de segurança.
- [x] Dívida pública explosiva em chefaturas (valores infinitos, "hiperinflação" no Neolítico).
- [x] Construções e pessoas só em terra firme, pela mesma curva de costa que o mapa desenha.

**Civilizações a partir do zero**
- [x] Mundo começa vazio; criar humanos um a um (SHIFT para vários); grupos iniciais opcionais.
- [x] Barracas → cabanas → casas → casas de pedra → cidades; aldeias-filhas do mesmo povo.
- [x] Nações surgem da evolução: cor, fronteiras, estandartes, capitais nacionais e estaduais.
- [x] Ritmo Sandbox: pesquisa acelerada, colonização mais ativa, grupos pequenos menos frágeis.

**Interferir em tudo**
- [x] Modos de seleção de pessoas e de países; painéis com país, cidade, cargo e saúde.
- [x] 32 traços editáveis (corpo e mente) com efeitos reais, inclusive no governo.
- [x] Qualquer pessoa pode governar qualquer país; remover do cargo.
- [x] Borrachas de pessoas e de cidades.

**Vida visível**
- [x] Ofícios nos lugares reais: corte de árvores (machado, toras, tocos, pilhas de lenha),
      lavoura, pesca, construção (andaime), caça, coleta, pastoreio; crianças brincando, conversas,
      soldados marchando, fuga de incêndios e desastres (também nas cidades), natação e desvio de
      água funda; movimento dessincronizado.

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

## Versão 1.2 — Expansão, evolução e otimização (**concluída**)

**Fase 1 — Fundamentos**
- [x] Cidades acima de 1.000 habitantes sem blocos quadrados: crescimento orgânico por bairros,
      ruas, moradias, comércio, indústria e áreas públicas; até 100 mil habitantes (regra ajustável).
- [x] Pessoas distribuídas pela cidade e em movimento contínuo, em grupos com objetivos diferentes.
- [x] Sistema antigo de jazidas removido: pequenos depósitos minerais no solo, pincel de minerais
      por tipo de terreno, minas que respeitam a quantidade, centro de mineração (um por cidade).
- [x] Eletricidade gradual (usinas, rede, postes, luzes noturnas; fogueiras substituídas aos poucos).
- [x] Seleção individual, múltipla, por área, família, cidade e país, com contador.
- [x] SHIFT + clique cria 100 humanos em ~1,5 s, espalhados, sem travar o jogo.

**Fase 2 — IA e infraestrutura**
- [x] Atualizações escalonadas, nível de detalhe pela câmera, movimento por ruas.
- [x] Alimentos, armazenamento, distribuição e consumo; indústrias e comércio com função econômica.
- [x] Equipamentos por tecnologia, recursos e indústria; qualidade afeta trabalho e combate.
- [x] Pontes sobre rios e lagos (não sobre o mar), destruíveis.
- [x] Navios de exploração e colonização, rotas marítimas e aéreas, colônias em outras ilhas.

**Fase 3 — Economia e política**
- [x] Moedas nacionais com cotação diária vinda da economia; históricos diário, mensal e anual.
- [x] Bancos centrais (regra de Taylor), juros com efeito em inflação e emprego; câmbio com efeito
      em exportações, importações e preços.
- [x] Janela de moedas: cotações, gráfico estilo mercado, conversor e juros.
- [x] Organizações internacionais com tratados progressivos e moeda comum.
- [x] 11 ideologias com causas e efeitos reais; revoluções, greves, estatizações, privatizações.
- [x] Empresas com sedes por setor, fábricas e unidades no mapa; notícias empresariais variadas.

**Fase 4 — Futebol**
- [x] Descoberta e difusão do esporte; clubes, jogadores, técnicos, estádios e torcidas.
- [x] Séries A, B e C (20) e Divisão de Acesso (10), com acesso e rebaixamento.
- [x] Mercado de transferências nacional e internacional, contratos, salários, base, aposentadoria.
- [x] Copa do Mundo a cada 4 anos com candidaturas e regra de 20 anos para repetir a sede.

**Fase 5 — Rankings, interfaces, testes**
- [x] Rankings de humanos (12 categorias) com retratos e localização no mapa.
- [x] Testes de integração (cidades, mineração, eletricidade, 100 humanos, moedas, organizações,
      ideologias, empresas, ligas, Copa, difusão do futebol, pontes, viagens, salvamentos).
- [x] Teste de ponta a ponta no navegador cobrindo as novas janelas.

**Limitações conhecidas (para versões futuras)**
- Futebol só masculino e sem copas continentais de clubes; jogadores não são pessoas do simulador
  demográfico (são um elenco próprio, mais leve).
- O anarquismo existe como movimento popular (greves, protestos), não como forma de governo.
- Mundos muito pequenos (poucos países) têm Copas com 4 a 8 seleções.

## Versão 1.3 — Atualização Mundo Vivo (**concluída**)

**População Viva**
- [x] Modo em que cada habitante é um indivíduo: necessidades, casa e trabalho no mapa, plano diário
      (sono, trabalho, escola, mercado, amigos, templo, obras, exército, abrigo, fuga, protesto, viagens).
- [x] Limite por país (500 a 5.000, padrão 2.000), teto mundial (30/60/100 mil) e qualidade (1, 2 ou
      3 dias por decisão); capital como maior cidade; refugiados que voltam para casa.
- [x] Otimização: decisões escalonadas, posições derivadas do plano, cache de alcance por terreno.

**Guerras**
- [x] Grupos de exército que marcham até a frente, batalhas com formações, cercos, recuos e retorno.
- [x] Seta de ataque, coroa dos governantes e espadas cruzadas, cada uma com liga/desliga.
- [x] Capitulação por ocupação e paz que preserva um Estado menor (Copas e ligas não somem).

**Natureza e energia**
- [x] Sistemas de tempo que se movem (chuva, tempestade com raios, nevada, nevasca, ventania, ciclone),
      tornados F0–F5, central meteorológica com previsões e alertas, opções por fenômeno.
- [x] Usinas físicas (carvão, óleo, gás, hidrelétrica, nuclear, eólica/solar), manutenção e segurança;
      acidentes nucleares raros com zona de exclusão e radiação que decai; rompimento de barragens.

**Cultura, espaço e tempo**
- [x] Estúdios de cinema e de jogos, produções, lançamentos, bilheterias, vendas e prêmios.
- [x] Agências espaciais e 13 tipos de missão, até a missão tripulada a Marte; centro espacial.
- [x] Calendário livre (inclusive a.C.), eras predefinidas e três modos de aplicar a mudança.

**Terreno, controle e apresentação**
- [x] Mundo só de oceano, número de ilhas, ferramentas de continente, ilha, montanhas, planície, praia,
      lago e península; neve e geleiras ajustáveis.
- [x] Ordens de movimento com o botão direito; barcos refazem rotas quando o terreno muda.
- [x] Som procedural com volumes separados; nomes reais, aleatórios ou do jogador.
- [x] Notícias com hora, lugar, entidades e as 11 categorias pedidas; janela de configurações.
- [x] Mundos salvos na 1.2 abrem com os sistemas novos inicializados (teste automático).

**Limitações conhecidas (para versões futuras)**
- O tempo é simulado por dia e por sistema (não há física da atmosfera hora a hora); o acidente
  nuclear é um modelo de jogo, não uma simulação de reator.
- Marcas reais de empresas não são usadas por padrão (para não atribuir falências e escândalos
  fictícios a empresas reais); o jogador pode digitá-las na lista de nomes.
- A densidade de rios não é uma opção separada: ela segue a umidade escolhida na criação do mundo.
- A População Viva vale para mundos novos (um mundo clássico não vira individual no meio do jogo).
- A missão tripulada a Marte é o limite da corrida espacial; não há colonização de outros planetas.
