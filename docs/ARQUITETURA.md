# Arquitetura

Este documento explica as escolhas técnicas do WORLD SIMULATOR e como os sistemas se encaixam,
para que o projeto possa crescer até a visão completa sem ser reconstruído.

## 1. Escolhas de tecnologia

| Tema | Escolha | Por quê |
| --- | --- | --- |
| Plataforma | Aplicação web estática + executável lançador | Roda em qualquer computador. Para o jogador, um executável Go (`launcher/`) de ~7 MB contém o jogo inteiro, serve-o só para o próprio computador e abre uma janela de aplicativo do navegador instalado — sem instalar nada (ver seção 8). |
| Linguagem | TypeScript (modo estrito) | Tipagem forte para um projeto grande; *typed arrays* dão desempenho próximo ao nativo nos laços quentes. |
| Ferramentas | Vite (dev/build) e Vitest (testes) | Ciclo de edição instantâneo, build de ~300 KB. **Nenhuma dependência em tempo de execução.** |
| Renderização | WebGL2 próprio, sem engine | O mundo inteiro é desenhado por **um único shader de tela cheia** a partir das camadas de dados; uma engine genérica traria peso sem resolver esse problema específico. |
| Entidades | *Struct-of-arrays* em *typed arrays* | Dezenas de milhares de pessoas sem um objeto por pessoa: iteração amigável ao cache, zero lixo de memória, salvamento trivial. |
| Simulação | Passo fixo de 1 dia, sistemas em ritmos diferentes | Determinismo (mesma semente → mesma história) e custo previsível. |
| Armazenamento | Blob binário único + IndexedDB / arquivo | Mundos grandes são basicamente *arrays*; grava-se o estado exato, sem regenerar nada. |

## 2. Camadas

```
┌──────────────────────────── ui/ ────────────────────────────┐
│ menu, HUD, painéis  (DOM puro; só usa comandos e consultas) │
└──────────────┬───────────────────────────────┬──────────────┘
               │ comandos (powers.ts)          │ consultas (queries.ts)
┌──────────────▼───────────── app/ ────────────▼──────────────┐
│ Game: laço, orçamento de tempo, entrada, ferramentas         │
│ Scene: lê a simulação e produz sprites e rótulos             │
└──────┬──────────────────────────────────────────┬───────────┘
       │ camadas de dados + sprites               │ stepDay()
┌──────▼──────── render/ ───────┐      ┌──────────▼──── sim/ ────────────┐
│ Renderer (shader de terreno)  │      │ Simulation e seus sistemas      │
│ SpritePass (instanciado)      │      │ (sem DOM, sem WebGL)            │
└───────────────────────────────┘      └──────────┬──────────────────────┘
                                                  │
                                       ┌──────────▼──── world/ ──────────┐
                                       │ World (camadas em typed arrays) │
                                       │ gen/ (geração procedural)       │
                                       └─────────────────────────────────┘
```

Regras que mantêm isso sustentável:

1. **`sim/` e `world/` não conhecem o navegador.** Rodam em Node (`npm run sim`, testes) exatamente
   como no jogo. É o que permite testar a simulação e, no futuro, movê-la para um *Web Worker*.
2. **A interface só conversa com a simulação por duas portas:** *comandos* (`sim/powers.ts`,
   `sim/disasters.ts`) e *consultas* (`sim/queries.ts`), que devolvem dados simples e serializáveis.
3. **O renderizador só lê.** Recebe as camadas do planeta (como texturas) e listas de sprites.
4. **Tudo que é aleatório passa por um gerador com semente** (`core/rng.ts`). Não há `Math.random` na simulação.

## 3. O planeta (`world/`)

Grade cilíndrica de *tiles* (dá a volta no eixo leste–oeste), com camadas em *typed arrays* no
mesmo formato que a GPU usa:

| Camada | Tipo | Conteúdo |
| --- | --- | --- |
| `elevation` | Float32 | metros em relação ao nível do mar |
| `climate` | RGBA8 | temperatura média, chuva, amplitude térmica, sazonalidade da chuva |
| `cover` | RGBA8 | cobertura de árvores, bioma, lago, encharcamento |
| `landuse` | RGBA8 | lavoura, área construída, queimada, lava |
| `river` | RG8 | direção de escoamento, porte do rio |
| `deposit` | RG8 | mineral e riqueza |
| `owner` | Uint16 | povoado que controla o *tile* (território por Dijkstra geodésico) |
| `urban` | RGBA8 | bairro, densidade, riqueza, era de construção (+ muralhas) |
| `roads` | RGBA8 | conexões de estrada (8 direções) e classe; conexões de ferrovia e classe |
| `tileFlags` | Uint8 | reserva natural, jazida descoberta, mina em exploração |
| `potential` | Uint8 | cobertura florestal natural (para onde a mata volta sozinha) |
| `fertility`, `discharge` | Uint8 / Float32 | solo e vazão |

Geração (`world/gen/`), em um *Web Worker* com barra de progresso:

1. **Tectônica** (`terrain.ts`): placas continentais e oceânicas com deriva; o tipo de fronteira
   (convergente, divergente) decide cordilheiras, fossas, arcos de ilhas, dorsais e riftes. Os mesmos
   campos alimentam depois o risco sísmico, os vulcões e a geologia dos minérios.
2. **Clima** (`climate.ts`): modelo atmosférico em grade 256 × 128 — evaporação nos oceanos,
   transporte de umidade pelos ventos, chuva convectiva, frontal e orográfica — resolvido para as
   quatro estações.
3. **Erosão e hidrografia** (`hydrology.ts`): *Priority-Flood* para garantir escoamento até o mar,
   acumulação de vazão e erosão pela lei de potência do rio (esquema implícito).
4. **Cobertura** (`cover.ts`): bioma por clima, árvores, pântanos, manguezais, fertilidade.
5. **Jazidas** (`deposits.ts`): adequação geológica × ruído de agrupamento, com limiares calibrados
   para que cada mineral tenha a raridade pretendida em qualquer planeta.

As mesmas funções são reutilizadas em tempo de jogo quando o jogador edita terreno ou clima.

## 4. A simulação (`sim/`)

`Simulation.stepDay()` avança um dia. Cada sistema roda no seu ritmo, escalonado para que o custo
por dia seja constante:

| Ritmo | O que roda |
| --- | --- |
| diário | chegada de grupos em viagem, propagação de incêndios, navios de expedições (`expeditions.ts`, com nova rota quando o terreno muda), cotações das moedas (`currency.ts`), rodadas e Copa do Mundo (`football.ts`), sistemas de tempo, raios e tornados (`meteo.ts`; boletins a cada 2 dias), exércitos em guerra (`armies.ts`), População Viva (`living.ts`: decisões escalonadas, viagens que terminam, fugas e retornos) |
| a cada 30 dias, por pessoa | `life.ts`: comer, saúde, morte, gravidez/parto, ofício, ânimo |
| a cada 30 dias, por povoado | `economy.ts` (produção, consumo, construção, plano de trabalho), `research.ts`, mudança de acampamento, epidemia |
| anual, por povoado | território e bacia de recursos, casamentos, amizades, liderança, domesticação, fixação, divisão do povoado |
| anual, por povoado (cidades) | `urban.ts`: traçado dos bairros e construções notáveis |
| anual, por país | `politics.ts` (capital, forma de governo, moeda, sucessão), `provinces.ts` (estados e governadores), `roads.ts` (planejamento de estradas e ferrovias) |
| mensal, por povoado | `power.ts` (eletrificação), `mining.ts` (minas e minério), `food.ts` (alimentos processados) |
| mensal, mundo | `companies.ts` (mercados e empresas), `business.ts` (vida das empresas e notícias), `equipment.ts` (equipamentos), `econ.ts` (mercado de alimentos, contas nacionais, emprego, câmbio, migração), `currency.ts` (bancos centrais, uniões monetárias), `countryPoliticsMonthly` (aprovação, agitação, leis, eleições) |
| mensal, mundo (dia 3) | `energy.ts`: usinas (manutenção, segurança, combustível, acidentes raros, barragens) |
| mensal, mundo (dia 16) | `media.ts`: estúdios, produções e lançamentos de filmes e jogos |
| mensal, mundo (dia 19) | `space.ts`: agências, orçamento, planejamento e lançamento de missões |
| mensal, mundo (dia 22) | `diplomacy.ts` (opiniões, acordos, alianças, declarações de guerra, cercos, capitulação, paz), `crises.ts` (protestos, escândalos, atentados, desastres industriais) |
| a cada 2 / 5 dias | construção da próxima estrada (A*); faixa da varredura de regeneração florestal (`nature.ts`) |
| diário | `animals.ts`: um décimo dos animais age (pastar, migrar, procriar, caçar) |
| anual, mundo | fundação e estratégia das empresas (`companies.ts`, `business.ts`), ideologias (`ideology.ts`), organizações internacionais (`orgs.ts`), histórico das moedas, futebol (difusão, clubes, sedes de Copa — `football.ts`), Olimpíadas, rankings, reservas naturais, aquecimento global, expedições e migração pelo mar, decaimento da radiação (`energy.ts`), prêmios de cinema e jogos (`media.ts`), balanço da corrida espacial (`space.ts`) |

### Os sistemas do documento de visão

| Sistema | Onde |
| --- | --- |
| Geração do mundo, terreno, biomas | `world/gen/*`, `World.ts`, `biomes.ts` |
| Clima e tempo, mudança climática | `gen/climate.ts`, `Weather.ts`, `nature.ts` |
| Vegetação viva | `nature.ts` |
| Recursos e minas | `resources.ts`, `gen/deposits.ts`, `econ.ts` |
| Animais | `animals.ts` |
| Pessoas, famílias, escola, trabalho | `People.ts`, `life.ts`, `social.ts` |
| Assentamentos e cidades | `Settlement.ts`, `economy.ts`, `urban.ts`, `migration.ts` |
| Países, estados, governos | `country.ts`, `politics.ts`, `provinces.ts` |
| Economia nacional e mundial | `econ.ts` |
| Empresas | `companies.ts` |
| Eleições e partidos | `elections.ts` |
| Diplomacia e guerras | `diplomacy.ts` |
| Crises e eventos mundiais | `crises.ts`, `disasters.ts`, `events.ts` |
| Tecnologia e eras | `tech.ts`, `research.ts` |
| Transporte | `roads.ts` (+ veículos em `app/Movers.ts`) |
| Regras do mundo | `rules.ts` (lidas por cada sistema) |
| Começo em outras épocas | `bootstrap.ts` |
| Poderes divinos | `powers.ts`, `disasters.ts`, `app/Game.ts`, `ui/Hud.ts` |
| Modo sandbox: criar humanos, nações, governantes, borrachas | `sandbox.ts` (+ ferramentas em `app/Game.ts`) |
| Traços discretos (corpo e mente) e seus efeitos | `traits.ts` (lidos por `life.ts`, `social.ts`, `politics.ts`, `diplomacy.ts`, `research.ts`), editor em `ui/traitsUi.ts` |
| Comportamento visível das pessoas (ofícios, natação, fuga, guerra) | `app/Scene.ts` (aldeias), `app/Movers.ts` (cidades, desenho em pixel art) |
| Salvar e carregar | `save.ts`, `app/storage.ts` |
| Minerais no solo, minas, centro de mineração | `mining.ts` (+ pincel em `app/Game.ts`, desenho em `app/Movers.ts`) |
| Eletricidade e iluminação | `power.ts` (+ luzes em `render/shaders/city.ts` e `app/Scene.ts`) |
| Alimentos, indústrias e equipamentos | `food.ts`, `urban.ts` (marcos), `equipment.ts` |
| Pontes, navios e colônias | `roads.ts`, `expeditions.ts` |
| Moedas, câmbio e bancos centrais | `currency.ts` (+ `econ.ts`), janela em `ui/finance.ts` |
| Organizações internacionais | `orgs.ts`, `orgNames.ts`, janela em `ui/finance.ts` |
| Ideologias | `ideology.ts` (lida por `politics.ts`, `econ.ts`, `research.ts`, `diplomacy.ts`, `companies.ts`) |
| Vida das empresas, sedes e unidades | `business.ts` (+ desenho em `app/Movers.ts`, arte em `render/pixelart.ts`) |
| Futebol | `football.ts`, `footballPlayers.ts` (elenco em colunas), janela em `ui/football.ts` |
| Rankings de humanos | `rankings.ts`, janela e retratos em `ui/rankings.ts` |
| População Viva (indivíduos com plano diário) | `living.ts` (+ `People.ts`: viagens, `fledFrom`; janela em `ui/livingUi.ts`) |
| Exércitos, frentes, setas de ataque | `armies.ts` (+ `diplomacy.ts`; desenho em `app/Game.ts` e `app/Movers.ts`) |
| Tempo dinâmico, tornados, central meteorológica | `meteo.ts` (+ janela em `ui/meteoUi.ts`, neve em `render/shaders/terrain.ts`) |
| Usinas, acidentes nucleares, radiação | `energy.ts` (+ `power.ts`; janela em `ui/energyUi.ts`) |
| Cinema e jogos eletrônicos | `media.ts` (+ janela em `ui/mediaUi.ts`) |
| Corrida espacial | `space.ts` (+ janela em `ui/spaceUi.ts`, foguetes em `app/Game.ts`) |
| Calendário, eras e modos de transição | `timeline.ts`, `Clock.ts` (`CALENDAR.offset`, só exibição), janela em `ui/timeUi.ts` |
| Ferramentas de terreno, mundo oceano, geleiras | `powers.ts` (`stampTerrain`, `drownWorld`, `meltIce`) |
| Ordens de movimento (botão direito) | `sandbox.ts` (`orderMove`) + `living.ts` (caminhada, barcos, fundação no destino) |
| Nomes reais, aleatórios ou do jogador | `naming.ts` (lido por `politics.ts`, `Simulation.ts`, `companies.ts`, `football.ts`) |
| Som do mundo | `app/Audio.ts` (Web Audio procedural; o jogo informa o ambiente da câmera a cada quadro) |
| Configurações da simulação | `ui/settings.ts` (definições registradas por cada módulo) |

### Níveis de detalhe da população

- **Indivíduos** (`People`): cada pessoa é um índice em colunas paralelas. Referências entre pessoas
  usam `uid` estável; os mortos vão para um arquivo enxuto (podado quando ninguém vivo se relaciona
  mais com eles, exceto os notáveis).
- **População estatística**: quando o orçamento de indivíduos se esgota, os recém-nascidos entram em
  coortes de 5 anos do povoado, que seguem **as mesmas funções** de mortalidade e fecundidade.
  Um membro da multidão pode ser “materializado” como indivíduo (para casar, liderar ou manter uma
  amostra representativa em cada povoado).
- **Território**: estoques silvestres ficam numa grade grossa com regeneração logística calculada só
  quando a célula é usada; a vegetação alterada fica num mapa esparso de *tiles* fora do equilíbrio.

### Determinismo e persistência

Mesma semente e mesmas ações → mesma história (coberto por teste). O salvamento (`save.ts`) grava a
árvore de objetos em JSON e os *typed arrays* em binário, num único blob; carregar e continuar produz
exatamente a mesma linha do tempo que não ter salvo (também coberto por teste).

Os sistemas da natureza que podem ser desligados pelo jogador (tempo, usinas) usam um gerador
próprio (`sim.natureRng`), para que ligar ou desligar tornados não mude o resto da história.
Campos novos entram no salvamento com valor padrão na leitura: um mundo salvo na 1.2 abre na 1.3
com o tempo vazio, as usinas criadas a partir das contadas em cada cidade e as configurações novas
nos valores padrão (`tests/compat.test.ts`).

## 5. Renderização (`render/`)

- **Terreno** (`shaders/terrain.ts`): um passe de tela cheia. Cada pixel é sombreado a partir de
  campos contínuos — relevo com interpolação bicúbica e sombras projetadas, cor do solo por clima,
  copas de árvores individuais ao aproximar, neve e folhagem sazonais, profundidade do mar, rios
  desenhados vetorialmente a partir da rede de drenagem, lavouras, nuvens, dia e noite astronômicos,
  camadas de dados e fronteiras. Não há *tiles* visíveis nem imagens importadas: texturas de detalhe
  são sintetizadas no início (`textures.ts`).
- **Sprites** (`SpritePass.ts`): quadriláteros instanciados cujas formas (tendas, cabanas, casas,
  pessoas, fogo, anéis de impacto) são desenhadas por funções de distância no shader, iluminadas
  pelo mesmo sol e com sombra.
- **Cena** (`app/Scene.ts`): traduz o estado da simulação visível em sprites e rótulos — a planta dos
  povoados e o vaivém das pessoas entre casa e trabalho são uma leitura visual determinística dos
  dados (quantas construções, quem mora, que ofício tem), calculada só para o que a câmera vê.
- **Cidades, estradas e minas** (`shaders/city.ts`, incluído no shader do terreno): a partir da camada
  `urban`, cada bairro vira ruas e quarteirões procedurais com lotes, telhados por época e riqueza,
  arestas iluminadas, sombras de prédios altos (marcha de raios na direção do sol), luzes à noite;
  estradas e ferrovias são segmentos desenhados por distância a partir dos bits de conexão, com
  pontes sobre a água; minas a céu aberto e campos de petróleo nos *tiles* em exploração; fronteiras
  de estados tracejadas.
- **Pixel art** (`pixelart.ts`, `PixelPass.ts`): um atlas desenhado por código no início (sem imagens):
  corpos por idade, sexo, roupa e quadro de animação; cabelos; 20 animais; veículos, trens, aviões e
  navios. Um atlas de materiais diz ao shader quais pixels recebem as cores de cada instância (pele,
  cabelo, roupa, pelagem, pintura), então um só desenho serve a todas as variações.
- **Movimento** (`app/Movers.ts`): pedestres nas ruas (pela grade do mesmo traçado do shader), carros
  nas ruas e estradas conforme o tráfego, trens nas ferrovias, aviões entre aeroportos, navios por
  rotas marítimas (busca em grade grossa) e animais — calculados só para o que a câmera vê.
- Três níveis de qualidade gráfica (sombras, bicúbica, nuvens, resolução).

## 6. Desempenho

- Custo por dia constante por construção (escalonamento por índice).
- Sem alocação nos laços quentes (buffers reutilizados); vizinhanças e espécies nativas em cache.
- O laço do jogo simula dentro de um **orçamento de tempo por quadro**; se a máquina não acompanha a
  velocidade pedida, a imagem continua fluida e a interface mostra a taxa real.
- Geração do planeta em *Web Worker* (com alternativa na *thread* principal onde *workers* são proibidos).
- Medidas neste ambiente (Node, um núcleo): planeta 2.048 × 1.024 gerado em ~9 s; ~150 anos/s com
  poucos milhares de pessoas; ~7–10 anos/s com 30 mil indivíduos e mais de um milhão na população
  estatística em cerca de cem cidades. O pior caso medido é o planeta grande saturado de caçadores-
  coletores (cerca de mil bandos nômades e 30 mil indivíduos): ~2–3 anos/s. Os custos dominantes são o
  turno mensal de cada pessoa (~27%) e a economia e os deslocamentos dos bandos (~30%); reduzir o
  limite de pessoas individuais no menu acelera proporcionalmente.

- Mundo Moderno (planeta 1.024 × 512, 22 países, 310 cidades, 20 milhões de habitantes, 12 mil
  indivíduos): ~1 s por ano simulado no Node. Planeta grande (2.048 × 1.024, 40 países, 633 cidades,
  76 milhões de habitantes, 25 mil indivíduos): ~3 s por ano.

- Versão 1.3, com tempo dinâmico, usinas, exércitos, cinema e jogos e corrida espacial ligados
  (Node, código empacotado): Era Contemporânea em planeta 1.024 × 512, ~180–220 dias por segundo;
  planeta grande 2.048 × 1.024, ~100 dias por segundo; População Viva em 1.024 × 512 com 11 mil
  indivíduos, ~120–140 dias por segundo. No perfil de CPU nenhum dos sistemas novos aparece entre as
  25 funções mais caras: a População Viva decide no máximo uma vez por dia por pessoa (escalonado) e
  as posições durante o dia saem do plano, sem simulação hora a hora; o tempo atua por sistema de
  tempo, não por *tile*; exércitos são grupos (com os soldados desenhados apenas quando à vista).

## 7. Distribuição (`launcher/`, `tools/package.mjs`)

`npm run package` gera `Jogar/`:

- **Windows** (`WorldSimulator.exe`, PE32+ GUI), **macOS** (`World Simulator.app` com binários arm64 e
  x86_64 e um pequeno script que escolhe o certo) e **Linux** — compilados por Go a partir de qualquer
  sistema, sem cgo. Cada executável embute `dist/` (`go:embed`), escuta em `127.0.0.1:37373` (porta
  fixa para que os salvamentos, guardados por origem, persistam entre execuções; portas seguintes se
  ocupada), injeta na página um marcador de modo desktop e abre o Edge/Chrome/Brave/Chromium com
  `--app` e um perfil próprio (ou o navegador padrão). A página envia sinais de vida; ao fechar a
  janela ela se despede e o programa termina sozinho. Abrir de novo enquanto ele roda apenas abre
  outra janela.
- **Arquivo único** (`Navegador/WorldSimulator.html`): todo o jogo (estilos, código e o *worker* de
  geração) num HTML que funciona aberto direto do disco.
- `tools/launcher-test.cjs` testa o executável Linux de ponta a ponta.

## 8. Próximos passos de arquitetura

1. Mover `Simulation` para um *Web Worker* (as portas de comandos/consultas já são serializáveis).
2. Recalcular a hidrografia de forma incremental ou no *worker*.
