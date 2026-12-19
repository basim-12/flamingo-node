const fsp = require('bare-fs/promises')
const os = require('bare-os')
const path = require('bare-path')
const process = require('bare-process')
const { spawn: daemon } = require('bare-daemon')
const { open, send, receive } = require('./socket')

const STORAGE = path.join(os.homedir(), '.ds')

// every command, and the api function it calls
const COMMANDS = [
  { cli: 'pkg +<name> <specifier>', api: 'pkg.add' },
  { cli: 'pkg', api: 'pkg.all' },
  { cli: 'pkg <name>', api: 'pkg.see' },
  { cli: 'pkg <name> <dirpath>', api: 'pkg.out' },
  { cli: 'pkg -<name>', api: 'pkg.del' },
  { cli: 'bot +<name> <specifier>', api: 'bot.add' },
  { cli: 'bot', api: 'bot.all' },
  { cli: 'bot <name>', api: 'bot.see' },
  { cli: 'bot <name> --log', api: 'bot.see', opts: { log: true } },
  { cli: 'bot <name> --log=<count>', api: 'bot.see' },
  { cli: 'bot <name> <dirpath>', api: 'bot.out' },
  { cli: 'bot <name> --build', api: 'bot.build' },
  { cli: 'bot <name> --run', api: 'bot.run' },
  { cli: 'bot <name> --run --attach', api: 'bot.attach' },
  { cli: 'bot <name> --end', api: 'bot.end' },
  { cli: 'bot <name> --cap', api: 'bot.cap' },
  { cli: 'bot <name> --cap +', api: 'bot.cap' },
  { cli: 'bot <name> --cap -', api: 'bot.cap' },
  { cli: 'bot <name> --cap <cap>', api: 'bot.cap' },
  { cli: 'bot <name> --cap +<cap>', api: 'bot.cap' },
  { cli: 'bot <name> --cap -<cap>', api: 'bot.cap' },
  { cli: 'bot -<name>', api: 'bot.del' },
  { cli: 'cap', api: 'cap.list' },
  { cli: 'cap --expand', api: 'cap.expand' },
  { cli: 'cap <name>', api: 'cap.info' },
  { cli: 'cap +<name>', api: 'cap.grant' },
  { cli: 'cap -<name>', api: 'cap.revoke' }
]

module.exports = datashell
datashell.help = () => COMMANDS

// ../DESIGN.md#the-daemon
async function datashell (root = STORAGE) {
  await fsp.mkdir(root, { recursive: true, mode: 0o700 })
  const socket = await connect(root)
  const waiting = new Map()
  let next = 0

  receive(socket, message => {
    const pending = waiting.get(message.id)
    if (message.output !== undefined) return pending.output(message.output)
    waiting.delete(message.id)
    if (message.error === undefined) pending.resolve(message.result)
    else pending.reject(new Error(message.error))
  })
  socket.on('end', () => {
    for (const pending of waiting.values()) pending.reject(new Error('The datashell daemon stopped'))
    waiting.clear()
  })

  function call (kind, action, args, output) {
    return new Promise((resolve, reject) => {
      const id = next++
      waiting.set(id, { resolve, reject, output })
      send(socket, { id, kind, action, args })
    })
  }

  const namespace = (kind, actions) =>
    Object.fromEntries(actions.map(action => [action, (...args) => call(kind, action, args)]))

  return {
    root,
    close: () => socket.end(),
    pkg: namespace('pkg', ['add', 'all', 'see', 'out', 'del']),
    cap: namespace('cap', ['list', 'info', 'expand', 'grant', 'revoke']),
    bot: {
      ...namespace('bot', ['add', 'all', 'see', 'out', 'del', 'build', 'run', 'end', 'cap']),
      // show gets the bot's fields, then each line the bot logs; settles with the fields once the bot stops
      attach: (name, show) => call('bot', 'attach', [name], show)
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
