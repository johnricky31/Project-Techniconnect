// What alumni can request, and what it costs.
// These are SAMPLE fees for the prototype. Change them to the registrar's real rates.
const DOCUMENTS = [
  { code: 'tor', name: 'Transcript of Records', fee: 150 },
  { code: 'diploma_ctc', name: 'Certified true copy of diploma', fee: 100 },
  { code: 'cert_graduation', name: 'Certificate of graduation', fee: 80 },
  { code: 'cert_grades', name: 'Certificate of grades (GWA)', fee: 80 },
  { code: 'cav', name: 'CAV (authenticated records for use abroad)', fee: 250 }
];

const PURPOSES = ['Employment', 'Further studies', 'Board exam', 'Visa or migration', 'Personal copy', 'Other'];

const MAX_COPIES = 5;
const MAX_OPEN_UNPAID = 3; // stops one account from piling up unpaid QR codes

// awaiting_payment -> paid -> processing -> ready -> released
// Only an unpaid request can be cancelled, since QR Ph payments can't be refunded automatically.
const STATUSES = ['awaiting_payment', 'paid', 'processing', 'ready', 'released', 'cancelled'];
const NEXT_STATUS = { paid: 'processing', processing: 'ready', ready: 'released' };

const findDocument = (code) => DOCUMENTS.find((d) => d.code === code) || null;
const refNo = (id) => 'DOC-' + String(id).padStart(6, '0');

// Peso amounts are kept in centavos while adding up, so 0.1 + 0.2 problems can't happen.
function priceFor(code, copies) {
  const doc = findDocument(code);
  const n = parseInt(copies, 10);
  if (!doc || !Number.isInteger(n) || n < 1 || n > MAX_COPIES) return null;
  return { doc, copies: n, unitFee: doc.fee, amount: Math.round(doc.fee * 100 * n) / 100 };
}

module.exports = { DOCUMENTS, PURPOSES, MAX_COPIES, MAX_OPEN_UNPAID, STATUSES, NEXT_STATUS, findDocument, refNo, priceFor };
