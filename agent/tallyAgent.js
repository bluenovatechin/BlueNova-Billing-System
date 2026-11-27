#!/usr/bin/env node
/**
 * @file agent/tallyAgent.js
 * Local PC Tally Agent.
 *
 * Runs on the CA's PC next to Tally. Every POLL_SECONDS it:
 *   1. asks the billing server for pending invoices (authenticated with AGENT_TOKEN),
 *   2. creates any missing masters in Tally (ledgers, units, stock items),
 *   3. imports each invoice as a Sales voucher (Create, or Alter if previously synced),
 *   4. reports synced / failed back to the server.
 *
 * Usage:
 *   node agent/tallyAgent.js            # poll forever
 *   node agent/tallyAgent.js --once     # one pass, then exit
 *
 * Env (.env in project root):
 *   SERVER_URL   default http://localhost:5000
 *   AGENT_TOKEN  raw agt_... token from POST /api/ca
 *   TALLY_URL    default http://localhost:9000
 *   POLL_SECONDS default 30
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const {
  buildMastersEnvelope,
  buildVoucherXml,
  buildPurchaseVoucherXml,
  buildReturnVoucherXml,
  buildPaymentReceiptXml,
  parseImportResponse
} = require('./tallyXml');

const SERVER_URL = process.env.SERVER_URL || 'http://localhost:5000';
const TALLY_URL = process.env.TALLY_URL || 'http://localhost:9000';
const AGENT_TOKEN = process.env.AGENT_TOKEN;
const POLL_SECONDS = Number(process.env.POLL_SECONDS || 30);
const ONCE = process.argv.includes('--once');
const INCLUDE_FAILED = process.argv.includes('--retry-failed');

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

async function postTally(xml, timeoutMs = 30000) {
  const res = await fetch(TALLY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=utf-8' },
    body: xml,
    signal: AbortSignal.timeout(timeoutMs)
  });
  return res.text();
}

async function listTallyCompanies() {
  const xml = `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>ClaudeCompanyList</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="ClaudeCompanyList"><TYPE>Company</TYPE><FETCH>NAME</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
  const text = await postTally(xml, 10000);
  return [...text.matchAll(/<COMPANY NAME="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
}

async function api(path, options = {}) {
  const res = await fetch(SERVER_URL + path, {
    ...options,
    headers: {
      Authorization: `Bearer ${AGENT_TOKEN}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Server ${res.status}: ${body.error || res.statusText}`);
  return body;
}

async function report(docId, status, error, response, docType = 'invoice') {
  await api(`/api/agent/ack`, {
    method: 'POST',
    body: JSON.stringify({ invoiceId: docId, docId, docType, status, error, tallyResponse: response })
  }).catch(() => {
    if (docType === 'invoice') {
      return api(`/api/agent/invoices/${docId}/result`, {
        method: 'POST',
        body: JSON.stringify({ status, error, response })
      });
    }
  });
}

async function sendHeartbeat(tallyRunning, openCompanies = []) {
  try {
    await api('/api/agent/heartbeat', {
      method: 'POST',
      body: JSON.stringify({ tallyRunning, openCompanies })
    });
  } catch (err) {
    // ignore non-critical heartbeat send error
  }
}

async function syncOnce() {
  let companies;
  try {
    companies = await listTallyCompanies();
    await sendHeartbeat(true, companies);
  } catch (err) {
    log(`Tally not reachable at ${TALLY_URL} (${err.message}). Is Tally open with a company loaded and the HTTP server on?`);
    await sendHeartbeat(false, []);
    return { synced: 0, failed: 0, skipped: true };
  }

  const batches = await api(`/api/agent/pending${INCLUDE_FAILED ? '?includeFailed=1' : ''}`);
  let synced = 0;
  let failed = 0;

  for (const { store, ledgerMap, invoices = [], purchaseBills = [], returnNotes = [], voucherEntries = [] } of batches) {
    if (!companies.includes(store.tallyCompanyName)) {
      log(`Skipping store "${store.name}": company "${store.tallyCompanyName}" is not open in Tally (open: ${companies.join(', ') || 'none'})`);
      continue;
    }

    log(`Store "${store.name}" → "${store.tallyCompanyName}": ${invoices.length} invoice(s), ${purchaseBills.length} purchase(s), ${returnNotes.length} return(s), ${voucherEntries.length} voucher(s) pending`);

    const liveInvoices = invoices.filter(i => !i.isCancelled);
    if (liveInvoices.length || purchaseBills.length || returnNotes.length || voucherEntries.length) {
      // Masters first (parties, ledgers, units, stock items). Ones that already exist come back
      // as errors; that's expected and harmless.
      const live = (list) => list.filter(d => !d.isCancelled);
      const mastersResp = await postTally(buildMastersEnvelope({
        store, ledgerMap, invoices: liveInvoices, purchaseBills: live(purchaseBills), returnNotes: live(returnNotes), voucherEntries: live(voucherEntries)
      }));
      const m = parseImportResponse(mastersResp);
      log(`  masters: created ${m.created}, altered ${m.altered}, skipped/errors ${m.errors}`);
    }

    const pushDoc = async (doc, docType, label, xmlBuilder) => {
      const action = doc.tally && doc.tally.action === 'Cancel'
        ? 'Cancel'
        : (doc.tally && doc.tally.syncedAt ? 'Alter' : 'Create');
      try {
        const xml = xmlBuilder(action);
        const resp = await postTally(xml);
        const r = parseImportResponse(resp);
        if (r.ok) {
          await report(doc._id, 'synced', '', resp, docType);
          synced++;
          log(`  ✔ ${label} ${action === 'Alter' ? 'altered' : action === 'Cancel' ? 'cancelled' : 'created'} in Tally`);
        } else {
          const msg = r.messages.join(' | ') || `Tally import returned errors=${r.errors} exceptions=${r.exceptions}`;
          await report(doc._id, 'failed', msg, resp, docType);
          failed++;
          log(`  ✘ ${label}: ${msg}`);
        }
      } catch (err) {
        await report(doc._id, 'failed', err.message, '', docType).catch(() => {});
        failed++;
        log(`  ✘ ${label}: ${err.message}`);
      }
    };

    for (const invoice of invoices) {
      await pushDoc(invoice, 'invoice', invoice.invoiceNo, (action) => buildVoucherXml({ store, ledgerMap, invoice, action }));
    }
    for (const bill of purchaseBills) {
      await pushDoc(bill, 'purchase', bill.billNo, (action) => buildPurchaseVoucherXml({ store, ledgerMap, bill, action }));
    }
    for (const note of returnNotes) {
      await pushDoc(note, 'return', note.noteNo, (action) => buildReturnVoucherXml({ store, ledgerMap, note, action }));
    }
    for (const entry of voucherEntries) {
      await pushDoc(entry, 'voucher', entry.voucherNo, (action) => buildPaymentReceiptXml({ store, ledgerMap, entry, action }));
    }
  }

  if (!batches.length) log('Nothing pending.');
  return { synced, failed, skipped: false };
}

async function main() {
  if (!AGENT_TOKEN) {
    console.error('AGENT_TOKEN is not set. Create a CA with POST /api/ca and put the rawToken in .env');
    process.exit(1);
  }
  log(`Tally Agent started. Server ${SERVER_URL}, Tally ${TALLY_URL}${ONCE ? ' (single run)' : `, polling every ${POLL_SECONDS}s`}`);
  if (ONCE) {
    const r = await syncOnce();
    log(`Done: ${r.synced} synced, ${r.failed} failed${r.skipped ? ' (Tally unreachable)' : ''}`);
    process.exit(r.failed || r.skipped ? 1 : 0);
  }
  for (;;) {
    try {
      await syncOnce();
    } catch (err) {
      log('Sync cycle error:', err.message);
    }
    await new Promise((r) => setTimeout(r, POLL_SECONDS * 1000));
  }
}

if (require.main === module) main();

module.exports = { syncOnce };
