# WORLD SIMULATOR

**Create a world. Shape civilizations. Control history.**

Simulador de mundo, civilizações e história humana. Você gera um planeta com geologia, clima e
biomas reais, coloca nele os primeiros grupos humanos e acompanha — ou altera, como um deus — milhares
de anos de história: a descoberta do fogo, a agricultura, as primeiras aldeias, cidades e reinos.

Esta é a **versão 0.1 — primeira versão jogável (MVP)**. Ela implementa de verdade o ciclo central
do jogo; o que ainda não existe está listado, sem rodeios, em [O que ainda não existe](#o-que-ainda-não-existe).

---

## Como executar

Requisitos: [Node.js](https://nodejs.org) 20 ou mais recente e um navegador com WebGL2
(Chrome, Edge, Firefox ou Safari atuais).

```bash
npm install
```

```bash
npm run dev
```

Abra o endereço mostrado no terminal (por padrão `http://localhost:5173`).

Para gerar a versão de produção (pasta `dist/`, arquivos estáticos que podem ser hospedados em
qualquer servidor, inclusive GitHub Pages):

```bash
npm run build
```

```bash
npm run preview
```

### Outros comandos

| Comando | O que faz |
| --- | --- |
| `npm test` | Testes automatizados (geração do planeta, determinismo, demografia, salvar/carregar, poderes divinos). |
| `npm run e2e` | Teste de ponta a ponta no navegador (precisa do servidor `npm run dev` rodando). |
| `npm run sim -- 2000 777 1024 8` | Roda a simulação **sem gráficos** por 2.000 anos (semente 777, planeta de 1.024 de largura, 8 bandos) e imprime a crônica. |
| `npm run worldmap -- 777 2048 out` | Gera um planeta e grava mapas de prévia em PNG. |
| `npm run singlefile` | Empacota o jogo inteiro em um único arquivo HTML (`dist/world-simulator.html`), sem requisições externas. |
| `npm run typecheck` | Verificação de tipos. |

---

## O que você pode fazer nesta versão

**Planeta**

- Geração procedural por **placas tectônicas**: cordilheiras de colisão, cordilheiras costeiras com fossas
  oceânicas, arcos de ilhas, dorsais, riftes e cadeias vulcânicas de ponto quente.
- **Erosão fluvial** e hidrografia real: toda chuva escoa até o mar; rios nascem onde há vazão, lagos onde
  há depressões em clima úmido, bacias secas em clima árido.
- **Clima calculado**, não pintado: ventos alísios e de oeste transportam umidade dos oceanos; montanhas
  criam sombra de chuva; quatro estações resolvidas geram monções, climas mediterrâneos e desertos.
- **19 biomas reais** (tundra, taiga, floresta temperada, floresta tropical, savana, estepe, desertos,
  mediterrâneo, chaparral, alpino, pântano, manguezal…) classificados por temperatura e chuva (tipo Köppen).
- **17 minerais** posicionados pela geologia (cobre e estanho em cinturões de montanha, diamantes em
  crátons, carvão e petróleo em bacias sedimentares, bauxita nos trópicos úmidos, lítio em bacias secas…).
- Planetas de 1.024 × 512 até 4.096 × 2.048 km, que dão a volta (leste–oeste).

**Humanidade**

- Cada pessoa acompanhada é um indivíduo: nome e sobrenome (18 sistemas de nomes inspirados em regiões
  reais), idade, sexo, pais, cônjuge, filhos, amigos, ofício, habilidades, dez traços de personalidade
  herdados em parte dos pais, objetivo de vida, saúde, nutrição, ânimo e **memórias** dos fatos marcantes.
- Demografia pré-moderna realista: gravidez de nove meses, intervalo entre partos, mortalidade infantil,
  velhice, fome, frio, doenças de aglomeração, epidemias.
- Trabalho escolhido por necessidade do povoado e aptidão pessoal: coleta, caça, pesca, agricultura,
  pastoreio, lenha, mineração, construção, ofícios, metalurgia, cura, liderança, escrita.

**Civilizações**

- Bandos nômades que esgotam a caça e a coleta de uma região e precisam se mudar; estoques silvestres
  que se regeneram.
- Fixação em povoados, crescimento para aldeias, vilas e cidades; fundação de novos povoados quando a
  terra ou os laços sociais não comportam mais gente.
- **23 tecnologias** com pré-requisitos e condições reais, do fogo ao ferro (Paleolítico → Antiguidade).
  A agricultura só nasce onde existem plantas domesticáveis nativas; depois se espalha por contato.
- 12 cultivos e 6 animais domesticáveis, com dieta em 8 grupos alimentares que afeta saúde e crescimento.
- 14 tipos de construção; a arquitetura muda com a técnica e com o ambiente (adobe em terras áridas,
  madeira escura no frio, pedra com alvenaria).
- Primeiras divisões políticas: bandos, tribos, chefaturas e reinos, com fronteiras, sedes e sucessão
  de líderes; povoados distantes demais se separam.

**Poderes divinos** — todos alteram os mesmos dados que a simulação usa:

- Terreno: elevar, rebaixar, suavizar, criar nascentes (rios e lagos são recalculados).
- Natureza: plantar e remover floresta, fertilizar ou empobrecer o solo, criar jazidas.
- Clima: aquecer, esfriar, aumentar ou reduzir chuvas (permanente) e secas, chuvas, ondas de frio e
  de calor (passageiras).
- Humanidade: criar bandos e povoados.
- Catástrofes: terremoto (com tsunami), erupção vulcânica, meteoro, incêndio que se alastra,
  inundação, tempestade, epidemia.

**Interface**

- Mapa com zoom contínuo da visão planetária até as pessoas caminhando entre as casas.
- Camadas: natural, biomas, temperatura, chuvas, altitude, fertilidade, recursos, densidade
  populacional, povos e territórios.
- Painéis de pessoa, povoado, povo e terreno; janela do mundo com rankings, linha do tempo das
  tecnologias e crônica; notificações de eventos; minimapa.
- Controle de tempo: pausa, 1 hora/s (com dia e noite), 1 dia/s, 1 mês/s, 1 ano/s, 10 anos/s, passo de um dia.
- Salvar e carregar (no navegador) e exportar/importar arquivo `.wsim`.

### Controles

| Ação | Como |
| --- | --- |
| Mover o mapa | arrastar · `W` `A` `S` `D` · setas |
| Aproximar / afastar | roda do mouse · pinça · `+` `−` |
| Pausar / continuar | `Espaço` |
| Velocidade | `1` a `5` |
| Voltar a observar / fechar | `Esc` |

---

## O que ainda não existe

Para que não haja botão falso nem promessa escondida:

- **Modo Mundo Moderno** (aparece no menu como “em desenvolvimento”, desativado).
- Eras posteriores à Antiguidade (Idade Média em diante), indústria, transportes motorizados, exploração espacial.
- Economia monetária, empresas, comércio internacional (hoje a economia é de subsistência e estoques comunitários).
- Eleições, parlamentos, partidos e leis; religiões organizadas; diplomacia, guerras e exércitos.
- Calendário de eventos culturais (festividades, competições esportivas).
- Estados/províncias, distritos e bairros (hoje existem povoado e povo).
- Animais silvestres como entidades visíveis (a fauna é um estoque por região).

Limitações técnicas conhecidas:

- A simulação roda na *thread* principal do navegador, com orçamento de tempo por quadro. Com dezenas de
  milhares de indivíduos, a velocidade “10 anos/s” não é atingida (o jogo mostra a taxa real). No pior
  caso medido — planeta grande tomado por cerca de mil bandos nômades — ela fica em 2–3 anos/s.
- Acima do limite configurado de pessoas individuais, os novos habitantes são simulados
  estatisticamente por faixas etárias (com as mesmas regras de nascimento e morte).
- Recalcular rios e lagos depois de editar o terreno trava a imagem por cerca de um segundo em planetas grandes.
- As pessoas caminham em linha reta entre casa e trabalho (sem desvio de obstáculos).

Detalhes em [docs/ARQUITETURA.md](docs/ARQUITETURA.md) e o plano de evolução em [docs/ROADMAP.md](docs/ROADMAP.md).

---

## Estrutura do projeto

```
src/
  core/      utilitários determinísticos (RNG, ruído, campos)
  world/     modelo de dados do planeta e geração procedural
  sim/       simulação (sem nenhuma dependência de gráficos ou do navegador)
  render/    renderizador WebGL2 (terreno, sprites, câmera)
  app/       laço do jogo, entrada, cena, armazenamento
  ui/        interface (menu, HUD, painéis)
  workers/   geração do planeta fora da thread principal
tools/       execução headless, prévias de mapa, testes de navegador
tests/       testes automatizados
docs/        arquitetura e roadmap
```
