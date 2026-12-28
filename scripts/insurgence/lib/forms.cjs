// Evaluates the MultipleForms.register(...) handlers from the game's
// PokemonMultipleForms script by translating the small subset of Ruby they
// use (next/if/unless/case/when and literal arrays) into JavaScript.

const PROCS = ['getBaseStats', 'type1', 'type2', 'ability']

// Returns the index of the brace that closes the one at `open`
const matchBrace = (src, open) => {
  let depth = 0
  let quote = null
  for (let i = open; i < src.length; i++) {
    const c = src[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '#') {
      // comment until end of line
      while (i < src.length && src[i] !== '\n') i++
    } else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  return -1
}

const stripComment = (line) => {
  let quote = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quote) {
      if (c === quote) quote = null
    } else if (c === '"' || c === "'") quote = c
    else if (c === '#') return line.slice(0, i)
  }
  return line
}

// Split on top level `;`
const splitStatements = (line) => {
  const out = []
  let depth = 0
  let cur = ''
  for (const c of line) {
    if ('([{'.includes(c)) depth++
    if (')]}'.includes(c)) depth--
    if (c === ';' && depth === 0) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out.map((s) => s.trim()).filter(Boolean)
}

const expr = (e) =>
  e
    .replace(/getID\(PBTypes,\s*/g, '__T(')
    .replace(/getConst\(PBTypes,\s*/g, '__T(')
    .replace(/getID\(PBAbilities,\s*/g, '__A(')
    .replace(/getConst\(PBAbilities,\s*/g, '__A(')
    .replace(/PBTypes::(\w+)/g, '__T("$1")')
    .replace(/PBAbilities::(\w+)/g, '__A("$1")')
    .replace(/isConst\?\([^)]*\)/g, 'false')
    .replace(/pokemon\.form\b/g, 'form')
    .replace(/pokemon\.[\w?!]+(\([^)]*\))?/g, 'undefined')
    .replace(/\$\w+(\.[\w?!]+)*(\[[^\]]*\])?/g, 'undefined')
    .replace(/rand\([^)]*\)/g, '0')
    .replace(/(^|[^\w:]):([A-Z][A-Z0-9_]*)/g, '$1"$2"')
    .replace(/\bnil\b/g, 'undefined')
    .replace(/\band\b/g, '&&')
    .replace(/\bor\b/g, '||')
    .replace(/\bnot\b/g, '!')

const translate = (body) => {
  // Join lines that continue an open bracket (multi-line arrays)
  const raw = body.split('\n').map(stripComment)
  const lines = []
  let buffer = ''
  let depth = 0
  for (const l of raw) {
    buffer += (buffer ? ' ' : '') + l.trim()
    for (const c of l) {
      if (c === '[' || c === '(') depth++
      if (c === ']' || c === ')') depth--
    }
    if (depth <= 0) {
      lines.push(buffer)
      buffer = ''
      depth = 0
    }
  }
  if (buffer) lines.push(buffer)

  const stack = []
  const js = []
  const statement = (s) => {
    let m
    if ((m = /^next(?:\s+(.*?))?\s+(if|unless)\s+(.+)$/.exec(s))) {
      const cond = m[2] === 'if' ? expr(m[3]) : `!(${expr(m[3])})`
      return js.push(`if (${cond}) return ${m[1] ? expr(m[1]) : 'undefined'};`)
    }
    if ((m = /^next(?:\s+(.*))?$/.exec(s)))
      return js.push(`return ${m[1] ? expr(m[1]) : 'undefined'};`)
    if ((m = /^case\s+(.+)$/.exec(s))) {
      stack.push({ kind: 'case', first: true })
      return js.push(`{ const __c = ${expr(m[1])};`)
    }
    if ((m = /^when\s+(.+?)(?:\s+then\s+(.*))?$/.exec(s))) {
      const top = stack[stack.length - 1]
      const test = `[${expr(m[1])}].includes(__c)`
      js.push(top.first ? `if (${test}) {` : `} else if (${test}) {`)
      top.first = false
      if (m[2]) statement(m[2])
      return
    }
    if ((m = /^(if|unless)\s+(.+)$/.exec(s))) {
      stack.push({ kind: 'if' })
      const cond = m[1] === 'if' ? expr(m[2]) : `!(${expr(m[2])})`
      return js.push(`if (${cond}) {`)
    }
    if ((m = /^elsif\s+(.+)$/.exec(s))) return js.push(`} else if (${expr(m[1])}) {`)
    if (s === 'else') {
      const top = stack[stack.length - 1]
      if (top?.kind === 'case' && top.first) {
        top.first = false
        return js.push('{')
      }
      return js.push('} else {')
    }
    if (s === 'end') {
      const top = stack.pop()
      if (!top) throw new Error('unbalanced end')
      if (top.kind === 'case') return js.push(top.first ? '}' : '} }')
      return js.push('}')
    }
    if ((m = /^(\w+)\s*=\s*(.+)$/.exec(s)) && !s.includes('=='))
      return js.push(`var ${m[1]} = ${expr(m[2])};`)
    // A bare expression is the proc's implicit return value
    if (/^(getID|getConst)\(/.test(s) || /^\[.*\]$/.test(s))
      return js.push(`return ${expr(s)};`)
    throw new Error(`unsupported statement: ${s}`)
  }

  for (const line of lines) for (const s of splitStatements(line)) statement(s)
  if (stack.length) throw new Error('unclosed block')
  return js.join('\n')
}

const parseRegistrations = (source) => {
  const code = source.split('\n').map(stripComment).join('\n')
  const result = {}
  const re = /MultipleForms\.register\(:(\w+),\s*\{/g
  let m
  while ((m = re.exec(code))) {
    const open = m.index + m[0].length - 1
    const close = matchBrace(code, open)
    if (close < 0) throw new Error(`unterminated registration for ${m[1]}`)
    const block = code.slice(open + 1, close)
    const procs = {}
    const pre = /"(\w+)"=>proc\{\|[^|]*\|/g
    let p
    while ((p = pre.exec(block))) {
      const braceAt = p.index + p[0].indexOf('{')
      const end = matchBrace(block, braceAt)
      if (end < 0) throw new Error(`unterminated ${p[1]} proc for ${m[1]}`)
      procs[p[1]] = block.slice(p.index + p[0].length, end)
      pre.lastIndex = end
    }
    // Later registrations for the same species replace earlier ones
    result[m[1]] = procs
    re.lastIndex = close
  }
  return result
}

function evaluateForms(code, { speciesIds, typeIds, abilityIds, typeNames, species, toStats }) {
  const registrations = parseRegistrations(code)
  const forms = {}
  const errors = []

  const __T = (x) => (typeof x === 'number' ? x : typeIds[x])
  const __A = (x) => (typeof x === 'number' ? x : abilityIds[x])

  for (const [internal, procs] of Object.entries(registrations)) {
    const id = speciesIds[internal]
    const base = species[id]
    if (!base) continue

    const fns = {}
    for (const key of PROCS) {
      if (!procs[key]) continue
      try {
        // eslint-disable-next-line no-new-func
        fns[key] = new Function('form', '__T', '__A', translate(procs[key]))
      } catch (e) {
        errors.push(`${internal}.${key}: ${e.message}`)
      }
    }

    const count = Math.max(base.formNames.length, 1)
    forms[id] = []
    for (let form = 1; form < count; form++) {
      const call = (key) => {
        if (!fns[key]) return undefined
        try {
          return fns[key](form, __T, __A)
        } catch (e) {
          errors.push(`${internal}.${key}(${form}): ${e.message}`)
          return undefined
        }
      }
      const stats = call('getBaseStats')
      const t1 = call('type1')
      const t2 = call('type2')
      const ability = call('ability')

      const baseTypes = base.types
      const type1 = t1 !== undefined ? typeNames[t1] : baseTypes[0]
      const type2 = t2 !== undefined ? typeNames[t2] : baseTypes[1] || baseTypes[0]

      forms[id][form] = {
        form,
        name: base.formNames[form] || '',
        baseStats: Array.isArray(stats) ? toStats(stats) : null,
        types: [...new Set([type1, type2].filter(Boolean))],
        ability: ability || null
      }
    }
  }

  return { byId: forms, errors }
}

module.exports = { evaluateForms, translate }
