/**
 * Help & Guides — written for someone who has never used BlueNova or Tally.
 * Each text is { en, gu }. Block types: p (paragraph), steps (numbered), list (bullets),
 * table ({ head, rows }), tip (green box), warn (amber box), where ("Screen → Button" path).
 * Keep sentences short and plain. When a button or screen is renamed, update it here too.
 */

const T = (en, gu) => ({ en, gu });

export const GUIDES = [
  // ------------------------------------------------------------------ 1
  {
    id: 'start',
    icon: 'Compass',
    title: T('Start here — how BlueNova works', 'અહીંથી શરૂ કરો — BlueNova કેવી રીતે કામ કરે છે'),
    summary: T('The daily flow in 6 simple steps.', 'રોજનું કામ 6 સરળ પગલાંમાં.'),
    blocks: [
      { type: 'p', text: T(
        'BlueNova keeps your bills, stock and money in one place. Everything you save here can also go into Tally (the accounting software your CA uses), so nobody has to type the same bill twice.',
        'BlueNova તમારા બિલ, સ્ટોક અને પૈસાનો હિસાબ એક જ જગ્યાએ રાખે છે. અહીં સેવ કરેલું બધું Tally (તમારા CA નું એકાઉન્ટિંગ સોફ્ટવેર) માં પણ જઈ શકે છે, એટલે કોઈને એક જ બિલ બે વાર લખવું પડતું નથી.') },
      { type: 'steps', items: [
        T('Buying goods: enter the supplier\'s bill in Purchase Bills. Stock goes up by itself.', 'માલ ખરીદો: સપ્લાયરનું બિલ Purchase Bills માં લખો. સ્ટોક આપમેળે વધે છે.'),
        T('Selling: make the bill in New Bill. Stock goes down by itself. Print it or send it on WhatsApp.', 'વેચાણ: New Bill માં બિલ બનાવો. સ્ટોક આપમેળે ઘટે છે. છાપો અથવા WhatsApp પર મોકલો.'),
        T('Goods come back: use Returns & Notes (credit note for a customer, debit note to a supplier).', 'માલ પાછો આવે: Returns & Notes વાપરો (ગ્રાહક માટે ક્રેડિટ નોટ, સપ્લાયર માટે ડેબિટ નોટ).'),
        T('Money in or out: Payments & Udhaar — receive from customers, pay suppliers, write shop expenses.', 'પૈસા આવે કે જાય: Payments & Udhaar — ગ્રાહક પાસેથી લો, સપ્લાયરને ચૂકવો, દુકાનનો ખર્ચ લખો.'),
        T('Tally: bills go to Tally automatically (agent) or by file. See the two Tally guides.', 'Tally: બિલ આપમેળે (એજન્ટ) અથવા ફાઇલથી Tally માં જાય છે. Tally ના બે માર્ગદર્શન જુઓ.'),
        T('Every month: send your CA the files listed in "What to send to your CA".', 'દર મહિને: "CA ને શું મોકલવું" માં લખેલી ફાઇલો તમારા CA ને મોકલો.')
      ] },
      { type: 'tip', text: T('Press Ctrl + K (or the search button) to find any bill, customer or item quickly.', 'કોઈ પણ બિલ, ગ્રાહક કે આઇટમ ઝડપથી શોધવા Ctrl + K (અથવા શોધ બટન) દબાવો.') }
    ]
  },

  // ------------------------------------------------------------------ 2
  {
    id: 'files',
    icon: 'FolderDown',
    title: T('Which file do I download? (all files in one list)', 'કઈ ફાઇલ ડાઉનલોડ કરવી? (બધી ફાઇલો એક યાદીમાં)'),
    summary: T('Every file BlueNova can give you, where to find it, and who needs it.', 'BlueNova જે ફાઇલો આપે છે તે બધી, ક્યાં મળે, અને કોને જોઈએ.'),
    blocks: [
      { type: 'p', text: T('Pick the dates on the screen first (for example "This month"). The file contains only those dates.', 'પહેલાં સ્ક્રીન પર તારીખ પસંદ કરો (દા.ત. "આ મહિનો"). ફાઇલમાં ફક્ત એ તારીખો જ આવે છે.') },
      { type: 'table',
        head: [T('What you need', 'તમને શું જોઈએ'), T('Where (screen → button)', 'ક્યાં (સ્ક્રીન → બટન)'), T('File', 'ફાઇલ'), T('Who uses it', 'કોણ વાપરે')],
        rows: [
          [T('All sales bills with GST, like a register', 'GST સાથે બધા વેચાણ બિલ, રજિસ્ટર જેવું'), T('Invoices → Sales register (Excel)', 'Invoices → Sales register (Excel)'), T('Excel (.xlsx)', 'Excel (.xlsx)'), T('CA ✅ , you', 'CA ✅ , તમે')],
          [T('All purchase bills with GST (ITC)', 'GST (ITC) સાથે બધા ખરીદી બિલ'), T('Purchase Bills → Purchase register (Excel)', 'Purchase Bills → Purchase register (Excel)'), T('Excel (.xlsx)', 'Excel (.xlsx)'), T('CA ✅ , you', 'CA ✅ , તમે')],
          [T('GST return figures: HSN, B2B, B2C, rate-wise', 'GST રિટર્નના આંકડા: HSN, B2B, B2C, દર પ્રમાણે'), T('Reports & GST → GST Summary → HSN CSV / B2B CSV / B2C CSV', 'Reports & GST → GST Summary → HSN CSV / B2B CSV / B2C CSV'), T('CSV (opens in Excel)', 'CSV (Excel માં ખૂલે)'), T('CA ✅ (GSTR-1)', 'CA ✅ (GSTR-1)')],
          [T('Put bills into Tally without the agent', 'એજન્ટ વગર બિલ Tally માં નાખવા'), T('Settings → Tally & CA → Send to Tally by file → Step 1 and Step 2', 'Settings → Tally & CA → Send to Tally by file → Step 1 અને Step 2'), T('Tally XML (.xml) — 2 files', 'Tally XML (.xml) — 2 ફાઇલ'), T('CA or you, inside Tally ✅', 'CA અથવા તમે, Tally ની અંદર ✅')],
          [T('One bill into Tally', 'એક બિલ Tally માં'), T('Invoices → the bill row → Tally XML button', 'Invoices → બિલની લાઇન → Tally XML બટન'), T('Tally XML (.xml)', 'Tally XML (.xml)'), T('CA (rarely)', 'CA (ક્યારેક)')],
          [T('Stock: opening, in, out, closing per item', 'સ્ટોક: દરેક આઇટમનો શરૂઆત, આવક, જાવક, બંધ'), T('Stock Register → Export CSV', 'Stock Register → Export CSV'), T('CSV', 'CSV'), T('You, CA (year end)', 'તમે, CA (વર્ષના અંતે)')],
          [T('One customer\'s or supplier\'s account', 'એક ગ્રાહક કે સપ્લાયરનું ખાતું'), T('Customers (or Payments & Udhaar) → page button "Account statement" → Print / Save PDF', 'Customers (અથવા Payments & Udhaar) → પાનાનું બટન "Account statement" → Print / Save PDF'), T('PDF / print', 'PDF / પ્રિન્ટ'), T('Customer, supplier, CA', 'ગ્રાહક, સપ્લાયર, CA')],
          [T('List of items / customers / suppliers', 'આઇટમ / ગ્રાહક / સપ્લાયરની યાદી'), T('Items (Medicines DB), Customers or Suppliers → Export Excel', 'Items (Medicines DB), Customers અથવા Suppliers → Export Excel'), T('Excel (.xlsx)', 'Excel (.xlsx)'), T('You (to edit and import back)', 'તમે (સુધારીને પાછું ઇમ્પોર્ટ કરવા)')],
          [T('Expired / expiring stock list', 'એક્સપાયર / એક્સપાયર થવાનો સ્ટોક'), T('Expiry Stock → CSV', 'Expiry Stock → CSV'), T('CSV', 'CSV'), T('You, company rep', 'તમે, કંપની પ્રતિનિધિ')],
          [T('Medicines register (Schedule H)', 'દવાનું રજિસ્ટર (Schedule H)'), T('Reports & GST → Schedule H → CSV', 'Reports & GST → Schedule H → CSV'), T('CSV', 'CSV'), T('Drug inspector', 'ડ્રગ ઇન્સ્પેક્ટર')],
          [T('Full safety copy of the shop data', 'દુકાનના ડેટાની પૂરી સલામતી નકલ'), T('Settings → Backup & Audit Log → Download backup file', 'Settings → Backup & Audit Log → Download backup file'), T('Backup (.json)', 'બેકઅપ (.json)'), T('Only you ❌ not for CA', 'ફક્ત તમે ❌ CA માટે નહીં')]
        ] },
      { type: 'warn', text: T('The backup file (.json) is only for keeping your data safe or moving it to another computer. It does not open in Excel or Tally. Never send it to anyone.', 'બેકઅપ ફાઇલ (.json) ફક્ત ડેટા સલામત રાખવા કે બીજા કમ્પ્યુટરમાં લઈ જવા માટે છે. એ Excel કે Tally માં ખૂલતી નથી. કોઈને મોકલશો નહીં.') }
    ]
  },

  // ------------------------------------------------------------------ 3
  {
    id: 'ca',
    icon: 'Briefcase',
    title: T('What to send to your CA (every month)', 'તમારા CA ને શું મોકલવું (દર મહિને)'),
    summary: T('A simple checklist. Most CAs need 3 files.', 'સરળ ચેકલિસ્ટ. મોટા ભાગના CA ને 3 ફાઇલ જોઈએ.'),
    blocks: [
      { type: 'p', text: T('After the month ends (for example on the 2nd of the next month), choose last month\'s dates and download:', 'મહિનો પૂરો થાય પછી (દા.ત. આગલા મહિનાની 2 તારીખે), ગયા મહિનાની તારીખો પસંદ કરી આ ડાઉનલોડ કરો:') },
      { type: 'steps', items: [
        T('Sales register (Excel) — from Invoices.', 'Sales register (Excel) — Invoices માંથી.'),
        T('Purchase register (Excel) — from Purchase Bills.', 'Purchase register (Excel) — Purchase Bills માંથી.'),
        T('GST files: HSN CSV, B2B CSV, B2C CSV — from Reports & GST → GST Summary.', 'GST ફાઇલો: HSN CSV, B2B CSV, B2C CSV — Reports & GST → GST Summary માંથી.'),
        T('If your CA keeps your books in Tally and the agent is NOT running: also the two Tally files (Step 1 and Step 2) from Settings → Tally & CA.', 'જો CA તમારા ચોપડા Tally માં રાખે છે અને એજન્ટ ચાલુ નથી: Settings → Tally & CA માંથી બે Tally ફાઇલો (Step 1 અને Step 2) પણ.'),
        T('Attach the files to one email or WhatsApp message to your CA.', 'બધી ફાઇલો એક ઇમેઇલ કે WhatsApp મેસેજમાં CA ને મોકલો.')
      ] },
      { type: 'table',
        head: [T('File', 'ફાઇલ'), T('Send to CA?', 'CA ને મોકલવી?'), T('Why', 'કેમ')],
        rows: [
          [T('Sales / Purchase register (Excel)', 'Sales / Purchase register (Excel)'), T('✅ Yes', '✅ હા'), T('To check every bill and the GST', 'દરેક બિલ અને GST ચકાસવા')],
          [T('HSN / B2B / B2C CSV', 'HSN / B2B / B2C CSV'), T('✅ Yes', '✅ હા'), T('For the GSTR-1 return', 'GSTR-1 રિટર્ન માટે')],
          [T('Tally XML files (Step 1 + Step 2)', 'Tally XML ફાઇલો (Step 1 + Step 2)'), T('✅ Only if the agent is not used', '✅ ફક્ત એજન્ટ ન વાપરતા હો તો'), T('To put the bills straight into Tally', 'બિલ સીધા Tally માં નાખવા')],
          [T('Sales register CSV', 'Sales register CSV'), T('➖ Not needed', '➖ જરૂર નથી'), T('Same as the Excel register, plainer', 'Excel રજિસ્ટર જેવું જ, સાદું')],
          [T('Backup file (.json)', 'બેકઅપ ફાઇલ (.json)'), T('❌ Never', '❌ ક્યારેય નહીં'), T('It is your private full data copy', 'એ તમારા પૂરા ડેટાની ખાનગી નકલ છે')]
        ] },
      { type: 'tip', text: T('Even easier: add your CA as a team member with the role "CA / Accountant" (Settings → Security & Staff). The CA can then sign in and download these files whenever needed, but cannot change bills.', 'વધુ સરળ: CA ને "CA / Accountant" ભૂમિકા સાથે ટીમમાં ઉમેરો (Settings → Security & Staff). પછી CA જાતે સાઇન-ઇન કરી જરૂર પડે ત્યારે ફાઇલો ડાઉનલોડ કરી શકે, પણ બિલ બદલી શકે નહીં.') }
    ]
  },

  // ------------------------------------------------------------------ 4
  {
    id: 'formats',
    icon: 'FileQuestion',
    title: T('File types in simple words', 'ફાઇલના પ્રકાર સરળ શબ્દોમાં'),
    summary: T('Excel, CSV, XML, PDF, backup — what each one is for.', 'Excel, CSV, XML, PDF, બેકઅપ — દરેક શેના માટે.'),
    blocks: [
      { type: 'table',
        head: [T('File type', 'ફાઇલ પ્રકાર'), T('What it is', 'શું છે'), T('Opens in', 'શેમાં ખૂલે')],
        rows: [
          [T('Excel (.xlsx)', 'Excel (.xlsx)'), T('A neat sheet with headings and totals, ready to read and print', 'હેડિંગ અને ટોટલ સાથેની સુઘડ શીટ, વાંચવા-છાપવા તૈયાર'), T('Excel, Google Sheets', 'Excel, Google Sheets')],
          [T('CSV (.csv)', 'CSV (.csv)'), T('A plain table without colours. Good for GST tools and uploading', 'રંગ વગરનું સાદું ટેબલ. GST ટૂલ અને અપલોડ માટે સારું'), T('Excel, Google Sheets', 'Excel, Google Sheets')],
          [T('Tally XML (.xml)', 'Tally XML (.xml)'), T('A file only Tally understands. It creates the bills inside Tally', 'ફક્ત Tally સમજે તેવી ફાઇલ. એ Tally ની અંદર બિલ બનાવે છે'), T('TallyPrime (Import)', 'TallyPrime (Import)')],
          [T('PDF', 'PDF'), T('A printed page saved as a file', 'ફાઇલ તરીકે સેવ થયેલું છાપેલું પાનું'), T('Any phone or computer', 'કોઈ પણ ફોન કે કમ્પ્યુટર')],
          [T('Backup (.json)', 'બેકઅપ (.json)'), T('The complete data of one store, for safety', 'એક સ્ટોરનો આખો ડેટા, સલામતી માટે'), T('Only BlueNova (Restore)', 'ફક્ત BlueNova (Restore)')]
        ] },
      { type: 'warn', text: T('Tally cannot read an Excel register. To put bills into Tally use the agent or the Tally XML files — not Excel.', 'Tally Excel રજિસ્ટર વાંચી શકતું નથી. બિલ Tally માં નાખવા એજન્ટ અથવા Tally XML ફાઇલો વાપરો — Excel નહીં.') }
    ]
  },

  // ------------------------------------------------------------------ 5
  {
    id: 'tally-which',
    icon: 'GitCompare',
    title: T('Tally: automatic or by file — which one?', 'Tally: આપમેળે કે ફાઇલથી — કયું?'),
    summary: T('Choose once. Do not use both for the same month.', 'એક વાર પસંદ કરો. એક જ મહિના માટે બંને ન વાપરો.'),
    blocks: [
      { type: 'table',
        head: [T('', ''), T('Automatic (agent)', 'આપમેળે (એજન્ટ)'), T('By file (manual)', 'ફાઇલથી (હાથે)')],
        rows: [
          [T('How it works', 'કેવી રીતે'), T('A small program on the Tally computer sends every bill within about 30 seconds', 'Tally કમ્પ્યુટર પરનો નાનો પ્રોગ્રામ દરેક બિલ લગભગ 30 સેકન્ડમાં મોકલે'), T('You download 2 files and import them in Tally', 'તમે 2 ફાઇલ ડાઉનલોડ કરી Tally માં ઇમ્પોર્ટ કરો')],
          [T('Best when', 'ક્યારે સારું'), T('Tally is on your own shop computer', 'Tally તમારા દુકાનના કમ્પ્યુટર પર હોય'), T('Tally is with your CA, on another computer', 'Tally CA પાસે, બીજા કમ્પ્યુટર પર હોય')],
          [T('Edits and cancels', 'સુધારા અને રદ'), T('Updated in Tally by themselves', 'Tally માં આપમેળે સુધરે'), T('Make sure the CA has the latest file', 'CA પાસે છેલ્લી ફાઇલ છે તે ખાતરી કરો')],
          [T('Work for you', 'તમારે કેટલું કામ'), T('Set up once, then nothing', 'એક વાર સેટઅપ, પછી કંઈ નહીં'), T('A few clicks every month', 'દર મહિને થોડી ક્લિક')]
        ] },
      { type: 'warn', text: T('Use only ONE way for a period. If the agent already sent a month, do not import the files for that month again — Tally would show errors for bills it already has.', 'એક સમયગાળા માટે ફક્ત એક જ રીત વાપરો. જો એજન્ટે મહિનો મોકલી દીધો હોય તો એ મહિનાની ફાઇલો ફરી ઇમ્પોર્ટ ન કરો — Tally પહેલેથી હોય તેવા બિલ માટે ભૂલ બતાવશે.') }
    ]
  },

  // ------------------------------------------------------------------ 6
  {
    id: 'tally-auto',
    icon: 'RefreshCw',
    title: T('Send to Tally automatically (agent) — step by step', 'Tally માં આપમેળે મોકલો (એજન્ટ) — પગલે પગલે'),
    summary: T('Set up once on the computer where Tally runs.', 'Tally ચાલે છે તે કમ્પ્યુટર પર એક વાર સેટઅપ.'),
    blocks: [
      { type: 'p', text: T('Part A — in TallyPrime (on the computer where Tally runs):', 'ભાગ A — TallyPrime માં (જે કમ્પ્યુટર પર Tally ચાલે છે):') },
      { type: 'steps', items: [
        T('Open TallyPrime and open (load) your company.', 'TallyPrime ખોલો અને તમારી કંપની ખોલો (લોડ કરો).'),
        T('Press F1 (Help) → Settings → Connectivity → Client/Server configuration.', 'F1 (Help) → Settings → Connectivity → Client/Server configuration દબાવો.'),
        T('Set "TallyPrime acts as" = Both, "Enable ODBC" = Yes, "Port" = 9000. Save.', '"TallyPrime acts as" = Both, "Enable ODBC" = Yes, "Port" = 9000 રાખો. સેવ કરો.'),
        T('Close and open TallyPrime once again, and open the company.', 'TallyPrime બંધ કરી ફરી ખોલો, અને કંપની ખોલો.'),
        T('Write down the company name exactly as Tally shows it (spaces, capital letters, LLP…).', 'કંપનીનું નામ Tally બતાવે તેવું જ લખી લો (જગ્યા, મોટા અક્ષર, LLP…).')
      ] },
      { type: 'p', text: T('Part B — in BlueNova (Owner):', 'ભાગ B — BlueNova માં (માલિક):') },
      { type: 'where', text: T('Settings → Tally & CA', 'Settings → Tally & CA') },
      { type: 'steps', items: [
        T('Type the company name in "Company name exactly as in Tally".', '"Company name exactly as in Tally" માં કંપનીનું નામ લખો.'),
        T('Check the ledger names (Sales, CGST, SGST, IGST, Cash, Bank, Purchase…). They must match the ledgers in your Tally. If your CA already has ledgers, ask for their exact names. If a ledger does not exist, BlueNova creates it in Tally.', 'લેજરના નામ તપાસો (Sales, CGST, SGST, IGST, Cash, Bank, Purchase…). એ તમારા Tally ના લેજર જેવા જ હોવા જોઈએ. CA પાસે લેજર હોય તો તેમના ચોક્કસ નામ પૂછો. લેજર ન હોય તો BlueNova Tally માં બનાવે છે.'),
        T('Press "Save Tally settings".', '"Save Tally settings" દબાવો.'),
        T('Press "Create agent token" and copy the long code. It is shown only once (you can create a new one any time).', '"Create agent token" દબાવો અને લાંબો કોડ કૉપિ કરો. એ ફક્ત એક વાર દેખાય છે (નવો ગમે ત્યારે બનાવી શકાય).')
      ] },
      { type: 'p', text: T('Part C — start the agent on the Tally computer:', 'ભાગ C — Tally કમ્પ્યુટર પર એજન્ટ ચાલુ કરો:') },
      { type: 'steps', items: [
        T('Install Node.js (LTS) from nodejs.org on that computer (only once).', 'એ કમ્પ્યુટર પર nodejs.org પરથી Node.js (LTS) ઇન્સ્ટોલ કરો (ફક્ત એક વાર).'),
        T('Copy the BlueNova folder to that computer. Open the file named .env in Notepad.', 'BlueNova ફોલ્ડર એ કમ્પ્યુટર પર કૉપિ કરો. .env નામની ફાઇલ Notepad માં ખોલો.'),
        T('Fill in: SERVER_URL = your BlueNova address (online: https://bluenova-billing-system.onrender.com — same computer offline: http://localhost:5000), AGENT_TOKEN = the code you copied, TALLY_URL = http://localhost:9000. Save.', 'ભરો: SERVER_URL = તમારું BlueNova સરનામું (ઓનલાઇન: https://bluenova-billing-system.onrender.com — એ જ કમ્પ્યુટર ઑફલાઇન: http://localhost:5000), AGENT_TOKEN = કૉપિ કરેલો કોડ, TALLY_URL = http://localhost:9000. સેવ કરો.'),
        T('Double-click "Start-Tally-Agent.bat". A black window opens — keep it open (you can minimise it).', '"Start-Tally-Agent.bat" પર ડબલ-ક્લિક કરો. કાળી વિન્ડો ખૂલશે — ખુલ્લી રાખો (નાની કરી શકો).'),
        T('Optional: put a shortcut of that file in the Startup folder (Windows key + R, type shell:startup) so it starts with the computer.', 'વૈકલ્પિક: એ ફાઇલનો શોર્ટકટ Startup ફોલ્ડરમાં મૂકો (Windows key + R, shell:startup લખો) જેથી કમ્પ્યુટર સાથે ચાલુ થાય.')
      ] },
      { type: 'p', text: T('Part D — check it works:', 'ભાગ D — ચાલે છે તે તપાસો:') },
      { type: 'list', items: [
        T('The top bar of BlueNova shows "Tally online".', 'BlueNova ની ઉપરની પટ્ટીમાં "Tally online" દેખાય.'),
        T('Make a test bill. In Invoices its Tally column turns "Synced" within about 30 seconds.', 'ટેસ્ટ બિલ બનાવો. Invoices માં તેનો Tally કૉલમ લગભગ 30 સેકન્ડમાં "Synced" થાય.'),
        T('In Tally, open Day Book: the bill is there.', 'Tally માં Day Book ખોલો: બિલ ત્યાં હશે.')
      ] },
      { type: 'tip', text: T('Every day: open Tally with the company, and keep the agent window open. That is all. Purchases, returns, receipts, payments and expenses go to Tally too.', 'રોજ: કંપની સાથે Tally ખોલો અને એજન્ટ વિન્ડો ખુલ્લી રાખો. બસ એટલું જ. ખરીદી, પરત, રસીદ, ચુકવણી અને ખર્ચ પણ Tally માં જાય છે.') }
    ]
  },

  // ------------------------------------------------------------------ 7
  {
    id: 'tally-file',
    icon: 'FileDown',
    title: T('Send to Tally by file (manual) — step by step', 'ફાઇલથી Tally માં મોકલો (હાથે) — પગલે પગલે'),
    summary: T('2 files from BlueNova, 2 imports in Tally.', 'BlueNova માંથી 2 ફાઇલ, Tally માં 2 ઇમ્પોર્ટ.'),
    blocks: [
      { type: 'p', text: T('Part A — download the files from BlueNova (Owner or CA):', 'ભાગ A — BlueNova માંથી ફાઇલો ડાઉનલોડ કરો (માલિક કે CA):') },
      { type: 'where', text: T('Settings → Tally & CA → Send to Tally by file', 'Settings → Tally & CA → Send to Tally by file') },
      { type: 'steps', items: [
        T('Choose the dates (for example "Last month").', 'તારીખ પસંદ કરો (દા.ત. "ગયો મહિનો").'),
        T('Keep all boxes ticked: sales, purchases, notes, receipts/payments.', 'બધા ખાના ટિક રાખો: વેચાણ, ખરીદી, નોટ, રસીદ/ચુકવણી.'),
        T('Press "Step 1: Masters file". A file ending in "1-masters.xml" is downloaded. (Masters = ledgers of parties, GST, and the items.)', '"Step 1: Masters file" દબાવો. "1-masters.xml" વાળી ફાઇલ ડાઉનલોડ થશે. (Masters = પાર્ટીના લેજર, GST, અને આઇટમ.)'),
        T('Press "Step 2: Vouchers file". A file ending in "2-vouchers.xml" is downloaded. (Vouchers = the bills, notes and payments.)', '"Step 2: Vouchers file" દબાવો. "2-vouchers.xml" વાળી ફાઇલ ડાઉનલોડ થશે. (Vouchers = બિલ, નોટ અને ચુકવણી.)'),
        T('If Tally is on another computer, send both files to that computer (email, WhatsApp, pen drive).', 'Tally બીજા કમ્પ્યુટર પર હોય તો બંને ફાઇલો ત્યાં મોકલો (ઇમેઇલ, WhatsApp, પેન ડ્રાઇવ).')
      ] },
      { type: 'p', text: T('Part B — import in TallyPrime (always Step 1 first):', 'ભાગ B — TallyPrime માં ઇમ્પોર્ટ કરો (હંમેશાં પહેલાં Step 1):') },
      { type: 'steps', items: [
        T('Open TallyPrime and open the right company.', 'TallyPrime ખોલો અને સાચી કંપની ખોલો.'),
        T('Press Alt + O (Import) → Masters. In "File path" choose the Step 1 file. For "Behaviour of import" choose "Ignore Duplicates". Press Enter to import.', 'Alt + O (Import) → Masters દબાવો. "File path" માં Step 1 ની ફાઇલ પસંદ કરો. "Behaviour of import" માં "Ignore Duplicates" પસંદ કરો. ઇમ્પોર્ટ માટે Enter દબાવો.'),
        T('Press Alt + O (Import) → Transactions. Choose the Step 2 file. Press Enter to import.', 'Alt + O (Import) → Transactions દબાવો. Step 2 ની ફાઇલ પસંદ કરો. ઇમ્પોર્ટ માટે Enter દબાવો.'),
        T('Tally shows how many were imported. Open Day Book to see the bills.', 'Tally બતાવશે કેટલા ઇમ્પોર્ટ થયા. બિલ જોવા Day Book ખોલો.')
      ] },
      { type: 'warn', text: T('Import each month only once. Importing the same file again gives "already exists" errors (nothing is doubled, but it is confusing).', 'દરેક મહિનો ફક્ત એક વાર ઇમ્પોર્ટ કરો. એ જ ફાઇલ ફરી ઇમ્પોર્ટ કરવાથી "already exists" ભૂલ આવે (કંઈ બમણું થતું નથી, પણ ગૂંચવણ થાય).') },
      { type: 'tip', text: T('Only sales bills for a few days? Invoices → "Tally XML (all shown)" gives the bills shown on the screen. Import it the same way (Transactions) — but import the Step 1 masters file first if the customers are new in Tally.', 'થોડા દિવસના ફક્ત વેચાણ બિલ? Invoices → "Tally XML (all shown)" સ્ક્રીન પર દેખાતા બિલ આપે છે. એ જ રીતે ઇમ્પોર્ટ કરો (Transactions) — પણ ગ્રાહકો Tally માં નવા હોય તો પહેલાં Step 1 masters ફાઇલ ઇમ્પોર્ટ કરો.') }
    ]
  },

  // ------------------------------------------------------------------ 8
  {
    id: 'tally-problems',
    icon: 'LifeBuoy',
    title: T('Tally problems and what to do', 'Tally ની તકલીફો અને શું કરવું'),
    summary: T('The common messages and the fix for each.', 'સામાન્ય મેસેજ અને દરેકનો ઉપાય.'),
    blocks: [
      { type: 'table',
        head: [T('You see', 'તમને દેખાય'), T('What to do', 'શું કરવું')],
        rows: [
          [T('"Tally offline" in the top bar', 'ઉપરની પટ્ટીમાં "Tally offline"'), T('Start "Start-Tally-Agent.bat" on the Tally computer and keep its window open.', 'Tally કમ્પ્યુટર પર "Start-Tally-Agent.bat" ચાલુ કરો અને વિન્ડો ખુલ્લી રાખો.')],
          [T('"Tally: company not open"', '"Tally: company not open"'), T('Open TallyPrime and load the company. The name must match Settings → Tally & CA exactly.', 'TallyPrime ખોલી કંપની લોડ કરો. નામ Settings → Tally & CA જેવું જ હોવું જોઈએ.')],
          [T('"Tally closed"', '"Tally closed"'), T('Open TallyPrime. Check F1 → Settings → Connectivity → port 9000.', 'TallyPrime ખોલો. F1 → Settings → Connectivity → port 9000 તપાસો.')],
          [T('A bill shows "Failed" with a reason', 'બિલ પર કારણ સાથે "Failed"'), T('Read the reason under it (often a wrong ledger name). Fix it in Settings → Tally & CA, then press Retry on the bill.', 'નીચે લખેલું કારણ વાંચો (ઘણી વાર ખોટું લેજર નામ). Settings → Tally & CA માં સુધારો, પછી બિલ પર Retry દબાવો.')],
          [T('Agent window says the token is wrong', 'એજન્ટ વિન્ડો કહે token ખોટો છે'), T('Create a new agent token in BlueNova, paste it in the .env file, start the agent again.', 'BlueNova માં નવો agent token બનાવો, .env ફાઇલમાં પેસ્ટ કરો, એજન્ટ ફરી ચાલુ કરો.')],
          [T('File import: "already exists"', 'ફાઇલ ઇમ્પોર્ટ: "already exists"'), T('That bill is already in Tally (imported before or sent by the agent). Nothing to do.', 'એ બિલ પહેલેથી Tally માં છે (અગાઉ ઇમ્પોર્ટ કે એજન્ટે મોકલ્યું). કંઈ કરવાનું નથી.')],
          [T('File import: ledger "does not exist"', 'ફાઇલ ઇમ્પોર્ટ: લેજર "does not exist"'), T('Import the Step 1 (masters) file first, then the Step 2 file again.', 'પહેલાં Step 1 (masters) ફાઇલ ઇમ્પોર્ટ કરો, પછી Step 2 ફાઇલ ફરી.')]
        ] }
    ]
  },

  // ------------------------------------------------------------------ 9
  {
    id: 'backup',
    icon: 'ShieldCheck',
    title: T('Keep your data safe (backups)', 'તમારો ડેટા સલામત રાખો (બેકઅપ)'),
    summary: T('BlueNova saves a copy every day. Download one every week too.', 'BlueNova દરરોજ નકલ સાચવે છે. દર અઠવાડિયે એક ડાઉનલોડ પણ કરો.'),
    blocks: [
      { type: 'list', items: [
        T('Automatic: a copy of each store is saved every day (online: inside the database, last 7 days; on a shop computer: in the backups folder, last 30 days).', 'આપમેળે: દરેક સ્ટોરની નકલ રોજ સચવાય છે (ઓનલાઇન: ડેટાબેઝમાં, છેલ્લા 7 દિવસ; દુકાનના કમ્પ્યુટર પર: backups ફોલ્ડરમાં, છેલ્લા 30 દિવસ).'),
        T('Every week: Settings → Backup & Audit Log → "Download backup file". Keep it on a pen drive or Google Drive.', 'દર અઠવાડિયે: Settings → Backup & Audit Log → "Download backup file". પેન ડ્રાઇવ કે Google Drive પર રાખો.'),
        T('To bring data back: same screen → "Restore from file…" (Owner only). It replaces this store\'s data with the file.', 'ડેટા પાછો લાવવા: એ જ સ્ક્રીન → "Restore from file…" (ફક્ત માલિક). એ આ સ્ટોરનો ડેટા ફાઇલથી બદલે છે.')
      ] },
      { type: 'warn', text: T('A backup file has all your customers, rates and bills. Keep it private; do not send it to your CA.', 'બેકઅપ ફાઇલમાં તમારા બધા ગ્રાહક, ભાવ અને બિલ છે. ખાનગી રાખો; CA ને ન મોકલો.') }
    ]
  },

  // ------------------------------------------------------------------ 10
  {
    id: 'excel-import',
    icon: 'Sheet',
    title: T('Add many items or customers from Excel', 'Excel માંથી ઘણી આઇટમ કે ગ્રાહકો ઉમેરો'),
    summary: T('Download the template, fill it, check, import.', 'ટેમ્પ્લેટ ડાઉનલોડ કરો, ભરો, ચકાસો, ઇમ્પોર્ટ કરો.'),
    blocks: [
      { type: 'steps', items: [
        T('Open Items (or Customers / Suppliers) → "Import Excel" → "Download template".', 'Items (અથવા Customers / Suppliers) → "Import Excel" → "Download template" ખોલો.'),
        T('Fill one row per item in Excel. Do not change the column names. Save the file.', 'Excel માં એક આઇટમ માટે એક લાઇન ભરો. કૉલમના નામ ન બદલો. ફાઇલ સેવ કરો.'),
        T('Choose the file and press "1. Check file". BlueNova shows any mistakes (row and reason) — nothing is saved yet.', 'ફાઇલ પસંદ કરી "1. Check file" દબાવો. BlueNova ભૂલ (લાઇન અને કારણ) બતાવે છે — હજી કંઈ સેવ થતું નથી.'),
        T('Fix any mistakes, then press "2. Import now".', 'ભૂલ સુધારો, પછી "2. Import now" દબાવો.')
      ] },
      { type: 'tip', text: T('To change prices of many items: Export Excel, change the prices, import the same file back. Stock is never doubled by importing again.', 'ઘણી આઇટમના ભાવ બદલવા: Export Excel, ભાવ બદલો, એ જ ફાઇલ પાછી ઇમ્પોર્ટ કરો. ફરી ઇમ્પોર્ટ કરવાથી સ્ટોક ક્યારેય બમણો થતો નથી.') }
    ]
  },

  // ------------------------------------------------------------------ 11
  {
    id: 'install',
    icon: 'Smartphone',
    title: T('Use BlueNova on a phone or as an app', 'ફોન પર કે એપ તરીકે BlueNova વાપરો'),
    summary: T('Add the BlueNova icon to your phone or computer.', 'તમારા ફોન કે કમ્પ્યુટર પર BlueNova આઇકોન મૂકો.'),
    blocks: [
      { type: 'list', items: [
        T('Android (Chrome): open BlueNova → menu (⋮) → "Add to Home screen" / "Install app".', 'Android (Chrome): BlueNova ખોલો → મેનુ (⋮) → "Add to Home screen" / "Install app".'),
        T('iPhone (Safari): open BlueNova → Share → "Add to Home Screen".', 'iPhone (Safari): BlueNova ખોલો → Share → "Add to Home Screen".'),
        T('Computer (Chrome / Edge): open BlueNova → the install icon (⊕) in the address bar → Install.', 'કમ્પ્યુટર (Chrome / Edge): BlueNova ખોલો → સરનામા પટ્ટીમાં install આઇકોન (⊕) → Install.'),
        T('Shop computer (offline edition): double-click "Create-Desktop-Shortcut.bat" once.', 'દુકાનનું કમ્પ્યુટર (ઑફલાઇન આવૃત્તિ): "Create-Desktop-Shortcut.bat" પર એક વાર ડબલ-ક્લિક કરો.')
      ] },
      { type: 'tip', text: T('Several people on one counter computer? Use the account menu → "Switch user". Each person types their own password.', 'એક કાઉન્ટર કમ્પ્યુટર પર ઘણા લોકો? ખાતા મેનુ → "Switch user" વાપરો. દરેક પોતાનો પાસવર્ડ લખે.') }
    ]
  }
];

/** Which guides each role sees (the server enforces the real permissions). */
export const GUIDES_FOR = {
  owner: GUIDES.map(g => g.id),
  ca: ['start', 'files', 'ca', 'formats', 'tally-which', 'tally-auto', 'tally-file', 'tally-problems', 'install'],
  salesperson: ['start', 'formats', 'install']
};
