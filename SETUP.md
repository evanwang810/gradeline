# Running Gradeline on your own computer

The easiest way to use Gradeline is the website: https://gradeline.evanwang330.workers.dev

To run it on your own computer instead, you need **Node.js 20 or newer** (nodejs.org, the "LTS"
download). To check, open a terminal in this folder and run `node --version`.

1. Double-click **`start.bat`**, or run `npm start` in a terminal in this folder.
2. Your browser opens http://127.0.0.1:4780.
3. Type your town or ZIP code, pick your district, and sign in with your StudentVUE username and
   password. Tick "Stay signed in" if you want it to remember you.

Leave the window open while you want grades checked. Your login is saved encrypted and locked to
your Windows account, in `%LOCALAPPDATA%\Gradeline`.

## If something goes wrong

- **Sign-in fails with "Could not reach the district server".** Check the district address.
  The town search fills it in for you.
- **"The district did not finish the sign-in".** Your school probably signs in through Google,
  Microsoft or ClassLink. Gradeline needs a StudentVUE username and password.
