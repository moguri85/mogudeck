'use strict';
// Lista oficial de Game Changers de Commander por categoría (actualización de Wizards del 14 de diciembre de 2026).
// Es la referencia: Scryfall y Commander Spellbook pueden tardar en actualizarse. Si Wizards añade cartas nuevas,
// llegan solas por Scryfall; las que quita se filtran con REMOVED aunque las fuentes aún las marquen.
const AT = '2026-12-14';
const CATS = {
  fast: { label: 'Maná rápido permanente', cards: ['Ancient Tomb', 'Chrome Mox', "Gaea's Cradle", 'Gemstone Caverns', 'Grim Monolith', "Lion's Eye Diamond", 'Mana Vault', "Mishra's Workshop", 'Mox Amber', 'Mox Diamond', 'Mox Opal', "Serra's Sanctum"] },
  disruption: { label: 'Disrupción', cards: ['Aura Shards', 'Braids, Cabal Minion', 'Cyclonic Rift', 'Drannith Magistrate', 'Farewell', 'Fierce Guardianship', 'Force of Will', 'Glacial Chasm', 'Grand Arbiter Augustin IV', 'Humility', 'Narset, Parter of Veils', 'Notion Thief', 'Opposition Agent', 'Orcish Bowmasters', "Teferi's Protection", 'Tergrid, God of Fright', 'The Tabernacle at Pendrell Vale'] },
  tutors: { label: 'Tutores', cards: ['Crop Rotation', 'Demonic Consultation', 'Demonic Tutor', 'Enlightened Tutor', 'Entomb', 'Gamble', 'Gifts Ungiven', 'Imperial Seal', 'Intuition', 'Mystical Tutor', 'Natural Order', 'Survival of the Fittest', 'Tainted Pact', 'Vampiric Tutor', 'Worldly Tutor'] },
  advantage: { label: 'Ventaja de recursos', cards: ["Bolas's Citadel", 'Field of the Dead', 'Griselbrand', "Jeska's Will", 'Mana Drain', 'Necropotence', 'Rhystic Study', 'Seedborn Muse', 'Smothering Tithe', 'Sylvan Primordial', 'The One Ring'] },
  combo: { label: 'Piezas de combo', cards: ['Ad Nauseam', 'Displacer Kitten', "Thassa's Oracle", 'Underworld Breach'] },
};
// Ya no son Game Changers (diciembre de 2026) y cartas que han dejado de estar prohibidas
const REMOVED = ['Biorhythm', 'Coalition Victory', 'Consecrated Sphinx', 'Panoptic Mirror'];
// Entraron en diciembre de 2026 (con las reglas antiguas no cuentan)
const ADDED = ['Griselbrand', 'Sylvan Primordial', 'Entomb', 'Demonic Consultation', 'Tainted Pact', 'Displacer Kitten', 'Mana Drain', 'Mox Opal', 'Mox Amber', 'Gemstone Caverns'];
const UNBANNED = ['Griselbrand', 'Sylvan Primordial'];

const k = n => String(n || '').split(/\s*\/\/?\s*/)[0].trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const CAT = new Map();
for (const [c, v] of Object.entries(CATS)) for (const n of v.cards) CAT.set(k(n), c);
const OUT = new Set(REMOVED.map(k)), IN = new Set(ADDED.map(k)), LEGAL = new Set(UNBANNED.map(k));

// rules: 'new' (diciembre de 2026) o 'old' (octubre de 2025)
const isGC = (name, flag, rules = 'new') => rules === 'old'
  ? (OUT.has(k(name)) || ((!!flag || CAT.has(k(name))) && !IN.has(k(name))))
  : CAT.has(k(name)) || (!!flag && !OUT.has(k(name)));
const category = name => CAT.get(k(name)) || null;
const isFast = name => CAT.get(k(name)) === 'fast';
const unbanned = name => LEGAL.has(k(name));
const count = () => CAT.size;
module.exports = { AT, CATS, REMOVED, ADDED, UNBANNED, isGC, category, isFast, unbanned, count };
