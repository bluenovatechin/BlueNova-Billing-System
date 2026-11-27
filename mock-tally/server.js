/**
 * @file mock-tally/server.js
 * Mock TallyPrime HTTP server for automated integration tests and offline testing.
 * Listens on port 9000 by default (configurable via TALLY_PORT env var).
 *
 * Implements:
 *   1. GET / -> "TallyPrime Server is Running"
 *   2. POST / with Company List Export -> Returns open companies XML
 *   3. POST / with Masters Import -> Returns <CREATED>...</CREATED>
 *   4. POST / with Vouchers Import -> Verifies sign balance and returns <CREATED>1</CREATED> or error
 */

const http = require('http');

class MockTallyServer {
  constructor(port = process.env.TALLY_PORT || 9000) {
    this.port = Number(port);
    this.openCompanies = ['TRICURE LIFE SCIENCE LLP', 'BlueNova Test Traders'];
    this.receivedRequests = [];
    this.importedVouchers = [];
    this.importedMasters = [];
    this.failNext = false;
    this.failReason = 'Simulated Tally error';
    this.server = null;
  }

  setOpenCompanies(companies) {
    this.openCompanies = companies;
  }

  setFailNext(fail = true, reason = 'Simulated Tally error') {
    this.failNext = fail;
    this.failReason = reason;
  }

  clearHistory() {
    this.receivedRequests = [];
    this.importedVouchers = [];
    this.importedMasters = [];
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        if (req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('TallyPrime Server is Running. Version: 4.1 Mock Test');
          return;
        }

        if (req.method === 'POST') {
          let body = '';
          req.on('data', chunk => {
            body += chunk;
          });

          req.on('end', () => {
            this.receivedRequests.push({
              headers: req.headers,
              body,
              time: new Date()
            });

            if (this.failNext) {
              this.failNext = false;
              const errResp = `<ENVELOPE>
  <HEADER><STATUS>1</STATUS></HEADER>
  <BODY>
    <DATA>
      <IMPORTRESULT>
        <CREATED>0</CREATED>
        <ALTERED>0</ALTERED>
        <ERRORS>1</ERRORS>
        <EXCEPTIONS>0</EXCEPTIONS>
        <LINEERROR>${this.failReason}</LINEERROR>
      </IMPORTRESULT>
    </DATA>
  </BODY>
</ENVELOPE>`;
              res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
              res.end(errResp);
              return;
            }

            // 1. Company List export query
            if (body.includes('ClaudeCompanyList') || body.includes('<TYPE>Company</TYPE>')) {
              const companyXml = this.openCompanies
                .map(name => `<COMPANY NAME="${name}"><NAME>${name}</NAME></COMPANY>`)
                .join('');
              const response = `<ENVELOPE>
  <HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER>
  <BODY>
    <DATA>
      <COLLECTION>
        ${companyXml}
      </COLLECTION>
    </DATA>
  </BODY>
</ENVELOPE>`;
              res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
              res.end(response);
              return;
            }

            // 2. Voucher Import (check this before masters so that <LEDGERENTRIES.LIST> inside a voucher isn't confused with ledger master)
            if (body.includes('<VOUCHER') || body.includes('REPORTNAME>Vouchers<')) {
              this.importedVouchers.push(body);

              // Parse top-level amounts to check debit/credit balance:
              // - In accounting mode: all ledger entries (party debit + sales/tax credits) sum to 0
              // - In item mode: ledger entries (party debit, taxes, roundoff) + inventory taxable amounts sum to 0
              const ledgerAmounts = [...body.matchAll(/<LEDGERENTRIES\.LIST>[\s\S]*?<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map(m => parseFloat(m[1]));
              const invAmounts = [...body.matchAll(/<ALLINVENTORYENTRIES\.LIST>[\s\S]*?<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map(m => parseFloat(m[1]));
              const totalAmounts = [...ledgerAmounts, ...invAmounts];
              const sum = totalAmounts.reduce((a, b) => a + b, 0);

              // Tally requires sum of amounts to be ~ 0
              if (totalAmounts.length > 0 && Math.abs(sum) > 0.05) {
                const response = `<ENVELOPE>
  <HEADER><STATUS>1</STATUS></HEADER>
  <BODY>
    <DATA>
      <IMPORTRESULT>
        <CREATED>0</CREATED>
        <ALTERED>0</ALTERED>
        <ERRORS>1</ERRORS>
        <EXCEPTIONS>0</EXCEPTIONS>
        <LINEERROR>Voucher totals do not balance to zero. Difference: ${sum.toFixed(2)}</LINEERROR>
      </IMPORTRESULT>
    </DATA>
  </BODY>
</ENVELOPE>`;
                res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
                res.end(response);
                return;
              }

              const isAlter = /ACTION=["']Alter["']/i.test(body);
              const isCancel = /ACTION=["']Cancel["']/i.test(body);
              const response = `<ENVELOPE>
  <HEADER><STATUS>1</STATUS></HEADER>
  <BODY>
    <DATA>
      <IMPORTRESULT>
        <CREATED>${isAlter || isCancel ? 0 : 1}</CREATED>
        <ALTERED>${isAlter ? 1 : 0}</ALTERED>
        <CANCELLED>${isCancel ? 1 : 0}</CANCELLED>
        <ERRORS>0</ERRORS>
        <EXCEPTIONS>0</EXCEPTIONS>
        <LASTVCHID>${1000 + this.importedVouchers.length}</LASTVCHID>
      </IMPORTRESULT>
    </DATA>
  </BODY>
</ENVELOPE>`;
              res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
              res.end(response);
              return;
            }

            // 3. Masters Import (Units, Ledgers, Stock Items)
            if (body.includes('All Masters') || body.includes('<LEDGER ') || body.includes('<UNIT ') || body.includes('<STOCKITEM ')) {
              this.importedMasters.push(body);
              const response = `<ENVELOPE>
  <HEADER><STATUS>1</STATUS></HEADER>
  <BODY>
    <DATA>
      <IMPORTRESULT>
        <CREATED>1</CREATED>
        <ALTERED>0</ALTERED>
        <ERRORS>0</ERRORS>
        <EXCEPTIONS>0</EXCEPTIONS>
      </IMPORTRESULT>
    </DATA>
  </BODY>
</ENVELOPE>`;
              res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
              res.end(response);
              return;
            }

            // Fallback response for other XML
            res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
            res.end(`<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><IMPORTRESULT><CREATED>1</CREATED><ALTERED>0</ALTERED><ERRORS>0</ERRORS></IMPORTRESULT></DATA></BODY></ENVELOPE>`);
          });
        }
      });

      this.server.on('error', err => {
        reject(err);
      });

      this.server.listen(this.port, () => {
        resolve(this.server);
      });
    });
  }

  stop() {
    return new Promise((resolve) => {
      if (this.server) {
        this.server.close(() => resolve());
      } else {
        resolve();
      }
    });
  }
}

// Standalone execution: node mock-tally/server.js
if (require.main === module) {
  const port = process.env.TALLY_PORT || 9000;
  const mock = new MockTallyServer(port);
  mock.start().then(() => {
    console.log(`[Mock Tally] Fake TallyPrime server running on http://localhost:${port}`);
    console.log(`[Mock Tally] Open companies: ${mock.openCompanies.join(', ')}`);
  }).catch(err => {
    console.error('[Mock Tally] Failed to start:', err.message);
  });
}

module.exports = MockTallyServer;
