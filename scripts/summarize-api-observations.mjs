/** Offline metadata inspection only. Does not call APIs or persist a report. */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { sanitizeApiObservation } from '../server/api-observation.mjs';
import { aggregateApiCosts } from '../server/api-pricing.mjs';

export function summarizeApiObservation({ httpStatus, body, renderedCardCount = null } = {}) {
  const safeStatus =
    Number.isSafeInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? httpStatus : null;
  return {
    httpStatus: safeStatus,
    observation: sanitizeApiObservation(body?.observation, {
      httpStatus: safeStatus,
      renderedCardCount,
    }),
  };
}
export function summarizeApiObservations(records) {
  const list = Array.isArray(records) ? records : [];
  if (list.length > 1000) throw Error('Metadata record limit exceeded.');
  const summaries = list.map(record => summarizeApiObservation(record));
  const observations = summaries.map(row => row.observation).filter(Boolean);
  const costs = aggregateApiCosts(summaries.map(row => row.observation?.cost ?? null));
  return {
    records: summaries,
    acceptedRecords: observations.length,
    rejectedRecords: list.length - observations.length,
    costs,
    byFeature: Object.fromEntries(
      ['chat', 'photo-analysis', 'rag'].map(feature => {
        const selected = observations.filter(row => row.feature === feature);
        return [
          feature,
          {
            records: selected.length,
            apiAttemptCount: selected.every(row => row.apiAttemptCount !== null)
              ? selected.reduce((sum, row) => sum + row.apiAttemptCount, 0)
              : null,
            costs: aggregateApiCosts(selected.map(row => row.cost)),
          },
        ];
      }),
    ),
    pricingNote:
      'Recalculated from reported metadata at the bundled published rates; not an invoice. No content or report is saved.',
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const input =
      args.length === 1 && args[0] === '--stdin'
        ? 0
        : args.length === 2 && args[0] === '--file'
          ? args[1]
          : null;
    if (input === null) throw Error('Invalid arguments.');
    const bytes = readFileSync(input);
    if (bytes.length > 2 * 1024 * 1024) throw Error('Metadata file too large.');
    const records = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(records)) throw Error('Metadata array required.');
    process.stdout.write(JSON.stringify(summarizeApiObservations(records), null, 2) + '\n');
  } catch {
    process.stderr.write('{"error":"INVALID_METADATA_INPUT"}\n');
    process.exitCode = 1;
  }
}
