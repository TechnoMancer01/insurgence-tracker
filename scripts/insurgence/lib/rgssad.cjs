// Reader for RPG Maker XP encrypted archives (RGSSAD v1), as used by Game.rgssad
const fs = require('fs')

const advance = (k) => (Math.imul(k, 7) + 3) >>> 0

function readArchive(file) {
  const buf = fs.readFileSync(file)
  if (buf.toString('latin1', 0, 6) !== 'RGSSAD')
    throw new Error(`${file} is not an RGSSAD archive`)

  const entries = new Map()
  let pos = 8
  let key = 0xdeadcafe
  while (pos + 4 <= buf.length) {
    const nameLen = (buf.readUInt32LE(pos) ^ key) >>> 0
    pos += 4
    key = advance(key)

    const name = Buffer.alloc(nameLen)
    for (let i = 0; i < nameLen; i++) {
      name[i] = buf[pos + i] ^ (key & 0xff)
      key = advance(key)
    }
    pos += nameLen

    const size = (buf.readUInt32LE(pos) ^ key) >>> 0
    pos += 4
    key = advance(key)

    entries.set(name.toString('latin1').replace(/\\/g, '/'), {
      offset: pos,
      size,
      key
    })
    pos += size
  }

  const read = (name) => {
    const e = entries.get(name)
    if (!e) throw new Error(`${name} not found in archive`)
    const data = Buffer.from(buf.subarray(e.offset, e.offset + e.size))
    let k = e.key
    for (let i = 0; i < data.length; i += 4) {
      for (let j = 0; j < 4 && i + j < data.length; j++)
        data[i + j] ^= (k >>> (8 * j)) & 0xff
      k = advance(k)
    }
    return data
  }

  return { names: [...entries.keys()], read }
}

module.exports = { readArchive }
