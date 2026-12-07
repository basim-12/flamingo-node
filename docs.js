// Executable documentation for Flamingo as a bot: the code package in lib/drive.
//
// Each test runs the real CLI the way a user types it, and its comment says what it
// shows. The generic drive and bot behaviour is tested in scripts/docs.js; this file
// only covers what is particular to Flamingo. Run with `npm run docs:flamingo`.
//
// The tests point HOME at a throwaway folder, so real packages and bots are never
// touched. Nothing here starts Docker.

const { test, hook } = require('brittle')
const fs = require('bare-fs')
const os = require('bare-os')
const path = require('bare-path')
const process = require('bare-process')
const { spawn } = require('bare-subprocess')
const bip39 = require('bip39-mnemonic')
const { STORAGE } = require('datashell')

const repo = __dirname
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'flamingo-docs-'))
let export_count = 0
let code_link = ''

function cli (...args) {
  return run(process.execPath, [path.join(repo, 'scripts', 'cli.js'), ...args], repo)
}

function cli_in (cwd, ...args) {
  return run(process.execPath, [path.join(repo, 'scripts', 'cli.js'), ...args], cwd)
}

function run (program, args, cwd) {
  return new Promise(resolve => {
    const child = spawn(program, args, { cwd, env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', data => { out += data })
    child.stderr.on('data', data => { err += data })
    child.on('exit', code => resolve({ code, out: out.trim(), err: err.trim() }))
  })
}

function drive_of (result) {
  return result.out.match(/^Drive: (\S+)$/m)[1]
}

async function export_pkg (name, kind = 'pkg') {
  const folder = path.join(home, 'export-' + ++export_count)
  await cli(kind, name, folder)
  return folder
}

function read_json (file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

const unhook = hook('use a throwaway home folder')

// What a flamingo bot's code requires, granted once for this throwaway home. Drive code
// gets nothing until it is granted (scripts/lib/node_modules/cap/README.md), and this is the list flamingo
// turned out to need: the generator wants bip39-mnemonic, and the bot wants to read the
// app folder, know where it is, and spawn `fw`.
// Only the two generators need grants now. `bip39-mnemonic` is for the one in the drive, which
// writes the wallet; `bare-fs` and `bare-process` are for `lib/build.js`, which is a local file
// the user points at and so keeps the older rule. `bare-subprocess` and `bare-ws` were granted
// for index.js, and a bot's index.js gets the builtins and `sandbox` whatever is granted, so they are
// gone from here.
test('grant a flamingo bot what its generators require', async t => {
  for (const cap of ['bip39-mnemonic', 'bare-fs', 'bare-process']) {
    t.is((await cli('cap', '+' + cap)).code, 0, cap)
  }
})

// `fw` runs the Flamingo node and nothing else. Drives and bots are a separate CLI.
test('fw has no pkg or bot commands', async t => {
  const result = await run('node', [path.join(repo, 'lib', 'cli.js'), 'pkg'], repo)
  t.ok(result.out.startsWith('Usage: fw up'), 'prints fw usage')
  t.absent(result.out.includes('pkg'), 'no mention of pkg')
})

// `fw` runs the node as a bot through the same runtime the generic cli uses, so there is
// nothing to stop before anything has been registered.
test('fw up --shutdown says so when no node has been started', async t => {
  const result = await run('node', [path.join(repo, 'lib', 'cli.js'), 'up', '--shutdown'], repo)
  t.is(result.code, 0)
  t.is(result.out, 'Flamingo is not running.')
  t.absent(fs.existsSync(path.join(home, path.basename(STORAGE), 'bots.json')), 'and it registered nothing')
})

// lib/drive is Flamingo's code package for the bot cli: a generator that makes an
// identity, and an index.js that runs the node with it. lib/build.js assembles the drive,
// so the Docker setup comes from the pinned flamingo-docker dependency as installed,
// never from copies kept in this repo.
test('the flamingo drive carries the code and the pinned docker dependency', async t => {
  const created = await cli('pkg', '+flamingo-node', './lib/build.js')
  t.is(created.code, 0, created.err)
  code_link = drive_of(created)
  const folder = await export_pkg('flamingo-node')
  t.alike(fs.readdirSync(folder).sort(), ['flamingo-docker', 'generate.js', 'index.js', 'package.json'])
  t.alike(fs.readdirSync(path.join(folder, 'flamingo-docker')).sort(),
    fs.readdirSync(path.join(repo, 'node_modules', 'flamingo-docker')).sort(), 'as installed')
})

// The generator writes only the app's own data: one fresh 12-word BIP39 phrase.
// bip39 can't run under Bare, so it uses Holepunch's bip39-mnemonic, asked for the
// 12 words the wallet backend expects.
test('the generator writes a 12-word wallet.json', async t => {
  t.is((await cli('pkg', '+config', 'flamingo-node/generate?ask=no')).code, 0)
  const folder = await export_pkg('config')
  t.alike(fs.readdirSync(folder), ['wallet.json'])
  const { mnemonic } = read_json(path.join(folder, 'wallet.json'))
  t.is(mnemonic.split(' ').length, 12)
  t.ok(bip39.validateMnemonic(mnemonic), 'a valid BIP39 phrase')
})

// Every bot gets its own wallet, so two bots are two separate Lightning identities,
// each pinned to the same code.
test('each bot gets its own identity', async t => {
  t.is((await cli('bot', '+alice', 'flamingo-node/generate?ask=no')).code, 0)
  t.is((await cli('bot', '+bob', 'flamingo-node/generate?ask=no')).code, 0)
  const alice = await export_pkg('alice', 'bot')
  const bob = await export_pkg('bob', 'bot')
  t.alike(fs.readdirSync(alice).sort(), ['bot.json', 'wallet.json'])
  t.is(read_json(path.join(alice, 'bot.json')).run, code_link + '/index.js', 'pinned to this code')
  t.not(read_json(path.join(alice, 'wallet.json')).mnemonic, read_json(path.join(bob, 'wallet.json')).mnemonic)
})

// index.js's job is to run the node, not to make an identity. A bot's drive without
// wallet.json stops with an error before anything touches Docker.
// (--attach runs it in this terminal, so the error shows up right here.)
// index.js has not been ported to the sandbox handle yet, so it does not run: it still
// requires `bare-fs` on its first line, and a bot's index.js no longer gets that. This test
// says so rather than leaving it looking like a fault, and it goes when index.js is ported.
//
// The node image does build inside a sandbox, so the port is possible. What it needs is the
// build moved into `setup.js` with the image landing in the output drive, because a sandbox is
// fresh every run and rebuilding it each time is not an option.
test('a flamingo bot does not run until its index.js is ported', async t => {
  const folder = path.join(home, 'empty-config')
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder, 'bot.json'), JSON.stringify({ run: code_link + '/index.js' }))
  t.is((await cli('pkg', '+empty-config', folder)).code, 0)
  t.is((await cli('bot', '+carol', 'empty-config')).code, 0)

  const result = await cli('bot', 'carol', '--run', '--attach')
  t.is(result.code, 1)
  t.is(result.err, "A bot's index.js may require only the builtins and sandbox, so bare-fs is not there", 'says which rule it broke')
  t.ok((await cli('bot', 'carol')).out.includes('Status: stopped'), 'not left running')
})

// The backend itself isn't in the drive yet: Docker runs it from this repository.
// So a bot started anywhere else stops with an error before touching Docker.

unhook('remove the throwaway home folder', () => {
  fs.rmSync(home, { recursive: true, force: true })
})
