const pkg = require('pkg')
const { decode } = require('ref/datlink')
const bot = require('bot')

module.exports = runtime

async function runtime (root) {
  const pkgs = await pkg(root)
  const bots = await bot(pkgs)

  return {
    root: pkgs.root,
    close: async () => { await bots.close(); await pkgs.close() },
    pkg: {
      list: pkgs.list,
      info: pkgs.info,
      create: (name, spec) => pkgs.create(name, spec, { generate: bots.generate }),
      export: pkgs.export,
      drop: drop_pkg
    },
    cap: pkgs.caps,
    bot: {
      list: bots.list,
      see: bots.see,
      create: bots.create,
      build: bots.build,
      run: bots.run,
      end: bots.end,
      log: bots.log,
      export: bots.export,
      drop: bots.drop
    }
  }

  // a package that is a bot's drive goes with its bot, so the bot is not left without one
  async function drop_pkg (name) {
    const drive = await pkgs.get(name)
    const { id } = drive
    await drive.close()
    for (const each of bots.list()) if (decode((await bots.see(each)).drive).id === id) return bots.drop(each)
    await pkgs.drop(name)
  }
}
