# Gradeline

A fast, private StudentVUE grade viewer. It shows recent grades first, a graph for each class,
and a history of every grade change. Hypothetical mode lets you try scores before they happen,
either exact or as a ± range, and the calculator tells you the exact score you need for a goal.

**Use it at https://gradeline.evanwang330.workers.dev.** Nothing to install.
**To learn the app, read [GUIDE.md](GUIDE.md).**

This repository is the version that runs on your own computer. The website runs the same page
with its own server code, which is not part of this repository.

## Run it on your own computer

Needs Node 20 or newer. There are no packages to install.

```
start.bat                 (or: node server.js)
```

It opens http://127.0.0.1:4780/. Keep the window open to keep checking for new grades.
[SETUP.md](SETUP.md) has the details.

Find your district by typing your town or ZIP code and picking it from the list. StudentVUE's own
district finder only takes ZIP codes, so a town is turned into one of its ZIP codes first, using
`public/towns.json`. That file is built from the GeoNames US postal code list (CC BY 4.0) by
`tools/make-towns.js`.

## How privacy works

- Your browser talks only to the program on your computer, and that program talks only to your
  district's StudentVUE server.
- If you tick "Stay signed in", your login is saved encrypted and locked to your Windows account.
- Your grade history is kept in your browser, with a second encrypted copy next to the saved
  login, so clearing the browser loses nothing.
- Nothing is sent anywhere else. There are no ads, trackers or outside scripts.

StudentVUE's interfaces are unofficial, and a district can change or block them. Gradeline is not
made by or affiliated with Edupoint.

## Tests

```
node --test               grade math and the local server, against a pretend district
```

To try everything without a real account, run `npm run dev:fake`, open http://127.0.0.1:4791 and
sign in with district `http://127.0.0.1:4790`, username `demo`, password `demo-pass`. Open
`http://127.0.0.1:4790/__bump` to post a pretend grade.

## Layout

| Path | What it is |
|---|---|
| `server.js` | The program that runs on your computer |
| `lib/studentvue.js` | Talking to StudentVUE and the district finder |
| `public/index.html` | The page shell: landing page, sign-in, sidebar, search, dialogs |
| `public/style.css` | All styles: Glass, Flat and Performance, dark and light |
| `public/app.js` | Screens and interaction. Keeps the grade history |
| `public/core.js` | Grade math: parsing, weighted grades, forecasts, history, backups, search. Unit-tested |
| `public/charts.js` | Hand-drawn SVG charts |
| `public/glass.js` | Liquid glass: draws the lens for each panel, for browsers that can bend a backdrop |
| `public/classic.js`, `fun.js` | Easter eggs, loaded only when found |
| `public/towns.json`, `tools/make-towns.js` | Town names to ZIP codes (GeoNames, CC BY 4.0) |
| `tools/dev-fake.js` | A pretend district for trying everything without a real account |

## License

MIT. See [LICENSE](LICENSE).
