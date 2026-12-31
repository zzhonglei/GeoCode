// What a new upstream version brings that GeoCode has to decide on and no check can: read before merging it. Lists the
// lines new between two commits of a pristine branch, by what GeoCode did to such lines before. It asserts nothing, so
// a pattern upstream outgrows only lists less. New settings pages, agent tools and kernel flags are left out, as the
// type check stops at them.
//
// Usage:  node scripts/upstream-new.mjs <kernel|desktop> [<old> [<new>]]
//   <old> <new>  commits of the pristine branch; by default the one main has merged and the branch's latest
import { execFileSync } from 'node:child_process'

const BRANCH = { kernel: 'kernel-upstream', desktop: 'chamber-upstream' }

const TOOLS = 'memory|knowledge|usage|notify|web|render|image|schedule|secret|terminal|actions|workflow'

// Each with what to do about a line it finds. `within` narrows it to the files where such a line means something.
const LISTS = {
  desktop: [
    {
      title: 'Names GeoCode changed, which this code still reads or writes as upstream has them',
      what: "Follow GeoCode's name where the code runs in GeoCode: a tool, a note in the user's repository, a folder.",
      find: [
        new RegExp(`openchamber_(${TOOLS})\\b`),
        /(startsWith\(|===|!==|case) ?['"`]openchamber\b/,
        /openchamber-(pull-request|pr-watch|session|wait|page-answer|parent|browser)/,
        /openchamber(Pinned|AgentTitle|TitleSession|Generated\w*)/,
        /refs\/openchamber|openchamber:\/\/|['"`]openchamber\.\w/,
        /['"`/]\.opencode\b|\bopencode\.(jsonc?|db)\b|, 'opencode'[,)]/,
      ],
    },
    {
      title: 'Settings search items and keywords',
      what: 'One of a closed feature goes in CLOSED_SEARCH_ITEMS or CLOSED_KEYWORDS (ui/src/geocode/settings.ts).',
      within: /^packages\/ui\/src\/lib\/settings\/(search|metadata)/,
      find: [/\bid: ['"][\w.-]+['"]/, /\bkeywords: \[/],
    },
    {
      title: 'Sentences that name upstream',
      what: "Give the user's and the model's texts GeoCode's name; the dictionaries are renamed as a whole (brand.ts).",
      without: /\/i18n\/|\/locales?\b|menu-locales|tray-locales/,
      find: [/(['"`>])[^'"`<]*\bOpenChamber\b[^'"`<]*/],
    },
    {
      title: "Other products' folders and commands",
      what: 'GeoCode neither reads nor runs them (CONVENTIONS.md, chapter 2).',
      find: [/['"`/](\.claude|\.codex|\.agents|\.cursor|\.gemini|CLAUDE\.md)\b/, /['"`](claude|codex|cursor-agent|gh)['"`]\s*[,)\]]/],
    },
    {
      title: 'Hosts it reaches',
      what: "Data goes only where the user chooses, with GeoCode's name in the request.",
      find: [/https:\/\/(?!github\.com\/[\w-]+\/[\w-]+\/(issues|pull)|www\.w3\.org|example\.)[\w.-]+\.\w+/, /user-agent/i],
    },
  ],
  kernel: [
    {
      title: 'Paths and names of its own',
      what: "Follow GeoCode's folders and names (docs/PATHS.md).",
      find: [/['"`/]\.opencode\b|\bopencode\.(jsonc?|db)\b|, "opencode"[,)]/, /homedir\(\)|os\.tmpdir\(\)/],
    },
    {
      title: 'Built-in plugins, commands and places skills or instructions come from',
      what: 'Decide on each: GeoCode reads two configurations, and closes the commands for code (LEDGER.md, chapters 5 and 8).',
      find: [/Plugin\.(define|make)\(/, /\b(command|skill|agent|tool)s?\.(transform|register|add)\(/, /fs\.up\(/, /CLAUDE\.md|\.claude|\.agents\b/],
    },
    {
      title: 'Hosts it reaches',
      what: 'Data goes only where the user chooses.',
      find: [/https:\/\/(?!github\.com\/[\w-]+\/[\w-]+\/(issues|pull)|www\.w3\.org|example\.)[\w.-]+\.\w+/, /user-agent/i],
    },
  ],
}

// The code GeoCode runs: not the packages it does not ship, nor what it closes as a whole, extensions and the updater.
const SHIPPED = /^packages\/(ui\/src|web\/(server|src)|electron|core\/src|server\/src|util\/src|cli\/src|schema\/src|protocol\/src)\//
const NOT_RUN = /(^|\/)(test|tests|__tests__|fixtures?|scripts|guests|extensions|sdk)\/|\.(test|spec)\.|\/updater[-.]|\.(md|svg|json)$/
// Nor a line of comment, or an import, whose path says where upstream keeps its code.
const NOT_CODE = /^(\/\/|\/?\*|#|<!--|import\b|\} from |export .* from )/

// What it shows of one file, as a catalogue of a hundred links is one thing to decide on.
const SHOWN = 6

const [part, old, next] = process.argv.slice(2)
if (!(part in BRANCH)) {
  console.error('usage: node scripts/upstream-new.mjs <kernel|desktop> [<old> [<new>]]')
  process.exit(2)
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })
const to = next ?? BRANCH[part]
const from = old ?? git('merge-base', 'main', to).trim()

const added = []
// How many more times a line was added than removed: one no more often only moved.
const more = new Map()
const count = (text, by) => more.set(text, (more.get(text) ?? 0) + by)
let file = ''
for (const line of git('diff', '-U0', '--no-renames', '--no-color', from, to).split('\n')) {
  if (line.startsWith('+++ ')) file = line.slice(4).replace(/^b\//, '').trim()
  else if (line.startsWith('--- ')) continue
  else if (line.startsWith('-')) count(line.slice(1).trim(), -1)
  else if (line.startsWith('+')) {
    added.push({ file, text: line.slice(1).trim() })
    count(line.slice(1).trim(), 1)
  }
}
const lines = added.filter(({ file, text }) => more.get(text) > 0 && !NOT_CODE.test(text) && SHIPPED.test(file) && !NOT_RUN.test(file))

console.log(`${part}: ${git('log', '-1', '--format=%s', from).trim()}  ->  ${git('log', '-1', '--format=%s', to).trim()}`)
for (const { title, what, within, without, find } of LISTS[part]) {
  const files = new Map()
  for (const { file, text } of lines) {
    if ((within && !within.test(file)) || without?.test(file) || !find.some((pattern) => pattern.test(text))) continue
    files.set(file, [...(files.get(file) ?? []), text.slice(0, 200)])
  }
  console.log(`\n## ${title}: ${[...files.values()].flat().length}\n${what}`)
  for (const [file, found] of files) {
    console.log(`  ${file}`)
    for (const text of found.slice(0, SHOWN)) console.log(`      ${text}`)
    if (found.length > SHOWN) console.log(`      and ${found.length - SHOWN} more`)
  }
}
