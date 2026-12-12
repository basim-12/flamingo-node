#!/usr/bin/env bare
const path = require('bare-path')
const process = require('bare-process')
const datashell = require('datashell')
const { describe } = require('./lib/node_modules/bot')
const { describe: describe_pkg } = require('./lib/node_modules/pkg')

const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const usage = `Usage:
  cli pkg +<name> <specifier> | cli pkg <name> --import=<specifier>
  cli pkg <name> [--see] | cli pkg
  cli pkg <name> <dirpath> | cli pkg <name> --export=<dirpath>
  cli pkg -<name>
  cli bot +<name> <specifier>
  cli bot <name> [--see|--run|--run --attach|--end|--log|--log=<count>|--build] | cli bot
  cli bot <name> <dirpath> | cli bot <name> --export=<dirpath>
  cli bot -<name>
  cli cap [--expand] | cli cap <name>
  cli cap +<name> | cli cap -<name>

<specifier> is a local folder or file, a package name, a drive id or a datlink;
add /<file> to run a generator from a drive.
Details: scripts/README.md#specifiers`
async function main () {
  const cmd = parse(process.argv.slice(2))
  if (cmd.action === 'help') return console.log(usage)
  const ds = await datashell()
  try {
    const result = await command(ds, cmd, process.cwd())
    console.log(result.done ? await foreground(result) : result)
  } finally {
    await ds.close()
  }
}

function parse (args) {
  const [kind, raw, option, ...flags] = args
  const attach = option === '--run' && flags[0] === '--attach'
  if (!['pkg', 'bot', 'cap'].includes(kind) || flags.length > (attach ? 1 : 0)) throw new Error(usage)
  if (raw === '--help' || raw === '-h') return { action: 'help' }
  if (!raw) return { kind, action: 'list' }
  if (kind === 'cap' && raw === '--expand' && !option) return { kind, action: 'expand' }
  const prefix = /^[+-]/.test(raw) ? raw[0] : ''
  const name = prefix ? raw.slice(1) : raw
  if (!NAME.test(name)) throw new Error('Invalid name: use letters, numbers, underscores and hyphens')
  if (kind === 'cap' && prefix === '+' && !option) return { kind, name, action: 'create' }
  if (prefix === '+' && option && !option.startsWith('--')) return { kind, name, action: 'create', source: option }
  if (prefix === '-' && !option) return { kind, name, action: 'delete' }
  if (prefix) throw new Error(usage)
  if (!option || option === '--see') return { kind, name, action: 'see' }
  if (kind === 'bot' && option === '--run') return { kind, name, action: attach ? 'attach' : 'run' }
  if (kind === 'bot' && option === '--end') return { kind, name, action: 'end' }
  if (kind === 'bot' && option === '--log') return { kind, name, action: 'log' }
  if (kind === 'bot' && /^--log=[1-9]\d*$/.test(option)) return { kind, name, action: 'log', count: Number(option.slice(6)) }
  if (kind === 'bot' && option === '--build') return { kind, name, action: 'build' }
  if (kind === 'pkg' && option.startsWith('--import=') && option.slice(9)) return { kind, name, action: 'create', source: option.slice(9) }
  if (kind !== 'cap' && option.startsWith('--export=') && option.slice(9)) return { kind, name, action: 'export', source: option.slice(9) }
  if (kind !== 'cap' && !option.startsWith('-')) return { kind, name, action: 'export', source: option }
  throw new Error(usage)
}

async function command (ds, { kind, action, name, source, count }, cwd) {
  if (kind === 'cap') {
    if (action === 'list') return await listing(await ds.cap.list(), ds.cap.info) || 'Nothing granted.'
    if (action === 'expand') return ds.cap.expand()
    if (action === 'create') await ds.cap.grant(name)
    if (action === 'delete') {
      await ds.cap.revoke(name)
      return `Revoked everywhere: ${name}`
    }
    return ds.cap.info(name)
  }
  if (kind === 'pkg') {
    const see = async name => describe_pkg(await ds.pkg.see(name))
    if (action === 'list') return await listing(await ds.pkg.all(), see) || 'No pkgs.'
    if (action === 'create') await ds.pkg.add(name, absolute(source, cwd))
    if (action === 'export') return await see(name) + '\nExported to: ' + await ds.pkg.out(name, path.resolve(cwd, source))
    if (action === 'delete') {
      await ds.pkg.del(name)
      return `Deleted: ${name}`
    }
    return see(name)
  }
  const see = async name => describe(await ds.bot.see(name))
  if (action === 'list') return await listing(await ds.bot.list(), see) || 'No bots.'
  if (action === 'create') {
    await ds.bot.create(name, absolute(source, cwd))
    return see(name)
  }
  if (action === 'run') return describe(await ds.bot.run(name)) + `\nRunning in the background. Its log: cli bot ${name} --log`
  if (action === 'attach') {
    const attached = ds.bot.attach(name, line => console.log(line))
    return { done: attached.done.then(describe), detached: `Detached. ${name} is still running; stop it with: cli bot ${name} --end` }
  }
  if (action === 'log') return await ds.bot.log(name, count) || 'This bot has logged nothing.'
  if (action === 'build') return ds.bot.build(name)
  if (action === 'export') return await see(name) + '\nExported to: ' + await ds.bot.export(name, path.resolve(cwd, source))
  if (action === 'end') await ds.bot.end(name)
  if (action === 'delete') {
    await ds.bot.drop(name)
    return `Deleted: ${name}`
  }
  return see(name)
}

// the daemon has a working directory of its own, so paths are made absolute here
function absolute (spec, cwd) {
  return /^\.{1,2}\//.test(spec) ? path.resolve(cwd, spec) : spec
}

async function listing (names, show) {
  return (await Promise.all(names.map(show))).join('\n\n')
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

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch(err => { console.error(err.message); process.exit(1) })
