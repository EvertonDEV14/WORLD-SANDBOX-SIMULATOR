import type { Rng } from '../core/rng';

/**
 * Naming systems inspired by real linguistic regions of Earth.
 *
 * Every culture that appears in a world adopts one of these styles: given names by sex, family
 * (lineage) names, the order in which they are written, and a syllable inventory used to coin
 * place names that sound like they belong to the same language.
 */
export interface NameStyle {
  key: string;
  label: string;
  male: string[];
  female: string[];
  family: string[];
  /** Family name is written first (East Asian convention). */
  familyFirst?: boolean;
  /** Feminine form of family names ending in -ov/-ev/-in (Slavic convention). */
  slavicFeminine?: boolean;
  /** Place-name syllables: start / middle / end. */
  place: [string[], string[], string[]];
  /** Climate affinity used when a new people appears: weights for cold, temperate, arid, tropical. */
  climate: [number, number, number, number];
}

const w = (s: string): string[] => s.split(' ');

export const NAME_STYLES: NameStyle[] = [
  {
    key: 'lusitano', label: 'Lusitana',
    male: w('João Pedro Miguel Tiago Rafael Lucas Mateus André Bruno Carlos Diogo Eduardo Fernando Gabriel Henrique Luís Marcos Nuno Paulo Rui Vasco Afonso Duarte Gonçalo'),
    female: w('Maria Ana Beatriz Catarina Inês Joana Luísa Marta Sofia Teresa Helena Isabel Leonor Madalena Clara Carolina Mariana Rita Sara Bárbara Débora Francisca Matilde Vitória'),
    family: w('Silva Santos Ferreira Pereira Oliveira Costa Rodrigues Martins Sousa Fernandes Gonçalves Gomes Lopes Marques Alves Almeida Ribeiro Pinto Carvalho Teixeira Moreira Correia Mendes Nunes'),
    place: [w('Al Bra Coim Gui Lis Por San Tor Vi Avei Bar Cas Fa Lei Mon Se Ta Ou Val Car'), w('ma ra ta ve lo bri ga la me re va ço'), w('ra da nha ro les rém ves bra gal ria eira edo ães al')],
    climate: [0.3, 1, 0.5, 1],
  },
  {
    key: 'castelhano', label: 'Castelhana',
    male: w('Alejandro Carlos Diego Fernando Javier José Juan Luis Manuel Miguel Pablo Rafael Sergio Antonio Enrique Francisco Gonzalo Ignacio Ramón Vicente'),
    female: w('Ana Carmen Elena Isabel Lucía María Marta Paula Pilar Rosa Sofía Teresa Alba Beatriz Cristina Dolores Inés Julia Laura Mercedes'),
    family: w('García Fernández González Rodríguez López Martínez Sánchez Pérez Gómez Díaz Hernández Moreno Muñoz Álvarez Romero Alonso Navarro Torres Ramírez Castillo'),
    place: [w('Se Va Za Cor Gra Mur Sa To Bur Ca Ma Al Vi San Pam Hue Jer Te Cu Lo'), w('vi le ra do na la ma go ci te ba'), w('lla dad nca goza ba ria ledo gos diz lona drid cia bal ro')],
    climate: [0.2, 1, 0.8, 1],
  },
  {
    key: 'anglo', label: 'Anglo-saxã',
    male: w('James John William Thomas George Henry Edward Charles Robert Richard Arthur Samuel Daniel Oliver Jack Harry Alfred Walter Hugh Peter'),
    female: w('Mary Elizabeth Anne Margaret Alice Emma Sarah Jane Catherine Charlotte Emily Grace Lucy Eleanor Rose Florence Ellen Harriet Martha Edith'),
    family: w('Smith Jones Taylor Brown Williams Wilson Johnson Davies Robinson Wright Thompson Evans Walker White Roberts Green Hall Wood Clarke Baker'),
    place: [w('Ash Black Brad Bright Clif Dun Ed East Green Hamp Hart Kings Lang Man New Nor Ox Stan West Wood'), w('ing er ley ton den bor'), w('ford ton ham bury field wick mouth worth stead by ley bridge well shire port')],
    climate: [0.7, 1, 0.2, 0.3],
  },
  {
    key: 'germanico', label: 'Germânica',
    male: w('Hans Karl Friedrich Heinrich Wilhelm Otto Ludwig Johann Peter Klaus Stefan Matthias Jürgen Dieter Konrad Ernst Georg Franz Albert Walter'),
    female: w('Anna Maria Greta Helga Ingrid Ursula Elke Frieda Hanna Klara Lotte Marta Petra Renate Sabine Erika Gisela Heidi Johanna Liesel'),
    family: w('Müller Schmidt Schneider Fischer Weber Meyer Wagner Becker Schulz Hoffmann Koch Bauer Richter Klein Wolf Schröder Neumann Schwarz Zimmermann Braun'),
    place: [w('Alten Brand Dort Eisen Frei Greifs Hohen Kron Lands Magde Neu Ober Rosen Schwar Stein Wald Wolfs Würz Heidel Lim'), w('en er in'), w('burg berg dorf feld furt heim hausen stadt bach brück tal wald au hof')],
    climate: [0.8, 1, 0.1, 0.1],
  },
  {
    key: 'eslavo', label: 'Eslava', slavicFeminine: true,
    male: w('Ivan Dmitri Sergei Alexei Nikolai Mikhail Vladimir Andrei Pavel Boris Yuri Oleg Viktor Igor Fyodor Grigori Stanislav Vasili Anton Maxim'),
    female: w('Anna Olga Tatiana Natalia Elena Irina Svetlana Maria Ekaterina Yulia Ludmila Galina Nadia Vera Daria Polina Sofia Zoya Larisa Oksana'),
    family: w('Ivanov Petrov Sidorov Smirnov Kuznetsov Popov Sokolov Lebedev Kozlov Novikov Morozov Volkov Soloviev Vasiliev Zaitsev Pavlov Semenov Golubev Vinogradov Bogdanov'),
    place: [w('Nov Vlad Yaro Bel Kras Niz Vol Smol Tver Kaz Ros Pskov Mur Sam Chern Zla Star Dub Bor Lip'), w('o i a go no sla vo'), w('grad gorod sk ovo insk ets ov itsa ino burg polye sibirsk ensk ava')],
    climate: [1, 0.7, 0.2, 0],
  },
  {
    key: 'nordico', label: 'Nórdica',
    male: w('Erik Lars Olaf Sven Björn Anders Magnus Nils Gunnar Harald Leif Ragnar Stig Torsten Ulf Knut Einar Axel Ivar Sigurd'),
    female: w('Astrid Ingrid Freja Sigrid Helga Karin Liv Maja Solveig Elsa Greta Hilda Ragnhild Thyra Gudrun Linnea Britta Dagny Signe Tove'),
    family: w('Andersson Johansson Karlsson Nilsson Eriksson Larsson Olsson Persson Svensson Gustafsson Hansen Jensen Nielsen Pedersen Berg Lund Holm Dahl Strand Lindqvist'),
    place: [w('Ber Trond Sta Upp Mal Gö Hel Tor Vik Nar Ål Sund Kal Lin Öre Var Mo Kris Had Fred'), w('ge sa ne la de ti'), w('gen heim vik sund borg stad by holm fjord nes dal vang havn ås')],
    climate: [1, 0.5, 0, 0],
  },
  {
    key: 'arabe', label: 'Árabe',
    male: w('Ahmed Ali Hassan Hussein Ibrahim Khalid Mahmoud Mohammed Mustafa Omar Rashid Said Tariq Yusuf Zaid Karim Nasser Faisal Hamza Bilal'),
    female: w('Aisha Fatima Khadija Layla Mariam Nour Rania Salma Yasmin Zainab Amina Dalia Hana Iman Jamila Leila Noor Samira Zahra Huda'),
    family: w('al-Masri al-Hashimi al-Tamimi Haddad Khoury Nasser Rahman Saleh Mansour Aziz Farouk Hakim Jaber Karam Najjar Qasim Sabbagh Suleiman Yassin Zaman'),
    place: [w('Al Ba Da Ha Ja Ka Ma Na Qa Ra Sa Ta Wa Za Ab Um Dh Fa Ri Mu'), w('ra ma sh la di ba ha za'), w('ah ad an ir iyah ra dad rah nah bat qat mah it un')],
    climate: [0, 0.4, 1, 0.5],
  },
  {
    key: 'persa', label: 'Persa',
    male: w('Dariush Cyrus Reza Mehdi Hossein Farhad Kaveh Bahram Jamshid Kamran Arash Babak Omid Parviz Siavash Rostam Navid Kian Shahin Behrouz'),
    female: w('Shirin Parisa Leila Nasrin Roxana Soraya Yasaman Zahra Azar Mina Golnar Farah Darya Anahita Niloufar Mahsa Setareh Simin Tara Laleh'),
    family: w('Hosseini Ahmadi Karimi Rahimi Jafari Mohammadi Sadeghi Kazemi Moradi Rezaei Ghasemi Akbari Farahani Shirazi Tehrani Esfahani Tabrizi Rostami Bahrami Daneshvar'),
    place: [w('Shi Tab Es Ker Mash Ham Yaz Qom Ard Zan Gor Bush Ah Sar Nei Kas Sem Bam Rash Lar'), w('ra fa ma ha da'), w('raz riz han man had dan abad shahr estan gan vaz bur iz an')],
    climate: [0.2, 0.6, 1, 0.2],
  },
  {
    key: 'indiano', label: 'Indiana',
    male: w('Arjun Ravi Vikram Rajesh Anil Sanjay Amit Deepak Mohan Krishna Rahul Suresh Vijay Ashok Manoj Nikhil Rohan Kiran Gopal Harish'),
    female: w('Priya Anjali Lakshmi Sita Kavita Meera Pooja Radha Sunita Deepa Asha Gita Indira Jaya Kamala Leela Nisha Rekha Shanti Uma'),
    family: w('Sharma Verma Gupta Singh Patel Kumar Reddy Rao Nair Iyer Joshi Mehta Chopra Malhotra Kapoor Desai Bose Das Mishra Pandey'),
    place: [w('Jai Jodh Udai Kan Nag Luck Var Pat Ahm Hyd Ban Mad Coim Vij Raj Bho Ind Gwa Mee Sura'), w('a i na da ra ya'), w('pur abad nagar garh puram patnam kot wada gaon pura ore ganj ur ala')],
    climate: [0, 0.4, 0.7, 1],
  },
  {
    key: 'chines', label: 'Chinesa', familyFirst: true,
    male: w('Wei Jun Lei Tao Ming Hao Jian Feng Long Bo Chen Gang Hui Kai Liang Peng Qiang Sheng Yong Zhi'),
    female: w('Li Mei Xiu Yan Fang Hua Jing Lan Na Ping Qing Rong Shu Ting Xia Ying Yun Zhen Juan Min'),
    family: w('Wang Li Zhang Liu Chen Yang Huang Zhao Wu Zhou Xu Sun Ma Zhu Hu Guo He Lin Gao Luo'),
    place: [w('Bei Nan Xi Dong Chang Guang Hang Shen Tian Wu Cheng Chong Fu Hai Jin Kun Lan Luo Ning Qing'), w(''), w('jing zhou an hai du shan yang ming he kou cheng ping ning xi')],
    climate: [0.5, 1, 0.4, 0.7],
  },
  {
    key: 'japones', label: 'Japonesa', familyFirst: true,
    male: w('Hiroshi Takashi Kenji Akira Satoshi Kazuo Makoto Shigeru Taro Yuki Daichi Haruto Ren Sota Kaito Ryo Shin Jiro Isamu Noboru'),
    female: w('Yuko Keiko Akiko Haruka Sakura Yui Aoi Hina Mei Rin Emi Kaori Naoko Tomoko Ayumi Chiyo Hanako Michiko Sayuri Kiyomi'),
    family: w('Sato Suzuki Takahashi Tanaka Watanabe Ito Yamamoto Nakamura Kobayashi Kato Yoshida Yamada Sasaki Yamaguchi Matsumoto Inoue Kimura Hayashi Shimizu Mori'),
    place: [w('Kyo Osa Naga Yoko Hiro Fuku Sen Sap Kana Nii Oka Kuma Shizu Matsu Taka Kago Mori Aki Ao Chi'), w('ka shi ya ma no'), w('to ka saki hama shima oka dai poro zawa gata yama moto mori ba')],
    climate: [0.6, 1, 0, 0.5],
  },
  {
    key: 'coreano', label: 'Coreana', familyFirst: true,
    male: w('Min-jun Seo-jun Do-yun Ji-ho Jun-seo Hyun-woo Ji-hoon Sung-min Jae-hyun Dong-hyun Young-ho Sang-woo Tae-yang Kyung-soo Jin-woo Seung-hyun Woo-jin Yong-jun Chul-soo Min-ho'),
    female: w('Seo-yeon Ji-woo Ha-eun Min-seo Su-bin Ye-jin Eun-ji Hye-jin Ji-min Soo-ah Yu-na Da-eun Chae-won Bo-ra Mi-rae Na-yeon So-young Hyo-rin Jung-ah Kyung-mi'),
    family: w('Kim Lee Park Choi Jung Kang Cho Yoon Jang Lim Han Oh Seo Shin Kwon Hwang Ahn Song Yoo Hong'),
    place: [w('Seo Bu Dae In Gwang Ul Su Chang Jeon Cheong Po Gyeong An Gang Mok Yeo Chun Won Je Sok'), w(''), w('ul san gu cheon ju won hang neung po dong cheon yang seong do')],
    climate: [0.7, 1, 0, 0.2],
  },
  {
    key: 'ioruba', label: 'Oeste-africana',
    male: w('Adebayo Olumide Babatunde Chinedu Emeka Kwame Kofi Sekou Oluwaseun Tunde Femi Ayo Kola Segun Obinna Ikenna Mamadou Ousmane Yaw Kwesi'),
    female: w('Adaeze Ngozi Folake Yetunde Amara Chioma Abena Akosua Aminata Fatou Ifeoma Nkechi Titilayo Bisi Efua Ama Mariama Oluchi Simisola Zainabu'),
    family: w('Adeyemi Okafor Balogun Okonkwo Mensah Diallo Traoré Nwosu Eze Olawale Adebisi Chukwu Asante Boateng Keita Cissé Obi Ogunleye Owusu Sow'),
    place: [w('A I O Aba Iba Oyo Eko Ku Ta Ba Ka Oga Osho Ile Ife Aku Ondo Ogbo Ila Abe'), w('ba ko mo da ke ro'), w('dan gbo kuta sha fe re mosho kiti ro ma ja ko le si')],
    climate: [0, 0.2, 0.6, 1],
  },
  {
    key: 'banto', label: 'Banto',
    male: w('Juma Baraka Jabari Hamisi Mwangi Otieno Kamau Simba Tendai Themba Sipho Thabo Mandla Bongani Kagiso Tau Jelani Kito Zuberi Chidi'),
    female: w('Amani Neema Zawadi Imani Makena Wanjiru Akinyi Nia Zola Thandiwe Nomsa Lindiwe Busisiwe Ayana Halima Subira Rehema Furaha Asha Pendo'),
    family: w('Mwangi Otieno Kamau Odhiambo Njoroge Mutua Ndlovu Dlamini Nkosi Khumalo Mokoena Moyo Banda Phiri Tembo Mbeki Zulu Chanda Kimani Wafula'),
    place: [w('Mo Da Ki Na Lu Ka Ma Bu Zi Ha Do Aru Tan Mwa Lilo Bula Mapu Ga Nde Mba'), w('ro sa ka ngwe la mba ba'), w('ba sha li bi ru sa ka ngo nza ya to wayo ne re')],
    climate: [0, 0.3, 0.6, 1],
  },
  {
    key: 'andino', label: 'Ameríndia',
    male: w('Cuauhtémoc Tenoch Itzcoatl Ahuizotl Tlaloc Xochipilli Nezahual Yaotl Coyotl Atahualpa Manco Tupac Huascar Pachacuti Sinchi Amaru Wayra Rumi Inti Kunturi'),
    female: w('Xochitl Citlali Izel Nayeli Tonantzin Yaretzi Zyanya Ameyalli Itzel Metztli Killa Sisa Chaska Illari Nina Urpi Qori Suyana Wayta Tika'),
    family: w('Quispe Mamani Condori Huanca Yupanqui Titu Cusi Chimal Tecpatl Xiuhcoatl Ocelotl Tochtli Cipactli Atl Calli Ollin Poma Apaza Ccori Huaman'),
    place: [w('Cu Te Tla Xo Oax Chi Maz Tul Po Aya Caja Huan Macchu Pisa Olla Qui Tiwa Copa Chan Pacha'), w('no ca chi la hua ma'), w('zco titlan tepec pan cán calco marca bamba cucho nacu tambo pata llacta co')],
    climate: [0.3, 0.7, 0.6, 1],
  },
  {
    key: 'polinesio', label: 'Polinésia',
    male: w('Kai Keanu Makoa Kale Mana Tane Maui Rangi Tama Manu Ioane Sione Tevita Kalani Nohea Keoni Ariki Hemi Wiremu Tui'),
    female: w('Leilani Moana Kalea Noelani Mahina Anela Hina Aroha Mere Kiri Lani Malia Sina Tiare Vai Alana Kailani Nani Pua Ulani'),
    family: w('Kealoha Kahale Kamaka Kalama Mahoe Nakoa Tuilagi Faleolo Taufa Havili Parata Ngata Tamihana Whaanga Fonoti Leota Matagi Seumalo Tupou Vaifale'),
    place: [w('Hono Kai Wai La Mau Hi Ka Papa Raro Tonga Nuku Ao Pago Ha Mo Ta Vava Rapa Tu Whanga'), w('lu ki a no ta pu'), w('lulu lua kiki hina nui lo ua pele tonga alofa rei roa nui tea')],
    climate: [0, 0.3, 0.1, 1],
  },
  {
    key: 'helenico', label: 'Helênica',
    male: w('Alexandros Nikolaos Georgios Dimitrios Konstantinos Petros Andreas Stavros Leonidas Theodoros Ioannis Christos Markos Pavlos Stefanos Vasilis Yannis Kostas Spyros Aris'),
    female: w('Eleni Maria Sofia Katerina Anna Ioanna Dimitra Athina Zoe Irini Daphne Kalliope Melina Xenia Thalia Ariadne Chloe Phoebe Danae Elpida'),
    family: w('Papadopoulos Georgiou Nikolaidis Konstantinou Dimitriou Ioannou Christodoulou Vasiliou Angelopoulos Karamanlis Makris Stavrou Economou Pappas Kyriakou Alexiou Mavros Lambros Petridis Zervas'),
    place: [w('Athe Spar Kori The Argo Del Olym Myke Thessa Hera Rho Kno Mile Ephe Pat Lar Vol Chal Naf Kala'), w('lo ni mo da ri'), w('nai ta nthos bai los phi pia nai niki kleio dos ssos tos sa')],
    climate: [0.1, 1, 0.7, 0.3],
  },
  {
    key: 'turquico', label: 'Túrquica',
    male: w('Mehmet Mustafa Ahmet Ali Hasan Murat Emre Burak Kemal Orhan Selim Tarkan Yusuf Cem Deniz Erdem Hakan Kaan Serkan Volkan'),
    female: w('Ayşe Fatma Emine Zeynep Elif Meryem Selin Derya Esra Gül Hülya Leyla Merve Nur Özge Pınar Sevgi Tuba Yasemin Aylin'),
    family: w('Yılmaz Kaya Demir Çelik Şahin Yıldız Yıldırım Öztürk Aydın Özdemir Arslan Doğan Kılıç Aslan Çetin Kara Koç Kurt Özkan Şimşek'),
    place: [w('An Is Bur Kon Ada Trab Erz Sam Kay Mal Div Ala Bod Esk Gaz Urf Van Sin Tok Kar'), w('ka ta ra ma'), w('ra bul sa ya na zon rum sun seri tya kir şehir tepe köy')],
    climate: [0.6, 0.8, 0.9, 0],
  },
];

/** Picks a naming style suited to the climate where a people first appears. */
export function pickStyle(rng: Rng, tMean: number, precip: number, exclude: Set<number>): number {
  const zone = tMean < 3 ? 0 : precip < 320 ? 2 : tMean > 20 ? 3 : 1;
  const weights = NAME_STYLES.map((s, i) => (exclude.has(i) ? 0.02 : 0.05) + (exclude.has(i) ? 0.1 : 1) * s.climate[zone]);
  const i = rng.weighted(weights);
  return i < 0 ? 0 : i;
}

/** Coins a place name in the sound of a style. */
export function makePlaceName(style: NameStyle, rng: Rng): string {
  const [a, b, c] = style.place;
  let s = rng.pick(a);
  if (b.length > 0 && b[0] !== '' && rng.chance(0.4)) s += rng.pick(b);
  s += rng.pick(c);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Family name as borne by a person of the given sex. */
export function familyNameFor(style: NameStyle, index: number, female: boolean): string {
  const base = style.family[index % style.family.length];
  if (female && style.slavicFeminine && /(ov|ev|in)$/.test(base)) return base + 'a';
  return base;
}

export function givenNameFor(style: NameStyle, index: number, female: boolean): string {
  const list = female ? style.female : style.male;
  return list[index % list.length];
}

export function composeName(style: NameStyle, given: number, family: number, female: boolean): string {
  const g = givenNameFor(style, given, female);
  const f = familyNameFor(style, family, female);
  return style.familyFirst ? `${f} ${g}` : `${g} ${f}`;
}
