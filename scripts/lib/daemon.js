const fs = require('bare-fs')
const path = require('bare-path')
const process = require('bare-process')
const { createServer } = require('bare-pipe')
const runtime = require('./runtime')
const { describe } = require('bot')
const { open, send, receive } = require('./socket')

// ../DESIGN.md#the-daemon
main()

async function main () {
  const root = process.argv[2]
  const socket_path = path.join(root, 'ds.sock')
  const pidfile = path.join(root, 'ds.pid')

  // A daemon that crashed leaves its socket behind. Whichever one still answers wins.
  if (fs.existsSync(socket_path)) {
    const live = await open(socket_path).then(socket => socket.end(), () => false)
    if (live !== false) return
    fs.rmSync(socket_path, { force: true })
  }

  const ds = await runtime(root)
  const clients = new Set()
  const running = new Map()

  const server = createServer(socket => {
    clients.add(socket)
    socket.on('error', () => socket.destroy()) // a command killed mid write must not take the daemon with it
    // bare-pipe reports the far end going away as `end`, and leaves this end open
    socket.on('end', () => {
      socket.end()
      clients.delete(socket)
      // a command that goes away, Ctrl+C included, stops watching and leaves the bot running
      for (const watchers of running.values()) watchers.delete(socket)
      finished()
    })
    receive(socket, message => serve(socket, message))
  })

  // a bot stops, on its own or by --end, and so do the commands attached to it
  ds.bot.on('done', async (name, error) => {
    const watchers = running.get(name)
    running.delete(name)
    const message = error ? { error: error.message } : { result: await ds.bot.see(name) }
    for (const [watcher, at] of watchers) send(watcher, { id: at, ...message })
    finished()
  })

  server.listen(socket_path)
  fs.writeFileSync(pidfile, JSON.stringify({ pid: process.pid }) + '\n', { mode: 0o600 })

  async function serve (socket, { id, kind, action, args = [] }) {
    try {
      if (action === 'attach' && running.has(args[0])) return await watch(socket, id, args[0])
      if (action === 'run' || action === 'attach') return await run(socket, id, action === 'attach', args[0])
      send(socket, { id, result: await ds[kind][action](...args) })
    } catch (err) {
      send(socket, { id, error: err.message })
    }
  }

  async function run (socket, id, attach, name) {
    const watchers = new Map()
    const print = line => { for (const [watcher, at] of watchers) send(watcher, { id: at, line }) }
    // what the bot logs before the cli bot <name> lines reach the attached command waits for them
    let held = attach ? [] : null
    const seen = await ds.bot.run(name, line => held ? held.push(line) : print(line))
    running.set(name, watchers)
    if (!attach) return send(socket, { id, result: seen })
    send(socket, { id, line: describe(seen) })
    watchers.set(socket, id)
    for (const line of held) print(line)
    held = null
  }

  async function watch (socket, id, name) {
    running.get(name).set(socket, id)
    send(socket, { id, line: describe(await ds.bot.see(name)) })
  }

  async function finished () {
    if (clients.size || running.size) return
    server.close()
    fs.rmSync(pidfile, { force: true })
    await ds.close()
  }
}
