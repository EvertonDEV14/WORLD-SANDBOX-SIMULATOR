import { clamp01 } from '../core/math';
import { DAYS_PER_YEAR } from './Clock';
import { SECTORS } from './companies';
import { Gov, isAutocracy, isDemocracy, polityDisplayName, type Polity } from './country';
import { independenceWar } from './diplomacy';
import { strike } from './disasters';
import { PFlag } from './People';
import { capitalOf, changeGovernment, countryEra, countryPopulation, rulerSlot, succession } from './politics';
import { provinceIndependence } from './provinces';
import type { Simulation } from './Simulation';
import type { Settlement } from './Settlement';
import { Tech } from './tech';
import { Death, Job } from './types';

/**
 * Spontaneous events. None of them is decoration: protests raise unrest, revolutions change
 * regimes, secessions redraw borders, assassinations force successions, accidents kill real
 * people and hurt the companies involved, scandals cost governments their approval.
 */

function biggestCity(sim: Simulation, p: Polity): Settlement | null {
  let best: Settlement | null = null;
  for (const id of p.settlements) {
    const s = sim.settlements[id];
    if (s && s.alive && s.occupiedBy < 0 && (!best || s.population() > best.population())) best = s;
  }
  return best;
}

function randomCity(sim: Simulation, p: Polity, minPop = 0): Settlement | null {
  const list = p.settlements.map((id) => sim.settlements[id]).filter((s): s is Settlement => !!s && s.alive && s.occupiedBy < 0 && s.population() >= minPop);
  if (list.length === 0) return null;
  const k = sim.rng.weighted(list.map((s) => Math.sqrt(s.population())));
  return k >= 0 ? list[k] : null;
}

/** Monthly roll of political and social events for every state. */
export function crisesMonthly(sim: Simulation): void {
  const rules = sim.config.rules;
  for (const p of sim.polities) {
    if (!p.alive || p.stage < 3) continue;
    const cap = capitalOf(sim, p);
    if (!cap) continue;
    const era = countryEra(sim, p);
    // ── protests and revolts ──
    if (rules.revolts && p.unrest > 0.5 && sim.rng.chance(0.04 + p.unrest * 0.06)) {
      const city = randomCity(sim, p, 2000) ?? cap;
      const why = p.eco.unemployment > 0.12 ? 'o desemprego' : p.eco.inflation > 0.15 ? 'a alta dos preços' : p.eco.crisis > 0 ? 'a crise econômica' : sim.warStatus(p.id) < 0 ? 'a guerra' : 'o governo';
      sim.events.news(sim.day, 'revolt', `Milhares protestam em ${city.name} contra ${why}. A aprovação do governo de ${p.name} está em ${Math.round(p.approval * 100)}%.`, city.x, city.y, 1, {
        country: p.id,
        settlement: city.id,
        headline: `Protestos em ${city.name}`,
      });
      p.approval = Math.max(0.02, p.approval - 0.02);
      if (p.unrest > 0.72 && sim.rng.chance(0.25)) revolt(sim, p, cap);
    }
    // Provinces far from the capital, of another culture or simply fed up may secede.
    if (rules.revolts && p.provinces.length >= 2 && sim.rng.chance(0.01)) {
      for (const prId of p.provinces) {
        const pr = sim.provinces[prId];
        if (!pr || !pr.alive || pr.capital === p.capital) continue;
        const pc = sim.settlements[pr.capital];
        if (!pc) continue;
        const otherCulture = pc.culture !== p.culture ? 0.3 : 0;
        const far = clamp01(sim.world.dist(pc.x, pc.y, cap.x, cap.y) / 400) * 0.25;
        pr.unrest = clamp01(pr.unrest * 0.8 + 0.2 * (p.unrest + otherCulture + far + (p.gov === Gov.DICTATORSHIP ? 0.1 : 0)));
        if (pr.unrest > 0.62 && sim.rng.chance(0.3)) {
          const np = provinceIndependence(sim, pr, otherCulture > 0 ? 'nacionalismo de seu povo' : 'insatisfação com o governo central');
          if (np) independenceWar(sim, p, np);
          break;
        }
      }
    }
    if (!rules.randomEvents) continue;
    const pop = countryPopulation(sim, p);
    // ── scandals ──
    if (isDemocracy(p.gov) && sim.rng.chance(0.004)) {
      const r = rulerSlot(sim, p);
      const name = r >= 0 ? sim.personName(r) : 'o governo';
      p.approval = Math.max(0.02, p.approval - 0.1);
      sim.events.news(sim.day, 'law', `Escândalo de corrupção atinge o governo de ${name} em ${p.name}; a aprovação despenca.`, cap.x, cap.y, 1, { country: p.id, headline: `Escândalo de corrupção em ${p.name}` });
      if (p.approval < 0.15 && r >= 0 && p.gov === Gov.PRES_REPUBLIC && sim.rng.chance(0.4)) {
        const uid = p.ruler;
        sim.events.news(sim.day, 'law', `O parlamento de ${p.name} aprova o impeachment de ${name}.`, cap.x, cap.y, 2, { country: p.id, headline: `${name} sofre impeachment` });
        sim.people.flags[r] &= ~PFlag.RULER;
        p.ruler = 0;
        succession(sim, p, uid, 'afastado por impeachment');
      }
    }
    // ── assassinations ──
    const war = sim.warStatus(p.id) !== 0;
    if (sim.rng.chance(0.0003 * (1 + 4 * p.unrest + (war ? 2 : 0)))) {
      const r = rulerSlot(sim, p);
      if (r >= 0) {
        const name = sim.personName(r);
        const uid = sim.people.uid[r];
        sim.events.news(sim.day, 'crime', `${name}, líder de ${polityDisplayName(p)}, é assassinado em ${cap.name}. O país entra em luto.`, cap.x, cap.y, 3, {
          country: p.id,
          person: uid,
          headline: `Líder de ${p.name} é assassinado`,
        });
        sim.killPerson(r, Death.ASSASSINATION);
        p.unrest = Math.min(1, p.unrest + 0.15);
      }
    }
    // ── attacks ──
    if (era >= 9 && sim.rng.chance(0.0002 * (1 + 6 * p.unrest + (war ? 3 : 0)))) {
      const city = randomCity(sim, p, 50000);
      if (city) {
        const before = city.population();
        strike(sim, city, Math.min(0.001, 30 / before), Death.ATTACK);
        const dead = Math.round(5 + sim.rng.float() * 60);
        sim.events.news(sim.day, 'crime', `Atentado em ${city.name} deixa ${dead} mortos. O governo de ${p.name} decreta luto oficial e reforça a segurança.`, city.x, city.y, 2, {
          country: p.id,
          settlement: city.id,
          headline: `Atentado em ${city.name}`,
        });
        p.policy.spend[3] = Math.min(0.4, p.policy.spend[3] + 0.03);
      }
    }
    // ── accidents ──
    if (era >= 9 && sim.rng.chance(0.003)) accident(sim, p, era);
    void pop;
  }
}

function revolt(sim: Simulation, p: Polity, cap: Settlement): void {
  if (isAutocracy(p.gov)) {
    // Revolution: the regime falls if the army does not crush it.
    const crushed = p.policy.spend[4] > 0.25 && sim.rng.chance(0.5);
    if (crushed) {
      strike(sim, cap, 0.002, Death.WAR);
      sim.events.news(sim.day, 'revolt', `O exército de ${p.name} reprime com violência uma revolta popular em ${cap.name}.`, cap.x, cap.y, 2, { country: p.id, headline: `Revolta reprimida em ${p.name}` });
      p.unrest *= 0.7;
      return;
    }
    const knowsDemocracy = cap.tech[Tech.DEMOCRACY] === 1;
    changeGovernment(sim, p, knowsDemocracy ? Gov.PRES_REPUBLIC : p.gov === Gov.MONARCHY ? Gov.DICTATORSHIP : Gov.MONARCHY, 'revolução popular');
  } else if (isDemocracy(p.gov) && p.approval < 0.2 && sim.rng.chance(0.3)) {
    changeGovernment(sim, p, Gov.JUNTA, 'golpe militar');
  } else if (isDemocracy(p.gov) && p.nextElection - sim.day > 180) {
    p.nextElection = sim.day + 90;
    sim.events.news(sim.day, 'election', `Sob pressão das ruas, o governo de ${p.name} antecipa as eleições.`, cap.x, cap.y, 2, { country: p.id, headline: `${p.name} terá eleições antecipadas` });
  }
}

function accident(sim: Simulation, p: Polity, era: number): void {
  const city = randomCity(sim, p, 20000);
  if (!city) return;
  const kinds: { text: (c: Settlement, n: number, firm: string) => string; head: string; need: number }[] = [
    { text: (c, n, f) => `Explosão em uma fábrica${f} em ${c.name} deixa ${n} mortos.`, head: 'Explosão em fábrica', need: Tech.INDUSTRY },
    { text: (c, n, f) => `Desabamento em mina${f} perto de ${c.name} soterra ${n} mineiros.`, head: 'Tragédia em mina', need: Tech.STEAM },
    { text: (c, n) => `Descarrilamento de trem perto de ${c.name} deixa ${n} mortos.`, head: 'Acidente ferroviário', need: Tech.RAILWAY },
    { text: (c, n, f) => `Queda de avião${f} ao decolar de ${c.name} mata ${n} pessoas.`, head: 'Queda de avião', need: Tech.AVIATION },
    { text: (c, n) => `Incêndio em edifício de ${c.name} deixa ${n} vítimas.`, head: 'Incêndio em edifício', need: Tech.SKYSCRAPERS },
  ];
  const options = kinds.filter((k) => city.tech[k.need]);
  if (options.length === 0) return;
  const k = sim.rng.pick(options);
  const firms = sim.companies.filter((c) => c.alive && c.hq === city.id);
  const firm = firms.length > 0 ? sim.rng.pick(firms) : null;
  const n = 4 + sim.rng.int(era >= 10 ? 160 : 40);
  strike(sim, city, Math.min(0.0005, n / Math.max(1, city.population())), Death.ACCIDENT);
  if (firm) {
    firm.quality = Math.max(0.4, firm.quality * 0.95);
    firm.cash -= firm.revenue * 0.02;
  }
  const firmText = firm ? ` da ${firm.name}` : '';
  sim.events.news(sim.day, 'disaster', k.text(city, n, firmText), city.x, city.y, n > 50 ? 2 : 1, {
    country: p.id,
    settlement: city.id,
    company: firm ? firm.id : -1,
    headline: `${k.head} em ${city.name}`,
  });
}

/** Yearly world events: oil shocks, sports, obituaries of the great. */
export function worldEventsYearly(sim: Simulation): void {
  const rules = sim.config.rules;
  const modern = sim.polities.filter((p) => p.alive && p.stage >= 3 && countryEra(sim, p) >= 10);
  if (rules.randomEvents && modern.length >= 3 && sim.oilShock === 0 && sim.rng.chance(0.03)) {
    sim.oilShock = 12;
    const p = sim.rng.pick(modern);
    const cap = capitalOf(sim, p);
    sim.events.news(sim.day, 'economy', 'Choque do petróleo: o preço do barril dispara e a inflação sobe nos países importadores.', cap ? cap.x : 0, cap ? cap.y : 0, 2, { headline: 'Choque do petróleo abala a economia mundial' });
  }
  // Sport: a world football cup and olympic games every four years.
  const year = Math.floor(sim.day / DAYS_PER_YEAR) + 1;
  const sporting = sim.polities.filter((p) => p.alive && p.stage >= 3 && countryEra(sim, p) >= 9);
  if (sporting.length >= 6) {
    if (year % 4 === 2) worldCup(sim, sporting, year);
    if (year % 4 === 0) olympics(sim, sporting, year);
  }
}

function worldCup(sim: Simulation, teams: Polity[], year: number): void {
  const host = sim.rng.pick(teams.filter((p) => p.eco.gdpPc > 3000).concat(teams.slice(0, 1)));
  const city = biggestCity(sim, host);
  const strength = teams.map((p) => Math.pow(countryPopulation(sim, p), 0.25) * (0.5 + p.eco.dev) * (p === host ? 1.4 : 1) * (0.5 + sim.rng.float()));
  const order = teams.map((_, i) => i).sort((a, b) => strength[b] - strength[a]);
  const champ = teams[order[0]];
  const runner = teams[order[1]];
  const goals = [1 + sim.rng.int(3), sim.rng.int(2)];
  sim.sports.push({ year, kind: 'Copa do Mundo', host: host.id, winner: champ.id, second: runner.id });
  const prev = sim.sports.filter((s) => s.kind === 'Copa do Mundo' && s.winner === champ.id).length;
  sim.events.news(sim.day, 'sport', `${champ.name} vence ${runner.name} por ${goals[0]} a ${goals[1]} na final em ${city ? city.name : host.name} e conquista a Copa do Mundo do ano ${year}${prev > 1 ? ` — seu ${prev}º título` : ''}.`, city ? city.x : 0, city ? city.y : 0, 2, {
    country: champ.id,
    headline: `${champ.name} é campeão da Copa do Mundo`,
  });
}

function olympics(sim: Simulation, teams: Polity[], year: number): void {
  const host = sim.rng.pick(teams.filter((p) => p.eco.gdpPc > 5000).concat(teams.slice(0, 1)));
  const city = biggestCity(sim, host);
  const score = teams.map((p) => Math.pow(countryPopulation(sim, p), 0.3) * Math.pow(Math.max(500, p.eco.gdpPc), 0.5) * (p === host ? 1.3 : 1) * (0.7 + sim.rng.float() * 0.6));
  const order = teams.map((_, i) => i).sort((a, b) => score[b] - score[a]);
  const top = teams[order[0]];
  sim.sports.push({ year, kind: 'Olimpíadas', host: host.id, winner: top.id, second: teams[order[1]].id });
  sim.events.news(sim.day, 'sport', `Olimpíadas de ${city ? city.name : host.name} ${year}: ${top.name} lidera o quadro de medalhas, seguido por ${teams[order[1]].name} e ${teams[order[2]]?.name ?? '—'}.`, city ? city.x : 0, city ? city.y : 0, 1, {
    country: top.id,
    headline: `${top.name} lidera as Olimpíadas de ${city ? city.name : host.name}`,
  });
}

/** Obituary of a notable person (called when one dies). */
export function obituary(sim: Simulation, slot: number, cause: number, causeName: string): void {
  const people = sim.people;
  if ((people.flags[slot] & PFlag.NOTABLE) === 0) return;
  const s = sim.settlements[people.settlement[slot]];
  if (!s) return;
  const age = Math.floor((sim.day - people.birthDay[slot]) / DAYS_PER_YEAR);
  const name = sim.personName(slot);
  const uid = people.uid[slot];
  const p = sim.polities[s.polity];
  let role = '';
  const company = sim.companies.find((c) => c.founder === uid && c.alive);
  if (company && company.revenue > 1e8) role = `fundador${people.sex[slot] === 1 ? '' : 'a'} da ${company.name}`;
  else if (p && p.ruler === uid) role = '';
  else if (sim.rulersPast.has(uid)) role = `ex-governante de ${sim.polities[sim.rulersPast.get(uid) as number]?.name ?? ''}`;
  else if (people.job[slot] === Job.SCIENTIST || people.job[slot] === Job.SCHOLAR) role = 'cientista';
  if (!role || cause === Death.ASSASSINATION) return;
  sim.events.news(sim.day, 'death', `Morre ${name}, ${role}, aos ${age} anos (${causeName}).`, s.x, s.y, company && company.revenue > 5e9 ? 2 : 1, {
    person: uid,
    country: s.polity,
    company: company ? company.id : -1,
    headline: `Morre ${name}`,
  });
  void SECTORS;
}
