/**
 * Indian-system amount in words: "One Lakh Twenty Thousand Rupees and Fifty Paise Only"
 */
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function two(n) {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '');
}

function three(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? two(r) : ''].filter(Boolean).join(' ');
}

export function numberToWordsINR(amount) {
  const value = Math.round(Math.abs(Number(amount) || 0) * 100) / 100;
  const rupees = Math.floor(value);
  const paise = Math.round((value - rupees) * 100);

  const parts = [];
  let rem = rupees;
  const crore = Math.floor(rem / 10000000); rem %= 10000000;
  const lakh = Math.floor(rem / 100000); rem %= 100000;
  const thousand = Math.floor(rem / 1000); rem %= 1000;
  if (crore) parts.push(`${crore >= 1000 ? numberToWordsINR(crore).replace(/ Rupees.*$/, '') : three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rem) parts.push(three(rem));

  let words = parts.length ? `${parts.join(' ')} Rupees` : (paise ? '' : 'Zero Rupees');
  if (paise) words = `${words}${words ? ' and ' : ''}${two(paise)} Paise`;
  return `${Number(amount) < 0 ? 'Minus ' : ''}${words} Only`;
}
