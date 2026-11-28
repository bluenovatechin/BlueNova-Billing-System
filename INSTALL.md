# BlueNova Billing — Installing at a store (offline, one PC)

Each store gets its own copy of BlueNova and its own local database. No internet is needed for daily billing (only once, during installation).

## 1. What to install (once per PC)

1. **Node.js LTS** (version 18 or newer). Download it from nodejs.org and install it with the default options.
2. **MongoDB Community Server**. Download it from mongodb.com/try/download/community.
   - In the installer, choose **Complete** and keep **"Install MongoD as a Service"** ticked.
   - After installing, open `services.msc` and check that **MongoDB Server** is *Running* with Startup type *Automatic*.
3. Copy the **BlueNova folder** to the PC, for example `C:\BlueNova`. Leave out `node_modules` and `.env` if you copy it from another store.

## 2. First start

1. Double-click **`Start-BlueNova.bat`**.
   - The first run installs packages and builds the screens. This needs internet once and takes a few minutes.
   - It creates `.env` from `.env.example`.
2. The browser opens `http://localhost:5000` and shows **"Set up your store"**. Enter:
   - the name
   - the store type (Pharma / Grocery / Apparel / Electronics / General)
   - the state
   - the GSTIN
   - the invoice prefix
3. Go to **Settings & Backup** and fill in:
   - licence numbers, bank / UPI details and pharmacist (these print on bills)
   - **Security & Staff → set an Owner PIN.** Without a PIN, anyone at the counter can switch to Owner.
4. Add items under **Items** (opening stock) or enter your first **Purchase Bill**. Then start billing.

To start BlueNova automatically, put a shortcut to `Start-BlueNova.bat` in the Startup folder: press `Win + R`, type `shell:startup`, and press Enter.

**Desktop icon:** double-click `Create-Desktop-Shortcut.bat` once — a "BlueNova Billing" shortcut with the BlueNova logo appears on the desktop.
You can also open BlueNova in Chrome or Edge and choose **Install app** (⊕ in the address bar): it then opens in its own window with the BlueNova icon in the Start menu and taskbar.

## 3. Daily use

- Keep the black **BlueNova server window** open while billing. Close it at the end of the day.
- **Billing keys:**
  - `F8` saves the bill
  - `F9` saves and prints
  - `Insert` adds a new row
  - you can type the item name or scan its barcode
- **Mistake on a bill:** the Owner uses *Invoices History → Edit* or *Cancel*. If the goods were already delivered, record a *Sales Return* instead.
- **Stock corrections:** use *Items → Adjust stock* and give a reason. Every change is logged in the Stock Register.

## 4. Backups (important — there is no cloud copy)

- A backup of every store is written **automatically each day** to the `backups` folder; the last 30 are kept.
- To keep them on another drive, set `BACKUP_DIR` in `.env`, for example `D:\BlueNova-Backups` or a Google Drive / OneDrive folder.
- **At least once a week, copy the backup folder to a pen drive.**
- To back up right away, use *Settings → Backup & Audit Log → Backup now*, or run `npm run backup`.
- To restore: *Settings → Backup & Audit Log → Restore from file*, then type the store name to confirm. A safety copy of the current data is saved first.

## 5. Tally (optional)

1. In TallyPrime: *F1 Help → Settings → Connectivity*. Set *TallyPrime acts as* = **Server** and port = **9000**. Open the company.
2. In BlueNova: *Settings → Tally & CA*.
   - Enter the company name exactly as it appears in Tally.
   - Check the ledger names.
   - Click **Create agent token** and copy the token.
3. On the PC that runs Tally:
   - Put the token in `.env` as `AGENT_TOKEN=...`.
   - If BlueNova runs on a different PC, also set `SERVER_URL=http://<billing-PC-IP>:5000`.
4. Double-click **`Start-Tally-Agent.bat`**. The BlueNova top bar shows **Tally: Online**. Bills, purchases, returns, receipts and expenses are then sent every 30 seconds.
5. If a document fails, *Invoices History* (or the matching screen) shows the reason. Fix it in Tally (for example a missing ledger), then click **Retry**.

## 6. More than one billing counter (optional)

- On the main PC, set `HOST=0.0.0.0` in `.env` and allow port 5000 through Windows Firewall when Windows asks.
- On the other counters, open `http://<main-PC-IP>:5000` in the browser.
- **Set an Owner PIN first.** Counters then work as *Salesman* unless the Owner PIN is entered.

## 7. Troubleshooting

| Problem | Fix |
|---|---|
| "MongoDB is not reachable" | Open `services.msc` and start **MongoDB Server** |
| "Port 5000 is already in use" | BlueNova is already running; open `http://localhost:5000` |
| Forgot the Owner PIN | On the billing PC, open a command prompt in the BlueNova folder and run `npm run reset-pin` |
| Screens not built | Run `npm run setup` (needs internet once) |
| Check the whole system | `npm test` (logic) and `npm run test:e2e` (full flow on a temporary database) |
