// Loads Pokemon Essentials data (as shipped in Pokemon Insurgence) into plain JS structures
const zlib = require('zlib')
const { load } = require('@hyrious/marshal')
const { readArchive } = require('./rgssad.cjs')
const { evaluateForms } = require('./forms.cjs')

// MessageTypes from the game's PBIntl script
const MSG = {
  Species: 1,
  Items: 2,
  Entries: 3,
  Kinds: 4,
  Moves: 5,
  TrainerTypes: 7,
  ItemDescriptions: 11,
  MoveDescriptions: 12,
  Abilities: 13,
  AbilityDescs: 14,
  MapNames: 16,
  Types: 17,
  FormNames: 21
}

// Essentials stores base stats as HP, Atk, Def, Spe, SpA, SpD
const toStats = ([hp, atk, def, spe, spa, spd]) => ({
  hp,
  atk,
  def,
  spa,
  spd,
  spe
})

const ivar = (obj, name) => {
  if (!obj || typeof obj !== 'object') return undefined
  for (const s of Object.getOwnPropertySymbols(obj))
    if (s.description === '@' + name) return obj[s]
}

const parseConstants = (code) => {
  const byId = {}
  for (const [, name, id] of code.matchAll(/^\s*([A-Z][A-Za-z0-9_]*)=(\d+)\s*$/gm))
    if (byId[id] === undefined) byId[id] = name
  return byId
}

function loadGameData(archivePath) {
  const archive = readArchive(archivePath)
  const marshal = (name) => load(archive.read('Data/' + name), { string: 'utf8' })
  const binary = (name) => archive.read('Data/' + name)

  const messages = marshal('messages.dat')
  const msg = (type, id) => (messages[type] || [])[id] || ''

  const scripts = (name) =>
    load(archive.read('Data/' + name), { string: 'binary' }).map(
      ([, title, code]) => ({
        title: Buffer.from(title).toString('utf8'),
        code: zlib.inflateSync(Buffer.from(code)).toString('utf8')
      })
    )

  const constantScripts = Object.fromEntries(
    scripts('Constants.rxdata').map((s) => [s.title, s.code])
  )
  const consts = {
    species: parseConstants(constantScripts.PBSpecies),
    moves: parseConstants(constantScripts.PBMoves),
    items: parseConstants(constantScripts.PBItems),
    abilities: parseConstants(constantScripts.PBAbilities),
    types: parseConstants(constantScripts.PBTypes),
    trainers: parseConstants(constantScripts.PBTrainers)
  }
  const constIndex = (table) =>
    Object.fromEntries(Object.entries(table).map(([id, n]) => [n, +id]))
  const typeIds = constIndex(consts.types)
  const abilityIds = constIndex(consts.abilities)

  // ---------------------------------------------------------------- Types
  const typeNames = messages[MSG.Types]
  const [, , typeChart] = marshal('types.dat')
  const typeCount = typeNames.length

  // ---------------------------------------------------------------- Abilities
  const ability = (id) =>
    id ? { name: msg(MSG.Abilities, id), effect: msg(MSG.AbilityDescs, id) } : null

  // ---------------------------------------------------------------- Moves
  const moveData = binary('moves.dat')
  const moves = {}
  for (let id = 1; id * 14 + 14 <= moveData.length; id++) {
    const o = id * 14
    const name = msg(MSG.Moves, id)
    if (!name) continue
    moves[id] = {
      id,
      name,
      internal: consts.moves[id],
      power: moveData[o + 2],
      type: typeNames[moveData[o + 3]],
      damage_class: ['physical', 'special', 'status'][moveData[o + 4]],
      accuracy: moveData[o + 5],
      pp: moveData[o + 6],
      priority: moveData.readInt8(o + 10),
      effect: msg(MSG.MoveDescriptions, id)
    }
  }

  // ---------------------------------------------------------------- Items
  const items = {}
  for (const [id, internal] of Object.entries(consts.items)) {
    items[id] = {
      id: +id,
      internal,
      name: msg(MSG.Items, +id),
      effect: msg(MSG.ItemDescriptions, +id)
    }
  }

  // ---------------------------------------------------------------- Species
  const dex = binary('dexdata.dat')
  const speciesCount = dex.length / 76
  const species = {}
  for (let id = 1; id <= speciesCount; id++) {
    const o = (id - 1) * 76
    const name = msg(MSG.Species, id)
    if (!name || name === '????????' || name === 'MISSINGNO') continue
    const t1 = dex[o + 8]
    const t2 = dex[o + 9]
    species[id] = {
      id,
      name,
      internal: consts.species[id],
      types: [...new Set([typeNames[t1], typeNames[t2]])],
      baseStats: toStats([...dex.subarray(o + 10, o + 16)]),
      abilities: [dex[o + 29], dex[o + 30]].filter(Boolean),
      hiddenAbility: dex[o + 37] || null,
      formNames: msg(MSG.FormNames, id)
        .split(',')
        .map((s) => s.trim())
    }
  }

  // ---------------------------------------------------------------- Evolutions
  const evoData = binary('evolutions.dat')
  for (let id = 1; id <= speciesCount; id++) {
    const offset = evoData.readUInt32LE((id - 1) * 8)
    const length = evoData.readUInt32LE((id - 1) * 8 + 4)
    if (!species[id]) continue
    species[id].evos = []
    species[id].prevo = null
    for (let i = offset; i < offset + length; i += 5) {
      const flags = evoData[i]
      const target = evoData.readUInt16LE(i + 3)
      if ((flags & 0xc0) === 0x40) species[id].prevo = target
      else if ((flags & 0xc0) === 0x00 && !species[id].evos.includes(target))
        species[id].evos.push(target)
    }
  }

  // ---------------------------------------------------------------- Level-up moves
  const learnData = binary('attacksRS.dat')
  for (let id = 1; id <= speciesCount; id++) {
    if (!species[id]) continue
    const offset = learnData.readUInt32LE((id - 1) * 8)
    const words = learnData.readUInt32LE((id - 1) * 8 + 4)
    species[id].levelMoves = []
    for (let i = 0; i < words; i += 2)
      species[id].levelMoves.push([
        learnData.readUInt16LE(offset + i * 2),
        learnData.readUInt16LE(offset + i * 2 + 2)
      ])
  }

  // ---------------------------------------------------------------- Forms
  const mainScripts = scripts('Scripts.rxdata')
  const formsScript = mainScripts.find((s) => s.title === 'PokemonMultipleForms')
  const forms = evaluateForms(formsScript.code, {
    speciesIds: constIndex(consts.species),
    typeIds,
    abilityIds,
    typeNames,
    species,
    toStats
  })

  // ---------------------------------------------------------------- Maps
  const mapInfos = marshal('MapInfos.rxdata')
  const maps = {}
  for (const [id, info] of Object.entries(mapInfos)) {
    maps[id] = {
      id: +id,
      name: (ivar(info, 'name') || '').trim(),
      parent: ivar(info, 'parent_id'),
      order: ivar(info, 'order')
    }
  }

  // ---------------------------------------------------------------- Encounters
  const encounterTypes = [
    'Land', 'Cave', 'Water', 'RockSmash', 'OldRod', 'GoodRod', 'SuperRod',
    'HeadbuttLow', 'HeadbuttHigh', 'LandMorning', 'LandDay', 'LandNight',
    'BugContest'
  ]
  const encounterChances = [
    [20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1],
    [20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1],
    [60, 30, 5, 4, 1],
    [60, 30, 5, 4, 1],
    [70, 30],
    [60, 20, 20],
    [40, 40, 15, 4, 1],
    [30, 25, 20, 10, 5, 5, 4, 1],
    [30, 25, 20, 10, 5, 5, 4, 1],
    [20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1],
    [20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1],
    [20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1],
    [20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1]
  ]
  const encounters = {}
  for (const [mapId, [, tables]] of Object.entries(marshal('encounters.dat'))) {
    encounters[mapId] = []
    tables.forEach((slots, type) => {
      if (!slots) return
      slots.forEach(([speciesId, min, max], i) => {
        encounters[mapId].push({
          method: encounterTypes[type],
          species: speciesId,
          min,
          max,
          chance: encounterChances[type]?.[i] || 0
        })
      })
    })
  }

  // ---------------------------------------------------------------- Trainers
  const trainerTypes = marshal('trainertypes.dat')
  const readTrainers = (file) =>
    marshal(file).map(([type, name, , party, partyId]) => ({
      type,
      typeName: trainerTypes[type]?.[2] || '',
      typeInternal: consts.trainers[type],
      name,
      partyId: partyId || 0,
      party: party.map((p) => ({
        species: p[0],
        level: p[1],
        item: p[2],
        moves: p.slice(3, 7).filter(Boolean),
        abilityIndex: p[7],
        gender: p[8],
        form: p[9] || 0,
        shiny: !!p[10],
        nature: p[11],
        nickname: p[14] || null,
        shadow: !!p[15]
      }))
    }))

  const trainers = {
    normal: readTrainers('trainers.dat'),
    easy: readTrainers('trainers_easy.dat'),
    hard: readTrainers('trainers_hard.dat')
  }

  // ---------------------------------------------------------------- Map events
  // Every script string (script calls & conditional branches) in the map events
  let eventCache = null
  const eventScripts = () => {
    if (eventCache) return eventCache
    eventCache = []
    for (const name of archive.names) {
      const m = /^Data\/Map(\d+)\.rxdata$/.exec(name)
      if (!m) continue
      let map
      try {
        map = marshal(name.slice(5))
      } catch (e) {
        continue
      }
      for (const [eventId, ev] of Object.entries(ivar(map, 'events') || {}))
        for (const page of ivar(ev, 'pages') || [])
          for (const cmd of ivar(page, 'list') || []) {
            const code = ivar(cmd, 'code')
            if (![111, 355, 655].includes(code)) continue
            const params = ivar(cmd, 'parameters') || []
            const text = params.find((p) => typeof p === 'string')
            if (text) eventCache.push({ map: +m[1], event: +eventId, text })
          }
    }
    return eventCache
  }

  const mapEvents = () => {
    const battles = []
    const speech = String.raw`(?:_I\()?(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\)?`
    const single = new RegExp(
      String.raw`pbTrainerBattle\(PBTrainers::(\w+),\s*"([^"]+)",\s*${speech}\s*,\s*(?:true|false)\s*,\s*(\d+)`,
      'g'
    )
    const double = new RegExp(
      String.raw`pbDoubleTrainerBattle\(PBTrainers::(\w+),\s*"([^"]+)",\s*(\d+),\s*${speech}\s*,\s*PBTrainers::(\w+),\s*"([^"]+)",\s*(\d+)`,
      'g'
    )
    for (const { map, text } of eventScripts()) {
      for (const c of text.matchAll(single))
        battles.push({ map, trainer: c[1], name: c[2], partyId: +c[3] })
      for (const c of text.matchAll(double)) {
        const partner = { trainer: c[4], name: c[5], partyId: +c[6] }
        battles.push({ map, trainer: c[1], name: c[2], partyId: +c[3], partner })
        battles.push({ map, ...partner, partner: { trainer: c[1], name: c[2], partyId: +c[3] } })
      }
    }
    return battles
  }

  // Gift & static encounters: pbAddPokemon(...) / pbWildBattle(...) calls
  const speciesIdByInternal = constIndex(consts.species)
  const staticEncounters = () => {
    const found = []
    const re =
      /(pbAddPokemon|pbAddPokemonSilent|pbAddToParty|pbAddForeignPokemon|pbWildBattle|pbDoubleWildBattle)\(\s*(PBSpecies::(\w+)|:(\w+)|(\d+))\s*,\s*(\d+)/g
    for (const { map, text } of eventScripts())
      for (const call of text.matchAll(re)) {
        const id = call[5] ? +call[5] : speciesIdByInternal[call[3] || call[4]]
        if (!species[id]) continue
        found.push({
          map,
          species: id,
          level: +call[6],
          method: /Wild/.test(call[1]) ? 'Static' : 'Gift'
        })
      }
    return found
  }

  return {
    typeNames,
    typeChart,
    typeCount,
    ability,
    moves,
    items,
    species,
    forms,
    maps,
    encounters,
    trainers,
    mapEvents,
    eventScripts,
    staticEncounters,
    consts,
    msg,
    MSG
  }
}

module.exports = { loadGameData, toStats }
