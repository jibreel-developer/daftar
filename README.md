<img src="icon.iconset/icon_128x128.png" width="96" alt="Daftar app icon">

# Daftar

Daftar is a desktop app for notes and simple databases. Everything you write stays in folders you choose on your own computer, and you don't need an account.

**Daftar** (دفتر, दफ़्तर) is said *DAF-tar*, or closer to *DUFF-ter* in Hindi and Urdu. It means "notebook" or "register" in Arabic, Persian and Urdu. In Hindi and Urdu it's also the everyday word for "office".

> **This is an early version.** Keep a backup of your project folders.

## Download

[Download the latest version](https://github.com/jibreel-developer/daftar/releases/latest) and pick the file for your computer:

| Computer | File |
|---|---|
| Mac with Apple silicon, macOS 14 or newer | `Daftar.dmg` |
| Windows 11, 64-bit Intel or AMD | `Daftar-windows-x64.zip` |
| Windows 11 on ARM | `Daftar-windows-arm64.zip` |
| Linux, 64-bit Intel or AMD, Ubuntu 24.04 or newer | `Daftar-linux-x86_64.tar.gz` |

> **The Windows and Linux versions are new, and I haven't tested them myself yet.** That includes the one for Windows on ARM. I use Daftar on a Mac. If something doesn't work, please [open an issue](https://github.com/jibreel-developer/daftar/issues).

I haven't paid for Apple's or Microsoft's signing, so your computer will warn you the first time.

**Mac**

1. Open the `.dmg` and drag Daftar into your Applications folder.
2. Try to open Daftar once, then close the warning.
3. Go to System Settings > Privacy & Security and scroll down.
4. Click **Open Anyway** next to the message about Daftar, then confirm.

You only need to do this once for each version you download.

**Windows**

1. Extract the whole `.zip`. The setup needs the other files in it.
2. Run the setup file.
3. If Windows SmartScreen stops it, click **More info**, then **Run anyway**.

**Linux**

1. Install what Daftar needs. On Ubuntu or Debian:

   ```bash
   sudo apt install libgtk-3-0 libwebkit2gtk-4.1-0 libayatana-appindicator3-1 librsvg2-2
   ```

2. Extract the `.tar.gz` and run the file called `installer`.

## Why I made it

I wanted a simpler, local version of [Obsidian](https://obsidian.md) and [Notion](https://www.notion.com). Both can do far more than I need. I just want to open an app, write a page, and keep a table next to it when I need one, with everything saved on my own computer.

So I made Daftar with pages, databases and a few formulas.

## What it does

**Projects**
- Keep separate sets of notes, for example for work and home. Each project has its own pages, search, favourites and trash.
- Switch at the bottom of the sidebar, or with `Ctrl+1` to `Ctrl+9`. `Cmd+P` lists all projects and `Shift+Cmd+N` makes a new one (`Ctrl+P` and `Ctrl+Shift+N` on Windows and Linux).
- Each project has its own colours, which you set under Settings > Edit project theme. Light or dark is one setting for the whole app.

**Pages**
- Folders for pages, databases and other folders. Drag things into place, or use **Move to…** in their menu.
- Pages inside pages, favourites, icons and covers, and a trash you can restore from
- Headings, lists, checklists, quotes, callouts, code, dividers, and links to pages or websites
- Type `/` to add a block, or drag blocks to move them
- Search all pages of a project with `Cmd+K`, or `Ctrl+K` on Windows and Linux

**Databases**
- Table, board and calendar views, with sorting and filters
- Columns: text, number, select, multi-select, date, checkbox, URL, link to another database, and formula
- Every row is also a page you can write in
- Numbers can be shown in rupees

**Formulas**
- Use columns by name, for example `[Price] * [Quantity]`
- Add up or count linked rows: `sum([Orders].[Amount])`, `count([Orders])`
- Functions: `if`, `and`, `or`, `not`, `empty`, `round`, `today`, `sum`, `count`

The fonts cover both Latin and Devanagari, so you can write in English and Hindi.

## Your data

- A project is a folder on your computer. Everything you write in it is in one SQLite file, `notes.db`. Its name, icon and colours are in `daftar.json`, next to it.
- Folders inside a project are part of `notes.db`. You won't see them on your disk.
- Taking a project off the list doesn't delete its files. **Open folder…** brings it back.
- This version saves `notes.db` in a new format, which older versions of Daftar can't open. The first time you open an older one, Daftar puts a copy of it in the same folder before changing anything.
- To back a project up or move it, quit Daftar and copy its folder.
- The files are not encrypted. Anyone who can read the folder can read your notes.
- The list of projects and settings like light or dark are kept separately, in your user Library on macOS, in `AppData\Local` on Windows and in `~/.local/share` on Linux.

## Requirements

- A Mac with Apple silicon running macOS 14 or newer, a PC running Windows 11 (64-bit Intel or AMD, or ARM), or a 64-bit Intel or AMD PC running Ubuntu 24.04 or newer
- On Linux, the packages listed under [Download](#download). I've only listed the names for Ubuntu and Debian. Other distributions need their own packages for GTK 3, WebKitGTK 4.1, Ayatana AppIndicator and librsvg.
- [Bun](https://bun.sh), only if you want to build it yourself

## Build it yourself

Download or clone this repository, then run these in its folder:

```bash
bun install
```

```bash
bun run build
```

This builds Daftar for the system you run it on. You'll find the app in `build/`, and the file to install or share in `artifacts/`: a `.dmg` on a Mac, a `Setup.zip` on Windows and a `Setup.tar.gz` on Linux. It isn't signed by Apple or Microsoft, so anyone you send it to will need the same first steps as in [Download](#download).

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

To make a release, open **Actions > Release > Run workflow** on GitHub, keep the branch on `main`, and choose patch, minor or major. It picks the next version, builds all three systems and publishes them together.

## Inspiration

Daftar is inspired by [offidia](https://github.com/cr545l/offidia) by Dong-hun Lim, a complete note-taking app in a single HTML file. I started from its simple layout and flow, then wrote Daftar's code, icons and styling separately. Thank you, Dong-hun!

## Licence

Daftar is free for personal and other noncommercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it under those terms. **Commercial use is not allowed.**

You can read the source, but this isn't an open source licence. This section is only a summary, and the [LICENSE](LICENSE) file is what counts.

Software and fonts made by other people keep their own licences. They're listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [font-licenses.txt](src/view/public/font-licenses.txt).
