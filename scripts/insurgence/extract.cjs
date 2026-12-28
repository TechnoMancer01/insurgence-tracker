#!/usr/bin/env node
// Extracts Pokemon Insurgence game data and assets into the formats used by
// the tracker. Usage:
//   node scripts/insurgence/extract.cjs [--game "C:\Program Files\Pokemon Insurgence"] [--no-assets]
const fs = require('fs')
const path = require('path')
const { PNG } = require('pngjs')

const { loadGameData } = require('./lib/gamedata.cjs')

const ROOT = path.resolve(__dirname, '../..')
const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : fallback
}

const GAME_DIR = arg('--game', process.env.INSURGENCE_DIR || 'C:/Program Files/Pokemon Insurgence')
const COPY_ASSETS = !args.includes('--no-assets')

const GAME_KEY = 'insurgence'
const DIFFICULTIES = { '': 'normal', _easy: 'easy', _hard: 'hard' }

const OUT = {
  data: path.join(ROOT, 'src/lib/data/insurgence'),
  league: path.join(ROOT, 'static/api/league'),
  assets: path.join(ROOT, 'static/insurgence'),
  pokemonCss: path.join(ROOT, 'src/routes/assets/[resource].css/_pokemon-insurgence.css'),
  itemsCss: path.join(ROOT, 'src/lib/assets/items.css')
}

const NATURES = [
  'hardy', 'lonely', 'brave', 'adamant', 'naughty', 'bold', 'docile', 'relaxed',
  'impish', 'lax', 'timid', 'hasty', 'serious', 'jolly', 'naive', 'modest', 'mild',
  'quiet', 'bashful', 'rash', 'calm', 'gentle', 'sassy', 'careful', 'quirky'
]

const ICON_SIZE = 40

// ------------------------------------------------------------------ helpers
const slug = (s) =>
  s
    .replace(/♀/g, '-f')
    .replace(/♂/g, '-m')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const pad3 = (n) => String(n).padStart(3, '0')
const writeJson = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data))
}
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0)
const sameStats = (a, b) => Object.keys(a).every((k) => a[k] === b[k])
const lower = (t) => t.toLowerCase()

// ------------------------------------------------------------------ load
const archivePath = path.join(GAME_DIR, 'Game.rgssad')
if (!fs.existsSync(archivePath)) {
  console.error(`Could not find ${archivePath}. Pass --game <Pokemon Insurgence folder>.`)
  process.exit(1)
}
console.log(`Reading ${archivePath}`)
const G = loadGameData(archivePath)
if (G.forms.errors.length) console.warn('Form script warnings:\n  ' + G.forms.errors.join('\n  '))

const story = JSON.parse(fs.readFileSync(path.join(__dirname, 'story.json'), 'utf8'))

// The tracker's existing Pokemon list, used so regular species keep their usual aliases
const basePokemon = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/routes/api/pokemon.json/_pokemon.json'), 'utf8')
)
const canonical = {}
for (const p of basePokemon)
  if (p.alias === p.sprite && p.imgId < 10000 && !canonical[p.imgId]) canonical[p.imgId] = p

// ------------------------------------------------------------------ pokemon
const entries = [] // pokemon list served to the app
const byAlias = {}
const speciesAlias = {} // species id -> base alias
const formAlias = {} // `${id}:${form}` -> alias

const deltaBase = (internal) => {
  const m = /^DELTA([A-Z]+?)(\d*)$/.exec(internal)
  if (!m) return null
  const baseId = Object.values(G.species).find((s) => s.internal === m[1])?.id
  return baseId ? { baseId, suffix: m[2] } : null
}

const unique = (alias) => {
  let a = alias
  let i = 2
  while (byAlias[a]) a = `${alias}-${i++}`
  return a
}

for (const s of Object.values(G.species)) {
  const delta = deltaBase(s.internal)
  let alias, label
  if (delta) {
    const base = canonical[delta.baseId]
    alias = `delta-${base ? base.alias : slug(s.name)}${delta.suffix ? '-' + delta.suffix : ''}`
    label = `Delta ${s.name}${delta.suffix ? ` (${delta.suffix})` : ''}`
  } else if (s.id <= 721 && canonical[s.id]) {
    alias = canonical[s.id].alias
    label = canonical[s.id].name
  } else {
    alias = slug(s.name)
    label = s.name
  }
  alias = unique(alias)
  speciesAlias[s.id] = alias

  const entry = {
    name: label,
    label,
    alias,
    sprite: alias,
    imgUrl: `/insurgence/sprites/${alias}`,
    num: s.id,
    types: s.types.map(lower),
    baseStats: s.baseStats,
    total: sum(s.baseStats),
    evos: [],
    evoline: alias,
    _id: s.id,
    _form: 0
  }
  entries.push(entry)
  byAlias[alias] = entry
}

// Forms that change stats or typing (Megas, Armored, Primal, Rotom, ...)
for (const [id, forms] of Object.entries(G.forms.byId)) {
  const base = byAlias[speciesAlias[id]]
  if (!base) continue
  for (const f of forms) {
    if (!f) continue
    const stats = f.baseStats || base.baseStats
    const types = f.types.map(lower)
    if (sameStats(stats, base.baseStats) && types.join() === base.types.join()) continue

    const baseWords = new Set(slug(G.species[id].name).split('-'))
    const own = new Set(base.alias.split('-'))
    const extra = slug(f.name || `form-${f.form}`)
      .split('-')
      .filter((w) => w && !baseWords.has(w) && !own.has(w))
    const alias = unique(extra.length ? `${base.alias}-${extra.join('-')}` : `${base.alias}-${f.form}`)
    const speciesName = G.species[id].name
    const label = !f.name
      ? `${base.label} (Form ${f.form})`
      : f.name.includes(base.label)
      ? f.name
      : f.name.toLowerCase().includes(speciesName.toLowerCase())
      ? f.name.replace(speciesName, base.label)
      : `${base.label} (${f.name})`

    const entry = {
      ...base,
      name: label,
      label,
      alias,
      sprite: alias,
      imgUrl: `/insurgence/sprites/${alias}`,
      types,
      baseStats: stats,
      total: sum(stats),
      evos: [],
      _form: f.form,
      _ability: f.ability
    }
    formAlias[`${id}:${f.form}`] = alias
    entries.push(entry)
    byAlias[alias] = entry
  }
}

// Evolution lines
const rootOf = (id) => {
  let cur = id
  const seen = new Set()
  while (G.species[cur]?.prevo && !seen.has(cur)) {
    seen.add(cur)
    cur = G.species[cur].prevo
  }
  return cur
}
for (const e of entries) {
  const s = G.species[e._id]
  const root = speciesAlias[rootOf(e._id)] || e.alias
  e.evoline = root
  if (e._form === 0) {
    e.evos = s.evos.map((id) => speciesAlias[id]).filter(Boolean)
    for (const [key, alias] of Object.entries(formAlias))
      if (key.startsWith(`${e._id}:`)) e.evos.push(alias)
  }
}

const aliasFor = (speciesId, form = 0) =>
  formAlias[`${speciesId}:${form}`] || speciesAlias[speciesId]

// ------------------------------------------------------------------ routes
const mapsByName = {}
for (const m of Object.values(G.maps)) (mapsByName[m.name] = mapsByName[m.name] || []).push(m.id)

const statics = G.staticEncounters()
const METHOD_ORDER = ['Land', 'LandMorning', 'LandDay', 'LandNight', 'Cave', 'HeadbuttLow',
  'HeadbuttHigh', 'RockSmash', 'Water', 'OldRod', 'GoodRod', 'SuperRod', 'BugContest']

const routeNames = new Set(
  story.entries.filter((e) => e.route).flatMap((e) => [e.route, ...(e.maps || [])])
)
// Find the story location a map belongs to by walking up its parents
const locationOf = (mapId) => {
  let cur = G.maps[mapId]
  const seen = new Set()
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    if (routeNames.has(cur.name)) return cur.name
    cur = G.maps[cur.parent]
  }
  return null
}

const staticsByLocation = {}
for (const s of statics) {
  const loc = locationOf(s.map)
  if (!loc) continue
  ;(staticsByLocation[loc] = staticsByLocation[loc] || []).push(s)
}

// Gift/static Pokemon are only listed when they are obtainable around that
// point of the story, which filters out post-game legendaries hidden in
// sub-maps of early locations
const STATIC_LEVEL_MARGIN = 10
const encountersFor = (names, levelCap) => {
  const wild = {}
  for (const name of names)
    for (const mapId of mapsByName[name] || [])
      for (const e of G.encounters[mapId] || []) {
        const alias = aliasFor(e.species)
        if (!alias) continue
        const key = alias
        const rank = METHOD_ORDER.indexOf(e.method)
        const cur = wild[key] || { alias, rank, chance: 0 }
        cur.rank = Math.min(cur.rank, rank)
        cur.chance += e.chance
        wild[key] = cur
      }
  const list = Object.values(wild)
    .sort((a, b) => a.rank - b.rank || b.chance - a.chance)
    .map((w) => w.alias)

  for (const name of names)
    for (const s of staticsByLocation[name] || []) {
      if (s.level > levelCap + STATIC_LEVEL_MARGIN) continue
      const alias = aliasFor(s.species)
      if (alias && !list.includes(alias)) list.push(alias)
    }
  return list
}

const route = [{ type: 'route', name: 'Starter', encounters: story.starter }]
const bosses = []
const usedValues = new Set()
const missing = []

const findTrainer = (list, trainer, name, partyId) =>
  list.find((t) => t.typeInternal === trainer && t.name === name && t.partyId === partyId)

let levelCap = 10
for (const entry of story.entries) {
  if (entry.route) {
    const names = [entry.route, ...(entry.maps || [])]
    names.forEach((n) => !mapsByName[n] && missing.push(`location "${n}"`))
    const encounters = encountersFor(names, levelCap)
    if (!encounters.length) {
      console.warn(`No encounters found for ${entry.route}, skipping`)
      continue
    }
    route.push({ type: 'route', name: entry.route, encounters })
  } else if (entry.boss) {
    const [trainer, name, partyId] = entry.boss
    const normal = findTrainer(G.trainers.normal, trainer, name, partyId)
    if (normal) levelCap = Math.max(levelCap, ...normal.party.map((p) => p.level))
    let value = slug(`${name === '???' ? 'oracle' : name}`)
    let n = 1
    while (usedValues.has(value)) value = slug(`${name === '???' ? 'oracle' : name}-${++n}`)
    usedValues.add(value)
    bosses.push({ ...entry, trainer, name, partyId, value })
    route.push({
      type: 'gym',
      name: entry.location,
      value,
      group: entry.group,
      boss: name
    })
  }
}

// ------------------------------------------------------------------ league
const moveData = (id) => {
  const m = G.moves[id]
  if (!m) return null
  return {
    name: m.name,
    type: lower(m.type),
    damage_class: m.damage_class,
    ...(m.power > 1 ? { power: m.power } : {}),
    ...(m.effect ? { effect: m.effect } : {})
  }
}

// Default moveset: the last four moves learnt at or below the level
const defaultMoves = (speciesId, level) => {
  const learnt = []
  for (const [lvl, move] of G.species[speciesId].levelMoves || []) {
    if (lvl > level) break
    if (learnt.includes(move)) learnt.splice(learnt.indexOf(move), 1)
    learnt.push(move)
  }
  return learnt.slice(-4)
}

const abilityFor = (p, form) => {
  if (form?._ability) return G.ability(form._ability)
  const s = G.species[p.species]
  const list = [...s.abilities]
  if (p.abilityIndex != null) {
    const id = p.abilityIndex >= 2 ? s.hiddenAbility : list[p.abilityIndex] || list[0]
    return G.ability(id)
  }
  if (list.length === 1) return G.ability(list[0])
  const options = list.map((a) => G.ability(a))
  return {
    name: options.map((a) => a.name).join(' / '),
    effect: options.map((a) => `${a.name}: ${a.effect}`).join('\n')
  }
}

const heldItems = new Set()
const toLeaguePokemon = (p) => {
  const alias = aliasFor(p.species, p.form)
  const entry = byAlias[alias]
  const moveIds = p.moves.length ? p.moves : defaultMoves(p.species, p.level)
  const item = p.item ? G.items[p.item] : null
  if (item) heldItems.add(p.item)
  return {
    name: entry.label,
    level: String(p.level),
    moves: moveIds.map(moveData).filter(Boolean),
    ability: abilityFor(p, entry._form ? entry : null),
    ...(item
      ? { held: { name: item.name, sprite: slug(item.name), effect: item.effect } }
      : {}),
    ...(p.nature != null && NATURES[p.nature] ? { nature: NATURES[p.nature] } : {}),
    sprite: alias,
    icon: alias,
    imgUrl: entry.imgUrl,
    types: entry.types,
    stats: entry.baseStats
  }
}

const speciality = (team, group) => {
  if (group !== 'gym-leader' && group !== 'elite-four') return undefined
  const counts = {}
  for (const p of team) for (const t of p.types) counts[t] = (counts[t] || 0) + 1
  const [type, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] || []
  return count >= Math.ceil(team.length / 2) ? type : undefined
}

const variantOffset = (boss, starter) =>
  boss.variants ? story.starterVariants[starter] ?? 0 : 0

for (const [suffix, difficulty] of Object.entries(DIFFICULTIES)) {
  for (const starter of Object.keys(story.starterVariants)) {
    const league = {}
    for (const boss of bosses) {
      const partyId = boss.partyId + variantOffset(boss, starter)
      const trainer =
        (difficulty !== 'normal' &&
          findTrainer(G.trainers[difficulty], boss.trainer, boss.name, partyId)) ||
        findTrainer(G.trainers.normal, boss.trainer, boss.name, partyId)
      if (!trainer) {
        missing.push(`trainer ${boss.trainer} ${boss.name} #${partyId}`)
        continue
      }
      const pokemon = trainer.party.map(toLeaguePokemon)
      league[boss.value] = {
        name: boss.name === '???' ? 'Ancient Oracle' : boss.name,
        ...(speciality(pokemon, boss.group) ? { speciality: speciality(pokemon, boss.group) } : {}),
        ...(boss.double ? { doubleBattle: true } : {}),
        pokemon
      }
    }
    writeJson(path.join(OUT.league, `${GAME_KEY}${suffix}.${starter}.json`), league)
  }
}

// ------------------------------------------------------------------ write data
const pokemonList = entries.map(({ _id, _form, _ability, ...p }) => p)
writeJson(path.join(OUT.data, 'pokemon.json'), pokemonList)
writeJson(path.join(OUT.data, 'routes.json'), route)

// ------------------------------------------------------------------ assets
const graphics = path.join(GAME_DIR, 'Graphics')
const copy = (src, dest) => {
  if (!fs.existsSync(src)) return false
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.copyFileSync(src, dest)
  return true
}

const pokemonCss = [
  `/* Generated by scripts/insurgence/extract.cjs from the Pokemon Insurgence game files */`
]
const itemsCss = [`/* Generated by scripts/insurgence/extract.cjs from the Pokemon Insurgence game files */`]

if (COPY_ASSETS) {
  console.log('Copying sprites')
  let missingSprites = 0
  for (const e of entries) {
    const form = e._form ? `_${e._form}` : ''
    const id = pad3(e._id)
    const front = path.join(graphics, 'Battlers', `${id}${form}.png`)
    const frontBase = path.join(graphics, 'Battlers', `${id}.png`)
    const shiny = path.join(graphics, 'Battlers', `${id}s${form}.png`)
    const shinyBase = path.join(graphics, 'Battlers', `${id}s.png`)
    const icon = path.join(graphics, 'Icons', `icon${id}${form}.png`)
    const iconBase = path.join(graphics, 'Icons', `icon${id}.png`)

    if (!copy(front, path.join(OUT.assets, 'sprites', `${e.alias}.png`)) &&
        !copy(frontBase, path.join(OUT.assets, 'sprites', `${e.alias}.png`)))
      missingSprites++
    copy(shiny, path.join(OUT.assets, 'sprites/shiny', `${e.alias}.png`)) ||
      copy(shinyBase, path.join(OUT.assets, 'sprites/shiny', `${e.alias}.png`))
    copy(icon, path.join(OUT.assets, 'icons', `${e.alias}.png`)) ||
      copy(iconBase, path.join(OUT.assets, 'icons', `${e.alias}.png`))
  }
  if (missingSprites) console.warn(`${missingSprites} Pokemon have no battle sprite`)

  console.log('Copying item icons')
  const itemSlugs = new Set()
  for (const item of Object.values(G.items)) {
    if (!item.name) continue
    const s = slug(item.name)
    if (itemSlugs.has(s)) continue
    if (copy(path.join(graphics, 'Icons', `item${pad3(item.id)}.png`), path.join(OUT.assets, 'items', `${s}.png`)))
      itemSlugs.add(s)
  }
  for (const s of [...itemSlugs].sort())
    itemsCss.push(
      `.pkitem-${s}{display:inline-block;width:24px;height:24px;background:url(/insurgence/items/${s}.png) center/contain no-repeat;image-rendering:pixelated}`
    )

  console.log('Creating logo')
  const splash = path.join(graphics, 'Titles/splash0/splash-30 (dragged).png')
  if (fs.existsSync(splash)) {
    const src = PNG.sync.read(fs.readFileSync(splash))
    const [x0, y0, w, h] = [128, 200, 330, 150]
    const out = new PNG({ width: w, height: h })
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const si = ((y + y0) * src.width + x + x0) * 4
        const di = (y * w + x) * 4
        const [r, g, b] = [src.data[si], src.data[si + 1], src.data[si + 2]]
        out.data[di] = r
        out.data[di + 1] = g
        out.data[di + 2] = b
        // Drop the dark background behind the logo
        out.data[di + 3] = Math.max(r, g, b) < 40 ? 0 : 255
      }
    const buf = PNG.sync.write(out)
    for (const name of ['logo.png', 'logo@1.png', 'logo@2.png'])
      fs.writeFileSync(path.join(OUT.assets, name), buf)
  }
}

for (const e of entries)
  pokemonCss.push(
    `.pkm.pkm-${e.alias}{width:${ICON_SIZE}px!important;height:${ICON_SIZE}px!important;` +
      `background:url(/insurgence/icons/${e.alias}.png) 0 0/${ICON_SIZE * 2}px ${ICON_SIZE}px no-repeat!important;` +
      `image-rendering:pixelated}`
  )
fs.writeFileSync(OUT.pokemonCss, pokemonCss.join('\n') + '\n')
if (COPY_ASSETS) fs.writeFileSync(OUT.itemsCss, itemsCss.join('\n') + '\n')

// ------------------------------------------------------------------ report
const unresolved = [...new Set(missing)]
if (unresolved.length) console.warn('Not found in game data:\n  ' + unresolved.join('\n  '))
console.log(
  `Wrote ${pokemonList.length} Pokemon, ${route.filter((r) => r.type === 'route').length} locations, ` +
    `${bosses.length} boss battles x ${Object.keys(DIFFICULTIES).length} difficulties`
)
