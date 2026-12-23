# CELLSEQ for the TrimUI Smart Pro

A spreadsheet that plays. Numbers in cells are notes, letters are operators that move them around, and you can load a CSV, an Excel workbook or a picture and hear it. This is the desktop CELLSEQ app running on a handheld, with a built-in 16-channel synth.

![screen](docs/screen.png)

## Please read first: shared as-is, early version

A hobby project given away to use, learn from and change. **No support, no updates, no promise it will work on your device.** It runs on a Smart Pro, but **not every feature has been tried there yet**, and battery use has not been measured.

**Independent project. Not affiliated with, or endorsed by, TrimUI or Microsoft.**

## Install

For the **TrimUI Smart Pro running Knulli**.

1. Download the zip from the **Releases** page and unzip it, or build it yourself (below).
2. Copy `CELLSEQ.sh` and the `cellseq` folder into `/userdata/roms/ports/` on the card.
3. Refresh the Ports list and start it.

## First five minutes

No example files are included. You start with an empty sheet and let **GEN** fill it.

1. Start CELLSEQ. An orange outline sits on **FILE**.
2. Move the outline to **GEN** with the **D-pad** (or point at it with the **left stick**) and press **A**.
3. Choose **Make grid** and press **A**. The sheet fills with numbers (notes) and letters (operators).
4. Press **A** on **GEN** again to close the panel, then press **Start**. It plays.
5. Open **GEN** and press **Make grid** again for a different one. **Start** stops.
6. Press **L2 + A** to edit cells. Move with the **D-pad**, press **A** to type, **Start** to enter. Hold **L2** and press **Right** or **Left** to change a number while it plays. **B** goes back to the buttons.
7. Press **Select** for the synth mixer (**Y** edits a channel's sound, **B** goes back).

To add a tab: from **FILE**, press **up** once to reach **+**, then **A**. To delete a tab: go to it with **L1** / **R1**, press **X**, choose **Close tab**. It does not ask first.

The full language and every menu are in **? Help** on the top bar.

## Loading your own CSV, Excel and picture files

**1. Copy the files** into this folder on the handheld:

    roms/ports/cellseq/data/

- **Over Wi-Fi:** turn on **SAMBA** (System Settings > Services). On a Mac use Finder > Go > Connect to Server > `smb://KNULLI`; on Windows type `\\KNULLI` in Explorer. Open `share`, then the folder above. The login is on [Knulli's network transfer page](https://knulli.org/play/add-games/network-transfer/).
- **With the SD card:** shut the handheld down, put the card in your computer and open the **SHARE** partition, then the folder above. If it does not show up, the partition is probably ext4, which Windows and macOS cannot read: use Wi-Fi.

**2. Open them in CELLSEQ.** From **FILE**, press **up** once to reach **+**, press **A**, then choose:

- **Open a CSV / Excel file as a tab...** for `.csv`, `.xlsx` and `.xls`
- **Open a picture as a tab...** for `.png`, `.jpg`, `.gif` and `.bmp` (experimental)

Pick the file and press **A**. To open a saved workbook (`.cellwb`), use **FILE > Open...**.

## Buttons

The D-pad moves between the buttons; an orange outline shows where you are.

| Button | Does |
|---|---|
| D-pad | move between buttons; in lists and menus, move the highlight |
| A | press the outlined button |
| B | back / close |
| L2 + A | edit cells (L2 + A or B to leave) |
| L1 / R1 | previous / next sheet tab (including MIXER) |
| X | options for the sheet tab |
| Start | play / stop |
| Select | synth mixer and sounds |
| Menu | FILE menu |
| Menu + Start | quit (L2 + R2 + Start also works) |
| Left stick | pointer (the mouse); A clicks |
| L2 + Left / Right | move a level slider |
| L2 + X / L2 + Y | undo / redo |
| L2 + stick | scroll |

**While editing cells:** D-pad moves, R2 + D-pad selects more, A or Y types, L2 + Left / Right changes the number, L2 + B clears, X opens the cell menu.

On-screen keyboard: **A** type, **B** delete, **Start** enter, **Select** cancel.

## Differences from the desktop app

- Sound comes from the built-in synth only. No MIDI out to other gear and no Ableton Link.
- **GEN** (make a grid from real-world data) is a Python script, so the handheld needs `python3` with `numpy`. Without them GEN says so and the rest still works.
- No drag and drop.

## ON AIR

**ON AIR** sends the synth live to [nullband.org](https://nullband.org), which is **public: anyone can listen**. It asks twice before going live and never starts on its own.

## Build

    ./build.sh                                   # your computer: cd build && ./cellseq
    LAME_DIR=/path/to/static/lame ./build.sh arm # Smart Pro, into build/smartpro/

Needs SDL2; the handheld build also needs [zig](https://ziglang.org). Without LAME, ON AIR is left out.

## How it works

`app/src` is the desktop app as it is (HTML and JavaScript). `src/` and `web/` stand in for the browser: they lay the page out, draw it, read files and pass the app's MIDI to the synth, using [QuickJS](https://bellard.org/quickjs/).

## Data used by GEN

`app/tools/pool.json` holds short, rescaled extracts: earthquakes (USGS), solar wind and X-ray flux (NOAA SWPC), Victorian electricity demand and price (AEMO), and Melbourne pedestrian counts (City of Melbourne, CC BY 4.0).

## Licences

MIT (see `LICENSE`). Bundled: QuickJS (MIT), SheetJS (Apache 2.0), stb (public domain / MIT), DejaVu fonts, and in the handheld build the LAME MP3 encoder (LGPL). Texts are in `Licenses/`.
