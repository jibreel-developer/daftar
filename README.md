<img src="icon.iconset/icon_128x128.png" width="96" alt="Daftar app icon">

# Daftar

Daftar is a desktop app for notes and simple databases. Everything you write stays in a folder you choose on your own computer, and you don't need an account.

> **This is an early version (0.0.1).** Keep a backup of your notebook folder.

## Why I made it

I wanted a simpler, local version of Obsidian and Notion. Both can do far more than I need. I just want to open an app, write a page, and keep a table next to it when I need one, with everything saved on my own computer.

So I made Daftar with pages, databases and a few formulas.

## What it does

**Pages**
- Pages inside pages, favourites, icons and covers, and a trash you can restore from
- Headings, lists, checklists, quotes, callouts, code, dividers, and links to pages or websites
- Type `/` to add a block, or drag blocks to move them
- Search across all pages with `Cmd+K`

**Databases**
- Table, board and calendar views, with sorting and filters
- Columns: text, number, select, multi-select, date, checkbox, URL, link to another database, and formula
- Every row is also a page you can write in
- Numbers can be shown in rupees

**Formulas**
- Use columns by name, for example `[Price] * [Quantity]`
- Add up or count linked rows: `sum([Orders].[Amount])`, `count([Orders])`
- Functions: `if`, `and`, `or`, `not`, `empty`, `round`, `today`, `sum`, `count`

There are light and dark themes, and the fonts cover both Latin and Devanagari, so you can write in English and Hindi.

## Your data

- A notebook is one SQLite file, `notes.db`, in the folder you pick.
- To back it up or move it, quit Daftar and copy the folder.
- The file is not encrypted. Anyone who can read the folder can read your notes.
- Settings like the theme and the last folder you opened are kept separately, in your user Library on macOS.

## Requirements

Daftar is built with Electrobun, a cross-platform framework for macOS, Windows and Linux. So far I've only built and tested it on macOS, so Windows and Linux may need changes to the code.

- A Mac with Apple silicon, running macOS 14 or newer
- [Bun](https://bun.sh), to build it

## Build it yourself

Download or clone this repository, then run these in its folder:

```bash
bun install
```

```bash
bun run build
```

You'll find the app in `build/` and a `.dmg` in `artifacts/`. It isn't signed or notarized, so macOS may warn you if you open a copy that was downloaded or sent to you.

## Development

| Command | What it does |
|---|---|
| `bun run dev` | Builds the interface and opens the app |
| `bun run test` | Runs the tests |
| `bun run typecheck` | Checks types |
| `bun run build` | Makes the release app |

Built with [Electrobun](https://electrobun.dev), [Effect](https://effect.website), React, [Tiptap](https://tiptap.dev), Tailwind CSS and SQLite.

- `src/`: the main process, including storage, formulas and links
- `src/view/`: the interface

## Inspiration

Daftar is inspired by [offidia](https://github.com/cr545l/offidia) by Dong-hun Lim, a complete note-taking app in a single HTML file. I started from its simple layout and flow, then wrote Daftar's code, icons and styling separately. Thank you, Dong-hun!

## Licence

Daftar is free for personal and other noncommercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it under those terms. **Commercial use is not allowed.**

You can read the source, but this isn't an open source licence. This section is only a summary, and the [LICENSE](LICENSE) file is what counts.

Software and fonts made by other people keep their own licences. They're listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [font-licenses.txt](src/view/public/font-licenses.txt).
