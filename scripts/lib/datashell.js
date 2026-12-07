const fsp = require('bare-fs/promises')
const os = require('bare-os')
const path = require('bare-path')
const process = require('bare-process')
const { spawn: daemon } = require('bare-daemon')
const { open, send, receive } = require('./socket')

const STORAGE = path.join(os.homedir(), '.ds')

module.exports = datashell
datashell.STORAGE = STORAGE
datashell.foreground = foreground

// ../DESIGN.md#the-daemon
async function datashell (root = STORAGE) {
  await fsp.mkdir(root, { recursive: true, mode: 0o700 })
  const socket = await connect(root)
  const waiting = new Map()
  let next = 0

  receive(socket, message => {
    const pending = waiting.get(message.id)
    if (message.line !== undefined) return pending.online(message.line)
    waiting.delete(message.id)
    if (message.error === undefined) pending.resolve(message.result)
    else pending.reject(new Error(message.error))
  })
  socket.on('end', () => {
    for (const pending of waiting.values()) pending.reject(new Error('The datashell daemon stopped'))
    waiting.clear()
  })

  function call (kind, action, args, online) {
    return new Promise((resolve, reject) => {
      const id = next++
      waiting.set(id, { resolve, reject, online })
      send(socket, { id, kind, action, args })
    })
  }

  const namespace = (kind, actions) =>
    Object.fromEntries(actions.map(action => [action, (...args) => call(kind, action, args)]))

  return {
    root,
    close: () => socket.end(),
    pkg: namespace('pkg', ['list', 'info', 'create', 'export', 'drop']),
    cap: namespace('cap', ['list', 'info', 'expand', 'grant', 'revoke']),
    bot: {
      ...namespace('bot', ['list', 'see', 'create', 'build', 'run', 'end', 'log', 'export', 'drop']),
      attach: (name, print) => ({ done: call('bot', 'attach', [name], print) })
    }
  }
}

async function connect (root) {
  const socket_path = path.join(root, 'ds.sock')
  for (let attempt = 0; ; attempt++) {
    try {
      return await open(socket_path)
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ECONNREFUSED') throw err
      if (attempt === 0) daemon(process.execPath, [path.join(__dirname, 'daemon.js'), root])
      if (attempt === 100) throw new Error('The datashell daemon did not start')
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
}

// Ctrl+C stops watching the bot, not the bot, and settles with `detached`
async function foreground ({ done, detached }) {
  const keep_alive = setInterval(() => {}, 1 << 30)
  try {
    return await new Promise((resolve, reject) => {
      process.once('SIGINT', () => resolve(detached))
      done.then(resolve, reject)
    })
  } finally {
    clearInterval(keep_alive)
  }
}
