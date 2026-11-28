# WORLD SIMULATOR

**Crie um mundo. Molde civilizações. Controle a história.**

Simulador de deus, de civilizações e da história humana. Você gera um planeta com geologia, clima e
biomas reais — **vazio, sem países e sem fronteiras** — e cria os primeiros humanos com as próprias
mãos, um a um. Eles erguem barracas, formam aldeias que se multiplicam e viram vilas, cidades e,
por fim, **nações** com capital, estados, capitais estaduais, governantes e fronteiras que mudam com
a história. Você pode interferir em quase tudo: escolher quem governa, editar os traços de cada
pessoa, apagar pessoas e cidades, lançar meteoros, provocar guerras. Tudo o que você vê é
consequência da simulação.

Versão **1.3** — *Atualização Mundo Vivo* (sobre a *Expansão: economia mundial, futebol e rankings* da 1.2).

---

## Como jogar (sem instalar nada)

Baixe o repositório (botão **Code → Download ZIP** no GitHub) e abra a pasta **`Jogar/`**:

| Sistema | O que abrir |
| --- | --- |
| **Windows 10/11** | `Jogar/Windows/WorldSimulator.exe` (dois cliques) |
| **macOS** (Apple Silicon e Intel) | `Jogar/macOS/World Simulator.app` |
| **Linux** (64 bits) | `Jogar/Linux/WorldSimulator` |
| **Qualquer computador** | `Jogar/Navegador/WorldSimulator.html` no Chrome, Edge ou Firefox |

O jogo abre numa janela própria; para sair, basta fechá-la. Não é preciso instalar Node, Go,
dependências, nem usar o terminal. Os mundos salvos ficam guardados no próprio computador.
Leia `Jogar/LEIA-ME.txt` para os avisos de primeira execução (SmartScreen no Windows,
Gatekeeper no macOS — os executáveis não têm assinatura digital paga).

**Como funciona o executável:** é um programa pequeno (Go, sem dependências) que contém o jogo
inteiro. Ao ser aberto, ele serve os arquivos apenas para o próprio computador (`127.0.0.1`) e abre
uma janela de aplicativo do navegador instalado (Edge, Chrome, Brave ou Chromium; na falta deles, o
navegador padrão). Quando a janela fecha, o programa termina sozinho.

---

## Novidades da versão 1.3 — Mundo Vivo

- **População Viva** (escolhida ao criar o mundo, ou `?living=1`): cada habitante é um indivíduo
  com casa e trabalho no mapa, necessidades (comida, descanso, convívio, segurança, lazer) e um
  plano para cada dia feito a partir delas — dormir, trabalhar, estudar, ir ao mercado, visitar
  amigos, rezar, construir, procurar emprego, treinar ou marchar com o exército, abrigar-se de
  tempestades, fugir de guerras e desastres (e voltar depois), protestar, viajar entre cidades e
  países. Cada país cresce até o limite escolhido (padrão 2.000 habitantes, de 500 a 5.000), com a
  capital como maior cidade; um teto mundial (30, 60 ou 100 mil) protege o computador. A
  *qualidade* define se cada pessoa revê o seu dia a cada 1, 2 ou 3 dias. Janela **População
  individual** mostra o que todos estão fazendo.
- **Guerras com exércitos no mapa:** cada lado reúne grupos de soldados (ou de gente comum, nas
  eras antigas), que marcham até a fronteira, se enfrentam em batalhas com formações, cercam e
  tomam cidades, recuam quando a moral cai e voltam para casa na paz. **Seta de ataque** na cor do
  agressor apontando para a frente, **coroa** sobre quem governa e **duas espadas cruzadas** nos
  países em guerra — cada símbolo liga e desliga nas Configurações e nas camadas do mapa. Países
  que perdem mais da metade da população para a ocupação capitulam; a paz deixa um Estado menor
  em vez de apagar o país.
- **Tempo dinâmico:** sistemas de tempo nascem e cruzam o mapa com os ventos — frentes de chuva,
  tempestades com raios, nevadas, nevascas, ventanias e ciclones tropicais —, além de **tornados**
  (F0 a F5) que derrubam árvores e casas no caminho. Chuva, neve, relâmpagos e funis desenhados no
  mapa. **Central meteorológica** com previsão por país, alertas, sistemas ativos e tornados; tudo
  vira notícia. Cada fenômeno liga e desliga, com frequência e intensidade ajustáveis.
- **Usinas como lugares reais:** termelétricas (carvão, óleo, gás), **hidrelétricas** (barragem e
  lago), **nucleares** e parques eólicos e solares, com capacidade, idade, combustível, manutenção e
  segurança. **Acidentes nucleares raros** (níveis 5 a 7) abrem zonas de exclusão com radiação que
  decai em décadas, evacuações e doenças; barragens podem romper; terremotos danificam usinas.
  Janela **Energia** com a matriz de cada país e o histórico de acidentes.
- **Cinema e jogos eletrônicos:** estúdios produzem filmes e jogos (gêneros conforme a época,
  orçamento, diretor e elenco), lançamentos com bilheteria, vendas, críticas e prêmios anuais; o
  dinheiro entra no balanço das empresas. Janela **Cinema e jogos**.
- **Corrida espacial:** países com tecnologia e economia fundam agências e disputam primeiro
  satélite, satélites de comunicações e meteorológicos, sondas à Lua, Vênus, Marte e planetas
  exteriores, voo tripulado, telescópio espacial, pouso na Lua, estação espacial, base lunar e,
  no máximo, missão tripulada a Marte. Foguetes sobem no mapa; falhas acontecem. **Centro
  espacial** lista país, missão, objetivo, data de lançamento, situação e resultado.
- **História e calendário:** escolha qualquer ano (inclusive antes de Cristo) ou uma era, e como
  aplicar: *somente calendário*, *transição histórica* (os povos aprendem a era escolhida sem perder
  nada) ou *reinício controlado* (o conhecimento volta ou avança, cidades e pessoas ficam). Mundos
  que começam numa era histórica já mostram um ano dela.
- **Terreno:** mundo só de oceano, quantidade de ilhas na geração e ferramentas para **criar
  continente, ilha, montanhas, planície, praia, lago e península**; neve e geleiras podem ser
  mantidas, reduzidas, removidas ou desligadas.
- **Ordens de movimento estilo estratégia:** selecione vários humanos e clique com o botão direito
  no destino — eles caminham até lá (de barco, se o seu povo souber construí-los) e fundam uma
  comunidade se o lugar estiver vazio. Barcos e expedições refazem a rota quando o terreno muda.
- **Som do mundo** (gerado na hora, sem arquivos): vento, chuva, ondas, rios, floresta e pássaros
  conforme o lugar e a distância da câmera; multidões, mercados, sinos, obras, trânsito e indústria
  nas cidades; trovões, batalhas, explosões, terremotos, incêndios, tornados e foguetes; música que
  muda com a era. Volumes separados para ambiente, cidades, eventos, música e efeitos.
- **Nomes:** aleatórios no som de cada cultura, **reais** (países e cidades do mundo real da
  cultura de cada povo) ou de **listas do jogador** para países, cidades, líderes, empresas e
  clubes; tudo continua podendo ser renomeado à mão.
- **Notícias** com data, hora, lugar, categoria, manchete, texto e quem está envolvido, nas
  categorias Política, Guerras, Economia, Empresas, Tecnologia, Ciência, Esportes, Meteorologia,
  Desastres, Sociedade e Exploração espacial.
- **Configurações da simulação:** população, símbolos de guerra, nomes, clima e som numa só janela.
- **Mundos salvos na 1.2 abrem na 1.3:** os sistemas novos começam com valores seguros (as usinas
  contadas nas cidades viram usinas reais).

## Novidades da versão 1.2

- **Cidades orgânicas de até 100 mil habitantes** (limite configurável nas Regras): crescem por
  bairros de contorno irregular, com ruas, moradias, comércio, indústria, áreas públicas e pessoas
  circulando em grupos com objetivos diferentes — nada de blocos quadrados nem multidões paradas.
- **Minerais no solo:** pequenos grupos de minério visíveis (pincel de minerais por tipo de
  terreno), minas que respeitam a quantidade de cada depósito, mineiros, carroças e um centro de
  mineração por cidade; o minério vai para armazéns e indústrias.
- **Eletricidade gradual:** usinas, rede que avança cidade a cidade ao longo de anos, postes nas
  ruas e luzes acesas à noite, substituindo aos poucos as fogueiras.
- **Seleção** individual, múltipla (SHIFT), por área (arrastar), por família, cidade ou país, com
  contador; **SHIFT + clique cria 100 humanos** em cerca de 1,5 s, espalhados e sem sobreposição.
- **Alimentos e indústrias** (trigo, pão, carne, peixe, frutas, verduras, leite, queijo, arroz,
  milho…), padarias, açougues, moinhos, mercados, supermercados, siderúrgicas, indústrias de
  alimentos e centros de distribuição — cada um com função na economia e visível no mapa.
- **Equipamentos** (ferramentas, espadas, lanças, arcos, escudos, armaduras, capacetes) por
  tecnologia, recursos e indústria, usados conforme a profissão; a qualidade muda o trabalho e a guerra.
- **Pontes** sobre rios e lagos (nunca sobre o mar), por tecnologia; destruídas por guerras e desastres.
- **Navios, aviões e ilhas:** expedições com capitão descobrem novas terras, fundam colônias e
  levam migrantes pelo mar.
- **Moedas e câmbio:** cada moeda tem cotação diária formada por inflação, juros, comércio, dívida,
  estabilidade, guerras e crises; bancos centrais sobem e baixam juros; câmbio afeta exportações,
  importações e preços. Janela **Moedas e câmbio** com cotações, gráfico (1 mês a máximo),
  conversor e juros.
- **Organizações internacionais:** fundação, votação de adesões, união aduaneira, livre circulação,
  fundo comum, **moeda comum** com banco central único, saídas (com volta da moeda nacional) e
  dissolução.
- **Ideologias:** capitalismo, socialismo, comunismo, liberalismo, conservadorismo, nacionalismo,
  monarquismo, democracia, autoritarismo, fascismo e anarquismo — apoio popular vindo das
  condições de cada país, efeitos em impostos, comércio, imigração, inovação, agitação, diplomacia
  e guerra; revoluções, greves, estatizações e privatizações.
- **Empresas com sedes físicas** (aparência por setor), fábricas, escritórios, minas e laboratórios
  em outras cidades e países, estatais e privadas; notícias empresariais com consequências reais
  (lançamentos, inovações, inaugurações, contratações, demissões, recordes, quedas, crises,
  recuperações, liderança de setor, fusões e falências).
- **Futebol:** nasce numa cidade industrial e se espalha; clubes com estádio (visível no mapa),
  torcida, orçamento, técnico e elenco; **Séries A, B e C (20 clubes) e Divisão de Acesso (10)**
  com acesso e rebaixamento; mercado de transferências; **Copa do Mundo a cada 4 anos** com
  candidaturas, regra de 20 anos para repetir a sede, eliminatórias, grupos, mata-mata e artilheiro.
- **Rankings de humanos:** mais ricos, mais pobres, mais fortes, influentes, inteligentes, velhos,
  maior poder político, líderes, empresários, exploradores, guerreiros e mais propriedades — com
  retrato em pixel art e botão **Localizar**.

---

## Modo Deus (sandbox)

- **O mundo começa vazio.** No menu escolha o tamanho do planeta, o relevo, o clima, quantos
  *humanos iniciais* colocar (nenhum, por padrão) e o *ritmo da história* (**Sandbox**, Acelerado
  ou Realista).
- **Criar humano** (categoria *Humanos*): cada clique cria **uma** pessoa; segure **SHIFT** e
  arraste para criar várias seguidas. Perto de uma comunidade a pessoa se junta a ela; longe, funda
  um acampamento de barracas de um povo novo. Ninguém nasce na água: a pessoa fica em terra firme,
  exatamente onde o mapa mostra terra.
- **Evolução natural:** barracas → cabanas → casas → casas de pedra → tecido urbano. Comunidades
  viram aldeias, vilarejos, povoados, cidades e metrópoles conforme população, comida, recursos,
  espaço e conhecimento. Aldeias agrícolas que crescem mandam famílias fundar **aldeias-filhas** do
  mesmo povo; o povo vira **nação** quando tem uma aldeia de verdade (cerca de 150 pessoas) ou
  várias aldeias. Só então ganha cor, fronteira e estandarte no mapa. Nações viram chefaturas,
  reinos e Estados com estados (províncias) e capitais estaduais.
- **Mapa das nações:** cada país com cor própria (forte quando visto de longe), fronteiras que
  mudam com a história, divisões internas de estados e um **estandarte** com bandeira, coroa (se
  há governante), nome e número de cidades. Capital nacional marcada com estrela; capitais
  estaduais com losango.
- **Modos de seleção separados:** *Selecionar pessoas* (só pessoas e animais) e *Selecionar
  países* (só países) — um não interfere no outro.
- **Painel da pessoa:** nome, idade, espécie, país, cidade, cargo político, saúde, profissão,
  família, memórias e **traços** em pixel art, divididos em *Corpo* e *Mente* (32 traços: forte,
  saudável, longevo, imune, fértil, ágil, alto, inteligente, trabalhador, corajoso, agressivo,
  pacífico, ambicioso, bondoso, cruel, carismático, líder nato, sábio, ganancioso, louco…).
  **Editar traços** adiciona ou remove cada um, e todos têm efeito real: produtividade, saúde,
  mortalidade, filhos, estudo, casamentos, amizades, liderança — e, no governo, aprovação,
  revoltas e a vontade de fazer guerra.
- **Governantes:** qualquer pessoa, de qualquer traço, pode ser posta à frente de qualquer país
  (*Tornar governante*) ou afastada (*Remover do cargo*); o país escolhe o sucessor pelas próprias
  regras. O painel do país mostra quem governa.
- **Borrachas:** a de pessoas remove o humano clicado; a de cidades apaga a cidade inteira (casas,
  bairros, rebanhos, população e território), e o país registra a perda (pode mudar a capital ou
  desaparecer).
- **Uma ferramenta por vez:** escolher outra ferramenta, categoria, janela ou camada encerra a
  anterior; um aviso no alto mostra a ferramenta ativa; **Esc** ou o botão direito voltam a
  *Observar*.
- **Vida nas aldeias:** cada pessoa vai ao seu lugar de trabalho de verdade — lenhadores à mata
  que está sendo cortada (machado, lascas, toras nos ombros, tocos e pilhas de lenha; a floresta
  perde árvores e depois rebrota), agricultores às lavouras (enxada), pescadores à margem (vara),
  construtores à obra em andamento (andaime e martelo), caçadores com lança, coletores com cesto.
  Crianças correm e brincam, idosos conversam (balões de fala), soldados marcham em fileiras para
  a frente de batalha, e todos **fogem** de incêndios e desastres (os medrosos antes, os corajosos
  não). Ninguém anda sobre a água: em água rasa as pessoas **nadam**; diante de água funda procuram
  outro caminho. Os movimentos não são sincronizados.
- **Meteoros destroem de verdade:** dentro da cratera não sobra nada (casas, bairros, ruas,
  estradas, ferrovias, veículos, pessoas); na zona de impacto a destruição diminui com a distância;
  cidades que perdem quase tudo viram ruínas, e poucos sobreviventes reconstroem aos poucos.

## O que existe no jogo

### Planeta e natureza
- Geração por placas tectônicas, erosão, rios e lagos reais, clima por circulação atmosférica,
  23 biomas, estações, dia e noite, nuvens.
- **Vegetação viva:** florestas crescem de volta sozinhas onde não há lavouras ou cidades, na
  velocidade que o clima permite; o corte de madeira é sustentável (rodízio, nunca acima do que a
  mata regenera); solos expostos se degradam; reservas naturais (poder divino ou política ambiental
  dos países) protegem florestas.
- **Clima que muda:** secas, ondas de calor e de frio, chuvas fortes, enchentes, tempestades,
  incêndios — e o **aquecimento global** causado pelas emissões industriais, que desloca climas e
  biomas aos poucos.
- **Minerais no solo:** ferro, cobre, estanho, ouro, prata, carvão, petróleo, gás, bauxita,
  urânio, lítio, níquel, diamantes, pedras preciosas, calcário, sal, argila — em pequenos depósitos
  visíveis espalhados pelo terreno (e pelo pincel de minerais). Um povo só explora o que sua
  tecnologia permite (petróleo exige o motor a combustão, urânio a energia nuclear…); minas e poços
  respeitam a quantidade de cada depósito e movem a economia (preços mundiais de matérias-primas,
  choques do petróleo, guerras por recursos).
- **Animais como indivíduos:** 20 espécies (vacas, porcos, galinhas, ovelhas, cavalos, cabras, cães,
  gatos, cervos, javalis, coelhos, bisões, antílopes, renas, elefantes, camelos, lobos, ursos,
  raposas, leões) — vivem onde o clima e a vegetação permitem, se reproduzem até o limite do
  ambiente, são caçados por predadores e por pessoas; rebanhos domésticos pertencem às cidades e
  pastam em seus campos.

### Humanidade
- Cada pessoa acompanhada individualmente tem nome, família, aparência (tom de pele e cabelo
  herdados ou da sua terra, estilo de cabelo, compleição), personalidade, habilidades, memórias,
  amizades, objetivos, escolaridade, profissão e empregador. Nasce, cresce, estuda, trabalha, casa,
  tem filhos, envelhece, se aposenta, adoece e morre. Milhões de outras são simuladas em grupos
  etários com as mesmas regras.
- **31 profissões**, cujo nome muda com a época (guerreiro → soldado, curandeiro → médico, escrivão
  → funcionário público): agricultor, operário, comerciante, motorista, professor, médico,
  engenheiro, cientista, programador, policial, soldado, empresário, político, artista…
- **Transição demográfica:** vacinas, antibióticos e hospitais derrubam a mortalidade (sobretudo a
  infantil); com escola e renda, as famílias passam a ter menos filhos.

### Cidades
- Aldeias → vilarejos → povoados → cidades pequenas → médias → metrópoles → megacidades.
- Vilas são desenhadas casa a casa; cidades viram **tecido urbano procedural** — ruas, quarteirões,
  telhados, sombras de prédios — com bairros de cada tipo: centro histórico, residencial de casas,
  sobrados, prédios, centro comercial, centro financeiro com arranha-céus de vidro, distrito
  industrial, porto com contêineres, aeroporto com pistas, parques, campus, favelas e áreas
  degradadas. Cada bairro guarda a aparência da época em que foi construído; cidades ricas e pobres
  são visivelmente diferentes.
- Construções notáveis: palácio/prefeitura, templos e catedrais, castelos, muralhas, mercados,
  escolas, universidades, hospitais, fábricas, usinas, estações de trem, portos, aeroportos,
  estádios, shoppings, arranha-céus, estacionamentos, sedes de governo, centros espaciais.
- **Nada é construído sobre a água.**

### Transporte
- Estradas entre cidades (trilhas → estradas → pavimentadas → rodovias), com pontes; ferrovias e
  trens de alta velocidade. Rotas seguem o relevo (A*).
- Em pixel art: carros, caminhões, ônibus, motos e carroças nas estradas e ruas (quantidade conforme
  o tráfego real entre as cidades), trens a vapor, diesel e de alta velocidade, aviões entre
  aeroportos (com sombra), navios cargueiros e balsas entre portos, barcos de pesca e canoas.

### Países, estados e cidades
- Hierarquia **Mundo → Países → Estados/Províncias → Cidades → Bairros**.
- Cada país: nome, bandeira (desenho, cores e emblema), capital, população, governante, forma de
  governo, moeda, PIB, PIB per capita, território, ideologia no poder, impostos, orçamento,
  exército, relações, indicadores sociais (expectativa de vida, alfabetização, desenvolvimento
  humano, desemprego). Fronteiras de países e de estados visíveis no mapa.
- Países crescem, perdem território, conquistam, se fragmentam, ganham independência, formam
  alianças e blocos, e desaparecem.

### Economia
- PIB de baixo para cima: agropecuária, mineração, empresas, setor público e serviços; emprego,
  desemprego e informalidade; inflação, moeda que valoriza e desvaloriza, dívida pública, juros,
  crises e contágio; comércio de alimentos entre cidades e entre países; preços mundiais de
  matérias-primas; produtividade que depende de educação e infraestrutura.
- **Empresas** em 12 setores: fundador, presidente, funcionários, faturamento, lucro, valor de
  mercado, participação mundial, filiais, concorrentes, história. Competem, crescem, compram rivais,
  vão à falência, viram multinacionais.

### Política e relações internacionais
- Presidentes, primeiros-ministros, reis, governadores, prefeitos; partidos com ideologia; eleições
  periódicas com candidatos, partidos, porcentagens, segundo turno, cadeiras no parlamento,
  mudança de governo e reação da população; aprovação, protestos, golpes, revoluções, leis e
  políticas (impostos, comércio, meio ambiente, imigração, serviço militar).
- Opiniões entre países, acordos comerciais, alianças, embargos, blocos econômicos e militares,
  guerras declaradas por um motivo (território, recursos, rivalidade, independência), batalhas,
  ocupação de cidades, baixas, refugiados, tratados de paz.

### Notícias
- Central de notícias com data e hora, lugar, manchete, texto e os países, cidades, pessoas e
  empresas envolvidos, nas categorias Política, Guerras, Economia, Empresas, Tecnologia, Ciência,
  Esportes, Meteorologia, Desastres, Sociedade e Exploração espacial — tudo gerado pelos
  acontecimentos reais da simulação.

### Eras
Paleolítico, Mesolítico, Neolítico, idades do Cobre, do Bronze e do Ferro, Antiguidade, Idade
Média, Era dos Descobrimentos, Era Industrial, Era Contemporânea e Era Moderna — 59 tecnologias.
Cada país avança no seu ritmo; o conhecimento se espalha pelo país, pelos vizinhos e pelo comércio.

### Poderes, personalização e regras
- Barra inferior com 21 categorias: observar, terreno, água, vegetação, animais, humanos,
  civilizações, países, cidades, recursos, clima, economia, energia, política, guerras, futebol,
  cultura, espaço, eventos, personalização e regras.
- Poderes: elevar/rebaixar terreno, criar continentes, ilhas, montanhas, planícies, praias, lagos e
  penínsulas, nascentes, florestas, reservas naturais, solo, jazidas, clima, criar animais e povos,
  terremotos, erupções, meteoros, incêndios, enchentes, tempestades, tornados, nevascas, raios,
  epidemias, secas, ondas de calor e frio; declarar guerra, impor a paz, forçar alianças, convocar
  eleições, trocar a forma de governo.
- Renomear pessoas, animais, cidades, estados, países e empresas; editar bandeira e cor dos países;
  **favoritar** pessoas e animais e acompanhá-los.
- **Regras do mundo:** guerras, temperamento das nações, fome, envelhecimento, mortalidade,
  natalidade, epidemias, desastres naturais, eventos aleatórios, crises econômicas, revoltas,
  intervalo entre eleições, velocidade da tecnologia, mudança climática — com predefinições
  (pacífico, padrão, caótico, foco na economia).
- **Configurações da simulação:** limites da População Viva, símbolos de guerra no mapa, modo de
  nomes e listas do jogador, fenômenos do tempo (frequência, intensidade, geleiras) e volumes do som.

---

## Para desenvolvedores

Requisitos: Node.js 20+; para gerar os executáveis, Go 1.21+.

```bash
npm install
```

```bash
npm run dev
```

| Comando | O que faz |
| --- | --- |
| `npm test` | Testes automatizados: planeta, determinismo, demografia, salvar/carregar (inclusive do mundo moderno e de mundos salvos na 1.2), poderes, regras do mundo, economia moderna, arte em pixels, o modo deus (humanos um a um até nações, meteoros, bairros órfãos, borrachas, governantes, traços) e a 1.3: População Viva, guerras com exércitos, tempo e tornados, usinas e acidentes, cinema e jogos, corrida espacial, calendário e eras, ferramentas de terreno, ordens de movimento e nomes. |
| `npm run e2e` | Teste de ponta a ponta no navegador (com `npm run dev` rodando): modo deus, mundo moderno, todas as janelas, guerra com exércitos e setas, configurações, calendário, tornado, População Viva com ordens de movimento e mundo só de oceano. |
| `node tools/launcher-test.cjs` | Testa o executável Linux empacotado: abre, joga, fecha a janela e verifica que ele termina sozinho. |
| `npm run package` | Gera a pasta `Jogar/` (Windows, macOS, Linux e arquivo único). |
| `npm run sandbox -- 400 8 12 777 1024` | Simulação sem gráficos do modo deus: 8 humanos criados um a um num mundo vazio, ano a ano até as nações. |
| `npm run sim -- 2000 777 1024 8` | Simulação sem gráficos a partir de bandos da Idade da Pedra. |
| `npm run modern -- 20 11 777 1024` | Simulação sem gráficos de um mundo que começa na Era Moderna (ou outra era: 6 a 11). Fora do jogo, só para desenvolvimento e testes (`?auto=1&era=11` no navegador). |
| `npm run worldmap -- 777 2048 out` | Mapas de prévia em PNG. |

Arquitetura: [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md). Situação de cada parte do projeto:
[`docs/ROADMAP.md`](docs/ROADMAP.md).

TypeScript estrito, Vite, WebGL2 (terreno e cidades num único shader; pixel art e construções em
passes instanciados), simulação determinística e independente da interface (roda igual no
navegador e no Node), nenhuma dependência em tempo de execução.
