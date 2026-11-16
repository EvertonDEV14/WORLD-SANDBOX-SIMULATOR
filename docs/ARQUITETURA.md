# Arquitetura

Este documento explica as escolhas técnicas do WORLD SIMULATOR e como os sistemas se encaixam,
para que o projeto possa crescer até a visão completa sem ser reconstruído.

## 1. Escolhas de tecnologia

| Tema | Escolha | Por quê |
| --- | --- | --- |
| Plataforma | Navegador (aplicação web estática) | Roda em qualquer computador sem instalação, é fácil de distribuir e de testar automaticamente. O ambiente de desenvolvimento não tinha engine instalada; uma aplicação web podia ser executada e verificada de ponta a ponta. |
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
| `owner` | Uint16 | povoado que usa o *tile* |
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
| diário | chegada de grupos em viagem, propagação de incêndios |
| a cada 30 dias, por pessoa | `life.ts`: comer, saúde, morte, gravidez/parto, ofício, ânimo |
| a cada 30 dias, por povoado | `economy.ts` (produção, consumo, construção, plano de trabalho), `research.ts`, mudança de acampamento, epidemia |
| anual, por povoado | território e bacia de recursos, casamentos, amizades, liderança, domesticação, fixação, divisão do povoado |
| anual, por povo | `politics.ts`: sede, forma política, secessões |
| mensal / trimestral, mundo | clima anômalo e desastres naturais; regeneração da vegetação |

### Os 20 sistemas do documento de visão

| Sistema | Onde | Estado |
| --- | --- | --- |
| 1 World Generation | `world/gen/*` | implementado |
| 2 Terrain | `World.ts`, `powers.ts` (edição) | implementado |
| 3 Biome | `biomes.ts`, `gen/cover.ts` | implementado |
| 4 Weather | `gen/climate.ts` (normais), `Weather.ts` (anomalias) | simplificado: clima normal calculado; tempo do dia a dia por anomalias regionais |
| 5 Resource | `resources.ts`, `gen/deposits.ts`, `species.ts`, `territory.ts` | implementado |
| 6 Human AI | `life.ts`, `social.ts` | implementado (decisões por necessidade, aptidão e personalidade) |
| 7 Population | `People.ts`, `life.ts` (indivíduos e coortes) | implementado |
| 8 Civilization | `migration.ts`, `research.ts` | implementado até a Antiguidade |
| 9 City Management | `Settlement.ts`, `economy.ts` | implementado (subsistência) |
| 10 Country Management | `politics.ts` | inicial (bando → reino) |
| 11 Political | — | não implementado (eleições, leis, parlamentos) |
| 12 Economic | `economy.ts` | subsistência; sem moeda, empresas ou comércio |
| 13 Military | — | não implementado |
| 14 Religion | — | não implementado (existe o traço individual de espiritualidade e santuários) |
| 15 Technology | `tech.ts`, `research.ts` | 23 tecnologias, 7 eras |
| 16 Transportation | — | não implementado |
| 17 Event | `events.ts`, `disasters.ts` | implementado (crônica, desastres); sem calendário cultural |
| 18 God Powers | `powers.ts`, `disasters.ts`, `app/Game.ts` | implementado |
| 19 Time Simulation | `Clock.ts`, `Simulation.ts`, `app/Game.ts` | implementado |
| 20 Save and Load | `save.ts`, `app/storage.ts` | implementado |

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

## 7. Próximos passos de arquitetura

1. Mover `Simulation` para um *Web Worker* (as portas de comandos/consultas já são serializáveis).
2. Recalcular a hidrografia de forma incremental ou no *worker*.
3. Rotas e caminhos reais (*pathfinding* em grade grossa) para comércio, estradas e exércitos.
4. Cada novo sistema (economia monetária, política, religião, guerra) entra como um módulo em
   `sim/` com seu ritmo próprio em `stepDay`, suas consultas e seus painéis.
