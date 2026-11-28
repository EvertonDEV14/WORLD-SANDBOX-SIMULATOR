import { describe, expect, it } from 'vitest';
import { bootstrapEra } from '../src/sim/bootstrap';
import { DEFAULT_NAMING } from '../src/sim/naming';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/sim/Simulation';
import { Era } from '../src/sim/tech';
import { DEFAULT_WORLD_PARAMS, World } from '../src/world/World';
import { generateWorld } from '../src/world/gen/generate';

/** Naming modes: coined names, real countries and cities, and the player's own lists. */

function makeWorld(seed: number, names: Simulation['config']['names']): Simulation {
  const sim = new Simulation(new World(generateWorld({ ...DEFAULT_WORLD_PARAMS, seed, width: 512 })), { ...DEFAULT_SIM_CONFIG, rules: { ...DEFAULT_SIM_CONFIG.rules }, names });
  bootstrapEra(sim, Era.CONTEMPORARY);
  return sim;
}

const REAL_SAMPLE = /^(Portugal|Brasil|Espanha|México|Inglaterra|Estados Unidos|Alemanha|Áustria|Rússia|Polônia|Suécia|Noruega|Egito|Marrocos|Irã|Índia|China|Japão|Coreia do Sul|Nigéria|Gana|Quênia|Peru|Bolívia|Samoa|Grécia|Turquia|Argentina|Colômbia|Chile|Canadá|Austrália|Suíça|Ucrânia|Dinamarca|Finlândia|Arábia Saudita|Iraque|Síria|Afeganistão|Bangladesh|Nepal|Taiwan|Singapura|Tanzânia|Congo|Equador|Tonga|Chipre|Azerbaijão|Cazaquistão|Angola|Moçambique|Venezuela|Uruguai|Escócia|Irlanda|Países Baixos|Bélgica|Tchéquia|Sérvia|Croácia|Bulgária|Islândia|Argélia|Tunísia|Jordânia|Sri Lanka|Paquistão|Mongólia|Coreia do Norte|Benin|Senegal|Costa do Marfim|Mali|Uganda|Zâmbia|Zimbábue|África do Sul|Ruanda|Guatemala|Paraguai|Taiti|Havaí|Fiji|Uzbequistão|Turcomenistão|Quirguistão|Nova Zelândia|Luxemburgo|Eslováquia|Tajiquistão|Cabo Verde)$/;

describe('nomes', () => {
  it('modo real: países e cidades com nomes do mundo real', () => {
    const sim = makeWorld(1201, { ...DEFAULT_NAMING, mode: 'real' });
    const states = sim.polities.filter((p) => p.alive && p.stage >= 3);
    expect(states.length).toBeGreaterThan(0);
    expect(states.filter((p) => REAL_SAMPLE.test(p.name)).length).toBeGreaterThanOrEqual(Math.ceil(states.length * 0.8));
    // No two living cities share a name.
    const names = sim.settlements.filter((s) => s && s.alive).map((s) => s!.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('lista do jogador: cidades, países e líderes recebem os nomes digitados', () => {
    const lists = { countries: ['Terra Alta', 'Reino do Sol'], cities: ['Aurora', 'Northeim', 'Valéria', 'Portus'], leaders: ['Helena Prado'], companies: ['Companhia Estrela'], clubs: ['Atlético Aurora'] };
    const sim = makeWorld(1202, { mode: 'list', lists });
    const cityNames = new Set(sim.settlements.filter((s) => s && s.alive).map((s) => s!.name));
    for (const n of lists.cities) expect(cityNames.has(n)).toBe(true);
    const countries = sim.polities.map((p) => p.name);
    expect(countries).toContain('Terra Alta');
    expect([...sim.customNames.values()]).toContain('Helena Prado');
  });

  it('modo aleatório continua criando nomes próprios do mundo', () => {
    const sim = makeWorld(1203, { ...DEFAULT_NAMING });
    expect(sim.namesUsed.length).toBe(0);
  });
});
